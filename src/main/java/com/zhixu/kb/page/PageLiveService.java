package com.zhixu.kb.page;

import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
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

    private final Map<Integer, Set<Subscriber>> subscribers = new ConcurrentHashMap<>();
    private final Map<Integer, Draft> drafts = new ConcurrentHashMap<>();
    private final ScheduledExecutorService heartbeat = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "page-live-heartbeat");
        thread.setDaemon(true);
        return thread;
    });

    public PageLiveService() {
        heartbeat.scheduleAtFixedRate(this::beat, HEARTBEAT_SECONDS, HEARTBEAT_SECONDS, TimeUnit.SECONDS);
    }

    /** Registers a listener. The caller has already checked that this user may read the page. */
    public SseEmitter subscribe(int pageId, int userId, String clientId) {
        SseEmitter emitter = new SseEmitter(EMITTER_TIMEOUT_MS);
        Subscriber subscriber = new Subscriber(userId, clientId == null ? "" : clientId, emitter);
        subscribers.computeIfAbsent(pageId, ignored -> ConcurrentHashMap.newKeySet()).add(subscriber);
        emitter.onCompletion(() -> remove(pageId, subscriber));
        emitter.onTimeout(() -> remove(pageId, subscriber));
        emitter.onError(error -> remove(pageId, subscriber));
        Map<String, Object> hello = new LinkedHashMap<>();
        hello.put("type", "hello");
        Draft draft = drafts.get(pageId);
        if (draft != null) hello.put("draft", draft);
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
    public void publishReaders(int pageId, List<?> readers) {        if (readers == null || subscribers.get(pageId) == null) return;
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "readers");
        message.put("readers", readers);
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
            // Never echo the editor's own draft to the tab that produced it.
            if (exceptClientId != null && exceptClientId.equals(subscriber.clientId())) continue;
            send(pageId, subscriber, message);
        }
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
