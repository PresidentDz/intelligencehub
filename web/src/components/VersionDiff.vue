<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { articleDiff, type DiffBlock } from '../editor/articleDiff'
import { LINK_TITLE_CLICK_MISSING_MESSAGE } from '../editor/linkEdit'
import type { TitleLinkContext } from '../editor/linkHeadings'
import {
  classifyLinkOpenTarget,
  createLinkGesture,
  linkPlatformFromNavigator,
  markLinkGestureMoved,
  shouldOpenLinkOnClick,
  type LinkGesture,
} from '../editor/linkOpen'
import { toast } from '../utils'

const props = defineProps<{
  oldHtml: string
  newHtml: string
  oldLabel: string
  newLabel: string
  oldTitle?: string
  newTitle?: string
  /** Live title-link context of the current article (PRD v3.2 5.5). */
  titleLinkContext?: TitleLinkContext | null
}>()
const emit = defineEmits<{ linkHeading: [slug: string] }>()

const CONTEXT = 3
const expandedRuns = ref<Set<number>>(new Set())

const diff = computed(() => articleDiff(props.oldHtml, props.newHtml))
const titleChanged = computed(() => (props.oldTitle ?? '') !== (props.newTitle ?? ''))

type Row =
  | { type: 'block'; block: DiffBlock }
  | { type: 'gap'; count: number; run: number }

const rows = computed<Row[]>(() => {
  const out: Row[] = []
  let index = 0
  let run = 0
  while (index < diff.value.blocks.length) {
    const first = diff.value.blocks[index]
    if (first.kind !== 'same') {
      out.push({ type: 'block', block: first })
      index++
      continue
    }
    let end = index
    while (end < diff.value.blocks.length && diff.value.blocks[end].kind === 'same') end++
    const count = end - index
    if (count <= CONTEXT * 2 + 1 || expandedRuns.value.has(run)) {
      for (let i = index; i < end; i++) out.push({ type: 'block', block: diff.value.blocks[i] })
    } else {
      for (let i = index; i < index + CONTEXT; i++) out.push({ type: 'block', block: diff.value.blocks[i] })
      out.push({ type: 'gap', count: count - CONTEXT * 2, run })
      for (let i = end - CONTEXT; i < end; i++) out.push({ type: 'block', block: diff.value.blocks[i] })
    }
    run++
    index = end
  }
  return out
})

function expand(run: number) {
  const next = new Set(expandedRuns.value)
  next.add(run)
  expandedRuns.value = next
}

// --- Read-only link clicks (PRD v3.2 D-11/5.5) ------------------------------------------
// The diff blocks are raw v-html anchors (`target="_blank"`). Title-form links must never
// open a new tab: every click on them is prevented and, only for a real plain click,
// resolved against the live article's headings. HTTP(S) keeps its native new-tab
// behaviour; mailto hands off to the system; all other stored addresses are blocked.

const diffBody = ref<HTMLElement | null>(null)
let diffGesture: LinkGesture | null = null
let diffGestureAnchor: HTMLAnchorElement | null = null
let diffGestureWindow: Window | null = null
let diffMoveListener: ((event: PointerEvent) => void) | null = null
let diffUpListener: ((event: PointerEvent) => void) | null = null
let diffCancelListener: ((event: PointerEvent) => void) | null = null
let diffWheelListener: (() => void) | null = null

function anchorFromEvent(root: HTMLElement | null, target: EventTarget | null): HTMLAnchorElement | null {
  const element = target instanceof Element
    ? target
    : target instanceof Node
      ? target.parentElement
      : null
  const anchor = element?.closest<HTMLAnchorElement>('a[href]') ?? null
  if (!anchor || !root || !root.contains(anchor)) return null
  return anchor
}

function anchorAtPoint(root: HTMLElement, anchor: HTMLAnchorElement, x: number, y: number): boolean {
  const element = root.ownerDocument.elementFromPoint?.(x, y)
  if (!element || !root.contains(element)) return false
  return element.closest?.('a[href]') === anchor
}

function currentLinkPlatform() {
  return linkPlatformFromNavigator(typeof navigator === 'undefined' ? undefined : navigator)
}

function stopDiffGestureTracking(): void {
  if (diffGestureWindow) {
    if (diffMoveListener) diffGestureWindow.removeEventListener('pointermove', diffMoveListener, true)
    if (diffUpListener) diffGestureWindow.removeEventListener('pointerup', diffUpListener, true)
    if (diffCancelListener) diffGestureWindow.removeEventListener('pointercancel', diffCancelListener, true)
    if (diffWheelListener) diffGestureWindow.removeEventListener('wheel', diffWheelListener, true)
  }
  diffGestureWindow = null
  diffMoveListener = null
  diffUpListener = null
  diffCancelListener = null
  diffWheelListener = null
}

function resetDiffGesture(): void {
  stopDiffGestureTracking()
  diffGesture = null
  diffGestureAnchor = null
}

function onDiffPointerDown(event: PointerEvent): void {
  resetDiffGesture()
  if (event.button !== 0) return
  const root = diffBody.value
  const anchor = anchorFromEvent(root, event.target)
  if (!anchor || !root) return
  diffGestureAnchor = anchor
  diffGesture = createLinkGesture({
    pointerId: event.pointerId,
    pointerType: event.pointerType || 'mouse',
    button: event.button,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
    selectionNonEmpty: false,
    crossLinkSelectionBlocked: false,
    popupOpen: false,
    onLink: true,
    platform: currentLinkPlatform(),
  })
  const win = root.ownerDocument.defaultView ?? window
  diffMoveListener = (moveEvent: PointerEvent) => {
    if (!diffGesture || moveEvent.pointerId !== diffGesture.pointerId) return
    diffGesture = markLinkGestureMoved(diffGesture, moveEvent.clientX, moveEvent.clientY)
    if (moveEvent.buttons === 0) {
      diffGesture = { ...diffGesture, cancelled: true }
      return
    }
    if (!diffGesture.leftLink && (!anchor.isConnected || !anchorAtPoint(root, anchor, moveEvent.clientX, moveEvent.clientY))) {
      diffGesture = { ...diffGesture, leftLink: true }
    }
  }
  diffUpListener = (upEvent: PointerEvent) => {
    if (!diffGesture || upEvent.pointerId !== diffGesture.pointerId) return
    const gesture = markLinkGestureMoved(diffGesture, upEvent.clientX, upEvent.clientY)
    const onLink = anchorAtPoint(root, anchor, upEvent.clientX, upEvent.clientY)
    diffGesture = {
      ...gesture,
      endedOnLink: onLink && upEvent.button === 0,
      leftLink: gesture.leftLink || !onLink,
    }
    stopDiffGestureTracking()
  }
  diffCancelListener = (cancelEvent: PointerEvent) => {
    if (!diffGesture || cancelEvent.pointerId !== diffGesture.pointerId) return
    diffGesture = { ...diffGesture, cancelled: true }
    stopDiffGestureTracking()
  }
  diffWheelListener = () => {
    if (diffGesture) diffGesture = { ...diffGesture, cancelled: true }
  }
  diffGestureWindow = win
  win.addEventListener('pointermove', diffMoveListener, true)
  win.addEventListener('pointerup', diffUpListener, true)
  win.addEventListener('pointercancel', diffCancelListener, true)
  win.addEventListener('wheel', diffWheelListener, { capture: true, passive: true })
}

function onDiffContextMenu(): void {
  if (diffGesture) diffGesture = { ...diffGesture, cancelled: true }
}

function delegateMailtoLink(url: string): void {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

function onDiffClick(event: MouseEvent): void {
  const anchor = anchorFromEvent(diffBody.value, event.target)
  const gesture = diffGesture
  const gestureAnchor = diffGestureAnchor
  resetDiffGesture()
  if (!anchor) return
  const href = anchor.getAttribute('href') ?? ''
  const target = classifyLinkOpenTarget(href, props.titleLinkContext)
  if (target.kind === 'http') return // keep the native target=_blank new-tab behaviour
  // Title-form links, mailto and every other stored address must never trigger the
  // native anchor action, including modifier clicks, long presses and detail > 1.
  event.preventDefault()
  if (target.kind === 'blocked') return
  const valid = gestureAnchor === anchor && shouldOpenLinkOnClick(gesture, {
    button: event.button,
    detail: event.detail,
    time: event.timeStamp,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    editable: false,
    selectionNonEmpty: false,
  }, { allowPlatformModifier: false })
  if (target.kind === 'title-hit') {
    if (valid) emit('linkHeading', target.slug)
    return
  }
  if (target.kind === 'title-miss') {
    if (valid) toast(LINK_TITLE_CLICK_MISSING_MESSAGE, 'error')
    return
  }
  if (target.kind === 'mailto' && valid) delegateMailtoLink(target.value)
}

/** Middle clicks on non-HTTP links must not open a native new tab either. */
function onDiffAuxClick(event: MouseEvent): void {
  const anchor = anchorFromEvent(diffBody.value, event.target)
  resetDiffGesture()
  if (!anchor) return
  const href = anchor.getAttribute('href') ?? ''
  if (classifyLinkOpenTarget(href, props.titleLinkContext).kind !== 'http') event.preventDefault()
}

onBeforeUnmount(() => resetDiffGesture())
</script>

<template>
  <div class="version-diff">
    <div class="version-diff-legend">
      <span class="diff-chip removed">− {{ oldLabel }}</span>
      <span class="diff-chip added">+ {{ newLabel }}</span>
      <span class="diff-summary">
        {{ titleChanged ? '标题已修改 · ' : '' }}{{ diff.added === 0 && diff.removed === 0 ? '正文一致' : `+${diff.added} 段 / −${diff.removed} 段` }}
      </span>
    </div>
    <div v-if="titleChanged" class="diff-title-change">
      <span class="diff-title-label">标题</span>
      <del>{{ oldTitle || '无标题' }}</del>
      <span class="diff-title-arrow">→</span>
      <ins>{{ newTitle || '无标题' }}</ins>
    </div>
    <div ref="diffBody" class="doc-body version-diff-body"
         @pointerdown="onDiffPointerDown" @click="onDiffClick" @auxclick="onDiffAuxClick" @contextmenu="onDiffContextMenu">
      <template v-for="(row, index) in rows" :key="index">
        <button v-if="row.type === 'gap'" class="diff-context-gap" @click="expand(row.run)">
          ⋯ 展开 {{ row.count }} 个未修改段落
        </button>
        <div v-else class="diff-block" :class="`diff-${row.block.kind}`" :data-sign="row.block.kind === 'added' ? '+' : row.block.kind === 'removed' ? '−' : ''">
          <div class="diff-block-content" v-html="row.block.html" />
        </div>
      </template>
    </div>
  </div>
</template>
