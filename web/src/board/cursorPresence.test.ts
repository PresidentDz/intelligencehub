import assert from 'node:assert/strict'
import { Schema } from '@tiptap/pm/model'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import { cursorSelectionPoints } from '../editor/cursorPosition'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    board: { group: 'block', atom: true, selectable: true, toDOM: () => ['div', { 'data-type': 'board' }] },
    embed: { group: 'block', atom: true, selectable: true, toDOM: () => ['div', { 'data-type': 'embed' }] },
    text: { group: 'inline' },
  },
})

const before = schema.node('paragraph', null, [schema.text('before')])
const board = schema.node('board')
const embed = schema.node('embed')
const after = schema.node('paragraph', null, [schema.text('after')])
const doc = schema.node('doc', null, [before, board, embed, after])
const boardPos = before.nodeSize
const embedPos = boardPos + board.nodeSize
const afterPos = embedPos + embed.nodeSize

const nodeSelection = NodeSelection.create(doc, boardPos)
assert.equal(nodeSelection.from, boardPos)
assert.equal(nodeSelection.to, embedPos)
assert.equal(nodeSelection.head, embedPos)
assert.deepEqual(
  cursorSelectionPoints(nodeSelection),
  { head: boardPos, anchor: null },
  'an atom selection collapses to the selected block, not the following paragraph',
)

const embedSelection = NodeSelection.create(doc, embedPos)
assert.equal(embedSelection.head, afterPos)
assert.deepEqual(
  cursorSelectionPoints(embedSelection),
  { head: embedPos, anchor: null },
  'the same atom rule covers non-board blocks such as embeds',
)

const crossBlock = TextSelection.create(doc, 2, afterPos + 3)
assert.deepEqual(
  cursorSelectionPoints(crossBlock),
  { head: afterPos + 3, anchor: 2 },
  'ordinary cross-block text selections keep the moving head and fixed anchor',
)

const collapsed = TextSelection.create(doc, 3)
assert.deepEqual(cursorSelectionPoints(collapsed), { head: 3, anchor: null })

console.log('cursor presence: atom selection and text range points ok')
