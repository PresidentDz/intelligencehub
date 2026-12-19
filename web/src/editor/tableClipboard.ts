/**
 * Table clipboard rules for article tables (PRD editor-table-feishu-parity P1: F-18,
 * §4.1.3). Pure parsing / TSV / plain-text helpers plus ProseMirror paste application;
 * nothing here touches the DOM so it runs under `npm run test:board` in plain Node.
 */
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { CellSelection, TableMap, removeColSpan } from '@tiptap/pm/tables'
import {
  gridToTsv,
  normalizeBgColor,
  normalizeTextAlign,
  normalizeValign,
  type CellBgColor,
  type CellTextAlign,
  type CellVerticalAlign,
} from './tableModel'
import { tableCellContextForSelection } from './tableCommands'

export interface ClipboardCell {
  header: boolean
  colspan: number
  rowspan: number
  /** Paragraph texts in order; at least one entry (empty string for an empty paragraph). */
  paragraphs: string[]
  text: string
  backgroundColor: CellBgColor | null
  textAlign: CellTextAlign | null
  verticalAlign: CellVerticalAlign | null
}

export type ClipboardTableOrigin = 'zhixu' | 'external'

export interface ParsedClipboardTable {
  /** Anchor cells per row in column order (cells covered by an earlier rowspan are omitted). */
  rows: ClipboardCell[][]
  width: number
  height: number
  origin: ClipboardTableOrigin
  /** True when the copied table carried Zhixu's `data-serial` attribute (not re-applied on paste). */
  sourceSerial: boolean
  /** Anchor cell at (row, column); null where a span from an earlier row covers the slot. */
  grid: (ClipboardCell | null)[][]
}

const MAX_SPAN = 200

function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, entity: string) => {
    const lower = entity.toLowerCase()
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match
    }
    switch (lower) {
      case 'nbsp': return ' '
      case 'amp': return '&'
      case 'lt': return '<'
      case 'gt': return '>'
      case 'quot': return '"'
      case 'apos': return "'"
      default: return match
    }
  })
}

function findTagEnd(html: string, start: number): number {
  let quote: string | null = null
  for (let index = start; index < html.length; index++) {
    const char = html[index]
    if (quote) {
      if (char === quote) quote = null
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return index
    }
  }
  return html.length
}

interface ParsedTag {
  name: string
  closing: boolean
  selfClosing: boolean
  attrs: Record<string, string>
  raw: string
}

function parseTag(tagContent: string): ParsedTag | null {
  const trimmed = tagContent.trim()
  if (!trimmed || trimmed.startsWith('!') || trimmed.startsWith('?')) return null
  const closing = trimmed.startsWith('/')
  const nameMatch = /^\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/.exec(trimmed)
  if (!nameMatch) return null
  const name = nameMatch[1].toLowerCase()
  const attrs: Record<string, string> = {}
  if (!closing) {
    const rest = trimmed.slice(nameMatch[0].length)
    const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
    let match: RegExpExecArray | null
    while ((match = attrRegex.exec(rest))) {
      const key = match[1].toLowerCase()
      const raw = match[2] ?? match[3] ?? match[4] ?? ''
      attrs[key] = decodeEntities(raw)
    }
  }
  return { name, closing, selfClosing: /\/\s*>$/.test(trimmed), attrs, raw: `<${tagContent}>` }
}

function parseSpan(value: string | undefined): number {
  const number = Number.parseInt(value ?? '', 10)
  if (!Number.isFinite(number) || number < 1) return 1
  return Math.min(MAX_SPAN, Math.floor(number))
}

/** Splits a cell's inner HTML into paragraph texts (F-18: text + paragraph structure only). */
export function extractClipboardCellParagraphs(rawInnerHtml: string): string[] {
  if (!rawInnerHtml || !rawInnerHtml.trim()) return ['']
  let text = rawInnerHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|section|article|header|footer|ul|ol|table)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
  text = decodeEntities(text).replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n')
  const lines = text.split('\n').map((line) => line.replace(/^[ \t]+|[ \t]+$/g, ''))
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  if (lines.every((line) => line === '')) return ['']
  return lines
}

interface RawCell {
  tag: 'td' | 'th'
  attrs: Record<string, string>
  inner: string
}

interface RawRow {
  attrs: Record<string, string>
  cells: RawCell[]
}

function parseTableRows(sourceHtml: string): {
  tableAttrs: Record<string, string>
  rows: RawRow[]
} | null {
  let html = sourceHtml
  if (!/<table\b/i.test(sourceHtml)) {
    if (/<tr\b/i.test(sourceHtml) && /<(?:td|th)\b/i.test(sourceHtml)) {
      html = `<table>${sourceHtml}</table>`
    } else {
      return null
    }
  }
  const startMatch = /<table\b/i.exec(html)
  if (!startMatch) return null
  const startTagEnd = findTagEnd(html, startMatch.index)
  const tableTag = parseTag(html.slice(startMatch.index + 1, startTagEnd))
  if (!tableTag || tableTag.name !== 'table') return null
  const tableAttrs = tableTag.attrs

  const rows: RawRow[] = []
  let currentRow: RawRow | null = null
  let currentCell: { tag: 'td' | 'th'; attrs: Record<string, string>; inner: string } | null = null
  let tableDepth = 0
  let index = startTagEnd + 1
  while (index < html.length) {
    const nextTag = html.indexOf('<', index)
    const textEnd = nextTag < 0 ? html.length : nextTag
    if (currentCell && tableDepth === 0 && textEnd > index) {
      currentCell.inner += html.slice(index, textEnd)
    }
    if (nextTag < 0) break
    if (html.startsWith('<!--', nextTag)) {
      const commentEnd = html.indexOf('-->', nextTag + 4)
      index = commentEnd < 0 ? html.length : commentEnd + 3
      continue
    }
    const tagEnd = findTagEnd(html, nextTag + 1)
    const rawTag = html.slice(nextTag, tagEnd + 1)
    const parsed = parseTag(html.slice(nextTag + 1, tagEnd))
    index = tagEnd + 1
    if (!parsed) continue
    if (parsed.name === 'table') {
      if (!parsed.closing) {
        tableDepth++
        continue
      }
      if (tableDepth === 0) break
      tableDepth--
      continue
    }
    if (tableDepth > 0) {
      // Nested tables are ignored (no nested table import).
      continue
    }
    if (parsed.name === 'tr') {
      if (currentCell && currentRow) {
        currentRow.cells.push(currentCell)
        currentCell = null
      }
      if (parsed.closing) {
        if (currentRow) rows.push(currentRow)
        currentRow = null
      } else {
        if (currentRow) rows.push(currentRow)
        currentRow = { attrs: parsed.attrs, cells: [] }
      }
      continue
    }
    if (parsed.name === 'td' || parsed.name === 'th') {
      if (currentCell && currentRow) currentRow.cells.push(currentCell)
      currentCell = null
      if (!parsed.closing) {
        if (!currentRow) currentRow = { attrs: {}, cells: [] }
        currentCell = { tag: parsed.name, attrs: parsed.attrs, inner: '' }
      }
      continue
    }
    if (parsed.name === 'thead' || parsed.name === 'tbody' || parsed.name === 'tfoot' ||
      parsed.name === 'caption' || parsed.name === 'colgroup' || parsed.name === 'col') {
      continue
    }
    if (currentCell) currentCell.inner += rawTag
  }
  if (currentCell && currentRow) currentRow.cells.push(currentCell)
  if (currentRow) rows.push(currentRow)
  if (rows.length === 0 || rows.every((row) => row.cells.length === 0)) return null
  return { tableAttrs, rows }
}

function isZhixuCell(attrs: Record<string, string>): boolean {
  return normalizeBgColor(attrs['data-bg-color']) !== null ||
    normalizeTextAlign(attrs['data-text-align']) !== null ||
    normalizeValign(attrs['data-valign']) !== null ||
    attrs['data-sticky-column'] !== undefined
}

function emptyClipboardCell(header = false): ClipboardCell {
  return {
    header,
    colspan: 1,
    rowspan: 1,
    paragraphs: [''],
    text: '',
    backgroundColor: null,
    textAlign: null,
    verticalAlign: null,
  }
}

/**
 * Parses the first HTML table in clipboard HTML into a rectangular matrix (PRD F-18 ②).
 * Zhixu-origin tables (marker / `data-*` attributes) keep the validated background and
 * alignment attributes; external tables keep only text, paragraphs, cell types and
 * colspan/rowspan structure — arbitrary inline styles are never imported.
 */
export function parseClipboardTableHtml(html: string): ParsedClipboardTable | null {
  if (!html || typeof html !== 'string') return null
  const parsed = parseTableRows(html)
  if (!parsed) return null
  const height = parsed.rows.length
  let zhixu = parsed.tableAttrs['data-zhixu-table'] === 'true' ||
    parsed.tableAttrs['data-serial'] === 'true' ||
    parsed.tableAttrs['data-sticky-header'] !== undefined
  for (const row of parsed.rows) {
    for (const raw of row.cells) {
      if (isZhixuCell(raw.attrs)) zhixu = true
    }
  }
  const origin: ClipboardTableOrigin = zhixu ? 'zhixu' : 'external'
  const sourceSerial = parsed.tableAttrs['data-serial'] === 'true'

  const taken: boolean[][] = Array.from({ length: height }, () => [])
  const anchorsByRow: { column: number; cell: ClipboardCell }[][] = Array.from({ length: height }, () => [])
  const placements: { row: number; column: number; cell: ClipboardCell }[] = []
  let width = 0

  const fits = (row: number, column: number, rowspan: number, colspan: number): boolean => {
    for (let r = row; r < row + rowspan; r++) {
      for (let c = column; c < column + colspan; c++) {
        if (taken[r]?.[c]) return false
      }
    }
    return true
  }
  const occupy = (row: number, column: number, rowspan: number, colspan: number): void => {
    for (let r = row; r < row + rowspan; r++) {
      if (!taken[r]) taken[r] = []
      for (let c = column; c < column + colspan; c++) taken[r][c] = true
    }
  }

  for (let rowIndex = 0; rowIndex < height; rowIndex++) {
    let column = 0
    for (const raw of parsed.rows[rowIndex].cells) {
      const colspan = parseSpan(raw.attrs.colspan)
      const rowspan = Math.min(parseSpan(raw.attrs.rowspan), height - rowIndex)
      while (!fits(rowIndex, column, rowspan, colspan)) column++
      occupy(rowIndex, column, rowspan, colspan)
      const paragraphs = extractClipboardCellParagraphs(raw.inner)
      const cell: ClipboardCell = {
        header: raw.tag === 'th',
        colspan,
        rowspan,
        paragraphs,
        text: paragraphs.join('\n'),
        backgroundColor: origin === 'zhixu' ? normalizeBgColor(raw.attrs['data-bg-color']) : null,
        textAlign: origin === 'zhixu' ? normalizeTextAlign(raw.attrs['data-text-align']) : null,
        verticalAlign: origin === 'zhixu' ? normalizeValign(raw.attrs['data-valign']) : null,
      }
      anchorsByRow[rowIndex].push({ column, cell })
      placements.push({ row: rowIndex, column, cell })
      const end = column + colspan
      if (end > width) width = end
      column = end
    }
  }
  if (width <= 0) return null

  // Normalise malformed HTML with missing cells: every uncovered slot gets an empty cell.
  for (let rowIndex = 0; rowIndex < height; rowIndex++) {
    for (let column = 0; column < width; column++) {
      if (taken[rowIndex]?.[column]) continue
      const cell = emptyClipboardCell()
      occupy(rowIndex, column, 1, 1)
      anchorsByRow[rowIndex].push({ column, cell })
      placements.push({ row: rowIndex, column, cell })
    }
    anchorsByRow[rowIndex].sort((a, b) => a.column - b.column)
  }

  const grid: (ClipboardCell | null)[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => null),
  )
  for (const placement of placements) {
    grid[placement.row][placement.column] = placement.cell
  }
  return {
    rows: anchorsByRow.map((entries) => entries.map((entry) => entry.cell)),
    width,
    height,
    origin,
    sourceSerial,
    grid,
  }
}

// --- TSV serialisation ----------------------------------------------------------------

export interface TsvCellEntry {
  /** Absolute table grid row of the cell (its anchor row). */
  row: number
  /** Absolute table grid column of the cell (its anchor column). */
  column: number
  text: string
}

export interface TableRect {
  top: number
  left: number
  right: number
  bottom: number
}

/**
 * Serialises a rectangular cell range as TSV: merged cells expand into the rectangle,
 * the anchor slot carries the text and covered slots stay empty (PRD §4.3 复制).
 */
export function serializeTableRectTsv(rect: TableRect, cells: TsvCellEntry[]): string {
  const height = Math.max(0, rect.bottom - rect.top)
  const width = Math.max(0, rect.right - rect.left)
  const grid: string[][] = Array.from({ length: height }, () =>
    Array.from({ length: width }, () => ''),
  )
  for (const cell of cells) {
    const row = cell.row - rect.top
    const column = cell.column - rect.left
    if (row < 0 || row >= height || column < 0 || column >= width) continue
    grid[row][column] = cell.text
  }
  return gridToTsv(grid)
}

// --- F-18 paste application -----------------------------------------------------------

function buildPastedCellNode(
  state: EditorState,
  cell: ClipboardCell,
  origin: ClipboardTableOrigin,
): PMNode | null {
  const cellType = state.schema.nodes.tableCell
  const headerType = state.schema.nodes.tableHeader
  const paragraphType = state.schema.nodes.paragraph
  if (!cellType || !paragraphType) return null
  const type = cell.header && headerType ? headerType : cellType
  const paragraphs = (cell.paragraphs.length > 0 ? cell.paragraphs : ['']).map((text) => {
    return text
      ? paragraphType.create(null, state.schema.text(text))
      : paragraphType.create()
  })
  const attrs: Record<string, unknown> = {
    colspan: cell.colspan,
    rowspan: cell.rowspan,
    backgroundColor: origin === 'zhixu' ? cell.backgroundColor : null,
    textAlign: origin === 'zhixu' ? cell.textAlign : null,
    verticalAlign: origin === 'zhixu' ? cell.verticalAlign : null,
  }
  const node = type.create(attrs, Fragment.fromArray(paragraphs))
  return node
}

/**
 * Grows the target table to hold the pasted rectangle: new columns are appended at the
 * right (copying each row's trailing cell type) and new rows at the bottom (copying the
 * last row's cell types; a header-only last row appends body cells like addRowAfter).
 */
function growTableForPaste(
  tr: Transaction,
  table: PMNode,
  tableStart: number,
  map: TableMap,
  width: number,
  height: number,
  schema: EditorState['schema'],
  mapFrom: number,
): boolean {
  const cellType = schema.nodes.tableCell
  const headerType = schema.nodes.tableHeader
  const rowType = schema.nodes.tableRow
  if (!cellType || !rowType) return false
  let changed = false
  if (width > map.width) {
    for (let row = 0, rowEnd = 0; row < map.height; row++) {
      const rowNode = table.child(row)
      rowEnd += rowNode.nodeSize
      const last = rowNode.lastChild
      const add = last && headerType && (last.type.name === 'tableHeader' || last.type.name === 'header_cell')
        ? headerType.createAndFill()
        : cellType.createAndFill()
      if (!add) continue
      const cells: PMNode[] = []
      for (let column = map.width; column < width; column++) cells.push(add)
      tr.insert(tr.mapping.slice(mapFrom).map(rowEnd - 1 + tableStart), cells)
      changed = true
    }
  }
  if (height > map.height) {
    const lastRowIndex = map.height - 1
    let lastRowAllHeader = false
    if (lastRowIndex >= 0 && map.width > 0) {
      lastRowAllHeader = true
      const seen = new Set<number>()
      for (let column = 0; column < map.width; column++) {
        const offset = map.map[lastRowIndex * map.width + column]
        if (offset == null || seen.has(offset)) continue
        seen.add(offset)
        const cell = table.nodeAt(offset)
        if (!cell || (cell.type.name !== 'tableHeader' && cell.type.name !== 'header_cell')) {
          lastRowAllHeader = false
          break
        }
      }
      if (seen.size === 0) lastRowAllHeader = false
    }
    const newWidth = Math.max(map.width, width)
    const cells: PMNode[] = []
    for (let column = 0; column < newWidth; column++) {
      let type = cellType
      if (!lastRowAllHeader && column < map.width && headerType) {
        const offset = map.map[lastRowIndex * map.width + column]
        const reference = offset == null ? null : table.nodeAt(offset)
        if (reference && (reference.type.name === 'tableHeader' || reference.type.name === 'header_cell')) {
          type = headerType
        }
      }
      const cell = type.createAndFill()
      if (cell) cells.push(cell)
    }
    if (cells.length === 0) return changed
    const row = rowType.create(null, cells)
    const rows: PMNode[] = []
    for (let rowIndex = map.height; rowIndex < height; rowIndex++) rows.push(row)
    tr.insert(tr.mapping.slice(mapFrom).map(tableStart + table.nodeSize - 2), rows)
    changed = true
  }
  return changed
}

function isolateHorizontalPaste(
  tr: Transaction,
  map: TableMap,
  table: PMNode,
  tableStart: number,
  left: number,
  right: number,
  top: number,
  mapFrom: number,
): boolean {
  if (top === 0 || top === map.height) return false
  let found = false
  for (let column = left; column < right; column++) {
    const index = top * map.width + column
    const pos = map.map[index]
    if (pos == null) continue
    if (map.map[index - map.width] === pos) {
      found = true
      const cell = table.nodeAt(pos)
      if (!cell) continue
      const cellRect = map.findCell(pos)
      tr.setNodeMarkup(tr.mapping.slice(mapFrom).map(pos + tableStart), undefined, {
        ...cell.attrs,
        rowspan: top - cellRect.top,
      })
      const bottomPart = cell.type.createAndFill({
        ...cell.attrs,
        rowspan: cellRect.top + cell.attrs.rowspan - top,
      })
      if (bottomPart) {
        tr.insert(
          tr.mapping.slice(mapFrom).map(tableStart + map.positionAt(top, cellRect.left, table)),
          bottomPart,
        )
      }
      column += cell.attrs.colspan - 1
    }
  }
  return found
}

function isolateVerticalPaste(
  tr: Transaction,
  map: TableMap,
  table: PMNode,
  tableStart: number,
  top: number,
  bottom: number,
  left: number,
  mapFrom: number,
): boolean {
  if (left === 0 || left === map.width) return false
  let found = false
  for (let row = top; row < bottom; row++) {
    const index = row * map.width + left
    const pos = map.map[index]
    if (pos == null) continue
    if (map.map[index - 1] === pos) {
      found = true
      const cell = table.nodeAt(pos)
      if (!cell) continue
      const cellLeft = map.colCount(pos)
      const updatePos = tr.mapping.slice(mapFrom).map(pos + tableStart)
      const leftSpan = left - cellLeft
      const cellAttrs = {
        colspan: Number(cell.attrs.colspan ?? 1),
        rowspan: Number(cell.attrs.rowspan ?? 1),
        colwidth: (cell.attrs.colwidth ?? null) as number[] | null,
      }
      tr.setNodeMarkup(updatePos, undefined, {
        ...cell.attrs,
        ...removeColSpan(cellAttrs, leftSpan, cellAttrs.colspan - leftSpan),
      })
      const rightPart = cell.type.createAndFill({
        ...cell.attrs,
        ...removeColSpan(cellAttrs, 0, leftSpan),
      })
      if (rightPart) tr.insert(updatePos + cell.nodeSize, rightPart)
      row += cell.attrs.rowspan - 1
    }
  }
  return found
}

/**
 * Pastes a parsed clipboard table into the table containing the current caret/anchor
 * (PRD §4.1.3): the matrix spreads from the anchor cell, rows grow at the bottom and
 * columns at the right; the serial column is never overwritten (pasting starts at data
 * column 0 when the anchor sits on the serial column). Applied as one transaction.
 */
export function applyCellTablePaste(
  state: EditorState,
  dispatch: (tr: Transaction) => void,
  parsed: ParsedClipboardTable,
): boolean {
  if (parsed.width <= 0 || parsed.height <= 0) return false
  const context = tableCellContextForSelection(state)
  if (!context) return false
  const serial = context.table.attrs.serial === true
  let left = context.cellRect.left
  if (serial && left < 1) left = 1
  const top = context.cellRect.top
  const bottom = top + parsed.height
  const right = left + parsed.width
  const tableStart = context.tableStart

  const rowFragments: Fragment[] = []
  for (let rowIndex = 0; rowIndex < parsed.height; rowIndex++) {
    const nodes: PMNode[] = []
    for (const cell of parsed.rows[rowIndex] ?? []) {
      const node = buildPastedCellNode(state, cell, parsed.origin)
      if (node) nodes.push(node)
    }
    rowFragments.push(Fragment.fromArray(nodes))
  }

  const tr = state.tr
  let table = context.table
  let map = TableMap.get(table)
  let mapFrom = tr.mapping.maps.length
  const recomp = (): boolean => {
    const nextTable = tr.doc.nodeAt(tableStart - 1)
    if (!nextTable) return false
    table = nextTable
    map = TableMap.get(table)
    mapFrom = tr.mapping.maps.length
    return true
  }

  try {
    if (growTableForPaste(tr, table, tableStart, map, right, bottom, state.schema, mapFrom)) {
      if (!recomp()) return false
    }
    if (isolateHorizontalPaste(tr, map, table, tableStart, left, right, top, mapFrom)) {
      if (!recomp()) return false
    }
    if (isolateHorizontalPaste(tr, map, table, tableStart, left, right, bottom, mapFrom)) {
      if (!recomp()) return false
    }
    if (isolateVerticalPaste(tr, map, table, tableStart, top, bottom, left, mapFrom)) {
      if (!recomp()) return false
    }
    if (isolateVerticalPaste(tr, map, table, tableStart, top, bottom, right, mapFrom)) {
      if (!recomp()) return false
    }
    // Replace rows bottom-up: a rowspan cell in the pasted matrix then sees the rows
    // below already trimmed of their old cells, keeping TableMap valid at every step.
    for (let row = bottom - 1; row >= top; row--) {
      const from = map.positionAt(row, left, table)
      const to = map.positionAt(row, right, table)
      tr.replace(
        tr.mapping.slice(mapFrom).map(from + tableStart),
        tr.mapping.slice(mapFrom).map(to + tableStart),
        new Slice(rowFragments[row - top] ?? Fragment.empty, 0, 0),
      )
    }
    if (!recomp()) return false
    const anchorOffset = map.map[top * map.width + left]
    const headOffset = map.map[(bottom - 1) * map.width + (right - 1)]
    if (anchorOffset != null && headOffset != null) {
      tr.setSelection(CellSelection.create(tr.doc, tableStart + anchorOffset, tableStart + headOffset))
    }
  } catch {
    return false
  }
  dispatch(tr)
  return true
}

// --- F-18 plain text paste into the current cell only ----------------------------------

/** Normalises pasted plain text into paragraphs (tabs become spaces, never cells). */
export function plainTextToCellParagraphs(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n').map((line) => line.replace(/\t/g, ' '))
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines.length > 0 ? lines : ['']
}

function paragraphNodes(state: EditorState, paragraphs: string[]): PMNode[] | null {
  const paragraphType = state.schema.nodes.paragraph
  if (!paragraphType) return null
  return paragraphs.map((text) => (
    text ? paragraphType.create(null, state.schema.text(text)) : paragraphType.create()
  ))
}

/**
 * Pastes plain text (e.g. TSV `P1\tP2\nQ1\tQ2`) into the current cell only (PRD F-18 ③,
 * AC-21): tabs/newlines become text/paragraphs inside the one cell; no cells or rows are
 * created and the grid is unchanged. One transaction.
 */
export function insertPlainTextIntoTableCell(
  state: EditorState,
  dispatch: (tr: Transaction) => void,
  text: string,
): boolean {
  if (!text) return false
  const selection = state.selection
  const context = tableCellContextForSelection(state)
  if (!context) return false
  if (context.table.attrs.serial && context.cellRect.left === 0) return false
  const paragraphs = plainTextToCellParagraphs(text)
  const nodes = paragraphNodes(state, paragraphs)
  if (!nodes) return false

  if (selection instanceof CellSelection) {
    const cell = context.table.nodeAt(context.cellPos - context.tableStart)
    if (!cell) return false
    const tr = state.tr
    tr.replaceWith(context.cellPos + 1, context.cellPos + cell.nodeSize - 1, Fragment.fromArray(nodes))
    const newCell = tr.doc.nodeAt(context.cellPos)
    if (newCell) {
      tr.setSelection(TextSelection.near(tr.doc.resolve(context.cellPos + newCell.nodeSize - 1), -1))
    }
    dispatch(tr)
    return true
  }

  if (!(selection instanceof TextSelection)) return false
  // AC-21 common case: empty cell with a caret — replace the placeholder paragraph cleanly.
  const cell = context.table.nodeAt(context.cellPos - context.tableStart)
  const cellEmpty = !!cell && cell.childCount === 1 &&
    cell.firstChild?.type.name === 'paragraph' && cell.firstChild.content.size === 0
  if (cell && cellEmpty && selection.empty) {
    const tr = state.tr
    tr.replaceWith(context.cellPos + 1, context.cellPos + cell.nodeSize - 1, Fragment.fromArray(nodes))
    const newCell = tr.doc.nodeAt(context.cellPos)
    if (newCell) {
      tr.setSelection(TextSelection.near(tr.doc.resolve(context.cellPos + newCell.nodeSize - 1), -1))
    }
    dispatch(tr)
    return true
  }
  const slice = new Slice(Fragment.fromArray(nodes), 1, 1)
  const tr = state.tr.replaceSelection(slice)
  if (!tr.docChanged) return false
  dispatch(tr)
  return true
}
