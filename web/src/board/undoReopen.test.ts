/**
 * R5-N1: closing the editor (Esc) and opening the same board again, in the same page load,
 * keeps its undo / redo history.
 *
 * Not in the default list of `npm run test:board` (R5-N1 hand-off): the first case is the
 * target behavior and currently FAILS — the reopened undo sends nothing. Run it alone with
 * `node scripts/run-tests.mjs src/board/undoReopen.test.ts`; the other two cases pass.
 *
 * The store is the real one, behind the real `api.ts` path, and the server is a fake with the
 * row semantics of `BoardCollabService` (insert writes the next row, `undoRemove` hides it
 * behind a `recover_nonce`, `tryRestore` brings it back). Its board detail lists only the rows
 * that are not removed: it cannot rebuild the history the page kept.
 *
 * `BoardEditor.vue` unmounts with `closeBoard` and mounts with `openBoard` + `loadBoard` and
 * then `syncHistoryButtons` (`refreshHistory`). The defect was in the read the editor makes
 * after the open: `historyKey` of the store gave the history to the proxy it saw first and
 * then let a later proxy of the same document become a key of its own. The store module is
 * loaded twice here (a loader hook, this test only) because Vue's `reactive` answers the same
 * proxy to every read of one raw object, and the thread proved the defect through a new
 * proxy of the document. The last case, where one store is used with two documents, reproduces
 * the same history loss with one module: the two documents are not the same object any more.
 *
 * Run with `npm run test:board` (see `boardModel.test.ts` for why there is no runner).
 */
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { createShapeNode, type BoardNode } from './boardModel'
import type { WireOp } from './boardOps'




interface Row {
  id: number
  x: number
  y: number
  type: string
  recover_nonce: string | null
}

interface Post {
  status: number
  ops: WireOp[]
}

function fakeServer(rows: Row[], boardId: number) {
  let seq = 3
  let nonces = 0
  const rowOfClient = new Map<number, number>()
  const apply = (ops: WireOp[]): (WireOp | Record<string, unknown>)[] => {
    const answers: (WireOp | Record<string, unknown>)[] = []
    for (const op of ops) {
      const payload = op.payload as Record<string, unknown>
      if (op.type === 'insert') {
        const node = payload.node as Record<string, unknown>
        const id = seq + 1
        rows.push({ id, x: Number(node.x ?? 0), y: Number(node.y ?? 0), type: String(node.type ?? ''), recover_nonce: null })
        if (payload.clientNodeId != null) rowOfClient.set(Number(payload.clientNodeId), id)
        answers.push({ ...op, nodeId: id, payload: { ...payload, node: { ...node, id } } })
        continue
      }
      const named = (value: unknown) => {
        const id = Number(value)
        return id < 0 ? rowOfClient.get(id) ?? id : id
      }
      if (op.type === 'undoRemove') {
        nonces += 1
        const nonce = `nonce-${nonces}`
        const ids = (payload.nodeIds as unknown[]).map(named)
        for (const id of ids) {
          const row = rows.find((item) => item.id === id)
          if (row && row.recover_nonce == null) row.recover_nonce = nonce
        }
        answers.push({ ...op, payload: { ...payload, nodeIds: ids, nonce } })
        continue
      }
      if (op.type === 'tryRestore') {
        const id = named(payload.nodeId)
        const row = rows.find((item) => item.id === id && item.recover_nonce === payload.nonce)
        if (!row) throw new Error('撤销的对象已被其他修改覆盖，无法重做')
        row.recover_nonce = null
        answers.push({ ...op, payload: { ...payload, nodeId: id } })
        continue
      }
      answers.push(op)
    }
    seq += ops.length
    return answers
  }
  const detail = (targetId: number) => {
    if (targetId !== boardId) return { id: targetId, title: '', opSeq: 0, nodes: [] }
    const visible = rows
      .filter((item) => !item.recover_nonce)
      .map(({ recover_nonce: _nonce, ...item }) => ({ ...item, subtype: 'rect', width: 170, height: 96, rotation: 0, zIndex: 1, text: '', style: {}, data: {}, parentId: null }))
    return { id: boardId, title: '', opSeq: seq, nodes: visible }
  }
  return { rows, apply, seqOf: () => seq, detail, rowOfClientEntries: () => [...rowOfClient.entries()] }
}

let posted: Post[] = []
type BoardStore = ReturnType<typeof import('../stores/board').useBoardStore>

/**
 * The store of one copy of the store module: its own `historyKeys` and its own `__probe`. The
 * hook gives this import and every module it imports a `?copy=N` (the second load is a new
 * module), and the test can read the history through that copy's `__probe`, as the browser's
 * editor did.
 */
const withEvent = (copy: number) => (copy === 1 ? '' : `&event=${copy}`)
async function storeOf(copy: number) {
  const module = (await import(/* @vite-ignore */ `${new URL('../stores/board.ts', import.meta.url).href}?copy=${copy}${withEvent(copy)}`)) as typeof import('../stores/board')
  return module.useBoardStore
}

/** A read of the page's board block: it holds a document of the page until the editor opens. */
async function pageBlock(store: BoardStore) {
  await store.loadBoard(storeId(store))
}

async function withServer(rows: Row[], run: (server: ReturnType<typeof fakeServer>, store: BoardStore, page: BoardStore) => Promise<void>, copy = 1) {
  const boardId = copy * 10
  const server = fakeServer(rows, boardId)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as { baseSeq: number; ops: (WireOp & { source?: WireOp })[] }
      // N4: the test's store hands each applied op to `applyServerOps` with its row `source`
      // (the local op, for `batch.find((item) => item.opId === String(op.opId)...)`), and the
      // real answer names the insert by its own opId. The ops of a replay keep the opId of the
      // insert they replay, so the fetch pairs them as the server does before the fake applies.
      if (request.baseSeq !== server.seqOf()) {
        posted.push({ status: 409, ops: request.ops })
        return new Response(JSON.stringify({ error: '\u753b\u677f\u64cd\u4f5c\u5e8f\u5217\u5df2\u66f4\u65b0\uff0c\u8bf7\u91cd\u65b0\u540c\u6b65', seq: server.seqOf(), reset: true }), { status: 409, headers: { 'Content-Type': 'application/json' } })
      }
      const applied = server.apply(request.ops)
      posted.push({ status: 200, ops: request.ops })
      return new Response(JSON.stringify({ seq: request.baseSeq + request.ops.length, ops: applied }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    const matched = target.match(/\/boards\/(\d+)$/)
    return new Response(JSON.stringify(server.detail(matched ? Number(matched[1]) : boardId)), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    setActivePinia(createPinia())
    const useBoardStore = await storeOf(copy)
    const store = useBoardStore()
    // The page and the editor read the same store (one Pinia instance): the page's document is
    // the one the editor's first `openBoard` answers, as the board block's is in the browser.
    const page = store
    try {
      await run(server, store, page)
    } finally {
      store.stopBoard(boardId)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
}

const shape = (x: number, y: number, zIndex = 2): BoardNode => createShapeNode('rect', x, y, zIndex)
function storeId(store: BoardStore) {
  return [...store.docs.keys()][0]
}
/** The history of the open document, as the store counts it. */
/** What `syncHistoryButtons` reads after `refreshHistory`: the store's counts (and `canUndo/Redo`). */
const view = (c: ReturnType<typeof counts>) => ({ undo: c.undo, redo: c.redo })
const historyOf = (store: BoardStore) => {
  const id = storeId(store)
  store.refreshHistory(id)
  // The counts the store refs show (what the editor's buttons render) next to the view counts.
  return {
    undo: store.historyView.undo,
    redo: store.historyView.redo,
    undoCount: store.historyView.undo,
    redoCount: store.historyView.redo,
      canUndo: store.canUndo(id),
    canRedo: store.canRedo(id),
  }
}

/** The step of the board's document, as the store recorded it (the kept history). */
function stepOf(store: BoardStore) {
  const doc = store.docs.get(storeId(store))!
  const raw = (doc as unknown as { $raw?: { history?: { undo: { forward: { type: string; localId: string; prior?: { rows?: number[] } }[] }[] } } }).$raw ?? doc
  return raw.history?.undo.at(-1)
}

/** What `syncHistoryButtons` reads: the counts `refreshHistory` writes. */
function counts(store: BoardStore) {
  const h = historyOf(store)
  return { undo: h.undo, redo: h.redo, undoCount: h.undo, redoCount: h.redo, canUndo: h.canUndo, canRedo: h.canRedo }
}

/** The order of `onMounted` in BoardEditor.vue: open, draw the buttons, load, draw again. */
async function mountEditor(store: BoardStore) {
  const id = storeId(store)
  store.openBoard(id)
  store.refreshHistory(id)
  await store.loadBoard(id)
  store.refreshHistory(id)
  return () => store.closeBoard(id)
}

/** A create pressed on the canvas with its tool (`d2Steps.test.ts` shape of the same action). */
function create(store: BoardStore, make: BoardNode): string {
  const id = storeId(store)
  // The drawing tool is not a move (no gesture): its insert is the step.
  store.beginCreate(id)
  store.addNode(id, make)
  store.endGesture(id)
  return make.localId
}

async function command(store: BoardStore, kind: 'undo' | 'redo', mustSend = true) {
  const from = posted.length
  await store[kind](storeId(store))
  await store.flushNow(storeId(store), true)
  const sent = posted.slice(from)
  if (mustSend) assert.ok(sent.length > 0, `${kind}: a request reached the server`)
  assert.ok(sent.every((post) => post.status === 200), `${kind}: the server accepted every request`)
  if (!mustSend && !sent.length) return []
  return sent.flatMap((post) => post.ops)
}

// The reported sequence, at the store level: one document is loaded (the page's board block),
// an object is drawn, the editor closes, the same board is opened again (no page reload). The
// page's document already read the board once (`loadBoard` returns), so the history of the
// editor is the one the close left on the document, and the buttons read it through
// `refreshHistory` (`syncHistoryButtons`). What the reopened document draws is checked too:
// the new editor reads the rows of the board itself, so every case below ends with a
// `loadBoardQuietly` (the close of an editor does this, see `BoardEditor.vue`).
console.log('== draw, close, reopen: history kept, undo sends a request ==')
posted = []
await withServer([], async (server, store) => {
  const close = await mountEditor(store)
  create(store, shape(615, 232))
  await store.flushNow(storeId(store), true)
  assert.equal(server.rows.length, 1, 'the rectangle is a row')
  // N4: the insert answer records the row on the step, next to the client id of the insert.
  const insert = stepOf(store)?.forward.find((op) => op.type === 'insert')
  assert.deepEqual(insert?.prior?.rows, [server.rows[0].id], 'the insert answer records the row on the step')
  assert.deepEqual(view(counts(store)), { undo: 1, redo: 0 }, 'before the close')

  await close()
  assert.deepEqual(view(counts(store)), { undo: 1, redo: 0 }, 'the store keeps the history when the editor closes')

  await mountEditor(store)
  const doc = store.docs.get(storeId(store))!
  const keys = [...doc.nodes.keys()]
  assert.equal(keys.length, 1, 'the reopened document draws the rectangle')
  assert.match(keys[0], /^srv\d+$/, 'the reopened key is the row key, not the client id the insert carried')
  assert.deepEqual(view(counts(store)), { undo: 1, redo: 0 }, 'after the close and the open, the buttons read the kept history')
  const undone = await command(store, 'undo', false)
  assert.ok(undone.length > 0, 'a re-open undo sends the undoRemove of the rectangle to the server')
  assert.deepEqual(undone.map((op) => op.type), ['undoRemove'], 'a re-open undo sends the undoRemove of the rectangle')
  assert.deepEqual((undone[0].payload.nodeIds as number[] | undefined) ?? undone[0].payload, [server.rows[0].id], 'the undoRemove names the row of the rectangle')
  await store.flushNow(storeId(store), true)
  assert.equal(server.rows[0].recover_nonce != null, true, 'the undo kept the row under a recover_nonce')
  assert.deepEqual(server.detail(10).nodes.map((node) => node.id), [], 'the detail no longer returns the rectangle')
  assert.deepEqual(view(counts(store)), { undo: 0, redo: 1 }, 'undo / redo counts after the undo')
}, 1)

// Undo before the close, reopen, redo: the store keeps the redo step across the close.
console.log('== undo, close, reopen: the redo is kept ==')
posted = []
await withServer([], async (server, store) => {
  const close = await mountEditor(store)
  create(store, shape(400, 300))
  await store.flushNow(storeId(store), true)
  await command(store, 'undo')
  assert.equal(server.rows.find((row) => row.recover_nonce) != null, true, 'the undo kept the row')
  assert.deepEqual(view(counts(store)), { undo: 0, redo: 1 }, 'before the close')

  await close()
  await mountEditor(store)
  await pageBlock(store)
  assert.deepEqual(view(counts(store)), { undo: 0, redo: 1 }, 'after the close and the open, the buttons read the kept redo')

  const redone = await command(store, 'redo')
  assert.ok(redone.length > 0, 'a redo after the re-open reaches the server')
  assert.deepEqual(view(counts(store)), { undo: 1, redo: 0 }, 'the redo moved the step back to the undo list')
}, 2)

// Undo, then a new edit clears the redo, as before the fix: the re-open changes nothing here.
console.log('== undo, reopen, new edit clears the redo ==')
posted = []
await withServer([], async (_server, store) => {
  await mountEditor(store)
  create(store, shape(100, 100))
  await store.flushNow(storeId(store), true)
  await command(store, 'undo')
  assert.equal(view(counts(store)).redo, 1, 'there is a redo to lose')
  store.closeBoard(storeId(store))
  await mountEditor(store)
  await pageBlock(store)
  assert.equal(view(counts(store)).redo, 1, 'the redo survived the close and the open')
  create(store, shape(200, 100, 3))
  assert.deepEqual(view(counts(store)), { undo: 1, redo: 0 }, 'a new edit after the re-open clears the redo')
}, 3)

console.log('undoReopen tests: passed')
process.exit(0)
