/**
 * Shared state and pure helpers for the "someone is editing this board" presence
 * (PRD board-editing-presence F-1, F-2, F-4, F-5, F-6).
 *
 * The page owns the presence heartbeat and the `readers` list; the board block sits inside
 * the ProseMirror document and cannot read the page's refs, so the page mirrors the readers
 * and the current user into this module (like `boardEvents` does for opening a board). The
 * same colour palette is shared with the article's remote cursors and comment flags, so a
 * person has one colour everywhere.
 */
import { ref } from 'vue'
import type { PageReader } from '../types'
import { audienceAvatarIsGeneric, audienceAvatarText } from '../permissionRules'

/** Colours for a person's remote caret / comment flag / board highlight. */
export const CURSOR_COLORS = ['#3370ff', '#f54a45', '#2ea121', '#de7802', '#7f3bf5', '#0e9fa9']
/** Base theme colour, used when two or more people edit the same board. */
export const PRIMARY_COLOR = 'var(--primary, #3370ff)'
/** At most this many editor avatars are drawn; the rest collapse into `+N`. */
export const BOARD_EDITOR_AVATAR_LIMIT = 3

export function cursorColor(id: number): string {
  return CURSOR_COLORS[Math.abs(id) % CURSOR_COLORS.length]
}

/** Every online reader of the page, mirrored from PageView. */
export const presenceReaders = ref<PageReader[]>([])
/** The signed-in user, so their own editing state is never rendered back to them. */
export const selfUserId = ref<number | null>(null)

/** The people other than the current user who are editing `boardId`, sorted by user id. */
export function boardEditors(
  readers: readonly PageReader[],
  boardId: number | null | undefined,
  selfId: number | null | undefined,
): PageReader[] {
  if (boardId == null) return []
  return readers
    .filter((reader) => reader.editingBoardId === boardId && (selfId == null || reader.id !== selfId))
    .slice()
    .sort((a, b) => a.id - b.id || (a.name || '').localeCompare(b.name || ''))
}

/** Single editor: that person's colour; two or more: the theme primary colour. */
export function editorColor(editors: readonly PageReader[]): string {
  return editors.length === 1 ? cursorColor(editors[0].id) : PRIMARY_COLOR
}

/** Capsule text: "{name} 正在编辑" / "{first} 等 N 人正在编辑". */
export function editorLabel(editors: readonly PageReader[]): string {
  if (editors.length === 0) return ''
  if (editors.length === 1) return `${editors[0].name} 正在编辑`
  return `${editors[0].name} 等 ${editors.length} 人正在编辑`
}

/** Hover text listing every editor's full name. */
export function editorTitle(editors: readonly PageReader[]): string {
  if (editors.length === 0) return ''
  return `${editors.map((editor) => editor.name).join('、')} 正在编辑此画板`
}

export interface EditorAvatars {
  visible: { id: number; name: string; initial: string; generic: boolean }[]
  /** Number of editors not shown as an avatar (`+N`); 0 when all fit. */
  more: number
}

/** The first character avatars shown on the capsule, capped at three. */
export function editorAvatars(editors: readonly PageReader[]): EditorAvatars {
  const visible = editors.slice(0, BOARD_EDITOR_AVATAR_LIMIT).map((editor) => ({
    id: editor.id,
    name: editor.name,
    initial: audienceAvatarText(editor),
    generic: audienceAvatarIsGeneric(editor),
  }))
  return { visible, more: Math.max(0, editors.length - BOARD_EDITOR_AVATAR_LIMIT) }
}

/** State of the current tab's board editing presence (PRD F-1). */
export interface EditingState {
  /** The board open in the full screen editor, or null. */
  openBoardId: number | null
  /** BoardEditor reported "full screen + editable + edit mode" (its `canEditMode`). */
  boardEditing: boolean
  /** The tab is in the background (`document.visibilityState !== 'visible'`). */
  tabHidden: boolean
}

export type EditingEvent =
  | { type: 'open'; boardId: number }
  | { type: 'close' }
  | { type: 'editing-change'; editing: boolean }
  | { type: 'visibility'; hidden: boolean }
  /** Window blur while the tab stays visible: deliberately leaves editing state alone. */
  | { type: 'window-blur' }

export function initialEditingState(): EditingState {
  return { openBoardId: null, boardEditing: false, tabHidden: false }
}

export function reduceEditingState(state: EditingState, event: EditingEvent): EditingState {
  switch (event.type) {
    case 'open':
      return { ...state, openBoardId: event.boardId, boardEditing: false }
    case 'close':
      return { ...state, openBoardId: null, boardEditing: false }
    case 'editing-change':
      return { ...state, boardEditing: event.editing }
    case 'visibility':
      return { ...state, tabHidden: event.hidden }
    case 'window-blur':
      return state
    default:
      return state
  }
}

/** The board this tab should report as being edited, or null. */
export function effectiveEditingBoardId(state: EditingState): number | null {
  return state.boardEditing && !state.tabHidden && state.openBoardId != null ? state.openBoardId : null
}

/** The identity of everything the presence heartbeat broadcasts (F-2). */
export function presenceStateKey(cursorKey: string, commentKey: string, editingBoardId: number | null): string {
  return `${cursorKey}|${commentKey}|edit:${editingBoardId == null ? 'none' : editingBoardId}`
}

/** Request body of `POST /api/pages/{key}/presence`. */
export interface PresencePayload<C> {
  cursor: C | null
  comment: C | null
  editingBoardId: number | null
}

export function presencePayload<C>(
  cursor: C | null,
  comment: C | null,
  editingBoardId: number | null,
): PresencePayload<C> {
  return { cursor, comment, editingBoardId }
}

/**
 * Inline preview editing presence (PRD board-editing-presence F-9 / AC-11).
 *
 * A modification inside an article's editable board preview reports its board while the
 * action is in progress and keeps it for 3 seconds after the action ends; a plain hover,
 * scroll or click that changes nothing never enters this state. Clearing is immediate and
 * does not restore by itself (the next modification starts a new report).
 */
export const INLINE_EDIT_HOLD_MS = 3000

export interface InlineEditState {
  boardId: number | null
  /** A modification action (drag/resize/rotate/text editing) is in progress. */
  active: boolean
  /** While inactive, the report survives until this timestamp; null when inactive without a hold. */
  holdUntil: number | null
}

export type InlineEditEvent =
  /** An actual modification happened (drag frame, resize, text change); keeps the report alive. */
  | { type: 'activity'; boardId: number; now: number }
  /** One-off modification (delete/paste/undo/redo): report now and hold for 3s. */
  | { type: 'flash'; boardId: number; now: number }
  /** The action ended (pointer released or text editor closed): keep the report for 3s. */
  | { type: 'end'; now: number; boardId?: number }
  /** Immediate clear: tab hidden, preview blurred/interrupted, read-only, fullscreen, unmount. */
  | { type: 'clear' }
  /** The hold timer fired; clears only when the hold has really elapsed. */
  | { type: 'expire'; now: number }

export function initialInlineEditState(): InlineEditState {
  return { boardId: null, active: false, holdUntil: null }
}

export function reduceInlineEditState(state: InlineEditState, event: InlineEditEvent): InlineEditState {
  switch (event.type) {
    case 'activity':
      return { boardId: event.boardId, active: true, holdUntil: null }
    case 'flash':
      return { boardId: event.boardId, active: false, holdUntil: event.now + INLINE_EDIT_HOLD_MS }
    case 'end': {
      if (state.boardId == null) return state
      if (event.boardId != null && event.boardId !== state.boardId) return state
      if (!state.active) return state
      return { boardId: state.boardId, active: false, holdUntil: event.now + INLINE_EDIT_HOLD_MS }
    }
    case 'clear':
      return initialInlineEditState()
    case 'expire':
      if (!state.active && state.boardId != null && state.holdUntil != null && event.now >= state.holdUntil) {
        return initialInlineEditState()
      }
      return state
    default:
      return state
  }
}

export function inlineEditingBoardId(state: InlineEditState, now: number): number | null {
  if (state.boardId == null) return null
  if (state.active) return state.boardId
  if (state.holdUntil != null && now < state.holdUntil) return state.boardId
  return null
}

/** Shared inline editing state of the page (at most one preview is being modified at a time). */
export const inlineEditState = ref<InlineEditState>(initialInlineEditState())

/**
 * Whether an inline modification event may start/refresh a report now (PRD F-9): the preview
 * must be editable and the gesture not interrupted by a hidden tab / window blur. A release
 * that arrives after the tab is visible again is part of the interrupted gesture, not a new
 * modification, and must not bring the report back.
 */
export function inlineActivityReportable(
  boardId: number | null | undefined,
  editable: boolean,
  gestureInterrupted: boolean,
): boolean {
  return boardId != null && editable && !gestureInterrupted
}

export function beginInlineEdit(boardId: number, now = Date.now()): void {
  inlineEditState.value = reduceInlineEditState(inlineEditState.value, { type: 'activity', boardId, now })
}

export function flashInlineEdit(boardId: number, now = Date.now()): void {
  inlineEditState.value = reduceInlineEditState(inlineEditState.value, { type: 'flash', boardId, now })
}

export function endInlineEdit(boardId?: number, now = Date.now()): void {
  inlineEditState.value = reduceInlineEditState(inlineEditState.value, { type: 'end', now, boardId })
}

export function clearInlineEdit(): void {
  inlineEditState.value = reduceInlineEditState(inlineEditState.value, { type: 'clear' })
}

export function expireInlineEdit(now = Date.now()): void {
  inlineEditState.value = reduceInlineEditState(inlineEditState.value, { type: 'expire', now })
}

export interface EditingBoardSources {
  /** Full screen editor's board while it is open + editable + edit mode; null otherwise. */
  fullscreenBoardId: number | null
  inline: InlineEditState
  /** Whether the article may be edited (not read mode, write permission). */
  canEdit: boolean
  tabHidden: boolean
  now: number
}

/**
 * The single editingBoardId a tab reports (F-2/F-9): full screen editing wins, otherwise an
 * active or recently finished inline preview edit; never more than one board at a time.
 */
export function mergedEditingBoardId(sources: EditingBoardSources): number | null {
  if (sources.tabHidden || !sources.canEdit) return null
  if (sources.fullscreenBoardId != null) return sources.fullscreenBoardId
  return inlineEditingBoardId(sources.inline, sources.now)
}
