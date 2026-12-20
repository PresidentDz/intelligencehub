/**
 * Unit tests of the canvas geometry (PRD F-7, F-8, F-9, F-11).
 *
 * The repository has no unit-test runner, so the tests are plain assertions that run in
 * Node against the TypeScript sources, bundled on the fly with the Vite that is already a
 * dependency: `npm run test:board` (see `scripts/run-tests.mjs`). They never touch the DOM
 * or the network, which is what makes the coordinate rules testable at all.
 */
import { readFileSync } from 'node:fs'
import {
  ARROW_LENGTH,
  arrowHeadPoints,
  boundaryLine,
  boxEdgePoint,
  connectorArrow,
  connectorCaps,
  connectorCapPointsInSpace,
  connectorCapGeometry,
  connectorLabelLayout,
  connectorLabelStyle,
  connectorLabelText,
  connectorLineStyle,
  connectorDashArray,
  connectorMidpoint,
  connectorRoutePoints,
  connectorVisualBounds,
  createConnectorNode,
  CONNECTOR_CAPS,
  CONNECTOR_CURVE_STEPS,
  CONNECTOR_BEZIER_STEPS,
  CONNECTOR_LABEL_FONT_SIZES,
  CONNECTOR_LABEL_LINE_HEIGHT,
  estimateTextWidth,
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
  connectorObstacles,
  connectorStrokePath,
  CONNECTOR_PORTS,
  connectorPortAnchor,
  connectorPortDirection,
  connectorPortOf,
  connectorPortPoints,
  connectorPortRoutePoints,
  connectorPortOrthogonalPoints,
  connectorRoundCorners,
  nearestPortToPoint,
  oppositeConnectorPort,
  portPointOn,
  createTextNode,
  type BoardNode,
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
  SHAPE_DEFAULTS,
  SHAPE_KINDS,
  SHAPE_LABEL,
  SHAPE_SHORTCUT,
  createShapeNode,
  nodeFromServer,
  nodeToPayload,
  nodeTextPadding,
  type BoardBox,
  type ResizeHandle,
} from './boardModel'

import {
  FILL_PALETTE, FILL_COLORS, BORDER_PALETTE, BORDER_COLORS, BORDER_STYLES, BORDER_WIDTHS,
  TEXT_COLORS, TEXT_BACKGROUND_PALETTE, TEXT_BACKGROUND_COLORS, STICKY_PALETTE,
  FONT_SIZE_OPTIONS, sameColor, opacityPatch, textColorOpacityPatch, fillPatch, borderColorPatch,
  borderStylePatch, textBackgroundPatch, textColorPatch, fontSizeLabel, textFormatOf,
  toggleTextFormatPatch, clampOpacityPercent,
} from './boardPalettes'
import {
  replaceAllMatches, replaceAllOccurrences, replaceCurrentMatch, replaceOccurrence, replacementWithinLimit,
  searchBoardNodes, searchCountLabel, searchSegments,
} from './boardSearch'
import {
  colorWithAlpha, nodeStrokeStyle, nodeStrokeDashArray, nodeHasStroke, nodeTextStrikethrough,
  nodeTextBackground, nodeTextColorOpacity, nodeTextDecoration, stickyAutoFontSize,
  isStickyAutoFont, nodeTextContentBox, textBoxHeightFor, estimateWrappedLineCount,
  TEXT_PADDING, nodeFontSize,
} from './boardModel'
import {
  SHAPE_DEFINITIONS,
  SHAPE_IDS,
  isShapeDrag,
  isShapeId,
  isShapeTool,
  shapeCreateBox,
  shapeDefaultBox,
  shapeDef,
  shapeGeometry,
  shapeOutlineInBox,
  shapeSvgPath,
} from './shapes'
import { connectorPortsVisible, hoverConnectableAt, isConnectableTarget, snapPortAt } from './boardConnectorSnap'
import { resizeHandlePoints } from './boardInteraction'
import { CONNECTOR_ROUTE_MARGIN, CONNECTOR_ROUTE_MIN_CLEARANCE, CONNECTOR_ROUTE_STUB, routeConnectorAvoiding, type ConnectorObstacle } from './boardRouting'
import {
  QUICK_CREATE_ARROW_COLOR,
  QUICK_CREATE_ARROW_LENGTH,
  QUICK_CREATE_ARROW_STROKE_WIDTH,
  QUICK_CREATE_DOT_FILL,
  QUICK_CREATE_DOT_OFFSET,
  QUICK_CREATE_DOT_RADIUS,
  QUICK_CREATE_GAP,
  QUICK_CREATE_HOVER_FILL,
  QUICK_CREATE_HOVER_RADIUS,
  QUICK_CREATE_MAX_STACK,
  QUICK_CREATE_STACK_GAP,
  QUICK_CREATE_TOOLBAR_GAP,
  canQuickCreate,
  planQuickCreate,
  quickCreateArrowGeometry,
  quickCreateBoxesOverlap,
  quickCreateStackOffsets,
  quickCreateClickDotAt,
  quickCreateDotAppearance,
  quickCreateDotAt,
  quickCreateDotPoint,
  quickCreateDotsFor,
  quickCreateHoverDotAt,
  quickCreateNodeOf,
} from './boardQuickCreate'
import { planInsertShapeAtEnd, planSplitConnector } from './boardShapeInsert'
import { BOARD_HIT_PRIORITY, pressHitPriority } from './boardHitPriority'
import { BOARD_PREF_KEYS, BOARD_PREF_DEFAULTS, readQuickCreatePref, writeQuickCreatePref, readGridPref, writeGridPref, readPreciseSelectionPref, writePreciseSelectionPref, readShowSizePref, writeShowSizePref, readShowToolbarPref, writeShowToolbarPref, readBrushSettingsPref, writeBrushSettingsPref } from './boardPrefs'
import { makeClipboard, planPaste } from './BoardCopyPaste'
import { insertOp, inverseDataPatch, removeOp, updateDataOp, updateStyleOp } from './boardOps'
import {
  BRUSH_COLORS, BRUSH_DEFAULT_COLOR, BRUSH_DEFAULT_WIDTH, BRUSH_MAX_WIDTH, BRUSH_MIN_WIDTH,
  HIGHLIGHTER_DEFAULT_COLOR, HIGHLIGHTER_OPACITY, HIGHLIGHTER_WIDTH_FACTOR,
  clampBrushWidth, createFreehandNode, defaultBrushSettings, distanceToPolyline, eraserHitsStroke,
  freehandEffectiveWidth, freehandLocalPoints, freehandOpacity,
  freehandStrokeColor, freehandUserWidth, freehandWorldPoints, freehandWorldToLocal, isFreehandHit,
  isFreehandShape, limitStrokePoints, normalizeBrushSettings, scaleFreehandPoints, simplifyStroke,
  strokeBounds, polylineDistance,
} from './boardBrush'
import { normalizeKeyEvent, routeBoardShortcut, consumeLegacyPrompt, resetLegacyPrompts, SHORTCUT_GROUPS, type BoardKeyEvent, type ShortcutContext } from './boardShortcuts'
import { ZOOM_MIN, ZOOM_MAX, contentBoundsOf, selectionBoundsOf, fitAllView, fitSelectionView, fitTransform, zoomAtCenter, zoomTo100 } from './boardNavigation'
import { BOARD_STYLE_KEYS, FONT_SIZE_LADDER, alignPatches, batchBaselineNode, batchFormatPatches, copyStyleFrom, distributePatches, filterSelectionIds, flipDataPatch, isTextStyleTarget, pasteStylePatch, rotatePatches, sameHeightPatches, sameSizePatches, sameWidthPatches, selectionFilterEntries, stepFontSize, tidyPatches } from './boardEditActions'
import { buildContextMenu, flattenMenuEntries } from './boardMenu'
import {
  TABLE_CELL_PADDING,
  TABLE_DEFAULT_COLS,
  TABLE_DEFAULT_ROWS,
  TABLE_HANDLE_OFFSET,
  TABLE_LINE_HEIGHT,
  TABLE_MAX_CELL_LENGTH,
  TABLE_MIN_HEIGHT,
  TABLE_MIN_WIDTH,
  applyTableRangeStyle,
  bandRange,
  canMergeRange,
  canSplitRange,
  createTableNode,
  deleteTableCol,
  deleteTableRow,
  fitTableRowHeight,
  insertTableCols,
  insertTableRows,
  mergeTableRange,
  mergeTableRangeAndFit,
  normalizeTableData,
  setTableCellText,
  splitTableRange,
  tableBandHandleAt,
  tableCellAtWorld,
  tableCellBox,
  tableDataOf,
  tableDataPatch,
  tableGridStyle,
  tableLayout,
  tableRangeBox,
  tableRenderModel,
  tableResolvedCellStyle,
  tableVisibleKey,
} from './boardTable'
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


// ---------------------------------------------------------------------------------------
// E2 (F-30/F-31/F-32): 25 shapes, legacy compatibility and drag-create geometry.
// ---------------------------------------------------------------------------------------
const EXPECTED_SHAPE_IDS = [
  'roundRect', 'roundRectFull', 'diamond', 'rect', 'ellipse',
  'cylinder', 'step', 'predefinedProcess', 'parallelogram', 'trapezoid',
  'callout', 'calloutRect', 'rightTriangle', 'triangle', 'star',
  'hexagon', 'pentagon', 'octagon', 'arrowLeft', 'arrowRight',
  'arrowDouble', 'cloud', 'braceLeft', 'braceRight', 'cross',
]
check('there are 25 panel shapes in the F-30/B3 row-major order',
  SHAPE_IDS.length === 25 && SHAPE_DEFINITIONS.length === 25
  && SHAPE_IDS.every((id, index) => id === EXPECTED_SHAPE_IDS[index]), SHAPE_IDS)
const EXPECTED_SHAPE_NAMES: Record<string, string> = {
  roundRect: '圆角矩形', roundRectFull: '全圆角矩形', diamond: '菱形', rect: '矩形', ellipse: '圆形',
  cylinder: '圆柱', step: '步骤', predefinedProcess: '步骤', parallelogram: '平行四边形', trapezoid: '梯形',
  callout: '气泡', calloutRect: '矩形气泡', rightTriangle: '直角三角形', triangle: '三角形', star: '星形',
  hexagon: '六边形', pentagon: '五边形', octagon: '八边形', arrowLeft: '左箭头', arrowRight: '右箭头',
  arrowDouble: '双向箭头', cloud: '云', braceLeft: '左括号', braceRight: '右括号', cross: '十字',
}
check('every shape has its Chinese name from the PRD/B3 list',
  SHAPE_IDS.every((id) => shapeDef(id).name === EXPECTED_SHAPE_NAMES[id] && SHAPE_LABEL[id] === EXPECTED_SHAPE_NAMES[id]),
  SHAPE_IDS.map((id) => [id, shapeDef(id).name]))
check('only roundRect/diamond/rect/ellipse carry the R/D/S/O shortcuts',
  shapeDef('roundRect').shortcut === 'R' && shapeDef('diamond').shortcut === 'D'
  && shapeDef('rect').shortcut === 'S' && shapeDef('ellipse').shortcut === 'O'
  && SHAPE_IDS.filter((id) => shapeDef(id).shortcut).length === 4)
check('SHAPE_SHORTCUT maps the four shortcuts for the old tool table',
  SHAPE_SHORTCUT.roundRect === 'r' && SHAPE_SHORTCUT.diamond === 'd'
  && SHAPE_SHORTCUT.rect === 's' && SHAPE_SHORTCUT.ellipse === 'o')

// Old 5 subtypes (including the straight line tool) remain valid and compatible.
for (const old of ['rect', 'roundRect', 'ellipse', 'diamond', 'line']) {
  check(`old subtype ${old} is still known`, isShapeTool(old) && SHAPE_KINDS.includes(old as never) && !!SHAPE_LABEL[old as keyof typeof SHAPE_LABEL])
  const created = createShapeNode(old as never, 10, 20, 3)
  check(`old subtype ${old} creates a shape node with the subtype`, created.type === 'shape' && created.subtype === old)
}
check('line is kept as the legacy tool but is not one of the 25 panel cells',
  isShapeTool('line') && !isShapeId('line') && !(SHAPE_IDS as string[]).includes('line') && shapeDef('line').width === 200 && shapeDef('line').height === 0)
check('every panel shape default is 120×80 (A-1)',
  SHAPE_IDS.every((id) => SHAPE_DEFAULTS[id as keyof typeof SHAPE_DEFAULTS].width === 120
    && SHAPE_DEFAULTS[id as keyof typeof SHAPE_DEFAULTS].height === 80
    && shapeDef(id).width === 120 && shapeDef(id).height === 80))

// The default outline of the 25 panel shapes and the legacy line is black; the default
// fill and stroke width keep their previous values.
check('SHAPE_IDS lists the 25 panel shapes', SHAPE_IDS.length === 25, SHAPE_IDS.length)
for (const kind of SHAPE_KINDS) {
  const created = createShapeNode(kind, 0, 0, 1)
  check(`${kind}: default stroke is black`, created.style.stroke === '#000000', created.style.stroke)
  check(`${kind}: default fill is unchanged`,
    created.style.fill === SHAPE_DEFAULTS[kind].fill && created.style.fill === shapeDef(kind).fill,
    { created: created.style.fill, expected: SHAPE_DEFAULTS[kind].fill })
  check(`${kind}: default stroke width is 2`, created.style.strokeWidth === 2, created.style.strokeWidth)
}
check('shape default fills stay e8f0fe / ffffff and the line stays transparent',
  createShapeNode('roundRect', 0, 0, 1).style.fill === '#e8f0fe'
  && createShapeNode('rect', 0, 0, 1).style.fill === '#ffffff'
  && createShapeNode('line', 0, 0, 1).style.fill === 'transparent')

function segmentDistance(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y)
  const t = Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t))
}
function distanceToOutline(point: { x: number; y: number }, outline: { x: number; y: number }[]): number {
  let best = Infinity
  for (let i = 0; i < outline.length; i += 1) {
    best = Math.min(best, segmentDistance(point, outline[i], outline[(i + 1) % outline.length]))
  }
  return best
}

for (const id of SHAPE_IDS) {
  const geometry = shapeGeometry(id, 120, 80)
  check(`${id}: has a closed outline of at least 3 points`, geometry.outline.length >= 3, geometry.outline.length)
  const finite = geometry.outline.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
  check(`${id}: outline points are finite`, finite)
  const xs = geometry.outline.map((point) => point.x)
  const ys = geometry.outline.map((point) => point.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  check(`${id}: outline fits the box`, minX >= -1e-6 && minY >= -1e-6 && maxX <= 120 + 1e-6 && maxY <= 80 + 1e-6,
    { minX, minY, maxX, maxY })
  check(`${id}: outline spans most of the box`, maxX - minX >= 48 && maxY - minY >= 40, { width: maxX - minX, height: maxY - minY })
  const svg = shapeSvgPath(id, 3, 3, 18, 18)
  check(`${id}: has a valid panel icon path`, svg.startsWith('M') && svg.includes('Z') && !svg.includes('NaN'), svg.slice(0, 60))

  // A connector end aimed in each direction lands on the shape's outline, not the centre.
  const box: BoardBox = { x: 10, y: 20, width: 120, height: 80 }
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const outline = shapeOutlineInBox(id, box)
  for (const toward of [
    { x: center.x + 300, y: center.y },
    { x: center.x - 300, y: center.y },
    { x: center.x, y: center.y + 300 },
    { x: center.x, y: center.y - 300 },
    { x: center.x + 300, y: center.y + 300 },
  ]) {
    const hit = boxEdgePoint(box, toward, center, { type: 'shape', subtype: id })
    const distance = distanceToOutline(hit, outline)
    check(`${id}: connector end toward ${toward.x},${toward.y} sits on the outline`,
      distance <= 0.75 && Number.isFinite(hit.x) && Number.isFinite(hit.y)
      && hit.x >= box.x - 1e-6 && hit.y >= box.y - 1e-6 && hit.x <= box.x + box.width + 1e-6 && hit.y <= box.y + box.height + 1e-6,
      { hit, distance })
  }
}

// Serialization round-trip for all 25 shapes plus the legacy line: the subtype survives,
// as do the text, style and data fields.
for (const kind of SHAPE_KINDS) {
  const node = createShapeNode(kind, 12, 34, 7)
  node.text = '第一行\nsecond'
  node.style = { ...node.style, fill: '#abc123', stroke: '#111111', fontSize: 16 }
  node.data = { note: kind }
  const payload = nodeToPayload(node)
  const back = nodeFromServer({
    id: 99, parentId: payload.parentId, type: payload.type, subtype: payload.subtype,
    x: payload.x, y: payload.y, width: payload.width, height: payload.height,
    rotation: payload.rotation, zIndex: payload.zIndex, text: payload.text,
    style: payload.style, data: payload.data,
  })
  check(`${kind}: serialization keeps the subtype`, back.subtype === kind, back.subtype)
  check(`${kind}: serialization keeps the default size`, back.width === SHAPE_DEFAULTS[kind].width && back.height === SHAPE_DEFAULTS[kind].height)
  check(`${kind}: serialization keeps text/style/data`,
    back.text === node.text && back.style.fill === '#abc123' && back.data.note === kind)
}
check('shape text padding is 10 and the line has none',
  nodeTextPadding(createShapeNode('rect', 0, 0, 1)) === 10
  && nodeTextPadding(createShapeNode('star', 0, 0, 1)) === 10
  && nodeTextPadding(createShapeNode('line', 0, 0, 1)) === 0)

// F-32 drag-create geometry: click defaults (120×80, line 200×0) and dragged boxes.
check('click default box is 120×80 centred on the click',
  JSON.stringify(shapeDefaultBox('roundRect', { x: 300, y: 300 })) === JSON.stringify({ x: 240, y: 260, width: 120, height: 80 }),
  shapeDefaultBox('roundRect', { x: 300, y: 300 }))
check('click default line box is 200×0 horizontal, centred on the click',
  JSON.stringify(shapeDefaultBox('line', { x: 300, y: 300 })) === JSON.stringify({ x: 200, y: 300, width: 200, height: 0 }),
  shapeDefaultBox('line', { x: 300, y: 300 }))
const draggedBox = shapeCreateBox('ellipse', { x: 0, y: 0 }, { x: 100, y: 150, width: 150, height: 100 })
check('drag box keeps the dragged position and 150×100 size',
  draggedBox.x === 100 && draggedBox.y === 150 && draggedBox.width === 150 && draggedBox.height === 100, draggedBox)
check('a 150×100 dragged box stays 150×100 for every panel shape',
  SHAPE_IDS.every((id) => {
    const created = shapeCreateBox(id, { x: 0, y: 0 }, { x: 20, y: 30, width: 150, height: 100 })
    return created.x === 20 && created.y === 30 && created.width === 150 && created.height === 100
  }))
check('≤3px movement is a click, more is a drag (screen scale applied)',
  !isShapeDrag({ x: 0, y: 0 }, { x: 3, y: 0 }, 1)
  && isShapeDrag({ x: 0, y: 0 }, { x: 3.1, y: 0 }, 1)
  && !isShapeDrag({ x: 0, y: 0 }, { x: 1.4, y: 0 }, 2)
  && isShapeDrag({ x: 0, y: 0 }, { x: 1.6, y: 0 }, 2))


// ---------------------------------------------------------------------------------------
// E3a (F-33/F-34/F-35/F-36/F-37): connector routes, caps, line styles, labels, legacy maps.
// ---------------------------------------------------------------------------------------
{
  const near = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) <= tolerance
  const node = (style: Record<string, unknown>, from = { x: 0, y: 0 }, to = { x: 200, y: 0 }, data: Record<string, unknown> = {}) => ({
    x: 0, y: 0, width: 200, height: 0, style: style as never, data: { from, to, ...data },
  })

  // Four routes.
  const straight = connectorPath(node({ lineShape: 'straight' }))
  check('straight route has two points', straight.length === 2, straight)
  const polyline = connectorPath(node({ lineShape: 'polyline' }))
  const legacyElbow = connectorPath(node({ lineShape: 'elbow' }))
  check('legacy elbow renders exactly like polyline',
    legacyElbow.length === polyline.length && legacyElbow.every((point, index) => near(point.x, polyline[index].x) && near(point.y, polyline[index].y)),
    { polyline: polyline.length, elbow: legacyElbow.length })
  check('polyline route is a smoothed sampled curve', polyline.length === CONNECTOR_CURVE_STEPS + 1, polyline.length)
  const rightAngle = connectorPath(node({ lineShape: 'rightAngle' }, { x: 0, y: 0 }, { x: 200, y: 100 }))
  check('rightAngle route has sharp orthogonal corners', rightAngle.length >= 3 && rightAngle.length <= 4, rightAngle)
  for (let index = 1; index < rightAngle.length; index += 1) {
    const a = rightAngle[index - 1], b = rightAngle[index]
    check(`rightAngle segment ${index} is horizontal or vertical`, near(a.x, b.x) || near(a.y, b.y), { a, b })
  }
  pointNear(rightAngle[0], { x: 0, y: 0 }, 'rightAngle starts at from')
  pointNear(rightAngle[rightAngle.length - 1], { x: 200, y: 100 }, 'rightAngle ends at to')
  const curve = connectorPath(node({ lineShape: 'curve' }, { x: 0, y: 0 }, { x: 200, y: 100 }))
  check('curve route is a sampled cubic Bezier', curve.length === CONNECTOR_BEZIER_STEPS + 1, curve.length)
  pointNear(curve[0], { x: 0, y: 0 }, 'curve starts at from')
  pointNear(curve[curve.length - 1], { x: 200, y: 100 }, 'curve ends at to')
  check('curve route differs from the polyline route in the middle',
    JSON.stringify(curve[Math.floor(curve.length / 2)]) !== JSON.stringify(connectorPath(node({ lineShape: 'polyline' }, { x: 0, y: 0 }, { x: 200, y: 100 }))[Math.floor(CONNECTOR_CURVE_STEPS / 2)]))
  check('connectorRoutePoints returns the same route as connectorPath',
    JSON.stringify(connectorRoutePoints('rightAngle', { x: 0, y: 0 }, { x: 200, y: 100 })) === JSON.stringify(rightAngle))
  check('legacy elbow route is read as polyline', connectorLineShape(node({ lineShape: 'elbow' })) === 'polyline')
  check('new curve route is read as curve', connectorLineShape(node({ lineShape: 'curve' })) === 'curve')

  // Caps: seven styles, legacy arrow mapping and new keys precedence.
  check('there are seven cap styles in the PRD order',
    CONNECTOR_CAPS.map((item) => item.id).join(',') === 'none,arrow,filledArrow,hollowTriangle,diamond,hollowCircle,filledCircle')
  check('old arrow none maps to both ends none', connectorCaps(node({ arrow: 'none' })).start === 'none' && connectorCaps(node({ arrow: 'none' })).end === 'none')
  check('old arrow end maps to none + filledArrow', connectorCaps(node({ arrow: 'end' })).start === 'none' && connectorCaps(node({ arrow: 'end' })).end === 'filledArrow')
  check('old arrow both maps to filledArrow on both ends', connectorCaps(node({ arrow: 'both' })).start === 'filledArrow' && connectorCaps(node({ arrow: 'both' })).end === 'filledArrow')
  check('default connector caps are none + filledArrow', connectorCaps(node({})).start === 'none' && connectorCaps(node({})).end === 'filledArrow')
  check('new startCap/endCap override the legacy arrow', connectorCaps(node({ arrow: 'both', startCap: 'diamond', endCap: 'hollowCircle' })).start === 'diamond'
    && connectorCaps(node({ arrow: 'none', endCap: 'hollowTriangle' })).end === 'hollowTriangle')
  const capExpectations: Record<string, { cut: number; paths: number; closed: boolean; fill: string }> = {
    none: { cut: 0, paths: 0, closed: false, fill: 'none' },
    arrow: { cut: 0, paths: 1, closed: false, fill: 'none' },
    filledArrow: { cut: ARROW_LENGTH, paths: 1, closed: true, fill: 'color' },
    hollowTriangle: { cut: ARROW_LENGTH, paths: 1, closed: true, fill: 'white' },
    diamond: { cut: 12, paths: 1, closed: true, fill: 'color' },
    hollowCircle: { cut: 4.5, paths: 1, closed: true, fill: 'white' },
    filledCircle: { cut: 4.5, paths: 1, closed: true, fill: 'color' },
  }
  for (const item of CONNECTOR_CAPS) {
    const geometry = connectorCapGeometry(item.id, 'to', { x: 100, y: 50 }, { x: 1, y: 0 })
    const expected = capExpectations[item.id]
    check(`cap ${item.id}: line cut`, near(geometry.lineCut, expected.cut), geometry.lineCut)
    check(`cap ${item.id}: path count`, geometry.paths.length === expected.paths, geometry.paths.length)
    for (const path of geometry.paths) {
      check(`cap ${item.id}: closed/fill`, path.closed === expected.closed && path.fill === expected.fill, path)
      check(`cap ${item.id}: points are finite`, path.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)))
    }
  }
  const newConnector = createConnectorNode({ x: 0, y: 0 }, { x: 200, y: 0 }, 1)
  check('a new connector defaults to straight, solid, none + filledArrow',
    newConnector.style.lineShape === 'straight' && newConnector.style.lineStyle === 'solid'
    && newConnector.style.startCap === 'none' && newConnector.style.endCap === 'filledArrow')
  const polyConnector = createConnectorNode({ x: 0, y: 0 }, { x: 200, y: 0 }, 1, { lineShape: 'polyline' })
  check('createConnectorNode accepts the route option', polyConnector.style.lineShape === 'polyline')
  for (const cap of ['filledArrow', 'hollowTriangle', 'diamond', 'hollowCircle', 'filledCircle'] as const) {
    const geometry = connectorGeometry(node({ startCap: 'none', endCap: cap }))
    const full = connectorPath(node({ startCap: 'none', endCap: cap }))
    check(`cap ${cap}: the line is cut under the cap`,
      full.length >= 2 && geometry.stroke.length > 0 && geometry.stroke[geometry.stroke.length - 1].x < 200 - 1, geometry.stroke.at(-1))
    check(`cap ${cap}: one cap shape at the end`, geometry.caps.length === 1 && geometry.caps[0].end === 'to')
  }
  const openArrow = connectorGeometry(node({ endCap: 'arrow' }))
  check('open arrow cap does not cut the line', openArrow.stroke.length === connectorPath(node({ endCap: 'arrow' })).length)

  // A selected connector is drawn in an untranslated overlay: its caps must use the same
  // board-world points as the object group's origin + local points.
  const selectedGeometry = connectorGeometry(
    node({ lineShape: 'straight', startCap: 'filledArrow', endCap: 'filledArrow' }, { x: 140, y: 90 }, { x: 380, y: 260 }),
  )
  const selectedEnds = selectedGeometry.caps.map((cap) => cap.end)
  check('regression fixture has filled arrows at both ends and a non-zero origin',
    selectedGeometry.origin.x !== 0 && selectedGeometry.origin.y !== 0
    && selectedEnds.includes('from') && selectedEnds.includes('to'),
    { origin: selectedGeometry.origin, ends: selectedEnds })
  for (const cap of selectedGeometry.caps) {
    for (const path of cap.paths) {
      const world = connectorCapPointsInSpace(path, selectedGeometry.origin, 'world')
      const local = connectorCapPointsInSpace(path, selectedGeometry.origin, 'local')
      const expectedWorld = path.points.flatMap((point) => [point.x, point.y])
      check(`${cap.end} selected filledArrow uses original world coordinates`,
        JSON.stringify(world) === JSON.stringify(expectedWorld), { world, expectedWorld })
      check(`${cap.end} object local coordinates become the same world points after origin translation`,
        local.every((value, index) => near(value + (index % 2 === 0 ? selectedGeometry.origin.x : selectedGeometry.origin.y), world[index])),
        { origin: selectedGeometry.origin, local, world })
    }
  }
  const stageSource = readFileSync(new URL('./BoardStage.vue', import.meta.url), 'utf8')
  const selectionHeadsStart = stageSource.indexOf('function connectorSelectionHeadConfigs(')
  const selectionHeadsEnd = stageSource.indexOf('\nfunction ', selectionHeadsStart + 10)
  const selectionHeadsBody = stageSource.slice(selectionHeadsStart, selectionHeadsEnd > 0 ? selectionHeadsEnd : undefined)
  check('selected connector caps render in world coordinates while object caps stay local',
    stageSource.includes('<VLine v-for="cap in connectorCapConfigs(node)"')
    && selectionHeadsBody.includes("connectorCapConfigs(n, '#3370ff', 'world')"),
    selectionHeadsBody)

  // Line styles and widths.
  check('line style defaults to solid', connectorLineStyle(node({})) === 'solid')
  check('legacy dash:true is read as dashed', connectorLineStyle(node({ dash: true })) === 'dashed')
  check('new lineStyle wins over legacy dash', connectorLineStyle(node({ dash: true, lineStyle: 'dotted' })) === 'dotted')
  check('connectorDash is true for dashed and dotted', connectorDash(node({ dash: true })) && connectorDash(node({ lineStyle: 'dotted' })) && !connectorDash(node({})))
  check('dash arrays: solid [], dashed [8,6], dotted [2,4]',
    connectorDashArray(node({})).length === 0 && connectorDashArray(node({ lineStyle: 'dashed' })).join(',') === '8,6'
    && connectorDashArray(node({ lineStyle: 'dotted' })).join(',') === '2,4')
  check('old strokeWidth values are kept', connectorStrokePath(node({ strokeWidth: 6 })).length >= 2)

  // Labels: text, style, midpoint, box and visual bounds.
  const labelNode = node({ labelColor: '#d25d5a', labelFontSize: 18, labelBold: true, labelAlign: 'right' },
    { x: 0, y: 0 }, { x: 200, y: 0 }, { label: '你好\nab' })
  check('label text reads data.label', connectorLabelText(labelNode) === '你好\nab')
  const labelStyle = connectorLabelStyle(labelNode)
  check('label style reads the style keys and defaults',
    labelStyle.color === '#d25d5a' && labelStyle.fontSize === 18 && labelStyle.bold === true && labelStyle.align === 'right'
    && connectorLabelStyle(node({})).color === '#1f2329' && connectorLabelStyle(node({})).fontSize === 12
    && connectorLabelStyle(node({})).bold === false && connectorLabelStyle(node({})).align === 'center')
  check('label font size ladder is 12..96 (8 steps)', CONNECTOR_LABEL_FONT_SIZES.join(',') === '12,14,18,24,36,48,72,96')
  check('empty or whitespace label has no layout',
    connectorLabelLayout(node({}, { x: 0, y: 0 }, { x: 200, y: 0 }, { label: '' })) === null
    && connectorLabelLayout(node({}, { x: 0, y: 0 }, { x: 200, y: 0 }, { label: '   ' })) === null)
  const layout = connectorLabelLayout(labelNode)!
  pointNear(layout.midpoint, { x: 100, y: 0 }, 'label midpoint is the middle of the path')
  check('label box is centred on the midpoint', near(layout.box.x + layout.box.width / 2, 100) && near(layout.box.y + layout.box.height / 2, 0), layout.box)
  check('label box has two lines and padding', near(layout.height, 2 * 18 * CONNECTOR_LABEL_LINE_HEIGHT + 6), layout.height)
  check('label width fits the widest line with padding', layout.width >= estimateTextWidth('你好', 18, true) + 12, layout.width)
  check('bold text is measured wider than normal', estimateTextWidth('ab', 14, true) > estimateTextWidth('ab', 14, false))
  check('CJK glyphs are measured wider than ASCII', estimateTextWidth('汉', 14) > estimateTextWidth('a', 14))
  const movedMid = connectorMidpoint(node({}, { x: 0, y: 0 }, { x: 300, y: 0 }))
  pointNear(movedMid, { x: 150, y: 0 }, 'label midpoint follows the endpoints')
  const visual = connectorVisualBounds(labelNode)
  check('connector visual bounds include the label box', visual.height >= layout.height && visual.x <= layout.box.x && visual.y <= layout.box.y,
    { visual, layoutBox: layout.box })
}

// ---------------------------------------------------------------------------------------
// E3b (F-38/F-39/F-40): connection points, port routing, insert-shape plans and quick create.
// ---------------------------------------------------------------------------------------
{
  const target = { x: 100, y: 200, width: 200, height: 100, rotation: 0, type: 'shape' as const, subtype: 'roundRect', data: {} }
  const points = connectorPortPoints(target)
  check('four connection points are shown in top/right/bottom/left order',
    points.length === 4 && points.map((item) => item.port).join(',') === 'top,right,bottom,left', points)
  pointNear(points[0].point, { x: 200, y: 200 }, 'top connection point is the top edge midpoint')
  pointNear(points[1].point, { x: 300, y: 250 }, 'right connection point is the right edge midpoint')
  pointNear(points[2].point, { x: 200, y: 300 }, 'bottom connection point is the bottom edge midpoint')
  pointNear(points[3].point, { x: 100, y: 250 }, 'left connection point is the left edge midpoint')
  pointNear(portPointOn(target, 'right'), { x: 300, y: 250 }, 'portPointOn matches the right port')
  pointNear(connectorPortDirection('right', 90), { x: 0, y: 1 }, 'a rotated object turns its port direction')
  pointNear(portPointOn({ ...target, rotation: 90 }, 'right'), { x: 200, y: 350 }, 'a rotated port midpoint rotates with the object')
  check('nearestPortToPoint picks the nearest side midpoint',
    nearestPortToPoint(target, { x: 90, y: 240 }) === 'left' && nearestPortToPoint(target, { x: 210, y: 310 }) === 'bottom')
  check('port anchors are the side midpoints',
    JSON.stringify(connectorPortAnchor('top')) === JSON.stringify({ u: 0.5, v: 0 })
    && JSON.stringify(connectorPortAnchor('right')) === JSON.stringify({ u: 1, v: 0.5 }))
  check('opposite ports and the port list', oppositeConnectorPort('left') === 'right' && CONNECTOR_PORTS.length === 4)
  check('connectorPortOf reads an explicit port and rejects unknown values',
    connectorPortOf({ data: { fromPort: 'top' } }, 'from') === 'top' && connectorPortOf({ data: { fromPort: 'middle' } }, 'from') === null)
}

{
  const a = createShapeNode('roundRect', 100, 100, 1)
  a.localId = 'a'
  a.serverId = 11
  a.width = 120
  a.height = 80
  const b = createShapeNode('rect', 500, 100, 2)
  b.localId = 'b'
  b.serverId = 12
  b.width = 120
  b.height = 80
  const line = createConnectorNode({ x: 0, y: 0 }, { x: 10, y: 0 }, 3)
  line.localId = 'c'
  const text = createTextNode(100, 400, 4)
  text.localId = 't'
  check('shapes, text and notes are connectable; the drawn line, connectors and groups are not',
    isConnectableTarget(a) && isConnectableTarget(text) && isConnectableTarget({ type: 'sticky', subtype: 'note' })
    && isConnectableTarget({ type: 'table', subtype: 'table' })
    && !isConnectableTarget({ type: 'shape', subtype: 'line' }) && !isConnectableTarget(line) && !isConnectableTarget({ type: 'group', subtype: 'group' }))
  // B is 500..620 / 100..180; its right port is (620, 140).
  const snapNear = snapPortAt([a, b, line], { x: 628, y: 142 }, 1)
  check('a pointer near the right port snaps to B right', !!snapNear && snapNear.target.localId === 'b' && snapNear.port === 'right', snapNear)
  pointNear(snapNear!.point, { x: 620, y: 140 }, 'the snap returns the port point (the blue ring centre)')
  const snapInside = snapPortAt([a, b], { x: 560, y: 115 }, 1)
  check('a pointer inside B snaps to its nearest port (top)', !!snapInside && snapInside.target.localId === 'b' && snapInside.port === 'top', snapInside)
  check('far from every object no port snaps', snapPortAt([a, b], { x: 0, y: 0 }, 1) === null)
  check('the start object is excluded while drawing from it', snapPortAt([a, b], { x: 160, y: 100 }, 1, { excludeLocalId: 'a' }) === null)
  check('the nearest object wins over a farther one', snapPortAt([a, b], { x: 495, y: 140 }, 1)?.target.localId === 'b')
  // Zoomed out: 18 CSS px covers more world units, so a point 30 world units away at 0.5x still snaps.
  check('the snap radius is in screen pixels', snapPortAt([a, b], { x: 650, y: 140 }, 0.5)?.port === 'right'
    && snapPortAt([a, b], { x: 650, y: 140 }, 1) === null)
  // Rotated object: right port turns to (560, 240)? centre (560,140), right vector (60,0) -> (0,60) => (560,200).
  const rotated = { ...a, localId: 'r', x: 500, y: 100, rotation: 90 }
  const rotatedSnap = snapPortAt([rotated], { x: 560, y: 206 }, 1)
  check('a rotated object snaps to its rotated connection point', !!rotatedSnap && rotatedSnap.port === 'right', rotatedSnap)
  pointNear(rotatedSnap!.point, { x: 560, y: 200 }, 'the rotated right port sits at the rotated edge midpoint')
  check('hover finds the topmost connectable object under the pointer',
    hoverConnectableAt([a, { ...b, zIndex: 5 }, line], { x: 560, y: 140 })?.localId === 'b' && hoverConnectableAt([a], { x: 0, y: 0 }) === null)
}

{
  const from = { x: 200, y: 230 }
  const to = { x: 500, y: 230 }
  const make = (lineShape: 'straight' | 'polyline' | 'rightAngle' | 'curve') => {
    const node = createConnectorNode(from, to, 2, { lineShape })
    node.data = {
      ...node.data,
      fromPort: 'right', toPort: 'left',
      fromPortDir: { x: 1, y: 0 }, toPortDir: { x: -1, y: 0 },
    }
    return node
  }
  const straight = connectorPath(make('straight'))
  check('straight route stays a two-point line between the ports', straight.length === 2
    && straight[0].x === 200 && straight[1].x === 500)
  const right = connectorPath(make('rightAngle'))
  check('right-angle route starts and ends at the ports', near(right[0].x, 200) && near(right[right.length - 1].x, 500)
    && near(right[0].y, 230) && near(right[right.length - 1].y, 230), right)
  check('right-angle route leaves the right port outward (+x)', right[1].x > right[0].x && near(right[1].y, right[0].y), right.slice(0, 2))
  // An offset target makes the elbow visible: from (200,230) to (500,290).
  const offsetNode = make('rightAngle')
  offsetNode.data = { ...offsetNode.data, to: { x: 500, y: 290 } }
  const offsetRight = connectorPath(offsetNode)
  let orthogonal = true
  for (let i = 1; i < offsetRight.length; i += 1) {
    const dx = Math.abs(offsetRight[i].x - offsetRight[i - 1].x)
    const dy = Math.abs(offsetRight[i].y - offsetRight[i - 1].y)
    if (dx > 1e-6 && dy > 1e-6) orthogonal = false
  }
  check('right-angle route has only orthogonal segments', orthogonal && offsetRight.length >= 4, offsetRight)
  check('right-angle route leaves the right port outward (+x)', offsetRight[1].x > offsetRight[0].x && near(offsetRight[1].y, offsetRight[0].y), offsetRight.slice(0, 2))
  const beforeEnd = offsetRight[offsetRight.length - 2]
  check('right-angle route arrives at the left port from the left', beforeEnd.x <= 500 && near(beforeEnd.y, 290)
    && offsetRight[offsetRight.length - 1].x - beforeEnd.x > 0, offsetRight.slice(-2))
  const smooth = connectorPath(make('polyline'))
  check('polyline route starts and ends at the ports', smooth.length >= 2
    && near(smooth[0].x, 200) && near(smooth[smooth.length - 1].x, 500), smooth.length)
  check('polyline route leaves the right port along +x and arrives along +x',
    smooth[1].x >= smooth[0].x - 1e-9 && near(smooth[1].y, smooth[0].y)
    && smooth[smooth.length - 1].x >= smooth[smooth.length - 2].x - 1e-9 && near(smooth[smooth.length - 1].y, smooth[smooth.length - 2].y))
  const offsetPolyline = make('polyline')
  offsetPolyline.data = { ...offsetPolyline.data, to: { x: 500, y: 290 } }
  const smoothOffset = connectorPath(offsetPolyline)
  check('polyline route is a densely sampled smooth path between the ports', smoothOffset.length > 4, smoothOffset.length)
  let hasCurved = false
  for (let i = 1; i < smoothOffset.length; i += 1) {
    if (Math.abs(smoothOffset[i].x - smoothOffset[i - 1].x) > 1e-4 && Math.abs(smoothOffset[i].y - smoothOffset[i - 1].y) > 1e-4) hasCurved = true
  }
  check('polyline route has rounded corners', hasCurved)
  const curve = connectorPath(make('curve'))
  check('curve route is a sampled cubic starting and ending at the ports', curve.length === CONNECTOR_BEZIER_STEPS + 1
    && near(curve[0].x, 200) && near(curve[curve.length - 1].x, 500))
  check('curve route leaves the right port along +x and arrives along +x',
    curve[1].x > curve[0].x && curve[curve.length - 1].x > curve[curve.length - 2].x)
  // A port turn: A right port (200,330) to B top port (550,200). The route must leave +x and
  // arrive downward into the top port (outward direction is up, so the line comes from above).
  const turnFrom = { x: 200, y: 330 }
  const turnTo = { x: 550, y: 200 }
  const turnRight = connectorPortRoutePoints('rightAngle', turnFrom, turnTo, { x: 1, y: 0 }, { x: 0, y: -1 })
  let turnOrthogonal = true
  for (let i = 1; i < turnRight.length; i += 1) {
    const dx = Math.abs(turnRight[i].x - turnRight[i - 1].x)
    const dy = Math.abs(turnRight[i].y - turnRight[i - 1].y)
    if (dx > 1e-6 && dy > 1e-6) turnOrthogonal = false
  }
  check('mixed horizontal/vertical port route is orthogonal', turnOrthogonal, turnRight)
  check('mixed port route leaves +x and reaches the top port from above',
    turnRight[1].x > turnRight[0].x && near(turnRight[1].y, turnRight[0].y)
    && near(turnRight[turnRight.length - 2].x, turnTo.x)
    && turnRight[turnRight.length - 1].y > turnRight[turnRight.length - 2].y, turnRight)
  // Same direction (both ports face right): the route goes out past both stubs and comes back.
  const sameDir = connectorPortOrthogonalPoints({ x: 100, y: 100 }, { x: 400, y: 200 }, { x: 1, y: 0 }, { x: 1, y: 0 })
  let sameOrthogonal = true
  for (let i = 1; i < sameDir.length; i += 1) {
    const dx = Math.abs(sameDir[i].x - sameDir[i - 1].x)
    const dy = Math.abs(sameDir[i].y - sameDir[i - 1].y)
    if (dx > 1e-6 && dy > 1e-6) sameOrthogonal = false
  }
  check('same-direction ports still give an orthogonal route', sameOrthogonal, sameDir)
  check('connectorRoutePoints takes port directions as the 5th argument',
    JSON.stringify(connectorRoutePoints('rightAngle', turnFrom, turnTo, undefined, { from: { x: 1, y: 0 }, to: { x: 0, y: -1 } }))
    === JSON.stringify(turnRight))
  check('connectorRoundCorners keeps the endpoints', (() => {
    const rounded = connectorRoundCorners([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }])
    return rounded.length > 3 && near(rounded[0].x, 0) && near(rounded[rounded.length - 1].y, 100)
  })())
  // Legacy rows without ports keep the old route exactly.
  const legacy = createConnectorNode({ x: 0, y: 0 }, { x: 200, y: 100 }, 1, { lineShape: 'polyline' })
  check('old connector rows without ports keep the legacy polyline route',
    JSON.stringify(connectorPath(legacy)) === JSON.stringify(connectorCurvePoints({ x: 0, y: 0 }, connectorAutoBend({ x: 0, y: 0 }, { x: 200, y: 100 }), { x: 200, y: 100 })))
  // Legacy u,v anchors still resolve on the object's geometry (compatibility).
  const legacyAnchor = { u: 1, v: 0.5 }
  pointNear(anchorPointOn({ x: 400, y: 500, width: 200, height: 100, rotation: 0, type: 'shape' as const, subtype: 'rect', data: {} }, legacyAnchor),
    { x: 600, y: 550 }, 'old u,v anchor still follows the object')
}

{
  const shape = createShapeNode('roundRect', 100, 100, 1)
  shape.style = { ...shape.style, fill: '#ffeeaa', stroke: '#334455' }
  shape.text = '保持'
  const text = createTextNode(100, 300, 2)
  const sticky = createStickyNode(100, 500, 3)
  const line = createShapeNode('line', 100, 700, 4)
  const locked = { ...shape, localId: 'locked', data: { locked: true } }
  check('quick create is for closed shapes, text and notes only',
    canQuickCreate(shape) && canQuickCreate(text) && canQuickCreate(sticky)
    && !canQuickCreate(line) && !canQuickCreate({ ...shape, type: 'connector' }) && !canQuickCreate(locked)
    && !canQuickCreate({ ...shape, parentId: 3 }))
  check('quick create dot style constants match the PRD (10px diameter, 20px offset, 120 gap, 40 stack gap)',
    QUICK_CREATE_DOT_RADIUS === 5 && QUICK_CREATE_DOT_OFFSET === 20
    && QUICK_CREATE_GAP === 120 && QUICK_CREATE_STACK_GAP === 40 && QUICK_CREATE_MAX_STACK === 50)
  const dots = quickCreateDotsFor(shape, 1)
  check('four quick create dots sit outside the four side midpoints', dots.length === 4)
  const right = dots.find((dot) => dot.direction === 'right')!
  const left = dots.find((dot) => dot.direction === 'left')!
  const top = dots.find((dot) => dot.direction === 'top')!
  const bottom = dots.find((dot) => dot.direction === 'bottom')!
  pointNear(right, { x: 220 + 20, y: 140 }, 'right dot is 20px outside the right side midpoint')
  pointNear(left, { x: 100 - 20, y: 140 }, 'left dot is 20px outside the left side midpoint')
  pointNear(top, { x: 160, y: 100 - 20 }, 'top dot is 20px outside the top side midpoint')
  pointNear(bottom, { x: 160, y: 180 + 20 }, 'bottom dot is 20px outside the bottom side midpoint')
  // Screen-fixed: at 2x zoom the dot is half as far in world units.
  pointNear(quickCreateDotPoint(shape, 'right', 2), { x: 220 + 10, y: 140 }, 'quick create dots are fixed in screen pixels')
  check('quick create dot hit picks the direction under the pointer',
    quickCreateDotAt(shape, { x: 238, y: 141 }, 1) === 'right'
    && quickCreateDotAt(shape, { x: 160, y: 83 }, 1) === 'top'
    && quickCreateDotAt(shape, { x: 160, y: 140 }, 1) === null)
  const rightNode = quickCreateNodeOf(shape, 'right', 10)
  check('quick create makes the same shape, size and style 120 units to the right',
    rightNode.type === 'shape' && rightNode.subtype === 'roundRect' && rightNode.width === 120 && rightNode.height === 80
    && rightNode.x === 340 && rightNode.y === 100 && rightNode.style.fill === '#ffeeaa' && rightNode.style.stroke === '#334455'
    && rightNode.zIndex === 10 && rightNode.localId !== shape.localId, rightNode)
  check('quick create copies the text/note type and leaves the new text empty',
    quickCreateNodeOf(text, 'bottom', 5).type === 'text' && quickCreateNodeOf(sticky, 'left', 5).type === 'sticky')
  const downNode = quickCreateNodeOf(shape, 'bottom', 10)
  check('quick create below leaves the same x and adds height + 120', downNode.x === 100 && downNode.y === 300, downNode)
  const leftNode = quickCreateNodeOf(shape, 'left', 10)
  check('quick create to the left is 120 units away on the left', leftNode.x === 100 - 120 - 120 && leftNode.y === 100, leftNode)
  const upNode = quickCreateNodeOf(shape, 'top', 10)
  check('quick create above leaves the same x and adds height + 120 upward', upNode.x === 100 && upNode.y === 100 - 80 - 120, upNode)
  const plan = planQuickCreate({ original: shape, direction: 'right', zIndex: 10, originalRow: 7 })!
  check('quick create plan inserts the new object then the connector in one batch',
    plan.ops.length === 2 && plan.ops[0].type === 'insert' && plan.ops[1].type === 'insert', plan.ops.map((op) => op.type))
  const cData = plan.connector.data as Record<string, any>
  check('the quick create connector is a polyline with a filled end arrow',
    plan.connector.style.lineShape === 'polyline' && plan.connector.style.startCap === 'none' && plan.connector.style.endCap === 'filledArrow')
  check('the quick create connector attaches both ends at the facing ports',
    cData.fromNodeId === 7 && cData.toNodeId === plan.node.tempId
    && cData.fromPort === 'right' && cData.toPort === 'left'
    && cData.fromPortDir.x === 1 && cData.fromPortDir.y === 0
    && cData.toPortDir.x === -1 && cData.toPortDir.y === 0
    && JSON.stringify(cData.fromAnchor) === JSON.stringify({ u: 1, v: 0.5 })
    && JSON.stringify(cData.toAnchor) === JSON.stringify({ u: 0, v: 0.5 }), cData)
  pointNear(cData.from, { x: 220, y: 140 }, 'quick create connector starts at the original right port')
  pointNear(cData.to, { x: 340, y: 140 }, 'quick create connector ends at the new object left port')
  // Unsaved original: the link waits for the original's row instead of naming a stray client id.
  const pendingPlan = planQuickCreate({ original: shape, direction: 'right', zIndex: 10, originalRow: -5 })!
  check('an unsaved original links through a waiting updateData', pendingPlan.ops.length === 3
    && pendingPlan.ops[2].type === 'updateData' && (pendingPlan.ops[2].payload.data as { fromNodeId?: number }).fromNodeId === -5
    && (pendingPlan.connector.data as { fromNodeId?: number | null }).fromNodeId === null)
  pointNear((pendingPlan.connector.data as Record<string, any>).to, { x: 340, y: 140 },
    'the waiting link ends on the new object left port 120 units away')
}

// E10 (Feishu parity): main gap 120, symmetric anti-overlap stacking in steps of the new
// object's perpendicular size + 40, AABB avoidance of every existing object.
{
  const shape = createShapeNode('roundRect', 100, 100, 1) // 100..220 x 100..180 (120x80)
  // The main gap is 120 regardless of the object's size.
  const small = { ...createShapeNode('rect', 0, 0, 1), width: 80, height: 50 }
  const smallRight = quickCreateNodeOf(small, 'right', 2)
  const smallBottom = quickCreateNodeOf(small, 'bottom', 2)
  check('main gap is 120 for other shapes too (80x50)',
    smallRight.x === 200 && smallRight.y === 0 && smallBottom.x === 0 && smallBottom.y === 170,
    { right: [smallRight.x, smallRight.y], bottom: [smallBottom.x, smallBottom.y] })
  // Right: same y first, then above (negative y), then below (positive y), step 80+40=120.
  const right1 = quickCreateNodeOf(shape, 'right', 10, [shape])
  const right2 = quickCreateNodeOf(shape, 'right', 11, [shape, right1])
  const right3 = quickCreateNodeOf(shape, 'right', 12, [shape, right1, right2])
  check('stack right: first at main position 120 away', right1.x === 340 && right1.y === 100, [right1.x, right1.y])
  check('stack right: second above the first at the same x, 40 gap', right2.x === 340 && right2.y === -20, [right2.x, right2.y])
  check('stack right: third below the first at the same x, 40 gap', right3.x === 340 && right3.y === 220, [right3.x, right3.y])
  check('stack right: center step is height + 40', right1.y - right2.y === 120 && right3.y - right1.y === 120)
  const boxesRight = [shape, right1, right2, right3].map((node) => nodeBounds(node))
  check('stack right: the four boxes do not overlap and keep 40-unit gaps',
    !quickCreateBoxesOverlap(boxesRight[1], boxesRight[2]) && !quickCreateBoxesOverlap(boxesRight[1], boxesRight[3])
    && boxesRight[1].y - (boxesRight[2].y + boxesRight[2].height) === 40
    && boxesRight[3].y - (boxesRight[1].y + boxesRight[1].height) === 40)

  // Left: same vertical stack (y axis), first above then below.
  const left1 = quickCreateNodeOf(shape, 'left', 10, [shape])
  const left2 = quickCreateNodeOf(shape, 'left', 11, [shape, left1])
  const left3 = quickCreateNodeOf(shape, 'left', 12, [shape, left1, left2])
  check('stack left: main, above, below on the y axis with 40 gaps',
    left1.x === -140 && left1.y === 100 && left2.x === -140 && left2.y === -20 && left3.x === -140 && left3.y === 220,
    [[left1.x, left1.y], [left2.x, left2.y], [left3.x, left3.y]])

  // Top: stack on the x axis (left first, then right), step width 120+40=160.
  const top1 = quickCreateNodeOf(shape, 'top', 10, [shape])
  const top2 = quickCreateNodeOf(shape, 'top', 11, [shape, top1])
  const top3 = quickCreateNodeOf(shape, 'top', 12, [shape, top1, top2])
  check('stack top: main, left, right on the x axis with step width + 40',
    top1.x === 100 && top1.y === -100 && top2.x === -60 && top2.y === -100 && top3.x === 260 && top3.y === -100,
    [[top1.x, top1.y], [top2.x, top2.y], [top3.x, top3.y]])
  const topBoxes = [top1, top2, top3].map((node) => nodeBounds(node))
  check('stack top: 40-unit gaps between the three boxes',
    topBoxes[0].x - (topBoxes[1].x + topBoxes[1].width) === 40
    && topBoxes[2].x - (topBoxes[0].x + topBoxes[0].width) === 40
    && !quickCreateBoxesOverlap(topBoxes[0], topBoxes[1]) && !quickCreateBoxesOverlap(topBoxes[0], topBoxes[2]))

  // Bottom: stack on the x axis too.
  const bottom1 = quickCreateNodeOf(shape, 'bottom', 10, [shape])
  const bottom2 = quickCreateNodeOf(shape, 'bottom', 11, [shape, bottom1])
  const bottom3 = quickCreateNodeOf(shape, 'bottom', 12, [shape, bottom1, bottom2])
  check('stack bottom: main, left, right on the x axis with step width + 40',
    bottom1.x === 100 && bottom1.y === 300 && bottom2.x === -60 && bottom2.y === 300 && bottom3.x === 260 && bottom3.y === 300,
    [[bottom1.x, bottom1.y], [bottom2.x, bottom2.y], [bottom3.x, bottom3.y]])

  // The main position occupied by an existing object: skip to the next free candidate.
  const blocker = createShapeNode('rect', 340, 100, 5)
  const avoid1 = quickCreateNodeOf(shape, 'right', 10, [shape, blocker])
  check('an existing object at the main position moves the new one to the first stack slot (above)',
    avoid1.x === 340 && avoid1.y === -20, [avoid1.x, avoid1.y])
  const blockerUp = createShapeNode('rect', 340, -20, 6)
  const avoid2 = quickCreateNodeOf(shape, 'right', 10, [shape, blocker, blockerUp])
  check('main and the first stack slot occupied: the new one goes to the opposite stack slot (below)',
    avoid2.x === 340 && avoid2.y === 220, [avoid2.x, avoid2.y])
  const blockerDown = createShapeNode('rect', 340, 220, 7)
  const avoid3 = quickCreateNodeOf(shape, 'right', 10, [shape, blocker, blockerUp, blockerDown])
  check('three candidates occupied: the new one continues outward to the second stack slot (-2)',
    avoid3.x === 340 && avoid3.y === -140, [avoid3.x, avoid3.y])

  // Shapes, text, notes and tables all block; connector lines and group rows do not.
  for (const kind of ['shape', 'text', 'sticky', 'table'] as const) {
    const node = kind === 'shape' ? createShapeNode('rect', 340, 100, 5)
      : kind === 'text' ? { ...createTextNode(340, 100, 5), width: 120, height: 80 }
        : kind === 'sticky' ? { ...createStickyNode(340, 100, 5), width: 120, height: 80 }
          : createTableNode(340, 100, 120, 80, 5)
    const placed = quickCreateNodeOf(shape, 'right', 10, [shape, node])
    check(`an existing ${kind} at the main position blocks it and the new object stacks`, placed.x === 340 && placed.y === -20, [placed.x, placed.y])
  }
  const connectorBlocker = createConnectorNode({ x: 340, y: 100 }, { x: 460, y: 180 }, 5)
  const groupBlocker = { ...createStickyNode(340, 100, 6), type: 'group' as const, subtype: 'group', width: 120, height: 80 }
  const notBlocked = quickCreateNodeOf(shape, 'right', 10, [shape, connectorBlocker, groupBlocker])
  check('connector lines and group rows do not block the main position', notBlocked.x === 340 && notBlocked.y === 100, [notBlocked.x, notBlocked.y])
  // A blocker touching the candidate edge does not intersect it; a 2-unit overlap does.
  const touching = createShapeNode('rect', 460, 100, 5)
  const touchPlaced = quickCreateNodeOf(shape, 'right', 10, [shape, touching])
  check('a box touching the candidate edge is not an overlap', touchPlaced.x === 340 && touchPlaced.y === 100, [touchPlaced.x, touchPlaced.y])
  const overlapping = createShapeNode('rect', 458, 100, 6)
  const overlapPlaced = quickCreateNodeOf(shape, 'right', 10, [shape, overlapping])
  check('a box overlapping the candidate is avoided', overlapPlaced.x === 340 && overlapPlaced.y === -20, [overlapPlaced.x, overlapPlaced.y])

  // Rotation: the main direction follows the rotated normal; the stack follows the rotated
  // perpendicular axis so the 40-unit gap holds for rotated boxes too.
  const rotated = { ...shape, rotation: 90 }
  const rot1 = quickCreateNodeOf(rotated, 'right', 10, [rotated])
  const rot2 = quickCreateNodeOf(rotated, 'right', 11, [rotated, rot1])
  check('rotated 90° shape: right dot puts the new shape 120 below (rotated normal)',
    near(rot1.x, 100, 1e-6) && near(rot1.y, 340, 1e-6) && rot1.rotation === 90, [rot1.x, rot1.y])
  check('rotated 90° shape: the second stack slot sits 40 gap along the rotated perpendicular',
    rot2.x === 220 && rot2.y === 340 && rot2.rotation === 90, [rot2.x, rot2.y])
  const rotBoxes = [rot1, rot2].map((node) => nodeBounds(node))
  check('rotated stacked boxes do not overlap and keep a 40-unit gap',
    !quickCreateBoxesOverlap(rotBoxes[0], rotBoxes[1])
    && near(rotBoxes[1].x - (rotBoxes[0].x + rotBoxes[0].width), 40, 1e-6), rotBoxes)
  const rotPlan = planQuickCreate({ original: rotated, direction: 'right', zIndex: 10, originalRow: 1, nodes: [rotated] })!
  const rotData = rotPlan.connector.data as Record<string, any>
  pointNear(rotData.from, { x: 160, y: 200 }, 'rotated quick create connector starts at the rotated right port')
  pointNear(rotData.to, { x: 160, y: 320 }, 'rotated quick create connector ends at the rotated left port 120 away')

  // Chain: extending from the new shape goes straight on at 120 per step.
  const chain2 = planQuickCreate({
    original: right1, direction: 'right', zIndex: 20, originalRow: 1, nodes: [shape, right1],
  })!
  check('chain quick create extends 120 units right from the new shape (no collision)',
    chain2.node.x === 580 && chain2.node.y === 100
    && !quickCreateBoxesOverlap(nodeBounds(right1), nodeBounds(chain2.node))
    && chain2.node.x - (right1.x + right1.width) === 120,
    { node: [chain2.node.x, chain2.node.y], from: right1 })
  const chainDown = planQuickCreate({
    original: right1, direction: 'bottom', zIndex: 22, originalRow: 1, nodes: [shape, right1],
  })!
  check('chain quick create extends 120 units below the new shape',
    chainDown.node.x === right1.x && chainDown.node.y === right1.y + right1.height + 120,
    [chainDown.node.x, chainDown.node.y])

  // More than 20 candidates: keep walking outward past the first 20 stack slots.
  const manyBlockers: BoardNode[] = [shape]
  for (let slot = 1; slot <= 10; slot += 1) {
    for (const sign of [-1, 1]) {
      manyBlockers.push(createShapeNode('rect', 340, 100 + sign * slot * 120, 5))
    }
  }
  manyBlockers.push(createShapeNode('rect', 340, 100, 5)) // main position (offset 0)
  const beyond20 = quickCreateNodeOf(shape, 'right', 10, manyBlockers)
  check('blocking 21 candidates keeps stacking outward to offset -11',
    beyond20.x === 340 && beyond20.y === 100 - 11 * 120, [beyond20.x, beyond20.y])

  // Beyond the stack limit: use the furthest candidate once, no loop.
  const allBlockers: BoardNode[] = [shape]
  const offsets = quickCreateStackOffsets()
  for (const offset of offsets) allBlockers.push(createShapeNode('rect', 340, 100 + offset * 120, 5))
  check('stack offsets sequence is symmetric 0, -1, +1, -2, +2 ... up to ±50',
    offsets.slice(0, 5).join(',') === '0,-1,1,-2,2' && offsets.length === 101 && offsets[offsets.length - 1] === 50)
  const capped = quickCreateNodeOf(shape, 'right', 10, allBlockers)
  check('past the last stack slot the furthest candidate is used once',
    capped.x === 340 && capped.y === 100 + 50 * 120, [capped.x, capped.y])
  check('quickCreateBoxesOverlap is strict: touching edges do not intersect, 2 units does',
    !quickCreateBoxesOverlap({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 })
    && quickCreateBoxesOverlap({ x: 0, y: 0, width: 10, height: 10 }, { x: 8, y: 0, width: 10, height: 10 }))
}

{
  // T4 (Feishu parity): quick create dot hover state, hover hit test and direction arrow.
  const shape = createShapeNode('roundRect', 100, 100, 1)
  check('quick create dot look: resting is 5px #BECDF9, hovered is 12px #436FF6',
    QUICK_CREATE_DOT_RADIUS === 5 && QUICK_CREATE_DOT_FILL === '#BECDF9'
    && QUICK_CREATE_HOVER_RADIUS === 12 && QUICK_CREATE_HOVER_FILL === '#436FF6')
  for (const direction of ['top', 'right', 'bottom', 'left'] as const) {
    const resting = quickCreateDotAppearance(direction, false)
    const hovered = quickCreateDotAppearance(direction, true)
    check(`quick create ${direction} dot appearance switches on hover`,
      resting.radius === 5 && resting.fill === '#BECDF9' && !resting.hovered
      && hovered.radius === 12 && hovered.fill === '#436FF6' && hovered.hovered)
  }
  const rightDot = quickCreateDotPoint(shape, 'right', 1)
  const topDot = quickCreateDotPoint(shape, 'top', 1)
  check('hover hit matches the dot under the pointer (5 CSS px radius)',
    quickCreateHoverDotAt(shape, rightDot, 1) === 'right'
    && quickCreateHoverDotAt(shape, { x: rightDot.x, y: rightDot.y - 4.5 }, 1) === 'right'
    && quickCreateHoverDotAt(shape, { x: rightDot.x, y: rightDot.y - 5.5 }, 1) === null
    && quickCreateHoverDotAt(shape, { x: 160, y: 140 }, 1) === null)
  check('hover hit stays on a hovered button while the pointer is inside its 12 CSS px circle',
    quickCreateHoverDotAt(shape, { x: rightDot.x, y: rightDot.y - 11 }, 1, 'right') === 'right'
    && quickCreateHoverDotAt(shape, { x: rightDot.x, y: rightDot.y - 13 }, 1, 'right') === null
    && quickCreateHoverDotAt(shape, topDot, 1, 'right') === 'top')
  const rightHoverDot = quickCreateDotPoint(shape, 'right', 2)
  check('hover hysteresis is fixed in screen pixels at any zoom',
    quickCreateHoverDotAt(shape, { x: rightHoverDot.x, y: rightHoverDot.y - 5.5 }, 2, 'right') === 'right'
    && quickCreateHoverDotAt(shape, { x: rightHoverDot.x, y: rightHoverDot.y - 6.5 }, 2, 'right') === null)
  const center = { x: 10, y: 20 }
  const expectArrow = (direction: 'top' | 'right' | 'bottom' | 'left', nx: number, ny: number) => {
    const arrow = quickCreateArrowGeometry(center, direction, 1)
    const half = QUICK_CREATE_ARROW_LENGTH / 2
    return near(arrow.tip.x, center.x + nx * half) && near(arrow.tip.y, center.y + ny * half)
      && near(arrow.tail.x, center.x - nx * half) && near(arrow.tail.y, center.y - ny * half)
      && near(arrow.shaft[0], arrow.tail.x) && near(arrow.shaft[1], arrow.tail.y)
      && near(arrow.shaft[2], arrow.tip.x) && near(arrow.shaft[3], arrow.tip.y)
      && arrow.head.length === 6
      && arrow.head[2] === arrow.tip.x && arrow.head[3] === arrow.tip.y
      // The chevron wings sit behind the tip (on the tail side).
      && (arrow.head[0] - arrow.tip.x) * nx + (arrow.head[1] - arrow.tip.y) * ny < 0
      && (arrow.head[4] - arrow.tip.x) * nx + (arrow.head[5] - arrow.tip.y) * ny < 0
  }
  check('arrow points up for the top dot', expectArrow('top', 0, -1))
  check('arrow points right for the right dot', expectArrow('right', 1, 0))
  check('arrow points down for the bottom dot', expectArrow('bottom', 0, 1))
  check('arrow points left for the left dot', expectArrow('left', -1, 0))
  check('arrow is white and keeps its screen size at 2x zoom',
    QUICK_CREATE_ARROW_COLOR === '#FFFFFF' && QUICK_CREATE_ARROW_STROKE_WIDTH > 0
    && (() => {
      const a1 = quickCreateArrowGeometry(center, 'right', 1)
      const a2 = quickCreateArrowGeometry(center, 'right', 2)
      return near(a2.tip.x - center.x, (a1.tip.x - center.x) / 2)
        && near(a2.head[1] - center.y, (a1.head[1] - center.y) / 2)
    })())
  check('arrow rotates with a rotated object like its dots',
    (() => {
      const arrow = quickCreateArrowGeometry(center, 'top', 1, 90)
      return near(arrow.tip.x, center.x + QUICK_CREATE_ARROW_LENGTH / 2) && near(arrow.tip.y, center.y)
    })())
  // T4 rework: clicking the whole 24 CSS px hover button creates, and the resting dot uses
  // its visible 5 CSS px radius.
  check('resting quick create click uses the visible 5 CSS px dot radius',
    quickCreateClickDotAt(shape, rightDot, 1) === 'right'
    && quickCreateClickDotAt(shape, { x: rightDot.x + 4.9, y: rightDot.y }, 1) === 'right'
    && quickCreateClickDotAt(shape, { x: rightDot.x + 5.1, y: rightDot.y }, 1) === null)
  check('hovered quick create button creates anywhere inside its 12 CSS px radius',
    quickCreateClickDotAt(shape, { x: rightDot.x + 7, y: rightDot.y }, 1, 'right') === 'right'
    && quickCreateClickDotAt(shape, { x: rightDot.x + 11.5, y: rightDot.y }, 1, 'right') === 'right'
    && quickCreateClickDotAt(shape, { x: rightDot.x + 12.5, y: rightDot.y }, 1, 'right') === null
    && quickCreateClickDotAt(shape, rightDot, 1, null) === 'right')
  check('the hover click radius keeps its screen size at 2x zoom',
    quickCreateClickDotAt(shape, { x: rightHoverDot.x + 5.5, y: rightHoverDot.y }, 2, 'right') === 'right'
    && quickCreateClickDotAt(shape, { x: rightHoverDot.x + 6.5, y: rightHoverDot.y }, 2, 'right') === null)
  check('clicking another dot directly wins over a stale hovered direction',
    quickCreateClickDotAt(shape, topDot, 1, 'right') === 'top'
    && quickCreateClickDotAt(shape, { x: 160, y: 140 }, 1, 'right') === null)
  check('object toolbar gap clears the hovered quick create button above and below the frame',
    QUICK_CREATE_TOOLBAR_GAP >= QUICK_CREATE_DOT_OFFSET + QUICK_CREATE_HOVER_RADIUS
    && QUICK_CREATE_TOOLBAR_GAP === 34)
  // Wiring regression: the press path uses the hover-aware click hit after the handles
  // (A-12), and the object toolbar is given the wider gap that clears the dots.
  const stageSource = readFileSync(new URL('./BoardStage.vue', import.meta.url), 'utf8')
  const pressStart = stageSource.indexOf('function onNativePressClassify(')
  const pressEnd = stageSource.indexOf('\nfunction ', pressStart + 10)
  const pressBody = stageSource.slice(pressStart, pressEnd > 0 ? pressEnd : undefined)
  const handleAt = pressBody.indexOf('onHandlePress(event)')
  const quickAt = pressBody.indexOf('quickCreateClickDotAt(quickNode, world, scale, quickCreateHoveredDirection.value)')
  check('quick create press hit follows the selection handles (A-12) and passes the hovered direction',
    pressStart > 0 && handleAt > 0 && quickAt > handleAt)
  const editorSource = readFileSync(new URL('./BoardEditor.vue', import.meta.url), 'utf8')
  const objectToolbarSource = readFileSync(new URL('./BoardObjectToolbar.vue', import.meta.url), 'utf8')
  const floatingSource = readFileSync(new URL('./BoardFloatingToolbar.vue', import.meta.url), 'utf8')
  check('object toolbar receives the quick-create gap and floating toolbar applies it above and below',
    editorSource.includes(':gap="objectToolbarGap"')
    && editorSource.includes('return canQuickCreate(node) ? QUICK_CREATE_TOOLBAR_GAP : undefined')
    && objectToolbarSource.includes(':anchor="anchor" :gap="gap"')
    && floatingSource.includes('anchor.top - props.gap - height.value')
    && floatingSource.includes('anchor.bottom + props.gap'))
}

// E11: connection points are shown in a connection-line context only, so they never overlap
// the mid-edge resize handles of a selected / hovered object in select mode.
{
  check('connection points are hidden in select mode (selected, hovered or idle)',
    !connectorPortsVisible('select', 'none')
    && !connectorPortsVisible('select', 'move')
    && !connectorPortsVisible('select', 'resize')
    && !connectorPortsVisible('select', 'rotate')
    && !connectorPortsVisible('select', 'marquee')
    && !connectorPortsVisible('text', 'none')
    && !connectorPortsVisible('hand', 'none')
    && !connectorPortsVisible('rect', 'none'))
  check('connection points show for every connection-line tool',
    connectorPortsVisible('connector', 'none')
    && connectorPortsVisible('connectorPolyline', 'none')
    && connectorPortsVisible('connectorCurve', 'none'))
  check('connection points show while drawing a line or dragging a connector end',
    connectorPortsVisible('select', 'draw-connector')
    && connectorPortsVisible('select', 'connect')
    && connectorPortsVisible('connectorPolyline', 'draw-connector')
    && connectorPortsVisible('connectorCurve', 'connect'))
  const stageSource = readFileSync(new URL('./BoardStage.vue', import.meta.url), 'utf8')
  const portsStart = stageSource.indexOf('const connectorPortDots = computed(')
  const portsEnd = stageSource.indexOf('\nfunction connectorPortDotConfig', portsStart)
  const portsBody = stageSource.slice(portsStart, portsEnd > 0 ? portsEnd : undefined)
  check('BoardStage hides connector port dots behind connectorPortsVisible (E11)',
    portsStart > 0
    && portsBody.includes('connectorPortsVisible(props.tool, interaction.interaction.value.kind)'))
  check('BoardStage still draws the port dots only when none are returned',
    stageSource.includes('v-for="dot in connectorPortDots"'))
}

// E11: the quick create dots (resting radius 5, hovered radius 12) never intersect the eight
// 9 CSS px resize handles or the bottom-left rotation handle, at any shape size or rotation.
{
  const HANDLE_HALF = 9 / 2 + 1.5 / 2 // 9px square + 1.5px stroke: 5.25 CSS px reach
  const ROTATE_HANDLE_OFFSET = 26
  const ROTATE_RADIUS = 5.5 + 1.5 / 2 // 5.5px radius + 1.5px stroke
  const turn = (point: { x: number; y: number }, center: { x: number; y: number }, degree: number) => {
    const rad = (degree * Math.PI) / 180
    const dx = point.x - center.x
    const dy = point.y - center.y
    return {
      x: center.x + dx * Math.cos(rad) - dy * Math.sin(rad),
      y: center.y + dx * Math.sin(rad) + dy * Math.cos(rad),
    }
  }
  const distanceToRect = (cx: number, cy: number, rect: BoardBox) => {
    const dx = Math.max(rect.x - cx, 0, cx - (rect.x + rect.width))
    const dy = Math.max(rect.y - cy, 0, cy - (rect.y + rect.height))
    return Math.hypot(dx, dy)
  }
  const dotsClearHandles = (node: BoardNode): boolean => {
    const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
    const box = { x: node.x, y: node.y, width: node.width, height: node.height }
    const handles = resizeHandlePoints([node], box, (item) => ({ x: item.x, y: item.y, width: item.width, height: item.height }), () => center)
    if (handles.length !== 8) return false
    const reach = ROTATE_HANDLE_OFFSET / Math.SQRT2
    let rotate = { x: node.x - reach, y: node.y + node.height + reach }
    if (node.rotation) rotate = turn(rotate, center, node.rotation)
    for (const dot of quickCreateDotsFor(node, 1)) {
      for (const radius of [QUICK_CREATE_DOT_RADIUS, QUICK_CREATE_HOVER_RADIUS]) {
        for (const handle of handles) {
          const rect = {
            x: handle.x - HANDLE_HALF,
            y: handle.y - HANDLE_HALF,
            width: HANDLE_HALF * 2,
            height: HANDLE_HALF * 2,
          }
          if (distanceToRect(dot.x, dot.y, rect) <= radius) return false
        }
        if (Math.hypot(dot.x - rotate.x, dot.y - rotate.y) <= radius + ROTATE_RADIUS) return false
      }
    }
    return true
  }
  check('hovered dot inner edge (8px) and resting dot inner edge (15px) clear the 9px handle + stroke (5.25px)',
    QUICK_CREATE_DOT_OFFSET === 20
    && QUICK_CREATE_DOT_OFFSET - QUICK_CREATE_HOVER_RADIUS === 8
    && QUICK_CREATE_DOT_OFFSET - QUICK_CREATE_DOT_RADIUS === 15
    && 8 > HANDLE_HALF && 15 > HANDLE_HALF)
  const sizes: { label: string; node: BoardNode }[] = [
    { label: '120x80', node: createShapeNode('roundRect', 100, 100, 1) },
    { label: '40x24', node: { ...createShapeNode('rect', 50, 50, 1), width: 40, height: 24 } },
    { label: '16x16', node: { ...createShapeNode('rect', 10, 10, 1), width: 16, height: 16 } },
  ]
  for (const { label, node } of sizes) {
    for (const rotation of [0, 30, 45, 90]) {
      check(`quick create dots (resting and hovered) clear every handle at ${label}, rotation ${rotation}`,
        dotsClearHandles({ ...node, rotation }))
    }
  }
  // Exact 20px geometry on the small 40x24 shape: all four dots stay outside the frame.
  const small = { ...createShapeNode('rect', 50, 50, 1), width: 40, height: 24 }
  const smallDots = quickCreateDotsFor(small, 1)
  pointNear(smallDots.find((dot) => dot.direction === 'right')!, { x: 110, y: 62 }, 'small shape right dot is 20px outside')
  pointNear(smallDots.find((dot) => dot.direction === 'left')!, { x: 30, y: 62 }, 'small shape left dot is 20px outside')
  pointNear(smallDots.find((dot) => dot.direction === 'top')!, { x: 70, y: 30 }, 'small shape top dot is 20px outside')
  pointNear(smallDots.find((dot) => dot.direction === 'bottom')!, { x: 70, y: 94 }, 'small shape bottom dot is 20px outside')
}

{
  const connector = createConnectorNode({ x: 220, y: 140 }, { x: 700, y: 300 }, 3, { lineShape: 'polyline' })
  connector.data = { ...connector.data, fromNodeId: 1, toNodeId: null, fromAnchor: { u: 1, v: 0.5 } }
  const insert = planInsertShapeAtEnd({ connector, shapeId: 'cylinder', at: { x: 700, y: 300 }, zIndex: 5 })!
  check('insert shape creates a default 120x80 shape centred on the drop point',
    insert.shape.subtype === 'cylinder' && insert.shape.width === 120 && insert.shape.height === 80
    && insert.shape.x === 640 && insert.shape.y === 260 && insert.shape.zIndex === 5, insert.shape)
  check('insert shape is one batch of the shape insert and the connector link',
    insert.ops.length === 2 && insert.ops[0].type === 'insert' && insert.ops[1].type === 'updateData')
  const patch = insert.ops[1].payload.data as Record<string, any>
  check('insert shape attaches the connector end to the nearest port of the new shape',
    patch.toNodeId === insert.shape.tempId && patch.toPort === 'left'
    && patch.toPortDir.x === -1 && patch.toPortDir.y === 0
    && JSON.stringify(patch.toAnchor) === JSON.stringify({ u: 0, v: 0.5 }), patch)
  pointNear(patch.to, { x: 640, y: 300 }, 'the connector end lands on the new shape left port')
  const other = createConnectorNode({ x: 900, y: 300 }, { x: 700, y: 300 }, 3, { lineShape: 'polyline' })
  other.data = { ...other.data, fromNodeId: 1, toNodeId: null }
  const insert2 = planInsertShapeAtEnd({ connector: other, shapeId: 'rect', at: { x: 700, y: 300 }, zIndex: 5 })!
  check('drop on the other side attaches the right port', (insert2.ops[1].payload.data as Record<string, any>).toPort === 'right')

  const attached = createConnectorNode({ x: 220, y: 140 }, { x: 600, y: 140 }, 3, { lineShape: 'polyline' })
  attached.style = { ...attached.style, stroke: '#11aa55', startCap: 'diamond', endCap: 'filledArrow' }
  attached.data = {
    ...attached.data, fromNodeId: 1, toNodeId: 2,
    fromAnchor: { u: 1, v: 0.5 }, toAnchor: { u: 0, v: 0.5 },
    fromPort: 'right', toPort: 'left', fromPortDir: { x: 1, y: 0 }, toPortDir: { x: -1, y: 0 },
  }
  const split = planSplitConnector({ connector: attached, shapeId: 'rect', at: { x: 400, y: 140 }, zIndex: 10 })!
  check('split creates the shape centred on the double-click point',
    split.shape.x === 340 && split.shape.y === 100 && split.shape.width === 120 && split.shape.height === 80, split.shape)
  check('split is one batch: new shape, second connector, original update',
    split.ops.length === 3 && split.ops[0].type === 'insert' && split.ops[1].type === 'insert'
    && split.ops[2].type === 'updateData' && split.ops[2].localId === attached.localId,
    split.ops.map((op) => op.type))
  const firstPatch = split.ops[2].payload.data as Record<string, any>
  pointNear(firstPatch.to, { x: 340, y: 140 }, 'original connector now ends at the new shape left port')
  check('original connector is attached to the new shape at the left port',
    firstPatch.toPort === 'left' && firstPatch.toNodeId === split.shape.tempId
    && firstPatch.toPortDir.x === -1 && firstPatch.toAnchor.u === 0 && firstPatch.toAnchor.v === 0.5, firstPatch)
  const secondData = split.second.data as Record<string, any>
  pointNear(secondData.from, { x: 460, y: 140 }, 'second connector starts at the new shape right port')
  pointNear(secondData.to, { x: 600, y: 140 }, 'second connector keeps the original end')
  check('second connector goes from the new shape to the original end object',
    secondData.fromNodeId === split.shape.tempId && secondData.toNodeId === 2 && secondData.toPort === 'left'
    && secondData.fromPort === 'right' && secondData.fromPortDir.x === 1
    && JSON.stringify(secondData.toAnchor) === JSON.stringify({ u: 0, v: 0.5 }), secondData)
  check('second connector keeps the route and end cap, with no cap at the new shape',
    split.second.style.lineShape === 'polyline' && split.second.style.endCap === 'filledArrow'
    && split.second.style.startCap === 'none' && split.second.style.stroke === '#11aa55')
  check('the original connector keeps its own style (no style op)', split.ops.every((op) => op.type !== 'updateStyle'))
  // Free ends stay free.
  const free = createConnectorNode({ x: 50, y: 50 }, { x: 600, y: 50 }, 3, { lineShape: 'polyline' })
  const freeSplit = planSplitConnector({ connector: free, shapeId: 'rect', at: { x: 325, y: 50 }, zIndex: 4 })!
  const freeSecond = freeSplit.second.data as Record<string, any>
  check('free outer ends stay free after a split', freeSecond.toNodeId === null
    && freeSecond.fromNodeId === freeSplit.shape.tempId
    && (freeSplit.ops[2].payload.data as Record<string, any>).toNodeId === freeSplit.shape.tempId)
  pointNear(freeSecond.to, { x: 600, y: 50 }, 'the free end keeps its stored point')
  check('split of a connector with no node ends keeps both outer ends free',
    freeSplit.shape.type === 'shape' && freeSplit.second.type === 'connector')
}

{
  check('hit priority order is the PRD A-12 order',
    BOARD_HIT_PRIORITY.join(',') === 'connector-end,rotate,resize,quick-create,object,blank')
  check('connector endpoint beats rotate, resize, quick create and object',
    pressHitPriority({ 'connector-end': true, rotate: true, resize: true, 'quick-create': true, object: true }) === 'connector-end')
  check('rotation handle beats resize, quick create and object',
    pressHitPriority({ rotate: true, resize: true, 'quick-create': true, object: true }) === 'rotate')
  check('resize handle beats quick create and object',
    pressHitPriority({ resize: true, 'quick-create': true, object: true }) === 'resize')
  check('quick create dot beats the object and the empty canvas',
    pressHitPriority({ 'quick-create': true, object: true }) === 'quick-create'
    && pressHitPriority({ object: true }) === 'object'
    && pressHitPriority({}) === 'blank')
}

{
  const map = new Map<string, string>()
  const storage = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) } }
  check('quick create pref defaults to on', readQuickCreatePref(storage) === true)
  writeQuickCreatePref(false, storage)
  check('quick create pref writes false and reads it back',
    map.get(BOARD_PREF_KEYS.quickCreate) === '0' && readQuickCreatePref(storage) === false)
  writeQuickCreatePref(true, storage)
  check('quick create pref writes true and reads it back',
    map.get(BOARD_PREF_KEYS.quickCreate) === '1' && readQuickCreatePref(storage) === true)
  const broken = { getItem: () => { throw new Error('no storage') }, setItem: () => { throw new Error('no storage') } }
  check('unavailable localStorage falls back to the default and never throws',
    readQuickCreatePref(broken) === true && (() => { writeQuickCreatePref(false, broken); return true })())
}

// ---------------------------------------------------------------------------------------
// E4a (F-08..F-22, F-46, F-50): shortcuts routing, navigation, edit actions, menus, prefs.
// ---------------------------------------------------------------------------------------
{
  const key = (partial: Partial<BoardKeyEvent> & { key: string }): BoardKeyEvent => ({
    mod: false, ctrl: false, meta: false, alt: false, shift: false, ...partial,
  })
  const edit = { mode: 'edit' as const, editable: true, typing: false, composing: false, overlays: 0 }
  const read = { ...edit, mode: 'read' as const }
  const readOnlyAccount = { ...edit, editable: false, mode: 'read' as const }
  const action = (k: BoardKeyEvent, ctx: ShortcutContext = edit) => routeBoardShortcut(k, ctx).action
  const expectAction = (name: string, k: BoardKeyEvent, expected: string | null) => {
    const got = action(k)
    check(`shortcut ${name} -> ${expected}`, got === expected, got)
  }
  expectAction('A = polyline connector', key({ key: 'a' }), 'tool-connector-polyline')
  expectAction('C = comments', key({ key: 'c' }), 'toggle-comments')
  expectAction('M = shape panel', key({ key: 'm' }), 'toggle-shape-panel')
  expectAction('P = brush', key({ key: 'p' }), 'tool-brush')
  expectAction('L = line', key({ key: 'l' }), 'tool-line')
  expectAction('N = sticky', key({ key: 'n' }), 'tool-sticky')
  expectAction('T = text', key({ key: 't' }), 'tool-text')
  expectAction('V = select alias', key({ key: 'v' }), 'tool-select')
  expectAction('H = hand', key({ key: 'h' }), 'tool-hand')
  expectAction('R/S/O/D shapes', key({ key: 'r' }), 'tool-roundRect')
  check('S/O/D tool shortcuts', action(key({ key: 's' })) === 'tool-rect' && action(key({ key: 'o' })) === 'tool-ellipse' && action(key({ key: 'd' })) === 'tool-diamond')
  expectAction('Cmd+Alt+L lock', key({ key: 'l', mod: true, meta: true, alt: true }), 'lock')
  expectAction('Cmd+] top', key({ key: ']', mod: true, meta: true }), 'layer-top')
  expectAction('Cmd+[ bottom', key({ key: '[', mod: true, meta: true }), 'layer-bottom')
  expectAction('Cmd+Alt+] up', key({ key: ']', mod: true, meta: true, alt: true }), 'layer-up')
  expectAction('Cmd+Alt+[ down', key({ key: '[', mod: true, meta: true, alt: true }), 'layer-down')
  expectAction('Cmd+X cut', key({ key: 'x', mod: true, meta: true }), 'cut')
  expectAction('Cmd+Shift+C copy image', key({ key: 'c', mod: true, meta: true, shift: true }), 'copy-image')
  expectAction('Cmd+C copy', key({ key: 'c', mod: true, meta: true }), 'copy')
  expectAction('Cmd+V paste', key({ key: 'v', mod: true, meta: true }), 'paste')
  expectAction('Cmd+D duplicate', key({ key: 'd', mod: true, meta: true }), 'duplicate')
  expectAction('Cmd+Z undo', key({ key: 'z', mod: true, meta: true }), 'undo')
  expectAction('Cmd+Shift+Z redo', key({ key: 'z', mod: true, meta: true, shift: true }), 'redo')
  expectAction('Cmd+Y redo alias', key({ key: 'y', mod: true, meta: true }), 'redo')
  expectAction('Cmd+Alt+C copy style', key({ key: 'c', mod: true, meta: true, alt: true }), 'copy-style')
  expectAction('Cmd+Alt+V paste style', key({ key: 'v', mod: true, meta: true, alt: true }), 'paste-style')
  expectAction('Shift+H flip H', key({ key: 'h', shift: true }), 'flip-h')
  expectAction('Shift+V flip V', key({ key: 'v', shift: true }), 'flip-v')
  expectAction('Cmd+B bold', key({ key: 'b', mod: true, meta: true }), 'bold')
  expectAction('Cmd+I italic', key({ key: 'i', mod: true, meta: true }), 'italic')
  expectAction('Cmd+U underline', key({ key: 'u', mod: true, meta: true }), 'underline')
  expectAction('Cmd+Shift+X strikethrough', key({ key: 'x', mod: true, meta: true, shift: true }), 'strikethrough')
  expectAction('Cmd+Shift+L text left', key({ key: 'l', mod: true, meta: true, shift: true }), 'text-align-left')
  expectAction('Cmd+Shift+E text center', key({ key: 'e', mod: true, meta: true, shift: true }), 'text-align-center')
  expectAction('Cmd+Shift+R text right', key({ key: 'r', mod: true, meta: true, shift: true }), 'text-align-right')
  expectAction('Shift+Alt+> font up', key({ key: '>', shift: true, alt: true }), 'font-size-up')
  expectAction('Shift+Alt+< font down', key({ key: '<', shift: true, alt: true }), 'font-size-down')
  expectAction('Shift+Alt+. (code Period) font up', key({ key: '.', code: 'Period', shift: true, alt: true }), 'font-size-up')
  expectAction('Alt+A align left', key({ key: 'a', alt: true }), 'align-left')
  expectAction('Alt+H align center', key({ key: 'h', alt: true }), 'align-center')
  expectAction('Alt+D align right', key({ key: 'd', alt: true }), 'align-right')
  expectAction('Alt+W align top', key({ key: 'w', alt: true }), 'align-top')
  expectAction('Alt+V align middle', key({ key: 'v', alt: true }), 'align-middle')
  expectAction('Alt+S align bottom', key({ key: 's', alt: true }), 'align-bottom')
  expectAction('Option key on macOS uses code', key({ key: 'å', code: 'KeyA', alt: true }), 'align-left')
  expectAction('Ctrl+Alt+H distribute H', key({ key: 'h', ctrl: true, alt: true }), 'distribute-h')
  expectAction('Ctrl+Alt+V distribute V', key({ key: 'v', ctrl: true, alt: true }), 'distribute-v')
  expectAction('Shift+Q quick create', key({ key: 'q', shift: true }), 'toggle-quick-create')
  expectAction('Shift+G grid', key({ key: 'g', shift: true }), 'toggle-grid')
  expectAction('Shift+C comments', key({ key: 'c', shift: true }), 'toggle-comments')
  expectAction('Cmd+\\ toolbar', key({ key: '\\', mod: true, meta: true }), 'toggle-toolbar')
  expectAction('Cmd+0 zoom 100', key({ key: '0', mod: true, meta: true }), 'zoom-100')
  expectAction('Shift+1 fit', key({ key: '1', shift: true }), 'zoom-fit')
  expectAction('Shift+2 selection', key({ key: '2', shift: true }), 'zoom-selection')
  expectAction('Shift+1 with shifted key !', key({ key: '!', shift: true }), 'zoom-fit')
  expectAction('Cmd+F search reserved', key({ key: 'f', mod: true, meta: true }), 'search')
  expectAction('Cmd+G group', key({ key: 'g', mod: true, meta: true }), 'group')
  expectAction('Cmd+Shift+G ungroup', key({ key: 'g', mod: true, meta: true, shift: true }), 'ungroup')
  expectAction('Enter group/select', key({ key: 'Enter' }), 'enter')
  expectAction('Shift+Enter parent', key({ key: 'Enter', shift: true }), 'leave-group')
  expectAction('Delete', key({ key: 'Delete' }), 'delete')
  expectAction('Backspace', key({ key: 'Backspace' }), 'delete')
  // Legacy keys: no old action, legacy prompt returned once.
  check('legacy plain A does not select all', action(key({ key: 'a' })) === 'tool-connector-polyline')
  check('legacy C does not enter connector', action(key({ key: 'c' })) === 'toggle-comments')
  const legacyL = routeBoardShortcut(key({ key: 'l', mod: true, meta: true }), edit)
  check('old Cmd+L is unbound with legacy prompt', legacyL.action === null && legacyL.legacy === 'mod+l' && legacyL.preventDefault)
  const legacyTop = routeBoardShortcut(key({ key: '}', code: 'BracketRight', mod: true, meta: true, shift: true }), edit)
  check('old Cmd+Shift+] is unbound with legacy prompt', legacyTop.action === null && legacyTop.legacy === 'mod+shift+]' && legacyTop.preventDefault)
  const legacyBottom = routeBoardShortcut(key({ key: '{', code: 'BracketLeft', mod: true, meta: true, shift: true }), edit)
  check('old Cmd+Shift+[ is unbound with legacy prompt', legacyBottom.action === null && legacyBottom.legacy === 'mod+shift+[')
  check('A and C carry legacy prompts in edit mode',
    routeBoardShortcut(key({ key: 'a' }), edit).legacy === 'a' && routeBoardShortcut(key({ key: 'c' }), edit).legacy === 'c')
  resetLegacyPrompts()
  const firstPrompt = consumeLegacyPrompt('a')
  check('legacy prompt is shown once', !!firstPrompt && /⌘A/.test(firstPrompt) && consumeLegacyPrompt('a') === null)
  resetLegacyPrompts()
  // Text editing and IME composition suppress everything.
  const textCtx = { ...edit, typing: true }
  const imeCtx = { ...edit, composing: true }
  check('typing target blocks tool and edit keys',
    routeBoardShortcut(key({ key: 'r' }), textCtx).action === null
    && routeBoardShortcut(key({ key: 'c', mod: true, meta: true }), textCtx).action === null
    && routeBoardShortcut(key({ key: 'Delete' }), textCtx).action === null)
  check('IME composition blocks all shortcuts', routeBoardShortcut(key({ key: 'a' }), imeCtx).action === null
    && routeBoardShortcut(key({ key: 'z', mod: true, meta: true }), imeCtx).action === null)
  // Esc layering: overlays close first.
  const closeOverlay = routeBoardShortcut(key({ key: 'Escape' }), { ...edit, overlays: 2 })
  const escape = routeBoardShortcut(key({ key: 'Escape' }), edit)
  check('Esc closes overlays first, then escapes', closeOverlay.action === 'close-overlay' && closeOverlay.preventDefault
    && escape.action === 'escape' && escape.preventDefault)
  // Read mode / read-only account: editing keys off, navigation/comment/copy on.
  check('read mode blocks editing shortcuts',
    action(key({ key: 'r' }), read) === null && action(key({ key: 'Delete' }), read) === null
    && action(key({ key: 'a' }), read) === null && action(key({ key: 'z', mod: true, meta: true }), read) === null)
  check('read mode keeps navigation, comment, copy and zoom',
    action(key({ key: 'h' }), read) === 'tool-hand' && action(key({ key: 'c' }), read) === 'toggle-comments'
    && action(key({ key: 'c', shift: true }), read) === 'toggle-comments'
    && action(key({ key: '0', mod: true, meta: true }), read) === 'zoom-100'
    && action(key({ key: '1', shift: true }), read) === 'zoom-fit'
    && action(key({ key: 'c', mod: true, meta: true }), read) === 'copy'
    && action(key({ key: 'c', mod: true, meta: true, shift: true }), read) === 'copy-image')
  check('read-only account cannot run edit actions', action(key({ key: 'r' }), readOnlyAccount) === null
    && action(key({ key: 'g', mod: true, meta: true }), readOnlyAccount) === null
    && routeBoardShortcut(key({ key: 'c' }), readOnlyAccount).legacy === undefined)
  // Normalize from a DOM-like event: macOS Option changes key but code still routes.
  const normalized = normalizeKeyEvent({ key: 'å', code: 'KeyA', metaKey: false, ctrlKey: false, altKey: true, shiftKey: false })
  check('normalizeKeyEvent reads modifiers', normalized.mod === false && normalized.alt === true && normalized.ctrl === false)
  // Drawer data.
  const titles = SHORTCUT_GROUPS.map((group) => group.title)
  check('drawer has the eight required groups',
    titles.join(',') === '插入图形,画布导航,选择图形,编辑图形,组合图形,排版操作,字体设置,评论', titles)
  const flatRows = SHORTCUT_GROUPS.flatMap((group) => group.rows)
  const allText = flatRows.map((row) => `${row.label} ${row.keys}`).join(' | ')
  check('drawer lists the new keys (A, C, Cmd+Alt+L)',
    flatRows.some((row) => row.label === '折线连接线' && row.keys === 'A')
    && flatRows.some((row) => row.label === '评论' && row.keys === 'C')
    && flatRows.some((row) => row.label === '锁定 / 解锁' && row.keys === '⌘ + ⌥ + L'))
  check('drawer omits unimplemented features',
    !/思维导图|有序列表|无序列表|引用|链接|添加同级节点|Tab/.test(allText), allText)
}

{
  const map = new Map<string, string>()
  const storage = { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => { map.set(key, value) } }
  check('board preference defaults follow F-13',
    BOARD_PREF_DEFAULTS.quickCreate === true && BOARD_PREF_DEFAULTS.gridBackground === false
    && BOARD_PREF_DEFAULTS.preciseSelection === false && BOARD_PREF_DEFAULTS.showSize === true
    && BOARD_PREF_DEFAULTS.showToolbar === true)
  check('all preference keys are distinct and namespaced',
    new Set(Object.values(BOARD_PREF_KEYS)).size === 5
    && Object.values(BOARD_PREF_KEYS).every((name) => name.startsWith('zhixu.board.')))
  check('empty storage reads the defaults',
    readQuickCreatePref(storage) === true && readGridPref(storage) === false
    && readPreciseSelectionPref(storage) === false && readShowSizePref(storage) === true
    && readShowToolbarPref(storage) === true)
  writeGridPref(true, storage); writePreciseSelectionPref(true, storage); writeShowSizePref(false, storage); writeShowToolbarPref(false, storage)
  check('preferences write and read back',
    map.get(BOARD_PREF_KEYS.gridBackground) === '1' && readGridPref(storage) === true
    && map.get(BOARD_PREF_KEYS.preciseSelection) === '1' && readPreciseSelectionPref(storage) === true
    && map.get(BOARD_PREF_KEYS.showSize) === '0' && readShowSizePref(storage) === false
    && map.get(BOARD_PREF_KEYS.showToolbar) === '0' && readShowToolbarPref(storage) === false)
}

{
  const mk = (localId: string, x: number, y: number, w: number, h: number, extra: Partial<BoardNode> = {}): BoardNode => ({
    localId, serverId: null, tempId: null, type: 'shape', subtype: 'rect', x, y, width: w, height: h,
    rotation: 0, zIndex: 1, text: '', style: {}, data: {}, parentId: null, ...extra,
  })
  const a = mk('a', 100, 50, 200, 100)
  const b = mk('b', 700, 300, 100, 50, { zIndex: 2 })
  const viewport = { width: 1000, height: 600 }
  const box = contentBoundsOf([a, b])!
  check('content bounds cover every visible object',
    box.x === 100 && box.y === 50 && box.width === 700 && box.height === 300, box)
  const fit = fitTransform(viewport, box)
  const expectedScale = Math.min((1000 - 48) / 700, (600 - 48) / 300)
  check('fit uses 24 world-unit margin and clamps scale', near(fit.scale, expectedScale) && fit.scale <= 4 && fit.scale >= 0.1, fit)
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  pointNear({ x: centerX * fit.scale + fit.pan.x, y: centerY * fit.scale + fit.pan.y }, { x: 500, y: 300 }, 'fit centres the content')
  // Clamp both ends: tiny content caps at 400%, huge content at 10%.
  check('fit caps at 400% for tiny content', near(fitTransform(viewport, { x: 0, y: 0, width: 10, height: 10 }).scale, ZOOM_MAX))
  check('fit floors at 10% for huge content', near(fitTransform(viewport, { x: 0, y: 0, width: 100000, height: 100000 }).scale, ZOOM_MIN))
  const empty = fitAllView([], viewport)
  check('empty board fit is 100% centred on origin', empty.scale === 1 && empty.pan.x === 500 && empty.pan.y === 300, empty)
  const all = fitAllView([a, b], viewport)
  check('fit all matches fitTransform of content bounds', JSON.stringify(all) === JSON.stringify(fit), all)
  const sel = fitSelectionView([a, b], ['b'], viewport)!
  check('fit selection centres the selected box', sel.scale === ZOOM_MAX || sel.scale > 1, sel)
  const selCenter = { x: 750 * sel.scale + sel.pan.x, y: 325 * sel.scale + sel.pan.y }
  pointNear(selCenter, { x: 500, y: 300 }, 'selection is centred in the viewport')
  check('fit selection without a selection is null', fitSelectionView([a, b], [], viewport) === null)
  const connector = mk('c', 0, 0, 10, 10, {
    type: 'connector', subtype: 'connector',
    data: { from: { x: 900, y: 100 }, to: { x: 1000, y: 200 }, fromNodeId: null, toNodeId: null },
  })
  const withConnector = selectionBoundsOf([a, connector], ['c'])!
  check('selection bounds of a connector use its ends',
    withConnector.x === 900 && withConnector.y === 100 && withConnector.width === 100 && withConnector.height === 100, withConnector)
  // Cmd+0 keeps the viewport centre fixed.
  const z = zoomTo100({ scale: 2, pan: { x: 0, y: 0 } }, viewport)
  check('zoom 100% keeps the centre point fixed', z.scale === 1 && z.pan.x === 250 && z.pan.y === 150, z)
  const zoomed = zoomAtCenter({ scale: 1, pan: { x: 0, y: 0 } }, viewport, 2)
  pointNear({ x: 500 * zoomed.scale + zoomed.pan.x, y: 300 * zoomed.scale + zoomed.pan.y }, { x: 500, y: 300 }, 'zoomAtCenter keeps the centre')
  check('zoom clamps to 10%..400%', zoomAtCenter({ scale: 1, pan: { x: 0, y: 0 } }, viewport, 99).scale === ZOOM_MAX
    && zoomAtCenter({ scale: 1, pan: { x: 0, y: 0 } }, viewport, 0.001).scale === ZOOM_MIN)

  // Edit actions (F-20).
  const src = mk('src', 100, 100, 120, 80, { style: { fill: '#ff0000', stroke: '#00ff00', strokeWidth: 3, opacity: 0.8, bold: true, color: '#123456', fontSize: 18 } })
  const shapeClip = copyStyleFrom(src)!
  const dst = mk('dst', 300, 100, 120, 80, { style: { fill: '#fff', stroke: '#000', strokeWidth: 1, opacity: 1, bold: false, color: '#000', fontSize: 14 } })
  const patchShape = pasteStylePatch(shapeClip, dst)
  check('copy/paste style copies all shared keys to same type',
    patchShape.fill === '#ff0000' && patchShape.stroke === '#00ff00' && patchShape.strokeWidth === 3
    && patchShape.opacity === 0.8 && patchShape.bold === true && patchShape.color === '#123456' && patchShape.fontSize === 18, patchShape)
  const textTarget = mk('txt', 0, 0, 100, 30, { type: 'text', subtype: 'text', style: {} })
  const patchText = pasteStylePatch(shapeClip, textTarget)
  check('paste style shares only compatible keys with text',
    patchText.fill === undefined && patchText.stroke === undefined && patchText.color === '#123456'
    && patchText.fontSize === 18 && patchText.bold === true && patchText.opacity === 0.8, patchText)
  const stickyTarget = mk('st', 0, 0, 170, 150, { type: 'sticky', subtype: 'note', style: {} })
  check('shape style pastes fill into a sticky note', pasteStylePatch(shapeClip, stickyTarget).fill === '#ff0000')
  const connectorSrc = mk('cn', 0, 0, 100, 0, { type: 'connector', subtype: 'connector', style: { stroke: '#111', strokeWidth: 4, lineShape: 'curve', endCap: 'diamond' } })
  const connClip = copyStyleFrom(connectorSrc)!
  const connDst = mk('cd', 0, 0, 100, 0, { type: 'connector', subtype: 'connector', style: {} })
  check('connector style keys stay on connectors', pasteStylePatch(connClip, connDst).lineShape === 'curve'
    && pasteStylePatch(connClip, connDst).endCap === 'diamond' && pasteStylePatch(connClip, dst).lineShape === undefined)
  check('empty style clipboard applies nothing', Object.keys(pasteStylePatch({ sourceType: 'shape', style: {} }, dst)).length === 0)

  const r1 = mk('r1', 100, 100, 100, 60)
  const r2 = mk('r2', 300, 250, 80, 40)
  const left = alignPatches([r1, r2], ['r1', 'r2'], 'left')
  check('align left moves to the selection left edge', left.length === 1 && left[0].localId === 'r2' && left[0].patch.x === 100, left)
  const right = alignPatches([r1, r2], ['r1', 'r2'], 'right')
  check('align right moves to the selection right edge', right.length === 1 && right[0].localId === 'r1' && right[0].patch.x === 280, right)
  const top = alignPatches([r1, r2], ['r1', 'r2'], 'top')
  check('align top moves to the selection top edge', top.length === 1 && top[0].patch.y === 100, top)
  const middle = alignPatches([r1, r2], ['r1', 'r2'], 'middle')
  check('align middle centres vertically in the selection box',
    middle.length === 2 && near(middle.find((i) => i.localId === 'r1')!.patch.y!, 165)
    && near(middle.find((i) => i.localId === 'r2')!.patch.y!, 175), middle)
  const center = alignPatches([r1, r2], ['r1', 'r2'], 'center')
  check('align centre centres horizontally',
    center.length === 2 && near(center.find((i) => i.localId === 'r1')!.patch.x!, 190)
    && near(center.find((i) => i.localId === 'r2')!.patch.x!, 200), center)
  const bottom = alignPatches([r1, r2], ['r1', 'r2'], 'bottom')
  check('align bottom moves to the selection bottom edge', bottom.length === 1 && bottom[0].patch.y === 230, bottom)
  check('align needs at least two objects', alignPatches([r1], ['r1'], 'left').length === 0)
  const locked = mk('lk', 0, 0, 50, 50, { data: { locked: true } })
  check('align skips locked objects', alignPatches([r1, locked], ['r1', 'lk'], 'left').length === 0)

  const d1 = mk('d1', 0, 0, 100, 60)
  const d2 = mk('d2', 130, 0, 100, 60)
  const d3 = mk('d3', 400, 0, 100, 60)
  const dh = distributePatches([d1, d2, d3], ['d1', 'd2', 'd3'], 'h')
  check('horizontal distribution fixes the ends and centres the middle',
    dh.length === 1 && dh[0].localId === 'd2' && near(dh[0].patch.x!, 200), dh)
  const v1 = mk('v1', 0, 0, 100, 60); const v2 = mk('v2', 0, 130, 100, 60); const v3 = mk('v3', 0, 400, 100, 60)
  const dv = distributePatches([v1, v2, v3], ['v1', 'v2', 'v3'], 'v')
  check('vertical distribution fixes the ends and centres the middle',
    dv.length === 1 && dv[0].localId === 'v2' && near(dv[0].patch.y!, 200), dv)
  check('distribution needs at least three objects', distributePatches([d1, d3], ['d1', 'd3'], 'h').length === 0)

  const f1 = flipDataPatch(r1, 'h')
  check('flip toggles data.scaleX', JSON.stringify(f1) === JSON.stringify({ scaleX: -1 }))
  check('flip twice restores scaleX', JSON.stringify(flipDataPatch({ ...r1, data: { scaleX: -1 } }, 'h')) === JSON.stringify({ scaleX: 1 }))
  check('vertical flip is independent of horizontal', JSON.stringify(flipDataPatch({ ...r1, data: { scaleX: -1 } }, 'v')) === JSON.stringify({ scaleY: -1 }))
  check('connectors and locked objects cannot flip',
    flipDataPatch(connectorSrc, 'h') === null && flipDataPatch(locked, 'h') === null)
  const rot1 = rotatePatches([r1], ['r1'], 90)
  check('rotate 90 keeps centre and sets rotation',
    rot1.length === 1 && rot1[0].patch.x === undefined && rot1[0].patch.y === undefined && rot1[0].patch.rotation === 90, rot1)
  const rot180 = rotatePatches([r1], ['r1'], 180)
  check('rotate 180 sets rotation 180', rot180[0].patch.rotation === 180)
  const multiRot = rotatePatches([r1, r2], ['r1', 'r2'], 180)
  // Union box [100..380] x [100..290] centre (240,195). r1 centre (150,130) -> (330,260) -> x 280,y230.
  const r1p = multiRot.find((item) => item.localId === 'r1')!.patch
  const r2p = multiRot.find((item) => item.localId === 'r2')!.patch
  check('multi rotate 180 turns around the selection centre',
    near(r1p.x!, 280) && near(r1p.y!, 230) && near(r2p.x!, 100) && near(r2p.y!, 100)
    && r1p.rotation === 180 && r2p.rotation === 180, multiRot)
  check('font size ladder steps and clamps',
    FONT_SIZE_LADDER.join(',') === '12,14,18,24,36,48,72,96'
    && stepFontSize(14, 1) === 18 && stepFontSize(14, -1) === 12 && stepFontSize(12, -1) === 12
    && stepFontSize(96, 1) === 96 && stepFontSize(15, 1) === 18 && stepFontSize(15, -1) === 14)
  check('text styling targets shapes, notes and text only',
    isTextStyleTarget(r1) && isTextStyleTarget(stickyTarget) && isTextStyleTarget(textTarget) && !isTextStyleTarget(connectorSrc))
  check('board style keys include the new text styles',
    BOARD_STYLE_KEYS.shape.includes('italic') && BOARD_STYLE_KEYS.shape.includes('underline')
    && BOARD_STYLE_KEYS.shape.includes('strikethrough'))
}

{
  const flat = (opts: Parameters<typeof buildContextMenu>[0]) => {
    const model = buildContextMenu(opts)
    return { model, items: flattenMenuEntries(model.items), ids: flattenMenuEntries(model.items).map((item) => item.id) }
  }
  const object = flat({ kind: 'object', canPaste: false, hasStyleClipboard: false })
  for (const id of ['copy', 'copy-image', 'paste', 'duplicate', 'layer-up', 'layer-down', 'layer-top', 'layer-bottom', 'copy-style', 'paste-style', 'flip-h', 'flip-v', 'rotate-cw', 'rotate-ccw', 'rotate-180', 'lock', 'delete']) {
    check(`object menu contains ${id}`, object.ids.includes(id), object.ids)
  }
  check('object menu paste and paste-style disabled when empty', object.items.find((i) => i.id === 'paste')!.disabled === true
    && object.items.find((i) => i.id === 'paste-style')!.disabled === true)
  check('object menu shows shortcuts', object.items.find((i) => i.id === 'copy')!.shortcut === '⌘C'
    && object.items.find((i) => i.id === 'lock')!.shortcut === '⌘⌥L'
    && object.items.find((i) => i.id === 'layer-top')!.shortcut === '⌘]'
    && object.items.find((i) => i.id === 'rotate-cw')!.label === '顺时针旋转 90°')
  check('object menu lock label follows selected lock state',
    flat({ kind: 'object', selectedLocked: true }).items.find((i) => i.id === 'lock')!.label === '解锁')
  const connectorMenu = flat({ kind: 'connector', canPaste: true, hasStyleClipboard: true })
  check('connector menu has no flip items', !connectorMenu.ids.includes('flip-h') && !connectorMenu.ids.includes('flip-v')
    && connectorMenu.ids.includes('copy') && connectorMenu.ids.includes('rotate-cw') && connectorMenu.ids.includes('delete'))
  const blank = flat({ kind: 'blank', canPaste: false, commentsOpen: false, quickCreateVisible: true, gridVisible: false })
  check('blank menu labels follow the current state',
    blank.items.find((i) => i.id === 'toggle-comments')!.label === '显示评论'
    && blank.items.find((i) => i.id === 'toggle-quick-create')!.label === '隐藏快捷创建'
    && blank.items.find((i) => i.id === 'toggle-grid')!.label === '显示网格')
  check('blank menu lists zoom entries and disabled paste',
    ['paste', 'zoom-in', 'zoom-out', 'zoom-100', 'zoom-fit'].every((id) => blank.ids.includes(id))
    && blank.items.find((i) => i.id === 'paste')!.disabled === true
    && blank.items.find((i) => i.id === 'zoom-100')!.shortcut === '⌘0')
  const readOnlyObject = flat({ kind: 'object', readOnly: true })
  check('read-only object menu keeps only copy and copy-image',
    readOnlyObject.ids.join(',') === 'copy,copy-image', readOnlyObject.ids)
  const readOnlyBlank = flat({ kind: 'blank', readOnly: true })
  check('read-only blank menu keeps comments / grid / zoom only',
    readOnlyBlank.ids.includes('toggle-comments') && readOnlyBlank.ids.includes('zoom-fit')
    && !readOnlyBlank.ids.includes('paste') && !readOnlyBlank.ids.includes('toggle-quick-create'), readOnlyBlank.ids)
}

// ---------------------------------------------------------------------------------------
// M4 table object (PRD F-52..F-57)
// ---------------------------------------------------------------------------------------
{
  const table = createTableNode(40, 80, 420, 240, 7)
  const layout = tableLayout(table)
  check('table: new table is a 3×4 table object with normalized data',
    table.type === 'table' && table.subtype === 'table' && table.width === 420 && table.height === 240
      && layout.cols === 3 && layout.rows === 4
      && layout.colW.every((w) => near(w, 140)) && layout.rowH.every((h) => near(h, 60))
      && layout.colX.join(',') === '0,140,280' && layout.rowY.join(',') === '0,60,120,180', layout)
  check('table: creation minimum box is 240×120 (world units)',
    TABLE_MIN_WIDTH === 240 && TABLE_MIN_HEIGHT === 120 && TABLE_DEFAULT_COLS === 3 && TABLE_DEFAULT_ROWS === 4)
  check('table: default grid style is 1px #DEE0E3 solid and cell text defaults to left/top-aligned style',
    tableGridStyle(table).visible && tableGridStyle(table).stroke === '#DEE0E3'
      && tableGridStyle(table).strokeWidth === 1
      && tableResolvedCellStyle(table, layout, 0, 0).fontSize === 14
      && tableResolvedCellStyle(table, layout, 0, 0).textAlign === 'left')
  // A hit test in local and world coordinates; rotation round trip.
  const local = { x: 150, y: 70 }
  const rotated = { ...table, rotation: 30 }
  const world = { x: rotated.x + local.x, y: rotated.y + local.y }
  const rad = (30 * Math.PI) / 180
  const cx = rotated.x + rotated.width / 2, cy = rotated.y + rotated.height / 2
  const dx = world.x - cx, dy = world.y - cy
  const rotatedWorld = { x: cx + dx * Math.cos(rad) - dy * Math.sin(rad), y: cy + dx * Math.sin(rad) + dy * Math.cos(rad) }
  check('table: cell hit test maps world points (including a rotated table) to the right cell',
    JSON.stringify(tableCellAtWorld(table, world)) === JSON.stringify({ r: 1, c: 1 })
      && JSON.stringify(tableCellAtWorld(rotated, rotatedWorld)) === JSON.stringify({ r: 1, c: 1 })
      && tableCellAtWorld(table, { x: 39, y: 80 }) === null, tableCellAtWorld(rotated, rotatedWorld))

  // Resize scales the grid and text proportionally.
  const scaled = tableLayout({ ...table, width: 840, height: 480 })
  check('table: resizing the object scales columns, rows and text',
    near(scaled.colW[0], 280) && near(scaled.rowH[0], 120) && near(scaled.textScale, 2))
  const skewed = tableLayout({ ...table, width: 840, height: 240 })
  check('table: non-uniform resize keeps the smaller scale for text', near(skewed.textScale, 1))

  // Legacy / helper formats.
  const legacy = normalizeTableData({
    cols: 2, rows: 2,
    cells: { '0,0': 'A', '1,1': 'D' },
    merges: [{ r: 0, c: 0, rowSpan: 1, colSpan: 2 }],
    fills: { '0,0': '#F0F4FC' },
  }, 200, 100)
  check('table: reads legacy comma keys, legacy fills and object merges',
    legacy.cells['0:0'] === 'A' && legacy.cells['1:1'] === 'D'
      && legacy.merges.length === 1 && legacy.merges[0].colSpan === 2
      && legacy.cellStyles['0:0'].fill === '#F0F4FC', legacy)
  const fromRows = normalizeTableData({ cells: [['x', 'y'], ['z', '']] }, 200, 100)
  check('table: reads a 2D cells array and infers its grid', fromRows.cols === 2 && fromRows.rows === 2
    && fromRows.cells['0:1'] === 'y' && fromRows.cells['1:0'] === 'z' && fromRows.cells['1:1'] === undefined)

  // Render model: grid lines, fills, merged cell (no inner lines), wrapped text and style overrides.
  let data = tableDataOf(table)
  data = setTableCellText(data, 0, 0, '表头一')
  data = setTableCellText(data, 0, 1, '表头二')
  data = setTableCellText(data, 1, 0, '第一行\n换行')
  data = setTableCellText(data, 1, 1, 'B')
  data = setTableCellText(data, 2, 0, 'C')
  data = applyTableRangeStyle(data, { r1: 0, c1: 0, r2: 0, c2: 2 }, { fill: '#F0F4FC', bold: true, color: '#5178C6', textAlign: 'center' })
  const modelNode = { ...table, data: tableDataPatch(data) }
  const plainModel = tableRenderModel(modelNode)
  // 5 horizontal boundaries × 3 cells + 4 vertical boundaries × 4 rows = 15 + 16 = 31
  check('table render: grid has outer + inner lines and the cell fill/text are drawn',
    plainModel.gridVisible && plainModel.lines.length === 31
      && plainModel.fills.some((f) => f.name === 'table-bg' && f.fill === '#FFFFFF')
      && plainModel.fills.some((f) => f.name === 'cell-fill-0-0' && f.fill === '#F0F4FC')
      && plainModel.texts.length === 5
      && plainModel.texts.find((t) => t.r === 0 && t.c === 0)!.fill === '#5178C6'
      && plainModel.texts.find((t) => t.r === 0 && t.c === 0)!.fontStyle === 'bold'
      && plainModel.texts.find((t) => t.r === 0 && t.c === 0)!.align === 'center'
      && plainModel.texts.find((t) => t.r === 1 && t.c === 0)!.text === '第一行\n换行', plainModel.lines.length)
  const mergedData = mergeTableRange(data, { r1: 0, c1: 0, r2: 0, c2: 2 })!
  const mergedNode = { ...table, data: tableDataPatch(mergedData) }
  const mergedModel = tableRenderModel(mergedNode)
  const mergedLayout = tableLayout(mergedNode)
  check('table render: a merged cell has one text (row-major join) and no inner lines',
    mergedData.merges.length === 1 && mergedData.merges[0].colSpan === 3
      && mergedData.cells['0:0'] === '表头一\n表头二' && mergedData.cells['0:1'] === undefined
      && mergedModel.texts.filter((t) => t.r === 0).length === 1
      && mergedModel.texts.find((t) => t.r === 0)!.width > 2 * 140
      // 5 horizontal lines but row 0 collides only at outer edges: 5×3 - 2 internal ×2?       && mergedModel.lines.length < plainModel.lines.length
      && tableVisibleKey(mergedData, 0, 1) === '0:0'
      && tableCellBox(mergedLayout, 0, 2).width > 419, mergedModel.lines.length)
  // The internal vertical edges of the merged header (columns 1 and 2 in row 0) are gone; the
  // horizontal edges below it remain.
  const internalVertical = mergedModel.lines.filter((line) => {
    const [x1, y1, x2] = line.points
    return x1 === x2 && near(x1, 140) && near(y1, 0)
  })
  check('table render: grid lines inside the merged cell are skipped', internalVertical.length === 0)
  const noGrid = tableRenderModel({ ...mergedNode, style: { ...mergedNode.style, strokeStyle: 'none' } })
  check('table render: border 无 hides every grid line', !noGrid.gridVisible && noGrid.lines.length === 0)
  const dashed = tableRenderModel({ ...mergedNode, style: { ...mergedNode.style, strokeStyle: 'dashed', strokeWidth: 3, stroke: '#D25D5A' } })
  check('table render: border style/width/colour follow the table style',
    dashed.lines.every((line) => line.stroke === '#D25D5A' && line.strokeWidth === 3 && line.dash?.join(',') === '8,6'))
  const transparentBg = tableRenderModel({ ...mergedNode, style: { ...mergedNode.style, fill: 'transparent' } })
  check('table render: 无填充 removes the table background', !transparentBg.fills.some((f) => f.name === 'table-bg'))

  // Merge / split rules (A-8 / A-9).
  let grid = tableDataOf(table)
  grid = setTableCellText(grid, 0, 0, 'A1')
  grid = setTableCellText(grid, 0, 1, 'B1')
  grid = setTableCellText(grid, 1, 0, 'A2')
  grid = setTableCellText(grid, 1, 1, 'B2')
  grid = setTableCellText(grid, 0, 2, 'C1')
  check('table merge: a single cell cannot be merged, a 2×2 range can',
    !canMergeRange(grid, { r1: 0, c1: 0, r2: 0, c2: 0 })
      && canMergeRange(grid, { r1: 0, c1: 0, r2: 1, c2: 1 })
      && !canSplitRange(grid, { r1: 0, c1: 0, r2: 1, c2: 1 }))
  const merged2x2 = mergeTableRange(grid, { r1: 0, c1: 0, r2: 1, c2: 1 })!
  check('table merge: text is joined in row-major order with newlines; the merge is 2×2 at the top-left',
    merged2x2.cells['0:0'] === 'A1\nB1\nA2\nB2'
      && merged2x2.cells['0:1'] === undefined && merged2x2.cells['1:0'] === undefined && merged2x2.cells['1:1'] === undefined
      && merged2x2.cells['0:2'] === 'C1'
      && merged2x2.merges.length === 1 && merged2x2.merges[0].r === 0 && merged2x2.merges[0].c === 0
      && merged2x2.merges[0].rowSpan === 2 && merged2x2.merges[0].colSpan === 2
      && !canMergeRange(merged2x2, { r1: 0, c1: 0, r2: 1, c2: 1 })
      && canSplitRange(merged2x2, { r1: 0, c1: 0, r2: 1, c2: 1 }), merged2x2)
  const split = splitTableRange(merged2x2, { r1: 0, c1: 0, r2: 1, c2: 1 })!
  check('table split: the grid returns and the text stays in the top-left cell',
    split.merges.length === 0 && split.cells['0:0'] === 'A1\nB1\nA2\nB2'
      && split.cells['0:1'] === undefined && split.cells['1:0'] === undefined, split)
  // Merging across a partial merge expands the region so whole cells are kept.
  const partial = canMergeRange(merged2x2, { r1: 0, c1: 1, r2: 0, c2: 2 })
  check('table merge: a range touching a merged cell expands to whole cells', partial)
  const absorbed = mergeTableRange(merged2x2, { r1: 0, c1: 1, r2: 0, c2: 2 })!
  check('table merge: merging across a merge keeps its text once (row-major)',
    absorbed.merges.length === 1 && absorbed.merges[0].rowSpan === 2 && absorbed.merges[0].colSpan === 3
      && absorbed.cells['0:0'] === 'A1\nB1\nA2\nB2\nC1', absorbed.cells['0:0'])
  const colspan = tableDataOf(table)
  const styleApplied = applyTableRangeStyle(colspan, { r1: 1, c1: 0, r2: 1, c2: 2 }, { fill: '#FEF1CE', color: '#D25D5A', fontSize: 18, textAlign: 'right' })
  check('table style: per-cell style applies to a whole row range',
    styleApplied.cellStyles['1:0'].fill === '#FEF1CE' && styleApplied.cellStyles['1:2'].fontSize === 18
      && styleApplied.cellStyles['1:1'].textAlign === 'right' && styleApplied.cellStyles['0:0'] === undefined)
  const mergedStyle = applyTableRangeStyle(merged2x2, { r1: 0, c1: 1, r2: 0, c2: 1 }, { bold: true })
  check('table style: styling a covered cell writes the merged cell style', mergedStyle.cellStyles['0:0']?.bold === true && mergedStyle.cellStyles['0:1'] === undefined)
  const limited = setTableCellText(tableDataOf(table), 0, 0, 'x'.repeat(2000))
  check('table text: a cell is limited to 1,500 characters',
    limited.cells['0:0'].length === TABLE_MAX_CELL_LENGTH && TABLE_MAX_CELL_LENGTH === 1500)

  // Row / column insert and delete, geometry and merge adjustment.
  let opsData = tableDataOf(table)
  opsData = setTableCellText(opsData, 0, 0, 'top-left')
  opsData = setTableCellText(opsData, 1, 1, 'mid')
  opsData = mergeTableRange(opsData, { r1: 1, c1: 0, r2: 2, c2: 0 })!
  const insertedRow = insertTableRows(opsData, 1, 1, 420, 240)!
  check('table rows: inserting above grows rows and height, shifts cells and expands a merge inside',
    insertedRow.data.rows === 5 && near(insertedRow.height, 300) && insertedRow.data.rowHeights.length === 5
      && insertedRow.data.cells['0:0'] === 'top-left' && insertedRow.data.cells['2:1'] === 'mid'
      && insertedRow.data.merges.length === 1 && insertedRow.data.merges[0].r === 2 && insertedRow.data.merges[0].rowSpan === 2
      && near(tableLayout({ width: insertedRow.width, height: insertedRow.height, data: tableDataPatch(insertedRow.data) }).textScale, 1), insertedRow.data)
  const below = insertTableRows(tableDataOf(table), 4, 1, 420, 240)!
  check('table rows: inserting below appends a row', below.data.rows === 5 && below.data.cells['0:0'] === undefined)
  const deletedRow = deleteTableRow(insertedRow.data, 1, 420, 300)!
  check('table rows: deleting a row shrinks rows/height and keeps the other cells',
    deletedRow.data.rows === 4 && near(deletedRow.height, 240)
      && deletedRow.data.cells['0:0'] === 'top-left' && deletedRow.data.cells['1:1'] === 'mid'
      && deletedRow.data.merges.length === 1 && deletedRow.data.merges[0].r === 1 && deletedRow.data.merges[0].rowSpan === 2, deletedRow.data)
  const oneRow = deleteTableRow(deleteTableRow(deleteTableRow(deleteTableRow(tableDataOf(table), 0, 420, 240)!.data, 0, 420, 180)!.data, 0, 420, 120)!.data, 0, 420, 60)!
  check('table rows: the last row cannot be deleted', oneRow === null)
  const insertedCol = insertTableCols(opsData, 0, 1, 420, 240)!
  check('table cols: inserting before a column grows cols and width and shifts cells',
    insertedCol.data.cols === 4 && near(insertedCol.width, 560)
      && insertedCol.data.cells['1:2'] === 'mid' && insertedCol.data.merges[0].colSpan === 1,
    insertedCol.data.cells)
  const deletedCol = deleteTableCol(insertedCol.data, 0, 560, 240)!
  check('table cols: deleting a column shrinks width and shifts cells back',
    deletedCol.data.cols === 3 && near(deletedCol.width, 420) && deletedCol.data.cells['1:1'] === 'mid', deletedCol.data)
  check('table cols: the last column cannot be deleted',
    deleteTableCol(deleteTableCol(deleteTableCol(tableDataOf(table), 0, 420, 240)!.data, 0, 280, 240)!.data, 0, 140, 240) === null)
  check('table limits: 100×100 is the largest grid',
    insertTableRows(normalizeTableData({ cols: 3, rows: 100 }, 420, 240), 0, 1, 420, 240) === null
      && insertTableCols(normalizeTableData({ cols: 100, rows: 4 }, 420, 240), 0, 1, 420, 240) === null)

  // Text wrap grows the row height.
  const wrapNode = { ...table, data: tableDataPatch(tableDataOf(table)) }
  const longText = '这是一段很长的单元格文字，需要在单元格内部自动换行显示，行高不足时应该自动增大。'.repeat(3)
  const withLong = setTableCellText(tableDataOf(wrapNode), 1, 0, longText)
  const fitted = fitTableRowHeight({ ...wrapNode, data: tableDataPatch(withLong) }, 1, 0)
  check('table text: wrapped text grows the row height (and keeps the text scale)',
    !!fitted && fitted.height > 240 + 1
      && near(tableLayout({ width: 420, height: fitted!.height, data: tableDataPatch(fitted!.data) }).textScale, 1)
      && fitted!.data.cells['1:0'] === longText, fitted?.height)
  const shortFit = fitTableRowHeight({ ...wrapNode, data: tableDataPatch(setTableCellText(tableDataOf(wrapNode), 1, 0, '短')) }, 1, 0)
  check('table text: short text needs no extra height', shortFit === null)

  // D-E5-1: merging cells whose joined text needs more lines grows the rows (V5 scenario:
  // six single-line cells in rows 0..1 merged into one 2×3 cell, table 420×240).
  {
    let d = tableDataOf(table)
    const six: [number, number, string][] = [[0, 0, 'A1'], [0, 1, 'B1'], [0, 2, 'C1'], [1, 0, 'A2'], [1, 1, 'B2'], [1, 2, 'C2']]
    for (const [r, c, text] of six) d = setTableCellText(d, r, c, text)
    const plainNode = { ...table, data: tableDataPatch(d) }
    const merged = mergeTableRangeAndFit(plainNode, { r1: 0, c1: 0, r2: 1, c2: 2 })!
    check('table merge fit: a 2×3 merge joins the six texts row-major',
      !!merged && merged.data.cells['0:0'] === 'A1\nB1\nC1\nA2\nB2\nC2'
        && merged.data.merges.length === 1 && merged.data.merges[0].rowSpan === 2 && merged.data.merges[0].colSpan === 3
        && merged.range.r1 === 0 && merged.range.r2 === 1 && merged.range.c1 === 0 && merged.range.c2 === 2, merged?.data)
    const mergedLayout = tableLayout({ width: merged.width, height: merged.height, data: tableDataPatch(merged.data) })
    const mergedBox = tableCellBox(mergedLayout, 0, 0)
    const sixLines = 6 * 14 * TABLE_LINE_HEIGHT
    check('table merge fit: the table grows so all six lines fit the merged cell (no clipping)',
      merged.height > 240 && mergedBox.height >= sixLines + TABLE_CELL_PADDING * 2
        && near(mergedLayout.textScale, 1)
        && merged.data.baseHeight != null && near(merged.data.baseHeight! / 240, merged.height / 240, 1e-6),
      { height: merged.height, boxHeight: mergedBox.height, baseHeight: merged.data.baseHeight })
    const rowsRest = mergedLayout.rowH.slice(2)
    check('table merge fit: rows outside the merge keep their pixel height',
      rowsRest.every((h) => near(h, 60)), rowsRest)
    const mergedModel = tableRenderModel({ ...table, width: merged.width, height: merged.height, data: tableDataPatch(merged.data) })
    const mergedText = mergedModel.texts.find((text) => text.key === '0:0')!
    check('table merge fit: the Konva text box is tall enough for every line',
      !!mergedText && mergedText.height >= sixLines && mergedText.height <= mergedBox.height,
      { textHeight: mergedText?.height, boxHeight: mergedBox.height })
  }

  // D-E5-1: a large bold font with wrapped multi-cell text also fits after merging.
  {
    let d = tableDataOf(table)
    d = setTableCellText(d, 0, 0, '大字号标题')
    d = setTableCellText(d, 0, 1, '第二格很长的一段文字需要换行显示')
    d = setTableCellText(d, 1, 0, '第三格内容')
    d = setTableCellText(d, 1, 1, '第四格内容也写长一些')
    d = applyTableRangeStyle(d, { r1: 0, c1: 0, r2: 0, c2: 0 }, { fontSize: 24, bold: true })
    const bigNode = { width: 420, height: 240, style: table.style, data: tableDataPatch(d) }
    const merged = mergeTableRangeAndFit(bigNode, { r1: 0, c1: 0, r2: 1, c2: 1 })!
    const mergedLayout = tableLayout({ width: 420, height: merged.height, data: tableDataPatch(merged.data) })
    const box = tableCellBox(mergedLayout, 0, 0)
    const text = merged.data.cells['0:0']
    const resolved = tableResolvedCellStyle(bigNode, mergedLayout, 0, 0)
    const fullWidthLines = estimateWrappedLineCount(text, 24, Math.max(10, box.width - TABLE_CELL_PADDING * 2), true)
    const needed = fullWidthLines * 24 * TABLE_LINE_HEIGHT + TABLE_CELL_PADDING * 2
    const model = tableRenderModel({ ...table, width: 420, height: merged.height, data: tableDataPatch(merged.data) })
    const textConfig = model.texts.find((item) => item.key === '0:0')!
    check('table merge fit: large bold multi-cell text wraps and the merged cell grows to fit it',
      resolved.fontSize === 24 && resolved.bold && merged.height > 240 && box.height >= needed
        && textConfig.height >= fullWidthLines * 24 * TABLE_LINE_HEIGHT && near(mergedLayout.textScale, 1),
      { height: merged.height, boxHeight: box.height, needed, fullWidthLines, textHeight: textConfig.height })
  }

  // Selection bands, range boxes and the row / column handles.
  const bandData = tableDataOf(table)
  const rowBand = bandRange(bandData, 'row', 1, 2)
  const colBand = bandRange(bandData, 'col', 0, 0)
  check('table selection: row and column bands span the whole table',
    rowBand.r1 === 1 && rowBand.r2 === 2 && rowBand.c1 === 0 && rowBand.c2 === 2
      && colBand.c1 === 0 && colBand.c2 === 0 && colBand.r1 === 0 && colBand.r2 === 3,
    { rowBand, colBand })
  const box = tableRangeBox(layout, 1, 1, 2, 2)
  check('table selection: a range box matches the cell edges',
    box.x === 140 && box.y === 60 && box.width === 280 && box.height === 120, box)
  const handles = { rows: [], cols: [] } as { rows: { index: number; x: number; y: number }[]; cols: { index: number; x: number; y: number }[] }
  const tableHandles = tableBandHandleAt(table, { x: table.x - TABLE_HANDLE_OFFSET, y: table.y + 30 }, 1)
  const colHandles = tableBandHandleAt(table, { x: table.x + 70, y: table.y - TABLE_HANDLE_OFFSET }, 1)
  check('table handles: a row dot sits at the left edge midpoint and a column dot at the top edge midpoint',
    JSON.stringify(tableHandles) === JSON.stringify({ axis: 'row', index: 0 })
      && JSON.stringify(colHandles) === JSON.stringify({ axis: 'col', index: 0 })
      && tableBandHandleAt(table, { x: table.x + 70, y: table.y + 30 }, 1) === null, { tableHandles, colHandles })
  void handles

  // Serialization: patch round trips through normalize; a copied table data is independent.
  const patched = tableDataPatch(merged2x2)
  const reread = normalizeTableData(patched, 420, 240)
  check('table serialization: tableDataPatch round-trips cols/rows/widths/cells/merges/styles',
    reread.cols === 3 && reread.rows === 4 && reread.cells['0:0'] === 'A1\nB1\nA2\nB2'
      && reread.merges.length === 1
      && JSON.stringify(reread.cellStyles) === JSON.stringify(merged2x2.cellStyles)
      && JSON.stringify(reread.colWidths) === JSON.stringify(merged2x2.colWidths)
      && tableCellAtWorld({ ...table, data: patched }, { x: 50, y: 100 })!.r === 0)
  const copySource = tableDataOf(table)
  const copyPatch = tableDataPatch(copySource)
  ;(copyPatch.cells as Record<string, string>)['9:9'] = 'mutated'
  check('table serialization: tableDataPatch returns fresh copies', copySource.cells['9:9'] === undefined
    && (copyPatch.merges as unknown[]).length === 0)
  check('table: tableDataPatch keeps baseWidth/baseHeight for proportional text scaling',
    copyPatch.baseWidth === 420 && copyPatch.baseHeight === 240)
  // Connections snap to the four edge midpoint ports of a table (PRD F-38).
  const snapRight = snapPortAt([table], { x: table.x + table.width + 4, y: table.y + table.height / 2 }, 1)
  const snapTop = snapPortAt([table], { x: table.x + table.width / 2, y: table.y - 4 }, 1)
  const snapBottom = snapPortAt([table], { x: table.x + table.width / 2, y: table.y + table.height + 4 }, 1)
  const snapLeft = snapPortAt([table], { x: table.x - 4, y: table.y + table.height / 2 }, 1)
  check('table: connector endpoints snap to the four edge-midpoint ports',
    snapRight?.port === 'right' && near(snapRight.point.x, table.x + table.width) && near(snapRight.point.y, table.y + table.height / 2)
      && snapTop?.port === 'top' && near(snapTop.point.y, table.y)
      && snapBottom?.port === 'bottom' && near(snapBottom.point.y, table.y + table.height)
      && snapLeft?.port === 'left' && near(snapLeft.point.x, table.x),
    { snapRight, snapTop, snapBottom, snapLeft })
  void TABLE_CELL_PADDING
}

// ---------------------------------------------------------------------------------------
// E6: brush / highlighter / freehand stroke model (PRD F-58..F-61, A-16).
// ---------------------------------------------------------------------------------------
{
  check('F-59 nine brush colours and defaults',
    JSON.stringify(BRUSH_COLORS) === JSON.stringify(['#2B2F36', '#646A73', '#BBBFC4', '#9F6FF1', '#5083FB', '#32A645', '#FFE928', '#ED6D0C', '#F54A45'])
    && BRUSH_DEFAULT_COLOR === '#F54A45' && HIGHLIGHTER_DEFAULT_COLOR === '#FFE928'
    && BRUSH_DEFAULT_WIDTH === 2 && BRUSH_MIN_WIDTH === 1 && BRUSH_MAX_WIDTH === 16
    && HIGHLIGHTER_OPACITY === 0.35 && HIGHLIGHTER_WIDTH_FACTOR === 2)
  const def = defaultBrushSettings()
  check('F-58/F-59 default settings: pen red 2px, highlighter yellow 2px, pen active',
    def.mode === 'pen' && def.pen.color === '#F54A45' && def.pen.width === 2
    && def.highlighter.color === '#FFE928' && def.highlighter.width === 2)
  check('A-16 thickness clamps to 1..16 and normalizes bad settings',
    clampBrushWidth(0) === 1 && clampBrushWidth(16) === 16 && clampBrushWidth(99) === 16
    && clampBrushWidth('abc') === 2 && normalizeBrushSettings({ mode: 'nope', pen: { color: 'bad', width: 99 } }).mode === 'pen'
    && normalizeBrushSettings({ pen: { color: 'bad', width: 99 } }).pen.width === 16
    && normalizeBrushSettings({ pen: { color: '#2B2F36', width: 4 } }).pen.color === '#2B2F36')
  const storage = new Map<string, string>()
  const stub = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v) } }
  const custom = { mode: 'highlighter' as const, pen: { color: '#5083FB', width: 5 }, highlighter: { color: '#FFE928', width: 3 } }
  writeBrushSettingsPref(custom, stub)
  check('F-58/F-59 brush settings persist (recent sub-tool / colour / width)',
    JSON.stringify(readBrushSettingsPref(stub)) === JSON.stringify(custom))
}

{
  // Douglas-Peucker simplification: a straight run collapses to its ends; bends survive.
  const line = Array.from({ length: 51 }, (_, index) => ({ x: index * 2, y: 0 }))
  const simple = simplifyStroke(line, 0.75)
  check('F-59 straight sampled stroke simplifies to its endpoints',
    simple.length === 2 && simple[0].x === 0 && simple[1].x === 100, simple)
  const bend = [{ x: 0, y: 0 }, { x: 10, y: 6 }, { x: 20, y: 12 }, { x: 30, y: 6 }, { x: 40, y: 0 }]
  const bent = simplifyStroke(bend, 0.75)
  check('F-59 bend keeps its corner point and endpoints',
    bent.length === 3 && bent[0].x === 0 && bent[1].x === 20 && bent[1].y === 12 && bent[2].x === 40, bent)
  check('F-59 single point stays a dot; duplicates are removed',
    simplifyStroke([{ x: 5, y: 5 }]).length === 1
    && simplifyStroke([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 3, y: 1 }]).length === 2)
  const many = Array.from({ length: 2500 }, (_, index) => ({ x: index, y: (index % 2) * 4 }))
  check('F-59 stroke points are capped for a small op payload',
    limitStrokePoints(many, 1000).length === 1000 && limitStrokePoints(many, 1000)[0].x === 0
    && limitStrokePoints(many, 1000).at(-1)!.x === 2499)
}

{
  const world = [{ x: 100, y: 50 }, { x: 140, y: 50 }, { x: 180, y: 90 }]
  const pen = createFreehandNode(world, 'pen', { color: '#F54A45', width: 2 }, 7)
  const box = strokeBounds(world)
  check('F-59 pen stroke is a shape/freehand object with world-unit bbox',
    pen.type === 'shape' && pen.subtype === 'freehand' && isFreehandShape(pen)
    && pen.x === box.x && pen.y === box.y && pen.width === box.width && pen.height === box.height
    && pen.data.mode === 'pen' && Array.isArray(pen.data.points) && pen.zIndex === 7, pen)
  check('F-59 pen style reuses stroke / strokeWidth / opacity with defaults',
    pen.style.stroke === '#F54A45' && pen.style.strokeWidth === 2 && pen.style.opacity === 1
    && freehandUserWidth(pen) === 2 && freehandEffectiveWidth(pen) === 2
    && freehandOpacity(pen) === 1 && freehandStrokeColor(pen) === '#F54A45')
  const local = freehandLocalPoints(pen)
  check('F-59 stored points are relative to the bbox and reconstruct the world points',
    local.length === 3 && local[0].x === 0 && local[0].y === 0
    && JSON.stringify(freehandWorldPoints(pen).map((p) => [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]))
      === JSON.stringify(world.map((p) => [p.x, p.y])), local)
  const high = createFreehandNode(world, 'highlighter', { color: '#FFE928', width: 3 }, 8)
  check('F-59/F-61 highlighter stores the chosen width, opacity 0.35 and draws 2x wide',
    high.style.stroke === '#FFE928' && high.style.strokeWidth === 3 && high.style.opacity === 0.35
    && freehandUserWidth(high) === 3 && freehandEffectiveWidth(high) === 6 && freehandOpacity(high) === 0.35)
  const horizontal = createFreehandNode([{ x: 10, y: 20 }, { x: 60, y: 20 }], 'pen', { color: '#000000', width: 2 }, 9)
  check('F-59 a flat stroke keeps a 1px frame and all points inside it',
    horizontal.height === 1 && horizontal.width === 50 && freehandLocalPoints(horizontal).every((p) => p.y >= 0 && p.y <= 1),
    { width: horizontal.width, height: horizontal.height, points: freehandLocalPoints(horizontal) })
  const dot = createFreehandNode([{ x: 30, y: 40 }], 'pen', { color: '#F54A45', width: 4 }, 10)
  check('F-59 a click without a drag makes a one-point dot centred in its 1x1 frame',
    freehandLocalPoints(dot).length === 1 && dot.width === 1 && dot.height === 1
    && freehandLocalPoints(dot)[0].x === 0.5 && freehandLocalPoints(dot)[0].y === 0.5, dot)
  // Serialization: the wire payload keeps type/subtype/style/data; reload reads them back.
  const raw = nodeToPayload(pen) as Record<string, unknown>
  const reloaded = nodeFromServer({ ...raw, id: 77 })
  check('F-59 freehand serializes and reloads with style and points intact',
    raw.type === 'shape' && raw.subtype === 'freehand'
    && JSON.stringify(reloaded.data.points) === JSON.stringify(pen.data.points)
    && reloaded.style.stroke === '#F54A45' && reloaded.style.strokeWidth === 2 && reloaded.style.opacity === 1
    && isFreehandShape(reloaded) && reloaded.serverId === 77)
  // Copy / paste: a fresh copy with new id, offset position and an independent points array.
  const clip = makeClipboard(1, [pen], [pen.localId])
  const plan = clip ? planPaste(clip, 24) : null
  const pasted = plan?.nodes[0]
  check('F-61 freehand copies and pastes with its points and width',
    !!clip && !!plan && !!pasted && pasted.localId !== pen.localId && pasted.x === pen.x + 24 && pasted.y === pen.y + 24
    && JSON.stringify(pasted.data.points) === JSON.stringify(pen.data.points)
    && pasted.style.strokeWidth === 2 && pasted.data.mode === 'pen'
    && pasted.data.points !== pen.data.points)
  // 8-way resize: local points scale with the box; the stroke width stays (F-61).
  const bigger = { ...pen, width: pen.width * 2, height: pen.height * 2 }
  const scaled = scaleFreehandPoints(local, pen, bigger)
  check('F-61 resize scales freehand points and keeps the stroke width',
    scaled.length === 3 && scaled[0].x === 0 && scaled[0].y === 0
    && scaled[1].x === 80 && scaled[1].y === 0 && scaled[2].x === 160 && scaled[2].y === 80
    && freehandEffectiveWidth({ ...pen, data: { ...pen.data, points: scaled } }) === 2
    && freehandStrokeColor(pen) === '#F54A45')
  // Rotation: points stay in the local frame, the rotation turns them around the box centre.
  const center = { x: pen.x + pen.width / 2, y: pen.y + pen.height / 2 }
  const rotated = { ...pen, rotation: 90 }
  const rw = freehandWorldPoints(rotated)
  check('F-61 rotation turns the stroke around the box centre with width unchanged',
    Math.abs(rw[0].x - (center.x - (world[0].y - center.y))) < 1e-6
    && Math.abs(rw[0].y - (center.y + (world[0].x - center.x))) < 1e-6
    && freehandEffectiveWidth(rotated) === 2 && freehandUserWidth(rotated) === 2)
  const back = freehandWorldToLocal(rotated, rw[2])
  check('F-61 world/local mapping round-trips a rotated stroke',
    Math.abs(back.x - local[2].x) < 1e-6 && Math.abs(back.y - local[2].y) < 1e-6)
}

{
  // Hit test: polyline distance with tolerance = stroke width + 4 (F-61).
  const pen = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }], 'pen', { color: '#F54A45', width: 2 }, 1)
  check('F-61 hit tolerance is width + 4px around the stroke polyline',
    isFreehandHit(pen, { x: 50, y: 5.5 }) && !isFreehandHit(pen, { x: 50, y: 6.5 })
    && !isFreehandHit(pen, { x: 50, y: -6.5 }) && isFreehandHit(pen, { x: 0, y: 6 }) && isFreehandHit(pen, { x: 100, y: -6 }))
  const thick = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }], 'pen', { color: '#F54A45', width: 4 }, 2)
  check('F-61 a thicker stroke has a wider hit tolerance (4 + 4)',
    isFreehandHit(thick, { x: 50, y: 7.5 }) && !isFreehandHit(thick, { x: 50, y: 8.5 }))
  const high = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }], 'highlighter', { color: '#FFE928', width: 2 }, 3)
  check('F-61 highlighter hit uses its 2x visual width (4 + 4)',
    isFreehandHit(high, { x: 50, y: 7.5 }) && !isFreehandHit(high, { x: 50, y: 8.5 }))
  const diag = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 100 }], 'pen', { color: '#F54A45', width: 2 }, 4)
  const offDiagonal = distanceToPolyline({ x: 50, y: 56 }, [{ x: 0, y: 0 }, { x: 100, y: 100 }])
  check('F-61 diagonal stroke hit follows the polyline, not its bounding box',
    isFreehandHit(diag, { x: 50, y: 50 }) && !isFreehandHit(diag, { x: 50, y: 10 })
    && Math.abs(offDiagonal - 6 / Math.SQRT2) < 1e-9 && isFreehandHit(diag, { x: 50, y: 54 }))
  const rotated = { ...diag, rotation: 90 }
  // The diagonal (0,0)-(100,100) turns around its box centre (50,50) to (100,0)-(0,100).
  check('F-61 a rotated stroke is hit where it is drawn, not at its old place',
    !isFreehandHit(rotated, { x: 0, y: 0 }) && isFreehandHit(rotated, { x: 50, y: 50 })
    && isFreehandHit(rotated, { x: 100, y: 0 }) && isFreehandHit(rotated, { x: 0, y: 100 })
    && !isFreehandHit(rotated, { x: 50, y: 10 }) && freehandWorldPoints(rotated).length === 2)
  check('F-61 a non-freehand shape never hits as freehand',
    !isFreehandHit(createShapeNode('rect', 0, 0, 1), { x: 0, y: 0 }) && !isFreehandHit(pen as BoardNode, { x: 500, y: 500 }))
}

{
  // Eraser: the whole stroke is hit when the dragged trail comes within its radius (F-60).
  const pen = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }], 'pen', { color: '#F54A45', width: 2 }, 1)
  check('F-60 eraser path crossing a stroke hits the whole stroke',
    eraserHitsStroke([{ x: 50, y: -20 }, { x: 50, y: 20 }], pen, 8)
    && eraserHitsStroke([{ x: 20, y: 5 }], pen, 8))
  check('F-60 eraser path away from the stroke leaves it alone',
    !eraserHitsStroke([{ x: 50, y: 20 }, { x: 50, y: 40 }], pen, 8)
    && !eraserHitsStroke([{ x: -20, y: -20 }, { x: -40, y: 10 }], pen, 8))
  // The stroke (0,0)-(100,0) turns around its box centre (50,0.5) to a vertical stroke
  // around x=50; a trail near the old horizontal place no longer erases it.
  const rotated = { ...pen, rotation: 90 }
  check('F-60 eraser tests the stroke in world space (rotated stroke)',
    eraserHitsStroke([{ x: 40, y: 50 }, { x: 60, y: 50 }], rotated, 8)
    && !eraserHitsStroke([{ x: 10, y: -10 }, { x: 10, y: 10 }], rotated, 8))
  const rect = createShapeNode('rect', 0, 0, 2)
  const table = { ...rect, type: 'table' as const }
  const text = { ...rect, type: 'text' as const }
  const connector = createConnectorNode({ x: 0, y: 0 }, { x: 100, y: 0 }, 3)
  check('F-60 eraser never hits shapes, tables, text or connectors',
    !eraserHitsStroke([{ x: 0, y: 0 }], rect as BoardNode, 8)
    && !eraserHitsStroke([{ x: 0, y: 0 }], table, 8)
    && !eraserHitsStroke([{ x: 0, y: 0 }], text, 8)
    && !eraserHitsStroke([{ x: 50, y: 0 }], connector, 8))
  check('F-60 polyline distance handles points and segments',
    polylineDistance([{ x: 5, y: 0 }], [{ x: 3, y: 4 }, { x: 10, y: 4 }]) === 4
    && polylineDistance([{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 5, y: -3 }, { x: 5, y: 3 }]) === 0)
  // Ops: one insert for a stroke; resize points via updateData; style change via updateStyle.
  const insert = insertOp(pen)
  const wireNode = insert.payload.node as Record<string, unknown>
  const insertData = wireNode.data as { mode: string; points: unknown[] }
  check('F-59 one stroke is one insert op carrying subtype / points / mode / style',
    insert.type === 'insert' && wireNode.type === 'shape' && wireNode.subtype === 'freehand'
    && insertData.mode === 'pen' && insertData.points.length === 2
    && (wireNode.style as Record<string, unknown>).stroke === '#F54A45'
    && (wireNode.style as Record<string, unknown>).strokeWidth === 2)
  const resizedPoints = [{ x: 0, y: 0 }, { x: 200, y: 0 }]
  const pointsOp = updateDataOp(pen.localId, { points: resizedPoints }, pen.data)
  const inverse = inverseDataPatch(pointsOp.payload.data as Record<string, unknown>, pen.data as Record<string, unknown>)
  check('F-61 resizing writes points in the same step with a restorable prior',
    pointsOp.type === 'updateData' && (pointsOp.payload.data as { points: unknown[] }).points.length === 2
    && JSON.stringify(inverse.data.points) === JSON.stringify(pen.data.points)
    && JSON.stringify(pointsOp.prior?.data) === JSON.stringify(pen.data))
  const styleOp = updateStyleOp(pen.localId, { stroke: '#5083FB', strokeWidth: 6 }, { stroke: '#F54A45', strokeWidth: 2 })
  const second = createFreehandNode([{ x: 0, y: 50 }, { x: 100, y: 50 }], 'pen', { color: '#F54A45', width: 2 }, 2)
  check('F-61 restyling a stroke writes style only and can be undone',
    styleOp.type === 'updateStyle' && (styleOp.payload.style as Record<string, unknown>).stroke === '#5083FB'
    && (styleOp.prior?.style as Record<string, unknown>).stroke === '#F54A45'
    && JSON.stringify(removeOp([pen.localId, second.localId]).payload.nodeIds) === JSON.stringify([pen.localId, second.localId]))
  // A stroke re-coloured / re-weighted from the floating toolbar stays freehand with the new style.
  const restyled = { ...pen, style: { ...pen.style, stroke: '#5083FB', strokeWidth: 6 } }
  check('F-61 restyling a stroke changes colour / width only',
    isFreehandShape(restyled) && freehandStrokeColor(restyled) === '#5083FB' && freehandEffectiveWidth(restyled) === 6
    && JSON.stringify(restyled.data.points) === JSON.stringify(pen.data.points))
}


// E12: deterministic obstacle-avoiding connector routing (polyline / rightAngle / curve;
// straight stays straight; no-obstacle paths unchanged; deterministic; bounds follow route).
{
  const mkShape = (
    localId: string, serverId: number, x: number, y: number, width: number, height: number,
    extra: Partial<BoardNode> = {},
  ): BoardNode => ({
    localId, serverId, tempId: null, type: 'shape', subtype: 'rect', x, y, width, height,
    rotation: 0, zIndex: 1, text: '', style: {}, data: {}, parentId: null, ...extra,
  })
  const segHitsOpenRect = (
    a: { x: number; y: number }, b: { x: number; y: number },
    box: { x: number; y: number; width: number; height: number }, inflate = 0,
  ): boolean => {
    const eps = 1e-6
    const left = box.x - inflate + eps
    const right = box.x + box.width + inflate - eps
    const top = box.y - inflate + eps
    const bottom = box.y + box.height + inflate - eps
    if (right <= left || bottom <= top) return false
    const dx = b.x - a.x
    const dy = b.y - a.y
    let t0 = 0
    let t1 = 1
    const clip = (p: number, q: number): boolean => {
      if (Math.abs(p) < 1e-12) return q >= 0
      const r = q / p
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r }
      else { if (r < t0) return false; if (r < t1) t1 = r }
      return true
    }
    if (!clip(-dx, a.x - left) || !clip(dx, right - a.x) || !clip(-dy, a.y - top) || !clip(dy, bottom - a.y)) return false
    return t1 - t0 > 1e-9
  }
  const pathHitsAny = (
    path: { x: number; y: number }[], boxes: readonly { x: number; y: number; width: number; height: number }[], inflate = 0,
  ): string | null => {
    for (let index = 0; index + 1 < path.length; index += 1) {
      for (let k = 0; k < boxes.length; k += 1) {
        if (segHitsOpenRect(path[index], path[index + 1], boxes[k], inflate)) return `${index}:${k}`
      }
    }
    return null
  }
  const routedConnector = (
    route: 'straight' | 'polyline' | 'rightAngle' | 'curve',
    from: { x: number; y: number }, to: { x: number; y: number },
    data: Record<string, unknown> = {},
  ): BoardNode => {
    const node = createConnectorNode(from, to, 5, { lineShape: route })
    node.localId = 'conn'
    node.serverId = 100
    node.tempId = null
    node.data = {
      ...node.data,
      fromPort: 'right', toPort: 'left',
      fromPortDir: { x: 1, y: 0 }, toPortDir: { x: -1, y: 0 },
      fromNodeId: 1, toNodeId: 2,
      ...data,
    }
    return node
  }

  // Scene: A (0..120 x 0..80) -> B (400..520 x 0..80), C (220..340 x 0..80) blocks the line.
  const A = mkShape('a', 1, 0, 0, 120, 80)
  const C = mkShape('c', 3, 220, 0, 120, 80)
  const B = mkShape('b', 2, 400, 0, 120, 80)
  const nodes = [A, C, B]
  const obstacles = connectorObstacles(nodes)
  const from = { x: 120, y: 40 }
  const to = { x: 400, y: 40 }

  check('connectorObstacles keeps closed shapes/text/notes/tables and skips connectors/groups/line/freehand',
    connectorObstacles([
      A,
      { ...mkShape('grp', 4, 0, 0, 10, 10, { type: 'group', subtype: 'group' }) },
      { ...mkShape('ln', 5, 0, 0, 80, 50, { subtype: 'line' }) },
      { ...mkShape('fh', 6, 0, 0, 80, 50, { subtype: 'freehand' }) },
      { ...mkShape('tx', 7, 0, 0, 80, 30, { type: 'text', subtype: 'text' }) },
      { ...mkShape('st', 8, 0, 0, 80, 50, { type: 'sticky', subtype: 'note' }) },
      { ...mkShape('tb', 9, 0, 0, 120, 80, { type: 'table', subtype: 'table' }) },
      { ...mkShape('cn', 10, 0, 0, 100, 0, { type: 'connector', subtype: 'connector' }) },
    ]).length === 4)

  // No obstacle: the old path is returned unchanged (both empty obstacles and a far obstacle).
  for (const route of ['polyline', 'rightAngle', 'curve', 'straight'] as const) {
    const conn = routedConnector(route, from, to)
    const old = connectorPath(conn)
    const far = connectorObstacles([A, B, mkShape('far', 9, 900, 900, 50, 50)])
    check(`${route}: without obstacles (or with a far obstacle) the old path is unchanged`,
      JSON.stringify(connectorPath(conn)) === JSON.stringify(old)
      && JSON.stringify(connectorPath(conn, [])) === JSON.stringify(old)
      && JSON.stringify(connectorPath(conn, far)) === JSON.stringify(old))
  }

  // Right angle: obstacle C forces a detour; every segment orthogonal, clear by the margin.
  const rightConn = routedConnector('rightAngle', from, to)
  const rightOld = connectorPath(rightConn)
  const rightPath = connectorPath(rightConn, obstacles)
  let rightOrthogonal = true
  for (let index = 1; index < rightPath.length; index += 1) {
    const a = rightPath[index - 1], b = rightPath[index]
    if (Math.abs(a.x - b.x) > 1e-6 && Math.abs(a.y - b.y) > 1e-6) rightOrthogonal = false
  }
  check('rightAngle: obstacle between the ports re-plans the route',
    JSON.stringify(rightPath) !== JSON.stringify(rightOld)
    && rightOrthogonal && rightPath.length >= 4, rightPath)
  pointNear(rightPath[0], from, 'rightAngle avoiding route starts at the source port')
  pointNear(rightPath[rightPath.length - 1], to, 'rightAngle avoiding route ends at the target port')
  check('rightAngle avoiding route leaves right port (+x) and enters left port from the left',
    rightPath[1].x > rightPath[0].x && near(rightPath[1].y, 40)
    && rightPath[rightPath.length - 2].x < 400 && near(rightPath[rightPath.length - 2].y, 40),
    rightPath.slice(0, 2).concat(rightPath.slice(-2)))
  check('rightAngle avoiding route does not enter any obstacle AABB (source, target, blocker)',
    pathHitsAny(rightPath, [A, C, B]) === null, pathHitsAny(rightPath, [A, C, B]))
  check('rightAngle avoiding route keeps the 12-unit margin from the blocker',
    pathHitsAny(rightPath, [C], CONNECTOR_ROUTE_MARGIN - 1e-4) === null, rightPath)

  // Pure function with plain boxes (no ids) matches the node-scene route.
  const plainObstacles: ConnectorObstacle[] = [A, C, B].map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height }))
  const purePath = routeConnectorAvoiding('rightAngle', from, to, { x: 1, y: 0 }, { x: -1, y: 0 },
    connectorAutoBend(from, to), plainObstacles)
  check('routeConnectorAvoiding with plain obstacle boxes gives the same path as connectorPath',
    JSON.stringify(purePath) === JSON.stringify(rightPath), { purePath, rightPath })
  const shuffledObstacles: ConnectorObstacle[] = [plainObstacles[2], plainObstacles[0], plainObstacles[1]]
  check('routeConnectorAvoiding is deterministic regardless of obstacle order',
    JSON.stringify(routeConnectorAvoiding('rightAngle', from, to, { x: 1, y: 0 }, { x: -1, y: 0 },
      connectorAutoBend(from, to), shuffledObstacles)) === JSON.stringify(purePath)
    && JSON.stringify(connectorPath(rightConn, obstacles)) === JSON.stringify(rightPath))

  // Polyline and curve: smooth sampled paths that clear the original obstacle boxes.
  for (const route of ['polyline', 'curve'] as const) {
    const conn = routedConnector(route, from, to)
    const old = connectorPath(conn)
    const path = connectorPath(conn, obstacles)
    let diagonal = false
    for (let index = 1; index < path.length; index += 1) {
      if (Math.abs(path[index].x - path[index - 1].x) > 1e-4 && Math.abs(path[index].y - path[index - 1].y) > 1e-4) diagonal = true
    }
    check(`${route}: obstacle re-plans to a smooth sampled route that clears every obstacle box`,
      JSON.stringify(path) !== JSON.stringify(old)
      && path.length > 4 && diagonal
      && pathHitsAny(path, [A, C, B]) === null
      && pathHitsAny(path, [C], CONNECTOR_ROUTE_MIN_CLEARANCE - 0.1) === null,
      { length: path.length, hit: pathHitsAny(path, [A, C, B]), marginHit: pathHitsAny(path, [C], CONNECTOR_ROUTE_MIN_CLEARANCE - 0.1) })
    pointNear(path[0], from, `${route}: avoiding route starts at the source port`)
    pointNear(path[path.length - 1], to, `${route}: avoiding route ends at the target port`)
    check(`${route}: route ends leave / enter along the port directions`,
      path[1].x >= path[0].x - 1e-6 && path[path.length - 2].x <= path[path.length - 1].x + 1e-6)
  }

  // Straight is defined as a straight line: obstacles do not bend it.
  const straightConn = routedConnector('straight', from, to)
  check('straight route stays the two-point line even with a blocking obstacle',
    JSON.stringify(connectorPath(straightConn, obstacles)) === JSON.stringify(connectorPath(straightConn))
    && connectorPath(straightConn, obstacles).length === 2
    && JSON.stringify(routeConnectorAvoiding('straight', from, to, { x: 1, y: 0 }, { x: -1, y: 0 },
      connectorAutoBend(from, to), obstacles)) === JSON.stringify([from, to]))

  // Target approached from the right: route must go around the target, not through it.
  const rightTarget = routedConnector('rightAngle', { x: 100, y: 30 }, { x: 350, y: 30 }, {
    fromPort: 'right', toPort: 'right', fromPortDir: { x: 1, y: 0 }, toPortDir: { x: 1, y: 0 },
    fromNodeId: 21, toNodeId: 22,
  })
  const A2 = mkShape('a2', 21, 0, 0, 100, 60)
  const B2 = mkShape('b2', 22, 250, 0, 100, 60)
  const C2 = mkShape('c2', 23, 150, 0, 60, 60)
  const targetRightPath = connectorPath(rightTarget, connectorObstacles([A2, C2, B2]))
  check('right port -> right port goes around the target and never enters source/target/blocker',
    targetRightPath.length >= 4 && pathHitsAny(targetRightPath, [A2, B2, C2]) === null
    && targetRightPath[targetRightPath.length - 2].x > targetRightPath[targetRightPath.length - 1].x,
    targetRightPath)

  // Rotated port direction (diagonal stub) and rotated source AABB.
  const diagFrom = { x: 0, y: 0 }
  const diagTo = { x: 200, y: 100 }
  const diagDir = { x: Math.SQRT1_2, y: Math.SQRT1_2 }
  const diagBlock = { x: 80, y: 20, width: 60, height: 40 }
  const diagPath = routeConnectorAvoiding('rightAngle', diagFrom, diagTo, diagDir, { x: -1, y: 0 },
    connectorAutoBend(diagFrom, diagTo), [diagBlock])
  pointNear(diagPath[0], diagFrom, 'rotated port direction: route starts at from')
  check('rotated port direction: the first stub follows fromDir and the route avoids the obstacle',
    Math.hypot(diagPath[1].x - diagFrom.x - diagDir.x * CONNECTOR_ROUTE_STUB, diagPath[1].y - diagFrom.y - diagDir.y * CONNECTOR_ROUTE_STUB) < 1e-6
    && pathHitsAny(diagPath, [diagBlock]) === null, diagPath)
  const rotatedSource = mkShape('rs', 31, 100, 100, 120, 80, { rotation: 45 })
  const rotatedTarget = mkShape('rt', 32, 420, 180, 120, 80)
  const rotFrom = portPointOn(rotatedSource, 'right')
  const rotDir = connectorPortDirection('right', 45)
  const rotTo = portPointOn(rotatedTarget, 'left')
  const rotConn = routedConnector('rightAngle', rotFrom, rotTo, {
    fromPort: 'right', toPort: 'left', fromPortDir: rotDir, toPortDir: { x: -1, y: 0 },
    fromNodeId: 31, toNodeId: 32,
  })
  const rotBlocker = mkShape('rb', 33, 290, 150, 50, 100)
  const rotObstacles = connectorObstacles([rotatedSource, rotBlocker, rotatedTarget, C2])
  const rotOld = connectorPath(rotConn)
  const rotPath = connectorPath(rotConn, rotObstacles)
  const rotStubLen = Math.hypot(rotPath[1].x - rotPath[0].x, rotPath[1].y - rotPath[0].y)
  check('rotated source/target: obstacle re-plans the route, stub exits the rotated AABB margin, no other box entered',
    JSON.stringify(rotPath) !== JSON.stringify(rotOld)
    && rotPath.length >= 5
    && Math.hypot(rotPath[0].x - rotFrom.x, rotPath[0].y - rotFrom.y) < 1e-6
    && Math.hypot(rotPath[rotPath.length - 1].x - rotTo.x, rotPath[rotPath.length - 1].y - rotTo.y) < 1e-6
    && rotStubLen > 24
    && rotPath[1].x > rotFrom.x && rotPath[1].y > rotFrom.y
    && pathHitsAny(rotPath.slice(1), [rotatedSource, rotBlocker, rotatedTarget, C2]) === null,
    { path: rotPath, stub: rotStubLen, hit: pathHitsAny(rotPath.slice(1), [rotatedSource, rotBlocker, rotatedTarget, C2]) })

  // Legacy / free-ended connector without port directions still avoids an obstacle.
  const legacyConn = (() => {
    const node = createConnectorNode(from, to, 5, { lineShape: 'polyline' })
    node.localId = 'legacy'
    node.serverId = 101
    node.tempId = null
    return node
  })()
  const legacyOld = connectorPath(legacyConn)
  const legacyPath = connectorPath(legacyConn, obstacles)
  check('legacy connector without ports/directions is re-planned around the blocker',
    JSON.stringify(legacyPath) !== JSON.stringify(legacyOld)
    && pathHitsAny(legacyPath, [C]) === null
    && Math.hypot(legacyPath[0].x - from.x, legacyPath[0].y - from.y) < 1e-6
    && Math.hypot(legacyPath[legacyPath.length - 1].x - to.x, legacyPath[legacyPath.length - 1].y - to.y) < 1e-6,
    legacyPath)

  // Multiple obstacles: path clears all of them.
  const M1 = mkShape('m1', 41, 170, -60, 60, 90)
  const M2 = mkShape('m2', 42, 170, 50, 60, 90)
  const M3 = mkShape('m3', 43, 270, 10, 70, 60)
  const multiPath = connectorPath(routedConnector('rightAngle', from, to), connectorObstacles([A, M1, M2, M3, B]))
  check('multiple obstacles (blocking above, below and middle) are all avoided',
    multiPath.length >= 4 && pathHitsAny(multiPath, [A, M1, M2, M3, B]) === null,
    { path: multiPath, hit: pathHitsAny(multiPath, [A, M1, M2, M3, B]) })

  // No way out: a wall covering the port itself makes the search fail -> old path fallback.
  const trappedA = mkShape('ta', 51, 0, 0, 100, 60)
  const trappedB = mkShape('tb', 52, 300, 0, 100, 60)
  const wall = mkShape('wall', 53, 95, -20, 70, 100)
  const trappedConn = routedConnector('rightAngle', { x: 100, y: 30 }, { x: 300, y: 30 }, {
    fromNodeId: 51, toNodeId: 52,
  })
  const trappedOld = connectorPath(trappedConn)
  const trappedPath = connectorPath(trappedConn, connectorObstacles([trappedA, wall, trappedB]))
  check('when no route around exists (wall covers the port) the old route is returned as a safe fallback',
    JSON.stringify(trappedPath) === JSON.stringify(trappedOld)
    && pathHitsAny(trappedOld, [wall]) !== null, { trappedPath, trappedOld })

  // D1: near-port obstacle (gap 0..60px) in front of the source or target port must not make
  // the router fall back to the old route through the third-party obstacle; any feasible
  // detour is found (adaptive stub / turn at the port / reduced margin).
  const nearA = { x: 0, y: 0, width: 120, height: 80 }
  const nearB = { x: 460, y: 0, width: 120, height: 80 }
  const nearFrom = { x: 120, y: 40 }
  const nearTo = { x: 460, y: 40 }
  for (const side of ['source', 'target'] as const) {
    for (const gap of [0, 5, 10, 15, 30, 43, 44, 60]) {
      const near = side === 'source'
        ? { x: 120 + gap, y: 20, width: 100, height: 80 }
        : { x: 460 - gap - 100, y: 20, width: 100, height: 80 }
      for (const route of ['polyline', 'rightAngle', 'curve'] as const) {
        const p = routeConnectorAvoiding(route, nearFrom, nearTo, { x: 1, y: 0 }, { x: -1, y: 0 },
          connectorAutoBend(nearFrom, nearTo), [nearA, near, nearB])
        check(`D1 near-port ${side} gap ${gap} [${route}]: detours without crossing the obstacle`,
          p.length > 2 && pathHitsAny(p, [near]) === null
          && Math.hypot(p[0].x - nearFrom.x, p[0].y - nearFrom.y) < 1e-6
          && Math.hypot(p[p.length - 1].x - nearTo.x, p[p.length - 1].y - nearTo.y) < 1e-6
          && (route === 'rightAngle' ? p.slice(1).every((pt, i) => Math.abs(pt.x - p[i].x) < 1e-6 || Math.abs(pt.y - p[i].y) < 1e-6) : true),
          { len: p.length, hit: pathHitsAny(p, [near]), path: p.slice(0, 6) })
      }
    }
  }
  // A blocker 5px ahead of the port still has a side way around (D1); only a covered port falls back.
  const frontWall = mkShape('frontWall', 54, 105, -20, 60, 100)
  const frontPath = routeConnectorAvoiding('rightAngle', { x: 100, y: 30 }, { x: 300, y: 30 }, { x: 1, y: 0 }, { x: -1, y: 0 },
    connectorAutoBend({ x: 100, y: 30 }, { x: 300, y: 30 }), [trappedA, frontWall, trappedB])
  check('D1 obstacle 5px in front of the port routes around the wall instead of falling back through it',
    frontPath.length > 2 && pathHitsAny(frontPath, [frontWall]) === null,
    { host: frontPath, hit: pathHitsAny(frontPath, [frontWall]) })
  check('D1 obstacle 5px in front keeps the port departure direction when a short stub is possible',
    frontPath[1].x > frontPath[0].x - 1e-9, frontPath.slice(0, 3))
  // Surrounded target with 20px gaps: a feasible detour exists for curve as well (no old-route fallback).
  const ringTarget = mkShape('ringT', 62, 280, 140, 120, 80)
  const ringObstacles = connectorObstacles([
    mkShape('ringA', 61, 0, 80, 120, 80), ringTarget,
    mkShape('rt', 63, 200, 100, 280, 20), mkShape('rb', 64, 200, 240, 280, 20),
    mkShape('rl', 65, 160, 120, 20, 120), mkShape('rr', 66, 500, 120, 20, 120),
  ])
  const ringCurve = connectorPath(routedConnector('curve', { x: 120, y: 120 }, { x: 280, y: 180 }, {
    fromPort: 'right', toPort: 'left', fromPortDir: { x: 1, y: 0 }, toPortDir: { x: -1, y: 0 },
    fromNodeId: 61, toNodeId: 62,
  }), ringObstacles)
  check('D1 ring with 20px gaps: curve detours around the ring obstacles without crossing them',
    ringCurve.length > 2
    && pathHitsAny(ringCurve, ringObstacles.filter((item) => Number(item.id) !== 61 && Number(item.id) !== 62)) === null,
    { len: ringCurve.length, hit: pathHitsAny(ringCurve, ringObstacles.filter((item) => Number(item.id) !== 61 && Number(item.id) !== 62)) })

  // Geometry, label midpoint, visual bounds and navigation bounds use the routed path.
  const labelled = routedConnector('rightAngle', from, to, { label: '绕行说明' })
  const geometry = connectorGeometry(labelled, obstacles)
  const pathBox = connectorPathBox(rightPath)
  const label = connectorLabelLayout(labelled, obstacles)!
  const visual = connectorVisualBounds(labelled, obstacles)
  check('geometry origin / label midpoint / visual bounds follow the routed path',
    near(geometry.origin.x, pathBox.x) && near(geometry.origin.y, pathBox.y)
    && label.midpoint.x >= pathBox.x - 1e-6 && label.midpoint.x <= pathBox.x + pathBox.width + 1e-6
    && (label.midpoint.y <= 40 - 1 || label.midpoint.y >= pathBox.y - 1e-6),
    { origin: geometry.origin, pathBox, labelMid: label.midpoint })
  check('visual bounds of the routed connector include the detour beyond the old ends box',
    visual.y <= pathBox.y + 1e-6 && visual.y + visual.height >= pathBox.y + pathBox.height - 1e-6
    && visual.height > 0 && pathBox.y < 40,
    { visual, pathBox })
  check('connector midpoint uses the routed path',
    Math.hypot(connectorMidpoint(labelled, obstacles).x - connectorMidpoint(labelled).x,
      connectorMidpoint(labelled, obstacles).y - connectorMidpoint(labelled).y) > 1)
  const navNodes = [A, C, B, { ...labelled, x: 120, y: 40, width: 280, height: 0 }]
  const selBounds = selectionBoundsOf(navNodes, [labelled.localId])!
  const fit = fitAllView(navNodes, { width: 1000, height: 600 })
  check('selection bounds / fit all of a routed connector use the detour path, not the old ends box',
    selBounds.y <= pathBox.y + 1e-6 && selBounds.height >= pathBox.height - 1e-6 && fit.scale > 0,
    { selBounds, pathBox })
  check('connectorVisualBounds without obstacles keeps the old route bounds',
    JSON.stringify(connectorPath(labelled)) === JSON.stringify(connectorPath(labelled, [])))
}


// E12 D1b / D1c: rotated own shape near-port obstacles, and minimum clearance of rounded routes.
{
  const mkShape = (
    localId: string, serverId: number, x: number, y: number, width: number, height: number,
    extra: Partial<BoardNode> = {},
  ): BoardNode => ({
    localId, serverId, tempId: null, type: 'shape', subtype: 'rect', x, y, width, height,
    rotation: 0, zIndex: 1, text: '', style: {}, data: {}, parentId: null, ...extra,
  })
  const mkConn = (
    route: 'rightAngle' | 'polyline' | 'curve', from: { x: number; y: number }, to: { x: number; y: number }, data: Record<string, unknown>,
  ): BoardNode => {
    const node = createConnectorNode(from, to, 5, { lineShape: route })
    node.localId = 'c'
    node.serverId = 100
    node.tempId = null
    node.data = { ...node.data, from, to, ...data }
    return node
  }
  const segHitsOpenRect = (
    a: { x: number; y: number }, b: { x: number; y: number },
    box: { x: number; y: number; width: number; height: number }, inflate = 0,
  ): boolean => {
    const eps = 1e-6
    const left = box.x - inflate + eps
    const right = box.x + box.width + inflate - eps
    const top = box.y - inflate + eps
    const bottom = box.y + box.height + inflate - eps
    if (right <= left || bottom <= top) return false
    const dx = b.x - a.x, dy = b.y - a.y
    let t0 = 0, t1 = 1
    const clip = (p: number, q: number): boolean => {
      if (Math.abs(p) < 1e-12) return q >= 0
      const r = q / p
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r } else { if (r < t0) return false; if (r < t1) t1 = r }
      return true
    }
    if (!clip(-dx, a.x - left) || !clip(dx, right - a.x) || !clip(-dy, a.y - top) || !clip(dy, bottom - a.y)) return false
    return t1 - t0 > 1e-9
  }
  const hits = (path: { x: number; y: number }[], boxes: readonly { x: number; y: number; width: number; height: number }[], inflate = 0): number => {
    let count = 0
    for (let index = 0; index + 1 < path.length; index += 1) {
      for (const box of boxes) if (segHitsOpenRect(path[index], path[index + 1], box, inflate)) count += 1
    }
    return count
  }
  const ptEq = (a: { x: number; y: number }, b: { x: number; y: number }, tol = 1e-5) =>
    Math.hypot(a.x - b.x, a.y - b.y) <= tol

  // D1b — source rotated 30°/45°, obstacle ahead of the rotated right port along the outward ray.
  for (const rot of [30, 45]) {
    for (const gap of [0, 5, 10, 15, 20, 30, 40, 45]) {
      for (const route of ['rightAngle', 'polyline', 'curve'] as const) {
        const src = mkShape('rs', 31, 100, 100, 120, 80, { rotation: rot })
        const tgt = mkShape('rt', 32, 560, 330, 120, 80)
        const port = portPointOn(src, 'right')
        const dir = connectorPortDirection('right', rot)
        const C = mkShape('rc', 33, port.x + dir.x * gap, port.y + dir.y * gap, 100, 90)
        const to = portPointOn(tgt, 'left')
        const conn = mkConn(route, port, to, {
          fromPort: 'right', toPort: 'left', fromPortDir: dir, toPortDir: { x: -1, y: 0 },
          fromNodeId: 31, toNodeId: 32,
        })
        const obstacleBox = { x: C.x, y: C.y, width: C.width, height: C.height }
        const path = connectorPath(conn, connectorObstacles([src, C, tgt]))
        check(`D1b rotated source ${rot}° gap ${gap} [${route}]: avoids obstacle ahead of rotated port`,
          path.length > 2 && hits(path, [obstacleBox]) === 0
          && ptEq(path[0], port) && ptEq(path[path.length - 1], to),
          { len: path.length, hits: hits(path, [obstacleBox]), first: path.slice(0, 3) })
      }
    }
  }
  // D1b — target rotated 45°, obstacle ahead of the rotated left port along the outward ray.
  for (const gap of [0, 5, 10, 15, 20, 30, 40, 45]) {
    for (const route of ['rightAngle', 'polyline', 'curve'] as const) {
      const src = mkShape('rs', 31, 80, 0, 120, 80)
      const tgt = mkShape('rt', 32, 500, 260, 120, 80, { rotation: 45 })
      const port = portPointOn(tgt, 'left')
      const dir = connectorPortDirection('left', 45)
      const C = mkShape('rc', 33, port.x + dir.x * gap - 100, port.y + dir.y * gap - 90, 100, 90)
      const from = portPointOn(src, 'right')
      const conn = mkConn(route, from, port, {
        fromPort: 'right', toPort: 'left', fromPortDir: { x: 1, y: 0 }, toPortDir: dir,
        fromNodeId: 31, toNodeId: 32,
      })
      const obstacleBox = { x: C.x, y: C.y, width: C.width, height: C.height }
      const path = connectorPath(conn, connectorObstacles([src, C, tgt]))
      check(`D1b rotated target 45° gap ${gap} [${route}]: avoids obstacle ahead of rotated port`,
        path.length > 2 && hits(path, [obstacleBox]) === 0
        && ptEq(path[0], from) && ptEq(path[path.length - 1], port),
        { len: path.length, hits: hits(path, [obstacleBox]), last: path.slice(-3) })
    }
  }
  // D1c — axis-aligned near-port gaps: rounded routes keep clearance >= min(8, gap) (degrades only below 8).
  const minClearance = (path: { x: number; y: number }[], box: { x: number; y: number; width: number; height: number }): number => {
    if (hits(path, [box]) > 0) return 0
    const dist = (p: { x: number; y: number }) => Math.hypot(
      Math.max(box.x - p.x, 0, p.x - (box.x + box.width)),
      Math.max(box.y - p.y, 0, p.y - (box.y + box.height)),
    )
    let best = Infinity
    for (let index = 0; index + 1 < path.length; index += 1) {
      const a = path[index], b = path[index + 1]
      for (let s = 0; s <= 200; s += 1) {
        const t = s / 200
        best = Math.min(best, dist({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }))
      }
    }
    return best
  }
  for (const gap of [5, 8, 9, 10, 11, 12, 15, 30]) {
    const required = gap >= 8 ? 8 : gap >= 4 ? 4 : 0
    for (const route of ['rightAngle', 'polyline', 'curve'] as const) {
      const A = { x: 0, y: 0, width: 120, height: 80 }
      const C = { x: 120 + gap, y: 20, width: 100, height: 80 }
      const B = { x: 400, y: 0, width: 120, height: 80 }
      const p = routeConnectorAvoiding(route, { x: 120, y: 40 }, { x: 400, y: 40 },
        { x: 1, y: 0 }, { x: -1, y: 0 }, connectorAutoBend({ x: 120, y: 40 }, { x: 400, y: 40 }), [A, C, B])
      const clr = minClearance(p, C)
      check(`D1c gap ${gap} [${route}]: clearance ${clr.toFixed(2)} >= ${required}`, clr >= required - 0.05,
        { clearance: clr, required, len: p.length })
    }
  }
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
check('a line can be an elbow; old elbow is read as polyline', connectorLineShape({ style: { lineShape: 'elbow' } }) === 'polyline')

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
check('the curve route is the new Bezier route', connectorLineShape({ style: { lineShape: 'curve' } }) === 'curve')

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



// ---------------------------------------------------------------------------------------
// E4b1: palettes, style keys, font sizes, text formatting (PRD F-24/F-25/F-41/F-42/F-43).
// ---------------------------------------------------------------------------------------
check('F-24 fill palette has 18 cells: 无 + 17 colours', FILL_PALETTE.length === 18 && FILL_PALETTE[0] === null && FILL_COLORS.length === 17, FILL_PALETTE)
check('F-24 fill palette row 1 values', JSON.stringify(FILL_PALETTE.slice(0, 9)) === JSON.stringify([null, '#FFFFFF', '#F5F5F5', '#EAE2FE', '#F0F4FC', '#D6DCF3', '#DFF5E5', '#FEF1CE', '#FEE3E2']), FILL_PALETTE.slice(0, 9))
check('F-24 fill palette row 2 values', JSON.stringify(FILL_PALETTE.slice(9)) === JSON.stringify(['#000000', '#646A73', '#BBBFC4', '#8569CB', '#5178C6', '#5263A5', '#509863', '#D4B45B', '#D25D5A']), FILL_PALETTE.slice(9))
check('F-24 border palette 无 + 11 colours', BORDER_PALETTE.length === 12 && BORDER_PALETTE[0] === null && BORDER_COLORS.length === 11, BORDER_COLORS)
check('F-24 border palette values', JSON.stringify(BORDER_COLORS) === JSON.stringify(['#000000', '#646A73', '#DEE0E3', '#EFF0F1', '#FFFFFF', '#8569CB', '#5178C6', '#5263A5', '#509863', '#D4B45B', '#D25D5A']), BORDER_COLORS)
check('F-24 border styles 无/实线/虚线/点线', BORDER_STYLES.map((s) => `${s.id}:${s.label}`).join(',') === 'none:无,solid:实线,dashed:虚线,dotted:点线')
check('F-24 border widths 1..4', BORDER_WIDTHS.map((w) => `${w.value}:${w.label}`).join(',') === '1:极细,2:细,3:中,4:粗', BORDER_WIDTHS)
check('F-24 text colours 9', JSON.stringify(TEXT_COLORS) === JSON.stringify(['#1F2329', '#8F959E', '#FFFFFF', '#8569CB', '#5178C6', '#509863', '#D4B45B', '#D48E5B', '#D25D5A']), TEXT_COLORS)
check('F-24 text background palette 无 + 17', TEXT_BACKGROUND_PALETTE.length === 18 && TEXT_BACKGROUND_PALETTE[0] === null && TEXT_BACKGROUND_COLORS.length === 17, TEXT_BACKGROUND_COLORS)
check('F-24 text background row 1', JSON.stringify(TEXT_BACKGROUND_PALETTE.slice(0, 9)) === JSON.stringify([null, '#FFFFFF', '#F2F3F5', '#E0D9F2', '#C5D2EC', '#ABD3B6', '#F3EBD3', '#F3E2D3', '#F4D8D7']), TEXT_BACKGROUND_PALETTE.slice(0, 9))
check('F-24 text background row 2', JSON.stringify(TEXT_BACKGROUND_PALETTE.slice(9)) === JSON.stringify(['#000000', '#BBBFC4', '#DEE0E3', '#6541BE', '#395FAD', '#3E754C', '#F0DA0F', '#C67134', '#C43936']), TEXT_BACKGROUND_PALETTE.slice(9))
check('F-43 sticky 9 colours and default', JSON.stringify(STICKY_PALETTE) === JSON.stringify(['#FEF1CE', '#F5D1A7', '#DFF5E5', '#CDF7CC', '#C9E8EF', '#D6DCF3', '#D3CCEE', '#F1C5E7', '#F6C8C8']) && STICKY_DEFAULT_COLOR === '#FEF1CE', STICKY_PALETTE)
check('F-41 font size options 8 with 72/96', JSON.stringify(FONT_SIZE_OPTIONS) === JSON.stringify([12, 14, 18, 24, 36, 48, 72, 96]) && JSON.stringify(FONT_SIZE_LADDER) === JSON.stringify([12, 14, 18, 24, 36, 48, 72, 96]))
check('palette patch helpers', fillPatch(null).fill === 'transparent' && fillPatch('#ABC').fill === '#ABC' && borderColorPatch(null).stroke === 'transparent' && borderStylePatch('dashed').strokeStyle === 'dashed' && opacityPatch(55).opacity === 0.55 && opacityPatch(4).opacity === 0.1 && opacityPatch(104).opacity === 1 && textColorOpacityPatch(40).textColorOpacity === 0.4 && textColorPatch('#112233').color === '#112233' && textBackgroundPatch(null).textBackground === 'transparent')
check('opacity percent clamps and rounds to 5', clampOpacityPercent(4) === 10 && clampOpacityPercent(12) === 10 && clampOpacityPercent(53) === 55 && clampOpacityPercent(120) === 100)
check('sameColor treats all no-colour spellings as equal', sameColor('none', 'transparent') && sameColor('', 'none') && sameColor('#ffffff', '#FFFFFF') && !sameColor('#FFFFFF', '#000000'))
check('style keys include F-42 glyph and background keys', ['italic', 'underline', 'strikethrough', 'textBackground', 'textColorOpacity', 'strokeStyle'].every((key) => BOARD_STYLE_KEYS.shape.includes(key) && BOARD_STYLE_KEYS.sticky.includes(key)) && ['italic', 'underline', 'strikethrough', 'textBackground', 'textColorOpacity'].every((key) => BOARD_STYLE_KEYS.text.includes(key)))

const styledShape = { ...createShapeNode('rect', 0, 0, 1), style: { fill: '#fff', stroke: '#000', strokeWidth: 2, italic: true, underline: true, strike: true, textBackground: '#FEF1CE', textColorOpacity: 0.5 } }
check('F-42 legacy strike alias reads as strikethrough', nodeTextStrikethrough(styledShape.style) === true && nodeTextStrikethrough({ strikethrough: true }) === true && nodeTextStrikethrough({}) === false)
check('F-42 text decorations combine underline and strike', nodeTextDecoration(styledShape) === 'underline line-through' && nodeTextDecoration({ style: { underline: true } } as BoardNode) === 'underline' && nodeTextDecoration({ style: {} } as BoardNode) === undefined)
check('F-42 text background and opacity helpers', nodeTextBackground(styledShape) === '#FEF1CE' && nodeTextBackground({ style: { textBackground: 'transparent' } } as BoardNode) === null && nodeTextColorOpacity(styledShape) === 0.5 && nodeTextColorOpacity({ style: {} } as BoardNode) === 1)
check('colorWithAlpha builds rgba and keeps opaque colours', colorWithAlpha('#3366CC', 0.5) === 'rgba(51, 102, 204, 0.5)' && colorWithAlpha('#3366CC', 1) === '#3366CC' && colorWithAlpha('#3366CC', 0) === 'transparent')
check('F-24 border style helpers', nodeStrokeStyle(styledShape) === 'solid' && nodeStrokeStyle({ style: { stroke: '#000', strokeStyle: 'dashed' } } as BoardNode) === 'dashed' && nodeStrokeStyle({ style: { stroke: '#000', strokeStyle: 'dotted' } } as BoardNode) === 'dotted' && nodeStrokeStyle({ style: { stroke: '#000', strokeStyle: 'none' } } as BoardNode) === 'none' && nodeStrokeStyle({ style: { stroke: 'transparent' } } as BoardNode) === 'none' && nodeHasStroke({ style: { stroke: 'none' } } as BoardNode) === false)
check('F-24 border dash arrays', JSON.stringify(nodeStrokeDashArray({ style: { stroke: '#000', strokeStyle: 'dashed' } } as BoardNode)) === '[8,6]' && JSON.stringify(nodeStrokeDashArray({ style: { stroke: '#000', strokeStyle: 'dotted' } } as BoardNode)) === '[2,4]' && nodeStrokeDashArray(styledShape) === undefined)

const autoNote = createStickyNode(0, 0, 1)
check('F-41 new sticky has no explicit font size (自动)', isStickyAutoFont(autoNote) && autoNote.style.fontSize === undefined && nodeFontSize(autoNote) === 14 && stickyAutoFontSize({ width: 170, height: 150 }) === 14, autoNote.style)
check('F-41 sticky auto size scales with its box', stickyAutoFontSize({ width: 340, height: 300 }) === 28 && isStickyAutoFont({ ...autoNote, width: 340, height: 300 }))
check('F-41 chosen sticky size overrides auto', isStickyAutoFont({ ...autoNote, style: { ...autoNote.style, fontSize: 24 } }) === false && nodeFontSize({ ...autoNote, style: { ...autoNote.style, fontSize: 24 } }) === 24 && nodeFontSize({ ...autoNote, style: { ...autoNote.style, fontSize: 24 } }) === 24)
check('F-41 old font sizes stay as they are', [10, 16, 20, 32, 72, 96].every((size) => nodeFontSize({ ...createTextNode(0, 0, 1), style: { fontSize: size } }) === size))
check('F-41 font size button labels', fontSizeLabel(autoNote) === '自动' && fontSizeLabel({ ...autoNote, style: { fontSize: 18 } }) === '18' && fontSizeLabel({ ...createTextNode(0, 0, 1), style: { fontSize: 16 } }) === '16' && fontSizeLabel(createTextNode(0, 0, 1)) === '14')

const fmt = textFormatOf({ ...createShapeNode('rect', 0, 0, 1), style: { bold: true, italic: true, underline: true, strikethrough: true, textAlign: 'right' } } as BoardNode)
check('F-25 text format state', fmt.bold && fmt.italic && fmt.underline && fmt.strikethrough && fmt.align === 'right')
check('F-25 text format toggles', toggleTextFormatPatch(fmt, 'bold').bold === false && toggleTextFormatPatch(fmt, 'strikethrough').strikethrough === false && toggleTextFormatPatch({ ...fmt, bold: false }, 'bold').bold === true)
check('F-25 text box height follows font size and wrapping', textBoxHeightFor('hello world', 48, 240) > textBoxHeightFor('hello world', 14, 240) && estimateWrappedLineCount('a\nb', 14, 240) === 2 && textBoxHeightFor('abcd', 14, 240) === Math.round(14 * 1.5))
check('F-42 text content box is inset by the shape padding', nodeTextContentBox(styledShape).x === TEXT_PADDING && nodeTextContentBox(createTextNode(0, 0, 1)).x === 0)


// ---------------------------------------------------------------------------------------
// E4b2: search / replace, filter counts, batch format geometry (PRD F-11 / F-47..F-49).
// ---------------------------------------------------------------------------------------
{
  const s1 = { ...createShapeNode('roundRect', 10, 10, 1), text: 'Button primary' }
  const s2 = { ...createTextNode(200, 10, 2), text: 'Press BUTTON now' }
  const s3 = { ...createStickyNode(400, 10, 3), text: 'no match here' }
  const conn = createConnectorNode({ x: 0, y: 0 }, { x: 100, y: 0 }, 4)
  conn.data = { ...conn.data, label: 'Go button' }
  const hits = searchBoardNodes([s1, s2, s3, conn], 'button')
  check('F-11 search is case-insensitive and covers text + connector label', hits.length === 3
    && hits[0].localId === s1.localId && hits[0].field === 'text' && hits[0].start === 0
    && hits[1].localId === s2.localId && hits[1].start === 6
    && hits[2].localId === conn.localId && hits[2].field === 'label' && hits[2].start === 3, hits)
  check('F-11 search query is literal and spaces count', searchBoardNodes([s1, s2], 'Button pri').length === 1
    && searchBoardNodes([s1, s2], ' button ').length === 0 && searchBoardNodes([s1, s2], '').length === 0)
  check('F-11 search ignores objects without text and skips label-less connectors',
    searchBoardNodes([createShapeNode('rect', 0, 0, 1), createConnectorNode({ x: 0, y: 0 }, { x: 5, y: 5 }, 2)], 'x').length === 0)
  check('F-11 count label', searchCountLabel(3, 0, 'a') === '1/3' && searchCountLabel(3, 2, 'a') === '3/3'
    && searchCountLabel(0, 0, 'zzz') === '0 个结果' && searchCountLabel(0, 0, '') === '')
  const segs = searchSegments('Button and button', 'button')
  check('F-11 preview segments mark every occurrence', segs.length === 3
    && segs[0].text === 'Button' && segs[0].match && segs[1].text === ' and ' && !segs[1].match
    && segs[2].text === 'button' && segs[2].match, segs)
  check('F-11 replace all is case-insensitive and literal', replaceAllOccurrences('Button and button', 'button', 'x') === 'x and x'
    && replaceAllOccurrences('a.b.a', '.', '-') === 'a-b-a' && replaceAllOccurrences('abc', '', 'x') === 'abc')
  check('F-11 replace current replaces one occurrence', replaceOccurrence('a a a', 2, 1, 'b') === 'a b a'
    && replaceCurrentMatch(hits[1], 'A') === 'Press A now')
  check('F-11 replace all helper and 1500 limit', replaceAllMatches('Xx x', 'x', 'y') === 'yy y'
    && replacementWithinLimit('a'.repeat(1500)) && !replacementWithinLimit('a'.repeat(1501)))
}

{
  const r1 = { ...createShapeNode('roundRect', 0, 0, 1), subtype: 'roundRect', style: { fontSize: 14 } }
  const r2 = { ...createShapeNode('roundRect', 50, 0, 2), subtype: 'roundRect' }
  const e1 = { ...createShapeNode('ellipse', 100, 0, 3), subtype: 'ellipse' }
  const st = createStickyNode(150, 0, 4)
  const tx = createTextNode(200, 0, 5)
  const cn = createConnectorNode({ x: 0, y: 0 }, { x: 20, y: 20 }, 6)
  const nodes = [r1, r2, e1, st, tx, cn]
  const entries = selectionFilterEntries(nodes)
  check('F-48 filter entries list only the types present with counts', JSON.stringify(entries.map((e) => [e.key, e.count])) === JSON.stringify([
    ['all-shapes', 3], ['shape:roundRect', 2], ['shape:ellipse', 1], ['connector', 1], ['sticky', 1], ['text', 1],
  ]), entries)
  check('F-48 filter clicks replace with the subset of that type', filterSelectionIds(nodes, 'all-shapes').length === 3
    && JSON.stringify(filterSelectionIds(nodes, 'shape:roundRect')) === JSON.stringify([r1.localId, r2.localId])
    && JSON.stringify(filterSelectionIds(nodes, 'connector')) === JSON.stringify([cn.localId])
    && JSON.stringify(filterSelectionIds(nodes, 'sticky')) === JSON.stringify([st.localId])
    && filterSelectionIds(nodes, 'shape:star').length === 0)
  const compact = selectionFilterEntries([r1, st])
  check('F-48 absent types are not listed', compact.some((e) => e.key === 'all-shapes' && e.count === 1)
    && compact.some((e) => e.key === 'sticky' && e.count === 1) && !compact.some((e) => e.key === 'connector' || e.key === 'text' || e.key === 'shape:ellipse'))
  const free = { ...createShapeNode('rect', 0, 0, 7), subtype: 'freehand' }
  const withFree = selectionFilterEntries([r1, cn, free, st])
  check('F-48 freehand is listed as 绘画 after 连线 and not counted as 所有图形',
    JSON.stringify(withFree.map((e) => [e.key, e.label, e.count])) === JSON.stringify([
      ['all-shapes', '所有图形', 1], ['shape:roundRect', '圆角矩形', 1], ['connector', '连线', 1],
      ['shape:freehand', '绘画', 1], ['sticky', '便签', 1],
    ]) && JSON.stringify(filterSelectionIds([r1, cn, free, st], 'shape:freehand')) === JSON.stringify([free.localId])
    && JSON.stringify(filterSelectionIds([r1, cn, free, st], 'all-shapes')) === JSON.stringify([r1.localId]), withFree)
}

{
  const mk = (id: string, x: number, y: number, width: number, height: number) => ({
    ...createShapeNode('rect', x, y, 1), localId: id, serverId: null, tempId: null, x, y, width, height,
  } as BoardNode)
  const a = mk('a', 500, 100, 100, 50)
  const b = mk('b', 100, 100, 160, 80)
  const c = mk('c', 300, 400, 120, 60)
  const all = [a, b, c]
  const sel = ['a', 'b', 'c']
  check('F-49 baseline is smallest x, tie by smallest y', batchBaselineNode(all, sel)?.localId === 'b'
    && batchBaselineNode([mk('p', 10, 50, 10, 10), mk('q', 10, 20, 10, 10)], ['p', 'q'])?.localId === 'q')
  const sw = sameWidthPatches(all, sel)
  check('F-49 same width takes the baseline width', sw.length === 2
    && sw.every((item) => item.patch.width === 160 && item.patch.height === undefined), sw)
  const sh = sameHeightPatches(all, sel)
  check('F-49 same height takes the baseline height', sh.length === 2 && sh.every((item) => item.patch.height === 80), sh)
  const ss = sameSizePatches(all, sel)
  check('F-49 same size takes both', ss.length === 2 && ss.find((item) => item.localId === 'a')?.patch.width === 160
    && ss.find((item) => item.localId === 'a')?.patch.height === 80, ss)
  check('F-49 batchFormatPatches dispatches the action', batchFormatPatches(all, sel, 'same-size').length === 2
    && batchFormatPatches(all, sel, 'tidy').length === 3)
  // tidy: centres sorted y then x → a (125), b (140), c (430); 2 columns; selection left/top (100,100);
  // col0 max width 120, col1 160; row0 max height 80, row1 60; gaps 40.
  const td = tidyPatches(all, sel)
  const patchOf = (id: string) => td.find((item) => item.localId === id)?.patch ?? {}
  check('F-49 tidy places sorted objects into a ceil(sqrt(3))=2 column grid aligned to the selection top-left',
    patchOf('a').x === 100 && patchOf('a').y === 100
      && patchOf('b').x === 260 && patchOf('b').y === 100
      && patchOf('c').x === 100 && patchOf('c').y === 220, td)
  check('F-49 tidy keeps sizes and leaves the baseline size untouched', td.every((item) => item.patch.width === undefined && item.patch.height === undefined))
  const four = [mk('1', 0, 0, 50, 50), mk('2', 200, 0, 50, 50), mk('3', 100, 200, 50, 50), mk('4', 300, 200, 50, 50)]
  const t4 = tidyPatches(four, ['1', '2', '3', '4'])
  check('F-49 tidy with 4 objects makes 2x2 grid with 40 gaps',
    JSON.stringify(t4.map((item) => [item.localId, item.patch.x, item.patch.y])) === JSON.stringify([
      ['2', 90, 0], ['3', 0, 90], ['4', 90, 90],
    ]), t4)
}


console.error(`boardModel tests: ${failures.length} of ${count} failed`)
  for (const failure of failures) console.error(`  ✗ ${failure}`)
  throw new Error(`${failures.length} test(s) failed`)
}
console.log(`boardModel tests: ${count} passed`)
