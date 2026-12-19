/**
 * Connection-line routing (PRD F-33/F-34/F-38, E12): the four route kinds, port-aware
 * orthogonal routing and deterministic obstacle avoidance shared by the canvas and the
 * front-end export (the Java export in BoardExportController mirrors this file).
 *
 * Everything here is a pure function of its arguments. The old port / bend routes are kept
 * byte-for-byte compatible: without obstacles (or when the old route does not enter any
 * obstacle) `connectorRoutePoints` returns exactly what it returned before.
 */
export interface RoutePoint {
  x: number
  y: number
}

export type RoutingRoute = 'straight' | 'polyline' | 'rightAngle' | 'curve'

/** An axis-aligned obstacle box (world units) with optional identity used to recognise the
 * source / target objects whose own port stubs may cross their margin. */
export interface ConnectorObstacle {
  /** Axis-aligned obstacle box (world units): the inflated gap of third-party obstacles. */
  x: number
  y: number
  width: number
  height: number
  id?: string | number
  aliases?: readonly (string | number)[]
  /**
   * The unrotated box and rotation of the object (E12 D1b). Used only when the obstacle is
   * the source or target of the line, so the route may pass the empty corners of its
   * rotated AABB while still avoiding the actual rotated rectangle.
   */
  obb?: { x: number; y: number; width: number; height: number; rotation: number }
}

export interface ConnectorRouteOptions {
  obstacles?: readonly ConnectorObstacle[] | null
  /** Link ids of the source / target objects (`data.fromNodeId` / `toNodeId`). */
  fromNodeId?: string | number | null
  toNodeId?: string | number | null
}

/** The gap kept between an avoiding route and every shape box (world units). */
export const CONNECTOR_ROUTE_MARGIN = 12
/** The outward stub length of an avoiding route (world units; grows to leave a rotated own box). */
export const CONNECTOR_ROUTE_STUB = 32
/** The smallest clearance a rounded corner keeps from a shape box. */
export const CONNECTOR_ROUTE_MIN_CLEARANCE = 8
/** Extra cost of one turn, so the route prefers fewer bends. */
export const CONNECTOR_ROUTE_TURN_PENALTY = 20
/** Corner radius used to smooth an avoiding `curve` route. */
export const CONNECTOR_ROUTE_CURVE_RADIUS = 16
/** Numeric tolerance shared by the geometry comparisons. */
export const CONNECTOR_ROUTE_EPS = 1e-9

/**
 * The corner of a polyline: the line leaves the start horizontally (or vertically)
 * and turns towards the end in the middle of the way.
 */
export function connectorAutoBend(from: RoutePoint, to: RoutePoint): RoutePoint {
  const dx = Math.abs(to.x - from.x)
  const dy = Math.abs(to.y - from.y)
  if (dx >= dy) return { x: (from.x + to.x) / 2, y: from.y }
  return { x: from.x, y: (from.y + to.y) / 2 }
}

/** How many points the smooth bend of a polyline is drawn with (old `elbow`). */
export const CONNECTOR_CURVE_STEPS = 24
/** How many points a cubic Bézier curve route is sampled with. */
export const CONNECTOR_BEZIER_STEPS = 32

/**
 * The points of the smooth bend of a polyline: a quadratic curve from the start to the
 * end with the bend as its control point.
 */
export function connectorCurvePoints(from: RoutePoint, bend: RoutePoint, to: RoutePoint, steps = CONNECTOR_CURVE_STEPS): RoutePoint[] {
  const points: RoutePoint[] = []
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps
    const rest = 1 - t
    points.push({
      x: rest * rest * from.x + 2 * rest * t * bend.x + t * t * to.x,
      y: rest * rest * from.y + 2 * rest * t * bend.y + t * t * to.y,
    })
  }
  return points
}

/** The two control points of the cubic Bézier route (PRD A-2). */
export function connectorCurveControls(from: RoutePoint, to: RoutePoint, bend: RoutePoint): { c1: RoutePoint; c2: RoutePoint } {
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
  if (horizontal) return { c1: { x: bend.x, y: from.y }, c2: { x: bend.x, y: to.y } }
  return { c1: { x: from.x, y: bend.y }, c2: { x: to.x, y: bend.y } }
}

/** Sample a cubic Bézier curve. */
export function connectorCubicPoints(from: RoutePoint, c1: RoutePoint, c2: RoutePoint, to: RoutePoint, steps = CONNECTOR_BEZIER_STEPS): RoutePoint[] {
  const points: RoutePoint[] = []
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps
    const rest = 1 - t
    points.push({
      x: rest * rest * rest * from.x + 3 * rest * rest * t * c1.x + 3 * rest * t * t * c2.x + t * t * t * to.x,
      y: rest * rest * rest * from.y + 3 * rest * rest * t * c1.y + 3 * rest * t * t * c2.y + t * t * t * to.y,
    })
  }
  return points
}

/** The sharp orthogonal points of the right-angle route (PRD F-34). */
export function connectorRightAnglePoints(from: RoutePoint, to: RoutePoint, bend: RoutePoint): RoutePoint[] {
  const points: RoutePoint[] = [{ ...from }]
  const push = (point: RoutePoint) => {
    const last = points[points.length - 1]
    if (!samePoint(last, point)) points.push(point)
  }
  if (Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)) {
    push({ x: bend.x, y: from.y })
    push({ x: bend.x, y: to.y })
  } else {
    push({ x: from.x, y: bend.y })
    push({ x: to.x, y: bend.y })
  }
  push({ ...to })
  return points
}

/** The distance a port route first leaves the connection point before turning (F-38). */
export const CONNECTOR_PORT_STUB = 24
/** The corner radius of the smooth polyline route when it comes from ports. */
export const CONNECTOR_PORT_ROUND_RADIUS = 12
export const CONNECTOR_PORT_ROUND_STEPS = 8
/** The smallest tangent handle of the port-aware curve route. */
export const CONNECTOR_PORT_CURVE_MIN_HANDLE = 40

function samePoint(a: RoutePoint, b: RoutePoint): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
}

function directionOrNull(value: RoutePoint | null | undefined): RoutePoint | null {
  if (!value) return null
  const norm = Math.hypot(value.x, value.y)
  if (!Number.isFinite(norm) || norm < 1e-9) return null
  return { x: value.x / norm, y: value.y / norm }
}

function simplifyPortRoute(points: RoutePoint[]): RoutePoint[] {
  const out: RoutePoint[] = []
  for (const point of points) {
    const last = out[out.length - 1]
    if (last && Math.hypot(last.x - point.x, last.y - point.y) < 1e-6) continue
    out.push({ x: point.x, y: point.y })
  }
  for (let index = 1; index < out.length - 1;) {
    const a = out[index - 1], b = out[index], c = out[index + 1]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)
    if (Math.abs(cross) < 1e-6 && dot >= 0) out.splice(index, 1)
    else index += 1
  }
  return out
}

/**
 * The sharp orthogonal route from one connection point to another (PRD F-38). The line
 * leaves the start along its port's outward direction, turns only at right angles between
 * the two stubs, and arrives at the end from the outside of its port. Basic L / Z routing
 * only: the obstacle-avoiding variant is `routeConnectorAvoiding`.
 */
export function connectorPortOrthogonalPoints(
  from: RoutePoint,
  to: RoutePoint,
  fromDir: RoutePoint | null | undefined,
  toDir: RoutePoint | null | undefined,
): RoutePoint[] {
  const chord = Math.hypot(to.x - from.x, to.y - from.y)
  const fallback = chord > 1e-9 ? { x: (to.x - from.x) / chord, y: (to.y - from.y) / chord } : { x: 1, y: 0 }
  const f = directionOrNull(fromDir) ?? fallback
  const t = directionOrNull(toDir) ?? fallback
  const stub = chord > 1e-6 ? Math.min(CONNECTOR_PORT_STUB, chord / 2) : 0
  const p1 = { x: from.x + f.x * stub, y: from.y + f.y * stub }
  const p2 = { x: to.x + t.x * stub, y: to.y + t.y * stub }
  const route: RoutePoint[] = [{ x: from.x, y: from.y }]
  const add = (point: RoutePoint) => {
    const last = route[route.length - 1]
    if (Math.hypot(last.x - point.x, last.y - point.y) > 1e-6) route.push(point)
  }
  add(p1)
  const fh = Math.abs(f.x) >= Math.abs(f.y)
  const th = Math.abs(t.x) >= Math.abs(t.y)
  if (fh && th) {
    const sxFrom = f.x >= 0 ? 1 : -1
    // The direction the line travels into the target after passing the to-port stub.
    const arrive = t.x <= 0 ? 1 : -1
    if (sxFrom > 0 && arrive > 0) {
      if (p1.x <= p2.x) {
        const mid = (p1.x + p2.x) / 2
        add({ x: mid, y: p1.y }); add({ x: mid, y: p2.y })
      } else {
        const x = Math.max(p1.x, p2.x) + stub
        add({ x, y: p1.y }); add({ x, y: p2.y })
      }
    } else if (sxFrom < 0 && arrive < 0) {
      if (p1.x >= p2.x) {
        const mid = (p1.x + p2.x) / 2
        add({ x: mid, y: p1.y }); add({ x: mid, y: p2.y })
      } else {
        const x = Math.min(p1.x, p2.x) - stub
        add({ x, y: p1.y }); add({ x, y: p2.y })
      }
    } else if (sxFrom > 0 && arrive < 0) {
      const x = Math.max(p1.x, p2.x)
      add({ x, y: p1.y }); add({ x, y: p2.y })
    } else {
      const x = Math.min(p1.x, p2.x)
      add({ x, y: p1.y }); add({ x, y: p2.y })
    }
    add(p2)
  } else if (!fh && !th) {
    const syFrom = f.y >= 0 ? 1 : -1
    const arrive = t.y <= 0 ? 1 : -1
    if (syFrom > 0 && arrive > 0) {
      if (p1.y <= p2.y) {
        const mid = (p1.y + p2.y) / 2
        add({ x: p1.x, y: mid }); add({ x: p2.x, y: mid })
      } else {
        const y = Math.max(p1.y, p2.y) + stub
        add({ x: p1.x, y }); add({ x: p2.x, y })
      }
    } else if (syFrom < 0 && arrive < 0) {
      if (p1.y >= p2.y) {
        const mid = (p1.y + p2.y) / 2
        add({ x: p1.x, y: mid }); add({ x: p2.x, y: mid })
      } else {
        const y = Math.min(p1.y, p2.y) - stub
        add({ x: p1.x, y }); add({ x: p2.x, y })
      }
    } else if (syFrom > 0 && arrive < 0) {
      const y = Math.max(p1.y, p2.y)
      add({ x: p1.x, y }); add({ x: p2.x, y })
    } else {
      const y = Math.min(p1.y, p2.y)
      add({ x: p1.x, y }); add({ x: p2.x, y })
    }
    add(p2)
  } else if (fh) {
    const sxFrom = f.x >= 0 ? 1 : -1
    if ((p2.x - p1.x) * sxFrom >= 0) {
      add({ x: p2.x, y: p1.y })
    } else {
      add({ x: p1.x, y: p2.y })
    }
    add(p2)
  } else {
    const syFrom = f.y >= 0 ? 1 : -1
    if ((p2.y - p1.y) * syFrom >= 0) {
      add({ x: p1.x, y: p2.y })
    } else {
      add({ x: p2.x, y: p1.y })
    }
    add(p2)
  }
  add(to)
  return simplifyPortRoute(route)
}

/** Rounds the corners of an orthogonal route into a smooth polyline (PRD F-34/F-38). */
export function connectorRoundCorners(
  points: RoutePoint[],
  radius = CONNECTOR_PORT_ROUND_RADIUS,
  steps = CONNECTOR_PORT_ROUND_STEPS,
): RoutePoint[] {
  if (points.length <= 2) return points.map((point) => ({ ...point }))
  const result: RoutePoint[] = [{ ...points[0] }]
  for (let index = 1; index < points.length - 1; index += 1) {
    const a = points[index - 1], b = points[index], c = points[index + 1]
    const d1 = Math.hypot(b.x - a.x, b.y - a.y)
    const d2 = Math.hypot(c.x - b.x, c.y - b.y)
    const r = Math.min(radius, d1 / 2, d2 / 2)
    if (r < 1e-3 || d1 < 1e-9 || d2 < 1e-9) {
      const last = result[result.length - 1]
      if (Math.hypot(last.x - b.x, last.y - b.y) > 1e-6) result.push({ ...b })
      continue
    }
    const start = { x: b.x + (a.x - b.x) * r / d1, y: b.y + (a.y - b.y) * r / d1 }
    const end = { x: b.x + (c.x - b.x) * r / d2, y: b.y + (c.y - b.y) * r / d2 }
    for (let step = 0; step <= steps; step += 1) {
      const t = step / steps
      const rest = 1 - t
      const point = {
        x: rest * rest * start.x + 2 * rest * t * b.x + t * t * end.x,
        y: rest * rest * start.y + 2 * rest * t * b.y + t * t * end.y,
      }
      const last = result[result.length - 1]
      if (!last || Math.hypot(last.x - point.x, last.y - point.y) > 1e-6) result.push(point)
    }
  }
  const lastPoint = points[points.length - 1]
  const tail = result[result.length - 1]
  if (Math.hypot(tail.x - lastPoint.x, tail.y - lastPoint.y) > 1e-6) result.push({ ...lastPoint })
  return result
}

/** The points of a route that leaves and arrives along connection-point directions. */
export function connectorPortRoutePoints(
  route: RoutingRoute,
  from: RoutePoint,
  to: RoutePoint,
  fromDir: RoutePoint | null | undefined,
  toDir: RoutePoint | null | undefined,
): RoutePoint[] {
  if (route === 'straight') return [from, to]
  const chordLen = Math.hypot(to.x - from.x, to.y - from.y)
  const chord = chordLen > 1e-9 ? { x: (to.x - from.x) / chordLen, y: (to.y - from.y) / chordLen } : { x: 1, y: 0 }
  const f = directionOrNull(fromDir) ?? chord
  const t = directionOrNull(toDir) ?? chord
  if (route === 'rightAngle') return connectorPortOrthogonalPoints(from, to, f, t)
  if (route === 'polyline') return connectorRoundCorners(connectorPortOrthogonalPoints(from, to, f, t))
  const handle = Math.max(CONNECTOR_PORT_CURVE_MIN_HANDLE, chordLen * 0.45)
  const c1 = { x: from.x + f.x * handle, y: from.y + f.y * handle }
  const c2 = { x: to.x + t.x * handle, y: to.y + t.y * handle }
  return connectorCubicPoints(from, c1, c2, to)
}

function baseRoutePoints(
  route: RoutingRoute,
  from: RoutePoint,
  to: RoutePoint,
  bend?: RoutePoint,
  directions?: { from?: RoutePoint | null; to?: RoutePoint | null },
): RoutePoint[] {
  if (route === 'straight') return [{ ...from }, { ...to }]
  if (directions && (directionOrNull(directions.from) || directionOrNull(directions.to))) {
    return connectorPortRoutePoints(route, from, to, directions.from, directions.to)
  }
  const control = bend ?? connectorAutoBend(from, to)
  if (route === 'rightAngle') return connectorRightAnglePoints(from, to, control)
  if (route === 'curve') {
    const { c1, c2 } = connectorCurveControls(from, to, control)
    return connectorCubicPoints(from, c1, c2, to)
  }
  return connectorCurvePoints(from, control, to)
}

/**
 * The route points of a connection line, by route kind. When `options` carries obstacles
 * and the old route enters one, the route is re-planned around the obstacles
 * (E12); otherwise the old path is returned unchanged.
 */
export function connectorRoutePoints(
  route: RoutingRoute,
  from: RoutePoint,
  to: RoutePoint,
  bend?: RoutePoint,
  directions?: { from?: RoutePoint | null; to?: RoutePoint | null },
  options?: ConnectorRouteOptions | readonly ConnectorObstacle[] | null,
): RoutePoint[] {
  if (route === 'straight') return [{ ...from }, { ...to }]
  const base = baseRoutePoints(route, from, to, bend, directions)
  const scene: ConnectorRouteOptions | null = !options
    ? null
    : Array.isArray(options)
      ? { obstacles: options as readonly ConnectorObstacle[] }
      : options as ConnectorRouteOptions
  const obstacles = scene?.obstacles
  if (!scene || !obstacles || !obstacles.length) return base
  return routeConnectorAvoiding(route, from, to, directions?.from ?? null, directions?.to ?? null, bend, scene)
}

// ---------------------------------------------------------------------------------------
// Deterministic obstacle avoidance (E12)
// ---------------------------------------------------------------------------------------

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

function inflate(obstacle: ConnectorObstacle, margin: number): Rect {
  return {
    x: obstacle.x - margin,
    y: obstacle.y - margin,
    width: obstacle.width + margin * 2,
    height: obstacle.height + margin * 2,
  }
}

/** Segment vs open interior of an axis-aligned rectangle (touching edges is clear). */
function segmentIntersectsRectInterior(a: RoutePoint, b: RoutePoint, rect: Rect): boolean {
  const left = rect.x + CONNECTOR_ROUTE_EPS
  const right = rect.x + rect.width - CONNECTOR_ROUTE_EPS
  const top = rect.y + CONNECTOR_ROUTE_EPS
  const bottom = rect.y + rect.height - CONNECTOR_ROUTE_EPS
  if (right <= left || bottom <= top) return false
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  // Liang-Barsky clipping of the segment against the shrunk (open-interior) rect.
  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) < 1e-12) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  if (!clip(-dx, a.x - left)) return false
  if (!clip(dx, right - a.x)) return false
  if (!clip(-dy, a.y - top)) return false
  if (!clip(dy, bottom - a.y)) return false
  return t1 - t0 > 1e-12
}

function pointInsideRectInterior(point: RoutePoint, rect: Rect): boolean {
  return point.x > rect.x + CONNECTOR_ROUTE_EPS && point.x < rect.x + rect.width - CONNECTOR_ROUTE_EPS
    && point.y > rect.y + CONNECTOR_ROUTE_EPS && point.y < rect.y + rect.height - CONNECTOR_ROUTE_EPS
}

interface ObbRect {
  cx: number
  cy: number
  halfWidth: number
  halfHeight: number
  cos: number
  sin: number
}

function obbOfObstacle(obstacle: ConnectorObstacle): ObbRect {
  const box = obstacle.obb ?? {
    x: obstacle.x, y: obstacle.y, width: obstacle.width, height: obstacle.height, rotation: 0,
  }
  const rad = (box.rotation ?? 0) * Math.PI / 180
  return {
    cx: box.x + box.width / 2,
    cy: box.y + box.height / 2,
    halfWidth: box.width / 2,
    halfHeight: box.height / 2,
    cos: Math.cos(rad),
    sin: Math.sin(rad),
  }
}

function toObbLocal(point: RoutePoint, obb: ObbRect): RoutePoint {
  const dx = point.x - obb.cx
  const dy = point.y - obb.cy
  return { x: dx * obb.cos + dy * obb.sin, y: -dx * obb.sin + dy * obb.cos }
}

function pointInsideObbInterior(point: RoutePoint, obb: ObbRect): boolean {
  if (obb.halfWidth <= CONNECTOR_ROUTE_EPS || obb.halfHeight <= CONNECTOR_ROUTE_EPS) return false
  const local = toObbLocal(point, obb)
  return local.x > -obb.halfWidth + CONNECTOR_ROUTE_EPS && local.x < obb.halfWidth - CONNECTOR_ROUTE_EPS
    && local.y > -obb.halfHeight + CONNECTOR_ROUTE_EPS && local.y < obb.halfHeight - CONNECTOR_ROUTE_EPS
}

function segmentIntersectsObbInterior(a: RoutePoint, b: RoutePoint, obb: ObbRect): boolean {
  if (obb.halfWidth <= CONNECTOR_ROUTE_EPS || obb.halfHeight <= CONNECTOR_ROUTE_EPS) return false
  const localA = toObbLocal(a, obb)
  const localB = toObbLocal(b, obb)
  return segmentIntersectsRectInterior(localA, localB, {
    x: -obb.halfWidth, y: -obb.halfHeight, width: obb.halfWidth * 2, height: obb.halfHeight * 2,
  })
}

/**
 * Own source/target actual outlines: the path may leave the source and enter the target
 * (the connected initial/final segments), but must not cross the actual shape anywhere else
 * (a rotated AABB's empty corners are not blocked at all — D1b).
 */
function pathClearOfOwnObbs(
  path: readonly RoutePoint[],
  ownFromObb: ObbRect | null,
  ownToObb: ObbRect | null,
): boolean {
  if ((!ownFromObb && !ownToObb) || path.length < 2) return true
  const lastSegment = path.length - 2
  let allowFromEnd = -1
  if (ownFromObb) {
    let index = 0
    while (index <= lastSegment && segmentIntersectsObbInterior(path[index], path[index + 1], ownFromObb)) index += 1
    allowFromEnd = index - 1
  }
  let allowToStart = lastSegment + 1
  if (ownToObb) {
    let index = lastSegment
    while (index >= 0 && segmentIntersectsObbInterior(path[index], path[index + 1], ownToObb)) index -= 1
    allowToStart = index + 1
  }
  for (let index = 0; index < path.length - 1; index += 1) {
    const a = path[index], b = path[index + 1]
    if (ownFromObb && index > allowFromEnd && segmentIntersectsObbInterior(a, b, ownFromObb)) return false
    if (ownToObb && index < allowToStart && segmentIntersectsObbInterior(a, b, ownToObb)) return false
  }
  return true
}

function containsInclusive(point: RoutePoint, obstacle: ConnectorObstacle): boolean {
  return point.x >= obstacle.x - CONNECTOR_ROUTE_EPS && point.x <= obstacle.x + obstacle.width + CONNECTOR_ROUTE_EPS
    && point.y >= obstacle.y - CONNECTOR_ROUTE_EPS && point.y <= obstacle.y + obstacle.height + CONNECTOR_ROUTE_EPS
}

function obstacleMatchesId(obstacle: ConnectorObstacle, id: string | number): boolean {
  if (obstacle.id != null && String(obstacle.id) === String(id)) return true
  if (obstacle.aliases) {
    for (const alias of obstacle.aliases) {
      if (alias != null && String(alias) === String(id)) return true
    }
  }
  return false
}

function findOwnObstacle(
  obstacles: readonly ConnectorObstacle[],
  point: RoutePoint,
  id: string | number | null,
  direction: RoutePoint,
): number {
  if (id != null) {
    for (let index = 0; index < obstacles.length; index += 1) {
      if (obstacleMatchesId(obstacles[index], id)) return index
    }
  }
  // Plain boxes (pure callers) or an unlinked endpoint: the source / target box is the one
  // holding the port point whose body lies behind the outward port direction (a third-party
  // obstacle touching the port lies ahead of it); the smallest such box wins.
  let best = -1
  let bestArea = Infinity
  let bestBehind = false
  for (let index = 0; index < obstacles.length; index += 1) {
    const obstacle = obstacles[index]
    if (!containsInclusive(point, obstacle)) continue
    const area = obstacle.width * obstacle.height
    const cx = obstacle.x + obstacle.width / 2
    const cy = obstacle.y + obstacle.height / 2
    const behind = (cx - point.x) * direction.x + (cy - point.y) * direction.y <= CONNECTOR_ROUTE_EPS
    const better = best < 0
      || (behind && !bestBehind)
      || (behind === bestBehind && (area < bestArea - 1e-9
        || (Math.abs(area - bestArea) <= 1e-9 && (obstacle.x < obstacles[best].x
          || (obstacle.x === obstacles[best].x && obstacle.y < obstacles[best].y)))))
    if (better) {
      best = index
      bestArea = area
      bestBehind = behind
    }
  }
  return best
}

/**
 * Whether every segment of `path` keeps clear of every box, except the stretch that leaves
 * the source box from its port and the stretch that enters the target box to its port
 * (a sampled curve can spend several short segments inside the own box's margin).
 */
function pathClearOfBoxes(
  path: readonly RoutePoint[],
  boxes: readonly Rect[],
  ownFrom: number,
  ownTo: number,
  ownFromObb: ObbRect | null = null,
  ownToObb: ObbRect | null = null,
): boolean {
  if (path.length < 2) return true
  const lastSegment = path.length - 2
  let allowFromEnd = -1
  if (ownFrom >= 0 && ownFrom < boxes.length) {
    let index = 0
    while (index <= lastSegment && segmentIntersectsRectInterior(path[index], path[index + 1], boxes[ownFrom])) index += 1
    allowFromEnd = index - 1
  }
  let allowToStart = lastSegment + 1
  if (ownTo >= 0 && ownTo < boxes.length) {
    let index = lastSegment
    while (index >= 0 && segmentIntersectsRectInterior(path[index], path[index + 1], boxes[ownTo])) index -= 1
    allowToStart = index + 1
  }
  for (let index = 0; index < path.length - 1; index += 1) {
    const a = path[index], b = path[index + 1]
    for (let k = 0; k < boxes.length; k += 1) {
      if (k === ownFrom && index <= allowFromEnd) continue
      if (k === ownTo && index >= allowToStart) continue
      if (segmentIntersectsRectInterior(a, b, boxes[k])) return false
    }
  }
  return pathClearOfOwnObbs(path, ownFromObb, ownToObb)
}

function rayExitDistance(point: RoutePoint, direction: RoutePoint, rect: Rect): number {
  const left = rect.x
  const right = rect.x + rect.width
  const top = rect.y
  const bottom = rect.y + rect.height
  if (!(point.x >= left - CONNECTOR_ROUTE_EPS && point.x <= right + CONNECTOR_ROUTE_EPS
    && point.y >= top - CONNECTOR_ROUTE_EPS && point.y <= bottom + CONNECTOR_ROUTE_EPS)) return 0
  let best = Infinity
  if (direction.x > CONNECTOR_ROUTE_EPS) best = Math.min(best, (right - point.x) / direction.x)
  else if (direction.x < -CONNECTOR_ROUTE_EPS) best = Math.min(best, (left - point.x) / direction.x)
  if (direction.y > CONNECTOR_ROUTE_EPS) best = Math.min(best, (bottom - point.y) / direction.y)
  else if (direction.y < -CONNECTOR_ROUTE_EPS) best = Math.min(best, (top - point.y) / direction.y)
  return best === Infinity ? 0 : Math.max(0, best)
}

function stubLength(point: RoutePoint, direction: RoutePoint, ownInflated: Rect | null): number {
  if (!ownInflated) return CONNECTOR_ROUTE_STUB
  const exit = rayExitDistance(point, direction, ownInflated)
  return Math.max(CONNECTOR_ROUTE_STUB, Math.ceil(exit + 1e-6) + 1)
}

function stubClear(a: RoutePoint, b: RoutePoint, ownIndex: number, inflated: readonly Rect[]): boolean {
  for (let index = 0; index < inflated.length; index += 1) {
    if (index === ownIndex) continue
    if (segmentIntersectsRectInterior(a, b, inflated[index])) return false
  }
  return true
}

function pointFree(point: RoutePoint, inflated: readonly Rect[]): boolean {
  for (const rect of inflated) {
    if (pointInsideRectInterior(point, rect)) return false
  }
  return true
}

function sortedUnique(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b)
  const out: number[] = []
  for (const value of sorted) {
    if (!out.length || Math.abs(value - out[out.length - 1]) > 1e-6) out.push(value)
  }
  return out
}

function coordIndex(values: readonly number[], target: number): number {
  let best = -1
  let bestDistance = Infinity
  for (let index = 0; index < values.length; index += 1) {
    const distance = Math.abs(values[index] - target)
    if (distance <= 1e-6 && distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  }
  return best
}

/** The grid path from the start node to the goal node, or null when no orthogonal way exists. */
function gridRoute(
  startPoint: RoutePoint,
  goalPoint: RoutePoint,
  inflated: readonly Rect[],
  oriented: readonly ObbRect[] = [],
): RoutePoint[] | null {
  const xsRaw: number[] = [startPoint.x, goalPoint.x]
  const ysRaw: number[] = [startPoint.y, goalPoint.y]
  for (const rect of inflated) {
    xsRaw.push(rect.x, rect.x + rect.width)
    ysRaw.push(rect.y, rect.y + rect.height)
  }
  for (const obb of oriented) {
    const hx = obb.halfWidth * Math.abs(obb.cos) + obb.halfHeight * Math.abs(obb.sin)
    const hy = obb.halfWidth * Math.abs(obb.sin) + obb.halfHeight * Math.abs(obb.cos)
    xsRaw.push(obb.cx - hx, obb.cx + hx)
    ysRaw.push(obb.cy - hy, obb.cy + hy)
  }
  const xs = sortedUnique(xsRaw)
  const ys = sortedUnique(ysRaw)
  const width = xs.length
  const height = ys.length
  if (!width || !height) return null
  const nodeCount = width * height
  const free = new Uint8Array(nodeCount)
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width; i += 1) {
      let blocked = false
      const point = { x: xs[i], y: ys[j] }
      for (const rect of inflated) {
        if (pointInsideRectInterior(point, rect)) { blocked = true; break }
      }
      if (!blocked) {
        for (const obb of oriented) {
          if (pointInsideObbInterior(point, obb)) { blocked = true; break }
        }
      }
      free[j * width + i] = blocked ? 0 : 1
    }
  }
  const hWidth = Math.max(0, width - 1)
  const hOpen = new Uint8Array(height * hWidth)
  for (let j = 0; j < height; j += 1) {
    for (let i = 0; i < width - 1; i += 1) {
      if (!free[j * width + i] || !free[j * width + i + 1]) continue
      const a = { x: xs[i], y: ys[j] }
      const b = { x: xs[i + 1], y: ys[j] }
      let open = true
      for (const rect of inflated) {
        if (segmentIntersectsRectInterior(a, b, rect)) { open = false; break }
      }
      if (open) {
        for (const obb of oriented) {
          if (segmentIntersectsObbInterior(a, b, obb)) { open = false; break }
        }
      }
      hOpen[j * hWidth + i] = open ? 1 : 0
    }
  }
  const vOpen = new Uint8Array(Math.max(0, height - 1) * width)
  for (let j = 0; j < height - 1; j += 1) {
    for (let i = 0; i < width; i += 1) {
      if (!free[j * width + i] || !free[(j + 1) * width + i]) continue
      const a = { x: xs[i], y: ys[j] }
      const b = { x: xs[i], y: ys[j + 1] }
      let open = true
      for (const rect of inflated) {
        if (segmentIntersectsRectInterior(a, b, rect)) { open = false; break }
      }
      if (open) {
        for (const obb of oriented) {
          if (segmentIntersectsObbInterior(a, b, obb)) { open = false; break }
        }
      }
      vOpen[j * width + i] = open ? 1 : 0
    }
  }
  const si = coordIndex(xs, startPoint.x)
  const sj = coordIndex(ys, startPoint.y)
  const gi = coordIndex(xs, goalPoint.x)
  const gj = coordIndex(ys, goalPoint.y)
  if (si < 0 || sj < 0 || gi < 0 || gj < 0) return null
  const startNode = sj * width + si
  const goalNode = gj * width + gi
  if (!free[startNode] || !free[goalNode]) return null
  if (startNode === goalNode) return [{ x: xs[si], y: ys[sj] }]

  // Directions: 0 east (+x), 1 south (+y), 2 west (-x), 3 north (-y).
  const neighbor = (node: number, dir: number): number => {
    const i = node % width
    const j = (node - i) / width
    if (dir === 0) {
      if (i + 1 >= width || !hOpen[j * hWidth + i]) return -1
      return node + 1
    }
    if (dir === 2) {
      if (i <= 0 || !hOpen[j * hWidth + i - 1]) return -1
      return node - 1
    }
    if (dir === 1) {
      if (j + 1 >= height || !vOpen[j * width + i]) return -1
      return node + width
    }
    if (j <= 0 || !vOpen[(j - 1) * width + i]) return -1
    return node - width
  }
  const edgeLength = (node: number, dir: number): number => {
    const i = node % width
    const j = (node - i) / width
    if (dir === 0) return xs[i + 1] - xs[i]
    if (dir === 2) return xs[i] - xs[i - 1]
    if (dir === 1) return ys[j + 1] - ys[j]
    return ys[j] - ys[j - 1]
  }

  const stateCount = nodeCount * 4
  const dist = new Float64Array(stateCount)
  dist.fill(Infinity)
  const prev = new Int32Array(stateCount)
  prev.fill(-1)
  const heapStates: number[] = []
  const heapCosts: number[] = []
  const heapLess = (costA: number, stateA: number, costB: number, stateB: number): boolean =>
    costA < costB || (costA === costB && stateA < stateB)
  const heapPush = (state: number, cost: number) => {
    let index = heapStates.length
    heapStates.push(state)
    heapCosts.push(cost)
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (!heapLess(heapCosts[index], heapStates[index], heapCosts[parent], heapStates[parent])) break
      const ts = heapStates[parent]; heapStates[parent] = heapStates[index]; heapStates[index] = ts
      const tc = heapCosts[parent]; heapCosts[parent] = heapCosts[index]; heapCosts[index] = tc
      index = parent
    }
  }
  const heapPop = (): { state: number; cost: number } | null => {
    const length = heapStates.length
    if (!length) return null
    const state = heapStates[0]
    const cost = heapCosts[0]
    const lastState = heapStates[length - 1]
    const lastCost = heapCosts[length - 1]
    heapStates.pop()
    heapCosts.pop()
    const size = heapStates.length
    if (size > 0) {
      heapStates[0] = lastState
      heapCosts[0] = lastCost
      let index = 0
      for (;;) {
        const left = index * 2 + 1
        const right = left + 1
        let smallest = index
        if (left < size && heapLess(heapCosts[left], heapStates[left], heapCosts[smallest], heapStates[smallest])) smallest = left
        if (right < size && heapLess(heapCosts[right], heapStates[right], heapCosts[smallest], heapStates[smallest])) smallest = right
        if (smallest === index) break
        const ts = heapStates[smallest]; heapStates[smallest] = heapStates[index]; heapStates[index] = ts
        const tc = heapCosts[smallest]; heapCosts[smallest] = heapCosts[index]; heapCosts[index] = tc
        index = smallest
      }
    }
    return { state, cost }
  }

  for (let dir = 0; dir < 4; dir += 1) {
    const next = neighbor(startNode, dir)
    if (next < 0) continue
    const state = next * 4 + dir
    const cost = edgeLength(startNode, dir)
    if (cost < dist[state] - CONNECTOR_ROUTE_EPS) {
      dist[state] = cost
      prev[state] = -1
      heapPush(state, cost)
    }
  }
  let goalState = -1
  for (;;) {
    const item = heapPop()
    if (!item) break
    if (item.cost > dist[item.state] + 1e-9) continue
    const node = item.state >> 2
    const dir = item.state & 3
    if (node === goalNode) { goalState = item.state; break }
    for (let nextDir = 0; nextDir < 4; nextDir += 1) {
      if (nextDir === (dir + 2) % 4) continue
      const next = neighbor(node, nextDir)
      if (next < 0) continue
      const turn = nextDir === dir ? 0 : CONNECTOR_ROUTE_TURN_PENALTY
      const candidate = item.cost + edgeLength(node, nextDir) + turn
      const nextState = next * 4 + nextDir
      if (candidate < dist[nextState] - CONNECTOR_ROUTE_EPS) {
        dist[nextState] = candidate
        prev[nextState] = item.state
        heapPush(nextState, candidate)
      }
    }
  }
  if (goalState < 0) return null
  const nodes: number[] = []
  let current = goalState
  while (current >= 0) {
    nodes.push(current >> 2)
    current = prev[current]
  }
  nodes.reverse()
  nodes.unshift(startNode)
  return nodes.map((node) => {
    const i = node % width
    const j = (node - i) / width
    return { x: xs[i], y: ys[j] }
  })
}

function roundedSafe(
  base: readonly RoutePoint[],
  preferredRadius: number,
  obstacles: readonly ConnectorObstacle[],
  ownFrom: number,
  ownTo: number,
  clearance = CONNECTOR_ROUTE_MIN_CLEARANCE,
  ownFromObb: ObbRect | null = null,
  ownToObb: ObbRect | null = null,
): RoutePoint[] {
  const clearanceBoxes = obstacles.map((obstacle) => inflate(obstacle, clearance))
  let radius = preferredRadius
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (radius < 1e-3) return base.map((point) => ({ ...point }))
    const rounded = connectorRoundCorners(base as RoutePoint[], radius)
    if (pathClearOfBoxes(rounded, clearanceBoxes, ownFrom, ownTo, ownFromObb, ownToObb)) return rounded
    radius /= 2
  }
  return base.map((point) => ({ ...point }))
}

function routePointsFromGrid(
  from: RoutePoint,
  stubFrom: RoutePoint,
  grid: readonly RoutePoint[],
  stubTo: RoutePoint,
  to: RoutePoint,
): RoutePoint[] {
  const points: RoutePoint[] = [{ x: from.x, y: from.y }]
  const add = (point: RoutePoint) => {
    const last = points[points.length - 1]
    if (Math.hypot(last.x - point.x, last.y - point.y) > 1e-6) points.push({ x: point.x, y: point.y })
  }
  add(stubFrom)
  for (const point of grid) add(point)
  add(stubTo)
  add(to)
  return simplifyPortRoute(points)
}

/**
 * The normal attempt: a fixed outward stub that leaves the source/target boxes (and their
 * margin) before the grid search; every obstacle, own boxes included, is inflated by the
 * margin. Returns null when a stub is blocked or the grid has no path.
 */
function normalOrthogonalRoute(
  from: RoutePoint,
  to: RoutePoint,
  f: RoutePoint,
  t: RoutePoint,
  obstacles: readonly ConnectorObstacle[],
  ownFrom: number,
  ownTo: number,
  margin: number,
): RoutePoint[] | null {
  const inflated = obstacles.map((obstacle) => inflate(obstacle, margin))
  const stubFromDist = stubLength(from, f, ownFrom >= 0 ? inflated[ownFrom] : null)
  const stubToDist = stubLength(to, t, ownTo >= 0 ? inflated[ownTo] : null)
  const stubFrom = { x: from.x + f.x * stubFromDist, y: from.y + f.y * stubFromDist }
  const stubTo = { x: to.x + t.x * stubToDist, y: to.y + t.y * stubToDist }
  if (!stubClear(from, stubFrom, ownFrom, inflated)) return null
  if (!stubClear(stubTo, to, ownTo, inflated)) return null
  if (!pointFree(stubFrom, inflated) || !pointFree(stubTo, inflated)) return null
  const grid = gridRoute(stubFrom, stubTo, inflated)
  if (!grid) return null
  return routePointsFromGrid(from, stubFrom, grid, stubTo, to)
}

/**
 * How far a ray from `point` travels before entering the open interior of `rect`.
 * Returns -1 when the point already lies strictly inside, and Infinity when the ray never
 * enters the interior (including rays running along the boundary).
 */
function rayBlockedDistance(point: RoutePoint, direction: RoutePoint, rect: Rect): number {
  const left = rect.x
  const right = rect.x + rect.width
  const top = rect.y
  const bottom = rect.y + rect.height
  if (right <= left || bottom <= top) return Infinity
  if (pointInsideRectInterior(point, rect)) return -1
  let tMin = -Infinity
  let tMax = Infinity
  const dx = direction.x
  const dy = direction.y
  if (Math.abs(dx) < 1e-12) {
    if (!(point.x > left + CONNECTOR_ROUTE_EPS && point.x < right - CONNECTOR_ROUTE_EPS)) return Infinity
  } else {
    let t1 = (left - point.x) / dx
    let t2 = (right - point.x) / dx
    if (t1 > t2) { const swap = t1; t1 = t2; t2 = swap }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
  }
  if (Math.abs(dy) < 1e-12) {
    if (!(point.y > top + CONNECTOR_ROUTE_EPS && point.y < bottom - CONNECTOR_ROUTE_EPS)) return Infinity
  } else {
    let t1 = (top - point.y) / dy
    let t2 = (bottom - point.y) / dy
    if (t1 > t2) { const swap = t1; t1 = t2; t2 = swap }
    if (t1 > tMin) tMin = t1
    if (t2 < tMax) tMax = t2
  }
  if (tMin > tMax || tMax <= 0) return Infinity
  return Math.max(0, tMin)
}

/** The largest stub along `direction` that does not enter any third-party inflated box. -1 = already inside. */
function maxStubBeforeBlocks(point: RoutePoint, direction: RoutePoint, blocks: readonly (Rect | null)[]): number {
  let best = Infinity
  for (const block of blocks) {
    if (!block) continue
    const entry = rayBlockedDistance(point, direction, block)
    if (entry < 0) return -1
    if (entry < best) best = entry
  }
  return best
}

function segmentClearOfBlocks(a: RoutePoint, b: RoutePoint, blocks: readonly (Rect | null)[]): boolean {
  for (const block of blocks) {
    if (block && segmentIntersectsRectInterior(a, b, block)) return false
  }
  return true
}

/**
 * The flexible attempt used when a near-port obstacle blocks the fixed stub (D1):
 * start the grid at the port itself (or at a stub shortened to stop before the obstacle),
 * keep third-party obstacles inflated by `margin`, and use the source/target original
 * boxes (not inflated) as their own blocker so the route can turn right at the port and
 * leave along the shape boundary. Returns null when the margin is impossible at a port or
 * the grid has no path.
 */
function flexibleOrthogonalRoute(
  from: RoutePoint,
  to: RoutePoint,
  f: RoutePoint,
  t: RoutePoint,
  obstacles: readonly ConnectorObstacle[],
  ownFrom: number,
  ownTo: number,
  margin: number,
): { points: RoutePoint[]; clearance: number } | null {
  const third: (Rect | null)[] = obstacles.map((obstacle, index) => (
    index === ownFrom || index === ownTo ? null : inflate(obstacle, margin)
  ))
  const ownFromObb = ownFrom >= 0 ? obbOfObstacle(obstacles[ownFrom]) : null
  const ownToObb = ownTo >= 0 ? obbOfObstacle(obstacles[ownTo]) : null
  const ownObbs: ObbRect[] = []
  if (ownFromObb) ownObbs.push(ownFromObb)
  if (ownToObb && ownTo !== ownFrom) ownObbs.push(ownToObb)
  const maxFrom = maxStubBeforeBlocks(from, f, third)
  const maxTo = maxStubBeforeBlocks(to, t, third)
  if (maxFrom < 0 || maxTo < 0) return null
  // A stub normally leaves the own box's margin, unless a third-party obstacle ahead clamps
  // it sooner (D1 / D1b). The grid itself avoids the own shape by its real oriented outline.
  const ownExit = (point: RoutePoint, direction: RoutePoint, ownIndex: number): number => {
    if (ownIndex < 0) return CONNECTOR_ROUTE_STUB
    const exit = rayExitDistance(point, direction, inflate(obstacles[ownIndex], margin))
    return Math.max(CONNECTOR_ROUTE_STUB, Math.ceil(exit + 1e-6) + 1)
  }
  let stubFromDist = Math.min(ownExit(from, f, ownFrom), maxFrom)
  let stubToDist = Math.min(ownExit(to, t, ownTo), maxTo)
  if (stubFromDist < 1e-6) stubFromDist = 0
  if (stubToDist < 1e-6) stubToDist = 0
  const stubFrom = { x: from.x + f.x * stubFromDist, y: from.y + f.y * stubFromDist }
  const stubTo = { x: to.x + t.x * stubToDist, y: to.y + t.y * stubToDist }
  if (!segmentClearOfBlocks(from, stubFrom, third)) return null
  if (!segmentClearOfBlocks(stubTo, to, third)) return null
  if (ownFromObb && segmentIntersectsObbInterior(from, stubFrom, ownFromObb)) return null
  if (ownToObb && segmentIntersectsObbInterior(stubTo, to, ownToObb)) return null
  const blocked: Rect[] = []
  for (let index = 0; index < obstacles.length; index += 1) {
    if (index === ownFrom || index === ownTo) continue
    const inflated = third[index]
    if (inflated) blocked.push(inflated)
  }
  const grid = gridRoute(stubFrom, stubTo, blocked, ownObbs)
  if (!grid) return null
  // The grid start/end nodes are the stub points on the merged coordinate grid (within 1e-6);
  // using them keeps the first/last segments exactly collinear with the port direction.
  const points: RoutePoint[] = [{ x: from.x, y: from.y }]
  const add = (point: RoutePoint) => {
    const last = points[points.length - 1]
    if (Math.hypot(last.x - point.x, last.y - point.y) > 1e-6) points.push({ x: point.x, y: point.y })
  }
  for (const point of grid) add(point)
  add(to)
  const orthogonal = simplifyPortRoute(points)
  if (!pathClearOfOwnObbs(orthogonal, ownFromObb, ownToObb)) return null
  const clearance = Math.max(0, Math.min(CONNECTOR_ROUTE_MIN_CLEARANCE, margin))
  return { points: orthogonal, clearance }
}

function shapeAvoidingPath(
  route: RoutingRoute,
  orthogonal: RoutePoint[],
  obstacles: readonly ConnectorObstacle[],
  ownFrom: number,
  ownTo: number,
  clearance: number,
  ownFromObb: ObbRect | null = null,
  ownToObb: ObbRect | null = null,
): RoutePoint[] {
  if (route === 'rightAngle') return orthogonal
  if (route === 'polyline') {
    return roundedSafe(orthogonal, CONNECTOR_PORT_ROUND_RADIUS, obstacles, ownFrom, ownTo, clearance, ownFromObb, ownToObb)
  }
  if (route === 'curve') {
    return roundedSafe(orthogonal, CONNECTOR_ROUTE_CURVE_RADIUS, obstacles, ownFrom, ownTo, clearance, ownFromObb, ownToObb)
  }
  return orthogonal
}

/** Margins tried by the flexible search when the normal margin-12 attempt fails (D1). */
const CONNECTOR_ROUTE_FALLBACK_MARGINS = [12, 8, 4, 0]

/**
 * Plans a route around axis-aligned obstacles (E12, D1). The old route (`base`) is returned
 * unchanged when it clears every obstacle by `CONNECTOR_ROUTE_MARGIN`; otherwise an
 * orthogonal grid Dijkstra search with a turn penalty finds a route from an outward stub of
 * the source port to an outward stub of the target port, which is then shaped for the route
 * kind. When the fixed 32px stub is blocked by a near-port obstacle, the flexible search
 * shortens the stub (down to zero) and retries margins 12 → 8 → 4 → 0 so any route that
 * does not cross a third-party obstacle is found; the old route is returned only when no
 * such route exists.
 */
export function routeConnectorAvoiding(
  route: RoutingRoute,
  from: RoutePoint,
  to: RoutePoint,
  fromDir: RoutePoint | null | undefined,
  toDir: RoutePoint | null | undefined,
  bend: RoutePoint | undefined,
  options: ConnectorRouteOptions | readonly ConnectorObstacle[] | null | undefined = {},
): RoutePoint[] {
  const scene: ConnectorRouteOptions = Array.isArray(options)
    ? { obstacles: options }
    : (options as ConnectorRouteOptions) ?? {}
  const obstacles = scene.obstacles ?? []
  const directions = { from: fromDir ?? null, to: toDir ?? null }
  const base = baseRoutePoints(route, from, to, bend, directions)
  if (route === 'straight' || !obstacles.length) return base
  const chordLen = Math.hypot(to.x - from.x, to.y - from.y)
  if (chordLen < 1e-9) return base
  const chord = { x: (to.x - from.x) / chordLen, y: (to.y - from.y) / chordLen }
  const f = directionOrNull(fromDir) ?? chord
  const t = directionOrNull(toDir) ?? chord
  const ownFrom = findOwnObstacle(obstacles, from, scene.fromNodeId ?? null, f)
  const ownTo = findOwnObstacle(obstacles, to, scene.toNodeId ?? null, t)
  const ownFromObb = ownFrom >= 0 ? obbOfObstacle(obstacles[ownFrom]) : null
  const ownToObb = ownTo >= 0 ? obbOfObstacle(obstacles[ownTo]) : null
  const inflated = obstacles.map((obstacle) => inflate(obstacle, CONNECTOR_ROUTE_MARGIN))
  if (pathClearOfBoxes(base, inflated, ownFrom, ownTo, ownFromObb, ownToObb)) return base
  const normal = normalOrthogonalRoute(from, to, f, t, obstacles, ownFrom, ownTo, CONNECTOR_ROUTE_MARGIN)
  if (normal && pathClearOfOwnObbs(normal, ownFromObb, ownToObb)) {
    return shapeAvoidingPath(route, normal, obstacles, ownFrom, ownTo, CONNECTOR_ROUTE_MIN_CLEARANCE, ownFromObb, ownToObb)
  }
  for (const margin of CONNECTOR_ROUTE_FALLBACK_MARGINS) {
    const flexible = flexibleOrthogonalRoute(from, to, f, t, obstacles, ownFrom, ownTo, margin)
    if (flexible) return shapeAvoidingPath(route, flexible.points, obstacles, ownFrom, ownTo, flexible.clearance, ownFromObb, ownToObb)
  }
  return base
}
