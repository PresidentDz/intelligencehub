<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSpaces } from '../stores/spaces'
import type { Space } from '../types'
import TreeItem from './TreeItem.vue'
import { createPage, drag, dropOn } from './treeActions'
import { revealTreeRow, resolveTreePageId, type TreeRevealResult } from './treeVisibility'

const props = defineProps<{ space: Space }>()
const spaces = useSpaces()
const route = useRoute()
const router = useRouter()
const rootOver = ref(false)
const treeEl = ref<HTMLElement | null>(null)
let revealedPageId: number | null = null
let revealSequence = 0
let sidebarScroller: HTMLElement | null = null
let sidebarResizeObserver: ResizeObserver | null = null
let layoutFrame: number | null = null
let observedSidebarHeight = 0
let layoutGraceUntil = 0
let autoScrollTop: number | null = null
let autoScrollUntil = 0
let manualScroll = false

const canEdit = computed(() => props.space.myRole !== 'reader')
const roots = computed(() => (spaces.treeSpaceId === props.space.id ? spaces.tree() : []))

function markProgrammaticScroll(result: TreeRevealResult) {
  if (!result.changed || result.scrollTop == null) return
  autoScrollTop = result.scrollTop
  autoScrollUntil = performance.now() + 200
}

function detachSidebar() {
  if (sidebarResizeObserver) {
    sidebarResizeObserver.disconnect()
    sidebarResizeObserver = null
  }
  if (!sidebarScroller) return
  sidebarScroller.removeEventListener('scroll', onSidebarScroll)
  sidebarScroller.removeEventListener('wheel', onSidebarManualInput)
  sidebarScroller.removeEventListener('touchmove', onSidebarManualInput)
  sidebarScroller.removeEventListener('keydown', onSidebarKeyDown)
  sidebarScroller = null
}

function attachSidebar(scroller = treeEl.value?.closest<HTMLElement>('.sidebar-section') ?? null) {
  if (!scroller || scroller === sidebarScroller) return
  detachSidebar()
  sidebarScroller = scroller
  observedSidebarHeight = scroller.clientHeight
  scroller.addEventListener('scroll', onSidebarScroll, { passive: true })
  scroller.addEventListener('wheel', onSidebarManualInput, { passive: true })
  scroller.addEventListener('touchmove', onSidebarManualInput, { passive: true })
  scroller.addEventListener('keydown', onSidebarKeyDown)
  if (typeof ResizeObserver !== 'undefined') {
    sidebarResizeObserver = new ResizeObserver(onSidebarResize)
    sidebarResizeObserver.observe(scroller)
  }
}

function onSidebarManualInput() {
  manualScroll = true
}

function onSidebarKeyDown(event: KeyboardEvent) {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) {
    manualScroll = true
  }
}

function onSidebarScroll() {
  if (!sidebarScroller) return
  const now = performance.now()
  if (autoScrollTop != null
    && now <= autoScrollUntil
    && Math.abs(sidebarScroller.scrollTop - autoScrollTop) < 2) {
    autoScrollTop = null
    return
  }
  autoScrollTop = null
  if (sidebarScroller.clientHeight !== observedSidebarHeight) {
    observedSidebarHeight = sidebarScroller.clientHeight
    layoutGraceUntil = now + 150
    scheduleLayoutReveal()
    return
  }
  if (now < layoutGraceUntil) return
  manualScroll = true
}

function onSidebarResize() {
  if (!sidebarScroller) return
  observedSidebarHeight = sidebarScroller.clientHeight
  layoutGraceUntil = performance.now() + 150
  scheduleLayoutReveal()
}

function revealCurrentPage(pageId: number): boolean {
  const result = revealTreeRow(treeEl.value, pageId)
  if (result.scroller) attachSidebar(result.scroller)
  if (!result.found) return false
  markProgrammaticScroll(result)
  return true
}

function scheduleLayoutReveal() {
  if (layoutFrame != null) return
  if (typeof requestAnimationFrame === 'undefined') {
    if (!manualScroll && revealedPageId != null) revealCurrentPage(revealedPageId)
    return
  }
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = null
    if (!manualScroll && revealedPageId != null) revealCurrentPage(revealedPageId)
  })
}

// Open the active page's ancestors and reveal its row whenever the open article changes.
// Page loads, navigation history and cross-space jumps all converge on the route key plus
// the loaded tree. A later shortcut/layout change only corrects a hidden active row when
// the user has not taken over scrolling.
watch(() => [route.params.key, spaces.pages, props.space.id, spaces.treeSpaceId] as const, async ([key, , spaceId, treeSpaceId]) => {
  const pageId = treeSpaceId === spaceId ? resolveTreePageId(key, spaces.pages) : null
  if (pageId == null) {
    revealSequence += 1
    revealedPageId = null
    manualScroll = false
    autoScrollTop = null
    return
  }
  if (pageId === revealedPageId) return

  manualScroll = false
  autoScrollTop = null
  revealedPageId = pageId
  spaces.expandTo(pageId)
  const sequence = ++revealSequence
  await nextTick()
  if (sequence !== revealSequence) return
  if (!revealCurrentPage(pageId)) revealedPageId = null
}, { immediate: true })

onMounted(() => attachSidebar())
onBeforeUnmount(() => {
  revealSequence += 1
  if (layoutFrame != null && typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(layoutFrame)
  detachSidebar()
})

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
