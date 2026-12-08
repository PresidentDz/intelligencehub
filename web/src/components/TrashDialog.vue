<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import type { TrashItem } from '../types'
import { relativeTime, toast } from '../utils'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: [] }>()
const items = ref<TrashItem[]>([])
const selected = ref<string[]>([])
const loading = ref(true)
const busy = ref(false)
const error = ref('')

const selectedCount = computed(() => selected.value.length)
const allSelected = computed(() => items.value.length > 0 && items.value.every((item) => selected.value.includes(item.publicId)))
const partiallySelected = computed(() => selectedCount.value > 0 && !allSelected.value)

async function load() {
  loading.value = true
  try {
    const data = await api.get<{ pages: TrashItem[] }>('/trash')
    items.value = data.pages
    const present = new Set(data.pages.map((item) => item.publicId))
    selected.value = selected.value.filter((id) => present.has(id))
    error.value = ''
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

function isSelected(item: TrashItem): boolean {
  return selected.value.includes(item.publicId)
}

function toggleItem(item: TrashItem) {
  if (busy.value) return
  selected.value = isSelected(item)
    ? selected.value.filter((id) => id !== item.publicId)
    : [...selected.value, item.publicId]
}

function toggleAll(event: Event) {
  if (busy.value) return
  const checked = (event.target as HTMLInputElement).checked
  selected.value = checked ? items.value.map((item) => item.publicId) : []
}

async function restore(item: TrashItem) {
  if (busy.value) return
  busy.value = true
  try {
    await api.post('/pages/' + encodeURIComponent(item.publicId) + '/restore')
    selected.value = selected.value.filter((id) => id !== item.publicId)
    toast('已恢复「' + (item.title || '无标题') + '」')
    await load()
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    busy.value = false
  }
}

async function purge(item: TrashItem) {
  if (busy.value) return
  if (!confirm('彻底删除「' + (item.title || '无标题') + '」？此操作不可恢复。')) return
  busy.value = true
  try {
    await api.del('/pages/' + encodeURIComponent(item.publicId) + '/purge')
    selected.value = selected.value.filter((id) => id !== item.publicId)
    toast('已彻底删除')
    await load()
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    busy.value = false
  }
}

async function restoreSelected() {
  const chosen = items.value.filter(isSelected)
  if (!chosen.length || busy.value) return
  busy.value = true
  const failures: string[] = []
  let done = 0
  // Page ids increase with creation; restoring ancestors first keeps their subtree intact.
  for (const item of [...chosen].sort((a, b) => a.id - b.id)) {
    try {
      await api.post('/pages/' + encodeURIComponent(item.publicId) + '/restore')
      done++
    } catch {
      failures.push(item.title || '无标题')
    }
  }
  selected.value = []
  await load()
  busy.value = false
  if (failures.length) {
    toast(`已恢复 ${done} 个，${failures.length} 个失败`, 'error')
  } else {
    toast(`已恢复 ${done} 个页面`)
  }
}

async function purgeSelected() {
  const chosen = items.value.filter(isSelected)
  if (!chosen.length || busy.value) return
  if (!confirm(`彻底删除选中的 ${chosen.length} 个页面？此操作不可恢复。`)) return
  busy.value = true
  const failures: string[] = []
  let done = 0
  // Children first, so purging a parent never leaves a child pointing at a missing page.
  for (const item of [...chosen].sort((a, b) => b.id - a.id)) {
    try {
      await api.del('/pages/' + encodeURIComponent(item.publicId) + '/purge')
      done++
    } catch (e) {
      // A selected parent may already have purged this child.
      if (e instanceof ApiError && e.status === 404) done++
      else failures.push(item.title || '无标题')
    }
  }
  selected.value = []
  await load()
  busy.value = false
  if (failures.length) {
    toast(`已彻底删除 ${done} 个，${failures.length} 个失败`, 'error')
  } else {
    toast(`已彻底删除 ${done} 个页面`)
  }
}

onMounted(load)
</script>

<template>
  <Modal title="回收站" wide @close="emit('close')">
    <p v-if="error" class="form-error pad">{{ error }}</p>
    <p v-else-if="loading" class="muted pad">加载中…</p>
    <p v-else-if="!items.length" class="muted pad">回收站是空的</p>
    <div v-else class="trash-shell">
      <div class="trash-toolbar">
        <label class="trash-select-all">
          <input type="checkbox" :checked="allSelected" :indeterminate="partiallySelected" :disabled="busy" @change="toggleAll" />
          <span>全选</span>
        </label>
        <span class="muted tiny">{{ busy ? '处理中…' : selectedCount ? `已选 ${selectedCount} 项` : '选择后可批量恢复或删除' }}</span>
        <div class="trash-batch-actions">
          <button class="btn small" :disabled="!selectedCount || busy" @click="restoreSelected">恢复选中</button>
          <button class="btn small danger" :disabled="!selectedCount || busy" @click="purgeSelected">彻底删除选中</button>
        </div>
      </div>
      <div class="trash-scroll">
        <div class="trash-list">
          <div v-for="item in items" :key="item.id" class="trash-row" :class="{ 'is-selected': isSelected(item) }">
            <label class="trash-check">
              <input type="checkbox" :checked="isSelected(item)" :disabled="busy" :aria-label="`选择${item.title || '无标题'}`" @change="toggleItem(item)" />
            </label>
            <div class="trash-meta">
              <strong>{{ item.title || '无标题' }}</strong>
              <span class="muted tiny">{{ item.spaceIcon }} {{ item.spaceName }} · {{ item.updatedBy }} 删除于 {{ relativeTime(item.deletedAt) }}</span>
            </div>
            <div class="trash-actions">
              <button class="btn small" :disabled="busy" @click="restore(item)">恢复</button>
              <button class="btn small danger" :disabled="busy" @click="purge(item)">彻底删除</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.trash-shell { display: flex; flex: 1; flex-direction: column; min-height: 0; padding: 2px 4px 0; }
.trash-toolbar {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; flex: none;
  padding: 4px 10px 10px; border-bottom: 1px solid var(--line);
}
.trash-select-all, .trash-check { display: inline-flex; align-items: center; gap: 6px; flex: none; }
.trash-select-all { font-size: 13px; color: var(--text-2); }
.trash-select-all input, .trash-check input { width: 16px; height: 16px; margin: 0; accent-color: var(--primary); }
.trash-batch-actions { display: flex; gap: 8px; margin-left: auto; flex: none; }
.trash-scroll {
  flex: 1; min-height: 0; overflow-y: auto; padding: 6px 4px 10px;
  overscroll-behavior: contain; scrollbar-gutter: stable;
}
.trash-scroll::-webkit-scrollbar { width: 12px; }
.trash-scroll::-webkit-scrollbar-track { background: transparent; }
.trash-scroll::-webkit-scrollbar-thumb {
  border: 3px solid #fff; border-radius: 999px; background: #c7cbd2;
}
.trash-scroll::-webkit-scrollbar-thumb:hover { background: #aeb4be; }
.trash-list { display: flex; flex-direction: column; gap: 8px; }
.trash-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--border, #e5e6eb); border-radius: 8px; }
.trash-row.is-selected { border-color: rgba(51, 112, 255, 0.32); background: rgba(51, 112, 255, 0.045); }
.trash-meta { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.trash-meta strong, .trash-meta span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.trash-actions { display: flex; gap: 8px; flex-shrink: 0; }
</style>
