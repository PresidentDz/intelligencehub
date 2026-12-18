/**
 * Quick create dots (PRD F-40, AC-40).
 *
 * Selecting one closed shape (the 25 panel shapes, not the legacy straight line), text or a
 * note shows four light-blue dots just outside the middle of each side of the selection
 * frame. Clicking one creates a same-type, same-shape, same-size, same-style object in that
 * direction (60 world units away) and a polyline connector from the original to the new one,
 * both attached at the facing connection points, in a single undo step.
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
  portPointOn,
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
/** The centre of a dot sits 14.5 CSS px outside the side midpoint of the selection frame. */
export const QUICK_CREATE_DOT_OFFSET = 14.5
/** The gap between the original object and the new one, in world units (A-5). */
export const QUICK_CREATE_GAP = 60
/** Click tolerance around a dot centre, in CSS px. */
export const QUICK_CREATE_HIT_RADIUS = 4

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
 * The new object placed in `direction` away from `original`: same type, subtype, size,
 * rotation and style; 60 world units between the two boxes along that direction.
 */
export function quickCreateNodeOf(original: BoardNode, direction: QuickCreateDirection, zIndex: number): BoardNode {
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
  const newCenter = { x: center.x + normal.x * extent, y: center.y + normal.y * extent }
  node.x = newCenter.x - node.width / 2
  node.y = newCenter.y - node.height / 2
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
}

/**
 * The new object and the polyline connector from the original to it, as one batch of ops:
 * insert the new object, then insert the connector whose ends name the original and the
 * new object's client id (resolved in the same batch).
 */
export function planQuickCreate(params: QuickCreateParams): QuickCreatePlan | null {
  const { original, direction, zIndex, originalRow } = params
  if (!canQuickCreate(original)) return null
  const node = quickCreateNodeOf(original, direction, zIndex)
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
