/**
 * Pure keyboard routing rules for article tables (PRD editor-table-feishu-parity P1:
 * F-20 / AC-24). Kept DOM-free so Tab / arrow / Mod-A decisions can be unit tested under
 * `npm run test:board`; BlockEditor turns the returned cell coordinates into selections.
 */
import { layoutTableRows, type TableRowShape } from './tableModel'

export interface KeyboardCell {
  row: number
  column: number
  rowspan: number
  colspan: number
}

export interface KeyboardTableLayout {
  width: number
  height: number
  cells: KeyboardCell[]
}

export interface KeyboardMoveOptions {
  /** When true, column 0 is the generated serial column and is skipped. */
  serial?: boolean
}

function positiveSpan(value: unknown): number {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 1
}

/** Builds the row-major anchor list used by the keyboard rules. */
export function keyboardTableLayout(rows: TableRowShape[]): KeyboardTableLayout {
  const layout = layoutTableRows(rows)
  const cells: KeyboardCell[] = []
  rows.forEach((row, rowIndex) => {
    const starts = layout.rows[rowIndex]?.starts ?? []
    row.cells.forEach((cell, cellIndex) => {
      const column = starts[cellIndex]
      if (column == null) return
      cells.push({
        row: rowIndex,
        column,
        rowspan: positiveSpan(cell.rowspan),
        colspan: positiveSpan(cell.colspan),
      })
    })
  })
  cells.sort((a, b) => a.row - b.row || a.column - b.column)
  return { width: layout.columns, height: rows.length, cells }
}

function isSerialCell(cell: KeyboardCell, options: KeyboardMoveOptions): boolean {
  return options.serial === true && cell.column === 0
}

/** Cells reachable by Tab / Shift+Tab / left / right (serial column excluded). */
export function editableKeyboardCells(
  layout: KeyboardTableLayout,
  options: KeyboardMoveOptions = {},
): KeyboardCell[] {
  return layout.cells.filter((cell) => !isSerialCell(cell, options))
}

export type TableTabPlan =
  | { kind: 'cell'; row: number; column: number }
  | { kind: 'append-row'; row: number; column: number }
  | { kind: 'noop' }

function firstEditableColumn(options: KeyboardMoveOptions, width: number): number {
  if (options.serial === true && width > 1) return 1
  return 0
}

/**
 * Tab / Shift+Tab routing (PRD F-20):
 * - forward moves to the next editable cell in reading order (serial column skipped);
 * - from the last editable cell, Tab appends a row and focuses the first editable cell
 *   of the new row (`append-row`);
 * - backward moves to the previous editable cell; on the first cell it is a no-op;
 * - a current position that is not an editable cell (e.g. serial cell) skips forward/back
 *   to the next editable cell relative to its anchor coordinates.
 */
export function planTableTabMove(
  layout: KeyboardTableLayout,
  current: { row: number; column: number },
  direction: 'forward' | 'backward',
  options: KeyboardMoveOptions = {},
): TableTabPlan {
  const cells = editableKeyboardCells(layout, options)
  if (cells.length === 0) return { kind: 'noop' }
  const index = cells.findIndex((cell) => cell.row === current.row && cell.column === current.column)
  if (index < 0) {
    if (direction === 'forward') {
      const next = cells.find((cell) => (
        cell.row > current.row || (cell.row === current.row && cell.column > current.column)
      ))
      if (next) return { kind: 'cell', row: next.row, column: next.column }
      return {
        kind: 'append-row',
        row: layout.height,
        column: firstEditableColumn(options, layout.width),
      }
    }
    const previous = [...cells].reverse().find((cell) => (
      cell.row < current.row || (cell.row === current.row && cell.column < current.column)
    ))
    return previous ? { kind: 'cell', row: previous.row, column: previous.column } : { kind: 'noop' }
  }
  if (direction === 'forward') {
    const next = cells[index + 1]
    if (next) return { kind: 'cell', row: next.row, column: next.column }
    return {
      kind: 'append-row',
      row: layout.height,
      column: firstEditableColumn(options, layout.width),
    }
  }
  const previous = cells[index - 1]
  return previous ? { kind: 'cell', row: previous.row, column: previous.column } : { kind: 'noop' }
}

export type TableArrowDirection = 'left' | 'right' | 'up' | 'down'

/**
 * Arrow routing at cell boundaries (PRD F-20):
 * - left/right follow reading order over editable cells (previous row's last cell wraps to
 *   the next row's first cell across row boundaries; serial column is skipped);
 * - up/down move to the cell in the adjacent row at the same column (merged cells resolved
 *   to their anchor).
 * Returns null when there is no adjacent cell (the editor lets the caret leave the table).
 */
export function planTableArrowMove(
  layout: KeyboardTableLayout,
  current: { row: number; column: number },
  direction: TableArrowDirection,
  options: KeyboardMoveOptions = {},
): { row: number; column: number } | null {
  const cells = editableKeyboardCells(layout, options)
  if (direction === 'left' || direction === 'right') {
    const index = cells.findIndex((cell) => cell.row === current.row && cell.column === current.column)
    if (index < 0) return null
    if (direction === 'left') {
      const previous = cells[index - 1]
      return previous ? { row: previous.row, column: previous.column } : null
    }
    const next = cells[index + 1]
    return next ? { row: next.row, column: next.column } : null
  }
  const currentCell = layout.cells.find((cell) => cell.row === current.row && cell.column === current.column)
  if (!currentCell) return null
  const targetRow = direction === 'up' ? currentCell.row - 1 : currentCell.row + currentCell.rowspan
  if (targetRow < 0 || targetRow >= layout.height) return null
  const column = currentCell.column
  const target = layout.cells.find((cell) => (
    targetRow >= cell.row && targetRow < cell.row + cell.rowspan &&
    column >= cell.column && column < cell.column + cell.colspan
  ))
  if (!target) return null
  if (isSerialCell(target, options)) return null
  return { row: target.row, column: target.column }
}

export type TableModAPlan = 'select-cell' | 'select-all' | 'none'

/** ⌘/Ctrl+A inside a cell: first selects the cell, second selects the whole document. */
export function planTableModA(selection: 'cell-selection' | 'text-in-cell' | 'other'): TableModAPlan {
  if (selection === 'cell-selection') return 'select-all'
  if (selection === 'text-in-cell') return 'select-cell'
  return 'none'
}

/** IME composition guard: custom shortcuts must not fire while composing. */
export function isImeCompositionEvent(event: { isComposing?: boolean; keyCode?: number; key?: string }): boolean {
  return event.isComposing === true || event.keyCode === 229 || event.key === 'Process'
}

export interface TableTabCaptureInput {
  key: string
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  composing?: boolean
  defaultPrevented?: boolean
  editable?: boolean
  targetInEditor?: boolean
  targetInOverlay?: boolean
  selectionInTable?: boolean
}

/**
 * AC-13 capture priority: only an unmodified Tab aimed at editable table content is
 * taken before the browser/Tiptap keymaps. A Tab inside a toolbar, menu, popover or
 * input stays native focus traversal.
 */
export function shouldCaptureTableTab(input: TableTabCaptureInput): boolean {
  if (input.key !== 'Tab') return false
  if (input.metaKey || input.ctrlKey || input.altKey) return false
  if (input.composing || input.defaultPrevented) return false
  if (!input.editable || !input.targetInEditor || input.targetInOverlay) return false
  return input.selectionInTable === true
}

export type TablePageScrollDirection = 'up' | 'down'

export interface TablePageScrollEvent {
  key?: string
  isComposing?: boolean
  keyCode?: number
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}

export interface TablePageScrollViewport {
  scrollTop: number
  /** Effective height of the page reading viewport (`.page-scroll.clientHeight`). */
  clientHeight: number
  maxScrollTop: number
  /** Visible overlap retained between consecutive screens (PRD AC-208: about 20px). */
  overlapPx?: number
}

export interface TablePageScrollPlan {
  direction: TablePageScrollDirection
  scrollTop: number
}

/**
 * PageUp/PageDown inside an editable table cell scrolls only the article page. It never
 * moves the active cell or changes the document (PRD F-203 / AC-208). Any modifier or IME
 * composition leaves the event to the browser/editor.
 */
export function planTablePageScroll(
  event: TablePageScrollEvent,
  viewport: TablePageScrollViewport,
): TablePageScrollPlan | null {
  if (isImeCompositionEvent(event)) return null
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null
  if (event.key !== 'PageUp' && event.key !== 'PageDown') return null
  const direction: TablePageScrollDirection = event.key === 'PageUp' ? 'up' : 'down'
  const height = Number.isFinite(viewport.clientHeight) ? Math.max(0, viewport.clientHeight) : 0
  const overlap = Number.isFinite(viewport.overlapPx)
    ? Math.max(0, viewport.overlapPx ?? 20)
    : 20
  const step = Math.max(0, height - overlap)
  const maxScrollTop = Number.isFinite(viewport.maxScrollTop)
    ? Math.max(0, viewport.maxScrollTop)
    : 0
  const current = Number.isFinite(viewport.scrollTop)
    ? Math.min(maxScrollTop, Math.max(0, viewport.scrollTop))
    : 0
  const target = direction === 'down' ? current + step : current - step
  return {
    direction,
    scrollTop: Math.min(maxScrollTop, Math.max(0, target)),
  }
}
