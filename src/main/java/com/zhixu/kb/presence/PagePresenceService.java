package com.zhixu.kb.presence;

import com.zhixu.kb.page.PageAccessService;
import com.zhixu.kb.space.SpaceAccess;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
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
    /**
     * Clients heartbeat every 10s and observers learn about a removed reader on their own next
     * 10s heartbeat (the SSE channel does not poll removed rows). AC-7 requires an offline
     * client's highlight to disappear within 40s at the worst heartbeat phase, so the row
     * expires at 25s: 25s timeout + at most 10s observer heartbeat refresh = 35s (≤40s).
     * Still tolerates two missed 10s beats.
     */
    private static final int ACTIVE_SECONDS = 25;
    /** Stale rows are useless after they leave the reader list; prune them eventually. */
    private static final int PRUNE_MINUTES = 10;

    private final JdbcTemplate jdbc;
    private final PageAccessService access;
    private volatile Boolean privacyTableReady;

    public PagePresenceService(JdbcTemplate jdbc) {
        this(jdbc, new PageAccessService(jdbc, new SpaceAccess(jdbc)));
    }

    @Autowired
    public PagePresenceService(JdbcTemplate jdbc, PageAccessService access) {
        this.jdbc = jdbc;
        this.access = access;
    }

    /**
     * Caret or selection inside the article. {@code blockIndex}/{@code offset} is the moving
     * caret; {@code endBlockIndex}/{@code endOffset} is the fixed anchor and is null for a
     * collapsed caret. A block index of -1 means the page title and the offsets are character
     * positions in the title input.
     */
    public record Cursor(int blockIndex, int offset, Integer endBlockIndex, Integer endOffset) {}

    /** Records that {@code userId} is viewing the page and returns everyone still viewing it. */
    public Map<String, Object> touch(int pageId, int userId) {
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen) VALUES(?,?,CURRENT_TIMESTAMP)" +
                " ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP", pageId, userId);
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        return result(readers(pageId));
    }

    /** Heartbeat plus the caret/selection, so readers can draw this person's cursor. */
    public Map<String, Object> touchCursor(int pageId, int userId, Cursor cursor) {
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen,cursor_block,cursor_offset,cursor_end_block,cursor_end_offset)" +
                        " VALUES(?,?,CURRENT_TIMESTAMP,?,?,?,?)" +
                        " ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP," +
                        " cursor_block=VALUES(cursor_block),cursor_offset=VALUES(cursor_offset)," +
                        " cursor_end_block=VALUES(cursor_end_block),cursor_end_offset=VALUES(cursor_end_offset)",
                pageId, userId, cursor.blockIndex(), cursor.offset(),
                cursor.endBlockIndex(), cursor.endOffset());
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        return result(readers(pageId));
    }

    /** Shares the quoted range of an open comment composer; the caret is left untouched. */
    public Map<String, Object> touchComment(int pageId, int userId, Cursor comment) {
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen,comment_block,comment_offset,comment_end_block,comment_end_offset)" +
                        " VALUES(?,?,CURRENT_TIMESTAMP,?,?,?,?)" +
                        " ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP," +
                        " comment_block=VALUES(comment_block),comment_offset=VALUES(comment_offset)," +
                        " comment_end_block=VALUES(comment_end_block),comment_end_offset=VALUES(comment_end_offset)",
                pageId, userId, comment.blockIndex(), comment.offset(),
                comment.endBlockIndex(), comment.endOffset());
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        return result(readers(pageId));
    }

    /** Updates the caret and the comment anchor in one beat when the client sends both. */
    public Map<String, Object> touchBoth(int pageId, int userId, Cursor cursor, Cursor comment) {
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen,cursor_block,cursor_offset,cursor_end_block,cursor_end_offset," +
                        " comment_block,comment_offset,comment_end_block,comment_end_offset)" +
                        " VALUES(?,?,CURRENT_TIMESTAMP,?,?,?,?,?,?,?,?)" +
                        " ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP," +
                        " cursor_block=VALUES(cursor_block),cursor_offset=VALUES(cursor_offset)," +
                        " cursor_end_block=VALUES(cursor_end_block),cursor_end_offset=VALUES(cursor_end_offset)," +
                        " comment_block=VALUES(comment_block),comment_offset=VALUES(comment_offset)," +
                        " comment_end_block=VALUES(comment_end_block),comment_end_offset=VALUES(comment_end_offset)",
                pageId, userId,
                cursor == null ? null : cursor.blockIndex(), cursor == null ? null : cursor.offset(),
                cursor == null ? null : cursor.endBlockIndex(), cursor == null ? null : cursor.endOffset(),
                comment == null ? null : comment.blockIndex(), comment == null ? null : comment.offset(),
                comment == null ? null : comment.endBlockIndex(), comment == null ? null : comment.endOffset());
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        return result(readers(pageId));
    }

    /**
     * Records which board of the page this person is editing, or clears it with {@code null}.
     * The caller has already validated the board and the user's write permission. The caret
     * and comment anchor of the row are left untouched.
     */
    public Map<String, Object> setEditingBoardId(int pageId, int userId, Integer boardId) {
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen,editing_board_id)" +
                        " VALUES(?,?,CURRENT_TIMESTAMP,?)" +
                        " ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP," +
                        " editing_board_id=VALUES(editing_board_id)",
                pageId, userId, boardId);
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        return result(readers(pageId));
    }

    /**
     * Whether the board exists on this page and has not been deleted. Used to ignore a
     * forged or stale {@code editingBoardId} without failing the heartbeat.
     */
    public boolean boardBelongsToPage(int pageId, int boardId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM boards WHERE id=? AND page_id=? AND deleted_at IS NULL",
                Integer.class, boardId, pageId);
        return count != null && count > 0;
    }

    /** Removes the caret/selection while keeping the person in the reader list (read mode, blur, leave). */
    public Map<String, Object> clearCursor(int pageId, int userId) {
        // Upsert: a reader who has not focused the editor yet still needs a presence row,
        // otherwise read-mode tabs would never appear in the reader list.
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen,cursor_block,cursor_offset,cursor_end_block,cursor_end_offset)" +
                        " VALUES(?,?,CURRENT_TIMESTAMP,NULL,NULL,NULL,NULL) ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP," +
                        " cursor_block=NULL,cursor_offset=NULL,cursor_end_block=NULL,cursor_end_offset=NULL",
                pageId, userId);
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        return result(readers(pageId));
    }

    /** Closes the comment composer while keeping the reader (and any caret) in place. */
    public Map<String, Object> clearComment(int pageId, int userId) {
        jdbc.update("INSERT INTO page_presence(page_id,user_id,last_seen,comment_block,comment_offset,comment_end_block,comment_end_offset)" +
                        " VALUES(?,?,CURRENT_TIMESTAMP,NULL,NULL,NULL,NULL) ON DUPLICATE KEY UPDATE last_seen=CURRENT_TIMESTAMP," +
                        " comment_block=NULL,comment_offset=NULL,comment_end_block=NULL,comment_end_offset=NULL",
                pageId, userId);
        jdbc.update("DELETE FROM page_presence WHERE last_seen < NOW() - INTERVAL " + PRUNE_MINUTES + " MINUTE");
        return result(readers(pageId));
    }

    /** Everyone still viewing the page. Read-only; does not refresh the caller's last_seen. */
    public List<Map<String, Object>> readers(int pageId) {
        boolean privacy = privacyTableReady();
        String sql = "SELECT u.id,u.name,COALESCE(d.name,u.department,'') department,"
                + (privacy ? "COALESCE(up.show_avatar,1) showAvatar," : "1 showAvatar,")
                + "p.cursor_block cursorBlock,p.cursor_offset cursorOffset," +
                " p.cursor_end_block cursorEndBlock,p.cursor_end_offset cursorEndOffset," +
                " p.comment_block commentBlock,p.comment_offset commentOffset," +
                " p.comment_end_block commentEndBlock,p.comment_end_offset commentEndOffset," +
                " p.editing_board_id editingBoardId" +
                " FROM page_presence p JOIN users u ON u.id=p.user_id"
                + " LEFT JOIN departments d ON d.id=u.department_id"
                + (privacy ? " LEFT JOIN user_document_privacy up ON up.user_id=u.id" : "") +
                " WHERE p.page_id=? AND u.active=1 AND p.last_seen >= NOW() - INTERVAL " + ACTIVE_SECONDS + " SECOND" +
                " ORDER BY p.last_seen DESC, u.name";
        List<Map<String, Object>> rows = jdbc.queryForList(sql, pageId);
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            int userId = ((Number) row.get("id")).intValue();
            if (access != null && !access.canRead(pageId, userId)) continue;
            Map<String, Object> item = new LinkedHashMap<>(row);
            boolean showAvatar = ((Number) row.get("showAvatar")).intValue() == 1;
            String name = String.valueOf(row.get("name"));
            item.put("showAvatar", showAvatar);
            item.put("avatarMode", showAvatar ? "initials" : "generic");
            item.put("avatarText", showAvatar && !name.isEmpty()
                    ? name.substring(0, name.offsetByCodePoints(0, 1)) : "👤");
            item.put("avatarUrl", null);
            result.add(item);
        }
        return result;
    }

    private static Map<String, Object> result(List<Map<String, Object>> readers) {
        return Map.of("readers", readers, "count", readers.size());
    }

    /** Best-effort removal when a client closes or navigates away from the page. */
    public void leave(int pageId, int userId) {
        jdbc.update("DELETE FROM page_presence WHERE page_id=? AND user_id=?", pageId, userId);
    }

    private boolean privacyTableReady() {
        if (Boolean.TRUE.equals(privacyTableReady)) return true;
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLES" +
                        " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='user_document_privacy'",
                Integer.class);
        boolean ready = count != null && count > 0;
        if (ready) privacyTableReady = true;
        return ready;
    }
}
