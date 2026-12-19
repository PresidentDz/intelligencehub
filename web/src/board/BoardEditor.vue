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
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch, watchPostEffect } from 'vue'
import { useBoardStore } from '../stores/board'
import BoardStage, { type LayerDirection } from './BoardStage.vue'
import BoardComment from './BoardComment.vue'
import BoardShapePanel from './BoardShapePanel.vue'
import BoardStickyFlyout from './BoardStickyFlyout.vue'
import BoardConnectorFlyout from './BoardConnectorFlyout.vue'
import BoardSectionFlyout from './BoardSectionFlyout.vue'
import BoardSectionToolbar from './BoardSectionToolbar.vue'
import BoardConnectorToolbar from './BoardConnectorToolbar.vue'
import BoardObjectToolbar from './BoardObjectToolbar.vue'
import BoardMultiToolbar from './BoardMultiToolbar.vue'
import BoardTableToolbar from './BoardTableToolbar.vue'
import BoardTableCellToolbar from './BoardTableCellToolbar.vue'
import BoardTableBandToolbar from './BoardTableBandToolbar.vue'
import BoardContextMenu from './BoardContextMenu.vue'
import BoardShortcutsDrawer from './BoardShortcutsDrawer.vue'
import BoardBrushToolbar from './BoardBrushToolbar.vue'
import type { ToolbarAnchor } from './BoardFloatingToolbar.vue'
import {
  BOARD_EMPTY_MESSAGE, BOARD_EXPORT_FALLBACK, EXPORT_SIZE_RATIOS, exportBoardPdf, exportBoardPng,
  exportPlanForNodes, imageFileName, dataUrlToBlob, renderBoardPng,
  type ExportBackground, type ExportSizeKey,
} from './BoardExport'
import { COPY_OFFSET, makeClipboard, pasteOps, planPaste, type BoardClipboard } from './BoardCopyPaste'
import { connectorCreatedState, withDrawnEnds } from './boardLineCreate'
import {
  readBrushSettingsPref, readGridPref, readPreciseSelectionPref, readQuickCreatePref, readShowSizePref, readShowToolbarPref,
  writeBrushSettingsPref, writeGridPref, writePreciseSelectionPref, writeQuickCreatePref, writeShowSizePref, writeShowToolbarPref,
} from './boardPrefs'
import {
  clampBrushWidth,
  createFreehandNode,
  isFreehandShape,
  type BrushMode,
  type BrushPaintMode,
  type BrushSettings,
} from './boardBrush'
import { planInsertShapeAtEnd, planSplitConnector } from './boardShapeInsert'
import { QUICK_CREATE_TOOLBAR_GAP, canQuickCreate, planQuickCreate, type QuickCreateDirection } from './boardQuickCreate'
import { transformOp, updateDataOp, updateStyleOp, updateSubtypeOp, updateTextOp, type LocalOp } from './boardOps'
import { mapEntries, selectionAfterStep } from './boardInteraction'
import { isShapeId, isShapeTool, shapeCreateBox, shapeSvgPath, type ShapeId } from './shapes'
import {
  clampSectionSize,
  clampSectionTitle,
  createSectionNode,
  dropSectionTarget,
  entityCenter,
  nestsAnotherSection,
  owningSectionOf,
  sectionButtonClickState,
  sectionEscapeState,
  sectionHoverState,
  sectionOutsidePressState,
  sectionPresetById,
  sectionPresetSelectState,
  sectionShortcutState,
  sectionsToAbsorb,
  type SectionInsertState,
  type SectionPreset,
} from './boardSection'
import {
  TABLE_MAX_CELL_LENGTH,
  TABLE_LIMIT_MESSAGE,
  TABLE_MIN_HEIGHT,
  TABLE_MIN_WIDTH,
  applyTableRangeStyle,
  bandRange,
  canMergeRange,
  canSplitRange,
  createTableNode,
  expandRangeToMerges,
  fitTableRowHeight,
  insertTableCols,
  insertTableRows,
  mergeTableRangeAndFit,
  mergesInRange,
  selectionRangeOf,
  setTableCellText,
  splitTableRange,
  tableDataOf,
  tableDataPatch,
  tableLayout,
  tableLocalToWorld,
  tableMergeAt,
  tableSelectionLocalRect,
  tableVisibleKey,
  deleteTableCol,
  deleteTableRow,
  type TableGeometryResult,
  type TableRange,
  type TableSelection,
  type TableCellTarget,
} from './boardTable'
import { TEXT_LIMIT_MESSAGE, connectorCaps, connectorLabelLayout, connectorLabelText, connectorObstacles, connectorPath, connectorPathBox, connectorRouteForTool, isConnectorTool, nodeBounds, nodeFontSize, unionBox, textBoxHeightFor, type BoardNode, type ConnectorPort, type ConnectorRoute } from './boardModel'
import {
  fitAllView, fitSelectionView, objectVisualBox, zoomAtCenter, zoomTo100, clampZoom, type ViewportSize,
} from './boardNavigation'
import {
  BOARD_STYLE_KEYS, alignPatches, batchFormatPatches, copyStyleFrom, distributePatches, filterSelectionIds,
  flipDataPatch, isTextStyleTarget, pasteStylePatch, rotatePatches, stepFontSize, type AlignMode,
  type BatchFormatAction, type PatchItem, type StyleClipboard,
} from './boardEditActions'
import {
  replaceAllMatches, replaceCurrentMatch, replacementWithinLimit, searchBoardNodes, searchCountLabel,
  searchSegments, type SearchHighlight, type SearchMatch,
} from './boardSearch'
import { buildContextMenu, type ContextMenuKind, type ContextMenuModel } from './boardMenu'
import {
  consumeLegacyPrompt, normalizeKeyEvent, routeBoardShortcut, type BoardShortcutAction, type ShortcutContext,
} from './boardShortcuts'
import { ApiError, errorMessage, uploadImage } from '../api'
import { toast } from '../utils'
import { recallBoardViewport, rememberBoardViewport } from './boardEvents'
import {
  SHAPE_DEFAULTS,
  STICKY_COLORS,
  createConnectorNode,
  createShapeNode,
  createStickyNode,
  createTextNode,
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
  /** Full screen + editable + edit mode changed; the page reports it as editing presence. */
  (e: 'editing-change', editing: boolean): void
}>()

const bs = useBoardStore()
const store = bs

const tool = ref<BoardTool>('select')
/** The brush sub-tool and its pen / highlighter settings (PRD F-58/F-59). */
const brushSettings = ref<BrushSettings>(readBrushSettingsPref())
const brushMode = computed<BrushMode>(() => brushSettings.value.mode)
// Viewport memory (PRD F-20): a board opened again in the same page session restores the
// scale/pan the editor left; a first open fits the content (or centres the origin at 100%).
const restoredView = recallBoardViewport(props.boardId)
const scale = ref(restoredView ? restoredView.scale : 1)
const pan = ref<Point>(restoredView ? { ...restoredView.pan } : { x: 0, y: 0 })
let viewInitialized = restoredView != null
let initialViewScheduled = false
let unmounted = false
/** Preferences (PRD F-13): quick create / grid / precise selection / show size / show toolbar. */
const gridVisible = ref(readGridPref())
const preciseSelection = ref(readPreciseSelectionPref())
const showSize = ref(readShowSizePref())
const showToolbar = ref(readShowToolbarPref())
const zoomMenuOpen = ref(false)
const editMenuOpen = ref(false)
const settingsOpen = ref(false)
const exportSubOpen = ref(false)
const helpMenuOpen = ref(false)
const shortcutsOpen = ref(false)
const composing = ref(false)
const editingTextId = ref<string | null>(null)
/** Edit / read mode (PRD F-10): a read-only account always starts (and stays) in read. */
const viewMode = ref<'edit' | 'read'>(props.editable ? 'edit' : 'read')
const canEditMode = computed(() => props.editable && viewMode.value === 'edit')
// Presence (board-editing-presence F-1): the page owns the heartbeat, so the editor only
// reports this boolean and never sends a presence request itself. Closing the editor
// unmounts it, which reports false as well.
watch(canEditMode, (editing) => emit('editing-change', editing), { immediate: true })
onBeforeUnmount(() => { emit('editing-change', false) })
const stageReadOnly = computed(() => !canEditMode.value)
/** The 25-shape panel (PRD F-31): open state, last shape used and the panel position. */
const shapePanelOpen = ref(false)
const lastShapeTool = ref<ShapeId>('roundRect')
const shapeButtonRef = ref<HTMLElement | null>(null)
const shapePanelStyle = ref<Record<string, string>>({})
let shapePanelCloseTimer: ReturnType<typeof setTimeout> | null = null
/** The 4-item connector flyout (PRD F-33), the connector toolbar (F-26) and the label editor. */
const connectorFlyoutOpen = ref(false)
const connectorButtonRef = ref<HTMLElement | null>(null)
const connectorFlyoutStyle = ref<Record<string, string>>({})
let connectorFlyoutCloseTimer: ReturnType<typeof setTimeout> | null = null
const connectorToolbarOpen = ref(true)
const editingLabelId = ref<string | null>(null)
/** Search & replace (PRD F-11) and the batch format mode (PRD F-49). */
const searchOpen = ref(false)
const searchQuery = ref('')
const searchIndex = ref(0)
const searchReplaceOpen = ref(false)
const searchReplaceQuery = ref('')
const searchInputRef = ref<HTMLInputElement | null>(null)
const batchFormat = ref(false)
/** Table cell / row / column selection and the cell being edited (PRD F-53..F-56). */
const tableSelection = ref<TableSelection | null>(null)
const tableEdit = ref<TableCellTarget | null>(null)
const tableToolbarOpen = ref(true)
const tableSelectionToolbarOpen = ref(true)
let tableBandAnchor: number | null = null
/** Quick create dots visibility (PRD F-40; Shift+Q / the E4 settings menu share the pref). */
const quickCreateVisible = ref(readQuickCreatePref())
/** Sticky flyout state (PRD F-08): nine colours, hover/click on the left sticky button. */
const stickyFlyoutOpen = ref(false)
const stickyButtonRef = ref<HTMLElement | null>(null)
const stickyFlyoutStyle = ref<Record<string, string>>({})
let stickyFlyoutCloseTimer: ReturnType<typeof setTimeout> | null = null
const pendingStickyColor = ref(STICKY_COLORS[0])
/** Section insert flyout & preset (PRD board-section-and-exit-view F-2). */
const sectionFlyoutOpen = ref(false)
const sectionButtonRef = ref<HTMLElement | null>(null)
const sectionFlyoutStyle = ref<Record<string, string>>({})
let sectionFlyoutCloseTimer: ReturnType<typeof setTimeout> | null = null
const sectionPreset = ref<string>('16:9')
const sectionToolbarOpen = ref(true)
const editingSectionTitleId = ref<string | null>(null)
let sectionStyleGesture = false
/** Right-click menu and style clipboard (PRD F-18 / F-20). */
const contextMenu = ref<{ x: number; y: number; world: Point; localId: string | null; kind?: ContextMenuKind } | null>(null)
const styleClipboard = ref<StyleClipboard | null>(null)

/** The 25-shape panel opened at a drop point or on a double-clicked connector (PRD F-39). */
interface ShapeInsertState {
  mode: 'connector-end' | 'split'
  connectorId: string
  end: 'from' | 'to'
  at: Point
  style: Record<string, string>
}
const shapeInsert = ref<ShapeInsertState | null>(null)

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
/** Obstacle boxes of the board for connector routing (E12), reactive to moves / resizes. */
const connectorRoutingObstacles = computed(() => connectorObstacles(nodes.value))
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
/** Applies section ownership after a drag: centre rules, topmost section, no nesting (F-9). */
function applySectionMembership() {
  if (!canEditMode.value) return
  const current = bs.nodesOf(props.boardId)
  for (const localId of [...bs.selection]) {
    const entity = bs.nodeById(props.boardId, localId)
    if (!entity || entity.type === 'section') continue
    const center = entityCenter(entity, current)
    const result = dropSectionTarget(current, entity, center)
    if (!result) continue
    const targetId = result.target?.localId ?? null
    const currentSection = owningSectionOf(current, entity.localId)
    if ((currentSection?.localId ?? null) !== targetId) bs.reparentMembers(props.boardId, [entity.localId], targetId)
  }
}
async function endDrag() {
  const at = stageView.value?.lastDragEnd?.() ?? null
  const origins = stageView.value?.lastDragStart?.() ?? null
  let blocked = false
  if (origins) {
    const validAt = !!at && Number.isFinite(at.x) && Number.isFinite(at.y)
    const dx = validAt ? at.x - origins.start.x : 0
    const dy = validAt ? at.y - origins.start.y : 0
    const current = bs.nodesOf(props.boardId)
    const movedSections = bs.selection
      .map((localId) => bs.nodeById(props.boardId, localId))
      .filter((node): node is BoardNode => !!node && node.type === 'section')
    for (const section of movedSections) {
      // The node on the canvas already followed the pointer (preview transforms), so the
      // start position comes from the drag's origins, not from the moved node. The release
      // point is not always available (a pointer released between moves reads NaN), in which
      // case the node's current position is the drop point.
      const origin = origins.items.find((item) => item.localId === section.localId)
      const startX = origin ? origin.patch.x : section.x - dx
      const startY = origin ? origin.patch.y : section.y - dy
      const dropX = validAt ? startX + dx : section.x
      const dropY = validAt ? startY + dy : section.y
      const startCenter = { x: startX + section.width / 2, y: startY + section.height / 2 }
      const center = { x: dropX + section.width / 2, y: dropY + section.height / 2 }
      if (nestsAnotherSection(current, section, center, startCenter)) {
        blocked = true
        toast('分区不能嵌套')
        break
      }
    }
    if (blocked) {
      // The drag was refused: put the canvas back where it was without an undo step. If an
      // intermediate move already went to the server, revert with normal ops in the step.
      if (!bs.cancelOpenGesture(props.boardId)) {
        bs.patchNodes(props.boardId, origins.items.map((item) => ({
          localId: item.localId, patch: { x: item.patch.x, y: item.patch.y },
        })), true)
      }
    } else {
      if (validAt) bs.finishMove(props.boardId, at, origins)
      applySectionMembership()
    }
  }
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

/**
 * Leaves text editing before a command that needs the canvas to have the keyboard.
 * A text box created by the text tool is a draft until it gets text; an empty one is
 * dropped without ever being stored (PRD F-45), a non-empty one is committed.
 */
function closeText() {
  const id = editingTextId.value
  editingTextId.value = null
  bs.editingTextId = null
  if (!id) return
  if (!bs.isDraftNode(props.boardId, id)) return
  const node = bs.nodeById(props.boardId, id)
  if (!node) return
  if (node.text.trim()) {
    bs.commitDraftNode(props.boardId, id, node.text)
  } else {
    bs.discardDraftNode(props.boardId, id)
    if (bs.selection.includes(id)) bs.selection = bs.selection.filter((item) => item !== id)
  }
}

function positionShapePanel() {
  const rect = shapeButtonRef.value?.getBoundingClientRect()
  if (!rect) return
  const left = Math.min(rect.right + 6, Math.max(8, window.innerWidth - 214))
  const top = Math.max(8, Math.min(rect.top - 6, window.innerHeight - 214))
  shapePanelStyle.value = { position: 'fixed', left: `${left}px`, top: `${top}px`, zIndex: '950' }
}
function openShapePanel() {
  if (!canEditMode.value) return
  if (shapePanelCloseTimer) { clearTimeout(shapePanelCloseTimer); shapePanelCloseTimer = null }
  shapePanelOpen.value = true
  void nextTick(positionShapePanel)
}
function closeShapePanel() {
  if (shapePanelCloseTimer) { clearTimeout(shapePanelCloseTimer); shapePanelCloseTimer = null }
  shapePanelOpen.value = false
}
function scheduleShapePanelClose() {
  if (shapePanelCloseTimer) clearTimeout(shapePanelCloseTimer)
  shapePanelCloseTimer = setTimeout(() => { shapePanelOpen.value = false; shapePanelCloseTimer = null }, 180)
}
function toggleShapePanel() {
  if (!canEditMode.value) return
  if (shapePanelOpen.value) closeShapePanel()
  else openShapePanel()
}
function chooseShape(id: ShapeId) {
  if (!canEditMode.value) return
  lastShapeTool.value = id
  setTool(id)
}
function positionConnectorFlyout() {
  const rect = connectorButtonRef.value?.getBoundingClientRect()
  if (!rect) return
  const left = Math.min(rect.right + 6, Math.max(8, window.innerWidth - 60))
  const top = Math.max(8, Math.min(rect.top - 8, window.innerHeight - 218))
  connectorFlyoutStyle.value = { position: 'fixed', left: `${left}px`, top: `${top}px`, zIndex: '950' }
}
function openConnectorFlyout() {
  if (!canEditMode.value) return
  if (connectorFlyoutCloseTimer) { clearTimeout(connectorFlyoutCloseTimer); connectorFlyoutCloseTimer = null }
  connectorFlyoutOpen.value = true
  void nextTick(positionConnectorFlyout)
}
function closeConnectorFlyout() {
  if (connectorFlyoutCloseTimer) { clearTimeout(connectorFlyoutCloseTimer); connectorFlyoutCloseTimer = null }
  connectorFlyoutOpen.value = false
}
function scheduleConnectorFlyoutClose() {
  if (connectorFlyoutCloseTimer) clearTimeout(connectorFlyoutCloseTimer)
  connectorFlyoutCloseTimer = setTimeout(() => { connectorFlyoutOpen.value = false; connectorFlyoutCloseTimer = null }, 180)
}
function onConnectorButtonClick() {
  if (!canEditMode.value) return
  openConnectorFlyout()
  // Clicking the entry also arms the straight connector so older flows (click then drag)
  // still draw a line; the flyout then chooses any of the four tools.
  if (!isConnectorTool(tool.value) && tool.value !== 'line') {
    tool.value = 'connector'
    closeText()
  }
}
function chooseConnectorTool(next: BoardTool) {
  if (!canEditMode.value) return
  setTool(next)
  closeConnectorFlyout()
}
function onDocumentPointerDown(event: PointerEvent) {
  const target = event.target as HTMLElement | null
  if (shapeInsert.value && !target?.closest('.board-shape-insert-host')) closeInsertShape()
  if (shapePanelOpen.value && !(target?.closest('.board-shape-panel') || target?.closest('.board-shape-entry'))) closeShapePanel()
  if (connectorFlyoutOpen.value && !(target?.closest('.board-connector-flyout') || target?.closest('.board-connector-entry'))) closeConnectorFlyout()
  if (stickyFlyoutOpen.value && !(target?.closest('.board-sticky-flyout') || target?.closest('.board-sticky-entry'))) closeStickyFlyout()
  if (sectionFlyoutOpen.value && !(target?.closest('.board-section-flyout') || target?.closest('.board-section-entry'))) closeSectionFlyout()
  if (editMenuOpen.value && !target?.closest('.board-mode-wrap')) editMenuOpen.value = false
  if (settingsOpen.value && !target?.closest('.board-more-wrap')) { settingsOpen.value = false; exportSubOpen.value = false }
  if (exportDialogOpen.value && !target?.closest('.board-export-dialog') && !target?.closest('.board-more-wrap')) closeExportDialog()
  if (helpMenuOpen.value && !target?.closest('.board-help-wrap')) helpMenuOpen.value = false
  if (zoomMenuOpen.value && !target?.closest('.board-zoom-menu-wrap')) zoomMenuOpen.value = false
  if (contextMenu.value && !target?.closest('.board-context-menu')) contextMenu.value = null
}

// ---------------------------------------------------------------------------------------
// Preferences (F-13), reading mode (F-10), comment panel (F-12) and navigation (F-14/F-15)
// ---------------------------------------------------------------------------------------
type PrefName = 'quickCreate' | 'gridBackground' | 'preciseSelection' | 'showSize' | 'showToolbar'

function setBoardPref(name: PrefName, value: boolean): void {
  if (name === 'quickCreate') {
    quickCreateVisible.value = value
    writeQuickCreatePref(value)
  } else if (name === 'gridBackground') {
    gridVisible.value = value
    writeGridPref(value)
  } else if (name === 'preciseSelection') {
    preciseSelection.value = value
    writePreciseSelectionPref(value)
  } else if (name === 'showSize') {
    showSize.value = value
    writeShowSizePref(value)
  } else {
    showToolbar.value = value
    writeShowToolbarPref(value)
  }
}

function toggleBoardPref(name: PrefName): void {
  const current = name === 'quickCreate' ? quickCreateVisible.value
    : name === 'gridBackground' ? gridVisible.value
      : name === 'preciseSelection' ? preciseSelection.value
        : name === 'showSize' ? showSize.value
          : showToolbar.value
  const next = !current
  setBoardPref(name, next)
  if (name === 'quickCreate') toast(next ? '已显示快捷创建' : '已隐藏快捷创建')
}

function toggleComments(): void {
  commentsOpen.value = !commentsOpen.value
}
function toggleGrid(): void { toggleBoardPref('gridBackground') }
function toggleToolbar(): void { toggleBoardPref('showToolbar') }

function selectViewMode(mode: 'edit' | 'read'): void {
  editMenuOpen.value = false
  if (mode === 'edit' && !props.editable) return
  if (viewMode.value === mode) return
  viewMode.value = mode
  tool.value = 'select'
  closeText()
  closeTableEdit()
  tableSelection.value = null
  editingLabelId.value = null
  closeShapePanel()
  closeConnectorFlyout()
  closeStickyFlyout()
  closeSectionFlyout()
  closeSectionTitleEdit()
  closeInsertShape()
  contextMenu.value = null
  connectorToolbarOpen.value = false
  batchFormat.value = false
  searchOpen.value = false
  searchQuery.value = ''
  searchReplaceOpen.value = false
  searchReplaceQuery.value = ''
  searchIndex.value = 0
  if (mode === 'read') {
    zoomMenuOpen.value = false
    // Reading mode: a section cannot stay selected (PRD F-14).
    bs.selection = bs.selection.filter((localId) => bs.nodeById(props.boardId, localId)?.type !== 'section')
  }
  focusCanvas()
}

function openShortcuts(): void {
  helpMenuOpen.value = false
  shortcutsOpen.value = true
}
function closeShortcuts(): void {
  shortcutsOpen.value = false
  focusCanvas()
}

function openStickyFlyout(): void {
  if (!canEditMode.value) return
  if (stickyFlyoutCloseTimer) { clearTimeout(stickyFlyoutCloseTimer); stickyFlyoutCloseTimer = null }
  stickyFlyoutOpen.value = true
  void nextTick(() => {
    const rect = stickyButtonRef.value?.getBoundingClientRect()
    if (!rect) return
    const left = Math.min(rect.right + 6, Math.max(8, window.innerWidth - 214))
    const top = Math.max(8, Math.min(rect.top - 6, window.innerHeight - 214))
    stickyFlyoutStyle.value = { position: 'fixed', left: `${left}px`, top: `${top}px`, zIndex: '950' }
  })
}
function closeStickyFlyout(): void {
  if (stickyFlyoutCloseTimer) { clearTimeout(stickyFlyoutCloseTimer); stickyFlyoutCloseTimer = null }
  stickyFlyoutOpen.value = false
}
function scheduleStickyFlyoutClose(): void {
  if (stickyFlyoutCloseTimer) clearTimeout(stickyFlyoutCloseTimer)
  stickyFlyoutCloseTimer = setTimeout(() => { stickyFlyoutOpen.value = false; stickyFlyoutCloseTimer = null }, 180)
}
function chooseStickyColor(color: string): void {
  if (!canEditMode.value) return
  pendingStickyColor.value = color
  setTool('sticky')
  closeStickyFlyout()
}
function onStickyButtonClick(): void {
  if (!canEditMode.value) return
  setTool('sticky')
  openStickyFlyout()
}

function sectionInsertState(): SectionInsertState {
  return { preset: sectionPreset.value, armed: tool.value === 'section', flyoutOpen: sectionFlyoutOpen.value }
}
/** Applies a pure section-entry transition and keeps the canvas tool in step with `armed`. */
function applySectionInsert(next: SectionInsertState): void {
  if (!next.flyoutOpen && sectionFlyoutCloseTimer) { clearTimeout(sectionFlyoutCloseTimer); sectionFlyoutCloseTimer = null }
  sectionPreset.value = sectionPresetById(next.preset).id
  sectionFlyoutOpen.value = next.flyoutOpen
  if (next.armed && tool.value !== 'section') setTool('section')
  else if (!next.armed && tool.value === 'section') setTool('select')
}
function positionSectionFlyout() {
  const rect = sectionButtonRef.value?.getBoundingClientRect()
  if (!rect) return
  const left = Math.min(rect.right + 6, Math.max(8, window.innerWidth - 214))
  const top = Math.max(8, Math.min(rect.top - 6, window.innerHeight - 240))
  sectionFlyoutStyle.value = { position: 'fixed', left: `${left}px`, top: `${top}px`, zIndex: '950' }
}
/** Hovering the entry previews the presets; it never arms the insert tool. */
function openSectionFlyout(): void {
  if (!canEditMode.value) return
  if (sectionFlyoutCloseTimer) { clearTimeout(sectionFlyoutCloseTimer); sectionFlyoutCloseTimer = null }
  applySectionInsert(sectionHoverState(sectionInsertState(), true))
  void nextTick(positionSectionFlyout)
}
/** Closes the flyout without disarming an armed tool (the canvas click still places). */
function closeSectionFlyout(): void {
  if (sectionFlyoutCloseTimer) { clearTimeout(sectionFlyoutCloseTimer); sectionFlyoutCloseTimer = null }
  applySectionInsert(sectionOutsidePressState(sectionInsertState()))
}
function scheduleSectionFlyoutClose(): void {
  if (sectionFlyoutCloseTimer) clearTimeout(sectionFlyoutCloseTimer)
  sectionFlyoutCloseTimer = setTimeout(() => {
    sectionFlyoutCloseTimer = null
    applySectionInsert(sectionOutsidePressState(sectionInsertState()))
  }, 180)
}
function chooseSectionPreset(preset: SectionPreset): void {
  if (!canEditMode.value) return
  applySectionInsert(sectionPresetSelectState(sectionInsertState(), preset.id, true))
  focusCanvas()
}
function onSectionButtonClick(): void {
  if (!canEditMode.value) return
  // The hover already opened the flyout; a real click keeps it open (never toggles it shut,
  // AC-2), selects the current preset (16:9 by default) and arms the insert tool so the
  // next canvas click places a section directly. Choosing another preset in the flyout
  // switches the armed preset; Esc or an outside press closes the flyout.
  if (sectionFlyoutCloseTimer) { clearTimeout(sectionFlyoutCloseTimer); sectionFlyoutCloseTimer = null }
  applySectionInsert(sectionButtonClickState(sectionInsertState(), true))
  void nextTick(positionSectionFlyout)
}

/** Number of overlays above the canvas; Esc closes the top one first (F-46). */
function overlayCount(): number {
  return [
    shortcutsOpen.value, !!contextMenu.value, exportDialogOpen.value, settingsOpen.value, editMenuOpen.value,
    zoomMenuOpen.value, helpMenuOpen.value, !!shapeInsert.value, shapePanelOpen.value,
    stickyFlyoutOpen.value, connectorFlyoutOpen.value, sectionFlyoutOpen.value, searchOpen.value, batchFormat.value,
  ].filter(Boolean).length
}

/**
 * While a selection exists the floating toolbars leave Esc to the editor, so the first
 * Esc clears the selection and the second leaves the board (PRD F-17 / AC-16). Closing a
 * toolbar instead would make the first Esc leave the selection behind. Menus, the
 * insert-shape panel and drawers are overlays and close first (Esc layering, PRD F-46).
 */
const floatingToolbarDismissEscape = computed(() => tool.value === 'select' && selection.value.length === 0 && !editingTextId.value && !editingLabelId.value && !tableEdit.value && overlayCount() === 0)

function closeTopOverlay(): void {
  if (shortcutsOpen.value) { closeShortcuts(); return }
  if (contextMenu.value) { contextMenu.value = null; return }
  if (exportDialogOpen.value) { closeExportDialog(); return }
  if (settingsOpen.value) { settingsOpen.value = false; exportSubOpen.value = false; return }
  if (editMenuOpen.value) { editMenuOpen.value = false; return }
  if (zoomMenuOpen.value) { zoomMenuOpen.value = false; return }
  if (helpMenuOpen.value) { helpMenuOpen.value = false; return }
  if (shapeInsert.value) { closeInsertShape(); return }
  if (shapePanelOpen.value) { closeShapePanel(); return }
  if (stickyFlyoutOpen.value) { closeStickyFlyout(); return }
  if (connectorFlyoutOpen.value) {
    const hadConnectorTool = isConnectorTool(tool.value)
    closeConnectorFlyout()
    if (hadConnectorTool) setTool('select')
  }
  if (sectionFlyoutOpen.value) { applySectionInsert(sectionEscapeState(sectionInsertState())); return }
  if (searchOpen.value) { closeSearch(); return }
  if (batchFormat.value) { batchFormat.value = false; return }
}

function viewportSize(): ViewportSize {
  const element = document.querySelector<HTMLElement>(`.board-editor[data-board-id="${props.boardId}"] .board-stage`)
  return {
    width: Math.max(1, element?.clientWidth || window.innerWidth || 1),
    height: Math.max(1, element?.clientHeight || window.innerHeight || 1),
  }
}

function applyViewTransform(next: { scale: number; pan: Point }): void {
  scale.value = clampZoom(next.scale)
  pan.value = { x: next.pan.x, y: next.pan.y }
}

/** A view change the user made: the first-open fit must not overwrite it. */
function applyUserViewTransform(next: { scale: number; pan: Point }): void {
  viewInitialized = true
  applyViewTransform(next)
}

/**
 * A first open fits the loaded content (empty boards: 100% centred on the origin, as
 * `fitAllView` does). Waits for the board read to finish, and never overwrites a view that
 * was restored from memory or that the user already changed.
 */
function scheduleInitialView(): void {
  if (unmounted || viewInitialized || initialViewScheduled) return
  const current = doc.value
  if (current && !current.loaded && !current.error) return
  initialViewScheduled = true
  void nextTick().then(() => {
    initialViewScheduled = false
    if (unmounted || viewInitialized) return
    viewInitialized = true
    applyViewTransform(fitAllView(nodes.value, viewportSize()))
  })
}

watch(() => [doc.value?.loaded, doc.value?.error], () => scheduleInitialView())

function saveViewport(): void {
  if (!viewInitialized) return
  rememberBoardViewport(props.boardId, { scale: scale.value, pan: { ...pan.value } })
}

function zoomToPercent(): void {
  applyUserViewTransform(zoomTo100({ scale: scale.value, pan: pan.value }, viewportSize()))
  zoomMenuOpen.value = false
}
function fitAll(): void {
  applyUserViewTransform(fitAllView(nodes.value, viewportSize()))
  zoomMenuOpen.value = false
}
function fitSelection(): void {
  if (!selection.value.length) return
  const next = fitSelectionView(nodes.value, selection.value, viewportSize())
  if (next) applyUserViewTransform(next)
  zoomMenuOpen.value = false
}
function zoomIn(): void {
  zoomMenuOpen.value = false
  applyUserViewTransform(zoomAtCenter({ scale: scale.value, pan: pan.value }, viewportSize(), scale.value * 1.1))
}
function zoomOut(): void {
  zoomMenuOpen.value = false
  applyUserViewTransform(zoomAtCenter({ scale: scale.value, pan: pan.value }, viewportSize(), scale.value / 1.1))
}
function toggleHandTool(): void {
  setTool(tool.value === 'hand' ? 'select' : 'hand')
}

// ---------------------------------------------------------------------------------------
// Context menu (F-18) and edit commands (F-20)
// ---------------------------------------------------------------------------------------
const settingsItems = computed(() => [
  { key: 'quickCreate' as const, label: '快捷创建', value: quickCreateVisible.value },
  { key: 'gridBackground' as const, label: '网格背景', value: gridVisible.value },
  { key: 'preciseSelection' as const, label: '精准框选', value: preciseSelection.value },
  { key: 'showSize' as const, label: '显示尺寸', value: showSize.value },
  { key: 'showToolbar' as const, label: '显示工具栏', value: showToolbar.value },
])

const contextMenuModel = computed<ContextMenuModel>(() => {
  const menu = contextMenu.value
  if (!menu) return { kind: 'blank', items: [] }
  const target = menu.localId ? bs.nodeById(props.boardId, menu.localId) : null
  const kind = menu.kind ?? (target ? (target.type === 'connector' ? 'connector' : 'object') : 'blank')
  return buildContextMenu({
    kind,
    readOnly: !canEditMode.value,
    canPaste: !!clipboard.value && canEditMode.value,
    hasStyleClipboard: !!styleClipboard.value && canEditMode.value,
    selectedLocked: selectedLocked.value,
    commentsOpen: commentsOpen.value,
    quickCreateVisible: quickCreateVisible.value,
    gridVisible: gridVisible.value,
    section: target?.type === 'section',
  })
})

function openContextMenu(payload: { client: Point; world: Point; localId: string | null }): void {
  editMenuOpen.value = false
  settingsOpen.value = false
  exportSubOpen.value = false
  helpMenuOpen.value = false
  zoomMenuOpen.value = false
  closeShapePanel()
  closeConnectorFlyout()
  closeStickyFlyout()
  const target = payload.localId ? bs.nodeById(props.boardId, payload.localId) : null
  if (target && !selection.value.includes(target.localId)) {
    bs.selection = [target.localId]
  }
  contextMenu.value = { x: payload.client.x, y: payload.client.y, world: payload.world, localId: target?.localId ?? null }
}

function applyTransformPatches(items: PatchItem[]): void {
  if (!canEditMode.value || !items.length) return
  const ops = items.flatMap((item) => {
    const node = bs.nodeById(props.boardId, item.localId)
    if (!node || node.data?.locked) return []
    const prior: Record<string, number> = {}
    for (const key of ['x', 'y', 'width', 'height', 'rotation'] as const) {
      if (typeof item.patch[key] === 'number') prior[key] = node[key]
    }
    const { data: _data, ...geometry } = item.patch
    return [transformOp(item.localId, geometry, prior)]
  })
  if (ops.length) bs.enqueueOps(props.boardId, ops)
}

function alignSelection(mode: AlignMode): void {
  if (!canEditMode.value) return
  applyTransformPatches(alignPatches(nodes.value, selection.value, mode))
}

function distributeSelection(axis: 'h' | 'v'): void {
  if (!canEditMode.value) return
  applyTransformPatches(distributePatches(nodes.value, selection.value, axis))
}

function rotateSelection(degrees: number): void {
  if (!canEditMode.value) return
  applyTransformPatches(rotatePatches(nodes.value, selection.value, degrees))
}

function flipSelection(axis: 'h' | 'v'): void {
  if (!canEditMode.value) return
  const targets: BoardNode[] = []
  const seen = new Set<string>()
  const add = (node: BoardNode) => {
    if (seen.has(node.localId) || node.type === 'connector' || node.type === 'section' || node.data?.locked) return
    seen.add(node.localId)
    targets.push(node)
  }
  for (const node of selectedObjects.value) {
    if (node.type === 'group') {
      const keys = [node.serverId, node.tempId != null && node.tempId < 0 ? -node.tempId : node.tempId]
        .filter((key): key is number => typeof key === 'number')
      for (const member of nodes.value) {
        if (member.localId !== node.localId && member.parentId != null && keys.includes(member.parentId)) add(member)
      }
    } else add(node)
  }
  const ops = targets.flatMap((node) => {
    const patch = flipDataPatch(node, axis)
    if (!patch) return []
    return [updateDataOp(node.localId, patch, node.data)]
  })
  if (ops.length) bs.enqueueOps(props.boardId, ops)
}

function cutSelection(): void {
  if (!canEditMode.value || !selection.value.length) return
  if (!copySelection(true)) return
  removeSelection()
  if (selection.value.length === 0) toast('已剪切')
}

function expandForImage(targets: BoardNode[]): BoardNode[] {
  const out: BoardNode[] = []
  const seen = new Set<string>()
  const add = (node: BoardNode) => {
    if (seen.has(node.localId)) return
    seen.add(node.localId)
    out.push(node)
  }
  for (const node of targets) {
    add(node)
    if (node.type !== 'group') continue
    const keys = [node.serverId, node.tempId != null && node.tempId < 0 ? -node.tempId : node.tempId]
      .filter((key): key is number => typeof key === 'number')
    for (const member of nodes.value) {
      if (member.localId !== node.localId && member.parentId != null && keys.includes(member.parentId)) add(member)
    }
  }
  return out
}

async function writeImageToClipboard(targets: BoardNode[], emptyMessage = '没有可复制的对象'): Promise<void> {
  try {
    const image = await renderBoardPng(expandForImage(targets), 2)
    if (!image) {
      toast(emptyMessage)
      return
    }
    const blob = dataUrlToBlob(image.dataUrl)
    if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
      throw new Error('clipboard unsupported')
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    toast('已复制图片')
  } catch {
    toast('复制图片失败，请使用“下载为图片…”', 'error')
  }
}

function copySelectionImage(): void {
  if (!selection.value.length) return
  void writeImageToClipboard(selectedObjects.value)
}

function copyBoardImage(): void {
  settingsOpen.value = false
  exportSubOpen.value = false
  void writeImageToClipboard(nodes.value, BOARD_EMPTY_MESSAGE)
}

function copySelectionStyle(): void {
  if (!canEditMode.value) return
  const node = selectedObjects.value.find((item) => BOARD_STYLE_KEYS[item.type]?.length)
  if (!node) return
  const clip = copyStyleFrom(node)
  if (!clip) return
  styleClipboard.value = clip
  toast('已复制样式')
}

function pasteSelectionStyle(): void {
  if (!canEditMode.value) return
  const clip = styleClipboard.value
  if (!clip) return
  const ops = selectedObjects.value.flatMap((node) => {
    if (node.data?.locked) return []
    const patch = pasteStylePatch(clip, node)
    if (!Object.keys(patch).length) return []
    const prior: Record<string, unknown> = {}
    for (const key of Object.keys(patch)) prior[key] = (node.style as Record<string, unknown>)[key]
    return [updateStyleOp(node.localId, patch, prior)]
  })
  if (!ops.length) return
  bs.enqueueOps(props.boardId, ops)
  toast('已粘贴样式')
}

function toggleTextFormat(key: 'bold' | 'italic' | 'underline' | 'strikethrough'): void {
  if (!canEditMode.value) return
  const targets = selectedObjects.value.filter((node) => isTextStyleTarget(node) && !node.data?.locked)
  if (!targets.length) return
  const has = (node: BoardNode) => key === 'strikethrough'
    ? (node.style.strikethrough === true || node.style.strike === true)
    : !!node.style[key]
  const next = !targets.every(has)
  applyStylePatch({ [key]: next }, targets)
}

function stepSelectionFontSize(direction: 1 | -1): void {
  if (!canEditMode.value) return
  const targets = selectedObjects.value.filter((node) => isTextStyleTarget(node) && !node.data?.locked)
  if (!targets.length) return
  const changes: NodeStyleChange[] = targets.map((node) => {
    const current = Number(node.style.fontSize)
    const before = Number.isFinite(current) && current > 0 ? current : nodeFontSize(node)
    const next = stepFontSize(before, direction)
    return {
      node,
      style: { fontSize: next },
      height: node.type === 'text' && node.text.trim()
        ? textBoxHeightFor(node.text, next, node.width, !!node.style.bold)
        : undefined,
    }
  })
  applyNodeStyleChanges(changes)
}

function setSelectionTextAlign(align: 'left' | 'center' | 'right'): void {
  if (!canEditMode.value) return
  const targets = selectedObjects.value.filter((node) => isTextStyleTarget(node) && !node.data?.locked)
  if (!targets.length) return
  applyStylePatch({ textAlign: align }, targets)
}

/** Enter: edit the label of a selected connector, or enter a selected group (A-11). */
function enterSelectedGroup(): void {
  if (selectedConnector.value) {
    openLabelEdit(selectedConnector.value.localId)
    return
  }
  if (!canEditMode.value || selection.value.length !== 1) return
  const node = bs.nodeById(props.boardId, selection.value[0])
  if (!node || node.type !== 'group') return
  const keys = [node.serverId, node.tempId != null && node.tempId < 0 ? -node.tempId : node.tempId]
    .filter((key): key is number => typeof key === 'number')
  const members = nodes.value
    .filter((member) => member.localId !== node.localId && member.parentId != null && keys.includes(member.parentId))
    .sort((a, b) => a.zIndex - b.zIndex || a.localId.localeCompare(b.localId))
  if (members.length) bs.selection = [members[0].localId]
}

/** Shift+Enter: select the parent group of the selected object (A-11). */
function leaveSelectedGroup(): void {
  if (!canEditMode.value || selection.value.length !== 1) return
  const node = bs.nodeById(props.boardId, selection.value[0])
  if (!node || node.parentId == null) return
  const parent = nodes.value.find((candidate) => candidate.type === 'group' && candidate.localId !== node.localId
    && [candidate.serverId, candidate.tempId != null && candidate.tempId < 0 ? -candidate.tempId : candidate.tempId].includes(node.parentId))
  if (parent) bs.selection = [parent.localId]
}

function onContextMenuSelect(id: string): void {
  contextMenu.value = null
  switch (id) {
    case 'copy': copySelection(); break
    case 'copy-image': copySelectionImage(); break
    case 'paste': pasteClipboard(false); break
    case 'duplicate': pasteClipboard(true); break
    case 'layer-up': moveLayer('up'); break
    case 'layer-down': moveLayer('down'); break
    case 'layer-top': moveLayer('top'); break
    case 'layer-bottom': moveLayer('bottom'); break
    case 'copy-style': copySelectionStyle(); break
    case 'paste-style': pasteSelectionStyle(); break
    case 'group': groupSelection(); break
    case 'flip-h': flipSelection('h'); break
    case 'flip-v': flipSelection('v'); break
    case 'rotate-cw': rotateSelection(90); break
    case 'rotate-ccw': rotateSelection(-90); break
    case 'rotate-180': rotateSelection(180); break
    case 'lock': toggleLock(); break
    case 'delete': removeSelection(); break
    case 'remove-section': {
      const node = selectedObjects.value.find((item) => item.type === 'section')
      if (node) {
        bs.removeSection(props.boardId, node.localId, 'remove')
        bs.selection = bs.selection.filter((localId) => localId !== node.localId)
      }
      break
    }
    case 'toggle-comments': toggleComments(); break
    case 'toggle-quick-create': toggleBoardPref('quickCreate'); break
    case 'toggle-grid': toggleBoardPref('gridBackground'); break
    case 'zoom-in': zoomIn(); break
    case 'zoom-out': zoomOut(); break
    case 'zoom-100': zoomToPercent(); break
    case 'zoom-fit': fitAll(); break
    default: break
  }
  focusCanvas()
}

function onCreate(payload: { kind: BoardTool; x: number; y: number; box?: { x: number; y: number; width: number; height: number } | null }) {
  if (!canEditMode.value) return
  // The brush is a placeholder until E6: the tool can be armed without an error.
  if (payload.kind === 'brush' || payload.kind === 'hand') return
  // The press on the canvas starts a move step for the selection; the insertion is a step
  // of its own.
  bs.endGesture(props.boardId)
  const zIndex = nextZIndex()
  if (payload.kind === 'section') {
    const preset = sectionPresetById(sectionPreset.value)
    let width = preset.width
    let height = preset.height
    let x = Math.round(payload.x - width / 2)
    let y = Math.round(payload.y - height / 2)
    if (payload.box) {
      const size = clampSectionSize(Math.abs(payload.box.width), Math.abs(payload.box.height))
      width = Math.round(size.width)
      height = Math.round(size.height)
      x = Math.round(Math.min(payload.box.x, payload.box.x + payload.box.width))
      y = Math.round(Math.min(payload.box.y, payload.box.y + payload.box.height))
    }
    const node = createSectionNode(x, y, zIndex, { width, height })
    const absorb = sectionsToAbsorb(nodes.value, node)
    bs.addSection(props.boardId, node, absorb)
    bs.selection = [node.localId]
    tool.value = 'select'
    closeSectionFlyout()
    return
  }
  if (payload.kind === 'table') {
    // PRD F-52: the dragged box is the table's bounding box, at least 240×120; a click
    // creates nothing (the interaction only reports a drag).
    const box = payload.box
    if (!box) return
    const width = Math.max(TABLE_MIN_WIDTH, Math.round(Math.abs(box.width)))
    const height = Math.max(TABLE_MIN_HEIGHT, Math.round(Math.abs(box.height)))
    const node = createTableNode(box.x, box.y, width, height, zIndex)
    bs.addNode(props.boardId, node)
    bs.selection = [node.localId]
    tool.value = 'select'
    tableSelection.value = null
    tableToolbarOpen.value = true
    closeShapePanel()
    closeConnectorFlyout()
    closeStickyFlyout()
    return
  }
  if (payload.kind === 'text') {
    const node = createTextNode(payload.x, payload.y, zIndex)
    // A text box is a draft until it has text: an empty one that loses focus is dropped
    // without ever reaching the server (PRD F-45).
    bs.addDraftNode(props.boardId, node)
    bs.selection = [node.localId]
    onEditText(node.localId)
    tool.value = 'select'
    return
  }
  if (payload.kind === 'sticky') {
    const node = createStickyNode(0, 0, zIndex)
    node.style = { ...node.style, fill: pendingStickyColor.value }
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
  const kind = payload.kind as BoardShapeKind
  const node = createShapeNode(kind, 0, 0, zIndex)
  // F-32: a drag creates the shape in the dragged box; a click (≤3px) creates the default
  // 120×80 shape centred on the click point (the straight line 200×0 horizontal, A-1).
  const box = shapeCreateBox(kind, { x: payload.x, y: payload.y }, payload.box ?? null)
  node.x = box.x
  node.y = box.y
  node.width = box.width
  node.height = box.height
  if (kind === 'line' && payload.box) {
    node.data = { ...node.data, ends: [{ x: 0, y: 0 }, { x: box.width, y: box.height }] }
  }
  bs.addNode(props.boardId, node)
  bs.selection = [node.localId]
  tool.value = 'select'
  closeShapePanel()
}

/** A connection line drawn on the canvas; an end can already be attached to an object. */
function onCreateConnector(payload: {
  from: Point
  fromLocalId: string | null
  to: Point
  toLocalId: string | null
  fromPort?: ConnectorPort | null
  toPort?: ConnectorPort | null
  lineShape?: ConnectorRoute
}) {
  if (!canEditMode.value) return
  // The ends the canvas drew go on the line's own insert (AC-29): `addNode` sends the line
  // with no ends, and the two `attachConnector` calls that followed were steps of their own
  // that only named the objects when they were already on the server.
  const lineShape = payload.lineShape ?? connectorRouteForTool(tool.value)
  const line = withDrawnEnds(createConnectorNode(payload.from, payload.to, nextZIndex(), { lineShape }), payload, nodes.value)
  bs.insertLine(props.boardId, line, {
    from: payload.fromLocalId,
    to: payload.toLocalId,
    fromPort: payload.fromPort ?? null,
    toPort: payload.toPort ?? null,
  })
  const node = bs.nodeById(props.boardId, line.localId) ?? line
  // F-32: drawing a connection line returns the tool to select (the line stays selected);
  // a release on empty canvas still opens the insert-shape panel (F-39).
  const post = connectorCreatedState(node.localId, payload.toLocalId)
  bs.selection = post.selection
  setTool(post.tool)
  // PRD F-39: a connector released on empty canvas pops the insert-shape panel at the drop
  // point. The connector already exists as a free-ended line; Esc / an outside click keeps it.
  if (post.openInsertShape) {
    openInsertShape({ mode: 'connector-end', connectorId: node.localId, end: 'to', at: payload.to })
  } else {
    closeInsertShape()
  }
}

function onAttachConnector(payload: {
  connectorId: string
  end: 'from' | 'to'
  targetId: string | null
  point?: Point | null
  port?: ConnectorPort | null
}) {
  if (!canEditMode.value) return
  bs.attachConnector(props.boardId, payload.connectorId, payload.end, payload.targetId, payload.point, payload.port ?? null)
}

/** PRD F-40: quick create dot clicked — new same-style object + polyline connector, one step. */
function onQuickCreate(payload: { localId: string; direction: QuickCreateDirection }) {
  if (!canEditMode.value) return
  const original = bs.nodeById(props.boardId, payload.localId)
  const boardDoc = doc.value
  if (!original || !boardDoc) return
  const plan = planQuickCreate({
    original: toRaw(original) as BoardNode,
    direction: payload.direction,
    zIndex: nextZIndex(),
    originalRow: bs.rowOf(boardDoc, original.localId),
    nodes: nodes.value,
  })
  if (!plan) return
  bs.endGesture(props.boardId)
  bs.enqueueOps(props.boardId, plan.ops)
  bs.selection = [plan.node.localId]
}

/** The screen position of the insert-shape panel, kept inside the viewport. */
function shapeInsertStyleFor(at: Point): Record<string, string> {
  const element = document.querySelector<HTMLElement>(`.board-editor[data-board-id="${props.boardId}"] .board-editor-canvas`)
  const rect = element?.getBoundingClientRect() ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
  const x = rect.left + at.x * scale.value + pan.value.x
  const y = rect.top + at.y * scale.value + pan.value.y
  const width = 202
  const height = 202
  const left = Math.max(8, Math.min(x - width / 2, window.innerWidth - width - 8))
  const top = Math.max(8, Math.min(y - height / 2, window.innerHeight - height - 8))
  return { position: 'fixed', left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, zIndex: '960' }
}

function openInsertShape(target: { mode: 'connector-end' | 'split'; connectorId: string; end: 'from' | 'to'; at: Point }) {
  if (!canEditMode.value) return
  closeShapePanel()
  closeConnectorFlyout()
  closeText()
  shapeInsert.value = { ...target, style: shapeInsertStyleFor(target.at) }
}

function closeInsertShape() {
  shapeInsert.value = null
}

/** PRD F-39: a shape chosen in the insert panel — attach the free end or split the line. */
function chooseInsertShape(shapeId: ShapeId) {
  const target = shapeInsert.value
  if (!canEditMode.value || !target) return
  shapeInsert.value = null
  const connector = bs.nodeById(props.boardId, target.connectorId)
  if (!connector || connector.type !== 'connector') return
  const raw = toRaw(connector) as BoardNode
  if (target.mode === 'connector-end') {
    const plan = planInsertShapeAtEnd({
      connector: raw,
      shapeId,
      at: target.at,
      zIndex: nextZIndex(),
      end: target.end,
    })
    if (!plan) return
    bs.endGesture(props.boardId)
    bs.enqueueOps(props.boardId, plan.ops)
    bs.selection = [plan.shape.localId]
  } else {
    const plan = planSplitConnector({
      connector: raw,
      shapeId,
      at: target.at,
      zIndex: nextZIndex(),
    })
    if (!plan) return
    bs.endGesture(props.boardId)
    bs.enqueueOps(props.boardId, plan.ops)
    bs.selection = [plan.shape.localId]
  }
  focusCanvas()
}

/** PRD F-39: double-click a connector (not its label) opens the insert-shape panel. */
function onInsertShape(payload: { connectorId: string; at: Point }) {
  openInsertShape({ mode: 'split', connectorId: payload.connectorId, end: 'to', at: payload.at })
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
  if (!canEditMode.value) return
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
  if (!canEditMode.value) return
  if (bs.isDraftNode(props.boardId, payload.localId)) {
    if (payload.text.trim()) bs.commitDraftNode(props.boardId, payload.localId, payload.text)
    else bs.setDraftText(props.boardId, payload.localId, payload.text)
    return
  }
  bs.setNodeText(props.boardId, payload.localId, payload.text)
}

function onResizeText(payload: { localId: string; height: number }) {
  if (!canEditMode.value) return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || Math.abs(node.height - payload.height) < 0.5) return
  // A draft text box has no row yet: its height stays on the canvas and travels with the
  // insert when the first character is typed (PRD F-45).
  if (bs.isDraftNode(props.boardId, payload.localId)) {
    bs.setDraftHeight(props.boardId, payload.localId, payload.height)
    return
  }
  bs.patchNode(props.boardId, payload.localId, { height: payload.height })
}

function onEditText(localId: string) {
  if (!canEditMode.value) return
  closeTableEdit()
  editingTextId.value = localId
  bs.editingTextId = localId
  // The selection toolbar stays visible while the text is edited (PRD F-25).
  objectToolbarOpen.value = true
}

function onCloseText() {
  closeText()
}
// ---------------------------------------------------------------------------------------
// Table objects (PRD F-52..F-57)
// ---------------------------------------------------------------------------------------
const tableToolbarNode = computed<BoardNode | null>(() => {
  if (selection.value.length !== 1) return null
  const node = bs.nodeById(props.boardId, selection.value[0]) ?? null
  return node && node.type === 'table' ? node : null
})

/** The live table selection, clamped to the current grid and the selected table. */
const activeTableSelection = computed<TableSelection | null>(() => {
  const sel = tableSelection.value
  const node = tableToolbarNode.value
  if (!sel || !node || sel.localId !== node.localId) return null
  const layout = tableLayout(node)
  if (!layout.rows || !layout.cols) return null
  const clampR = (value: number) => Math.max(0, Math.min(layout.rows - 1, value))
  const clampC = (value: number) => Math.max(0, Math.min(layout.cols - 1, value))
  let r1 = clampR(Math.min(sel.r1, sel.r2))
  let r2 = clampR(Math.max(sel.r1, sel.r2))
  let c1 = clampC(Math.min(sel.c1, sel.c2))
  let c2 = clampC(Math.max(sel.c1, sel.c2))
  if (sel.kind === 'row') { c1 = 0; c2 = layout.cols - 1 }
  if (sel.kind === 'col') { r1 = 0; r2 = layout.rows - 1 }
  return { localId: sel.localId, kind: sel.kind, r1, c1, r2, c2 }
})

const tableSelectionAnchor = computed<ToolbarAnchor | null>(() => {
  const node = tableToolbarNode.value
  const sel = activeTableSelection.value
  if (!node || !sel) return null
  const local = tableSelectionLocalRect(node, sel)
  const corners = [
    tableLocalToWorld(node, { x: local.x, y: local.y }),
    tableLocalToWorld(node, { x: local.x + local.width, y: local.y }),
    tableLocalToWorld(node, { x: local.x, y: local.y + local.height }),
    tableLocalToWorld(node, { x: local.x + local.width, y: local.y + local.height }),
  ]
  const xs = corners.map((point) => point.x)
  const ys = corners.map((point) => point.y)
  const anchor = anchorOfBox({
    x: Math.min(...xs), y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
  })
  // Leave room for the rotation handle and the column dots above the table.
  return { ...anchor, top: anchor.top - 34 }
})

const tableToolbarAnchor = computed<ToolbarAnchor | null>(() => {
  const node = tableToolbarNode.value
  if (!node) return null
  const anchor = anchorOfBox(nodeBounds(node))
  // The table toolbar floats above the rotation handle and the column selection dots.
  return { ...anchor, top: anchor.top - 34 }
})

function onTableToolbarMore(rect: { left: number; top: number; right: number; bottom: number }): void {
  openToolbarMore(rect, tableToolbarNode.value?.localId ?? null)
}

function tableLocked(node: BoardNode | undefined | null): boolean {
  return !!node?.data?.locked
}

function closeTableEdit(): void {
  if (!tableEdit.value) return
  tableEdit.value = null
  bs.endGesture(props.boardId)
}

function onTableLimit(): void {
  toast(TABLE_LIMIT_MESSAGE, 'error')
}

/** A click (no drag) on a cell of the selected table: select the cell, or extend with Shift. */
function onTableSelectCell(payload: { localId: string; r: number; c: number; shift: boolean }): void {
  if (!canEditMode.value || tool.value !== 'select') return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || node.type !== 'table' || tableLocked(node)) return
  const data = tableDataOf(node)
  const merge = tableMergeAt(data, payload.r, payload.c)
  const cellRange: TableRange = merge
    ? { r1: merge.r, c1: merge.c, r2: merge.r + merge.rowSpan - 1, c2: merge.c + merge.colSpan - 1 }
    : { r1: payload.r, c1: payload.c, r2: payload.r, c2: payload.c }
  let range: TableRange = cellRange
  const previous = tableSelection.value
  if (payload.shift && previous && previous.localId === node.localId && previous.kind === 'cell') {
    range = expandRangeToMerges(data, {
      r1: Math.min(previous.r1, cellRange.r1), c1: Math.min(previous.c1, cellRange.c1),
      r2: Math.max(previous.r2, cellRange.r2), c2: Math.max(previous.c2, cellRange.c2),
    })
  }
  if (tableEdit.value) closeTableEdit()
  if (selection.value.length !== 1 || selection.value[0] !== node.localId) bs.selection = [node.localId]
  tableSelection.value = { localId: node.localId, kind: 'cell', ...range }
  tableSelectionToolbarOpen.value = true
  tableBandAnchor = null
}

/** A press / drag on a row or column selection dot. */
function onTableSelectBand(payload: { localId: string; axis: 'row' | 'col'; index: number; shift: boolean; phase: 'start' | 'move' }): void {
  if (!canEditMode.value || tool.value !== 'select') return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || node.type !== 'table' || tableLocked(node)) return
  const data = tableDataOf(node)
  const previous = activeTableSelection.value
  const kind = payload.axis === 'row' ? 'row' : 'col'
  if (payload.phase === 'start') {
    const extend = payload.shift && previous && previous.localId === node.localId && previous.kind === kind
    const previousAnchor = previous
      ? (payload.axis === 'row' ? previous.r1 : previous.c1)
      : null
    tableBandAnchor = extend && previousAnchor != null
      ? (tableBandAnchor ?? previousAnchor)
      : payload.index
  }
  const anchor = tableBandAnchor ?? payload.index
  const range = bandRange(data, payload.axis, anchor, payload.index)
  if (selection.value.length !== 1 || selection.value[0] !== node.localId) bs.selection = [node.localId]
  tableSelection.value = { localId: node.localId, kind, ...range }
  if (payload.phase === 'start') {
    if (tableEdit.value) closeTableEdit()
    tableSelectionToolbarOpen.value = true
  }
}

/** Double click on a cell: edit it in the DOM overlay. */
function onTableEditCell(payload: { localId: string; r: number; c: number }): void {
  if (!canEditMode.value) return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || node.type !== 'table' || tableLocked(node)) return
  const data = tableDataOf(node)
  const merge = tableMergeAt(data, payload.r, payload.c)
  const r = merge ? merge.r : payload.r
  const c = merge ? merge.c : payload.c
  if (tableEdit.value && tableEdit.value.localId === payload.localId
    && tableEdit.value.r === r && tableEdit.value.c === c) return
  closeText()
  closeTableEdit()
  bs.selection = [node.localId]
  tableSelection.value = {
    localId: node.localId, kind: 'cell',
    r1: r, c1: c, r2: r + (merge ? merge.rowSpan - 1 : 0), c2: c + (merge ? merge.colSpan - 1 : 0),
  }
  bs.endGesture(props.boardId)
  bs.beginGesture(props.boardId)
  tableEdit.value = { localId: node.localId, r, c }
}

/** Typing in a table cell: store the text and grow the row when the wrapped text needs it. */
function onTableCellChange(payload: { localId: string; r: number; c: number; text: string }): void {
  if (!canEditMode.value) return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || node.type !== 'table' || tableLocked(node)) return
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
  bs.setNodeData(props.boardId, node.localId, tableDataPatch(finalData), true)
  if (fitted && Math.abs(fitted.height - node.height) > 0.5) {
    bs.patchNode(props.boardId, node.localId, { height: fitted.height }, true)
  }
}

/** One table data change as a single undo step (the table's geometry may change too). */
function applyTableData(node: BoardNode, next: TableGeometryResult, priorData: Record<string, unknown>): void {
  const ops: LocalOp[] = []
  const geometryChanged = Math.abs(next.width - node.width) > 0.001 || Math.abs(next.height - node.height) > 0.001
  if (geometryChanged) {
    ops.push(transformOp(node.localId, { width: next.width, height: next.height }, { width: node.width, height: node.height }))
  }
  ops.push(updateDataOp(node.localId, tableDataPatch(next.data), priorData))
  bs.enqueueOps(props.boardId, ops)
}

/** Grows the rows of every visible cell in a range whose wrapped text needs more height. */
function fitTableCellsInRange(
  node: BoardNode,
  data: ReturnType<typeof tableDataOf>,
  range: TableRange,
): { data: ReturnType<typeof tableDataOf>; height: number } {
  let finalData = data
  let finalHeight = node.height
  const expanded = expandRangeToMerges(data, range)
  for (let r = expanded.r1; r <= expanded.r2; r += 1) {
    for (let c = expanded.c1; c <= expanded.c2; c += 1) {
      const merge = tableMergeAt(finalData, r, c)
      if (merge && (merge.r !== r || merge.c !== c)) continue
      const fit = fitTableRowHeight({
        width: node.width, height: finalHeight, style: node.style as Record<string, unknown>,
        data: tableDataPatch(finalData),
      }, r, c)
      if (fit) { finalData = fit.data; finalHeight = fit.height }
    }
  }
  return { data: finalData, height: finalHeight }
}

/** Writes cell style keys on the selected cells / rows / columns (fill, text colour, size). */
function applyTableSelectionStyle(patch: Record<string, unknown>): void {
  if (!canEditMode.value) return
  const node = tableToolbarNode.value
  const sel = activeTableSelection.value
  if (!node || !sel || tableLocked(node)) return
  const data = tableDataOf(node)
  const range = selectionRangeOf(data, sel)
  const next = applyTableRangeStyle(data, range, patch)
  // A font size / weight change reflows the text; grow the touched rows so nothing clips.
  const reflows = ['fontSize', 'bold', 'italic'].some((key) => Object.prototype.hasOwnProperty.call(patch, key))
  const fitted = reflows ? fitTableCellsInRange(node, next, range) : { data: next, height: node.height }
  const priorData = JSON.parse(JSON.stringify(node.data ?? {})) as Record<string, unknown>
  applyTableData(node, { data: fitted.data, width: node.width, height: fitted.height }, priorData)
}

function onTableBandAction(action: string): void {
  if (!canEditMode.value) return
  const node = tableToolbarNode.value
  const sel = activeTableSelection.value
  if (!node || !sel || tableLocked(node)) return
  const data = tableDataOf(node)
  const range = selectionRangeOf(data, sel)
  const priorData = JSON.parse(JSON.stringify(node.data ?? {})) as Record<string, unknown>
  if (action === 'merge') {
    if (!canMergeRange(data, range)) return
    // The joined text may need more lines than the merged rows hold: grow the rows in the
    // same undo step (transform + updateData, baseHeight scaled with the height).
    const result = mergeTableRangeAndFit({
      width: node.width, height: node.height, style: node.style as Record<string, unknown>,
      data: tableDataPatch(data),
    }, range)
    if (!result) return
    applyTableData(node, result, priorData)
    tableSelection.value = { localId: node.localId, kind: 'cell', ...result.range }
    return
  }
  if (action === 'split') {
    if (!canSplitRange(data, range)) return
    const targets = mergesInRange(data, range)
    const next = splitTableRange(data, range)
    if (!next) return
    // The merged text stays in the top-left cell; grow its row when the restored single
    // cell no longer fits the wrapped text so nothing is clipped (PRD F-55/F-53).
    let finalData = next
    let finalHeight = node.height
    for (const merge of targets) {
      const fit = fitTableRowHeight({
        width: node.width, height: finalHeight, style: node.style as Record<string, unknown>,
        data: tableDataPatch(finalData),
      }, merge.r, merge.c)
      if (fit) { finalData = fit.data; finalHeight = fit.height }
    }
    applyTableData(node, { data: finalData, width: node.width, height: finalHeight }, priorData)
    tableSelection.value = {
      localId: node.localId, kind: 'cell',
      r1: range.r1, c1: range.c1, r2: range.r1, c2: range.c1,
    }
    return
  }
  let result: TableGeometryResult | null = null
  if (action === 'insert-row-above') result = insertTableRows(data, sel.r1, 1, node.width, node.height)
  else if (action === 'insert-row-below') result = insertTableRows(data, sel.r2 + 1, 1, node.width, node.height)
  else if (action === 'insert-col-left') result = insertTableCols(data, sel.c1, 1, node.width, node.height)
  else if (action === 'insert-col-right') result = insertTableCols(data, sel.c2 + 1, 1, node.width, node.height)
  else if (action === 'delete-row') result = deleteTableRow(data, sel.kind === 'row' ? sel.r1 : sel.r1, node.width, node.height)
  else if (action === 'delete-col') result = deleteTableCol(data, sel.kind === 'col' ? sel.c1 : sel.c1, node.width, node.height)
  if (!result) return
  applyTableData(node, result, priorData)
  // Keep a valid band / cell selection on the grid after the structure changed.
  const nextData = result.data
  const layout = tableLayout({ width: result.width, height: result.height, data: tableDataPatch(nextData) })
  const clampR = (value: number) => Math.max(0, Math.min(layout.rows - 1, value))
  const clampC = (value: number) => Math.max(0, Math.min(layout.cols - 1, value))
  if (sel.kind === 'row') {
    let r1 = sel.r1
    let r2 = sel.r2
    if (action === 'insert-row-above') { r1 += 1; r2 += 1 }
    else if (action === 'insert-row-below') { /* same rows */ }
    else if (action === 'delete-row') { r2 = Math.max(r1, r2 - 1) }
    const a = clampR(Math.min(r1, r2))
    const b = clampR(Math.max(r1, r2))
    tableSelection.value = { localId: node.localId, kind: 'row', r1: a, r2: b, c1: 0, c2: layout.cols - 1 }
  } else if (sel.kind === 'col') {
    let c1 = sel.c1
    let c2 = sel.c2
    if (action === 'insert-col-left') { c1 += 1; c2 += 1 }
    else if (action === 'delete-col') { c2 = Math.max(c1, c2 - 1) }
    const a = clampC(Math.min(c1, c2))
    const b = clampC(Math.max(c1, c2))
    tableSelection.value = { localId: node.localId, kind: 'col', r1: 0, r2: layout.rows - 1, c1: a, c2: b }
  } else {
    const next = expandRangeToMerges(nextData, {
      r1: clampR(Math.min(sel.r1, sel.r2)), c1: clampC(Math.min(sel.c1, sel.c2)),
      r2: clampR(Math.max(sel.r1, sel.r2)), c2: clampC(Math.max(sel.c1, sel.c2)),
    })
    tableSelection.value = { localId: node.localId, kind: 'cell', ...next }
  }
}

function onTableStylePatch(patch: Record<string, unknown>): void {
  const node = tableToolbarNode.value
  if (!node || tableLocked(node)) return
  applyStylePatch(patch, [node])
}


// ---------------------------------------------------------------------------------------
// Connector toolbar, direction swap and label editing (PRD F-26/F-35/F-37)
// ---------------------------------------------------------------------------------------
const CONNECTOR_ICONS: Record<string, string> = {
  line: 'M4 19L20 5',
  connectorPolyline: 'M4 19L9 11l4 4 5-8M18.4 11.2L18 6l-4.4 2.8',
  connectorCurve: 'M4 19C8 8 12 16 18 6M17.9 11.3L18 6l-4.5 2.3',
  connector: 'M4 19L18 6M16.6 11.1L18 6l-5.2 1',
}
const connectorButtonIcon = computed(() => CONNECTOR_ICONS[String(tool.value)] ?? CONNECTOR_ICONS.connector)

const selectedConnector = computed<BoardNode | null>(() => {
  if (selection.value.length !== 1) return null
  const node = bs.nodeById(props.boardId, selection.value[0]) ?? null
  return node && node.type === 'connector' ? node : null
})
watch(selection, () => { if (!editingLabelId.value) connectorToolbarOpen.value = true })
watch(() => selectedConnector.value?.localId ?? '', () => { connectorToolbarOpen.value = true })

const connectorAnchor = computed<ToolbarAnchor | null>(() => {
  const node = selectedConnector.value
  if (!node) return null
  const box = connectorPathBox(connectorPath(node, connectorRoutingObstacles.value))
  const element = document.querySelector<HTMLElement>(`.board-editor[data-board-id="${props.boardId}"] .board-editor-canvas`)
  const rect = element?.getBoundingClientRect() ?? { left: 0, top: 0 }
  const left = rect.left + box.x * scale.value + pan.value.x
  const top = rect.top + box.y * scale.value + pan.value.y
  return { left, top, right: left + box.width * scale.value, bottom: top + box.height * scale.value }
})

function onConnectorStyle(patch: Record<string, unknown>) {
  const node = selectedConnector.value
  if (!canEditMode.value || !node) return
  bs.setNodeStyle(props.boardId, node.localId, patch)
}

function swapConnectorDirection() {
  const node = selectedConnector.value
  if (!canEditMode.value || !node) return
  const data = (node.data ?? {}) as Record<string, unknown>
  const caps = connectorCaps(node)
  const nextStart = caps.end
  const nextEnd = caps.start
  const arrow = nextStart !== 'none' && nextEnd !== 'none' ? 'both' : nextEnd !== 'none' ? 'end' : nextStart !== 'none' ? 'both' : 'none'
  const dataPatch: Record<string, unknown> = {
    from: data.to ?? { x: node.x, y: node.y },
    to: data.from ?? { x: node.x + node.width, y: node.y + node.height },
    fromNodeId: data.toNodeId ?? null,
    toNodeId: data.fromNodeId ?? null,
    fromAnchor: data.toAnchor ?? null,
    toAnchor: data.fromAnchor ?? null,
    fromPort: data.toPort ?? null,
    toPort: data.fromPort ?? null,
    fromPortDir: data.toPortDir ?? null,
    toPortDir: data.fromPortDir ?? null,
  }
  bs.enqueueOps(props.boardId, [
    updateDataOp(node.localId, dataPatch, data),
    updateStyleOp(node.localId, { startCap: nextStart, endCap: nextEnd, arrow }, node.style as Record<string, unknown>),
  ])
}

function onConnectorAction(action: string) {
  if (!canEditMode.value) return
  if (action === 'copy') copySelection()
  else if (action === 'copy-image') copySelectionImage()
  else if (action === 'paste') pasteClipboard(false)
  else if (action === 'duplicate') pasteClipboard(true)
  else if (action === 'copy-style') copySelectionStyle()
  else if (action === 'paste-style') pasteSelectionStyle()
  else if (action === 'rotate-cw') rotateSelection(90)
  else if (action === 'rotate-ccw') rotateSelection(-90)
  else if (action === 'rotate-180') rotateSelection(180)
  else if (action === 'lock') toggleLock()
  else if (action === 'delete') removeSelection()
  else if (action === 'layer-up') moveLayer('up')
  else if (action === 'layer-down') moveLayer('down')
  else if (action === 'layer-top') moveLayer('top')
  else if (action === 'layer-bottom') moveLayer('bottom')
}

function openLabelEdit(localId: string) {
  if (!canEditMode.value) return
  const node = bs.nodeById(props.boardId, localId)
  if (!node || node.type !== 'connector') return
  closeText()
  closeTableEdit()
  editingLabelId.value = localId
  bs.selection = [localId]
  connectorToolbarOpen.value = false
}
function closeLabelEdit() {
  const localId = editingLabelId.value
  editingLabelId.value = null
  if (!localId) return
  const node = bs.nodeById(props.boardId, localId)
  if (!node) return
  const label = connectorLabelText(node)
  if (!label.trim() && node.data && Object.prototype.hasOwnProperty.call(node.data, 'label')) {
    bs.enqueueOp(props.boardId, updateDataOp(localId, {}, node.data, { remove: ['label'] }))
  }
  connectorToolbarOpen.value = true
}
function onLabelChange(payload: { localId: string; text: string }) {
  if (!canEditMode.value) return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || node.type !== 'connector') return
  if (connectorLabelText(node) === payload.text) return
  bs.enqueueOp(props.boardId, updateDataOp(payload.localId, { label: payload.text }, node.data))
}

function removeSelection() {
  if (!canEditMode.value || !bs.selection.length) return
  closeText()
  closeTableEdit()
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
  // Delete on a section removes the section and its whole subtree (PRD F-10); other objects
  // keep the existing path. Both are one undo step.
  const sections = removable.filter((localId) => bs.nodeById(props.boardId, localId)?.type === 'section')
  const others = removable.filter((localId) => !sections.includes(localId))
  for (const localId of sections) bs.removeSection(props.boardId, localId, 'delete')
  if (others.length) bs.removeNodes(props.boardId, others)
  bs.selection = [...store.selection].filter((localId) => !removable.includes(localId))
  // If the group a locked object sits in was dissolved from another view, the locked object
  // is back at the top level: it is never selected (PRD F-25, AC-32).
  bs.selection = bs.selection.filter((localId) => !bs.nodeById(props.boardId, localId)?.data?.locked)
}

// ---------------------------------------------------------------------------------------
// Style, lock, copy / paste and export (B part of iteration 2: F-21, F-22, F-25, F-17, F-24)
// ---------------------------------------------------------------------------------------

const selectedObjects = computed(() => nodes.value.filter((node) => selection.value.includes(node.localId)))

/**
 * One style patch on a set of objects (PRD F-23..F-28, F-42): only keys the object type
 * accepts are written, the previous values go into the op so one undo restores them, and a
 * text box grows / shrinks with its new font size (PRD F-25). A draft text box (PRD F-45)
 * keeps its style on the canvas only until it is committed.
 */
interface NodeStyleChange {
  node: BoardNode
  style: Record<string, unknown>
  height?: number
}

/**
 * The value a style key had before a change, when the object never wrote it: undo restores
 * this explicit default so a key added by a toolbar (italic, strokeStyle, textBackground,
 * a chosen font size on a note…) is undone on the server too and not only on the canvas.
 * `null` stands for "not set" (a note's automatic font size, no colour).
 */
function priorStyleValue(node: BoardNode, key: string): unknown {
  const value = (node.style as Record<string, unknown>)[key]
  if (value !== undefined) return value
  if (key === 'opacity' || key === 'textColorOpacity') return 1
  if (key === 'strokeWidth') return 2
  if (key === 'strokeStyle') return 'solid'
  if (key === 'textAlign') return node.type === 'text' ? 'left' : 'center'
  if (key === 'bold' || key === 'italic' || key === 'underline' || key === 'strikethrough') return false
  return null
}

function applyNodeStyleChanges(changes: NodeStyleChange[]): void {
  if (!canEditMode.value) return
  const ops: LocalOp[] = []
  for (const change of changes) {
    const { node, style } = change
    if (node.data?.locked) continue
    const allowed = BOARD_STYLE_KEYS[node.type] ?? []
    const own = Object.fromEntries(Object.entries(style).filter(([key]) => allowed.includes(key)))
    if (!Object.keys(own).length && change.height == null) continue
    if (bs.isDraftNode(props.boardId, node.localId)) {
      if (Object.keys(own).length) bs.setNodeStyle(props.boardId, node.localId, own)
      continue
    }
    if (Object.keys(own).length) {
      const prior: Record<string, unknown> = {}
      for (const key of Object.keys(own)) prior[key] = priorStyleValue(node, key)
      ops.push(updateStyleOp(node.localId, own, prior))
    }
    if (change.height != null && Math.abs(change.height - node.height) > 0.5) {
      ops.push(transformOp(node.localId, { height: change.height }, { height: node.height }))
    }
  }
  if (ops.length) bs.enqueueOps(props.boardId, ops)
}

/** Applies one style patch to the selected objects (or the given targets). */
function applyStylePatch(patch: Record<string, unknown>, targets?: BoardNode[]): void {
  if (!canEditMode.value) return
  const list = (targets ?? selectedObjects.value).filter((node) => !node.data?.locked)
  if (!list.length) return
  const changes: NodeStyleChange[] = []
  for (const node of list) {
    const allowed = BOARD_STYLE_KEYS[node.type] ?? []
    const own = Object.fromEntries(Object.entries(patch).filter(([key]) => allowed.includes(key)))
    if (!Object.keys(own).length) continue
    let height: number | undefined
    if (own.fontSize != null && node.type === 'text' && node.text.trim()) {
      const size = Number(own.fontSize)
      const bold = own.bold != null ? !!own.bold : !!node.style.bold
      if (Number.isFinite(size) && size > 0) height = textBoxHeightFor(node.text, size, node.width, bold)
    }
    changes.push({ node, style: own, height })
  }
  applyNodeStyleChanges(changes)
}

/** 「更改图形」 (PRD F-23): replaces the subtype and keeps every other property. */
function changeShapeSubtype(shapeId: ShapeId): void {
  if (!canEditMode.value) return
  const node = objectToolbarNode.value
  if (!node || node.type !== 'shape' || isFreehandShape(node) || node.subtype === shapeId) return
  bs.enqueueOp(props.boardId, updateSubtypeOp(node.localId, shapeId, node.subtype))
}

/** The single shape / text box / note that shows the object floating toolbar (F-23/F-25/F-27). */
const objectToolbarNode = computed<BoardNode | null>(() => {
  if (selection.value.length !== 1) return null
  const node = bs.nodeById(props.boardId, selection.value[0]) ?? null
  if (!node) return null
  return node.type === 'shape' || node.type === 'text' || node.type === 'sticky' ? node : null
})

/** The single selected section that shows the section toolbar (PRD F-5/F-6/F-10). */
const sectionToolbarNode = computed<BoardNode | null>(() => {
  if (selection.value.length !== 1) return null
  const node = bs.nodeById(props.boardId, selection.value[0]) ?? null
  return node && node.type === 'section' ? node : null
})
const sectionToolbarAnchor = computed<ToolbarAnchor | null>(() => {
  const node = sectionToolbarNode.value
  if (!node) return null
  return anchorOfBox(nodeBounds(node))
})
function onEditSectionTitle(localId: string) {
  if (!canEditMode.value) return
  const node = bs.nodeById(props.boardId, localId)
  if (!node || node.type !== 'section') return
  editingSectionTitleId.value = localId
  bs.selection = [localId]
}
function onSectionRename() {
  const node = sectionToolbarNode.value
  if (!node || !canEditMode.value) return
  editingSectionTitleId.value = node.localId
  bs.selection = [node.localId]
}
function onSectionUpdateData(patch: Record<string, unknown>, delayed = false) {
  const node = sectionToolbarNode.value
  if (!node || !canEditMode.value || node.data?.locked) return
  bs.setNodeData(props.boardId, node.localId, patch, delayed)
}
function onSectionBeginEdit() {
  if (!canEditMode.value) return
  sectionStyleGesture = true
  bs.beginGesture(props.boardId)
}
function onSectionEndEdit() {
  if (!sectionStyleGesture) return
  sectionStyleGesture = false
  bs.endGesture(props.boardId)
}
function closeSectionTitleEdit() {
  const id = editingSectionTitleId.value
  editingSectionTitleId.value = null
  if (!id) return
  focusCanvas()
}
function onSectionTitleCommit(payload: { localId: string; text: string }) {
  if (!canEditMode.value) return
  const node = bs.nodeById(props.boardId, payload.localId)
  if (!node || node.type !== 'section') return
  const next = clampSectionTitle(payload.text)
  const current = typeof node.data?.title === 'string' ? node.data.title : ''
  if (next === current) return
  bs.setNodeData(props.boardId, payload.localId, { title: next })
}

/** The objects of a multi-selection that shows the multi floating toolbar (PRD F-28). */
const multiToolbarNodes = computed<BoardNode[]>(() => (selection.value.length >= 2 ? selectedObjects.value : []))

const objectToolbarOpen = ref(true)
const multiToolbarOpen = ref(true)
watch(() => selection.value.join(','), () => {
  objectToolbarOpen.value = true
  multiToolbarOpen.value = true
  tableToolbarOpen.value = true
  tableSelectionToolbarOpen.value = true
  sectionToolbarOpen.value = true
})

/** The screen box of the selection, for the floating toolbar anchored above it. */
function canvasScreenRect(): { left: number; top: number } {
  const element = document.querySelector<HTMLElement>(`.board-editor[data-board-id="${props.boardId}"] .board-editor-canvas`)
  const rect = element?.getBoundingClientRect() ?? { left: 0, top: 0 }
  return { left: rect.left, top: rect.top }
}

function anchorOfBox(box: { x: number; y: number; width: number; height: number }): ToolbarAnchor {
  const origin = canvasScreenRect()
  const left = origin.left + box.x * scale.value + pan.value.x
  const top = origin.top + box.y * scale.value + pan.value.y
  return { left, top, right: left + box.width * scale.value, bottom: top + box.height * scale.value }
}

const objectToolbarAnchor = computed<ToolbarAnchor | null>(() => {
  const node = objectToolbarNode.value
  if (!node) return null
  return anchorOfBox(nodeBounds(node))
})

/**
 * The object toolbar clears the quick create dots while they are shown: a dot sits 14.5 CSS px
 * outside the frame and its hover button grows to 12 CSS px, so the default 8 px gap would
 * cover the top / bottom dot and steal its clicks. The same gap is used when the toolbar
 * flips below the frame.
 */
const objectToolbarGap = computed(() => {
  const node = objectToolbarNode.value
  if (!node || !quickCreateVisible.value || tool.value !== 'select' || !canEditMode.value) return undefined
  if (editingTextId.value || editingLabelId.value || tableEdit.value) return undefined
  return canQuickCreate(node) ? QUICK_CREATE_TOOLBAR_GAP : undefined
})

const multiToolbarAnchor = computed<ToolbarAnchor | null>(() => {
  const list = multiToolbarNodes.value
  if (!list.length) return null
  return anchorOfBox(unionBox(list.map((node) => nodeBounds(node))))
})

/** The `···` menu of a floating toolbar is the same menu model as the right-click menu. */
function openToolbarMore(rect: { left: number; top: number; right: number; bottom: number }, localId: string | null, kind?: ContextMenuKind): void {
  contextMenu.value = {
    x: rect.left,
    y: rect.bottom + 6,
    world: { x: 0, y: 0 },
    localId,
    kind,
  }
}

function onObjectToolbarMore(rect: { left: number; top: number; right: number; bottom: number }): void {
  openToolbarMore(rect, objectToolbarNode.value?.localId ?? null)
}

function onMultiToolbarMore(rect: { left: number; top: number; right: number; bottom: number }): void {
  openToolbarMore(rect, null, 'multi')
}

// ---------------------------------------------------------------------------------------
// Multi-selection filter & batch format (PRD F-48 / F-49)
// ---------------------------------------------------------------------------------------
function onMultiFilter(key: string): void {
  if (!canEditMode.value) return
  const ids = filterSelectionIds(selectedObjects.value, key)
  if (ids.length) bs.selection = ids
}

function onMultiAlign(action: string): void {
  if (action === 'align-left') alignSelection('left')
  else if (action === 'align-center') alignSelection('center')
  else if (action === 'align-right') alignSelection('right')
  else if (action === 'align-top') alignSelection('top')
  else if (action === 'align-middle') alignSelection('middle')
  else if (action === 'align-bottom') alignSelection('bottom')
  else if (action === 'distribute-h') distributeSelection('h')
  else if (action === 'distribute-v') distributeSelection('v')
}

function onMultiBatchFormat(): void {
  if (!canEditMode.value || selection.value.length < 2) return
  batchFormat.value = true
}

function exitBatchFormat(): void {
  batchFormat.value = false
  focusCanvas()
}

function runBatchFormat(action: BatchFormatAction | 'exit'): void {
  if (!canEditMode.value) return
  if (action === 'exit') {
    exitBatchFormat()
    return
  }
  const patches = batchFormatPatches(nodes.value, selection.value, action)
  if (patches.length) applyTransformPatches(patches)
}

watch(() => [selection.value.length, tool.value, canEditMode.value] as const, ([count, currentTool, editable]) => {
  if (batchFormat.value && (count < 2 || currentTool !== 'select' || !editable)) batchFormat.value = false
  const ids = selection.value
  if (tableSelection.value && (!editable || currentTool !== 'select' || ids.length !== 1 || ids[0] !== tableSelection.value.localId)) {
    tableSelection.value = null
  }
  if (tableEdit.value && (!editable || currentTool !== 'select' || ids.length !== 1 || ids[0] !== tableEdit.value.localId)) {
    closeTableEdit()
  }
})

/** The boundary frame of every object on the canvas while the batch format mode is on. */
const batchBoundaries = computed(() => {
  if (!batchFormat.value) return []
  const selected = new Set(selection.value)
  return nodes.value
    .filter((node) => node.type !== 'group')
    .map((node) => {
      const box = node.type === 'connector'
        ? connectorPathBox(connectorPath(node, connectorRoutingObstacles.value))
        : nodeBounds(node)
      return {
        localId: node.localId,
        selected: selected.has(node.localId),
        style: {
          left: `${box.x * scale.value + pan.value.x}px`,
          top: `${box.y * scale.value + pan.value.y}px`,
          width: `${Math.max(1, box.width) * scale.value}px`,
          height: `${Math.max(1, box.height) * scale.value}px`,
        },
      }
    })
})

// ---------------------------------------------------------------------------------------
// Search & replace (PRD F-11, AC-11)
// ---------------------------------------------------------------------------------------
const searchMatches = computed<SearchMatch[]>(() => (searchOpen.value ? searchBoardNodes(nodes.value, searchQuery.value) : []))
const searchIndexClamped = computed(() => {
  const length = searchMatches.value.length
  if (!length) return 0
  return Math.min(Math.max(searchIndex.value, 0), length - 1)
})
const currentSearchMatch = computed<SearchMatch | null>(() => searchMatches.value[searchIndexClamped.value] ?? null)
const searchCount = computed(() => searchCountLabel(searchMatches.value.length, searchIndexClamped.value, searchQuery.value))

/** The world boxes of the search hits: red for the current hit, yellow for the others. */
const searchHighlights = computed<SearchHighlight[]>(() => {
  if (!searchOpen.value || !searchQuery.value) return []
  const byId = new Map(nodes.value.map((node) => [node.localId, node] as const))
  const highlights: SearchHighlight[] = []
  searchMatches.value.forEach((match, index) => {
    const node = byId.get(match.localId)
    if (!node) return
    const box = node.type === 'connector'
      ? (connectorLabelLayout(node, connectorRoutingObstacles.value)?.box ?? connectorPathBox(connectorPath(node, connectorRoutingObstacles.value)))
      : nodeBounds(node)
    const pad = 4
    highlights.push({
      x: box.x - pad,
      y: box.y - pad,
      width: Math.max(1, box.width) + pad * 2,
      height: Math.max(1, box.height) + pad * 2,
      current: index === searchIndexClamped.value,
    })
  })
  return highlights
})

watch(searchQuery, () => { searchIndex.value = 0 })
watch(() => searchMatches.value.length, (length) => {
  if (searchIndex.value > length - 1) searchIndex.value = Math.max(0, length - 1)
})

function openSearch(): void {
  if (editingTextId.value) closeText()
  if (editingLabelId.value) closeLabelEdit()
  editMenuOpen.value = false
  settingsOpen.value = false
  exportSubOpen.value = false
  helpMenuOpen.value = false
  zoomMenuOpen.value = false
  contextMenu.value = null
  closeShapePanel()
  closeConnectorFlyout()
  closeStickyFlyout()
  closeSectionFlyout()
  closeSectionTitleEdit()
  closeInsertShape()
  searchOpen.value = true
  void nextTick(() => {
    const input = searchInputRef.value
    input?.focus()
    input?.select()
  })
}

function toggleSearch(): void {
  if (searchOpen.value) closeSearch()
  else openSearch()
}

function closeSearch(): void {
  searchOpen.value = false
  searchQuery.value = ''
  searchIndex.value = 0
  searchReplaceOpen.value = false
  searchReplaceQuery.value = ''
  focusCanvas()
}

function toggleSearchReplace(): void {
  if (!canEditMode.value) return
  searchReplaceOpen.value = !searchReplaceOpen.value
}

function onSearchKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeSearch()
    return
  }
  if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
    event.preventDefault()
    event.stopPropagation()
    searchInputRef.value?.focus()
    searchInputRef.value?.select()
  }
}

function selectSearchMatch(index: number): void {
  const match = searchMatches.value[index]
  if (!match) return
  searchIndex.value = index
  if (tool.value !== 'select') setTool('select')
  bs.selection = [match.localId]
  const node = bs.nodeById(props.boardId, match.localId)
  if (!node) return
  const box = objectVisualBox(node, nodes.value)
  const viewport = viewportSize()
  viewInitialized = true
  pan.value = {
    x: viewport.width / 2 - (box.x + box.width / 2) * scale.value,
    y: viewport.height / 2 - (box.y + box.height / 2) * scale.value,
  }
}

/**
 * Writes the replacements as one batch of ops (one undo step). A replacement that would
 * exceed the 1,500-character limit refuses the whole action and shows the limit message.
 */
function enqueueSearchReplacements(entries: { match: SearchMatch; next: string }[]): boolean {
  const ops: LocalOp[] = []
  for (const { match, next } of entries) {
    if (next === match.text) continue
    if (!replacementWithinLimit(next)) {
      toast(TEXT_LIMIT_MESSAGE, 'error')
      return false
    }
    const node = bs.nodeById(props.boardId, match.localId)
    if (!node) continue
    if (match.field === 'label') {
      ops.push(updateDataOp(node.localId, { label: next }, node.data))
    } else {
      ops.push(updateTextOp(node.localId, next, node.text))
    }
  }
  if (ops.length) bs.enqueueOps(props.boardId, ops)
  return true
}

function replaceCurrentSearchMatch(): void {
  if (!canEditMode.value) return
  const match = currentSearchMatch.value
  if (!match) return
  const next = replaceCurrentMatch(match, searchReplaceQuery.value)
  enqueueSearchReplacements([{ match, next }])
}

function replaceAllSearchMatches(): void {
  if (!canEditMode.value) return
  const query = searchQuery.value
  const matches = [...searchMatches.value]
  if (!query || !matches.length) return
  const entries = matches.map((match) => ({ match, next: replaceAllMatches(match.text, query, searchReplaceQuery.value) }))
  if (enqueueSearchReplacements(entries)) searchIndex.value = 0
}

/** True when the selection is exactly one object (a lock applies to one object). */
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
  if (!canEditMode.value || !selectedObjects.value.length) return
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

function copySelection(silent = false) {
  if (!selection.value.length) return false
  const snapshot = makeClipboard(props.boardId, nodes.value, selection.value)
  if (!snapshot) return false
  // A copied snapshot does not carry the lock: a paste is a new object the user can edit.
  for (const item of snapshot.items) delete item.node.data.locked
  clipboard.value = snapshot
  // A copied group is reported by the members and lines it brings (PRD AC-29: A, B and their
  // line are the three objects of a copied group); the group frame itself is not an object.
  if (!silent) {
    const count = snapshot.items.filter((item) => item.node.type !== 'group').length
    toast(`已复制 ${count} 个对象`)
  }
  return true
}

/** Inserts the clipboard (or a duplicate of the selection) as new objects with a small offset. */
function pasteClipboard(duplicate = false) {
  if (!canEditMode.value) return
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
  const hasSection = plan.nodes.some((node) => node.type === 'section')
  bs.selection = hasSection
    ? plan.nodes.filter((node) => node.parentId == null || node.type === 'section').map((node) => node.localId)
    : [...plan.ids.values()].map((entry) => entry.localId)
  if (!duplicate && clipboard.value) clipboard.value = { ...clipboard.value, copies: clipboard.value.copies + 1 }
  toast(duplicate ? '已创建副本' : '已粘贴')
  // The paste only says it has a copy once the server has the rows; a rejected batch is
  // reloaded, so the toast never claims a paste that is gone after a refresh.
  void bs.flushNow(props.boardId).then(() => {
    if (!bs.saveError) return
    toast(`粘贴未保存：${bs.saveError}`, 'error')
  })
}

/** The editor's own export (PRD F-17, F-62): draws every object, viewport or not. */
const exporting = ref(false)
const exportDialogOpen = ref(false)
const exportTransparent = ref(false)
const exportSize = ref<ExportSizeKey>('medium')
const EXPORT_SIZE_OPTIONS: { key: ExportSizeKey; label: string }[] = [
  { key: 'small', label: '小' },
  { key: 'medium', label: '中' },
  { key: 'large', label: '大' },
]
/** The pixel size each size option gives for the current content (PRD F-62). */
const exportPlans = computed(() => ({
  small: exportPlanForNodes(nodes.value, 'small'),
  medium: exportPlanForNodes(nodes.value, 'medium'),
  large: exportPlanForNodes(nodes.value, 'large'),
}))
const selectedExportPlan = computed(() => exportPlans.value[exportSize.value])
function exportPlanText(plan: { width: number; height: number; limited: boolean } | null): string {
  if (!plan) return '暂无内容'
  return `${plan.width}×${plan.height} px${plan.limited ? '（已降档）' : ''}`
}

function openExportDialog(): void {
  settingsOpen.value = false
  exportSubOpen.value = false
  exportTransparent.value = false
  exportSize.value = 'medium'
  exportDialogOpen.value = true
}

function closeExportDialog(): void {
  exportDialogOpen.value = false
  focusCanvas()
}

function toggleExportTransparent(): void {
  exportTransparent.value = !exportTransparent.value
}

function selectExportSize(size: ExportSizeKey): void {
  exportSize.value = size
}

/** Dialog「导出」: downloads the PNG at the chosen size and background (PRD F-62). */
async function exportFromDialog(): Promise<void> {
  if (exporting.value) return
  const size = exportSize.value
  const background: ExportBackground = exportTransparent.value ? 'transparent' : 'white'
  closeExportDialog()
  exporting.value = true
  try {
    const image = await exportBoardPng(nodes.value, title.value, EXPORT_SIZE_RATIOS[size], background)
    if (!image) {
      toast(BOARD_EMPTY_MESSAGE)
      return
    }
    toast(`已导出 PNG（${image.width}×${image.height}）${image.limited ? '，内容过大已自动降档' : ''}`)
  } catch (e) {
    toast(`导出失败：${errorMessage(e)}`, 'error')
  } finally {
    exporting.value = false
  }
}

async function exportPdfFromDialog(): Promise<void> {
  closeExportDialog()
  await exportAs('pdf')
}

function insertFromDialog(): void {
  closeExportDialog()
  if (!canEditMode.value) return
  void insertIntoPage(false)
}

async function exportAs(kind: 'png' | 'pdf') {
  if (exporting.value) return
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
const lastUpload = ref<{ url: string; width: number; height: number; alt: string } | null>(null)

/** Uploads the board PNG with the page's upload API and asks the page to insert an image block. */
async function insertIntoPage(retry = false) {
  if (exporting.value) return
  exporting.value = true
  try {
    let image = retry ? lastUpload.value : null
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
      lastUpload.value = { url, width: rendered.worldWidth, height: rendered.worldHeight, alt: title.value || '画板' }
      image = lastUpload.value
    } else {
      toast('正在重试插入上次上传的图片…')
    }
    const placed = await insertIntoArticle(image)
    if (placed) {
      lastUpload.value = null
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

watch(() => props.editable, (value) => {
  // Permissions can drop while the editor is open: fall back to reading mode at once.
  if (!value && viewMode.value !== 'read') selectViewMode('read')
})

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
  if (!canEditMode.value) return
  closeText()
  const selected = [...selection.value]
  if (selected.some((localId) => bs.nodeById(props.boardId, localId)?.type === 'section')) {
    toast('分区不能嵌套')
    return
  }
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
  if (!canEditMode.value) return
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
  if (!canEditMode.value || !bs.selection.length) return
  bs.moveLayer(props.boardId, [...store.selection], direction)
}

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
watch(() => bs.historyVersion, async (next) => {
  void next
  if (!pendingAnswer) return
  await Promise.resolve()
  if (!pendingAnswer) return
  const resolve = pendingAnswer
  pendingAnswer = null
  resolve(lastStepIn('redo'))
})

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
  // Reading mode keeps the navigation tools only (select / hand); a read-only account uses
  // them for selection and panning without editing anything.
  const navigationOnly = next === 'select' || next === 'hand'
  if (!canEditMode.value && !navigationOnly) return
  if (!props.editable && !navigationOnly) return
  tool.value = next
  if (isShapeId(next)) lastShapeTool.value = next
  closeShapePanel()
  closeConnectorFlyout()
  closeStickyFlyout()
  if (next === 'brush') {
    // The brush draws over the canvas: an old selection frame or menu would be in the way.
    contextMenu.value = null
    closeInsertShape()
    if (bs.selection.length) bs.selection = []
  }
  if (next !== 'select') {
    closeText()
    closeTableEdit()
    tableSelection.value = null
  }
}

// ---------------------------------------------------------------------------------------
// Brush tool (PRD F-58..F-61): sub-tool, colour / thickness settings and stroke creation
// ---------------------------------------------------------------------------------------
function applyBrushSettings(next: BrushSettings): void {
  brushSettings.value = next
  writeBrushSettingsPref(next)
}
function selectBrushMode(mode: BrushMode): void {
  if (!canEditMode.value) return
  if (!isBrushModeValue(mode)) return
  applyBrushSettings({ ...brushSettings.value, mode })
}
function isBrushModeValue(value: unknown): value is BrushMode {
  return value === 'pen' || value === 'highlighter' || value === 'eraser'
}
function setBrushColor(color: string): void {
  if (!canEditMode.value) return
  const mode = brushSettings.value.mode
  if (mode === 'eraser') return
  const sub = brushSettings.value[mode]
  applyBrushSettings({ ...brushSettings.value, [mode]: { ...sub, color } })
}
function setBrushWidth(width: number): void {
  if (!canEditMode.value) return
  const mode = brushSettings.value.mode
  if (mode === 'eraser') return
  const sub = brushSettings.value[mode]
  applyBrushSettings({ ...brushSettings.value, [mode]: { ...sub, width: clampBrushWidth(width) } })
}
function exitBrushMode(): void {
  if (tool.value === 'brush') setTool('select')
  focusCanvas()
}

/** One finished freehand stroke becomes one insert op (one undo step, PRD F-59). */
function onCreateFreehand(payload: { points: Point[]; mode: BrushPaintMode; color: string; width: number }): void {
  if (!canEditMode.value) return
  const node = createFreehandNode(payload.points, payload.mode, { color: payload.color, width: payload.width }, nextZIndex())
  bs.addNode(props.boardId, node)
}

/** Every whole freehand stroke crossed by one eraser drag is removed in one step (PRD F-60). */
function onEraseFreehand(localIds: string[]): void {
  if (!canEditMode.value) return
  const targets = localIds.filter((localId) => {
    const node = bs.nodeById(props.boardId, localId)
    return !!node && isFreehandShape(node) && !node.data?.locked
  })
  if (!targets.length) return
  bs.removeNodes(props.boardId, targets)
  if (bs.selection.length && targets.some((id) => bs.selection.includes(id))) {
    bs.selection = bs.selection.filter((id) => !targets.includes(id))
  }
}

function onViewChange(payload: { scale: number; pan: Point }) {
  viewInitialized = true
  scale.value = payload.scale
  pan.value = payload.pan
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

async function undo() {
  if (!canEditMode.value) return
  await runHistoryCommand('undo')
}

async function redo() {
  if (!canEditMode.value) return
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
  const picked: string[] = nodes.value.filter((node) => node.parentId == null && node.type !== 'section' && !node.data?.locked).map((node) => node.localId)
  bs.selection = Array.from(picked)
}

const TEXT_FORMAT_SHORTCUTS = new Set<BoardShortcutAction>([
  'bold', 'italic', 'underline', 'strikethrough', 'font-size-up', 'font-size-down',
  'text-align-left', 'text-align-center', 'text-align-right',
])

function dispatchShortcut(action: BoardShortcutAction, keepFocus = false): void {
  switch (action) {
    case 'escape':
      if (tool.value !== 'select') setTool('select')
      else if (selection.value.length) setSelection([])
      else close()
      break
    case 'close-overlay': closeTopOverlay(); break
    case 'tool-select': setTool('select'); break
    case 'tool-hand': toggleHandTool(); break
    case 'tool-rect': setTool('rect'); break
    case 'tool-roundRect': setTool('roundRect'); break
    case 'tool-ellipse': setTool('ellipse'); break
    case 'tool-diamond': setTool('diamond'); break
    case 'tool-text': setTool('text'); break
    case 'tool-sticky': setTool('sticky'); break
    case 'tool-line': setTool('line'); break
    case 'tool-connector-polyline': setTool('connectorPolyline'); break
    case 'tool-brush': setTool('brush'); break
    case 'tool-section': {
      if (!canEditMode.value) break
      applySectionInsert(sectionShortcutState(sectionInsertState(), true))
      break
    }
    case 'toggle-shape-panel': toggleShapePanel(); break
    case 'toggle-comments': toggleComments(); break
    case 'toggle-quick-create': toggleBoardPref('quickCreate'); break
    case 'toggle-grid': toggleGrid(); break
    case 'toggle-toolbar': toggleToolbar(); break
    case 'zoom-100': zoomToPercent(); break
    case 'zoom-fit': fitAll(); break
    case 'zoom-selection': fitSelection(); break
    case 'search': openSearch(); break
    case 'undo': void undo(); break
    case 'redo': void redo(); break
    case 'select-all': selectAllObjects(); break
    case 'copy': copySelection(); break
    case 'copy-image': copySelectionImage(); break
    case 'cut': cutSelection(); break
    case 'paste': pasteClipboard(false); break
    case 'duplicate': pasteClipboard(true); break
    case 'delete': removeSelection(); break
    case 'copy-style': copySelectionStyle(); break
    case 'paste-style': pasteSelectionStyle(); break
    case 'flip-h': flipSelection('h'); break
    case 'flip-v': flipSelection('v'); break
    case 'lock': toggleLock(); break
    case 'group': groupSelection(); break
    case 'ungroup': ungroupSelection(); break
    case 'enter': enterSelectedGroup(); break
    case 'leave-group': leaveSelectedGroup(); break
    case 'layer-up': moveLayer('up'); break
    case 'layer-down': moveLayer('down'); break
    case 'layer-top': moveLayer('top'); break
    case 'layer-bottom': moveLayer('bottom'); break
    case 'align-left': alignSelection('left'); break
    case 'align-center': alignSelection('center'); break
    case 'align-right': alignSelection('right'); break
    case 'align-top': alignSelection('top'); break
    case 'align-middle': alignSelection('middle'); break
    case 'align-bottom': alignSelection('bottom'); break
    case 'distribute-h': distributeSelection('h'); break
    case 'distribute-v': distributeSelection('v'); break
    case 'bold': toggleTextFormat('bold'); break
    case 'italic': toggleTextFormat('italic'); break
    case 'underline': toggleTextFormat('underline'); break
    case 'strikethrough': toggleTextFormat('strikethrough'); break
    case 'font-size-up': stepSelectionFontSize(1); break
    case 'font-size-down': stepSelectionFontSize(-1); break
    case 'text-align-left': setSelectionTextAlign('left'); break
    case 'text-align-center': setSelectionTextAlign('center'); break
    case 'text-align-right': setSelectionTextAlign('right'); break
  }
  if (!keepFocus) focusCanvas()
}

function onKeyDown(event: KeyboardEvent) {
  // While the input method composes, the key belongs to the IME and not to the board.
  if (composing.value || event.isComposing || event.keyCode === 229) return
  // The export dialog is a top overlay: Esc closes it and no board shortcut fires under it.
  if (exportDialogOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeExportDialog()
    }
    return
  }
  // A table cell edit owns the keyboard: no board tool or edit shortcut fires (PRD F-46).
  if (tableEdit.value) return
  // While a text box is edited, the formatting shortcuts act on the whole object (PRD
  // F-42: "文本编辑态作用于当前对象整段"); every other key stays with the textarea.
  if (editingTextId.value && !editingLabelId.value) {
    const editingRoute = routeBoardShortcut(normalizeKeyEvent(event), {
      mode: viewMode.value, editable: props.editable, typing: false, composing: false, overlays: 0,
    })
    if (editingRoute.action && TEXT_FORMAT_SHORTCUTS.has(editingRoute.action)) {
      event.preventDefault()
      event.stopPropagation()
      dispatchShortcut(editingRoute.action, true)
      return
    }
  }
  // The text overlay / label overlay owns the keys while editing (PRD F-46).
  if (isTypingTarget(event.target) || editingTextId.value || editingLabelId.value) return
  const context: ShortcutContext = {
    mode: viewMode.value,
    editable: props.editable,
    typing: false,
    composing: false,
    overlays: overlayCount(),
  }
  const route = routeBoardShortcut(normalizeKeyEvent(event), context)
  if (route.legacy) {
    const message = consumeLegacyPrompt(route.legacy)
    if (message) toast(message)
  }
  if (!route.action && !route.legacy) return
  if (route.action === 'copy') {
    // Ctrl+C on selected browser text stays the browser's copy.
    if (window.getSelection?.()?.toString() ?? '') return
  }
  if (route.action === 'enter' && event.target instanceof HTMLElement && event.target.closest('.board-floating-toolbar')) return
  if (route.preventDefault) {
    // Ctrl/Cmd+V must not stop the browser's paste event (it carries the article paste too).
    if (route.action !== 'paste') event.preventDefault()
  }
  if (route.action) dispatchShortcut(route.action)
}

function close() {
  saveViewport()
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
  void bs.loadBoard(props.boardId).then(() => {
    syncHistoryButtons()
    scheduleInitialView()
  })
  window.addEventListener('keydown', onKeyDown)
  // A press outside the shape panel closes it (PRD F-31: clicking the empty canvas closes it).
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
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
  unmounted = true
  saveViewport()
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keydown', stopBehind, false)
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  if (shapePanelCloseTimer) { clearTimeout(shapePanelCloseTimer); shapePanelCloseTimer = null }
  if (connectorFlyoutCloseTimer) { clearTimeout(connectorFlyoutCloseTimer); connectorFlyoutCloseTimer = null }
  if (stickyFlyoutCloseTimer) { clearTimeout(stickyFlyoutCloseTimer); stickyFlyoutCloseTimer = null }
  if (sectionFlyoutCloseTimer) { clearTimeout(sectionFlyoutCloseTimer); sectionFlyoutCloseTimer = null }
  bs.closeBoard(props.boardId)
  // The pending operations have to reach the server even though opening the same board
  // again must not load the objects a second time: the flush only sends.
  void bs.flushNow(props.boardId)
})

/** Opens the comment panel of this board (the page's whole-board comment card asks for it). */
function openComments(): void {
  commentsOpen.value = true
}

defineExpose({ focusContainer, captureStageDataURL, limitMessageOf, openComments, exportAs, insertIntoPage })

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
  <div class="board-editor" role="dialog" aria-modal="true" :aria-label="title" :data-board-id="boardId"
       :data-mode="viewMode">
    <div class="board-editor-body" :class="{ 'has-comments': commentsOpen }">
      <div class="board-editor-canvas">
        <BoardStage ref="stageView" :key="`canvas-${canvasKey}`" :revision="bs.revision" :nodes="nodes" :selected="selection"
                    :editable="props.editable" :read-only="stageReadOnly" :tool="tool"
                    :precise-selection="preciseSelection" :show-size="showSize"
                     :editing-text-id="editingTextId" :editing-label-id="editingLabelId"
                    :editing-section-title-id="editingSectionTitleId" :scale="scale" :pan="pan"
                    :grid-visible="gridVisible" :quick-create-visible="quickCreateVisible"
                    :search-highlights="searchHighlights"
                    :table-selection="activeTableSelection" :table-edit="tableEdit"
                    :brush-settings="brushSettings"
                    @create-freehand="onCreateFreehand"
                    @erase-freehand="onEraseFreehand"
                    @table-select-cell="onTableSelectCell"
                    @table-select-band="onTableSelectBand"
                    @table-edit-cell="onTableEditCell"
                    @table-cell-change="onTableCellChange"
                    @close-table-edit="closeTableEdit"
                    @table-limit="onTableLimit"
                    @update:selected="setSelection"
                    @create="onCreate"
                    @create-connector="onCreateConnector"
                    @transform="onTransform"
                    @preview-drag="previewDrag"
                    @gesture-start="beginGesture"
                    @gesture-end="endDrag"
                    @attach-connector="onAttachConnector"
                    @quick-create="onQuickCreate"
                    @insert-shape="onInsertShape"
                    @context-menu="openContextMenu"
                    @tool-change="setTool"
                    @edit-text="onEditText"
                    @close-text="onCloseText"
                    @edit-label="openLabelEdit"
                    @close-label="closeLabelEdit"
                    @edit-section-title="onEditSectionTitle"
                    @section-title-commit="onSectionTitleCommit"
                    @close-section-title="closeSectionTitleEdit"
                    @label-change="onLabelChange"
                    @text-change="onTextChange"
                    @resize-text="onResizeText"
                    @view-change="onViewChange"
                    @composing="composing = $event"
                    @group-selection="groupSelection"
                    @ungroup-selection="ungroupSelection"
                    @layer="moveLayer" />
        <BoardComment v-if="commentsOpen" :page-id="pageId" :board-id="boardId" :title="title" :commentable="true"
                      @close="commentsOpen = false" @comments-changed="emit('comments-changed')" />
        <!-- PRD F-49: batch format mode: dimmed canvas, object boundaries and the top bar. -->
        <template v-if="batchFormat">
          <div class="board-batch-mask" data-batch-mask aria-hidden="true" />
          <div class="board-batch-bounds" aria-hidden="true">
            <div v-for="bound in batchBoundaries" :key="`batch-bound-${bound.localId}`"
                 class="board-batch-bound" :class="{ 'is-selected': bound.selected }"
                 :data-batch-bound="bound.localId" :style="bound.style" />
          </div>
          <div class="board-batch-bar" data-batch-bar role="toolbar" aria-label="批量格式">
            <button type="button" class="board-batch-btn" data-batch-action="same-width"
                    title="同宽" aria-label="同宽" @click="runBatchFormat('same-width')">同宽</button>
            <button type="button" class="board-batch-btn" data-batch-action="same-height"
                    title="同高" aria-label="同高" @click="runBatchFormat('same-height')">同高</button>
            <button type="button" class="board-batch-btn" data-batch-action="same-size"
                    title="同尺寸" aria-label="同尺寸" @click="runBatchFormat('same-size')">同尺寸</button>
            <button type="button" class="board-batch-btn" data-batch-action="tidy"
                    title="整理" aria-label="整理" @click="runBatchFormat('tidy')">整理</button>
            <span class="board-batch-divider" role="separator" />
            <button type="button" class="board-batch-btn board-batch-exit" data-batch-action="exit"
                    title="退出" aria-label="退出" @click="runBatchFormat('exit')">退出</button>
          </div>
        </template>
      </div>

      <!-- Top left: exit / title capsule (PRD F-09). -->
      <div class="board-top-left" data-top-left>
        <button type="button" class="board-exit-button" data-action="exit-board"
                title="退出画板（Esc）" aria-label="退出画板" @click="close">
          <svg class="board-exit-x" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18" /></svg><span>退出</span>
        </button>
        <span class="board-top-divider" aria-hidden="true"></span>
        <span class="board-editor-title" data-board-title>{{ title }}</span>
      </div>
      <span class="board-editor-status board-save-status" :class="{ 'is-error': !!bs.saveError }" data-save-status>{{ status }}</span>

      <!-- Top right: edit/read menu, comments, settings (PRD F-10/F-12/F-13). -->
      <div class="board-top-right" data-top-right>
        <div class="board-mode-wrap">
          <button type="button" class="board-mode-button" data-action="mode-menu"
                  :title="viewMode === 'read' ? '阅读模式' : '编辑模式'" :aria-expanded="editMenuOpen ? 'true' : 'false'"
                  @click="editMenuOpen = !editMenuOpen">
            <svg class="board-mode-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <template v-if="viewMode === 'read'">
                <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
                <circle cx="12" cy="12" r="2.6" />
              </template>
              <template v-else>
                <path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 013 3L8 18.5 4 20zM14.5 6.5l3 3" />
              </template>
            </svg>
            <span class="board-mode-label">{{ viewMode === 'read' ? '阅读' : '编辑' }}</span>
            <span class="board-caret" aria-hidden="true">▾</span>
          </button>
          <div v-if="editMenuOpen" class="board-menu board-mode-menu" role="menu" data-edit-menu>
            <button type="button" role="menuitemradio" class="board-mode-item"
                    :class="{ 'is-current': viewMode === 'edit', 'is-disabled': !props.editable }"
                    :disabled="!props.editable" :aria-checked="viewMode === 'edit' ? 'true' : 'false'"
                    data-mode="edit" @click="selectViewMode('edit')">
              <span class="board-check" aria-hidden="true">
                <svg v-if="viewMode === 'edit'" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </span>
              <span class="board-mode-text">
                <span class="board-mode-name">编辑</span>
                <span class="board-mode-desc">可编辑画板</span>
              </span>
            </button>
            <button type="button" role="menuitemradio" class="board-mode-item"
                    :class="{ 'is-current': viewMode === 'read' }"
                    :aria-checked="viewMode === 'read' ? 'true' : 'false'"
                    data-mode="read" @click="selectViewMode('read')">
              <span class="board-check" aria-hidden="true">
                <svg v-if="viewMode === 'read'" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
              </span>
              <span class="board-mode-text">
                <span class="board-mode-name">阅读</span>
                <span class="board-mode-desc">仅阅读或评论画板</span>
              </span>
            </button>
          </div>
        </div>
        <button type="button" class="board-icon-button board-search-button" data-action="search"
                title="搜索 (⌘F)" aria-label="搜索" :class="{ 'is-on': searchOpen }"
                :aria-expanded="searchOpen ? 'true' : 'false'" @click="toggleSearch">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="11" cy="11" r="6.5" />
            <path d="M15.8 15.8L20 20" />
          </svg>
        </button>
        <button type="button" class="board-icon-button board-comment-button" data-action="comment-top"
                title="评论 (C)" aria-label="评论" :class="{ 'is-on': commentsOpen }" @click="toggleComments">
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5 5h14a2 2 0 012 2v8a2 2 0 01-2 2h-6l-4 3v-3H5a2 2 0 01-2-2V7a2 2 0 012-2z" />
            <path d="M8 9.5h8M8 13h5" />
          </svg>
        </button>
        <div class="board-more-wrap">
          <button type="button" class="board-icon-button board-more-button" data-action="more" title="更多" aria-label="更多"
                  :class="{ 'is-on': settingsOpen }" :aria-expanded="settingsOpen ? 'true' : 'false'"
                  @click="settingsOpen = !settingsOpen; exportSubOpen = false; exportDialogOpen = false">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="12" r="0.9" /><circle cx="12" cy="12" r="0.9" /><circle cx="19" cy="12" r="0.9" /></svg>
          </button>
          <div v-if="settingsOpen" class="board-menu board-more-menu" role="menu" data-more-menu>
            <button v-for="row in settingsItems" :key="row.key" type="button" class="board-menu-row board-setting-row"
                    role="menuitemcheckbox" :aria-checked="row.value ? 'true' : 'false'" :data-setting="row.key"
                    @click="toggleBoardPref(row.key)">
              <span class="board-menu-label">{{ row.label }}</span>
              <span class="board-switch" :class="{ 'is-on': row.value }" aria-hidden="true"><span class="board-switch-knob" /></span>
            </button>
            <div class="board-menu-divider" role="separator" />
            <div class="board-export-row-wrap" @mouseenter="exportSubOpen = true">
              <button type="button" class="board-menu-row" role="menuitem" data-action="settings-export"
                      :aria-expanded="exportSubOpen ? 'true' : 'false'" @click="exportSubOpen = true">
                <span class="board-menu-label">导出</span><svg class="board-menu-arrow" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6" /></svg>
              </button>
              <div v-if="exportSubOpen" class="board-menu board-export-submenu" role="menu" data-export-submenu>
                <button type="button" class="board-menu-row" role="menuitem" data-action="download-image"
                        @click="openExportDialog()">下载为图片…</button>
                <button type="button" class="board-menu-row" role="menuitem" data-action="copy-board-image"
                        @click="copyBoardImage()">复制图片到粘贴板</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Export dialog (PRD F-62/F-64): top-right popover, 370px wide. -->
        <div v-if="exportDialogOpen" class="board-export-dialog" data-export-dialog role="dialog" aria-modal="false"
             aria-label="导出为图片">
          <div class="board-export-head">
            <h2 class="board-export-title">导出为图片</h2>
            <button type="button" class="board-export-close" data-action="export-close" title="关闭" aria-label="关闭"
                    @click="closeExportDialog()">
              <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div class="board-export-row">
            <span class="board-export-label">透明背景</span>
            <button type="button" class="board-export-switch" :class="{ 'is-on': exportTransparent }"
                    role="switch" :aria-checked="exportTransparent ? 'true' : 'false'" aria-label="透明背景"
                    data-action="export-transparent" @click="toggleExportTransparent()">
              <span class="board-export-switch-knob" aria-hidden="true" />
            </button>
          </div>
          <div class="board-export-section-title">图片尺寸</div>
          <div class="board-export-sizes" role="radiogroup" aria-label="图片尺寸">
            <button v-for="option in EXPORT_SIZE_OPTIONS" :key="option.key" type="button"
                    class="board-export-size" :class="{ 'is-selected': exportSize === option.key }"
                    role="radio" :aria-checked="exportSize === option.key ? 'true' : 'false'"
                    :data-export-size="option.key" @click="selectExportSize(option.key)">
              <span class="board-export-radio" aria-hidden="true" />
              <span class="board-export-size-name">{{ option.label }}</span>
              <span class="board-export-size-desc">PNG · {{ exportPlanText(exportPlans[option.key]) }}</span>
            </button>
          </div>
          <p v-if="selectedExportPlan && selectedExportPlan.limited" class="board-export-limit" data-export-limit-hint>
            内容超过最大导出像素，已自动降档：实际输出 {{ selectedExportPlan.width }}×{{ selectedExportPlan.height }} px
          </p>
          <div class="board-export-secondary">
            <button type="button" class="board-export-secondary-btn" data-action="export-pdf"
                    @click="void exportPdfFromDialog()">下载 PDF（A4）</button>
            <button v-if="props.editable" type="button" class="board-export-secondary-btn" data-action="export-insert-page"
                    :disabled="!canEditMode" :title="canEditMode ? '' : '阅读模式下不可插入正文图片'"
                    @click="insertFromDialog()">
              <span>插入为正文图片</span><span class="board-export-tag">知序专有</span>
            </button>
            <button v-if="props.editable && lastUpload" type="button" class="board-export-secondary-btn"
                    data-action="retry-page-image" :disabled="!canEditMode"
                    @click="closeExportDialog(); void insertIntoPage(true)">重试插入上次的正文图片</button>
          </div>
          <div class="board-export-actions">
            <button type="button" class="board-export-btn" data-action="export-cancel" @click="closeExportDialog()">取消</button>
            <button type="button" class="board-export-btn board-export-btn-primary" data-action="export-confirm"
                    :disabled="exporting" @click="void exportFromDialog()">导出</button>
          </div>
        </div>
      </div>

      <!-- Search & replace (PRD F-11): top-right floating box, 444px wide. -->
      <div v-if="searchOpen" class="board-search-box" data-search-box role="search" aria-label="搜索"
           @keydown="onSearchKeyDown">
        <div class="board-search-head">
          <div class="board-search-input-wrap">
            <svg class="board-search-icon" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="6.5" />
              <path d="M15.8 15.8L20 20" />
            </svg>
            <input ref="searchInputRef" v-model="searchQuery" type="text" class="board-search-input"
                   placeholder="搜索" data-search-input autocomplete="off" spellcheck="false"
                   aria-label="搜索" @keydown="onSearchKeyDown" />
          </div>
          <span v-if="searchQuery" class="board-search-count" data-search-count>{{ searchCount }}</span>
          <button v-if="canEditMode" type="button" class="board-search-icon-btn"
                  :class="{ 'is-active': searchReplaceOpen }" data-action="search-replace-toggle"
                  title="替换" aria-label="替换" :aria-pressed="searchReplaceOpen"
                  @click="toggleSearchReplace">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13M14 5l3 3-3 3M20 16H7M10 13l-3 3 3 3" /></svg>
          </button>
          <button type="button" class="board-search-icon-btn" data-action="search-close"
                  title="关闭" aria-label="关闭" @click="closeSearch">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div class="board-search-divider" role="separator" />
        <div v-if="searchReplaceOpen && canEditMode" class="board-search-replace-row" data-search-replace-row>
          <input v-model="searchReplaceQuery" type="text" class="board-search-replace-input"
                 placeholder="替换" data-search-replace-input autocomplete="off" spellcheck="false"
                 aria-label="替换" @keydown="onSearchKeyDown" />
          <button type="button" class="board-search-replace-btn" data-action="search-replace-one"
                  :disabled="!currentSearchMatch" @click="replaceCurrentSearchMatch">替换</button>
          <button type="button" class="board-search-replace-btn" data-action="search-replace-all"
                  :disabled="!searchMatches.length" @click="replaceAllSearchMatches">全部替换</button>
        </div>
        <div v-if="searchQuery && searchMatches.length" class="board-search-results" data-search-results role="listbox" aria-label="搜索结果">
          <button v-for="(match, index) in searchMatches" :key="`${match.localId}-${match.field}`"
                  type="button" class="board-search-result" :class="{ 'is-current': index === searchIndexClamped }"
                  role="option" :aria-selected="index === searchIndexClamped ? 'true' : 'false'"
                  :data-search-result="index" :data-result-local-id="match.localId" :data-result-field="match.field"
                  :title="match.text" @mousedown.prevent @click="selectSearchMatch(index)">
            <span class="board-search-result-icon" aria-hidden="true">
              <svg v-if="match.field === 'label'" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 5h7.5L20 13.5 12.5 21 4 13.5z" />
                <circle cx="8.5" cy="9.5" r="1.2" />
              </svg>
              <svg v-else viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <rect x="4" y="5" width="16" height="14" rx="2" />
                <path d="M8 10h8M8 14h5" />
              </svg>
            </span>
            <span class="board-search-result-text">
              <template v-for="(segment, segmentIndex) in searchSegments(match.text, searchQuery)" :key="segmentIndex">
                <span :class="{ 'is-match': segment.match }">{{ segment.text }}</span>
              </template>
            </span>
          </button>
        </div>
      </div>

      <!-- Left tool shelf: seven buttons (PRD F-08); read mode keeps only comments. -->
      <div v-if="showToolbar" class="board-shelf" role="toolbar" aria-label="画板工具" data-left-toolbar>
        <template v-if="canEditMode">
          <div class="board-shelf-wrap board-shape-entry" data-shape-entry
               @mouseenter="openShapePanel" @mouseleave="scheduleShapePanelClose">
            <button ref="shapeButtonRef" type="button" class="board-shelf-button board-shape-button"
                    :class="{ 'is-active': isShapeTool(tool) && tool !== 'line' }"
                    title="图形 (M)" aria-label="图形 (M)" aria-keyshortcuts="M"
                    :aria-pressed="isShapeTool(tool) && tool !== 'line' ? 'true' : 'false'" data-tool="shape"
                    data-shelf-tool="shape" @click="openShapePanel">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path :d="shapeSvgPath(lastShapeTool, 3, 5, 18, 14)" fill="none" stroke="currentColor"
                      stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
            <span class="board-tooltip">图形 <kbd>M</kbd></span>
            <Teleport to="body">
              <div v-if="shapePanelOpen" class="board-shape-panel-host" :style="shapePanelStyle"
                   @mouseenter="openShapePanel" @mouseleave="scheduleShapePanelClose">
                <BoardShapePanel :current="isShapeId(tool) ? tool : null" @select="chooseShape" />
              </div>
            </Teleport>
          </div>
          <div class="board-shelf-wrap">
            <button type="button" class="board-shelf-button" :class="{ 'is-active': tool === 'text' }"
                    title="文本 (T)" aria-label="文本 (T)" aria-keyshortcuts="T"
                    :aria-pressed="tool === 'text' ? 'true' : 'false'" data-tool="text" data-shelf-tool="text"
                    @click="setTool('text')">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6h14M12 6v12" /></svg>
            </button>
            <span class="board-tooltip">文本 <kbd>T</kbd></span>
          </div>
          <div class="board-shelf-wrap board-sticky-entry" @mouseenter="openStickyFlyout" @mouseleave="scheduleStickyFlyoutClose">
            <button ref="stickyButtonRef" type="button" class="board-shelf-button" :class="{ 'is-active': tool === 'sticky' }"
                    title="便签 (N)" aria-label="便签 (N)" aria-keyshortcuts="N"
                    :aria-pressed="tool === 'sticky' ? 'true' : 'false'" data-tool="sticky" data-shelf-tool="sticky"
                    @click="onStickyButtonClick">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 4h14v10.5L14.5 19H5zM14.5 19v-4.5H19" />
              </svg>
            </button>
            <span class="board-tooltip">便签 <kbd>N</kbd></span>
            <Teleport to="body">
              <div v-if="stickyFlyoutOpen" class="board-sticky-flyout-host" :style="stickyFlyoutStyle"
                   @mouseenter="openStickyFlyout" @mouseleave="scheduleStickyFlyoutClose">
                <BoardStickyFlyout @select="chooseStickyColor" />
              </div>
            </Teleport>
          </div>
          <div class="board-shelf-wrap board-connector-entry" data-connector-entry
               @mouseenter="openConnectorFlyout" @mouseleave="scheduleConnectorFlyoutClose">
            <button ref="connectorButtonRef" type="button" class="board-shelf-button board-connector-button"
                    :class="{ 'is-active': isConnectorTool(tool) || tool === 'line' }"
                    title="连接线 (A)" aria-label="连接线" data-tool="connector" data-shelf-tool="connector"
                    :aria-pressed="isConnectorTool(tool) || tool === 'line' ? 'true' : 'false'" @click="onConnectorButtonClick">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path :d="connectorButtonIcon" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </button>
            <span class="board-tooltip">连接线 <kbd>A</kbd></span>
            <Teleport to="body">
              <div v-if="connectorFlyoutOpen" class="board-connector-flyout-host" :style="connectorFlyoutStyle"
                   @mouseenter="openConnectorFlyout" @mouseleave="scheduleConnectorFlyoutClose">
                <BoardConnectorFlyout :current="tool" @select="chooseConnectorTool" />
              </div>
            </Teleport>
          </div>
          <div class="board-shelf-wrap board-section-entry" data-section-entry
               @mouseenter="openSectionFlyout" @mouseleave="scheduleSectionFlyoutClose">
            <button ref="sectionButtonRef" type="button" class="board-shelf-button board-section-button"
                    :class="{ 'is-active': tool === 'section' }"
                    title="分区 (Shift+S)" aria-label="分区 (Shift+S)" aria-keyshortcuts="Shift+S"
                    :aria-pressed="tool === 'section' ? 'true' : 'false'" data-tool="section" data-shelf-tool="section"
                    @click="onSectionButtonClick">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <rect x="4" y="6" width="16" height="13" rx="2" />
                <path d="M4 10h16M7 13h5M7 15.5h8" />
              </svg>
            </button>
            <span class="board-tooltip">分区 <kbd>Shift+S</kbd></span>
            <Teleport to="body">
              <div v-if="sectionFlyoutOpen" class="board-section-flyout-host" :style="sectionFlyoutStyle"
                   @mouseenter="openSectionFlyout" @mouseleave="scheduleSectionFlyoutClose">
                <BoardSectionFlyout :current="sectionPreset" @select="chooseSectionPreset" />
              </div>
            </Teleport>
          </div>
          <div class="board-shelf-wrap">
            <button type="button" class="board-shelf-button" :class="{ 'is-active': tool === 'table' }"
                    title="表格" aria-label="表格" :aria-pressed="tool === 'table' ? 'true' : 'false'"
                    data-tool="table" data-shelf-tool="table" @click="setTool('table')">
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <rect x="4" y="5" width="16" height="14" rx="2" />
                <path d="M4 10h16M4 14.5h16M9.5 5v14M14.5 5v14" />
              </svg>
            </button>
            <span class="board-tooltip">表格</span>
          </div>
          <div class="board-shelf-wrap">
            <button type="button" class="board-shelf-button board-brush-button" :class="{ 'is-active': tool === 'brush' }"
                    title="画笔 (P)" aria-label="画笔 (P)" aria-keyshortcuts="P"
                    :aria-pressed="tool === 'brush' ? 'true' : 'false'" data-tool="brush" data-shelf-tool="brush"
                    :data-brush-mode="brushMode" @click="setTool('brush')">
              <svg v-if="brushMode === 'pen'" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 19l1.2-4.2L17.2 4a1.9 1.9 0 012.7 2.7L9 17.8 5 19zM14.6 6.6l2.8 2.8" />
              </svg>
              <svg v-else-if="brushMode === 'highlighter'" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M14.4 4.4l5.2 5.2-8 8H6l-1.4-4 9.8-9.2zM11.6 7.2l5.2 5.2M4 20.5h16" />
              </svg>
              <svg v-else viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M9 19l-4.5-4.5a1.4 1.4 0 010-2l7.5-7.5a1.4 1.4 0 012 0l4.5 4.5a1.4 1.4 0 010 2L11 19H9zM8.5 10l5.5 5.5M11 19h9" />
              </svg>
            </button>
            <span class="board-tooltip">画笔 <kbd>P</kbd></span>
          </div>
          <span class="board-shelf-divider" role="separator" />
        </template>
        <div class="board-shelf-wrap">
          <button type="button" class="board-shelf-button board-comment-shelf" :class="{ 'is-on': commentsOpen }"
                  title="评论 (C)" aria-label="评论 (C)" aria-keyshortcuts="C"
                  :aria-pressed="commentsOpen ? 'true' : 'false'" data-tool="comment" data-shelf-tool="comment"
                  @click="toggleComments">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
              <path d="M5 5h14a2 2 0 012 2v8a2 2 0 01-2 2h-6l-4 3v-3H5a2 2 0 01-2-2V7a2 2 0 012-2z" />
              <path d="M8 9.5h8M8 13h5" />
            </svg>
          </button>
          <span class="board-tooltip">评论 <kbd>C</kbd></span>
        </div>
      </div>

      <!-- Bottom right controls (PRD F-14/F-15). -->
      <div class="board-bottom-controls" data-bottom-controls>
        <div v-if="canEditMode" ref="historyBar" class="board-control-group board-history-group" role="group" aria-label="撤销重做">
          <button type="button" class="board-icon-button" data-action="undo" title="撤销（⌘Z）" aria-label="撤销"
                  :disabled="undoDisabled" @click="undo">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 7H5V3M5.2 7.1A8 8 0 1112 20" /></svg>
          </button>
          <button type="button" class="board-icon-button" data-action="redo" title="重做（⌘⇧Z）" aria-label="重做"
                  :disabled="redoDisabled" @click="redo">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 7h4V3M18.8 7.1A8 8 0 1012 20" /></svg>
          </button>
          <span class="board-group-divider" role="separator" />
        </div>
        <div class="board-control-group board-zoom-group board-zoom-menu-wrap" role="group" aria-label="缩放与平移">
          <button type="button" class="board-icon-button" :class="{ 'is-on': tool === 'hand' }" data-action="hand"
                  title="手型平移 (H)" aria-label="手型平移" :aria-pressed="tool === 'hand' ? 'true' : 'false'"
                  @click="toggleHandTool">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12V6.5a1.2 1.2 0 012.4 0V11m0-5.5a1.2 1.2 0 012.4 0V11m0-4.5a1.2 1.2 0 012.4 0v5m0-4a1.2 1.2 0 012.4 0v5.5c0 3.4-2.3 5.7-5.5 5.7-2.4 0-4-1.1-5.3-3.2l-2.3-3.5a1.2 1.2 0 011.9-1.4L8 12.5" /></svg>
          </button>
          <span class="board-group-divider" role="separator" />
          <button type="button" class="board-icon-button" data-action="zoom-out" title="缩小" aria-label="缩小" @click="zoomOut">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14" /></svg>
          </button>
          <button type="button" class="board-zoom-value" data-action="zoom-value" title="缩放"
                  :aria-expanded="zoomMenuOpen ? 'true' : 'false'" @click="zoomMenuOpen = !zoomMenuOpen">{{ percent }}</button>
          <button type="button" class="board-icon-button" data-action="zoom-in" title="放大" aria-label="放大" @click="zoomIn">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5v14" /></svg>
          </button>
          <div v-if="zoomMenuOpen" class="board-menu board-zoom-menu" role="menu" data-zoom-menu>
            <button type="button" class="board-menu-row" role="menuitem" data-action="zoom-100" @click="zoomToPercent">
              <span class="board-menu-label">缩放至 100%</span><span class="board-menu-shortcut">⌘0</span>
            </button>
            <button type="button" class="board-menu-row" role="menuitem" data-action="zoom-fit" @click="fitAll">
              <span class="board-menu-label">全览</span><span class="board-menu-shortcut">Shift+1</span>
            </button>
            <button type="button" class="board-menu-row" role="menuitem" data-action="zoom-selection"
                    :class="{ 'is-disabled': !selection.length }" :disabled="!selection.length" @click="fitSelection">
              <span class="board-menu-label">缩放到选中</span><span class="board-menu-shortcut">Shift+2</span>
            </button>
          </div>
        </div>
        <div class="board-control-group board-help-wrap" role="group" aria-label="帮助">
          <button type="button" class="board-icon-button board-help-button" data-action="help" title="帮助" aria-label="帮助"
                  :aria-expanded="helpMenuOpen ? 'true' : 'false'" @click="helpMenuOpen = !helpMenuOpen">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5" /><path d="M9.4 9.5a2.7 2.7 0 115 1.4c-.6.8-1.7 1.3-2.1 2.3-.15.4-.2.8-.2 1.2" /><circle cx="12" cy="17.2" r="0.8" /></svg>
          </button>
          <div v-if="helpMenuOpen" class="board-menu board-help-menu" role="menu" data-help-menu>
            <button type="button" class="board-menu-row" role="menuitem" data-action="shortcuts" @click="openShortcuts">快捷键</button>
          </div>
        </div>
      </div>

      <!-- Brush tool bar (PRD F-58): bottom-centred capsule with pen / highlighter / eraser,
           thickness, colour and exit. -->
      <BoardBrushToolbar v-if="canEditMode && tool === 'brush'" :settings="brushSettings"
                         @mode-change="selectBrushMode" @color-change="setBrushColor"
                         @width-change="setBrushWidth" @exit="exitBrushMode" />

      <BoardConnectorToolbar v-if="canEditMode && selectedConnector" :node="selectedConnector" :anchor="connectorAnchor"
                             :open="connectorToolbarOpen" :editable="canEditMode" :dismiss-on-escape="floatingToolbarDismissEscape"
                             :can-paste="!!clipboard && canEditMode" :has-style-clipboard="!!styleClipboard && canEditMode"
                             @close="connectorToolbarOpen = false" @update-style="onConnectorStyle"
                             @swap="swapConnectorDirection" @edit-label="openLabelEdit(selectedConnector!.localId)"
                             @action="onConnectorAction" />
      <!-- Floating toolbars of a single shape / text box / note (F-23..F-25, F-27) and of a
           multi-selection (F-28); the right-hand property sidebar is retired (F-29). -->
      <BoardObjectToolbar v-if="canEditMode && objectToolbarNode" :node="objectToolbarNode" :anchor="objectToolbarAnchor"
                          :gap="objectToolbarGap"
                          :open="objectToolbarOpen && tool === 'select' && !editingLabelId" :editable="canEditMode" :dismiss-on-escape="floatingToolbarDismissEscape"
                          @close="objectToolbarOpen = false" @update-style="applyStylePatch"
                          @change-shape="changeShapeSubtype" @more="onObjectToolbarMore" />
      <BoardSectionToolbar v-if="canEditMode && sectionToolbarNode" :node="sectionToolbarNode"
                           :anchor="sectionToolbarAnchor"
                           :open="sectionToolbarOpen && tool === 'select' && !editingLabelId && !editingSectionTitleId"
                           :editable="canEditMode" :dismiss-on-escape="floatingToolbarDismissEscape"
                           @close="sectionToolbarOpen = false" @rename="onSectionRename"
                           @update-data="onSectionUpdateData" @begin-edit="onSectionBeginEdit" @end-edit="onSectionEndEdit"
                           @more="(rect) => openToolbarMore(rect, sectionToolbarNode?.localId ?? null)" />
      <BoardMultiToolbar v-if="canEditMode && multiToolbarNodes.length >= 2" :nodes="multiToolbarNodes"
                         :anchor="multiToolbarAnchor" :open="multiToolbarOpen && !batchFormat && tool === 'select' && !editingLabelId" :editable="canEditMode"
                         :dismiss-on-escape="floatingToolbarDismissEscape"
                         @close="multiToolbarOpen = false" @group="groupSelection" @more="onMultiToolbarMore"
                         @filter="onMultiFilter" @align="onMultiAlign" @batch-format="onMultiBatchFormat" />
      <!-- Table toolbars (PRD F-54..F-56): whole table, selected cell(s), selected row / column. -->
      <BoardTableToolbar v-if="canEditMode && tableToolbarNode && !activeTableSelection" :node="tableToolbarNode"
                         :anchor="tableToolbarAnchor"
                         :open="tableToolbarOpen && tool === 'select' && !editingLabelId && !editingTextId && !tableEdit"
                         :editable="canEditMode" :dismiss-on-escape="floatingToolbarDismissEscape"
                         @close="tableToolbarOpen = false" @update-style="onTableStylePatch" @more="onTableToolbarMore" />
      <BoardTableCellToolbar v-if="canEditMode && tableToolbarNode && activeTableSelection?.kind === 'cell'"
                             :node="tableToolbarNode" :selection="activeTableSelection" :anchor="tableSelectionAnchor"
                             :open="tableSelectionToolbarOpen && tool === 'select' && !editingLabelId && !editingTextId && !tableEdit"
                             :editable="canEditMode" :dismiss-on-escape="floatingToolbarDismissEscape"
                             @close="tableSelectionToolbarOpen = false" @update-style="applyTableSelectionStyle"
                             @action="onTableBandAction" @more="onTableToolbarMore" />
      <BoardTableBandToolbar v-if="canEditMode && tableToolbarNode && activeTableSelection && activeTableSelection.kind !== 'cell'"
                             :node="tableToolbarNode" :selection="activeTableSelection" :anchor="tableSelectionAnchor"
                             :open="tableSelectionToolbarOpen && tool === 'select' && !editingLabelId && !editingTextId && !tableEdit"
                             :editable="canEditMode" :dismiss-on-escape="floatingToolbarDismissEscape"
                             @close="tableSelectionToolbarOpen = false" @action="onTableBandAction"
                             @update-style="applyTableSelectionStyle" @more="onTableToolbarMore" />

      <!-- PRD F-39: the 25-shape insert panel at a drop point or a double-clicked connector. -->
      <Teleport to="body">
        <div v-if="shapeInsert" class="board-shape-insert-host" :style="shapeInsert.style" data-shape-insert
             :data-shape-insert-mode="shapeInsert.mode">
          <BoardShapePanel @select="chooseInsertShape" />
        </div>
      </Teleport>
      <BoardContextMenu v-if="contextMenu" :model="contextMenuModel" :x="contextMenu.x" :y="contextMenu.y"
                        @select="onContextMenuSelect" @close="contextMenu = null" />
      <BoardShortcutsDrawer v-if="shortcutsOpen" @close="closeShortcuts" />
    </div>
  </div>
</template>

<style scoped>
.board-editor-body { position: relative; flex: 1; min-height: 0; display: flex; --shift-right: 0px; }
.board-editor-body.has-comments { --shift-right: 297px; }
.board-top-right, .board-bottom-controls { right: calc(16px + var(--shift-right)); }
.board-editor-canvas { flex: 1; min-width: 0; position: relative; }

/* Top left capsule (F-09). */
.board-top-left {
  position: absolute;
  left: 24px;
  top: 20px;
  z-index: 22;
  display: flex;
  align-items: center;
  gap: 10px;
  height: 44px;
  padding: 0 14px 0 8px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
}
.board-exit-button {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  cursor: pointer;
}
.board-exit-button:hover { background: #eff0f1; }
.board-exit-x { display: block; width: 16px; height: 16px; color: #2b2f36; flex: none; }
.board-top-divider { width: 1px; height: 18px; background: #dee0e3; }
.board-editor-title { font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 260px; }
.board-editor-status.board-save-status {
  position: absolute;
  left: 24px;
  bottom: 14px;
  z-index: 18;
  font-size: 12px;
  color: #8f959e;
  background: rgba(255, 255, 255, 0.72);
  padding: 2px 6px;
  border-radius: 4px;
}

/* Top right capsule (F-10/F-12/F-13). */
.board-top-right {
  position: absolute;
  right: calc(16px + var(--shift-right));
  top: 20px;
  z-index: 22;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 44px;
  padding: 0 6px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
}
.board-mode-wrap, .board-more-wrap, .board-zoom-menu-wrap, .board-help-wrap { position: relative; }
.board-mode-button {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  cursor: pointer;
}
.board-mode-button:hover { background: #eff0f1; }
.board-mode-icon { display: block; color: #2b2f36; }
.board-caret { font-size: 10px; color: #646a73; }
.board-icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #2b2f36;
  font-size: 16px;
  cursor: pointer;
}
.board-icon-button svg { display: block; }
.board-icon-button:hover { background: #eff0f1; }
.board-icon-button.is-on, .board-icon-button.is-active { background: rgba(20, 86, 240, 0.1); color: #1456f0; }
.board-icon-button:disabled { color: #bbbfc4; cursor: default; background: transparent; }
.board-icon-button:disabled:hover { background: transparent; }

/* Menus (F-10/F-13/F-15/F-17/F-18). */
.board-menu {
  position: absolute;
  z-index: 950;
  min-width: 196px;
  padding: 6px 0;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
}
.board-mode-menu { top: 48px; right: 0; width: 196px; }
.board-mode-item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  width: calc(100% - 12px);
  min-height: 52px;
  margin: 0 6px;
  padding: 8px 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f2329;
  text-align: left;
  cursor: pointer;
}
.board-mode-item:hover:not(:disabled) { background: #eff0f1; }
.board-mode-item.is-current { color: #1456f0; }
.board-mode-item.is-disabled, .board-mode-item:disabled { color: #bbbfc4; cursor: default; }
.board-check { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 20px; flex: none; color: #1456f0; font-size: 13px; line-height: 20px; }
.board-mode-text { display: flex; flex-direction: column; gap: 2px; }
.board-mode-name { font-size: 14px; font-weight: 500; }
.board-mode-desc { font-size: 12px; color: #8f959e; }
.board-mode-item.is-current .board-mode-desc { color: #1456f0; opacity: 0.8; }
.board-menu-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: calc(100% - 12px);
  height: 30px;
  margin: 0 6px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.board-menu-row:hover:not(:disabled), .board-menu-row.is-open { background: #eff0f1; }
.board-menu-row:disabled, .board-menu-row.is-disabled { color: #bbbfc4; cursor: default; }
.board-menu-label { flex: 1; white-space: nowrap; }
.board-menu-shortcut { flex: none; color: #8f959e; font-size: 12px; }
.board-menu-arrow { flex: none; display: block; color: #646a73; }
.board-menu-divider { height: 1px; margin: 5px 0; background: #dee0e3; }
.board-more-menu { top: 48px; right: 0; width: 196px; }
.board-export-row-wrap { position: relative; }
.board-export-submenu { right: 100%; top: -8px; margin-right: 2px; min-width: 176px; }

/* Export dialog (PRD F-62/F-64), a top-right popover about 370px wide. */
.board-export-dialog {
  position: absolute;
  top: 52px;
  right: 0;
  z-index: 960;
  width: 370px;
  padding: 18px 20px 16px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 10px;
  background: #fff;
  color: #1f2329;
  text-align: left;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
}
.board-export-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
.board-export-title { margin: 0; font-size: 16px; font-weight: 600; line-height: 24px; }
.board-export-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #646a73;
  cursor: pointer;
}
.board-export-close:hover { background: #eff0f1; }
.board-export-row { display: flex; align-items: center; justify-content: space-between; height: 32px; }
.board-export-label { font-size: 14px; color: #1f2329; }
.board-export-switch {
  position: relative;
  flex: none;
  width: 32px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: #d0d3d6;
  cursor: pointer;
  transition: background 0.12s ease;
}
.board-export-switch.is-on { background: #1456f0; }
.board-export-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.12s ease;
}
.board-export-switch.is-on .board-export-switch-knob { transform: translateX(14px); }
.board-export-section-title { margin: 12px 0 6px; font-size: 14px; color: #1f2329; }
.board-export-sizes { display: flex; flex-direction: column; gap: 2px; }
.board-export-size {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 40px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f2329;
  text-align: left;
  cursor: pointer;
}
.board-export-size:hover { background: #f5f6f7; }
.board-export-size.is-selected { background: #f0f5ff; }
.board-export-radio {
  position: relative;
  flex: none;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1.5px solid #bbbfc4;
  border-radius: 50%;
  background: #fff;
}
.board-export-size.is-selected .board-export-radio { border-color: #1456f0; }
.board-export-size.is-selected .board-export-radio::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #1456f0;
}
.board-export-size-name { flex: none; width: 18px; font-size: 14px; font-weight: 500; }
.board-export-size-desc { flex: 1; font-size: 12px; color: #646a73; }
.board-export-size.is-selected .board-export-size-desc { color: #1f2329; }
.board-export-limit { margin: 8px 0 0; padding: 6px 8px; border-radius: 6px; background: #fff7e6; color: #b26a00; font-size: 12px; line-height: 18px; }
.board-export-secondary { display: flex; flex-direction: column; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid #dee0e3; }
.board-export-secondary-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 34px;
  padding: 0 12px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  color: #1f2329;
  font-size: 13px;
  cursor: pointer;
}
.board-export-secondary-btn:hover:not(:disabled) { background: #f5f6f7; }
.board-export-secondary-btn:disabled { color: #bbbfc4; cursor: default; }
.board-export-tag { padding: 1px 6px; border-radius: 4px; background: #f0f1f2; color: #646a73; font-size: 11px; line-height: 16px; }
.board-export-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.board-export-btn {
  min-width: 68px;
  height: 32px;
  padding: 0 14px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  color: #1f2329;
  font-size: 14px;
  cursor: pointer;
}
.board-export-btn:hover:not(:disabled) { background: #f5f6f7; }
.board-export-btn-primary { border-color: #1456f0; background: #1456f0; color: #fff; }
.board-export-btn-primary:hover:not(:disabled) { background: #0f48cc; }
.board-export-btn:disabled { opacity: 0.6; cursor: default; }
.board-switch {
  flex: none;
  position: relative;
  width: 28px;
  height: 16px;
  border-radius: 8px;
  background: #d0d3d6;
  transition: background 0.12s ease;
}
.board-switch.is-on { background: #1456f0; }
.board-switch-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.12s ease;
}
.board-switch.is-on .board-switch-knob { transform: translateX(12px); }

/* Left shelf (F-08). */
.board-shelf {
  position: absolute;
  left: 22px;
  top: 96px;
  z-index: 21;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  width: 52px;
  padding: 5px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
}
.board-shelf-wrap { position: relative; display: flex; }
.board-shelf-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #2b2f36;
  cursor: pointer;
}
.board-shelf-button:hover { background: #eff0f1; }
.board-shelf-button.is-active, .board-shelf-button.is-on { background: rgba(20, 86, 240, 0.1); color: #1456f0; }
.board-shelf-button svg { display: block; }
.board-shelf-divider { width: 32px; height: 1px; background: #dee0e3; }
.board-tooltip {
  position: absolute;
  left: calc(100% + 10px);
  top: 50%;
  transform: translateY(-50%);
  display: none;
  align-items: center;
  gap: 8px;
  height: 36px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 6px;
  background: #fff;
  color: #1f2329;
  font-size: 14px;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: rgba(31, 35, 41, 0.08) 0 4px 12px;
  z-index: 960;
}
.board-shelf-wrap:hover > .board-tooltip, .board-shelf-wrap:focus-within > .board-tooltip { display: flex; }
.board-tooltip kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 4px;
  background: #f5f6f7;
  color: #646a73;
  font-family: inherit;
  font-size: 12px;
}

/* Bottom right controls (F-14/F-15/F-17). */
.board-bottom-controls {
  position: absolute;
  right: calc(16px + var(--shift-right));
  bottom: 16px;
  z-index: 22;
  display: flex;
  align-items: center;
  gap: 8px;
}
.board-control-group {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 38px;
  padding: 0 4px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
}
.board-control-group .board-icon-button { width: 30px; height: 30px; }
.board-group-divider { width: 1px; height: 18px; margin: 0 4px; background: #dee0e3; }
.board-zoom-value {
  min-width: 52px;
  height: 30px;
  padding: 0 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1f2329;
  font-size: 13px;
  cursor: pointer;
}
.board-zoom-value:hover { background: #eff0f1; }
.board-zoom-menu, .board-help-menu { bottom: 44px; right: 0; width: 196px; }
.board-help-menu { min-width: 120px; width: 120px; }

.board-comments { z-index: 30; }


/* Search & replace box (PRD F-11). */
.board-search-box {
  position: absolute;
  top: 68px;
  right: calc(16px + var(--shift-right));
  z-index: 950;
  width: 444px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
  overflow: hidden;
}
.board-search-head { display: flex; align-items: center; padding: 6px 16px 4px 4px; }
.board-search-input-wrap { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 5px 6px 5px 12px; }
.board-search-icon { flex: none; color: #646a73; display: block; }
.board-search-input {
  flex: 1;
  min-width: 0;
  height: 21px;
  padding: 2px;
  border: 0;
  outline: none;
  background: transparent;
  color: #1f2329;
  font-family: inherit;
  font-size: 14px;
  line-height: 21px;
}
.board-search-input::placeholder { color: #8f959e; }
.board-search-input:focus { border: 0; outline: none; box-shadow: none; }
.board-search-count { flex: none; margin-right: 8px; font-size: 12px; color: #646a73; white-space: nowrap; }
.board-search-icon-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-right: 8px;
  padding: 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #646a73;
  cursor: pointer;
}
.board-search-icon-btn:last-child { margin-right: 0; }
.board-search-replace-glyph { font-size: 13px; font-weight: 600; line-height: 1; letter-spacing: -1px; }
.board-search-icon-btn:hover, .board-search-icon-btn.is-active { background: #eff0f1; color: #1f2329; }
.board-search-divider { height: 1px; margin: 4px 0; background: rgba(31, 35, 41, 0.15); }
.board-search-replace-row { display: flex; align-items: center; gap: 6px; padding: 4px 12px 6px; }
.board-search-replace-input {
  flex: 1;
  min-width: 0;
  height: 28px;
  padding: 0 8px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 4px;
  font-family: inherit;
  font-size: 13px;
  color: #1f2329;
  outline: none;
}
.board-search-replace-btn {
  flex: none;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 4px;
  background: #1456f0;
  color: #fff;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.board-search-replace-btn:disabled { background: #f2f3f5; color: #bbbfc4; cursor: default; }
.board-search-results { padding: 0 8px 12px; max-height: 260px; overflow-y: auto; }
.board-search-result {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 36px;
  padding: 8px;
  box-sizing: border-box;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #1f2329;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}
.board-search-result:hover { background: #eff0f1; }
.board-search-result.is-current { background: rgba(51, 109, 244, 0.1); color: #336df4; }
.board-search-result-icon { flex: none; width: 18px; height: 18px; margin-right: 4px; display: inline-flex; align-items: center; justify-content: center; color: #646a73; }
.board-search-result.is-current .board-search-result-icon { color: #336df4; }
.board-search-result-text { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.board-search-result-text .is-match { font-weight: 700; color: #336df4; }

/* Batch format mode (PRD F-49). */
.board-batch-mask { position: absolute; inset: 0; z-index: 20; background: rgba(31, 35, 41, 0.35); }
.board-batch-bounds { position: absolute; inset: 0; z-index: 21; pointer-events: none; overflow: hidden; }
.board-batch-bound { position: absolute; box-sizing: border-box; border: 1px solid rgba(255, 255, 255, 0.85); pointer-events: none; }
.board-batch-bound.is-selected { border: 2px solid #4d8bff; background: rgba(77, 139, 255, 0.08); }
.board-batch-bar {
  position: absolute;
  top: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 40px;
  padding: 3px 6px;
  box-sizing: border-box;
  border: 1px solid #dee0e3;
  border-radius: 8px;
  background: #fff;
  box-shadow: rgba(31, 35, 41, 0.04) 0 8px 24px 8px, rgba(31, 35, 41, 0.04) 0 6px 12px 0, rgba(31, 35, 41, 0.06) 0 4px 8px -8px;
  color: #1f2329;
}
.board-batch-btn {
  height: 32px;
  padding: 0 10px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #1f2329;
  font-size: 13px;
  cursor: pointer;
  white-space: nowrap;
}
.board-batch-btn:hover { background: #eff0f1; }
.board-batch-divider { width: 1px; height: 20px; margin: 0 4px; background: #dee0e3; }
.board-batch-exit { padding: 0 12px; }
</style>
