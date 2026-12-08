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
 *
 * Undo / redo (PRD F-16) records the ops of each user action here, next to the objects:
 * - `beginGesture` opens a step; every op recorded until `endGesture` joins it, so one drag
 *   is one step however many pointer moves it took.
 * - `undo` sends the inverse of the last step through the same queue as a user change; the
 *   objects it restores keep the local id of the step, so `redo` can draw them again.
 * - Any change that belongs to no open step (an insert, a delete, a layer command, a colour)
 *   drops the redo list.
 */
import { computed, isReactive, reactive, ref, toRaw, watchEffect } from 'vue'
import { defineStore } from 'pinia'
import { ApiError, api, errorMessage } from '../api'
import {
  createGroupNode,
  newTempId,
  boundaryLine,
  connectorEnds,
  nodeFromServer,
  selectionBoxOf,
  unionBox,
  type BoardNode,
} from '../board/boardModel'
import {
  insertOp,
  mergeOps,
  nodeFromPayload,
  newClientNodeId,
  removeOp,
  reorderOp,
  toWireOps,
  applyLocalOp,
  transformOp,
  updateDataOp,
  updateStyleOp,
  updateTextOp,
  type LocalOp,
  type StepRef,
  type WireOp,
} from '../board/boardOps'

/** Changes are sent in batches of at most this delay (PRD §6.5: 100-200 ms). */
export const OP_FLUSH_DELAY = 150

/** The client id a lone member points at before its server row exists (`-tempId`). */
function negate(tempId: number | null): number | null {
  return tempId == null ? null : -tempId
}

/** The steps a board remembers. The oldest one is dropped when the list is full. */
export const HISTORY_LIMIT = 100

export interface HistoryStep {
  step: StepRef
  forward: LocalOp[]
  inverse: LocalOp[]
  /** The local ids this step brought back (undo of a remove, redo of an insert). */
  restored?: string[]
  /**
   * The copies, by local id, used when this step is predicted again without a reload. They
   * are always plain (never reactive) objects: an answer that gives a restored object its
   * new row writes into them, and that must not change any reactive state the editor reads.
   */
  copies?: Record<string, BoardNode>
  /**
   * The inverse the step was created with, when it has to name rows that exist only now
   * (the undo of a remove: its insert carries the row id of the removed object).
   */
  plannedInverse?: LocalOp[]
  /**
   * The rows a step removed (an ungroup removes the row of its group): a reload that still
   * finds such a row on the server drops it there, so the board does not show a group its
   * members have left (PRD AC-16).
   */
  removedRows?: number[]
}

export interface BoardHistory {
  undo: HistoryStep[]
  redo: HistoryStep[]
}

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
  /** The pending ops the server accepted, keyed by the client id of their op. */
  sent: Map<string, LocalOp>
  /** The step whose ops are still being sent: its inverse waits for them. */
  sendingSteps: Set<number>
  sending: boolean
  /** Bumped on every change of the objects; the canvas redraws for it. */
  revision: number
  /** A pending flush; null when none is scheduled (an unset field would be lost through Pinia). */
  flushTimer: ReturnType<typeof setTimeout> | null
  clientId: string
  history: BoardHistory
  /** The step opened by `beginGesture`, `null` between user actions. */
  openStep: HistoryStep | null
  /** Set while undo / redo replays a step, so the replay does not change the history. */
  replaying: boolean
  /** Restored copies, by local id, of steps whose restore is still being sent. */
  restoreCopies: Map<string, BoardNode>
  opCount: number
  gestureId: number
}

/**
 * The undo history of a document, outside the reactive proxy. Pinia does not keep a plain
 * array that is assigned into `reactive` in place (reads became stale after undo); the
 * history only changes through explicit commands, so it needs no reactivity - the editor
 * re-renders its buttons from `historyCounts`.
 */
const histories = new WeakMap<BoardDoc, BoardHistory>()
/**
 * The rows every group object was drawn from, by document. A member's `parentId` is the row
 * of its group; the object of that row is found here even when the store has since renamed
 * the group's local id (the selection a reload made, a restored copy).
 */
/** The gesture of a drag that has not been stored yet, by board. */
const dragPreviews = new Map<number, { localId: string; patch: { x?: number; y?: number } }[]>()
/** The flush timer of each document, by its raw object (a document has at most one). */
const flushTimers = new WeakMap<BoardDoc, ReturnType<typeof setTimeout>>()
/** When the current quote (`opSeq`) was taken from the server, by document. */
const serverQuotes = new WeakMap<BoardDoc, number>()

/**
 * Quotes from the server outlive a suspicious timer field (a `Map` read over a reactive
 * document can answer `undefined`): the store keeps this timestamp in a plain map. A quote
 * older than the saved one fails the validation the server runs for it, so it is refreshed.
 */
const SERVER_QUOTE_MS = 30_000

function armTimer(doc: BoardDoc, run: () => void, timers: WeakMap<BoardDoc, ReturnType<typeof setTimeout>>): void {
  const rawKey = (doc as unknown as { $raw?: BoardDoc }).$raw ?? doc
  if (timers.has(rawKey)) return
  const timer = setTimeout(() => {
    timers.delete(rawKey)
    run()
  }, OP_FLUSH_DELAY)
  timers.set(rawKey, timer)
}

function cancelTimer(doc: BoardDoc, timers: WeakMap<BoardDoc, ReturnType<typeof setTimeout>>): void {
  const rawKey = (doc as unknown as { $raw?: BoardDoc }).$raw ?? doc
  const timer = timers.get(rawKey)
  if (timer) clearTimeout(timer)
  timers.delete(rawKey)
}

function historyOf(doc: BoardDoc): BoardHistory {
  const raw = toRaw(doc)
  // Pinia's own proxy of a plain object does not let a read see later writes through
  // `toRaw`; `$raw` is the object that was assigned and stays the same on every read.
  const key = ((doc as unknown as { $raw?: BoardDoc }).$raw ?? raw) as BoardDoc
  let history = histories.get(key)
  if (!history) {
    history = (key as unknown as { history?: BoardHistory }).history ?? { undo: [], redo: [] }
    histories.set(key, history)
  }
  return history
}

/** The step a gesture is recording, outside the reactive proxy (see `historyOf`). */
const openSteps = new WeakMap<BoardDoc, HistoryStep>()

type TransformPatch = Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'zIndex'>>

function newClientId(): string {
  return `board-${Math.random().toString(36).slice(2, 10)}`
}

/** A new, empty document of a board. */
function createBoardDoc(boardId: number): BoardDoc {
  const doc: BoardDoc = {
    id: boardId,
    title: '',
    opSeq: 0,
    // A shallow reactive map, shared for the life of the document: `set` and `delete` of
    // an object (an undo, a redo) are then seen by every view that reads the objects, and
    // the object itself stays a plain object (the canvas and the history write into it).
    nodes: new Map<string, BoardNode>(),
    serverIds: new Map(),
    loaded: false,
    loading: false,
    error: null,
    pending: [],
    sent: new Map(),
    sendingSteps: new Set(),
    sending: false,
    revision: 0,
    flushTimer: null,
    clientId: newClientId(),
    history: { undo: [], redo: [] },
    openStep: null,
    replaying: false,
    restoreCopies: new Map(),
    opCount: 0,
    gestureId: 0,
  }
  // Pinia wraps an object assigned into `reactive` as a plain object (and keeps a stale
  // copy of some of its fields); these stay outside the proxy. `toRaw` reads them.
  return doc
}

export const useBoardStore = defineStore('board', () => {
  const docs = reactive(new Map<number, BoardDoc>())
  /** The board that is currently open in the full screen editor. */
  const activeBoardId = ref<number | null>(null)
  const historyVersion = ref(0)
  /** The undo / redo sizes, refreshed whenever the history changes; the buttons read them. */
  const historyCounts = ref({ undo: 0, redo: 0 })
  /**
   * The history the buttons draw, as a plain value replaced on every change. The editor
   * copies it into its own `ref`, so the buttons never render inside a store effect that
   * could run while an undo / redo is still unwinding.
   */
  const historyView = ref({ undo: 0, redo: 0, version: 0 })
  /**
   * What the editor's two buttons render. A `watchEffect` lives in the store, so it runs
   * when the store is used and not as part of the editor's render; it only reads the
   * version counter and the history of the open board.
   */
  const undoCount = ref(0)
  const redoCount = ref(0)
  watchEffect(() => {
    void historyVersion.value
    const boardId = activeBoardId.value
    const doc = boardId == null ? undefined : docs.get(boardId)
    if (!doc) {
      undoCount.value = 0
      redoCount.value = 0
      return
    }
    undoCount.value = historyOf(doc).undo.length
    redoCount.value = historyOf(doc).redo.length
  })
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
    const doc = docs.get(boardId)!
    if (import.meta.env.DEV && !isReactive(doc)) {
      // A document that is not reactive fails silently: the data arrives, but no view
      // that reads it is ever updated. A loud error beats an empty preview.
      throw new Error(`画板 ${boardId} 的文档没有经过响应式代理`)
    }
    return doc
  }

  function replaceNodes(doc: BoardDoc, nodes: BoardNode[]): void {
    // A new map, assigned: the clear and the re-fill are then one change the views can see.
    doc.nodes = new Map()
    doc.serverIds = new Map()
    for (const node of nodes) {
      doc.nodes.set(node.localId, node)
      if (node.serverId != null) rememberRow(doc, node.localId, node.serverId)
    }
  }

  /** The canvas objects of a board, in draw order. */
  function nodesOf(boardId: number): BoardNode[] {
    const doc = docs.get(boardId)
    if (!doc) return []

    // Undo and redo change the map itself (set / delete), which a plain Map cannot report
    // to the views: reading the revision makes every caller depend on it.
    void doc.revision
    return [...doc.nodes.values()].sort((a, b) => a.zIndex - b.zIndex || a.localId.localeCompare(b.localId))
  }

  function nodeById(boardId: number, localId: string): BoardNode | undefined {
    return docs.get(boardId)?.nodes.get(localId)
  }

  /** The id of an object in the database, `null` while the server has not answered yet. */
  function serverIdOf(doc: BoardDoc, localId: string): number | null {
    return doc.serverIds.get(localId) ?? doc.nodes.get(localId)?.serverId ?? null
  }


  /** Remembers the row of an object, in the document and in the plain map the reads use. */
  function rememberRow(doc: BoardDoc, localId: string, serverId: number): void {
    doc.serverIds.set(localId, serverId)
  }


  /**
   * A group keeps its temp id once its row is answered: the members of a group made on the
   * canvas are linked by the negated temp id and only `attachGroupMembers` moves them to the
   * row, so a copy taken in between must still find them (B part, copy / paste of a group).
   */
  function keepTempAlias(node: BoardNode): number | null {
    return node.type === 'group' && node.tempId != null && node.tempId < 0 ? node.tempId : null
  }

  /** A group's insert was answered: members linked by its temp id now link by its row. */
  function syncGroupMembers(doc: BoardDoc, node: BoardNode): void {
    if (node.type !== 'group' || node.serverId == null) return
    for (const member of doc.nodes.values()) {
      if (member.parentId === -node.serverId) member.parentId = node.serverId
    }
  }

  /** A group answer: the members of its `group` op take the row of the group's insert. */
  function attachGroupMembers(doc: BoardDoc, ops: WireOp[], sent: WireOp[]): void {
    for (const op of ops) {
      if (op.type === 'ungroup') {
        // A group's undo: its row stayed on the server, so the group is drawn back here, as
        // the answer names the row the members were attached to (AC-16).
        drawBackDetachedGroup(doc, sent, op)
        continue
      }
      if (op.type !== 'group') continue
      const source = sent.find((item) => item.opId === op.opId)
      if (!source) continue
      const parentId = Number((op.payload as { parentId?: number } | undefined)?.parentId)
      const members = source.payload.memberIds as string[] | undefined ?? []
      if (!Number.isFinite(parentId)) continue
      for (const memberId of members) {
        const member = doc.nodes.get(memberId)
        if (!member) continue
        if (member.parentId === parentId || (member.parentId != null && member.parentId < 0)) member.parentId = parentId
      }
    }
  }

  /** Draws a group back after an ungroup that only detached it (see `ungroupNodes`). */
  function drawBackDetachedGroup(doc: BoardDoc, sent: WireOp[], op: WireOp): void {
    // `sent` holds the local op of every wire op, and its `prior` keeps the copy the detached
    // group is drawn from.
    const source = sent.find((item) => item.opId === op.opId) as LocalOp | undefined
    const key = String(source?.prior?.copy ?? '')
    const copy = key ? doc.restoreCopies.get(key) ?? doc.nodes.get(key) : null
    if (!copy || copy.type !== 'group') return
    const parentId = Number((op.payload as { parentId?: unknown } | undefined)?.parentId)
    const members = source?.payload.memberIds as string[] | undefined ?? []
    const localId = copy.localId
    if (doc.nodes.has(localId)) return
    const restored = cloneNode(copy, localId)
    restored.parentId = null
    restored.serverId = Number.isFinite(parentId) ? parentId : copy.serverId
    doc.nodes.set(localId, restored)
    for (const memberId of members) {
      const member = doc.nodes.get(memberId)
      if (member) member.parentId = restored.serverId
    }
  }

  function scheduleFlush(doc: BoardDoc): void {
    armTimer(doc, () => void flush(doc), flushTimers)
  }

  /** Cancels the pending flush of the document (see `scheduleFlush`). */
  function cancelFlush(doc: BoardDoc): void {
    cancelTimer(doc, flushTimers)
    doc.flushTimer = null
  }

  async function reload(doc: BoardDoc): Promise<void> {
    try {
      const detail = await api.get<BoardDetailResponse>(`/boards/${doc.id}`)
      doc.title = detail.title ?? ''
      doc.opSeq = Number(detail.opSeq ?? 0)
      serverQuotes.set(((doc as unknown as { $raw?: BoardDoc }).$raw ?? doc), Date.now())
      const pending = doc.pending
      replaceNodes(doc, (detail.nodes ?? []).map((raw) => nodeFromServer(raw)))
      doc.pending = []
      for (const op of pending) {
        applyLocal(doc, op)
        doc.pending.push(op)
      }
      // The local ids of the steps were derived from rows: the same object has the same key.
      for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
        for (const op of step.forward) op.localId = localIdOfRow(doc, rowOf(doc, op.localId)) ?? op.localId
      }
      doc.loaded = true
      doc.revision += 1
      if (doc.pending.length) scheduleFlush(doc)
    } catch (e) {
      saveError.value = errorMessage(e)
    }
  }

  /** Sends everything that is pending right now, e.g. before the page is closed. */
  async function flushNow(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    cancelFlush(doc)
    await flush(doc)
  }

  function localIdOfRow(doc: BoardDoc, rowId: number | null): string | null {
    if (rowId == null) return null
    for (const [localId, id] of doc.restoreCopies) if (id.serverId === rowId) return localId
    for (const node of doc.nodes.values()) if (node.serverId === rowId) return node.localId
    for (const [localId, id] of doc.serverIds) if (id === rowId) return localId
    return null
  }

  function rowOf(doc: BoardDoc, localId: string): number | null {
    const node = doc.nodes.get(localId)
    // A remembered row wins over the temp id: an object removed right after its insert was
    // answered still names its real row in the undo.
    if (node) return node.serverId ?? doc.serverIds.get(localId) ?? (node.tempId != null ? -node.tempId : null) ?? null
    return doc.serverIds.get(localId) ?? null
  }

  function rowsOf(doc: BoardDoc, localId: string): number[] {
    const node = doc.nodes.get(localId)
    if (node?.serverId != null) return [node.serverId]
    const id = doc.serverIds.get(localId)
    return id != null ? [id] : []
  }

  function cloneNode(node: BoardNode, localId = node.localId): BoardNode {
    return toRaw({ ...node, localId, style: JSON.parse(JSON.stringify(node.style ?? {})), data: JSON.parse(JSON.stringify(node.data ?? {})) })
  }

  function cloneNodePayload(payload: Record<string, unknown>, localId: string): BoardNode {
    const removed = { ...payload }
    delete removed.localId
    return toRaw({ ...nodeFromPayload(localId, removed), style: JSON.parse(JSON.stringify(payload.style ?? {})), data: JSON.parse(JSON.stringify(payload.data ?? {})) })
  }

  function newStep(): HistoryStep {
    return { step: { id: 0 }, forward: [], inverse: [] }
  }

  function nextZIndex(doc: BoardDoc): number {
    let max = 0
    for (const node of doc.nodes.values()) if (node.zIndex > max) max = node.zIndex
    return max + 1
  }

  function beginGesture(boardId: number): void {
    const doc = ensureDoc(boardId)
    if (openSteps.has(toRaw(doc))) return
    doc.gestureId += 1
    openSteps.set(toRaw(doc), { step: { id: doc.gestureId }, forward: [], inverse: [] })
  }

  /** Closes the open step. A gesture that changed nothing leaves no step. */
  function endGesture(boardId: number): void {
    const doc = docs.get(boardId)
    const open = doc ? openSteps.get(toRaw(doc)) : undefined
    if (!doc || !open) return
    const step = open
    openSteps.delete(toRaw(doc))
    if (!step.forward.length) return
    // The gesture sent its moves as they came; the step keeps one op per object for undo
    // and redo, with the prior of its first move.
    const collapsed = new Map<string, LocalOp>()
    for (const op of step.forward) {
      if (op.type === 'insert' || op.type === 'remove' || op.type === 'group' || op.type === 'ungroup') {
        collapsed.set(`${op.type}:${op.opId}`, op)
        continue
      }
      const key = `${op.type}:${op.localId}`
      const previous = collapsed.get(key)
      const merged = previous ? mergeOps(previous, op) : op
      if (previous?.prior && !merged.prior) merged.prior = previous.prior
      collapsed.set(key, merged)
    }
    step.forward = [...collapsed.values()]
    pushStep(doc, step)
    // A resize writes the size when the handle is pressed and the place of the box while the
    // pointer moves. The second report of the release opens a step of its own, which by then
    // holds positions only: its step joins the size step, so one undo restores the whole box
    // (AC-14). A report that moved nothing opens no step at all.
    const undo = historyOf(doc).undo
    const previous = undo.length > 1 ? undo[undo.length - 2] : undefined
    if (previous && step.forward.every((op) => op.type === 'transform' && !('width' in op.payload) && !('height' in op.payload))
      && previous.forward.some((op) => op.type === 'transform' && ('width' in op.payload || 'height' in op.payload))) {
      undo.pop()
      const merged = new Map(previous.forward.map((op) => [op.localId, op]))
      for (const op of step.forward) {
        const before = merged.get(op.localId)
        merged.set(op.localId, before ? mergeOps(before, op) : op)
      }
      previous.forward = [...merged.values()]
      doc.opCount -= 1
      historyVersion.value += 1
    }
  }

  function pushStep(doc: BoardDoc, step: HistoryStep): void {
    historyOf(doc).undo.push(toRaw(step))
    if (historyOf(doc).undo.length > HISTORY_LIMIT) historyOf(doc).undo.shift()
    historyOf(doc).redo = []
    historyVersion.value += 1
    syncHistoryCounts(doc)
  }

  function enqueue(doc: BoardDoc, op: LocalOp, options: { delayed?: boolean; step?: HistoryStep } = {}): void {
    const { delayed = false, step: given } = options
    const step = given ?? (delayed ? openSteps.get(toRaw(doc)) ?? null : null)
    if (step) {
      applyLocal(doc, op)
      op.step = step.step
      step.forward.push(op)
      doc.opCount += 1
      doc.pending.push(op)
      scheduleFlush(doc)
      return
    }
    if (delayed && openSteps.has(toRaw(doc))) {
      applyLocal(doc, op)
      const open = openSteps.get(toRaw(doc))!
      op.step = open.step
      open.forward.push(op)
      doc.opCount += 1
      doc.pending.push(op)
      scheduleFlush(doc)
      return
    }
    // Between user actions: one op is one step.
    const own = newStep()
    const wires = toWireOpsFromBoardOps(doc, op)
    applyLocal(doc, op)
    op.step = own.step
    own.forward.push(op)
    pushStep(doc, own)
    doc.opCount += 1
    doc.pending.push(...wires)
    scheduleFlush(doc)
  }

  /** A group made on the canvas also sends the insert of its own row, in the same batch. */
  function toWireOpsFromBoardOps(doc: BoardDoc, op: LocalOp): LocalOp[] {
    if (op.type !== 'group') return [op]
    const node = doc.nodes.get(op.localId)
    const tempId = Number(node?.tempId)
    if (!node || !(Number.isFinite(tempId) && tempId < 0)) return [op]
    // A pasted group already has its insert among the ops of the batch; a second insert
    // would store an empty group row of its own.
    const head = doc.pending.slice(0, doc.pending.indexOf(op))
    if (head.some((other) => other.type === 'insert' && other.localId === op.localId)) return [op]
    const insert = insertOp(node)
    insert.step = op.step
    return [insert, op]
  }

  /**
   * Several ops of one user action (a paste: inserts, then the group links and the connector
   * ends). They share one step, and a group op whose row is new sends its insert first.
   */
  function enqueueOps(boardId: number, ops: LocalOp[], newGroups: Set<string> = new Set()): void {
    const doc = ensureDoc(boardId)
    if (!ops.length) return
    const step = newStep()
    const copies: Record<string, BoardNode> = {}
    for (const op of ops) {
      if (op.type === 'insert') {
        const node = nodeFromPayload(op.localId, (op.payload.node as Record<string, unknown>) ?? {})
        node.tempId = Number((op.payload.node as { id?: unknown } | undefined)?.id) || null
        copies[op.localId] = cloneNode(node)
      }
      if (op.type !== 'insert' && !doc.nodes.has(op.localId)) continue
      // The same drawing path as a single op: the canvas holds the objects at once.
      applyLocal(doc, op)
      doc.revision += 1
      op.step = step.step
      step.forward.push(op)
      doc.pending.push(op)
    }
    if (newGroups.size) {
      // The group rows are inserted by their own ops already; only the server link is new
      // here, so nothing extra goes on the wire.
      void newGroups
    }
    if (!step.forward.length) return
    if (Object.keys(copies).length) step.copies = toRaw(copies)
    pushStep(doc, step)
    doc.opCount += 1
    scheduleFlush(doc)
  }

  /** One op as a user action of its own (a lock, a style of several objects is one op each). */
  function enqueueOp(boardId: number, op: LocalOp): void {
    const doc = ensureDoc(boardId)
    enqueue(doc, op)
  }

  function applyLocal(doc: BoardDoc, op: LocalOp): void {
    switch (op.type) {
      case 'transform': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        const prior: Record<string, number> = {}
        for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
          const value = op.payload[key]
          if (typeof value !== 'number') continue
          prior[key] = node[key]
          node[key] = value
        }
        if (!op.prior) op.prior = prior
        break
      }
      case 'updateText': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        if (op.prior == null) op.prior = { text: node.text }
        node.text = String(op.payload.text ?? '')
        break
      }
      case 'updateStyle': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        const style = op.payload.style as Record<string, unknown> | undefined ?? {}
        if (op.prior == null) op.prior = { style: JSON.parse(JSON.stringify(node.style ?? {})) }
        node.style = { ...node.style, ...style }
        break
      }
      case 'updateData': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        const data = op.payload.data as Record<string, unknown> | undefined ?? {}
        if (op.prior == null) op.prior = { data: JSON.parse(JSON.stringify(node.data ?? {})) }
        node.data = { ...node.data, ...data }
        break
      }
      case 'reorder': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        if (op.prior == null) op.prior = { zIndex: node.zIndex }
        node.zIndex = Number(op.payload.zIndex ?? node.zIndex)
        break
      }
      default:
        applyLocalOp(doc.nodes, op, () => nextZIndex(doc))
    }
    doc.revision += 1
  }

  function syncHistoryCounts(doc: BoardDoc): void {
    void doc
    undoCount.value = historyOf(doc).undo.length
    redoCount.value = historyOf(doc).redo.length
    historyCounts.value = { undo: undoCount.value, redo: redoCount.value }
    historyView.value = { undo: undoCount.value, redo: redoCount.value, version: historyVersion.value }
  }

  async function settle(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    for (let i = 0; i < 50; i++) {
      if (!doc.sending && !doc.pending.length) return
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
  }

  function setDragPreview(boardId: number, items: { localId: string; patch: { x?: number; y?: number } }[]): void {
    dragPreviews.set(boardId, items.map((item) => ({ localId: item.localId, patch: { ...item.patch } })))
  }

  function clearDragPreview(boardId: number): void {
    dragPreviews.delete(boardId)
  }

  /** The end of a drag: the whole move from its start to the release point, one op per object. */
  function finishMove(boardId: number, at: { x: number; y: number }, origins: { start: { x: number; y: number }; items: { localId: string; patch: { x: number; y: number } }[] }): void {
    const doc = docs.get(boardId)
    if (!doc) return
    const dx = at.x - origins.start.x
    const dy = at.y - origins.start.y
    if (!dx && !dy) return
    const step = openSteps.get(toRaw(doc))
    const items = origins.items
      .filter((item) => doc.nodes.has(item.localId))
      .map((item) => ({ localId: item.localId, patch: { x: item.patch.x + dx, y: item.patch.y + dy } }))
    if (!items.length) return
    for (const item of items) {
      const op = transformOp(item.localId, item.patch)
      if (step) {
        applyLocal(doc, op)
        op.step = step.step
        step.forward.push(op)
        doc.pending.push(op)
      } else {
        enqueue(doc, op)
      }
    }
    followConnectors(boardId, items.map((item) => item.localId))
    doc.opCount += 1
    scheduleFlush(doc)
  }

  /** Sends the pending operations of a board to the server. */
  async function flush(doc: BoardDoc): Promise<void> {
    if (doc.sending) return
    cancelFlush(doc)
    const key = (doc as unknown as { $raw?: BoardDoc }).$raw ?? doc
    const quoteAt = serverQuotes.get(key)
    if (quoteAt != null && Date.now() - quoteAt > SERVER_QUOTE_MS) {
      try {
        const detail = await api.get<BoardDetailResponse>(`/boards/${doc.id}`)
        doc.opSeq = Number(detail.opSeq ?? doc.opSeq)
        serverQuotes.set(key, Date.now())
        doc.revision += 1
      } catch {
        // The save itself reports a real failure; a stale quote only says `409`.
      }
    }
    const ready = takeReadyOps(doc)
    const isReplay = (op: LocalOp) => op.type === 'insert' && !!(op.prior as { replay?: boolean } | undefined)?.replay
    const batch = ready.filter((op) => op.type !== 'insert' || isReplay(op) || !insertAlreadyStored(doc, op))
    if (!batch.length) return
    const planned = new Map<LocalOp, number | string | null>()
    for (const op of batch) {
      // An object an undo / redo brings back (`restore`) is a new row as well.
      if (op.type !== 'insert' && op.type !== 'restore') continue
      if (op.type === 'restore') {
        planned.set(op, newClientNodeId())
        continue
      }
      const node = op.payload.node as Record<string, unknown> | undefined
      if (!node) continue
      const carried = Number(node.id)
      // A group made on the canvas (or brought back by an undo) names its members by the
      // client id of its insert (`clientId`); the insert sends that id.
      const declared = Number((node as { clientId?: unknown }).clientId)
      if (declared < 0) {
        node.id = declared
        for (const other of batch) {
          if (other === op) continue
          if (other.payload.parentId === carried) other.payload.parentId = declared
          const link = other.payload.node as Record<string, unknown> | undefined
          if (link && Number(link.id) === carried) link.id = declared
        }
        planned.set(op, declared)
        continue
      }
      if (carried < 0) node.id = newClientNodeId()
      planned.set(op, Number(node.id))
    }
    const wire = toWireOps(batch, (localId) => rowOf(doc, localId), (op) => planned.get(op) ?? null)
    if (!wire.length) {
      doc.pending = [...batch, ...doc.pending]
      return
    }
    doc.sending = true
    saveError.value = null
    try {
      const result = await api.post<OpsResponse>(`/boards/${doc.id}/ops`, {
        baseSeq: doc.opSeq,
        clientId: doc.clientId,
        ops: wire,
      })
      serverQuotes.set(key, Date.now())
      doc.opSeq = Number(result.seq ?? doc.opSeq)
      const byId = new Map<string, LocalOp>()
      for (const op of batch) byId.set(op.opId, op)
      for (const sent of wire) {
        const source = byId.get(sent.opId) ?? byId.get(sent.opId.replace(/-\d+$/, ''))
        if (source) doc.sent.set(sent.opId, source)
      }
      applyServerOps(doc, result.ops ?? [], wire, batch)
      attachGroupMembers(doc, result.ops ?? [], wire)
      doc.sent.clear()
    } catch (e) {
      doc.pending = [...batch, ...doc.pending]
      if (e instanceof ApiError && e.status === 409) {
        await reload(doc)
      } else {
        saveError.value = errorMessage(e)
      }
    } finally {
      doc.sending = false
      if (doc.pending.length) scheduleFlush(doc)
    }
  }

  /** An insert whose object already has a row on the server (its answer came back). */
  function insertAlreadyStored(_doc: BoardDoc, op: LocalOp): boolean {
    if ((op.prior as { replay?: boolean } | undefined)?.replay) return false
    const node = op.payload.node as Record<string, unknown> | undefined
    const stored = node ? Number(node.id) : NaN
    if (Number.isFinite(stored) && stored > 0) return true
    return false
  }

  function isReady(doc: BoardDoc, op: LocalOp): boolean {
    if (op.type === 'insert') return true
    if (op.type === 'remove') {
      const ids = (op.payload.nodeIds as string[] | undefined ?? [])
      return ids.length > 0 && ids.every((localId) => serverIdOf(doc, localId) != null || doc.restoreCopies.has(localId))
    }
    if (op.type === 'group' || op.type === 'ungroup') {
      const members = (op.payload.memberIds as string[] | undefined ?? [])
      if (!members.length) return false
      // Every member has to name its row: an op that leaves one out would change half the
      // batch, and a member without a row (an object whose insert is still on the wire) is
      // simply not ready yet.
      return members.every((id) => serverIdOf(doc, id) != null || (op.type === 'ungroup' && doc.restoreCopies.has(id)))
        && (op.type === 'ungroup' || (
          // A group made on the canvas has no row yet: its insert is queued in front of it,
          // and the server names that row by the client id the insert carries.
          (serverIdOf(doc, op.localId) != null
            || (Number.isFinite(Number((op.prior as { tempId?: unknown } | undefined)?.tempId))
              && Number((op.prior as { tempId?: unknown } | undefined)?.tempId) < 0))
          && members.every((id) => serverIdOf(doc, id) != null)
        ))
    }
    return serverIdOf(doc, op.localId) != null || doc.restoreCopies.has(op.localId)
  }

  function takeReadyOps(doc: BoardDoc): LocalOp[] {
    const ready: LocalOp[] = []
    const blocked: LocalOp[] = []
    for (const op of doc.pending) {
      if (!isReady(doc, op)) {
        blocked.push(op)
        continue
      }
      ready.push(op)
    }
    doc.pending = blocked
    return ready
  }

  function applyServerOps(doc: BoardDoc, ops: WireOp[], _sent: WireOp[], batch: LocalOp[] = []): void {
    dropRemovedRows(doc, batch)
    for (const op of ops) {
      if (op.type !== 'insert') continue
      const payload = op.payload as { node?: { id?: number }; clientNodeId?: number; restoreLocalId?: string } | undefined
      const serverId = Number(payload?.node?.id)
      const clientNodeId = Number(payload?.clientNodeId)
      const restoreLocalId = payload?.restoreLocalId
      const local = batch.find((item) => item.opId === op.opId)
      if (!Number.isFinite(serverId)) continue
      if (restoreLocalId) {
        for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
          const copy = step.copies?.[restoreLocalId]
          if (copy) {
            copy.serverId = serverId
            copy.tempId = null
          }
        }
        const copy = doc.restoreCopies.get(restoreLocalId)
        if (copy) {
          copy.serverId = serverId
          copy.tempId = null
        }
        rememberRow(doc, restoreLocalId, serverId)
        const active = localIdOfRow(doc, serverId)
        if (active) rememberRow(doc, active, serverId)
        continue
      }
      let rowKey: string | null = null
      for (const item of doc.pending) {
        if (item.type === 'insert' && insertAlreadyStored(doc, item)) {
          rowKey = item.localId
          break
        }
      }
      if (rowKey && doc.nodes.has(rowKey)) {
        const node = doc.nodes.get(rowKey)!
        node.serverId = serverId
        node.tempId = keepTempAlias(node)
        rememberRow(doc, rowKey, serverId)
        syncGroupMembers(doc, node)
      }
      if (local && doc.nodes.has(local.localId)) {
        const node = doc.nodes.get(local.localId)!
        node.serverId = serverId
        node.tempId = keepTempAlias(node)
        rememberRow(doc, local.localId, serverId)
        syncGroupMembers(doc, node)
      }
      for (const node of doc.nodes.values()) {
        if (node.tempId != null && node.tempId === clientNodeId) {
          node.serverId = serverId
          node.tempId = keepTempAlias(node)
          rememberRow(doc, node.localId, serverId)
          syncGroupMembers(doc, node)
          break
        }
      }
    }
  }

  /** The rows a sent step removed belong to no object now: a reload does not bring them back. */
  function dropRemovedRows(doc: BoardDoc, batch: LocalOp[]): void {
    const rows = batch.flatMap((op) => (op.step ? historyOf(doc).undo.concat(historyOf(doc).redo) : [])
      .filter((step) => step.step.id === op.step!.id)
      .flatMap((step) => step.removedRows ?? []))
    if (!rows.length) return
    doc.pending = doc.pending.filter((op) => !(op.type === 'remove' && (op.payload.nodeIds as unknown[] ?? []).some((id) => rows.includes(Number(id)))))
    for (const row of rows) doc.serverIds.forEach((id, localId) => { if (id === row) doc.serverIds.delete(localId) })
  }

  /** A new object the editor built (PRD F-6): one insert, one step. */
  function addNode(boardId: number, node: BoardNode): string {
    const doc = ensureDoc(boardId)
    enqueue(doc, insertOp(node))
    return node.localId
  }

  function patchNode(boardId: number, localId: string, patch: TransformPatch, delayed = false): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node) return
    const prior: Record<string, number> = {}
    for (const key of ['x', 'y', 'width', 'height', 'rotation', 'zIndex'] as const) {
      if (typeof patch[key] === 'number') prior[key] = node[key]
    }
    enqueue(doc, transformOp(localId, patch, prior), { delayed })
    if (['x', 'y', 'width', 'height'].some((key) => typeof (patch as Record<string, unknown>)[key] === 'number')) followConnectors(boardId, [localId])
  }

  function patchNodes(boardId: number, items: { localId: string; patch: TransformPatch }[], delayed = false): void {
    const doc = ensureDoc(boardId)
    for (const item of items) {
      if (!doc.nodes.has(item.localId)) continue
      patchNode(boardId, item.localId, item.patch, delayed)
    }
  }

  function setNodeText(boardId: number, localId: string, text: string): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node || node.text === text) return
    enqueue(doc, updateTextOp(localId, text, node.text))
  }

  function setNodeStyle(boardId: number, localId: string, style: Record<string, unknown>): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node) return
    const before: Record<string, unknown> = {}
    for (const key of Object.keys(style)) before[key] = (node.style as Record<string, unknown>)[key]
    enqueue(doc, updateStyleOp(localId, style, before))
  }

  function removeNodes(boardId: number, localIds: string[]): void {
    const doc = ensureDoc(boardId)
    const present = localIds.filter((localId) => doc.nodes.has(localId))
    if (!present.length) return
    const copies = Object.fromEntries(present.map((localId) => [localId, cloneNode(doc.nodes.get(localId)!, localId)]))
    const op = removeOp(present)
    op.prior = { rows: present.map((localId) => rowOf(doc, localId)).filter((id): id is number => id != null), copies: [...present] }
    const step = newStep()
    applyLocal(doc, op)
    op.step = step.step
    step.forward.push(op)
    step.copies = toRaw(copies)
    pushStep(doc, step)
    doc.opCount += 1
    doc.pending.push(op)
    scheduleFlush(doc)
  }

  /** Ctrl/⌘+G: one group row for the selected objects, members attached in the same batch. */
  function groupNodes(boardId: number, localIds: string[]): string | null {
    const doc = ensureDoc(boardId)
    const objects = [...doc.nodes.values()]
    const members = localIds.filter((localId) => {
      const node = doc.nodes.get(localId)
      return node && node.type !== 'group' && node.parentId == null
    })
    if (members.length < 2) return null
    const boxes = members.map((localId) => selectionBoxOf(doc.nodes.get(localId)!, objects))
    const box = unionBox(boxes)
    const group = createGroupNode(box, nextZIndex(doc))
    group.tempId = newTempId()
    const parentId = -group.tempId
    const step = newStep()
    const insert = insertOp(group)
    insert.step = step.step
    step.forward.push(insert)
    step.copies = toRaw({ [group.localId]: cloneNode(group) })
    doc.nodes.set(group.localId, group)
    for (const localId of members) {
      const member = doc.nodes.get(localId)!
      member.parentId = parentId
    }
    const op = {
      opId: `group-${step.step.id}-${group.localId}`,
      type: 'group' as const,
      localId: group.localId,
      payload: { memberIds: [...members], parentId, node: { id: parentId } },
      prior: { members: [...members], group: group.localId },
      step: step.step,
    }
    step.forward.push(op)
    pushStep(doc, step)
    doc.opCount += 1
    // The group row and its members go out in one batch; the insert of the row comes first.
    for (const queued of toWireOpsFromBoardOps(doc, op)) doc.pending.push(queued)
    scheduleFlush(doc)
    return group.localId
  }

  /** Ctrl/⌘+Shift+G: the group rows of the selection are removed, members become top-level. */
  function ungroupNodes(boardId: number, localIds: string[]): void {
    const doc = ensureDoc(boardId)
    const objects = [...doc.nodes.values()]
    const groups = localIds
      .map((localId) => doc.nodes.get(localId))
      .filter((node): node is BoardNode => !!node && node.type === 'group')
    if (!groups.length) return
    const step = newStep()
    for (const group of groups) {
      const parentId = group.serverId ?? (group.tempId != null ? -group.tempId : null)
      if (parentId == null) continue
      // The rows the members point at: the row of the group once the server answered it,
      // or the negated client id while the group insert is still on its way.
      const memberRows = new Set<number | null>([parentId])
      if (group.serverId != null) memberRows.add(negate(group.tempId))
      if (group.tempId != null) memberRows.add(group.tempId)
      const members = objects
        .filter((node) => node.localId !== group.localId && memberRows.has(node.parentId ?? null))
        .map((node) => node.localId)
      const rows = rowsOf(doc, group.localId)
      const key = localIdOfRow(doc, group.serverId) ?? group.localId
      // The row of the group stays on the server (an ungroup only detaches its members), so
      // the group has to be drawn back after the answer of this step: its local id would no
      // longer resolve once it left the canvas (see `attachGroupMembers`).
      const stored = group.serverId != null || rows.length > 0
      doc.nodes.delete(group.localId)
      for (const memberId of members) {
        const member = doc.nodes.get(memberId)
        if (member) member.parentId = null
      }
      const op = {
        opId: `ungroup-${step.step.id}-${group.localId}`,
        type: 'ungroup' as const,
        localId: group.localId,
        payload: { memberIds: members, parentId },
        // `groupId` names the group row for the ungroup itself (the server removes it) and
        // for its undo; the copy is keyed by that row, which replaces the local id on a
        // reload (`localIdOfRow`).
        prior: { rows, copy: key, members, restorable: stored, groupId: group.localId },
        step: step.step,
      }
      step.forward.push(op)
      step.copies = toRaw({ ...(step.copies ?? {}), [key]: cloneNode(group, key) })
    }
    if (!step.forward.length) return
    pushStep(doc, step)
    doc.opCount += 1
    for (const op of step.forward) doc.pending.push(op)
    scheduleFlush(doc)
  }

  function parentOf(boardId: number, localId: string): number | null {
    return docs.get(boardId)?.nodes.get(localId)?.parentId ?? null
  }

  /** One end of a connection line snaps onto the edge of its object (PRD F-11). */
  function attachConnector(boardId: number, localId: string, end: 'from' | 'to', targetId: string | null): void {
    const doc = ensureDoc(boardId)
    const connector = doc.nodes.get(localId)
    if (!connector || connector.type !== 'connector') return
    const target = targetId ? doc.nodes.get(targetId) : null
    const prior = JSON.parse(JSON.stringify(connector.data ?? {})) as Record<string, unknown>
    const ends = connectorEnds(connector)
    const data: Record<string, unknown> = {}
    if (end === 'from') data.fromNodeId = target ? rowOf(doc, target.localId) : null
    else data.toNodeId = target ? rowOf(doc, target.localId) : null
    if (target) {
      const left = target.x, right = target.x + target.width, top = target.y, bottom = target.y + target.height
      const cx = target.x + target.width / 2, cy = target.y + target.height / 2
      const point = end === 'from' ? ends.to : ends.from
      const dx = point.x - cx, dy = point.y - cy
      const tx = dx ? (dx > 0 ? (right - cx) / dx : (left - cx) / dx) : Infinity
      const ty = dy ? (dy > 0 ? (bottom - cy) / dy : (top - cy) / dy) : Infinity
      const t = dx || dy ? Math.min(Math.abs(tx), Math.abs(ty)) : 0
      data[end] = { x: Math.round((cx + dx * t) * 100) / 100, y: Math.round((cy + dy * t) * 100) / 100 }
    }
    enqueue(doc, updateDataOp(localId, data, prior))
  }

  /** An end of a connection line follows the object it is attached to (PRD F-11). */
  function followConnectors(boardId: number, moved: string[]): void {
    const doc = ensureDoc(boardId)
    const movedRows = new Set(moved.map((localId) => rowOf(doc, localId)).filter((id): id is number => id != null))
    const objects = [...doc.nodes.values()].map((node) => ({ box: { x: node.x, y: node.y, width: node.width, height: node.height }, id: rowOf(doc, node.localId) ?? -1 }))
    for (const connector of doc.nodes.values()) {
      if (connector.type !== 'connector') continue
      const from = Number(connector.data?.fromNodeId)
      const to = Number(connector.data?.toNodeId)
      if (!movedRows.has(from) && !movedRows.has(to)) continue
      const ends = connectorEnds(connector)
      const line = boundaryLine(ends.from, ends.to, objects, Number.isFinite(from) ? from : null, Number.isFinite(to) ? to : null)
      const prior = JSON.parse(JSON.stringify(connector.data ?? {})) as Record<string, unknown>
      enqueue(doc, updateDataOp(connector.localId, { from: line.from, to: line.to }, prior))
    }
  }

  /** Moves the selected objects in the draw order (PRD F-12): one reorder op per change. */
  function moveLayer(boardId: number, localIds: string[], direction: 'up' | 'down' | 'top' | 'bottom'): void {
    const doc = ensureDoc(boardId)
    const picked = localIds.map((localId) => doc.nodes.get(localId)).filter((node): node is BoardNode => !!node)
    if (!picked.length) return
    const step = newStep()
    const list = [...doc.nodes.values()].sort((a, b) => a.zIndex - b.zIndex)
    for (const node of picked) {
      const from = list.indexOf(node)
      if (from < 0) continue
      const to = direction === 'top' ? list.length - 1
        : direction === 'bottom' ? 0
        : direction === 'up' ? Math.min(list.length - 1, from + 1) : Math.max(0, from - 1)
      if (direction === 'up' && to !== from) {
        const [below] = list.splice(to, 1)
        list.splice(from, 0, below)
      }
      if (to === from) continue
      list.splice(list.indexOf(node), 1)
      list.splice(to, 0, node)
      for (let i = 0; i < list.length; i++) {
        const item = list[i]
        if (item.zIndex === i + 1) continue
        const op = reorderOp(item.localId, i + 1, item.zIndex)
        applyLocal(doc, op)
        op.step = step.step
        step.forward.push(op)
        doc.pending.push(op)
      }
    }
    if (!step.forward.length) return
    pushStep(doc, step)
    doc.opCount += 1
    scheduleFlush(doc)
  }

  async function loadBoard(boardId: number): Promise<void> {
    const doc = ensureDoc(boardId)
    if (doc.loaded || doc.loading) return
    doc.loading = true
    try {
      const detail = await api.get<BoardDetailResponse>(`/boards/${boardId}`)
      doc.title = detail.title ?? ''
      doc.opSeq = Number(detail.opSeq ?? 0)
      serverQuotes.set(((doc as unknown as { $raw?: BoardDoc }).$raw ?? doc), Date.now())
      replaceNodes(doc, (detail.nodes ?? []).map((raw) => nodeFromServer(raw)))
      doc.loaded = true
      doc.error = null
    } catch (e) {
      doc.error = errorMessage(e)
    } finally {
      doc.loading = false
      doc.revision += 1
    }
  }

  async function reloadBoard(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    await reload(doc)
  }

  function canUndo(boardId: number): boolean {
    const doc = docs.get(boardId)
    if (!doc) return false
    return historyOf(doc).undo.length > 0 || !!openSteps.get(toRaw(doc))?.forward.length
  }

  function canRedo(boardId: number): boolean {
    const doc = docs.get(boardId)
    return !!doc && historyOf(doc).redo.length > 0
  }

  /** The inverse of a recorded step, read from the op priors and from the objects. */
  function inverseOf(doc: BoardDoc, step: HistoryStep): HistoryStep {
    // The undo of a remove is the insert the remove planned; the redo of it is the remove.
    const created = (step as unknown as { created?: HistoryStep }).created
    if (created?.plannedInverse) return created
    const inverse = newStep()
    if (step.plannedInverse?.length) {
      if (step.plannedInverse.every((op) => op.type === 'insert' && doc.nodes.has(op.localId))) {
        // The object is still drawn (its remove never left the canvas, e.g. an insert that
        // was undone while its row was on the wire): there is nothing to bring back.
        return inverse
      }
      inverse.forward = step.plannedInverse
      inverse.copies = toRaw({ ...(step.copies ?? {}) })
      return inverse
    }
    // A plain copy: the inverse is planned from the step as it was recorded, and the
    // inverse it is planned into must not be drawn from the same copies object.
    const copies: Record<string, BoardNode> = {}
    for (const [key, node] of Object.entries(step.copies ?? {})) {
      copies[key] = cloneNode(node, key)
    }
    for (const [key, node] of doc.restoreCopies) {
      if (!copies[key]) copies[key] = cloneNode(node, key)
    }
    const takeRows = (key: string): number[] => {
      const copy = copies[key] ?? doc.restoreCopies.get(key)
      if (copy?.serverId != null) return [copy.serverId]
      if (copy?.tempId != null) return [-copy.tempId]
      return rowsOf(doc, key)
    }
    for (const op of [...step.forward].reverse()) {
      const back = inverseOpOf(doc, op, copies, takeRows)
      for (const item of back) inverse.forward.push(item)
    }
    if (inverse.forward.length) inverse.copies = toRaw(copies)
    return inverse
  }

  function inverseOpOf(
    doc: BoardDoc,
    op: LocalOp,
    copies: Record<string, BoardNode>,
    takeRows: (key: string) => number[],
  ): LocalOp[] {
    const kind = op.type
    if (kind === 'insert') {
      const copy = copies[op.localId] ?? doc.nodes.get(op.localId)
      if (!copy) return []
      // A row only counts for the undo when it is already stored: an insert still on its
      // way is undone by not drawing the object (nothing to remove on the server).
      const rows = copy.serverId != null ? [copy.serverId] : rowsOf(doc, op.localId)
      const remove = removeOp([op.localId])
      remove.prior = { rows }
      return [remove]
    }
    if (kind === 'remove' || kind === 'ungroup') {
      const key = kind === 'remove'
        ? (op.prior?.copies as string[] | undefined ?? [])[0]
        : String(op.prior?.copy ?? '')
      const copy = copies[key]
      if (!copy) return []
      if (kind === 'ungroup') {
        // The ungroup removed the row of the group (AC-16): its undo inserts the group again
        // under a fresh row, then attaches the members to that row. A group still on its way
        // never had a row, so it is inserted too.
        const back = cloneNode(copy, op.localId)
        back.serverId = null
        delete (back as unknown as Record<string, unknown>).id
        // The group brings its members' links back by id, as when it was made on the canvas
        // (`groupNodes`): they name the new row through the client id of this insert.
        const parentId = newClientNodeId()
        const target = insertOp(back)
        ;(target.payload.node as Record<string, unknown>).clientId = parentId
        const ops: LocalOp[] = [target]
        const group = {
          opId: `${op.opId}-attach`,
          type: 'group' as const,
          localId: op.localId,
          payload: {
            memberIds: [...(op.payload.memberIds as string[] | undefined ?? [])],
            parentId,
            node: { id: parentId },
          },
          prior: op.prior,
          step: op.step,
        }
        ops.push(group)
        return ops
      }
      // A removed group comes back with its members attached; a plain object alone.
      const groupMembers = op.prior?.copies as string[] | undefined ?? []
      const entries = groupMembers.map((member) => {
        const node = copies[member]
        return node ? insertOp(node) : null
      }).filter((item): item is LocalOp => !!item)
      return entries
    }
    if (kind === 'group') {
      const groupLocal = String(op.prior?.group ?? op.localId)
      const copy = copies[groupLocal] ?? doc.nodes.get(groupLocal)
      if (!copy) return []
      const rows = copy.serverId != null ? [copy.serverId] : rowsOf(doc, groupLocal)
      const remove = removeOp([groupLocal])
      remove.prior = { rows }
      return [remove]
    }
    if (kind === 'transform') {
      const patch: TransformPatch = {}
      for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
        const then = op.prior?.[key]
        if (typeof then === 'number') patch[key] = then
      }
      return Object.keys(patch).length ? [transformOp(op.localId, patch, op.prior as TransformPatch)] : []
    }
    if (kind === 'reorder') {
      const then = op.prior?.zIndex
      return typeof then === 'number' ? [reorderOp(op.localId, then, doc.nodes.get(op.localId)?.zIndex)] : []
    }
    if (kind === 'updateText') {
      const then = op.prior?.text
      return typeof then === 'string' ? [updateTextOp(op.localId, then, doc.nodes.get(op.localId)?.text)] : []
    }
    if (kind === 'updateStyle') {
      const then = op.prior?.style as Record<string, unknown> | undefined
      if (!then) return []
      return [updateStyleOp(op.localId, then, doc.nodes.get(op.localId)?.style as Record<string, unknown> | undefined)]
    }
    if (kind === 'updateData') {
      const then = op.prior?.data as Record<string, unknown> | undefined
      if (!then) return []
      return [updateDataOp(op.localId, then, doc.nodes.get(op.localId)?.data as Record<string, unknown> | undefined)]
    }
    void takeRows
    return []
  }

  /**
   * Applies a step to the canvas. An object the step brings back has the local id of the
   * step, so a redo of the opposite direction can remove exactly that object again.
   */
  function predict(doc: BoardDoc, step: HistoryStep, back: boolean, copies: Record<string, BoardNode> = {}): void {
    for (const op of step.forward) {
      if (op.type === 'insert') {
        // The copies of a step are keyed by the local id of its object; a step planned
        // around rows (`plannedInverse`) keeps the node it brings back in the op itself.
        const payloadNode = (op.payload as { node?: Record<string, unknown> } | undefined)?.node
        const fromStep = step.copies?.[op.localId]
          ?? Object.values(step.copies ?? {}).find((node) => node.serverId != null && node.serverId === Number(payloadNode?.id))
        const copy = fromStep
          ? cloneNode(fromStep, op.localId)
          : payloadNode ? cloneNodePayload(payloadNode, op.localId) : null
        if (!copy) continue
        // A copy that still carries the row of the removed object is drawn under the key
        // of that row, which is the key the canvas had before the remove. Finding the row
        // key back is the point: a redo then gives the object its own row from the answer,
        // while an earlier, forgotten copy of another row cannot steal the object.
        const localId = op.localId
        // A redo is the insert that was undone: the row it asks for is a new one.
        let reserved = back ? Number((op.payload as { node?: { id?: unknown } } | undefined)?.node?.id) : NaN
        if (back && payloadNode) {
          // The row id the answer gave this object is not an id a new row may take: the
          // insert asks for a new one, and is marked so a flush does not skip it.
          reserved = newClientNodeId()
          payloadNode.id = reserved
          ;(copy as unknown as { id: number }).id = 0
          op.prior = { ...(op.prior ?? {}), replay: true }
        }
        const clientId = Number.isFinite(reserved) && reserved < 0 ? reserved : null
        // The canvas may still hold the object under the key of its old row (a key of the
        // server, `srv<row>`); the step's own id is the one the canvas renders.
        for (const [key, value] of [...doc.nodes]) {
          if (key !== localId && value.serverId === copy.serverId && value.tempId === copy.tempId) {
            doc.nodes.delete(key)
            doc.restoreCopies.delete(key)
          }
        }
        const shown = doc.nodes.get(localId)
        if (shown) {
          // The object is drawn again; the row is the one the answer creates, paired with
          // the id of this insert (a copy from an older step may carry an older id).
          shown.x = copy.x
          shown.y = copy.y
          shown.width = copy.width
          shown.height = copy.height
          shown.rotation = copy.rotation
          shown.zIndex = copy.zIndex
          shown.text = copy.text
          shown.style = JSON.parse(JSON.stringify(copy.style ?? {}))
          shown.data = JSON.parse(JSON.stringify(copy.data ?? {}))
          shown.parentId = copy.parentId
          shown.serverId = null
          shown.tempId = clientId
          doc.restoreCopies.set(localId, shown)
          continue
        }
        const node = cloneNode(copy, localId)
        // The copy still has the server id of the row that was removed; the redo creates a
        // new row, so the object is drawn with the row id the insert op reserved for it
        // (the answer pairs the new row with that id).
        node.serverId = null
        node.tempId = clientId
        doc.nodes.set(localId, node)
        doc.restoreCopies.set(localId, node)
        continue
      }
      if (op.type === 'remove') {
        const ids = op.payload.nodeIds as string[] | undefined ?? []
        for (const localId of ids) {
          const node = doc.nodes.get(localId)
          if (!node) continue
          if (back) {
            // The undo of an insert: the step keeps a copy for its redo if it has none.
            const stepToKeep = step
            stepToKeep.copies = toRaw({ ...(stepToKeep.copies ?? {}), [localId]: cloneNode(node, localId) })
          }
          doc.nodes.delete(localId)
        }
        continue
      }
      if (op.type === 'group') {
        const memberIds = op.payload.memberIds as string[] ?? []
        let group = doc.nodes.get(op.localId)
        if (!group) {
          // The undo of an ungroup: the step's insert brought the group back (it may still
          // be on its way, named by the client id of the insert), and its members link to
          // it again (AC-16).
          const copy = doc.restoreCopies.get(op.localId) ?? copies[op.localId]
          const row = Number((op.prior as { rows?: number[] } | undefined)?.rows?.[0])
          if (copy && copy.type === 'group') {
            group = cloneNode(copy, op.localId)
            group.serverId = copy.serverId ?? (Number.isFinite(row) && row > 0 ? row : null)
            group.tempId = copy.tempId
            doc.nodes.set(op.localId, group)
          }
        } else if (op.payload.parentId != null) {
          // The group is drawn already (`predict` drew it before the batch was sent): it is
          // the row of the insert in front of this op, not the row the ungroup removed.
          const parent = Number(op.payload.parentId)
          if (parent > 0) group.serverId = parent
          else group.tempId = parent
        }
        const parentId = group?.serverId ?? Number(op.payload.parentId)
          ?? (group?.tempId != null ? -group.tempId : null)
        for (const memberId of memberIds) {
          const member = doc.nodes.get(memberId)
          if (!member) continue
          member.parentId = parentId
        }
        continue
      }
      if (op.type === 'ungroup') {
        for (const memberId of op.payload.memberIds as string[] ?? []) {
          const member = doc.nodes.get(memberId)
          if (member) member.parentId = null
        }
        continue
      }
      applyLocal(doc, op)
    }
    doc.revision += 1
  }

  async function undo(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    // A pen tool armed a while ago is not a gesture: an undo changes the canvas, not a tool.
    if (openSteps.get(toRaw(doc)) && !openSteps.get(toRaw(doc))!.forward.length) openSteps.delete(toRaw(doc))
    if (openSteps.get(toRaw(doc))?.forward.length) endGesture(boardId)
    const entry = historyOf(doc).undo.pop()
    if (!entry) {
      syncHistoryCounts(doc)
      return
    }
    // The redo list gets the step before the await: a second undo / redo during the answer
    // must see the step it just took back.
    historyOf(doc).redo.push(toRaw(entry))
    // The step's inverse is planned while its object is still on the canvas and the store
    // has not been told anything yet: its request must not be sent while the remove is
    // still queued.
    const inverse = inverseOf(doc, entry)
    // An object this server has never seen is not a remove: the object is simply not drawn
    // (its insert is still on the wire), and the undo has nothing to send.
    const unseen = false
    if (unseen) {
      // The insert it undoes has no copy today: the object itself is the copy the redo needs.
      for (const localId of (inverse.forward[0].payload.nodeIds as string[] | undefined ?? [])) {
        const node = doc.nodes.get(localId)
        if (node) entry.copies = toRaw({ ...(entry.copies ?? {}), [localId]: cloneNode(node, localId) })
      }
      for (const localId of (inverse.forward[0].payload.nodeIds as string[] | undefined ?? [])) {
        const node = doc.nodes.get(localId) ?? doc.restoreCopies.get(localId)
        if (node) entry.copies = toRaw({ ...(entry.copies ?? {}), [localId]: cloneNode(node, localId) })
        doc.nodes.delete(localId)
        doc.restoreCopies.delete(localId)
        // The drawing is changed outside `predict` (there is no op to play): the canvas
        // has to hear about this one itself.
        doc.revision += 1
      }
    }
    historyVersion.value += 1
    syncHistoryCounts(doc)
    await settle(boardId)
    if (!inverse.forward.length) {
      historyOf(doc).undo.push(entry)
      historyOf(doc).redo.pop()
      historyVersion.value += 1
      syncHistoryCounts(doc)
      return
    }
    if (!unseen) {
      // The step's copies hold objects that left the canvas (the group of an ungroup).
      predict(doc, inverse, true, inverse.copies ?? {})
      await replay(boardId, inverse)
    }
    historyVersion.value += 1
    syncHistoryCounts(doc)
  }

  async function redo(boardId: number): Promise<void> {
    // The outer function must stay `async` (the editor awaits it), but the work runs in a
    // small wrapper so an exception cannot leave the history lists half-changed.
    await redoStep(boardId)
  }

  async function redoStep(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    const entry = historyOf(doc).redo.pop()
    if (!entry) {
      syncHistoryCounts(doc)
      return
    }
    // A redo that brings an object back needs the object itself. An insert step that was
    // undone by a remove keeps no copies of its own (its undo was the remove planned for
    // it), so the copies are taken from the remove step that planned it.
    if (!entry.copies || !Object.keys(entry.copies).length) {
      const localIds = new Set(entry.forward.filter((op) => op.type === 'insert').map((op) => op.localId))
      for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
        if (step.copies && Object.keys(step.copies).some((key) => localIds.has(key))) {
          entry.copies = toRaw({ ...step.copies })
        }
      }
    }
    // The remove of an undone insert may still wait for the row: it is withdrawn like an
    // ordinary new edit, and the insert that the redo sends replaces it.
    const undone = new Set(entry.forward.filter((op) => op.type === 'insert').map((op) => op.localId))
    doc.pending = doc.pending.filter((op) => !(op.type === 'remove' && (op.payload.nodeIds as string[] ?? []).some((id) => undone.has(id))))
    await settle(boardId)
    // The step goes back to the undo list only when it has been drawn (see `undo`).
    historyOf(doc).undo.push(toRaw(entry))
    historyVersion.value += 1
    syncHistoryCounts(doc)
    // Undo of the redo is the original step, played against its own copies.
    predict(doc, entry, false)
    await replay(boardId, entry)
    historyVersion.value += 1
    syncHistoryCounts(doc)
  }

  function refreshHistory(boardId: number): void {
    const doc = docs.get(boardId)
    if (doc) syncHistoryCounts(doc)
  }

  function replay(boardId: number, step: HistoryStep): void {
    const doc = docs.get(boardId)
    if (!doc) return
    doc.replaying = true
    // The ops of a replay are whole (one per object): a drag is one transform, not every
    // pointer move of it, so the server stores one op for the step.
    for (const op of step.forward) {
      op.step = step.step
      doc.pending.push(op)
    }
    doc.opCount += 1
    scheduleFlush(doc)
    doc.replaying = false
  }

  function openBoard(boardId: number): void {
    activeBoardId.value = boardId
    selection.value = []
    editingTextId.value = null
  }

  function closeBoard(boardId: number): void {
    const doc = docs.get(boardId)
    if (doc) cancelFlush(doc)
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

  const revision = computed(() => {
    const boardId = activeBoardId.value
    return boardId == null ? 0 : docs.get(boardId)?.revision ?? 0
  })

  return {
    docs,
    /** A plain counter of every history change (diagnostics and watchers). */
    historyVersion,
    historyCounts,
    historyView,
    undoCount,
    redoCount,
    refreshHistory,
    activeBoardId,
    selection,
    editingTextId,
    saveError,
    revision,
    setDragPreview,
    clearDragPreview,
    finishMove,
    ensureDoc,
    nodesOf,
    nodeById,
    loadBoard,
    rowOf,
    addNode,
    patchNode,
    patchNodes,
    setNodeText,
    setNodeStyle,
    enqueueOp,
    enqueueOps,
    removeNodes,
    groupNodes,
    ungroupNodes,
    parentOf,
    attachConnector,
    moveLayer,
    beginGesture,
    endGesture,
    canUndo,
    canRedo,
    undo,
    redo,
    flush,
    flushNow,
    settle,
    reloadBoard,
    openBoard,
    closeBoard,
    selectedNodes,
  }
})
