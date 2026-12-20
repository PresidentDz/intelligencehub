<script setup lang="ts">
/**
 * The canvas of a board.
 *
 * The engine is loaded on demand, so the Konva code lands in its own chunk and never in the
 * main one (PRD §6.7). The component draws the canvas objects, the selection frame with its
 * eight resize handles and the rotation handle, and it reports every interaction to the
 * board editor, which owns the state and the operation log.
 *
 * What this canvas does on its own is geometry: where a press lands, which objects a
 * selection rectangle fully contains, and the box a handle drag produces. It reports the
 * result as events; it never writes to the store except for the test shell below.
 *
 * Object kinds (see `boardModel.ts`):
 * - `shape` / `text` / `group`: as before.
 * - `sticky`: a note with a coloured fill and a thin border (PRD F-6).
 * - `connector`: a line between two ends (PRD F-11). Its ends are attached to objects by
 *   `data.fromNodeId` / `data.toNodeId`; the editor recomputes and stores them when the
 *   attached object moves.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Component, CSSProperties } from 'vue'
import { loadEngine } from './boardEngine'
import { createBoardInteraction, drawOrder, handleRectAt, insideObjectBox, isLineHit, listenCanvasRelease, nearestHandleAt, resizeHandlePoints, setPressPoint, type GeometryPatch } from './boardInteraction'
import { isShapeTool, shapeGeometry } from './shapes'
import { containerKeys, sectionTitle, sectionVisual } from './boardSection'
import { connectorPortsVisible, hoverConnectableAt, isConnectableTarget } from './boardConnectorSnap'
import {
  BRUSH_HIT_EXTRA,
  ERASER_RADIUS,
  HIGHLIGHTER_OPACITY,
  defaultBrushSettings,
  freehandEffectiveWidth,
  freehandLocalPoints,
  freehandOpacity,
  freehandStrokeColor,
  type BrushPaintMode,
  type BrushSettings,
} from './boardBrush'
import {
  QUICK_CREATE_ARROW_COLOR,
  QUICK_CREATE_ARROW_STROKE_WIDTH,
  QUICK_CREATE_HOVER_RADIUS,
  canQuickCreate,
  quickCreateArrowGeometry,
  quickCreateClickDotAt,
  quickCreateDotAppearance,
  quickCreateDotPoint,
  quickCreateDotsFor,
  quickCreateHoverDotAt,
  type QuickCreateDirection,
} from './boardQuickCreate'
import { pointerDown, pointerScreen, setPointerClient, setPointerDown, setPointerScreen } from './boardViewport'
import type { SearchHighlight } from './boardSearch'
import BoardTextOverlay from './BoardTextOverlay.vue'
import BoardConnectorLabelOverlay from './BoardConnectorLabelOverlay.vue'
import BoardTableOverlay from './BoardTableOverlay.vue'
import {
  TABLE_HANDLE_RADIUS,
  tableBandHandleAt,
  tableBandHandles,
  tableCellAtWorld,
  tableLayout,
  tableRectWorldConfig,
  tableRenderModel,
  tableSelectionLocalRect,
  tableVisibleKey,
  tableWorldToLocal,
  type TableCellTarget,
  type TableSelection,
} from './boardTable'
import {
  BOARD_FONT_FAMILY,
  CONNECTOR_PORTS,
  TEXT_LINE_HEIGHT,
  CONNECTOR_LABEL_LINE_HEIGHT,
  connectorCapPointsInSpace,
  connectorCaps,
  connectorDashArray,
  connectorEnds,
  connectorGeometry,
  connectorLabelLayout,
  connectorObstacles,
  connectorPath,
  connectorRouteForTool,
  isConnectorTool,
  lineLocalEnds,
  colorWithAlpha,
  nodeBounds,
  nodeCenter,
  nodeFontSize,
  nodeHasStroke,
  nodeStrokeDashArray,
  nodeTextAlign,
  nodeTextBackground,
  nodeTextColor,
  nodeTextColorOpacity,
  nodeTextContentBox,
  nodeTextDecoration,
  nodeTextPadding,
  portPointOn,
  rectFromPoints,
  selectionBoxOf,
  stickyColorOf,
  type BoardNode,
  type BoardRect,
  type BoardTool,
  type ConnectorPort,
  type ConnectorCapCoordinateSpace,
  type Point,
  type ResizeHandle,
} from './boardModel'

const props = withDefaults(defineProps<{
  nodes: BoardNode[]
  selected?: string[]
  editable?: boolean
  tool?: BoardTool
  editingTextId?: string | null
  editingLabelId?: string | null
  editingSectionTitleId?: string | null
  scale: number
  pan: Point
  gridVisible?: boolean
  gridSize?: number
  /** The drawing revision of the board; the canvas redraws when it changes. */
  revision?: number
  /** Whether the quick create dots of a selected object are shown (PRD F-40). */
  quickCreateVisible?: boolean
  /** Editor reading mode: selection, pan and zoom only; no edits/decorations (PRD F-10). */
  readOnly?: boolean
  /** Precise selection pref: marquee takes only fully contained objects (PRD F-19). */
  preciseSelection?: boolean
  /** Show the `W X H` size tag while resizing / rotating a single object (PRD F-21). */
  showSize?: boolean
  /** Search hits: current red, the others yellow (PRD F-11). Not part of any export. */
  searchHighlights?: SearchHighlight[]
  /** The selected cell / row / column of the selected table (PRD F-54). */
  tableSelection?: TableSelection | null
  /** The table cell being edited in the DOM overlay, if any (PRD F-53). */
  tableEdit?: TableCellTarget | null
  /** The brush sub-tool and its pen / highlighter colour and thickness (PRD F-58/F-59). */
  brushSettings?: BrushSettings
  /**
   * Embedded preview (the board block in the document): the canvas stays inside the article,
   * so it never owns the keyboard, wheel or context menu. With {@link inlineEdit} it still
   * offers the in-place modifications of F-9 (resize / rotate handles, inline text, label
   * and table-cell editors); without it the preview only selects and drags (read-only or the
   * older preview behaviour).
   */
  embedded?: boolean
  /** Allow in-place modifications inside an embedded preview (PRD board-editing-presence F-9). */
  inlineEdit?: boolean
}>(), {
  selected: () => [],
  editable: true,
  tool: 'select',
  brushSettings: () => defaultBrushSettings(),
  editingTextId: null,
  editingLabelId: null,
  editingSectionTitleId: null,
  gridVisible: false,
  gridSize: 24,
  revision: 0,
  quickCreateVisible: true,
  readOnly: false,
  preciseSelection: false,
  showSize: true,
  searchHighlights: () => [],
  tableSelection: null,
  tableEdit: null,
  embedded: false,
  inlineEdit: false,
})

type LayerDirection = 'up' | 'down' | 'top' | 'bottom'
export type { LayerDirection }

const emit = defineEmits<{
  (e: 'gesture-start'): void
  (e: 'update:selected', value: string[]): void
  (e: 'create', payload: { kind: BoardTool; x: number; y: number; box?: BoardRect | null }): void
  /** A finished freehand stroke drawn with the brush or highlighter (PRD F-59). */
  (e: 'create-freehand', payload: { points: Point[]; mode: BrushPaintMode; color: string; width: number }): void
  /** The freehand strokes crossed by one eraser drag (PRD F-60). */
  (e: 'erase-freehand', localIds: string[]): void
  /** A new connection: the line starts free at `from`, or on the object `fromLocalId`. */
  (e: 'create-connector', payload: {
    from: Point
    fromLocalId: string | null
    to: Point
    toLocalId: string | null
    fromPort?: ConnectorPort | null
    toPort?: ConnectorPort | null
    lineShape?: 'straight' | 'polyline' | 'rightAngle' | 'curve'
  }): void
  (e: 'transform', payload: { localId: string; patch: GeometryPatch; items?: { localId: string; patch: GeometryPatch }[] }): void
  (e: 'preview-drag', items: { localId: string; patch: GeometryPatch }[]): void
  /** One user gesture: every change between these two events is one undo step. */
  (e: 'gesture-end'): void
  /** The in-flight gesture was interrupted by the browser (pointercancel), not released. */
  (e: 'gesture-cancel'): void
  /** The end of a connection line is attached to an object (optionally a port), or freed. */
  (e: 'attach-connector', payload: {
    connectorId: string
    end: 'from' | 'to'
    targetId: string | null
    point?: Point | null
    port?: ConnectorPort | null
  }): void
  /** A quick create dot of the selected object was clicked (PRD F-40). */
  (e: 'quick-create', payload: { localId: string; direction: QuickCreateDirection }): void
  /** A connection line was double-clicked to insert a shape into it (PRD F-39). */
  (e: 'insert-shape', payload: { connectorId: string; at: Point }): void
  /** Right click (not a right-button drag) on the canvas: world point and hit object. */
  (e: 'context-menu', payload: { client: Point; world: Point; localId: string | null }): void
  /** A drawing tool clicked an existing object and returns to the select tool (F-15). */
  (e: 'tool-change', tool: BoardTool): void
  (e: 'edit-text', localId: string): void
  (e: 'close-text'): void
  (e: 'edit-label', localId: string): void
  (e: 'close-label'): void
  (e: 'edit-section-title', localId: string): void
  (e: 'section-title-commit', payload: { localId: string; text: string }): void
  (e: 'close-section-title'): void
  (e: 'label-change', payload: { localId: string; text: string }): void
  (e: 'text-change', payload: { localId: string; text: string }): void
  (e: 'resize-text', payload: { localId: string; height: number }): void
  (e: 'view-change', payload: { scale: number; pan: Point }): void
  (e: 'composing', value: boolean): void
  (e: 'group-selection'): void
  (e: 'ungroup-selection'): void
  (e: 'layer', direction: LayerDirection): void
  /** A click (no drag) on a cell of the already selected table. */
  (e: 'table-select-cell', payload: { localId: string; r: number; c: number; shift: boolean }): void
  /** A row / column selection dot was pressed or dragged over rows / columns. */
  (e: 'table-select-band', payload: { localId: string; axis: 'row' | 'col'; index: number; shift: boolean; phase: 'start' | 'move' }): void
  (e: 'table-edit-cell', payload: { localId: string; r: number; c: number }): void
  (e: 'table-cell-change', payload: { localId: string; r: number; c: number; text: string }): void
  (e: 'close-table-edit'): void
  (e: 'table-limit'): void
}>()

/**
 * The engine components, null until the chunk has loaded.
 */
const VStage = shallowRef<Component | null>(null)
const VLayer = shallowRef<Component | null>(null)
const VGroup = shallowRef<Component | null>(null)
const VRect = shallowRef<Component | null>(null)
const VEllipse = shallowRef<Component | null>(null)
const VLine = shallowRef<Component | null>(null)
const VText = shallowRef<Component | null>(null)
const VCircle = shallowRef<Component | null>(null)
/**
 * Why the components are assigned here and not through `defineAsyncComponent`: Konva sizes
 * a stage when it is created from its placeholder. This component mounts once the engine
 * arrives, so the stage is created in the canvas that has already been measured, and the
 * drawing is always at the size of the box it is drawn in.
 */
void loadEngine().then((loaded) => {
  VStage.value = loaded.Stage
  VLayer.value = loaded.Layer
  VGroup.value = loaded.Group
  VRect.value = loaded.Rect
  VEllipse.value = loaded.Ellipse
  VLine.value = loaded.Line
  VText.value = loaded.Text
  VCircle.value = loaded.Circle
})

const ROTATE_HANDLE_OFFSET = 26
const HANDLE_SIZE = 9
/** The tolerance around a handle's point, in screen pixels (half a handle plus a few). */
const HANDLE_TOLERANCE = HANDLE_SIZE / 2 + 4

const root = ref<HTMLElement>()
const stageRefName = `board-stage-${Math.random().toString(36).slice(2)}`
/**
 * The Konva stages by the ref name of the `<VStage>` that rendered them. The name is per
 * mount, so the stage of a document preview or an earlier editor mount is never picked.
 */
const stagesByName: Record<string, any> = {}
function rememberStage(instance: any) {
  stagesByName[stageRefName] = instance?.getStage?.() ?? instance?.stage ?? null
  // A mounted canvas answers its stage to the unit test of the press path (the template's
  // `<VStage>` cannot be built in Node, so the test mounts the script alone and takes the
  // stage the handlers read from here; DEV only, the editor does not use this).
  if (import.meta.env?.DEV) {
    ;(globalThis as unknown as { __boardStageMounts?: Map<string, any> }).__boardStageMounts?.set(stageRefName, stagesByName[stageRefName])
  }
}
const width = ref(0)
const height = ref(0)

/** True when the canvas may change objects (edit mode of an editable board or F-9 preview). */
const interactiveEdit = computed(() => props.editable && !props.readOnly && (!props.embedded || props.inlineEdit))
/** One press that returns a drawing tool to select reads the new tool synchronously. */
let toolOverride: BoardTool | null = null

const interaction = createBoardInteraction({
  // The canvas owns its press and its release; see `listenCanvasRelease`.
  canvas: stageRefName,
  nodes: () => props.nodes,
  // Reading mode still allows selection, marquee, pan and zoom; edits are blocked by
  // `readOnly`. A preview block (editable false, not readOnly) stays non-interactive.
  editable: () => props.editable || props.readOnly,
  readOnly: () => props.readOnly || !props.editable,
  preciseSelection: () => !!props.preciseSelection,
  tool: () => toolOverride ?? props.tool,
  scale: () => props.scale,
  pan: () => props.pan,
  selected: () => props.selected,
  setSelection: (next) => emit('update:selected', [...next]),
  pointer: () => pointerScreen(),
  // The stage's own screen pixels: the stable frame a pan's delta is read in (F-02).
  screenPoint: () => pointerScreen(),
  emitTransform: (payload) => emit('transform', payload),
  previewDrag: (items) => emit('preview-drag', items),
  startDrag: (payload) => {
    lastDragStart = payload
    // A move that is a resize is not a move: its press forgets the drag it started (D1).
    if (!payload) lastGestureKind = null
  },
  emitGestureStart: () => {
    // The step a move opens (see `emitMoveStart` below as well).
    lastGestureKind = 'move'
    emit('gesture-start')
  },
  emitGestureEnd: () => {
    // The gesture that just ended; a press that closes it before its own gesture opens
    // has nothing of it left (D1).
    lastGestureKind = null
    emit('gesture-end')
  },
  emitCreate: (kind, at, box) => emit('create', { kind, x: at.x, y: at.y, box: box ?? null }),
  emitCreateConnector: (payload) => emit('create-connector', { ...payload, lineShape: connectorRouteForTool(props.tool) }),
  emitAttachConnector: (payload) => emit('attach-connector', payload),
  brush: () => props.brushSettings,
  emitCreateFreehand: (payload) => emit('create-freehand', payload),
  emitEraseFreehand: (localIds) => emit('erase-freehand', localIds),
  emitViewChange: (payload) => emit('view-change', payload),
  // The move step starts with the press (no change until the pointer really moves), so a
  // plain click does not leave an empty undo step.
  emitMoveStart: () => {
    lastGestureKind = 'move'
    emit('gesture-start')
  },
  // The gesture of a press on a shape starts at its press and ends with the pointer
  // release; its changes may arrive after a short pause, so they are not closed at once.
  delaySteps: () => true,
  pointerHeld: () => (pressedByNative() || nativePress()) && pointerDown(),
})
const {
  selected: liveSelection,
  selectedNodes,
  selectionBounds,
  multipleSelection,
  marquee,
  pendingLine,
  pendingSnap,
  pendingShape,
  pendingTable,
  pendingSection,
  pendingStroke,
  erasedIds,
  eraserPointer,
  resizableNode,
  rotatableNode,
} = interaction

watch(() => props.selected.join(','), () => interaction.watchSelection())

/** The order the objects layer is in, as the watch below last put it. */
let drawnOrder = ''
watch(
  // The whole list: a board read again gives its rows new keys with the same z, so the order
  // of the keys is what says the layer was drawn again and has to be put in order.
  () => props.nodes.map((node) => `${node.localId}:${node.zIndex}`).join(','),
  (order) => {
    // `post`: the layer's children of this read exist by then; a canvas that drew again in the
    // meantime (a child of a row that was not drawn yet) is put in order by the next watch.
    nextTick(() => {
      if (drawnOrder !== order) putInDrawOrder()
    })
  },
  { flush: 'post' },
)

/**
 * The Konva stage of this mounted canvas. A template ref named `stageRef` is shared by
 * every mount of the component (the document preview and the editor, and a later mount),
 * so each mount registers its stage under a name of its own.
 */
function stageNode(): any {
  return stagesByName[stageRefName] ?? null
}

onBeforeUnmount(() => {
  delete stagesByName[stageRefName]
})

/**
 * The objects layer of this canvas, in the rows' `zIndex` order. Konva draws the children of a
 * layer in the order they were added to it, and a list that changes order does not move a
 * child: the children of the objects layer are put in `zIndex` order here (AC-18: a board read
 * again sends its rows in row order, and the object sent to the bottom would be drawn on top).
 * `moveToTop` in that order gives every child the place the rows give it; a layer already in
 * that order is left alone. Runs after the canvas draws (the children of a reload exist by
 * then), never during it.
 */
function putInDrawOrder() {
  const stage = stageNode()
  const objects = stage?.getLayers?.()
    .find((layer: any) => layer.getAttr?.('name') === 'objects')
  if (!objects) return
  const children = objects.getChildren()
  // The object a child draws: Konva numbers a child as the list does (`index`), and the list
  // is in row order (see `nodes`).
  const rows = props.nodes
  const rank = new Map(nodes.value.map((node, index) => [node.localId, index]))
  const placed = [...children].sort((a: any, b: any) => {
    const nodeA = rows[children.indexOf(a)]
    const nodeB = rows[children.indexOf(b)]
    if (!nodeA || !nodeB) return 0
    return (rank.get(nodeA.localId) ?? 0) - (rank.get(nodeB.localId) ?? 0)
  })
  ;(window as any).__S1o = ((window as any).__S1o ?? 0) + 1
  if (placed.every((child: any, index: number) => children[index] === child)) {
    drawnOrder = placed.map((child: any) => String(child.getAttr?.('key') ?? '')).join(',')
    return
  }
  placed.forEach((child: any) => child.moveToTop())
  objects.batchDraw()
  drawnOrder = placed.map((child: any) => String(child.getAttr?.('key') ?? '')).join(',')
}


/**
 * The world point of an event of this canvas, in the frame the stored objects are in. The
 * stage's content box (the canvas, in its on-page size, for a zoomed browser page) is
 * subtracted from the page point, and the stage's transform — its scale and its pan — is
 * undone. `offsetX` is the page point in the frame of the element the event names; a
 * listener on an ancestor root names the root while the point belongs to the canvas, so
 * there the page point minus the content box is used. One conversion only: a world point is
 * never compared with page coordinates anywhere else (D1).
 */
/**
 * The page point of an event in the stage's own pixels: the content box minus the box's place,
 * corrected for a zoomed browser page. This is the frame Konva's pointer (`getPointerPosition`)
 * and its hit tests use; the world frame is that point through the stage transform (see
 * `worldFromNative`). The two differ by the stage's pan and scale: writing a world point as the
 * stage's pointer puts every press and move at the wrong place as soon as the stage is panned
 * (se handle missed, hover over the object instead of the handle, D1).
 */
function stageFromNative(event: MouseEvent): Point | null {
  const stage = stageNode()
  const content = stage?.content as HTMLElement | null | undefined
  if (!stage || !content) return null
  const rect = content.getBoundingClientRect()
  // The page point minus the content box, corrected for a CSS-scaled canvas (a zoomed page
  // lays the canvas out at another size than its backing store). This is the frame Konva's
  // hit tests use; the world frame is this point through the stage transform (D1).
  const inContent = { x: event.clientX - rect.left, y: event.clientY - rect.top }
  const width = content.clientWidth || rect.width || 1
  const height = content.clientHeight || rect.height || 1
  const pointer = {
    x: inContent.x / (rect.width / width),
    y: inContent.y / (rect.height / height),
  }
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return null
  return pointer
}

/**
 * The page point of an event, from the event itself rather than from Konva's pointer: a
 * `pointermove` and the compatibility `mousemove` that follows it carry the same page point,
 * while Konva forwards the browser's event on the content of every stage and replaces its
 * `clientX/Y` with the stage's own `offsetX/Y` (a point in the content of the stage the
 * forwarder belongs to). Only a content-forwarded event has an `offsetX` that names a point
 * other than its `clientX`; a native event's own point is the page point.
 */
function pagePointOf(event: MouseEvent): Point {
  const own = event.target as HTMLElement | null
  const forwarded = own && own.classList?.contains('konvajs-content') && Math.abs(event.offsetX - event.clientX) > 0.75
  if (!forwarded) return { x: event.clientX, y: event.clientY }
  const rect = own.getBoundingClientRect()
  const width = own.clientWidth || rect.width || 1
  const height = own.clientHeight || rect.height || 1
  return { x: rect.left + event.offsetX * (rect.width / width), y: rect.top + event.offsetY * (rect.height / height) }
}

function worldFromNative(event: MouseEvent, allowOutside = false): Point | null {
  const stage = stageNode()
  const content = stage?.content as HTMLElement | null | undefined
  if (!stage || !content) return null
  // Konva re-dispatches a move on the window of every stage: the content element under the
  // pointer is not necessarily this canvas's. The content that holds the point is the one
  // the page point is measured in.
  const page = pagePointOf(event)
  const rect = content.getBoundingClientRect()
  const overThis = page.x >= rect.left && page.x <= rect.right && page.y >= rect.top && page.y <= rect.bottom
  setPointerClient({ x: event.clientX, y: event.clientY })
  // An embedded preview keeps following a drag that leaves its small box (the pointer is
  // captured by the page, not by the stage: the world point is still this stage's inverse
  // transform of the page point). The full screen editor and idle hover keep the check.
  if (!overThis && !allowOutside) return null
  const width = content.clientWidth || rect.width || 1
  const height = content.clientHeight || rect.height || 1
  const pointer = { x: (page.x - rect.left) / (rect.width / width), y: (page.y - rect.top) / (rect.height / height) }
  if (!Number.isFinite(pointer.x) || !Number.isFinite(pointer.y)) return null
  // One source for every event on this canvas: the page point minus the content box. A press
  // can enter through both `pointerdown` and Konva's synthesized `mousedown`, and their
  // `offsetX` differs (a repeat may carry the point relative to another element): the client
  // point is the one both carry, and it is the frame the stage's own pointer uses.
  const at = stage.getAbsoluteTransform().copy().invert().point(pointer)
  if (!at || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return null
  return { x: Number(at.x), y: Number(at.y) }
}

const stageConfig = computed(() => ({
  // No Konva drag-and-drop: the pointer press is heard natively (see `onEmptyPress`), and a
  // shape's own press would otherwise start a second drag of the same Konva group.
  draggable: false,
  width: width.value,
  // Konva batches the DOM events of a stage in a microtask, and vue-konva rebuilds a
  // Konva object before that. This canvas keeps its events synchronous, so a press and the
  // objects it was made on are always the ones the user saw.
  eventBatchFunc: (callback: () => void) => callback(),
  // A press on empty canvas. (A press on a shape is caught by the shape's own handler in
  // `groupConfig`; this one only sees the events no shape took.)
  // A move only records the pointer. `onStageMouseMoveNative` drives the gesture: Konva
  // reports every move of a press to the stage even when a node handled it, and letting
  // both run would end the gesture (see the `none` steps of the first handler).
  onMousemove: (event: any) => onStageMove(event),
  height: height.value,
  x: props.pan.x,
  y: props.pan.y,
  scaleX: props.scale,
  scaleY: props.scale,
}))

/** Dot grid (PRD F-22): 50 world-unit spacing, dots 3.4 world units across, #BFC2C7. */
const GRID_SPACING_WORLD = 50
const GRID_DOT_RADIUS_WORLD = 1.7
const GRID_DOT_COLOR = '#BFC2C7'
const gridStyle = computed(() => {
  if (!props.gridVisible) return {}
  const spacing = GRID_SPACING_WORLD * props.scale
  const radius = Math.max(0.5, GRID_DOT_RADIUS_WORLD * props.scale)
  return {
    backgroundImage: `radial-gradient(circle, ${GRID_DOT_COLOR} ${radius}px, transparent ${radius + 0.5}px)`,
    backgroundSize: `${spacing}px ${spacing}px`,
    backgroundPosition: `${props.pan.x}px ${props.pan.y}px`,
  }
})

const stageStyle = computed(() => ({
  width: `${width.value}px`,
  height: `${height.value}px`,
}))

const editingNode = computed(() => {
  if (!props.editingTextId) return null
  return props.nodes.find((node) => node.localId === props.editingTextId) ?? null
})

/** Inline title editor of a section (PRD F-5): single line, Enter / blur commit, Esc cancel. */
const sectionTitleDraft = ref('')
let sectionTitleCancelled = false
const sectionTitleEditNode = computed(() => {
  if (!props.editingSectionTitleId) return null
  const node = props.nodes.find((item) => item.localId === props.editingSectionTitleId) ?? null
  return node && node.type === 'section' ? node : null
})
const sectionTitleInput = ref<HTMLInputElement | null>(null)
watch(() => props.editingSectionTitleId, async (id) => {
  const node = id ? props.nodes.find((item) => item.localId === id) ?? null : null
  if (!node || node.type !== 'section') {
    sectionTitleDraft.value = ''
    return
  }
  sectionTitleDraft.value = sectionTitle(node)
  sectionTitleCancelled = false
  await nextTick()
  sectionTitleInput.value?.focus()
  sectionTitleInput.value?.select()
})
const sectionTitleEditorStyle = computed<CSSProperties>(() => {
  const node = sectionTitleEditNode.value
  if (!node) return {}
  const visual = sectionVisual(node)
  const width = Math.max(120, Math.round(visual.capsule.width * props.scale))
  const height = Math.round(visual.capsule.height * props.scale)
  return {
    left: `${visual.capsule.x * props.scale + props.pan.x}px`,
    top: `${visual.capsule.y * props.scale + props.pan.y}px`,
    width: `${width}px`,
    height: `${Math.max(20, height)}px`,
    fontSize: `${Math.max(10, Math.round(12 * props.scale))}px`,
  }
})
function commitSectionTitle() {
  if (sectionTitleCancelled) return
  const node = sectionTitleEditNode.value
  if (!node) return
  sectionTitleCancelled = true
  emit('section-title-commit', { localId: node.localId, text: sectionTitleDraft.value })
  emit('close-section-title')
}
function cancelSectionTitle() {
  sectionTitleCancelled = true
  emit('close-section-title')
}

const editLabelNode = computed(() => {
  if (!props.editingLabelId) return null
  const node = props.nodes.find((item) => item.localId === props.editingLabelId) ?? null
  return node && node.type === 'connector' ? node : null
})

/**
 * The objects in the order they are drawn (`drawOrder`): a board read again sends its rows in
 * row order, so an object sent to the bottom would be drawn on top after a reload (AC-18).
 *
 * Sections draw as a unit: a section frame (background + title capsule) is drawn at its own
 * place among the top-level objects, and its descendants are drawn right after it, so a
 * child is always above its section background (PRD F-4 / F-13).
 */
const nodes = computed(() => {
  const ordered = drawOrder(props.nodes)
  if (!ordered.some((node) => node.type === 'section')) return ordered
  const byId = new Map(ordered.map((node) => [node.localId, node]))
  const childrenOf = (parent: BoardNode) => {
    const keys = containerKeys(parent)
    return ordered.filter((node) => node.parentId != null && keys.includes(node.parentId) && node.localId !== parent.localId)
  }
  const used = new Set<string>()
  const out: BoardNode[] = []
  const visit = (node: BoardNode) => {
    if (used.has(node.localId)) return
    const current = byId.get(node.localId) ?? node
    used.add(current.localId)
    out.push(current)
    if (current.type === 'section' || current.type === 'group') {
      for (const child of childrenOf(current)) visit(child)
    }
  }
  for (const node of ordered) if (node.parentId == null) visit(node)
  for (const node of ordered) if (!used.has(node.localId)) visit(node)
  return out
})

/**
 * The obstacle boxes of the current board for connector routing (E12). Read in the render
 * of every connector geometry call, so moving / resizing / rotating an object re-plans the
 * affected routes immediately (also while a drag preview is in flight).
 */
const connectorRoutingObstacles = computed(() => connectorObstacles(props.nodes))
function connectorGeometryFor(n: BoardNode) {
  return connectorGeometry(n, connectorRoutingObstacles.value)
}
function connectorLabelFor(n: BoardNode) {
  return connectorLabelLayout(n, connectorRoutingObstacles.value)
}

function outlineConfig(n: BoardNode, multi = false) {
  const box = nodeBounds(n)
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    stroke: multi ? '#436FF6' : '#3370ff',
    strokeWidth: 1 / props.scale,
    // A multi-selection draws a thin solid blue sub-frame around every object (PRD F-28);
    // a selected section has a solid blue frame and no rotation handle (PRD F-7).
    dash: multi || n.type === 'section' ? undefined : [4 / props.scale, 3 / props.scale],
    // A connection line and a drawn line have no box of their own: their ends are their
    // handles, so the frame and its eight squares would only be in the way of the line.
    visible: n.type !== 'connector' && n.subtype !== 'line',
    listening: false,
  }
}

/** True when the selection is one drawn line (its two ends are its handles). */
const singleLineShape = computed(() =>
  selectedNodes.value.length === 1 && selectedNodes.value[0].subtype === 'line')

/** True when the selection is nothing but connection lines. */
const onlyConnectors = computed(() =>
  selectedNodes.value.length > 0 && selectedNodes.value.every((node) => node.type === 'connector'))

/** Selected connection lines get their own blue highlight and endpoint handles. */
const selectedConnectorNodes = computed(() =>
  selectedNodes.value.filter((node) => node.type === 'connector'))

/** The object the pointer is over (its connection points are shown, PRD F-38). */
const hoveredId = ref<string | null>(null)

/** The four connection points of the hovered / selected objects (PRD F-38). */
const connectorPortDots = computed(() => {
  if (!interactiveEdit.value || props.editingTextId) return []
  // Only in a connection-line context (E11): a connection-line tool is armed, or a line is
  // being drawn / its end dragged. In select mode the resize handles and quick create dots
  // are shown instead, so the ports never overlap the mid-edge handles.
  if (!connectorPortsVisible(props.tool, interaction.interaction.value.kind)) return []
  const ids = new Set<string>()
  const targets: BoardNode[] = []
  const add = (node: BoardNode | undefined | null) => {
    if (!node || !isConnectableTarget(node) || ids.has(node.localId)) return
    ids.add(node.localId)
    targets.push(node)
  }
  if (hoveredId.value) {
    const hovered = props.nodes.find((node) => node.localId === hoveredId.value)
    if (hovered) add(hovered)
  }
  for (const node of selectedNodes.value) add(node)
  return targets.flatMap((node) => CONNECTOR_PORTS.map((port) => ({
    localId: node.localId,
    port,
    ...portPointOn(node, port),
  })))
})

function connectorPortDotConfig(dot: { localId: string; port: ConnectorPort; x: number; y: number }) {
  return {
    x: dot.x,
    y: dot.y,
    radius: 4 / props.scale,
    fill: '#ffffff',
    stroke: '#3370ff',
    strokeWidth: 1.5 / props.scale,
    listening: false,
    name: `connector-port-${dot.localId}-${dot.port}`,
  }
}

/** The blue ring on the connection point a dragged end snaps to (PRD F-38). */
const snapRingConfig = computed(() => {
  const snap = pendingSnap.value
  if (!snap) return null
  return {
    x: snap.x,
    y: snap.y,
    radius: 8 / props.scale,
    fill: 'rgba(51, 112, 255, 0.12)',
    stroke: '#3370ff',
    strokeWidth: 2 / props.scale,
    listening: false,
    name: 'connector-snap-ring',
  }
})

/** The `W X H` tag while a single object is resized / rotated (PRD F-21). */
const sizeTag = computed(() => {
  if (!props.showSize || !interactiveEdit.value) return null
  const state = interaction.interaction.value
  if (state.kind !== 'resize' && state.kind !== 'rotate') return null
  if (selectedNodes.value.length !== 1) return null
  const node = selectedNodes.value[0]
  if (node.type === 'connector' || node.type === 'group' || node.subtype === 'line') return null
  const box = selectionBounds.value ?? nodeBounds(node)
  return {
    text: `${Math.round(node.width)} X ${Math.round(node.height)}`,
    style: {
      left: `${(box.x + box.width) * props.scale + props.pan.x + 6}px`,
      top: `${(box.y + box.height) * props.scale + props.pan.y + 6}px`,
    },
  }
})

/** The single selected object that shows quick create dots, if any (PRD F-40). */
const quickCreateNode = computed<BoardNode | null>(() => {
  if (!interactiveEdit.value || !props.quickCreateVisible) return null
  if (props.editingTextId || props.editingLabelId) return null
  if (props.tool !== 'select') return null
  if (selectedNodes.value.length !== 1) return null
  const node = selectedNodes.value[0]
  return canQuickCreate(node) ? node : null
})

const quickCreateDots = computed(() => {
  const node = quickCreateNode.value
  if (!node) return []
  return quickCreateDotsFor(node, props.scale)
})

/** The world point of the last move over the canvas, for the quick create hover state. */
const quickHoverWorld = ref<Point | null>(null)
/** The quick create dot the pointer currently hovers (Feishu parity), if any. */
const quickHoverDirection = ref<QuickCreateDirection | null>(null)

function updateQuickHover(world: Point | null) {
  quickHoverWorld.value = world
  const node = quickCreateNode.value
  if (!world || !node || props.editingTextId || props.editingLabelId || props.tableEdit) {
    quickHoverDirection.value = null
    return
  }
  quickHoverDirection.value = quickCreateHoverDotAt(node, world, props.scale, quickHoverDirection.value)
}

/**
 * The hovered quick create direction, revalidated against the node and pointer so a
 * selection change or a zoom never leaves a stale hover button on screen.
 */
const quickCreateHoveredDirection = computed<QuickCreateDirection | null>(() => {
  const node = quickCreateNode.value
  const world = quickHoverWorld.value
  const direction = quickHoverDirection.value
  if (!node || !world || !direction) return null
  if (props.editingTextId || props.editingLabelId || props.tableEdit) return null
  const dot = quickCreateDotPoint(node, direction, props.scale)
  const tolerance = QUICK_CREATE_HOVER_RADIUS / (props.scale > 0 ? props.scale : 1)
  if (Math.hypot(world.x - dot.x, world.y - dot.y) > tolerance + 1e-9) return null
  return direction
})

function onStageMouseLeave() {
  hoveredId.value = null
  updateQuickHover(null)
}

function quickCreateDotConfig(dot: { direction: QuickCreateDirection; x: number; y: number }) {
  const hovered = quickCreateHoveredDirection.value === dot.direction
  const look = quickCreateDotAppearance(dot.direction, hovered)
  return {
    x: dot.x,
    y: dot.y,
    radius: look.radius / props.scale,
    fill: look.fill,
    stroke: undefined,
    strokeWidth: 0,
    listening: false,
    name: `quick-create-${dot.direction}`,
  }
}

function quickCreateArrowConfig(dot: { direction: QuickCreateDirection; x: number; y: number }, part: 'shaft' | 'head') {
  const geometry = quickCreateArrowGeometry(
    { x: dot.x, y: dot.y },
    dot.direction,
    props.scale,
    quickCreateNode.value?.rotation ?? 0,
  )
  return {
    points: part === 'shaft' ? geometry.shaft : geometry.head,
    stroke: QUICK_CREATE_ARROW_COLOR,
    strokeWidth: QUICK_CREATE_ARROW_STROKE_WIDTH / props.scale,
    lineCap: 'round',
    lineJoin: 'round',
    listening: false,
    name: `quick-create-arrow-${dot.direction}-${part}`,
  }
}

/** The style of the pointer over the canvas. */
const ERASER_CURSOR = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M5 14.5l7.5-8.5 6.5 5.5-7.5 8.5H7.5z" fill="#FFD6E7" stroke="#E5528F" stroke-width="1.6" stroke-linejoin="round"/><path d="M5 14.5l5.5 4.5" fill="none" stroke="#E5528F" stroke-width="1.6"/></svg>')}") 4 19, crosshair`
const cursorStyle = computed(() => {
  if (interaction.spaceDown.value || props.tool === 'hand') return 'grab'
  if (props.tool === 'brush') {
    if (props.brushSettings?.mode === 'eraser') return ERASER_CURSOR
    return 'crosshair'
  }
  if (props.tool !== 'select') return 'crosshair'
  if (quickCreateHoveredDirection.value) return 'pointer'
  return 'default'
})

/** The stroke being drawn with the pen / highlighter, drawn above the objects (F-59). */
const pendingStrokeLine = computed(() => {
  const stroke = pendingStroke.value
  if (!stroke || stroke.points.length < 2) return null
  const visualWidth = stroke.width * (stroke.mode === 'highlighter' ? 2 : 1)
  return {
    points: stroke.points.flatMap((point) => [point.x, point.y]),
    stroke: stroke.color,
    strokeWidth: visualWidth,
    opacity: stroke.mode === 'highlighter' ? HIGHLIGHTER_OPACITY : 1,
    lineCap: 'round',
    lineJoin: 'round',
    listening: false,
    name: 'pending-stroke',
  }
})

const pendingStrokeDot = computed(() => {
  const stroke = pendingStroke.value
  if (!stroke || stroke.points.length !== 1) return null
  const visualWidth = stroke.width * (stroke.mode === 'highlighter' ? 2 : 1)
  const point = stroke.points[0]
  return {
    x: point.x,
    y: point.y,
    radius: Math.max(0.5, visualWidth / 2),
    fill: stroke.color,
    opacity: stroke.mode === 'highlighter' ? HIGHLIGHTER_OPACITY : 1,
    listening: false,
    name: 'pending-stroke-dot',
  }
})

/** The circle around the pointer while the eraser sub-tool is armed (F-60). */
const eraserRingConfig = computed(() => {
  const at = eraserPointer.value
  if (!at) return null
  return {
    x: at.x,
    y: at.y,
    radius: ERASER_RADIUS / Math.max(0.01, props.scale),
    fill: 'rgba(245, 74, 69, 0.06)',
    stroke: '#E5528F',
    strokeWidth: 1.5 / Math.max(0.01, props.scale),
    listening: false,
    name: 'eraser-ring',
  }
})

const marqueeConfig = computed(() => {
  const box = marquee.value
  if (!box) return {}
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    fill: 'rgba(51, 112, 255, 0.08)',
    stroke: '#3370ff',
    strokeWidth: 1 / props.scale,
    dash: [4 / props.scale, 3 / props.scale],
    listening: false,
    name: 'marquee',
  }
})

const pendingLineConfig = computed(() => {
  const line = pendingLine.value
  if (!line) return {}
  return {
    points: [line.from.x, line.from.y, line.to.x, line.to.y],
    stroke: '#3370ff',
    strokeWidth: 1.5 / props.scale,
    dash: [5 / props.scale, 3 / props.scale],
    lineCap: 'round',
    listening: false,
    name: 'pending-connector',
  }
})

const handleSize = computed(() => HANDLE_SIZE / props.scale)
const handleStroke = computed(() => 1.5 / props.scale)

/** The objects a group contains, linked by its row (or the negated client id before that). */
function groupMembersOf(localId: string) {
  const group = props.nodes.find((node) => node.localId === localId)
  if (!group) return []
  const keys = [group.serverId, group.tempId != null && group.tempId < 0 ? -group.tempId : group.tempId]
    .filter((key): key is number => typeof key === 'number')
  return props.nodes
    .filter((node) => node.localId !== localId && node.parentId != null && keys.includes(node.parentId))
    .map((node) => ({ localId: node.localId, type: node.type, x: node.x, y: node.y, width: node.width, height: node.height }))
}

/** The frame around several objects: they share one box around all of them. */
const selectionFrameConfig = computed(() => {
  if (!multipleSelection.value || onlyConnectors.value) return {}
  const box = selectionBounds.value
  if (!box) return {}
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    stroke: '#436FF6',
    strokeWidth: 1 / props.scale,
    // The outer frame of a multi-selection is a solid blue box (PRD F-28).
    dash: undefined,
    listening: false,
  }
})

function rotateAround(point: Point, center: Point, degree: number): Point {
  const rad = (degree * Math.PI) / 180
  const dx = point.x - center.x
  const dy = point.y - center.y
  return { x: center.x + dx * Math.cos(rad) - dy * Math.sin(rad), y: center.y + dx * Math.sin(rad) + dy * Math.cos(rad) }
}

/**
 * The resize handles of a single object or the frame around a group. A rotated object is
 * dragged by the handles of its unrotated box, which is drawn rotated with the object.
 */
const resizeHandles = computed(() => onlyConnectors.value ? [] : resizeHandlePoints(
  selectedNodes.value,
  selectionBounds.value,
  // A single rotated object's handles sit on its own (unrotated) box, turned by its rotation
  // in `resizeHandlePoints`; `nodeBounds` would already be the rotated bounding box.
  (node) => ({ x: node.x, y: node.y, width: node.width, height: node.height }),
  (node) => nodeCenter(node),
))

const rotateHandlePosition = computed(() => {
  if (!interactiveEdit.value || props.tool !== 'select') return null
  if (onlyConnectors.value || singleLineShape.value) return null
  const box = selectionBounds.value
  if (!box) return null
  const nodes = selectedNodes.value
  // A locked object shows no rotation handle either (AC-32).
  if (nodes[0]?.data?.locked) return null
  // A section cannot rotate (PRD F-7): no rotation handle is shown.
  if (nodes.some((node) => node.type === 'section')) return null
  // The rotation handle sits outside the bottom-left corner for single and multiple
  // selections alike (PRD §3.3 / F-28; 飞书实测位置), clear of the floating toolbar above
  // the selection.
  const reach = ROTATE_HANDLE_OFFSET / Math.SQRT2 / props.scale
  if (!multipleSelection.value && nodes[0] && nodes[0].type !== 'group') {
    const corner = { x: nodes[0].x - reach, y: nodes[0].y + nodes[0].height + reach }
    return nodes[0].rotation ? rotateAround(corner, nodeCenter(nodes[0]), nodes[0].rotation) : corner
  }
  return { x: box.x - reach, y: box.y + box.height + reach }
})

/** The dot on the end of a drawn line; dragging it moves that end. */
function lineEndHandleConfig(point: { handle: ResizeHandle; x: number; y: number }) {
  const size = HANDLE_SIZE / props.scale
  // The dot of the end that was picked last is filled: the pick is visible, and a second
  // press on it releases the selection.
  const picked = interaction.activeLineEnd.value
  const node = resizableNode()
  const isPicked = !!picked && !!node && picked.localId === node.localId
    && picked.index === (point.handle === 'se' ? 1 : 0)
  return {
    x: point.x,
    y: point.y,
    radius: size / 2,
    fill: isPicked ? '#3370ff' : '#ffffff',
    stroke: '#3370ff',
    strokeWidth: handleStroke.value,
    visible: interactiveEdit.value && props.tool === 'select',
    listening: interactiveEdit.value && props.tool === 'select',
    name: `handle-${point.handle}`,
    hitStrokeWidth: 0,
    onMousedown: (event: any) =>
      interaction.onHandleMouseDown(point.handle, resizableNode()?.localId ?? '', resolvedEvent(event)),
  }
}

function handleConfigAt(point: { handle: ResizeHandle; x: number; y: number }) {
  const target = resizableNode()
  const size = handleSize.value
  return {
    // The rect is centred on the point `resizeHandles` reports (the object's corner) and
    // turns around that point when the object is rotated; see `handleRectAt` (E11).
    ...handleRectAt(point, size),
    // Konva only lets a filled shape take a press: a shape without a fill is hit by its
    // stroke alone, so a press on the drawn centre of the handle would miss it (D1: only
    // presses within half a handle of the edge started a resize). The fill is white like the
    // handle's interior and is painted over the object's edge like the old transparent one.
    fill: '#ffffff',
    stroke: '#3370ff',
    strokeWidth: handleStroke.value,
    cornerRadius: 2 / props.scale,
    rotation: target?.rotation ?? 0,
    // A selected line's handles are not drawn: its ends are the handles (see the ends below).
    visible: interactiveEdit.value && props.tool === 'select' && target?.type !== 'connector',
    // The mid-edge handles of a very thin freehand stroke sit on the stroke itself; a press
    // there belongs to the stroke (drag to move), so they take no press of their own.
    listening: interactiveEdit.value && props.tool === 'select' && !thinFreehandHandle(point.handle),
    name: `handle-${point.handle}`,
    hitStrokeWidth: 0,
    onMousedown: (event: any) => {
      return interaction.onHandleMouseDown(point.handle, resizableNode()?.localId ?? '', resolvedEvent(event))
    },
  }
}

const rotateStemConfig = computed(() => {
  const box = selectionBounds.value
  const point = rotateHandlePosition.value
  if (!box || !point) return {}
  const nodes = selectedNodes.value
  const singleObject = !multipleSelection.value && nodes[0] && nodes[0].type !== 'group'
  const center = singleObject ? nodeCenter(nodes[0]) : { x: box.x + box.width / 2, y: box.y }
  // The stem joins the bottom-left corner of the selection box (turned with a rotated
  // object) to the handle outside it.
  const corner = singleObject
    ? { x: nodes[0].x, y: nodes[0].y + nodes[0].height }
    : { x: box.x, y: box.y + box.height }
  const anchor = singleObject && nodes[0].rotation
    ? rotateAround(corner, nodeCenter(nodes[0]), nodes[0].rotation)
    : corner
  return {
    points: [anchor.x, anchor.y, point.x, point.y],
    stroke: '#3370ff',
    strokeWidth: 1 / props.scale,
    listening: false,
    rotation: 0,
    name: 'rotate-stem',
    center,
  }
})

const rotateHandleConfig = computed(() => {
  const point = rotateHandlePosition.value
  if (!point) return {}
  return {
    x: point.x,
    y: point.y,
    radiusX: 5.5 / props.scale,
    radiusY: 5.5 / props.scale,
    fill: '#ffffff',
    stroke: '#3370ff',
    strokeWidth: handleStroke.value,
    name: 'rotate-handle',
    onMousedown: (event: any) => interaction.onRotateMouseDown(rotatableNode()?.localId ?? '', resolvedEvent(event)),
  }
})

function findNode(localId: string): BoardNode | undefined {
  return props.nodes.find((node) => node.localId === localId)
}

/**
 * A press on a resize or rotation handle, from the native press of the canvas. The handles
 * are drawn above the objects and a corner handle sits on the corner of the object, so the
 * press of the handle is classified before the object's own press; the object under it must
 * not start a move (D1). The handles and the selection frame are in world coordinates, and
 * the press is converted once, into the same frame (see `worldFromNative`): a world point is
 * never compared with a page point, which missed every handle by the canvas' offset.
 */
function onHandlePress(event: MouseEvent): boolean {
  if (!interactiveEdit.value || event.button !== 0 || props.tool !== 'select' || !root.value) return false
  const kindBefore = interaction.interaction.value.kind
  // The pixels of a handle are screen pixels of this canvas: the stage's own scale, not the
  // board's zoom alone. A browser page zoom (or the CSS size of the canvas) makes the stage
  // draw at another scale, and a tolerance of `HANDLE_TOLERANCE / scale` would then miss the
  // square the handle is drawn in (D1: the se press 6.5px from its centre found no handle).
  // The stage's own zoom, as the handles and the presses are both drawn in that frame. The
  // absolute scale of the Konva tree also counts the page's zoom, which would widen the
  // tolerance of every other press at once (D1).
  const scale = (stageNode()?.scaleX?.() as number | undefined) ?? props.scale
  const world = worldFromNative(event)
  if (!world) return false
  // The press of a handle is recorded, so every handler of it reads the point of this
  // press and not the point of an earlier one: the end of a line is grabbed where the
  // pointer is, not where the last press of the canvas was.
  setPressPoint(world)
  // A press the object under its corner already took (Konva's handler runs first) is a press
  // on the object itself, and the same press's canvas copy is the one that recognizes the
  // handle. It is read as a handle here from the press the object recorded: the pointer has
  // already moved away from the corner by the time this copy arrives, and the corner has to
  // be the one the press grabbed (D1). A press elsewhere since then leaves its corner in that
  // record; it is not this press's corner, and a new press starts from its own point.
  // The handle is a square of `HANDLE_SIZE` screen pixels around its point; the tolerance
  // is compared in world units, so half a handle covers the same pixels at any zoom.
  const size = HANDLE_TOLERANCE / scale
  // A distance is inside the square when its magnitude does not pass the half size. The
  // magnitude is made by hand (`distance < 0` is a comparison this canvas can rely on) and
  // then tested by subtraction: the engine of this canvas is not stable for the
  // comparison of two non-integer numbers (Chrome 158 reads `53.5 <= 8.5` as true), and a
  // handle press must not depend on that (`53.5` is outside every handle, D1).
  const magnitude = (distance: number) => (distance < 0 ? 0 - distance : distance)
  const within = (distance: number) => !(magnitude(distance) - size > 0)
  // The world point the handle press is compared with: a press the object under its corner
  // already took (Konva's handler runs first, for the object that covers the corner) has its
  // canvas copy arrive after the first moves of its drag, so the copy's own point is no longer
  // the corner. That press is read from the point the object recorded, but only while the copy
  // still stands on the object the recorded press selected; a new drag that started since then
  // begins from its own point (D1).
  // The recorded press, where the object under the corner took it first: see below.
  const at = heldPressAt() ?? world
  const nearAt = (spot: Point) => within(spot.x - at.x) && within(spot.y - at.y)
  const rotate = rotateHandlePosition.value
  if (rotate && nearAt(rotate)) {
    event.preventDefault()
    event.stopPropagation()
    setPointerClient({ x: event.clientX, y: event.clientY })
    setPointerScreen(stageFromNative(event))
    setPointerDown(true)
    setPressedByNative(true)
    hitHandlePress()
    interaction.claimCanvas()
    interaction.onRotateMouseDown(rotatableNode()?.localId ?? '', event)
    return true
  }
  // The closest drawn spot wins: the nearest corner of a small selected object is not a
  // resize of a press on its centre, and that press must drag the object instead (AC-29).
  const point = nearestHandleAt(resizeHandles.value, at, size)
  if (import.meta.env?.DEV) {
    const record = {
      target: (event.target as HTMLElement | null)?.tagName ?? null,
      clientX: event.clientX, clientY: event.clientY,
      world, pressStartedAt: pressStartedAt ? { ...pressStartedAt } : null, heldPressAt: heldPressAt(),
      se: resizeHandles.value.find((h) => h.handle === 'se') ?? null,
      nearSe: nearAt(resizeHandles.value.find((h) => h.handle === 'se') ?? world),
      kindBefore, hit: point?.handle ?? null, size, scale,
    }
    ;(window as any).__boardStageD1 = { presses: [...((window as any).__boardStageD1?.presses ?? []), record], clear: () => {} }
  }
  if (!point) {
    // A selected locked object has no handles drawn (AC-32); a press where one of its
    // handles would be belongs to the object, not to the empty canvas (that would clear
    // the selection and start a rectangle). The object's own handler then selects it.
    if (lockedHandleHit(world, scale)) return false
    // A press on the visible handle spot of an object that is not selected: its handles are
    // not drawn, but the mouse is over the spot the handle would be (AC-29). This comes
    // before the corner fallback below, which a press on such a corner would otherwise take.
    const hidden = unselectedCornerAt(world, scale)
    if (hidden) {
      event.preventDefault()
      event.stopPropagation()
      setPointerClient({ x: event.clientX, y: event.clientY })
    setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setPressedByNative(true)
      setNativePress(true)
      hitHandlePress()
      interaction.claimCanvas()
      interaction.takeHandlePress()
      interaction.onUnselectedHandle(hidden.localId, hidden.handle, event)
      return true
    }
    // A press on a selected object that arrives in the same event batch as the selection it
    // made can be read before the handles are drawn: the corner it names is then taken from
    // the box (the handle's own round spot), so the first entry of that press starts the
    // resize (D1 repeat).
    const target = resizableNode()
    const box = !target || target.type === 'connector' ? selectionBounds.value : nodeBounds(target)
    // The handle itself: a round spot at the corner, not the square of two bands (whose
    // diagonal reaches the middle of a box 28px wide or narrower, AC-29). The frame of a
    // group has its handles drawn already (`point` above); its corners are not a hidden
    // resize that would take the press of a member inside it (R-a).
    const cornerSize = HANDLE_SIZE / 2 / scale
    const corners = !box ? [] : [{ handle: 'nw' as ResizeHandle, x: box.x, y: box.y }, { handle: 'ne' as ResizeHandle, x: box.x + box.width, y: box.y }, { handle: 'sw' as ResizeHandle, x: box.x, y: box.y + box.height }, { handle: 'se' as ResizeHandle, x: box.x + box.width, y: box.y + box.height }]
    const single = selectedNodes.value.length === 1 && selectedNodes.value[0].type !== 'group'
    const corner = single ? nearestHandleAt(corners, world, cornerSize) : null
    if (box && box.width > 0 && box.height > 0 && corner) {
      event.preventDefault()
      event.stopPropagation()
      setPointerClient({ x: event.clientX, y: event.clientY })
    setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setPressedByNative(true)
      hitHandlePress()
      interaction.claimCanvas()
      interaction.onHandleMouseDown(corner.handle, target?.localId ?? '', event)
      return true
    }
  }
  if (!point) return false
  // A press on a spot the selected object's own body covers is that object's own press, not
  // a resize: a small selected box's rounded corner spot hangs over its edge, and the press
  // there lands on the object (AC-29). A press on another object's corner is still the resize
  // of the selection frame drawn over it.
  if (bodyUnder(point, point.handle)) return false
  event.preventDefault()
  event.stopPropagation()
  setPointerClient({ x: event.clientX, y: event.clientY })
  setPointerScreen(stageFromNative(event))
  setPointerDown(true)
  setPressedByNative(true)
  hitHandlePress()
  interaction.claimCanvas()
  interaction.onHandleMouseDown(point.handle, resizableNode()?.localId ?? '', event)
  return true
}

/**
 * Whether a selected object's own body covers a handle spot: a small selected box's corner
 * spots hang over the object (its rounded spot is drawn over the box's edge), and a press
 * there is a press on the object. The body is the box without the border of the handle, so
 * a press on the handle's outer half is still the handle.
 */
/** Whether a handle sits on a thin freehand stroke and must leave the press to the stroke. */
function thinFreehandHandle(handle: ResizeHandle): boolean {
  const nodes = selectedNodes.value
  if (nodes.length !== 1) return false
  const node = nodes[0]
  if (node.type !== 'shape' || node.subtype !== 'freehand') return false
  const thinAcross = node.height * props.scale < 12
  const thinSide = node.width * props.scale < 12
  return ((handle === 'n' || handle === 's') && thinAcross) || ((handle === 'e' || handle === 'w') && thinSide)
}

function bodyUnder(spot: Point, handle?: ResizeHandle): boolean {
  const inset = HANDLE_SIZE / 4 / props.scale
  return selectedNodes.value.some((node) => {
    if (node.type === 'connector' || node.type === 'group') return false
    const box = selectionBoxOf(node, props.nodes)
    // A freehand stroke is often a line a pixel or two thick: the mid-edge handles of its
    // frame sit right on the stroke, so a press on the stroke itself (the middle of a
    // horizontal stroke is its n / s handle) must drag the stroke, not flatten its height.
    // The corners still resize it; a stroke with room around it keeps all eight handles.
    if (handle && thinFreehandHandle(handle)) return true
    return spot.x > box.x + inset && spot.x < box.x + box.width - inset
      && spot.y > box.y + inset && spot.y < box.y + box.height - inset
  })
}

/**
 * One press, one gesture. The object that covers the corner of the selected object takes the
 * press first (Konva's handler runs before the canvas' native listener), and may open a move;
 * the canvas then reads the same press as a handle press and opens the resize. The resize is
 * the gesture of that press: the move is ended here, before it reports a position, and the
 * event is marked, so Konva's own handle handler does not start a second resize of it.
 */
function hitHandlePress() {
  interaction.dropStartedMove()
}

/**
 * The world point of the press that started the open drag, when that press belongs to this
 * canvas and the object under its corner took it first (Konva's handler runs before the
 * canvas' native listener). The canvas copy then arrives after the first moves of the drag,
 * so its own point is no longer the corner: the corner has to be the one the press grabbed
 * (D1). The record is cleared at every new press and release, so it never names an earlier
 * gesture.
 */
let pressStartedAt: Point | null = null
/**
 * The page point of the press this canvas heard last, kept while Konva answers that same
 * press: its own handlers run after this listener and may read a pointer that has moved
 * (the object's press then lands on the first move of the drag, D1).
 */
let nativePressAt: Point | null = null
function heldPressAt(): Point | null {
  if (!pressStartedAt || interaction.interaction.value.kind !== 'move') return null
  return pressStartedAt
}
function lockedHandleHit(world: Point, scale: number): boolean {
  const size = HANDLE_TOLERANCE / scale
  const within = (distance: number) => !(Math.abs(distance) - size > 0)
  return interaction.lockedHandleSpots().some((spot) => within(spot.x - world.x) && within(spot.y - world.y))
}

/**
 * The point of a Konva pointer event: Konva rounds some positions, so the native position
 * is used. A press on a handle is classified from the native press of the canvas
 * (`onHandlePress`) before Konva's own handler sees it, so this only records positions.
 */
function resolvedEvent(event: any): any {
  if (!event) return event
  setPointerScreen(stageFromNative(event.evt))
  return event
}

/** The world point of the last move of the pointer over this canvas. */
let lastMoveScreen: Point | null = null
/**
 * The page point of the `pointermove` whose compatibility `mousemove` is still to come. The
 * browser sends one move of the gesture as these two events; the `mousemove` repeats the
 * point of its `pointermove` (its page point, before Konva rewrites it on a forwarded copy).
 */
let lastPointerStep: string | null = null
/** Right-button press tracking: >3px is a pan, otherwise a context menu (PRD F-15/F-18). */
let rightPress: { clientX: number; clientY: number; world: Point; startScreen: Point | null; startPan: Point; dragging: boolean } | null = null
let suppressContextUntil = 0
/** Where a drag of the selection began, and the objects it moves with their positions then. */
let lastDragStart: { start: Point; items: { localId: string; patch: { x: number; y: number } }[] } | null = null

/** The press on the already selected table, kept to turn a click (no drag) into a cell selection. */
let tableClickStart: { localId: string; world: Point; wasSelected: boolean; shift: boolean; locked: boolean } | null = null
/** The last two presses on a table, so a double click only edits a cell when both landed in it. */
let lastTablePress: { localId: string; world: Point; time: number } | null = null
let previousTablePress: { localId: string; world: Point; time: number } | null = null
/** The row / column selection dot being dragged over the table (PRD F-54). */
let tableBandDrag: { localId: string; axis: 'row' | 'col'; current: number } | null = null

function onStageMouseMoveNative(event: MouseEvent) {
  if (tableBandDrag && pointerDown()) {
    const drag = tableBandDrag
    const node = props.nodes.find((item) => item.localId === drag.localId)
    const world = worldFromNative(event)
    if (node && node.type === 'table' && world) {
      const layout = tableLayout(node)
      const local = tableWorldToLocal(node, world)
      const count = drag.axis === 'row' ? layout.rows : layout.cols
      const edges = drag.axis === 'row' ? layout.edgeY : layout.edgeX
      const coordinate = drag.axis === 'row' ? local.y : local.x
      let index = 0
      for (let i = 0; i < count; i += 1) {
        if (coordinate >= edges[i]) index = i
      }
      index = Math.max(0, Math.min(count - 1, index))
      if (index !== drag.current) {
        drag.current = index
        emit('table-select-band', { localId: drag.localId, axis: drag.axis, index, shift: false, phase: 'move' })
      }
    }
    return
  }
  if (rightPress) {
    const dx = event.clientX - rightPress.clientX
    const dy = event.clientY - rightPress.clientY
    if (!rightPress.dragging && Math.hypot(dx, dy) > 3) {
      rightPress.dragging = true
      setPointerDown(true)
      setPressedByNative(true)
      interaction.claimCanvas()
      interaction.beginRightPan(rightPress.world, rightPress.startScreen, rightPress.startPan)
    }
    if (rightPress.dragging) {
      if (event.type === 'pointermove' || event.type === 'mousemove') {
        const world = worldFromNative(event)
        const screen = stageFromNative(event)
        if (world && screen) {
          setPointerClient({ x: event.clientX, y: event.clientY })
          setPointerScreen(screen)
          lastMoveScreen = world
          interaction.onStageMouseMove(event.shiftKey, world, screen)
        }
      }
      return
    }
  }
  // A move that arrives without the button held no longer belongs to a drag: the browser
  // may deliver one after a release, and it must not move the object again.
  let progress = true
  if (pointerDown() && event.buttons === 0) {
    // A release that arrived without this canvas hearing it ends a drag only when it belongs
    // to this canvas. A toolbar's own `mouseup` arrives with no buttons as well; it must not
    // end a gesture, and the `pointerup` stays the one release that ends one.
    if (interaction.interaction.value.kind !== 'none' && !pressedByNative() && !nativePress() && root.value?.contains(event.target as Node)) {
      setPointerDown(false)
      interaction.endInteraction()
      progress = false
    }
  }
  // Every native move drives the gesture: Konva delivers a move only to the node under the
  // pointer and batches two moves into one, so the stage handler cannot be trusted for a
  // drag (it may stop after the first move, or deliver a stale one). Konva's empty press
  // also sets the pointer down before its own `mousedown` starts the rectangle: no gesture
  // is open yet, and the move is left to that press (see below). The document's preview
  // canvas (not editable) hears the same window moves; its own drags are not driven here.
  // One move drives a gesture once. The browser sends a move as a `pointermove` and then as
  // the compatibility `mousemove`; the page also hears both on its editor and on the block
  // preview. The `pointermove` is the source of a pan, a marquee and a connection: its
  // client point is the page point the user moved to. The compatibility `mousemove` is not a
  // second step of it (and Konva's copy of a move in `onStageMove` is not one either).
  if (!progress || !(props.editable || props.readOnly)) return
  // Track which object the pointer hovers for its connection points (PRD F-38). The
  // gesture's own moves still update it while a connector is being drawn / re-attached.
  if (interactiveEdit.value) {
    const hoverBox = root.value?.getBoundingClientRect()
    const inside = !!hoverBox && event.clientX >= hoverBox.left && event.clientX <= hoverBox.right
      && event.clientY >= hoverBox.top && event.clientY <= hoverBox.bottom
    const hoverWorld = inside ? worldFromNative(event) : null
    const hoverKind = interaction.interaction.value.kind
    if (hoverWorld && (hoverKind === 'none' || hoverKind === 'draw-connector' || hoverKind === 'connect')) {
      interaction.setBrushHover(
        props.tool === 'brush' && props.brushSettings?.mode === 'eraser' ? hoverWorld : null,
      )
      let hovered = hoverConnectableAt(props.nodes, hoverWorld)?.localId ?? null
      if (!hovered && props.tool === 'select' && !props.editingTextId && !props.editingLabelId && !props.tableEdit) {
        const candidates = [...props.nodes]
          .filter((node) => node.type === 'table' && !node.data?.locked)
          .sort((a, b) => b.zIndex - a.zIndex || a.localId.localeCompare(b.localId))
        const tableNode = candidates.find((node) => tableBandHandleAt(node, hoverWorld, props.scale))
        if (tableNode) hovered = tableNode.localId
      }
      hoveredId.value = hovered
    }
    // Quick create dots hover state (Feishu parity): tracked only while no gesture is active,
    // on the select tool with a single quick-creatable selection; a press still goes through
    // the unchanged A-12 hit order.
    if (hoverWorld && hoverKind === 'none' && props.tool === 'select') updateQuickHover(hoverWorld)
    else updateQuickHover(null)
  }
  if (pointerDown() && interaction.interaction.value.kind !== 'none') {
    // One move reaches the page several times: as its `pointermove`, as the compatibility
    // `mousemove`, and again on the window of every stage that re-dispatches the browser's
    // event on its content (with `clientX/Y` replaced by that stage's own `offsetX/Y`). The
    // gesture only steps at a world point it has not applied yet (see `onStageMouseMove`), so
    // every copy of a move is harmless and no copy is needed to identify the real one.
    // The browser's `pointermove` is a move of the gesture; the compatibility `mousemove`
    // that follows it repeats the same page point (and is only a fallback for a browser that
    // sends no pointer events). A pan and a marquee are stepped by one of the two, never both:
    // the `mousemove` of a step is not a step of its own.
    if (event.type === 'mousemove' && lastPointerStep === `${event.clientX},${event.clientY}`) return
    if (event.type === 'pointermove') lastPointerStep = `${event.clientX},${event.clientY}`
    const screen = worldFromNative(event, props.embedded)
    if (!screen) return
    // The world is read from the event's page point (above), not from the shared screen that
    // the preview and Konva's copies keep rewriting. The stage's own pointer screen is left
    // to the press and to the Konva handlers: a move of a pan does not write it.
    if (interaction.interaction.value.kind !== 'pan' && interaction.interaction.value.kind !== 'marquee') setPointerScreen(stageFromNative(event))
    lastMoveScreen = screen
    // The stage point stays fixed under the pointer while the pan moves the stage (F-02).
    interaction.onStageMouseMove(event.shiftKey, screen, stageFromNative(event))
  }
}

/**
 * The press of this canvas, from the native `pointerdown` of its root. It runs before Konva
 * (which hears the same press on its content element, or the synthesized `mousedown`) and
 * before the browser dispatches the compatibility `mousedown`. One press is classified here
 * and only here: the end of a connection line first, then a handle of the selection (it sits
 * on the corner of the selected object), then an object, then the empty canvas. A repeat of
 * the same press is not classified again (`beginPress`).
 */
function onNativePress(event: PointerEvent) {
  if (event.button === 2) {
    // An embedded preview leaves the context menu to the browser (no board menu overlay).
    if (props.embedded) return
    const el = event.target as HTMLElement | null
    if (props.editingTextId || props.editingLabelId || el?.closest('textarea,input,[contenteditable="true"]')) return
    if (!(props.editable || props.readOnly)) return
    const world = worldFromNative(event)
    if (!world) return
    event.preventDefault()
    rightPress = {
      clientX: event.clientX,
      clientY: event.clientY,
      world,
      startScreen: stageFromNative(event),
      startPan: { ...props.pan },
      dragging: false,
    }
    interaction.claimCanvas()
    return
  }
  // The point of the press is read where it lands: Konva's own page handlers reach the same
  // element after this listener and may move the pointer, and the object's press then reads
  // the first moves of the drag at the corner (D1). The object's handler finds the press here.
  nativePressAt = { x: event.clientX, y: event.clientY }
  tableClickStart = null
  // A plain copy of a `PointerEvent` loses its accessors (`target` and `preventDefault` are
  // on the prototype and do not survive the spread), and the press would then be read as
  // none of this canvas'. The copy names what a press needs.
  const copy = {
    type: event.type, button: event.button, clientX: event.clientX, clientY: event.clientY,
    shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey,
    target: event.target,
    preventDefault: () => event.preventDefault(), stopPropagation: () => event.stopPropagation(),
  } as unknown as PointerEvent
  onNativePressClassify(copy as PointerEvent)
}

function onNativePressClassify(event: PointerEvent) {
  // A press is this canvas' when it lands on the canvas' own box or on the Konva content
  // inside it, or when it is the copy of a press of this canvas that the board re-dispatches
  // to the page (its `target` is null): the canvas whose content holds the point answers it,
  // and a page press outside the canvas does not (D1: the drawing tool and the object's
  // press went by the order these copies arrived in).
  if (event.button !== 0 || !(props.editable || props.readOnly)) return
  const box = root.value?.getBoundingClientRect()
  const content = stageNode()?.content as HTMLElement | null | undefined
  if (!box || box.width <= 0 || box.height <= 0) return
  const insideBox = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
  const pageTarget = event.target instanceof Node
  if (pageTarget && !(root.value === event.target || root.value?.contains(event.target))) return
  if (!pageTarget && !insideBox) return
  if (!content) return
  // A new press starts a gesture: no move of the previous drag is a move of this one. That is
  // for the presses this canvas holds; while it holds one (the object under the press took it
  // a moment earlier in Konva), the same press reaches this listener a second time (Konva also
  // sends its compatibility `mousedown`), and clearing the record would drop the object's own
  // press: it then falls through to the empty canvas (AC-18: a press in the overlap cleared the
  // selection of the object it picked).
  if (!interaction.pressHandled()) {
    lastMoveScreen = null
    pressStartedAt = null
  }
  const world = worldFromNative(event)
  if (!world) return
  // A handle of the selected object comes before the end of a connection line that is not
  // selected: a connector attached to the end of a drawn line (or the corner of a shape)
  // puts its end at the very point the handle sits on. The press must drag the handle of
  // the selected object, so the attached connection follows; grabbing the connection end
  // instead detached it from the object the user was editing.
  const end = interactiveEdit.value && props.tool === 'select' ? interaction.connectorEndAt(world) : null
  const connectorSelected = !!end && props.selected.includes(end.connectorId)
  const scale = (stageNode()?.scaleX?.() as number | undefined) ?? props.scale
  const handleSize = HANDLE_TOLERANCE / scale
  const rotate = rotateHandlePosition.value
  const onSelectedHandle = !!nearestHandleAt(resizeHandles.value, world, handleSize)
    || (!!rotate && Math.abs(rotate.x - world.x) <= handleSize && Math.abs(rotate.y - world.y) <= handleSize)
  // The end of a connection line under the press is grabbed before a handle: the press that
  // selects a line lands on its end too, and that press must start the drag of the end, not
  // a resize of the line's frame (AC-17).
  if (end && (connectorSelected || !onSelectedHandle)) {
    event.preventDefault()
    event.stopPropagation()
    setPointerClient({ x: event.clientX, y: event.clientY })
    setPointerScreen(stageFromNative(event))
    setPointerDown(true)
    setPressedByNative(true)
    setNativePress(true)
    interaction.claimCanvas()
    interaction.onConnectorEndMouseDown(world)
    return
  }
  // Row / column selection dots of the selected table (PRD F-54): they sit outside the
  // table box, so a press on one is read before the handles and the object.
  if (interactiveEdit.value && props.tool === 'select' && !props.editingTextId && !props.editingLabelId && !props.tableEdit) {
    const tableNode = selectedTableForHandles(world)
    if (tableNode) {
      const handle = tableBandHandleAt(tableNode, world, scale)
      if (handle) {
        if (!(props.selected.length === 1 && props.selected[0] === tableNode.localId)) {
          interaction.setSelection([tableNode.localId])
        }
        event.preventDefault()
        event.stopPropagation()
        setPointerClient({ x: event.clientX, y: event.clientY })
        setPointerScreen(stageFromNative(event))
        setPointerDown(true)
        setPressedByNative(true)
        setNativePress(true)
        interaction.claimCanvas()
        interaction.takeHandlePress()
        tableBandDrag = { localId: tableNode.localId, axis: handle.axis, current: handle.index }
        emit('table-select-band', {
          localId: tableNode.localId, axis: handle.axis, index: handle.index,
          shift: event.shiftKey, phase: 'start',
        })
        return
      }
    }
  }
  // The handle comes first, on every entry of the same press: the first entry may arrive
  // before the selection that the press made is drawn, and Konva's synthesized `mousedown`
  // repeats the press on this same root. A repeat that now sees the handle must still resize
  // (the selection is there by then), not be dropped because the press was already recorded.
  pressStartedAt = { ...world }
  if (interactiveEdit.value && props.tool === 'select' && onHandlePress(event)) {
    interaction.takeHandlePress()
    // The handle press is a press of this canvas: the release of the pointer ends the
    // resize it started. Without it the resize stayed open until the next move of the
    // pointer, and a click on a handle (a click on the end of a line) was never finished.
    setPressedByNative(true)
    setPointerDown(true)
    interaction.claimCanvas()
    return
  }
  // Quick create dots come after the connection-line ends / handles and before an object
  // or the empty canvas (PRD A-12). They are drawn outside the object's box.
  if (interactiveEdit.value && props.tool === 'select' && quickCreateNode.value) {
    const quickNode = quickCreateNode.value
    const direction = quickCreateClickDotAt(quickNode, world, scale, quickCreateHoveredDirection.value)
    if (direction) {
      event.preventDefault()
      event.stopPropagation()
      setPointerClient({ x: event.clientX, y: event.clientY })
      setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setPressedByNative(true)
      setNativePress(true)
      interaction.claimCanvas()
      interaction.takeHandlePress()
      emit('quick-create', { localId: quickNode.localId, direction })
      return
    }
  }
  // Shift+click on a cell of the already selected table extends the cell selection; it must
  // not toggle the table out of the selection (the object's press would do that).
  if (interactiveEdit.value && props.tool === 'select' && event.shiftKey && props.selected.length === 1
    && !props.editingTextId && !props.editingLabelId && !props.tableEdit) {
    const selectedTable = props.nodes.find((item) => item.localId === props.selected[0] && item.type === 'table')
    if (selectedTable && !selectedTable.data?.locked && tableCellAtWorld(selectedTable, world)) {
      event.preventDefault()
      event.stopPropagation()
      setPointerClient({ x: event.clientX, y: event.clientY })
      setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setPressedByNative(true)
      setNativePress(true)
      interaction.claimCanvas()
      interaction.takeHandlePress()
      tableClickStart = { localId: selectedTable.localId, world, wasSelected: true, shift: true, locked: false }
      return
    }
  }
  // `beginPress` is called only when no handle was hit: it records the press once, and its
  // `false` keeps the object's own handler from treating Konva's repeat as a new gesture.
  const fresh = interaction.beginPress(world)
  if (!fresh) return
  // A drawing tool places the new object at the exact press, before Konva has moved its
  // pointer (PRD F-6). A shape tool drags a box out from the press (PRD F-32).
  const activeTool = interactiveEdit.value ? props.tool : 'select'
  // The brush draws over everything: its press never selects the object under the pointer
  // and never starts a move (PRD F-59). It is claimed before any object check.
  if (activeTool === 'brush') {
    event.preventDefault()
    event.stopPropagation()
    setPointerClient({ x: event.clientX, y: event.clientY })
    setPointerScreen(stageFromNative(event))
    setPointerDown(true)
    setNativePress(true)
    interaction.claimCanvas()
    interaction.onBrushMouseDown(world)
    return
  }
  // F-15 ⑥: a drawing tool (shape / text / sticky) clicking an existing object returns to
  // the select tool and selects that object instead of drawing a new one on top of it.
  if (interactiveEdit.value && activeTool !== 'select' && !isConnectorTool(activeTool)
    && activeTool !== 'hand' && activeTool !== 'table'
    && (isShapeTool(activeTool) || activeTool === 'text' || activeTool === 'sticky') && layerHitAt(world)) {
    const target = contextTargetAt(world)
    toolOverride = 'select'
    emit('tool-change', 'select')
    if (target) {
      event.preventDefault()
      event.stopPropagation()
      setPointerClient({ x: event.clientX, y: event.clientY })
      setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setNativePress(true)
      interaction.claimCanvas()
      interaction.onNodeMouseDown(target, {
        evt: { preventDefault() {}, button: 0, metaKey: event.metaKey, ctrlKey: event.ctrlKey, shiftKey: event.shiftKey },
        cancelBubble: false,
      })
      setTimeout(() => { toolOverride = null }, 0)
      return
    }
    queueMicrotask(() => { toolOverride = null })
    return
  }
  if (activeTool !== 'select') {
    if (activeTool === 'hand') {
      setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setNativePress(true)
      interaction.claimCanvas()
      interaction.onEmptyMouseDown(event.shiftKey, world)
      return
    }
    if (activeTool === 'table') {
      setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setNativePress(true)
      interaction.onTableMouseDown(world)
      return
    }
    if (activeTool === 'section') {
      setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setNativePress(true)
      interaction.claimCanvas()
      interaction.onSectionMouseDown(world)
      return
    }
    if (isShapeTool(activeTool)) {
      setPointerScreen(stageFromNative(event))
      setPointerDown(true)
      setNativePress(true)
      interaction.onShapeMouseDown(world)
      return
    }
    if (isConnectorTool(activeTool)) {
      // A press on a shape is handed to that shape's own press handler (Konva); an empty
      // press starts a free connection line right here.
      if (!layerHitAt(world)) {
        setPointerScreen(stageFromNative(event))
        setPointerDown(true)
        setNativePress(true)
        interaction.claimCanvas()
        interaction.onConnectorToolMouseDown(world)
      }
      return
    }
    emit('create', { kind: activeTool, x: world.x, y: world.y })
    return
  }
  // A press on an object belongs to the object's own Konva handler (it reads the point this
  // press recorded); a press on empty canvas starts the selection rectangle.
  if (layerHitAt(world)) return
  // The empty press is the pan's (with Space) or the selection rectangle's, and Konva may
  // answer no press for it at all: every move of this gesture must reach the canvas, so the
  // press stays recorded until the gesture ends (a move away from it is not "a new press").
  // Record the press's own stage point first: the pan/marquee starts from it, and the world
  // point of the press is handed in explicitly (it is the selection rectangle's frame).
  setPointerScreen(stageFromNative(event))
  interaction.onEmptyMouseDown(event.shiftKey, world, { contain: event.metaKey || event.ctrlKey })
  setPointerDown(true)
  setNativePress(true)
  interaction.claimCanvas()
}

/**
 * The compatibility `mousedown` Konva synthesizes for a press it did not answer itself (no
 * node under the pointer). The press was classified by `onNativePress`; only a press that
 * did not reach it (a synthesized one) is read here.
 */
/**
 * Whether a world point hits a listening node of this canvas (an object or a handle). The
 * board layers are filled with `listening: false`, so only the objects answer.
 */
function layerHitAt(world: Point): boolean {
  // The native press is heard before Konva processes the same press, so Konva's hit test
  // would still look at the pointer of the previous move; the press is answered from the
  // objects themselves instead (b14).
  // Each object is tested on its own rectangle (`nodeBounds`), the frame Konva draws it in:
  // the box `selectionBoxOf` answers for a group is the view of its selection, not a body
  // the press can hit. The list is read once, so an object's box and the membership it is
  // tested with are the same read.
  const nodes = props.nodes ?? []
  if (nodes.some((node) => insideObjectBox(node, world) || isLineHit(node, world, props.nodes))) return true
  // A press inside a group frame on empty canvas would otherwise clear the selection (and
  // start a rectangle) although the group is selected and its frame is drawn: it belongs to
  // the selected group, like a press on one of its members (R-a).
  return (props.selected ?? []).some((localId) => {
    const node = nodes.find((item) => item.localId === localId)
    if (!node || node.type !== 'group') return false
    const box = selectionBoxOf(node, nodes)
    return !!box && box.width > 0 && box.height > 0
      && world.x >= box.x && world.x <= box.x + box.width && world.y >= box.y && world.y <= box.y + box.height
  })
}

/**
 * The handle of an object under a press that arrives with no selection drawn: the handles
 * are drawn only for a selection, but a press on the visible handle spot of an object is the
 * resize a user asks for (the mouse is over the handle it expects, AC-29). The objects are
 * searched from the top, and an object's own corners come first: a corner of an object below
 * another one is covered by it, not drawn.
 */
function unselectedCornerAt(world: Point, scale: number): { localId: string; handle: ResizeHandle } | null {
  if (!interactiveEdit.value || props.tool !== 'select' || resizeHandles.value.length) return null
  // The handle's own round spot at the corner of the object (see the corner fallback above).
  const half = HANDLE_SIZE / 2 / (scale > 0 ? scale : 1)
  const nodes = props.nodes
    .filter((node) => node.type !== 'connector' && node.type !== 'group')
    .sort((a, b) => b.zIndex - a.zIndex)
    .slice(0, 8)
  for (const node of nodes) {
    const box = selectionBoxOf(node, props.nodes)
    const corners: { handle: ResizeHandle; x: number; y: number }[] = [
      { handle: 'nw', x: box.x, y: box.y },
      { handle: 'ne', x: box.x + box.width, y: box.y },
      { handle: 'sw', x: box.x, y: box.y + box.height },
      { handle: 'se', x: box.x + box.width, y: box.y + box.height },
    ]
    const corner = corners.find((item) => Math.hypot(world.x - item.x, world.y - item.y) <= half)
    if (!corner) continue
    // A press inside another object drawn above this one is a press on that object: its
    // handle is covered, not seen (AC-29).
    const covered = nodes.some((other) => other.zIndex > node.zIndex
      && world.x >= other.x && world.x <= other.x + other.width
      && world.y >= other.y && world.y <= other.y + other.height)
    return covered ? null : { localId: node.localId, handle: corner.handle }
  }
  return null
}

// Both canvases mount this component; a press is claimed once, so the flags live in the
// interaction module (shared like the pointer state) instead of one copy per mount.
const pressedByNative = () => interaction.pressedByNative()
const nativePress = () => interaction.nativePress()
const setPressedByNative = (value: boolean) => interaction.setPressedByNative(value)
const setNativePress = (value: boolean) => interaction.setNativePress(value)
// A press on an object starts its gesture inside Konva's own press handling (the object's
// handler). The move that follows has to continue it, so the press is marked down here; the
// release is the window `pointerup`, like for the other gestures.
const markPressDown = () => {
  setPointerDown(true)
  setNativePress(true)
  interaction.claimCanvas()
}

/** The object under a world point for the context menu: topmost connector stroke or object. */
function contextTargetAt(world: Point): BoardNode | null {
  const list = nodes.value
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const item = list[index]
    if (item.type === 'group') continue
    if (item.type === 'connector') {
      if (isLineHit(item, world, props.nodes)) return interaction.selectableNode(item)
      continue
    }
    if (insideObjectBox(item, world)) return interaction.selectableNode(item)
  }
  return null
}

function emitContextMenu(client: Point, world: Point) {
  if (props.editingTextId || props.editingLabelId) return
  const target = contextTargetAt(world)
  emit('context-menu', { client: { x: client.x, y: client.y }, world, localId: target?.localId ?? null })
}

/** The browser's contextmenu: text editing keeps the native menu; otherwise our own menu. */
function onRootContextMenu(event: MouseEvent) {
  if (props.embedded) return
  const target = event.target as HTMLElement | null
  if (props.editingTextId || props.editingLabelId) return
  if (target?.closest('textarea,input,[contenteditable="true"]')) return
  if (!(props.editable || props.readOnly)) return
  event.preventDefault()
  if (rightPress) return
  if (Date.now() < suppressContextUntil) return
  const world = worldFromNative(event)
  if (!world) return
  emitContextMenu({ x: event.clientX, y: event.clientY }, world)
}

/** The window release, scoped to this canvas (see `listenCanvasRelease`). */
let canvasRelease: { dispose(): void } | null = null

function finishRightPress(ev?: Event) {
  const press = rightPress
  rightPress = null
  if (!press) return
  if (press.dragging) {
    setPressedByNative(false)
    setPointerDown(false)
    setNativePress(false)
    const release = worldFromNative(ev as MouseEvent) ?? press.world
    interaction.endInteraction(false, release, release)
    suppressContextUntil = Date.now() + 300
    return
  }
  suppressContextUntil = Date.now() + 80
  const mouse = ev as MouseEvent | undefined
  emitContextMenu(
    { x: mouse?.clientX ?? press.clientX, y: mouse?.clientY ?? press.clientY },
    press.world,
  )
}

function onPointerUp(ev?: Event) {
  if (!ev) return
  // Konva may forward its own end event; it is not a release of the pointer.
  if (ev && ev.type !== 'pointerup' && ev.type !== 'pointercancel') return
  if (ev.type === 'pointercancel') emit('gesture-cancel')
  if (rightPress) {
    finishRightPress(ev)
    return
  }
  // The pointer capture of the last (compatibility) move of a click is still on the canvas:
  // the release of the click is delivered there, and a move that still leaves is the move
  // of the page under a pointer the drag already reported.
  if (lastMoveScreen) lastMoveScreen = { x: Number.NaN, y: Number.NaN }
  const release = worldFromNative(ev as PointerEvent, props.embedded && interaction.interaction.value.kind !== 'none')
  // The release lands the drag on the pointer's exact point: the last move the browser
  // delivered can be rounded (a `mousemove` at 110% is 534.5454 a step short), and the
  // objects must end where the user let go (AC-13, PRD §11.14.4). A click that never moved
  // adds no position (`stepMoveTo` takes the press's own point as no move).
  finishPress(release, release)
}

function finishPress(release?: Point | null, movedTo?: Point | null) {
  // The press this canvas kept for Konva's handler is over; a later handler of the page
  // must not read it as its own press.
  nativePressAt = null
  // A press on a shape is a native press of this canvas (`nativePress`); a press on a handle
  // claims the shared flag before Konva sees it. A release only ends the gesture it held:
  // the other canvas in the page must not finish it, and a click elsewhere in the page
  // after the drag is not a release of it either.
  const held = nativePress() || pressedByNative()
  if (!held && interaction.interaction.value.kind !== 'none') return
  if (pressedByNative()) setPressedByNative(false)
  if (nativePress()) setNativePress(false)
  setPointerDown(false)
  // No gesture of this press is left: a click that selected (its press started a drag that
  // never moved) leaves no record for the next press.
  if (interaction.interaction.value.kind === 'none') lastDragStart = null
  interaction.endInteraction(false, release, movedTo)
  const click = tableClickStart
  tableClickStart = null
  if (click && release && props.tool === 'select' && interactiveEdit.value) {
    const dx = (release.x - click.world.x) * props.scale
    const dy = (release.y - click.world.y) * props.scale
    if (Math.hypot(dx, dy) <= 3.5 && click.wasSelected && !click.locked) {
      const node = props.nodes.find((item) => item.localId === click.localId)
      if (node && node.type === 'table') {
        const cell = tableCellAtWorld(node, release)
        if (cell) {
          emit('table-select-cell', { localId: node.localId, r: cell.r, c: cell.c, shift: click.shift })
        }
      }
    }
  }
  tableBandDrag = null
  pressStartedAt = null
  // The press the object took belongs to the gesture that has just ended: a press after it
  // is a new one, and a handle (or a line end) under it must be classified, not dropped as
  // the canvas' repeat of the object's press (D1: a click that selected an object left the
  // spot behind, and every later press on a handle was ignored).
}

function onWheel(event: WheelEvent) {
  // An embedded preview does not zoom the board or swallow the page scroll.
  if (props.embedded) return
  setPointerScreen(stageFromNative(event))
  interaction.onWheel(event)
}

/**
 * Konva's copy of a move over the stage. The native listener (`onStageMouseMoveNative`) has
 * already reported every move of a drag; this copy is the same pointer position again. It is
 * passed through only when the native listener did not handle the position (a move without a
 * `buttons` state, or while nothing is down): a second report of the same position is one
 * step, and feeding a body drag from both paths made the stage read a later position as the
 * same one and drop the last steps (D1 body drag: +60/+30 was written as +42/+21).
 */
function onStageMove(event: any) {
  // Konva only fires moves on the Konva node under the pointer; a short drag inside one
  // object, or over the same empty canvas, still arrives here with a current position.
  // The document's preview canvas (not editable) hears the same window moves and must not
  // drive a gesture: only the editor's canvas owns a gesture.
  if (!props.editable) return
  const state = interaction.interaction.value
  // A pan and a marquee of the empty canvas have one driver: the native `pointermove` of the
  // document. Konva's copy of a move arrives once per stage (the content re-dispatches the
  // page event) with the stage's own pointer, which is the press point for a press on empty
  // canvas: it would write the shared pointer and the gesture's start back there. It is left
  // out before it touches either.
  if (state.kind === 'pan' || state.kind === 'marquee') return
  const screen = worldFromNative(event?.evt)
  if (screen) {
    setPointerScreen(stageFromNative(event.evt))
  }
  // A mouse move with a button down was also heard by the native window listener (it runs
  // for every move of a drag), and that copy already reported this position: passing it
  // again would be the same step. A touch or a synthetic move without `buttons` is left to
  // the stage. Both paths once fed a body drag and a later position was read as the same.
  const evt = event?.evt
  if (evt && evt.type === 'mousemove' && evt.buttons !== undefined && evt.buttons !== 0) return
  // The stage's copy of a move is the same position only for the gestures where Konva adds
  // no position of its own. A marquee or a pan of the empty canvas is driven by the native
  // listener alone: the stage's copy of it arrives with the press point when a press lands
  // on no object, and would step the rectangle (or the view) back to it.
  if (state.kind === 'move' || state.kind === 'resize' || state.kind === 'rotate') {
    interaction.onStageMouseMove(event.shiftKey, screen ?? undefined)
  }
}

function onNodePress(node: BoardNode, event: any) {
  if (event?.evt?.button === 2 || event?.button === 2) return
  // The object under the press is the live one: a board read again draws its rows under new
  // keys, and the handler of an old config would move an object the canvas no longer shows.
  const live = findNode(node.localId)
  if (live && live !== node) node = live
  // The press is the one this canvas heard on the root; Konva's copy reaches the object
  // after its moves, so the press's own point is the one it recorded (D1).
  const pressEvent = nativePressAt
    ? { type: event?.evt?.type, clientX: nativePressAt.x, clientY: nativePressAt.y } as MouseEvent
    : event?.evt
  const pressWorld = worldFromNative(pressEvent)
  setPointerScreen(stageFromNative(pressEvent))
  if (node.type === 'table' && props.tool === 'select' && interactiveEdit.value && pressWorld) {
    previousTablePress = lastTablePress
    lastTablePress = { localId: node.localId, world: pressWorld, time: Date.now() }
    tableClickStart = {
      localId: node.localId,
      world: pressWorld,
      wasSelected: props.selected.length === 1 && props.selected[0] === node.localId,
      shift: !!event?.evt?.shiftKey,
      locked: !!node.data?.locked,
    }
  } else if (node.type !== 'table') {
    lastTablePress = null
    previousTablePress = null
  }
  interaction.onNodeMouseDown(node, resolvedEvent(event))
  // The pointer listener records where the press landed; that is the state every release
  // clears. A press on a shape is a native press of this canvas as well.
  markPressDown()
}

// Which gesture this canvas last ran to its end. The editor ends a gesture for every
// release, and only the drag of objects may replay the positions it remembers (D1: a
// resize must not be finished with the start of an earlier drag).
const gestureKindOf = (): 'move' | 'resize' | 'rotate' | null => {
  const kind = interaction.interaction.value.kind
  if (kind === 'move' || kind === 'resize' || kind === 'rotate') return kind
  return lastGestureKind
}
let lastGestureKind: 'move' | 'resize' | 'rotate' | null = null
defineExpose({
  lastDragEnd: () => lastMoveScreen,
  lastDragStart: () => lastDragStart,
  lastGestureKind: gestureKindOf,
})

function groupConfig(n: BoardNode) {
  // A connection line is drawn straight from its ends. An attached line follows its objects
  // while they move, so it is positioned at the top-left of its ends, not at its stored box.
  if (n.type === 'connector') {
    const geometry = connectorGeometryFor(n)
    return {
      x: geometry.origin.x,
      y: geometry.origin.y,
      rotation: 0,
      // A locked object (F-25) still answers a press so it can be selected and then unlocked;
      // the interaction refuses every drag of it.
      listening: true,
      onMousedown: (event: any) => onNodePress(findNode(n.localId) ?? n, event),
      onDblclick: (event: any) => onNodeDoubleClick(n, event),
    }
  }
  // The object rotates around its centre, so the group sits on the centre and is offset by
  // half of its size; the children are drawn with the top-left corner at (0, 0). A flip
  // (PRD F-20) mirrors the local frame around the centre (data.scaleX/scaleY = -1) before
  // the rotation is applied.
  const flipX = Number(n.data?.scaleX)
  const flipY = Number(n.data?.scaleY)
  return {
    x: n.x + n.width / 2,
    y: n.y + n.height / 2,
    offsetX: n.width / 2,
    offsetY: n.height / 2,
    scaleX: Number.isFinite(flipX) && flipX !== 0 ? Math.sign(flipX) : 1,
    scaleY: Number.isFinite(flipY) && flipY !== 0 ? Math.sign(flipY) : 1,
    rotation: n.rotation,
    // An eraser drag hides the strokes it crossed at once; the remove op arrives on release.
    visible: !erasedIds.value.has(n.localId),
    // A locked object (F-25) still answers a press so it can be selected and then unlocked;
    // the interaction refuses every drag of it.
    listening: true,
    // The handlers are part of the config and not template listeners: vue-konva turns
    // every `on…` entry of the config into a Konva listener, while a template listener
    // would end up as a plain attribute on a component without a single root element.
    // Every object reads the live objects and the live selection when it is clicked: the
    // objects are changed in place (group links, positions), and the canvas does not always
    // rebuild for that. The handlers therefore never close over an old copy.
    onMousedown: (event: any) => onNodePress(findNode(n.localId) ?? n, event),
    // The object keeps the landing point of the hover too: a press on empty canvas is hit
    // tested by the engine at the same position just before the canvas classifies it.
    onMouseover: (event: any) => resolvedEvent(event),
    onMouseenter: (event: any) => resolvedEvent(event),
    onMousemove: (event: any) => resolvedEvent(event),
    onPointerenter: (event: any) => resolvedEvent(event),
    onPointerover: (event: any) => resolvedEvent(event),
    onPointermove: (event: any) => resolvedEvent(event),
    onDblclick: (event: any) => onNodeDoubleClick(n, event),
  }
}

function fillOf(n: BoardNode): string {
  if (n.type === 'sticky') return stickyColorOf(n.style)
  return n.style.fill ?? '#ffffff'
}

function strokeOf(n: BoardNode): string {
  return n.style.stroke ?? '#000000'
}

function strokeWidthOf(n: BoardNode): number {
  const value = Number(n.style.strokeWidth)
  return Number.isFinite(value) ? value : 2
}

/** Whether the shape / note draws its border (PRD F-24: style 无 or a transparent colour). */
function strokeVisible(n: BoardNode): boolean {
  return nodeHasStroke(n)
}

function opacityOf(n: BoardNode): number {
  const value = Number(n.style.opacity)
  return Number.isFinite(value) ? value : 1
}

function rectConfig(n: BoardNode) {
  const cornerRadius = n.subtype === 'roundRect' ? 12
    : n.subtype === 'roundRectFull' ? Math.min(n.width, n.height) / 2
      : n.type === 'sticky' ? 3 : 0
  return {
    x: 0,
    y: 0,
    width: n.width,
    height: n.height,
    cornerRadius,
    fill: fillOf(n),
    stroke: strokeVisible(n) ? strokeOf(n) : undefined,
    strokeWidth: strokeVisible(n) ? strokeWidthOf(n) : 0,
    dash: nodeStrokeDashArray(n),
    opacity: opacityOf(n),
    // The note's shadow is drawn by the canvas, so it has to be reached by a click as well.
    shadowColor: n.type === 'sticky' ? 'rgba(31, 35, 41, 0.16)' : undefined,
    shadowBlur: n.type === 'sticky' ? 8 : 0,
    shadowOffsetY: n.type === 'sticky' ? 2 : 0,
  }
}

function ellipseConfig(n: BoardNode) {
  return {
    x: n.width / 2,
    y: n.height / 2,
    radiusX: n.width / 2,
    radiusY: n.height / 2,
    fill: fillOf(n),
    stroke: strokeVisible(n) ? strokeOf(n) : undefined,
    strokeWidth: strokeVisible(n) ? strokeWidthOf(n) : 0,
    dash: nodeStrokeDashArray(n),
    opacity: opacityOf(n),
  }
}

function lineConfig(n: BoardNode) {
  // The line is drawn between the two ends it stores: the same ends its dots sit on, so
  // a dot can never sit somewhere else than on the line it belongs to.
  const ends = lineLocalEnds(n)
  return {
    points: [ends.from.x, ends.from.y, ends.to.x, ends.to.y],
    stroke: strokeVisible(n) ? strokeOf(n) : undefined,
    strokeWidth: strokeVisible(n) ? strokeWidthOf(n) : 0,
    dash: nodeStrokeDashArray(n),
    lineCap: 'round',
    lineJoin: 'round',
    hitStrokeWidth: 14,
    opacity: opacityOf(n),
  }
}

/** The line of a freehand stroke (PRD F-59): round caps and joins, opacity for the highlighter. */
function freehandLineConfig(n: BoardNode) {
  const points = freehandLocalPoints(n)
  const visualWidth = freehandEffectiveWidth(n)
  return {
    points: points.flatMap((point) => [point.x, point.y]),
    stroke: freehandStrokeColor(n),
    strokeWidth: visualWidth,
    opacity: freehandOpacity(n),
    lineCap: 'round',
    lineJoin: 'round',
    // Pick tolerance is the stroke width plus 4 world units on either side (F-61).
    hitStrokeWidth: 2 * (visualWidth + BRUSH_HIT_EXTRA),
    listening: true,
    name: `freehand-${n.localId}`,
  }
}

/** A one-point stroke is a dot at its point. */
function freehandDotConfig(n: BoardNode) {
  const point = freehandLocalPoints(n)[0] ?? { x: 0, y: 0 }
  const visualWidth = freehandEffectiveWidth(n)
  return {
    x: point.x,
    y: point.y,
    radius: Math.max(0.01, visualWidth / 2),
    fill: freehandStrokeColor(n),
    opacity: freehandOpacity(n),
    listening: false,
    name: `freehand-dot-${n.localId}`,
  }
}

/** A transparent, wider dot so a one-point stroke can be clicked and dragged. */
function freehandDotHitConfig(n: BoardNode) {
  const point = freehandLocalPoints(n)[0] ?? { x: 0, y: 0 }
  return {
    x: point.x,
    y: point.y,
    radius: Math.max(0.01, freehandEffectiveWidth(n) + BRUSH_HIT_EXTRA),
    fill: 'rgba(0, 0, 0, 0.001)',
    listening: true,
    name: `freehand-dot-hit-${n.localId}`,
  }
}

function connectorConfig(n: BoardNode) {
  // The line stops at the arrowhead, so the arrow lies in front of the line.
  const geometry = connectorGeometryFor(n)
  // The line and its arrowheads are drawn in the group of the line, so their points are
  // relative to the same origin: the line ends exactly at the base of the arrowhead.
  const origin = geometry.origin
  // A straight line has two points, a polyline the points of its smooth bend.
  const points = geometry.stroke.flatMap((point) => [point.x - origin.x, point.y - origin.y])
  return {
    points,
    // A dashed line is drawn with dashes of eight and gaps of six.
    dash: connectorDashArray(n),
    stroke: strokeOf(n),
    strokeWidth: strokeWidthOf(n),
    lineCap: 'round',
    lineJoin: 'round',
    // A thin line is hard to click; the hit area is wider than the line (PRD F-11).
    hitStrokeWidth: 16,
    opacity: opacityOf(n),
    name: `connector-${n.localId}`,
  }
}

function connectorSelectionHaloConfig(n: BoardNode) {
  const geometry = connectorGeometryFor(n)
  return {
    points: geometry.stroke.flatMap((point) => [point.x, point.y]),
    stroke: '#3370ff',
    strokeWidth: Math.max(strokeWidthOf(n), 2) + 8 / props.scale,
    opacity: 0.16,
    lineCap: 'round',
    lineJoin: 'round',
    listening: false,
    name: `connector-selected-halo-${n.localId}`,
  }
}

function connectorSelectionLineConfig(n: BoardNode) {
  const geometry = connectorGeometryFor(n)
  return {
    points: geometry.stroke.flatMap((point) => [point.x, point.y]),
    stroke: '#3370ff',
    strokeWidth: Math.max(strokeWidthOf(n) + 1 / props.scale, 2.5 / props.scale),
    dash: connectorDashArray(n),
    lineCap: 'round',
    lineJoin: 'round',
    listening: false,
    name: `connector-selected-line-${n.localId}`,
  }
}

function connectorSelectionHeadConfigs(n: BoardNode) {
  return connectorCapConfigs(n, '#3370ff', 'world')
}

function connectorSelectionEndConfigs(n: BoardNode) {
  const ends = connectorEnds(n)
  return (['from', 'to'] as const).map((end) => ({
    x: ends[end].x,
    y: ends[end].y,
    radius: HANDLE_SIZE / 2 / props.scale,
    fill: '#ffffff',
    stroke: '#3370ff',
    strokeWidth: handleStroke.value,
    listening: false,
    name: `connector-selected-end-${end}-${n.localId}`,
  }))
}

/**
 * The start/end caps of a connection line, in the group's coordinates. Every cap style is a
 * list of paths (open V, triangle, diamond, sampled circle); they are drawn after the line
 * so the line never covers them.
 */
function connectorCapConfigs(
  n: BoardNode,
  colorOverride?: string,
  space: ConnectorCapCoordinateSpace = 'local',
): Record<string, unknown>[] {
  const geometry = connectorGeometryFor(n)
  const origin = geometry.origin
  const lineColor = colorOverride ?? strokeOf(n)
  const configs: Record<string, unknown>[] = []
  for (const cap of geometry.caps) {
    for (let index = 0; index < cap.paths.length; index += 1) {
      const path = cap.paths[index]
      configs.push({
        points: connectorCapPointsInSpace(path, origin, space),
        closed: path.closed,
        fill: path.fill === 'color' ? lineColor : path.fill === 'white' ? '#ffffff' : undefined,
        stroke: path.stroke ? lineColor : undefined,
        strokeWidth: path.stroke ? strokeWidthOf(n) : 0,
        lineCap: 'round',
        lineJoin: 'round',
        opacity: colorOverride ? 1 : opacityOf(n),
        listening: false,
        name: `connector-cap-${cap.end}-${index}-${n.localId}`,
      })
    }
  }
  return configs
}

/** The label of a connection line: a white rounded backdrop with the text centred on the path. */
function connectorLabelConfig(n: BoardNode) {
  const layout = connectorLabelFor(n)
  if (!layout) return null
  return {
    group: {
      x: layout.box.x,
      y: layout.box.y,
      width: layout.width,
      height: layout.height,
      listening: true,
      name: `connector-label-${n.localId}`,
      // The label is part of the connector: a press selects the line, a double-click edits
      // the label (PRD F-37).
      onMousedown: (event: any) => onNodePress(findNode(n.localId) ?? n, event),
      onDblclick: (event: any) => {
        if (event?.cancelBubble) event.cancelBubble = true
        if (interactiveEdit.value) emit('edit-label', n.localId)
      },
    },
    rect: {
      x: 0, y: 0, width: layout.width, height: layout.height,
      cornerRadius: 4, fill: '#ffffff', listening: true,
      name: `connector-label-bg-${n.localId}`,
    },
    text: {
      x: layout.paddingX,
      y: layout.paddingY,
      width: Math.max(1, layout.width - layout.paddingX * 2),
      height: Math.max(1, layout.height - layout.paddingY * 2),
      text: layout.lines.join('\n'),
      fontSize: layout.fontSize,
      fontFamily: BOARD_FONT_FAMILY,
      fontStyle: layout.bold ? 'bold' : 'normal',
      lineHeight: CONNECTOR_LABEL_LINE_HEIGHT,
      fill: layout.color,
      align: layout.align,
      verticalAlign: 'middle',
      wrap: 'none',
      listening: false,
      name: `connector-label-text-${n.localId}`,
    },
  }
}

/** The group of the end dots: the same top-left the line group is placed at. */
function connectorEndsGroupConfig(n: BoardNode) {
  const ends = connectorEnds(n)
  const box = rectFromPoints(ends.from, ends.to)
  return { x: box.x, y: box.y, listening: false }
}

/** True when a cap sits on that end: no extra endpoint dot is drawn there. */
function connectorEndHasArrow(n: BoardNode, end: 'from' | 'to'): boolean {
  const caps = connectorCaps(n)
  return (end === 'from' ? caps.start : caps.end) !== 'none'
}

/** The dots that show the two ends of a connection line. */
function connectorEndConfig(n: BoardNode, end: 'from' | 'to') {
  const ends = connectorEnds(n)
  const box = rectFromPoints(ends.from, ends.to)
  const point = end === 'from' ? ends.from : ends.to
  // The ends are the handles of a selected line: the press on one is the grab of that end,
  // from the exact native press of the canvas (`onNativePress`). A selected line does not
  // resize as a box, so a press on an end must not be answered as the box's handle.
  const selected = props.selected.includes(n.localId)
  const name = `connector-end-${end}`
  return {
    x: point.x - box.x,
    y: point.y - box.y,
    // A selected line shows a handle-sized dot, the size of the handles of a box (AC-17).
    radius: selected ? HANDLE_SIZE / 2 / props.scale : 3.5 / props.scale,
    fill: '#ffffff',
    stroke: strokeOf(n),
    strokeWidth: Math.max(1, strokeWidthOf(n) / props.scale),
    name,
    onMouseDown: selected ? (event: any) => {
      // The native press of the canvas began this gesture already (it claims the release);
      // the handler of the end only answers a press that Konva delivered on its own.
      if (interaction.interaction.value.kind === 'connect') return
      if (event) event.cancelBubble = true
      const world = worldFromNative(event?.evt) ?? point
      setPointerDown(true)
      setNativePress(true)
      interaction.claimCanvas()
      interaction.onConnectorEndMouseDown(world)
    } : undefined,
  }
}

/** The closed outline of a shape drawn as a polygon/path (all shapes besides the native ones). */
function shapeOutlineConfig(n: BoardNode) {
  const geometry = shapeGeometry(n.subtype, n.width, n.height)
  return {
    points: geometry.outline.flatMap((point) => [point.x, point.y]),
    closed: true,
    fill: fillOf(n),
    stroke: strokeVisible(n) ? strokeOf(n) : undefined,
    strokeWidth: strokeVisible(n) ? strokeWidthOf(n) : 0,
    dash: nodeStrokeDashArray(n),
    opacity: opacityOf(n),
    lineJoin: 'round',
  }
}

/** Extra stroke-only paths of a shape (the cylinder's top ellipse arc). */
function shapeDetailConfigs(n: BoardNode) {
  const geometry = shapeGeometry(n.subtype, n.width, n.height)
  return geometry.details.map((detail) => ({
    points: detail.flatMap((point) => [point.x, point.y]),
    closed: false,
    stroke: strokeVisible(n) ? strokeOf(n) : undefined,
    strokeWidth: strokeVisible(n) ? strokeWidthOf(n) : 0,
    dash: nodeStrokeDashArray(n),
    opacity: opacityOf(n),
    lineCap: 'round',
    lineJoin: 'round',
    listening: false,
  }))
}

/** The search hit frames drawn above everything, never part of an export (PRD F-11). */
function searchHighlightConfig(highlight: SearchHighlight) {
  return {
    x: highlight.x,
    y: highlight.y,
    width: Math.max(1, highlight.width),
    height: Math.max(1, highlight.height),
    fill: highlight.current ? 'rgba(245, 74, 69, 0.2)' : 'rgba(255, 214, 10, 0.28)',
    stroke: highlight.current ? '#F54A45' : '#F5B400',
    strokeWidth: 2 / props.scale,
    cornerRadius: 3 / props.scale,
    listening: false,
    name: highlight.current ? 'search-highlight-current' : 'search-highlight-other',
  }
}

/** The outline of the shape being dragged out with a shape tool (PRD F-32 preview). */
const pendingShapeParts = computed(() => {
  const preview = pendingShape.value
  if (!preview) return null
  const geometry = shapeGeometry(preview.kind, preview.box.width, preview.box.height)
  return {
    x: preview.box.x,
    y: preview.box.y,
    outline: geometry.outline.flatMap((point) => [point.x, point.y]),
    details: geometry.details.map((detail) => detail.flatMap((point) => [point.x, point.y])),
  }
})

/** The table's fills, grid lines, texts and its transparent hit rectangle (local coords). */
function tableSkipKey(node: BoardNode): string | null {
  const edit = props.tableEdit
  if (!edit || edit.localId !== node.localId) return null
  const layout = tableLayout(node)
  return tableVisibleKey(layout.data, edit.r, edit.c)
}

function tableFillConfigs(node: BoardNode) {
  const model = tableRenderModel(node, { skipTextKey: tableSkipKey(node) })
  return model.fills.map((fill) => ({
    x: fill.x, y: fill.y, width: Math.max(0, fill.width), height: Math.max(0, fill.height),
    fill: fill.fill, opacity: fill.opacity, listening: false, name: fill.name,
  }))
}

function tableLineConfigs(node: BoardNode) {
  const model = tableRenderModel(node, { skipTextKey: tableSkipKey(node) })
  return model.lines.map((line) => ({
    points: line.points, stroke: line.stroke, strokeWidth: line.strokeWidth,
    dash: line.dash, opacity: line.opacity, lineCap: 'butt', listening: false, name: line.name,
  }))
}

function tableTextConfigs(node: BoardNode) {
  const model = tableRenderModel(node, { skipTextKey: tableSkipKey(node) })
  return model.texts.map((text) => {
    const config: Record<string, unknown> = {
      x: text.x, y: text.y, width: text.width, height: text.height,
      text: text.text, fontSize: text.fontSize, fontFamily: text.fontFamily,
      fontStyle: text.fontStyle, lineHeight: text.lineHeight, fill: text.fill,
      align: text.align, verticalAlign: text.verticalAlign, wrap: text.wrap,
      opacity: text.opacity, listening: false, name: text.name,
    }
    if (text.decoration) config.textDecoration = text.decoration
    return config
  })
}

function tableHitConfig(node: BoardNode) {
  return {
    x: 0, y: 0, width: Math.max(1, node.width), height: Math.max(1, node.height),
    fill: 'rgba(0,0,0,0)', listening: true, name: `table-${node.localId}`,
  }
}

/** The background / border of a section (PRD F-4, §5.1). */
function sectionBackgroundConfig(n: BoardNode) {
  const visual = sectionVisual(n)
  return {
    x: 0, y: 0, width: Math.max(1, n.width), height: Math.max(1, n.height),
    cornerRadius: visual.cornerRadius,
    fill: visual.fill ?? 'rgba(0, 0, 0, 0)',
    stroke: visual.borderColor,
    strokeWidth: visual.borderWidth,
    dash: visual.borderDash,
    opacity: visual.opacity,
    listening: true,
    name: `section-bg-${n.localId}`,
  }
}

/** The title capsule outside the top-left corner of a section. */
function sectionTitleConfig(n: BoardNode) {
  const visual = sectionVisual(n)
  if (!visual.titleVisible) return null
  return {
    rect: {
      x: 0, y: -visual.capsule.height - 4,
      width: visual.capsule.width, height: visual.capsule.height,
      cornerRadius: 4, fill: visual.capsuleBg, listening: true,
      name: `section-title-bg-${n.localId}`,
    },
    text: {
      x: 8, y: -visual.capsule.height - 4,
      width: visual.capsuleTextWidth, height: visual.capsule.height,
      text: visual.title,
      fontSize: 12, fontFamily: BOARD_FONT_FAMILY,
      fill: '#ffffff', align: 'left', verticalAlign: 'middle',
      wrap: 'none', ellipsis: true, listening: false,
      name: `section-title-text-${n.localId}`,
    },
  }
}

/** The box of the section being dragged out with the section tool (PRD F-2 preview). */
const pendingSectionConfig = computed(() => {
  const box = pendingSection.value
  if (!box) return null
  return {
    x: box.x, y: box.y, width: Math.max(1, box.width), height: Math.max(1, box.height),
    fill: 'rgba(51, 112, 255, 0.06)', stroke: '#3370ff', strokeWidth: 1 / props.scale,
    dash: [4 / props.scale, 3 / props.scale], listening: false, name: 'section-preview',
  }
})

/** The box of the table being dragged out with the table tool (PRD F-52 preview). */
const pendingTableConfig = computed(() => {
  const box = pendingTable.value
  if (!box) return null
  return {
    x: box.x, y: box.y, width: Math.max(1, box.width), height: Math.max(1, box.height),
    fill: 'rgba(51, 112, 255, 0.08)', stroke: '#3370ff', strokeWidth: 1 / props.scale,
    dash: [4 / props.scale, 3 / props.scale], listening: false, name: 'table-preview',
  }
})

/** The blue frame of the selected cell / row / column of the table (PRD F-53/F-54). */
const tableSelectionConfigs = computed(() => {
  const selection = props.tableSelection
  if (!selection) return []
  const node = props.nodes.find((item) => item.localId === selection.localId)
  if (!node || node.type !== 'table') return []
  const local = tableSelectionLocalRect(node, selection)
  const world = tableRectWorldConfig(node, local)
  return [{
    x: world.x, y: world.y, width: Math.max(1, world.width), height: Math.max(1, world.height),
    offsetX: Math.max(1, world.width) / 2, offsetY: Math.max(1, world.height) / 2,
    rotation: world.rotation,
    fill: selection.kind === 'cell' ? 'rgba(51, 112, 255, 0.06)' : 'rgba(51, 112, 255, 0.10)',
    stroke: '#3370ff', strokeWidth: 1.5 / props.scale, listening: false,
    name: `table-selection-${selection.kind}`,
  }]
})

/** The table that currently shows its row / column dots: the selected one, or the hovered one. */
function tableHandleTarget(): BoardNode | null {
  if (!interactiveEdit.value || props.readOnly || props.tool !== 'select') return null
  if (props.editingTextId || props.editingLabelId || props.tableEdit) return null
  if (props.selected.length === 1) {
    const node = props.nodes.find((item) => item.localId === props.selected[0])
    if (node && node.type === 'table' && !node.data?.locked) return node
  }
  if (hoveredId.value) {
    const node = props.nodes.find((item) => item.localId === hoveredId.value)
    if (node && node.type === 'table' && !node.data?.locked) return node
  }
  return null
}

/** The row / column selection dots of the selected (or hovered) table (PRD F-54). */
const tableHandleDots = computed(() => {
  const node = tableHandleTarget()
  if (!node) return []
  const handles = tableBandHandles(node, props.scale)
  return [
    ...handles.rows.map((handle) => ({ axis: 'row' as const, index: handle.index, x: handle.x, y: handle.y })),
    ...handles.cols.map((handle) => ({ axis: 'col' as const, index: handle.index, x: handle.x, y: handle.y })),
  ]
})

function tableHandleConfig(dot: { axis: 'row' | 'col'; index: number; x: number; y: number }) {
  return {
    x: dot.x, y: dot.y, radius: TABLE_HANDLE_RADIUS / props.scale,
    fill: '#3370ff', stroke: '#ffffff', strokeWidth: 1 / props.scale, listening: false,
    name: `table-handle-${dot.axis}-${dot.index}`,
  }
}

/** The table node whose row / column dots a press at `world` can hit. */
function selectedTableForHandles(world?: Point): BoardNode | null {
  const target = tableHandleTarget()
  if (target && (!world || tableBandHandleAt(target, world, props.scale))) return target
  if (!interactiveEdit.value || props.readOnly || props.tool !== 'select') return null
  if (props.editingTextId || props.editingLabelId || props.tableEdit) return null
  if (!world) return null
  const candidates = [...props.nodes]
    .filter((node) => node.type === 'table' && !node.data?.locked)
    .sort((a, b) => b.zIndex - a.zIndex || b.localId.localeCompare(a.localId))
  for (const node of candidates) {
    if (tableBandHandleAt(node, world, props.scale)) return node
  }
  return null
}

const tableEditNode = computed<BoardNode | null>(() => {
  const edit = props.tableEdit
  if (!edit) return null
  const node = props.nodes.find((item) => item.localId === edit.localId)
  return node && node.type === 'table' ? node : null
})

function textConfig(n: BoardNode, overrideText?: string) {
  const isShape = n.type === 'shape'
  const padding = nodeTextPadding(n)
  const fontSize = nodeFontSize(n)
  const config: Record<string, unknown> = {
    x: padding,
    y: padding,
    width: Math.max(10, n.width - padding * 2),
    text: overrideText ?? n.text,
    fontSize,
    fontFamily: BOARD_FONT_FAMILY,
    fontStyle: [n.style.bold ? 'bold' : '', n.style.italic ? 'italic' : ''].filter(Boolean).join(' ') || 'normal',
    // Konva's `lineHeight` is a factor of the font size and not a pixel value: passing
    // pixels here would make every line taller than the box and cut the text off.
    lineHeight: TEXT_LINE_HEIGHT,
    fill: colorWithAlpha(nodeTextColor(n), opacityOf(n) * nodeTextColorOpacity(n)),
    align: nodeTextAlign(n),
    verticalAlign: isShape ? 'middle' : 'top',
    wrap: isShape || n.type === 'sticky' ? 'char' : 'word',
    listening: false,
  }
  const decoration = nodeTextDecoration(n)
  if (decoration) config.textDecoration = decoration
  // The box of a shape or a note is fixed, so its text is cut off at the edge of the box.
  // A text box grows with its content instead, so Konva is left to measure its height.
  if (isShape) config.height = Math.max(10, n.height - padding * 2)
  if (n.type === 'sticky') config.height = Math.max(10, n.height - padding * 2)
  return config
}

/** The background colour behind the whole text (PRD F-42), in the node's local coordinates. */
function textBackgroundConfig(n: BoardNode) {
  const background = nodeTextBackground(n)
  if (!background) return null
  const box = nodeTextContentBox(n)
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    fill: colorWithAlpha(background, opacityOf(n)),
    cornerRadius: 2,
    listening: false,
  }
}

/** Selected empty shapes / notes show a grey 「输入文本」 placeholder (PRD F-45). */
const emptyPlaceholders = computed(() => {
  if (!interactiveEdit.value || props.editingTextId) return []
  if (selectedNodes.value.length !== 1 || props.tool !== 'select') return []
  const node = selectedNodes.value[0]
  if (!((node.type === 'shape' && node.subtype !== 'line' && node.subtype !== 'freehand') || node.type === 'sticky')) return []
  if (node.text.trim()) return []
  const pad = nodeTextPadding(node)
  const inBox = node.type === 'shape' || node.type === 'sticky'
  const fontSize = nodeFontSize(node) * props.scale
  return [{
    localId: node.localId,
    text: '输入文本',
    style: {
      left: `${node.x * props.scale + props.pan.x}px`,
      top: `${node.y * props.scale + props.pan.y}px`,
      width: `${node.width * props.scale}px`,
      height: `${node.height * props.scale}px`,
      transform: `rotate(${node.rotation}deg)`,
      transformOrigin: 'center center',
      padding: `${(inBox ? pad : 0) * props.scale}px`,
      fontSize: `${Math.max(10, fontSize)}px`,
      lineHeight: `${TEXT_LINE_HEIGHT}`,
      justifyContent: node.type === 'shape' ? 'center' : 'flex-start',
      alignItems: node.type === 'shape' ? 'center' : 'flex-start',
      textAlign: nodeTextAlign(node),
      color: '#BBBFC4',
      boxSizing: 'border-box',
    } as CSSProperties,
  }]
})

function onNodeDoubleClick(node: BoardNode, event: any) {
  event.cancelBubble = true
  if (!interactiveEdit.value) return
  // Double-clicking a node edits its text in place (full screen and F-9 preview alike);
  // the article preview's own double-click handler must not also open the full screen editor.
  const stopNative = () => {
    const native = event?.evt
    if (native && typeof native.stopPropagation === 'function') native.stopPropagation()
  }
  // A modified click (multi-select / penetration) never opens the text editor, even when the
  // browser counts two rapid clicks on the same object as a double click.
  if (event?.evt?.metaKey || event?.evt?.ctrlKey || event?.evt?.shiftKey || event?.evt?.altKey) return
  // A section has no text; double-clicking its title capsule edits the title (PRD F-5).
  if (node.type === 'section') {
    const world = event?.evt ? worldFromNative(event.evt) : null
    if (!world) return
    const live = findNode(node.localId) ?? node
    if (!sectionTitle(live)) return
    const capsule = sectionVisual(live).capsule
    if (world.x >= capsule.x && world.x <= capsule.x + capsule.width
      && world.y >= capsule.y && world.y <= capsule.y + capsule.height) {
      stopNative()
      emit('edit-section-title', live.localId)
    }
    return
  }
  // A group has no text of its own; a member can only be edited on its own.
  if (node.type === 'group') return
  // A freehand stroke carries no text.
  if (node.subtype === 'freehand') return
  if (node.type === 'table') {
    const world = event?.evt ? worldFromNative(event.evt) : null
    if (!world) return
    const live = findNode(node.localId) ?? node
    if (live.data?.locked) return
    const cell = tableCellAtWorld(live, world)
    if (!cell) return
    // A double click on two different cells (two quick single clicks) is not a cell edit.
    const previous = previousTablePress
    if (!previous || previous.localId !== live.localId || Date.now() - previous.time > 1200) return
    const firstCell = tableCellAtWorld(live, previous.world)
    if (!firstCell || firstCell.r !== cell.r || firstCell.c !== cell.c) return
    stopNative()
    emit('table-edit-cell', { localId: live.localId, r: cell.r, c: cell.c })
    return
  }
  if (node.type === 'connector') {
    // PRD F-37: double-clicking the label edits it. PRD F-39: double-clicking the line or
    // its middle pops the insert-shape panel at the click point.
    const world = event?.evt ? worldFromNative(event.evt) : null
    if (!world) return
    const layout = connectorLabelFor(node)
    if (layout && world.x >= layout.box.x && world.x <= layout.box.x + layout.box.width
      && world.y >= layout.box.y && world.y <= layout.box.y + layout.box.height) {
      stopNative()
      emit('edit-label', node.localId)
      return
    }
    emit('insert-shape', { connectorId: node.localId, at: { x: world.x, y: world.y } })
    return
  }
  stopNative()
  emit('edit-text', node.localId)
}

function onDocumentKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Shift' || props.embedded) return
  interaction.setShift(true)
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

function onKeyDown(event: KeyboardEvent) {
  // An embedded preview owns no keyboard shortcuts: the document keeps the space bar and
  // every other key, including undo / redo (the board block handles those itself).
  if (props.embedded) return
  if (event.key === 'Shift') interaction.setShift(true)
  // The preview in the document is not editable: the space bar has to stay a space bar.
  if (!props.editable) return
  if (isTypingTarget(event.target)) return
  if (event.code !== 'Space') return
  if (isTypingTarget(event.target)) return
  if (!interaction.spaceDown.value) {
    interaction.setSpace(true)
    event.preventDefault()
  }
}

function onKeyUp(event: KeyboardEvent) {
  if (props.embedded) return
  if (event.key === 'Shift') interaction.setShift(false)
  if (!props.editable) return
  if (event.code === 'Space') interaction.setSpace(false)
}

function onBlur() {
  interaction.resetKeys()
}

let resizeObserver: ResizeObserver | undefined
/** Stops the native press/wheel listeners of the root this mount attached (see `onMounted`). */
let rootListeners: (() => void) | null = null

onMounted(() => {
  if (import.meta.env?.DEV) {
    ;(globalThis as unknown as { __boardStageMounts?: Map<string, any> }).__boardStageMounts ??= new Map()
  }
  // The boxes are measured after the canvases of the document stop scrolling behind the
  // overlay; measuring right away was fine before, so this keeps that behaviour.
  resizeObserver = new ResizeObserver(() => {
    width.value = root.value?.clientWidth ?? 0
    height.value = root.value?.clientHeight ?? 0
  })
  if (!props.embedded) { (window as any).__hb = (n: string) => {
    const node: BoardNode | undefined = props.nodes.find((x) => x.localId === n)
    return {
      down: pointerDown(),
      kind: interaction.interaction.value.kind,
      ptr: pointerScreen(),
      // The press the pointer listener saw (`null` when it landed on a shape's canvas
      // listener first); the desktop tests turn a press on a desktop shape into a drag.
      press: interaction.lastPress?.(),
      node: node ? { localId: node.localId, x: node.x, y: node.y, width: node.width, height: node.height } : null,
      handles: resizeHandles.value.map((h) => ({ handle: h.handle, x: h.x, y: h.y })),
      hs: handleSize.value,
      st: { x: stageNode()?.x?.(), y: stageNode()?.y?.(), sx: stageNode()?.scaleX?.() },
      r: (() => { const b = root.value?.getBoundingClientRect(); return b ? { x: b.x, y: b.y } : null })(),
    }
  } }
  if (root.value) resizeObserver.observe(root.value)
  width.value = root.value?.clientWidth ?? 0
  height.value = root.value?.clientHeight ?? 0
  window.addEventListener('keydown', onKeyDown)
  // A key press that lands on a toolbar button (which takes the focus) still has to reach
  // the canvas: Shift decides whether a handle keeps the ratio (AC-14).
  document.addEventListener('keydown', onDocumentKeyDown, true)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  canvasRelease = listenCanvasRelease(stageRefName, onPointerUp)
  ;(globalThis as unknown as { __boardCanvasMounts?: Map<string, boolean> }).__boardCanvasMounts ??= new Map()
  ;(globalThis as unknown as { __boardCanvasMounts: Map<string, boolean> }).__boardCanvasMounts.set(stageRefName, true)
  // The page hears a move once: at the capture phase of the document, before Konva's own
  // forwarders (each stage listens for `pointermove` / `mousemove` on the window and
  // re-dispatches it on its content) deliver it again. A menu or a splitter outside the
  // canvas still reaches this listener, and a move of a remote pointer is no press.
  document.addEventListener('mousemove', onStageMouseMoveNative, true)
  // Konva captures the pointer on a press inside the canvas, and a captured pointer stops
  // the browser from sending the compatibility `mousemove`: every move of the drag then
  // arrives as a `pointermove` only (D1). Both are heard, and one move is one step
  // whichever of the two carries it (the repeated position is ignored).
  document.addEventListener('pointermove', onStageMouseMoveNative, true)
  // The press is heard on the native `pointerdown` of the canvas root. Konva also listens
  // for it on its content element (inside the canvas), and later synthesizes the
  // compatibility `mousedown`; the press is classified once, here, before the object's own
  // Konva handler hears it.
  // `onMounted` can run before the template's ref is there (the engine arrives asynchronously
  // and the board markup is drawn on the next tick): a missing root meant no native press
  // listener at all, and a press on a handle was left to Konva's object handler as a move (D1).
  // The subscriber reads the ref when it is set; the listener is removed from that same node.
  const pressRoot = watch(root, (element, previous) => {
    previous?.removeEventListener('pointerdown', onNativePress, false)
    previous?.removeEventListener('wheel', onWheel)
    element?.addEventListener('pointerdown', onNativePress, false)
    element?.addEventListener('wheel', onWheel, { passive: false })
  }, { flush: 'post', immediate: true })
  rootListeners?.()
  rootListeners = pressRoot
  root.value?.addEventListener('wheel', onWheel, { passive: false })
  if (import.meta.env.DEV) {
    ;(window as any).__boardStageD1 = { presses: [], clear() { this.presses = [] } }
    // The browser check maps board coordinates to the real canvas with these numbers.
    // A group lists its members with the row a child's `parentId` uses for it (PRD AC-16:
    // a click inside a group picks the group, and the members are what it stands for).
    // The global probes belong to the full screen editor: the embedded preview behind it
    // mounts the same component and must not replace them (its selection is its own, and
    // unmounting the preview when the board turns empty cleared the editor's probe).
    if (!props.embedded) {
      ;(window as any).__boardStage = () => ({ stage: stageNode(), root: root.value, width: width.value, height: height.value, selection: [...liveSelection.value], id: stageRefName, delaysSteps: () => true, groupMembers: groupMembersOf })
    }
    // The measurements of the browser check (handles, the world point of a page point); the
    // editor never reads this.
    if (!props.embedded) { (window as any).__boardDebug = {
      handles: () => resizeHandles.value.map((p) => ({ handle: p.handle, x: p.x, y: p.y })),
      handlesAt: (clientX: number, clientY: number) => {
        const world = worldFromNative({ clientX, clientY } as MouseEvent)
        return {
          world,
          handles: resizeHandles.value.map((p) => ({ handle: p.handle, x: p.x, y: p.y })),
          kind: interaction.interaction.value.kind,
        }
      },
      world: (clientX: number, clientY: number) => worldFromNative({ clientX, clientY } as MouseEvent),
      node: (localId: string) => {
        const node = props.nodes.find((n) => n.localId === localId)
        return node ? { localId: node.localId, x: node.x, y: node.y, width: node.width, height: node.height, rotation: node.rotation } : null
      },
      perspective: (localId: string) => {
        const node = props.nodes.find((n) => n.localId === localId)
        return { box: node ? nodeBounds(node) : null, bounds: selectionBounds.value, multiple: multipleSelection.value }
      },
      connectorPath: (localId: string) => {
        const node = props.nodes.find((item) => item.localId === localId)
        return node && node.type === 'connector' ? connectorPath(node, connectorRoutingObstacles.value).map((point) => ({ ...point })) : null
      },
      connectorObstacles: () => connectorRoutingObstacles.value.map((item) => ({ ...item })),
      quickDots: () => quickCreateDots.value.map((dot) => ({ ...dot })),
      rotate: () => (rotateHandlePosition.value ? { ...rotateHandlePosition.value } : null),
      rotateConfig: () => JSON.parse(JSON.stringify(rotateHandleConfig.value)),
      ports: () => connectorPortDots.value.map((dot) => ({ ...dot })),
      snap: () => (snapRingConfig.value ? { ...snapRingConfig.value } : null),
      searchHighlights: () => (props.searchHighlights ?? []).map((item) => ({ ...item })),
      reset: () => { lastDragStart = null; lastGestureKind = null },
    } }
  }
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', onKeyDown)
  document.removeEventListener('keydown', onDocumentKeyDown, true)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  canvasRelease?.dispose()
  ;(globalThis as unknown as { __boardCanvasMounts?: Map<string, boolean> }).__boardCanvasMounts?.delete(stageRefName)
  document.removeEventListener('mousemove', onStageMouseMoveNative, true)
  document.removeEventListener('pointermove', onStageMouseMoveNative, true)
  rootListeners?.()
  rootListeners = null
})
</script>

<template>
  <div ref="root" class="board-stage" :style="{ cursor: cursorStyle, ...gridStyle }" @mouseleave="onStageMouseLeave"
       @contextmenu="onRootContextMenu">
    <!--
      The move is a native DOM listener: Konva delivers `mousemove` only to the Konva node
      under the pointer (it computes the target itself), so a listener on the Stage or the
      Layer never ran and a drag was frozen after its first move. The press still comes
      from Konva (it knows which object was hit); the release is the window `pointerup`
      that `endInteraction` listens to.
    -->
    <!-- The engine arrives asynchronously, so the stage and its layers only render once
         every component exists; an unloaded one would be a null vnode. -->
    <div class="board-stage__fill" tabindex="-1">
    <VStage v-if="VStage && VLayer && VGroup && VRect && VEllipse && VLine && VText && VCircle"
            :ref="rememberStage" :config="stageConfig" :style="stageStyle">
      <!-- `@mousedown` on the Stage is only the first one Vue sees on its root (the content
           div); a press on a shape is caught by the Layer below, a press on empty canvas by
           the Stage config handler. Both events are cancelled from bubbling, so a press
           never starts two interactions. -->
      <!-- The objects layer holds its children in the order they were added to it: Konva does
           not draw a list in an order it did not have when the children were made. The layer's
           own order is the rows' `zIndex` (the watch of `nodes` above), so a board read again in row
           order draws the object sent to the bottom below the one above it (AC-18). -->
      <VLayer :config="{ listening: true, name: 'objects' }">
        <VGroup v-for="node in nodes" :key="`node-${node.localId}`" :config="groupConfig(node)">
          <template v-if="node.type === 'section'">
            <VRect :config="sectionBackgroundConfig(node)" />
            <template v-if="node.localId !== editingSectionTitleId && sectionTitleConfig(node)">
              <VRect :config="sectionTitleConfig(node)!.rect" />
              <VText :config="sectionTitleConfig(node)!.text" />
            </template>
          </template>
          <template v-else-if="node.type === 'connector'">
            <VLine :config="connectorConfig(node)" />
            <VLine v-for="cap in connectorCapConfigs(node)" :key="cap.name" :config="cap" />
          </template>
          <template v-else-if="node.type === 'table'">
            <VRect v-for="fill in tableFillConfigs(node)" :key="fill.name" :config="fill" />
            <VLine v-for="line in tableLineConfigs(node)" :key="line.name" :config="line" />
            <VText v-for="text in tableTextConfigs(node)" :key="text.name" :config="text" />
            <VRect :config="tableHitConfig(node)" />
          </template>
          <template v-else>
            <VRect v-if="node.type === 'sticky' || node.subtype === 'rect' || node.subtype === 'roundRect' || node.subtype === 'roundRectFull'"
                   :config="rectConfig(node)" />
            <VEllipse v-else-if="node.subtype === 'ellipse'" :config="ellipseConfig(node)" />
            <VLine v-else-if="node.subtype === 'line'" :config="lineConfig(node)" />
            <template v-else-if="node.subtype === 'freehand'">
              <template v-if="freehandLocalPoints(node).length === 1">
                <VCircle :config="freehandDotHitConfig(node)" />
                <VCircle :config="freehandDotConfig(node)" />
              </template>
              <VLine v-else :config="freehandLineConfig(node)" />
            </template>
            <template v-else>
              <!-- The box is the press target of a shape (as it is for every object on the
                   board); a concave shape such as a brace still takes a press and a double
                   click at its centre to select and edit its text. -->
              <VRect :config="{ x: 0, y: 0, width: Math.max(1, node.width), height: Math.max(1, node.height), fill: 'rgba(0,0,0,0)', listening: true }" />
              <VLine :config="shapeOutlineConfig(node)" />
              <VLine v-for="(part, index) in shapeDetailConfigs(node)" :key="index" :config="part" />
            </template>
            <VRect v-if="node.text && textBackgroundConfig(node)" :config="textBackgroundConfig(node)" />
            <VText v-if="node.text && node.localId !== editingTextId" :config="textConfig(node)" />
          </template>
        </VGroup>
      </VLayer>
      <VLayer :config="{ listening: true }">
        <template v-for="node in nodes" :key="`end-dots-${node.localId}`">
          <template v-if="node.type === 'connector'">
            <!-- The dots are drawn from the same ends as the line: the line sits in a group
                 placed at the top-left of its ends (see `groupConfig`), so a dot has to be
                 placed there too or it would show at the ends plus that offset. -->
            <VGroup :config="connectorEndsGroupConfig(node)">
              <VCircle v-if="!connectorEndHasArrow(node, 'from')" :config="connectorEndConfig(node, 'from')" />
              <VCircle v-if="!connectorEndHasArrow(node, 'to')" :config="connectorEndConfig(node, 'to')" />
            </VGroup>
          </template>
        </template>
      </VLayer>
      <!--
        The handles follow the objects through their configs (the box the selection is read
        from), not through a rebuilt layer: a new layer is listening only after its first
        frame, and a press on a handle right after a body drag hit the object under it instead
        (D1: the same press was a move the second time). The layer is rebuilt on a selection
        or a reload only.
      -->
      <VLayer :config="{ listening: true }">
        <VGroup :config="{ listening: true }">
          <template v-for="node in selectedConnectorNodes" :key="`connector-selected-${node.localId}`">
            <VLine :config="connectorSelectionHaloConfig(node)" />
            <VLine :config="connectorSelectionLineConfig(node)" />
            <VLine v-for="head in connectorSelectionHeadConfigs(node)" :key="head.name"
                   :config="head" />
            <VCircle v-for="end in connectorSelectionEndConfigs(node)" :key="end.name"
                     :config="end" />
          </template>
          <VRect v-for="node in selectedNodes" :key="`outline-${node.localId}`"
                 :config="outlineConfig(node, multipleSelection)" :name="`outline-${node.localId}`" />
          <VRect :config="selectionFrameConfig" name="selection-outline" />
          <!-- Connection points of the hovered / selected objects (PRD F-38). -->
          <VCircle v-for="dot in connectorPortDots" :key="`port-${dot.localId}-${dot.port}`"
                   :config="connectorPortDotConfig(dot)" />
          <!-- Quick create dots of the single selected object (PRD F-40). A hovered dot is a
               blue button with a white outward arrow (Feishu parity); the other three stay
               light-blue resting dots. -->
          <template v-for="dot in quickCreateDots" :key="`quick-${dot.direction}-${selected.join(',')}`">
            <VCircle :config="quickCreateDotConfig(dot)" />
            <template v-if="quickCreateHoveredDirection === dot.direction">
              <VLine :config="quickCreateArrowConfig(dot, 'shaft')" />
              <VLine :config="quickCreateArrowConfig(dot, 'head')" />
            </template>
          </template>
          <VRect v-for="(config, index) in tableSelectionConfigs" :key="`table-selection-${index}`" :config="config" />
          <VCircle v-for="dot in tableHandleDots" :key="`table-handle-${dot.axis}-${dot.index}`" :config="tableHandleConfig(dot)" />
        <VRect v-for="point in resizeHandles" v-if="!singleLineShape" :key="`${point.handle}-${revision}-${selected.join(',')}`" :config="handleConfigAt(point)" />
          <VCircle v-for="point in resizeHandles" v-if="singleLineShape" :key="`${point.handle}-${revision}-${selected.join(',')}`" :config="lineEndHandleConfig(point)" />
          <VLine v-if="rotateHandlePosition" :config="rotateStemConfig" />
          <VEllipse v-if="rotateHandlePosition" :config="rotateHandleConfig" />
        </VGroup>
      </VLayer>
      <!-- Connector labels sit above the line and the selection highlight so the text is
           always readable and takes a double-click to edit (PRD F-37). -->
      <VLayer :config="{ listening: true }">
        <template v-for="node in nodes" :key="`connector-label-layer-${node.localId}`">
          <template v-if="node.type === 'connector' && connectorLabelConfig(node)">
            <VGroup :config="connectorLabelConfig(node)!.group">
              <VRect :config="connectorLabelConfig(node)!.rect" />
              <VText :config="connectorLabelConfig(node)!.text" />
            </VGroup>
          </template>
        </template>
      </VLayer>
      <VLayer :config="{ listening: false }">
        <VRect v-if="marquee" :config="marqueeConfig" />
        <VLine v-if="pendingLine" :config="pendingLineConfig" />
        <VLine v-if="pendingStrokeLine" :config="pendingStrokeLine" />
        <VCircle v-if="pendingStrokeDot" :config="pendingStrokeDot" />
        <VCircle v-if="eraserRingConfig" :config="eraserRingConfig" />
        <VCircle v-if="snapRingConfig" :config="snapRingConfig" />
        <VRect v-for="(highlight, index) in searchHighlights" :key="`search-highlight-${index}`"
               :config="searchHighlightConfig(highlight)" />
        <VRect v-if="pendingTableConfig" :config="pendingTableConfig" />
        <VRect v-if="pendingSectionConfig" :config="pendingSectionConfig" />
        <VGroup v-if="pendingShapeParts" :config="{ x: pendingShapeParts.x, y: pendingShapeParts.y, listening: false }" name="shape-preview">
          <VLine :config="{ points: pendingShapeParts.outline, closed: true, fill: 'rgba(51, 112, 255, 0.08)', stroke: '#3370ff', strokeWidth: 1 / scale, dash: [4 / scale, 3 / scale], lineJoin: 'round', listening: false }" />
          <VLine v-for="(points, index) in pendingShapeParts.details" :key="index"
                 :config="{ points, closed: false, stroke: '#3370ff', strokeWidth: 1 / scale, lineCap: 'round', lineJoin: 'round', listening: false }" />
        </VGroup>
      </VLayer>
    </VStage>
    </div>
    <BoardTextOverlay v-if="editingNode" :node="editingNode" :scale="scale" :pan="pan"
                      @change="emit('text-change', { localId: editingNode!.localId, text: $event })"
                      @close="emit('close-text')"
                      @composing="emit('composing', $event)"
                      @resize="emit('resize-text', { localId: editingNode!.localId, height: $event })" />
    <BoardConnectorLabelOverlay v-if="editLabelNode" :node="editLabelNode" :obstacles="connectorRoutingObstacles" :scale="scale" :pan="pan"
                                @change="emit('label-change', { localId: editLabelNode!.localId, text: $event })"
                                @close="emit('close-label')"
                                @composing="emit('composing', $event)" />
    <BoardTableOverlay v-if="tableEditNode && tableEdit" :node="tableEditNode" :r="tableEdit.r" :c="tableEdit.c"
                       :scale="scale" :pan="pan"
                       @change="emit('table-cell-change', { localId: tableEditNode.localId, r: tableEdit.r, c: tableEdit.c, text: $event })"
                       @close="emit('close-table-edit')"
                       @composing="emit('composing', $event)"
                       @limit="emit('table-limit')" />
    <div v-for="placeholder in emptyPlaceholders" :key="`empty-${placeholder.localId}`"
         class="board-empty-placeholder" data-empty-placeholder :data-placeholder-node="placeholder.localId"
         :style="placeholder.style">{{ placeholder.text }}</div>
    <div v-if="sizeTag" class="board-size-tag" data-size-tag :style="sizeTag.style">{{ sizeTag.text }}</div>
    <input v-if="sectionTitleEditNode" ref="sectionTitleInput" class="board-section-title-input"
           data-section-title-input :value="sectionTitleDraft" maxlength="1024" spellcheck="false"
           :style="sectionTitleEditorStyle" aria-label="分区标题"
           @input="sectionTitleDraft = ($event.target as HTMLInputElement).value.slice(0, 1024)"
           @keydown.enter.prevent="commitSectionTitle"
           @keydown.esc.prevent.stop="cancelSectionTitle"
           @blur="commitSectionTitle"
           @mousedown.stop @click.stop @dblclick.stop @keydown.stop />
  </div>
</template>

<style scoped>
.board-empty-placeholder {
  position: absolute;
  z-index: 5;
  display: flex;
  overflow: hidden;
  pointer-events: none;
  white-space: pre-wrap;
  word-break: break-all;
  user-select: none;
}
.board-section-title-input {
  position: absolute;
  z-index: 7;
  box-sizing: border-box;
  padding: 0 8px;
  border: 1px solid #3370ff;
  border-radius: 4px;
  background: #3370ff;
  color: #ffffff;
  font-family: inherit;
  line-height: 1.4;
  outline: none;
}
.board-size-tag {
  position: absolute;
  z-index: 6;
  height: 17px;
  padding: 0 6px;
  box-sizing: border-box;
  border-radius: 4px;
  background: #436ff6;
  color: #fff;
  font-size: 12px;
  line-height: 17px;
  white-space: nowrap;
  pointer-events: none;
  transform: translateY(0);
}
</style>
