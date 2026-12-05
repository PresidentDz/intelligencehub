<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, nextTick, watch } from 'vue'
import { api, errorMessage } from '../api'
import { sameTextAnchor } from '../commentAnchors'
import { commentDraftKey, listCommentDrafts } from '../commentDrafts'
import { useAuth } from '../stores/auth'
import type { Comment, DirectoryUser, TextAnchor } from '../types'
import { fullTime, mentionParts, relativeTime, toast } from '../utils'
import MentionTextarea from './MentionTextarea.vue'
import SelectionCommentDraft from './SelectionCommentDraft.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  mode: 'anchor' | 'section'
  pageId: number
  canModerate: boolean
  anchor: TextAnchor | null
  anchorTop?: number | null
  resolveAnchorTop?: (anchor: TextAnchor) => number | null
  comments: Comment[]
  activeComment?: { id: number; request: number } | null
}>()
const emit = defineEmits<{
  close: []
  commentsLoaded: [comments: Comment[]]
  anchorCreated: [anchor: TextAnchor]
  selectAnchor: [anchor: TextAnchor]
  activateComment: [commentId: number]
  deactivateComment: []
  draftsChanged: [anchors: TextAnchor[]]
  activeDraftChanged: [anchor: TextAnchor | null]
  scrollExtent: [bottom: number | null]
  revealCard: [delta: number]
  requestScrollAlignment: []
}>()
const auth = useAuth()
const comments = ref<Comment[]>(props.comments)
const body = ref('')
const busy = ref(false)
const editingId = ref<number | null>(null)
const replyingToId = ref<number | null>(null)
const editBody = ref('')
const mentionUsers = ref<DirectoryUser[]>([])
const mentionQuery = ref('')
const mentionStart = ref(-1)
const mentionEnd = ref(-1)
const mentionIndex = ref(0)
const textarea = ref<InstanceType<typeof MentionTextarea>>()
const selectedMentions = ref<DirectoryUser[]>([])
const editMentions = ref<DirectoryUser[]>([])
const mentionTarget = ref<'new' | 'edit'>('new')
const commentPositions = ref<{ comment: Comment; top: number }[]>([])
const moduleRoot = ref<HTMLElement>()
const panelBody = ref<HTMLElement>()
const draftAnchors = ref<TextAnchor[]>(props.mode === 'anchor'
  ? listCommentDrafts(props.pageId).map((item) => item.anchor)
  : [])
const draftPositions = ref<Record<string, number>>({})
const trackHeight = ref(0)
const activeDraftKey = ref<string | null>(null)
const autoFocusDraftKey = ref<string | null>(null)
const activeCardKey = computed(() => activeDraftKey.value
  ?? (props.activeComment ? `comment:${props.activeComment.id}` : null))
watch(activeDraftKey, (key) => {
  const anchor = key
    ? draftAnchors.value.find((item) => draftKey(item) === key)
    : null
  emit('activeDraftChanged', anchor ? { ...anchor } : null)
})
const showMentionMenu = computed(() => mentionStart.value >= 0 && mentionUsers.value.length > 0)
const visibleComments = computed(() => comments.value.filter((comment) => props.mode === 'anchor'
  ? comment.anchorStart != null && comment.anchorEnd != null && !!comment.quote
  : comment.anchorStart == null && comment.anchorEnd == null && !comment.quote))
function threadCount(comment: Comment): number {
  return 1 + (comment.replies ?? []).reduce((total, reply) => total + threadCount(reply), 0)
}
const visibleCommentCount = computed(() => visibleComments.value.reduce((total, comment) => total + threadCount(comment), 0))
const replyingTo = computed(() => replyingToId.value == null ? null : findComment(comments.value, replyingToId.value))
const ANCHORED_GAP = 16
const SAME_LINE_TOLERANCE = 4
const TRACK_BOTTOM_PADDING = 52
const LAYOUT_EPSILON = 1e-6
const draftHasContent = new Map<string, boolean>()
let mentionTimer: ReturnType<typeof setTimeout> | undefined
let mentionRequest = 0
let scrollContainer: HTMLElement | null = null
let editorObserver: MutationObserver | undefined
let layoutObserver: ResizeObserver | undefined
let layoutFrame = 0
let layoutRequest = 0
let activeLayoutPinned = false
let layoutRestoreTarget: number | null = null
let layoutRestoreOffset = 0
/** A click asks PageView to keep the clicked card at its on-screen position as it pins. */
let revealActiveCard = false
/** Viewport top of the clicked card before it is pinned to its anchor line. */
let revealCardTop = 0
const observedLayouts = new Set<Element>()

function sameAnchor(left: TextAnchor | null, right: TextAnchor | null): boolean {
  return sameTextAnchor(left, right)
}

function commentTextAnchor(comment: Comment): TextAnchor {
  return {
    scope: comment.anchorScope === 'title' ? 'title' : 'body',
    start: comment.anchorStart ?? 0,
    end: comment.anchorEnd ?? 0,
    quote: comment.quote ?? '',
  }
}

function anchorDocumentOrder(anchor: Pick<TextAnchor, 'scope' | 'start' | 'end'>): [number, number, number] {
  return [anchor.scope === 'title' ? 0 : 1, anchor.start, anchor.end]
}

function compareAnchorOrder(
  left: Pick<TextAnchor, 'scope' | 'start' | 'end'>,
  right: Pick<TextAnchor, 'scope' | 'start' | 'end'>,
): number {
  const a = anchorDocumentOrder(left)
  const b = anchorDocumentOrder(right)
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

function draftKey(anchor: TextAnchor): string {
  return commentDraftKey(props.pageId, anchor)
}

function activateCommentCard(event: MouseEvent, commentId: number): void {
  if (props.mode !== 'anchor') return
  const target = event.target
  if (target instanceof Element && target.closest('.comment-actions')) return
  const cardTop = event.currentTarget instanceof HTMLElement
    ? event.currentTarget.getBoundingClientRect().top
    : undefined
  requestCommentCard(commentId, cardTop)
}

function activateCommentCardById(commentId: number): void {
  if (props.mode !== 'anchor') return
  const card = moduleRoot.value?.querySelector<HTMLElement>(
    `.comment-module-card[data-comment-id="${commentId}"]`,
  )
  requestCommentCard(commentId, card?.getBoundingClientRect().top)
}

function requestCommentCard(commentId: number, cardTop?: number): void {
  activeDraftKey.value = null
  // Rebuild the alignment on every explicit click. Reusing a previous "already aligned"
  // flag can leave the card at its natural track position after the page has been
  // scrolled to the article end and back.
  if (cardTop != null) revealCardTop = cardTop
  revealActiveCard = true
  pinActiveLayout()
  schedulePositionUpdate()
  emit('activateComment', commentId)
}

function removeDraftAnchor(anchor: TextAnchor): void {
  const key = draftKey(anchor)
  draftAnchors.value = draftAnchors.value.filter((item) => draftKey(item) !== key)
  draftHasContent.delete(key)
  if (activeDraftKey.value === key) activeDraftKey.value = null
  const next = { ...draftPositions.value }
  delete next[key]
  draftPositions.value = next
  schedulePositionUpdate()
}

/** Drop drafts the user never typed into once their selection is cleared. */
function removeEmptyDrafts(): void {
  for (const anchor of [...draftAnchors.value]) {
    if (draftHasContent.get(draftKey(anchor)) === false) removeDraftAnchor(anchor)
  }
}

function ensureDraftAnchor(anchor: TextAnchor): void {
  const index = draftAnchors.value.findIndex((item) => sameAnchor(item, anchor))
  if (index >= 0) {
    if (draftAnchors.value[index].quote !== anchor.quote) {
      draftAnchors.value.splice(index, 1, anchor)
    }
    return
  }
  draftAnchors.value.push(anchor)
}

function activateDraft(anchor: TextAnchor, reveal = false): void {
  const key = draftKey(anchor)
  const alreadyAligned = activeDraftKey.value === key
    && activeLayoutPinned
    && layoutRestoreOffset <= LAYOUT_EPSILON
  if (reveal && !alreadyAligned) {
    const element = moduleRoot.value?.querySelector<HTMLElement>(
      `.comment-draft-form[data-draft-key="${CSS.escape(key)}"]`,
    )
    if (element) revealCardTop = element.getBoundingClientRect().top
    revealActiveCard = true
  }
  if (props.activeComment) emit('deactivateComment')
  const previousKey = activeDraftKey.value
  if (previousKey && previousKey !== key && draftHasContent.get(previousKey) === false) {
    const previous = draftAnchors.value.find((item) => draftKey(item) === previousKey)
    if (previous) removeDraftAnchor(previous)
  }
  activeDraftKey.value = key
  if (!alreadyAligned) pinActiveLayout()
  // Re-clicking the same draft keeps activeDraftKey unchanged, so relying on the
  // watcher would leave revealActiveCard unconsumed and the page would not move.
  schedulePositionUpdate()
}

function onDraftStateChange(anchor: TextAnchor, empty: boolean): void {
  const key = draftKey(anchor)
  draftHasContent.set(key, !empty)
  if (empty && key !== activeDraftKey.value) removeDraftAnchor(anchor)
}

async function onDraftCreated(anchor: TextAnchor): Promise<void> {
  removeDraftAnchor(anchor)
  emit('anchorCreated', anchor)
  if (props.mode === 'anchor') {
    try {
      await load()
    } catch (e) {
      toast(errorMessage(e), 'error')
    }
  }
}

async function updatePositions() {
  const request = ++layoutRequest
  await nextTick()
  if (request !== layoutRequest) {
    schedulePositionUpdate()
    return
  }
  const bodyElement = panelBody.value
  if (!scrollContainer || !bodyElement) return
  if (props.mode === 'section') {
    commentPositions.value = visibleComments.value.map((comment) => ({ comment, top: 0 }))
    return
  }
  const container = scrollContainer
  const bodyRect = bodyElement.getBoundingClientRect()
  const previousTops = new Map(commentPositions.value.map((position) => [position.comment.id, position.top]))
  const previousDraftTops = draftPositions.value
  const anchored = visibleComments.value.map((comment, order) => {
    const anchor = commentTextAnchor(comment)
    const target = container.querySelector<HTMLElement>(`.doc-body [data-comment-id="${comment.id}"]`)
    const top = props.resolveAnchorTop
      ? props.resolveAnchorTop(anchor)
      : target?.getBoundingClientRect().top ?? null
    return {
      comment,
      anchor,
      order,
      desiredTop: top == null
        ? Number.POSITIVE_INFINITY
        : top - bodyRect.top,
    }
  })
  const draftItems = draftAnchors.value.map((anchor, order) => {
    const top = props.resolveAnchorTop?.(anchor)
      ?? (sameAnchor(anchor, props.anchor) ? props.anchorTop : null)
    return {
      anchor,
      order,
      desiredTop: top == null
        ? Number.POSITIVE_INFINITY
        : top - bodyRect.top,
    }
  })
  commentPositions.value = anchored.map((item) => ({
    comment: item.comment,
    top: previousTops.get(item.comment.id) ?? (Number.isFinite(item.desiredTop) ? item.desiredTop : 0),
  }))
  draftPositions.value = Object.fromEntries(draftItems.map((item) => [
    draftKey(item.anchor),
    previousDraftTops[draftKey(item.anchor)] ?? (Number.isFinite(item.desiredTop) ? item.desiredTop : 0),
  ]))

  await nextTick()
  if (request !== layoutRequest) {
    schedulePositionUpdate()
    return
  }
  const heights = new Map<number, number>()
  bodyElement.querySelectorAll<HTMLElement>('.comment-module-card[data-comment-id]').forEach((element) => {
    heights.set(Number(element.dataset.commentId), element.offsetHeight)
  })
  const draftHeights = new Map<string, number>()
  bodyElement.querySelectorAll<HTMLElement>('.comment-draft-form[data-draft-key]').forEach((element) => {
    if (element.dataset.draftKey) draftHeights.set(element.dataset.draftKey, element.offsetHeight)
  })
  const blocks: {
    key: string
    comment?: Comment
    draft?: TextAnchor
    anchor: TextAnchor
    desiredTop: number
    height: number
    order: number
    top: number
  }[] = [
    ...anchored.map((item) => ({
      key: `comment:${item.comment.id}`,
      comment: item.comment,
      anchor: item.anchor,
      desiredTop: item.desiredTop,
      height: heights.get(item.comment.id) ?? 0,
      order: item.order * 2,
      top: 0,
    })),
    ...draftItems.map((item) => ({
      key: draftKey(item.anchor),
      draft: item.anchor,
      anchor: item.anchor,
      desiredTop: item.desiredTop,
      height: draftHeights.get(draftKey(item.anchor)) ?? 0,
      order: item.order * 2,
      top: 0,
    })),
  ]
  blocks.sort((a, b) => Number(!Number.isFinite(a.desiredTop)) - Number(!Number.isFinite(b.desiredTop))
    || (Number.isFinite(a.desiredTop) && Number.isFinite(b.desiredTop)
      && Math.abs(a.desiredTop - b.desiredTop) >= SAME_LINE_TOLERANCE
      ? a.desiredTop - b.desiredTop
      : 0)
    || compareAnchorOrder(a.anchor, b.anchor)
    || Number(!!a.draft) - Number(!!b.draft)
    || a.order - b.order)
  let naturalCursor = Number.NEGATIVE_INFINITY
  for (const block of blocks) {
    block.top = Number.isFinite(block.desiredTop)
      ? Math.max(block.desiredTop, naturalCursor)
      : Number.isFinite(naturalCursor) ? naturalCursor : 0
    naturalCursor = block.top + block.height + ANCHORED_GAP
  }
  const activeKey = activeCardKey.value
  const activeBlock = activeLayoutPinned
    ? blocks.find((block) => block.key === activeKey && Number.isFinite(block.desiredTop))
    : undefined
  if (activeBlock) {
    if (layoutRestoreTarget == null) {
      layoutRestoreTarget = activeBlock.top - activeBlock.desiredTop
    }
    if (layoutRestoreTarget > 0) {
      layoutRestoreOffset = Math.min(layoutRestoreTarget, Math.max(0, layoutRestoreOffset))
      if (Math.abs(layoutRestoreTarget - layoutRestoreOffset) < LAYOUT_EPSILON) {
        layoutRestoreOffset = layoutRestoreTarget
      }
    }
    const shift = activeBlock.desiredTop - activeBlock.top + layoutRestoreOffset
    for (const block of blocks) block.top += shift
    // Keep the natural track height while the active card is lifted. The displaced range
    // is driven by the page's single scrollbar, so changing the track here would resize
    // the page under the pointer and make the article jump during reset.
  }
  const naturalBottom = blocks.length
    ? bodyRect.top + naturalCursor - ANCHORED_GAP
    : 0
  trackHeight.value = Math.max(80, Number.isFinite(naturalCursor)
    ? naturalCursor - ANCHORED_GAP + TRACK_BOTTOM_PADDING
    : 80)
  if (request !== layoutRequest) return
  commentPositions.value = blocks.flatMap((block) => block.comment
    ? [{ comment: block.comment, top: block.top }]
    : [])
  draftPositions.value = Object.fromEntries(blocks.flatMap((block) => block.draft
    ? [[draftKey(block.draft), block.top]]
    : []))
  await nextTick()
  if (request === layoutRequest) {
    if (revealActiveCard) {
      revealActiveCard = false
      const card = bodyElement.querySelector<HTMLElement>(
        '.comment-module-card.comment-active, .comment-draft-form.active',
      )
      if (card) {
        // The pin lifts the clicked card onto its anchor line. Move the page by the
        // same displacement so the card stays where the user clicked and the article
        // line slides to it; PageView applies this through its virtual scroll path.
        const delta = card.getBoundingClientRect().top - revealCardTop
        if (Math.abs(delta) >= 1) emit('revealCard', delta)
      }
    }
    observeLayout()
    reportScrollExtent(naturalBottom)
  }
}

function reportScrollExtent(floorBottom: number): void {
  emit('scrollExtent', props.mode === 'anchor' && trackHeight.value > 0 ? floorBottom : null)
}

function schedulePositionUpdate() {
  if (layoutFrame) return
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0
    void updatePositions()
  })
}

function pinActiveLayout(): void {
  activeLayoutPinned = true
  layoutRestoreTarget = null
  layoutRestoreOffset = 0
  emit('requestScrollAlignment')
}

function clearPinnedLayout(): void {
  if (!activeLayoutPinned) return
  activeLayoutPinned = false
  layoutRestoreTarget = null
  layoutRestoreOffset = 0
}

/** Last-resort recovery when the page cannot initialize its virtual scroll range. */
function resetPinnedLayout(): void {
  clearPinnedLayout()
  schedulePositionUpdate()
}

function isLayoutRestorePending(): boolean {
  if (!activeLayoutPinned) return false
  return layoutRestoreTarget == null || layoutRestoreOffset < layoutRestoreTarget
}

function hasLayoutRestoreTarget(): boolean {
  return layoutRestoreTarget != null
}

function getLayoutRestoreDistance(): number {
  return Math.max(0, layoutRestoreTarget ?? 0)
}

function getLayoutRestoreOffset(): number {
  return layoutRestoreOffset
}

/**
 * Sets how much of the stacked card offset has been reset. Zero keeps the active card on
 * its anchor line; the target restores the natural, non-overlapping card order.
 */
function setLayoutRestoreOffset(value: number): void {
  if (layoutRestoreTarget == null) return
  layoutRestoreOffset = Math.max(0, Math.min(layoutRestoreTarget, value))
  // Scrollbar coordinates are pixel based. Snap sub-pixel leftovers to the target;
  // otherwise the page and the card rail can disagree about whether the reset finished.
  if (layoutRestoreTarget - layoutRestoreOffset <= 0.5) {
    layoutRestoreOffset = layoutRestoreTarget
    activeLayoutPinned = false
    layoutRestoreTarget = null
    layoutRestoreOffset = 0
  } else if (layoutRestoreOffset < LAYOUT_EPSILON) {
    layoutRestoreOffset = 0
  }
  schedulePositionUpdate()
}

function observeLayout() {
  const body = panelBody.value
  if (!body) return
  layoutObserver ??= new ResizeObserver(() => schedulePositionUpdate())
  const next = new Set<Element>(body.querySelectorAll('.comment-module-card, .comment-anchor-form'))
  for (const element of observedLayouts) {
    if (!next.has(element)) {
      layoutObserver.unobserve(element)
      observedLayouts.delete(element)
    }
  }
  for (const element of next) {
    if (!observedLayouts.has(element)) {
      layoutObserver.observe(element)
      observedLayouts.add(element)
    }
  }
}

watch(() => props.comments, (value) => {
  comments.value = value
  schedulePositionUpdate()
}, { deep: true })
watch(() => props.anchorTop, () => schedulePositionUpdate())
watch(() => props.activeComment, () => {
  if (props.activeComment) {
    activeDraftKey.value = null
    // The parent assigns a new request object even when the same card is clicked again.
    // Re-capture its on-screen position here so a stale click setup cannot suppress the
    // jump after the rail has been scrolled back to the same card.
    const card = moduleRoot.value?.querySelector<HTMLElement>(
      `.comment-module-card[data-comment-id="${props.activeComment.id}"]`,
    )
    if (card) {
      revealCardTop = card.getBoundingClientRect().top
      revealActiveCard = true
    }
    pinActiveLayout()
  } else if (!props.anchor && !activeDraftKey.value) {
    clearPinnedLayout()
  }
  schedulePositionUpdate()
}, { immediate: true })
watch(draftAnchors, (anchors) => {
  emit('draftsChanged', anchors.map((anchor) => ({ ...anchor })))
}, { deep: true })
watch(() => props.anchor, (anchor) => {
  if (anchor) {
    const isNewDraft = !draftAnchors.value.some((item) => sameAnchor(item, anchor))
    pinActiveLayout()
    activateDraft(anchor)
    ensureDraftAnchor(anchor)
    activeDraftKey.value = draftKey(anchor)
    if (isNewDraft) autoFocusDraftKey.value = activeDraftKey.value
  } else {
    activeDraftKey.value = null
    if (!props.activeComment) clearPinnedLayout()
    removeEmptyDrafts()
  }
  schedulePositionUpdate()
}, { immediate: true })

function updateMentionSearch(target: 'new' | 'edit' = 'new') {
  mentionTarget.value = target
  const activeInput = document.activeElement
  const input = target === 'new'
    ? textarea.value?.getElement() ?? (activeInput instanceof HTMLTextAreaElement ? activeInput : null)
    : activeInput instanceof HTMLTextAreaElement ? activeInput : null
  if (!input) return
  const cursor = input.selectionStart
  const text = target === 'new' ? body.value : editBody.value
  const beforeCursor = text.slice(0, cursor)
  const match = /(?:^|\s)@([^\s@]*)$/.exec(beforeCursor)
  if (!match) {
    mentionStart.value = -1
    mentionUsers.value = []
    mentionRequest++
    clearTimeout(mentionTimer)
    return
  }
  mentionStart.value = cursor - match[1].length - 1
  mentionEnd.value = cursor
  mentionQuery.value = match[1]
  mentionIndex.value = 0
  clearTimeout(mentionTimer)
  const requestId = ++mentionRequest
  mentionTimer = setTimeout(async () => {
    try {
      const users = (await api.get<{ users: DirectoryUser[] }>(`/auth/users?q=${encodeURIComponent(mentionQuery.value.trim())}`)).users
      if (requestId === mentionRequest) mentionUsers.value = users
    } catch {
      mentionUsers.value = []
    }
  }, 180)
}

function updateNewMentionSearch() {
  updateMentionSearch('new')
}

function onNewCommentInput() {
  updateNewMentionSearch()
}

function updateEditMentionSearch() {
  updateMentionSearch('edit')
}

async function insertMention(user: DirectoryUser) {
  const target = mentionTarget.value
  const activeInput = document.activeElement
  const input = target === 'new'
    ? textarea.value?.getElement() ?? (activeInput instanceof HTMLTextAreaElement ? activeInput : null)
    : activeInput instanceof HTMLTextAreaElement ? activeInput : null
  if (!input || mentionStart.value < 0) return
  const start = mentionStart.value
  const end = mentionEnd.value
  const inserted = `@${user.name} `
  const text = target === 'new' ? body.value : editBody.value
  const nextText = text.slice(0, start) + inserted + text.slice(end)
  if (target === 'new') body.value = nextText
  else editBody.value = nextText
  const recipients = target === 'new' ? selectedMentions.value : editMentions.value
  if (!recipients.some((item) => item.id === user.id)) recipients.push(user)
  mentionStart.value = -1
  mentionUsers.value = []
  await nextTick()
  input.focus()
  input.setSelectionRange(start + inserted.length, start + inserted.length)
}

function onBodyKeydown(event: KeyboardEvent) {
  if (showMentionMenu.value && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    const direction = event.key === 'ArrowDown' ? 1 : -1
    mentionIndex.value = (mentionIndex.value + direction + mentionUsers.value.length) % mentionUsers.value.length
  } else if (showMentionMenu.value && event.key === 'Enter') {
    event.preventDefault()
    void insertMention(mentionUsers.value[mentionIndex.value])
  } else if (event.key === 'Escape' && mentionStart.value >= 0) {
    mentionStart.value = -1
    mentionUsers.value = []
  } else if (event.key === 'Enter' && event.ctrlKey) {
    event.preventDefault()
    if (mentionTarget.value === 'new') void submit()
    else {
      const comment = editingId.value == null ? null : findComment(comments.value, editingId.value)
      if (comment) void saveEdit(comment)
    }
  }
}

function beginEdit(comment: Comment) {
  editingId.value = comment.id
  replyingToId.value = null
  body.value = ''
  editBody.value = comment.body
  editMentions.value = [...(comment.mentions ?? [])]
  mentionTarget.value = 'edit'
  schedulePositionUpdate()
}

async function beginReply(comment: Comment) {
  replyingToId.value = comment.id
  editingId.value = null
  body.value = ''
  selectedMentions.value = []
  mentionTarget.value = 'new'
  mentionStart.value = -1
  mentionUsers.value = []
  await nextTick()
  moduleRoot.value?.querySelector<HTMLTextAreaElement>('.comment-reply-form textarea')?.focus()
  schedulePositionUpdate()
}

function cancelReply() {
  replyingToId.value = null
  schedulePositionUpdate()
}

function findComment(commentList: Comment[], id: number): Comment | null {
  for (const comment of commentList) {
    if (comment.id === id) return comment
    const nested = findComment(comment.replies ?? [], id)
    if (nested) return nested
  }
  return null
}

function flattenReplies(comment: Comment) {
  const replies: { comment: Comment; depth: number }[] = []
  const visit = (parent: Comment, depth: number) => {
    for (const reply of parent.replies ?? []) {
      replies.push({ comment: reply, depth })
      visit(reply, depth + 1)
    }
  }
  visit(comment, 1)
  return replies
}

function threadContains(comment: Comment, id: number): boolean {
  return comment.id === id || (comment.replies ?? []).some((reply) => threadContains(reply, id))
}

function cancelEdit() {
  editingId.value = null
  editMentions.value = []
  schedulePositionUpdate()
}

function commentParts(comment: Comment) {
  return mentionParts(comment.body, comment.mentions)
}

async function load() {
  comments.value = (await api.get<{ comments: Comment[] }>(`/pages/${props.pageId}/comments`)).comments
  emit('commentsLoaded', comments.value)
  requestAnimationFrame(() => void updatePositions())
}
onMounted(() => {
  scrollContainer = moduleRoot.value?.closest('.page-layout')?.querySelector('.page-scroll') ?? null
  window.addEventListener('resize', updatePositions)
  const editorBody = scrollContainer?.querySelector('.doc-body')
  if (editorBody) {
    editorObserver = new MutationObserver(() => requestAnimationFrame(() => void updatePositions()))
    editorObserver.observe(editorBody, { childList: true, subtree: true, characterData: true })
  }
  void updatePositions()
})

async function submit() {
  if (!body.value.trim()) return
  const parentId = replyingToId.value
  busy.value = true
  try {
    await api.post(`/pages/${props.pageId}/comments`, {
      body: body.value,
      ...(parentId != null ? { parentId } : {}),
      mentions: selectedMentions.value.filter((user) => body.value.includes(`@${user.name}`)).map((user) => user.id),
    })
    body.value = ''
    selectedMentions.value = []
    mentionStart.value = -1
    await load()
    if (parentId != null) replyingToId.value = null
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    busy.value = false
  }
}

onBeforeUnmount(() => {
  clearTimeout(mentionTimer)
  layoutObserver?.disconnect()
  if (layoutFrame) cancelAnimationFrame(layoutFrame)
  window.removeEventListener('resize', updatePositions)
  editorObserver?.disconnect()
})

async function remove(c: Comment) {
  if (!confirm('删除这条评论？')) return
  const removingActive = props.activeComment?.id === c.id
  try {
    await api.del(`/comments/${c.id}`)
    await load()
    if (removingActive) {
      clearPinnedLayout()
      emit('deactivateComment')
    }
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

async function saveEdit(c: Comment) {
  const text = editBody.value.trim()
  if (!text) return
  try {
    await api.put(`/comments/${c.id}`, {
      body: text,
      mentions: editMentions.value.filter((user) => text.includes(`@${user.name}`)).map((user) => user.id),
    })
    editingId.value = null
    editMentions.value = []
    mentionStart.value = -1
    mentionUsers.value = []
    await load()
    toast('评论已更新')
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

defineExpose({
  isLayoutRestorePending,
  hasLayoutRestoreTarget,
  getLayoutRestoreDistance,
  getLayoutRestoreOffset,
  setLayoutRestoreOffset,
  resetPinnedLayout,
  refreshPositions: schedulePositionUpdate,
})
</script>

<template>
  <component :is="mode === 'anchor' ? 'aside' : 'section'" ref="moduleRoot"
             :class="mode === 'anchor' ? ['side-panel', 'comment-module', 'page-comment-rail'] : 'article-comment-section'">
    <header v-if="mode === 'anchor'" class="panel-head comment-module-head">
      <div class="comment-panel-title"><strong>评论</strong><span class="panel-count">{{ visibleCommentCount }}</span></div>
      <button class="icon-btn panel-close" type="button" aria-label="关闭评论" @click="emit('close')">
        <AppIcon name="close" :size="17" />
      </button>
    </header>
    <div v-else class="article-comment-heading">
      <h2 class="article-comment-title">全文评论</h2>
      <span class="article-comment-count">{{ visibleCommentCount }}</span>
    </div>
    <div ref="panelBody" :class="mode === 'anchor' ? 'comment-module-body' : 'article-comment-list'"
         :style="mode === 'anchor' ? { height: `${trackHeight}px` } : undefined">
      <div v-for="position in commentPositions" :key="position.comment.id" class="comment-module-card" :data-comment-id="position.comment.id" :class="{ 'article-comment-card': mode === 'section', 'comment-active': activeCardKey === `comment:${position.comment.id}` }" :style="mode === 'anchor' ? { top: `${position.top}px` } : undefined"
           @click="activateCommentCard($event, position.comment.id)">
        <div class="comment-head">
          <span class="avatar small">{{ position.comment.author.slice(0, 1) }}</span>
          <strong>{{ position.comment.author }}</strong>
          <span class="muted tiny" :title="fullTime(position.comment.createdAt)">{{ relativeTime(position.comment.createdAt) }}</span>
          <span v-if="position.comment.userId === auth.user?.id || canModerate || mode === 'anchor'" class="comment-actions">
            <button v-if="editingId !== position.comment.id && (position.comment.userId === auth.user?.id || canModerate)" class="link-btn tiny" @click="beginEdit(position.comment)">编辑</button>
            <button v-if="position.comment.userId === auth.user?.id || canModerate" class="link-btn tiny" @click="remove(position.comment)">删除</button>
            <button v-if="mode === 'anchor'" class="link-btn tiny" @click="beginReply(position.comment)">回复</button>
          </span>
        </div>
        <button v-if="position.comment.anchorStart != null && position.comment.anchorEnd != null && position.comment.quote" class="comment-quote" @click="emit('selectAnchor', commentTextAnchor(position.comment))">{{ position.comment.quote }}</button>
        <form v-if="editingId === position.comment.id" class="comment-edit-form" @submit.prevent="saveEdit(position.comment)">
          <div class="mention-input-wrap">
            <MentionTextarea v-model="editBody" :mentions="editMentions" :current-user-id="auth.user?.id" :rows="3"
                             aria-label="编辑评论" @focus="activateCommentCardById(position.comment.id)"
                             @input="updateEditMentionSearch" @click="updateEditMentionSearch" @keydown="onBodyKeydown" />
            <div v-if="showMentionMenu && mentionTarget === 'edit'" class="mention-menu">
              <button v-for="(user, index) in mentionUsers" :key="user.id" type="button" :class="{ selected: index === mentionIndex }" @mousedown.prevent="insertMention(user)">
                <span class="avatar small">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name }}</strong><small>{{ user.username }}<template v-if="user.department"> · {{ user.department }}</template></small></span>
              </button>
            </div>
          </div>
          <div><button class="btn primary small" type="submit" :disabled="!editBody.trim()">保存</button><button class="btn small ghost" type="button" @click="cancelEdit">取消</button></div>
        </form>
        <p v-else class="comment-body"><template v-for="(part, index) in commentParts(position.comment)" :key="index"><span :class="{ 'comment-mention': part.userId != null, 'comment-mention-self': part.userId === auth.user?.id }">{{ part.text }}</span></template></p>
        <div v-if="position.comment.mentions?.length" class="comment-mentions">提及 {{ position.comment.mentions.map((user) => `@${user.name}`).join('、') }}</div>
        <div v-if="position.comment.replies?.length" class="comment-replies">
          <div v-for="item in flattenReplies(position.comment)" :key="item.comment.id" class="comment-reply" :data-comment-id="item.comment.id" :style="{ marginLeft: `${Math.min(item.depth - 1, 4) * 12}px` }">
            <div class="comment-head">
              <strong>{{ item.comment.author }}</strong>
              <span class="muted tiny" :title="fullTime(item.comment.createdAt)">{{ relativeTime(item.comment.createdAt) }}</span>
              <span class="comment-actions">
                <button v-if="editingId !== item.comment.id && (item.comment.userId === auth.user?.id || canModerate)" class="link-btn tiny" @click="beginEdit(item.comment)">编辑</button>
                <button v-if="item.comment.userId === auth.user?.id || canModerate" class="link-btn tiny" @click="remove(item.comment)">删除</button>
                <button v-if="mode === 'anchor'" class="link-btn tiny" @click="beginReply(item.comment)">回复</button>
              </span>
            </div>
            <form v-if="editingId === item.comment.id" class="comment-edit-form" @submit.prevent="saveEdit(item.comment)">
              <div class="mention-input-wrap">
                <MentionTextarea v-model="editBody" :mentions="editMentions" :current-user-id="auth.user?.id" :rows="2"
                                 aria-label="编辑回复" @focus="activateCommentCardById(position.comment.id)"
                                 @input="updateEditMentionSearch" @click="updateEditMentionSearch" @keydown="onBodyKeydown" />
                <div v-if="showMentionMenu && mentionTarget === 'edit'" class="mention-menu">
                  <button v-for="(user, index) in mentionUsers" :key="user.id" type="button" :class="{ selected: index === mentionIndex }" @mousedown.prevent="insertMention(user)">
                    <span class="avatar small">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name }}</strong><small>{{ user.username }}<template v-if="user.department"> · {{ user.department }}</template></small></span>
                  </button>
                </div>
              </div>
              <div><button class="btn primary small" type="submit" :disabled="!editBody.trim()">保存</button><button class="btn small ghost" type="button" @click="cancelEdit">取消</button></div>
            </form>
            <p v-else class="comment-body"><template v-for="(part, index) in commentParts(item.comment)" :key="index"><span :class="{ 'comment-mention': part.userId != null, 'comment-mention-self': part.userId === auth.user?.id }">{{ part.text }}</span></template></p>
          </div>
        </div>
        <form v-if="mode === 'anchor' && replyingToId != null && threadContains(position.comment, replyingToId)" class="comment-form comment-reply-form" @submit.prevent="submit">
          <div class="mention-input-wrap">
          <MentionTextarea v-model="body" :mentions="selectedMentions" :current-user-id="auth.user?.id" :rows="2"
                             :placeholder="`回复 ${replyingTo?.author ?? '评论'}，输入 @ 提及用户`"
                             @focus="activateCommentCardById(position.comment.id)"
                             @input="onNewCommentInput" @click="updateNewMentionSearch" @keydown="onBodyKeydown" />
            <div v-if="showMentionMenu && mentionTarget === 'new'" class="mention-menu">
              <button v-for="(user, index) in mentionUsers" :key="user.id" type="button" :class="{ selected: index === mentionIndex }" @mousedown.prevent="insertMention(user)">
                <span class="avatar small">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name }}</strong><small>{{ user.username }}<template v-if="user.department"> · {{ user.department }}</template></small></span>
              </button>
            </div>
          </div>
          <div class="comment-reply-actions"><button class="btn primary small" :disabled="busy || !body.trim()">发送</button><button class="btn small ghost" type="button" @click="cancelReply">取消</button></div>
        </form>
      </div>
      <SelectionCommentDraft v-for="draft in draftAnchors" :key="draftKey(draft)"
                             :page-id="pageId" :anchor="draft" :active="activeCardKey === draftKey(draft)"
                             :auto-focus="autoFocusDraftKey === draftKey(draft)"
                             :style="{ top: `${draftPositions[draftKey(draft)] ?? 0}px` }"
                             @activate="activateDraft(draft, true)" @state-change="onDraftStateChange"
                             @select-anchor="emit('selectAnchor', $event)"
                             @created="onDraftCreated" @removed="removeDraftAnchor" />
      <p v-if="!visibleComments.length && !draftAnchors.length && mode === 'anchor'" class="muted pad">还没有选中内容的评论</p>
      <p v-if="!visibleComments.length && mode === 'section'" class="muted pad article-comment-empty">还没有全文评论，写下第一条吧</p>
    </div>
    <form v-if="mode === 'section'" class="comment-form article-comment-form" @submit.prevent="submit">
      <div class="article-comment-composer">
        <div class="mention-input-wrap">
          <MentionTextarea ref="textarea" v-model="body" :mentions="selectedMentions" :current-user-id="auth.user?.id" :rows="2"
                           placeholder="写下评论，输入 @ 提及成员" @input="onNewCommentInput" @click="updateNewMentionSearch" @keydown="onBodyKeydown" />
          <div v-if="showMentionMenu && mentionTarget === 'new'" class="mention-menu">
            <button v-for="(user, index) in mentionUsers" :key="user.id" type="button" :class="{ selected: index === mentionIndex }" @mousedown.prevent="insertMention(user)">
              <span class="avatar small">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name }}</strong><small>{{ user.username }}<template v-if="user.department"> · {{ user.department }}</template></small></span>
            </button>
          </div>
        </div>
        <div class="article-comment-compose-foot">
          <span class="composer-hint">支持 @ 提及成员</span>
          <button class="btn primary small" :disabled="busy || !body.trim()">{{ busy ? '发送中…' : '发送' }}</button>
        </div>
      </div>
    </form>
  </component>
</template>
