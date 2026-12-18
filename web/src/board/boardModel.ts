/**
 * The object model of a board canvas.
 *
 * A canvas object is one row of `board_nodes` (PRD §6.1). The model keeps the same fields,
 * plus two client-only ids: `localId` is the key the UI uses before the server has answered
 * an `insert`, `serverId` is the row id the server assigned.
 *
 * Geometry convention: `x`/`y` are the top-left corner of the *unrotated* box and the
 * object rotates around its centre. Both the canvas renderer and the DOM text overlay use
 * this convention, which is what keeps the overlay on top of the shape it edits.
 */

export type BoardNodeType = 'shape' | 'text' | 'sticky' | 'connector' | 'group'

export type BoardShapeKind = 'rect' | 'roundRect' | 'ellipse' | 'diamond' | 'line'

export type BoardTextAlign = 'left' | 'center' | 'right'

/** The arrowheads of a connection line. */
export type ConnectorArrow = 'none' | 'end' | 'both'

/** The shape of a connection line: a straight line or a polyline that bends like a curve. */
export type ConnectorLineShape = 'straight' | 'elbow'

/** What a stored line shape can be: `curve` is the old name of the polyline. */
export type StoredLineShape = ConnectorLineShape | 'curve'

export interface BoardStyle {
  fill?: string
  stroke?: string
  strokeWidth?: number
  opacity?: number
  fontSize?: number
  textAlign?: BoardTextAlign
  bold?: boolean
  color?: string
  /** The arrow of a connection line: none, at the end, or at both ends. */
  arrow?: ConnectorArrow
  /** The shape of a connection line: a straight line or a polyline that bends like a curve. */
  lineShape?: StoredLineShape
  /** A connection line is drawn dashed instead of solid. */
  dash?: boolean
}

export interface BoardNode {
  /** Client-side key; stable for the whole session, even before the server answered. */
  localId: string
  /** The `board_nodes.id` the server assigned, null while the insert is still in flight. */
  serverId: number | null
  /** The negative id sent with an `insert` so the answer can be matched back (PRD §6.2). */
  tempId: number | null
  type: BoardNodeType
  subtype: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  zIndex: number
  text: string
  style: BoardStyle
  data: Record<string, unknown>
  /**
   * The server id of the group that contains the object (the `parent_id` column), or
   * `null` for a top-level object (PRD F-10). Client-only: the group node itself carries
   * the server id, so members can point at it as soon as the answer arrives.
   */
  parentId: number | null
}

export interface BoardBox {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

/** An axis-aligned rectangle: the selection frame and the marching-ants selection box. */
export interface BoardRect {
  x: number
  y: number
  width: number
  height: number
}

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

/**
 * The tool the toolbar armed; `select` is the default.
 *
 * `sticky` inserts a note (PRD F-6) and `connector` drags a connection line from one object
 * to another (PRD F-11). Everything else is a shape of `BoardShapeKind`.
 */
export type BoardTool = 'select' | 'text' | 'sticky' | 'connector' | BoardShapeKind

/**
 * The nine note colours (PRD F-6, acceptance AC-11). The first one is the default of a new
 * note. The palette and the canvas both read this list, so the toolbar cannot offer a
 * colour the model does not know about.
 */
export const STICKY_COLORS = ['#fff2a8', '#ffe2b8', '#ffd0c4', '#f9c9e6', '#e3d3ff', '#cfe2ff', '#c8efe0', '#dcf0b5', '#e8e9ec']

export const STICKY_COLOR_LABEL: Record<string, string> = {
  '#fff2a8': '黄色',
  '#ffe2b8': '橙色',
  '#ffd0c4': '珊瑚色',
  '#f9c9e6': '粉色',
  '#e3d3ff': '紫色',
  '#cfe2ff': '蓝色',
  '#c8efe0': '青色',
  '#dcf0b5': '绿色',
  '#e8e9ec': '灰色',
}

export const STICKY_DEFAULT_COLOR = STICKY_COLORS[0]

export const STICKY_DEFAULTS = {
  width: 170,
  height: 150,
  fontSize: 14,
  stroke: '#e3c74a',
}

/** The colour a note is drawn with; a missing or unknown colour falls back to the default. */
export function stickyColorOf(style: BoardStyle): string {
  const fill = style.fill
  return typeof fill === 'string' && fill ? fill : STICKY_DEFAULT_COLOR
}

/** A single text box holds at most this many characters (PRD F-5, matches Feishu). */
export const MAX_TEXT_LENGTH = 1500

/** The wording shown when the limit is reached; the number is part of the contract. */
export const TEXT_LIMIT_MESSAGE = `单个文本框最多 ${MAX_TEXT_LENGTH} 个字符`

/** Padding between the edge of a shape and the text inside it. */
export const TEXT_PADDING = 10

/** Line height used by both the canvas text and the overlay, so the two stay aligned. */
export const TEXT_LINE_HEIGHT = 1.5

export const BOARD_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Arial, sans-serif'

export const SHAPE_KINDS: BoardShapeKind[] = ['rect', 'roundRect', 'ellipse', 'diamond', 'line']

export const SHAPE_LABEL: Record<BoardShapeKind, string> = {
  rect: '矩形',
  roundRect: '圆角矩形',
  ellipse: '圆形',
  diamond: '菱形',
  line: '直线',
}

/** The keyboard shortcut of every shape (PRD F-4). The line has none and is toolbar-only. */
export const SHAPE_SHORTCUT: Partial<Record<BoardShapeKind, string>> = {
  roundRect: 'r',
  rect: 's',
  ellipse: 'o',
  diamond: 'd',
}

const DEFAULT_STROKE = '#1a73e8'

export interface ShapeDefaults {
  width: number
  height: number
  fill: string
  stroke: string
  strokeWidth: number
  radius: number
}

export const SHAPE_DEFAULTS: Record<BoardShapeKind, ShapeDefaults> = {
  rect: { width: 170, height: 96, fill: '#ffffff', stroke: DEFAULT_STROKE, strokeWidth: 2, radius: 0 },
  roundRect: { width: 170, height: 96, fill: '#e8f0fe', stroke: DEFAULT_STROKE, strokeWidth: 2, radius: 12 },
  ellipse: { width: 140, height: 140, fill: '#e8f0fe', stroke: DEFAULT_STROKE, strokeWidth: 2, radius: 0 },
  diamond: { width: 160, height: 110, fill: '#e8f0fe', stroke: DEFAULT_STROKE, strokeWidth: 2, radius: 0 },
  line: { width: 200, height: 0, fill: 'transparent', stroke: DEFAULT_STROKE, strokeWidth: 2, radius: 0 },
}

export const TEXT_NODE_DEFAULTS = {
  width: 240,
  height: 40,
  fontSize: 14,
  color: '#1f2329',
}

let localSeq = 0

/** A client-side key for a canvas object. */
export function newLocalId(prefix = 'n'): string {
  localSeq += 1
  return `${prefix}${localSeq}-${Math.random().toString(36).slice(2, 8)}`
}

/** A negative id handed to the server so the answer can be matched back to the object. */
export function newTempId(): number {
  localSeq += 1
  return -localSeq
}

export function createShapeNode(kind: BoardShapeKind, x: number, y: number, zIndex: number): BoardNode {
  const defaults = SHAPE_DEFAULTS[kind]
  return {
    localId: newLocalId('s'),
    serverId: null,
    tempId: newTempId(),
    type: 'shape',
    subtype: kind,
    x: Math.round(x),
    y: Math.round(y),
    width: defaults.width,
    height: defaults.height,
    rotation: 0,
    zIndex,
    text: '',
    style: {
      fill: defaults.fill,
      stroke: defaults.stroke,
      strokeWidth: defaults.strokeWidth,
      opacity: 1,
      fontSize: 14,
      textAlign: 'center',
      bold: false,
      color: '#1f2329',
    },
    data: {},
    parentId: null,
  }
}

export function createTextNode(x: number, y: number, zIndex: number): BoardNode {
  return {
    localId: newLocalId('t'),
    serverId: null,
    tempId: newTempId(),
    type: 'text',
    subtype: 'text',
    x: Math.round(x),
    y: Math.round(y),
    width: TEXT_NODE_DEFAULTS.width,
    height: TEXT_NODE_DEFAULTS.height,
    rotation: 0,
    zIndex,
    text: '',
    style: {
      fill: 'transparent',
      stroke: 'transparent',
      strokeWidth: 0,
      opacity: 1,
      fontSize: TEXT_NODE_DEFAULTS.fontSize,
      textAlign: 'left',
      bold: false,
      color: TEXT_NODE_DEFAULTS.color,
    },
    data: {},
    parentId: null,
  }
}

/**
 * A group object (PRD F-10). The group has no shape of its own: it only carries the
 * position and size of the selection it was made of. Its members keep their own
 * coordinates and stay attached through `parentId`.
 */
export function createGroupNode(box: BoardBox, zIndex: number): BoardNode {
  return {
    localId: newLocalId('g'),
    serverId: null,
    tempId: newTempId(),
    type: 'group',
    subtype: 'group',
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.width),
    height: Math.round(box.height),
    rotation: 0,
    zIndex,
    text: '',
    style: {},
    data: {},
    parentId: null,
  }
}

export function createStickyNode(x: number, y: number, zIndex: number): BoardNode {
  return {
    localId: newLocalId('n'),
    serverId: null,
    tempId: newTempId(),
    type: 'sticky',
    subtype: 'note',
    x: Math.round(x),
    y: Math.round(y),
    width: STICKY_DEFAULTS.width,
    height: STICKY_DEFAULTS.height,
    rotation: 0,
    zIndex,
    text: '',
    style: {
      fill: STICKY_DEFAULT_COLOR,
      stroke: STICKY_DEFAULTS.stroke,
      strokeWidth: 1,
      opacity: 1,
      fontSize: STICKY_DEFAULTS.fontSize,
      textAlign: 'left',
      bold: false,
      color: '#1f2329',
    },
    data: {},
    parentId: null,
  }
}

/**
 * A connection line (PRD F-11). Its `data` holds the two ends:
 *
 * - `from` / `to` are the endpoints on the canvas, in canvas coordinates. They are what the
 *   line is drawn from; a free end (not attached to an object) stays where the user dropped it.
 * - `fromNodeId` / `toNodeId` (optional) are the `board_nodes.id` of the attached objects.
 *   `null` or missing means the end is free. The endpoints are recomputed from the object
 *   whenever it moves, so the attachment is a relationship and not a copy of a point.
 *
 * The line object's own box (`x`, `y`, `width`, `height`) is the bounding box of the two
 * endpoints, which keeps the object usable by the selection frame and by the server's
 * `transform` op without a new node type.
 */
export interface ConnectorData {
  from: Point
  to: Point
  fromNodeId: number | null
  toNodeId: number | null
}

export const CONNECTOR_DEFAULTS = {
  stroke: '#5f6b7a',
  strokeWidth: 2,
}

/** The arrow of a connection line: none, at the end (the target), or at both ends. */
export function connectorArrow(node: { style?: BoardStyle }): ConnectorArrow {
  const value = node.style?.arrow
  if (value === 'none' || value === 'both') return value
  // A new connection line points at the object it was drawn to (PRD F-11).
  return 'end'
}

/**
 * The shape of a connection line: a straight line, or a polyline that bends like a curve.
 * The old value `curve` is the same polyline and is read as such.
 */
export function connectorLineShape(node: { style?: BoardStyle }): ConnectorLineShape {
  const value = node.style?.lineShape
  return value === 'elbow' || value === 'curve' ? 'elbow' : 'straight'
}

/**
 * The corner of an elbow line: the line leaves the start horizontally (or vertically)
 * and turns towards the end in the middle of the way. The two objects side by side
 * get a horizontal bend, the two above each other a vertical one.
 */
export function connectorAutoBend(from: Point, to: Point): Point {
  const dx = Math.abs(to.x - from.x)
  const dy = Math.abs(to.y - from.y)
  if (dx >= dy) return { x: (from.x + to.x) / 2, y: from.y }
  return { x: from.x, y: (from.y + to.y) / 2 }
}

/** The bend of an elbow line: the one the user moved, or the automatic one. */
export function connectorBend(node: BoardBox & { data?: Record<string, unknown> }, from: Point, to: Point): Point {
  const raw = node.data?.bend
  if (raw && typeof raw === 'object') {
    const value = raw as { x?: unknown; y?: unknown }
    const x = Number(value.x)
    const y = Number(value.y)
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y }
  }
  return connectorAutoBend(from, to)
}

/** How many points the smooth bend of a polyline is drawn with. */
export const CONNECTOR_CURVE_STEPS = 24

/**
 * The points of the smooth bend of a polyline: a quadratic curve from the start to the
 * end with the bend as its control point. The curve is sampled, so the canvas, the hit
 * test and the export all follow the very same line.
 */
export function connectorCurvePoints(from: Point, bend: Point, to: Point, steps = CONNECTOR_CURVE_STEPS): Point[] {
  const points: Point[] = []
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

/**
 * The points of a connection line: two for a straight line, the sampled smooth bend for
 * a polyline. The polyline bends like a curve instead of turning at a sharp angle.
 */
export function connectorPath(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): Point[] {
  const { from, to } = connectorEnds(node)
  if (connectorLineShape(node) === 'straight') return [from, to]
  return connectorCurvePoints(from, connectorBend(node, from, to), to)
}

/** The box that holds every point of a connection line. */
export function connectorPathBox(path: Point[]): BoardRect {
  const xs = path.map((point) => point.x)
  const ys = path.map((point) => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/**
 * The triangle of an arrowhead: the tip sits on the end of the line, the base is
 * `length` behind it, `width` wide.
 */
/** The length of an arrowhead, and the part of the line it covers. */
export const ARROW_LENGTH = 14
export const ARROW_WIDTH = 10

export function arrowHeadPoints(tip: Point, direction: Point, length = ARROW_LENGTH, width = ARROW_WIDTH): number[] {
  const norm = Math.hypot(direction.x, direction.y) || 1
  const ux = direction.x / norm
  const uy = direction.y / norm
  const base = { x: tip.x - ux * length, y: tip.y - uy * length }
  const px = (-uy * width) / 2
  const py = (ux * width) / 2
  return [tip.x, tip.y, base.x + px, base.y + py, base.x - px, base.y - py]
}

/** Whether a connection line is drawn dashed. */
export function connectorDash(node: { style?: BoardStyle }): boolean {
  return node.style?.dash === true
}

/**
 * The line as it is drawn: the part of the line under an arrowhead is left out, so the
 * arrow does not lie under the line but in front of it.
 */
export function connectorStrokePath(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): Point[] {
  return connectorGeometry(node).stroke
}

/** One arrowhead of a connection line: its tip, the middle of its base and its direction. */
export interface ConnectorHead {
  end: 'from' | 'to'
  tip: Point
  base: Point
  direction: Point
}

/** Everything needed to draw a connection line: the origin of its group, the line and its arrows. */
export interface ConnectorGeometry {
  /** The top-left of the box of the whole line: the origin of its group on the canvas. */
  origin: Point
  /** The drawn line, in absolute coordinates; it stops at the base of an arrowhead. */
  stroke: Point[]
  /** The arrowheads of the line. */
  heads: ConnectorHead[]
}

/** The length of a polyline. */
function pathLength(path: Point[]): number {
  let total = 0
  for (let index = 1; index < path.length; index += 1) {
    total += Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y)
  }
  return total
}

/** The point at `distance` units along the polyline, counted from its start. */
function pointAtArc(path: Point[], distance: number): { point: Point; index: number } {
  let rest = distance
  for (let index = 1; index < path.length; index += 1) {
    const segment = Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y)
    if (rest <= segment) {
      const ratio = segment === 0 ? 0 : rest / segment
      return {
        point: {
          x: path[index - 1].x + (path[index].x - path[index - 1].x) * ratio,
          y: path[index - 1].y + (path[index].y - path[index - 1].y) * ratio,
        },
        index,
      }
    }
    rest -= segment
  }
  const last = path[path.length - 1]
  return { point: { x: last.x, y: last.y }, index: path.length - 1 }
}

/** A point as a unit vector; a point without length points to the right. */
function unitVector(vector: Point): Point {
  const norm = Math.hypot(vector.x, vector.y)
  if (!norm) return { x: 1, y: 0 }
  return { x: vector.x / norm, y: vector.y / norm }
}

/** Whether two points are the same, within a fraction of a pixel. */
function samePoint(a: Point, b: Point): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
}

/**
 * The geometry of a connection line: the group it is drawn in, the line itself and its
 * arrowheads.
 *
 * The line, the arrowheads and the group all use the very same origin, so the line ends
 * exactly at the middle of the base of its arrowhead: no gap, and the line never lies
 * over the arrow. The line is cut by its length along the line, not by the length of its
 * last piece, so a smooth bend is cut as far as a straight line.
 */
export function connectorGeometry(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): ConnectorGeometry {
  const path = connectorPath(node)
  const box = connectorPathBox(path)
  const origin = { x: box.x, y: box.y }
  const arrow = connectorArrow(node)
  const heads: ConnectorHead[] = []
  if (arrow === 'end' || arrow === 'both') {
    const tip = path[path.length - 1]
    const direction = unitVector(connectorEndDirection(path, 'to'))
    heads.push({ end: 'to', tip, direction, base: { x: tip.x - direction.x * ARROW_LENGTH, y: tip.y - direction.y * ARROW_LENGTH } })
  }
  if (arrow === 'both') {
    const tip = path[0]
    const direction = unitVector(connectorEndDirection(path, 'from'))
    // The base of the arrowhead is `ARROW_LENGTH` behind its tip, in the direction the
    // arrowhead points: at the start of the line that is inside the line, so the line
    // stops there and never sticks out past the tip.
    heads.push({ end: 'from', tip, direction, base: { x: tip.x - direction.x * ARROW_LENGTH, y: tip.y - direction.y * ARROW_LENGTH } })
  }

  const total = pathLength(path)
  const stroke: Point[] = []
  const fromHead = heads.find((head) => head.end === 'from')
  const toHead = heads.find((head) => head.end === 'to')
  // A line shorter than the arrowheads is drawn whole; there is nothing to cut.
  const fromCut = fromHead && total > ARROW_LENGTH * 2 ? pointAtArc(path, ARROW_LENGTH) : null
  const toCut = toHead && total > ARROW_LENGTH ? pointAtArc(path, total - ARROW_LENGTH) : null
  const first = fromCut ? fromCut.index : 0
  const last = toCut ? toCut.index : path.length - 1
  if (fromHead && fromCut) {
    stroke.push(fromHead.base)
    if (!samePoint(fromHead.base, fromCut.point)) stroke.push(fromCut.point)
  }
  for (let index = first; index < last; index += 1) stroke.push(path[index])
  if (toCut) {
    stroke.push(toCut.point)
    if (toHead && !samePoint(toCut.point, toHead.base)) stroke.push(toHead.base)
  } else {
    stroke.push(path[path.length - 1])
  }
  return { origin, stroke, heads }
}

/** The direction of the line at one of its ends (the last or the first segment). */
export function connectorEndDirection(path: Point[], end: 'from' | 'to'): Point {
  if (path.length < 2) return { x: 1, y: 0 }
  if (end === 'to') {
    const last = path[path.length - 1]
    const before = path[path.length - 2]
    return { x: last.x - before.x, y: last.y - before.y }
  }
  const first = path[0]
  const next = path[1]
  return { x: first.x - next.x, y: first.y - next.y }
}

export function createConnectorNode(from: Point, to: Point, zIndex: number): BoardNode {
  const box = rectFromPoints(from, to)
  return {
    localId: newLocalId('c'),
    serverId: null,
    tempId: newTempId(),
    type: 'connector',
    subtype: 'connector',
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    rotation: 0,
    zIndex,
    text: '',
    style: {
      fill: 'transparent',
      stroke: CONNECTOR_DEFAULTS.stroke,
      strokeWidth: CONNECTOR_DEFAULTS.strokeWidth,
      opacity: 1,
    },
    data: {
      from: { ...from },
      to: { ...to },
      fromNodeId: null,
      toNodeId: null,
    },
    parentId: null,
  }
}

function pointOf(value: unknown, fallback: Point): Point {
  if (!value || typeof value !== 'object') return { ...fallback }
  const raw = value as Record<string, unknown>
  const x = Number(raw.x)
  const y = Number(raw.y)
  return { x: Number.isFinite(x) ? x : fallback.x, y: Number.isFinite(y) ? y : fallback.y }
}

/** The two ends of a connection line; a row without endpoints gets its box corners. */
export function connectorEnds(node: BoardBox & { data?: Record<string, unknown> }): { from: Point; to: Point } {
  const data = node.data ?? {}
  return {
    from: pointOf(data.from, { x: node.x, y: node.y }),
    to: pointOf(data.to, { x: node.x + node.width, y: node.y + node.height }),
  }
}

/**
 * Where one end of a connection line sits on the object it is attached to. A drawn line
 * stores its position along the stroke (`t`, 0 at `from`, 1 at `to`); every other object
 * stores a point normalised to its box (`u`, `v`, 0..1 on each axis). Moving, rotating or
 * resizing the object therefore carries the end to the same spot on the object instead of
 * sliding it along the outline to face the other end again.
 */
export interface ConnectorAnchor {
  t?: number
  u?: number
  v?: number
}

type AnchorTarget = BoardBox & Pick<BoardNode, 'type' | 'subtype' | 'rotation' | 'data'>

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** The anchor of a world point on an object, for the key of one end of a connection line. */
export function connectorAnchorFor(target: AnchorTarget, point: Point): ConnectorAnchor {
  if (target.type === 'shape' && target.subtype === 'line') {
    const ends = lineEnds(target)
    const dx = ends.to.x - ends.from.x
    const dy = ends.to.y - ends.from.y
    const lengthSquared = dx * dx + dy * dy
    const t = lengthSquared === 0
      ? 0
      : clamp01(((point.x - ends.from.x) * dx + (point.y - ends.from.y) * dy) / lengthSquared)
    return { t }
  }
  const center = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
  const local = target.rotation ? rotatePoint(point, center, -target.rotation) : point
  return {
    u: target.width ? clamp01((local.x - target.x) / target.width) : 0.5,
    v: target.height ? clamp01((local.y - target.y) / target.height) : 0.5,
  }
}

/** The world point of an anchor on an object, in the object's current geometry. */
export function anchorPointOn(target: AnchorTarget, anchor: ConnectorAnchor): Point {
  if (target.type === 'shape' && target.subtype === 'line') {
    const ends = lineEnds(target)
    const t = clamp01(Number.isFinite(anchor.t) ? (anchor.t as number) : 0)
    return {
      x: ends.from.x + (ends.to.x - ends.from.x) * t,
      y: ends.from.y + (ends.to.y - ends.from.y) * t,
    }
  }
  const u = clamp01(Number.isFinite(anchor.u) ? (anchor.u as number) : 0.5)
  const v = clamp01(Number.isFinite(anchor.v) ? (anchor.v as number) : 0.5)
  const point = { x: target.x + target.width * u, y: target.y + target.height * v }
  const center = { x: target.x + target.width / 2, y: target.y + target.height / 2 }
  return target.rotation ? rotatePoint(point, center, target.rotation) : point
}

/** The anchor stored on one end of a connection line, or null when the row has none. */
export function connectorAnchorOf(node: { data?: Record<string, unknown> }, end: 'from' | 'to'): ConnectorAnchor | null {
  const raw = node.data?.[`${end}Anchor`]
  if (!raw || typeof raw !== 'object') return null
  const value = raw as { t?: unknown; u?: unknown; v?: unknown }
  const t = Number(value.t)
  if (value.t != null && Number.isFinite(t)) return { t }
  const u = Number(value.u)
  const v = Number(value.v)
  if (value.u != null && value.v != null && Number.isFinite(u) && Number.isFinite(v)) return { u, v }
  return null
}

/**
 * Moves the ends attached to `target` onto its border (PRD F-11, AC-17). An attached end
 * sits where the line towards the other end crosses the border of the object. The objects
 * are needed to read the stored ends again, because a line can be attached at both ends.
 */
export function connectorEndNodeId(node: { data?: Record<string, unknown> }, end: 'from' | 'to'): number | null {
  const value = node.data?.[`${end}NodeId`]
  const id = Number(value)
  return value != null && Number.isFinite(id) && id > 0 ? id : null
}

export function boundaryLine(
  from: Point,
  to: Point,
  objects: readonly { box: BoardRect; id: number; outline?: BoxOutline }[],
  fromId: number | null,
  toId: number | null,
): { from: Point; to: Point } {
  const center = (box: BoardRect) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
  const fromObject = fromId == null ? undefined : objects.find((item) => item.id === fromId)
  const toObject = toId == null ? undefined : objects.find((item) => item.id === toId)
  const fromBox = fromObject?.box
  const toBox = toObject?.box
  let start = from
  let end = to
  // Each attached end aims at the *centre* of the object on the other side. Feeding the
  // start that was just moved back into the end would make the second end depend on the
  // first: both ends of A→B then collapsed onto one point after A moved.
  const towardStart = fromBox ? center(fromBox) : from
  const towardEnd = toBox ? center(toBox) : to
  if (fromBox) start = boxEdgePoint(fromBox, towardEnd, center(fromBox), fromObject?.outline)
  if (toBox) end = boxEdgePoint(toBox, towardStart, center(toBox), toObject?.outline)
  return { from: start, to: end }
}

/**
 * What a shape is drawn as, for the point where a connection line meets it. Without this
 * the edge is the border of the box around the object, which is wrong for an ellipse, a
 * diamond or a drawn line: their stroke lies inside that box.
 */
export interface BoxOutline {
  type?: BoardNodeType
  subtype?: string
  rotation?: number
  data?: Record<string, unknown>
}

/** Whether a shape has an outline of its own inside the box around it. */
function hasOwnOutline(outline: BoxOutline | undefined): boolean {
  return outline?.type === 'shape' && (outline.subtype === 'line' || outline.subtype === 'ellipse' || outline.subtype === 'diamond')
}

/** The point of a segment closest to another point. */
function closestPointOnSegment(from: Point, to: Point, point: Point): Point {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return { ...from }
  const ratio = Math.min(1, Math.max(0, ((point.x - from.x) * dx + (point.y - from.y) * dy) / lengthSquared))
  return { x: from.x + dx * ratio, y: from.y + dy * ratio }
}

/** Where the segment `from` → `toward` crosses an ellipse inscribed in the box. */
function ellipseEdgePoint(box: BoardBox, toward: Point, from: Point): Point {
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const rx = box.width / 2
  const ry = box.height / 2
  if (rx <= 0 || ry <= 0) return from
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  const ox = from.x - cx
  const oy = from.y - cy
  const a = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry)
  const b = 2 * ((ox * dx) / (rx * rx) + (oy * dy) / (ry * ry))
  const c = (ox * ox) / (rx * rx) + (oy * oy) / (ry * ry) - 1
  if (a === 0) return from
  const discriminant = b * b - 4 * a * c
  if (discriminant < 0) return boxEdgePoint(box, toward, from)
  const root = Math.sqrt(discriminant)
  const roots = [(-b - root) / (2 * a), (-b + root) / (2 * a)].filter((t) => t >= 0 && t <= 1).sort((x, y) => x - y)
  if (!roots.length) return boxEdgePoint(box, toward, from)
  return { x: from.x + dx * roots[0], y: from.y + dy * roots[0] }
}

/** Where the segment `from` → `toward` crosses the diamond inscribed in the box. */
function diamondEdgePoint(box: BoardBox, toward: Point, from: Point): Point {
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const points: Point[] = [
    { x: cx, y: box.y },
    { x: box.x + box.width, y: cy },
    { x: cx, y: box.y + box.height },
    { x: box.x, y: cy },
  ]
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  let best: Point | null = null
  let bestT = Infinity
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]
    const b = points[(index + 1) % points.length]
    const ex = b.x - a.x
    const ey = b.y - a.y
    const denominator = dx * ey - dy * ex
    if (Math.abs(denominator) < 1e-9) continue
    const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / denominator
    const u = ((a.x - from.x) * dy - (a.y - from.y) * dx) / denominator
    if (t < 0 || t > 1 || u < 0 || u > 1) continue
    if (t < bestT) {
      bestT = t
      best = { x: from.x + dx * t, y: from.y + dy * t }
    }
  }
  return best ?? boxEdgePoint(box, toward, from)
}

/**
 * The point where a connection line meets a shape: where the ray from `from` towards
 * `toward` leaves the outline the shape is actually drawn with. A drawn line has no
 * inside, so its end attaches to the point of the stroke nearest `toward` (the other end
 * of the connection) instead of the border of its frame, which left a visible gap.
 */
function shapeEdgePoint(box: BoardBox, toward: Point, from: Point, outline: BoxOutline): Point {
  if (outline.subtype === 'line') {
    const ends = lineEnds({ ...box, rotation: outline.rotation ?? 0, data: outline.data })
    return closestPointOnSegment(ends.from, ends.to, toward)
  }
  if (outline.subtype === 'ellipse') return ellipseEdgePoint(box, toward, from)
  if (outline.subtype === 'diamond') return diamondEdgePoint(box, toward, from)
  return boxEdgePoint(box, toward, from)
}

/**
 * Where a line between `from` and `to` crosses the border of a box. The intersection of the
 * segment with each side of the box is computed; the side the line leaves through is the
 * one whose intersection lies on the segment. A line that starts inside the box leaves
 * through the first side it crosses. Geometry is in the box's own frame, so a rotated
 * object is handled by the caller converting the points first.
 */
export function boxEdgePoint(box: BoardBox, toward: Point, from: Point, outline?: BoxOutline): Point {
  if (outline && hasOwnOutline(outline)) return shapeEdgePoint(box, toward, from, outline)
  const left = box.x
  const top = box.y
  const right = box.x + box.width
  const bottom = box.y + box.height
  const dx = toward.x - from.x
  const dy = toward.y - from.y
  const candidates: { t: number; point: Point }[] = []
  const consider = (t: number, point: Point, within: boolean) => {
    if (!within || t < 0 || t > 1) return
    if (candidates.some((item) => Math.abs(item.t - t) < 1e-9)) return
    candidates.push({ t, point })
  }
  if (Math.abs(dx) > 1e-9) {
    for (const x of [left, right]) {
      const t = (x - from.x) / dx
      const y = from.y + dy * t
      consider(t, { x, y }, y >= top - 1e-9 && y <= bottom + 1e-9)
    }
  }
  if (Math.abs(dy) > 1e-9) {
    for (const y of [top, bottom]) {
      const t = (y - from.y) / dy
      const x = from.x + dx * t
      consider(t, { x, y }, x >= left - 1e-9 && x <= right + 1e-9)
    }
  }
  if (!candidates.length) {
    // Degenerate (a zero-length line): the centre is the only sensible answer.
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  candidates.sort((a, b) => a.t - b.t)
  return candidates[0].point
}

/** True when a point lies inside the axis-aligned box (edges included). */
export function boxContainsPoint(box: BoardRect, point: Point): boolean {
  return (
    point.x >= box.x &&
    point.x <= box.x + box.width &&
    point.y >= box.y &&
    point.y <= box.y + box.height
  )
}

export function nodeCenter(node: BoardNode): Point {
  return { x: node.x + node.width / 2, y: node.y + node.height / 2 }
}

export function rotatePoint(point: Point, center: Point, degree: number): Point {
  const rad = (degree * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const dx = point.x - center.x
  const dy = point.y - center.y
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  }
}

export function unrotatePoint(point: Point, center: Point, degree: number): Point {
  return rotatePoint(point, center, -degree)
}

/**
 * Corners of an object's box after its rotation, in canvas coordinates. The selection
 * frame and the "completely inside the selection" rule both use this box (PRD F-7).
 */
export function nodeCorners(node: BoardBox & { rotation?: number }): Point[] {
  const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  const rotation = node.rotation ?? 0
  return [
    { x: node.x, y: node.y },
    { x: node.x + node.width, y: node.y },
    { x: node.x + node.width, y: node.y + node.height },
    { x: node.x, y: node.y + node.height },
  ].map((corner) => rotatePoint(corner, center, rotation))
}

/** The axis-aligned bounding box of an object, rotation included. */
export function nodeBounds(node: BoardBox & { rotation?: number }): BoardBox {
  // Rotation is around the centre, so the bounding box stays centred on the box.
  if (node.rotation) {
    const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
    return {
      x: center.x - (Math.abs(node.width * Math.cos((node.rotation * Math.PI) / 180)) +
        Math.abs(node.height * Math.sin((node.rotation * Math.PI) / 180))) / 2,
      y: center.y - (Math.abs(node.width * Math.sin((node.rotation * Math.PI) / 180)) +
        Math.abs(node.height * Math.cos((node.rotation * Math.PI) / 180))) / 2,
      width: Math.abs(node.width * Math.cos((node.rotation * Math.PI) / 180)) +
        Math.abs(node.height * Math.sin((node.rotation * Math.PI) / 180)),
      height: Math.abs(node.width * Math.sin((node.rotation * Math.PI) / 180)) +
        Math.abs(node.height * Math.cos((node.rotation * Math.PI) / 180)),
    }
  }
  const corners = nodeCorners(node)
  const xs = corners.map((corner) => corner.x)
  const ys = corners.map((corner) => corner.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

/**
 * The bounding box of several objects, computed from the parts of a group.
 *
 * A group row stores the box of its members when it was created, but its members can still
 * be resized on their own (only dragging is forwarded to the whole group). Reading the
 * members keeps the selection frame and the selection rectangle right after such a change.
 */
export function groupContentBounds(
  group: BoardNode,
  nodesById: ReadonlyMap<string, BoardNode> | readonly BoardNode[],
): BoardBox {
  const list = Array.isArray(nodesById) ? nodesById : [...(nodesById as ReadonlyMap<string, BoardNode>).values()]
  const id = group.serverId ?? (group.tempId != null ? -group.tempId : null)
  if (id == null) return nodeBounds(group)
  const members = list.filter((node) => node.parentId === id && node.localId !== group.localId)
  if (!members.length) return nodeBounds(group)
  return unionBox(members.map((member) => nodeBounds(member)))
}

/**
 * The frame a group is drawn with on the canvas and in an export: a light fill and a dashed
 * border around the members, so the group is a visible area of the board and not only a
 * selection (PRD F-10). The same frame is drawn on a white or a dark page.
 */
export const GROUP_FRAME = {
  fill: 'rgba(51, 112, 255, 0.08)',
  stroke: '#5b8def',
  strokeWidth: 1.5,
} as const

/** The box a selection frame is drawn around: a group counts by its members. */
export function selectionBoxOf(
  node: BoardNode,
  nodesById: ReadonlyMap<string, BoardNode> | readonly BoardNode[],
): BoardBox {
  return node.type === 'group' ? groupContentBounds(node, nodesById) : nodeBounds(node)
}

/** The box that encloses all given boxes. */
export function unionBox(boxes: BoardBox[]): BoardBox {
  const x = Math.min(...boxes.map((box) => box.x))
  const y = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const bottom = Math.max(...boxes.map((box) => box.y + box.height))
  return { x, y, width: right - x, height: bottom - y }
}

/** A rectangle dragged out of two corner points, whichever way the pointer went. */
export function rectFromPoints(a: Point, b: Point): BoardRect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}

/** True when `inner` lies completely inside `outer`; touching edges count as inside. */
export function rectContains(outer: BoardRect, inner: BoardRect): boolean {
  const EPS = 0.5
  return (
    inner.x >= outer.x - EPS &&
    inner.y >= outer.y - EPS &&
    inner.x + inner.width <= outer.x + outer.width + EPS &&
    inner.y + inner.height <= outer.y + outer.height + EPS
  )
}

/**
 * Turns a point of the canvas into the frame of an object. The frame of an object has its
 * origin in the top-left corner of its unrotated box, which is the frame the resize handles
 * work in (PRD F-8).
 */
export function worldToLocal(point: Point, box: BoardBox, rotation: number): Point {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const rotated = rotatePoint(point, center, -rotation)
  // Top-left semantics. `resizeBox` and `handlePoints` work in this frame and add the corner
  // back before comparing with the edges: `box.x/y` is the origin of the local frame. A
  // non-rotated point therefore maps to `point - box`, and a rotated box is first turned
  // back around its centre. This used to map to the offset from the centre while
  // `resizeBox` still added the corner, putting the pointer half an object away from the
  // handle (regression of AC-14).
  return {
    x: rotated.x - box.x,
    y: rotated.y - box.y,
  }
}

/** Normalises an angle to (-180, 180]. */
export function normalizeAngle(degree: number): number {
  let value = degree % 360
  if (value > 180) value -= 360
  if (value <= -180) value += 360
  return value
}

/**
 * Resizes a box from a handle drag. The pointer is expected in the box's own (unrotated)
 * frame; with `keepRatio` the box keeps its aspect ratio (PRD F-8).
 */
export function resizeBox(box: BoardBox, handle: ResizeHandle, local: Point, keepRatio: boolean): BoardBox {
  const MIN = 8
  // `local` is in the top-left frame of (the original) box: (0, 0) is its top-left corner
  // and (width, height) its bottom-right. Only the edges the handle sits on follow the
  // pointer; the frame is turned by a rotation but not resized, so this stays true.
  let width = box.width
  let height = box.height
  const lx = local.x
  const ly = local.y
  if (handle === 'e' || handle === 'ne' || handle === 'se') width = lx
  if (handle === 'w' || handle === 'nw' || handle === 'sw') width = box.width - lx
  if (handle === 's' || handle === 'se' || handle === 'sw') height = ly
  if (handle === 'n' || handle === 'ne' || handle === 'nw') height = box.height - ly
  width = Math.max(MIN, width)
  height = Math.max(MIN, height)

  if (keepRatio && box.width > 0 && box.height > 0) {
    const ratio = box.width / box.height
    if (handle === 'n' || handle === 's') {
      width = height * ratio
    } else if (handle === 'e' || handle === 'w') {
      height = width / ratio
    } else {
      // The pointer is in the top-left frame of the box; the edges of the opposite corner
      // are (width, height). `width` / `height` above is already the distance from that
      // corner (it grows the other way on a west / north handle), so the larger of the two
      // keeps the edges the handle does not touch where they were.
      const scale = Math.max(width / box.width, height / box.height)
      width = Math.max(MIN, box.width * scale)
      height = Math.max(MIN, box.height * scale)
    }
  }

  let x = box.x
  let y = box.y
  if (handle === 'w' || handle === 'nw' || handle === 'sw') x = box.x + box.width - width
  if (handle === 'n' || handle === 'ne' || handle === 'nw') y = box.y + box.height - height
  if ((handle === 'e' || handle === 'w') && keepRatio) y = box.y + (box.height - height) / 2
  if ((handle === 'n' || handle === 's') && keepRatio) x = box.x + (box.width - width) / 2
  return { x, y, width, height }
}

/**
 * The eight resize handles of a box. The points are relative to the top-left corner of
 * the box, because the handles are drawn inside the group that already carries the
 * position of the object.
 */
export function handlePoints(box: BoardBox): { handle: ResizeHandle; x: number; y: number }[] {
  const { width, height } = box
  const midX = width / 2
  const midY = height / 2
  return [
    { handle: 'nw', x: 0, y: 0 },
    { handle: 'n', x: midX, y: 0 },
    { handle: 'ne', x: width, y: 0 },
    { handle: 'e', x: width, y: midY },
    { handle: 'se', x: width, y: height },
    { handle: 's', x: midX, y: height },
    { handle: 'sw', x: 0, y: height },
    { handle: 'w', x: 0, y: midY },
  ]
}

/** The font size a node renders its text with. */
export function nodeFontSize(node: BoardNode): number {
  const size = Number(node.style.fontSize)
  return Number.isFinite(size) && size > 0 ? size : 14
}

/**
 * The ends of a drawn line (a shape of the subtype `line`).
 *
 * A line is not a box: its two ends may point in any direction, and one end may even
 * point "back" over the other one. The ends are therefore stored on their own
 * (`data.ends`, in the line's own frame: offsets from its origin) and the box of the
 * line is only the frame around them. The canvas draws the line, the two dots on its
 * ends and the drag of one of its ends from this one geometry, so a dot can never
 * drift away from the line it belongs to.
 */
export interface LineEnds {
  /** The first end of the line, in the line's own frame. */
  from: Point
  /** The second end of the line, in the line's own frame. */
  to: Point
}

/** The smallest frame a line can have: a horizontal line still needs a pixel of height. */
export const LINE_MIN_SIZE = 1

/** Whether a canvas object is a drawn line (and not a connection line). */
export function isLineShape(node: Pick<BoardNode, 'type' | 'subtype'>): boolean {
  return node.type === 'shape' && node.subtype === 'line'
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/**
 * The ends of a drawn line in the line's own frame (offsets from its origin).
 *
 * A line that was made before the ends were stored on their own has its ends on the
 * corners of its box: the line was the diagonal of its frame.
 */
export function lineLocalEnds(node: Pick<BoardNode, 'width' | 'height' | 'data'>): LineEnds {
  const stored = (node.data ?? {}).ends
  if (Array.isArray(stored) && stored.length === 2) {
    const first = stored[0] as Partial<Point> | undefined
    const second = stored[1] as Partial<Point> | undefined
    if (first && second) {
      return {
        from: { x: numberOr(first.x, 0), y: numberOr(first.y, 0) },
        to: { x: numberOr(second.x, node.width), y: numberOr(second.y, node.height) },
      }
    }
  }
  return { from: { x: 0, y: 0 }, to: { x: node.width, y: node.height } }
}

/**
 * The ends of a drawn line in world coordinates (the rotation of the line applied).
 * These are the points the line is drawn between and the points its two dots sit on.
 */
export function lineEnds(node: BoardBox & { rotation?: number; data?: Record<string, unknown> }): LineEnds {
  const local = lineLocalEnds(node as Pick<BoardNode, 'width' | 'height' | 'data'>)
  const rotation = node.rotation ?? 0
  const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  const toWorld = (point: Point): Point => {
    const at = { x: node.x + point.x, y: node.y + point.y }
    return rotation ? rotatePoint(at, center, rotation) : at
  }
  return { from: toWorld(local.from), to: toWorld(local.to) }
}

/**
 * The frame of a line and the ends in that frame, for two ends given in world
 * coordinates. The frame is the box around the two ends; it is never smaller than a
 * pixel, so a horizontal line still has a frame to be selected with.
 */
export function lineFrameFromEnds(ends: { from: Point; to: Point }): {
  x: number
  y: number
  width: number
  height: number
  ends: LineEnds
} {
  const x = Math.min(ends.from.x, ends.to.x)
  const y = Math.min(ends.from.y, ends.to.y)
  const width = Math.max(LINE_MIN_SIZE, Math.abs(ends.to.x - ends.from.x))
  const height = Math.max(LINE_MIN_SIZE, Math.abs(ends.to.y - ends.from.y))
  return {
    x,
    y,
    width,
    height,
    ends: {
      from: { x: ends.from.x - x, y: ends.from.y - y },
      to: { x: ends.to.x - x, y: ends.to.y - y },
    },
  }
}

/** The colour a node renders its text with. */
export function nodeTextColor(node: BoardNode): string {
  return node.style.color || '#1f2329'
}

/** The horizontal alignment of the text inside a node. */
export function nodeTextAlign(node: BoardNode): BoardTextAlign {
  const align = node.style.textAlign
  return align === 'left' || align === 'right' ? align : 'center'
}

/** The padding between the border and the text: shapes and notes inset their text. */
export function nodeTextPadding(node: BoardNode): number {
  return node.type === 'shape' || node.type === 'sticky' ? TEXT_PADDING : 0
}

/**
 * The wire shape of a canvas object: the same fields as `board_nodes`, without the
 * client-only ids.
 */
export function nodeToPayload(node: BoardNode): Record<string, unknown> {
  // Members of a group whose server id is not known yet are attached later with a `group`
  // operation; a server would reject a `parentId` it has never seen.
  return {
    id: node.tempId ?? undefined,
    parentId: node.parentId,
    type: node.type,
    subtype: node.subtype,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    rotation: node.rotation,
    zIndex: node.zIndex,
    text: node.text,
    style: { ...node.style },
    data: { ...node.data },
  }
}

/** Reads a canvas object out of a `board_nodes` row. */
export function nodeFromServer(raw: Record<string, unknown>): BoardNode {
  const serverId = Number(raw.id)
  const style = (raw.style ?? {}) as BoardStyle
  const data = (raw.data ?? {}) as Record<string, unknown>
  return {
    // Derived from the server id, so the same object keeps its key when the board is
    // reloaded and the pending operations still match it.
    localId: `srv${Number.isFinite(serverId) ? serverId : newLocalId('r')}`,
    serverId: Number.isFinite(serverId) ? serverId : null,
    tempId: null,
    type: (raw.type as BoardNodeType) || 'shape',
    subtype: String(raw.subtype ?? ''),
    x: Number(raw.x ?? 0),
    y: Number(raw.y ?? 0),
    width: Number(raw.width ?? 0),
    height: Number(raw.height ?? 0),
    rotation: Number(raw.rotation ?? 0),
    zIndex: Number(raw.zIndex ?? 0),
    text: String(raw.text ?? ''),
    style: { ...style },
    data: { ...data },
    parentId: raw.parentId == null ? null : Number(raw.parentId),
  }
}
