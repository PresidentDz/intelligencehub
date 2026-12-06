<script setup lang="ts">
/**
 * The canvas of a board.
 *
 * The engine is loaded on demand, so the Konva code lands in its own chunk and never in the
 * main one (PRD §6.7). The component draws the canvas objects, the selection frame with its
 * eight resize handles and the rotation handle, and it reports every interaction to the
 * board editor, which owns the state and the operation log.
 */
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { loadEngine } from './boardEngine'
import BoardTextOverlay from './BoardTextOverlay.vue'
import {
  BOARD_FONT_FAMILY,
  TEXT_LINE_HEIGHT,
  TEXT_PADDING,
  handlePoints,
  nodeCenter,
  nodeFontSize,
  nodeTextAlign,
  nodeTextColor,
  normalizeAngle,
  resizeBox,
  worldToLocal,
  type BoardBox,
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
}>(), {
  selected: () => [],
  editable: true,
  tool: 'select',
  editingTextId: null,
  gridVisible: true,
  gridSize: 24,
})

const emit = defineEmits<{
  (e: 'update:selected', value: string[]): void
  (e: 'create', payload: { kind: BoardTool; x: number; y: number }): void
  (e: 'transform', payload: {
    localId: string
    patch: Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation'>>
  }): void
  (e: 'edit-text', localId: string): void
  (e: 'close-text'): void
  (e: 'text-change', payload: { localId: string; text: string }): void
  (e: 'resize-text', payload: { localId: string; height: number }): void
  (e: 'view-change', payload: { scale: number; pan: Point }): void
  (e: 'composing', value: boolean): void
}>()

const VStage = defineAsyncComponent(() => loadEngine().then((engine) => engine.Stage))
const VLayer = defineAsyncComponent(() => loadEngine().then((engine) => engine.Layer))
const VGroup = defineAsyncComponent(() => loadEngine().then((engine) => engine.Group))
const VRect = defineAsyncComponent(() => loadEngine().then((engine) => engine.Rect))
const VEllipse = defineAsyncComponent(() => loadEngine().then((engine) => engine.Ellipse))
const VLine = defineAsyncComponent(() => loadEngine().then((engine) => engine.Line))
const VText = defineAsyncComponent(() => loadEngine().then((engine) => engine.Text))

const MIN_SCALE = 0.1
const MAX_SCALE = 4
const ROTATE_HANDLE_OFFSET = 26
const HANDLE_SIZE = 9

const root = ref<HTMLElement>()
const stageRef = ref<{ getStage?: () => any }>()
const width = ref(0)
const height = ref(0)

const spaceDown = ref(false)
const shiftDown = ref(false)

type Interaction =
  | { kind: 'none' }
  | { kind: 'pan'; startScreen: Point; startPan: Point }
  | { kind: 'move'; startWorld: Point; origins: { localId: string; x: number; y: number }[] }
  | { kind: 'resize'; localId: string; handle: ResizeHandle; origin: BoardBox }
  | { kind: 'rotate'; localId: string; center: Point; startAngle: number; startRotation: number }

const interaction = ref<Interaction>({ kind: 'none' })

const stageConfig = computed(() => ({
  width: width.value,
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

const cursorStyle = computed(() => {
  if (spaceDown.value) return 'grab'
  if (props.tool !== 'select') return 'crosshair'
  return 'default'
})

const editingNode = computed(() => {
  if (!props.editingTextId) return null
  return props.nodes.find((node) => node.localId === props.editingTextId) ?? null
})

function findNode(localId: string): BoardNode | undefined {
  return props.nodes.find((node) => node.localId === localId)
}

function stageNode(): any {
  return stageRef.value?.getStage?.() ?? null
}

function pointerScreen(): Point | null {
  return stageNode()?.getPointerPosition?.() ?? null
}

function screenToWorld(point: Point): Point {
  return {
    x: (point.x - props.pan.x) / props.scale,
    y: (point.y - props.pan.y) / props.scale,
  }
}

function groupConfig(node: BoardNode) {
  // The object rotates around its centre, so the group sits on the centre and is offset by
  // half of its size; the children are drawn with the top-left corner at (0, 0).
  return {
    x: node.x + node.width / 2,
    y: node.y + node.height / 2,
    offsetX: node.width / 2,
    offsetY: node.height / 2,
    rotation: node.rotation,
    // The handlers are part of the config and not template listeners: vue-konva turns
    // every `on…` entry of the config into a Konva listener, while a template listener
    // would end up as a plain attribute on a component without a single root element.
    onMousedown: (event: any) => onNodeMouseDown(node, event),
    onDblclick: (event: any) => onNodeDoubleClick(node, event),
  }
}

function fillOf(node: BoardNode): string {
  return node.style.fill ?? '#ffffff'
}

function strokeOf(node: BoardNode): string {
  return node.style.stroke ?? '#1a73e8'
}

function strokeWidthOf(node: BoardNode): number {
  const width = Number(node.style.strokeWidth)
  return Number.isFinite(width) ? width : 2
}

function opacityOf(node: BoardNode): number {
  const value = Number(node.style.opacity)
  return Number.isFinite(value) ? value : 1
}

function rectConfig(node: BoardNode) {
  return {
    x: 0,
    y: 0,
    width: node.width,
    height: node.height,
    cornerRadius: node.subtype === 'roundRect' ? 12 : 0,
    fill: fillOf(node),
    stroke: strokeOf(node),
    strokeWidth: strokeWidthOf(node),
    opacity: opacityOf(node),
  }
}

function ellipseConfig(node: BoardNode) {
  return {
    x: node.width / 2,
    y: node.height / 2,
    radiusX: node.width / 2,
    radiusY: node.height / 2,
    fill: fillOf(node),
    stroke: strokeOf(node),
    strokeWidth: strokeWidthOf(node),
    opacity: opacityOf(node),
  }
}

function lineConfig(node: BoardNode) {
  return {
    points: [0, 0, node.width, node.height],
    stroke: strokeOf(node),
    strokeWidth: strokeWidthOf(node),
    lineCap: 'round',
    lineJoin: 'round',
    hitStrokeWidth: 14,
    opacity: opacityOf(node),
  }
}

function diamondConfig(node: BoardNode) {
  const w = node.width
  const h = node.height
  return {
    points: [w / 2, 0, w, h / 2, w / 2, h, 0, h / 2],
    closed: true,
    fill: fillOf(node),
    stroke: strokeOf(node),
    strokeWidth: strokeWidthOf(node),
    opacity: opacityOf(node),
  }
}

function textConfig(node: BoardNode) {
  const isShape = node.type === 'shape'
  const padding = isShape ? TEXT_PADDING : 0
  const fontSize = nodeFontSize(node)
  const config: Record<string, unknown> = {
    x: padding,
    y: padding,
    width: Math.max(10, node.width - padding * 2),
    text: node.text,
    fontSize,
    fontFamily: BOARD_FONT_FAMILY,
    fontStyle: node.style.bold ? 'bold' : 'normal',
    // Konva's `lineHeight` is a factor of the font size and not a pixel value: passing
    // pixels here would make every line taller than the box and cut the text off.
    lineHeight: TEXT_LINE_HEIGHT,
    fill: nodeTextColor(node),
    align: nodeTextAlign(node),
    verticalAlign: isShape ? 'middle' : 'top',
    wrap: 'word',
    listening: false,
  }
  // The box of a shape is fixed, so its text is cut off at the edge of the shape. A text
  // box grows with its content instead, so Konva is left to measure its height.
  if (isShape) config.height = Math.max(10, node.height - padding * 2)
  return config
}

function outlineConfig(node: BoardNode) {
  return {
    x: 0,
    y: 0,
    width: node.width,
    height: node.height,
    stroke: '#3370ff',
    strokeWidth: 1,
    dash: [4, 3],
    listening: false,
  }
}

function handleConfig(point: { handle: ResizeHandle; x: number; y: number }, localId: string) {
  return {
    x: point.x,
    y: point.y,
    width: HANDLE_SIZE,
    height: HANDLE_SIZE,
    offsetX: HANDLE_SIZE / 2,
    offsetY: HANDLE_SIZE / 2,
    fill: '#ffffff',
    stroke: '#3370ff',
    strokeWidth: 1.5,
    cornerRadius: 2,
    onMousedown: (event: any) => onHandleMouseDown(point.handle, localId, event),
  }
}

function rotateStemConfig(node: BoardNode) {
  return {
    points: [node.width / 2, 0, node.width / 2, -ROTATE_HANDLE_OFFSET],
    stroke: '#3370ff',
    strokeWidth: 1,
    listening: false,
  }
}

function rotateHandleConfig(node: BoardNode) {
  return {
    x: node.width / 2,
    y: -ROTATE_HANDLE_OFFSET,
    radiusX: 5.5,
    radiusY: 5.5,
    fill: '#ffffff',
    stroke: '#3370ff',
    strokeWidth: 1.5,
    onMousedown: (event: any) => onRotateMouseDown(node.localId, event),
  }
}

const selectedNodes = computed(() =>
  props.selected
    .map((localId) => findNode(localId))
    .filter((node): node is BoardNode => !!node),
)

function onNodeMouseDown(node: BoardNode, event: any) {
  event.cancelBubble = true
  if (!props.editable) return
  // The browser moves the focus away from the text overlay when the mouse down and the
  // mouse up happen on different elements, and the overlay appears between the two.
  // Cancelling the default of the mouse down keeps the focus where it is.
  event.evt?.preventDefault?.()
  const screen = pointerScreen()
  if (!screen) return
  if (props.tool !== 'select') {
    const world = screenToWorld(screen)
    emit('create', { kind: props.tool, x: world.x, y: world.y })
    return
  }
  if (spaceDown.value) {
    interaction.value = { kind: 'pan', startScreen: screen, startPan: { ...props.pan } }
    return
  }
  let selection = props.selected
  if (!selection.includes(node.localId)) {
    selection = [node.localId]
    emit('update:selected', selection)
  }
  const world = screenToWorld(screen)
  const origins = selection
    .map((localId) => findNode(localId))
    .filter((item): item is BoardNode => !!item)
    .map((item) => ({ localId: item.localId, x: item.x, y: item.y }))
  interaction.value = { kind: 'move', startWorld: world, origins }
}

function onNodeDoubleClick(node: BoardNode, event: any) {
  event.cancelBubble = true
  if (!props.editable) return
  emit('edit-text', node.localId)
}

function onStageMouseDown(event: any) {
  if (!props.editable) return
  // See `onNodeMouseDown`: the default of the mouse down would move the focus away
  // from the text overlay.
  event.evt?.preventDefault?.()
  const screen = pointerScreen()
  if (!screen) return
  if (spaceDown.value || event.evt?.button === 1) {
    interaction.value = { kind: 'pan', startScreen: screen, startPan: { ...props.pan } }
    return
  }
  if (props.tool !== 'select') {
    const world = screenToWorld(screen)
    emit('create', { kind: props.tool, x: world.x, y: world.y })
    return
  }
  emit('update:selected', [])
}

function onStageMouseMove() {
  const state = interaction.value
  if (state.kind === 'none') return
  const screen = pointerScreen()
  if (!screen) return
  if (state.kind === 'pan') {
    emit('view-change', {
      scale: props.scale,
      pan: {
        x: state.startPan.x + (screen.x - state.startScreen.x),
        y: state.startPan.y + (screen.y - state.startScreen.y),
      },
    })
    return
  }
  const world = screenToWorld(screen)
  if (state.kind === 'move') {
    const dx = world.x - state.startWorld.x
    const dy = world.y - state.startWorld.y
    for (const origin of state.origins) {
      emit('transform', { localId: origin.localId, patch: { x: origin.x + dx, y: origin.y + dy } })
    }
    return
  }
  if (state.kind === 'resize') {
    const node = findNode(state.localId)
    if (!node) return
    const local = worldToLocal(world, state.origin, node.rotation)
    const box = resizeBox(state.origin, state.handle, local, shiftDown.value)
    emit('transform', {
      localId: node.localId,
      patch: { x: box.x, y: box.y, width: box.width, height: box.height },
    })
    return
  }
  if (state.kind === 'rotate') {
    const node = findNode(state.localId)
    if (!node) return
    const angle = (Math.atan2(world.y - state.center.y, world.x - state.center.x) * 180) / Math.PI
    let rotation = normalizeAngle(state.startRotation + (angle - state.startAngle))
    if (shiftDown.value) rotation = Math.round(rotation / 15) * 15
    emit('transform', { localId: node.localId, patch: { rotation } })
  }
}

function endInteraction() {
  if (interaction.value.kind !== 'none') interaction.value = { kind: 'none' }
}

function onHandleMouseDown(handle: ResizeHandle, localId: string, event: any) {
  event.cancelBubble = true
  if (!props.editable) return
  const node = findNode(localId)
  if (!node) return
  interaction.value = {
    kind: 'resize',
    localId,
    handle,
    origin: { x: node.x, y: node.y, width: node.width, height: node.height },
  }
}

function onRotateMouseDown(localId: string, event: any) {
  event.cancelBubble = true
  if (!props.editable) return
  const node = findNode(localId)
  const screen = pointerScreen()
  if (!node || !screen) return
  const world = screenToWorld(screen)
  const center = nodeCenter(node)
  interaction.value = {
    kind: 'rotate',
    localId,
    center,
    startAngle: (Math.atan2(world.y - center.y, world.x - center.x) * 180) / Math.PI,
    startRotation: node.rotation,
  }
}

function onWheel(event: WheelEvent) {
  // A board that is only looked at (the preview in the document) must not swallow the
  // zoom of the page.
  if (!props.editable) return
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  const element = root.value
  if (!element) return
  const rect = element.getBoundingClientRect()
  const screen = { x: event.clientX - rect.left, y: event.clientY - rect.top }
  const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, props.scale * factor))
  if (scale === props.scale) return
  const world = screenToWorld(screen)
  emit('view-change', {
    scale,
    pan: { x: screen.x - world.x * scale, y: screen.y - world.y * scale },
  })
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable
}

function onKeyDown(event: KeyboardEvent) {
  // The preview in the document is not editable: the space bar has to stay a space bar.
  if (!props.editable) return
  if (event.key === 'Shift') shiftDown.value = true
  if (event.code !== 'Space') return
  if (isTypingTarget(event.target)) return
  if (!spaceDown.value) {
    spaceDown.value = true
    event.preventDefault()
  }
}

function onKeyUp(event: KeyboardEvent) {
  if (!props.editable) return
  if (event.key === 'Shift') shiftDown.value = false
  if (event.code === 'Space') spaceDown.value = false
}

function onBlur() {
  spaceDown.value = false
  shiftDown.value = false
}

let resizeObserver: ResizeObserver | undefined

onMounted(() => {
  resizeObserver = new ResizeObserver(() => {
    width.value = root.value?.clientWidth ?? 0
    height.value = root.value?.clientHeight ?? 0
  })
  if (root.value) resizeObserver.observe(root.value)
  width.value = root.value?.clientWidth ?? 0
  height.value = root.value?.clientHeight ?? 0
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  window.addEventListener('pointerup', endInteraction)
  root.value?.addEventListener('wheel', onWheel, { passive: false })
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
  window.removeEventListener('pointerup', endInteraction)
  root.value?.removeEventListener('wheel', onWheel)
})
</script>

<template>
  <div ref="root" class="board-stage" :style="{ cursor: cursorStyle, ...gridStyle }">
    <VStage ref="stageRef" :config="stageConfig" :style="stageStyle" @mousedown="onStageMouseDown" @mousemove="onStageMouseMove" @mouseup="endInteraction">
      <VLayer :config="{ listening: true }">
        <VGroup v-for="node in nodes" :key="node.localId" :config="groupConfig(node)"
                >
          <VRect v-if="node.subtype === 'rect' || node.subtype === 'roundRect'" :config="rectConfig(node)" />
          <VEllipse v-else-if="node.subtype === 'ellipse'" :config="ellipseConfig(node)" />
          <VLine v-else-if="node.subtype === 'line'" :config="lineConfig(node)" />
          <VLine v-else-if="node.subtype === 'diamond'" :config="diamondConfig(node)" />
          <VText v-if="node.text && node.localId !== editingTextId" :config="textConfig(node)" />
        </VGroup>
      </VLayer>
      <VLayer :config="{ listening: true }">
        <VGroup v-for="node in selectedNodes" :key="`sel-${node.localId}`" :config="groupConfig(node)">
          <VRect :config="outlineConfig(node)" />
          <VRect v-for="point in handlePoints(node)" :key="point.handle" :config="handleConfig(point, node.localId)" />
          <VLine :config="rotateStemConfig(node)" />
          <VEllipse :config="rotateHandleConfig(node)" />
        </VGroup>
      </VLayer>
    </VStage>
    <BoardTextOverlay v-if="editingNode" :node="editingNode" :scale="scale" :pan="pan"
                      @change="emit('text-change', { localId: editingNode!.localId, text: $event })"
                      @close="emit('close-text')"
                      @composing="emit('composing', $event)"
                      @resize="emit('resize-text', { localId: editingNode!.localId, height: $event })" />
  </div>
</template>
