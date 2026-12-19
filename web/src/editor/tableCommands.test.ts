/**
 * Unit tests for F-17 (merge/split), F-18 clear, F-20 append row (PRD
 * editor-table-feishu-parity AC-19 / AC-22 / AC-24 / AC-29).
 *
 * Run with `node scripts/run-tests.mjs src/editor/tableCommands.test.ts` (or
 * `npm run test:board`).
 */
import assert from 'node:assert/strict'
import { TableMap, CellSelection } from '@tiptap/pm/tables'
import { TextSelection } from '@tiptap/pm/state'
import {
  appendTableRow,
  canMergeTableCellSelection,
  canSplitTableCellSelection,
  clearSelectedTableCells,
  mergeSelectedTableCells,
  planMergedBlocks,
  planMergedParagraphTexts,
  planSplitTableCell,
  splitSelectedTableCells,
  tableCellContextForSelection,
} from './tableCommands'
import { describeTableSelection } from './tableInteractions'
import {
  applyClosedTransaction,
  buildDoc,
  buildTable,
  caretInCell,
  cellAt,
  cellParagraphTexts,
  createState,
  redoState,
  runTableCommand,
  selectRect,
  tableAt,
  tableTestSchema,
  undoState,
} from './tableTestHelpers'

// --- pure merge plan ------------------------------------------------------------------

assert.deepEqual(
  planMergedParagraphTexts([['A'], ['B', 'B2'], [''], ['  ']]),
  ['A', 'B', 'B2'],
  'AC-19: row-major paragraphs, blank paragraphs skipped, no separators',
)
assert.deepEqual(planMergedParagraphTexts([[''], ['  ']]), [''], 'all-blank merge leaves one empty paragraph')
assert.deepEqual(
  planMergedBlocks([
    [{ type: 'paragraph', text: '' }],
    [{ type: 'heading', text: 'H' }, { type: 'paragraph', text: 'P' }],
  ]),
  [{ type: 'heading', text: 'H' }, { type: 'paragraph', text: 'P' }],
  'empty anchor paragraph skipped; non-paragraph blocks preserved',
)

// --- pure split plan ------------------------------------------------------------------

assert.equal(planSplitTableCell({ colspan: 1, rowspan: 1 }), null, 'single cell cannot split')
assert.deepEqual(
  planSplitTableCell({ colspan: 2, rowspan: 1, colwidth: [150, 100] }),
  {
    rowspan: 1,
    colspan: 2,
    cells: [
      { row: 0, column: 0, anchor: true, colwidth: [150] },
      { row: 0, column: 1, anchor: false, colwidth: [100] },
    ],
  },
  'own colwidth restored per split column',
)
assert.deepEqual(
  planSplitTableCell({ colspan: 2, rowspan: 1, colwidth: null }, { tableWidths: [120, 80] }),
  {
    rowspan: 1,
    colspan: 2,
    cells: [
      { row: 0, column: 0, anchor: true, colwidth: [120] },
      { row: 0, column: 1, anchor: false, colwidth: [80] },
    ],
  },
  'table colwidth fallback restores original column widths',
)
assert.deepEqual(
  planSplitTableCell({ colspan: 2, rowspan: 1, colwidth: [200] }),
  {
    rowspan: 1,
    colspan: 2,
    cells: [
      { row: 0, column: 0, anchor: true, colwidth: [100] },
      { row: 0, column: 1, anchor: false, colwidth: [100] },
    ],
  },
  'single total colwidth splits evenly',
)
assert.equal(
  planSplitTableCell({ colspan: 2, rowspan: 1, colwidth: null })?.cells[0].colwidth,
  null,
  'no width information leaves colwidth unset',
)
const plan4 = planSplitTableCell({ colspan: 3, rowspan: 2, colwidth: null })
assert.equal(plan4?.cells.length, 6)
assert.deepEqual(plan4?.cells.filter((cell) => cell.anchor), [{ row: 0, column: 0, anchor: true, colwidth: null }])

// --- F-17 merge command ---------------------------------------------------------------

function threeByThreeState(): ReturnType<typeof createState> {
  const table = buildTable([
    ['A', ['B', 'B2'], 'C'],
    ['', '', 'F'],
    ['G', 'H', 'I'],
  ])
  return createState(buildDoc(table))
}

{
  let state = threeByThreeState()
  state = selectRect(state, { top: 0, left: 0, bottom: 2, right: 2 })
  assert.equal(canMergeTableCellSelection(state), true, '2x2 rectangle is mergeable')
  const result = runTableCommand(state, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  const table = tableAt(state.doc, 0)
  const merged = cellAt(state.doc, 0, 0)
  assert.equal(merged.type.name, 'tableCell', 'merged cell type follows the anchor (td)')
  assert.equal(merged.attrs.colspan, 2)
  assert.equal(merged.attrs.rowspan, 2)
  assert.deepEqual(cellParagraphTexts(merged), ['A', 'B', 'B2'], 'AC-19 paragraph order, no lost text')
  assert.equal(table.child(0).childCount, 2, 'row 0 keeps anchor + col 2')
  assert.equal(table.child(1).childCount, 1, 'row 1 keeps col 2 only (covered cells removed)')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'C')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'F')
  assert.equal(cellAt(state.doc, 2, 0).textContent, 'G')
  const map = TableMap.get(table)
  assert.equal(map.width, 3)
  assert.equal(map.height, 3)
  assert.equal(map.problems, null, 'TableMap rebuilds cleanly')
  assert.ok(state.selection instanceof CellSelection, 'selection collapses to the merged anchor')
  assert.equal(canSplitTableCellSelection(state), true, 'merged anchor can be split')

  // Split restores the 3x3 grid; all text stays in the anchor, new cells are empty.
  const split = runTableCommand(state, (s, d) => splitSelectedTableCells(s, d))
  assert.equal(split.handled, true)
  state = split.state
  const splitTable = tableAt(state.doc, 0)
  const splitMap = TableMap.get(splitTable)
  assert.equal(splitMap.width, 3)
  assert.equal(splitMap.height, 3)
  assert.equal(splitTable.child(0).childCount, 3)
  assert.equal(splitTable.child(1).childCount, 3)
  const anchor = cellAt(state.doc, 0, 0)
  assert.deepEqual(cellParagraphTexts(anchor), ['A', 'B', 'B2'], 'all text stays in the anchor cell')
  assert.equal(anchor.attrs.colspan, 1)
  assert.equal(anchor.attrs.rowspan, 1)
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 0, 1)), [''], 'split-off cell is empty')
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 1, 0)), [''], 'split-off cell is empty')
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 1, 1)), [''], 'split-off cell is empty')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'C')

  // Two undos: split -> merged, merged -> original.
  const undoneOnce = undoState(state)
  assert.equal(cellAt(undoneOnce.doc, 0, 0).attrs.colspan, 2, 'first undo returns to merged state')
  assert.equal(cellAt(undoneOnce.doc, 0, 0).attrs.rowspan, 2)
  assert.equal(tableAt(undoneOnce.doc, 0).child(1).childCount, 1)
  const undoneTwice = undoState(undoneOnce)
  assert.equal(tableAt(undoneTwice.doc, 0).child(0).childCount, 3, 'second undo returns to the original grid')
  assert.equal(cellAt(undoneTwice.doc, 0, 0).textContent, 'A')
  assert.deepEqual(cellParagraphTexts(cellAt(undoneTwice.doc, 0, 1)), ['B', 'B2'])
  assert.equal(cellAt(undoneTwice.doc, 1, 0).textContent, '')
  assert.equal(cellAt(undoneTwice.doc, 1, 1).textContent, '')
  // Redo restores the merge and split steps.
  const redoneOnce = redoState(undoneTwice)
  assert.equal(cellAt(redoneOnce.doc, 0, 0).attrs.colspan, 2, 'redo restores the merge')
  const redoneTwice = redoState(redoneOnce)
  assert.deepEqual(cellParagraphTexts(cellAt(redoneTwice.doc, 0, 0)), ['A', 'B', 'B2'])
  assert.equal(cellAt(redoneTwice.doc, 0, 1).attrs.colspan, 1)
}

// Merge skips blank paragraphs across cells and keeps the anchor's attributes/type.
{
  const table = buildTable(
    [
      [
        { text: ['', 'A'], backgroundColor: '#fde2e2', textAlign: 'center', verticalAlign: 'middle', header: true },
        { text: ['', 'B'], backgroundColor: '#feead2' },
        'C',
      ],
      [{ text: ['  ', 'D'] }, { text: [''] }, 'F'],
      ['G', 'H', 'I'],
    ],
  )
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 0, left: 0, bottom: 2, right: 2 })
  const result = runTableCommand(state, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  const merged = cellAt(state.doc, 0, 0)
  assert.equal(merged.type.name, 'tableHeader', 'anchor th stays th')
  assert.deepEqual(cellParagraphTexts(merged), ['A', 'B', 'D'], 'blank paragraphs (including whitespace-only) skipped')
  assert.equal(merged.attrs.backgroundColor, '#fde2e2', 'anchor style attributes kept')
  assert.equal(merged.attrs.textAlign, 'center')
  assert.equal(merged.attrs.verticalAlign, 'middle')
}

// Merge guards: single cell, serial column, non-rectangular selections.
{
  const table = buildTable([['A', 'B', 'C'], ['D', 'E', 'F'], ['G', 'H', 'I']])
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 1, left: 1, bottom: 2, right: 2 })
  assert.equal(canMergeTableCellSelection(state), false, 'single cell selection cannot merge')
  const single = runTableCommand(state, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(single.handled, false)
  assert.equal(single.state.doc.eq(state.doc), true, 'document unchanged')

  const serialTable = buildTable(
    [
      ['', 'A', 'B'],
      ['', 'C', 'D'],
    ],
    { serial: true },
  )
  let serialState = createState(buildDoc(serialTable))
  serialState = selectRect(serialState, { top: 0, left: 0, bottom: 2, right: 2 })
  assert.equal(canMergeTableCellSelection(serialState), false, 'serial column included cannot merge')
  const serialMerge = runTableCommand(serialState, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(serialMerge.handled, false)
  assert.equal(serialMerge.state.doc.eq(serialState.doc), true)
  // Selecting only data columns of a serial table can merge.
  serialState = selectRect(serialState, { top: 0, left: 1, bottom: 2, right: 3 })
  assert.equal(canMergeTableCellSelection(serialState), true)
  const dataMerge = runTableCommand(serialState, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(dataMerge.handled, true)
  assert.equal(cellAt(dataMerge.state.doc, 0, 1).attrs.colspan, 2)
  assert.equal(cellAt(dataMerge.state.doc, 0, 1).attrs.rowspan, 2)
  assert.equal(cellAt(dataMerge.state.doc, 0, 0).textContent, '', 'serial column untouched')

  // A single already-merged cell spanning two grid slots is still one cell: cannot merge.
  const mergedGrid = [
    { cells: [{ type: 'tableCell', colspan: 2 }, { type: 'tableCell' }] },
    { cells: [{ type: 'tableCell' }, { type: 'tableCell' }, { type: 'tableCell' }] },
  ]
  assert.equal(
    describeTableSelection(mergedGrid, { top: 0, left: 0, bottom: 1, right: 2 }).canMerge,
    false,
    'single merged cell is not mergeable',
  )

  // A selection covering only one already-merged cell (2 grid slots, 1 cell) cannot merge.
  const mergedSingleTable = buildTable([[{ text: 'M', colspan: 2 }, 'B'], ['C', 'D', 'E']])
  let mergedSingleState = createState(buildDoc(mergedSingleTable))
  mergedSingleState = selectRect(mergedSingleState, { top: 0, left: 0, bottom: 1, right: 2 })
  assert.equal(canMergeTableCellSelection(mergedSingleState), false, 'a single merged cell cannot be merged again')
  const mergedSingle = runTableCommand(mergedSingleState, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(mergedSingle.handled, false)
  assert.equal(mergedSingle.state.doc.eq(mergedSingleState.doc), true)
}

// Merge across a full table merges to one anchor cell without breaking the TableMap.
{
  const table = buildTable([['A', 'B'], ['C', 'D']])
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 0, left: 0, bottom: 2, right: 2 })
  const result = runTableCommand(state, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  const merged = cellAt(state.doc, 0, 0)
  assert.equal(merged.attrs.colspan, 2)
  assert.equal(merged.attrs.rowspan, 2)
  assert.deepEqual(cellParagraphTexts(merged), ['A', 'B', 'C', 'D'])
  const map = TableMap.get(tableAt(state.doc, 0))
  assert.equal(map.width, 2)
  assert.equal(map.height, 2)
  assert.equal(map.problems, null)
  // And splitting it restores the 2x2 grid with all text in the anchor.
  const split = runTableCommand(state, (s, d) => splitSelectedTableCells(s, d))
  assert.equal(split.handled, true)
  const restored = tableAt(split.state.doc, 0)
  assert.equal(restored.child(0).childCount, 2)
  assert.equal(restored.child(1).childCount, 2)
  assert.deepEqual(cellParagraphTexts(cellAt(split.state.doc, 0, 0)), ['A', 'B', 'C', 'D'])
  assert.equal(cellAt(split.state.doc, 0, 1).textContent, '')
  assert.equal(cellAt(split.state.doc, 1, 0).textContent, '')
  assert.equal(cellAt(split.state.doc, 1, 1).textContent, '')
}

// Split from a caret inside a merged cell (no CellSelection) works too.
{
  const mergedTable = tableTestSchema.nodes.table.create(null, [
    tableTestSchema.nodes.tableRow.create(null, [
      tableTestSchema.nodes.tableCell.create(
        { colspan: 2, rowspan: 2, backgroundColor: '#e1eaff', stickyColumn: true },
        tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('M')),
      ),
      tableTestSchema.nodes.tableCell.create(null, tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('X'))),
    ]),
    tableTestSchema.nodes.tableRow.create(null, [
      tableTestSchema.nodes.tableCell.create(null, tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('Y'))),
    ]),
  ])
  let state = createState(buildDoc(mergedTable))
  state = caretInCell(state, 0, 0)
  assert.equal(canSplitTableCellSelection(state), true)
  const result = runTableCommand(state, (s, d) => splitSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  const restored = tableAt(state.doc, 0)
  const map = TableMap.get(restored)
  assert.equal(map.width, 3)
  assert.equal(map.height, 2)
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 0, 0)), ['M'])
  assert.equal(cellAt(state.doc, 0, 1).textContent, '')
  assert.equal(cellAt(state.doc, 1, 1).textContent, '')
  assert.equal(cellAt(state.doc, 1, 0).attrs.backgroundColor, '#e1eaff', 'style attrs copied to split cells')
  assert.equal(cellAt(state.doc, 1, 1).attrs.stickyColumn, true)
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'X')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'Y')
}

// Split restores table column widths when the merged cell itself had no colwidth.
{
  const table = buildTable(
    [
      [{ text: 'M', colspan: 2, colwidth: null }, { text: 'X', colwidth: [100] }],
      [{ text: 'L', colwidth: [120] }, { text: 'R', colwidth: [80] }, { text: 'Z', colwidth: [100] }],
    ],
  )
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 0, left: 0, bottom: 1, right: 2 })
  const result = runTableCommand(state, (s, d) => splitSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  assert.deepEqual(cellAt(state.doc, 0, 0).attrs.colwidth, [120], 'anchor recovers column 0 width from the table')
  assert.deepEqual(cellAt(state.doc, 0, 1).attrs.colwidth, [80], 'new cell recovers column 1 width from the table')
  assert.equal(cellAt(state.doc, 0, 0).textContent, 'M')
  assert.equal(cellAt(state.doc, 0, 1).textContent, '')
}

// --- F-18 clear selected cells --------------------------------------------------------

{
  const table = buildTable(
    [
      [{ text: 'A', backgroundColor: '#fde2e2', textAlign: 'center' }, { text: ['B', 'B2'], backgroundColor: '#feead2' }, 'C'],
      ['D', 'E', 'F'],
      ['G', 'H', 'I'],
    ],
    { rowAttrs: [{ rowHeight: 120 }, { rowHeight: 96 }, {}] },
  )
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 0, left: 0, bottom: 2, right: 2 })
  const result = runTableCommand(state, (s, d) => clearSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  const cleared = tableAt(state.doc, 0)
  assert.equal(cleared.childCount, 3)
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 0, 0)), [''], 'cell 0,0 cleared')
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 0, 1)), [''], 'multi-paragraph cell cleared to one paragraph')
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 1, 0)), [''])
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 1, 1)), [''])
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'C', 'cells outside the selection untouched')
  assert.equal(cellAt(state.doc, 2, 0).textContent, 'G')
  assert.equal(cellAt(state.doc, 0, 0).attrs.backgroundColor, '#fde2e2', 'background kept')
  assert.equal(cellAt(state.doc, 0, 0).attrs.textAlign, 'center', 'alignment kept')
  assert.equal(cellAt(state.doc, 0, 1).attrs.backgroundColor, '#feead2')
  assert.equal(cellAt(state.doc, 1, 1).attrs.colspan, 1)
  assert.equal(cleared.child(0).attrs.rowHeight, null, 'affected row height falls back to auto')
  assert.equal(cleared.child(1).attrs.rowHeight, null)
  assert.ok(state.selection instanceof CellSelection, 'selection preserved after clearing')
  const selectionRect = (() => {
    const sel = state.selection as CellSelection
    const tableStart = sel.$anchorCell.start(-1)
    const map = TableMap.get(cleared)
    return map.rectBetween(sel.$anchorCell.pos - tableStart, sel.$headCell.pos - tableStart)
  })()
  assert.deepEqual(selectionRect, { top: 0, left: 0, bottom: 2, right: 2 }, 'selection still covers the 2x2 region')
  const undone = undoState(state)
  assert.equal(cellAt(undone.doc, 0, 0).textContent, 'A', 'undo restores text')
  assert.deepEqual(cellParagraphTexts(cellAt(undone.doc, 0, 1)), ['B', 'B2'])
  assert.equal(tableAt(undone.doc, 0).child(0).attrs.rowHeight, 120, 'undo restores row height')
  assert.equal(tableAt(undone.doc, 0).child(1).attrs.rowHeight, 96)
}

// Clear skips the serial column and preserves merged spans.
{
  const serialTable = tableTestSchema.nodes.table.create({ serial: true }, [
    tableTestSchema.nodes.tableRow.create({ rowHeight: 100 }, [
      tableTestSchema.nodes.tableCell.create(null, tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('serial0'))),
      tableTestSchema.nodes.tableCell.create({ colspan: 2 }, tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('M'))),
    ]),
    tableTestSchema.nodes.tableRow.create({ rowHeight: 100 }, [
      tableTestSchema.nodes.tableCell.create(null, tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('serial1'))),
      tableTestSchema.nodes.tableCell.create(null, tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('C'))),
      tableTestSchema.nodes.tableCell.create(null, tableTestSchema.nodes.paragraph.create(null, tableTestSchema.text('D'))),
    ]),
  ])
  let state = createState(buildDoc(serialTable))
  state = selectRect(state, { top: 0, left: 0, bottom: 2, right: 3 })
  const result = runTableCommand(state, (s, d) => clearSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  assert.equal(cellAt(state.doc, 0, 0).textContent, 'serial0', 'serial column cell skipped')
  assert.equal(cellAt(state.doc, 1, 0).textContent, 'serial1', 'serial column cell skipped')
  const merged = cellAt(state.doc, 0, 1)
  assert.equal(merged.attrs.colspan, 2, 'merged span preserved')
  assert.deepEqual(cellParagraphTexts(merged), [''])
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 1, 1)), [''])
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 1, 2)), [''])
  assert.equal(tableAt(state.doc, 0).child(0).attrs.rowHeight, null)
  assert.ok(state.selection instanceof CellSelection)
}

// --- F-20 append row ------------------------------------------------------------------

{
  const table = buildTable(
    [
      [{ text: 'A', colwidth: [120] }, { text: 'B', colwidth: [150] }],
      [{ text: 'C', colwidth: [120] }, { text: 'D', colwidth: [150] }],
    ],
  )
  let state = createState(buildDoc(table))
  state = caretInCell(state, 1, 1)
  let next = state
  const handled = appendTableRow(state, (tr) => { next = applyClosedTransaction(state, tr) }, 0, 1)
  assert.equal(handled, true)
  state = next
  const grown = tableAt(state.doc, 0)
  assert.equal(grown.childCount, 3)
  assert.equal(cellAt(state.doc, 2, 0).textContent, '')
  assert.equal(cellAt(state.doc, 2, 1).textContent, '')
  assert.deepEqual(cellAt(state.doc, 2, 0).attrs.colwidth, [120], 'new row carries column widths')
  assert.deepEqual(cellAt(state.doc, 2, 1).attrs.colwidth, [150])
  assert.ok(state.selection instanceof TextSelection)
  const context = tableCellContextForSelection(state)
  assert.deepEqual(context?.cellRect, { top: 2, left: 1, right: 2, bottom: 3 }, 'caret lands in the new row target cell')
  const undone = undoState(state)
  assert.equal(tableAt(undone.doc, 0).childCount, 2, 'one undo removes the appended row')
}

// Appending after a full header row uses body cells; header-column tables keep the column type.
{
  const headerOnly = buildTable([[{ text: 'H1', header: true }, { text: 'H2', header: true }]])
  let state = createState(buildDoc(headerOnly))
  state = caretInCell(state, 0, 0)
  let next = state
  assert.equal(appendTableRow(state, (tr) => { next = applyClosedTransaction(state, tr) }, 0, 0), true)
  state = next
  assert.equal(cellAt(state.doc, 1, 0).type.name, 'tableCell', 'appended row after header-only uses body cells')
  assert.equal(cellAt(state.doc, 1, 1).type.name, 'tableCell')

  const headerColumn = buildTable([
    [{ text: 'H', header: true }, 'A'],
    [{ text: 'H2', header: true }, 'B'],
  ])
  state = createState(buildDoc(headerColumn))
  state = caretInCell(state, 0, 1)
  next = state
  assert.equal(appendTableRow(state, (tr) => { next = applyClosedTransaction(state, tr) }, 0, 1), true)
  state = next
  assert.equal(cellAt(state.doc, 2, 0).type.name, 'tableHeader', 'header column type copied')
  assert.equal(cellAt(state.doc, 2, 1).type.name, 'tableCell')
}

// Serial table append keeps the serial column empty and body-typed.
{
  const serialTable = buildTable(
    [
      ['', 'A'],
      ['', 'B'],
    ],
    { serial: true },
  )
  let state = createState(buildDoc(serialTable))
  state = caretInCell(state, 1, 1)
  let next = state
  assert.equal(appendTableRow(state, (tr) => { next = applyClosedTransaction(state, tr) }, 0, 1), true)
  state = next
  assert.equal(tableAt(state.doc, 0).childCount, 3)
  assert.equal(cellAt(state.doc, 2, 0).textContent, '')
  assert.equal(cellAt(state.doc, 2, 1).textContent, '')
  assert.equal(cellAt(state.doc, 2, 0).type.name, 'tableCell')
  const context = tableCellContextForSelection(state)
  assert.equal(context?.cellRect.left, 1, 'caret in first data column')
  assert.equal(context?.cellRect.top, 2)
}


// --- additional F-17 coverage: widths, multiple merged cells, selection after split ---

{
  // Merging carries the spanned column widths; splitting restores them per column.
  const table = buildTable([
    [{ text: 'A', colwidth: [150] }, { text: 'B', colwidth: [100] }, { text: 'C', colwidth: [80] }],
    [{ text: 'D', colwidth: [150] }, { text: 'E', colwidth: [100] }, { text: 'F', colwidth: [80] }],
  ])
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 0, left: 0, bottom: 1, right: 2 })
  let result = runTableCommand(state, (s, d) => mergeSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  assert.deepEqual(cellAt(state.doc, 0, 0).attrs.colwidth, [150, 100], 'merged anchor carries both column widths')
  const split = runTableCommand(state, (s, d) => splitSelectedTableCells(s, d))
  assert.equal(split.handled, true)
  state = split.state
  assert.deepEqual(cellAt(state.doc, 0, 0).attrs.colwidth, [150])
  assert.deepEqual(cellAt(state.doc, 0, 1).attrs.colwidth, [100])
  assert.equal(cellAt(state.doc, 0, 2).attrs.colwidth[0], 80)
}

{
  // Splitting a selection containing two merged cells splits both in one transaction and
  // keeps the selection covering the same grid rectangle.
  const table = buildTable([
    [{ text: 'M', colspan: 2, rowspan: 2 }, 'X'],
    ['Y'],
    ['A', { text: 'B', colspan: 2 }],
  ])
  let state = createState(buildDoc(table))
  state = selectRect(state, { top: 0, left: 0, bottom: 3, right: 3 })
  assert.equal(canSplitTableCellSelection(state), true)
  const result = runTableCommand(state, (s, d) => splitSelectedTableCells(s, d))
  assert.equal(result.handled, true)
  state = result.state
  const restored = tableAt(state.doc, 0)
  const map = TableMap.get(restored)
  assert.equal(map.width, 3)
  assert.equal(map.height, 3)
  assert.equal(map.problems, null)
  assert.deepEqual(cellParagraphTexts(cellAt(state.doc, 0, 0)), ['M'])
  assert.equal(cellAt(state.doc, 0, 1).textContent, '')
  assert.equal(cellAt(state.doc, 1, 0).textContent, '')
  assert.equal(cellAt(state.doc, 1, 1).textContent, '')
  assert.equal(cellAt(state.doc, 2, 1).textContent, 'B', 'second merged anchor keeps its text')
  assert.equal(cellAt(state.doc, 2, 2).textContent, '', 'second split-off cell empty')
  assert.equal(cellAt(state.doc, 0, 2).textContent, 'X')
  assert.equal(cellAt(state.doc, 1, 2).textContent, 'Y')
  assert.equal(cellAt(state.doc, 2, 0).textContent, 'A')
  assert.ok(state.selection instanceof CellSelection)
  const sel = state.selection as CellSelection
  const tableStart = sel.$anchorCell.start(-1)
  assert.deepEqual(
    map.rectBetween(sel.$anchorCell.pos - tableStart, sel.$headCell.pos - tableStart),
    { top: 0, left: 0, bottom: 3, right: 3 },
    'selection stays on the original rect after split',
  )
}

console.log('ok tableCommands tests')
