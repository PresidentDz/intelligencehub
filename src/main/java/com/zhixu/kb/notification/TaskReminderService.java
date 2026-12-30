package com.zhixu.kb.notification;

import jakarta.annotation.PreDestroy;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Delivers in-app reminders for checklist items. Deadlines and reminder offsets are stored on
 * the task item by the editor; this scheduler reads committed page bodies, so a reminder still
 * arrives when the editor is closed.
 */
@Service
public class TaskReminderService {
    private static final Logger log = LoggerFactory.getLogger(TaskReminderService.class);
    private static final long SCAN_SECONDS = 15;
    private static final long INITIAL_DELAY_SECONDS = 8;
    private static final long GRACE_HOURS = 24;
    private static final int MAX_REMINDER_MINUTES = 525_600;
    private static final int MAX_EXCERPT = 180;
    private static final DateTimeFormatter DUE_FORMAT =
            DateTimeFormatter.ofPattern("M月d日 HH:mm").withZone(ZoneId.systemDefault());

    private record PageTask(int pageId, int spaceId, int updatedBy, String title, String content) {}

    private final JdbcTemplate jdbc;
    private final NotificationService notifications;
    private final NotificationLiveService live;
    private final TransactionTemplate transactions;
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "task-reminder-scheduler");
        thread.setDaemon(true);
        return thread;
    });

    public TaskReminderService(JdbcTemplate jdbc, NotificationService notifications,
                               NotificationLiveService live, PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.notifications = notifications;
        this.live = live;
        this.transactions = new TransactionTemplate(transactionManager);
        scheduler.scheduleWithFixedDelay(this::scanSafely,
                INITIAL_DELAY_SECONDS, SCAN_SECONDS, TimeUnit.SECONDS);
    }

    private void scanSafely() {
        try {
            scan();
        } catch (Exception e) {
            log.warn("Task reminder scan failed", e);
        }
    }

    void scan() {
        List<PageTask> pages = jdbc.query(
                "SELECT id,space_id,updated_by,title,content FROM pages" +
                        " WHERE deleted_at IS NULL AND content LIKE ? AND content LIKE ?",
                (rs, row) -> new PageTask(rs.getInt("id"), rs.getInt("space_id"), rs.getInt("updated_by"),
                        rs.getString("title"), rs.getString("content")),
                "%data-reminder=%", "%data-assignee-id=%");
        Instant now = Instant.now();
        for (PageTask page : pages) {
            if (page.content() == null || page.content().isEmpty()) continue;
            Document document = Jsoup.parseBodyFragment(page.content());
            int index = 0;
            for (Element item : document.select("li[data-type=taskItem]")) {
                index++;
                if ("true".equalsIgnoreCase(item.attr("data-checked"))) continue;
                int assignee = positiveInt(item.attr("data-assignee-id"));
                int reminder = reminderMinutes(item.attr("data-reminder"));
                Instant due = dueInstant(item.attr("data-due-at"));
                if (assignee < 1 || reminder < 0 || due == null) continue;
                Instant remindAt = due.minusSeconds(reminder * 60L);
                if (now.isBefore(remindAt) || now.isAfter(due.plus(Duration.ofHours(GRACE_HOURS)))) {
                    continue;
                }
                if (!notifications.canReadPage(page.pageId(), assignee)) continue;
                String text = taskText(item);
                String identity = item.attr("data-task-id").trim();
                String taskKey = taskKey(page.pageId(), assignee, due, reminder,
                        identity.isEmpty() ? "index:" + index : "id:" + identity);
                String excerpt = limit("任务：" + text + "（截止 " + DUE_FORMAT.format(due) + "）");
                Boolean delivered = transactions.execute((status) -> {
                    int inserted = jdbc.update(
                            "INSERT IGNORE INTO task_reminder_deliveries(page_id,task_key,user_id) VALUES(?,?,?)",
                            page.pageId(), taskKey, assignee);
                    if (inserted == 0) return false;
                    jdbc.update(
                            "INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt)" +
                                    " VALUES(?,'task',?,?,0,?)",
                            assignee, page.updatedBy(), page.pageId(), excerpt);
                    return true;
                });
                if (Boolean.TRUE.equals(delivered)) publish(assignee, page, excerpt);
            }
        }
    }

    private void publish(int userId, PageTask page, String excerpt) {
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "notification");
        message.put("kind", "task");
        message.put("actorName", "");
        message.put("pageTitle", page.title() == null ? "" : page.title());
        message.put("excerpt", excerpt);
        message.put("at", System.currentTimeMillis());
        live.publish(userId, message);
    }

    private static int positiveInt(String value) {
        try {
            int number = Integer.parseInt(value == null ? "" : value.trim());
            return number > 0 ? number : -1;
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static int reminderMinutes(String value) {
        try {
            int minutes = Integer.parseInt(value == null ? "" : value.trim());
            return minutes >= 0 && minutes <= MAX_REMINDER_MINUTES ? minutes : -1;
        } catch (NumberFormatException e) {
            return -1;
        }
    }

    private static Instant dueInstant(String value) {
        if (value == null || value.isBlank()) return null;
        try {
            return Instant.parse(value);
        } catch (Exception ignored) {
            try {
                return LocalDateTime.parse(value).atZone(ZoneId.systemDefault()).toInstant();
            } catch (Exception invalid) {
                return null;
            }
        }
    }

    /** Only the first paragraph belongs to this task; nested checklist text is a child task. */
    private static String taskText(Element item) {
        Element content = item.selectFirst("div[data-task-content]");
        Element paragraph = null;
        if (content != null) {
            for (Element child : content.children()) {
                if ("p".equals(child.tagName())) {
                    paragraph = child;
                    break;
                }
            }
        }
        String text = (paragraph != null ? paragraph.text() : content != null ? content.text() : item.text())
                .replaceAll("\\s+", " ").trim();
        if (text.isEmpty()) return "未命名任务";
        return text.length() <= MAX_EXCERPT ? text : text.substring(0, MAX_EXCERPT) + "…";
    }

    private static String taskKey(int pageId, int assignee, Instant due, int reminder, String identity) {
        String raw = pageId + "|" + assignee + "|" + due + "|" + reminder + "|" + identity;
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(raw.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is unavailable", e);
        }
    }

    private static String limit(String value) {
        if (value.length() <= 300) return value;
        return value.substring(0, 299) + "…";
    }

    @PreDestroy
    void shutdown() {
        scheduler.shutdownNow();
    }
}
