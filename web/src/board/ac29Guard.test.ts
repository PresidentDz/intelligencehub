/**
 * AC-29 guard: the copy of a group taken from the real round (artifacts/ac29-group-line,
 * board 1 after the paste) keeps its line in the group. The pasted group row is 136, its
 * members 137/138 and the line 139: the line's parent is the group row and both ends name the
 * copied members, never the originals (132/133). This catches a copy plan that drops the line
 * from the group or re-attaches it to the source rows.
 */
import assert from 'node:assert/strict'
import { makeClipboard, pasteOps, planPaste, COPY_OFFSET } from './BoardCopyPaste'
import type { BoardNode } from './boardModel'

const base = {
  tempId: null as number | null,
  rotation: 0, text: '', style: {} as Record<string, unknown>, data: {} as Record<string, unknown>,
  parentId: null as number | null,
}
const group: BoardNode = { ...base, localId: 'srv135', serverId: 135, type: 'group', subtype: 'group',
  x: 300, y: 300, width: 560, height: 100, zIndex: 4 }
const a: BoardNode = { ...base, localId: 'srv132', serverId: 132, type: 'shape', subtype: 'rect',
  x: 300, y: 300, width: 160, height: 100, zIndex: 1, parentId: 135 }
const b: BoardNode = { ...base, localId: 'srv133', serverId: 133, type: 'shape', subtype: 'rect',
  x: 700, y: 300, width: 160, height: 100, zIndex: 2, parentId: 135 }
const line: BoardNode = {
  ...base, localId: 'srv134', serverId: 134, type: 'connector', subtype: 'connector', x: 380, y: 350, width: 400, height: 0, zIndex: 3,
  parentId: 135, data: { fromNodeId: 132, toNodeId: 133, from: { x: 460, y: 350 }, to: { x: 700, y: 350 } },
}
const nodes = [a, b, line, group]
let next = -8_000_000
const plan = planPaste(makeClipboard(1, nodes, ['srv135'])!, COPY_OFFSET, () => (next -= 1))
const copyGroup = plan.nodes.find((n) => n.type === 'group')!
const copyMembers = plan.nodes.filter((n) => n.type === 'shape')
const copyLine = plan.nodes.find((n) => n.type === 'connector')!
const memberTempIds = new Set(copyMembers.map((n) => n.tempId))
assert.deepEqual(copyMembers.map((n) => [n.x, n.y]).sort((p, q) => p[0] - q[0]), [[324, 324], [724, 324]])
assert.equal(copyLine.parentId, -(copyGroup.tempId!), 'the copied line belongs to the copied group')
assert.ok(copyMembers.every((n) => n.parentId === -(copyGroup.tempId!)), 'the copied members belong to the copied group')
assert.ok(memberTempIds.has(copyLine.data.fromNodeId as number), 'the copied line starts on a copied member')
assert.ok(memberTempIds.has(copyLine.data.toNodeId as number), 'the copied line ends on a copied member')
assert.deepEqual(copyLine.data.from, { x: 484, y: 374 })
assert.deepEqual(copyLine.data.to, { x: 724, y: 374 })
// The paste writes the group, its members and the line in one batch, with the links after.
const ops = pasteOps(plan)
assert.equal(ops.filter((op) => op.type === 'insert').length, 4)
const link = ops.find((op) => op.type === 'group')!
assert.equal((link.payload.memberIds as string[]).length, 3, 'the group link names both members and the line')
assert.ok((link.payload.memberIds as string[]).includes(copyLine.localId), 'the copied line is linked to the copied group')
console.log('ac29 guard: copied line parent/ends ok')
