/**
 * Title blur cursor decision: when the title loses focus to the article's ProseMirror root,
 * the body editor announces its own caret; when it lands on any other element — notably a
 * node view inside `.doc-body` such as the embedded board preview canvas, which never emits a
 * body cursor — the title cursor must be cleared explicitly.
 */
import assert from 'node:assert/strict'
import { isBodyEditorFocusTarget, titleBlurClearsCursor } from './boardEvents'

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

console.log('board events: title blur cursor decision ok')
