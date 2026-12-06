<script setup lang="ts">
/**
 * The full screen board editor (PRD F-2, F-3).
 *
 * The editor is an overlay above the document: while it is open the document itself is not
 * editable, so the two never fight over the keyboard or the cursor (PRD §6.8).
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useBoardStore } from '../stores/board'
import BoardStage from './BoardStage.vue'
import BoardToolbar from './BoardToolbar.vue'
import { createShapeNode, createTextNode, type BoardShapeKind, type BoardTool, type Point } from './boardModel'

const props = withDefaults(defineProps<{ boardId: number; editable?: boolean }>(), { editable: true })

const emit = defineEmits<{ (e: 'exit'): void }>()

const store = useBoardStore()

const tool = ref<BoardTool>('select')
const scale = ref(1)
const pan = ref<Point>({ x: 0, y: 0 })
const gridVisible = ref(true)
const zoomMenuOpen = ref(false)
const composing = ref(false)
const editingTextId = ref<string | null>(null)

const doc = computed(() => store.docs.get(props.boardId))
const nodes = computed(() => store.nodesOf(props.boardId))
const selection = computed(() => store.selection)
const title = computed(() => doc.value?.title || '画板')
const percent = computed(() => `${Math.round(scale.value * 100)}%`)
const status = computed(() => {
  if (store.saveError) return store.saveError
  if (doc.value?.sending) return '保存中…'
  return '已保存'
})

const TOOL_SHORTCUTS: Record<string, BoardTool> = {
  v: 'select',
  s: 'rect',
  r: 'roundRect',
  o: 'ellipse',
  d: 'diamond',
  t: 'text',
}

function nextZIndex(): number {
  const current = doc.value
  if (!current) return 0
  let max = -1
  for (const node of current.nodes.values()) if (node.zIndex > max) max = node.zIndex
  return max + 1
}

function onCreate(payload: { kind: BoardTool; x: number; y: number }) {
  if (!props.editable) return
  const zIndex = nextZIndex()
  if (payload.kind === 'text') {
    const node = createTextNode(payload.x, payload.y, zIndex)
    store.addNode(props.boardId, node)
    store.selection = [node.localId]
    editingTextId.value = node.localId
  } else {
    const node = createShapeNode(payload.kind as BoardShapeKind, 0, 0, zIndex)
    node.x = Math.round(payload.x - node.width / 2)
    node.y = Math.round(payload.y - node.height / 2)
    store.addNode(props.boardId, node)
    store.selection = [node.localId]
  }
  tool.value = 'select'
}

function onTransform(payload: {
  localId: string
  patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number }>
}) {
  if (!props.editable) return
  store.patchNode(props.boardId, payload.localId, payload.patch)
}

function onTextChange(payload: { localId: string; text: string }) {
  if (!props.editable) return
  store.setNodeText(props.boardId, payload.localId, payload.text)
}

function onResizeText(payload: { localId: string; height: number }) {
  if (!props.editable) return
  const node = store.nodeById(props.boardId, payload.localId)
  if (!node || Math.abs(node.height - payload.height) < 0.5) return
  store.patchNode(props.boardId, payload.localId, { height: payload.height })
}

function onEditText(localId: string) {
  if (!props.editable) return
  editingTextId.value = localId
  store.editingTextId = localId
}

function onCloseText() {
  editingTextId.value = null
  store.editingTextId = null
}

function removeSelection() {
  if (!props.editable || !store.selection.length) return
  store.removeNodes(props.boardId, [...store.selection])
  store.selection = []
}

function setTool(next: BoardTool) {
  if (!props.editable) return
  tool.value = next
  if (next !== 'select') onCloseText()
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

function onKeyDown(event: KeyboardEvent) {
  // While the input method composes, the key belongs to the IME and not to the board
  // (PRD F-13, acceptance AC-19).
  if (composing.value || event.isComposing || event.keyCode === 229) return
  if (isTypingTarget(event.target)) return
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    removeSelection()
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const shortcut = TOOL_SHORTCUTS[event.key.toLowerCase()]
  if (shortcut) {
    event.preventDefault()
    setTool(shortcut)
  }
}

function close() {
  emit('exit')
}

onMounted(() => {
  store.openBoard(props.boardId)
  void store.loadBoard(props.boardId)
  window.addEventListener('keydown', onKeyDown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  void store.flushNow(props.boardId)
  store.closeBoard(props.boardId)
})
</script>

<template>
  <div class="board-editor" role="dialog" aria-modal="true" :aria-label="title">
    <header class="board-editor-head">
      <span class="board-editor-title">{{ title }}</span>
      <span class="board-editor-status" :class="{ 'is-error': !!store.saveError }">{{ status }}</span>
      <button type="button" class="board-editor-close" title="退出画板（Esc）" aria-label="退出画板" @click="close">×</button>
    </header>
    <div class="board-editor-body">
      <BoardToolbar :tool="tool" @change="setTool" />
      <div class="board-editor-canvas">
        <BoardStage :nodes="nodes" :selected="selection" :editable="editable" :tool="tool"
                    :editing-text-id="editingTextId" :scale="scale" :pan="pan" :grid-visible="gridVisible"
                    @update:selected="store.selection = $event"
                    @create="onCreate"
                    @transform="onTransform"
                    @edit-text="onEditText"
                    @close-text="onCloseText"
                    @text-change="onTextChange"
                    @resize-text="onResizeText"
                    @view-change="onViewChange"
                    @composing="composing = $event" />
      </div>
    </div>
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
</template>
