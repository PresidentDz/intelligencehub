<script setup lang="ts">
/**
 * The DOM editor of a connection line's label (PRD F-37).
 *
 * It sits on the middle of the line (the same point the label is drawn at), so typing a
 * Chinese label uses a real textarea and the IME candidate window anchors to its caret.
 * Escape and Enter close the editor; Shift+Enter adds a new line; an empty label is removed
 * by the editor when the overlay closes.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  connectorLabelLayout,
  connectorLabelStyle,
  connectorLabelText,
  connectorMidpoint,
  type BoardNode,
  type ConnectorObstacle,
  type Point,
} from './boardModel'

const props = defineProps<{
  node: BoardNode
  obstacles?: readonly ConnectorObstacle[]
  scale: number
  pan: Point
}>()

const emit = defineEmits<{
  (e: 'change', text: string): void
  (e: 'close'): void
  (e: 'composing', value: boolean): void
}>()

const textarea = ref<HTMLTextAreaElement>()
const draft = ref(connectorLabelText(props.node))
const composing = ref(false)
let closed = false

const style = computed(() => connectorLabelStyle(props.node))
const midpoint = computed(() => connectorMidpoint(props.node, props.obstacles))
const existing = computed(() => connectorLabelLayout(props.node, props.obstacles))
const boxStyle = computed(() => {
  const point = midpoint.value
  const layout = existing.value
  const width = Math.max(96, (layout ? layout.width : 0) * props.scale + 24)
  const height = Math.max(30, (layout ? layout.height : 0) * props.scale + 10)
  return {
    left: `${point.x * props.scale + props.pan.x}px`,
    top: `${point.y * props.scale + props.pan.y}px`,
    width: `${width}px`,
    minHeight: `${height}px`,
  }
})
const areaStyle = computed(() => {
  const fontSize = style.value.fontSize * props.scale
  return {
    fontSize: `${fontSize}px`,
    lineHeight: `${fontSize * 1.4}px`,
    fontWeight: style.value.bold ? '600' : '400',
    color: style.value.color,
    textAlign: style.value.align,
  }
})

function fitHeight() {
  const element = textarea.value
  if (!element) return
  element.style.height = 'auto'
  element.style.height = `${element.scrollHeight}px`
}

function focus() {
  const element = textarea.value
  if (!element) return
  element.focus()
  element.setSelectionRange(element.value.length, element.value.length)
  fitHeight()
}

function closeOnce() {
  if (closed) return
  closed = true
  emit('close')
}

function onInput(event: Event) {
  const element = event.target as HTMLTextAreaElement
  draft.value = element.value
  fitHeight()
  if (!composing.value) emit('change', element.value)
}

function onCompositionStart() {
  composing.value = true
  emit('composing', true)
}

function onCompositionEnd(event: CompositionEvent) {
  composing.value = false
  emit('composing', false)
  const element = event.target as HTMLTextAreaElement
  draft.value = element.value
  fitHeight()
  emit('change', element.value)
}

function onKeyDown(event: KeyboardEvent) {
  if (composing.value || event.isComposing || event.keyCode === 229) {
    event.stopPropagation()
    return
  }
  if (event.key === 'Escape') {
    event.stopPropagation()
    event.preventDefault()
    closeOnce()
    return
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.stopPropagation()
    event.preventDefault()
    closeOnce()
  }
}

watch(() => props.node.localId, () => {
  draft.value = connectorLabelText(props.node)
  void nextTick(focus)
})

onMounted(() => { void nextTick(focus) })
onBeforeUnmount(() => { textarea.value?.blur() })
</script>

<template>
  <div class="board-label-overlay" :style="boxStyle" data-connector-label-overlay>
    <textarea
      ref="textarea"
      class="board-label-area"
      :value="draft"
      :style="areaStyle"
      rows="1"
      wrap="soft"
      spellcheck="false"
      autocomplete="off"
      data-connector-label-input
      @input="onInput"
      @keydown="onKeyDown"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @blur="closeOnce"
      @pointerdown.stop
      @mousedown.stop
      @click.stop />
  </div>
</template>

<style scoped>
.board-label-overlay {
  position: absolute;
  z-index: 8;
  transform: translate(-50%, -50%);
  padding: 2px 4px;
  border: 1px solid #1456f0;
  border-radius: 4px;
  background: #fff;
  box-shadow: 0 2px 8px rgba(31, 35, 41, 0.16);
  box-sizing: border-box;
}
.board-label-area {
  display: block;
  width: 100%;
  min-height: 1.4em;
  padding: 0;
  border: 0;
  outline: none;
  resize: none;
  overflow: hidden;
  background: transparent;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Arial, sans-serif;
}
</style>
