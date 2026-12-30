<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { api, apiErrorCode, apiPath, ApiError, errorMessage } from '../api'
import { copyText } from '../clipboard'
import { anchorScope, commentThreadCount, sameTextAnchor } from '../commentAnchors'
import { pageLocation, pageSlug } from '../pageLinks'
import { LINK_TITLE_CLICK_MISSING_MESSAGE } from '../editor/linkEdit'
import { buildHeadingSlugs, type TitleLinkContext } from '../editor/linkHeadings'
import { listCommentDrafts } from '../commentDrafts'
import { useSpaces } from '../stores/spaces'
import { hasActiveSession, shouldSaveBeforeLeave, useAuth } from '../stores/auth'
import { useNotifications } from '../stores/notifications'
import { useShortcuts } from '../stores/shortcuts'
import { useBoardStore } from '../stores/board'
import { boardIdOfComment, pagePanelComments } from '../board/BoardComment'
import type {
  Comment,
  CommentAnchor,
  PageAccess,
  PageDetail,
  PageLiker,
  PermissionRequestContext,
  PermissionRequestItem,
  PageReader,
  PageRoleValue,
  PageSettingRole,
  TextAnchor,
  TocHeading,
  Visibility,
} from '../types'
import { SPACE_ROLE_LABEL } from '../types'
import { fullTime, PAGE_ICONS, relativeTime, toast } from '../utils'
import { isGenericUnavailableError, isPageNoAccessError, unicodeLength } from '../permissionRequestRules'
import {
  accessCan,
  ADD_ROLE_OPTIONS,
  audienceAvatarIsGeneric,
  audienceAvatarText,
  canFromLegacyRole,
} from '../permissionRules'
import BlockEditor from '../editor/BlockEditor.vue'
import { isAtomicBlockElement } from '../editor/cursorPosition'
import { planTablePageScroll } from '../editor/tableKeyboard'
import BoardEditor from '../board/BoardEditor.vue'
import { emitBoardExit, openBoardId, titleBlurClearsCursor } from '../board/boardEvents'
import {
  boundsToContent, boundsToRect, clipCaretRect, clipRectExcluding, createTrailingRecompute,
  naturalCellLeft, NO_STICKY_DISPLACEMENT, overlayClipPath, rectsOverlap,
  removeStickyDisplacement, stickyDisplacement, viewportPointToContent,
  type Bounds, type BoxRect, type StickyDisplacement,
} from '../board/remoteCursorAnchor'
import {
  clearInlineEdit, cursorColor, effectiveEditingBoardId, inlineEditState, mergedEditingBoardId,
  presencePayload, presenceReaders, presenceStateKey, selfUserId,
} from '../board/boardPresence'
import { mergeArticle, mergeTitle } from '../editor/mergeContent'
import CommentPanel from '../components/CommentPanel.vue'
import AppIcon from '../components/AppIcon.vue'
import HistoryPanel from '../components/HistoryPanel.vue'
import TocPanel from '../components/TocPanel.vue'
import { createPage } from '../components/treeActions'
import ImportDialog from '../components/ImportDialog.vue'
import SharePanel from '../components/SharePanel.vue'
import CollaboratorManager from '../components/CollaboratorManager.vue'
import PermissionSettingsDialog from '../components/PermissionSettingsDialog.vue'
import TransferOwnerDialog from '../components/TransferOwnerDialog.vue'
import DocumentInfoDialog from '../components/DocumentInfoDialog.vue'
import PermissionRequestDialog from '../components/PermissionRequestDialog.vue'
import { exportPageDocx, exportPageMarkdown, exportPagePdf, exportZip, type PageExportResult } from '../transfer/exporter'
import { chooseSaveTarget, safeName } from '../transfer/files'
import { subscribeNotifications, subscribePage } from '../live/sharedLiveClient'
import {
  createPermissionContextRefreshQueue,
  permissionContextChangeKey,
} from '../permissionContextLive'

const props = defineProps<{ pageKey: string }>()
const spaces = useSpaces()
const shortcuts = useShortcuts()
const boardStore = useBoardStore()
const router = useRouter()
const route = useRoute()
const auth = useAuth()
const notifications = useNotifications()
const SAVE_DELAY = 800
/** While the user types without pausing, still persist at least this often. */
const MAX_SAVE_DELAY = 2000
/** How many times a conflicted save is rebased onto the latest version before giving up. */
const MERGE_ATTEMPTS = 3
/** How often an open page checks whether someone else saved it or started reading. */
const LIVE_SYNC_MS = 1500

const page = ref<PageDetail | null>(null)
/** Numeric primary key used by the APIs; article URLs only carry {@link props.pageKey}. */
const pageId = computed(() => page.value?.id ?? null)
const pageKey = computed(() => page.value?.publicId ?? (typeof props.pageKey === 'string' ? props.pageKey : null))
const access = ref<PageAccess | null>(null)
const noAccess = ref(false)
const noAccessMessage = ref('你无权访问此文档')
const unavailableMode = ref<'request' | 'generic' | null>(null)
const permissionContext = ref<PermissionRequestContext | null>(null)
const permissionContextLoading = ref(false)
const permissionContextError = ref('')
const requestFormOpen = ref(false)
const requestRole = ref<PageSettingRole | null>(null)
const requestNote = ref('')
const requestSubmitting = ref(false)
const requestSubmitError = ref('')
let permissionContextSequence = 0
type ActiveDialog = 'share' | 'collaborators' | 'permissionRequests' | 'settings' | 'transfer' | 'info'
const activeDialog = ref<ActiveDialog | null>(null)
const dialogReturnSelector = ref('.more-trigger-btn')
const loadError = ref('')
const title = ref('')
const icon = ref('')
const content = ref('')
/** Effective page role comes from /access once loaded, falling back to the page detail. */
const effectiveRole = computed<PageRoleValue>(() =>
  access.value?.effectiveRole ?? page.value?.effectiveRole ?? canFromLegacyRole(page.value?.myRole))
const canEditContent = computed(() => effectiveRole.value === 'edit' || effectiveRole.value === 'manage')
const canManagePage = computed(() => effectiveRole.value === 'manage')
const canComment = computed(() => accessCan(access.value, 'comment', true))
const canCopyContent = computed(() => accessCan(access.value, 'copy', true))
const canExportContent = computed(() => accessCan(access.value, 'export', canEditContent.value))
const canManageCollaborators = computed(() =>
  accessCan(access.value, 'manageCollaborators', canManagePage.value))
const canViewAudience = computed(() => accessCan(access.value, 'viewAudience', true))
const canOpenPermissionSettings = computed(() => canManagePage.value)
const canTransferOwner = computed(() => accessCan(access.value, 'transferOwner', false))
const spaceVisibility = computed<Visibility>(() =>
  spaces.list.find((item) => item.id === page.value?.spaceId)?.visibility ?? 'private')
const canonicalPageUrl = computed(() => {
  if (!page.value) return ''
  const href = router.resolve({ name: 'page', params: pageRouteParams() }).href
  return new URL(href, location.href).href
})
const permissionRequestRoles = computed(() => {
  const available = permissionContext.value?.request.requestableRoles ?? []
  return ADD_ROLE_OPTIONS.filter((option) => available.includes(option.value))
})
const requestNoteLength = computed(() => unicodeLength(requestNote.value))
const requestRoleLabel = computed(() =>
  ADD_ROLE_OPTIONS.find((option) => option.value === requestRole.value)?.label ?? '未选择')

function permissionRoleLabel(role: PageSettingRole | null | undefined): string {
  return ADD_ROLE_OPTIONS.find((option) => option.value === role)?.label ?? '无'
}

function blockReasonText(reason: PermissionRequestContext['request']['blockReason']): string {
  switch (reason) {
    case 'PENDING': return '你的申请正在等待审批'
    case 'ALREADY_EFFECTIVE': return '你已拥有全部可申请权限'
    case 'SPACE_MEMBER_REQUIRED': return '只有当前空间活跃成员可以提交权限申请'
    case 'APPROVED_ROLE_ACTIVE': return '已批准的权限当前仍然有效'
    case 'PAGE_DELETED': return '页面已删除，无法继续申请'
    default: return ''
  }
}
const headings = ref<TocHeading[]>([])
/** Stable, shareable fragment for each heading (duplicates get -2, -3, …). */
const headingSlugsByIndex = computed<Map<number, string>>(() => buildHeadingSlugs(headings.value))
/**
 * Live title-link context handed to history previews (PRD v3.2 D-11/5.5/AC-44): the
 * current article's origin, key and real-time heading slugs, never the snapshot's.
 */
const previewTitleLinkContext = computed<TitleLinkContext>(() => ({
  origin: typeof window === 'undefined' ? '' : window.location.origin,
  pageKey: pageKey.value,
  headingSlugs: new Set(headingSlugsByIndex.value.values()),
}))
const activeHeading = ref(-1)
const scrollRef = ref<HTMLElement | null>(null)
const commentRailRef = ref<InstanceType<typeof CommentPanel> | null>(null)
const pageScrollbar = ref<HTMLElement | null>(null)
const pageScrollMetrics = ref({ visible: false, top: 0, height: 32 })
const pageScrollbarTop = computed(() => pageScrollMetrics.value.top)
const pageScrollbarActive = ref(false)
const flashRect = ref<{ top: number; left: number; width: number; height: number } | null>(null)
const flashTick = ref(0)
let scrollFrame = 0
let scrollbarFrame = 0
let pageScrollAnimationFrame = 0
let scrollbarHideTimer: ReturnType<typeof setTimeout> | undefined
let scrollbarObserver: ResizeObserver | undefined
// Remote-overlay anchoring (T29): track layout changes and nested scroll containers, not
// only the main article scroll, so coordinates never go stale.
let cursorObserver: ResizeObserver | undefined
let cursorMutationObserver: MutationObserver | undefined
let cursorObservedScroll: HTMLElement | null = null
let cursorObservedCanvas: Element | null = null
let cursorObservedDoc: Element | null = null
let cursorObservedBody: Element | null = null
let cursorObservedTitle: Element | null = null
let cursorMutationRoot: Element | null = null
let cursorScrollActivityTimer: ReturnType<typeof setTimeout> | undefined
const CURSOR_SCROLL_SETTLE_MS = 140
const cursorLayoutRecompute = createTrailingRecompute(() => scheduleCursorMarks(), {
  delayMs: 80,
  maxDelayMs: 250,
})
type ScrollbarDrag =
  | { mode: 'page'; startY: number; startScroll: number }
  | { mode: 'comments'; startY: number; startPosition: number }
let scrollbarDrag: ScrollbarDrag | null = null
let flashTimer: ReturnType<typeof setTimeout> | undefined
const commentAnchors = ref<CommentAnchor[]>([])
const draftCommentAnchors = ref<TextAnchor[]>([])
const comments = ref<Comment[]>([])
// Title drafts are painted by the title overlay, not the body editor. Keep the original
// array index so negative ids still map back to draftCommentAnchors on click.
const draftCommentMarks = computed<CommentAnchor[]>(() =>
  draftCommentAnchors.value
    .map((anchor, index) => ({ anchor, index }))
    .filter(({ anchor }) => anchorScope(anchor) !== 'title')
    .map(({ anchor, index }) => ({ ...anchor, id: -(index + 1) })),
)
const selectionAnchor = ref<TextAnchor | null>(null)
const selectionTop = ref<number | null>(null)
const activeComment = ref<{
  id: number
  request: number
  preserve?: 'card' | 'anchor'
  /** Article anchors only turn yellow when the quote in the comment box is clicked. */
  highlight?: boolean
} | null>(null)
const activeDraftAnchor = ref<TextAnchor | null>(null)
/**
 * The draft composer this tab is writing. Unlike activeDraftAnchor (which follows the
 * highlighted card in the rail), this is kept until the draft is submitted, removed or the
 * panel closes, so focusing the composer never clears the "commenting" presence.
 */
const composingAnchor = ref<TextAnchor | null>(null)
const activeDraftMarkId = computed(() => {
  if (!activeDraftAnchor.value) return null
  const index = draftCommentAnchors.value.findIndex((anchor) =>
    sameTextAnchor(anchor, activeDraftAnchor.value))
  return index >= 0 ? -(index + 1) : null
})
/**
 * Yellow number badges in the right gutter, the way Feishu keeps collapsed comment
 * threads visible on the line they were written on. Hovering a badge previews the
 * anchor; clicking opens the comment rail on that thread.
 */
const hoveredMarginCommentIds = ref<number[]>([])
const commentMarginMarkers = ref<{
  ids: number[]
  count: number
  top: number
  left: number
}[]>([])
let commentMarginFrame = 0
let commentMarginObserver: ResizeObserver | undefined
let commentMarginBody: HTMLElement | null = null
const bodyCommentAnchors = computed(() => {
  const activeId = activeComment.value?.id ?? activeDraftMarkId.value
  const highlight = activeComment.value?.highlight !== false
  return [...commentAnchors.value, ...draftCommentMarks.value]
    .map((anchor) => {
      if (anchor.id === activeId && highlight) return { ...anchor, active: true }
      if (hoveredMarginCommentIds.value.includes(anchor.id)) return { ...anchor, active: true }
      return anchor
    })
})
let commentFocusRequest = 0
const hasFullTextComments = computed(() => comments.value.some((comment) =>
  comment.anchorStart == null && comment.anchorEnd == null && !comment.quote,
))
const hasDocumentContent = computed(() =>
  /<(?:img|table|video|audio|iframe)\b/i.test(content.value) ||
  content.value.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/gi, ' ').trim().length > 0,
)
const pageLikers = computed(() => page.value?.likers ?? [])
const status = ref<'saved' | 'dirty' | 'saving' | 'error' | 'conflict'>('saved')
const panel = ref<'comments' | 'history' | null>(null)
const iconPicker = ref(false)
const docIconRow = ref<HTMLElement | null>(null)
const editorRef = ref<InstanceType<typeof BlockEditor>>()
const titleRef = ref<HTMLTextAreaElement | null>(null)
const titleWrap = ref<HTMLElement | null>(null)
const titleCommentRects = ref<{
  id: number
  top: number
  left: number
  width: number
  height: number
  active: boolean
}[]>([])
const titleCommentBubble = ref<{ top: number; left: number; start: number; end: number } | null>(null)
let titleCommentRange: { start: number; end: number } | null = null
let titleVisualFrame = 0
/** Cached hidden mirror used to measure title caret/selection boxes. */
let titleMirrorEl: HTMLDivElement | null = null
let titleMirrorText: Text | null = null
/** Bumped to remount the editor at a new collaborative version after a reset. */
const editorKey = ref(0)
/** Overflow menu: favourite, copy link, import/export. Keeps the header to a few icons. */
const moreMenuOpen = ref(false)
const moreMenu = ref<HTMLElement | null>(null)
const importOpen = ref(false)
const exporting = ref(false)
type ExportKind = 'md' | 'pdf' | 'docx' | 'zip'
const EXPORT_LABEL: Record<ExportKind, string> = {
  md: 'Markdown',
  pdf: 'PDF',
  docx: 'Word',
  zip: '压缩包',
}
const EXPORT_EXTENSION: Record<ExportKind, string> = {
  md: 'md',
  pdf: 'pdf',
  docx: 'docx',
  zip: 'zip',
}
const exportState = ref<{ title: string; detail: string; progress: number } | null>(null)
let exportStateTimer: ReturnType<typeof setTimeout> | undefined
const hasChildren = computed(() => pageId.value != null && spaces.pages.some((p) => p.parentId === pageId.value))
const commentCount = computed(() =>
  comments.value.reduce((total, comment) => total + commentThreadCount(comment), 0))

/** Everyone whose open tab is currently heartbeating this page (including this user). */
const readers = ref<PageReader[]>([])
/** The board blocks read the same list through the shared presence module. */
watch(readers, (value) => { presenceReaders.value = value }, { immediate: true })
watch(() => auth.user?.id ?? null, (id) => { selfUserId.value = id }, { immediate: true })
/**
 * Board editing presence (PRD board-editing-presence F-1): BoardEditor reports whether the
 * full screen editor is open and editable in edit mode; a hidden tab clears the report while
 * keeping the user in the reader list.
 */
const boardEditing = ref(false)
const tabHidden = ref(false)
/** Mirrors `canEdit` (declared later) so the presence computeds can stay above the editor code. */
const articleEditable = ref(false)
/** Full screen editor's board while it is open + editable + edit mode. */
const fullscreenEditingBoardId = computed(() => effectiveEditingBoardId({
  openBoardId: openBoardId.value,
  boardEditing: boardEditing.value,
  tabHidden: tabHidden.value,
}))
/**
 * The single board this tab reports as editing (PRD board-editing-presence F-1/F-2/F-9):
 * full screen editing wins, otherwise an inline preview modification (active or within its
 * 3s hold). Opening the full screen editor clears any inline report so the two never linger.
 */
const editingBoardId = computed(() => mergedEditingBoardId({
  fullscreenBoardId: fullscreenEditingBoardId.value,
  inline: inlineEditState.value,
  canEdit: articleEditable.value,
  tabHidden: tabHidden.value,
  now: Date.now(),
}))
watch(openBoardId, (id) => { if (id != null) clearInlineEdit() })
function onBoardEditingChange(editing: boolean) {
  boardEditing.value = editing
}
/** At most this many avatars are drawn; the rest collapse into a count bubble. */
const READER_AVATAR_LIMIT = 5
const visibleReaders = computed(() => readers.value.slice(0, READER_AVATAR_LIMIT))
const hiddenReaderCount = computed(() => Math.max(0, readers.value.length - READER_AVATAR_LIMIT))
const readerNames = computed(() => readers.value.map((reader) => reader.name).join('、'))
const commentingReaders = computed(() => readers.value.filter((reader) =>
  reader.id !== auth.user?.id && reader.commentBlock != null))
const commentPresenceLabel = computed(() => {
  const list = commentingReaders.value
  if (!list.length) return ''
  return list.length === 1
    ? `${list[0].name} 正在评论…`
    : `${list[0].name} 等 ${list.length} 人正在评论…`
})
const readersOpen = ref(false)
const readerMenu = ref<HTMLElement | null>(null)

/** The small profile card opened by clicking an @mention in the article. */
interface MentionProfile {
  id: number
  username: string
  name: string
  department: string | null
}
interface MentionCard {
  id: number
  /** Name from the document, shown while the profile loads. */
  name: string
  /** Position in the article's scrolling coordinate space. */
  top: number
  left: number
}
const MENTION_CARD_WIDTH = 264
/** Roughly the rendered height; used to decide whether the card fits below the mention. */
const MENTION_CARD_HEIGHT = 150
const mentionCard = ref<MentionCard | null>(null)
const mentionProfile = ref<MentionProfile | null>(null)
const mentionLoading = ref(false)

function closeMentionCard() {
  mentionCard.value = null
  mentionProfile.value = null
  mentionLoading.value = false
}

function avatarText(name: string): string {
  return (name || '?').trim().slice(0, 1)
}

/** Clicking an @mention opens the person's card right under the mention, never off-screen. */
function onMentionClick(mention: { id: number; name: string; rect: { top: number; bottom: number; left: number; right: number } }) {
  const scroll = scrollRef.value
  if (!scroll) return
  const box = scroll.getBoundingClientRect()
  const left = Math.min(
    Math.max(8, mention.rect.left - box.left + scroll.scrollLeft),
    Math.max(8, box.width - MENTION_CARD_WIDTH - 8),
  )
  const top = mention.rect.bottom - box.top + scroll.scrollTop + 6
  // Flip above the mention when there is no room below in the viewport, since scrolling
  // would dismiss the card.
  const placeAbove = window.innerHeight - mention.rect.bottom < MENTION_CARD_HEIGHT + 12 &&
    mention.rect.top > MENTION_CARD_HEIGHT + 12
  mentionCard.value = {
    id: mention.id,
    name: mention.name,
    top: placeAbove ? mention.rect.top - box.top + scroll.scrollTop - 6 - MENTION_CARD_HEIGHT : top,
    left,
  }
  mentionProfile.value = null
  mentionLoading.value = true
  void loadMentionProfile(mention.id)
}

async function loadMentionProfile(id: number) {
  try {
    const data = await api.get<{ user: MentionProfile }>(`/auth/users/${id}`)
    if (mentionCard.value?.id === id) mentionProfile.value = data.user
  } catch (e) {
    if (mentionCard.value?.id === id) {
      closeMentionCard()
      toast(errorMessage(e), 'error')
    }
  } finally {
    if (mentionCard.value?.id === id) mentionLoading.value = false
  }
}

/** Editors can view the article in a clean read-only mode; the choice sticks across pages. */
const READ_MODE_KEY = 'kb.page-mode'
const readMode = ref(localStorage.getItem(READ_MODE_KEY) === 'read')
const modeMenuOpen = ref(false)
const modeMenu = ref<HTMLElement | null>(null)

function onDocumentPointerDown(event: PointerEvent) {
  const target = event.target as Node
  if (iconPicker.value && docIconRow.value && !docIconRow.value.contains(target)) {
    iconPicker.value = false
  }
  if (readersOpen.value && readerMenu.value && !readerMenu.value.contains(target)) {
    readersOpen.value = false
  }
  if (modeMenuOpen.value && modeMenu.value && !modeMenu.value.contains(target)) {
    modeMenuOpen.value = false
  }
  if (moreMenuOpen.value && moreMenu.value && !moreMenu.value.contains(target)) {
    moreMenuOpen.value = false
  }
  // A click on another @mention replaces the card; anywhere else dismisses it.
  if (mentionCard.value && !(target instanceof Element && (target.closest('[data-mention-id]') || target.closest('.mention-card')))) {
    closeMentionCard()
  }
}
let presenceTimer: ReturnType<typeof setInterval> | undefined
/** Set when the page unmounts: late watcher callbacks must not send presence after the leave DELETE. */
let presenceStopped = false

/** Sentinel block index: the cursor is inside the page title, not the article body. */
const TITLE_CURSOR_BLOCK = -1

type CursorPosition = {
  /** Moving side of the selection: where the caret is drawn. -1 means the page title. */
  blockIndex: number
  offset: number
  /** Fixed side of the selection; absent when the selection is collapsed to a caret. */
  endBlockIndex?: number
  endOffset?: number
}
/** Caret this tab last announced; null in read mode / after blur. */
let currentCursor: CursorPosition | null = null
/** Quoted range of the selection-comment composer this tab currently has open. */
let currentCommentCursor: CursorPosition | null = null
let cursorTimer: ReturnType<typeof setTimeout> | undefined
let lastPresenceKey = ''
let lastCursorAt = 0
/** Selection changes can be very frequent; share at most this often. */
const CURSOR_THROTTLE_MS = 150

/** Identity of a caret/selection; a new range must be sent even at the same start. */
function cursorKey(cursor: CursorPosition | null): string {
  if (!cursor) return 'none'
  const end = cursor.endBlockIndex != null && cursor.endOffset != null
    ? `${cursor.endBlockIndex}:${cursor.endOffset}`
    : ''
  return `${cursor.blockIndex}:${cursor.offset}:${end}`
}

/** Identity of everything this tab broadcasts; duplicated positions must not re-send. */
function presenceKey(): string {
  return presenceStateKey(cursorKey(currentCursor), cursorKey(currentCommentCursor), editingBoardId.value)
}

/**
 * Presence is best-effort: a failed beat must never interrupt reading or editing. Refreshing
 * on every beat also picks up people who just opened or closed the page.
 */
async function heartbeat() {
  if (presenceStopped || !hasActiveSession(auth) || document.visibilityState !== 'visible') return
  const key = pageKey.value
  if (!key) return
  try {
    const sentKey = presenceKey()
    const data = await api.post<{ readers: PageReader[] }>(
      `/pages/${encodeURIComponent(key)}/presence`,
      presencePayload(currentCursor, currentCommentCursor, editingBoardId.value))
    readers.value = data.readers
    // A change made while the beat was on the wire must still be sent by its own watch.
    lastPresenceKey = sentKey
    lastCursorAt = Date.now()
  } catch (e) {
    if (handleReadForbidden(e)) return
    // Otherwise ignore: the next beat retries.
  }
}

/** A throttled caret/selection update; readers draw it next to the editor's name. */
function onCursor(cursor: CursorPosition | null) {
  currentCursor = cursor
  if (presenceKey() === lastPresenceKey) return
  if (!cursor) {
    clearTimeout(cursorTimer)
    cursorTimer = undefined
    void sendPresence()
    return
  }
  const delay = Math.max(0, CURSOR_THROTTLE_MS - (Date.now() - lastCursorAt))
  if (!cursorTimer) {
    cursorTimer = setTimeout(() => {
      cursorTimer = undefined
      void sendPresence()
    }, delay)
  }
}

async function sendPresence() {
  if (presenceStopped || !hasActiveSession(auth)) return
  const key = presenceKey()
  if (key === lastPresenceKey) return
  const page = pageKey.value
  if (!page) return
  lastPresenceKey = key
  lastCursorAt = Date.now()
  try {
    const data = await api.post<{ readers: PageReader[] }>(
      `/pages/${encodeURIComponent(page)}/presence`,
      presencePayload(currentCursor, currentCommentCursor, editingBoardId.value))
    if (data.readers) readers.value = data.readers
  } catch (e) {
    lastPresenceKey = '' // retry with the next selection change or heartbeat
    handleReadForbidden(e)
  }
}

// Entering / leaving edit mode, closing the board or hiding the tab reports at once; this
// path is not behind the caret's throttle (PRD F-2, F-7).
watch(editingBoardId, () => { void sendPresence() })

/** Presence coordinate of the range a selection-comment composer is quoting. */
function commentCursorForAnchor(anchor: TextAnchor): CursorPosition | null {
  if (anchorScope(anchor) === 'title') {
    const range = resolveTitleAnchor(anchor)
    if (!range) return null
    return {
      blockIndex: TITLE_CURSOR_BLOCK,
      offset: range.end,
      endBlockIndex: TITLE_CURSOR_BLOCK,
      endOffset: range.start,
    }
  }
  return editorRef.value?.cursorForAnchor(anchor) ?? null
}

/** Announce (or clear) the quoted range when the composer opens, closes or the body moves. */
function updateCommentPresence() {
  const anchor = composingAnchor.value
  const next = anchor ? commentCursorForAnchor(anchor) : null
  const changed = cursorKey(next) !== cursorKey(currentCommentCursor)
  currentCommentCursor = next
  if (changed) void sendPresence()
}

let commentPresenceTimer: ReturnType<typeof setTimeout> | undefined
function scheduleCommentPresence() {
  clearTimeout(commentPresenceTimer)
  commentPresenceTimer = setTimeout(updateCommentPresence, 200)
}

watch(composingAnchor, () => { void nextTick().then(updateCommentPresence) }, { immediate: true })
watch(content, () => {
  if (composingAnchor.value) scheduleCommentPresence()
})

/**
 * Chrome reports selectionDirection "none" for selections made with the mouse, so the drag
 * endpoint is tracked from the pointer instead: the head of a mouse selection is whichever
 * end of the range sits closer to where the pointer currently/last was.
 */
let titlePointerDownAt: { x: number; y: number } | null = null
let titlePointerDrag: { x: number; y: number } | null = null

function onTitlePointerDown(e: PointerEvent) {
  titlePointerDownAt = { x: e.clientX, y: e.clientY }
  titlePointerDrag = null
}

function onTitlePointerMove(e: PointerEvent) {
  if (!titlePointerDownAt) return
  if (Math.abs(e.clientX - titlePointerDownAt.x) + Math.abs(e.clientY - titlePointerDownAt.y) > 3) {
    titlePointerDrag = { x: e.clientX, y: e.clientY }
  }
}

function onTitlePointerUp(e: PointerEvent) {
  if (titlePointerDownAt) {
    if (Math.abs(e.clientX - titlePointerDownAt.x) + Math.abs(e.clientY - titlePointerDownAt.y) > 3) {
      titlePointerDrag = { x: e.clientX, y: e.clientY }
    }
    titlePointerDownAt = null
  }
  onTitleSelectionChange()
}

/** The end of a mouse-dragged title selection nearest to the pointer, or null if unmeasurable. */
function titlePointerHead(start: number, end: number): number | null {
  const pointer = titlePointerDrag
  if (!pointer) return null
  const distance = (offset: number): number | null => {
    const geometry = measureTitle(offset, null)
    if (!geometry) return null
    const rect = geometry.caret
    const lineGap = pointer.y < rect.top
      ? rect.top - pointer.y
      : pointer.y > rect.bottom
        ? pointer.y - rect.bottom
        : 0
    return lineGap * 1000 + Math.abs(pointer.x - rect.left)
  }
  const startDistance = distance(start)
  const endDistance = distance(end)
  if (startDistance == null || endDistance == null) return null
  return startDistance <= endDistance ? start : end
}

/**
 * The title's caret/selection, reported with the same head/anchor shape as body cursors.
 * Textareas expose selectionStart/End but not a caret rectangle, so readers measure the
 * offsets against a mirror of the input; the sentinel block index marks the title.
 */
function titleCursor(): CursorPosition | null {
  const textarea = titleRef.value
  if (!textarea || !canEdit.value || document.activeElement !== textarea) return null
  const start = textarea.selectionStart ?? 0
  const end = textarea.selectionEnd ?? 0
  const direction = textarea.selectionDirection
  let head = end
  if (direction === 'backward') head = start
  else if (direction !== 'forward' && start !== end) head = titlePointerHead(start, end) ?? end
  const cursor: CursorPosition = {
    blockIndex: TITLE_CURSOR_BLOCK,
    offset: head,
  }
  if (start !== end) {
    cursor.endBlockIndex = TITLE_CURSOR_BLOCK
    cursor.endOffset = head === start ? end : start
  }
  return cursor
}

function emitTitleCursor() {
  const cursor = titleCursor()
  if (cursor) onCursor(cursor)
}

function onTitleBlur() {
  titlePointerDownAt = null
  titlePointerDrag = null
  titleCommentBubble.value = null
  scheduleTitleVisuals()
  // Keep the cosmetic slug in the address bar in sync once the title edit settles.
  if (page.value) canonicalizePageUrl({ ...page.value, title: title.value })
  // Moving into the text editor itself lets it announce its own caret; clearing here could
  // race with that update and leave readers without a cursor until the next movement. Any
  // other focus target — including node views inside .doc-body such as the embedded board
  // preview canvas, which never report a body cursor — must clear the title cursor.
  window.setTimeout(() => {
    if (!titleBlurClearsCursor(document.activeElement)) return
    onCursor(null)
  }, 0)
}

function onDocumentSelectionChange() {
  if (document.activeElement === titleRef.value) onTitleSelectionChange()
}

/**
 * Re-announces the caret still owned by the title or body editor after the tab returns
 * from the background. The hidden tab cleared its cursor and browsers do not re-fire
 * focus/selection events on return; only the editor that actually has focus reports.
 */
function refreshActiveCursor() {
  if (document.visibilityState !== 'visible') return
  if (document.activeElement === titleRef.value) emitTitleCursor()
  editorRef.value?.refreshCursor()
}

function onVisibilityChange() {
  if (document.visibilityState === 'visible') {
    tabHidden.value = false
    // Report the caret before the heartbeat so the immediate beat carries it too.
    refreshActiveCursor()
    void heartbeat()
    // Background tabs may not have received every SSE event; catch up once on return even
    // while the live channel reports itself open.
    void syncFromServer(true)
    // The cursor was cleared when the tab went to the background; announce it again.
    if (composingAnchor.value) void nextTick().then(updateCommentPresence)
    return
  }
  if (hasActiveSession(auth) && (status.value === 'dirty' || status.value === 'error')) void save()
  // Leaving the tab means the caret, any open composer and board editing are no longer live.
  tabHidden.value = true
  clearInlineEdit()
  currentCursor = null
  currentCommentCursor = null
  void sendPresence()
}

function stopPresence() {
  presenceStopped = true
  clearInterval(presenceTimer)
  presenceTimer = undefined
  const key = pageKey.value
  // After logout the cookie is gone; skipping this DELETE avoids a stray 401 on the login page.
  if (key && hasActiveSession(auth)) void api.del<{ ok: boolean }>(`/pages/${encodeURIComponent(key)}/presence`).catch(() => {})
}

interface PageState {
  changed: boolean
  revision: number
  title?: string
  icon?: string
  content?: string
  updatedAt?: string
  updatedBy?: string
  /** Ride along on every poll so new readers show up without waiting for a heartbeat. */
  readers?: PageReader[]
}

let syncTimer: ReturnType<typeof setInterval> | undefined
let syncing = false

interface ScrollAnchor {
  /** Scroll offset at capture time, used when the anchor block itself was rewritten. */
  scrollTop: number
  /** Position of the topmost visible block relative to the scroll viewport. */
  top?: number
  index?: number
  text?: string
}

/** Remembers the block the reader is looking at, so a remote update does not move it. */
function captureScrollAnchor(): ScrollAnchor {
  const scroll = scrollRef.value
  const doc = scroll?.querySelector('.doc-body')
  const scrollTop = scroll?.scrollTop ?? 0
  if (!scroll || !doc) return { scrollTop }
  const boxTop = scroll.getBoundingClientRect().top
  const children = Array.from(doc.children)
  for (let index = 0; index < children.length; index++) {
    const rect = children[index].getBoundingClientRect()
    if (rect.bottom > boxTop) {
      return {
        scrollTop,
        top: rect.top - boxTop,
        index,
        text: (children[index].textContent || '').trim().slice(0, 80),
      }
    }
  }
  return { scrollTop }
}

/** Puts the captured block back at the same viewport offset after the body was replaced. */
function restoreScrollAnchor(saved: ScrollAnchor) {
  const scroll = scrollRef.value
  if (!scroll) return
  const doc = scroll.querySelector('.doc-body')
  const children = doc ? Array.from(doc.children) : []
  let target: Element | undefined
  if (saved.text != null && saved.index != null) {
    // Prefer the same passage; if it was edited, fall back to the same position in the document.
    let bestDistance = Number.POSITIVE_INFINITY
    children.forEach((element, index) => {
      if ((element.textContent || '').trim().slice(0, 80) !== saved.text) return
      const distance = Math.abs(index - saved.index!)
      if (distance < bestDistance) {
        bestDistance = distance
        target = element
      }
    })
    if (!target) target = children[saved.index]
  }
  if (target && saved.top != null) {
    const boxTop = scroll.getBoundingClientRect().top
    scroll.scrollTop += target.getBoundingClientRect().top - boxTop - saved.top
  } else {
    scroll.scrollTop = saved.scrollTop
  }
}

interface SelectionRect {
  top: number
  left: number
  width: number
  height: number
}

interface CursorMark {
  id: number
  name: string
  color: string
  top: number
  left: number
  width: number
  height: number
  /** Whether the caret itself is inside its visible clip region. */
  visible: boolean
  /** `clip-path: inset(...)` that keeps the caret name tag inside the clip bounds. */
  clipPath: string
  /** True when the name tag would leave the clip bounds or overlap a sticky cell. */
  nameHidden: boolean
  /** Place the name tag below the caret when there is no room above (top row of a table). */
  nameBelow: boolean
  /** One rectangle per visual line of the remote reader's selection. */
  selections: SelectionRect[]
}

interface CommentMark {
  id: number
  name: string
  color: string
  /** Quoted range, one rectangle per visual line (already clipped and de-occluded). */
  selections: SelectionRect[]
  labelTop: number
  labelLeft: number
  /** Visible clip region for the comment flag, in the article's content coordinates. */
  clip: BoxRect
}

/** Other editors' carets, positioned in the article's scrolling coordinate space. */
const cursorMarks = ref<CursorMark[]>([])
/** Open selection-comment composers, anchored to the quoted range. */
const commentMarks = ref<CommentMark[]>([])
let cursorFrame = 0

/** Converts selected line boxes to the scrolling article's coordinates, dropping duplicates. */
function toSelectionRects(lines: LineRect[], box: DOMRect, scroll: HTMLElement): SelectionRect[] {
  const rects: SelectionRect[] = []
  for (const line of lines) {
    if (line.width < 1 || line.height < 1) continue
    const point = viewportPointToContent(
      { top: line.top, left: line.left },
      { top: box.top, left: box.left },
      { top: scroll.scrollTop, left: scroll.scrollLeft },
    )
    const candidate = {
      top: point.top,
      left: point.left,
      width: line.width,
      height: line.height,
    }
    // Inline elements can make the browser report overlapping boxes for one line;
    // filling both would render that line twice as dark.
    const covered = rects.some(area =>
      candidate.top >= area.top - 0.5 && candidate.top + candidate.height <= area.top + area.height + 0.5 &&
      candidate.left >= area.left - 0.5 && candidate.left + candidate.width <= area.left + area.width + 0.5)
    if (!covered) rects.push(candidate)
  }
  return rects
}

const CURSOR_STRUCTURE_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH',
  'FIGURE', 'FIGCAPTION',
])

interface CaretPoint {
  node: Node
  offset: number
}

interface CaretToken {
  kind: 'text' | 'break'
  node: Text | Element
}

/**
 * Hard breaks are real cursor stops, while ProseMirror's trailing break is only a
 * contenteditable rendering aid. Counting real breaks keeps "end of this line" and "start of
 * the next line" distinct in the block/offset presence format.
 */
function isCursorHardBreak(node: Node): boolean {
  if (node.nodeType !== Node.ELEMENT_NODE || (node as Element).tagName !== 'BR') return false
  const element = node as Element
  return !element.classList.contains('ProseMirror-trailingBreak') &&
    !element.classList.contains('ProseMirror-separator')
}

function cursorFlatSize(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.length
  if (node.nodeType !== Node.ELEMENT_NODE) return 0
  if (isCursorHardBreak(node)) return 1
  const element = node as Element
  let size = CURSOR_STRUCTURE_TAGS.has(element.tagName) ? 1 : 0
  for (let child = element.firstChild; child; child = child.nextSibling) size += cursorFlatSize(child)
  return size
}

function resolveCursorPoint(node: Node, base: number, target: number): CaretPoint | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const length = (node as Text).data.length
    return target >= base && target <= base + length ? { node, offset: target - base } : null
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const element = node as Element
  let cursor = base
  if (CURSOR_STRUCTURE_TAGS.has(element.tagName)) {
    cursor += 1
    if (target === cursor) return { node: element, offset: 0 }
    if (target < cursor) return null
  }
  for (let index = 0; index < element.childNodes.length; index++) {
    if (target === cursor) return { node: element, offset: index }
    const child = element.childNodes[index]
    if (isCursorHardBreak(child)) {
      if (target === cursor + 1) return { node: element, offset: index + 1 }
      cursor += 1
      continue
    }
    const size = cursorFlatSize(child)
    if (size > 0 && target <= cursor + size) {
      const inner = resolveCursorPoint(child, cursor, target)
      if (inner) return inner
    }
    cursor += size
  }
  if (target === cursor) return { node: element, offset: element.childNodes.length }
  return null
}

function cursorPointAt(root: Element, offset: number): CaretPoint | null {
  const target = Math.min(Math.max(0, offset), cursorFlatSize(root))
  if (target === 0) return { node: root, offset: 0 }
  return resolveCursorPoint(root, 0, target)
}

function blockContentOrigin(block: Element): { left: number; top: number } {
  const rect = block.getBoundingClientRect()
  const style = getComputedStyle(block)
  return {
    left: rect.left + (parseFloat(style.borderLeftWidth) || 0) + (parseFloat(style.paddingLeft) || 0),
    top: rect.top + (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.paddingTop) || 0),
  }
}

function caretLayoutBlock(node: Node, root: Element): Element {
  let element = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement
  while (element && element !== root) {
    if (!getComputedStyle(element).display.startsWith('inline')) return element
    element = element.parentElement
  }
  return root
}

function caretLineHeight(block: Element): number {
  const style = getComputedStyle(block)
  const lineHeight = parseFloat(style.lineHeight)
  if (Number.isFinite(lineHeight) && lineHeight > 0) return Math.max(lineHeight, 16)
  const fontSize = parseFloat(style.fontSize)
  return Math.max(Number.isFinite(fontSize) ? fontSize * 1.4 : 16, 16)
}

function caretBox(left: number, top: number, height: number, lineHeight: number): DOMRect {
  const heightAtLeast16 = Math.max(lineHeight, 16)
  return new DOMRect(left, top + (height - heightAtLeast16) / 2, 0, heightAtLeast16)
}

function validCaretRect(rect: DOMRect, lineHeight: number): boolean {
  return rect.height > 0 && rect.height <= lineHeight * 1.5 && rect.width <= 2
}

/**
 * A collapsed range is reliable for a normal text offset, but some engines return the text
 * node's whole multi-line box at boundaries or after line breaks. Reject those oversized boxes
 * and use a one-character probe to recover the active line.
 */
function textCaretRect(text: Text, offset: number, block: Element, lineHeight: number): DOMRect | null {
  const value = text.data
  const at = Math.min(Math.max(offset, 0), value.length)
  const before = at > 0 ? value[at - 1] : ''
  const after = at < value.length ? value[at] : ''
  const atLineBreak = before === '\n' || before === '\r' || after === '\n' || after === '\r'
  if (!atLineBreak) {
    const range = document.createRange()
    range.setStart(text, at)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    if (validCaretRect(rect, lineHeight)) return caretBox(rect.left, rect.top, rect.height, lineHeight)
  }

  const probe = (start: number, end: number, useEnd: boolean): DOMRect | null => {
    const range = document.createRange()
    range.setStart(text, start)
    range.setEnd(text, end)
    const rects = Array.from(range.getClientRects()).filter(rect =>
      rect.height > 0 && rect.height <= lineHeight * 1.5)
    if (!rects.length) return null
    const rect = useEnd ? rects[rects.length - 1] : rects[0]
    return caretBox(useEnd ? rect.right : rect.left, rect.top, rect.height, lineHeight)
  }

  if (at < value.length && after !== '\n' && after !== '\r') {
    const step = value.codePointAt(at)! > 0xffff ? 2 : 1
    const rect = probe(at, Math.min(value.length, at + step), false)
    if (rect) return rect
  }
  if (at > 0 && before !== '\n' && before !== '\r') {
    const step = value.charCodeAt(at - 1) >= 0xdc00 && value.charCodeAt(at - 1) <= 0xdfff ? 2 : 1
    const rect = probe(Math.max(0, at - step), at, true)
    if (rect) return rect
  }
  if (before === '\n' || before === '\r') {
    let previous = at - 1
    let newlines = 0
    while (previous >= 0 && (value[previous] === '\n' || value[previous] === '\r')) {
      newlines++
      previous--
    }
    const previousStep = previous >= 0 && value.charCodeAt(previous) >= 0xdc00 &&
      value.charCodeAt(previous) <= 0xdfff ? 2 : 1
    const rect = previous >= 0 ? probe(Math.max(0, previous + 1 - previousStep), previous + 1, true) : null
    const origin = blockContentOrigin(caretLayoutBlock(text, block))
    if (rect) return caretBox(origin.left, rect.top + newlines * lineHeight, rect.height, lineHeight)
    return caretBox(origin.left, origin.top + newlines * lineHeight, lineHeight, lineHeight)
  }
  return null
}

function collectCaretTokens(node: Node, tokens: CaretToken[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    if ((node as Text).data.length) tokens.push({ kind: 'text', node: node as Text })
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const element = node as Element
  if (isCursorHardBreak(element)) {
    tokens.push({ kind: 'break', node: element })
    return
  }
  if (element.tagName === 'BR') return
  for (let child = element.firstChild; child; child = child.nextSibling) collectCaretTokens(child, tokens)
}

function caretRectForBreak(br: Element, after: boolean, block: Element, lineHeight: number): DOMRect | null {
  const layoutBlock = caretLayoutBlock(br, block)
  const origin = blockContentOrigin(layoutBlock)
  const breakRect = br.getBoundingClientRect()
  if (validCaretRect(breakRect, lineHeight)) {
    return caretBox(
      after ? origin.left : breakRect.left,
      breakRect.top + (after ? lineHeight : 0),
      breakRect.height,
      lineHeight,
    )
  }

  const tokens: CaretToken[] = []
  collectCaretTokens(layoutBlock, tokens)
  const index = tokens.findIndex(token => token.node === br)
  if (index >= 0) {
    if (!after && index > 0 && tokens[index - 1].kind === 'text') {
      const previous = tokens[index - 1].node as Text
      const rect = textCaretRect(previous, previous.data.length, block, lineHeight)
      if (rect) return rect
    }
    if (after && index + 1 < tokens.length && tokens[index + 1].kind === 'text') {
      const next = tokens[index + 1].node as Text
      const rect = textCaretRect(next, 0, block, lineHeight)
      if (rect) return rect
    }

    let previousTextIndex = index - 1
    while (previousTextIndex >= 0 && tokens[previousTextIndex].kind !== 'text') previousTextIndex--
    if (previousTextIndex >= 0) {
      const previous = tokens[previousTextIndex].node as Text
      const rect = textCaretRect(previous, previous.data.length, block, lineHeight)
      if (rect) {
        let breaks = 0
        for (let token = previousTextIndex + 1; token <= index; token++) {
          if (tokens[token].kind === 'break') breaks++
        }
        const top = rect.top + (breaks - (after ? 0 : 1)) * lineHeight
        return caretBox(!after && breaks === 1 ? rect.left : origin.left, top, lineHeight, lineHeight)
      }
    }

    let nextTextIndex = index + 1
    while (nextTextIndex < tokens.length && tokens[nextTextIndex].kind !== 'text') nextTextIndex++
    if (nextTextIndex < tokens.length) {
      const next = tokens[nextTextIndex].node as Text
      const rect = textCaretRect(next, 0, block, lineHeight)
      if (rect) {
        let breaksAfter = 0
        for (let token = index + 1; token < nextTextIndex; token++) {
          if (tokens[token].kind === 'break') breaksAfter++
        }
        const top = rect.top - (breaksAfter + (after ? 0 : 1)) * lineHeight
        return caretBox(origin.left, top, lineHeight, lineHeight)
      }
    }

    const top = origin.top + (index + (after ? 1 : 0)) * lineHeight
    return caretBox(origin.left, top, lineHeight, lineHeight)
  }
  return null
}

function firstCaretRectIn(node: Node, block: Element, lineHeight: number): DOMRect | null {
  if (node.nodeType === Node.TEXT_NODE) return textCaretRect(node as Text, 0, block, lineHeight)
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const element = node as Element
  if (isCursorHardBreak(element)) return caretRectForBreak(element, false, block, lineHeight)
  if (element.tagName === 'BR') {
    const rect = element.getBoundingClientRect()
    return validCaretRect(rect, lineHeight)
      ? caretBox(rect.left, rect.top, rect.height, lineHeight)
      : null
  }
  for (let child = element.firstChild; child; child = child.nextSibling) {
    const rect = firstCaretRectIn(child, block, lineHeight)
    if (rect) return rect
  }
  const rect = element.getBoundingClientRect()
  return rect.height > 0 && rect.height <= lineHeight * 1.5
    ? caretBox(rect.left, rect.top, rect.height, lineHeight)
    : null
}

function lastCaretRectIn(node: Node, block: Element, lineHeight: number): DOMRect | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node as Text
    return textCaretRect(text, text.data.length, block, lineHeight)
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const element = node as Element
  if (isCursorHardBreak(element)) return caretRectForBreak(element, true, block, lineHeight)
  if (element.tagName === 'BR') {
    const rect = element.getBoundingClientRect()
    if (validCaretRect(rect, lineHeight)) {
      return caretBox(rect.left, rect.top, rect.height, lineHeight)
    }
    let previous = element.previousSibling
    while (previous && previous.nodeType !== Node.ELEMENT_NODE) previous = previous.previousSibling
    return previous && isCursorHardBreak(previous)
      ? caretRectForBreak(previous as Element, true, block, lineHeight)
      : null
  }
  for (let child = element.lastChild; child; child = child.previousSibling) {
    const rect = lastCaretRectIn(child, block, lineHeight)
    if (rect) return rect
  }
  const rect = element.getBoundingClientRect()
  return rect.height > 0 && rect.height <= lineHeight * 1.5
    ? caretBox(rect.left, rect.top, rect.height, lineHeight)
    : null
}

function caretRectInfoAt(root: Element, offset: number): { rect: DOMRect; node: Node | null } {
  const lineHeight = caretLineHeight(root)
  const point = cursorPointAt(root, offset)
  if (point) {
    if (point.node.nodeType === Node.TEXT_NODE) {
      const rect = textCaretRect(point.node as Text, point.offset, root, lineHeight)
      if (rect) return { rect, node: point.node }
    } else {
      const element = point.node as Element
      if (isCursorHardBreak(element)) {
        const rect = caretRectForBreak(element, false, root, lineHeight)
        if (rect) return { rect, node: element }
      } else {
        const next = element.childNodes[point.offset]
        if (next) {
          const rect = firstCaretRectIn(next, root, lineHeight)
          if (rect) return { rect, node: next }
        }
        const previous = point.offset > 0 ? element.childNodes[point.offset - 1] : null
        if (previous) {
          const rect = lastCaretRectIn(previous, root, lineHeight)
          if (rect) return { rect, node: previous }
        }
      }
    }
  }
  const origin = caretFallbackOrigin(root, point?.node ?? null)
  return { rect: caretBox(origin.left, origin.top, lineHeight, lineHeight), node: point?.node ?? null }
}

const CARET_BLOCK_SELECTOR = 'td, th, p, h1, h2, h3, h4, h5, h6, li, pre, blockquote'

/**
 * Fallback origin for a caret whose DOM point has no direct text/child rectangle. Inside a
 * table it must stay inside the resolved cell (or row), never jump to the whole table
 * wrapper's top-left corner.
 */
function caretFallbackOrigin(root: Element, pointNode: Node | null): { left: number; top: number } {
  let element: Element | null = pointNode
    ? (pointNode.nodeType === Node.ELEMENT_NODE ? pointNode as Element : pointNode.parentElement)
    : null
  let target: Element | null = null
  let row: Element | null = null
  while (element) {
    if (!row && element.tagName === 'TR') row = element
    if (element.matches(CARET_BLOCK_SELECTOR)) {
      const rect = element.getBoundingClientRect()
      if (rect.width > 0 || rect.height > 0) {
        target = element
        break
      }
    }
    if (element === root) break
    element = element.parentElement
  }
  if (!target && row) {
    const cellRect = row.querySelector('th, td')
    if (cellRect) target = cellRect
  }
  if (!target && root.matches('table, .tableWrapper')) {
    const cell = root.querySelector('th, td')
    if (cell) target = cell
  }
  return blockContentOrigin(target ?? root)
}

/** A sticky table row/column cell's rendered box plus how far it is displaced from flow. */
interface StickyAnchorInfo {
  shift: StickyDisplacement
  rect: DOMRect | null
  element: Element | null
}

/** Cells the editor CSS may stick; matches `editor.css` sticky row/column rules. */
const STICKY_CELL_SELECTOR = [
  'tr[data-sticky-row="true"] > th',
  'tr[data-sticky-row="true"] > td',
  'th[data-sticky-column="true"]',
  'td[data-sticky-column="true"]',
  'table[data-sticky-header="row"] > tbody > tr:first-child > th',
  'table[data-sticky-header="column"] > tbody > tr > th:first-child',
  'table[data-sticky-header="both"] > tbody > tr:first-child > th',
  'table[data-sticky-header="both"] > tbody > tr > th:first-child',
].join(', ')

function stickyInfoForElement(element: Element): StickyAnchorInfo {
  if (element.tagName !== 'TD' && element.tagName !== 'TH') {
    return { shift: NO_STICKY_DISPLACEMENT, rect: null, element: null }
  }
  const row = element.closest('tr')
  if (!row) return { shift: NO_STICKY_DISPLACEMENT, rect: null, element }
  const rect = element.getBoundingClientRect()
  const rowRect = row.getBoundingClientRect()
  if ((!rect.width && !rect.height) || (!rowRect.width && !rowRect.height)) {
    return { shift: NO_STICKY_DISPLACEMENT, rect: null, element }
  }
  // `row.getBoundingClientRect()` reports the row's natural flow position; the sticky cell
  // itself is offset on top. Its horizontal natural position is the row's left edge plus
  // the preceding cells' widths when the column is sticky too.
  const leftStyle = getComputedStyle(element).left
  let naturalLeft = rect.left
  if (leftStyle && leftStyle !== 'auto') {
    const widths: number[] = []
    for (let previous = element.previousElementSibling; previous; previous = previous.previousElementSibling) {
      widths.unshift(previous.getBoundingClientRect().width)
    }
    naturalLeft = naturalCellLeft(rowRect.left, widths)
  }
  const shift = stickyDisplacement(
    { top: rect.top, left: rect.left },
    { top: rowRect.top, left: naturalLeft },
  )
  if (!shift.dx && !shift.dy) return { shift, rect: null, element }
  return { shift, rect, element }
}

/**
 * Finds the nearest `position: sticky` ancestor of a caret/range node and measures how far
 * that cell is displaced from its natural table-flow position. A sticky header cell's rect
 * stays pinned to the reading viewport while the article scrolls; subtracting this shift
 * restores the content coordinate so the caret scrolls away with the article instead of
 * being fixed on screen.
 */
function stickyInfoForNode(node: Node, root: Element): StickyAnchorInfo {
  let element: Element | null = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement
  while (element) {
    if (getComputedStyle(element).position === 'sticky') {
      const info = stickyInfoForElement(element)
      if (info.rect) return info
    }
    if (element === root) break
    element = element.parentElement
  }
  return { shift: NO_STICKY_DISPLACEMENT, rect: null, element: null }
}

/** Currently stuck table cells under a root, with their displacement from flow. */
function collectStickyAnchors(root: Element): StickyAnchorInfo[] {
  const anchors: StickyAnchorInfo[] = []
  const cells = root.querySelectorAll(STICKY_CELL_SELECTOR)
  for (const cell of Array.from(cells)) {
    if (getComputedStyle(cell).position !== 'sticky') continue
    const info = stickyInfoForElement(cell)
    if (info.rect) anchors.push(info)
  }
  return anchors
}

function stickyAnchorsForBlock(block: Element, cache: Map<Element, StickyAnchorInfo[]>): StickyAnchorInfo[] {
  let anchors = cache.get(block)
  if (!anchors) {
    anchors = collectStickyAnchors(block)
    cache.set(block, anchors)
  }
  return anchors
}

/** Nearest table cell containing a DOM node, bounded by the block root. */
function owningCellForNode(node: Node | null, root: Element): Element | null {
  if (!node) return null
  let element: Element | null = node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement
  while (element) {
    if (element.tagName === 'TD' || element.tagName === 'TH') return element
    if (element === root) break
    element = element.parentElement
  }
  return null
}

/**
 * Geometric fallback when a caret node resolves to a structural element (table/row). A node
 * already inside a concrete table cell only inherits that cell's own sticky shift — a body
 * cell caret scrolled behind a stuck header must not be mistaken for a caret in the header.
 */
function stickyAnchorForPoint(
  point: { top: number; left: number; height?: number },
  anchors: StickyAnchorInfo[],
  node: Node | null,
  root: Element,
): StickyAnchorInfo | null {
  const ownerCell = owningCellForNode(node, root)
  if (ownerCell) {
    for (const anchor of anchors) {
      if (anchor.element === ownerCell && anchor.rect) return anchor
    }
    return null
  }
  for (const anchor of anchors) {
    const rect = anchor.rect
    if (!rect) continue
    if (point.left >= rect.left && point.left <= rect.right &&
        point.top + (point.height ?? 0) >= rect.top && point.top <= rect.bottom) {
      return anchor
    }
  }
  return null
}

interface LineRect {
  top: number
  left: number
  width: number
  height: number
}

function overlapArea(a: LineRect, b: { top: number; left: number; width: number; height: number }): number {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top)
  return width > 0 && height > 0 ? width * height : 0
}

function lineContainedInRect(a: LineRect, b: { top: number; left: number; width: number; height: number }): boolean {
  return a.left >= b.left - 1 && a.left + a.width <= b.left + b.width + 1 &&
    a.top >= b.top - 1 && a.top + a.height <= b.top + b.height + 1
}

interface AdjustedLine {
  line: LineRect
  /** Element of the stuck cell the line belongs to, or null when it is in normal flow. */
  ownElement: Element | null
}

/**
 * Removes sticky-cell displacement from every line box of a range. A range across cells
 * reports whole cell boxes, so each box is matched against the stuck cells under the range
 * only when it lies inside that cell's rendered box; a taller body cell that happens to
 * extend behind a sticky header is not contained and stays in its natural position.
 */
function adjustStickyLineRectsOwned(lines: LineRect[], anchors: StickyAnchorInfo[]): AdjustedLine[] {
  if (!lines.length || !anchors.length) return lines.map(line => ({ line, ownElement: null }))
  return lines.map((line) => {
    let match: StickyAnchorInfo | null = null
    let bestArea = 0
    for (const anchor of anchors) {
      if (!anchor.rect || !lineContainedInRect(line, anchor.rect)) continue
      const area = overlapArea(line, anchor.rect)
      if (area > bestArea) {
        match = anchor
        bestArea = area
      }
    }
    return match
      ? { line: removeStickyDisplacement(line, match.shift), ownElement: match.element }
      : { line, ownElement: null }
  })
}

/** The scroll container's visible client box in viewport coordinates. */
function pageViewportBounds(scroll: HTMLElement): Bounds {
  const rect = scroll.getBoundingClientRect()
  return {
    top: rect.top,
    left: rect.left,
    right: rect.left + scroll.clientWidth,
    bottom: rect.top + scroll.clientHeight,
  }
}

/**
 * Visible clip box for an overlay anchored to `node` (falling back to `block`): the scroll
 * viewport intersected with every clipping ancestor up to the scroll container. This keeps a
 * remote caret/selection inside a scrollable table wrapper (and any other overflow container
 * such as a code block) instead of letting it paint over the content above the table.
 */
function viewportClipBoundsForNode(node: Node | null, block: Element, scroll: HTMLElement): Bounds {
  let bounds = pageViewportBounds(scroll)
  let element: Element | null = node
    ? (node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement)
    : block
  if (!element || !scroll.contains(element)) element = block
  if (!scroll.contains(element)) return bounds
  let current: Element | null = element
  while (current && current !== scroll) {
    if (!scroll.contains(current)) break
    const style = getComputedStyle(current)
    const clipsX = style.overflowX !== 'visible'
    const clipsY = style.overflowY !== 'visible'
    if (clipsX || clipsY) {
      const rect = current.getBoundingClientRect()
      const html = current as HTMLElement
      const clientLeft = rect.left + (Number(html.clientLeft) || 0)
      const clientTop = rect.top + (Number(html.clientTop) || 0)
      const clientWidth = typeof html.clientWidth === 'number' && html.clientWidth > 0
        ? html.clientWidth
        : rect.width
      const clientHeight = typeof html.clientHeight === 'number' && html.clientHeight > 0
        ? html.clientHeight
        : rect.height
      if (clipsX) {
        bounds = {
          ...bounds,
          left: Math.max(bounds.left, clientLeft),
          right: Math.min(bounds.right, clientLeft + clientWidth),
        }
      }
      if (clipsY) {
        bounds = {
          ...bounds,
          top: Math.max(bounds.top, clientTop),
          bottom: Math.min(bounds.bottom, clientTop + clientHeight),
        }
      }
      if (!(bounds.right > bounds.left && bounds.bottom > bounds.top)) break
    }
    current = current.parentElement
  }
  return bounds
}

/** Visible clip bounds converted to the overlay coordinate space (article content coordinates). */
function contentClipForNode(node: Node | null, block: Element, box: DOMRect, scroll: HTMLElement): BoxRect {
  const viewportBounds = viewportClipBoundsForNode(node, block, scroll)
  return boundsToRect(boundsToContent(
    viewportBounds,
    { top: box.top, left: box.left },
    { top: scroll.scrollTop, left: scroll.scrollLeft },
  ))
}

function contentClipForPage(box: DOMRect, scroll: HTMLElement): BoxRect {
  return boundsToRect(boundsToContent(
    pageViewportBounds(scroll),
    { top: box.top, left: box.left },
    { top: scroll.scrollTop, left: scroll.scrollLeft },
  ))
}

/** Rendered boxes of stuck cells that cover normal-flow table content (viewport coords). */
function stickyOccluders(anchors: StickyAnchorInfo[], excludeElement: Element | null): BoxRect[] {
  const holes: BoxRect[] = []
  for (const anchor of anchors) {
    if (!anchor.rect) continue
    if (excludeElement && anchor.element === excludeElement) continue
    holes.push({
      top: anchor.rect.top,
      left: anchor.rect.left,
      width: anchor.rect.width,
      height: anchor.rect.height,
    })
  }
  return holes
}

function boundsContainsRect(bounds: Bounds, rect: BoxRect): boolean {
  return rect.left >= bounds.left - 0.5 &&
    rect.top >= bounds.top - 0.5 &&
    rect.left + rect.width <= bounds.right + 0.5 &&
    rect.top + rect.height <= bounds.bottom + 0.5
}

/**
 * Places the cursor name tag either above or below the visible caret, only when the
 * (conservatively widened) tag fits inside the clip bounds without overlapping a sticky cell.
 */
function cursorNamePlacement(
  caretLeft: number,
  visibleTop: number,
  visibleHeight: number,
  clipViewport: Bounds,
  holes: BoxRect[],
): { nameHidden: boolean; nameBelow: boolean } {
  const left = caretLeft - 2
  const above: BoxRect = { top: visibleTop - 16, left, width: 152, height: 16 }
  if (boundsContainsRect(clipViewport, above) && !holes.some(hole => rectsOverlap(above, hole))) {
    return { nameHidden: false, nameBelow: false }
  }
  const below: BoxRect = { top: visibleTop + visibleHeight, left, width: 152, height: 16 }
  if (boundsContainsRect(clipViewport, below) && !holes.some(hole => rectsOverlap(below, hole))) {
    return { nameHidden: false, nameBelow: true }
  }
  return { nameHidden: true, nameBelow: false }
}

/**
 * A hidden copy of the title textarea with identical box metrics. A textarea cannot expose
 * per-character coordinates, so the copy is used to turn a title offset into a caret/line box.
 */
function titleMirror(textarea: HTMLTextAreaElement): HTMLDivElement {
  const style = getComputedStyle(textarea)
  const rect = textarea.getBoundingClientRect()
  const mirror = titleMirrorEl ?? (titleMirrorEl = document.createElement('div'))
  mirror.setAttribute('aria-hidden', 'true')
  Object.assign(mirror.style, {
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: 'auto',
    margin: '0',
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderTopWidth: style.borderTopWidth,
    borderRightWidth: style.borderRightWidth,
    borderBottomWidth: style.borderBottomWidth,
    borderLeftWidth: style.borderLeftWidth,
    paddingTop: style.paddingTop,
    paddingRight: style.paddingRight,
    paddingBottom: style.paddingBottom,
    paddingLeft: style.paddingLeft,
    boxSizing: style.boxSizing,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    textAlign: style.textAlign,
    textTransform: style.textTransform,
    textIndent: style.textIndent,
    whiteSpace: style.whiteSpace,
    wordBreak: style.wordBreak,
    overflowWrap: style.overflowWrap,
    visibility: 'hidden',
    pointerEvents: 'none',
    zIndex: '-1',
  })
  // Reuse one text node and one mirror element across calls; cursor/comment measurement
  // runs per animation frame, so creating and removing them each time forced repeated layout.
  const text = titleMirrorText ?? (titleMirrorText = document.createTextNode(''))
  if (text.data !== textarea.value) text.data = textarea.value
  if (text.parentNode !== mirror) {
    mirror.textContent = ''
    mirror.appendChild(text)
  }
  if (!mirror.isConnected) document.body.appendChild(mirror)
  return mirror
}

/** Caret box and selected line boxes for a title offset, in viewport coordinates. */
function measureTitle(head: number, anchor: number | null): { caret: DOMRect; lines: DOMRect[] } | null {
  const textarea = titleRef.value
  if (!textarea) return null
  const box = textarea.getBoundingClientRect()
  if (!box.width && !box.height) return null
  const value = textarea.value
  const headAt = Math.max(0, Math.min(head, value.length))
  const anchorAt = anchor == null ? null : Math.max(0, Math.min(anchor, value.length))
  const mirror = titleMirror(textarea)
  const text = mirror.firstChild
  if (!(text instanceof Text)) return null
  const caretRange = document.createRange()
  caretRange.setStart(text, headAt)
  caretRange.collapse(true)
  let caret = caretRange.getBoundingClientRect()
  if (!caret.width && !caret.height) {
    // An empty title has no text box; use the content origin inside the textarea padding.
    const style = getComputedStyle(textarea)
    const height = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.35
    caret = new DOMRect(
      box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
      box.top + parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop),
      0,
      height,
    )
  }
  const lines: DOMRect[] = []
  if (anchorAt != null && anchorAt !== headAt) {
    const range = document.createRange()
    range.setStart(text, Math.min(headAt, anchorAt))
    range.setEnd(text, Math.max(headAt, anchorAt))
    lines.push(...Array.from(range.getClientRects()))
  }
  return { caret, lines }
}

function resolveTitleAnchor(anchor: TextAnchor): { start: number; end: number } | null {
  const quote = anchor.quote
  if (!quote) return null
  const start = Math.max(0, Math.min(anchor.start, title.value.length))
  const end = Math.max(0, Math.min(anchor.end, title.value.length))
  if (end > start && title.value.slice(start, end) === quote) return { start, end }
  let best = -1
  let distance = Number.POSITIVE_INFINITY
  let index = title.value.indexOf(quote)
  while (index >= 0) {
    const currentDistance = Math.abs(index - start)
    if (currentDistance < distance) {
      best = index
      distance = currentDistance
    }
    index = title.value.indexOf(quote, index + 1)
  }
  return best < 0 ? null : { start: best, end: best + quote.length }
}

function updateTitleCommentRects() {
  const wrap = titleWrap.value
  if (!wrap) {
    titleCommentRects.value = []
    return
  }
  const box = wrap.getBoundingClientRect()
  const rects: {
    id: number
    top: number
    left: number
    width: number
    height: number
    active: boolean
  }[] = []
  const anchors = [
    ...comments.value.flatMap((comment) => comment.anchorScope === 'title'
      && comment.anchorStart != null
      && comment.anchorEnd != null
      && comment.quote
      ? [{
          id: comment.id,
          scope: 'title' as const,
          start: comment.anchorStart,
          end: comment.anchorEnd,
          quote: comment.quote,
          active: activeComment.value?.id === comment.id && activeComment.value?.highlight !== false,
        }]
      : []),
    ...draftCommentAnchors.value.flatMap((anchor, index) => anchorScope(anchor) === 'title'
      ? [{
          ...anchor,
          id: -(index + 1),
          active: sameTextAnchor(anchor, activeDraftAnchor.value),
        }]
      : []),
  ]
  for (const anchor of anchors) {
    const range = resolveTitleAnchor(anchor)
    if (!range) continue
    const geometry = measureTitle(range.end, range.start)
    if (!geometry) continue
    for (const rect of geometry.lines) {
      if (rect.width < 0.5 || rect.height < 0.5) continue
      rects.push({
        id: anchor.id,
        top: rect.top - box.top,
        left: rect.left - box.left,
        width: rect.width,
        height: rect.height,
        active: anchor.active,
      })
    }
  }
  titleCommentRects.value = rects
}

function updateTitleCommentBubble() {
  const textarea = titleRef.value
  const scroll = scrollRef.value
  if (!textarea || !scroll || document.activeElement !== textarea) {
    titleCommentBubble.value = null
    return
  }
  const start = textarea.selectionStart ?? 0
  const end = textarea.selectionEnd ?? 0
  if (start === end || !title.value.slice(Math.min(start, end), Math.max(start, end)).trim()) {
    titleCommentBubble.value = null
    return
  }
  const geometry = measureTitle(Math.max(start, end), Math.min(start, end))
  const line = geometry?.lines[geometry.lines.length - 1]
  if (!line) {
    titleCommentBubble.value = null
    return
  }
  const box = scroll.getBoundingClientRect()
  if (line.bottom < box.top || line.top > box.bottom) {
    titleCommentBubble.value = null
    return
  }
  titleCommentRange = { start: Math.min(start, end), end: Math.max(start, end) }
  titleCommentBubble.value = {
    top: line.bottom - box.top + scroll.scrollTop + 6,
    left: Math.min(
      Math.max(8, scroll.clientWidth - 104),
      Math.max(8, line.left - box.left + scroll.scrollLeft),
    ),
    start: Math.min(start, end),
    end: Math.max(start, end),
  }
}

function scheduleTitleVisuals() {
  if (titleVisualFrame) return
  titleVisualFrame = requestAnimationFrame(() => {
    titleVisualFrame = 0
    updateTitleCommentRects()
    updateTitleCommentBubble()
  })
}

watch([activeComment, activeDraftAnchor], () => scheduleTitleVisuals())

function onTitleSelectionChange() {
  emitTitleCursor()
  scheduleTitleVisuals()
}

function onTitleClick() {
  const textarea = titleRef.value
  if (!textarea || textarea.selectionStart !== textarea.selectionEnd) return
  const caret = textarea.selectionStart ?? 0
  const comment = comments.value.find((item) => {
    if (item.anchorScope !== 'title' || item.anchorStart == null || item.anchorEnd == null || !item.quote) return false
    const range = resolveTitleAnchor({
      scope: 'title',
      start: item.anchorStart,
      end: item.anchorEnd,
      quote: item.quote,
    })
    return range != null && caret >= range.start && caret <= range.end
  })
  if (comment) onCommentClick(comment.id)
  else {
    const draft = draftCommentAnchors.value.find((anchor) => {
      if (anchorScope(anchor) !== 'title') return false
      const range = resolveTitleAnchor(anchor)
      return range != null && caret >= range.start && caret <= range.end
    })
    if (draft) onCommentSelection(draft)
  }
}

function startTitleComment(useSelection = false) {
  if (!canComment.value) {
    toast('当前权限设置不允许评论、回复或点赞', 'error')
    return
  }
  const textarea = titleRef.value
  let range: { start: number; end: number } | null = null
  if (useSelection) {
    if (textarea && document.activeElement === textarea
      && textarea.selectionStart !== textarea.selectionEnd) {
      range = {
        start: Math.min(textarea.selectionStart, textarea.selectionEnd),
        end: Math.max(textarea.selectionStart, textarea.selectionEnd),
      }
    } else {
      range = titleCommentRange
    }
  }
  const start = range?.start ?? 0
  const end = range?.end ?? title.value.length
  const quote = title.value.slice(start, end)
  if (!quote.trim()) return
  titleCommentRange = null
  titleCommentBubble.value = null
  onCommentSelection({ scope: 'title', start, end, quote })
}

function focusTitleAnchor(anchor: TextAnchor) {
  const textarea = titleRef.value
  if (!textarea) return
  const range = resolveTitleAnchor(anchor)
  textarea.focus({ preventScroll: true })
  if (range) textarea.setSelectionRange(range.start, range.end)
  textarea.scrollIntoView({ block: 'nearest' })
  scheduleTitleVisuals()
}

/** The selected range across one or more blocks, including empty table cells. */
function selectionRangeAt(startBlock: Element, startOffset: number, endBlock: Element, endOffset: number): Range | null {
  const start = cursorPointAt(startBlock, startOffset)
  const end = cursorPointAt(endBlock, endOffset)
  const range = document.createRange()
  try {
    if (start) range.setStart(start.node, start.offset)
    else range.setStart(startBlock, 0)
    if (end) range.setEnd(end.node, end.offset)
    else range.setEnd(endBlock, endBlock.childNodes.length)
  } catch {
    return null
  }
  return range
}

function scheduleCursorMarks() {
  if (cursorFrame) return
  cursorFrame = requestAnimationFrame(() => {
    cursorFrame = 0
    updateCursorMarks()
  })
}

/** Disables the caret slide while the article is scrolling so it tracks the text exactly. */
function markCursorScrolling() {
  const scroll = scrollRef.value
  if (!scroll) return
  scroll.classList.add('is-scrolling')
  clearTimeout(cursorScrollActivityTimer)
  cursorScrollActivityTimer = setTimeout(() => {
    cursorScrollActivityTimer = undefined
    scrollRef.value?.classList.remove('is-scrolling')
  }, CURSOR_SCROLL_SETTLE_MS)
}

/** Scroll events do not bubble; capture catches scrolling in nested table wrappers too. */
function onDocumentScrollCapture() {
  markCursorScrolling()
  scheduleCursorMarks()
}

/** True when a style mutation only rewrote the table sticky offset updated on every scroll. */
function isStickyOffsetOnlyMutation(record: MutationRecord): boolean {
  if (record.type !== 'attributes' || record.attributeName !== 'style') return false
  const target = record.target as HTMLElement
  const withoutStickyTop = (value: string | null) =>
    (value ?? '').replace(/--table-sticky-top\s*:[^;]*;?/g, '')
  return withoutStickyTop(record.oldValue) === withoutStickyTop(target.getAttribute('style'))
}

/**
 * Keeps remote overlays aligned with the article: observes the scroll container and the
 * document boxes (board preview expansion, image/font reflow, panel width, window resize)
 * and coalesces DOM layout mutations. Re-checks the observed nodes when the editor mounts
 * or is replaced (read mode, page load, collaboration reset).
 */
function ensureCursorObservers(): void {
  const scroll = scrollRef.value
  if (!scroll) return
  if (cursorObservedScroll !== scroll) {
    cursorObservedScroll?.removeEventListener('scroll', onDocumentScrollCapture, true)
    cursorObservedScroll?.classList.remove('is-scrolling')
    cursorObservedScroll = scroll
    scroll.addEventListener('scroll', onDocumentScrollCapture, true)
  }
  const canvas = scroll.querySelector('.page-canvas')
  const doc = scroll.querySelector('.doc')
  const body = scroll.querySelector('.doc-body')
  const titleWrap = scroll.querySelector('.doc-title-wrap')
  if (!cursorObserver) {
    cursorObserver = new ResizeObserver(() => {
      scheduleCursorMarks()
      scheduleTitleVisuals()
      scheduleCommentMarginMarkers()
    })
  }
  if (
    cursorObservedCanvas !== canvas ||
    cursorObservedDoc !== doc ||
    cursorObservedBody !== body ||
    cursorObservedTitle !== titleWrap
  ) {
    cursorObserver.disconnect()
    cursorObservedCanvas = canvas
    cursorObservedDoc = doc
    cursorObservedBody = body
    cursorObservedTitle = titleWrap
    cursorObserver.observe(scroll)
    if (canvas) cursorObserver.observe(canvas)
    if (doc) cursorObserver.observe(doc)
    if (body) cursorObserver.observe(body)
    if (titleWrap) cursorObserver.observe(titleWrap)
    scheduleCursorMarks()
  }
  const mutationRoot = body ?? doc
  if (!cursorMutationObserver) {
    cursorMutationObserver = new MutationObserver((records) => {
      if (!records.some((record) => !isStickyOffsetOnlyMutation(record))) return
      cursorLayoutRecompute.trigger()
    })
  }
  if (cursorMutationRoot !== mutationRoot) {
    cursorMutationObserver.disconnect()
    cursorMutationRoot = mutationRoot
    if (mutationRoot) {
      cursorMutationObserver.observe(mutationRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'src', 'data-sticky-row', 'data-sticky-column', 'data-sticky-header'],
        attributeOldValue: true,
      })
    }
  }
}

function disconnectCursorObservers(): void {
  cursorObserver?.disconnect()
  cursorObserver = undefined
  cursorMutationObserver?.disconnect()
  cursorMutationObserver = undefined
  cursorObservedScroll?.removeEventListener('scroll', onDocumentScrollCapture, true)
  cursorObservedScroll?.classList.remove('is-scrolling')
  cursorObservedScroll = null
  cursorObservedCanvas = null
  cursorObservedDoc = null
  cursorObservedBody = null
  cursorObservedTitle = null
  cursorMutationRoot = null
  cursorLayoutRecompute.cancel()
  clearTimeout(cursorScrollActivityTimer)
  cursorScrollActivityTimer = undefined
}

/**
 * Line boxes for a block/offset range, sorted like a cursor selection and clipped per
 * top-level block. Splitting per block lets every line use its own scroll/clip container
 * (for example a scrolling table wrapper) and lets stuck sticky cells cover their lines.
 */
function rangeSelections(
  doc: Element,
  headBlockIndex: number,
  headOffset: number,
  anchorBlockIndex: number | null,
  anchorOffset: number | null,
  box: DOMRect,
  scroll: HTMLElement,
  anchorCache: Map<Element, StickyAnchorInfo[]>,
  meta?: { sawLines: boolean },
): SelectionRect[] {
  if (anchorBlockIndex == null || anchorOffset == null) return []
  const headBlock = doc.children[headBlockIndex]
  const anchorBlock = doc.children[anchorBlockIndex]
  if (!headBlock || !anchorBlock) return []
  const headFirst = headBlockIndex < anchorBlockIndex ||
    (headBlockIndex === anchorBlockIndex && headOffset <= anchorOffset)
  const startIndex = headFirst ? headBlockIndex : anchorBlockIndex
  const endIndex = headFirst ? anchorBlockIndex : headBlockIndex
  const startOffset = headFirst ? headOffset : anchorOffset
  const endOffset = headFirst ? anchorOffset : headOffset
  const lines: LineRect[] = []
  for (let index = startIndex; index <= endIndex; index++) {
    const block = doc.children[index]
    if (!block) continue
    const blockStart = index === startIndex ? startOffset : 0
    const blockEnd = index === endIndex ? endOffset : cursorFlatSize(block)
    const range = selectionRangeAt(block, blockStart, block, blockEnd)
    if (!range) continue
    const raw: LineRect[] = []
    for (const rect of Array.from(range.getClientRects())) {
      if (rect.width < 1 || rect.height < 1) continue
      raw.push({ top: rect.top, left: rect.left, width: rect.width, height: rect.height })
    }
    if (!raw.length) continue
    if (meta) meta.sawLines = true
    const anchors = stickyAnchorsForBlock(block, anchorCache)
    const adjusted = adjustStickyLineRectsOwned(raw, anchors)
    const clipViewport = viewportClipBoundsForNode(range.startContainer ?? block, block, scroll)
    for (const { line, ownElement } of adjusted) {
      const holes = stickyOccluders(anchors, ownElement)
      const visible = clipRectExcluding(line, clipViewport, holes)
      for (const piece of visible) lines.push(piece)
    }
  }
  return toSelectionRects(lines, box, scroll)
}

/** A commenter's quoted range plus the position of their "正在评论" flag. */
function commentMark(
  reader: PageReader,
  color: string,
  selections: SelectionRect[],
  clip: BoxRect,
): CommentMark {
  const last = selections[selections.length - 1]
  const above = last.top - 24
  const below = last.top + last.height + 2
  const labelTop = above >= clip.top
    ? above
    : Math.min(below, Math.max(clip.top, clip.top + clip.height - 20))
  const maxLeft = Math.max(clip.left + 4, clip.left + clip.width - 148)
  const labelLeft = Math.max(clip.left + 4, Math.min(last.left + last.width + 2, maxLeft))
  return {
    id: reader.id,
    name: reader.name,
    color,
    selections,
    labelTop,
    labelLeft,
    clip,
  }
}

function updateCursorMarks() {
  const scroll = scrollRef.value
  const doc = scroll?.querySelector('.doc-body')
  if (!scroll || !doc) {
    if (cursorMarks.value.length) cursorMarks.value = []
    if (commentMarks.value.length) commentMarks.value = []
    return
  }
  const box = scroll.getBoundingClientRect()
  const pageClip = contentClipForPage(box, scroll)
  const anchorCache = new Map<Element, StickyAnchorInfo[]>()
  const marks: CursorMark[] = []
  const comments: CommentMark[] = []
  for (const reader of readers.value) {
    if (reader.id === auth.user?.id) continue
    const color = cursorColor(reader.id)
    if (reader.commentBlock != null && reader.commentOffset != null) {
      if (reader.commentBlock === TITLE_CURSOR_BLOCK) {
        if (reader.commentEndBlock !== TITLE_CURSOR_BLOCK || reader.commentEndOffset == null) continue
        const geometry = measureTitle(reader.commentOffset, reader.commentEndOffset)
        const selections = geometry ? toSelectionRects(geometry.lines, box, scroll) : []
        if (selections.length) {
          comments.push(commentMark(reader, color, selections, pageClip))
          continue
        }
      } else {
        const meta = { sawLines: false }
        let selections = rangeSelections(doc, reader.commentBlock, reader.commentOffset,
          reader.commentEndBlock ?? null, reader.commentEndOffset ?? null, box, scroll, anchorCache, meta)
        if (!selections.length && !meta.sawLines) {
          // An image/embed comment has no text boxes; anchor the flag to its block instead.
          // A text range whose boxes were all clipped out must not fall back to the block.
          const block = doc.children[reader.commentBlock]
          const rect = block?.getBoundingClientRect()
          if (block && rect && (rect.width || rect.height)) {
            const anchors = stickyAnchorsForBlock(block, anchorCache)
            const clipViewport = viewportClipBoundsForNode(block, block, scroll)
            const visible = clipRectExcluding(
              { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
              clipViewport,
              stickyOccluders(anchors, owningCellForNode(block, block)),
            )
            selections = toSelectionRects(visible, box, scroll)
          }
        }
        if (selections.length) {
          const block = doc.children[reader.commentBlock]
          const clip = block ? contentClipForNode(block, block, box, scroll) : pageClip
          comments.push(commentMark(reader, color, selections, clip))
          continue
        }
      }
    }
    if (reader.cursorBlock == null || reader.cursorOffset == null) continue
    if (reader.cursorBlock === TITLE_CURSOR_BLOCK) {
      const anchor = reader.cursorEndBlock === TITLE_CURSOR_BLOCK ? reader.cursorEndOffset ?? null : null
      const geometry = measureTitle(reader.cursorOffset, anchor)
      if (!geometry) continue
      const caretHeight = Math.max(geometry.caret.height, 16)
      const clipViewport = pageViewportBounds(scroll)
      const clipped = clipCaretRect(
        { top: geometry.caret.top, left: geometry.caret.left, width: 2, height: caretHeight },
        clipViewport,
      )
      const selections = toSelectionRects(geometry.lines, box, scroll)
      if (!clipped && !selections.length) continue
      const caretPoint = viewportPointToContent(
        { top: clipped?.top ?? geometry.caret.top, left: clipped?.left ?? geometry.caret.left },
        { top: box.top, left: box.left },
        { top: scroll.scrollTop, left: scroll.scrollLeft },
      )
      const width = clipped?.width ?? 2
      const height = clipped?.height ?? caretHeight
      const namePlacement = clipped
        ? cursorNamePlacement(
          clipped.left,
          clipped.top,
          clipped.height,
          clipViewport,
          [],
        )
        : { nameHidden: true, nameBelow: false }
      marks.push({
        id: reader.id,
        name: reader.name,
        color,
        top: caretPoint.top,
        left: caretPoint.left,
        width,
        height,
        visible: !!clipped,
        clipPath: overlayClipPath({ top: caretPoint.top, left: caretPoint.left, width, height }, pageClip),
        nameHidden: namePlacement.nameHidden,
        nameBelow: namePlacement.nameBelow,
        selections,
      })
      continue
    }
    const block = doc.children[reader.cursorBlock]
    if (!block) continue
    const caretInfo = isAtomicBlockElement(block) && reader.cursorOffset === 0
      ? null
      : caretRectInfoAt(block, reader.cursorOffset)
    let caret = caretInfo?.rect ?? null
    const anchors = stickyAnchorsForBlock(block, anchorCache)
    let ownElement: Element | null = null
    if (caret && caretInfo) {
      const nodeShift = caretInfo.node ? stickyInfoForNode(caretInfo.node, block) : null
      if (nodeShift && nodeShift.rect) {
        caret = removeStickyDisplacement(caret, nodeShift.shift)
        ownElement = nodeShift.element
      } else {
        // The caret can resolve to a structural element (table/row) at a cell boundary;
        // match it geometrically against the stuck cells of the block.
        const anchor = stickyAnchorForPoint(caret, anchors, caretInfo.node, block)
        if (anchor && anchor.rect && (anchor.shift.dx || anchor.shift.dy)) {
          caret = removeStickyDisplacement(caret, anchor.shift)
          ownElement = anchor.element
        }
      }
    }
    const blockRect = block.getBoundingClientRect()
    // A folded heading hides its section; do not draw that caret at the top-left corner.
    if (!blockRect.width && !blockRect.height) continue
    const rect = caret ?? blockRect
    let selections: SelectionRect[] = []
    if (reader.cursorEndBlock != null && reader.cursorEndOffset != null) {
      const anchorBlock = doc.children[reader.cursorEndBlock]
      const anchorRect = anchorBlock?.getBoundingClientRect()
      if (anchorBlock && anchorRect && (anchorRect.width || anchorRect.height)) {
        selections = rangeSelections(doc, reader.cursorBlock, reader.cursorOffset,
          reader.cursorEndBlock, reader.cursorEndOffset, box, scroll, anchorCache)
      }
    }
    const clipNode = caretInfo?.node ?? block
    const clipViewport = viewportClipBoundsForNode(clipNode, block, scroll)
    const clip = boundsToRect(boundsToContent(
      clipViewport,
      { top: box.top, left: box.left },
      { top: scroll.scrollTop, left: scroll.scrollLeft },
    ))
    const caretHeight = Math.max(caret ? caret.height : 0, 16)
    const holes = stickyOccluders(anchors, ownElement)
    const clipped = clipCaretRect(
      { top: rect.top, left: rect.left, width: 2, height: caretHeight },
      clipViewport,
      holes,
    )
    if (!clipped && !selections.length) continue
    let markTop: number
    let markLeft: number
    let width = 2
    let height = caretHeight
    let clipPath: string
    let nameHidden = false
    let nameBelow = false
    if (clipped) {
      const position = viewportPointToContent(
        { top: clipped.top, left: clipped.left },
        { top: box.top, left: box.left },
        { top: scroll.scrollTop, left: scroll.scrollLeft },
      )
      markTop = position.top
      markLeft = position.left
      width = clipped.width
      height = clipped.height
      clipPath = overlayClipPath({ top: markTop, left: markLeft, width, height }, clip)
      const placement = cursorNamePlacement(rect.left, clipped.top, clipped.height, clipViewport, holes)
      nameHidden = placement.nameHidden
      nameBelow = placement.nameBelow
    } else {
      const position = viewportPointToContent(
        { top: rect.top, left: rect.left },
        { top: box.top, left: box.left },
        { top: scroll.scrollTop, left: scroll.scrollLeft },
      )
      markTop = position.top
      markLeft = position.left
      clipPath = overlayClipPath({ top: markTop, left: markLeft, width, height }, clip)
    }
    marks.push({
      id: reader.id,
      name: reader.name,
      color,
      top: markTop,
      left: markLeft,
      width,
      height,
      visible: !!clipped,
      clipPath,
      nameHidden,
      nameBelow,
      selections,
    })
  }
  cursorMarks.value = marks
  commentMarks.value = comments
}

watch(readers, scheduleCursorMarks, { deep: true })
// A remote title cursor is relative to the title text; re-measure when the local title changes.
// A wrapped title also shifts the body down, so anchored comment cards and the scrollbar follow.
watch(title, () => {
  scheduleCursorMarks()
  scheduleTitleVisuals()
  schedulePageScrollbarUpdate()
  scheduleCommentMarginMarkers()
  commentRailRef.value?.refreshPositions()
})
// Opening a side panel narrows the article; caret overlays must follow.
watch(panel, () => nextTick().then(() => {
  scheduleCursorMarks()
  scheduleTitleVisuals()
  schedulePageScrollbarUpdate()
  scheduleCommentMarginMarkers()
}))
watch(comments, scheduleCommentMarginMarkers, { deep: true })
watch(scrollRef, (scroll) => {
  scrollbarObserver?.disconnect()
  scrollbarObserver = undefined
  if (!scroll) return
  scrollbarObserver = new ResizeObserver(schedulePageScrollbarUpdate)
  scrollbarObserver.observe(scroll)
  const body = scroll.querySelector('.doc-body')
  if (body) scrollbarObserver.observe(body)
  ensureCursorObservers()
  schedulePageScrollbarUpdate()
  scheduleCommentMarginMarkers()
}, { flush: 'post' })

/** Drafts are relayed at most this often while typing; autosave still persists them. */
const DRAFT_THROTTLE_MS = 220

/** The tab id sent with drafts so they are never echoed back to the editor that sent them. */
const liveClientId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
/** Name of the remote editor currently typing, shown in the header. */
const liveEditor = ref('')
let liveEditorTimer: ReturnType<typeof setTimeout> | undefined
let disconnectLive: (() => void) | undefined
/** True while the live channel is open; the polling fallback stays quiet in that case. */
let liveConnected = false
let liveConnectionNeedsReconnect = false
let draftTimer: ReturnType<typeof setTimeout> | undefined
let lastDraftAt = 0

interface LiveMessage {
  type: 'hello' | 'draft' | 'saved' | 'readers' | 'collab-steps' | 'collab-snapshot' | 'collab-meta' | 'board-ops'
    | 'page-like' | 'comment-created' | 'comment-updated' | 'comment-deleted' | 'comment-like' | 'access-revoked'
  engagementVersion?: number
  clientId?: string
  content?: string
  title?: string
  icon?: string
  by?: string
  revision?: number
  updatedAt?: string
  updatedBy?: string
  readers?: PageReader[]
  draft?: { content?: string; title?: string; icon?: string; by?: string }
  /** Operational-transform sequence fields. */
  version?: number
  snapshotVersion?: number
  steps?: unknown[]
  clientIds?: string[]
  reset?: boolean
  /** Board operations of the canvas (PRD §6.4). */
  boardId?: number
  seq?: number
  /** Engagement events: article/comment likes and comment changes. */
  likeCount?: number
  likers?: PageLiker[]
  actorId?: number
  actorName?: string
  liked?: boolean
  commentId?: number
  parentId?: number | null
  quote?: string
}

interface EngagementSnapshot {
  comments: Comment[]
  engagementVersion: number
  likeCount: number
  likedByMe: boolean
  likers: PageLiker[]
}

let lastEngagementVersion = 0

function markLiveEditor(name: string) {
  liveEditor.value = name || '有人'
  clearTimeout(liveEditorTimer)
  liveEditorTimer = setTimeout(() => { liveEditor.value = '' }, 6000)
}

/** One shared SSE connection per article across tabs; it reconnects on its own after a drop. */
function connectLive() {
  disconnectLive?.()
  disconnectLive = undefined
  const key = pageKey.value
  if (!key) return
  disconnectLive = subscribePage(key, liveClientId, {
    onOpen: () => {
      liveConnected = true
      liveConnectionNeedsReconnect = false
      // Catch up on anything saved or stepped while the connection was down. The polling
      // fallback may still be in flight; retry briefly so its `syncing` guard cannot swallow
      // this one-off catch-up after polling has been switched off.
      const catchUp = () => {
        if (syncing) {
          window.setTimeout(catchUp, 50)
          return
        }
        void syncFromServer(true)
        void syncEngagement()
      }
      catchUp()
    },
    onError: () => {
      liveConnected = false
      liveConnectionNeedsReconnect = true
    },
    onMessage: (data) => {
      let message: LiveMessage
      try {
        message = JSON.parse(data) as LiveMessage
      } catch {
        return
      }
      void onLiveMessage(message)
    },
  })
}

function liveCommentNotice(message: LiveMessage): string {
  const actor = message.actorName || '有人'
  if (message.parentId != null) return `${actor} 回复了评论`
  const quote = (message.quote ?? '').replace(/\s+/g, ' ').trim()
  if (!quote) return `${actor} 发表了评论`
  return `${actor} 评论了「${quote.length > 18 ? `${quote.slice(0, 18)}…` : quote}」`
}

async function onLiveMessage(message: LiveMessage) {
  if (message.type === 'access-revoked') {
    liveConnected = false
    liveConnectionNeedsReconnect = true
    disconnectLive?.()
    disconnectLive = undefined
    void refreshAccess()
    return
  }
  if (message.type === 'readers') {
    if (message.readers) readers.value = message.readers
    return
  }
  if (!page.value) return
  if (message.type === 'hello') {
    // The collaborative editor catches up on steps missed before the event stream opened.
    if (collabMode.value) {
      void syncCollab()
    } else if (message.draft?.content) {
      markLiveEditor(message.draft.by ?? '')
      if (status.value === 'saved') {
        await applyRemoteBody(message.draft.content, message.draft.title ?? '', message.draft.icon ?? '')
      }
    }
    if (!collabMode.value) void syncFromServer(true)
    return
  }
  if (message.type === 'page-like' || message.type === 'comment-created'
    || message.type === 'comment-updated' || message.type === 'comment-deleted'
    || message.type === 'comment-like') {
    const version = message.engagementVersion
    if (version != null) {
      if (version <= lastEngagementVersion) return
      if (version !== lastEngagementVersion + 1) {
        scheduleEngagementSync()
        return
      }
      lastEngagementVersion = version
    }
  }
  if (message.type === 'page-like') {
    if (message.likeCount != null) page.value.likeCount = message.likeCount
    if (message.likers) page.value.likers = message.likers
    if (message.actorId === auth.user?.id && message.liked != null) page.value.likedByMe = message.liked
    if (message.liked) {
      // The acting tab already started its burst from the click. Every other tab—even
      // one signed in as the same user—restarts immediately while the old burst fades.
      const localEcho = message.actorId === auth.user?.id && Date.now() < localLikeEchoUntil
      if (!localEcho) playArticleLikeAnimation(true)
      if (message.actorId !== auth.user?.id) toast(`${message.actorName || '有人'} 点赞了这篇文章`)
    }
    return
  }
  if (message.type === 'comment-created') {
    if (message.actorId !== auth.user?.id) {
      toast(liveCommentNotice(message))
      notifications.load().catch(() => {})
    }
    scheduleEngagementSync()
    return
  }
  if (message.type === 'comment-updated' || message.type === 'comment-deleted') {
    scheduleEngagementSync()
    return
  }
  if (message.type === 'comment-like') {
    if (message.commentId == null) return
    const comment = findComment(comments.value, message.commentId)
    if (!comment) return
    if (message.likeCount != null) comment.likeCount = message.likeCount
    if (message.likers) comment.likers = message.likers
    if (message.actorId === auth.user?.id && message.liked != null) comment.likedByMe = message.liked
    return
  }
  if (message.type === 'collab-steps') {
    if (message.version == null) return
    markLiveEditor(message.by ?? '')
    editorRef.value?.applyCollabPayload({
      version: message.version,
      steps: message.steps ?? [],
      clientIds: message.clientIds ?? [],
      reset: message.reset === true,
    })
    return
  }
  if (message.type === 'board-ops') {
    // Somebody else changed a board of this page (PRD §6.4). The server broadcasts the
    // committed batch with its sequence number and client id; until the attribute level merge
    // exists, the board is read again as a whole. The store ignores this document's own echo
    // and replays local pending operations (and drafts) on top of the fresh rows.
    if (message.boardId == null) return
    void boardStore.reloadBoard(message.boardId, {
      seq: message.seq,
      clientId: message.clientId,
      clientIds: message.clientIds,
    })
    return
  }
  if (message.type === 'collab-snapshot' || message.type === 'collab-meta') {
    if (message.revision != null) page.value.revision = message.revision
    page.value.updatedAt = message.updatedAt ?? page.value.updatedAt
    page.value.updatedBy = message.updatedBy ?? page.value.updatedBy
    // Snapshots are a side effect of the step stream this editor already follows.
    if (collabMode.value || message.type === 'collab-meta') {
      applyRemoteMeta(message.title, message.icon, message.clientId)
    } else {
      await applyRemoteBody(message.content ?? '', message.title ?? '', message.icon ?? '')
    }
    return
  }
  if (message.type === 'draft') {
    if (message.clientId === liveClientId) return
    markLiveEditor(message.by ?? '')
    // Collaboration-aware tabs receive the document as steps, not as whole-body drafts.
    if (collabMode.value) return
    // A tab with unsaved edits keeps them; its next save merges through the 409 path.
    if (status.value !== 'saved') return
    await applyRemoteBody(message.content ?? '', message.title ?? '', message.icon ?? '')
    return
  }
  if (message.type === 'saved' && collabMode.value) {
    // A non-collaborative writer (sync client, API token, restore) replaced the body.
    void resetCollab()
    return
  }
  if (message.revision == null || message.revision <= page.value.revision) return
  // Same rule as polling: never replace a tab that has its own unsaved changes.
  if (status.value !== 'saved') return
  page.value.revision = message.revision
  page.value.updatedAt = message.updatedAt ?? page.value.updatedAt
  page.value.updatedBy = message.updatedBy ?? page.value.updatedBy
  baseContent = message.content ?? ''
  baseTitle = message.title ?? ''
  liveEditor.value = ''
  await applyRemoteBody(message.content ?? '', message.title ?? '', message.icon ?? '')
}

/** Applies someone else's title/icon while leaving this tab's focused title alone. */
function applyRemoteMeta(remoteTitle?: string, remoteIcon?: string, fromClientId?: string) {
  if (!page.value) return
  const editingTitle = document.activeElement instanceof HTMLTextAreaElement &&
    document.activeElement.classList.contains('doc-title-input')
  if (remoteTitle != null && remoteTitle !== title.value && !editingTitle && fromClientId !== liveClientId) {
    title.value = remoteTitle
    spaces.patchPage(pageId.value!, { title: remoteTitle })
    document.title = `${remoteTitle || '无标题'} · 知序`
  }
  if (remoteIcon != null && remoteIcon !== icon.value) {
    icon.value = remoteIcon
    spaces.patchPage(pageId.value!, { icon: remoteIcon })
  }
}

/** Relays the current body to readers while typing; persistence stays with autosave. */
function queueDraft() {
  if (collabMode.value || !canEdit.value || !page.value || draftTimer) return
  const delay = Math.max(0, DRAFT_THROTTLE_MS - (Date.now() - lastDraftAt))
  draftTimer = setTimeout(() => {
    draftTimer = undefined
    void sendDraft()
  }, delay)
}

async function sendDraft() {
  if (!canEdit.value || !page.value) return
  const key = pageKey.value
  if (!key) return
  lastDraftAt = Date.now()
  try {
    await api.post(`/pages/${encodeURIComponent(key)}/draft`, {
      clientId: liveClientId,
      content: content.value,
      title: title.value.trim(),
      icon: icon.value,
    })
  } catch (e) {
    if (handleReadForbidden(e)) return
    // Best-effort: the next autosave still delivers the content.
  }
}

/**
 * Pulls edits another person just saved. A clean tab takes the new body immediately; a tab
 * with unsaved edits keeps them — its next autosave conflicts and is rebased onto the new
 * version, so the other person's change appears there too.
 */
async function syncFromServer(force = false) {
  if (syncing || !page.value || document.visibilityState !== 'visible') return
  // SSE delivers drafts, saved revisions and collab steps, so polling is only the fallback.
  // This check must come before the collab branch: otherwise collaborative tabs would fetch
  // the step log every LIVE_SYNC_MS even while the live channel is healthy.
  if (liveConnected && !force) return
  // Collaborative tabs follow ProseMirror steps; catch up from the step log instead of
  // replacing the body.
  if (collabMode.value) {
    syncing = true
    try {
      await syncCollab()
    } finally {
      syncing = false
    }
    return
  }
  syncing = true
  try {
    const state = await api.get<PageState>(
      `/pages/${encodeURIComponent(pageKey.value!)}/state?revision=${page.value.revision}`)
    if (state.readers) readers.value = state.readers
    if (!state.changed || !page.value || state.revision <= page.value.revision) return
    if (status.value !== 'saved') return
    page.value.revision = state.revision
    page.value.updatedAt = state.updatedAt ?? page.value.updatedAt
    page.value.updatedBy = state.updatedBy ?? page.value.updatedBy
    baseContent = state.content ?? ''
    baseTitle = state.title ?? ''
    await applyRemoteBody(state.content ?? '', state.title ?? '', state.icon ?? '')
  } catch (e) {
    if (handleReadForbidden(e)) return
    // Best-effort: the next poll retries.
  } finally {
    syncing = false
  }
}

/**
 * Replaces the article with someone else's body without moving the reader. Shared by the
 * polling fallback and the live channel; callers must skip tabs with unsaved edits.
 */
async function applyRemoteBody(remoteContent: string, remoteTitle: string, remoteIcon: string) {
  if (!page.value) return
  // Never replace a document that is being kept in sync step by step.
  if (collabMode.value) return
  if (remoteContent !== content.value) {
    // Tiptap replaces the document (and may scroll a focused selection into view), so the
    // block under the reading line is put back at the same viewport offset.
    closeMentionCard()
    const anchor = captureScrollAnchor()
    content.value = remoteContent
    refreshHeadings()
    await nextTick()
    restoreScrollAnchor(anchor)
    scheduleCursorMarks()
  }
  if (remoteTitle !== title.value) {
    title.value = remoteTitle
    spaces.patchPage(pageId.value!, { title: remoteTitle })
    document.title = `${remoteTitle || '无标题'} · 知序`
  }
  if (remoteIcon !== icon.value) {
    icon.value = remoteIcon
    spaces.patchPage(pageId.value!, { icon: remoteIcon })
  }
}

let collabResetInFlight = false

/**
 * Fetches the steps this tab missed (after an SSE reconnect or a remount) and applies them
 * in order. The editor queues its own unconfirmed steps and rebases them over these.
 */
async function syncCollab(attempt = 0): Promise<void> {
  if (!page.value || !collabMode.value) return
  const editor = editorRef.value
  if (!editor) {
    if (attempt < 25) window.setTimeout(() => void syncCollab(attempt + 1), 100)
    return
  }
  try {
    const state = await api.get<{
      version: number
      snapshotVersion: number
      steps: unknown[]
      clientIds: string[]
      reset: boolean
    }>(`/pages/${encodeURIComponent(pageKey.value!)}/collab/state?version=${editor.collabVersionNow()}`)
    if (state.reset) {
      await resetCollab()
      return
    }
    editor.applyCollabPayload(state)
  } catch (e) {
    if (handleReadForbidden(e)) return
    // The live channel or the next call retries; local steps stay queued in the editor.
  }
}

/**
 * Reloads the stored body after a write outside the step stream (sync client, API token,
 * restore) or when the missed steps are no longer in the server's log.
 */
async function resetCollab(): Promise<void> {
  if (collabResetInFlight) return
  collabResetInFlight = true
  try {
    // Load the new body first: remounting the editor before the new collab version arrives
    // would create it at the stale version and force another reset.
    await load()
    editorKey.value++
    await nextTick()
    void syncCollab()
  } finally {
    // A reset caused by a 409 can arrive from several in-flight requests at once.
    window.setTimeout(() => { collabResetInFlight = false }, 500)
  }
}

let metaTimer: ReturnType<typeof setTimeout> | undefined

/** Title/icon are outside the document steps; they persist separately (last writer wins). */
function queueMetaSave() {
  if (!canEdit.value) return
  clearTimeout(metaTimer)
  metaTimer = setTimeout(() => {
    metaTimer = undefined
    void saveMetaNow()
  }, 500)
}

async function saveMetaNow(): Promise<void> {
  if (!page.value || !canEdit.value || !hasActiveSession(auth)) return
  const value = title.value.trim()
  try {
    const saved = await api.post<{ revision: number; updatedAt?: string }>(
      `/pages/${encodeURIComponent(pageKey.value!)}/collab/meta`, {
      clientId: liveClientId,
      title: value,
      icon: icon.value,
    })
    page.value.revision = saved.revision
    page.value.updatedAt = saved.updatedAt ?? page.value.updatedAt
    baseTitle = value
  } catch (e) {
    if (handleReadForbidden(e)) return
    // The next keystroke, snapshot or export retries.
  }
}

function onCollabSaved(saved: { revision: number; updatedAt?: string }) {
  if (!page.value) return
  page.value.revision = saved.revision
  page.value.updatedAt = saved.updatedAt ?? page.value.updatedAt
}

function rememberDraftComment(anchor: TextAnchor) {
  const index = draftCommentAnchors.value.findIndex((item) => sameTextAnchor(item, anchor))
  if (index >= 0) draftCommentAnchors.value.splice(index, 1, { ...anchor })
  else draftCommentAnchors.value.push({ ...anchor })
  scheduleTitleVisuals()
}

function refreshDraftCommentAnchors() {
  if (pageId.value == null) return
  draftCommentAnchors.value = listCommentDrafts(pageId.value).map((item) => item.anchor)
  scheduleTitleVisuals()
}

function onCommentSelection(anchor: TextAnchor) {
  if (!canComment.value) {
    toast('当前权限设置不允许评论、回复或点赞', 'error')
    return
  }
  activeComment.value = null
  activeDraftAnchor.value = { ...anchor }
  composingAnchor.value = { ...anchor }
  rememberDraftComment(anchor)
  selectionAnchor.value = anchor
  panel.value = 'comments'
  void updateSelectionTop()
}

function onImageComment(anchor: TextAnchor) {
  onCommentSelection(anchor)
}

function onCommentClick(commentId: number) {
  if (commentId < 0) {
    const draft = draftCommentAnchors.value[-commentId - 1]
    if (draft) onCommentSelection(draft)
    return
  }
  const comment = comments.value.find((item) => item.id === commentId)
  if (!comment || comment.anchorStart == null || comment.anchorEnd == null || !comment.quote) return
  // A whole-board comment is listed in the page panel as the board it belongs to; it has no
  // text range, so it goes through the card path that locates the board (PRD AC-26).
  if (boardIdOfPanelComment(comment) != null) {
    onCommentCardActivate(commentId)
    return
  }
  activeComment.value = {
    id: commentId,
    request: ++commentFocusRequest,
    preserve: 'anchor',
    highlight: false,
  }
  activeDraftAnchor.value = null
  selectionAnchor.value = null
  selectionTop.value = null
  panel.value = 'comments'
}

function onCommentCardActivate(commentId: number, highlight = true) {
  if (commentId < 0) {
    const draft = draftCommentAnchors.value[-commentId - 1]
    if (draft) onCommentSelection(draft)
    return
  }
  const comment = comments.value.find((item) => item.id === commentId)
  if (!comment || comment.anchorStart == null || comment.anchorEnd == null || !comment.quote) return
  // A whole-board comment has no text range to highlight: its card locates the board (AC-26).
  locateBoardOfCard(commentId)
  activeComment.value = {
    id: commentId,
    request: ++commentFocusRequest,
    preserve: 'card',
    highlight,
  }
  activeDraftAnchor.value = null
  selectionAnchor.value = null
  selectionTop.value = null
  panel.value = 'comments'
}

function onDeactivateComment() {
  activeComment.value = null
}

function commentAnchorTop(anchor: TextAnchor): number | null {
  if (anchorScope(anchor) === 'title') {
    const textarea = titleRef.value
    const range = resolveTitleAnchor(anchor)
    if (!range) return textarea?.getBoundingClientRect().top ?? null
    const geometry = measureTitle(range.end, range.start)
    return geometry?.lines[0]?.top ?? geometry?.caret.top ?? textarea?.getBoundingClientRect().top ?? null
  }
  return editorRef.value?.anchorTop(anchor) ?? null
}

function resolveCommentAnchorTop(anchor: TextAnchor): number | null {
  return commentAnchorTop(anchor)
}

/**
 * Places one yellow badge per commented line in the right gutter. Several threads on the
 * same line collapse into one badge whose number is the number of threads on that line,
 * the way Feishu keeps the margin readable. Coordinates are scroll-document coordinates.
 */
function updateCommentMarginMarkers(): void {
  const scroll = scrollRef.value
  const body = scroll?.querySelector<HTMLElement>('.doc-body')
  if (!scroll || !body || panel.value !== null) {
    commentMarginMarkers.value = []
    return
  }
  if (body !== commentMarginBody) {
    if (commentMarginBody) commentMarginObserver?.unobserve(commentMarginBody)
    commentMarginBody = body
    if (!commentMarginObserver) {
      commentMarginObserver = new ResizeObserver(scheduleCommentMarginMarkers)
    }
    commentMarginObserver.observe(body)
    // The sidebar collapse changes the scroll column's width without changing the
    // article's own width, so the gutter badges must follow the container too.
    commentMarginObserver.observe(scroll)
  }
  const box = scroll.getBoundingClientRect()
  const bodyRect = body.getBoundingClientRect()
  const scrollLeft = scroll.scrollLeft
  // Sit near the viewport's right edge like Feishu, but never ride over the text column
  // on a narrow window. The custom page scrollbar owns the last 12px.
  const left = Math.max(bodyRect.right - box.left + scrollLeft + 8, scroll.clientWidth - 36 + scrollLeft)
  if (left + 26 > scroll.clientWidth + scrollLeft) {
    commentMarginMarkers.value = []
    return
  }
  const titleBox = titleWrap.value?.getBoundingClientRect() ?? null
  const items: { id: number; top: number; count: number }[] = []
  for (const comment of comments.value) {
    if (comment.anchorStart == null || comment.anchorEnd == null || !comment.quote) continue
    let rect: DOMRect | null = null
    if (comment.anchorScope === 'title') {
      const titleRect = titleCommentRects.value.find((item) => item.id === comment.id)
      if (titleRect && titleBox) {
        rect = new DOMRect(
          titleBox.left + titleRect.left,
          titleBox.top + titleRect.top,
          titleRect.width,
          titleRect.height,
        )
      } else {
        const top = commentAnchorTop({
          scope: 'title',
          start: comment.anchorStart,
          end: comment.anchorEnd,
          quote: comment.quote,
        })
        if (top != null) rect = new DOMRect(box.left, top, 1, 28)
      }
    } else {
      rect = scroll
        .querySelector(`.doc-body [data-comment-id="${comment.id}"]`)
        ?.getBoundingClientRect() ?? null
    }
    if (!rect || rect.width <= 0 || rect.height <= 0) continue
    items.push({
      id: comment.id,
      count: commentThreadCount(comment),
      // The 26px hit area centres an 18px chip; lift it so the chip sits on the
      // first quoted line instead of hanging below its baseline.
      top: rect.top - box.top + scroll.scrollTop - 4,
    })
  }
  items.sort((leftItem, rightItem) =>
    leftItem.top - rightItem.top || leftItem.id - rightItem.id)
  const lines: { ids: number[]; top: number; count: number }[] = []
  for (const item of items) {
    const line = lines[lines.length - 1]
    // Inline anchors on one line can differ by a pixel or two (different marks,
    // superscripts, images); adjacent lines are at least a full line-height apart.
    if (line && item.top - line.top <= 8) {
      line.ids.push(item.id)
      line.count += item.count
    } else {
      lines.push({ ids: [item.id], top: item.top, count: item.count })
    }
  }
  let cursor = Number.NEGATIVE_INFINITY
  commentMarginMarkers.value = lines.map((line) => {
    const top = Math.max(line.top, cursor)
    cursor = top + 26
    return { ids: line.ids, count: line.count, top, left }
  })
}

function scheduleCommentMarginMarkers(): void {
  if (commentMarginFrame) return
  commentMarginFrame = requestAnimationFrame(() => {
    commentMarginFrame = 0
    updateCommentMarginMarkers()
  })
}

function previewMarginComment(commentIds: number[]): void {
  hoveredMarginCommentIds.value = commentIds
}

function openMarginComment(commentIds: number[]): void {
  hoveredMarginCommentIds.value = []
  const first = commentIds[0]
  if (first != null) onCommentCardActivate(first, true)
}

async function updateSelectionTop() {
  await nextTick()
  if (selectionAnchor.value) selectionTop.value = commentAnchorTop(selectionAnchor.value)
}

function onAnchorCreated(anchor: TextAnchor) {
  if (sameTextAnchor(selectionAnchor.value, anchor)) {
    activeComment.value = null
    activeDraftAnchor.value = null
    composingAnchor.value = null
    selectionAnchor.value = null
    selectionTop.value = null
  }
}

let engagementSyncTimer: ReturnType<typeof setTimeout> | undefined
let engagementSyncInFlight = false
let engagementSyncQueued = false

function scheduleEngagementSync(): void {
  if (!page.value) return
  engagementSyncQueued = true
  clearTimeout(engagementSyncTimer)
  engagementSyncTimer = setTimeout(() => void syncEngagement(), 100)
}

async function syncEngagement(): Promise<void> {
  if (!page.value) return
  if (engagementSyncInFlight) {
    engagementSyncQueued = true
    return
  }
  engagementSyncInFlight = true
  engagementSyncQueued = false
  const id = page.value.id
  const key = pageKey.value
  if (!key) return
  try {
    const data = await api.get<EngagementSnapshot>(`/pages/${encodeURIComponent(key)}/comments`)
    if (page.value?.id === id) applyEngagementSnapshot(data)
  } catch (e) {
    if (handleReadForbidden(e)) return
    // The next live event or reconnect retries.
  } finally {
    engagementSyncInFlight = false
    if (engagementSyncQueued) scheduleEngagementSync()
  }
}

function applyEngagementSnapshot(snapshot: EngagementSnapshot): void {
  if (snapshot.engagementVersion < lastEngagementVersion) return
  lastEngagementVersion = snapshot.engagementVersion
  if (page.value) {
    page.value.engagementVersion = snapshot.engagementVersion
    page.value.likeCount = snapshot.likeCount
    page.value.likedByMe = snapshot.likedByMe
    page.value.likers = snapshot.likers
  }
  onCommentsLoaded(snapshot.comments, snapshot.engagementVersion)
}

function onCommentsLoaded(loadedComments: Comment[], engagementVersion?: number) {
  if (engagementVersion != null && engagementVersion < lastEngagementVersion) {
    // A live event landed while this snapshot was in flight; refetch instead of
    // overwriting newer like/comment state with the older response.
    scheduleEngagementSync()
    return
  }
  if (engagementVersion != null && engagementVersion > lastEngagementVersion) {
    lastEngagementVersion = engagementVersion
    if (page.value) page.value.engagementVersion = engagementVersion
  }
  commentAnchors.value = loadedComments.flatMap((comment) => {
    // A whole-board comment (F-20) belongs to a board, not to a text range of the body.
    if ((comment.anchorScope as string | null | undefined) === 'board') return []
    if (comment.anchorScope === 'title'
      || comment.anchorStart == null
      || comment.anchorEnd == null
      || !comment.quote) return []
    return [{
      id: comment.id,
      scope: comment.anchorScope === 'image' ? 'image' as const : 'body' as const,
      start: comment.anchorStart,
      end: comment.anchorEnd,
      quote: comment.quote,
    }]
  })
  // A whole-board comment is listed in the page panel as the board it is attached to (F-20).
  const boardIds = new Set(loadedComments.map((comment) => boardIdOfComment(comment)).filter((id): id is number => id != null))
  const boardTitles = new Map<number, string>()
  for (const id of boardIds) {
    const known = boardStore.docs.get(id)?.title
    boardTitles.set(id, known || '画板')
  }
  comments.value = pagePanelComments(loadedComments, (boardId) => boardTitles.get(boardId) ?? `#${boardId}`)
  if (activeComment.value && !findComment(loadedComments, activeComment.value.id)) {
    activeComment.value = null
  }
  scheduleTitleVisuals()
  scheduleCommentMarginMarkers()
}

function onDraftsChanged(anchors: TextAnchor[]) {
  draftCommentAnchors.value = anchors.map((anchor) => ({ ...anchor }))
  if (activeDraftAnchor.value
    && !draftCommentAnchors.value.some((anchor) => sameTextAnchor(anchor, activeDraftAnchor.value))) {
    activeDraftAnchor.value = null
  }
  if (composingAnchor.value
    && !draftCommentAnchors.value.some((anchor) => sameTextAnchor(anchor, composingAnchor.value))) {
    composingAnchor.value = null
  }
  scheduleTitleVisuals()
}

function onActiveDraftChanged(anchor: TextAnchor | null) {
  if (anchor) {
    activeDraftAnchor.value = { ...anchor }
    composingAnchor.value = { ...anchor }
  } else {
    // The rail may clear its active card when a published comment is selected; the draft
    // composer is still open, so its presence stays until the draft itself disappears.
    activeDraftAnchor.value = null
  }
}

function selectCommentAnchor(anchor: TextAnchor) {
  if (anchorScope(anchor) === 'title') focusTitleAnchor(anchor)
  else editorRef.value?.focusAnchor(anchor)
}

function closeComments() {
  panel.value = null
  activeComment.value = null
  activeDraftAnchor.value = null
  composingAnchor.value = null
  selectionAnchor.value = null
  selectionTop.value = null
  void nextTick(() => {
    refreshDraftCommentAnchors()
    schedulePageScrollbarUpdate()
  })
}

function toggleComments() {
  if (panel.value === 'comments') closeComments()
  else panel.value = 'comments'
}

function toggleMoreMenu() {
  moreMenuOpen.value = !moreMenuOpen.value
  if (moreMenuOpen.value) {
    modeMenuOpen.value = false
    readersOpen.value = false
  }
}

function favoriteFromMenu() {
  moreMenuOpen.value = false
  void toggleFavorite()
}

/** Pins this article to the personal shortcut list (F-2). */
async function addShortcutFromMenu() {
  moreMenuOpen.value = false
  if (!page.value) return
  try {
    const created = await shortcuts.add('page', page.value.id)
    toast(created ? '已添加到快捷方式' : '已在快捷方式中')
  } catch (e) {
    if (!handleForbidden(e)) toast(errorMessage(e), 'error')
  }
}

function copyLinkFromMenu() {
  moreMenuOpen.value = false
  copyLink()
}

/** Exports this page in the requested format, or with its subpages as a .zip. Pending edits are saved first. */
async function exportPage(kind: ExportKind) {
  moreMenuOpen.value = false
  if (!page.value || exporting.value) return
  if (!canExportContent.value) {
    toast('当前权限设置不允许导出、下载或打印', 'error')
    return
  }
  exporting.value = true
  try {
    const target = await chooseSaveTarget(`${safeName(title.value.trim() || '无标题')}.${EXPORT_EXTENSION[kind]}`)
    if (!target) return
    clearTimeout(exportStateTimer)
    const label = EXPORT_LABEL[kind]
    exportState.value = { title: `正在导出 ${label}`, detail: '正在保存最新内容…', progress: 0.02 }
    await save()
    if (kind === 'zip') {
      const n = await exportZip(page.value.spacePublicId, page.value.publicId, title.value.trim() || '无标题', (text) => {
        if (exportState.value) {
          exportState.value.detail = text
          exportState.value.progress = 0.6
        }
      }, target)
      if (exportState.value) exportState.value.progress = 1
      toast(target.askLocation ? `已保存 ${n} 个页面` : `已导出 ${n} 个页面`)
    } else if (kind === 'md') {
      if (exportState.value) {
        exportState.value.detail = '正在生成 Markdown…'
        exportState.value.progress = 0.5
      }
      await exportPageMarkdown(page.value.spacePublicId, page.value.publicId, target)
      if (exportState.value) exportState.value.progress = 1
      toast(target.askLocation ? 'Markdown 已保存' : 'Markdown 已开始下载')
    } else if (kind === 'pdf') {
      const result = await exportPagePdf(page.value.spacePublicId, page.value.publicId, (detail, progress) => {
        if (!exportState.value) return
        exportState.value.detail = detail
        if (progress != null) exportState.value.progress = progress
      }, target)
      if (exportState.value) exportState.value.progress = 1
      toast(target.askLocation ? 'PDF 已保存' : 'PDF 已开始下载')
      reportPartialExport(result)
    } else {
      if (exportState.value) {
        exportState.value.detail = '正在生成 Word 文档…'
        exportState.value.progress = 0.5
      }
      const result = await exportPageDocx(page.value.spacePublicId, page.value.publicId, target)
      if (exportState.value) exportState.value.progress = 1
      toast(target.askLocation ? 'Word 已保存' : 'Word 已开始下载')
      reportPartialExport(result)
    }
    if (exportState.value) {
      exportState.value.detail = '导出完成'
      exportState.value.progress = 1
    }
    exportStateTimer = setTimeout(() => { exportState.value = null }, 900)
  } catch (e) {
    exportState.value = null
    if (!handleForbidden(e)) toast(errorMessage(e), 'error')
  } finally {
    exporting.value = false
  }
}

/**
 * A downloaded file that misses a board is announced, never passed off as a complete export
 * (PRD §6.6, EXT-1): the board is shown as 「［画板］」 in the file, and the user is told to
 * open the board once (an empty board has nothing to draw) and export again.
 */
function reportPartialExport(result: PageExportResult): void {
  if (!result.partial) return
  toast(`导出完成，但有 ${result.fallback} 个画板未能渲染，文件中以「［画板］」占位；请打开该画板确认有内容后重试`, 'error')
}

/** Whether the user may edit at all (permission and no unresolved conflict). */
const canModify = computed(() => !!page.value && canEditContent.value && status.value !== 'conflict')
/** Whether the editor is actually in edit mode for this tab (read mode disables autosave). */
const canEdit = computed(() => canModify.value && !readMode.value)
// Inline preview editing only counts on an editable article; leaving edit mode clears the
// report at once and does not restore it when edit mode returns (PRD F-9).
watch(canEdit, (value) => {
  articleEditable.value = value
  if (!value) clearInlineEdit()
}, { immediate: true })
watch(canEditContent, (value) => {
  if (value) return
  importOpen.value = false
  iconPicker.value = false
  modeMenuOpen.value = false
  if (openBoardId.value != null) boardEditing.value = false
})

/**
 * Whether the body editor's local undo/redo stacks can be used (PRD article-undo F-3).
 * BlockEditor reports the two depths after every transaction; a remounted editor starts
 * with empty stacks.
 */
const historyCanUndo = ref(false)
const historyCanRedo = ref(false)

function onEditorHistory(state: { canUndo: boolean; canRedo: boolean }): void {
  historyCanUndo.value = state.canUndo
  historyCanRedo.value = state.canRedo
}

function undoArticle(): void {
  if (!canEdit.value || openBoardId.value != null) return
  editorRef.value?.undo()
}

function redoArticle(): void {
  if (!canEdit.value || openBoardId.value != null) return
  editorRef.value?.redo()
}

watch(editorKey, () => {
  historyCanUndo.value = false
  historyCanRedo.value = false
  // The editor (and its `.doc-body`) is remounted; re-attach the layout observers.
  nextTick().then(ensureCursorObservers)
})

/**
 * Closes the full screen board editor (PRD F-2). The document gets the caret back, so the
 * user continues where they left off (PRD AC-3).
 */
function closeBoard(): void {
  openBoardId.value = null
  boardEditing.value = false
  emitBoardExit()
}

/**
 * Inserts a board PNG into the document right after the board block it was exported from
 * (PRD F-24, AC-31). The upload already happened in the editor; this only adds the image.
 */
function insertBoardImage(boardId: number, image: { url: string; width: number; height: number; alt: string }): boolean {
  if (!editorRef.value) return false
  return editorRef.value.insertImageAfterBoard(boardId, { src: image.url, alt: image.alt || '画板' }) ?? false
}

/** The board editor asks whether its picture reached the article; only then it says so. */
function insertOpenBoardImage(image: { url: string; width: number; height: number; alt: string }): boolean {
  return openBoardId.value != null ? insertBoardImage(openBoardId.value, image) : false
}

/** A board comment was posted / edited / deleted in the editor; the page's list follows (F-20). */
let boardHighlightTimer: ReturnType<typeof setTimeout> | undefined

/**
 * A whole-board comment of the page panel: scroll the page to that board and mark it for a
 * moment (PRD AC-26). The board has no text range, so the block itself is the target.
 */
function locateBoardOfCard(commentId: number): void {
  // The page panel lists a whole-board comment as the board it belongs to (`pagePanelComments`):
  // the card has no text range, so the board id is read from that listing, not from the
  // stored anchor (whose scope the panel has rewritten).
  const comment = comments.value.find((item) => item.id === commentId)
  const panelBoardId = comment ? boardIdOfPanelComment(comment) : null
  const anchorBoardId = comment ? boardIdOfComment(comment) : null
  const boardId = panelBoardId ?? anchorBoardId
  if (boardId == null) return
  void nextTick(() => {
    const block = document.querySelector<HTMLElement>(`[data-type="board"][data-board-id="${boardId}"]`)
    if (!block) {
      toast('没有找到这条评论所在的画板', 'error')
      return
    }
    highlightBoardBlock(block)
  })
}

/** The board a card of the page panel stands for (see `pagePanelComments`). */
function boardIdOfPanelComment(comment: Comment): number | null {
  const start = Number(comment.anchorStart)
  if (!Number.isFinite(start) || start < 1_000_000) return null
  const boardId = start - 1_000_000
  return Number.isInteger(boardId) && boardId > 0 ? boardId : null
}

/** Scrolls the board into the middle of the view and marks it for a moment (AC-26). */
function highlightBoardBlock(block: HTMLElement): void {
  block.scrollIntoView({ block: 'center', behavior: 'smooth' })
  block.classList.add('board-block-located')
  clearTimeout(boardHighlightTimer)
  boardHighlightTimer = setTimeout(() => block.classList.remove('board-block-located'), 2400)
}

async function onBoardCommentsChanged(): Promise<void> {
  const id = pageId.value
  if (id == null) return
  try {
    onCommentsLoaded((await api.get<{ comments: Comment[] }>(`/pages/${id}/comments`)).comments)
  } catch {
    // The page's comment panel loads them again when it is opened.
  }
}
/** Documents with a step version are edited through Operational Transformation, not autosave. */
const collabMode = computed(() => !!page.value && page.value.collabVersion != null)
const statusText = computed(() => ({
  saved: page.value ? `已保存 · ${relativeTime(page.value.updatedAt)}` : '',
  dirty: '编辑中…',
  saving: '保存中…',
  error: '保存失败，稍后自动重试',
  conflict: '页面已被他人修改',
}[status.value]))

let timer: ReturnType<typeof setTimeout> | undefined
let inFlight: Promise<void> | null = null
/** Content and title as last acknowledged by the server; the base for a three-way merge. */
let baseContent = ''
let baseTitle = ''
let dirtySince: number | null = null

function isForbidden(e: unknown): boolean {
  return e instanceof ApiError && e.status === 403
}

function isPageNoAccess(e: unknown): boolean {
  return isPageNoAccessError(e)
}

function genericUnavailableMessage(e: unknown): string {
  if (apiErrorCode(e) === 'PAGE_DELETED') return '页面已删除'
  if (e instanceof ApiError && e.status === 404) return '页面不存在或当前不可访问'
  return '当前内容暂不可用'
}

/** Stops every live connection and clears the document so revoked content cannot linger. */
function stopPageConnections() {
  stopPresence()
  disconnectLive?.()
  disconnectLive = undefined
  liveConnected = false
  clearInterval(syncTimer)
  syncTimer = undefined
  clearTimeout(timer)
  timer = undefined
  clearTimeout(metaTimer)
  metaTimer = undefined
  clearTimeout(draftTimer)
  draftTimer = undefined
  clearTimeout(engagementSyncTimer)
  engagementSyncTimer = undefined
  clearTimeout(exportStateTimer)
  exportStateTimer = undefined
  clearInlineEdit()
  emitBoardExit()
}

let disconnectPermissionContextLive: (() => void) | undefined
let permissionContextLiveOpen = false

const permissionContextRefresh = createPermissionContextRefreshQueue(
  () => noAccess.value && unavailableMode.value === 'request'
    && !permissionContextLoading.value && !requestSubmitting.value,
  () => loadPermissionRequestContext(true),
)

function startPermissionContextLive() {
  if (disconnectPermissionContextLive) return
  permissionContextLiveOpen = false
  disconnectPermissionContextLive = subscribeNotifications({
    onOpen: () => {
      if (permissionContextLiveOpen) permissionContextRefresh.notify()
      permissionContextLiveOpen = true
    },
    onMessage: (data) => {
      if (permissionContextChangeKey(data) === props.pageKey) permissionContextRefresh.notify()
    },
  })
}

function stopPermissionContextLive() {
  disconnectPermissionContextLive?.()
  disconnectPermissionContextLive = undefined
  permissionContextLiveOpen = false
  permissionContextRefresh.cancel()
}

function enterNoAccess(mode: 'request' | 'generic' = 'generic', message = '当前内容不可用') {
  noAccess.value = true
  unavailableMode.value = mode
  permissionContextRefresh.cancel()
  document.title = mode === 'request' ? '权限申请 · 知序' : '内容不可用 · 知序'
  noAccessMessage.value = message || (mode === 'request' ? '你没有阅读此页面的权限' : '当前内容不可用')
  stopPageConnections()
  activeDialog.value = null
  panel.value = null
  iconPicker.value = false
  modeMenuOpen.value = false
  moreMenuOpen.value = false
  openBoardId.value = null
  page.value = null
  access.value = null
  title.value = ''
  icon.value = ''
  content.value = ''
  baseContent = ''
  baseTitle = ''
  comments.value = []
  commentAnchors.value = []
  draftCommentAnchors.value = []
  readers.value = []
  status.value = 'saved'
  loadError.value = ''
  permissionContext.value = null
  permissionContextError.value = ''
  permissionContextLoading.value = mode === 'request'
  requestFormOpen.value = false
  requestSubmitting.value = false
  requestSubmitError.value = ''
  if (mode === 'request') {
    startPermissionContextLive()
    void loadPermissionRequestContext()
  } else {
    stopPermissionContextLive()
  }
}

function handleForbidden(e: unknown) {
  if (isPageNoAccess(e)) {
    enterNoAccess('request', '你没有阅读此页面的权限')
    return true
  }
  if (isForbidden(e)) {
    toast(errorMessage(e), 'error')
    return true
  }
  return false
}

/** Background sync calls use this variant so an action-level 403 never clears the article or spams toasts. */
function handleReadForbidden(e: unknown): boolean {
  if (!isPageNoAccess(e)) return false
  enterNoAccess('request', '你没有阅读此页面的权限')
  return true
}

function applyPermissionRequestContext(context: PermissionRequestContext, preserveForm: boolean) {
  permissionContext.value = context
  noAccess.value = true
  unavailableMode.value = 'request'
  const currentSpace = spaces.list.find((space) => space.publicId === context.page.space.publicId)
  if (currentSpace) spaces.pageSpaceId = currentSpace.id
  document.title = `${context.page.title || '无标题'} · 权限申请 · 知序`
  if (preserveForm && requestFormOpen.value && context.request.canSubmit) return
  requestFormOpen.value = !context.request.latest
  requestRole.value = context.request.requestableRoles[0] ?? null
  requestNote.value = context.request.latest?.note ?? ''
  requestSubmitError.value = ''
}

async function loadPermissionRequestContext(preserveForm = false) {
  const sequence = ++permissionContextSequence
  permissionContextLoading.value = true
  permissionContextError.value = ''
  try {
    const context = await api.get<PermissionRequestContext>(
      `/pages/${encodeURIComponent(props.pageKey)}/permission-request-context`)
    if (sequence !== permissionContextSequence) return
    if (props.pageKey !== context.page.publicId) {
      const params: Record<string, string> = { key: context.page.publicId }
      const slug = pageSlug(context.page.title)
      if (slug) params.slug = slug
      await router.replace({ name: 'page', params, query: route.query, hash: route.hash })
      return
    }
    if (context.canRead) {
      noAccess.value = false
      unavailableMode.value = null
      permissionContext.value = null
      await load()
      return
    }
    applyPermissionRequestContext(context, preserveForm)
    permissionContextLoading.value = false
  } catch (e) {
    if (sequence !== permissionContextSequence) return
    if (isGenericUnavailableError(e)) {
      enterNoAccess('generic', genericUnavailableMessage(e))
      return
    }
    permissionContextError.value = errorMessage(e)
    permissionContextLoading.value = false
  } finally {
    if (sequence === permissionContextSequence) permissionContextRefresh.resume()
  }
}

function openResubmissionForm() {
  const context = permissionContext.value
  if (!context?.request.canSubmit || !context.request.requestableRoles.length) return
  const previous = context.request.latest
  requestRole.value = previous && context.request.requestableRoles.includes(previous.requestedRole)
    ? previous.requestedRole
    : context.request.requestableRoles[0] ?? null
  requestNote.value = previous?.note ?? ''
  requestSubmitError.value = ''
  requestFormOpen.value = true
}

async function submitPermissionRequest() {
  const context = permissionContext.value
  if (!context || requestSubmitting.value) return
  if (!requestRole.value) {
    requestSubmitError.value = '请选择要申请的权限'
    return
  }
  if (requestNoteLength.value > 200) {
    requestSubmitError.value = '备注不能超过 200 个字符'
    return
  }
  requestSubmitting.value = true
  requestSubmitError.value = ''
  try {
    const response = await api.post<{
      request: PermissionRequestItem
      canSubmit: boolean
      blockReason: PermissionRequestContext['request']['blockReason']
    }>(`/pages/${encodeURIComponent(context.page.publicId)}/permission-requests`, {
      role: requestRole.value,
      ...(requestNote.value.trim() ? { note: requestNote.value.trim() } : {}),
    })
    if (permissionContext.value !== context) return
    context.request.latest = response.request
    context.request.canSubmit = response.canSubmit
    context.request.blockReason = response.blockReason
    requestFormOpen.value = false
    requestSubmitError.value = ''
    toast('权限申请已提交，等待审批')
  } catch (e) {
    requestSubmitError.value = errorMessage(e)
  } finally {
    requestSubmitting.value = false
    permissionContextRefresh.resume()
  }
}

function refreshPermissionRequestState() {
  if (permissionContextLoading.value || requestSubmitting.value) return
  void loadPermissionRequestContext(true)
}

let accessSeq = 0
async function refreshAccess(): Promise<PageAccess | null> {
  if (noAccess.value) return null
  const key = pageKey.value
  if (!key) return null
  const seq = ++accessSeq
  try {
    const next = await api.get<PageAccess>(`/pages/${encodeURIComponent(key)}/access`)
    if (seq !== accessSeq || pageKey.value !== key) return access.value
    const previous = access.value?.effectiveRole ?? page.value?.effectiveRole
    access.value = next
    if (next.effectiveRole === 'none') {
      enterNoAccess('request', '你没有阅读此页面的权限')
      return null
    }
    if (previous !== next.effectiveRole && next.effectiveRole === 'read') {
      clearInlineEdit()
      if (openBoardId.value != null) boardEditing.value = false
    }
    if (liveConnectionNeedsReconnect) {
      liveConnectionNeedsReconnect = false
      connectLive()
    }
    return next
  } catch (e) {
    if (handleForbidden(e)) return null
    toast(`权限信息刷新失败：${errorMessage(e)}`, 'error')
    return null
  }
}

async function ensureAccess(): Promise<boolean> {
  if (access.value) return true
  await refreshAccess()
  return !!access.value && !noAccess.value
}

async function load() {
  stopPermissionContextLive()
  permissionContextSequence += 1
  noAccess.value = false
  unavailableMode.value = null
  permissionContext.value = null
  permissionContextLoading.value = false
  permissionContextError.value = ''
  try {
    const data = await api.get<{ page: PageDetail }>(`/pages/by-key/${encodeURIComponent(props.pageKey)}`)
    // Legacy numeric links and stale bookmarks are upgraded to the opaque token in place;
    // the keyed RouterView remounts and reloads by the canonical key.
    if (props.pageKey !== data.page.publicId) {
      await router.replace({ name: 'page', params: pageRouteParamsFor(data.page), query: route.query, hash: route.hash })
      return
    }
    page.value = data.page
    access.value = null
    lastEngagementVersion = data.page.engagementVersion ?? 0
    // The canonical URL has no space segment; the sidebar follows the loaded page.
    spaces.pageSpaceId = data.page.spaceId
    title.value = data.page.title
    icon.value = data.page.icon
    content.value = data.page.content
    baseContent = data.page.content
    baseTitle = data.page.title
    refreshHeadings()
    commentAnchors.value = []
    refreshDraftCommentAnchors()
    try {
      access.value = await api.get<PageAccess>(
        `/pages/${encodeURIComponent(data.page.publicId)}/access`)
    } catch (e) {
      if (isPageNoAccess(e)) throw e
      toast(`权限信息加载失败：${errorMessage(e)}`, 'error')
    }
    if (access.value?.effectiveRole === 'none') {
      enterNoAccess('request', '你没有阅读此页面的权限')
      return
    }
    try {
      const commentsData = await api.get<EngagementSnapshot>(
        `/pages/${encodeURIComponent(data.page.publicId)}/comments`)
      applyEngagementSnapshot(commentsData)
    } catch (e) {
      if (isPageNoAccess(e)) throw e
      toast(errorMessage(e), 'error')
    }
    status.value = 'saved'
    document.title = `${data.page.title || '无标题'} · 知序`
    canonicalizePageUrl(data.page)
    activeHeading.value = -1
    await nextTick()
    updateScrollState()
    updatePageScrollbar()
    ensureCursorObservers()
    scheduleCursorMarks()
    revealHeadingFromRoute()
    void revealMentionFromRoute()
    void revealCommentFromRoute()
    if (noAccess.value) {
      stopPageConnections()
      return
    }
    connectLive()
    openPermissionRequestsFromRoute()
  } catch (e) {
    if (isPageNoAccess(e)) {
      enterNoAccess('request', '你没有阅读此页面的权限')
      return
    }
    if (isGenericUnavailableError(e)) {
      enterNoAccess('generic', genericUnavailableMessage(e))
      return
    }
    loadError.value = errorMessage(e)
  }
}

/** Parameters for the canonical article URL, including its readable slug. */
function pageRouteParamsFor(page: PageDetail): Record<string, string> {
  const params: Record<string, string> = { key: page.publicId }
  const slug = pageSlug(page.title)
  if (slug) params.slug = slug
  return params
}

/** Parameters for the canonical article URL, including its readable slug. */
function pageRouteParams(): Record<string, string> {
  const params: Record<string, string> = { key: page.value?.publicId ?? props.pageKey }
  const slug = pageSlug(page.value?.title ?? title.value)
  if (slug) params.slug = slug
  return params
}

/** Adds/refreshes the cosmetic slug without reloading the page. */
function canonicalizePageUrl(page: PageDetail) {
  const slug = pageSlug(page.title)
  const currentKey = typeof route.params.key === 'string' ? route.params.key : ''
  const current = typeof route.params.slug === 'string' ? route.params.slug : ''
  if (currentKey === page.publicId && current === slug) return
  void router.replace({ name: 'page', params: pageRouteParamsFor(page), query: route.query, hash: route.hash })
}

/** Drops the transient ?reveal= nonce while keeping the shareable comment/mention marker. */
function stripRevealQuery() {
  if (!('reveal' in route.query)) return
  const query = { ...route.query }
  delete query.reveal
  void router.replace({ name: 'page', params: pageRouteParams(), query, hash: route.hash })
}

/**
 * A notification link lands here with ?mention=<occurrence>. Wait for the editor to mount
 * (it is created in the child after the page data arrives), then scroll to the Nth mention
 * of the signed-in user and pulse it. If the passage was removed meanwhile, keep the page.
 * The marker stays in the URL so the link can be reloaded or shared.
 */
async function revealMentionFromRoute() {
  const raw = route.query.mention
  if (typeof raw !== 'string') return
  const occurrence = Number(raw)
  stripRevealQuery()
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

function findComment(items: Comment[], id: number): Comment | null {
  for (const comment of items) {
    if (comment.id === id) return comment
    const reply = findComment(comment.replies ?? [], id)
    if (reply) return reply
  }
  return null
}

function findCommentByKey(items: Comment[], key: string): Comment | null {
  for (const comment of items) {
    if (comment.publicId === key || String(comment.id) === key) return comment
    const reply = findCommentByKey(comment.replies ?? [], key)
    if (reply) return reply
  }
  return null
}

/**
 * A comment notification lands here with ?comment=<id>. Comments are loaded with the page,
 * so wait for the target card to render (the anchored panel opens first when needed), then
 * scroll it into view and flash it.
 */
async function revealCommentFromRoute() {
  const raw = route.query.comment
  if (typeof raw !== 'string') return
  stripRevealQuery()
  if (!raw) return
  const target = findCommentByKey(comments.value, raw)
  if (target && target.anchorStart != null && target.anchorEnd != null && target.quote) panel.value = 'comments'
  for (let attempt = 0; attempt < 30; attempt++) {
    await nextTick()
    // The article itself also carries data-comment-id on its highlight decoration; prefer
    // the rendered comment card/reply so the flash lands on the comment.
    const current = findCommentByKey(comments.value, raw)
    const commentId = current?.id ?? (/^\d+$/.test(raw) ? Number(raw) : null)
    const card = commentId == null ? null : document.querySelector<HTMLElement>(
      `.comment-module-card[data-comment-id="${commentId}"], .comment-reply[data-comment-id="${commentId}"]`)
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' })
      card.classList.add('comment-flash')
      setTimeout(() => card.classList.remove('comment-flash'), 2400)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  toast('通知对应的评论可能已被删除')
}

watch(() => route.query.comment, () => {
  if (page.value) void revealCommentFromRoute()
})
// Clicking the same notification again keeps the same article URL, so a changing nonce is
// what tells the open page to reveal the target a second time.
watch(() => route.query.reveal, (nonce) => {
  if (!nonce || !page.value) return
  void revealMentionFromRoute()
  void revealCommentFromRoute()
})

function schedule() {
  if (!canEdit.value) return
  status.value = 'dirty'
  dirtySince ??= Date.now()
  clearTimeout(timer)
  // Save shortly after typing stops, but never let a continuous stream of edits postpone
  // persistence past MAX_SAVE_DELAY.
  const untilMax = dirtySince + MAX_SAVE_DELAY - Date.now()
  timer = setTimeout(save, Math.max(0, Math.min(SAVE_DELAY, untilMax)))
}

/** Saves the latest local state. Calls made while a save is running chain after it. */
async function save(): Promise<void> {
  if (!hasActiveSession(auth)) return
  if (collabMode.value) {
    // Collaborative persistence: send remaining steps, wait for confirmation, snapshot.
    clearTimeout(metaTimer)
    await saveMetaNow()
    await editorRef.value?.flushCollab()
    return
  }
  clearTimeout(timer)
  if (inFlight) {
    await inFlight
    if (status.value === 'dirty' || status.value === 'error') return save()
    return
  }
  if (!page.value || (status.value !== 'dirty' && status.value !== 'error')) return
  dirtySince = null
  status.value = 'saving'
  inFlight = performSave()
  await inFlight
}

/**
 * Saves until the server accepts the content. A 409 means someone else saved meanwhile, so
 * the local edits are rebased onto their version and saved again instead of being dropped.
 */
async function performSave(): Promise<void> {
  try {
    for (let attempt = 0; attempt < MERGE_ATTEMPTS; attempt++) {
      const body = {
        title: title.value.trim(),
        icon: icon.value,
        content: content.value,
        revision: page.value!.revision,
      }
      try {
        const res = await api.put<{ revision: number; updatedAt: string }>(
          `/pages/${encodeURIComponent(pageKey.value!)}`, body)
        page.value!.revision = res.revision
        page.value!.updatedAt = res.updatedAt
        baseTitle = body.title
        baseContent = body.content
        // Edits typed while saving keep the page dirty and trigger another save.
        const changed = body.title !== title.value.trim() || body.icon !== icon.value || body.content !== content.value
        if (changed) schedule()
        else status.value = 'saved'
        return
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) throw e
        if (attempt === MERGE_ATTEMPTS - 1 || !(await rebaseOntoLatest())) {
          status.value = 'conflict'
          return
        }
      }
    }
  } catch (e) {
    if (handleForbidden(e)) {
      status.value = 'saved'
      return
    }
    status.value = 'error'
    toast(errorMessage(e), 'error')
    timer = setTimeout(save, 5000)
  } finally {
    inFlight = null
  }
}

/**
 * Fetches the version that won the race and merges this tab's edits into it. Different blocks
 * are all kept; only a block changed by both sides resolves in favour of this tab (the other
 * version is already stored in history). Returns false when the fetch fails.
 */
async function rebaseOntoLatest(): Promise<boolean> {
  try {
    const data = await api.get<{ page: PageDetail }>(`/pages/${encodeURIComponent(pageKey.value!)}`)
    const localContent = content.value
    const localTitle = title.value.trim()
    const merged = mergeArticle(baseContent, localContent, data.page.content)
    const mergedTitle = mergeTitle(baseTitle, localTitle, data.page.title)
    page.value!.revision = data.page.revision
    page.value!.updatedAt = data.page.updatedAt
    if (merged.content !== content.value) content.value = merged.content
    if (mergedTitle !== title.value) {
      title.value = mergedTitle
      spaces.patchPage(pageId.value!, { title: mergedTitle })
    }
    // The next attempt assumes the fetched revision and its body as the merge base.
    baseContent = data.page.content
    baseTitle = data.page.title
    if (merged.conflicts) toast('已合并其他人的修改；同一段落的冲突保留了你的版本')
    return true
  } catch {
    return false
  }
}

function onTitle(e: Event) {
  title.value = (e.target as HTMLTextAreaElement).value.replace(/\n/g, '')
  titleCommentRange = null
  spaces.patchPage(pageId.value!, { title: title.value.trim() })
  scheduleCursorMarks()
  emitTitleCursor()
  if (collabMode.value) {
    queueMetaSave()
    return
  }
  schedule()
  queueDraft()
}

function onTitleKey(e: KeyboardEvent) {
  // Keyboard moves track their own direction; drop the mouse state so it cannot mislead.
  titlePointerDownAt = null
  titlePointerDrag = null
  if (e.key === 'Enter') {
    e.preventDefault()
    editorRef.value?.focusStart()
  }
}

function chooseIcon(value: string) {
  icon.value = value
  iconPicker.value = false
  spaces.patchPage(pageId.value!, { icon: value })
  if (collabMode.value) {
    queueMetaSave()
    return
  }
  schedule()
  queueDraft()
}

function onContent(html: string) {
  content.value = html
  refreshHeadings()
  ensureCursorObservers()
  schedulePageScrollbarUpdate()
  scheduleCommentMarginMarkers()
  // Remote caret positions are expressed as block index + character offset, so they can
  // be outdated while the text they point at is still arriving. Replacing the DOM is the
  // signal to re-measure; otherwise a cursor that arrived just before the steps would
  // stay clamped to the old end of the block until the next presence heartbeat.
  scheduleCursorMarks()
  // In collaborative mode the step stream already persists this edit.
  if (collabMode.value) return
  schedule()
  queueDraft()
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
  const line = scroll.getBoundingClientRect().top + 132
  let current = -1
  container.querySelectorAll('h1, h2, h3').forEach((el, i) => {
    if (!(el as HTMLElement).clientHeight) return // folded away
    if (el.getBoundingClientRect().top <= line) current = i
  })
  activeHeading.value = current
}

interface CommentScrollGeometry {
  position: number
  total: number
  maxScroll: number
  restoreDistance: number
}

function commentScrollGeometry(): CommentScrollGeometry | null {
  const scroll = scrollRef.value
  const panel = commentRailRef.value
  if (!scroll || !panel?.hasActiveLayout()) return null
  const restoreDistance = panel.getLayoutRestoreDistance()
  if (restoreDistance <= 0.5) return null
  const maxScroll = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
  const restoreOffset = panel.getLayoutRestoreOffset()
  let position = restoreDistance + scroll.scrollTop
  if (restoreOffset > 0.01 && scroll.scrollTop <= 0.5) {
    position = restoreDistance - restoreOffset
  }
  return {
    position: Math.max(0, Math.min(maxScroll + restoreDistance, position)),
    total: maxScroll + restoreDistance,
    maxScroll,
    restoreDistance,
  }
}

function updatePageScrollbar() {
  const scroll = scrollRef.value
  if (!scroll) {
    pageScrollMetrics.value = { visible: false, top: 0, height: 32 }
    return
  }
  const maxScroll = scroll.scrollHeight - scroll.clientHeight
  const geometry = commentScrollGeometry()
  if (maxScroll <= 1 && !geometry) {
    pageScrollMetrics.value = { visible: false, top: 0, height: 32 }
    return
  }
  const extra = geometry ? geometry.restoreDistance : 0
  const quantity = geometry?.total ?? maxScroll
  const position = geometry?.position ?? scroll.scrollTop
  const trackHeight = Math.max(1, scroll.clientHeight)
  const height = Math.max(32, Math.min(
    trackHeight,
    trackHeight * scroll.clientHeight / Math.max(scroll.clientHeight, scroll.scrollHeight + extra),
  ))
  const top = (position / quantity) * Math.max(0, trackHeight - height)
  pageScrollMetrics.value = { visible: true, top, height }
}

const PAGE_SCROLL_MIN_MS = 620
const PAGE_SCROLL_MAX_MS = 900

function easePageScroll(progress: number): number {
  return progress < 0.5
    ? 4 * progress ** 3
    : 1 - (-2 * progress + 2) ** 3 / 2
}

function cancelPageScrollAnimation(): void {
  if (!pageScrollAnimationFrame) return
  cancelAnimationFrame(pageScrollAnimationFrame)
  pageScrollAnimationFrame = 0
}

/** Eased page scroll used when a comment is selected, so the rail glides into place. */
function animatePageScroll(scroll: HTMLElement, top: number): void {
  cancelPageScrollAnimation()
  const maxScroll = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
  const from = scroll.scrollTop
  const to = Math.max(0, Math.min(maxScroll, top))
  const distance = to - from
  if (Math.abs(distance) < 0.5) return
  const duration = Math.min(
    PAGE_SCROLL_MAX_MS,
    Math.max(PAGE_SCROLL_MIN_MS, 520 + Math.abs(distance) * 0.55),
  )
  const started = performance.now()
  const step = (now: number): void => {
    const progress = Math.min(1, (now - started) / duration)
    const eased = easePageScroll(progress)
    scroll.scrollTop = progress >= 1 ? to : from + distance * eased
    pageScrollAnimationFrame = progress >= 1 ? 0 : requestAnimationFrame(step)
  }
  pageScrollAnimationFrame = requestAnimationFrame(step)
}

function setPageScroll(scroll: HTMLElement, top: number): void {
  cancelPageScrollAnimation()
  const maxScroll = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
  const next = Math.max(0, Math.min(maxScroll, top))
  if (Math.abs(scroll.scrollTop - next) >= 0.01) scroll.scrollTop = next
}

function wheelDeltaPixels(event: WheelEvent): number {
  const scroll = scrollRef.value
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * (scroll?.clientHeight ?? 1)
  return event.deltaY
}

function applyCommentScrollPosition(value: number): void {
  const scroll = scrollRef.value
  const panel = commentRailRef.value
  const geometry = commentScrollGeometry()
  if (!scroll || !panel || !geometry) return
  const position = Math.max(0, Math.min(geometry.total, value))
  const { restoreDistance, maxScroll } = geometry
  let scrollTop = 0
  let restoreOffset = 0
  if (position < restoreDistance) {
    restoreOffset = restoreDistance - position
  } else {
    scrollTop = Math.min(maxScroll, position - restoreDistance)
  }
  setPageScroll(scroll, scrollTop)
  panel.setLayoutRestoreOffset(restoreOffset)
  schedulePageScrollbarUpdate()
}

function scrollByWheel(delta: number): void {
  const scroll = scrollRef.value
  if (!scroll) return
  const geometry = commentScrollGeometry()
  if (geometry) {
    applyCommentScrollPosition(geometry.position + delta)
    return
  }
  const maxScroll = Math.max(0, scroll.scrollHeight - scroll.clientHeight)
  if (delta > 0 && commentRailRef.value?.hasActiveLayout() && scroll.scrollTop >= maxScroll - 0.5) {
    return
  }
  scroll.scrollTop += delta
}

async function onCommentAlignActive(
  anchor: TextAnchor,
  viewportTop: number | null,
  isLast: boolean,
): Promise<void> {
  showPageScrollbar()
  await nextTick()
  requestAnimationFrame(() => {
    const scroll = scrollRef.value
    if (!scroll) return
    const anchorTop = commentAnchorTop(anchor)
    if (anchorTop == null) return
    const box = scroll.getBoundingClientRect()
    const cardTarget = activeCommentCardScrollTop(scroll, viewportTop)
    if (cardTarget != null) {
      animatePageScroll(scroll, cardTarget)
      schedulePageScrollbarUpdate()
      return
    }
    if (isLast) {
      animatePageScroll(scroll, scroll.scrollHeight - scroll.clientHeight)
      schedulePageScrollbarUpdate()
      return
    }
    const preferred = Math.min(
      box.top + scroll.clientHeight * 0.45,
      viewportTop == null
        ? box.top + scroll.clientHeight * 0.35
        : Math.max(box.top + 32, Math.min(box.bottom - 120, viewportTop)),
    )
    animatePageScroll(scroll, scroll.scrollTop + anchorTop - preferred)
    schedulePageScrollbarUpdate()
  })
}

/**
 * Final scrollTop that centers the active comment card under the sticky rail header.
 * Card and rail positions are converted to content coordinates first, then the sticky
 * header position is predicted per scroll candidate, so the whole move can be animated
 * in one pass instead of snapping to the anchor and then snapping again.
 */
function activeCommentCardScrollTop(
  scroll: HTMLElement,
  cardViewportTop?: number | null,
): number | null {
  const card = scroll.querySelector<HTMLElement>(
    '.page-comment-rail .comment-module-card.comment-active, ' +
    '.page-comment-rail .comment-draft-form.active',
  )
  if (!card) return null
  const box = scroll.getBoundingClientRect()
  const head = scroll.querySelector<HTMLElement>('.page-comment-rail .comment-module-head')
  const rail = scroll.querySelector<HTMLElement>('.page-comment-rail')
  const headHeight = head?.offsetHeight ?? 0
  const railTop = rail ? rail.getBoundingClientRect().top - box.top + scroll.scrollTop : 0
  const rect = card.getBoundingClientRect()
  const cardTop = cardViewportTop != null
    ? cardViewportTop - box.top + scroll.scrollTop
    : rect.top - box.top + scroll.scrollTop
  let target = scroll.scrollTop
  for (let pass = 0; pass < 3; pass++) {
    // The header sticks to the top of the page viewport once the rail scrolls past it.
    const headBottom = Math.max(
      box.top + headHeight,
      box.top + railTop + headHeight - target,
    )
    const top = Math.max(box.top + 16, headBottom) + 12
    const bottom = box.bottom - 16
    const available = Math.max(0, bottom - top)
    const targetViewportTop = rect.height <= available
      ? top + (available - rect.height) / 2
      : top
    target = cardTop + box.top - targetViewportTop
  }
  return target
}

function onCommentLayoutChanged(): void {
  schedulePageScrollbarUpdate()
}

function schedulePageScrollbarUpdate() {
  if (scrollbarFrame) return
  scrollbarFrame = requestAnimationFrame(() => {
    scrollbarFrame = 0
    updatePageScrollbar()
  })
}

function onPageScrollbarPointerMove(event: PointerEvent) {
  const scroll = scrollRef.value
  const track = pageScrollbar.value
  if (!scrollbarDrag || !scroll || !track) return
  showPageScrollbar()
  const travel = Math.max(1, track.clientHeight - pageScrollMetrics.value.height)
  if (scrollbarDrag.mode === 'comments') {
    const geometry = commentScrollGeometry()
    if (!geometry) {
      scrollbarDrag = { mode: 'page', startY: event.clientY, startScroll: scroll.scrollTop }
      return
    }
    applyCommentScrollPosition(
      scrollbarDrag.startPosition
        + ((event.clientY - scrollbarDrag.startY) / travel) * geometry.total,
    )
    return
  }
  const maxScroll = scroll.scrollHeight - scroll.clientHeight
  scroll.scrollTop = scrollbarDrag.startScroll + ((event.clientY - scrollbarDrag.startY) / travel) * maxScroll
}

function onPageScrollbarPointerUp() {
  scrollbarDrag = null
  window.removeEventListener('pointermove', onPageScrollbarPointerMove)
  window.removeEventListener('pointerup', onPageScrollbarPointerUp)
  schedulePageScrollbarUpdate()
}

function onPageScrollbarPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  cancelPageScrollAnimation()
  const scroll = scrollRef.value
  const track = pageScrollbar.value
  if (!scroll || !track || !pageScrollMetrics.value.visible) return
  showPageScrollbar()
  const isThumb = event.target instanceof Element && !!event.target.closest('.page-scrollbar-thumb')
  const travel = Math.max(1, track.clientHeight - pageScrollMetrics.value.height)
  const commentGeometry = commentScrollGeometry()
  if (commentGeometry) {
    let position = commentGeometry.position
    if (!isThumb) {
      const rect = track.getBoundingClientRect()
      const thumbTop = Math.max(
        0,
        Math.min(travel, event.clientY - rect.top - pageScrollMetrics.value.height / 2),
      )
      position = (thumbTop / travel) * commentGeometry.total
      applyCommentScrollPosition(position)
      const nextGeometry = commentScrollGeometry()
      if (nextGeometry) position = nextGeometry.position
    }
    scrollbarDrag = { mode: 'comments', startY: event.clientY, startPosition: position }
    window.addEventListener('pointermove', onPageScrollbarPointerMove)
    window.addEventListener('pointerup', onPageScrollbarPointerUp)
    event.preventDefault()
    return
  }
  const maxScroll = scroll.scrollHeight - scroll.clientHeight
  if (!isThumb) {
    const rect = track.getBoundingClientRect()
    const thumbTop = Math.max(0, Math.min(travel, event.clientY - rect.top - pageScrollMetrics.value.height / 2))
    scroll.scrollTop = (thumbTop / travel) * maxScroll
  }
  scrollbarDrag = { mode: 'page', startY: event.clientY, startScroll: scroll.scrollTop }
  window.addEventListener('pointermove', onPageScrollbarPointerMove)
  window.addEventListener('pointerup', onPageScrollbarPointerUp)
  event.preventDefault()
}

function onPageScrollbarWheel(event: WheelEvent) {
  cancelPageScrollAnimation()
  const scroll = scrollRef.value
  if (!scroll || event.ctrlKey) return
  showPageScrollbar()
  const delta = wheelDeltaPixels(event)
  scrollByWheel(delta)
  event.preventDefault()
}

function onPageWheel(event: WheelEvent) {
  cancelPageScrollAnimation()
  if (event.ctrlKey || !commentScrollGeometry()) return
  const delta = wheelDeltaPixels(event)
  if (!delta) return
  event.preventDefault()
  showPageScrollbar()
  scrollByWheel(delta)
}

/** In read-only mode the article scroller has no editable focus owner; keep PageUp/PageDown useful. */
function onPageScrollKeyDown(event: KeyboardEvent) {
  if (canEdit.value || event.defaultPrevented) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], .board-editor')) return
  const scroll = scrollRef.value
  if (!scroll) return
  const plan = planTablePageScroll(event, {
    scrollTop: scroll.scrollTop,
    clientHeight: scroll.clientHeight,
    maxScrollTop: Math.max(0, scroll.scrollHeight - scroll.clientHeight),
  })
  if (!plan) return
  scroll.scrollTop = plan.scrollTop
  event.preventDefault()
}

function onPageScroll() {
  showPageScrollbar()
  markCursorScrolling()
  closeMentionCard()
  updateSelectionTop()
  scheduleCursorMarks()
  scheduleTitleVisuals()
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0
    updateScrollState()
    updatePageScrollbar()
  })
}

function showPageScrollbar() {
  pageScrollbarActive.value = true
  clearTimeout(scrollbarHideTimer)
  scrollbarHideTimer = setTimeout(() => {
    if (!scrollbarDrag) pageScrollbarActive.value = false
  }, 900)
}

function currentHashSlug(): string {
  const raw = route.hash.startsWith('#') ? route.hash.slice(1) : route.hash
  if (!raw) return ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function headingIndexForSlug(slug: string): number {
  if (!slug) return -1
  for (const [index, candidate] of headingSlugsByIndex.value) {
    if (candidate === slug) return index
  }
  return -1
}

async function scrollToHeading(index: number) {
  activeHeading.value = index
  editorRef.value?.revealHeading(index)
  await nextTick()
  const scroll = scrollRef.value
  const container = scroll?.querySelector('.doc-body')
  if (!scroll || !container) return
  const els = container.querySelectorAll('h1, h2, h3')
  const target = els[index] as HTMLElement | undefined
  if (!target) return
  const scrollStyle = getComputedStyle(scroll)
  const targetStyle = getComputedStyle(target)
  const jumpOffset = (parseFloat(scrollStyle.scrollPaddingTop) || 0)
    + (parseFloat(targetStyle.scrollMarginTop) || 0)
  const top = scroll.scrollTop + target.getBoundingClientRect().top
    - scroll.getBoundingClientRect().top - jumpOffset
  const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth'
  scroll.scrollTo({ top: Math.max(0, top), behavior })
  flashHeading(target)
}

/** Jumping from the TOC writes a shareable `#heading-slug` and pushes a history entry. */
function jumpToHeading(index: number) {
  const slug = headingSlugsByIndex.value.get(index) ?? ''
  if (!slug || currentHashSlug() === slug) {
    void scrollToHeading(index)
    return
  }
  void router.push({ name: 'page', params: pageRouteParams(), query: route.query, hash: `#${slug}` })
}

/**
 * Clicking an in-document title link (`#<slug>`, PRD F-3) behaves like a TOC jump: the
 * current tab scrolls, expands folds and flashes the heading, and the article's hash is
 * updated (without a duplicate history entry when it already points at the slug).
 */
function jumpToLinkHeading(slug: string) {
  const index = headingIndexForSlug(slug)
  if (index < 0) {
    toast(LINK_TITLE_CLICK_MISSING_MESSAGE, 'error')
    return
  }
  jumpToHeading(index)
}

function revealHeadingFromRoute() {
  const index = headingIndexForSlug(currentHashSlug())
  if (index >= 0) void scrollToHeading(index)
}

watch(() => route.hash, () => {
  if (page.value) revealHeadingFromRoute()
})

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

/** Switches this tab between edit and read-only view; pending edits are flushed first. */
async function setMode(mode: 'edit' | 'read') {
  modeMenuOpen.value = false
  if (mode === 'read' && !readMode.value) await save()
  readMode.value = mode === 'read'
  localStorage.setItem(READ_MODE_KEY, mode)
}

async function toggleFavorite() {
  if (!page.value) return
  try {
    const res = page.value.favorite
      ? await api.del<{ favorite: boolean }>(`/pages/${encodeURIComponent(pageKey.value!)}/favorite`)
      : await api.put<{ favorite: boolean }>(`/pages/${encodeURIComponent(pageKey.value!)}/favorite`)
    page.value.favorite = res.favorite
    toast(res.favorite ? '已收藏' : '已取消收藏')
  } catch (e) {
    if (!handleForbidden(e)) toast(errorMessage(e), 'error')
  }
}

const articleLikeBusy = ref(false)
const articleLikeAnimation = ref<'like' | 'unlike' | null>(null)
const articleLikeBursts = ref<{
  id: number
  particles: Record<string, string>[]
  centerParticles: Record<string, string>[]
}[]>([])
const articleLikeBurstTimers = new Map<number, ReturnType<typeof setTimeout>>()
let articleLikeBurstSeq = 0
let articleLikeAnimationTimer: ReturnType<typeof setTimeout> | undefined
/** Suppresses the SSE echo of this tab's click without blocking likes from other tabs. */
let localLikeEchoUntil = 0

const ARTICLE_LIKE_BURST_COLORS = [
  '#f39a8d',
  '#f5bc63',
  '#7fd3b5',
  '#80c9f4',
  '#f3a0ad',
  '#f0d064',
  '#8dd5a3',
  '#91aaf2',
]

const ARTICLE_LIKE_FAN_HALF_ANGLE = 50
const ARTICLE_LIKE_FAN_ANGLE = ARTICLE_LIKE_FAN_HALF_ANGLE * 2
const ARTICLE_LIKE_FALL_RATE = 0.7
const ARTICLE_LIKE_FLIP_END_SCALE = 0.09 + (0.91 / ARTICLE_LIKE_FALL_RATE)

const ARTICLE_LIKE_PETAL_SIZE = '10px'

function articleLikeFanPosition(distance: number, angle: number): { x: number; y: number } {
  const radians = (angle * Math.PI) / 180
  return {
    x: Math.sin(radians) * distance,
    y: -Math.cos(radians) * distance,
  }
}

/** Generates a fresh firework path inside one 100-degree fan above the like button. */
function createArticleLikeParticles(): Record<string, string>[] {
  const colorOffset = Math.floor(Math.random() * ARTICLE_LIKE_BURST_COLORS.length)
  return Array.from({ length: 112 }, (_, index) => {
    const color = ARTICLE_LIKE_BURST_COLORS[(index + colorOffset) % ARTICLE_LIKE_BURST_COLORS.length]
    const angle = (Math.random() * 2 - 1) * ARTICLE_LIKE_FAN_HALF_ANGLE
    const distance = 140 + Math.random() * 330
    const { x, y } = articleLikeFanPosition(distance, angle)
    const fallRatio = 0.78 + Math.random() * 0.42
    const fallDrift = (Math.random() * 2 - 1) * 26
    const spin = (Math.random() * 2 - 1) * (180 + Math.random() * 540)
    const spinDirection = Math.random() < 0.5 ? -1 : 1
    const flipXStart = (Math.random() * 2 - 1) * 24
    const flipYStart = (Math.random() * 2 - 1) * 24
    const primaryFlip = (Math.random() < 0.5 ? -1 : 1) * (1080 + Math.random() * 1080)
    const secondaryFlip = (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540)
    const flipXMovesMost = Math.random() < 0.5
    const flipXTravel = flipXMovesMost ? primaryFlip : secondaryFlip
    const flipYTravel = flipXMovesMost ? secondaryFlip : primaryFlip
    const petalDuration = (3200 + Math.random() * 96) * 1.39
    return {
      '--petal-width': ARTICLE_LIKE_PETAL_SIZE,
      '--petal-height': ARTICLE_LIKE_PETAL_SIZE,
      '--petal-radius': '50%',
      '--petal-fill': color,
      '--petal-x': `${x.toFixed(1)}px`,
      '--petal-y': `${y.toFixed(1)}px`,
      '--petal-fall-x': `${(x * fallRatio + fallDrift).toFixed(1)}px`,
      '--petal-fall-y': `${(108 + Math.random() * 180).toFixed(1)}px`,
      '--petal-spin': `${spin.toFixed(1)}deg`,
      '--petal-fall-spin': `${(spin + (spinDirection * (540 + Math.random() * 1080)) / ARTICLE_LIKE_FALL_RATE).toFixed(1)}deg`,
      '--petal-flip-x-start': `${flipXStart.toFixed(1)}deg`,
      '--petal-flip-x-burst': `${(flipXStart + flipXTravel * 0.09).toFixed(1)}deg`,
      '--petal-flip-x-end': `${(flipXStart + flipXTravel * ARTICLE_LIKE_FLIP_END_SCALE).toFixed(1)}deg`,
      '--petal-flip-y-start': `${flipYStart.toFixed(1)}deg`,
      '--petal-flip-y-burst': `${(flipYStart + flipYTravel * 0.09).toFixed(1)}deg`,
      '--petal-flip-y-end': `${(flipYStart + flipYTravel * ARTICLE_LIKE_FLIP_END_SCALE).toFixed(1)}deg`,
      '--petal-delay': `${(Math.random() * 20).toFixed(0)}ms`,
      '--petal-duration': `${petalDuration.toFixed(0)}ms`,
    }
  })
}

/** Fills the same fan with the dense centre burst. */
function createArticleLikeCenterParticles(): Record<string, string>[] {
  const colorOffset = Math.floor(Math.random() * ARTICLE_LIKE_BURST_COLORS.length)
  return Array.from({ length: 30 }, (_, index) => {
    const color = ARTICLE_LIKE_BURST_COLORS[(index + colorOffset) % ARTICLE_LIKE_BURST_COLORS.length]
    const angle =
      -ARTICLE_LIKE_FAN_HALF_ANGLE + (index / 29) * ARTICLE_LIKE_FAN_ANGLE + (Math.random() * 2 - 1) * 2.2
    const distance = 42 + Math.random() * 88
    const tumbleDirection = Math.random() < 0.5 ? -1 : 1
    return {
      '--spark-width': ARTICLE_LIKE_PETAL_SIZE,
      '--spark-height': ARTICLE_LIKE_PETAL_SIZE,
      '--spark-radius': '50%',
      '--spark-fill': color,
      '--spark-angle': `${angle.toFixed(1)}deg`,
      '--spark-distance': `${(-distance).toFixed(1)}px`,
      '--spark-spin': `${(tumbleDirection * (180 + Math.random() * 180)).toFixed(1)}deg`,
      '--spark-delay': `${(Math.random() * 30).toFixed(0)}ms`,
      '--spark-duration': `${(400 + Math.random() * 80).toFixed(0)}ms`,
    }
  })
}

function articleLikeHaloStyle(index: number): Record<string, string> {
  const color = ARTICLE_LIKE_BURST_COLORS[index - 1]
  const angle = (index - 1) * 45
  return {
    '--halo-angle': `${angle.toFixed(1)}deg`,
    '--halo-start-angle': `${(angle - 90).toFixed(1)}deg`,
    '--halo-color': color,
    '--halo-delay': `${(index - 1) * 12}ms`,
  }
}

function playArticleLikeAnimation(liked: boolean): void {
  clearTimeout(articleLikeAnimationTimer)
  if (!liked) {
    articleLikeAnimation.value = 'unlike'
    articleLikeAnimationTimer = setTimeout(() => {
      articleLikeAnimation.value = articleLikeBursts.value.length ? 'like' : null
    }, 320)
    return
  }
  const id = ++articleLikeBurstSeq
  articleLikeBursts.value.push({
    id,
    particles: createArticleLikeParticles(),
    centerParticles: createArticleLikeCenterParticles(),
  })
  articleLikeAnimation.value = 'like'
  const timer = setTimeout(() => {
    const index = articleLikeBursts.value.findIndex((burst) => burst.id === id)
    if (index >= 0) articleLikeBursts.value.splice(index, 1)
    articleLikeBurstTimers.delete(id)
    if (!articleLikeBursts.value.length && articleLikeAnimation.value === 'like') {
      articleLikeAnimation.value = null
    }
  }, 4900)
  articleLikeBurstTimers.set(id, timer)
}

async function togglePageLike() {
  if (!page.value || articleLikeBusy.value) return
  if (!canComment.value) {
    toast('当前权限设置不允许评论、回复或点赞', 'error')
    return
  }
  const nextLiked = !page.value.likedByMe
  if (nextLiked) localLikeEchoUntil = Date.now() + 1500
  playArticleLikeAnimation(nextLiked)
  articleLikeBusy.value = true
  try {
    const res = page.value.likedByMe
      ? await api.del<{ likeCount: number; likedByMe: boolean; likers: PageDetail['likers'] }>(
          `/pages/${encodeURIComponent(pageKey.value!)}/like`)
      : await api.put<{ likeCount: number; likedByMe: boolean; likers: PageDetail['likers'] }>(
          `/pages/${encodeURIComponent(pageKey.value!)}/like`)
    page.value.likeCount = res.likeCount
    page.value.likedByMe = res.likedByMe
    page.value.likers = res.likers
  } catch (e) {
    if (handleForbidden(e)) return
    toast(errorMessage(e), 'error')
  } finally {
    articleLikeBusy.value = false
  }
}

async function onRestored() {
  panel.value = null
  activeComment.value = null
  activeDraftAnchor.value = null
  composingAnchor.value = null
  selectionAnchor.value = null
  selectionTop.value = null
  await load()
  // Restoring bumps the server-side collaboration version, so the editor must remount.
  editorKey.value++
  await nextTick()
  void syncCollab()
  if (page.value) await spaces.loadTree(page.value.spaceId)
  toast('已恢复到该版本')
}

async function copyLink() {
  // Copy the canonical article URL (readable slug, no transient query markers).
  const url = canonicalPageUrl.value
  if (!url) return
  const ok = await copyText(url)
  if (ok) toast('链接已复制')
  else toast(`复制失败，请手动复制当前地址：${url}`, 'error')
}

async function openAccessDialog(dialog: ActiveDialog, trigger: 'header' | 'more' | null = null) {
  if (trigger === 'header') dialogReturnSelector.value = '.share-header-btn'
  else if (trigger === 'more' || !activeDialog.value) dialogReturnSelector.value = '.more-trigger-btn'
  moreMenuOpen.value = false
  if (!page.value) return
  if (!(await ensureAccess())) return
  if (dialog === 'collaborators' && !canManageCollaborators.value) {
    toast('当前权限设置不允许管理协作者', 'error')
    return
  }
  if (dialog === 'settings' && !canOpenPermissionSettings.value) {
    toast('仅可管理角色可修改权限设置', 'error')
    return
  }
  if (dialog === 'transfer' && !canTransferOwner.value) {
    toast('仅页面所有者或系统管理员可转移所有权', 'error')
    return
  }
  activeDialog.value = dialog
}

function openPermissionRequestsFromRoute() {
  if (route.query.permissionRequests !== '1') return
  if (!page.value || !access.value || !canManageCollaborators.value) return
  dialogReturnSelector.value = '.more-trigger-btn'
  activeDialog.value = 'permissionRequests'
}

function openPermissionRequestsDialog() {
  if (!page.value || !canManageCollaborators.value) return
  dialogReturnSelector.value = '.share-header-btn'
  activeDialog.value = 'permissionRequests'
}

async function closeActiveDialog() {
  activeDialog.value = null
  if (route.query.permissionRequests === '1') {
    const { permissionRequests: _ignored, ...query } = route.query
    await router.replace({ name: 'page', params: pageRouteParams(), query, hash: route.hash })
  }
}

function onDialogPermissionsChanged() {
  void refreshAccess()
}

watch(() => route.query.permissionRequests, (value) => {
  if (value === '1') openPermissionRequestsFromRoute()
})

watch(() => route.query.permissionRecheck, async (value, previous) => {
  if (!value || value === previous) return
  activeDialog.value = null
  await load()
})

async function copyContentFromMenu() {
  moreMenuOpen.value = false
  if (!page.value) return
  if (!canCopyContent.value) {
    toast('当前权限设置不允许复制内容', 'error')
    return
  }
  try {
    const result = await api.post<{ format: string; text: string }>(
      `/pages/${encodeURIComponent(pageKey.value!)}/copy`)
    const ok = await copyText(result.text ?? '')
    toast(ok ? '正文已复制' : '复制失败，请手动选择正文复制', ok ? 'info' : 'error')
  } catch (e) {
    if (handleForbidden(e)) return
    toast(errorMessage(e), 'error')
  }
}

function escapePrintTitle(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch] ?? ch))
}

function printAuthorizedDocument(docTitle: string, html: string): boolean {
  const frame = document.createElement('iframe')
  frame.setAttribute('data-print-frame', '')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  if (!doc) {
    frame.remove()
    return false
  }
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    window.setTimeout(() => frame.remove(), 600)
    window.removeEventListener('afterprint', cleanup)
  }
  window.addEventListener('afterprint', cleanup)
  frame.onload = () => {
    try {
      frame.contentWindow?.focus()
      frame.contentWindow?.print()
    } catch {
      // The server-authorized content is still available; the print dialog was refused.
    } finally {
      cleanup()
    }
  }
  doc.open()
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapePrintTitle(docTitle)}</title>` +
    '<style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;' +
    'line-height:1.65;padding:32px;color:#1f2329}img{max-width:100%}table{border-collapse:collapse}' +
    'td,th{border:1px solid #ddd;padding:6px}</style></head><body>' + html + '</body></html>')
  doc.close()
  window.setTimeout(cleanup, 30000)
  return true
}

async function printFromMenu() {
  moreMenuOpen.value = false
  if (!page.value) return
  if (!canExportContent.value) {
    toast('当前权限设置不允许打印', 'error')
    return
  }
  try {
    const result = await api.post<{ format: string; title?: string; content?: string }>(
      `/pages/${encodeURIComponent(pageKey.value!)}/print`)
    const ok = printAuthorizedDocument(result.title || title.value.trim() || '无标题', result.content ?? '')
    toast(ok ? '已打开打印预览' : '打印失败，请稍后重试', ok ? 'info' : 'error')
  } catch (e) {
    if (handleForbidden(e)) return
    toast(errorMessage(e), 'error')
  }
}

function beforeUnload(e: BeforeUnloadEvent) {
  if (canEditContent.value && (status.value === 'dirty' || status.value === 'saving' || status.value === 'error')) {
    save()
    e.preventDefault()
  }
}

/** Leaves the reader list as soon as the tab closes instead of waiting for the TTL. */
function onPageHide() {
  clearInlineEdit()
  if (noAccess.value) return
  if (!hasActiveSession(auth)) return
  if (collabMode.value) void editorRef.value?.flushCollab()
  else if (status.value === 'dirty' || status.value === 'error') void save()
  const key = pageKey.value
  if (!key) return
  fetch(apiPath(`/pages/${encodeURIComponent(key)}/presence`), {
    method: 'DELETE',
    credentials: 'include',
    keepalive: true,
  }).catch(() => {})
}

/** Coming back from the back-forward cache: timers were frozen, announce presence again. */
function onPageShow() {
  if (noAccess.value) return
  refreshActiveCursor()
  void heartbeat()
  void syncFromServer(true)
}

const onFontsLoadingDone = () => {
  scheduleCursorMarks()
  scheduleTitleVisuals()
  scheduleCommentMarginMarkers()
}
let visualViewportRef: VisualViewport | null = null

onMounted(() => {
  presenceStopped = false
  load()
  window.addEventListener('beforeunload', beforeUnload)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('pageshow', onPageShow)
  window.addEventListener('resize', scheduleCursorMarks)
  window.addEventListener('resize', scheduleTitleVisuals)
  window.addEventListener('resize', schedulePageScrollbarUpdate)
  window.addEventListener('resize', scheduleCommentMarginMarkers)
  document.fonts?.addEventListener('loadingdone', onFontsLoadingDone)
  visualViewportRef = window.visualViewport
  visualViewportRef?.addEventListener('resize', scheduleCursorMarks)
  document.addEventListener('visibilitychange', onVisibilityChange)
  document.addEventListener('pointerdown', onDocumentPointerDown)
  document.addEventListener('selectionchange', onDocumentSelectionChange)
  void heartbeat()
  presenceTimer = setInterval(() => void heartbeat(), 10_000)
  syncTimer = setInterval(() => void syncFromServer(), LIVE_SYNC_MS)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  window.removeEventListener('pagehide', onPageHide)
  window.removeEventListener('pageshow', onPageShow)
  window.removeEventListener('resize', scheduleCursorMarks)
  window.removeEventListener('resize', scheduleTitleVisuals)
  window.removeEventListener('resize', schedulePageScrollbarUpdate)
  window.removeEventListener('resize', scheduleCommentMarginMarkers)
  document.fonts?.removeEventListener('loadingdone', onFontsLoadingDone)
  visualViewportRef?.removeEventListener('resize', scheduleCursorMarks)
  visualViewportRef = null
  document.removeEventListener('visibilitychange', onVisibilityChange)
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  document.removeEventListener('selectionchange', onDocumentSelectionChange)
  stopPresence()
  disconnectLive?.()
  disconnectLive = undefined
  clearInterval(syncTimer)
  clearTimeout(timer)
  clearTimeout(metaTimer)
  metaTimer = undefined
  clearTimeout(exportStateTimer)
  clearTimeout(draftTimer)
  clearTimeout(liveEditorTimer)
  clearTimeout(engagementSyncTimer)
  clearTimeout(commentPresenceTimer)
  clearTimeout(flashTimer)
  clearTimeout(cursorTimer)
  clearTimeout(articleLikeAnimationTimer)
  articleLikeBurstTimers.forEach((burstTimer) => clearTimeout(burstTimer))
  articleLikeBurstTimers.clear()
  scrollbarObserver?.disconnect()
  disconnectCursorObservers()
  commentMarginObserver?.disconnect()
  commentMarginObserver = undefined
  commentMarginBody = null
  if (commentMarginFrame) cancelAnimationFrame(commentMarginFrame)
  clearTimeout(scrollbarHideTimer)
  onPageScrollbarPointerUp()
  stopPermissionContextLive()
  if (scrollFrame) cancelAnimationFrame(scrollFrame)
  if (scrollbarFrame) cancelAnimationFrame(scrollbarFrame)
  cancelPageScrollAnimation()
  if (cursorFrame) cancelAnimationFrame(cursorFrame)
  if (titleVisualFrame) cancelAnimationFrame(titleVisualFrame)
  titleMirrorEl?.remove()
  titleMirrorEl = null
  titleMirrorText = null
  document.title = '知序 · 团队知识库'
})
onBeforeRouteLeave(async () => {
  // Logging out (or an expired session) has no cookie left: trying to save would answer
  // 401 and the global handler would start another navigation while this one is pending.
  if (!shouldSaveBeforeLeave(auth)) return true
  await save()
  return true
})
</script>

<template>
  <main v-if="noAccess && unavailableMode === 'request'" class="permission-page">
    <section class="permission-card">
      <template v-if="permissionContext">
        <header class="permission-identity">
          <span class="permission-icon" aria-hidden="true">{{ permissionContext.page.icon || '📄' }}</span>
          <div>
            <h1>{{ permissionContext.page.title || '无标题' }}</h1>
            <p class="muted">
              {{ permissionContext.page.space.name }} · 所有者 {{ permissionContext.page.owner.name }} · 当前权限：无阅读权限
            </p>
          </div>
        </header>

        <div class="permission-notice" role="status">
          <AppIcon name="lock" :size="22" />
          <div>
            <strong>你没有阅读此页面的权限</strong>
            <p>可以看完页面信息后向所有者申请权限。审批通过前不会展示正文。</p>
          </div>
        </div>

        <section v-if="permissionContext.request.latest" class="request-status"
                 :class="`status-${permissionContext.request.latest.status}`" aria-label="最新申请状态">
          <div class="status-heading">
            <strong>最新申请</strong>
            <span class="status-badge">
              {{ permissionContext.request.latest.status === 'pending' ? '待审批'
                : permissionContext.request.latest.status === 'approved' ? '已通过' : '已拒绝' }}
            </span>
          </div>
          <dl>
            <div><dt>申请角色</dt><dd>{{ permissionRoleLabel(permissionContext.request.latest.requestedRole) }}</dd></div>
            <div v-if="permissionContext.request.latest.note">
              <dt>我的备注</dt><dd>{{ permissionContext.request.latest.note }}</dd>
            </div>
            <div>
              <dt>提交时间</dt><dd>{{ fullTime(permissionContext.request.latest.submittedAt) }}</dd>
            </div>
            <div v-if="permissionContext.request.latest.grantedRole">
              <dt>批准角色</dt><dd>{{ permissionRoleLabel(permissionContext.request.latest.grantedRole) }}</dd>
            </div>
            <div v-if="permissionContext.request.latest.reviewedAt">
              <dt>处理时间</dt><dd>{{ fullTime(permissionContext.request.latest.reviewedAt) }}</dd>
            </div>
            <div v-if="permissionContext.request.latest.reviewNote">
              <dt>审批备注</dt><dd>{{ permissionContext.request.latest.reviewNote }}</dd>
            </div>
          </dl>
          <button v-if="permissionContext.request.canSubmit && !requestFormOpen"
                  type="button" class="btn primary small" @click="openResubmissionForm">
            重新申请
          </button>
        </section>

        <p v-else-if="blockReasonText(permissionContext.request.blockReason)" class="permission-block-reason">
          {{ blockReasonText(permissionContext.request.blockReason) }}
        </p>

        <form v-if="permissionContext.request.canSubmit && requestFormOpen" class="permission-form"
              @submit.prevent="submitPermissionRequest">
          <fieldset :disabled="requestSubmitting">
            <legend>申请权限</legend>
            <div class="role-options">
              <label v-for="option in permissionRequestRoles" :key="option.value" class="role-option">
                <input v-model="requestRole" type="radio" name="permission-role" :value="option.value" />
                <span>
                  <strong>{{ option.label }}</strong>
                  <small>{{ option.value === 'read' ? '可以阅读页面正文'
                    : option.value === 'edit' ? '可以阅读和编辑页面' : '可以编辑并管理页面权限' }}</small>
                </span>
              </label>
            </div>
            <label class="request-note">
              <span>备注（可选，{{ requestNoteLength }}/200）</span>
              <textarea v-model="requestNote" rows="4" :disabled="requestSubmitting"
                        placeholder="说明需要访问或编辑的原因，仅纯文本保存" />
            </label>
            <p v-if="requestNoteLength > 200" class="form-error">备注不能超过 200 个字符</p>
            <p v-if="requestSubmitError" class="form-error" role="alert">{{ requestSubmitError }}</p>
            <div class="permission-form-actions">
              <button v-if="permissionContext.request.latest" type="button" class="btn small"
                      :disabled="requestSubmitting" @click="requestFormOpen = false">
                取消
              </button>
              <button class="btn primary" type="submit"
                      :disabled="requestSubmitting || !requestRole || requestNoteLength > 200">
                {{ requestSubmitting ? '提交中…' : `申请${requestRoleLabel}` }}
              </button>
            </div>
          </fieldset>
        </form>

        <p v-else-if="permissionContext.request.latest && !permissionContext.request.canSubmit
          && permissionContext.request.blockReason !== 'PENDING'"
              class="permission-block-reason">
          {{ blockReasonText(permissionContext.request.blockReason) }}
        </p>
        <p v-if="permissionContextError" class="form-error" role="alert">{{ permissionContextError }}</p>

        <footer class="permission-footer">
          <button type="button" class="btn small ghost" :disabled="permissionContextLoading || requestSubmitting"
                  @click="refreshPermissionRequestState">
            {{ permissionContextLoading ? '刷新中…' : '刷新状态' }}
          </button>
          <RouterLink class="btn small ghost" :to="{ name: 'space', params: { spaceId: permissionContext.page.space.publicId } }">
            返回空间
          </RouterLink>
          <RouterLink class="btn small ghost" :to="{ name: 'home' }">返回首页</RouterLink>
        </footer>
      </template>
      <div v-else-if="permissionContextError" class="permission-state permission-state-error">
        <p>无法加载权限申请信息。</p>
        <p class="muted">{{ permissionContextError }}</p>
        <button type="button" class="btn primary" @click="loadPermissionRequestContext()">重试</button>
      </div>
      <div v-else class="permission-state muted">正在加载权限申请信息…</div>
    </section>
  </main>
  <div v-else-if="noAccess" class="page-no-access" role="alert">
    <AppIcon name="lock" :size="38" />
    <h2>内容不可用</h2>
    <p class="muted">{{ noAccessMessage }}</p>
    <div class="page-no-access-actions">
      <RouterLink class="btn" :to="{ name: 'home' }">返回首页</RouterLink>
    </div>
  </div>
  <div v-else-if="loadError" class="page-scroll">
    <div class="page-no-access">
      <p class="empty">{{ loadError }}</p>
      <RouterLink class="btn" :to="{ name: 'home' }">返回首页</RouterLink>
    </div>
  </div>
  <div v-else-if="page" class="page-layout">
    <div class="page-main">
      <header class="page-header">
        <nav class="breadcrumb" aria-label="面包屑">
          <RouterLink class="crumb" :to="{ name: 'space', params: { spaceId: page.spacePublicId } }">
            <span class="crumb-space" aria-hidden="true">{{ page.spaceIcon }}</span>
            <span class="ellipsis">{{ page.spaceName }}</span>
          </RouterLink>
          <template v-for="a in page.ancestors" :key="a.id">
            <span class="crumb-sep" aria-hidden="true">/</span>
            <RouterLink class="crumb ellipsis" :to="pageLocation(a.publicId, a.title)">{{ a.title || '无标题' }}</RouterLink>
          </template>
          <span class="crumb-sep" aria-hidden="true">/</span>
          <span class="crumb-current ellipsis" :title="title || '无标题'">{{ title || '无标题' }}</span>
        </nav>
        <div class="header-actions">
          <div v-if="canViewAudience && readers.length > 1" ref="readerMenu" class="reader-menu">
            <button type="button" class="reader-stack" :title="`${readerNames} 正在阅读这篇文章`"
                    :aria-expanded="readersOpen" @click="readersOpen = !readersOpen">
              <span v-for="reader in visibleReaders" :key="reader.id" class="avatar small reader-avatar"
                    :class="{ commenting: reader.commentBlock != null, generic: audienceAvatarIsGeneric(reader) }"
                    :title="`${reader.name}${reader.department ? ` · ${reader.department}` : ''}${reader.commentBlock != null ? ' · 正在评论' : ''}`">{{ audienceAvatarText(reader) }}</span>
              <span v-if="hiddenReaderCount" class="avatar small reader-avatar reader-more"
                    :title="`还有 ${hiddenReaderCount} 人正在阅读，点击查看全部`">+{{ hiddenReaderCount }}</span>
            </button>
            <div v-if="readersOpen" class="reader-popover">
              <p class="reader-popover-head">{{ readers.length }} 人正在阅读</p>
              <div v-for="reader in readers" :key="reader.id" class="reader-popover-item">
                <span class="avatar small" :class="{ generic: audienceAvatarIsGeneric(reader) }">{{ audienceAvatarText(reader) }}</span>
                <span class="reader-popover-info">
                  <strong>{{ reader.name }}<em v-if="reader.id === auth.user?.id">（你）</em></strong>
                  <small v-if="reader.department">{{ reader.department }}</small>
                  <small v-if="reader.commentBlock != null" class="reader-commenting">正在评论…</small>
                </span>
              </div>
            </div>
          </div>
          <span v-if="liveEditor" class="live-editor"><span class="live-dot" aria-hidden="true" />{{ liveEditor }} 正在输入…</span>
          <span v-if="commentPresenceLabel" class="live-editor comment-live">
            <span class="live-dot comment-dot" aria-hidden="true" />{{ commentPresenceLabel }}
          </span>
          <span class="save-status" :class="status" :title="`最后保存：${fullTime(page.updatedAt)}`">
            <span class="save-dot" aria-hidden="true" />{{ statusText }}
          </span>
          <span v-if="effectiveRole === 'read'" class="badge role-badge">{{ SPACE_ROLE_LABEL.reader }}</span>

          <span class="header-divider" aria-hidden="true"></span>

          <div v-if="canEdit && openBoardId == null" class="header-history" role="group" aria-label="撤销重做">
            <button type="button" class="icon-btn header-icon" aria-label="撤销" title="撤销（Ctrl/⌘+Z）"
                    :disabled="!historyCanUndo" @click="undoArticle">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4.5 8.5h7a3.5 3.5 0 0 1 0 7H7" />
                <path d="M8 5 4.5 8.5 8 12" />
              </svg>
            </button>
            <button type="button" class="icon-btn header-icon" aria-label="重做" title="重做（Ctrl/⌘+Shift+Z / Ctrl+Y）"
                    :disabled="!historyCanRedo" @click="redoArticle">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M15.5 8.5h-7a3.5 3.5 0 0 0 0 7H13" />
                <path d="M12 5l3.5 3.5L12 12" />
              </svg>
            </button>
          </div>

          <button class="icon-btn header-icon" :class="{ on: panel === 'comments' }" title="评论" @click="toggleComments">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect x="3.5" y="4" width="13" height="9" rx="2" />
              <path d="M8 13v3l3.6-3" />
            </svg>
            <span v-if="commentCount" class="icon-count">{{ commentCount }}</span>
          </button>
          <button class="icon-btn header-icon" :class="{ on: panel === 'history' }" title="历史版本" @click="toggleHistory">
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4.6 10a5.4 5.4 0 1 1 1.6 3.8" />
              <path d="M4 6.4v3.8h3.8" />
              <path d="M10 7.2v3.1l2 1.2" />
            </svg>
          </button>
          <button type="button" class="icon-btn header-icon share-header-btn" title="分享" aria-label="分享"
                  @click="openAccessDialog('share', 'header')">
            <AppIcon name="users" :size="17" />
            <span class="share-header-label">分享</span>
          </button>
          <div ref="moreMenu" class="menu-anchor">
            <button type="button" class="icon-btn header-icon more-trigger-btn" :class="{ on: moreMenuOpen }" title="更多"
                    aria-haspopup="menu" :aria-expanded="moreMenuOpen" @click="toggleMoreMenu">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="4.5" cy="10" r="1.3" class="dot" />
                <circle cx="10" cy="10" r="1.3" class="dot" />
                <circle cx="15.5" cy="10" r="1.3" class="dot" />
              </svg>
            </button>
            <div v-if="moreMenuOpen" class="menu-popover more-menu" role="menu">
              <p class="menu-label">文档权限</p>
              <button type="button" role="menuitem" :disabled="!canManageCollaborators"
                      :title="canManageCollaborators ? '管理协作者' : '当前权限设置不允许管理协作者'"
                      @click="openAccessDialog('collaborators')">
                <AppIcon name="users" :size="16" /> <span>管理协作者</span>
              </button>
              <button type="button" role="menuitem" :disabled="!canOpenPermissionSettings"
                      :title="canOpenPermissionSettings ? '权限设置' : '仅可管理角色可修改权限设置'"
                      @click="openAccessDialog('settings')">
                <AppIcon name="settings" :size="16" /> <span>权限设置</span>
              </button>
              <button type="button" role="menuitem" :disabled="!canTransferOwner"
                      :title="canTransferOwner ? '转移所有权' : '仅页面所有者或系统管理员可转移所有权'"
                      @click="openAccessDialog('transfer')">
                <AppIcon name="key" :size="16" /> <span>转移所有权</span>
              </button>
              <button type="button" role="menuitem" @click="openAccessDialog('info')">
                <AppIcon name="file" :size="16" /> <span>文档信息</span>
              </button>
              <p class="menu-label">分享与协作</p>
              <button type="button" role="menuitem" @click="openAccessDialog('share')">
                <AppIcon name="link" :size="16" /> <span>分享文档…</span>
              </button>
              <button type="button" role="menuitem" @click="favoriteFromMenu">
                <svg class="menu-icon" :class="{ filled: page.favorite }" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="m10 3 2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 13.8 5.8 16l.8-4.7L3.2 8l4.7-.7z" />
                </svg>
                <span>{{ page.favorite ? '取消收藏' : '收藏' }}</span>
              </button>
              <button type="button" role="menuitem" @click="addShortcutFromMenu">
                <svg class="menu-icon" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M10 2.2c-3 0-5.4 2.4-5.4 5.4 0 4 5.4 9.2 5.4 9.2s5.4-5.2 5.4-9.2c0-3-2.4-5.4-5.4-5.4Z" />
                  <path d="M10 6.2a1.9 1.9 0 1 1 0 3.8 1.9 1.9 0 0 1 0-3.8Z" />
                </svg>
                <span>添加到快捷方式</span>
              </button>
              <button type="button" role="menuitem" @click="copyLinkFromMenu">
                <svg class="menu-icon" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M8.2 11.8a4 4 0 0 0 5.7 0l2.1-2.1a4 4 0 0 0-5.7-5.7L9 5.3" />
                  <path d="M11.8 8.2a4 4 0 0 0-5.7 0l-2.1 2.1a4 4 0 0 0 5.7 5.7l1.3-1.3" />
                </svg>
                <span>复制链接</span>
              </button>
              <p class="menu-label">内容</p>
              <button type="button" role="menuitem" :disabled="!canCopyContent"
                      :title="canCopyContent ? '复制正文（纯文本）' : '当前权限设置不允许复制内容'"
                      @click="copyContentFromMenu">
                <AppIcon name="file" :size="16" /> <span>复制正文</span>
              </button>
              <button type="button" role="menuitem" :disabled="!canExportContent"
                      :title="canExportContent ? '打印文档' : '当前权限设置不允许打印'"
                      @click="printFromMenu">
                <AppIcon name="file" :size="16" /> <span>打印</span>
              </button>
              <template v-if="canExportContent">
                <p class="menu-label">导出为</p>
                <button type="button" role="menuitem" :disabled="exporting" @click="exportPage('md')">Markdown（.md）</button>
                <button type="button" role="menuitem" :disabled="exporting" @click="exportPage('pdf')">PDF（.pdf）</button>
                <button type="button" role="menuitem" :disabled="exporting" @click="exportPage('docx')">Word（.docx）</button>
                <button v-if="hasChildren" type="button" role="menuitem" :disabled="exporting" @click="exportPage('zip')">本页及子页面（.zip）</button>
              </template>
              <template v-if="canEditContent">
                <p class="menu-label">导入</p>
                <button type="button" role="menuitem" @click="moreMenuOpen = false; importOpen = true">Markdown 为子页面…</button>
              </template>
            </div>
          </div>
          <div v-if="canModify" ref="modeMenu" class="menu-anchor mode-anchor">
            <button type="button" class="mode-button" :aria-expanded="modeMenuOpen" @click="modeMenuOpen = !modeMenuOpen">
              <svg v-if="!readMode" class="mode-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m4 14 .8-3.2L13.2 2.4a1.6 1.6 0 0 1 2.3 0l2.1 2.1a1.6 1.6 0 0 1 0 2.3L9.2 15.2 6 16z" />
                <path d="m11.7 4 4.3 4.3" />
              </svg>
              <svg v-else class="mode-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M4 4.5h4.5A2 2 0 0 1 10.5 6.5v8.8a2 2 0 0 0-2-2H4z" />
                <path d="M16 4.5h-3.5a2 2 0 0 0-2 2v8.8a2 2 0 0 1 2-2H16z" />
              </svg>
              <span>{{ readMode ? '阅读' : '编辑' }}</span>
              <svg class="mode-caret" viewBox="0 0 20 20" aria-hidden="true"><path d="m7 8 3 3 3-3" /></svg>
            </button>
            <div v-if="modeMenuOpen" class="menu-popover mode-popover">
              <button type="button" :class="{ on: !readMode }" @click="setMode('edit')">编辑</button>
              <button type="button" :class="{ on: readMode }" @click="setMode('read')">阅读</button>
            </div>
          </div>
          <button v-if="canEditContent" class="btn primary small new-page" @click="createPage(router, page.spaceId, page.id)">
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.5v11M4.5 10h11" /></svg>
            子页面
          </button>
        </div>
      </header>

      <div v-if="status === 'conflict'" class="conflict-bar">
        其他人在你编辑期间修改了这个页面，你最近的修改没有保存。
        <button class="btn small" @click="load">加载最新内容</button>
      </div>

      <div class="page-body">
        <TocPanel :headings="headings" :active-index="activeHeading" @jump="jumpToHeading" />
        <div ref="scrollRef" class="page-scroll" tabindex="-1"
             @scroll="onPageScroll" @wheel="onPageWheel" @keydown="onPageScrollKeyDown"
             @pointerdown="cancelPageScrollAnimation">
        <div v-if="flashRect" :key="flashTick" class="toc-flash-overlay"
             :style="{ top: flashRect.top + 'px', left: flashRect.left + 'px', width: flashRect.width + 'px', height: flashRect.height + 'px' }" />
        <button v-if="titleCommentBubble" class="title-comment-bubble" type="button"
                :style="{ top: titleCommentBubble.top + 'px', left: titleCommentBubble.left + 'px' }"
                @mousedown.prevent @click="startTitleComment(true)"><AppIcon name="comment" :size="15" />评论</button>
        <button v-for="marker in commentMarginMarkers" :key="`comment-margin-${marker.ids[0]}`"
                type="button" class="comment-margin-marker"
                :data-comment-ids="marker.ids.join(',')"
                :style="{ top: `${marker.top}px`, left: `${marker.left}px` }"
                :title="`查看本行评论（${marker.count}）`"
                :aria-label="`查看本行评论，共 ${marker.count} 条`"
                @pointerenter="previewMarginComment(marker.ids)"
                @pointerleave="previewMarginComment([])"
                @focus="previewMarginComment(marker.ids)"
                @blur="previewMarginComment([])"
                @click="openMarginComment(marker.ids)">
          <span class="comment-margin-chip">{{ marker.count }}</span>
        </button>
        <template v-for="mark in commentMarks" :key="`comment-${mark.id}`">
          <div v-for="(area, index) in mark.selections" :key="`comment-area-${index}`" class="remote-comment-selection"
               aria-hidden="true"
               :style="{ top: area.top + 'px', left: area.left + 'px', width: area.width + 'px', height: area.height + 'px', backgroundColor: mark.color + '1f', borderBottomColor: mark.color }" />
          <div class="remote-overlay-clip" aria-hidden="true"
               :style="{ top: mark.clip.top + 'px', left: mark.clip.left + 'px', width: mark.clip.width + 'px', height: mark.clip.height + 'px' }">
            <div class="remote-comment-flag"
                 :style="{ top: mark.labelTop - mark.clip.top + 'px', left: mark.labelLeft - mark.clip.left + 'px', background: mark.color }">
              <span class="remote-comment-pulse" />{{ mark.name }} 正在评论…
            </div>
          </div>
        </template>
        <template v-for="mark in cursorMarks" :key="mark.id">
          <div v-for="(area, index) in mark.selections" :key="`selection-${index}`" class="remote-selection" aria-hidden="true"
               :style="{ top: area.top + 'px', left: area.left + 'px', width: area.width + 'px', height: area.height + 'px', background: mark.color }" />
          <div v-if="mark.visible" class="remote-cursor" aria-hidden="true"
               :style="{ top: mark.top + 'px', left: mark.left + 'px', width: mark.width + 'px', height: mark.height + 'px', background: mark.color, clipPath: mark.clipPath }">
            <span v-if="!mark.nameHidden" class="remote-cursor-name" :style="{ background: mark.color, ...(mark.nameBelow ? { top: '100%', bottom: 'auto', borderRadius: '0 4px 4px 4px' } : {}) }">{{ mark.name }}</span>
          </div>
        </template>
        <div v-if="mentionCard" class="mention-card" role="dialog" aria-label="成员信息"
             :style="{ top: mentionCard.top + 'px', left: mentionCard.left + 'px' }">
          <div class="mention-card-head">
            <span class="mention-card-avatar" aria-hidden="true">{{ avatarText(mentionProfile?.name || mentionCard.name) }}</span>
            <div class="mention-card-title">
              <strong class="ellipsis">{{ mentionProfile?.name || mentionCard.name }}</strong>
              <span class="muted ellipsis">{{ mentionProfile?.department || '未设置部门' }}</span>
            </div>
          </div>
          <div v-if="mentionProfile" class="mention-card-fields">
            <div class="mention-card-field"><span>账号</span><b class="ellipsis">{{ mentionProfile.username }}</b></div>
            <div class="mention-card-field"><span>部门</span><b class="ellipsis">{{ mentionProfile.department || '未设置' }}</b></div>
          </div>
          <p v-else class="mention-card-loading muted">{{ mentionLoading ? '加载中…' : '' }}</p>
        </div>
        <div class="page-canvas">
        <div class="page-document">
        <article class="doc">
          <div ref="docIconRow" class="doc-icon-row">
            <button class="doc-icon" :class="{ empty: !icon }" :disabled="!canEdit" @click="iconPicker = !iconPicker">
              {{ icon || (canEdit ? '＋ 添加图标' : '') }}
            </button>
            <div v-if="iconPicker" class="icon-popover">
              <button v-for="i in PAGE_ICONS" :key="i" class="icon-choice" @click="chooseIcon(i)">{{ i }}</button>
              <button class="btn small ghost" @click="chooseIcon('')">移除</button>
            </div>
          </div>
          <div ref="titleWrap" class="doc-title-wrap">
            <div class="title-comment-highlights" aria-hidden="true">
              <span v-for="(rect, index) in titleCommentRects" :key="`${rect.id}-${index}`" class="title-comment-highlight"
                    :class="{ 'title-comment-highlight-active': rect.active }"
                    :style="{ top: rect.top + 'px', left: rect.left + 'px', width: rect.width + 'px', height: rect.height + 'px' }" />
            </div>
            <textarea ref="titleRef" class="doc-title-input" :value="title" :readonly="!canEdit" rows="1" maxlength="240"
                      placeholder="无标题" @input="onTitle" @keydown="onTitleKey" @keyup="onTitleSelectionChange"
                      @pointerdown="onTitlePointerDown" @pointermove="onTitlePointerMove"
                      @pointerup="onTitlePointerUp" @select="onTitleSelectionChange" @mouseup="onTitleSelectionChange"
                      @click="onTitleClick" @focus="onTitleSelectionChange" @blur="onTitleBlur" />
          </div>
          <p class="doc-meta tiny" :title="`${page.createdBy} 创建于 ${fullTime(page.createdAt)}`">
            {{ page.updatedBy }} 修改于 {{ relativeTime(page.updatedAt) }}
          </p>
        <BlockEditor :key="editorKey" ref="editorRef" :content="content" :editable="canEdit" :space-key="page.spacePublicId" :page-key="page.publicId" :current-user-id="auth.user?.id" :comment-anchors="bodyCommentAnchors"
                       :page-id="page.id" :client-id="liveClientId" :collab-version="page.collabVersion" :title="title" :icon="icon"
                       @update="onContent" @cursor="onCursor" @mention-click="onMentionClick" @comment-selection="onCommentSelection"
                       @image-comment="onImageComment" @comment-click="onCommentClick"
                       @collab-saved="onCollabSaved" @collab-reset="resetCollab"
                       @history-change="onEditorHistory" @link-heading="jumpToLinkHeading" />
          <div class="article-like-row" :class="{ 'is-liking': articleLikeAnimation === 'like' }">
            <div class="article-like-circle-wrap">
              <span v-for="burst in articleLikeBursts" :key="burst.id"
                    class="article-like-burst" aria-hidden="true">
                <i v-for="index in 8" :key="`halo-${index}`" class="article-like-halo"
                   :style="articleLikeHaloStyle(index)"></i>
                <i v-for="(particle, index) in burst.centerParticles" :key="`center-${index}`"
                   class="article-like-center-particle" :style="particle"></i>
                <i v-for="(particle, index) in burst.particles" :key="index" class="article-like-particle"
                   :style="particle"></i>
              </span>
              <button class="article-like-circle" :class="{
                        liked: page.likedByMe,
                        busy: articleLikeBusy,
                        'is-liking': articleLikeAnimation === 'like',
                        'is-unliking': articleLikeAnimation === 'unlike',
                      }" type="button"
                      :disabled="articleLikeBusy || !canComment" :aria-pressed="page.likedByMe ? 'true' : 'false'"
                      :aria-label="page.likedByMe ? '取消点赞' : '点赞'"
                      :title="!canComment ? '当前权限设置不允许点赞' : (page.likedByMe ? '取消点赞' : '点赞')" @click="togglePageLike">
                <AppIcon name="like" :size="34" />
              </button>
            </div>
            <div class="article-like-caption" :class="{ liked: page.likedByMe }">
              <Transition name="article-like-caption-swap" mode="out-in">
                <span :key="page.likedByMe ? 'liked' : page.likeCount ? 'count' : 'empty'">
                  {{ page.likedByMe ? '你已赞' : (page.likeCount ? `${page.likeCount} 人赞过` : '点赞') }}
                </span>
              </Transition>
            </div>
            <div v-if="pageLikers.length" class="article-likers" aria-label="已点赞成员">
              <span class="article-likers-label">已点赞 {{ page.likeCount }} 人</span>
              <div class="article-likers-list">
                <span v-for="(liker, index) in pageLikers" :key="liker.id" class="article-liker"
                      :style="{ animationDelay: `${Math.min(index, 8) * 30}ms` }"
                      :title="`${liker.name} 点赞了`">
                  <span class="avatar article-liker-avatar" :class="{ generic: audienceAvatarIsGeneric(liker) }">{{ audienceAvatarText(liker) }}</span>
                  <span class="article-liker-name">{{ liker.name }}</span>
                </span>
              </div>
            </div>
          </div>
          <CommentPanel v-if="hasDocumentContent || hasFullTextComments" mode="section" :page-id="page.id" :page-key="page.publicId" :can-moderate="canManagePage" :can-comment="canComment" :anchor="null" :comments="comments"
                        @comments-loaded="onCommentsLoaded" @select-anchor="selectCommentAnchor" @mention-click="onMentionClick"
                        @forbidden="handleForbidden" />
        </article>
        </div>
        <Transition name="comment-drawer">
          <CommentPanel v-if="panel === 'comments'" ref="commentRailRef" mode="anchor" :page-id="page.id" :page-key="page.publicId" :can-moderate="canManagePage" :can-comment="canComment" :anchor="selectionAnchor" :anchor-top="selectionTop"
                        :resolve-anchor-top="resolveCommentAnchorTop" :comments="comments" :active-comment="activeComment"
                        @close="closeComments" @comments-loaded="onCommentsLoaded" @anchor-created="onAnchorCreated"
                        @drafts-changed="onDraftsChanged" @active-draft-changed="onActiveDraftChanged"
                        @select-anchor="selectCommentAnchor" @activate-comment="onCommentCardActivate"
                        @deactivate-comment="onDeactivateComment"
                        @align-active="onCommentAlignActive" @layout-changed="onCommentLayoutChanged"
                        @mention-click="onMentionClick" @forbidden="handleForbidden" />
        </Transition>
        </div>
        </div>
      </div>
    </div>
    <HistoryPanel v-if="panel === 'history'" :page-key="page.publicId" :can-restore="canEdit" :save-pending="savePendingVersion"
                  :title-link-context="previewTitleLinkContext"
                  @close="panel = null" @restored="onRestored" @conflict="onVersionConflict" @link-heading="jumpToLinkHeading" />
    <div v-show="pageScrollMetrics.visible" ref="pageScrollbar" class="page-scrollbar" :class="{ active: pageScrollbarActive }" aria-hidden="true"
         @pointerdown="onPageScrollbarPointerDown" @wheel="onPageScrollbarWheel">
      <div class="page-scrollbar-thumb" :style="{ top: `${pageScrollbarTop}px`, height: `${pageScrollMetrics.height}px` }" />
    </div>
    <div v-if="exportState" class="export-progress" role="status" aria-live="polite">
      <div class="export-progress-head">
        <span class="export-progress-spinner" aria-hidden="true" />
        <strong>{{ exportState.title }}</strong>
        <span class="export-progress-percent">{{ Math.round(exportState.progress * 100) }}%</span>
      </div>
      <p class="export-progress-detail">{{ exportState.detail }}</p>
      <div class="export-progress-track" aria-hidden="true">
        <span :style="{ width: `${Math.max(4, Math.round(exportState.progress * 100))}%` }" />
      </div>
    </div>
    <ImportDialog v-if="importOpen" :space-key="page.spacePublicId" :parent="{ id: page.id, title }" @close="importOpen = false" />
    <SharePanel v-if="activeDialog === 'share' && access" :page-key="page.publicId" :page-title="title || '无标题'"
                :access="access" :space-visibility="spaceVisibility" :canonical-url="canonicalPageUrl"
                :return-focus-selector="dialogReturnSelector"
                @close="activeDialog = null"
                @open-settings="openAccessDialog('settings')"
                @open-collaborators="openAccessDialog('collaborators')"
                @open-permission-requests="openPermissionRequestsDialog"
                @permissions-changed="onDialogPermissionsChanged" />
    <CollaboratorManager v-if="activeDialog === 'collaborators' && access" :page-key="page.publicId" :access="access"
                         :return-focus-selector="dialogReturnSelector"
                         @close="activeDialog = null" @permissions-changed="onDialogPermissionsChanged" />
    <PermissionRequestDialog v-if="activeDialog === 'permissionRequests' && access && canManageCollaborators"
                             :page-key="page.publicId" :page-title="title || '无标题'"
                             :return-focus-selector="dialogReturnSelector"
                             @close="closeActiveDialog" @permissions-changed="onDialogPermissionsChanged" />
    <PermissionSettingsDialog v-if="activeDialog === 'settings' && access" :page-key="page.publicId" :access="access"
                              :return-focus-selector="dialogReturnSelector"
                              @close="activeDialog = null" @saved="onDialogPermissionsChanged"
                              @permissions-changed="onDialogPermissionsChanged" />
    <TransferOwnerDialog v-if="activeDialog === 'transfer' && access" :page-key="page.publicId"
                         :page-title="title || '无标题'" :access="access"
                         :return-focus-selector="dialogReturnSelector"
                         @close="activeDialog = null" @transferred="onDialogPermissionsChanged"
                         @permissions-changed="onDialogPermissionsChanged" />
    <DocumentInfoDialog v-if="activeDialog === 'info' && access" :page-key="page.publicId"
                        :page-title="title || '无标题'" :access="access"
                        :return-focus-selector="dialogReturnSelector"
                        @close="activeDialog = null" @permissions-changed="onDialogPermissionsChanged" />
    <!-- The full screen board editor (PRD F-2). The page owns it, so that opening a board
         does not re-render the document editor. -->
    <BoardEditor v-if="openBoardId != null" :board-id="openBoardId" :page-id="page.id" :editable="canEdit"
                 @exit="closeBoard" :insert-image="insertOpenBoardImage"
                 @comments-changed="onBoardCommentsChanged" @editing-change="onBoardEditingChange" />
  </div>
</template>

<style scoped>
.permission-page {
  min-height: 100%; padding: 48px 24px; overflow-y: auto;
  background: linear-gradient(180deg, #f5f7fb 0, var(--bg, #fff) 300px);
}
.permission-card {
  width: min(680px, 100%); margin: 0 auto; padding: 28px; border: 1px solid var(--line);
  border-radius: 14px; background: #fff; box-shadow: 0 10px 32px rgba(31, 35, 41, 0.07);
}
.permission-identity { display: flex; align-items: center; gap: 14px; }
.permission-identity h1 { margin: 0; font-size: 24px; line-height: 1.35; overflow-wrap: anywhere; }
.permission-identity p { margin: 5px 0 0; }
.permission-icon { font-size: 34px; flex: none; }
.permission-notice {
  display: flex; align-items: flex-start; gap: 12px; margin-top: 22px; padding: 16px;
  border: 1px solid #dce5f8; border-radius: 10px; background: #f5f8ff; color: #294f9b;
}
.permission-notice p { margin: 4px 0 0; color: var(--text-2); font-size: 13px; }
.request-status {
  display: flex; flex-direction: column; align-items: flex-start; gap: 10px;
  margin-top: 18px; padding: 16px; border-radius: 10px; background: #fafbfc; border: 1px solid var(--line-soft);
}
.status-pending { background: #fff9ed; border-color: #f1dfba; }
.status-rejected { background: #fff4f4; border-color: #f1cccc; }
.status-approved { background: #f1faf4; border-color: #c7e5d1; }
.status-heading { display: flex; align-items: center; gap: 8px; }
.status-badge { padding: 2px 7px; border-radius: 999px; background: rgba(31, 35, 41, 0.08); font-size: 12px; }
.request-status dl { display: grid; width: 100%; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 18px; margin: 0; }
.request-status dt { color: var(--text-3); font-size: 12px; }
.request-status dd { margin: 2px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.permission-form { margin-top: 18px; }
.permission-form fieldset { display: flex; flex-direction: column; gap: 14px; margin: 0; padding: 0; border: 0; }
.permission-form legend { margin-bottom: 10px; font-weight: 600; }
.role-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.role-option {
  display: flex; align-items: flex-start; gap: 7px; padding: 11px; border: 1px solid var(--line);
  border-radius: 9px; cursor: pointer;
}
.role-option:has(input:checked) { border-color: var(--primary); background: var(--primary-soft); }
.role-option input { width: auto; margin-top: 2px; }
.role-option span { display: flex; flex-direction: column; gap: 3px; }
.role-option small { color: var(--text-3); line-height: 1.35; }
.request-note { display: flex; flex-direction: column; gap: 5px; }
.permission-form-actions { display: flex; justify-content: flex-end; gap: 8px; }
.permission-block-reason { margin: 16px 0 0; color: var(--text-2); }
.permission-footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 20px; padding-top: 14px; border-top: 1px solid var(--line-soft); }
.permission-state { padding: 44px 8px; text-align: center; }
.permission-state p { margin: 0 0 8px; }
.permission-state-error { color: var(--danger); }
@media (max-width: 600px) {
  .permission-page { padding: 20px 12px; }
  .permission-card { padding: 20px 16px; }
  .role-options, .request-status dl { grid-template-columns: 1fr; }
}
</style>
