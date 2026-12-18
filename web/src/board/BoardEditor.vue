<script setup lang="ts">
/**
 * The full screen board editor (PRD F-2, F-3).
 *
 * The editor is an overlay above the document: while it is open the document itself is not
 * editable, so the two never fight over the keyboard or the cursor (PRD §6.8).
 *
 * This component owns what a keyboard command does: insert (F-4, F-5, F-6), delete, group
 * (F-10), layers (F-12), undo / redo (F-16) and the sticky colour palette (F-6). The
 * canvas only reports geometry and gestures.
 */
import { computed, onBeforeUnmount, onMounted, ref, toRaw, watch, watchPostEffect } from 'vue'
import { useBoardStore } from '../stores/board'
import BoardStage, { type LayerDirection } from './BoardStage.vue'
import BoardStylePanel from './BoardStylePanel.vue'
import BoardComment from './BoardComment.vue'
import { BOARD_EMPTY_MESSAGE, BOARD_EXPORT_FALLBACK, exportBoardPdf, exportBoardPng, imageFileName, dataUrlToBlob, renderBoardPng } from './BoardExport'
import { COPY_OFFSET, makeClipboard, pasteOps, planPaste, type BoardClipboard } from './BoardCopyPaste'
import { withDrawnEnds } from './boardLineCreate'
import { updateDataOp } from './boardOps'
import { mapEntries, selectionAfterStep } from './boardInteraction'
import { ApiError, errorMessage, uploadImage } from '../api'
import { toast } from '../utils'
import {
  SHAPE_DEFAULTS,
  STICKY_COLOR_LABEL,
  STICKY_COLORS,
  createConnectorNode,
  createShapeNode,
  createStickyNode,
  createTextNode,
  stickyColorOf,
  type BoardShapeKind,
  type BoardTool,
  type Point,
} from './boardModel'

const props = withDefaults(defineProps<{ boardId: number; pageId: number; editable?: boolean }>(), { editable: true })
/** The page reports whether the image reached the article; the editor only then says so. */
const insertImage = defineModel<((image: { url: string; width: number; height: number; alt: string }) => Promise<boolean> | boolean) | null>('insertImage', { default: null })

const emit = defineEmits<{
  (e: 'exit'): void
  (e: 'comments-changed'): void
  (e: 'insert-image', image: { url: string; width: number; height: number; alt: string }): void
}>()

const bs = useBoardStore()
const store = bs

const tool = ref<BoardTool>('select')
const scale = ref(1)
const pan = ref<Point>({ x: 0, y: 0 })
const gridVisible = ref(true)
const zoomMenuOpen = ref(false)
const composing = ref(false)
const editingTextId = ref<string | null>(null)

const doc = computed(() => bs.docs.get(props.boardId))
/**
 * Reading an object of the map marks the document reactive for this component. The store
 * changes an object in place for a transform (the object read here is the one changed),
 * but a set or a delete of the map (an undo, a redo) has to be seen as well: the revision
 * of the document is read next to the objects for that.
 */
const nodes = computed(() => {
  const overrides = dragPreview.value
  // The objects of the map, not only the document's revision: a reopened board reads its rows
  // into the map again, and the canvas has to follow the objects it draws when they are set or
  // deleted (AC-23).
  void bs.nodesKeyVersion(props.boardId)
  const list = bs.nodesOf(props.boardId)
  if (!overrides) return list
  // A drag is drawn where the pointer is, even before the objects themselves are changed.
  return list.map((node) => {
    const move = overrides[node.localId]
    return move ? { ...node, ...move } : node
  })
})
/** The objects of a drag in progress, by local id: its frame while the pointer is down. */
const dragPreview = ref<Record<string, { x: number; y: number }> | null>(null)

/** A drag of the canvas, drawn as it happens (see `previewDrag` in the interaction). */
function previewDrag(items: { localId: string; patch: { x?: number; y?: number } }[]) {
  // The editor and the canvas receive the move on paths of their own (the canvas has its
  // own native listener), so the last frame of the drag is kept in the store as well.
  bs.setDragPreview(props.boardId, items)
  const next: Record<string, { x: number; y: number }> = {}
  for (const item of items) {
    if (typeof item.patch.x !== 'number' || typeof item.patch.y !== 'number') continue
    next[item.localId] = { x: item.patch.x, y: item.patch.y }
  }
  dragPreview.value = next
}

/**
 * The end of a drag: the frame of the drag is one move, whatever the events of the object
 * on the way (they may stop short of the release).
 */
async function endDrag() {
  const at = stageView.value?.lastDragEnd?.() ?? null
  const origins = stageView.value?.lastDragStart?.() ?? null
  if (at && origins) bs.finishMove(props.boardId, at, origins)
  dragPreview.value = null
  bs.clearDragPreview(props.boardId)
  try {
    await bs.endGesture(props.boardId)
  } catch (e) {
    toast(`保存失败，已恢复本次修改：${errorMessage(e)}`, 'error')
  }
}
// The selection of this board. The canvas also receives a drawing revision, so its frames
// follow the objects when they change. `canvasKey` remounts the canvas after a reload: the
// Konva listeners of the old objects have to go.
const canvasKey = ref(0)
/** The step the last history answer recorded, for the command that waits for it. */
let pendingAnswer: ((step: SettledStep | null) => void) | null = null
/** The canvas this editor shows; its release position is the end of a drag. */
const stageView = ref<{ lastDragEnd?: () => { x: number; y: number } | null; lastDragStart?: () => { start: { x: number; y: number }; items: { localId: string; patch: { x: number; y: number } }[] } | null } | null>(null)
const selection = computed(() => bs.selection)
/** Read by the history buttons: an undo / redo changes the history without changing an object. */
// A store ref, not a computed: a computed only tracks its dependencies inside an effect,
// and the history buttons' computed then keeps the value it saw when it first ran.
// The version of the store as it was after the last command the editor awaited. The
// buttons compare it with `bs.historyVersion`: a change the editor made is already
// reflected in the buttons' previous value, so the comparison is what re-renders them.

const title = computed(() => doc.value?.title || '画板')
const percent = computed(() => `${Math.round(scale.value * 100)}%`)
const status = computed(() => {
  if (bs.saveError) return bs.saveError
  if (doc.value?.sending) return '保存中…'
  return '已保存'
})

/**
 * Tool shortcuts (PRD F-4, F-6, F-11). `N` arms the note tool, `L` the connection line.
 * The line had no shortcut in iteration 1; the toolbar keeps it as well.
 */
const TOOL_SHORTCUTS: Record<string, BoardTool> = {
  v: 'select',
  s: 'rect',
  r: 'roundRect',
  o: 'ellipse',
  d: 'diamond',
  l: 'line',
  c: 'connector',
  t: 'text',
  n: 'sticky',
}


/** The tool buttons of the left column (PRD §6.3, F-4, F-6, F-11). */
const TOOL_ITEMS: { tool: BoardTool; label: string; shortcut: string }[] = [
  { tool: 'select', label: '选择', shortcut: 'V' },
  { tool: 'rect', label: '矩形', shortcut: 'S' },
  { tool: 'roundRect', label: '圆角矩形', shortcut: 'R' },
  { tool: 'ellipse', label: '圆形', shortcut: 'O' },
  { tool: 'diamond', label: '菱形', shortcut: 'D' },
  { tool: 'line', label: '直线', shortcut: 'L' },
  { tool: 'connector', label: '连线', shortcut: 'C' },
  { tool: 'sticky', label: '便签', shortcut: 'N' },
  { tool: 'text', label: '文本', shortcut: 'T' },
]

function nextZIndex(): number {
  const current = doc.value
  if (!current) return 0
  let max = 0
  for (const node of current.nodes.values()) if (node.zIndex > max) max = node.zIndex
  return max + 1
}

/** The canvas reports the selection as a new list; an empty list means nothing is selected. */
function setSelection(next: string[]) {
  bs.selection = next
}

/** Opens the comment panel for the whole board (PRD F-20). */
const commentsOpen = ref(false)
/** Whether the editor was opened from a whole-board comment of the page (see below). */
let openCommentsOnEnter = false

/** Leaves text editing before a command that needs the canvas to have the keyboard. */
function closeText() {
  editingTextId.value = null
  bs.editingTextId = null
}

function onCreate(payload: { kind: BoardTool; x: number; y: number }) {
  if (!props.editable) return
  // The press on the canvas starts a move step for the selection; the insertion is a step
  // of its own.
  bs.endGesture(props.boardId)
  const zIndex = nextZIndex()
  if (payload.kind === 'text') {
    const node = createTextNode(payload.x, payload.y, zIndex)
    bs.addNode(props.boardId, node)
    bs.selection = [node.localId]
    onEditText(node.localId)
    tool.value = 'select'
    return
  }
  if (payload.kind === 'sticky') {
    const node = createStickyNode(0, 0, zIndex)
    node.x = Math.round(payload.x - node.width / 2)
    node.y = Math.round(payload.y - node.height / 2)
    bs.addNode(props.boardId, node)
    bs.selection = [node.localId]
    // A new note is ready for typing, like a new text box (PRD F-6).
    onEditText(node.localId)
    tool.value = 'select'
    return
  }
  if (!(payload.kind in SHAPE_DEFAULTS)) return
  const node = createShapeNode(payload.kind as BoardShapeKind, 0, 0, zIndex)
  node.x = Math.round(payload.x - node.width / 2)
  node.y = Math.round(payload.y - node.height / 2)
  bs.addNode(props.boardId, node)
  bs.selection = [node.localId]
  tool.value = 'select'
}

/** A connection line drawn on the canvas; an end can already be attached to an object. */
function onCreateConnector(payload: { from: Point; fromLocalId: string | null; to: Point; toLocalId: string | null }) {
  if (!props.editable) return
  // The ends the canvas drew go on the line's own insert (AC-29): `addNode` sends the line
  // with no ends, and the two `attachConnector` calls that followed were steps of their own
  // that only named the objects when they were already on the server.
  const line = withDrawnEnds(createConnectorNode(payload.from, payload.to, nextZIndex()), payload, nodes.value)
  bs.insertLine(props.boardId, line, { from: payload.fromLocalId, to: payload.toLocalId })
  const node = bs.nodeById(props.boardId, line.localId) ?? line
  bs.selection = [node.localId]
}

function onAttachConnector(payload: { connectorId: string; end: 'from' | 'to'; targetId: string | null; point?: Point | null }) {
  if (!props.editable) return
  bs.attachConnector(props.boardId, payload.connectorId, payload.end, payload.targetId, payload.point)
}

/** A resize or a rotation: the canvas does not start a move step, so the editor does. */
function beginGesture() {
  bs.beginGesture(props.boardId)
}

function onTransform(payload: {
  localId: string
  patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number }> & { data?: Record<string, unknown> }
  items?: { localId: string; patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number }> & { data?: Record<string, unknown> } }[]
  skipIds?: string[]
}) {
  if (!props.editable) return
  // A drag of several objects arrives as one event with one patch per object, and the
  // store records one batch. The gesture (see `beginGesture`) makes the whole drag one
  // undo step, however many events it takes.
  const delayed = true
  if (payload.items?.length) {
    const skip = new Set(payload.skipIds ?? [])
    const items = skip.size ? payload.items.filter((item) => !skip.has(item.localId)) : payload.items
    bs.patchNodes(props.boardId, items, delayed)
    return
  }
  if (!payload.localId) return
  bs.patchNode(props.boardId, payload.localId, payload.patch, delayed)
}

function onTextChange(payload: { localId: string; text: string }) {
  if (!props.editable) return
  bs.setNodeText(props.boardId, payload.localId, payload.text)
}

function onResizeText(payload: { localId: string; height: number }) {
  if (!props.editable) return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || Math.abs(node.height - payload.height) < 0.5) return
  bs.patchNode(props.boardId, payload.localId, { height: payload.height })
}

function onEditText(localId: string) {
  if (!props.editable) return
  editingTextId.value = localId
  bs.editingTextId = localId
}

function onCloseText() {
  closeText()
}

function removeSelection() {
  if (!props.editable || !bs.selection.length) return
  closeText()
  // A locked object is content a reader cannot change by accident: it is skipped, not removed.
  const removable = store.selection.filter((localId) => !bs.nodeById(props.boardId, localId)?.data?.locked)
  if (!removable.length) {
    toast('对象已锁定，请先解锁再删除')
    return
  }
  // Deleting a group deletes its members with it: a locked member keeps the group (PRD F-25).
  const lockedGroup = removable.find((localId) => hasLockedMember(localId))
  if (lockedGroup) {
    toast('分组内有锁定对象，请先解锁再删除')
    return
  }
  // Deleting a group deletes its members with it (the server walks the tree bottom-up).
  bs.removeNodes(props.boardId, removable)
  bs.selection = [...store.selection].filter((localId) => !removable.includes(localId))
  // If the group a locked object sits in was dissolved from another view, the locked object
  // is back at the top level: it is never selected (PRD F-25, AC-32).
  bs.selection = bs.selection.filter((localId) => !bs.nodeById(props.boardId, localId)?.data?.locked)
}

// ---------------------------------------------------------------------------------------
// Style, lock, copy / paste and export (B part of iteration 2: F-21, F-22, F-25, F-17, F-24)
// ---------------------------------------------------------------------------------------

const selectedObjects = computed(() => nodes.value.filter((node) => selection.value.includes(node.localId)))

/** A style key applied to every selected object that has it (PRD F-21, AC-28). */
/**
 * The style keys every kind of object accepts. The panel shows all of them; a key that
 * does not apply to the object at hand is not written to it.
 */
const STYLE_KEYS: Record<string, string[]> = {
  shape: ['fill', 'stroke', 'strokeWidth', 'opacity', 'color', 'fontSize', 'textAlign', 'bold'],
  sticky: ['fill', 'stroke', 'strokeWidth', 'opacity', 'color', 'fontSize', 'textAlign', 'bold'],
  text: ['opacity', 'color', 'fontSize', 'textAlign', 'bold'],
  connector: ['stroke', 'strokeWidth', 'opacity', 'arrow', 'lineShape', 'dash'],
  group: ['opacity'],
}

function applyStyle(style: Record<string, unknown>) {
  if (!props.editable) return
  focusCanvas()
  for (const node of selectedObjects.value) {
    if (node.data?.locked) continue
    // The arrow and the shape of a line are its own settings: a shape has no arrow.
    const allowed = STYLE_KEYS[node.type] ?? []
    const own = Object.fromEntries(Object.entries(style).filter(([key]) => allowed.includes(key)))
    if (!Object.keys(own).length) continue
    bs.setNodeStyle(props.boardId, node.localId, own)
  }
}

/** True when the selection is exactly one object (a lock applies to one object). */
const singleSelected = computed(() => (selection.value.length === 1 ? bs.nodeById(props.boardId, selection.value[0]) ?? null : null))
const selectedLocked = computed(() => selectedObjects.value.length > 0 && selectedObjects.value.every((node) => !!node.data?.locked))
/** True when the selected group has a locked member: its own row is unlocked, the member is not. */
const selectedGroupLocked = computed(() => selectedObjects.value.length === 1
  && selectedObjects.value[0].type === 'group'
  && nodes.value.some((node) => node.parentId === (selectedObjects.value[0].serverId ?? (selectedObjects.value[0].tempId != null ? -selectedObjects.value[0].tempId : null)) && !!node.data?.locked))

/** True when a group or one of its members (at any depth) is locked. */
function hasLockedMember(localId: string): boolean {
  const node = bs.nodeById(props.boardId, localId)
  if (!node || node.type !== 'group') return false
  const row = node.serverId ?? (node.tempId != null && node.tempId < 0 ? -node.tempId : null)
  if (row == null) return false
  return nodes.value.some((child) => child.parentId === row && (!!child.data?.locked || hasLockedMember(child.localId)))
}

/** Locks or unlocks the selected objects (PRD F-25, AC-32). `data.locked` is stored like any
 * other object data, through an `updateData` op. */
function toggleLock() {
  if (!props.editable || !selectedObjects.value.length) return
  focusCanvas()
  // Only a lock of an unlocked group is refused; a locked group is unlocked again.
  if (selectedGroupLocked.value && !selectedLocked.value) {
    toast('组内有锁定对象，请先单独解锁')
    return
  }
  const locked = !selectedLocked.value
  for (const node of selectedObjects.value) {
    bs.enqueueOp(props.boardId, updateDataOp(node.localId, { locked }, node.data))
  }
  // A locked object stays selected: a locked object can be picked again to unlock it, and
  // the toolbar's unlock acts on the selection.
  toast(locked ? '已锁定，拖动或删除不会生效' : '已解锁')
}

/** The clipboard lives for the editor session: copying, closing and reopening starts afresh. */
const clipboard = ref<BoardClipboard | null>(null)

function copySelection() {
  if (!selection.value.length) return false
  const snapshot = makeClipboard(props.boardId, nodes.value, selection.value)
  if (!snapshot) return false
  // A copied snapshot does not carry the lock: a paste is a new object the user can edit.
  for (const item of snapshot.items) delete item.node.data.locked
  clipboard.value = snapshot
  // A copied group is reported by the members and lines it brings (PRD AC-29: A, B and their
  // line are the three objects of a copied group); the group frame itself is not an object.
  const count = snapshot.items.filter((item) => item.node.type !== 'group').length
  toast(`已复制 ${count} 个对象`)
  return true
}

/** Inserts the clipboard (or a duplicate of the selection) as new objects with a small offset. */
function pasteClipboard(duplicate = false) {
  if (!props.editable) return
  closeText()
  const source = duplicate ? makeClipboard(props.boardId, nodes.value, selection.value) : clipboard.value
  if (!source) return
  if (duplicate) for (const item of source.items) delete item.node.data.locked
  const snapshot = { ...source, copies: duplicate ? 0 : source.copies }
  const plan = planPaste(snapshot, COPY_OFFSET * (snapshot.copies + 1))
  const ops = pasteOps(plan)
  if (!ops.length) return
  bs.endGesture(props.boardId)
  bs.enqueueOps(props.boardId, ops)
  bs.selection = [...plan.ids.values()].map((entry) => entry.localId)
  if (!duplicate && clipboard.value) clipboard.value = { ...clipboard.value, copies: clipboard.value.copies + 1 }
  toast(duplicate ? '已创建副本' : '已粘贴')
  // The paste only says it has a copy once the server has the rows; a rejected batch is
  // reloaded, so the toast never claims a paste that is gone after a refresh.
  void bs.flushNow(props.boardId).then(() => {
    if (!bs.saveError) return
    toast(`粘贴未保存：${bs.saveError}`, 'error')
  })
}

/** The editor's own export (PRD F-17). Draws every object, viewport or not. */
const exportOpen = ref(false)
const exporting = ref(false)

async function exportAs(kind: 'png' | 'pdf') {
  if (exporting.value) return
  exportOpen.value = false
  focusCanvas()
  exporting.value = true
  try {
    const list = nodes.value
    const image = kind === 'png'
      ? await exportBoardPng(list, title.value)
      : await exportBoardPdf(list, title.value)
    if (!image) {
      toast(BOARD_EMPTY_MESSAGE)
      return
    }
    toast(`已导出 ${kind.toUpperCase()}（${image.width}×${image.height}）`)
  } catch (e) {
    toast(`导出失败：${errorMessage(e)}`, 'error')
  } finally {
    exporting.value = false
  }
}

/**
 * The image of the last successful upload, kept for a retry: a failed insertion into the
 * article retries this URL instead of uploading the same picture again (F-24, AC-31).
 */
let lastUpload: { url: string; width: number; height: number; alt: string } | null = null

/** Uploads the board PNG with the page's upload API and asks the page to insert an image block. */
async function insertIntoPage(retry = false) {
  if (exporting.value) return
  exportOpen.value = false
  exporting.value = true
  try {
    let image = retry ? lastUpload : null
    if (!image) {
      const rendered = await renderBoardPng(nodes.value)
      if (!rendered) {
        // An empty board still becomes a placeholder: the export never leaves the button dead.
        const placed = await insertIntoArticle({ url: '', width: 0, height: 0, alt: BOARD_EXPORT_FALLBACK })
        toast(placed ? `画板还是空的，已在正文插入${BOARD_EXPORT_FALLBACK}` : '正文图片插入失败，请重试', placed ? 'info' : 'error')
        return
      }
      const blob = dataUrlToBlob(rendered.dataUrl)
      const file = new File([blob], imageFileName(title.value), { type: 'image/png' })
      const url = await uploadImage(file)
      lastUpload = { url, width: rendered.worldWidth, height: rendered.worldHeight, alt: title.value || '画板' }
      image = lastUpload
    } else {
      toast('正在重试插入上次上传的图片…')
    }
    const placed = await insertIntoArticle(image)
    if (placed) {
      lastUpload = null
      toast('已插入到正文，可在页面中查看')
    } else {
      toast('图片已上传，但插入正文失败，请重试', 'error')
    }
  } catch (e) {
    toast(`插入正文图片失败：${errorMessage(e)}`, 'error')
  } finally {
    exporting.value = false
  }
}

/** Asks the page to put the image into the article; the page answers with the result. */
async function insertIntoArticle(image: { url: string; width: number; height: number; alt: string }): Promise<boolean> {
  if (!insertImage.value) {
    emit('insert-image', image)
    return false
  }
  try {
    return await insertImage.value(image)
  } catch {
    return false
  }
}

/** 4xx answers from the board ops (object / text / board limits) in Chinese, F-19 AC-25. */
/**
 * Any 4xx of the board API while the editor is open (F-19 AC-25). The limit messages come
 * from the server (`单张画板最多支持 6000 个图形…`); a board limit of the page is answered by
 * the create call; both are shown in Chinese instead of being left as a silent save error.
 */
function limitHint(message: string): string | null {
  const shape = message.match(/最多支持\s*([\d,]+)\s*个图形/)
  if (shape) return `图形数量已达上限（${shape[1]} 个），本次添加未保存，请删除部分图形后再试`
  const text = message.match(/最多支持\s*([\d,]+)\s*个文本框/)
  if (text) return `文本框数量已达上限（${text[1]} 个），本次添加未保存，请删除部分文本框后再试`
  const boards = message.match(/(?:最多|上限)[^，。]*?(\d+)\s*(?:个|块)画板/)
  if (boards) return `画板数量已达上限（${boards[1]} 块），无法继续添加画板`
  if (/单张画板/.test(message)) return message
  return null
}

watch(() => bs.saveError, (message) => {
  if (!message) return
  const hint = limitHint(message)
  if (hint) toast(hint, 'error')
})

/** The Chinese message of a 4xx the page got from a board API; null when it is not a limit. */
function limitMessageOf(error: unknown): string | null {
  return error instanceof ApiError ? limitHint(error.message) : null
}

/** Ctrl/⌘+G: wraps the selected objects in one group (PRD F-10). */
function groupSelection() {
  if (!props.editable) return
  closeText()
  const selected = [...selection.value]
  // The group row and its members go out in one batch (see `groupNodes`); the selection
  // changes right away, as the canvas already shows the group.
  const groupId = bs.groupNodes(props.boardId, selected)
  if (!groupId) return
  // The selection of a group is the group itself: a member picked again selects its whole
  // group (AC-16), and a copy of the selection brings the members and lines with it (AC-29).
  bs.selection = [groupId]
  // The group row reaches the server with the members in one batch. A save the user asked
  // for right after the shortcut has the row by then (the toolbar's group button does the
  // same: it is enabled only for a selection that can be grouped).
  void bs.flushNow(props.boardId)
}

/** Ctrl/⌘+Shift+G: dissolves the groups the selection belongs to. */
function ungroupSelection() {
  if (!props.editable) return
  closeText()
  // From inside a group the selection is the group itself; members are found through it.
  // The members become independent again but stay unselected, so a click on either one
  // picks it on its own (PRD AC-16).
  bs.ungroupNodes(props.boardId, [...store.selection])
  // Ctrl+A already selects the members (they are top-level now); otherwise the group is
  // gone from the canvas and the selection with it.
  const alive = new Set(nodes.value.map((node) => node.localId))
  const kept = bs.selection.filter((localId) => alive.has(localId))
  bs.selection = kept
}

/** Moves the selected objects in the draw order (PRD F-12). */
function moveLayer(direction: LayerDirection) {
  if (!props.editable || !bs.selection.length) return
  bs.moveLayer(props.boardId, [...store.selection], direction)
}

/** The colour of the single selected note, if exactly one note is selected. */
const selectedSticky = computed(() => {
  if (selection.value.length !== 1) return null
  const node = nodes.value.find((item) => item.localId === selection.value[0])
  return node && node.type === 'sticky' ? node : null
})

/** Sets the background of the selected note (PRD F-6, AC-11). */
function setStickyColor(color: string) {
  if (!props.editable || !selectedSticky.value) return
  // The palette is a control over the canvas: it must not take the keyboard from the board
  // (Ctrl+Z after a colour change is the board's undo, not the button's).
  focusCanvas()
  bs.setNodeStyle(props.boardId, selectedSticky.value.localId, { fill: color })
}

/** True when the selection is at least two objects that can be grouped. */
const canGroup = computed(() => {
  const ids = new Set(nodes.value.map((node) => node.localId))
  const picked = selection.value.filter((localId) => ids.has(localId))
  return picked.length >= 2 && picked.every((localId) => bs.parentOf(props.boardId, localId) == null)
})

/** True when the selection is or belongs to a group. */
const canUngroup = computed(() =>
  selection.value.some((localId) => {
    const node = bs.nodeById(props.boardId, localId)
    return !!node && (node.type === 'group' || bs.parentOf(props.boardId, localId) != null)
  }),
)

const canReorder = computed(() => selection.value.length > 0)
/**
 * The undo / redo buttons are drawn by the editor itself, not by a render effect of
 * `v-if` or `:disabled`. A command that runs from the window's key listener makes the
 * store change the history, and Vue patches of the buttons in that same tick did not
 * reach the DOM (the buttons under this event stayed as they were). The editor writes the
 * two buttons from the store after every command, from a watcher that runs after render.
 */
const undoDisabled = ref(true)
const redoDisabled = ref(true)
const historyBar = ref<HTMLElement | null>(null)

function syncHistoryButtons() {
  bs.refreshHistory(props.boardId)
  const undo = historyBar.value?.querySelector<HTMLButtonElement>('[data-action="undo"]')
  const redo = historyBar.value?.querySelector<HTMLButtonElement>('[data-action="redo"]')
  undoDisabled.value = bs.undoCount === 0
  redoDisabled.value = bs.redoCount === 0
  if (undo) undo.disabled = undoDisabled.value
  if (redo) redo.disabled = redoDisabled.value
}

watch(() => [bs.undoCount, bs.redoCount] as const, syncHistoryButtons, { flush: 'post' })
watch(historyBar, syncHistoryButtons)
type LayerAction = { direction: LayerDirection; label: string; title: string; key: string }
watch(() => bs.historyVersion, async (next) => {
  void next
  if (!pendingAnswer) return
  await Promise.resolve()
  if (!pendingAnswer) return
  const resolve = pendingAnswer
  pendingAnswer = null
  resolve(lastStepIn('redo'))
})
const LAYER_ACTIONS: LayerAction[] = [
  { direction: 'up', label: '上移', title: '上移一层（Ctrl/⌘+]）', key: ']' },
  { direction: 'down', label: '下移', title: '下移一层（Ctrl/⌘+[）', key: '[' },
  { direction: 'top', label: '置顶', title: '置于顶层（Ctrl/⌘+Shift+]）', key: '}' },
  { direction: 'bottom', label: '置底', title: '置于底层（Ctrl/⌘+Shift+[）', key: '{' },
]

// Every change to the objects is drawn through a new revision of the canvas (see
// `revision` in the store): the handlers and the selection frame are rebuilt from the
// objects, which the canvas cannot be trusted to patch in place.

// The local ids of the selection are replaced with the server ids after a reload (see
// `loadBoard`), so a selection made before a reload names objects that no longer exist.
watchPostEffect(() => {
  const list = nodes.value
  const keys = list.map((node) => node.localId).join(',')
  const ids = new Set(keys ? keys.split(',') : [])
  const drawn = bs.selectedNodes.map((node) => node.localId)
  // A reload names the same object by the key of its row (`srv<row>`) where the selection
  // (and the history's group keys) keep the client id (`g1-…`): the object is still drawn.
  const byRow = (localId: string) => {
    const row = /^srv(\d+)$/.exec(localId)?.[1]
    return row ? list.find((node) => node.serverId === Number(row))?.localId : undefined
  }
  const chosen = bs.selection
    .map((localId) => (ids.has(localId) ? localId : byRow(localId) ?? localId))
    .filter((localId, index) => ids.has(localId) || drawn[index] === localId)
  if (chosen.length !== bs.selection.length) bs.selection = chosen
})



function setTool(next: BoardTool) {
  if (!props.editable) return
  tool.value = next
  if (next !== 'select') closeText()
}

function onViewChange(payload: { scale: number; pan: Point }) {
  scale.value = payload.scale
  pan.value = payload.pan
}

function zoomTo(value: number) {
  scale.value = value
  zoomMenuOpen.value = false
}

function zoomBy(factor: number) {
  scale.value = Math.min(4, Math.max(0.1, scale.value * factor))
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

async function undo() {
  if (!props.editable) return
  await runHistoryCommand('undo')
}

async function redo() {
  if (!props.editable) return
  await runHistoryCommand('redo')
}

/**
 * One undo / redo of the editor. The store's `undo` / `redo` change the objects and the
 * history, not the selection. The step the command settled is read when the answer records
 * it (the history version of that answer, not the one the command wrote while its ops were
 * still on the wire); an undone ungroup then selects the group it brought back, and an
 * ungroup redo or a delete leaves no selection on an object that is gone (R-a, PRD §11.12.2,
 * §11.17.6). A user command that takes no step keeps the selection as it was.
 */
async function runHistoryCommand(side: 'undo' | 'redo') {
  closeText()
  const before = [...bs.selection]
  const version = bs.historyVersion
  // The step the command is about to take: the top of the list it takes from, before it moves.
  const sourceStep = lastStepIn(side === 'undo' ? 'undo' : 'redo')
  const source = sourceStep?.step?.id ?? null
  const answered = new Promise<SettledStep | null>((resolve) => { pendingAnswer = resolve })
  try {
    if (side === 'undo') await bs.undo(props.boardId)
    else await bs.redo(props.boardId)
    if (bs.historyVersion !== version) {
      await answered
      // The step the command took (again the top of its own list), and the step that talks
      // about the group it brought back: an undo lands its inverse on top of the undo list
      // (the insert and `group` of an undone ungroup), a redo lands the ungroup it replays
      // there. `taken` alone is enough for the function, this is its explicit inverse.
      const taken = historyStepIn(side, source) ?? sourceStep ?? lastStepIn(side)
      const landed = side === 'redo'
        ? taken
        : historyList('undo').find((item) => restoresGroupOf(item, taken)) ?? lastStepIn('undo')
      settleSelectionAfterStep(taken, landed, before)
    }
  } finally {
    pendingAnswer = null
  }
  syncHistoryButtons()
}

/** The step a command settled: the one it took from its list, found on the list it now has. */
function historyStepIn(side: 'undo' | 'redo', id: number | null): SettledStep | null {
  const doc = bs.docs.get(props.boardId) as unknown as { history?: { undo?: unknown[]; redo?: unknown[] } } | undefined
  if (!doc || id == null) return null
  const history = (toRaw(doc) as unknown as { history?: { undo?: unknown[]; redo?: unknown[] } }).history
  // An undo's step is pushed as plain data (`toRaw`) and a redo's is pushed as the proxy it
  // replayed: both are read through the entries, not by a method taken from a proxy.
  for (const [key, value] of mapEntries(history?.[side] ? new Map(history[side].map((step, index) => [`${index}`, step as SettledStep])) : new Map<string, SettledStep>())) {
    void key
    if (value.step?.id === id) return value
  }
  return null
}

/**
 * Whether `step` is the undo of the ungroup `undone`: it inserts a group and links the
 * members to it (`group` op), and both name the group the ungroup took off the canvas (the
 * ungroup's own id, its `prior.group`, the key of its copy, or the row it removed). A step
 * that inserts a plain object ungrouped the same way is not that group.
 */
function restoresGroupOf(step: SettledStep, undone: SettledStep | null): boolean {
  const ungroups = (undone?.forward ?? []).filter((op) => op.type === 'ungroup')
  if (!ungroups.length || !step.forward.some((op) => op.type === 'group')) return false
  const keys = new Set<string>()
  for (const op of ungroups) {
    for (const key of [op.localId, op.prior?.group, (op.prior as { copy?: unknown } | undefined)?.copy]) {
      if (typeof key === 'string' && key.length) keys.add(key)
    }
    const row = Number((op.prior?.rows as number[] | undefined)?.[0] ?? op.payload?.groupId)
    if (Number.isFinite(row) && row > 0) keys.add(`srv${row}`)
  }
  const names = (op: SettledStep['forward'][number]) => [
    op.localId,
    op.prior?.group,
    (op.prior as { copy?: unknown } | undefined)?.copy,
    (op.prior as { rows?: number[] } | undefined)?.rows?.[0] != null ? `srv${(op.prior as { rows?: number[] }).rows![0]}` : undefined,
    (op.payload?.node as { id?: unknown } | undefined)?.id,
  ]
  return step.forward.some((op) => names(op).some((key) => key != null && keys.has(String(key))))
}


type SettledStep = {
  step?: { id?: number }
  forward: readonly {
    type: string
    localId?: string
    payload?: { node?: { id?: unknown }; groupId?: unknown; nodeIds?: string[] }
    prior?: { group?: string; copy?: string; rows?: number[] }
  }[]
}

/** A history list of the board as it is now (the list a proxy gave can be a copy). */
function historyList(side: 'undo' | 'redo'): SettledStep[] {
  const doc = bs.docs.get(props.boardId) as unknown as { history?: { undo?: unknown[]; redo?: unknown[] } } | undefined
  if (!doc) return []
  const raw = toRaw(doc) as unknown as { history?: { undo?: unknown[]; redo?: unknown[] } }
  const list = (raw.history?.[side] ?? doc.history?.[side] ?? []) as SettledStep[]
  return [...(Array.isArray(list) ? list : [])]
}

/** The last step of a history list of the board, read now (`toRaw` skips proxy copies). */
function lastStepIn(side: 'undo' | 'redo'): SettledStep | null {
  const doc = bs.docs.get(props.boardId) as unknown as { history?: { undo?: unknown[]; redo?: unknown[] } } | undefined
  if (!doc) return null
  const list = [...((toRaw(doc) as unknown as { history?: { undo?: unknown[]; redo?: unknown[] } }).history?.[side] ?? doc.history?.[side] ?? [])] as SettledStep[]
  return list[list.length - 1] ?? null
}



/**
 * R-a: an undone ungroup selects the group it brought back, so the frame with its eight
 * handles is drawn at once (PRD §11.12.2, §11.17.6). An ungroup redo or a delete leaves no
 * selection on an object that is gone. The store's `undo` / `redo` change the objects but
 * not the selection (they may be called without an editor); the editor settles it here.
 */
function settleSelectionAfterStep(
  step: { forward: readonly { type: string; localId?: string }[] } | null | undefined,
  inverse: { forward: readonly { type: string; localId?: string }[] } | null | undefined,
  before: string[],
) {
  if (!step) return
  const doc = bs.docs.get(props.boardId)
  if (!doc) return
  const next = selectionAfterStep(step, { nodes: doc.nodes }, before, inverse ?? undefined)
  if (next.join(',') !== bs.selection.join(',')) bs.selection = next
}

/** Every object of the board, locked ones included, for a copy (Ctrl+A). */
function selectAllObjects() {
  // A locked object is content: Ctrl+A takes the objects that may change (PRD F-25, AC-32).
  // (`selection` is a store ref of the pinia setup store, so its array is `| undefined` to
  // the type checker; it is always a list, see the store.)
  const picked: string[] = nodes.value.filter((node) => node.parentId == null && !node.data?.locked).map((node) => node.localId)
  bs.selection = Array.from(picked)
}

function onKeyDown(event: KeyboardEvent) {
  // While the input method composes, the key belongs to the IME and not to the board
  // (PRD F-13, acceptance AC-19).
  if (composing.value || event.isComposing || event.keyCode === 229) return
  // The text overlay owns the keys while a text is being edited (typing, IME, Escape); its
  // own undo is the browser's, not the board's. A toolbar button keeps the focus after a
  // click: its Ctrl+Z is still the board's undo (AC-23).
  if (isTypingTarget(event.target)) return
  // The style panel's controls give the focus back to the canvas when they are pressed
  // (`mousedown`), but a browser may focus them again on the press. The board handles their
  // keys as if the canvas had the focus: these controls are a toolbar, not a text field.
  if (event.target instanceof HTMLElement && event.target.closest('.board-style-panel')) focusCanvas()
  // Select all works from the toolbars as well (a style field or a button that took the
  // focus): every tool that is not the native select-all of a text field.
  if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'a') {
    event.preventDefault()
    selectAllObjects()
    return
  }
  // Esc is layered (PRD F-2, AC-3): a selection goes first and the editor stays; only the next
  // Esc, with nothing selected, closes it. A text being edited closes with Escape on its own.
  if (event.key === 'Escape') {
    event.preventDefault()
    if (selection.value.length) setSelection([])
    else close()
    return
  }
  const mod = event.metaKey || event.ctrlKey
  const key = event.key.toLowerCase()
  if (mod && key === 'z') {
    event.preventDefault()
    if (event.shiftKey) void redo()
    else void undo()
    return
  }
  if (mod && key === 'y') {
    event.preventDefault()
    void redo()
    return
  }
  if (mod && key === 'c') {
    // Ctrl+C on selected text stays the browser's copy; only the board copy is taken here.
    const picked = window.getSelection?.()?.toString() ?? ''
    if (picked || !selection.value.length) return
    event.preventDefault()
    copySelection()
    return
  }
  if (mod && key === 'v') {
    // No preventDefault: the browser's paste event carries the result to the page as well.
    pasteClipboard(false)
    return
  }
  if (mod && key === 'd') {
    event.preventDefault()
    pasteClipboard(true)
    return
  }
  if (mod && key === 'l') {
    event.preventDefault()
    toggleLock()
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    removeSelection()
    return
  }
  if (mod && key === 'g') {
    event.preventDefault()
    if (event.shiftKey) ungroupSelection()
    else groupSelection()
    return
  }
  if (mod && (event.key === ']' || event.key === '}' || event.key === '[' || event.key === '{')) {
    event.preventDefault()
    const action = LAYER_ACTIONS.find((item) => item.key === event.key)
    if (action) moveLayer(action.direction)
    return
  }
  if (mod || event.altKey) return
  const shortcut = TOOL_SHORTCUTS[key]
  if (shortcut) {
    event.preventDefault()
    setTool(shortcut)
    return
  }
  if (key === 'a') {
    // Every top-level object, in draw order (PRD F-7). Members of a group are picked
    // through their group.
    event.preventDefault()
    selectAllObjects()
  }
}

function close() {
  emit('exit')
}

/** Keeps board shortcuts from reaching the document behind the board. */
function stopBehind(event: KeyboardEvent): void {
  if (event.defaultPrevented) event.stopPropagation()
}

onMounted(() => {
  // A whole-board comment of the page panel opens the board with its comments showing
  // (PRD AC-26: the card locates the board).
  if (openCommentsOnEnter) commentsOpen.value = true
  bs.openBoard(props.boardId)
  syncHistoryButtons()
  void bs.loadBoard(props.boardId).then(syncHistoryButtons)
  window.addEventListener('keydown', onKeyDown)
  // A command on the board (undo, grouping, a tool switch) closes the open note editor
  // first; the event is still on its way. The handler runs last, so the board's own command
  // has already seen it, and stops a handled key from reaching the page behind the board.
  window.addEventListener('keydown', stopBehind, false)
  if (import.meta.env.DEV) {
    // Temporary diagnostics for the browser test of undo / redo; removed before delivery.
    ;(window as unknown as Record<string, unknown>).__boardTool = () => tool.value
    ;(window as unknown as Record<string, unknown>).__hCopyGroup = () => {
      // The group of the board (makeClipboard creates its own fresh copies: the first list
      // taken after it holds pasted rows too, so the group is read once, up front).
      const own = bs.nodesOf(props.boardId)
      const group = own.find((node) => node.type === 'group')
      if (!group) return null
      const snapshot = makeClipboard(props.boardId, own, [group.localId])
      if (!snapshot) return null
      for (const item of snapshot.items) delete item.node.data.locked
      clipboard.value = snapshot
      const plan = planPaste(snapshot, COPY_OFFSET)
      bs.enqueueOps(props.boardId, pasteOps(plan))
      bs.selection = [...plan.ids.values()].map((entry) => entry.localId)
      return { group: group.localId, snapshot: snapshot.items.map((i) => [i.sourceId, i.node.type, i.node.parentId, i.groupSource]), own: own.map((n) => [n.localId, n.type, n.parentId === null ? 'null' : String(n.parentId), n.serverId]), copied: snapshot.items.map((item) => [item.sourceId, item.node.type, item.groupSource]) }
    }
    ;(window as unknown as Record<string, unknown>).__boardDbg = () => {
      const d = bs.docs.get(props.boardId) as unknown as Record<string, unknown> | undefined
      if (!d) return null
      const clean = (ops: unknown) => JSON.parse(JSON.stringify(ops))
      const canvas = document.querySelector<HTMLElement>('.board-editor .board-stage')?.getBoundingClientRect()
      const nodes = bs.nodesOf(props.boardId).map((node) => JSON.parse(JSON.stringify(node)))
      const picked = nodes.filter((node) => bs.selection.includes(node.localId))
      const stage = (window as unknown as { Konva?: { stages: any[] } }).Konva?.stages ?? []
      const live = [...stage].reverse().find((item) => item.getLayers().length >= 3) ?? stage[stage.length - 1]
      const rotate = live?.findOne?.('.rotate-handle')
      const handles = live?.find?.('.handle-se') ?? []
      return {
        tool: tool.value,
        selection: [...store.selection],
        selectionNodes: picked.map((node) => ({ localId: node.localId, x: node.x, y: node.y, width: node.width, height: node.height, type: node.type, parentId: node.parentId })),
        // The drawn lines with their ends: the ends are the geometry the canvas draws the
        // line and its two dots from.
        lines: nodes.filter((node) => node.subtype === 'line').map((node) => ({
          localId: node.localId, x: node.x, y: node.y, width: node.width, height: node.height,
          rotation: node.rotation, ends: node.data?.ends ?? null,
        })),
        canvas: canvas ? { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height } : null,
        rotateHandle: rotate ? { x: rotate.x(), y: rotate.y() } : null,
        handleCount: handles.length,
        pending: clean(d.pending),
        undo: clean((d.history as { undo: unknown[] }).undo),
        redo: clean((d.history as { redo: unknown[] }).redo),
        serverIds: [...(d.serverIds as Map<string, number>).entries()],
        sending: d.sending,
        saveError: bs.saveError,
      }
    }
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keydown', stopBehind, false)
  bs.closeBoard(props.boardId)
  // The pending operations have to reach the server even though opening the same board
  // again must not load the objects a second time: the flush only sends.
  void bs.flushNow(props.boardId)
})

/** Opens the comment panel of this board (the page's whole-board comment card asks for it). */
function openComments(): void {
  commentsOpen.value = true
}

defineExpose({ focusContainer, captureStageDataURL, limitMessageOf, openComments })

/**
 * Focus a container element, e.g. after a dialog in the B part closes. Kept here because
 * the keyboard listener is registered on the window and only the editor may move focus.
 */
function focusContainer(element?: HTMLElement | null) {
  const target = element ?? document.querySelector<HTMLElement>('.board-editor-canvas')
  target?.focus?.()
}

function focusCanvas() {
  focusContainer(document.querySelector<HTMLElement>(`.board-editor[data-board-id="${props.boardId}"] .board-editor-canvas`))
}

/**
 * The canvas as a data URL, at twice the pixels (PRD F-17). The export module of the B
 * part draws the same canvas off screen; this is only the entry the editor can reach.
 */
function captureStageDataURL(pixelRatio = 2): string | null {
  const stage = document.querySelector<HTMLElement>('.board-stage canvas') as (HTMLCanvasElement & { __konvaStage?: unknown }) | null
  if (!stage) return null
  return stage.toDataURL('image/png', pixelRatio)
}
</script>

<template>
  <div class="board-editor" role="dialog" aria-modal="true" :aria-label="title" :data-board-id="boardId">
    <header class="board-editor-head">
      <span class="board-editor-title">{{ title }}</span>
      <span class="board-editor-status" :class="{ 'is-error': !!bs.saveError }">{{ status }}</span>
      <span class="board-editor-actions">
        <div class="board-export">
          <button type="button" class="board-control" data-action="export" :disabled="exporting"
                  title="导出画板（PNG / PDF）" @click="exportOpen = !exportOpen">导出 ▾</button>
          <div v-if="exportOpen" class="board-export-menu" role="menu" data-export-menu>
            <button type="button" role="menuitem" data-action="export-png" @click="exportAs('png')">下载 PNG（2 倍）</button>
            <button type="button" role="menuitem" data-action="export-pdf" @click="exportAs('pdf')">下载 PDF（A4）</button>
            <!-- A reader may download the board; the article is not theirs to change (F-24). -->
            <button v-if="editable" type="button" role="menuitem" data-action="insert-page-image" @click="insertIntoPage(false)">插入为正文图片</button>
            <button v-if="editable && lastUpload" type="button" role="menuitem" data-action="retry-page-image" @click="insertIntoPage(true)">重试插入上次的正文图片</button>
          </div>
        </div>
        <button type="button" class="board-control" data-action="comment" title="画板评论"
                :class="{ 'is-on': commentsOpen }" @click="commentsOpen = !commentsOpen">评论</button>
      </span>
      <span ref="historyBar" class="board-editor-history" role="group" aria-label="撤销重做">
        <button type="button" class="board-control" data-action="undo" title="撤销（Ctrl/⌘+Z）"
                aria-label="撤销" :disabled="undoDisabled" @click="undo">撤销</button>
        <button type="button" class="board-control" data-action="redo" title="重做（Ctrl/⌘+Shift+Z）"
                aria-label="重做" :disabled="redoDisabled" @click="redo">重做</button>
      </span>
      <button type="button" class="board-editor-close" title="退出画板（Esc）" aria-label="退出画板" @click="close">×</button>
    </header>
    <div class="board-editor-body">
      <div class="board-editor-tools">
        <div class="board-toolbar" role="toolbar" aria-label="画板工具">
          <button v-for="item in TOOL_ITEMS" :key="item.tool" type="button" class="board-tool"
                  :class="{ 'is-active': tool === item.tool }"
                  :title="`${item.label} (${item.shortcut})`" :aria-label="item.label"
                  :aria-pressed="tool === item.tool" :aria-keyshortcuts="item.shortcut"
                  :data-tool="item.tool" @click="setTool(item.tool)">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <template v-if="item.tool === 'rect'"><rect x="3.5" y="5" width="13" height="10" /></template>
              <template v-else-if="item.tool === 'roundRect'"><rect x="3.5" y="5" width="13" height="10" rx="3" /></template>
              <template v-else-if="item.tool === 'ellipse'"><ellipse cx="10" cy="10" rx="6.5" ry="5.5" /></template>
              <template v-else-if="item.tool === 'diamond'"><path d="M10 3.5l6.5 6.5-6.5 6.5L3.5 10z" /></template>
              <template v-else-if="item.tool === 'line'"><path d="M3.5 14.5L16.5 5.5" /></template>
              <template v-else-if="item.tool === 'connector'"><path d="M3.5 15l11-1.5M3.5 15l2-2M14.5 13.5l-2.2 1.8" /></template>
              <template v-else-if="item.tool === 'sticky'"><path d="M5 3.5h10v9l-3 3H5zM12 15.5v-3h3" /></template>
              <template v-else-if="item.tool === 'text'"><path d="M5 5h10M10 5v10" /></template>
              <template v-else><path d="M5 3l9 8-4 .6 2.2 4.2-1.7.9-2.1-4.2L5 16z" /></template>
            </svg>
            <span class="board-tool-label">{{ item.label }}</span>
          </button>
        </div>
        <div class="board-layer-tools" role="group" aria-label="层级与组合">
          <button v-for="action in LAYER_ACTIONS" :key="action.direction" type="button"
                  class="board-tool board-layer-tool" :title="action.title" :aria-label="action.label"
                  :data-layer="action.direction" :disabled="!canReorder" @click="moveLayer(action.direction)">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path v-if="action.direction === 'up'" d="M10 16V5M5.5 9.5L10 5l4.5 4.5" />
              <path v-else-if="action.direction === 'down'" d="M10 4v11M5.5 10.5L10 15l4.5-4.5" />
              <path v-else-if="action.direction === 'top'" d="M4 4h12M4 8h9M4 12h6M15.5 10l2 2.5-2 2.5" />
              <path v-else d="M4 16h12M4 12h9M4 8h6M15.5 10l2-2.5-2-2.5" />
            </svg>
            <span class="board-tool-label">{{ action.label }}</span>
          </button>
          <button type="button" class="board-tool board-layer-tool" title="组合（Ctrl/⌘+G）" aria-label="组合"
                  data-action="group" :disabled="!canGroup" @click="groupSelection">
            <span class="board-tool-label">组合</span>
          </button>
          <button type="button" class="board-tool board-layer-tool" title="取消组合（Ctrl/⌘+Shift+G）" aria-label="取消组合"
                  data-action="ungroup" :disabled="!canUngroup" @click="ungroupSelection">
            <span class="board-tool-label">解组</span>
          </button>
          <button type="button" class="board-tool board-layer-tool" title="复制（Ctrl/⌘+C）" aria-label="复制"
                  data-action="copy" :disabled="!selection.length" @click="copySelection">
            <span class="board-tool-label">复制</span>
          </button>
          <button type="button" class="board-tool board-layer-tool" title="粘贴（Ctrl/⌘+V）" aria-label="粘贴"
                  data-action="paste" :disabled="!clipboard" @click="pasteClipboard(false)">
            <span class="board-tool-label">粘贴</span>
          </button>
          <button type="button" class="board-tool board-layer-tool" title="创建副本（Ctrl/⌘+D）" aria-label="创建副本"
                  data-action="duplicate" :disabled="!selection.length" @click="pasteClipboard(true)">
            <span class="board-tool-label">副本</span>
          </button>
          <button type="button" class="board-tool board-layer-tool" title="锁定 / 解锁（Ctrl/⌘+L）"
                  :aria-label="selectedLocked ? '解锁' : '锁定'" :aria-pressed="selectedLocked ? 'true' : 'false'"
                  data-action="lock" :disabled="!singleSelected || !editable" @click="toggleLock">
            <span class="board-tool-label">{{ selectedLocked ? '解锁' : '锁定' }}</span>
          </button>
        </div>
      </div>
      <div class="board-editor-canvas">
        <BoardStage ref="stageView" :key="`canvas-${canvasKey}`" :revision="bs.revision" :nodes="nodes" :selected="selection" :editable="editable" :tool="tool"
                    :editing-text-id="editingTextId" :scale="scale" :pan="pan" :grid-visible="gridVisible"
                    @update:selected="setSelection"
                    @create="onCreate"
                    @create-connector="onCreateConnector"
                    @transform="onTransform"
                    @preview-drag="previewDrag"
                    @gesture-start="beginGesture"
                    @gesture-end="endDrag"
                    @attach-connector="onAttachConnector"
                    @edit-text="onEditText"
                    @close-text="onCloseText"
                    @text-change="onTextChange"
                    @resize-text="onResizeText"
                    @view-change="onViewChange"
                    @composing="composing = $event"
                    @group-selection="groupSelection"
                    @ungroup-selection="ungroupSelection"
                    @layer="moveLayer" />
        <BoardComment v-if="commentsOpen" :page-id="pageId" :board-id="boardId" :title="title" :editable="editable"
                      @close="commentsOpen = false" @comments-changed="emit('comments-changed')" />
        <div class="board-editor-controls">
          <button type="button" class="board-control" :class="{ 'is-on': gridVisible }"
                  title="网格背景" :aria-pressed="gridVisible ? 'true' : 'false'" @click="gridVisible = !gridVisible">网格</button>
          <div class="board-zoom">
            <button type="button" class="board-zoom-step" title="缩小" @click="zoomBy(1 / 1.1)">－</button>
            <button type="button" class="board-zoom-value" title="缩放" @click="zoomMenuOpen = !zoomMenuOpen">{{ percent }}</button>
            <button type="button" class="board-zoom-step" title="放大" @click="zoomBy(1.1)">＋</button>
            <div v-if="zoomMenuOpen" class="board-zoom-menu">
              <button type="button" @click="zoomTo(1)">缩放至 100%</button>
              <button type="button" @click="zoomTo(0.5)">缩放至 50%</button>
              <button type="button" @click="zoomTo(2)">缩放至 200%</button>
            </div>
          </div>
        </div>
      </div>
      <BoardStylePanel v-if="editable && selectedObjects.length" :nodes="selectedObjects" :sticky-only="!!selectedSticky" @change="applyStyle">
        <template #sticky>
          <div v-if="selectedSticky" class="board-palette" role="group" aria-label="便签颜色"
               :data-current-color="stickyColorOf(selectedSticky.style)">
            <span class="board-palette-title">便签颜色</span>
            <button v-for="color in STICKY_COLORS" :key="color" type="button" class="board-swatch"
                    :class="{ 'is-on': stickyColorOf(selectedSticky.style) === color }"
                    :style="{ background: color }" :title="STICKY_COLOR_LABEL[color] ?? color"
                    :aria-label="`便签颜色：${STICKY_COLOR_LABEL[color] ?? color}`"
                    :aria-pressed="stickyColorOf(selectedSticky.style) === color ? 'true' : 'false'"
                    :data-color="color" @click="setStickyColor(color)" />
            <span class="board-palette-label">{{ STICKY_COLOR_LABEL[stickyColorOf(selectedSticky.style)] }}</span>
          </div>
        </template>
      </BoardStylePanel>
    </div>
  </div>
</template>

<style scoped>
/*
 * The tool column: the shape tools on top and the layer / group actions below. The column
 * is as tall as the editor; the tools scroll inside it instead of overflowing over the
 * canvas, where they would catch clicks meant for shapes.
 */
.board-editor-tools {
  display: flex;
  flex-direction: column;
  flex: none;
  min-height: 0;
  /* Two columns of 46px buttons plus the gap between them: a narrower column let the
     second column of the layer actions spill over the canvas, which covered them. */
  width: 98px;
  border-right: 1px solid var(--line-soft);
  /* The column scrolls as a whole, so a short window never hides a tool behind the
     layer actions below it. */
  overflow-y: auto;
}
.board-editor-tools .board-toolbar {
  border-right: 0;
  flex: none;
  min-height: 0;
  width: 100%;
  padding: 8px 0;
  overflow: visible;
  display: grid;
  grid-template-columns: repeat(2, 46px);
  gap: 2px;
  justify-content: center;
}
.board-layer-tools {
  flex: none;
  border-top: 1px solid var(--line-soft);
  padding: 8px 0;
  display: grid;
  grid-template-columns: repeat(2, 46px);
  gap: 2px;
  justify-content: center;
}
.board-layer-tool {
  height: auto;
  padding: 8px 0;
}
.board-layer-tool:disabled {
  opacity: 0.4;
}
.board-editor-history {
  display: flex;
  gap: 6px;
  margin-left: auto;
  margin-right: 8px;
}
.board-editor-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}
.board-editor-actions .board-control.is-on {
  border-color: var(--primary);
  color: var(--primary);
}
.board-export {
  position: relative;
}
.board-export-menu {
  position: absolute;
  top: 30px;
  left: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  min-width: 180px;
  padding: 4px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: #fff;
  box-shadow: 0 4px 16px rgba(31, 35, 41, 0.16);
}
.board-export-menu button {
  padding: 6px 10px;
  border: 0;
  border-radius: 4px;
  background: none;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.board-export-menu button:hover {
  background: var(--hover);
}
.board-editor-history .board-control {
  height: 26px;
  padding: 0 10px;
  font-size: 12px;
}
.board-editor-history .board-control:disabled {
  opacity: 0.4;
}
/* The palette of a selected note, docked in the property sidebar (PRD F-6, AC-11). */
.board-palette {
  display: grid;
  grid-template-columns: repeat(5, 22px);
  gap: 6px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--line-soft);
}
.board-palette-title {
  grid-column: 1 / -1;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-3);
}
.board-swatch {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 5px;
}
.board-swatch.is-on {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}
.board-palette-label {
  grid-column: 1 / -1;
  font-size: 11px;
  color: var(--text-2);
}
</style>
