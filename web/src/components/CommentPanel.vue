<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, nextTick, watch } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import { commentThreadCount, sameTextAnchor } from '../commentAnchors'
import { commentDraftKey, listCommentDrafts } from '../commentDrafts'
import { COMMENT_LIKE_EMOJI } from '../commentLikeEmoji'
import { useAuth } from '../stores/auth'
import type { Comment, DirectoryUser, PageLiker, TextAnchor } from '../types'
import { fullTime, mentionParts, relativeTime, toast } from '../utils'
import MentionTextarea from './MentionTextarea.vue'
import SelectionCommentDraft from './SelectionCommentDraft.vue'
import AppIcon from './AppIcon.vue'
import CommentImageButton from './CommentImageButton.vue'
import CommentImageEditor from './CommentImageEditor.vue'
import CommentImageGallery from './CommentImageGallery.vue'

const props = defineProps<{
  mode: 'anchor' | 'section'
  pageId: number
  pageKey: string
  canModerate: boolean
  canComment?: boolean
  anchor: TextAnchor | null
  anchorTop?: number | null
  resolveAnchorTop?: (anchor: TextAnchor) => number | null
  comments: Comment[]
  activeComment?: {
    id: number
    request: number
    preserve?: 'card' | 'anchor'
    highlight?: boolean
  } | null
}>()
const emit = defineEmits<{
  close: []
  commentsLoaded: [comments: Comment[], engagementVersion?: number]
  anchorCreated: [anchor: TextAnchor]
  selectAnchor: [anchor: TextAnchor]
  activateComment: [commentId: number, highlight?: boolean]
  deactivateComment: []
  draftsChanged: [anchors: TextAnchor[]]
  activeDraftChanged: [anchor: TextAnchor | null]
  alignActive: [anchor: TextAnchor, viewportTop: number | null, isLast: boolean]
  layoutChanged: []
  mentionClick: [mention: {
    id: number
    name: string
    rect: { top: number; bottom: number; left: number; right: number }
  }]
  forbidden: [error: unknown]
}>()
const auth = useAuth()
const canComment = computed(() => props.canComment !== false)
const comments = ref<Comment[]>(props.comments)
const body = ref('')
const replyBody = ref('')
const bodyImages = ref<string[]>([])
const replyImages = ref<string[]>([])
const editImages = ref<string[]>([])
const bodyImagesUploading = ref(false)
const replyImagesUploading = ref(false)
const editImagesUploading = ref(false)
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
const replyMentions = ref<DirectoryUser[]>([])
const editMentions = ref<DirectoryUser[]>([])
const mentionTarget = ref<'new' | 'reply' | 'edit'>('new')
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
const visibleCommentCount = computed(() => visibleComments.value.reduce((total, comment) => total + commentThreadCount(comment), 0))
const totalCommentCount = computed(() => comments.value.reduce((total, comment) => total + commentThreadCount(comment), 0))
const replyingTo = computed(() => replyingToId.value == null ? null : findComment(comments.value, replyingToId.value))
const ANCHORED_GAP = 16
const SAME_LINE_TOLERANCE = 4
const TRACK_BOTTOM_PADDING = 52
const draftHasContent = new Map<string, boolean>()
const likeBusy = ref<Record<number, boolean>>({})
const openMenuId = ref<number | null>(null)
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
let layoutShiftValue = 0
let layoutShiftFrame = 0
let layoutShiftToken = 0
let layoutBaseShiftTarget: number | null = null
let pendingAlignment: { anchor: TextAnchor; cardTop: number | null } | null = null
const observedLayouts = new Set<Element>()

function sameAnchor(left: TextAnchor | null, right: TextAnchor | null): boolean {
  return sameTextAnchor(left, right)
}

function commentTextAnchor(comment: Comment): TextAnchor {
  return {
    scope: comment.anchorScope === 'title'
      ? 'title'
      : comment.anchorScope === 'image' ? 'image' : 'body',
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
  if (!(target instanceof Element)) return
  const cardTop = event.currentTarget instanceof HTMLElement
    ? event.currentTarget.getBoundingClientRect().top
    : undefined
  // Any click on the card activates its article anchor. The quote and the card body
  // use the same highlight path; only embedded controls keep their own behavior.
  if (target.closest('.comment-quote')) {
    requestCommentCard(commentId, cardTop)
    return
  }
  if (target.closest(
    'button, a, input, textarea, select, label, form, [role="button"], [contenteditable="true"], ' +
    '.comment-actions, .comment-engagement, .comment-head-tools, .comment-menu',
  )) return
  requestCommentCard(commentId, cardTop)
}

function openCommentMention(event: MouseEvent, userId: number | null): void {
  if (userId == null) return
  const target = event.currentTarget
  if (!(target instanceof HTMLElement)) return
  event.stopPropagation()
  const rect = target.getBoundingClientRect()
  emit('mentionClick', {
    id: userId,
    name: (target.textContent ?? '').trim().replace(/^@/, ''),
    rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
  })
}

function activateCommentCardById(commentId: number): void {
  if (props.mode !== 'anchor') return
  const card = moduleRoot.value?.querySelector<HTMLElement>(
    `.comment-module-card[data-comment-id="${commentId}"]`,
  )
  requestCommentCard(commentId, card?.getBoundingClientRect().top, false)
}

function requestCommentCard(commentId: number, cardTop?: number, highlight = true): void {
  openMenuId.value = null
  activeDraftKey.value = null
  const comment = findComment(comments.value, commentId)
  if (comment) {
    pendingAlignment = {
      anchor: commentTextAnchor(comment),
      cardTop: cardTop ?? null,
    }
  }
  pinActiveLayout()
  schedulePositionUpdate()
  emit('activateComment', commentId, highlight)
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
  if (reveal) {
    const element = moduleRoot.value?.querySelector<HTMLElement>(
      `.comment-draft-form[data-draft-key="${CSS.escape(key)}"]`,
    )
    pendingAlignment = {
      anchor: { ...anchor },
      cardTop: element?.getBoundingClientRect().top ?? null,
    }
  }
  if (props.activeComment) emit('deactivateComment')
  const previousKey = activeDraftKey.value
  if (previousKey && previousKey !== key && draftHasContent.get(previousKey) === false) {
    const previous = draftAnchors.value.find((item) => draftKey(item) === previousKey)
    if (previous) removeDraftAnchor(previous)
  }
  activeDraftKey.value = key
  pinActiveLayout()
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

/**
 * Switching the active card only changes the rail's global alignment shift. Animate that
 * shift so the whole card stack glides to its new position instead of teleporting.
 */
function animateLayoutShift(
  target: number,
  animate: boolean,
  apply: (value: number) => void,
): void {
  if (layoutShiftFrame) {
    cancelAnimationFrame(layoutShiftFrame)
    layoutShiftFrame = 0
  }
  const from = layoutShiftValue
  const distance = target - from
  if (!animate || Math.abs(distance) < 0.5) {
    layoutShiftValue = target
    apply(target)
    return
  }
  const duration = Math.min(900, Math.max(620, 520 + Math.abs(distance) * 0.55))
  const started = performance.now()
  const token = ++layoutShiftToken
  const step = (now: number): void => {
    if (token !== layoutShiftToken) return
    const progress = Math.min(1, (now - started) / duration)
    const eased = progress < 0.5
      ? 4 * progress ** 3
      : 1 - (-2 * progress + 2) ** 3 / 2
    layoutShiftValue = progress >= 1 ? target : from + distance * eased
    apply(layoutShiftValue)
    layoutShiftFrame = progress >= 1 ? 0 : requestAnimationFrame(step)
  }
  layoutShiftFrame = requestAnimationFrame(step)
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
    top: previousTops.get(item.comment.id)
      ?? (Number.isFinite(item.desiredTop) ? item.desiredTop + layoutShiftValue : layoutShiftValue),
  }))
  draftPositions.value = Object.fromEntries(draftItems.map((item) => [
    draftKey(item.anchor),
    previousDraftTops[draftKey(item.anchor)]
      ?? (Number.isFinite(item.desiredTop) ? item.desiredTop + layoutShiftValue : layoutShiftValue),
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
  let baseShift = 0
  let shift = 0
  if (activeBlock) {
    const nextTarget = Math.max(0, activeBlock.top - activeBlock.desiredTop)
    if (layoutRestoreTarget == null || layoutRestoreOffset <= 0.01) {
      layoutRestoreTarget = nextTarget
    }
    layoutRestoreOffset = Math.min(
      layoutRestoreTarget,
      Math.max(0, layoutRestoreOffset),
    )
    baseShift = activeBlock.desiredTop - activeBlock.top
    shift = baseShift + layoutRestoreOffset
  }
  const contentBottom = blocks.length
    ? Math.max(...blocks.map((block) => block.top + block.height)) + shift
    : 0
  trackHeight.value = Math.max(80, contentBottom + TRACK_BOTTOM_PADDING)
  if (request !== layoutRequest) return
  const animateShift = layoutBaseShiftTarget != null
    && Math.abs(baseShift - layoutBaseShiftTarget) > 0.5
  layoutBaseShiftTarget = baseShift
  animateLayoutShift(shift, animateShift, (value) => {
    commentPositions.value = blocks.flatMap((block) => block.comment
      ? [{ comment: block.comment, top: block.top + value }]
      : [])
    draftPositions.value = Object.fromEntries(blocks.flatMap((block) => block.draft
      ? [[draftKey(block.draft), block.top + value]]
      : []))
  })
  await nextTick()
  if (request === layoutRequest) {
    const alignment = pendingAlignment
    pendingAlignment = null
    if (alignment) {
      const activeIndex = blocks.findIndex((block) => block.key === activeKey)
      const isLast = activeIndex >= 0 && activeIndex === blocks.length - 1
      const card = bodyElement.querySelector<HTMLElement>(
        '.comment-module-card.comment-active, .comment-draft-form.active',
      )
      const finalCardTop = activeBlock
        ? bodyElement.getBoundingClientRect().top + activeBlock.top + shift
        : alignment.cardTop ?? card?.getBoundingClientRect().top ?? null
      emit(
        'alignActive',
        alignment.anchor,
        finalCardTop,
        isLast,
      )
    }
    observeLayout()
    emit('layoutChanged')
  }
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
  emit('layoutChanged')
}

function clearActiveLayout(): void {
  if (!activeLayoutPinned && layoutRestoreTarget == null) return
  activeLayoutPinned = false
  layoutRestoreTarget = null
  layoutRestoreOffset = 0
  emit('layoutChanged')
}

function hasActiveLayout(): boolean {
  return activeLayoutPinned
}

function getLayoutRestoreDistance(): number {
  return Math.max(0, layoutRestoreTarget ?? 0)
}

function getLayoutRestoreOffset(): number {
  return layoutRestoreOffset
}

function setLayoutRestoreOffset(value: number): void {
  if (!activeLayoutPinned || layoutRestoreTarget == null) return
  const target = layoutRestoreTarget
  if (value >= target - 0.5) {
    clearActiveLayout()
    schedulePositionUpdate()
    return
  }
  layoutRestoreOffset = Math.max(0, Math.min(target, value))
  schedulePositionUpdate()
}

function observeLayout() {
  const body = panelBody.value
  if (!body) return
  layoutObserver ??= new ResizeObserver(() => schedulePositionUpdate())
  const next = new Set<Element>(body.querySelectorAll('.comment-module-card, .comment-anchor-form'))
  const editorBody = scrollContainer?.querySelector('.doc-body')
  if (editorBody) next.add(editorBody)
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
    const comment = findComment(comments.value, props.activeComment.id)
    if (comment && props.activeComment.preserve !== 'anchor') {
      pendingAlignment = {
        anchor: commentTextAnchor(comment),
        cardTop: moduleRoot.value
          ?.querySelector<HTMLElement>(
            `.comment-module-card[data-comment-id="${props.activeComment.id}"]`,
          )
          ?.getBoundingClientRect().top ?? null,
      }
    } else {
      pendingAlignment = null
    }
    pinActiveLayout()
  } else if (!props.anchor && !activeDraftKey.value) {
    clearActiveLayout()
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
    activateDraft(anchor, true)
    ensureDraftAnchor(anchor)
    activeDraftKey.value = draftKey(anchor)
    if (isNewDraft) autoFocusDraftKey.value = activeDraftKey.value
  } else {
    activeDraftKey.value = null
    if (!props.activeComment) clearActiveLayout()
    removeEmptyDrafts()
  }
  schedulePositionUpdate()
}, { immediate: true })

function updateMentionSearch(target: 'new' | 'reply' | 'edit' = 'new') {
  mentionTarget.value = target
  const activeInput = document.activeElement
  const input = target === 'new'
    ? textarea.value?.getElement() ?? (activeInput instanceof HTMLTextAreaElement ? activeInput : null)
    : target === 'reply'
      ? activeInput instanceof HTMLTextAreaElement ? activeInput : null
    : activeInput instanceof HTMLTextAreaElement ? activeInput : null
  if (!input) return
  const cursor = input.selectionStart
  const text = target === 'new'
    ? body.value
    : target === 'reply' ? replyBody.value : editBody.value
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

function updateReplyMentionSearch() {
  updateMentionSearch('reply')
}

function updateEditMentionSearch() {
  updateMentionSearch('edit')
}

async function insertMention(user: DirectoryUser) {
  const target = mentionTarget.value
  const activeInput = document.activeElement
  const input = target === 'new'
    ? textarea.value?.getElement() ?? (activeInput instanceof HTMLTextAreaElement ? activeInput : null)
    : target === 'reply'
      ? activeInput instanceof HTMLTextAreaElement ? activeInput : null
    : activeInput instanceof HTMLTextAreaElement ? activeInput : null
  if (!input || mentionStart.value < 0) return
  const start = mentionStart.value
  const end = mentionEnd.value
  const inserted = `@${user.name} `
  const text = target === 'new'
    ? body.value
    : target === 'reply' ? replyBody.value : editBody.value
  const nextText = text.slice(0, start) + inserted + text.slice(end)
  if (target === 'new') body.value = nextText
  else if (target === 'reply') replyBody.value = nextText
  else editBody.value = nextText
  const recipients = target === 'new'
    ? selectedMentions.value
    : target === 'reply' ? replyMentions.value : editMentions.value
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
    if (mentionTarget.value === 'reply') void submitReply()
    else if (mentionTarget.value === 'new') void submit()
    else {
      const comment = editingId.value == null ? null : findComment(comments.value, editingId.value)
      if (comment) void saveEdit(comment)
    }
  }
}

function beginEdit(comment: Comment) {
  openMenuId.value = null
  editingId.value = comment.id
  replyingToId.value = null
  editBody.value = comment.body
  editMentions.value = [...(comment.mentions ?? [])]
  editImages.value = [...(comment.images ?? [])]
  mentionTarget.value = 'edit'
  schedulePositionUpdate()
}

async function beginReply(comment: Comment) {
  replyingToId.value = comment.id
  editingId.value = null
  replyBody.value = ''
  replyMentions.value = []
  replyImages.value = []
  mentionTarget.value = 'reply'
  mentionStart.value = -1
  mentionUsers.value = []
  await nextTick()
  moduleRoot.value?.querySelector<HTMLTextAreaElement>('.comment-reply-form textarea')?.focus()
  schedulePositionUpdate()
}

function cancelReply() {
  replyingToId.value = null
  replyBody.value = ''
  replyMentions.value = []
  replyImages.value = []
  mentionStart.value = -1
  mentionUsers.value = []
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
  editImages.value = []
  schedulePositionUpdate()
}

function commentParts(comment: Comment) {
  return mentionParts(comment.body, comment.mentions)
}

async function load() {
  const data = await api.get<{ comments: Comment[]; engagementVersion?: number }>(
    `/pages/${encodeURIComponent(props.pageKey)}/comments`)
  comments.value = data.comments
  emit('commentsLoaded', comments.value, data.engagementVersion)
  requestAnimationFrame(() => void updatePositions())
}
onMounted(() => {
  scrollContainer = moduleRoot.value?.closest('.page-layout')?.querySelector('.page-scroll') ?? null
  window.addEventListener('resize', updatePositions)
  window.addEventListener('pointerdown', closeCommentMenuOnOutside)
  window.addEventListener('keydown', closeCommentMenuOnEscape)
  const editorBody = scrollContainer?.querySelector('.doc-body')
  if (editorBody) {
    editorObserver = new MutationObserver(() => requestAnimationFrame(() => void updatePositions()))
    editorObserver.observe(editorBody, { childList: true, subtree: true, characterData: true })
  }
  void updatePositions()
})

async function submit() {
  if (!canComment.value) {
    toast('当前权限设置不允许评论、回复或点赞', 'error')
    return
  }
  if ((!body.value.trim() && !bodyImages.value.length) || bodyImagesUploading.value) return
  busy.value = true
  try {
    await api.post(`/pages/${encodeURIComponent(props.pageKey)}/comments`, {
      body: body.value,
      mentions: selectedMentions.value.filter((user) => body.value.includes(`@${user.name}`)).map((user) => user.id),
      images: bodyImages.value,
    })
    body.value = ''
    selectedMentions.value = []
    bodyImages.value = []
    mentionStart.value = -1
    await load()
  } catch (e) {
    handleCommentError(e)
  } finally {
    busy.value = false
  }
}

async function submitReply() {
  if (!canComment.value) {
    toast('当前权限设置不允许评论、回复或点赞', 'error')
    return
  }
  const parent = replyingTo.value
  if (parent == null
    || (!replyBody.value.trim() && !replyImages.value.length)
    || replyImagesUploading.value) return
  busy.value = true
  try {
    await api.post(`/pages/${encodeURIComponent(props.pageKey)}/comments`, {
      body: replyBody.value,
      parentPublicId: parent.publicId,
      mentions: replyMentions.value
        .filter((user) => replyBody.value.includes(`@${user.name}`))
        .map((user) => user.id),
      images: replyImages.value,
    })
    replyBody.value = ''
    replyMentions.value = []
    replyImages.value = []
    mentionStart.value = -1
    replyingToId.value = null
    await load()
  } catch (e) {
    handleCommentError(e)
  } finally {
    busy.value = false
  }
}

onBeforeUnmount(() => {
  clearTimeout(mentionTimer)
  layoutObserver?.disconnect()
  if (layoutFrame) cancelAnimationFrame(layoutFrame)
  if (layoutShiftFrame) cancelAnimationFrame(layoutShiftFrame)
  window.removeEventListener('resize', updatePositions)
  window.removeEventListener('pointerdown', closeCommentMenuOnOutside)
  window.removeEventListener('keydown', closeCommentMenuOnEscape)
  editorObserver?.disconnect()
})

async function remove(c: Comment) {
  openMenuId.value = null
  if (!confirm('删除这条评论？')) return
  const removingActive = props.activeComment?.id === c.id
  try {
    await api.del(`/comments/${encodeURIComponent(c.publicId)}`)
    await load()
    if (removingActive) {
      clearActiveLayout()
      emit('deactivateComment')
    }
  } catch (e) {
    handleCommentError(e)
  }
}

async function saveEdit(c: Comment) {
  openMenuId.value = null
  const text = editBody.value.trim()
  if ((!text && !editImages.value.length) || editImagesUploading.value) return
  try {
    await api.put(`/comments/${encodeURIComponent(c.publicId)}`, {
      body: text,
      mentions: editMentions.value.filter((user) => text.includes(`@${user.name}`)).map((user) => user.id),
      images: editImages.value,
    })
    editingId.value = null
    editMentions.value = []
    editImages.value = []
    mentionStart.value = -1
    mentionUsers.value = []
    await load()
    toast('评论已更新')
  } catch (e) {
    handleCommentError(e)
  }
}

async function toggleCommentLike(comment: Comment): Promise<void> {
  openMenuId.value = null
  if (!canComment.value) {
    toast('当前权限设置不允许评论、回复或点赞', 'error')
    return
  }
  if (likeBusy.value[comment.id]) return
  likeBusy.value = { ...likeBusy.value, [comment.id]: true }
  try {
    const result = comment.likedByMe
      ? await api.del<{ likeCount: number; likedByMe: boolean; likers: PageLiker[] }>(
          `/comments/${encodeURIComponent(comment.publicId)}/like`)
      : await api.put<{ likeCount: number; likedByMe: boolean; likers: PageLiker[] }>(
          `/comments/${encodeURIComponent(comment.publicId)}/like`)
    comment.likeCount = result.likeCount
    comment.likedByMe = result.likedByMe
    comment.likers = result.likers
    schedulePositionUpdate()
  } catch (e) {
    handleCommentError(e)
  } finally {
    const next = { ...likeBusy.value }
    delete next[comment.id]
    likeBusy.value = next
  }
}

function replyToComment(cardId: number, comment: Comment): void {
  openMenuId.value = null
  if (!canComment.value) return
  activateCommentCardById(cardId)
  void beginReply(comment)
}

function handleCommentError(e: unknown): void {
  toast(errorMessage(e), 'error')
  if (e instanceof ApiError && e.status === 403) emit('forbidden', e)
}

function canManageComment(comment: Comment): boolean {
  return comment.userId === auth.user?.id || props.canModerate
}

function cardMenuOpen(comment: Comment): boolean {
  if (openMenuId.value === comment.id) return true
  return flattenReplies(comment).some((item) => item.comment.id === openMenuId.value)
}

function toggleCommentMenu(commentId: number): void {
  openMenuId.value = openMenuId.value === commentId ? null : commentId
}

function closeCommentMenuOnOutside(event: PointerEvent): void {
  if (openMenuId.value == null) return
  const target = event.target
  if (target instanceof Element && target.closest('.comment-more-wrap')) return
  openMenuId.value = null
}

function closeCommentMenuOnEscape(event: KeyboardEvent): void {
  if (event.key === 'Escape') openMenuId.value = null
}

defineExpose({
  refreshPositions: schedulePositionUpdate,
  hasActiveLayout,
  getLayoutRestoreDistance,
  getLayoutRestoreOffset,
  setLayoutRestoreOffset,
  clearActiveLayout,
})
</script>

<template>
  <component :is="mode === 'anchor' ? 'aside' : 'section'" ref="moduleRoot"
             :class="mode === 'anchor' ? ['side-panel', 'comment-module', 'page-comment-rail'] : 'article-comment-section'">
    <header v-if="mode === 'anchor'" class="panel-head comment-module-head">
      <div class="comment-panel-title"><strong>评论</strong><span class="panel-count">（{{ totalCommentCount }}）</span></div>
      <button class="icon-btn panel-close" type="button" aria-label="关闭评论" @click="emit('close')">
        <AppIcon name="close" :size="17" />
      </button>
    </header>
    <div v-else class="article-comment-heading">
      <h2 class="article-comment-title">全文评论</h2>
      <span class="article-comment-count">（{{ visibleCommentCount }}）</span>
    </div>
    <div ref="panelBody" :class="mode === 'anchor' ? 'comment-module-body' : 'article-comment-list'"
         :style="mode === 'anchor' ? { height: `${trackHeight}px` } : undefined">
      <div v-for="position in commentPositions" :key="position.comment.id" class="comment-module-card" :data-comment-id="position.comment.id" :class="{ 'article-comment-card': mode === 'section', 'comment-active': activeCardKey === `comment:${position.comment.id}`, 'has-likes': position.comment.likedByMe || !!position.comment.likeCount, 'comment-menu-open': cardMenuOpen(position.comment) }" :style="mode === 'anchor' ? { top: `${position.top}px` } : undefined"
           @click="activateCommentCard($event, position.comment.id)">
        <button v-if="position.comment.anchorStart != null && position.comment.anchorEnd != null && position.comment.quote"
                class="comment-quote" :class="{ 'comment-image-quote': position.comment.anchorScope === 'image' }"
                type="button">
          <img v-if="position.comment.anchorScope === 'image'" :src="position.comment.quote" alt="被评论的图片" />
          <template v-else>{{ position.comment.quote }}</template>
        </button>
        <div class="comment-head">
          <span class="avatar small">{{ position.comment.author.slice(0, 1) }}</span>
          <strong>{{ position.comment.author }}</strong>
          <span class="muted tiny" :title="fullTime(position.comment.createdAt)">{{ relativeTime(position.comment.createdAt) }}</span>
          <span class="comment-head-tools">
            <button class="comment-like-btn" :class="{ liked: position.comment.likedByMe }" type="button"
                    :disabled="likeBusy[position.comment.id] || !canComment" :aria-pressed="position.comment.likedByMe ? 'true' : 'false'"
                    :aria-label="position.comment.likedByMe ? '取消点赞' : '点赞'"
                    :title="!canComment ? '当前权限设置不允许点赞' : (position.comment.likedByMe ? '取消点赞' : '点赞')" @click.stop="toggleCommentLike(position.comment)">
              <AppIcon name="like" :size="14" :class="{ filled: position.comment.likedByMe }" />
            </button>
            <button class="comment-reply-btn" type="button" aria-label="回复" :title="canComment ? '回复' : '当前权限设置不允许回复'"
                    :disabled="!canComment"
                    @click.stop="replyToComment(position.comment.id, position.comment)">
              <AppIcon name="reply" :size="14" />
            </button>
            <span v-if="canManageComment(position.comment)" class="comment-more-wrap">
              <button class="comment-more-trigger" type="button" aria-label="更多操作"
                      :aria-expanded="openMenuId === position.comment.id" aria-haspopup="menu"
                      @click.stop="toggleCommentMenu(position.comment.id)">
                <span class="comment-more-dots" aria-hidden="true">
                  <span></span><span></span><span></span>
                </span>
              </button>
              <div v-if="openMenuId === position.comment.id" class="comment-more-menu" role="menu">
                <button v-if="editingId !== position.comment.id" type="button" role="menuitem"
                        @click.stop="beginEdit(position.comment)">编辑</button>
                <button type="button" role="menuitem" @click.stop="remove(position.comment)">删除</button>
              </div>
            </span>
          </span>
        </div>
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
          <CommentImageEditor v-model="editImages" :disabled="busy" @uploading="editImagesUploading = $event" />
          <div><button class="btn primary small" type="submit"
                      :disabled="busy || editImagesUploading || (!editBody.trim() && !editImages.length)">保存</button><button class="btn small ghost" type="button" @click="cancelEdit">取消</button></div>
        </form>
        <p v-else-if="position.comment.body.trim()" class="comment-body"><template v-for="(part, index) in commentParts(position.comment)" :key="index"><span :data-mention-id="part.userId ?? undefined" :class="{ 'comment-mention': part.userId != null, 'comment-mention-self': part.userId === auth.user?.id }" @click="openCommentMention($event, part.userId)">{{ part.text }}</span></template></p>
        <CommentImageGallery v-if="editingId !== position.comment.id" :images="position.comment.images" />
        <div v-if="position.comment.mentions?.length" class="comment-mentions">
          提及
          <template v-for="(user, index) in position.comment.mentions" :key="user.id">
            <button class="comment-mention comment-mention-link" type="button" :data-mention-id="user.id"
                    @click="openCommentMention($event, user.id)">@{{ user.name }}</button><span v-if="index < position.comment.mentions.length - 1">、</span>
          </template>
        </div>
        <button v-if="position.comment.likers?.length" class="comment-likers" :class="{ clickable: position.comment.likedByMe && canComment }"
                type="button" :disabled="!position.comment.likedByMe || !canComment" :title="position.comment.likedByMe ? '取消点赞' : '点赞用户'"
                @click.stop="toggleCommentLike(position.comment)">
          <img class="comment-likers-emoji" :src="COMMENT_LIKE_EMOJI" alt="赞" draggable="false">
          <span class="comment-likers-divider" aria-hidden="true"></span>
          <span class="comment-likers-names">{{ position.comment.likers.map((liker) => liker.name).join('、') }}</span>
        </button>
        <div v-if="position.comment.replies?.length" class="comment-replies">
          <div v-for="item in flattenReplies(position.comment)" :key="item.comment.id" class="comment-reply" :data-comment-id="item.comment.id" :class="{ 'comment-menu-open': openMenuId === item.comment.id }" :style="{ marginLeft: `${Math.min(item.depth - 1, 4) * 12}px` }">
            <div class="comment-head">
              <strong>{{ item.comment.author }}</strong>
              <span class="muted tiny" :title="fullTime(item.comment.createdAt)">{{ relativeTime(item.comment.createdAt) }}</span>
              <span class="comment-head-tools">
                <button class="comment-like-btn" :class="{ liked: item.comment.likedByMe }" type="button"
                        :disabled="likeBusy[item.comment.id] || !canComment" :aria-pressed="item.comment.likedByMe ? 'true' : 'false'"
                        :aria-label="item.comment.likedByMe ? '取消点赞' : '点赞'"
                        :title="!canComment ? '当前权限设置不允许点赞' : (item.comment.likedByMe ? '取消点赞' : '点赞')" @click.stop="toggleCommentLike(item.comment)">
                  <AppIcon name="like" :size="13" :class="{ filled: item.comment.likedByMe }" />
                </button>
                <button class="comment-reply-btn" type="button" aria-label="回复" :title="canComment ? '回复' : '当前权限设置不允许回复'"
                        :disabled="!canComment"
                        @click.stop="replyToComment(position.comment.id, item.comment)">
                  <AppIcon name="reply" :size="13" />
                </button>
                <span v-if="canManageComment(item.comment)" class="comment-more-wrap">
                  <button class="comment-more-trigger" type="button" aria-label="更多操作"
                          :aria-expanded="openMenuId === item.comment.id" aria-haspopup="menu"
                          @click.stop="toggleCommentMenu(item.comment.id)">
                    <span class="comment-more-dots" aria-hidden="true">
                      <span></span><span></span><span></span>
                    </span>
                  </button>
                  <div v-if="openMenuId === item.comment.id" class="comment-more-menu" role="menu">
                    <button v-if="editingId !== item.comment.id" type="button" role="menuitem"
                            @click.stop="beginEdit(item.comment)">编辑</button>
                    <button type="button" role="menuitem" @click.stop="remove(item.comment)">删除</button>
                  </div>
                </span>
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
              <CommentImageEditor v-model="editImages" :disabled="busy" @uploading="editImagesUploading = $event" />
              <div><button class="btn primary small" type="submit"
                          :disabled="busy || editImagesUploading || (!editBody.trim() && !editImages.length)">保存</button><button class="btn small ghost" type="button" @click="cancelEdit">取消</button></div>
            </form>
            <p v-else-if="item.comment.body.trim()" class="comment-body"><template v-for="(part, index) in commentParts(item.comment)" :key="index"><span :data-mention-id="part.userId ?? undefined" :class="{ 'comment-mention': part.userId != null, 'comment-mention-self': part.userId === auth.user?.id }" @click="openCommentMention($event, part.userId)">{{ part.text }}</span></template></p>
            <CommentImageGallery v-if="editingId !== item.comment.id" :images="item.comment.images" />
            <button v-if="item.comment.likers?.length" class="comment-likers" :class="{ clickable: item.comment.likedByMe && canComment }"
                    type="button" :disabled="!item.comment.likedByMe || !canComment" :title="item.comment.likedByMe ? '取消点赞' : '点赞用户'"
                    @click.stop="toggleCommentLike(item.comment)">
              <img class="comment-likers-emoji" :src="COMMENT_LIKE_EMOJI" alt="赞" draggable="false">
              <span class="comment-likers-divider" aria-hidden="true"></span>
              <span class="comment-likers-names">{{ item.comment.likers.map((liker) => liker.name).join('、') }}</span>
            </button>
          </div>
        </div>
        <form v-if="canComment && replyingToId != null && threadContains(position.comment, replyingToId)" class="comment-form comment-reply-form" @submit.prevent="submitReply">
          <div class="mention-input-wrap">
          <MentionTextarea v-model="replyBody" :mentions="replyMentions" :current-user-id="auth.user?.id" :rows="2"
                             :placeholder="`回复 ${replyingTo?.author ?? '评论'}，输入 @ 提及用户`"
                             @focus="activateCommentCardById(position.comment.id)"
                             @input="updateReplyMentionSearch" @click="updateReplyMentionSearch" @keydown="onBodyKeydown" />
            <div v-if="showMentionMenu && mentionTarget === 'reply'" class="mention-menu">
              <button v-for="(user, index) in mentionUsers" :key="user.id" type="button" :class="{ selected: index === mentionIndex }" @mousedown.prevent="insertMention(user)">
                <span class="avatar small">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name }}</strong><small>{{ user.username }}<template v-if="user.department"> · {{ user.department }}</template></small></span>
              </button>
            </div>
          </div>
          <CommentImageEditor v-if="replyImages.length" v-model="replyImages" :disabled="busy" :show-picker="false" />
          <div class="comment-reply-actions">
            <CommentImageButton v-model="replyImages" :disabled="busy" @uploading="replyImagesUploading = $event" />
            <button class="btn primary small"
                    :disabled="busy || replyImagesUploading || (!replyBody.trim() && !replyImages.length)">发送</button>
            <button class="btn small ghost" type="button" @click="cancelReply">取消</button>
          </div>
        </form>
      </div>
      <template v-if="canComment">
        <SelectionCommentDraft v-for="draft in draftAnchors" :key="draftKey(draft)"
                               :page-id="pageId" :page-key="pageKey" :anchor="draft" :active="activeCardKey === draftKey(draft)"
                               :auto-focus="autoFocusDraftKey === draftKey(draft)"
                               :style="{ top: `${draftPositions[draftKey(draft)] ?? 0}px` }"
                               @activate="activateDraft(draft, true)" @state-change="onDraftStateChange"
                               @select-anchor="emit('selectAnchor', $event)"
                               @created="onDraftCreated" @removed="removeDraftAnchor" />
      </template>
      <p v-if="!visibleComments.length && !draftAnchors.length && mode === 'anchor'" class="muted pad">还没有选中内容的评论</p>
      <p v-if="!visibleComments.length && mode === 'section'" class="muted pad article-comment-empty">还没有全文评论，写下第一条吧</p>
    </div>
    <p v-if="mode === 'section' && !canComment" class="comment-readonly-hint muted">当前权限设置不允许评论、回复或点赞；已有评论仍可阅读。</p>
    <form v-if="mode === 'section' && canComment" class="comment-form article-comment-form" @submit.prevent="submit">
      <div class="article-comment-composer">
        <div class="mention-input-wrap">
          <MentionTextarea ref="textarea" v-model="body" :mentions="selectedMentions" :current-user-id="auth.user?.id" :rows="1"
                           placeholder="写下评论，输入 @ 提及成员" @input="onNewCommentInput" @click="updateNewMentionSearch" @keydown="onBodyKeydown" />
          <div v-if="showMentionMenu && mentionTarget === 'new'" class="mention-menu">
            <button v-for="(user, index) in mentionUsers" :key="user.id" type="button" :class="{ selected: index === mentionIndex }" @mousedown.prevent="insertMention(user)">
              <span class="avatar small">{{ user.name.slice(0, 1) }}</span><span><strong>{{ user.name }}</strong><small>{{ user.username }}<template v-if="user.department"> · {{ user.department }}</template></small></span>
            </button>
          </div>
        </div>
        <CommentImageEditor v-if="bodyImages.length" v-model="bodyImages" :disabled="busy" :show-picker="false" />
        <div class="article-comment-compose-foot">
          <CommentImageButton v-model="bodyImages" :disabled="busy" @uploading="bodyImagesUploading = $event" />
          <button class="btn primary small"
                  :disabled="busy || bodyImagesUploading || (!body.trim() && !bodyImages.length)">{{ busy ? '发送中…' : '发送' }}</button>
        </div>
      </div>
    </form>
  </component>
</template>
