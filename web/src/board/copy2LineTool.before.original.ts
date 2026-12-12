/**
 * AC-29 root cause, offline: the editor inserts a drawn line through the store's line
 * insert. The old path (`addNode` + two `attachConnector`) sent the insert with no ends at
 * all. The same real wire shape is reproduced here against the store's `addNode`: the POST
 * carries `data.fromNodeId = null, toNodeId = null`, and the served row and the GET keep it.
 * The test is red until the store writes both ends on the line's own insert.
 */
import assert from 'node:assert/strict'

import { createPinia, setActivePinia } from 'pinia'
import { boardHistories, useBoardStore } from '../stores/board'
import { createConnectorNode, type BoardNode } from './boardModel'
import { withDrawnEnds } from './boardLineCreate'
import type { WireOp } from './boardOps'

type Wire = WireOp & { type: string; payload: Record<string, unknown>; nodeId?: number }

const ROWS: Record<string, unknown>[] = [
  { id: 1, type: 'shape', subtype: 'roundRect', x: 300, y: 300, width: 160, height: 100, zIndex: 1, parentId: null, style: { fill: '#dbeafe' }, data: {} },
  { id: 2, type: 'shape', subtype: 'roundRect', x: 700, y: 300, width: 160, height: 100, zIndex: 2, parentId: null, style: { fill: '#dbeafe' }, data: {} },
]

async function throughStore() {
  const rows = ROWS.map((row) => ({ ...row }))
  const posted: { ops: Wire[] }[] = []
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
      }
      const named = (value: unknown) => created.get(Number(value)) ?? value
      for (const op of body.ops) {
        if (op.type !== 'insert') continue
        const node = structuredClone(op.payload.node) as Record<string, unknown>
        const data = { ...((node.data as Record<string, unknown> | undefined) ?? {}) }
        for (const key of ['fromNodeId', 'toNodeId']) if (data[key] != null) data[key] = named(data[key])
        rows.push({ ...node, id: created.get(Number(op.payload.clientNodeId)), data })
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
  return { store, rows, posted, restore: () => { globalThis.fetch = originalFetch } }
}

const { store, rows, posted, restore } = await throughStore()
try {
  const a = store.docs.get(1)!.nodes.get('srv1')!
  const b = store.docs.get(1)!.nodes.get('srv2')!
  const objects: BoardNode[] = [a, b]
  // What the canvas hands the editor: a line drawn from A's right edge to B's left edge.
  const payload = { from: { x: 460, y: 350 }, to: { x: 700, y: 350 }, fromLocalId: a.localId, toLocalId: b.localId }
  const line = withDrawnEnds(createConnectorNode(payload.from, payload.to, 3), payload, objects)
  assert.equal(line.data.fromNodeId, null, 'the canvas line starts with no ends (the store names them)')
  posted.length = 0
  // The old editor path: the insert, then one link per end.
  store.addNode(1, line)
  store.attachConnector(1, line.localId, 'from', a.localId)
  store.attachConnector(1, line.localId, 'to', b.localId)
  await store.flushNow(1, true)
  const inserts = posted.flatMap((body) => body.ops).filter((op) => op.type === 'insert')
  const lineInsert = inserts.find((op) => (op.payload.node as { type?: string }).type === 'connector')!
  const wireData = (lineInsert.payload.node as { data: Record<string, unknown> }).data
  const stored = rows.find((row) => row.type === 'connector') as { data: Record<string, unknown> } | undefined
  console.log('copy2 line tool wire', JSON.stringify({ data: wireData, stored: stored?.data ?? null }))
  // The row keeps both ends (the same check the real browser makes on the row and the GET).
  assert.ok(stored, 'the line has a row')
  assert.deepEqual([stored!.data.fromNodeId, stored!.data.toNodeId], [1, 2], 'the stored line ends on A and B')
  store.stopBoard(1)
} finally {
  restore()
}

console.log('copy2 line tool tests: passed')
