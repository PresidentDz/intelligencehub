package com.zhixu.kb.board;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Housekeeping for the boards of a page: moving them to the trash with the page, bringing them
 * back, and deleting them for good.
 *
 * <p>It lives in the board package and only needs the database, so the page service can call it
 * without a circular dependency.
 */
@Service
public class BoardCleanupService {
    private final JdbcTemplate jdbc;

    public BoardCleanupService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Deletes the boards of the given pages for good, with their objects and snapshots.
     *
     * <p>The canvas objects are deleted from the deepest group outwards. Their self-referencing
     * foreign key has no cascade on purpose (PRD §6.1), so deleting a group before its members
     * would be refused by the database; the service layer walks the tree instead (PRD §6.1
     * design note 2).
     */
    @Transactional
    public void purgePages(List<Integer> pageIds) {
        if (pageIds == null || pageIds.isEmpty()) return;
        List<Integer> boardIds = jdbc.queryForList(
                "SELECT id FROM boards WHERE page_id IN (" + placeholders(pageIds.size()) + ")",
                Integer.class, pageIds.toArray());
        if (boardIds.isEmpty()) return;
        deleteNodes(boardIds);
        // The snapshots of a board die with it; they are removed here instead of relying on the
        // cascade so that the whole board is gone even if the chain is broken.
        jdbc.update("DELETE FROM board_snapshots WHERE board_id IN (" + placeholders(boardIds.size()) + ")",
                boardIds.toArray());
        jdbc.update("DELETE FROM boards WHERE id IN (" + placeholders(boardIds.size()) + ")",
                boardIds.toArray());
    }

    /**
     * Moves the boards of the given pages to the trash together with the pages. Only boards that
     * are still alive are touched, so a board that was deleted on its own keeps its own state.
     */
    public void trashWithPages(List<Integer> pageIds, Timestamp deletedAt) {
        if (pageIds == null || pageIds.isEmpty()) return;
        List<Object> args = new ArrayList<>();
        args.add(deletedAt);
        args.addAll(pageIds);
        jdbc.update("UPDATE boards SET deleted_at=?,deleted_with_page=1,updated_at=CURRENT_TIMESTAMP"
                + " WHERE deleted_at IS NULL AND page_id IN (" + placeholders(pageIds.size()) + ")",
                args.toArray());
    }

    /**
     * Brings back the boards that went to the trash with the page. A board that was deleted on
     * its own is never brought back, no matter when it was deleted.
     */
    public void restoreWithPage(int pageId) {
        jdbc.update("UPDATE boards SET deleted_at=NULL,deleted_with_page=0,updated_at=CURRENT_TIMESTAMP"
                + " WHERE deleted_with_page=1 AND page_id=?", pageId);
    }

    /** Deletes the canvas objects of the given boards, the members of a group before the group. */
    private void deleteNodes(List<Integer> boardIds) {
        String in = placeholders(boardIds.size());
        List<Object> args = new ArrayList<>();
        args.addAll(boardIds);
        args.addAll(boardIds);
        // The depth of every object below its root; the deepest level is deleted first.
        List<Map<String, Object>> nodes = jdbc.queryForList(
                "WITH RECURSIVE t(id, depth) AS ("
                        + "SELECT id, 0 FROM board_nodes WHERE board_id IN (" + in + ") AND parent_id IS NULL"
                        + " UNION ALL "
                        + "SELECT n.id, t.depth + 1 FROM board_nodes n JOIN t ON n.parent_id = t.id"
                        + " WHERE n.board_id IN (" + in + "))"
                        + " SELECT id, depth FROM t ORDER BY depth DESC, id DESC",
                args.toArray());
        Map<Integer, List<Integer>> levels = new LinkedHashMap<>();
        for (Map<String, Object> node : nodes) {
            int depth = ((Number) node.get("depth")).intValue();
            levels.computeIfAbsent(depth, key -> new ArrayList<>())
                    .add(((Number) node.get("id")).intValue());
        }
        for (List<Integer> level : levels.values()) {
            jdbc.update("DELETE FROM board_nodes WHERE id IN (" + placeholders(level.size()) + ")",
                    level.toArray());
        }
        // Anything the walk did not reach (an object whose group is missing) goes last, the
        // members before their group, because a member always has the larger id.
        jdbc.update("DELETE FROM board_nodes WHERE board_id IN (" + in + ") ORDER BY id DESC",
                boardIds.toArray());
    }

    private static String placeholders(int count) {
        return String.join(",", Collections.nCopies(count, "?"));
    }
}
