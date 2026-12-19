/**
 * The 25 basic shapes of the board (PRD F-30, F-31) and their shared geometry.
 *
 * One data-driven registry drives the shape panel, the canvas, the front-end export, the
 * unit tests and the connector boundary calculation. The Java export
 * (`BoardExportController`) repeats the same normalized geometry so the three outputs draw
 * the same outline for every shape (PRD F-65).
 *
 * The `line` subtype is the old straight-line tool (L) and is kept for data compatibility;
 * it is not one of the 25 panel shapes.
 */
export interface ShapePoint {
  x: number
  y: number
}

export interface ShapeBox {
  x: number
  y: number
  width: number
  height: number
}

export type ShapeId =
  | 'roundRect'
  | 'roundRectFull'
  | 'diamond'
  | 'rect'
  | 'ellipse'
  | 'cylinder'
  | 'step'
  | 'predefinedProcess'
  | 'parallelogram'
  | 'trapezoid'
  | 'callout'
  | 'calloutRect'
  | 'rightTriangle'
  | 'triangle'
  | 'star'
  | 'hexagon'
  | 'pentagon'
  | 'octagon'
  | 'arrowLeft'
  | 'arrowRight'
  | 'arrowDouble'
  | 'cloud'
  | 'braceLeft'
  | 'braceRight'
  | 'cross'

export type BoardShapeKind = ShapeId | 'line'

export interface ShapeDef {
  id: ShapeId
  name: string
  /** The direct keyboard shortcut (only the four the PRD/B3 name carry one). */
  shortcut?: 'R' | 'D' | 'S' | 'O'
  width: number
  height: number
  fill: string
  stroke: string
  strokeWidth: number
  /** Whether the outline is a closed shape (false for the old drawn line tool). */
  closed: boolean
  /** Padding between the box and the text inside the shape. */
  textPadding: number
}

const DEFAULT_STROKE = '#000000'
const DEFAULT_FILL = '#e8f0fe'
const DEFAULT_WIDTH = 120
const DEFAULT_HEIGHT = 80

/** The 25 panel shapes, in the row-major order of the Feishu shape panel (B3 §3.1). */
export const SHAPE_IDS: ShapeId[] = [
  'roundRect', 'roundRectFull', 'diamond', 'rect', 'ellipse',
  'cylinder', 'step', 'predefinedProcess', 'parallelogram', 'trapezoid',
  'callout', 'calloutRect', 'rightTriangle', 'triangle', 'star',
  'hexagon', 'pentagon', 'octagon', 'arrowLeft', 'arrowRight',
  'arrowDouble', 'cloud', 'braceLeft', 'braceRight', 'cross',
]

export const LEGACY_LINE_DEF: ShapeDef = {
  id: 'roundRect',
  name: '直线',
  shortcut: undefined,
  width: 200,
  height: 0,
  fill: 'transparent',
  stroke: DEFAULT_STROKE,
  strokeWidth: 2,
  closed: false,
  textPadding: 0,
}

const DEFS: Record<ShapeId, ShapeDef> = {
  roundRect: { id: 'roundRect', name: '圆角矩形', shortcut: 'R', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: '#e8f0fe', stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  roundRectFull: { id: 'roundRectFull', name: '全圆角矩形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  diamond: { id: 'diamond', name: '菱形', shortcut: 'D', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: '#e8f0fe', stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  rect: { id: 'rect', name: '矩形', shortcut: 'S', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: '#ffffff', stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  ellipse: { id: 'ellipse', name: '圆形', shortcut: 'O', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: '#e8f0fe', stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  cylinder: { id: 'cylinder', name: '圆柱', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  step: { id: 'step', name: '步骤', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  predefinedProcess: { id: 'predefinedProcess', name: '步骤', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  parallelogram: { id: 'parallelogram', name: '平行四边形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  trapezoid: { id: 'trapezoid', name: '梯形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  callout: { id: 'callout', name: '气泡', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  calloutRect: { id: 'calloutRect', name: '矩形气泡', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  rightTriangle: { id: 'rightTriangle', name: '直角三角形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  triangle: { id: 'triangle', name: '三角形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  star: { id: 'star', name: '星形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  hexagon: { id: 'hexagon', name: '六边形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  pentagon: { id: 'pentagon', name: '五边形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  octagon: { id: 'octagon', name: '八边形', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  arrowLeft: { id: 'arrowLeft', name: '左箭头', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  arrowRight: { id: 'arrowRight', name: '右箭头', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  arrowDouble: { id: 'arrowDouble', name: '双向箭头', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  cloud: { id: 'cloud', name: '云', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  braceLeft: { id: 'braceLeft', name: '左括号', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  braceRight: { id: 'braceRight', name: '右括号', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
  cross: { id: 'cross', name: '十字', width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT, fill: DEFAULT_FILL, stroke: DEFAULT_STROKE, strokeWidth: 2, closed: true, textPadding: 10 },
}

export const SHAPE_DEFINITIONS: ShapeDef[] = SHAPE_IDS.map((id) => DEFS[id])

const BY_ID: Record<string, ShapeDef> = { ...DEFS }
export const SHAPE_BY_ID: Record<ShapeId, ShapeDef> = DEFS
export const LINE_DEF: ShapeDef = { ...LEGACY_LINE_DEF, id: 'line' as unknown as ShapeId }

/** The definition of a shape id; an unknown subtype falls back to the rectangle (compat). */
export function shapeDef(id: string): ShapeDef {
  if (id === 'line') return LINE_DEF
  return BY_ID[id] ?? DEFS.rect
}

export function isShapeId(value: string): value is ShapeId {
  return Object.prototype.hasOwnProperty.call(DEFS, value)
}

export function isShapeTool(value: string): value is BoardShapeKind {
  return value === 'line' || isShapeId(value)
}

export function shapeIsClosed(id: string): boolean {
  return id !== 'line' && id !== 'freehand'
}

// ---------------------------------------------------------------------------------------
// Geometry: normalized control outlines, with the same smoothing in the Java export.
// ---------------------------------------------------------------------------------------

function chaikin(points: ShapePoint[], iterations: number, closed = true): ShapePoint[] {
  let current = points
  for (let round = 0; round < iterations; round += 1) {
    const next: ShapePoint[] = []
    const count = closed ? current.length : current.length - 1
    if (!closed) next.push({ ...current[0] })
    for (let i = 0; i < count; i += 1) {
      const a = current[i]
      const b = current[(i + 1) % current.length]
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y })
      next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y })
    }
    if (!closed) next.push({ ...current[current.length - 1] })
    current = next
  }
  return current
}

function normalizeRaw(points: ShapePoint[]): ShapePoint[] {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs)
  const minY = Math.min(...ys), maxY = Math.max(...ys)
  const w = maxX - minX || 1
  const h = maxY - minY || 1
  return points.map((point) => ({ x: (point.x - minX) / w, y: (point.y - minY) / h }))
}

function starControl(): ShapePoint[] {
  const points: ShapePoint[] = []
  const outer = 1
  const inner = 0.382
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? outer : inner
    const angle = (-90 + i * 36) * Math.PI / 180
    points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius })
  }
  return normalizeRaw(points)
}

const CONTROL: Record<string, { points: ShapePoint[]; smooth: number }> = {
  rect: { points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], smooth: 0 },
  diamond: { points: [{ x: 0.5, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }], smooth: 0 },
  parallelogram: { points: [{ x: 0.2, y: 0 }, { x: 1, y: 0 }, { x: 0.8, y: 1 }, { x: 0, y: 1 }], smooth: 0 },
  trapezoid: { points: [{ x: 0.2, y: 0 }, { x: 0.8, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], smooth: 0 },
  step: { points: [{ x: 0.16, y: 0 }, { x: 0.75, y: 0 }, { x: 1, y: 0.5 }, { x: 0.75, y: 1 }, { x: 0.16, y: 1 }, { x: 0.30, y: 0.5 }], smooth: 0 },
  predefinedProcess: { points: [{ x: 0, y: 0 }, { x: 0.75, y: 0 }, { x: 1, y: 0.5 }, { x: 0.75, y: 1 }, { x: 0, y: 1 }], smooth: 0 },
  rightTriangle: { points: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], smooth: 0 },
  triangle: { points: [{ x: 0.5, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], smooth: 0 },
  star: { points: starControl(), smooth: 0 },
  hexagon: { points: [{ x: 0.25, y: 0 }, { x: 0.75, y: 0 }, { x: 1, y: 0.5 }, { x: 0.75, y: 1 }, { x: 0.25, y: 1 }, { x: 0, y: 0.5 }], smooth: 0 },
  pentagon: { points: [{ x: 0.5, y: 0 }, { x: 1, y: 0.36 }, { x: 0.84, y: 1 }, { x: 0.16, y: 1 }, { x: 0, y: 0.36 }], smooth: 0 },
  octagon: { points: [{ x: 0.3, y: 0 }, { x: 0.7, y: 0 }, { x: 1, y: 0.3 }, { x: 1, y: 0.7 }, { x: 0.7, y: 1 }, { x: 0.3, y: 1 }, { x: 0, y: 0.7 }, { x: 0, y: 0.3 }], smooth: 0 },
  arrowLeft: { points: [{ x: 1, y: 0.3 }, { x: 0.38, y: 0.3 }, { x: 0.38, y: 0 }, { x: 0, y: 0.5 }, { x: 0.38, y: 1 }, { x: 0.38, y: 0.7 }, { x: 1, y: 0.7 }], smooth: 0 },
  arrowRight: { points: [{ x: 0, y: 0.3 }, { x: 0.62, y: 0.3 }, { x: 0.62, y: 0 }, { x: 1, y: 0.5 }, { x: 0.62, y: 1 }, { x: 0.62, y: 0.7 }, { x: 0, y: 0.7 }], smooth: 0 },
  arrowDouble: { points: [{ x: 0, y: 0.5 }, { x: 0.35, y: 0 }, { x: 0.35, y: 0.3 }, { x: 0.65, y: 0.3 }, { x: 0.65, y: 0 }, { x: 1, y: 0.5 }, { x: 0.65, y: 1 }, { x: 0.65, y: 0.7 }, { x: 0.35, y: 0.7 }, { x: 0.35, y: 1 }], smooth: 0 },
  cross: { points: [{ x: 0.35, y: 0 }, { x: 0.65, y: 0 }, { x: 0.65, y: 0.35 }, { x: 1, y: 0.35 }, { x: 1, y: 0.65 }, { x: 0.65, y: 0.65 }, { x: 0.65, y: 1 }, { x: 0.35, y: 1 }, { x: 0.35, y: 0.65 }, { x: 0, y: 0.65 }, { x: 0, y: 0.35 }, { x: 0.35, y: 0.35 }], smooth: 0 },
  callout: {
    points: [
      { x: 0.50, y: 0.05 }, { x: 0.85, y: 0.10 }, { x: 0.98, y: 0.34 }, { x: 0.88, y: 0.62 },
      { x: 0.66, y: 0.74 }, { x: 0.40, y: 0.72 }, { x: 0.24, y: 0.84 }, { x: 0.10, y: 0.95 },
      { x: 0.16, y: 0.72 }, { x: 0.04, y: 0.52 }, { x: 0.04, y: 0.30 }, { x: 0.18, y: 0.12 },
    ],
    smooth: 2,
  },
  calloutRect: {
    points: [
      { x: 0.06, y: 0.06 }, { x: 0.94, y: 0.06 }, { x: 0.94, y: 0.68 }, { x: 0.40, y: 0.68 },
      { x: 0.28, y: 0.94 }, { x: 0.18, y: 0.68 }, { x: 0.06, y: 0.68 },
    ],
    smooth: 0,
  },
  cloud: {
    points: [
      { x: 0.12, y: 0.70 }, { x: 0.04, y: 0.58 }, { x: 0.08, y: 0.44 }, { x: 0.20, y: 0.40 },
      { x: 0.18, y: 0.28 }, { x: 0.28, y: 0.16 }, { x: 0.42, y: 0.18 }, { x: 0.48, y: 0.06 },
      { x: 0.64, y: 0.06 }, { x: 0.74, y: 0.16 }, { x: 0.86, y: 0.16 }, { x: 0.95, y: 0.28 },
      { x: 0.92, y: 0.42 }, { x: 0.99, y: 0.54 }, { x: 0.94, y: 0.68 }, { x: 0.82, y: 0.72 },
      { x: 0.72, y: 0.84 }, { x: 0.56, y: 0.88 }, { x: 0.42, y: 0.82 }, { x: 0.26, y: 0.86 },
      { x: 0.14, y: 0.80 },
    ],
    smooth: 2,
  },
  braceLeft: {
    points: [{ x: 0.82, y: 0.04 }, { x: 0.62, y: 0.06 }, { x: 0.46, y: 0.16 }, { x: 0.46, y: 0.34 }, { x: 0.40, y: 0.44 }, { x: 0.14, y: 0.50 }, { x: 0.40, y: 0.56 }, { x: 0.46, y: 0.66 }, { x: 0.46, y: 0.84 }, { x: 0.62, y: 0.94 }, { x: 0.82, y: 0.96 }, { x: 0.72, y: 0.84 }, { x: 0.66, y: 0.74 }, { x: 0.66, y: 0.60 }, { x: 0.60, y: 0.53 }, { x: 0.42, y: 0.50 }, { x: 0.60, y: 0.47 }, { x: 0.66, y: 0.40 }, { x: 0.66, y: 0.26 }, { x: 0.72, y: 0.16 }],
    smooth: 2,
  },
  braceRight: {
    points: [{ x: 0.18, y: 0.04 }, { x: 0.38, y: 0.06 }, { x: 0.54, y: 0.16 }, { x: 0.54, y: 0.34 }, { x: 0.60, y: 0.44 }, { x: 0.86, y: 0.50 }, { x: 0.60, y: 0.56 }, { x: 0.54, y: 0.66 }, { x: 0.54, y: 0.84 }, { x: 0.38, y: 0.94 }, { x: 0.18, y: 0.96 }, { x: 0.28, y: 0.84 }, { x: 0.34, y: 0.74 }, { x: 0.34, y: 0.60 }, { x: 0.40, y: 0.53 }, { x: 0.58, y: 0.50 }, { x: 0.40, y: 0.47 }, { x: 0.34, y: 0.40 }, { x: 0.34, y: 0.26 }, { x: 0.28, y: 0.16 }],
    smooth: 2,
  },
}

const NORMALIZED: Record<string, ShapePoint[]> = {}
for (const [id, spec] of Object.entries(CONTROL)) {
  NORMALIZED[id] = spec.smooth ? chaikin(spec.points, spec.smooth, true) : spec.points.slice()
}

function ellipseRing(cx: number, cy: number, rx: number, ry: number, segments: number): ShapePoint[] {
  const points: ShapePoint[] = []
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2
    points.push({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) })
  }
  return points
}

function roundRectRing(width: number, height: number, radius: number, segments = 6): ShapePoint[] {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2))
  if (r <= 0) return [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height }]
  const points: ShapePoint[] = []
  const corners: [number, number, number][] = [
    [width - r, r, -Math.PI / 2],
    [width - r, height - r, 0],
    [r, height - r, Math.PI / 2],
    [r, r, Math.PI],
  ]
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= segments; i += 1) {
      const angle = start + (i / segments) * (Math.PI / 2)
      points.push({ x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) })
    }
  }
  return points
}

function cylinderGeometry(width: number, height: number): { outline: ShapePoint[]; details: ShapePoint[][] } {
  const rx = width / 2
  const cx = width / 2
  const ry = Math.max(1, Math.min(height / 2, height * 0.16))
  const topY = Math.min(ry, height / 2)
  const bottomY = Math.max(height - ry, height / 2)
  const segments = 20
  const outline: ShapePoint[] = []
  // Upper half of the top ellipse, left -> top -> right.
  for (let i = 0; i <= segments; i += 1) {
    const angle = Math.PI + (i / segments) * Math.PI
    outline.push({ x: cx + rx * Math.cos(angle), y: topY + ry * Math.sin(angle) })
  }
  // Lower half of the bottom ellipse, right -> bottom -> left.
  for (let i = 0; i <= segments; i += 1) {
    const angle = (i / segments) * Math.PI
    outline.push({ x: cx + rx * Math.cos(angle), y: bottomY + ry * Math.sin(angle) })
  }
  // The visible lower half of the top ellipse.
  const detail: ShapePoint[] = []
  for (let i = 0; i <= segments; i += 1) {
    const angle = Math.PI - (i / segments) * Math.PI
    detail.push({ x: cx + rx * Math.cos(angle), y: topY + ry * Math.sin(angle) })
  }
  return { outline, details: [detail] }
}

export interface ShapeGeometry {
  /** The filled outline (closed for every shape except the line). */
  outline: ShapePoint[]
  /** Extra stroke-only paths inside the outline (the cylinder's top ellipse arc). */
  details: ShapePoint[][]
}

/** The geometry of a shape in a box with origin (0, 0) and the given size. */
export function shapeGeometry(id: string, width: number, height: number): ShapeGeometry {
  const w = Math.max(0, width)
  const h = Math.max(0, height)
  if (id === 'line') return { outline: [{ x: 0, y: 0 }, { x: w, y: h }], details: [] }
  if (id === 'ellipse') return { outline: ellipseRing(w / 2, h / 2, w / 2, h / 2, 64), details: [] }
  if (id === 'roundRect') return { outline: roundRectRing(w, h, Math.min(12, w / 2, h / 2), 8), details: [] }
  if (id === 'roundRectFull') return { outline: roundRectRing(w, h, Math.min(w, h) / 2, 10), details: [] }
  if (id === 'cylinder') return cylinderGeometry(w, h)
  const normalized = NORMALIZED[id] ?? NORMALIZED.rect
  return {
    outline: normalized.map((point) => ({ x: point.x * w, y: point.y * h })),
    details: [],
  }
}

/** The outline points in world coordinates for a box. */
export function shapeOutlineInBox(id: string, box: ShapeBox): ShapePoint[] {
  const geometry = shapeGeometry(id, box.width, box.height)
  return geometry.outline.map((point) => ({ x: box.x + point.x, y: box.y + point.y }))
}

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx
}

/**
 * Where the segment `from` -> `toward` crosses the shape's outline. Returns null when it does
 * not cross it (the caller falls back to the box border).
 */
export function shapeEdgeIntersection(id: string, box: ShapeBox, from: ShapePoint, toward: ShapePoint): ShapePoint | null {
  if (id === 'line') return null
  const points = shapeOutlineInBox(id, box)
  if (points.length < 3) return null
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) return null
  let bestT = Infinity
  let best: ShapePoint | null = null
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const denominator = cross(dx, dy, ex, ey)
    if (Math.abs(denominator) < 1e-12) continue
    const t = cross(a.x - from.x, a.y - from.y, ex, ey) / denominator
    const u = cross(a.x - from.x, a.y - from.y, dx, dy) / denominator
    if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) continue
    if (t >= 0 && t < bestT) {
      bestT = t
      best = { x: from.x + dx * t, y: from.y + dy * t }
    }
  }
  if (best) return best
  // The centre of a concave shape (a brace) may be outside the filled outline: attach the
  // end to the nearest point of the outline instead of leaving it on the box corner.
  let nearest: ShapePoint | null = null
  let nearestDistance = Infinity
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const lengthSquared = ex * ex + ey * ey
    const ratio = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((from.x - a.x) * ex + (from.y - a.y) * ey) / lengthSquared))
    const point = { x: a.x + ex * ratio, y: a.y + ey * ratio }
    const gap = Math.hypot(point.x - from.x, point.y - from.y)
    if (gap < nearestDistance) {
      nearestDistance = gap
      nearest = point
    }
  }
  return nearest
}

/**
 * The center line of a left curly brace (top hook → tip → bottom hook), normalized to the
 * icon box. The closed icon path offsets this line by a hair on both sides so the stroked
 * ribbon reads as one clean line at 20–24 px while staying a closed path.
 */
const BRACE_ICON_LINE: ShapePoint[] = [
  { x: 0.93, y: 0.03 }, { x: 0.83, y: 0.045 }, { x: 0.76, y: 0.09 }, { x: 0.72, y: 0.17 },
  { x: 0.71, y: 0.28 }, { x: 0.70, y: 0.36 }, { x: 0.65, y: 0.43 }, { x: 0.57, y: 0.47 },
  { x: 0.44, y: 0.492 }, { x: 0.17, y: 0.50 }, { x: 0.44, y: 0.508 }, { x: 0.57, y: 0.53 },
  { x: 0.65, y: 0.57 }, { x: 0.70, y: 0.64 }, { x: 0.71, y: 0.72 }, { x: 0.72, y: 0.83 },
  { x: 0.76, y: 0.91 }, { x: 0.83, y: 0.955 }, { x: 0.93, y: 0.97 },
]

/**
 * The SVG path of a shape icon in a 24×24 viewBox (used by the shape panel and the toolbar).
 * The icon box is normally 18×14 (4:3, matching the default 120×80 object), so the rounded
 * rectangle, pill and ellipse stay distinct at 20–24 px. Only the icon changes here: the
 * canvas and export geometry still come from `shapeGeometry`.
 */
export function shapeSvgPath(id: string, x = 3, y = 5, width = 18, height = 14): string {
  const fmt = (value: number) => (Math.round((value + Number.EPSILON) * 100) / 100).toString()
  const toPath = (points: ShapePoint[], closed: boolean) => points.map((point, index) =>
    `${index === 0 ? 'M' : 'L'}${fmt(x + point.x)} ${fmt(y + point.y)}`).join('') + (closed ? 'Z' : '')
  if (id === 'line') return `M${fmt(x)} ${fmt(y + height * 0.83)}L${fmt(x + width)} ${fmt(y + height * 0.17)}`
  if (id === 'braceLeft' || id === 'braceRight') {
    const mirror = id === 'braceRight'
    const eps = 0.014
    const ribbon = [
      ...BRACE_ICON_LINE.map((point) => ({ x: point.x - eps, y: point.y })),
      ...[...BRACE_ICON_LINE].reverse().map((point) => ({ x: point.x + eps, y: point.y })),
    ]
    const points = ribbon.map((point) => ({
      x: (mirror ? 1 - point.x : point.x) * width,
      y: point.y * height,
    }))
    return toPath(points, true)
  }
  let outline: ShapePoint[]
  let details: ShapePoint[][] = []
  if (id === 'roundRect') {
    outline = roundRectRing(width, height, Math.min(3.2, width / 2, height / 2), 6)
  } else if (id === 'roundRectFull') {
    outline = roundRectRing(width, height, Math.min(width / 2, height / 2), 10)
  } else {
    const geometry = shapeGeometry(id, width, height)
    outline = geometry.outline
    details = geometry.details
  }
  return toPath(outline, true) + details.map((detail) => toPath(detail, false)).join('')
}

// ---------------------------------------------------------------------------------------
// Creation geometry (F-32 / assumption A-1)
// ---------------------------------------------------------------------------------------

/** A pointer movement of at most this many screen pixels is a click, not a drag. */
export const SHAPE_DRAG_THRESHOLD = 3

/** Whether the press and release of a shape tool form a drag (more than 3 screen pixels). */
export function isShapeDrag(start: ShapePoint, end: ShapePoint, scale: number): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) * (scale > 0 ? scale : 1) > SHAPE_DRAG_THRESHOLD
}

/** The box a clicked shape is created in: default 120×80 (line 200×0) centred on `at`. */
export function shapeDefaultBox(id: string, at: ShapePoint): ShapeBox {
  const def = shapeDef(id)
  return {
    x: Math.round(at.x - def.width / 2),
    y: Math.round(at.y - def.height / 2),
    width: def.width,
    height: def.height,
  }
}

/** The box a dragged shape is created in: the drag rectangle (rounded), or the default box. */
export function shapeCreateBox(id: string, at: ShapePoint, dragged?: ShapeBox | null): ShapeBox {
  if (!dragged) return shapeDefaultBox(id, at)
  const width = Math.abs(dragged.width)
  const height = Math.abs(dragged.height)
  const isLine = id === 'line'
  return {
    x: Math.round(dragged.x),
    y: Math.round(dragged.y),
    width: isLine ? Math.round(width) : Math.max(1, Math.round(width)),
    height: isLine ? Math.round(height) : Math.max(1, Math.round(height)),
  }
}

/** The normalized drag rectangle between two world points (the preview box). */
export function shapeDragRect(start: ShapePoint, end: ShapePoint): ShapeBox {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }
}
