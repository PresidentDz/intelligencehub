/**
 * Unit tests for text block adjustments inside table cells
 * (PRD table-text-block-adjustments F-1～F-14).
 *
 * Run with `node scripts/run-tests.mjs src/editor/tableTextBlocks.test.ts` or
 * `npm run test:board`.
 */
import assert from 'node:assert/strict'
import { Schema, type Node as PMNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { history, redo, undo } from '@tiptap/pm/history'
import {
  BLOCK_CONVERSION_UNAVAILABLE_REASON,
} from './blockCursorHint'
import { blockCommands, commandsForTableCellContext } from './commands'
import {
  CELL_BLOCK_TARGETS,
  PARAGRAPH_STYLE_TARGETS,
  cellBlockConversionState,
  cellBlockForRange,
  cellBlockForSelection,
  cellBlockLocationAt,
  cellBlockType,
  cellBlockTypeLabel,
  cellTextBlockStyleForSelection,
  cellTextBlockStyleForCellSelection,
  convertCellBlockTransaction,
  convertSelectedCellBlocksTransaction,
  isSerialTableCell,
  planCellBlockConversion,
} from './tableTextBlocks'
import {
  clearMarksInSelection,
  setMarkValueInSelection,
  summarizeMarkInSelection,
  toggleMarkInSelection,
} from './tableTextFormat'
import {
  normalizeTextColor,
  normalizeTextHighlight,
  textColorOption,
  textHighlightOption,
} from './textPalette'
import { pdfExportStyleText } from '../transfer/pdf'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { level: { default: 1 } },
      parseDOM: [{ tag: 'h1' }],
      toDOM: (node) => [`h${node.attrs.level}`, 0],
    },
    bulletList: {
      group: 'block',
      content: 'listItem+',
      parseDOM: [{ tag: 'ul' }],
      toDOM: () => ['ul', 0],
    },
    orderedList: {
      group: 'block',
      content: 'listItem+',
      parseDOM: [{ tag: 'ol' }],
      toDOM: () => ['ol', 0],
    },
    listItem: {
      content: 'paragraph block*',
      parseDOM: [{ tag: 'li' }],
      toDOM: () => ['li', 0],
    },
    taskList: {
      group: 'block',
      content: 'taskItem+',
      parseDOM: [{ tag: 'ul[data-type="taskList"]' }],
      toDOM: () => ['ul', { 'data-type': 'taskList' }, 0],
    },
    taskItem: {
      content: 'paragraph block*',
      attrs: { checked: { default: false } },
      parseDOM: [{ tag: 'li[data-type="taskItem"]' }],
      toDOM: () => ['li', { 'data-type': 'taskItem' }, 0],
    },
    blockquote: {
      group: 'block',
      content: 'block+',
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: () => ['blockquote', 0],
    },
    codeBlock: {
      group: 'block',
      content: 'text*',
      code: true,
      marks: '',
      parseDOM: [{ tag: 'pre' }],
      toDOM: () => ['pre', ['code', 0]],
    },
    horizontalRule: {
      group: 'block',
      atom: true,
      parseDOM: [{ tag: 'hr' }],
      toDOM: () => ['hr'],
    },
    table: {
      group: 'block',
      content: 'tableRow+',
      attrs: { serial: { default: false } },
      tableRole: 'table',
      parseDOM: [{ tag: 'table' }],
      toDOM: () => ['table', ['tbody', 0]],
    },
    tableRow: {
      content: '(tableCell | tableHeader)*',
      attrs: { rowHeight: { default: null } },
      tableRole: 'row',
      parseDOM: [{ tag: 'tr' }],
      toDOM: () => ['tr', 0],
    },
    tableCell: {
      content: 'block+',
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 } },
      tableRole: 'cell',
      parseDOM: [{ tag: 'td' }],
      toDOM: () => ['td', 0],
    },
    tableHeader: {
      content: 'block+',
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 } },
      tableRole: 'header_cell',
      parseDOM: [{ tag: 'th' }],
      toDOM: () => ['th', 0],
    },
    text: { group: 'inline' },
    hardBreak: {
      group: 'inline',
      inline: true,
      atom: true,
      parseDOM: [{ tag: 'br' }],
      toDOM: () => ['br'],
    },
    image: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: { src: { default: null } },
      parseDOM: [{ tag: 'img[src]' }],
      toDOM: () => ['img'],
    },
  },
  marks: {
    bold: {
      parseDOM: [{ tag: 'strong' }],
      toDOM: () => ['strong', 0],
    },
    italic: {
      parseDOM: [{ tag: 'em' }],
      toDOM: () => ['em', 0],
    },
    underline: {
      parseDOM: [{ tag: 'u' }],
      toDOM: () => ['u', 0],
    },
    strike: {
      parseDOM: [{ tag: 's' }],
      toDOM: () => ['s', 0],
    },
    code: {
      parseDOM: [{ tag: 'code' }],
      toDOM: () => ['code', 0],
    },
    textColor: {
      attrs: { value: { default: null } },
      parseDOM: [{ tag: 'span[data-text-color]' }],
      toDOM: (mark) => ['span', { 'data-text-color': mark.attrs.value }, 0],
    },
    textHighlight: {
      attrs: { value: { default: null } },
      parseDOM: [{ tag: 'span[data-text-highlight]' }],
      toDOM: (mark) => ['span', { 'data-text-highlight': mark.attrs.value }, 0],
    },
    link: {
      attrs: { href: { default: null } },
      parseDOM: [{ tag: 'a[href]' }],
      toDOM: (mark) => ['a', { href: mark.attrs.href }, 0],
    },
  },
})

function paragraph(text = ''): PMNode {
  return schema.nodes.paragraph.create(null, text ? schema.text(text) : null)
}

function heading(level: number, text = ''): PMNode {
  return schema.nodes.heading.create({ level }, text ? schema.text(text) : null)
}

function list(kind: 'bulletList' | 'orderedList' | 'taskList', texts: string[]): PMNode {
  const itemName = kind === 'taskList' ? 'taskItem' : 'listItem'
  return schema.nodes[kind].create(null, texts.map((text) =>
    schema.nodes[itemName].create(kind === 'taskList' ? { checked: false } : null, [paragraph(text)])))
}

function blockquote(...blocks: PMNode[]): PMNode {
  return schema.nodes.blockquote.create(null, blocks)
}

function codeBlock(text: string): PMNode {
  return schema.nodes.codeBlock.create(null, text ? schema.text(text) : null)
}

function horizontalRule(): PMNode {
  return schema.nodes.horizontalRule.create()
}

function cell(blocks: PMNode[], header = false): PMNode {
  return schema.nodes[header ? 'tableHeader' : 'tableCell'].create(null, blocks)
}

function table(cells: PMNode[][], serial = false): PMNode {
  return schema.nodes.table.create({ serial }, cells.map((rowCells) =>
    schema.nodes.tableRow.create(null, rowCells)))
}

function doc(...blocks: PMNode[]): PMNode {
  return schema.nodes.doc.create(null, blocks)
}

/** Position of the first cell's first block (doc > table > row > cell > block). */
const CELL_BLOCK_POS = 3
const CELL_TEXT_POS = 4

function stateFor(document: PMNode): EditorState {
  return EditorState.create({ doc: document, plugins: [history()] })
}

function select(document: PMNode, from: number, to = from): EditorState {
  const state = stateFor(document)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))
}

function applyTransaction(state: EditorState, transaction: ReturnType<typeof convertCellBlockTransaction>): EditorState {
  assert.ok(transaction, 'expected a conversion transaction')
  return state.apply(transaction)
}

function undoOnce(state: EditorState): EditorState {
  let next = state
  undo(state, (transaction) => { next = state.apply(transaction) })
  return next
}

function redoOnce(state: EditorState): EditorState {
  let next = state
  redo(state, (transaction) => { next = state.apply(transaction) })
  return next
}

// --- U-2=A: / and + menus inside a cell ------------------------------------------------

{
  const commands = blockCommands(() => {}, () => {})
  const inCell = commandsForTableCellContext(commands, true)
  assert.deepEqual(
    inCell.map((command) => command.title),
    ['正文', '一级标题', '二级标题', '三级标题', '无序列表', '有序列表', '待办列表', '引用', '代码块', '分割线'],
    'U-2=A: cell menus keep only the 10 text block commands',
  )
  for (const hidden of ['表格', '图片', '画板']) {
    assert.equal(inCell.some((command) => command.title === hidden), false, `${hidden} hidden inside cells`)
  }
  assert.equal(commandsForTableCellContext(commands, false).length, commands.length, 'top-level menus unchanged')
  assert.deepEqual(
    CELL_BLOCK_TARGETS.map((target) => target.label),
    inCell.map((command) => command.title),
    'paragraph style / conversion targets match the / and + menu contract',
  )
  assert.equal(cellBlockTypeLabel('heading2'), '二级标题')
  assert.equal(cellBlockTypeLabel('codeBlock'), '代码块')
}

// --- locations, selection classification and serial guard ------------------------------

{
  const twoItemList = list('bulletList', ['一', '二'])
  const document = doc(table([[
    cell([paragraph('abc'), heading(2, 'H'), twoItemList, codeBlock('x')]),
    cell([paragraph('other')]),
  ]]))
  const paraEnd = CELL_BLOCK_POS + paragraph('abc').nodeSize
  const headingPos = paraEnd
  const headingContent = headingPos + 1

  const caret = select(document, CELL_TEXT_POS)
  const location = cellBlockForSelection(caret)
  assert.ok(location)
  assert.equal(location.type, 'paragraph')
  assert.equal(location.blockPos, CELL_BLOCK_POS)
  assert.equal(location.serial, false)
  assert.equal(cellBlockLocationAt(document, CELL_BLOCK_POS)?.type, 'paragraph',
    'menu target positions are the block start')

  assert.equal(cellBlockForSelection(select(document, CELL_TEXT_POS, CELL_TEXT_POS + 2))?.type, 'paragraph')
  assert.equal(
    cellBlockForRange(document, CELL_TEXT_POS, headingContent + 1),
    null,
    'a selection crossing two blocks in one cell is not a single cell block',
  )
  assert.equal(cellBlockForSelection(select(document, headingContent))?.type, 'heading2')

  const codePos = headingPos + heading(2, 'H').nodeSize + twoItemList.nodeSize
  assert.equal(cellBlockType(codeBlock('x')), 'codeBlock')
  assert.equal(cellBlockLocationAt(document, codePos + 1)?.type, 'codeBlock')
  assert.equal(cellBlockForSelection(select(document, codePos + 1))?.type, 'codeBlock')
  assert.equal(
    cellTextBlockStyleForSelection(select(document, codePos + 1, codePos + 2)),
    null,
    'code blocks do not offer the paragraph style entry',
  )

  const row = document.firstChild!.firstChild!
  const secondCellPos = 2 + row.firstChild!.nodeSize
  const cellSelection = CellSelection.create(document, 2, secondCellPos)
  const cellState = stateFor(document).apply(stateFor(document).tr.setSelection(cellSelection))
  assert.equal(cellBlockForSelection(cellState), null, 'CellSelection has no single cell block')
  assert.equal(cellTextBlockStyleForSelection(cellState), null)
}

{
  const document = doc(table([[cell([paragraph('a')]), cell([paragraph('b')])]], true))
  assert.equal(isSerialTableCell(document, 2), true, 'first column of a serial table is generated')
  const secondCellPos = 2 + table([[cell([paragraph('a')])]]).firstChild!.firstChild!.nodeSize
  assert.equal(isSerialTableCell(document, secondCellPos), false)
  assert.equal(cellBlockForSelection(select(document, CELL_TEXT_POS))?.serial, true)
  assert.equal(
    cellTextBlockStyleForSelection(select(document, CELL_TEXT_POS, CELL_TEXT_POS + 1)),
    null,
    'the serial column never offers paragraph styles',
  )
  assert.equal(convertCellBlockTransaction(select(document, CELL_TEXT_POS, CELL_TEXT_POS + 1), CELL_BLOCK_POS, 'heading1'), null)
}

// --- paragraph style availability -------------------------------------------------------

{
  const singleList = list('orderedList', ['一'])
  const multiList = list('bulletList', ['一', '二'])
  const document = doc(table([[
    cell([paragraph('abc'), heading(2, 'H'), singleList, multiList]),
  ]]))
  const headingPos = CELL_BLOCK_POS + paragraph('abc').nodeSize
  const singleListPos = headingPos + heading(2, 'H').nodeSize
  const multiListPos = singleListPos + singleList.nodeSize

  assert.equal(cellTextBlockStyleForSelection(select(document, CELL_TEXT_POS)), null, 'collapsed caret hides it')
  assert.deepEqual(
    cellTextBlockStyleForSelection(select(document, CELL_TEXT_POS, CELL_TEXT_POS + 2)),
    { current: 'paragraph', available: true, reason: null },
  )
  assert.deepEqual(
    cellTextBlockStyleForSelection(select(document, headingPos + 1, headingPos + 2)),
    { current: 'heading2', available: true, reason: null },
  )
  assert.equal(
    cellTextBlockStyleForSelection(select(document, CELL_TEXT_POS, headingPos + 2)),
    null,
    'multi-block selection hides the paragraph style entry',
  )
  assert.deepEqual(
    cellTextBlockStyleForSelection(select(document, singleListPos + 3, singleListPos + 4)),
    { current: 'orderedList', available: true, reason: null },
  )
  assert.deepEqual(
    cellTextBlockStyleForSelection(select(document, multiListPos + 3, multiListPos + 4)),
    { current: 'bulletList', available: false, reason: BLOCK_CONVERSION_UNAVAILABLE_REASON },
    'a multi-item list is reported as not convertible',
  )
}

// --- conversion plans -------------------------------------------------------------------

function firstNode(plan: ReturnType<typeof planCellBlockConversion>): PMNode {
  assert.ok(plan.allowed && plan.nodes?.length, `expected an allowed plan (${plan.reason ?? ''})`)
  return plan.nodes[0]
}

{
  const rich = schema.nodes.paragraph.create(null, [
    schema.text('粗体', [schema.marks.bold.create()]),
    schema.text('链接', [schema.marks.link.create({ href: 'https://example.com' })]),
  ])
  const headingPlan = planCellBlockConversion(rich, 'heading1')
  const headingNode = firstNode(headingPlan)
  assert.equal(headingNode.type.name, 'heading')
  assert.equal(headingNode.attrs.level, 1)
  assert.equal(headingNode.textContent, '粗体链接')
  assert.equal(headingNode.child(0).marks[0].type.name, 'bold', 'inline marks survive a heading conversion')
  assert.equal(headingNode.child(1).marks[0].type.name, 'link')

  const sameHeading = planCellBlockConversion(heading(1, '标题'), 'heading1')
  assert.equal(sameHeading.allowed, true)
  assert.equal(firstNode(sameHeading).type.name, 'paragraph', 'same level toggles back to paragraph')
  assert.equal(firstNode(sameHeading).textContent, '标题')

  assert.equal(planCellBlockConversion(heading(1, '标题'), 'paragraph').noop, false)
  assert.equal(planCellBlockConversion(paragraph('正文'), 'paragraph').noop, true)
  assert.equal(firstNode(planCellBlockConversion(heading(1, '标题'), 'heading2')).attrs.level, 2)

  const bullet = firstNode(planCellBlockConversion(paragraph('一'), 'bulletList'))
  assert.equal(bullet.type.name, 'bulletList')
  assert.equal(bullet.childCount, 1)
  assert.equal(bullet.firstChild!.type.name, 'listItem')
  assert.equal(bullet.firstChild!.firstChild!.textContent, '一')

  const ordered = firstNode(planCellBlockConversion(paragraph('一'), 'orderedList'))
  assert.equal(ordered.type.name, 'orderedList')
  const task = firstNode(planCellBlockConversion(paragraph('一'), 'taskList'))
  assert.equal(task.type.name, 'taskList')
  assert.equal(task.firstChild!.attrs.checked, false, 'new task items start unchecked')

  const bulletExit = firstNode(planCellBlockConversion(list('bulletList', ['一']), 'bulletList'))
  assert.equal(bulletExit.type.name, 'paragraph')
  assert.equal(bulletExit.textContent, '一')
  assert.equal(
    planCellBlockConversion(list('bulletList', ['一', '二']), 'orderedList').allowed,
    false,
    'multi-item lists cannot be converted',
  )
  assert.equal(
    planCellBlockConversion(list('bulletList', ['一', '二']), 'orderedList').reason,
    BLOCK_CONVERSION_UNAVAILABLE_REASON,
  )

  const quote = firstNode(planCellBlockConversion(paragraph('引'), 'blockquote'))
  assert.equal(quote.type.name, 'blockquote')
  assert.equal(quote.firstChild!.textContent, '引')
  const quoteExit = firstNode(planCellBlockConversion(blockquote(paragraph('引')), 'blockquote'))
  assert.equal(quoteExit.type.name, 'paragraph')
  assert.equal(quoteExit.textContent, '引')
  assert.equal(
    planCellBlockConversion(blockquote(paragraph('一'), paragraph('二')), 'paragraph').allowed,
    false,
    'multi-block quotes are not directly convertible',
  )
}

{
  const code = firstNode(planCellBlockConversion(paragraph('const a = 1'), 'codeBlock'))
  assert.equal(code.type.name, 'codeBlock')
  assert.equal(code.textContent, 'const a = 1')
  assert.equal(
    planCellBlockConversion(paragraph('a'), 'codeBlock').allowed,
    true,
  )
  const withImage = schema.nodes.paragraph.create(null, [
    schema.text('a'),
    schema.nodes.image.create({ src: '/x.png' }),
  ])
  assert.equal(
    planCellBlockConversion(withImage, 'codeBlock').allowed,
    false,
    'images are not silently dropped when converting to a code block',
  )
  const multiline = firstNode(planCellBlockConversion(codeBlock('一\n二'), 'paragraph'))
  assert.equal(multiline.type.name, 'paragraph')
  assert.deepEqual(
    Array.from({ length: multiline.childCount }, (_, index) => multiline.child(index).type.name),
    ['text', 'hardBreak', 'text'],
    'code block newlines become hard breaks on exit',
  )
  assert.equal(multiline.textContent, '一二')
}

{
  const emptyPlan = planCellBlockConversion(paragraph(), 'horizontalRule')
  assert.equal(emptyPlan.allowed, true)
  assert.deepEqual(emptyPlan.nodes?.map((node) => node.type.name), ['horizontalRule', 'paragraph'])
  assert.equal(emptyPlan.focus, 'after-divider')

  const filledPlan = planCellBlockConversion(paragraph('保留'), 'horizontalRule')
  assert.equal(filledPlan.allowed, true)
  assert.deepEqual(filledPlan.nodes?.map((node) => node.type.name), ['paragraph', 'horizontalRule', 'paragraph'])
  assert.equal(filledPlan.nodes?.[0].textContent, '保留', 'text is never dropped by a divider conversion')

  const rule = horizontalRule()
  assert.equal(firstNode(planCellBlockConversion(rule, 'paragraph')).type.name, 'paragraph')
  assert.equal(planCellBlockConversion(rule, 'horizontalRule').nodes?.[0].type.name, 'paragraph',
    'picking 分割线 again exits back to a paragraph')
  assert.equal(cellBlockConversionState(rule)?.available, true)
  assert.equal(cellBlockConversionState(codeBlock('x'))?.available, true)
}

// --- transactions, selection preservation and one-step undo ----------------------------

{
  const document = doc(table([[cell([paragraph('abc')])]]))
  const state = select(document, CELL_TEXT_POS, CELL_TEXT_POS + 2)
  const converted = applyTransaction(state, convertCellBlockTransaction(state, CELL_BLOCK_POS, 'heading2'))
  const cellNode = converted.doc.firstChild!.firstChild!.firstChild!
  assert.equal(cellNode.firstChild!.type.name, 'heading')
  assert.equal(cellNode.firstChild!.attrs.level, 2)
  assert.equal(cellNode.firstChild!.textContent, 'abc')
  assert.equal(converted.selection.from, CELL_TEXT_POS)
  assert.equal(converted.selection.to, CELL_TEXT_POS + 2, 'the selected text range is preserved')

  const undone = undoOnce(converted)
  assert.equal(undone.doc.firstChild!.firstChild!.firstChild!.firstChild!.type.name, 'paragraph')
  assert.equal(undone.doc.firstChild!.firstChild!.firstChild!.firstChild!.textContent, 'abc')
  const redone = redoOnce(undone)
  assert.equal(redone.doc.firstChild!.firstChild!.firstChild!.firstChild!.type.name, 'heading')

  const listState = convertCellBlockTransaction(state, CELL_BLOCK_POS, 'bulletList')
  assert.ok(listState)
  const listApplied = state.apply(listState)
  assert.equal(listApplied.doc.firstChild!.firstChild!.firstChild!.firstChild!.type.name, 'bulletList')
  assert.equal(listApplied.selection.from, CELL_TEXT_POS + 2)
  assert.equal(listApplied.selection.to, CELL_TEXT_POS + 4, 'list nesting offsets the preserved selection')

  const dividerState = stateFor(document).apply(stateFor(document).tr.setSelection(
    TextSelection.create(document, CELL_TEXT_POS)))
  const dividerTransaction = convertCellBlockTransaction(dividerState, CELL_BLOCK_POS, 'horizontalRule')
  const dividerApplied = applyTransaction(dividerState, dividerTransaction)
  const dividerCell = dividerApplied.doc.firstChild!.firstChild!.firstChild!
  assert.deepEqual(
    Array.from({ length: dividerCell.childCount }, (_, index) => dividerCell.child(index).type.name),
    ['paragraph', 'horizontalRule', 'paragraph'],
  )
  assert.equal(dividerApplied.selection.from, CELL_BLOCK_POS + paragraph('abc').nodeSize + 1 + 1,
    'focus moves to the paragraph after the inserted divider')
  const dividerUndone = undoOnce(dividerApplied)
  assert.equal(dividerUndone.doc.firstChild!.firstChild!.firstChild!.childCount, 1)
  assert.equal(dividerUndone.doc.firstChild!.firstChild!.firstChild!.firstChild!.textContent, 'abc')
}

function cellPositions(document: PMNode): number[] {
  const positions: number[] = []
  document.descendants((node, pos) => {
    if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') positions.push(pos)
  })
  return positions
}

function cellSelectionState(document: PMNode, first: number, last: number): EditorState {
  const positions = cellPositions(document)
  const initial = stateFor(document)
  return initial.apply(initial.tr.setSelection(
    CellSelection.create(initial.doc, positions[first], positions[last]),
  ))
}

function allTextHasMark(document: PMNode, markName: string): boolean {
  let sawText = false
  let allMarked = true
  document.descendants((node) => {
    if (!node.isText) return
    sawText = true
    if (!node.marks.some((mark) => mark.type.name === markName)) allMarked = false
  })
  return sawText && allMarked
}

// --- AC-3/AC-4: CellSelection inline marks -------------------------------------------

{
  const document = doc(table([
    [cell([paragraph('A')]), cell([paragraph('B')])],
    [cell([paragraph('C')]), cell([paragraph('D')])],
  ]))
  const state = cellSelectionState(document, 0, 3)
  const transaction = toggleMarkInSelection(state, 'bold')
  assert.ok(transaction, 'bold must apply to a CellSelection')
  const applied = state.apply(transaction!)
  assert.ok(allTextHasMark(applied.doc, 'bold'), 'every selected cell gets bold')
  assert.equal(undoOnce(applied).doc.textContent, 'ABCD')
  assert.ok(!allTextHasMark(undoOnce(applied).doc, 'bold'), 'one undo removes bold from all cells')

  const partial = stateFor(document).apply(stateFor(document).tr.setSelection(
    TextSelection.create(document, CELL_TEXT_POS, CELL_TEXT_POS + 1),
  ))
  const partialBold = partial.apply(toggleMarkInSelection(partial, 'bold')!)
  const mixedState = cellSelectionState(partialBold.doc, 0, 3)
  const mixed = summarizeMarkInSelection(mixedState, 'bold')
  assert.equal(mixed.mixed, true, 'partially bold selection is mixed')
  assert.equal(mixed.active, false)
  const unified = mixedState.apply(toggleMarkInSelection(mixedState, 'bold')!)
  assert.ok(allTextHasMark(unified.doc, 'bold'), 'toggling a mixed selection makes all cells bold')
}

{
  const document = doc(table([[cell([paragraph('A')]), cell([paragraph('B')])]]))
  let state = cellSelectionState(document, 0, 1)
  state = state.apply(setMarkValueInSelection(state, 'textColor', 'red')!)
  state = state.apply(setMarkValueInSelection(state, 'textHighlight', 'light-yellow')!)
  assert.ok(allTextHasMark(state.doc, 'textColor'))
  assert.ok(allTextHasMark(state.doc, 'textHighlight'))
  const color = summarizeMarkInSelection(state, 'textColor')
  const highlight = summarizeMarkInSelection(state, 'textHighlight')
  assert.equal(color.value, 'red')
  assert.equal(color.mixed, false)
  assert.equal(highlight.value, 'light-yellow')

  const afterOneUndo = undoOnce(state)
  assert.ok(allTextHasMark(afterOneUndo.doc, 'textColor'), 'undo of highlight keeps text colour')
  assert.ok(!allTextHasMark(afterOneUndo.doc, 'textHighlight'), 'highlight has its own undo step')
  const afterTwoUndos = undoOnce(afterOneUndo)
  assert.ok(!allTextHasMark(afterTwoUndos.doc, 'textColor'), 'second undo removes text colour')
}

{
  const document = doc(table([[cell([paragraph('A')]), cell([paragraph('B')])]]))
  const state = cellSelectionState(document, 0, 1)
  let marked = state.apply(setMarkValueInSelection(state, 'textColor', 'red')!)
  marked = marked.apply(setMarkValueInSelection(marked, 'textHighlight', 'light-yellow')!)
  const cleared = marked.apply(clearMarksInSelection(marked, ['textColor', 'textHighlight'])!)
  assert.equal(cleared.doc.textContent, 'AB', 'clearing a tone never loses text')
  assert.ok(!allTextHasMark(cleared.doc, 'textColor'))
  assert.ok(!allTextHasMark(cleared.doc, 'textHighlight'))
}

// --- AC-3: batch paragraph styles under a CellSelection --------------------------------

{
  const document = doc(table([[cell([paragraph('A')]), cell([paragraph('B')])]]))
  const state = cellSelectionState(document, 0, 1)
  assert.equal(cellTextBlockStyleForCellSelection(state)?.available, true)
  const result = convertSelectedCellBlocksTransaction(state, 'heading2')
  assert.ok(result.transaction, 'single-block cells convert in one batch')
  const applied = state.apply(result.transaction!)
  const headings: number[] = []
  applied.doc.descendants((node) => {
    if (node.type.name === 'heading') headings.push(Number(node.attrs.level))
  })
  assert.deepEqual(headings, [2, 2])
  assert.ok(applied.selection instanceof CellSelection, 'the cell selection is preserved')
  assert.equal(undoOnce(applied).doc.firstChild!.firstChild!.firstChild!.firstChild!.type.name, 'paragraph')
}

{
  const document = doc(table([[
    cell([paragraph('A'), paragraph('A2')]),
    cell([paragraph('B')]),
  ]]))
  const state = cellSelectionState(document, 0, 1)
  const style = cellTextBlockStyleForCellSelection(state)
  assert.equal(style?.available, false, 'a multi-block cell disables batch conversion')
  assert.equal(style?.reason, BLOCK_CONVERSION_UNAVAILABLE_REASON)
  const result = convertSelectedCellBlocksTransaction(state, 'heading2')
  assert.equal(result.transaction, null)
  assert.equal(result.allowed, false)

  const textState = stateFor(document).apply(stateFor(document).tr.setSelection(
    TextSelection.create(document, CELL_TEXT_POS, CELL_TEXT_POS + 3),
  ))
  const textStyle = cellTextBlockStyleForSelection(textState)
  assert.equal(textStyle, null, 'text selection across two blocks hides the style entry')
}

{
  const document = doc(table([[
    cell([paragraph('序号')]),
    cell([paragraph('A')]),
  ]], true))
  const state = cellSelectionState(document, 0, 1)
  const style = cellTextBlockStyleForCellSelection(state)
  assert.equal(style?.available, false, 'serial column cells cannot be restyled')
  assert.match(style?.reason ?? '', /序号/)
}

{
  const document = doc(table([[
    cell([paragraph('A')]),
    cell([heading(2, 'B')]),
  ]]))
  const state = cellSelectionState(document, 0, 1)
  const style = cellTextBlockStyleForCellSelection(state)
  assert.equal(style?.available, true, 'mixed convertible cells can be batch-applied')
  assert.equal(style?.mixed, true)
  const applied = state.apply(convertSelectedCellBlocksTransaction(state, 'heading2').transaction!)
  const levels: number[] = []
  applied.doc.descendants((node) => {
    if (node.type.name === 'heading') levels.push(Number(node.attrs.level))
  })
  assert.deepEqual(levels, [2, 2], 'the existing H2 cell stays H2 in a mixed batch')
}

// --- AC-4/AC-5: palette only accepts fixed symbolic values -----------------------------

assert.equal(normalizeTextColor('RED'), 'red')
assert.equal(normalizeTextColor('url(javascript:alert(1))'), null)
assert.equal(normalizeTextHighlight('light-yellow'), 'light-yellow')
assert.equal(normalizeTextHighlight('#ff0000'), null)
assert.equal(textColorOption('red')?.wordFill, 'F54A45', 'Word export maps text colour')
assert.equal(textHighlightOption('light-yellow')?.wordFill, 'FFFFCC', 'Word export maps highlight')
const pdfCss = pdfExportStyleText()
assert.match(pdfCss, /\[data-text-color='red'\]/, 'PDF export keeps text colour rules')
assert.match(pdfCss, /\[data-text-highlight='light-yellow'\]/, 'PDF export keeps highlight rules')

// --- AC-7: paragraph-style dropdown order matches Feishu -------------------------------

assert.deepEqual(
  PARAGRAPH_STYLE_TARGETS.map((target) => target.label),
  ['正文', '一级标题', '二级标题', '三级标题', '有序列表', '无序列表', '待办列表', '代码块', '分割线', '引用'],
  'paragraph style menu uses the Feishu visual order',
)

console.log('ok tableTextBlocks tests')
