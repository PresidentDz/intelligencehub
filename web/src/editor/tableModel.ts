/**
 * Shared pure rules for article tables (PRD editor-table-feishu-parity §4.3).
 *
 * One source of truth for the cell background palette, alignment validation, the serial
 * column numbering, table grid layout and column-width arithmetic. The editor schema,
 * the PDF / Word / Markdown exporters and the clipboard copy path all call into this
 * module; it has no DOM dependency so it runs under `npm run test:board` in plain Node.
 */

/** 知序旧 3 色：存量文档必须继续合法（F-07）。 */
export const LEGACY_CELL_BG_COLORS = ['#fff2cc', '#d9ead3', '#cfe2f3'] as const

/**
 * 飞书实测 16 色（T1 §6「单元格背景色」）：浅色行 8 项 + 深色行 8 项。
 * `rgb(...)` 记录归一为等价的小写 hex；`rgba(...)` 透明度保留原值，不得用近似色替代。
 */
export const FEISHU_CELL_BG_COLORS = [
  '#ffffff',
  'rgba(239,240,241,.6)',
  '#fde2e2',
  '#feead2',
  '#ffffcc',
  '#d9f5d6',
  '#e1eaff',
  '#ece2fe',
  'rgba(222,224,227,.7)',
  'rgba(187,191,196,.5)',
  '#fbbfbc',
  '#fed4a4',
  '#fffca3',
  '#b7edb1',
  '#bacefd',
  '#cdb2fa',
] as const

export const CELL_BG_COLORS = [...LEGACY_CELL_BG_COLORS, ...FEISHU_CELL_BG_COLORS] as const
export type CellBgColor = (typeof CELL_BG_COLORS)[number]

export const TEXT_ALIGN_VALUES = ['left', 'center', 'right'] as const
export type CellTextAlign = (typeof TEXT_ALIGN_VALUES)[number]

export const VERTICAL_ALIGN_VALUES = ['top', 'middle', 'bottom'] as const
export type CellVerticalAlign = (typeof VERTICAL_ALIGN_VALUES)[number]

export const SERIAL_HEADER_TEXT = '序号'
/** 序号列在编辑器/导出中的固定宽度（与 editor.css 的 48px 对齐）。 */
export const SERIAL_COLUMN_WIDTH = 48
/** 单元格没有 colwidth 时的默认占位宽度（与编辑器 CSS 的 120px 对齐）。 */
export const DEFAULT_COLUMN_WIDTH = 120
/** 表头单元格在 Word 中的默认底纹（--table-head-bg）。 */
export const TABLE_HEADER_FILL = 'F5F6F7'

const BG_COLOR_SET = new Set<string>(CELL_BG_COLORS)
const TEXT_ALIGN_SET = new Set<string>(TEXT_ALIGN_VALUES)
const VERTICAL_ALIGN_SET = new Set<string>(VERTICAL_ALIGN_VALUES)

/**
 * Canonical storage form of a cell background colour (lowercase hex, compact rgba), or
 * null when the value is not in the allowed palette. The Java HtmlSanitizer applies the
 * same normalisation before persisting.
 */
export function normalizeBgColor(value: unknown): CellBgColor | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return null
  let canonical = trimmed
  if (trimmed.startsWith('rgba')) {
    canonical = trimmed.replace(/\s+/g, '').replace(/,0\./g, ',.')
  }
  return BG_COLOR_SET.has(canonical) ? (canonical as CellBgColor) : null
}

export function isValidBgColor(value: unknown): boolean {
  return normalizeBgColor(value) !== null
}

export function normalizeTextAlign(value: unknown): CellTextAlign | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return TEXT_ALIGN_SET.has(normalized) ? (normalized as CellTextAlign) : null
}

export function isValidTextAlign(value: unknown): boolean {
  return normalizeTextAlign(value) !== null
}

export function normalizeValign(value: unknown): CellVerticalAlign | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  return VERTICAL_ALIGN_SET.has(normalized) ? (normalized as CellVerticalAlign) : null
}

export function isValidValign(value: unknown): boolean {
  return normalizeValign(value) !== null
}

/**
 * 6-digit Word `w:shd` fill for a palette colour. Hex values drop the `#`; translucent
 * rgba values are composited over white (Word cannot store alpha in a character fill).
 */
export function bgColorToWordFill(value: unknown): string | null {
  const color = normalizeBgColor(value)
  if (!color) return null
  if (color.startsWith('#')) return color.slice(1).toUpperCase()
  const match = /^rgba\((\d+),(\d+),(\d+),\.?(\d+)\)$/.exec(color)
  if (!match) return null
  const alpha = Number.parseFloat(`0.${match[4]}`)
  return [match[1], match[2], match[3]]
    .map((part) => {
      const channel = Number(part)
      const blended = Math.round(channel * alpha + 255 * (1 - alpha))
      return Math.min(255, Math.max(0, blended)).toString(16).padStart(2, '0')
    })
    .join('')
    .toUpperCase()
}

export interface CellStyleAttributes {
  backgroundColor?: unknown
  textAlign?: unknown
  verticalAlign?: unknown
}

/** Inline CSS written into copied `text/html` alongside the canonical data attributes. */
export function cellInlineStyle(attrs: CellStyleAttributes): string {
  const parts: string[] = []
  const background = normalizeBgColor(attrs.backgroundColor)
  if (background) parts.push(`background-color: ${background}`)
  const textAlign = normalizeTextAlign(attrs.textAlign)
  if (textAlign) parts.push(`text-align: ${textAlign}`)
  const verticalAlign = normalizeValign(attrs.verticalAlign)
  if (verticalAlign) parts.push(`vertical-align: ${verticalAlign}`)
  return parts.join('; ')
}

export interface TableCellShape {
  type?: string
  /** Some callers (plain DOM adapters) only know whether a cell is a header. */
  header?: boolean
  colspan?: number | string | null
  rowspan?: number | string | null
  /** Tiptap stores one number per spanned column; HTML uses a comma separated list. */
  colwidth?: number | number[] | string | null
}

export interface TableRowShape {
  cells: TableCellShape[]
}

export function isHeaderCell(cell: { type?: string; header?: boolean } | null | undefined): boolean {
  if (!cell) return false
  if (cell.header === true) return true
  return cell.type === 'th' || cell.type === 'tableHeader' || cell.type === 'header_cell'
}

function positiveInt(value: unknown, fallback: number): number {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback
}

export interface TableLayoutRow {
  /** Grid column each cell of this row starts at (merged cells from earlier rows are skipped). */
  starts: number[]
  /** Whether some cell in this row has its top-left corner at column 0. */
  hasColumnZeroAnchor: boolean
  /** Index of that cell in the row, or -1 when an earlier row's rowspan covers column 0. */
  columnZeroCellIndex: number
}

export interface TableLayout {
  columns: number
  rows: TableLayoutRow[]
}

/** Resolves the cell grid of a table, honouring colspan / rowspan. */
export function layoutTableRows(rows: TableRowShape[]): TableLayout {
  let active: number[] = []
  const layoutRows: TableLayoutRow[] = []
  let columns = 0
  for (const row of rows) {
    const cells = row.cells ?? []
    const starts: number[] = []
    const nextActive: number[] = []
    for (let column = 0; column < active.length; column++) {
      const left = (active[column] ?? 0) - 1
      if (left > 0) nextActive[column] = left
    }
    let column = 0
    for (const cell of cells) {
      while ((active[column] ?? 0) > 0) column++
      starts.push(column)
      const colspan = positiveInt(cell.colspan, 1)
      const rowspan = positiveInt(cell.rowspan, 1)
      if (rowspan > 1) {
        for (let covered = column; covered < column + colspan; covered++) {
          nextActive[covered] = Math.max(nextActive[covered] ?? 0, rowspan - 1)
        }
      }
      column += colspan
      if (column > columns) columns = column
    }
    for (let covered = 0; covered < active.length; covered++) {
      if ((active[covered] ?? 0) > 0 && covered + 1 > columns) columns = covered + 1
    }
    const columnZeroCellIndex = starts.indexOf(0)
    layoutRows.push({ starts, hasColumnZeroAnchor: columnZeroCellIndex >= 0, columnZeroCellIndex })
    active = nextActive
  }
  return { columns, rows: layoutRows }
}

/**
 * Expands merged cells into a rectangular grid. Anchor cells sit at their top-left
 * position; cells covered by a colspan/rowspan become `null` (exporters render them empty).
 */
export function expandTableGrid<T extends TableCellShape>(
  rows: { cells: T[] }[],
): { columns: number; starts: number[][]; grid: (T | null)[][] } {
  const layout = layoutTableRows(rows)
  const grid: (T | null)[][] = rows.map((row, rowIndex) => {
    const line: (T | null)[] = Array.from({ length: layout.columns }, () => null)
    const starts = layout.rows[rowIndex]?.starts ?? []
    row.cells.forEach((cell, cellIndex) => {
      const start = starts[cellIndex]
      if (start != null && start < layout.columns) line[start] = cell
    })
    return line
  })
  return { columns: layout.columns, starts: layout.rows.map((row) => row.starts), grid }
}

export interface SerialRowPlan extends TableLayoutRow {
  isHeaderRow: boolean
  /** Visible text for the serial cell of this row; null when column 0 is covered by a rowspan. */
  label: string | null
}

/**
 * Serial column labels derived from row order (F-06, §4.1.5):
 * - when the first row is a header row (every cell is `th`), its serial cell shows 「序号」
 *   and is not counted;
 * - data rows are numbered from 1 by their row position;
 * - a serial cell merged across several rows shows its label once on the anchor row and
 *   leaves the covered rows empty;
 * - non-serial tables produce `null`.
 */
export function tableSerialPlan(serial: boolean, rows: TableRowShape[]): SerialRowPlan[] | null {
  if (!serial) return null
  const layout = layoutTableRows(rows)
  if (layout.rows.length === 0) return []
  const headerRow = (rows[0]?.cells.length ?? 0) > 0 && rows[0].cells.every(isHeaderCell)
  return layout.rows.map((rowLayout, rowIndex) => {
    const isHeaderRow = rowIndex === 0 && headerRow
    let label: string | null = null
    if (rowLayout.hasColumnZeroAnchor) {
      label = isHeaderRow ? SERIAL_HEADER_TEXT : String(headerRow ? rowIndex : rowIndex + 1)
    }
    return { ...rowLayout, isHeaderRow, label }
  })
}

/**
 * Parses a `colwidth` value (Tiptap number/array or HTML comma separated attribute) into
 * per-column pixel widths, or null when it carries no usable widths.
 */
export function parseColwidth(value: unknown): number[] | null {
  let parts: unknown[]
  if (Array.isArray(value)) parts = value
  else if (typeof value === 'number') parts = [value]
  else if (typeof value === 'string' && value.trim()) parts = value.split(',')
  else return null
  if (parts.length === 0) return null
  const numbers = parts.map((part) => Number.parseFloat(String(part).trim()))
  if (!numbers.every((number) => Number.isFinite(number) && number > 0)) return null
  return numbers.map((number) => Math.max(1, Math.round(number)))
}

export interface ResolvedColumnWidths {
  widths: number[]
  /** True when at least one cell carried a usable `colwidth`. */
  fromColwidth: boolean
}

/**
 * Column widths in CSS pixels derived from `colwidth` attributes. When only some columns
 * carry widths, missing ones get the serial column width (48px for the serial column) or the
 * average of the known widths. Returns null when no column carries a width so callers can
 * fall back to their existing equal distribution (Word) / full-width layout (PDF).
 */
export function resolveColumnWidthsPx(
  rows: TableRowShape[],
  options: { serial?: boolean } = {},
): ResolvedColumnWidths | null {
  const layout = layoutTableRows(rows)
  if (layout.columns <= 0) return null
  const widths: (number | null)[] = Array.from({ length: layout.columns }, () => null)
  let found = false
  rows.forEach((row, rowIndex) => {
    const rowLayout = layout.rows[rowIndex]
    row.cells.forEach((cell, cellIndex) => {
      const start = rowLayout?.starts[cellIndex]
      if (start == null) return
      const cellWidths = parseColwidth(cell.colwidth)
      if (!cellWidths) return
      const colspan = positiveInt(cell.colspan, 1)
      // Tiptap stores one width per spanned column (`[150]` / `[150,100]`). Older documents
      // and QA fixtures sometimes write the whole table's column list on every cell
      // (`colwidth="48,150,100,100,100"`); when that list is longer than the cell's span and
      // matches the table width, index it by the cell's absolute start column instead.
      const fullTableList = cellWidths.length > colspan && cellWidths.length === layout.columns
      for (let offset = 0; offset < colspan; offset++) {
        const width = fullTableList ? cellWidths[start + offset] : cellWidths[offset]
        if (width && widths[start + offset] == null) {
          widths[start + offset] = width
          found = true
        }
      }
    })
  })
  if (!found) return null
  const known = widths.filter((width): width is number => width != null)
  const average = known.length ? Math.max(1, Math.round(known.reduce((sum, width) => sum + width, 0) / known.length)) : DEFAULT_COLUMN_WIDTH
  const filled = widths.map((width, column) => {
    if (width != null) return width
    if (column === 0 && options.serial) return SERIAL_COLUMN_WIDTH
    return average || DEFAULT_COLUMN_WIDTH
  })
  return { widths: filled, fromColwidth: true }
}

/**
 * Apportions `target` units across widths by cumulative proportional boundaries. Rounding
 * error never accumulates: every column stays within 1 unit of its exact share (the Word
 * exporter relies on this for `tblGrid` / `tcW` DXA widths, PRD §10-4).
 */
function apportionWidths(widths: number[], target: number): number[] {
  if (widths.length === 0) return []
  if (target <= widths.length) return widths.map(() => 1)
  const sum = widths.reduce((acc, width) => acc + width, 0)
  if (sum <= 0) {
    const base = Math.floor(target / widths.length)
    return widths.map((_, index) => (index === widths.length - 1 ? target - base * (widths.length - 1) : base))
  }
  const out: number[] = []
  let cumulative = 0
  let previous = 0
  widths.forEach((width, index) => {
    cumulative += width
    const boundary = index === widths.length - 1 ? target : Math.round((cumulative * target) / sum)
    const value = Math.max(1, boundary - previous)
    previous += value
    out.push(value)
  })
  return out
}

/** Scales column widths proportionally when their total exceeds `maxWidth`. */
export function scaleColumnWidths(widths: number[], maxWidth: number): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0)
  if (total <= maxWidth || total <= 0 || maxWidth <= 0) return widths.slice()
  return apportionWidths(widths, maxWidth)
}

/** Scales widths proportionally onto a fixed total (e.g. Word DXA content width). */
export function scaleWidthsToTotal(widths: number[], total: number): number[] {
  if (widths.length === 0) return []
  return apportionWidths(widths, total)
}

/** Tab separated rows joined by newlines (Excel / Word clipboard convention). */
export function gridToTsv(rows: string[][]): string {
  return rows.map((row) => row.join('\t')).join('\n')
}

export interface TableNodeLike {
  type?: string
  attrs?: Record<string, any>
  content?: TableNodeLike[]
}

/** Cell shapes of a Tiptap JSON table node, ready for layout / serial / width rules. */
export function rowsFromTableNode(node: { content?: { content?: TableNodeLike[] }[] }): TableRowShape[] {
  return (node.content ?? []).map((row) => ({
    cells: (row.content ?? []).map((cell) => ({
      type: cell.type,
      header: cell.attrs?.header,
      colspan: cell.attrs?.colspan,
      rowspan: cell.attrs?.rowspan,
      colwidth: cell.attrs?.colwidth,
    })),
  }))
}
