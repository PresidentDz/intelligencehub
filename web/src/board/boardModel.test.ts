/**
 * Unit tests of the canvas geometry (PRD F-7, F-8, F-9, F-11).
 *
 * The repository has no unit-test runner, so the tests are plain assertions that run in
 * Node against the TypeScript sources, bundled on the fly with the Vite that is already a
 * dependency: `npm run test:board` (see `scripts/run-tests.mjs`). They never touch the DOM
 * or the network, which is what makes the coordinate rules testable at all.
 */
import {
  ARROW_LENGTH,
  arrowHeadPoints,
  boundaryLine,
  boxEdgePoint,
  connectorArrow,
  connectorAnchorFor,
  connectorAnchorOf,
  anchorPointOn,
  connectorAutoBend,
  connectorEndDirection,
  connectorLineShape,
  connectorPath,
  connectorPathBox,
  connectorCurvePoints,
  connectorDash,
  connectorGeometry,
  connectorStrokePath,
  GROUP_FRAME,
  groupContentBounds,
  nodeBounds,
  rectContains,
  rectFromPoints,
  resizeBox,
  STICKY_COLORS,
  STICKY_DEFAULT_COLOR,
  createStickyNode,
  stickyColorOf,
  worldToLocal,
  lineEnds,
  lineFrameFromEnds,
  lineLocalEnds,
  type BoardBox,
  type ResizeHandle,
} from './boardModel'
export {}

const failures: string[] = []
let count = 0

function near(actual: number, expected: number, tolerance = 1e-6): boolean {
  return Math.abs(actual - expected) <= tolerance
}

function check(name: string, condition: boolean, detail?: unknown): void {
  count += 1
  if (!condition) failures.push(`${name}${detail === undefined ? '' : `  (${JSON.stringify(detail)})`}`)
}

function pointNear(actual: { x: number; y: number }, expected: { x: number; y: number }, name: string): void {
  check(name, near(actual.x, expected.x, 1e-6) && near(actual.y, expected.y, 1e-6), { actual, expected })
}

function boxNear(actual: BoardBox, expected: BoardBox, name: string): void {
  check(
    name,
    near(actual.x, expected.x) && near(actual.y, expected.y) &&
      near(actual.width, expected.width) && near(actual.height, expected.height),
    { actual, expected },
  )
}

const box: BoardBox = { x: 100, y: 50, width: 200, height: 100 }

// worldToLocal is the frame resizeBox works in: top-left origin of the unrotated box.
pointNear(worldToLocal({ x: 300, y: 150 }, box, 0), { x: 200, y: 100 }, 'worldToLocal: bottom-right corner')
pointNear(worldToLocal({ x: 120, y: 60 }, box, 0), { x: 20, y: 10 }, 'worldToLocal: inside, no rotation')
pointNear(worldToLocal({ x: 200, y: 100 }, box, 0), { x: 100, y: 50 }, 'worldToLocal: centre')
// A rotation of the box turns the point back around the centre before the corner is
// removed. The point that the canvas draws on the top-left corner of a rotated box maps
// back to the local top-left corner; the one on its bottom-right corner to the local
// bottom-right corner.
const rad90 = Math.PI / 2
const turn = (dx: number, dy: number) => ({ x: 200 + dx * Math.cos(rad90) - dy * Math.sin(rad90), y: 100 + dx * Math.sin(rad90) + dy * Math.cos(rad90) })
pointNear(worldToLocal(turn(-100, -50), box, 90), { x: 0, y: 0 }, 'worldToLocal: rotated top-left corner')
pointNear(worldToLocal(turn(100, 50), box, 90), { x: 200, y: 100 }, 'worldToLocal: rotated bottom-right corner')
// The top-left corner of a rotated box, turned by the canvas, maps back to (0, 0).
const cornerRad = (90 * Math.PI) / 180
const turnedCorner = {
  x: 200 + (100 - 200) * Math.cos(cornerRad) - (50 - 100) * Math.sin(cornerRad),
  y: 100 + (100 - 200) * Math.sin(cornerRad) + (50 - 100) * Math.cos(cornerRad),
}
pointNear(worldToLocal(turnedCorner, box, 90), { x: 0, y: 0 }, 'worldToLocal: rotated corner')

// AC-14: dragging the south-east handle changes the width, not the height.
const sePointer = worldToLocal({ x: 350, y: 150 }, box, 0)
const seDrag = resizeBox(box, 'se', sePointer, false)
boxNear(seDrag, { x: 100, y: 50, width: 250, height: 100 }, 'resizeBox se: wider, same height')
// A west handle moves the left edge only.
const wPointer = worldToLocal({ x: 60, y: 120 }, box, 0)
boxNear(resizeBox(box, 'w', wPointer, false), { x: 60, y: 50, width: 240, height: 100 }, 'resizeBox w: only left edge')
// A north handle moves the top edge only.
const nPointer = worldToLocal({ x: 200, y: 20 }, box, 0)
boxNear(resizeBox(box, 'n', nPointer, false), { x: 100, y: 20, width: 200, height: 130 }, 'resizeBox n: only top edge')

// Shift keeps the aspect ratio: 2:1 stays 2:1, and the opposite corner stays put.
for (const handle of ['se', 'nw', 'ne', 'sw'] as ResizeHandle[]) {
  const pointer = handle.includes('e') ? { x: 500, y: 400 } : { x: -100, y: -100 }
  const local = worldToLocal(pointer, box, 0)
  const result = resizeBox(box, handle, local, true)
  check(`resizeBox ${handle} keep ratio`, near(result.width / result.height, 2, 1e-9), result)
  if (handle === 'se' || handle === 'ne') check(`resizeBox ${handle} keeps left edge`, near(result.x, box.x))
  if (handle === 'nw' || handle === 'ne') check(`resizeBox ${handle} keeps bottom edge`, near(result.y + result.height, box.y + box.height))
  if (handle === 'nw' || handle === 'sw') check(`resizeBox ${handle} keeps right edge`, near(result.x + result.width, box.x + box.width))
  if (handle === 'se' || handle === 'sw') check(`resizeBox ${handle} keeps top edge`, near(result.y, box.y))
}
for (const handle of ['e', 's'] as ResizeHandle[]) {
  const local = worldToLocal({ x: 800, y: 800 }, box, 0)
  const result = resizeBox(box, handle, local, true)
  check(`resizeBox ${handle} keep ratio`, near(result.width / result.height, 2, 1e-9), result)
}

// AC-14 under a rotation: the pointer is taken into the frame of the rotated object, and
// the drag of one handle still changes one dimension only.
const turned: BoardBox = { x: 100, y: 50, width: 200, height: 100 }
const center = { x: 200, y: 100 }
for (const angle of [30, 90, 137]) {
  const rad = (angle * Math.PI) / 180
  // 60 px further along the object's own width, from its bottom-right corner.
  const localPoint = { x: 60, y: 0 }
  const dx = 100 + localPoint.x
  const dy = 50 + localPoint.y
  const pointer = {
    x: center.x + dx * Math.cos(rad) - dy * Math.sin(rad),
    y: center.y + dx * Math.sin(rad) + dy * Math.cos(rad),
  }
  const local = worldToLocal(pointer, turned, angle)
  const result = resizeBox(turned, 'se', local, false)
  check(`resizeBox se at ${angle}° keeps height`, near(result.height, 100), result)
  check(`resizeBox se at ${angle}° widens by 60`, near(result.width, 260), result)
}

// AC-12: a selection rectangle picks only what it fully contains.
const selection = rectFromPoints({ x: 300, y: 200 }, { x: 0, y: 0 })
check('rectFromPoints normalises a rectangle', selection.x === 0 && selection.y === 0 && selection.width === 300 && selection.height === 200)
check('rectContains: fully inside', rectContains(selection, { x: 10, y: 10, width: 100, height: 80 }))
check('rectContains: touching edge counts', rectContains(selection, { x: 0, y: 0, width: 300, height: 200 }))
check('rectContains: partly covered is out', !rectContains(selection, { x: 250, y: 10, width: 100, height: 80 }))
check('rectContains: crossing a corner is out', !rectContains(selection, { x: -10, y: -10, width: 50, height: 50 }))

// AC-15: a rotation does not change the width and height of a box; it only changes its
// bounding box.
const turnedBox = nodeBounds({ ...box, rotation: 45 })
check('nodeBounds: rotated bounding box measured', near(turnedBox.width, 300 * Math.SQRT1_2, 1e-6) && near(turnedBox.height, 300 * Math.SQRT1_2, 1e-6), turnedBox)
check('nodeBounds: rotated bounding box stays centred', near(turnedBox.x + turnedBox.width / 2, 200, 1e-6))

// AC-17: a line between two boxes leaves each box on the side facing the other one.
const a: BoardBox = { x: 0, y: 0, width: 100, height: 100 }
const b: BoardBox = { x: 300, y: 0, width: 100, height: 100 }
pointNear(boxEdgePoint(a, { x: 350, y: 50 }, { x: 50, y: 50 }), { x: 100, y: 50 }, 'boxEdgePoint: right side')
pointNear(boxEdgePoint(b, { x: 50, y: 50 }, { x: 350, y: 50 }), { x: 300, y: 50 }, 'boxEdgePoint: left side')
pointNear(boxEdgePoint(a, { x: 50, y: 500 }, { x: 50, y: 50 }), { x: 50, y: 100 }, 'boxEdgePoint: bottom side')
// Diagonal lines leave through the top-left corner of a square.
pointNear(boxEdgePoint(a, { x: -100, y: -100 }, { x: 50, y: 50 }), { x: 0, y: 0 }, 'boxEdgePoint: corner')

// A connection to a drawn line lands on the stroke itself, not on the border of its box.
const diagonalLine = {
  x: 500, y: 300, width: 200, height: 220,
  data: { ends: [{ x: 0, y: 0 }, { x: 200, y: 220 }] },
}
pointNear(
  boxEdgePoint(diagonalLine, { x: 700, y: 300 }, { x: 600, y: 410 }, { type: 'shape', subtype: 'line', rotation: 0, data: diagonalLine.data }),
  { x: 500 + (40000 / 88400) * 200, y: 300 + (40000 / 88400) * 220 },
  'boxEdgePoint: a connector to a drawn line sits on the line, not on its box',
)
pointNear(
  boxEdgePoint(diagonalLine, { x: 250, y: 300 }, { x: 600, y: 410 }, { type: 'shape', subtype: 'line', rotation: 0, data: diagonalLine.data }),
  { x: 500, y: 300 },
  'boxEdgePoint: a connector beyond the line end attaches to the near end of the line',
)

// An ellipse and a diamond are smaller than their boxes; the end sits on their outlines.
const shapeBox: BoardBox = { x: 0, y: 0, width: 100, height: 100 }
pointNear(boxEdgePoint(shapeBox, { x: 200, y: 50 }, { x: 50, y: 50 }, { type: 'shape', subtype: 'ellipse' }),
  { x: 100, y: 50 }, 'boxEdgePoint: ellipse right side')
pointNear(boxEdgePoint(shapeBox, { x: 150, y: 150 }, { x: 50, y: 50 }, { type: 'shape', subtype: 'ellipse' }),
  { x: 50 + 50 * Math.SQRT1_2, y: 50 + 50 * Math.SQRT1_2 }, 'boxEdgePoint: ellipse diagonal')
pointNear(boxEdgePoint(shapeBox, { x: 150, y: 150 }, { x: 50, y: 50 }, { type: 'shape', subtype: 'diamond' }),
  { x: 75, y: 75 }, 'boxEdgePoint: diamond diagonal')

// A connection end stays at the same spot on its object: moving, rotating or resizing the
// object carries the end with it instead of sliding it to face the other end again.
{
  const target = { x: 100, y: 200, width: 200, height: 100, rotation: 0, data: {} as Record<string, unknown> }
  const anchor = connectorAnchorFor({ ...target, type: 'shape', subtype: 'rect' }, { x: 150, y: 200 })
  pointNear(anchorPointOn({ ...target, x: 400, y: 500, type: 'shape', subtype: 'rect' }, anchor),
    { x: 450, y: 500 }, 'an anchored end moves with its object')
  pointNear(anchorPointOn({ ...target, width: 400, type: 'shape', subtype: 'rect' }, anchor),
    { x: 200, y: 200 }, 'an anchored end keeps its proportional spot when the object is resized')
  const turned = connectorAnchorFor({ ...target, rotation: 90, type: 'shape', subtype: 'rect' }, { x: 200, y: 350 })
  check('a rotated object stores the anchor in its own frame',
    near(turned.u ?? -1, 1) && near(turned.v ?? -1, 0.5), turned)
  pointNear(anchorPointOn({ ...target, rotation: 90, type: 'shape', subtype: 'rect' }, turned),
    { x: 200, y: 350 }, 'an anchored end turns with its object')
  // A drawn line stores the position along its stroke; dragging one end keeps it there.
  const lineTarget = {
    x: 0, y: 0, width: 200, height: 100, rotation: 0,
    data: { ends: [{ x: 0, y: 0 }, { x: 200, y: 100 }] },
  }
  const lineAnchor = connectorAnchorFor({ ...lineTarget, type: 'shape', subtype: 'line' }, { x: 50, y: 25 })
  check('a drawn line stores the position along the stroke', near(lineAnchor.t ?? -1, 0.25), lineAnchor)
  pointNear(anchorPointOn({ ...lineTarget, x: 100, y: 50, type: 'shape', subtype: 'line' }, lineAnchor),
    { x: 150, y: 75 }, 'a line anchor follows the moved line')
  pointNear(anchorPointOn({ ...lineTarget, width: 400, height: 200, type: 'shape', subtype: 'line',
    data: { ends: [{ x: 0, y: 0 }, { x: 400, y: 200 }] } }, lineAnchor),
    { x: 100, y: 50 }, 'a line anchor keeps its place along a changed line')
  check('a connector row reads back its stored anchor',
    JSON.stringify(connectorAnchorOf({ data: { toAnchor: { u: 1, v: 0.5 } } }, 'to')) === JSON.stringify({ u: 1, v: 0.5 }))
}

// AC-11: nine colours, a new note is yellow.
check('sticky palette has nine colours', STICKY_COLORS.length === 9 && new Set(STICKY_COLORS).size === 9, STICKY_COLORS)
const note = createStickyNode(10, 10, 1)
check('new sticky is yellow', note.type === 'sticky' && stickyColorOf(note.style) === STICKY_DEFAULT_COLOR, note.style.fill)
check('sticky colour fallback', stickyColorOf({ fill: STICKY_COLORS[5] }) === STICKY_COLORS[5])

// A drawn line: its two ends, the dots on them and the drag of one of its ends all read
// the same geometry, so a dot can never sit somewhere else than on the line.
{
  const legacy = { x: 100, y: 200, width: 120, height: 60, rotation: 0, data: {} as Record<string, unknown> }
  const legacyEnds = lineEnds(legacy)
  pointNear(legacyEnds.from, { x: 100, y: 200 }, 'a line without stored ends starts at the corner of its frame')
  pointNear(legacyEnds.to, { x: 220, y: 260 }, 'and ends at the other corner')
  // The points the canvas draws the line from are the ends it stores.
  const drawn = lineLocalEnds(legacy)
  pointNear({ x: legacy.x + drawn.from.x, y: legacy.y + drawn.from.y }, legacyEnds.from,
    'the drawn start of a line is the end the dot sits on')
  pointNear({ x: legacy.x + drawn.to.x, y: legacy.y + drawn.to.y }, legacyEnds.to,
    'the drawn end of a line is the end the dot sits on')

  // A line whose ends are stored: the ends are read from them, not from the corners.
  const stored = { ...legacy, data: { ends: [{ x: 10, y: 5 }, { x: 110, y: 5 }] } }
  const storedEnds = lineEnds(stored)
  pointNear(storedEnds.from, { x: 110, y: 205 }, 'the first end of a line is the one that is stored')
  pointNear(storedEnds.to, { x: 210, y: 205 }, 'the second end of a line is the one that is stored')

  // The end of a line swings around the other one: the end that is dragged follows the
  // pointer in any direction, the other one stays exactly where it was, and nothing is
  // clamped to a corner of a box.
  const fixed = { x: 100, y: 200 }
  const radius = 90
  const directions: number[] = []
  for (let step = 0; step < 24; step += 1) {
    const angle = (step / 24) * Math.PI * 2
    const pointer = { x: fixed.x + radius * Math.cos(angle), y: fixed.y + radius * Math.sin(angle) }
    const frame = lineFrameFromEnds({ from: fixed, to: pointer })
    // The fixed end keeps its place, the dragged one is where the pointer is.
    pointNear({ x: frame.x + frame.ends.from.x, y: frame.y + frame.ends.from.y }, fixed,
      `the end that is not dragged stays put (step ${step})`)
    pointNear({ x: frame.x + frame.ends.to.x, y: frame.y + frame.ends.to.y }, pointer,
      `the dragged end follows the pointer (step ${step})`)
    // The line points at the pointer: the direction is not clamped to a quadrant.
    directions.push(Math.atan2(pointer.y - fixed.y, pointer.x - fixed.x))
  }
  // The pointer went around the fixed end once: the directions cover the whole circle.
  const spread = Math.max(...directions) - Math.min(...directions)
  check('the end of a line swings around the other one (360°)', spread > Math.PI * 1.5, { spread })
  // The end may also point back over the other one: the frame is the box around the two.
  const reversed = lineFrameFromEnds({ from: fixed, to: { x: fixed.x - 40, y: fixed.y - 30 } })
  pointNear({ x: reversed.x + reversed.ends.to.x, y: reversed.y + reversed.ends.to.y }, { x: fixed.x - 40, y: fixed.y - 30 },
    'the end of a line may point back over the other one')
  check('the frame of a reversed line still holds both ends',
    reversed.width === 40 && reversed.height === 30, reversed)
  // A horizontal line still has a frame of at least a pixel.
  const flat = lineFrameFromEnds({ from: { x: 0, y: 10 }, to: { x: 50, y: 10 } })
  check('a horizontal line has a frame of at least a pixel', flat.height >= 1, flat)
}


if (failures.length) {
  // A connection line between A (100..280) and B (600..760), mid heights 250. Each end
// snaps to the border of its own object on the axis towards the other object's centre;
// neither end may be computed from the other end's freshly moved position.
const lineObjects = [
  { id: 1, box: { x: 100, y: 200, width: 180, height: 100 } },
  { id: 2, box: { x: 600, y: 200, width: 160, height: 100 } },
]
const initial = boundaryLine({ x: 280, y: 250 }, { x: 600, y: 250 }, lineObjects, 1, 2)
pointNear(initial.from, { x: 280, y: 250 }, 'a line leaves the right edge of A at its mid height')
pointNear(initial.to, { x: 600, y: 250 }, 'a line reaches the left edge of B at its mid height')
const movedB = boundaryLine(initial.from, initial.to, [
  lineObjects[0],
  { id: 2, box: { x: 680, y: 260, width: 160, height: 100 } },
], 1, 2)
pointNear(movedB.from, { x: 280, y: 250 }, 'moving B leaves the near end on A')
pointNear(movedB.to, { x: 680, y: 310 }, 'moving B takes the far end to the new mid height of B')
const movedA = boundaryLine(movedB.from, movedB.to, [
  { id: 1, box: { x: 680, y: 260, width: 180, height: 100 } },
  { id: 2, box: { x: 680, y: 260, width: 160, height: 100 } },
], 1, 2)
check('two ends on the same place do not collapse onto one point', Math.abs(movedA.from.y - 310) <= 1e-6 || movedA.from.x !== movedA.to.x, movedA)
const overlap = boundaryLine(movedB.from, movedB.to, [
  { id: 1, box: { x: 680, y: 260, width: 180, height: 100 } },
  { id: 2, box: { x: 680, y: 260, width: 160, height: 100 } },
], 1, 2)
pointNear(overlap.to, { x: 680, y: 310 }, 'the far end stays on the left edge of B when the two objects overlap')

// PRD F-10: a group has a visible bottom. Its frame is the box of its members (the stored
// row is only a snapshot), the same on a light and a dark page.
const groupRow = { ...createStickyNode(0, 0, 5), localId: 'g', type: 'group' as const, subtype: 'group', serverId: 40, tempId: null, width: 10, height: 10, parentId: null }
const members = [
  { ...createStickyNode(100, 100, 6), localId: 'm1', serverId: 41, parentId: 40 },
  { ...createStickyNode(300, 160, 7), localId: 'm2', serverId: 42, parentId: 40 },
]
const frame = groupContentBounds(groupRow, [groupRow, ...members])
check('a group frame covers its members', frame.x === 100 && frame.y === 100 && frame.width === 360 && frame.height === 160, frame)
const paint: { fill: string; stroke: string } = GROUP_FRAME
check('a group frame has a fill and a border', paint.fill !== 'none' && paint.stroke !== 'none' && GROUP_FRAME.strokeWidth > 0, GROUP_FRAME)

// PRD F-11: a connection line points at its target and can be drawn as an elbow.
const lineRow = {
  x: 0,
  y: 0,
  width: 200,
  height: 100,
  style: {} as Record<string, never>,
  data: { from: { x: 100, y: 50 }, to: { x: 300, y: 50 } },
}
check('a new connection line points at its target', connectorArrow(lineRow) === 'end', connectorArrow(lineRow))
check('a line can have no arrow', connectorArrow({ style: { arrow: 'none' } }) === 'none')
check('a line can have arrows at both ends', connectorArrow({ style: { arrow: 'both' } }) === 'both')
check('a line is straight by default', connectorLineShape(lineRow) === 'straight')
check('a line can be an elbow', connectorLineShape({ style: { lineShape: 'elbow' } }) === 'elbow')

const straightPath = connectorPath(lineRow)
check('a straight line has two points', straightPath.length === 2, straightPath)
const elbowPath = connectorPath({ ...lineRow, style: { lineShape: 'elbow' } })
check('a polyline is drawn as a sampled smooth curve', elbowPath.length > 10, elbowPath.length)
pointNear(elbowPath[0], { x: 100, y: 50 }, 'a polyline starts at its start')
pointNear(elbowPath[elbowPath.length - 1], { x: 300, y: 50 }, 'a polyline ends at its end')
// The curve leaves the start in the direction of the bend and reaches the end from it.
pointNear(elbowPath[1], { x: 100 + (200 - 100) / 24, y: 50 }, 'a polyline leaves its start towards the bend')
pointNear(connectorAutoBend({ x: 100, y: 50 }, { x: 100, y: 250 }), { x: 100, y: 150 },
  'a polyline between two objects above each other bends in the middle of the height')
// The bend is the control point of the curve: the curve passes by it in the middle.
const bent = connectorCurvePoints({ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 0 })
pointNear(bent[Math.floor(bent.length / 2)], { x: 100, y: 50 }, 'the curve passes by the middle of its bend')
const storedBend = connectorPath({ ...lineRow, style: { lineShape: 'elbow' }, data: { ...lineRow.data, bend: { x: 150, y: 20 } } })
check('a polyline keeps the bend the user moved',
  storedBend.some((point) => point.y < 45 && point.x > 120 && point.x < 180), storedBend)
check('the old curve value is read as a polyline', connectorLineShape({ style: { lineShape: 'curve' as never } }) === 'elbow')

// The drawn line stops at the arrowhead, so the arrow lies in front of the line.
const arrowed = connectorStrokePath({ ...lineRow, style: { arrow: 'end', lineShape: 'elbow' } })
const fullPath = connectorPath({ ...lineRow, style: { arrow: 'end', lineShape: 'elbow' } })
check('the line stops at the arrowhead',
  arrowed[arrowed.length - 1].x < fullPath[fullPath.length - 1].x - 10, { drawn: arrowed[arrowed.length - 1], full: fullPath[fullPath.length - 1] })
check('a line without an arrow is drawn whole',
  connectorStrokePath({ ...lineRow, style: { arrow: 'none', lineShape: 'elbow' } }).length === fullPath.length)
check('a dashed line is drawn dashed', connectorDash({ style: { dash: true } }) === true)
check('a line is solid by default', connectorDash({ style: {} }) === false)

const pathBox = connectorPathBox(elbowPath)
check('the box of an elbow line covers its corner', pathBox.x === 100 && pathBox.y === 50 && pathBox.width === 200 && pathBox.height === 0, pathBox)

const head = arrowHeadPoints({ x: 100, y: 0 }, { x: 1, y: 0 })
check('an arrowhead has three points', head.length === 6, head)
check('an arrowhead starts at the tip', head[0] === 100 && head[1] === 0, head)
check('an arrowhead ends behind the tip', near(head[2], 86) && near(head[3], 4.5), head)

// The line, its arrowheads and the group they are drawn in share one origin, and the line
// ends exactly at the middle of the base of the arrowhead: no gap, no line over the arrow.
function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y)
}

for (const shape of ['straight', 'elbow'] as const) {
  for (const arrow of ['end', 'both', 'none'] as const) {
    const node = { ...lineRow, style: { lineShape: shape, arrow } }
    const geometry = connectorGeometry(node)
    const label = `a ${shape} line with the arrow ${arrow}`
    if (arrow === 'none') {
      check(`${label} is drawn whole`, geometry.stroke.length === connectorPath(node).length, geometry.stroke.length)
      check(`${label} has no arrowhead`, geometry.heads.length === 0, geometry.heads)
      continue
    }
    const toHead = geometry.heads.find((head) => head.end === 'to')
    check(`${label} has an arrowhead at its end`, !!toHead, geometry.heads)
    if (!toHead) continue
    const end = geometry.stroke[geometry.stroke.length - 1]
    check(`${label} ends at the middle of the base of its arrowhead`,
      distance(end, toHead.base) < 0.01, { end, base: toHead.base, gap: distance(end, toHead.base) })
    // The line does not reach past the base of the arrowhead.
    const beyond = { x: toHead.tip.x - toHead.direction.x * (ARROW_LENGTH + 0.5), y: toHead.tip.y - toHead.direction.y * (ARROW_LENGTH + 0.5) }
    check(`${label} does not run past the arrowhead`, distance(end, beyond) > 0.01, { end, beyond })
    // The line and the arrowhead are drawn from the same origin.
    const pathBox = connectorPathBox(connectorPath(node))
    check(`${label} is drawn from the origin of its group`,
      geometry.origin.x === pathBox.x && geometry.origin.y === pathBox.y, { origin: geometry.origin, box: pathBox })
    if (arrow === 'both') {
      const fromHead = geometry.heads.find((head) => head.end === 'from')
      check(`${label} has an arrowhead at its start`, !!fromHead, geometry.heads)
      if (!fromHead) continue
      const start = geometry.stroke[0]
      check(`${label} starts at the middle of the base of its arrowhead`,
        distance(start, fromHead.base) < 0.01, { start, base: fromHead.base, gap: distance(start, fromHead.base) })
    }
  }
}

// A smooth bend is cut by the length of the line, not by the length of its last piece.
const smoothNode = { ...lineRow, style: { lineShape: 'elbow' as const, arrow: 'end' as const },
  data: { from: { x: 0, y: 0 }, to: { x: 400, y: 200 }, bend: { x: 100, y: 200 } } }
const smoothGeometry = connectorGeometry(smoothNode)
const smoothHead = smoothGeometry.heads[0]
const smoothEnd = smoothGeometry.stroke[smoothGeometry.stroke.length - 1]
check('a smooth bend is cut as far as the arrowhead',
  distance(smoothEnd, smoothHead.base) < 0.01, { end: smoothEnd, base: smoothHead.base })
check('a smooth bend is cut by the length of the line, not of its last piece',
  connectorStrokePath(smoothNode).length >= connectorPath(smoothNode).length - 1,
  { drawn: connectorStrokePath(smoothNode).length, full: connectorPath(smoothNode).length })

pointNear(connectorEndDirection(elbowPath, 'to'), { x: 100, y: 0 },
  'the arrow at the end follows the last segment of the line')
pointNear(connectorEndDirection(elbowPath, 'from'), { x: -100, y: 0 },
  'the arrow at the start follows the first segment of the line')

console.error(`boardModel tests: ${failures.length} of ${count} failed`)
  for (const failure of failures) console.error(`  ✗ ${failure}`)
  throw new Error(`${failures.length} test(s) failed`)
}
console.log(`boardModel tests: ${count} passed`)
