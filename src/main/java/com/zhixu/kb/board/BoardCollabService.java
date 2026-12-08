package com.zhixu.kb.board;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Server-authoritative sequencer for the canvas objects of a board.
 *
 * <p>A client sends a batch of object operations together with the sequence number it based
 * them on. The server assigns the next sequence numbers in arrival order, writes the objects to
 * {@code board_nodes} first and only then answers, so the database is the single source of truth
 * (PRD §6.4). The operation log itself stays in memory: a client that fell too far behind is
 * told to reload the whole board instead.
 *
 * <p>This round implements the simplified semantics of iteration 1: operations are applied in
 * arrival order and the last write wins. Broadcasting over SSE and attribute-level merging are
 * iteration 3 and do not change this API.
 */
@Service
public class BoardCollabService {
    /** How many operations one client may send at once. */
    public static final int MAX_BATCH_OPS = 500;
    /** The data keys of a connection line that name the object at an end (PRD F-11). */
    private static final List<String> CONNECTOR_END_KEYS = List.of("fromNodeId", "toNodeId");
    /** How many operations are remembered per board for clients that fall behind. */
    private static final int MAX_LOG_OPS = 10_000;

    private record Entry(long seq, Map<String, Object> op, String clientId) {}

    private static final class Doc {
        long version;
        final ArrayDeque<Entry> log = new ArrayDeque<>();
    }

    private final JdbcTemplate jdbc;
    private final BoardService boards;
    private final TransactionTemplate tx;
    private final Map<Integer, Doc> docs = new ConcurrentHashMap<>();

    public BoardCollabService(JdbcTemplate jdbc, BoardService boards, PlatformTransactionManager transactions) {
        this.jdbc = jdbc;
        this.boards = boards;
        this.tx = new TransactionTemplate(transactions);
    }

    /**
     * Applies one batch of operations. The batch is written to the database before the answer
 * is produced; a client that based its batch on an outdated sequence gets a 409 with the
 * current sequence and {@code reset: true} so it can reload the board (PRD §6.2).
 */
    public Map<String, Object> apply(int boardId, long baseSeq, String clientId, List<?> rawOps, User user) {
        boards.require(boardId, user, Role.editor);
        if (rawOps == null || rawOps.isEmpty()) throw ApiException.badRequest("画板操作不能为空");
        if (rawOps.size() > MAX_BATCH_OPS) {
            throw ApiException.badRequest("一次最多提交 " + MAX_BATCH_OPS + " 个画板操作");
        }
        String client = clientId == null ? "" : clientId.trim();
        Doc doc = doc(boardId);
        synchronized (doc) {
            List<Map<String, Object>> applied = tx.execute(status -> {
                Long current = jdbc.queryForObject("SELECT op_seq FROM boards WHERE id=? FOR UPDATE",
                        Long.class, boardId);
                if (current == null) throw ApiException.notFound("画板不存在");
                if (baseSeq != current) {
                    throw ApiException.conflict("画板操作序列已更新，请重新同步",
                            Map.of("seq", current, "reset", true));
                }
                long seq = current;
                // The negative client ids of objects inserted earlier in this batch. A group
                // names its row and a copied connection line names its ends that way; they
                // are resolved to the rows the inserts created (PRD F-10, F-22).
                Map<Integer, String> clientRows = new HashMap<>();
                // The rows the inserts of this batch created, by their op id: an op after an
                // insert names the object by the client id the insert carried, whatever
                // position the insert had in the batch.
                Map<String, Integer> rows = new HashMap<>();
                List<Map<String, Object>> result = new ArrayList<>(rawOps.size());
                // The member links that wait for a group row whose insert has not been
                // resolved yet (the client named the group by the client id it also sent
                // as the row of the group's own insert): attached after the batch.
                List<PendingGroup> pendingGroups = new ArrayList<>();
                for (Object raw : rawOps) {
                    seq++;
                    result.add(applyOp(boardId, raw, user, clientRows, rows, pendingGroups));
                }
                for (PendingGroup pending : pendingGroups) {
                    Integer row = rows.get(clientRows.get(pending.clientId()));
                    if (row == null) throw ApiException.badRequest("分组对象不存在");
                    boards.reparent(boardId, row, pending.members());
                }
                jdbc.update("UPDATE boards SET op_seq=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                        seq, user.id(), boardId);
                return result;
            });
            long version = baseSeq + applied.size();
            for (int i = 0; i < applied.size(); i++) {
                doc.log.addLast(new Entry(baseSeq + 1 + i, applied.get(i), client));
            }
            while (doc.log.size() > MAX_LOG_OPS) doc.log.removeFirst();
            doc.version = version;
            List<String> clientIds = new ArrayList<>(applied.size());
            for (int i = 0; i < applied.size(); i++) clientIds.add(client);
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("seq", version);
            result.put("ops", applied);
            result.put("clientIds", clientIds);
            return result;
        }
    }

    /**
     * The operations a client is missing. A client that is further behind than the log reaches
     * gets {@code reset: true} and has to reload the whole board.
     */
    public Map<String, Object> since(int boardId, long since, User user) {
        boards.require(boardId, user, Role.reader);
        Doc doc = doc(boardId);
        synchronized (doc) {
            long version = doc.version;
            Long stored = jdbc.queryForObject("SELECT op_seq FROM boards WHERE id=?", Long.class, boardId);
            if (stored != null && stored > version) {
                // Another writer advanced the sequence, so the log cannot cover the gap.
                doc.version = stored;
                doc.log.clear();
                version = stored;
            }
            List<Map<String, Object>> ops = new ArrayList<>();
            List<String> clientIds = new ArrayList<>();
            boolean reset = false;
            if (since < 0 || since > version) {
                reset = true;
            } else if (since == version) {
                // The client is up to date.
            } else {
                for (Entry entry : doc.log) {
                    if (entry.seq() > since) {
                        ops.add(entry.op());
                        clientIds.add(entry.clientId());
                    }
                }
                if ((long) ops.size() != version - since) reset = true;
            }
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("seq", version);
            result.put("ops", reset ? List.of() : ops);
            result.put("clientIds", reset ? List.of() : clientIds);
            result.put("reset", reset);
            return result;
        }
    }

    /** The in-memory log of a board, seeded from the stored sequence number. */
    private Doc doc(int boardId) {
        return docs.computeIfAbsent(boardId, id -> {
            Doc doc = new Doc();
            Long seq = jdbc.queryForObject("SELECT op_seq FROM boards WHERE id=?", Long.class, id);
            doc.version = seq == null ? 0 : seq;
            return doc;
        });
    }

    /** Applies one operation to the canvas objects and returns the applied form of it. */
    @SuppressWarnings("unchecked")
    private record PendingGroup(int clientId, List<Integer> members) {}

    private Map<String, Object> applyOp(int boardId, Object raw, User user, Map<Integer, String> clientRows,
                                        Map<String, Integer> rows, List<PendingGroup> pendingGroups) {
        if (!(raw instanceof Map<?, ?> map)) throw ApiException.badRequest("画板操作格式无效");
        Map<String, Object> op = (Map<String, Object>) map;
        String type = text(op.get("type"));
        String opId = text(op.get("opId"));
        Map<String, Object> payload = op.get("payload") instanceof Map<?, ?> given
                ? (Map<String, Object>) given : Map.of();
        Map<String, Object> applied = new LinkedHashMap<>();
        applied.put("opId", opId);
        applied.put("type", type);
        switch (type) {
            case "insert" -> {
                Object rawNode = payload.get("node");
                if (!(rawNode instanceof Map<?, ?> nodeMap)) throw ApiException.badRequest("画板操作缺少对象");
                Map<String, Object> node = new LinkedHashMap<>((Map<String, Object>) nodeMap);
                Integer clientNodeId = integer(node.get("id"));
                if (!node.containsKey("zIndex") && payload.containsKey("index")) {
                    node.put("zIndex", payload.get("index"));
                }
                Map<String, Object> data = new LinkedHashMap<>();
                Object rawData = node.get("data");
                if (rawData instanceof Map<?, ?> dataMap) {
                    for (Map.Entry<?, ?> entry : dataMap.entrySet()) {
                        data.put(String.valueOf(entry.getKey()), resolveClientId(String.valueOf(entry.getKey()), entry.getValue(), clientRows, rows));
                    }
                    node.put("data", data);
                }
                int nodeId = boards.insertNode(boardId, node, user);
                node.put("id", nodeId);
                // The id stands for the object the insert carries (`opId`) until the group op
                // of the same batch names its row.
                if (clientNodeId != null && clientNodeId < 0) {
                    clientRows.put(clientNodeId, opId);
                }
                rows.put(opId, nodeId);
                applied.put("nodeId", nodeId);
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("node", node);
                if (payload.containsKey("index")) out.put("index", payload.get("index"));
                if (clientNodeId != null) out.put("clientNodeId", clientNodeId);
                applied.put("payload", out);
            }
            case "remove" -> {
                List<Integer> nodeIds = integers(payload.get("nodeIds"));
                boards.remove(boardId, nodeIds);
                applied.put("payload", Map.of("nodeIds", nodeIds));
            }
            case "transform" -> {
                int nodeId = nodeId(op);
                boards.transform(boardId, nodeId, payload);
                applied.put("nodeId", nodeId);
                applied.put("payload", payload);
            }
            case "updateText" -> {
                int nodeId = nodeId(op);
                boards.updateText(boardId, nodeId, text(payload.get("text")));
                applied.put("nodeId", nodeId);
                applied.put("payload", Map.of("text", text(payload.get("text"))));
            }
            case "updateStyle" -> {
                int nodeId = nodeId(op);
                Object rawStyle = payload.get("style");
                if (!(rawStyle instanceof Map<?, ?> styleMap)) throw ApiException.badRequest("画板操作缺少样式");
                boards.updateStyle(boardId, nodeId, (Map<String, Object>) styleMap);
                applied.put("nodeId", nodeId);
                applied.put("payload", Map.of("style", styleMap));
            }
            case "updateData" -> {
                int nodeId = nodeId(op);
                Object rawData = payload.get("data");
                if (!(rawData instanceof Map<?, ?> dataMap)) throw ApiException.badRequest("画板操作缺少数据");
                Map<String, Object> data = new LinkedHashMap<>();
                for (Map.Entry<?, ?> entry : dataMap.entrySet()) {
                    data.put(String.valueOf(entry.getKey()), resolveClientId(String.valueOf(entry.getKey()), entry.getValue(), clientRows, rows));
                }
                boards.updateData(boardId, nodeId, data);
                applied.put("nodeId", nodeId);
                applied.put("payload", Map.of("data", data));
            }
            case "reorder" -> {
                int nodeId = nodeId(op);
                Integer zIndex = integer(payload.get("zIndex"));
                boards.reorder(boardId, nodeId, zIndex == null ? 0 : zIndex);
                applied.put("nodeId", nodeId);
                applied.put("payload", Map.of("zIndex", zIndex == null ? 0 : zIndex));
            }
            case "group", "ungroup" -> {
                Integer parentId = "group".equals(type) ? integer(payload.get("parentId")) : null;
                List<Integer> members = integers(payload.get("memberIds"));
                Integer waiting = null;
                boolean known = true;
                if (parentId != null && parentId < 0) {
                    Integer resolved = rows.get(clientRows.get(parentId));
                    if (resolved != null) {
                        parentId = resolved;
                    } else if ("group".equals(type) && !members.isEmpty()) {
                        // The group is inserted by the same batch; its row is named by the
                        // answer of the insert (the group answers carry `clientNodeId`, so
                        // their row is in `clientRows`), otherwise it is named once the
                        // answer knows it and the members are attached after the batch.
                        waiting = parentId;
                    } else {
                        // The group row of this batch was not inserted: nothing to attach to.
                        // An ungroup of a group that is already gone is a replay and changes
                        // nothing (its answer is kept so the client can settle its batch).
                        if ("group".equals(type)) throw ApiException.badRequest("分组对象不存在");
                        known = false;
                    }
                }
                // A `group` whose parent is a row of this board is validated by `reparent`.
                // A stale name of a group row that is gone is read as "insert it in front of
                // this op" (an undone ungroup names the row of the group's own new insert).
                if (!members.isEmpty() && (!"ungroup".equals(type) || known)) {
                    if (waiting != null) pendingGroups.add(new PendingGroup(waiting, members));
                    else if ("group".equals(type) && parentId != null && parentId > 0 && !boards.exists(boardId, parentId)
                            && rows.size() == 1) {
                        // The row is gone and this batch inserted exactly one object: the group
                        // is the one that insert brought back.
                        pendingGroups.add(new PendingGroup(clientRows.keySet().iterator().next(), members));
                    } else {
                        boards.reparent(boardId, parentId, members);
                    }
                }
                // An ungroup also removes the group row itself (PRD AC-16): a reload must not
                // bring the group back as an object. The members are detached first, so the
                // group has nothing left below it when it is removed.
                // The group may name its own row (`groupId`, a row of this board or a client id
                // of an insert of this batch); null for a group still on its way.
                List<Integer> removed = new ArrayList<>();
                if ("ungroup".equals(type)) {
                    // The client names the group by `groupId`; an older client names it by
                    // `parentId` (the server id or the client id of the group row). Members are
                    // inserted at the root, so the group row is the only negative id this op
                    // carries.
                    Integer groupRow = integer(payload.get("groupId"));
                    if (groupRow == null) {
                        Integer named = integer(payload.get("parentId"));
                        if (named != null && (named < 0 || boards.exists(boardId, named))) groupRow = named;
                    }
                    if (groupRow != null && groupRow < 0) groupRow = rows.get(clientRows.get(groupRow));
                    if (groupRow != null && groupRow > 0 && boards.exists(boardId, groupRow)) {
                        boards.remove(boardId, List.of(groupRow));
                        removed.add(groupRow);
                    }
                }
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("parentId", parentId);
                out.put("memberIds", members);
                if ("ungroup".equals(type)) out.put("removed", removed);
                applied.put("payload", out);
            }
            default -> throw ApiException.badRequest("不支持的画板操作：" + type);
        }
        return applied;
    }

    /**
     * An object id of this batch: a negative client id names the row the matching insert
     * created earlier in the batch. A positive id, null, and a client id without an insert
     * are left as they are, so the service validates them the usual way.
     */
    private static Object resolveClientId(String key, Object value, Map<Integer, String> clientRows,
                                          Map<String, Integer> rows) {
        // The other data of an object is not made of ids at all (the points of a connection
        // line): only the end keys name rows, so every other value is stored as it arrives
        // (PRD F-11).
        if (!CONNECTOR_END_KEYS.contains(key)) return value;
        if (!(value instanceof Integer || value instanceof Long || value instanceof Short)) return value;
        int id = ((Number) value).intValue();
        if (id >= 0) return value;
        Integer row = rows.get(clientRows.get(id));
        return row == null ? value : row;
    }

    private static int nodeId(Map<String, Object> op) {
        Integer id = integer(op.get("nodeId"));
        if (id == null) throw ApiException.badRequest("画板操作缺少节点 id");
        return id;
    }

    private static String text(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private static Integer integer(Object value) {
        if (value == null || String.valueOf(value).isBlank()) return null;
        if (value instanceof Number n) return n.intValue();
        try {
            return Integer.valueOf(String.valueOf(value));
        } catch (NumberFormatException e) {
            throw ApiException.badRequest("画板操作参数无效");
        }
    }

    private static List<Integer> integers(Object value) {
        if (!(value instanceof List<?> list)) throw ApiException.badRequest("画板操作参数无效");
        List<Integer> result = new ArrayList<>(list.size());
        for (Object item : list) {
            Integer id = integer(item);
            if (id != null) result.add(id);
        }
        return result;
    }
}
