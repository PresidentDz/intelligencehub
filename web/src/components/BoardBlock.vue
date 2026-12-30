<script setup lang="ts">
/**
 * The board block in the document (PRD F-1, F-2).
 *
 * The document only stores a placeholder (`<div data-type="board" data-board-id="…">`); the
 * canvas objects live in their own tables. This block shows a title and a preview of the
 * canvas, and a double click opens the board in the full screen editor.
 *
 * In an editable document the preview is interactive like Feishu's embedded board: a click
 * selects an object, dragging it moves it (the moves go through the same store ops and
 * history as the full screen editor), and Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z undo / redo the
 * board while the preview has the focus or the pointer. A read-only reader keeps the static
 * preview. Double-clicking the preview still opens the full screen editor.
 *
 * The engine is only fetched when the block scrolls into view, so a document without a
 * board never loads the canvas code (PRD §6.7 risk ①).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { DecorationSource, EditorView } from '@tiptap/pm/view'
import type { DecorationWithType, Editor } from '@tiptap/core'
import type { Node as TiptapNode } from '@tiptap/core'
import BoardStage from '../board/BoardStage.vue'
import { dropSectionTarget, entityCenter, owningSectionOf } from '../board/boardSection'
import { documentEditable, emitBoardEnter, openBoardId } from '../board/boardEvents'
import {
  beginInlineEdit, boardEditors, clearInlineEdit, editorAvatars, editorColor, editorLabel, editorTitle,
  endInlineEdit, expireInlineEdit, flashInlineEdit, inlineActivityReportable, inlineEditState,
  presenceReaders, selfUserId,
} from '../board/boardPresence'
import { COPY_OFFSET, makeClipboard, pasteOps, planPaste, type BoardClipboard } from '../board/BoardCopyPaste'
import { normalizeKeyEvent, routeBoardShortcut } from '../board/boardShortcuts'
import { updateDataOp } from '../board/boardOps'
import { connectorLabelText, type BoardNode } from '../board/boardModel'
import {
  PREVIEW_MIN_HEIGHT, PREVIEW_REFRESH_DEBOUNCE_MS,
  computePreviewLayout, resolvePreviewView, stepPreviewZoom,
  type PreviewLayout,
} from '../board/boardPreview'
import {
  TABLE_LIMIT_MESSAGE, TABLE_MAX_CELL_LENGTH, fitTableRowHeight, setTableCellText, tableDataOf,
  tableDataPatch, tableMergeAt, tableVisibleKey, type TableCellTarget, type TableSelection,
} from '../board/boardTable'
import { errorMessage } from '../api'
import { useBoardStore } from '../stores/board'
import { toast } from '../utils'

const props = defineProps<{
  node: PMNode
  view: EditorView
  editor: Editor
  updateAttributes: (attributes: Record<string, any>) => void
  deleteNode: () => void
  getPos: () => number | undefined
  selected: boolean
  decorations: readonly DecorationWithType[]
  innerDecorations: DecorationSource
  HTMLAttributes: Record<string, unknown>
  extension: TiptapNode
}>()

const store = useBoardStore()

const wrapper = ref<{ $el?: HTMLElement }>()
const canvasEl = ref<HTMLElement | null>(null)
const visible = ref(false)
/** The interaction surface of the preview canvas (the release position ends a drag). */
const stageView = ref<{
  lastDragEnd?: () => { x: number; y: number } | null
  lastDragStart?: () => { start: { x: number; y: number }; items: { localId: string; patch: { x: number; y: number } }[] } | null
} | null>(null)
/**
 * The selection of this preview, local to the block: a document can hold several board
 * blocks, and the store's `selection` belongs to the full screen editor.
 */
const selected = ref<string[]>([])
/** The frame of a drag in progress, by local id (drawn before the store's objects move). */
const dragPreview = ref<Record<string, { x: number; y: number }> | null>(null)
/** Whether the pointer is over the preview (undo / redo follows focus or pointer). */
const pointerInside = ref(false)
/** Whether the keyboard focus is inside the block (the hover toolbar shows on focus too). */
const focusWithin = ref(false)

const boardId = computed(() => {
  const value = Number((props.node.attrs as Record<string, unknown>).boardId)
  return Number.isFinite(value) && value > 0 ? value : null
})

const doc = computed(() => {
  // The documents live in a plain map; the version ref follows a board created after this
  // block first rendered (the block starts loading when it scrolls into view).
  void store.docsVersion
  return boardId.value == null ? undefined : store.docs.get(boardId.value)
})
const title = computed(() => doc.value?.title || '画板')
const docLoaded = computed(() => !!doc.value?.loaded)
/** The board's objects without the in-flight drag frame (for the debounced preview layout). */
const settledNodes = computed(() => {
  const id = boardId.value
  if (id == null) return []
  void store.docsVersion
  void store.nodesKeyVersion(id)
  return store.nodesOf(id)
})
const nodes = computed(() => {
  const list = settledNodes.value
  const overrides = dragPreview.value
  if (!overrides) return list
  return list.map((node) => {
    const move = overrides[node.localId]
    return move ? { ...node, ...move } : node
  })
})
const editable = computed(() => documentEditable.value)
const failed = computed(() => !!doc.value?.error)

// ---------------------------------------------------------------------------------------
// Embedded preview fit, zoom and debounced layout (PRD F-18 / F-19)
// ---------------------------------------------------------------------------------------
/** The document body content width (`canvasEl.clientWidth`) and viewport height in CSS px. */
const contentWidth = ref(0)
const viewportHeight = ref(typeof window !== 'undefined' ? window.innerHeight : 800)
/**
 * The nodes the fit layout was last computed from. Content changes refresh it after a
 * short debounce; a drag in progress keeps the layout it started with (PRD F-18).
 */
const layoutNodes = ref<BoardNode[]>([])
/** Manual preview zoom; `null` means the fit view (the default and after leaving the editor). */
const manualScale = ref<number | null>(null)
let hasLayoutSnapshot = false
let layoutTimer: ReturnType<typeof setTimeout> | undefined
/** A preview gesture is in flight (move / resize / rotate): no layout refresh until it ends. */
let gestureActive = false
let layoutDirty = false

const previewLayout = computed<PreviewLayout>(() => computePreviewLayout({
  nodes: layoutNodes.value,
  width: contentWidth.value,
  viewportHeight: viewportHeight.value,
}))
const previewView = computed(() => resolvePreviewView(previewLayout.value, manualScale.value))
const previewHeight = computed(() => docLoaded.value ? previewLayout.value.height : PREVIEW_MIN_HEIGHT)
const previewPercent = computed(() => previewView.value.percent)
const canPreviewZoomIn = computed(() => previewView.value.canZoomIn)
const canPreviewZoomOut = computed(() => previewView.value.canZoomOut)
const toolbarVisible = computed(() => pointerInside.value || focusWithin.value)

/** Copies the geometry a layout reads, so later in-place edits do not leak into it. */
function snapshotNode(node: BoardNode): BoardNode {
  const copy: BoardNode = { ...node }
  if (node.type === 'connector') {
    copy.data = JSON.parse(JSON.stringify(node.data ?? {})) as Record<string, unknown>
  }
  return copy
}

function clearLayoutTimer() {
  if (layoutTimer !== undefined) {
    clearTimeout(layoutTimer)
    layoutTimer = undefined
  }
}

function applyLayoutSnapshot() {
  if (gestureActive || dragPreview.value) {
    layoutDirty = true
    return
  }
  layoutNodes.value = settledNodes.value.map(snapshotNode)
  hasLayoutSnapshot = true
  layoutDirty = false
}

/** Recomputes the fit layout now, or after `delay` ms; skipped while a gesture is active. */
function refreshLayoutNow(delay = 0) {
  clearLayoutTimer()
  if (gestureActive || dragPreview.value) {
    layoutDirty = true
    return
  }
  if (delay > 0) {
    layoutTimer = setTimeout(() => {
      layoutTimer = undefined
      applyLayoutSnapshot()
    }, delay)
    return
  }
  applyLayoutSnapshot()
}

function measureContentWidth() {
  const width = canvasEl.value?.clientWidth ?? 0
  if (width > 0 && Math.abs(width - contentWidth.value) > 0.5) contentWidth.value = width
}

function onWindowResize() {
  measureContentWidth()
  viewportHeight.value = typeof window !== 'undefined' ? window.innerHeight : viewportHeight.value
}

function onWrapperFocusOut(event: FocusEvent) {
  const root = event.currentTarget as Node | null
  const next = event.relatedTarget as Node | null
  if (!next || !root || !root.contains(next)) focusWithin.value = false
}

/** Starts a manual preview zoom from the current view (the fit view on the first click). */
function zoomPreviewIn() {
  if (previewLayout.value.empty) return
  const current = previewView.value.scale
  const next = stepPreviewZoom(current, 'in')
  if (next !== current) manualScale.value = next
}

function zoomPreviewOut() {
  if (previewLayout.value.empty) return
  const current = previewView.value.scale
  const next = stepPreviewZoom(current, 'out')
  if (next !== current) manualScale.value = next
}

/** `适应`: drop the manual zoom, back to the fit view. */
function fitPreview() {
  manualScale.value = null
}

/** The toolbar's 编辑 button enters the full screen editor (editable documents only). */
function onToolbarEdit(event?: MouseEvent) {
  enter(event)
}
/**
 * Other people currently editing this board (PRD board-editing-presence F-4/F-5/F-6).
 * Read-only readers see them too; the current user never highlights their own board.
 */
const boardEditingReaders = computed(() =>
  boardEditors(presenceReaders.value, boardId.value, selfUserId.value))
const editingActive = computed(() => boardEditingReaders.value.length > 0)
const editingColor = computed(() => editorColor(boardEditingReaders.value))
const editingLabel = computed(() => editorLabel(boardEditingReaders.value))
const editingTitle = computed(() => editorTitle(boardEditingReaders.value))
const editingAvatars = computed(() => editorAvatars(boardEditingReaders.value))

// ---------------------------------------------------------------------------------------
// Inline preview editing (PRD board-editing-presence F-9 / AC-11) and its presence report
// ---------------------------------------------------------------------------------------
/** Inline text object being edited in this preview (BoardStage renders the textarea). */
const editingTextId = ref<string | null>(null)
/** Inline connector-label editor of this preview. */
const editingLabelId = ref<string | null>(null)
/** Inline table-cell editor of this preview. */
const tableEdit = ref<TableCellTarget | null>(null)
const tableSelection = ref<TableSelection | null>(null)
const composing = ref(false)
/** Internal clipboard of this preview (copy / paste / cut / duplicate). */
const clipboard = ref<BoardClipboard | null>(null)

let inlineHoldTimer: ReturnType<typeof setTimeout> | undefined
/** Set when a gesture was interrupted (pointercancel / window blur): its release must not hold. */
let gestureInterrupted = false

function clearInlineHoldTimer() {
  if (inlineHoldTimer !== undefined) {
    clearTimeout(inlineHoldTimer)
    inlineHoldTimer = undefined
  }
}

/**
 * The presence state is shared by all board blocks and the page; a single timer expires the
 * 3s hold (the imported expire only clears when the hold really elapsed, so a stale timer
 * cannot cut a newer report short).
 */
function scheduleInlineHoldExpiry() {
  clearInlineHoldTimer()
  const state = inlineEditState.value
  if (state.boardId == null || state.active || state.holdUntil == null) return
  const delay = Math.max(0, state.holdUntil - Date.now()) + 20
  inlineHoldTimer = setTimeout(() => {
    inlineHoldTimer = undefined
    expireInlineEdit()
    const next = inlineEditState.value
    if (next.boardId != null && !next.active && next.holdUntil != null) scheduleInlineHoldExpiry()
  }, delay)
}

/** An actual modification is happening (drag frame / transform / typing): report it now. */
function markInlineActivity() {
  const id = boardId.value
  if (id == null || !editable.value) return
  clearInlineHoldTimer()
  beginInlineEdit(id)
}

/** One-off modification (delete / paste / undo / redo): report now and hold for 3s. */
function markInlineFlash() {
  const id = boardId.value
  if (id == null || !editable.value) return
  flashInlineEdit(id)
  scheduleInlineHoldExpiry()
}

/** The action ended normally (release / text editor closed): keep the report for 3s. */
function markInlineEnd() {
  const id = boardId.value
  if (id == null) return
  endInlineEdit(id)
  const state = inlineEditState.value
  if (state.boardId === id && !state.active && state.holdUntil != null) scheduleInlineHoldExpiry()
}

/** Immediate clear for this board only (hidden, blur, read-only, fullscreen, unmount). */
function clearThisInline() {
  clearInlineHoldTimer()
  const id = boardId.value
  if (id != null && inlineEditState.value.boardId === id) clearInlineEdit()
}

/** Closes any inline editor and the gesture its overlay may have opened. */
function closeInlineEditors() {
  editingTextId.value = null
  editingLabelId.value = null
  if (tableEdit.value) {
    tableEdit.value = null
    if (boardId.value != null) store.endGesture(boardId.value)
  }
  tableSelection.value = null
}

let observer: IntersectionObserver | undefined
let sizeObserver: ResizeObserver | undefined

function enter(event?: MouseEvent) {
  if (editingTextId.value || editingLabelId.value || tableEdit.value) return
  if (isInlineTypingTarget(event?.target ?? null)) return
  if (boardId.value == null) return
  // A read-only reader may open the board in reading mode (PRD F-10): the editor starts
  // read-only and cannot switch to edit; the document itself stays non-editable.
  if (editable.value) emitBoardEnter(boardId.value)
  else openBoardId.value = boardId.value
}

/** True for the inline editing textareas (not the article's contenteditable ancestor). */
function isInlineTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return !!target.closest('textarea,input') || target.isContentEditable
}

/** Keeps the keyboard focus in the preview while it is editable (see `onWindowKeyDown`). */
function focusPreview(event?: Event) {
  if (!editable.value) return
  // Inline text / label / table editors own their textarea's focus.
  if (isInlineTypingTarget(event?.target ?? null)) return
  const element = canvasEl.value
  if (element && document.activeElement !== element) element.focus({ preventScroll: true })
}

/** Selection reported by the canvas; only the preview's own list, never the editor's. */
function onSelection(next: string[]) {
  selected.value = editable.value ? [...next] : []
}

/** The frame of a drag in progress (see `previewDrag` in `BoardEditor`). */
function onPreviewDrag(items: { localId: string; patch: { x?: number; y?: number } }[]) {
  const id = boardId.value
  if (id == null || !editable.value) return
  // The canvas reports the move through its own path; the store keeps the last frame as well.
  store.setDragPreview(id, items)
  const next: Record<string, { x: number; y: number }> = {}
  for (const item of items) {
    if (typeof item.patch.x !== 'number' || typeof item.patch.y !== 'number') continue
    next[item.localId] = { x: item.patch.x, y: item.patch.y }
  }
  dragPreview.value = next
  // A drag frame exists only after the object really moved (a click never reaches here).
  // An interrupted gesture (hidden tab / window blur) must not start a new report when its
  // release arrives after the tab is visible again (PRD F-9).
  if (inlineActivityReportable(id, editable.value, gestureInterrupted)) markInlineActivity()
}

function onGestureStart() {
  const id = boardId.value
  if (id == null || !editable.value) return
  gestureInterrupted = false
  gestureActive = true
  clearLayoutTimer()
  store.beginGesture(id)
}

/** The browser cancelled the pointer (window blur, touch interruption): clear, never hold. */
function onGestureCancel() {
  gestureActive = false
  const state = inlineEditState.value
  if (boardId.value != null && state.boardId === boardId.value && state.active) {
    gestureInterrupted = true
    clearThisInline()
  }
  if (layoutDirty) refreshLayoutNow(PREVIEW_REFRESH_DEBOUNCE_MS)
}

/** A resize or a rotation: the canvas does not open a move step, so the block does. */
function onTransform(payload: {
  localId: string
  patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number }> & { data?: Record<string, unknown> }
  items?: { localId: string; patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number }> & { data?: Record<string, unknown> } }[]
  skipIds?: string[]
}) {
  const id = boardId.value
  if (id == null || !editable.value) return
  // The open gesture step makes the whole drag one undo step, however many moves it takes.
  const delayed = true
  if (payload.items?.length) {
    const skip = new Set(payload.skipIds ?? [])
    const items = skip.size ? payload.items.filter((item) => !skip.has(item.localId)) : payload.items
    store.patchNodes(id, items, delayed)
    if (inlineActivityReportable(id, editable.value, gestureInterrupted)) markInlineActivity()
    return
  }
  if (!payload.localId) return
  store.patchNode(id, payload.localId, payload.patch, delayed)
  if (inlineActivityReportable(id, editable.value, gestureInterrupted)) markInlineActivity()
}

/**
 * The end of a drag: the frame of the drag is one move, whatever the events of the object
 * on the way left. Mirrors `BoardEditor.endDrag` so the preview and the full screen editor
 * write the same history steps.
 */
async function onGestureEnd() {
  gestureActive = false
  const id = boardId.value
  if (id == null) return
  const interrupted = gestureInterrupted
  gestureInterrupted = false
  const at = stageView.value?.lastDragEnd?.() ?? null
  const origins = stageView.value?.lastDragStart?.() ?? null
  if (at && origins) {
    store.finishMove(id, at, origins)
    // Section ownership after a drag in the embedded preview (PRD F-9): same centre rules.
    if (editable.value) {
      const current = store.nodesOf(id)
      for (const localId of [...selected.value]) {
        const entity = store.nodeById(id, localId)
        if (!entity || entity.type === 'section') continue
        const result = dropSectionTarget(current, entity, entityCenter(entity, current))
        if (!result) continue
        const targetId = result.target?.localId ?? null
        const currentSection = owningSectionOf(current, entity.localId)
        if ((currentSection?.localId ?? null) !== targetId) store.reparentMembers(id, [entity.localId], targetId)
      }
    }
  }
  dragPreview.value = null
  store.clearDragPreview(id)
  // A drag in the preview ends: refresh the fit layout for the new content (PRD F-18).
  refreshLayoutNow(0)
  // A gesture that changed nothing never entered the inline state, so this is a no-op for
  // a plain click; an interrupted gesture was already cleared and must not hold for 3s.
  if (!interrupted) markInlineEnd()
  if (!editable.value) return
  try {
    await store.endGesture(id)
  } catch (e) {
    toast(`保存失败，已恢复本次修改：${errorMessage(e)}`, 'error')
    // Best effort: draw what the server holds again. Pending ops that were already queued
    // are replayed by the store, as in the full screen editor.
    await store.reloadBoard(id)
  }
}

// --- Inline text / label / table-cell editors (F-9) --------------------------------------

function onEditText(localId: string) {
  const id = boardId.value
  if (id == null || !editable.value) return
  if (editingLabelId.value) closeLabelEdit()
  if (tableEdit.value) closeTableEdit()
  editingTextId.value = localId
}

function onTextChange(payload: { localId: string; text: string }) {
  const id = boardId.value
  if (id == null || !editable.value) return
  const node = store.nodeById(id, payload.localId)
  if (!node || node.text === payload.text) return
  if (store.isDraftNode(id, payload.localId)) {
    if (payload.text.trim()) store.commitDraftNode(id, payload.localId, payload.text)
    else store.setDraftText(id, payload.localId, payload.text)
  } else {
    store.setNodeText(id, payload.localId, payload.text)
  }
  markInlineActivity()
}

function onResizeText(payload: { localId: string; height: number }) {
  const id = boardId.value
  if (id == null || !editable.value) return
  const node = store.nodeById(id, payload.localId)
  if (!node || Math.abs(node.height - payload.height) < 0.5) return
  if (store.isDraftNode(id, payload.localId)) store.setDraftHeight(id, payload.localId, payload.height)
  else store.patchNode(id, payload.localId, { height: payload.height })
  markInlineActivity()
}

function closeText() {
  const id = boardId.value
  const localId = editingTextId.value
  editingTextId.value = null
  if (id == null) return
  if (localId && store.isDraftNode(id, localId)) {
    const node = store.nodeById(id, localId)
    if (node && node.text.trim()) store.commitDraftNode(id, localId, node.text)
    else {
      store.discardDraftNode(id, localId)
      if (selected.value.includes(localId)) selected.value = selected.value.filter((item) => item !== localId)
    }
  }
  markInlineEnd()
}

function openLabelEdit(localId: string) {
  const id = boardId.value
  if (id == null || !editable.value) return
  const node = store.nodeById(id, localId)
  if (!node || node.type !== 'connector') return
  if (editingTextId.value) closeText()
  if (tableEdit.value) closeTableEdit()
  editingLabelId.value = localId
  selected.value = [localId]
}

function onLabelChange(payload: { localId: string; text: string }) {
  const id = boardId.value
  if (id == null || !editable.value) return
  const node = store.nodeById(id, payload.localId)
  if (!node || node.type !== 'connector') return
  if (connectorLabelText(node) === payload.text) return
  store.enqueueOp(id, updateDataOp(payload.localId, { label: payload.text }, node.data))
  markInlineActivity()
}

function closeLabelEdit() {
  const id = boardId.value
  const localId = editingLabelId.value
  editingLabelId.value = null
  if (id == null || !localId) return
  const node = store.nodeById(id, localId)
  let removed = false
  if (node && node.type === 'connector') {
    const label = connectorLabelText(node)
    if (!label.trim() && node.data && Object.prototype.hasOwnProperty.call(node.data, 'label')) {
      store.enqueueOp(id, updateDataOp(localId, {}, node.data, { remove: ['label'] }))
      removed = true
    }
  }
  const state = inlineEditState.value
  if (state.boardId === id && state.active) markInlineEnd()
  else if (removed) markInlineFlash()
}

function onTableLimit() {
  toast(TABLE_LIMIT_MESSAGE, 'error')
}

function closeTableEdit() {
  const id = boardId.value
  if (!tableEdit.value) return
  tableEdit.value = null
  if (id != null) store.endGesture(id)
  const state = inlineEditState.value
  if (id != null && state.boardId === id && state.active) markInlineEnd()
}

function onTableEditCell(payload: { localId: string; r: number; c: number }) {
  const id = boardId.value
  if (id == null || !editable.value) return
  const node = store.nodeById(id, payload.localId)
  if (!node || node.type !== 'table' || node.data?.locked) return
  const data = tableDataOf(node)
  const merge = tableMergeAt(data, payload.r, payload.c)
  const r = merge ? merge.r : payload.r
  const c = merge ? merge.c : payload.c
  if (tableEdit.value && tableEdit.value.localId === payload.localId
    && tableEdit.value.r === r && tableEdit.value.c === c) return
  if (editingTextId.value) closeText()
  if (editingLabelId.value) closeLabelEdit()
  closeTableEdit()
  selected.value = [node.localId]
  tableSelection.value = {
    localId: node.localId, kind: 'cell', r1: r, c1: c,
    r2: r + (merge ? merge.rowSpan - 1 : 0), c2: c + (merge ? merge.colSpan - 1 : 0),
  }
  store.endGesture(id)
  store.beginGesture(id)
  tableEdit.value = { localId: node.localId, r, c }
}

function onTableCellChange(payload: { localId: string; r: number; c: number; text: string }) {
  const id = boardId.value
  if (id == null || !editable.value) return
  const node = store.nodeById(id, payload.localId)
  if (!node || node.type !== 'table' || node.data?.locked) return
  const edit = tableEdit.value
  if (!edit || edit.localId !== payload.localId) return
  const text = payload.text.length > TABLE_MAX_CELL_LENGTH ? payload.text.slice(0, TABLE_MAX_CELL_LENGTH) : payload.text
  const current = tableDataOf(node)
  const key = tableVisibleKey(current, edit.r, edit.c)
  if ((current.cells[key] ?? '') === text) return
  const withText = setTableCellText(current, edit.r, edit.c, text)
  const fitted = fitTableRowHeight({
    width: node.width, height: node.height, style: node.style as Record<string, unknown>, data: tableDataPatch(withText),
  }, edit.r, edit.c)
  const finalData = fitted ? fitted.data : withText
  store.setNodeData(id, node.localId, tableDataPatch(finalData), true)
  if (fitted && Math.abs(fitted.height - node.height) > 0.5) {
    store.patchNode(id, node.localId, { height: fitted.height }, true)
  }
  markInlineActivity()
}

// --- Delete / clipboard / history shortcuts of the preview (F-9 modifications) -----------

function hasLockedMember(localId: string): boolean {
  const id = boardId.value
  if (id == null) return false
  const node = store.nodeById(id, localId)
  if (!node || node.type !== 'group') return false
  const row = node.serverId ?? (node.tempId != null && node.tempId < 0 ? -node.tempId : null)
  if (row == null) return false
  return store.nodesOf(id).some((child) => child.parentId === row && (!!child.data?.locked || hasLockedMember(child.localId)))
}

function removeSelected() {
  const id = boardId.value
  if (id == null || !editable.value || !selected.value.length) return
  if (editingTextId.value) closeText()
  if (tableEdit.value) closeTableEdit()
  const removable = selected.value.filter((localId) => !store.nodeById(id, localId)?.data?.locked)
  if (!removable.length) {
    toast('对象已锁定，请先解锁再删除')
    return
  }
  if (removable.some((localId) => hasLockedMember(localId))) {
    toast('分组内有锁定对象，请先解锁再删除')
    return
  }
  store.removeNodes(id, removable)
  selected.value = selected.value.filter((localId) => !removable.includes(localId))
  markInlineFlash()
}

function copySelected(): boolean {
  const id = boardId.value
  if (id == null || !selected.value.length) return false
  const snapshot = makeClipboard(id, nodes.value, selected.value)
  if (!snapshot) return false
  for (const item of snapshot.items) delete item.node.data.locked
  clipboard.value = snapshot
  return true
}

function pasteClipboard(duplicate = false) {
  const id = boardId.value
  if (id == null || !editable.value) return
  if (editingTextId.value) closeText()
  const source = duplicate ? makeClipboard(id, nodes.value, selected.value) : clipboard.value
  if (!source) return
  if (duplicate) for (const item of source.items) delete item.node.data.locked
  const snapshot = { ...source, copies: duplicate ? 0 : source.copies }
  const plan = planPaste(snapshot, COPY_OFFSET * (snapshot.copies + 1))
  const ops = pasteOps(plan)
  if (!ops.length) return
  store.endGesture(id)
  store.enqueueOps(id, ops)
  selected.value = [...plan.ids.values()].map((entry) => entry.localId)
  if (!duplicate && clipboard.value) clipboard.value = { ...clipboard.value, copies: clipboard.value.copies + 1 }
  markInlineFlash()
  void store.flushNow(id).then(() => {
    if (store.saveError) toast(`粘贴未保存：${store.saveError}`, 'error')
  })
}

function cutSelected() {
  if (!copySelected()) return
  removeSelected()
}

function selectAllObjects() {
  const id = boardId.value
  if (id == null || !editable.value) return
  selected.value = store.nodesOf(id)
    .filter((node) => node.parentId == null && !node.data?.locked)
    .map((node) => node.localId)
}

function groupSelected() {
  const id = boardId.value
  if (id == null || !editable.value || selected.value.length < 2) return
  if (editingTextId.value) closeText()
  const groupId = store.groupNodes(id, [...selected.value])
  if (!groupId) return
  selected.value = [groupId]
  markInlineFlash()
  void store.flushNow(id)
}

function ungroupSelected() {
  const id = boardId.value
  if (id == null || !editable.value || !selected.value.length) return
  if (editingTextId.value) closeText()
  const hadGroup = selected.value.some((localId) => store.nodeById(id, localId)?.type === 'group')
  store.ungroupNodes(id, [...selected.value])
  const alive = new Set(store.nodesOf(id).map((node) => node.localId))
  selected.value = selected.value.filter((localId) => alive.has(localId))
  if (hadGroup) markInlineFlash()
}

function pruneSelection() {
  const id = boardId.value
  if (id == null) return
  const ids = new Set(store.nodesOf(id).map((node) => node.localId))
  const next = selected.value.filter((localId) => ids.has(localId))
  if (next.length !== selected.value.length) selected.value = next
}

async function undoBoard() {
  const id = boardId.value
  if (id == null || !editable.value) return
  if (editingTextId.value) closeText()
  if (tableEdit.value) closeTableEdit()
  // `undoCount`/`redoCount` follow the full screen editor's active board only; the history
  // of a preview board is read from `historyCounts` (synced by the store on every step).
  if (store.historyCounts.undo <= 0) return
  markInlineFlash()
  await store.undo(id)
  pruneSelection()
}

async function redoBoard() {
  const id = boardId.value
  if (id == null || !editable.value) return
  if (editingTextId.value) closeText()
  if (tableEdit.value) closeTableEdit()
  if (store.historyCounts.redo <= 0) return
  markInlineFlash()
  await store.redo(id)
  pruneSelection()
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

/**
 * Board shortcuts of the preview while it is focused or hovered (undo / redo / delete /
 * copy / cut / paste / duplicate / group / select all). Runs in the capture phase and stops
 * the event so the outer document editor does not take the key press.
 */
function onWindowKeyDown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (!editable.value || boardId.value == null || openBoardId.value != null) return
  if (isTypingTarget(event.target) || editingTextId.value || editingLabelId.value || tableEdit.value) return
  const element = wrapper.value?.$el
  if (!element) return
  const active = document.activeElement
  const focusInside = active != null && element.contains(active)
  if (!focusInside && !pointerInside.value) return
  const route = routeBoardShortcut(normalizeKeyEvent(event), {
    mode: 'edit', editable: true, typing: false, composing: composing.value, overlays: 0,
  })
  if (!route.action) return
  let handled = true
  switch (route.action) {
    case 'undo': void undoBoard(); break
    case 'redo': void redoBoard(); break
    case 'delete': removeSelected(); break
    case 'select-all': selectAllObjects(); break
    case 'copy': if (!copySelected()) handled = false; break
    case 'cut': cutSelected(); break
    case 'paste': pasteClipboard(false); break
    case 'duplicate': pasteClipboard(true); break
    case 'group': groupSelected(); break
    case 'ungroup': ungroupSelected(); break
    case 'escape':
      if (selected.value.length) selected.value = []
      else handled = false
      break
    default: handled = false
  }
  if (!handled) return
  if (route.preventDefault) event.preventDefault()
  event.stopPropagation()
  if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
}

/** Losing the browser window (tab still visible) interrupts an in-flight preview action. */
function onWindowBlur() {
  const id = boardId.value
  if (id == null) return
  const state = inlineEditState.value
  if (state.boardId === id && state.active) {
    gestureInterrupted = true
    clearThisInline()
  }
}

/** The tab went to the background: clear the preview report without a hold (F-9). */
function onVisibilityChange() {
  if (document.visibilityState === 'visible') return
  // A gesture in flight is interrupted even when the page cleared the shared state first.
  gestureInterrupted = true
  const id = boardId.value
  const state = inlineEditState.value
  if (id != null && state.boardId === id) clearThisInline()
}

// A preview that turns read-only (the board opened in the full screen editor, or the
// document left the edit mode) drops its selection, inline editors, presence report and any
// half-drawn drag frame.
watch(editable, (value) => {
  if (value) return
  clearThisInline()
  closeInlineEditors()
  selected.value = []
  dragPreview.value = null
  gestureActive = false
  if (boardId.value != null) store.clearDragPreview(boardId.value)
})
// Opening the full screen editor makes the preview read-only a tick later; clear its inline
// presence at once so the two reports never coexist or linger after the full screen exits.
// Leaving the editor resets the preview to its fit view (PRD F-18 / U-4).
watch(openBoardId, (id, previous) => {
  const mine = boardId.value
  if (id != null) {
    clearThisInline()
    closeInlineEditors()
    if (id === mine) {
      manualScale.value = null
      refreshLayoutNow(0)
    }
    return
  }
  if (previous != null && previous === mine) {
    manualScale.value = null
    refreshLayoutNow(0)
  }
})
watch(boardId, (_next, previous) => {
  if (previous != null && inlineEditState.value.boardId === previous) clearThisInline()
  closeInlineEditors()
  selected.value = []
  clearLayoutTimer()
  layoutNodes.value = []
  hasLayoutSnapshot = false
  layoutDirty = false
  gestureActive = false
  manualScale.value = null
})
// Content changes (collaboration, undo / redo, remote edits, inline edits) refresh the fit
// layout after a short debounce; a drag in progress postpones it until the gesture ends.
watch([docLoaded, settledNodes], () => {
  if (!docLoaded.value) return
  if (!hasLayoutSnapshot) {
    refreshLayoutNow(0)
    return
  }
  if (gestureActive || dragPreview.value) {
    layoutDirty = true
    return
  }
  refreshLayoutNow(PREVIEW_REFRESH_DEBOUNCE_MS)
}, { immediate: true })
watch(dragPreview, (value) => {
  if (value == null && !gestureActive && layoutDirty) refreshLayoutNow(0)
})
watch(() => nodes.value.map((node) => node.localId).join(','), () => {
  if (!selected.value.length) return
  const ids = new Set(nodes.value.map((node) => node.localId))
  const next = selected.value.filter((localId) => ids.has(localId))
  if (next.length !== selected.value.length) selected.value = next
})

onMounted(() => {
  window.addEventListener('keydown', onWindowKeyDown, true)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('resize', onWindowResize)
  document.addEventListener('visibilitychange', onVisibilityChange)
  measureContentWidth()
  viewportHeight.value = typeof window !== 'undefined' ? window.innerHeight : viewportHeight.value
  if (typeof ResizeObserver !== 'undefined' && canvasEl.value) {
    sizeObserver = new ResizeObserver(() => measureContentWidth())
    sizeObserver.observe(canvasEl.value)
  }
  const element = wrapper.value?.$el
  if (!element) return
  observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    visible.value = true
    observer?.disconnect()
    if (boardId.value != null) void store.loadBoard(boardId.value)
  }, { rootMargin: '240px' })
  observer.observe(element)
})

onBeforeUnmount(() => {
  clearThisInline()
  clearInlineHoldTimer()
  clearLayoutTimer()
  window.removeEventListener('keydown', onWindowKeyDown, true)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('resize', onWindowResize)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  observer?.disconnect()
  sizeObserver?.disconnect()
  if (dragPreview.value && boardId.value != null) store.clearDragPreview(boardId.value)
})
</script>

<template>
  <NodeViewWrapper ref="wrapper" class="board-block" :class="{ 'is-editing': editingActive }"
                  :contenteditable="false"
                  data-type="board" :data-board-id="boardId ?? undefined"
                  :data-editing="editingActive ? 'true' : null"
                  :style="editingActive ? { '--board-editing-color': editingColor } : undefined"
                  @pointerenter="pointerInside = true" @pointerleave="pointerInside = false"
                  @focusin="focusWithin = true" @focusout="onWrapperFocusOut">
    <span v-if="editingActive" class="board-block-editing-outline" aria-hidden="true" />
    <div class="board-block-head">
      <span class="board-block-title" :title="title">{{ title }}</span>
      <span v-if="editingActive" class="board-block-editing" :title="editingTitle"
            :data-editing-label="editingLabel">
        <span class="board-block-editing-avatars" aria-hidden="true">
          <span v-for="person in editingAvatars.visible" :key="person.id"
                class="board-block-editing-avatar" :class="{ generic: person.generic }">{{ person.initial }}</span>
          <span v-if="editingAvatars.more > 0" class="board-block-editing-more">+{{ editingAvatars.more }}</span>
        </span>
        <span class="board-block-editing-text">{{ editingLabel }}</span>
      </span>
      <span class="board-block-hint">{{ editable ? '双击进入画板' : '双击阅读画板' }}</span>
    </div>
    <!-- Hover / focus toolbar (PRD F-19): edit (editable documents only), zoom step, percent, fit. -->
    <div v-show="toolbarVisible" class="board-preview-toolbar" role="toolbar" aria-label="画板预览工具"
         data-preview-toolbar @pointerdown.stop @mousedown.stop @dblclick.stop>
      <button v-if="editable" type="button" class="board-preview-button board-preview-edit"
              data-action="preview-edit" title="编辑画板" @click.stop="onToolbarEdit">编辑</button>
      <button type="button" class="board-preview-button" data-action="preview-zoom-out"
              title="缩小" aria-label="缩小" :disabled="!canPreviewZoomOut"
              @click.stop="zoomPreviewOut">−</button>
      <span class="board-preview-percent" data-action="preview-zoom-value" aria-live="polite">{{ previewPercent }}</span>
      <button type="button" class="board-preview-button" data-action="preview-zoom-in"
              title="放大" aria-label="放大" :disabled="!canPreviewZoomIn"
              @click.stop="zoomPreviewIn">＋</button>
      <button type="button" class="board-preview-button" data-action="preview-fit"
              title="适应" @click.stop="fitPreview">适应</button>
    </div>
    <div ref="canvasEl" class="board-block-canvas"
         :class="{ 'is-loading': !visible, 'is-interactive': editable }"
         :style="{ height: `${previewHeight}px` }"
         :tabindex="editable ? -1 : undefined"
         @dblclick="enter" @pointerdown.capture="focusPreview" @pointerup="focusPreview"
         @click.stop @keydown.stop>
      <p v-if="failed" class="board-block-error">画板加载失败</p>
      <template v-else-if="visible && boardId != null">
        <p v-if="!docLoaded" class="board-block-loading">画板加载中…</p>
        <p v-else-if="previewLayout.empty" class="board-block-empty" data-preview-empty>空画板</p>
        <BoardStage v-else ref="stageView" :nodes="nodes" :selected="selected"
                    :editable="editable" :embedded="true" :inline-edit="true" tool="select"
                    :scale="previewView.scale" :pan="previewView.pan"
                    :grid-visible="false" :quick-create-visible="false" :show-size="false"
                    :editing-text-id="editingTextId" :editing-label-id="editingLabelId"
                    :table-selection="tableSelection" :table-edit="tableEdit"
                    @update:selected="onSelection" @preview-drag="onPreviewDrag" @transform="onTransform"
                    @gesture-start="onGestureStart" @gesture-end="onGestureEnd" @gesture-cancel="onGestureCancel"
                    @edit-text="onEditText" @close-text="closeText" @text-change="onTextChange"
                    @resize-text="onResizeText" @edit-label="openLabelEdit" @close-label="closeLabelEdit"
                    @label-change="onLabelChange" @table-edit-cell="onTableEditCell"
                    @table-cell-change="onTableCellChange" @close-table-edit="closeTableEdit"
                    @table-limit="onTableLimit" @composing="composing = $event" />
      </template>
      <p v-else class="board-block-loading">画板加载中…</p>
    </div>
  </NodeViewWrapper>
</template>

<style scoped>
/* Editing presence (PRD board-editing-presence F-4): a 2px border inside the rounded card
   plus a 3px ~20% glow outside; neither changes the block's size nor takes pointer events. */
.board-block.is-editing {
  position: relative;
  border-color: var(--board-editing-color);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--board-editing-color) 20%, transparent);
  transition: box-shadow 160ms ease, border-color 160ms ease;
}
.board-block-editing-outline {
  position: absolute;
  inset: 0;
  z-index: 5;
  border: 2px solid var(--board-editing-color);
  border-radius: 10px;
  box-sizing: border-box;
  pointer-events: none;
}
/* The title gives up space first so the capsule and the hint stay readable (F-5). */
.board-block .board-block-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.board-block .board-block-hint {
  flex: none;
  margin-left: 0;
}
.board-block-editing {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  padding: 2px 8px;
  border-radius: 8px;
  color: #fff;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  white-space: nowrap;
  background: var(--board-editing-color);
  box-shadow: 0 1px 3px rgba(31, 35, 41, 0.16);
}
.board-block-editing-avatars {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}
.board-block-editing-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.24);
  color: #fff;
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}
.board-block-editing-avatar.generic {
  background: rgba(255, 255, 255, 0.16);
  color: rgba(255, 255, 255, 0.9);
}
.board-block-editing-more {
  color: #fff;
  font-size: 11px;
  font-weight: 600;
}
.board-block-editing-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
/* Embedded preview toolbar (PRD F-19): above the block card, visible on hover or focus. */
.board-preview-toolbar {
  position: absolute;
  top: -40px;
  right: 8px;
  z-index: 12;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 32px;
  padding: 0 4px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
  font-size: 12px;
  white-space: nowrap;
}
.board-preview-button {
  height: 26px;
  min-width: 26px;
  padding: 0 7px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12px;
  line-height: 26px;
  cursor: pointer;
}
.board-preview-button:hover:not(:disabled) { background: #eff0f1; }
.board-preview-button:disabled { opacity: 0.38; cursor: default; }
.board-preview-edit { font-weight: 500; }
.board-preview-percent {
  min-width: 38px;
  padding: 0 2px;
  text-align: center;
  color: #646a73;
  font-variant-numeric: tabular-nums;
}
</style>
