/**
 * AC-29 ①: a copy's line follows the copied members, and its ends name their rows (not the
 * client ids of the paste). The browser (final-regress16 §2.5) dragged the copy's members
 * +60/+40: the rows moved, the line's `fromNodeId/toNodeId` stayed the client ids of the
 * paste (-1805752002 / -1128122003, the rows 66/67 on the server), and no `updateData` for
 * the line left the store.
 *
 * The stub below answers a batch the way `BoardCollabService` does (the rows of every insert
 * first, then the links and the ends that name a client id of the batch) and reads a board
 * back like the page does. Driven through the store only.
 */
import assert from 'node:assert/strict'

import { createPinia, setActivePinia } from 'pinia'
import { boardHistories, useBoardStore } from '../stores/board'
import { makeClipboard, pasteOps, planPaste } from './BoardCopyPaste'
import type { BoardNode } from './boardModel'
import type { WireOp } from './boardOps'

type Wire = WireOp & { type: string; payload: Record<string, unknown>; nodeId?: number }
type Row = { id: number; type: string; parentId: number | null; recover_nonce: string | null; data: Record<string, unknown>; x: number; y: number }

const BOARD = 1

function seedRows(): Row[] {
  return [
    { id: 1, type: 'shape', parentId: 4, recover_nonce: null, data: {}, x: 300, y: 300 },
    { id: 2, type: 'shape', parentId: 4, recover_nonce: null, data: {}, x: 700, y: 300 },
    { id: 3, type: 'connector', parentId: 4, recover_nonce: null, x: 380, y: 350, data: { fromNodeId: 1, toNodeId: 2, from: { x: 460, y: 350 }, to: { x: 700, y: 350 } } },
    { id: 4, type: 'group', parentId: null, recover_nonce: null, data: {}, x: 300, y: 300 },
  ]
}

function stubServer() {
  const rows = seedRows()
  const posted: { status: number; ops: Wire[] }[] = []
  let seq = 10
  let nonces = 0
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
        if (op.type === 'transform') {
          const id = named(payload.id ?? op.nodeId)
          const row = rows.find((item) => item.id === id)
          if (row) { for (const key of ['x', 'y'] as const) if (typeof payload[key] === 'number') (row as any)[key] = payload[key] }
          return { ...op, payload: { ...payload, id } }
        }
        if (op.type === 'updateData') {
          const id = named(payload.id ?? op.nodeId)
          const row = rows.find((item) => item.id === id)
          const data = (payload.data as Record<string, unknown> | undefined) ?? {}
          if (row) {
            const next: Record<string, unknown> = { ...row.data }
            for (const [key, value] of Object.entries(data)) next[key] = key.endsWith('NodeId') ? named(value) : value
            row.data = next
          }
          return { ...op, payload: { ...payload, id } }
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
      return new Response(JSON.stringify({ seq: body.baseSeq + body.ops.length, ops: answers }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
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

async function openEditor(store: ReturnType<typeof useBoardStore>) {
  store.openBoard(BOARD)
  store.refreshHistory(BOARD)
  await store.loadBoard(BOARD)
}

/** The objects the store draws (its own raw map; a proxy made here would be a copy). */
function objects() {
  const probe = (globalThis as unknown as { __probe: { store: { objects: (id: number) => Map<string, BoardNode> } } }).__probe
  return [...probe.store.objects(BOARD).values()]
}

const originalFetch = globalThis.fetch
try {
  const { rows, posted } = stubServer()
  const store = freshStore()
  await openEditor(store)
  const nodes = objects()
  store.refreshHistory(BOARD)
  const group = nodes.find((node) => node.type === 'group')!
  const snapshot = makeClipboard(BOARD, nodes, [group.localId])
  assert.ok(snapshot, 'the copy holds the group, its members and the line')
  const ops = pasteOps(planPaste(snapshot!))
  posted.length = 0
  store.endGesture(BOARD)
  store.refreshHistory(BOARD)
  const historyBefore: number = store.historyView.undo
  store.enqueueOps(BOARD, ops)
  await store.flushNow(BOARD, true)
  assert.equal(posted.length, 1, 'the paste is one batch')
  const copyGroup = rows.find((row) => row.type === 'group' && row.id !== 4)!
  const copyMembers = rows.filter((row) => row.type === 'shape' && row.id !== 1 && row.id !== 2)
  const copyLine = rows.find((row) => row.type === 'connector' && row.id !== 3)!
  const starts = new Map([copyGroup, ...copyMembers, copyLine].map((row) => [row.id, { x: row.x, y: row.y }]))
  assert.ok(copyGroup && copyMembers.length === 2 && copyLine, 'the copy has its group, two members and a line')
  const ends = [Number(copyLine.data.fromNodeId), Number(copyLine.data.toNodeId)].sort((a, b) => a - b)
  assert.deepEqual(ends, copyMembers.map((row) => row.id).sort((a, b) => a - b), 'the stored copy line ends on the copied members')
  // The store's copy of the line names the copied members by their rows, not by the client
  // ids of the paste (the browser showed -1805752002 / -1128122003).
  const lineNode = objects().find((node) => node.serverId === copyLine.id)
  assert.ok(lineNode, 'the store draws the copy line')
  // The history of the paste: one undo step (the screen's history list and the step the store
  // keeps are the same count), and one undo sends its request.
  const pasteStep = store.docs.get(BOARD)!.history.undo.at(-1)!
  assert.ok(pasteStep.forward.some((op) => op.type === 'insert'), 'the paste is an undo step in the history the editor reads')
  await store.flushNow(BOARD, true)
  store.refreshHistory(BOARD)
  assert.equal(store.historyView.undo, historyBefore + 1, 'the paste adds one undo step')
  assert.ok(store.canUndo)
  // AC-29 ①: drag the copy group +60/+40 (both members). The line follows in the same batch,
  // before any undo (the browser dragged the copy right after the paste).
  const drawn = objects()
  const copyGroupNode = drawn.find((node) => node.serverId === copyGroup.id)!
  const members = copyMembers.map((row) => drawn.find((node) => node.serverId === row.id)!)
  const lineBefore = { ...(rows.find((row) => row.id === copyLine.id)!.data as { from: { x: number; y: number }; to: { x: number; y: number } }) }
  const lineDrawn = drawn.find((node) => node.serverId === copyLine.id)
  assert.ok(lineDrawn, 'the copy line is on the canvas')
  store.beginGesture(BOARD)
  store.patchNodes(BOARD, [
    { localId: copyGroupNode.localId, patch: { x: copyGroupNode.x + 60, y: copyGroupNode.y + 40 } },
    ...members.map((node) => ({ localId: node.localId, patch: { x: node.x + 60, y: node.y + 40 } })),
  ])
  store.endGesture(BOARD)
  await store.flushNow(BOARD, true)
  posted.length = 0
  for (const row of copyMembers) {
    const now = rows.find((item) => item.id === row.id)!
      assert.ok(Math.abs(now.x - (starts.get(row.id)!.x + 60)) < 0.5 && Math.abs(now.y - (starts.get(row.id)!.y + 40)) < 0.5, `the copy member ${row.id} moved +60/+40`)
  }
  const lineAfter = rows.find((row) => row.id === copyLine.id)!.data as { from: { x: number; y: number }; to: { x: number; y: number }; fromNodeId: number; toNodeId: number }
  // The ends lie on the copied line's own edge points (not the original's +offset): the line
  // keeps the shape it had on the copy before the drag.
  for (const key of ['from', 'to'] as const) {
    assert.ok(Math.abs(lineAfter[key].x - (lineBefore[key].x + 60)) < 24, `the stored line ${key}.x moved with the copy (${lineAfter[key].x})`)
    assert.ok(Math.abs(lineAfter[key].y - (lineBefore[key].y + 40)) < 24, `the stored line ${key}.y moved with the copy (${lineAfter[key].y})`)
  }
  for (const key of ['fromNodeId', 'toNodeId'] as const) {
    const value = Number(lineAfter[key])
    assert.ok(value > 0 && copyMembers.some((row) => row.id === value), `the stored line's ${key} is still the row of a copied member (${value})`)
  }
  const lineDrawnAfter = objects().find((node) => node.serverId === copyLine.id)!
  for (const key of ['from', 'to'] as const) {
    const point = lineDrawnAfter.data[key] as { x: number; y: number }
    assert.ok(Math.abs(point.x - lineAfter[key].x) < 0.5 && Math.abs(point.y - lineAfter[key].y) < 0.5, `the drawn line's ${key} agrees with the row`)
  }
  for (const key of ['fromNodeId', 'toNodeId'] as const) {
    assert.equal(Number(lineDrawnAfter.data[key]), Number(lineAfter[key]), `the drawn line's ${key} agrees with the row`)
  }
  // The original group, its members and its line did not move.
  for (const id of [1, 2]) {
    const row = rows.find((item) => item.id === id)!
    const seed = seedRows().find((item) => item.id === id)!
    assert.deepEqual([row.x, row.y], [seed.x, seed.y], `the original member ${id} stays`)
  }
  const originalLine = rows.find((row) => row.id === 3)!.data as { from: { x: number; y: number } }
  const originalFrom = seedRows().find((row) => row.id === 3)!.data.from as { x: number; y: number }
  assert.deepEqual(originalLine.from, originalFrom, 'the original line stays')
  // A reload reads the same ends.
  await store.loadBoard(BOARD)
  const reloaded = objects().find((node) => node.serverId === copyLine.id)!
  for (const key of ['from', 'to'] as const) {
    const point = reloaded.data[key] as { x: number; y: number }
    assert.ok(Math.abs(point.x - lineAfter[key].x) < 0.5 && Math.abs(point.y - lineAfter[key].y) < 0.5, `after a reload the line's ${key} stays`)
  }
  // A drag of the copy is its own steps (the store collapses them at the release); its undo
  // keeps the line with the objects of the copy, so the paste is still one Ctrl+Z below them.
  posted.length = 0
  for (let press = 0; press < 3; press += 1) await store.undo(BOARD)
  const reverseOps = posted.flatMap((body) => body.ops)
  assert.ok(reverseOps.some((op) => op.type === 'transform'), 'the drags are undone')
  posted.length = 0
  await store.undo(BOARD)
  const removeOps = posted.flatMap((body) => body.ops)
  assert.equal(posted.length, 1, 'one Ctrl+Z sends one batch')
  for (const row of [copyGroup, ...copyMembers, copyLine]) assert.ok(rows.find((item) => item.id === row.id)?.recover_nonce != null, `the copy row ${row.id} is undone`)
  for (const id of [1, 2, 3, 4]) assert.equal(rows.find((row) => row.id === id)?.recover_nonce, null, `the original row ${id} stays`)
  assert.ok(objects().every((node) => node.serverId == null || [1, 2, 3, 4].includes(node.serverId)), 'the canvas keeps only the originals')
  assert.ok(removeOps.every((op) => op.type !== 'insert'), 'the undo creates no object')
  store.closeBoard(BOARD)
  store.stopBoard(BOARD)
} finally {
  globalThis.fetch = originalFetch
}

console.log('copy2 endpoints tests: passed')
