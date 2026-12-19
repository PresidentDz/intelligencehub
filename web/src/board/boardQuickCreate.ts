/**
 * Quick create dots (PRD F-40, AC-40).
 *
 * Selecting one closed shape (the 25 panel shapes, not the legacy straight line), text or a
 * note shows four light-blue dots just outside the middle of each side of the selection
 * frame. Clicking one creates a same-type, same-shape, same-size, same-style object in that
 * direction, 120 world units away, and a polyline connector from the original to the new one,
 * both attached at the facing connection points, in a single undo step. When the main
 * candidate overlaps an existing object (Feishu parity), the new object is stacked along the
 * axis perpendicular to the clicked direction in steps of its own size + 40 world units
 * (offsets 0, -1, +1, -2, +2, ...): first above/left, then below/right, and so on.
 */
import {
  CONNECTOR_PORTS,
  connectorPortAnchor,
  connectorPortDirection,
  createConnectorNode,
  createShapeNode,
  createStickyNode,
  createTextNode,
  oppositeConnectorPort,
  nodeBounds,
  portPointOn,
  type BoardBox,
  type BoardNode,
  type BoardShapeKind,
  type ConnectorPort,
  type Point,
} from './boardModel'
import { insertOp, updateDataOp, type LocalOp } from './boardOps'
import { shapeIsClosed } from './shapes'

export type QuickCreateDirection = ConnectorPort

/** Diameter 10 CSS px: radius 5 CSS px. */
export const QUICK_CREATE_DOT_RADIUS = 5
/** Resting dot colour (light blue). */
export const QUICK_CREATE_DOT_FILL = '#BECDF9'
/** Hovered dot becomes a blue button with a white direction arrow. */
export const QUICK_CREATE_HOVER_FILL = '#436FF6'
/** Hover button radius: diameter 24 CSS px. */
export const QUICK_CREATE_HOVER_RADIUS = 12
/** Arrow colour inside the hovered button. */
export const QUICK_CREATE_ARROW_COLOR = '#FFFFFF'
/** Arrow tip-to-tail length, in CSS px (Feishu measures about 9 px). */
export const QUICK_CREATE_ARROW_LENGTH = 9
/** Arrow head width, in CSS px. */
export const QUICK_CREATE_ARROW_HEAD_WIDTH = 7.5
/** Arrow head depth (tip back to the wings), in CSS px. */
export const QUICK_CREATE_ARROW_HEAD_DEPTH = 3.5
/** Arrow stroke width, in CSS px. */
export const QUICK_CREATE_ARROW_STROKE_WIDTH = 1.75
/**
 * The centre of a dot sits 20 CSS px outside the side midpoint of the selection frame (E11).
 * A hovered button (radius 12) keeps its inner edge 8 CSS px from the frame, clear of the
 * 9 CSS px resize handles (half 4.5 px + half of the 1.5 px stroke = 5.25 px); a resting dot
 * (radius 5) sits 15 CSS px off the frame. Neither touches a handle at any shape size.
 */
export const QUICK_CREATE_DOT_OFFSET = 20
/** The gap between the original object and the new one, in world units (Feishu: 120). */
export const QUICK_CREATE_GAP = 120
/** The gap between stacked quick-created objects, in world units (Feishu: 40). */
export const QUICK_CREATE_STACK_GAP = 40
/** The largest perpendicular stack offset tried before falling back to the furthest one. */
export const QUICK_CREATE_MAX_STACK = 50
/** Overlap smaller than this many world units counts as touching, not intersecting. */
export const QUICK_CREATE_OVERLAP_EPS = 0.5
/** Click tolerance around a dot centre, in CSS px. */
export const QUICK_CREATE_HIT_RADIUS = 4
/**
 * Distance in CSS px between the selection frame and the object floating toolbar while the
 * quick create dots are shown. A hovered dot button reaches 20 + 12 = 32 CSS px from the
 * frame (E11), so 34 keeps the toolbar (above or below) clear of the top / bottom dot.
 */
export const QUICK_CREATE_TOOLBAR_GAP = 34

/** Whether a single selected object offers quick create dots. */
export function canQuickCreate(node: BoardNode): boolean {
  if (!node || node.data?.locked) return false
  if (node.parentId != null) return false
  if (node.type === 'shape') return node.subtype !== 'line' && node.subtype !== 'freehand' && shapeIsClosed(node.subtype)
  return node.type === 'text' || node.type === 'sticky'
}

/** The world point of a quick create dot for a direction, at the current zoom. */
export function quickCreateDotPoint(node: BoardNode, direction: QuickCreateDirection, scale: number): Point {
  const port = portPointOn(node, direction)
  const normal = connectorPortDirection(direction, node.rotation ?? 0)
  const offset = QUICK_CREATE_DOT_OFFSET / (scale > 0 ? scale : 1)
  return { x: port.x + normal.x * offset, y: port.y + normal.y * offset }
}

export function quickCreateDotsFor(node: BoardNode, scale: number): { direction: QuickCreateDirection; x: number; y: number }[] {
  return CONNECTOR_PORTS.map((direction) => ({
    direction,
    ...quickCreateDotPoint(node, direction, scale),
  }))
}

/** The direction of the quick create dot under a world point, or null. */
export function quickCreateDotAt(
  node: BoardNode,
  world: Point,
  scale: number,
  tolerancePx = QUICK_CREATE_HIT_RADIUS,
): QuickCreateDirection | null {
  const tolerance = tolerancePx / (scale > 0 ? scale : 1)
  let best: { direction: QuickCreateDirection; distance: number } | null = null
  for (const direction of CONNECTOR_PORTS) {
    const dot = quickCreateDotPoint(node, direction, scale)
    const distance = Math.hypot(world.x - dot.x, world.y - dot.y)
    if (distance > tolerance + 1e-9) continue
    if (!best || distance < best.distance) best = { direction, distance }
  }
  return best?.direction ?? null
}

/**
 * The direction of the quick create dot under a world point for hovering (Feishu parity).
 * A resting dot is hovered within its visible radius (5 CSS px). Once hovered, the button
 * grows to 12 CSS px, so the pointer stays on it while it moves inside that button. A
 * different dot under the pointer wins first, so moving straight from one dot to another
 * switches without waiting to leave the old button.
 */
export function quickCreateHoverDotAt(
  node: BoardNode,
  world: Point,
  scale: number,
  current: QuickCreateDirection | null = null,
): QuickCreateDirection | null {
  const fresh = quickCreateDotAt(node, world, scale, QUICK_CREATE_DOT_RADIUS)
  if (fresh) return fresh
  if (!current) return null
  const dot = quickCreateDotPoint(node, current, scale)
  const tolerance = QUICK_CREATE_HOVER_RADIUS / (scale > 0 ? scale : 1)
  return Math.hypot(world.x - dot.x, world.y - dot.y) <= tolerance + 1e-9 ? current : null
}

/**
 * The direction of the quick create dot a press at `world` hits. A resting dot is hit within
 * its visible radius (5 CSS px). A hovered dot is a 24 CSS px button and its whole 12 CSS px
 * radius creates, not only its centre. Any dot directly under the press wins over the
 * hovered one, so a press on another dot still picks that dot.
 */
export function quickCreateClickDotAt(
  node: BoardNode,
  world: Point,
  scale: number,
  hovered: QuickCreateDirection | null = null,
): QuickCreateDirection | null {
  return quickCreateHoverDotAt(node, world, scale, hovered)
}

/** The resting or hovered look of a quick create dot: radius in CSS px and fill. */
export function quickCreateDotAppearance(
  direction: QuickCreateDirection,
  hovered: boolean,
): { direction: QuickCreateDirection; radius: number; fill: string; hovered: boolean } {
  return hovered
    ? { direction, radius: QUICK_CREATE_HOVER_RADIUS, fill: QUICK_CREATE_HOVER_FILL, hovered }
    : { direction, radius: QUICK_CREATE_DOT_RADIUS, fill: QUICK_CREATE_DOT_FILL, hovered }
}

export interface QuickCreateArrowGeometry {
  /** Shaft line as flat [x0, y0, x1, y1] world coordinates. */
  shaft: number[]
  /** Arrow head chevron as flat [x0, y0, x1, y1, x2, y2] world coordinates. */
  head: number[]
  /** Arrow tip (points outward, away from the selected object), world coordinates. */
  tip: Point
  /** Arrow tail, world coordinates. */
  tail: Point
}

/**
 * The white arrow drawn inside a hovered quick create button, pointing outward in the
 * direction of the dot (top ↑, right →, bottom ↓, left ←; rotated with the object like the
 * dots are). Sizes are in CSS px so the arrow keeps its screen size at any zoom.
 */
export function quickCreateArrowGeometry(
  center: Point,
  direction: QuickCreateDirection,
  scale: number,
  rotation = 0,
): QuickCreateArrowGeometry {
  const normal = connectorPortDirection(direction, rotation)
  const perp = { x: -normal.y, y: normal.x }
  const unit = 1 / (scale > 0 ? scale : 1)
  const half = (QUICK_CREATE_ARROW_LENGTH / 2) * unit
  const tip = { x: center.x + normal.x * half, y: center.y + normal.y * half }
  const tail = { x: center.x - normal.x * half, y: center.y - normal.y * half }
  const back = QUICK_CREATE_ARROW_HEAD_DEPTH * unit
  const wingHalf = (QUICK_CREATE_ARROW_HEAD_WIDTH / 2) * unit
  const wing = { x: tip.x - normal.x * back, y: tip.y - normal.y * back }
  const left = { x: wing.x - perp.x * wingHalf, y: wing.y - perp.y * wingHalf }
  const right = { x: wing.x + perp.x * wingHalf, y: wing.y + perp.y * wingHalf }
  return {
    shaft: [tail.x, tail.y, tip.x, tip.y],
    head: [left.x, left.y, tip.x, tip.y, right.x, right.y],
    tip,
    tail,
  }
}

/** Whether two axis-aligned boxes strictly intersect (touching edges do not count). */
export function quickCreateBoxesOverlap(a: BoardBox, b: BoardBox, tolerance = QUICK_CREATE_OVERLAP_EPS): boolean {
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return overlapX > tolerance && overlapY > tolerance
}

/** The perpendicular offsets tried for a colliding position: 0, -1, +1, -2, +2, ... */
export function quickCreateStackOffsets(limit = QUICK_CREATE_MAX_STACK): number[] {
  const offsets = [0]
  for (let step = 1; step <= limit; step += 1) offsets.push(-step, step)
  return offsets
}

/**
 * The AABBs of the objects that block a quick-created object: shapes, text, notes and tables.
 * The original itself, connection lines and group rows (their members are still objects of
 * the board) never block.
 */
function quickCreateBlockers(original: BoardNode, existingNodes: readonly BoardNode[] = []): BoardBox[] {
  const boxes: BoardBox[] = []
  for (const node of existingNodes) {
    if (!node || node.localId === original.localId) continue
    if (node.type === 'connector' || node.type === 'group') continue
    boxes.push(nodeBounds(node))
  }
  return boxes
}

/**
 * The new object placed in `direction` away from `original`: same type, subtype, size,
 * rotation and style, with 120 world units between the two boxes along that direction.
 * When the candidate intersects an existing object (`existingNodes`, AABB with rotation),
 * the position steps along the perpendicular axis in `node size + 40` units: 0,
 * -1 (up for left/right, left for top/bottom), +1, -2, +2, ...; the step follows the
 * object's rotation so stacked rotated objects keep the 40-unit gap. After the stack limit
 * the furthest candidate is used without looping.
 */
export function quickCreateNodeOf(
  original: BoardNode,
  direction: QuickCreateDirection,
  zIndex: number,
  existingNodes: readonly BoardNode[] = [],
): BoardNode {
  let node: BoardNode
  if (original.type === 'shape') node = createShapeNode(original.subtype as BoardShapeKind, 0, 0, zIndex)
  else if (original.type === 'text') node = createTextNode(0, 0, zIndex)
  else node = createStickyNode(0, 0, zIndex)
  node.width = original.width
  node.height = original.height
  node.rotation = original.rotation
  node.style = JSON.parse(JSON.stringify(original.style ?? {}))
  const rotation = original.rotation ?? 0
  const normal = connectorPortDirection(direction, rotation)
  const horizontal = direction === 'left' || direction === 'right'
  const extent = (horizontal ? original.width / 2 + node.width / 2 : original.height / 2 + node.height / 2) + QUICK_CREATE_GAP
  const center = { x: original.x + original.width / 2, y: original.y + original.height / 2 }
  const mainCenter = { x: center.x + normal.x * extent, y: center.y + normal.y * extent }
  const stackAxis = horizontal
    ? connectorPortDirection('bottom', rotation)
    : connectorPortDirection('right', rotation)
  const stackStep = (horizontal ? node.height : node.width) + QUICK_CREATE_STACK_GAP
  const place = (offset: number): Point => {
    const cx = mainCenter.x + stackAxis.x * offset * stackStep
    const cy = mainCenter.y + stackAxis.y * offset * stackStep
    return { x: cx - node.width / 2, y: cy - node.height / 2 }
  }
  const blockers = quickCreateBlockers(original, existingNodes)
  const fits = (position: Point): boolean => {
    if (!blockers.length) return true
    const box = nodeBounds({ x: position.x, y: position.y, width: node.width, height: node.height, rotation })
    return !blockers.some((blocker) => quickCreateBoxesOverlap(box, blocker))
  }
  let position = place(0)
  if (blockers.length && !fits(position)) {
    const offsets = quickCreateStackOffsets()
    for (let index = 1; index < offsets.length; index += 1) {
      const candidate = place(offsets[index])
      if (index === offsets.length - 1) {
        // Every candidate up to the stack limit is occupied: use the furthest one once.
        position = candidate
        break
      }
      if (fits(candidate)) {
        position = candidate
        break
      }
    }
  }
  node.x = position.x
  node.y = position.y
  return node
}

export interface QuickCreatePlan {
  node: BoardNode
  connector: BoardNode
  ops: LocalOp[]
}

export interface QuickCreateParams {
  original: BoardNode
  direction: QuickCreateDirection
  zIndex: number
  /** The row (or negative client id) of the original object. */
  originalRow: number | null
  /** The board's objects, for the AABB collision / stack check. */
  nodes?: readonly BoardNode[]
  /** Alias of `nodes`. */
  existingNodes?: readonly BoardNode[]
}

/**
 * The new object and the polyline connector from the original to it, as one batch of ops:
 * insert the new object, then insert the connector whose ends name the original and the
 * new object's client id (resolved in the same batch).
 */
export function planQuickCreate(params: QuickCreateParams): QuickCreatePlan | null {
  const { original, direction, zIndex, originalRow } = params
  if (!canQuickCreate(original)) return null
  const node = quickCreateNodeOf(original, direction, zIndex, params.nodes ?? params.existingNodes ?? [])
  const fromPort = direction
  const toPort = oppositeConnectorPort(direction)
  const fromPoint = portPointOn(original, fromPort)
  const toPoint = portPointOn(node, toPort)
  const connector = createConnectorNode(fromPoint, toPoint, zIndex + 1, { lineShape: 'polyline' })
  const priorData = JSON.parse(JSON.stringify(connector.data ?? {})) as Record<string, unknown>
  const attachedRow = originalRow != null && originalRow > 0 ? originalRow : null
  connector.data = {
    ...connector.data,
    from: fromPoint,
    to: toPoint,
    fromNodeId: attachedRow,
    toNodeId: node.tempId,
    fromPort,
    toPort,
    fromPortDir: connectorPortDirection(fromPort, original.rotation ?? 0),
    toPortDir: connectorPortDirection(toPort, node.rotation ?? 0),
    fromAnchor: connectorPortAnchor(fromPort),
    toAnchor: connectorPortAnchor(toPort),
  }
  const ops: LocalOp[] = [insertOp(node), insertOp(connector)]
  // The original may still be waiting for its insert: the connector insert cannot name a
  // client id of another batch, so the link is written by an updateData that waits for it.
  if (originalRow != null && originalRow <= 0) {
    ops.push(updateDataOp(connector.localId, { fromNodeId: originalRow }, priorData))
  }
  return { node, connector, ops }
}
