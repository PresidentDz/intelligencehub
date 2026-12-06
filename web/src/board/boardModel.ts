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

export interface BoardStyle {
  fill?: string
  stroke?: string
  strokeWidth?: number
  opacity?: number
  fontSize?: number
  textAlign?: BoardTextAlign
  bold?: boolean
  color?: string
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

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

/** The tool the toolbar armed; `select` is the default. */
export type BoardTool = 'select' | 'text' | BoardShapeKind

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
  }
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
 * Turns a point of the canvas into the frame of an object. The frame of an object has its
 * origin in the top-left corner of its unrotated box, which is the frame the resize handles
 * work in (PRD F-8).
 */
export function worldToLocal(point: Point, box: BoardBox, rotation: number): Point {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const rotated = rotatePoint(point, center, -rotation)
  return {
    x: rotated.x - center.x + box.width / 2,
    y: rotated.y - center.y + box.height / 2,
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
  const left = box.x
  const top = box.y
  const right = box.x + box.width
  const bottom = box.y + box.height
  let newLeft = left
  let newTop = top
  let newRight = right
  let newBottom = bottom

  // The pointer is given in the frame of the object, so it has to be moved into the
  // frame of the canvas before it is compared with the edges of the object.
  const pointerX = local.x + left
  const pointerY = local.y + top
  if (handle.includes('w')) newLeft = Math.min(pointerX, right - MIN)
  if (handle.includes('e')) newRight = Math.max(pointerX, left + MIN)
  if (handle.includes('n')) newTop = Math.min(pointerY, bottom - MIN)
  if (handle.includes('s')) newBottom = Math.max(pointerY, top + MIN)

  let width = newRight - newLeft
  let height = newBottom - newTop

  if (keepRatio && box.width > 0 && box.height > 0) {
    const ratio = box.width / box.height
    if (handle === 'n' || handle === 's') {
      width = height * ratio
      if (handle === 'n') newLeft = newRight - width
    } else if (handle === 'e' || handle === 'w') {
      height = width / ratio
      if (handle === 'w') newLeft = newRight - width
    } else {
      const scale = Math.max(width / box.width, height / box.height)
      width = box.width * scale
      height = box.height * scale
      if (handle.includes('w')) newLeft = newRight - width
      if (handle.includes('n')) newTop = newBottom - height
    }
  }

  return { x: newLeft, y: newTop, width, height }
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

/** The colour a node renders its text with. */
export function nodeTextColor(node: BoardNode): string {
  return node.style.color || '#1f2329'
}

/** The horizontal alignment of the text inside a node. */
export function nodeTextAlign(node: BoardNode): BoardTextAlign {
  const align = node.style.textAlign
  return align === 'left' || align === 'right' ? align : 'center'
}

/**
 * The wire shape of a canvas object: the same fields as `board_nodes`, without the
 * client-only ids.
 */
export function nodeToPayload(node: BoardNode): Record<string, unknown> {
  return {
    id: node.tempId ?? undefined,
    parentId: null,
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
  }
}
