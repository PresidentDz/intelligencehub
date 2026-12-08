/**
 * Unit checks of the B part logic: the export bounding box and its size limit, the copy plan
 * (groups, connectors, fresh ids), and the board comment anchor helpers.
 */
import assert from 'node:assert/strict'
import { contentBounds, exportPixelRatio, MAX_EXPORT_PIXELS, exportFileName } from './BoardExport'
import { collectCopyNodes, makeClipboard, pasteOps, planPaste, COPY_OFFSET } from './BoardCopyPaste'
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
