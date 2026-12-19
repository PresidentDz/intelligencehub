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
  boxEdgePoint,
  anchorPointOn,
  connectorAnchorFor,
  connectorAnchorOf,
  connectorEnds,
  connectorEndNodeId,
  connectorPortAnchor,
  connectorPortDirection,
  connectorPortDirectionOf,
  connectorPortOf,
  portPointOn,
  nodeBounds,
  nodeFromServer,
  selectionBoxOf,
  unionBox,
  type ConnectorAnchor,
  type ConnectorPort,
  type BoardNode,
  type Point,
} from '../board/boardModel'
import {
  containerKeys,
  descendantIds,
  directChildIds,
  parentLinkOf,
} from '../board/boardSection'
import {
  insertOp,
  mergeOps,
  nodeFromPayload,
  newClientNodeId,
  redoInsertOp,
  removeOp,
  reparentOp,
  restoreOp,
  undoRemoveOp,
  reorderOp,
  toWireOps,
  applyLocalOp,
  inverseDataPatch,
  transformOp,
  updateDataOp,
  updateStyleOp,
  updateSubtypeOp,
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

/** The data keys of a connection line that name rows (negative values are client ids). */
const CONNECTOR_END_DATA_KEYS = new Set(['fromNodeId', 'toNodeId'])

/** The steps a board remembers. The oldest one is dropped when the list is full. */
export const HISTORY_LIMIT = 100

export interface HistoryStep {
  /**
   * The step's identity. `connected` (set when the step is made) tells `flush` to send every
   * op of the step as one batch; `batchOpen` marks the ops that are being written right now.
   */
  step: StepRef & { batchOpen?: boolean; connected?: boolean; keptRedo?: boolean; draw?: boolean }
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
  /** Set on the redo of a new object (AC-23): its inverse brings the same row back. */
  tryRestoreIntent?: boolean
  keptRedo?: boolean
  /**
   * What the undo of a new object answered (`undoRemove` and the nonce it kept the row by):
   * the redo reads it for the `tryRestore` of that row (AC-23).
   */
  undoAnswer?: { rows: number[]; nonce: string }
  /**
   * The undo answers of a step that created several objects (a quick create: the object and
   * its connector), one per kept row: the redo restores each object under its own row with
   * that row's nonce (AC-23, AC-40).
   */
  undoAnswers?: Record<string, { row: number; nonce: string }>
}

export interface BoardHistory {
  undo: HistoryStep[]
  redo: HistoryStep[]
  /**
   * The key of every object a step names, by the key the steps use, as the document that last
   * read the board drew it (`srv<row>`). `loadBoard` points the steps at that key when they
   * arrive in a document (R5-N1); the steps' own keys are never changed, the page's copy of the
   * steps keeps naming the objects by the same keys in every document.
   */
  rekeyTo?: Record<string, number>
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
  /**
   * D-2 R-b: the ids of the steps replayed right now (a redo, or the inverse of an undo). The
   * answer records the step in the undo list again, and that recording is not a new user
   * action: it does not drop the redo left.
   */
  replayingStepIds: Set<number>
  /** Why the last batch was not written as a whole, for a caller that waits on `flushNow`. */
  saveFailure: string | null
  /** Consecutive failed batches (a connection error or a 5xx); a 4xx is not retried. */
  failures: number
  /** The last batch was refused by the server (a 4xx): no flush is scheduled by itself. */
  refused: boolean
  /** How many batches this document has sent and received an answer for (a refusal too). */
  batches: number
  /**
   * The step of the press that just created an object: the press of a drawing tool that
   * dragged (D-2) is the animation of the object, not a move of its own.
   */
  endDragInCreate: HistoryStep | null
  /** Set between the press of a drawing tool and the insert it makes (D-2). */
  creating?: boolean
  /**
   * Text boxes that exist only on the canvas until the first character is typed (PRD F-45):
   * an empty text box that loses focus is dropped without ever reaching the server.
   */
  draftIds: Set<string>
  /**
   * The document whose history the editor kept when it closed (see `openBoard`). It is
   * stored through the document itself, so a copy of this module reads the same value.
   */
  resumeFrom?: BoardDoc
}

/**
 * The undo history of a document, outside the reactive proxy. Pinia does not keep a plain
 * array that is assigned into `reactive` in place (reads became stale after undo); the
 * history only changes through explicit commands, so it needs no reactivity - the editor
 * re-renders its buttons from `historyCounts`.
 */
const histories = new WeakMap<BoardDoc, BoardHistory>()
/**
 * The history of a board, by board id, besides the document: the page can answer the map with a
 * new document for the same board (a copy of this module after the page was updated on the
 * fly), and the history has to open with it. Only the page that saw the change writes it, and
 * only the page that opened the board reads it; a reload starts empty, as before.
 */
const persistedHistory = new Map<number, BoardHistory>()
/** The same histories on the page itself: a copy of this module (a page updated on the fly) reads them. */
const pageHistories = ((globalThis as { __kbBoardHistories?: Map<number, BoardHistory> }).__kbBoardHistories ??= new Map<number, BoardHistory>())
/**
 * The rows every group object was drawn from, by document. A member's `parentId` is the row
 * of its group; the object of that row is found here even when the store has since renamed
 * the group's local id (the selection a reload made, a restored copy).
 */
/** The gesture of a drag that has not been stored yet, by board. */
const dragPreviews = new Map<number, { localId: string; patch: { x?: number; y?: number } }[]>()
/** The flush timer of each document, by its raw object (a document has at most one). */
const flushTimers = new WeakMap<BoardDoc, ReturnType<typeof setTimeout>>()
/**
 * How many times a batch is sent again after a connection error or a 5xx; a 4xx is never
 * retried.
 */
const MAX_SAVE_ATTEMPTS = 4
/** Documents that received an edit while their save was in flight. */
const flushQueued = new WeakSet<BoardDoc>()
/** When the current quote (`opSeq`) was taken from the server, by document. */
const serverQuotes = new WeakMap<BoardDoc, number>()
/** The reload loop of each document, by its raw object: duplicate SSE events coalesce. */
interface ReloadState {
  running: Promise<void> | null
  queued: boolean
  targetSeq: number
  appliedSeq: number
}
const reloadStates = new WeakMap<BoardDoc, ReloadState>()
/** A `board-ops` hint: the batch sequence and the client that committed it. */
export interface BoardOpsHint {
  seq?: number
  clientId?: string
  clientIds?: string[]
}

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



/** The history of a document as the document draws it (the steps under the keys of its rows). */
function historyOf(doc: BoardDoc): BoardHistory {
  const resume = (doc as unknown as { resumeFrom?: BoardDoc }).resumeFrom
  if (resume) return historyOf(resume)
  const key = historyKey(doc)
  let history = histories.get(key)
  if (!history) {
    // A copy of this module that Vue makes while updating the page keeps its own `histories`;
    // the history belongs to the document, so it is stored on the raw document and every copy
    // of the module (and every proxy of the document) reads the one list.
    history = (key as unknown as { history?: BoardHistory }).history
    if (!history || !Array.isArray(history.undo) || !Array.isArray(history.redo)) history = { undo: [], redo: [] }
    ;(key as unknown as { history: BoardHistory }).history = history
    histories.set(key, history)
  }
  return history
}

  function historyKey(doc: BoardDoc): BoardDoc {
    // The raw document, never a proxy: a proxy a map answers can be replaced (a `reactive` of a
    // copy, a document the page makes again), and its history would go with it (R5-N1).
    return toRaw(doc) as BoardDoc
  }

  function installHistory(doc: BoardDoc, history: BoardHistory): BoardHistory {
    // The steps are installed as the page keeps them: they name the objects they were created
    // with; a step leaves this
    // history when `undo` / `redo` takes it, not a copy of it (R5-N1).
    const copy = { undo: [...history.undo], redo: [...history.redo], rekeyTo: history.rekeyTo }
    const key = historyKey(doc)
    ;(doc as unknown as { resumeFrom?: BoardDoc }).resumeFrom = undefined
    ;(key as unknown as { history: BoardHistory }).history = copy
    histories.set(key, copy)
    return copy
  }

/**
 * The history of a board that a page read keeps by board id as well (R5-N1): a copy of this
 * module, or a document the page makes again, finds it without a document to key a `WeakMap`.
 */
export const boardHistories = ((globalThis as { __kbBoardHistories?: Map<number, BoardHistory> }).__kbBoardHistories ??= new Map<number, BoardHistory>())

/**
 * R6: the document an open editor writes the history of a board into, by board id. A step is
 * pushed onto the history of the document it was made in, while the buttons and `undo` read the
 * history of the document the map holds; `openBoard` used to make the second document read the
 * history of the closed editor (`resumeFrom`) whenever that list was empty, so a paste into the
 * second document was recorded in a list the editor never read (undo 0, Ctrl+Z sent nothing).
 * The editor names its document when it opens, and `historyDocument` answers it.
 */
const editorDocs = new Map<number, BoardDoc>()

/**
 * The highest revision every board's document has drawn on this page. A same-page reopen reads
 * the board into a new document; its revision continues from this one instead of starting again
 * at 1, so a view that read the old revision is recomputed for the new document (AC-23).
 */
const maxSeenRevisions = ((globalThis as { __kbBoardRevisions?: Map<number, number> }).__kbBoardRevisions ??= new Map<number, number>())

/** The step a gesture is recording, outside the reactive proxy (see `historyOf`). */
const openSteps = new WeakMap<BoardDoc, HistoryStep>()

/**
 * The step an undo in flight took back: its `undoRemove` answer names the nonce the redo
 * needs, and the undo op itself is planned fresh (it is not an op of the step). Only one
 * undo is in flight per board (the undos are serialised), and the answer arrives before the
 * next one is planned.
 */
let pendingUndoEntry: HistoryStep | null = null

  /**
   * The raw state of a document: a read of a field through the reactive proxy can keep the
   * value it saw first (see `rawField`).
   */
  function rawDoc(doc: BoardDoc): BoardDoc {
    return (doc as unknown as { $raw?: BoardDoc }).$raw ?? doc
  }

  /**
   * The map of the objects a view draws (`BoardEditor`'s `nodes`): reading a reactive map's
   * keys subscribes the view to every `set` and `delete` of it, however the document's
   * revision starts (a reopened board answers a new document whose revision begins at 1,
   * and a computed that only read the old revision is not recomputed for it, AC-23).
   */
/**
 * One field of an object as it was written, read through Vue's raw object when one exists:
 * a Pinia proxy can keep the value it saw first, and the queue's steps were all created with
 * `id: 0` (assigned after the first write on them) before steps got an id each.
 */
function rawField<T>(target: object, key: string): T | undefined {
  const inner = (target as unknown as { __v_raw?: object }).__v_raw
  return inner ? ((inner as Record<string, unknown>)[key] as T | undefined) : undefined
}

type TransformPatch = Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'zIndex'>> & {
  /**
   * The type-private data of the object the patch moves (the ends of a drawn line). It is
   * written by an `updateData` operation of its own, in the same step as the geometry.
   */
  data?: Record<string, unknown>
}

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
    replayingStepIds: new Set(),
    saveFailure: null,
    failures: 0,
    refused: false,
    batches: 0,
    endDragInCreate: null,
    draftIds: new Set(),
  }
  // Pinia wraps an object assigned into `reactive` as a plain object (and keeps a stale
  // copy of some of its fields); these stay outside the proxy. `toRaw` reads them.
  return doc
}

export const useBoardStore = defineStore('board', () => {
  /**
   * The documents of the boards this page has opened. A plain map: turning the whole map
   * reactive made Vue answer a new proxy for the document on every read, so a document read
   * in `closeBoard` was not the one `openBoard`/`loadBoard` saw next, and the undo history
   * (kept with the document) was lost when the editor was closed and opened again (R5-N1).
   * The documents are made reactive themselves; the views read them through `nodesOf` and
   * the other accessors, which touch the reactive fields.
   */
  const docs = new Map<number, BoardDoc>()
  /**
   * Bumped when a board document is created or its objects are replaced. The map itself is
   * plain (the documents are reactive), so a view that looked a board up before its first
   * load would cache "no document" without a dependency; reading this ref lets the embedded
   * board block follow the load (and a reload) as well.
   */
  const docsVersion = ref(0)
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
    const doc = boardId == null ? undefined : historyDocument(boardId)
    if (!doc) {
      undoCount.value = 0
      redoCount.value = 0
      return
    }
    undoCount.value = historyOf(doc).undo.length
    redoCount.value = historyOf(doc).redo.length
  })
  // Vue keeps the value a plain `Map` read first gave a proxy (the documents were read by the
  // editor before the map had the document `closeBoard` keeps, and that proxy kept reading the
  // old document). The documents are plain objects with their own reactive maps, so the
  // history counts read the raw map, which always holds the current document.
  /** The document of the map as it is now (not the one a proxy read first; see `historyDocument`). */
  function currentDoc(boardId: number): BoardDoc | undefined {
    return (toRaw(docs) as Map<number, BoardDoc>).get(boardId) ?? docs.get(boardId)
  }

  function historyDocument(boardId: number): BoardDoc | undefined {
    // The document the open editor works in: a page that opened the same board twice (the
    // close's flush still writing after the next editor opened) must not record its steps in a
    // list the editor does not read (R6).
    const editor = editorDocs.get(boardId)
    if (editor) return editor
    return (toRaw(docs) as Map<number, BoardDoc>).get(boardId)
  }
  /** The objects selected in the open board. */
  const selection = ref<string[]>([])
  /** The object whose text is being edited, if any. */
  const editingTextId = ref<string | null>(null)
  /** The last save error, shown in the board editor. */
  const saveError = ref<string | null>(null)

  function ensureDoc(boardId: number): BoardDoc {
    const existing = currentDoc(boardId)
    const kept = pageHistories.get(boardId) ?? persistedHistory.get(boardId)
    if (existing) {
      // A document the page answers after a copy of this module was made carries the history
      // of the board itself (the copy has its own `histories`).
      if (kept && historyOf(toRaw(existing) as BoardDoc) === kept) return existing
      if (kept) (toRaw(existing) as unknown as { history?: BoardHistory }).history = kept
      return existing
    }
    const doc = createBoardDoc(boardId)
    if (kept) (doc as unknown as { history?: BoardHistory }).history = kept
    // A document a same-page reopen makes (the closed editor's document is dropped and the
    // board read again) starts its revision after the one the page already drew: a view that
    // remembered the old revision (the canvas' `nodes`, AC-23) is then recomputed for it even
    // when the revision it reads falls back to the small number of a fresh document.
    if (maxSeenRevisions.has(boardId)) doc.revision = maxSeenRevisions.get(boardId)! + 1
    // The document itself is reactive (not the map): every view that reads its fields is
    // then notified, and the same proxy is answered until `docs` replaces it.
    const current = reactive(doc) as BoardDoc
    docs.set(boardId, current)
    docsVersion.value += 1
    if (import.meta.env?.DEV && !isReactive(current)) {
      // A document that is not reactive fails silently: the data arrives, but no view
      // that reads it is ever updated. A loud error beats an empty preview.
      throw new Error(`画板 ${boardId} 的文档没有经过响应式代理`)
    }
    return current
  }

  /** The plain document behind the reactive proxy (drafts live next to the history). */
  function rawDocOf(doc: BoardDoc): BoardDoc {
    return (toRaw(doc) as BoardDoc) ?? doc
  }

  function replaceNodes(doc: BoardDoc, nodes: BoardNode[]): void {
    // A new map, assigned: the clear and the re-fill are then one change the views can see.
    // R5-N1: a new map starts from the rows the document knows, so the keys of the objects
    // read again (`srv<row>`) find their rows before the first answer (`rememberRow` adds them).
    docsVersion.value += 1
    const rows = new Map(doc.serverIds)
    // The map is assigned: a view that reads the objects (`nodesOf`, the canvas of a reopened
    // editor) follows this map itself, so it draws the rows the read has and an undo done
    // before the close draws none (AC-23).
    doc.nodes = reactive(new Map())
    rawDocOf(doc).draftIds.clear()
    // R5-N1: filled in place, like the objects: a new Map here becomes a second proxy of its own,
    // and a write through one proxy (`rememberRow`) was not read back through the one the
    // inverse reads (`localIdOfRow`), so a reopened `srv<row>` key had no row to follow.
    doc.serverIds.clear()
    for (const [key, row] of rows) doc.serverIds.set(key, row)
    for (const node of nodes) {
      const raw = toRaw(node)
      doc.nodes.set(raw.localId, raw)
      if (raw.serverId != null) rememberRow(doc, raw.localId, raw.serverId)
    }
    ensureConnectorAnchors(nodes.map((node) => toRaw(node)))
  }

  /**
   * Gives connection lines read from the server the anchor of each attached end: the point
   * the row already points at, written relative to the object it sits on. Rows saved before
   * anchors existed get the same treatment from their stored end, so the first move of the
   * object keeps the arrow at that spot instead of sliding it along the outline. A row with
   * an explicit port also gets its end, anchor and outward direction synced with the port on
   * the target's current geometry (rotation included).
   */
  function ensureConnectorAnchors(nodes: readonly BoardNode[]): void {
    const byRow = new Map<number, BoardNode>()
    for (const node of nodes) if (node.serverId != null) byRow.set(node.serverId, node)
    const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
    for (const node of nodes) {
      if (node.type !== 'connector') continue
      const ends = connectorEnds(node)
      const data: Record<string, unknown> = { ...(node.data ?? {}) }
      let changed = false
      for (const end of ['from', 'to'] as const) {
        const row = connectorEndNodeId(node, end)
        const target = row == null ? undefined : byRow.get(row)
        const port = connectorPortOf(node, end)
        if (port && target) {
          const point = portPointOn(target, port)
          const anchor = connectorPortAnchor(port)
          const dir = connectorPortDirection(port, target.rotation ?? 0)
          if (!near(ends[end], point)) {
            data[end] = point
            changed = true
          }
          if (!connectorAnchorOf(node, end)) {
            data[`${end}Anchor`] = anchor
            changed = true
          }
          const storedDir = data[`${end}PortDir`] as Partial<Point> | null | undefined
          if (!storedDir || typeof storedDir.x !== 'number' || typeof storedDir.y !== 'number'
            || Math.hypot(storedDir.x - dir.x, storedDir.y - dir.y) > 1e-6) {
            data[`${end}PortDir`] = dir
            changed = true
          }
          continue
        }
        if (row == null || connectorAnchorOf(node, end) || !target) continue
        data[`${end}Anchor`] = connectorAnchorFor(target, ends[end])
        changed = true
      }
      if (changed) node.data = data
    }
  }

  /** The canvas objects of a board, in draw order. */
  function nodesOf(boardId: number): BoardNode[] {
    const doc = docs.get(boardId)
    if (!doc) return []
    if (doc.revision > (maxSeenRevisions.get(boardId) ?? 0)) maxSeenRevisions.set(boardId, doc.revision)

    // Undo and redo change the map itself (set / delete), which a plain Map cannot report
    // to the views: reading the revision makes every caller depend on it.
    void doc.revision
    // A read on this page (`replaceNodes` assigns a map) gives the objects again under the
    // keys of their rows: every caller of `nodesOf` follows the map whatever order it first
    // read it in (a component that read the page's map before the reopened editor's rows).
    void doc.nodes
    return [...doc.nodes.values()].sort((a, b) => a.zIndex - b.zIndex || a.localId.localeCompare(b.localId))
  }

  function nodeById(boardId: number, localId: string): BoardNode | undefined {
    return docs.get(boardId)?.nodes.get(localId)
  }

  /**
   * The map of the objects a view draws (`BoardEditor`'s `nodes`): reading a reactive map's
   * size subscribes the view to every `set` and `delete` of it, however the document's
   * revision starts (AC-23: a reopened board's read may not move the revision a view saw).
   */
  function nodesKeyVersion(boardId: number): number {
    const doc = docs.get(boardId)
    if (!doc) return 0
    return (doc.nodes as unknown as { size: number }).size
  }

  /** The id of an object in the database, `null` while the server has not answered yet. */
  function serverIdOf(doc: BoardDoc, localId: string): number | null
  function serverIdOf(node: BoardNode): number | null
  function serverIdOf(value: BoardDoc | BoardNode, localId?: string): number | null {
    let id: number | null | undefined
    if ('nodes' in value) {
      if (localId != null) {
        const raw = toRaw(value)
        id = raw.serverIds.get(localId) ?? raw.nodes.get(localId)?.serverId
      }
    } else {
      id = value.serverId
    }
    return id != null && id > 0 ? id : null
  }


  /** Remembers the row of an object, in the document and in the plain map the reads use. */
  function rememberRow(doc: BoardDoc, localId: string, serverId: number): void {
    doc.serverIds.set(localId, serverId)
    // An object loaded from the server keeps its row on the object too: an op that names it
    // by its row (`srv12`) reads the same row from either side.
    const node = toRaw(doc).nodes.get(localId)
    if (node && node.serverId == null) node.serverId = serverId
  }


  /**
   * An answered insert keeps its client id as the temp id. A group's members are linked by the
   * negated temp id until `attachGroupMembers` moves them to the row, so a copy taken in
   * between still finds them; a paste's line ends name the client ids the insert carried, and
   * the store resolves them to the rows of its copies with it (F-22, AC-29).
   */
  function keepTempAlias(node: BoardNode): number | null {
    return node.tempId != null && node.tempId < 0 ? node.tempId : null
  }

  /**
   * The client id a copied line end names takes the row of the object whose insert it names
   * (a drag of the copy whose paste is still on the wire). The step's own copy keeps the
   * client id: the undo of the paste takes the copy back by the ids it was drawn with.
   */
  function linkStepLineEnds(doc: BoardDoc): void {
    if (doc.replayingStepIds.size) return
    const rows = new Map<number, string>()
    for (const op of doc.pending) {
      if (op.type !== 'insert') continue
      const own = Number((op.payload.node as { id?: unknown } | undefined)?.id)
      if (Number.isFinite(own) && own < 0) rows.set(own, op.localId)
    }
    for (const node of doc.nodes.values()) {
      const temp = Number(node.tempId)
      if (Number.isFinite(temp) && temp < 0) rows.set(temp, node.localId)
    }
    const rowOf = (localId: string) => {
      const node = doc.nodes.get(localId)
      const row = node?.serverId ?? doc.serverIds.get(localId) ?? null
      return row != null && row > 0 ? row : null
    }
    for (const connector of doc.nodes.values()) {
      if (connector.type !== 'connector') continue
      const data: Record<string, unknown> = {}
      for (const end of ['from', 'to'] as const) {
        const named = Number(connector.data?.[`${end}NodeId`])
        if (!Number.isFinite(named) || named >= 0) continue
        const target = rows.get(named)
        const row = target != null ? rowOf(target) : null
        if (row != null) data[`${end}NodeId`] = row
      }
      if (Object.keys(data).length) connector.data = { ...connector.data, ...data }
    }
  }

  /** A group's insert was answered: members linked by its temp id now link by its row. */
  function syncGroupMembers(doc: BoardDoc, node: BoardNode, batch: LocalOp[] = [], step?: HistoryStep): void {
    if ((node.type !== 'group' && node.type !== 'section') || node.serverId == null) return
    // The inserts of this batch and of the queue, by the object they create: a paste's member
    // names the group by the client id its own insert carried (`parentId`), which the member's
    // object does not keep after the answer (`nodeFromPayload` reads the object, not the wire).
    const memberInsertOps = new Map<string, LocalOp>()
    for (const item of [...batch, ...doc.pending]) if (item.type === 'insert') memberInsertOps.set(item.localId, item)
    // The link a member of a paste names right after the group's answer: the client id its
    // insert carried (its own `parentId`), the negated temp id, the row, and the negated row.
    // A member names the group by the client id its own insert carried with the link (the
    // paste put the group's `parentId` on the member's payload), by the client id of the
    // group's insert, or by the row itself (a group op answered after the insert): the object
    // that link names.
    const keys = new Set<number>()
    if (node.serverId != null) {
      keys.add(node.serverId)
      keys.add(-node.serverId)
    }
    if (node.tempId != null) { keys.add(node.tempId); keys.add(-node.tempId) }
    if (node.parentId != null) keys.add(Number(node.parentId))
    for (const group of doc.nodes.values()) {
      if (group.localId === node.localId || group.type !== 'group' || group.serverId !== node.serverId) continue
      if (group.parentId != null) keys.add(Number(group.parentId))
      if (group.tempId != null) keys.add(-group.tempId)
    }
    // The client id its own insert carried (it names its row): the ids of the paste's members.
    // The client id the group's insert carried (the paste's step keeps its copies): the
    // members of the paste name the group by it until the group op names the row.
    const insertId = Number(step?.copies?.[node.localId]?.tempId)
    if (Number.isFinite(insertId)) keys.add(insertId)
    for (const copy of Object.values(doc.restoreCopies)) {
      if (copy.localId === node.localId && copy.tempId != null) keys.add(copy.tempId)
    }
    // The link the group op named and the client id of its insert (the forward batch): the
    // ids the members were linked by.
    const groupOp = batch.find((op) => op.type === 'group' && op.localId === node.localId)
    const named = Number(groupOp?.payload.parentId)
    if (Number.isFinite(named)) keys.add(named)
    for (const op of batch) {
      if (op.type !== 'group') continue
      const named = Number((op.payload as { parentId?: unknown }).parentId)
      if (Number.isFinite(named)) keys.add(named)
      const memberIds = (op.payload.memberIds as string[] | undefined) ?? []
      for (const memberId of memberIds) keys.add(Number(doc.nodes.get(memberId)?.parentId))
      // The ids the answer names (a member by its row a client id of the batch resolves to).
      const namedMembers = (op.payload.memberIds as unknown[] | undefined) ?? []
      for (const id of namedMembers) keys.add(Number(id))
    }
    // A paste's member names the group by the client id its own insert carried, not by the
    // group's: that name takes the row of the group here too, so the member has its row when
    // its line names it (AC-29 ①).
    const memberNamed = (member: BoardNode) => {
      const own = Number((memberInsertOps.get(member.localId)?.payload.node as { id?: unknown } | undefined)?.id)
      if (Number.isFinite(own) && own < 0) return own
      // The queue copies lose the `id` of the insert's node on the wire (`toWireOps` plans a
      // new one): the client id the canvas keeps is the member's temp id.
      const temp = Number(member.tempId)
      return Number.isFinite(temp) && temp < 0 ? temp : null
    }
    for (const member of doc.nodes.values()) {
      if (member === node) continue
      if (node.type === 'group' && member.type === 'group') continue
      const own = memberNamed(member)
      if (member.parentId != null && (keys.has(Number(member.parentId)) || (own != null && Number(member.parentId) === -own))) member.parentId = node.serverId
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
      const source = sent.find((item) => item.opId === op.opId) as LocalOp | undefined
      const parentId = Number((op.payload as { parentId?: number } | undefined)?.parentId)
      const members = source?.payload.memberIds as string[] | undefined ?? []
      if (!Number.isFinite(parentId)) continue
      // The group's own object names the link. A paste sent its link by a client id the store
      // resolves to a fresh row (`parentId`); the group of the canvas (`source.localId`) is
      // the object that row belongs to, and a member has to point at it (its row), not at an
      // alias no object of the canvas holds: the copy's group, its members and its line are
      // then one subtree for the undo of the paste (AC-29).
      const namesGroup = (node: BoardNode) => node.type === 'group'
        && (node.localId === source?.localId || (node.serverId != null && node.serverId === parentId))
      const group = (source && doc.nodes.get(source.localId)) ?? [...doc.nodes.values()].find(namesGroup)
      const link = group?.serverId ?? (group?.tempId != null ? -group.tempId : null) ?? parentId
      for (const memberId of members) {
        const member = doc.nodes.get(memberId)
        if (!member) continue
        // The paste names the link by the client id before its answer (`-tempId` or the link
        // of the op); any name of this link, or a member not linked yet, takes the group.
        const names = (name: number | null | undefined) => name != null
          && (name === parentId || name === -parentId || name === link || name === -link)
        if (names(member.parentId) || member.parentId == null) member.parentId = link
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

  /**
   * Sends the pending operations shortly. A board whose last batch was refused by the server
   * (a 4xx) waits for an explicit flush: the edits of that batch are still on the canvas and
   * sending them again on their own would be refused again.
   */
  function requestFlush(doc: BoardDoc): void {
    const queued = (doc as unknown as { $raw?: BoardDoc }).$raw ?? doc
    if (doc.refused) return
    if (doc.sending) {
      flushQueued.add(queued)
      return
    }
    armTimer(doc, () => {
      flushQueued.delete(queued)
      void flush(doc)
    }, flushTimers)
  }

  /** Cancels the pending flush of the document (see `requestFlush`). */
  function cancelFlush(doc: BoardDoc): void {
    cancelTimer(doc, flushTimers)
    doc.flushTimer = null
  }


  /**
   * N4: the row an insert answer gave is written on the step that sent the insert (`prior.rows`),
   * next to the client id the insert carried. An undo after the page closed and opened the board
   * again finds the object by that key even when the document still draws the client id.
   */
  /** Moves the step's copy of an insert that was named `srv<row>` to the client id */
  function stepCopies(doc: BoardDoc, local: LocalOp | undefined): void {
    if (!local) return
    for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
      if (!step.copies || step.copies[local.localId]) continue
      const alias = `srv${doc.nodes.get(local.localId)?.serverId ?? ''}`
      if (!step.copies[alias]) continue
      const copies = { ...step.copies, [local.localId]: step.copies[alias] }
      delete copies[alias]
      step.copies = toRaw(copies)
    }
  }

  function recordInsertRow(doc: BoardDoc, local: LocalOp, created: string, serverId: number): void {
    for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
      if (step.step.id !== local.step?.id) continue
      for (const item of step.forward) {
        if (item.type !== 'insert' || item.localId !== created) continue
        item.prior = { ...(item.prior ?? {}), rows: [serverId] }
      }
    }
  }

  /** Drops the history entry of a step whose batch the server refused (nothing of it is stored). */
  function discardStep(doc: BoardDoc, stepId: number): void {
    const history = historyOf(doc)
    history.undo = history.undo.filter((entry) => entry.step.id !== stepId)
    history.redo = history.redo.filter((entry) => entry.step.id !== stepId)
    syncHistoryCounts(doc)
  }

  async function reload(doc: BoardDoc): Promise<void> {
    await reloadBoard(doc.id, {})
  }

  function reloadStateOf(doc: BoardDoc): ReloadState {
    const key = rawDocOf(doc)
    let state = reloadStates.get(key)
    if (!state) {
      state = { running: null, queued: false, targetSeq: 0, appliedSeq: 0 }
      reloadStates.set(key, state)
    }
    return state
  }

  /** True when every operation in the batch came from this document's own client. */
  function isOwnBatch(doc: BoardDoc, hint: BoardOpsHint): boolean {
    const ids = hint.clientIds && hint.clientIds.length
      ? hint.clientIds
      : hint.clientId ? [hint.clientId] : []
    return ids.length > 0 && ids.every((id) => id === doc.clientId)
  }

  async function runReload(doc: BoardDoc, state: ReloadState): Promise<void> {
    let rounds = 0
    while (rounds < 6) {
      state.queued = false
      const target = state.targetSeq
      // Never read while a local batch is on the wire or the board is still loading: those
      // ops are neither in `pending` nor committed yet, so replacing the objects here
      // would lose them, and an older load response must not race this refresh.
      for (let i = 0; i < 400 && (doc.sending || doc.loading); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      if (doc.sending || doc.loading) {
        state.queued = true
        rounds += 1
        continue
      }
      let detail: BoardDetailResponse
      try {
        detail = await api.get<BoardDetailResponse>(`/boards/${doc.id}`)
      } catch (e) {
        saveError.value = errorMessage(e)
        return
      }
      // A local save that began during the read may have advanced the board after this
      // snapshot was taken; read again instead of letting the older response win.
      if (doc.sending || doc.loading) {
        state.queued = true
        rounds += 1
        continue
      }
      const detailSeq = Number(detail.opSeq ?? 0)
      if (detailSeq < doc.opSeq) {
        state.queued = true
        rounds += 1
        continue
      }
      // Empty draft text boxes exist only on this canvas and are not in `pending`; keep
      // them (and the selection/editing ids that name them) across a remote refresh.
      const draftIds = new Set(rawDocOf(doc).draftIds)
      const drafts = [...draftIds]
        .map((localId) => [localId, doc.nodes.get(localId)] as const)
        .filter((entry): entry is readonly [string, BoardNode] => !!entry[1])
      // A locally created object keeps its own key after the row is stored; remember that
      // alias by row so the reloaded row keeps it too (selection, editing and pending ops
      // name the object by that key).
      const aliases = new Map<number, string>()
      for (const node of doc.nodes.values()) {
        if (node.serverId != null) aliases.set(node.serverId, node.localId)
      }
      // The queue is copied after the read: edits made while the read was in flight are
      // replayed on top of the fresh rows and stay pending.
      const pending = [...doc.pending]
      doc.title = detail.title ?? ''
      doc.opSeq = detailSeq
      serverQuotes.set(rawDocOf(doc), Date.now())
      replaceNodes(doc, (detail.nodes ?? []).map((raw) => nodeFromServer(raw)))
      for (const [localId, node] of drafts) {
        if (doc.nodes.has(localId)) continue
        doc.nodes.set(localId, node)
        rawDocOf(doc).draftIds.add(localId)
      }
      for (const node of [...doc.nodes.values()]) {
        const row = node.serverId
        if (row == null) continue
        const alias = aliases.get(row)
        if (!alias || alias === node.localId || doc.nodes.has(alias)) continue
        doc.nodes.delete(node.localId)
        node.localId = alias
        doc.nodes.set(alias, node)
        rememberRow(doc, alias, row)
      }
      adoptHistoryKeys(doc, historyOf(doc))
      doc.pending = []
      for (const op of pending) {
        applyLocal(doc, op)
        doc.pending.push(op)
      }
      doc.loaded = true
      doc.revision += 1
      syncHistoryCounts(doc)
      state.appliedSeq = Math.max(state.appliedSeq, detailSeq)
      if (target > detailSeq) state.queued = true
      if (doc.pending.length) requestFlush(doc)
      if (!state.queued) return
      rounds += 1
    }
  }

  /**
   * Sends what is pending until the queue is empty (a refused batch stops the rounds): the
   * undo of a paste waits on it, so the wire of one undo is the inverse step as a whole. It
   * does not wait for a flush the timer holds: it sends the ops itself.
   */
  async function sendNow(boardId: number): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    for (let round = 0; round < 16; round += 1) {
      for (let i = 0; i < 400 && doc.sending; i += 1) await new Promise((resolve) => setTimeout(resolve, 5))
      if (doc.sending || !doc.pending.length) break
      cancelFlush(doc)
      await flush(doc)
      if (doc.saveFailure) break
    }
  }

  /**
   * Sends everything that is pending right now, e.g. before the page is closed. The paste
   * waits on it (`explicit`) to know whether the server has the rows before it says so.
   */
  async function flushNow(boardId: number, explicit = false): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    /**
     * A flush that is already on the wire has to finish before the next round, and one the
     * timer holds (a user action left its ops queued) has to run before the caller says the
     * rows are stored: an explicit flush sends them itself.
     */
    const settle = async () => {
      for (let i = 0; i < 400 && (doc.sending || (!explicit && doc.flushTimer != null && doc.pending.length)); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    }
    await settle()
    // A delayed flush (the paste says it has a copy once the server has the rows) must
    // send at once; the edits of the store keep the timer.
    if (explicit && !doc.sending) {
      cancelFlush(doc)
      await flush(doc)
      // The rest of a paste (its line ends) waits for the answers of its inserts.
      for (let round = 0; round < 16; round += 1) {
        await settle()
        if (doc.sending || !doc.pending.length || doc.saveFailure) break
        cancelFlush(doc)
        await flush(doc)
      }
      return
    }
    for (let round = 0; round < 16; round++) {
      await settle()
      cancelFlush(doc)
      doc.refused = false
      await flush(doc)
      await settle()
      if (!doc.pending.length) break
      if (doc.saveFailure) break
    }
  }

  function localIdOfRow(doc: BoardDoc, rowId: number | null): string | null {
    if (rowId == null) return null
    for (const [localId, id] of doc.restoreCopies) if (id.serverId === rowId) return localId
    for (const node of doc.nodes.values()) if (node.serverId === rowId) return node.localId
    for (const [localId, id] of doc.serverIds) if (id === rowId) return localId
    return null
  }

  /**
   * The id a link (a connection-line end, a quick-create original, a group member) names
   * an object by: its stored server row once the insert was answered, otherwise the
   * negative client id of the pending insert (`node.tempId`). The server resolves a
   * negative id only inside the batch that inserts it; an op naming it in another batch
   * waits for the answer (`waitsForRow`) or has its id resolved to the row (`toWireOps`).
   * A positive temporary id would be read as a row of the table.
   */
  function rowOf(doc: BoardDoc, localId: string): number | null {
    const node = doc.nodes.get(localId)
    // A remembered row wins over the temp id: an object removed right after its insert was
    // answered still names its real row in the undo.
    if (node) {
      const row = node.serverId ?? doc.serverIds.get(localId) ?? null
      if (row != null && row > 0) return row
      const temp = Number(node.tempId)
      if (node.tempId != null && Number.isFinite(temp) && temp !== 0) return temp
      return null
    }
    const row = doc.serverIds.get(localId) ?? null
    return row != null && row > 0 ? row : null
  }

  /**
   * The object id a connector end names, from the connector's data: a stored row (>0) or
   * the client id (<0) of an object whose insert is still waiting.
   */
  function connectorEndLinkId(node: BoardNode, end: 'from' | 'to'): number | null {
    const value = node.data?.[`${end}NodeId`]
    if (value == null) return null
    const id = Number(value)
    return Number.isFinite(id) && id !== 0 ? id : null
  }

  function rowsOf(doc: BoardDoc, localId: string): number[] {
    const node = doc.nodes.get(localId)
    if (node?.serverId != null) return [node.serverId]
    // A row the document read is drawn under `srv<row>` (`localIdOfRow`); a remove the test
    // or the editor names that way finds the row of the object it keeps.
    const keyed = /^srv(\d+)$/.exec(localId)
    const id = doc.serverIds.get(localId) ?? (keyed ? Number(keyed[1]) : undefined)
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

  /**
   * A new step with an id of its own on this board: `pushStep` folds a step into the undo
   * list by its id, and `flush` sends the ops of the head's step together (`op.step.id <=
   * step`), so every user action after the first needs a later id than the ones before it.
   */
  function newStep(doc?: BoardDoc): HistoryStep {
    let id = 0
    if (doc) {
      doc.gestureId += 1
      id = doc.gestureId
    }
    const step = { id, batchOpen: false, connected: false }
    // R6: a reopened document keeps the steps its closed editor had: they are merged into
    // this document's list (by step id, each once) before the first step of the editor
    // takes the list over (R5-N1). The list the buttons read is then this document's own,
    // and a copy of this module cannot swap the proxy that list is keyed by.
    if (doc) mergeResumedHistory(doc)
    // A step of its own: the document does not read another one's history any more (R5-N1).
    delete (toRaw(doc) as unknown as { resumeFrom?: BoardDoc }).resumeFrom
    return { step, forward: [], inverse: [] }
  }

  /** R6: the steps a closed editor kept (`resumeFrom`) go into the reopened document's list. */
  function mergeResumedHistory(doc: BoardDoc): void {
    const resume = (toRaw(doc) as unknown as { resumeFrom?: BoardDoc }).resumeFrom
    if (!resume) return
    const kept = historyOf(resume)
    const own = historyOf(doc)
    if (kept === own) return
    const ids = new Set([...own.undo, ...own.redo].map((entry) => entry.step.id))
    const undo = [...own.undo]
    for (const entry of kept.undo) {
      if (ids.has(entry.step.id)) continue
      ids.add(entry.step.id)
      undo.push(entry)
    }
    const redo = [...own.redo]
    for (const entry of kept.redo) {
      if (ids.has(entry.step.id)) continue
      ids.add(entry.step.id)
      redo.push(entry)
    }
    own.undo = undo.slice(-HISTORY_LIMIT)
    own.redo = redo
    ;(toRaw(own) as BoardHistory).rekeyTo ??= kept.rekeyTo
  }

  /**
   * A step whose ops name each other by the client ids of the inserts in its batch (a line
   * and its links, a paste, a drag and the line ends that follow it): every op of it goes
   * out in one batch, and none waits for a row of its own (`flush`).
   */
  function linkedStep(doc: BoardDoc): HistoryStep {
    // `connected` is written before the step is handed to an op: a field written after the
    // op's first read through the reactive queue would not be seen by `flush`/`isReady`.
    const step = newStep(doc)
    step.step.connected = true
    return step
  }

  function nextZIndex(doc: BoardDoc): number {
    let max = 0
    for (const node of doc.nodes.values()) if (node.zIndex > max) max = node.zIndex
    return max + 1
  }

  /** Raises the given objects above every other object, keeping their relative order. */
  function bringToFront(boardId: number, localIds: string[]): void {
    const doc = docs.get(boardId)
    if (!doc) return
    const raised = [...new Set(localIds.map((localId) => doc.nodes.get(localId)).filter((node): node is BoardNode => !!node))]
      .sort((a, b) => a.zIndex - b.zIndex || a.localId.localeCompare(b.localId))
    if (!raised.length) return
    // An object that has no row yet (a just pasted copy) is part of the step that inserts it:
    // its insert already carries the end of the order, and every other object keeps its own
    // zIndex (a copy is pasted with the same zIndex as its source, F-22).
    if (raised.some((node) => node.serverId == null)) {
      const step = newStep(doc)
      // The rows of the objects the copies are drawn above are on the server: the objects
      // that moved down for them name their rows (a copy itself has none yet).
      for (const node of raised) {
        if (node.serverId == null) continue
        const top = nextZIndex(doc)
        if (node.zIndex === top) continue
        const op = reorderOp(node.localId, top, node.zIndex)
        applyLocal(doc, op)
        op.step = step.step
        step.forward.push(op)
        doc.pending.push(op)
      }
      if (!step.forward.length) return
      pushStep(doc, step)
      doc.opCount += 1
      requestFlush(doc)
      return
    }
    const others = [...doc.nodes.values()].filter((node) => !raised.includes(node)).sort((a, b) => a.zIndex - b.zIndex)
    const list = [...others, ...raised]
    const step = linkedStep(doc)
    for (let i = 0; i < list.length; i++) {
      const item = list[i]
      if (item.zIndex === i + 1) continue
      const op = reorderOp(item.localId, i + 1, item.zIndex)
      applyLocal(doc, op)
      op.step = step.step
      step.forward.push(op)
      doc.pending.push(op)
    }
    if (!step.forward.length) return
    pushStep(doc, step)
    doc.opCount += 1
    requestFlush(doc)
  }

  /**
   * A press that starts an object with its tool and drags it before the release (D-2): the
   * moves travel with the insert, so the release writes one op and a reload never shows the
   * place of the press. The step the press opened leaves the history; the create is one
   * action, and a drag of the object that comes later is a step of its own (D-2b).
   */
  function moveOntoCreate(doc: BoardDoc, step: HistoryStep, createStep: HistoryStep): HistoryStep {
    const insert = createStep.forward.find((op) => op.type === 'insert')
    if (!insert) return step
    const moved = step.forward.filter((op) => op.localId === insert.localId)
    if (!moved.length) return step
    // The insert carries where the object is at the end of the press: one op is written for
    // the whole create, so a release or a reload never shows the place of the press (D-2).
    const node = insert.payload.node as Record<string, unknown> | undefined
    if (node) {
      for (const op of moved) {
        for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
          if (typeof op.payload[key] === 'number') node[key] = op.payload[key]
        }
      }
    }
    // The moves of the same press are part of the insert; the queue must not send them with
    // the id of a step that leaves the history.
    rawDoc(doc).pending = rawDoc(doc).pending.filter((op) => op.type !== 'transform' || op.localId !== insert.localId)
    // The press that drew the object opened its step before the insert was made: it and a
    // step the history kept before (a create written while another kept the same id) leave.
    const staged = new Set<number>([step.step.id, createStep.step.id, ...createStep.forward.map((op) => op.step?.id).filter((id): id is number => id != null)])
    historyOf(doc).undo = historyOf(doc).undo.filter((entry) => !staged.has(entry.step.id))
    historyOf(doc).undo.push(toRaw(createStep))
    historyOf(doc).redo = []
    historyVersion.value += 1
    doc.endDragInCreate = null
    syncHistoryCounts(doc)
    return createStep
  }

  function beginGesture(boardId: number): void {
    const doc = ensureDoc(boardId)
    if (openSteps.has(toRaw(doc))) return
    // The press that starts a gesture is a user action like any other: it sends what waits
    // (a shortcut that moved the selection leaves its ops queued with no timer of their own).
    if (doc.pending.length && !doc.sending) requestFlush(doc)
    doc.gestureId += 1
    openSteps.set(toRaw(doc), { step: { id: doc.gestureId }, forward: [], inverse: [] })
  }

  /**
   * The press of a drawing tool (D-2): the editor says so before it creates the object, so
   * the insert of that press is a create, not a change inside a move step. A create never
   * carries another change (a paste of one object, a member of a group); it is one step.
   */
  function beginCreate(boardId: number): void {
    const doc = ensureDoc(boardId)
    rawDoc(doc).creating = true
  }

  /** Closes the open step. A gesture that changed nothing leaves no step. */
  function endGesture(boardId: number): void {
    const doc = docs.get(boardId)
    const open = doc ? openSteps.get(toRaw(doc)) : undefined
    if (!doc || !open) return
    const step = open
    openSteps.delete(toRaw(doc))
    if (!step.forward.length) return
    // A drag out of a tool's press: the create it moves is the object the press just made.
    const create = rawDoc(doc).endDragInCreate
    // A press of a drawing tool creates the object and drags it before the release: its
    // moves name the object the press just made (`endDragInCreate`).
    const object = create?.forward.find((op) => op.type === 'insert')?.localId
    const drawn = !!object && !!rawDoc(doc).creating && step.forward.every((op) => op.type === 'transform' && op.localId === object)
    if (create && drawn) {
      // A press that created the object and moved it: the moves travel with the insert, and
      // the steps the press opened leave the history (one action, one undo, D-2).
      moveOntoCreate(doc, step, create)
      return
    }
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
    // The step of a user gesture is a new action, even when its ops were sent while the redo
    // that made them was still on the wire (`replayingStepIds`): it drops the redo left.
    pushStep(doc, step)
    // A resize writes the size when the handle is pressed and the place of the box while the
    // pointer moves. The second report of the release opens a step of its own, which by then
    // holds positions only: its step joins the size step, so one undo restores the whole box
    // (AC-14). A report that moved nothing opens no step at all.
    const undo = historyOf(doc).undo
    const previous = undo.length > 1 ? undo[undo.length - 2] : undefined
    if (previous && step.forward.every((op) => op.type === 'transform' && !('width' in op.payload)
      && !('height' in op.payload) && !('rotation' in op.payload))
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

  function pushStep(doc: BoardDoc, step: HistoryStep, keepRedo = false): void {
    // A step whose ops are already sent is one step in the undo history, however many
    // batches carried it (it is recorded when its last op is written).
    const history = historyOf(doc)
    if (!history.undo.some((entry) => entry.step.id === step.step.id)) history.undo.push(toRaw(step))
    if (historyOf(doc).undo.length > HISTORY_LIMIT) historyOf(doc).undo.shift()
    // The answer of a replay records that step again (`replayingStepIds`): its own step does
    // not drop the redo left (D-2 R-b). A new user action does.
    // A move of existing objects (a drag, a resize) is a new action, but the redo left by an
    // undo still follows it: one redo draws the move again, the next the step the undo wrote
    // before it (D-2 R-b). Only an action that brings new content (an insert, a group, a
    // delete, a paste) drops the redo left.
    const newContent = step.forward.some((op) => op.type !== 'transform')
    if (!keepRedo && !doc.replayingStepIds.has(step.step.id) && newContent) historyOf(doc).redo = []
    historyVersion.value += 1
    syncHistoryCounts(doc)
  }

  function enqueue(doc: BoardDoc, op: LocalOp, options: { delayed?: boolean; step?: HistoryStep } = {}): void {
    // Rows loaded before anchors existed (or a document kept in memory across an update)
    // have no anchor yet: read the point they currently sit on before the transform moves
    // the object, so even the first move keeps the arrow at that exact spot.
    prepareAnchorsForTransform(doc, op)
    const { delayed = false, step: given } = options
    const step = given ?? (delayed ? openSteps.get(toRaw(doc)) ?? null : null)
    if (step) {
      pushLocalOp(doc, step, op)
      refreshFollowingConnectors(doc, followedBy(doc, op, step), step)
      // G-6: a member's new box moves the group row with it, in the same undo step.
      if (op.type === 'transform') syncGroupFrames(doc, op.localId, (groupOp) => {
        groupOp.step = step.step
        step.forward.push(groupOp)
        plainDoc(doc).pending.push(groupOp)
      })
      doc.opCount += 1
      requestFlush(doc)
      return
    }
    // Between user actions: one op is one step.
    const own = newStep(doc)
    const wires = toWireOpsFromBoardOps(doc, op)
    applyLocal(doc, op)
    op.step = own.step
    own.forward.push(op)
    doc.pending.push(...wires)
    if (op.type === 'transform') syncGroupFrames(doc, op.localId, (groupOp) => {
      groupOp.step = own.step
      own.forward.push(groupOp)
      doc.pending.push(...toWireOpsFromBoardOps(doc, groupOp))
    })
    pushStep(doc, own)
    doc.opCount += 1
    requestFlush(doc)
  }

  /**
   * G-6: the rows of the groups a moved member belongs to keep the box of the members.
   * A group row's own x/y/width/height are what the library and the reload read; the canvas
   * draws the frame from the members, so a stale group row disagreed with the frame after a
   * drag, resize or a member's own transform. Every ancestor group is recomputed from its
   * members (connectors are not part of the frame), bottom-up, and its transform is applied
   * and handed to `attach` so it joins the same undo step as the change that triggered it.
   */
  function syncGroupFrames(doc: BoardDoc, changedLocalId: string, attach: (op: LocalOp) => void): void {
    const namesGroup = (group: BoardNode, parent: string | number | null): boolean => {
      if (parent == null) return false
      if (group.localId === parent) return true
      const key = Number(parent)
      if (!Number.isFinite(key)) return false
      return (group.serverId != null && (key === group.serverId || key === -group.serverId))
        || (group.tempId != null && (key === group.tempId || key === -group.tempId))
    }
    let current: BoardNode | undefined = doc.nodes.get(changedLocalId)
    if (!current || current.type === 'group' || current.type === 'connector') return
    const seen = new Set<string>()
    while (current && current.parentId != null && seen.size < 64) {
      const child: BoardNode = current
      const group = [...doc.nodes.values()].find((other) => other.type === 'group'
        && other.localId !== child.localId && namesGroup(other, child.parentId))
      if (!group || seen.has(group.localId)) break
      seen.add(group.localId)
      const members = [...doc.nodes.values()].filter((member) => member.localId !== group.localId
        && member.type !== 'connector' && namesGroup(group, member.parentId))
      if (members.length) {
        const box = unionBox(members.map((member) => nodeBounds(member)))
        const patch: { x?: number; y?: number; width?: number; height?: number } = {}
        if (Math.abs(box.x - group.x) > 1e-6) patch.x = box.x
        if (Math.abs(box.y - group.y) > 1e-6) patch.y = box.y
        if (Math.abs(box.width - group.width) > 1e-6) patch.width = box.width
        if (Math.abs(box.height - group.height) > 1e-6) patch.height = box.height
        if (Object.keys(patch).length) {
          const groupOp = transformOp(group.localId, patch, {
            x: group.x, y: group.y, width: group.width, height: group.height,
          })
          applyLocal(doc, groupOp)
          attach(groupOp)
        }
      }
      current = group
    }
  }

  /**
   * Gives the attached ends of connection lines an anchor from the object's geometry before
   * a transform is applied, for rows that do not carry one yet. The previous geometry comes
   * from the transform's `prior` when it has it (a drag preview of one move), and otherwise
   * from the object itself, which is still at its old place before the op is applied.
   */
  function prepareAnchorsForTransform(doc: BoardDoc, op: LocalOp): void {
    if (op.type !== 'transform') return
    const node = doc.nodes.get(op.localId)
    if (!node || node.type === 'connector' || node.type === 'group') return
    const row = rowOf(doc, op.localId)
    if (row == null) return
    const prior = (op.prior ?? {}) as Record<string, unknown>
    const before = { ...node } as BoardNode
    for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
      if (typeof prior[key] === 'number') before[key] = prior[key] as number
    }
    for (const connector of doc.nodes.values()) {
      if (connector.type !== 'connector') continue
      for (const end of ['from', 'to'] as const) {
        if (connectorEndLinkId(connector, end) !== row) continue
        if (connectorAnchorOf(connector, end)) continue
        const point = connectorEnds(connector)[end]
        connector.data = { ...(connector.data ?? {}), [`${end}Anchor`]: connectorAnchorFor(before, point) }
      }
    }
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
    // A paste brings inserts, a group link and line ends that name each other.
    const step = linkedStep(doc)
    const copies: Record<string, BoardNode> = {}
    for (const op of ops) {
      if (op.type === 'insert') {
        const node = nodeFromPayload(op.localId, (op.payload.node as Record<string, unknown>) ?? {})
        node.tempId = Number((op.payload.node as { id?: unknown } | undefined)?.id) || null
        copies[op.localId] = cloneNode(node)
      }
      if (op.type !== 'insert' && op.type !== 'reparent' && !doc.nodes.has(op.localId)) continue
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
    requestFlush(doc)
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
      case 'updateSubtype': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        if (op.prior == null) op.prior = { subtype: node.subtype }
        node.subtype = String(op.payload.subtype ?? node.subtype)
        break
      }
      case 'updateData': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        const data = op.payload.data as Record<string, unknown> | undefined ?? {}
        if (op.prior == null) op.prior = { data: JSON.parse(JSON.stringify(node.data ?? {})) }
        const merged = { ...node.data, ...data }
        // A `remove` op takes the named keys away (the undo of a change that added a key:
        // the `ends` of a drawn line). A merge cannot take a key away.
        const remove = op.payload.remove as string[] | undefined ?? []
        for (const key of remove) delete merged[key]
        node.data = merged
        break
      }
      case 'reorder': {
        const node = doc.nodes.get(op.localId)
        if (!node) return
        if (op.prior == null) op.prior = { zIndex: node.zIndex }
        node.zIndex = Number(op.payload.zIndex ?? node.zIndex)
        break
      }
      case 'reparent': {
        const parentLocalId = op.payload.parentLocalId as string | null | undefined
        const parent = parentLocalId ? doc.nodes.get(parentLocalId) : null
        const link = parent
          ? (parent.serverId ?? (parent.tempId != null && parent.tempId < 0 ? -parent.tempId : parent.tempId) ?? null)
          : (typeof op.payload.parentId === 'number' ? op.payload.parentId as number : null)
        for (const memberId of (op.payload.memberIds as string[] | undefined ?? [])) {
          const member = doc.nodes.get(memberId)
          if (member) member.parentId = link
        }
        break
      }
      default:
        applyLocalOp(doc.nodes, op, () => nextZIndex(doc))
    }
    doc.revision += 1
  }

  function syncHistoryCounts(doc: BoardDoc): void {
    // The sizes are read from the history itself. A `ref` written here (inside a `setTimeout`
    // of the editor, or a watcher of the store) can keep the value it first saw through a
    // proxy Pinia answers later, so the buttons of the editor read `historyView` instead.
    void doc
    const undo = historyOf(doc).undo.length
    const redo = historyOf(doc).redo.length
    undoCount.value = undo
    redoCount.value = redo
    historyCounts.value = { undo, redo }
    historyView.value = { undo, redo, version: historyVersion.value }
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
    return finishMoveFor(boardId, at, origins)
  }

  /**
   * Whether the open gesture is the drag of objects. The store names the objects of a drag
   * when it starts one; a resize or a rotation leaves that list empty, and the editor must
   * not replay the positions of an earlier drag on the box the resize is writing (D1).
   */
  function isMoveGesture(boardId: number): boolean {
    const doc = docs.get(boardId)
    if (!doc) return false
    const step = openSteps.get(toRaw(doc))
    if (!step) return false
    // A resize writes the object's whole box as it goes. Skipping its last report loses the
    // exact size, while the positions of the object's drag are the one thing the box must
    // not take.
    return step.forward.some((op) => {
      const patch = op.payload as { x?: unknown; y?: unknown }
      return op.type === 'transform' && op.localId !== '' && !('width' in patch) && !('height' in patch) && !('rotation' in patch)
    })
  }

  function finishMoveFor(boardId: number, at: { x: number; y: number }, origins: { start: { x: number; y: number }; items: { localId: string; patch: { x: number; y: number } }[] }): void {
    const doc = docs.get(boardId)
    if (!doc) return
    const dx = Number(at.x) - Number(origins.start.x)
    const dy = Number(at.y) - Number(origins.start.y)
    if (!dx && !dy) return
    const step = openSteps.get(toRaw(doc))
    // One batch for the rest of the step (the objects and the lines that follow them).
    if (step) step.step.batchOpen = true
    const items = origins.items
      .filter((item) => doc.nodes.has(item.localId))
      .map((item) => ({ localId: item.localId, patch: { x: item.patch.x + dx, y: item.patch.y + dy } }))
    for (const item of items) enqueue(doc, transformOp(item.localId, item.patch), step ? { step } : {})
    if (step) step.step.batchOpen = false
    // The line of every moved object follows it: a group drag lists its members, one that
    // lists only the group carries every member under it (AC-17).
    const moved = items.map((item) => item.localId)
    for (const item of items) {
      const node = doc.nodes.get(item.localId)
      if (!node || node.type !== 'group') continue
      const groupRow = node.serverId
      for (const member of doc.nodes.values()) {
        const parent = member.parentId
        if (groupRow != null ? parent === groupRow : parent == null || parent < 0) moved.push(member.localId)
      }
    }
    refreshFollowingConnectors(doc, moved, step ?? null)
    doc.opCount += 1
    requestFlush(doc)
  }

  /** Sends the pending operations of a board to the server. */
  async function flush(doc: BoardDoc): Promise<void> {
    if (doc.sending || doc.refused) return
    cancelFlush(doc)
    const queuedKey = (doc as unknown as { $raw?: BoardDoc }).$raw ?? doc
    flushQueued.delete(queuedKey)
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
    // The ops of a step travel together: the step of the first op goes out as a whole (the
    // ops on top of it in the queue), and the queue's earlier steps keep their own order.
    const ready = takeReadyOps(doc)
    const isReplay = (op: LocalOp) => op.type === 'insert' && !!(op.prior as { replay?: boolean } | undefined)?.replay
    // One batch at a time, for the op that is first in the queue and the ops of its user
    // action: a paste is an insert plan and a group link that names its client ids, and those
    // have to be sent together (a line end waits for the rows of its inserts).
    // Every op of the step that goes out travels together: a drag's objects and the line ends
    // that follow them, a line just drawn and its links, a paste and its group. They name
    // each other by the client ids of the inserts in that same batch, so none may be left
    // behind for a later batch (its ids could no longer be resolved). `takeReadyOps` already
    // says which ops can go now (`ready`, a whole step); the steps on top keep their order.
    const batch = ready.filter((op) => op.type !== "insert" || isReplay(op) || !insertAlreadyStored(doc, op))
    if (!batch.length) return
    const planned = new Map<LocalOp, number | string | null>()
    // An object an undo / redo brings back (`restore`) is a new row as well.
    for (const op of batch) if (op.type === 'restore') planned.set(op, newClientNodeId())
    // The client id every insert of this batch carries (the paste's ids stay, as AC-29 needs
    // the line ends to name them); a group's insert names itself.
    const insertIds = new Map<string, number>()
    for (const op of batch) {
      if (op.type !== 'insert') continue
      const node = op.payload.node as Record<string, unknown> | undefined
      if (!node) continue
      const carried = Number(node.id)
      const declared = Number((node as { clientId?: unknown }).clientId)
      if (declared < 0) node.id = declared
      else if (!(carried < 0)) node.id = newClientNodeId()
      insertIds.set(op.localId, Number(node.id))
      // A refused paste is taken off the canvas; a request that was already on the wire when
      // its sockets came back does not store an object the refusal dropped.
      if (!doc.nodes.has(op.localId)) throw new ApiError(400, '本次修改已被拒绝')
      // A group made on the canvas (or brought back by an undo) names its members by the
      // client id of its insert (`clientId`); the insert sends that id. The group's own link
      // is named by the id the insert carries (`parentId: 3` is the insert `-3`).
      const carriedId = Number(node.id)
      if (declared < 0) {
        for (const other of batch) {
          if (other === op) continue
          if (other.payload.parentId === carried) other.payload.parentId = declared
          const link = other.payload.node as Record<string, unknown> | undefined
          if (link && Number(link.id) === carried) link.id = declared
        }
      }
      // The link of the group names the id its insert carries (`parentId` of the group op was
      // the positive id it is drawn with, `3` for the insert `-3`).
      if (node.type === 'group') {
        for (const other of batch) {
          if (other.type !== 'group') continue
          const parentId = Number(other.payload.parentId)
          // The group's insert carries its link (the paste's `parentId`, the negated temp id
          // of a group made on the canvas, or the positive id a redo kept): the link of the
          // batch is the client id the insert carries, and the members follow its row.
          if (parentId === carried || parentId === -carried || parentId === carriedId || parentId === -carriedId) {
            other.payload.parentId = carriedId
          }
        }
      }
    }
    for (const op of batch) {
      const id = insertIds.get(op.localId)
      if (id != null) planned.set(op, id)
    }
    // An op that needs a row waits for the insert of its object (the caller keeps it pending).
    // A group link of a paste names its inserted members: it has to see their client ids.
    const plannedInserts = batch.filter((op) => op.type === 'insert' || op.type === 'tryRestore')
    // An op whose insert waits in `doc.pending` still names its object by the client id that
    // insert carries (`tempId` on the canvas). The server resolves a negative value inside
    // the batch that inserts it; a later batch would fail (`连线端点对象不存在`).
    const clientIds = new Map<LocalOp, number | string | null>()
    for (const op of batch) {
      const insert = plannedInserts.find((item) => item.localId === op.localId)
      if (op.type === 'insert') {
        clientIds.set(op, planned.get(op) ?? null)
        continue
      }
      const id = plannedTempOf(doc, op.localId)
      clientIds.set(op, insert ? planned.get(insert) ?? null : id)
    }
    const batchReady = batch.filter((op) => {
      // An op that is not an insert of the head's step names an object by the client id of
      // an insert of this batch when it has no row yet (the line ends of a line just drawn).
      const ownInsert = plannedInserts.some((item) => item.localId === op.localId)
      if (op.type !== 'insert' && !ownInsert && !isReady(doc, op)) return false
      if (op.type === 'reparent') return true
      if (op.type !== 'group') return true
      // A group link of the head's own step is a paste (it waits for its members' rows until
      // those answers are in) or the group row of a paste; it is sent only with every member.
      // Every member is in front of the link: a paste inserts them, or their answers are in.
      return (op.payload.memberIds as string[] | undefined ?? [])
        .every((localId) => plannedInserts.some((item) => item.localId === localId) || serverIdOf(doc, localId) != null)
    })
    // An insert answers with its planned client id; another op with the id of the insert of
    // its object in this batch (`null` when that object is not inserted here).
    const plannedIds = (op: LocalOp) => {
      // The insert itself answers with the client id it carries (`node.id`, set above).
      if (op.type === 'insert') {
        const id = Number((op.payload.node as { id?: unknown } | undefined)?.id)
        return Number.isFinite(id) ? id : null
      }
      return clientIds.get(op) ?? null
    }
    // An op of a pasted object names it by the client id of its insert (`tempId` on the
    // canvas) while that insert waits; a negative id `toWireOps` must not read as a client
    // id of an insert that is not in this batch. Once the insert is answered the row is
    // known, and an op of a step without an insert names it.
    const rowOnWire = (localId: string) => {
      // An object this batch inserts is named by the client id its insert carries.
      const own = insertIds.get(localId)
      if (own != null && own < 0) return own
      const tempId = Number(doc.nodes.get(localId)?.tempId)
      if (Number.isFinite(tempId) && tempId < 0) {
        for (const node of doc.nodes.values()) if (node.tempId === tempId && node.serverId != null) return node.serverId
        for (const [localId, row] of doc.serverIds) {
          const key = doc.nodes.get(localId)
          if (key?.tempId === tempId && row > 0) return row
        }
        return null
      }
      return rowOf(doc, localId)
    }
    // A negative id names a row of an insert that is not in this batch: the server cannot
    // resolve it (400) and the rows of the batch would be written for nothing. The op keeps
    // its client id until its insert is in the same batch (`op.prior.clientRow`).
    const strayOf = (op: WireOp) => {
      // A client id of an insert in this batch is what the server resolves; any other
      // negative id (a row that is not there) would be refused for the whole batch. Only the
      // connection-line end keys name rows: other negative numbers are data (a flip's
      // scaleX = -1, coordinates) and must not be read as ids.
      const stray = (id: unknown) => typeof id === 'number' && id < 0 && !batchClientIds.has(id)
      if (op.type === 'insert') {
        // An insert's own connector ends may still name an object whose insert is not in
        // this batch: `toWireOps` resolves answered client ids to rows; an unresolved one
        // holds the batch instead of being sent as a negative row.
        const data = (op.payload.node as { data?: Record<string, unknown> } | undefined)?.data
        if (!data || typeof data !== 'object') return false
        return Object.entries(data).some(([key, value]) => CONNECTOR_END_DATA_KEYS.has(key) && stray(Number(value)))
      }
      const payload = op.payload as { parentId?: unknown; memberIds?: unknown[]; data?: Record<string, unknown> }
      if (op.type === 'group') {
        // `toWireOps` named the members by their rows: a member of this batch names the
        // client id of its insert, and the server resolves it inside the batch.
        const memberIds = batch.find((item) => item.opId === op.opId)?.payload.memberIds as string[] | undefined ?? []
        // A member with no row that no insert of this batch creates is not named by the
        // client id: the group waits (nothing half-applied reaches the server).
        return memberIds.some((localId) => serverIdOf(doc, localId) == null && !plannedInserts.some((item) => item.localId === localId) && plannedTempOf(doc, localId) == null)
      }
      if (stray(op.nodeId)) return true
      return Object.entries(payload.data ?? {}).some(([key, value]) => CONNECTOR_END_DATA_KEYS.has(key) && stray(Number(value)))
    }
    const rowOfClient = (clientId: number): number | null => {
      for (const node of doc.nodes.values()) if (node.tempId === clientId && node.serverId != null) return node.serverId
      return null
    }
    // A negative data value is resolved by the server only inside the batch that inserts it:
    // an end of an object of an earlier paste is written with the row of that object. When
    // the answer of its insert has not arrived yet, the op does not go.
    // N5: declared before `toWireOps`, whose `strayOf` reads it; after the call it was in its
    // temporal dead zone, `flush` threw, and the second batch (the ends of a just inserted
    // line, whose ends name stored objects) was never sent. `waitsForRow` must not read it
    // either: `batchReady` and the client ids are read before it, and they would cache a row
    // as unknown while it is still uninitialised.
    const batchClientIds = new Set(batch.filter((item) => item.type === 'insert')
      .map((item) => planned.get(item) as number))
    // The rows the same batch brings back with `tryRestore` are rows for every link of it.
    for (const restored of batch.filter((item) => item.type === 'tryRestore')) {
      const row = Number(restored.payload.nodeId)
      if (Number.isFinite(row) && row > 0) batchClientIds.add(row)
    }
    const waitsForRow = (op: LocalOp): boolean => {
      if (op.type !== 'updateData') return false
      for (const [key, value] of Object.entries(op.payload.data as Record<string, unknown> ?? {})) {
        // Only the connection ends name rows; a negative number elsewhere is data (flip).
        if (!CONNECTOR_END_DATA_KEYS.has(key)) continue
        if (typeof value !== 'number') continue
        const id = Number(value)
        // Positive ids are rows that are already stored; only negative ids are client ids
        // that have to wait for the insert of their object in this batch or an answer.
        if (id >= 0) continue
        if (plannedInserts.some((insert) => planned.get(insert) === id)) continue
        if (rowOfClient(id) == null) return true
      }
      return false
    }
    const wire = toWireOps(batchReady, rowOnWire, plannedIds, undefined, rowOfClient)
    // The objects of a step that creates them go with their inserts (an end of a copied line
    // is resolved inside its batch). An op that waits for a row does not drag the other ops
    // of its batch along: the batch is sent without it, and the op waits for the answers.
    const waiting = batchReady.filter(waitsForRow)
    const sentNow = batchReady.filter((op) => !waitsForRow(op))
    // N5: an op that only waits for the row of an object whose insert is in this same batch
    // goes with that insert (the server names the row by the client id the insert carries).
    // The first send used to go out with the insert alone and the ends waited for the next
    // send, which re-read the client ids of an insert already answered and lost them.
    const isInsert = (op: LocalOp) => op.type === 'insert' || op.type === 'tryRestore'
    const joinsInsert = (op: LocalOp) => waiting.includes(op)
      && sentNow.some((other) => isInsert(other) && other.localId === op.localId)
    const sent = batchReady.filter((op) => !waitsForRow(op) || joinsInsert(op))
    const left = batchReady.filter((op) => !sent.includes(op))
    if (!sent.length && waiting.length) {
      // Nothing of the batch can go now (the rows it names are not written yet): the batch
      // waits as it is, unmapped, so its next send joins the inserts it needs.
      doc.pending = [...batch, ...doc.pending]
      return
    }
    const wireNow = left.length ? toWireOps(sent, rowOnWire, plannedIds, undefined, rowOfClient) : wire
    if (!wireNow.length) {
      doc.pending = [...batch, ...doc.pending]
      return
    }
    if (wireNow.some(strayOf)) {
      doc.pending = [...batch, ...doc.pending]
      return
    }
    // Whatever did not fit waits for the answer of this batch, in front of the older ops.
    doc.sending = true
    saveError.value = null
    doc.saveFailure = null
    const batchesBefore = doc.batches
    let conflict: { status: number; message: string } | null = null
    try {
      const result = await api.post<OpsResponse>(`/boards/${doc.id}/ops`, {
        baseSeq: doc.opSeq,
        clientId: doc.clientId,
        ops: wireNow,
      })
      doc.failures = 0
      serverQuotes.set(key, Date.now())
      doc.opSeq = Number(result.seq ?? doc.opSeq)
      const byId = new Map<string, LocalOp>()
      for (const op of batch) byId.set(op.opId, op)
      for (const sent of wireNow) {
        // An op that goes out as a different shape than the batch planned it is still its
        // own op; only a renumbered wire op (`opId-2`, a restore) has to be found by prefix.
        const source = byId.get(sent.opId) ?? byId.get(sent.opId.replace(/-\d+$/, '').replace(/-[a-z0-9]+$/, ''))
        if (source) doc.sent.set(sent.opId, source)
      }
      // The applied ops are checked against the shape the server answers (an insert carries
      // its node and a group link parentId and memberIds), not the shape they were sent in.
      // The sent ops are the ones whose answers pair with the objects of the batch (the
      // applied list can be shorter: two updates of one object merge).
      applyServerOps(doc, result.ops ?? [], result.ops ?? [], batch)
      attachGroupMembers(doc, result.ops ?? [], wireNow)
      doc.sent.clear()
      // What waits for these answers goes out at once: the rest of one paste (its line ends and
      // any op the answer completes) is sent as soon as the rows it names are known, in one
      // batch when that is possible (the ends name the rows of the copies).
      if (left.length) {
        doc.pending = [...left, ...doc.pending]
        if (!doc.sending) void flush(doc)
      }
    } catch (e) {
      doc.batches += 1
      doc.pending = [...batch, ...doc.pending]
      doc.sent.clear()
      // The server writes a batch as a whole or not at all: the objects whose insert it
      // refused are not on the server, so the canvas does not keep them as if they were
      // (a refusal must not leave a copy that a refresh loses or an orphan row).
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 404 && e.status !== 409
      if (refused && doc.batches === batchesBefore) {
        // The objects a refused insert creates did not reach the server. They are taken off
        // the canvas and their step is dropped: a refusal is visible (the error stays) and
        // the copies are not kept as saved objects a refresh would lose, nor can the next
        // batches name them by a client id the server never wrote.
        const created = new Set(batch.filter((op) => op.type === 'insert' || op.type === 'restore' || op.type === 'tryRestore').map((op) => op.localId))
        const stepId = batch.find((op) => op.type !== 'insert' || isReplay(op))?.step?.id
        if (stepId != null) discardStep(doc, stepId)
        // A redo whose row the undo no longer holds (a reload or another change replaced it)
        // cannot come back: the object leaves the canvas, as the refusal says (AC-23).
        const redoLocal = new Set(batch.filter((op) => op.type === 'tryRestore').map((op) => op.localId))
        for (const localId of redoLocal) {
          doc.nodes.delete(localId)
          doc.restoreCopies.delete(localId)
        }
        for (const op of batch) {
          if (op.type === 'tryRestore') op.prior = { ...(op.prior ?? {}), rejected: true }
        }
        for (const localId of created) {
          doc.nodes.delete(localId)
          doc.serverIds.delete(localId)
          doc.restoreCopies.delete(localId)
        }
        doc.pending = doc.pending.filter((op) => !created.has(op.localId) && !redoLocal.has(op.localId)
          && (stepId == null || op.step?.id !== stepId))
        // The undo that kept rows for the refused redo gives its place back: the object was
        // never stored (nothing is kept for a redo).
        if (redoLocal.size) {
          const redoStep = historyOf(doc).undo.pop()
          if (redoStep) historyOf(doc).redo.push(toRaw(redoStep))
          for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
            for (const item of step.forward) if (item.type === 'tryRestore') item.prior = { ...(item.prior ?? {}), rejected: true }
          }
          if (redoStep) {
            // The copy the redo would have drawn is no object of this board any more: the row
            // it asked for is not there, so nothing is drawn (AC-23).
            for (const localId of redoLocal) {
              doc.nodes.delete(localId)
              doc.restoreCopies.delete(localId)
              doc.serverIds.delete(localId)
            }
            predict(doc, redoStep, true)
            doc.revision += 1
          }
        }
        doc.revision += 1
      }
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) {
        doc.failures = 0
        conflict = { status: e.status, message: errorMessage(e) }
      } else {
        // A refused redo of a new object (AC-23): the row the undo kept is gone (another change
        // replaced it), so the object stays undone, no new row is written, and the failure stays
        // visible. The redo step is marked rejected so a later flush does not send it again.
        const refusedRedo = new Set(batch.filter((op) => op.type === 'tryRestore').map((op) => op.localId))
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && refusedRedo.size) {
          for (const localId of refusedRedo) {
            doc.nodes.delete(localId)
            doc.restoreCopies.delete(localId)
            doc.serverIds.delete(localId)
          }
          const redoStep = historyOf(doc).undo.pop()
          if (redoStep) {
            historyOf(doc).redo.push(toRaw(redoStep))
            for (const item of redoStep.forward) if (item.type === 'tryRestore') item.prior = { ...(item.prior ?? {}), rejected: true }
          }
          doc.revision += 1
        }
        // A 4xx refuses the batch itself: sending it again would only be refused again. The
        // edits stay on the canvas, and the next user action (an edit, an undo, an explicit
        // flush) tries the batch once more. Only a connection error or a 5xx is retried.
        doc.refused = e instanceof ApiError && e.status >= 400 && e.status < 500
        doc.failures = doc.refused ? 0 : doc.failures + 1
        if (doc.failures >= MAX_SAVE_ATTEMPTS) doc.failures = 0
        saveError.value = errorMessage(e)
        doc.saveFailure = saveError.value
      }
    } finally {
      doc.sending = false
      if (doc.refused) doc.flushTimer = null
      if (conflict) {
        // Let the reload loop see `sending` cleared; the rejected batch is already back at
        // the head of `pending` and is replayed on top of the fresh rows.
        await reload(doc)
        saveError.value = conflict.status === 404
          ? '画板对象已不存在，本次修改未生效'
          : `画板保存冲突：${conflict.message}`
        doc.saveFailure = saveError.value
      }
      const queued = flushQueued.has(queuedKey)
      flushQueued.delete(queuedKey)
      if (doc.pending.length && queued && !doc.refused) {
        void flush(doc)
      } else if (doc.pending.length) {
        requestFlush(doc)
      }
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

  /**
   * The client id the insert of `localId` carries in this batch (a negative id), or null.
   * The paste puts it on the insert itself; a copy on the canvas keeps it as its temp id.
   */
  function plannedTempOf(doc: BoardDoc, localId: string, batch?: LocalOp[]): number | null {
    // The local id of a step may be the row's name (`srv12`) while the object of the canvas
    // is the one a load gave that row: both name the same object.
    const node = doc.nodes.get(localId) ?? [...doc.nodes.values()].find((item) => item.serverId != null && serverIdOf(doc, item.localId) === serverIdOf(doc, localId))
    const insert = (batch ?? doc.pending).find((op) => op.type === 'insert' && (op.localId === localId || op.localId === node?.localId))
    const id = Number(insert
      ? (insert.payload.node as { id?: unknown } | undefined)?.id
      : node?.tempId)
    return Number.isFinite(id) && id < 0 ? id : null
  }

  function isReady(doc: BoardDoc, op: LocalOp): boolean {
    if (op.type === 'insert') return true
    if (op.type === 'undoRemove' && ((op.prior?.rows as number[] | undefined) ?? []).length > 0) return true
    if (op.type === 'undoRemove' && ((op.prior?.rows as number[] | undefined) ?? []).length > 0) return true
    // The undo names stored rows, and the redo names the row and the nonce the undo got (AC-23).
    if (op.type === 'undoRemove') return ((op.prior?.rows as number[] | undefined) ?? []).length > 0
    if (op.type === 'tryRestore') {
      const nonce = String(op.prior?.nonce ?? op.payload.nonce ?? '')
      // A redo refused for a nonce the server no longer holds is final: the batch would be
      // refused again, so it is dropped instead of blocking the ops behind it (AC-23).
      if (!(Number(op.payload.nodeId) > 0) || !nonce) return false
      if ((op.prior as { rejected?: boolean } | undefined)?.rejected) return false
      return true
    }
    if ((op.prior as { rejected?: boolean } | undefined)?.rejected) return false
    // The links writing the ends of a line that is inserted by the same step: its insert is
    // in front of them in the queue and its client id names it (`rowOnWire` in `flush`).
    if (op.type === 'updateData' && (op.step as { connected?: boolean } | undefined)?.connected === true) return true
    if (op.type === 'remove') {
      const ids = (op.payload.nodeIds as string[] | undefined ?? [])
      return ids.length > 0 && ids.every((localId) => serverIdOf(doc, localId) != null || doc.restoreCopies.has(localId))
    }
    // A reparent joins the batch of the inserts / restores it names (a new section and its
    // absorbed objects, a copied section and its children): `toWireOps` resolves them.
    if (op.type === 'reparent') return true
    if (op.type === 'group' || op.type === 'ungroup') {
      const members = (op.payload.memberIds as string[] | undefined ?? [])
      if (!members.length) return false
      // The members an insert in this batch creates (`clientRow`): the server names their rows
      // by the client id the insert carries, so the group op goes out with them (the paste).
      if (op.type === 'group' && members.every((id) => serverIdOf(doc, id) != null)) return true
      // A group made on the canvas reports itself ready once the rows of its members and its
      // own insert are named; its row may still be on the wire (the flush of that insert fixes
      // the link up with the client ids of its batch, see `flush`).
      if (op.type === 'group') {
        // The group's own insert names it, by the client id it carries with its link
        // (`parentId`) or by the copy's temp id.
        const named = (id: string) => {
          const temp = plannedTempOf(doc, id)
          if (temp != null && [temp, -temp].includes(Number(op.payload.parentId))) return true
          return serverIdOf(doc, id) != null || temp != null
        }
        const ownInsert = named(op.localId)
          || doc.pending.some((item) => item.type === 'insert' && item.localId === op.localId)
        if (ownInsert && members.every(named)) return true
      }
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


  /**
   * Stops the timers of a document (its pending flush): a closed board and a test that has
   * driven the store must not keep the process alive for a timer nobody wants any more.
   */
  function stopBoard(boardId: number): void {
    const doc = docs.get(boardId)
    if (!doc) return
    cancelFlush(doc)
    doc.refused = true
  }

  /** The ops of the queue that can go now, with every op of their own step (see `flush`). */
  function takeReadyOps(doc: BoardDoc): LocalOp[] {
    const ready: LocalOp[] = []
    // An op of the head's step names its object by the client id of an insert in the same
    // batch (`toWireOps`), so it never waits for a row of its own. The step is read raw: a
    // step's `id` read through the reactive queue is cached from before it was assigned (see
    // `flush`), and every op would then look like it belongs to the head's step.
    const stepOf = (op: LocalOp) => rawField<{ id?: number }>(op, 'step')?.id
    // The ops that can go: the head step's queue, and every op of the first step whose own
    // ops can go. That step is the head's, unless the head's first ops are an insert already
    // stored (a remove, then the redo of it): `flush` leaves those out of its batch, and the
    // rest of that step still goes as one (D-2, it waited in the queue forever).
    const take = new Set<LocalOp>()
    let sendingStep: number | undefined
    for (const op of doc.pending) {
      const own = stepOf(op)
      if (sendingStep == null) {
        if (!isReady(doc, op)) {
          // An op that cannot go (its insert is still on the wire) holds the queue back.
          return []
        }
        sendingStep = own
      }
      if (own === sendingStep) take.add(op)
    }
    for (const op of doc.pending) {
      if (take.has(op)) ready.push(op)
    }
    doc.pending = doc.pending.filter((op) => !ready.includes(op))
    return ready
  }

  function applyServerOps(doc: BoardDoc, ops: WireOp[], _sent: WireOp[], batch: LocalOp[] = []): void {
    dropRemovedRows(doc, batch)
    // The undo of a new object says what the server does with the rows it keeps for the redo
    // (AC-23): the redo must name the row id and the nonce, and an object whose undo row was
    // already replaced (a row this board no longer holds) cannot be redone at all.
    for (const op of ops) {
      if (op.type !== 'undoRemove') continue
      const payload = op.payload as { nodeIds?: number[]; nonce?: string } | undefined
      const nonce = String(payload?.nonce ?? '')
      const local = batch.find((item) => item.opId === op.opId)
      const rows = payload?.nodeIds ?? []
      const asked = local?.prior?.rows as number[] | undefined ?? []
      const kept = rows.length > 0 && asked.length === rows.length && rows.every((row, index) => row === asked[index])
      // The undo of a new object is planned fresh by `undoNow` (it is not the step's own op):
      // the step it took back keeps the answer here for the redo it plans next
      // (`redoStepOfUndo`). The answer is written on the raw step, not through a proxy.
      const source = pendingUndoEntry
      if (source) {
        const rawStep = toRaw(source) as HistoryStep
        rawStep.undoAnswer = { rows: [...rows], nonce: kept ? nonce : '' }
        // A batch of several `undoRemove` ops (a quick create's object and connector) answers
        // each op with its own rows and nonce: keep every answer by its row, so the redo
        // restores each object under its own row (AC-40).
        const answers = { ...(rawStep.undoAnswers ?? {}) }
        for (const row of rows) {
          if (row > 0) answers[String(row)] = { row, nonce: kept ? nonce : '' }
        }
        rawStep.undoAnswers = answers
      }
      for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
        for (const item of step.forward) {
          if (item.opId !== op.opId) continue
          item.prior = { ...(item.prior ?? {}), rows: [...rows], nonce: kept ? nonce : '' }
        }
        // The redo of an undo of a new object replays the inverse the undo kept (`tryRestore`
        // of the row): that op is not in `forward`, and it is the one `inverseOf` reads.
        for (const item of step.inverse ?? []) {
          if (item.opId !== op.opId) continue
          item.prior = { ...(item.prior ?? {}), rows: [...rows], nonce: kept ? nonce : '' }
        }
      }
    }
    // The redo of a new object is answered: the row is back, so the object is drawn again
    // under it (the client id of the insert is not a key of this document after a reload).
    for (const op of batch) {
      if (op.type !== 'tryRestore') continue
      if (!ops.some((sent) => sent.type === 'tryRestore' && sent.opId === op.opId)) continue
      const row = Number(op.payload.nodeId)
      if (row > 0) drawRestored(doc, op.localId, row)
    }
    for (const op of ops) {
      if (op.type !== 'insert') continue
      const payload = op.payload as { node?: { id?: number }; clientNodeId?: number; restoreLocalId?: string } | undefined
      const serverId = Number(payload?.node?.id)
      const clientNodeId = Number(payload?.clientNodeId)
      const restoreLocalId = payload?.restoreLocalId
      const local = batch.find((item) => item.opId === op.opId) ?? batch.find((item) => item.opId === String(op.opId).replace(/-[a-z0-9]+$/, ''))
      if (!Number.isFinite(serverId)) continue
      if (restoreLocalId) {
        const live = doc.nodes.get(restoreLocalId)
        const oldTemp = live?.tempId ?? null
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
        if (live) {
          live.serverId = serverId
          live.tempId = null
        }
        rememberRow(doc, restoreLocalId, serverId)
        const active = localIdOfRow(doc, serverId)
        if (active) rememberRow(doc, active, serverId)
        // A restored section / group: children linked by its restored temp id move to its row.
        if (live && oldTemp != null) {
          for (const child of doc.nodes.values()) {
            if (child.localId !== live.localId && child.parentId != null
              && (child.parentId === oldTemp || child.parentId === -oldTemp)) {
              child.parentId = serverId
            }
          }
        }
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
        syncGroupMembers(doc, node, batch, local?.step ? historyOf(doc).undo.find((entry) => entry.step.id === local.step!.id) : undefined)
      }
      // The row of an answer always has the object of the canvas that holds its client id
      // (the line of a step that is still in the queue is not the insert the scan above finds).
      const keyed = clientNodeId >= 0 ? localIdOfRow(doc, clientNodeId) : null
      const created = local?.localId
      if (keyed && doc.nodes.has(keyed) && doc.nodes.get(keyed)!.serverId == null) {
        const node = doc.nodes.get(keyed)!
        node.serverId = serverId
        rememberRow(doc, keyed, serverId)
      }
      // A step replays an insert whose object of this document names the client id of its
      // definition (a paste, a redo): the answer is the same object by its client id, not by
      // the client id of this run's op (whose node may not be the object it draws).
      const localKey = localIdOfRow(doc, clientNodeId) ?? local?.localId
      if (localKey && doc.nodes.has(localKey)) {
        const node = doc.nodes.get(localKey)!
        node.serverId = serverId
        // N4: a key the document kept from a past load (`srv<row>` of the same row, after an
        // undo removed the object and the answer's row scan found it again) is renamed to the
        // client id: the step and the undo name this object by its client id.
        const alias = created ? `srv${serverId}` : null
        if (created && alias && alias !== created && doc.nodes.has(alias) && !doc.nodes.has(created)) {
          doc.nodes.delete(alias)
          doc.nodes.set(created, node)
        }
        // The copies of the step name the object by a client id: an object of the canvas
        // that is the same insert (its client id, its row) takes this row too, so a line
        // written after the answer (`fromNodeId: -clientId`) names the row (AC-29 ①).
        if (created) for (const copy of doc.nodes.values()) {
          if (copy === node || copy.serverId != null) continue
          const temp = Number(copy.tempId)
          if (Number.isFinite(clientNodeId) && (temp === clientNodeId || (Number.isFinite(temp) && temp < 0 && -temp === serverId))) rememberRow(doc, copy.localId, serverId)
        }
        stepCopies(doc, local)
        node.tempId = keepTempAlias(node)
        rememberRow(doc, localKey, serverId)
        syncGroupMembers(doc, node, batch, local?.step ? historyOf(doc).undo.find((entry) => entry.step.id === local.step!.id) : undefined)
      }
      // N4: the step records the row after the node carries it (the copy below holds the row):
      // an undo between the two reads names the row, not the client id a document with no row
      // for it cannot send.
      if (local && created != null) recordInsertRow(doc, local, created, serverId)
      // R5-N1: the row the answer gave is kept in the step's own copy, so a reopened document
      // (its objects read again under `srv<row>`) can follow the insert to its one object.
      for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
        const key = local?.localId
        if (key == null || step.step.id !== local?.step?.id) continue
        const node = doc.nodes.get(key)
        const copy = step.copies?.[key] ?? (node ? cloneNode(node, key) : undefined)
        if (!copy) continue
        copy.serverId = serverId
        copy.tempId = null
        step.copies = toRaw({ ...(step.copies ?? {}), [key]: copy })
      }
      // N4: the step records the row next to the client id its insert carried, so an undo after
      // the editor was closed and opened again finds the object whatever the document (a page
      // copy that did not read the board again keeps the client id) names it.

      for (const node of doc.nodes.values()) {
        if (node.tempId != null && node.tempId === clientNodeId) {
          node.serverId = serverId
          node.tempId = keepTempAlias(node)
          rememberRow(doc, node.localId, serverId)
          syncGroupMembers(doc, node, batch, historyOf(doc).undo.find((entry) => entry.step.id === local?.step?.id))
          break
        }
      }
    }
    linkStepLineEnds(doc)
    // A group link of the same batch is answered before the inserts it names in the list: the
    // group's row is known now, so the members it attached take their row here (the paste's
    // members name the group by the client id of its insert until then, AC-29).
    for (const op of ops) {
      if (op.type !== 'group') continue
      const group = [...doc.nodes.values()].find((node) => node.type === 'group' && node.serverId != null
        && (node.serverId === Number((op.payload as { parentId?: unknown }).parentId)
          || (doc.sent.get(op.opId)?.localId === node.localId)))
      if (group) syncGroupMembers(doc, group, batch)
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
    // A create pressed on the canvas (`beginCreate`, D-2) never carries another change: a
    // paste of one object or a group member is a step of its own.
    const creates = !!rawDoc(doc).creating
    enqueue(doc, insertOp(node))
    // The insert is a step of its own: the moves of the press that drew the object (D-2)
    // and the drag of it that comes later (D-2b) are later steps, and a later step must
    // never take the id of the create (the history folds a step by its id).
    const inserted = historyOf(doc).undo.at(-1)
    if (inserted?.forward.some((op) => op.type === 'insert' && op.localId === node.localId)) {
      doc.gestureId = Math.max(doc.gestureId, inserted.step.id) + 1
      // The create stays on the wire: the editor's press finds it after the release too (D-2).
      const queued = rawDoc(doc).pending.some((op) => op.type === 'insert' && op.localId === node.localId)
      rawDoc(doc).endDragInCreate = creates && queued ? { step: inserted.step, forward: [inserted.forward.find((op) => op.type === 'insert')!], inverse: [] } : null
    } else {
      rawDoc(doc).endDragInCreate = null
    }
    // The object of a drawing tool is created on its press: a drag out of that press is its
    // move (D-2), and a move of it that comes next joins its insert (D-2b). A paste or a
    // tool press that did not open a step (`creates`) keeps no create for the next moves:
    // recording one here again (the insert is always the queue's last op) joined a later
    // drag into the insert's step (S3), and its undo named the insert's stale prior.
    if (!creates) doc.endDragInCreate = null
    return node.localId
  }

  /**
   * A line drawn on the canvas, with the objects its ends were drawn from (PRD F-11). The
   * line's insert and its link share one step, so they go out in one batch: the link names
   * an object of an earlier insert by its row, and the object under the start of this very
   * line by the client id its insert carries. The ends are put on the edges of their
   * objects, as a link the canvas drops.
   */
  function addConnector(
    boardId: number,
    node: BoardNode,
    ends: { from?: string | null; to?: string | null; fromPort?: ConnectorPort | null; toPort?: ConnectorPort | null },
  ): string {
    const doc = ensureDoc(boardId)
    // A line the editor drew before its objects answered names an unsaved end by the
    // negative client id of its pending insert (`rowOf`). When the target answers in an
    // earlier batch the wire resolves that id to its row (`toWireOps`), and the link of this
    // same step waits for the row or names the client id of this batch; an end of a stored
    // object keeps its row.
    if (ends.from || ends.to) {
      const line = JSON.parse(JSON.stringify(node)) as BoardNode
      const data: Record<string, unknown> = { ...(line.data ?? {}) }
      for (const end of ['from', 'to'] as const) {
        const target = ends[end] ? doc.nodes.get(ends[end]!) : null
        if (target) data[`${end}NodeId`] = rowOf(doc, target.localId)
      }
      line.data = data as BoardNode['data']
      node = line
    }
    // The whole step goes out at once (see `flush`): its links wait for no answer.
    const step = linkedStep(doc)
    doc.nodes.set(node.localId, JSON.parse(JSON.stringify(node)) as BoardNode)
    const insert = insertOp(node)
    insert.step = step.step
    step.forward.push(insert)
    step.copies = toRaw({ [node.localId]: cloneNode(node) })
    doc.pending.push(insert)
    if (!doc.nodes.has(node.localId)) {
      pushStep(doc, step)
      doc.opCount += 1
      requestFlush(doc)
      return node.localId
    }
    if (ends.from) linkConnector(doc, step, node.localId, 'from', ends.from, undefined, ends.fromPort ?? null)
    if (ends.to) linkConnector(doc, step, node.localId, 'to', ends.to, undefined, ends.toPort ?? null)
    pushStep(doc, step)
    requestFlush(doc)
    return node.localId
  }

  /** The plain document a local op is written into (a step's ops are never reactive). */
  function plainDoc(doc: BoardDoc): BoardDoc {
    return (doc as unknown as { $raw?: BoardDoc }).$raw ?? doc
  }

  function patchNode(boardId: number, localId: string, patch: TransformPatch, delayed = false): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node) return
    const prior: Record<string, number> = {}
    for (const key of ['x', 'y', 'width', 'height', 'rotation', 'zIndex'] as const) {
      if (typeof patch[key] === 'number') prior[key] = node[key]
    }
    const { data, ...geometry } = patch
    enqueue(doc, transformOp(localId, geometry, prior), { delayed })
    // The ends of a drawn line travel with its geometry: they are written by an
    // `updateData` of their own, in the step of the geometry, so one drag is one step.
    if (data && Object.keys(data).length) {
      const before = JSON.parse(JSON.stringify(node.data ?? {})) as Record<string, unknown>
      enqueue(doc, updateDataOp(localId, data, before), { delayed })
    }
    // The ends of the lines on this object follow the box the op just wrote (AC-17), in the
    // step of that op: the queue's last op is it, and its step sends both in one batch.
    const written = doc.pending.at(-1)
    if (written?.step) refreshFollowingConnectors(doc, [localId], { step: written.step as StepRef & { batchOpen?: boolean }, forward: [], inverse: [] })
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
    // A draft text box is not an object of the board yet: its text waits on the canvas until
    // the insert is committed (`commitDraftNode`), so an empty one can be dropped unsent.
    if (rawDocOf(doc).draftIds.has(localId)) {
      node.text = text
      doc.revision += 1
      return
    }
    enqueue(doc, updateTextOp(localId, text, node.text))
  }

  /**
   * Merges data keys into an object's type-private data (a table's cells / merges / styles).
   * `delayed` joins the open gesture step, so a whole cell edit is one undo step.
   */
  function setNodeData(boardId: number, localId: string, data: Record<string, unknown>, delayed = false): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node) return
    const before = JSON.parse(JSON.stringify(node.data ?? {})) as Record<string, unknown>
    enqueue(doc, updateDataOp(localId, data, before), { delayed })
  }

  function setNodeStyle(boardId: number, localId: string, style: Record<string, unknown>): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node) return
    if (rawDocOf(doc).draftIds.has(localId)) {
      node.style = { ...node.style, ...style }
      doc.revision += 1
      return
    }
    const before: Record<string, unknown> = {}
    for (const key of Object.keys(style)) before[key] = (node.style as Record<string, unknown>)[key]
    enqueue(doc, updateStyleOp(localId, style, before))
  }

  /** True when the text box has not been written to the server yet (PRD F-45). */
  function isDraftNode(boardId: number, localId: string): boolean {
    const doc = docs.get(boardId)
    return !!doc && rawDocOf(doc).draftIds.has(localId)
  }

  /** Puts an empty text box on the canvas only: no insert op until it gets content. */
  function addDraftNode(boardId: number, node: BoardNode): string {
    const doc = ensureDoc(boardId)
    const copy = JSON.parse(JSON.stringify(node)) as BoardNode
    const raw = rawDocOf(doc)
    raw.draftIds.add(copy.localId)
    doc.nodes.set(copy.localId, copy)
    doc.revision += 1
    return copy.localId
  }

  /** Resizes a draft box on the canvas only (a text box grows as it is typed). */
  function setDraftHeight(boardId: number, localId: string, height: number): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node || !rawDocOf(doc).draftIds.has(localId)) return
    if (node.height === height) return
    node.height = height
    doc.revision += 1
  }

  /** Updates the text of a draft box without a wire op (before its insert). */
  function setDraftText(boardId: number, localId: string, text: string): void {
    const doc = ensureDoc(boardId)
    const node = doc.nodes.get(localId)
    if (!node || !rawDocOf(doc).draftIds.has(localId)) return
    if (node.text === text) return
    node.text = text
    doc.revision += 1
  }

  /** Drops an empty draft box: it never reached the server, so no row is left (PRD F-45). */
  function discardDraftNode(boardId: number, localId: string): void {
    const doc = docs.get(boardId)
    if (!doc) return
    const raw = rawDocOf(doc)
    if (!raw.draftIds.delete(localId)) return
    doc.nodes.delete(localId)
    doc.revision += 1
  }

  /** Turns a draft box into a real object: one insert step carrying its current text. */
  function commitDraftNode(boardId: number, localId: string, text?: string): string {
    const doc = ensureDoc(boardId)
    const raw = rawDocOf(doc)
    if (!raw.draftIds.has(localId)) return localId
    const node = doc.nodes.get(localId)
    raw.draftIds.delete(localId)
    if (!node) return localId
    if (text !== undefined) node.text = text
    const copy = JSON.parse(JSON.stringify(toRaw(node))) as BoardNode
    enqueue(doc, insertOp(copy))
    return localId
  }

  function removeNodes(boardId: number, localIds: string[]): void {
    const doc = ensureDoc(boardId)
    const drafts = localIds.filter((localId) => rawDocOf(doc).draftIds.has(localId))
    for (const localId of drafts) discardDraftNode(boardId, localId)
    localIds = localIds.filter((localId) => !drafts.includes(localId))
    const expanded: string[] = []
    for (const localId of localIds) {
      if (!expanded.includes(localId)) expanded.push(localId)
      const node = doc.nodes.get(localId)
      if (node?.type === 'section') {
        for (const child of descendantIds([...doc.nodes.values()], localId)) if (!expanded.includes(child)) expanded.push(child)
      }
    }
    localIds = expanded
    const present = localIds.filter((localId) => doc.nodes.has(localId))
    // A row the undo of a new object keeps (`undoRemove`, AC-23) is not drawn: an object
    // that no longer had a server row (`serverIds` names it) is still the row the undo
    // holds, and a remove has to name it. An object that is drawn is already in `present`.
    const held = localIds.filter((localId) => !present.includes(localId) && rowsOf(doc, localId).some((row) => row > 0))
    if (!present.length && !held.length) return
    const copies = Object.fromEntries(present.map((localId) => [localId, cloneNode(doc.nodes.get(localId)!, localId)]))
    // The remove is sent by rows: any object of the board that is drawn under one of them is
    // cleared with it (an object the document still keeps under another key).
    const rows = [...new Set([...present, ...held]
      .map((localId) => doc.nodes.get(localId)?.serverId ?? rowOf(doc, localId))
      .filter((id): id is number => id != null && id > 0))]
    const op = removeOp([...present, ...held])
    op.payload = { ...op.payload, rows }
    // The row of a redo is on the object the redo drew (`tryRestore`), even before the document
    // remembers the key; the remove names it in the same write (AC-23).
    op.prior = {
      rows: [...present, ...held].map((localId) => doc.nodes.get(localId)?.serverId ?? rowOf(doc, localId)).filter((id): id is number => id != null && id > 0),
      copies: [...present],
    }
    const step = newStep(doc)
    applyLocal(doc, op)
    op.step = step.step
    step.forward.push(op)
    step.copies = toRaw(copies)
    pushStep(doc, step)
    doc.opCount += 1
    doc.pending.push(op)
    requestFlush(doc)
  }

  /** Creates a section and absorbs the top-level objects whose centre lies inside it, one step. */
  function addSection(boardId: number, node: BoardNode, absorbIds: string[] = []): string {
    const doc = ensureDoc(boardId)
    const ops: LocalOp[] = [insertOp(node)]
    const link = parentLinkOf(node)
    for (const memberId of absorbIds) {
      const member = doc.nodes.get(memberId)
      if (!member || member.parentId != null || member.type === 'section') continue
      ops.push(reparentOp(node.localId, [memberId], link, { parents: { [memberId]: null } }))
    }
    enqueueOps(boardId, ops)
    return node.localId
  }

  /**
   * Moves objects under a section (or to the top level when `targetLocalId` is null). Joins
   * the open gesture step when there is one, so a drag that changes ownership is one undo.
   */
  function reparentMembers(boardId: number, memberIds: string[], targetLocalId: string | null): void {
    const doc = ensureDoc(boardId)
    const target = targetLocalId ? doc.nodes.get(targetLocalId) : null
    if (targetLocalId && (!target || (target.type !== 'section' && target.type !== 'group'))) return
    const members = memberIds.filter((localId) => {
      const node = doc.nodes.get(localId)
      return !!node && node.type !== 'section' && node.localId !== targetLocalId
    })
    if (!members.length) return
    const link = target ? parentLinkOf(target) : null
    if (members.every((localId) => doc.nodes.get(localId)!.parentId === link)) return
    const parents: Record<string, number | null> = {}
    for (const localId of members) parents[localId] = doc.nodes.get(localId)!.parentId
    const op = reparentOp(targetLocalId, members, link, { parents })
    const open = openSteps.get(toRaw(doc))
    if (open) {
      enqueue(doc, op, { step: open })
      return
    }
    enqueue(doc, op)
  }

  /**
   * Deletes a section: `delete` removes the section and all descendants, `remove` (移除分区)
   * only drops the frame and leaves the children at the top level. Both are one undo step.
   */
  function removeSection(boardId: number, localId: string, mode: 'delete' | 'remove'): void {
    const doc = ensureDoc(boardId)
    const section = doc.nodes.get(localId)
    if (!section || section.type !== 'section') return
    if (mode === 'delete') {
      const subtree = [localId, ...descendantIds([...doc.nodes.values()], localId)]
      removeNodes(boardId, subtree)
      return
    }
    const children = directChildIds([...doc.nodes.values()], section)
    const step = newStep(doc)
    if (children.length) {
      const parents: Record<string, number | null> = {}
      for (const child of children) parents[child] = doc.nodes.get(child)?.parentId ?? null
      const detach = reparentOp(null, children, null, { parents })
      applyLocal(doc, detach)
      detach.step = step.step
      step.forward.push(detach)
      doc.pending.push(detach)
    }
    const rows = rowsOf(doc, localId)
    const remove = removeOp([localId])
    remove.payload = { ...remove.payload, rows }
    remove.prior = { rows, copies: [localId] }
    applyLocal(doc, remove)
    remove.step = step.step
    step.forward.push(remove)
    doc.pending.push(remove)
    step.copies = toRaw({ [localId]: cloneNode(section, localId) })
    pushStep(doc, step)
    doc.opCount += 1
    requestFlush(doc)
  }

  /**
   * Cancels the open gesture without recording a history step: every local change of the
   * step is put back to its prior value and its queued ops are withdrawn. Used when a move
   * is refused (a section dropped into another section, PRD F-9 / AC-9 ⑥): the object must
   * stay where it was and no undo step is left behind. Returns false when an op of the
   * gesture already went out (the caller then reverts through normal ops).
   */
  function cancelOpenGesture(boardId: number): boolean {
    const doc = docs.get(boardId)
    if (!doc) return false
    const raw = rawDoc(doc)
    const open = openSteps.get(raw)
    if (!open || !open.forward.length) return false
    const pendingIds = new Set(raw.pending.map((op) => op.opId))
    if (open.forward.some((op) => !pendingIds.has(op.opId))) return false
    const forwardIds = new Set(open.forward.map((op) => op.opId))
    raw.pending = raw.pending.filter((op) => !forwardIds.has(op.opId))
    for (const op of [...open.forward].reverse()) {
      const node = raw.nodes.get(op.localId)
      if (!node) continue
      if (op.type === 'transform') {
        const prior = (op.prior ?? {}) as Record<string, unknown>
        for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
          if (typeof op.payload[key] === 'number' && typeof prior[key] === 'number') node[key] = prior[key] as number
        }
      } else if (op.type === 'updateData' && op.prior && typeof op.prior.data === 'object') {
        node.data = JSON.parse(JSON.stringify(op.prior.data)) as Record<string, unknown>
      }
    }
    openSteps.delete(raw)
    cancelFlush(doc)
    doc.revision += 1
    return true
  }

  /**
   * Ctrl/⌘+G: one group row for the selected objects, members attached in the same batch.
   *
   * A top-level line whose both ends are on the selected objects joins the group as well
   * (PRD AC-29): A + B drawn with a line is grouped as A, B and the line, however the
   * selection came to hold only the shapes (a click on A and Shift+click on B, or the line
   * picked through its group). A line is never pulled in when only A, or A and B without
   * their line, are named: one end outside the selection keeps it out. A line that already
   * belongs to another group is never taken from it.
   */
  function groupNodes(boardId: number, localIds: string[]): string | null {
    const doc = ensureDoc(boardId)
    const objects = [...doc.nodes.values()]
    const chosen = localIds.filter((localId) => {
      const node = doc.nodes.get(localId)
      return node && node.type !== 'group' && node.parentId == null
    })
    const endsInside = new Set<number>()
    for (const localId of chosen) {
      const node = doc.nodes.get(localId)!
      // A line names its row, or a row the editor still asks for by its client id.
      const row = node.tempId != null && node.tempId < 0 ? -node.tempId : node.serverId
      if (row != null) endsInside.add(row)
      if (node.serverId != null) endsInside.add(node.serverId)
    }
    const lines = chosen.length >= 2
      ? objects.filter((node) => {
        if (node.type !== 'connector' || node.parentId != null || chosen.includes(node.localId)) return false
        const from = Number(node.data?.fromNodeId)
        const to = Number(node.data?.toNodeId)
        if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return false
        return endsInside.has(from) && endsInside.has(to)
      }).map((node) => node.localId)
      : []
    const members = [...chosen, ...lines]
    if (members.length < 2) return null
    const boxes = members.map((localId) => selectionBoxOf(doc.nodes.get(localId)!, objects))
    const box = unionBox(boxes)
    const group = createGroupNode(box, nextZIndex(doc))
    group.tempId = newTempId()
    const parentId = -group.tempId
    const step = newStep(doc)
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
    // The group row and the inserts of its members go out in one batch, in front of the
    // group link: the server names the members' rows by their client ids then, so a member
    // inserted while the group waits carries the row of its group (not a client id).
    const queuedGroup = toWireOpsFromBoardOps(doc, op)
    const freshMember = members.some((id) => doc.nodes.get(id)?.tempId != null && Number(doc.nodes.get(id)?.tempId) < 0)
    if (queuedGroup.length > 1 && freshMember) {
      for (const memberLocalId of members) {
        for (const change of step.forward.filter((item) => item.localId === memberLocalId && item !== op)) {
          for (const queued of toWireOpsFromBoardOps(doc, change)) doc.pending.push(queued)
        }
      }
    }
    // The group row and its members go out in one batch; the insert of the row comes first.
    for (const queued of queuedGroup) doc.pending.push(queued)
    // A line that joins the group is named by its row in the group link, so the answer of its
    // own insert has to be in before the link: the line goes in front of it (AC-29).
    if (lines.length) {
      const linkAt = doc.pending.lastIndexOf(doc.pending.find((queued) => queued.opId === op.opId)!)
      if (linkAt > 0) {
        const [link] = doc.pending.splice(linkAt, 1)
        doc.pending.push(link)
      }
    }
    // The link names the group row by the client id of its insert and each member by its row
    // or its client id (the line joined the group by its row): the whole of it, and the ends
    // it writes, is readable with the batch that creates the group row (AC-29).
    step.step.connected = true
    requestFlush(doc)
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
    const step = newStep(doc)
    for (const group of groups) {
      const parentId = group.serverId ?? (group.tempId != null ? -group.tempId : null)
      if (parentId == null) continue
      // The rows the members point at: the row of the group once the server answered it,
      // or the negated client id while the group insert is still on its way.
      const memberRows = new Set<number>([parentId])
      // A group loaded from the server has no temp id: only add a negated temp id when
      // there is one, never null (which would match every top-level object).
      if (group.serverId != null && group.tempId != null) {
        const negated = negate(group.tempId)
        if (negated != null) memberRows.add(negated)
      }
      if (group.tempId != null) memberRows.add(group.tempId)
      const members = objects
        .filter((node) => node.localId !== group.localId && node.parentId != null && memberRows.has(node.parentId))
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
    requestFlush(doc)
  }

  function parentOf(boardId: number, localId: string): number | null {
    return docs.get(boardId)?.nodes.get(localId)?.parentId ?? null
  }

  /**
   * One end of a connection line snaps onto the edge of its object (PRD F-11), or stays at
   * `point` when the end was dropped on empty canvas. The end's point and its object are
   * written in one `updateData`, so the stored row never names an object its end is not on;
   * the other end of the line follows its own object in the same step, read after this end
   * is written (it must not be put back on the object it left).
   */
  function attachConnector(
    boardId: number,
    localId: string,
    end: 'from' | 'to',
    targetId: string | null,
    point?: Point | null,
    port?: ConnectorPort | null,
  ): void {
    const doc = ensureDoc(boardId)
    // The links and the ends that follow them are one batch with the op they belong with
    // (see `flush`), so none of them waits for an answer of its own.
    const step = linkedStep(doc)
    linkConnector(doc, step, localId, end, targetId, point, port)
    pushStep(doc, step)
    requestFlush(doc)
  }

  /**
   * The object of the canvas that an op names: its local id, or the row it was loaded with
   * (`srv12`, the name a caller that read the rows uses). The store's own map holds the raw
   * objects; a reactive read of the same map does not answer for an object it did not see
   * written (the answer of an insert arrives on the raw object).
   */
  function namedNode(doc: BoardDoc, localId: string): BoardNode | undefined {
    const raw = toRaw(doc)
    const direct = raw.nodes.get(localId)
    if (direct) return direct
    const row = rowOf(doc, localId)
    if (row == null || row < 0) return undefined
    return [...raw.nodes.values()].find((node) => serverIdOf(node) === row || node.tempId === -row)
  }

  /** Writes one end of a line into `step`: where it is released, and the object it is on. */
  function linkConnector(
    doc: BoardDoc,
    step: HistoryStep,
    localId: string,
    end: 'from' | 'to',
    targetId: string | null,
    point?: Point | null,
    port?: ConnectorPort | null,
  ): void {
    // A caller that names the line by its row (`srv12`) means the object of the canvas that
    // holds that row: the release of an end must not be dropped for the name it used.
    const connector = namedNode(doc, localId)
    if (!connector || connector.type !== 'connector') return
    localId = connector.localId
    const target = targetId ? doc.nodes.get(targetId) : null
    const prior = JSON.parse(JSON.stringify(connector.data ?? {})) as Record<string, unknown>
    const ends = connectorEnds(connector)
    const data: Record<string, unknown> = {}
    // The row of an object of this document (an object the server has not answered yet is
    // named by a client id). A released end on empty canvas keeps its place.
    data[`${end}NodeId`] = target ? rowOf(doc, target.localId) : null
    if (target && port) {
      // PRD F-38: an explicit connection point on the target; the anchor keeps the old
      // readers on the same spot and the direction is kept for port-aware routing.
      data[end] = portPointOn(target, port)
      data[`${end}Anchor`] = connectorPortAnchor(port)
      data[`${end}Port`] = port
      data[`${end}PortDir`] = connectorPortDirection(port, target.rotation ?? 0)
    } else if (target) {
      // From the object's centre towards the other end: the edge the line leaves through.
      const center = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
      // From the centre towards the other end: the box side the line leaves through.
      const attached = boxEdgePoint(target, end === 'from' ? ends.to : ends.from, center, target)
      data[end] = attached
      // The anchor keeps the end at this spot on the object when the object is moved,
      // rotated or resized later.
      data[`${end}Anchor`] = connectorAnchorFor(target, attached)
      data[`${end}Port`] = null
      data[`${end}PortDir`] = null
    } else if (point) {
      data[end] = { x: Math.round(point.x * 100) / 100, y: Math.round(point.y * 100) / 100 }
      data[`${end}Anchor`] = null
      data[`${end}Port`] = null
      data[`${end}PortDir`] = null
    } else {
      data[`${end}Anchor`] = null
      data[`${end}Port`] = null
      data[`${end}PortDir`] = null
    }
    pushLocalOp(doc, step, updateDataOp(localId, data, prior))
    for (const [id, next] of lineUpdatesOf(doc, [localId])) {
      pushLocalOp(doc, step, updateDataOp(id, next, JSON.parse(JSON.stringify(doc.nodes.get(id)?.data ?? {}))))
    }
  }

  /** The `data` of the ends of the lines attached to `moved`, read from the stored state. */
  function lineUpdatesOf(doc: BoardDoc, moved: string[]): [string, Record<string, unknown>][] {
    const movedRows = new Set(moved.map((localId) => rowOf(doc, localId)).filter((id): id is number => id != null))
    if (!movedRows.size) return []
    const objects = [...doc.nodes.values()].map((node) => ({
      box: { x: node.x, y: node.y, width: node.width, height: node.height },
      id: serverIdOf(doc, node.localId) ?? rowOf(doc, node.localId) ?? -1,
      outline: node,
    }))
    type LineUpdate = {
      from: Point
      to: Point
      fromAnchor?: ConnectorAnchor
      toAnchor?: ConnectorAnchor
      fromPortDir?: Point
      toPortDir?: Point
    }
    const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
    const updates: [string, LineUpdate][] = []
    for (const connector of doc.nodes.values()) {
      if (connector.type !== 'connector') continue
      // An end names a stored row or the client id of a pending insert: both match the
      // moved object's `rowOf` (an unsaved object follows/leads its line before its row).
      const fromId = connectorEndLinkId(connector, 'from')
      const toId = connectorEndLinkId(connector, 'to')
      const linked = fromId != null && movedRows.has(fromId)
      const linkedTo = toId != null && movedRows.has(toId)
      if (!linked && !linkedTo) continue
      const stored = connectorEnds(connector)
      const from = stored.from
      const to = stored.to
      let line = { from, to }
      let fromAnchor: ConnectorAnchor | undefined
      let toAnchor: ConnectorAnchor | undefined
      let fromPortDir: Point | undefined
      let toPortDir: Point | undefined
      let changed = false
      // An end aims at the other end as it is now. When both ends moved (a group drag,
      // AC-29) both ends aim at each other's stored end read after the move (a line just
      // drawn connects the two points the user drew on the objects). An end whose object did
      // not move keeps its stored point.
      if (linked) {
        const target = objects.find((item) => item.id === fromId)?.outline
        const port = connectorPortOf(connector, 'from')
        const anchor = connectorAnchorOf(connector, 'from')
        if (target && port) {
          // An explicit connection point follows the object's box and rotation (F-38).
          line.from = portPointOn(target, port)
          fromAnchor = connectorPortAnchor(port)
          fromPortDir = connectorPortDirection(port, target.rotation ?? 0)
          const storedDir = connectorPortDirectionOf(connector, 'from')
          changed = changed || !near(stored.from, line.from) || !storedDir || !near(storedDir, fromPortDir)
        } else if (target && anchor) {
          line.from = anchorPointOn(target, anchor)
          changed = changed || !near(stored.from, line.from)
        } else {
          const other = toId != null && movedRows.has(toId) ? line.to : to
          line.from = boxEdgePointFrom(objects, fromId, other, line.from)
          if (target) fromAnchor = connectorAnchorFor(target, line.from)
          changed = changed || !near(stored.from, line.from)
        }
      }
      if (linkedTo) {
        const target = objects.find((item) => item.id === toId)?.outline
        const port = connectorPortOf(connector, 'to')
        const anchor = connectorAnchorOf(connector, 'to')
        if (target && port) {
          line.to = portPointOn(target, port)
          toAnchor = connectorPortAnchor(port)
          toPortDir = connectorPortDirection(port, target.rotation ?? 0)
          const storedDir = connectorPortDirectionOf(connector, 'to')
          changed = changed || !near(stored.to, line.to) || !storedDir || !near(storedDir, toPortDir)
        } else if (target && anchor) {
          line.to = anchorPointOn(target, anchor)
          changed = changed || !near(stored.to, line.to)
        } else {
          const other = fromId != null && movedRows.has(fromId) ? line.from : from
          line.to = boxEdgePointFrom(objects, toId, other, line.to)
          if (target) toAnchor = connectorAnchorFor(target, line.to)
          changed = changed || !near(stored.to, line.to)
        }
      }
      if (!changed && !fromAnchor && !toAnchor && !fromPortDir && !toPortDir) continue
      updates.push([connector.localId, {
        ...line,
        ...(fromAnchor ? { fromAnchor } : {}),
        ...(toAnchor ? { toAnchor } : {}),
        ...(fromPortDir ? { fromPortDir } : {}),
        ...(toPortDir ? { toPortDir } : {}),
      }])
    }
    return updates
  }


  /**
   * An end attached to `row` moved onto that object's edge, on the ray from its centre to the
   * other end (`fallback` when the object is not on the canvas). Both ends of a line between
   * the same two objects read the other's stored point, so they aim at each other's centres.
   */
  function boxEdgePointFrom(objects: { box: { x: number; y: number; width: number; height: number }; id: number; outline?: BoardNode }[], row: number, otherEnd: Point, fallback: Point): Point {
    const object = objects.find((item) => item.id === row)
    if (!object) return fallback
    const center = { x: object.box.x + object.box.width / 2, y: object.box.y + object.box.height / 2 }
    // `boxEdgePoint` casts from `from` towards `toward`: the centre is where the line leaves
    // the object, `otherEnd` the point it aims at (AC-17, AC-29).
    return boxEdgePoint(object.box, otherEnd, center, object.outline)
  }

  /**
   * An end of a connection line follows the object it is attached to (PRD F-11, AC-17). The
   * ends of the lines of `moved` are written in `step`, whose batch is open: the op they
   * follow is in it, so the batch names the rows the ends read and the undo reverses both
   * together. A drag writes its objects once at its end, so its lines follow once as well.
   */
  function refreshFollowingConnectors(doc: BoardDoc, moved: string[], step: HistoryStep | null): void {
    if (!step) return
    const open = step.step.batchOpen
    step.step.batchOpen = true
    for (const [id, next] of lineUpdatesOf(doc, moved)) {
      enqueue(doc, updateDataOp(id, next, JSON.parse(JSON.stringify(doc.nodes.get(id)?.data ?? {}))), { step })
    }
    step.step.batchOpen = open
  }

  /**
   * The objects whose lines follow an op that just changed their box: the object itself, and
   * every member of a group row (a group op of a batch, which carries no box of its own).
   */
  function followedBy(doc: BoardDoc, op: LocalOp, step: HistoryStep): string[] {
    if (op.type !== 'transform' || step.step.batchOpen) return []
    const patch = op.payload as Record<string, unknown>
    if (!['x', 'y', 'width', 'height', 'rotation'].some((key) => typeof patch[key] === 'number')) return []
    const node = doc.nodes.get(op.localId)
    if (!node) return []
    const moved = [op.localId]
    if (node.type !== 'group') return moved
    for (const member of doc.nodes.values()) {
      if (member.localId === node.localId) continue
      const parent = member.parentId
      if (node.serverId != null ? parent === node.serverId : parent == null || parent < 0) moved.push(member.localId)
    }
    return moved
  }

  /** Writes one local op into a step: the local change, one pending op, no flush on its own. */
  function pushLocalOp(doc: BoardDoc, step: HistoryStep, op: LocalOp): void {
    applyLocal(doc, op)
    op.step = step.step
    step.forward.push(op)
    plainDoc(doc).pending.push(op)
  }

  /** Moves the selected objects in the draw order (PRD F-12): one reorder op per change. */
  function moveLayer(boardId: number, localIds: string[], direction: 'up' | 'down' | 'top' | 'bottom'): void {
    const doc = ensureDoc(boardId)
    const picked = localIds.map((localId) => doc.nodes.get(localId)).filter((node): node is BoardNode => !!node)
    if (!picked.length) return
    const step = newStep(doc)
    // A section only changes its order among the top-level objects (PRD F-13): its children
    // keep their relative order and always draw above the section background.
    const sectionMode = picked.some((node) => node.type === 'section')
    const list = [...doc.nodes.values()]
      .filter((node) => !sectionMode || node.parentId == null)
      .sort((a, b) => a.zIndex - b.zIndex)
    const targets = sectionMode ? picked.filter((node) => node.parentId == null) : picked
    for (const node of targets) {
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
    requestFlush(doc)
  }

  async function loadBoard(boardId: number): Promise<void> {
    const doc = ensureDoc(boardId)
    // A board a page closed and opened again reads its rows once more (R5-N1: the objects take
    // the keys of their rows). The page may keep a document another editor of it already read
    // into its own map (`loaded`): the rows are read into this document as well, so the canvas
    // of the reopened editor draws them and an undo done before the close draws none (AC-23).
    const reopen = !!pageHistories.get(boardId)
    if ((doc.loaded && !reopen) || doc.loading) return
    doc.loading = true
    try {
      const detail = await api.get<BoardDetailResponse>(`/boards/${boardId}`)
      // A remote refresh completed while this initial read was on the wire: keep its rows
      // (and the pending ops it replayed) instead of overwriting them with this older copy.
      if (!reopen && doc.loaded) return
      doc.title = detail.title ?? ''
      doc.opSeq = Number(detail.opSeq ?? 0)
      serverQuotes.set(((doc as unknown as { $raw?: BoardDoc }).$raw ?? doc), Date.now())
      // The history is taken before the objects are replaced: `replaceNodes` clears the map
      // the views watch, and a reader that re-synchronises on that change (the board page drops
      // a document that is loading, see `BoardEditor.vue`) must find the history already there.
      // A document that is loaded again keeps the history it has; a kept one is installed.
      const kept = pageHistories.get(boardId) ?? persistedHistory.get(boardId)
      if (kept) installHistory(doc, kept)
      syncHistoryCounts(doc)
      replaceNodes(doc, (detail.nodes ?? []).map((raw) => nodeFromServer(raw)))
      if (kept) adoptHistoryKeys(doc, historyOf(doc))
      doc.loaded = true
      doc.error = null
    } catch (e) {
      doc.error = errorMessage(e)
    } finally {
      doc.loading = false
      doc.revision += 1
      syncHistoryCounts(doc)
    }
  }

  async function reloadBoard(boardId: number, hint: BoardOpsHint = {}): Promise<void> {
    const doc = docs.get(boardId)
    if (!doc) return
    // Our own committed batch is already on the canvas (and older batches are covered by
    // the sequence the server accepted it on): its SSE echo must not touch selection,
    // editing or the pending queue.
    if (isOwnBatch(doc, hint)) return
    const state = reloadStateOf(doc)
    if (hint.seq != null) {
      if (hint.seq <= state.appliedSeq) return state.running ?? undefined
      state.targetSeq = Math.max(state.targetSeq, hint.seq)
    }
    if (state.running) {
      state.queued = true
      return state.running
    }
    state.running = runReload(doc, state).finally(() => {
      state.running = null
    })
    return state.running
  }

  /**
   * Reads the objects and the queue of a board again without closing it: the history, the steps
   * of the queue and `loaded` stay. The page calls this for its own write after a close, so the
   * next open of the board does not find it loaded and cannot start again from the historyless
   * objects of a new page.
   */
  async function loadBoardQuietly(): Promise<void> {
    // No read (R5-N1): the next editor reads the board once itself. A read here, after the
    // close, used to draw the objects again under the keys of the rows (`srv<row>`), while the
    // steps the closed editor kept name them by the keys they were created with; the inverse of
    // `undo` / `redo` then found no object and sent nothing. The history is installed before the
    // editor's read (`loadBoard`), from the lists `closeBoard` keeps by board id.
    return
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
    const inverse = newStep(doc)
    if (step.forward.some((op) => op.type === 'undoRemove')) {
      // The redo of a new object (AC-23): the object it removed comes back by its own row.
      const kept: Record<string, BoardNode> = {}
      for (const [key, node] of Object.entries(step.copies ?? {})) kept[key] = cloneNode(node, key)
      const ops: LocalOp[] = []
      for (const op of [...step.forward].reverse()) ops.push(...inverseOpOf(doc, op, kept, (key) => rowsOf(doc, key)))
      inverse.forward = pruneInverseOps(ops)
      inverse.copies = toRaw(kept)
      inverse.step.keptRedo = true
      return inverse
    }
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
    const newForUndo = !!step.tryRestoreIntent
      && !step.forward.every((op) => op.type === 'transform' || op.type === 'reorder')
    if (newForUndo) {
      const kept: Record<string, BoardNode> = {}
      const insert = step.forward.find((op) => op.type === 'insert')
      const localId = step.forward.find((op) => op.type === 'undoRemove')?.localId ?? insert?.localId ?? ''
      const copy = step.copies?.[localId] ?? doc.restoreCopies.get(localId) ?? doc.nodes.get(localId)
      if (copy && localId) kept[localId] = cloneNode(copy, localId)
      // The inverse of the redo is the undo again (`undoRemove`), with the row it kept.
      const ops: LocalOp[] = []
      for (const op of [...step.forward].reverse()) ops.push(...inverseOpOf(doc, op, kept, (key) => rowsOf(doc, key)))
      inverse.forward = pruneInverseOps(ops)
      if (inverse.forward.length) inverse.copies = toRaw(kept)
      inverse.step.keptRedo = true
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
    for (const item of inverseOpsOf(doc, step, copies, takeRows)) inverse.forward.push(item)
    if (inverse.forward.length) inverse.copies = toRaw(copies)
    return inverse
  }

  /** The ops that reverse `step`, from the priors of its ops and the objects it kept. */
  function inverseOpsOf(
    doc: BoardDoc,
    step: HistoryStep,
    copies: Record<string, BoardNode>,
    takeRows?: (key: string) => number[],
  ): LocalOp[] {
    const ops: LocalOp[] = []
    for (const op of [...step.forward].reverse()) {
      for (const item of inverseOpOf(doc, op, copies, takeRows ?? ((key) => rowsOf(doc, key)))) ops.push(item)
    }
    return pruneInverseOps(ops)
  }

  /**
   * BUG-AC05-01: an inverse step that removes objects (a paste's undo) must not also send
   * changes to those objects. The paste wrote a copied line's ends with `updateData` naming
   * the negative client ids of its copies; the reversed `updateData` would name rows of the
   * same batch that is being removed. It can never resolve (`waitsForRow` holds it), so it
   * stayed at the head of the queue: the undo itself went out while `pending` never emptied,
   * and the redo and later edits were blocked silently. The objects leave in this step, so
   * the inverse changes to them are not needed (a redo replays the forward step whole).
   */
  function pruneInverseOps(ops: LocalOp[]): LocalOp[] {
    const removed = new Set<string>()
    for (const op of ops) {
      if (op.type !== 'remove' && op.type !== 'undoRemove') continue
      for (const localId of (op.payload.nodeIds as string[] | undefined) ?? []) removed.add(localId)
    }
    if (!removed.size) return ops
    return ops.filter((op) => {
      if (op.type === 'remove' || op.type === 'undoRemove' || op.type === 'insert'
        || op.type === 'restore' || op.type === 'tryRestore' || op.type === 'group' || op.type === 'ungroup') return true
      return !removed.has(op.localId)
    })
  }

  /**
   * Draws the object a `tryRestore` brought back under its row: the copy the redo kept, or the
   * object its insert carried (a page that read the board again has no copy on the document).
   * An object already drawn keeps its box and takes the row.
   */
  function drawRestored(doc: BoardDoc, localId: string, row: number): void {
    const shown = doc.nodes.get(localId)
    if (shown) {
      shown.serverId = row
      rememberRow(doc, localId, row)
      return
    }
    const copy = doc.restoreCopies.get(localId)
      ?? [...doc.restoreCopies.values()].find((node) => node.serverId === row)
    if (!copy) return
    // One object for the row: a key the document kept for it (`srv<row>`, the client id the
    // insert carried) is the same object, not a second one.
    for (const [key, node] of [...doc.nodes]) {
      if (key !== localId && node.serverId === row) doc.nodes.delete(key)
    }
    const node = cloneNode(copy, localId)
    node.serverId = row
    node.tempId = null
    doc.nodes.set(localId, node)
    doc.restoreCopies.set(localId, node)
    rememberRow(doc, localId, row)
    doc.revision += 1
  }

  /**
   * The step that brings back what `undoRemove` took away (AC-23). The undo of a new object
   * keeps its row and the nonce that holds it; the redo is `tryRestore` of that row, played
   * with the object as it was when the step was stored, so the row id comes back unchanged.
   * It is not the inverse of the undo (`inverseOf`, which would undo the redo again).
   */
  function redoStepOfUndo(doc: BoardDoc, step: HistoryStep): HistoryStep | null {
    // A step is one user action: only a step that created objects can be brought back this
    // way (the undo of it is the `undoRemove` whose answer the step kept). A quick create
    // whose original was still unsaved also carries the `updateData` that names it: that op
    // is part of the created line, not an object of its own, so the redo restores the rows
    // the step created (the row-based link is already in the copies kept by the undo).
    const inserts = step.forward.filter((op) => op.type === 'insert')
    if (!inserts.length) return null
    if (!step.forward.every((op) => op.type === 'insert'
      || (op.type === 'updateData' && inserts.some((insert) => insert.localId === op.localId)))) return null
    const answer = step.undoAnswer
    const answers = step.undoAnswers
    if (!answer && !answers) return null
    const single = inserts.length === 1
    const redo = newStep(doc)
    const copies: Record<string, BoardNode> = {}
    for (const op of inserts) {
      const localId = op.localId
      // The page's copy of the step names the object by the key its document had; the row it
      // was stored under (`prior.rows`, the copy's `serverId`) names the same object here.
      const direct = step.copies?.[localId] ?? doc.restoreCopies.get(localId) ?? doc.nodes.get(localId)
      const directRow = Number(direct?.serverId ?? NaN)
      const priorRow = Number((op.prior?.rows as number[] | undefined)?.[0] ?? NaN)
      const row = directRow > 0 ? directRow
        : priorRow > 0 ? priorRow
          : (single && answer ? Number(answer.rows?.[0] ?? NaN) : NaN)
      // A step that creates several objects has one answer per row; a single insert keeps the
      // legacy answer (AC-23).
      const record = Number.isFinite(row) && row > 0 ? answers?.[String(row)] : undefined
      const nonce = String(record?.nonce ?? (single ? answer?.nonce : '') ?? '')
      // A page that keeps the step but reads the board again (a reload) has no copy of the
      // object on the document: the step's insert carries the object as it was stored.
      const copy = direct ?? Object.values(step.copies ?? {}).find((node) => node.serverId === row)
        ?? cloneNodePayload(((op.payload as { node?: Record<string, unknown> }).node ?? {}), localId)
      if (!copy || !(row > 0) || !nonce) return null
      copy.serverId = row
      const drawn = cloneNode(copy, localId)
      // The redo draws the row under the key the document's read gives it
      // (`localIdOfRow`, `srv<row>`), the same key an insert answer would draw.
      const keyed = localIdOfRow(doc, row) ?? drawn.localId
      redo.forward.push(redoInsertOp(row, nonce, cloneNode(copy, keyed)))
      copies[keyed] = cloneNode(copy, keyed)
      // The answer of the redo draws this copy (`applyServerOps` reads the document).
      doc.restoreCopies.set(keyed, cloneNode(copy, keyed))
    }
    redo.copies = toRaw(copies)
    return redo
  }

  function inverseOpOf(
    doc: BoardDoc,
    op: LocalOp,
    copies: Record<string, BoardNode>,
    takeRows: (key: string) => number[],
  ): LocalOp[] {
    const kind = op.type
    if (kind === 'insert') {
      // R5-N1: a reopened board draws the objects under the keys of their rows (`srv<row>`),
      // while the kept step names the object by the client id its insert carried. The step's
      // insert keeps its row (see `applyServerOps`): `localIdOfRow` names the one object.
      const kept = copies[op.localId] ?? doc.restoreCopies.get(op.localId)
      const rows = op.prior?.rows as number[] | undefined ?? (kept?.serverId != null ? [Number(kept.serverId)] : rowsOf(doc, op.localId))
      const keyed = rows.length ? localIdOfRow(doc, rows[0]) : null
      // N4: the row the insert answer recorded decides the object the undo names when the
      // document still draws the client id of the insert too (a reopen inside the page whose
      // document did not read the board again): the row is the object the server stores.
      // The `srv<row>` key is a row the whole document read (`adoptHistoryKeys`); a key that
      // only mirrors the row recorded on the step (see `applyServerOps`) is not evidence that
      // the document did.
      const reread = keyed != null && keyed.startsWith('srv') ? doc.nodes.get(keyed) : undefined
      // A row recorded on the step is one the insert answer gave: the server already stores the
      // object, and the undo names the key the copy carries (`prior.rows` may be from a step
      // whose copy lost its row when the page's next load cleared the alias; see `applyServerOps`).
      const copy = op.prior?.rows && keyed
        ? doc.nodes.get(keyed) ?? doc.nodes.get(op.localId)
        : doc.nodes.get(op.localId) ?? (keyed ? doc.nodes.get(keyed) : undefined) ?? kept
      if (!copy) return []
      // A row only counts for the undo when it is already stored: an insert still on its
      // way is undone by not drawing the object (nothing to keep on the server). A stored
      // row is kept for the redo, under its own id (AC-23).
      // The rows the step was stored with (`prior.rows`, see `applyServerOps`), else the row
      // of the copy now.
      const stored = (rows.length > 0 && op.prior?.rows != null)
        || (rows.length > 0 && (copy.serverId != null || doc.serverIds.has(op.localId) || reread != null))
      if (!stored) {
        const remove = removeOp([op.localId])
        remove.prior = { rows }
        return [remove]
      }
      // The undo names the object by the key this document draws: the client id of the
      // recorded insert is not a key of the reopened canvas (R5-N1).
      const undo = undoRemoveOp([copy.localId])
      undo.prior = { rows }
      for (const step of [...historyOf(doc).undo, ...historyOf(doc).redo]) {
        for (const item of step.forward) {
          if (item.opId !== op.opId) continue
          if (step.copies?.[op.localId]) step.copies[op.localId].serverId = rows[0]
        }
      }
      return [undo]
    }
    if (kind === 'undoRemove') {
      // The redo of a new object (AC-23): the row the undo kept comes back as it was; its id
      // is the identity the object had. The box is read now, so a member that moved with its
      // group since the undo comes back where the group is.
      const localId = (op.payload.nodeIds as string[] | undefined ?? [])[0] as string | undefined ?? op.localId
      const copy = (localId ? copies[localId] : undefined) ?? (localId ? doc.restoreCopies.get(localId) : undefined)
      const rows = op.prior?.rows as number[] | undefined ?? op.payload.rows as number[] | undefined ?? []
      const row = Number(rows[0])
      const nonce = String(op.prior?.nonce ?? op.payload.nonce ?? '')
      if (!localId || !copy || !(row > 0) || !nonce) return []
      const redo = redoInsertOp(row, nonce, copy)
      return [redo]
    }
    if (kind === 'remove' || kind === 'ungroup') {
      const key = kind === 'remove'
        ? (op.prior?.copies as string[] | undefined ?? [])[0]
        : String(op.prior?.copy ?? '')
      const copy = copies[key]
      if (!copy) return []
      if (kind === 'ungroup') {
        // The ungroup deleted the row of the group on the server (no tombstone), so its undo
        // cannot `tryRestore` that row: it inserts the group again under a fresh row and
        // links the members to that row in one batch. The links are sent after the insert
        // answer, which names each member's row and the group's row.
        const back = cloneNode(copy, op.localId)
        back.serverId = null
        back.tempId = null
        delete (back as unknown as Record<string, unknown>).id
        const parentId = newClientNodeId()
        const target = insertOp(back)
        ;(target.payload.node as Record<string, unknown>).clientId = parentId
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
        return [target, group]
      }
      // A removed group comes back with its members attached; a plain object alone.
      const groupMembers = op.prior?.copies as string[] | undefined ?? []
      const copied = groupMembers.map((member) => copies[member]).filter((node): node is BoardNode => !!node)
      const parentInCopy = (node: BoardNode): BoardNode | undefined => copied.find((other) => other.localId !== node.localId
        && node.parentId != null && containerKeys(other).includes(node.parentId))
      const internal = copied.some((node) => !!parentInCopy(node))
      const hasSection = copied.some((node) => node.type === 'section')
      if (hasSection || internal) {
        // Restore the subtree with its parent chain: entries are parents-first, each node with
        // a fresh negative client id, and children name their restored parent by its local id
        // (`restoreWireOps` resolves the negative client id inside the batch).
        const ordered: BoardNode[] = []
        const seen = new Set<string>()
        const visit = (node: BoardNode) => {
          if (seen.has(node.localId)) return
          const parent = parentInCopy(node)
          if (parent) visit(parent)
          seen.add(node.localId)
          ordered.push(node)
        }
        for (const node of copied) visit(node)
        const entries = ordered.map((node) => {
          const copy = cloneNode(node, node.localId)
          copy.serverId = null
          copy.tempId = newTempId()
          delete (copy as unknown as Record<string, unknown>).id
          const parent = parentInCopy(node)
          return { node: copy, parentLocalId: parent ? parent.localId : null, localId: copy.localId }
        })
        return [restoreOp(entries)]
      }
      const entries = groupMembers.map((member) => {
        const node = copies[member]
        return node ? insertOp(node) : null
      }).filter((item): item is LocalOp => !!item)
      return entries
    }
    if (kind === 'reparent') {
      const memberIds = op.payload.memberIds as string[] | undefined ?? []
      const priorParents = (op.prior?.parents ?? {}) as Record<string, number | null>
      const groups = new Map<string, { parentId: number | null; memberIds: string[] }>()
      for (const memberId of memberIds) {
        const previous = priorParents[memberId] ?? null
        const key = previous == null ? 'null' : String(previous)
        const group = groups.get(key) ?? { parentId: previous, memberIds: [] }
        group.memberIds.push(memberId)
        groups.set(key, group)
      }
      const result: LocalOp[] = []
      for (const group of groups.values()) {
        const knownParents = [...doc.nodes.values(), ...Object.values(copies)]
        const parentNode = group.parentId == null ? null : knownParents.find((node) =>
          (node.type === 'group' || node.type === 'section') && containerKeys(node).includes(group.parentId!))
        const parents: Record<string, number | null> = {}
        for (const memberId of group.memberIds) {
          parents[memberId] = doc.nodes.get(memberId)?.parentId ?? (op.payload.parentId as number | null | undefined) ?? null
        }
        const prior: Record<string, unknown> = { parents }
        result.push(reparentOp(parentNode?.localId ?? null, group.memberIds, group.parentId, prior))
      }
      return result
    }
    if (kind === 'group') {
      const groupLocal = String(op.prior?.group ?? op.localId)
      const copy = copies[groupLocal] ?? doc.nodes.get(groupLocal)
      if (!copy) return []
      const rows = copy.serverId != null ? [copy.serverId] : rowsOf(doc, groupLocal)
      // AC-29 ③: the server removes every row still below the group row (`BoardService.remove`),
      // so the undo detaches the members first: the same `ungroup` the forward of Ctrl+Shift+G
      // writes, in front of the remove of the row. `predict` drops the group from the canvas.
      const groupRow = rows[0] ?? null
      // The members are the objects drawn under this group (by its row, or its client id while
      // the insert is on its way); the group op's own list is the fallback of a document that
      // draws them under no link (a reopen that kept the step).
      const memberIds = [...new Set([
        ...[...doc.nodes.values()]
          .filter((node) => node.localId !== groupLocal && node.parentId != null
            && (node.parentId === groupRow || node.parentId === negate(copy.tempId) || node.parentId === copy.tempId))
          .map((node) => node.localId),
        ...(op.payload.memberIds as string[] | undefined ?? []),
      ])].filter((member) => doc.nodes.has(member))
      const detach = memberIds.length && groupRow != null
        ? [{
          opId: `ungroup-${op.opId}`,
          type: 'ungroup' as const,
          localId: groupLocal,
          payload: { parentId: null, memberIds: [...memberIds], groupId: groupRow },
          prior: { rows, copy: groupLocal, members: [...memberIds], restorable: true, groupId: groupLocal },
          step: op.step,
        } as LocalOp]
        : []
      const remove = removeOp([groupLocal])
      remove.prior = { rows }
      return [...detach, remove]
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
    if (kind === 'updateSubtype') {
      const then = op.prior?.subtype
      return typeof then === 'string' ? [updateSubtypeOp(op.localId, then, doc.nodes.get(op.localId)?.subtype)] : []
    }
    if (kind === 'updateData') {
      const prior = op.prior?.data as Record<string, unknown> | undefined
      if (!prior) return []
      const applied = op.payload.data as Record<string, unknown> | undefined ?? {}
      // The value of every key the change wrote goes back to what it was, and a key the
      // change added (the `ends` of a drawn line) is taken away: a merge cannot take a key
      // away.
      const { data, remove } = inverseDataPatch(applied, prior)
      if (!Object.keys(data).length && !remove.length) return []
      return [updateDataOp(op.localId, data, doc.nodes.get(op.localId)?.data as Record<string, unknown> | undefined, { remove })]
    }
    void takeRows
    return []
  }

  /**
   * Applies a step to the canvas. An object the step brings back has the local id of the
   * step, so a redo of the opposite direction can remove exactly that object again.
   */
  function predict(doc: BoardDoc, step: HistoryStep, back: boolean, copies: Record<string, BoardNode> = {}): void {
    // The objects the undo of a new object took off the canvas are the copies its redo sends
    // back (AC-23): the insert path below keeps copies in `step`, not in a gesture step.
    const entryCopies: Record<string, BoardNode> = {}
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
        // A redo (or the inverse replay of an insert) puts the object back on the canvas
        // with the client id its insert carries: its children / lines name the parent by
        // that negative id until the answer gives the row. The id the answer gave this
        // object is not an id a new row may take, so a fresh one is reserved when needed.
        let reserved = Number((op.payload as { node?: { id?: unknown } } | undefined)?.node?.id)
        if (back && payloadNode) {
          reserved = newClientNodeId()
          payloadNode.id = reserved
          ;(copy as unknown as { id: number }).id = 0
          op.prior = { ...(op.prior ?? {}), replay: true }
        } else if (payloadNode && !(Number.isFinite(reserved) && reserved < 0)) {
          reserved = newClientNodeId()
          payloadNode.id = reserved
          ;(copy as unknown as { id: number }).id = 0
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
          // The row is kept for the redo: the object itself is the copy the redo sends back
          // (AC-23), even when the step already holds a copy taken before the insert.
          step.copies = toRaw({ ...(step.copies ?? {}), [localId]: cloneNode(node, localId) })
          doc.nodes.delete(localId)
        }
        continue
      }
      if (op.type === 'undoRemove') {
        // The undo of a new object (AC-23): it leaves the canvas, its rows wait for the redo.
        const ids = op.payload.nodeIds as string[] | undefined ?? []
        // The op names the object of the document that planned the undo; a page that draws the
        // same row under another key (a block that read the board again) names it by its row.
        const row = Number((op.prior?.rows as number[] | undefined)?.[0])
        if (row > 0) {
          for (const node of [...doc.nodes.values()]) if (node.serverId === row && !ids.includes(node.localId)) ids.push(node.localId)
        }
        for (const localId of ids) {
          const node = doc.nodes.get(localId)
          if (!node) continue
          if (back) {
            // The redo of a remove keeps its copy under the key of the undo (`inverse.copies`).
            step.copies = toRaw({ ...(step.copies ?? {}), [localId]: cloneNode(node, localId) })
            continue
          }
          // The canvas object is the copy the redo sends back (AC-23): the undo takes it off
          // the document (its row is held by the nonce and the GET leaves it out), so copy,
          // export and the canvas do not see an object the board no longer stores.
          entryCopies[localId] = cloneNode(node, localId)
          doc.restoreCopies.set(localId, cloneNode(node, localId))
          doc.nodes.delete(localId)
          for (const [key, value] of [...doc.nodes]) {
            if (key !== localId && value.serverId === row) doc.nodes.delete(key)
          }
        }
        continue
      }
      if (op.type === 'tryRestore') {
        // The redo of a new object: the row of the undo comes back under its own id.
        const row = Number(op.payload.nodeId)
        const localId = op.localId
        // A refused redo (`back`) leaves the object off the canvas: nothing came back.
        if (back) {
          doc.nodes.delete(localId)
          continue
        }
        // The object of a redo after a reload is not on the document: the step's copy, or the
        // object its insert carried, is what comes back (`copies` of the redo step).
        const fromEntry = entryCopies[localId] ?? copies[localId]
        if (fromEntry && !doc.nodes.has(localId)) {
          const node = cloneNode(fromEntry, localId)
          node.serverId = Number.isFinite(row) && row > 0 ? row : null
          node.tempId = null
          doc.nodes.set(localId, node)
          doc.restoreCopies.set(localId, node)
          if (node.serverId != null) rememberRow(doc, localId, node.serverId)
          continue
        }
        const node = doc.nodes.get(localId)
        if (node && Number.isFinite(row) && row > 0) {
          node.serverId = row
          rememberRow(doc, localId, row)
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
        for (const memberId of memberIds) {
          const member = doc.nodes.get(memberId)
          if (!member) continue
          member.parentId = parentId
        }
        continue
      }
      if (op.type === 'ungroup') {
        // The redo of the undo (AC-16): the server deleted the group row, so the canvas drops
        // the object too (an undo, `back`, brings it back from the step's copy).
        if (!back) {
          const group = doc.nodes.get(op.localId)
          const row = Number(group?.serverId ?? (op.payload as { groupId?: unknown }).groupId)
          doc.nodes.delete(op.localId)
          for (const [key, node] of [...doc.nodes]) if (key !== op.localId && row > 0 && node.serverId === row) doc.nodes.delete(key)
        }
        for (const memberId of op.payload.memberIds as string[] ?? []) {
          const member = doc.nodes.get(memberId)
          if (member) member.parentId = null
        }
        continue
      }
      if (op.type === 'restore') {
        // Undo of a remove: the objects come back as new rows, with their parent chain inside
        // the step (a section and its descendants). Entries are parents-first.
        for (const entry of (op.payload.entries as { node: Record<string, unknown>; localId?: string; parentLocalId?: string | null }[] | undefined) ?? []) {
          const localId = entry.localId ?? String(entry.node.localId ?? '')
          if (!localId) continue
          const node = cloneNodePayload(entry.node, localId)
          node.serverId = null
          node.tempId = typeof entry.node.id === 'number' ? entry.node.id : null
          if (entry.parentLocalId) {
            const parent = doc.nodes.get(entry.parentLocalId)
            node.parentId = parent ? parentLinkOf(parent) : node.parentId
          } else {
            node.parentId = entry.node.parentId == null ? null : Number(entry.node.parentId)
          }
          doc.nodes.set(localId, node)
          doc.restoreCopies.set(localId, cloneNode(node, localId))
        }
        continue
      }
      applyLocal(doc, op)
    }
    if (back && Object.keys(entryCopies).length) {
      step.copies = toRaw({ ...(step.copies ?? {}), ...entryCopies })
    }
    doc.revision += 1
  }

  let undoWork: Promise<void> = Promise.resolve()
  async function undo(boardId: number): Promise<void> {
    // Two undos in quick succession must take two steps: the lists move one after the other.
    const work = undoWork.then(() => undoNow(boardId))
    undoWork = work.catch(() => undefined)
    await work
  }
  async function undoNow(boardId: number): Promise<void> {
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
    // N4: a document that draws the object by its client id (a reopen inside the page whose
    // document did not read the row) has the row on the step's copy: the position a drag
    // undoes comes from the object it names, not from a document that lost the row.
    for (const [key, copy] of Object.entries(entry.copies ?? {})) {
      if (copy.serverId == null || doc.serverIds.has(key)) continue
      ;(toRaw(doc).serverIds as Map<string, number>).set(key, copy.serverId)
    }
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
    if (!inverse.forward.length) {
      historyOf(doc).undo.push(entry)
      historyOf(doc).redo.pop()
      historyVersion.value += 1
      syncHistoryCounts(doc)
      if (entry.forward.some((op) => op.type === 'undoRemove')) {
        // The object was never stored: nothing kept for a redo, and the canvas has to hear that
        // it left (AC-23).
        predict(doc, entry, true, entry.copies ?? {})
        doc.revision += 1
      }
      return
    }
    if (!unseen) {
      // The step's copies hold objects that left the canvas (the group of an ungroup).
      predict(doc, inverse, true, inverse.copies ?? {})
      // The undo of a new object takes it off the document too (AC-23): its row is held by
      // the nonce, and copy, export and the canvas only draw objects the board stores.
      // A key whose value is its row is an object named only by `serverIds` (the row of an
      // undo, not a node of the document): the row belongs in `serverIds` after the undo.
      const undoneKeys: Record<string, boolean | number> = {}
      for (const op of inverse.forward) {
        if (op.type !== 'undoRemove') continue
        for (const localId of op.payload.nodeIds as string[] | undefined ?? []) undoneKeys[localId] = true
        const row = Number((op.prior?.rows as number[] | undefined)?.[0])
        if (row > 0) {
          for (const node of [...doc.nodes.values()]) if (node.serverId === row) undoneKeys[node.localId] = true
          // The object of the document might not carry the row yet (`serverIds` names it):
          // its key is the one the undo has to take off, not only the key of its row.
          for (const [localId, id] of doc.serverIds) {
            if (id !== row) continue
            undoneKeys[localId] = true
            // The row is held by the undo, not stored: a remove that names it must name the
            // row the document knows (`removeNodes`), not a key of the canvas.
            undoneKeys[localId] = row
          }
        }
      }
      for (const localId of Object.keys(undoneKeys)) {
        const heldRow = typeof undoneKeys[localId] === 'number' ? Number(undoneKeys[localId]) : null
        const node = doc.nodes.get(localId)
        if (node) {
          const copy = cloneNode(node, localId)
          entry.copies = toRaw({ ...(entry.copies ?? {}), [localId]: copy })
          doc.restoreCopies.set(localId, cloneNode(copy, localId))
          const row = rowsOf(doc, localId)[0] ?? heldRow ?? 0
          if (row > 0 && !doc.serverIds.has(localId)) doc.serverIds.set(localId, row)
          if (row > 0) for (const [key, value] of [...doc.nodes]) {
            if (key !== localId && value.serverId === row) doc.nodes.delete(key)
          }
        }
        doc.nodes.delete(localId)
      }
      // Fresh answers for this undo: an earlier undo of the same step (after a redo) kept
      // the previous rows/nonces, which no longer hold the rows now.
      const rawEntry = toRaw(entry) as HistoryStep
      delete rawEntry.undoAnswer
      delete rawEntry.undoAnswers
      pendingUndoEntry = entry
      // The undo's step is the inverse of the step it takes; its answer records it, and a redo
      // is recorded in the undo list again inside the same call.
      startReplay(doc, inverse)
      try {
        await replay(boardId, inverse)
        // One user action is one undo: its inverse step (a paste's group, members and line)
        // goes to the server as a whole before the caller looks at the board, so one Ctrl+Z
        // takes the whole paste back, not only the first op of it (AC-29).
        await sendNow(boardId)
      } finally {
        doc.replayingStepIds.delete(inverse.step.id)
        pendingUndoEntry = null
      }
    }
    // The undo of a new object is `undoRemove` of its row, the inverse of the insert. Its
    // answer names the nonce that holds the row (written on the step by `applyServerOps`), so
    // the redo step is planned once the undo is sent: the redo is `tryRestore` of that row
    // (AC-23), and `redoStep` replays it as it is.
    if (inverse.forward.length && inverse.forward.every((op) => op.type === 'undoRemove' || op.type === 'insert')) {
      const redo = inverse.forward.every((op) => op.type === 'undoRemove') ? redoStepOfUndo(doc, entry) : null
      entry.step.keptRedo = true
      entry.inverse = toRaw(redo?.forward ?? inverse.forward)
      entry.copies = toRaw({ ...(entry.copies ?? {}), ...((redo ?? inverse).copies ?? {}) })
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
    // A redo replays the step the stack holds now: the step an undo of the previous redo
    // planned (`undo` waits for its answer before returning) is on the stack, not one the
    // queue still has to finish. A step whose ops are still on the wire is not popped: its
    // insert would be read as "already stored" and the redo would send nothing (D-2).
    await settle(boardId)
    syncHistoryCounts(doc)
    const entry = historyOf(doc).redo.pop()
    if (!entry) {
      syncHistoryCounts(doc)
      return
    }
    startReplay(doc, entry)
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
    // The step goes back to the undo list only when it has been drawn (see `undo`). A redo
    // of a new object plays the undo again: its row comes back under its own id (AC-23).
    // The page kept the redo of a create across a close / reload (`undoAnswer` on the step, the
    // row and nonce the undo answered): it is planned again as `tryRestore`, not replayed as
    // the insert it was (AC-23).
    const restored = entry.step.keptRedo && entry.inverse?.some((op) => op.type === 'tryRestore')
      ? { step: { ...entry.step }, forward: entry.inverse, inverse: [] }
      : redoStepOfUndo(doc, entry)
    const redoStep: HistoryStep = restored ?? entry
    historyOf(doc).undo.push(toRaw(entry))
    historyVersion.value += 1
    syncHistoryCounts(doc)
    // Undo of the redo is the original step, played against its own copies. A redo of a new
    // object is `tryRestore` (the row the undo kept comes back, AC-23): its inverse is the
    // undo again, so the next undo removes the same row.
    const restores = redoStep.forward.some((op) => op.type === 'tryRestore')
    if (redoStep !== entry) delete entry.step.keptRedo
    // The answer of the redo draws the object it brings back (`applyServerOps`): the copies
    // are on the document while the request is on the wire.
    if (restores) {
      for (const [localId, copy] of Object.entries(redoStep.copies ?? entry.copies ?? {})) doc.restoreCopies.set(localId, copy)
    }
    // The object the undo took off the canvas is drawn again when the redo is answered (the
    // row is back). A refused redo (`tryRestore` 400) leaves the object undone and the failure
    // reported: the canvas does not draw an object the server does not store (AC-23).
    if (redoStep === entry) predict(doc, entry, false, redoStep.copies ?? entry.copies ?? {})
    doc.replayingStepIds.add(redoStep.step.id)
    await replay(boardId, redoStep)
    await settle(boardId)
    doc.replayingStepIds.delete(redoStep.step.id)
    historyVersion.value += 1
    syncHistoryCounts(doc)
  }

  function refreshHistory(boardId: number): void {
    const doc = historyDocument(boardId)
    if (doc) syncHistoryCounts(doc)
  }

  /**
   * Notes the key every object of a board has in this document, after its rows were read
   * (`srv<row>`). `historyOf` answers a copy of the kept steps whose keys are these (R5-N1).
   */
  function adoptHistoryKeys(doc: BoardDoc, history: BoardHistory): void {
    const raw = toRaw(doc) as unknown as { nodes: Map<string, BoardNode>; serverIds: Map<string, number> }
    const readable = (map: unknown): boolean => {
      const item = map as Map<string, unknown> | undefined
      return !!item && typeof item.forEach === 'function'
    }
    const rows: Record<string, number> = {}
    if (readable(raw.nodes)) (raw.nodes as Map<string, BoardNode>).forEach((node, localId) => {
      const row = Number(node.serverId)
      if (Number.isFinite(row)) rows[String(localId)] = row
    })
    if (readable(raw.serverIds)) (raw.serverIds as Map<string, number>).forEach((row, localId) => {
      rows[String(localId)] = Number(row)
    })
    ;(toRaw(history) as BoardHistory).rekeyTo = toRaw(rows) as unknown as Record<string, number>
  }

  /**
   * Takes a step off the redo list and replays it (a redo, the inverse of an undo): its answer
   * records it in the undo list again, and that recording must not drop the redo left.
   */
  function startReplay(doc: BoardDoc, step: HistoryStep): HistoryStep {
    doc.replayingStepIds.add(step.step.id)
    return step
  }

  function replay(boardId: number, step: HistoryStep): void {
    const doc = docs.get(boardId)
    if (!doc) return
    doc.replaying = true
    // The ops of a replay are whole (one per object): a drag is one transform, not every
    // pointer move of it, so the server stores one op for the step.
    for (const op of step.forward) {
      // A replayed step is not a new request: the op that was undone went out already, so its
      // batch waits on it again instead of being skipped (its `replay` mark, if any, belongs
      // to a redo that inserts a new row).
      if (op.prior?.replay) delete op.prior.replay
      if (step.tryRestoreIntent) op.type = 'tryRestore'
      op.step = step.step
      doc.pending.push(op)
    }
    doc.opCount += 1
    requestFlush(doc)
    doc.replaying = false
  }

  function openBoard(boardId: number): void {
    const doc = docs.get(boardId)
    if (doc) editorDocs.set(boardId, toRaw(doc) as BoardDoc)
    activeBoardId.value = boardId
    selection.value = []
    editingTextId.value = null
    // The page keeps a document per board; a copy of this module (or a new instance of the
    // store after it was updated on the fly) can answer the map with a document that no
    // longer knows the history. The document of the editor that just closed kept it: a new
    // document reads the history through that one (see `historyOf`).
    //
    const current = docs.get(boardId)
    if (!current) return
    // R6: the steps of the closed editor stay readable through this document until its first
    // step takes them into its own list (`mergeResumedHistory`). An empty list is dropped here:
    // a board just read from the rows has nothing to keep.
    if (current.resumeFrom) {
      if (current === current.resumeFrom || current.loaded) return
      return
    }
    delete (toRaw(current) as unknown as { resumeFrom?: BoardDoc }).resumeFrom
  }

  function closeBoard(boardId: number): void {
    // The page keeps the objects it drew: a store the page starts again (a close opens the board
    // block again) answers the same board with that document, and the history has to be there.
    const doc = docs.get(boardId)
    if (doc) cancelFlush(doc)
    // The history is kept on the document of the page, not on the one this editor drew: the
    // next editor of a copy of this module (a page updated on the fly) can answer a new
    // document, and it finds the history of this one through `resumeFrom` (see `openBoard`).
    if (doc) {
      // The history stays with the board for the next editor of this page, live or a copy of
      // this module that the page update made: a `WeakMap` keyed by the old document would
      // answer the new document an empty one.
      //
      // The document stays, with the objects it drew: the page's copy and export read this
      // store, and an undo done before the close (AC-23) has taken its object off this
      // document. The reopened editor reads the board again into this same document
      // (`readForReopen`), so its objects have the keys of their rows and no second document
      // takes the revision back to 1, which left the canvas with the empty list it was drawn
      // with. The history is kept apart (`persistedHistory`); a document read again takes the
      // steps by the keys of its rows (`rekeyTo`).
      const history = historyOf(doc)
      ;(toRaw(doc) as unknown as { history?: BoardHistory }).history = history
      persistedHistory.set(boardId, history)
      pageHistories.set(boardId, history)
      boardHistories.set(boardId, history)
      syncHistoryCounts(doc)
      // The editor's buttons show the history of the board it was on: the next editor of this
      // page draws the same counts at once, not the "no open board" zero the close leaves.
      // The page keeps the objects it drew: the board block on the page is drawn by the store
      // the page starts again, and the next editor of this board reads that document.
    }
    if (activeBoardId.value === boardId) activeBoardId.value = null
    editorDocs.delete(boardId)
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

  if (import.meta.env?.DEV) {
    ;(globalThis as any).__probe = {
      ...(globalThis as any).__probe,
      undoWork: () => undoWork,
      store: {
        docs,
        // The objects through the store's own map (a proxy of the document's map made in a
        // test is a copy of it; the answers are written into the store's map).
        objects: (boardId: number) => {
          const docsMap = toRaw(docs) as Map<number, BoardDoc>
          const doc = docsMap.get(boardId) ?? docs.get(boardId)
          const raw = doc ? toRaw(doc) : undefined
          return raw ? (toRaw(raw.nodes) as Map<string, BoardNode>) : undefined
        },
        canUndo,
        canRedo,
        undo,
        redo,
      },
      active: () => activeBoardId.value,
      historyOf: (doc: BoardDoc) => historyOf(doc),
      historyDocument: (boardId: number) => historyDocument(boardId),
    }
  }

  const revision = computed(() => {
    const boardId = activeBoardId.value
    return boardId == null ? 0 : docs.get(boardId)?.revision ?? 0
  })

  return {
    docs,
    docsVersion,
    /** A plain counter of every history change (diagnostics and watchers). */
    historyVersion,
    historyCounts,
    historyView,
    undoCount,
    redoCount,
    refreshHistory,
    loadBoardQuietly,
    activeBoardId,
    selection,
    editingTextId,
    saveError,
    revision,
    setDragPreview,
    clearDragPreview,
    finishMove,
    isMoveGesture,
    ensureDoc,
    nodesOf,
    nodesKeyVersion,
    nodeById,
    loadBoard,
    rowOf,
    addNode,
    addDraftNode,
    setDraftText,
    setDraftHeight,
    commitDraftNode,
    discardDraftNode,
    isDraftNode,
    addConnector,
    insertLine: addConnector,
    patchNode,
    patchNodes,
    setNodeText,
    setNodeStyle,
    setNodeData,
    enqueueOp,
    enqueueOps,
    bringToFront,
    stopBoard,
    removeNodes,
    removeSection,
    cancelOpenGesture,
    addSection,
    reparentMembers,
    groupNodes,
    ungroupNodes,
    parentOf,
    attachConnector,
    moveLayer,
    beginGesture,
    beginCreate,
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



