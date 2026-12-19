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
  visible: { id: number; name: string; initial: string }[]
  /** Number of editors not shown as an avatar (`+N`); 0 when all fit. */
  more: number
}

/** The first character avatars shown on the capsule, capped at three. */
export function editorAvatars(editors: readonly PageReader[]): EditorAvatars {
  const visible = editors.slice(0, BOARD_EDITOR_AVATAR_LIMIT).map((editor) => ({
    id: editor.id,
    name: editor.name,
    initial: (editor.name || '?').trim().slice(0, 1) || '?',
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
