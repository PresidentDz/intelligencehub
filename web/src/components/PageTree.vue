<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSpaces } from '../stores/spaces'
import type { Space } from '../types'
import TreeItem from './TreeItem.vue'
import { createPage, drag, dropOn } from './treeActions'
import { revealTreeRow, resolveTreePageId } from './treeVisibility'

const props = defineProps<{ space: Space }>()
const spaces = useSpaces()
const route = useRoute()
const router = useRouter()
const rootOver = ref(false)
const treeEl = ref<HTMLElement | null>(null)
let revealedPageId: number | null = null
let revealSequence = 0

const canEdit = computed(() => props.space.myRole !== 'reader')
const roots = computed(() => (spaces.treeSpaceId === props.space.id ? spaces.tree() : []))

// Open the active page's ancestors and reveal its row whenever the open article changes.
// Page loads, navigation history and cross-space jumps all converge on the route key plus
// the loaded tree; scrolling or an unchanged article never triggers another reposition.
watch(() => [route.params.key, spaces.pages, props.space.id, spaces.treeSpaceId] as const, async ([key, , spaceId, treeSpaceId]) => {
  const pageId = treeSpaceId === spaceId ? resolveTreePageId(key, spaces.pages) : null
  if (pageId == null) {
    revealSequence += 1
    revealedPageId = null
    return
  }
  if (pageId === revealedPageId) return

  revealedPageId = pageId
  spaces.expandTo(pageId)
  const sequence = ++revealSequence
  await nextTick()
  if (sequence !== revealSequence) return
  if (!revealTreeRow(treeEl.value, pageId)) revealedPageId = null
}, { immediate: true })

function onRootDragLeave(e: DragEvent) {
  if (e.relatedTarget instanceof Node && (e.currentTarget as HTMLElement).contains(e.relatedTarget)) return
  rootOver.value = false
}

function onRootDrop(e: DragEvent) {
  e.preventDefault()
  rootOver.value = false
  dropOn(props.space.id, null, 'after')
}
</script>

<template>
  <div ref="treeEl" class="page-tree">
    <TreeItem v-for="node in roots" :key="node.id" :node="node" :space-id="space.id" :depth="1" :can-edit="canEdit" />
    <div v-if="canEdit" class="tree-root-drop" :class="{ over: rootOver && drag.id != null }"
         @dragover.prevent="rootOver = true" @dragleave="onRootDragLeave" @drop="onRootDrop">
      <button class="tree-new" @click="createPage(router, space.id, null)">＋ 新建页面</button>
    </div>
    <p v-else-if="!roots.length" class="muted tiny pad-tree">空间里还没有页面</p>
  </div>
</template>
