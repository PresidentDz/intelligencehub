<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Extension } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { EditorState, Selection, Transaction } from '@tiptap/pm/state'
import { Step } from '@tiptap/pm/transform'
import { closeHistory } from '@tiptap/pm/history'
import {
  addColumnAfter,
  addColumnBefore,
  addRowAfter,
  addRowBefore,
  CellSelection,
  deleteColumn as deleteTableColumns,
  deleteRow as deleteTableRows,
  selectedRect,
  TableMap,
} from '@tiptap/pm/tables'
import { DOMSerializer, type Node as PMNode } from '@tiptap/pm/model'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { collab, getVersion, receiveTransaction, sendableSteps } from 'prosemirror-collab'
import { EditorContent, useEditor, type Editor } from '@tiptap/vue-3'
import { BubbleMenu } from '@tiptap/vue-3/menus'
import { Placeholder } from '@tiptap/extensions'
import { ApiError, api, uploadImage, errorMessage } from '../api'
import { toast } from '../utils'
import { blockCommands, commandsForTableCellContext, pickImage, type BlockCommand } from './commands'
import { SLASH_COMMANDS_KEY, SlashCommands } from './slashCommands'
import SlashMenu from './SlashMenu.vue'
import { MentionCommands } from './MentionCommands'
import { schemaExtensions } from './schema'
import { applyBlockIndent } from './blockIndent'
import { historyAvailability } from './articleHistory'
import {
  LINK_CONFLICT_MESSAGE,
  LINK_COPY_FAILURE_MESSAGE,
  LINK_COPY_SUCCESS_MESSAGE,
  LINK_TITLE_CLICK_MISSING_MESSAGE,
  canInsertAt,
  collectLinkRuns,
  deleteLinkTextTransaction,
  isLinkShortcutEvent,
  linkRangeAtPos,
  linkTargetStillMatches,
  removeLinkTransaction,
  resolveLinkAddressFeedback,
  resolveLinkEntry,
  selectionStillMatches,
  summarizeLinkAddress,
  updateLinkTransaction,
  type LinkEntry,
  type LinkRange,
  type LinkTarget,
} from './linkEdit'
import {
  headingSlugSetFromDoc,
  resolveCopyLinkValue,
  resolveTitleLinkTarget,
  type TitleLinkContext,
} from './linkHeadings'
import {
  createLinkGesture,
  isLinkModifierOpenGesture,
  linkPlatformFromNavigator,
  markLinkGestureMoved,
  openLinkAddress,
  resolveOpenableLinkAddress,
  selectionBlocksLinkOpen,
  shouldOpenLinkOnClick,
  shouldPreserveLinkModifierSelection,
  type LinkGesture,
  type LinkPlatform,
} from './linkOpen'
import {
  blockClipboardText,
  blockConversionState,
  blockHasContent,
  blockTypeLabel,
  convertBlockTransaction,
  deleteBlockTransaction,
  mapBlockCursorTargetThroughTransaction,
  moveTopLevelBlockTransaction,
  normalBlockAtPosition,
  normalBlockType,
  placeBlockCursorMenu,
  resolveBlockCursorTarget,
  selectionBlockState,
  type BlockConversionState,
  type TopLevelNormalBlock,
} from './blockCursorHint'
import { cursorSelectionPoints, type DomPoint } from './cursorPosition'
import AppIcon from '../components/AppIcon.vue'
import ImageViewer from '../components/ImageViewer.vue'
import { boardEntryCaret, bodyCursorRefreshable, documentEditable, focusoutClearsBodyFocus, onBoardEnter, onBoardExit, openBoardId, shouldRememberBodySelection } from '../board/boardEvents'
import BoardIcon from './BoardIcon.vue'
import type { CommentAnchor, TextAnchor } from '../types'
import {
  cellInlineStyle,
  layoutTableRows,
  normalizeBgColor,
  normalizeTextAlign,
  normalizeValign,
  tableSerialPlan,
  type SerialRowPlan,
  type TableCellShape,
} from './tableModel'
import {
  colwidthForCell,
  describeTableSelection,
  equalizeColumnWidths,
  intersectTableRects,
  planTableHeaderCells,
  planTitleColumnToggle,
  planTitleRowToggle,
  resolveBlockHandleBehavior,
  resolveBlockHandleGesture,
  shouldShowTableToolbar as computeTableToolbarVisibility,
  summarizeCellAttribute,
  tableBlockMenuState as computeTableBlockMenuState,
  tableHandleMenuPlacement,
  tableRevealScrollLeft,
  tableRevealScrollTop,
  tableStickyOffsetPx,
  tableToolbarAnchorRect,
  type TableBlockMenuState,
  type TableMenuCellShape,
  type TableMenuRowShape,
  type TableToolbarInfo,
  type TableToolbarState,
  type SelectionRectLike,
} from './tableInteractions'
import {
  CELL_BLOCK_TARGETS,
  cellBlockConversionState,
  cellBlockForSelection,
  cellBlockLocationAt,
  cellBlockTypeLabel,
  cellTextBlockStyleForSelection,
  cellTextBlockStyleForCellSelection,
  convertCellBlockTransaction,
  convertSelectedCellBlocksTransaction,
  type CellBlockConversionState,
  type CellBlockType,
} from './tableTextBlocks'
import {
  clearMarksInSelection,
  setMarkValueInSelection,
  summarizeMarkInSelection,
  toggleMarkInSelection,
} from './tableTextFormat'
import {
  normalizeTextColor,
  normalizeTextHighlight,
  textColorCss,
  textHighlightCss,
  type TextColorValue,
  type TextHighlightValue,
} from './textPalette'
import TableBlockMenu from './TableBlockMenu.vue'
import BlockCursorIcon from './BlockCursorIcon.vue'
import BlockCursorMenu from './BlockCursorMenu.vue'
import TableToolbar from './TableToolbar.vue'
import {
  TableInsertGuard,
  appendTableRow,
  clearSelectedTableCells,
  mergeSelectedTableCells,
  splitSelectedTableCells,
  tableCellContextAtSelection,
  tableCellContextForSelection,
} from './tableCommands'
import {
  applyCellTablePaste,
  insertPlainTextIntoTableCell,
  parseClipboardTableHtml,
  serializeTableRectTsv,
  type TsvCellEntry,
} from './tableClipboard'
import {
  isImeCompositionEvent,
  keyboardTableLayout,
  planTableArrowMove,
  planTableModA,
  planTablePageScroll,
  planTableTabMove,
  shouldCaptureTableTab,
  type TableArrowDirection,
} from './tableKeyboard'
import { selectAll } from '@tiptap/pm/commands'

const props = withDefaults(defineProps<{
  content: string
  editable: boolean
  /** Lets the @ picker offer only people who can open this space. */
  spaceKey?: string
  /** The signed-in user, so their own @mentions can be emphasised. */
  currentUserId?: number
  commentAnchors?: CommentAnchor[]
  /** Read-only previews (version history) should not offer the comment action. */
  commentable?: boolean
  /** Collaborative mode: the page whose step stream this editor follows. */
  pageKey?: string
  /** One id per tab, so the server can confirm this editor's own steps. */
  clientId?: string
  /** Version of the stored body this editor starts from. */
  collabVersion?: number
  /** Sent with snapshots; title/icon stay outside the document step stream. */
  title?: string
  icon?: string
  /**
   * Title-link context of the live article for read-only previews (history version
   * "原文"). Does not enable collaboration: `pageKey` remains the only collab switch.
   */
  titleLinkContext?: TitleLinkContext | null
}>(), { commentable: true })
const emit = defineEmits<{
  update: [html: string]
  commentSelection: [anchor: TextAnchor]
  imageComment: [anchor: TextAnchor]
  commentClick: [commentId: number]
  /** Where this person is editing, so other readers can draw their caret or selection. */
  cursor: [cursor: {
    blockIndex: number
    offset: number
    /** Selection anchor; blockIndex/offset is the moving caret (selection head). */
    endBlockIndex?: number
    endOffset?: number
  } | null]
  /** A click on an @mention, so the article can show that person's profile card. */
  mentionClick: [mention: {
    id: number
    name: string
    rect: { top: number; bottom: number; left: number; right: number }
  }]
  /** A debounced collaborative snapshot reached the database. */
  collabSaved: [saved: { revision: number; updatedAt?: string }]
  /** The local step history is too far behind; the page must reload the stored body. */
  collabReset: []
  /** Whether the body editor's local undo/redo stacks have an entry (PRD article-undo F-3). */
  historyChange: [state: { canUndo: boolean; canRedo: boolean }]
  /** A valid click on an in-document `#<slug>` link; the page scrolls in the current tab. */
  linkHeading: [slug: string]
}>()

interface CollabPayload {
  version: number
  snapshotVersion?: number
  steps?: unknown[]
  clientIds?: string[]
  reset?: boolean
}

/**
 * Operational Transformation over ProseMirror steps. Each tab applies its own edits
 * immediately, sends the resulting steps, and rebases any unconfirmed steps when the server
 * broadcasts someone else's accepted batch. The server is only a sequencer: it accepts one
 * batch at a time in a strict version order, so no transformation has to happen there.
 */
const collabClientId = props.clientId || `tab-${Math.random().toString(36).slice(2, 10)}`
const COLLAB_SEND_DELAY = 90
const COLLAB_SNAPSHOT_DELAY = 500
let collabSendTimer: ReturnType<typeof setTimeout> | undefined
let collabSnapshotTimer: ReturnType<typeof setTimeout> | undefined
let collabSending = false
let collabResend = false
let collabSnapshotting = false
let collabReset = false
const collabResetEditingBlocked = ref(false)

function collabOn(): boolean {
  return props.pageKey != null
}

function scheduleCollabSend() {
  if (!collabOn() || !props.editable || collabReset || collabSendTimer) return
  collabSendTimer = setTimeout(() => {
    collabSendTimer = undefined
    void sendCollabSteps()
  }, COLLAB_SEND_DELAY)
}

async function sendCollabSteps(): Promise<void> {
  const current = editor.value
  if (!current || !collabOn() || !props.editable || collabReset) return
  const payload = sendableSteps(current.state)
  if (!payload) return
  if (collabSending) {
    collabResend = true
    return
  }
  collabSending = true
  try {
    const result = await api.post<CollabPayload>(`/pages/${encodeURIComponent(props.pageKey!)}/collab/steps`, {
      clientId: collabClientId,
      version: payload.version,
      steps: payload.steps.map((step) => step.toJSON()),
    })
    applyCollabPayload(result)
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const data = e.data as CollabPayload | undefined
      if (data && typeof data.version === 'number') applyCollabPayload(data)
    } else {
      // The server may be restarting; keep the steps and retry shortly.
      setTimeout(() => {
        collabResend = true
        scheduleCollabSend()
      }, 1500)
    }
  } finally {
    collabSending = false
    if (collabResend) {
      collabResend = false
      scheduleCollabSend()
    } else if (editor.value && sendableSteps(editor.value.state)) {
      scheduleCollabSend()
    }
  }
}

/**
 * Applies a server batch in order. A hole (a batch that starts after this tab's version)
 * cannot be gap-filled from the payload alone, so the page reloads its stored body.
 */
function applyCollabPayload(data: CollabPayload): boolean {
  const current = editor.value
  if (!current) return false
  const currentVersion = getVersion(current.state)
  if (data.reset) {
    // The 409's base can be older than this tab's applied version (its own request was in
    // flight while it already received the batch that trimmed the log). If the stored
    // snapshot is exactly what this editor has, there is nothing to reload. A lower version
    // means the server lost steps this tab already applied (restart), and a higher one means
    // this tab is behind; both need the stored body.
    if (typeof data.version === 'number' && data.version === currentVersion) return true
    requestCollabReset()
    return false
  }
  if (data.version <= currentVersion) return true
  const steps = data.steps ?? []
  const clientIds = data.clientIds ?? []
  if (data.version - currentVersion !== steps.length || clientIds.length !== steps.length) {
    requestCollabReset()
    return false
  }
  try {
    const parsed = steps.map((json) => Step.fromJSON(current.state.schema, json))
    const tr = receiveTransaction(current.state, parsed, clientIds)
    suppressCursor = true
    current.view.dispatch(tr)
    return true
  } catch {
    requestCollabReset()
    return false
  } finally {
    queueMicrotask(() => { suppressCursor = false })
    // A tab that merely follows someone else's batch has nothing new to persist.
    const ownBatch = clientIds.some((id) => id === collabClientId)
    if (ownBatch && editor.value && !sendableSteps(editor.value.state)) scheduleCollabSnapshot()
  }
}

function requestCollabReset() {
  if (collabReset) return
  collabReset = true
  collabResetEditingBlocked.value = true
  hideLinkHoverToolbar()
  if (linkEditor.value) closeLinkEditor(false)
  clearTimeout(collabSendTimer)
  clearTimeout(collabSnapshotTimer)
  emit('collabReset')
}

/**
 * Persists the body once every local step is confirmed. Only then does the editor document
 * equal the server document at this version, so a new reader can bootstrap from the snapshot.
 */
function scheduleCollabSnapshot(delay = COLLAB_SNAPSHOT_DELAY) {
  if (!collabOn() || !props.editable || collabReset) return
  clearTimeout(collabSnapshotTimer)
  collabSnapshotTimer = setTimeout(() => {
    collabSnapshotTimer = undefined
    void saveCollabSnapshot()
  }, delay)
}

async function saveCollabSnapshot(): Promise<boolean> {
  const current = editor.value
  if (!current || !collabOn() || !props.editable || collabReset || collabSnapshotting) return false
  if (sendableSteps(current.state)) {
    scheduleCollabSend()
    return false
  }
  collabSnapshotting = true
  try {
    const saved = await api.post<{ revision: number; updatedAt?: string }>(
      `/pages/${encodeURIComponent(props.pageKey!)}/collab/snapshot`, {
      clientId: collabClientId,
      version: getVersion(current.state),
      content: current.getHTML(),
      title: props.title ?? '',
      icon: props.icon ?? '',
    })
    emit('collabSaved', saved)
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const data = e.data as CollabPayload | undefined
      if (data && typeof data.version === 'number') applyCollabPayload(data)
    }
    return false
  } finally {
    collabSnapshotting = false
  }
}

/** Sends anything pending and then snapshots; used before exports, history and reloads. */
async function flushCollab(): Promise<void> {
  if (!collabOn() || !props.editable || collabReset) return
  clearTimeout(collabSendTimer)
  collabSendTimer = undefined
  for (let attempt = 0; attempt < 8; attempt++) {
    if (collabSending) {
      await new Promise((resolve) => setTimeout(resolve, 60))
      continue
    }
    if (!editor.value || !sendableSteps(editor.value.state)) break
    await sendCollabSteps()
  }
  clearTimeout(collabSnapshotTimer)
  collabSnapshotTimer = undefined
  await saveCollabSnapshot()
}

function collabVersionNow(): number {
  return editor.value ? getVersion(editor.value.state) : props.collabVersion ?? 0
}

function collabHasPending(): boolean {
  return !!editor.value && !!sendableSteps(editor.value.state)
}

const CollabBridge = Extension.create({
  name: 'zhixuCollab',
  addProseMirrorPlugins() {
    return [collab({ version: Math.max(0, props.collabVersion ?? 0), clientID: collabClientId })]
  },
  onTransaction({ transaction }) {
    if (transaction.docChanged) scheduleCollabSend()
  },
})

/**
 * ProseMirror history state mirrored to the page header buttons. The header lives in
 * PageView, so the editor reports every change of the two stack depths. Remote collaboration
 * transactions carry `addToHistory: false` (prosemirror-collab), so only this editor's own
 * steps ever move these values.
 */
const historyCanUndo = ref(false)
const historyCanRedo = ref(false)

function syncHistoryState(current: { state: EditorState } | null | undefined, force = false): void {
  const next = historyAvailability(current?.state)
  if (!force && next.canUndo === historyCanUndo.value && next.canRedo === historyCanRedo.value) return
  historyCanUndo.value = next.canUndo
  historyCanRedo.value = next.canRedo
  emit('historyChange', next)
}

const commentAnchorsKey = new PluginKey<DecorationSet>('commentAnchors')
const editorRoot = ref<HTMLElement>()
const imageAction = ref<{ anchor: TextAnchor; top: number; left: number } | null>(null)
const imagePreview = ref<{ src: string; alt: string } | null>(null)
const editorRevision = ref(0)
/** Hover toolbar for an existing link (PRD F-1). */
interface LinkHoverToolbarState {
  href: string
  anchor: HTMLAnchorElement
  top: number
  left: number
}
const linkHoverToolbar = ref<LinkHoverToolbarState | null>(null)
let linkHoverTimer: ReturnType<typeof setTimeout> | undefined
let linkHoverHideTimer: ReturnType<typeof setTimeout> | undefined
let pendingLinkAnchor: HTMLAnchorElement | null = null

/** Non-blocking link editor (PRD F-2/F-9/F-14). */
interface LinkEditorState {
  mode: 'edit' | 'create'
  text: string
  href: string
  originalTarget: LinkTarget | null
  targetRange: LinkRange | null
  selectionRange: LinkRange
  selectionWasEmpty: boolean
  originalSelectionText: string
  canRemove: boolean
  canDelete: boolean
  addressTouched: boolean
  addressDirty: boolean
  targetStructureChanged: boolean
  submitting: boolean
  top: number
  left: number
  anchor: HTMLElement | null
}
const linkEditor = ref<LinkEditorState | null>(null)
const linkTextInput = ref<HTMLInputElement>()
const linkAddressInput = ref<HTMLInputElement>()
let linkEditorApplying = false
/** Pointer gesture that may become a link-opening click (PRD article-link-jump-optimization v3 F-3). */
let linkGesture: LinkGesture | null = null
let linkGestureAnchor: HTMLAnchorElement | null = null
let linkGestureMoveListener: ((event: PointerEvent) => void) | null = null
let linkGestureUpListener: ((event: PointerEvent) => void) | null = null
let linkGestureCancelListener: ((event: PointerEvent) => void) | null = null
let linkGestureWheelListener: (() => void) | null = null
let linkGestureWindow: Window | null = null
let linkDragSelectionStart: number | null = null
/** Selection/caret snapshot taken before a modifier link click (PRD AC-5/AC-30, D-2). */
interface LinkModifierSelectionSnapshot {
  selection: Selection
  range: Range | null
  anchorNode: Node | null
  anchorOffset: number
  focusNode: Node | null
  focusOffset: number
}
let linkModifierSelection: LinkModifierSelectionSnapshot | null = null
let linkModifierSelectionTimer: ReturnType<typeof setTimeout> | undefined
/** A press that dismisses the link editor must not also open the link (PRD F-9). */
let linkOpenSuppressedByPopupDismiss = false
const LINK_HOVER_DELAY = 900
const LINK_HOVER_HIDE_DELAY = 600
const LINK_EDITOR_WIDTH = 340
/** Room for the title/preview feedback line keeps the popup inside the viewport. */
const LINK_EDITOR_HEIGHT = 300
let selectionCommentFrame = 0
let pendingSelectionCommentId: number | null = null
let lastSelectionCommentId: number | null = null

function cancelPendingSelectionComment(): void {
  if (selectionCommentFrame) cancelAnimationFrame(selectionCommentFrame)
  selectionCommentFrame = 0
  pendingSelectionCommentId = null
}

/** The most specific comment decoration under a collapsed editing caret. */
function commentIdAtSelection(current: Editor): number | null {
  const selection = current.state.selection
  if (!selection.empty) return null
  const decorations = commentAnchorsKey.getState(current.state)
  if (!decorations) return null
  const from = Math.min(selection.from, current.state.doc.content.size - 1)
  const to = Math.min(current.state.doc.content.size, from + 1)
  let result: number | null = null
  let resultLength = Number.POSITIVE_INFINITY
  for (const decoration of decorations.find(from, to)) {
    if (decoration.from > selection.from || decoration.to <= selection.from) continue
    const id = Number(decoration.spec.commentId)
    if (!Number.isFinite(id)) continue
    const length = decoration.to - decoration.from
    if (length < resultLength) {
      result = id
      resultLength = length
    }
  }
  return result
}

/**
 * Opening from a caret waits one frame so a mouse click can claim the same comment
 * without emitting twice. Keyboard and programmatic caret moves still open it.
 */
function scheduleSelectionCommentNotice(): void {
  const current = editor.value
  if (!current) return
  if (!current.isFocused) {
    cancelPendingSelectionComment()
    lastSelectionCommentId = null
    return
  }
  const commentId = commentIdAtSelection(current)
  if (commentId === lastSelectionCommentId) return
  if (commentId != null && pendingSelectionCommentId === commentId) return
  cancelPendingSelectionComment()
  if (commentId == null) {
    lastSelectionCommentId = null
    return
  }
  pendingSelectionCommentId = commentId
  selectionCommentFrame = requestAnimationFrame(() => {
    selectionCommentFrame = 0
    pendingSelectionCommentId = null
    const latest = editor.value
    if (!latest || lastSelectionCommentId === commentId || commentIdAtSelection(latest) !== commentId) return
    lastSelectionCommentId = commentId
    emit('commentClick', commentId)
  })
}

function resolveAnchor(doc: Parameters<typeof DecorationSet.create>[0], anchor: TextAnchor): TextAnchor | null {
  if (anchor.start >= 1 && anchor.end > anchor.start && anchor.end <= doc.content.size &&
      doc.textBetween(anchor.start, anchor.end, '\n', '\n') === anchor.quote) return anchor

  if (!anchor.quote) return null

  const blocks: { start: number; text: string }[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return
    blocks.push({ start: pos + 1, text: node.textBetween(0, node.content.size, '\n', '\n') })
  })
  const matches: TextAnchor[] = []
  for (const block of blocks) {
    let index = block.text.indexOf(anchor.quote)
    while (index >= 0) {
      matches.push({
        start: block.start + index,
        end: block.start + index + anchor.quote.length,
        quote: anchor.quote,
      })
      index = block.text.indexOf(anchor.quote, index + 1)
    }
  }
  if (!matches.length && anchor.quote.includes('\n') && blocks.length) {
    const offsets: number[] = []
    let flat = ''
    for (const block of blocks) {
      offsets.push(flat.length)
      flat += `${block.text}\n`
    }
    const blockAt = (index: number): number => {
      let low = 0
      let high = blocks.length - 1
      let found = 0
      while (low <= high) {
        const middle = (low + high) >> 1
        if (offsets[middle] <= index) {
          found = middle
          low = middle + 1
        } else {
          high = middle - 1
        }
      }
      return found
    }
    let index = flat.indexOf(anchor.quote)
    while (index >= 0) {
      const first = blockAt(index)
      const last = blockAt(index + anchor.quote.length - 1)
      const start = blocks[first].start + index - offsets[first]
      const end = index + anchor.quote.length - 1 < offsets[last] + blocks[last].text.length
        ? blocks[last].start + index + anchor.quote.length - 1 - offsets[last] + 1
        : blocks[last].start + blocks[last].text.length
      if (start >= 1 && end > start && end <= doc.content.size &&
          doc.textBetween(start, end, '\n', '\n') === anchor.quote) {
        matches.push({ start, end, quote: anchor.quote })
      }
      index = flat.indexOf(anchor.quote, index + 1)
    }
  }
  return matches.sort((a, b) => Math.abs(a.start - anchor.start) - Math.abs(b.start - anchor.start))[0] ?? null
}

function resolveImageAnchor(
  doc: Parameters<typeof DecorationSet.create>[0],
  anchor: Pick<TextAnchor, 'start' | 'quote'>,
): { start: number; end: number; quote: string } | null {
  if (!anchor.quote) return null
  let best: { start: number; end: number; quote: string } | null = null
  let distance = Number.POSITIVE_INFINITY
  doc.descendants((node, pos) => {
    if (node.type.name !== 'image' || String(node.attrs.src ?? '') !== anchor.quote) return
    const current = Math.abs(pos - anchor.start)
    if (current < distance) {
      best = { start: pos, end: pos + node.nodeSize, quote: anchor.quote }
      distance = current
    }
  })
  return best
}

const CommentAnchors = Extension.create({
  name: 'commentAnchors',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: commentAnchorsKey,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, decorations) {
          const anchors = transaction.getMeta(commentAnchorsKey) as CommentAnchor[] | undefined
          if (anchors) {
            const ranges = anchors.flatMap((anchor) => {
              if (anchor.scope === 'image') {
                const range = resolveImageAnchor(transaction.doc, anchor)
                return range ? [Decoration.node(range.start, range.end, {
                  class: `comment-image-anchor${anchor.active ? ' comment-image-anchor-active' : ''}`,
                  'data-comment-id': String(anchor.id),
                }, { commentId: anchor.id })] : []
              }
              const range = resolveAnchor(transaction.doc, anchor)
              return range ? [Decoration.inline(range.start, range.end, {
                class: `comment-anchor${anchor.active ? ' comment-anchor-active' : ''}`,
                'data-comment-id': String(anchor.id),
              }, { commentId: anchor.id })] : []
            })
            return DecorationSet.create(transaction.doc, ranges)
          }
          return decorations.map(transaction.mapping, transaction.doc)
        },
      },
      props: {
        decorations(state) {
          return commentAnchorsKey.getState(state) ?? DecorationSet.empty
        },
      },
    })]
  },
})

interface RowResizePreview {
  rowPos: number
  height: number
}

const rowResizePreviewKey = new PluginKey<RowResizePreview | null>('tableRowResizePreview')

/** Draws a row's live drag height without putting every mouse movement into the document. */
const TableRowResizePreview = Extension.create({
  name: 'tableRowResizePreview',
  addProseMirrorPlugins() {
    return [new Plugin<RowResizePreview | null>({
      key: rowResizePreviewKey,
      state: {
        init: () => null,
        apply(transaction, preview) {
          const meta = transaction.getMeta(rowResizePreviewKey) as RowResizePreview | null | undefined
          if (meta !== undefined) return meta
          if (!preview) return null
          const mapped = transaction.mapping.mapResult(preview.rowPos)
          if (mapped.deleted || transaction.doc.nodeAt(mapped.pos)?.type.name !== 'tableRow') return null
          return { ...preview, rowPos: mapped.pos }
        },
      },
      props: {
        decorations(state) {
          const preview = rowResizePreviewKey.getState(state)
          if (!preview) return DecorationSet.empty
          const row = state.doc.nodeAt(preview.rowPos)
          if (!row || row.type.name !== 'tableRow') return DecorationSet.empty
          return DecorationSet.create(state.doc, [
            Decoration.node(preview.rowPos, preview.rowPos + row.nodeSize, {
              style: `height:${preview.height}px`,
            }),
          ])
        },
      },
    })]
  },
})

const blockCursorHighlightKey = new PluginKey<number | null>('blockCursorHighlight')

/** Highlights the active normal block through a decoration so a redraw cannot drop it. */
const BlockCursorHighlight = Extension.create({
  name: 'blockCursorHighlight',
  addProseMirrorPlugins() {
    return [new Plugin<number | null>({
      key: blockCursorHighlightKey,
      state: {
        init: () => null,
        apply(transaction, position) {
          const meta = transaction.getMeta(blockCursorHighlightKey) as number | null | undefined
          if (meta !== undefined) return meta
          if (position == null || !transaction.docChanged) return position
          return mapBlockCursorTargetThroughTransaction(transaction, position)
        },
      },
      props: {
        decorations(state) {
          const position = blockCursorHighlightKey.getState(state)
          if (position == null) return DecorationSet.empty
          const block = normalBlockAtPosition(state.doc, position)
          if (!block) return DecorationSet.empty
          return DecorationSet.create(state.doc, [
            Decoration.node(block.pos, block.pos + block.node.nodeSize, {
              class: 'block-cursor-hint-active',
            }),
          ])
        },
      },
    })]
  },
})

const headingFoldKey = new PluginKey<{ collapsed: Set<number> }>('headingFold')
type FoldMeta = { toggle: number } | { open: number[] } | { reset: true }

interface HeadingInfo {
  pos: number
  level: number
  node: PMNode
}

/** Top-level headings, in document order. The TOC uses the same order. */
function collectHeadings(doc: PMNode): HeadingInfo[] {
  const headings: HeadingInfo[] = []
  doc.forEach((node, offset) => {
    if (node.type.name === 'heading') headings.push({ pos: offset, level: Number(node.attrs.level), node })
  })
  return headings
}

/** Position of the next heading at the same or a higher level, or the end of the document. */
function sectionEnd(doc: PMNode, headings: HeadingInfo[], index: number): number {
  const level = headings[index].level
  for (let i = index + 1; i < headings.length; i++) {
    if (headings[i].level <= level) return headings[i].pos
  }
  return doc.content.size
}

/**
 * Folds the blocks that belong to a heading. Fold state is decoration-only, so it is never
 * written into the saved HTML, and Tiptap redraws cannot drop it.
 */
const HeadingFold = Extension.create({
  name: 'headingFold',
  addProseMirrorPlugins() {
    return [new Plugin<{ collapsed: Set<number> }>({
      key: headingFoldKey,
      state: {
        init: () => ({ collapsed: new Set<number>() }),
        apply(transaction, value) {
          const collapsed = new Set<number>()
          for (const pos of value.collapsed) {
            const mapped = transaction.mapping.mapResult(pos)
            if (!mapped.deleted) collapsed.add(mapped.pos)
          }
          const meta = transaction.getMeta(headingFoldKey) as FoldMeta | undefined
          if (meta) {
            if ('reset' in meta) collapsed.clear()
            else if ('open' in meta) meta.open.forEach((pos) => collapsed.delete(pos))
            else if (collapsed.has(meta.toggle)) collapsed.delete(meta.toggle)
            else collapsed.add(meta.toggle)
          }
          return { collapsed }
        },
      },
      props: {
        decorations(state) {
          const foldState = headingFoldKey.getState(state)
          if (!foldState) return DecorationSet.empty
          const headings = collectHeadings(state.doc)
          const blocks: { pos: number; size: number }[] = []
          state.doc.forEach((node, offset) => blocks.push({ pos: offset, size: node.nodeSize }))
          const hidden = new Set<number>()
          const decorations: Decoration[] = []

          headings.forEach((heading, index) => {
            const end = sectionEnd(state.doc, headings, index)
            const headingEnd = heading.pos + heading.node.nodeSize
            const isCollapsed = foldState.collapsed.has(heading.pos)

            if (end > headingEnd) {
              decorations.push(Decoration.widget(heading.pos + 1, (view, getPos) => {
                const toggle = document.createElement('span')
                toggle.className = 'fold-toggle'
                toggle.contentEditable = 'false'
                toggle.setAttribute('role', 'button')
                toggle.setAttribute('aria-label', '折叠或展开内容')
                toggle.title = '折叠 / 展开'
                toggle.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 2 9.5 6 3.5 10z"/></svg>'
                toggle.addEventListener('mousedown', (event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  const current = headingFoldKey.getState(view.state)
                  if (!current) return
                  const widgetPos = getPos()
                  if (widgetPos == null) return
                  const headingPos = widgetPos - 1
                  let tr = view.state.tr.setMeta(headingFoldKey, { toggle: headingPos }).setMeta('addToHistory', false)
                  if (!current.collapsed.has(headingPos)) {
                    const siblings = collectHeadings(view.state.doc)
                    const at = siblings.findIndex((item) => item.pos === headingPos)
                    if (at >= 0) {
                      const end = sectionEnd(view.state.doc, siblings, at)
                      const selection = view.state.selection
                      if (selection.to > headingPos + siblings[at].node.nodeSize && selection.from < end) {
                        tr = tr.setSelection(TextSelection.create(view.state.doc, headingPos + siblings[at].node.nodeSize - 1))
                      }
                    }
                  }
                  view.dispatch(tr)
                })
                return toggle
              }, {
                side: -1,
                key: `fold-${heading.pos}`,
                ignoreSelection: true,
                stopEvent: (event) => event.target instanceof Element && !!event.target.closest('.fold-toggle'),
              }))
            }

            if (isCollapsed) {
              decorations.push(Decoration.node(heading.pos, headingEnd, { class: 'heading-folded' }))
              for (const block of blocks) {
                if (block.pos >= headingEnd && block.pos < end) hidden.add(block.pos)
              }
            }
          })

          for (const block of blocks) {
            if (hidden.has(block.pos)) decorations.push(Decoration.node(block.pos, block.pos + block.size, { class: 'fold-hidden' }))
          }
          return DecorationSet.create(state.doc, decorations)
        },
      },
    })]
  },
})

/**
 * The serial column is generated from row order rather than stored as text, so adding or
 * deleting a row renumbers the table immediately. The first cell of every row is marked
 * non-editable; its number is painted by the matching CSS counter.
 */
const TableSerial = Extension.create({
  name: 'tableSerial',
  addProseMirrorPlugins() {
    return [new Plugin({
      props: {
        decorations(state) {
          const decorations: Decoration[] = []
          state.doc.descendants((node, pos) => {
            if (node.type.name !== 'table' || !node.attrs.serial) return
            const map = TableMap.get(node)
            const seen = new Set<number>()
            let rowIndex = 0
            node.forEach((rowNode, rowOffset) => {
              if (rowIndex === 0) {
                let headerRow = rowNode.childCount > 0
                rowNode.forEach((cell) => {
                  if (cell.type.name !== 'tableHeader') headerRow = false
                })
                if (headerRow) {
                  decorations.push(Decoration.node(pos + 1 + rowOffset, pos + 1 + rowOffset + rowNode.nodeSize, {
                    class: 'table-serial-head-row',
                  }))
                }
              }
              const offset = map.map[rowIndex * map.width]
              if (offset != null && !seen.has(offset)) {
                seen.add(offset)
                const cell = node.nodeAt(offset)
                if (cell) {
                  const cellPos = pos + 1 + offset
                  decorations.push(Decoration.node(cellPos, cellPos + cell.nodeSize, {
                    class: 'table-serial-cell',
                    contenteditable: 'false',
                  }))
                }
              }
              rowIndex++
            })
          })
          return DecorationSet.create(state.doc, decorations)
        },
      },
    })]
  },
})

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

/** Locate the inline image node the reader just clicked, using its src and visible position. */
function imageAnchorAt(
  view: Editor['view'],
  image: HTMLImageElement,
  clientX: number,
  clientY: number,
): TextAnchor | null {
  const src = image.getAttribute('src')
  if (!src) return null
  const point = view.posAtCoords({ left: clientX, top: clientY })?.pos
  let best: TextAnchor | null = null
  let distance = Number.POSITIVE_INFINITY
  view.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'image' || String(node.attrs.src ?? '') !== src) return
    const current = point == null ? 0 : Math.abs(pos - point)
    if (current < distance) {
      best = { scope: 'image', start: pos, end: pos + node.nodeSize, quote: src }
      distance = current
    }
  })
  return best
}

function showImageAction(view: Editor['view'], image: HTMLImageElement, clientX: number, clientY: number): void {
  const anchor = imageAnchorAt(view, image, clientX, clientY)
  const root = editorRoot.value
  if (!anchor || !root) return
  const rootRect = root.getBoundingClientRect()
  const rect = image.getBoundingClientRect()
  imageAction.value = {
    anchor,
    top: Math.max(4, rect.top - rootRect.top + 8),
    left: Math.max(4, rect.right - rootRect.left - 96),
  }
}

function startImageComment(): void {
  const action = imageAction.value
  if (!action) return
  imageAction.value = null
  emit('imageComment', action.anchor)
}

async function insertFiles(editor: Editor, files: File[], pos?: number) {
  for (const file of files.filter((f) => IMAGE_TYPES.includes(f.type))) {
    try {
      const src = await uploadImage(file)
      const chain = editor.chain().focus()
      ;(pos != null ? chain.insertContentAt(pos, { type: 'image', attrs: { src, alt: file.name } }) : chain.setImage({ src, alt: file.name })).run()
    } catch (e) {
      toast(`图片上传失败：${errorMessage(e)}`, 'error')
    }
  }
}

async function chooseImage(editor: Editor) {
  const file = await pickImage()
  if (file) await insertFiles(editor, [file])
}

/**
 * Creates a board in the page and puts the placeholder of the board into the document
 * (PRD F-1). The canvas itself is stored apart from the document, so the document only
 * knows the id of the board.
 */
async function insertBoard(editor: Editor) {
  const pageKey = props.pageKey
  if (pageKey == null) {
    toast('画板需要先保存页面', 'error')
    return
  }
  const position = editor.state.selection.from
  try {
    const board = await api.post<{ id: number }>(
      `/pages/${encodeURIComponent(pageKey)}/boards`, { title: '画板' })
    editor
      .chain()
      // The selection is not updated by the insert: the board is an atom block, so the
      // selection that ProseMirror computes for it ends up on the document node and is
      // reported with a warning. The board is selected below instead.
      .insertContentAt(position, { type: 'board', attrs: { boardId: board.id } }, { updateSelection: false })
      .run()
    selectBoardNode(editor, board.id)
  } catch (e) {
    toast(`画板创建失败：${errorMessage(e)}`, 'error')
  }
}

/**
 * Selects the board that was just inserted, so that the new block is marked right away
 * (the same way a new image is).
 */
function selectBoardNode(editor: Editor, boardId: number) {
  let boardPos = -1
  editor.state.doc.descendants((node, pos) => {
    if (boardPos < 0 && node.type.name === 'board' && node.attrs.boardId === boardId) {
      boardPos = pos
    }
    return boardPos < 0
  })
  if (boardPos < 0) return
  try {
    editor.commands.setNodeSelection(boardPos)
  } catch {
    // The document changed while the board was created; the selection stays where it is.
  }
}

/**
 * Puts an image right after a board block of this document (PRD F-24, AC-31). The board PNG
 * was uploaded by the caller; the image is a normal image block, so it saves and exports with
 * the page. A board block that is no longer in the document gets the image at the caret.
 */
function insertImageAfterBoard(boardId: number, attrs: { src: string; alt: string }): boolean {
  const current = editor.value
  if (!current) return false
  let after = -1
  current.state.doc.descendants((node, pos) => {
    if (after < 0 && node.type.name === 'board' && Number(node.attrs.boardId) === boardId) after = pos + node.nodeSize
    return after < 0
  })
  const pos = after >= 0 ? after : current.state.selection.to
  if (!attrs.src) {
    // Nothing to draw (empty board or a failed render): the article keeps a text placeholder.
    return current.chain().focus().insertContentAt(pos, { type: 'paragraph', content: [{ type: 'text', text: attrs.alt || '［画板］' }] }).run()
  }
  return current.chain().focus().insertContentAt(pos, { type: 'image', attrs }).run()
}

/**
 * Whether the body of the document may be edited. This only follows the permission of the
 * page: whether a board is open right now is handled by {@link enterBoard} and
 * {@link exitBoard}, because a change of this value re-renders the editor, and the Tiptap
 * bubble menus detach their DOM element while they are hidden. Patching the editor while
 * that element is detached fails with "Cannot read properties of null".
 */
const bodyEditable = computed(() => props.editable)

/**
 * The place of the caret in the text before the board was opened. A double click on the
 * board moves the selection onto the board block, so the position of the text has to be
 * remembered to be able to restore it when the board is closed (PRD AC-3).
 */
let lastTextSelection: { from: number; to: number } | null = null
/**
 * The caret frozen on the pointerdown/mousedown of a board block, before ProseMirror maps
 * that press to a text position next to the block. Only a press while the body still owns
 * the focus captures it, so the second click of a double click cannot overwrite it.
 */
let pendingBoardTextSelection: { from: number; to: number } | null = null
/** A press on a board block is in flight: its selection side effects must not replace the caret. */
let boardPressActive = false

/**
 * Whether the keyboard focus was in the body text just before a board preview took it.
 * Double clicking a board block focuses its preview canvas; focus moving into a
 * `.board-block` keeps this state, focus moving anywhere else (including to nothing, or
 * blurring the body) clears it. A board opened while the body had no caret (for example
 * straight from the preview) must not force the caret back into the body on exit (PRD
 * F-21 / AC-20).
 */
let bodyFocusReady = false
/** Whether exitBoard restores the remembered body caret. */
let restoreBodyCaretOnExit = false
/** The document scroll offset when the board opened; exiting keeps it (PRD F-17). */
let boardEntryScrollTop: number | null = null

function selectionInBody(current: { state: { selection: Selection } }): { from: number; to: number } | null {
  const selection = current.state.selection
  // Only a place inside a text block is worth remembering. A selection on a block node
  // has no inline content; the caret has to come back to the text (PRD AC-3).
  if (!selection.$from.parent.inlineContent) return null
  return { from: selection.from, to: selection.to }
}

function onDocumentFocusIn(event: FocusEvent): void {
  const target = event.target
  const element = target instanceof Element ? target : null
  if (!element) return
  // Focus moving into the board block preview keeps the state the body had before it.
  if (element.closest('.board-block')) return
  const current = editor.value
  if (current && (current.view.dom === element || current.view.dom.contains(element))) {
    // A press on the board can make ProseMirror focus the body while mapping the press;
    // that is not the user having had a body caret before.
    if (!boardPressActive) bodyFocusReady = true
    return
  }
  bodyFocusReady = false
  pendingBoardTextSelection = null
}

function onDocumentFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget instanceof Element ? event.relatedTarget : null
  const current = editor.value
  const relatedInsideBody = !!next && !!current && (next === current.view.dom || current.view.dom.contains(next))
  const relatedInsideBoard = !!next && !!next.closest('.board-block')
  if (!focusoutClearsBodyFocus({ relatedInsideBody, relatedInsideBoard })) return
  // Focus left the body and its board previews (clicked blank space, another control, or
  // blur() without a new target): the next board open must not force the caret back.
  bodyFocusReady = false
  pendingBoardTextSelection = null
}

/** Remembers the body caret before a press on a board block changes the editor selection. */
function captureBoardPressSelection(): void {
  // The first press of a click / double click freezes the caret; later presses of the same
  // sequence (the second click, a toolbar press) must not replace it with a position
  // ProseMirror already mapped next to the block. Only a body that owned the focus before
  // the press counts: ProseMirror focuses the body itself while mapping a press on the
  // board, which must not turn a caret-less preview click into a forced body focus.
  if (pendingBoardTextSelection || !bodyFocusReady) return
  const current = editor.value
  if (!current?.view.hasFocus()) return
  const inline = selectionInBody(current)
  if (inline) pendingBoardTextSelection = inline
  else if (lastTextSelection) pendingBoardTextSelection = { ...lastTextSelection }
}

function onDocumentPointerDownCapture(event: PointerEvent): void {
  const target = event.target instanceof Element ? event.target : null
  hideTableToolbarForOutsidePress(target)
  if (target?.closest('.board-block')) {
    boardPressActive = true
    captureBoardPressSelection()
    return
  }
  boardPressActive = false
  pendingBoardTextSelection = null
}

/** Fallback when a browser/synthetic event has no pointerdown phase. */
function onDocumentMouseDownCapture(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null
  hideTableToolbarForOutsidePress(target)
  if (target?.closest('.board-block')) {
    boardPressActive = true
    captureBoardPressSelection()
    return
  }
  boardPressActive = false
  pendingBoardTextSelection = null
}

/**
 * AC-11: hide explicitly when focus moves to the page, title or sidebar. Tiptap's
 * BubbleMenu stores a one-shot `preventHide` flag on inside mousedown; because toolbar
 * buttons prevent the default focus change, that flag can survive until the next real
 * blur and swallow the first outside click. Owning the hide here keeps the visibility
 * contract independent of that internal flag.
 */
function hideTableToolbarForOutsidePress(target: Element | null): void {
  const current = editor.value
  if (!current || !tableToolbarActive.value) return
  if (target && (target.closest('.table-tools') ||
      target === current.view.dom || current.view.dom.contains(target))) return
  current.view.dispatch(current.state.tr.setMeta('tableTools', 'hide'))
}

/** Keyboard interaction in the body ends any board-press selection guard. */
function onDocumentKeyDownCapture(event: KeyboardEvent): void {
  const target = event.target instanceof Element ? event.target : null
  if (event.key === 'Tab' && target) {
    const current = editor.value
    const inEditor = !!current && (target === current.view.dom || current.view.dom.contains(target))
    const inOverlay = !!target.closest(
      '.table-tools, .table-block-menu, .block-cursor-menu, .block-insert-panel, .slash-menu, ' +
      '.link-editor, .bubble-menu, .task-popover, [role="menu"], [role="dialog"], [role="toolbar"]',
    )
    const capture = shouldCaptureTableTab({
      key: event.key,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      composing: isImeCompositionEvent(event) || !!current?.view.composing,
      defaultPrevented: event.defaultPrevented,
      editable: tableToolbarEditingAllowed(current),
      targetInEditor: inEditor,
      targetInOverlay: inOverlay,
      selectionInTable: !!current && selectionInTable(current.state),
    })
    if (capture && current && handleTableTabNavigation(current.view, event)) {
      // Capture runs before browser focus traversal and before Tiptap's list/code/table
      // keymaps; stop the event so none of them can consume the same Tab.
      event.stopPropagation()
      return
    }
  }
  if (target?.closest('.board-block')) return
  boardPressActive = false
  pendingBoardTextSelection = null
}

function pageScroller(): HTMLElement | null {
  return editorRoot.value?.closest<HTMLElement>('.page-scroll') ?? null
}

function rectLike(rect: DOMRect | SelectionRectLike): SelectionRectLike {
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

/** Client-coordinate reading viewport; falls back to the window outside PageView. */
function tableViewportRect(element: Element): SelectionRectLike | null {
  const scroller = element.closest<HTMLElement>('.page-scroll') ?? pageScroller()
  if (scroller) return rectLike(scroller.getBoundingClientRect())
  if (typeof window === 'undefined') return null
  return { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth }
}

/**
 * The part of a table that is actually visible: the table itself, its horizontal scroll
 * frame, and the article page viewport. Every table control and toolbar anchor uses this
 * geometry so removing the old vertical wrapper limit does not anchor them to off-screen
 * rows at the table's original top.
 */
function visibleTableRect(
  table: HTMLTableElement,
  options: { tableRect?: SelectionRectLike; frame?: HTMLElement } = {},
): SelectionRectLike | null {
  const frame = options.frame ?? table.closest<HTMLElement>('.tableWrapper') ?? table
  return intersectTableRects(
    options.tableRect ?? rectLike(table.getBoundingClientRect()),
    rectLike(frame.getBoundingClientRect()),
    tableViewportRect(table),
  )
}

function rememberTextSelection(current: { state: { selection: Selection } }): void {
  if (!shouldRememberBodySelection({ boardOpen: openBoardId.value != null, pressingBoard: boardPressActive })) return
  const next = selectionInBody(current)
  if (!next) return
  lastTextSelection = next
  pendingBoardTextSelection = null
}

/**
 * Opens a board in the full screen editor (PRD F-2, PRD §6.8).
 *
 * The document stops being editable while the board is open, so the two never fight over
 * the keyboard. The caret is the one frozen before the press on the board block: reading
 * `current.state.selection` here would already see the text position ProseMirror mapped
 * the double click to next to the block (PRD AC-3 / F-21).
 */
function enterBoard(boardId: number): void {
  const current = editor.value
  if (!current || !props.editable) return
  const entry = boardEntryCaret({
    bodyFocused: bodyFocusReady || pendingBoardTextSelection != null,
    pending: pendingBoardTextSelection,
    remembered: lastTextSelection,
  })
  if (entry) lastTextSelection = { ...entry }
  restoreBodyCaretOnExit = entry != null
  pendingBoardTextSelection = null
  boardPressActive = false
  bodyFocusReady = false
  boardEntryScrollTop = pageScroller()?.scrollTop ?? null
  emit('cursor', null)
  setBodyEditable(false)
  openBoardId.value = boardId
}

/**
 * Closes the full screen editor and puts the caret back into the paragraph it was in
 * before the board was opened (PRD AC-3 / F-21). The document is editable again and its
 * scroll position is kept. When the body had no caret before the board opened (the preview
 * was double clicked directly) the caret is not forced into the body.
 */
function exitBoard(): void {
  openBoardId.value = null
  boardPressActive = false
  pendingBoardTextSelection = null
  const current = editor.value
  const restoreCaret = restoreBodyCaretOnExit && props.editable
  restoreBodyCaretOnExit = false
  if (current) {
    setBodyEditable(props.editable)
    const saved = lastTextSelection
    if (restoreCaret && saved) {
      try {
        const size = current.state.doc.content.size
        const from = Math.min(saved.from, size)
        const to = Math.min(Math.max(saved.to, from), size)
        current.view.dispatch(current.state.tr.setSelection(TextSelection.create(current.state.doc, from, to)))
      } catch {
        // The paragraph may have been removed while the board was open.
      }
      // view.focus() keeps the page scroll (preventScroll); Tiptap's focus command would
      // scroll the caret into view and move the document (PRD F-17).
      if (current.isEditable) current.view.focus()
    }
  }
  if (boardEntryScrollTop != null) {
    const scroller = pageScroller()
    const top = boardEntryScrollTop
    boardEntryScrollTop = null
    if (scroller) {
      if (Math.abs(scroller.scrollTop - top) > 0.01) scroller.scrollTop = top
      // The board block's preview may settle its height on the next tick; keep the scroll.
      void nextTick(() => {
        if (scroller.isConnected && Math.abs(scroller.scrollTop - top) > 0.01) scroller.scrollTop = top
      })
    }
  }
}

/**
 * Turns the editing of the document on or off without re-rendering the editor: the
 * ProseMirror view is told directly and the board block learns about it through
 * {@link documentEditable}.
 */
function setBodyEditable(editable: boolean): void {
  const current = editor.value
  if (current) {
    // `false` for the second argument: switching the edit mode is not a change of the
    // document and must not trigger a save of the page.
    current.setEditable(editable, false)
    // The room above a table is only needed while editing; a page that is read keeps the
    // rhythm of the document (see `.doc-body.is-editing` in editor.css).
    current.view.dom.classList.toggle('is-editing', editable)
  }
  documentEditable.value = editable
}

/** Removes the listeners that let a board block ask for the full screen editor. */
let stopBoardEnter: () => void = () => {}
let stopBoardExit: () => void = () => {}

interface BlockInsertTarget {
  top: number
  left: number
  menuTop: number
  menuLeft: number
  start: number
  end: number
  empty: boolean
  safeTop: number
  safeBottom: number
  safeLeft: number
  safeRight: number
  /** Row whose insert dot is covered by a first-column block button. */
  cellRow: number | null
  /** True when the target block lives inside a table cell (hides the nested table item). */
  inTableCell: boolean
  /** True when this target belongs to an ordinary top-level block. */
  isNormalBlock: boolean
}

const baseInsertCommands = blockCommands(chooseImage, insertBoard)
/** Pointer-driven insert target; ordinary blocks use normalInsertTarget instead. */
const insertTarget = ref<BlockInsertTarget | null>(null)
const normalInsertTarget = shallowRef<BlockInsertTarget | null>(null)
const tableCellInsertTarget = shallowRef<BlockInsertTarget | null>(null)

interface TableCellBlockHint {
  top: number
  left: number
  cellRow: number | null
  blockPos: number
  node: PMNode
  type: CellBlockType
  conversion: CellBlockConversionState
}

/** Left-gutter type icon for a filled text block inside a cell (F-3, U-3=A). */
const tableCellBlockHint = shallowRef<TableCellBlockHint | null>(null)
const tableCellBlockMenuOpen = ref(false)
const tableCellBlockMenuPos = ref<number | null>(null)
const tableCellBlockMenuAnchor = shallowRef<{ top: number; left: number } | null>(null)
const tableCellBlockMenuAutofocus = ref(false)
const tableCellBlockMenuRef = ref<InstanceType<typeof BlockCursorMenu>>()
const tableCellBlockConversion = computed<CellBlockConversionState | null>(() => {
  void editorRevision.value
  const current = editor.value
  const position = tableCellBlockMenuPos.value
  if (!current || !tableCellBlockMenuOpen.value || position == null) return null
  const location = cellBlockLocationAt(current.state.doc, position)
  return location && location.type ? cellBlockConversionState(location.node) : null
})
const insertMenuOpen = ref(false)
const insertMenuTarget = shallowRef<BlockInsertTarget | null>(null)
const insertMenuPanel = ref<HTMLElement>()
const insertMenuRef = ref<InstanceType<typeof SlashMenu>>()
const visibleInsertTarget = computed(() =>
  insertMenuOpen.value && insertMenuTarget.value
    ? insertMenuTarget.value
    : insertTarget.value ?? normalInsertTarget.value,
)
const insertCommands = computed(() =>
  commandsForTableCellContext(baseInsertCommands, visibleInsertTarget.value?.inTableCell === true),
)
const INSERT_BUTTON_SIZE = 24
const INSERT_BUTTON_GAP = 8
const INSERT_MENU_WIDTH = 260
const TABLE_INSERT_DOT_OFFSET = 18
/** Mirrors the 22px box of `.table-insert-dot` in editor.css. */
const TABLE_INSERT_DOT_SIZE = 22
const TABLE_INSERT_SHADOW_SIZE = 10
const TABLE_INSERT_HOVER_REACH = 32
/**
 * The drag control sits on the diagonal outside the top-left corner and holds the table
 * icon and the six-dot grip in one box, so hovering and dragging cover both. Its right
 * edge stops 12px before the table frame, clear of the corner where the edge-dot hit
 * areas begin.
 */
const TABLE_DRAG_HANDLE_WIDTH = 32
const TABLE_DRAG_HANDLE_HEIGHT = 18
const TABLE_DRAG_HANDLE_RIGHT = 12
/**
 * The table toolbar floats above the table. It has to clear the band occupied by
 * the edge insert dots, otherwise their mostly transparent hit boxes cover the
 * toolbar buttons and swallow their clicks.
 */
const TABLE_TOOLS_OFFSET = TABLE_INSERT_DOT_OFFSET + TABLE_INSERT_DOT_SIZE / 2 + 1
const TABLE_DRAG_HANDLE_OFFSET = TABLE_TOOLS_OFFSET
let insertHideTimer: ReturnType<typeof setTimeout> | undefined

interface InsertBlockTarget {
  start: number
  node: PMNode
  cellStart: number | null
}

function firstTextblockIn(node: PMNode, start: number): InsertBlockTarget | null {
  let offset = 0
  for (let index = 0; index < node.childCount; index++) {
    const child = node.child(index)
    const childStart = start + 1 + offset
    if (child.isTextblock) return { start: childStart, node: child, cellStart: null }
    const nested = firstTextblockIn(child, childStart)
    if (nested) return nested
    offset += child.nodeSize
  }
  return null
}

/**
 * Finds the block that the insert menu should act on. Inside a table the target is the
 * nearest text block in that cell, rather than the whole table at the document root.
 */
function insertBlockAt(doc: PMNode, pos: number): InsertBlockTarget | null {
  const $pos = doc.resolve(pos)
  let cellDepth = 0
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = ($pos.node(depth).type.spec as { tableRole?: string }).tableRole
    if (role === 'cell' || role === 'header_cell') {
      cellDepth = depth
      break
    }
  }
  if (cellDepth > 0) {
    const cellStart = $pos.before(cellDepth)
    for (let depth = $pos.depth; depth > cellDepth; depth--) {
      const node = $pos.node(depth)
      if (node.isTextblock) return { start: $pos.before(depth), node, cellStart }
    }
    const first = firstTextblockIn($pos.node(cellDepth), cellStart)
    return first ? { ...first, cellStart } : null
  }
  if ($pos.depth < 1) return null
  return { start: $pos.before(1), node: $pos.node(1), cellStart: null }
}

/**
 * The block-insert button sits in the table gutter. Keep it out of the narrow resize zones,
 * otherwise it steals pointerdown from both column and row resize handles.
 */
function nearTableResizeEdge(event: PointerEvent): boolean {
  const cell = document.elementsFromPoint(event.clientX, event.clientY)
    .map((element) => element.closest('td, th'))
    .find((element): element is HTMLTableCellElement => element instanceof HTMLTableCellElement)
  if (!cell) return false
  const rect = cell.getBoundingClientRect()
  return (
    rect.right - event.clientX <= 8 ||
    rect.bottom - event.clientY <= 8
  )
}

function buildInsertTargetForBlock(
  current: Editor,
  root: HTMLElement,
  block: InsertBlockTarget,
): BlockInsertTarget | null {
  const { start, node } = block
  const dom = current.view.nodeDOM(start)
  if (!(dom instanceof HTMLElement)) return null
  const rootRect = root.getBoundingClientRect()
  const rect = dom.getBoundingClientRect()
  if (rect.height <= 0) return null
  const viewport = tableViewportRect(dom)
  if (
    !viewport ||
    rect.bottom <= viewport.top ||
    rect.top >= viewport.bottom ||
    rect.right <= viewport.left ||
    rect.left >= viewport.right
  ) return null
  const docRect = root.closest('.doc')?.getBoundingClientRect()
  // Normal blocks get their gutter from the article's horizontal padding; keeping the
  // button there leaves the text column completely free for selection and editing.
  const leftGutter = docRect ? Math.max(0, rootRect.left - docRect.left) : 0
  const line = current.view.coordsAtPos(start + 1)
  const lineTop = line.top - rootRect.top
  const lineHeight = Math.max(INSERT_BUTTON_SIZE, line.bottom - line.top)
  let insertLeft = rect.left - rootRect.left - INSERT_BUTTON_SIZE - INSERT_BUTTON_GAP
  const foldToggle = dom.querySelector<HTMLElement>(':scope > .fold-toggle')
  const foldRect = foldToggle?.getBoundingClientRect()
  if (foldRect && foldRect.width > 0) {
    // The fold triangle owns the first 18px of the heading gutter. Place the
    // insert button completely before it instead of stacking two hit targets.
    insertLeft = Math.min(
      insertLeft,
      foldRect.left - rootRect.left - INSERT_BUTTON_GAP - INSERT_BUTTON_SIZE,
    )
  }
  const buttonLeft = !foldRect && docRect
    ? Math.max(insertLeft, -leftGutter)
    : insertLeft
  return {
    top: Math.max(0, lineTop + (lineHeight - INSERT_BUTTON_SIZE) / 2),
    left: buttonLeft,
    menuTop: Math.max(0, line.bottom - rootRect.top + 4),
    menuLeft: Math.max(0, Math.min(rect.left - rootRect.left, rootRect.width - INSERT_MENU_WIDTH - 8)),
    start,
    end: start + node.nodeSize,
    empty: node.content.size === 0,
    safeTop: line.top - 12,
    safeBottom: line.bottom + 12,
    safeLeft: Math.min(rect.left - 56, buttonLeft - 12),
    safeRight: rect.left + 4,
    cellRow: null,
    inTableCell: false,
    isNormalBlock: normalBlockType(node) != null,
  }
}

function updateInsertTarget(event: PointerEvent): void {
  cancelHideInsertTarget()
  const current = editor.value
  const root = editorRoot.value
  if (!props.editable || !current || !root || insertMenuOpen.value) return
  const target = event.target instanceof Element ? event.target : null
  if (nearTableResizeEdge(event)) {
    insertTarget.value = null
    return
  }
  if (!target?.closest('.doc-body')) {
    // The table button sits outside .doc-body, so crossing the gutter must not drop the
    // target before the pointer reaches it. Keep it alive inside the button's safe zone.
    const currentTarget = insertTarget.value
    const inSafeZone =
      currentTarget != null &&
      event.clientX >= currentTarget.safeLeft &&
      event.clientX <= currentTarget.safeRight &&
      event.clientY >= currentTarget.safeTop &&
      event.clientY <= currentTarget.safeBottom
    if (!target?.closest('.block-insert-trigger') && !inSafeZone) insertTarget.value = null
    return
  }
  const hit = current.view.posAtCoords({ left: event.clientX, top: event.clientY })
  if (hit == null) return
  // Inside a table, the insert button follows the caret rather than the pointer. See
  // refreshTableCellInsertTarget(); keeping a hover target here would cover the cell.
  if (target.closest('td, th')) {
    insertTarget.value = null
    return
  }
  const block = insertBlockAt(current.state.doc, hit.pos)
  if (!block || block.cellStart != null) {
    insertTarget.value = null
    return
  }
  // Ordinary blocks are reconciled from the single active block in
  // refreshBlockCursorLayout(), so a hovered block never adds a second side entry.
  if (normalBlockType(block.node)) {
    if (insertTarget.value) insertTarget.value = null
    return
  }
  const next = buildInsertTargetForBlock(current, root, block)
  if (next) insertTarget.value = next
}

interface SelectedTableCell {
  pos: number
  dom: HTMLTableCellElement
  previous: HTMLTableCellElement | null
  row: number | null
}

/** Resolves the caret's table cell to both its document position and rendered DOM. */
function selectedTableCell(current: Editor): SelectedTableCell | null {
  const selection = current.state.selection
  let pos: number
  let node: PMNode | null
  if (selection instanceof CellSelection) {
    pos = selection.$headCell.pos
    node = selection.$headCell.nodeAfter
  } else {
    const head = selection.$head
    let cellDepth = 0
    for (let depth = head.depth; depth > 0; depth--) {
      const role = (head.node(depth).type.spec as { tableRole?: string }).tableRole
      if (role === 'cell' || role === 'header_cell') {
        cellDepth = depth
        break
      }
    }
    if (!cellDepth) return null
    pos = head.before(cellDepth)
    node = head.node(cellDepth)
  }
  if (!node) return null
  const dom = current.view.nodeDOM(pos)
  if (!(dom instanceof HTMLTableCellElement)) return null

  let previous: HTMLTableCellElement | null = null
  let row: number | null = null
  try {
    const $cell = current.state.doc.resolve(pos)
    const table = $cell.node(-1)
    if ((table.type.spec as { tableRole?: string }).tableRole === 'table') {
      const tableStart = $cell.start(-1)
      const map = TableMap.get(table)
      const rect = map.findCell(pos - tableStart)
      row = rect.top
      if (rect.left > 0) {
        const previousPos = tableStart + map.map[rect.top * map.width + rect.left - 1]
        const previousDom = current.view.nodeDOM(previousPos)
        if (previousDom instanceof HTMLTableCellElement) previous = previousDom
      }
    }
  } catch {
    // A table can be replaced between the selection update and this measurement.
  }
  if (!previous && dom.previousElementSibling instanceof HTMLTableCellElement) {
    previous = dom.previousElementSibling
  }
  if (row == null) {
    const table = dom.closest('table')
    if (table) row = Array.from(table.rows).findIndex((candidate) => candidate.contains(dom))
  }
  return { pos, dom, previous, row }
}

let tableCellInsertFrame = 0
const TABLE_CELL_INSERT_GAP = 4

function tableCellControlHasFocus(): boolean {
  const active = document.activeElement
  if (!(active instanceof Element)) return false
  if (active.closest('.block-cursor-hint--cell')) return true
  if (tableCellInsertTarget.value && active.closest('.block-insert-trigger')) return true
  if (tableCellBlockMenuOpen.value &&
    active.closest('.block-cursor-menu, .table-tools-style')) return true
  return false
}

function onTableCellControlBlur(): void {
  window.setTimeout(() => {
    if (tableCellControlHasFocus() || insertMenuOpen.value || tableCellBlockMenuOpen.value) return
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
  }, 0)
}

/**
 * Places the insert button against the caret's cell. When there is a cell to its left,
 * the button lives in that previous cell's right edge, so the editing cell stays clear.
 */
function refreshTableCellInsertTarget(): void {
  const current = editor.value
  const root = editorRoot.value
  if (insertMenuOpen.value || tableCellBlockMenuOpen.value) return
  const controlFocused = tableCellControlHasFocus()
  if (
    !current ||
    !root ||
    !blockCursorEditingAllowed(current) ||
    (!current.view.hasFocus() && !controlFocused)
  ) {
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    return
  }
  const selection = current.state.selection
  if (selection instanceof CellSelection) {
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    return
  }
  let location = cellBlockForSelection(current.state)
  if (!location) {
    // A selection covering several blocks in one cell still shows the left entry for the
    // block under the head (PRD §2.4); conversions apply to that head block only.
    const headBlock = cellBlockLocationAt(current.state.doc, selection.head)
    const anchorBlock = cellBlockLocationAt(current.state.doc, selection.from)
    if (headBlock && anchorBlock && headBlock.cellPos === anchorBlock.cellPos) location = headBlock
  }
  if (
    !location ||
    location.serial ||
    !location.type ||
    location.type === 'codeBlock'
  ) {
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    return
  }
  const cell = selectedTableCell(current)
  if (!cell) {
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    return
  }
  const block = insertBlockAt(current.state.doc, selection.head) ??
    insertBlockAt(current.state.doc, cell.pos + 1)
  if (!block || block.cellStart == null) {
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    return
  }

  const rootRect = root.getBoundingClientRect()
  const cellRect = cell.dom.getBoundingClientRect()
  const table = cell.dom.closest<HTMLTableElement>('table')
  const visible = table ? visibleTableRect(table) : null
  if (
    cellRect.width <= 0 ||
    cellRect.height <= 0 ||
    !visible ||
    cellRect.bottom <= visible.top ||
    cellRect.top >= visible.bottom ||
    cellRect.right <= visible.left ||
    cellRect.left >= visible.right
  ) {
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    return
  }

  let left =
    cellRect.left - rootRect.left - INSERT_BUTTON_SIZE - TABLE_CELL_INSERT_GAP
  let cellRow: number | null = null
  if (cell.previous) {
    const previousRect = cell.previous.getBoundingClientRect()
    const minLeft = previousRect.left - rootRect.left + 1
    const maxLeft = previousRect.right - rootRect.left - INSERT_BUTTON_SIZE - 1
    left = Math.max(minLeft, Math.min(left, Math.max(minLeft, maxLeft)))
  } else {
    const table = cell.dom.closest<HTMLTableElement>('table')
    const frame = table?.closest<HTMLElement>('.tableWrapper') ?? table
    const frameRect = frame?.getBoundingClientRect()
    if (frameRect) {
      const dotLeft =
        frameRect.left - rootRect.left - TABLE_INSERT_DOT_OFFSET - TABLE_INSERT_DOT_SIZE / 2
      left = dotLeft - TABLE_CELL_INSERT_GAP - INSERT_BUTTON_SIZE
      const dotRight = dotLeft + TABLE_INSERT_DOT_SIZE
      if (cell.row != null && left < dotRight && left + INSERT_BUTTON_SIZE > dotLeft) {
        cellRow = cell.row
      }
    }
  }

  const caretPos = selection.head
  let lineTop = cellRect.top
  let lineBottom = cellRect.top + INSERT_BUTTON_SIZE
  try {
    const line = current.view.coordsAtPos(caretPos)
    lineTop = line.top
    lineBottom = line.bottom
  } catch {
    // Keep the cell-based fallback while the view is between renders.
  }
  const lineHeight = Math.max(INSERT_BUTTON_SIZE, lineBottom - lineTop)
  const minTop = cellRect.top - rootRect.top + 1
  const maxTop = cellRect.bottom - rootRect.top - INSERT_BUTTON_SIZE - 1
  const top = Math.max(
    minTop,
    Math.min(
      lineTop - rootRect.top + (lineHeight - INSERT_BUTTON_SIZE) / 2,
      Math.max(minTop, maxTop),
    ),
  )
  const safeTop = rootRect.top + top
  const safeLeft = rootRect.left + left
  const empty = !blockHasContent(location.node)
  if (empty && location.type !== 'horizontalRule') {
    tableCellBlockHint.value = null
    tableCellInsertTarget.value = {
      top,
      left,
      menuTop: Math.min(rootRect.height - 8, top + INSERT_BUTTON_SIZE + 4),
      menuLeft: Math.max(0, Math.min(
        left + INSERT_BUTTON_SIZE + 6,
        rootRect.width - INSERT_MENU_WIDTH - 8,
      )),
      start: block.start,
      end: block.start + block.node.nodeSize,
      empty: true,
      safeTop: safeTop - 12,
      safeBottom: safeTop + INSERT_BUTTON_SIZE + 12,
      safeLeft: safeLeft - 12,
      safeRight: safeLeft + INSERT_BUTTON_SIZE + 12,
      cellRow,
      inTableCell: true,
      isNormalBlock: false,
    }
    return
  }
  const conversion = cellBlockConversionState(location.node)
  if (!conversion) {
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    return
  }
  tableCellInsertTarget.value = null
  tableCellBlockHint.value = {
    top,
    left,
    cellRow,
    blockPos: location.blockPos,
    node: location.node,
    type: location.type,
    conversion,
  }
}

function scheduleRefreshTableCellInsertTarget(): void {
  if (tableCellInsertFrame) return
  tableCellInsertFrame = requestAnimationFrame(() => {
    tableCellInsertFrame = 0
    refreshTableCellInsertTarget()
  })
}

function openTableCellInsertMenu(): void {
  if (!tableCellInsertTarget.value) return
  insertTarget.value = tableCellInsertTarget.value
  openInsertMenu()
}

const TABLE_CELL_BLOCK_HINT_SIZE = 26

function tableCellBlockMenuPlacement(): { top: number; left: number } | null {
  const current = editor.value
  const root = editorRoot.value
  const hint = tableCellBlockHint.value
  if (!current || !root || !hint) return null
  const dom = current.view.nodeDOM(hint.blockPos)
  const anchor = dom instanceof HTMLElement
    ? dom
    : selectedTableCell(current)?.dom ?? null
  if (!anchor) return null
  const viewport = tableViewportRect(anchor)
  if (!viewport) return null
  const rootRect = root.getBoundingClientRect()
  const rect = untransformedRect(anchor)
  const menuHeight = tableCellBlockMenuRef.value?.panel?.offsetHeight ?? 320
  const placement = placeBlockCursorMenu({
    capsule: {
      top: hint.top,
      left: hint.left,
      width: TABLE_CELL_BLOCK_HINT_SIZE,
      height: TABLE_CELL_BLOCK_HINT_SIZE,
    },
    block: {
      top: rect.top - rootRect.top,
      left: rect.left - rootRect.left,
      width: rect.width,
      height: rect.height,
    },
    menuWidth: BLOCK_CURSOR_MENU_WIDTH,
    menuHeight,
    viewport: {
      top: viewport.top - rootRect.top,
      left: viewport.left - rootRect.left,
      right: viewport.right - rootRect.left,
      bottom: viewport.bottom - rootRect.top,
    },
    edgePadding: 8,
    gap: BLOCK_CURSOR_MENU_GAP,
  })
  return { top: placement.top, left: placement.left }
}

function closeTableCellBlockMenu(restoreFocus = false): void {
  if (tableCellBlockMenuOpen.value) tableCellBlockMenuOpen.value = false
  tableCellBlockMenuPos.value = null
  tableCellBlockMenuAnchor.value = null
  tableCellBlockMenuAutofocus.value = false
  detachTableCellBlockMenuListeners()
  if (restoreFocus) {
    const current = editor.value
    if (current && blockCursorEditingAllowed(current)) {
      current.view.focus()
      editorFocused.value = current.view.hasFocus()
      refreshBlockCursorLayout()
      scheduleRefreshTableCellInsertTarget()
    }
  }
}

function openTableCellBlockMenu(autofocus: boolean): void {
  const current = editor.value
  const hint = tableCellBlockHint.value
  if (!current || !blockCursorEditingAllowed(current) || !hint || tableCellBlockMenuOpen.value) return
  if (tableBlockMenuOpen.value) closeTableBlockMenu(false)
  if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
  if (insertMenuOpen.value) closeInsertMenu()
  tableCellBlockMenuPos.value = hint.blockPos
  tableCellBlockMenuAutofocus.value = autofocus
  const anchor = tableCellBlockMenuPlacement()
  if (!anchor) {
    tableCellBlockMenuPos.value = null
    return
  }
  tableCellBlockMenuAnchor.value = anchor
  tableCellBlockMenuOpen.value = true
  attachTableCellBlockMenuListeners()
  void nextTick(() => {
    if (!tableCellBlockMenuOpen.value) return
    const next = tableCellBlockMenuPlacement()
    if (next) tableCellBlockMenuAnchor.value = next
    else closeTableCellBlockMenu(false)
  })
}

function onTableCellBlockMenuOutsidePointerDown(event: PointerEvent): void {
  if (!tableCellBlockMenuOpen.value) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.block-cursor-menu, .block-cursor-hint--cell')) return
  closeTableCellBlockMenu(false)
}

function onTableCellBlockMenuEscape(event: KeyboardEvent): void {
  if (!tableCellBlockMenuOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  closeTableCellBlockMenu(true)
}

function attachTableCellBlockMenuListeners(): void {
  window.addEventListener('pointerdown', onTableCellBlockMenuOutsidePointerDown, true)
  window.addEventListener('keydown', onTableCellBlockMenuEscape, true)
}

function detachTableCellBlockMenuListeners(): void {
  window.removeEventListener('pointerdown', onTableCellBlockMenuOutsidePointerDown, true)
  window.removeEventListener('keydown', onTableCellBlockMenuEscape, true)
}

function chooseTableCellBlockConversion(target: CellBlockType): void {
  const current = editor.value
  const position = tableCellBlockMenuPos.value
  if (!current || position == null || !blockCursorEditingAllowed(current)) return
  const transaction = convertCellBlockTransaction(current.state, position, target)
  closeTableCellBlockMenu(false)
  if (transaction) current.view.dispatch(transaction)
  current.view.focus()
  editorFocused.value = current.view.hasFocus()
  refreshBlockCursorLayout()
  scheduleRefreshTableCellInsertTarget()
}

function setTableCellBlockStyle(target: CellBlockType): void {
  const current = editor.value
  if (!current || !blockCursorEditingAllowed(current)) return
  const state = current.state
  if (state.selection instanceof CellSelection) {
    const result = convertSelectedCellBlocksTransaction(state, target)
    if (result.transaction) current.view.dispatch(result.transaction)
    current.view.focus()
    editorFocused.value = current.view.hasFocus()
    refreshBlockCursorLayout()
    scheduleRefreshTableCellInsertTarget()
    scheduleRefreshTableBlockMenuAnchor()
    return
  }
  const style = cellTextBlockStyleForSelection(state)
  if (!style || !style.available) {
    focusTableToolbarEditor()
    return
  }
  const location = cellBlockForSelection(state)
  if (!location || location.serial) {
    focusTableToolbarEditor()
    return
  }
  const transaction = convertCellBlockTransaction(state, location.blockPos, target)
  if (transaction) current.view.dispatch(transaction)
  current.view.focus()
  editorFocused.value = current.view.hasFocus()
  refreshBlockCursorLayout()
  scheduleRefreshTableCellInsertTarget()
  scheduleRefreshTableBlockMenuAnchor()
}

function focusTableToolbarEditor(): void {
  const current = editor.value
  if (!current || !blockCursorEditingAllowed(current)) return
  current.view.focus()
  editorFocused.value = current.view.hasFocus()
  refreshBlockCursorLayout()
}

function cancelHideInsertTarget(): void {
  clearTimeout(insertHideTimer)
  insertHideTimer = undefined
}

function scheduleHideInsertTarget(): void {
  cancelHideInsertTarget()
  insertHideTimer = setTimeout(() => {
    insertHideTimer = undefined
    if (!insertMenuOpen.value) {
      insertTarget.value = null
      refreshBlockCursorLayout()
    }
  }, 320)
}

function onWindowPointerMove(event: PointerEvent): void {
  const target = insertTarget.value
  if (!target || insertMenuOpen.value) return
  const element = event.target instanceof Element ? event.target : null
  if (element?.closest('.doc-body, .block-insert-trigger, .block-insert-panel')) {
    cancelHideInsertTarget()
    return
  }
  const inLeftRail =
    event.clientX >= target.safeLeft &&
    event.clientX <= target.safeRight &&
    event.clientY >= target.safeTop &&
    event.clientY <= target.safeBottom
  if (inLeftRail) cancelHideInsertTarget()
  else scheduleHideInsertTarget()
}

interface TableInsertHandle {
  key: string
  kind: 'row' | 'column'
  index: number
  /** The edge dots insert after the last row/column instead of before the target. */
  placement?: 'after'
  top: number
  left: number
  cell: HTMLTableCellElement
  line: TableInsertFrame
}

interface TableInsertFrame {
  top: number
  left: number
  width: number
  height: number
}

interface TableInsertRailTrack {
  kind: 'row' | 'column'
  index: number
  rail: TableInsertFrame
  band: TableInsertFrame
  cells: HTMLTableCellElement[]
}

const tableInsertHandles = shallowRef<TableInsertHandle[]>([])
/** A first-column block button occupies the gutter where that row's insert dot lives. */
const visibleTableInsertHandles = computed(() => {
  const row = tableCellInsertTarget.value?.cellRow ?? tableCellBlockHint.value?.cellRow ?? null
  return row == null
    ? tableInsertHandles.value
    : tableInsertHandles.value.filter((handle) =>
      handle.kind !== 'row' || handle.index !== row || handle.placement === 'after',
    )
})
const tableInsertHoveredKey = ref<string | null>(null)
const hoveredTableInsertHandle = computed(() =>
  tableInsertHandles.value.find((handle) => handle.key === tableInsertHoveredKey.value) ?? null,
)
const hoveredTableInsertGuide = computed<{ kind: 'row' | 'column'; line: TableInsertFrame } | null>(() => {
  const handle = hoveredTableInsertHandle.value
  return handle ? { kind: handle.kind, line: handle.line } : null
})
const tableInsertClipStyle = shallowRef<TableInsertFrame | null>(null)
const tableInsertTopShadowStyle = shallowRef<TableInsertFrame | null>(null)
const tableInsertRailTrack = shallowRef<TableInsertRailTrack | null>(null)
const tableDragHandleStyle = shallowRef<{ top: number; left: number } | null>(null)
const tableDragDropLine = shallowRef<{ top: number; left: number; width: number } | null>(null)
const tableDragLiftStyle = shallowRef<{ top: number; left: number; width: number; height: number } | null>(null)
const tableDragLiftGhost = ref<HTMLElement>()
const tableDragActive = ref(false)
let tableInsertTable: HTMLTableElement | null = null
let tableHandleHideTimer: ReturnType<typeof setTimeout> | undefined
let tableHandleFrame = 0
let tableHandleResizeObserver: ResizeObserver | undefined
let tablePointerX = 0
let tablePointerY = 0

type BlockDragKind = 'table' | 'code' | 'board' | 'divider'

interface BlockDragHandle {
  top: number
  left: number
  element: Element
  kind: BlockDragKind
}

interface TopLevelBlock {
  from: number
  node: PMNode
  dom: Element
}

const BLOCK_DRAG_TYPES: Record<BlockDragKind, string> = {
  table: 'table',
  code: 'codeBlock',
  board: 'board',
  divider: 'horizontalRule',
}
const BLOCK_DRAG_LABELS: Record<BlockDragKind, string> = {
  table: '表格',
  code: '代码块',
  board: '画板',
  divider: '分割线',
}

const tableDragHandleElement = shallowRef<HTMLTableElement | null>(null)
const genericBlockDragHandle = shallowRef<BlockDragHandle | null>(null)
const activeBlockDragHandle = computed<BlockDragHandle | null>(() => {
  const element = tableDragHandleElement.value
  if (tableDragHandleStyle.value && element) {
    return {
      top: tableDragHandleStyle.value.top,
      left: tableDragHandleStyle.value.left,
      element,
      kind: 'table',
    }
  }
  return genericBlockDragHandle.value
})
const activeBlockDragHandleTitle = computed(() => {
  const handle = activeBlockDragHandle.value
  if (!handle) return ''
  return handle.kind === 'table'
    ? '点击打开表格菜单，拖动移动表格'
    : `拖动${BLOCK_DRAG_LABELS[handle.kind]}`
})
let blockHandleHideTimer: ReturnType<typeof setTimeout> | undefined
let blockHandleFrame = 0

interface BlockDrag {
  view: Editor['view']
  kind: BlockDragKind | 'normal'
  from: number
  to: number
  element: Element
  startX: number
  startY: number
  pointerX: number
  pointerY: number
  pointerId: number
  moved: boolean
  drop: { pos: number; insert: number } | null
  /** The lifted frame captured at pointer-down, before it starts following the cursor. */
  lift: (TableInsertFrame & { rootTop: number; rootLeft: number }) | null
}
let blockDrag: BlockDrag | null = null
/** Suppresses the synthetic click that follows a handled pointer gesture on the table handle. */
let suppressTableHandleClick = false

function cancelHideTableInsertHandles(): void {
  clearTimeout(tableHandleHideTimer)
  tableHandleHideTimer = undefined
}

function hideTableInsertHandles(): void {
  cancelHideTableInsertHandles()
  tableHandleResizeObserver?.disconnect()
  tableHandleResizeObserver = undefined
  tableInsertTable = null
  tableInsertClipStyle.value = null
  tableInsertTopShadowStyle.value = null
  tableInsertRailTrack.value = null
  tableDragHandleStyle.value = null
  tableDragHandleElement.value = null
  tableDragDropLine.value = null
  tableDragLiftStyle.value = null
  clearTableDragGhost()
  tableInsertHoveredKey.value = null
  tableInsertHandles.value = []
  tableBlockMenuAnchor.value = null
  tableBlockMenuTargetPos.value = null
  if (tableBlockMenuOpen.value) closeTableBlockMenu(false)
}

/** Column widths and the editor width can change without another pointer event. */
function observeTableInsertLayout(table: HTMLTableElement): void {
  tableHandleResizeObserver?.disconnect()
  if (typeof ResizeObserver === 'undefined') return
  tableHandleResizeObserver = new ResizeObserver(scheduleRefreshTableInsertHandles)
  tableHandleResizeObserver.observe(table)
  const frame = table.closest<HTMLElement>('.tableWrapper')
  if (frame) tableHandleResizeObserver.observe(frame)
  // A column can change width while the table keeps its total width. Watching only the
  // table would leave the dots on the previous cell boundaries in that case.
  for (const cell of table.querySelectorAll<HTMLTableCellElement>('th, td')) {
    tableHandleResizeObserver.observe(cell)
  }
}

function scheduleHideTableInsertHandles(): void {
  if (blockDrag || columnRailDrag) return
  cancelHideTableInsertHandles()
  tableHandleHideTimer = setTimeout(hideTableInsertHandles, 180)
}

/** Keeps the controls alive in the gap between the table and its floating dots. */
function nearTableInsertControls(event: PointerEvent, table: HTMLTableElement): boolean {
  const wrapper = table.closest<HTMLElement>('.tableWrapper') ?? table
  const rect = wrapper.getBoundingClientRect()
  return (
    event.clientX >= rect.left - TABLE_INSERT_HOVER_REACH &&
    event.clientX <= rect.right + TABLE_INSERT_SHADOW_SIZE &&
    event.clientY >= rect.top - TABLE_INSERT_HOVER_REACH &&
    event.clientY <= rect.bottom + TABLE_INSERT_SHADOW_SIZE
  )
}

/** Locates the table whose gutter is under the pointer, even before its controls exist. */
function tableInsertTableAt(event: PointerEvent): HTMLTableElement | null {
  const root = editorRoot.value
  if (!root) return null
  let nearest: HTMLTableElement | null = null
  let nearestDistance = Infinity
  for (const table of root.querySelectorAll<HTMLTableElement>('.doc-body table:not(.table-drag-ghost)')) {
    if (!table.isConnected) continue
    const wrapper = table.closest<HTMLElement>('.tableWrapper') ?? table
    const rect = wrapper.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) continue
    if (
      event.clientX < rect.left - TABLE_INSERT_HOVER_REACH ||
      event.clientX > rect.right + TABLE_INSERT_SHADOW_SIZE ||
      event.clientY < rect.top - TABLE_INSERT_HOVER_REACH ||
      event.clientY > rect.bottom + TABLE_INSERT_SHADOW_SIZE
    ) continue
    const dx = event.clientX < rect.left
      ? rect.left - event.clientX
      : event.clientX > rect.right
        ? event.clientX - rect.right
        : 0
    const dy = event.clientY < rect.top
      ? rect.top - event.clientY
      : event.clientY > rect.bottom
        ? event.clientY - rect.bottom
        : 0
    const distance = dx * dx + dy * dy
    if (distance < nearestDistance) {
      nearest = table
      nearestDistance = distance
    }
  }
  return nearest
}

/** Re-anchors to the table currently under the last known pointer position. */
function tableInsertTableUnderPointer(): HTMLTableElement | null {
  return tableInsertTableAt({ clientX: tablePointerX, clientY: tablePointerY } as PointerEvent)
}

function onTableInsertDotLeave(event: PointerEvent, handle: TableInsertHandle): void {
  deactivateTableInsertHandle(handle)
  if (tableInsertTable && nearTableInsertControls(event, tableInsertTable)) return
  scheduleHideTableInsertHandles()
}

function activateTableInsertHandle(handle: TableInsertHandle): void {
  tableInsertHoveredKey.value = handle.key
  cancelHideTableInsertHandles()
}

function deactivateTableInsertHandle(handle: TableInsertHandle): void {
  if (tableInsertHoveredKey.value === handle.key) tableInsertHoveredKey.value = null
}

function tableInsertRailAt(event: PointerEvent, kind: 'row' | 'column'): TableInsertRailTrack | null {
  const table = tableInsertTable
  if (!table || !table.isConnected) return null
  const frame = table.closest<HTMLElement>('.tableWrapper') ?? table
  const frameRect = frame.getBoundingClientRect()
  const visible = visibleTableRect(table, { frame })
  if (!visible) return null
  const clipLeft = frameRect.left - TABLE_INSERT_SHADOW_SIZE
  const clipTop = frameRect.top - TABLE_INSERT_SHADOW_SIZE
  const visibleLeft = visible.left
  const visibleRight = visible.right
  const visibleTop = visible.top
  const visibleBottom = visible.bottom

  if (kind === 'column') {
    const firstRow = table.rows.item(0)
    if (!firstRow) return null
    const cells = Array.from(firstRow.cells)
    let target: HTMLTableCellElement | null = null
    let nearest = Infinity
    for (const cell of cells) {
      const rect = cell.getBoundingClientRect()
      const distance = event.clientX < rect.left
        ? rect.left - event.clientX
        : event.clientX > rect.right
          ? event.clientX - rect.right
          : 0
      if (distance < nearest) {
        nearest = distance
        target = cell
      }
    }
    if (!target) return null
    const rect = target.getBoundingClientRect()
    const left = Math.max(rect.left, visibleLeft)
    const right = Math.min(rect.right, visibleRight)
    if (right <= left) return null
    const selectedCells: HTMLTableCellElement[] = []
    for (let index = 0; index < table.rows.length; index++) {
      const row = table.rows.item(index)
      if (!row) continue
      for (const cell of Array.from(row.cells)) {
        const cellRect = cell.getBoundingClientRect()
        if (cellRect.right > left + 0.5 && cellRect.left < right - 0.5) {
          selectedCells.push(cell)
          break
        }
      }
    }
    return {
      kind,
      index: cells.indexOf(target),
      rail: {
        top: 0,
        left: left - clipLeft,
        width: right - left,
        height: TABLE_INSERT_SHADOW_SIZE,
      },
      band: {
        top: visibleTop - clipTop,
        left: left - clipLeft,
        width: right - left,
        height: visibleBottom - visibleTop,
      },
      cells: selectedCells,
    }
  }

  const rows = Array.from(table.rows)
  let target: HTMLTableRowElement | null = null
  let nearest = Infinity
  for (const row of rows) {
    const rect = row.getBoundingClientRect()
    const distance = event.clientY < rect.top
      ? rect.top - event.clientY
      : event.clientY > rect.bottom
        ? event.clientY - rect.bottom
        : 0
    if (distance < nearest) {
      nearest = distance
      target = row
    }
  }
  if (!target) return null
  const rect = target.getBoundingClientRect()
  const top = Math.max(rect.top, visibleTop)
  const bottom = Math.min(rect.bottom, visibleBottom)
  if (bottom <= top) return null
  return {
    kind,
    index: rows.indexOf(target),
    rail: {
      top: top - clipTop,
      left: 0,
      width: TABLE_INSERT_SHADOW_SIZE,
      height: bottom - top,
    },
    band: {
      top: top - clipTop,
      left: visibleLeft - clipLeft,
      width: visibleRight - visibleLeft,
      height: bottom - top,
    },
    cells: Array.from(target.cells),
  }
}

function updateTableInsertRailTrack(event: PointerEvent, kind: 'row' | 'column'): void {
  cancelHideTableInsertHandles()
  tableInsertRailTrack.value = tableInsertRailAt(event, kind)
}

function onTableInsertRailLeave(): void {
  tableInsertRailTrack.value = null
}

function tableCellOuterPos(view: Editor['view'], cell: HTMLTableCellElement): number | null {
  try {
    const pos = view.posAtDOM(cell, 0) - 1
    return pos >= 0 ? pos : null
  } catch {
    return null
  }
}

function tableRowAtY(table: HTMLTableElement, clientY: number): HTMLTableRowElement | null {
  let best: HTMLTableRowElement | null = null
  let bestDistance = Infinity
  for (let index = 0; index < table.rows.length; index++) {
    const row = table.rows.item(index)
    if (!row) continue
    const rect = row.getBoundingClientRect()
    const distance = clientY < rect.top
      ? rect.top - clientY
      : clientY > rect.bottom
        ? clientY - rect.bottom
        : 0
    if (distance < bestDistance) {
      bestDistance = distance
      best = row
    }
  }
  return best
}

function tableColumnCellAt(table: HTMLTableElement, clientX: number, rowIndex: number): HTMLTableCellElement | null {
  if (table.rows.length === 0) return null
  const row = table.rows.item(Math.max(0, Math.min(rowIndex, table.rows.length - 1)))
  if (!row) return null
  let best: HTMLTableCellElement | null = null
  let bestDistance = Infinity
  for (const cell of Array.from(row.cells)) {
    const rect = cell.getBoundingClientRect()
    if (rect.width <= 0) continue
    const distance = clientX < rect.left
      ? rect.left - clientX
      : clientX > rect.right
        ? clientX - rect.right
        : 0
    if (distance < bestDistance) {
      bestDistance = distance
      best = cell
    }
  }
  return best
}

function selectTableRailCells(view: Editor['view'], anchor: number, head: number): void {
  try {
    const selection = CellSelection.create(view.state.doc, anchor, head)
    if (!view.state.selection.eq(selection)) {
      view.dispatch(view.state.tr.setSelection(selection))
    }
    holdNativeSelectionSync(view)
    view.focus()
  } catch {
    // The table can be replaced by a collaborative update while the rail is pressed.
  }
}

interface ColumnRailDrag {
  view: Editor['view']
  table: HTMLTableElement
  anchorPos: number
  headPos: number
  pointerId: number
}
let columnRailDrag: ColumnRailDrag | null = null

function onColumnRailPointerMove(event: PointerEvent): void {
  const drag = columnRailDrag
  if (!drag || event.pointerId !== drag.pointerId) return
  const bottomCell = tableColumnCellAt(drag.table, event.clientX, drag.table.rows.length - 1)
  if (!bottomCell) return
  const headPos = tableCellOuterPos(drag.view, bottomCell)
  if (headPos == null || headPos === drag.headPos) return
  drag.headPos = headPos
  clearNativeSelection(drag.view)
  selectTableRailCells(drag.view, drag.anchorPos, headPos)
  event.preventDefault()
  event.stopPropagation()
}

function onColumnRailPointerEnd(event: PointerEvent): void {
  const drag = columnRailDrag
  if (!drag || event.pointerId !== drag.pointerId) return
  endColumnRailDrag()
}

function endColumnRailDrag(): void {
  const drag = columnRailDrag
  columnRailDrag = null
  const win = drag?.view.dom.ownerDocument.defaultView ?? window
  win.removeEventListener('pointermove', onColumnRailPointerMove, true)
  win.removeEventListener('pointerup', onColumnRailPointerEnd, true)
  win.removeEventListener('pointercancel', onColumnRailPointerEnd, true)
}

/** Clicking a row rail selects the whole row; the column rail starts a column drag. */
function selectTableInsertRailTrack(kind: 'row' | 'column', event: PointerEvent): void {
  const current = editor.value
  const table = tableInsertTable
  if (!bodyEditable.value || !current || !table || !table.isConnected) return
  if (kind === 'row') {
    const row = tableRowAtY(table, event.clientY)
    if (!row) return
    const cells = Array.from(row.cells)
    const first = cells[0]
    const last = cells[cells.length - 1]
    if (!first || !last) return
    const anchor = tableCellOuterPos(current.view, first)
    const head = tableCellOuterPos(current.view, last)
    if (anchor == null || head == null) return
    clearCellRangeMemory()
    selectTableRailCells(current.view, anchor, head)
    return
  }
  const topCell = tableColumnCellAt(table, event.clientX, 0)
  const bottomCell = tableColumnCellAt(table, event.clientX, table.rows.length - 1)
  if (!topCell || !bottomCell) return
  const anchorPos = tableCellOuterPos(current.view, topCell)
  const headPos = tableCellOuterPos(current.view, bottomCell)
  if (anchorPos == null || headPos == null) return
  endColumnRailDrag()
  columnRailDrag = {
    view: current.view,
    table,
    anchorPos,
    headPos,
    pointerId: event.pointerId,
  }
  clearCellRangeMemory()
  selectTableRailCells(current.view, anchorPos, headPos)
  clearNativeSelection(current.view)
  const win = current.view.dom.ownerDocument.defaultView ?? window
  win.addEventListener('pointermove', onColumnRailPointerMove, true)
  win.addEventListener('pointerup', onColumnRailPointerEnd, true)
  win.addEventListener('pointercancel', onColumnRailPointerEnd, true)
}

/** Recomputes the row and column affordances from the table's rendered geometry. */
function refreshTableInsertHandles(): void {
  if (blockMoveAnimation) return
  const current = editor.value
  const root = editorRoot.value
  const table = tableInsertTable
  if (!bodyEditable.value || !current || !root || !table || !table.isConnected || !current.view.dom.contains(table)) {
    hideTableInsertHandles()
    return
  }
  const rootRect = root.getBoundingClientRect()
  const tableRect = table.getBoundingClientRect()
  if (tableRect.height <= 0 || tableRect.width <= 0) {
    hideTableInsertHandles()
    return
  }
  const frame = table.closest<HTMLElement>('.tableWrapper') ?? table
  const frameRect = frame.getBoundingClientRect()
  const viewport = tableViewportRect(table)
  const visible = visibleTableRect(table, { frame, tableRect: rectLike(tableRect) })
  if (!viewport || !visible) {
    tableInsertHandles.value = []
    tableInsertClipStyle.value = null
    tableInsertTopShadowStyle.value = null
    tableDragHandleStyle.value = null
    tableDragHandleElement.value = null
    tableInsertRailTrack.value = null
    tableInsertHoveredKey.value = null
    refreshTableBlockMenuAnchor()
    return
  }
  const viewportTop = viewport.top
  const viewportBottom = viewport.bottom
  tableInsertClipStyle.value = {
    top: frameRect.top - rootRect.top - TABLE_INSERT_SHADOW_SIZE,
    left: frameRect.left - rootRect.left - TABLE_INSERT_SHADOW_SIZE,
    width: frameRect.width + TABLE_INSERT_SHADOW_SIZE,
    height: frameRect.height + TABLE_INSERT_SHADOW_SIZE,
  }
  // Only tables that are direct children of the document can be reordered between
  // top-level blocks. Nested tables keep their insert dots but do not get a drag button.
  const minHandleTop = viewportTop - rootRect.top + 4
  tableDragHandleStyle.value = tableBlockPosition(current.view, table) == null
    ? null
    : {
        top: Math.max(minHandleTop, visible.top - rootRect.top - TABLE_DRAG_HANDLE_OFFSET),
        left:
          visible.left -
          rootRect.left -
          TABLE_DRAG_HANDLE_RIGHT -
          TABLE_DRAG_HANDLE_WIDTH,
      }
  tableDragHandleElement.value = tableDragHandleStyle.value ? table : null
  const visibleLeft = visible.left
  const visibleRight = visible.right
  const visibleTop = visible.top
  const visibleBottom = visible.bottom
  const dotHalf = TABLE_INSERT_DOT_SIZE / 2
  const firstRow = table.rows.item(0)
  const legacySticky = table.getAttribute('data-sticky-header')
  const firstRowSticky = firstRow?.getAttribute('data-sticky-row') === 'true' ||
    legacySticky === 'row' || legacySticky === 'both'
  const columnRailTop = Math.max(frameRect.top - TABLE_INSERT_SHADOW_SIZE, viewportTop)
  // The top dots stay on the shadow rail and remain pinned with it while the table scrolls.
  const columnCenter = Math.max(
    columnRailTop + TABLE_INSERT_SHADOW_SIZE - TABLE_INSERT_DOT_OFFSET,
    viewportTop + dotHalf,
  )
  const columnsVisible =
    columnCenter >= viewportTop &&
    columnCenter <= viewportBottom
  const minRowBoundary = Math.max(visibleTop, viewportTop + dotHalf)
  const maxRowBoundary = Math.min(visibleBottom, viewportBottom - dotHalf)
  // Both rails start after the corner square, leaving the top-left intersection empty.
  tableInsertTopShadowStyle.value = {
    top: Math.max(0, columnRailTop - (frameRect.top - TABLE_INSERT_SHADOW_SIZE)),
    left: visibleLeft - frameRect.left + TABLE_INSERT_SHADOW_SIZE,
    width: Math.max(0, visibleRight - visibleLeft),
    height: TABLE_INSERT_SHADOW_SIZE,
  }
  const handles: TableInsertHandle[] = []
  if (firstRow && columnsVisible) {
    const firstDataCell = Array.from(firstRow.cells)
      .find((cell) => !cell.classList.contains('table-serial-cell')) ?? null
    for (let index = 0; index < firstRow.cells.length; index++) {
      const cell = firstRow.cells.item(index)
      if (!cell) continue
      const insertionCell = cell.classList.contains('table-serial-cell') ? firstDataCell : cell
      if (!insertionCell) continue
      const rect = cell.getBoundingClientRect()
      if (rect.right <= frameRect.left || rect.left >= frameRect.right) continue
      if (rect.left < visibleLeft || rect.left > visibleRight) continue
      handles.push({
        key: `column-${index}`,
        kind: 'column',
        index,
        top: columnCenter - rootRect.top,
        left: rect.left - rootRect.left,
        cell: insertionCell,
        line: {
          top: visibleTop - rootRect.top,
          left: rect.left - rootRect.left - 1,
          width: 2,
          height: Math.max(0, visibleBottom - visibleTop),
        },
      })
    }
    const lastCell = firstRow.cells.item(firstRow.cells.length - 1)
    if (lastCell) {
      const right = lastCell.getBoundingClientRect().right
      if (right >= visibleLeft && right <= visibleRight) {
        handles.push({
          key: 'column-end',
          kind: 'column',
          index: firstRow.cells.length - 1,
          placement: 'after',
          top: columnCenter - rootRect.top,
          left: right - rootRect.left,
          cell: lastCell,
          line: {
            top: visibleTop - rootRect.top,
            left: right - rootRect.left - 1,
            width: 2,
            height: Math.max(0, visibleBottom - visibleTop),
          },
        })
      }
    }
  }
  for (let index = 0; index < table.rows.length; index++) {
    const row = table.rows.item(index)
    const cell = row && Array.from(row.cells)
      .find((candidate) => !candidate.classList.contains('table-serial-cell'))
    if (!row || !cell) continue
    const rect = index === 0 && firstRowSticky
      ? cell.getBoundingClientRect()
      : row.getBoundingClientRect()
    if (rect.bottom <= visibleTop || rect.top >= visibleBottom) continue
    // Left dots mark the horizontal cell boundaries, not the middle of each row.
    const boundary = rect.top
    if (boundary < minRowBoundary || boundary > maxRowBoundary) continue
    handles.push({
      key: `row-${index}`,
      kind: 'row',
      index,
      top: boundary - rootRect.top,
      left: frameRect.left - rootRect.left - TABLE_INSERT_DOT_OFFSET,
      cell,
      line: {
        top: boundary - rootRect.top - 1,
        left: visibleLeft - rootRect.left,
        width: Math.max(0, visibleRight - visibleLeft),
        height: 2,
      },
    })
  }
  const lastRow = table.rows.item(table.rows.length - 1)
  const lastRowCell = lastRow && Array.from(lastRow.cells)
    .find((cell) => !cell.classList.contains('table-serial-cell'))
  if (lastRow && lastRowCell) {
    const bottom = lastRow.getBoundingClientRect().bottom
    if (bottom >= visibleTop && bottom <= visibleBottom) {
      handles.push({
        key: 'row-end',
        kind: 'row',
        index: table.rows.length - 1,
        placement: 'after',
        top: bottom - rootRect.top,
        left: frameRect.left - rootRect.left - TABLE_INSERT_DOT_OFFSET,
        cell: lastRowCell,
        line: {
          top: bottom - rootRect.top - 1,
          left: visibleLeft - rootRect.left,
          width: Math.max(0, visibleRight - visibleLeft),
          height: 2,
        },
      })
    }
  }
  tableInsertHandles.value = handles
  refreshTableBlockMenuAnchor()
}

function scheduleRefreshTableInsertHandles(): void {
  if (!tableInsertTable || tableHandleFrame) return
  tableHandleFrame = requestAnimationFrame(() => {
    tableHandleFrame = 0
    refreshTableInsertHandles()
  })
}

/** Top-level document position of the table whose DOM node is `table`. */
function tableBlockPosition(view: Editor['view'], table: HTMLTableElement): number | null {
  try {
    const $pos = view.state.doc.resolve(view.posAtDOM(table, 0))
    for (let depth = $pos.depth; depth > 0; depth--) {
      if ($pos.node(depth).type.name !== 'table') continue
      // Reordering is defined between document blocks; a table inside a cell or a
      // blockquote must not be extracted to the top of the page by this handle.
      return depth === 1 ? $pos.before(1) : null
    }
  } catch {
    // The table can be replaced while a collaborative update is arriving.
  }
  return null
}

/** The rendered wrapper for a block that can be dragged from its gutter. */
function blockDragWrapper(element: Element, kind: BlockDragKind): Element | null {
  if (kind === 'table') return element.closest('table')
  if (kind === 'code') return element.closest('.kb-code-block')
  if (kind === 'board') return element.closest('.board-block')
  return element.closest('hr')
}

/**
 * Resolves the block only when the hovered node is a direct child of the document.
 * Blocks nested in a table cell, a quote or a list do not get a drag handle, so they
 * cannot be extracted out of their container by a stray drag.
 */
function topLevelBlockFor(
  view: Editor['view'],
  element: Element,
  kind: BlockDragKind,
): TopLevelBlock | null {
  const doc = view.state.doc
  const type = BLOCK_DRAG_TYPES[kind]
  let offset = 0
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index)
    if (node.type.name === type) {
      const dom = view.nodeDOM(offset)
      if (dom instanceof Element && (dom === element || dom.contains(element))) {
        return { from: offset, node, dom }
      }
    }
    offset += node.nodeSize
  }
  return null
}

function blockDragHandleFor(block: TopLevelBlock, kind: BlockDragKind): BlockDragHandle | null {
  const root = editorRoot.value
  if (!root) return null
  const rect = block.dom.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  const rootRect = root.getBoundingClientRect()
  const top = kind === 'divider'
    ? rect.top - rootRect.top - TABLE_DRAG_HANDLE_HEIGHT / 2
    : rect.top - rootRect.top - TABLE_DRAG_HANDLE_HEIGHT
  return {
    top: Math.max(0, top),
    left: rect.left - rootRect.left - TABLE_DRAG_HANDLE_RIGHT - TABLE_DRAG_HANDLE_WIDTH,
    element: block.dom,
    kind,
  }
}

function cancelHideBlockDragHandle(): void {
  clearTimeout(blockHandleHideTimer)
  blockHandleHideTimer = undefined
}

function scheduleHideBlockDragHandle(): void {
  if (blockDrag) return
  cancelHideBlockDragHandle()
  blockHandleHideTimer = setTimeout(() => {
    blockHandleHideTimer = undefined
    if (!blockDrag) genericBlockDragHandle.value = null
  }, 200)
}

/** Keeps the handle on the block while the document scrolls under a stationary pointer. */
function refreshBlockDragHandle(): void {
  const handle = genericBlockDragHandle.value
  const current = editor.value
  if (!handle || !current || blockDrag) return
  if (!handle.element.isConnected) {
    genericBlockDragHandle.value = null
    return
  }
  const block = topLevelBlockFor(current.view, handle.element, handle.kind)
  if (!block) {
    genericBlockDragHandle.value = null
    return
  }
  const rect = block.dom.getBoundingClientRect()
  const scroller = editorRoot.value?.closest<HTMLElement>('.page-scroll')
  if (scroller) {
    const viewport = scroller.getBoundingClientRect()
    if (rect.bottom <= viewport.top || rect.top >= viewport.bottom) {
      genericBlockDragHandle.value = null
      return
    }
  }
  genericBlockDragHandle.value = blockDragHandleFor(block, handle.kind)
}

function scheduleRefreshBlockDragHandle(): void {
  if (blockHandleFrame) return
  blockHandleFrame = requestAnimationFrame(() => {
    blockHandleFrame = 0
    refreshBlockDragHandle()
  })
}

function updateBlockDragHandle(event: PointerEvent): void {
  if (!bodyEditable.value || !editor.value || !editorRoot.value || blockDrag) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.block-drag-handle')) {
    cancelHideBlockDragHandle()
    return
  }
  // Tables use their own gutter controls, including the table-shaped drag button.
  if (target?.closest('table, .tableWrapper')) {
    cancelHideBlockDragHandle()
    genericBlockDragHandle.value = null
    return
  }
  const kind: BlockDragKind | null = target?.closest('.kb-code-block')
    ? 'code'
    : target?.closest('.board-block')
      ? 'board'
      : target?.closest('hr')
        ? 'divider'
        : null
  if (!target || !kind) {
    const current = genericBlockDragHandle.value
    if (current?.element.isConnected) {
      const rect = current.element.getBoundingClientRect()
      // A slack band lets the pointer cross the gap between the block and its handle.
      if (
        event.clientX >= rect.left - TABLE_DRAG_HANDLE_WIDTH - 24 &&
        event.clientX <= rect.left + 16 &&
        event.clientY >= rect.top - TABLE_DRAG_HANDLE_HEIGHT - 8 &&
        event.clientY <= rect.bottom + 8
      ) {
        cancelHideBlockDragHandle()
        return
      }
    }
    scheduleHideBlockDragHandle()
    return
  }
  const wrapper = blockDragWrapper(target, kind)
  if (!wrapper) {
    scheduleHideBlockDragHandle()
    return
  }
  const block = topLevelBlockFor(editor.value.view, wrapper, kind)
  const next = block ? blockDragHandleFor(block, kind) : null
  if (!next) {
    scheduleHideBlockDragHandle()
    return
  }
  cancelHideBlockDragHandle()
  genericBlockDragHandle.value = next
}

/**
 * Maps the pointer to the nearest top-level block boundary. The pointer's vertical
 * position decides the line; its horizontal position is irrelevant, so the table can be
 * dropped while dragging in the page gutter.
 */
function blockDropTarget(
  view: Editor['view'],
  clientX: number,
  clientY: number,
  from: number,
  to: number,
): { drop: { pos: number; insert: number }; line: { top: number; left: number; width: number } } | null {
  const root = editorRoot.value
  if (!root) return null
  const scope = view.dom.closest<HTMLElement>('.page-scroll')
  if (scope) {
    const scopeRect = scope.getBoundingClientRect()
    if (
      clientX < scopeRect.left - 48 ||
      clientX > scopeRect.right + 48 ||
      clientY < scopeRect.top - 48 ||
      clientY > scopeRect.bottom + 48
    ) return null
  }
  const rootRect = root.getBoundingClientRect()
  const doc = view.state.doc
  let offset = 0
  let lastRect: DOMRect | null = null
  let pos: number | null = null
  let rect: DOMRect | null = null
  let after = false
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index)
    const dom = view.nodeDOM(offset)
    const blockRect = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null
    if (blockRect && blockRect.height > 0) {
      lastRect = blockRect
      if (clientY < blockRect.top) {
        pos = offset
        rect = blockRect
        break
      }
      if (clientY <= blockRect.bottom) {
        after = clientY >= blockRect.top + blockRect.height / 2
        pos = after ? offset + node.nodeSize : offset
        rect = blockRect
        break
      }
    }
    offset += node.nodeSize
  }
  if (pos == null && lastRect) {
    pos = doc.content.size
    rect = lastRect
    after = true
  }
  if (pos == null || !rect) return null
  const insert = pos > from ? pos - (to - from) : pos
  if (insert < 0 || insert > doc.content.size - (to - from)) return null
  return {
    drop: { pos, insert },
    line: {
      top: (after ? rect.bottom : rect.top) - rootRect.top - 1,
      left: rect.left - rootRect.left,
      width: rect.width,
    },
  }
}

function normalBlockDropBlocked(
  view: Editor['view'],
  clientX: number,
  clientY: number,
): boolean {
  const target = document.elementFromPoint(clientX, clientY)
  if (!(target instanceof Element) || !view.dom.contains(target)) return false
  return !!target.closest('td, th, blockquote')
}

function startBlockDrag(event: PointerEvent): void {
  if (blockDrag || !bodyEditable.value) return
  cancelBlockMoveAnimation()
  const current = editor.value
  const handle = activeBlockDragHandle.value
  if (!current || !handle || !handle.element.isConnected) return
  const block = topLevelBlockFor(current.view, handle.element, handle.kind)
  if (!block) return
  cancelHideTableInsertHandles()
  cancelHideBlockDragHandle()
  if (handle.kind === 'table') cancelTableBlockMenuHoverOpen()
  blockDrag = {
    view: current.view,
    kind: handle.kind,
    from: block.from,
    to: block.from + block.node.nodeSize,
    element: block.dom,
    startX: event.clientX,
    startY: event.clientY,
    pointerX: event.clientX,
    pointerY: event.clientY,
    pointerId: event.pointerId,
    moved: false,
    drop: null,
    lift: null,
  }
  // A table handle doubles as a menu button, so its pickup highlight waits until the
  // pointer actually travels past the drag threshold.
  if (blockDrag.kind !== 'table') setBlockDragHighlight(blockDrag, true)
  window.addEventListener('pointermove', onBlockDragMove, true)
  window.addEventListener('pointerup', onBlockDragEnd, true)
  window.addEventListener('pointercancel', onBlockDragCancel, true)
  window.addEventListener('keydown', onBlockDragKey, true)
  event.preventDefault()
}

function onBlockDragHandlePointerEnter(): void {
  cancelHideBlockDragHandle()
  if (activeBlockDragHandle.value?.kind === 'table') scheduleTableBlockMenuHoverOpen()
}

function onBlockDragHandlePointerLeave(): void {
  cancelTableBlockMenuHoverOpen()
  scheduleHideBlockDragHandle()
}

function onBlockDragHandleKeyDown(event: KeyboardEvent): void {
  const handle = activeBlockDragHandle.value
  if (!handle || handle.kind !== 'table') return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat) return
  toggleTableBlockMenuFromHandle()
}

function onBlockDragHandleClick(event: MouseEvent): void {
  const handle = activeBlockDragHandle.value
  if (!handle || handle.kind !== 'table') return
  if (suppressTableHandleClick) {
    suppressTableHandleClick = false
    event.preventDefault()
    return
  }
  // Assistive technology can dispatch a click with detail 0 and no pointer gesture.
  if (event.detail === 0) toggleTableBlockMenuFromHandle()
}

/** A static copy of the table for the lifted preview, with editing affordances removed. */
function buildTableDragGhost(host: HTMLElement, table: HTMLTableElement): void {
  const clone = table.cloneNode(true) as HTMLTableElement
  clone.classList.remove('table-drag-highlight')
  clone.classList.add('table-drag-ghost')
  clone.removeAttribute('contenteditable')
  clone.removeAttribute('data-sticky-row')
  clone.removeAttribute('data-sticky-column')
  clone.removeAttribute('data-sticky-header')
  clone.style.removeProperty('--table-sticky-top')
  clone.querySelectorAll('[contenteditable]').forEach((node) => node.removeAttribute('contenteditable'))
  // Keep SVG fragment ids for mermaid output, but do not shadow page element ids.
  clone.querySelectorAll('[id]').forEach((node) => {
    if (!node.closest('svg')) node.removeAttribute('id')
  })
  clone.querySelectorAll('[data-sticky-row], [data-sticky-column], [data-sticky-header]').forEach((node) => {
    node.removeAttribute('data-sticky-row')
    node.removeAttribute('data-sticky-column')
    node.removeAttribute('data-sticky-header')
  })
  clone.querySelectorAll<HTMLElement>('[style*="--table-sticky-top"]').forEach((node) => {
    node.style.removeProperty('--table-sticky-top')
  })
  clone.querySelectorAll('.selectedCell').forEach((node) => node.classList.remove('selectedCell'))
  clone.querySelectorAll('.ProseMirror-selectednode').forEach((node) => node.classList.remove('ProseMirror-selectednode'))
  host.replaceChildren(clone)
}

function clearTableDragGhost(): void {
  tableDragLiftGhost.value?.replaceChildren()
}

/**
 * The table gets a small pickup transform while highlighted. Measuring its plain layout
 * rect keeps the ghost aligned with the table instead of inheriting that offset.
 */
function untransformedRect(element: HTMLElement): { top: number; left: number; right: number; bottom: number; width: number; height: number } {
  const rect = element.getBoundingClientRect()
  let x = 0
  let y = 0
  try {
    const transform = getComputedStyle(element).transform
    if (transform && transform !== 'none') {
      const matrix = new DOMMatrixReadOnly(transform)
      x = matrix.m41
      y = matrix.m42
    }
  } catch {
    // A missing or unparsable transform is equivalent to no offset.
  }
  return {
    top: rect.top - y,
    left: rect.left - x,
    right: rect.right - x,
    bottom: rect.bottom - y,
    width: rect.width,
    height: rect.height,
  }
}

function updateTableDragLift(drag: BlockDrag, table: HTMLTableElement): void {
  const root = editorRoot.value
  if (!root || !table.isConnected) {
    tableDragLiftStyle.value = null
    clearTableDragGhost()
    drag.lift = null
    return
  }
  // Before the drag threshold, keep the frame attached to the table (including while
  // the page scrolls under a held pointer). Once dragging starts, it follows the cursor.
  if (!drag.lift || !drag.moved) {
    const rootRect = root.getBoundingClientRect()
    const tableRect = untransformedRect(table)
    const visible = visibleTableRect(table, { tableRect: rectLike(tableRect) })
    if (!visible) {
      tableDragLiftStyle.value = null
      clearTableDragGhost()
      return
    }
    const top = visible.top
    const left = visible.left
    const right = visible.right
    const bottom = visible.bottom
    drag.lift = {
      top: top - rootRect.top,
      left: left - rootRect.left,
      width: right - left + 8,
      height: bottom - top + 8,
      rootTop: rootRect.top,
      rootLeft: rootRect.left,
    }
    const ghost = tableDragLiftGhost.value
    if (ghost) {
      if (!ghost.firstElementChild) buildTableDragGhost(ghost, table)
      // The clone shows the part of the table currently visible inside its wrapper.
      ghost.style.left = `${4 - (left - tableRect.left)}px`
      ghost.style.top = `${4 - (top - tableRect.top)}px`
    }
    if (!drag.moved) {
      tableDragLiftStyle.value = {
        top: drag.lift.top,
        left: drag.lift.left,
        width: drag.lift.width,
        height: drag.lift.height,
      }
      return
    }
  }
  const rootRect = root.getBoundingClientRect()
  const dx = drag.pointerX - drag.startX
  const dy = drag.pointerY - drag.startY
  tableDragLiftStyle.value = {
    top: drag.lift.top + dy + (drag.lift.rootTop - rootRect.top),
    left: drag.lift.left + dx + (drag.lift.rootLeft - rootRect.left),
    width: drag.lift.width,
    height: drag.lift.height,
  }
}

function setBlockDragHighlight(drag: BlockDrag, active: boolean): void {
  if (drag.kind !== 'table') {
    tableDragLiftStyle.value = null
    clearTableDragGhost()
    return
  }
  const table = drag.element instanceof HTMLTableElement
    ? drag.element
    : drag.element.querySelector<HTMLTableElement>('table')
  table?.classList.toggle('table-drag-highlight', active)
  if (active && table) updateTableDragLift(drag, table)
  else {
    tableDragLiftStyle.value = null
    clearTableDragGhost()
  }
}

function onBlockDragMove(event: PointerEvent): void {
  const drag = blockDrag
  if (!drag || event.pointerId !== drag.pointerId) return
  drag.pointerX = event.clientX
  drag.pointerY = event.clientY
  if (!drag.moved) {
    if (Math.abs(event.clientX - drag.startX) < 4 && Math.abs(event.clientY - drag.startY) < 4) return
    drag.moved = true
    tableDragActive.value = true
    editorRoot.value?.classList.add('block-drag-active')
    if (drag.kind === 'table') {
      cancelTableBlockMenuHoverOpen()
      closeTableBlockMenu(false)
    }
  }
  event.preventDefault()
  const scroller = drag.view.dom.closest<HTMLElement>('.page-scroll')
  if (scroller) {
    const rect = scroller.getBoundingClientRect()
    if (event.clientY < rect.top + 56) scroller.scrollTop -= 14
    else if (event.clientY > rect.bottom - 56) scroller.scrollTop += 14
  }
  setBlockDragHighlight(drag, true)
  const node = drag.view.state.doc.nodeAt(drag.from)
  const target = node && drag.from + node.nodeSize === drag.to &&
    !(drag.kind === 'normal' && normalBlockDropBlocked(drag.view, event.clientX, event.clientY))
    ? blockDropTarget(drag.view, event.clientX, event.clientY, drag.from, drag.to)
    : null
  if (!target || target.drop.insert === drag.from) {
    drag.drop = null
    tableDragDropLine.value = null
    return
  }
  drag.drop = target.drop
  tableDragDropLine.value = target.line
}

function onBlockDragEnd(event: PointerEvent): void {
  const drag = blockDrag
  if (!drag || event.pointerId !== drag.pointerId) return
  event.preventDefault()
  if (drag.kind === 'normal') {
    finishBlockDrag(true)
    return
  }
  const outcome = resolveBlockHandleGesture({
    kind: drag.kind,
    moved: drag.moved,
    button: event.button,
  })
  if (drag.kind === 'table') {
    suppressTableHandleClick = true
    window.setTimeout(() => { suppressTableHandleClick = false }, 0)
  }
  finishBlockDrag(true)
  if (outcome === 'toggle-menu') toggleTableBlockMenuFromHandle()
}

function onBlockDragCancel(): void {
  finishBlockDrag(false)
}

function onBlockDragKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !blockDrag) return
  event.preventDefault()
  finishBlockDrag(false)
}

let blockMoveAnimation: {
  element: HTMLElement
  timeout: number
  transition: string
  transform: string
} | null = null

function cancelBlockMoveAnimation(): void {
  const animation = blockMoveAnimation
  if (!animation) return
  blockMoveAnimation = null
  window.clearTimeout(animation.timeout)
  animation.element.style.transition = animation.transition
  animation.element.style.transform = animation.transform
}

/**
 * Settles a block into its new document position. The lifted table is removed on drop,
 * so the real block starts at the ghost's last screen position and glides into the final
 * layout slot instead of popping there.
 */
function animateBlockMove(view: Editor['view'], position: number, from: DOMRect): void {
  const dom = view.nodeDOM(position)
  if (!(dom instanceof HTMLElement)) return
  const to = dom.getBoundingClientRect()
  const dx = from.left - to.left
  const dy = from.top - to.top
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
  cancelBlockMoveAnimation()
  const animation = {
    element: dom,
    timeout: 0,
    transition: dom.style.transition,
    transform: dom.style.transform,
  }
  dom.style.transition = 'none'
  dom.style.transform = `translate(${dx}px, ${dy}px)`
  // Commit the starting frame before the easing begins.
  void dom.offsetWidth
  animation.timeout = window.setTimeout(() => {
    if (blockMoveAnimation !== animation) return
    blockMoveAnimation = null
    dom.style.transition = animation.transition
    dom.style.transform = animation.transform
  }, 300)
  blockMoveAnimation = animation
  requestAnimationFrame(() => {
    if (blockMoveAnimation !== animation) return
    dom.style.transition = 'transform 240ms cubic-bezier(0.22, 0.9, 0.28, 1)'
    dom.style.transform = 'translate(0px, 0px)'
  })
}

function finishBlockDrag(commit: boolean): void {
  const drag = blockDrag
  blockDrag = null
  blockCursorDragPos.value = null
  window.removeEventListener('pointermove', onBlockDragMove, true)
  window.removeEventListener('pointerup', onBlockDragEnd, true)
  window.removeEventListener('pointercancel', onBlockDragCancel, true)
  window.removeEventListener('keydown', onBlockDragKey, true)
  // Capture the lifted position before the ghost is torn down; this is where the real
  // block should begin its settle animation.
  const from = drag && commit && drag.moved && drag.drop && drag.drop.insert !== drag.from
    ? drag.kind === 'table'
      ? tableDragLiftGhost.value?.querySelector('table')?.getBoundingClientRect() ??
        drag.element.getBoundingClientRect()
      : drag.element.getBoundingClientRect()
    : null
  if (drag) setBlockDragHighlight(drag, false)
  tableDragLiftStyle.value = null
  clearTableDragGhost()
  tableDragActive.value = false
  tableDragDropLine.value = null
  editorRoot.value?.classList.remove('block-drag-active')
  if (!drag) {
    refreshBlockCursorLayout()
    return
  }
  if (!commit || !drag.moved || !drag.drop) {
    if (drag.kind === 'normal') restoreBlockCursorHoverAtPoint(drag.view, drag.pointerX, drag.pointerY)
    refreshBlockCursorLayout()
    return
  }
  const { view } = drag
  const node = view.state.doc.nodeAt(drag.from)
  if (!node || drag.from + node.nodeSize !== drag.to) {
    if (drag.kind === 'normal') restoreBlockCursorHoverAtPoint(view, drag.pointerX, drag.pointerY)
    refreshBlockCursorLayout()
    return
  }
  const insert = drag.drop.insert
  if (insert === drag.from) {
    if (drag.kind === 'normal') restoreBlockCursorHoverAtPoint(view, drag.pointerX, drag.pointerY)
    refreshBlockCursorLayout()
    return
  }
  if (drag.kind === 'normal') {
    blockCursorHoverPos.value = null
    blockCursorFocusPos.value = null
    const transaction = moveTopLevelBlockTransaction(view.state, drag.from, drag.to, insert)
    if (!transaction) {
      restoreBlockCursorHoverAtPoint(view, drag.pointerX, drag.pointerY)
      refreshBlockCursorLayout()
      return
    }
    view.dispatch(transaction)
    blockCursorHoverPos.value = insert
    refreshBlockCursorLayout()
  } else {
    view.dispatch(view.state.tr.delete(drag.from, drag.to).insert(insert, node))
  }
  if (from) animateBlockMove(view, insert, from)
  // The block is a new DOM node after the move; re-adopt it so its gutter controls
  // reappear in place instead of staying hidden until the next pointer move. While the
  // settle animation runs, measuring would use the transformed table, so wait it out.
  if (from) hideTableInsertHandles()
  const adoptMovedBlock = () => {
    if (!view.dom.isConnected) return
    const dom = view.nodeDOM(insert)
    if (!(dom instanceof Element)) return
    if (drag.kind === 'table') {
      const table = dom instanceof HTMLTableElement
        ? dom
        : dom.querySelector<HTMLTableElement>('table')
      if (!table || !table.isConnected) return
      tableInsertTable = table
      observeTableInsertLayout(table)
      refreshTableInsertHandles()
      return
    }
    if (drag.kind === 'normal') {
      refreshBlockCursorLayout()
      return
    }
    const block = topLevelBlockFor(view, dom, drag.kind)
    genericBlockDragHandle.value = block ? blockDragHandleFor(block, drag.kind) : null
  }
  if (from) window.setTimeout(adoptMovedBlock, 320)
  else requestAnimationFrame(adoptMovedBlock)
}

interface BlockCursorGeometry {
  target: TopLevelNormalBlock
  dom: HTMLElement
  capsule: { top: number; left: number; width: number; height: number }
  block: { top: number; left: number; width: number; height: number }
}

interface BlockCursorMenuAnchor {
  top: number
  left: number
}

interface BlockClipboardPayload {
  html: string
  text: string
}

const BLOCK_CURSOR_HINT_WIDTH = 42
const BLOCK_CURSOR_HINT_HEIGHT = 26
const BLOCK_CURSOR_HINT_GAP = 8
const BLOCK_CURSOR_MENU_WIDTH = 288
const BLOCK_CURSOR_MENU_ESTIMATED_HEIGHT = 260
const BLOCK_CURSOR_MENU_GAP = 6
const blockCursorHoverPos = ref<number | null>(null)
const blockCursorFocusPos = ref<number | null>(null)
const blockCursorDragPos = ref<number | null>(null)
const blockCursorMenuOpen = ref(false)
const blockCursorMenuTargetPos = ref<number | null>(null)
const blockCursorMenuAnchor = shallowRef<BlockCursorMenuAnchor | null>(null)
const blockCursorMenuAutofocus = ref(false)
const blockCursorMenuRef = ref<InstanceType<typeof BlockCursorMenu>>()
const blockCursorGeometry = shallowRef<BlockCursorGeometry | null>(null)
const blockCursorCopied = ref(false)
const editorFocused = ref(false)
let blockCursorHoverClearTimer: ReturnType<typeof setTimeout> | undefined
let blockCursorCopiedTimer = 0
let blockCursorResizeObserver: ResizeObserver | undefined

function blockCursorEditingAllowed(current: Editor | null | undefined = editor.value): boolean {
  return !!current &&
    !current.isDestroyed &&
    props.editable &&
    bodyEditable.value &&
    documentEditable.value &&
    current.isEditable &&
    openBoardId.value == null &&
    !collabReset &&
    !collabResetEditingBlocked.value
}

const canShowBlockCursor = computed(() => blockCursorEditingAllowed())

const blockCursorActiveTarget = computed<TopLevelNormalBlock | null>(() => {
  void editorRevision.value
  const current = editor.value
  if (!current || !canShowBlockCursor.value) return null
  const selection = current.state.selection
  const selectionRange = { from: selection.from, to: selection.to }
  const selectionState = selectionBlockState(current.state.doc, selection.from, selection.to)
  const insertMenuPos = insertMenuOpen.value && insertMenuTarget.value?.isNormalBlock
    ? normalBlockAtPosition(current.state.doc, insertMenuTarget.value.start)?.pos ?? null
    : null
  const lockedPos = blockCursorDragPos.value ??
    (blockCursorMenuOpen.value ? blockCursorMenuTargetPos.value : null) ??
    insertMenuPos
  return resolveBlockCursorTarget(current.state.doc, {
    lockedPos,
    hoveredPos: blockCursorHoverPos.value ?? blockCursorFocusPos.value,
    selection: selectionState.multiBlock || editorFocused.value ? selectionRange : null,
  })
})

const blockCursorConversion = computed<BlockConversionState | null>(() => {
  void editorRevision.value
  const current = editor.value
  const position = blockCursorMenuTargetPos.value
  if (!current || current.isDestroyed || !blockCursorMenuOpen.value || position == null) return null
  const target = normalBlockAtPosition(current.state.doc, position)
  return target ? blockConversionState(target.node) : null
})

const blockCursorDragging = computed(() =>
  tableDragActive.value && blockCursorDragPos.value != null,
)

function setBlockCursorHighlight(position: number | null): void {
  const current = editor.value
  if (!current || current.isDestroyed || blockCursorHighlightKey.getState(current.state) === position) return
  current.view.dispatch(
    current.state.tr
      .setMeta(blockCursorHighlightKey, position)
      .setMeta('addToHistory', false),
  )
}

function clearBlockCursorGeometry(): void {
  blockCursorGeometry.value = null
  setBlockCursorHighlight(null)
}

function clearNormalInsertTarget(): void {
  if (normalInsertTarget.value) normalInsertTarget.value = null
}

function closeNormalInsertMenu(): void {
  if (insertMenuOpen.value && insertMenuTarget.value?.isNormalBlock) closeInsertMenu()
}

function refreshBlockCursorLayout(): void {
  const current = editor.value
  const root = editorRoot.value
  if (!current || !root || !blockCursorEditingAllowed(current)) {
    clearNormalInsertTarget()
    if (insertMenuOpen.value) closeInsertMenu()
    clearBlockCursorGeometry()
    if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
    return
  }
  const target = blockCursorActiveTarget.value
  if (!target) {
    clearNormalInsertTarget()
    closeNormalInsertMenu()
    clearBlockCursorGeometry()
    if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
    return
  }
  if (!blockHasContent(target.node)) {
    clearBlockCursorGeometry()
    if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
    const next = buildInsertTargetForBlock(current, root, {
      start: target.pos,
      node: target.node,
      cellStart: null,
    })
    normalInsertTarget.value = next
    if (!next) {
      closeNormalInsertMenu()
    } else if (insertMenuOpen.value && insertMenuTarget.value?.isNormalBlock) {
      if (insertMenuTarget.value.start === target.pos) insertMenuTarget.value = next
      else closeInsertMenu()
    }
    return
  }
  clearNormalInsertTarget()
  closeNormalInsertMenu()
  const dom = current.view.nodeDOM(target.pos)
  if (!(dom instanceof HTMLElement) || !dom.isConnected) {
    clearBlockCursorGeometry()
    if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
    return
  }
  const viewport = tableViewportRect(dom)
  const rect = untransformedRect(dom)
  if (
    !viewport ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.bottom <= viewport.top ||
    rect.top >= viewport.bottom ||
    rect.right <= viewport.left ||
    rect.left >= viewport.right
  ) {
    clearBlockCursorGeometry()
    if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
    return
  }
  const rootRect = root.getBoundingClientRect()
  const block = {
    top: rect.top - rootRect.top,
    left: rect.left - rootRect.left,
    width: rect.width,
    height: rect.height,
  }
  blockCursorGeometry.value = {
    target,
    dom,
    block,
    capsule: {
      top: block.top,
      left: block.left - BLOCK_CURSOR_HINT_GAP - BLOCK_CURSOR_HINT_WIDTH,
      width: BLOCK_CURSOR_HINT_WIDTH,
      height: BLOCK_CURSOR_HINT_HEIGHT,
    },
  }
  setBlockCursorHighlight(target.pos)
  if (blockCursorMenuOpen.value) refreshBlockCursorMenuAnchor()
}

function blockCursorMenuElementHeight(): number {
  return blockCursorMenuRef.value?.panel?.offsetHeight ?? BLOCK_CURSOR_MENU_ESTIMATED_HEIGHT
}

function computeBlockCursorMenuAnchor(menuHeight: number): BlockCursorMenuAnchor | null {
  const root = editorRoot.value
  const geometry = blockCursorGeometry.value
  if (!root || !geometry) return null
  const viewport = tableViewportRect(geometry.dom)
  if (!viewport) return null
  const rootRect = root.getBoundingClientRect()
  const placement = placeBlockCursorMenu({
    capsule: geometry.capsule,
    block: geometry.block,
    menuWidth: BLOCK_CURSOR_MENU_WIDTH,
    menuHeight,
    viewport: {
      top: viewport.top - rootRect.top,
      left: viewport.left - rootRect.left,
      right: viewport.right - rootRect.left,
      bottom: viewport.bottom - rootRect.top,
    },
    edgePadding: 8,
    gap: BLOCK_CURSOR_MENU_GAP,
  })
  return { top: placement.top, left: placement.left }
}

function refreshBlockCursorMenuAnchor(): void {
  if (!blockCursorMenuOpen.value) {
    blockCursorMenuAnchor.value = null
    return
  }
  const anchor = computeBlockCursorMenuAnchor(blockCursorMenuElementHeight())
  if (!anchor) {
    closeBlockCursorMenu(false)
    return
  }
  blockCursorMenuAnchor.value = anchor
}

function onBlockCursorMenuOutsidePointerDown(event: PointerEvent): void {
  if (!blockCursorMenuOpen.value) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.block-cursor-menu, .block-cursor-hint')) return
  cancelBlockCursorHoverClear()
  blockCursorHoverPos.value = null
  blockCursorFocusPos.value = null
  closeBlockCursorMenu(true)
  refreshBlockCursorLayout()
}

function onBlockCursorMenuEscape(event: KeyboardEvent): void {
  if (!blockCursorMenuOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  closeBlockCursorMenu(true)
}

function attachBlockCursorMenuListeners(): void {
  window.addEventListener('pointerdown', onBlockCursorMenuOutsidePointerDown, true)
  window.addEventListener('keydown', onBlockCursorMenuEscape, true)
}

function detachBlockCursorMenuListeners(): void {
  window.removeEventListener('pointerdown', onBlockCursorMenuOutsidePointerDown, true)
  window.removeEventListener('keydown', onBlockCursorMenuEscape, true)
}

function openBlockCursorMenu(autofocus: boolean): void {
  const current = editor.value
  if (!blockCursorEditingAllowed(current) || !current) return
  if (!blockCursorGeometry.value) refreshBlockCursorLayout()
  const geometry = blockCursorGeometry.value
  if (!geometry) return
  const target = normalBlockAtPosition(current.state.doc, geometry.target.pos)
  if (!target) return
  if (tableBlockMenuOpen.value) closeTableBlockMenu(false)
  blockCursorMenuTargetPos.value = target.pos
  blockCursorMenuAutofocus.value = autofocus
  const anchor = computeBlockCursorMenuAnchor(BLOCK_CURSOR_MENU_ESTIMATED_HEIGHT)
  if (!anchor) {
    blockCursorMenuTargetPos.value = null
    return
  }
  blockCursorMenuAnchor.value = anchor
  blockCursorMenuOpen.value = true
  attachBlockCursorMenuListeners()
  void nextTick(() => {
    if (!blockCursorMenuOpen.value) return
    refreshBlockCursorMenuAnchor()
  })
}

function closeBlockCursorMenu(restoreFocus = false): void {
  if (!blockCursorMenuOpen.value) {
    blockCursorMenuTargetPos.value = null
    blockCursorMenuAnchor.value = null
    return
  }
  blockCursorMenuOpen.value = false
  blockCursorMenuTargetPos.value = null
  blockCursorMenuAnchor.value = null
  blockCursorMenuAutofocus.value = false
  blockCursorFocusPos.value = null
  detachBlockCursorMenuListeners()
  if (restoreFocus) {
    const current = editor.value
    if (current && blockCursorEditingAllowed(current)) {
      current.view.focus()
      editorFocused.value = current.view.hasFocus()
      refreshBlockCursorLayout()
    }
  }
}

function toggleBlockCursorMenu(): void {
  if (blockCursorMenuOpen.value) {
    closeBlockCursorMenu(true)
    return
  }
  openBlockCursorMenu(true)
}

function onBlockCursorControlFocus(): void {
  const geometry = blockCursorGeometry.value
  if (!geometry) return
  blockCursorFocusPos.value = geometry.target.pos
  refreshBlockCursorLayout()
}

function onBlockCursorControlBlur(): void {
  window.setTimeout(() => {
    if (blockCursorMenuOpen.value) return
    const active = document.activeElement
    if (active instanceof Element && active.closest('.block-cursor-hint, .block-cursor-menu')) return
    blockCursorFocusPos.value = null
    refreshBlockCursorLayout()
  }, 0)
}

function normalBlockTargetForElement(
  current: Editor,
  element: Element,
): TopLevelNormalBlock | null {
  const doc = current.state.doc
  let offset = 0
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index)
    if (normalBlockType(node)) {
      const dom = current.view.nodeDOM(offset)
      if (dom instanceof Element && (dom === element || dom.contains(element))) {
        return normalBlockAtPosition(doc, offset)
      }
    }
    offset += node.nodeSize
  }
  return null
}

function isPointerInBlockCursorBridge(clientX: number, clientY: number): boolean {
  const geometry = blockCursorGeometry.value
  const root = editorRoot.value
  if (!geometry || !root) return false
  const rootRect = root.getBoundingClientRect()
  const capsuleLeft = rootRect.left + geometry.capsule.left
  const capsuleTop = rootRect.top + geometry.capsule.top
  const blockLeft = rootRect.left + geometry.block.left
  const blockTop = rootRect.top + geometry.block.top
  return clientX >= capsuleLeft - 6 &&
    clientX <= blockLeft + geometry.block.width + 6 &&
    clientY >= Math.min(capsuleTop, blockTop) - 6 &&
    clientY <= Math.max(capsuleTop + geometry.capsule.height, blockTop + geometry.block.height) + 6
}

function cancelBlockCursorHoverClear(): void {
  clearTimeout(blockCursorHoverClearTimer)
  blockCursorHoverClearTimer = undefined
}

function clearBlockCursorHover(): void {
  cancelBlockCursorHoverClear()
  if (blockCursorHoverPos.value == null) return
  blockCursorHoverPos.value = null
  refreshBlockCursorLayout()
}

function scheduleBlockCursorHoverClear(): void {
  cancelBlockCursorHoverClear()
  blockCursorHoverClearTimer = setTimeout(() => {
    blockCursorHoverClearTimer = undefined
    blockCursorHoverPos.value = null
    refreshBlockCursorLayout()
  }, 100)
}

function updateBlockCursorHint(event: PointerEvent | MouseEvent): void {
  if (!blockCursorEditingAllowed()) {
    clearBlockCursorHover()
    return
  }
  const targetElement = event.target instanceof Element ? event.target : null
  if (targetElement?.closest('.block-cursor-menu')) {
    cancelBlockCursorHoverClear()
    if (blockCursorHoverPos.value != null) {
      blockCursorHoverPos.value = null
      refreshBlockCursorLayout()
    }
    return
  }
  if (targetElement?.closest('.block-cursor-hint')) {
    cancelBlockCursorHoverClear()
    const geometry = blockCursorGeometry.value
    if (geometry) blockCursorHoverPos.value = geometry.target.pos
    refreshBlockCursorLayout()
    return
  }
  if (targetElement?.closest('.block-insert-trigger')) {
    cancelBlockCursorHoverClear()
    return
  }
  const current = editor.value
  if (current && targetElement?.closest('.doc-body')) {
    const target = normalBlockTargetForElement(current, targetElement)
    if (target) {
      cancelBlockCursorHoverClear()
      blockCursorHoverPos.value = target.pos
      refreshBlockCursorLayout()
      return
    }
  }
  if (isPointerInBlockCursorBridge(event.clientX, event.clientY)) {
    cancelBlockCursorHoverClear()
    refreshBlockCursorLayout()
    return
  }
  clearBlockCursorHover()
}

function restoreBlockCursorHoverAtPoint(view: Editor['view'], clientX: number, clientY: number): void {
  if (!blockCursorEditingAllowed()) {
    blockCursorHoverPos.value = null
    return
  }
  const element = document.elementFromPoint(clientX, clientY)
  if (!(element instanceof Element)) {
    blockCursorHoverPos.value = null
    return
  }
  if (element.closest('.block-cursor-hint')) {
    blockCursorHoverPos.value = blockCursorGeometry.value?.target.pos ?? null
    return
  }
  const current = editor.value
  const target = current && view.dom.contains(element)
    ? normalBlockTargetForElement(current, element)
    : null
  blockCursorHoverPos.value = target?.pos ?? null
}

function startNormalBlockDrag(event: PointerEvent): void {
  if (blockDrag || !blockCursorEditingAllowed()) return
  const current = editor.value
  const geometry = blockCursorGeometry.value
  if (!current || !geometry) return
  const target = normalBlockAtPosition(current.state.doc, geometry.target.pos)
  if (!target) return
  if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
  cancelBlockMoveAnimation()
  const element = current.view.nodeDOM(target.pos)
  if (!(element instanceof Element)) return
  cancelHideTableInsertHandles()
  cancelHideBlockDragHandle()
  genericBlockDragHandle.value = null
  cancelBlockCursorHoverClear()
  blockCursorHoverPos.value = null
  blockCursorFocusPos.value = null
  blockCursorDragPos.value = target.pos
  blockDrag = {
    view: current.view,
    kind: 'normal',
    from: target.pos,
    to: target.pos + target.node.nodeSize,
    element,
    startX: event.clientX,
    startY: event.clientY,
    pointerX: event.clientX,
    pointerY: event.clientY,
    pointerId: event.pointerId,
    moved: false,
    drop: null,
    lift: null,
  }
  window.addEventListener('pointermove', onBlockDragMove, true)
  window.addEventListener('pointerup', onBlockDragEnd, true)
  window.addEventListener('pointercancel', onBlockDragCancel, true)
  window.addEventListener('keydown', onBlockDragKey, true)
  event.preventDefault()
}

function serializeBlockClipboardHtml(current: Editor, node: PMNode): string {
  const host = document.createElement('div')
  host.appendChild(DOMSerializer.fromSchema(current.state.schema).serializeNode(node))
  return host.innerHTML
}

async function writeBlockClipboardPayload(payload: BlockClipboardPayload): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([payload.text], { type: 'text/plain' }),
          'text/html': new Blob([payload.html], { type: 'text/html' }),
        })])
        return true
      } catch {
        // Fall through to the plain-text clipboard API.
      }
    }
    try {
      await navigator.clipboard.writeText(payload.text)
      return true
    } catch {
      return false
    }
  }
  return false
}

function showBlockCursorCopied(): void {
  blockCursorCopied.value = true
  clearTimeout(blockCursorCopiedTimer)
  blockCursorCopiedTimer = window.setTimeout(() => {
    blockCursorCopiedTimer = 0
    blockCursorCopied.value = false
  }, 1800)
}

function chooseBlockCursorConversion(target: CellBlockType): void {
  if (target === 'codeBlock' || target === 'horizontalRule') return
  const current = editor.value
  const position = blockCursorMenuTargetPos.value
  if (!current || position == null || !blockCursorEditingAllowed(current)) return
  const transaction = convertBlockTransaction(current.state, position, target)
  closeBlockCursorMenu(false)
  if (!transaction) {
    current.view.focus()
    editorFocused.value = current.view.hasFocus()
    refreshBlockCursorLayout()
    return
  }
  current.view.dispatch(transaction)
  current.view.focus()
  editorFocused.value = current.view.hasFocus()
  refreshBlockCursorLayout()
}

async function copyBlockCursorBlock(): Promise<void> {
  const current = editor.value
  const position = blockCursorMenuTargetPos.value
  if (!current || position == null || !blockCursorEditingAllowed(current)) return
  const target = normalBlockAtPosition(current.state.doc, position)
  if (!target) {
    closeBlockCursorMenu(false)
    return
  }
  let payload: BlockClipboardPayload
  try {
    payload = {
      html: serializeBlockClipboardHtml(current, target.node),
      text: blockClipboardText(target.node),
    }
  } catch {
    closeBlockCursorMenu(false)
    toast('复制失败', 'error')
    return
  }
  closeBlockCursorMenu(false)
  current.view.focus()
  editorFocused.value = current.view.hasFocus()
  const copied = await writeBlockClipboardPayload(payload)
  if (copied) showBlockCursorCopied()
  else toast('复制失败', 'error')
}

function removeBlockCursorBlock(): void {
  const current = editor.value
  const position = blockCursorMenuTargetPos.value
  if (!current || position == null || !blockCursorEditingAllowed(current)) return
  const transaction = deleteBlockTransaction(current.state, position)
  closeBlockCursorMenu(false)
  blockCursorHoverPos.value = null
  blockCursorFocusPos.value = null
  if (!transaction) {
    current.view.focus()
    refreshBlockCursorLayout()
    return
  }
  current.view.dispatch(transaction)
  current.view.focus()
  editorFocused.value = current.view.hasFocus()
  refreshBlockCursorLayout()
}

function mapBlockCursorStateThroughTransaction(transaction: Transaction): void {
  if (!transaction.docChanged) return
  if (tableCellBlockMenuOpen.value) closeTableCellBlockMenu(false)
  if (blockDrag) finishBlockDrag(false)
  if (insertMenuOpen.value && insertMenuTarget.value?.isNormalBlock) {
    const mapped = mapBlockCursorTargetThroughTransaction(transaction, insertMenuTarget.value.start)
    if (mapped == null) closeInsertMenu()
    else insertMenuTarget.value = { ...insertMenuTarget.value, start: mapped }
  }
  if (blockCursorMenuOpen.value && blockCursorMenuTargetPos.value != null) {
    const mapped = mapBlockCursorTargetThroughTransaction(transaction, blockCursorMenuTargetPos.value)
    if (mapped == null) closeBlockCursorMenu(false)
    else blockCursorMenuTargetPos.value = mapped
  }
  if (blockCursorHoverPos.value != null) {
    blockCursorHoverPos.value = mapBlockCursorTargetThroughTransaction(transaction, blockCursorHoverPos.value)
  }
  if (blockCursorFocusPos.value != null) {
    blockCursorFocusPos.value = mapBlockCursorTargetThroughTransaction(transaction, blockCursorFocusPos.value)
  }
  blockCursorDragPos.value = null
}

function updateTableInsertHandles(event: PointerEvent): void {
  if (blockMoveAnimation) return
  if (!props.editable || !editor.value || !editorRoot.value) {
    hideTableInsertHandles()
    return
  }
  tablePointerX = event.clientX
  tablePointerY = event.clientY
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.table-insert-dot, .block-drag-handle, .table-block-menu')) {
    cancelHideTableInsertHandles()
    return
  }
  const table = target?.closest('table') ?? tableInsertTableAt(event)
  if (!(table instanceof HTMLTableElement)) {
    if (tableInsertTable?.isConnected && nearTableInsertControls(event, tableInsertTable)) {
      cancelHideTableInsertHandles()
      return
    }
    scheduleHideTableInsertHandles()
    return
  }
  cancelHideTableInsertHandles()
  if (table !== tableInsertTable) {
    tableInsertTable = table
    observeTableInsertLayout(table)
    refreshTableInsertHandles()
  } else {
    scheduleRefreshTableInsertHandles()
  }
}

/**
 * Resolves a caret inside the cell from its DOM node. The screen-coordinate route fails
 * when the cell is clipped by the table wrapper's scroll area (for example the first
 * cell of a wide table scrolled to the right), which made the edge dots silently skip
 * the insertion.
 */
function selectTableDomCell(view: Editor['view'], cell: HTMLTableCellElement): Selection | null {
  try {
    return TextSelection.near(view.state.doc.resolve(view.posAtDOM(cell, 0)))
  } catch {
    // The table can be replaced while a collaborative update is arriving.
    return null
  }
}

function selectedTableCellElement(view: Editor['view']): HTMLTableCellElement | null {
  const selection = view.state.selection
  let node: Node | null = null
  if (selection instanceof CellSelection) {
    const dom = view.nodeDOM(selection.$anchorCell.pos)
    if (dom instanceof Element) return dom.closest<HTMLTableCellElement>('td, th')
    node = dom
  } else {
    node = view.domAtPos(selection.from).node
  }
  const element = node instanceof Element ? node : node?.parentElement
  return element?.closest<HTMLTableCellElement>('td, th') ?? null
}

/**
 * Reveals the active cell after keyboard navigation or a new row. The page owns vertical
 * scrolling; a wide table only adjusts its own scrollLeft. Sticky headers, a sticky column
 * and the floating table toolbar are reserved so the target is not merely inside the raw
 * viewport but actually readable.
 */
function revealSelectionCell(view: Editor['view']): void {
  const cell = selectedTableCellElement(view)
  if (!cell) return
  const scroller = view.dom.closest<HTMLElement>('.page-scroll')
  const table = cell.closest<HTMLTableElement>('table')
  const frame = cell.closest<HTMLElement>('.tableWrapper')
  if (!table) {
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return
  }
  const cellRect = cell.getBoundingClientRect()
  const tableRect = table.getBoundingClientRect()
  const legacySticky = table.getAttribute('data-sticky-header')
  if (scroller) {
    const viewport = scroller.getBoundingClientRect()
    let topInset = 0
    const stickyRow = table.querySelector<HTMLTableRowElement>('tr[data-sticky-row="true"]') ??
      (legacySticky === 'row' || legacySticky === 'both'
        ? table.querySelector<HTMLTableRowElement>('tbody > tr:first-child')
        : null)
    if (stickyRow && !stickyRow.contains(cell) && tableRect.top < viewport.top - 0.5) {
      const stickyHeight = stickyRow.getBoundingClientRect().height
      if (stickyHeight > 0) topInset = Math.max(topInset, stickyHeight)
    }
    if (bodyEditable.value) {
      const toolbar = editorRoot.value?.querySelector<HTMLElement>('.table-tools')
      const toolbarVisible = !!toolbar &&
        toolbar.style.visibility !== 'hidden' &&
        toolbar.getBoundingClientRect().height > 0
      const toolbarInset = (toolbarVisible && toolbar ? toolbar.getBoundingClientRect().height : 38) + 8
      if (tableRect.top < viewport.top + toolbarInset) {
        topInset = Math.max(topInset, toolbarInset)
      }
    }
    scroller.scrollTop = tableRevealScrollTop({
      rectTop: cellRect.top,
      rectBottom: cellRect.bottom,
      viewportTop: viewport.top,
      viewportBottom: viewport.bottom,
      scrollTop: scroller.scrollTop,
      maxScrollTop: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
      topInset,
    })
    updateTableStickyOffsets()
  } else {
    cell.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  if (frame) {
    const frameRect = frame.getBoundingClientRect()
    const stickyColumn = table.querySelector<HTMLTableCellElement>('th[data-sticky-column="true"], td[data-sticky-column="true"]')
    let leftInset = 0
    const legacyStickyColumn = legacySticky === 'column' || legacySticky === 'both'
    const cellIsStickyColumn = cell.matches('[data-sticky-column="true"]') ||
      (legacyStickyColumn && cell.cellIndex === 0)
    if (
      stickyColumn &&
      !cellIsStickyColumn &&
      !stickyColumn.contains(cell) &&
      tableRect.left < frameRect.left - 0.5
    ) {
      leftInset = Math.max(0, stickyColumn.getBoundingClientRect().right - frameRect.left)
    }
    frame.scrollLeft = tableRevealScrollLeft({
      rectLeft: cellRect.left,
      rectRight: cellRect.right,
      viewportLeft: frameRect.left,
      viewportRight: frameRect.right,
      scrollLeft: frame.scrollLeft,
      maxScrollLeft: Math.max(0, frame.scrollWidth - frame.clientWidth),
      leftInset,
    })
  }
}

function applyTableInsert(handle: TableInsertHandle, kind: 'row' | 'column'): boolean {
  const current = editor.value
  if (!current) return false
  const selection = selectTableDomCell(current.view, handle.cell)
  if (!selection) return false
  const targetState = current.state.apply(current.state.tr.setSelection(selection))
  const placement = handle.placement === 'after' ? 'after' : 'before'
  const target = tableInsertTarget(targetState, kind, placement)
  if (!target) return false
  let transaction = targetState.tr
  const inserted = kind === 'row'
    ? handle.placement === 'after'
      ? addRowAfter(targetState, (next) => { transaction = next })
      : addRowBefore(targetState, (next) => { transaction = next })
    : handle.placement === 'after'
      ? addColumnAfter(targetState, (next) => { transaction = next })
      : addColumnBefore(targetState, (next) => { transaction = next })
  if (inserted) {
    if (!selectTableCell(target.tablePos, target.row, target.column, transaction)) {
      const selection = current.state.selection.map(transaction.doc, transaction.mapping)
      if (selection) transaction.setSelection(selection)
    }
    current.view.dispatch(transaction)
    current.view.focus()
    revealSelectionCell(current.view)
  }
  return inserted
}

function insertTableRowOrColumn(handle: TableInsertHandle): void {
  if (!applyTableInsert(handle, handle.kind)) return
  cancelHideTableInsertHandles()
  const table = tableInsertTable?.isConnected && tableInsertTable.closest('.doc-body')
    ? tableInsertTable
    : tableInsertTableUnderPointer()
  if (!table) {
    hideTableInsertHandles()
    return
  }
  tableInsertTable = table
  observeTableInsertLayout(table)
  // The table keeps its DOM node for row/column inserts. Re-measure in place instead
  // of tearing the clip and dots down, so the gutter neither blinks nor loses the dot
  // under the cursor.
  refreshTableInsertHandles()
  scheduleRefreshTableInsertHandles()
}

function onEditorPointerMove(event: PointerEvent): void {
  if (!blockDrag) updateBlockCursorHint(event)
  updateInsertTarget(event)
  updateTableInsertHandles(event)
  updateBlockDragHandle(event)
  onEditorPointerMoveForLinks(event)
}

function onEditorPointerLeave(): void {
  scheduleBlockCursorHoverClear()
  scheduleHideInsertTarget()
  scheduleHideTableInsertHandles()
  scheduleHideBlockDragHandle()
  pendingLinkAnchor = null
  clearLinkHoverTimer()
  if (linkHoverToolbar.value) scheduleHideLinkHoverToolbar()
}

function onViewportChange(event?: Event): void {
  // Scroll events run before paint; measure synchronously so the pinned header does not
  // trail the page by a frame while the reader scrolls.
  updateTableStickyOffsets()
  if (blockDrag) setBlockDragHighlight(blockDrag, true)
  // Scrolling can move the table out from under a stationary pointer and fire
  // pointerleave. Keep the currently visible gutter controls alive while the user scrolls.
  if (tableInsertTable) cancelHideTableInsertHandles()
  scheduleRefreshTableInsertHandles()
  scheduleRefreshTableCellInsertTarget()
  scheduleRefreshTableBlockMenuAnchor()
  refreshBlockDragHandle()
  refreshBlockCursorLayout()
  updateLinkFloatingPositions()
  const current = editor.value
  if (
    current &&
    tableToolbarActive.value &&
    event?.type === 'scroll' &&
    event.target instanceof Element
  ) {
    // Follow both the page scroller and the table's own horizontal scroll wrapper on the
    // same frame as the scroll event, so the floating toolbar never trails the selection.
    current.view.dispatch(current.state.tr.setMeta('tableTools', 'updatePosition'))
  }
}

let tableControlScope: HTMLElement | null = null

/**
 * The gutter around a table can sit outside the editor root. Listen on the page scroller
 * so both entering and leaving the rail area between insertion points are tracked.
 */
function onTableControlScopePointerMove(event: PointerEvent): void {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.block-editor')) return
  updateBlockCursorHint(event)
  updateBlockDragHandle(event)
  updateTableInsertHandles(event)
}

function onTableControlScopePointerLeave(): void {
  clearBlockCursorHover()
  scheduleHideTableInsertHandles()
  scheduleHideBlockDragHandle()
}

function openInsertMenu(): void {
  const target = visibleInsertTarget.value
  if (!target) return
  insertMenuTarget.value = target
  insertMenuOpen.value = true
  void nextTick(() => insertMenuPanel.value?.focus())
}

function closeInsertMenu(): void {
  insertMenuOpen.value = false
  insertMenuTarget.value = null
  insertTarget.value = null
  if (!editor.value?.view.hasFocus()) tableCellInsertTarget.value = null
  scheduleRefreshTableCellInsertTarget()
}

function chooseInsertCommand(item: BlockCommand): void {
  const current = editor.value
  const target = visibleInsertTarget.value
  if (!current || !target) return
  if (target.inTableCell) {
    const cellTarget = item.cellTarget
    const location = cellBlockForSelection(current.state) ??
      cellBlockLocationAt(current.state.doc, target.start + 1)
    closeInsertMenu()
    if (!cellTarget) {
      current.commands.focus()
      return
    }
    let converted = false
    if (location && !location.serial) {
      const transaction = convertCellBlockTransaction(current.state, location.blockPos, cellTarget)
      if (transaction) {
        current.view.dispatch(transaction)
        converted = true
      }
    }
    if (!converted) {
      // Structural empties (for example an empty item inside a list) follow the
      // Tiptap command result on the caret's text block (PRD F-5).
      const position = Math.min(target.start + 1, current.state.doc.content.size)
      current.chain().focus().setTextSelection(position).run()
      item.run(current, { from: position, to: position }, item.tableSize)
    }
    current.view.focus()
    current.commands.focus()
    editorFocused.value = current.view.hasFocus()
    refreshBlockCursorLayout()
    scheduleRefreshTableCellInsertTarget()
    return
  }
  let position = target.start + 1
  if (!target.empty) {
    current.chain().focus().insertContentAt(target.end, { type: 'paragraph' }).run()
    position = target.end + 1
  }
  closeInsertMenu()
  current.chain().focus().setTextSelection(position).run()
  item.run(current, { from: position, to: position }, item.tableSize)
}

function onInsertMenuKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    closeInsertMenu()
    editor.value?.commands.focus()
    return
  }
  if (insertMenuRef.value?.onKeyDown(event)) {
    event.preventDefault()
    event.stopPropagation()
  }
}

function onInsertMenuOutsidePointer(event: PointerEvent): void {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.block-insert-panel, .block-insert-trigger')) return
  closeInsertMenu()
}

function onInsertMenuEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  closeInsertMenu()
  editor.value?.commands.focus()
}

watch(insertMenuOpen, (open) => {
  if (open) {
    window.addEventListener('pointerdown', onInsertMenuOutsidePointer, true)
    window.addEventListener('keydown', onInsertMenuEscape, true)
  } else {
    window.removeEventListener('pointerdown', onInsertMenuOutsidePointer, true)
    window.removeEventListener('keydown', onInsertMenuEscape, true)
  }
})

watch(insertTarget, (target) => {
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  if (target) window.addEventListener('pointermove', onWindowPointerMove, true)
})

interface CellClick {
  /** Outer position of the cell that was pressed. */
  targetCell: number
  /** Text position nearest to the press point, inside that cell. */
  pos: number
  x: number
  y: number
  moved: boolean
  /** Browser caret placement can scroll the table itself; a click must not move it. */
  frame: HTMLElement | null
  scrollTop: number
  scrollLeft: number
  page: HTMLElement | null
  pageTop: number
}
let cellClick: CellClick | null = null
let cellClickRestoreFrame = 0
let cellClickCaretFrame = 0

interface CellRangeDrag {
  view: Editor['view']
  table: HTMLTableElement
  anchorCell: number
  headCell: number
  active: boolean
}
let cellRangeDrag: CellRangeDrag | null = null
let cellRangeMemory: { view: Editor['view']; anchorCell: number; headCell: number } | null = null
let cellRangeRestoreFrame = 0
/** Last plainly clicked cell, used as the anchor for Shift+click rectangular selection. */
let cellClickAnchor: { view: Editor['view']; table: HTMLTableElement; cellPos: number } | null = null

function restoreCellClickScroll(click: CellClick): void {
  if (click.frame) {
    if (click.frame.scrollTop !== click.scrollTop) click.frame.scrollTop = click.scrollTop
    if (click.frame.scrollLeft !== click.scrollLeft) click.frame.scrollLeft = click.scrollLeft
  }
  if (click.page && click.page.scrollTop !== click.pageTop) click.page.scrollTop = click.pageTop
}

function scheduleCellClickScrollRestore(click: CellClick): void {
  restoreCellClickScroll(click)
  if (cellClickRestoreFrame) cancelAnimationFrame(cellClickRestoreFrame)
  cellClickRestoreFrame = requestAnimationFrame(() => {
    cellClickRestoreFrame = 0
    restoreCellClickScroll(click)
  })
}

function selectionForCellClick(view: Editor['view'], click: CellClick): TextSelection | null {
  if (!isTextPositionInCell(view.state.doc, click.pos, click.targetCell)) return null
  const $pos = view.state.doc.resolve(click.pos)
  let selection = TextSelection.near($pos, -1) as TextSelection
  if (cellPosAround(view.state.doc, selection.from) !== click.targetCell) {
    selection = TextSelection.near($pos, 1) as TextSelection
  }
  return cellPosAround(view.state.doc, selection.from) === click.targetCell ? selection : null
}

function enforceCellClickSelection(view: Editor['view'], click: CellClick): void {
  if (cellPosAround(view.state.doc, view.state.selection.head) === click.targetCell) return
  const selection = selectionForCellClick(view, click)
  if (!selection) return
  view.dispatch(view.state.tr.setSelection(selection))
}

function scheduleCellClickCaretRestore(view: Editor['view'], click: CellClick): void {
  if (cellClickCaretFrame) cancelAnimationFrame(cellClickCaretFrame)
  cellClickCaretFrame = requestAnimationFrame(() => {
    cellClickCaretFrame = 0
    enforceCellClickSelection(view, click)
  })
}

const ROW_RESIZE_MIN_HEIGHT = 48
const ROW_RESIZE_EDGE = 5
const COLUMN_RESIZE_EDGE = 6

interface RowResize {
  view: Editor['view']
  row: HTMLTableRowElement
  startY: number
  startHeight: number
  height: number
  changed: boolean
}
let rowResize: RowResize | null = null

/** Outer position of the table cell containing `pos`, if any. */
function cellPosAround(doc: PMNode, pos: number): number | null {
  if (pos < 0 || pos > doc.content.size) return null
  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = ($pos.node(depth).type.spec as { tableRole?: string }).tableRole
    if (role === 'cell' || role === 'header_cell') return $pos.before(depth)
  }
  return null
}

/** Cell position of the current selection when it lives inside the rendered `table`. */
function cellSelectionPosForTable(view: Editor['view'], table: HTMLTableElement): number | null {
  const selection = view.state.selection
  const $pos = selection instanceof CellSelection ? selection.$anchorCell : selection.$from
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = ($pos.node(depth).type.spec as { tableRole?: string }).tableRole
    if (role !== 'cell' && role !== 'header_cell') continue
    const cellPos = $pos.before(depth)
    let tableDepth = depth
    while (tableDepth > 0 && $pos.node(tableDepth).type.name !== 'table') tableDepth--
    if (tableDepth <= 0) return null
    const dom = view.nodeDOM($pos.before(tableDepth))
    const domTable = dom instanceof HTMLTableElement
      ? dom
      : dom instanceof HTMLElement
        ? dom.querySelector('table')
        : null
    return domTable === table ? cellPos : null
  }
  return null
}

/** Table cell position for a rendered `<td>` / `<th>`, independent of hit testing. */
function cellPositionForDom(view: Editor['view'], cell: HTMLElement): number | null {
  if (!view.dom.contains(cell)) return null
  try {
    return cellPosAround(view.state.doc, view.posAtDOM(cell, 0))
  } catch {
    // A collaborative update can replace this cell between mousedown and mouseup.
    return null
  }
}

/** Cell position under a viewport point, constrained to the table being dragged in. */
function cellPositionAtPoint(
  view: Editor['view'],
  table: HTMLTableElement,
  x: number,
  y: number,
): number | null {
  const element = view.dom.ownerDocument.elementFromPoint(x, y)
  const cell = element instanceof Element ? element.closest<HTMLElement>('td, th') : null
  if (!cell || !view.dom.contains(cell) || cell.closest('table') !== table) return null
  return cellPositionForDom(view, cell)
}

function clearNativeSelection(view: Editor['view']): void {
  const selection = view.dom.ownerDocument.getSelection()
  if (selection && !selection.isCollapsed) selection.removeAllRanges()
}

/**
 * A table drag starts inside a contenteditable cell, so Chrome has already begun a native
 * text selection. Until the next click or key press, keep ProseMirror from reading that stale
 * range back and replacing the CellSelection.
 */
function holdNativeSelectionSync(view: Editor['view']): void {
  const domSel = (view as unknown as { domSel?: { suppress?: boolean } }).domSel
  if (domSel) domSel.suppress = true
}

function releaseNativeSelectionSync(view: Editor['view']): void {
  const domSel = (view as unknown as { domSel?: { suppress?: boolean } }).domSel
  if (domSel) domSel.suppress = false
}

function onCellRangeOutsideMouseDown(event: MouseEvent): void {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.table-copy, .table-tools, .table-block-menu, .block-drag-handle')) return
  clearCellRangeMemory()
  if (editor.value) releaseNativeSelectionSync(editor.value.view)
  const inTableCell = !!target?.closest('.doc-body td, .doc-body th')
  const inTableOverlay = !!target?.closest('.block-insert-panel, .block-insert-trigger, .table-insert-dot')
  if (!inTableCell && !inTableOverlay) cellClickAnchor = null
}

function removeDraggedNativeSelection(): void {
  const selection = cellRangeDrag?.view.dom.ownerDocument.getSelection()
  if (selection && !selection.isCollapsed) selection.removeAllRanges()
}

function setCellRangeSelection(drag: CellRangeDrag, headCell: number): void {
  holdNativeSelectionSync(drag.view)
  if (drag.headCell === headCell && drag.active && drag.view.state.selection instanceof CellSelection) return
  try {
    const selection = CellSelection.create(drag.view.state.doc, drag.anchorCell, headCell)
    drag.headCell = headCell
    if (!drag.view.state.selection.eq(selection)) {
      drag.view.dispatch(drag.view.state.tr.setSelection(selection))
    }
    holdNativeSelectionSync(drag.view)
    if (!drag.active) {
      drag.active = true
      drag.view.dom.classList.add('cell-range-dragging')
      const win = drag.view.dom.ownerDocument.defaultView ?? window
      win.addEventListener('selectionchange', removeDraggedNativeSelection, true)
      clearNativeSelection(drag.view)
    }
  } catch {
    // The table can be replaced by a collaborative update during the drag.
  }
}

function endCellRangeDrag(): void {
  const win = cellRangeDrag?.view.dom.ownerDocument.defaultView ?? window
  win.removeEventListener('mousemove', onCellRangeMouseMove, true)
  win.removeEventListener('mouseup', onCellRangeMouseUp, true)
  win.removeEventListener('selectionchange', removeDraggedNativeSelection, true)
  if (cellRangeDrag?.active) {
    cellRangeDrag.view.dom.classList.remove('cell-range-dragging')
  }
  cellRangeDrag = null
}

function restoreCellRangeSelection(view: Editor['view'], anchorCell: number, headCell: number): void {
  try {
    const selection = CellSelection.create(view.state.doc, anchorCell, headCell)
    if (!view.state.selection.eq(selection)) {
      view.dispatch(view.state.tr.setSelection(selection))
    }
    holdNativeSelectionSync(view)
  } catch {
    // A collaborative update changed the table while the pointer was being released.
  }
}

function clearCellRangeMemory(): void {
  cellRangeMemory = null
  if (cellRangeRestoreFrame) cancelAnimationFrame(cellRangeRestoreFrame)
  cellRangeRestoreFrame = 0
}

function scheduleCellRangeRestore(): void {
  if (!cellRangeMemory || cellRangeRestoreFrame) return
  cellRangeRestoreFrame = requestAnimationFrame(() => {
    cellRangeRestoreFrame = 0
    const memory = cellRangeMemory
    if (!memory) return
    try {
      const selection = CellSelection.create(memory.view.state.doc, memory.anchorCell, memory.headCell)
      if (!(memory.view.state.selection instanceof CellSelection)) {
        memory.view.dispatch(memory.view.state.tr.setSelection(selection))
      }
    } catch {
      cellRangeMemory = null
    }
  })
}

function onCellRangeMouseMove(event: MouseEvent): void {
  const drag = cellRangeDrag
  if (!drag) return
  if ((event.buttons & 1) === 0) {
    endCellRangeDrag()
    return
  }
  const headCell = cellPositionAtPoint(drag.view, drag.table, event.clientX, event.clientY)
  if (headCell == null || (!drag.active && headCell === drag.anchorCell)) return
  clearNativeSelection(drag.view)
  if (cellClick) cellClick.moved = true
  setCellRangeSelection(drag, headCell)
  event.preventDefault()
  event.stopPropagation()
}

function onCellRangeMouseUp(event: MouseEvent): void {
  const drag = cellRangeDrag
  if (!drag) return
  if (drag.active) {
    const headCell = cellPositionAtPoint(drag.view, drag.table, event.clientX, event.clientY)
    const finalHead = headCell ?? drag.headCell
    setCellRangeSelection(drag, finalHead)
    cellClick = null
    event.preventDefault()
    requestAnimationFrame(() => restoreCellRangeSelection(drag.view, drag.anchorCell, finalHead))
  }
  endCellRangeDrag()
  if (drag.active) {
    holdNativeSelectionSync(drag.view)
    cellRangeMemory = { view: drag.view, anchorCell: drag.anchorCell, headCell: drag.headCell }
    scheduleCellRangeRestore()
  }
}

function startCellRangeTracking(
  view: Editor['view'],
  table: HTMLTableElement,
  anchorCell: number,
): void {
  endCellRangeDrag()
  cellRangeDrag = {
    view,
    table,
    anchorCell,
    headCell: anchorCell,
    active: false,
  }
  const win = view.dom.ownerDocument.defaultView ?? window
  win.addEventListener('mousemove', onCellRangeMouseMove, true)
  win.addEventListener('mouseup', onCellRangeMouseUp, true)
}

/** First or last inline position inside a cell, skipping the cell/block boundaries. */
function cellTextPosition(doc: PMNode, cellPos: number, atEnd: boolean): number | null {
  const cell = doc.nodeAt(cellPos)
  if (!cell) return null
  let first: number | null = null
  let last: number | null = null
  cell.descendants((node, pos) => {
    if (!node.isTextblock) return
    if (first == null) first = cellPos + pos + 2
    last = cellPos + pos + node.content.size + 2
  })
  return atEnd ? last : first
}

function isTextPositionInCell(doc: PMNode, pos: number, cellPos: number): boolean {
  if (pos < 0 || pos > doc.content.size) return false
  return cellPosAround(doc, pos) === cellPos && doc.resolve(pos).parent.isTextblock
}

/** Uses the browser's caret hit test before ProseMirror's nearest-node fallback. */
function textPositionAtPoint(
  view: Editor['view'],
  targetCell: number,
  x: number,
  y: number,
): number | null {
  const doc = view.dom.ownerDocument as Document & {
    caretRangeFromPoint?: (left: number, top: number) => Range | null
    caretPositionFromPoint?: (left: number, top: number) => { offsetNode: Node; offset: number } | null
  }
  try {
    const range = doc.caretRangeFromPoint?.(x, y)
    if (range) {
      const pos = view.posAtDOM(range.startContainer, range.startOffset)
      if (isTextPositionInCell(view.state.doc, pos, targetCell)) return pos
    }
    const point = doc.caretPositionFromPoint?.(x, y)
    if (point) {
      const pos = view.posAtDOM(point.offsetNode, point.offset)
      if (isTextPositionInCell(view.state.doc, pos, targetCell)) return pos
    }
  } catch {
    // Fall through to the measured cell bounds below.
  }
  return null
}

/** Document position of the table row represented by a rendered `<tr>`. */
function rowPositionForDom(view: Editor['view'], row: HTMLTableRowElement): number | null {
  const cell = row.cells.item(0)
  if (!cell || !view.dom.contains(cell)) return null
  try {
    const $pos = view.state.doc.resolve(view.posAtDOM(cell, 0))
    for (let depth = $pos.depth; depth > 0; depth--) {
      const role = ($pos.node(depth).type.spec as { tableRole?: string }).tableRole
      if (role === 'row') return $pos.before(depth)
    }
  } catch {
    // A collaborative update can replace this row between mousedown and mouseup.
  }
  return null
}

/** Hit testing is kept away from the cell's left and right edges so column resizing wins there. */
function rowResizeAt(view: Editor['view'], event: MouseEvent): HTMLTableRowElement | null {
  if (!view.editable || event.button !== 0) return null
  const target = event.target instanceof Element ? event.target : null
  const cell = target?.closest('td, th')
  if (!(cell instanceof HTMLTableCellElement) || !view.dom.contains(cell)) return null
  const rect = cell.getBoundingClientRect()
  if (event.clientY < rect.bottom - ROW_RESIZE_EDGE || event.clientY > rect.bottom + 1) return null
  if (
    event.clientX - rect.left <= COLUMN_RESIZE_EDGE ||
    rect.right - event.clientX <= COLUMN_RESIZE_EDGE
  ) return null
  const row = cell.parentElement
  if (!(row instanceof HTMLTableRowElement) || rowPositionForDom(view, row) == null) return null
  return row
}

function setRowResizeCursor(view: Editor['view'], active: boolean): void {
  view.dom.classList.toggle('row-resize-cursor', active)
}

function previewRowHeight(view: Editor['view'], row: HTMLTableRowElement, height: number): void {
  const rowPos = rowPositionForDom(view, row)
  if (rowPos == null) return
  view.dispatch(
    view.state.tr
      .setMeta(rowResizePreviewKey, { rowPos, height })
      .setMeta('addToHistory', false),
  )
}

function onRowResizeMove(event: MouseEvent): void {
  const current = rowResize
  if (!current) return
  if (event.buttons === 0) {
    finishRowResize()
    return
  }
  const height = Math.max(
    ROW_RESIZE_MIN_HEIGHT,
    Math.round(current.startHeight + event.clientY - current.startY),
  )
  if (height === current.height) return
  current.height = height
  current.changed = true
  previewRowHeight(current.view, current.row, height)
  event.preventDefault()
}

function onRowResizeEnd(event: MouseEvent): void {
  if (event.type !== 'mouseup') return
  finishRowResize()
}

function stopRowResizeListeners(current: RowResize): void {
  const win = current.view.dom.ownerDocument.defaultView ?? window
  win.removeEventListener('mousemove', onRowResizeMove, true)
  win.removeEventListener('mouseup', onRowResizeEnd, true)
  current.view.dom.classList.remove('row-resize-dragging')
}

/** Writes the final height into the tableRow node so it survives editor updates and reloads. */
function finishRowResize(commit = true): void {
  const current = rowResize
  if (!current) return
  rowResize = null
  stopRowResizeListeners(current)
  setRowResizeCursor(current.view, false)
  let transaction = current.view.state.tr.setMeta(rowResizePreviewKey, null)
  if (!commit || !current.changed) {
    current.view.dispatch(transaction)
    return
  }
  const pos = rowPositionForDom(current.view, current.row)
  if (pos == null) {
    current.view.dispatch(transaction)
    return
  }
  const node = current.view.state.doc.nodeAt(pos)
  if (!node || node.type.name !== 'tableRow') {
    current.view.dispatch(transaction)
    return
  }
  transaction = transaction.setNodeMarkup(pos, undefined, {
    ...node.attrs,
    rowHeight: current.height,
  })
  current.view.dispatch(transaction)
}

function startRowResize(view: Editor['view'], row: HTMLTableRowElement, event: MouseEvent): void {
  finishRowResize(false)
  const win = view.dom.ownerDocument.defaultView ?? window
  const height = Math.max(ROW_RESIZE_MIN_HEIGHT, Math.round(row.getBoundingClientRect().height))
  rowResize = {
    view,
    row,
    startY: event.clientY,
    startHeight: height,
    height,
    changed: false,
  }
  cellClick = null
  setRowResizeCursor(view, false)
  view.dom.classList.add('row-resize-dragging')
  previewRowHeight(view, row, height)
  win.addEventListener('mousemove', onRowResizeMove, true)
  win.addEventListener('mouseup', onRowResizeEnd, true)
  event.preventDefault()
}

/**
 * Chrome puts the caret in the next cell when a click lands in the padding below a cell's
 * last line. Remember where the press happened and, for a simple click, move the caret back
 * into that cell at the nearest text position.
 */
const cellClickHandlers = {
  dblclick: (view: Editor['view'], event: Event) => {
    const target = event.target instanceof Element ? event.target : null
    const image = target?.closest<HTMLImageElement>('img')
    if (!image || !view.dom.contains(image)) return false
    event.preventDefault()
    imageAction.value = null
    imagePreview.value = { src: image.currentSrc || image.src, alt: image.alt }
    return true
  },
  mousedown: (view: Editor['view'], event: Event) => {
    clearCellRangeMemory()
    releaseNativeSelectionSync(view)
    if (cellClickRestoreFrame) cancelAnimationFrame(cellClickRestoreFrame)
    cellClickRestoreFrame = 0
    if (cellClickCaretFrame) cancelAnimationFrame(cellClickCaretFrame)
    cellClickCaretFrame = 0
    endCellRangeDrag()
    cellClick = null
    if (!view.editable) return false
    const e = event as MouseEvent
    if (e.button === 0) {
      const targetElement = e.target instanceof Element ? e.target : null
      const cellElement = targetElement?.closest('td, th')
      const clickedCell = cellElement instanceof HTMLTableCellElement && view.dom.contains(cellElement)
        ? cellPositionForDom(view, cellElement)
        : null
      const tableElement = cellElement instanceof HTMLTableCellElement
        ? cellElement.closest<HTMLTableElement>('table')
        : null
      if (clickedCell != null && cellElement instanceof HTMLTableCellElement && tableElement) {
        if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
          const storedAnchor = cellClickAnchor?.view === view && cellClickAnchor.table === tableElement
            ? cellClickAnchor.cellPos
            : cellSelectionPosForTable(view, tableElement)
          if (storedAnchor != null && storedAnchor !== clickedCell) {
            try {
              const selection = CellSelection.create(view.state.doc, storedAnchor, clickedCell)
              view.dispatch(view.state.tr.setSelection(selection))
              cellClickAnchor = { view, table: tableElement, cellPos: storedAnchor }
              cellRangeMemory = { view, anchorCell: storedAnchor, headCell: clickedCell }
              holdNativeSelectionSync(view)
              scheduleCellRangeRestore()
              view.focus()
              e.preventDefault()
              return true
            } catch {
              // The anchor cell may have been replaced by a concurrent update; fall back below.
            }
          }
        } else if ((e.metaKey || e.ctrlKey) && !e.altKey) {
          // Cmd/Ctrl+click does not add disjoint cells (PRD F-16): collapse the caret into
          // the clicked cell instead of extending a selection.
          const rect = cellElement.getBoundingClientRect()
          const pos =
            textPositionAtPoint(view, clickedCell, e.clientX, e.clientY) ??
            cellTextPosition(view.state.doc, clickedCell, e.clientY > rect.top + rect.height / 2)
          if (pos != null) {
            const $pos = view.state.doc.resolve(pos)
            let target = TextSelection.near($pos, -1) as TextSelection
            if (cellPosAround(view.state.doc, target.from) !== clickedCell) {
              target = TextSelection.near($pos, 1) as TextSelection
            }
            if (cellPosAround(view.state.doc, target.from) === clickedCell) {
              view.dispatch(view.state.tr.setSelection(target))
            }
          }
          cellClickAnchor = { view, table: tableElement, cellPos: clickedCell }
          releaseNativeSelectionSync(view)
          view.focus()
          e.preventDefault()
          return true
        }
      }
    }
    if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return false
    // The column-resizing plugin marks the document with `resize-cursor` when the pointer is
    // over a column edge. Cell-click correction must not preventDefault in that state or it
    // swallows the plugin's own mousedown and column dragging stops working.
    if (view.dom.classList.contains('resize-cursor')) return false
    const resizeRow = rowResizeAt(view, e)
    if (resizeRow) {
      startRowResize(view, resizeRow, e)
      return true
    }
    const target = e.target instanceof Element ? e.target : null
    if (!target || target.closest('.column-resize-handle')) return false
    const cell = target.closest('td, th')
    if (!(cell instanceof HTMLElement) || !view.dom.contains(cell)) return false
    const targetCell = cellPositionForDom(view, cell)
    if (targetCell == null) return false
    const rect = cell.getBoundingClientRect()
    const pac = view.posAtCoords({
      left: Math.min(Math.max(e.clientX, rect.left + 1), rect.right - 1),
      top: Math.min(Math.max(e.clientY, rect.top + 1), rect.bottom - 2),
    })
    const pos =
      textPositionAtPoint(view, targetCell, e.clientX, e.clientY) ??
      (pac && isTextPositionInCell(view.state.doc, pac.pos, targetCell) ? pac.pos : null) ??
      cellTextPosition(view.state.doc, targetCell, e.clientY > rect.top + rect.height / 2)
    if (pos == null) return false
    const frame = cell.closest<HTMLElement>('.tableWrapper')
    const page = view.dom.closest<HTMLElement>('.page-scroll')
    cellClick = {
      targetCell,
      pos,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      frame,
      scrollTop: frame?.scrollTop ?? 0,
      scrollLeft: frame?.scrollLeft ?? 0,
      page,
      pageTop: page?.scrollTop ?? 0,
    }
    const table = cell.closest('table')
    if (table instanceof HTMLTableElement) {
      startCellRangeTracking(view, table, targetCell)
      cellClickAnchor = { view, table, cellPos: targetCell }
    }
    const cellNode = view.state.doc.nodeAt(targetCell)
    const emptyCell =
      cellNode?.childCount === 1 &&
      cellNode.firstChild?.isTextblock === true &&
      cellNode.firstChild.content.size === 0
    const clickedTextblock = target.closest('p, pre, code, h1, h2, h3, h4, h5, h6, li, blockquote')
    if (emptyCell || !clickedTextblock) {
      // There is no glyph under the pointer for the native caret hit test to land on, so Chrome
      // can pick the following cell on mousedown. Prevent that default before it paints and set
      // the caret here instead of correcting it after the user already sees the jump.
      const selection = selectionForCellClick(view, cellClick)
      if (selection) {
        view.dispatch(view.state.tr.setSelection(selection))
        view.focus()
        restoreCellClickScroll(cellClick)
        event.preventDefault()
        return true
      }
    }
    // The browser can scroll the page to the native caret on mousedown, before mouseup.
    scheduleCellClickScrollRestore(cellClick)
    return false
  },
  mousemove: (_view: Editor['view'], event: Event) => {
    if (!rowResize) {
      const e = event as MouseEvent
      setRowResizeCursor(_view, rowResizeAt(_view, e) != null)
    }
    if (!cellClick || cellClick.moved) return false
    const e = event as MouseEvent
    if (Math.abs(e.clientX - cellClick.x) > 4 || Math.abs(e.clientY - cellClick.y) > 4) cellClick.moved = true
    return false
  },
  mouseleave: (view: Editor['view']) => {
    setRowResizeCursor(view, false)
    return false
  },
  mouseup: (view: Editor['view']) => {
    const pending = cellClick
    cellClick = null
    if (!pending || pending.moved) return false
    enforceCellClickSelection(view, pending)
    scheduleCellClickCaretRestore(view, pending)
    scheduleCellClickScrollRestore(pending)
    return false
  },
}

/**
 * Chrome and some IMEs can leave the just-committed character selected after a
 * composition ends. ProseMirror only re-reads the DOM selection when the document view
 * was damaged, so the next keystroke would replace that character. Collapse the caret to
 * the end of the committed text inside table cells once the composition has been parsed.
 */
let tableCompositionText = ''

function trackTableComposition(_view: Editor['view'], event: Event): boolean {
  const composition = event as CompositionEvent
  if (composition.type === 'compositionstart') {
    tableCompositionText = ''
  } else if (composition.data) {
    tableCompositionText = composition.data
  }
  return false
}

function settleTableCompositionSelection(view: Editor['view'], event: Event): boolean {
  const composition = event as CompositionEvent
  const committed = composition.data || tableCompositionText
  tableCompositionText = ''
  if (!committed) return false
  setTimeout(() => {
    const current = editor.value
    if (!current || current.view !== view || !view.hasFocus()) return
    const domSelection = window.getSelection()
    if (!domSelection || domSelection.rangeCount === 0) return
    const range = domSelection.getRangeAt(0)
    const container = range.commonAncestorContainer
    const element = container.nodeType === Node.ELEMENT_NODE
      ? container as Element
      : container.parentElement
    const cell = element?.closest('td, th')
    if (!cell || !view.dom.contains(cell)) return
    let pos: number
    try {
      pos = view.posAtDOM(range.endContainer, range.endOffset)
    } catch {
      // A collaborative update can replace the cell while the composition is ending.
      return
    }
    const targetCell = cellPosAround(view.state.doc, pos)
    if (targetCell == null) return
    const selection = TextSelection.near(view.state.doc.resolve(pos))
    if (cellPosAround(view.state.doc, selection.from) !== targetCell) return
    if (!view.state.selection.eq(selection)) {
      view.dispatch(view.state.tr.setSelection(selection))
    }
    view.focus()
  }, 0)
  return false
}

/**
 * Shares the caret as a top-level block index plus a flattened character offset, which stays
 * stable across the small serialisation differences between clients. Only an editable, focused
 * editor broadcasts a cursor; read mode and blur clear it.
 */
let suppressCursor = false

const CURSOR_STRUCTURE_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH',
  'FIGURE', 'FIGCAPTION',
])

/** Hard breaks occupy one cursor stop; ProseMirror's trailing break is not content. */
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

function precedingCursorSize(element: Element, count: number): number {
  let size = 0
  let child = element.firstChild
  for (let index = 0; index < count && child; index++, child = child.nextSibling) {
    size += cursorFlatSize(child)
  }
  return size
}

function offsetInCursorNode(node: Node, point: DomPoint): number | null {
  if (point.node === node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return Math.min(Math.max(point.offset, 0), (node as Text).data.length)
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null
    if (isCursorHardBreak(node)) return point.offset > 0 ? 1 : 0
    const element = node as Element
    return (CURSOR_STRUCTURE_TAGS.has(element.tagName) ? 1 : 0) + precedingCursorSize(element, point.offset)
  }
  if (node.nodeType !== Node.ELEMENT_NODE || isCursorHardBreak(node)) return null
  const element = node as Element
  let size = CURSOR_STRUCTURE_TAGS.has(element.tagName) ? 1 : 0
  for (let child = element.firstChild; child; child = child.nextSibling) {
    const inner = offsetInCursorNode(child, point)
    if (inner != null) return size + inner
    size += cursorFlatSize(child)
  }
  return null
}

/**
 * Converts a ProseMirror selection position to a top-level block index and an offset inside it.
 * The offset is measured on this editor's rendered DOM (not on the ProseMirror text), so empty
 * table cells and empty paragraphs get their own positions instead of sharing the previous
 * cell's end offset. Real hard breaks also count as one stop so positions on opposite sides of
 * a shift-enter remain distinct without changing the presence wire format.
 */
function cursorPositionAt(pos: number): { blockIndex: number; offset: number } | null {
  const current = editor.value
  if (!current) return null
  const root = current.view.dom
  let point: DomPoint
  try {
    point = current.view.domAtPos(pos)
  } catch {
    return null
  }
  let block: Node = point.node
  // A position between top-level blocks can resolve to the editor element itself.
  if (block === root) {
    const index = Math.min(Math.max(point.offset, 0), root.childNodes.length)
    if (index >= root.childNodes.length) {
      const last = root.lastElementChild
      if (!last) return null
      return { blockIndex: root.childNodes.length - 1, offset: cursorFlatSize(last) }
    }
    const target = root.childNodes[index]
    if (target.nodeType !== Node.ELEMENT_NODE) return null
    return { blockIndex: index, offset: 0 }
  }
  while (block.parentNode && block.parentNode !== root) block = block.parentNode
  if (block.parentNode !== root || block.nodeType !== Node.ELEMENT_NODE) return null
  const blockIndex = Array.prototype.indexOf.call(root.childNodes, block)
  if (blockIndex < 0) return null
  const offset = offsetInCursorNode(block as Element, point)
  if (offset == null) return null
  return { blockIndex, offset }
}

function emitCursor() {
  if (suppressCursor) return
  const current = editor.value
  if (!current || !props.editable || !current.view.hasFocus()) {
    emit('cursor', null)
    return
  }
  const { selection } = current.state
  // The editor's visible caret sits at the head, not at the lower bound `from`: dragging a
  // selection left-to-right must put the remote caret on the right, like the local one.
  const points = cursorSelectionPoints(selection)
  const head = cursorPositionAt(points.head)
  if (!head) {
    emit('cursor', null)
    return
  }
  const cursor: { blockIndex: number; offset: number; endBlockIndex?: number; endOffset?: number } = {
    blockIndex: head.blockIndex,
    offset: head.offset,
  }
  if (points.anchor != null) {
    const anchor = cursorPositionAt(points.anchor)
    if (anchor && (anchor.blockIndex !== head.blockIndex || anchor.offset !== head.offset)) {
      cursor.endBlockIndex = anchor.blockIndex
      cursor.endOffset = anchor.offset
    }
  }
  emit('cursor', cursor)
}

/**
 * Re-announces the caret of the focused body editor after the tab becomes visible again.
 * Returning from a background tab does not fire another focus/selection event, so without
 * this the caret stays cleared until the user interacts again. It never focuses the editor
 * or changes the selection, and stays silent when the body is not the active editable editor.
 */
function refreshCursor(): void {
  const current = editor.value
  const refreshable = bodyCursorRefreshable({
    editable: props.editable && (current?.isEditable ?? false),
    hasFocus: current?.view.hasFocus() ?? false,
    visibilityState: document.visibilityState,
    suppressed: suppressCursor,
  })
  if (!refreshable) return
  emitCursor()
}

/**
 * Converts a saved comment anchor to the same block/offset coordinate other readers use for
 * carets, so a composer can announce "commenting here" even after the editor loses focus.
 */
function cursorForAnchor(anchor: TextAnchor): {
  blockIndex: number
  offset: number
  endBlockIndex?: number
  endOffset?: number
} | null {
  const current = editor.value
  if (!current) return null
  const resolved = resolveAnchor(current.state.doc, anchor)
  if (!resolved) return null
  const head = cursorPositionAt(resolved.end)
  const tail = cursorPositionAt(resolved.start)
  if (!head || !tail) return null
  const cursor: { blockIndex: number; offset: number; endBlockIndex?: number; endOffset?: number } = {
    blockIndex: head.blockIndex,
    offset: head.offset,
  }
  if (head.blockIndex !== tail.blockIndex || head.offset !== tail.offset) {
    cursor.endBlockIndex = tail.blockIndex
    cursor.endOffset = tail.offset
  }
  return cursor
}

const editor = useEditor({
  content: props.content,
  editable: props.editable,
  extensions: [
    ...schemaExtensions,
    ...(collabOn() ? [CollabBridge] : []),
    CommentAnchors,
    TableRowResizePreview,
    BlockCursorHighlight,
    HeadingFold,
    TableSerial,
    TableInsertGuard,
    Placeholder.configure({
      placeholder: ({ node }) => (node.type.name === 'heading' ? '标题' : '输入 / 插入内容块'),
    }),
    SlashCommands.configure({ insertImage: chooseImage, insertBoard }),
    MentionCommands.configure({ spaceKey: props.spaceKey }),
  ],
  editorProps: {
    attributes: { class: 'doc-body', spellcheck: 'false' },
    handleDOMEvents: {
      ...cellClickHandlers,
      pointerdown: onEditorLinkPointerDown,
      contextmenu: onEditorLinkContextMenu,
      mousedown: onEditorViewMouseDown,
      click: onEditorLinkClick,
      compositionstart: trackTableComposition,
      compositionupdate: trackTableComposition,
      compositionend: settleTableCompositionSelection,
      copy: (view, event) => handleTableClipboardEvent(view, event, false),
      cut: (view, event) => handleTableClipboardEvent(view, event, true),
      keydown: (view: Editor['view']) => {
        clearCellRangeMemory()
        releaseNativeSelectionSync(view)
        cellClickAnchor = null
        return false
      },
    },
    handleKeyDown: (view: Editor['view'], event: KeyboardEvent) => handleEditorKeyDown(view, event),
    handleClick: (_view, _pos, event) => {
      const eventTarget = event.target
      const target = eventTarget instanceof Element ? eventTarget : eventTarget instanceof Node ? eventTarget.parentElement : null
      if (!target) return false
      const mention = target.closest<HTMLElement>('[data-mention-id]')
      if (mention) {
        const id = Number(mention.getAttribute('data-mention-id'))
        if (Number.isInteger(id) && id > 0) {
          const rect = mention.getBoundingClientRect()
          emit('mentionClick', {
            id,
            name: mention.getAttribute('data-mention-name') || (mention.textContent ?? '').replace(/^@/, ''),
            rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right },
          })
        }
        return false
      }
      const marker = target.closest<HTMLElement>('[data-comment-id]')
      if (marker) {
        imageAction.value = null
        cancelPendingSelectionComment()
        const commentId = Number(marker.dataset.commentId)
        if (Number.isFinite(commentId)) {
          lastSelectionCommentId = commentId
          emit('commentClick', commentId)
        }
        return false
      }
      const image = target.closest('img')
      if (image && props.commentable && _view.dom.contains(image)) {
        showImageAction(_view, image, event.clientX, event.clientY)
        return false
      }
      imageAction.value = null
      return false
    },
    handlePaste: (view, event) => {
      const files = Array.from(event.clipboardData?.files ?? [])
      if (files.some((f) => IMAGE_TYPES.includes(f.type)) && editor.value) {
        insertFiles(editor.value, files)
        return true
      }
      if (!bodyEditable.value || !editor.value) return false
      const data = event.clipboardData
      if (!data) return false
      const html = data.getData('text/html') || ''
      const text = data.getData('text/plain') || ''
      // Inside a table cell pasting is governed by the cell spread rules (PRD §4.1.3).
      if (!tableCellContextForSelection(view.state)) return false
      if (/<table[\s>]/i.test(html)) {
        const parsed = parseClipboardTableHtml(html)
        if (parsed && parsed.width > 0 && parsed.height > 0 &&
          applyCellTablePaste(view.state, view.dispatch, parsed)) {
          return true
        }
        // Never let a pasted table become a nested table (PRD F-19): fall back to text.
        if (text && insertPlainTextIntoTableCell(view.state, view.dispatch, text)) return true
        return true
      }
      const stripped = html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<meta\b[^>]*>/gi, '')
        .trim()
      const richHtml = /<[a-z][^>]*>/i.test(stripped)
      const selection = view.state.selection
      // Plain text / TSV goes into the current cell only (PRD F-18 ③ / AC-21).
      // Rich inline HTML with a caret keeps ProseMirror's default in-cell paste.
      if ((!richHtml || selection instanceof CellSelection) && text) {
        if (insertPlainTextIntoTableCell(view.state, view.dispatch, text)) return true
      }
      return false
    },
    handleDrop: (view, event, _slice, moved) => {
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (moved || !files.some((f) => IMAGE_TYPES.includes(f.type)) || !editor.value) return false
      const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
      insertFiles(editor.value, files, pos)
      return true
    },
  },
  onTransaction: ({ editor: current, transaction }) => {
    if (transaction.docChanged) mapBlockCursorStateThroughTransaction(transaction)
    mapLinkEditorThroughTransaction(transaction)
    // Selection-only changes leave both depths untouched; the equality check keeps the
    // header from re-rendering while typing moves the caret.
    syncHistoryState(current)
  },
  onUpdate: ({ editor }) => {
    editorRevision.value++
    scheduleTableStickyOffsets()
    // A transaction can move the table (for example a new line before it) without
    // changing its size, so the resize observer alone leaves the gutter behind.
    scheduleRefreshTableInsertHandles()
    scheduleRefreshTableCellInsertTarget()
    scheduleRefreshTableBlockMenuAnchor()
    scheduleRefreshBlockDragHandle()
    emit('update', editor.getHTML())
    markMyMentions()
    emitCursor()
    refreshBlockCursorLayout()
  },
  onSelectionUpdate: ({ editor: current }) => {
    if (!(current.state.selection instanceof CellSelection)) scheduleCellRangeRestore()
    editorRevision.value++
    const selectionState = selectionBlockState(
      current.state.doc,
      current.state.selection.from,
      current.state.selection.to,
    )
    if (blockCursorMenuOpen.value &&
      (current.state.selection instanceof CellSelection || selectionState.multiBlock)) {
      closeBlockCursorMenu(false)
    }
    rememberTextSelection(current)
    scheduleSelectionCommentNotice()
    scheduleRefreshTableCellInsertTarget()
    scheduleRefreshTableBlockMenuAnchor()
    emitCursor()
    refreshBlockCursorLayout()
  },
  onFocus: () => {
    editorFocused.value = true
    scheduleSelectionCommentNotice()
    scheduleRefreshTableCellInsertTarget()
    scheduleRefreshTableBlockMenuAnchor()
    emitCursor()
    refreshBlockCursorLayout()
  },
  onBlur: () => {
    window.setTimeout(() => {
      editorFocused.value = editor.value?.view.hasFocus() ?? false
      const keepTableControl = tableCellControlHasFocus()
      if (!keepTableControl && !insertMenuOpen.value) tableCellInsertTarget.value = null
      if (!keepTableControl && !tableCellBlockMenuOpen.value) tableCellBlockHint.value = null
      if (!blockCursorMenuOpen.value && !keepTableControl) refreshBlockCursorLayout()
    }, 0)
    cancelPendingSelectionComment()
    lastSelectionCommentId = null
    emit('cursor', null)
  },
  onCreate: ({ editor }) => {
    editorFocused.value = editor.view.hasFocus()
    editor.view.dispatch(editor.state.tr.setMeta(commentAnchorsKey, props.commentAnchors ?? []))
    markMyMentions()
    observeMentions(editor.view.dom)
    syncHistoryState(editor, true)
  },
})

/**
 * The mention the reader was brought to from a notification. It keeps its highlight for as
 * long as this page stays open, so the passage can still be found after scrolling away.
 */
let pinnedMention: { userId: number; occurrence: number } | null = null

/**
 * Emphasises the signed-in user's own @mentions and keeps the notification target pinned.
 * The classes are applied to the live DOM only; getHTML() serialises the stored attributes,
 * so every reader still saves identical content.
 */
function markMyMentions() {
  const current = editor.value
  if (!current) return
  const me = props.currentUserId
  const seen = new Map<number, number>()
  current.view.dom.querySelectorAll<HTMLElement>('span[data-mention-id]').forEach((el) => {
    const id = Number(el.getAttribute('data-mention-id'))
    const occurrence = seen.get(id) ?? 0
    seen.set(id, occurrence + 1)
    el.classList.toggle('mention-me', me != null && id === me)
    el.classList.toggle('mention-pinned',
      pinnedMention != null && pinnedMention.userId === id && pinnedMention.occurrence === occurrence)
  })
}

/**
 * Tiptap may redraw a node (remote sync, structural edits) and drop the classes above.
 * Re-apply them after any DOM change; attribute changes are not observed, so toggling the
 * classes cannot loop.
 */
let mentionObserver: MutationObserver | undefined
let mentionFrame = 0

function scheduleMarkMyMentions() {
  if (mentionFrame) return
  mentionFrame = requestAnimationFrame(() => {
    mentionFrame = 0
    markMyMentions()
  })
}

function observeMentions(dom: HTMLElement | undefined = editor.value?.view.dom) {
  if (!dom) return
  mentionObserver?.disconnect()
  mentionObserver = new MutationObserver(scheduleMarkMyMentions)
  mentionObserver.observe(dom, { childList: true, subtree: true, characterData: true })
}

watch(() => props.currentUserId, markMyMentions)

const tableMenuOptions = computed(() => {
  const scroller = editor.value?.view.dom.closest<HTMLElement>('.page-scroll') ?? null
  return {
    placement: 'top' as const,
    offset: 8,
    flip: { padding: 8, boundary: scroller ?? undefined },
    shift: { padding: 8, boundary: scroller ?? undefined },
    // Hide once the selection is clipped out of the table/viewport instead of pinning
    // a toolbar to an unrelated table edge.
    hide: { strategy: 'referenceHidden' as const },
    // The toolbar content is mounted lazily (it is unmounted while hidden so Vue never
    // patches a detached BubbleMenu element). Reposition once that content has real
    // dimensions; otherwise the first frame measures the empty 10×10 wrapper and can
    // land on top of the selected text while the pointer is still dragging.
    onShow: () => {
      void nextTick(() => {
        const current = editor.value
        if (current && tableToolbarActive.value) {
          current.view.dispatch(current.state.tr.setMeta('tableTools', 'updatePosition'))
        }
      })
    },
    scrollTarget: scroller ?? window,
  }
})

/** The `.tableWrapper` DOM node of the table containing the selection, if any. */
function tableDom(): HTMLElement | null {
  const current = editor.value
  if (!current) return null
  const { state, view } = current
  const { $from } = state.selection
  let tablePos: number | null = null
  for (let depth = $from.depth; depth > 0; depth--) {
    const role = ($from.node(depth).type.spec as { tableRole?: string }).tableRole
    if (role === 'table') {
      tablePos = $from.before(depth)
      break
    }
  }
  if (tablePos == null && ($from.nodeAfter?.type.spec as { tableRole?: string } | undefined)?.tableRole === 'table') {
    tablePos = $from.pos
  }
  if (tablePos == null) return null
  const dom = view.nodeDOM(tablePos)
  return dom instanceof HTMLElement ? dom : null
}

function currentTableNode(): { node: PMNode; pos: number } | null {
  const current = editor.value
  if (!current) return null
  const selection = current.state.selection
  const $from = selection instanceof CellSelection ? selection.$anchorCell : selection.$from
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === 'table') {
      return { node: $from.node(depth), pos: $from.before(depth) }
    }
  }
  return null
}

const tableCopyState = ref<'idle' | 'copied' | 'failed'>('idle')
let tableCopyTimer = 0

function tableCellClipboardText(cell: PMNode): string {
  const blocks: string[] = []
  cell.descendants((node) => {
    if (node.isTextblock) blocks.push(node.textBetween(0, node.content.size, '\n', '\n'))
  })
  return blocks.join('\n')
}

/** Serial column labels derived from the table's row order (F-06); null for non-serial tables. */
function tableSerialPlanForNode(table: PMNode): SerialRowPlan[] | null {
  if (!table.attrs.serial) return null
  const rows: { cells: TableCellShape[] }[] = []
  table.forEach((rowNode) => {
    const cells: TableCellShape[] = []
    rowNode.forEach((cell) => {
      cells.push({
        type: cell.type.name,
        colspan: Number(cell.attrs.colspan ?? 1),
        rowspan: Number(cell.attrs.rowspan ?? 1),
        colwidth: cell.attrs.colwidth ?? null,
      })
    })
    rows.push({ cells })
  })
  return tableSerialPlan(true, rows)
}

/** Tab/newline-separated text keeps a copied range usable in Excel and Word. */
function tableSelectionText(selection: CellSelection): string {
  const table = selection.$anchorCell.node(-1)
  const map = TableMap.get(table)
  const tableStart = selection.$anchorCell.start(-1)
  const rect = map.rectBetween(selection.$anchorCell.pos - tableStart, selection.$headCell.pos - tableStart)
  const serialPlan = tableSerialPlanForNode(table)
  const entries: TsvCellEntry[] = []
  selection.forEachCell((cell, pos) => {
    const cellRect = map.findCell(pos - tableStart)
    let text = tableCellClipboardText(cell)
    // The stored serial cell is empty; the copied text shows the derived row label instead.
    if (serialPlan && cellRect.left === 0) {
      const label = serialPlan[cellRect.top]?.label
      if (label != null) text = label
    }
    entries.push({ row: cellRect.top, column: cellRect.left, text })
  })
  // Merged cells expand into the rectangle: anchor text once, covered slots stay empty.
  return serializeTableRectTsv(rect, entries)
}

/**
 * Adds the serial labels and equivalent inline styles to the copied `text/html` (F-06,
 * §4.3 复制): the stored attributes stay canonical while the clipboard copy is usable in
 * other editors. The serial text is only written into this clipboard copy, never storage.
 */
function decorateClipboardTableHtml(
  html: string,
  table: PMNode,
  rect: { top: number; left: number },
): string {
  const template = document.createElement('template')
  template.innerHTML = html
  const serialPlan = tableSerialPlanForNode(table)
  const tableElement = template.content.querySelector('table')
  // Marker so Zhixu round-trips (styles/alignment) can be recognised even on plain copies.
  if (tableElement) tableElement.setAttribute('data-zhixu-table', 'true')
  const rows = Array.from((tableElement ?? template.content).querySelectorAll('tr'))
  rows.forEach((rowElement, rowIndex) => {
    const tableRow = rect.top + rowIndex
    const cells = Array.from(rowElement.children).filter(
      (child): child is HTMLTableCellElement => child.tagName === 'TD' || child.tagName === 'TH',
    )
    cells.forEach((cell, cellIndex) => {
      const style = cellInlineStyle({
        backgroundColor: cell.getAttribute('data-bg-color'),
        textAlign: cell.getAttribute('data-text-align'),
        verticalAlign: cell.getAttribute('data-valign'),
      })
      if (style) cell.setAttribute('style', style)
      if (serialPlan && rect.left === 0 && cellIndex === 0) {
        const label = serialPlan[tableRow]?.label
        if (label != null) cell.textContent = label
      }
    })
  })
  template.content.querySelectorAll<HTMLElement>('[data-text-color], [data-text-highlight]').forEach((span) => {
    const color = textColorCss(span.getAttribute('data-text-color'))
    if (color) span.style.color = color
    const highlight = textHighlightCss(span.getAttribute('data-text-highlight'))
    if (highlight) {
      span.style.backgroundColor = highlight
      span.style.borderRadius = '2px'
    }
  })
  return template.innerHTML
}

function flashTableCopyState(state: 'copied' | 'failed'): void {
  tableCopyState.value = state
  clearTimeout(tableCopyTimer)
  tableCopyTimer = window.setTimeout(() => { tableCopyState.value = 'idle' }, 1600)
}

interface TableClipboardPayload {
  html: string
  text: string
}

/** Builds the shared TSV + HTML clipboard payload for a cell selection (PRD F-18 ①). */
function buildTableSelectionPayload(current: Editor, selection: CellSelection): TableClipboardPayload {
  const view = current.view
  const table = selection.$anchorCell.node(-1)
  const map = TableMap.get(table)
  const tableStart = selection.$anchorCell.start(-1)
  const rect = map.rectBetween(selection.$anchorCell.pos - tableStart, selection.$headCell.pos - tableStart)
  return {
    html: decorateClipboardTableHtml(
      view.serializeForClipboard(selection.content()).dom.innerHTML,
      table,
      rect,
    ),
    text: tableSelectionText(selection),
  }
}

/**
 * Copies the current cell selection (or the whole table when `wholeTable` is true / no
 * cell range is selected). Returns whether the clipboard was written.
 */
async function copyTableSelection(
  wholeTable = false,
  wholeTableTarget: { node: PMNode; pos: number } | null = null,
): Promise<boolean> {
  const current = editor.value
  if (!current) return false
  const view = current.view
  let selection: CellSelection
  let clipboardPayload: TableClipboardPayload
  try {
    if (!wholeTable && view.state.selection instanceof CellSelection) {
      selection = view.state.selection
    } else if (!wholeTable && cellRangeMemory?.view === view) {
      selection = CellSelection.create(
        view.state.doc,
        cellRangeMemory.anchorCell,
        cellRangeMemory.headCell,
      )
    } else {
      const table = wholeTableTarget ?? currentTableNode()
      if (!table) return false
      const map = TableMap.get(table.node)
      if (map.map.length === 0) return false
      selection = CellSelection.create(
        view.state.doc,
        table.pos + 1 + map.map[0],
        table.pos + 1 + map.map[map.map.length - 1],
      )
    }
    clipboardPayload = buildTableSelectionPayload(current, selection)
  } catch {
    flashTableCopyState('failed')
    return false
  }
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('Clipboard unavailable')
    await navigator.clipboard.write([new ClipboardItem({
      'text/plain': new Blob([clipboardPayload.text], { type: 'text/plain' }),
      'text/html': new Blob([clipboardPayload.html], { type: 'text/html' }),
    })])
  } catch {
    try {
      await navigator.clipboard.writeText(clipboardPayload.text)
    } catch {
      flashTableCopyState('failed')
      return false
    }
  }
  flashTableCopyState('copied')
  return true
}

/** Clears the selected cells' contents in one undoable transaction (selection preserved). */
function clearTableSelectionContents(): boolean {
  const current = editor.value
  if (!current || !bodyEditable.value) return false
  const handled = clearSelectedTableCells(current.state, current.view.dispatch)
  if (handled) current.view.focus()
  return handled
}

/** ⌘/Ctrl+X over a CellSelection: copy to clipboard, then clear contents (PRD F-18 ④⑤). */
async function cutTableSelection(): Promise<void> {
  const current = editor.value
  if (!current || !bodyEditable.value) return
  if (!(current.state.selection instanceof CellSelection)) return
  const copied = await copyTableSelection()
  if (!copied) return
  clearTableSelectionContents()
}

/** Native copy / cut events (also fired by execCommand): write the shared table payload. */
function handleTableClipboardEvent(view: Editor['view'], event: ClipboardEvent, cut: boolean): boolean {
  const current = editor.value
  if (!current) return false
  const selection = view.state.selection
  if (!(selection instanceof CellSelection)) return false
  if (cut && !bodyEditable.value) return false
  const clipboard = event.clipboardData
  if (!clipboard) return false
  let payload: TableClipboardPayload
  try {
    payload = buildTableSelectionPayload(current, selection)
  } catch {
    return false
  }
  event.preventDefault()
  try { clipboard.clearData?.() } catch { /* ignore */ }
  clipboard.setData('text/plain', payload.text)
  clipboard.setData('text/html', payload.html)
  flashTableCopyState('copied')
  if (cut) {
    clearSelectedTableCells(view.state, view.dispatch)
    view.focus()
  }
  return true
}

/** Places the caret at the start/end of the table cell at (row, column) in `tr`. */
function setTextSelectionInTableCell(
  tr: Transaction,
  tablePos: number,
  table: PMNode,
  map: TableMap,
  row: number,
  column: number,
  where: 'start' | 'end',
): boolean {
  if (row < 0 || column < 0 || row >= map.height || column >= map.width) return false
  const offset = map.positionAt(row, column, table)
  if (offset == null) return false
  const cell = table.nodeAt(offset)
  if (!cell) return false
  const cellPos = tablePos + 1 + offset
  if (where === 'start') {
    tr.setSelection(TextSelection.near(tr.doc.resolve(cellPos + 1), 1))
  } else {
    tr.setSelection(TextSelection.near(tr.doc.resolve(cellPos + cell.nodeSize - 1), -1))
  }
  return true
}

/**
 * Mirrors ProseMirror's `atEndOfCell`: the caret is at the cell edge for the requested
 * axis/direction. Horizontal moves also require the textblock edge (`endOfTextblock`).
 */
function caretAtCellBoundary(
  view: Editor['view'],
  state: EditorState,
  axis: 'horiz' | 'vert',
  dir: 1 | -1,
): boolean {
  const selection = state.selection
  if (!(selection instanceof TextSelection) || !selection.empty) return false
  const { $head } = selection
  for (let depth = $head.depth - 1; depth >= 0; depth--) {
    const parent = $head.node(depth)
    if ((dir < 0 ? $head.index(depth) : $head.indexAfter(depth)) !== (dir < 0 ? 0 : parent.childCount)) {
      return false
    }
    if (parent.type.spec.tableRole === 'cell' || parent.type.spec.tableRole === 'header_cell') {
      const direction = axis === 'vert'
        ? (dir > 0 ? 'down' : 'up')
        : (dir > 0 ? 'right' : 'left')
      return view.endOfTextblock(direction)
    }
  }
  return false
}

/** Exits the table to the adjacent top-level block (serial column must never get the caret). */
function moveSelectionOutsideTable(
  tr: Transaction,
  doc: PMNode,
  tablePos: number,
  table: PMNode,
  direction: 'left' | 'right',
): boolean {
  const pos = direction === 'left' ? tablePos : tablePos + table.nodeSize
  const found = TextSelection.findFrom(doc.resolve(pos), direction === 'left' ? -1 : 1, true)
  if (!found) return false
  const $found = found.$from
  for (let depth = $found.depth; depth > 0; depth--) {
    if ($found.node(depth) === table) return false
  }
  tr.setSelection(found)
  tr.scrollIntoView()
  return true
}

/**
 * Shared table Tab routing used by both ProseMirror's keydown handler and the document
 * capture gate. The capture gate is intentionally registered before the browser's
 * focus traversal and before Tiptap's built-in table/list/code keymaps, so Tab cannot
 * indent a list item, insert a code-block tab, or leave the editor.
 */
function handleTableTabNavigation(view: Editor['view'], event: KeyboardEvent): boolean {
  if (
    event.key !== 'Tab' ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    isImeCompositionEvent(event) ||
    view.composing
  ) return false
  if (
    !props.editable ||
    !bodyEditable.value ||
    !documentEditable.value ||
    !view.editable ||
    openBoardId.value != null ||
    collabReset ||
    collabResetEditingBlocked.value
  ) return false

  const state = view.state
  if (!selectionInTable(state)) return false
  const context = tableCellContextAtSelection(state, event.shiftKey ? 'anchor' : 'head')
  if (!context) return false
  const layout = keyboardTableLayout(tableMenuRows(context.table))
  const serial = context.table.attrs.serial === true
  const plan = planTableTabMove(
    layout,
    { row: context.cellRect.top, column: context.cellRect.left },
    event.shiftKey ? 'backward' : 'forward',
    { serial },
  )
  event.preventDefault()
  clearCellRangeMemory()
  releaseNativeSelectionSync(view)
  cellClickAnchor = null
  if (plan.kind === 'noop') return true
  if (plan.kind === 'cell') {
    const tr = state.tr
    const moved = setTextSelectionInTableCell(
      tr,
      context.tablePos,
      context.table,
      context.map,
      plan.row,
      plan.column,
      'start',
    )
    if (moved) {
      view.dispatch(tr)
      revealSelectionCell(view)
    }
    return true
  }
  if (appendTableRow(state, view.dispatch, context.tablePos, plan.column)) {
    revealSelectionCell(view)
  }
  return true
}

/**
 * Table keyboard handling (PRD F-20 / AC-24), run before ProseMirror's table keymap:
 * Tab / Shift+Tab, boundary arrows, Esc from CellSelection, cell-select then select-all
 * for Mod-A, Delete/Backspace clearing, and copy/cut shortcuts. IME composition and
 * ordinary in-cell text editing are left to the default handlers.
 */
function handleEditorKeyDown(view: Editor['view'], event: KeyboardEvent): boolean {
  if (isImeCompositionEvent(event) || view.composing) return false
  const current = editor.value
  if (!current) return false
  const state = view.state
  const selection = state.selection
  const key = event.key
  const lower = key.length === 1 ? key.toLowerCase() : key
  const mod = event.metaKey || event.ctrlKey
  const plainMod = mod && !event.altKey && !event.shiftKey
  const slashMenuActive = !!(SLASH_COMMANDS_KEY.getState(state) as { active?: boolean } | undefined)?.active

  if (isLinkShortcutEvent(event)) {
    if (!canEditLinks.value) return false
    // AppShell listens for Ctrl/⌘+K on window to open global search. Consume the shortcut
    // here so a focused, editable body gets the link entry instead (PRD F-9/AC-31).
    event.preventDefault()
    event.stopPropagation()
    openLinkEditorFromSelection()
    return true
  }

  if (
    mod &&
    selection instanceof TextSelection &&
    tableCellContextForSelection(state)
  ) {
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1] ??
      (/^[1-9]$/.test(key) ? key : '')
    const letter = /^Key([A-Za-z])$/.exec(event.code)?.[1]?.toLowerCase() ?? lower
    let runShortcut: (() => boolean) | null = null
    const closed = () => current.chain().focus().command(({ tr }) => {
      closeHistory(tr)
      return true
    })
    if (event.altKey && !event.shiftKey && ['1', '2', '3'].includes(digit)) {
      const level = Number(digit) as 1 | 2 | 3
      runShortcut = () => closed().toggleHeading({ level }).run()
    } else if (!event.altKey && event.shiftKey && digit === '7') {
      runShortcut = () => closed().toggleOrderedList().run()
    } else if (!event.altKey && event.shiftKey && digit === '8') {
      runShortcut = () => closed().toggleBulletList().run()
    } else if (!event.altKey && event.shiftKey && digit === '9') {
      runShortcut = () => closed().toggleTaskList().run()
    } else if (!event.altKey && event.shiftKey && letter === 'b') {
      runShortcut = () => closed().toggleBlockquote().run()
    } else if (event.altKey && !event.shiftKey && letter === 'c') {
      runShortcut = () => closed().toggleCodeBlock().run()
    }
    if (runShortcut) {
      event.preventDefault()
      event.stopPropagation()
      const changed = runShortcut()
      if (changed) {
        editorFocused.value = current.view.hasFocus()
        refreshBlockCursorLayout()
        scheduleRefreshTableCellInsertTarget()
      }
      return true
    }
  }

  if (!mod && selectionInTable(state) && !insertMenuOpen.value && !tableBlockMenuOpen.value && openBoardId.value == null) {
    const scroller = pageScroller()
    if (scroller) {
      const pageScroll = planTablePageScroll(event, {
        scrollTop: scroller.scrollTop,
        clientHeight: scroller.clientHeight,
        maxScrollTop: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
      })
      if (pageScroll) {
        scroller.scrollTop = pageScroll.scrollTop
        event.preventDefault()
        return true
      }
    }
  }

  if (plainMod && lower === 'a') {
    if (!bodyEditable.value) return false
    if (selection instanceof CellSelection) {
      if (!tableCellContextForSelection(state)) return false
      if (planTableModA('cell-selection') !== 'select-all') return false
      selectAll(state, (tr) => view.dispatch(tr))
      return true
    }
    if (selection instanceof TextSelection) {
      const context = tableCellContextForSelection(state)
      if (!context) return false
      if (planTableModA('text-in-cell') !== 'select-cell') return false
      const tr = state.tr.setSelection(CellSelection.create(state.doc, context.cellPos, context.cellPos))
      view.dispatch(tr)
      return true
    }
    return false
  }

  if (plainMod && lower === 'c') {
    if (!(selection instanceof CellSelection)) return false
    if (!tableCellContextForSelection(state)) return false
    void copyTableSelection()
    return true
  }

  if (plainMod && lower === 'x') {
    if (!bodyEditable.value) return false
    if (!(selection instanceof CellSelection)) return false
    if (!tableCellContextForSelection(state)) return false
    void cutTableSelection()
    return true
  }

  if ((key === 'Delete' || key === 'Backspace') && !event.altKey && !event.shiftKey) {
    if (!bodyEditable.value) return false
    if (!(selection instanceof CellSelection)) return false
    if (!tableCellContextForSelection(state)) return false
    clearSelectedTableCells(state, view.dispatch)
    return true
  }

  if (key === 'Escape') {
    if (!bodyEditable.value) return false
    if (selection instanceof CellSelection) {
      if (!tableCellContextForSelection(state)) return false
      const anchor = selection.$anchorCell
      const tr = state.tr
      tr.setSelection(TextSelection.near(tr.doc.resolve(anchor.pos + 1), 1))
      view.dispatch(tr)
      return true
    }
    if (selection instanceof TextSelection && !selection.empty && selectionInTable(state)) {
      // AC-11: the first Esc may have closed a toolbar popover; the next one collapses
      // the text selection, which also makes the table toolbar hide.
      view.dispatch(state.tr.setSelection(
        TextSelection.near(state.doc.resolve(selection.from), 1),
      ))
      return true
    }
    return false
  }

  if (key === 'Tab' && !mod && !event.altKey) {
    if (handleTableTabNavigation(view, event)) return true
    if (!bodyEditable.value) return false
    // Top-level paragraphs and headings use flat data-indent; lists and code blocks return
    // handled=false so their own Tab/Shift+Tab shortcuts continue unchanged.
    const indent = applyBlockIndent(state, event.shiftKey ? 'out' : 'in')
    if (!indent.handled) return false
    if (indent.transaction) view.dispatch(indent.transaction)
    return true
  }

  const arrowDirection: TableArrowDirection | null =
    key === 'ArrowLeft' ? 'left'
      : key === 'ArrowRight' ? 'right'
        : key === 'ArrowUp' ? 'up'
          : key === 'ArrowDown' ? 'down'
            : null
  if (arrowDirection && !slashMenuActive) {
    if (event.shiftKey || event.altKey || mod) return false
    if (!bodyEditable.value) return false
    if (!(selection instanceof TextSelection) || !selection.empty) return false
    const context = tableCellContextAtSelection(state, 'head')
    if (!context) return false
    const axis = arrowDirection === 'left' || arrowDirection === 'right' ? 'horiz' : 'vert'
    const dir: 1 | -1 = arrowDirection === 'right' || arrowDirection === 'down' ? 1 : -1
    if (!caretAtCellBoundary(view, state, axis, dir)) return false
    const layout = keyboardTableLayout(tableMenuRows(context.table))
    const serial = context.table.attrs.serial === true
    const plan = planTableArrowMove(
      layout,
      { row: context.cellRect.top, column: context.cellRect.left },
      arrowDirection,
      { serial },
    )
    if (!plan) {
      if (serial && axis === 'horiz') {
        const tr = state.tr
        if (moveSelectionOutsideTable(
          tr,
          state.doc,
          context.tablePos,
          context.table,
          arrowDirection === 'left' ? 'left' : 'right',
        )) {
          view.dispatch(tr)
        }
        return true
      }
      return false
    }
    const tr = state.tr
    const where = arrowDirection === 'left' ? 'end' : 'start'
    if (!setTextSelectionInTableCell(
      tr,
      context.tablePos,
      context.table,
      context.map,
      plan.row,
      plan.column,
      where,
    )) return false
    view.dispatch(tr)
    revealSelectionCell(view)
    return true
  }
  return false
}

async function copyWholeTable(): Promise<void> {
  const copied = await copyTableSelection(true, tableMenuNode())
  closeTableBlockMenu(false)
  if (copied) toast('已复制整张表格')
  else toast('复制失败', 'error')
}

async function cutWholeTable(): Promise<void> {
  const copied = await copyTableSelection(true, tableMenuNode())
  if (!copied) {
    closeTableBlockMenu(false)
    toast('复制失败', 'error')
    return
  }
  deleteWholeTable()
  toast('已剪切整张表格')
}

/** Removes the whole table in a single undoable transaction (PRD F-13/F-16). */
function deleteWholeTable(): void {
  const current = editor.value
  if (!current || !bodyEditable.value) return
  const target = tableMenuNode()
  closeTableBlockMenu(false)
  if (!target) return
  const selectionTable = currentTableNode()
  if (selectionTable && selectionTable.pos === target.pos) {
    current.chain().focus().deleteTable().run()
    return
  }
  current.view.dispatch(current.state.tr.delete(target.pos, target.pos + target.node.nodeSize))
  current.commands.focus()
}

/** The zero-based row and column of the cell containing the current selection. */
function tableCellAtSelection(
  state: Editor['state'],
): { row: number; column: number; cell: PMNode; table: PMNode; tablePos: number } | null {
  const selection = state.selection
  const $from = selection instanceof CellSelection ? selection.$anchorCell : selection.$from
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name !== 'table') continue
    const table = $from.node(depth)
    const tablePos = $from.before(depth)
    for (let cellDepth = $from.depth; cellDepth > depth; cellDepth--) {
      const cell = $from.node(cellDepth)
      if (cell.type.name !== 'tableCell' && cell.type.name !== 'tableHeader') continue
      try {
        const rect = TableMap.get(table).findCell($from.before(cellDepth) - (tablePos + 1))
        return { row: rect.top, column: rect.left, cell, table, tablePos }
      } catch {
        return null
      }
    }
  }
  return null
}

/** The caret's zero-based row and column in a table, and the cell it is in. */
function tableCursorCell(found: { node: PMNode; pos: number }): { row: number; column: number; cell: PMNode } | null {
  const current = editor.value
  if (!current) return null
  const cell = tableCellAtSelection(current.state)
  if (!cell || cell.tablePos !== found.pos) return null
  return { row: cell.row, column: cell.column, cell: cell.cell }
}

/** Position the caret in a cell of the table at `tablePos`. */
function selectTableCell(tablePos: number, row: number, column: number, transaction: Transaction): boolean {
  const table = transaction.doc.nodeAt(tablePos)
  if (!table || table.type.name !== 'table') return false
  const map = TableMap.get(table)
  if (row < 0 || column < 0 || row >= map.height || column >= map.width) return false
  const cellPos = tablePos + 1 + map.positionAt(row, column, table) + 1
  transaction.setSelection(TextSelection.near(transaction.doc.resolve(cellPos)))
  return true
}

/** The first content position of the cell at `row`/`column`, used by table inserts. */
function tableInsertTarget(
  state: Editor['state'],
  kind: 'row' | 'column',
  placement: 'before' | 'after',
): { tablePos: number; row: number; column: number } | null {
  const cell = tableCellAtSelection(state)
  if (!cell) return null
  return {
    tablePos: cell.tablePos,
    row: kind === 'row' ? cell.row + (placement === 'after' ? 1 : 0) : cell.row,
    column: kind === 'column' ? cell.column + (placement === 'after' ? 1 : 0) : cell.column,
  }
}

/** The sticky setting written by versions before rows and columns kept their own flags. */
function legacyTableSticky(table: PMNode): { row: boolean; column: boolean } {
  const value = table.attrs.stickyHeader
  return { row: value === 'row' || value === 'both', column: value === 'column' || value === 'both' }
}

function tableStickyFlags(table: PMNode): { rows: Set<number>; columns: Set<number> } {
  const rows = new Set<number>()
  table.forEach((row, _offset, index) => {
    if (row.attrs.stickyRow) rows.add(index)
  })
  const columns = new Set<number>()
  const map = TableMap.get(table)
  const seen = new Set<number>()
  for (const offset of map.map) {
    if (seen.has(offset)) continue
    seen.add(offset)
    const cell = table.nodeAt(offset)
    if (!cell?.attrs.stickyColumn) continue
    const rect = map.findCell(offset)
    for (let column = rect.left; column < rect.right; column++) columns.add(column)
  }
  return { rows, columns }
}

function tableHeaderFlags(table: PMNode): { row: boolean; column: boolean } {
  const isHeader = (cell: PMNode | null) => cell?.type.name === 'tableHeader'
  const firstRow = table.firstChild
  const row = !!firstRow && firstRow.childCount > 0 &&
    Array.from({ length: firstRow.childCount }, (_, index) => firstRow.child(index)).every(isHeader)
  const columnIndex = table.attrs.serial ? 1 : 0
  let column = table.childCount > 0 && columnIndex < TableMap.get(table).width
  table.forEach((rowNode) => {
    if (!column) return
    const cell = columnIndex < rowNode.childCount ? rowNode.child(columnIndex) : null
    if (!isHeader(cell)) column = false
  })
  return { row, column }
}

const tableHeaderState = computed(() => {
  void editorRevision.value
  const found = currentTableNode()
  return found ? tableHeaderFlags(found.node) : { row: false, column: false }
})

function applyTableHeaderAxis(axis: 'row' | 'column', enabled: boolean): void {
  const current = editor.value
  const found = currentTableNode()
  if (!current || !found) return
  const flags = tableHeaderFlags(found.node)
  const next = { row: flags.row, column: flags.column }
  next[axis] = enabled
  const headerType = current.schema.nodes.tableHeader
  const cellType = current.schema.nodes.tableCell
  if (!headerType || !cellType) return
  const headerColumnIndex = found.node.attrs.serial ? 1 : 0
  const tr = current.state.tr
  let rowIndex = 0
  found.node.forEach((rowNode, rowOffset) => {
    let cellIndex = 0
    rowNode.forEach((cell, cellOffset) => {
      const inRow = rowIndex === 0
      const inColumn = cellIndex === headerColumnIndex
      if ((axis === 'row' && inRow) || (axis === 'column' && inColumn)) {
        const isCell = cell.type.name === 'tableCell' || cell.type.name === 'tableHeader'
        if (isCell) {
          const shouldBeHeader = (next.row && inRow) || (next.column && inColumn)
          const target = shouldBeHeader ? headerType : cellType
          if (cell.type !== target) {
            tr.setNodeMarkup(found.pos + 1 + rowOffset + 1 + cellOffset, target, cell.attrs, cell.marks)
          }
        }
      }
      cellIndex++
    })
    rowIndex++
  })
  if (tr.docChanged) current.view.dispatch(tr)
  current.commands.focus()
}

function toggleTableHeaderRow(): void {
  const found = currentTableNode()
  if (!found) return
  applyTableHeaderAxis('row', !tableHeaderFlags(found.node).row)
}

function toggleTableHeaderColumn(): void {
  const found = currentTableNode()
  if (!found) return
  applyTableHeaderAxis('column', !tableHeaderFlags(found.node).column)
}

const tableSerialState = computed(() => {
  void editorRevision.value
  return !!currentTableNode()?.node.attrs.serial
})

/** Every cell in the generated left column is an empty paragraph until numbering is off. */
function firstColumnCanBeRemoved(table: PMNode): boolean {
  const map = TableMap.get(table)
  if (map.width <= 1) return false
  const seen = new Set<number>()
  for (let row = 0; row < map.height; row++) {
    const offset = map.map[row * map.width]
    if (offset == null || seen.has(offset)) continue
    seen.add(offset)
    const cell = table.nodeAt(offset)
    if (!cell) return false
    if (Number(cell.attrs.colspan ?? 1) !== 1 || Number(cell.attrs.rowspan ?? 1) !== 1) return false
    if (cell.textContent.trim() || cell.content.childCount !== 1) return false
    const paragraph = cell.firstChild
    if (paragraph?.type.name !== 'paragraph' || paragraph.content.size > 0) return false
  }
  return true
}

function firstCellContentPos(table: PMNode, tablePos: number): number | null {
  const map = TableMap.get(table)
  const offset = map.map[0]
  return offset == null ? null : tablePos + 1 + offset + 1
}

function setTableSerialEnabled(found: { node: PMNode; pos: number }, enabled: boolean): void {
  const current = editor.value
  if (!current) return
  const sticky = tableStickyFlags(found.node)
  const legacy = legacyTableSticky(found.node)
  const stickyRows = new Set(sticky.rows)
  if (legacy.row) stickyRows.add(0)
  const keepFirstColumnSticky = sticky.columns.has(0) || legacy.column

  if (enabled) {
    const contentPos = firstCellContentPos(found.node, found.pos)
    if (contentPos == null) return
    const targetState = current.state.apply(
      current.state.tr.setSelection(TextSelection.near(current.state.doc.resolve(contentPos))),
    )
    let transaction = targetState.tr
    const inserted = addColumnBefore(targetState, (next) => { transaction = next })
    if (!inserted) return
    transaction.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, serial: true })
    current.view.dispatch(transaction)
    if (keepFirstColumnSticky) {
      const table = current.view.state.doc.nodeAt(found.pos)
      if (table) setTableStickyFlags({ node: table, pos: found.pos }, stickyRows, new Set([0]))
    }
    current.commands.focus()
    return
  }

  const contentPos = firstCellContentPos(found.node, found.pos)
  if (contentPos == null || !firstColumnCanBeRemoved(found.node)) {
    current.view.dispatch(current.state.tr.setNodeMarkup(found.pos, undefined, {
      ...found.node.attrs,
      serial: false,
    }))
    current.commands.focus()
    return
  }

  const targetState = current.state.apply(
    current.state.tr.setSelection(TextSelection.near(current.state.doc.resolve(contentPos))),
  )
  let transaction = targetState.tr
  const deleted = deleteTableColumns(targetState, (next) => { transaction = next })
  if (!deleted) return
  transaction.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, serial: false })
  current.view.dispatch(transaction)
  if (keepFirstColumnSticky) {
    const table = current.view.state.doc.nodeAt(found.pos)
    if (table) setTableStickyFlags({ node: table, pos: found.pos }, stickyRows, new Set([0]))
  }
  current.commands.focus()
}

function toggleTableSerial(): void {
  const found = currentTableNode()
  if (!found) return
  setTableSerialEnabled(found, !found.node.attrs.serial)
}

const tableStickyState = computed(() => {
  void editorRevision.value
  const found = currentTableNode()
  if (!found) return { row: false, column: false, active: false }
  const cursor = tableCursorCell(found)
  const legacy = legacyTableSticky(found.node)
  const flags = tableStickyFlags(found.node)
  const active = flags.rows.size > 0 || flags.columns.size > 0 || legacy.row || legacy.column
  if (!cursor) return { row: false, column: false, active }
  return {
    row: flags.rows.has(cursor.row) || (legacy.row && cursor.row === 0),
    column: flags.columns.has(cursor.column) || (legacy.column && cursor.column === 0),
    active,
  }
})

/** Writes one sticky row and one sticky column at most, converting the legacy setting. */
function setTableStickyFlags(found: { node: PMNode; pos: number }, rows: Set<number>, columns: Set<number>): void {
  const current = editor.value
  if (!current) return
  const tr = current.state.tr
  const map = TableMap.get(found.node)
  let rowIndex = 0
  found.node.forEach((row, offset) => {
    const wanted = rows.has(rowIndex)
    if (!!row.attrs.stickyRow !== wanted) {
      tr.setNodeMarkup(found.pos + 1 + offset, undefined, { ...row.attrs, stickyRow: wanted })
    }
    rowIndex++
  })
  const stickyCells = new Set<number>()
  for (const column of columns) {
    if (column < 0 || column >= map.width) continue
    for (const offset of map.cellsInRect({ left: column, right: column + 1, top: 0, bottom: map.height })) {
      stickyCells.add(offset)
    }
  }
  const seen = new Set<number>()
  for (const offset of map.map) {
    if (seen.has(offset)) continue
    seen.add(offset)
    const cell = found.node.nodeAt(offset)
    if (!cell) continue
    const wanted = stickyCells.has(offset)
    if (!!cell.attrs.stickyColumn !== wanted) {
      tr.setNodeMarkup(found.pos + 1 + offset, undefined, { ...cell.attrs, stickyColumn: wanted })
    }
  }
  const legacy = legacyTableSticky(found.node)
  if (legacy.row || legacy.column) {
    tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, stickyHeader: 'none' })
  }
  if (tr.docChanged) current.view.dispatch(tr)
  current.commands.focus()
}

function toggleTableStickyRow(): void {
  const found = currentTableNode()
  if (!found) return
  const cursor = tableCursorCell(found)
  if (!cursor) return
  const flags = tableStickyFlags(found.node)
  const legacy = legacyTableSticky(found.node)
  const rows = new Set(flags.rows)
  if (legacy.row) rows.add(0)
  const columns = new Set(flags.columns)
  if (legacy.column) columns.add(0)
  if (rows.has(cursor.row)) rows.clear()
  else {
    rows.clear()
    rows.add(cursor.row)
  }
  setTableStickyFlags(found, rows, columns)
}

function toggleTableStickyColumn(): void {
  const found = currentTableNode()
  if (!found) return
  const cursor = tableCursorCell(found)
  if (!cursor) return
  const flags = tableStickyFlags(found.node)
  const legacy = legacyTableSticky(found.node)
  const rows = new Set(flags.rows)
  if (legacy.row) rows.add(0)
  const columns = new Set(flags.columns)
  if (legacy.column) columns.add(0)
  if (columns.has(cursor.column)) columns.clear()
  else {
    columns.clear()
    columns.add(cursor.column)
  }
  setTableStickyFlags(found, rows, columns)
}

function clearTableSticky(): void {
  const found = currentTableNode()
  if (!found) return
  setTableStickyFlags(found, new Set(), new Set())
}

/** Rows of the table menu model from a ProseMirror table node (including sticky flags). */
function tableMenuRows(node: PMNode): TableMenuRowShape[] {
  const rows: TableMenuRowShape[] = []
  node.forEach((row) => {
    const cells: TableMenuCellShape[] = []
    row.forEach((cell) => {
      cells.push({
        type: cell.type.name,
        colspan: Number(cell.attrs.colspan ?? 1),
        rowspan: Number(cell.attrs.rowspan ?? 1),
        colwidth: (cell.attrs.colwidth ?? null) as TableCellShape['colwidth'],
        stickyColumn: cell.attrs.stickyColumn === true,
      })
    })
    rows.push({ stickyRow: row.attrs.stickyRow === true, cells })
  })
  return rows
}

function legacyStickyHeaderValue(node: PMNode): string {
  return typeof node.attrs.stickyHeader === 'string' ? node.attrs.stickyHeader : 'none'
}

/** Single transaction: title row = header row + first row sticky (PRD F-14). */
function toggleTableTitleRow(): void {
  const current = editor.value
  const found = tableMenuNode()
  if (!current || !found || !bodyEditable.value) return
  const rows = tableMenuRows(found.node)
  const serial = !!found.node.attrs.serial
  const plan = planTitleRowToggle(rows, {
    serial,
    legacyStickyHeader: legacyStickyHeaderValue(found.node),
  })
  const headerPlan = planTableHeaderCells(rows, { row: plan.headerRow, column: plan.headerColumn }, { serial })
  const headerType = current.schema.nodes.tableHeader
  const cellType = current.schema.nodes.tableCell
  if (!headerType || !cellType) return
  const stickyRows = new Set(plan.stickyRows)
  const stickyCells = new Set<number>()
  const map = TableMap.get(found.node)
  for (const column of plan.stickyColumns) {
    if (column < 0 || column >= map.width) continue
    for (const offset of map.cellsInRect({ left: column, right: column + 1, top: 0, bottom: map.height })) {
      stickyCells.add(offset)
    }
  }
  const tr = current.state.tr
  let rowIndex = 0
  found.node.forEach((rowNode, rowOffset) => {
    const rowPosition = found.pos + 1 + rowOffset
    const wantedRowSticky = stickyRows.has(rowIndex)
    if (!!rowNode.attrs.stickyRow !== wantedRowSticky) {
      tr.setNodeMarkup(rowPosition, undefined, { ...rowNode.attrs, stickyRow: wantedRowSticky })
    }
    let cellIndex = 0
    rowNode.forEach((cell, cellOffset) => {
      const isCell = cell.type.name === 'tableCell' || cell.type.name === 'tableHeader'
      if (isCell) {
        const cellPosition = rowPosition + 1 + cellOffset
        const offset = cellPosition - (found.pos + 1)
        const shouldBeHeader = headerPlan[rowIndex]?.[cellIndex] ?? false
        const targetType = shouldBeHeader ? headerType : cellType
        const wantedCellSticky = stickyCells.has(offset)
        if (cell.type !== targetType || !!cell.attrs.stickyColumn !== wantedCellSticky) {
          tr.setNodeMarkup(cellPosition, targetType, { ...cell.attrs, stickyColumn: wantedCellSticky }, cell.marks)
        }
      }
      cellIndex++
    })
    rowIndex++
  })
  if (plan.clearLegacy) {
    tr.setNodeMarkup(found.pos, undefined, { ...found.node.attrs, stickyHeader: 'none' })
  }
  if (tr.docChanged) current.view.dispatch(tr)
  current.commands.focus()
}

/** Single transaction: title column = first column header, skipping the serial column. */
function toggleTableTitleColumn(): void {
  const current = editor.value
  const found = tableMenuNode()
  if (!current || !found || !bodyEditable.value) return
  const rows = tableMenuRows(found.node)
  const serial = !!found.node.attrs.serial
  const plan = planTitleColumnToggle(rows, {
    serial,
    legacyStickyHeader: legacyStickyHeaderValue(found.node),
  })
  const headerPlan = planTableHeaderCells(rows, { row: plan.headerRow, column: plan.headerColumn }, { serial })
  const headerType = current.schema.nodes.tableHeader
  const cellType = current.schema.nodes.tableCell
  if (!headerType || !cellType) return
  const tr = current.state.tr
  let rowIndex = 0
  found.node.forEach((rowNode, rowOffset) => {
    const rowPosition = found.pos + 1 + rowOffset
    let cellIndex = 0
    rowNode.forEach((cell, cellOffset) => {
      const isCell = cell.type.name === 'tableCell' || cell.type.name === 'tableHeader'
      if (isCell) {
        const shouldBeHeader = headerPlan[rowIndex]?.[cellIndex] ?? false
        const targetType = shouldBeHeader ? headerType : cellType
        if (cell.type !== targetType) {
          tr.setNodeMarkup(rowPosition + 1 + cellOffset, targetType, cell.attrs, cell.marks)
        }
      }
      cellIndex++
    })
    rowIndex++
  })
  if (tr.docChanged) current.view.dispatch(tr)
  current.commands.focus()
}

/** F-15: equalise data columns over their current total width; serial column stays fixed. */
function equalizeTableColumns(): void {
  const current = editor.value
  const found = tableMenuNode()
  if (!current || !found || !bodyEditable.value) return
  const rows = tableMenuRows(found.node)
  const serial = !!found.node.attrs.serial
  const widths = equalizeColumnWidths(rows, { serial })
  if (!widths) {
    current.commands.focus()
    return
  }
  const layout = layoutTableRows(rows)
  const tr = current.state.tr
  let rowIndex = 0
  found.node.forEach((rowNode, rowOffset) => {
    const rowPosition = found.pos + 1 + rowOffset
    let cellIndex = 0
    rowNode.forEach((cell, cellOffset) => {
      const isCell = cell.type.name === 'tableCell' || cell.type.name === 'tableHeader'
      if (isCell) {
        const start = layout.rows[rowIndex]?.starts[cellIndex] ?? cellIndex
        const colspan = Number(cell.attrs.colspan ?? 1)
        const nextColwidth = colwidthForCell(widths, start, colspan)
        const currentColwidth = cell.attrs.colwidth ?? null
        if (nextColwidth && JSON.stringify(currentColwidth) !== JSON.stringify(nextColwidth)) {
          tr.setNodeMarkup(rowPosition + 1 + cellOffset, undefined, {
            ...cell.attrs,
            colwidth: nextColwidth,
          })
        }
      }
      cellIndex++
    })
    rowIndex++
  })
  if (tr.docChanged) current.view.dispatch(tr)
  current.commands.focus()
}

interface SelectedCellEntry {
  node: PMNode
  pos: number
}

/** Cells targeted by cell style commands: every CellSelection cell, or the caret's cell. */
function selectedCellEntries(current: Editor): SelectedCellEntry[] {
  const selection = current.state.selection
  if (selection instanceof CellSelection) {
    const entries: SelectedCellEntry[] = []
    selection.forEachCell((node, pos) => entries.push({ node, pos }))
    return entries
  }
  const $pos = selection.$from
  for (let depth = $pos.depth; depth > 0; depth--) {
    const role = ($pos.node(depth).type.spec as { tableRole?: string }).tableRole
    if (role === 'cell' || role === 'header_cell') {
      return [{ node: $pos.node(depth), pos: $pos.before(depth) }]
    }
  }
  return []
}

/**
 * Applies one cell attribute across the selected cells in a single transaction (1 undo
 * step), also working for a plain text caret/selection inside one cell.
 */
function applyCellAttribute(
  name: 'backgroundColor' | 'textAlign' | 'verticalAlign',
  value: string | null,
): boolean {
  const current = editor.value
  if (!current || !bodyEditable.value) return false
  const entries = selectedCellEntries(current)
  if (entries.length === 0) return false
  const tr = current.state.tr
  for (const { node, pos } of entries) {
    if ((node.attrs as Record<string, unknown>)[name] === value) continue
    tr.setNodeMarkup(pos, undefined, { ...node.attrs, [name]: value })
  }
  if (tr.docChanged) current.view.dispatch(tr)
  current.commands.focus()
  return true
}

function setCellBg(color: string | null): void {
  const normalized = color == null ? null : normalizeBgColor(color)
  if (color != null && !normalized) return
  applyCellAttribute('backgroundColor', normalized)
}

function setCellAlign(align: string): void {
  const normalized = normalizeTextAlign(align)
  if (!normalized) return
  applyCellAttribute('textAlign', normalized)
}

function setCellValign(align: string): void {
  const normalized = normalizeValign(align)
  if (!normalized) return
  applyCellAttribute('verticalAlign', normalized)
}

function selectionInTable(state: EditorState): boolean {
  const selection = state.selection
  const $from = selection instanceof CellSelection ? selection.$anchorCell : selection.$from
  for (let depth = $from.depth; depth > 0; depth--) {
    if ($from.node(depth).type.name === 'table') return true
  }
  return false
}

/** Generic text bubble visibility (PRD §4.1.2): hidden inside a table, table toolbar takes over. */
function textBubbleVisible({ editor: ed, state }: { editor: { isActive: (name: string) => boolean }; state: EditorState }): boolean {
  return !state.selection.empty &&
    !(state.selection instanceof CellSelection) &&
    !ed.isActive('image') &&
    !ed.isActive('codeBlock') &&
    !ed.isActive('table') &&
    !selectionInTable(state)
}

/** The formatting toolbar only appears while this editor may change the document. */
function editTextBubbleVisible(args: { editor: { isActive: (name: string) => boolean }; state: EditorState }): boolean {
  return bodyEditable.value && textBubbleVisible(args)
}

/** Read-only documents keep the comment entry but lose every formatting action. */
function commentTextBubbleVisible(args: { editor: { isActive: (name: string) => boolean }; state: EditorState }): boolean {
  return !bodyEditable.value && props.commentable !== false && textBubbleVisible(args)
}

function tableToolbarSelectionActive(state: EditorState): boolean {
  const selection = state.selection
  return selection instanceof CellSelection || (!selection.empty && selectionInTable(state))
}

function tableToolbarEditingAllowed(current: Editor | null | undefined): boolean {
  return !!current &&
    props.editable &&
    bodyEditable.value &&
    documentEditable.value &&
    current.isEditable &&
    openBoardId.value == null &&
    !collabReset &&
    !collabResetEditingBlocked.value
}

function tableToolbarHasFocus(element?: HTMLElement | null): boolean {
  const active = document.activeElement
  if (!(active instanceof Node)) return false
  const rootElement = element ??
    editorRoot.value?.querySelector<HTMLElement>('.table-tools') ??
    null
  return !!rootElement && rootElement.contains(active)
}

/** AC-11: no toolbar for a bare caret; keep it while focus is inside the toolbar. */
function shouldShowTableToolbar({
  element,
  state,
}: {
  element: HTMLElement
  state: EditorState
}): boolean {
  const current = editor.value
  if (!current || !tableToolbarEditingAllowed(current)) return false
  const selection = state.selection
  return computeTableToolbarVisibility({
    editable: true,
    selectionKind: selection instanceof CellSelection
      ? 'cell'
      : selection.empty ? 'none' : 'text',
    inTable: selectionInTable(state),
    editorFocused: current.view.hasFocus(),
    toolbarFocused: tableToolbarHasFocus(element),
  })
}

const tableToolbarActive = computed<boolean>(() => {
  void editorRevision.value
  const current = editor.value
  return tableToolbarEditingAllowed(current) &&
    !!current &&
    tableToolbarSelectionActive(current.state) &&
    selectionInTable(current.state)
})

const tableToolbarInfo = computed<TableToolbarInfo>(() => {
  void editorRevision.value
  const empty: TableToolbarInfo = {
    mode: 'text',
    hasTextSelection: false,
    canMerge: false,
    canSplit: false,
    serialIncluded: false,
    rowsSelected: false,
    columnsSelected: false,
    textBlockStyle: null,
  }
  const current = editor.value
  if (!current || !bodyEditable.value) return empty
  const found = currentTableNode()
  if (!found) return empty
  const rows = tableMenuRows(found.node)
  const serial = !!found.node.attrs.serial
  const selection = current.state.selection
  if (selection instanceof CellSelection) {
    const table = selection.$anchorCell.node(-1)
    const map = TableMap.get(table)
    const tableStart = selection.$anchorCell.start(-1)
    const rect = map.rectBetween(selection.$anchorCell.pos - tableStart, selection.$headCell.pos - tableStart)
    const description = describeTableSelection(rows, rect, { serial })
    return {
      mode: description.mode,
      hasTextSelection: false,
      canMerge: description.canMerge,
      canSplit: description.canSplit,
      serialIncluded: description.serialIncluded,
      rowsSelected: description.rowsSelected,
      columnsSelected: description.columnsSelected,
      textBlockStyle: cellTextBlockStyleForCellSelection(current.state),
    }
  }
  const description = describeTableSelection(rows, null, { serial })
  return {
    mode: 'text',
    hasTextSelection: !selection.empty && selection.from !== selection.to,
    canMerge: description.canMerge,
    canSplit: description.canSplit,
    serialIncluded: false,
    rowsSelected: false,
    columnsSelected: false,
    textBlockStyle: cellTextBlockStyleForSelection(current.state),
  }
})

const tableToolbarState = computed<TableToolbarState>(() => {
  void editorRevision.value
  const current = editor.value
  const fallback: TableToolbarState = {
    backgroundColor: null,
    backgroundColorMixed: false,
    textAlign: null,
    textAlignMixed: false,
    verticalAlign: null,
    verticalAlignMixed: false,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    code: false,
    textColor: null,
    textColorMixed: false,
    textHighlight: null,
    textHighlightMixed: false,
    link: false,
    headerRow: false,
    headerColumn: false,
    serial: false,
    stickyRow: false,
    stickyColumn: false,
    stickyActive: false,
    copyState: tableCopyState.value,
  }
  if (!current || !bodyEditable.value) return fallback
  const entries = selectedCellEntries(current)
  const bg = summarizeCellAttribute(entries.map(({ node }) => normalizeBgColor(node.attrs.backgroundColor)))
  const textAlign = summarizeCellAttribute(entries.map(({ node }) => normalizeTextAlign(node.attrs.textAlign)))
  const verticalAlign = summarizeCellAttribute(entries.map(({ node }) => normalizeValign(node.attrs.verticalAlign)))
  const header = tableHeaderState.value
  const sticky = tableStickyState.value
  const selection = current.state.selection
  const hasTextRange = selection instanceof CellSelection || !selection.empty
  const boldSummary = summarizeMarkInSelection(current.state, 'bold')
  const italicSummary = summarizeMarkInSelection(current.state, 'italic')
  const underlineSummary = summarizeMarkInSelection(current.state, 'underline')
  const strikeSummary = summarizeMarkInSelection(current.state, 'strike')
  const codeSummary = summarizeMarkInSelection(current.state, 'code')
  const linkSummary = summarizeMarkInSelection(current.state, 'link')
  const colorSummary = summarizeMarkInSelection(current.state, 'textColor')
  const highlightSummary = summarizeMarkInSelection(current.state, 'textHighlight')
  const sortedColor = colorSummary.hasText && !colorSummary.mixed
    ? normalizeTextColor(colorSummary.value)
    : colorSummary.hasText ? null : normalizeTextColor(current.getAttributes('textColor').value)
  const sortedHighlight = highlightSummary.hasText && !highlightSummary.mixed
    ? normalizeTextHighlight(highlightSummary.value)
    : highlightSummary.hasText ? null : normalizeTextHighlight(current.getAttributes('textHighlight').value)
  return {
    backgroundColor: bg.mixed ? null : bg.value,
    backgroundColorMixed: bg.mixed,
    textAlign: textAlign.mixed ? null : textAlign.value,
    textAlignMixed: textAlign.mixed,
    verticalAlign: verticalAlign.mixed ? null : verticalAlign.value,
    verticalAlignMixed: verticalAlign.mixed,
    bold: hasTextRange ? boldSummary.active : current.isActive('bold'),
    italic: hasTextRange ? italicSummary.active : current.isActive('italic'),
    underline: hasTextRange ? underlineSummary.active : current.isActive('underline'),
    strike: hasTextRange ? strikeSummary.active : current.isActive('strike'),
    code: hasTextRange ? codeSummary.active : current.isActive('code'),
    textColor: sortedColor,
    textColorMixed: colorSummary.mixed,
    textHighlight: sortedHighlight,
    textHighlightMixed: highlightSummary.mixed,
    link: hasTextRange ? linkSummary.active : current.isActive('link'),
    headerRow: header.row,
    headerColumn: header.column,
    serial: tableSerialState.value,
    stickyRow: sticky.row,
    stickyColumn: sticky.column,
    stickyActive: sticky.active,
    copyState: tableCopyState.value,
  }
})

/** Table position captured when the unified handle opens the menu, so actions always target it. */
const tableBlockMenuTargetPos = ref<number | null>(null)

function tableMenuNode(): { node: PMNode; pos: number } | null {
  const current = editor.value
  if (!current) return null
  const target = tableBlockMenuTargetPos.value
  if (target != null) {
    const node = current.state.doc.nodeAt(target)
    if (node?.type.name === 'table') return { node, pos: target }
  }
  return currentTableNode()
}

const tableBlockMenuState = computed<TableBlockMenuState | null>(() => {
  void editorRevision.value
  const found = tableMenuNode()
  if (!found) return null
  return computeTableBlockMenuState(tableMenuRows(found.node), {
    serial: !!found.node.attrs.serial,
    legacyStickyHeader: legacyStickyHeaderValue(found.node),
  })
})

const tableBlockMenuCanEqualize = computed(() => {
  void editorRevision.value
  const found = tableMenuNode()
  if (!found) return false
  return equalizeColumnWidths(tableMenuRows(found.node), { serial: !!found.node.attrs.serial }) !== null
})

interface TableBlockMenuAnchor {
  menuTop: number
  menuLeft: number
}

const tableBlockMenuAnchor = shallowRef<TableBlockMenuAnchor | null>(null)
const tableBlockMenuOpen = ref(false)
const tableBlockMenuAutofocus = ref(false)
const activeBlockDragHandleBehavior = computed(() =>
  activeBlockDragHandle.value
    ? resolveBlockHandleBehavior(activeBlockDragHandle.value.kind, tableBlockMenuOpen.value)
    : null,
)
let tableBlockMenuHoverTimer: ReturnType<typeof setTimeout> | undefined
let tableBlockMenuFrame = 0
const TABLE_BLOCK_MENU_WIDTH = 220

function closeTableBlockMenu(restoreFocus = false): void {
  if (!tableBlockMenuOpen.value) return
  tableBlockMenuOpen.value = false
  tableBlockMenuTargetPos.value = null
  tableBlockMenuAutofocus.value = false
  clearTimeout(tableBlockMenuHoverTimer)
  tableBlockMenuHoverTimer = undefined
  if (restoreFocus) editor.value?.commands.focus()
}

function tableBlockMenuTableAtPosition(
  current: Editor,
  position: number,
): HTMLTableElement | null {
  if (position < 0 || current.state.doc.nodeAt(position)?.type.name !== 'table') return null
  const nodeDom = current.view.nodeDOM(position)
  const table = nodeDom instanceof HTMLTableElement
    ? nodeDom
    : nodeDom instanceof HTMLElement
      ? nodeDom.querySelector<HTMLTableElement>('table')
      : null
  return table?.isConnected ? table : null
}

function clearTableBlockMenuAnchor(): void {
  tableBlockMenuAnchor.value = null
  if (tableBlockMenuOpen.value) closeTableBlockMenu(false)
  else tableBlockMenuTargetPos.value = null
}

function refreshTableBlockMenuAnchor(): void {
  const current = editor.value
  const root = editorRoot.value
  const handle = activeBlockDragHandle.value
  if (!bodyEditable.value || !current || !root || !handle || handle.kind !== 'table') {
    clearTableBlockMenuAnchor()
    return
  }
  // The menu always belongs to the table owned by the single visible handle.
  const targetPos = tableBlockMenuTargetPos.value
  const targetTable = targetPos == null
    ? null
    : tableBlockMenuTableAtPosition(current, targetPos)
  if (!targetTable || handle.element !== targetTable) {
    clearTableBlockMenuAnchor()
    return
  }
  const placement = tableHandleMenuPlacement({
    handleTop: handle.top,
    handleLeft: handle.left,
    handleHeight: TABLE_DRAG_HANDLE_HEIGHT,
    containerWidth: root.getBoundingClientRect().width,
    menuWidth: TABLE_BLOCK_MENU_WIDTH,
  })
  if (!placement) {
    clearTableBlockMenuAnchor()
    return
  }
  tableBlockMenuAnchor.value = placement
}

function scheduleRefreshTableBlockMenuAnchor(): void {
  if (tableBlockMenuFrame) return
  tableBlockMenuFrame = requestAnimationFrame(() => {
    tableBlockMenuFrame = 0
    refreshTableBlockMenuAnchor()
  })
}

function openTableBlockMenu(autofocus: boolean): void {
  const current = editor.value
  const handle = activeBlockDragHandle.value
  if (!bodyEditable.value || !current || !handle || handle.kind !== 'table') return
  if (!(handle.element instanceof HTMLTableElement)) return
  const pos = tableBlockPosition(current.view, handle.element)
  if (pos == null) return
  if (blockCursorMenuOpen.value) closeBlockCursorMenu(false)
  tableBlockMenuTargetPos.value = pos
  cancelTableBlockMenuHoverOpen()
  refreshTableBlockMenuAnchor()
  if (!tableBlockMenuAnchor.value) {
    tableBlockMenuTargetPos.value = null
    return
  }
  tableBlockMenuAutofocus.value = autofocus
  tableBlockMenuOpen.value = true
}

function toggleTableBlockMenuFromHandle(): void {
  if (tableBlockMenuOpen.value) closeTableBlockMenu()
  else openTableBlockMenu(true)
}

function scheduleTableBlockMenuHoverOpen(): void {
  if (!bodyEditable.value || tableBlockMenuOpen.value || blockCursorMenuOpen.value) return
  clearTimeout(tableBlockMenuHoverTimer)
  tableBlockMenuHoverTimer = setTimeout(() => {
    tableBlockMenuHoverTimer = undefined
    if (!tableBlockMenuOpen.value && !blockCursorMenuOpen.value) openTableBlockMenu(false)
  }, 600)
}

function cancelTableBlockMenuHoverOpen(): void {
  if (!tableBlockMenuHoverTimer) return
  clearTimeout(tableBlockMenuHoverTimer)
  tableBlockMenuHoverTimer = undefined
}

function onTableBlockMenuOutsidePointerDown(event: PointerEvent): void {
  if (!tableBlockMenuOpen.value) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.table-block-menu')) return
  if (target?.closest('.block-drag-handle') && activeBlockDragHandle.value?.kind === 'table') return
  closeTableBlockMenu()
}

function onTableBlockMenuEscape(event: KeyboardEvent): void {
  if (!tableBlockMenuOpen.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  closeTableBlockMenu(true)
}

watch(tableBlockMenuOpen, (open) => {
  if (open) {
    window.addEventListener('pointerdown', onTableBlockMenuOutsidePointerDown, true)
    window.addEventListener('keydown', onTableBlockMenuEscape, true)
  } else {
    window.removeEventListener('pointerdown', onTableBlockMenuOutsidePointerDown, true)
    window.removeEventListener('keydown', onTableBlockMenuEscape, true)
  }
})

let stickyOffsetFrame = 0

function setStickyOffsetProperty(element: HTMLElement, value: string | null): void {
  const current = element.style.getPropertyValue('--table-sticky-top')
  if (value == null) {
    if (current) element.style.removeProperty('--table-sticky-top')
    return
  }
  if (current !== value) element.style.setProperty('--table-sticky-top', value)
}

/**
 * `position: sticky` on the cells is trapped inside `.tableWrapper`, which is a scroll
 * container. Offset the sticky cells by however far the table has moved above the reading
 * viewport so the same setting also sticks while the article page itself scrolls.
 *
 * The offset custom property is written to the table frame (`.tableWrapper`, or the table
 * when there is no wrapper) instead of to `tr`/`td`: ProseMirror's table view re-renders a
 * row when an inline style is added to it, which wiped the variable immediately
 * (BUG-AC15-01). The frame is outside the editable content DOM, so the mutation is ignored
 * and the inherited custom property reliably reaches the sticky cells. Legacy
 * `table[data-sticky-header]` keeps its own variable on the table element.
 */
function updateTableStickyOffsets(): void {
  const root = editorRoot.value
  if (!root) return
  const scroller = root.closest<HTMLElement>('.page-scroll')
  const viewportTop = scroller ? scroller.getBoundingClientRect().top : 0
  root.querySelectorAll<HTMLTableElement>('.doc-body table:not(.table-drag-ghost)').forEach((table) => {
    const wrapper = table.closest<HTMLElement>('.tableWrapper') ?? table
    const stickyRow = Array.from(table.querySelectorAll<HTMLTableRowElement>('tr[data-sticky-row="true"]'))
      .find((row) => row.closest('table') === table) ?? null
    const legacyStickyHeader = table.getAttribute('data-sticky-header')
    const legacyRowSticky = legacyStickyHeader === 'row' || legacyStickyHeader === 'both'
    const headerCell = legacyRowSticky
      ? table.querySelector<HTMLElement>('tbody > tr:first-child > th')
      : null
    const offsetFor = (stickyHeight: number): string => {
      const rect = wrapper.getBoundingClientRect()
      return `${tableStickyOffsetPx({
        viewportTop,
        wrapperTop: rect.top,
        wrapperHeight: rect.height,
        stickyHeight,
      })}px`
    }

    if (wrapper !== table) {
      setStickyOffsetProperty(
        wrapper,
        stickyRow ? offsetFor(stickyRow.getBoundingClientRect().height) : null,
      )
      setStickyOffsetProperty(
        table,
        legacyRowSticky && headerCell ? offsetFor(headerCell.getBoundingClientRect().height) : null,
      )
      return
    }

    // No wrapper rendered: the table element carries whichever sticky mode is active.
    if (stickyRow) {
      setStickyOffsetProperty(table, offsetFor(stickyRow.getBoundingClientRect().height))
    } else if (legacyRowSticky && headerCell) {
      setStickyOffsetProperty(table, offsetFor(headerCell.getBoundingClientRect().height))
    } else {
      setStickyOffsetProperty(table, null)
    }
  })
}

function scheduleTableStickyOffsets(): void {
  if (stickyOffsetFrame) return
  stickyOffsetFrame = requestAnimationFrame(() => {
    stickyOffsetFrame = 0
    updateTableStickyOffsets()
  })
}

/**
 * Client rect of a non-empty text selection. DOM Range rects are used when available
 * because a wrapped text selection spans more than its two endpoint positions; the
 * ProseMirror coordinates remain the fallback while a transaction is settling.
 */
function textSelectionViewportRect(
  current: Editor,
  selection: TextSelection,
): SelectionRectLike | null {
  const rects: SelectionRectLike[] = []
  const domSelection = current.view.dom.ownerDocument.getSelection()
  if (domSelection && domSelection.rangeCount === 1 && !domSelection.isCollapsed) {
    const range = domSelection.getRangeAt(0)
    if (current.view.dom.contains(range.commonAncestorContainer)) {
      for (const rect of Array.from(range.getClientRects())) {
        if (rect.width > 0 && rect.height > 0) {
          rects.push({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right })
        }
      }
      if (!rects.length) {
        const rect = range.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) {
          rects.push({ top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right })
        }
      }
    }
  }
  if (!rects.length) {
    try {
      const start = current.view.coordsAtPos(selection.from)
      const end = current.view.coordsAtPos(Math.max(selection.from, selection.to - 1), -1)
      rects.push({
        top: Math.min(start.top, end.top),
        bottom: Math.max(start.bottom, end.bottom),
        left: Math.min(start.left, end.left),
        right: Math.max(start.right, end.right),
      })
    } catch {
      return null
    }
  }
  return {
    top: Math.min(...rects.map((rect) => rect.top)),
    bottom: Math.max(...rects.map((rect) => rect.bottom)),
    left: Math.min(...rects.map((rect) => rect.left)),
    right: Math.max(...rects.map((rect) => rect.right)),
  }
}

/**
 * Anchor the unified toolbar to the actual text/CellSelection rectangle (never the table
 * header). A selection that has scrolled wholly out of the reading viewport keeps its
 * real rect so Floating UI's `hide` middleware hides the toolbar instead of pinning it to
 * the table edge.
 */
function tableVirtualElement() {
  const current = editor.value
  if (!current) return null
  const selection = current.state.selection
  let selectionRect: SelectionRectLike | null = null
  let table: HTMLTableElement | null = null
  if (selection instanceof CellSelection) {
    let top = Infinity
    let left = Infinity
    let bottom = -Infinity
    let right = -Infinity
    let found = false
    selection.forEachCell((_node, pos) => {
      const dom = current.view.nodeDOM(pos)
      if (!(dom instanceof HTMLElement)) return
      table ??= dom.closest<HTMLTableElement>('table')
      const cellRect = dom.getBoundingClientRect()
      if (cellRect.width <= 0 || cellRect.height <= 0) return
      top = Math.min(top, cellRect.top)
      left = Math.min(left, cellRect.left)
      bottom = Math.max(bottom, cellRect.bottom)
      right = Math.max(right, cellRect.right)
      found = true
    })
    if (found) selectionRect = { top, left, bottom, right }
  } else if (!selection.empty && selectionInTable(current.state)) {
    selectionRect = textSelectionViewportRect(current, selection as TextSelection)
  }
  if (!table) {
    const dom = tableDom()
    if (!dom) return null
    table = dom instanceof HTMLTableElement ? dom : dom.querySelector<HTMLTableElement>('table')
  }
  if (!table) return null
  const visible = visibleTableRect(table)
  const visibleSelection = selectionRect ? intersectTableRects(selectionRect, visible) : null
  if (selectionRect && (!visible || !visibleSelection)) {
    const reference = new DOMRect(
      selectionRect.left,
      selectionRect.top,
      selectionRect.right - selectionRect.left,
      selectionRect.bottom - selectionRect.top,
    )
    return {
      contextElement: table,
      getBoundingClientRect: () => reference,
      getClientRects: () => [reference],
    }
  }
  if (!visible) return null
  const anchor = selectionRect
    ? tableToolbarAnchorRect(
        visibleSelection,
        visible,
        Math.max(1, visible.bottom - visible.top),
      )
    : tableToolbarAnchorRect(null, visible)
  const expandUp = selectionRect ? 0 : 22
  const rect = new DOMRect(
    anchor.left,
    anchor.top - expandUp,
    anchor.right - anchor.left,
    anchor.bottom - anchor.top + expandUp,
  )
  const reference = rect
  return {
    contextElement: table,
    getBoundingClientRect: () => reference,
    getClientRects: () => [reference],
  }
}

watch(bodyEditable, (value) => {
  // A board that is open keeps the document read-only until it is closed.
  setBodyEditable(value && openBoardId.value == null)
  // BubbleMenu roots are detached from the DOM by Tiptap; dispatch an explicit hide so a
  // toolbar that was visible under the previous permission never lingers after a change.
  const current = editor.value
  if (current) {
    current.view.dispatch(
      current.state.tr
        .setMeta('textBubbleEdit', 'hide')
        .setMeta('textBubbleComment', 'hide')
        .setMeta('tableTools', 'hide'),
    )
  }
  scheduleRefreshTableCellInsertTarget()
  scheduleRefreshTableBlockMenuAnchor()
  if (!tableBlockMenuOpen.value) tableBlockMenuAnchor.value = null
  if (!value) emit('cursor', null)
  else emitCursor()
})
watch(canShowBlockCursor, (allowed) => {
  if (!allowed) {
    cancelBlockCursorHoverClear()
    blockCursorHoverPos.value = null
    blockCursorFocusPos.value = null
    blockCursorDragPos.value = null
    finishBlockDrag(false)
    closeBlockCursorMenu(false)
    clearNormalInsertTarget()
    if (insertMenuOpen.value) closeInsertMenu()
    tableCellInsertTarget.value = null
    tableCellBlockHint.value = null
    if (tableCellBlockMenuOpen.value) closeTableCellBlockMenu(false)
    editorFocused.value = false
    clearBlockCursorGeometry()
    return
  }
  editorFocused.value = editor.value?.view.hasFocus() ?? false
  void nextTick(() => refreshBlockCursorLayout())
})
watch(() => props.commentAnchors, (anchors) => {
  if (!editor.value) return
  editor.value.view.dispatch(editor.value.state.tr.setMeta(commentAnchorsKey, anchors ?? []))
  scheduleSelectionCommentNotice()
}, { deep: true })

// Content is replaced from outside only when another version is loaded (restore, reload, live sync).
watch(() => props.content, (html) => {
  if (editor.value && html !== editor.value.getHTML()) {
    // The replacement resets the selection; do not broadcast that as a caret move.
    suppressCursor = true
    try {
      // Replacing the body from outside (remote draft, saved revision) is not a local edit:
      // it must not become an undoable step in this editor's history.
      editor.value.chain().setMeta('addToHistory', false)
        .setContent(html, { emitUpdate: false }).run()
      editor.value.view.dispatch(editor.value.state.tr.setMeta(headingFoldKey, { reset: true }).setMeta('addToHistory', false))
      blockCursorHoverPos.value = null
      blockCursorFocusPos.value = null
      blockCursorDragPos.value = null
      closeBlockCursorMenu(false)
      markMyMentions()
      scheduleTableStickyOffsets()
      scheduleRefreshTableCellInsertTarget()
      scheduleRefreshTableBlockMenuAnchor()
      refreshBlockCursorLayout()
    } finally {
      queueMicrotask(() => { suppressCursor = false })
    }
  }
})

onBeforeUnmount(() => {
  clearLinkGesture()
  clearCellRangeMemory()
  endCellRangeDrag()
  endColumnRailDrag()
  finishBlockDrag(false)
  cancelBlockMoveAnimation()
  finishRowResize(false)
  cancelBlockCursorHoverClear()
  clearTimeout(blockCursorCopiedTimer)
  closeBlockCursorMenu(false)
  clearBlockCursorGeometry()
  blockCursorResizeObserver?.disconnect()
  blockCursorResizeObserver = undefined
  clearTimeout(insertHideTimer)
  clearTimeout(tableHandleHideTimer)
  clearTimeout(blockHandleHideTimer)
  clearTimeout(tableBlockMenuHoverTimer)
  if (tableHandleFrame) cancelAnimationFrame(tableHandleFrame)
  if (blockHandleFrame) cancelAnimationFrame(blockHandleFrame)
  if (tableBlockMenuFrame) cancelAnimationFrame(tableBlockMenuFrame)
  tableHandleResizeObserver?.disconnect()
  if (stickyOffsetFrame) cancelAnimationFrame(stickyOffsetFrame)
  if (tableCellInsertFrame) cancelAnimationFrame(tableCellInsertFrame)
  window.removeEventListener('pointerdown', onTableBlockMenuOutsidePointerDown, true)
  window.removeEventListener('keydown', onTableBlockMenuEscape, true)
  window.removeEventListener('pointermove', onWindowPointerMove, true)
  window.removeEventListener('pointerdown', onInsertMenuOutsidePointer, true)
  window.removeEventListener('keydown', onInsertMenuEscape, true)
  window.removeEventListener('scroll', onViewportChange, true)
  window.removeEventListener('resize', onViewportChange)
  window.removeEventListener('mousedown', onCellRangeOutsideMouseDown, true)
  document.removeEventListener('focusin', onDocumentFocusIn, true)
  document.removeEventListener('focusout', onDocumentFocusOut, true)
  document.removeEventListener('pointerdown', onDocumentPointerDownCapture, true)
  document.removeEventListener('mousedown', onDocumentMouseDownCapture, true)
  document.removeEventListener('keydown', onDocumentKeyDownCapture, true)
  window.removeEventListener('pointerdown', onLinkEditorOutsidePointerDown, true)
  window.removeEventListener('keydown', onLinkEditorEscape, true)
  tableControlScope?.removeEventListener('pointermove', onTableControlScopePointerMove)
  tableControlScope?.removeEventListener('pointerleave', onTableControlScopePointerLeave)
  cancelPendingSelectionComment()
  if (cellClickRestoreFrame) cancelAnimationFrame(cellClickRestoreFrame)
  if (cellClickCaretFrame) cancelAnimationFrame(cellClickCaretFrame)
  clearTimeout(collabSendTimer)
  clearTimeout(collabSnapshotTimer)
  clearTimeout(tableCopyTimer)
  clearTimeout(linkHoverTimer)
  clearTimeout(linkHoverHideTimer)
  clearPendingLinkModifierSelection()
  mentionObserver?.disconnect()
  if (mentionFrame) cancelAnimationFrame(mentionFrame)
  stopBoardEnter()
  stopBoardExit()
  // The page still renders the overlay for the board that was open; close it.
  openBoardId.value = null
  editor.value?.destroy()
})

onMounted(() => {
  stopBoardEnter = onBoardEnter(enterBoard)
  stopBoardExit = onBoardExit(exitBoard)
  documentEditable.value = bodyEditable.value
  editor.value?.view.dom.classList.toggle('is-editing', bodyEditable.value)
  tableControlScope = editorRoot.value?.closest<HTMLElement>('.page-scroll')
    ?? editorRoot.value?.closest<HTMLElement>('.doc')
    ?? null
  tableControlScope?.addEventListener('pointermove', onTableControlScopePointerMove)
  tableControlScope?.addEventListener('pointerleave', onTableControlScopePointerLeave)
  editorFocused.value = editor.value?.view.hasFocus() ?? false
  if (typeof ResizeObserver !== 'undefined') {
    blockCursorResizeObserver = new ResizeObserver(() => refreshBlockCursorLayout())
    if (editorRoot.value) blockCursorResizeObserver.observe(editorRoot.value)
    if (tableControlScope) blockCursorResizeObserver.observe(tableControlScope)
    const docContainer = editorRoot.value?.closest<HTMLElement>('.doc')
    if (docContainer) blockCursorResizeObserver.observe(docContainer)
  }
  window.addEventListener('scroll', onViewportChange, true)
  window.addEventListener('resize', onViewportChange)
  window.addEventListener('mousedown', onCellRangeOutsideMouseDown, true)
  document.addEventListener('focusin', onDocumentFocusIn, true)
  document.addEventListener('focusout', onDocumentFocusOut, true)
  document.addEventListener('pointerdown', onDocumentPointerDownCapture, true)
  document.addEventListener('mousedown', onDocumentMouseDownCapture, true)
  document.addEventListener('keydown', onDocumentKeyDownCapture, true)
  window.addEventListener('pointerdown', onLinkEditorOutsidePointerDown, true)
  window.addEventListener('keydown', onLinkEditorEscape, true)
  scheduleTableStickyOffsets()
  scheduleRefreshTableCellInsertTarget()
  scheduleRefreshTableBlockMenuAnchor()
  refreshBlockCursorLayout()
})

const canEditLinks = computed<boolean>(() => {
  const current = editor.value
  return !!current &&
    props.editable &&
    bodyEditable.value &&
    documentEditable.value &&
    current.isEditable &&
    openBoardId.value == null &&
    !collabReset &&
    !collabResetEditingBlocked.value
})

const EMPTY_HEADING_SLUGS: ReadonlySet<string> = new Set()

/**
 * Title-target context built from the live editor document (local edits and remote collab
 * steps alike). Reading `editorRevision` makes computed validation re-run after updates.
 */
function liveLinkTitleContext(): TitleLinkContext {
  // Read-only previews ("原文") follow the live article's headings instead of their own
  // snapshot document, without turning on collaboration (PRD v3.2 D-11/5.5/AC-44).
  if (props.titleLinkContext) return props.titleLinkContext
  void editorRevision.value
  const current = editor.value
  return {
    origin: typeof window === 'undefined' ? '' : window.location.origin,
    pageKey: props.pageKey ?? null,
    headingSlugs: current ? headingSlugSetFromDoc(current.state.doc) : EMPTY_HEADING_SLUGS,
  }
}

const linkAddressFeedback = computed(() => {
  const state = linkEditor.value
  const titleContext = liveLinkTitleContext()
  if (!state) {
    return resolveLinkAddressFeedback({
      mode: 'create',
      addressDirty: false,
      originalHref: null,
      rawHref: '',
      titleContext,
    })
  }
  return resolveLinkAddressFeedback({
    mode: state.mode,
    addressDirty: state.addressDirty,
    originalHref: state.originalTarget?.href ?? null,
    rawHref: state.href,
    titleContext,
  })
})
const linkAddressValidation = computed(() => linkAddressFeedback.value.validation)
const linkSubmitHref = computed(() => linkAddressFeedback.value.savedValue)
const linkAddressError = computed(() => linkAddressFeedback.value.error ?? '')
const linkAddressPreview = computed(() => linkAddressFeedback.value.preview ?? '')
const showLinkAddressError = computed(() =>
  !!linkEditor.value && linkEditor.value.addressTouched && linkAddressFeedback.value.error != null)
const linkAddressDescribedBy = computed(() => {
  const ids: string[] = []
  if (showLinkAddressError.value) ids.push('link-editor-error')
  if (linkAddressPreview.value) ids.push('link-editor-preview')
  return ids.length ? ids.join(' ') : undefined
})
const linkConfirmDisabled = computed(() =>
  !linkEditor.value || !linkAddressValidation.value.valid || linkEditor.value.submitting)

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

interface ViewportRect {
  top: number
  bottom: number
  left: number
  right: number
}

function rectLikeViewport(rect: DOMRect | ViewportRect): ViewportRect {
  return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right }
}

function rangeViewportRect(range: LinkRange): ViewportRect | null {
  const current = editor.value
  if (!current) return null
  const size = current.state.doc.content.size
  const from = clampNumber(range.from, 0, size)
  const to = clampNumber(range.to, from, size)
  try {
    const fromCoords = current.view.coordsAtPos(from)
    const toPos = to > from ? to - 1 : to
    const toCoords = current.view.coordsAtPos(toPos)
    return {
      top: Math.min(fromCoords.top, toCoords.top),
      bottom: Math.max(fromCoords.bottom, toCoords.bottom),
      left: Math.min(fromCoords.left, toCoords.left),
      right: Math.max(fromCoords.right, toCoords.right),
    }
  } catch {
    try {
      const fallback = current.view.coordsAtPos(Math.max(0, from - 1))
      return rectLikeViewport(fallback as unknown as DOMRect)
    } catch {
      return null
    }
  }
}

/**
 * Places a floating link element inside the editor root, keeping it in the viewport and
 * away from the selection bubble menu and table toolbar (PRD F-1/F-7/AC-18).
 */
function floatingLinkPosition(
  anchorRect: ViewportRect,
  size: { width: number; height: number },
  preferred: 'above' | 'below',
): { top: number; left: number } {
  const root = editorRoot.value
  if (!root) return { top: 0, left: 0 }
  const rootRect = root.getBoundingClientRect()
  const margin = 8
  const gap = 8
  const viewportWidth = window.innerWidth
  const viewportHeight = window.innerHeight
  const left = clampNumber(
    anchorRect.left,
    margin,
    Math.max(margin, viewportWidth - size.width - margin),
  )
  let top = preferred === 'above' ? anchorRect.top - size.height - gap : anchorRect.bottom + gap
  if (preferred === 'above' && top < margin) top = anchorRect.bottom + gap
  if (preferred === 'below' && top + size.height > viewportHeight - margin) {
    const above = anchorRect.top - size.height - gap
    top = above >= margin ? above : Math.max(margin, viewportHeight - size.height - margin)
  }
  const avoid = Array.from(document.querySelectorAll<HTMLElement>('.table-tools, .bubble-menu'))
    .map((element) => element.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0)
  for (const obstacle of avoid) {
    const overlaps = left < obstacle.right &&
      left + size.width > obstacle.left &&
      top < obstacle.bottom &&
      top + size.height > obstacle.top
    if (!overlaps) continue
    const below = obstacle.bottom + gap
    const above = obstacle.top - size.height - gap
    top = below + size.height <= viewportHeight - margin
      ? below
      : Math.max(margin, above)
  }
  return { top: top - rootRect.top, left: left - rootRect.left }
}

function linkHoverPosition(anchor: HTMLAnchorElement): { top: number; left: number } {
  const rect = rectLikeViewport(anchor.getBoundingClientRect())
  // Matches the toolbar's CSS max-width so the extra "复制链接" button stays on screen.
  return floatingLinkPosition(rect, { width: 440, height: 34 }, 'above')
}

function linkEditorPosition(range: LinkRange, anchor: HTMLElement | null): { top: number; left: number } {
  const rect = anchor && anchor.isConnected
    ? rectLikeViewport(anchor.getBoundingClientRect())
    : rangeViewportRect(range)
  if (!rect) return { top: 0, left: 0 }
  return floatingLinkPosition(
    rect,
    { width: LINK_EDITOR_WIDTH, height: LINK_EDITOR_HEIGHT },
    'below',
  )
}

function updateLinkFloatingPositions(): void {
  const hover = linkHoverToolbar.value
  if (hover) {
    if (!hover.anchor.isConnected) hideLinkHoverToolbar()
    else linkHoverToolbar.value = { ...hover, ...linkHoverPosition(hover.anchor) }
  }
  const modal = linkEditor.value
  if (modal) {
    const range = modal.targetRange ?? modal.selectionRange
    const position = linkEditorPosition(range, modal.anchor)
    modal.top = position.top
    modal.left = position.left
  }
}

function clearLinkHoverTimer(): void {
  if (linkHoverTimer) clearTimeout(linkHoverTimer)
  linkHoverTimer = undefined
}

function cancelLinkHoverHide(): void {
  if (linkHoverHideTimer) clearTimeout(linkHoverHideTimer)
  linkHoverHideTimer = undefined
}

function hideLinkHoverToolbar(): void {
  clearLinkHoverTimer()
  cancelLinkHoverHide()
  pendingLinkAnchor = null
  linkHoverToolbar.value = null
}

function scheduleHideLinkHoverToolbar(): void {
  cancelLinkHoverHide()
  linkHoverHideTimer = setTimeout(() => {
    linkHoverHideTimer = undefined
    linkHoverToolbar.value = null
    pendingLinkAnchor = null
  }, LINK_HOVER_HIDE_DELAY)
}

function findEditorLinkAnchor(target: EventTarget | null): HTMLAnchorElement | null {
  const element = target instanceof Element
    ? target
    : target instanceof Node
      ? target.parentElement
      : null
  const anchor = element?.closest<HTMLAnchorElement>('a[href]') ?? null
  const current = editor.value
  if (!anchor || !current || !current.view.dom.contains(anchor)) return null
  return anchor
}

function currentLinkPlatform(): LinkPlatform {
  return linkPlatformFromNavigator(typeof navigator === 'undefined' ? undefined : navigator)
}

function linkAnchorElementInView(view: Editor['view'], target: EventTarget | null): HTMLAnchorElement | null {
  const element = target instanceof Element
    ? target
    : target instanceof Node
      ? target.parentElement
      : null
  const anchor = element?.closest<HTMLAnchorElement>('a[href]') ?? null
  if (!anchor || !view.dom.contains(anchor)) return null
  return anchor
}

/**
 * Returns the link under an event target unless it belongs to editor UI that sits inside
 * the ProseMirror DOM (comment anchors, mentions and images).
 */
function linkAnchorForOpen(view: Editor['view'], target: EventTarget | null): HTMLAnchorElement | null {
  const anchor = linkAnchorElementInView(view, target)
  if (!anchor) return null
  const element = target instanceof Element
    ? target
    : target instanceof Node
      ? target.parentElement
      : null
  if (!element) return anchor
  if (element.closest('[data-comment-id], [data-mention-id], img')) return null
  return anchor
}

function selectionRangeForLinkOpen(view: Editor['view']): LinkRange | null {
  const domSelection = view.dom.ownerDocument.getSelection?.()
  if (domSelection && domSelection.rangeCount > 0) {
    const range = domSelection.getRangeAt(0)
    if (view.dom.contains(range.startContainer) && view.dom.contains(range.endContainer)) {
      if (range.collapsed) return null
      try {
        const anchor = view.posAtDOM(range.startContainer, range.startOffset)
        const head = view.posAtDOM(range.endContainer, range.endOffset)
        const from = Math.min(anchor, head)
        const to = Math.max(anchor, head)
        return from < to ? { from, to } : null
      } catch {
        // Fall back to the editor selection below.
      }
    }
  }
  const selection = view.state.selection
  return selection.empty ? null : { from: selection.from, to: selection.to }
}

function editorSelectionNonEmpty(view: Editor['view']): boolean {
  return selectionRangeForLinkOpen(view) != null
}

function linkAnchorAtPoint(view: Editor['view'], expected: HTMLAnchorElement, x: number, y: number): boolean {
  const element = view.dom.ownerDocument.elementFromPoint?.(x, y)
  if (!element || !view.dom.contains(element)) return false
  return element.closest?.('a[href]') === expected
}

function linkRangeAtClick(view: Editor['view'], anchor: HTMLAnchorElement, x: number, y: number): LinkRange | null {
  let position: number | null = null
  try {
    position = view.posAtCoords({ left: x, top: y })?.pos ?? null
  } catch {
    position = null
  }
  if (position == null) {
    try {
      position = view.posAtDOM(anchor, 0)
    } catch {
      position = null
    }
  }
  if (position == null) return null
  return linkRangeAtPos(view.state.doc, position) ?? linkRangeAtPos(view.state.doc, position + 1)
}

function linkTargetInCrossLinkSelection(
  view: Editor['view'],
  anchor: HTMLAnchorElement,
  x: number,
  y: number,
  selection: LinkRange,
): boolean {
  const target = linkRangeAtClick(view, anchor, x, y)
  return selectionBlocksLinkOpen(selection, collectLinkRuns(view.state.doc), target)
}

function extendLinkDragSelection(
  view: Editor['view'],
  startPos: number,
  clientX: number,
  clientY: number,
): void {
  let position: number | null = null
  try {
    position = view.posAtCoords({ left: clientX, top: clientY })?.pos ?? null
  } catch {
    position = null
  }
  if (position == null || position === startPos) return
  try {
    const selection = TextSelection.between(
      view.state.doc.resolve(startPos),
      view.state.doc.resolve(position),
      1,
    )
    if (selection.eq(view.state.selection)) return
    if (!view.hasFocus()) view.focus()
    view.dispatch(view.state.tr.setSelection(selection).setMeta('pointer', true))
  } catch {
    // A collaborative update may have replaced the dragged position.
  }
}

function stopLinkGestureTracking(): void {
  const win = linkGestureWindow ?? window
  if (linkGestureMoveListener) win.removeEventListener('pointermove', linkGestureMoveListener, true)
  if (linkGestureUpListener) win.removeEventListener('pointerup', linkGestureUpListener, true)
  if (linkGestureCancelListener) win.removeEventListener('pointercancel', linkGestureCancelListener, true)
  if (linkGestureWheelListener) win.removeEventListener('wheel', linkGestureWheelListener, true)
  linkGestureWindow = null
  linkGestureMoveListener = null
  linkGestureUpListener = null
  linkGestureCancelListener = null
  linkGestureWheelListener = null
}

function clearLinkGesture(): void {
  stopLinkGestureTracking()
  linkGesture = null
  linkGestureAnchor = null
  linkDragSelectionStart = null
}

function clearPendingLinkModifierSelection(): void {
  if (linkModifierSelectionTimer) clearTimeout(linkModifierSelectionTimer)
  linkModifierSelectionTimer = undefined
  linkModifierSelection = null
}

/**
 * Remembers the selection/caret before a modifier link press. Some browsers still clear
 * the native DOM selection after a prevented click when the same link position was clicked
 * earlier (T11-verify D-2); this snapshot is restored once the click has been handled.
 */
function captureLinkModifierSelection(view: Editor['view']): void {
  const doc = view.dom.ownerDocument
  const dom = doc.getSelection?.()
  let range: Range | null = null
  let anchorNode: Node | null = null
  let anchorOffset = 0
  let focusNode: Node | null = null
  let focusOffset = 0
  if (dom && dom.rangeCount > 0) {
    const current = dom.getRangeAt(0)
    if (view.dom.contains(current.startContainer) && view.dom.contains(current.endContainer)) {
      range = current.cloneRange()
      anchorNode = dom.anchorNode
      anchorOffset = dom.anchorOffset
      focusNode = dom.focusNode
      focusOffset = dom.focusOffset
    }
  }
  linkModifierSelection = {
    selection: view.state.selection,
    range,
    anchorNode,
    anchorOffset,
    focusNode,
    focusOffset,
  }
}

function restoreLinkModifierSelection(view: Editor['view'], snapshot: LinkModifierSelectionSnapshot): void {
  // Keep ProseMirror's state and the native selection consistent. A selection-only
  // transaction has no document change, history entry or collaboration step.
  if (!snapshot.selection.eq(view.state.selection)) {
    try {
      view.dispatch(view.state.tr.setSelection(snapshot.selection).setMeta('addToHistory', false))
    } catch {
      // A collaborative update may have replaced the document while the click ran.
    }
  }
  if (!snapshot.range) return
  const dom = view.dom.ownerDocument.getSelection?.()
  if (!dom) return
  const unchanged = dom.rangeCount > 0 &&
    dom.anchorNode === snapshot.anchorNode &&
    dom.anchorOffset === snapshot.anchorOffset &&
    dom.focusNode === snapshot.focusNode &&
    dom.focusOffset === snapshot.focusOffset
  if (unchanged) return
  try {
    dom.removeAllRanges()
    dom.addRange(snapshot.range.cloneRange())
  } catch {
    // The selection nodes may have been replaced while the click was processed.
  }
}

function scheduleLinkModifierSelectionRestore(view: Editor['view'], snapshot: LinkModifierSelectionSnapshot): void {
  if (linkModifierSelectionTimer) clearTimeout(linkModifierSelectionTimer)
  // Defer past the click's native default action, which is what clears the selection.
  linkModifierSelectionTimer = setTimeout(() => {
    linkModifierSelectionTimer = undefined
    if (linkModifierSelection === snapshot) linkModifierSelection = null
    if (!editor.value || editor.value.view !== view) return
    restoreLinkModifierSelection(view, snapshot)
  }, 0)
}

function onEditorLinkPointerDown(view: Editor['view'], event: PointerEvent): boolean {
  clearLinkGesture()
  clearPendingLinkModifierSelection()
  if (event.button !== 0) return false
  const anchor = linkAnchorForOpen(view, event.target)
  if (!anchor) return false
  const platform = currentLinkPlatform()
  const selection = selectionRangeForLinkOpen(view)
  linkGestureAnchor = anchor
  linkGesture = createLinkGesture({
    pointerId: event.pointerId,
    pointerType: event.pointerType || 'mouse',
    button: event.button,
    x: event.clientX,
    y: event.clientY,
    time: event.timeStamp,
    selectionNonEmpty: selection != null,
    crossLinkSelectionBlocked: selection != null &&
      linkTargetInCrossLinkSelection(view, anchor, event.clientX, event.clientY, selection),
    popupOpen: linkOpenSuppressedByPopupDismiss || linkEditor.value != null,
    onLink: true,
    platform,
  })
  const win = view.dom.ownerDocument.defaultView ?? window
  linkGestureMoveListener = (moveEvent: PointerEvent) => {
    if (!linkGesture || moveEvent.pointerId !== linkGesture.pointerId) return
    linkGesture = markLinkGestureMoved(linkGesture, moveEvent.clientX, moveEvent.clientY)
    if (moveEvent.buttons === 0) {
      linkGesture = { ...linkGesture, cancelled: true }
      return
    }
    if (linkGesture.moved && linkDragSelectionStart != null) {
      extendLinkDragSelection(view, linkDragSelectionStart, moveEvent.clientX, moveEvent.clientY)
    }
    if (
      !linkGesture.leftLink &&
      (!linkGestureAnchor?.isConnected ||
        !linkAnchorAtPoint(view, linkGestureAnchor, moveEvent.clientX, moveEvent.clientY))
    ) {
      linkGesture = { ...linkGesture, leftLink: true }
    }
  }
  linkGestureUpListener = (upEvent: PointerEvent) => {
    if (!linkGesture || upEvent.pointerId !== linkGesture.pointerId) return
    const gesture = markLinkGestureMoved(linkGesture, upEvent.clientX, upEvent.clientY)
    if (gesture.moved && linkDragSelectionStart != null) {
      extendLinkDragSelection(view, linkDragSelectionStart, upEvent.clientX, upEvent.clientY)
    }
    const onLink = !!linkGestureAnchor &&
      linkAnchorAtPoint(view, linkGestureAnchor, upEvent.clientX, upEvent.clientY)
    linkGesture = {
      ...gesture,
      endedOnLink: onLink && upEvent.button === 0,
      leftLink: gesture.leftLink || !onLink,
    }
    stopLinkGestureTracking()
  }
  linkGestureCancelListener = (cancelEvent: PointerEvent) => {
    if (!linkGesture || cancelEvent.pointerId !== linkGesture.pointerId) return
    linkGesture = { ...linkGesture, cancelled: true }
    stopLinkGestureTracking()
  }
  linkGestureWheelListener = () => {
    if (linkGesture) linkGesture = { ...linkGesture, cancelled: true }
  }
  linkGestureWindow = win
  win.addEventListener('pointermove', linkGestureMoveListener, true)
  win.addEventListener('pointerup', linkGestureUpListener, true)
  win.addEventListener('pointercancel', linkGestureCancelListener, true)
  win.addEventListener('wheel', linkGestureWheelListener, { capture: true, passive: true })
  return false
}

function onEditorLinkContextMenu(): boolean {
  if (linkGesture) linkGesture = { ...linkGesture, cancelled: true }
  return false
}

function onEditorViewMouseDown(view: Editor['view'], event: Event): boolean {
  const mouseEvent = event as MouseEvent
  if (mouseEvent.button === 0 && linkGesture && canEditLinks.value) {
    const anchor = linkAnchorForOpen(view, mouseEvent.target)
    if (anchor && anchor === linkGestureAnchor && linkGesture.popupOpen) {
      // The click that dismisses the link editor only closes it (PRD v3 F-3/F-9); it must not
      // also leave a ProseMirror node selection that would block the next open gesture.
      mouseEvent.preventDefault()
      return true
    }
    const href = anchor?.getAttribute('href') ?? null
    // Title-form links must also suppress the default mousedown action (and keep the prior
    // selection/caret), even when their target heading has disappeared.
    const activatesLink = resolveOpenableLinkAddress(href) != null ||
      resolveTitleLinkTarget(href ?? '', liveLinkTitleContext()).kind !== 'none'
    // PRD v3 F-3/D-9: a plain primary click opens links in every interactive state. In
    // editing mode it must keep ProseMirror's default mousedown handling so the caret lands
    // at the click position, a non-cross-link selection collapses there, and dragging still
    // selects text. Only the platform modifier click (⌘ on macOS, Ctrl elsewhere) suppresses
    // the default action to keep the previous selection/caret untouched.
    const keepsSelection = isLinkModifierOpenGesture(mouseEvent, currentLinkPlatform())
    if (anchor && anchor === linkGestureAnchor && !linkGesture.popupOpen &&
      !linkGesture.moved && !linkGesture.leftLink &&
      activatesLink &&
      keepsSelection) {
      linkDragSelectionStart =
        view.posAtCoords({ left: mouseEvent.clientX, top: mouseEvent.clientY })?.pos ?? null
      captureLinkModifierSelection(view)
      mouseEvent.preventDefault()
      return true
    }
  }
  return cellClickHandlers.mousedown(view, event)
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

function onEditorLinkClick(view: Editor['view'], event: MouseEvent): boolean {
  const rawAnchor = linkAnchorElementInView(view, event.target)
  if (!rawAnchor) {
    clearLinkGesture()
    return false
  }
  // Suppress the native anchor action for every editor link, including unsupported
  // protocols, so a stored javascript:/data: address can never execute or navigate.
  event.preventDefault()
  const gesture = linkGesture
  const anchor = linkAnchorForOpen(view, event.target)
  if (!anchor || anchor !== rawAnchor || !gesture || linkGestureAnchor !== anchor) {
    clearLinkGesture()
    clearPendingLinkModifierSelection()
    return false
  }
  const modifierSelection = linkModifierSelection
  const preserveSelection = modifierSelection != null &&
    shouldPreserveLinkModifierSelection(gesture, {
      button: event.button,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
    })
  if (preserveSelection && modifierSelection) {
    scheduleLinkModifierSelectionRestore(view, modifierSelection)
  } else if (linkModifierSelection) {
    linkModifierSelection = null
  }
  const opens = shouldOpenLinkOnClick(gesture, {
    button: event.button,
    detail: event.detail,
    time: event.timeStamp,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    editable: canEditLinks.value,
    selectionNonEmpty: editorSelectionNonEmpty(view),
  })
  const href = anchor.getAttribute('href') ?? ''
  if (opens) {
    // In-document title targets branch before the external link whitelist (PRD F-3):
    // a hit asks the page to scroll/highlight in this tab; a stale or undecodable title
    // target only reports "未找到该标题" and never opens a new tab or changes the hash.
    const titleTarget = resolveTitleLinkTarget(href, liveLinkTitleContext())
    if (titleTarget.kind === 'hit') {
      emit('linkHeading', titleTarget.slug)
      clearLinkGesture()
      return false
    }
    if (titleTarget.kind === 'miss' || titleTarget.kind === 'invalid-fragment') {
      toast(LINK_TITLE_CLICK_MISSING_MESSAGE, 'error')
      clearLinkGesture()
      return false
    }
    const resolved = resolveOpenableLinkAddress(href)
    if (resolved) {
      openLinkAddress(resolved.value, {
        openNewTab: (url) => { window.open(url, '_blank', 'noopener') },
        openMailto: delegateMailtoLink,
      })
    }
  }
  clearLinkGesture()
  return false
}

function showLinkHoverToolbar(anchor: HTMLAnchorElement): void {
  const href = anchor.getAttribute('href') ?? ''
  if (!href) return
  linkHoverToolbar.value = { href, anchor, ...linkHoverPosition(anchor) }
}

function onEditorPointerMoveForLinks(event: PointerEvent): void {
  if (!canEditLinks.value || linkEditor.value) {
    hideLinkHoverToolbar()
    return
  }
  const anchor = findEditorLinkAnchor(event.target)
  if (anchor) {
    if (linkHoverToolbar.value?.anchor === anchor) {
      cancelLinkHoverHide()
      pendingLinkAnchor = anchor
      return
    }
    if (pendingLinkAnchor !== anchor) {
      if (linkHoverToolbar.value) {
        cancelLinkHoverHide()
        linkHoverToolbar.value = null
      }
      pendingLinkAnchor = anchor
      clearLinkHoverTimer()
      linkHoverTimer = setTimeout(() => {
        linkHoverTimer = undefined
        if (pendingLinkAnchor !== anchor || !anchor.isConnected || !canEditLinks.value) return
        if (linkEditor.value) return
        showLinkHoverToolbar(anchor)
      }, LINK_HOVER_DELAY)
    }
    return
  }
  const element = event.target instanceof Element ? event.target : null
  if (element?.closest('.link-hover-toolbar')) {
    cancelLinkHoverHide()
    return
  }
  pendingLinkAnchor = null
  clearLinkHoverTimer()
  if (linkHoverToolbar.value) scheduleHideLinkHoverToolbar()
}

function onLinkHoverToolbarEnter(): void {
  cancelLinkHoverHide()
}

function onLinkHoverToolbarLeave(): void {
  pendingLinkAnchor = null
  scheduleHideLinkHoverToolbar()
}

function editorLinkRangeAtAnchor(anchor: HTMLAnchorElement): LinkRange | null {
  const current = editor.value
  if (!current) return null
  const view = current.view
  let position: number | null = null
  try {
    position = view.posAtDOM(anchor, 0)
  } catch {
    position = null
  }
  if (position == null) {
    const rect = anchor.getBoundingClientRect()
    try {
      const coords = view.posAtCoords({
        left: rect.left + Math.min(6, Math.max(1, rect.width / 2)),
        top: rect.top + rect.height / 2,
      })
      if (coords) position = coords.pos
    } catch {
      position = null
    }
  }
  if (position == null) return null
  return linkRangeAtPos(current.state.doc, position) ??
    linkRangeAtPos(current.state.doc, position + 1)
}

/**
 * Default focus for the link editor (PRD F-1 / D-1 and 6.1):
 * - create from a non-empty selection -> the (empty) address input (text is never overwritten);
 * - create from an empty caret -> the text input;
 * - edit an existing link -> the address input with the current address selected.
 */
function focusLinkEditor(state: LinkEditorState | null = linkEditor.value): void {
  if (!state) return
  if (state.mode === 'edit') {
    const input = linkAddressInput.value
    if (!input) return
    input.focus()
    input.select()
    return
  }
  if (state.selectionWasEmpty) {
    linkTextInput.value?.focus()
    return
  }
  linkAddressInput.value?.focus()
}

function openLinkEditor(entry: LinkEntry, anchor: HTMLElement | null): void {
  if (!canEditLinks.value) return
  const current = editor.value
  if (!current) return
  if (linkEditor.value) {
    // Already open: never stack a second popup; just move focus into the existing one.
    focusLinkEditor()
    return
  }
  hideLinkHoverToolbar()
  const target = entry.mode === 'edit' ? entry.target : null
  const focusRange = target ?? entry.selection
  const position = linkEditorPosition(focusRange, anchor)
  linkEditor.value = {
    mode: entry.mode,
    text: entry.text,
    href: entry.href,
    originalTarget: target ? { ...target } : null,
    targetRange: target ? { from: target.from, to: target.to } : null,
    selectionRange: { from: entry.selection.from, to: entry.selection.to },
    selectionWasEmpty: entry.selection.from === entry.selection.to,
    originalSelectionText: entry.selectionText,
    canRemove: entry.canRemove,
    canDelete: entry.canDelete,
    addressTouched: false,
    addressDirty: false,
    targetStructureChanged: false,
    submitting: false,
    top: position.top,
    left: position.left,
    anchor,
  }
  void nextTick(() => focusLinkEditor())
}

function openLinkEditorFromSelection(): void {
  const current = editor.value
  if (!current || !canEditLinks.value) return
  if (linkEditor.value) {
    focusLinkEditor()
    return
  }
  const selection = current.state.selection
  const entry = resolveLinkEntry(
    current.state.doc,
    { from: selection.from, to: selection.to },
    selection.empty,
  )
  openLinkEditor(entry, null)
}

function editHoveredLink(): void {
  const hover = linkHoverToolbar.value
  const current = editor.value
  if (!hover || !current || !canEditLinks.value) return
  const range = editorLinkRangeAtAnchor(hover.anchor)
  if (!range) {
    hideLinkHoverToolbar()
    return
  }
  const entry = resolveLinkEntry(current.state.doc, range, false)
  if (entry.mode !== 'edit' || !entry.target) {
    hideLinkHoverToolbar()
    return
  }
  openLinkEditor(entry, hover.anchor)
}

function focusEditorBody(): void {
  const current = editor.value
  if (!current || !canEditLinks.value) return
  current.view.focus()
}

function closeLinkEditor(restoreFocus = true): void {
  if (!linkEditor.value) return
  linkEditor.value = null
  if (restoreFocus) void nextTick(focusEditorBody)
}

function cancelLinkEditor(): void {
  closeLinkEditor(true)
}

function closeLinkEditorForConflict(): void {
  closeLinkEditor(false)
  toast(LINK_CONFLICT_MESSAGE, 'error')
  void nextTick(focusEditorBody)
}

function onLinkEditorEscape(event: KeyboardEvent): void {
  if (!linkEditor.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  cancelLinkEditor()
}

function onLinkEditorOutsidePointerDown(event: PointerEvent): void {
  linkOpenSuppressedByPopupDismiss = false
  if (!linkEditor.value) return
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('.link-editor')) return
  if (target?.closest('[data-link-entry]')) return
  linkOpenSuppressedByPopupDismiss = true
  cancelLinkEditor()
}

function onLinkEditorKeydown(event: KeyboardEvent): void {
  const state = linkEditor.value
  if (!state) return
  if (isLinkShortcutEvent(event)) {
    // Re-triggering the link shortcut while the popup is already open only moves focus
    // into the existing popup; it never stacks a second popup or opens global search.
    event.preventDefault()
    event.stopPropagation()
    focusLinkEditor()
    return
  }
  if (event.key === 'Enter') {
    if (!(event.target instanceof HTMLInputElement)) return
    event.preventDefault()
    event.stopPropagation()
    if (linkAddressValidation.value.valid) void submitLinkEditor()
    else {
      state.addressTouched = true
      linkAddressInput.value?.focus()
    }
    return
  }
  if (event.key === 'Tab') {
    event.preventDefault()
    event.stopPropagation()
    if (event.shiftKey) {
      if (document.activeElement === linkAddressInput.value) linkTextInput.value?.focus()
      else linkAddressInput.value?.focus()
    } else if (document.activeElement === linkTextInput.value) linkAddressInput.value?.focus()
    else linkTextInput.value?.focus()
  }
}

function dispatchLinkTransaction(current: Editor, transaction: Transaction): void {
  linkEditorApplying = true
  try {
    current.view.dispatch(transaction)
  } finally {
    linkEditorApplying = false
  }
}

async function submitLinkEditor(): Promise<void> {
  const current = editor.value
  const state = linkEditor.value
  if (!current || !state || state.submitting || !canEditLinks.value) return
  const validation = linkAddressValidation.value
  const href = linkSubmitHref.value
  if (!validation.valid || !href) {
    state.addressTouched = true
    linkAddressInput.value?.focus()
    return
  }
  if (state.mode === 'edit') {
    if (state.targetStructureChanged || !state.targetRange || !state.originalTarget ||
      !linkTargetStillMatches(current.state.doc, state.targetRange, state.originalTarget)) {
      closeLinkEditorForConflict()
      return
    }
  } else {
    if (
      state.targetStructureChanged ||
      !selectionStillMatches(current.state.doc, state.selectionRange, state.originalSelectionText)
    ) {
      closeLinkEditorForConflict()
      return
    }
    if (state.selectionWasEmpty && !canInsertAt(current.state.doc, state.selectionRange.from)) {
      closeLinkEditorForConflict()
      return
    }
  }
  state.submitting = true
  const transaction = updateLinkTransaction(current.state, {
    mode: state.mode,
    range: state.mode === 'edit' ? state.targetRange! : state.selectionRange,
    originalTarget: state.mode === 'edit' ? state.originalTarget : null,
    originalSelectionText: state.originalSelectionText,
    selectionWasEmpty: state.selectionWasEmpty,
    text: state.text,
    href,
  })
  if (!transaction) {
    state.submitting = false
    return
  }
  dispatchLinkTransaction(current, transaction)
  closeLinkEditor(true)
}

function removeLinkFromEditor(): void {
  const current = editor.value
  const state = linkEditor.value
  if (!current || !state || state.mode !== 'edit' || !state.canRemove || !state.targetRange) return
  if (state.targetStructureChanged || !state.originalTarget ||
    !linkTargetStillMatches(current.state.doc, state.targetRange, state.originalTarget)) {
    closeLinkEditorForConflict()
    return
  }
  const transaction = removeLinkTransaction(current.state, state.targetRange)
  if (!transaction) return
  dispatchLinkTransaction(current, transaction)
  closeLinkEditor(true)
}

function deleteTextFromEditor(): void {
  const current = editor.value
  const state = linkEditor.value
  if (!current || !state || state.mode !== 'edit' || !state.canDelete || !state.targetRange) return
  if (state.targetStructureChanged || !state.originalTarget ||
    !linkTargetStillMatches(current.state.doc, state.targetRange, state.originalTarget)) {
    closeLinkEditorForConflict()
    return
  }
  const transaction = deleteLinkTextTransaction(current.state, state.targetRange)
  if (!transaction) return
  dispatchLinkTransaction(current, transaction)
  closeLinkEditor(true)
}

function removeHoveredLink(): void {
  const current = editor.value
  const hover = linkHoverToolbar.value
  if (!current || !hover || !canEditLinks.value) return
  const range = editorLinkRangeAtAnchor(hover.anchor)
  hideLinkHoverToolbar()
  if (!range) return
  const transaction = removeLinkTransaction(current.state, range)
  if (!transaction) return
  dispatchLinkTransaction(current, transaction)
  current.view.focus()
}

function deleteHoveredLinkText(): void {
  const current = editor.value
  const hover = linkHoverToolbar.value
  if (!current || !hover || !canEditLinks.value) return
  const range = editorLinkRangeAtAnchor(hover.anchor)
  hideLinkHoverToolbar()
  if (!range) return
  const transaction = deleteLinkTextTransaction(current.state, range)
  if (!transaction) return
  dispatchLinkTransaction(current, transaction)
  current.view.focus()
}

/** Saved href of the hovered link, read from the live document when the anchor resolves. */
function hoveredLinkSavedHref(anchor: HTMLAnchorElement, fallback: string): string {
  const current = editor.value
  if (!current) return fallback
  const range = editorLinkRangeAtAnchor(anchor)
  if (!range) return fallback
  const run = collectLinkRuns(current.state.doc)
    .find((item) => item.from === range.from && item.to === range.to)
  return run?.href ?? fallback
}

/**
 * Copies the hovered link without opening it or touching the document, route, undo stack
 * or collaboration state (PRD F-6). Plain addresses copy the saved value trimmed; title
 * links copy the current article's canonical URL + `#<encoded slug>`.
 */
async function copyHoveredLink(): Promise<void> {
  const current = editor.value
  const hover = linkHoverToolbar.value
  if (!current || !hover || !canEditLinks.value) return
  const href = hoveredLinkSavedHref(hover.anchor, hover.href)
  const value = resolveCopyLinkValue(href, {
    ...liveLinkTitleContext(),
    pathname: typeof window === 'undefined' ? '' : window.location.pathname,
  })
  try {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      throw new Error('clipboard unavailable')
    }
    await clipboard.writeText(value)
    toast(LINK_COPY_SUCCESS_MESSAGE)
  } catch {
    toast(LINK_COPY_FAILURE_MESSAGE, 'error')
  }
}

function mapLinkEditorThroughTransaction(transaction: Transaction): void {
  const state = linkEditor.value
  if (!state || linkEditorApplying || !transaction.docChanged) return
  const mapRange = (range: LinkRange): LinkRange => {
    if (range.from === range.to) {
      const pos = transaction.mapping.map(range.from, 1)
      return { from: pos, to: pos }
    }
    const from = transaction.mapping.map(range.from, 1)
    const to = transaction.mapping.map(range.to, -1)
    const mapped = { from: Math.min(from, to), to: Math.max(from, to) }
    if (mapped.to - mapped.from !== range.to - range.from) state.targetStructureChanged = true
    return mapped
  }
  if (state.targetRange) state.targetRange = mapRange(state.targetRange)
  state.selectionRange = mapRange(state.selectionRange)
}

watch(canEditLinks, (editable) => {
  if (editable) return
  hideLinkHoverToolbar()
  if (linkEditor.value) closeLinkEditor(false)
})

function focusEnd() {
  editor.value?.commands.focus('end')
}

function focusStart() {
  editor.value?.commands.focus('start')
}

/**
 * Undoes / redoes the latest local edit (PRD article-undo F-1/F-4). The header buttons call
 * these; the keyboard shortcuts are ProseMirror's own keymap from UndoRedo. Focusing the body
 * puts the caret back where the history step restores it (F-5).
 */
function undoBody(): boolean {
  const current = editor.value
  if (!current || !current.isEditable || !bodyEditable.value || openBoardId.value != null || collabReset) return false
  current.view.focus()
  const changed = current.commands.undo()
  syncHistoryState(current)
  return changed
}

function redoBody(): boolean {
  const current = editor.value
  if (!current || !current.isEditable || !bodyEditable.value || openBoardId.value != null || collabReset) return false
  current.view.focus()
  const changed = current.commands.redo()
  syncHistoryState(current)
  return changed
}

function deleteTableRowKeepingPosition() {
  const current = editor.value
  if (!current) return
  const rect = selectedRect(current.state)
  if (rect.top === 0 && rect.bottom === rect.map.height) {
    current.chain().focus().deleteTable().run()
    return
  }
  let transaction: Transaction | null = null
  deleteTableRows(current.state, (next) => {
    const table = next.doc.nodeAt(rect.tableStart - 1)
    if (!table) return
    const map = TableMap.get(table)
    const row = Math.max(0, Math.min(rect.top, map.height - 1))
    const column = Math.max(0, Math.min(rect.left, map.width - 1))
    const cellPos = rect.tableStart + map.positionAt(row, column, table)
    next.setSelection(TextSelection.near(next.doc.resolve(cellPos + 2), 1))
    transaction = next
  })
  if (!transaction) return
  current.view.dispatch(transaction)
  current.view.focus()
}

function deleteTableColumnKeepingPosition() {
  const current = editor.value
  if (!current) return
  const rect = selectedRect(current.state)
  if (rect.left === 0 && rect.right === rect.map.width) {
    current.chain().focus().deleteTable().run()
    return
  }
  let transaction: Transaction | null = null
  deleteTableColumns(current.state, (next) => {
    const table = next.doc.nodeAt(rect.tableStart - 1)
    if (!table) return
    const map = TableMap.get(table)
    const row = Math.max(0, Math.min(rect.top, map.height - 1))
    const column = Math.max(0, Math.min(rect.left, map.width - 1))
    const cellPos = rect.tableStart + map.positionAt(row, column, table)
    next.setSelection(TextSelection.near(next.doc.resolve(cellPos + 2), 1))
    transaction = next
  })
  if (!transaction) return
  current.view.dispatch(transaction)
  current.view.focus()
}

function mergeTableSelection(): void {
  const current = editor.value
  if (!current || !bodyEditable.value) return
  if (mergeSelectedTableCells(current.state, current.view.dispatch)) current.view.focus()
}

function splitTableSelection(): void {
  const current = editor.value
  if (!current || !bodyEditable.value) return
  if (splitSelectedTableCells(current.state, current.view.dispatch)) current.view.focus()
}

function addTableRowBefore(): void {
  if (!bodyEditable.value) return
  editor.value?.chain().focus().addRowBefore().run()
}

function addTableColumnAfter(): void {
  if (!bodyEditable.value) return
  editor.value?.chain().focus().addColumnAfter().run()
}

type TableInlineMark = 'bold' | 'italic' | 'underline' | 'strike' | 'code'

function toggleTableMark(name: TableInlineMark): void {
  if (!bodyEditable.value) return
  const current = editor.value
  if (!current) return
  if (current.state.selection instanceof CellSelection) {
    const transaction = toggleMarkInSelection(current.state, name)
    if (transaction) {
      current.view.dispatch(transaction)
      current.view.focus()
    }
    return
  }
  const chain = current.chain().focus()
  if (name === 'bold') chain.toggleBold()
  else if (name === 'italic') chain.toggleItalic()
  else if (name === 'underline') chain.toggleUnderline()
  else if (name === 'strike') chain.toggleStrike()
  else chain.toggleCode()
  chain.run()
}

function toggleTableBold(): void {
  toggleTableMark('bold')
}

function toggleTableItalic(): void {
  toggleTableMark('italic')
}

function toggleTableUnderline(): void {
  toggleTableMark('underline')
}

function toggleTableStrike(): void {
  toggleTableMark('strike')
}

function toggleTableCode(): void {
  toggleTableMark('code')
}

function setTableTextColor(value: TextColorValue | null): void {
  if (!bodyEditable.value) return
  const current = editor.value
  if (!current) return
  const normalized = value == null ? null : normalizeTextColor(value)
  if (value != null && !normalized) return
  const selection = current.state.selection
  if (selection instanceof CellSelection || !selection.empty) {
    const transaction = setMarkValueInSelection(current.state, 'textColor', normalized)
    if (transaction) {
      current.view.dispatch(transaction)
      current.view.focus()
    }
    return
  }
  const chain = current.chain().focus()
  if (normalized) chain.setMark('textColor', { value: normalized })
  else chain.unsetMark('textColor')
  chain.run()
}

function setTableTextHighlight(value: TextHighlightValue | null): void {
  if (!bodyEditable.value) return
  const current = editor.value
  if (!current) return
  const normalized = value == null ? null : normalizeTextHighlight(value)
  if (value != null && !normalized) return
  const selection = current.state.selection
  if (selection instanceof CellSelection || !selection.empty) {
    const transaction = setMarkValueInSelection(current.state, 'textHighlight', normalized)
    if (transaction) {
      current.view.dispatch(transaction)
      current.view.focus()
    }
    return
  }
  const chain = current.chain().focus()
  if (normalized) chain.setMark('textHighlight', { value: normalized })
  else chain.unsetMark('textHighlight')
  chain.run()
}

function clearTableTextTone(): void {
  if (!bodyEditable.value) return
  const current = editor.value
  if (!current) return
  const selection = current.state.selection
  if (selection instanceof CellSelection || !selection.empty) {
    const transaction = clearMarksInSelection(current.state, ['textColor', 'textHighlight'])
    if (transaction) {
      current.view.dispatch(transaction)
      current.view.focus()
    }
    return
  }
  current.chain().focus().unsetMark('textColor').unsetMark('textHighlight').run()
}

function commentSelection() {
  if (!editor.value) return
  const { from, to, empty } = editor.value.state.selection
  if (empty) return
  const quote = editor.value.state.doc.textBetween(from, to, '\n', '\n')
  if (!quote.trim()) return
  emit('commentSelection', { start: from, end: to, quote })
}

function focusAnchor(anchor: TextAnchor) {
  if (!editor.value) return
  if (anchor.scope === 'image') {
    const resolution = resolveImageAnchor(editor.value.state.doc, anchor)
    if (!resolution) return
    const node = editor.value.view.nodeDOM(resolution.start)
    if (node instanceof Element) node.scrollIntoView({ behavior: 'smooth', block: 'center' })
    try {
      editor.value.view.dispatch(editor.value.state.tr.setSelection(
        NodeSelection.create(editor.value.state.doc, resolution.start),
      ))
    } catch {
      // The image may have been removed between resolution and selection.
    }
    return
  }
  const range = resolveAnchor(editor.value.state.doc, anchor)
  if (!range) return
  editor.value.view.dispatch(editor.value.state.tr.setSelection(TextSelection.create(editor.value.state.doc, range.start, range.end)))
  editor.value.commands.focus()
}

function anchorTop(anchor: TextAnchor): number | null {
  if (!editor.value) return null
  if (anchor.scope === 'image') {
    const resolution = resolveImageAnchor(editor.value.state.doc, anchor)
    if (!resolution) return null
    const node = editor.value.view.nodeDOM(resolution.start)
    return node instanceof Element
      ? node.getBoundingClientRect().top
      : editor.value.view.coordsAtPos(resolution.start).top
  }
  const range = resolveAnchor(editor.value.state.doc, anchor)
  if (!range) return null
  return editor.value.view.coordsAtPos(range.start).top
}

/** Expands folded sections that contain {@code pos}, so a jump target becomes visible. */
function openFoldsContaining(pos: number) {
  const current = editor.value
  if (!current) return
  const foldState = headingFoldKey.getState(current.state)
  if (!foldState || !foldState.collapsed.size) return
  const headings = collectHeadings(current.state.doc)
  const open: number[] = []
  headings.forEach((heading, at) => {
    if (foldState.collapsed.has(heading.pos) && pos > heading.pos && pos < sectionEnd(current.state.doc, headings, at)) {
      open.push(heading.pos)
    }
  })
  if (open.length) {
    current.view.dispatch(current.state.tr.setMeta(headingFoldKey, { open }).setMeta('addToHistory', false))
  }
}

/** Expands folded ancestors so a heading picked from the TOC becomes visible. */
function revealHeading(index: number) {
  const current = editor.value
  if (!current) return
  const headings = collectHeadings(current.state.doc)
  const target = headings[index]
  if (!target) return
  openFoldsContaining(target.pos)
}

/**
 * Scrolls to the recipient's Nth mention and flashes it. Used when a mention notification
 * is clicked; falls back to the last mention when the passage was edited or removed.
 */
function revealMention(userId: number, occurrence: number): boolean {
  const current = editor.value
  if (!current) return false
  const nodes = Array.from(current.view.dom.querySelectorAll<HTMLElement>(`span[data-mention-id="${userId}"]`))
  if (!nodes.length) return false
  const at = Math.max(0, Math.min(occurrence, nodes.length - 1))
  const target = nodes[at]
  pinnedMention = { userId, occurrence: at }
  markMyMentions()
  try {
    openFoldsContaining(current.view.posAtDOM(target, 0))
  } catch {
    // The DOM node may not be known to the view during a transient render; scrolling still works.
  }
  requestAnimationFrame(() => {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' })
    target.classList.remove('mention-flash')
    void target.offsetWidth
    target.classList.add('mention-flash')
    // The pulse is brief; the mention-pinned class keeps the target highlighted afterwards.
    window.setTimeout(() => target.classList.remove('mention-flash'), 2400)
  })
  return true
}

defineExpose({
  focusEnd,
  focusStart,
  refreshCursor,
  undo: undoBody,
  redo: redoBody,
  focusAnchor,
  anchorTop,
  cursorForAnchor,
  revealHeading,
  revealMention,
  applyCollabPayload,
  collabVersionNow,
  collabHasPending,
  flushCollab,
  insertImageAfterBoard,
})
</script>

<template>
  <div ref="editorRoot" class="block-editor"
       @pointermove="onEditorPointerMove" @pointerleave="onEditorPointerLeave">
    <button v-if="bodyEditable && tableCellInsertTarget" class="block-insert-trigger" type="button"
            :style="{ top: `${tableCellInsertTarget.top}px`, left: `${tableCellInsertTarget.left}px` }"
            title="插入内容块" aria-label="插入内容块" aria-haspopup="menu"
            :aria-expanded="insertMenuOpen" @pointerdown.prevent.stop
            @blur="onTableCellControlBlur"
            @click.stop="openTableCellInsertMenu">
      <AppIcon name="plus" :size="15" />
    </button>
    <button v-if="bodyEditable && tableCellBlockHint" type="button"
            class="block-cursor-hint block-cursor-hint--cell"
            :style="{ top: `${tableCellBlockHint.top}px`, left: `${tableCellBlockHint.left}px` }"
            :title="`${cellBlockTypeLabel(tableCellBlockHint.type)}，打开转换为菜单`"
            :aria-label="`${cellBlockTypeLabel(tableCellBlockHint.type)}，转换为`"
            aria-haspopup="menu" :aria-expanded="tableCellBlockMenuOpen"
            @pointerdown.prevent.stop @mousedown.prevent.stop
            @blur="onTableCellControlBlur"
            @click.stop="openTableCellBlockMenu(true)">
      <BlockCursorIcon :type="tableCellBlockHint.type" :size="17" />
    </button>
    <BlockCursorMenu v-if="canShowBlockCursor && tableCellBlockMenuOpen && tableCellBlockMenuAnchor && tableCellBlockConversion"
                     ref="tableCellBlockMenuRef"
                     :conversion="tableCellBlockConversion"
                     :targets="CELL_BLOCK_TARGETS" :show-actions="false"
                     :top="tableCellBlockMenuAnchor.top" :left="tableCellBlockMenuAnchor.left"
                     :autofocus="tableCellBlockMenuAutofocus"
                     @close="closeTableCellBlockMenu(true)"
                     @convert="chooseTableCellBlockConversion" />
    <button v-if="bodyEditable && visibleInsertTarget" class="block-insert-trigger" type="button"
            :style="{ top: `${visibleInsertTarget.top}px`, left: `${visibleInsertTarget.left}px` }"
            title="插入内容块" aria-label="插入内容块" aria-haspopup="menu"
            :aria-expanded="insertMenuOpen" @pointerenter="cancelHideInsertTarget"
            @pointerleave="scheduleHideInsertTarget" @pointerdown.prevent.stop @click.stop="openInsertMenu">
      <AppIcon name="plus" :size="15" />
    </button>
    <div v-if="bodyEditable && visibleInsertTarget && insertMenuOpen" ref="insertMenuPanel"
         class="block-insert-panel" tabindex="-1"
         :style="{ top: `${visibleInsertTarget.menuTop}px`, left: `${visibleInsertTarget.menuLeft}px` }"
         @pointerdown.stop @keydown="onInsertMenuKeyDown">
      <SlashMenu ref="insertMenuRef" :items="insertCommands" :command="chooseInsertCommand" />
    </div>
    <div v-if="bodyEditable && tableInsertClipStyle && tableInsertTopShadowStyle" class="table-insert-shadow-clip"
         :style="{ top: `${tableInsertClipStyle.top}px`, left: `${tableInsertClipStyle.left}px`, width: `${tableInsertClipStyle.width}px`, height: `${tableInsertClipStyle.height}px` }">
      <div v-if="tableInsertRailTrack" class="table-insert-track-band"
           :class="`table-insert-track-band--${tableInsertRailTrack.kind}`"
           :style="{ top: `${tableInsertRailTrack.band.top}px`, left: `${tableInsertRailTrack.band.left}px`, width: `${tableInsertRailTrack.band.width}px`, height: `${tableInsertRailTrack.band.height}px` }" />
      <div class="table-insert-left-shadow"
           @pointerenter="updateTableInsertRailTrack($event, 'row')"
           @pointermove="updateTableInsertRailTrack($event, 'row')"
           @pointerleave="onTableInsertRailLeave"
           @pointerdown.prevent.stop="selectTableInsertRailTrack('row', $event)" />
      <div class="table-insert-top-shadow"
           :style="{ top: `${tableInsertTopShadowStyle.top}px`, left: `${tableInsertTopShadowStyle.left}px`, width: `${tableInsertTopShadowStyle.width}px`, height: `${tableInsertTopShadowStyle.height}px` }"
           @pointerenter="updateTableInsertRailTrack($event, 'column')"
           @pointermove="updateTableInsertRailTrack($event, 'column')"
           @pointerleave="onTableInsertRailLeave"
           @pointerdown.prevent.stop="selectTableInsertRailTrack('column', $event)" />
      <div v-if="tableInsertRailTrack" class="table-insert-rail-highlight"
           :style="{ top: `${tableInsertRailTrack.rail.top}px`, left: `${tableInsertRailTrack.rail.left}px`, width: `${tableInsertRailTrack.rail.width}px`, height: `${tableInsertRailTrack.rail.height}px` }" />
    </div>
    <TableBlockMenu v-if="bodyEditable && tableBlockMenuOpen && tableBlockMenuAnchor && tableBlockMenuState"
                    :state="tableBlockMenuState" :can-equalize="tableBlockMenuCanEqualize"
                    :top="tableBlockMenuAnchor.menuTop" :left="tableBlockMenuAnchor.menuLeft"
                    :autofocus="tableBlockMenuAutofocus"
                    @close="closeTableBlockMenu(true)"
                    @toggle-title-row="toggleTableTitleRow"
                    @toggle-title-column="toggleTableTitleColumn"
                    @equalize="equalizeTableColumns"
                    @copy="copyWholeTable"
                    @cut="cutWholeTable"
                    @remove="deleteWholeTable" />

    <div v-if="canShowBlockCursor && blockCursorGeometry" class="block-cursor-hint"
         :class="{ 'is-dragging': blockCursorDragging }"
         :style="{ top: `${blockCursorGeometry.capsule.top}px`, left: `${blockCursorGeometry.capsule.left}px` }">
      <button type="button" class="block-cursor-hint-type"
              :title="`${blockTypeLabel(blockCursorGeometry.target.type)}，打开块菜单`"
              :aria-label="`${blockTypeLabel(blockCursorGeometry.target.type)}，打开块菜单`"
              aria-haspopup="menu" :aria-expanded="blockCursorMenuOpen"
              @mousedown.prevent.stop @focus="onBlockCursorControlFocus" @blur="onBlockCursorControlBlur"
              @click.stop="toggleBlockCursorMenu">
        <BlockCursorIcon :type="blockCursorGeometry.target.type" :size="17" />
      </button>
      <button type="button" class="block-cursor-hint-grip"
              :title="`拖动${blockTypeLabel(blockCursorGeometry.target.type)}`"
              :aria-label="`拖动${blockTypeLabel(blockCursorGeometry.target.type)}`"
              @pointerdown.prevent.stop="startNormalBlockDrag"
              @focus="onBlockCursorControlFocus" @blur="onBlockCursorControlBlur">
        <span class="block-drag-grip block-cursor-grip" aria-hidden="true" />
      </button>
    </div>
    <BlockCursorMenu v-if="canShowBlockCursor && blockCursorMenuOpen && blockCursorMenuAnchor && blockCursorConversion"
                     ref="blockCursorMenuRef"
                     :conversion="blockCursorConversion"
                     :top="blockCursorMenuAnchor.top" :left="blockCursorMenuAnchor.left"
                     :autofocus="blockCursorMenuAutofocus"
                     @close="closeBlockCursorMenu(true)"
                     @convert="chooseBlockCursorConversion"
                     @copy="copyBlockCursorBlock"
                     @remove="removeBlockCursorBlock" />
    <span v-if="blockCursorCopied" class="block-cursor-copied" role="status" aria-live="polite">已复制</span>

    <button v-if="bodyEditable && activeBlockDragHandle" class="block-drag-handle"
            :class="{ 'is-dragging': tableDragActive }" type="button"
            :style="{ top: `${activeBlockDragHandle.top}px`, left: `${activeBlockDragHandle.left}px`, width: `${TABLE_DRAG_HANDLE_WIDTH}px`, height: `${TABLE_DRAG_HANDLE_HEIGHT}px` }"
            :title="activeBlockDragHandleTitle"
            :aria-label="activeBlockDragHandleTitle"
            :aria-haspopup="activeBlockDragHandleBehavior?.ariaHasPopup"
            :aria-expanded="activeBlockDragHandleBehavior?.ariaExpanded"
            @pointerdown.prevent.stop="startBlockDrag"
            @pointerenter="onBlockDragHandlePointerEnter"
            @pointerleave="onBlockDragHandlePointerLeave"
            @keydown="onBlockDragHandleKeyDown"
            @click.stop="onBlockDragHandleClick">
      <svg v-if="activeBlockDragHandle.kind === 'table'" class="block-drag-icon" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2" y="2.75" width="12" height="10.5" rx="2"
              fill="#e9f8ef" stroke="currentColor" stroke-width="1.3" />
        <path d="M2 6.2h12M6.2 6.2v7.05M9.9 6.2v7.05"
              fill="none" stroke="currentColor" stroke-width="1.1" />
      </svg>
      <svg v-else-if="activeBlockDragHandle.kind === 'code'" class="block-drag-icon" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2" y="2.75" width="12" height="10.5" rx="2"
              fill="#e9f8ef" stroke="currentColor" stroke-width="1.3" />
        <path d="M6.4 5.6 4.4 8l2 2.4M9.6 5.6 11.6 8l-2 2.4"
              fill="none" stroke="currentColor" stroke-width="1.15"
              stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <BoardIcon v-else-if="activeBlockDragHandle.kind === 'board'" class="block-drag-icon" :size="14" />
      <svg v-else class="block-drag-icon" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2" y="2.75" width="12" height="10.5" rx="2"
              fill="#e9f8ef" stroke="currentColor" stroke-width="1.3" />
        <path d="M2.5 8h11" stroke="currentColor" stroke-width="1.2" />
        <circle cx="5" cy="8" r="0.9" fill="currentColor" />
        <circle cx="11" cy="8" r="0.9" fill="currentColor" />
      </svg>
      <span v-if="activeBlockDragHandleBehavior?.showGrip" class="block-drag-grip" aria-hidden="true" />
    </button>
    <div v-if="tableDragDropLine" class="block-drag-drop-line"
         :style="{ top: `${tableDragDropLine.top}px`, left: `${tableDragDropLine.left}px`, width: `${tableDragDropLine.width}px` }" />
    <div v-if="hoveredTableInsertGuide" class="table-insert-guide"
         :class="`table-insert-guide--${hoveredTableInsertGuide.kind}`"
         :style="{ top: `${hoveredTableInsertGuide.line.top}px`, left: `${hoveredTableInsertGuide.line.left}px`, width: `${hoveredTableInsertGuide.line.width}px`, height: `${hoveredTableInsertGuide.line.height}px` }" />
    <button v-for="handle in visibleTableInsertHandles" :key="handle.key" type="button"
            class="table-insert-dot" :class="[`table-insert-dot--${handle.kind}`, { 'is-active': tableInsertHoveredKey === handle.key }]"
            :style="{ top: `${handle.top}px`, left: `${handle.left}px` }"
            :title="handle.kind === 'row'
              ? (handle.placement === 'after' ? '在下方插入行' : '在上方插入行')
              : (handle.placement === 'after' ? '在右侧插入列' : '在左侧插入列')"
            :aria-label="handle.kind === 'row'
              ? (handle.placement === 'after' ? '在下方插入行' : '在上方插入行')
              : (handle.placement === 'after' ? '在右侧插入列' : '在左侧插入列')"
            @pointerenter="activateTableInsertHandle(handle)"
            @pointerleave="onTableInsertDotLeave($event, handle)"
            @focus="activateTableInsertHandle(handle)" @blur="deactivateTableInsertHandle(handle)"
            @mousedown.prevent.stop @click.stop="insertTableRowOrColumn(handle)" />
    <BubbleMenu v-if="editor" key="text-bubble-edit" :editor="editor" class="bubble-menu" plugin-key="textBubbleEdit"
                :update-delay="0" :should-show="editTextBubbleVisible">
      <button :class="{ on: editor.isActive('heading', { level: 1 }) }" title="一级标题" @click="editor.chain().focus().toggleHeading({ level: 1 }).run()">H1</button>
      <button :class="{ on: editor.isActive('heading', { level: 2 }) }" title="二级标题" @click="editor.chain().focus().toggleHeading({ level: 2 }).run()">H2</button>
      <button :class="{ on: editor.isActive('heading', { level: 3 }) }" title="三级标题" @click="editor.chain().focus().toggleHeading({ level: 3 }).run()">H3</button>
      <span class="sep" />
      <button :class="{ on: editor.isActive('bold') }" title="加粗 Ctrl+B" @click="editor.chain().focus().toggleBold().run()"><b>B</b></button>
      <button :class="{ on: editor.isActive('italic') }" title="斜体 Ctrl+I" @click="editor.chain().focus().toggleItalic().run()"><i>I</i></button>
      <button :class="{ on: editor.isActive('underline') }" title="下划线 Ctrl+U" @click="editor.chain().focus().toggleUnderline().run()"><u>U</u></button>
      <button :class="{ on: editor.isActive('strike') }" title="删除线" @click="editor.chain().focus().toggleStrike().run()"><s>S</s></button>
      <button :class="{ on: editor.isActive('code') }" title="行内代码" @click="editor.chain().focus().toggleCode().run()">&lt;/&gt;</button>
      <button :class="{ on: editor.isActive('link') }" title="链接" data-link-entry @click="openLinkEditorFromSelection"><AppIcon name="link" :size="15" /></button>
      <button class="bubble-comment" title="评论选中内容" @mousedown.prevent="commentSelection">
        <AppIcon name="comment" :size="15" />评论
      </button>
    </BubbleMenu>
    <BubbleMenu v-if="editor" key="text-bubble-comment" :editor="editor" class="bubble-menu" plugin-key="textBubbleComment"
                :update-delay="0" :should-show="commentTextBubbleVisible">
      <button class="bubble-comment" title="评论选中内容" @mousedown.prevent="commentSelection">
        <AppIcon name="comment" :size="15" />评论
      </button>
    </BubbleMenu>

    <button v-if="imageAction" class="image-comment-trigger" type="button"
            :style="{ top: `${imageAction.top}px`, left: `${imageAction.left}px` }"
            @mousedown.prevent @click="startImageComment">
      <AppIcon name="comment" :size="14" />评论图片
    </button>

    <BubbleMenu v-if="editor" key="table-tools-bubble" :editor="editor" class="table-tools" plugin-key="tableTools"
                role="toolbar" aria-label="表格工具栏" :update-delay="0" :resize-delay="0"
                :should-show="shouldShowTableToolbar"
                :options="tableMenuOptions" :get-referenced-virtual-element="tableVirtualElement">
      <TableToolbar v-if="tableToolbarActive"
        :info="tableToolbarInfo" :state="tableToolbarState" :active="tableToolbarActive"
        @merge="mergeTableSelection"
        @split="splitTableSelection"
        @set-bg="setCellBg"
        @set-text-align="setCellAlign"
        @set-valign="setCellValign"
        @toggle-bold="toggleTableBold"
        @toggle-italic="toggleTableItalic"
        @toggle-underline="toggleTableUnderline"
        @toggle-strike="toggleTableStrike"
        @toggle-code="toggleTableCode"
        @set-text-color="setTableTextColor"
        @set-highlight="setTableTextHighlight"
        @clear-text-tone="clearTableTextTone"
        @link="openLinkEditorFromSelection"
        @comment="commentSelection"
        @copy="copyTableSelection()"
        @add-row="addTableRowBefore"
        @add-column="addTableColumnAfter"
        @delete-row="deleteTableRowKeepingPosition"
        @delete-column="deleteTableColumnKeepingPosition"
        @toggle-header-row="toggleTableHeaderRow"
        @toggle-header-column="toggleTableHeaderColumn"
        @toggle-serial="toggleTableSerial"
        @toggle-sticky-row="toggleTableStickyRow"
        @toggle-sticky-column="toggleTableStickyColumn"
        @clear-sticky="clearTableSticky"
        @equalize="equalizeTableColumns"
        @set-block-style="setTableCellBlockStyle"
        @focus-editor="focusTableToolbarEditor"
        @delete-table="deleteWholeTable" />
    </BubbleMenu>

    <div v-if="linkHoverToolbar && canEditLinks" class="link-hover-toolbar" role="toolbar"
         aria-label="链接工具栏" :style="{ top: `${linkHoverToolbar.top}px`, left: `${linkHoverToolbar.left}px` }"
         @pointerenter="onLinkHoverToolbarEnter" @pointerleave="onLinkHoverToolbarLeave">
      <span class="link-hover-url" :title="linkHoverToolbar.href">{{ summarizeLinkAddress(linkHoverToolbar.href) }}</span>
      <button type="button" class="link-hover-btn" @mousedown.prevent @click="editHoveredLink">编辑链接</button>
      <button type="button" class="link-hover-btn" @mousedown.prevent @click="removeHoveredLink">移除链接</button>
      <button type="button" class="link-hover-btn link-hover-btn--danger" @mousedown.prevent @click="deleteHoveredLinkText">删除文字</button>
      <button type="button" class="link-hover-btn" aria-label="复制链接" @mousedown.prevent @click="copyHoveredLink">复制链接</button>
    </div>

    <div v-if="linkEditor && canEditLinks" class="link-editor" role="dialog" aria-modal="false"
         :aria-label="linkEditor.mode === 'edit' ? '编辑链接' : '插入链接'"
         :style="{ top: `${linkEditor.top}px`, left: `${linkEditor.left}px` }"
         @keydown="onLinkEditorKeydown">
      <div class="link-editor-title">{{ linkEditor.mode === 'edit' ? '编辑链接' : '插入链接' }}</div>
      <label class="link-editor-field">
        <span class="link-editor-label">链接文字</span>
        <input ref="linkTextInput" v-model="linkEditor.text" type="text" class="link-editor-input"
               placeholder="输入文本" autocomplete="off" spellcheck="false" />
      </label>
      <label class="link-editor-field" :class="{ 'link-editor-field--invalid': showLinkAddressError }">
        <span class="link-editor-label">链接地址</span>
        <input ref="linkAddressInput" v-model="linkEditor.href" type="text" class="link-editor-input"
               placeholder="粘贴或输入链接" autocomplete="off" spellcheck="false"
               :aria-invalid="showLinkAddressError"
               :aria-describedby="linkAddressDescribedBy"
               @input="linkEditor.addressTouched = true; linkEditor.addressDirty = true" />
      </label>
      <div v-if="showLinkAddressError" id="link-editor-error" class="form-error link-editor-error" role="alert">
        {{ linkAddressError }}
      </div>
      <div v-if="linkAddressPreview" id="link-editor-preview" class="link-editor-preview">{{ linkAddressPreview }}</div>
      <div class="link-editor-footer">
        <div v-if="linkEditor.mode === 'edit'" class="link-editor-danger">
          <button v-if="linkEditor.canRemove" type="button" class="btn small danger"
                  :disabled="linkEditor.submitting" @click="removeLinkFromEditor">移除链接</button>
          <button v-if="linkEditor.canDelete" type="button" class="btn small danger"
                  :disabled="linkEditor.submitting" @click="deleteTextFromEditor">删除文字</button>
        </div>
        <div class="link-editor-actions">
          <button type="button" class="btn small" @click="cancelLinkEditor">取消</button>
          <button type="button" class="btn primary small"
                  :disabled="linkConfirmDisabled" @click="submitLinkEditor">确定</button>
        </div>
      </div>
    </div>

    <EditorContent :editor="editor" />
    <div v-show="tableDragLiftStyle" class="table-drag-lift" inert aria-hidden="true"
         :style="tableDragLiftStyle ? { top: `${tableDragLiftStyle.top}px`, left: `${tableDragLiftStyle.left}px`, width: `${tableDragLiftStyle.width}px`, height: `${tableDragLiftStyle.height}px` } : undefined">
      <div ref="tableDragLiftGhost" class="doc-body table-drag-ghost-body" />
    </div>
    <ImageViewer v-if="imagePreview" :src="imagePreview.src" :alt="imagePreview.alt"
                 @close="imagePreview = null" />
  </div>
</template>
