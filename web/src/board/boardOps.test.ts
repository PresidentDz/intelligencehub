/**
 * The wire batch of a paste (PRD F-22, AC-29): a copied group, its members and the line
 * between them have to reach the server as one batch whose line ends name the client ids of
 * the inserts in that same batch, with the group link in it.
 *
 * The store is driven for real (`enqueueOps` -> `flush` -> `toWireOps`) with a stubbed
 * `fetch`, so the check sees exactly the POST body the browser sends.
 */
import assert from 'node:assert/strict'

import { createPinia, setActivePinia } from 'pinia'
import { boardHistories, useBoardStore } from '../stores/board'
import { makeClipboard, pasteOps, planPaste } from './BoardCopyPaste'
import { createConnectorNode } from './boardModel'
import { toWireOps, type WireOp } from './boardOps'

interface WireInsert {
  type: 'insert'
  payload: { node: { id: number; type: string; data: Record<string, number | { x: number; y: number }> }; clientNodeId?: number }
}
interface WireGroup {
  type: 'group'
  payload: { parentId: number; memberIds: number[] }
}
interface WireUpdate {
  type: 'updateData'
  nodeId?: number
  payload: { data: Record<string, unknown> }
}
interface WireTransform {
  type: 'transform'
  nodeId?: number
  payload: Record<string, number>
}
type Wire = WireInsert | WireGroup | WireUpdate | WireTransform

/** A wire op of the board ops (its payload is typed there as a plain record). */
const asInsert = (op: WireOp): WireInsert => ({ type: 'insert', payload: op.payload as WireInsert['payload'] })
const asGroup = (op: WireOp): WireGroup => ({ type: 'group', payload: op.payload as WireGroup['payload'] })
const asUpdate = (op: WireOp): WireUpdate => ({ type: 'updateData', nodeId: op.nodeId, payload: op.payload as WireUpdate['payload'] })

const ROWS: Record<string, unknown>[] = [
  { id: 1, type: 'shape', subtype: 'roundRect', x: 300, y: 300, width: 160, height: 100, zIndex: 1, parentId: 4, style: { fill: '#dbeafe' }, data: {} },
  { id: 2, type: 'shape', subtype: 'roundRect', x: 700, y: 300, width: 160, height: 100, zIndex: 2, parentId: 4, style: { fill: '#dbeafe' }, data: {} },
  {
    id: 3, type: 'connector', subtype: 'connector', x: 460, y: 340, width: 240, height: 20, zIndex: 5, parentId: null,
    style: {}, data: { fromNodeId: 1, toNodeId: 2, from: { x: 460, y: 350 }, to: { x: 700, y: 350 } },
  },
  { id: 4, type: 'group', subtype: 'group', x: 300, y: 300, width: 560, height: 100, zIndex: 6, parentId: null, style: {}, data: {} },
]

/** Serves the ops as the board server does; `refuse` answers every op batch with a 400. */
async function pasteThroughStore(refuse = false) {
  const posted: { url: string; body: { baseSeq: number; ops: Wire[] } }[] = []
  let board = [...ROWS]
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      posted.push({ url: target, body })
      if (refuse) return new Response(JSON.stringify({ error: '连线端点对象不存在' }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      // The board as the server has it (a copy: the board's own rows are not changed by a
      // paste, and a reload after it must not show the pasted rows twice).
      const ROWS = board.slice()
      let row = 100
      const rows = new Map<number, number>()
      // Every insert's row first (`BoardCollabService.rowOf` reads the whole batch), then the
      // links that name client ids of this batch.
      for (const op of body.ops) {
        if (op.type !== 'insert') continue
        row += 1
        rows.set(Number(op.payload.clientNodeId), row)
        ROWS.push({ ...op.payload.node, id: row })
      }
      const applied = body.ops.map((op: Wire) => {
        if (op.type === 'insert') {
          return { ...op, payload: { node: { ...op.payload.node, id: rows.get(Number(op.payload.clientNodeId)) }, clientNodeId: op.payload.clientNodeId } }
        }
        const group = op.type === 'group' ? op.payload as WireGroup['payload'] : null
        const parent = group ? rows.get(Number(group.parentId)) : undefined
        if (group && parent != null) {
          for (const member of group.memberIds) {
            const stored = ROWS.find((item) => item.id === rows.get(Number(member)))
            if (stored) stored.parentId = parent
          }
        }
        // `group` / `updateData` name objects by the client id of their insert in the batch
        // (`BoardCollabService.rowOf`), or by a row the board already had.
        const resolve = (id: unknown) => rows.get(Number(id)) ?? id
        if (op.type === 'group') {
          return { ...op, payload: { parentId: resolve(op.payload.parentId), memberIds: op.payload.memberIds.map(resolve) } }
        }
        return { ...op, nodeId: resolve(op.nodeId), payload: { data: Object.fromEntries(Object.entries(op.payload.data).map(([key, value]) => [key, typeof value === 'number' ? resolve(value) : value])) } }
      })
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: applied }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: 5, nodes: board }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    setActivePinia(createPinia())
    const store = useBoardStore()
    await store.loadBoard(1)
    const nodes = [...store.docs.get(1)!.nodes.values()]
    const snapshot = makeClipboard(1, nodes, nodes.map((node) => node.localId))
    assert.ok(snapshot, 'the copy holds the group, its members and the line')
    assert.equal(snapshot!.items.length, 4)
    const plan = planPaste(snapshot!)
    store.enqueueOps(1, pasteOps(plan))
    await store.flushNow(1, true)
    const pasted = [...plan.ids.values()].map((entry) => entry.localId)
    if (!refuse) {
      assert.ok(pasted.every((localId) => store.nodeById(1, localId)?.serverId != null), 'every pasted object got its row')
      // The inserts, the group link and the line ends (which name the client ids of the
      // inserts) are one batch now; the end stays valid when a line's insert is answered.
      assert.equal(posted.length, 1, 'the paste is one batch')
    }
    return { body: posted[posted.length - 1].body, plan, store, posted }
  } finally {
    globalThis.fetch = originalFetch
  }
}

const { plan, store, posted } = await pasteThroughStore()
// The caller's planner can only tell the client id of an op by its own local id, which is
// the snapshot's id: the copied group's ops must still resolve to the client ids of the
// inserts of this batch (`clientIdOf` on the canvas temp ids). `toWireOps` alone, no store.
{
  const group = plan.nodes.find((node) => node.type === 'group')!
  const line = plan.nodes.find((node) => node.type === 'connector')!
  const ops = pasteOps(plan)
  const tempIds = new Map(plan.nodes.map((node) => [node.localId, Number(node.tempId)]))
  const wire = toWireOps(ops, () => null, () => null, (localId) => tempIds.get(localId) ?? null)
  const inserts = wire.filter((op) => op.type === 'insert').map(asInsert)
  const ids = new Set(inserts.map((op) => op.payload.node.id))
  assert.equal(ids.size, 4)
  const groupOp = asGroup(wire.find((op) => op.type === 'group')!)
  assert.equal(groupOp.payload.parentId, tempIds.get(group.localId), 'the group link names the insert of the group by its client id')
  assert.deepEqual(groupOp.payload.memberIds, plan.nodes.filter((node) => node !== group && node !== line).map((node) => tempIds.get(node.localId)))
  const lineInsert = inserts.find((op) => op.payload.node.type === 'connector')!
  const ends = [Number(lineInsert.payload.node.data.fromNodeId), Number(lineInsert.payload.node.data.toNodeId)]
  assert.ok(ends.every((end) => ids.has(end) && end < 0), 'the line ends name inserts of the same wire batch')
  const updates = wire.filter((op) => op.type === 'updateData').map(asUpdate)
  assert.equal(updates.length, 2)
  assert.ok(updates.every((update) => update.nodeId === lineInsert.payload.node.id))
}
// The paste is one batch of the four inserts, the group link and the line ends that name
// them by the client ids of their inserts.
const wire = posted[0].body.ops
const inserts = wire.filter((op): op is WireInsert => op.type === 'insert')
assert.equal(inserts.length, 4, 'the group, the two members and the line')
assert.equal(wire.filter((op) => op.type === 'group').length, 1, 'the copied group is linked in the same batch')
// The line ends travel in the same batch: they name the client ids of the inserts above,
// which the server resolves inside the batch (a later batch could not name them).
assert.equal(wire.filter((op) => op.type === 'updateData').length, 2, 'the line ends are in the insert batch')
const insertIds = new Set(inserts.map((op) => op.payload.node.id))
for (const clientId of plan.links.values()) assert.ok(insertIds.has(clientId), `pasteOps client id ${clientId} is the insert id on the wire`)
for (const insert of inserts) assert.equal(insert.payload.clientNodeId, insert.payload.node.id, 'an insert answers under the client id it sent')

const line = inserts.find((op) => op.payload.node.type === 'connector')
assert.ok(line, 'the copied line is inserted')
const ends = [Number(line!.payload.node.data.fromNodeId), Number(line!.payload.node.data.toNodeId)]
assert.equal(ends.length, 2)
for (const end of ends) assert.ok(insertIds.has(end), `a copied line end ${end} names an insert of the same batch`)

const groups = wire.filter((op): op is WireGroup => op.type === 'group')
assert.equal(groups.length, 1, 'the copied group is linked in the same batch')
const groupInsert = inserts.find((op) => op.payload.node.type === 'group')!
if (groups.length) {
  assert.equal(groups[0].payload.parentId, groupInsert.payload.node.id, 'the group op names the copied group insert')
  const memberIds = groups[0].payload.memberIds
  assert.equal(memberIds.length, 2)
  for (const memberId of memberIds) assert.ok(insertIds.has(memberId), `the group member ${memberId} is an insert of this batch`)
}

const updates = wire.filter((op): op is WireUpdate => op.type === 'updateData')
assert.equal(updates.length, 2, 'the copied line ends are written by updateData')
const lineClient = line!.payload.node.id
// The ends must name the copies, not the originals: the client ids of the inserts in the
// batch (the server resolves them to the rows of the same batch).
const copyClients = new Set(inserts.filter((op) => op.payload.node.type !== 'group' && op.payload.node.type !== 'connector')
  .map((op) => op.payload.node.id))
for (const update of updates) {
  assert.equal(update.nodeId, lineClient, 'an update names the client id of the copied line')
  for (const value of Object.values(update.payload.data)) {
    assert.ok(copyClients.has(Number(value)), `updateData end ${String(value)} is a copied member insert`)
  }
}
for (const localId of [...plan.ids.values()].map((entry) => entry.localId)) {
  const node = store.nodeById(1, localId)!
  assert.equal(node.serverId, store.docs.get(1)!.serverIds.get(localId), 'the answer gave every pasted object its row')
}
// The group on the canvas is linked to its members by the row the insert answered with, as a
// reload would store it; the request bodies above are the recorded evidence of the client ids.
const copiedGroup = plan.nodes.find((node) => node.type === 'group')!
const groupRow = store.nodeById(1, copiedGroup.localId)!.serverId
const memberRows = plan.nodes.filter((node) => node.type !== 'group').map((node) => store.nodeById(1, node.localId)!.serverId)
assert.equal(store.nodeById(1, copiedGroup.localId)!.serverId, store.docs.get(1)!.serverIds.get(copiedGroup.localId))
assert.ok(groupRow != null && memberRows.every((row) => row != null))

// A flush the store still has scheduled would keep this Node process alive; the board of the
// test is stopped (no timer, no retry).
store.stopBoard(1)

// A batch the server refuses (a 4xx) is not a paste: it is sent once (no retry), the "saved"
// test of the editor is false (no "已粘贴" toast), the copies hold no row of the server (an
// undo cannot remove or redraw a row that was never written, a refresh finds nothing of them),
// and the refused ops stay queued until the user asks again.
{
  const refused = await pasteThroughStore(true)
  const pasted = new Set([...refused.plan.ids.values()].map((entry) => entry.localId))
  const doc = refused.store.docs.get(1)!
  assert.equal(refused.posted.length, 1, 'a refused batch is sent once, not retried')
  assert.ok(refused.store.saveError, 'the store keeps the refusal message')
  const nodes = [...doc.nodes.values()]
  assert.ok([...pasted].every((localId) => nodes.find((node) => node.localId === localId)?.serverId == null), 'no refused copy holds a row')
  assert.ok(nodes.filter((node) => !pasted.has(node.localId)).every((node) => node.serverId != null), 'the objects of the board before the paste keep their rows')
  assert.ok(![...pasted].every((localId) => refused.store.nodeById(1, localId)?.serverId != null), 'a refusal is not reported as a saved paste')
  assert.deepEqual([...doc.pending].map((op: { type: string; localId: string }) => [op.type, op.localId]).filter(([type]) => type === 'insert').length, 4, 'the refused inserts stay queued (sent once)')
  refused.store.stopBoard(1)
}

/**
 * AC-17: a line drawn from A to B, then B moved, then the line's end dragged. The line's
 * insert and its links are one batch; moving B makes the ends follow B's edge in the same
 * batch, and dragging an end writes the release point with the object under it, never the
 * other end's object (d1-root: the release was written back onto the start object).
 */
async function connectorThroughStore() {
  const rows = [
    { id: 1, type: 'shape', subtype: 'roundRect', x: 300, y: 300, width: 160, height: 100, zIndex: 1, parentId: null, style: {}, data: {} },
    { id: 2, type: 'shape', subtype: 'roundRect', x: 700, y: 300, width: 160, height: 100, zIndex: 2, parentId: null, style: {}, data: {} },
  ]
  const posted: Wire[][] = []
  const originalFetch = globalThis.fetch
  let nextRow = 100
  // The stored rows are read again after every answer (the end links and the move have
  // changed them in place).
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      posted.push(body.ops)
      const created = new Map<number, number>()
      const applied = body.ops.map((op: Wire) => {
        if (op.type === 'insert') {
          nextRow += 1
          created.set(Number(op.payload.clientNodeId), nextRow)
          const stored = { ...op.payload.node, id: nextRow }
          rows.push(stored as never)
          return { ...op, payload: { node: stored, clientNodeId: op.payload.clientNodeId } }
        }
        const resolve = (id: unknown) => {
          const row = created.get(Number(id))
          if (row != null) return row
          // A row that does not exist in this batch or on the board is refused, as the server does.
          if (typeof id === 'number' && id < 0) throw new Error(`连线端点对象不存在 ${id}`)
          return id
        }
        const data = op.type === 'updateData'
          ? Object.fromEntries(Object.entries(op.payload.data).map(([key, value]) => [key, typeof value === 'number' ? resolve(value) : value]))
          : null
        if (data && op.type === 'updateData') {
          const stored = rows.find((item) => item.id === resolve(op.nodeId)) as { data: Record<string, unknown> } | undefined
          if (stored) stored.data = { ...stored.data, ...data }
        }
        if (op.type === 'transform') {
          const stored = rows.find((item) => item.id === resolve(op.nodeId)) as Record<string, unknown> | undefined
          if (stored) Object.assign(stored, op.payload)
        }
        return op.type === 'updateData' ? { ...op, nodeId: resolve(op.nodeId), payload: { data } } : op
      })
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: applied }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: 5, nodes: rows }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    // A board id keeps its history across stores on the page (R5-N1): a new store of this
    // test starts with none of the history of the store before it.
    boardHistories.delete(1)
    setActivePinia(createPinia())
    const store = useBoardStore()
    await store.loadBoard(1)
    const a = store.docs.get(1)!.nodes.get('srv1')!
    const b = store.docs.get(1)!.nodes.get('srv2')!
    const line = createConnectorNode({ x: 460, y: 350 }, { x: 700, y: 350 }, 3)
    // The canvas draws from the middle of A and ends on B's border (what the toolbar does).
    line.data = { ...line.data, fromNodeId: undefined, toNodeId: undefined }
    store.addConnector(1, line, { from: a.localId, to: b.localId })
    await store.flushNow(1, true)
    const connectorRow = () => rows.find((item) => item.type === 'connector') as { id: number; data: Record<string, unknown>; x: number; y: number }
    const drawn = connectorRow()
    assert.equal(posted.length, 1, 'the line insert and its two links are one batch')
    assert.deepEqual(drawn.data.fromNodeId, 1)
    assert.deepEqual(drawn.data.toNodeId, 2)
    assert.deepEqual(drawn.data.to, { x: 700, y: 350 }, 'the end snaps onto the edge of B')
    // A line stored before anchors existed (no `fromAnchor` / `toAnchor`) must keep its end
    // at the same spot on the object on its very first move, not slide it to face A again.
    delete drawn.data.fromAnchor
    delete drawn.data.toAnchor
    const localLine = store.docs.get(1)!.nodes.get(line.localId)!
    delete localLine.data.fromAnchor
    delete localLine.data.toAnchor
    // Move B +100/+40: the stored end follows the edge of B, in the same batch as the move.
    posted.length = 0
    store.patchNode(1, b.localId, { x: 800, y: 340 }, true)
    await store.flushNow(1, true)
    assert.equal(posted.length, 1, 'the move and the line end are one batch')
    const moved = rows.find((item) => item.id === 2) as { x: number; y: number }
    assert.deepEqual([moved.x, moved.y], [800, 340])
    const followed = connectorRow()
    assert.equal(followed.data.toNodeId, 2, 'the line is still linked to B')
    // B was 700..860 / 300..400 and the end pointed at the middle of its left edge
    // (700, 350): a fixed spot on the object. B is now 800..960 / 340..440, so the same
    // spot is the middle of its left edge (800, 390); it must not slide to face A again.
    const edge = { x: 800, y: 390 }
    const end = followed.data.to as { x: number; y: number }
    assert.ok(end.x >= edge.x && end.x <= edge.x + 0.02, `the end sits on the left edge of B: ${end.x}`)
    assert.ok(Math.abs(end.y - edge.y) < 0.02, `the end keeps its fixed spot on B: ${end.y}`)
    assert.deepEqual(followed.data.fromNodeId, 1, 'the other end keeps its object')
    // Drag the to end onto empty canvas near B: the end is the release point, not A.
    posted.length = 0
    // The canvas names the line by the local id of the object it draws.
    store.attachConnector(1, line.localId, 'to', null, { x: 820, y: 310 })
    await store.flushNow(1, true)
    const released = connectorRow()
        assert.deepEqual(released.data.to, { x: 820, y: 310 }, 'the end stays where it was released')
    assert.equal(released.data.toNodeId, null)
    assert.equal(released.data.fromNodeId, 1, 'the start is not written back to another object')
    const releaseOp = posted.flat().find((op) => op.type === 'updateData')
    assert.ok(releaseOp, 'the release is stored')
    assert.deepEqual(store.docs.get(1)!.pending, [])
    // Drag the free end back onto B: a row that is already stored must not wait for a
    // client insert that never comes (the end has to be sent and stay linked).
    posted.length = 0
    store.attachConnector(1, line.localId, 'to', b.localId)
    await store.flushNow(1, true)
    assert.equal(posted.length, 1, 'reattaching an end to a stored object sends its update')
    const reattached = connectorRow()
    assert.equal(reattached.data.toNodeId, 2, 'the end is linked to the stored row of B')
    const reattachedEnd = reattached.data.to as { x: number; y: number }
    assert.ok(reattachedEnd.x <= 800.02 && reattachedEnd.x >= 799.98, 'the reattached end snaps to B edge')
    store.stopBoard(1)
    return { store }
  } finally {
    globalThis.fetch = originalFetch
  }
}
await connectorThroughStore()

/**
 * AC-23: a remove the store already made takes the undone object off the canvas; the row it
 * names is kept under `srv<row>` (the key a row the board read has). `toWireOps` has to send
 * that row, not a key of the canvas, so the server deletes the row the undo kept.
 */
{
  const remove = (nodeIds: unknown[], prior: Record<string, unknown>) => toWireOps(
    [{ opId: 'op-r1', type: 'remove', localId: String(nodeIds[0]), payload: { nodeIds }, prior }],
    () => null,
  )
  const held = remove(['srv12'], { rows: [12] })
  assert.deepEqual(held.map((op) => [op.type, op.payload.nodeIds]), [['remove', [12]]], 'a remove by srv<row> names the row')
  const keyed = remove(['srv12'], {})
  assert.deepEqual(keyed.map((op) => op.payload.nodeIds), [[12]], 'the key srv<row> names its row without a prior')
  const drawn = remove(['n3-abc'], { rows: [4] })
  assert.deepEqual(drawn.map((op) => op.payload.nodeIds), [[4]], 'a canvas key still names the row the remove kept')
  assert.deepEqual(remove(['n3-abc'], {}).length, 0, 'a key without a row is not sent as a row of its own')
  console.log('boardOps remove by srv<row>:', JSON.stringify([held, keyed, drawn].map((list) => list.map((op) => op.payload.nodeIds))))
}

console.log('boardOps tests: passed')
