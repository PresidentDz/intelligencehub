/**
 * Section store flows (PRD board-section-and-exit-view F-7..F-12, F-16): creating a section
 * absorbs existing objects, moving a section moves its descendants in one undo step,
 * reparent in / out, delete (subtree) vs 移除分区 and their undo / redo, copy and paste of a
 * section subtree. The store runs against a small in-memory fake server (the wire ops are
 * checked as written).
 */
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { useBoardStore } from '../stores/board'
import { createSectionNode, descendantIds, owningSectionOf } from './boardSection'
import { makeClipboard, planPaste, pasteOps, COPY_OFFSET } from './BoardCopyPaste'
import type { WireOp } from './boardOps'

interface Row {
  id: number; parentId: number | null; type: string; subtype: string
  x: number; y: number; width: number; height: number; zIndex: number
  text: string; style: Record<string, unknown>; data: Record<string, unknown>
}

function fakeServer(initial: Row[]) {
  const rows: Row[] = initial.map((row) => ({ ...row, style: { ...row.style }, data: { ...row.data } }))
  const posts: WireOp[][] = []
  let nextRow = 100
  const resolve = (value: unknown, created: Map<number, number>): number | null => {
    const id = Number(value)
    if (!Number.isFinite(id)) return null
    if (created.has(id)) return created.get(id)!
    if (id < 0) return created.has(-id) ? created.get(-id)! : null
    return id > 0 ? id : null
  }
  const apply = (ops: WireOp[]) => {
    const created = new Map<number, number>()
    const answers: Record<string, unknown>[] = []
    for (const op of ops) if (op.type === 'insert') {
      nextRow += 1
      const node = op.payload.node as Record<string, unknown>
      const client = Number(op.payload.clientNodeId ?? node.id)
      created.set(client, nextRow)
      if (Number.isFinite(client)) created.set(-client, nextRow)
      let parentId = node.parentId == null ? null : resolve(node.parentId, created)
      if (parentId == null && node.parentId != null && Number(node.parentId) > 0) parentId = Number(node.parentId)
      const row: Row = {
        id: nextRow, parentId, type: String(node.type ?? 'shape'), subtype: String(node.subtype ?? ''),
        x: Number(node.x ?? 0), y: Number(node.y ?? 0), width: Number(node.width ?? 0), height: Number(node.height ?? 0),
        zIndex: Number(node.zIndex ?? 0), text: String(node.text ?? ''),
        style: { ...(node.style as Record<string, unknown> ?? {}) }, data: { ...(node.data as Record<string, unknown> ?? {}) },
      }
      rows.push(row)
      const answer: Record<string, unknown> = { opId: op.opId, type: 'insert', nodeId: row.id, payload: { node: { ...node, id: row.id } } }
      if (Number.isFinite(client)) (answer.payload as Record<string, unknown>).clientNodeId = client
      if (op.payload.restoreLocalId != null) (answer.payload as Record<string, unknown>).restoreLocalId = op.payload.restoreLocalId
      answers.push(answer)
    }
    for (const op of ops) {
      if (op.type === 'insert') continue
      const payload = (op.payload ?? {}) as Record<string, unknown>
      if (op.type === 'reparent') {
        const parentId = payload.parentId == null ? null : resolve(payload.parentId, created)
        const members = (payload.memberIds as number[] ?? []).map((id) => resolve(id, created))
        for (const id of members) {
          const row = rows.find((item) => item.id === id)
          if (!row) continue
          if (row.type === 'section') return { error: '分区不能嵌套' }
          row.parentId = parentId
        }
        answers.push({ opId: op.opId, type: 'reparent', payload: { parentId, memberIds: members } })
        continue
      }
      if (op.type === 'remove') {
        const ids = (payload.nodeIds as number[] ?? []).map((id) => resolve(id, created)).filter((id): id is number => id != null)
        const roots = new Set(ids)
        let changed = true
        while (changed) {
          changed = false
          for (const row of rows) {
            if (row.parentId != null && (roots.has(row.parentId) || roots.has(-row.parentId)) && !ids.includes(row.id)) { ids.push(row.id); changed = true }
          }
        }
        for (const id of ids) {
          const at = rows.findIndex((row) => row.id === id)
          if (at >= 0) rows.splice(at, 1)
        }
        answers.push({ opId: op.opId, type: 'remove', payload: { nodeIds: ids } })
        continue
      }
      const row = rows.find((item) => item.id === op.nodeId)
      if (row) {
        if (op.type === 'transform') {
          for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) if (payload[key] != null) (row as unknown as Record<string, unknown>)[key] = payload[key]
        } else if (op.type === 'updateData') {
          row.data = { ...row.data, ...(payload.data as Record<string, unknown> ?? {}) }
          for (const key of payload.remove as string[] ?? []) delete row.data[key]
        } else if (op.type === 'reorder') {
          row.zIndex = Number(payload.zIndex ?? row.zIndex)
        } else if (op.type === 'updateStyle') {
          row.style = { ...row.style, ...(payload.style as Record<string, unknown> ?? {}) }
        }
      }
      answers.push({ opId: op.opId, type: op.type, nodeId: op.nodeId, payload })
    }
    return { answers }
  }
  return { rows, posts, apply }
}

async function withServer(initial: Row[], body: (server: ReturnType<typeof fakeServer>, store: ReturnType<typeof useBoardStore>) => Promise<void>) {
  const server = fakeServer(initial)
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/ops') && init?.method === 'POST') {
      const request = JSON.parse(String(init.body))
      server.posts.push(request.ops)
      const result = server.apply(request.ops as WireOp[])
      if ('error' in result) return new Response(JSON.stringify({ error: result.error }), { status: 400, headers: { 'Content-Type': 'application/json' } })
      return new Response(JSON.stringify({ seq: request.baseSeq + request.ops.length, ops: result.answers }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return new Response(JSON.stringify({ id: 1, title: '', opSeq: 0, nodes: server.rows.map((row) => ({ ...row })) }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  try {
    setActivePinia(createPinia())
    const store = useBoardStore()
    await store.loadBoard(1)
    await body(server, store)
    store.stopBoard(1)
  } finally {
    globalThis.fetch = originalFetch
  }
}

const shapeRow = (id: number, x: number, y: number, parentId: number | null = null): Row => ({
  id, parentId, type: 'shape', subtype: 'rect', x, y, width: 100, height: 60, zIndex: id, text: '', style: {}, data: {},
})
const settle = async (store: ReturnType<typeof useBoardStore>) => {
  await store.flush(store.docs.get(1)!)
  await store.flushNow(1).catch(() => undefined)
}

// 1. Create a section: absorbed object becomes a child; server row points at the section row;
//    canvas child link is updated to the section's row after the insert answer.
await withServer([shapeRow(1, 40, 40), shapeRow(2, 900, 900)], async (server, store) => {
  const node = createSectionNode(0, 0, 10, { width: 400, height: 300 })
  store.addSection(1, node, ['srv1'])
  await settle(store)
  const doc = store.docs.get(1)!
  const section = doc.nodes.get(node.localId)!
  assert.equal(section.type, 'section')
  assert.equal(doc.nodes.get('srv1')!.parentId, section.serverId, 'child linked to the section row')
  const serverSection = server.rows.find((row) => row.type === 'section')!
  const serverChild = server.rows.find((row) => row.id === 1)!
  assert.equal(serverChild.parentId, serverSection.id, 'server child parent_id = section row')
  assert.equal(server.rows.find((row) => row.id === 2)!.parentId, null, 'object outside the section untouched')
  const kinds = server.posts.flat().map((op) => op.type)
  assert.deepEqual(kinds, ['insert', 'reparent'])
  assert.equal(owningSectionOf([...doc.nodes.values()], 'srv1')?.localId, node.localId)
  // Move the section: beginGesture + patch section and child; one undo restores both.
  store.beginGesture(1)
  store.patchNodes(1, [
    { localId: node.localId, patch: { x: 100, y: 60 } },
    { localId: 'srv1', patch: { x: 140, y: 100 } },
  ], true)
  store.endGesture(1)
  await settle(store)
  assert.equal(store.nodeById(1, node.localId)!.x, 100)
  assert.equal(store.nodeById(1, 'srv1')!.x, 140)
  await store.undo(1)
  assert.equal(store.nodeById(1, node.localId)!.x, 0, 'one undo restores the section')
  assert.equal(store.nodeById(1, 'srv1')!.x, 40, 'one undo restores the child')
  await store.redo(1)
  assert.equal(store.nodeById(1, node.localId)!.x, 100, 'redo moves the section again')
  assert.equal(store.nodeById(1, 'srv1')!.x, 140, 'redo moves the child again')
  // Drag the child out and back: one reparent each, undo restores the old parent.
  store.reparentMembers(1, ['srv1'], null)
  await settle(store)
  assert.equal(store.nodeById(1, 'srv1')!.parentId, null)
  assert.equal(server.rows.find((row) => row.id === 1)!.parentId, null)
  await store.undo(1)
  await settle(store)
  assert.equal(store.nodeById(1, 'srv1')!.parentId, serverSection.id, 'undo returns the child into the section')
  assert.equal(server.rows.find((row) => row.id === 1)!.parentId, serverSection.id)
})

// 2. 移除分区: only the frame disappears, children become top level; undo restores section +
//    ownership. 删除: section and descendants disappear; undo restores the whole subtree.
await withServer([
  { id: 10, parentId: null, type: 'section', subtype: 'section', x: 0, y: 0, width: 400, height: 300, zIndex: 1, text: '', style: {}, data: { title: '分区' } },
  shapeRow(11, 40, 40, 10),
  shapeRow(12, 80, 80, 10),
], async (server, store) => {
  store.removeSection(1, 'srv10', 'remove')
  await settle(store)
  assert.equal(store.nodeById(1, 'srv10'), undefined, 'section frame removed')
  assert.equal(store.nodeById(1, 'srv11')!.parentId, null)
  assert.equal(store.nodeById(1, 'srv12')!.parentId, null)
  assert.equal(server.rows.some((row) => row.type === 'section'), false)
  assert.ok(server.rows.every((row) => row.parentId == null))
  await store.undo(1)
  await settle(store)
  const restored = store.nodeById(1, 'srv10')!
  assert.equal(restored.type, 'section')
  const restoredRow = server.rows.find((row) => row.type === 'section')!
  assert.equal(store.nodeById(1, 'srv11')!.parentId, restoredRow.id)
  assert.equal(store.nodeById(1, 'srv12')!.parentId, restoredRow.id)
  assert.ok(server.rows.filter((row) => row.type === 'shape').every((row) => row.parentId === restoredRow.id))
  // Now delete the section with its subtree and undo it.
  const sectionLocal = restored.localId
  const before = server.rows.length
  store.removeSection(1, sectionLocal, 'delete')
  await settle(store)
  assert.equal(server.rows.length, before - 3, 'subtree removed on the server')
  assert.equal(store.nodesOf(1).length, 0)
  await store.undo(1)
  await settle(store)
  const backSection = server.rows.find((row) => row.type === 'section')!
  assert.equal(backSection.parentId, null)
  const backChildren = server.rows.filter((row) => row.type === 'shape')
  assert.equal(backChildren.length, 2, 'both children restored')
  assert.ok(backChildren.every((row) => row.parentId === backSection.id), 'parent chain restored')
  assert.equal(store.nodesOf(1).filter((node) => node.type === 'shape').length, 2)
  const localSection = store.nodesOf(1).find((node) => node.type === 'section')!
  assert.deepEqual(descendantIds(store.nodesOf(1), localSection.localId).sort(), ['srv11', 'srv12'])
  await store.redo(1)
  await settle(store)
  assert.equal(server.rows.length, 0, 'redo removes the subtree again')
})

// 3. Copy / paste a section subtree through the store: fresh ids, children under the new
//    section, one undo removes the copy and leaves the original.
await withServer([
  { id: 20, parentId: null, type: 'section', subtype: 'section', x: 100, y: 100, width: 400, height: 300, zIndex: 2, text: '', style: {}, data: { title: '分区' } },
  shapeRow(21, 140, 140, 20),
  shapeRow(22, 180, 180, 20),
], async (server, store) => {
  const nodes = store.nodesOf(1)
  const clip = makeClipboard(1, nodes, ['srv20'])!
  assert.equal(clip.items.length, 3)
  const plan = planPaste(clip, COPY_OFFSET)
  store.enqueueOps(1, pasteOps(plan))
  await settle(store)
  const sections = store.nodesOf(1).filter((node) => node.type === 'section')
  assert.equal(sections.length, 2)
  const original = sections.find((node) => node.serverId === 20)!
  const copy = sections.find((node) => node.serverId !== 20)!
  assert.equal(copy.x, original.x + 24)
  assert.equal(copy.y, original.y + 24)
  assert.ok(copy.zIndex > original.zIndex)
  const copyChildren = store.nodesOf(1).filter((node) => node.type === 'shape' && node.parentId === copy.serverId)
  assert.equal(copyChildren.length, 2, 'copied children point at the copied section row')
  assert.ok(server.rows.filter((row) => row.type === 'shape' && row.parentId === copy.serverId).length === 2)
  const origChildren = store.nodesOf(1).filter((node) => node.parentId === 20)
  assert.equal(origChildren.length, 2, 'original children untouched')
  await store.undo(1)
  await settle(store)
  assert.equal(store.nodesOf(1).filter((node) => node.type === 'section').length, 1)
  assert.equal(store.nodesOf(1).filter((node) => node.type === 'shape').length, 2)
  assert.equal(store.nodesOf(1).filter((node) => node.type === 'section').length, 1)
})

console.log('boardSection store: add/absorb, move+undo, reparent, remove vs delete+undo/redo, paste ok')
