/**
 * Board editing presence helpers (PRD board-editing-presence F-1, F-2, F-4, F-5, F-6):
 * readers -> editors aggregation, label/title/avatars, colour choice, presence payload and
 * key, and the visibility state machine.
 */
import assert from 'node:assert/strict'
import {
  BOARD_EDITOR_AVATAR_LIMIT,
  CURSOR_COLORS,
  PRIMARY_COLOR,
  boardEditors,
  cursorColor,
  editorAvatars,
  editorColor,
  editorLabel,
  editorTitle,
  effectiveEditingBoardId,
  initialEditingState,
  presencePayload,
  presenceStateKey,
  reduceEditingState,
  type EditingEvent,
} from './boardPresence'
import type { PageReader } from '../types'

const reader = (id: number, name: string, editingBoardId: number | null = null): PageReader => ({
  id,
  name,
  department: '',
  editingBoardId,
})

const readers: PageReader[] = [
  reader(5, 'Eve', 12),
  reader(3, 'Carol', 12),
  reader(1, 'Alice', 12),
  reader(4, 'Dave', 13),
  reader(2, 'Bob', null),
]

// F-6: only this board's editors, never the current user, sorted by user id for stability.
assert.deepEqual(
  boardEditors(readers, 12, 3).map((r) => r.id),
  [1, 5],
  'board 12 editors exclude self and sort by id',
)
assert.deepEqual(
  boardEditors(readers, 12, null).map((r) => r.id),
  [1, 3, 5],
  'without a self id every editor of the board is included',
)
assert.deepEqual(
  boardEditors(readers, 13, 1).map((r) => r.id),
  [4],
  'a different board gets only its own editors',
)
assert.deepEqual(boardEditors(readers, 99, 1), [], 'a board without editors has none')
assert.deepEqual(boardEditors(readers, null, 1), [], 'no board id yields no editors')
// The input order must not leak into the result (stable across heartbeats).
assert.deepEqual(
  boardEditors([...readers].reverse(), 12, 9).map((r) => r.id),
  [1, 3, 5],
  'sorting is independent of the order the server sent',
)

// F-4: one editor uses that person's cursor colour; two or more use the primary colour.
assert.equal(editorColor(boardEditors(readers, 13, 1)), cursorColor(4), 'single editor colour matches cursor colour')
assert.equal(cursorColor(1), CURSOR_COLORS[1 % CURSOR_COLORS.length], 'colour palette is shared with the article')
assert.equal(cursorColor(4), CURSOR_COLORS[4 % CURSOR_COLORS.length])
assert.equal(editorColor(boardEditors(readers, 12, 2)), PRIMARY_COLOR, 'multiple editors use --primary')
assert.equal(editorColor([]), PRIMARY_COLOR)

// F-5: label wording, full-name title and at most three avatars with a +N bubble.
const one = boardEditors([reader(4, 'Dave', 13)], 13, 1)
assert.equal(editorLabel(one), 'Dave 正在编辑', 'one editor label')
assert.equal(editorTitle(one), 'Dave 正在编辑此画板', 'one editor title')
assert.deepEqual(editorAvatars(one), { visible: [{ id: 4, name: 'Dave', initial: 'D' }], more: 0 })

const two = boardEditors(readers, 12, 3)
assert.equal(editorLabel(two), 'Alice 等 2 人正在编辑', 'two editors aggregate with the smallest id first')
assert.equal(editorTitle(two), 'Alice、Eve 正在编辑此画板', 'title lists every editor name')
assert.equal(editorAvatars(two).visible.length, 2)
assert.equal(editorAvatars(two).more, 0)

const four = [reader(8, 'Hank', 20), reader(6, 'Frank', 20), reader(7, 'Grace', 20), reader(5, 'Eve', 20)]
const fourEditors = boardEditors(four, 20, null)
assert.equal(editorLabel(fourEditors), 'Eve 等 4 人正在编辑', 'four editors use the first sorted name')
assert.equal(editorTitle(fourEditors), 'Eve、Frank、Grace、Hank 正在编辑此画板')
const avatars = editorAvatars(fourEditors)
assert.equal(BOARD_EDITOR_AVATAR_LIMIT, 3)
assert.deepEqual(avatars.visible.map((a) => a.initial), ['E', 'F', 'G'], 'first three initials are drawn')
assert.equal(avatars.more, 1, 'the fourth editor collapses into +1')
assert.equal(editorAvatars([...fourEditors, reader(9, 'Ivy', 20)]).more, 2, '+2 for five editors')

assert.equal(editorLabel([]), '')
assert.equal(editorTitle([]), '')

// F-2: the presence body always carries the editing board (explicit null clears it).
const cursor = { blockIndex: 0, offset: 2 }
assert.deepEqual(presencePayload(cursor, null, 12), { cursor, comment: null, editingBoardId: 12 })
assert.deepEqual(presencePayload(null, null, null), { cursor: null, comment: null, editingBoardId: null })

// F-2: changing the board editing id changes the key even when caret/comment stay the same.
const idle = presenceStateKey('none', 'none', null)
const editing = presenceStateKey('none', 'none', 12)
assert.notEqual(idle, editing, 'entering edit mode changes the presence key')
assert.notEqual(editing, presenceStateKey('none', 'none', 13), 'switching boards changes the key')
assert.equal(editing, presenceStateKey('none', 'none', 12), 'the same state keeps the key')
assert.notEqual(presenceStateKey('0:2:', 'none', 12), presenceStateKey('0:3:', 'none', 12), 'cursor changes still count')

// F-1 / F-7 visibility state machine: enter, switch mode, hide, restore, blur, close.
let state = initialEditingState()
assert.equal(effectiveEditingBoardId(state), null, 'nothing reported before a board opens')

const step = (event: EditingEvent) => { state = reduceEditingState(state, event) }

step({ type: 'open', boardId: 12 })
assert.equal(effectiveEditingBoardId(state), null, 'opening alone is not editing until the editor reports edit mode')
step({ type: 'editing-change', editing: true })
assert.equal(effectiveEditingBoardId(state), 12, 'full screen + edit mode reports the open board')
assert.deepEqual(boardEditors(readers, effectiveEditingBoardId(state), null).map((r) => r.id), [1, 3, 5])

step({ type: 'window-blur' })
assert.equal(effectiveEditingBoardId(state), 12, 'window blur with a visible tab keeps the highlight')
assert.equal(state.tabHidden, false)

step({ type: 'visibility', hidden: true })
assert.equal(effectiveEditingBoardId(state), null, 'a hidden tab immediately clears the editing report')
assert.equal(state.boardEditing, true, 'the editor still remembers it is in edit mode')

step({ type: 'visibility', hidden: false })
assert.equal(effectiveEditingBoardId(state), 12, 'returning to a visible tab restores editing')

step({ type: 'editing-change', editing: false })
assert.equal(effectiveEditingBoardId(state), null, 'switching the board to reading mode clears it')
step({ type: 'editing-change', editing: true })
assert.equal(effectiveEditingBoardId(state), 12, 'switching back to editing restores it')

step({ type: 'editing-change', editing: false }) // permission lost / editor switches to read
step({ type: 'close' })
assert.equal(state.openBoardId, null)
assert.equal(state.boardEditing, false)
step({ type: 'editing-change', editing: true })
assert.equal(effectiveEditingBoardId(state), null, 'a stale edit report without an open board stays null')

// At most one board is reported at a time; opening another replaces it.
let switched = reduceEditingState(initialEditingState(), { type: 'open', boardId: 12 })
switched = reduceEditingState(switched, { type: 'editing-change', editing: true })
switched = reduceEditingState(switched, { type: 'open', boardId: 13 })
switched = reduceEditingState(switched, { type: 'editing-change', editing: true })
assert.equal(effectiveEditingBoardId(switched), 13, 'only the currently open board is reported')

console.log('board presence: editors, labels, payload/key, visibility state ok')
