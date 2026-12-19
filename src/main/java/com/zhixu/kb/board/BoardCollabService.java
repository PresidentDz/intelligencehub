package com.zhixu.kb.board;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.page.PageLiveService;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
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
 * <p>Operations are applied in arrival order and the last write wins; a committed batch is
 * broadcast over the page SSE stream as {@code board-ops}. Attribute-level merging is still
 * last-write-wins and does not change this API.
 */
@Service
public class BoardCollabService {
    private static final Logger log = LoggerFactory.getLogger(BoardCollabService.class);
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
    private final PageLiveService live;
    private final TransactionTemplate tx;
    private final Map<Integer, Doc> docs = new ConcurrentHashMap<>();

    public BoardCollabService(JdbcTemplate jdbc, BoardService boards, PageLiveService live,
                              PlatformTransactionManager transactions) {
        this.jdbc = jdbc;
        this.boards = boards;
        this.live = live;
        this.tx = new TransactionTemplate(transactions);
    }

    /**
     * Applies one batch of operations. The batch is written to the database before the answer
 * is produced; a client that based its batch on an outdated sequence gets a 409 with the
 * current sequence and {@code reset: true} so it can reload the board (PRD §6.2).
 */
    public Map<String, Object> apply(int boardId, long baseSeq, String clientId, List<?> rawOps, User user) {
        BoardService.BoardRef board = boards.require(boardId, user, Role.editor);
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
                // The row each insert of this batch created, by the client id it carried: an
                // insert answers with its `clientNodeId`, and the ops after it name its row
                // by that id (the ends of a line drawn in the same batch, PRD F-11).
                Map<Integer, Integer> rowOfClient = new HashMap<>();
                List<Map<String, Object>> result = new ArrayList<>(rawOps.size());
                // The member links that wait for a group row whose insert has not been
                // resolved yet (the client named the group by the client id it also sent
                // as the row of the group's own insert): attached after the batch.
                List<PendingGroup> pendingGroups = new ArrayList<>();
                // The revives of this request (AC-23): the loop at the end of the batch confirms a
                // row the request wrote itself, and restores the rows a lone revive brings back.
                List<PendingRevive> pendingRevives = new ArrayList<>();
                // The rows this request already wrote (an insert, or a write of another op): the
                // insert of a row consumed no nonce; the writes of a revive restore the object of
                // the row as the rest of the batch has it.
                Set<Integer> written = new HashSet<>();
                for (Object raw : rawOps) {
                    seq++;
                    Map<String, Object> answer = applyOp(boardId, raw, user, clientRows, rowOfClient, rows,
                            pendingGroups, pendingRevives, written);
                    // A later op of this batch may name this insert by the client id it carried
                    // (the ends of a line and the moves of a copy sent after it). `rowOf` reads
                    // that answer from `rowOfClient`, not from the name of its insert.
                    if ("insert".equals(text(answer.get("type")))
                            && answer.get("payload") instanceof Map<?, ?> out
                            && out.get("clientNodeId") instanceof Number clientNodeId
                            && answer.get("nodeId") instanceof Number rowId) {
                        rowOfClient.put(clientNodeId.intValue(), rowId.intValue());
                        written.add(rowId.intValue());
                    } else if (answer.get("nodeId") instanceof Number rowId) {
                        written.add(rowId.intValue());
                    } else if (answer.get("payload") instanceof Map<?, ?> out
                            && out.get("nodeId") instanceof Number rowId) {
                        written.add(rowId.intValue());
                    }
                    result.add(answer);
                }
                for (PendingGroup pending : pendingGroups) {
                    Integer row = rowOfClient.get(pending.clientId());
                    if (row == null) throw ApiException.badRequest("分组对象不存在");
                    boards.reparent(boardId, row, pending.members());
                }
                advance(boardId, pendingRevives);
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
            // The transaction has committed before execute() returns: only accepted batches
            // reach other tabs. Broadcast failures must not turn a saved batch into an error.
            try {
                live.publishBoardOps(board.pageId(), boardId, version, applied, clientIds, client, user.name());
            } catch (RuntimeException e) {
                log.warn("Failed to broadcast board {} ops at seq {}", boardId, version, e);
            }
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

    private record PendingGroup(int clientId, List<Integer> members) {}

    /** A revive that restores a row an earlier undo kept (AC-23). */
    private record PendingRevive(int nodeId, String nonce, Map<String, Object> node, boolean own) {}

    /**
     * The revives of one request, after its writes (as `apply` always ran them): a revive of a row
     * whose object this request wrote is that object back; its nonce was consumed by the request's
     * own write, so a revive that finds no nonce is not a conflict. A revive of another row that
     * no longer holds its nonce is a conflict, as it was.
     */
    private void advance(int boardId, List<PendingRevive> revives) {
        List<Map<String, Object>> nodes = new ArrayList<>();
        for (PendingRevive revive : revives) {
            if (revive.own()) {
                // The row is the request's own write: the one op that follows the row (the
                // transform of the redo), so it sits where the batch put it.
                nodes.add(revive.node());
                continue;
            }
            if (!boards.revive(boardId, revive.nodeId(), revive.node(), revive.nonce())) {
                throw ApiException.badRequest("撤销的对象已被其他修改覆盖，无法重做");
            }
        }
        boards.writeRevived(boardId, nodes);
    }

    /** Applies one operation to the canvas objects and returns the applied form of it. */
    @SuppressWarnings("unchecked")
    private Map<String, Object> applyOp(int boardId, Object raw, User user, Map<Integer, String> clientRows,
                                        Map<Integer, Integer> rowOfClient, Map<String, Integer> rows,
                                        List<PendingGroup> pendingGroups, List<PendingRevive> pendingRevives,
                                        Set<Integer> written) {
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
                // A line names its ends by their client ids, which are not rows of the table
                // yet; `rowOf` answers the rows the earlier inserts of this batch created.
                // The line ends are kept exactly as sent here and resolved after the insert
                // registered its row: its own client id may be named by its own data, and a
                // copy may name an end inserted later in the same batch (PRD F-22).
                int nodeId = boards.insertNode(boardId, node, user, id -> rowOf(clientRows, rowOfClient, rows, id));
                // The registration has to see the client id the request carried, or a line
                // named by it would not resolve (PRD F-22).
                if (clientNodeId != null && clientNodeId < 0) {
                    clientRows.put(clientNodeId, opId);
                }
                rows.put(opId, nodeId);
                Object rawData = node.get("data");
                if (rawData instanceof Map<?, ?> dataMap) {
                    Map<String, Object> data = resolveData(dataMap, clientRows, rowOfClient, rows);
                    if (!data.equals(rawData)) {
                        node.put("data", data);
                        if ("connector".equals(text(node.get("type"))) && (data.containsKey("fromNodeId") || data.containsKey("toNodeId"))) {
                            boards.updateData(boardId, nodeId, data, id -> rowOf(clientRows, rowOfClient, rows, id));
                        }
                    }
                }
                node.put("id", nodeId);
                applied.put("nodeId", nodeId);
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("node", node);
                if (payload.containsKey("index")) out.put("index", payload.get("index"));
                // A restored object names the canvas key of the row it brings back (undo of a
                // remove): the client pairs the answer with that object and its parent chain.
                if (payload.containsKey("restoreLocalId")) out.put("restoreLocalId", payload.get("restoreLocalId"));
                if (clientNodeId != null) {
                    out.put("clientNodeId", clientNodeId);
                    // Registered before the ops that follow this one read it (the batch loop does
                    // the same for the answer it collects): an op after this insert may name it.
                    rowOfClient.put(clientNodeId, nodeId);
                }
                applied.put("payload", out);
                written.add(nodeId);
            }
            case "remove" -> {
                // A remove names rows, or the client id of an insert of the same batch when
                // the client queued the object and its delete together (AC-23). An id without
                // such an insert is kept as it is, so it cannot delete another board's row.
                List<Integer> nodeIds = new ArrayList<>();
                for (Integer id : integers(payload.get("nodeIds"))) {
                    Integer row = id < 0 ? rowOf(clientRows, rowOfClient, rows, id) : id;
                    nodeIds.add(row == null ? id : row);
                }
                boards.remove(boardId, nodeIds);
                applied.put("payload", Map.of("nodeIds", nodeIds));
            }
            case "undoRemove" -> {
                // The undo of a new object (AC-23): the rows stay for a redo, out of every reader's
                // sight until then, and the nonce of the answer names them for the redo.
                List<Integer> nodeIds = new ArrayList<>();
                for (Integer id : integers(payload.get("nodeIds"))) {
                    Integer row = id < 0 ? rowOf(clientRows, rowOfClient, rows, id) : id;
                    nodeIds.add(row == null ? id : row);
                }
                String nonce = UUID.randomUUID().toString().replace("-", "");
                boards.undoRemove(boardId, nodeIds, nonce);
                applied.put("payload", Map.of("nodeIds", nodeIds, "nonce", nonce));
            }
            case "tryRestore" -> {
                // The redo of a new object (AC-23): the same row comes back when the undo still
                // holds it. The row is written after the batch; the answer names it by `nodeId`.
                Integer nodeId = integer(payload.get("nodeId"));
                String nonce = text(payload.get("nonce"));
                if (nodeId == null || nodeId <= 0 || nonce.isEmpty()) {
                    throw ApiException.badRequest("重做缺少对象或恢复标识");
                }
                if (!(payload.get("node") instanceof Map<?, ?> nodeMap)) throw ApiException.badRequest("重做缺少对象");
                // A second revive of the same row in this request (the store sends the revive it
                // already had next to the redo's insert): one revive of the row, the row itself.
                Integer row = rows.values().stream().filter(id -> id == nodeId).findFirst().orElse(null);
                boolean own = (row != null && row.equals(nodeId)) || written.contains(nodeId);
                if (pendingRevives.stream().noneMatch(pending -> pending.nodeId() == nodeId)) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> node = new LinkedHashMap<>((Map<String, Object>) nodeMap);
                    applied.put("nodeId", nodeId);
                    applied.put("payload", Map.of("nodeId", nodeId, "nonce", nonce, "node", node));
                    pendingRevives.add(new PendingRevive(nodeId, nonce, node, own));
                }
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
            case "updateSubtype" -> {
                int nodeId = nodeId(op);
                String subtype = text(payload.get("subtype"));
                boards.updateSubtype(boardId, nodeId, subtype);
                applied.put("nodeId", nodeId);
                applied.put("payload", Map.of("subtype", subtype));
            }
            case "updateData" -> {
                int nodeId = nodeId(op);
                Object rawData = payload.get("data");
                if (!(rawData instanceof Map<?, ?> dataMap)) throw ApiException.badRequest("画板操作缺少数据");
                // The keys named in `remove` are taken away from the stored data (the undo of
                // a change that added a key); the list is echoed, so the other clients write
                // it the same way.
                List<String> remove = strings(payload.get("remove"));
                Map<String, Object> data = resolveData(dataMap, clientRows, rowOfClient, rows);
                boards.updateData(boardId, nodeId, data, id -> rowOf(clientRows, rowOfClient, rows, id), remove);
                applied.put("nodeId", nodeId);
                applied.put("payload", remove.isEmpty() ? Map.of("data", data) : Map.of("data", data, "remove", remove));
            }
            case "reorder" -> {
                int nodeId = nodeId(op);
                Integer zIndex = integer(payload.get("zIndex"));
                boards.reorder(boardId, nodeId, zIndex == null ? 0 : zIndex);
                applied.put("nodeId", nodeId);
                applied.put("payload", Map.of("zIndex", zIndex == null ? 0 : zIndex));
            }
            case "group", "ungroup" -> {
                Integer parentId = integer(payload.get("parentId"));
                // Members inserted earlier in this batch are named by their client id (a
                // connection line copied into a group is a member as well): resolve them.
                List<Integer> members = new ArrayList<>();
                for (Integer id : integers(payload.get("memberIds"))) {
                    Integer row = id < 0 ? rowOf(clientRows, rowOfClient, rows, id) : id;
                    if (row == null) throw ApiException.badRequest("分组成员对象不存在");
                    members.add(row);
                }
                Integer waiting = null;
                boolean known = true;
                if (parentId != null && parentId < 0) {
                    Integer resolved = rowOfClient.get(parentId);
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
                } else if ("group".equals(type) && parentId != null
                        && (!boards.exists(boardId, parentId) || !isContainer(boardId, parentId))) {
                    // A positive parent that this board does not hold (or that is not a group or
                    // section) cannot receive members: answer 400 now instead of letting the
                    // batch fail later with a server error.
                    throw ApiException.badRequest("父对象必须是分区或分组");
                }
                // A `group` whose parent is a row of this board is validated by `reparent`.
                if (!members.isEmpty() && (!"ungroup".equals(type) || known)) {
                    if (waiting != null) pendingGroups.add(new PendingGroup(waiting, members));
                    else boards.reparent(boardId, parentId, members);
                }
                // An ungroup also removes the group row itself (PRD AC-16): a reload must not
                // bring the group back as an object. The members are detached first and only
                // then is the group removed, so the group has nothing left below it (PRD §6.1).
                List<Integer> removed = new ArrayList<>();
                if ("ungroup".equals(type)) {
                    Integer groupRow = groupRow(payload, boardId, clientRows, rowOfClient, rows);
                    if (groupRow != null && groupRow > 0 && boards.exists(boardId, groupRow)) {
                        // Only the group row is deleted: the members were detached above, and
                        // rows still below it (a member the client did not name) go to the root
                        // instead of being removed with the group.
                        boards.removeGroupRow(boardId, groupRow);
                        removed.add(groupRow);
                    }
                }
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("parentId", parentId);
                out.put("memberIds", members);
                if ("ungroup".equals(type)) out.put("removed", removed);
                applied.put("payload", out);
            }
            case "reparent" -> {
                Integer parentId = integer(payload.get("parentId"));
                if (parentId != null && parentId < 0) {
                    Integer resolved = rowOf(clientRows, rowOfClient, rows, parentId);
                    if (resolved == null) throw ApiException.badRequest("分区对象不存在");
                    parentId = resolved;
                }
                List<Integer> members = new ArrayList<>();
                for (Integer id : integers(payload.get("memberIds"))) {
                    Integer row = id < 0 ? rowOf(clientRows, rowOfClient, rows, id) : id;
                    if (row == null) throw ApiException.badRequest("分区成员对象不存在");
                    members.add(row);
                }
                if (parentId != null && (!boards.exists(boardId, parentId) || !isContainer(boardId, parentId))) {
                    throw ApiException.badRequest("父对象必须是分区或分组");
                }
                boards.reparent(boardId, parentId, members);
                Map<String, Object> out = new LinkedHashMap<>();
                out.put("parentId", parentId);
                out.put("memberIds", members);
                applied.put("payload", out);
            }
            default -> throw ApiException.badRequest("不支持的画板操作：" + type);
        }
        return applied;
    }

    /**
     * The row of the group an ungroup names. The client sends the row as {@code parentId} and
     * also as {@code groupId} (a local id, not a row, unless it is a number). A negative id is
     * a client id of the group insert of the same batch; a positive id that is not a group row
     * of this board is refused instead of silently kept.
     */
    private Integer groupRow(Map<String, Object> payload, int boardId, Map<Integer, String> clientRows,
                             Map<Integer, Integer> rowOfClient, Map<String, Integer> rows) {
        Integer row = integer(payload.get("parentId"));
        if (row != null && row < 0) row = rowOf(clientRows, rowOfClient, rows, row);
        if (row == null) {
            Integer named = integer(payload.get("groupId"));
            if (named != null) {
                row = named < 0 ? rowOf(clientRows, rowOfClient, rows, named) : named;
            }
        }
        if (row != null && row > 0 && !isGroup(boardId, row)) {
            throw ApiException.badRequest("分组对象不存在");
        }
        return row;
    }

    /** The row an insert of this batch created for a client id, or null when it has no insert. */
    private static Integer rowOf(Map<Integer, String> clientRows, Map<Integer, Integer> rowOfClient,
                                 Map<String, Integer> rows, int clientId) {
        String opId = clientRows.get(clientId);
        Integer row = opId == null ? null : rows.get(opId);
        return row != null ? row : rowOfClient.get(clientId);
    }

    private boolean isGroup(int boardId, int nodeId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND id=? AND type='group'",
                Integer.class, boardId, nodeId);
        return count != null && count > 0;
    }

    private boolean isContainer(int boardId, int nodeId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND id=? AND type IN ('group','section')",
                Integer.class, boardId, nodeId);
        return count != null && count > 0;
    }

    /** Resolves the ids of an object's data, keeping every other value exactly as it arrived. */
    private static Map<String, Object> resolveData(Map<?, ?> dataMap, Map<Integer, String> clientRows,
                                                   Map<Integer, Integer> rowOfClient, Map<String, Integer> rows) {
        Map<String, Object> data = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : dataMap.entrySet()) {
            data.put(String.valueOf(entry.getKey()),
                    resolveClientId(String.valueOf(entry.getKey()), entry.getValue(), clientRows, rowOfClient, rows));
        }
        return data;
    }

    /**
     * An object id of this batch: a negative client id names the row the matching insert
     * created earlier in the batch. A positive id, null, and a client id without an insert
     * are left as they are, so the service validates them the usual way.
     */
    private static Object resolveClientId(String key, Object value, Map<Integer, String> clientRows,
                                          Map<Integer, Integer> rowOfClient, Map<String, Integer> rows) {
        // The other data of an object is not made of ids at all (the points of a connection
        // line): only the end keys name rows, so every other value is stored as it arrives
        // (PRD F-11).
        if (!CONNECTOR_END_KEYS.contains(key)) return value;
        if (!(value instanceof Integer || value instanceof Long || value instanceof Short)) return value;
        int id = ((Number) value).intValue();
        if (id >= 0) return value;
        Integer row = rowOf(clientRows, rowOfClient, rows, id);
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

    /** The names of the keys an operation takes away (`updateData` with a `remove`). */
    private static List<String> strings(Object value) {
        if (value == null) return List.of();
        if (!(value instanceof List<?> list)) throw ApiException.badRequest("画板操作参数无效");
        List<String> result = new ArrayList<>(list.size());
        for (Object item : list) {
            String key = text(item);
            if (!key.isBlank()) result.add(key);
        }
        return result;
    }
}
