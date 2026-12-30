/**
 * Column-resize rules: zero-delta clicks, merged cells, partial colwidth data and one-step
 * history commits. Run with `npm run test:board`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Table } from '@tiptap/extension-table'
import { TableMap } from '@tiptap/pm/tables'

import {
  TABLE_COLUMN_RESIZE_DRAG_THRESHOLD,
  columnEndAtCellPosition,
  columnResizeHitRadius,
  documentsDifferOnlyByColwidth,
  hasColumnResizeDragStarted,
  leftColumnHandlePosition,
  pickColumnBoundaryAtPoint,
  planColumnResizeWidths,
  planTableColumnWidthUpdates,
} from './tableColumnResize'
import {
  TABLE_COLUMN_RESIZE_PRIORITY,
  TableColumnResize,
} from './tableColumnResizePlugin'
import {
  applyClosedTransaction,
  buildDoc,
  buildTable,
  cellAt,
  cellDocPos,
  createState,
  tableAt,
  undoState,
} from './tableTestHelpers'

const initial = [150, 100, 100]

assert.ok(
  (TableColumnResize.config.priority ?? 100) > (Table.config.priority ?? 100),
  'column resize plugin must run before tableEditing regardless of extension registration order',
)
assert.equal(TableColumnResize.config.priority, TABLE_COLUMN_RESIZE_PRIORITY)

const fourColTable = buildTable([
  [
    { text: 'A1', colwidth: [150] },
    { text: 'B1', colwidth: [100] },
    { text: 'C1', colwidth: [100] },
    { text: 'D1', colwidth: [100] },
  ],
  [
    { text: 'A2', colwidth: [150] },
    { text: 'B2', colwidth: [100] },
    { text: 'C2', colwidth: [100] },
    { text: 'D2', colwidth: [100] },
  ],
])
const fourColDoc = buildDoc(fourColTable)
for (let column = 0; column < 4; column++) {
  assert.equal(
    columnEndAtCellPosition(fourColDoc, cellDocPos(0, fourColTable, 0, column)),
    column,
    `first-row column ${column} boundary targets its own column`,
  )
  assert.equal(
    columnEndAtCellPosition(fourColDoc, cellDocPos(0, fourColTable, 1, column)),
    column,
    `second-row column ${column} boundary targets its own column`,
  )
}

const boundaryCandidates = [
  { cellPosition: 1, targetColumn: 0, edgeX: 150, top: 0, bottom: 40 },
  { cellPosition: 8, targetColumn: 1, edgeX: 250, top: 0, bottom: 40 },
  { cellPosition: 15, targetColumn: 2, edgeX: 350, top: 0, bottom: 40 },
  { cellPosition: 22, targetColumn: 3, edgeX: 450, top: 0, bottom: 40 },
]
for (let column = 0; column < 4; column++) {
  const edgeX = 150 + column * 100
  for (const offset of [-2, 0, 2]) {
    const hit = pickColumnBoundaryAtPoint(boundaryCandidates, edgeX + offset, 20, 6)
    assert.equal(hit?.targetColumn, column, `boundary ${column} stays draggable at offset ${offset}`)
  }
}
assert.equal(
  pickColumnBoundaryAtPoint(boundaryCandidates, 151, 20, 6)?.targetColumn,
  0,
  'equal-distance hits choose a deterministic left boundary',
)
assert.equal(
  pickColumnBoundaryAtPoint(boundaryCandidates, 150, 50, 6),
  null,
  'a boundary outside the row vertical span is ignored',
)
assert.equal(
  pickColumnBoundaryAtPoint(boundaryCandidates, 158, 20, 6),
  null,
  'pointer outside the horizontal heat zone is ignored',
)
assert.equal(
  pickColumnBoundaryAtPoint(boundaryCandidates, 150, 20, Number.NaN),
  null,
  'invalid handle width cannot select a boundary',
)

const mergedBoundaryCandidates = [
  { cellPosition: 1, targetColumn: 0, edgeX: 150, top: 0, bottom: 40 },
  { cellPosition: 8, targetColumn: 2, edgeX: 350, top: 40, bottom: 80 },
  { cellPosition: 22, targetColumn: 3, edgeX: 450, top: 40, bottom: 80 },
]
assert.equal(
  pickColumnBoundaryAtPoint(mergedBoundaryCandidates, 250, 60, 6),
  null,
  'the interior of a colspan cell is not a column boundary',
)
assert.equal(
  pickColumnBoundaryAtPoint(mergedBoundaryCandidates, 350, 60, 6)?.targetColumn,
  2,
  'the right edge of a colspan cell targets its last spanned column',
)

const click = planColumnResizeWidths(initial, 1, 0)
assert.deepEqual(click?.widths, initial, 'zero-delta click keeps every column width')
assert.equal(click?.targetWidth, 100)
assert.equal(click?.tableWidth, 350)
assert.equal(click?.changed, false, 'zero-delta click is a no-op')

const belowMinimumClick = planColumnResizeWidths([40, 100], 0, 0)
assert.deepEqual(
  belowMinimumClick?.widths,
  [40, 100],
  'a click on a legacy narrow column does not snap it to the drag minimum',
)
assert.equal(belowMinimumClick?.changed, false)

const drag = planColumnResizeWidths(initial, 1, 40)
assert.deepEqual(drag?.widths, [150, 140, 100], 'only the target column follows the pointer')
assert.equal(drag?.tableWidth, 390, 'table width follows the target column')
assert.equal(drag?.changed, true)

const clamped = planColumnResizeWidths(initial, 2, -1000, 48)
assert.deepEqual(clamped?.widths, [150, 100, 48], 'dragging clamps to the existing 48px minimum')
assert.ok(clamped?.widths.every((width) => Number.isFinite(width) && width > 0))
assert.equal(planColumnResizeWidths([0, 100], 0, 20), null, 'invalid measured widths are rejected')
assert.equal(planColumnResizeWidths(initial, 1, Number.NaN), null, 'NaN pointer deltas are rejected')
assert.equal(planColumnResizeWidths(initial, 3, 20), null, 'out-of-range targets are rejected')

assert.equal(TABLE_COLUMN_RESIZE_DRAG_THRESHOLD, 4)
for (const delta of [0, 1, 2, 3, -1, -2, -3]) {
  assert.equal(
    hasColumnResizeDragStarted(delta),
    false,
    `a ${delta}px movement stays inside the click jitter threshold`,
  )
}
for (const delta of [4, -4, 8, -8]) {
  assert.equal(hasColumnResizeDragStarted(delta), true, `a ${delta}px move starts a drag`)
}
assert.equal(hasColumnResizeDragStarted(Number.NaN), false, 'NaN movement never starts a drag')
assert.equal(hasColumnResizeDragStarted(8, 0), false, 'a non-positive threshold is rejected')
assert.equal(hasColumnResizeDragStarted(8, Number.NaN), false, 'a NaN threshold is rejected')

// The shipped 10px handle width is the total hot zone across the line (±5px plus subpixel
// tolerance). It must stay out of the cell's 10px horizontal padding so the first and last
// glyphs remain clickable/selectable, while still giving the 1px line a usable grab band.
assert.equal(columnResizeHitRadius(10), 5.5)
assert.equal(columnResizeHitRadius(6), 3.5)
assert.equal(columnResizeHitRadius(0), 0)
assert.equal(columnResizeHitRadius(-4), 0)
assert.equal(columnResizeHitRadius(Number.NaN), 0)
for (let column = 0; column < 4; column++) {
  const edgeX = 150 + column * 100
  for (const offset of [-5, -4, 0, 4, 5, -5.5, 5.5]) {
    assert.equal(
      pickColumnBoundaryAtPoint(boundaryCandidates, edgeX + offset, 20, 10)?.targetColumn,
      column,
      `10px total heat zone keeps boundary ${column} draggable at ${offset}px`,
    )
  }
  for (const offset of [-10, -6, 6, 10, -5.6, 5.6]) {
    assert.equal(
      pickColumnBoundaryAtPoint(boundaryCandidates, edgeX + offset, 20, 10),
      null,
      `boundary ${column} rejects a pointer ${offset}px away without stealing cell text`,
    )
  }
  assert.equal(
    pickColumnBoundaryAtPoint(boundaryCandidates, edgeX + 10, 20, 10),
    null,
    `boundary ${column} never reaches the first/last glyph inside the 10px cell padding`,
  )
}

// Growing one column shifts that boundary and every later boundary. Re-reading the rendered
// geometry at the new edge keeps the same line immediately draggable (no fresh hover
// required), while the vacated old edge stops being a hit target.
const resizedCandidates = boundaryCandidates.map((candidate) => ({
  ...candidate,
  edgeX: candidate.edgeX + (candidate.targetColumn >= 1 ? 40 : 0),
}))
assert.equal(
  pickColumnBoundaryAtPoint(resizedCandidates, 290, 20, 10)?.targetColumn,
  1,
  'the moved line is still draggable at its new edge for a back-to-back drag',
)
assert.equal(
  pickColumnBoundaryAtPoint(resizedCandidates, 250, 20, 10),
  null,
  'the old edge is no longer draggable after the column moved',
)

// Structural guard for the real-manual failure: a press must claim the column line from
// geometry in the document capture phase, before editorProps/tableEditing, without relying
// on a hover class being set by a previous mousemove. Release must re-resolve the line so
// the user can drag it again without moving the pointer.
const resizePluginSource = readFileSync(
  new URL('./tableColumnResizePlugin.ts', import.meta.url),
  'utf8',
)
const captureStart = resizePluginSource.indexOf('const onDocumentMouseDown')
const captureEnd = resizePluginSource.indexOf("doc.addEventListener('mousedown'", captureStart)
assert.ok(
  captureStart >= 0 && captureEnd > captureStart,
  'column resize registers a document-level mousedown capture handler',
)
const captureBody = resizePluginSource.slice(captureStart, captureEnd)
assert.ok(captureBody.includes('columnBoundaryAtPoint'), 'capture press resolves the column line from geometry')
assert.ok(captureBody.includes('startDrag'), 'capture press starts the resize session directly')
assert.ok(captureBody.includes('stopPropagation'), 'capture press stops editorProps/tableEditing from taking the drag')
assert.ok(!captureBody.includes('resize-cursor'), 'capture press does not depend on a prior hover class')
assert.ok(
  resizePluginSource.includes("doc.addEventListener('mousedown', onDocumentMouseDown, true)"),
  'document mousedown listener is registered in the capture phase',
)
const dragEndStart = resizePluginSource.indexOf('function onDragEnd')
const dragEndEnd = resizePluginSource.indexOf('function onDragBlur', dragEndStart)
const dragEndBody = resizePluginSource.slice(dragEndStart, dragEndEnd)
assert.ok(dragEndBody.includes('columnBoundaryAtPoint'), 'release re-resolves the moved line under the pointer')
assert.ok(dragEndBody.includes('setActiveHandle(session.view, handle)'), 'release keeps feedback when the pointer is still on the line')
assert.ok(!dragEndBody.includes('clearActiveHandle'), 'release does not unconditionally clear the handle')

const missingMergedTable = buildTable([
  [
    { text: 'A1', colwidth: [150] },
    { text: 'B1', colwidth: [100] },
    { text: 'C1', colwidth: [100] },
  ],
  [
    { text: 'AB2', colspan: 2 },
    { text: 'C2', colwidth: [100] },
  ],
])
const missingMergedDoc = buildDoc(missingMergedTable)
const mergedPosition = cellDocPos(0, missingMergedTable, 1, 0)
assert.equal(
  columnEndAtCellPosition(missingMergedDoc, mergedPosition),
  1,
  'a colspan cell handle targets its last spanned column, never the final table column',
)
const cPosition = cellDocPos(0, missingMergedTable, 0, 2)
assert.equal(
  leftColumnHandlePosition(missingMergedDoc, cPosition),
  cellDocPos(0, missingMergedTable, 0, 1),
  'the left edge of column C resolves to B as the resize handle',
)
assert.equal(
  leftColumnHandlePosition(
    missingMergedDoc,
    cellDocPos(0, missingMergedTable, 1, 0),
  ),
  null,
  'the table left edge is not a resize handle',
)

const rowspanColspanTable = buildTable([
  [
    { text: 'A', rowspan: 2, colwidth: [150] },
    { text: 'B1', colwidth: [100] },
    { text: 'C1', colwidth: [100] },
  ],
  [{ text: 'BC2', colspan: 2 }],
])
const rowspanColspanDoc = buildDoc(rowspanColspanTable)
const rowspanMergedPosition = cellDocPos(0, rowspanColspanTable, 1, 0)
assert.equal(
  columnEndAtCellPosition(rowspanColspanDoc, rowspanMergedPosition),
  2,
  'rowspan does not shift the final colspan cell to an earlier target column',
)
const rowspanMap = TableMap.get(rowspanColspanTable)
assert.deepEqual(
  planTableColumnWidthUpdates(rowspanColspanTable, [150, 100, 140], 2),
  [
    {
      offset: rowspanMap.map[2],
      colwidth: [140],
    },
    {
      offset: rowspanMap.map[rowspanMap.width + 2],
      colwidth: [100, 140],
    },
  ],
  'rowspan + colspan updates only the cells covering the target column',
)

const updates = planTableColumnWidthUpdates(missingMergedTable, [150, 140, 100], 1)
assert.ok(updates)
assert.equal(updates.length, 2, 'only cells covering column 1 are updated')
// Apply the same updates as one transaction to verify persistence and undo.
const state = createState(buildDoc(missingMergedTable))
const tableStart = 1
const transaction = state.tr
for (const update of updates) {
  const cell = transaction.doc.nodeAt(tableStart + update.offset)
  assert.ok(cell)
  transaction.setNodeMarkup(tableStart + update.offset, undefined, {
    ...cell.attrs,
    colwidth: update.colwidth,
  })
}
const committed = applyClosedTransaction(state, transaction)
assert.equal(
  documentsDifferOnlyByColwidth(state.doc, committed.doc),
  true,
  'automatic width-only repair can be distinguished from structural/content edits',
)
assert.equal(
  documentsDifferOnlyByColwidth(
    committed.doc,
    buildDoc(buildTable([[{ text: 'changed', colwidth: [140] }]])),
  ),
  false,
  'a content difference is never mistaken for width normalization',
)
assert.deepEqual(cellAt(committed.doc, 0, 1).attrs.colwidth, [140])
assert.deepEqual(
  cellAt(committed.doc, 1, 0).attrs.colwidth,
  [150, 140],
  'merged cell gets both spanned widths, never a zero placeholder',
)
assert.deepEqual(cellAt(committed.doc, 0, 0).attrs.colwidth, [150], 'other columns stay untouched')
assert.deepEqual(cellAt(committed.doc, 0, 2).attrs.colwidth, [100], 'other columns stay untouched')
const undone = undoState(committed)
assert.deepEqual(cellAt(undone.doc, 0, 1).attrs.colwidth, [100], 'one undo restores the drag step')
assert.equal(cellAt(undone.doc, 1, 0).attrs.colwidth, null)
assert.equal(
  TableMap.get(tableAt(undone.doc)).width,
  3,
  'undo preserves the table grid',
)

const fullListTable = buildTable([
  [
    { text: 'A', colwidth: [150, 100, 100] },
    { text: 'B', colwidth: [150, 100, 100] },
    { text: 'C', colwidth: [150, 100, 100] },
  ],
])
const fullListUpdates = planTableColumnWidthUpdates(fullListTable, [150, 100, 120], 2)
const fullListTargetOffset = TableMap.get(fullListTable).map[2]
assert.deepEqual(
  fullListUpdates,
  [{ offset: fullListTargetOffset, colwidth: [150, 100, 120] }],
  'legacy full-table colwidth lists retain their full length',
)

const partialTable = buildTable([
  [
    { text: 'A', colwidth: [100] },
    { text: 'B' },
    { text: 'C', colwidth: [100] },
  ],
])
const partialUpdates = planTableColumnWidthUpdates(partialTable, [160, 100, 100], 0)
assert.equal(partialUpdates?.length, 1)
assert.deepEqual(partialUpdates?.[0].colwidth, [160])
assert.equal(
  planTableColumnWidthUpdates(partialTable, [160, Number.NaN, 100], 0),
  null,
  'a missing/invalid column measurement aborts instead of writing NaN',
)

// Dragging several column lines in a row must keep every commit independent: each drag
// updates only its own target column and each is undone by exactly one history step.
const sequenceStates = [createState(fourColDoc)]
let sequenceState = sequenceStates[0]
let sequenceWidths = [150, 100, 100, 100]
for (let column = 0; column < 4; column++) {
  const nextWidths = sequenceWidths.slice()
  nextWidths[column] = (nextWidths[column] as number) + 20
  const stepUpdates = planTableColumnWidthUpdates(tableAt(sequenceState.doc), nextWidths, column)
  assert.ok(stepUpdates, `sequential drag for column ${column} has updates`)
  const stepTransaction = sequenceState.tr
  for (const update of stepUpdates) {
    const position = 1 + update.offset
    const cell = stepTransaction.doc.nodeAt(position)
    assert.ok(cell)
    stepTransaction.setNodeMarkup(position, undefined, { ...cell.attrs, colwidth: update.colwidth })
  }
  sequenceState = applyClosedTransaction(sequenceState, stepTransaction)
  sequenceStates.push(sequenceState)
  sequenceWidths = nextWidths
  assert.deepEqual(
    cellAt(sequenceState.doc, 0, column).attrs.colwidth,
    [nextWidths[column]],
    `sequential drag only writes column ${column}`,
  )
}
for (let index = sequenceStates.length - 2; index >= 0; index--) {
  sequenceState = undoState(sequenceState)
  assert.deepEqual(
    sequenceState.doc.toJSON(),
    sequenceStates[index]?.doc.toJSON(),
    `one undo reverts sequential drag step ${index + 1}`,
  )
}
