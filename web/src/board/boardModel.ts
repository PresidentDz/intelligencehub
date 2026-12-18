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
import {
  SHAPE_DEFINITIONS,
  SHAPE_IDS,
  shapeDef,
  shapeEdgeIntersection,
  type BoardShapeKind,
} from './shapes'

export type { BoardShapeKind } from './shapes'

export type BoardNodeType = 'shape' | 'text' | 'sticky' | 'connector' | 'group' | 'table'

export type BoardTextAlign = 'left' | 'center' | 'right'

/** The legacy arrow setting of a connection line (mapped to caps on read). */
export type ConnectorArrow = 'none' | 'end' | 'both'

/** The four routes of a connection line (PRD F-33/F-34). */
export type ConnectorRoute = 'straight' | 'polyline' | 'rightAngle' | 'curve'

/** Kept for the modules that imported the old name. */
export type ConnectorLineShape = ConnectorRoute

/** A stored route; the old value `elbow` is read as `polyline`. */
export type StoredLineShape = ConnectorRoute | 'elbow'

/** The three line styles (PRD F-34). */
export type ConnectorLineStyle = 'solid' | 'dashed' | 'dotted'

/** The seven start/end cap styles (PRD F-35). */
export type ConnectorCap = 'none' | 'arrow' | 'filledArrow' | 'hollowTriangle' | 'diamond' | 'hollowCircle' | 'filledCircle'

/** The line style of a shape / note border (PRD F-24). `none` draws no border. */
export type BoardStrokeStyle = 'none' | 'solid' | 'dashed' | 'dotted'

export interface BoardStyle {
  fill?: string
  stroke?: string
  strokeWidth?: number
  /** Border line style of a shape or note (PRD F-24). */
  strokeStyle?: BoardStrokeStyle
  opacity?: number
  fontSize?: number
  textAlign?: BoardTextAlign
  bold?: boolean
  italic?: boolean
  underline?: boolean
  /** Deleted line of the whole text (PRD F-42). Legacy rows may carry `strike`. */
  strikethrough?: boolean
  /** Read-only alias kept for data written by older clients. */
  strike?: boolean
  /** Background colour of the whole text (PRD F-24/F-42). */
  textBackground?: string
  /** Opacity of the text colour (PRD F-24), 0.1..1. */
  textColorOpacity?: number
  color?: string
  /** The legacy arrow of a connection line: none, at the end, or at both ends. */
  arrow?: ConnectorArrow
  /** The route of a connection line (old `elbow` is read as `polyline`). */
  lineShape?: StoredLineShape
  /** The line style of a connection line. Old `dash: true` is read as `dashed`. */
  lineStyle?: ConnectorLineStyle
  /** The start and end cap styles (take precedence over the legacy `arrow`). */
  startCap?: ConnectorCap
  endCap?: ConnectorCap
  /** A connection line is drawn dashed instead of solid (legacy key). */
  dash?: boolean
  /** Connector label (PRD F-37) text style. */
  labelColor?: string
  labelFontSize?: number
  labelBold?: boolean
  labelAlign?: BoardTextAlign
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
export type ConnectorTool = 'connector' | 'connectorPolyline' | 'connectorCurve'
export type PlaceholderTool = 'table' | 'brush'
export type PanTool = 'hand'
export type BoardTool = 'select' | 'text' | 'sticky' | 'hand' | 'table' | 'brush' | 'connector' | ConnectorTool | BoardShapeKind

/** Whether a tool draws a connection line (the legacy `connector` is the straight one). */
export function isConnectorTool(tool: BoardTool | string): tool is ConnectorTool {
  return tool === 'connector' || tool === 'connectorPolyline' || tool === 'connectorCurve'
}

/** The route a connection-line tool draws (PRD F-33). */
export function connectorRouteForTool(tool: BoardTool | string): ConnectorRoute {
  if (tool === 'connectorPolyline') return 'polyline'
  if (tool === 'connectorCurve') return 'curve'
  return 'straight'
}

/**
 * The nine note colours (PRD F-6, acceptance AC-11). The first one is the default of a new
 * note. The palette and the canvas both read this list, so the toolbar cannot offer a
 * colour the model does not know about.
 */
export const STICKY_COLORS = ['#FEF1CE', '#F5D1A7', '#DFF5E5', '#CDF7CC', '#C9E8EF', '#D6DCF3', '#D3CCEE', '#F1C5E7', '#F6C8C8']

export const STICKY_COLOR_LABEL: Record<string, string> = {
  '#FEF1CE': '黄色',
  '#F5D1A7': '橙色',
  '#DFF5E5': '浅绿',
  '#CDF7CC': '绿色',
  '#C9E8EF': '青色',
  '#D6DCF3': '蓝色',
  '#D3CCEE': '紫色',
  '#F1C5E7': '粉色',
  '#F6C8C8': '红色',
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

/** The 25 panel shapes (F-30 order) plus the old straight-line tool (`line`). */
export const SHAPE_KINDS: BoardShapeKind[] = [...SHAPE_IDS, 'line']

export const SHAPE_LABEL: Record<BoardShapeKind, string> = Object.fromEntries([
  ...SHAPE_DEFINITIONS.map((def) => [def.id, def.name]),
  ['line', '直线'],
]) as Record<BoardShapeKind, string>

/** The keyboard shortcut of every shape (PRD F-4/F-30). The line has none. */
export const SHAPE_SHORTCUT: Partial<Record<BoardShapeKind, string>> = Object.fromEntries(
  SHAPE_DEFINITIONS.filter((def) => def.shortcut).map((def) => [def.id, def.shortcut!.toLowerCase()]),
)

const DEFAULT_STROKE = '#000000'

export interface ShapeDefaults {
  width: number
  height: number
  fill: string
  stroke: string
  strokeWidth: number
  radius: number
}

export const SHAPE_DEFAULTS: Record<BoardShapeKind, ShapeDefaults> = Object.fromEntries([
  ...SHAPE_DEFINITIONS.map((def) => [def.id, {
    width: def.width,
    height: def.height,
    fill: def.fill,
    stroke: def.stroke,
    strokeWidth: def.strokeWidth,
    radius: def.id === 'roundRect' ? 12 : 0,
  }]),
  ['line', { width: 200, height: 0, fill: 'transparent', stroke: DEFAULT_STROKE, strokeWidth: 2, radius: 0 }],
]) as Record<BoardShapeKind, ShapeDefaults>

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
      // A note starts with an automatic font size (PRD F-41): `fontSize` stays unset until
      // a size is chosen from the menu.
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
/** The four connection points of an object, at the midpoints of its box sides (PRD F-38). */
export type ConnectorPort = 'top' | 'right' | 'bottom' | 'left'

export const CONNECTOR_PORTS: ConnectorPort[] = ['top', 'right', 'bottom', 'left']

export function isConnectorPort(value: unknown): value is ConnectorPort {
  return value === 'top' || value === 'right' || value === 'bottom' || value === 'left'
}

/** The connection point on the opposite side (used by quick create). */
export function oppositeConnectorPort(port: ConnectorPort): ConnectorPort {
  if (port === 'top') return 'bottom'
  if (port === 'bottom') return 'top'
  if (port === 'left') return 'right'
  return 'left'
}

export interface ConnectorData {
  from: Point
  to: Point
  fromNodeId: number | null
  toNodeId: number | null
  fromAnchor?: ConnectorAnchor
  toAnchor?: ConnectorAnchor
  /** Explicit connection point of an attached end (PRD F-38). */
  fromPort?: ConnectorPort | null
  toPort?: ConnectorPort | null
  /**
   * The outward world direction of the port at the time the end was attached / the object
   * changed. Derived from the port and the object's rotation, kept on the row so the canvas,
   * the front-end export and the Java export route from the port without the target object.
   */
  fromPortDir?: Point | null
  toPortDir?: Point | null
  bend?: Point
  label?: string
}

export const CONNECTOR_DEFAULTS = {
  stroke: '#5f6b7a',
  strokeWidth: 2,
  lineShape: 'straight' as ConnectorRoute,
  lineStyle: 'solid' as ConnectorLineStyle,
  startCap: 'none' as ConnectorCap,
  endCap: 'filledArrow' as ConnectorCap,
}

/** The seven cap styles in the order of the Feishu start/end popovers (PRD F-35). */
export const CONNECTOR_CAPS: { id: ConnectorCap; label: string }[] = [
  { id: 'none', label: '无' },
  { id: 'arrow', label: '箭头' },
  { id: 'filledArrow', label: '实心箭头' },
  { id: 'hollowTriangle', label: '空心三角箭头' },
  { id: 'diamond', label: '菱形' },
  { id: 'hollowCircle', label: '空心圆点' },
  { id: 'filledCircle', label: '实心圆点' },
]

const CAP_IDS = new Set<string>(CONNECTOR_CAPS.map((item) => item.id))
export function isConnectorCap(value: unknown): value is ConnectorCap {
  return typeof value === 'string' && CAP_IDS.has(value)
}
export function connectorCapLabel(cap: ConnectorCap): string {
  return CONNECTOR_CAPS.find((item) => item.id === cap)?.label ?? cap
}

/** The start and end caps of a connector, reading new keys and the legacy arrow field. */
export function connectorCaps(node: { style?: BoardStyle }): { start: ConnectorCap; end: ConnectorCap } {
  const style = node.style ?? {}
  const legacy = style.arrow === 'none'
    ? { start: 'none' as ConnectorCap, end: 'none' as ConnectorCap }
    : style.arrow === 'both'
      ? { start: 'filledArrow' as ConnectorCap, end: 'filledArrow' as ConnectorCap }
      : { start: 'none' as ConnectorCap, end: 'filledArrow' as ConnectorCap }
  return {
    start: isConnectorCap(style.startCap) ? style.startCap : legacy.start,
    end: isConnectorCap(style.endCap) ? style.endCap : legacy.end,
  }
}

/**
 * The legacy three-value arrow of a connector: for old rows the stored value, for new rows
 * derived from the caps (both, end, or none).
 */
export function connectorArrow(node: { style?: BoardStyle }): ConnectorArrow {
  const style = node.style ?? {}
  if (style.startCap === undefined && style.endCap === undefined) {
    if (style.arrow === 'none' || style.arrow === 'both') return style.arrow
    return 'end'
  }
  const caps = connectorCaps(node)
  if (caps.start !== 'none' && caps.end !== 'none') return 'both'
  if (caps.end !== 'none') return 'end'
  if (caps.start !== 'none') return 'both'
  return 'none'
}

/** The route of a connection line; the old `elbow` is read as the smooth `polyline`. */
export function connectorLineShape(node: { style?: BoardStyle }): ConnectorRoute {
  const value = node.style?.lineShape
  if (value === 'elbow') return 'polyline'
  if (value === 'polyline' || value === 'rightAngle' || value === 'straight' || value === 'curve') return value
  return 'straight'
}

/** The line style of a connection line; old `dash: true` is read as `dashed`. */
export function connectorLineStyle(node: { style?: BoardStyle }): ConnectorLineStyle {
  const value = node.style?.lineStyle
  if (value === 'solid' || value === 'dashed' || value === 'dotted') return value
  return node.style?.dash === true ? 'dashed' : 'solid'
}

/** Whether a connection line is drawn dashed (kept for old callers). */
export function connectorDash(node: { style?: BoardStyle }): boolean {
  return connectorLineStyle(node) !== 'solid'
}

export const CONNECTOR_DASH_PATTERN = [8, 6]
export const CONNECTOR_DOT_PATTERN = [2, 4]
/** The dash array of a connection line on the canvas/front export (empty for solid). */
export function connectorDashArray(node: { style?: BoardStyle }): number[] {
  const style = connectorLineStyle(node)
  if (style === 'dashed') return [...CONNECTOR_DASH_PATTERN]
  if (style === 'dotted') return [...CONNECTOR_DOT_PATTERN]
  return []
}

/**
 * The corner of a polyline: the line leaves the start horizontally (or vertically)
 * and turns towards the end in the middle of the way.
 */
export function connectorAutoBend(from: Point, to: Point): Point {
  const dx = Math.abs(to.x - from.x)
  const dy = Math.abs(to.y - from.y)
  if (dx >= dy) return { x: (from.x + to.x) / 2, y: from.y }
  return { x: from.x, y: (from.y + to.y) / 2 }
}

/** The bend of a polyline: the one the user moved, or the automatic one. */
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

/** How many points the smooth bend of a polyline is drawn with (old `elbow`). */
export const CONNECTOR_CURVE_STEPS = 24
/** How many points a cubic Bézier curve route is sampled with. */
export const CONNECTOR_BEZIER_STEPS = 32

/**
 * The points of the smooth bend of a polyline: a quadratic curve from the start to the
 * end with the bend as its control point.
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

/** The two control points of the cubic Bézier route (PRD A-2). */
export function connectorCurveControls(from: Point, to: Point, bend: Point): { c1: Point; c2: Point } {
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
  if (horizontal) return { c1: { x: bend.x, y: from.y }, c2: { x: bend.x, y: to.y } }
  return { c1: { x: from.x, y: bend.y }, c2: { x: to.x, y: bend.y } }
}

/** Sample a cubic Bézier curve. */
export function connectorCubicPoints(from: Point, c1: Point, c2: Point, to: Point, steps = CONNECTOR_BEZIER_STEPS): Point[] {
  const points: Point[] = []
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
export function connectorRightAnglePoints(from: Point, to: Point, bend: Point): Point[] {
  const points: Point[] = [{ ...from }]
  const push = (point: Point) => {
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

function directionOrNull(value: Point | null | undefined): Point | null {
  if (!value) return null
  const norm = Math.hypot(value.x, value.y)
  if (!Number.isFinite(norm) || norm < 1e-9) return null
  return { x: value.x / norm, y: value.y / norm }
}

function simplifyPortRoute(points: Point[]): Point[] {
  const out: Point[] = []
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
 * only: no global obstacle avoidance (out of scope for this round).
 */
export function connectorPortOrthogonalPoints(
  from: Point,
  to: Point,
  fromDir: Point | null | undefined,
  toDir: Point | null | undefined,
): Point[] {
  const chord = Math.hypot(to.x - from.x, to.y - from.y)
  const fallback = chord > 1e-9 ? { x: (to.x - from.x) / chord, y: (to.y - from.y) / chord } : { x: 1, y: 0 }
  const f = directionOrNull(fromDir) ?? fallback
  const t = directionOrNull(toDir) ?? fallback
  const stub = chord > 1e-6 ? Math.min(CONNECTOR_PORT_STUB, chord / 2) : 0
  const p1 = { x: from.x + f.x * stub, y: from.y + f.y * stub }
  const p2 = { x: to.x + t.x * stub, y: to.y + t.y * stub }
  const route: Point[] = [{ x: from.x, y: from.y }]
  const add = (point: Point) => {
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
  points: Point[],
  radius = CONNECTOR_PORT_ROUND_RADIUS,
  steps = CONNECTOR_PORT_ROUND_STEPS,
): Point[] {
  if (points.length <= 2) return points.map((point) => ({ ...point }))
  const result: Point[] = [{ ...points[0] }]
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
  route: ConnectorRoute,
  from: Point,
  to: Point,
  fromDir: Point | null | undefined,
  toDir: Point | null | undefined,
): Point[] {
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

/** The route points of a connection line, by route kind. */
export function connectorRoutePoints(
  route: ConnectorRoute,
  from: Point,
  to: Point,
  bend?: Point,
  directions?: { from?: Point | null; to?: Point | null },
): Point[] {
  if (route === 'straight') return [from, to]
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

/** The port stored on one end of a connection line, or null when it has none. */
export function connectorPortOf(node: { data?: Record<string, unknown> }, end: 'from' | 'to'): ConnectorPort | null {
  const value = node.data?.[`${end}Port`]
  return isConnectorPort(value) ? value : null
}

/** The outward direction stored for one end's port, or null when the end has none. */
export function connectorPortDirectionOf(node: { data?: Record<string, unknown> }, end: 'from' | 'to'): Point | null {
  const raw = node.data?.[`${end}PortDir`]
  if (raw && typeof raw === 'object') {
    const value = raw as { x?: unknown; y?: unknown }
    const dir = directionOrNull({ x: Number(value.x), y: Number(value.y) })
    if (dir) return dir
  }
  const port = connectorPortOf(node, end)
  return port ? connectorPortDirection(port, 0) : null
}

/** The points of a connection line (PRD F-34 four routes, F-38 port routing). */
export function connectorPath(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): Point[] {
  const { from, to } = connectorEnds(node)
  const route = connectorLineShape(node)
  return connectorRoutePoints(route, from, to, connectorBend(node, from, to), {
    from: connectorPortDirectionOf(node, 'from'),
    to: connectorPortDirectionOf(node, 'to'),
  })
}

/** The box that holds every point of a connection line. */
export function connectorPathBox(path: Point[]): BoardRect {
  const xs = path.map((point) => point.x)
  const ys = path.map((point) => point.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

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

/** Sizes shared by the canvas, the front-end export and the Java export for the caps. */
export const CAP_OPEN_ARROW_LENGTH = 10
export const CAP_OPEN_ARROW_WIDTH = 8
export const CAP_DIAMOND_LENGTH = 12
export const CAP_DIAMOND_WIDTH = 8
export const CAP_CIRCLE_RADIUS = 4.5
export const CAP_CIRCLE_SEGMENTS = 20

export interface ConnectorCapPath {
  points: Point[]
  closed: boolean
  /** `color` uses the line colour, `white` the white hollow interior, `none` no fill. */
  fill: 'color' | 'white' | 'none'
  stroke: boolean
}

/** One end cap drawn in absolute coordinates. */
export interface ConnectorCapShape {
  cap: ConnectorCap
  end: 'from' | 'to'
  tip: Point
  direction: Point
  /** How much of the line is left out under this cap (0 when the line reaches the tip). */
  lineCut: number
  paths: ConnectorCapPath[]
}

/** The geometry of one cap style at a tip, pointing along `direction`. */
export function connectorCapGeometry(
  cap: ConnectorCap,
  end: 'from' | 'to',
  tip: Point,
  direction: Point,
): ConnectorCapShape {
  const norm = Math.hypot(direction.x, direction.y) || 1
  const ux = direction.x / norm
  const uy = direction.y / norm
  const px = -uy
  const py = ux
  const back = (distance: number, side = 0) => ({
    x: tip.x - ux * distance + px * side,
    y: tip.y - uy * distance + py * side,
  })
  if (cap === 'none') return { cap, end, tip: { ...tip }, direction: { x: ux, y: uy }, lineCut: 0, paths: [] }
  if (cap === 'arrow') {
    const half = CAP_OPEN_ARROW_WIDTH / 2
    return {
      cap, end, tip: { ...tip }, direction: { x: ux, y: uy }, lineCut: 0,
      paths: [{ points: [back(CAP_OPEN_ARROW_LENGTH, half), { ...tip }, back(CAP_OPEN_ARROW_LENGTH, -half)], closed: false, fill: 'none', stroke: true }],
    }
  }
  if (cap === 'filledArrow' || cap === 'hollowTriangle') {
    const half = ARROW_WIDTH / 2
    return {
      cap, end, tip: { ...tip }, direction: { x: ux, y: uy }, lineCut: ARROW_LENGTH,
      paths: [{ points: [{ ...tip }, back(ARROW_LENGTH, half), back(ARROW_LENGTH, -half)], closed: true, fill: cap === 'filledArrow' ? 'color' : 'white', stroke: cap === 'hollowTriangle' }],
    }
  }
  if (cap === 'diamond') {
    const half = CAP_DIAMOND_WIDTH / 2
    return {
      cap, end, tip: { ...tip }, direction: { x: ux, y: uy }, lineCut: CAP_DIAMOND_LENGTH,
      paths: [{ points: [{ ...tip }, back(CAP_DIAMOND_LENGTH / 2, half), back(CAP_DIAMOND_LENGTH, 0), back(CAP_DIAMOND_LENGTH / 2, -half)], closed: true, fill: 'color', stroke: false }],
    }
  }
  // hollowCircle / filledCircle: a circle centred on the endpoint tip.
  const points: Point[] = []
  for (let index = 0; index < CAP_CIRCLE_SEGMENTS; index += 1) {
    const angle = (index / CAP_CIRCLE_SEGMENTS) * Math.PI * 2
    points.push({ x: tip.x + Math.cos(angle) * CAP_CIRCLE_RADIUS, y: tip.y + Math.sin(angle) * CAP_CIRCLE_RADIUS })
  }
  const hollow = cap === 'hollowCircle'
  return {
    cap, end, tip: { ...tip }, direction: { x: ux, y: uy }, lineCut: CAP_CIRCLE_RADIUS,
    paths: [{ points, closed: true, fill: hollow ? 'white' : 'color', stroke: hollow }],
  }
}

/** One arrowhead record kept for the old geometry callers/tests. */
export interface ConnectorHead {
  end: 'from' | 'to'
  tip: Point
  base: Point
  direction: Point
}

/** Everything needed to draw a connection line: origin, stroke, caps and old heads. */
export interface ConnectorGeometry {
  origin: Point
  stroke: Point[]
  heads: ConnectorHead[]
  caps: ConnectorCapShape[]
}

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

/** The point at the middle of the path by its arc length (the label anchor). */
export function connectorMidpoint(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): Point {
  const path = connectorPath(node)
  if (!path.length) return { x: node.x, y: node.y }
  const total = pathLength(path)
  return pointAtArc(path, total / 2).point
}

/** The centre line as drawn? Kept for old callers; returns nothing but documents the name. */
/** A point as a unit vector; a point without length points to the right. */
function unitVector(vector: Point): Point {
  const norm = Math.hypot(vector.x, vector.y)
  if (!norm) return { x: 1, y: 0 }
  return { x: vector.x / norm, y: vector.y / norm }
}

function samePoint(a: Point, b: Point): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < 1e-6
}

/** The direction of the line at one of its ends (pointing outward from the path). */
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

/** The caps of a connector placed on its path. */
export function connectorCapShapes(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): ConnectorCapShape[] {
  const path = connectorPath(node)
  const caps = connectorCaps(node)
  const shapes: ConnectorCapShape[] = []
  if (caps.start !== 'none') {
    shapes.push(connectorCapGeometry(caps.start, 'from', path[0], unitVector(connectorEndDirection(path, 'from'))))
  }
  if (caps.end !== 'none') {
    shapes.push(connectorCapGeometry(caps.end, 'to', path[path.length - 1], unitVector(connectorEndDirection(path, 'to'))))
  }
  return shapes
}

/**
 * The geometry of a connection line: the group origin, the line itself, the caps and the
 * legacy arrow head records.
 */
export function connectorGeometry(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): ConnectorGeometry {
  const path = connectorPath(node)
  const box = connectorPathBox(path)
  const origin = { x: box.x, y: box.y }
  const caps = connectorCapShapes(node)
  const heads: ConnectorHead[] = caps
    .filter((shape) => shape.cap !== 'none')
    .map((shape) => ({
      end: shape.end,
      tip: shape.tip,
      direction: shape.direction,
      base: {
        x: shape.tip.x - shape.direction.x * shape.lineCut,
        y: shape.tip.y - shape.direction.y * shape.lineCut,
      },
    }))
  const fromCap = caps.find((shape) => shape.end === 'from')
  const toCap = caps.find((shape) => shape.end === 'to')
  const fromCut = fromCap?.lineCut ?? 0
  const toCut = toCap?.lineCut ?? 0
  const total = pathLength(path)
  const stroke: Point[] = []
  if (fromCut + toCut >= total) {
    for (const point of path) stroke.push({ ...point })
  } else {
    let first = 0
    let last = path.length - 1
    if (fromCut > 0) {
      const cut = pointAtArc(path, fromCut)
      const base = { x: fromCap!.tip.x - fromCap!.direction.x * fromCut, y: fromCap!.tip.y - fromCap!.direction.y * fromCut }
      stroke.push(base)
      if (!samePoint(base, cut.point)) stroke.push(cut.point)
      first = cut.index
    }
    if (toCut > 0) last = pointAtArc(path, total - toCut).index
    for (let index = first; index < last; index += 1) stroke.push({ ...path[index] })
    if (toCut > 0) {
      const cut = pointAtArc(path, total - toCut)
      const base = { x: toCap!.tip.x - toCap!.direction.x * toCut, y: toCap!.tip.y - toCap!.direction.y * toCut }
      stroke.push(cut.point)
      if (!samePoint(cut.point, base)) stroke.push(base)
    } else {
      stroke.push({ ...path[path.length - 1] })
    }
  }
  return { origin, stroke, heads, caps }
}

/** The line as it is drawn: the part under a cap is left out, so the cap is not covered. */
export function connectorStrokePath(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): Point[] {
  return connectorGeometry(node).stroke
}

// ---------------------------------------------------------------------------------------
// Connector label (PRD F-37)
// ---------------------------------------------------------------------------------------
export const CONNECTOR_LABEL_FONT_SIZES = [12, 14, 18, 24, 36, 48, 72, 96]
export const CONNECTOR_LABEL_LINE_HEIGHT = 1.4
export const CONNECTOR_LABEL_PADDING_X = 6
export const CONNECTOR_LABEL_PADDING_Y = 3

export function connectorLabelText(node: { data?: Record<string, unknown> }): string {
  const value = node.data?.label
  return typeof value === 'string' ? value : ''
}

export interface ConnectorLabelStyle {
  color: string
  fontSize: number
  bold: boolean
  align: BoardTextAlign
}

export function connectorLabelStyle(node: { style?: BoardStyle }): ConnectorLabelStyle {
  const style = node.style ?? {}
  const size = Number(style.labelFontSize)
  return {
    color: typeof style.labelColor === 'string' && style.labelColor ? style.labelColor : '#1f2329',
    fontSize: Number.isFinite(size) && size > 0 ? size : 12,
    bold: style.labelBold === true,
    align: style.labelAlign === 'left' || style.labelAlign === 'right' ? style.labelAlign : 'center',
  }
}

/** Deterministic text width estimate shared by the canvas, front export and Java export. */
export function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  let units = 0
  for (const character of Array.from(text)) {
    const code = character.codePointAt(0) ?? 0
    if (code === 32) units += 0.35
    else if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xff00 && code <= 0xffef) || (code >= 0x3000 && code <= 0x303f)) units += 1
    else if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) units += 0.62
    else units += 0.5
  }
  return units * fontSize * (bold ? 1.05 : 1)
}

export interface ConnectorLabelLayout {
  text: string
  lines: string[]
  midpoint: Point
  color: string
  fontSize: number
  bold: boolean
  align: BoardTextAlign
  lineHeight: number
  paddingX: number
  paddingY: number
  width: number
  height: number
  box: BoardRect
}

/** The label layout in world coordinates, or null when the label is empty. */
export function connectorLabelLayout(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): ConnectorLabelLayout | null {
  const text = connectorLabelText(node)
  if (!text.trim()) return null
  const style = connectorLabelStyle(node)
  const lines = text.split('\n')
  const lineHeight = style.fontSize * CONNECTOR_LABEL_LINE_HEIGHT
  const textWidth = Math.max(1, ...lines.map((line) => estimateTextWidth(line, style.fontSize, style.bold)))
  const width = textWidth + CONNECTOR_LABEL_PADDING_X * 2
  const height = lines.length * lineHeight + CONNECTOR_LABEL_PADDING_Y * 2
  const midpoint = connectorMidpoint(node)
  return {
    text, lines, midpoint, ...style, lineHeight,
    paddingX: CONNECTOR_LABEL_PADDING_X,
    paddingY: CONNECTOR_LABEL_PADDING_Y,
    width, height,
    box: { x: midpoint.x - width / 2, y: midpoint.y - height / 2, width, height },
  }
}

/** The visual bounds of a connector: path, caps and the label box (used for export bounds). */
export function connectorVisualBounds(node: BoardBox & { style?: BoardStyle; data?: Record<string, unknown> }): BoardRect {
  const path = connectorPath(node)
  const boxes: BoardRect[] = [connectorPathBox(path)]
  for (const cap of connectorCapShapes(node)) {
    for (const shape of cap.paths) {
      if (shape.points.length) boxes.push(connectorPathBox(shape.points))
    }
  }
  const label = connectorLabelLayout(node)
  if (label) boxes.push(label.box)
  const left = Math.min(...boxes.map((box) => box.x))
  const top = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const bottom = Math.max(...boxes.map((box) => box.y + box.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function createConnectorNode(
  from: Point,
  to: Point,
  zIndex: number,
  options: { lineShape?: ConnectorRoute; style?: Partial<BoardStyle> } = {},
): BoardNode {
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
      lineShape: options.lineShape ?? 'straight',
      lineStyle: 'solid',
      startCap: 'none',
      endCap: 'filledArrow',
      ...options.style,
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

/** The normalised anchor of a connection point on its object (the midpoint of that side). */
export function connectorPortAnchor(port: ConnectorPort): ConnectorAnchor {
  if (port === 'top') return { u: 0.5, v: 0 }
  if (port === 'right') return { u: 1, v: 0.5 }
  if (port === 'bottom') return { u: 0.5, v: 1 }
  return { u: 0, v: 0.5 }
}

/** The outward unit normal of a port in world coordinates, for the object's rotation. */
export function connectorPortDirection(port: ConnectorPort, rotation = 0): Point {
  const local = port === 'top' ? { x: 0, y: -1 }
    : port === 'right' ? { x: 1, y: 0 }
      : port === 'bottom' ? { x: 0, y: 1 }
        : { x: -1, y: 0 }
  if (!rotation) return local
  return rotatePoint(local, { x: 0, y: 0 }, rotation)
}

/** The world point of a connection point on an object (rotation applied). */
export function portPointOn(target: AnchorTarget, port: ConnectorPort): Point {
  return anchorPointOn(target, connectorPortAnchor(port))
}

/** The four connection points of an object, in world coordinates. */
export function connectorPortPoints(target: AnchorTarget): { port: ConnectorPort; point: Point }[] {
  return CONNECTOR_PORTS.map((port) => ({ port, point: portPointOn(target, port) }))
}

/** The connection point of an object closest to a world point. */
export function nearestPortToPoint(target: AnchorTarget, point: Point): ConnectorPort {
  let best: ConnectorPort = 'right'
  let bestDistance = Infinity
  for (const port of CONNECTOR_PORTS) {
    const at = portPointOn(target, port)
    const distance = Math.hypot(at.x - point.x, at.y - point.y)
    if (distance < bestDistance) {
      bestDistance = distance
      best = port
    }
  }
  return best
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
  return outline?.type === 'shape' && !!outline.subtype && outline.subtype !== 'rect'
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
  if (outline.subtype) {
    const hit = shapeEdgeIntersection(outline.subtype, box, from, toward)
    if (hit) return hit
  }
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

/** Whether a colour value stands for "no colour" (the「无」swatch). */
export function isNoColor(value: unknown): boolean {
  if (value == null) return true
  const text = String(value).trim().toLowerCase()
  return !text || text === 'none' || text === 'transparent'
}

/** A colour with an alpha factor (0..1), as a CSS colour both Konva and the DOM accept. */
export function colorWithAlpha(color: string | undefined | null, opacity = 1): string {
  const raw = String(color ?? '').trim()
  if (!raw) return 'transparent'
  const alpha = Math.max(0, Math.min(1, Number.isFinite(opacity) ? opacity : 1))
  if (alpha >= 1) return raw
  if (alpha <= 0) return 'transparent'
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw)
  if (!match) return raw
  const hex = match[1].length === 3 ? match[1].split('').map((c) => c + c).join('') : match[1]
  const r = parseInt(hex.slice(0, 2), 16)
  const g = parseInt(hex.slice(2, 4), 16)
  const b = parseInt(hex.slice(4, 6), 16)
  return `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 1000) / 1000})`
}

/** The border line style of a shape / note (PRD F-24); an absent or transparent stroke is `none`. */
export function nodeStrokeStyle(node: { style?: BoardStyle }): BoardStrokeStyle {
  const style = node.style ?? {}
  const raw = style.strokeStyle
  if (raw === 'none') return 'none'
  if (isNoColor(style.stroke)) return 'none'
  if (raw === 'dashed' || raw === 'dotted') return raw
  return 'solid'
}

/** The dash pattern of a shape / note border, or undefined for a solid / absent line. */
export function nodeStrokeDashArray(node: { style?: BoardStyle }): number[] | undefined {
  const kind = nodeStrokeStyle(node)
  if (kind === 'dashed') return [8, 6]
  if (kind === 'dotted') return [2, 4]
  return undefined
}

/** Whether the node draws a stroke at all. */
export function nodeHasStroke(node: { style?: BoardStyle }): boolean {
  return nodeStrokeStyle(node) !== 'none'
}

/** Whether the whole text has a deleted line (legacy key `strike` is read too). */
export function nodeTextStrikethrough(style: BoardStyle | undefined): boolean {
  return style?.strikethrough === true || style?.strike === true
}

/** The background colour of the whole text, or null when there is none. */
export function nodeTextBackground(node: { style?: BoardStyle }): string | null {
  const value = node.style?.textBackground
  return isNoColor(value) ? null : String(value)
}

/** The opacity of the text colour (PRD F-24), defaulting to 1. */
export function nodeTextColorOpacity(node: { style?: BoardStyle }): number {
  const value = Number(node.style?.textColorOpacity)
  return Number.isFinite(value) && value > 0 ? Math.max(0, Math.min(1, value)) : 1
}

/** The Konva / CSS text decoration of a node's text. */
export function nodeTextDecoration(node: { style?: BoardStyle }): string | undefined {
  const parts: string[] = []
  if (node.style?.underline === true) parts.push('underline')
  if (nodeTextStrikethrough(node.style)) parts.push('line-through')
  return parts.length ? parts.join(' ') : undefined
}

/** The font size an automatic note uses: scales with its box from the 170×150 default (14). */
export function stickyAutoFontSize(node: Pick<BoardNode, 'width' | 'height'>): number {
  const width = Number.isFinite(node.width) && node.width > 0 ? node.width : STICKY_DEFAULTS.width
  const height = Number.isFinite(node.height) && node.height > 0 ? node.height : STICKY_DEFAULTS.height
  const factor = Math.min(width / STICKY_DEFAULTS.width, height / STICKY_DEFAULTS.height)
  return Math.max(8, Math.round(STICKY_DEFAULTS.fontSize * factor * 100) / 100)
}

/** True when the note shows 「自动」 rather than a chosen size (PRD F-41). */
export function isStickyAutoFont(node: BoardNode): boolean {
  if (node.type !== 'sticky') return false
  const size = Number(node.style?.fontSize)
  return !(Number.isFinite(size) && size > 0)
}

/** The font size a node renders its text with. */
export function nodeFontSize(node: BoardNode): number {
  const size = Number(node.style.fontSize)
  if (Number.isFinite(size) && size > 0) return size
  if (node.type === 'sticky') return stickyAutoFontSize(node)
  return 14
}

/** The inner box the text of a node is drawn in, in the node's local coordinates. */
export function nodeTextContentBox(node: BoardNode): BoardRect {
  const pad = nodeTextPadding(node)
  if (node.type === 'shape' || node.type === 'sticky') {
    return { x: pad, y: pad, width: Math.max(1, node.width - pad * 2), height: Math.max(1, node.height - pad * 2) }
  }
  return { x: 0, y: 0, width: Math.max(1, node.width), height: Math.max(1, node.height) }
}

/** How many lines `text` needs at `fontSize` inside `maxWidth` (same estimate the exports use). */
export function estimateWrappedLineCount(text: string, fontSize: number, maxWidth: number, bold = false): number {
  if (!text) return 1
  const limit = Math.max(10, maxWidth)
  let lines = 0
  for (const paragraph of text.split('\n')) {
    if (!paragraph) { lines += 1; continue }
    let current = 0
    let count = 1
    for (const character of Array.from(paragraph)) {
      const width = estimateTextWidth(character, fontSize, bold)
      if (current > 0 && current + width > limit) { count += 1; current = width } else current += width
    }
    lines += count
  }
  return Math.max(1, lines)
}

/** The height a text box needs at a given font size (PRD F-25: height follows the size). */
export function textBoxHeightFor(text: string, fontSize: number, width: number, bold = false): number {
  const lines = estimateWrappedLineCount(text, fontSize, width, bold)
  return Math.max(1, Math.round(lines * fontSize * TEXT_LINE_HEIGHT))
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

/** The padding between the border and the text: shapes (per shape), notes; text boxes none. */
export function nodeTextPadding(node: BoardNode): number {
  if (node.type === 'shape') return shapeDef(node.subtype).textPadding
  return node.type === 'sticky' ? TEXT_PADDING : 0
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
