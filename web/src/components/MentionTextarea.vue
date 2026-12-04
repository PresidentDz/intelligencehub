<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DirectoryUser } from '../types'
import { mentionParts } from '../utils'

const props = withDefaults(defineProps<{
  modelValue: string
  mentions?: DirectoryUser[]
  currentUserId?: number | null
  rows?: number
  maxlength?: number
  placeholder?: string
  ariaLabel?: string
}>(), {
  mentions: () => [],
  currentUserId: null,
  rows: 3,
  maxlength: 3000,
  placeholder: '',
  ariaLabel: '评论',
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
  input: []
  click: []
  focus: []
  keydown: [event: KeyboardEvent]
}>()

const textarea = ref<HTMLTextAreaElement>()
const backdrop = ref<HTMLElement>()
const composing = ref(false)
const parts = computed(() => mentionParts(props.modelValue, props.mentions))

function emitValue(event: Event) {
  const value = (event.target as HTMLTextAreaElement).value
  emit('update:modelValue', value)
  emit('input')
}

function onInput(event: Event) {
  if (!composing.value) emitValue(event)
}

function onCompositionEnd(event: Event) {
  composing.value = false
  emitValue(event)
  syncScroll()
}

function syncScroll() {
  if (!textarea.value || !backdrop.value) return
  backdrop.value.scrollTop = textarea.value.scrollTop
  backdrop.value.scrollLeft = textarea.value.scrollLeft
}

function focus() {
  textarea.value?.focus()
}

function setSelectionRange(start: number, end: number) {
  textarea.value?.setSelectionRange(start, end)
}

function getElement() {
  return textarea.value
}

defineExpose({ focus, setSelectionRange, getElement })
</script>

<template>
  <div class="mention-textarea" :class="{ 'has-text': modelValue.length > 0, 'is-composing': composing }">
    <textarea ref="textarea" class="mention-textarea-input" :value="modelValue" :rows="rows" :maxlength="maxlength"
              :placeholder="placeholder" :aria-label="ariaLabel" spellcheck="false" autocomplete="off"
              @input="onInput" @compositionstart="composing = true" @compositionend="onCompositionEnd"
              @scroll="syncScroll" @click="emit('click')" @focus="emit('focus')" @keydown="emit('keydown', $event)" />
    <div ref="backdrop" class="mention-textarea-backdrop" aria-hidden="true"><template v-for="(part, index) in parts" :key="index"><span v-if="part.userId != null" class="mention-token" :class="{ 'mention-token-self': part.userId === currentUserId }">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></div>
  </div>
</template>
