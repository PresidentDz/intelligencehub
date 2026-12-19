/**
 * Table editing commands for article tables (PRD editor-table-feishu-parity P1:
 * F-17 merge/split, F-18 clear/cut support, F-19 insert guard, F-20 row append).
 *
 * All structural edits are written as a single ProseMirror transaction so the existing
 * UndoRedo history treats each command as one undo step. The pure planning helpers are
 * exported separately and exercised by `tableCommands.test.ts` under `npm run test:board`.
 */
import { Extension } from '@tiptap/core'
import { Fragment, type Node as PMNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import {
  CellSelection,
  TableMap,
  cellAround,
  type Rect,
} from '@tiptap/pm/tables'
import { createTable } from '@tiptap/extension-table'
import {
  parseColwidth,
  resolveColumnWidthsPx,
  type TableCellShape,
  type TableRowShape,
} from './tableModel'
import {
  colwidthForCell,
  describeTableSelection,
  type TableMenuCellShape,
  type TableMenuRowShape,
} from './tableInteractions'

// --- F-17 pure merge / split rules --------------------------------------------------

export interface MergeBlockLike {
  type: string
  text: string
}

function isBlankParagraph(block: MergeBlockLike): boolean {
  return block.type === 'paragraph' && block.text.trim() === ''
}

/**
 * Row-major concatenation of cell blocks for a merge (PRD §4.1.4):
 * - blocks are visited in row-major cell order (the anchor's own blocks first);
 * - completely empty paragraphs are skipped so merging empty cells does not add blank lines;
 * - other blocks (headings, lists, …) are kept in order.
 * Returns an empty array when every block was blank; callers then keep one empty paragraph.
 */
export function planMergedBlocks<T extends MergeBlockLike>(cells: T[][]): T[] {
  const out: T[] = []
  for (const blocks of cells) {
    for (const block of blocks) {
      if (isBlankParagraph(block)) continue
      out.push(block)
    }
  }
  return out
}

/** Text-only convenience wrapper: at least one (possibly empty) paragraph remains. */
export function planMergedParagraphTexts(cells: string[][]): string[] {
  const kept = planMergedBlocks(
    cells.map((paragraphs) => paragraphs.map((text) => ({ type: 'paragraph', text }))),
  ).map((block) => block.text)
  return kept.length > 0 ? kept : ['']
}

export interface SplitCellPlan {
  rowspan: number
  colspan: number
  /** Placements in row-major order; the anchor (0,0) keeps the content. */
  cells: { row: number; column: number; anchor: boolean; colwidth: number[] | null }[]
}

export interface SplitCellOptions {
  /** Column widths resolved from the rest of the table (only when it carries colwidth). */
  tableWidths?: number[] | null
}

function positiveSpan(value: unknown): number {
  const number = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 1
}

function distributeEven(total: number, count: number): number[] {
  const safeTotal = Math.max(count, Math.round(total))
  const base = Math.floor(safeTotal / count)
  let remainder = safeTotal - base * count
  return Array.from({ length: count }, () => {
    const value = base + (remainder > 0 ? 1 : 0)
    if (remainder > 0) remainder -= 1
    return Math.max(1, value)
  })
}

/**
 * Split plan for a merged cell (PRD §4.1.4 / §4.2):
 * - all text stays in the anchor cell; `rowspan × colspan` cells are restored;
 * - column widths prefer the merged cell's own per-column `colwidth`, then the rest of
 *   the table's widths for those columns, then the merged cell's total split evenly;
 * - only the anchor carries the existing content; new cells are empty paragraphs.
 */
export function planSplitTableCell(
  attrs: { colspan?: unknown; rowspan?: unknown; colwidth?: unknown },
  options: SplitCellOptions = {},
): SplitCellPlan | null {
  const colspan = positiveSpan(attrs.colspan)
  const rowspan = positiveSpan(attrs.rowspan)
  if (colspan <= 1 && rowspan <= 1) return null
  const own = parseColwidth(attrs.colwidth)
  let widths: number[] | null = null
  if (own && own.length === colspan) {
    widths = own.slice()
  } else if (options.tableWidths && options.tableWidths.length === colspan &&
    options.tableWidths.every((width) => Number.isFinite(width) && width > 0)) {
    widths = options.tableWidths.map((width) => Math.max(1, Math.round(width)))
  } else if (own && own.length > 0) {
    const total = own.reduce((sum, width) => sum + width, 0)
    if (total > 0) widths = distributeEven(total, colspan)
  }
  const cells: SplitCellPlan['cells'] = []
  for (let row = 0; row < rowspan; row++) {
    for (let column = 0; column < colspan; column++) {
      cells.push({
        row,
        column,
        anchor: row === 0 && column === 0,
        colwidth: widths ? [widths[column]] : null,
      })
    }
  }
  return { rowspan, colspan, cells }
}

// --- cell / table context helpers -----------------------------------------------------

export interface TableCellContext {
  table: PMNode
  tablePos: number
  tableStart: number
  cellPos: number
  /** Rect of the cell (anchor top/left, bottom/right exclusive). */
  cellRect: Rect
  map: TableMap
}

function isTableNode(node: PMNode | null | undefined): node is PMNode {
  return !!node && (node.type.spec as { tableRole?: string }).tableRole === 'table'
}

function contextFromCellPosition(doc: EditorState['doc'], pos: number): TableCellContext | null {
  const $cell = doc.resolve(pos)
  const table = $cell.node(-1)
  if (!isTableNode(table)) return null
  const tableStart = $cell.start(-1)
  const map = TableMap.get(table)
  const offset = pos - tableStart
  let cellRect: Rect
  try {
    cellRect = map.findCell(offset)
  } catch {
    return null
  }
  return {
    table,
    tablePos: tableStart - 1,
    tableStart,
    cellPos: pos,
    cellRect,
    map,
  }
}

/** Cell context for the selection head (or anchor when `prefer` is 'anchor'). */
export function tableCellContextAtSelection(
  state: EditorState,
  prefer: 'head' | 'anchor' = 'head',
): TableCellContext | null {
  const selection = state.selection
  if (selection instanceof CellSelection) {
    return contextFromCellPosition(state.doc, prefer === 'anchor' ? selection.$anchorCell.pos : selection.$headCell.pos)
  }
  if (selection instanceof TextSelection) {
    const $pos = prefer === 'anchor' ? selection.$from : selection.$head
    const $cell = cellAround($pos)
    if (!$cell) return null
    return contextFromCellPosition(state.doc, $cell.pos)
  }
  return null
}

/**
 * Context when the whole selection lives inside one cell: a caret/text selection inside a
 * cell, or a CellSelection whose anchor cell is the target. Returns null for a whole-page
 * text selection crossing cells / table boundaries.
 */
export function tableCellContextForSelection(state: EditorState): TableCellContext | null {
  const selection = state.selection
  if (selection instanceof CellSelection) {
    return contextFromCellPosition(state.doc, selection.$anchorCell.pos)
  }
  if (!(selection instanceof TextSelection)) return null
  const $from = cellAround(selection.$from)
  const $to = cellAround(selection.$to)
  if (!$from || !$to || $from.pos !== $to.pos) return null
  return contextFromCellPosition(state.doc, $from.pos)
}

export function menuRowsFromTableNode(table: PMNode): TableMenuRowShape[] {
  const rows: TableMenuRowShape[] = []
  table.forEach((row) => {
    const cells: TableMenuCellShape[] = []
    row.forEach((cell) => {
      cells.push({
        type: cell.type.name,
        header: cell.type.name === 'tableHeader',
        colspan: Number(cell.attrs.colspan ?? 1),
        rowspan: Number(cell.attrs.rowspan ?? 1),
        colwidth: (cell.attrs.colwidth ?? null) as TableCellShape['colwidth'],
        stickyColumn: cell.attrs.stickyColumn === true,
      })
    })
    rows.push({ stickyRow: row.attrs.stickyRow === true, cells })
  })
  return rows
}

/** Preview whether the current selection can be merged (mirrors the toolbar guard). */
export function canMergeTableCellSelection(state: EditorState): boolean {
  const selection = state.selection
  if (!(selection instanceof CellSelection)) return false
  const table = selection.$anchorCell.node(-1)
  if (!isTableNode(table)) return false
  const tableStart = selection.$anchorCell.start(-1)
  const map = TableMap.get(table)
  const rect = map.rectBetween(
    selection.$anchorCell.pos - tableStart,
    selection.$headCell.pos - tableStart,
  )
  return describeTableSelection(menuRowsFromTableNode(table), rect, {
    serial: table.attrs.serial === true,
  }).canMerge
}

/** Preview whether the current selection contains a merged cell that can be split. */
export function canSplitTableCellSelection(state: EditorState): boolean {
  const selection = state.selection
  let table: PMNode | null = null
  let tableStart = 0
  let rect: Rect | null = null
  if (selection instanceof CellSelection) {
    table = selection.$anchorCell.node(-1)
    if (!isTableNode(table)) return false
    tableStart = selection.$anchorCell.start(-1)
    const map = TableMap.get(table)
    rect = map.rectBetween(
      selection.$anchorCell.pos - tableStart,
      selection.$headCell.pos - tableStart,
    )
  } else if (selection instanceof TextSelection) {
    const $cell = cellAround(selection.$from)
    if (!$cell) return false
    const candidate = $cell.node(-1)
    if (!isTableNode(candidate)) return false
    const cell = candidate.nodeAt($cell.pos - $cell.start(-1))
    return !!cell && (positiveSpan(cell.attrs.colspan) > 1 || positiveSpan(cell.attrs.rowspan) > 1)
  }
  if (!table || !rect) return false
  return describeTableSelection(menuRowsFromTableNode(table), rect, {
    serial: table.attrs.serial === true,
  }).canSplit
}

// --- F-17 merge command ---------------------------------------------------------------

const MERGEABLE_BLOCK_FALLBACK = 'paragraph'

/**
 * Custom merge (PRD F-17 / §4.1.4): only rectangular selections of ≥2 cells that do not
 * touch the serial column; the anchor (top-left) keeps its type and attributes, other
 * cells' blocks are appended in row-major order skipping empty paragraphs, and covered
 * cells are removed. Selection collapses to the merged anchor cell. One transaction.
 */
export function mergeSelectedTableCells(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const selection = state.selection
  if (!(selection instanceof CellSelection)) return false
  const table = selection.$anchorCell.node(-1)
  if (!isTableNode(table)) return false
  const tableStart = selection.$anchorCell.start(-1)
  const map = TableMap.get(table)
  const rect = map.rectBetween(
    selection.$anchorCell.pos - tableStart,
    selection.$headCell.pos - tableStart,
  )
  const rows = menuRowsFromTableNode(table)
  const serial = table.attrs.serial === true
  if (!describeTableSelection(rows, rect, { serial }).canMerge) return false
  const offsets = map.cellsInRect(rect)
  if (offsets.length < 2) return false

  const anchorOffset = map.map[rect.top * map.width + rect.left]
  if (anchorOffset == null) return false
  const anchor = table.nodeAt(anchorOffset)
  if (!anchor) return false
  const anchorRect = map.findCell(anchorOffset)
  if (anchorRect.top !== rect.top || anchorRect.left !== rect.left) return false

  const cellBlocks: (MergeBlockLike & { node: PMNode })[][] = offsets.map((offset) => {
    const cell = table.nodeAt(offset)
    if (!cell) return []
    const blocks: (MergeBlockLike & { node: PMNode })[] = []
    cell.forEach((child) => {
      blocks.push({ type: child.type.name, text: child.textContent, node: child })
    })
    return blocks
  })
  const kept = planMergedBlocks(cellBlocks)
  let nodes = kept.map((block) => block.node)
  if (nodes.length === 0) {
    const paragraphType = state.schema.nodes[MERGEABLE_BLOCK_FALLBACK]
    if (!paragraphType) return false
    nodes = [paragraphType.create()]
  }
  const mergedContent = Fragment.fromArray(nodes)

  const resolvedWidths = resolveColumnWidthsPx(rows as TableRowShape[], { serial })
  const colwidth = resolvedWidths
    ? colwidthForCell(resolvedWidths.widths, rect.left, rect.right - rect.left)
    : null
  const mergedAttrs = {
    ...anchor.attrs,
    colspan: rect.right - rect.left,
    rowspan: rect.bottom - rect.top,
    colwidth,
  }

  const anchorPos = tableStart + anchorOffset
  const tr = state.tr
  const deletionOffsets = offsets.filter((offset) => offset !== anchorOffset).sort((a, b) => b - a)
  for (const offset of deletionOffsets) {
    const cell = table.nodeAt(offset)
    if (!cell) continue
    const pos = tableStart + offset
    tr.delete(pos, pos + cell.nodeSize)
  }
  const anchorContentStart = anchorPos + 1
  const anchorContentEnd = anchorContentStart + anchor.content.size
  tr.replaceWith(anchorContentStart, anchorContentEnd, mergedContent)
  tr.setNodeMarkup(anchorPos, undefined, mergedAttrs)
  tr.setSelection(CellSelection.create(tr.doc, anchorPos))
  if (dispatch) dispatch(tr)
  return true
}

// --- F-17 split command ---------------------------------------------------------------

/**
 * Custom split (PRD F-17 / §4.1.4 / §4.2): every merged cell intersecting the selection
 * is split back to single cells in one transaction. All existing content stays in the
 * anchor cell; new cells are empty paragraphs with the same cell type/attributes.
 */
export function splitSelectedTableCells(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const selection = state.selection
  let table: PMNode
  let tableStart: number
  let candidates: number[] = []
  let selectionRect: Rect | null = null
  if (selection instanceof CellSelection) {
    table = selection.$anchorCell.node(-1)
    if (!isTableNode(table)) return false
    tableStart = selection.$anchorCell.start(-1)
    const map = TableMap.get(table)
    selectionRect = map.rectBetween(
      selection.$anchorCell.pos - tableStart,
      selection.$headCell.pos - tableStart,
    )
    const seen = new Set<number>()
    for (let row = selectionRect.top; row < selectionRect.bottom; row++) {
      for (let column = selectionRect.left; column < selectionRect.right; column++) {
        const offset = map.map[row * map.width + column]
        if (offset == null || seen.has(offset)) continue
        seen.add(offset)
        const cell = table.nodeAt(offset)
        if (!cell) continue
        if (positiveSpan(cell.attrs.colspan) > 1 || positiveSpan(cell.attrs.rowspan) > 1) {
          candidates.push(offset)
        }
      }
    }
  } else if (selection instanceof TextSelection) {
    const $cell = cellAround(selection.$from)
    if (!$cell) return false
    table = $cell.node(-1)
    if (!isTableNode(table)) return false
    tableStart = $cell.start(-1)
    const offset = $cell.pos - tableStart
    const cell = table.nodeAt(offset)
    if (!cell) return false
    if (positiveSpan(cell.attrs.colspan) <= 1 && positiveSpan(cell.attrs.rowspan) <= 1) return false
    candidates = [offset]
  } else {
    return false
  }
  if (candidates.length === 0) return false

  const rows = menuRowsFromTableNode(table)
  const serial = table.attrs.serial === true
  const resolvedWidths = resolveColumnWidthsPx(rows as TableRowShape[], { serial })
  const tableWidths = resolvedWidths ? resolvedWidths.widths : null
  const map = TableMap.get(table)
  const tr = state.tr
  candidates.sort((a, b) => b - a)

  for (const offset of candidates) {
    const cell = table.nodeAt(offset)
    if (!cell) continue
    const cellRect = map.findCell(offset)
    const plan = planSplitTableCell(cell.attrs, {
      tableWidths: tableWidths
        ? tableWidths.slice(cellRect.left, cellRect.right)
        : null,
    })
    if (!plan) continue
    const baseAttrs = { ...cell.attrs, rowspan: 1, colspan: 1 }
    const anchorAttrs = { ...baseAttrs, colwidth: plan.cells[0]?.colwidth ?? null }
    const cellPos = tableStart + offset
    for (let rowOffset = 0; rowOffset < plan.rowspan; rowOffset++) {
      const row = cellRect.top + rowOffset
      let pos = map.positionAt(row, cellRect.left, table)
      if (rowOffset === 0) pos += cell.nodeSize
      for (let columnOffset = 0; columnOffset < plan.colspan; columnOffset++) {
        if (rowOffset === 0 && columnOffset === 0) continue
        const placement = plan.cells[rowOffset * plan.colspan + columnOffset]
        const attrs = { ...baseAttrs, colwidth: placement?.colwidth ?? null }
        const newCell = cell.type.createAndFill(attrs)
        if (!newCell) continue
        tr.insert(tr.mapping.map(tableStart + pos, 1), newCell)
      }
    }
    tr.setNodeMarkup(tr.mapping.map(cellPos, -1), undefined, anchorAttrs)
  }

  if (selectionRect) {
    const newTable = tr.doc.nodeAt(tableStart - 1)
    if (newTable && isTableNode(newTable)) {
      const newMap = TableMap.get(newTable)
      const anchorOffset = newMap.positionAt(selectionRect.top, selectionRect.left, newTable)
      const headOffset = newMap.positionAt(
        Math.min(newMap.height - 1, selectionRect.bottom - 1),
        Math.min(newMap.width - 1, selectionRect.right - 1),
        newTable,
      )
      tr.setSelection(CellSelection.create(
        tr.doc,
        tableStart + anchorOffset,
        tableStart + headOffset,
      ))
    }
  }
  if (!tr.docChanged) return false
  if (dispatch) dispatch(tr)
  return true
}

// --- F-18 clear selected cell contents ------------------------------------------------

function isCellNode(node: PMNode | null | undefined): boolean {
  if (!node) return false
  const role = (node.type.spec as { tableRole?: string }).tableRole
  return role === 'cell' || role === 'header_cell'
}

function isEmptyCellContent(cell: PMNode): boolean {
  return cell.childCount === 1 &&
    cell.firstChild?.type.name === 'paragraph' &&
    cell.firstChild.content.size === 0
}

/**
 * Delete/Backspace and cut clear the selected cells' contents while keeping the grid,
 * merged spans, cell attributes, serial column and selection (PRD F-18 ④⑤):
 * - serial column cells are skipped;
 * - each cleared cell becomes one empty paragraph;
 * - row height attributes on affected rows are reset so the row falls back to auto height;
 * - everything is a single transaction (one undo step restores text and row height).
 */
export function clearSelectedTableCells(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const selection = state.selection
  if (!(selection instanceof CellSelection)) return false
  const table = selection.$anchorCell.node(-1)
  if (!isTableNode(table)) return false
  const tableStart = selection.$anchorCell.start(-1)
  const map = TableMap.get(table)
  const serial = table.attrs.serial === true
  const rect = map.rectBetween(
    selection.$anchorCell.pos - tableStart,
    selection.$headCell.pos - tableStart,
  )
  const paragraphType = state.schema.nodes.paragraph
  if (!paragraphType) return false

  const targets: { pos: number; node: PMNode; rect: Rect }[] = []
  for (const offset of map.cellsInRect(rect)) {
    const node = table.nodeAt(offset)
    if (!node) continue
    const cellRect = map.findCell(offset)
    if (serial && cellRect.left === 0) continue
    targets.push({ pos: tableStart + offset, node, rect: cellRect })
  }
  if (targets.length === 0) return true

  const affectedRows = new Set<number>()
  for (const target of targets) {
    for (let row = target.rect.top; row < target.rect.bottom; row++) affectedRows.add(row)
  }
  const rowOffsets: number[] = []
  const rowNodes: PMNode[] = []
  table.forEach((row, offset) => {
    rowOffsets.push(offset)
    rowNodes.push(row)
  })

  const tr = state.tr
  const replacements = targets
    .filter((target) => !isEmptyCellContent(target.node))
    .sort((a, b) => b.pos - a.pos)
  const paragraph = paragraphType.create()
  for (const target of replacements) {
    const from = target.pos + 1
    const to = target.pos + target.node.nodeSize - 1
    tr.replaceWith(from, to, paragraph)
  }
  const rowsToReset = [...affectedRows]
    .filter((rowIndex) => rowNodes[rowIndex]?.attrs.rowHeight != null)
    .sort((a, b) => a - b)
  for (const rowIndex of rowsToReset) {
    const originalPos = tableStart + (rowOffsets[rowIndex] ?? 0)
    const mappedPos = tr.mapping.map(originalPos, 1)
    const rowNode = tr.doc.nodeAt(mappedPos)
    if (!rowNode || rowNode.type.spec.tableRole !== 'row') continue
    if (rowNode.attrs.rowHeight == null) continue
    tr.setNodeMarkup(mappedPos, undefined, { ...rowNode.attrs, rowHeight: null })
  }
  const mappedAnchor = tr.mapping.map(selection.$anchorCell.pos, 1)
  const mappedHead = tr.mapping.map(selection.$headCell.pos, 1)
  try {
    if (isCellNode(tr.doc.resolve(mappedAnchor).nodeAfter) && isCellNode(tr.doc.resolve(mappedHead).nodeAfter)) {
      tr.setSelection(CellSelection.create(tr.doc, mappedAnchor, mappedHead))
    }
  } catch {
    // Leave the mapped selection as-is when the grid changed unexpectedly.
  }
  if (tr.docChanged && dispatch) dispatch(tr)
  return true
}

// --- F-20 append row (Tab on the last cell) -------------------------------------------

function positiveInt(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 1
}

function isHeaderCellNode(cell: PMNode | null | undefined): boolean {
  return !!cell && (cell.type.name === 'tableHeader' || cell.type.name === 'header_cell')
}

function tableRowsShapeForWidths(table: PMNode): TableRowShape[] {
  const rows: TableRowShape[] = []
  table.forEach((row) => {
    const cells: TableCellShape[] = []
    row.forEach((cell) => {
      cells.push({
        type: cell.type.name,
        colspan: positiveInt(cell.attrs.colspan),
        rowspan: positiveInt(cell.attrs.rowspan),
        colwidth: cell.attrs.colwidth ?? null,
      })
    })
    rows.push({ cells })
  })
  return rows
}

/**
 * Appends one row at the bottom of the table in a single transaction and puts the caret
 * in `targetColumn` of the new row. New cells copy the last row's cell types (unless the
 * last row is a full header row, in which case the new row uses body cells like
 * `addRowAfter`) and carry the current column widths when the table has `colwidth`.
 */
export function appendTableRow(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  tablePos: number,
  targetColumn: number,
): boolean {
  const table = state.doc.nodeAt(tablePos)
  if (!isTableNode(table)) return false
  const rowType = state.schema.nodes.tableRow
  const cellType = state.schema.nodes.tableCell
  const headerType = state.schema.nodes.tableHeader
  if (!rowType || !cellType) return false
  const map = TableMap.get(table)
  const width = map.width
  const height = map.height
  if (width <= 0 || height <= 0) return false
  const resolved = resolveColumnWidthsPx(tableRowsShapeForWidths(table), {
    serial: table.attrs.serial === true,
  })
  const widths = resolved ? resolved.widths : null
  const lastRowStart = (height - 1) * width
  const lastRowOffsets = new Set<number>()
  for (let column = 0; column < width; column++) {
    const offset = map.map[lastRowStart + column]
    if (offset != null) lastRowOffsets.add(offset)
  }
  let lastRowAllHeader = lastRowOffsets.size > 0
  for (const offset of lastRowOffsets) {
    if (!isHeaderCellNode(table.nodeAt(offset))) {
      lastRowAllHeader = false
      break
    }
  }
  const cells: PMNode[] = []
  for (let column = 0; column < width; column++) {
    let type = cellType
    if (!lastRowAllHeader && headerType) {
      const offset = map.map[lastRowStart + column]
      const reference = offset == null ? null : table.nodeAt(offset)
      if (isHeaderCellNode(reference)) type = headerType
    }
    const colwidth = widths && widths[column] ? [Math.max(1, Math.round(widths[column]))] : null
    const cell = type.createAndFill({ rowspan: 1, colspan: 1, colwidth })
    if (cell) cells.push(cell)
  }
  if (cells.length === 0) return false
  const row = rowType.create(null, cells)
  const tr = state.tr
  tr.insert(tablePos + table.nodeSize - 1, row)
  const newTable = tr.doc.nodeAt(tablePos)
  if (!newTable || !isTableNode(newTable)) return false
  const newMap = TableMap.get(newTable)
  const column = Math.max(0, Math.min(targetColumn, width - 1))
  const offset = newMap.positionAt(height, column, newTable)
  const cellPos = tablePos + 1 + offset
  tr.setSelection(TextSelection.near(tr.doc.resolve(cellPos + 1), 1))
  if (dispatch) dispatch(tr)
  return true
}

/** Appends a row after the table containing the current selection (Tab fallback). */
export function appendRowAfterSelection(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
  targetColumn?: number,
): boolean {
  const context = tableCellContextAtSelection(state)
  if (!context) return false
  const serial = context.table.attrs.serial === true
  const column = targetColumn ?? (serial ? 1 : 0)
  return appendTableRow(state, dispatch, context.tablePos, column)
}

// --- F-19 insert table guard ----------------------------------------------------------

/**
 * Overrides Tiptap's `insertTable` so a table can never be nested inside a table cell
 * (PRD F-19): inside any table cell the command returns false and leaves the document
 * unchanged; top-level insertions behave exactly like the original command.
 */
export const TableInsertGuard = Extension.create({
  name: 'tableInsertGuard',
  addCommands() {
    return {
      insertTable: (options?: { rows?: number; cols?: number; withHeaderRow?: boolean }) =>
        ({ tr, dispatch, editor, state }: {
          tr: Transaction
          dispatch?: (tr: Transaction) => void
          editor: { schema: EditorState['schema'] }
          state: EditorState
        }) => {
          const selection = state.selection
          const $check = selection instanceof CellSelection ? selection.$anchorCell : selection.$from
          for (let depth = $check.depth; depth > 0; depth--) {
            const role = ($check.node(depth).type.spec as { tableRole?: string }).tableRole
            if (role === 'cell' || role === 'header_cell') return false
          }
          const rows = options?.rows ?? 3
          const cols = options?.cols ?? 3
          const withHeaderRow = options?.withHeaderRow ?? true
          const node = createTable(editor.schema, rows, cols, withHeaderRow)
          if (dispatch) {
            const offset = tr.selection.from + 1
            tr.replaceSelectionWith(node).scrollIntoView().setSelection(
              TextSelection.near(tr.doc.resolve(offset)),
            )
            dispatch(tr)
          }
          return true
        },
    }
  },
})
