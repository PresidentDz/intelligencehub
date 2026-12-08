<script setup lang="ts">
/**
 * The text editor of a canvas object.
 *
 * Konva cannot edit text inside the canvas, so the text is edited in a native `textarea`
 * that lies on top of the canvas (PRD F-13). A native input is what makes the Chinese input
 * method work: the candidate window of the IME anchors to the caret of the focused element,
 * so the textarea has to sit exactly on the object that is being edited.
 *
 * The overlay follows the canvas through the same four transformations the PRD §6.7 lists:
 * the zoom of the stage, the pan of the stage and the position of the object. The overlay
 * lives inside the canvas element, so the page scroll needs no extra correction.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  BOARD_FONT_FAMILY,
  MAX_TEXT_LENGTH,
  TEXT_LINE_HEIGHT,
  TEXT_LIMIT_MESSAGE,
  TEXT_PADDING,
  nodeFontSize,
  nodeTextAlign,
  nodeTextColor,
  type BoardNode,
  type Point,
} from './boardModel'

const props = defineProps<{
  node: BoardNode
  scale: number
  pan: Point
}>()

const emit = defineEmits<{
  (e: 'change', text: string): void
  (e: 'close'): void
  /** True while the input method composes; the board shortcuts stay disabled then. */
  (e: 'composing', value: boolean): void
  /** The height the text needs, in canvas pixels; a text box grows with its content. */
  (e: 'resize', height: number): void
}>()

const textarea = ref<HTMLTextAreaElement>()
const draft = ref(props.node.text)
const composing = ref(false)
const atLimit = ref(false)

const isShape = computed(() => props.node.type === 'shape')
// A note keeps a padding like a shape: its text is inset from the border.
const isInset = computed(() => props.node.type === 'shape' || props.node.type === 'sticky')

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

const areaStyle = computed(() => {
  const scale = props.scale
  const fontSize = nodeFontSize(props.node) * scale
  return {
    fontSize: `${fontSize}px`,
    lineHeight: `${fontSize * TEXT_LINE_HEIGHT}px`,
    fontFamily: BOARD_FONT_FAMILY,
    fontWeight: props.node.style.bold ? '600' : '400',
    color: nodeTextColor(props.node),
    textAlign: nodeTextAlign(props.node),
    // The padding has to be the same one the canvas uses, otherwise the overlay would
    // wrap the text earlier than the canvas draws it.
    padding: `${(isInset.value ? TEXT_PADDING : 0) * scale}px`,
  }
})

/** The textarea grows with its content, so the wrapper can centre it vertically. */
function fitHeight() {
  const element = textarea.value
  if (!element) return
  element.style.height = 'auto'
  element.style.height = `${element.scrollHeight}px`
  if (isShape.value) return
  // A text box has no fixed height: it grows with the text it holds. The canvas object
  // has to grow with it, so that the selection frame still surrounds the whole text. The
  // box only grows: it never shrinks while the text is being edited, so that the frame
  // does not jump around under the cursor.
  const lineHeight = nodeFontSize(props.node) * TEXT_LINE_HEIGHT
  const lines = Math.max(1, Math.round(element.scrollHeight / props.scale / lineHeight))
  emit('resize', Math.max(props.node.height, Math.round(lines * lineHeight)))
}

function focus() {
  const element = textarea.value
  if (!element) return
  element.focus()
  element.setSelectionRange(element.value.length, element.value.length)
  fitHeight()
}

function onInput(event: Event) {
  const element = event.target as HTMLTextAreaElement
  let value = element.value
  if (!composing.value && value.length > MAX_TEXT_LENGTH) {
    value = value.slice(0, MAX_TEXT_LENGTH)
    element.value = value
  }
  draft.value = value
  atLimit.value = value.length >= MAX_TEXT_LENGTH
  fitHeight()
  // While the input method composes, the value still holds the pinyin; the model must not
  // see it, so the change is only reported once the candidate has been chosen.
  if (!composing.value) emit('change', value)
}

function onCompositionStart() {
  composing.value = true
  emit('composing', true)
}

function onCompositionEnd(event: CompositionEvent) {
  composing.value = false
  emit('composing', false)
  const element = event.target as HTMLTextAreaElement
  let value = element.value
  if (value.length > MAX_TEXT_LENGTH) {
    value = value.slice(0, MAX_TEXT_LENGTH)
    element.value = value
  }
  draft.value = value
  atLimit.value = value.length >= MAX_TEXT_LENGTH
  fitHeight()
  emit('change', value)
}

function onKeyDown(event: KeyboardEvent) {
  // While the input method composes, the key belongs to the IME: the board must neither
  // close nor treat it as a command (PRD F-13, acceptance AC-19).
  if (composing.value || event.isComposing || event.keyCode === 229) {
    event.stopPropagation()
    return
  }
  if (event.key === 'Escape') {
    event.stopPropagation()
    event.preventDefault()
    emit('close')
    return
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    event.stopPropagation()
    event.preventDefault()
    emit('close')
  }
}

watch(() => props.node.localId, () => {
  draft.value = props.node.text
  atLimit.value = props.node.text.length >= MAX_TEXT_LENGTH
  void nextTick(focus)
})

onMounted(() => {
  void nextTick(focus)
})

onBeforeUnmount(() => {
  textarea.value?.blur()
})

defineExpose({ focus })
</script>

<template>
  <div class="board-text-overlay" :class="{ 'is-shape': isShape }" :style="boxStyle">
    <textarea
      ref="textarea"
      class="board-text-area"
      :value="draft"
      :style="areaStyle"
      wrap="soft"
      spellcheck="false"
      autocomplete="off"
      @input="onInput"
      @keydown="onKeyDown"
      @compositionstart="onCompositionStart"
      @compositionend="onCompositionEnd"
      @pointerdown.stop
      @mousedown.stop
      @click.stop />
    <div v-if="atLimit" class="board-text-limit">{{ TEXT_LIMIT_MESSAGE }}</div>
  </div>
</template>
