/**
 * The table object (PRD §4.8, F-52..F-57).
 *
 * A table is one canvas object (`type: 'table'`) whose type-private data lives in `data`:
 *
 * - `cols` / `rows`: the grid size, 1..100 each.
 * - `colWidths` / `rowHeights`: positive weights summing to 1, so resizing the object scales
 *   every column and row in proportion.
 * - `cells`: text per cell, keyed `"r:c"` (the right place for an `updateData` merge).
 * - `merges`: `{ r, c, rowSpan, colSpan }` in row-major order; `cells` names a merged cell by
 *   its top-left key, covered cells stay empty.
 * - `cellStyles`: per-cell style overrides, keyed like `cells`.
 * - `baseWidth` / `baseHeight`: the box the text was laid out for; resizing the table scales
 *   the text by `min(width / baseWidth, height / baseHeight)`.
 *
 * Every geometry / style rule the canvas, the front-end export and the Java export share is
 * computed here as plain data: `tableRenderModel` is consumed by `BoardStage.vue` and
 * `BoardExport.ts`, and mirrors the formulas of `BoardExportController.java`.
 */
import {
  BOARD_FONT_FAMILY,
  estimateWrappedLineCount,
  isNoColor,
  newLocalId,
  newTempId,
  rotatePoint,
  type BoardNode,
  type BoardStyle,
  type BoardTextAlign,
  type Point,
} from './boardModel'

export const TABLE_MIN_WIDTH = 240
export const TABLE_MIN_HEIGHT = 120
export const TABLE_DEFAULT_COLS = 3
export const TABLE_DEFAULT_ROWS = 4
export const TABLE_DEFAULT_WIDTH = 420
export const TABLE_DEFAULT_HEIGHT = 240
export const TABLE_MAX_COLS = 100
export const TABLE_MAX_ROWS = 100
export const TABLE_MAX_CELL_LENGTH = 1500
export const TABLE_CELL_PADDING = 8
export const TABLE_LINE_HEIGHT = 1.5
/**
 * Safety factors of the row-height fit: the canvas font (`BOARD_FONT_FAMILY`), its front-end
 * export and the Java export measure glyphs slightly differently, so the estimate wraps on a
 * narrower width and keeps a couple of pixels of slack. A cell therefore never silently loses
 * a line in Konva when the three ends disagree on the last character of a line.
 */
export const TABLE_FIT_WIDTH_SAFETY = 0.9
export const TABLE_FIT_HEIGHT_SAFETY = 2
export const TABLE_DEFAULT_FONT_SIZE = 14
export const TABLE_DEFAULT_COLOR = '#1f2329'
export const TABLE_DEFAULT_STROKE = '#DEE0E3'
export const TABLE_DEFAULT_STROKE_WIDTH = 1
export const TABLE_DEFAULT_FILL = '#FFFFFF'
/** The row / column selection dot sits this many screen pixels outside the table edge. */
export const TABLE_HANDLE_OFFSET = 12
/** Radius of a row / column selection dot in screen pixels. */
export const TABLE_HANDLE_RADIUS = 5
/** Hit radius of a row / column selection dot in screen pixels. */
export const TABLE_HANDLE_HIT_RADIUS = 9

export interface TableMerge {
  r: number
  c: number
  rowSpan: number
  colSpan: number
}

export type TableCellStyle = Record<string, unknown>

export interface TableData {
  cols: number
  rows: number
  colWidths: number[]
  rowHeights: number[]
  cells: Record<string, string>
  merges: TableMerge[]
  cellStyles: Record<string, TableCellStyle>
  baseWidth?: number
  baseHeight?: number
}

/** The style keys a single cell accepts (the cell toolbar and font settings). */
export const TABLE_CELL_STYLE_KEYS = [
  'fill', 'color', 'fontSize', 'textAlign', 'bold', 'italic', 'underline', 'strikethrough',
  'textBackground', 'textColorOpacity',
] as const

export interface TableSelection {
  localId: string
  kind: 'cell' | 'row' | 'col'
  r1: number
  c1: number
  r2: number
  c2: number
}

export interface TableCellTarget {
  localId: string
  r: number
  c: number
}

export interface TableLayout {
  data: TableData
  width: number
  height: number
  cols: number
  rows: number
  colX: number[]
  colW: number[]
  rowY: number[]
  rowH: number[]
  /** X of every column edge (length cols + 1). */
  edgeX: number[]
  /** Y of every row edge (length rows + 1). */
  edgeY: number[]
  /** The font scale that follows the box size. */
  textScale: number
  /** The merge that owns each cell, or -1 (flat `r * cols + c` keys). */
  owner: number[]
}

export interface TableResolvedCellStyle {
  fill: string | null
  color: string
  fontSize: number
  textAlign: BoardTextAlign
  bold: boolean
  italic: boolean
  underline: boolean
  strikethrough: boolean
  textBackground: string | null
  textColorOpacity: number
}

export interface TableFillConfig {
  name: string
  x: number
  y: number
  width: number
  height: number
  fill: string
  opacity: number
}

export interface TableLineConfig {
  name: string
  points: number[]
  stroke: string
  strokeWidth: number
  dash?: number[]
  opacity: number
}

export interface TableTextConfig {
  name: string
  key: string
  r: number
  c: number
  x: number
  y: number
  width: number
  height: number
  text: string
  fontSize: number
  fontFamily: string
  fontStyle: string
  lineHeight: number
  fill: string
  align: BoardTextAlign
  verticalAlign: string
  wrap: string
  opacity: number
  decoration?: string
}

export interface TableRenderModel {
  width: number
  height: number
  layout: TableLayout
  fills: TableFillConfig[]
  lines: TableLineConfig[]
  texts: TableTextConfig[]
  /** Whether the table draws any grid line at all. */
  gridVisible: boolean
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function positiveNumber(value: unknown): number | null {
  const number = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value)
  if (!Number.isFinite(rounded)) return min
  return Math.max(min, Math.min(max, rounded))
}

export function tableCellKey(r: number, c: number): string {
  return `${r}:${c}`
}

/** Canonicalizes `"r:c"` and the legacy `"r,c"` cell key; null when it is not a cell key. */
function parseCellKey(raw: string): { r: number; c: number } | null {
  const match = /^\s*(\d+)\s*[:,]\s*(\d+)\s*$/.exec(raw)
  if (!match) return null
  return { r: Number(match[1]), c: Number(match[2]) }
}

function normalizeWeights(raw: unknown, count: number): number[] {
  const values: number[] = []
  const list = Array.isArray(raw) ? raw : []
  for (let index = 0; index < count; index += 1) {
    const value = positiveNumber(list[index])
    values.push(value ?? 1)
  }
  const sum = values.reduce((total, value) => total + value, 0)
  if (!(sum > 0)) return values.map(() => 1 / Math.max(1, count))
  return values.map((value) => value / sum)
}

/** Parses the row list of a legacy 2D `cells` array. */
function cellsFromRows(rows: unknown): { cols: number; rows: number; cells: Record<string, string> } | null {
  if (!Array.isArray(rows)) return null
  const list = rows.filter((row) => Array.isArray(row)) as unknown[][]
  if (!list.length) return null
  let cols = 0
  for (const row of list) cols = Math.max(cols, row.length)
  if (!cols) return null
  const cells: Record<string, string> = {}
  list.forEach((row, r) => {
    row.forEach((value, c) => {
      if (value == null) return
      const text = String(value)
      if (text !== '') cells[tableCellKey(r, c)] = text
    })
  })
  return { cols, rows: list.length, cells }
}

function parseMerges(raw: unknown, cols: number, rows: number): TableMerge[] {
  const list = Array.isArray(raw) ? raw : []
  const covered = new Set<string>()
  const merges: TableMerge[] = []
  for (const entry of list) {
    let r = 0, c = 0, rowSpan = 1, colSpan = 1
    if (Array.isArray(entry) && entry.length >= 4) {
      r = Number(entry[0]); c = Number(entry[1])
      rowSpan = Number(entry[2]); colSpan = Number(entry[3])
    } else if (entry && typeof entry === 'object') {
      const value = entry as Record<string, unknown>
      r = Number(value.r); c = Number(value.c)
      rowSpan = Number(value.rowSpan); colSpan = Number(value.colSpan)
    } else continue
    if (![r, c, rowSpan, colSpan].every((item) => Number.isFinite(item))) continue
    r = Math.floor(r); c = Math.floor(c)
    rowSpan = Math.floor(rowSpan); colSpan = Math.floor(colSpan)
    if (r < 0 || c < 0 || r >= rows || c >= cols) continue
    if (rowSpan < 1 || colSpan < 1) continue
    rowSpan = Math.min(rowSpan, rows - r)
    colSpan = Math.min(colSpan, cols - c)
    if (rowSpan * colSpan <= 1) continue
    let overlaps = false
    for (let rr = r; rr < r + rowSpan && !overlaps; rr += 1) {
      for (let cc = c; cc < c + colSpan; cc += 1) {
        if (covered.has(tableCellKey(rr, cc))) { overlaps = true; break }
      }
    }
    if (overlaps) continue
    for (let rr = r; rr < r + rowSpan; rr += 1) {
      for (let cc = c; cc < c + colSpan; cc += 1) covered.add(tableCellKey(rr, cc))
    }
    merges.push({ r, c, rowSpan, colSpan })
  }
  return merges
}

/**
 * Reads a stored table `data` into the normalized shape every helper works on. Old or partial
 * data (no widths, keys `"r,c"`, a 2D `cells` array, a legacy `fills` map) is accepted.
 */
export function normalizeTableData(raw: unknown, width: number, height: number): TableData {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const fromRows = cellsFromRows(data.cells)
  let cols = clampInt(finiteNumber(data.cols, fromRows?.cols ?? TABLE_DEFAULT_COLS), 1, TABLE_MAX_COLS)
  let rows = clampInt(finiteNumber(data.rows, fromRows?.rows ?? TABLE_DEFAULT_ROWS), 1, TABLE_MAX_ROWS)

  const cells: Record<string, string> = {}
  if (fromRows) {
    for (const [key, text] of Object.entries(fromRows.cells)) {
      const parsed = parseCellKey(key)
      if (parsed && parsed.r < rows && parsed.c < cols) cells[key] = text
    }
  } else if (data.cells && typeof data.cells === 'object' && !Array.isArray(data.cells)) {
    for (const [rawKey, value] of Object.entries(data.cells as Record<string, unknown>)) {
      const parsed = parseCellKey(rawKey)
      if (!parsed || parsed.r >= rows || parsed.c >= cols) continue
      if (value == null) continue
      const text = String(value)
      if (text !== '') cells[tableCellKey(parsed.r, parsed.c)] = text
    }
  }

  const merges = parseMerges(data.merges ?? data.merge, cols, rows)

  const cellStyles: Record<string, TableCellStyle> = {}
  if (data.fills && typeof data.fills === 'object' && !Array.isArray(data.fills)) {
    for (const [rawKey, value] of Object.entries(data.fills as Record<string, unknown>)) {
      const parsed = parseCellKey(rawKey)
      if (!parsed) continue
      if (typeof value !== 'string' || !value) continue
      cellStyles[tableCellKey(parsed.r, parsed.c)] = { fill: value }
    }
  }
  if (data.cellStyles && typeof data.cellStyles === 'object' && !Array.isArray(data.cellStyles)) {
    for (const [rawKey, value] of Object.entries(data.cellStyles as Record<string, unknown>)) {
      const parsed = parseCellKey(rawKey)
      if (!parsed || parsed.r < 0 || parsed.r >= rows || parsed.c < 0 || parsed.c >= cols) continue
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const key = tableCellKey(parsed.r, parsed.c)
      cellStyles[key] = { ...(cellStyles[key] ?? {}), ...(value as TableCellStyle) }
    }
  }

  const baseWidth = positiveNumber(data.baseWidth)
  const baseHeight = positiveNumber(data.baseHeight)
  const result: TableData = {
    cols,
    rows,
    colWidths: normalizeWeights(data.colWidths, cols),
    rowHeights: normalizeWeights(data.rowHeights, rows),
    cells,
    merges,
    cellStyles,
  }
  if (baseWidth != null) result.baseWidth = baseWidth
  if (baseHeight != null) result.baseHeight = baseHeight
  void width
  void height
  return result
}

/** The display name of a table limit message. */
export const TABLE_LIMIT_MESSAGE = `单元格最多 ${TABLE_MAX_CELL_LENGTH} 个字符`

export function createTableData(cols: number, rows: number, width: number, height: number): TableData {
  const safeCols = clampInt(cols, 1, TABLE_MAX_COLS)
  const safeRows = clampInt(rows, 1, TABLE_MAX_ROWS)
  return {
    cols: safeCols,
    rows: safeRows,
    colWidths: new Array(safeCols).fill(1 / safeCols),
    rowHeights: new Array(safeRows).fill(1 / safeRows),
    cells: {},
    merges: [],
    cellStyles: {},
    baseWidth: Math.max(1, width),
    baseHeight: Math.max(1, height),
  }
}

/** The plain data keys an `updateData` op writes (a fresh copy, safe to store). */
export function tableDataPatch(data: TableData): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    cols: data.cols,
    rows: data.rows,
    colWidths: [...data.colWidths],
    rowHeights: [...data.rowHeights],
    cells: { ...data.cells },
    merges: data.merges.map((merge) => ({ ...merge })),
    cellStyles: Object.fromEntries(Object.entries(data.cellStyles).map(([key, value]) => [key, { ...value }])),
  }
  if (data.baseWidth != null) patch.baseWidth = data.baseWidth
  if (data.baseHeight != null) patch.baseHeight = data.baseHeight
  return patch
}

export function cloneTableData(data: TableData): TableData {
  const copy: TableData = {
    cols: data.cols,
    rows: data.rows,
    colWidths: [...data.colWidths],
    rowHeights: [...data.rowHeights],
    cells: { ...data.cells },
    merges: data.merges.map((merge) => ({ ...merge })),
    cellStyles: Object.fromEntries(Object.entries(data.cellStyles).map(([key, value]) => [key, { ...value }])),
  }
  if (data.baseWidth != null) copy.baseWidth = data.baseWidth
  if (data.baseHeight != null) copy.baseHeight = data.baseHeight
  return copy
}

/** A new 3×4 table object (PRD F-52). */
export function createTableNode(x: number, y: number, width: number, height: number, zIndex: number): BoardNode {
  return {
    localId: newLocalId('tb'),
    serverId: null,
    tempId: newTempId(),
    type: 'table',
    subtype: 'table',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
    rotation: 0,
    zIndex,
    text: '',
    style: {
      fill: TABLE_DEFAULT_FILL,
      stroke: TABLE_DEFAULT_STROKE,
      strokeWidth: TABLE_DEFAULT_STROKE_WIDTH,
      strokeStyle: 'solid',
      opacity: 1,
      fontSize: TABLE_DEFAULT_FONT_SIZE,
      textAlign: 'left',
      bold: false,
      italic: false,
      underline: false,
      strikethrough: false,
      color: TABLE_DEFAULT_COLOR,
    },
    data: tableDataPatch(createTableData(TABLE_DEFAULT_COLS, TABLE_DEFAULT_ROWS, width, height)),
    parentId: null,
  }
}

export function tableDataOf(node: { data?: Record<string, unknown>; width: number; height: number }): TableData {
  return normalizeTableData(node.data, node.width, node.height)
}

/** The merge that contains `(r, c)`, or null. */
export function tableMergeAt(data: TableData, r: number, c: number): TableMerge | null {
  for (const merge of data.merges) {
    if (r >= merge.r && r < merge.r + merge.rowSpan && c >= merge.c && c < merge.c + merge.colSpan) return merge
  }
  return null
}

/** The cell key text of `(r, c)` lives under: the top-left key of its merge, or its own key. */
export function tableVisibleKey(data: TableData, r: number, c: number): string {
  const merge = tableMergeAt(data, r, c)
  return merge ? tableCellKey(merge.r, merge.c) : tableCellKey(r, c)
}

/** Computes the pixel geometry of a table object. */
export function tableLayout(node: { width: number; height: number; data?: Record<string, unknown> }): TableLayout {
  const width = Math.max(1, finiteNumber(node.width, 1))
  const height = Math.max(1, finiteNumber(node.height, 1))
  const data = normalizeTableData(node.data, width, height)
  const colX: number[] = []
  const colW: number[] = []
  const edgeX: number[] = [0]
  for (let c = 0; c < data.cols; c += 1) {
    const w = width * data.colWidths[c]
    colX.push(edgeX[c])
    colW.push(w)
    edgeX.push(edgeX[c] + w)
  }
  const rowY: number[] = []
  const rowH: number[] = []
  const edgeY: number[] = [0]
  for (let r = 0; r < data.rows; r += 1) {
    const h = height * data.rowHeights[r]
    rowY.push(edgeY[r])
    rowH.push(h)
    edgeY.push(edgeY[r] + h)
  }
  // The last edge is the exact box edge (no float drift from the weights).
  edgeX[data.cols] = width
  edgeY[data.rows] = height
  const baseW = data.baseWidth ?? width
  const baseH = data.baseHeight ?? height
  const ratio = Math.min(width / (baseW > 0 ? baseW : width), height / (baseH > 0 ? baseH : height))
  const textScale = Number.isFinite(ratio) && ratio > 0 ? Math.max(0.1, Math.min(10, ratio)) : 1
  const owner: number[] = new Array(data.cols * data.rows).fill(-1)
  data.merges.forEach((merge, index) => {
    for (let r = merge.r; r < merge.r + merge.rowSpan; r += 1) {
      for (let c = merge.c; c < merge.c + merge.colSpan; c += 1) {
        if (r >= 0 && r < data.rows && c >= 0 && c < data.cols) owner[r * data.cols + c] = index
      }
    }
  })
  return { data, width, height, cols: data.cols, rows: data.rows, colX, colW, rowY, rowH, edgeX, edgeY, textScale, owner }
}

/** The local rect of the visible cell that contains `(r, c)` (the whole merge when merged). */
export function tableCellBox(layout: TableLayout, r: number, c: number): { x: number; y: number; width: number; height: number } {
  const merge = tableMergeAt(layout.data, r, c)
  const r1 = merge ? merge.r : r
  const c1 = merge ? merge.c : c
  const r2 = merge ? merge.r + merge.rowSpan - 1 : r
  const c2 = merge ? merge.c + merge.colSpan - 1 : c
  const safeR1 = Math.max(0, Math.min(layout.rows - 1, r1))
  const safeR2 = Math.max(safeR1, Math.min(layout.rows - 1, r2))
  const safeC1 = Math.max(0, Math.min(layout.cols - 1, c1))
  const safeC2 = Math.max(safeC1, Math.min(layout.cols - 1, c2))
  const x = layout.edgeX[safeC1]
  const y = layout.edgeY[safeR1]
  const width = layout.edgeX[safeC2 + 1] - x
  const height = layout.edgeY[safeR2 + 1] - y
  return { x, y, width, height }
}

/** The local rect covering the inclusive cell range (merges are not expanded). */
export function tableRangeBox(layout: TableLayout, r1: number, c1: number, r2: number, c2: number): { x: number; y: number; width: number; height: number } {
  const ra = Math.max(0, Math.min(layout.rows - 1, Math.min(r1, r2)))
  const rb = Math.max(0, Math.min(layout.rows - 1, Math.max(r1, r2)))
  const ca = Math.max(0, Math.min(layout.cols - 1, Math.min(c1, c2)))
  const cb = Math.max(0, Math.min(layout.cols - 1, Math.max(c1, c2)))
  const x = layout.edgeX[ca]
  const y = layout.edgeY[ra]
  return { x, y, width: layout.edgeX[cb + 1] - x, height: layout.edgeY[rb + 1] - y }
}

/** Turns a world point into the table's local (top-left origin) frame. */
export function tableWorldToLocal(node: { x: number; y: number; width: number; height: number; rotation?: number }, world: Point): Point {
  const rotation = node.rotation ?? 0
  const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  const point = rotation ? rotatePoint(world, center, -rotation) : world
  return { x: point.x - node.x, y: point.y - node.y }
}

/** Turns a local point of the table into world coordinates. */
export function tableLocalToWorld(node: { x: number; y: number; width: number; height: number; rotation?: number }, local: Point): Point {
  const rotation = node.rotation ?? 0
  const at = { x: node.x + local.x, y: node.y + local.y }
  const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  return rotation ? rotatePoint(at, center, rotation) : at
}

/** The cell under a local point. */
export function tableCellAtLocal(layout: TableLayout, local: Point): { r: number; c: number } | null {
  if (local.x < 0 || local.y < 0 || local.x > layout.width || local.y > layout.height) return null
  let r = layout.rows - 1
  for (let index = 0; index < layout.rows; index += 1) {
    if (local.y < layout.edgeY[index + 1] || index === layout.rows - 1) { r = index; break }
  }
  let c = layout.cols - 1
  for (let index = 0; index < layout.cols; index += 1) {
    if (local.x < layout.edgeX[index + 1] || index === layout.cols - 1) { c = index; break }
  }
  return { r, c }
}

/** The cell of the table under a world point. */
export function tableCellAtWorld(node: { x: number; y: number; width: number; height: number; rotation?: number; data?: Record<string, unknown> }, world: Point): { r: number; c: number } | null {
  const layout = tableLayout(node)
  return tableCellAtLocal(layout, tableWorldToLocal(node, world))
}

/** The resolved style of the visible cell that contains `(r, c)`. */
export function tableResolvedCellStyle(node: { style?: Record<string, unknown> | BoardStyle; data?: Record<string, unknown> }, layout: TableLayout, r: number, c: number): TableResolvedCellStyle {
  const style = (node.style ?? {}) as Record<string, unknown>
  const key = tableVisibleKey(layout.data, r, c)
  const override = (layout.data.cellStyles[key] ?? {}) as Record<string, unknown>
  const has = (name: string) => Object.prototype.hasOwnProperty.call(override, name)
  const baseAlign = style.textAlign === 'left' || style.textAlign === 'center' || style.textAlign === 'right' ? style.textAlign : 'left'
  const overrideAlign = override.textAlign === 'left' || override.textAlign === 'center' || override.textAlign === 'right' ? override.textAlign : null
  const baseSize = positiveNumber(style.fontSize) ?? TABLE_DEFAULT_FONT_SIZE
  const overrideSize = positiveNumber(override.fontSize)
  const baseColor = typeof style.color === 'string' && style.color ? style.color : TABLE_DEFAULT_COLOR
  const baseBackground = style.textBackground
  const rawBackground = has('textBackground') ? override.textBackground : baseBackground
  const baseOpacity = positiveNumber(style.textColorOpacity)
  const overrideOpacity = positiveNumber(override.textColorOpacity)
  return {
    fill: (() => {
      if (!has('fill')) return null
      return isNoColor(override.fill) ? null : String(override.fill)
    })(),
    color: has('color') && typeof override.color === 'string' && override.color ? override.color : baseColor,
    fontSize: overrideSize ?? baseSize,
    textAlign: overrideAlign ?? baseAlign,
    bold: has('bold') ? override.bold === true : style.bold === true,
    italic: has('italic') ? override.italic === true : style.italic === true,
    underline: has('underline') ? override.underline === true : style.underline === true,
    strikethrough: has('strikethrough')
      ? override.strikethrough === true || override.strike === true
      : style.strikethrough === true || style.strike === true,
    textBackground: isNoColor(rawBackground) ? null : String(rawBackground),
    textColorOpacity: Math.max(0, Math.min(1, overrideOpacity ?? baseOpacity ?? 1)),
  }
}

/** The grid look of a table: colour, width, dash, or none. */
export function tableGridStyle(node: { style?: Record<string, unknown> | BoardStyle }): { visible: boolean; stroke: string; strokeWidth: number; strokeStyle: 'solid' | 'dashed' | 'dotted'; dash?: number[] } {
  const style = (node.style ?? {}) as Record<string, unknown>
  const rawStyle = style.strokeStyle
  const strokeRaw = style.stroke
  if (rawStyle === 'none') return { visible: false, stroke: TABLE_DEFAULT_STROKE, strokeWidth: TABLE_DEFAULT_STROKE_WIDTH, strokeStyle: 'solid' }
  if (strokeRaw !== undefined && isNoColor(strokeRaw)) {
    return { visible: false, stroke: TABLE_DEFAULT_STROKE, strokeWidth: TABLE_DEFAULT_STROKE_WIDTH, strokeStyle: 'solid' }
  }
  const stroke = typeof strokeRaw === 'string' && strokeRaw.trim() && !isNoColor(strokeRaw) ? strokeRaw : TABLE_DEFAULT_STROKE
  const width = positiveNumber(style.strokeWidth) ?? TABLE_DEFAULT_STROKE_WIDTH
  const strokeStyle = rawStyle === 'dashed' || rawStyle === 'dotted' ? rawStyle : 'solid'
  const dash = strokeStyle === 'dashed' ? [8, 6] : strokeStyle === 'dotted' ? [2, 4] : undefined
  const result: { visible: boolean; stroke: string; strokeWidth: number; strokeStyle: 'solid' | 'dashed' | 'dotted'; dash?: number[] } = {
    visible: true, stroke, strokeWidth: width, strokeStyle,
  }
  if (dash) result.dash = dash
  return result
}

/** The render model shared by the canvas and the front-end export. */
export function tableRenderModel(node: BoardNode, options: { skipTextKey?: string | null } = {}): TableRenderModel {
  const layout = tableLayout(node)
  const data = layout.data
  const style = (node.style ?? {}) as Record<string, unknown>
  const opacityRaw = Number(style.opacity)
  const opacity = Number.isFinite(opacityRaw) ? Math.max(0, Math.min(1, opacityRaw)) : 1
  const fills: TableFillConfig[] = []
  const lines: TableLineConfig[] = []
  const texts: TableTextConfig[] = []

  // 1. The whole-table background (PRD F-56 表格填充). A table without a stored fill is white.
  const rawTableFill = style.fill === undefined ? TABLE_DEFAULT_FILL : style.fill
  if (!isNoColor(rawTableFill)) {
    fills.push({ name: 'table-bg', x: 0, y: 0, width: layout.width, height: layout.height, fill: String(rawTableFill), opacity })
  }

  // 2. Cell fills (and a cell text background, when one is set).
  for (let r = 0; r < layout.rows; r += 1) {
    for (let c = 0; c < layout.cols; c += 1) {
      const merge = tableMergeAt(data, r, c)
      if (merge && (merge.r !== r || merge.c !== c)) continue
      const resolved = tableResolvedCellStyle(node, layout, r, c)
      const box = tableCellBox(layout, r, c)
      if (resolved.fill && !isNoColor(resolved.fill)) {
        fills.push({ name: `cell-fill-${r}-${c}`, ...box, fill: resolved.fill, opacity })
      }
      if (resolved.textBackground && !isNoColor(resolved.textBackground)) {
        fills.push({ name: `cell-text-bg-${r}-${c}`, ...box, fill: resolved.textBackground, opacity })
      }
    }
  }

  // 3. Grid lines: every edge between two cells, skipping edges inside a merged cell.
  const grid = tableGridStyle(node)
  if (grid.visible) {
    const sameOwner = (r: number, c: number): number => {
      if (r < 0 || r >= layout.rows || c < 0 || c >= layout.cols) return -1
      return layout.owner[r * layout.cols + c] ?? -1
    }
    for (let r = 0; r <= layout.rows; r += 1) {
      const y = r === 0 ? 0 : layout.edgeY[r]
      for (let c = 0; c < layout.cols; c += 1) {
        const above = r > 0 ? sameOwner(r - 1, c) : -1
        const below = r < layout.rows ? sameOwner(r, c) : -1
        if (above >= 0 && above === below) continue
        const config: TableLineConfig = {
          name: `grid-h-${r}-${c}`,
          points: [layout.edgeX[c], y, layout.edgeX[c + 1], y],
          stroke: grid.stroke,
          strokeWidth: grid.strokeWidth,
          opacity,
        }
        if (grid.dash) config.dash = [...grid.dash]
        lines.push(config)
      }
    }
    for (let c = 0; c <= layout.cols; c += 1) {
      const x = c === 0 ? 0 : layout.edgeX[c]
      for (let r = 0; r < layout.rows; r += 1) {
        const left = c > 0 ? sameOwner(r, c - 1) : -1
        const right = c < layout.cols ? sameOwner(r, c) : -1
        if (left >= 0 && left === right) continue
        const config: TableLineConfig = {
          name: `grid-v-${c}-${r}`,
          points: [x, layout.edgeY[r], x, layout.edgeY[r + 1]],
          stroke: grid.stroke,
          strokeWidth: grid.strokeWidth,
          opacity,
        }
        if (grid.dash) config.dash = [...grid.dash]
        lines.push(config)
      }
    }
  }

  // 4. Cell text: wrapped, vertically centred, scaled with the table.
  for (let r = 0; r < layout.rows; r += 1) {
    for (let c = 0; c < layout.cols; c += 1) {
      const merge = tableMergeAt(data, r, c)
      if (merge && (merge.r !== r || merge.c !== c)) continue
      const key = tableCellKey(r, c)
      if (options.skipTextKey && options.skipTextKey === key) continue
      const text = data.cells[key] ?? ''
      if (!text) continue
      const resolved = tableResolvedCellStyle(node, layout, r, c)
      const box = tableCellBox(layout, r, c)
      const fontSize = resolved.fontSize * layout.textScale
      const pad = TABLE_CELL_PADDING * layout.textScale
      const fontStyle = [resolved.bold ? 'bold' : '', resolved.italic ? 'italic' : ''].filter(Boolean).join(' ') || 'normal'
      const config: TableTextConfig = {
        name: `cell-text-${r}-${c}`,
        key,
        r,
        c,
        x: box.x + pad,
        y: box.y + pad,
        width: Math.max(1, box.width - pad * 2),
        height: Math.max(1, box.height - pad * 2),
        text,
        fontSize,
        fontFamily: BOARD_FONT_FAMILY,
        fontStyle,
        lineHeight: TABLE_LINE_HEIGHT,
        fill: resolved.color,
        align: resolved.textAlign,
        verticalAlign: 'middle',
        wrap: 'char',
        opacity: opacity * resolved.textColorOpacity,
      }
      const parts: string[] = []
      if (resolved.underline) parts.push('underline')
      if (resolved.strikethrough) parts.push('line-through')
      if (parts.length) config.decoration = parts.join(' ')
      texts.push(config)
    }
  }

  return { width: layout.width, height: layout.height, layout, fills, lines, texts, gridVisible: grid.visible }
}

/** The world rect (centre + size + rotation) of a local rect, for a selection frame. */
export function tableRectWorldConfig(node: { x: number; y: number; width: number; height: number; rotation?: number }, local: { x: number; y: number; width: number; height: number }): { x: number; y: number; width: number; height: number; rotation: number } {
  const center = { x: node.x + node.width / 2, y: node.y + node.height / 2 }
  const localCenter = { x: node.x + local.x + local.width / 2, y: node.y + local.y + local.height / 2 }
  const worldCenter = node.rotation ? rotatePoint(localCenter, center, node.rotation) : localCenter
  return { x: worldCenter.x, y: worldCenter.y, width: local.width, height: local.height, rotation: node.rotation ?? 0 }
}

/** The local rect of a selection (rows, columns or cells). */
export function tableSelectionLocalRect(node: { width: number; height: number; data?: Record<string, unknown> }, selection: TableSelection): { x: number; y: number; width: number; height: number } {
  const layout = tableLayout(node)
  return tableRangeBox(layout, selection.r1, selection.c1, selection.r2, selection.c2)
}

/** The row / column selection dots of a table, in world coordinates. */
export function tableBandHandles(node: { x: number; y: number; width: number; height: number; rotation?: number; data?: Record<string, unknown> }, scale: number): {
  rows: { index: number; x: number; y: number }[]
  cols: { index: number; x: number; y: number }[]
} {
  const layout = tableLayout(node)
  const offset = TABLE_HANDLE_OFFSET / (scale > 0 ? scale : 1)
  const rows: { index: number; x: number; y: number }[] = []
  for (let r = 0; r < layout.rows; r += 1) {
    const local = { x: -offset, y: layout.rowY[r] + layout.rowH[r] / 2 }
    rows.push({ index: r, ...tableLocalToWorld(node, local) })
  }
  const cols: { index: number; x: number; y: number }[] = []
  for (let c = 0; c < layout.cols; c += 1) {
    const local = { x: layout.colX[c] + layout.colW[c] / 2, y: -offset }
    cols.push({ index: c, ...tableLocalToWorld(node, local) })
  }
  return { rows, cols }
}

/** The row / column selection dot under a world point. */
export function tableBandHandleAt(node: { x: number; y: number; width: number; height: number; rotation?: number; data?: Record<string, unknown> }, world: Point, scale: number): { axis: 'row' | 'col'; index: number } | null {
  const handles = tableBandHandles(node, scale)
  const radius = TABLE_HANDLE_HIT_RADIUS / (scale > 0 ? scale : 1)
  let best: { axis: 'row' | 'col'; index: number; distance: number } | null = null
  for (const handle of handles.rows) {
    const distance = Math.hypot(handle.x - world.x, handle.y - world.y)
    if (distance <= radius && (!best || distance < best.distance)) best = { axis: 'row', index: handle.index, distance }
  }
  for (const handle of handles.cols) {
    const distance = Math.hypot(handle.x - world.x, handle.y - world.y)
    if (distance <= radius && (!best || distance < best.distance)) best = { axis: 'col', index: handle.index, distance }
  }
  return best ? { axis: best.axis, index: best.index } : null
}

// ---------------------------------------------------------------------------------------
// Selection ranges, merge / split (PRD F-55, A-8 / A-9)
// ---------------------------------------------------------------------------------------

export interface TableRange {
  r1: number
  c1: number
  r2: number
  c2: number
}

/** Expands a range so it covers every merged cell it touches (whole cells only). */
export function expandRangeToMerges(data: TableData, range: TableRange): TableRange {
  let { r1, c1, r2, c2 } = {
    r1: Math.max(0, Math.min(data.rows - 1, Math.min(range.r1, range.r2))),
    r2: Math.max(0, Math.min(data.rows - 1, Math.max(range.r1, range.r2))),
    c1: Math.max(0, Math.min(data.cols - 1, Math.min(range.c1, range.c2))),
    c2: Math.max(0, Math.min(data.cols - 1, Math.max(range.c1, range.c2))),
  }
  let changed = true
  let guard = 0
  while (changed && guard < 64) {
    changed = false
    guard += 1
    for (const merge of data.merges) {
      const mr2 = merge.r + merge.rowSpan - 1
      const mc2 = merge.c + merge.colSpan - 1
      const intersects = merge.r <= r2 && mr2 >= r1 && merge.c <= c2 && mc2 >= c1
      if (!intersects) continue
      if (merge.r < r1) { r1 = merge.r; changed = true }
      if (merge.c < c1) { c1 = merge.c; changed = true }
      if (mr2 > r2) { r2 = mr2; changed = true }
      if (mc2 > c2) { c2 = mc2; changed = true }
    }
  }
  return { r1, c1, r2, c2 }
}

export function rangeArea(range: TableRange): number {
  return Math.max(0, range.r2 - range.r1 + 1) * Math.max(0, range.c2 - range.c1 + 1)
}

/** The merges fully inside a range (the merges a split of that selection restores). */
export function mergesInRange(data: TableData, range: TableRange): TableMerge[] {
  return data.merges.filter((merge) => merge.r >= range.r1 && merge.c >= range.c1
    && merge.r + merge.rowSpan - 1 <= range.r2 && merge.c + merge.colSpan - 1 <= range.c2)
}

/** Whether the range is exactly one merged cell. */
export function rangeIsSingleMerge(data: TableData, range: TableRange): boolean {
  const expanded = expandRangeToMerges(data, range)
  return data.merges.some((merge) => merge.r === expanded.r1 && merge.c === expanded.c1
    && merge.rowSpan === expanded.r2 - expanded.r1 + 1 && merge.colSpan === expanded.c2 - expanded.c1 + 1)
}

/** Whether 「合并」 applies: at least two cells, contiguous, and not already one merged cell. */
export function canMergeRange(data: TableData, range: TableRange): boolean {
  if (!isFiniteRange(range)) return false
  const expanded = expandRangeToMerges(data, range)
  if (rangeArea(expanded) <= 1) return false
  return !rangeIsSingleMerge(data, expanded)
}

/** Whether 「拆分」 applies: the range contains at least one merged cell. */
export function canSplitRange(data: TableData, range: TableRange): boolean {
  if (!isFiniteRange(range)) return false
  const expanded = expandRangeToMerges(data, range)
  return mergesInRange(data, expanded).length > 0
}

function isFiniteRange(range: TableRange): boolean {
  return [range.r1, range.c1, range.r2, range.c2].every((value) => Number.isFinite(value))
}

/**
 * Merges a region into one cell (PRD F-55, A-9). The text of every cell of the region is
 * kept in row-major order and joined with a newline; the merged cell lives at the top-left.
 */
export function mergeTableRange(data: TableData, range: TableRange): TableData | null {
  const expanded = expandRangeToMerges(data, range)
  if (rangeArea(expanded) <= 1) return null
  if (rangeIsSingleMerge(data, expanded)) return null
  const next = cloneTableData(data)
  // Text in row-major order, each visible cell once (a merged cell contributes its text once).
  const parts: string[] = []
  const seen = new Set<string>()
  for (let r = expanded.r1; r <= expanded.r2; r += 1) {
    for (let c = expanded.c1; c <= expanded.c2; c += 1) {
      const key = tableVisibleKey(data, r, c)
      if (seen.has(key)) continue
      seen.add(key)
      const text = data.cells[key]
      if (text !== undefined && text !== '') parts.push(text)
    }
  }
  const topStyle = data.cellStyles[tableCellKey(expanded.r1, expanded.c1)]
    ?? data.cellStyles[tableVisibleKey(data, expanded.r1, expanded.c1)]
  for (const key of Object.keys(next.cells)) {
    const match = /^(\d+):(\d+)$/.exec(key)
    if (!match) continue
    const r = Number(match[1]), c = Number(match[2])
    if (r >= expanded.r1 && r <= expanded.r2 && c >= expanded.c1 && c <= expanded.c2) delete next.cells[key]
  }
  for (const key of Object.keys(next.cellStyles)) {
    const match = /^(\d+):(\d+)$/.exec(key)
    if (!match) continue
    const r = Number(match[1]), c = Number(match[2])
    if (r >= expanded.r1 && r <= expanded.r2 && c >= expanded.c1 && c <= expanded.c2) delete next.cellStyles[key]
  }
  next.merges = next.merges.filter((merge) => {
    const mr2 = merge.r + merge.rowSpan - 1
    const mc2 = merge.c + merge.colSpan - 1
    return !(merge.r <= expanded.r2 && mr2 >= expanded.r1 && merge.c <= expanded.c2 && mc2 >= expanded.c1)
  })
  next.merges.push({
    r: expanded.r1,
    c: expanded.c1,
    rowSpan: expanded.r2 - expanded.r1 + 1,
    colSpan: expanded.c2 - expanded.c1 + 1,
  })
  next.merges.sort((a, b) => a.r - b.r || a.c - b.c)
  const key = tableCellKey(expanded.r1, expanded.c1)
  if (parts.length) next.cells[key] = parts.join('\n')
  if (topStyle && Object.keys(topStyle).length) next.cellStyles[key] = { ...topStyle }
  return next
}

/**
 * Splits every merged cell inside the region (PRD F-55): the grid comes back and the text
 * stays in the top-left cell of each former merge.
 */
export function splitTableRange(data: TableData, range: TableRange): TableData | null {
  const targets = mergesInRange(data, range)
  if (!targets.length) return null
  const next = cloneTableData(data)
  // `cloneTableData` makes fresh merge objects, so match by value rather than identity.
  next.merges = next.merges.filter((merge) => !targets.some((target) => target.r === merge.r
    && target.c === merge.c && target.rowSpan === merge.rowSpan && target.colSpan === merge.colSpan))
  // The top-left cell keeps its text and style; covered cells stay empty.
  for (const merge of targets) {
    const key = tableCellKey(merge.r, merge.c)
    for (let r = merge.r; r < merge.r + merge.rowSpan; r += 1) {
      for (let c = merge.c; c < merge.c + merge.colSpan; c += 1) {
        if (r === merge.r && c === merge.c) continue
        delete next.cells[tableCellKey(r, c)]
        delete next.cellStyles[tableCellKey(r, c)]
      }
    }
    if (next.cells[key] === undefined && data.cells[key] !== undefined) next.cells[key] = data.cells[key]
  }
  return next
}

/** Writes per-cell style keys on every visible cell touched by the region. */
export function applyTableRangeStyle(data: TableData, range: TableRange, patch: Record<string, unknown>): TableData {
  const expanded = expandRangeToMerges(data, range)
  const next = cloneTableData(data)
  const allowed = TABLE_CELL_STYLE_KEYS as readonly string[]
  const own = Object.fromEntries(Object.entries(patch).filter(([key]) => allowed.includes(key)))
  if (!Object.keys(own).length) return next
  const seen = new Set<string>()
  for (let r = expanded.r1; r <= expanded.r2; r += 1) {
    for (let c = expanded.c1; c <= expanded.c2; c += 1) {
      const key = tableVisibleKey(data, r, c)
      if (seen.has(key)) continue
      seen.add(key)
      next.cellStyles[key] = { ...(next.cellStyles[key] ?? {}), ...own }
    }
  }
  return next
}

/** Sets the text of the visible cell that contains `(r, c)`, clamped to the 1,500 limit. */
export function setTableCellText(data: TableData, r: number, c: number, text: string, maxLength = TABLE_MAX_CELL_LENGTH): TableData {
  const next = cloneTableData(data)
  const key = tableVisibleKey(data, r, c)
  const value = text.length > maxLength ? text.slice(0, maxLength) : text
  if (value === '') delete next.cells[key]
  else next.cells[key] = value
  return next
}

/** Grows the row of an edited cell when its wrapped text no longer fits (PRD F-53/A-7). */
export function fitTableRowHeight(node: { width: number; height: number; style?: Record<string, unknown> | BoardStyle; data?: Record<string, unknown> }, r: number, c: number): { data: TableData; height: number } | null {
  const width = Math.max(1, finiteNumber(node.width, 1))
  const height = Math.max(1, finiteNumber(node.height, 1))
  const layout = tableLayout({ width, height, data: node.data })
  const data = layout.data
  const merge = tableMergeAt(data, r, c)
  const tr = merge ? Math.min(layout.rows - 1, merge.r + merge.rowSpan - 1) : Math.min(layout.rows - 1, Math.max(0, r))
  const key = tableVisibleKey(data, r, c)
  const text = data.cells[key] ?? ''
  if (!text) return null
  const resolved = tableResolvedCellStyle(node, layout, r, c)
  const fontSize = resolved.fontSize * layout.textScale
  const pad = TABLE_CELL_PADDING * layout.textScale
  const box = tableCellBox(layout, r, c)
  // Estimate on a narrower width and with a little vertical slack so the real wrap of the
  // canvas, the front export and the Java export always fits the row (no silent clipping).
  const maxWidth = Math.max(10, (box.width - pad * 2) * TABLE_FIT_WIDTH_SAFETY)
  const lines = estimateWrappedLineCount(text, fontSize, maxWidth, resolved.bold)
  const required = lines * fontSize * TABLE_LINE_HEIGHT + pad * 2 + TABLE_FIT_HEIGHT_SAFETY
  const extra = required - box.height
  if (!(extra > 0.5)) return null
  const newHeight = height + extra
  const next = cloneTableData(data)
  const pixels = layout.rowH.slice()
  pixels[tr] += extra
  next.rowHeights = pixels.map((value) => value / newHeight)
  next.baseHeight = (data.baseHeight ?? height) * newHeight / height
  next.baseWidth = data.baseWidth ?? width
  return { data: next, height: newHeight }
}

/**
 * Merges a region and grows the rows so the joined text fits the merged cell (PRD F-55,
 * D-E5-1). The returned height is the table's new height; the caller writes it together
 * with the data in one step (`transform` + `updateData`), and `baseHeight` scales with it so
 * the table's text scale stays the same.
 */
export function mergeTableRangeAndFit(
  node: { width: number; height: number; style?: Record<string, unknown> | BoardStyle; data?: Record<string, unknown> },
  range: TableRange,
): (TableGeometryResult & { range: TableRange }) | null {
  const width = Math.max(1, finiteNumber(node.width, 1))
  const height = Math.max(1, finiteNumber(node.height, 1))
  const data = normalizeTableData(node.data, width, height)
  const expanded = expandRangeToMerges(data, range)
  const merged = mergeTableRange(data, range)
  if (!merged) return null
  let finalData = merged
  let finalHeight = height
  const fit = fitTableRowHeight({ width, height, style: node.style, data: tableDataPatch(merged) }, expanded.r1, expanded.c1)
  if (fit) {
    finalData = fit.data
    finalHeight = fit.height
  }
  return { data: finalData, width, height: finalHeight, range: expanded }
}

// ---------------------------------------------------------------------------------------
// Row / column insert and delete (PRD F-54)
// ---------------------------------------------------------------------------------------

export interface TableGeometryResult {
  data: TableData
  width: number
  height: number
}

function shiftCellsRows(cells: Record<string, string>, at: number, delta: 1 | -1, deleted: number | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, text] of Object.entries(cells)) {
    const match = /^(\d+):(\d+)$/.exec(key)
    if (!match) continue
    const r = Number(match[1]), c = Number(match[2])
    if (deleted != null && r === deleted) continue
    let nr = r
    if (delta === 1) { if (r >= at) nr = r + 1 }
    else if (deleted != null && r > deleted) nr = r - 1
    out[tableCellKey(nr, c)] = text
  }
  return out
}

function shiftCellsCols(cells: Record<string, string>, at: number, delta: 1 | -1, deleted: number | null): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, text] of Object.entries(cells)) {
    const match = /^(\d+):(\d+)$/.exec(key)
    if (!match) continue
    const r = Number(match[1]), c = Number(match[2])
    if (deleted != null && c === deleted) continue
    let nc = c
    if (delta === 1) { if (c >= at) nc = c + 1 }
    else if (deleted != null && c > deleted) nc = c - 1
    out[tableCellKey(r, nc)] = text
  }
  return out
}

function shiftStylesRows(styles: Record<string, TableCellStyle>, at: number, delta: 1 | -1, deleted: number | null): Record<string, TableCellStyle> {
  const out: Record<string, TableCellStyle> = {}
  for (const [key, value] of Object.entries(styles)) {
    const match = /^(\d+):(\d+)$/.exec(key)
    if (!match) continue
    const r = Number(match[1]), c = Number(match[2])
    if (deleted != null && r === deleted) continue
    let nr = r
    if (delta === 1) { if (r >= at) nr = r + 1 }
    else if (deleted != null && r > deleted) nr = r - 1
    out[tableCellKey(nr, c)] = { ...value }
  }
  return out
}

function shiftStylesCols(styles: Record<string, TableCellStyle>, at: number, delta: 1 | -1, deleted: number | null): Record<string, TableCellStyle> {
  const out: Record<string, TableCellStyle> = {}
  for (const [key, value] of Object.entries(styles)) {
    const match = /^(\d+):(\d+)$/.exec(key)
    if (!match) continue
    const r = Number(match[1]), c = Number(match[2])
    if (deleted != null && c === deleted) continue
    let nc = c
    if (delta === 1) { if (c >= at) nc = c + 1 }
    else if (deleted != null && c > deleted) nc = c - 1
    out[tableCellKey(r, nc)] = { ...value }
  }
  return out
}

/** Inserts `count` rows before index `at` (0..rows), growing the table's height. */
export function insertTableRows(data: TableData, at: number, count: number, width: number, height: number): TableGeometryResult | null {
  const n = Math.max(1, Math.floor(count))
  if (data.rows + n > TABLE_MAX_ROWS) return null
  const safeAt = Math.max(0, Math.min(data.rows, Math.floor(at)))
  const oldRows = data.rows
  const newRows = oldRows + n
  const next = cloneTableData(data)
  next.rows = newRows
  // Existing rows keep their pixel height; each new row takes the average row height.
  next.rowHeights = [
    ...data.rowHeights.slice(0, safeAt).map((weight) => weight * oldRows / newRows),
    ...new Array(n).fill(1 / newRows),
    ...data.rowHeights.slice(safeAt).map((weight) => weight * oldRows / newRows),
  ]
  const newHeight = height * newRows / oldRows
  next.baseHeight = (data.baseHeight ?? height) * newHeight / height
  next.baseWidth = data.baseWidth ?? width
  next.cells = shiftCellsRows(data.cells, safeAt, 1, null)
  next.cellStyles = shiftStylesRows(data.cellStyles, safeAt, 1, null)
  next.merges = data.merges.map((merge) => {
    if (merge.r >= safeAt) return { ...merge, r: merge.r + n }
    if (merge.r < safeAt && merge.r + merge.rowSpan > safeAt) return { ...merge, rowSpan: merge.rowSpan + n }
    return { ...merge }
  })
  return { data: next, width, height: newHeight }
}

/** Deletes the row at `index`; the last remaining row cannot be deleted. */
export function deleteTableRow(data: TableData, index: number, width: number, height: number): TableGeometryResult | null {
  if (data.rows <= 1) return null
  const r = Math.max(0, Math.min(data.rows - 1, Math.floor(index)))
  const oldRows = data.rows
  const newRows = oldRows - 1
  const next = cloneTableData(data)
  const removedHeight = height * data.rowHeights[r]
  const newHeight = Math.max(1, height - removedHeight)
  // Surviving rows keep their pixel height.
  next.rowHeights = data.rowHeights
    .filter((_, index2) => index2 !== r)
    .map((weight) => weight * height / newHeight)
  const sum = next.rowHeights.reduce((total, value) => total + value, 0)
  if (sum > 0) next.rowHeights = next.rowHeights.map((value) => value / sum)
  next.rows = newRows
  next.baseHeight = (data.baseHeight ?? height) * newHeight / height
  next.baseWidth = data.baseWidth ?? width
  next.cells = shiftCellsRows(data.cells, 0, -1, r)
  next.cellStyles = shiftStylesRows(data.cellStyles, 0, -1, r)
  next.merges = []
  for (const merge of data.merges) {
    let nr = merge.r
    let span = merge.rowSpan
    if (r < merge.r) nr = merge.r - 1
    else if (r >= merge.r && r < merge.r + merge.rowSpan) {
      span -= 1
      // The top-left row itself was removed: the merged text moves up into the same index.
      if (r === merge.r) nr = r
    }
    if (span <= 0) continue
    if (span === 1 && merge.colSpan === 1) {
      // A 1×1 "merge" is not a merge; its text stays in the top-left cell.
      continue
    }
    next.merges.push({ ...merge, r: nr, rowSpan: span })
  }
  // A merged cell whose top row was deleted keeps its text at the new top-left.
  if (next.merges.length !== data.merges.length) {
    const mergedKeys = new Set(next.merges.map((merge) => tableCellKey(merge.r, merge.c)))
    for (const merge of data.merges) {
      if (r === merge.r && merge.rowSpan > 1) {
        const key = tableCellKey(merge.r, merge.c)
        if (mergedKeys.has(key) && data.cells[key] !== undefined && next.cells[key] === undefined) {
          next.cells[key] = data.cells[key]
        }
      }
    }
  }
  return { data: next, width, height: newHeight }
}

/** Inserts `count` columns before index `at` (0..cols), growing the table's width. */
export function insertTableCols(data: TableData, at: number, count: number, width: number, height: number): TableGeometryResult | null {
  const n = Math.max(1, Math.floor(count))
  if (data.cols + n > TABLE_MAX_COLS) return null
  const safeAt = Math.max(0, Math.min(data.cols, Math.floor(at)))
  const oldCols = data.cols
  const newCols = oldCols + n
  const next = cloneTableData(data)
  next.cols = newCols
  next.colWidths = [
    ...data.colWidths.slice(0, safeAt).map((weight) => weight * oldCols / newCols),
    ...new Array(n).fill(1 / newCols),
    ...data.colWidths.slice(safeAt).map((weight) => weight * oldCols / newCols),
  ]
  const newWidth = width * newCols / oldCols
  next.baseWidth = (data.baseWidth ?? width) * newWidth / width
  next.baseHeight = data.baseHeight ?? height
  next.cells = shiftCellsCols(data.cells, safeAt, 1, null)
  next.cellStyles = shiftStylesCols(data.cellStyles, safeAt, 1, null)
  next.merges = data.merges.map((merge) => {
    if (merge.c >= safeAt) return { ...merge, c: merge.c + n }
    if (merge.c < safeAt && merge.c + merge.colSpan > safeAt) return { ...merge, colSpan: merge.colSpan + n }
    return { ...merge }
  })
  return { data: next, width: newWidth, height }
}

/** Deletes the column at `index`; the last remaining column cannot be deleted. */
export function deleteTableCol(data: TableData, index: number, width: number, height: number): TableGeometryResult | null {
  if (data.cols <= 1) return null
  const c = Math.max(0, Math.min(data.cols - 1, Math.floor(index)))
  const oldCols = data.cols
  const next = cloneTableData(data)
  const removedWidth = width * data.colWidths[c]
  const newWidth = Math.max(1, width - removedWidth)
  next.colWidths = data.colWidths
    .filter((_, index2) => index2 !== c)
    .map((weight) => weight * width / newWidth)
  const sum = next.colWidths.reduce((total, value) => total + value, 0)
  if (sum > 0) next.colWidths = next.colWidths.map((value) => value / sum)
  next.cols = oldCols - 1
  next.baseWidth = (data.baseWidth ?? width) * newWidth / width
  next.baseHeight = data.baseHeight ?? height
  next.cells = shiftCellsCols(data.cells, 0, -1, c)
  next.cellStyles = shiftStylesCols(data.cellStyles, 0, -1, c)
  next.merges = []
  for (const merge of data.merges) {
    let nc = merge.c
    let span = merge.colSpan
    if (c < merge.c) nc = merge.c - 1
    else if (c >= merge.c && c < merge.c + merge.colSpan) {
      span -= 1
      if (c === merge.c) nc = c
    }
    if (span <= 0) continue
    if (span === 1 && merge.rowSpan === 1) continue
    next.merges.push({ ...merge, c: nc, colSpan: span })
  }
  if (next.merges.length !== data.merges.length) {
    const mergedKeys = new Set(next.merges.map((merge) => tableCellKey(merge.r, merge.c)))
    for (const merge of data.merges) {
      if (c === merge.c && merge.colSpan > 1) {
        const key = tableCellKey(merge.r, merge.c)
        if (mergedKeys.has(key) && data.cells[key] !== undefined && next.cells[key] === undefined) {
          next.cells[key] = data.cells[key]
        }
      }
    }
  }
  return { data: next, width: newWidth, height }
}

/** The range of a row or column band selection. */
export function bandRange(data: TableData, axis: 'row' | 'col', from: number, to: number): TableRange {
  const a = Math.max(0, Math.min(axis === 'row' ? data.rows - 1 : data.cols - 1, Math.min(from, to)))
  const b = Math.max(0, Math.min(axis === 'row' ? data.rows - 1 : data.cols - 1, Math.max(from, to)))
  return axis === 'row'
    ? { r1: a, c1: 0, r2: b, c2: data.cols - 1 }
    : { r1: 0, c1: a, r2: data.rows - 1, c2: b }
}

export function selectionRangeOf(data: TableData, selection: TableSelection): TableRange {
  const range = { r1: selection.r1, c1: selection.c1, r2: selection.r2, c2: selection.c2 }
  return selection.kind === 'cell' ? expandRangeToMerges(data, range) : range
}
