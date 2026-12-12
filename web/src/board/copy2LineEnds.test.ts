/**
 * AC-29 copy root cause: a line drawn with the connector tool sends its insert without the
 * objects its ends were drawn from (`fromNodeId` / `toNodeId` are null on the wire and in the
 * stored row), so Ctrl+G cannot take it into the group, and a copy of the group has no ends to
 * point at its members. The insert carries both ends as client ids of its own step (the
 * objects may still be waiting for their rows), and the row keeps them.
 *
 * Driven for real through the store (`insertLine` / `enqueueOps` -> `flush` -> `toWireOps`)
 * with a stub that registers the client ids of one batch before it reads them, as
 * `BoardCollabService` does.
 */
import assert from 'node:assert/strict'

import { createPinia, setActivePinia } from 'pinia'
import { boardHistories, useBoardStore } from '../stores/board'
import { createConnectorNode } from './boardModel'
import type { WireOp } from './boardOps'

type Wire = WireOp & { type: string; payload: Record<string, unknown>; nodeId?: number }

const ROWS: Record<string, unknown>[] = [
  { id: 1, type: 'shape', subtype: 'roundRect', x: 300, y: 300, width: 160, height: 100, zIndex: 1, parentId: null, style: { fill: '#dbeafe' }, data: {} },
  { id: 2, type: 'shape', subtype: 'roundRect', x: 700, y: 300, width: 160, height: 100, zIndex: 2, parentId: null, style: { fill: '#dbeafe' }, data: {} },
]

async function throughStore() {
  const posted: { baseSeq: number; ops: Wire[] }[] = []
  const rows = ROWS.map((row) => ({ ...row }))
  let nextRow = 50
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { baseSeq: number; ops: Wire[] }
      posted.push(body)
      // The rows of every insert first (`BoardCollabService.rowOf` reads the whole batch),
      // then the links and the answers that name a client id. A line's ends are resolved the
      // same way before its row is written (`insertNode` + `resolveData`).
      const created = new Map<number, number>()
      for (const op of body.ops) {
        if (op.type !== 'insert') continue
        nextRow += 1
        created.set(Number(op.payload.clientNodeId), nextRow)
      }
      const resolve = (id: unknown) => {
        const row = created.get(Number(id))
        if (row != null) return row
        if (typeof id === 'number' && id < 0) throw new Error(`连线端点对象不存在 ${id}`)
        return id
      }
      for (const op of body.ops) {
        if (op.type !== 'insert') continue
        const node = structuredClone(op.payload.node) as Record<string, unknown>
        const data = node.data as Record<string, unknown> | undefined
        if (data) for (const key of ['fromNodeId', 'toNodeId']) if (data[key] != null) data[key] = resolve(data[key])
        rows.push({ ...node, id: created.get(Number(op.payload.clientNodeId)) })
      }
      const applied = body.ops.map((op) => {
        if (op.type === 'insert') {
          const id = created.get(Number(op.payload.clientNodeId))
          return { ...op, payload: { node: { ...(op.payload.node as Record<string, unknown>), id }, clientNodeId: op.payload.clientNodeId } }
        }
        if (op.type === 'group') {
          const parent = resolve(op.payload.parentId)
          for (const member of (op.payload.memberIds as number[]) ?? []) {
            const stored = rows.find((item) => item.id === resolve(member))
            if (stored) stored.parentId = parent
          }
          return { ...op, payload: { ...op.payload, parentId: parent, memberIds: ((op.payload.memberIds as number[]) ?? []).map(resolve) } }
        }
        return { ...op, nodeId: resolve(op.nodeId) }
      })
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: applied }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: 5, nodes: rows }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  boardHistories.delete(1)
  setActivePinia(createPinia())
  const store = useBoardStore()
  await store.loadBoard(1)
  return {
    store,
    rows,
    posted,
    restore: () => { globalThis.fetch = originalFetch },
  }
}

const { store, rows, posted, restore } = await throughStore()
try {
  const a = store.docs.get(1)!.nodes.get('srv1')!
  const b = store.docs.get(1)!.nodes.get('srv2')!
  // What the canvas hands the editor: a line drawn from A's right edge to B's left edge.
  const line = createConnectorNode({ x: 460, y: 350 }, { x: 700, y: 350 }, 3)
  posted.length = 0
  store.insertLine(1, line, { from: a.localId, to: b.localId })
  await store.flushNow(1, true)
  const inserts = posted.flatMap((body) => body.ops).filter((op) => op.type === 'insert')
  const lineInsert = inserts.find((op) => (op.payload.node as { type?: string }).type === 'connector')!
  const data = (lineInsert.payload.node as { data: Record<string, unknown> }).data
  console.log('copy2 line insert ends', JSON.stringify([lineInsert.payload.clientNodeId, data.fromNodeId, data.toNodeId, data.from, data.to]))
  assert.equal(data.fromNodeId, 1, 'the insert names the row of A at its start')
  assert.equal(data.toNodeId, 2, 'the insert names the row of B at its end')
  const stored = rows.find((row) => row.type === 'connector') as { id: number; data: Record<string, unknown>; parentId: number | null }
  assert.ok(stored, 'the line has a row')
  assert.deepEqual([stored.data.fromNodeId, stored.data.toNodeId], [1, 2], 'the stored line keeps both ends')
  assert.deepEqual(stored.data.from, { x: 460, y: 350 }, 'the start is where the canvas drew it')
  // Ctrl+G takes the line into the group: a line whose row names both ends is a member.
  posted.length = 0
  const groupId = store.groupNodes(1, [a.localId, b.localId])
  await store.flushNow(1, true)
  const groups = posted.flatMap((body) => body.ops).filter((op) => op.type === 'group')
  assert.equal(groups.length, 1, 'one group op')
  assert.equal((groups[0].payload.memberIds as number[]).length, 3, 'A, B and the line are in the group')
  const groupRow = rows.find((row) => row.type === 'group') as { id: number }
  assert.equal(stored.parentId, groupRow.id, 'the stored line belongs to the group')
  assert.deepEqual([stored.data.fromNodeId, stored.data.toNodeId], [1, 2], 'the group keeps the line ends')
  assert.ok(groupId, 'the canvas has the group')
  // One undo of the whole insert (line + its ends in one step, not a create and a link).
  store.stopBoard(1)
} finally {
  restore()
}

console.log('copy2 line ends tests: passed')
