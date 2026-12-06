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
