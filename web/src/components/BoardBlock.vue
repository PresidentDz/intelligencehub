<script setup lang="ts">
/**
 * The board block in the document (PRD F-1, F-2).
 *
 * The document only stores a placeholder (`<div data-type="board" data-board-id="…">`); the
 * canvas objects live in their own tables. This block shows a title and a preview of the
 * canvas, and a double click opens the board in the full screen editor.
 *
 * The engine is only fetched when the block scrolls into view, so a document without a
 * board never loads the canvas code (PRD §6.7 risk ①).
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { DecorationSource, EditorView } from '@tiptap/pm/view'
import type { DecorationWithType, Editor } from '@tiptap/core'
import type { Node as TiptapNode } from '@tiptap/core'
import BoardStage from '../board/BoardStage.vue'
import { documentEditable, emitBoardEnter, openBoardId } from '../board/boardEvents'
import { useBoardStore } from '../stores/board'

const props = defineProps<{
  node: PMNode
  view: EditorView
  editor: Editor
  updateAttributes: (attributes: Record<string, any>) => void
  deleteNode: () => void
  getPos: () => number | undefined
  selected: boolean
  decorations: readonly DecorationWithType[]
  innerDecorations: DecorationSource
  HTMLAttributes: Record<string, unknown>
  extension: TiptapNode
}>()

const store = useBoardStore()

const wrapper = ref<{ $el?: HTMLElement }>()
const visible = ref(false)

const boardId = computed(() => {
  const value = Number((props.node.attrs as Record<string, unknown>).boardId)
  return Number.isFinite(value) && value > 0 ? value : null
})

const doc = computed(() => (boardId.value == null ? undefined : store.docs.get(boardId.value)))
const title = computed(() => doc.value?.title || '画板')
const nodes = computed(() => (boardId.value == null ? [] : store.nodesOf(boardId.value)))
const editable = computed(() => documentEditable.value)
const failed = computed(() => !!doc.value?.error)

let observer: IntersectionObserver | undefined

function enter() {
  if (boardId.value == null) return
  // A read-only reader may open the board in reading mode (PRD F-10): the editor starts
  // read-only and cannot switch to edit; the document itself stays non-editable.
  if (editable.value) emitBoardEnter(boardId.value)
  else openBoardId.value = boardId.value
}

onMounted(() => {
  const element = wrapper.value?.$el
  if (!element) return
  observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return
    visible.value = true
    observer?.disconnect()
    if (boardId.value != null) void store.loadBoard(boardId.value)
  }, { rootMargin: '240px' })
  observer.observe(element)
})

onBeforeUnmount(() => {
  observer?.disconnect()
})
</script>

<template>
  <NodeViewWrapper ref="wrapper" class="board-block" :contenteditable="false"
                  data-type="board" :data-board-id="boardId ?? undefined">
    <div class="board-block-head">
      <span class="board-block-title">{{ title }}</span>
      <span class="board-block-hint">{{ editable ? '双击进入画板' : '双击阅读画板' }}</span>
    </div>
    <div class="board-block-canvas" :class="{ 'is-loading': !visible }" @dblclick="enter">
      <p v-if="failed" class="board-block-error">画板加载失败</p>
      <BoardStage v-else-if="visible && boardId != null" :nodes="nodes" :selected="[]" :editable="false"
                  tool="select" :scale="1" :pan="{ x: 0, y: 0 }" :grid-visible="false" />
      <p v-else class="board-block-loading">画板加载中…</p>
    </div>
  </NodeViewWrapper>
</template>
