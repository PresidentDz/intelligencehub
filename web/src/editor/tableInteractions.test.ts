/**
 * Unit tests for the P1 table interaction rules (PRD editor-table-feishu-parity F-10～F-16,
 * F-22, AC-29).
 *
 * Run with `node scripts/run-tests.mjs src/editor/tableInteractions.test.ts` (or
 * `npm run test:board`).
 */
import assert from 'node:assert/strict'
import { FEISHU_CELL_BG_COLORS, SERIAL_COLUMN_WIDTH } from './tableModel'
import {
  FEISHU_CELL_BG_COLOR_NAMES,
  FEISHU_CELL_BG_ROWS,
  colwidthForCell,
  describeTableSelection,
  effectiveStickyFlags,
  equalizeColumnWidths,
  intersectTableRects,
  parseLegacyStickyHeader,
  planTableHeaderCells,
  planTitleColumnToggle,
  planTitleRowToggle,
  resolveBlockHandleBehavior,
  resolveBlockHandleGesture,
  rowsForTableMenu,
  shouldShowTableToolbar,
  summarizeCellAttribute,
  tableBlockMenuState,
  tableHandleMenuPlacement,
  tableRevealScrollLeft,
  tableRevealScrollTop,
  tableStickyOffsetPx,
  tableToolbarAnchorRect,
} from './tableInteractions'
import { placeToolbarPopover } from './tableToolbarPlacement'
import './tableColumnResize.test'

// --- F-11 palette metadata ------------------------------------------------------------

assert.equal(FEISHU_CELL_BG_COLOR_NAMES.length, 16)
assert.equal(FEISHU_CELL_BG_ROWS.length, 2)
assert.equal(FEISHU_CELL_BG_ROWS[0].length, 8)
assert.equal(FEISHU_CELL_BG_ROWS[1].length, 8)
assert.deepEqual(FEISHU_CELL_BG_ROWS.flat(), [...FEISHU_CELL_BG_COLORS])
for (const name of FEISHU_CELL_BG_COLOR_NAMES) assert.ok(name.length > 0)

// --- F-15 equalize column widths ------------------------------------------------------

function table(columns: number, widths?: number[], types?: (string | undefined)[]): { cells: { type?: string; colwidth?: number[] }[] }[]
{
  return Array.from({ length: 2 }, () => ({
    cells: Array.from({ length: columns }, (_, index) => ({
      type: types?.[index] ?? 'td',
      colwidth: widths ? [widths[index]] : undefined,
    })),
  }))
}

assert.deepEqual(
  equalizeColumnWidths(table(5, [150, 100, 100, 100, 100])),
  [110, 110, 110, 110, 110],
  'AC-16: total 550 over 5 columns -> 110 each',
)
assert.equal(
  equalizeColumnWidths(table(2, [150, 100]), { serial: true }),
  null,
  'serial + exactly one data column: unchanged (null)',
)
assert.deepEqual(equalizeColumnWidths(table(2, [150, 100])), [125, 125])
assert.equal(equalizeColumnWidths(table(1, [150]), { serial: true }), null, 'serial only: no data columns')
assert.equal(equalizeColumnWidths(table(1, [150])), null, 'single data column is left untouched')
assert.deepEqual(
  equalizeColumnWidths(
    [{ cells: [{ type: 'td', colwidth: [SERIAL_COLUMN_WIDTH] }, ...Array.from({ length: 5 }, () => ({ type: 'td', colwidth: [100] }))] }],
    { serial: true },
  ),
  [SERIAL_COLUMN_WIDTH, 100, 100, 100, 100, 100],
  'serial column keeps 48px; five data columns keep 500 total',
)
assert.deepEqual(
  equalizeColumnWidths(
    [{ cells: [{ type: 'td', colwidth: [48] }, { type: 'td', colwidth: [200] }, { type: 'td', colwidth: [100] }] }],
    { serial: true },
  ),
  [48, 150, 150],
  'serial column untouched, data total 300 shared by two columns',
)
// Rounding remainder stays in the total and goes to the leftmost data columns.
const rounded = equalizeColumnWidths(table(3, [100, 100, 101]))
assert.deepEqual(rounded, [101, 100, 100])
assert.equal(rounded?.reduce((sum, width) => sum + width, 0), 301)
// No colwidth at all falls back to default column width.
assert.deepEqual(equalizeColumnWidths(table(3)), [120, 120, 120], 'default widths equalise to 120')
assert.deepEqual(equalizeColumnWidths(table(3), { serial: true }), [48, 120, 120], 'serial default 48px')
// First row merged across two columns: colwidth arrays are read per spanned column.
const mergedRow = [
  { cells: [{ type: 'td', colspan: 2, colwidth: [150, 100] }, { type: 'td', colwidth: [100] }] },
  { cells: [{ type: 'td', colspan: 2, colwidth: [150, 100] }, { type: 'td', colwidth: [100] }] },
]
assert.deepEqual(equalizeColumnWidths(mergedRow), [117, 117, 116], 'merged row widths 150+100+100=350 -> 117/117/116')

assert.deepEqual(colwidthForCell([110, 110, 110], 0, 1), [110])
assert.deepEqual(colwidthForCell([48, 110, 110], 1, 2), [110, 110], 'merged cell gets one width per spanned column')
assert.equal(colwidthForCell([110], 1, 1), null, 'out of range')
assert.equal(colwidthForCell([110, 0], 0, 2), null, 'non-positive width rejected')

// --- F-13/F-14 block menu state, title row / column toggles --------------------------

const threeByThree = [
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
]
assert.deepEqual(tableBlockMenuState(threeByThree), {
  serial: false,
  firstRowHeader: false,
  firstRowSticky: false,
  firstColumnHeader: false,
  titleRow: false,
  titleColumn: false,
})

const titleRowTable = [
  { stickyRow: true, cells: [{ type: 'th' }, { type: 'th' }, { type: 'th' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
]
assert.deepEqual(tableBlockMenuState(titleRowTable), {
  serial: false,
  firstRowHeader: true,
  firstRowSticky: true,
  firstColumnHeader: false,
  titleRow: true,
  titleColumn: false,
})
// Header row only (independent 「表头行」) is not 「标题行」 until the first row is sticky.
const headerOnly = [
  { cells: [{ type: 'th' }, { type: 'th' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
]
assert.equal(tableBlockMenuState(headerOnly).titleRow, false, 'header row without sticky is not title row')
const stickyOnly = [
  { stickyRow: true, cells: [{ type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
]
assert.equal(tableBlockMenuState(stickyOnly).titleRow, false, 'sticky row without header is not title row')

// Legacy data-sticky-header counts as sticky for the title row state.
assert.equal(
  tableBlockMenuState(headerOnly, { legacyStickyHeader: 'row' }).titleRow,
  true,
  'legacy sticky-header=row + th first row reads as title row',
)
assert.deepEqual(parseLegacyStickyHeader('both'), { row: true, column: true })
assert.deepEqual(parseLegacyStickyHeader('column'), { row: false, column: true })
assert.deepEqual(parseLegacyStickyHeader('none'), { row: false, column: false })
assert.deepEqual(parseLegacyStickyHeader(undefined), { row: false, column: false })

// 标题列: first column header, no sticky required.
const headerColumnTable = [
  { cells: [{ type: 'th' }, { type: 'td' }] },
  { cells: [{ type: 'th' }, { type: 'td' }] },
]
assert.deepEqual(tableBlockMenuState(headerColumnTable), {
  serial: false,
  firstRowHeader: false,
  firstRowSticky: false,
  firstColumnHeader: true,
  titleRow: false,
  titleColumn: true,
})
// With a serial column, the header column is column index 1 (serial column skipped).
const serialHeaderColumn = [
  { cells: [{ type: 'td' }, { type: 'th' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'th' }, { type: 'td' }] },
]
assert.equal(tableBlockMenuState(serialHeaderColumn, { serial: true }).titleColumn, true)
assert.equal(tableBlockMenuState(serialHeaderColumn, { serial: false }).titleColumn, false, 'without serial the serial td is the first column')
// Merged first-column anchor covering several rows counts for each covered row.
const mergedColumn = [
  { cells: [{ type: 'th', rowspan: 2 }, { type: 'td' }] },
  { cells: [{ type: 'td' }] },
]
assert.equal(tableBlockMenuState(mergedColumn).firstColumnHeader, true, 'merged anchor covers rows below')
const raggedRow = [
  { cells: [{ type: 'th' }, { type: 'td' }] },
  { cells: [{ type: 'td' }] },
]
assert.equal(tableBlockMenuState(raggedRow).firstColumnHeader, false)

// planTitleRowToggle: on => header row + sticky row 0; off => both removed; one step.
const offPlan = planTitleRowToggle(threeByThree)
assert.deepEqual(offPlan, {
  enable: true,
  headerRow: true,
  headerColumn: false,
  stickyRows: [0],
  stickyColumns: [],
  clearLegacy: false,
})
const onPlan = planTitleRowToggle(titleRowTable)
assert.deepEqual(onPlan, {
  enable: false,
  headerRow: false,
  headerColumn: false,
  stickyRows: [],
  stickyColumns: [],
  clearLegacy: false,
})
// Enabling title row replaces any previous sticky row and preserves column sticky.
const stickyRowTwoAndColumn = [
  { cells: [{ type: 'td', stickyColumn: true }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
  { stickyRow: true, cells: [{ type: 'td' }, { type: 'td' }] },
]
assert.deepEqual(planTitleRowToggle(stickyRowTwoAndColumn), {
  enable: true,
  headerRow: true,
  headerColumn: false,
  stickyRows: [0],
  stickyColumns: [0],
  clearLegacy: false,
})
// Disabling title row keeps independent column header and column sticky.
const titleRowPlusColumn = [
  { stickyRow: true, cells: [{ type: 'th' }, { type: 'th' }] },
  { cells: [{ type: 'th' }, { type: 'td' }] },
]
const offPreservesColumn = planTitleRowToggle(titleRowPlusColumn)
assert.equal(offPreservesColumn.enable, false)
assert.equal(offPreservesColumn.headerColumn, true)
assert.deepEqual(offPreservesColumn.stickyRows, [])
assert.deepEqual(offPreservesColumn.stickyColumns, [])
// Legacy both: turning title row off clears legacy but preserves legacy column sticky at column 0.
const legacyBoth = [
  { cells: [{ type: 'th' }, { type: 'th' }] },
  { cells: [{ type: 'th' }, { type: 'td' }] },
]
const legacyPlan = planTitleRowToggle(legacyBoth, { legacyStickyHeader: 'both' })
assert.equal(legacyPlan.enable, false)
assert.equal(legacyPlan.clearLegacy, true)
assert.deepEqual(legacyPlan.stickyRows, [])
assert.deepEqual(legacyPlan.stickyColumns, [0])
assert.deepEqual(effectiveStickyFlags(legacyBoth, { legacyStickyHeader: 'both' }), { rows: [0], columns: [0] })

// planTitleColumnToggle: only flips first-column th, never touches sticky.
assert.deepEqual(planTitleColumnToggle(threeByThree), {
  enable: true,
  headerRow: false,
  headerColumn: true,
})
assert.deepEqual(planTitleColumnToggle(headerColumnTable), {
  enable: false,
  headerRow: false,
  headerColumn: false,
})
assert.deepEqual(planTitleColumnToggle(serialHeaderColumn, { serial: true }), {
  enable: false,
  headerRow: false,
  headerColumn: false,
})
// Existing header row stays when turning the header column on.
assert.deepEqual(planTitleColumnToggle(headerOnly), {
  enable: true,
  headerRow: true,
  headerColumn: true,
})

// Cell type plan: header row => all cells row 0; header column skips serial column.
assert.deepEqual(planTableHeaderCells(threeByThree, { row: true, column: false }), [
  [true, true, true],
  [false, false, false],
  [false, false, false],
])
assert.deepEqual(planTableHeaderCells(threeByThree, { row: false, column: true }), [
  [true, false, false],
  [true, false, false],
  [true, false, false],
])
assert.deepEqual(planTableHeaderCells(serialHeaderColumn, { row: false, column: true }, { serial: true }), [
  [false, true, false],
  [false, true, false],
])
assert.deepEqual(planTableHeaderCells(serialHeaderColumn, { row: true, column: true }, { serial: true }), [
  [true, true, true],
  [false, true, false],
])

// rowsForTableMenu maps a Tiptap-style table node.
const menuRows = rowsForTableMenu({
  content: [
    { attrs: { stickyRow: true }, content: [{ type: 'tableHeader', attrs: { colspan: 1, stickyColumn: true } }] },
    { attrs: {}, content: [{ type: 'tableCell', attrs: { rowspan: 2 } }] },
  ],
})
assert.deepEqual(menuRows, [
  { stickyRow: true, cells: [{ type: 'tableHeader', header: false, colspan: 1, rowspan: undefined, colwidth: undefined, stickyColumn: true }] },
  { stickyRow: false, cells: [{ type: 'tableCell', header: false, colspan: undefined, rowspan: 2, colwidth: undefined, stickyColumn: false }] },
])
assert.deepEqual(rowsForTableMenu(null), [])

// --- F-10/F-16 selection classification -----------------------------------------------

const grid5 = Array.from({ length: 5 }, () => ({
  cells: Array.from({ length: 5 }, () => ({ type: 'td' })),
}))
assert.deepEqual(describeTableSelection(grid5, null), {
  mode: 'text',
  rowsSelected: false,
  columnsSelected: false,
  serialIncluded: false,
  canMerge: false,
  canSplit: false,
  cellCount: 0,
})
// Single click on the column rail: full height, one column.
const columnSel = describeTableSelection(grid5, { top: 0, bottom: 5, left: 1, right: 2 })
assert.equal(columnSel.mode, 'column')
assert.equal(columnSel.rowsSelected, false)
assert.equal(columnSel.columnsSelected, true)
assert.equal(columnSel.cellCount, 5)
assert.equal(columnSel.canMerge, true)
assert.equal(columnSel.serialIncluded, false)
// Row rail click: full width, one row.
const rowSel = describeTableSelection(grid5, { top: 2, bottom: 3, left: 0, right: 5 })
assert.equal(rowSel.mode, 'row')
assert.equal(rowSel.rowsSelected, true)
assert.equal(rowSel.columnsSelected, false)
assert.equal(rowSel.cellCount, 5)
// Whole table selection.
const allSel = describeTableSelection(grid5, { top: 0, bottom: 5, left: 0, right: 5 })
assert.equal(allSel.mode, 'all')
assert.equal(allSel.rowsSelected, true)
assert.equal(allSel.columnsSelected, true)
assert.equal(allSel.cellCount, 25)
// 3 rows × 2 columns rectangle.
const regionSel = describeTableSelection(grid5, { top: 2, bottom: 5, left: 1, right: 3 })
assert.equal(regionSel.mode, 'region')
assert.equal(regionSel.cellCount, 6)
assert.equal(regionSel.canMerge, true)
// Single cell selection cannot merge.
const singleSel = describeTableSelection(grid5, { top: 1, bottom: 2, left: 1, right: 2 })
assert.equal(singleSel.mode, 'region')
assert.equal(singleSel.cellCount, 1)
assert.equal(singleSel.canMerge, false)
// Column drag across 3 columns = 15 cells.
const multiColumn = describeTableSelection(grid5, { top: 0, bottom: 5, left: 0, right: 3 })
assert.equal(multiColumn.mode, 'column')
assert.equal(multiColumn.cellCount, 15)
// Serial column selection cannot be merged (F-17 guard).
const serialGrid = [
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
]
const serialRegion = describeTableSelection(serialGrid, { top: 0, bottom: 2, left: 0, right: 2 }, { serial: true })
assert.equal(serialRegion.serialIncluded, true)
assert.equal(serialRegion.canMerge, false)
const serialDataRegion = describeTableSelection(serialGrid, { top: 0, bottom: 2, left: 1, right: 3 }, { serial: true })
assert.equal(serialDataRegion.serialIncluded, false)
assert.equal(serialDataRegion.canMerge, true)
// Merged cell detection enables split.
const mergedGrid = [
  { cells: [{ type: 'td', colspan: 2 }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
]
const mergedSel = describeTableSelection(mergedGrid, { top: 0, bottom: 1, left: 0, right: 2 })
assert.equal(mergedSel.canSplit, true)
const mergedPartial = describeTableSelection(mergedGrid, { top: 0, bottom: 1, left: 1, right: 2 })
assert.equal(mergedPartial.canMerge, false, 'selection cutting through a merged cell cannot merge')
assert.equal(mergedPartial.canSplit, true, 'selection touching a merged cell can split')
const plainSel = describeTableSelection(grid5, { top: 0, bottom: 2, left: 0, right: 2 })
assert.equal(plainSel.canSplit, false)

// --- F-11/F-12 attribute summaries ----------------------------------------------------

assert.deepEqual(summarizeCellAttribute(['#fde2e2', '#fde2e2']), { value: '#fde2e2', mixed: false, count: 2 })
assert.deepEqual(summarizeCellAttribute([null, null]), { value: null, mixed: false, count: 2 })
assert.deepEqual(summarizeCellAttribute(['#fde2e2', null]), { value: null, mixed: true, count: 2 })
assert.deepEqual(summarizeCellAttribute(['center', 'left']), { value: null, mixed: true, count: 2 })
assert.deepEqual(summarizeCellAttribute([undefined]), { value: null, mixed: false, count: 1 })
assert.deepEqual(summarizeCellAttribute([]), { value: null, mixed: false, count: 0 })

// --- F-21 sticky row page-scroll compensation -----------------------------------------

// BUG-AC15-01 reproduction numbers: page-scroll top 56, wrapper top -64.33, wrapper 630, row 48.
assert.equal(
  tableStickyOffsetPx({ viewportTop: 56, wrapperTop: -64.33, wrapperHeight: 630, stickyHeight: 48 }),
  120,
  'page scrolled so the wrapper top is above the reading viewport: offset = viewportTop - wrapperTop',
)
assert.equal(tableStickyOffsetPx({ viewportTop: 56, wrapperTop: 300, wrapperHeight: 630, stickyHeight: 48 }), 0, 'table still below viewport top: no page offset')
assert.equal(tableStickyOffsetPx({ viewportTop: 56, wrapperTop: -1000, wrapperHeight: 630, stickyHeight: 48 }), 582, 'offset clamps so the sticky row stays inside the wrapper')
assert.equal(tableStickyOffsetPx({ viewportTop: 0, wrapperTop: 0, wrapperHeight: 40, stickyHeight: 48 }), 0, 'row taller than wrapper never gets a negative/clamped range')
assert.equal(tableStickyOffsetPx({ viewportTop: 56, wrapperTop: -63.5, wrapperHeight: 630, stickyHeight: 48 }), 120, 'rounds to whole pixels')
assert.equal(tableStickyOffsetPx({ viewportTop: 56, wrapperTop: Number.NaN, wrapperHeight: 630, stickyHeight: 48 }), 0, 'non-finite geometry is ignored')
// Small table: scrolling the page moves its wrapper fully past the viewport top; offset capped by frame height.
assert.equal(tableStickyOffsetPx({ viewportTop: 56, wrapperTop: -200, wrapperHeight: 150, stickyHeight: 48 }), 102)
// Full-height long table: the sticky row follows the page, then stops at the real table bottom.
assert.equal(tableStickyOffsetPx({ viewportTop: 56, wrapperTop: -1000, wrapperHeight: 2400, stickyHeight: 48 }), 1056)
assert.equal(tableStickyOffsetPx({ viewportTop: 56, wrapperTop: -2600, wrapperHeight: 2400, stickyHeight: 48 }), 2352)

// --- F-201～F-205 viewport geometry ---------------------------------------------------

assert.deepEqual(
  intersectTableRects(
    { top: 100, bottom: 900, left: 200, right: 1800 },
    { top: 0, bottom: 700, left: 120, right: 920 },
    { top: 50, bottom: 750, left: 0, right: 1000 },
  ),
  { top: 100, bottom: 700, left: 200, right: 920 },
  'visible table area is the intersection of table, horizontal frame and page viewport',
)
assert.equal(
  intersectTableRects(
    { top: 800, bottom: 900, left: 0, right: 100 },
    { top: 0, bottom: 700, left: 0, right: 100 },
  ),
  null,
  'an off-screen table yields no control rectangle',
)

{
  const base = {
    viewportTop: 56,
    viewportBottom: 756,
    scrollTop: 1000,
    maxScrollTop: 3000,
  }
  assert.equal(
    tableRevealScrollTop({ ...base, rectTop: 780, rectBottom: 828 }),
    1072,
    'a cell below the viewport scrolls down just enough to become visible',
  )
  assert.equal(
    tableRevealScrollTop({ ...base, rectTop: 10, rectBottom: 58 }),
    954,
    'a cell above the viewport scrolls up just enough to become visible',
  )
  assert.equal(
    tableRevealScrollTop({ ...base, rectTop: 200, rectBottom: 248 }),
    1000,
    'an already visible cell does not move the page',
  )
  assert.equal(
    tableRevealScrollTop({ ...base, rectTop: 60, rectBottom: 108, topInset: 96 }),
    908,
    'sticky header / toolbar inset pushes a partially covered cell into the safe area',
  )
  assert.equal(
    tableRevealScrollTop({ ...base, scrollTop: 2990, rectTop: 780, rectBottom: 828 }),
    3000,
    'revealing a cell clamps at the page bottom',
  )
  assert.equal(
    tableRevealScrollTop({ ...base, rectTop: Number.NaN, rectBottom: 828 }),
    1000,
    'invalid geometry leaves the scroll position unchanged',
  )
}

{
  const base = {
    viewportLeft: 200,
    viewportRight: 900,
    scrollLeft: 120,
    maxScrollLeft: 600,
  }
  assert.equal(
    tableRevealScrollLeft({ ...base, rectLeft: 940, rectRight: 1060 }),
    280,
    'a cell beyond the right edge scrolls the table locally by the minimum amount',
  )
  assert.equal(
    tableRevealScrollLeft({ ...base, rectLeft: 120, rectRight: 240 }),
    40,
    'a cell behind the left edge scrolls the table back',
  )
  assert.equal(
    tableRevealScrollLeft({ ...base, rectLeft: 400, rectRight: 520 }),
    120,
    'an already visible cell keeps the horizontal offset',
  )
  assert.equal(
    tableRevealScrollLeft({ ...base, rectLeft: 230, rectRight: 290, leftInset: 48 }),
    102,
    'a sticky column reserves the left edge when revealing another cell',
  )
  assert.equal(
    tableRevealScrollLeft({ ...base, scrollLeft: 590, rectLeft: 940, rectRight: 1060 }),
    600,
    'local horizontal reveal clamps at the table boundary',
  )
}

{
  const visibleTable = { top: 56, bottom: 756, left: 200, right: 900 }
  assert.deepEqual(
    tableToolbarAnchorRect({ top: 300, bottom: 348, left: 260, right: 420 }, visibleTable),
    { top: 300, bottom: 348, left: 260, right: 420 },
    'a visible cell selection anchors the toolbar to the selected cell',
  )
  assert.deepEqual(
    tableToolbarAnchorRect({ top: -900, bottom: 1200, left: 260, right: 420 }, visibleTable),
    { top: 56, bottom: 56, left: 260, right: 420 },
    'a selection spanning beyond the viewport collapses to its visible top edge',
  )
  assert.deepEqual(
    tableToolbarAnchorRect(null, visibleTable),
    { top: 56, bottom: 56, left: 200, right: 900 },
    'a caret in a long table anchors the toolbar to the visible table top',
  )
}

// --- AC-11 toolbar visibility / AC-12 popover viewport placement ----------------------

{
  const base = {
    editable: true,
    inTable: true,
    editorFocused: true,
    toolbarFocused: false,
  }
  assert.equal(
    shouldShowTableToolbar({ ...base, selectionKind: 'none' }),
    false,
    'a bare caret never shows the table toolbar',
  )
  assert.equal(
    shouldShowTableToolbar({ ...base, selectionKind: 'text' }),
    true,
    'a non-empty text selection shows the table toolbar',
  )
  assert.equal(
    shouldShowTableToolbar({ ...base, selectionKind: 'cell' }),
    true,
    'a CellSelection shows the table toolbar',
  )
  assert.equal(
    shouldShowTableToolbar({
      ...base,
      selectionKind: 'cell',
      editorFocused: false,
      toolbarFocused: true,
    }),
    true,
    'keyboard focus inside the toolbar keeps the selection toolbar mounted',
  )
  assert.equal(
    shouldShowTableToolbar({
      ...base,
      selectionKind: 'text',
      editorFocused: false,
      toolbarFocused: false,
    }),
    false,
    'blurring to another page control hides the toolbar',
  )
  assert.equal(
    shouldShowTableToolbar({ ...base, selectionKind: 'text', editable: false }),
    false,
    'read-only/history rendering never shows the editing toolbar',
  )
  assert.equal(
    shouldShowTableToolbar({ ...base, selectionKind: 'text', inTable: false }),
    false,
    'a selection outside the table is owned by the normal bubble menu',
  )
}

{
  const viewport = { top: 56, bottom: 720, left: 0, right: 1440 }
  const selection = { top: 636, bottom: 654, left: 500, right: 620 }
  const bottomToolbar = placeToolbarPopover({
    trigger: { top: 590, bottom: 628, left: 520, right: 548 },
    panel: { width: 232, height: 202 },
    viewport,
    selection,
    gap: 8,
  })
  assert.equal(bottomToolbar.side, 'above', 'a popover near the bottom flips above')
  assert.equal(bottomToolbar.top, 380)
  assert.ok(bottomToolbar.top + 202 <= selection.top - 8, 'the flipped popover does not cover the selection')

  const topToolbar = placeToolbarPopover({
    trigger: { top: 90, bottom: 128, left: 500, right: 528 },
    panel: { width: 232, height: 202 },
    viewport,
    selection: { top: 136, bottom: 154, left: 480, right: 620 },
    gap: 8,
  })
  assert.equal(topToolbar.side, 'below')
  assert.ok(topToolbar.top >= 154 + 8, 'a below flip starts below the selected text, not on top of it')

  const rightEdge = placeToolbarPopover({
    trigger: { top: 300, bottom: 328, left: 572, right: 600 },
    panel: { width: 232, height: 202 },
    viewport: { top: 0, bottom: 720, left: 0, right: 760 },
    gap: 8,
  })
  assert.equal(rightEdge.left, 368, 'a right-edge popover flips its horizontal anchor')
  assert.ok(rightEdge.left + 232 <= 760 - 8, 'the flipped popover stays inside the right edge')

  const shortViewport = placeToolbarPopover({
    trigger: { top: 180, bottom: 208, left: 520, right: 548 },
    panel: { width: 232, height: 202 },
    viewport: { top: 0, bottom: 240, left: 0, right: 760 },
    gap: 8,
  })
  assert.equal(shortViewport.top, 8)
  assert.equal(shortViewport.maxHeight, 164, 'a short viewport caps the panel and leaves it scrollable')
  assert.ok(shortViewport.top + shortViewport.maxHeight <= 240 - 8)
}

// --- F-13/F-205 single table entry handle --------------------------------------------

{
  const tableClosed = resolveBlockHandleBehavior('table', false)
  assert.deepEqual(tableClosed, {
    kind: 'table',
    menuEntry: 'handle',
    separateMenuTrigger: false,
    clickAction: 'toggle-menu',
    dragAction: 'drag-block',
    showGrip: false,
    ariaHasPopup: 'menu',
    ariaExpanded: false,
  })
  assert.deepEqual(
    resolveBlockHandleBehavior('table', true),
    {
      kind: 'table',
      menuEntry: 'handle',
      separateMenuTrigger: false,
      clickAction: 'toggle-menu',
      dragAction: 'drag-block',
      showGrip: false,
      ariaHasPopup: 'menu',
      ariaExpanded: true,
    },
    'the one table handle reflects the open menu state for assistive technology',
  )
  assert.equal(
    [tableClosed].filter((behavior) => behavior.menuEntry === 'handle').length,
    1,
    'a table has exactly one visible menu entry: the shared drag handle',
  )
  assert.equal(tableClosed.separateMenuTrigger, false, 'no second table menu trigger is rendered')
  assert.equal(
    tableClosed.showGrip,
    false,
    'the table handle renders only its table SVG; the six-dot grip is not a second icon',
  )

  for (const kind of ['code', 'board', 'divider'] as const) {
    const behavior = resolveBlockHandleBehavior(kind, true)
    assert.deepEqual(behavior, {
      kind,
      menuEntry: 'none',
      separateMenuTrigger: false,
      clickAction: 'none',
      dragAction: 'drag-block',
      showGrip: true,
    })
    assert.equal(behavior.showGrip, true, `${kind} handles keep their existing icon plus grip`)
    assert.equal(behavior.ariaHasPopup, undefined, `${kind} handles stay drag-only`)
    assert.equal(behavior.ariaExpanded, undefined, `${kind} handles expose no menu state`)
  }
}

{
  assert.equal(
    resolveBlockHandleGesture({ kind: 'table', moved: false, button: 0 }),
    'toggle-menu',
    'an unmoved primary click on the table handle toggles the menu',
  )
  assert.equal(
    resolveBlockHandleGesture({ kind: 'table', moved: true, button: 0 }),
    'drag',
    'pressing and moving the same table handle drags the table without opening the menu',
  )
  assert.equal(
    resolveBlockHandleGesture({ kind: 'table', moved: false, cancelled: true }),
    'ignore',
    'a cancelled gesture never opens the table menu',
  )
  assert.equal(
    resolveBlockHandleGesture({ kind: 'table', moved: true, cancelled: true }),
    'ignore',
    'a cancelled drag never opens the table menu',
  )
  assert.equal(
    resolveBlockHandleGesture({ kind: 'table', moved: false, button: 2 }),
    'ignore',
    'secondary-button presses do not toggle the table menu',
  )
  assert.equal(
    resolveBlockHandleGesture({ kind: 'code', moved: false, button: 0 }),
    'ignore',
    'a plain click on another block handle keeps the existing drag-only behavior',
  )
  assert.equal(
    resolveBlockHandleGesture({ kind: 'board', moved: true, button: 0 }),
    'drag',
    'other block handles still start a drag after pointer travel',
  )
  assert.equal(
    resolveBlockHandleGesture({ kind: 'divider', moved: true, cancelled: true }),
    'ignore',
    'cancelling another block drag never turns into an action',
  )
}

{
  assert.deepEqual(
    tableHandleMenuPlacement({
      handleTop: 100,
      handleLeft: 200,
      handleHeight: 18,
      containerWidth: 1000,
      menuWidth: 220,
    }),
    { menuTop: 122, menuLeft: 200 },
    'the table menu opens below and aligns with the single handle',
  )
  assert.deepEqual(
    tableHandleMenuPlacement({
      handleTop: 40,
      handleLeft: 950,
      handleHeight: 18,
      containerWidth: 1000,
      menuWidth: 220,
    }),
    { menuTop: 62, menuLeft: 772 },
    'the table menu stays inside the editor when the handle is near the right edge',
  )
  assert.deepEqual(
    tableHandleMenuPlacement({
      handleTop: 40,
      handleLeft: -30,
      handleHeight: 18,
      containerWidth: 1000,
      menuWidth: 220,
    }),
    { menuTop: 62, menuLeft: 8 },
    'a handle in the left gutter keeps the menu inside the editor',
  )
  assert.equal(
    tableHandleMenuPlacement({
      handleTop: Number.NaN,
      handleLeft: 200,
      handleHeight: 18,
      containerWidth: 1000,
      menuWidth: 220,
    }),
    null,
    'invalid handle geometry hides the menu instead of anchoring it off-screen',
  )
}

console.log('ok tableInteractions tests')
