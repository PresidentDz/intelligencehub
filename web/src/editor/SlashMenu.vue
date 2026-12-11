<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { BlockCommand } from './commands'
import InsertBlockIcon from './InsertBlockIcon.vue'

const props = defineProps<{ items: BlockCommand[]; command: (item: BlockCommand) => void }>()
const TABLE_PICKER_ROWS = 10
const TABLE_PICKER_COLS = 10
const tableCells = Array.from({ length: TABLE_PICKER_ROWS * TABLE_PICKER_COLS }, (_, index) => ({
  row: Math.floor(index / TABLE_PICKER_COLS) + 1,
  col: (index % TABLE_PICKER_COLS) + 1,
}))
const selected = ref(0)
const list = ref<HTMLElement>()
const tablePickerOpen = ref(false)
const tableRows = ref(3)
const tableCols = ref(3)

watch(() => props.items, () => {
  selected.value = 0
  tablePickerOpen.value = false
})
watch(selected, async () => {
  if (tablePickerOpen.value) return
  await nextTick()
  list.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
})

function choose(i: number) {
  const item = props.items[i]
  if (!item) return
  if (item.picker === 'table') {
    tableRows.value = 3
    tableCols.value = 3
    tablePickerOpen.value = true
    return
  }
  props.command(item)
}

function previewTable(row: number, col: number) {
  tableRows.value = row
  tableCols.value = col
}

function insertTable() {
  const item = props.items.find((candidate) => candidate.picker === 'table')
  if (!item) return
  props.command({
    ...item,
    tableSize: { rows: tableRows.value, cols: tableCols.value },
  })
}

/** Called by the suggestion plugin; returns true when the key was handled. */
function onKeyDown(event: KeyboardEvent): boolean {
  if (tablePickerOpen.value) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (event.key === 'ArrowRight') tableCols.value = Math.min(TABLE_PICKER_COLS, tableCols.value + 1)
      if (event.key === 'ArrowLeft') tableCols.value = Math.max(1, tableCols.value - 1)
      if (event.key === 'ArrowDown') tableRows.value = Math.min(TABLE_PICKER_ROWS, tableRows.value + 1)
      if (event.key === 'ArrowUp') tableRows.value = Math.max(1, tableRows.value - 1)
      return true
    }
    if (event.key === 'Enter') {
      insertTable()
      return true
    }
    if (event.key === 'Backspace') {
      tablePickerOpen.value = false
      return true
    }
  }
  if (!props.items.length) return false
  if (event.key === 'ArrowDown') {
    selected.value = (selected.value + 1) % props.items.length
    return true
  }
  if (event.key === 'ArrowUp') {
    selected.value = (selected.value - 1 + props.items.length) % props.items.length
    return true
  }
  if (event.key === 'Enter') {
    choose(selected.value)
    return true
  }
  return false
}

defineExpose({ onKeyDown })
</script>

<template>
  <div ref="list" class="slash-menu" role="listbox">
    <template v-if="tablePickerOpen">
      <div class="table-picker-head">
        <span>插入表格</span>
        <span class="table-picker-size">{{ tableRows }} × {{ tableCols }}</span>
      </div>
      <div class="table-picker-grid" role="grid" aria-label="选择表格行数和列数"
           @mouseleave="previewTable(3, 3)">
        <button v-for="cell in tableCells" :key="`${cell.row}-${cell.col}`" type="button"
                class="table-picker-cell"
                :class="{ active: cell.row <= tableRows && cell.col <= tableCols }"
                role="gridcell" :aria-label="`${cell.row} 行 ${cell.col} 列`"
                @mouseenter="previewTable(cell.row, cell.col)"
                @mousedown.prevent="previewTable(cell.row, cell.col); insertTable()" />
      </div>
      <div class="table-picker-foot">
        <span>悬停选择行列，点击插入</span>
        <button type="button" class="table-picker-back" @mousedown.prevent="tablePickerOpen = false">返回</button>
      </div>
    </template>
    <template v-else>
      <div class="slash-head">基础块</div>
      <button v-for="(item, i) in items" :key="item.title" type="button" class="slash-item" :class="{ selected: i === selected }"
              role="option" :aria-selected="i === selected" @mouseenter="selected = i" @mousedown.prevent="choose(i)">
        <InsertBlockIcon :name="item.icon" />
        <span class="slash-title">{{ item.title }}</span>
        <span class="slash-hint">{{ item.hint }}</span>
      </button>
      <div v-if="!items.length" class="slash-empty">没有匹配的内容块</div>
    </template>
  </div>
</template>
