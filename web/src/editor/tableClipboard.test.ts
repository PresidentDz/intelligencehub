/**
 * Unit tests for F-18 clipboard rules (PRD editor-table-feishu-parity §4.1.3, AC-20 /
 * AC-21 / AC-29): HTML table parsing, origin/style handling, TSV serialisation, paste
 * spread (row/column growth, serial column, merged structure) and plain-text paste.
 *
 * Run with `node scripts/run-tests.mjs src/editor/tableClipboard.test.ts` (or
 * `npm run test:board`).
 */
import assert from 'node:assert/strict'
import { TableMap, CellSelection } from '@tiptap/pm/tables'
import { TextSelection } from '@tiptap/pm/state'
import {
  applyCellTablePaste,
  extractClipboardCellParagraphs,
  insertPlainTextIntoTableCell,
  parseClipboardTableHtml,
  plainTextToCellParagraphs,
  serializeTableRectTsv,
} from './tableClipboard'
import {
  applyClosedTransaction,
  buildDoc,
  buildTable,
  caretInCell,
  cellAt,
  cellParagraphTexts,
  createState,
  selectRect,
  tableAt,
  undoState,
} from './tableTestHelpers'

// --- HTML parsing ---------------------------------------------------------------------

assert.equal(parseClipboardTableHtml(''), null)
assert.equal(parseClipboardTableHtml('<p>no table</p>'), null)

{
  const parsed = parseClipboardTableHtml(
    '<table><tbody><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></tbody></table>',
  )
  assert.ok(parsed)
  assert.equal(parsed.width, 2)
  assert.equal(parsed.height, 2)
  assert.equal(parsed.origin, 'external')
  assert.equal(parsed.sourceSerial, false)
  assert.deepEqual(parsed.rows.map((row) => row.map((cell) => cell.text)), [['A1', 'B1'], ['A2', 'B2']])
  assert.equal(parsed.grid[1][1]?.text, 'B2')
}

{
  // Zhixu-origin copy: paragraph structure + validated cell styles + serial marker.
  const parsed = parseClipboardTableHtml(
    '<table data-zhixu-table="true" data-serial="true"><tbody>' +
    '<tr><th data-bg-color="#FDE2E2" data-text-align="center" data-valign="middle"><p>标题</p></th>' +
    '<td colspan="2" rowspan="2"><p>B</p><p>B2</p></td></tr>' +
    '<tr><td>A2</td></tr><tr><td>A3</td><td>B3</td><td>C3</td></tr></tbody></table>',
  )
  assert.ok(parsed)
  assert.equal(parsed.origin, 'zhixu')
  assert.equal(parsed.sourceSerial, true)
  assert.equal(parsed.width, 3)
  assert.equal(parsed.height, 3)
  const header = parsed.rows[0][0]
  assert.equal(header.header, true)
  assert.equal(header.backgroundColor, '#fde2e2')
  assert.equal(header.textAlign, 'center')
  assert.equal(header.verticalAlign, 'middle')
  assert.equal(header.text, '标题')
  const merged = parsed.rows[0][1]
  assert.equal(merged.colspan, 2)
  assert.equal(merged.rowspan, 2)
  assert.deepEqual(merged.paragraphs, ['B', 'B2'])
  // Row 1 only has the first-column cell: columns 1–2 are covered by the rowspan.
  assert.deepEqual(parsed.rows[1].map((cell) => cell.text), ['A2'])
  assert.equal(parsed.grid[1][0]?.text, 'A2')
  assert.equal(parsed.grid[1][1], null)
  assert.equal(parsed.grid[1][2], null)
  assert.deepEqual(parsed.rows[2].map((cell) => cell.text), ['A3', 'B3', 'C3'])
}

{
  // Zhixu attributes without the marker still count as Zhixu; invalid values are dropped.
  const parsed = parseClipboardTableHtml(
    '<table><tr><td data-bg-color="#d9f5d6" data-text-align="right" data-valign="bottom">X</td>' +
    '<td data-bg-color="javascript:alert(1)" data-text-align="evil" data-valign="center">Y</td></tr></table>',
  )
  assert.ok(parsed)
  assert.equal(parsed.origin, 'zhixu')
  assert.equal(parsed.rows[0][0].backgroundColor, '#d9f5d6')
  assert.equal(parsed.rows[0][0].textAlign, 'right')
  assert.equal(parsed.rows[0][0].verticalAlign, 'bottom')
  assert.equal(parsed.rows[0][1].backgroundColor, null)
  assert.equal(parsed.rows[0][1].textAlign, null)
  assert.equal(parsed.rows[0][1].verticalAlign, null, 'invalid vertical value dropped')
}

{
  // External HTML: inline styles, marks and scripts are ignored; text/paragraph/structure kept.
  const parsed = parseClipboardTableHtml(
    '<div><style>td{color:red}</style><table style="width:500px"><tbody>' +
    '<tr><td style="background-color:#fde2e2; text-align:center">' +
    '<p><strong>X</strong> &amp; Y&nbsp;Z</p></td>' +
    '<td><br></td></tr>' +
    '<tr><td colspan="2"><p>One</p><p></p><p>Three<br>Four</p></td></tr>' +
    '</tbody></table></div>',
  )
  assert.ok(parsed)
  assert.equal(parsed.origin, 'external', 'inline styles / non-Zhixu attributes do not mark it Zhixu')
  assert.equal(parsed.rows[0][0].backgroundColor, null, 'external background not imported')
  assert.equal(parsed.rows[0][0].textAlign, null, 'external alignment not imported')
  assert.equal(parsed.rows[0][0].text, 'X & Y Z')
  assert.deepEqual(parsed.rows[1][0].paragraphs, ['One', '', 'Three', 'Four'])
  assert.equal(parsed.rows[1][0].colspan, 2)
}

{
  // Entities, <br>, table without a <table> wrapper, and missing cells padded.
  assert.deepEqual(extractClipboardCellParagraphs('<p>A &lt; B</p><p>C&#33;</p>'), ['A < B', 'C!'])
  assert.deepEqual(extractClipboardCellParagraphs('<td><p>  A  </p>\n<p>B</p></td>'.replace(/^<td>|<\/td>$/g, '')), ['A', 'B'])
  const rowsOnly = parseClipboardTableHtml('<tr><td>A</td></tr><tr><td>B</td><td>C</td></tr>')
  assert.ok(rowsOnly)
  assert.equal(rowsOnly.width, 2)
  assert.equal(rowsOnly.height, 2)
  assert.equal(rowsOnly.rows[0].length, 2, 'missing cell normalised to an empty cell')
  assert.equal(rowsOnly.rows[0][1].text, '')
  assert.equal(rowsOnly.rows[1][1].text, 'C')
}

{
  // Nested tables are ignored (no nested table structure imported).
  const parsed = parseClipboardTableHtml(
    '<table><tr><td>Outer<table><tr><td>Inner</td></tr></table>After</td></tr></table>',
  )
  assert.ok(parsed)
  assert.equal(parsed.width, 1)
  assert.equal(parsed.height, 1)
  assert.equal(parsed.rows[0][0].text, 'OuterAfter')
}

// --- TSV serialisation ----------------------------------------------------------------

assert.equal(
  serializeTableRectTsv(
    { top: 0, left: 0, right: 2, bottom: 2 },
    [{ row: 0, column: 0, text: 'A1' }, { row: 0, column: 1, text: 'B1' }, { row: 1, column: 0, text: 'A2' }, { row: 1, column: 1, text: 'B2' }],
  ),
  'A1\tB1\nA2\tB2',
)
assert.equal(
  serializeTableRectTsv(
    { top: 0, left: 0, right: 2, bottom: 2 },
    [{ row: 0, column: 0, text: 'A' }],
  ),
  'A\t\n\t',
  'merged cell expands into the rectangle: anchor text, covered slots empty',
)
assert.equal(
  serializeTableRectTsv(
    { top: 1, left: 1, right: 3, bottom: 3 },
    [{ row: 1, column: 1, text: 'M' }, { row: 2, column: 2, text: 'Z' }],
  ),
  'M\t\n\tZ',
  'region coordinates are relative to the rect origin',
)
assert.equal(
  serializeTableRectTsv(
    { top: 0, left: 0, right: 1, bottom: 3 },
    [{ row: 0, column: 0, text: '序号' }, { row: 1, column: 0, text: '1' }, { row: 2, column: 0, text: '2' }],
  ),
  '序号\n1\n2',
  'serial labels come from the caller (table cells stay empty in storage)',
)

// --- paste spread (F-18 / AC-20) ------------------------------------------------------

function matrixTable(rows: number, columns: number, prefix = 'r'): Parameters<typeof buildTable>[0] {
  return Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (_, column) => `${prefix}${row}${column}`),
  )
}

{
  // 2x2 paste lands at (4,3) of a 6x5 table; attributes from the Zhixu source are kept.
  const table = buildTable(matrixTable(6, 5))
  let state = createState(buildDoc(table))
  state = caretInCell(state, 4, 3)
  const parsed = parseClipboardTableHtml(
    '<table data-zhixu-table="true"><tbody>' +
    '<tr><td data-bg-color="#fde2e2" data-text-align="center"><p>A1</p></td>' +
    '<td data-bg-color="#d9f5d6" data-valign="middle"><p>B1</p></td></tr>' +
    '<tr><td><p>A2</p></td><td><p>B2</p></td></tr>' +
    '</tbody></table>',
  )
  assert.ok(parsed)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  const result = tableAt(state.doc, 0)
  const map = TableMap.get(result)
  assert.equal(map.width, 5)
  assert.equal(map.height, 6)
  assert.equal(cellAt(state.doc, 4, 3).textContent, 'A1')
  assert.equal(cellAt(state.doc, 4, 4).textContent, 'B1')
  assert.equal(cellAt(state.doc, 5, 3).textContent, 'A2')
  assert.equal(cellAt(state.doc, 5, 4).textContent, 'B2')
  assert.equal(cellAt(state.doc, 4, 3).attrs.backgroundColor, '#fde2e2')
  assert.equal(cellAt(state.doc, 4, 3).attrs.textAlign, 'center')
  assert.equal(cellAt(state.doc, 4, 4).attrs.backgroundColor, '#d9f5d6')
  assert.equal(cellAt(state.doc, 4, 4).attrs.verticalAlign, 'middle')
  assert.equal(cellAt(state.doc, 4, 2).textContent, 'r42', 'cells left of the paste untouched')
  assert.equal(cellAt(state.doc, 3, 3).textContent, 'r33', 'cells above the paste untouched')
  assert.equal(cellAt(state.doc, 0, 0).textContent, 'r00')
  const undone = undoState(state)
  assert.equal(cellAt(undone.doc, 4, 3).textContent, 'r43', 'one undo restores the overwritten cells')
  assert.equal(cellAt(undone.doc, 5, 4).textContent, 'r54')
}

{
  // Column overflow: pasting a 2x2 at the last row/last column appends a column and a row.
  const table = buildTable(matrixTable(2, 4))
  let state = createState(buildDoc(table))
  state = caretInCell(state, 1, 3)
  const parsed = parseClipboardTableHtml(
    '<table><tr><td>A1</td><td>B1</td></tr><tr><td>A2</td><td>B2</td></tr></table>',
  )
  assert.ok(parsed)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  const grown = tableAt(state.doc, 0)
  const map = TableMap.get(grown)
  assert.equal(map.width, 5, 'right column appended')
  assert.equal(map.height, 3, 'bottom row appended')
  assert.equal(cellAt(state.doc, 1, 3).textContent, 'A1')
  assert.equal(cellAt(state.doc, 1, 4).textContent, 'B1')
  assert.equal(cellAt(state.doc, 2, 3).textContent, 'A2')
  assert.equal(cellAt(state.doc, 2, 4).textContent, 'B2')
  assert.equal(cellAt(state.doc, 0, 3).textContent, 'r03')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'r12')
  assert.equal(cellAt(state.doc, 0, 4).textContent, '', 'other cells in the appended column are empty')
  assert.equal(cellAt(state.doc, 2, 0).textContent, '', 'other cells in the appended row are empty')
  const undone = undoState(state)
  assert.equal(TableMap.get(tableAt(undone.doc, 0)).width, 4, 'one undo removes the appended column and row')
  assert.equal(TableMap.get(tableAt(undone.doc, 0)).height, 2)
  assert.equal(cellAt(undone.doc, 1, 3).textContent, 'r13')
}

{
  // Row overflow: pasting 4 rows into a single-row table grows it to 4 rows.
  const table = buildTable([['P', 'Q', 'R']])
  let state = createState(buildDoc(table))
  state = caretInCell(state, 0, 0)
  const parsed = parseClipboardTableHtml(
    '<table><tr><td>A</td></tr><tr><td>B</td></tr><tr><td>C</td></tr><tr><td>D</td></tr></table>',
  )
  assert.ok(parsed)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  const grown = tableAt(state.doc, 0)
  assert.equal(TableMap.get(grown).height, 4)
  assert.equal(TableMap.get(grown).width, 3)
  assert.deepEqual(
    [0, 1, 2, 3].map((row) => cellAt(state.doc, row, 0).textContent),
    ['A', 'B', 'C', 'D'],
  )
  assert.equal(cellAt(state.doc, 0, 1).textContent, 'Q')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'R')
  assert.equal(cellAt(state.doc, 3, 1).textContent, '')
  const undone = undoState(state)
  assert.equal(TableMap.get(tableAt(undone.doc, 0)).height, 1)
  assert.equal(cellAt(undone.doc, 0, 0).textContent, 'P')
}

{
  // External origin: styles are not imported, merge structure is.
  const table = buildTable(matrixTable(3, 3))
  let state = createState(buildDoc(table))
  state = caretInCell(state, 0, 0)
  const parsed = parseClipboardTableHtml(
    '<table><tr><td rowspan="2" colspan="2" style="background-color:#fde2e2;text-align:center"><p>M</p></td>' +
    '<td style="background-color:#fde2e2"><p>R</p></td></tr><tr><td><p>B</p></td></tr></table>',
  )
  assert.ok(parsed)
  assert.equal(parsed.origin, 'external')
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  const result = tableAt(state.doc, 0)
  const map = TableMap.get(result)
  assert.equal(map.width, 3)
  assert.equal(map.height, 3)
  const anchor = cellAt(state.doc, 0, 0)
  assert.equal(anchor.attrs.colspan, 2)
  assert.equal(anchor.attrs.rowspan, 2)
  assert.equal(anchor.textContent, 'M')
  assert.equal(anchor.attrs.backgroundColor, null, 'external inline background not imported')
  assert.equal(anchor.attrs.textAlign, null, 'external inline alignment not imported')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'R')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'B')
  assert.equal(cellAt(state.doc, 2, 0).textContent, 'r20', 'cells below the pasted matrix untouched')
  assert.equal(map.problems, null)
  const undone = undoState(state)
  assert.equal(cellAt(undone.doc, 0, 0).attrs.colspan, 1)
  assert.equal(cellAt(undone.doc, 0, 0).textContent, 'r00')
}

{
  // Pasting into an existing merged region replaces it with a clean matrix.
  const mergedTable = buildTable([
    [{ text: 'M', colspan: 2, rowspan: 2 }, 'X'],
    ['Y'],
    ['A', 'B', 'C'],
  ])
  let state = createState(buildDoc(mergedTable))
  state = caretInCell(state, 0, 0)
  const parsed = parseClipboardTableHtml(
    '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>',
  )
  assert.ok(parsed)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  assert.equal(cellAt(state.doc, 0, 0).textContent, '1')
  assert.equal(cellAt(state.doc, 0, 1).textContent, '2')
  assert.equal(cellAt(state.doc, 1, 0).textContent, '3')
  assert.equal(cellAt(state.doc, 1, 1).textContent, '4')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'X')
  assert.equal(cellAt(state.doc, 0, 0).attrs.colspan, 1)
  assert.equal(cellAt(state.doc, 0, 0).attrs.rowspan, 1)
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'Y')
  assert.equal(cellAt(state.doc, 2, 0).textContent, 'A')
  assert.equal(cellAt(state.doc, 2, 2).textContent, 'C')
  const map = TableMap.get(tableAt(state.doc, 0))
  assert.equal(map.width, 3)
  assert.equal(map.height, 3)
  assert.equal(map.problems, null)
}

{
  // Serial column: paste spreads over data columns only and grows columns at the right.
  const serialTable = buildTable(
    [
      ['S0', 'A', 'B'],
      ['S1', 'C', 'D'],
      ['S2', 'E', 'F'],
    ],
    { serial: true },
  )
  let state = createState(buildDoc(serialTable))
  state = caretInCell(state, 0, 1)
  const parsed2x2 = parseClipboardTableHtml(
    '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>',
  )
  assert.ok(parsed2x2)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed2x2), true)
  state = next
  assert.equal(cellAt(state.doc, 0, 0).textContent, 'S0', 'serial column not overwritten')
  assert.equal(cellAt(state.doc, 0, 1).textContent, '1')
  assert.equal(cellAt(state.doc, 0, 2).textContent, '2')
  assert.equal(cellAt(state.doc, 1, 1).textContent, '3')
  assert.equal(cellAt(state.doc, 1, 2).textContent, '4')
  assert.equal(cellAt(state.doc, 2, 0).textContent, 'S2')

  // 3 wide x 2 high from data cell (2,1): grows one column and one row; serial untouched.
  state = caretInCell(state, 2, 1)
  const parsed3x2 = parseClipboardTableHtml(
    '<table><tr><td>a</td><td>b</td><td>c</td></tr><tr><td>d</td><td>e</td><td>f</td></tr></table>',
  )
  assert.ok(parsed3x2)
  next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed3x2), true)
  state = next
  const grown = tableAt(state.doc, 0)
  const map = TableMap.get(grown)
  assert.equal(map.width, 4, 'serial + 3 data columns')
  assert.equal(map.height, 4)
  assert.deepEqual(
    [0, 1, 2, 3].map((row) => cellAt(state.doc, row, 0).textContent),
    ['S0', 'S1', 'S2', ''],
    'appended row serial cell stays empty; serial column untouched',
  )
  assert.deepEqual(
    ['a', 'b', 'c'].map((_, column) => cellAt(state.doc, 2, 1 + column).textContent),
    ['a', 'b', 'c'],
  )
  assert.deepEqual(
    ['d', 'e', 'f'].map((_, column) => cellAt(state.doc, 3, 1 + column).textContent),
    ['d', 'e', 'f'],
  )
  const undone = undoState(state)
  assert.equal(TableMap.get(tableAt(undone.doc, 0)).width, 3)
  assert.equal(TableMap.get(tableAt(undone.doc, 0)).height, 3)
}

{
  // CellSelection anchored on the serial cell clamps the paste to data column 0.
  const serialTable = buildTable(
    [
      [{ text: 'S0', colwidth: [40] }, 'A', 'B'],
      [{ text: 'S1', colwidth: [40] }, 'C', 'D'],
    ],
    { serial: true },
  )
  let state = createState(buildDoc(serialTable))
  state = selectRect(state, { top: 1, left: 0, bottom: 2, right: 1 })
  assert.ok(state.selection instanceof CellSelection)
  const parsed = parseClipboardTableHtml('<table><tr><td>Z</td></tr></table>')
  assert.ok(parsed)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  assert.equal(cellAt(state.doc, 1, 0).textContent, 'S1', 'serial cell untouched')
  assert.equal(cellAt(state.doc, 1, 1).textContent, 'Z', 'pasted at the first data column')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'D')
}

// --- plain text / TSV paste into the current cell only (F-18 ③ / AC-21) ---------------

assert.deepEqual(plainTextToCellParagraphs('P1\tP2\nQ1\tQ2'), ['P1 P2', 'Q1 Q2'])
assert.deepEqual(plainTextToCellParagraphs('single'), ['single'])
assert.deepEqual(plainTextToCellParagraphs('a\r\nb\r\n'), ['a', 'b'])

{
  const table = buildTable(matrixTable(3, 3))
  let state = createState(buildDoc(table))
  state = caretInCell(state, 1, 1)
  const before = cellAt(state.doc, 1, 1).textContent
  assert.equal(before, 'r11')
  // Use an empty cell for the AC-21 case.
  const emptyTable = buildTable([
    ['A', 'B', 'C'],
    ['D', '', 'F'],
    ['G', 'H', 'I'],
  ])
  state = createState(buildDoc(emptyTable))
  state = caretInCell(state, 1, 1)
  let next = state
  assert.equal(
    insertPlainTextIntoTableCell(state, (tr) => { next = applyClosedTransaction(state, tr) }, 'P1\tP2\nQ1\tQ2'),
    true,
  )
  state = next
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 1, 1)), ['P1 P2', 'Q1 Q2'])
  const map = TableMap.get(tableAt(state.doc, 0))
  assert.equal(map.width, 3, 'no cells created')
  assert.equal(map.height, 3, 'no rows created')
  assert.equal(cellAt(state.doc, 1, 0).textContent, 'D')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'F')
  assert.equal(cellAt(state.doc, 0, 1).textContent, 'B')
  assert.ok(state.selection instanceof TextSelection)
  const undone = undoState(state)
  assert.deepEqual(cellParagraphTexts(cellAt(undone.doc, 1, 1)), [''], 'one undo restores the empty cell')
}

{
  // Plain text pasted into a cell with existing text inserts at the caret without new cells.
  const table = buildTable([['Hello world', 'B'], ['C', 'D']])
  let state = createState(buildDoc(table))
  // Caret at the end of "Hello world".
  const tableNode = tableAt(state.doc, 0)
  const map = TableMap.get(tableNode)
  const cellPos = 1 + map.positionAt(0, 0, tableNode)
  const cellNode = tableNode.nodeAt(map.positionAt(0, 0, tableNode))
  assert.ok(cellNode)
  const endPos = cellPos + cellNode.nodeSize - 1
  state = state.apply(state.tr.setSelection(TextSelection.near(state.doc.resolve(endPos), -1)))
  let next = state
  assert.equal(insertPlainTextIntoTableCell(state, (tr) => { next = applyClosedTransaction(state, tr) }, '!'), true)
  state = next
  assert.equal(cellAt(state.doc, 0, 0).textContent, 'Hello world!')
  assert.equal(TableMap.get(tableAt(state.doc, 0)).width, 2)
  assert.equal(cellAt(state.doc, 0, 1).textContent, 'B')
}

{
  // CellSelection: plain text only replaces the anchor cell (no spread across the selection).
  const table = buildTable([
    ['A', 'B'],
    ['C', 'D'],
  ])
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 0, left: 0, bottom: 2, right: 2 })
  let next = state
  assert.equal(
    insertPlainTextIntoTableCell(state, (tr) => { next = applyClosedTransaction(state, tr) }, 'P1\tP2\nQ1\tQ2'),
    true,
  )
  state = next
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 0, 0)), ['P1 P2', 'Q1 Q2'])
  assert.equal(cellAt(state.doc, 0, 1).textContent, 'B', 'other selected cells untouched')
  assert.equal(cellAt(state.doc, 1, 0).textContent, 'C')
  assert.equal(cellAt(state.doc, 1, 1).textContent, 'D')
  assert.equal(TableMap.get(tableAt(state.doc, 0)).width, 2)
}

{
  // Serial cells reject plain-text insertion.
  const serialTable = buildTable(
    [
      ['', 'A'],
      ['', 'B'],
    ],
    { serial: true },
  )
  const state = caretInCell(createState(buildDoc(serialTable)), 0, 0)
  let dispatched = false
  assert.equal(
    insertPlainTextIntoTableCell(state, () => { dispatched = true }, 'X'),
    false,
  )
  assert.equal(dispatched, false)
}


// --- additional edge cases: empty rows / targeting merged cells ----------------------

{
  const parsed = parseClipboardTableHtml(
    '<table><tbody><tr><td rowspan="2" colspan="2"><p>M</p></td></tr><tr></tr></tbody></table>',
  )
  assert.ok(parsed)
  assert.equal(parsed.width, 2)
  assert.equal(parsed.height, 2, 'an empty <tr> still counts as a row for rowspan height')
  assert.equal(parsed.rows[1].length, 0, 'row covered by the rowspan has no anchor cells')
  assert.equal(parsed.rows[0][0].rowspan, 2)

  const table = buildTable(matrixTable(3, 3))
  let state = createState(buildDoc(table))
  state = caretInCell(state, 0, 0)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  const result = tableAt(state.doc, 0)
  const map = TableMap.get(result)
  assert.equal(map.width, 3)
  assert.equal(map.height, 3)
  assert.equal(cellAt(state.doc, 0, 0).attrs.colspan, 2)
  assert.equal(cellAt(state.doc, 0, 0).attrs.rowspan, 2)
  assert.equal(cellAt(state.doc, 0, 0).textContent, 'M')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'r02', 'cell right of the pasted matrix kept')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'r12')
  assert.equal(cellAt(state.doc, 2, 0).textContent, 'r20')
  assert.equal(map.problems, null)
}

{
  // Paste a single cell at the top-left of an existing 2x2 merged cell: the merged cell is
  // split, the covered slot is replaced and the other pieces are empty.
  const mergedTable = buildTable([
    [{ text: 'M', colspan: 2, rowspan: 2 }, 'X'],
    ['Y'],
    ['A', 'B', 'C'],
  ])
  let state = createState(buildDoc(mergedTable))
  state = caretInCell(state, 0, 0)
  const parsed = parseClipboardTableHtml('<table><tr><td>P</td></tr></table>')
  assert.ok(parsed)
  let next = state
  assert.equal(applyCellTablePaste(state, (tr) => { next = applyClosedTransaction(state, tr) }, parsed), true)
  state = next
  const result = tableAt(state.doc, 0)
  const map = TableMap.get(result)
  assert.equal(map.width, 3)
  assert.equal(map.height, 3)
  assert.equal(cellAt(state.doc, 0, 0).textContent, 'P')
  assert.equal(cellAt(state.doc, 0, 0).attrs.colspan, 1)
  assert.equal(cellAt(state.doc, 0, 0).attrs.rowspan, 1)
  assert.equal(cellAt(state.doc, 0, 1).textContent, '', 'split-off right piece empty')
  assert.equal(cellAt(state.doc, 1, 0).textContent, '', 'split-off bottom piece empty')
  assert.equal(cellAt(state.doc, 1, 1).textContent, '')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'X')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'Y')
  assert.equal(map.problems, null)
}

console.log('ok tableClipboard tests')
