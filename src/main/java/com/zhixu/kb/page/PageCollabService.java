package com.zhixu.kb.page;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Server-authoritative sequencer for collaborative editing. Clients send ProseMirror steps
 * produced by the {@code prosemirror-collab} plugin; the server accepts a batch only when its
 * base version is the current one, assigns the next versions in arrival order and fans the
 * batch out over SSE. A client that fell behind gets the missed steps back (and rebases its
 * unconfirmed local steps over them). Because only one client's steps are accepted at a
 * time, the server never has to transform steps itself; the transformation is the rebase the
 * ProseMirror collab plugin performs on every client.
 *
 * <p>The accepted-batch log lives in memory. The newest document is written back to
 * {@code pages} by a debounced snapshot from a client that has no unconfirmed steps, so the
 * stored HTML always corresponds to a known version. The version itself is persisted too, so
 * a restart resumes the sequence instead of renumbering it.
 */
@Service
public class PageCollabService {
    private static final int MAX_BATCH_STEPS = 500;
    /**
     * Safety bound only. Snapshots trim the log after every pause in typing; a client needs
     * every step after the snapshot it loaded, so this cap is far above a normal pause.
     */
    private static final int MAX_LOG_STEPS = 50_000;

    private record Entry(long version, Object step, String clientId) {}

    /** Steps the client is missing, or a reset instruction when the gap is no longer logged. */
    public record State(long version, long snapshotVersion, List<Object> steps, List<String> clientIds, boolean reset) {}

    private static final class Doc {
        long version;
        long snapshotVersion;
        final ArrayDeque<Entry> log = new ArrayDeque<>();
    }

    private final JdbcTemplate jdbc;
    private final PageService pages;
    private final PageLiveService live;
    private final Map<Integer, Doc> docs = new ConcurrentHashMap<>();

    public PageCollabService(JdbcTemplate jdbc, PageService pages, PageLiveService live) {
        this.jdbc = jdbc;
        this.pages = pages;
        this.live = live;
    }

    /** Loads the persisted version; the stored body is exactly the snapshot at that version. */
    private Doc load(int pageId) {
        Long version = jdbc.queryForObject("SELECT collab_version FROM pages WHERE id=? AND deleted_at IS NULL",
                Long.class, pageId);
        Doc doc = new Doc();
        doc.version = version == null ? 0 : version;
        doc.snapshotVersion = doc.version;
        return doc;
    }

    /** The steps a client at {@code since} is missing, or a reset when they are gone. */
    public State state(int pageId, long since, User user) {
        pages.require(pageId, user, Role.reader);
        Doc doc = docs.computeIfAbsent(pageId, this::load);
        synchronized (doc) {
            return stateLocked(doc, since);
        }
    }

    /**
     * Appends a batch if it starts exactly at the server's current version. Returns the batch
     * (for the sender's own confirmation); everyone else receives it over SSE.
     */
    public State accept(int pageId, String clientId, long baseVersion, List<Object> steps, User user) {
        pages.require(pageId, user, Role.editor);
        if (steps.isEmpty() || steps.size() > MAX_BATCH_STEPS)
            throw ApiException.badRequest("一次提交的编辑步骤数量无效");
        Doc doc = docs.computeIfAbsent(pageId, this::load);
        synchronized (doc) {
            if (baseVersion != doc.version) {
                State catchUp = stateLocked(doc, baseVersion);
                throw ApiException.conflict("协作版本已更新", details(catchUp));
            }
            List<String> clientIds = new ArrayList<>(steps.size());
            long version = doc.version;
            for (Object step : steps) {
                version++;
                doc.log.addLast(new Entry(version, step, clientId));
                clientIds.add(clientId);
            }
            doc.version = version;
            while (doc.log.size() > MAX_LOG_STEPS) doc.log.removeFirst();
            List<Object> accepted = new ArrayList<>(steps);
            live.publishCollabSteps(pageId, version, accepted, clientIds, user.name());
            return new State(version, doc.snapshotVersion, accepted, clientIds, false);
        }
    }

    /**
     * Stores the body a client produced after all its steps were confirmed. The client only
     * sends this when it has nothing unconfirmed, so the HTML matches {@code version}.
     */
    public Map<String, Object> snapshot(int pageId, long version, String content, String title, String icon,
                                        String clientId, User user) {
        pages.require(pageId, user, Role.editor);
        Doc doc = docs.computeIfAbsent(pageId, this::load);
        synchronized (doc) {
            if (version != doc.version) {
                State catchUp = stateLocked(doc, version);
                throw ApiException.conflict("协作版本已更新", details(catchUp));
            }
            Map<String, Object> saved = pages.saveCollabSnapshot(pageId, title, icon, content, version,
                    doc.snapshotVersion, user);
            doc.snapshotVersion = version;
            while (!doc.log.isEmpty() && doc.log.peekFirst().version() <= version) doc.log.removeFirst();
            live.publishCollabSnapshot(pageId, ((Number) saved.get("revision")).intValue(),
                    (String) saved.get("content"), (String) saved.get("title"), (String) saved.get("icon"),
                    clientId, saved.get("updatedAt"), user.name());
            return saved;
        }
    }

    /**
     * Drops the in-memory sequence after a body write that did not go through the step stream
     * (sync client, API token, restore). Its {@code collab_version} was bumped in the same SQL
     * statement, so the next request reloads a version no open client can match and they reset.
     */
    public void invalidate(int pageId) {
        Doc doc = docs.get(pageId);
        if (doc == null) return;
        synchronized (doc) {
            docs.remove(pageId, doc);
        }
    }

    private State stateLocked(Doc doc, long since) {
        if (since == doc.version) return new State(doc.version, doc.snapshotVersion, List.of(), List.of(), false);
        if (since < doc.snapshotVersion || since > doc.version) return resetLocked(doc);
        List<Object> steps = new ArrayList<>();
        List<String> clientIds = new ArrayList<>();
        for (Entry entry : doc.log) {
            if (entry.version() > since) {
                steps.add(entry.step());
                clientIds.add(entry.clientId());
            }
        }
        // The log must cover since+1..version with no holes; anything else needs a reload.
        if (steps.size() != doc.version - since) return resetLocked(doc);
        return new State(doc.version, doc.snapshotVersion, steps, clientIds, false);
    }

    private static State resetLocked(Doc doc) {
        return new State(doc.snapshotVersion, doc.snapshotVersion, List.of(), List.of(), true);
    }

    private static Map<String, Object> details(State state) {
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("version", state.version());
        details.put("snapshotVersion", state.snapshotVersion());
        details.put("steps", state.steps());
        details.put("clientIds", state.clientIds());
        details.put("reset", state.reset());
        return details;
    }
}
