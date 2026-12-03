package com.zhixu.kb.presence;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;

/**
 * Who currently has a page open. Presence is ephemeral: each open client sends a heartbeat,
 * and a reader drops out of the list once their last heartbeat is older than
 * {@link #ACTIVE_SECONDS}. This intentionally does not use an event bus, so it also works
 * with several backend instances sharing one database.
 */
@Service
public class PagePresenceService {
    /** Clients heartbeat every 10s; allow a few missed beats before dropping them. */
    private static final int ACTIVE_SECONDS = 35;
    /** Stale rows are useless after they leave the reader list; prune them eventually. */
    private static final int PRUNE_MINUTES = 10;

    private final JdbcTemplate jdbc;

    public PagePresenceService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Records that {@code userId} is viewing the page and returns everyone still viewing it. */
    public Map<String, Object> touch(int pageId, int userId) {
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen) VALUES(?,?,CURRENT_TIMESTAMP)" +
                " ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP", pageId, userId);
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        List<Map<String, Object>> readers = readers(pageId);
        return Map.of("readers", readers, "count", readers.size());
    }

    /** Everyone still viewing the page. Read-only; does not refresh the caller's last_seen. */
    public List<Map<String, Object>> readers(int pageId) {
        return jdbc.queryForList(
                "SELECT u.id,u.name,u.department FROM page_presence p JOIN users u ON u.id=p.user_id" +
                        " WHERE p.page_id=? AND u.active=1 AND p.last_seen >= NOW() - INTERVAL " + ACTIVE_SECONDS + " SECOND" +
                        " ORDER BY p.last_seen DESC, u.name",
                pageId);
    }

    /** Best-effort removal when a client closes or navigates away from the page. */
    public void leave(int pageId, int userId) {
        jdbc.update("DELETE FROM page_presence WHERE page_id=? AND user_id=?", pageId, userId);
    }
}
