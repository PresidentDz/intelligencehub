<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import {
  focusableElements,
  initialFocusIndex,
  isTopmostModal,
  registerModal,
  tabFocusIndex,
  tabTrapAction,
  unregisterModal,
} from '../modalFocus'

const props = defineProps<{
  title?: string
  wide?: boolean
  xwide?: boolean
  drawer?: boolean
  busy?: boolean
  returnFocusSelector?: string
}>()
const emit = defineEmits<{ close: [] }>()

const dialogRef = ref<HTMLElement | null>(null)
const instanceId = Symbol('modal')
let previousFocus: HTMLElement | null = null
let closing = false

function isTopmost(): boolean {
  return isTopmostModal(instanceId)
}

function focusInitial(): void {
  const dialog = dialogRef.value
  if (!dialog) return
  const active = document.activeElement
  if (active instanceof HTMLElement && dialog.contains(active) && active !== dialog) return
  const items = focusableElements(dialog)
  const autofocus = dialog.querySelector<HTMLElement>('[autofocus]')
  if (autofocus && items.includes(autofocus)) {
    autofocus.focus()
    return
  }
  const index = initialFocusIndex(items.length)
  if (index >= 0) items[index].focus()
  else dialog.focus()
}

function trapTab(e: KeyboardEvent): void {
  const dialog = dialogRef.value
  if (!dialog) return
  const items = focusableElements(dialog)
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const currentIndex = active ? items.indexOf(active) : -1
  const action = tabTrapAction(items.length, currentIndex, e.shiftKey)
  if (action === 'native') return
  e.preventDefault()
  if (action === 'container') {
    dialog.focus()
    return
  }
  const next = tabFocusIndex(items.length, currentIndex, e.shiftKey)
  if (next >= 0) items[next]?.focus()
  else dialog.focus()
}

function onKey(e: KeyboardEvent) {
  if (closing || !isTopmost() || e.defaultPrevented) return
  if (e.key === 'Escape') {
    if (props.busy) return
    e.preventDefault()
    e.stopPropagation()
    emit('close')
    return
  }
  if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
    trapTab(e)
  }
}

function onFocusIn(e: FocusEvent): void {
  if (closing || !isTopmost()) return
  const dialog = dialogRef.value
  if (!dialog || !dialog.isConnected) return
  if (e.target instanceof Node && dialog.contains(e.target)) return
  focusInitial()
}

onMounted(() => {
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
  registerModal(instanceId)
  window.addEventListener('keydown', onKey, true)
  document.addEventListener('focusin', onFocusIn)
  void nextTick(focusInitial)
})

onBeforeUnmount(() => {
  closing = true
  window.removeEventListener('keydown', onKey, true)
  document.removeEventListener('focusin', onFocusIn)
  unregisterModal(instanceId)
  if (previousFocus && previousFocus !== document.body && previousFocus.isConnected) {
    previousFocus.focus()
    return
  }
  if (!props.returnFocusSelector) return
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(props.returnFocusSelector))
  const visible = candidates.find((el) => el.getClientRects().length > 0)
  visible?.focus()
})
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" :class="{ drawer }" @mousedown.self="busy || emit('close')">
      <div ref="dialogRef" class="modal" :class="{ wide, xwide, drawer }" role="dialog" aria-modal="true"
           :aria-label="title" tabindex="-1">
        <header v-if="title || $slots['head-extra']" class="modal-head">
          <h3 v-if="title">{{ title }}</h3>
          <div v-if="$slots['head-extra']" class="modal-head-extra"><slot name="head-extra" /></div>
          <button class="icon-btn" aria-label="关闭" @click="emit('close')"><AppIcon name="close" :size="17" /></button>
        </header>
        <slot />
      </div>
    </div>
  </Teleport>
</template>
