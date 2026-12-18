/**
 * R6 / AC-29: the history of a paste must be the history of the document the editor shows.
 *
 * The browser (artifacts/copy2-endpoints §3a) pasted A, B and their line and the store
 * reported `undo: 0`; one Ctrl+Z sent nothing. The offline paste test enqueued the same ops
 * into a store without opening the editor and could undo them. The difference is the open:
 * `BoardEditor` writes `bs.enqueueOps(props.boardId, ...)`, and the store answered a
 * document that is not the one `historyDocument(props.boardId)` / the undo button reads.
 *
 * Two cases, one document each:
 *  - the editor's open (`openBoard` + `loadBoard`, then `undoCount` is read) followed by a
 *    paste: `historyDocument(activeBoardId).history.undo` has the paste's step and one undo
 *    sends it; the copy group, its members and its line leave, the original rows stay;
 *  - the same board closed and opened again in the page, then a paste: same assertions (the
 *    second editor reads the board again into a document of its own).
 *
 * The server is a stub with the row semantics of `BoardCollabService` (insert writes the
 * next row, `group` sets the members' parent, `remove` / `undoRemove` hide a row behind its
 * `recover_nonce`), like `copy2PasteUndo.test.ts`.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { createPinia, setActivePinia } from 'pinia'
import { boardHistories, useBoardStore } from '../stores/board'
import { createShapeNode, type BoardNode } from './boardModel'
import { makeClipboard, pasteOps, planPaste } from './BoardCopyPaste'
import type { WireOp } from './boardOps'

type Wire = WireOp & { type: string; payload: Record<string, unknown>; nodeId?: number }
type Row = { id: number; type: string; parentId: number | null; recover_nonce: string | null; data: Record<string, unknown>; x: number; y: number }
type Posted = { status: number; baseSeq: number; ops: Wire[] }

const BOARD = 1

/** The rows a page opened the editor before a paste finds: A, B and the line, in a group. */
function seedRows(): Row[] {
  return [
    { id: 1, type: 'shape', parentId: 4, recover_nonce: null, data: {}, x: 300, y: 300 },
    { id: 2, type: 'shape', parentId: 4, recover_nonce: null, data: {}, x: 700, y: 300 },
    { id: 3, type: 'connector', parentId: 4, recover_nonce: null, x: 380, y: 350, data: { fromNodeId: 1, toNodeId: 2, from: { x: 460, y: 350 }, to: { x: 700, y: 350 } } },
    { id: 4, type: 'group', parentId: null, recover_nonce: null, data: {}, x: 300, y: 300 },
  ]
}

function fakeServer() {
  const rows = seedRows()
  const posted: Posted[] = []
  let seq = 10
  let nonces = 0
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { baseSeq: number; ops: Wire[] }
      posted.push({ status: 200, baseSeq: body.baseSeq, ops: body.ops })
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
        if (op.type === 'tryRestore') {
          const row = rows.find((item) => item.id === named(payload.nodeId))
          if (row) row.recover_nonce = null
          return { ...op, payload: { ...payload, nodeId: named(payload.nodeId) } }
        }
        return op
      })
      seq += body.ops.length
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: answers }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    // A whole-board read is a revision too (`BoardCollabService` answers the `opSeq` after
    // it): the next open quotes it, and its first batch is not a stale 409 that reloads.
    seq += 1
    const visible = rows.filter((row) => row.recover_nonce == null).map(({ recover_nonce: _nonce, ...row }) => ({ ...row, subtype: row.type === 'shape' ? 'rect' : row.type, width: 160, height: 100, rotation: 0, zIndex: row.id, text: '', style: {} }))
    return new Response(JSON.stringify({ id: BOARD, title: '', opSeq: seq, nodes: visible }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return { rows, posted }
}

function freshStore() {
  boardHistories.delete(BOARD)
  setActivePinia(createPinia())
  return useBoardStore()
}

/** The opening `BoardEditor.vue` does: `openBoard`, `syncHistoryButtons`, `loadBoard`. */
async function openEditor(store: ReturnType<typeof useBoardStore>) {
  store.openBoard(BOARD)
  store.refreshHistory(BOARD)
  await store.loadBoard(BOARD)
}

function copiedGroup(_store: ReturnType<typeof useBoardStore>) {
  const probe = (globalThis as unknown as { __probe: { store: { objects: (id: number) => Map<string, BoardNode> } } }).__probe
  const nodes = probe.store.objects(BOARD)
  const group = [...nodes.values()].find((node) => node.type === 'group')
  assert.ok(group, 'the board has its group')
  const snapshot = makeClipboard(BOARD, [...nodes.values()] as BoardNode[], [group!.localId])
  assert.ok(snapshot, 'the copy holds the group, its members and the line')
  return { snapshot: snapshot!, group: group! }
}

function docUndo(store: ReturnType<typeof useBoardStore>): { undo: unknown[]; redo: unknown[] } {
  const active = store.activeBoardId
  assert.equal(active, BOARD, 'the editor board is the active board')
  // The document the map holds: what `BoardEditor` reads in its `__boardDbg` and what the
  // buttons / `undo` used to read (`historyDocument` answers it when it is the editor's).
  // Read without asking the store first, so the assertion stays valid before the fix.
  const doc = store.docs.get(active!)
  assert.ok(doc, 'the store has the editor document')
  const probe = (globalThis as unknown as { __probe: { historyOf: (doc: unknown) => unknown } }).__probe
  return probe.historyOf(doc) as { undo: unknown[]; redo: unknown[] }
}

async function pasteAndUndo(rows: Row[], posted: Posted[], label: string, beforeEdit: Set<number> = new Set()) {
  const { store } = current
  const { snapshot, group } = copiedGroup(store)
  const originalIds = new Set(rows.filter((row) => row.recover_nonce == null).map((row) => row.id))
  const originalNodes = new Map([...store.docs.get(BOARD)!.nodes].map(([localId, node]) => [localId, { x: node.x, y: node.y }]))
  const pasted = planPaste(snapshot)
  const ops = pasteOps(pasted)
  posted.length = 0
  const before = docUndo(store).undo.length
  // What Ctrl+V does (`BoardEditor.pasteClipboard`): `endGesture`, then `enqueueOps`, then
  // `flushNow`.
  store.endGesture(BOARD)
  store.enqueueOps(BOARD, ops)
  store.refreshHistory(BOARD)
  const undo = docUndo(store)
  const after = undo.undo.length
  const shown = store.undoCount
  console.log(`r6 ${label} paste history`, JSON.stringify({
    docUndo: after,
    undoCount: shown,
    redo: undo.redo.length,
    active: store.activeBoardId,
  }))
  // The total steps: a reopened document also reads the steps its closed editor kept (R5-N1),
  // and its paste lands in that one list.
  if (label === 'open') assert.equal(after, 1, 'the paste is the first step of a fresh board')
  else assert.equal(after, before + 1, 'the paste is one more step in the history the editor reads')
  assert.equal(shown, after, 'the undo button reads the same history')
  await store.flushNow(BOARD, true)
  assert.equal(posted.length, 1, 'the paste is one batch')
  // The copy's rows are the ones this paste stored (the board may hold an earlier edit).
  const copyRows = rows.filter((row) => !originalIds.has(row.id) && row.recover_nonce == null
    && !beforeEdit.has(row.id))
  const copyGroup = copyRows.find((row) => row.type === 'group')
  const copyMembers = copyRows.filter((row) => row.type === 'shape')
  const copyLine = copyRows.find((row) => row.type === 'connector')
  assert.ok(copyGroup && copyMembers.length === 2 && copyLine, 'the paste stored its group, two members and a line')
  // One Ctrl+Z (`BoardEditor` -> `store.undo`).
  posted.length = 0
  await store.undo(BOARD)
  const wire = posted.flatMap((body) => body.ops)
  console.log(`r6 ${label} undo wire`, JSON.stringify({ batches: posted.length, ops: wire.map((op) => [op.type, (op.payload.rows ?? op.payload.nodeIds) ?? null]) }))
  assert.equal(posted.length, 1, 'one Ctrl+Z sends one batch')
  const hidden = new Set(wire.flatMap((op) => ((op.type === 'remove' || op.type === 'undoRemove') ? ((op.payload.rows ?? op.payload.nodeIds) as number[]) : [])))
  for (const row of [copyGroup!, ...copyMembers, copyLine!]) assert.ok(hidden.has(row.id), `the copy row ${row.id} is undone`)
  for (const id of originalIds) assert.ok(!hidden.has(id), `the original row ${id} stays`)
  const live = rows.filter((row) => row.recover_nonce == null)
  assert.deepEqual(live.filter((row) => row.type !== 'group').map((row) => row.id).sort(), [...originalIds].filter((id) => rows.find((row) => row.id === id)!.type !== 'group').map((id) => id).sort(), 'the database holds only the original rows and the edit before the close')
  for (const [localId, at] of originalNodes) {
    const node = store.docs.get(BOARD)!.nodes.get(localId)
    assert.ok(node, `the original object ${localId} is still drawn`)
    assert.deepEqual({ x: node!.x, y: node!.y }, at, `the original object ${localId} did not move`)
  }
  const original = rows.filter((row) => seedRows().some((seed) => seed.id === row.id))
  assert.deepEqual(original.map((row) => [row.id, 'parentId' in row ? row.parentId : null]), seedRows().map((row) => [row.id, row.parentId]), 'the original rows keep their parents')
  assert.ok(group.serverId != null, 'the original group is the one on the server')
  // The edit before the close (case 2) is another row, untouched by this undo.
  for (const id of beforeEdit) {
    const row = rows.find((item) => item.id === id)
    assert.ok(row && row.recover_nonce == null, `the edit row ${id} stays`)
    assert.ok(hidden.size ? !hidden.has(id) : true, `the edit row ${id} is not undone`)
  }
}

const current: { store: ReturnType<typeof useBoardStore> } = { store: freshStore() }
const originalFetch = globalThis.fetch
/** R6's routed history read (`historyDocument`) and the document the map holds. */
function probe(label: string) {
  const store = current.store
  const probeApi = (globalThis as unknown as { __probe?: { historyDocument: (id: number) => unknown; historyOf: (doc: unknown) => unknown } }).__probe
  if (!probeApi) return
  const doc = store.docs.get(BOARD)
  const map = doc ? (probeApi.historyOf(doc) as { undo: unknown[] }).undo.length : -1
  const routed = probeApi.historyDocument(BOARD)
  const read = routed ? (probeApi.historyOf(routed) as { undo: unknown[] }).undo.length : -1
  console.log(`r6 ${label} key`, JSON.stringify({ map, routed: read, same: routed === doc || routed === (doc as unknown as { resumeFrom?: unknown })?.resumeFrom }))
}
try {
  {
    // 1) The editor opens the board (one page, one document), then pastes.
    const { rows, posted } = fakeServer()
    const store = freshStore()
    current.store = store
    await openEditor(store)
    assert.equal(store.nodesOf(BOARD).length, 4, 'the editor draws the four rows')
    assert.equal(docUndo(store).undo.length, 0, 'a fresh open has no history')
    await pasteAndUndo(rows, posted, 'open')
    probe('open after paste')
    assert.equal(store.nodesOf(BOARD).length, 4, 'only the original rows are drawn after the undo')
    store.closeBoard(BOARD)
    store.stopBoard(BOARD)
  }
  {
    // 2) The same page closes the editor and opens the board again (a second document for the
    // same board), then pastes. A board whose closed editor had steps must keep them too (R5-N1).
    const { rows, posted } = fakeServer()
    const store = freshStore()
    current.store = store
    await openEditor(store)
    // One edit again: an insert (a rectangle on the canvas) and its row named in the step.
    // `undoReopen.test.ts` shows that this step is not undone by a request after the reopen
    // (the closed editor's document keeps drawing the client key); this file asserts only
    // the paste after the reopen.
    const kept = createShapeNode('rect', 700, 400, 9)
    store.addNode(BOARD, kept)
    await store.flushNow(BOARD, true)
    assert.equal(docUndo(store).undo.length, 1, 'the edit before the close is a step')
    store.closeBoard(BOARD)
    await store.loadBoardQuietly()
    await store.flushNow(BOARD)
    assert.equal(store.activeBoardId, null, 'the closed editor has no active board')
    // What `BoardEditor` does on mount, after `closeBoard`.
    await openEditor(store)
    probe('after reopen')
    assert.equal(store.nodesOf(BOARD).length, 5, 'the reopened editor draws the four rows and the edit')
    const editRows = new Set(rows.filter((row) => !seedRows().some((seed) => seed.id === row.id)).map((row) => row.id))
    assert.equal(editRows.size, 1, 'the edit before the close is its one row')
    // The closed editor's steps are read by the reopened one (R5-N1), for the buttons too.
    assert.equal(docUndo(store).undo.length, 1, 'the reopened editor reads the history the close kept')
    assert.equal(store.undoCount, 1, 'the reopened undo button reads the history the close kept')
    // AC-29: what an undo of the kept edit is before the paste. The paste has to leave it.
    posted.length = 0
    await store.undo(BOARD)
    await store.flushNow(BOARD, true)
    assert.ok(posted[0].ops.every((op) => op.type !== 'insert'), 'the undo of the kept edit adds no row')
    const editRow = [...editRows][0]
    assert.equal(rows.find((row) => row.id === editRow)?.recover_nonce != null, true, 'the undo of the kept edit hid its row')
    posted.length = 0
    await store.redo(BOARD)
    await store.flushNow(BOARD, true)
    assert.equal(posted.length, 1, 'the kept step redoes with one request after the reopen')
    assert.equal(store.undoCount, 1, 'the kept edit is the one step again')
    assert.equal(store.nodesOf(BOARD).length, 5, 'the reopened editor draws the edit again')
    await pasteAndUndo(rows, posted, 'reopen', editRows)
    probe('reopen after paste')
    store.closeBoard(BOARD)
    store.stopBoard(BOARD)
  }
} finally {
  globalThis.fetch = originalFetch
}

/** No temporary probe is left in the sources (this file itself is the only match). */
const dir = path.dirname(new URL(import.meta.url).pathname)
for (const name of readdirSync(dir)) {
  if (!/\.(ts|vue)$/.test(name) || name === 'r6HistoryKey.test.ts') continue
  const text = readFileSync(path.join(dir, name), 'utf8')
  assert.ok(!/__r6/.test(text), `${name} carries no temporary probe`)
}
console.log('r6 history key ok')
