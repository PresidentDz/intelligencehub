/**
 * AC-16: an ungroup removes the row of the group; one Ctrl+Z after it rebuilds the group and
 * puts both members back under it.
 *
 * The store is driven for real (`groupNodes` -> `ungroupNodes` -> `undo`) with a stubbed
 * `fetch` that writes the rows the way `BoardCollabService` does (an insert answers under the
 * client id it carried, a group/ungroup names rows of this batch by those client ids), so the
 * check sees the POST body the browser sends.
 */
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'

import { createPinia, setActivePinia } from 'pinia'
import { useBoardStore } from '../stores/board'
import { createShapeNode } from './boardModel'
import type { WireOp } from './boardOps'

interface Row {
  id: number
  type: string
  subtype: string
  x: number
  y: number
  width: number
  height: number
  zIndex: number
  parentId: number | null
  style: Record<string, unknown>
  data: Record<string, unknown>
  /** AC-23: the nonce an undo keeps the row under (a kept row is not an object of the board). */
  recover_nonce: string | null
}

/** `BoardService.MAX_TEXTS`: the stored texts of a board may not reach this number. */
const MAX_TEXTS = 600

interface Post {
  status: number
  ops: WireOp[]
}

/** A tiny board server: the rows on the board and the rows a redo may bring back (AC-23). */
function fakeServer(rows: Row[]) {
  const posts: Post[] = []
  const kept = new Map<string, Row>()
  // An in-memory SQLite table of the rows: Node's strip-only TypeScript run compares a captured
  // number with a row id wrongly (`rows.some((row) => row.id === nodeId)` is false for equal
  // ids), so the id lookups `BoardCollabService` makes are asked of the database instead.
  const db = memoryRows(rows)
  // The nonces the writes of this request consumed (`undoRemove` of a kept row): a revive of
  // that row is the request's own write back (`PendingRevive.own`), not a conflict.
  const spent = new Set<string>()
  // The rows each `undoRemove` kept, in the order it named them (read by the AC-23 cases).
  const lastKept: number[] = []
  // Every answer sent (an applied op carries what the server did, e.g. the kept rows).
  const replied: Record<string, unknown>[] = []
  let nextRow = Math.max(99, ...rows.map((row) => row.id))
  const resolve = (id: unknown, created: Map<number, number>): number | null => {
    const row = created.get(Number(id))
    if (row != null) return row
    const value = Number(id)
    return Number.isFinite(value) && value > 0 ? value : null
  }
  const apply = (ops: WireOp[]) => {
    spent.clear()
    const rows = server.rows
    // The table saw the rows of the previous request (and the ones a case put in `server.rows`).
    for (const row of rows) db.put.run(row.id, row.parentId, row.type, row.recover_nonce, JSON.stringify(row))
    // The rows this request wrote itself (`BoardCollabService.written`): its inserts and the rows
    // its `undoRemove` kept. A revive naming one of them is the request's own write back
    // (`PendingRevive.own`); a later request's undo of the row is not a write of this one.
    const writtenRows: number[] = []
    const created = new Map<number, number>()
    const applied: Record<string, unknown>[] = []
    // The revive ops this batch ran, in order.
    const revives: WireOp[] = []
    // The revive ids already kept: a second revive of a row `tryRestore` already kept is not
    // run again (`BoardCollabService.tryRestore` keeps one PendingRevive per row).
    const settled: number[] = []
    // Every insert of the batch is written first: an op of the batch names its row by the
    // client id the insert carried (`BoardCollabService.rowOfClient`).
    // `BoardService.assertCapacity` counts the stored rows only: a row inserted by one op
    // of the batch is already there for the next (`type=text AND recover_nonce IS NULL`).
    const texts = () => rows.filter((row) => row.type === 'text' && (row as { recover_nonce?: string | null }).recover_nonce == null).length
    const counted = (withKept: boolean) => ({
      nodeCount: withKept ? rows.length : rows.filter((row) => row.recover_nonce == null).length,
      shapes: rows.filter((row) => row.type === 'shape' && (withKept || row.recover_nonce == null)).length,
      texts: rows.filter((row) => row.type === 'text' && (withKept || row.recover_nonce == null)).length,
    })
    server.rowsOf = counted
    for (const op of ops) {
      if (op.type !== 'insert') continue
      // `assertCapacity(type)` counts the rows without a nonce: a text at the limit is refused,
      // as `BoardService.insertNode` refuses it.
      if (String((op.payload.node as { type?: unknown }).type) === 'text' && texts() >= MAX_TEXTS) {
        return { refused: '单张画板最多支持 600 个文本框，已达上限' }
      }
      nextRow += 1
      created.set(Number(op.payload.clientNodeId), nextRow)
      const node = op.payload.node as Record<string, unknown>
      const row = { ...node, id: nextRow, parentId: node.parentId == null ? null : Number(node.parentId), recover_nonce: null } as Row
      rows.push(row)
      db.put.run(row.id, row.parentId, row.type, row.recover_nonce, JSON.stringify(row))
      writtenRows.push(row.id)
    }
    for (const op of ops) {
      const payload = op.payload as Record<string, unknown>
      if (op.type === 'insert') {
        const row = created.get(Number(op.payload.clientNodeId))
        applied.push({ ...op, nodeId: row, payload: { node: { ...(op.payload.node as object), id: row }, clientNodeId: op.payload.clientNodeId } })
        continue
      }
      if (op.type === 'group' || op.type === 'ungroup') {
        const members = (payload.memberIds as number[] | undefined ?? []).map((id) => resolve(id, created))
        if (members.some((id) => id == null)) return { refused: '分组成员对象不存在' }
        // An ungroup names the group row as `groupId` with no `parentId` (the server reads that
        // first, then `groupId`); a group names its new row as `parentId`.
        const named = op.type === 'ungroup' ? payload.groupId : payload.parentId
        const parentId = resolve(named, created)
        for (const member of members) {
          const row = rows.find((item) => item.id === member)
          if (row) {
            row.parentId = op.type === 'group' ? parentId : null
            db.put.run(row.id, row.parentId, row.type, row.recover_nonce, JSON.stringify(row))
          }
        }
        if (op.type === 'ungroup') {
          const groupRow = parentId
          if (groupRow == null || db.type(groupRow) !== 'group') return { refused: '分组对象不存在' }
          // Every row below the group left; the group row itself goes (only the group row).
          if (db.hasMember(groupRow)) return { refused: '分组仍包含对象' }
          rows.splice(rows.findIndex((item) => item.id === groupRow), 1)
          db.remove(groupRow)
      // The answer names the group row it removed (`BoardCollabService.ungroup` replies with
      // `removed`): a reload must not show it, and the undo inserts a new row instead.
      applied.push({ ...op, payload: { parentId: null, memberIds: members, removed: [groupRow] } })
      continue
        }
        applied.push({ ...op, payload: { parentId: op.type === 'group' ? parentId : null, memberIds: members } })
        continue
      }
      if (op.type === 'remove') {
        const ids = (payload.nodeIds as number[] | undefined ?? []).map((id) => resolve(id, created))
          .filter((id): id is number => id != null)
        for (const id of ids) {
          const at = rows.findIndex((item) => item.id === id)
          if (at < 0) continue
          rows.splice(at, 1)
          db.remove(id)
        }
        if (ids.length) applied.push({ ...op, payload: { ...payload, nodeIds: ids } })
        continue
      }
      if (op.type === 'undoRemove') {
        const ids = (payload.nodeIds as number[] | undefined ?? []).map((id) => resolve(id, created))
          .filter((id): id is number => id != null)
        const nonce = 'nonce-' + String(posts.length) + '-' + String(kept.size)
        for (const id of ids) lastKept.push(id)
        for (const id of ids) {
          const at = rows.findIndex((item) => item.id === id)
          if (at < 0) continue
          kept.set(String(id) + ':' + nonce, rows[at])
          spent.add(String(id) + ':' + nonce)
          writtenRows.push(id)
          rows.splice(at, 1)
          db.remove(id)
        }
        applied.push({ ...op, payload: { nodeIds: ids, nonce } })
        continue
      }
      if (op.type === 'tryRestore') {
        // `BoardCollabService` as it stands: a row an insert of this request wrote (`written`)
        // is `own` and comes back; any other row goes to `boards.revive`, `UPDATE ... AND
        // recover_nonce=?`, which restores it when the kept nonce matches and refuses (400)
        // otherwise. `revives` is the list `advance` runs after the batch.
        const nodeId = Number(payload.nodeId)
        const key = String(payload.nodeId) + ':' + String(payload.nonce)
        if (settled.indexOf(nodeId) >= 0) {
          applied.push({ ...op, nodeId })
          continue
        }
        settled.push(nodeId)
        revives.push(op)
        const own = spent.has(key) || writtenRows.some((value) => value === nodeId)
        const row = kept.get(key)
        if (!own && !row) return { refused: '撤销的对象已被其他修改覆盖，无法重做' }
        if (!row && own) {
          // The request wrote the row itself: the revive writes its object back (`writeRevived`).
          const at = rows.findIndex((item) => item.id === nodeId)
          if (at >= 0) {
            rows[at] = { ...rows[at], ...(payload.node as object), id: nodeId }
            // A revive names its object without the `recover_nonce` of the row it restores.
            const written = { ...rows[at], recover_nonce: null }
            rows[at] = written
            db.put.run(written.id, written.parentId, written.type, written.recover_nonce, JSON.stringify(written))
          }
        }
        if (!row) {
          applied.push({ ...op, nodeId })
          continue
        }
        rows.push(row)
        db.put.run(row.id, row.parentId, row.type, row.recover_nonce, JSON.stringify(row))
        kept.delete(key)
        applied.push({ ...op, nodeId: row.id, payload: { nodeId: row.id, nonce: payload.nonce, node: payload.node } })
        continue
      }
      applied.push({ ...op })
    }
    return { applied, revives }
  }
  const server = { rows, posts, lastKept, replied, apply, rowsOf: (_withKept: boolean) => ({ nodeCount: 0, shapes: 0, texts: 0 }) }
  return server
}

async function withServer(rows: Row[], body: (server: ReturnType<typeof fakeServer>, store: ReturnType<typeof useBoardStore>) => Promise<void>) {
  const server = fakeServer(rows)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body))
      const result = server.apply(request.ops as WireOp[])
      if ('refused' in result) {
        server.posts.push({ status: 400, ops: request.ops })
        return new Response(JSON.stringify({ error: result.refused }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      }
      server.posts.push({ status: 200, ops: request.ops })
      server.replied.push(...result.applied as Record<string, unknown>[])
      return new Response(JSON.stringify({ seq: request.baseSeq + request.ops.length, ops: result.applied }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (target.includes('/rows')) {
      // `BoardService.list()` and `assertCapacity()` both count only the rows without a nonce:
      // a row kept for an undo (AC-23) is not an object of the board and does not take a place.
      return new Response(JSON.stringify(server.rowsOf(target.includes('kept=1'))), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: 5, nodes: server.rows.filter((row) => row.recover_nonce == null).map(({ recover_nonce: _nonce, ...row }) => row) }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    setActivePinia(createPinia())
    const store = useBoardStore()
    await store.loadBoard(1)
    await body(server, store)
    store.stopBoard(1)
  } finally {
    globalThis.fetch = originalFetch
  }
}

const node = (id: number, x: number): Row => ({
  id, type: 'shape', subtype: 'roundRect', x, y: 300, width: 160, height: 100, zIndex: id,
  parentId: null, style: {}, data: {}, recover_nonce: null,
})

/**
 * The rows of a fake server as a table, for the id comparisons the fake server has to make.
 * Node's strip-only TypeScript run (`--experimental-strip-types`) miscompiles a captured number
 * compared with a row id inside a callback (`rows.some((row) => row.id === nodeId)` answers
 * false for equal ids), so `BoardCollabService`'s lookups by row are asked of SQL, where the
 * comparison is the database's.
 */
function memoryRows(rows: Row[]) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE board_nodes (id INTEGER PRIMARY KEY, parent_id INTEGER, type TEXT, '
    + 'recover_nonce TEXT, node TEXT NOT NULL)')
  const put = db.prepare('INSERT INTO board_nodes (id, parent_id, type, recover_nonce, node) '
    + 'VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id, '
    + 'type=excluded.type, recover_nonce=excluded.recover_nonce, node=excluded.node')
  for (const row of rows) put.run(row.id, row.parentId, row.type, row.recover_nonce, JSON.stringify(row))
  return {
    put,
    /** The row with this id, if the table holds it. */
    row(id: number): Row | null {
      const found = db.prepare('SELECT node FROM board_nodes WHERE id=?').get(id) as { node?: string } | undefined
      return found?.node ? JSON.parse(found.node) as Row : null
    },
    remove(id: number) { db.prepare('DELETE FROM board_nodes WHERE id=?').run(id) },
    type(id: number): string | null {
      const found = db.prepare('SELECT type FROM board_nodes WHERE id=?').get(id) as { type?: string } | undefined
      return found?.type ?? null
    },
    /** The row below this one, if the table holds one (`parent_id`). */
    hasMember(parentId: number): boolean {
      return db.prepare('SELECT 1 FROM board_nodes WHERE parent_id=? LIMIT 1').get(parentId) != null
    },
  }
}

const shapes = (server: ReturnType<typeof fakeServer>) => server.rows.filter((row) => row.type === 'shape')
const groups = (server: ReturnType<typeof fakeServer>) => server.rows.filter((row) => row.type === 'group')
const typeOf = (wire: WireOp[]) => wire.map((op) => op.type)

// The reported case (artifacts/r4-ac23/logs/ac23.log:36-37): two members grouped, ungrouped,
// then one Ctrl+Z must rebuild the group row and link both members to it.
await withServer([node(1, 300), node(2, 700)], async (server, store) => {
  const groupId = store.groupNodes(1, ['srv1', 'srv2'])
  assert.ok(groupId, 'Ctrl+G groups the two objects')
  await store.flushNow(1, true)
  const grouped = groups(server)
  assert.equal(grouped.length, 1, 'the group is stored')
  const groupRow = grouped[0].id
  assert.ok(shapes(server).every((row) => row.parentId === groupRow), 'both members point at the group row')

  const postsBefore = server.posts.length
  store.ungroupNodes(1, [groupId!])
  await store.flushNow(1, true)
  assert.deepEqual(typeOf(server.posts[postsBefore].ops), ['ungroup'], 'Ctrl+Shift+G sends one ungroup')
  assert.equal(groups(server).length, 0, 'the ungroup removes the group row')
  assert.deepEqual(shapes(server).map((row) => [row.id, row.parentId, row.x]), [[1, null, 300], [2, null, 700]], 'the members stay where they were')

  // One Ctrl+Z: the group comes back in one batch, and both members point at its row.
  const undoAt = server.posts.length
  await store.undo(1)
  await store.flushNow(1, true)
  const undoOps = server.posts.slice(undoAt).flatMap((post) => post.ops)
  const inserts = undoOps.filter((op) => op.type === 'insert')
  assert.equal(inserts.length, 1, 'the undo of the ungroup inserts the group again (one row)')
  assert.equal((inserts[0].payload.node as { type?: string }).type, 'group')
  assert.equal(undoOps.filter((op) => op.type === 'group').length, 1, 'the undo links the members in the same action')
  assert.equal(undoOps.filter((op) => op.type === 'ungroup').length, 0, 'the undo does not ungroup again')
  const rebuilt = groups(server)
  assert.equal(rebuilt.length, 1, 'the group row is back on the board')
  const rows = shapes(server)
  assert.equal(rows.length, 2, 'the members are still there')
  assert.ok(rows.every((row) => row.parentId === rebuilt[0].id), 'both members point at the rebuilt group')
  assert.deepEqual(rows.map((row) => row.x).sort((a, b) => a - b), [300, 700], 'the members kept their positions')
  const shown = store.docs.get(1)!
  assert.equal(shown.nodes.get(groupId!)?.serverId, rebuilt[0].id, 'the canvas draws the rebuilt group')
  assert.equal(shown.nodes.get(groupId!)?.parentId, null)
  assert.ok(['srv1', 'srv2'].every((localId) => shown.nodes.get(localId)?.parentId === rebuilt[0].id), 'the canvas links both members to it')
  // AC-16: the undo inserts one group row and links both members to it in the same batch.
  assert.deepEqual(typeOf(inserts), ['insert'], 'the undo inserts one group row')
  // AC-16 keeps the members' identity; the group row is a new row (the ungroup deleted the old
  // one on the server, with no tombstone to restore it from).
  assert.notEqual(rebuilt[0].id, groupRow, 'the rebuilt group is a new row')
  assert.equal(server.posts.length - undoAt, 1, 'the undo is one request batch')
  assert.ok(shapes(server).every((row) => [1, 2].includes(row.id)), 'the members keep their rows')
})

// Redo of the undo (Ctrl+Y / the redo button): an ungroup again, and a second undo restores
// the group without leaving a second one behind.
await withServer([
  { ...node(1, 300), parentId: 3 },
  { ...node(2, 700), parentId: 3 },
  { ...node(3, 0), type: 'group', subtype: 'group', width: 560, parentId: null },
], async (server, store) => {
  store.ungroupNodes(1, ['srv3'])
  await store.flushNow(1, true)
  assert.equal(groups(server).length, 0)
  await store.undo(1)
  await store.flushNow(1, true)
  assert.equal(groups(server).length, 1, 'one Ctrl+Z rebuilds the group')
  const rebuilt = groups(server)[0].id
  const redoAt = server.posts.length
  await store.redo(1)
  await store.flushNow(1, true)
  assert.deepEqual(typeOf(server.posts.slice(redoAt).flatMap((post) => post.ops)), ['ungroup'], 'redo sends one ungroup')
  assert.equal(groups(server).length, 0, 'redo removes the group row again')
  assert.ok(shapes(server).every((row) => row.parentId == null), 'redo detaches both members')
  const afterRedo = store.docs.get(1)!
  const rebuiltLocal = [...afterRedo.nodes.entries()].find(([, n]) => n.type === 'group')?.[0]
  assert.ok(rebuiltLocal == null || afterRedo.nodes.get(rebuiltLocal)?.serverId !== rebuilt, 'the canvas drops the group row after the redo')
  assert.ok(['srv1', 'srv2'].every((localId) => afterRedo.nodes.get(localId)?.parentId == null), 'the canvas detaches both members')
  await store.undo(1)
  await store.flushNow(1, true)
  assert.equal(groups(server).length, 1, 'the second undo rebuilds the group once')
  assert.ok(shapes(server).every((row) => row.parentId === groups(server)[0].id), 'both members point at it')
  assert.notEqual(groups(server)[0].id, rebuilt, 'the rebuilt group is the new row, not a stale copy')
})

// D2: a group loaded from the server (no tempId) is ungrouped with unrelated top-level
// objects around; the ungroup names only its real members and the undo puts only them back.
await withServer([
  { ...node(1, 300), parentId: 5 },
  { ...node(2, 700), parentId: 5 },
  node(3, 900),
  node(4, 1100),
  { ...node(5, 0), type: 'group', subtype: 'group', width: 560, parentId: null },
], async (server, store) => {
  store.ungroupNodes(1, ['srv5'])
  await store.flushNow(1, true)
  const ungroup = server.posts.flatMap((post) => post.ops).filter((op) => op.type === 'ungroup').at(-1)
  assert.ok(ungroup, 'the ungroup is sent')
  assert.deepEqual([...(ungroup!.payload.memberIds as number[])].sort((a, b) => a - b), [1, 2], 'the ungroup names only the group members, not the other top-level objects')
  assert.deepEqual(shapes(server).map((row) => [row.id, row.parentId]), [[1, null], [2, null], [3, null], [4, null]], 'every object stays top-level after the ungroup')
  assert.equal(groups(server).length, 0, 'the group row is removed')

  await store.undo(1)
  await store.flushNow(1, true)
  const rebuilt = groups(server)
  assert.equal(rebuilt.length, 1, 'one undo rebuilds the group')
  const groupRow = rebuilt[0].id
  const parentOf = (id: number) => server.rows.find((row) => row.id === id)?.parentId ?? null
  assert.deepEqual([parentOf(1), parentOf(2)], [groupRow, groupRow], 'the two members point at the rebuilt group')
  assert.deepEqual([parentOf(3), parentOf(4)], [null, null], 'unrelated top-level objects are not pulled into the group')
  const shown = store.docs.get(1)!
  assert.equal(shown.nodes.get('srv1')?.parentId, groupRow, 'the canvas links member A to the rebuilt group')
  assert.equal(shown.nodes.get('srv2')?.parentId, groupRow, 'the canvas links member B to the rebuilt group')
  assert.equal(shown.nodes.get('srv3')?.parentId, null, 'the canvas keeps C top-level')
  assert.equal(shown.nodes.get('srv4')?.parentId, null, 'the canvas keeps D top-level')
})

// D4: cut -> undo inserts the object under a new row while the canvas key stays `srv<old>`;
// deleting or cutting it again must name the new row, not the stale row in the key.
await withServer([node(1, 300), node(2, 700)], async (server, store) => {
  store.removeNodes(1, ['srv1'])
  await store.flushNow(1, true)
  const cut = server.posts.flatMap((post) => post.ops).filter((op) => op.type === 'remove').at(-1)
  assert.deepEqual(cut?.payload.nodeIds, [1], 'the cut names the stored row once')
  assert.ok(!server.rows.some((row) => row.id === 1), 'the cut removes the row on the server')

  await store.undo(1)
  await store.flushNow(1, true)
  const restored = server.rows.find((row) => row.x === 300)
  assert.ok(restored, 'the undo inserts the object as a new row')
  assert.notEqual(restored!.id, 1, 'the restored row has a new id')
  assert.equal(store.docs.get(1)!.nodes.get('srv1')?.serverId, restored!.id, 'the canvas key still resolves to the new row')

  const deleteAt = server.posts.length
  store.removeNodes(1, ['srv1'])
  await store.flushNow(1, true)
  const removed = server.posts.slice(deleteAt).flatMap((post) => post.ops).filter((op) => op.type === 'remove')
  assert.equal(removed.length, 1, 'the second remove is sent')
  assert.deepEqual(removed[0].payload.nodeIds, [restored!.id], 'the remove names the restored row, not the stale row in srv<old> (and no duplicate id)')
  assert.ok(!server.rows.some((row) => row.id === restored!.id), 'the restored row is removed on the server')
  assert.deepEqual(shapes(server).map((row) => row.id), [2], 'only the other object remains')

  await store.undo(1)
  await store.flushNow(1, true)
  const restoredAgain = server.rows.find((row) => row.x === 300)
  assert.ok(restoredAgain, 'the undo of the second cut brings the object back')
  assert.equal(shapes(server).filter((row) => row.x === 300).length, 1, 'no duplicate object is stored')
})

// AC-29 ③: A, B and the line grouped, then one Ctrl+Z. `BoardService.remove` deletes every
// row still below the group row (a recursive CTE by `parent_id`, artifacts/n-ac29-c), so the
// members have to leave the group in the same batch, in front of the remove: the group row
// goes and the three objects stay at the top. The wire is read as the browser sends it.
const line = (id: number, from: number, to: number): Row => ({
  id, type: 'connector', subtype: 'line', x: 460, y: 350, width: 240, height: 0, zIndex: id,
  parentId: null, style: {}, data: { fromNodeId: from, toNodeId: to }, recover_nonce: null,
})
await withServer([node(1, 300), node(2, 700), line(3, 1, 2)], async (server, store) => {
  const groupId = store.groupNodes(1, ['srv1', 'srv2', 'srv3'])
  await store.flushNow(1, true)
  assert.ok(groupId, 'Ctrl+G groups A, B and the line')
  assert.equal(groups(server).length, 1, 'the group is stored')
  const groupRow = groups(server)[0].id
  assert.ok([1, 2, 3].every((id) => server.rows.find((row) => row.id === id)?.parentId === groupRow), 'the three objects point at the group')
  const undoAt = server.posts.length
  await store.undo(1)
  await store.flushNow(1, true)
  const undos = server.posts.slice(undoAt)
  assert.equal(undos.length, 1, 'the undo is one batch')
  const wire = undos[0].ops
  const detach = wire.findIndex((op) => op.type === 'ungroup')
  const remove = wire.findIndex((op) => op.type === 'remove')
  assert.ok(detach >= 0 && remove > detach, 'the members are detached before the group row is removed')
  assert.deepEqual((wire[detach].payload.memberIds as number[]).slice().sort((a, b) => a - b), [1, 2, 3], 'the detach names A, B and the line')
  assert.deepEqual(wire.filter((op) => op.type === 'remove').map((op) => op.payload.nodeIds), [[groupRow]], 'the remove names only the group row')
  assert.equal(groups(server).length, 0, 'the group row is deleted')
  const top = (id: number) => server.rows.find((row) => row.id === id)?.parentId ?? null
  assert.deepEqual([top(1), top(2), top(3)], [null, null, null], 'A, B and the line are still there, top-level')
  assert.deepEqual(server.rows.map((row) => row.id).sort((a, b) => a - b), [1, 2, 3], 'the three rows are the only ones left')
  const shown = store.docs.get(1)!
  assert.ok(['srv1', 'srv2', 'srv3'].every((localId) => shown.nodes.has(localId) && shown.nodes.get(localId)?.parentId == null), 'the canvas keeps the three objects at the top')
  assert.ok(![...shown.nodes.values()].some((n) => n.type === 'group'), 'the canvas drops the group')
})

/**
 * AC-23 recovery, from the store: the list and the capacity count of `BoardService` leave a
 * row an undo keeps (`recover_nonce`) out of the objects of the board.
 */
await withServer([node(1, 300)], async (server, store) => {
  // The list and capacity answers of one batch being written (`/rows` mirrors both queries).
  const counts = async () => {
    await store.flushNow(1, true)
    return (await (await fetch('/api/boards/1/rows')).json()) as { nodeCount: number; shapes: number; texts: number }
  }
  const created = [createShapeNode('roundRect', 500, 300, 2), createShapeNode('roundRect', 700, 300, 3)]
  for (const node of created) store.addNode(1, node)
  await store.flushNow(1, true)
  assert.equal((await counts()).nodeCount, 3, 'the list counts both new objects')

  const firstAt = server.posts.length
  await store.undo(1)
  const first = server.posts.slice(firstAt).flatMap((post) => post.ops)
  assert.deepEqual(first.map((op) => op.type), ['undoRemove'], 'Ctrl+Z undoes the newer object')
  assert.equal((await counts()).nodeCount, 2, 'the kept row is not a node of the list')
  assert.equal(server.lastKept.length, 1, 'the undo names the row it keeps')

  await store.undo(1)
  assert.equal((await counts()).nodeCount, 1, 'both kept rows are out of the list')
})

// The capacity count of a board at the text limit (`BoardService.assertCapacity`): `undoRemove`
// marks the kept row with its nonce, so the row no longer counts and the next text is stored
// instead of refused as the 601st. The count before the undo is the defect's shape: the rows
// the store starts with are one short of the limit, and the kept row was the one that filled it.
await withServer(Array.from({ length: MAX_TEXTS - 1 }, (_, index) => ({ ...node(index + 1, 100), type: 'text' })), async (server, store) => {
  const visibleTexts = () => server.rows.filter((row) => row.type === 'text' && row.recover_nonce == null).length
  // `assertCapacity` counts every row of the table, the kept ones too (`kept=1`); the SQL
  // `recover_nonce IS NULL` filter the fake applies for it is `BoardService.java:556-557`.
  const at = async () => (await (await fetch('/api/boards/1/rows?kept=1')).json()) as { texts: number }
  const first = createShapeNode('roundRect', 700, 300, 2)
  first.type = 'text'
  store.addNode(1, first)
  await store.flushNow(1, true)
  assert.equal(visibleTexts(), MAX_TEXTS, 'the board holds as many texts as the limit allows')
  await store.undo(1)
  assert.equal((await at()).texts, MAX_TEXTS - 1, 'a row an undo kept does not occupy a text place')
  const second = createShapeNode('roundRect', 900, 300, 3)
  second.type = 'text'
  store.addNode(1, second)
  await store.flushNow(1, true)
  assert.equal(visibleTexts(), MAX_TEXTS, 'the new text is stored, not refused by the kept row')
})

// `BoardCollabService.tryRestore`: the store sends the revive of the undo it already had next
// to the redo, twice; a batch whose insert writes the revive's row keeps one revive of it
// (`pendingRevives`), because that insert consumed the nonce, so the batch is not refused and
// the revive is not run again after the batch (`PendingRevive.own`). A revive of a row this
// request did not write, whose nonce it does not hold, is still refused (400).
await withServer([node(1, 300), node(2, 700)], async (server) => {
  // A redo names the row its insert wrote (`-3` -> the next row): that row holds the undo's nonce.
  server.rows.push({ ...node(100, 700), recover_nonce: 'nonce-1' })
  const revive = (nodeId: number, nonce = 'nonce-1') => ({ type: 'tryRestore', opId: `s${nodeId}`, payload: { nodeId, nonce, node: { ...node(nodeId, 700), recover_nonce: undefined } } } as unknown as WireOp)
  const insert = { type: 'insert', opId: 'i3', payload: { clientNodeId: -3, node: { ...node(-3, 900), recover_nonce: undefined } }, clientNodeId: -3 } as unknown as WireOp
  const spent = server.apply([insert, revive(100), revive(100)])
  const kept = server.apply([revive(2, 'missing')])
  assert.deepEqual(kept, { refused: '撤销的对象已被其他修改覆盖，无法重做' }, 'a revive whose nonce is not held is a 400')
  assert.ok(!('refused' in spent), 'the second revive of the row the batch inserts does not refuse it')
  const revives = (spent as { revives: { opId?: string }[] }).revives
  assert.equal(revives.length, 1, 'the batch keeps one revive of the row, not the store\'s two')
  assert.equal(revives[0].opId, 's100', 'the revive it keeps is the first of the two')
  const alone = server.apply([revive(1)])
  assert.deepEqual(alone, { refused: '撤销的对象已被其他修改覆盖，无法重做' }, 'a lone revive of a taken row is still a 400')
})

// Two revives of one row in different requests (interleaved), against the code as it stands:
// the insert of request 1 wrote the row, so its revive is kept; request 2 wrote nothing of
// that row and its lone revive no longer finds the nonce, so it is a 400 (the same answer the
// REST replay of artifacts/recover-fix-r2/logs/rest-run.log gets for `s3`).
await withServer([node(1, 300)], async (server) => {
  const revive = (nodeId: number, nonce = 'nonce-1') => ({ type: 'tryRestore', opId: `s${nodeId}`, payload: { nodeId, nonce, node: { ...node(nodeId, 700), recover_nonce: undefined } } } as unknown as WireOp)
  const insert = { type: 'insert', opId: 'i2', payload: { clientNodeId: -2, node: { ...node(-2, 900), recover_nonce: undefined } }, clientNodeId: -2 } as unknown as WireOp
  const first = server.apply([insert, revive(100)])
  assert.equal((first as { applied: unknown[] }).applied.length, 2, 'request 1 keeps the revive of the row its insert wrote')
  const second = server.apply([revive(100)])
  assert.deepEqual(second, { refused: '撤销的对象已被其他修改覆盖，无法重做' }, 'request 2 cannot revive the row request 1 wrote without its nonce')
  const written = server.rows.filter((row) => row.id === 100)
  assert.equal(written.length, 1, 'the row request 1 wrote is one row')
  assert.equal(written[0].recover_nonce, null, 'request 1 wrote the object of the row back')
})

console.log('boardActions tests: passed')
