<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSpaces, type TreeNode } from '../stores/spaces'
import { api, errorMessage } from '../api'
import { toast } from '../utils'
import { createPage, drag, dropOn, zoneFor } from './treeActions'
import {
  createChildBlockReason,
  deleteBlockReason,
  isNoReadAccess,
  moveBlockReason,
} from './treePermissions'
import { pageLocation } from '../pageLinks'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ node: TreeNode; spaceId: number; depth: number; canEdit: boolean }>()
const spaces = useSpaces()
const route = useRoute()
const router = useRouter()

const open = computed(() => spaces.expanded.has(props.node.id))
const active = computed(() => {
  const key = route.params.key
  return key === props.node.publicId || (typeof key === 'string' && /^\d+$/.test(key) && Number(key) === props.node.id)
})
const dropClass = computed(() => (drag.overId === props.node.id && drag.zone ? `drop-${drag.zone}` : ''))
const noReadAccess = computed(() => isNoReadAccess(props.node))
const createReason = computed(() => props.canEdit ? createChildBlockReason(props.node) : '当前空间只读')
const moveReason = computed(() => props.canEdit ? moveBlockReason(props.node) : '当前空间只读')
const deleteReason = computed(() => props.canEdit ? deleteBlockReason(props.node) : '当前空间只读')
const rowTitle = computed(() => {
  if (noReadAccess.value) return '无阅读权限，点击可申请'
  return moveReason.value ?? '拖动以调整层级：拖到页面中间设为子页面，拖到上下边缘调整顺序'
})

function toggle() {
  if (open.value) spaces.expanded.delete(props.node.id)
  else spaces.expanded.add(props.node.id)
}

function onDragStart(e: DragEvent) {
  if (moveReason.value) {
    e.preventDefault()
    toast(moveReason.value, 'error')
    return
  }
  drag.id = props.node.id
  drag.overId = null
  drag.zone = null
  e.dataTransfer?.setData('text/plain', String(props.node.id))
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onDragEnd() {
  drag.id = null
  drag.overId = null
  drag.zone = null
}

function onDragOver(e: DragEvent) {
  if (drag.id == null || drag.id === props.node.id || spaces.isAncestor(drag.id, props.node.id)) return
  const zone = zoneFor(e)
  if (zone === 'inside' && noReadAccess.value) return
  e.preventDefault()
  drag.overId = props.node.id
  drag.zone = zone
}

function onDragLeave(e: DragEvent) {
  const current = e.currentTarget as HTMLElement
  if (e.relatedTarget instanceof Node && current.contains(e.relatedTarget)) return
  if (drag.overId === props.node.id) {
    drag.overId = null
    drag.zone = null
  }
}

function onDrop(e: DragEvent) {
  e.preventDefault()
  if (drag.zone) dropOn(props.spaceId, props.node.id, drag.zone)
}

async function remove() {
  if (deleteReason.value) {
    toast(deleteReason.value, 'error')
    return
  }
  const hasChildren = props.node.children.length > 0
  if (!confirm(`删除「${props.node.title || '无标题'}」${hasChildren ? '及其所有子页面' : ''}？删除后可在回收站恢复。`)) return
  try {
    await api.del(`/pages/${encodeURIComponent(props.node.publicId)}`)
    const key = route.params.key
    const currentId = spaces.pages.find((p) => p.publicId === key)?.id
      ?? (typeof key === 'string' && /^\d+$/.test(key) ? Number(key) : 0)
    const affected = currentId > 0 && spaces.isAncestor(props.node.id, currentId)
    await spaces.loadTree(props.spaceId)
    if (affected) router.replace({ name: 'space', params: { spaceId: spaces.keyOf(props.spaceId) } })
    toast('已移入回收站')
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}
</script>

<template>
  <div class="tree-item">
    <div class="tree-row" :class="[{ active, 'no-access': noReadAccess }, dropClass]" :data-page-id="node.id" :style="{ paddingLeft: 8 + depth * 16 + 'px' }"
         :draggable="canEdit && !moveReason" :title="rowTitle"
         @dragstart="onDragStart" @dragend="onDragEnd"
         @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
      <button class="caret" :class="{ open, hidden: !node.children.length }" :tabindex="node.children.length ? 0 : -1"
              :aria-label="open ? '收起' : '展开'" @click.stop="toggle">▸</button>
      <RouterLink class="tree-link" :class="{ 'no-access': noReadAccess }" :to="pageLocation(node.publicId, node.title)">
        <span class="page-icon">{{ node.icon || '📄' }}</span>
        <span class="ellipsis" :class="{ untitled: !node.title }">{{ node.title || '无标题' }}</span>
        <span v-if="noReadAccess" class="access-lock" aria-label="无阅读权限" title="无阅读权限，点击可申请">
          <AppIcon name="lock" :size="12" />
        </span>
      </RouterLink>
      <span v-if="canEdit" class="row-actions">
        <button class="icon-btn" :disabled="!!deleteReason" :title="deleteReason || '删除'" @click.stop="remove">
          <AppIcon name="trash" :size="14" />
        </button>
        <button class="icon-btn" :disabled="!!createReason" :title="createReason || '新建子页面'"
                @click.stop="createPage(router, spaceId, node.id)">
          <AppIcon name="plus" :size="14" />
        </button>
      </span>
    </div>
    <template v-if="open">
      <TreeItem v-for="child in node.children" :key="child.id" :node="child" :space-id="spaceId"
                :depth="depth + 1" :can-edit="canEdit" />
    </template>
  </div>
</template>
