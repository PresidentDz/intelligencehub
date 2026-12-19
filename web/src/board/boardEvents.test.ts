/**
 * Title blur cursor decision: when the title loses focus to the article's ProseMirror root,
 * the body editor announces its own caret; when it lands on any other element — notably a
 * node view inside `.doc-body` such as the embedded board preview canvas, which never emits a
 * body cursor — the title cursor must be cleared explicitly.
 */
import assert from 'node:assert/strict'
import {
  boardEntryCaret, focusoutClearsBodyFocus, isBodyEditorFocusTarget, shouldRememberBodySelection,
  titleBlurClearsCursor,
} from './boardEvents'

function element(classes: string[], contentEditable: string | null): Element {
  const classList = classes
  return {
    classList: { contains: (name: string) => classList.includes(name) },
    getAttribute: (name: string) => (name === 'contenteditable' ? contentEditable : null),
  } as unknown as Element
}

const editorRoot = element(['doc-body', 'ProseMirror'], 'true')
const boardPreviewCanvas = element(['board-block-canvas'], null)
const readOnlyEditorRoot = element(['doc-body', 'ProseMirror'], 'false')
const body = element([], null)

assert.equal(isBodyEditorFocusTarget(editorRoot), true, 'the editable ProseMirror root owns the body caret')
assert.equal(titleBlurClearsCursor(editorRoot), false, 'moving the title into the text editor must not clear its caret')
assert.equal(
  titleBlurClearsCursor(boardPreviewCanvas),
  true,
  'focusing the embedded board preview canvas must clear the stale title cursor',
)
assert.equal(
  titleBlurClearsCursor(readOnlyEditorRoot),
  true,
  'a non-editable document root does not report a body cursor',
)
assert.equal(titleBlurClearsCursor(body), true, 'focus falling to the document body clears the title cursor')
assert.equal(titleBlurClearsCursor(null), true, 'no focused element clears the title cursor')

// Body caret memory around a board press / open (PRD AC-3, F-21 / AC-20).
assert.equal(shouldRememberBodySelection({ boardOpen: false, pressingBoard: false }), true,
  'a normal body selection update updates the remembered caret')
assert.equal(shouldRememberBodySelection({ boardOpen: false, pressingBoard: true }), false,
  'a press on a board block must not replace the remembered body caret with its mapped position')
assert.equal(shouldRememberBodySelection({ boardOpen: true, pressingBoard: false }), false,
  'while the full screen board is open its selection side effects do not overwrite the caret')
assert.equal(shouldRememberBodySelection({ boardOpen: true, pressingBoard: true }), false)

const caretInP = { from: 42, to: 42 }
const mappedAfterBlock = { from: 100, to: 100 }
assert.deepEqual(
  boardEntryCaret({ bodyFocused: true, pending: caretInP, remembered: mappedAfterBlock }),
  caretInP,
  'the caret frozen before the press wins over a position already mapped next to the block',
  )
assert.deepEqual(
  boardEntryCaret({ bodyFocused: true, pending: null, remembered: caretInP }),
  caretInP,
  'without a frozen caret the remembered body caret is restored',
)
assert.deepEqual(
  boardEntryCaret({ bodyFocused: false, pending: caretInP, remembered: mappedAfterBlock }),
  caretInP,
  'a frozen caret is restored even if focus moved into the preview afterwards',
)
assert.equal(
  boardEntryCaret({ bodyFocused: false, pending: null, remembered: caretInP }),
  null,
  'opening from the preview without a body caret restores nothing (no forced caret)',
)
assert.equal(boardEntryCaret({ bodyFocused: true, pending: null, remembered: null }), null)

assert.equal(focusoutClearsBodyFocus({ relatedInsideBody: true, relatedInsideBoard: false }), false,
  'focus moving inside the body keeps the body-focused state')
assert.equal(focusoutClearsBodyFocus({ relatedInsideBody: false, relatedInsideBoard: true }), false,
  'handing focus from the body to a board preview keeps the body-focused state for the double click')
assert.equal(focusoutClearsBodyFocus({ relatedInsideBody: false, relatedInsideBoard: false }), true,
  'focus leaving the body and its board previews (or blurring to nothing) clears the state')

console.log('board events: title blur cursor decision ok')
