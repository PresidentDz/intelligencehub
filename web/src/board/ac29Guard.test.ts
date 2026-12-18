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

// G-1 (F-03 / AC-03): the pasted line's ends are recomputed on the copy's members' boxes,
// not the original's stored coordinates plus the paste offset. The source below stores its
// ends on the centres of its two members (380,350)/(780,350); the old offset-only copy kept
// (404,374)/(804,374), off the copied members. The values here separate the two behaviours.
{
  const a2: BoardNode = { ...base, localId: 'srv232', serverId: 232, type: 'shape', subtype: 'rect',
    x: 300, y: 300, width: 160, height: 100, zIndex: 1 }
  const b2: BoardNode = { ...base, localId: 'srv233', serverId: 233, type: 'shape', subtype: 'rect',
    x: 700, y: 300, width: 160, height: 100, zIndex: 2 }
  const line2: BoardNode = {
    ...base, localId: 'srv234', serverId: 234, type: 'connector', subtype: 'connector',
    x: 380, y: 350, width: 400, height: 0, zIndex: 3,
    data: { fromNodeId: 232, toNodeId: 233, from: { x: 380, y: 350 }, to: { x: 780, y: 350 } },
  }
  let next2 = -9_000_000
  const plan2 = planPaste(makeClipboard(1, [a2, b2, line2], ['srv232', 'srv233'])!, COPY_OFFSET, () => (next2 -= 1))
  const copyA = plan2.nodes.find((n) => n.type === 'shape' && n.x === 324)!
  const copyB = plan2.nodes.find((n) => n.type === 'shape' && n.x === 724)!
  const copyLine2 = plan2.nodes.find((n) => n.type === 'connector')!
  const ends = copyLine2.data as { from: { x: number; y: number }; to: { x: number; y: number } }
  assert.ok(copyA && copyB, 'both copied members are at their +24 offset')
  assert.notDeepEqual(ends.from, { x: 404, y: 374 }, 'the old offset-only start is not kept')
  assert.notDeepEqual(ends.to, { x: 804, y: 374 }, 'the old offset-only end is not kept')
  assert.ok(Math.abs(ends.from.x - (copyA.x + copyA.width)) <= 1 && Math.abs(ends.from.y - (copyA.y + copyA.height / 2)) <= 1,
    'the copied start is on the copied member A border: ' + JSON.stringify(ends.from))
  assert.ok(Math.abs(ends.to.x - copyB.x) <= 1 && Math.abs(ends.to.y - (copyB.y + copyB.height / 2)) <= 1,
    'the copied end is on the copied member B border: ' + JSON.stringify(ends.to))
}

// BUG-AC03-01 (G-1 with anchors): old rows loaded with ensureConnectorAnchors get a centre
// anchor {u:.5,v:.5} when their stored ends sit on the members' centres. The pasted copy must
// still put its ends on the copied members' borders and replace the stale centre anchors so
// the copied line follows its members from the border afterwards. A valid border anchor is
// kept as it is.
{
  const a3: BoardNode = { ...base, localId: 'srv332', serverId: 332, type: 'shape', subtype: 'rect',
    x: 300, y: 300, width: 160, height: 100, zIndex: 1 }
  const b3: BoardNode = { ...base, localId: 'srv333', serverId: 333, type: 'shape', subtype: 'rect',
    x: 700, y: 300, width: 160, height: 100, zIndex: 2 }
  const line3: BoardNode = {
    ...base, localId: 'srv334', serverId: 334, type: 'connector', subtype: 'connector',
    x: 380, y: 350, width: 400, height: 0, zIndex: 3,
    data: {
      fromNodeId: 332, toNodeId: 333, from: { x: 380, y: 350 }, to: { x: 780, y: 350 },
      fromAnchor: { u: 0.5, v: 0.5 }, toAnchor: { u: 0.5, v: 0.5 },
    },
  }
  let next3 = -9_500_000
  const plan3 = planPaste(makeClipboard(1, [a3, b3, line3], ['srv332', 'srv333'])!, COPY_OFFSET, () => (next3 -= 1))
  const copyLine3 = plan3.nodes.find((n) => n.type === 'connector')!
  const ends3 = copyLine3.data as {
    from: { x: number; y: number }; to: { x: number; y: number }
    fromAnchor?: { u?: number; v?: number }; toAnchor?: { u?: number; v?: number }
  }
  assert.deepEqual(ends3.from, { x: 484, y: 374 }, 'a centre-anchored copy start lands on the copied member A border')
  assert.deepEqual(ends3.to, { x: 724, y: 374 }, 'a centre-anchored copy end lands on the copied member B border')
  assert.notDeepEqual(ends3.from, { x: 404, y: 374 }, 'the old centre value (source centre + 24) is not kept')
  assert.notDeepEqual(ends3.fromAnchor, { u: 0.5, v: 0.5 }, 'the stale centre start anchor is replaced')
  assert.notDeepEqual(ends3.toAnchor, { u: 0.5, v: 0.5 }, 'the stale centre end anchor is replaced')
  assert.ok(Math.abs((ends3.fromAnchor?.u ?? -1) - 1) < 1e-6 && Math.abs((ends3.fromAnchor?.v ?? -1) - 0.5) < 1e-6,
    'the recomputed start anchor is on the copied member A border: ' + JSON.stringify(ends3.fromAnchor))
  assert.ok(Math.abs((ends3.toAnchor?.u ?? -1) - 0) < 1e-6 && Math.abs((ends3.toAnchor?.v ?? -1) - 0.5) < 1e-6,
    'the recomputed end anchor is on the copied member B border: ' + JSON.stringify(ends3.toAnchor))

  // A valid border anchor is kept (no recompute) and the endpoint stays on the copy border.
  const line4: BoardNode = {
    ...line3, localId: 'srv344', serverId: 344,
    data: {
      fromNodeId: 332, toNodeId: 333, from: { x: 460, y: 350 }, to: { x: 700, y: 350 },
      fromAnchor: { u: 1, v: 0.5 }, toAnchor: { u: 0, v: 0.5 },
    },
  }
  let next4 = -9_600_000
  const plan4 = planPaste(makeClipboard(1, [a3, b3, line4], ['srv332', 'srv333'])!, COPY_OFFSET, () => (next4 -= 1))
  const copyLine4 = plan4.nodes.find((n) => n.type === 'connector')!
  const ends4 = copyLine4.data as { from: { x: number; y: number }; to: { x: number; y: number }; fromAnchor: unknown; toAnchor: unknown }
  assert.deepEqual(ends4.from, { x: 484, y: 374 })
  assert.deepEqual(ends4.to, { x: 724, y: 374 })
  assert.deepEqual(ends4.fromAnchor, { u: 1, v: 0.5 }, 'a valid border start anchor is preserved')
  assert.deepEqual(ends4.toAnchor, { u: 0, v: 0.5 }, 'a valid border end anchor is preserved')
}
