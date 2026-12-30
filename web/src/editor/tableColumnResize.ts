/**
 * Pure column-width rules shared by the browser pointer handler and Node tests.
 *
 * Widths are measured from the rendered `<col>` elements before a drag starts. That keeps
 * merged and partially specified tables on their actual widths instead of guessing a
 * column width from one cell's total colspan width.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import { TableMap } from '@tiptap/pm/tables'

export const TABLE_COLUMN_RESIZE_MIN_WIDTH = 48
/**
 * A column resize only starts after the pointer moves past this many CSS pixels.
 * Real clicks routinely jitter 1-3px, so treating any non-zero move as a drag rewrites
 * colwidth (and history) on what the user intended as a plain click on the column line.
 */
export const TABLE_COLUMN_RESIZE_DRAG_THRESHOLD = 4
/** Fractional cell rects and integer pointer coordinates need a sub-pixel hit tolerance. */
export const TABLE_COLUMN_RESIZE_HIT_TOLERANCE = 0.5

/**
 * The configured handle width is the total hot zone across the line (10px like Feishu),
 * split evenly on both sides. Treating it as a per-side radius made the band reach the
 * first and last glyphs inside the cell's 10px horizontal padding and steal text clicks.
 */
export function columnResizeHitRadius(handleWidth: number): number {
  if (!Number.isFinite(handleWidth) || handleWidth <= 0) return 0
  return handleWidth / 2 + TABLE_COLUMN_RESIZE_HIT_TOLERANCE
}

export interface ColumnResizePlan {
  widths: number[]
  targetColumn: number
  targetWidth: number
  tableWidth: number
  changed: boolean
}

export interface ColumnBoundaryCandidate {
  /** Position immediately before the cell whose right edge forms the boundary. */
  cellPosition: number
  /** Grid column whose right edge this candidate represents. */
  targetColumn: number
  edgeX: number
  top: number
  bottom: number
}

export interface ColumnBoundaryHit extends ColumnBoundaryCandidate {
  distance: number
}

export interface TableCellResizeInfo {
  table: PMNode
  tableStart: number
  offset: number
  rect: { left: number; right: number; top: number; bottom: number }
}

/** True once the pointer has moved far enough horizontally to count as a real drag. */
export function hasColumnResizeDragStarted(
  pointerDelta: number,
  threshold = TABLE_COLUMN_RESIZE_DRAG_THRESHOLD,
): boolean {
  return Number.isFinite(pointerDelta) &&
    Number.isFinite(threshold) &&
    threshold > 0 &&
    Math.abs(pointerDelta) >= threshold
}

/** Resolves a position immediately before a table cell and its grid geometry. */
export function tableCellInfoAtPosition(
  doc: PMNode,
  cellPosition: number,
): TableCellResizeInfo | null {
  try {
    const $position = doc.resolve(cellPosition)
    const cell = $position.nodeAfter
    const role = (cell?.type.spec as { tableRole?: string } | undefined)?.tableRole
    if (!cell || (role !== 'cell' && role !== 'header_cell') || $position.depth < 1) return null
    const table = $position.node(-1)
    if (table.type.name !== 'table') return null
    const tableStart = $position.start(-1)
    const offset = cellPosition - tableStart
    const rect = TableMap.get(table).findCell(offset)
    return { table, tableStart, offset, rect }
  } catch {
    return null
  }
}

function validWidths(widths: readonly number[], expectedColumns?: number): boolean {
  if (widths.length === 0 || (expectedColumns != null && widths.length !== expectedColumns)) return false
  return widths.every((width) => Number.isFinite(width) && width > 0)
}

/**
 * Plans one drag step from the widths captured at mousedown. A zero-delta interaction is
 * deliberately an exact no-op, including for legacy widths below the new drag minimum.
 */
export function planColumnResizeWidths(
  initialWidths: readonly number[],
  targetColumn: number,
  pointerDelta: number,
  minWidth = TABLE_COLUMN_RESIZE_MIN_WIDTH,
): ColumnResizePlan | null {
  if (
    !validWidths(initialWidths) ||
    !Number.isInteger(targetColumn) ||
    targetColumn < 0 ||
    targetColumn >= initialWidths.length ||
    !Number.isFinite(pointerDelta) ||
    !Number.isFinite(minWidth) ||
    minWidth <= 0
  ) {
    return null
  }
  const widths = initialWidths.slice()
  const startWidth = widths[targetColumn] as number
  const targetWidth = pointerDelta === 0
    ? startWidth
    : Math.max(minWidth, Math.round(startWidth + pointerDelta))
  widths[targetColumn] = targetWidth
  return {
    widths,
    targetColumn,
    targetWidth,
    tableWidth: widths.reduce((sum, width) => sum + width, 0),
    changed: targetWidth !== startWidth,
  }
}

/** Last grid column covered by the cell at an absolute ProseMirror cell position. */
export function columnEndAtCellPosition(doc: PMNode, cellPosition: number): number | null {
  const info = tableCellInfoAtPosition(doc, cellPosition)
  return info ? info.rect.right - 1 : null
}

/**
 * Returns the cell immediately left of a cell's left boundary, or null when that boundary
 * is the table's left edge or sits inside a horizontally merged cell.
 */
export function leftColumnHandlePosition(doc: PMNode, cellPosition: number): number | null {
  const info = tableCellInfoAtPosition(doc, cellPosition)
  if (!info) return null
  const map = TableMap.get(info.table)
  if (info.rect.left <= 0) return null
  const leftOffset = map.map[info.rect.top * map.width + info.rect.left - 1]
  if (leftOffset == null || leftOffset === info.offset) return null
  return info.tableStart + leftOffset
}

/**
 * Picks the nearest rendered column right edge at the pointer. Using cell geometry instead
 * of `event.target` keeps the hit area working when the browser targets the table, wrapper
 * or a decoration at the visible line, including the outer edge of the last column.
 */
export function pickColumnBoundaryAtPoint(
  candidates: readonly ColumnBoundaryCandidate[],
  pointerX: number,
  pointerY: number,
  handleWidth: number,
): ColumnBoundaryHit | null {
  if (
    !Number.isFinite(pointerX) ||
    !Number.isFinite(pointerY) ||
    !Number.isFinite(handleWidth) ||
    handleWidth <= 0
  ) {
    return null
  }
  const hitRadius = columnResizeHitRadius(handleWidth)
  let best: ColumnBoundaryHit | null = null
  for (const candidate of candidates) {
    if (
      !Number.isInteger(candidate.cellPosition) ||
      candidate.cellPosition < 0 ||
      !Number.isInteger(candidate.targetColumn) ||
      candidate.targetColumn < 0 ||
      !Number.isFinite(candidate.edgeX) ||
      !Number.isFinite(candidate.top) ||
      !Number.isFinite(candidate.bottom) ||
      candidate.bottom < candidate.top ||
      pointerY < candidate.top ||
      pointerY > candidate.bottom
    ) {
      continue
    }
    const distance = Math.abs(pointerX - candidate.edgeX)
    if (distance > hitRadius) continue
    if (
      !best ||
      distance < best.distance ||
      (distance === best.distance && candidate.targetColumn < best.targetColumn)
    ) {
      best = { ...candidate, distance }
    }
  }
  return best
}

export interface CellColwidthUpdate {
  /** Cell position relative to the start of the table's content. */
  offset: number
  colwidth: number[]
}

function sameWidths(left: unknown, right: readonly number[]): boolean {
  return Array.isArray(left) &&
    left.length === right.length &&
    left.every((width, index) => width === right[index])
}

/**
 * Builds the single transaction's cell updates for a resized grid column.
 *
 * Only cells covering the target column are touched. A merged cell gets every width it
 * spans (never zero placeholders), while legacy full-table `colwidth` lists keep their full
 * shape. Cells for all other columns retain their existing attributes.
 */
export function planTableColumnWidthUpdates(
  table: PMNode,
  widths: readonly number[],
  targetColumn: number,
): CellColwidthUpdate[] | null {
  const map = TableMap.get(table)
  if (
    !validWidths(widths, map.width) ||
    !Number.isInteger(targetColumn) ||
    targetColumn < 0 ||
    targetColumn >= map.width
  ) {
    return null
  }
  const seen = new Set<number>()
  const updates: CellColwidthUpdate[] = []
  for (let row = 0; row < map.height; row++) {
    const offset = map.map[row * map.width + targetColumn]
    if (offset == null || seen.has(offset)) continue
    seen.add(offset)
    const cell = table.nodeAt(offset)
    if (!cell) return null
    const rect = map.findCell(offset)
    const colspan = rect.right - rect.left
    const current = cell.attrs.colwidth
    const fullTableList = Array.isArray(current) &&
      current.length === map.width &&
      current.length > colspan
    const next = fullTableList
      ? widths.slice()
      : widths.slice(rect.left, rect.right)
    if (!validWidths(next, fullTableList ? map.width : colspan)) return null
    if (!sameWidths(current, next)) updates.push({ offset, colwidth: next })
  }
  return updates
}

function attrsEqualIgnoringColwidth(left: PMNode, right: PMNode): boolean {
  const keys = new Set([...Object.keys(left.attrs), ...Object.keys(right.attrs)])
  const role = (left.type.spec as { tableRole?: string }).tableRole
  for (const key of keys) {
    if ((role === 'cell' || role === 'header_cell') && key === 'colwidth') continue
    if (JSON.stringify(left.attrs[key]) !== JSON.stringify(right.attrs[key])) return false
  }
  return true
}

/** True when two documents differ only in table-cell `colwidth` arrays. */
export function documentsDifferOnlyByColwidth(before: PMNode, after: PMNode): boolean {
  const sameIgnoringColwidth = (left: PMNode, right: PMNode): boolean => {
    if (left.type !== right.type || left.isText !== right.isText || left.isLeaf !== right.isLeaf) return false
    if (!attrsEqualIgnoringColwidth(left, right)) return false
    if (left.isText) {
      if (left.text !== right.text || left.marks.length !== right.marks.length) return false
      return left.marks.every((mark, index) => mark.eq(right.marks[index] as typeof mark))
    }
    if (left.childCount !== right.childCount) return false
    for (let index = 0; index < left.childCount; index++) {
      if (!sameIgnoringColwidth(left.child(index), right.child(index))) return false
    }
    return true
  }
  return !before.eq(after) && sameIgnoringColwidth(before, after)
}
