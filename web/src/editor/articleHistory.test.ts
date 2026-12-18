/**
 * Unit tests of the article editor's undo / redo rules (PRD article-undo §4, AC-2/3/5/6/10).
 *
 * The editor's history is ProseMirror's `history` plugin (Tiptap StarterKit UndoRedo default
 * options), and collaboration delivers peer steps through `prosemirror-collab`'s
 * `receiveTransaction`. This file drives those two plugins directly with a minimal schema,
 * without a DOM, to pin the behaviour the article relies on:
 *  - remote steps never enter this editor's undo stack;
 *  - undo/redo only touch this editor's own edits, even after remote steps arrive;
 *  - a new local edit after undo discards the redo stack;
 *  - the header availability mirrors the two ProseMirror depths.
 *
 * Run with `node scripts/run-tests.mjs src/editor/articleHistory.test.ts` (or
 * `npm run test:board` once it is in the default list).
 */
import assert from 'node:assert/strict'
import { Schema } from '@tiptap/pm/model'
import { EditorState, type Transaction } from '@tiptap/pm/state'
import { closeHistory, history, redo, undo } from '@tiptap/pm/history'
import { collab, getVersion, receiveTransaction, sendableSteps } from 'prosemirror-collab'
import { historyAvailability } from './articleHistory'

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { group: 'block', content: 'text*', toDOM: () => ['p', 0] },
    text: { group: 'inline' },
  },
})

function baseDoc() {
  return schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('one')]),
    schema.node('paragraph', null, [schema.text('two')]),
  ])
}

// Tiptap UndoRedo defaults: depth 100, newGroupDelay 500.
const HISTORY_OPTIONS = { depth: 100, newGroupDelay: 500 }

function initialState(clientId: string): EditorState {
  return EditorState.create({
    doc: baseDoc(),
    plugins: [history(HISTORY_OPTIONS), collab({ version: 0, clientID: clientId })],
  })
}

function texts(state: EditorState): string[] {
  const result: string[] = []
  state.doc.forEach((node) => result.push(node.textContent))
  return result
}

let clock = 1_000_000
/** Applies a local edit as its own history event (far enough apart in time to not merge). */
function localEdit(state: EditorState, edit: (tr: Transaction) => Transaction): EditorState {
  clock += 10_000
  const tr = closeHistory(edit(state.tr)).setTime(clock)
  return state.apply(tr)
}

function applyRemote(
  receiver: EditorState,
  sender: EditorState,
  clientId: string,
): EditorState {
  const payload = sendableSteps(sender)
  assert.ok(payload, `expected unconfirmed steps from ${clientId}`)
  const clientIds = payload.steps.map(() => clientId)
  return receiver.apply(receiveTransaction(receiver, payload.steps, clientIds))
}

/** Simulates the server confirming every unconfirmed step of this client. */
function confirmOwn(state: EditorState, clientId: string): EditorState {
  const payload = sendableSteps(state)
  if (!payload) return state
  const clientIds = payload.steps.map(() => clientId)
  const next = state.apply(receiveTransaction(state, payload.steps, clientIds))
  assert.equal(sendableSteps(next), null)
  return next
}

function applyHistory(
  state: EditorState,
  command: typeof undo | typeof redo,
): { state: EditorState; transaction: Transaction | null } {
  let transaction: Transaction | null = null
  const changed = command(state, (tr) => {
    transaction = tr
  })
  if (!changed || !transaction) return { state, transaction: null }
  return { state: state.apply(transaction), transaction }
}

let a = initialState('A')
let b = initialState('B')

assert.deepEqual(historyAvailability(null), { canUndo: false, canRedo: false })
assert.deepEqual(historyAvailability(a), { canUndo: false, canRedo: false })

// A types AAA at the start of the first paragraph; B types BBB at the start of the second.
a = localEdit(a, (tr) => tr.insertText('AAA', 1))
b = localEdit(b, (tr) => tr.insertText('BBB', 6))
assert.deepEqual(texts(a), ['AAAone', 'two'])
assert.deepEqual(texts(b), ['one', 'BBBtwo'])
assert.deepEqual(historyAvailability(a), { canUndo: true, canRedo: false })

// B receives A's step while B's own step is still in flight (rebased).
const bVersionBefore = getVersion(b)
b = applyRemote(b, a, 'A')
assert.equal(getVersion(b), bVersionBefore + 1)
assert.deepEqual(texts(b), ['AAAone', 'BBBtwo'])
// The remote step is not an undo entry for B: B still has exactly its own edit.
assert.deepEqual(historyAvailability(b), { canUndo: true, canRedo: false })

// Confirm A's step and deliver B's (rebased) step to A.
a = confirmOwn(a, 'A')
a = applyRemote(a, b, 'B')
assert.deepEqual(texts(a), ['AAAone', 'BBBtwo'])
assert.equal(sendableSteps(a), null)
b = confirmOwn(b, 'B')
assert.equal(sendableSteps(b), null)

// A's undo stack still holds only A's own edit, despite the remote steps.
assert.deepEqual(historyAvailability(a), { canUndo: true, canRedo: false })
const undoA = applyHistory(a, undo)
assert.ok(undoA.transaction, 'A should have something to undo')
a = undoA.state
assert.deepEqual(texts(a), ['one', 'BBBtwo'], 'A undo must not remove B edit')
assert.deepEqual(historyAvailability(a), { canUndo: false, canRedo: true })

// A's undo travels to B as a normal step; B keeps its own text and its own undo stack.
b = applyRemote(b, a, 'A')
assert.deepEqual(texts(b), ['one', 'BBBtwo'])
assert.deepEqual(historyAvailability(b), { canUndo: true, canRedo: false })
a = confirmOwn(a, 'A')
assert.equal(sendableSteps(a), null)

// B's undo removes only B's edit; A's undone text does not come back.
const undoB = applyHistory(b, undo)
assert.ok(undoB.transaction, 'B should have something to undo')
b = undoB.state
assert.deepEqual(texts(b), ['one', 'two'])
assert.deepEqual(historyAvailability(b), { canUndo: false, canRedo: true })

// A redoes own edit after the remote edit arrived and after B changed the doc.
const redoA = applyHistory(a, redo)
assert.ok(redoA.transaction, 'A should be able to redo')
a = redoA.state
assert.deepEqual(texts(a), ['AAAone', 'BBBtwo'])
assert.deepEqual(historyAvailability(a), { canUndo: true, canRedo: false })

// A new local edit after undo discards the redo stack.
const undoAgain = applyHistory(a, undo)
assert.ok(undoAgain.transaction)
a = undoAgain.state
assert.deepEqual(historyAvailability(a), { canUndo: false, canRedo: true })
a = localEdit(a, (tr) => tr.insertText('X', 1))
assert.deepEqual(texts(a), ['Xone', 'BBBtwo'])
assert.deepEqual(historyAvailability(a), { canUndo: true, canRedo: false })
// The discarded redo branch is not reachable any more.
assert.equal(applyHistory(a, redo).transaction, null)

// A remote step that is not an edit of ours (e.g. another client inserting while we are
// clean) leaves our history empty; a later undo stays a no-op.
let c = initialState('C')
let d = initialState('D')
d = localEdit(d, (tr) => tr.insertText('ZZZ', 1))
c = applyRemote(c, d, 'D')
assert.deepEqual(texts(c), ['ZZZone', 'two'])
assert.deepEqual(historyAvailability(c), { canUndo: false, canRedo: false })
assert.equal(applyHistory(c, undo).transaction, null)

// Undo of a rebased local step still removes exactly our text after a remote insert that
// shifted it: a remote step arrives before the server confirmed our local step.
let e = initialState('E')
let f = initialState('F')
e = localEdit(e, (tr) => tr.insertText('EEE', 1))
f = localEdit(f, (tr) => tr.insertText('FFF', 6))
e = applyRemote(e, f, 'F')
assert.deepEqual(texts(e), ['EEEone', 'FFFtwo'])
const undoE = applyHistory(e, undo)
assert.ok(undoE.transaction)
e = undoE.state
assert.deepEqual(texts(e), ['one', 'FFFtwo'])
assert.deepEqual(historyAvailability(e), { canUndo: false, canRedo: true })

console.log('ok articleHistory tests')
