<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { api, ApiError, errorMessage } from '../api'
import { useSpaces } from '../stores/spaces'
import { useAuth } from '../stores/auth'
import type { Comment, CommentAnchor, PageDetail, PageReader, TextAnchor, TocHeading } from '../types'
import { SPACE_ROLE_LABEL } from '../types'
import { fullTime, PAGE_ICONS, relativeTime, toast } from '../utils'
import BlockEditor from '../editor/BlockEditor.vue'
import CommentPanel from '../components/CommentPanel.vue'
import HistoryPanel from '../components/HistoryPanel.vue'
import TocPanel from '../components/TocPanel.vue'
import { createPage } from '../components/treeActions'
import ImportDialog from '../components/ImportDialog.vue'
import { exportPageMarkdown, exportZip } from '../transfer/exporter'

const props = defineProps<{ spaceId: string; pageId: string }>()
const spaces = useSpaces()
const router = useRouter()
const route = useRoute()
const auth = useAuth()
const SAVE_DELAY = 800

const page = ref<PageDetail | null>(null)
const loadError = ref('')
const title = ref('')
const icon = ref('')
const content = ref('')
const headings = ref<TocHeading[]>([])
const activeHeading = ref(-1)
const scrollRef = ref<HTMLElement | null>(null)
const flashRect = ref<{ top: number; left: number; width: number; height: number } | null>(null)
const flashTick = ref(0)
let scrollFrame = 0
let flashTimer: ReturnType<typeof setTimeout> | undefined
const commentAnchors = ref<CommentAnchor[]>([])
const comments = ref<Comment[]>([])
const selectionAnchor = ref<TextAnchor | null>(null)
const selectionTop = ref<number | null>(null)
const hasAnchoredComments = computed(() => comments.value.some((comment) =>
  comment.anchorStart != null && comment.anchorEnd != null && !!comment.quote,
))
const hasFullTextComments = computed(() => comments.value.some((comment) =>
  comment.anchorStart == null && comment.anchorEnd == null && !comment.quote,
))
const hasDocumentContent = computed(() =>
  /<(?:img|table|video|audio|iframe)\b/i.test(content.value) ||
  content.value.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ').trim().length > 0,
)
const status = ref<'saved' | 'dirty' | 'saving' | 'error' | 'conflict'>('saved')
const panel = ref<'comments' | 'history' | null>(null)
const iconPicker = ref(false)
const editorRef = ref<InstanceType<typeof BlockEditor>>()
const transferMenu = ref(false)
const importOpen = ref(false)
const exporting = ref(false)
const hasChildren = computed(() => spaces.pages.some((p) => p.parentId === Number(props.pageId)))

/** Everyone whose open tab is currently heartbeating this page (including this user). */
const readers = ref<PageReader[]>([])
const otherReaders = computed(() => readers.value.filter((reader) => reader.id !== auth.user?.id))
let presenceTimer: ReturnType<typeof setInterval> | undefined

/**
 * Presence is best-effort: a failed beat must never interrupt reading or editing. Refreshing
 * on every beat also picks up people who just opened or closed the page.
 */
async function heartbeat() {
  if (document.visibilityState !== 'visible') return
  try {
    const data = await api.post<{ readers: PageReader[] }>(`/pages/${props.pageId}/presence`)
    readers.value = data.readers
  } catch {
    // Ignore: the next beat retries.
  }
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') void heartbeat()
}

function stopPresence() {
  clearInterval(presenceTimer)
  presenceTimer = undefined
  void api.del<{ ok: boolean }>(`/pages/${props.pageId}/presence`).catch(() => {})
}

function onCommentSelection(anchor: TextAnchor) {
  selectionAnchor.value = anchor
  panel.value = 'comments'
  void updateSelectionTop()
}

function onCommentClick(commentId: number) {
  const comment = comments.value.find((item) => item.id === commentId)
  if (!comment || comment.anchorStart == null || comment.anchorEnd == null || !comment.quote) return
  selectionAnchor.value = { start: comment.anchorStart, end: comment.anchorEnd, quote: comment.quote }
  panel.value = 'comments'
  void updateSelectionTop()
}

async function updateSelectionTop() {
  await nextTick()
  if (selectionAnchor.value) selectionTop.value = editorRef.value?.anchorTop(selectionAnchor.value) ?? null
}

function onCommentsLoaded(loadedComments: Comment[]) {
  comments.value = loadedComments
  commentAnchors.value = loadedComments.flatMap((comment) =>
    comment.anchorStart != null && comment.anchorEnd != null && comment.quote
      ? [{ id: comment.id, start: comment.anchorStart, end: comment.anchorEnd, quote: comment.quote }]
      : [],
  )
}

function selectCommentAnchor(anchor: TextAnchor) {
  editorRef.value?.focusAnchor(anchor)
}

function closeComments() {
  panel.value = null
  selectionAnchor.value = null
  selectionTop.value = null
}

function toggleComments() {
  if (panel.value === 'comments') closeComments()
  else if (hasAnchoredComments.value) panel.value = 'comments'
}

/** Exports this page as .md, or with its subpages as a .zip. Pending edits are saved first. */
async function exportPage(withChildren: boolean) {
  transferMenu.value = false
  if (!page.value || exporting.value) return
  exporting.value = true
  try {
    await save()
    if (withChildren) {
      const n = await exportZip(page.value.spaceId, page.value.id, title.value.trim() || '无标题', () => {})
      toast(`已导出 ${n} 个页面`)
    } else {
      await exportPageMarkdown(page.value.spaceId, page.value.id)
    }
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    exporting.value = false
  }
}

const canEdit = computed(() => !!page.value && page.value.myRole !== 'reader' && status.value !== 'conflict')
const statusText = computed(() => ({
  saved: page.value ? `已保存 · ${relativeTime(page.value.updatedAt)}` : '',
  dirty: '编辑中…',
  saving: '保存中…',
  error: '保存失败，稍后自动重试',
  conflict: '页面已被他人修改',
}[status.value]))

let timer: ReturnType<typeof setTimeout> | undefined
let inFlight: Promise<void> | null = null

async function load() {
  try {
    const data = await api.get<{ page: PageDetail }>(`/pages/${props.pageId}`)
    if (String(data.page.spaceId) !== props.spaceId) {
      router.replace({ name: 'page', params: { spaceId: data.page.spaceId, pageId: data.page.id } })
      return
    }
    page.value = data.page
    title.value = data.page.title
    icon.value = data.page.icon
    content.value = data.page.content
    refreshHeadings()
    commentAnchors.value = []
    try {
      const commentsData = await api.get<{ comments: Comment[] }>(`/pages/${props.pageId}/comments`)
      onCommentsLoaded(commentsData.comments)
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
    status.value = 'saved'
    document.title = `${data.page.title || '无标题'} · 知序`
    activeHeading.value = -1
    await nextTick()
    updateScrollState()
    void revealMentionFromRoute()
  } catch (e) {
    loadError.value = errorMessage(e)
  }
}

/** Drops the one-shot ?mention= marker without reloading the page. */
function clearMentionQuery() {
  if (!('mention' in route.query)) return
  const query = { ...route.query }
  delete query.mention
  void router.replace({ name: 'page', params: { spaceId: props.spaceId, pageId: props.pageId }, query })
}

/**
 * A notification link lands here with ?mention=<occurrence>. Wait for the editor to mount
 * (it is created in the child after the page data arrives), then scroll to the Nth mention
 * of the signed-in user and pulse it. If the passage was removed meanwhile, keep the page.
 */
async function revealMentionFromRoute() {
  const raw = route.query.mention
  if (typeof raw !== 'string') return
  const occurrence = Number(raw)
  clearMentionQuery()
  if (!Number.isInteger(occurrence) || occurrence < 0 || !auth.user) return
  for (let attempt = 0; attempt < 25; attempt++) {
    if (editorRef.value?.revealMention(auth.user.id, occurrence)) return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  toast('原文中的 @ 位置已不存在，可能内容已被修改')
}

watch(() => route.query.mention, () => {
  if (page.value) void revealMentionFromRoute()
})

function schedule() {
  if (!canEdit.value) return
  status.value = 'dirty'
  clearTimeout(timer)
  timer = setTimeout(save, SAVE_DELAY)
}

/** Saves the latest local state. Calls made while a save is running chain after it. */
async function save(): Promise<void> {
  clearTimeout(timer)
  if (inFlight) {
    await inFlight
    if (status.value === 'dirty' || status.value === 'error') return save()
    return
  }
  if (!page.value || (status.value !== 'dirty' && status.value !== 'error')) return
  const body = { title: title.value.trim(), icon: icon.value, content: content.value, revision: page.value.revision }
  status.value = 'saving'
  inFlight = (async () => {
    try {
      const res = await api.put<{ revision: number; updatedAt: string }>(`/pages/${props.pageId}`, body)
      page.value!.revision = res.revision
      page.value!.updatedAt = res.updatedAt
      // Edits typed while saving keep the page dirty and trigger another save.
      const changed = body.title !== title.value.trim() || body.icon !== icon.value || body.content !== content.value
      status.value = changed ? 'dirty' : 'saved'
      if (changed) timer = setTimeout(save, SAVE_DELAY)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        status.value = 'conflict'
      } else {
        status.value = 'error'
        toast(errorMessage(e), 'error')
        timer = setTimeout(save, 5000)
      }
    } finally {
      inFlight = null
    }
  })()
  await inFlight
}

function onTitle(e: Event) {
  title.value = (e.target as HTMLTextAreaElement).value.replace(/\n/g, '')
  spaces.patchPage(Number(props.pageId), { title: title.value.trim() })
  schedule()
}

function onTitleKey(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    editorRef.value?.focusEnd()
  }
}

function chooseIcon(value: string) {
  icon.value = value
  iconPicker.value = false
  spaces.patchPage(Number(props.pageId), { icon: value })
  schedule()
}

function onContent(html: string) {
  content.value = html
  refreshHeadings()
  schedule()
}

function refreshHeadings() {
  const doc = new DOMParser().parseFromString(content.value, 'text/html')
  const els = Array.from(doc.querySelectorAll('h1, h2, h3'))
  headings.value = els
    .map((el, i) => ({ level: Number(el.tagName[1]), text: (el.textContent || '').trim(), index: i }))
    .filter((h) => h.text)
  if (activeHeading.value >= headings.value.length) activeHeading.value = -1
}

/** Tracks the chapter under the reading line and how far the article has been scrolled. */
function updateScrollState() {
  const scroll = scrollRef.value
  if (!scroll) return
  const container = scroll.querySelector('.doc-body')
  if (!container) {
    activeHeading.value = -1
    return
  }
  const line = scroll.getBoundingClientRect().top + 96
  let current = -1
  container.querySelectorAll('h1, h2, h3').forEach((el, i) => {
    if (!(el as HTMLElement).clientHeight) return // folded away
    if (el.getBoundingClientRect().top <= line) current = i
  })
  activeHeading.value = current
}

function onPageScroll() {
  updateSelectionTop()
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0
    updateScrollState()
  })
}

async function jumpToHeading(index: number) {
  activeHeading.value = index
  editorRef.value?.revealHeading(index)
  await nextTick()
  const container = scrollRef.value?.querySelector('.doc-body')
  if (!container) return
  const els = container.querySelectorAll('h1, h2, h3')
  const target = els[index] as HTMLElement | undefined
  if (!target) return
  target.scrollIntoView({ behavior: 'smooth', block: 'start' })
  flashHeading(target)
}

/**
 * Briefly tints the target heading so the eye lands on the right one after a jump.
 * Tiptap re-renders heading nodes, so the highlight is drawn as an overlay on top of the
 * scrolling article instead of by mutating the editor DOM.
 */
function flashHeading(target: HTMLElement) {
  const scroll = scrollRef.value
  if (!scroll) return
  const rect = target.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const box = scroll.getBoundingClientRect()
  flashRect.value = {
    top: rect.top - box.top + scroll.scrollTop - 2,
    left: rect.left - box.left + scroll.scrollLeft - 6,
    width: rect.width + 12,
    height: rect.height + 4,
  }
  flashTick.value++
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    flashRect.value = null
  }, 2000)
}

async function savePendingVersion(): Promise<number> {
  await save()
  if (status.value === 'conflict') throw new Error('页面已被他人修改，请先加载最新内容')
  if (status.value === 'error') throw new Error('当前修改未能保存，请稍后重试')
  return page.value?.revision ?? 0
}

async function toggleHistory() {
  if (panel.value === 'history') {
    panel.value = null
    return
  }
  await save()
  panel.value = 'history'
}

function onVersionConflict() {
  status.value = 'conflict'
}

async function toggleFavorite() {
  if (!page.value) return
  try {
    const res = page.value.favorite
      ? await api.del<{ favorite: boolean }>(`/pages/${props.pageId}/favorite`)
      : await api.put<{ favorite: boolean }>(`/pages/${props.pageId}/favorite`)
    page.value.favorite = res.favorite
    toast(res.favorite ? '已收藏' : '已取消收藏')
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

async function onRestored() {
  panel.value = null
  await load()
  await spaces.loadTree(Number(props.spaceId))
  toast('已恢复到该版本')
}

function copyLink() {
  navigator.clipboard?.writeText(location.href).then(() => toast('链接已复制'), () => toast('复制失败', 'error'))
}

function beforeUnload(e: BeforeUnloadEvent) {
  if (status.value === 'dirty' || status.value === 'saving' || status.value === 'error') {
    save()
    e.preventDefault()
  }
}

onMounted(() => {
  load()
  window.addEventListener('beforeunload', beforeUnload)
  document.addEventListener('visibilitychange', onVisibilityChange)
  void heartbeat()
  presenceTimer = setInterval(() => void heartbeat(), 10_000)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  stopPresence()
  clearTimeout(timer)
  clearTimeout(flashTimer)
  if (scrollFrame) cancelAnimationFrame(scrollFrame)
  document.title = '知序 · 团队知识库'
})
onBeforeRouteLeave(async () => {
  await save()
  return true
})
</script>

<template>
  <div v-if="loadError" class="page-scroll"><p class="empty">{{ loadError }}</p></div>
  <div v-else-if="page" class="page-layout">
    <div class="page-main">
      <header class="page-header">
        <nav class="breadcrumb ellipsis">
          <RouterLink :to="{ name: 'space', params: { spaceId: page.spaceId } }">{{ page.spaceIcon }} {{ page.spaceName }}</RouterLink>
          <template v-for="a in page.ancestors" :key="a.id">
            <span class="crumb-sep">&gt;</span>
            <RouterLink :to="{ name: 'page', params: { spaceId: page.spaceId, pageId: a.id } }">{{ a.title || '无标题' }}</RouterLink>
          </template>
          <span class="crumb-sep">&gt;</span><span>{{ title || '无标题' }}</span>
        </nav>
        <div class="header-actions">
          <span class="save-status" :class="status" :title="fullTime(page.updatedAt)">{{ statusText }}</span>
          <span v-if="page.myRole === 'reader'" class="badge">{{ SPACE_ROLE_LABEL.reader }}</span>
          <button class="icon-btn" :title="page.favorite ? '取消收藏' : '收藏'" @click="toggleFavorite">{{ page.favorite ? '⭐' : '☆' }}</button>
          <button class="icon-btn" title="复制链接" @click="copyLink">🔗</button>
          <button class="icon-btn" :class="{ on: panel === 'comments' }" title="评论" @click="toggleComments">💬</button>
          <button v-if="page.myRole !== 'reader'" class="icon-btn" :class="{ on: panel === 'history' }" title="历史版本" @click="toggleHistory">🕘</button>
          <div class="menu-anchor">
            <button v-if="page.myRole !== 'reader'" class="icon-btn" :class="{ on: transferMenu }" title="导入 / 导出" :disabled="exporting"
                    @click="transferMenu = !transferMenu">{{ exporting ? '⏳' : '⇅' }}</button>
            <div v-if="transferMenu" class="menu-popover" @mouseleave="transferMenu = false">
              <button v-if="page.myRole !== 'reader'" @click="exportPage(false)">导出为 Markdown（.md）</button>
              <button v-if="hasChildren && page.myRole !== 'reader'" @click="exportPage(true)">导出本页及子页面（.zip）</button>
              <button v-if="page.myRole !== 'reader'" @click="transferMenu = false; importOpen = true">导入 Markdown 为子页面</button>
            </div>
          </div>
          <button v-if="page.myRole !== 'reader'" class="btn small" @click="createPage(router, page.spaceId, page.id)">＋ 子页面</button>
        </div>
      </header>

      <div v-if="status === 'conflict'" class="conflict-bar">
        其他人在你编辑期间修改了这个页面，你最近的修改没有保存。
        <button class="btn small" @click="load">加载最新内容</button>
      </div>

      <div class="page-body">
        <TocPanel :headings="headings" :active-index="activeHeading" @jump="jumpToHeading" />
        <div ref="scrollRef" class="page-scroll" @scroll="onPageScroll">
        <div v-if="flashRect" :key="flashTick" class="toc-flash-overlay"
             :style="{ top: flashRect.top + 'px', left: flashRect.left + 'px', width: flashRect.width + 'px', height: flashRect.height + 'px' }" />
        <article class="doc">
          <div class="doc-icon-row">
            <button class="doc-icon" :class="{ empty: !icon }" :disabled="!canEdit" @click="iconPicker = !iconPicker">
              {{ icon || (canEdit ? '＋ 添加图标' : '') }}
            </button>
            <div v-if="iconPicker" class="icon-popover">
              <button v-for="i in PAGE_ICONS" :key="i" class="icon-choice" @click="chooseIcon(i)">{{ i }}</button>
              <button class="btn small ghost" @click="chooseIcon('')">移除</button>
            </div>
          </div>
          <textarea class="doc-title-input" :value="title" :readonly="!canEdit" rows="1" maxlength="240"
                    placeholder="无标题" @input="onTitle" @keydown="onTitleKey" />
          <p class="doc-meta muted tiny">{{ page.createdBy }} 创建于 {{ fullTime(page.createdAt) }} · {{ page.updatedBy }} 最后编辑</p>
          <p v-if="otherReaders.length" class="doc-presence">
            <span class="presence-dot" aria-hidden="true"></span>
            <span>{{ otherReaders.length }} 人正在阅读</span>
            <span v-for="reader in otherReaders" :key="reader.id" class="presence-reader"
                  :title="reader.department ? `${reader.name} · ${reader.department}` : reader.name">
              <span class="avatar tiny" aria-hidden="true">{{ reader.name.slice(0, 1) }}</span>{{ reader.name }}
            </span>
          </p>
          <BlockEditor ref="editorRef" :content="content" :editable="canEdit" :space-id="page.spaceId" :current-user-id="auth.user?.id" :comment-anchors="commentAnchors"
                       @update="onContent" @comment-selection="onCommentSelection" @comment-click="onCommentClick" />
          <CommentPanel v-if="hasDocumentContent || hasFullTextComments" mode="section" :page-id="page.id" :can-moderate="page.myRole === 'admin'" :anchor="null" :comments="comments"
                        @comments-loaded="onCommentsLoaded" @select-anchor="selectCommentAnchor" />
        </article>
        </div>
      </div>
    </div>
    <CommentPanel v-if="panel === 'comments' && (hasAnchoredComments || selectionAnchor)" mode="anchor" :page-id="page.id" :can-moderate="page.myRole === 'admin'" :anchor="selectionAnchor" :anchor-top="selectionTop" :comments="comments"
                  @close="closeComments" @comments-loaded="onCommentsLoaded" @anchor-created="selectionAnchor = null"
                  @select-anchor="selectCommentAnchor" />
    <HistoryPanel v-if="panel === 'history'" :page-id="page.id" :can-restore="canEdit" :save-pending="savePendingVersion"
                  @close="panel = null" @restored="onRestored" @conflict="onVersionConflict" />
    <ImportDialog v-if="importOpen" :space-id="page.spaceId" :parent="{ id: page.id, title }" @close="importOpen = false" />
  </div>
</template>
