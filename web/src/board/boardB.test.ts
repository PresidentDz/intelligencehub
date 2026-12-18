/**
 * Unit checks of the B part logic: the export bounding box and its size limit, the copy plan
 * (groups, connectors, fresh ids), and the board comment anchor helpers.
 */
import assert from 'node:assert/strict'
import {
  contentBounds, exportBackgroundFill, exportFileName, exportPixelRatio, exportPlanForBox, exportPlanForNodes,
  EXPORT_SIZE_RATIOS, MAX_EXPORT_PIXELS,
} from './BoardExport'
import { collectCopyNodes, makeClipboard, pasteOps, planPaste, uniqueCopyItems, COPY_OFFSET } from './BoardCopyPaste'
import { boardCommentAnchor, boardIdOfComment, pagePanelComments, commentsOfBoard } from './BoardComment'
import type { BoardNode } from './boardModel'
import type { Comment } from '../types'

let seq = 0
function node(partial: Partial<BoardNode>): BoardNode {
  seq += 1
  return {
    localId: partial.localId ?? `n${seq}`,
    serverId: partial.serverId ?? seq,
    tempId: null,
    type: 'shape',
    subtype: 'rect',
    x: 0, y: 0, width: 100, height: 60, rotation: 0, zIndex: seq, text: '',
    style: {}, data: {}, parentId: null,
    ...partial,
  }
}

// Export: every object counts, viewport or not; the box is padded.
const far = node({ x: 5000, y: 4000, width: 200, height: 100 })
const near = node({ x: -50, y: 20, width: 100, height: 60 })
const box = contentBounds([far, near], 24)
assert.ok(box)
assert.equal(box!.x, -74)
assert.equal(box!.y, -4)
assert.equal(box!.width, 5000 + 200 - (-50) + 48)
assert.equal(box!.height, 4000 + 100 - 20 + 48)
assert.equal(contentBounds([]), null)
assert.equal(contentBounds([node({ type: 'group' })]), null, 'a group row alone has no content of its own')

// A very large board is drawn smaller rather than failing.
const huge = contentBounds([node({ x: 0, y: 0, width: 20000, height: 12000 })], 0)!
const hugeRatio = exportPixelRatio(huge, 2)
assert.ok(hugeRatio < 0.25, 'an oversized board is drawn much smaller instead of failing')
assert.ok(20000 * 12000 * hugeRatio * hugeRatio <= MAX_EXPORT_PIXELS + 1)
const normal = contentBounds([node({ width: 100, height: 100 })], 0)!
assert.equal(exportPixelRatio(normal, 2), 2)
const big = contentBounds([node({ width: 5000, height: 5000 })], 0)!
const ratio = exportPixelRatio(big, 2)
assert.ok(ratio < 2 && ratio > 0)
assert.ok(5000 * 5000 * ratio * ratio <= MAX_EXPORT_PIXELS + 1)
assert.equal(exportFileName('订单/流程:图', 'png'), '订单_流程_图.png')

// Export dialog sizes (PRD F-62): 小/中/大 are PNG at 1x / 2x / 4x of the content box.
assert.deepEqual(EXPORT_SIZE_RATIOS, { small: 1, medium: 2, large: 4 })
assert.equal(exportBackgroundFill('white'), '#ffffff')
assert.equal(exportBackgroundFill('transparent'), null, 'transparent export has no background fill')
const planBox = { x: 0, y: 0, width: 148.2, height: 108 } // content box with the 24 padding
const small = exportPlanForBox(planBox, 'small')
const medium = exportPlanForBox(planBox, 'medium')
const large = exportPlanForBox(planBox, 'large')
assert.deepEqual([small.width, small.height], [149, 108], 'world size is ceiled before the ratio')
assert.deepEqual([medium.width, medium.height], [298, 216], 'medium is the old 2x export')
assert.deepEqual([large.width, large.height], [596, 432])
assert.equal(medium.width, small.width * 2)
assert.equal(large.width, medium.width * 2)
assert.deepEqual([small.limited, medium.limited, large.limited], [false, false, false])
assert.equal(medium.requestedRatio, 2)
assert.equal(medium.ratio, 2)
// The dialog shows the pixels the selected content really yields; an oversized board is
// lowered automatically and says so (limited) instead of failing.
const many = [node({ x: 0, y: 0, width: 100, height: 60 }), node({ x: 300, y: 200, width: 100, height: 60 })]
const mediumNodes = exportPlanForNodes(many, 'medium')!
const planBounds = contentBounds(many)!
assert.equal(mediumNodes.width, Math.floor(Math.ceil(planBounds.width) * exportPixelRatio(planBounds, 2)))
assert.equal(mediumNodes.width, mediumNodes.worldWidth * 2)
assert.equal(exportPlanForNodes([], 'medium'), null)
assert.equal(exportPlanForNodes([node({ type: 'group' })], 'medium'), null, 'an empty board has no pixel size')
const hugePlan = exportPlanForBox(huge, 'large')
assert.equal(hugePlan.limited, true, 'an oversized board is lowered and flagged')
assert.ok(hugePlan.ratio < hugePlan.requestedRatio)
assert.ok(hugePlan.width * hugePlan.height <= MAX_EXPORT_PIXELS + 2000, 'lowered output stays under the pixel cap')
assert.equal(hugePlan.width, Math.floor(hugePlan.worldWidth * hugePlan.ratio))

// Copy: a group brings its members, and a connector attached to a member comes along.
const group = node({ type: 'group', localId: 'g1', serverId: 10, x: 0, y: 0, width: 300, height: 100 })
const a = node({ localId: 'a', serverId: 11, parentId: 10, x: 0, y: 0 })
const b = node({ localId: 'b', serverId: 12, parentId: 10, x: 200, y: 0 })
const other = node({ localId: 'o', serverId: 13, x: 600, y: 300 })
const conn = node({ type: 'connector', localId: 'c', serverId: 14, width: 400, height: 0, data: { fromNodeId: 11, toNodeId: 12 } })
const out = node({ type: 'connector', localId: 'out', serverId: 15, width: 400, height: 0, data: { fromNodeId: 12, toNodeId: 13 } })
const nodes = [group, a, b, other, conn, out]
assert.deepEqual(collectCopyNodes(nodes, ['g1']).map((n) => n.localId).sort(), ['a', 'b', 'c', 'g1'], 'a line inside the copy comes along, one leaving it does not')
// A member picked on its own keeps its group, but not a connector that leaves the group.
assert.deepEqual(collectCopyNodes(nodes, ['a']).map((n) => n.localId).sort(), ['a', 'b', 'c', 'g1'])

const clipboard = makeClipboard(1, nodes, ['g1'])!
// Client ids of a paste are counted down from -5,000,000 (a temp id of the canvas is small).
let insertSeq = -5_000_000
const nextInsertId = () => (insertSeq -= 1)
const plan = planPaste(clipboard, COPY_OFFSET, nextInsertId)
assert.equal(plan.nodes.length, 4)
const copiedGroup = plan.nodes.find((n) => n.type === 'group')!
const copiedA = plan.nodes.find((n) => n.serverId === null && n.type === 'shape')!
assert.notEqual(copiedGroup.localId, 'g1')
// The store names the parent of an editor object by the local id of its group (the canvas
// links the two before the rows are known) and moves it to the group's row when that row is
// answered; the copy names its group by the copy's local id as well.
assert.equal(copiedA.parentId, -(copiedGroup.tempId!), 'the member points at the new group')
assert.equal(copiedA.x, a.x + COPY_OFFSET)
assert.ok(plan.nodes.every((n) => n.serverId == null), 'a copy has no row of its own yet')
// Review #1 (board copy): every insert names the row it asks for by the client id of the
// paste, so the group op and the line ends resolve inside the batch. A row of the original
// (or the temp id the copy was taken with) would reach `validateConnector` as a bad row.
for (const [sourceId, clientId] of plan.links) {
  const copy = plan.nodes.find((n) => n.localId === plan.ids.get(sourceId)!.localId)!
  const insert = pasteOps(plan).find((op) => op.type === 'insert' && op.localId === copy.localId)!
  const row = Number((insert.payload.node as Record<string, unknown>).id)
  assert.equal(row, clientId, 'the insert carries the client id of the paste')
  assert.ok(row <= -5_000_001, `the insert row ${String(row)} is a client id of this paste`)
}
const ops = pasteOps(plan)
assert.equal(ops.filter((op) => op.type === 'insert').length, 4)
assert.equal(ops.filter((op) => op.type === 'group').length, 1, 'the copy is one new group')
assert.equal(ops.filter((op) => op.type === 'updateData').length, 2, 'both ends of the copied line point at the copy')
const groupOp = ops.find((op) => op.type === 'group')!
assert.equal((groupOp.payload.memberIds as string[]).length, 2)
assert.equal(groupOp.localId, copiedGroup.localId, 'the group op is about the copied group')
assert.equal((groupOp.payload.node as { id: number }).id, plan.groupClientIds.get('g1'), 'its insert carries the client id')

// The copied line names the client ids of the copied objects; the server resolves them to
// the rows of the same batch. A 0 / NaN / negative row of an original would roll back the
// whole batch (`validateConnector`), so only negative client ids of this paste are allowed.
const lineOps = ops.filter((op) => op.type === 'updateData')
const copiedIds = plan.nodes.map((n) => n.localId)
for (const op of lineOps) {
  const data = op.payload.data as { fromNodeId?: unknown; toNodeId?: unknown }
  for (const value of [data.fromNodeId, data.toNodeId]) {
    if (value == null) continue
    const number = Number(value)
    assert.ok(Number.isFinite(number) && number < 0, `a copied line end is a client id of the paste, got ${String(value)}`)
    assert.notEqual(number, 0)
    assert.ok(plan.nodes.some((n) => n.tempId === number), 'the client id belongs to an object of the paste')
  }
  assert.ok(copiedIds.includes(op.localId), 'the line itself is a new object of the paste')
}
// A line whose end sits on a group row (not on a member) is re-attached to the copied group.
const ontoGroup = node({ type: 'connector', localId: 'og', serverId: 16, data: { fromNodeId: 10, toNodeId: 12 } })
const groupPlan = planPaste(makeClipboard(1, [...nodes, ontoGroup], ['g1'])!)
const groupOps = pasteOps(groupPlan)
// The copy of `ontoGroup` is the pasted line whose from end points at the copied group row.
const copiedGroupClientId = [...groupPlan.groupClientIds.values()][0]
const groupLineId = groupPlan.nodes.find((n) => n.type === 'connector' && n.data.fromNodeId === copiedGroupClientId)!.localId
const ontoGroupCopy = groupOps.filter((op) => op.type === 'updateData' && op.localId === groupLineId)
assert.equal(ontoGroupCopy.length, 2, 'both ends of the line onto the group are re-attached')
for (const op of ontoGroupCopy) {
  for (const value of Object.values(op.payload.data as Record<string, unknown>)) {
    assert.ok(Number.isFinite(Number(value)) && Number(value) < 0, 'the copied group is named by its client id')
  }
}

for (const op of pasteOps(groupPlan)) {
  const data = op.payload.data as Record<string, unknown> | undefined
  for (const value of [data?.fromNodeId, data?.toNodeId]) {
    assert.ok(value == null || (Number.isFinite(Number(value)) && Number(value) !== 0), 'never a 0 / NaN end')
  }
}

// b15 (AC-29 / F-22): the copy is taken right after Ctrl+G. The members name the group by a
// negated link (`-4`), the line leaves the member row 1 and ends on the member row 2. Five
// objects are copied; the pasted line ends name the client ids of the copied members, and the
// copy of the line sits 24px down and right of the original.
const b15Group = node({ type: 'group', localId: 'b15g', serverId: 4, x: 300, y: 300, width: 560, height: 100, zIndex: 6 })
const b15A = node({ localId: 'b15a', serverId: 1, parentId: -4, x: 300, y: 300, width: 160, height: 100 })
const b15B = node({ localId: 'b15b', serverId: 2, parentId: -4, x: 700, y: 300, width: 160, height: 100 })
const b15Line = node({ type: 'connector', localId: 'b15l', serverId: 3, x: 460, y: 340, width: 240, height: 20,
  data: { fromNodeId: 1, toNodeId: 2, from: { x: 460, y: 350 }, to: { x: 700, y: 350 } } })
{
  let next = -6_000_000
  const snapshot = makeClipboard(1, [b15Group, b15A, b15B, b15Line], ['b15a', 'b15b', 'b15l', 'b15g'])!
  const b15Plan = planPaste(snapshot, COPY_OFFSET, () => (next -= 1))
  const b15Ops = pasteOps(b15Plan)
  const b15Inserts = b15Ops.filter((op) => op.type === 'insert')
  const b15Ids = new Set(b15Inserts.map((op) => Number((op.payload.node as { id: number }).id)))
  assert.equal(b15Plan.nodes.length, 4, 'the group, the two members and the line')
  assert.equal(b15Ids.size, 4)
  const copiedLine = b15Inserts.find((op) => (op.payload.node as { type: string }).type === 'connector')!
  const copiedData = (copiedLine.payload.node as { data: { fromNodeId: number; toNodeId: number; from: { x: number; y: number }; to: { x: number; y: number } } }).data
  assert.ok(b15Ids.has(copiedData.fromNodeId), 'the copied line start names a pasted insert')
  assert.ok(b15Ids.has(copiedData.toNodeId), 'the copied line end names a pasted insert')
  assert.deepEqual(copiedData.from, { x: 484, y: 374 }, 'the copied start moves by 24')
  assert.deepEqual(copiedData.to, { x: 724, y: 374 }, 'the copied end moves by 24')
  const b15GroupOp = b15Ops.find((op) => op.type === 'group')
  assert.ok(b15GroupOp, 'the copied group is linked')
  assert.ok(b15Ids.has(Number((b15GroupOp!.payload.node as { id: number }).id)), 'the group link names the copied group insert')
  const b15Members = b15GroupOp!.payload.memberIds as string[]
  const owned = b15Plan.nodes.filter((n) => b15Members.includes(n.localId) && n.type !== 'group')
  assert.equal(owned.length, 2, 'the copied members are linked to the copied group')
  assert.deepEqual(owned.map((n) => Number(n.tempId)).sort((x, y) => x - y), [b15Plan.links.get('b15a')!, b15Plan.links.get('b15b')!].sort((x, y) => x - y),
    'the members are the copied group\'s objects by their paste client ids')

  // The group alone is selected (Ctrl+A includes the line; a plain click on the group does
  // not): the snapshot must still carry the members and the line, and the pasteOps output
  // must name them with the client ids of its own inserts. This is the snapshot the leader
  // replayed offline as "only the group came out".
  let groupOnlyNext = -6_500_000
  const groupOnlySnapshot = makeClipboard(1, [b15Group, b15A, b15B, b15Line], ['b15g'])!
  assert.equal(groupOnlySnapshot.items.length, 4, 'the group alone brings its two members and the line')
  const groupOnlyPlan = planPaste(groupOnlySnapshot, COPY_OFFSET, () => (groupOnlyNext -= 1))
  const groupOnlyOps = pasteOps(groupOnlyPlan)
  const groupOnlyInserts = groupOnlyOps.filter((op) => op.type === 'insert')
  const groupOnlyIds = new Set(groupOnlyInserts.map((op) => Number((op.payload.node as { id: number }).id)))
  assert.equal(groupOnlyInserts.length, 4, 'one insert per copied object')
  const groupOnlyLine = groupOnlyInserts.find((op) => (op.payload.node as { type: string }).type === 'connector')!
  const groupOnlyData = (groupOnlyLine.payload.node as { data: { fromNodeId: number; toNodeId: number } }).data
  assert.ok(groupOnlyIds.has(groupOnlyData.fromNodeId) && groupOnlyIds.has(groupOnlyData.toNodeId), 'both line ends name inserts of this paste')
  const groupOnlyLink = groupOnlyOps.find((op) => op.type === 'group')!
  const groupOnlyGroupId = Number((groupOnlyLink.payload.node as { id: number }).id)
  assert.ok(groupOnlyIds.has(groupOnlyGroupId), 'the group link names the copied group insert')
  const groupOnlyMembers = groupOnlyLink.payload.memberIds as string[]
  assert.equal(groupOnlyMembers.length, 2, 'both copied members are linked')
  const groupOnlyTempIds = groupOnlyMembers.map((localId) => Number(groupOnlyPlan.nodes.find((n) => n.localId === localId)!.tempId))
  assert.ok(groupOnlyTempIds.every((id) => groupOnlyIds.has(id) && id < 0), 'each member link is the client id of its insert')
  const groupOnlyUpdates = groupOnlyOps.filter((op) => op.type === 'updateData')
  assert.equal(groupOnlyUpdates.length, 2, 'the line ends are re-attached by updateData')
  for (const update of groupOnlyUpdates) {
    for (const value of Object.values(update.payload.data as Record<string, unknown>)) assert.ok(groupOnlyIds.has(Number(value)))
  }
}

// A group of the editor: its members name it by its local id (a group made on the canvas
// has no row on the canvas yet), which a copy has to follow like a stored row.
const freshGroup = node({ type: 'group', localId: 'g1', serverId: 10, tempId: -7, width: 300 })
const freshA = node({ localId: 'a', serverId: 11, parentId: 'g1' as unknown as number })
const freshB = node({ localId: 'b', serverId: 12, parentId: 'g1' as unknown as number, x: 200 })
const freshLine = node({ type: 'connector', localId: 'c', serverId: 14, data: { fromNodeId: 11, toNodeId: 12 } })
const freshPlan = planPaste(makeClipboard(1, [freshGroup, freshA, freshB, freshLine], ['g1'])!)
assert.equal(freshPlan.nodes.length, 4, 'a picked group brings its members linked by its local id')
const freshCopyGroup = freshPlan.nodes.find((n) => n.type === 'group')!
assert.equal(freshPlan.nodes.filter((n) => n.parentId === -(freshCopyGroup.tempId!)).length, 2, 'the copies name the copied group')
assert.equal(pasteOps(freshPlan).filter((op) => op.type === 'updateData').length, 2, 'the line of the copy is attached to its ends')
// The regression of review #1: the group row itself must not name itself as its group (a
// crash), and the members must point at the client id of the *paste*, not the temp id the
// copy was taken with.
assert.equal(makeClipboard(1, [freshGroup, freshA, freshB, freshLine], ['g1'])!.items.find((i) => i.sourceId === 'g1')!.groupSource, null,
  'the group row itself has no group')
{
  let next = -5_000_000
  const plan = planPaste(makeClipboard(1, [freshGroup, freshA, freshB, freshLine], ['g1'])!, 24, () => (next -= 1))
  const copyGroup = plan.nodes.find((n) => n.type === 'group')!
  const groupClientId = plan.links.get('g1')!
  const inserts = pasteOps(plan).filter((op) => op.type === 'insert')
  assert.deepEqual(inserts.map((op) => (op.payload.node as Record<string, unknown>).id), [-5_000_001, -5_000_002, -5_000_003, -5_000_004],
    'every insert carries the client id of this paste, the group first')
  for (const member of plan.nodes.filter((n) => n !== copyGroup && n.type !== 'connector')) {
    assert.equal(member.parentId, -groupClientId, 'a member names the new group by its client id')
  }
  const groupOp = pasteOps(plan).find((op) => op.type === 'group')!
  assert.equal(groupOp.payload.parentId, groupClientId, 'the group op names the group client id')
  assert.equal((groupOp.payload.memberIds as string[]).length, 2, 'the group op carries the two new members')
}

// Review #1 (in the editor): the store links the members of a group made on the canvas by
// the group's row as soon as its insert is answered, while the group is still drawn under
// its temp id. A copy of the group must find those members all the same.
const drawn = node({ type: 'group', localId: 'g3', serverId: 20, tempId: -9, width: 300 })
const linkedByRow = [node({ localId: 'la', serverId: 21, parentId: 20 }), node({ localId: 'lb', serverId: 22, parentId: 20, x: 200 })]
const copyOfDrawn = makeClipboard(1, [drawn, ...linkedByRow], ['g3'])!
assert.deepEqual(copyOfDrawn.items.map((i) => i.sourceId).sort(), ['g3', 'la', 'lb'], 'members linked by the row come with the group')
assert.ok(copyOfDrawn.items.filter((i) => i.sourceId !== 'g3').every((i) => i.groupSource === 'g3'), 'they name the copied group')
assert.equal(pasteOps(planPaste(copyOfDrawn, 24, () => -6_000_001)).filter((op) => op.type === 'group').length, 1)

// AC-29: the copy the store groups (selection = A, B and the line) is what is copied, with
// or without the line in the clipboard selection: the line ends name the copied members and
// the line is a member of the copied group.
{
  const grouped = node({ type: 'group', localId: 'ag', serverId: 40, x: 100, y: 100, width: 500, height: 100 })
  const ga = node({ localId: 'aa', serverId: 41, parentId: 40, x: 100, y: 100 })
  const gb = node({ localId: 'ab', serverId: 42, parentId: 40, x: 400, y: 100 })
  const gl = node({ type: 'connector', localId: 'al', serverId: 43, parentId: 40, x: 300, y: 140, width: 200, height: 0,
    data: { fromNodeId: 41, toNodeId: 42, from: { x: 300, y: 150 }, to: { x: 500, y: 150 } } })
  for (const selection of [['ag'], ['aa', 'ab', 'al']]) {
    let next = -7_000_000
    const groupedPlan = planPaste(makeClipboard(1, [grouped, ga, gb, gl], selection)!, COPY_OFFSET, () => (next -= 1))
    const copiedGroup = groupedPlan.nodes.find((n) => n.type === 'group')!
    const copiedLine = groupedPlan.nodes.find((n) => n.type === 'connector')!
    const copiedMembers = groupedPlan.nodes.filter((n) => n.type === 'shape')
    assert.equal(groupedPlan.nodes.length, 4)
    assert.ok(copiedMembers.some((n) => n.tempId === copiedLine.data.fromNodeId), 'copied line start names a copied member')
    assert.ok(copiedMembers.some((n) => n.tempId === copiedLine.data.toNodeId), 'copied line end names a copied member')
    assert.equal(copiedLine.parentId, -(copiedGroup.tempId!), 'the copied line is inside the copied group')
    assert.equal(copiedLine.x, gl.x + COPY_OFFSET)
    assert.equal(copiedLine.y, gl.y + COPY_OFFSET)
    // G-1: the copied line's ends are recomputed on the copied members' boxes. The source
    // stored its ends at 300/500 (not on the 100-wide members at 100 and 400); the copy's
    // members at +24 are 124..224 and 424..524 (y 124..184), so the copied ends sit on their
    // facing edges at the mid height, not at the stale source point plus the offset.
    assert.deepEqual(copiedLine.data.from, { x: 224, y: 154 })
    assert.deepEqual(copiedLine.data.to, { x: 424, y: 154 })
    const groupedOps = pasteOps(groupedPlan)
    // The wire sends the line's ends twice as the canvas until the batch: `pasteOps` carries
    // the client ids, and the `updateData` after the inserts repeats them once the answers
    // can name the rows (`enqueueOps` translates them). Either form names the copied members.
    const groupedLineUpdates = groupedOps.filter((op) => op.type === 'updateData' && op.localId === copiedLine.localId)
    assert.equal(groupedLineUpdates.length, 2, 'the copied line ends are written with its insert batch')
  }
}

// AC-29 (revised): A + B drawn with a line, Ctrl+A takes the three top-level objects, Ctrl+G
// groups them and Ctrl+C copies the group. The line came into the group from the editor
// (`groupNodes` closes the selection) before the copy; the copy carries the group, both
// members and the line, with the ends and the parent of the line on the copy.
{
  const ax = node({ localId: 'la', serverId: 398, x: 300, y: 300, width: 160, height: 100 })
  const bx = node({ localId: 'lb', serverId: 399, x: 700, y: 300, width: 160, height: 100 })
  const line = node({ type: 'connector', localId: 'lc', serverId: 400, x: 400, y: 300, width: 400, height: 100,
    data: { fromNodeId: 398, toNodeId: 399, from: { x: 460, y: 350 }, to: { x: 700, y: 350 } } })
  const all = [ax, bx, line]
  const snapshot = makeClipboard(1, all, ['la', 'lb', 'lc'])!
  assert.deepEqual(snapshot.items.map((i) => i.sourceId).sort(), ['la', 'lb', 'lc'], 'the A + B + line copy carries the line')
  let next = -8_000_000
  const plan = planPaste(snapshot, COPY_OFFSET, () => (next -= 1))
  const copyLine = plan.nodes.find((n) => n.type === 'connector')!
  const copiedMembers = plan.nodes.filter((n) => n.type === 'shape')
  assert.ok(copiedMembers.some((copy) => copy.tempId === copyLine.data.fromNodeId && copy.x === ax.x + COPY_OFFSET),
    'the copied line starts on the copy of A')
  assert.ok(copiedMembers.some((copy) => copy.tempId === copyLine.data.toNodeId && copy.x === bx.x + COPY_OFFSET),
    'the copied line ends on the copy of B')
  assert.equal(copyLine.data.fromNodeId, plan.links.get('la'))
  assert.equal(copyLine.data.toNodeId, plan.links.get('lb'))
  assert.ok(copiedMembers.every((copy) => copy.tempId == null || copy.tempId < 0), 'the ends name client ids of this paste')
  assert.equal(copyLine.x, line.x + COPY_OFFSET)
  assert.equal(copyLine.y, line.y + COPY_OFFSET)
  assert.deepEqual(copyLine.data.from, { x: 484, y: 374 })
  assert.deepEqual(copyLine.data.to, { x: 724, y: 374 })
  // Once the group exists (Ctrl+G has stored it and the members name its row), the same
  // Ctrl+A + Ctrl+C carries the line as a member of the copied group.
  const stored = node({ type: 'group', localId: 'lg', serverId: 401, x: 300, y: 300, width: 560, height: 100 })
  const grouped = [
    node({ ...ax, parentId: 401 }),
    node({ ...bx, parentId: 401 }),
    node({ ...line, parentId: 401 }),
    stored,
  ]
  const groupedSnapshot = makeClipboard(1, grouped, ['lg'])!
  assert.deepEqual(groupedSnapshot.items.map((i) => i.sourceId).sort(), ['la', 'lb', 'lc', 'lg'], 'the group copy carries the grouped line')
  const groupedPlan = planPaste(groupedSnapshot, COPY_OFFSET)
  const groupedLine = groupedPlan.nodes.find((n) => n.type === 'connector')!
  const groupedCopy = groupedPlan.nodes.find((n) => n.type === 'group')!
  assert.equal(groupedLine.parentId, -(groupedCopy.tempId!), 'the copied line is inside the copied group')
  // A snapshot that names one object twice (the copy of the group, then the group that holds
  // it, or a line once per link; the artifact a29b6-copy.json had four shapes and two lines
  // under one pasted group) makes one copy of each object, not two.
  const doubled = [...snapshot.items, ...snapshot.items]
  assert.equal(uniqueCopyItems(doubled).length, 3, 'an object named twice is copied once')
  const doubledPlan = planPaste({ ...snapshot, items: doubled }, COPY_OFFSET)
  assert.deepEqual(doubledPlan.nodes.map((n) => n.type).sort(), ['connector', 'shape', 'shape'], 'the paste has one member of each kind')
  assert.equal(pasteOps(doubledPlan).filter((op) => op.type === 'insert').length, 3, 'three inserts, not six')
  // The copy is pasted over its original (AC-29): its rows are drawn above every original
  // row, whatever zIndex the copies were taken with; the copy group is in front of its members.
  const pasted = planPaste(snapshot, COPY_OFFSET)
  const originTop = Math.max(...all.map((n) => n.zIndex))
  assert.ok(pasted.nodes.every((n) => n.zIndex > originTop), 'every copy is above every original')
  const pastedGroup = pasted.nodes.find((n) => n.type === 'group')
  const pastedOthers = pasted.nodes.filter((n) => n !== pastedGroup)
  assert.ok(!pastedGroup || pastedGroup.zIndex > Math.min(...pastedOthers.map((n) => n.zIndex)),
    'the group of the copy is inserted in front of its members, as the group of the original is')
  // A line an older board stored with only its box (no ends in `data`) still gets ends on
  // the copy: G-1 recomputes them on the copied members' border (ax copy 324..484, bx copy
  // 724..884 at y 324..424), not the old box corner plus the 24px offset.
  const boxed = node({ type: 'connector', localId: 'lbx', serverId: 401, x: 380, y: 350, width: 400, height: 0,
    data: { fromNodeId: 398, toNodeId: 399 } })
  const boxedPlan = planPaste(makeClipboard(1, [ax, bx, boxed], ['la', 'lb', 'lbx'])!, COPY_OFFSET)
  const boxedCopy = boxedPlan.nodes.find((n) => n.type === 'connector')!
  assert.deepEqual(boxedCopy.data.from, { x: 484, y: 374 }, 'the copy start is on the copied member A border')
  assert.deepEqual(boxedCopy.data.to, { x: 724, y: 374 }, 'the copy end is on the copied member B border')
}

// PRD AC-37: a connector selected on its own (its objects not selected) can be copied with
// its label; its outside ends become free at the offset instead of refusing the copy.
{
  const a = node({ localId: 'sa', serverId: 510, x: 100, y: 100, width: 100, height: 60 })
  const b = node({ localId: 'sb', serverId: 511, x: 400, y: 100, width: 100, height: 60 })
  const alone = node({ type: 'connector', localId: 'al', serverId: 512, x: 200, y: 130, width: 200, height: 0,
    data: { fromNodeId: 510, toNodeId: 511, from: { x: 200, y: 130 }, to: { x: 400, y: 130 }, label: '连线说明' } })
  const snapshot = makeClipboard(1, [a, b, alone], ['al'])!
  assert.deepEqual(snapshot.items.map((item) => item.sourceId), ['al'], 'the connector alone is copied')
  const plan = planPaste(snapshot, COPY_OFFSET, () => -6_700_001)
  const copy = plan.nodes[0]
  assert.equal(copy.data.label, '连线说明', 'the copied connector keeps its label')
  assert.equal(copy.data.fromNodeId, null, 'an outside start becomes a free end')
  assert.equal(copy.data.toNodeId, null, 'an outside end becomes a free end')
  assert.deepEqual(copy.data.from, { x: 224, y: 154 }, 'the free start moves by the paste offset')
  assert.deepEqual(copy.data.to, { x: 424, y: 154 }, 'the free end moves by the paste offset')
}

// Board comments: the anchor carries the board row, and the page panel lists it as the board.
const anchor = boardCommentAnchor(7, '流程')
assert.deepEqual(anchor, { scope: 'board', start: 7, end: 8, quote: '流程' })
const comment: Comment = {
  id: 1, publicId: 'c1', parentId: null, body: '整体不错', createdAt: '', userId: 1, author: 'a',
  anchorScope: 'board' as unknown as Comment['anchorScope'], anchorStart: 7, anchorEnd: 8, quote: '流程',
  likeCount: 0, likedByMe: false, likers: [], replies: [],
}
assert.equal(boardIdOfComment(comment), 7)
assert.equal(commentsOfBoard([comment], 7).length, 1)
const panel = pagePanelComments([comment], () => '流程')[0]
assert.equal(panel.anchorScope, 'body')
assert.ok(panel.anchorStart! >= 1_000_000)
assert.equal(panel.quote, '画板「流程」')
console.log('boardB tests: passed')
