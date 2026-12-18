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
import { createConnectorNode, createTextNode, connectorEnds, connectorPath } from './boardModel'
import { planQuickCreate } from './boardQuickCreate'
import { planInsertShapeAtEnd, planSplitConnector } from './boardShapeInsert'
import { toWireOps, updateDataOp, updateSubtypeOp, type WireOp } from './boardOps'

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
  // D4: after cut -> undo the canvas key is still srv<old> but the object now has a new
  // row; the store resolves it and the srv<row> key is not read as a stale row.
  const moved = toWireOps(
    [{ opId: 'op-r2', type: 'remove', localId: 'srv454', payload: { nodeIds: ['srv454', 'srv454'] }, prior: { rows: [455] } }],
    (key) => (key === 'srv454' ? 455 : null),
  )
  assert.deepEqual(moved.map((op) => op.payload.nodeIds), [[455]], 'a srv<row> key that names a drawn object resolves through the store, deduplicated')
  console.log('boardOps remove by srv<row>:', JSON.stringify([held, keyed, drawn].map((list) => list.map((op) => op.payload.nodeIds))))
}

console.log('boardOps tests: passed')


// ---------------------------------------------------------------------------------------
// E3b (F-38/F-39/F-40): port anchors through the store, split / insert / quick create batches.
// ---------------------------------------------------------------------------------------
type E3bRow = Record<string, any> & { id: number; recover_nonce?: string | null }

async function e3bStore(initialRows: Record<string, unknown>[]) {
  const rows = initialRows.map((row) => structuredClone(row)) as E3bRow[]
  let seq = 50
  let nonces = 0
  const posted: { ops: any[] }[] = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { baseSeq: number; ops: Wire[] }
      posted.push({ ops: body.ops })
      const created = new Map<number, number>()
      for (const op of body.ops as any[]) {
        if (op.type !== 'insert') continue
        seq += 1
        created.set(Number(op.payload.clientNodeId), seq)
      }
      const named = (value: unknown) => {
        if (typeof value !== 'number') return value
        if (value < 0 && created.has(value)) return created.get(value)!
        return value
      }
      let restoreFailure: string | null = null
      const answers = (body.ops as any[]).map((op: any) => {
        const payload = op.payload as any
        if (op.type === 'insert') {
          const node = structuredClone(payload.node) as Record<string, unknown>
          const data = (node.data as Record<string, unknown> | undefined) ?? {}
          for (const key of ['fromNodeId', 'toNodeId']) if (typeof data[key] === 'number') data[key] = named(data[key])
          const id = created.get(Number(payload.clientNodeId))!
          node.id = id
          node.data = data
          rows.push({ ...node, id, recover_nonce: null })
          return { ...op, nodeId: id, payload: { ...payload, node, clientNodeId: payload.clientNodeId } }
        }
        if (op.type === 'updateData') {
          const rowId = Number(named(op.nodeId))
          const row = rows.find((item) => item.id === rowId)
          const data = { ...((payload.data as Record<string, unknown> | undefined) ?? {}) }
          for (const key of ['fromNodeId', 'toNodeId']) if (typeof data[key] === 'number') data[key] = named(data[key])
          if (row) row.data = { ...row.data, ...data }
          return { ...op, nodeId: rowId, payload: { ...payload, data } }
        }
        if (op.type === 'transform') {
          const rowId = Number(named(op.nodeId))
          const row = rows.find((item) => item.id === rowId)
          if (row) Object.assign(row, payload)
          return { ...op, nodeId: rowId }
        }
        if (op.type === 'tryRestore') {
          const rowId = Number(payload.nodeId)
          const row = rows.find((item) => item.id === rowId)
          if (!row || row.recover_nonce !== payload.nonce) {
            restoreFailure = '撤销的对象已被其他修改覆盖，无法重做'
            return op
          }
          const node = structuredClone(payload.node) as Record<string, unknown>
          const data = (node.data as Record<string, unknown> | undefined) ?? {}
          for (const key of ['fromNodeId', 'toNodeId']) if (typeof data[key] === 'number') data[key] = named(data[key])
          node.id = rowId
          node.data = data
          Object.assign(row, node, { id: rowId, recover_nonce: null })
          return { ...op, nodeId: rowId, payload: { ...payload, node } }
        }
        if (op.type === 'remove' || op.type === 'undoRemove') {
          nonces += 1
          const nonce = `nonce-${nonces}`
          const ids = (((payload.rows ?? payload.nodeIds) as unknown[]) ?? []).map(named)
          for (const id of ids) {
            const row = rows.find((item) => item.id === id)
            if (row) row.recover_nonce = nonce
          }
          return { ...op, payload: { ...payload, nodeIds: ids, nonce } }
        }
        return op
      })
      if (restoreFailure) {
        return new Response(JSON.stringify({ error: restoreFailure }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: answers }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    const visible = rows.filter((row) => !row.recover_nonce).map(({ recover_nonce: _nonce, ...row }) => row)
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: seq, nodes: visible }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  boardHistories.delete(1)
  setActivePinia(createPinia())
  const store = useBoardStore()
  await store.loadBoard(1)
  return { store, rows, posted, restore: () => { globalThis.fetch = originalFetch } }
}

function shapeRow(id: number, subtype: string, x: number, y: number, width: number, height: number, zIndex: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id, type: 'shape', subtype, x, y, width, height, rotation: 0, zIndex, text: '', parentId: null,
    style: { fill: '#e8f0fe', stroke: '#1a73e8', strokeWidth: 2 }, data: {}, ...extra,
  }
}

// F-38/AC-38: explicit ports survive load, move, resize and rotation; the endpoint stays on
// the port, re-routes and keeps its port direction. Re-attaching writes another port; dropping
// on empty canvas frees the end. Old rows with u,v anchors still follow their object.
{
  const portLine = {
    id: 3, type: 'connector', subtype: 'connector', x: 220, y: 140, width: 280, height: 0, rotation: 0, zIndex: 3,
    text: '', parentId: null, style: { lineShape: 'polyline', startCap: 'none', endCap: 'filledArrow', stroke: '#5f6b7a' },
    data: {
      from: { x: 220, y: 140 }, to: { x: 500, y: 140 }, fromNodeId: 1, toNodeId: 2,
      fromPort: 'right', toPort: 'left', fromPortDir: { x: 1, y: 0 }, toPortDir: { x: -1, y: 0 },
      fromAnchor: { u: 1, v: 0.5 }, toAnchor: { u: 0, v: 0.5 },
    },
  }
  const oldLine = {
    id: 5, type: 'connector', subtype: 'connector', x: 220, y: 140, width: 280, height: 0, rotation: 0, zIndex: 4,
    text: '', parentId: null, style: { lineShape: 'polyline' },
    data: { from: { x: 220, y: 140 }, to: { x: 500, y: 140 }, fromNodeId: 1, toNodeId: 2, fromAnchor: { u: 1, v: 0.5 }, toAnchor: { u: 0, v: 0.5 } },
  }
  const env = await e3bStore([
    shapeRow(1, 'roundRect', 100, 100, 120, 80, 1),
    shapeRow(2, 'rect', 500, 100, 120, 80, 2),
    portLine,
    shapeRow(4, 'rect', 300, 400, 120, 80, 5),
    oldLine,
  ])
  const { store, rows, posted, restore } = env
  try {
    const doc = store.docs.get(1)!
    const b = doc.nodes.get('srv2')!
    const portConn = doc.nodes.get('srv3')!
    const oldConn = doc.nodes.get('srv5')!
    assert.deepEqual(connectorEnds(portConn).to, { x: 500, y: 140 }, 'the port connector loads on B left port')
    // Move B +100/+40: B left port is now (600,180).
    posted.length = 0
    store.patchNode(1, b.localId, { x: 600, y: 140 }, true)
    await store.flushNow(1, true)
    let stored = rows.find((row) => row.id === 3)!
    assert.deepEqual(stored.data.to, { x: 600, y: 180 }, 'moving B keeps the end on its left port')
    assert.equal(stored.data.toPort, 'left', 'the explicit port stays stored')
    assert.deepEqual(stored.data.toPortDir, { x: -1, y: 0 }, 'the port direction stays on the row')
    assert.deepEqual(connectorEnds(oldConn).to, { x: 600, y: 180 }, 'old u,v anchor connector follows B too')
    // Resize B to 200x120 (B 600..800 / 140..260, centre y 200).
    posted.length = 0
    store.patchNode(1, b.localId, { width: 200, height: 120 }, true)
    await store.flushNow(1, true)
    stored = rows.find((row) => row.id === 3)!
    assert.deepEqual(stored.data.to, { x: 600, y: 200 }, 'resizing B keeps the end at the left port midpoint')
    const resizedPath = connectorPath({ ...portConn, data: stored.data })
    assert.deepEqual(resizedPath[resizedPath.length - 1], { x: 600, y: 200 }, 'the route ends at the moved port')
    assert.deepEqual(connectorEnds(oldConn).to, { x: 600, y: 200 }, 'old u,v anchor follows the resize')
    // Rotate B by 90 degrees: centre (700,200); left port local (-100,0) turns to (0,-100) -> (700,100).
    posted.length = 0
    store.patchNode(1, b.localId, { rotation: 90 }, true)
    await store.flushNow(1, true)
    stored = rows.find((row) => row.id === 3)!
    assert.deepEqual(stored.data.to, { x: 700, y: 100 }, 'rotating B carries the end to the rotated left port')
    assert.ok(Math.abs(stored.data.toPortDir.x - 0) < 1e-6 && Math.abs(stored.data.toPortDir.y - (-1)) < 1e-6,
      'the port outward direction rotates with the object: ' + JSON.stringify(stored.data.toPortDir))
    assert.ok(Math.abs(connectorEnds(oldConn).to.x - 700) < 1e-6 && Math.abs(connectorEnds(oldConn).to.y - 100) < 1e-6,
      'old u,v anchor connector follows the rotation')
    const rotatedPath = connectorPath({ ...portConn, data: stored.data })
    assert.ok(Math.hypot(rotatedPath[rotatedPath.length - 1].x - 700, rotatedPath[rotatedPath.length - 1].y - 100) < 1e-6,
      'the route is recomputed from the rotated port')
    // Re-attach the end to C top port, then C bottom port, then free it.
    const c = doc.nodes.get('srv4')!
    posted.length = 0
    store.attachConnector(1, portConn.localId, 'to', c.localId, null, 'top')
    await store.flushNow(1, true)
    stored = rows.find((row) => row.id === 3)!
    assert.equal(stored.data.toNodeId, 4, 'the end is re-attached to C')
    assert.equal(stored.data.toPort, 'top', 'the new explicit port is stored')
    assert.deepEqual(stored.data.to, { x: 360, y: 400 }, 'the end sits on C top port')
    assert.deepEqual(stored.data.toPortDir, { x: 0, y: -1 }, 'top port outward direction')
    store.attachConnector(1, portConn.localId, 'to', c.localId, null, 'bottom')
    await store.flushNow(1, true)
    stored = rows.find((row) => row.id === 3)!
    assert.equal(stored.data.toPort, 'bottom', 'dragging to another port of the same object changes the port')
    assert.deepEqual(stored.data.to, { x: 360, y: 480 }, 'the end sits on C bottom port')
    store.attachConnector(1, portConn.localId, 'to', null, { x: 900, y: 700 })
    await store.flushNow(1, true)
    stored = rows.find((row) => row.id === 3)!
    assert.equal(stored.data.toNodeId, null, 'a freed end has no object')
    assert.equal(stored.data.toPort, null, 'a freed end clears its port')
    assert.equal(stored.data.toPortDir, null, 'a freed end clears its port direction')
    assert.deepEqual(stored.data.to, { x: 900, y: 700 }, 'the freed end keeps its release point')
    store.stopBoard(1)
  } finally {
    restore()
  }
  void posted
}

// F-40/AC-40: quick create sends the new object and its polyline connector in one batch (the
// ends resolved in the same batch) and one undo removes both.
{
  const env = await e3bStore([shapeRow(1, 'roundRect', 100, 100, 120, 80, 1, { style: { fill: '#ffeeaa', stroke: '#123456', strokeWidth: 3 } })])
  const { store, rows, posted, restore } = env
  try {
    const doc = store.docs.get(1)!
    const original = doc.nodes.get('srv1')!
    const plan = planQuickCreate({
      original,
      direction: 'right',
      zIndex: 5,
      originalRow: store.rowOf(doc, original.localId),
    })!
    assert.ok(plan, 'quick create has a plan')
    posted.length = 0
    store.enqueueOps(1, plan.ops)
    assert.deepEqual(store.selection, [], 'selection is set by the editor')
    assert.ok(doc.nodes.has(plan.node.localId), 'the new object is drawn at once')
    await store.flushNow(1, true)
    assert.equal(posted.length, 1, 'quick create is one batch')
    assert.deepEqual(posted[0].ops.map((op) => op.type), ['insert', 'insert'], 'new object then connector')
    const newShape = rows.find((row) => row.type === 'shape' && row.id !== 1)!
    const newLine = rows.find((row) => row.type === 'connector')!
    assert.ok(newShape && newLine, 'both rows are stored')
    assert.deepEqual([newShape.x, newShape.y, newShape.width, newShape.height], [280, 100, 120, 80],
      'the new object is 60 world units to the right, same size')
    assert.deepEqual(newShape.style, { fill: '#ffeeaa', stroke: '#123456', strokeWidth: 3 }, 'same style')
    assert.equal(newLine.style.lineShape, 'polyline', 'the connector is a polyline')
    assert.equal(newLine.style.endCap, 'filledArrow', 'filled end arrow')
    assert.equal(newLine.style.startCap, 'none', 'no start cap')
    assert.equal(newLine.data.fromNodeId, 1, 'connector starts at the original object')
    assert.equal(newLine.data.toNodeId, newShape.id, 'connector ends at the new object (resolved in the batch)')
    assert.deepEqual([newLine.data.fromPort, newLine.data.toPort], ['right', 'left'], 'both ends attached at facing ports')
    assert.deepEqual(newLine.data.from, { x: 220, y: 140 }, 'starts at the original right port')
    assert.deepEqual(newLine.data.to, { x: 280, y: 140 }, 'ends at the new object left port')
    const localConnector = [...doc.nodes.values()].find((node) => node.type === 'connector')!
    assert.equal(localConnector.data.toNodeId, newShape.id, 'the local connector names the stored row')
    // One undo removes the new object and its connector together.
    posted.length = 0
    await store.undo(1)
    const undoOps = posted.flatMap((body) => body.ops)
    assert.ok(undoOps.some((op) => op.type === 'undoRemove' || op.type === 'remove'), 'the undo removes the new rows')
    const hidden = new Set(undoOps.flatMap((op) => (op.type === 'undoRemove' || op.type === 'remove') ? ((op.payload.rows ?? op.payload.nodeIds) as number[]) : []))
    assert.ok(hidden.has(newShape.id), 'the new shape is undone')
    assert.ok(hidden.has(newLine.id), 'the new connector is undone with it')
    assert.ok(!hidden.has(1), 'the original shape stays')
    assert.ok(!doc.nodes.has(plan.node.localId), 'the new shape leaves the canvas')
    assert.equal([...doc.nodes.values()].filter((node) => node.type === 'connector').length, 0, 'the connector leaves too')
    assert.equal(doc.pending.length, 0, 'nothing stays pending after the undo')
    store.stopBoard(1)
  } finally {
    restore()
  }
}

// F-40/AC-40 (D-1): the quick-created object and its connector undo and redo together, each
// under its own row and nonce; the local mapping stays right, later edits do not pollute
// another object's row and a reload shows both objects and the connector.
{
  const env = await e3bStore([shapeRow(1, 'roundRect', 100, 100, 120, 80, 1, { style: { fill: '#ffeeaa', stroke: '#123456', strokeWidth: 3 } })])
  const { store, rows, posted, restore } = env
  try {
    const doc = store.docs.get(1)!
    const original = doc.nodes.get('srv1')!
    const plan = planQuickCreate({
      original,
      direction: 'right',
      zIndex: 5,
      originalRow: store.rowOf(doc, original.localId),
    })!
    posted.length = 0
    store.enqueueOps(1, plan.ops)
    await store.flushNow(1, true)
    const newShapeRow = rows.find((row) => row.type === 'shape' && row.id !== 1)!
    const newLineRow = rows.find((row) => row.type === 'connector')!
    assert.ok(newShapeRow && newLineRow, 'both objects are stored')
    assert.notEqual(newShapeRow.id, newLineRow.id, 'the object and the connector hold distinct rows')
    // One undo takes both off the canvas and keeps both rows hidden for the redo.
    posted.length = 0
    await store.undo(1)
    assert.equal(rows.filter((row) => !row.recover_nonce).length, 1, 'only the original object stays visible after undo')
    assert.equal(doc.nodes.size, 1, 'the new object and its connector leave the canvas')
    assert.equal(doc.pending.length, 0, 'nothing stays pending after the undo')
    // One redo restores both under their own rows, each with its own nonce.
    posted.length = 0
    await store.redo(1)
    assert.equal(rows.filter((row) => !row.recover_nonce).length, 3, 'both rows are visible again after redo')
    const redoneShape = rows.find((row) => row.id === newShapeRow.id)!
    const redoneLine = rows.find((row) => row.id === newLineRow.id)!
    assert.equal(redoneShape.recover_nonce ?? null, null, 'the new shape row is restored')
    assert.equal(redoneLine.recover_nonce ?? null, null, 'the connector row is restored')
    assert.equal(redoneShape.type, 'shape', 'the shape row still holds the shape')
    assert.equal(redoneLine.type, 'connector', 'the connector row still holds the connector')
    assert.equal(redoneLine.data.toNodeId, redoneShape.id, 'the connector still ends at the new shape row')
    assert.equal(redoneLine.data.fromNodeId, 1, 'the connector still starts at the original row')
    assert.equal(redoneLine.data.toPort, 'left', 'the connector end port is intact')
    assert.equal(redoneLine.data.fromPort, 'right', 'the connector start port is intact')
    assert.equal(redoneLine.style.lineShape, 'polyline', 'the connector route is intact')
    assert.equal(redoneLine.style.endCap, 'filledArrow', 'the connector end cap is intact')
    assert.deepEqual([redoneShape.x, redoneShape.y, redoneShape.width, redoneShape.height], [280, 100, 120, 80],
      'the new shape geometry is intact')
    assert.equal(redoneShape.data?.fromNodeId, undefined, 'the shape row is not polluted with connector data')
    const redoOps = posted.flatMap((body) => body.ops) as any[]
    assert.deepEqual(redoOps.map((op) => op.type), ['tryRestore', 'tryRestore'], 'one tryRestore per created object')
    assert.deepEqual(
      redoOps.map((op) => op.payload.nodeId).sort((a, b) => a - b),
      [newShapeRow.id, newLineRow.id].sort((a, b) => a - b),
      'each object is restored under its own row',
    )
    assert.notEqual(redoOps[0].payload.nonce, redoOps[1].payload.nonce, 'each undoRemove answer keeps its own nonce')
    // A second undo/redo cycle of the same step still keeps one answer per row.
    posted.length = 0
    await store.undo(1)
    assert.equal(rows.filter((row) => !row.recover_nonce).length, 1, 'the second undo hides both rows again')
    assert.equal(doc.nodes.size, 1, 'the canvas holds only the original after the second undo')
    posted.length = 0
    await store.redo(1)
    assert.equal(rows.filter((row) => !row.recover_nonce).length, 3, 'the second redo restores both rows')
    assert.equal(doc.nodes.size, 3, 'the canvas draws both objects again after the second redo')
    const secondOps = posted.flatMap((body) => body.ops) as any[]
    assert.deepEqual(secondOps.map((op) => op.type), ['tryRestore', 'tryRestore'], 'the second redo asks for both rows')
    assert.notEqual(secondOps[0].payload.nodeId, secondOps[1].payload.nodeId, 'the second redo names distinct rows')
    assert.notEqual(secondOps[0].payload.nonce, secondOps[1].payload.nonce, 'the second redo pairs each row with its own nonce')
    // The canvas draws each object under its own key and row.
    const redoneShapeNode = [...doc.nodes.values()].find((node) => node.type === 'shape' && node.localId !== 'srv1')!
    const redoneLineNode = [...doc.nodes.values()].find((node) => node.type === 'connector')!
    assert.ok(redoneShapeNode && redoneLineNode, 'both objects are drawn after the redo')
    assert.equal(redoneShapeNode.serverId, newShapeRow.id, 'the new shape maps to its own row')
    assert.equal(redoneLineNode.serverId, newLineRow.id, 'the connector maps to its own row')
    assert.equal(store.rowOf(doc, redoneShapeNode.localId), newShapeRow.id, 'the shape local id resolves to the shape row')
    assert.equal(store.rowOf(doc, redoneLineNode.localId), newLineRow.id, 'the connector local id resolves to the connector row')
    assert.equal(redoneLineNode.data.toNodeId, newShapeRow.id, 'the local connector ends at the new shape row')
    // Editing after the redo: dragging the new shape moves its row and the connector follows in
    // the connector row; no connector data lands on the shape row.
    posted.length = 0
    store.patchNode(1, redoneShapeNode.localId, { x: 300 }, true)
    await store.flushNow(1, true)
    const editedShape = rows.find((row) => row.id === newShapeRow.id)!
    const editedLine = rows.find((row) => row.id === newLineRow.id)!
    assert.equal(editedShape.x, 300, 'the dragged shape row moves')
    assert.equal(editedShape.type, 'shape', 'the shape row stays a shape')
    assert.equal(editedShape.data?.toNodeId, undefined, 'the shape row keeps no connector data')
    assert.equal(editedShape.data?.fromNodeId, undefined, 'the shape row keeps no connector data')
    assert.equal(editedLine.data.toNodeId, newShapeRow.id, 'the connector row still ends at the shape')
    assert.equal(editedLine.data.fromNodeId, 1, 'the connector row still starts at the original')
    assert.equal(editedLine.data.to?.x, 300, 'the connector end follows the moved shape left port')
    // A reload shows the original, the moved shape and the connector again.
    store.stopBoard(1)
    boardHistories.delete(1)
    setActivePinia(createPinia())
    const fresh = useBoardStore()
    await fresh.loadBoard(1)
    const loaded = [...fresh.docs.get(1)!.nodes.values()]
    assert.equal(loaded.filter((node) => node.type === 'shape').length, 2, 'two shapes after reload')
    assert.equal(loaded.filter((node) => node.type === 'connector').length, 1, 'the connector is present after reload')
    const loadedLine = loaded.find((node) => node.type === 'connector')!
    assert.equal(loadedLine.data.toNodeId, newShapeRow.id, 'the reloaded connector still ends at the moved shape')
    assert.equal(loadedLine.data.fromNodeId, 1, 'the reloaded connector still starts at the original')
    fresh.stopBoard(1)
  } finally {
    restore()
  }
}

// F-39/AC-39 (split): double-clicking a connector and choosing a shape splits it into two
// connectors around the new shape in one batch; one undo restores the original connector
// and removes the shape and the second connector.
{
  const line = {
    id: 3, type: 'connector', subtype: 'connector', x: 220, y: 140, width: 480, height: 0, rotation: 0, zIndex: 3,
    text: '', parentId: null, style: { lineShape: 'polyline', startCap: 'none', endCap: 'filledArrow', stroke: '#333333' },
    data: {
      from: { x: 220, y: 140 }, to: { x: 700, y: 140 }, fromNodeId: 1, toNodeId: 2,
      fromPort: 'right', toPort: 'left', fromPortDir: { x: 1, y: 0 }, toPortDir: { x: -1, y: 0 },
      fromAnchor: { u: 1, v: 0.5 }, toAnchor: { u: 0, v: 0.5 },
    },
  }
  const env = await e3bStore([
    shapeRow(1, 'roundRect', 100, 100, 120, 80, 1),
    shapeRow(2, 'rect', 700, 100, 120, 80, 2),
    line,
  ])
  const { store, rows, posted, restore } = env
  try {
    const doc = store.docs.get(1)!
    const connector = doc.nodes.get('srv3')!
    const plan = planSplitConnector({ connector, shapeId: 'rect', at: { x: 400, y: 140 }, zIndex: 8 })!
    posted.length = 0
    store.enqueueOps(1, plan.ops)
    await store.flushNow(1, true)
    assert.equal(posted.length, 1, 'the split is one batch')
    assert.deepEqual(posted[0].ops.map((op) => op.type), ['insert', 'insert', 'updateData'], 'shape, second connector, original update')
    const firstRow = rows.find((row) => row.id === 3)!
    const newShape = rows.find((row) => row.type === 'shape' && row.id !== 1 && row.id !== 2)!
    const secondRow = rows.find((row) => row.type === 'connector' && row.id !== 3)!
    assert.ok(newShape && secondRow, 'the new shape and the second connector are stored')
    assert.deepEqual([newShape.x, newShape.y, newShape.width, newShape.height], [340, 100, 120, 80], 'the new shape sits at the double-click point')
    assert.equal(firstRow.data.toNodeId, newShape.id, 'original connector now ends at the new shape')
    assert.equal(firstRow.data.toPort, 'left', 'original connector uses the new shape left port')
    assert.deepEqual(firstRow.data.to, { x: 340, y: 140 }, 'original connector ends on the left port')
    assert.equal(firstRow.data.fromNodeId, 1, 'the original start object is unchanged')
    assert.deepEqual(firstRow.data.from, { x: 220, y: 140 }, 'the original start point is unchanged')
    assert.equal(secondRow.data.fromNodeId, newShape.id, 'second connector starts at the new shape')
    assert.equal(secondRow.data.toNodeId, 2, 'second connector keeps the original end object')
    assert.deepEqual([secondRow.data.fromPort, secondRow.data.toPort], ['right', 'left'], 'second connector ports')
    assert.deepEqual(secondRow.data.from, { x: 460, y: 140 }, 'second connector starts on the new shape right port')
    assert.deepEqual(secondRow.data.to, { x: 700, y: 140 }, 'second connector keeps the original end point')
    assert.equal(secondRow.style.lineShape, 'polyline', 'second connector keeps the route')
    assert.equal(secondRow.style.endCap, 'filledArrow', 'second connector keeps the end arrow')
    assert.equal(secondRow.style.startCap, 'none', 'no cap at the new shape')
    assert.equal(secondRow.style.stroke, '#333333', 'second connector keeps the colour')
    // One undo restores the original connector and removes both new rows.
    posted.length = 0
    await store.undo(1)
    assert.equal(posted.length, 1, 'one undo sends one batch')
    const restored = rows.find((row) => row.id === 3)!
    assert.equal(restored.recover_nonce ?? null, null, 'the original connector stays')
    assert.equal(restored.data.toNodeId, 2, 'the original end object is restored')
    assert.equal(restored.data.toPort, 'left', 'the original end port is restored')
    assert.deepEqual(restored.data.to, { x: 700, y: 140 }, 'the original end point is restored')
    assert.ok(rows.find((row) => row.id === newShape.id)?.recover_nonce, 'the new shape is undone')
    assert.ok(rows.find((row) => row.id === secondRow.id)?.recover_nonce, 'the second connector is undone')
    assert.equal(doc.nodes.get('srv3')?.data?.toNodeId, 2, 'the local original connector is restored')
    assert.deepEqual(connectorEnds(doc.nodes.get('srv3')!).to, { x: 700, y: 140 }, 'the local original end point is restored')
    assert.equal(doc.nodes.size, 3, 'only the original three objects remain on the canvas')
    assert.equal(doc.pending.length, 0, 'nothing stays pending after undo')
    store.stopBoard(1)
  } finally {
    restore()
  }
}

// F-39 (drag to blank): choosing a shape at a free connector end inserts the shape and links
// the end in one step; one undo removes the shape and frees the end again.
{
  const line = {
    id: 2, type: 'connector', subtype: 'connector', x: 220, y: 140, width: 480, height: 160, rotation: 0, zIndex: 2,
    text: '', parentId: null, style: { lineShape: 'polyline', startCap: 'none', endCap: 'filledArrow', stroke: '#5f6b7a' },
    data: {
      from: { x: 220, y: 140 }, to: { x: 700, y: 300 }, fromNodeId: 1, toNodeId: null,
      fromPort: 'right', fromPortDir: { x: 1, y: 0 }, fromAnchor: { u: 1, v: 0.5 },
      toPort: null, toPortDir: null, toAnchor: null,
    },
  }
  const env = await e3bStore([shapeRow(1, 'roundRect', 100, 100, 120, 80, 1), line])
  const { store, rows, posted, restore } = env
  try {
    const doc = store.docs.get(1)!
    const connector = doc.nodes.get('srv2')!
    const plan = planInsertShapeAtEnd({ connector, shapeId: 'cylinder', at: { x: 700, y: 300 }, zIndex: 6 })!
    posted.length = 0
    store.enqueueOps(1, plan.ops)
    await store.flushNow(1, true)
    assert.equal(posted.length, 1, 'insert shape + link is one batch')
    const shape = rows.find((row) => row.subtype === 'cylinder')!
    const link = rows.find((row) => row.id === 2)!
    assert.ok(shape, 'the cylinder is stored')
    assert.deepEqual([shape.x, shape.y, shape.width, shape.height], [640, 260, 120, 80], 'default 120x80 centred on the drop point')
    assert.equal(link.data.toNodeId, shape.id, 'the connector end is attached to the new shape')
    assert.equal(link.data.toPort, 'left', 'attached at the nearest port (left, facing the start)')
    assert.deepEqual(link.data.to, { x: 640, y: 300 }, 'the connector end is on the new shape port')
    // One undo: the shape leaves and the connector end is free again.
    posted.length = 0
    await store.undo(1)
    assert.ok(rows.find((row) => row.id === shape.id)?.recover_nonce, 'the new shape is undone')
    const restored = rows.find((row) => row.id === 2)!
    assert.equal(restored.data.toNodeId, null, 'the connector end is free again')
    assert.deepEqual(restored.data.to, { x: 700, y: 300 }, 'the free end returns to the drop point')
    assert.equal(doc.nodes.size, 2, 'the canvas keeps the original shape and the free connector')
    assert.equal(doc.pending.length, 0, 'nothing stays pending after undo')
    store.stopBoard(1)
  } finally {
    restore()
  }
}


// E4a: a flip stores data.scaleX = -1. A negative number in updateData is data, not a
// client id, so the wire must keep -1 (it used to rewrite it to a row id / wait forever).
{
  const wire = toWireOps([updateDataOp('n1', { scaleX: -1 }, { scaleX: 1 })], () => 1, undefined, undefined, () => 7)
  assert.deepEqual(wire[0].payload.data, { scaleX: -1 }, 'negative scaleX stays -1 on the wire')
  const ends = toWireOps([updateDataOp('c1', { fromNodeId: -3 }, { fromNodeId: null })], () => 2, undefined, undefined, (id) => (id === -3 ? 9 : null))
  assert.deepEqual(ends[0].payload.data, { fromNodeId: 9 }, 'connector end ids are still resolved from client ids')
}


// ---------------------------------------------------------------------------------------
// E4b1: 更改图形 (updateSubtype) and the empty-text draft (PRD F-23 / F-45).
// ---------------------------------------------------------------------------------------
{
  const wire = toWireOps([updateSubtypeOp('s1', 'ellipse', 'rect')], () => 5)
  assert.equal(wire.length, 1)
  assert.equal(wire[0].type, 'updateSubtype', 'the subtype change is its own wire op')
  assert.equal(wire[0].nodeId, 5, 'it names the object row')
  assert.deepEqual(wire[0].payload, { subtype: 'ellipse' })
  const pending = toWireOps([updateSubtypeOp('s1', 'ellipse', 'rect')], () => null)
  assert.equal(pending.length, 0, 'an object without a row waits for its insert')
}

{
  const env = await e3bStore([shapeRow(1, 'rect', 100, 100, 120, 80, 1)])
  const { store, rows, posted, restore } = env
  try {
    const doc = store.docs.get(1)!
    const shape = doc.nodes.get('srv1')!
    posted.length = 0
    store.enqueueOp(1, updateSubtypeOp(shape.localId, 'diamond', 'rect'))
    assert.equal(store.nodeById(1, shape.localId)?.subtype, 'diamond', 'the shape changes subtype locally at once')
    await store.flushNow(1, true)
    assert.equal(posted[0].ops[0].type, 'updateSubtype', 'the change is sent as updateSubtype')
    assert.deepEqual((posted[0].ops[0] as unknown as { payload: unknown }).payload, { subtype: 'diamond' })
    posted.length = 0
    await store.undo(1)
    assert.equal(store.nodeById(1, shape.localId)?.subtype, 'rect', 'one undo restores the old subtype')
    assert.deepEqual((posted[0].ops[0] as unknown as { payload: unknown }).payload, { subtype: 'rect' })
    assert.ok(rows.find((row) => row.id === 1), 'the shape row stays')
    store.stopBoard(1)
  } finally {
    restore()
  }
}

{
  const env = await e3bStore([])
  const { store, rows, posted, restore } = env
  try {
    const draft = createTextNode(120, 120, 1)
    posted.length = 0
    store.addDraftNode(1, draft)
    assert.ok(store.isDraftNode(1, draft.localId), 'the new empty text box is a draft')
    assert.ok(store.nodeById(1, draft.localId), 'the draft is drawn on the canvas')
    store.setDraftText(1, draft.localId, '临时')
    assert.equal(store.nodeById(1, draft.localId)?.text, '临时', 'typing stays on the canvas')
    store.setNodeStyle(1, draft.localId, { bold: true })
    assert.equal(store.nodeById(1, draft.localId)?.style.bold, true, 'a style on a draft stays local')
    store.discardDraftNode(1, draft.localId)
    assert.equal(store.nodeById(1, draft.localId), undefined, 'an empty draft is dropped from the canvas')
    assert.equal(posted.length, 0, 'dropping the draft sends no op, so no row is ever stored')
    assert.equal(rows.length, 0, 'the server has no text row')

    const real = createTextNode(200, 200, 2)
    store.addDraftNode(1, real)
    store.setDraftText(1, real.localId, '你好')
    store.setNodeStyle(1, real.localId, { italic: true, textBackground: '#FEF1CE' })
    store.commitDraftNode(1, real.localId)
    assert.equal(store.isDraftNode(1, real.localId), false, 'the draft becomes a real object')
    assert.equal(store.nodeById(1, real.localId)?.text, '你好')
    assert.equal(store.nodeById(1, real.localId)?.style.italic, true)
    await store.flushNow(1, true)
    assert.equal(posted.length, 1, 'committing the draft sends one batch')
    assert.equal(posted[0].ops[0].type, 'insert', 'the commit is one insert')
    assert.equal(posted[0].ops.length, 1, 'the insert carries the text and style of the draft')
    const stored = rows.find((row) => row.type === 'text')
    assert.ok(stored, 'the typed text is stored')
    assert.equal(stored!.text, '你好')
    assert.equal(stored!.style.italic, true)
    assert.equal(stored!.style.textBackground, '#FEF1CE')
    store.stopBoard(1)
  } finally {
    restore()
  }
}
console.log('E4b1 updateSubtype + draft text tests: passed')
