<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import TableToolIcon from './TableToolIcon.vue'
import type { TableBlockMenuState } from './tableInteractions'

const props = withDefaults(defineProps<{
  state: TableBlockMenuState
  canEqualize: boolean
  top: number
  left: number
  autofocus?: boolean
}>(), { autofocus: false })

const emit = defineEmits<{
  close: []
  'toggle-title-row': []
  'toggle-title-column': []
  equalize: []
  copy: []
  cut: []
  remove: []
}>()

const panel = ref<HTMLElement>()

function menuItems(): HTMLButtonElement[] {
  return Array.from(panel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
}

function focusFirst(): void {
  menuItems()[0]?.focus()
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    emit('close')
    return
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  const items = menuItems()
  if (!items.length) return
  event.preventDefault()
  const current = items.indexOf(document.activeElement as HTMLButtonElement)
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const next = current < 0
    ? (delta > 0 ? 0 : items.length - 1)
    : (current + delta + items.length) % items.length
  items[next]?.focus()
}

onMounted(() => {
  if (props.autofocus) void nextTick(focusFirst)
})
</script>

<template>
  <div ref="panel" class="table-block-menu" role="menu" aria-label="表格菜单"
       tabindex="-1" :style="{ top: `${top}px`, left: `${left}px` }"
       @pointerdown.stop @keydown="onKeyDown">
    <button type="button" class="table-block-menu-item table-block-menu-switch"
            role="menuitemcheckbox" :aria-checked="state.titleRow" :aria-pressed="state.titleRow"
            title="首行设为表头并吸顶" @mousedown.prevent @click="emit('toggle-title-row')">
      <span>标题行</span>
      <span class="table-block-switch" :class="{ on: state.titleRow }" aria-hidden="true"><span /></span>
    </button>
    <button type="button" class="table-block-menu-item table-block-menu-switch"
            role="menuitemcheckbox" :aria-checked="state.titleColumn" :aria-pressed="state.titleColumn"
            title="首列设为表头（不吸顶）" @mousedown.prevent @click="emit('toggle-title-column')">
      <span>标题列</span>
      <span class="table-block-switch" :class="{ on: state.titleColumn }" aria-hidden="true"><span /></span>
    </button>
    <div class="table-block-menu-sep" role="separator" />
    <button type="button" class="table-block-menu-item" role="menuitem"
            :disabled="!canEqualize" title="按当前表格总宽均分数据列"
            @mousedown.prevent @click="emit('equalize')">
      <TableToolIcon name="align" :size="14" /><span>均分列宽</span>
    </button>
    <button type="button" class="table-block-menu-item" role="menuitem"
            title="复制整张表格" @mousedown.prevent @click="emit('copy')">
      <TableToolIcon name="copy" :size="14" /><span>复制</span>
    </button>
    <button type="button" class="table-block-menu-item" role="menuitem"
            title="剪切整张表格" @mousedown.prevent @click="emit('cut')">
      <TableToolIcon name="split" :size="14" /><span>剪切</span>
    </button>
    <button type="button" class="table-block-menu-item table-block-menu-item--danger" role="menuitem"
            title="删除整张表格（可撤销）" @mousedown.prevent @click="emit('remove')">
      <TableToolIcon name="delete-row" :size="14" /><span>删除</span>
    </button>
    <div class="table-block-menu-sep" role="separator" />
    <div class="table-block-menu-hint">拖动左侧手柄可移动表格</div>
  </div>
</template>
