<script setup lang="ts">
/**
 * The board block in the document (PRD F-1, F-2).
 *
 * The document only stores a placeholder (`<div data-type="board" data-board-id="…">`); the
 * canvas objects live in their own tables. This block shows a title and a preview of the
 * canvas, and a double click opens the board in the full screen editor.
 *
 * In an editable document the preview is interactive like Feishu's embedded board: a click
 * selects an object, dragging it moves it (the moves go through the same store ops and
 * history as the full screen editor), and Cmd/Ctrl+Z / Cmd/Ctrl+Shift+Z undo / redo the
 * board while the preview has the focus or the pointer. A read-only reader keeps the static
 * preview. Double-clicking the preview still opens the full screen editor.
 *
 * The engine is only fetched when the block scrolls into view, so a document without a
 * board never loads the canvas code (PRD §6.7 risk ①).
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { NodeViewWrapper } from '@tiptap/vue-3'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { DecorationSource, EditorView } from '@tiptap/pm/view'
import type { DecorationWithType, Editor } from '@tiptap/core'
import type { Node as TiptapNode } from '@tiptap/core'
import BoardStage from '../board/BoardStage.vue'
import { documentEditable, emitBoardEnter, openBoardId } from '../board/boardEvents'
import {
  boardEditors, editorAvatars, editorColor, editorLabel, editorTitle, presenceReaders, selfUserId,
} from '../board/boardPresence'
import { errorMessage } from '../api'
import { useBoardStore } from '../stores/board'
import { toast } from '../utils'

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
const canvasEl = ref<HTMLElement | null>(null)
const visible = ref(false)
/** The interaction surface of the preview canvas (the release position ends a drag). */
const stageView = ref<{
  lastDragEnd?: () => { x: number; y: number } | null
  lastDragStart?: () => { start: { x: number; y: number }; items: { localId: string; patch: { x: number; y: number } }[] } | null
} | null>(null)
/**
 * The selection of this preview, local to the block: a document can hold several board
 * blocks, and the store's `selection` belongs to the full screen editor.
 */
const selected = ref<string[]>([])
/** The frame of a drag in progress, by local id (drawn before the store's objects move). */
const dragPreview = ref<Record<string, { x: number; y: number }> | null>(null)
/** Whether the pointer is over the preview (undo / redo follows focus or pointer). */
const pointerInside = ref(false)
const ZERO_PAN = { x: 0, y: 0 }

const boardId = computed(() => {
  const value = Number((props.node.attrs as Record<string, unknown>).boardId)
  return Number.isFinite(value) && value > 0 ? value : null
})

const doc = computed(() => {
  // The documents live in a plain map; the version ref follows a board created after this
  // block first rendered (the block starts loading when it scrolls into view).
  void store.docsVersion
  return boardId.value == null ? undefined : store.docs.get(boardId.value)
})
const title = computed(() => doc.value?.title || '画板')
const nodes = computed(() => {
  const id = boardId.value
  if (id == null) return []
  void store.docsVersion
  // The map's size makes a set / delete (an undo or a redo of a reloaded board) redraw the
  // preview; see `nodesOf` in the store.
  void store.nodesKeyVersion(id)
  const list = store.nodesOf(id)
  const overrides = dragPreview.value
  if (!overrides) return list
  return list.map((node) => {
    const move = overrides[node.localId]
    return move ? { ...node, ...move } : node
  })
})
const editable = computed(() => documentEditable.value)
const failed = computed(() => !!doc.value?.error)
/**
 * Other people currently editing this board (PRD board-editing-presence F-4/F-5/F-6).
 * Read-only readers see them too; the current user never highlights their own board.
 */
const boardEditingReaders = computed(() =>
  boardEditors(presenceReaders.value, boardId.value, selfUserId.value))
const editingActive = computed(() => boardEditingReaders.value.length > 0)
const editingColor = computed(() => editorColor(boardEditingReaders.value))
const editingLabel = computed(() => editorLabel(boardEditingReaders.value))
const editingTitle = computed(() => editorTitle(boardEditingReaders.value))
const editingAvatars = computed(() => editorAvatars(boardEditingReaders.value))

let observer: IntersectionObserver | undefined

function enter() {
  if (boardId.value == null) return
  // A read-only reader may open the board in reading mode (PRD F-10): the editor starts
  // read-only and cannot switch to edit; the document itself stays non-editable.
  if (editable.value) emitBoardEnter(boardId.value)
  else openBoardId.value = boardId.value
}

/** Keeps the keyboard focus in the preview while it is editable (see `onWindowKeyDown`). */
function focusPreview() {
  if (!editable.value) return
  const element = canvasEl.value
  if (element && document.activeElement !== element) element.focus({ preventScroll: true })
}

/** Selection reported by the canvas; only the preview's own list, never the editor's. */
function onSelection(next: string[]) {
  selected.value = editable.value ? [...next] : []
}

/** The frame of a drag in progress (see `previewDrag` in `BoardEditor`). */
function onPreviewDrag(items: { localId: string; patch: { x?: number; y?: number } }[]) {
  const id = boardId.value
  if (id == null || !editable.value) return
  // The canvas reports the move through its own path; the store keeps the last frame as well.
  store.setDragPreview(id, items)
  const next: Record<string, { x: number; y: number }> = {}
  for (const item of items) {
    if (typeof item.patch.x !== 'number' || typeof item.patch.y !== 'number') continue
    next[item.localId] = { x: item.patch.x, y: item.patch.y }
  }
  dragPreview.value = next
}

function onGestureStart() {
  const id = boardId.value
  if (id == null || !editable.value) return
  store.beginGesture(id)
}

/** A resize or a rotation: the canvas does not open a move step, so the block does. */
function onTransform(payload: {
  localId: string
  patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number }> & { data?: Record<string, unknown> }
  items?: { localId: string; patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number }> & { data?: Record<string, unknown> } }[]
  skipIds?: string[]
}) {
  const id = boardId.value
  if (id == null || !editable.value) return
  // The open gesture step makes the whole drag one undo step, however many moves it takes.
  const delayed = true
  if (payload.items?.length) {
    const skip = new Set(payload.skipIds ?? [])
    const items = skip.size ? payload.items.filter((item) => !skip.has(item.localId)) : payload.items
    store.patchNodes(id, items, delayed)
    return
  }
  if (!payload.localId) return
  store.patchNode(id, payload.localId, payload.patch, delayed)
}

/**
 * The end of a drag: the frame of the drag is one move, whatever the events of the object
 * on the way left. Mirrors `BoardEditor.endDrag` so the preview and the full screen editor
 * write the same history steps.
 */
async function onGestureEnd() {
  const id = boardId.value
  if (id == null) return
  const at = stageView.value?.lastDragEnd?.() ?? null
  const origins = stageView.value?.lastDragStart?.() ?? null
  if (at && origins) store.finishMove(id, at, origins)
  dragPreview.value = null
  store.clearDragPreview(id)
  if (!editable.value) return
  try {
    await store.endGesture(id)
  } catch (e) {
    toast(`保存失败，已恢复本次修改：${errorMessage(e)}`, 'error')
    // Best effort: draw what the server holds again. Pending ops that were already queued
    // are replayed by the store, as in the full screen editor.
    await store.reloadBoard(id)
  }
}

/**
 * Board undo / redo while the preview is focused or hovered. Runs in the capture phase and
 * stops the event so the outer document editor's undo does not take the key press.
 */
function onWindowKeyDown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (!editable.value || boardId.value == null) return
  const element = wrapper.value?.$el
  if (!element) return
  const active = document.activeElement
  const focusInside = active != null && element.contains(active)
  if (!focusInside && !pointerInside.value) return
  const mod = event.metaKey || event.ctrlKey
  if (!mod || event.altKey) return
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (key !== 'z') return
  const id = boardId.value
  if (id == null) return
  event.preventDefault()
  event.stopPropagation()
  if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation()
  if (event.shiftKey) void store.redo(id)
  else void store.undo(id)
}

// A preview that turns read-only (the board opened in the full screen editor, or the
// document left the edit mode) drops its selection and any half-drawn drag frame.
watch(editable, (value) => {
  if (value) return
  selected.value = []
  dragPreview.value = null
  if (boardId.value != null) store.clearDragPreview(boardId.value)
})
watch(() => nodes.value.map((node) => node.localId).join(','), () => {
  if (!selected.value.length) return
  const ids = new Set(nodes.value.map((node) => node.localId))
  const next = selected.value.filter((localId) => ids.has(localId))
  if (next.length !== selected.value.length) selected.value = next
})

onMounted(() => {
  window.addEventListener('keydown', onWindowKeyDown, true)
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
  window.removeEventListener('keydown', onWindowKeyDown, true)
  observer?.disconnect()
  if (dragPreview.value && boardId.value != null) store.clearDragPreview(boardId.value)
})
</script>

<template>
  <NodeViewWrapper ref="wrapper" class="board-block" :class="{ 'is-editing': editingActive }"
                  :contenteditable="false"
                  data-type="board" :data-board-id="boardId ?? undefined"
                  :data-editing="editingActive ? 'true' : null"
                  :style="editingActive ? { '--board-editing-color': editingColor } : undefined"
                  @pointerenter="pointerInside = true" @pointerleave="pointerInside = false">
    <span v-if="editingActive" class="board-block-editing-outline" aria-hidden="true" />
    <div class="board-block-head">
      <span class="board-block-title" :title="title">{{ title }}</span>
      <span v-if="editingActive" class="board-block-editing" :title="editingTitle"
            :data-editing-label="editingLabel">
        <span class="board-block-editing-avatars" aria-hidden="true">
          <span v-for="person in editingAvatars.visible" :key="person.id"
                class="board-block-editing-avatar">{{ person.initial }}</span>
          <span v-if="editingAvatars.more > 0" class="board-block-editing-more">+{{ editingAvatars.more }}</span>
        </span>
        <span class="board-block-editing-text">{{ editingLabel }}</span>
      </span>
      <span class="board-block-hint">{{ editable ? '双击进入画板' : '双击阅读画板' }}</span>
    </div>
    <div ref="canvasEl" class="board-block-canvas"
         :class="{ 'is-loading': !visible, 'is-interactive': editable }"
         :tabindex="editable ? -1 : undefined"
         @dblclick="enter" @pointerdown.capture="focusPreview">
      <p v-if="failed" class="board-block-error">画板加载失败</p>
      <BoardStage v-else-if="visible && boardId != null" ref="stageView" :nodes="nodes" :selected="selected"
                  :editable="editable" :embedded="true" tool="select" :scale="1" :pan="ZERO_PAN"
                  :grid-visible="false" :quick-create-visible="false" :show-size="false"
                  @update:selected="onSelection" @preview-drag="onPreviewDrag" @transform="onTransform"
                  @gesture-start="onGestureStart" @gesture-end="onGestureEnd" />
      <p v-else class="board-block-loading">画板加载中…</p>
    </div>
  </NodeViewWrapper>
</template>

<style scoped>
/* Editing presence (PRD board-editing-presence F-4): a 2px border inside the rounded card
   plus a 3px ~20% glow outside; neither changes the block's size nor takes pointer events. */
.board-block.is-editing {
  position: relative;
  border-color: var(--board-editing-color);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--board-editing-color) 20%, transparent);
  transition: box-shadow 160ms ease, border-color 160ms ease;
}
.board-block-editing-outline {
  position: absolute;
  inset: 0;
  z-index: 5;
  border: 2px solid var(--board-editing-color);
  border-radius: 10px;
  box-sizing: border-box;
  pointer-events: none;
}
/* The title gives up space first so the capsule and the hint stay readable (F-5). */
.board-block .board-block-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.board-block .board-block-hint {
  flex: none;
  margin-left: 0;
}
.board-block-editing {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  padding: 2px 8px;
  border-radius: 8px;
  color: #fff;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
  white-space: nowrap;
  background: var(--board-editing-color);
  box-shadow: 0 1px 3px rgba(31, 35, 41, 0.16);
}
.board-block-editing-avatars {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}
.board-block-editing-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.55);
  background: rgba(255, 255, 255, 0.24);
  color: #fff;
  font-size: 10px;
  font-weight: 600;
  line-height: 1;
}
.board-block-editing-more {
  color: #fff;
  font-size: 11px;
  font-weight: 600;
}
.board-block-editing-text {
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
