/**
 * Pure interaction rules for article tables (PRD editor-table-feishu-parity P1: F-10～F-16,
 * F-22). Kept DOM-free so the block menu state, title row/column toggles, selection
 * classification, cell attribute summaries and the equalize-column-widths plan can be
 * exercised under `npm run test:board`.
 */
import {
  DEFAULT_COLUMN_WIDTH,
  FEISHU_CELL_BG_COLORS,
  SERIAL_COLUMN_WIDTH,
  isHeaderCell,
  layoutTableRows,
  resolveColumnWidthsPx,
  type CellTextAlign,
  type CellVerticalAlign,
  type TableCellShape,
  type TableRowShape,
} from './tableModel'
import type { CellBlockType } from './tableTextBlocks'

/** Human readable names aligned with `FEISHU_CELL_BG_COLORS` (two rows of 8). */
export const FEISHU_CELL_BG_COLOR_NAMES = [
  '白色',
  '浅灰',
  '浅红',
  '浅橙',
  '浅黄',
  '浅绿',
  '浅蓝',
  '浅紫',
  '深灰',
  '灰蓝',
  '红',
  '橙',
  '黄',
  '绿',
  '蓝',
  '紫',
] as const

/** Palette rows for the cell background popover: 2 × 8 Feishu colours (F-11). */
export const FEISHU_CELL_BG_ROWS: readonly (readonly string[])[] = [
  FEISHU_CELL_BG_COLORS.slice(0, 8),
  FEISHU_CELL_BG_COLORS.slice(8, 16),
]

export interface TableMenuCellShape extends TableCellShape {
  stickyColumn?: boolean
}

export interface TableMenuRowShape extends TableRowShape {
  cells: TableMenuCellShape[]
  stickyRow?: boolean
}

export interface TableMenuNodeLike {
  content?: {
    attrs?: Record<string, unknown> | null
    content?: { type?: string; attrs?: Record<string, unknown> | null }[]
  }[]
}

/** Extracts the grid + sticky flags a Tiptap table node exposes to the menu rules. */
export function rowsForTableMenu(node: TableMenuNodeLike | null | undefined): TableMenuRowShape[] {
  return (node?.content ?? []).map((row) => ({
    stickyRow: row.attrs?.stickyRow === true,
    cells: (row.content ?? []).map((cell) => ({
      type: cell.type,
      header: cell.attrs?.header === true,
      colspan: cell.attrs?.colspan as TableCellShape['colspan'],
      rowspan: cell.attrs?.rowspan as TableCellShape['rowspan'],
      colwidth: cell.attrs?.colwidth as TableCellShape['colwidth'],
      stickyColumn: cell.attrs?.stickyColumn === true,
    })),
  }))
}

function positiveSpan(value: unknown): number {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 1
}

interface CellSpan {
  row: number
  column: number
  rowspan: number
  colspan: number
  cell: TableMenuCellShape
}

function cellSpans(rows: TableRowShape[]): CellSpan[] {
  const layout = layoutTableRows(rows)
  const spans: CellSpan[] = []
  rows.forEach((row, rowIndex) => {
    const starts = layout.rows[rowIndex]?.starts ?? []
    row.cells.forEach((cell, cellIndex) => {
      const column = starts[cellIndex]
      if (column == null) return
      spans.push({
        row: rowIndex,
        column,
        rowspan: positiveSpan(cell.rowspan),
        colspan: positiveSpan(cell.colspan),
        cell: cell as TableMenuCellShape,
      })
    })
  })
  return spans
}

// --- F-15 equalize column widths -----------------------------------------------------

export interface EqualizeColumnWidthsOptions {
  serial?: boolean
}

/**
 * Equal distribution of the data columns' current total width.
 *
 * - the serial column keeps its width (48px by default) and is never part of the split;
 * - tables with zero or one data column are left untouched (`null`);
 * - rounding remainders go to the leftmost columns so the total width is preserved.
 */
export function equalizeColumnWidths(
  rows: TableRowShape[],
  options: EqualizeColumnWidthsOptions = {},
): number[] | null {
  const layout = layoutTableRows(rows)
  const columns = layout.columns
  if (columns <= 0) return null
  const serial = options.serial === true
  const resolved = resolveColumnWidthsPx(rows, { serial })
  const widths = resolved
    ? resolved.widths.slice()
    : Array.from({ length: columns }, (_, index) =>
      serial && index === 0 ? SERIAL_COLUMN_WIDTH : DEFAULT_COLUMN_WIDTH,
    )
  const start = serial ? 1 : 0
  const dataColumns = columns - start
  if (dataColumns <= 1) return null
  let total = 0
  for (let index = start; index < columns; index++) total += widths[index] ?? 0
  if (total <= 0) return null
  const base = Math.floor(total / dataColumns)
  let remainder = total - base * dataColumns
  const next = widths.slice()
  for (let index = start; index < columns; index++) {
    next[index] = base + (remainder > 0 ? 1 : 0)
    if (remainder > 0) remainder -= 1
  }
  return next
}

/** Per-cell `colwidth` array for a cell starting at `startColumn` and spanning `colspan`. */
export function colwidthForCell(
  widths: number[],
  startColumn: number,
  colspan = 1,
): number[] | null {
  const span = positiveSpan(colspan)
  if (startColumn < 0) return null
  const slice = widths.slice(startColumn, startColumn + span)
  if (slice.length !== span) return null
  if (!slice.every((width) => Number.isFinite(width) && width > 0)) return null
  return slice.map((width) => Math.max(1, Math.round(width)))
}

// --- F-13/F-14 block menu state and header / title toggles ---------------------------

export interface LegacyStickyFlags {
  row: boolean
  column: boolean
}

export function parseLegacyStickyHeader(value: unknown): LegacyStickyFlags {
  const normalized = typeof value === 'string' ? value.toLowerCase() : ''
  return {
    row: normalized === 'row' || normalized === 'both',
    column: normalized === 'column' || normalized === 'both',
  }
}

export interface TableBlockMenuOptions {
  serial?: boolean
  legacyStickyHeader?: string
}

export interface TableBlockMenuState {
  serial: boolean
  firstRowHeader: boolean
  firstRowSticky: boolean
  firstColumnHeader: boolean
  /** 标题行 = 首行 th 且首行吸顶 (PRD F-14). */
  titleRow: boolean
  /** 标题列 = 首列（跳过序号列）th，不涉及吸顶. */
  titleColumn: boolean
}

function firstColumnIsHeader(rows: TableRowShape[], columnIndex: number): boolean {
  if (rows.length === 0 || columnIndex < 0) return false
  const layout = layoutTableRows(rows)
  if (columnIndex >= layout.columns) return false
  const covered = new Set<number>()
  for (const span of cellSpans(rows)) {
    if (span.column <= columnIndex && columnIndex < span.column + span.colspan) {
      if (!isHeaderCell(span.cell)) return false
      for (let row = span.row; row < Math.min(rows.length, span.row + span.rowspan); row++) {
        covered.add(row)
      }
    }
  }
  return covered.size === rows.length
}

export function tableBlockMenuState(
  rows: TableMenuRowShape[],
  options: TableBlockMenuOptions = {},
): TableBlockMenuState {
  const serial = options.serial === true
  const firstRow = rows[0]
  const firstRowHeader = !!firstRow && firstRow.cells.length > 0 && firstRow.cells.every(isHeaderCell)
  const legacy = parseLegacyStickyHeader(options.legacyStickyHeader)
  const firstRowSticky = !!firstRow && (firstRow.stickyRow === true || legacy.row)
  const firstColumnHeader = firstColumnIsHeader(rows, serial ? 1 : 0)
  return {
    serial,
    firstRowHeader,
    firstRowSticky,
    firstColumnHeader,
    titleRow: firstRowHeader && firstRowSticky,
    titleColumn: firstColumnHeader,
  }
}

export interface TableStickyFlags {
  rows: number[]
  columns: number[]
}

/** Effective per-row / per-column sticky flags, migrating legacy `data-sticky-header`. */
export function effectiveStickyFlags(
  rows: TableMenuRowShape[],
  options: TableBlockMenuOptions = {},
): TableStickyFlags {
  const stickyRows = new Set<number>()
  const stickyColumns = new Set<number>()
  rows.forEach((row, rowIndex) => {
    if (row.stickyRow === true) stickyRows.add(rowIndex)
  })
  for (const span of cellSpans(rows)) {
    if (!span.cell.stickyColumn) continue
    for (let column = span.column; column < span.column + span.colspan; column++) {
      stickyColumns.add(column)
    }
  }
  const legacy = parseLegacyStickyHeader(options.legacyStickyHeader)
  if (legacy.row) stickyRows.add(0)
  if (legacy.column) stickyColumns.add(0)
  return {
    rows: [...stickyRows].sort((a, b) => a - b),
    columns: [...stickyColumns].sort((a, b) => a - b),
  }
}

export interface TitleRowTogglePlan {
  /** Whether the title row is being turned on. */
  enable: boolean
  headerRow: boolean
  headerColumn: boolean
  stickyRows: number[]
  stickyColumns: number[]
  /** Legacy `data-sticky-header` must be reset once the explicit flags are written. */
  clearLegacy: boolean
}

/**
 * 标题行 toggle (PRD F-14): turning it on makes the first row a header row AND the
 * sticky row (replacing any previous sticky row); turning it off removes both while
 * preserving an independent sticky column / column header setting.
 */
export function planTitleRowToggle(
  rows: TableMenuRowShape[],
  options: TableBlockMenuOptions = {},
): TitleRowTogglePlan {
  const state = tableBlockMenuState(rows, options)
  const sticky = effectiveStickyFlags(rows, options)
  const legacy = parseLegacyStickyHeader(options.legacyStickyHeader)
  const enable = !state.titleRow
  return {
    enable,
    headerRow: enable,
    headerColumn: state.firstColumnHeader,
    stickyRows: enable ? [0] : [],
    stickyColumns: sticky.columns,
    clearLegacy: legacy.row || legacy.column,
  }
}

export interface TitleColumnTogglePlan {
  enable: boolean
  headerRow: boolean
  headerColumn: boolean
}

/** 标题列 toggle: only flips the first column header (skipping the serial column), no sticky. */
export function planTitleColumnToggle(
  rows: TableMenuRowShape[],
  options: TableBlockMenuOptions = {},
): TitleColumnTogglePlan {
  const state = tableBlockMenuState(rows, options)
  const enable = !state.titleColumn
  return {
    enable,
    headerRow: state.firstRowHeader,
    headerColumn: enable,
  }
}

export interface TableHeaderFlags {
  row: boolean
  column: boolean
}

/**
 * Which cells should be `th` after applying the header row / header column toggles.
 * Mirrors the existing independent 「表头行」「表头列」 buttons (cell index based, serial
 * column skipped for the header column).
 */
export function planTableHeaderCells(
  rows: TableRowShape[],
  flags: TableHeaderFlags,
  options: { serial?: boolean } = {},
): boolean[][] {
  const headerColumnIndex = options.serial ? 1 : 0
  return rows.map((row, rowIndex) =>
    row.cells.map((_, cellIndex) =>
      (flags.row && rowIndex === 0) || (flags.column && cellIndex === headerColumnIndex),
    ),
  )
}

// --- F-10/F-16 selection classification ---------------------------------------------

export type TableToolbarMode = 'text' | 'region' | 'row' | 'column' | 'all'

export interface SelectionRectLike {
  top: number
  bottom: number
  left: number
  right: number
}

/**
 * Intersection of arbitrary DOM-like rectangles. Returns null when there is no visible
 * area, so callers can hide controls instead of anchoring them to off-screen table edges.
 */
export function intersectTableRects(
  ...rects: Array<SelectionRectLike | null | undefined>
): SelectionRectLike | null {
  let top = -Infinity
  let bottom = Infinity
  let left = -Infinity
  let right = Infinity
  let count = 0
  for (const rect of rects) {
    if (!rect) continue
    if (
      !Number.isFinite(rect.top) ||
      !Number.isFinite(rect.bottom) ||
      !Number.isFinite(rect.left) ||
      !Number.isFinite(rect.right)
    ) return null
    top = Math.max(top, rect.top)
    bottom = Math.min(bottom, rect.bottom)
    left = Math.max(left, rect.left)
    right = Math.min(right, rect.right)
    count += 1
  }
  if (count === 0 || bottom <= top || right <= left) return null
  return { top, bottom, left, right }
}

export interface TableRevealScrollInput {
  /** Target cell in client coordinates. */
  rectTop: number
  rectBottom: number
  viewportTop: number
  viewportBottom: number
  scrollTop: number
  maxScrollTop: number
  /** Sticky header and/or floating toolbar reserved at the top of the reading viewport. */
  topInset?: number
  bottomInset?: number
}

/**
 * Minimal page-scroll adjustment that reveals a cell inside the safe reading rectangle.
 * Only moves when the cell crosses the viewport edge; clamps at the page boundaries.
 */
export function tableRevealScrollTop(input: TableRevealScrollInput): number {
  const finite = [
    input.rectTop,
    input.rectBottom,
    input.viewportTop,
    input.viewportBottom,
    input.scrollTop,
    input.maxScrollTop,
  ].every(Number.isFinite)
  if (!finite) return Number.isFinite(input.scrollTop) ? input.scrollTop : 0
  const maxScrollTop = Math.max(0, input.maxScrollTop)
  const current = Math.min(maxScrollTop, Math.max(0, input.scrollTop))
  const topInset = Number.isFinite(input.topInset) ? Math.max(0, input.topInset ?? 0) : 0
  const bottomInset = Number.isFinite(input.bottomInset) ? Math.max(0, input.bottomInset ?? 0) : 0
  const safeTop = input.viewportTop + topInset
  const safeBottom = input.viewportBottom - bottomInset
  let next = current
  if (safeBottom <= safeTop) {
    if (input.rectTop < input.viewportTop) next = current - (input.viewportTop - input.rectTop)
    else if (input.rectBottom > input.viewportBottom) next = current + (input.rectBottom - input.viewportBottom)
  } else if (input.rectTop < safeTop) {
    next = current - (safeTop - input.rectTop)
  } else if (input.rectBottom > safeBottom) {
    next = current + (input.rectBottom - safeBottom)
  }
  return Math.min(maxScrollTop, Math.max(0, next))
}

export interface TableHorizontalRevealInput {
  rectLeft: number
  rectRight: number
  viewportLeft: number
  viewportRight: number
  scrollLeft: number
  maxScrollLeft: number
  leftInset?: number
  rightInset?: number
}

/**
 * Minimal local horizontal scroll inside a wide table, keeping the target cell clear of a
 * sticky column. Vertical page position is never touched by this calculation.
 */
export function tableRevealScrollLeft(input: TableHorizontalRevealInput): number {
  const finite = [
    input.rectLeft,
    input.rectRight,
    input.viewportLeft,
    input.viewportRight,
    input.scrollLeft,
    input.maxScrollLeft,
  ].every(Number.isFinite)
  if (!finite) return Number.isFinite(input.scrollLeft) ? input.scrollLeft : 0
  const maxScrollLeft = Math.max(0, input.maxScrollLeft)
  const current = Math.min(maxScrollLeft, Math.max(0, input.scrollLeft))
  const leftInset = Number.isFinite(input.leftInset) ? Math.max(0, input.leftInset ?? 0) : 0
  const rightInset = Number.isFinite(input.rightInset) ? Math.max(0, input.rightInset ?? 0) : 0
  const safeLeft = input.viewportLeft + leftInset
  const safeRight = input.viewportRight - rightInset
  let next = current
  if (safeRight <= safeLeft) {
    if (input.rectLeft < input.viewportLeft) next = current - (input.viewportLeft - input.rectLeft)
    else if (input.rectRight > input.viewportRight) next = current + (input.rectRight - input.viewportRight)
  } else if (input.rectLeft < safeLeft) {
    next = current - (safeLeft - input.rectLeft)
  } else if (input.rectRight > safeRight) {
    next = current + (input.rectRight - safeRight)
  }
  return Math.min(maxScrollLeft, Math.max(0, next))
}

/**
 * Floating table toolbar reference rectangle. A visible selection stays anchored to its
 * own box; a long selection crossing the viewport collapses to its visible top edge so the
 * toolbar cannot be pushed above the page by a huge off-screen bounding box.
 */
export function tableToolbarAnchorRect(
  selection: SelectionRectLike | null | undefined,
  visibleTable: SelectionRectLike,
  maxAnchorHeight = 160,
): SelectionRectLike {
  const clipped = selection ? intersectTableRects(selection, visibleTable) : null
  const rect = clipped ?? visibleTable
  const maxHeight = Number.isFinite(maxAnchorHeight) ? Math.max(0, maxAnchorHeight) : 160
  return {
    top: rect.top,
    bottom: rect.bottom - rect.top <= maxHeight ? rect.bottom : rect.top,
    left: rect.left,
    right: rect.right,
  }
}

// --- F-13/F-205 single table entry handle -------------------------------------------

export type BlockHandleKind = 'table' | 'code' | 'board' | 'divider'

export interface BlockHandleBehavior {
  kind: BlockHandleKind
  /** `handle` means the block drag handle is the one and only visible menu entry. */
  menuEntry: 'handle' | 'none'
  /** The legacy separate `.table-block-menu-trigger` button is never rendered. */
  separateMenuTrigger: false
  clickAction: 'toggle-menu' | 'none'
  dragAction: 'drag-block'
  /** Whether the handle renders the six-dot grip beside its block icon. */
  showGrip: boolean
  ariaHasPopup?: 'menu'
  ariaExpanded?: boolean
}

/**
 * A table exposes its block menu through the existing drag handle instead of a second
 * icon, so there is never more than one visible entry per table. Other block kinds keep
 * their drag-only handle.
 */
export function resolveBlockHandleBehavior(
  kind: BlockHandleKind,
  menuOpen: boolean,
): BlockHandleBehavior {
  if (kind !== 'table') {
    return {
      kind,
      menuEntry: 'none',
      separateMenuTrigger: false,
      clickAction: 'none',
      dragAction: 'drag-block',
      showGrip: true,
    }
  }
  return {
    kind,
    menuEntry: 'handle',
    separateMenuTrigger: false,
    clickAction: 'toggle-menu',
    dragAction: 'drag-block',
    // The table handle is a single table icon; a grip would read as a second icon.
    showGrip: false,
    ariaHasPopup: 'menu',
    ariaExpanded: menuOpen === true,
  }
}

export type BlockHandleGestureOutcome = 'toggle-menu' | 'drag' | 'ignore'

export interface BlockHandleGestureInput {
  kind: BlockHandleKind
  /** Whether pointer travel crossed the drag threshold. */
  moved: boolean
  cancelled?: boolean
  /** Primary pointer button is 0; keyboard/assistive activation leaves it undefined. */
  button?: number
}

/**
 * Resolves a completed primary-pointer gesture on the unified handle: an unmoved press
 * toggles the table menu, travel drags the block, and cancelling never opens the menu.
 * Drag-only block handles ignore a plain click.
 */
export function resolveBlockHandleGesture(input: BlockHandleGestureInput): BlockHandleGestureOutcome {
  if (input.cancelled) return 'ignore'
  if (input.kind !== 'table') return input.moved ? 'drag' : 'ignore'
  if (input.button != null && input.button !== 0) return 'ignore'
  return input.moved ? 'drag' : 'toggle-menu'
}

export interface TableHandleMenuPlacementInput {
  handleTop: number
  handleLeft: number
  handleHeight: number
  containerWidth: number
  menuWidth: number
  gap?: number
  edgePadding?: number
}

export interface TableHandleMenuPlacement {
  menuTop: number
  menuLeft: number
}

/**
 * Anchors the table menu panel to the single handle's live position. The panel shares
 * the handle's horizontal origin (clamped inside the editor) and opens just below it, so
 * both controls follow the same viewport-clamped anchor while the page scrolls.
 */
export function tableHandleMenuPlacement(
  input: TableHandleMenuPlacementInput,
): TableHandleMenuPlacement | null {
  if (
    ![
      input.handleTop,
      input.handleLeft,
      input.handleHeight,
      input.containerWidth,
      input.menuWidth,
    ].every(Number.isFinite)
  ) return null
  const gap = Number.isFinite(input.gap) ? Math.max(0, input.gap ?? 0) : 4
  const edge = Number.isFinite(input.edgePadding) ? Math.max(0, input.edgePadding ?? 0) : 8
  const maxLeft = Math.max(edge, input.containerWidth - input.menuWidth - edge)
  const menuLeft = Math.min(maxLeft, Math.max(edge, input.handleLeft))
  return {
    menuTop: input.handleTop + input.handleHeight + gap,
    menuLeft,
  }
}

export interface TableSelectionDescription {
  mode: TableToolbarMode
  rowsSelected: boolean
  columnsSelected: boolean
  serialIncluded: boolean
  canMerge: boolean
  canSplit: boolean
  cellCount: number
}

const EMPTY_SELECTION: TableSelectionDescription = {
  mode: 'text',
  rowsSelected: false,
  columnsSelected: false,
  serialIncluded: false,
  canMerge: false,
  canSplit: false,
  cellCount: 0,
}

/**
 * Classifies the current table selection for the unified toolbar (PRD §4.1.2):
 * - `text`: caret / text selection inside a cell;
 * - `row` / `column` / `all`: the selection spans the full table width / height / both;
 * - `region`: any other rectangular CellSelection.
 */
export function describeTableSelection(
  rows: TableRowShape[],
  rect: SelectionRectLike | null | undefined,
  options: { serial?: boolean } = {},
): TableSelectionDescription {
  if (!rect || rect.bottom <= rect.top || rect.right <= rect.left) return { ...EMPTY_SELECTION }
  const layout = layoutTableRows(rows)
  const width = layout.columns
  const height = rows.length
  const top = Math.max(0, Math.floor(rect.top))
  const bottom = Math.min(height, Math.floor(rect.bottom))
  const left = Math.max(0, Math.floor(rect.left))
  const right = Math.min(width, Math.floor(rect.right))
  if (width <= 0 || height <= 0 || bottom <= top || right <= left) return { ...EMPTY_SELECTION }

  const cellCount = (bottom - top) * (right - left)
  const rowsSelected = left === 0 && right === width
  const columnsSelected = top === 0 && bottom === height
  const mode: TableToolbarMode =
    rowsSelected && columnsSelected
      ? 'all'
      : rowsSelected
        ? 'row'
        : columnsSelected
          ? 'column'
          : 'region'
  const serial = options.serial === true
  const serialIncluded = serial && left === 0

  let nonRectangular = false
  let canSplit = false
  const distinctCells = new Set<TableCellShape>()
  for (const span of cellSpans(rows)) {
    const spanBottom = span.row + span.rowspan
    const spanRight = span.column + span.colspan
    const intersects =
      span.row < bottom && spanBottom > top && span.column < right && spanRight > left
    if (!intersects) continue
    distinctCells.add(span.cell)
    if (span.rowspan > 1 || span.colspan > 1) canSplit = true
    if (span.row < top || spanBottom > bottom || span.column < left || spanRight > right) {
      nonRectangular = true
    }
  }
  // Merging needs at least two distinct cells: a single cell (even a merged one spanning
  // several grid slots) cannot be merged again (PRD F-17 / AC-19).
  const canMerge = distinctCells.size >= 2 && !serialIncluded && !nonRectangular
  return { mode, rowsSelected, columnsSelected, serialIncluded, canMerge, canSplit, cellCount }
}

// --- F-11/F-12 cell attribute summaries ---------------------------------------------

export interface AttributeSummary<T> {
  /** The shared value when all cells agree; null when mixed or unset. */
  value: T | null
  mixed: boolean
  count: number
}

/** Uniform-value summary so menus highlight only when every selected cell agrees. */
export function summarizeCellAttribute<T>(
  values: readonly (T | null | undefined)[],
): AttributeSummary<T> {
  if (values.length === 0) return { value: null, mixed: false, count: 0 }
  const first = values[0] ?? null
  let mixed = false
  for (let index = 1; index < values.length; index++) {
    if ((values[index] ?? null) !== first) {
      mixed = true
      break
    }
  }
  return { value: mixed ? null : first, mixed, count: values.length }
}

// --- F-21 sticky row page-scroll compensation ---------------------------------------

export interface TableStickyOffsetInput {
  /** Top of the reading viewport (`.page-scroll` rect top, or 0). */
  viewportTop: number
  /** Top of the table's scroll frame (`.tableWrapper`) in client coordinates. */
  wrapperTop: number
  wrapperHeight: number
  /** Rendered height of the sticky row / header cell. */
  stickyHeight: number
}

/**
 * Extra `top` offset (px) that keeps a row sticky at the reading viewport's top when the
 * page scrolls while the row's own `.tableWrapper` scroll container moves out of view.
 * Clamped to `wrapperHeight - stickyHeight` so the sticky row never leaves the table.
 */
export function tableStickyOffsetPx(input: TableStickyOffsetInput): number {
  const maxOffset = Math.max(0, input.wrapperHeight - input.stickyHeight)
  const offset = Math.min(maxOffset, Math.max(0, input.viewportTop - input.wrapperTop))
  return Number.isFinite(offset) ? Math.round(offset) : 0
}

// --- UI view-model shapes shared by BlockEditor and TableToolbar ----------------------

export type TableCopyState = 'idle' | 'copied' | 'failed'

export interface TableToolbarInfo {
  mode: TableToolbarMode
  hasTextSelection: boolean
  canMerge: boolean
  canSplit: boolean
  serialIncluded: boolean
  rowsSelected: boolean
  columnsSelected: boolean
  /** 「段落样式」回显/可转换状态; null unless a text selection covers one cell block. */
  textBlockStyle: TableTextBlockStyleInfo | null
}

export interface TableTextBlockStyleInfo {
  current: CellBlockType
  available: boolean
  reason: string | null
  /** True when selected cells hold different block types (CellSelection). */
  mixed?: boolean
}

export interface TableToolbarState {
  backgroundColor: string | null
  backgroundColorMixed: boolean
  textAlign: CellTextAlign | null
  textAlignMixed: boolean
  verticalAlign: CellVerticalAlign | null
  verticalAlignMixed: boolean
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  code: boolean
  textColor: string | null
  textColorMixed: boolean
  textHighlight: string | null
  textHighlightMixed: boolean
  link: boolean
  headerRow: boolean
  headerColumn: boolean
  serial: boolean
  stickyRow: boolean
  stickyColumn: boolean
  stickyActive: boolean
  copyState: TableCopyState
}

export type TableToolbarSelectionKind = 'none' | 'text' | 'cell'

export interface TableToolbarVisibilityInput {
  editable: boolean
  selectionKind: TableToolbarSelectionKind
  inTable: boolean
  editorFocused: boolean
  toolbarFocused: boolean
}

/**
 * AC-11 visibility matrix: a bare caret never shows the toolbar; a non-empty text or
 * CellSelection does, including while keyboard focus is inside the toolbar/popover.
 */
export function shouldShowTableToolbar(input: TableToolbarVisibilityInput): boolean {
  if (!input.editable || !input.inTable) return false
  if (input.selectionKind !== 'text' && input.selectionKind !== 'cell') return false
  return input.editorFocused || input.toolbarFocused
}
