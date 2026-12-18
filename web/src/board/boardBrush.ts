/**
 * Freehand strokes of the brush tool (PRD F-58..F-61, A-16).
 *
 * A stroke is an ordinary canvas object: `type='shape'`, `subtype='freehand'`, with the
 * simplified points in `data.points` and `data.mode='pen'|'highlighter'`. The points are
 * stored in the object's own frame (offsets from its bounding box origin, in board/world
 * units), so every transform the board already knows — move, resize, rotate, flip, group,
 * copy/paste, undo and the three renderers — works on a stroke the same way as on a shape.
 * The node's `x`/`y`/`width`/`height` are the bounding box of those points in board
 * coordinates, which is what selection, fit-to-view and export bounds read.
 *
 * The style reuses the existing keys: `stroke` (colour), `strokeWidth` (the thickness set
 * for the sub-tool, 1..16) and `opacity`. A highlighter draws at twice the thickness and
 * 0.35 opacity (A-16), so the slider value keeps the user's setting for both pens.
 *
 * Pure geometry and data: no Vue, no Konva. The canvas, the front-end export and the Java
 * export all follow the same numbers.
 */
import {
  newLocalId,
  newTempId,
  rotatePoint,
  type BoardNode,
  type Point,
} from './boardModel'

export type BrushMode = 'pen' | 'highlighter' | 'eraser'
export type BrushPaintMode = 'pen' | 'highlighter'

export interface BrushSubSettings {
  color: string
  width: number
}

export interface BrushSettings {
  mode: BrushMode
  pen: BrushSubSettings
  highlighter: BrushSubSettings
}

/** The nine brush colours of PRD F-59 / B3 §3.8, in swatch order. */
export const BRUSH_COLORS = [
  '#2B2F36', '#646A73', '#BBBFC4', '#9F6FF1', '#5083FB',
  '#32A645', '#FFE928', '#ED6D0C', '#F54A45',
]

export const BRUSH_DEFAULT_COLOR = '#F54A45'
export const HIGHLIGHTER_DEFAULT_COLOR = '#FFE928'
export const BRUSH_DEFAULT_WIDTH = 2
export const BRUSH_MIN_WIDTH = 1
export const BRUSH_MAX_WIDTH = 16
/** Opacity of a highlighter stroke (A-16). */
export const HIGHLIGHTER_OPACITY = 0.35
/** Visual thickness of a highlighter relative to the chosen thickness (A-16). */
export const HIGHLIGHTER_WIDTH_FACTOR = 2
/** A press within the stroke width plus this many world units picks a stroke (F-61). */
export const BRUSH_HIT_EXTRA = 4
/** Radius of the eraser pointer in world units (scaled by the canvas zoom by the caller). */
export const ERASER_RADIUS = 8
/** Douglas-Peucker tolerance used when a drawn stroke is simplified. */
export const FREEHAND_SIMPLIFY_TOLERANCE = 0.75
/** Upper bound of points stored in one stroke, to keep one insert op small. */
export const FREEHAND_MAX_POINTS = 1000

export function defaultBrushSettings(): BrushSettings {
  return {
    mode: 'pen',
    pen: { color: BRUSH_DEFAULT_COLOR, width: BRUSH_DEFAULT_WIDTH },
    highlighter: { color: HIGHLIGHTER_DEFAULT_COLOR, width: BRUSH_DEFAULT_WIDTH },
  }
}

export function clampBrushWidth(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return BRUSH_DEFAULT_WIDTH
  return Math.max(BRUSH_MIN_WIDTH, Math.min(BRUSH_MAX_WIDTH, Math.round(number)))
}

export function isBrushMode(value: unknown): value is BrushMode {
  return value === 'pen' || value === 'highlighter' || value === 'eraser'
}

/** Validates settings read from storage or props; anything missing falls back to defaults. */
export function normalizeBrushSettings(raw: unknown): BrushSettings {
  const defaults = defaultBrushSettings()
  if (!raw || typeof raw !== 'object') return defaults
  const input = raw as Record<string, unknown>
  const readSub = (value: unknown, fallback: BrushSubSettings): BrushSubSettings => {
    if (!value || typeof value !== 'object') return { ...fallback }
    const sub = value as Record<string, unknown>
    const color = typeof sub.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(sub.color) ? sub.color : fallback.color
    return { color, width: sub.width === undefined ? fallback.width : clampBrushWidth(sub.width) }
  }
  return {
    mode: isBrushMode(input.mode) ? input.mode : defaults.mode,
    pen: readSub(input.pen, defaults.pen),
    highlighter: readSub(input.highlighter, defaults.highlighter),
  }
}

/** Whether a canvas object is a freehand stroke (and not one of the panel shapes). */
export function isFreehandShape(node: { type?: string; subtype?: string } | null | undefined): boolean {
  return !!node && node.type === 'shape' && node.subtype === 'freehand'
}

/** The paint mode of a stroke; legacy rows without `mode` are pens. */
export function freehandMode(node: Pick<BoardNode, 'data'>): BrushPaintMode {
  return node.data?.mode === 'highlighter' ? 'highlighter' : 'pen'
}

const round2 = (value: number): number => Math.round(value * 100) / 100

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * The stored points in the object's own frame. Accepts `{x, y}` (the stored shape) and
 * `[x, y]` pairs (tolerant reader) and ignores malformed entries.
 */
export function freehandLocalPoints(node: Pick<BoardNode, 'data'>): Point[] {
  const raw = node.data?.points
  if (!Array.isArray(raw)) return []
  const points: Point[] = []
  for (const entry of raw) {
    if (Array.isArray(entry) && entry.length >= 2) {
      const x = Number(entry[0])
      const y = Number(entry[1])
      if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y })
    } else if (entry && typeof entry === 'object') {
      const x = Number((entry as { x?: unknown }).x)
      const y = Number((entry as { y?: unknown }).y)
      if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y })
    }
  }
  return points
}

/** The thickness the user chose for the stroke (1..16, world units). */
export function freehandUserWidth(node: Pick<BoardNode, 'style'>): number {
  const value = Number(node.style?.strokeWidth)
  return Number.isFinite(value) && value > 0 ? Math.min(BRUSH_MAX_WIDTH, Math.max(BRUSH_MIN_WIDTH, value)) : BRUSH_DEFAULT_WIDTH
}

/** The thickness the stroke is drawn with: twice the chosen thickness for a highlighter. */
export function freehandEffectiveWidth(node: Pick<BoardNode, 'data' | 'style'>): number {
  const width = freehandUserWidth(node)
  return freehandMode(node) === 'highlighter' ? width * HIGHLIGHTER_WIDTH_FACTOR : width
}

/** The opacity the stroke is drawn with. */
export function freehandOpacity(node: Pick<BoardNode, 'data' | 'style'>): number {
  const value = Number(node.style?.opacity)
  if (Number.isFinite(value)) return Math.max(0, Math.min(1, value))
  return freehandMode(node) === 'highlighter' ? HIGHLIGHTER_OPACITY : 1
}

/** The colour the stroke is drawn with. */
export function freehandStrokeColor(node: Pick<BoardNode, 'data' | 'style'>): string {
  const raw = node.style?.stroke
  if (typeof raw === 'string' && raw.trim()) return raw
  return freehandMode(node) === 'highlighter' ? HIGHLIGHTER_DEFAULT_COLOR : BRUSH_DEFAULT_COLOR
}

function flipOf(node: Pick<BoardNode, 'data'>): { x: number; y: number } {
  const rawX = Number(node.data?.scaleX)
  const rawY = Number(node.data?.scaleY)
  return {
    x: Number.isFinite(rawX) && rawX !== 0 ? Math.sign(rawX) : 1,
    y: Number.isFinite(rawY) && rawY !== 0 ? Math.sign(rawY) : 1,
  }
}

/** A point of the stroke's own frame in board (world) coordinates. */
export function freehandLocalToWorld(node: Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'data'>, point: Point): Point {
  const rotation = finiteNumber(node.rotation, 0)
  const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  const flip = flipOf(node)
  let x = node.x + point.x
  let y = node.y + point.y
  if (flip.x < 0) x = 2 * center.x - x
  if (flip.y < 0) y = 2 * center.y - y
  return rotation ? rotatePoint({ x, y }, center, rotation) : { x, y }
}

/** A board (world) point in the stroke's own frame. */
export function freehandWorldToLocal(node: Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'data'>, point: Point): Point {
  const rotation = finiteNumber(node.rotation, 0)
  const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  const flip = flipOf(node)
  let local = rotation ? rotatePoint(point, center, -rotation) : { x: point.x, y: point.y }
  if (flip.x < 0) local = { x: 2 * center.x - local.x, y: local.y }
  if (flip.y < 0) local = { x: local.x, y: 2 * center.y - local.y }
  return { x: local.x - node.x, y: local.y - node.y }
}

/** The stroke points in board (world) coordinates, with the object transform applied. */
export function freehandWorldPoints(
  node: Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'data'>,
): Point[] {
  return freehandLocalPoints(node as Pick<BoardNode, 'data'>).map((point) => freehandLocalToWorld(node, point))
}

/** Removes consecutive duplicate points (a pointer that reports the same place twice). */
function dedupe(points: readonly Point[], epsilon = 1e-6): Point[] {
  const result: Point[] = []
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    const last = result[result.length - 1]
    if (last && Math.hypot(point.x - last.x, point.y - last.y) <= epsilon) continue
    result.push({ x: point.x, y: point.y })
  }
  return result
}

function pointToSegmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return Math.hypot(point.x - a.x, point.y - a.y)
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy))
}

/** The shortest distance from a point to a polyline (Infinity for an empty list). */
export function distanceToPolyline(point: Point, points: readonly Point[]): number {
  if (!points.length) return Infinity
  if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y)
  let best = Infinity
  for (let index = 0; index + 1 < points.length; index += 1) {
    const distance = pointToSegmentDistance(point, points[index], points[index + 1])
    if (distance < best) best = distance
  }
  return best
}

/**
 * Douglas-Peucker simplification of a drawn stroke: keeps the endpoints and points that
 * bend away from the chord by more than `tolerance` (world units). A straight line
 * collapses to its two ends; a single point stays a dot.
 */
export function simplifyStroke(points: readonly Point[], tolerance = FREEHAND_SIMPLIFY_TOLERANCE): Point[] {
  const clean = dedupe(points)
  if (clean.length <= 2 || !(tolerance > 0)) return clean
  const keep = new Uint8Array(clean.length)
  keep[0] = 1
  keep[clean.length - 1] = 1
  const stack: [number, number][] = [[0, clean.length - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()!
    let farthest = -1
    let maxDistance = tolerance
    const a = clean[first]
    const b = clean[last]
    for (let index = first + 1; index < last; index += 1) {
      const distance = pointToSegmentDistance(clean[index], a, b)
      if (distance > maxDistance) {
        maxDistance = distance
        farthest = index
      }
    }
    if (farthest >= 0) {
      keep[farthest] = 1
      stack.push([first, farthest], [farthest, last])
    }
  }
  const result: Point[] = []
  for (let index = 0; index < clean.length; index += 1) {
    if (keep[index]) result.push(clean[index])
  }
  return result
}

/** Keeps a stroke within `max` points by taking evenly spaced samples (endpoints kept). */
export function limitStrokePoints(points: readonly Point[], max = FREEHAND_MAX_POINTS): Point[] {
  if (points.length <= max) return points.map((point) => ({ ...point }))
  if (max <= 2) return [points[0], points[points.length - 1]].slice(0, max).map((point) => ({ ...point }))
  const result: Point[] = []
  for (let index = 0; index < max; index += 1) {
    const at = Math.round((index * (points.length - 1)) / (max - 1))
    result.push({ ...points[at] })
  }
  return result
}

/** The axis-aligned box of a point list. */
export function strokeBounds(points: readonly Point[]): { x: number; y: number; width: number; height: number } {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) }
}

/**
 * One finished stroke as a canvas object (F-59): `type='shape'`, `subtype='freehand'`,
 * `data.points` simplified and relative to the object's bounding box, `data.mode`, and the
 * style keys `stroke` / `strokeWidth` / `opacity`. One stroke = one object = one insert.
 */
export function createFreehandNode(
  points: readonly Point[],
  mode: BrushPaintMode,
  settings: { color: string; width: number; opacity?: number },
  zIndex: number,
): BoardNode {
  const cleaned = dedupe(points)
  const source: Point[] = cleaned.length ? cleaned : [{ x: 0, y: 0 }]
  const limited = limitStrokePoints(source, FREEHAND_MAX_POINTS)
  const raw = strokeBounds(limited)
  // A perfectly straight horizontal/vertical stroke (or a dot) has a zero span on one axis:
  // the frame keeps at least one unit and the points are centred in it.
  const originX = raw.width < 1 ? raw.x - (1 - raw.width) / 2 : raw.x
  const originY = raw.height < 1 ? raw.y - (1 - raw.height) / 2 : raw.y
  const width = Math.max(1, raw.width)
  const height = Math.max(1, raw.height)
  const local = limited.map((point) => ({
    x: round2(point.x - originX),
    y: round2(point.y - originY),
  }))
  const paint: BrushPaintMode = mode === 'highlighter' ? 'highlighter' : 'pen'
  const strokeWidth = clampBrushWidth(settings.width)
  const opacity = paint === 'highlighter'
    ? Math.max(0, Math.min(1, finiteNumber(settings.opacity, HIGHLIGHTER_OPACITY)))
    : 1
  return {
    localId: newLocalId('f'),
    serverId: null,
    tempId: newTempId(),
    type: 'shape',
    subtype: 'freehand',
    x: round2(originX),
    y: round2(originY),
    width: round2(width),
    height: round2(height),
    rotation: 0,
    zIndex,
    text: '',
    style: {
      fill: 'transparent',
      stroke: settings.color,
      strokeWidth,
      opacity,
    },
    data: { mode: paint, points: local },
    parentId: null,
  }
}

/**
 * Whether a board point picks the stroke (F-61): the distance to the polyline is within the
 * stroke's visual width plus 4 world units. The point is read in the object's own frame, so
 * rotation and flips are honoured.
 */
export function isFreehandHit(
  node: Pick<BoardNode, 'type' | 'subtype' | 'x' | 'y' | 'width' | 'height' | 'rotation' | 'data' | 'style'>,
  world: Point,
  extra = BRUSH_HIT_EXTRA,
): boolean {
  if (!isFreehandShape(node)) return false
  const points = freehandLocalPoints(node as Pick<BoardNode, 'data'>)
  if (!points.length) return false
  const local = freehandWorldToLocal(node as BoardNode, world)
  return distanceToPolyline(local, points) <= freehandEffectiveWidth(node as BoardNode) + extra
}

function orientation(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

function onSegment(a: Point, b: Point, p: Point): boolean {
  return p.x >= Math.min(a.x, b.x) - 1e-9 && p.x <= Math.max(a.x, b.x) + 1e-9
    && p.y >= Math.min(a.y, b.y) - 1e-9 && p.y <= Math.max(a.y, b.y) + 1e-9
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = orientation(a, b, c)
  const o2 = orientation(a, b, d)
  const o3 = orientation(c, d, a)
  const o4 = orientation(c, d, b)
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true
  if (Math.abs(o1) <= 1e-9 && onSegment(a, b, c)) return true
  if (Math.abs(o2) <= 1e-9 && onSegment(a, b, d)) return true
  if (Math.abs(o3) <= 1e-9 && onSegment(c, d, a)) return true
  if (Math.abs(o4) <= 1e-9 && onSegment(c, d, b)) return true
  return false
}

/** The shortest distance between two segments. */
export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsIntersect(a, b, c, d)) return 0
  return Math.min(
    pointToSegmentDistance(a, c, d),
    pointToSegmentDistance(b, c, d),
    pointToSegmentDistance(c, a, b),
    pointToSegmentDistance(d, a, b),
  )
}

/** The shortest distance between two polylines (Infinity when either is empty). */
export function polylineDistance(first: readonly Point[], second: readonly Point[]): number {
  if (!first.length || !second.length) return Infinity
  if (first.length === 1) return distanceToPolyline(first[0], second)
  if (second.length === 1) return distanceToPolyline(second[0], first)
  let best = Infinity
  for (let i = 0; i + 1 < first.length; i += 1) {
    for (let j = 0; j + 1 < second.length; j += 1) {
      const distance = segmentDistance(first[i], first[i + 1], second[j], second[j + 1])
      if (distance < best) best = distance
      if (best === 0) return 0
    }
  }
  return best
}

/**
 * Whether the eraser path touches the stroke (F-60): the whole stroke is erased when the
 * dragged trail comes within the eraser radius (plus half the stroke's visual width) of the
 * stroke's polyline. The stroke is read in world coordinates, rotation and flips included.
 */
export function eraserHitsStroke(
  eraserPath: readonly Point[],
  node: Pick<BoardNode, 'type' | 'subtype' | 'x' | 'y' | 'width' | 'height' | 'rotation' | 'data' | 'style'>,
  eraserRadius = ERASER_RADIUS,
): boolean {
  if (!isFreehandShape(node)) return false
  const stroke = freehandWorldPoints(node as BoardNode)
  if (!stroke.length || !eraserPath.length) return false
  const tolerance = Math.max(0, eraserRadius) + freehandEffectiveWidth(node as BoardNode) / 2
  return polylineDistance(eraserPath, stroke) <= tolerance
}

/**
 * The points after a box resize: local coordinates scale linearly with the box, so the
 * geometry follows the object while the stroke width (style) stays unchanged (F-61).
 */
export function scaleFreehandPoints(
  points: readonly Point[],
  oldBox: { width: number; height: number },
  newBox: { width: number; height: number },
): Point[] {
  const sx = oldBox.width > 0 ? newBox.width / oldBox.width : 1
  const sy = oldBox.height > 0 ? newBox.height / oldBox.height : 1
  return points.map((point) => ({ x: round2(point.x * sx), y: round2(point.y * sy) }))
}

/** A world-space polyline of the stroke path for exporters and previews. */
export function freehandWorldPath(
  node: Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'data'>,
): Point[] {
  return freehandWorldPoints(node)
}
