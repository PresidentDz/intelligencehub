/**
 * Board editing presence helpers (PRD board-editing-presence F-1, F-2, F-4, F-5, F-6):
 * readers -> editors aggregation, label/title/avatars, colour choice, presence payload and
 * key, and the visibility state machine.
 */
import assert from 'node:assert/strict'
import {
  BOARD_EDITOR_AVATAR_LIMIT,
  CURSOR_COLORS,
  INLINE_EDIT_HOLD_MS,
  PRIMARY_COLOR,
  boardEditors,
  cursorColor,
  editorAvatars,
  editorColor,
  editorLabel,
  editorTitle,
  effectiveEditingBoardId,
  initialEditingState,
  initialInlineEditState,
  inlineActivityReportable,
  inlineEditingBoardId,
  mergedEditingBoardId,
  presencePayload,
  presenceStateKey,
  reduceEditingState,
  reduceInlineEditState,
  type EditingEvent,
  type InlineEditEvent,
  type InlineEditState,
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
assert.deepEqual(editorAvatars(one), {
  visible: [{ id: 4, name: 'Dave', initial: 'D', generic: false }],
  more: 0,
})
const hiddenEditor: PageReader = {
  ...reader(10, 'Ivy', 13),
  showAvatar: false,
  avatarMode: 'generic',
  avatarText: '👤',
}
assert.deepEqual(editorAvatars([hiddenEditor]), {
  visible: [{ id: 10, name: 'Ivy', initial: '👤', generic: true }],
  more: 0,
}, 'a hidden board editor avatar uses the generic marker')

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


// F-9 / AC-11: inline preview editing report. A modification keeps the board reported while
// active, holds ~3s after it ends and clears by <=6s; plain selection/hover never enters it.
assert.equal(INLINE_EDIT_HOLD_MS, 3000, 'the hold after an inline action is about 3 seconds')
const runInline = (state: InlineEditState, events: InlineEditEvent[]) =>
  events.reduce((current, event) => reduceInlineEditState(current, event), state)

let inline = initialInlineEditState()
assert.equal(inlineEditingBoardId(inline, 1000), null, 'nothing reported before a modification')

// Drag starts on the first actual modification (not on the press/selection) and stays while held.
inline = runInline(inline, [{ type: 'activity', boardId: 12, now: 1000 }])
assert.equal(inlineEditingBoardId(inline, 1000), 12, 'a modification reports its board at once')
assert.equal(inlineEditingBoardId(inline, 1000 + 60_000), 12, 'a long drag stays reported while active')
assert.deepEqual(inline, { boardId: 12, active: true, holdUntil: null })

// Release: hold 3s, still visible at 2s, cleared after the hold.
inline = runInline(inline, [{ type: 'end', boardId: 12, now: 2000 }])
assert.equal(inlineEditingBoardId(inline, 2000), 12, 'reported immediately after release')
assert.equal(inlineEditingBoardId(inline, 3999), 12, 'still reported at ~2s after release')
assert.equal(inlineEditingBoardId(inline, 2000 + INLINE_EDIT_HOLD_MS - 1), 12, 'still reported just before 3s')
assert.equal(inlineEditingBoardId(inline, 2000 + INLINE_EDIT_HOLD_MS), null, 'expired at the 3s hold boundary')
inline = reduceInlineEditState(inline, { type: 'expire', now: 2000 + INLINE_EDIT_HOLD_MS })
assert.deepEqual(inline, initialInlineEditState(), 'the expiry clears the state')
assert.equal(inlineEditingBoardId(inline, 2000 + INLINE_EDIT_HOLD_MS + 1), null, 'cleared well within 6s')

// End of a gesture that never modified anything (plain click) does nothing.
inline = runInline(initialInlineEditState(), [{ type: 'end', boardId: 12, now: 1000 }])
assert.deepEqual(inline, initialInlineEditState(), 'a click that changed nothing never reports')

// A stale timer of an old action must not clear a newer hold.
let fresh = runInline(initialInlineEditState(), [
  { type: 'flash', boardId: 13, now: 1000 },
  { type: 'flash', boardId: 13, now: 2000 },
  { type: 'expire', now: 1000 + INLINE_EDIT_HOLD_MS },
])
assert.equal(inlineEditingBoardId(fresh, 1000 + INLINE_EDIT_HOLD_MS), 13, 'stale expiry keeps the newer hold')
fresh = reduceInlineEditState(fresh, { type: 'expire', now: 2000 + INLINE_EDIT_HOLD_MS })
assert.equal(inlineEditingBoardId(fresh, 2000 + INLINE_EDIT_HOLD_MS), null, 'the newer hold expires on its own time')

// Discrete modifications (delete / paste / undo / redo) report immediately and hold 3s.
const flashed = runInline(initialInlineEditState(), [{ type: 'flash', boardId: 12, now: 5000 }])
assert.equal(inlineEditingBoardId(flashed, 5000), 12, 'a one-off modification reports at once')
assert.equal(inlineEditingBoardId(flashed, 5000 + 2000), 12, 'a one-off modification holds ~3s')
assert.equal(inlineEditingBoardId(flashed, 5000 + INLINE_EDIT_HOLD_MS), null, 'a one-off modification clears by 3s')

// Text editing: typing keeps it active; closing the text editor starts the 3s hold.
let text = runInline(initialInlineEditState(), [
  { type: 'activity', boardId: 14, now: 1000 },
  { type: 'activity', boardId: 14, now: 2500 },
])
assert.equal(text.active, true, 'typing keeps the report active without a hold timer')
text = reduceInlineEditState(text, { type: 'end', boardId: 14, now: 3000 })
assert.equal(text.active, false)
assert.equal(text.holdUntil, 3000 + INLINE_EDIT_HOLD_MS, 'exiting text edit starts the hold')
assert.equal(inlineEditingBoardId(text, 3000 + INLINE_EDIT_HOLD_MS - 1), 14)

// Immediate clears (hidden / blur / read-only / fullscreen / leave) remove everything and do
// not restore by themselves; only a new modification reports again.
for (const event of [
  { type: 'visibility', hidden: true },
  { type: 'editing-change', editing: false },
] as EditingEvent[]) {
  assert.equal(effectiveEditingBoardId(reduceEditingState({
    openBoardId: 12, boardEditing: true, tabHidden: false,
  }, event)), null, `fullscreen editor cleared by ${event.type}`)
}
// Inline editing is stricter than full screen while a modification is in flight: window blur
// interrupts the pointer action and clears immediately (PRD F-9 / AC-11 step 5); a hold that
// only remains after the action ended is cleared by the page's window-blur handler as well.
const activeInline = runInline(initialInlineEditState(), [{ type: 'activity', boardId: 12, now: 1000 }])
assert.equal(inlineEditingBoardId(activeInline, 1000), 12, 'inline action active before blur')
assert.equal(inlineEditingBoardId(reduceInlineEditState(activeInline, { type: 'clear' }), 1000), null,
  'window blur / preview interruption clears an active inline report immediately')
const heldInline = reduceInlineEditState(activeInline, { type: 'end', boardId: 12, now: 1200 })
assert.equal(inlineEditingBoardId(reduceInlineEditState(heldInline, { type: 'clear' }), 1300), null,
  'an immediate clear also drops the post-action hold')
for (const state of [
  runInline(initialInlineEditState(), [{ type: 'activity', boardId: 12, now: 1000 }]),
  runInline(initialInlineEditState(), [{ type: 'flash', boardId: 12, now: 1000 }]),
]) {
  const cleared = reduceInlineEditState(state, { type: 'clear' })
  assert.deepEqual(cleared, initialInlineEditState(), 'an immediate clear drops active and held reports')
  assert.equal(inlineEditingBoardId(cleared, 1000), null, 'cleared state reports nothing')
  assert.equal(inlineEditingBoardId(cleared, 1000 + 5000), null, 'cleared state never comes back by itself')
  // A release/end arriving after the interrupt must not restore the cleared report.
  const afterEnd = reduceInlineEditState(cleared, { type: 'end', boardId: 12, now: 1050 })
  assert.deepEqual(afterEnd, initialInlineEditState(), 'an interrupted release cannot hold or restore')
  assert.equal(inlineEditingBoardId(afterEnd, 1050), null, 'still clear after the interrupted release')
}
// Activity gating: only an editable preview with no interrupted gesture may report.
assert.equal(inlineActivityReportable(12, true, false), true, 'editable, uninterrupted preview reports')
assert.equal(inlineActivityReportable(12, true, true), false, 'interrupted gesture (hidden/blur) ignores late frames')
assert.equal(inlineActivityReportable(null, true, false), false, 'no board id reports nothing')
assert.equal(inlineActivityReportable(12, false, false), false, 'read-only preview never reports')
// A new modification after returning to the tab reports again.
const restarted = runInline(initialInlineEditState(), [{ type: 'activity', boardId: 12, now: 2000 }])
assert.equal(inlineEditingBoardId(restarted, 2000), 12, 'a new modification after returning reports again')

// End from another board does not end the reported board; activity on another board replaces it
// (one preview is modified at a time; never two boards at once).
let other = runInline(initialInlineEditState(), [{ type: 'activity', boardId: 12, now: 1000 }])
other = reduceInlineEditState(other, { type: 'end', boardId: 13, now: 1500 })
assert.deepEqual(other, { boardId: 12, active: true, holdUntil: null }, 'another board cannot end this report')
other = reduceInlineEditState(other, { type: 'activity', boardId: 13, now: 2000 })
assert.equal(inlineEditingBoardId(other, 2000), 13, 'a new modification switches to its own board')

// F-1/F-9 merged editingBoardId: full screen wins; inline only while it counts; never more
// than one board; read-only article or hidden tab reports nothing; fullscreen exit does not
// restore an inline report that was cleared on entering fullscreen.
const base = { fullscreenBoardId: null as number | null, inline: initialInlineEditState(), canEdit: true, tabHidden: false, now: 1000 }
assert.equal(mergedEditingBoardId(base), null, 'nothing editing')
assert.equal(mergedEditingBoardId({
  ...base, inline: runInline(base.inline, [{ type: 'activity', boardId: 12, now: 1000 }]),
}), 12, 'inline preview edit reports its board')
assert.equal(mergedEditingBoardId({
  ...base,
  fullscreenBoardId: 13,
  inline: runInline(base.inline, [{ type: 'activity', boardId: 12, now: 1000 }]),
}), 13, 'full screen editing wins over an inline report (single editingBoardId)')
assert.equal(mergedEditingBoardId({
  ...base, fullscreenBoardId: 13, canEdit: false,
}), null, 'read-only article reports no editing board, full screen or inline')
assert.equal(mergedEditingBoardId({
  ...base, inline: runInline(base.inline, [{ type: 'activity', boardId: 12, now: 1000 }]), tabHidden: true,
}), null, 'hidden tab reports no editing board')
const held = runInline(base.inline, [
  { type: 'activity', boardId: 12, now: 1000 },
  { type: 'end', boardId: 12, now: 1000 },
])
assert.equal(mergedEditingBoardId({ ...base, inline: held, now: 2500 }), 12, 'inline hold is visible within 3s')
assert.equal(mergedEditingBoardId({ ...base, inline: held, now: 4000 }), null, 'inline hold expires after 3s')
assert.equal(mergedEditingBoardId({ ...base, fullscreenBoardId: 12, inline: initialInlineEditState() }), 12, 'full screen reports')
assert.equal(mergedEditingBoardId({ ...base, fullscreenBoardId: null, inline: initialInlineEditState() }), null, 'only the full screen report is left after exiting')

console.log('board presence: editors, labels, payload/key, visibility state ok')
