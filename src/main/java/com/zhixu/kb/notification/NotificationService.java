package com.zhixu.kb.notification;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.page.PageAccessService;
import com.zhixu.kb.page.PageRole;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Inbox notifications for page-body and comment mentions. Notifications store the page and
 * enough context to jump back to the mentioned passage even after the document changes.
 */
@Service
public class NotificationService {
    private static final int MAX_EXCERPT = 180;
    private static final int EXCERPT_CONTEXT = 70;
    private static final Set<String> BLOCK_TAGS = Set.of(
            "p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "td", "th", "div");

    private final JdbcTemplate jdbc;
    private final NotificationLiveService live;
    private final PageAccessService access;

    public NotificationService(JdbcTemplate jdbc, NotificationLiveService live, PageAccessService access) {
        this.jdbc = jdbc;
        this.live = live;
        this.access = access;
    }

    /** Push only after the notification row is visible to the recipient's next request. */
    private static void afterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    /** One "@name" span in a document; {@code occurrence} is the 0-based index for that user. */
    public record Mention(int userId, String label, int occurrence, String excerpt) {}

    /** Mentions in document order. Unknown or malformed ids are ignored. */
    public static List<Mention> extract(String html) {
        if (html == null || html.isEmpty() || !html.contains("data-mention-id")) return List.of();
        Document doc = Jsoup.parseBodyFragment(html);
        Map<Integer, Integer> seen = new HashMap<>();
        List<Mention> mentions = new ArrayList<>();
        for (Element el : doc.select("span[data-mention-id]")) {
            int userId;
            try {
                userId = Integer.parseInt(el.attr("data-mention-id").trim());
            } catch (NumberFormatException e) {
                continue;
            }
            if (userId <= 0) continue;
            String label = el.attr("data-mention-name").trim();
            if (label.isEmpty()) label = el.text().replaceFirst("^@", "").trim();
            int occurrence = seen.merge(userId, 1, Integer::sum) - 1;
            mentions.add(new Mention(userId, label, occurrence, excerpt(doc, el)));
        }
        return mentions;
    }

    /**
     * Creates notifications for mentions added to the body by this save. A recipient who was
     * already mentioned keeps their existing occurrences; only occurrences beyond the old count
     * are new, so adding a second "@" for the same person still notifies them. Editors do not
     * get notified about their own mentions, and only readers of the page's space are notified,
     * so every notification link is guaranteed to open.
     */
    public void notifyMentions(int pageId, int spaceId, String oldHtml, String newHtml, User actor) {
        if (newHtml == null || !newHtml.contains("data-mention-id")) return;
        Map<Integer, Integer> before = new HashMap<>();
        for (Mention mention : extract(oldHtml)) before.merge(mention.userId(), 1, Integer::sum);
        Set<Integer> inserted = new LinkedHashSet<>();
        Set<Integer> recipients = new LinkedHashSet<>();
        for (Mention mention : extract(newHtml)) {
            if (mention.userId() == actor.id()) continue;
            if (mention.occurrence() < before.getOrDefault(mention.userId(), 0)) continue;
            if (!inserted.add(mention.userId())) continue;
            if (!canReadPage(pageId, mention.userId())) continue;
            jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt) VALUES(?,'mention',?,?,?,?)",
                    mention.userId(), actor.id(), pageId, mention.occurrence(), mention.excerpt());
            recipients.add(mention.userId());
        }
        announce(recipients, pageId, "mention", actor);
    }

    /** The page's space must be visible to the recipient (member, public space, or admin). */
    public boolean canRead(int spaceId, int userId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM users u JOIN spaces s ON s.id=?" +
                        " WHERE u.id=? AND u.active=1 AND (u.role='admin' OR s.visibility='public'" +
                        " OR EXISTS(SELECT 1 FROM space_members m WHERE m.space_id=s.id AND m.user_id=u.id))",
                Integer.class, spaceId, userId);
        return count != null && count > 0;
    }

    /** Page-level read check used by mentions, comments, tasks and inbox filtering. */
    public boolean canReadPage(int pageId, int userId) {
        return access.canRead(pageId, userId);
    }

    /**
     * Notifies the people newly @mentioned in a comment or reply. The actor is skipped, only
     * readers of the page's space are notified, and a user who was already notified for this
     * comment (e.g. the comment was edited) is not notified twice.
     */
    public void notifyComment(int pageId, int spaceId, int commentId, String body, User actor, Collection<Integer> userIds) {
        if (userIds == null || userIds.isEmpty()) return;
        Set<Integer> targets = new LinkedHashSet<>(userIds);
        targets.remove(actor.id());
        if (targets.isEmpty()) return;
        String excerpt = excerptOfComment(body);
        Set<Integer> notified = new LinkedHashSet<>();
        for (Integer userId : targets) {
            if (userId == null || userId < 1) continue;
            if (!canReadPage(pageId, userId)) continue;
            Integer existing = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM notifications WHERE user_id=? AND type='comment' AND comment_id=?",
                    Integer.class, userId, commentId);
            if (existing != null && existing > 0) continue;
            jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,comment_id,excerpt) VALUES(?,'comment',?,?,?,?)",
                    userId, actor.id(), pageId, commentId, excerpt);
            notified.add(userId);
        }
        announce(notified, pageId, "comment", actor);
    }

    /** One push per recipient after commit; the payload feeds the toast without a refetch race. */
    private void announce(Collection<Integer> userIds, int pageId, String kind, User actor) {
        announce(userIds, pageId, kind, actor, null);
    }

    private void announce(Collection<Integer> userIds, int pageId, String kind, User actor, String excerpt) {
        if (userIds.isEmpty()) return;
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "notification");
        message.put("kind", kind);
        message.put("actorName", actor.name());
        message.put("pageTitle", jdbc.queryForObject(
                "SELECT COALESCE(title,'') FROM pages WHERE id=?", String.class, pageId));
        if (excerpt != null) message.put("excerpt", excerpt);
        message.put("at", System.currentTimeMillis());
        afterCommit(() -> {
            for (Integer userId : userIds) live.publish(userId, message);
        });
    }

    /**
     * Permission invitation/change notification. It deliberately contains only page title,
     * inviter and the optional note; no page body and no attempt to create a visit record.
     */
    public void notifyPagePermission(int pageId, int recipientId, User actor, String note) {
        if (recipientId == actor.id() || !canReadPage(pageId, recipientId)) return;
        String excerpt = note == null ? "" : note.trim();
        if (excerpt.length() > 200) excerpt = excerpt.substring(0, 200);
        jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt)" +
                        " VALUES(?,'page_permission',?,?,0,?)",
                recipientId, actor.id(), pageId, excerpt);
        announce(List.of(recipientId), pageId, "page_permission", actor, excerpt);
    }

    /** Lifecycle notification: the request note is deliberately not copied into the inbox. */
    public void notifyPermissionRequest(int pageId, int recipientId, User actor) {
        jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt)" +
                        " VALUES(?,'perm_request',?,?,0,?)",
                recipientId, actor.id(), pageId, "有一条新的页面权限申请待处理");
        publishInboxChanged(List.of(recipientId));
    }

    /** Lifecycle notification visible to the applicant while the page's space remains visible. */
    public void notifyPermissionResult(int pageId, int recipientId, User actor, boolean granted) {
        String type = granted ? "perm_granted" : "perm_rejected";
        String excerpt = granted ? "你的页面权限申请已通过" : "你的页面权限申请未通过";
        jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt)" +
                        " VALUES(?,?,?,?,0,?)",
                recipientId, type, actor.id(), pageId, excerpt);
        publishInboxChanged(List.of(recipientId));
    }

    /** Tells clients to reload the inbox after a page ACL changed. */
    public void publishInboxChanged(Collection<Integer> userIds) {
        if (userIds == null || userIds.isEmpty()) return;
        afterCommit(() -> {
            for (Integer userId : userIds) live.publishChanged(userId);
        });
    }

    /**
     * Tells every active user who can see the page's space that whitelisted permission
     * context (owner, effective role, request state) may have changed. Only the page key is
     * pushed; clients refetch the already-filtered permission-request-context endpoint.
     */
    public void publishPermissionContextChanged(int pageId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT p.public_id pageKey,s.id spaceId FROM pages p JOIN spaces s ON s.id=p.space_id" +
                        " WHERE p.id=? AND p.deleted_at IS NULL", pageId);
        if (rows.isEmpty()) return;
        String pageKey = String.valueOf(rows.get(0).get("pageKey"));
        int spaceId = ((Number) rows.get(0).get("spaceId")).intValue();
        List<Integer> recipients = jdbc.queryForList(
                "SELECT u.id FROM users u JOIN spaces s ON s.id=?" +
                        " WHERE u.active=1 AND (u.role='admin' OR s.visibility='public'" +
                        " OR EXISTS(SELECT 1 FROM space_members m WHERE m.space_id=s.id AND m.user_id=u.id))",
                Integer.class, spaceId);
        if (recipients.isEmpty()) return;
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "permission-context-changed");
        message.put("pageKey", pageKey);
        message.put("at", System.currentTimeMillis());
        afterCommit(() -> {
            for (Integer userId : recipients) live.publish(userId, message);
        });
    }

    private static String excerptOfComment(String body) {
        String text = body == null ? "" : body.replaceAll("\\s+", " ").trim();
        return text.length() <= MAX_EXCERPT ? text : text.substring(0, MAX_EXCERPT) + "…";
    }

    /** Newest first. Notifications for trashed pages stay hidden until the page is restored. */
    public Map<String, Object> list(int userId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT n.id,n.type,n.occurrence,n.comment_id commentId,c.public_id commentPublicId,n.excerpt,n.read_at readAt,n.created_at createdAt," +
                        "n.actor_id notificationActorId," +
                        " a.id actorId,a.name actorName,COALESCE(d.name,a.department,'') actorDepartment," +
                        " p.id pageId,p.public_id pagePublicId,p.title pageTitle,p.space_id spaceId,s.name spaceName,s.icon spaceIcon" +
                        " FROM notifications n JOIN users a ON a.id=n.actor_id JOIN pages p ON p.id=n.page_id" +
                        " JOIN spaces s ON s.id=p.space_id LEFT JOIN comments c ON c.id=n.comment_id"
                        + " LEFT JOIN departments d ON d.id=a.department_id" +
                        " WHERE n.user_id=? AND p.deleted_at IS NULL AND (n.comment_id IS NULL OR c.id IS NOT NULL)" +
                        " ORDER BY n.id DESC",
                userId);
        List<Map<String, Object>> items = new ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            if (items.size() >= 50) break;
            if (!notificationVisible(row, userId)) continue;
            Map<String, Object> item = new LinkedHashMap<>(row);
            item.remove("notificationActorId");
            item.put("read", row.get("readAt") != null);
            items.add(item);
        }
        List<Map<String, Object>> unreadRows = jdbc.queryForList(
                "SELECT n.id,n.type,n.actor_id notificationActorId,n.page_id pageId,p.space_id spaceId" +
                        " FROM notifications n JOIN pages p ON p.id=n.page_id" +
                        " LEFT JOIN comments c ON c.id=n.comment_id" +
                        " WHERE n.user_id=? AND n.read_at IS NULL AND p.deleted_at IS NULL" +
                        " AND (n.comment_id IS NULL OR c.id IS NOT NULL)",
                userId);
        int unread = 0;
        for (Map<String, Object> row : unreadRows) {
            if (notificationVisible(row, userId)) unread++;
        }
        return Map.of("notifications", items, "unread", unread);
    }

    public void markRead(int userId, int id) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT n.id,n.type,n.actor_id notificationActorId,n.page_id pageId,p.space_id spaceId,p.deleted_at deletedAt" +
                        " FROM notifications n JOIN pages p ON p.id=n.page_id WHERE n.id=? AND n.user_id=?",
                id, userId);
        if (!rows.isEmpty() && rows.get(0).get("deletedAt") == null
                && notificationVisible(rows.get(0), userId)) {
            int changed = jdbc.update(
                    "UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=? AND read_at IS NULL",
                    id, userId);
            if (changed > 0) afterCommit(() -> live.publishChanged(userId));
        }
    }

    public void markAllRead(int userId) {
        List<Map<String, Object>> pageNotifications = jdbc.queryForList(
                "SELECT n.id,n.type,n.actor_id notificationActorId,n.page_id pageId,p.space_id spaceId" +
                        " FROM notifications n JOIN pages p ON p.id=n.page_id" +
                        " WHERE n.user_id=? AND n.read_at IS NULL AND p.deleted_at IS NULL",
                userId);
        for (Map<String, Object> row : pageNotifications) {
            if (!notificationVisible(row, userId)) continue;
            int id = ((Number) row.get("id")).intValue();
            jdbc.update("UPDATE notifications SET read_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=? AND read_at IS NULL",
                    id, userId);
        }
        afterCommit(() -> live.publishChanged(userId));
    }

    /**
     * Only the three permission lifecycle types have dynamic-space visibility. Every other
     * notification retains the original page-read requirement.
     */
    private boolean notificationVisible(Map<String, Object> row, int userId) {
        String type = String.valueOf(row.get("type"));
        int pageId = ((Number) row.get("pageId")).intValue();
        int spaceId = ((Number) row.get("spaceId")).intValue();
        if (!canRead(spaceId, userId)) return false;
        if ("perm_granted".equals(type) || "perm_rejected".equals(type)) return true;
        if ("perm_request".equals(type)) {
            int requesterId = ((Number) row.get("notificationActorId")).intValue();
            int notificationId = ((Number) row.get("id")).intValue();
            Integer latestId = jdbc.queryForObject(
                    "SELECT COALESCE(MAX(id),0) FROM notifications" +
                            " WHERE user_id=? AND page_id=? AND actor_id=? AND type='perm_request'",
                    Integer.class, userId, pageId, requesterId);
            if (latestId == null || notificationId != latestId) return false;
            Integer pending = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permission_requests" +
                            " WHERE page_id=? AND requester_id=? AND status='pending'",
                    Integer.class, pageId, requesterId);
            return pending != null && pending > 0 && canApproveRequests(pageId, userId);
        }
        return canReadPage(pageId, userId);
    }

    private boolean canApproveRequests(int pageId, int userId) {
        List<User> users = jdbc.query(
                "SELECT u.id,u.username,u.name,u.role,COALESCE(d.name,u.department,'') department,u.active" +
                        " FROM users u LEFT JOIN departments d ON d.id=u.department_id" +
                        " WHERE u.id=? AND u.active=1",
                (rs, n) -> User.from(rs), userId);
        if (users.isEmpty()) return false;
        try {
            PageAccessService.Resolution resolution = access.resolve(pageId, users.get(0));
            PageRole minimum = access.settings(pageId).settings().collaboratorMinRole();
            return resolution.role().atLeast(minimum);
        } catch (Exception ex) {
            if (ex instanceof com.zhixu.kb.common.ApiException api
                    && api.status() == org.springframework.http.HttpStatus.NOT_FOUND) return false;
            throw ex;
        }
    }

    /** Text of the block containing the mention, trimmed around the mention itself. */
    private static String excerpt(Document doc, Element mention) {
        Element block = mention.parent();
        while (block != null && block != doc.body() && !BLOCK_TAGS.contains(block.tagName().toLowerCase())) {
            block = block.parent();
        }
        String text = (block == null ? mention.parent().text() : block.text()).replaceAll("\\s+", " ").trim();
        if (text.length() <= MAX_EXCERPT) return text;
        String needle = "@" + mention.attr("data-mention-name");
        int at = needle.length() > 1 ? text.indexOf(needle) : -1;
        int start = at < 0 ? 0 : Math.max(0, at - EXCERPT_CONTEXT);
        int end = Math.min(text.length(), start + MAX_EXCERPT);
        if (end - start < MAX_EXCERPT && at >= 0) start = Math.max(0, end - MAX_EXCERPT);
        return (start > 0 ? "…" : "") + text.substring(start, end) + (end < text.length() ? "…" : "");
    }
}
