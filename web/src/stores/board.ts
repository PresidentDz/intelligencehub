/**
 * The state of the boards of a page (PRD §6.8).
 *
 * One store holds every board of the open page, keyed by board id, so the preview in the
 * document and the full screen editor work on the same canvas objects. Only one board is in
 * edit mode at a time.
 *
 * Changes are not written directly: every change becomes a canvas operation (PRD §6.2) that
 * is batched and sent to the server. The server sequences the operations and writes them to
 * the database before it answers, so the board survives a reload.
 */

import { computed, isReactive, reactive, ref } from 'vue'
import { defineStore } from 'pinia'
import { ApiError, api, errorMessage } from '../api'
import { nodeFromServer, type BoardNode } from '../board/boardModel'
import {
  applyLocalOp,
  insertOp,
  mergeOps,
  removeOp,
  toWireOps,
  transformOp,
  updateStyleOp,
  updateTextOp,
  type LocalOp,
  type WireOp,
} from '../board/boardOps'

/** Changes are sent in batches of at most this delay (PRD §6.5: 100-200 ms). */
export const OP_FLUSH_DELAY = 150

interface BoardDetailResponse {
  id: number
  pageId: number
  title: string
  theme: string
  opSeq: number
  updatedAt?: string
  nodes: Record<string, unknown>[]
}

interface OpsResponse {
  seq: number
  ops: WireOp[]
  clientIds?: string[]
}

interface BoardDoc {
  id: number
  title: string
  /** The sequence number the next batch has to be based on (PRD §6.2). */
  opSeq: number
  nodes: Map<string, BoardNode>
  /**
   * The id the server gave to every object, kept even after the object was removed from
   * the canvas: an operation that removes an object still has to name it by its id in
   * the database.
   */
  serverIds: Map<string, number>
  loaded: boolean
  loading: boolean
  error: string | null
  pending: LocalOp[]
  sending: boolean
  flushTimer: ReturnType<typeof setTimeout> | undefined
  clientId: string
}

function newClientId(): string {
  return `board-${Math.random().toString(36).slice(2, 10)}`
}

/** A new, empty document of a board. */
function createBoardDoc(boardId: number): BoardDoc {
  return {
    id: boardId,
    title: '',
    opSeq: 0,
    nodes: new Map(),
    serverIds: new Map(),
    loaded: false,
    loading: false,
    error: null,
    pending: [],
    sending: false,
    flushTimer: undefined,
    clientId: newClientId(),
  }
}

export const useBoardStore = defineStore('board', () => {
  const docs = reactive(new Map<number, BoardDoc>())
  /** The board that is currently open in the full screen editor. */
  const activeBoardId = ref<number | null>(null)
  /** The objects selected in the open board. */
  const selection = ref<string[]>([])
  /** The object whose text is being edited, if any. */
  const editingTextId = ref<string | null>(null)
  /** The last save error, shown in the board editor. */
  const saveError = ref<string | null>(null)

  function ensureDoc(boardId: number): BoardDoc {
    const existing = docs.get(boardId)
    if (existing) return existing
    docs.set(boardId, createBoardDoc(boardId))
    // `docs` is a reactive map: reading the document back hands out the reactive proxy
    // of it. The raw object must never leave this function - a write to the raw object
    // bypasses the proxy, and then no view that reads the document is ever notified.
    // The document preview in the page was empty because of exactly that: the first
    // load wrote into the raw document, so the preview never saw the canvas objects.
    const doc = docs.get(boardId)!
    if (import.meta.env.DEV && !isReactive(doc)) {
      // A document that is not reactive fails silently: the data arrives, but no view
      // that reads it is ever updated. A loud error beats an empty preview.
      throw new Error(`画板 ${boardId} 的文档没有经过响应式代理`)
    }
    return doc
  }

  /** The canvas objects of a board, in draw order. */
  function nodesOf(boardId: number): BoardNode[] {
    const doc = docs.get(boardId)
    if (!doc) return []
    return [...doc.nodes.values()].sort((a, b) => a.zIndex - b.zIndex || a.localId.localeCompare(b.localId))
  }

  function nodeById(boardId: number, localId: string): BoardNode | undefined {
    return docs.get(boardId)?.nodes.get(localId)
  }

  /** Loads a board from the server. A board that is already loaded is not fetched again. */
  async function loadBoard(boardId: number, force = false): Promise<void> {
    const doc = ensureDoc(boardId)
    if (doc.loading) return
    if (doc.loaded && !force) return
    doc.loading = true
    doc.error = null
    try {
      const detail = await api.get<BoardDetailResponse>(`/boards/${boardId}`)
      doc.title = detail.title ?? ''
      doc.opSeq = Number(detail.opSeq ?? 0)
      doc.nodes = new Map()
      doc.serverIds = new Map()
      for (const raw of detail.nodes ?? []) {
        const node = nodeFromServer(raw)
        doc.nodes.set(node.localId, node)
        if (node.serverId != null) doc.serverIds.set(node.localId, node.serverId)
      }
      doc.loaded = true
    } catch (e) {
      doc.error = errorMessage(e)
    } finally {
      doc.loading = false
    }
  }

  function nextZIndex(doc: BoardDoc): number {
    let max = -1
    for (const node of doc.nodes.values()) if (node.zIndex > max) max = node.zIndex
    return max + 1
  }

  /** Adds an object to the canvas and records the change as an `insert` operation. */
  function addNode(boardId: number, node: BoardNode): void {
    const doc = ensureDoc(boardId)
    doc.nodes.set(node.localId, node)
    queueOp(doc, insertOp(node))
  }

  /** Moves or resizes an object; only the changed fields are sent (PRD §6.4). */
  function patchNode(
    boardId: number,
    localId: string,
    patch: Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation'>>,
  ): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node) return
    Object.assign(node, patch)
    queueOp(doc, transformOp(localId, patch))
  }

  function setNodeText(boardId: number, localId: string, text: string): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node || node.text === text) return
    node.text = text
    queueOp(doc, updateTextOp(localId, text))
  }

  function setNodeStyle(boardId: number, localId: string, style: Record<string, unknown>): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node) return
    node.style = { ...node.style, ...(style as BoardNode['style']) }
    queueOp(doc, updateStyleOp(localId, style))
  }

  function removeNodes(boardId: number, localIds: string[]): void {
    const doc = ensureDoc(boardId)
    const existing = localIds.filter((localId) => doc.nodes.has(localId))
    if (!existing.length) return
    for (const localId of existing) doc.nodes.delete(localId)
    queueOp(doc, removeOp(existing))
  }

  function queueOp(doc: BoardDoc, op: LocalOp): void {
    const last = doc.pending[doc.pending.length - 1]
    if (last && last.type === op.type && last.localId === op.localId && op.type !== 'insert') {
      doc.pending[doc.pending.length - 1] = mergeOps(last, op)
    } else {
      doc.pending.push(op)
    }
    scheduleFlush(doc)
  }

  function scheduleFlush(doc: BoardDoc): void {
    if (doc.flushTimer) return
    doc.flushTimer = setTimeout(() => {
      doc.flushTimer = undefined
      void flush(doc)
    }, OP_FLUSH_DELAY)
  }

  /** An operation can only be sent once the server knows the object it is about. */
  function isReady(doc: BoardDoc, op: LocalOp): boolean {
    if (op.type === 'insert') return true
    if (op.type === 'remove') {
      const ids = (op.payload.nodeIds as string[] | undefined ?? [])
      return ids.length > 0 && ids.every((localId) => serverIdOf(doc, localId) != null)
    }
    return serverIdOf(doc, op.localId) != null
  }

  /** The id of an object in the database, `null` while the server has not answered yet. */
  function serverIdOf(doc: BoardDoc, localId: string): number | null {
    return doc.serverIds.get(localId) ?? doc.nodes.get(localId)?.serverId ?? null
  }

  /**
   * Takes the operations that can be sent. Operations about an object the server does not
   * know yet stay pending until the matching insert has been answered.
   */
  function takeReadyOps(doc: BoardDoc): LocalOp[] {
    const ready: LocalOp[] = []
    const blocked: LocalOp[] = []
    const at = new Map<string, number>()
    for (const op of doc.pending) {
      if (!isReady(doc, op)) {
        blocked.push(op)
        continue
      }
      const key = `${op.type}:${op.localId}`
      const index = at.get(key)
      if (index != null && op.type !== 'insert') {
        ready[index] = mergeOps(ready[index], op)
      } else {
        at.set(key, ready.length)
        ready.push(op)
      }
    }
    doc.pending = blocked
    return ready
  }

  /** Sends the pending operations of a board to the server. */
  async function flush(doc: BoardDoc): Promise<void> {
    if (doc.sending) return
    const batch = takeReadyOps(doc)
    if (!batch.length) return
    const wire = toWireOps(batch, (localId) => serverIdOf(doc, localId))
    if (!wire.length) return
    doc.sending = true
    saveError.value = null
    try {
      const result = await api.post<OpsResponse>(`/boards/${doc.id}/ops`, {
        baseSeq: doc.opSeq,
        clientId: doc.clientId,
        ops: wire,
      })
      doc.opSeq = Number(result.seq ?? doc.opSeq)
      applyServerOps(doc, result.ops ?? [])
    } catch (e) {
      // The batch was not applied, so it goes back to the front of the queue.
      doc.pending = [...batch, ...doc.pending]
      if (e instanceof ApiError && e.status === 409) {
        // The server moved on; the whole board has to be reloaded (PRD §6.2).
        await reload(doc)
      } else {
        saveError.value = errorMessage(e)
      }
    } finally {
      doc.sending = false
      if (doc.pending.length) scheduleFlush(doc)
    }
  }

  /** Reads the server ids the answer carries and remembers them for the objects. */
  function applyServerOps(doc: BoardDoc, ops: WireOp[]): void {
    for (const op of ops) {
      if (op.type !== 'insert') continue
      const payload = op.payload as { node?: { id?: number }; clientNodeId?: number } | undefined
      const serverId = Number(payload?.node?.id)
      const clientNodeId = Number(payload?.clientNodeId)
      if (!Number.isFinite(serverId)) continue
      for (const node of doc.nodes.values()) {
        if (node.tempId != null && node.tempId === clientNodeId) {
          node.serverId = serverId
          node.tempId = null
          doc.serverIds.set(node.localId, serverId)
          break
        }
      }
    }
  }

  /**
   * Reloads the whole board and replays the operations the server has not accepted. The
   * local ids of stored objects are derived from the server id, so pending operations about
   * them still match after the reload.
   */
  async function reload(doc: BoardDoc): Promise<void> {
    try {
      const detail = await api.get<BoardDetailResponse>(`/boards/${doc.id}`)
      doc.title = detail.title ?? ''
      doc.opSeq = Number(detail.opSeq ?? 0)
      const pending = doc.pending
      doc.nodes = new Map()
      doc.serverIds = new Map()
      for (const raw of detail.nodes ?? []) {
        const node = nodeFromServer(raw)
        doc.nodes.set(node.localId, node)
        if (node.serverId != null) doc.serverIds.set(node.localId, node.serverId)
      }
      doc.pending = []
      for (const op of pending) {
        applyLocalOp(doc.nodes, op, () => nextZIndex(doc))
        queueOp(doc, op)
      }
      doc.loaded = true
    } catch (e) {
      saveError.value = errorMessage(e)
    }
  }

  /** Sends everything that is pending right now, e.g. before the page is closed. */
  async function flushNow(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    if (doc.flushTimer) {
      clearTimeout(doc.flushTimer)
      doc.flushTimer = undefined
    }
    await flush(doc)
  }

  /**
   * Reads a board from the server again and replays the operations that are still pending.
   * Used when somebody else changed the board (PRD §6.4, the `board-ops` message of the
   * live channel).
   */
  async function reloadBoard(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    await reload(doc)
  }

  function openBoard(boardId: number): void {
    activeBoardId.value = boardId
    selection.value = []
    editingTextId.value = null
  }

  function closeBoard(boardId: number): void {
    const doc = docs.get(boardId)
    if (doc?.flushTimer) clearTimeout(doc.flushTimer)
    if (doc) doc.flushTimer = undefined
    if (activeBoardId.value === boardId) activeBoardId.value = null
    selection.value = []
    editingTextId.value = null
  }

  const selectedNodes = computed(() => {
    const boardId = activeBoardId.value
    if (boardId == null) return []
    return selection.value
      .map((localId) => docs.get(boardId)?.nodes.get(localId))
      .filter((node): node is BoardNode => !!node)
  })

  return {
    docs,
    activeBoardId,
    selection,
    editingTextId,
    saveError,
    ensureDoc,
    nodesOf,
    nodeById,
    loadBoard,
    addNode,
    patchNode,
    setNodeText,
    setNodeStyle,
    removeNodes,
    flush,
    flushNow,
    reloadBoard,
    openBoard,
    closeBoard,
    selectedNodes,
  }
})
