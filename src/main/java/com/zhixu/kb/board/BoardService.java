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
    /** A single text box holds at most this many characters (PRD §4.1, F-5). */
    public static final int MAX_TEXT_LENGTH = 1500;
    public static final int MAX_TITLE = 120;
    public static final int MAX_THEME = 16;
    private static final List<String> NODE_TYPES = List.of("shape", "text", "sticky", "connector", "group");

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
                        + "(SELECT COUNT(*) FROM board_nodes n WHERE n.board_id=b.id) nodeCount"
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

    /** The canvas objects of a board, in draw order. */
    public List<Map<String, Object>> nodes(int boardId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,parent_id,type,subtype,x,y,width,height,rotation,z_index,text,style,data"
                        + " FROM board_nodes WHERE board_id=? ORDER BY z_index,id", boardId);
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
        String type = text(node.get("type"));
        if (type.isEmpty()) throw ApiException.badRequest("画布对象缺少类型");
        if (!NODE_TYPES.contains(type)) throw ApiException.badRequest("画布对象类型无效");
        assertCapacity(boardId, type);
        String subtype = text(node.get("subtype"));
        Integer parentId = integer(node.get("parentId"));
        if (parentId != null && !exists(boardId, parentId)) {
            throw ApiException.badRequest("父对象不存在");
        }
        validateConnector(boardId, type, node.get("data"));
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
            sets.add(key + "=?");
            args.add(number(payload.get(key)));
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
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT type,data FROM board_nodes WHERE board_id=? AND id=?", boardId, nodeId);
        if (rows.isEmpty()) return false;
        String type = text(rows.get(0).get("type"));
        validateConnector(boardId, type, data);
        Map<String, Object> merged = readObject((String) rows.get(0).get("data"));
        merged.putAll(data);
        return jdbc.update("UPDATE board_nodes SET data=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id=?",
                writeObject(merged), boardId, nodeId) > 0;
    }

    /**
     * Checks the ends of a connection line (PRD F-11). An end names the row of the object it
     * is attached to, or null for a free end; the row has to be another object of this board,
     * and the line has to end somewhere. Data of other node types is left alone.
     */
    private void validateConnector(int boardId, String type, Object data) {
        if (!"connector".equals(type)) return;
        if (!(data instanceof Map<?, ?> map)) return;
        for (String key : List.of("fromNodeId", "toNodeId")) {
            if (!map.containsKey(key) || map.get(key) == null) continue;
            Integer id = integer(map.get(key));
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
                        + " UNION ALL SELECT n.id, t.depth + 1 FROM board_nodes n JOIN t ON n.parent_id = t.id"
                        + " WHERE n.board_id=?)"
                        + " SELECT id, MAX(depth) AS depth FROM t GROUP BY id ORDER BY depth DESC, id DESC",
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
    }

    /** Moves objects into a group, or out of it when {@code parentId} is null. */
    public void reparent(int boardId, Integer parentId, List<Integer> memberIds) {
        if (memberIds.isEmpty()) return;
        if (parentId != null && !exists(boardId, parentId)) {
            throw ApiException.badRequest("父对象不存在");
        }
        if (parentId != null) {
            Integer count = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND id=? AND type='group'",
                    Integer.class, boardId, parentId);
            if (count == null || count == 0) throw ApiException.badRequest("分组对象不存在");
        }
        List<Object> args = new ArrayList<>();
        args.add(parentId);
        args.add(boardId);
        for (Integer id : memberIds) args.add(id);
        jdbc.update("UPDATE board_nodes SET parent_id=?,updated_at=CURRENT_TIMESTAMP WHERE board_id=? AND id IN ("
                + placeholders(memberIds.size()) + ")", args.toArray());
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
        } else {
            return;
        }
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND type=?",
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
