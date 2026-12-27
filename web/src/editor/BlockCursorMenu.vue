<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import BlockCursorIcon from './BlockCursorIcon.vue'
import {
  NORMAL_BLOCK_TARGETS,
} from './blockCursorHint'
import {
  cellBlockTypeLabel,
  type CellBlockConversionState,
  type CellBlockType,
} from './tableTextBlocks'

const props = withDefaults(defineProps<{
  conversion: CellBlockConversionState
  top: number
  left: number
  autofocus?: boolean
  /** Conversion targets; defaults to the 8 top-level block types. */
  targets?: readonly { type: CellBlockType; label: string }[]
  /** Cell menus only convert; copy/delete stay in the top-level capsule. */
  showActions?: boolean
}>(), {
  autofocus: false,
  targets: () => NORMAL_BLOCK_TARGETS,
  showActions: true,
})

const emit = defineEmits<{
  close: []
  convert: [target: CellBlockType]
  copy: []
  remove: []
}>()

const panel = ref<HTMLElement>()

function menuItems(): HTMLButtonElement[] {
  return Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
}

function focusFirst(): void {
  const first = menuItems()[0]
  if (first) first.focus()
  else panel.value?.focus()
}

function focusAt(index: number): void {
  const items = menuItems()
  if (!items.length) return
  items[Math.max(0, Math.min(items.length - 1, index))]?.focus()
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key === 'Tab') return
  const items = menuItems()
  if (!items.length) return
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  if (event.key === 'Home') {
    event.preventDefault()
    focusAt(0)
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    focusAt(items.length - 1)
    return
  }
  if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  const step = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1
  const gridStep = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 1 : 4
  if (current < 0) {
    focusAt(step > 0 ? 0 : items.length - 1)
    return
  }
  focusAt(current + step * gridStep)
}

onMounted(() => {
  if (props.autofocus) void nextTick(focusFirst)
})

defineExpose({ panel })
</script>

<template>
  <div ref="panel" class="block-cursor-menu" role="menu"
       :aria-label="`${cellBlockTypeLabel(conversion.current)}块菜单`"
       tabindex="-1" :style="{ top: `${top}px`, left: `${left}px` }"
       @pointerdown.stop @keydown="onKeyDown">
    <div class="block-cursor-menu-title">转换为</div>
    <div class="block-cursor-convert-grid" role="group" aria-label="转换为">
      <button v-for="item in targets" :key="item.type" type="button"
              class="block-cursor-convert-item"
              :class="{ selected: conversion.current === item.type }"
              role="menuitemradio" :aria-checked="conversion.current === item.type"
              :disabled="!conversion.available"
              :title="conversion.available ? `转换为${item.label}` : conversion.reason ?? undefined"
              @mousedown.prevent @click="emit('convert', item.type)">
        <BlockCursorIcon :type="item.type" :size="18" />
        <span>{{ item.label }}</span>
      </button>
    </div>
    <div v-if="!conversion.available && conversion.reason" class="block-cursor-menu-reason" role="note">
      {{ conversion.reason }}
    </div>
    <template v-if="showActions">
      <div class="block-cursor-menu-sep" role="separator" />
      <button type="button" class="block-cursor-menu-item" role="menuitem"
            title="复制整个块" @mousedown.prevent @click="emit('copy')">
        <svg class="block-cursor-menu-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="5" y="4.5" width="8" height="9" rx="1.5" stroke="currentColor" stroke-width="1.2" />
          <path d="M3 11.5V2.8c0-.7.5-1.2 1.2-1.2h6.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" />
        </svg>
        <span>复制</span>
      </button>
      <button type="button" class="block-cursor-menu-item block-cursor-menu-item--danger" role="menuitem"
              title="删除整个块（可撤销）" @mousedown.prevent @click="emit('remove')">
        <svg class="block-cursor-menu-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M3.2 4.5h9.6M6 4.5V3.1c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7v1.4M4.6 4.5l.6 8.1c0 .5.4.8.9.8h3.8c.5 0 .9-.3.9-.8l.6-8.1M6.6 7v3.8M9.4 7v3.8"
                stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>删除</span>
      </button>
    </template>
  </div>
</template>
