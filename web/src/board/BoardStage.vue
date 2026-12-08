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
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Component } from 'vue'
import { loadEngine } from './boardEngine'
import { createBoardInteraction, listenCanvasRelease, type GeometryPatch } from './boardInteraction'
import { pointerDown, pointerScreen, setPointerClient, setPointerDown, setPointerScreen } from './boardViewport'
import BoardTextOverlay from './BoardTextOverlay.vue'
import {
  BOARD_FONT_FAMILY,
  TEXT_LINE_HEIGHT,
  connectorEnds,
  nodeBounds,
  nodeCenter,
  nodeFontSize,
  nodeTextAlign,
  nodeTextColor,
  nodeTextPadding,
  rectFromPoints,
  stickyColorOf,
  type BoardNode,
  type BoardTool,
  type Point,
  type ResizeHandle,
} from './boardModel'

const props = withDefaults(defineProps<{
  nodes: BoardNode[]
  selected?: string[]
  editable?: boolean
  tool?: BoardTool
  editingTextId?: string | null
  scale: number
  pan: Point
  gridVisible?: boolean
  gridSize?: number
  /** The drawing revision of the board; the canvas redraws when it changes. */
  revision?: number
}>(), {
  selected: () => [],
  editable: true,
  tool: 'select',
  editingTextId: null,
  gridVisible: true,
  gridSize: 24,
  revision: 0,
})

type LayerDirection = 'up' | 'down' | 'top' | 'bottom'
export type { LayerDirection }

const emit = defineEmits<{
  (e: 'gesture-start'): void
  (e: 'update:selected', value: string[]): void
  (e: 'create', payload: { kind: BoardTool; x: number; y: number }): void
  /** A new connection: the line starts free at `from`, or on the object `fromLocalId`. */
  (e: 'create-connector', payload: { from: Point; fromLocalId: string | null; to: Point; toLocalId: string | null }): void
  (e: 'transform', payload: { localId: string; patch: GeometryPatch; items?: { localId: string; patch: GeometryPatch }[] }): void
  (e: 'preview-drag', items: { localId: string; patch: GeometryPatch }[]): void
  /** One user gesture: every change between these two events is one undo step. */
  (e: 'gesture-end'): void
  /** The end of a connection line is attached to an object, or freed. */
  (e: 'attach-connector', payload: { connectorId: string; end: 'from' | 'to'; targetId: string | null }): void
  (e: 'edit-text', localId: string): void
  (e: 'close-text'): void
  (e: 'text-change', payload: { localId: string; text: string }): void
  (e: 'resize-text', payload: { localId: string; height: number }): void
  (e: 'view-change', payload: { scale: number; pan: Point }): void
  (e: 'composing', value: boolean): void
  (e: 'group-selection'): void
  (e: 'ungroup-selection'): void
  (e: 'layer', direction: LayerDirection): void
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

const root = ref<HTMLElement>()
const stageRefName = `board-stage-${Math.random().toString(36).slice(2)}`
/**
 * The Konva stages by the ref name of the `<VStage>` that rendered them. The name is per
 * mount, so the stage of a document preview or an earlier editor mount is never picked.
 */
const stagesByName: Record<string, any> = {}
function rememberStage(instance: any) {
  stagesByName[stageRefName] = instance?.getStage?.() ?? instance?.stage ?? null
}
const width = ref(0)
const height = ref(0)
/**
 * A press landed since the last hit test. Konva computes what is under the pointer when it
 * processes its own (batched) event, so a hit test run from the native press, before Konva
 * moved its pointer, would look at the previous position.
 */
let pressFrame = false
/** The Konva layers of this mount, by name; the hit test of an empty press needs them. */
const layersByName = new Map<string, any>()
function rememberLayers(instance: any) {
  // The names are per mount: the document preview and the editor both have an `objects`
  // layer, and a preview mounting later must not take the editor's layer away.
  for (const layer of instance?.getStage?.()?.getLayers?.() ?? []) {
    if (layer.name?.()) layersByName.set(`${stageRefName}:${layer.name()}`, layer)
  }
}
function objectLayerOf(stage: any): any {
  return stage?.getLayers?.().find((layer: any) => layer.name?.() === 'objects') ?? null
}

const interaction = createBoardInteraction({
  // The canvas owns its press and its release; see `listenCanvasRelease`.
  canvas: stageRefName,
  nodes: () => props.nodes,
  editable: () => props.editable,
  tool: () => props.tool,
  scale: () => props.scale,
  pan: () => props.pan,
  selected: () => props.selected,
  setSelection: (next) => emit('update:selected', [...next]),
  pointer: () => pointerScreen(),
  emitTransform: (payload) => emit('transform', payload),
  previewDrag: (items) => emit('preview-drag', items),
  startDrag: (payload) => { lastDragStart = payload },
  emitGestureStart: () => emit('gesture-start'),
  emitGestureEnd: () => emit('gesture-end'),
  emitCreate: (kind, at) => emit('create', { kind, x: at.x, y: at.y }),
  emitCreateConnector: (payload) => emit('create-connector', payload),
  emitAttachConnector: (payload) => emit('attach-connector', payload),
  emitViewChange: (payload) => emit('view-change', payload),
  // The move step starts with the press (no change until the pointer really moves), so a
  // plain click does not leave an empty undo step.
  emitMoveStart: () => emit('gesture-start'),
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
  resizableNode,
  rotatableNode,
} = interaction

watch(() => props.selected.join(','), () => interaction.watchSelection())

/**
 * The Konva stage of this mounted canvas. A template ref named `stageRef` is shared by
 * every mount of the component (the document preview and the editor, and a later mount),
 * so each mount registers its stage under a name of its own.
 */
function stageNode(): any {
  return stagesByName[stageRefName] ?? null
}

defineExpose({ lastDragEnd: () => lastMoveScreen, lastDragStart: () => lastDragStart })

onBeforeUnmount(() => {
  delete stagesByName[stageRefName]
})

/**
 * Konva rounds pointer positions and it only updates them for events it delivers. The
 * native pointer is exact: the stage container's box is subtracted from the client point,
 * which is the same frame Konva uses for the stage's children.
 */
function worldFromNative(event: MouseEvent): Point | null {
  // Konva reports positions in the frame of the stage's content: this canvas' scale applied,
  // before the stage's pan. The board itself keeps world coordinates, so the pan is added
  // back here; all hit tests then use the same numbers as the stored objects.
  // The measurement of this mount, not the Konva stage name: two canvases are mounted (the
  // preview and the editor), and the first native press of a click makes the stage look up
  // names again before the second press (a drag starts with a second press) is reported.
  const element = root.value
  if (!element) return null
  const rect = element.getBoundingClientRect()
  setPointerClient({ x: event.clientX, y: event.clientY })
  return {
    x: (event.clientX - rect.left) / props.scale + props.pan.x,
    y: (event.clientY - rect.top) / props.scale + props.pan.y,
  }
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

const gridStyle = computed(() => {
  if (!props.gridVisible) return {}
  const size = props.gridSize * props.scale
  return {
    backgroundImage:
      'linear-gradient(to right, var(--board-grid) 1px, transparent 1px),' +
      'linear-gradient(to bottom, var(--board-grid) 1px, transparent 1px)',
    backgroundSize: `${size}px ${size}px`,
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

function outlineConfig(n: BoardNode) {
  const box = nodeBounds(n)
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    stroke: '#3370ff',
    strokeWidth: 1 / props.scale,
    dash: [4 / props.scale, 3 / props.scale],
    listening: false,
  }
}

/** The style of the pointer over the canvas. */
const cursorStyle = computed(() => {
  if (interaction.spaceDown.value) return 'grab'
  if (props.tool !== 'select') return 'crosshair'
  return 'default'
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
  if (!multipleSelection.value) return {}
  const box = selectionBounds.value
  if (!box) return {}
  return {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    stroke: '#3370ff',
    strokeWidth: 1 / props.scale,
    dash: [4 / props.scale, 3 / props.scale],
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
const resizeHandles = computed(() => {
  const nodes = selectedNodes.value
  const box = selectionBounds.value
  if (!box || multipleSelection.value || interaction.isAttachedLine(nodes[0])) return []
  const single = !nodes[0] || nodes[0].type !== 'group'
  const frame = single ? nodeBounds(nodes[0]) : box
  const midX = frame.x + frame.width / 2
  const midY = frame.y + frame.height / 2
  const right = frame.x + frame.width
  const bottom = frame.y + frame.height
  const points = [
    { handle: 'nw' as ResizeHandle, x: frame.x, y: frame.y, wx: frame.x, wy: frame.y },
    { handle: 'n' as ResizeHandle, x: midX, y: frame.y },
    { handle: 'ne' as ResizeHandle, x: right, y: frame.y },
    { handle: 'e' as ResizeHandle, x: right, y: midY },
    { handle: 'se' as ResizeHandle, x: right, y: bottom, wx: right, wy: bottom },
    { handle: 's' as ResizeHandle, x: midX, y: bottom },
    { handle: 'sw' as ResizeHandle, x: frame.x, y: bottom },
    { handle: 'w' as ResizeHandle, x: frame.x, y: midY },
  ]
  // The frame follows the rotation of the object, so the handles sit on its corners.
  if (single && nodes[0] && nodes[0].rotation) {
    const center = nodeCenter(nodes[0])
    return points.map((point) => ({ ...point, ...rotateAround(point, center, nodes[0].rotation) }))
  }
  return points
})

const rotateHandlePosition = computed(() => {
  const box = selectionBounds.value
  if (!box) return null
  const nodes = selectedNodes.value
  if (!multipleSelection.value && nodes[0] && nodes[0].type !== 'group' && nodes[0].rotation) {
    const top = { x: nodes[0].x, y: nodes[0].y - ROTATE_HANDLE_OFFSET / props.scale }
    return rotateAround(top, nodeCenter(nodes[0]), nodes[0].rotation)
  }
  return { x: box.x + box.width / 2, y: box.y - ROTATE_HANDLE_OFFSET / props.scale }
})

function handleConfigAt(point: { handle: ResizeHandle; x: number; y: number }) {
  const target = resizableNode()
  return {
    x: point.x,
    y: point.y,
    width: handleSize.value,
    height: handleSize.value,
    offsetX: handleSize.value / 2,
    offsetY: handleSize.value / 2,
    fill: '#ffffff',
    stroke: '#3370ff',
    strokeWidth: handleStroke.value,
    cornerRadius: 2 / props.scale,
    rotation: target?.rotation ?? 0,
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
  const center = !multipleSelection.value && nodes[0] && nodes[0].type !== 'group'
    ? nodeCenter(nodes[0])
    : { x: box.x + box.width / 2, y: box.y }
  const top = !multipleSelection.value && nodes[0] && nodes[0].type !== 'group' && nodes[0].rotation
    ? rotateAround({ x: nodes[0].x + nodes[0].width / 2, y: nodes[0].y }, nodeCenter(nodes[0]), nodes[0].rotation)
    : { x: box.x + box.width / 2, y: box.y }
  return {
    points: [top.x, top.y, point.x, point.y],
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
 * A press on a resize handle, from the native event of the stage container. Konva batches
 * two pointer moves that arrive in one event and delivers the press to the node under the
 * *first* move: a press on empty canvas could be taken as a second press on a handle (a
 * marquee left its frame behind) and a press on a handle was handled after a stale move
 * (the box grew by the pointer offset between the handle and the corner). The fill element
 * sees every press and handles the one that really lands on a handle; that press does not
 * reach Konva.
 */
function onHandlePress(event: MouseEvent): boolean {
  if (!props.editable || event.button !== 0 || props.tool !== 'select' || !root.value) return false
  const rect = root.value.getBoundingClientRect()
  const scale = (stageNode()?.scaleX?.() as number | undefined) ?? props.scale
  const pan = { x: Number(stageNode()?.x?.() ?? props.pan.x), y: Number(stageNode()?.y?.() ?? props.pan.y) }
  const world = { x: (event.clientX - rect.left - pan.x) / scale, y: (event.clientY - rect.top - pan.y) / scale }
  const size = HANDLE_SIZE / 2 + 6 / scale
  const at = (spot: Point) => ({ x: spot.x * scale + pan.x + rect.left, y: spot.y * scale + pan.y + rect.top })
  const near = (spot: Point) => {
    const screen = at(spot)
    return Math.abs(screen.x - event.clientX) <= size && Math.abs(screen.y - event.clientY) <= size
  }
  const rotate = rotateHandlePosition.value
  if (rotate && near(rotate)) {
    event.preventDefault()
    event.stopPropagation()
    setPointerClient({ x: event.clientX, y: event.clientY })
    setPointerScreen(world)
    setPointerDown(true)
    setPressedByNative(true)
    interaction.claimCanvas()
    interaction.onRotateMouseDown(rotatableNode()?.localId ?? '', event)
    return true
  }
  const point = resizeHandles.value.find(near)
  if (!point) return false
  event.preventDefault()
  event.stopPropagation()
  setPointerClient({ x: event.clientX, y: event.clientY })
  setPointerScreen(world)
  setPointerDown(true)
  setPressedByNative(true)
  interaction.claimCanvas()
  interaction.onHandleMouseDown(point.handle, resizableNode()?.localId ?? '', event)
  return true
}

/**
 * The point of a Konva pointer event: Konva rounds some positions, so the native position
 * is used. A press on a handle is handled by the native listener of the stage container
 * (`onHandlePress`) before Konva sees it, so this only records positions.
 */
function resolvedEvent(event: any): any {
  if (!event) return event
  const screen = worldFromNative(event.evt)
  if (screen) setPointerScreen(screen)
  return event
}

/** The world point of the last move of the pointer over this canvas. */
let lastMoveScreen: Point | null = null
/** Where a drag of the selection began, and the objects it moves with their positions then. */
let lastDragStart: { start: Point; items: { localId: string; patch: { x: number; y: number } }[] } | null = null

function onStageMouseMoveNative(event: MouseEvent) {
  // A move that arrives without the button held no longer belongs to a drag: the browser
  // may deliver one after a release, and it must not move the object again.
  if (pointerDown() && event.buttons === 0) {
    // A release that arrived without this canvas hearing it ends a drag only when it belongs
    // to this canvas. A toolbar's own `mouseup` arrives with no buttons as well; it must not
    // end a gesture, and the `pointerup` stays the one release that ends one.
    if (interaction.interaction.value.kind !== 'none' && !pressedByNative() && !nativePress() && root.value?.contains(event.target as Node)) {
      setPointerDown(false)
      interaction.endInteraction()
    }
  }
  // Every native move drives the gesture: Konva delivers a move only to the node under the
  // pointer and batches two moves into one, so the stage handler cannot be trusted for a
  // drag (it may stop after the first move, or deliver a stale one).
  if (pointerDown() && interaction.interaction.value.kind !== 'none') {
    const screen = worldFromNative(event)
    if (screen) setPointerScreen(screen)
    lastMoveScreen = screen ?? lastMoveScreen

    // The native handler runs once per move. Konva also reports every move of the press
    // to the stage (the stage config's `onMousemove`), and that copy arrives right after
    // this one for the same position: the second call of a position is the same step.
    interaction.onStageMouseMove(event.shiftKey, screen ?? undefined)
  }
}

function onEmptyPress(event: MouseEvent) {
  // A press on a resize / rotation handle is handled here, from its exact native position.
  if (onHandlePress(event)) return
  if (props.tool !== 'select') {
    // A drawing tool: the press places the new object. It is taken here, before Konva has
    // moved its pointer, so the object lands at the click and not where the last press was.
    if ((event.target as HTMLElement | null)?.tagName !== 'CANVAS' || event.button !== 0 || !props.editable) return
    const at = worldFromNative(event)
    if (!at) return
    event.preventDefault()
    emit('create', { kind: props.tool, x: at.x, y: at.y })
    return
  }
  // A press on empty canvas has no Konva node to catch it. Konva 9 does not forward the
  // stage's own `mousedown` from the config, so the canvas element is heard directly. The
  // native event still bubbles after a shape or a handle handled it (`cancelBubble` only
  // stops Konva's own chain), so a press that any node of this stage already took is left
  // alone; the Konva hit test also says whether the press was on empty canvas.
  if ((event.target as HTMLElement | null)?.tagName !== 'CANVAS' || event.button !== 0) return
  const world = worldFromNative(event)
  if (!world) return
  pressFrame = true
  // The pointer listener records where the last press landed; the tests use it to replay a
  // press that Konva would have sent to the shape, on the coordinates of the desktop drag.
  // A press that hits an object belongs to the object's own gesture (Konva answers first);
  // the drag keeps its press position until the pointer is released.
  if (layerHitAt(world)) return
  interaction.markPressedAt(world)
  // A Konva node of this stage took the same press as its own gesture (the object under the
  // pointer answers first; the stage reports it here too). That gesture already started the
  // drag, so an empty click is not started on top of it.
  interaction.onEmptyMouseDown(event.shiftKey)
  setPointerDown(true)
  setPointerScreen(world)
  setNativePress(true)
  interaction.claimCanvas()
}

/**
 * Whether a world point hits a listening node of this canvas (an object or a handle). The
 * board layers are filled with `listening: false`, so only the objects answer.
 */
function layerHitAt(world: Point): boolean {
  if (pressFrame) {
    pressFrame = false
    // Konva has not seen this press yet: every object that covers the point counts, which
    // is what its hit test would answer.
    return props.nodes.some((node) => {
      const box = node.type === 'connector' ? rectFromPoints(connectorEnds(node).from, connectorEnds(node).to) : nodeBounds(node)
      const inside = world.x >= box.x - 2 && world.x <= box.x + box.width + 2 && world.y >= box.y - 2 && world.y <= box.y + box.height + 2
      return inside
    })
  }
  const stage = stageNode()
  if (!stage) return false
  const point = { x: (world.x - props.pan.x) * props.scale, y: (world.y - props.pan.y) * props.scale }
  const objectLayer = layersByName.get(`${stageRefName}:objects`) ?? objectLayerOf(stage)
  return !!objectLayer?.getIntersection?.(point)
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

/** The window release, scoped to this canvas (see `listenCanvasRelease`). */
let canvasRelease: { dispose(): void } | null = null

function onPointerUp(ev?: Event) {
  if (!ev) return
  // Konva may forward its own end event; it is not a release of the pointer.
  if (ev && ev.type !== 'pointerup' && ev.type !== 'pointercancel') return
  finishPress()
}

function finishPress() {
  // A press on a shape is a native press of this canvas (`nativePress`); a press on a handle
  // claims the shared flag before Konva sees it. A release only ends the gesture it held:
  // the other canvas in the page must not finish it, and a click elsewhere in the page
  // after the drag is not a release of it either.
  const held = nativePress() || pressedByNative()
  if (!held && interaction.interaction.value.kind !== 'none') return
  if (pressedByNative()) setPressedByNative(false)
  if (nativePress()) setNativePress(false)
  setPointerDown(false)
  interaction.endInteraction()
}

function onWheel(event: WheelEvent) {
  const screen = worldFromNative(event)
  if (screen) setPointerScreen(screen)
  interaction.onWheel(event)
}

function onStageMove(event: any) {
  // Konva only fires moves on the Konva node under the pointer; a short drag inside one
  // object, or over the same empty canvas, still arrives here with a current position.
  const screen = worldFromNative(event?.evt)
  if (screen) {
    setPointerScreen(screen)
  }
}

function onNodePress(node: BoardNode, event: any) {
  const screen = worldFromNative(event?.evt)
  if (screen) {
    setPointerScreen(screen)
  }
  interaction.onNodeMouseDown(node, resolvedEvent(event))
  // The pointer listener records where the press landed; that is the state every release
  // clears. A press on a shape is a native press of this canvas as well.
  markPressDown()
}

function groupConfig(n: BoardNode) {
  // A connection line is drawn straight from its ends. An attached line follows its objects
  // while they move, so it is positioned at the top-left of its ends, not at its stored box.
  if (n.type === 'connector') {
    const ends = connectorEnds(n)
    const box = rectFromPoints(ends.from, ends.to)
    return {
      x: box.x,
      y: box.y,
      rotation: 0,
      // A locked object (F-25) still answers a press so it can be selected and then unlocked;
      // the interaction refuses every drag of it.
      listening: true,
      onMousedown: (event: any) => onNodePress(findNode(n.localId) ?? n, event),
      onDblclick: (event: any) => onNodeDoubleClick(n, event),
    }
  }
  // The object rotates around its centre, so the group sits on the centre and is offset by
  // half of its size; the children are drawn with the top-left corner at (0, 0).
  return {
    x: n.x + n.width / 2,
    y: n.y + n.height / 2,
    offsetX: n.width / 2,
    offsetY: n.height / 2,
    rotation: n.rotation,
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
    onDblclick: (event: any) => onNodeDoubleClick(n, event),
  }
}

function fillOf(n: BoardNode): string {
  if (n.type === 'sticky') return stickyColorOf(n.style)
  return n.style.fill ?? '#ffffff'
}

function strokeOf(n: BoardNode): string {
  return n.style.stroke ?? '#1a73e8'
}

function strokeWidthOf(n: BoardNode): number {
  const value = Number(n.style.strokeWidth)
  return Number.isFinite(value) ? value : 2
}

function opacityOf(n: BoardNode): number {
  const value = Number(n.style.opacity)
  return Number.isFinite(value) ? value : 1
}

function rectConfig(n: BoardNode) {
  return {
    x: 0,
    y: 0,
    width: n.width,
    height: n.height,
    cornerRadius: n.subtype === 'roundRect' ? 12 : n.type === 'sticky' ? 3 : 0,
    fill: fillOf(n),
    stroke: strokeOf(n),
    strokeWidth: strokeWidthOf(n),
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
    stroke: strokeOf(n),
    strokeWidth: strokeWidthOf(n),
    opacity: opacityOf(n),
  }
}

function lineConfig(n: BoardNode) {
  return {
    points: [0, 0, n.width, n.height],
    stroke: strokeOf(n),
    strokeWidth: strokeWidthOf(n),
    lineCap: 'round',
    lineJoin: 'round',
    hitStrokeWidth: 14,
    opacity: opacityOf(n),
  }
}

function connectorConfig(n: BoardNode) {
  const ends = connectorEnds(n)
  const box = rectFromPoints(ends.from, ends.to)
  const from = { x: ends.from.x - box.x, y: ends.from.y - box.y }
  const to = { x: ends.to.x - box.x, y: ends.to.y - box.y }
  return {
    points: [from.x, from.y, to.x, to.y],
    stroke: strokeOf(n),
    strokeWidth: strokeWidthOf(n),
    lineCap: 'round',
    lineJoin: 'round',
    // A thin line is hard to click; the hit area is wider than the line (PRD F-11).
    hitStrokeWidth: 16,
    opacity: opacityOf(n),
  }
}

/** The group of the end dots: the same top-left the line group is placed at. */
function connectorEndsGroupConfig(n: BoardNode) {
  const ends = connectorEnds(n)
  const box = rectFromPoints(ends.from, ends.to)
  return { x: box.x, y: box.y, listening: false }
}

/** The dots that show the two ends of a connection line. */
function connectorEndConfig(n: BoardNode, end: 'from' | 'to') {
  const ends = connectorEnds(n)
  const box = rectFromPoints(ends.from, ends.to)
  const point = end === 'from' ? ends.from : ends.to
  return {
    x: point.x - box.x,
    y: point.y - box.y,
    radius: 3.5 / props.scale,
    fill: '#ffffff',
    stroke: strokeOf(n),
    strokeWidth: Math.max(1, strokeWidthOf(n) / props.scale),
    name: `connector-end-${end}`,
  }
}

function diamondConfig(n: BoardNode) {
  const w = n.width
  const h = n.height
  return {
    points: [w / 2, 0, w, h / 2, w / 2, h, 0, h / 2],
    closed: true,
    fill: fillOf(n),
    stroke: strokeOf(n),
    strokeWidth: strokeWidthOf(n),
    opacity: opacityOf(n),
  }
}

function textConfig(n: BoardNode) {
  const isShape = n.type === 'shape'
  const padding = nodeTextPadding(n)
  const fontSize = nodeFontSize(n)
  const config: Record<string, unknown> = {
    x: padding,
    y: padding,
    width: Math.max(10, n.width - padding * 2),
    text: n.text,
    fontSize,
    fontFamily: BOARD_FONT_FAMILY,
    fontStyle: n.style.bold ? 'bold' : 'normal',
    // Konva's `lineHeight` is a factor of the font size and not a pixel value: passing
    // pixels here would make every line taller than the box and cut the text off.
    lineHeight: TEXT_LINE_HEIGHT,
    fill: nodeTextColor(n),
    align: nodeTextAlign(n),
    verticalAlign: isShape ? 'middle' : 'top',
    wrap: 'word',
    listening: false,
  }
  // The box of a shape or a note is fixed, so its text is cut off at the edge of the box.
  // A text box grows with its content instead, so Konva is left to measure its height.
  if (isShape) config.height = Math.max(10, n.height - padding * 2)
  if (n.type === 'sticky') config.height = Math.max(10, n.height - padding * 2)
  return config
}

function onNodeDoubleClick(node: BoardNode, event: any) {
  event.cancelBubble = true
  if (!props.editable) return
  // A group has no text of its own; a member can only be edited on its own.
  // A group has no text of its own; its member is edited after ungrouping.
  if (node.type === 'group' || node.type === 'connector') return
  emit('edit-text', node.localId)
}

function onDocumentKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Shift') return
  interaction.setShift(true)
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  // The style panel's controls are a toolbar: the board's keys stay the board's there.
  if (target.closest('.board-style-panel')) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

function onKeyDown(event: KeyboardEvent) {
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
  if (event.key === 'Shift') interaction.setShift(false)
  if (!props.editable) return
  if (event.code === 'Space') interaction.setSpace(false)
}

function onBlur() {
  interaction.resetKeys()
}

let resizeObserver: ResizeObserver | undefined

onMounted(() => {
  // The boxes are measured after the canvases of the document stop scrolling behind the
  // overlay; measuring right away was fine before, so this keeps that behaviour.
  resizeObserver = new ResizeObserver(() => {
    width.value = root.value?.clientWidth ?? 0
    height.value = root.value?.clientHeight ?? 0
  })
  ;(window as any).__hb = (n: string) => {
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
  }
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
  window.addEventListener('mousemove', onStageMouseMoveNative)
  root.value?.addEventListener('wheel', onWheel, { passive: false })
  if (import.meta.env.DEV) {
    // The browser check maps board coordinates to the real canvas with these numbers.
    // A group lists its members with the row a child's `parentId` uses for it (PRD AC-16:
    // a click inside a group picks the group, and the members are what it stands for).
    ;(window as any).__boardStage = () => ({ stage: stageNode(), root: root.value, width: width.value, height: height.value, selection: [...liveSelection.value], id: stageRefName, delaysSteps: () => true, groupMembers: groupMembersOf })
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
  window.removeEventListener('mousemove', onStageMouseMoveNative)
  root.value?.removeEventListener('wheel', onWheel)
})
</script>

<template>
  <div ref="root" class="board-stage" :style="{ cursor: cursorStyle, ...gridStyle }">
    <!--
      The move is a native DOM listener: Konva delivers `mousemove` only to the Konva node
      under the pointer (it computes the target itself), so a listener on the Stage or the
      Layer never ran and a drag was frozen after its first move. The press still comes
      from Konva (it knows which object was hit); the release is the window `pointerup`
      that `endInteraction` listens to.
    -->
    <!-- The engine arrives asynchronously, so the stage and its layers only render once
         every component exists; an unloaded one would be a null vnode. -->
    <div class="board-stage__fill" tabindex="-1" @mousedown="onEmptyPress">
    <VStage v-if="VStage && VLayer && VGroup && VRect && VEllipse && VLine && VText && VCircle"
            :ref="rememberStage" :config="stageConfig" :style="stageStyle">
      <!-- `@mousedown` on the Stage is only the first one Vue sees on its root (the content
           div); a press on a shape is caught by the Layer below, a press on empty canvas by
           the Stage config handler. Both events are cancelled from bubbling, so a press
           never starts two interactions. -->
      <VLayer :ref="rememberLayers" :config="{ listening: true, name: 'objects' }">
        <VGroup v-for="node in nodes" :key="`node-${node.localId}-${node.x}-${node.y}-${node.width}-${node.height}-${node.rotation}-${node.zIndex}`" :config="groupConfig(node)">
          <template v-if="node.type === 'connector'">
            <VLine :config="connectorConfig(node)" :name="`connector-${node.localId}`" />
          </template>
          <template v-else>
            <VRect v-if="node.subtype === 'rect' || node.subtype === 'roundRect' || node.type === 'sticky'"
                   :config="rectConfig(node)" />
            <VEllipse v-else-if="node.subtype === 'ellipse'" :config="ellipseConfig(node)" />
            <VLine v-else-if="node.subtype === 'line'" :config="lineConfig(node)" />
            <VLine v-else-if="node.subtype === 'diamond'" :config="diamondConfig(node)" />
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
              <VCircle :config="connectorEndConfig(node, 'from')" />
              <VCircle :config="connectorEndConfig(node, 'to')" />
            </VGroup>
          </template>
        </template>
      </VLayer>
      <VLayer :key="`selection-layer-${revision}-${selected.join(',')}-${nodes.map((n) => `${n.localId}:${n.x},${n.y},${n.width},${n.height},${n.rotation}`).join(';')}`" :config="{ listening: true }">
        <VGroup :key="`selection-${revision}-${selected.join(',')}`" :config="{ listening: true }">
          <VRect v-for="node in selectedNodes" :key="`outline-${node.localId}`"
                 :config="outlineConfig(node)" :name="`outline-${node.localId}`" />
          <VRect :config="selectionFrameConfig" name="selection-outline" />
          <VRect v-for="point in resizeHandles" :key="`${point.handle}-${revision}-${selected.join(',')}`" :config="handleConfigAt(point)" />
          <VLine :config="rotateStemConfig" />
          <VEllipse :config="rotateHandleConfig" />
        </VGroup>
      </VLayer>
      <VLayer :config="{ listening: false }">
        <VRect v-if="marquee" :config="marqueeConfig" />
        <VLine v-if="pendingLine" :config="pendingLineConfig" />
      </VLayer>
    </VStage>
    </div>
    <BoardTextOverlay v-if="editingNode" :node="editingNode" :scale="scale" :pan="pan"
                      @change="emit('text-change', { localId: editingNode!.localId, text: $event })"
                      @close="emit('close-text')"
                      @composing="emit('composing', $event)"
                      @resize="emit('resize-text', { localId: editingNode!.localId, height: $event })" />
  </div>
</template>
