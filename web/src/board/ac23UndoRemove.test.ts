/**
 * AC-23 offline reproduction: a create whose undo keeps the row (`undoRemove`), a redo, and
 * a second undo. The server is a fake with the nonce semantics of `BoardService`; the store
 * is the real one, so every POST is the body the browser would send.
 *
 * Paths A and B describe the history order the store keeps; the control and the reopen paths
 * describe the AC-23 redo: the redo of a create is `tryRestore` of the row the undo kept, so
 * the object comes back under its own row id (no second `insert`).
 */
import assert from 'node:assert/strict'
import { computed, nextTick, watch, watchEffect } from 'vue'

import { createPinia, setActivePinia } from 'pinia'
import { useBoardStore } from '../stores/board'
import { createShapeNode } from './boardModel'
import { transformOp, undoRemoveOp, type WireOp } from './boardOps'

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
  recover_nonce: string | null
}

interface Post {
  status: number
  body: string
  /** The ops of the request the server answered. */
  ops: WireOp[]
}

/**
 * The rows of a board and the rows an undo keeps (`recover_nonce`), written the way
 * `BoardService.remove` / `undoRemove` / `revive` write them: a remove also deletes the kept
 * rows it names, an `undoRemove` only marks rows that are not marked yet (`AND
 * recover_nonce IS NULL`), and a `tryRestore` only brings back the row that still holds its
 * nonce.
 */
function fakeServer(rows: Row[]) {
  let seq = 5
  let nonces = 0
  const posts: Post[] = []
  const rowOf = new Map<number, number>()
  const apply = (ops: WireOp[]): (WireOp | Record<string, unknown>)[] => {
    const noncesOf = new Map<string, string>()
    for (const op of ops) {
      const payload = op.payload as Record<string, unknown>
      if (op.type === 'insert') {
        const node = payload.node as Record<string, unknown>
        const id = seq + 1
        rows.push({
          id, type: String(node.type ?? 'shape'), subtype: String(node.subtype ?? ''),
          x: Number(node.x ?? 0), y: Number(node.y ?? 0), width: Number(node.width ?? 0), height: Number(node.height ?? 0),
          zIndex: Number(node.zIndex ?? id), parentId: node.parentId == null ? null : Number(node.parentId),
          style: (node.style as Record<string, unknown> | undefined) ?? {}, data: (node.data as Record<string, unknown> | undefined) ?? {},
          recover_nonce: null,
        })
        if (payload.clientNodeId != null) rowOf.set(Number(payload.clientNodeId), id)
        continue
      }
      const named = (payload.nodeIds as unknown[] | undefined ?? []).map((id) => {
        const key = String(id)
        if (/^srv\d+$/.test(key)) return Number(key.slice(3))
        return rowOf.get(Number(id)) ?? Number(id)
      })
      if (op.type === 'remove') {
        for (const id of named) {
          const at = rows.findIndex((item) => item.id === id)
          if (at >= 0) rows.splice(at, 1)
        }
        continue
      }
      if (op.type === 'undoRemove') {
        nonces += 1
        const nonce = `nonce-${nonces}`
        for (const id of named) {
          const row = rows.find((item) => item.id === id)
          if (row && row.recover_nonce == null) row.recover_nonce = nonce
        }
        noncesOf.set(op.opId, nonce)
        continue
      }
      if (op.type === 'tryRestore') {
        const row = rows.find((item) => item.id === Number(payload.nodeId) && item.recover_nonce === payload.nonce)
        if (!row) throw new Error('撤销的对象已被其他修改覆盖，无法重做')
        row.recover_nonce = null
        continue
      }
      if (op.type === 'transform') {
        const row = rows.find((item) => item.id === Number((op as { nodeId?: unknown }).nodeId))
        if (row) for (const key of ['x', 'y', 'width', 'height'] as const) {
          if (typeof payload[key] === 'number') row[key] = payload[key] as number
        }
      }
    }
    seq += ops.length
    // The answer names the row each insert created (`node.id`), as `BoardCollabService` does.
    return ops.map((op) => {
      if (op.type === 'undoRemove') {
        const nonce = noncesOf.get(op.opId) ?? ''
        return { ...op, payload: { ...(op.payload as Record<string, unknown>), nonce } }
      }
      if (op.type !== 'insert') return op
      const id = rowOf.get(Number((op.payload as { clientNodeId?: unknown }).clientNodeId))
      const node = (op.payload as { node?: Record<string, unknown> }).node
      return id == null || !node ? op : { ...op, nodeId: id, payload: { ...op.payload, node: { ...node, id } } }
    })
  }
  return { rows, posts, apply }
}

/** Every POST the store sends, whatever stub of a test file answers it (the `api` closure). */
let posted: Post[] = []
async function withServer(rows: Row[], run: (server: ReturnType<typeof fakeServer>, store: ReturnType<typeof useBoardStore>) => Promise<void>) {
  const server = fakeServer(rows)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    if (String(args[0]).endsWith('/ops')) console.log('FAKE fetch op', String(args[0]))
    const [url, init] = args
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body)) as { baseSeq: number; ops: WireOp[] }
      let applied: (WireOp | Record<string, unknown>)[]
      try {
        applied = server.apply(request.ops)
      } catch (e) {
        const body = { ops: request.ops, error: (e as Error).message }
        server.posts.push({ status: 400, body: JSON.stringify(body), ops: request.ops })
        posted.push({ status: 400, body: JSON.stringify(body), ops: request.ops })
        console.log('POST 400', JSON.stringify(body))
        return new Response(JSON.stringify({ error: (e as Error).message }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      }
      const body = { ops: request.ops }
      server.posts.push({ status: 200, body: JSON.stringify(body), ops: request.ops })
      posted.push({ status: 200, body: JSON.stringify(body), ops: request.ops })
      console.log('POST 200', JSON.stringify(body))
      return new Response(JSON.stringify({ seq: request.baseSeq + request.ops.length, ops: applied }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (target.endsWith('/rows') && init?.method === 'DELETE') {
      // `BoardService.remove` on the row the test names outright, with the nonce semantics.
      const ids = (JSON.parse(String(init.body)) as { nodeIds?: number[] }).nodeIds ?? []
      for (const id of ids) {
        const at = server.rows.findIndex((item) => item.id === id)
        if (at >= 0) server.rows.splice(at, 1)
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    const visible = server.rows.filter((row) => !row.recover_nonce).map(({ recover_nonce: _nonce, ...row }) => row)
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: 5, nodes: visible }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    setActivePinia(createPinia())
    const store = useBoardStore()
    await store.loadBoard(1)
        ;(globalThis as any).__probe = { ...(globalThis as any).__probe, store }
    await run(server, store)
    store.stopBoard(1)
  } finally {
    globalThis.fetch = originalFetch
  }
}

const row = (id: number, x: number, y = 300): Row => ({
  id, type: 'shape', subtype: 'roundRect', x, y, width: 160, height: 100, zIndex: id,
  parentId: null, style: {}, data: {}, recover_nonce: null,
})

/** The history lists the store's probe exposes (`__probe.historyOf`). */
const history = (store: ReturnType<typeof useBoardStore>) => {
  const doc = store.docs.get(1)
  const probe = (globalThis as any).__probe
  return probe?.historyOf && doc ? probe.historyOf(doc) : { undo: [], redo: [] }
}
const stepKinds = (store: ReturnType<typeof useBoardStore>) => {
  const { undo, redo } = history(store)
  return {
    undo: undo.map((step: any) => step.forward.map((op: any) => op.type)),
    redo: redo.map((step: any) => step.forward.map((op: any) => op.type)),
    canUndo: store.canUndo(1),
    canRedo: store.canRedo(1),
    counts: store.historyView,
  }
}

const nonceRows = (server: ReturnType<typeof fakeServer>) => server.rows.filter((item) => item.recover_nonce)
const redoneLocal = (store: ReturnType<typeof useBoardStore>, rowId: number) =>
  [...store.docs.get(1)!.nodes.values()].find((item) => item.serverId === rowId)?.localId
  // A redone row is drawn under the key of its row (`srv<row>`): the document names it there
  // even before an object of the canvas carries the row (`serverIds`).
  ?? (store.docs.get(1)!.serverIds.get(`srv${rowId}`) === rowId ? `srv${rowId}` : '')
const newShape = (x: number, y: number) => {
  const node = createShapeNode('roundRect', x, y, 2)
  node.width = 160
  node.height = 100
  return node
}

/** The local id the store draws the row with (its row key, `srv<row>`, after a reopen). */
const localIdOf = (store: ReturnType<typeof useBoardStore>, rowId: number) =>
  [...store.docs.get(1)!.nodes.values()].find((item) => item.serverId === rowId)?.localId ?? ''

let firstProbe = false
/** One undo or redo through the store, with the wire and the kept rows of that action. */
async function action(server: ReturnType<typeof fakeServer>, store: ReturnType<typeof useBoardStore>, kind: 'undo' | 'redo', label: string) {
  const from = posted.length
  if (label === 'undo' && !firstProbe) { firstProbe = true }
  const fn = kind === 'undo' ? store.undo : store.redo
  await fn(1)
  await store.flushNow(1, true)
  // `api.post` reads `globalThis.fetch` at call time; the log sees every POST the store sends.
  const sent = posted.slice(from)
  const ops = sent.filter((post) => post.status === 200).flatMap((post) => post.ops)
  if (sent.some((post) => post.status !== 200)) console.log(`${label}: refused`, JSON.stringify(sent.filter((post) => post.status !== 200)))
  const kept = nonceRows(server).map((item) => [item.id, item.recover_nonce])
  console.log(`${label}:`, JSON.stringify(ops), 'rows under recover_nonce', JSON.stringify(kept))
  return { sent, ops, kept }
}

// AC-23: create -> undo -> redo is `insert` -> `undoRemove` -> `tryRestore` of that row. The
// redo brings the same board_nodes row back; it is not a second `insert`.
console.log('== ac23: create -> undo -> redo (same row) ==')
posted = []
await withServer([row(1, 300)], async (server, store) => {
  store.addNode(1, newShape(700, 300))
  await store.flushNow(1, true)
  const created = Math.max(...server.rows.map((item) => item.id))
  const undo = await action(server, store, 'undo', 'undo')
  const redone = await action(server, store, 'redo', 'redo')
  await new Promise((resolve) => setTimeout(resolve, 400))
  const afterFrom = posted.length
  await store.flushNow(1, true)
  const after = { ops: posted.slice(afterFrom).filter((post) => post.status === 200).flatMap((post) => post.ops) }
  const wire = [undo, redone, after].flatMap((entry) => entry.ops.map((op) => [op.type, (op.payload as { nodeIds?: number[] }).nodeIds]))
  console.log('ac23 wire:', JSON.stringify(wire))
  assert.deepEqual(undo.ops.map((op) => op.type), ['undoRemove'], 'the undo keeps the row')
  assert.deepEqual((undo.ops[0].payload as { nodeIds?: number[] }).nodeIds, [created])
  assert.equal(redone.ops.filter((op) => op.type === 'tryRestore').length, 1, 'the redo is tryRestore')
  assert.equal((redone.ops[0].payload as { nodeId?: number }).nodeId, created, 'the redo names the same row')
  assert.equal(after.ops.filter((op) => op.type === 'insert').length, 0, 'no batch after the redo inserts the object again')
  assert.equal(server.rows.filter((item) => item.id === created).length, 1, 'the row keeps its id')
  assert.equal(server.rows.filter((item) => !item.recover_nonce).length, 2, 'exactly the two visible rows')
  assert.equal(after.ops.filter((op) => op.type === 'insert' || op.type === 'tryRestore').length, 0, 'the redo is not sent again')
  assert.ok(localIdOf(store, created), 'the redo draws the row it restored')
  const next = await action(server, store, 'undo', 'undo')
  assert.deepEqual((next.ops[0].payload as { nodeIds?: number[] }).nodeIds, [created], 'the next undo keeps the same row')
})

// AC-23 across a refresh: create, undo (the row is kept under its nonce, the detail no longer
// lists it), the page reads the board again with an empty document (a reload), and the redo
// brings the same row back: the step keeps the object and the nonce, not a row of the read.
console.log('== ac23 refresh: create -> undo -> reload -> redo (same row) ==')
posted = []
await withServer([row(1, 300)], async (server, store) => {
  store.closeBoard(1)
  store.addNode(1, newShape(700, 300))
  await store.flushNow(1, true)
  const created = Math.max(...server.rows.map((item) => item.id))
  const undo = await action(server, store, 'undo', 'refresh undo')
  assert.deepEqual(undo.ops.map((op) => op.type), ['undoRemove'])
  assert.equal(server.rows.find((item) => item.id === created)?.recover_nonce, 'nonce-1')
  assert.equal(server.rows.filter((item) => !item.recover_nonce).length, 1, 'the detail no longer lists the object')

  // The refresh: the editor closes, a new document reads the board (the kept row is not in it),
  // and the page installs the history it kept for the board.
  store.closeBoard(1)
  store.docs.delete(1)
  await store.loadBoard(1)
  store.openBoard(1)
  assert.equal(store.docs.get(1)!.nodes.size, 1, 'the reloaded document draws only the stored rows')
  assert.equal(stepKinds(store).redo.length, 1, 'the page kept the redo of the create')

  const redone = await action(server, store, 'redo', 'refresh redo')
  assert.deepEqual(redone.ops.map((op) => op.type), ['tryRestore'], 'the redo after a reload is tryRestore')
  assert.equal((redone.ops[0].payload as { nodeId?: number }).nodeId, created, 'it names the row the undo kept')
  assert.equal(server.rows.filter((item) => !item.recover_nonce).length, 2, 'the same row is back, no new row')
  assert.ok(localIdOf(store, created), 'the row is drawn again')
})

// AC-23 refusal: the row the undo kept is replaced (another change took it) and the redo's
// `tryRestore` is refused. The object stays undone, no new row is written, and the failure
// is reported: the canvas does not draw an object the server does not store.
console.log('== ac23 refusal: tryRestore refused keeps the undo ==')
posted = []
await withServer([row(1, 300)], async (server, store) => {
  store.closeBoard(1)
  store.addNode(1, newShape(700, 300))
  await store.flushNow(1, true)
  const created = Math.max(...server.rows.map((item) => item.id))
  await action(server, store, 'undo', 'refusal undo')
  // Another change replaces the kept row: its nonce is gone, the undo can no longer restore it.
  const at = server.rows.find((item) => item.id === created)!
  at.recover_nonce = 'another'
  const before = posted.length
  await store.redo(1)
  await store.flushNow(1, true)
  const sent = posted.slice(before)
  const wire = sent.flatMap((post) => post.ops).map((op) => op.type)
  console.log('refusal wire:', JSON.stringify(sent.map((post) => [post.status, post.ops.map((op) => op.type)])), 'saveError:', JSON.stringify(store.saveError))
  assert.deepEqual(wire, ['tryRestore'], 'the redo is refused as tryRestore, not replaced by an insert')
  assert.ok(sent.some((post) => post.status === 400), 'the server refused the redo')
  assert.equal(server.rows.filter((item) => item.id === created).length, 1, 'the row stays the one the undo kept')
  assert.equal(server.rows.filter((item) => !item.recover_nonce).length, 1, 'nothing came back')
  const drawn = [...store.docs.get(1)!.nodes.values()].filter((item) => item.serverId === created)
  assert.equal(drawn.length, 0, 'the canvas does not draw the refused object')
  assert.ok(String(store.saveError ?? '').length > 0, 'the failure is reported')
})

// Path A: drag an existing object, then create one; undo the create, and undo again. The
// first undo of a stored new object is `undoRemove` (keeps the row); the second undo must not
// name that kept row: it has to undo the drag of the existing object.
console.log('== path A: drag existing -> create -> undo -> undo ==')
posted = []
await withServer([row(1, 300)], async (server, store) => {
  store.enqueueOps(1, [transformOp('srv1', { x: 400, y: 300 })])
  await store.flushNow(1, true)
  store.addNode(1, newShape(700, 300))
  await store.flushNow(1, true)
  const newRow = Math.max(...server.rows.map((item) => item.id))
  const localId = [...store.docs.get(1)!.nodes.values()].find((item) => item.serverId === newRow)!.localId
  store.enqueueOps(1, [transformOp(localId, { x: 740, y: 310 })])
  await store.flushNow(1, true)
  console.log('A history:', JSON.stringify(stepKinds(store)))
  console.log('A rows before undo:', JSON.stringify(server.rows.map((item) => [item.id, item.x])))

  const first = await action(server, store, 'undo', 'A undo #1')
  const second = await action(server, store, 'undo', 'A undo #2')
  console.log('A rows after undo:', JSON.stringify(server.rows.map((item) => [item.id, item.x, item.recover_nonce ?? null])))
  const wire = [first, second].map((entry) => entry.ops.map((op) => [op?.type, op?.payload?.nodeIds]))
  console.log('A wire:', JSON.stringify(wire))
  // Issue 1 (until `newStep` gave each step its own id): the first undo took the older
  // transform step and the new object was never undone. Every Ctrl+Z now takes one action.
  assert.deepEqual(first.ops.map((op) => op.type), ['transform'])
  assert.deepEqual((first.ops[0].payload as { x?: number }).x, 700, 'the first undo takes back the drag of the new object')
  assert.deepEqual(second.ops.map((op) => op.type), ['undoRemove'], 'the second undo is the create, kept for its redo')
  const existing = server.rows.find((item) => item.id === 1)!
  assert.equal(existing.x, 400, 'the older object keeps its own drag')
  assert.equal(existing.recover_nonce, null)
  console.log('PATH A: the undo takes the drag of the new object, then the create')
})

// Path B: create an object, drag it, undo twice (the drag, then the create which keeps the
// row), redo the create, then undo it again. Issue 1 (`newStep` gave every step id 0, so one
// undo in three was recorded) hid the second half of this path; AC-23 shows the redo brings
// the row the undo kept back, unchanged, and the next undo keeps that same row again.
console.log('== path B: create -> drag -> undo -> undo -> redo -> undo ==')
posted = []
await withServer([row(1, 300)], async (server, store) => {
  store.addNode(1, newShape(700, 300))
  await store.flushNow(1, true)
  const serverId = Math.max(...server.rows.map((item) => item.id))
  const localId = [...store.docs.get(1)!.nodes.values()].find((item) => item.serverId === serverId)!.localId
  console.log('B created row', serverId, 'local', localId)
  store.enqueueOps(1, [transformOp(localId, { x: 740, y: 310 })])
  await store.flushNow(1, true)
  console.log('B history:', JSON.stringify(stepKinds(store)))

  const drag = await action(server, store, 'undo', 'B undo #1 (drag)')
  const first = await action(server, store, 'undo', 'B undo #2 (create)')
  const wire = (entry: typeof first) => entry.ops.map((op) => [op?.type, op?.payload?.nodeIds])
  const redone = await action(server, store, 'redo', 'B redo #1 (create)')
  assert.deepEqual(wire(redone), [['tryRestore', undefined]], 'the redo is tryRestore of the kept row (AC-23)')
  assert.equal((redone.ops[0].payload as { nodeId?: number }).nodeId, serverId, 'the redo names the same row')
  assert.equal(server.rows.filter((item) => item.id === serverId && item.recover_nonce == null).length, 1, 'the kept row came back')
  assert.equal(server.rows.filter((item) => !item.recover_nonce).length, 2, 'the redo did not add a row')
  const second = await action(server, store, 'undo', 'B undo #3 (create again)')
  console.log('B wire:', JSON.stringify([wire(drag), wire(first), wire(redone), wire(second)]))
  assert.deepEqual(wire(drag), [['transform', undefined]], 'the first undo takes back the drag')
  assert.deepEqual(wire(first), [['undoRemove', [serverId]]], 'the second undo is the create, kept for its redo')
  assert.deepEqual(wire(second), [['undoRemove', [serverId]]], 'the next undo keeps the same row again')
  assert.equal(second.kept.length, 1, 'one kept row, not a pile')
  assert.equal(second.kept[0][0], serverId, 'the kept row is the same row')
  // The object is not drawn after the create is undone again (AC-23 leaves the canvas): the
  // row it was drawn under is not a key of the document any more; `srv<row>` names the row
  // the same way an object read from the board does.
  // The object of the canvas: its copy (`restoreCopies`) still has the row it restores under.
  const redoneKey = redoneLocal(store, serverId)
    || [...store.docs.get(1)!.restoreCopies.entries()].find(([, node]) => node.serverId === serverId)?.[0]
    || `srv${serverId}`
  store.removeNodes(1, [redoneKey])
  await store.flushNow(1, true)
  console.log('B rows after removing the redone row:', JSON.stringify(nonceRows(server)))
  assert.ok(!server.rows.some((item) => item.id === serverId), 'the row is gone after the remove')
})

// Control: create then undo, redo and undo again, without a drag.
console.log('== control: create -> undo -> redo -> undo ==')
posted = []
await withServer([row(1, 300)], async (server, store) => {
  store.addNode(1, newShape(700, 300))
  await store.flushNow(1, true)
  const created = Math.max(...server.rows.map((item) => item.id))
  const first = await action(server, store, 'undo', 'control undo #1')
  const redone = await action(server, store, 'redo', 'control redo #1')
  assert.deepEqual(redone.ops.map((op) => op.type), ['tryRestore'], 'the redo brings back the row the undo kept (AC-23)')
  assert.deepEqual((redone.ops[0].payload as { nodeId?: number }).nodeId, created, 'the redo names the row the create wrote')
  assert.ok(!redone.ops.some((op) => op.type === 'insert'), 'the redo is not an insert of a new row')
  assert.equal(server.rows.filter((item) => item.id === created && item.recover_nonce == null).length, 1, 'the kept row comes back')
  assert.equal(server.rows.filter((item) => !item.recover_nonce).length, 2, 'no second row is written')
  assert.ok(localIdOf(store, created), 'the object is drawn under the row it had')
  const second = await action(server, store, 'undo', 'control undo #2')
  const wire = (entry: typeof first) => entry.ops.map((op) => [op?.type, op?.payload?.nodeIds])
  const redoneRow = Math.max(...nonceRows(server).map((item) => item.id))
  assert.deepEqual([wire(first), wire(redone), wire(second)], [
    [['undoRemove', [created]]],
    [['tryRestore', undefined]],
    [['undoRemove', [created]]],
  ], 'a drag is not needed: the redo restores the same row')
  assert.equal(redoneRow, created, 'the second undo keeps the same row again')
})

// Boundary: a second `undoRemove` naming the row the first one kept marks nothing
// (`BoardService.undoRemove` only marks rows with `recover_nonce IS NULL`).
console.log('== boundary: undoRemove on a kept row ==')
posted = []
await withServer([{ ...row(2, 700), recover_nonce: 'old-nonce' }], async (server, store) => {
  store.enqueueOps(1, [undoRemoveOp(['srv2'])])
  await store.flushNow(1, true)
  const row2 = server.rows.find((item) => item.id === 2)!
  console.log('boundary undoRemove on a kept row:', JSON.stringify({ before: 'old-nonce', after: row2.recover_nonce }))
  assert.equal(row2.recover_nonce, 'old-nonce', 'the kept row keeps its old nonce')
})

// The editor's canvas list (AC-23, n8): BoardEditor's `nodes` computed reads the document's
// objects (`nodesOf`) and is read again whenever a set / delete / replacement of the map
// changes them. The cases replay what the browser does: created (set by `addNode`), undone
// (delete), redone under the same row (set), reopened in the page (`replaceNodes` puts every
// row of the read back as `srv<row>`), deleted, and replaced by a map of the same size.
console.log('== canvas list: the editor nodes follow set / delete / replace ==')
let created = 0
await withServer([row(1, 300)], async (server, store) => {
  const editorNodes = computed(() => store.nodesOf(1))
  const renders: string[][] = []
  const stopRenders = watch(editorNodes, (list) => renders.push(list.map((node) => node.localId)), { flush: 'sync' })
  // The revision and the size, read outside the computed: a change of those numbers alone
  // must not stand in for a change of the list.
  let numbers = 0
  const stopNumbers = watchEffect(() => {
    void store.docs.get(1)?.revision
    void store.nodesKeyVersion(1)
    numbers += 1
  })
  const shown = () => store.nodesOf(1).map((node) => node.localId).sort()
  try {
    store.addNode(1, newShape(700, 300))
    await store.flushNow(1, true)
    created = Math.max(...server.rows.map((item) => item.id))
    const createdLocal = localIdOf(store, created)
    assert.ok(createdLocal, 'the created object is drawn under a local id')
    assert.deepEqual(shown(), ['srv1', createdLocal].sort(), 'the editor list has the row read at load and the new object')

    await action(server, store, 'undo', 'canvas undo')
    assert.deepEqual(shown(), ['srv1'], 'the editor list drops the undone object')

    await action(server, store, 'redo', 'canvas redo')
    assert.deepEqual(shown(), ['srv1', localIdOf(store, created)].sort(), 'the editor list draws the redone row again')

    // A reopen in the same page reads the rows again into the document (`replaceNodes`).
    store.closeBoard(1)
    store.openBoard(1)
    await store.loadBoard(1)
    assert.deepEqual(shown(), ['srv1', `srv${created}`].sort(), 'the reopened editor list has the rows read again')

    // Deleting the reopened row: the list follows the delete, the row leaves the server.
    posted = []
    store.removeNodes(1, [`srv${created}`])
    await store.flushNow(1, true)
    assert.deepEqual(posted.flatMap((post) => post.ops).map((op) => op.type), ['remove'], 'the remove is sent for the reopened row')
    assert.deepEqual(shown(), ['srv1'], 'the editor list follows the delete of the reopened row')
    assert.ok(!server.rows.some((item) => item.id === created), 'the row is removed on the server')

    // Replacing the map with one of the same size: only the keys change (the row read again
    // under `srv<row>`), and the computed must draw the new map, not the list it cached.
    const doc = store.docs.get(1)!
    const kept = store.nodeById(1, 'srv1')
    assert.ok(kept, 'the row of the load is still drawn')
    doc.nodes = new Map([['srv1', kept]])
    await nextTick()
    assert.deepEqual(shown().filter((id) => id !== `srv${created}`), ['srv1'], 'the replacement kept the size')
    const afterReplace = renders[renders.length - 1]
    const entry = { ...kept, localId: `srv${created}`, serverId: created, x: 900 }
    doc.nodes.set(`srv${created}`, entry)
    await nextTick()
    assert.deepEqual(afterReplace, ['srv1'], 'the size alone (revision and size keys unchanged) is not a list change')
    assert.deepEqual(renders[renders.length - 1]?.sort(), ['srv1', `srv${created}`].sort(), 'the set on the map the computed drew is followed')
  } finally {
    stopRenders()
    stopNumbers()
  }
  console.log('canvas list renders:', JSON.stringify(renders), 'number reads:', numbers)
  const all = renders.map((list) => [...list].sort().join(','))
  assert.ok(all.includes(`srv1,${localIdOf(store, created)}`) || all.includes(`srv1,srv${created}`), 'a render held the created object')
  assert.ok(all.includes('srv1'), 'a render held only the row of the load (the undo / the delete)')
  assert.ok(all.includes(`srv1,srv${created}`), 'a render held the reopened row under its row key')
  // The sync watch reports every new list once; the number-only reads are not evidence.
  assert.ok(renders.length >= 4, `the computed was read for every change of the map (${renders.length} renders)`)
})

console.log('ac23UndoRemove tests: passed')

