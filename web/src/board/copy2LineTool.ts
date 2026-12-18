/**
 * AC-29, offline: the editor inserts a drawn line through the store's `insertLine`. The
 * line and its two ends travel as one step (its insert, then one `updateData` per end), and
 * the ends name the objects the line was drawn on, so the served row keeps both ends as A's
 * and B's rows.
 *
 * The old editor path (`addNode` + two `attachConnector`) is retired (BoardEditor's
 * `onCreateConnector` uses `insertLine`; `attachConnector` is left for dragging an end,
 * AC-17). It is kept below only as the AC-29 root-cause evidence: `addNode` flushes a step
 * of its own, so the line's insert goes out with `fromNodeId = null, toNodeId = null` and
 * the links that follow never name it. The old red log is
 * `artifacts/copy2-endpoints/logs/copy2LineTool-offline.log`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { createPinia, setActivePinia } from 'pinia'
import { boardHistories, useBoardStore } from '../stores/board'
import { createConnectorNode, type Point } from './boardModel'
import { connectorCreatedState, withDrawnEnds } from './boardLineCreate'
import type { WireOp } from './boardOps'

type Wire = WireOp & { type: string; payload: Record<string, unknown>; nodeId?: number }

const ROWS: Record<string, unknown>[] = [
  { id: 1, type: 'shape', subtype: 'roundRect', x: 300, y: 300, width: 160, height: 100, zIndex: 1, parentId: null, style: { fill: '#dbeafe' }, data: {} },
  { id: 2, type: 'shape', subtype: 'roundRect', x: 700, y: 300, width: 160, height: 100, zIndex: 2, parentId: null, style: { fill: '#dbeafe' }, data: {} },
]

/** An insert the stub registered, with the row it gave it. */
type Created = { id: number; clientId: number; node: Record<string, unknown> }

async function throughStore() {
  const rows = ROWS.map((row) => ({ ...row }))
  const posted: { ops: Wire[] }[] = []
  // Filled when the test wants each insert of the batch: the rows go out in order.
  const note: { created: Created[] | null } = { created: null }
  let nextRow = 60
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { baseSeq: number; ops: Wire[] }
      posted.push(body)
      const created = new Map<number, number>()
      for (const op of body.ops) {
        if (op.type !== 'insert') continue
        nextRow += 1
        created.set(Number(op.payload.clientNodeId), nextRow)
        note.created?.push({ id: nextRow, clientId: Number(op.payload.clientNodeId), node: structuredClone(op.payload.node as Record<string, unknown>) })
      }
      const named = (value: unknown) => created.get(Number(value)) ?? value
      for (const op of body.ops) {
        if (op.type !== 'insert') continue
        const node = structuredClone(op.payload.node) as Record<string, unknown>
        const data = { ...((node.data as Record<string, unknown> | undefined) ?? {}) }
        for (const key of ['fromNodeId', 'toNodeId']) if (data[key] != null) data[key] = named(data[key])
        rows.push({ ...node, id: created.get(Number(op.payload.clientNodeId)), data })
      }
      for (const op of body.ops) {
        if (op.type !== 'updateData') continue
        const row = rows.find((item) => Number(item.id) === Number(op.nodeId))
        if (row) row.data = { ...(row.data as Record<string, unknown>), ...(op.payload.data as Record<string, unknown>) }
      }
      const applied = body.ops.map((op) => {
        if (op.type !== 'insert') return op
        const id = created.get(Number(op.payload.clientNodeId))
        return { ...op, payload: { ...op.payload, node: { ...(op.payload.node as Record<string, unknown>), id }, clientNodeId: op.payload.clientNodeId } }
      })
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: applied }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: 5, nodes: rows }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  boardHistories.delete(1)
  setActivePinia(createPinia())
  const store = useBoardStore()
  await store.loadBoard(1)
  return { store, rows, posted, note, restore: () => { globalThis.fetch = originalFetch } }
}

const drawn = (from: Point, to: Point, ends: { from: string | null; to: string | null }) =>
  withDrawnEnds(createConnectorNode(from, to, 3), { from, to, fromLocalId: ends.from, toLocalId: ends.to }, [])

// The former editor path: A and B have their rows, the line goes in through `addNode`, and
// the two links come after it. The line's insert leaves in a batch of its own (each create
// is a step), so it names no ends. The links then wait for the line's row and are sent once
// that row is known, so the stored row still ends on A and B.
const retired = await throughStore()
try {
  const a = retired.store.docs.get(1)!.nodes.get('srv1')!
  const b = retired.store.docs.get(1)!.nodes.get('srv2')!
  const line = drawn({ x: 460, y: 350 }, { x: 700, y: 350 }, { from: a.localId, to: b.localId })
  assert.equal(line.data.fromNodeId, null, 'the canvas line starts with no ends (the store names them)')
  retired.posted.length = 0
  retired.store.addNode(1, line)
  retired.store.attachConnector(1, line.localId, 'from', a.localId)
  retired.store.attachConnector(1, line.localId, 'to', b.localId)
  await retired.store.flushNow(1, true)
  const ops = retired.posted.flatMap((body) => body.ops)
  const lineInsert = ops.find((op) => op.type === 'insert' && (op.payload.node as { type?: string }).type === 'connector')!
  const wireData = (lineInsert.payload.node as { data: Record<string, unknown> }).data
  assert.deepEqual([wireData.fromNodeId, wireData.toNodeId], [null, null], 'the separate create insert names no ends')
  assert.equal(ops.filter((op) => op.type === 'updateData').length, 2, 'the links are sent after the line row is known')
  const stored = retired.rows.find((row) => row.type === 'connector') as { data: Record<string, unknown> } | undefined
  assert.ok(stored, 'the line has a row')
  assert.deepEqual([stored!.data.fromNodeId, stored!.data.toNodeId], [1, 2], 'the stored line still ends on A and B')
  retired.store.stopBoard(1)
} finally {
  retired.restore()
}

// The editor path: `insertLine` writes both ends in the line's own step (its insert and one
// `updateData` per end), so the served row keeps A's and B's rows. This is the assertion that
// guards the product behaviour.
const editor = await throughStore()
editor.note.created = []
const inserted: Created[] = editor.note.created
try {
  // A and B are older objects of the canvas: the line is drawn after their rows are in.
  const from = editor.store.docs.get(1)!.nodes.get('srv1')!
  const to = editor.store.docs.get(1)!.nodes.get('srv2')!
  editor.posted.length = 0
  const payload = { from: { x: 460, y: 350 }, to: { x: 700, y: 350 }, fromLocalId: from.localId, toLocalId: to.localId }
  const line = withDrawnEnds(createConnectorNode(payload.from, payload.to, 3), payload, [from, to])
  editor.store.insertLine(1, line, { from: from.localId, to: to.localId })
  await editor.store.flushNow(1, true)
  assert.equal(inserted.length, 1, 'only the line is inserted')
  const [lineRow] = inserted
  const wireData = (lineRow.node as { data: Record<string, unknown> }).data
  // The store writes the ends into the line before it is sent, so its insert already names
  // A and B by row; whether they go on the insert or on the links, the step names them.
  assert.deepEqual([wireData.fromNodeId, wireData.toNodeId], [1, 2], 'the insert names A and B')
  const lineId = Number((lineRow.node as { id: number }).id)
  const ops = editor.posted.flatMap((body) => body.ops)
  const links = ops.filter((op) => op.type === 'updateData' && op.nodeId === lineId)
  assert.equal(links.length, 2, 'the step writes both ends')
  const ends = Object.assign({}, ...links.map((op) => op.payload.data as Record<string, unknown>)) as Record<string, unknown>
  // `linkConnector` names the row of an object it read from the rows (AC-29): A and B.
  assert.equal(ends.fromNodeId, 1, 'the start names A')
  assert.equal(ends.toNodeId, 2, 'the end names B')
  const onEdge = (point: unknown, node: typeof from) => {
    const p = point as { x: number; y: number }
    return (Math.abs(p.x - node.x) < 0.01 || Math.abs(p.x - (node.x + node.width)) < 0.01)
      && p.y >= node.y - 0.01 && p.y <= node.y + node.height + 0.01
  }
  assert.ok(onEdge(ends.from, from), 'the start is on an edge of A')
  assert.ok(onEdge(ends.to, to), 'the end is on an edge of B')
  const stored = editor.rows.find((row) => row.id === lineRow.id) as { data: Record<string, unknown> } | undefined
  assert.ok(stored, 'the line has a row')
  assert.deepEqual([stored!.data.fromNodeId, stored!.data.toNodeId], [1, 2], 'the served line ends on A and B')
  // One step: the line and its two ends undo together, nothing else is in the step.
  const undo = editor.store.docs.get(1)!.history.undo.at(-1)!
  assert.deepEqual(undo.forward.map((op) => op.type), ['insert', 'updateData', 'updateData'], 'the line and its ends share one step')
  editor.store.stopBoard(1)
} finally {
  editor.restore()
}

// F-32 after a drawn connection line: the editor returns to the select tool, the new line
// stays selected, and a release on empty canvas still opens the insert-shape panel (F-39).
{
  const attached = connectorCreatedState('line-1', 'srv2')
  assert.equal(attached.tool, 'select', 'an attached line returns the tool to select')
  assert.deepEqual(attached.selection, ['line-1'], 'the new line is the selection')
  assert.equal(attached.openInsertShape, false, 'an attached line opens no insert-shape panel')
  for (const tool of ['connector', 'connectorPolyline', 'connectorCurve']) {
    // The route does not matter: every connection-line tool ends the same way.
    const free = connectorCreatedState(`line-${tool}`, null)
    assert.equal(free.tool, 'select', `${tool}: a free-ended line also returns to select`)
    assert.deepEqual(free.selection, [`line-${tool}`], `${tool}: the line stays selected`)
    assert.equal(free.openInsertShape, true, `${tool}: a release on empty canvas still opens the insert-shape panel`)
  }
}

// The editor wires that state after the insert (source guard: the Node tests cannot mount
// the `.vue` component). `onCreate` already resets the straight line; the brush must not.
{
  const source = readFileSync(new URL('./BoardEditor.vue', import.meta.url), 'utf8')
  const connectorStart = source.indexOf('function onCreateConnector(')
  const connectorEnd = source.indexOf('\nfunction onAttachConnector(', connectorStart)
  assert.ok(connectorStart >= 0 && connectorEnd > connectorStart, 'BoardEditor has onCreateConnector')
  const connectorBody = source.slice(connectorStart, connectorEnd)
  assert.ok(connectorBody.includes('connectorCreatedState('), 'onCreateConnector plans the post-create state')
  assert.ok(connectorBody.indexOf('setTool(post.tool)') > connectorBody.indexOf('bs.insertLine('), 'the tool returns to select after the single insertLine step')
  assert.ok(connectorBody.indexOf('openInsertShape(') > connectorBody.indexOf('setTool(post.tool)'), 'the insert-shape panel opens after the tool reset is applied')

  const createStart = source.indexOf('function onCreate(')
  const createBody = source.slice(createStart, connectorStart)
  const shapeBranch = createBody.slice(createBody.indexOf('SHAPE_DEFAULTS'))
  assert.ok(shapeBranch.includes("tool.value = 'select'"), 'a drawn straight line (shape branch) returns to select')
  assert.ok(!/tool\.value = 'select'[\s\S]*brush/.test(createBody), 'the brush is not reset by onCreate')

  const freehandStart = source.indexOf('function onCreateFreehand(')
  const freehandEnd = source.indexOf('\n}', freehandStart)
  const freehandBody = source.slice(freehandStart, freehandEnd)
  assert.ok(!/setTool\(|tool\.value/.test(freehandBody), 'the brush keeps drawing after a stroke (F-58)')
}

console.log('copy2 line tool tests: passed')
