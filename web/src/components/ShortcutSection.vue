<script setup lang="ts">
import { computed, ref } from 'vue'
import { useShortcuts } from '../stores/shortcuts'
import { errorMessage } from '../api'
import { pageLocation } from '../pageLinks'
import { toast } from '../utils'
import type { Shortcut } from '../types'
import AppIcon from './AppIcon.vue'

const shortcuts = useShortcuts()
const dragId = ref<number | null>(null)
const overId = ref<number | null>(null)

/** The section disappears entirely while the user has no shortcuts. */
const visible = computed(() => shortcuts.items.length > 0)
const invalidCount = computed(() => shortcuts.invalid.length)

function targetOf(item: Shortcut) {
  if (item.targetType === 'space') {
    return { name: 'space', params: { spaceId: item.targetKey || String(item.targetId) }, query: { from: 'shortcut' } }
  }
  return pageLocation(item.targetKey, item.title, { from: 'shortcut' })
}

function iconOf(item: Shortcut) {
  if (item.icon) return item.icon
  return item.targetType === 'space' ? '📘' : '📄'
}

function statusLabel(item: Shortcut) {
  if (item.status === 'deleted') return '本文档已被删除'
  if (item.status === 'forbidden') return '无权限'
  return ''
}

async function remove(item: Shortcut) {
  try {
    await shortcuts.remove(item.id)
    toast('已移除快捷方式')
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

async function moveToFront(item: Shortcut) {
  try {
    await shortcuts.moveToFront(item.id)
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

/** Removes every entry whose target can no longer be opened (F-13). */
async function clearInvalid() {
  const stale = shortcuts.invalid.map((item) => item.id)
  for (const id of stale) {
    try {
      await shortcuts.remove(id)
    } catch (e) {
      toast(errorMessage(e), 'error')
      return
    }
  }
  toast(`已清理 ${stale.length} 个失效条目`)
}

function onDragStart(e: DragEvent, item: Shortcut) {
  dragId.value = item.id
  e.dataTransfer?.setData('text/plain', String(item.id))
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onDragEnd() {
  dragId.value = null
  overId.value = null
}

function onDragOver(e: DragEvent, item: Shortcut) {
  if (dragId.value == null || dragId.value === item.id) return
  e.preventDefault()
  overId.value = item.id
}

function onDrop(e: DragEvent, item: Shortcut) {
  e.preventDefault()
  const from = dragId.value
  dragId.value = null
  overId.value = null
  if (from == null || from === item.id) return
  const ids = shortcuts.items.map((entry) => entry.id)
  const at = ids.indexOf(from)
  const to = ids.indexOf(item.id)
  if (at < 0 || to < 0) return
  ids.splice(to, 0, ids.splice(at, 1)[0])
  shortcuts.reorder(ids).catch((e) => toast(errorMessage(e), 'error'))
}
</script>

<template>
  <div v-if="visible" class="shortcut-section">
    <div class="section-head">
      <span>快捷方式</span>
      <button v-if="invalidCount" class="icon-btn" title="清理失效条目" aria-label="清理失效条目"
              @click="clearInvalid">
        <AppIcon name="trash" :size="13" />
      </button>
    </div>
    <div v-for="item in shortcuts.items" :key="item.id" class="shortcut-row"
         :class="{ 'drop-target': overId === item.id, dragging: dragId === item.id }"
         draggable="true"
         @dragstart="onDragStart($event, item)" @dragend="onDragEnd"
         @dragover="onDragOver($event, item)" @drop="onDrop($event, item)">
      <RouterLink v-if="item.status === 'ok'" class="shortcut-main" :to="targetOf(item)">
        <span class="page-icon">{{ iconOf(item) }}</span>
        <span class="shortcut-text">
          <span class="ellipsis shortcut-title">{{ item.title || '无标题' }}</span>
          <span v-if="item.targetType === 'page' && item.spaceName" class="shortcut-sub ellipsis">
            <span class="shortcut-space-icon">{{ item.spaceIcon }}</span>{{ item.spaceName }}
          </span>
        </span>
      </RouterLink>
      <span v-else class="shortcut-main shortcut-invalid" :title="statusLabel(item)">
        <span class="page-icon">{{ iconOf(item) }}</span>
        <span class="shortcut-text">
          <span class="ellipsis shortcut-title">{{ item.title || '无标题' }}</span>
          <span class="shortcut-sub shortcut-status">{{ statusLabel(item) }}</span>
        </span>
      </span>
      <span class="row-actions">
        <button class="icon-btn" title="移到最前" aria-label="移到最前" @click.stop="moveToFront(item)">
          <svg class="app-icon" width="14" height="14" viewBox="0 0 20 20" fill-rule="evenodd" aria-hidden="true">
            <path d="M10 4.5 15 10h-3.2v5.5H8.2V10H5z" />
          </svg>
        </button>
        <button class="icon-btn" title="移除" aria-label="移除" @click.stop="remove(item)">
          <AppIcon name="close" :size="14" />
        </button>
      </span>
    </div>
  </div>
</template>
