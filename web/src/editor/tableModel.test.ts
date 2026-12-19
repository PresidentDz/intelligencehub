/**
 * Unit tests for the shared article-table rules (PRD editor-table-feishu-parity F-01～F-07,
 * AC-01 / AC-06 / AC-29).
 *
 * Run with `node scripts/run-tests.mjs src/editor/tableModel.test.ts` (or `npm run test:board`).
 */
import assert from 'node:assert/strict'
import {
  CELL_BG_COLORS,
  DEFAULT_COLUMN_WIDTH,
  FEISHU_CELL_BG_COLORS,
  LEGACY_CELL_BG_COLORS,
  SERIAL_COLUMN_WIDTH,
  SERIAL_HEADER_TEXT,
  TABLE_HEADER_FILL,
  bgColorToWordFill,
  cellInlineStyle,
  expandTableGrid,
  gridToTsv,
  isValidBgColor,
  isValidTextAlign,
  isValidValign,
  layoutTableRows,
  normalizeBgColor,
  normalizeTextAlign,
  normalizeValign,
  parseColwidth,
  resolveColumnWidthsPx,
  rowsFromTableNode,
  scaleColumnWidths,
  scaleWidthsToTotal,
  tableSerialPlan,
} from './tableModel'

// --- palette (F-01/F-02) -------------------------------------------------------------

assert.equal(LEGACY_CELL_BG_COLORS.length, 3, 'legacy palette keeps the old 3 colours')
assert.equal(FEISHU_CELL_BG_COLORS.length, 16, 'Feishu palette has 16 colours')
assert.equal(CELL_BG_COLORS.length, 19, 'total palette is 3 + 16')
assert.equal(new Set(CELL_BG_COLORS).size, 19, 'palette entries are unique')
for (const legacy of ['#fff2cc', '#d9ead3', '#cfe2f3']) {
  assert.ok((CELL_BG_COLORS as readonly string[]).includes(legacy), `legacy colour kept: ${legacy}`)
}
// AC-01 uses #fde2e2 and it must be part of the palette.
assert.ok((CELL_BG_COLORS as readonly string[]).includes('#fde2e2'), '#fde2e2 belongs to the palette')
// Feishu translucent values keep their recorded rgba originals.
for (const rgba of ['rgba(239,240,241,.6)', 'rgba(222,224,227,.7)', 'rgba(187,191,196,.5)']) {
  assert.ok((CELL_BG_COLORS as readonly string[]).includes(rgba), `rgba colour kept verbatim: ${rgba}`)
}
assert.ok((CELL_BG_COLORS as readonly string[]).includes('#ffffff'), 'Feishu default white block is selectable')

for (const color of CELL_BG_COLORS) {
  assert.equal(normalizeBgColor(color), color, `palette colour normalises to itself: ${color}`)
  assert.equal(isValidBgColor(color), true)
}
assert.equal(normalizeBgColor('#FDE2E2'), '#fde2e2', 'uppercase hex normalises to lowercase')
assert.equal(normalizeBgColor('  #FFF2CC '), '#fff2cc', 'trim + lowercase')
assert.equal(normalizeBgColor('rgba(239, 240, 241, 0.6)'), 'rgba(239,240,241,.6)', 'rgba whitespace / 0.6')
assert.equal(normalizeBgColor('rgba(187,191,196,0.50)'), null, 'unrecorded alpha spelling is not accepted')
for (const invalid of [
  '', 'red', '#123456', '#fff', '#fde2e2ff', 'javascript:alert(1)', 'url(x)',
  'expression(alert(1))', 'rgb(253,226,226)', null, undefined, 12, {}, '#fde2e2;color:red',
]) {
  assert.equal(normalizeBgColor(invalid), null, `invalid colour rejected: ${String(invalid)}`)
  assert.equal(isValidBgColor(invalid), false)
}
// --- alignment (F-03) ----------------------------------------------------------------

for (const align of ['left', 'center', 'right']) {
  assert.equal(normalizeTextAlign(align), align)
  assert.ok(isValidTextAlign(align))
  assert.equal(normalizeTextAlign(align.toUpperCase()), align, 'normalises case')
}
for (const invalid of ['justify', 'start', 'end', 'top', 'middle', '', null, undefined, 1]) {
  assert.equal(normalizeTextAlign(invalid), null, `text align rejected: ${String(invalid)}`)
  assert.equal(isValidTextAlign(invalid), false)
}
assert.equal(normalizeTextAlign(' center '), 'center', 'trims whitespace')
for (const valign of ['top', 'middle', 'bottom']) {
  assert.equal(normalizeValign(valign), valign)
  assert.ok(isValidValign(valign))
  assert.equal(normalizeValign(valign.toUpperCase()), valign)
}
for (const invalid of ['center', 'left', 'baseline', 'TOP!', '', null, undefined, 1]) {
  assert.equal(normalizeValign(invalid), null, `valign rejected: ${String(invalid)}`)
  assert.equal(isValidValign(invalid), false)
}

// --- clipboard inline styles (F-02/F-03, copy) ---------------------------------------

assert.equal(
  cellInlineStyle({ backgroundColor: '#fde2e2', textAlign: 'center', verticalAlign: 'middle' }),
  'background-color: #fde2e2; text-align: center; vertical-align: middle',
)
assert.equal(
  cellInlineStyle({ backgroundColor: 'rgba(239, 240, 241, 0.6)', textAlign: 'evil', verticalAlign: 'center' }),
  'background-color: rgba(239,240,241,.6)',
  'invalid alignment values are ignored for clipboard styles too',
)
assert.equal(cellInlineStyle({}), '')

// --- Word shd fill (F-05) ------------------------------------------------------------

assert.equal(bgColorToWordFill('#fff2cc'), 'FFF2CC')
assert.equal(bgColorToWordFill('#fde2e2'), 'FDE2E2')
assert.equal(bgColorToWordFill('#FFF2CC'), 'FFF2CC')
assert.equal(bgColorToWordFill('rgba(239,240,241,.6)'), 'F5F6F7', 'rgba composited over white')
assert.equal(bgColorToWordFill('rgba(222,224,227,.7)'), 'E8E9EB')
assert.equal(bgColorToWordFill('rgba(187,191,196,.5)'), 'DDDFE2')
assert.equal(bgColorToWordFill('javascript:alert(1)'), null)
assert.equal(bgColorToWordFill('#123456'), null)
assert.equal(TABLE_HEADER_FILL, 'F5F6F7')

// --- grid layout / colspan / rowspan -------------------------------------------------

const simple = [
  { cells: [{ type: 'th' }, { type: 'th' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
]
assert.deepEqual(layoutTableRows(simple), {
  columns: 2,
  rows: [
    { starts: [0, 1], hasColumnZeroAnchor: true, columnZeroCellIndex: 0 },
    { starts: [0, 1], hasColumnZeroAnchor: true, columnZeroCellIndex: 0 },
  ],
})

const merged = [
  { cells: [{ type: 'td', colspan: 2 }, { type: 'td' }] },
  { cells: [{ type: 'td', rowspan: 2 }, { type: 'td' }] },
  { cells: [{ type: 'td' }] },
]
const mergedLayout = layoutTableRows(merged)
assert.equal(mergedLayout.columns, 3)
assert.deepEqual(mergedLayout.rows[0].starts, [0, 2])
assert.deepEqual(mergedLayout.rows[1].starts, [0, 1], 'rowspan cell starts at col 0')
assert.deepEqual(mergedLayout.rows[2].starts, [1], 'column 0 is covered by the rowspan above')
assert.equal(mergedLayout.rows[2].hasColumnZeroAnchor, false)
assert.equal(mergedLayout.rows[2].columnZeroCellIndex, -1)

const corridor = [
  { cells: [{ type: 'td', rowspan: 2 }, { type: 'td', colspan: 2, rowspan: 2 }] },
  { cells: [] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
]
const corridorLayout = layoutTableRows(corridor)
assert.equal(corridorLayout.columns, 3)
assert.equal(corridorLayout.rows[1].hasColumnZeroAnchor, false)
assert.equal(corridorLayout.rows[1].starts.length, 0)

// --- serial column derivation (F-06 / §4.1.5) ----------------------------------------

assert.equal(tableSerialPlan(false, simple), null, 'non-serial tables have no serial labels')

const noHeader = [
  { cells: [{ type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
]
assert.deepEqual(tableSerialPlan(true, noHeader)?.map((row) => row.label), ['1', '2', '3'])

const withHeader = [
  { cells: [{ type: 'th' }, { type: 'th' }, { type: 'th' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
]
const headerPlan = tableSerialPlan(true, withHeader)
assert.ok(headerPlan)
assert.deepEqual(headerPlan.map((row) => row.label), [SERIAL_HEADER_TEXT, '1', '2', '3'])
assert.equal(headerPlan[0].isHeaderRow, true)
assert.equal(SERIAL_HEADER_TEXT, '序号')

// Mixed first row is not a header row (every cell must be th).
const mixedHeader = [
  { cells: [{ type: 'th' }, { type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
]
assert.deepEqual(tableSerialPlan(true, mixedHeader)?.map((row) => row.label), ['1', '2'])

// Serial cell merged across two data rows: only the anchor row shows its number (§10-1).
const mergedSerial = [
  { cells: [{ type: 'th' }, { type: 'th' }] },
  { cells: [{ type: 'td', rowspan: 2 }, { type: 'td' }] },
  { cells: [{ type: 'td' }] },
  { cells: [{ type: 'td' }, { type: 'td' }] },
]
const mergedPlan = tableSerialPlan(true, mergedSerial)
assert.deepEqual(mergedPlan?.map((row) => row.label), ['序号', '1', null, '3'])
assert.equal(mergedPlan?.[2].hasColumnZeroAnchor, false)
assert.equal(mergedPlan?.[3].columnZeroCellIndex, 0)

// Header row without a column-0 anchor edge (empty first row) must not crash.
assert.doesNotThrow(() => tableSerialPlan(true, []))


// --- grid expansion (Markdown §4.3 / Q-7) -------------------------------------------

type GridCell = { id: string; colspan?: number; rowspan?: number }
const expanded = expandTableGrid<GridCell>([
  { cells: [{ id: 'a', colspan: 2 }, { id: 'b' }] },
  { cells: [{ id: 'c', rowspan: 2 }, { id: 'd' }] },
  { cells: [{ id: 'e' }] },
])
assert.equal(expanded.columns, 3)
assert.deepEqual(expanded.grid, [
  [{ id: 'a', colspan: 2 }, null, { id: 'b' }],
  [{ id: 'c', rowspan: 2 }, { id: 'd' }, null],
  [null, { id: 'e' }, null],
], 'covered cells become null so Markdown writes them empty')
assert.deepEqual(expanded.starts, [[0, 2], [0, 1], [1]])

// --- colwidth parsing / resolution / scaling (F-04/F-05) -----------------------------

assert.deepEqual(parseColwidth(150), [150])
assert.deepEqual(parseColwidth([150]), [150])
assert.deepEqual(parseColwidth('150,100'), [150, 100])
assert.deepEqual(parseColwidth('150, 100'), [150, 100])
assert.equal(parseColwidth(null), null)
assert.equal(parseColwidth(''), null)
assert.equal(parseColwidth('0,100'), null)
assert.equal(parseColwidth('abc'), null)
assert.equal(parseColwidth([100, 0]), null)

const sizedRows = [
  { cells: [{ type: 'th', colwidth: [150] }, { type: 'th', colwidth: [100] }, { type: 'th', colwidth: [100] }, { type: 'th', colwidth: [100] }, { type: 'th', colwidth: [100] }] },
  { cells: [{ type: 'td', colwidth: [150] }, { type: 'td', colwidth: [100] }, { type: 'td', colwidth: [100] }, { type: 'td', colwidth: [100] }, { type: 'td', colwidth: [100] }] },
]
assert.deepEqual(resolveColumnWidthsPx(sizedRows), {
  widths: [150, 100, 100, 100, 100],
  fromColwidth: true,
})

// HTML colwidth attribute form (comma separated) and merged cells.
const htmlSized = [
  { cells: [{ type: 'td', colspan: 2, colwidth: '150,100' }, { type: 'td', colwidth: '80' }] },
]
assert.deepEqual(resolveColumnWidthsPx(htmlSized)?.widths, [150, 100, 80])


// Older documents / fixtures may put the full comma separated column list on every cell.
const fullList = '48,150,100,100,100'
const fullListRows = [
  { cells: [{ type: 'th', colwidth: fullList }, { type: 'th', colwidth: fullList }, { type: 'th', colwidth: fullList }, { type: 'th', colwidth: fullList }, { type: 'th', colwidth: fullList }] },
  { cells: [{ type: 'td', colwidth: fullList }, { type: 'td', colspan: 2, colwidth: fullList }, { type: 'td', colwidth: fullList }, { type: 'td', colwidth: fullList }] },
]
assert.deepEqual(resolveColumnWidthsPx(fullListRows, { serial: true }), {
  widths: [48, 150, 100, 100, 100],
  fromColwidth: true,
}, 'full-table colwidth list on each cell maps to the right columns (merged cell included)')

// Tables without any colwidth return null so callers keep their equal fallback.
assert.equal(resolveColumnWidthsPx([{ cells: [{ type: 'td' }, { type: 'td' }] }]), null)

// Serial column without colwidth uses the 48px serial width; other missing columns use the average.
const partialSized = [
  { cells: [{ type: 'td' }, { type: 'td', colwidth: [100] }, { type: 'td', colwidth: [140] }] },
]
assert.deepEqual(resolveColumnWidthsPx(partialSized, { serial: true })?.widths, [SERIAL_COLUMN_WIDTH, 100, 140])
assert.deepEqual(resolveColumnWidthsPx(partialSized, { serial: false })?.widths, [DEFAULT_COLUMN_WIDTH, 100, 140])

// Scaling down keeps ratios and fits the page content width (698px in the PDF export).
const scaledToPage = scaleColumnWidths([750, 500, 500, 500, 500], 698)
assert.equal(scaledToPage.length, 5)
assert.equal(scaledToPage.reduce((a, b) => a + b, 0), 698, 'scaled widths sum to the page width')
const totalWidth = 2750
assert.ok(Math.abs(scaledToPage[0] / 698 - 750 / totalWidth) < 0.01, 'col 0 keeps roughly its 750/2750 share')
assert.ok(Math.abs(scaledToPage[4] / 698 - 500 / totalWidth) < 0.01, 'col 4 keeps roughly its 500/2750 share')
assert.ok(scaledToPage[0] > scaledToPage[1], 'first column stays wider')
assert.deepEqual(scaleColumnWidths([150, 100, 100, 100, 100], 698), [150, 100, 100, 100, 100], 'fits: unchanged')
assert.deepEqual(scaleColumnWidths([150, 100, 100, 100, 100], 800), [150, 100, 100, 100, 100], 'fits: unchanged')

// Word DXA scaling sums exactly to the content width.
const TWIPS = 9638
const dxa = scaleWidthsToTotal([150, 100, 100, 100, 100], TWIPS)
assert.equal(dxa.reduce((a, b) => a + b, 0), TWIPS, 'DXA widths sum to content width')
assert.equal(dxa.length, 5)
assert.ok(Math.abs(dxa[0] - dxa[1]) >= 800, '150px column is clearly wider than a 100px column')
assert.ok(Math.abs(dxa[1] - dxa[2]) <= 1, 'equal columns differ by at most rounding')
assert.ok(Math.abs(dxa[0] / TWIPS - 150 / 550) < 0.001, 'ratio preserved')
const equalDxa = scaleWidthsToTotal([1, 1, 1, 1], TWIPS)
assert.equal(equalDxa.reduce((a, b) => a + b, 0), TWIPS)
assert.ok(Math.max(...equalDxa) - Math.min(...equalDxa) <= 1, 'equal fallback stays equal')
assert.deepEqual(scaleWidthsToTotal([], 100), [])
assert.equal(scaleWidthsToTotal([0, 0], 100).reduce((a, b) => a + b, 0), 100)

// --- TSV & node shapes (copy F-06) ---------------------------------------------------

assert.equal(gridToTsv([['序号', 'A', 'B'], ['1', 'a1', 'b1'], ['2', '', 'b2']]), '序号\tA\tB\n1\ta1\tb1\n2\t\tb2')
assert.equal(gridToTsv([['x']]), 'x')

const node = {
  type: 'table',
  attrs: { serial: true },
  content: [
    { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 1, rowspan: 1, colwidth: [60] } }, { type: 'tableHeader', attrs: { colwidth: [100] } }] },
    { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colwidth: [60] } }, { type: 'tableCell', attrs: { colspan: 1, rowspan: 2, colwidth: [100] } }] },
    { type: 'tableRow', content: [{ type: 'tableCell', attrs: { colwidth: [60] } }] },
  ],
}
const shapes = rowsFromTableNode(node)
assert.equal(shapes.length, 3)
assert.equal(shapes[0].cells[0].type, 'tableHeader')
assert.deepEqual(shapes[0].cells[0].colwidth, [60])
assert.deepEqual(tableSerialPlan(true, shapes)?.map((row) => row.label), [SERIAL_HEADER_TEXT, '1', '2'])
assert.deepEqual(resolveColumnWidthsPx(shapes)?.widths, [60, 100])

console.log('ok tableModel tests')
