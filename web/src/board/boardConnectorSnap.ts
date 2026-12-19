/**
 * Connection-point hit tests (PRD F-38, AC-38).
 *
 * The geometry of the four connection points lives in `boardModel` (port points, port
 * directions, port anchors). This module answers the questions the canvas asks while the
 * pointer moves: which object is hovered, and which connection point a drawn or dragged
 * connector end snaps to.
 */
import {
  CONNECTOR_PORTS,
  isConnectorTool,
  portPointOn,
  rotatePoint,
  type BoardNode,
  type BoardTool,
  type ConnectorPort,
  type Point,
} from './boardModel'

/**
 * Whether an object carries connection points: shapes (the 25 panel shapes, not the legacy
 * straight line), text and notes, and any later object type such as a table. Connectors and
 * groups have none.
 */
export function isConnectableTarget(node: { type: string; subtype?: string }): boolean {
  if (node.type === 'connector' || node.type === 'group' || node.type === 'section') return false
  if (node.type === 'shape' && node.subtype === 'line') return false
  if (node.type === 'shape' && node.subtype === 'freehand') return false
  return true
}

/**
 * Whether the four connection points are shown for the current tool and gesture (E11).
 *
 * They belong to the connection-line context only: while a connection-line tool is armed,
 * or while a connection line is being drawn / one of its ends is being dragged. Selecting or
 * hovering an object with the select tool shows the resize handles / quick create dots
 * instead, so the ports never sit on top of the mid-edge resize handles (PRD F-38).
 */
export function connectorPortsVisible(tool: BoardTool | string, interactionKind: string): boolean {
  return isConnectorTool(tool) || interactionKind === 'draw-connector' || interactionKind === 'connect'
}

/** How close (screen pixels) the pointer must be to an object to snap to its nearest port. */
export const PORT_SNAP_RADIUS_PX = 18

function centerOf(target: { x: number; y: number; width: number; height: number }): Point {
  return { x: target.x + target.width / 2, y: target.y + target.height / 2 }
}

/** A world point in the object's own (unrotated) frame. */
function localPointOf(target: { x: number; y: number; width: number; height: number; rotation?: number }, point: Point): Point {
  const rotation = target.rotation ?? 0
  return rotation ? rotatePoint(point, centerOf(target), -rotation) : point
}

/** True when a world point lies inside the object's box (rotation included). */
export function pointInTargetBox(
  target: { x: number; y: number; width: number; height: number; rotation?: number },
  point: Point,
): boolean {
  const local = localPointOf(target, point)
  return local.x >= target.x && local.x <= target.x + target.width
    && local.y >= target.y && local.y <= target.y + target.height
}

/** The distance from a world point to the nearest point of the object's box (0 inside). */
export function boxDistanceTo(
  target: { x: number; y: number; width: number; height: number; rotation?: number },
  point: Point,
): number {
  const local = localPointOf(target, point)
  const dx = Math.max(target.x - local.x, 0, local.x - (target.x + target.width))
  const dy = Math.max(target.y - local.y, 0, local.y - (target.y + target.height))
  return Math.hypot(dx, dy)
}

export interface PortSnapResult {
  target: BoardNode
  port: ConnectorPort
  /** The world point of the snapped connection point. */
  point: Point
}

/**
 * The connection point a pointer snaps to (PRD F-38): among the objects the pointer is over
 * or within `radiusPx` of, the closest object wins (the topmost one on a tie), and of its
 * four connection points the nearest one to the pointer is taken.
 */
export function snapPortAt(
  nodes: readonly BoardNode[],
  world: Point,
  scale: number,
  options: { excludeLocalId?: string | null; radiusPx?: number } = {},
): PortSnapResult | null {
  const radius = (options.radiusPx ?? PORT_SNAP_RADIUS_PX) / (scale > 0 ? scale : 1)
  let best: { target: BoardNode; distance: number } | null = null
  for (const target of nodes) {
    if (!isConnectableTarget(target)) continue
    if (options.excludeLocalId && target.localId === options.excludeLocalId) continue
    const distance = boxDistanceTo(target, world)
    if (distance > radius + 1e-9) continue
    if (!best) {
      best = { target, distance }
      continue
    }
    if (distance < best.distance - 1e-9
      || (Math.abs(distance - best.distance) <= 1e-9
        && (target.zIndex > best.target.zIndex
          || (target.zIndex === best.target.zIndex && target.localId.localeCompare(best.target.localId) > 0)))) {
      best = { target, distance }
    }
  }
  if (!best) return null
  let port: ConnectorPort = 'right'
  let point: Point = portPointOn(best.target, port)
  let bestDistance = Infinity
  for (const candidate of CONNECTOR_PORTS) {
    const at = portPointOn(best.target, candidate)
    const distance = Math.hypot(at.x - world.x, at.y - world.y)
    if (distance < bestDistance) {
      bestDistance = distance
      port = candidate
      point = at
    }
  }
  return { target: best.target, port, point }
}

/** The topmost object with connection points under the pointer, for showing its ports. */
export function hoverConnectableAt(nodes: readonly BoardNode[], world: Point): BoardNode | null {
  let best: BoardNode | null = null
  for (const node of nodes) {
    if (!isConnectableTarget(node)) continue
    if (!pointInTargetBox(node, world)) continue
    if (!best || node.zIndex > best.zIndex
      || (node.zIndex === best.zIndex && node.localId.localeCompare(best.localId) > 0)) {
      best = node
    }
  }
  return best
}
