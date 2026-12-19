/**
 * The channel between the document and the full screen board editor.
 *
 * The board block lives inside the ProseMirror document, the editor overlay lives in the
 * page. A node view cannot emit events to the page, so the two talk through this module:
 * the document asks for a board to be opened, the page asks the document to close it again.
 *
 * The channel deliberately holds only plain state. The editor must not re-render while a
 * board is opened: the Tiptap bubble menus detach their DOM element while they are hidden,
 * and a re-render of the editor would then patch into a container that is not in the
 * document any more (Vue throws "Cannot read properties of null"). The page therefore owns
 * the overlay and the editor only reacts to the state.
 */

import { ref } from 'vue'
import { createBoardViewportMemory, type BoardViewport } from './boardPreview'

/**
 * Whether the document may be edited at the moment. The board block reads it to decide if a
 * double click opens the board editor: a reader only sees the board (PRD AC-4).
 */
export const documentEditable = ref(true)

/**
 * The board that is open in the full screen editor, `null` when none is open. The page
 * renders the overlay for it (PRD F-2).
 */
export const openBoardId = ref<number | null>(null)

/**
 * The full screen editor's scale/pan per board for this page session (PRD F-20). It lives
 * in memory only: a full page refresh starts a new module instance and clears it.
 */
const boardViewports = createBoardViewportMemory()

/** Remembers the viewport the full screen editor left for a board. */
export function rememberBoardViewport(boardId: number, view: BoardViewport): void {
  boardViewports.remember(boardId, view)
}

/** The viewport to restore when the board is opened again, `null` on a first open. */
export function recallBoardViewport(boardId: number): BoardViewport | null {
  return boardViewports.recall(boardId)
}

/** Drops the remembered viewport of one board. */
export function forgetBoardViewport(boardId: number): void {
  boardViewports.forget(boardId)
}

/** Clears every remembered viewport (tests, or a full session reset). */
export function clearBoardViewportMemory(): void {
  boardViewports.clear()
}

type EnterHandler = (boardId: number) => void
type ExitHandler = () => void

let enterHandler: EnterHandler | null = null
let exitHandler: ExitHandler | null = null

/** Registers the listener and returns a function that removes it again. */
export function onBoardEnter(fn: EnterHandler): () => void {
  enterHandler = fn
  return () => {
    if (enterHandler === fn) enterHandler = null
  }
}

/** Asks the document to open a board in the full screen editor. */
export function emitBoardEnter(boardId: number): void {
  enterHandler?.(boardId)
}

/** Registers the listener that closes the board again and returns its remover. */
export function onBoardExit(fn: ExitHandler): () => void {
  exitHandler = fn
  return () => {
    if (exitHandler === fn) exitHandler = null
  }
}

/** Asks the document to close the board and to bring the caret back (PRD AC-3). */
export function emitBoardExit(): void {
  exitHandler?.()
}

/**
 * Whether focus moved to the ProseMirror editing root itself, which announces the body caret
 * through BlockEditor's focus/selection handlers.
 *
 * Atomic node views inside the document (the embedded board preview canvas, embeds, media
 * controls) also live under `.doc-body`, but taking focus there does not move the ProseMirror
 * selection or fire an editor focus event, so they never report a body cursor. A title blur
 * that lands on one of them must clear the title cursor instead of waiting for the editor.
 */
export function isBodyEditorFocusTarget(active: Element | null): boolean {
  return active != null &&
    active.classList.contains('doc-body') &&
    active.getAttribute('contenteditable') === 'true'
}

/** Whether a title blur should explicitly clear the title cursor for the newly focused element. */
export function titleBlurClearsCursor(active: Element | null): boolean {
  return !isBodyEditorFocusTarget(active)
}

/**
 * Whether the body editor should re-announce its current selection when the tab becomes
 * visible again (or comes back from the back-forward cache).
 *
 * The hidden tab clears its cursor, and browsers usually do not fire another focus or
 * selection event when a tab is restored, so the focused editor has to report its caret
 * again. It must only do so while the body is editable, really owns focus and the page is
 * visible; otherwise it would put a stale caret on other readers' screens.
 */
export function bodyCursorRefreshable(input: {
  editable: boolean
  hasFocus: boolean
  visibilityState: string
  suppressed?: boolean
}): boolean {
  return input.editable && input.hasFocus && input.visibilityState === 'visible' && !input.suppressed
}

export interface TextSelectionRange {
  from: number
  to: number
}

/**
 * Whether a ProseMirror selection update should update the remembered body caret
 * (PRD AC-3 / F-21). A press on an embedded board block makes ProseMirror map the click to
 * a text position next to the block; while that press is in flight, and while the full
 * screen board is open, the real caret the user left in the body must stay remembered.
 */
export function shouldRememberBodySelection(input: { boardOpen: boolean; pressingBoard: boolean }): boolean {
  return !input.boardOpen && !input.pressingBoard
}

/**
 * The body caret to restore when a board is opened. `pending` is the selection frozen on
 * the pointerdown/mousedown of the board block before ProseMirror moved its selection; it
 * wins over `remembered` because the press may already have overwritten the remembered
 * position. Without body focus before the press (and without a frozen caret) no caret is
 * restored (PRD F-21).
 */
export function boardEntryCaret(input: {
  bodyFocused: boolean
  pending: TextSelectionRange | null
  remembered: TextSelectionRange | null
}): TextSelectionRange | null {
  if (!input.bodyFocused && !input.pending) return null
  return input.pending ?? input.remembered
}

/**
 * Whether a `focusout` means focus left the body (and its board previews) altogether.
 * Moving the focus from the body into a `.board-block` keeps the body-focused state so a
 * double click can still restore the caret on exit; moving it to a board's preview and
 * then to nothing clears it, as does blurring the body to a non-focusable area.
 */
export function focusoutClearsBodyFocus(input: { relatedInsideBody: boolean; relatedInsideBoard: boolean }): boolean {
  return !input.relatedInsideBody && !input.relatedInsideBoard
}
