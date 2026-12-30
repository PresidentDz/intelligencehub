package com.zhixu.kb.page;

import com.zhixu.kb.common.ApiException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Server push for open articles. A browser keeps one Server-Sent Events connection per page;
 * the editor's in-progress draft and every saved revision are fanned out to everyone else who
 * has that page open. Drafts are ephemeral: they live only in memory and never touch the
 * database, so typing still costs one autosave instead of one write per keystroke.
 *
 * <p>Saved revisions are also fanned out. Collaborative documents additionally broadcast the
 * accepted ProseMirror step batches (see {@link PageCollabService}); readers apply those in
 * order instead of replacing the article.
 */
@Service
public class PageLiveService {
    /** Long enough to avoid reconnect churn; the heartbeat keeps proxies from closing it. */
    private static final long EMITTER_TIMEOUT_MS = 30 * 60_000L;
    /** A draft older than this belongs to an editor who left; never replay it. */
    private static final long DRAFT_TTL_MS = 30 * 60_000L;
    private static final long HEARTBEAT_SECONDS = 15;

    public record Draft(String content, String title, String icon, String by, long at) {}

    private record Subscriber(int userId, String clientId, SseEmitter emitter) {}

    private final JdbcTemplate jdbc;
    private final PageAccessService access;
    private final Map<Integer, Set<Subscriber>> subscribers = new ConcurrentHashMap<>();
    private final Map<Integer, Draft> drafts = new ConcurrentHashMap<>();
    private final ScheduledExecutorService heartbeat = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "page-live-heartbeat");
        thread.setDaemon(true);
        return thread;
    });

    /** Compatibility constructor for isolated unit checks without a database. */
    public PageLiveService() {
        this(null, null);
    }

    @Autowired
    public PageLiveService(JdbcTemplate jdbc, PageAccessService access) {
        this.jdbc = jdbc;
        this.access = access;
        heartbeat.scheduleAtFixedRate(this::beat, HEARTBEAT_SECONDS, HEARTBEAT_SECONDS, TimeUnit.SECONDS);
    }

    /** Registers a listener. The caller has already checked that this user may read the page. */
    public SseEmitter subscribe(int pageId, int userId, String clientId) {
        if (!canRead(pageId, userId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS", "你无权访问该文档");
        }
        SseEmitter emitter = new SseEmitter(EMITTER_TIMEOUT_MS);
        Subscriber subscriber = new Subscriber(userId, clientId == null ? "" : clientId, emitter);
        subscribers.computeIfAbsent(pageId, ignored -> ConcurrentHashMap.newKeySet()).add(subscriber);
        emitter.onCompletion(() -> remove(pageId, subscriber));
        emitter.onTimeout(() -> remove(pageId, subscriber));
        emitter.onError(error -> remove(pageId, subscriber));
        Map<String, Object> hello = new LinkedHashMap<>();
        hello.put("type", "hello");
        Draft draft = drafts.get(pageId);
        if (draft != null && canEdit(pageId, userId)) hello.put("draft", draft);
        send(pageId, subscriber, hello);
        return emitter;
    }

    /** The editor's live body; broadcast immediately, persist later with the normal autosave. */
    public void publishDraft(int pageId, String clientId, String content, String title, String icon, String by) {
        if (content == null || content.isEmpty()) return;
        Draft draft = new Draft(content, title == null ? "" : title, icon == null ? "" : icon, by, System.currentTimeMillis());
        drafts.put(pageId, draft);
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "draft");
        message.put("clientId", clientId == null ? "" : clientId);
        message.put("content", draft.content());
        message.put("title", draft.title());
        message.put("icon", draft.icon());
        message.put("by", draft.by());
        message.put("at", draft.at());
        broadcast(pageId, clientId, message);
    }

    /** A revision was committed: everyone opens the stored body and drops the draft state. */
    public void publishSaved(int pageId, int revision, String content, String title, String icon,
                             Object updatedAt, String updatedBy) {
        drafts.remove(pageId);
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "saved");
        message.put("revision", revision);
        message.put("content", content == null ? "" : content);
        message.put("title", title == null ? "" : title);
        message.put("icon", icon == null ? "" : icon);
        message.put("updatedAt", updatedAt);
        message.put("updatedBy", updatedBy);
        broadcast(pageId, null, message);
    }

    /** One accepted Operational Transformation batch, fanned out in the server's order. */
    public void publishCollabSteps(int pageId, long version, List<?> steps, List<String> clientIds, String by) {
        if (steps == null || steps.isEmpty()) return;
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "collab-steps");
        message.put("version", version);
        message.put("steps", steps);
        message.put("clientIds", clientIds);
        message.put("by", by == null ? "" : by);
        broadcast(pageId, null, message);
    }

    /**
     * One committed board operation batch. The originating client is named so its tab can
     * ignore its own echo, while every other subscriber refreshes the board.
     */
    public void publishBoardOps(int pageId, int boardId, long seq, List<?> ops, List<String> clientIds,
                                String clientId, String by) {
        if (ops == null || ops.isEmpty()) return;
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "board-ops");
        message.put("boardId", boardId);
        message.put("seq", seq);
        message.put("ops", ops);
        message.put("clientIds", clientIds == null ? List.of() : clientIds);
        message.put("clientId", clientId == null ? "" : clientId);
        message.put("by", by == null ? "" : by);
        broadcast(pageId, null, message);
    }

    /**
     * A debounced snapshot hit the database. Editors already have this state through the step
     * stream, so they only refresh metadata; readers without the step history use the body.
     */
    public void publishCollabSnapshot(int pageId, int revision, String content, String title, String icon,
                                      String clientId, Object updatedAt, String updatedBy) {
        drafts.remove(pageId);
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "collab-snapshot");
        message.put("revision", revision);
        message.put("content", content == null ? "" : content);
        message.put("title", title == null ? "" : title);
        message.put("icon", icon == null ? "" : icon);
        message.put("clientId", clientId == null ? "" : clientId);
        message.put("updatedAt", updatedAt);
        message.put("updatedBy", updatedBy);
        broadcast(pageId, null, message);
    }

    /** Title/icon are outside the document steps and are last-writer-wins. */
    public void publishCollabMeta(int pageId, int revision, String title, String icon, String clientId,
                                  Object updatedAt, String updatedBy) {
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "collab-meta");
        message.put("revision", revision);
        message.put("title", title == null ? "" : title);
        message.put("icon", icon == null ? "" : icon);
        message.put("clientId", clientId == null ? "" : clientId);
        message.put("updatedAt", updatedAt);
        message.put("updatedBy", updatedBy);
        broadcast(pageId, null, message);
    }

    /** Reader list and caret positions, so presence no longer needs its own polling. */
    public void publishReaders(int pageId, List<?> readers) {
        if (readers == null || subscribers.get(pageId) == null) return;
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "readers");
        message.put("readers", readers);
        message.put("readerCount", readers.size());
        broadcast(pageId, null, message);
    }

    /** Page like state is article-wide; each viewer keeps their own likedByMe flag. */
    public void publishPageLike(int pageId, long engagementVersion, int likeCount, List<?> likers,
                                int actorId, String actorName, boolean liked) {
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "page-like");
        message.put("engagementVersion", engagementVersion);
        message.put("likeCount", likeCount);
        message.put("likers", likers == null ? List.of() : likers);
        message.put("actorId", actorId);
        message.put("actorName", actorName == null ? "" : actorName);
        message.put("liked", liked);
        broadcast(pageId, null, message);
    }

    /** A root comment, reply, selection comment or comment edit/delete happened. */
    public void publishComment(int pageId, long engagementVersion, String type, int commentId, Integer parentId,
                               String quote, int actorId, String actorName) {
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", type);
        message.put("engagementVersion", engagementVersion);
        message.put("commentId", commentId);
        message.put("parentId", parentId);
        message.put("quote", quote == null ? "" : quote);
        message.put("actorId", actorId);
        message.put("actorName", actorName == null ? "" : actorName);
        broadcast(pageId, null, message);
    }

    /** Comment like state is per comment; the viewer's own likedByMe flag is preserved. */
    public void publishCommentLike(int pageId, long engagementVersion, int commentId, int likeCount, List<?> likers,
                                   int actorId, String actorName, boolean liked) {
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "comment-like");
        message.put("engagementVersion", engagementVersion);
        message.put("commentId", commentId);
        message.put("likeCount", likeCount);
        message.put("likers", likers == null ? List.of() : likers);
        message.put("actorId", actorId);
        message.put("actorName", actorName == null ? "" : actorName);
        message.put("liked", liked);
        broadcast(pageId, null, message);
    }

    private void beat() {
        long now = System.currentTimeMillis();
        drafts.entrySet().removeIf(entry -> now - entry.getValue().at() > DRAFT_TTL_MS);
        subscribers.forEach((pageId, set) -> {
            for (Subscriber subscriber : set) {
                if (!canRead(pageId, subscriber.userId())) {
                    remove(pageId, subscriber);
                    continue;
                }
                try {
                    synchronized (subscriber) {
                        subscriber.emitter().send(SseEmitter.event().comment("ping"));
                    }
                } catch (Exception e) {
                    remove(pageId, subscriber);
                }
            }
        });
    }

    private void broadcast(int pageId, String exceptClientId, Map<String, Object> message) {
        Set<Subscriber> set = subscribers.get(pageId);
        if (set == null || set.isEmpty()) return;
        for (Subscriber subscriber : set) {
            if (!canRead(pageId, subscriber.userId())) {
                remove(pageId, subscriber);
                continue;
            }
            // Never echo the editor's own draft to the tab that produced it.
            if (exceptClientId != null && exceptClientId.equals(subscriber.clientId())) continue;
            Object type = message.get("type");
            if (isEditOnlyMessage(type) && !canEdit(pageId, subscriber.userId())) continue;
            Map<String, Object> payload = masksIdentity(type) && !canViewAudience(pageId, subscriber.userId())
                    ? maskIdentity(message) : message;
            send(pageId, subscriber, payload);
        }
    }

    /** Closes every open connection for a page after an ACL/settings/inheritance change. */
    public void revokePage(int pageId) {
        drafts.remove(pageId);
        if (jdbc != null) jdbc.update("DELETE FROM page_presence WHERE page_id=?", pageId);
        Set<Subscriber> set = subscribers.remove(pageId);
        if (set == null) return;
        for (Subscriber subscriber : new ArrayList<>(set)) revoke(pageId, subscriber);
    }

    /** Closes every connection for pages in one space (visibility/member removal). */
    public void revokeSpace(int spaceId) {
        if (jdbc == null) return;
        List<Integer> pageIds = jdbc.queryForList(
                "SELECT id FROM pages WHERE space_id=?", Integer.class, spaceId);
        for (Integer pageId : pageIds) revokePage(pageId);
    }

    /** Closes one member's connections for pages of a space after membership changes. */
    public void revokeUserInSpace(int spaceId, int userId) {
        if (jdbc == null) return;
        jdbc.update("DELETE p FROM page_presence p JOIN pages page ON page.id=p.page_id" +
                " WHERE page.space_id=? AND p.user_id=?", spaceId, userId);
        List<Integer> pageIds = jdbc.queryForList(
                "SELECT id FROM pages WHERE space_id=?", Integer.class, spaceId);
        for (Integer pageId : pageIds) {
            Set<Subscriber> set = subscribers.get(pageId);
            if (set == null) continue;
            for (Subscriber subscriber : new ArrayList<>(set)) {
                if (subscriber.userId() == userId) revoke(pageId, subscriber);
            }
        }
    }

    /** Closes connections for a page and all its descendants after a move/delete. */
    public void revokeSubtree(int rootPageId) {
        if (jdbc == null) {
            revokePage(rootPageId);
            return;
        }
        List<Integer> pageIds = jdbc.queryForList(
                "WITH RECURSIVE t(id) AS (SELECT id FROM pages WHERE id=?" +
                        " UNION ALL SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id) SELECT id FROM t",
                Integer.class, rootPageId);
        for (Integer pageId : pageIds) revokePage(pageId);
    }

    private void revoke(int pageId, Subscriber subscriber) {
        Set<Subscriber> set = subscribers.get(pageId);
        if (set != null) {
            set.remove(subscriber);
            if (set.isEmpty()) subscribers.remove(pageId, set);
        }
        try {
            synchronized (subscriber) {
                subscriber.emitter().send(Map.of("type", "access-revoked"));
            }
        } catch (Exception ignored) {
            // The connection may already be gone; completion below still releases it.
        }
        try {
            subscriber.emitter().complete();
        } catch (Exception ignored) {
            // Already closed.
        }
    }

    private boolean canRead(int pageId, int userId) {
        return access == null || access.canRead(pageId, userId);
    }

    private boolean canEdit(int pageId, int userId) {
        if (access == null) return true;
        UserView user = user(userId);
        return user != null && access.canEdit(pageId, user.user());
    }

    private boolean canViewAudience(int pageId, int userId) {
        if (access == null) return true;
        UserView user = user(userId);
        return user != null && access.canViewAudience(pageId, user.user());
    }

    private record UserView(com.zhixu.kb.auth.User user) {}

    private UserView user(int userId) {
        if (jdbc == null) return null;
        List<UserView> rows = jdbc.query(
                "SELECT u.id,u.username,u.name,u.role,COALESCE(d.name,u.department,'') department,u.active" +
                        " FROM users u LEFT JOIN departments d ON d.id=u.department_id" +
                        " WHERE u.id=? AND u.active=1",
                (rs, n) -> new UserView(com.zhixu.kb.auth.User.from(rs)), userId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private static boolean isEditOnlyMessage(Object type) {
        return "draft".equals(type) || "collab-steps".equals(type) || "board-ops".equals(type);
    }

    private static boolean masksIdentity(Object type) {
        return "readers".equals(type) || "page-like".equals(type) || "comment-like".equals(type);
    }

    private static Map<String, Object> maskIdentity(Map<String, Object> message) {
        Map<String, Object> masked = new LinkedHashMap<>(message);
        if (masked.containsKey("readers")) masked.put("readers", List.of());
        if (masked.containsKey("likers")) masked.put("likers", List.of());
        if (masked.containsKey("actorName")) masked.put("actorName", "");
        if (masked.containsKey("actorId")) masked.put("actorId", 0);
        return masked;
    }

    private void send(int pageId, Subscriber subscriber, Map<String, Object> data) {
        try {
            synchronized (subscriber) {
                subscriber.emitter().send(data);
            }
        } catch (IOException | IllegalStateException e) {
            remove(pageId, subscriber);
        }
    }

    private void remove(int pageId, Subscriber subscriber) {
        Set<Subscriber> set = subscribers.get(pageId);
        if (set == null) return;
        set.remove(subscriber);
        if (set.isEmpty()) subscribers.remove(pageId, set);
        try {
            subscriber.emitter().complete();
        } catch (Exception ignored) {
            // Already closed.
        }
    }
}
