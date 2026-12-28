/**
 * Unit tests for F-20 keyboard routing (PRD editor-table-feishu-parity AC-24 / AC-29):
 * Tab / Shift+Tab, boundary arrows, Mod-A plan, IME guard, plus F-19 menu filtering.
 *
 * Run with `node scripts/run-tests.mjs src/editor/tableKeyboard.test.ts` (or
 * `npm run test:board`).
 */
import assert from 'node:assert/strict'
import {
  editableKeyboardCells,
  isImeCompositionEvent,
  keyboardTableLayout,
  planTableArrowMove,
  planTableModA,
  planTablePageScroll,
  planTableTabMove,
  shouldCaptureTableTab,
} from './tableKeyboard'
import { blockCommands, commandsForTableCellContext } from './commands'
import type { TableRowShape } from './tableModel'
import { PDF_CELL_CODE_CSS, pdfExportStyleText } from '../transfer/pdf'
// The test runner's file list is outside this change's scope; running the new cell
// text block tests from this already-registered file keeps `npm run test:board` covering them.
import './tableTextBlocks.test'

function grid(rows: number, columns: number): TableRowShape[] {
  return Array.from({ length: rows }, () => ({
    cells: Array.from({ length: columns }, () => ({ type: 'td' })),
  }))
}

// --- layout + Tab / Shift+Tab ---------------------------------------------------------

{
  const layout = keyboardTableLayout(grid(3, 3))
  assert.equal(layout.width, 3)
  assert.equal(layout.height, 3)
  assert.equal(layout.cells.length, 9)
  assert.equal(editableKeyboardCells(layout).length, 9)

  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 0 }, 'forward'), { kind: 'cell', row: 0, column: 1 })
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 2 }, 'forward'), { kind: 'cell', row: 1, column: 0 })
  assert.deepEqual(planTableTabMove(layout, { row: 1, column: 2 }, 'forward'), { kind: 'cell', row: 2, column: 0 })
  assert.deepEqual(
    planTableTabMove(layout, { row: 2, column: 2 }, 'forward'),
    { kind: 'append-row', row: 3, column: 0 },
    'Tab on the last cell appends a row and targets its first cell',
  )
  assert.deepEqual(planTableTabMove(layout, { row: 1, column: 0 }, 'backward'), { kind: 'cell', row: 0, column: 2 })
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 1 }, 'backward'), { kind: 'cell', row: 0, column: 0 })
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 0 }, 'backward'), { kind: 'noop' })
}

{
  // Serial column: column 0 is skipped by Tab / Shift+Tab, including at row boundaries.
  const layout = keyboardTableLayout(grid(3, 4))
  const serial = { serial: true }
  assert.equal(editableKeyboardCells(layout, serial).length, 9)
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 1 }, 'forward', serial), { kind: 'cell', row: 0, column: 2 })
  assert.deepEqual(
    planTableTabMove(layout, { row: 0, column: 3 }, 'forward', serial),
    { kind: 'cell', row: 1, column: 1 },
    'forward wraps to the next row first data cell, skipping the serial column',
  )
  assert.deepEqual(
    planTableTabMove(layout, { row: 2, column: 3 }, 'forward', serial),
    { kind: 'append-row', row: 3, column: 1 },
    'last cell Tab focuses the first data column of the new row',
  )
  assert.deepEqual(planTableTabMove(layout, { row: 1, column: 1 }, 'backward', serial), { kind: 'cell', row: 0, column: 3 })
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 1 }, 'backward', serial), { kind: 'noop' })
  assert.deepEqual(
    planTableTabMove(layout, { row: 0, column: 0 }, 'forward', serial),
    { kind: 'cell', row: 0, column: 1 },
    'starting from a serial cell moves into the first data cell',
  )
  assert.deepEqual(
    planTableTabMove(layout, { row: 1, column: 0 }, 'backward', serial),
    { kind: 'cell', row: 0, column: 3 },
  )
}

{
  // Merged cells: covered slots are not tab stops; reading order follows anchors.
  const rows: TableRowShape[] = [
    { cells: [{ colspan: 2, rowspan: 2 }, { type: 'td' }] },
    { cells: [{ type: 'td' }] }, // starts at column 2 (columns 0–1 covered by the rowspan)
    { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
  ]
  const layout = keyboardTableLayout(rows)
  assert.equal(layout.width, 3)
  assert.equal(layout.height, 3)
  assert.deepEqual(
    layout.cells.map((cell) => [cell.row, cell.column, cell.rowspan, cell.colspan]),
    [[0, 0, 2, 2], [0, 2, 1, 1], [1, 2, 1, 1], [2, 0, 1, 1], [2, 1, 1, 1], [2, 2, 1, 1]],
  )
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 0 }, 'forward'), { kind: 'cell', row: 0, column: 2 })
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 2 }, 'forward'), { kind: 'cell', row: 1, column: 2 })
  assert.deepEqual(planTableTabMove(layout, { row: 1, column: 2 }, 'forward'), { kind: 'cell', row: 2, column: 0 })
  assert.deepEqual(planTableTabMove(layout, { row: 2, column: 2 }, 'forward'), { kind: 'append-row', row: 3, column: 0 })
  assert.deepEqual(planTableTabMove(layout, { row: 0, column: 2 }, 'backward'), { kind: 'cell', row: 0, column: 0 })
  assert.deepEqual(planTableTabMove(layout, { row: 2, column: 0 }, 'backward'), { kind: 'cell', row: 1, column: 2 })
}

// --- boundary arrows ------------------------------------------------------------------

{
  const layout = keyboardTableLayout(grid(3, 3))
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 0 }, 'right'), { row: 0, column: 1 })
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 2 }, 'right'), { row: 1, column: 0 }, '→ wraps to next row start')
  assert.deepEqual(planTableArrowMove(layout, { row: 1, column: 0 }, 'left'), { row: 0, column: 2 }, '← wraps to previous row end')
  assert.deepEqual(planTableArrowMove(layout, { row: 1, column: 1 }, 'down'), { row: 2, column: 1 }, '↓ stays in column')
  assert.deepEqual(planTableArrowMove(layout, { row: 1, column: 1 }, 'up'), { row: 0, column: 1 }, '↑ stays in column')
  assert.equal(planTableArrowMove(layout, { row: 0, column: 0 }, 'left'), null)
  assert.equal(planTableArrowMove(layout, { row: 2, column: 2 }, 'right'), null)
  assert.equal(planTableArrowMove(layout, { row: 0, column: 1 }, 'up'), null)
  assert.equal(planTableArrowMove(layout, { row: 2, column: 1 }, 'down'), null)
}

{
  // Serial column is skipped by left/right; up/down keep the same data column.
  const layout = keyboardTableLayout(grid(2, 3))
  const serial = { serial: true }
  assert.equal(planTableArrowMove(layout, { row: 0, column: 1 }, 'left', serial), null, 'never wraps into the serial cell')
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 2 }, 'left', serial), { row: 0, column: 1 })
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 2 }, 'right', serial), { row: 1, column: 1 })
  assert.equal(planTableArrowMove(layout, { row: 1, column: 2 }, 'right', serial), null)
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 1 }, 'down', serial), { row: 1, column: 1 })
  assert.deepEqual(planTableArrowMove(layout, { row: 1, column: 1 }, 'up', serial), { row: 0, column: 1 })
}

{
  // Merged cell vertical moves resolve to the cell covering the same column.
  const rows: TableRowShape[] = [
    { cells: [{ colspan: 2, rowspan: 2 }, { type: 'td' }] },
    { cells: [{ type: 'td' }] },
    { cells: [{ type: 'td' }, { type: 'td' }, { type: 'td' }] },
  ]
  const layout = keyboardTableLayout(rows)
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 0 }, 'down'), { row: 2, column: 0 }, '↓ from a 2-row span reaches the 3rd row')
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 0 }, 'right'), { row: 0, column: 2 })
  assert.deepEqual(planTableArrowMove(layout, { row: 2, column: 0 }, 'up'), { row: 0, column: 0 }, '↑ lands on the merged anchor')
  assert.deepEqual(planTableArrowMove(layout, { row: 0, column: 2 }, 'down'), { row: 1, column: 2 })
  assert.deepEqual(planTableArrowMove(layout, { row: 1, column: 2 }, 'down'), { row: 2, column: 2 })
  assert.equal(planTableArrowMove(layout, { row: 0, column: 2 }, 'up'), null)
  assert.deepEqual(planTableArrowMove(layout, { row: 2, column: 0 }, 'left'), { row: 1, column: 2 })
}

// --- Mod-A plan + IME guard -----------------------------------------------------------

assert.equal(planTableModA('text-in-cell'), 'select-cell')
assert.equal(planTableModA('cell-selection'), 'select-all')
assert.equal(planTableModA('other'), 'none')

assert.equal(isImeCompositionEvent({ isComposing: true, keyCode: 13, key: 'Enter' }), true)
assert.equal(isImeCompositionEvent({ keyCode: 229, key: 'Process' }), true)
assert.equal(isImeCompositionEvent({ key: 'Process' }), true)
assert.equal(isImeCompositionEvent({ keyCode: 65, key: 'a' }), false)

// --- F-203 / AC-208 PageUp / PageDown ------------------------------------------------

{
  const viewport = { scrollTop: 1000, clientHeight: 600, maxScrollTop: 3000 }
  assert.deepEqual(
    planTablePageScroll({ key: 'PageDown' }, viewport),
    { direction: 'down', scrollTop: 1580 },
    'PageDown advances by the reading viewport height minus a 20px overlap',
  )
  assert.deepEqual(
    planTablePageScroll({ key: 'PageUp' }, viewport),
    { direction: 'up', scrollTop: 420 },
  )
  assert.deepEqual(
    planTablePageScroll({ key: 'PageDown' }, { ...viewport, scrollTop: 2900 }),
    { direction: 'down', scrollTop: 3000 },
    'PageDown clamps at the page bottom without changing the active cell plan',
  )
  assert.deepEqual(
    planTablePageScroll({ key: 'PageUp' }, { ...viewport, scrollTop: 40 }),
    { direction: 'up', scrollTop: 0 },
    'PageUp clamps at the page top',
  )
  assert.deepEqual(
    planTablePageScroll({ key: 'PageDown' }, { ...viewport, overlapPx: 0 }),
    { direction: 'down', scrollTop: 1600 },
  )
  assert.equal(planTablePageScroll({ key: 'PageDown', shiftKey: true }, viewport), null)
  assert.equal(planTablePageScroll({ key: 'PageUp', metaKey: true }, viewport), null)
  assert.equal(planTablePageScroll({ key: 'PageDown', ctrlKey: true }, viewport), null)
  assert.equal(planTablePageScroll({ key: 'PageDown', altKey: true }, viewport), null)
  assert.equal(planTablePageScroll({ key: 'PageDown', isComposing: true }, viewport), null)
  assert.equal(planTablePageScroll({ key: 'ArrowDown' }, viewport), null)
}

// --- F-19 menu filtering --------------------------------------------------------------

{
  const commands = blockCommands(() => {}, () => {})
  assert.ok(commands.some((command) => command.picker === 'table' && command.icon === 'table'))
  const topLevel = commandsForTableCellContext(commands, false)
  assert.equal(topLevel.some((command) => command.title === '表格'), true, 'top-level menus keep the table entry')
  const inCell = commandsForTableCellContext(commands, true)
  assert.equal(inCell.some((command) => command.title === '表格'), false, 'inside a cell the table entry is hidden')
  assert.equal(inCell.some((command) => command.title === '图片'), false, 'U-2=A: images are hidden inside a cell')
  assert.equal(inCell.some((command) => command.title === '画板'), false, 'U-2=A: boards are hidden inside a cell')
  assert.deepEqual(
    inCell.map((command) => command.title),
    ['正文', '一级标题', '二级标题', '三级标题', '无序列表', '有序列表', '待办列表', '引用', '代码块', '分割线'],
    'U-2=A: only text block commands remain inside a cell',
  )
  assert.ok(inCell.some((command) => command.title === '正文'))
}

// --- PDF export: cell code blocks wrap instead of being clipped (DEF-1 / AC-19, AC-22) ----

{
  const css = pdfExportStyleText()
  assert.ok(css.includes(PDF_CELL_CODE_CSS), 'pdfFromHtml injects the export-only cell code CSS')
  assert.ok(css.includes('.pdf-export-body table { max-width: 100% !important; table-layout: fixed; }'),
    'existing table geometry rules are kept')
  for (const selector of [
    '.pdf-export-body th pre, .pdf-export-body td pre',
    '.pdf-export-body th pre code, .pdf-export-body td pre code',
    '.pdf-export-body th .kb-code-block, .pdf-export-body td .kb-code-block',
  ]) {
    assert.ok(PDF_CELL_CODE_CSS.includes(selector), `export CSS targets ${selector}`)
  }
  for (const declaration of [
    'white-space: pre-wrap !important',
    'overflow-wrap: anywhere !important',
    'word-break: break-word !important',
    'max-width: 100% !important',
    'min-width: 0 !important',
    'overflow: visible !important',
  ]) {
    assert.ok(PDF_CELL_CODE_CSS.includes(declaration), `export CSS declares ${declaration}`)
  }
  assert.ok(PDF_CELL_CODE_CSS.includes('contain: none !important'),
    'the export copy drops inline-size containment before html2canvas measures it')
  assert.equal(/(^|[\s,])\.doc-body\s+(pre|th|td|code)/.test(PDF_CELL_CODE_CSS), false,
    'export rules are scoped to .pdf-export-body and never change editor/reader styles (U-5=B)')
}

// --- AC-13 Tab capture priority ------------------------------------------------------

{
  const base = {
    key: 'Tab',
    editable: true,
    targetInEditor: true,
    targetInOverlay: false,
    selectionInTable: true,
  }
  assert.equal(shouldCaptureTableTab(base), true, 'an unmodified Tab in editable table content is captured')
  assert.equal(
    shouldCaptureTableTab({ ...base, targetInOverlay: true }),
    false,
    'Tab inside a toolbar, menu or popover stays native focus traversal',
  )
  assert.equal(
    shouldCaptureTableTab({ ...base, selectionInTable: false }),
    false,
    'Tab outside a table is not intercepted',
  )
  assert.equal(
    shouldCaptureTableTab({ ...base, composing: true }),
    false,
    'IME composition keeps Tab',
  )
  assert.equal(
    shouldCaptureTableTab({ ...base, editable: false }),
    false,
    'read-only/history views never capture Tab',
  )
  assert.equal(
    shouldCaptureTableTab({ ...base, metaKey: true }),
    false,
    'modified shortcuts keep their existing behavior',
  )
  assert.equal(
    shouldCaptureTableTab({ ...base, defaultPrevented: true }),
    false,
    'an already-handled event is never routed twice',
  )
  assert.equal(
    shouldCaptureTableTab({ ...base, targetInEditor: false }),
    false,
    'focus outside the editor is left to the browser',
  )
}

console.log('ok tableKeyboard tests')
