<script setup lang="ts">
/**
 * The text editor of a table cell (PRD F-53).
 *
 * Like the text box overlay, the cell is edited in a native `textarea` sitting exactly on
 * the cell (transformed by the table's zoom, pan and rotation), so the Chinese input method
 * anchors its candidate window to the caret. Escape only leaves the edit layer; Enter
 * commits (Shift+Enter adds a line). The 1,500 character limit is enforced while typing.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  BOARD_FONT_FAMILY,
  type BoardNode,
  type Point,
} from './boardModel'
import {
  TABLE_CELL_PADDING,
  TABLE_LINE_HEIGHT,
  TABLE_MAX_CELL_LENGTH,
  TABLE_LIMIT_MESSAGE,
  tableCellBox,
  tableLayout,
  tableResolvedCellStyle,
  tableVisibleKey,
} from './boardTable'

const props = defineProps<{
  node: BoardNode
  r: number
  c: number
  scale: number
  pan: Point
}>()

const emit = defineEmits<{
  (e: 'change', text: string): void
  (e: 'close'): void
  (e: 'composing', value: boolean): void
  (e: 'limit'): void
}>()

const textarea = ref<HTMLTextAreaElement>()
const layout = computed(() => tableLayout(props.node))
const cellKey = computed(() => tableVisibleKey(layout.value.data, props.r, props.c))
const initialText = (): string => layout.value.data.cells[cellKey.value] ?? ''
const draft = ref(initialText())
const composing = ref(false)
const atLimit = ref(draft.value.length >= TABLE_MAX_CELL_LENGTH)
let closing = false
let lastPointerTarget: Element | null = null
let lastPointerAt = 0
let editPointerAt = 0
let editStartedAt = 0

function onDocumentPointerDown(event: PointerEvent) {
  lastPointerTarget = event.target instanceof Element ? event.target : null
  lastPointerAt = Date.now()
}

const boxStyle = computed(() => {
  const node = props.node
  const scale = props.scale
  return {
    left: `${node.x * scale + props.pan.x}px`,
    top: `${node.y * scale + props.pan.y}px`,
    width: `${node.width * scale}px`,
    height: `${node.height * scale}px`,
    transform: `rotate(${node.rotation}deg)`,
  }
})

const cellStyle = computed(() => {
  const node = props.node
  const scale = props.scale
  const current = layout.value
  const resolved = tableResolvedCellStyle(node, current, props.r, props.c)
  const box = tableCellBox(current, props.r, props.c)
  const fontSize = resolved.fontSize * current.textScale * scale
  const pad = TABLE_CELL_PADDING * current.textScale * scale
  const decoration: string[] = []
  if (resolved.underline) decoration.push('underline')
  if (resolved.strikethrough) decoration.push('line-through')
  return {
    left: `${box.x * scale}px`,
    top: `${box.y * scale}px`,
    width: `${Math.max(1, box.width * scale)}px`,
    height: `${Math.max(1, box.height * scale)}px`,
    padding: `${pad}px`,
    fontSize: `${fontSize}px`,
    lineHeight: `${fontSize * TABLE_LINE_HEIGHT}px`,
    fontFamily: BOARD_FONT_FAMILY,
    fontWeight: resolved.bold ? '600' : '400',
    fontStyle: resolved.italic ? 'italic' : 'normal',
    textDecoration: decoration.length ? decoration.join(' ') : 'none',
    color: resolved.color,
    textAlign: resolved.textAlign,
  }
})

const limitStyle = computed(() => {
  const current = layout.value
  const scale = props.scale
  const box = tableCellBox(current, props.r, props.c)
  return {
    left: `${box.x * scale}px`,
    top: `${(box.y + box.height) * scale + 4}px`,
  }
})

function focus() {
  const element = textarea.value
  if (!element) return
  element.focus()
  element.setSelectionRange(element.value.length, element.value.length)
}

function acceptValue(element: HTMLTextAreaElement, report: boolean) {
  let value = element.value
  if (value.length > TABLE_MAX_CELL_LENGTH) {
    value = value.slice(0, TABLE_MAX_CELL_LENGTH)
    element.value = value
    if (report) emit('limit')
  }
  draft.value = value
  atLimit.value = value.length >= TABLE_MAX_CELL_LENGTH
  if (report && !composing.value) emit('change', value)
}

function onInput(event: Event) {
  acceptValue(event.target as HTMLTextAreaElement, !composing.value)
}

function onCompositionStart() {
  composing.value = true
  emit('composing', true)
}

function onCompositionEnd(event: CompositionEvent) {
  composing.value = false
  emit('composing', false)
  acceptValue(event.target as HTMLTextAreaElement, true)
}

function onBlur(event: FocusEvent) {
  const next = event.relatedTarget as HTMLElement | null
  const toolbarSelector = '[data-board-floating-toolbar], [data-board-context-menu]'
  if (next?.closest?.(toolbarSelector)) return
  if (Date.now() - lastPointerAt < 500 && lastPointerTarget?.closest?.(toolbarSelector)) return
  if (lastPointerAt === editPointerAt && Date.now() - editStartedAt < 1000) {
    setTimeout(() => { if (!closing) textarea.value?.focus() }, 0)
    return
  }
  if (closing) return
  closing = true
  emit('close')
}

function onKeyDown(event: KeyboardEvent) {
  if (composing.value || event.isComposing || event.keyCode === 229) {
    event.stopPropagation()
    return
  }
  if (event.key === 'Escape') {
    event.stopPropagation()
    event.preventDefault()
    closing = true
    emit('close')
    return
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.stopPropagation()
    event.preventDefault()
    closing = true
    emit('close')
  }
}

function refocusSoon() {
  editPointerAt = lastPointerAt
  editStartedAt = Date.now()
  void nextTick(() => {
    focus()
    setTimeout(() => { if (!closing) focus() }, 0)
  })
}

watch(() => [props.node.localId, props.r, props.c] as const, () => {
  closing = false
  draft.value = initialText()
  atLimit.value = draft.value.length >= TABLE_MAX_CELL_LENGTH
  refocusSoon()
})

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  refocusSoon()
})

onBeforeUnmount(() => {
  closing = true
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  textarea.value?.blur()
})

defineExpose({ focus })
</script>

<template>
  <div class="board-table-overlay" :style="boxStyle" data-table-overlay>
    <textarea
      ref="textarea"
      class="board-table-cell-area"
      :value="draft"
      :style="cellStyle"
      wrap="soft"
      spellcheck="false"
      autocomplete="off"
      aria-label="单元格文本"
      data-table-cell-input
      @input="onInput"
      @keydown="onKeyDown"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @blur="onBlur"
      @pointerdown.stop
      @mousedown.stop
      @click.stop />
    <div v-if="atLimit" class="board-table-limit" :style="limitStyle" data-table-limit>{{ TABLE_LIMIT_MESSAGE }}</div>
  </div>
</template>

<style scoped>
.board-table-overlay {
  position: absolute;
  transform-origin: center center;
  z-index: 4;
  pointer-events: none;
}
.board-table-cell-area {
  position: absolute;
  margin: 0;
  border: 0;
  outline: none;
  background: transparent;
  resize: none;
  overflow: hidden;
  white-space: pre-wrap;
  word-break: break-word;
  box-sizing: border-box;
  pointer-events: auto;
  caret-color: #3370ff;
}
.board-table-cell-area:focus { box-shadow: inset 0 0 0 1.5px #3370ff; }
.board-table-limit {
  position: absolute;
  transform: translateX(-50%);
  padding: 3px 8px;
  border-radius: 4px;
  background: rgba(245, 74, 69, 0.92);
  color: #fff;
  font-size: 12px;
  white-space: nowrap;
  pointer-events: none;
}
</style>
