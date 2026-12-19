package com.zhixu.kb.board;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Db;
import com.zhixu.kb.page.PageService;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.function.IntFunction;

/**
 * The boards of a page. A board is a block inside a page: it inherits the page's permissions
 * and never appears in the trash on its own.
 *
 * <p>The canvas objects live in {@code board_nodes}, one row per object, so a single object can
 * be updated without rewriting the whole tree (see PRD §6.1). This service owns those rows;
 * {@link BoardCollabService} owns the operation log and the sequencing.
 */
@Service
public class BoardService {
    /** A board may hold at most this many base shapes (PRD §6.1, Q5). */
    public static final int MAX_SHAPES = 6000;
    /** A board may hold at most this many independent text boxes (PRD §6.1, Q5). */
    public static final int MAX_TEXTS = 600;
    /** A board may hold at most this many tables (PRD F-52; tables do not count as shapes). */
    public static final int MAX_TABLES = 200;
    /** A table is at most 100 columns × 100 rows and a cell holds at most 1,500 characters. */
    public static final int MAX_TABLE_SIDE = 100;
    public static final int MAX_TABLE_CELL_LENGTH = 1500;
    /** A single text box holds at most this many characters (PRD §4.1, F-5). */
    public static final int MAX_TEXT_LENGTH = 1500;
    public static final int MAX_TITLE = 120;
    public static final int MAX_THEME = 16;
    private static final List<String> NODE_TYPES = List.of("shape", "text", "sticky", "connector", "group", "table", "section");
    /** A section title holds at most this many characters (PRD board-section-and-exit-view F-5). */
    public static final int MAX_SECTION_TITLE = 1024;
    /** The object columns a recovered object is written with (AC-23). */
    private static final List<String> NODE_COLUMNS = List.of("parent_id", "type", "subtype", "x", "y", "width",
            "height", "rotation", "z_index", "text", "style", "data");

    private final JdbcTemplate jdbc;
    private final PageService pages;
    private final ObjectMapper json;

    public BoardService(JdbcTemplate jdbc, PageService pages, ObjectMapper json) {
        this.jdbc = jdbc;
        this.pages = pages;
        this.json = json;
    }

    /** The board row a request works on. */
    public record BoardRef(int id, int pageId, String title, String theme, long opSeq) {}

    /**
     * Loads the board and checks the caller may reach it. The page permission is checked before
     * anything about the board is reported, so a rejected request never leaks canvas content.
     */
    public BoardRef require(int boardId, User user, Role minimum) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,page_id,title,theme,op_seq,deleted_at FROM boards WHERE id=?", boardId);
        if (rows.isEmpty()) throw ApiException.notFound("画板不存在");
        Map<String, Object> row = rows.get(0);
        int pageId = ((Number) row.get("page_id")).intValue();
        pages.require(pageId, user, minimum);
        if (row.get("deleted_at") != null) throw ApiException.notFound("画板不存在");
        return new BoardRef(((Number) row.get("id")).intValue(), pageId,
                (String) row.get("title"), (String) row.get("theme"),
                ((Number) row.get("op_seq")).longValue());
    }

    /** Creates an empty board inside a page the caller may edit. */
    public Map<String, Object> create(int pageId, String title, User user) {
        pages.require(pageId, user, Role.editor);
        String clean = title == null ? "" : title.trim();
        if (clean.length() > MAX_TITLE) {
            throw ApiException.badRequest("画板标题不能超过 " + MAX_TITLE + " 字");
        }
        int id = Db.insert(jdbc,
                "INSERT INTO boards(page_id,title,theme,op_seq,created_by,updated_by) VALUES(?,?,'default',0,?,?)",
                pageId, clean, user.id(), user.id());
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", id);
        result.put("pageId", pageId);
        result.put("title", clean);
        result.put("theme", "default");
        result.put("opSeq", 0L);
        result.put("nodes", List.of());
        return result;
    }

    /** The boards of a page, without their canvas content. */
    public List<Map<String, Object>> list(int pageId, User user) {
        pages.require(pageId, user, Role.reader);
        return jdbc.queryForList(
                "SELECT b.id,b.title,b.theme,b.updated_at updatedAt,"
                        // A row kept for a redo (AC-23) is not an object of the board: it is out
                        // of every reader's sight (see `nodes()`), so it is not counted either.
                        + "(SELECT COUNT(*) FROM board_nodes n WHERE n.board_id=b.id"
                        + " AND n.recover_nonce IS NULL) nodeCount"
                        + " FROM boards b WHERE b.page_id=? AND b.deleted_at IS NULL ORDER BY b.id",
                pageId);
    }

    /** A board with its whole object tree. */
    public Map<String, Object> detail(int boardId, User user) {
        BoardRef board = require(boardId, user, Role.reader);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", board.id());
        result.put("pageId", board.pageId());
        result.put("title", board.title());
        result.put("theme", board.theme());
        result.put("opSeq", board.opSeq());
        result.put("updatedAt", updatedAt(board.id()));
        result.put("nodes", nodes(board.id()));
        return result;
    }

    /** Renames a board or switches its theme. Absent fields are left alone. */
    public Map<String, Object> update(int boardId, Map<String, Object> body, User user) {
        BoardRef board = require(boardId, user, Role.editor);
        String newTitle = board.title();
        String newTheme = board.theme();
        if (body.containsKey("title")) {
            newTitle = text(body.get("title")).trim();
            if (newTitle.length() > MAX_TITLE) {
                throw ApiException.badRequest("画板标题不能超过 " + MAX_TITLE + " 字");
            }
        }
        if (body.containsKey("theme")) {
            newTheme = text(body.get("theme")).trim();
            if (newTheme.isEmpty()) newTheme = "default";
            if (newTheme.length() > MAX_THEME) {
                throw ApiException.badRequest("画板主题不能超过 " + MAX_THEME + " 个字符");
            }
        }
        jdbc.update("UPDATE boards SET title=?,theme=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                newTitle, newTheme, user.id(), boardId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", boardId);
        result.put("title", newTitle);
        result.put("theme", newTheme);
        result.put("updatedAt", updatedAt(boardId));
        return result;
    }

    /** Soft deletes a board. The board leaves the page but keeps its rows for an undelete. */
    public void delete(int boardId, User user) {
        require(boardId, user, Role.editor);
        // A board deleted on its own is not part of the page's trash, so it is never brought
        // back when the page is restored.
        jdbc.update("UPDATE boards SET deleted_at=CURRENT_TIMESTAMP,deleted_with_page=0,updated_by=?,updated_at=CURRENT_TIMESTAMP"
                + " WHERE id=? AND deleted_at IS NULL", user.id(), boardId);
    }

    public Object updatedAt(int boardId) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT updated_at FROM boards WHERE id=?", boardId);
        return rows.isEmpty() ? null : rows.get(0).get("updated_at");
    }

    /**
     * The canvas objects of a board, in draw order. A row waiting for an undo to be redone is
     * not one of them: it stays out until the redo recovers it (AC-23).
     */
    public List<Map<String, Object>> nodes(int boardId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,parent_id,type,subtype,x,y,width,height,rotation,z_index,text,style,data"
                        + " FROM board_nodes WHERE board_id=? AND recover_nonce IS NULL ORDER BY z_index,id", boardId);
        List<Map<String, Object>> nodes = new ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) {
            Map<String, Object> node = new LinkedHashMap<>();
            node.put("id", ((Number) row.get("id")).intValue());
            Object parentId = row.get("parent_id");
            node.put("parentId", parentId == null ? null : ((Number) parentId).intValue());
            node.put("type", row.get("type"));
            node.put("subtype", row.get("subtype"));
            node.put("x", number(row.get("x")));
            node.put("y", number(row.get("y")));
            node.put("width", number(row.get("width")));
            node.put("height", number(row.get("height")));
            node.put("rotation", number(row.get("rotation")));
            node.put("zIndex", ((Number) row.get("z_index")).intValue());
            node.put("text", row.get("text"));
            node.put("style", readObject((String) row.get("style")));
            node.put("data", readObject((String) row.get("data")));
            nodes.add(node);
        }
        return nodes;
    }

    /**
     * Adds one canvas object. The service checks the capacity limits before the row is
     * written; the database has no constraint for it (PRD §6.1).
     */
    public int insertNode(int boardId, Map<String, Object> node, User user) {
        return insertNode(boardId, node, user, id -> null);
    }

    /**
     * Adds one canvas object of a batch. {@code insertedEarlier} names the client ids of the
     * rows the earlier inserts of the same batch created (a group row and the ends of a copied
     * connection line are named that way): those ids are rows of this batch, not rows already
     * in the table, so they resolve to the row the insert created before they are validated.
     *
     * @param rowOfBatch the row an earlier insert of the same batch created for a client id,
     *                   or null when the client id has no insert in the batch
     */
    public int insertNode(int boardId, Map<String, Object> node, User user,
                          IntFunction<Integer> rowOfBatch) {
        String type = text(node.get("type"));
        if (type.isEmpty()) throw ApiException.badRequest("画布对象缺少类型");
        if (!NODE_TYPES.contains(type)) throw ApiException.badRequest("画布对象类型无效");
        assertCapacity(boardId, type);
        String subtype = text(node.get("subtype"));
        Integer parentId = integer(node.get("parentId"));
        if (parentId != null && parentId < 0) parentId = rowOfBatch.apply(parentId);
        if (parentId != null && !exists(boardId, parentId)) {
            throw ApiException.badRequest("父对象不存在");
        }
        if ("section".equals(type) && parentId != null) {
            throw ApiException.badRequest("分区不能嵌套");
        }
        if (parentId != null) assertContainer(boardId, parentId);
        validateConnector(boardId, type, node.get("data"), rowOfBatch);
        if ("table".equals(type)) validateTable(node.get("data"));
        if ("section".equals(type)) validateSection(node.get("data"));
        int zIndex = node.containsKey("zIndex") ? integer(node.get("zIndex")) : 0;
        String content = text(node.get("text"));
        if (content.length() > MAX_TEXT_LENGTH) {
            throw ApiException.badRequest("单个文本框最多 " + MAX_TEXT_LENGTH + " 个字符");
        }
        return Db.insert(jdbc,
                "INSERT INTO board_nodes(board_id,parent_id,type,subtype,x,y,width,height,rotation,z_index,text,style,data)"
                        + " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                boardId, parentId, type, subtype,
                number(node.get("x")), number(node.get("y")),
                number(node.get("width")), number(node.get("height")),
                number(node.get("rotation")), zIndex, content,
                writeObject(node.get("style")), writeObject(node.get("data")));
    }

    /** Moves or resizes an object. Only the given fields are written. */
    public boolean transform(int boardId, int nodeId, Map<String, Object> payload) {
        List<String> sets = new ArrayList<>();
        List<Object> args = new ArrayList<>();
        for (String key : List.of("x", "y", "width", "height", "rotation")) {
            if (!payload.containsKey(key)) continue;
            Double value = number(payload.get(key));
            // Rotation 0 and a zero size are legitimate; an absent coordinate on a partial
            // update (a client that did not see the whole object) is not.
            if (value == null && !"rotation".equals(key)) {
                throw ApiException.badRequest("画布对象缺少坐标");
            }
            sets.add(key + "=?");
            args.add(value == null ? 0.0 : value);
        }
        if (sets.isEmpty()) return false;
        args.add(boardId);
        args.add(nodeId);
        return jdbc.update("UPDATE board_nodes SET " + String.join(",", sets)
                + ",updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?", args.toArray()) > 0;
    }

    /** Replaces the text of an object. */
    public boolean updateText(int boardId, int nodeId, String value) {
        if (!exists(boardId, nodeId)) return false;
        if (value.length() > MAX_TEXT_LENGTH) {
            throw ApiException.badRequest("单个文本框最多 " + MAX_TEXT_LENGTH + " 个字符");
        }
        return jdbc.update("UPDATE board_nodes SET text=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?",
                value, boardId, nodeId) > 0;
    }

    /** Replaces the shape subtype of an object (PRD F-23 更改图形). */
    public boolean updateSubtype(int boardId, int nodeId, String subtype) {
        if (!exists(boardId, nodeId)) return false;
        String value = subtype == null ? "" : subtype.trim();
        if (value.isEmpty() || value.length() > 64) {
            throw ApiException.badRequest("图形类型无效");
        }
        return jdbc.update("UPDATE board_nodes SET subtype=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?",
                value, boardId, nodeId) > 0;
    }

    /** Merges the given style keys into the object's style. */
    public boolean updateStyle(int boardId, int nodeId, Map<String, Object> style) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT style FROM board_nodes WHERE board_id=? AND id=?", boardId, nodeId);
        if (rows.isEmpty()) return false;
        Map<String, Object> merged = readObject((String) rows.get(0).get("style"));
        merged.putAll(style);
        return jdbc.update("UPDATE board_nodes SET style=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?",
                writeObject(merged), boardId, nodeId) > 0;
    }

    /**
     * Merges the given keys into the object's type-private data (the ends of a connection
     * line, the member list of a group). Only the delivered keys are written, so two clients
     * changing different keys of one object keep both.
     */
    public boolean updateData(int boardId, int nodeId, Map<String, Object> data) {
        return updateData(boardId, nodeId, data, id -> null);
    }

    /**
     * Merges data into an object of a batch. A connection line end that names an insert of the
     * same batch is resolved to the row that insert created before it is validated.
     */
    public boolean updateData(int boardId, int nodeId, Map<String, Object> data,
                              IntFunction<Integer> rowOfBatch) {
        return updateData(boardId, nodeId, data, rowOfBatch, List.of());
    }

    /**
     * Writes the data of an object. The keys are merged into the stored data; the keys named
     * in `remove` are taken away, so a key a change added (the `ends` of a drawn line) is
     * gone again when it is undone.
     */
    public boolean updateData(int boardId, int nodeId, Map<String, Object> data,
                              IntFunction<Integer> rowOfBatch, List<String> remove) {
        // The object of a batch that is still in this batch is named by its client id: its row
        // is the one `rowOfBatch` answers, written by the insert in front of this op.
        if (nodeId < 0) {
            Integer row = rowOfBatch.apply(nodeId);
            if (row == null || row <= 0) {
                throw ApiException.badRequest("连线对象不存在");
            }
            nodeId = row;
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT type,data FROM board_nodes WHERE board_id=? AND id=?", boardId, nodeId);
        if (rows.isEmpty()) return false;
        String type = text(rows.get(0).get("type"));
        validateConnector(boardId, type, data, rowOfBatch);
        Map<String, Object> merged = readObject((String) rows.get(0).get("data"));
        merged.putAll(data);
        for (String key : remove) merged.remove(key);
        if ("table".equals(type)) validateTable(merged);
        if ("section".equals(type)) validateSection(merged);
        return jdbc.update("UPDATE board_nodes SET data=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?",
                writeObject(merged), boardId, nodeId) > 0;
    }

    /**
     * Checks a table's data (PRD F-52/F-53): at most 100×100 cells, 1,500 characters per
     * cell, and merges that stay inside the grid.
     */
    @SuppressWarnings("unchecked")
    private void validateTable(Object raw) {
        if (!(raw instanceof Map<?, ?> map)) return;
        int cols = tableSide(map.get("cols"), 3);
        int rows = tableSide(map.get("rows"), 4);
        Object cells = map.get("cells");
        if (cells instanceof Map<?, ?> cellMap) {
            for (Object value : cellMap.values()) {
                if (value != null && String.valueOf(value).length() > MAX_TABLE_CELL_LENGTH) {
                    throw ApiException.badRequest("单元格最多 " + MAX_TABLE_CELL_LENGTH + " 个字符");
                }
            }
        } else if (cells instanceof List<?> rowsList) {
            for (Object row : rowsList) {
                if (!(row instanceof List<?> rowList)) continue;
                for (Object value : rowList) {
                    if (value != null && String.valueOf(value).length() > MAX_TABLE_CELL_LENGTH) {
                        throw ApiException.badRequest("单元格最多 " + MAX_TABLE_CELL_LENGTH + " 个字符");
                    }
                }
            }
        }
        Object merges = map.get("merges");
        if (merges instanceof List<?> list) {
            if (list.size() > cols * rows) throw ApiException.badRequest("表格合并单元格无效");
            for (Object entry : list) {
                int r = -1, c = -1, rowSpan = 1, colSpan = 1;
                if (entry instanceof List<?> values && values.size() >= 4) {
                    r = tableInt(values.get(0), -1);
                    c = tableInt(values.get(1), -1);
                    rowSpan = tableInt(values.get(2), 1);
                    colSpan = tableInt(values.get(3), 1);
                } else if (entry instanceof Map<?, ?> value) {
                    r = tableInt(value.get("r"), -1);
                    c = tableInt(value.get("c"), -1);
                    rowSpan = tableInt(value.get("rowSpan"), 1);
                    colSpan = tableInt(value.get("colSpan"), 1);
                } else {
                    continue;
                }
                if (r < 0 || c < 0 || rowSpan < 1 || colSpan < 1 || r + rowSpan > rows || c + colSpan > cols) {
                    throw ApiException.badRequest("表格合并单元格无效");
                }
            }
        }
    }

    private static int tableSide(Object raw, int fallback) {
        if (raw == null) return fallback;
        int value;
        if (raw instanceof Number number) {
            value = number.intValue();
        } else {
            try {
                value = Integer.parseInt(String.valueOf(raw).trim());
            } catch (NumberFormatException e) {
                throw ApiException.badRequest("表格尺寸无效");
            }
        }
        if (value < 1 || value > MAX_TABLE_SIDE) {
            throw ApiException.badRequest("表格尺寸无效：最多 " + MAX_TABLE_SIDE + " 行 " + MAX_TABLE_SIDE + " 列");
        }
        return value;
    }

    private static int tableInt(Object raw, int fallback) {
        if (raw == null) return fallback;
        if (raw instanceof Number number) return (int) Math.floor(number.doubleValue());
        try {
            return (int) Math.floor(Double.parseDouble(String.valueOf(raw).trim()));
        } catch (NumberFormatException e) {
            return fallback;
        }
    }

    /**
     * Checks the ends of a connection line (PRD F-11). An end names the row of the object it
     * is attached to, or null for a free end; the row has to be another object of this board,
     * and the line has to end somewhere. Data of other node types is left alone.
     */
    private void validateConnector(int boardId, String type, Object data) {
        validateConnector(boardId, type, data, id -> null);
    }

    private void validateConnector(int boardId, String type, Object data,
                                   IntFunction<Integer> rowOfBatch) {
        if (!"connector".equals(type)) return;
        if (!(data instanceof Map<?, ?> map)) return;
        for (String key : List.of("fromNodeId", "toNodeId")) {
            if (!map.containsKey(key) || map.get(key) == null) continue;
            Integer id = integer(map.get(key));
            if (id != null && id < 0) {
                Integer row = rowOfBatch.apply(id);
                if (row != null && row.intValue() > 0) continue;
            }
            if (id == null || !exists(boardId, id)) {
                throw ApiException.badRequest("连线端点对象不存在");
            }
        }
    }

    /** Moves an object in the draw order. */
    public boolean reorder(int boardId, int nodeId, int zIndex) {
        return jdbc.update("UPDATE board_nodes SET z_index=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?",
                zIndex, boardId, nodeId) > 0;
    }

    /** Removes objects and everything below them. */
    public void remove(int boardId, List<Integer> nodeIds) {
        if (nodeIds.isEmpty()) return;
        List<Integer> roots = new ArrayList<>(new LinkedHashSet<>(nodeIds));
        List<Object> args = new ArrayList<>();
        args.add(boardId);
        args.addAll(roots);
        args.add(boardId);
        // Depth of every removed node below its removed root, roots at level 0. A node that is
        // both a root and the descendant of another root keeps its deepest level, so members are
        // always deleted before their group no matter which ids were created first (PRD §6.1
        // design note 2: no cascade, the service walks the tree bottom-up).
        List<Map<String, Object>> nodes = jdbc.queryForList(
                "WITH RECURSIVE t(id, depth) AS ("
                        + "SELECT id, 0 FROM board_nodes WHERE board_id=? AND id IN ("
                        + placeholders(roots.size()) + ")"
                        + " UNION ALL SELECT n.id, t.depth + 1 FROM t JOIN board_nodes n ON n.parent_id = t.id)"
                        + " SELECT t.id, MAX(t.depth) AS depth FROM t JOIN board_nodes n ON n.id = t.id"
                        + " WHERE n.board_id=? GROUP BY t.id ORDER BY MAX(t.depth) DESC, t.id DESC",
                args.toArray());
        Map<Integer, List<Integer>> levels = new LinkedHashMap<>();
        for (Map<String, Object> node : nodes) {
            int depth = ((Number) node.get("depth")).intValue();
            levels.computeIfAbsent(depth, key -> new ArrayList<>())
                    .add(((Number) node.get("id")).intValue());
        }
        for (List<Integer> level : levels.values()) {
            // A row that still waits for a redo is replaced by this remove: the redo it belonged
            // to is gone (the user made another change).
            jdbc.update("DELETE FROM board_nodes WHERE id IN (" + placeholders(level.size())
                            + ") AND recover_nonce IS NOT NULL",
                    level.toArray());
            jdbc.update("DELETE FROM board_nodes WHERE id IN (" + placeholders(level.size()) + ")",
                    level.toArray());
        }
    }

    /**
     * Removes objects for an undo (AC-23) that may still be redone. The rows are not deleted: they
     * stay in {@code board_nodes} under {@code nonce}, marked in the same write, which is how a
     * batch that leaves a row unmarked replaces a row still waiting for an older undo (the redo it
     * belonged to was cleared by the change of this batch). {@link #nodes(int)} and
     * {@link #revive} decide what a reader sees; {@link #remove} replaces rows that still wait.
     */
    public void undoRemove(int boardId, List<Integer> nodeIds, String nonce) {
        List<Integer> rows = subtree(boardId, nodeIds);
        if (rows.isEmpty()) return;
        List<Object> args = new ArrayList<>();
        args.add(nonce);
        args.add(boardId);
        args.addAll(rows);
        jdbc.update("UPDATE board_nodes SET recover_nonce=? WHERE board_id=? AND id IN ("
                        + placeholders(rows.size()) + ") AND recover_nonce IS NULL",
                args.toArray());
    }

    /**
     * Restores a row that was removed for an undo, with the object the redo sends (the redo writes
     * the object as it was: a member moved together with its group since then keeps the position
     * the group has now). The row keeps its id; its id is a row of this board, so it survives a
     * reload.
     */
    public boolean revive(int boardId, int nodeId, Map<String, Object> node, String nonce) {
        return jdbc.update("UPDATE board_nodes SET " + reviveSets()
                        + ",recover_nonce=NULL,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=? AND recover_nonce=?",
                rowsOf(List.of(node), boardId, nodeId, nonce).get(0)) > 0;
    }

    /**
     * Writes the object of the row a revive of `updateData`/`transform` in this request names
     * (the operation is applied as `revive` does, without the stamp); the revive that repeats a
     * row the request already wrote is not run again.
     */
    public int writeRevived(int boardId, List<Map<String, Object>> nodes) {
        if (nodes.isEmpty()) return 0;
        List<Object[]> rows = rowsOf(nodes, boardId, 0, "");
        return nodes.isEmpty() ? 0 : jdbc.batchUpdate("UPDATE board_nodes SET " + reviveSets()
                + ",recover_nonce=NULL,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?", rows).length;
    }

    private List<Object[]> rowsOf(List<Map<String, Object>> nodes, int boardId, int nodeId, String nonce) {
        List<Object[]> rows = new ArrayList<>();
        for (Map<String, Object> node : nodes) {
            List<Object> args = reviveArgs(node);
            args.add(boardId);
            args.add(node.get("id") instanceof Number id ? id.intValue() : nodeId);
            if (!nonce.isEmpty()) args.add(nonce);
            rows.add(args.toArray());
        }
        return rows;
    }

    /** The object columns of a row a revive writes, in the order of {@link #NODE_COLUMNS}. */
    @SuppressWarnings("unchecked")
    private List<Object> reviveArgs(Map<String, Object> node) {
        List<Object> args = new ArrayList<>();
        for (String column : NODE_COLUMNS) {
            String key = switch (column) {
                case "parent_id" -> "parentId";
                case "z_index" -> "zIndex";
                default -> column;
            };
            Object value = node.get(key);
            if ("parent_id".equals(column)) {
                args.add(integer(value));
            } else if ("type".equals(column) || "subtype".equals(column) || "text".equals(column)) {
                args.add(text(value));
            } else if ("style".equals(column) || "data".equals(column)) {
                args.add(writeObject(value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of()));
            } else {
                Double number = number(value);
                args.add(number == null ? 0.0 : number);
            }
        }
        return args;
    }

    private static String reviveSets() {
        List<String> sets = new ArrayList<>();
        for (String column : NODE_COLUMNS) sets.add(column + "=?");
        return String.join(",", sets);
    }

    /** The rows of the given objects and of every object below them. */
    private List<Integer> subtree(int boardId, List<Integer> nodeIds) {
        if (nodeIds.isEmpty()) return List.of();
        List<Integer> roots = new ArrayList<>(new LinkedHashSet<>(nodeIds));
        List<Object> args = new ArrayList<>();
        args.add(boardId);
        args.addAll(roots);
        args.add(boardId);
        List<Map<String, Object>> nodes = jdbc.queryForList(
                "WITH RECURSIVE t(id) AS ("
                        + "SELECT id FROM board_nodes WHERE board_id=? AND id IN ("
                        + placeholders(roots.size()) + ")"
                        + " UNION ALL SELECT n.id FROM t JOIN board_nodes n ON n.parent_id = t.id)"
                        + " SELECT t.id FROM t JOIN board_nodes n ON n.id = t.id WHERE n.board_id=?",
                args.toArray());
        List<Integer> rows = new ArrayList<>(nodes.size());
        for (Map<String, Object> node : nodes) rows.add(((Number) node.get("id")).intValue());
        return rows;
    }

    /**
     * Deletes a group row only. An ungroup has moved its members out already, so nothing is
     * below the row; a row that still has members is left alone (the service refuses to
     * orphan them) and the members are moved to the root by the ungroup itself.
     */
    public void removeGroupRow(int boardId, Integer groupId) {
        List<Map<String, Object>> below = jdbc.queryForList(
                "SELECT id FROM board_nodes WHERE board_id=? AND parent_id=?", boardId, groupId);
        if (!below.isEmpty()) {
            throw ApiException.badRequest("分组仍有成员，不能删除");
        }
        jdbc.update("DELETE FROM board_nodes WHERE board_id=? AND id=? AND type='group'", boardId, groupId);
    }

    /** Moves objects into a group, or out of it when {@code parentId} is null. */
    public void reparent(int boardId, Integer parentId, List<Integer> memberIds) {
        // A group is not a member of itself. The client sends the group row among the ends the
        // members no longer name (the ungroup of the front store collects them by the row),
        // and a self-parent would keep the row below itself.
        List<Integer> members = new ArrayList<>();
        for (Integer id : new LinkedHashSet<>(memberIds)) {
            if (id != null && !id.equals(parentId)) members.add(id);
        }
        if (members.isEmpty()) return;
        if (parentId != null && !exists(boardId, parentId)) {
            throw ApiException.badRequest("父对象不存在");
        }
        if (parentId != null) assertContainer(boardId, parentId);
        for (Integer id : members) {
            Integer count = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND id=? AND type='section'",
                    Integer.class, boardId, id);
            if (count != null && count > 0) throw ApiException.badRequest("分区不能嵌套");
        }
        // Only existing rows are touched: a section that is its own parent is not written.
        jdbc.update("UPDATE board_nodes SET parent_id=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id IN ("
                + placeholders(members.size()) + ")", combineArgs(parentId, boardId, members));
    }

    /** A parent must be a group or a section (PRD F-1: section/group containers only). */
    private void assertContainer(int boardId, int parentId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND id=? AND type IN ('group','section')",
                Integer.class, boardId, parentId);
        if (count == null || count == 0) throw ApiException.badRequest("父对象必须是分区或分组");
    }

    private static Object[] combineArgs(Integer parentId, int boardId, List<Integer> members) {
        List<Object> args = new ArrayList<>();
        args.add(parentId);
        args.add(boardId);
        args.addAll(members);
        return args.toArray();
    }

    /** Validates the data of a section: title length and the fill colour / opacity. */
    private static void validateSection(Object raw) {
        if (!(raw instanceof Map<?, ?> data)) return;
        if (data.containsKey("title") && data.get("title") != null) {
            String title = String.valueOf(data.get("title"));
            if (title.length() > MAX_SECTION_TITLE) {
                throw ApiException.badRequest("分区标题最多 " + MAX_SECTION_TITLE + " 个字符");
            }
        }
        if (data.containsKey("fillColor") && data.get("fillColor") != null) {
            String fill = String.valueOf(data.get("fillColor")).trim();
            if (!fill.isEmpty() && !fill.matches("#[0-9a-fA-F]{6}")) {
                throw ApiException.badRequest("分区填充颜色无效");
            }
        }
        if (data.containsKey("fillOpacity") && data.get("fillOpacity") != null) {
            double opacity;
            if (data.get("fillOpacity") instanceof Number number) {
                opacity = number.doubleValue();
            } else {
                try {
                    opacity = Double.parseDouble(String.valueOf(data.get("fillOpacity")).trim());
                } catch (NumberFormatException e) {
                    throw ApiException.badRequest("分区透明度无效");
                }
            }
            if (!Double.isFinite(opacity) || opacity < 0 || opacity > 1) {
                throw ApiException.badRequest("分区透明度无效");
            }
        }
    }

    public boolean exists(int boardId, int nodeId) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND id=?",
                Integer.class, boardId, nodeId);
        return count != null && count > 0;
    }

    /**
     * Rejects a new object when the board is already at its limit. The count is taken from the
     * table, so objects added by the same batch are counted as well.
     */
    private void assertCapacity(int boardId, String type) {
        int limit;
        String label;
        if ("shape".equals(type)) {
            limit = MAX_SHAPES;
            label = "图形";
        } else if ("text".equals(type)) {
            limit = MAX_TEXTS;
            label = "文本框";
        } else if ("table".equals(type)) {
            limit = MAX_TABLES;
            label = "表格";
        } else {
            return;
        }
        // Rows kept for a redo (AC-23) do not take a place: an undo followed by a redo would
        // otherwise count the same object twice and keep the user out of the limit.
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND type=? AND recover_nonce IS NULL",
                Integer.class, boardId, type);
        if (count != null && count >= limit) {
            throw ApiException.badRequest("单张画板最多支持 " + limit + " 个" + label + "，已达上限");
        }
    }

    /** Serializes a style or data map for the JSON column. */
    public String writeObject(Object value) {
        try {
            return json.writeValueAsString(value == null ? Map.of() : value);
        } catch (Exception e) {
            throw ApiException.badRequest("画布对象数据格式无效");
        }
    }

    /** Reads a style or data column back into a map. */
    public Map<String, Object> readObject(String value) {
        if (value == null || value.isBlank()) return new LinkedHashMap<>();
        try {
            Map<String, Object> parsed = json.readValue(value, new TypeReference<LinkedHashMap<String, Object>>() {});
            return parsed == null ? new LinkedHashMap<>() : new LinkedHashMap<>(parsed);
        } catch (Exception e) {
            return new LinkedHashMap<>();
        }
    }

    private static String placeholders(int count) {
        return String.join(",", Collections.nCopies(count, "?"));
    }

    private static String text(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private static Integer integer(Object value) {
        // A JSON null (a connection line whose end is still free) is absent, not the text
        // "null": String.valueOf(null) would reach Integer.valueOf and be refused.
        if (value == null) return null;
        if (value instanceof Number n) return n.intValue();
        if (String.valueOf(value).isBlank()) return null;
        try {
            return Integer.valueOf(String.valueOf(value));
        } catch (NumberFormatException e) {
            throw ApiException.badRequest("节点 id 必须是数字");
        }
    }

    private static double number(Object value) {
        if (value == null || String.valueOf(value).isBlank()) return 0;
        if (value instanceof Number n) return n.doubleValue();
        try {
            return Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException e) {
            throw ApiException.badRequest("画布坐标必须是数字");
        }
    }
}
