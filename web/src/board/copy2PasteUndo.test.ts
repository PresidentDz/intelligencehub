/**
 * AC-29: a paste of A, B and their line is one undo step. Ctrl+V enqueues the paste's ops
 * directly (not through `endGesture`), so the step must be recorded by the ops themselves;
 * before, the store's undo list had 0 entries after a paste and one Ctrl+Z sent nothing.
 *
 * The store is real (`enqueueOps` -> `flush` -> `toWireOps`), the server is a stub with the
 * rows of `BoardCollabService`: an insert writes the next row (resolving the client ids of
 * the same batch in a line's ends), `group` sets the members' parent, a remove hides the rows
 * behind `recover_nonce`, `undoRemove` does the same and answers the nonce.
 */
import assert from 'node:assert/strict'

import { createPinia, setActivePinia } from 'pinia'
import { boardHistories, useBoardStore } from '../stores/board'
import { makeClipboard, pasteOps, planPaste } from './BoardCopyPaste'
import { createShapeNode } from './boardModel'
import type { WireOp } from './boardOps'

type Wire = WireOp & { type: string; payload: Record<string, unknown>; nodeId?: number }
type Row = { id: number; type: string; parentId: number | null; recover_nonce: string | null; data: Record<string, unknown>; x: number; y: number }

const ROWS: Row[] = [
  { id: 1, type: 'shape', parentId: 4, recover_nonce: null, data: {}, x: 300, y: 300 },
  { id: 2, type: 'shape', parentId: 4, recover_nonce: null, data: {}, x: 700, y: 300 },
  { id: 3, type: 'connector', parentId: 4, recover_nonce: null, x: 380, y: 350, data: { fromNodeId: 1, toNodeId: 2, from: { x: 460, y: 350 }, to: { x: 700, y: 350 } } },
  { id: 4, type: 'group', parentId: null, recover_nonce: null, data: {}, x: 300, y: 300 },
]

async function throughStore() {
  const rows: Row[] = structuredClone(ROWS)
  const posted: { status: number; ops: Wire[] }[] = []
  let seq = 10
  let nonces = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { baseSeq: number; ops: Wire[] }
      posted.push({ status: 200, ops: body.ops })
      const created = new Map<number, number>()
      for (const op of body.ops) {
        if (op.type !== 'insert') continue
        seq += 1
        created.set(Number(op.payload.clientNodeId), seq)
      }
      const named = (value: unknown) => {
        const id = Number(value)
        if (id < 0 && created.has(id)) return created.get(id)!
        return id
      }
      const answers = body.ops.map((op) => {
        const payload = op.payload
        if (op.type === 'insert') {
          const node = structuredClone(payload.node) as Record<string, unknown>
          const data = (node.data as Record<string, unknown> | undefined) ?? {}
          for (const key of ['fromNodeId', 'toNodeId']) if (data[key] != null) data[key] = named(data[key])
          const id = created.get(Number(payload.clientNodeId))!
          node.id = id
          rows.push({ id, type: String(node.type), parentId: node.parentId == null ? null : named(node.parentId), recover_nonce: null, data, x: Number(node.x), y: Number(node.y) })
          return { ...op, nodeId: id, payload: { ...payload, node } }
        }
        if (op.type === 'group') {
          const parent = named(payload.parentId)
          const members = ((payload.memberIds as unknown[]) ?? []).map(named)
          for (const member of members) {
            const row = rows.find((item) => item.id === member)
            if (row) row.parentId = parent
          }
          return { ...op, payload: { ...payload, parentId: parent, memberIds: members } }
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
      seq += body.ops.length
      void seq
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: answers }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    const visible = rows.filter((row) => row.recover_nonce == null).map(({ recover_nonce: _nonce, ...row }) => ({ ...row, subtype: row.type === 'shape' ? 'rect' : row.type, width: 160, height: 100, rotation: 0, zIndex: row.id, text: '', style: {} }))
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: seq, nodes: visible }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  boardHistories.delete(1)
  setActivePinia(createPinia())
  const store = useBoardStore()
  await store.loadBoard(1)
  return { store, rows, posted, restore: () => { globalThis.fetch = originalFetch } }
}

const { store, rows, posted, restore } = await throughStore()
try {
  const nodes = [...store.docs.get(1)!.nodes.values()]
  const snapshot = makeClipboard(1, nodes, nodes.map((node) => node.localId))
  assert.ok(snapshot, 'the copy holds the group, its members and the line')
  const plan = planPaste(snapshot!)
  const ops = pasteOps(plan)
  assert.equal(ops.filter((op) => op.type === 'insert').length, 4, 'the paste inserts the group, two members and the line')
  posted.length = 0
  // What Ctrl+V does: the paste's ops go into the queue and are sent as one batch.
  store.enqueueOps(1, ops)
  await store.flushNow(1, true)
  assert.equal(posted.length, 1, 'the paste is one batch')
  const copyRows = rows.filter((row) => !ROWS.some((old) => old.id === row.id))
  const copyGroup = copyRows.find((row) => row.type === 'group')!
  const copyMembers = copyRows.filter((row) => row.type === 'shape')
  const copyLine = copyRows.find((row) => row.type === 'connector')!
  assert.ok(copyGroup && copyMembers.length === 2 && copyLine, 'the copy has its group, two members and a line')
  assert.ok(copyMembers.every((row) => row.parentId === copyGroup.id), 'the copied members belong to the copied group')
  assert.equal(copyLine.parentId, copyGroup.id, 'the copied line belongs to the copied group')
  assert.deepEqual([copyLine.data.fromNodeId, copyLine.data.toNodeId].sort(), copyMembers.map((row) => row.id).sort(), 'the copied line ends on the copied members')
  store.refreshHistory(1)
  const undo = store.historyView.undo
  console.log('copy2 paste history', JSON.stringify({ undo, redo: store.historyView.redo, copyRows: copyRows.map((row) => [row.id, row.type, row.parentId]) }))
  assert.ok(undo >= 1, 'the paste is recorded as an undo step (before a paste left the history empty)')
  // One Ctrl+Z: the copy group, its members and its line leave, in one batch.
  posted.length = 0
  await store.undo(1)
  const undoOps = posted.flatMap((body) => body.ops)
  console.log('copy2 paste undo wire', JSON.stringify(undoOps.map((op) => [op.type, (op.payload.rows ?? op.payload.nodeIds) ?? null])))
  assert.equal(posted.length, 1, 'one Ctrl+Z sends one batch')
  assert.ok(undoOps.some((op) => op.type === 'undoRemove' || op.type === 'remove'), 'the undo removes the copy rows')
  const hidden = new Set(undoOps.flatMap((op) => ((op.type === 'remove' || op.type === 'undoRemove') ? ((op.payload.rows ?? op.payload.nodeIds) as number[]) : [])))
  for (const row of copyRows) assert.ok(hidden.has(row.id), `the copy row ${row.id} is undone`)
  for (const row of ROWS) assert.ok(!hidden.has(row.id), `the original row ${row.id} stays`)
  assert.ok(ROWS.every((old) => rows.find((row) => row.id === old.id)?.recover_nonce == null), 'the original rows are not hidden')
  const live = rows.filter((row) => row.recover_nonce == null)
  assert.equal(live.filter((row) => row.type === 'group').length, 1, 'only the original group is left')
  assert.equal(live.filter((row) => row.type === 'shape').length, 2, 'only the original members are left')
  assert.equal(live.filter((row) => row.type === 'connector').length, 1, 'only the original line is left')
  // BUG-AC05-01: the paste's inverse left two updateData ops of the removed copied line in
  // the queue; the undo went out but pending never emptied, so the redo and later edits were
  // blocked and the save status still said saved. After the undo nothing may be pending.
  assert.equal(store.docs.get(1)!.pending.length, 0, 'after the paste undo no op is left pending: ' + JSON.stringify(store.docs.get(1)!.pending.map((op) => [op.type, op.localId])))
  store.refreshHistory(1)
  assert.ok(store.historyView.redo >= 1, 'the undo puts the paste on the redo list')
  // Redo sends its batch and draws the copy again.
  posted.length = 0
  await store.redo(1)
  await store.flushNow(1, true)
  assert.ok(posted.length >= 1, 'Ctrl+Shift+Z after the undo sends a request')
  assert.equal(store.docs.get(1)!.pending.length, 0, 'the redo leaves nothing pending')
  const redone = rows.filter((row) => row.recover_nonce == null)
  assert.equal(redone.filter((row) => row.type === 'group').length, 2, 'the redo brings the copied group back')
  assert.equal(redone.filter((row) => row.type === 'shape').length, 4, 'the redo brings the copied members back')
  assert.equal(redone.filter((row) => row.type === 'connector').length, 2, 'the redo brings the copied line back')
  // A new edit after the undo/redo is sent and stored (it used to send nothing).
  posted.length = 0
  const fresh = createShapeNode('rect', 500, 500, 20)
  store.addNode(1, fresh)
  await store.flushNow(1, true)
  assert.ok(posted.some((body) => body.ops.some((op) => op.type === 'insert')), 'a new shape after the undo/redo is sent')
  assert.equal(store.docs.get(1)!.pending.length, 0, 'the new edit leaves nothing pending')
  assert.equal(rows.filter((row) => row.recover_nonce == null && row.type === 'shape').length, 5, 'the new shape is stored')
  store.stopBoard(1)
} finally {
  restore()
}

console.log('copy2 paste undo tests: passed')
