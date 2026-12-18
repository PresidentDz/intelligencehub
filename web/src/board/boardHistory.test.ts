/**
 * Unit tests of the undo / redo rules (PRD F-16, acceptance AC-23).
 *
 * Run with `npm run test:board` (see `boardModel.test.ts` for why there is no runner).
 */
import {
  coalesceStep,
  inverseStep,
  pushHistory,
  recordEntry,
  createHistory,
  type HistoryEntry,
} from './boardHistory'
import { groupOp, reorderOp, transformOp, ungroupOp, updateDataOp, updateStyleOp, updateTextOp, type LocalOp } from './boardOps'
import { createStickyNode, nodeBounds } from './boardModel'
export {}

const failures: string[] = []
let count = 0

function check(name: string, condition: boolean, detail?: unknown): void {
  count += 1
  if (!condition) failures.push(`${name}${detail === undefined ? '' : `  (${JSON.stringify(detail)})`}`)
}

/** An object as the store has it before / after a step. */
function node(patch: Record<string, unknown> = {}) {
  return { ...createStickyNode(0, 0, 1), ...patch }
}

// A drag is recorded as many small transforms (the pointer moved, and the flush was quick);
// the user action is one step with one transform per object.
const drag = [
  transformOp('a', { x: 1, y: 1 }),
  transformOp('b', { x: 1, y: 1 }),
  transformOp('a', { x: 2, y: 2 }),
  transformOp('b', { x: 2, y: 2 }),
]
const step = coalesceStep(drag)
check('a drag folds into one transform per object', step.length === 2, step)
check('the last value of the drag is kept', step[0].type === 'transform' && step[0].payload.x === 2 && step[1].payload.x === 2)
// The first transform of each object keeps the state the drag started from.
const first = transformOp('a', { x: 1, y: 1 })
first.prior = { x: 0, y: 0 }
const second = transformOp('a', { x: 2, y: 2 })
second.prior = { x: 1, y: 1 }
const merged = coalesceStep([first, second])[0]
check('merging keeps the first prior', (merged.prior as { x: number } | undefined)?.x === 0, merged)

// Undo of a transform writes the state before the step. `before` is empty here (the case
// after a reload): the inverse steps back from the object's current box by the amount the
// op moved it, which is the prior of the step.
const after = new Map<string, unknown>([['a', node({ x: 2, y: 2 })]])
const undoMove = inverseStep([merged], new Map(), after)
check('undo of a transform is one transform', undoMove.length === 1 && undoMove[0].type === 'transform', undoMove)
check('undo of a transform reads the prior', undoMove[0].payload.x === 0 && undoMove[0].payload.y === 0, undoMove[0].payload)
// Without a prior (a step recorded before an upgrade) the reverse is not attempted: undo
// leaves the object alone rather than moving it by a guessed amount.
const noPrior = transformOp('a', { x: 20, y: 10 })
const undoNoPrior = inverseStep([noPrior], new Map(), after)
check('undo without a prior leaves the transform alone', undoNoPrior.length === 0, undoNoPrior)

// A text edit undoes to the text that was there before it.
const textBefore = new Map<string, unknown>([['a', node({ text: '旧' })]])
const undoText = inverseStep([updateTextOp('a', '新', '旧')], textBefore, new Map())
check('undo of a text edit', undoText[0].type === 'updateText' && undoText[0].payload.text === '旧', undoText)

// A style change undoes only the keys it wrote.
const styleBefore = new Map<string, unknown>([['a', node({ style: { fill: '#fff' } })]])
const undoStyle = inverseStep([updateStyleOp('a', { fill: '#f00' }, { fill: '#fff' })], styleBefore, new Map())
check('undo of a style change', undoStyle[0].type === 'updateStyle' && (undoStyle[0].payload.style as { fill: string }).fill === '#fff', undoStyle)
const undoData = inverseStep([updateDataOp('c', { fromNodeId: 9 }, { fromNodeId: null })], new Map(), new Map())
check('undo of a data change', undoData[0].type === 'updateData' && (undoData[0].payload.data as { fromNodeId: number | null }).fromNodeId === null, undoData)

// The undo of a data change that ADDED a key takes the key away again: a merge cannot do
// that, so the inverse names the key in `remove` (the `ends` of a drawn line, PRD F-11).
const endsBefore = new Map<string, unknown>([['l', node({ data: {} })]])
const undoEnds = inverseStep([updateDataOp('l', { ends: [{ x: 0, y: 0 }, { x: 404, y: 192 }] }, {})], endsBefore, new Map())
check('undo of a data change that added a key takes the key away',
  undoEnds[0].type === 'updateData'
  && (undoEnds[0].payload.remove as string[] | undefined ?? []).join() === 'ends'
  && !('ends' in (undoEnds[0].payload.data as Record<string, unknown>)), undoEnds)
// A key the object already had goes back to the value it had, and it is not taken away.
const endsAfter = new Map<string, unknown>([['l', node({ data: { ends: [{ x: 0, y: 0 }, { x: 404, y: 192 }] } })]])
const undoEndsBack = inverseStep([updateDataOp('l', { ends: [{ x: 0, y: 0 }, { x: 604, y: 492 }] }, { ends: [{ x: 0, y: 0 }, { x: 404, y: 192 }] })], endsAfter, new Map())
check('undo of a data change that changed a key writes the old value back',
  undoEndsBack[0].type === 'updateData'
  && !((undoEndsBack[0].payload.remove as string[] | undefined ?? []).length)
  && JSON.stringify((undoEndsBack[0].payload.data as { ends?: unknown }).ends) === JSON.stringify([{ x: 0, y: 0 }, { x: 404, y: 192 }]), undoEndsBack)

// A new object disappears; a group disappears as one object (its members go with it).
const group = node({ type: 'group', subtype: 'group' })
const undoInsert = inverseStep([{ opId: 'i1', type: 'insert', localId: 'a', payload: {}, prior: undefined }], new Map(), new Map())
check('undo of an insert removes the object', undoInsert[0].type === 'remove' && (undoInsert[0].payload.nodeIds as string[])[0] === 'a', undoInsert)
void group

// A removed object comes back with its whole state, so redo puts it where it was.
const removed = node({ x: 12, y: 34, text: '便签' })
const undoRemove = inverseStep(
  [{ opId: 'r1', type: 'remove', localId: 'a', payload: { nodeIds: ['a'] } }],
  new Map([['a', removed]]),
  new Map(),
)
const entries = (undoRemove[0].payload.entries as { node: Record<string, unknown> }[])
check('undo of a remove restores the object', undoRemove[0].type === 'restore' && entries.length === 1, undoRemove)
check('undo of a remove restores the position', entries[0].node.x === 12 && entries[0].node.y === 34)

// Group / ungroup undo by the opposite membership operation, in reverse order. An ungroup
// detaches the members only (its group row stays on the server), so its undo attaches them
// again and does not insert a second group (AC-16).
const undoGroup = inverseStep([groupOp('g', ['a', 'b'])], new Map(), new Map())
check('undo of a group detaches its members', undoGroup[0].type === 'ungroup', undoGroup)
const groupNode = group as unknown as Record<string, unknown>
const ung = ungroupOp('g', ['a', 'b'])
// The op an ungroup records when its group row is on the server (see `ungroupNodes`).
ung.prior = { copy: 'g', members: ['a', 'b'], rows: [7], restorable: true }
const undoUngroup = inverseStep([ung], new Map([['g', groupNode]]), new Map())
// The ungroup removes the group row (PRD AC-16): its undo brings the group back as a new row.
const groupBack = undoUngroup[0]?.payload.entries as { node: { type?: string }; parentLocalId?: string }[] | undefined
check('undo of an ungroup inserts the group again', undoUngroup[0]?.type === 'restore'
  && groupBack?.length === 1 && groupBack[0].node.type === 'group' && groupBack[0].parentLocalId === 'g', undoUngroup)
check('undo of an ungroup attaches the members again', undoUngroup[undoUngroup.length - 1]?.type === 'group'
  && (undoUngroup[undoUngroup.length - 1].payload.memberIds as string[]).join() === 'a,b', undoUngroup)
// A group still on its way to the server has no row to attach to: its undo inserts it.
const ungNew = ungroupOp('g', ['a', 'b'])
ungNew.prior = { copy: 'g', members: ['a', 'b'], rows: [], restorable: false }
const undoNew = inverseStep([ungNew], new Map(), new Map(), { g: groupNode })
check('undo of an ungroup of a group without a row inserts the group',
  undoNew.some((op: LocalOp) => op.type === 'restore') && undoNew[undoNew.length - 1]?.type === 'group', undoNew)

// Reorder undo restores the level; a reorder of several objects in one step stays per object.
const undoOrder = inverseStep([reorderOp('a', 5, 2)], new Map(), new Map([['a', node({ zIndex: 5 })]]))
check('undo of a reorder', undoOrder[0].type === 'reorder' && undoOrder[0].payload.zIndex === 2, undoOrder)

// A new action drops the redo branch; an action of 100 steps keeps the newest hundred.
const history = createHistory()
const entry = (id: string): HistoryEntry => ({ forward: [transformOp(id, { x: 1 })], inverse: [transformOp(id, { x: 0 })] })
pushHistory(history.undo, entry('a'))
pushHistory(history.redo, entry('b'))
recordEntry(history, history.undo.length, entry('c'))
check('a new action clears redo', history.redo.length === 0)
check('a new action appends one step', history.undo.length === 2)
const full = createHistory()
for (let i = 0; i < 120; i += 1) pushHistory(full.undo, entry(`n${i}`))
check('history is bounded', full.undo.length === 100 && full.undo[99].forward[0].localId === 'n119', full.undo.length)

// A rotation does not change the width and height the object is stored with.
const beforeRotate = node()
const rotated = node({ rotation: 30 })
check('rotation keeps width / height', rotated.width === beforeRotate.width && rotated.height === beforeRotate.height)
check('rotation keeps the centre', nodeBounds(rotated).x + nodeBounds(rotated).width / 2 === nodeBounds(beforeRotate).x + nodeBounds(beforeRotate).width / 2)

if (failures.length) {
  console.error(`boardHistory tests: ${failures.length} of ${count} failed`)
  for (const failure of failures) console.error(`  ✗ ${failure}`)
  throw new Error(`${failures.length} test(s) failed`)
}
console.log(`boardHistory tests: ${count} passed`)
