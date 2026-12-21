/**
 * Unit tests for the generic block cursor hint and block menu rules
 * (PRD editor-block-cursor-hint F-1～F-15).
 *
 * Run with `node scripts/run-tests.mjs src/editor/blockCursorHint.test.ts`
 * (or `npm run test:board`).
 */
import assert from 'node:assert/strict'
import { Schema, type Node as PMNode } from '@tiptap/pm/model'
import { AllSelection, EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state'
import { history, redo, redoDepth, undo, undoDepth } from '@tiptap/pm/history'
import {
  BLOCK_CONVERSION_UNAVAILABLE_REASON,
  NORMAL_BLOCK_TARGETS,
  blockClipboardText,
  blockConversionState,
  blockHasContent,
  convertBlockTransaction,
  deleteBlockTransaction,
  mapBlockCursorTargetThroughTransaction,
  moveTopLevelBlockTransaction,
  normalBlockAtPosition,
  normalBlockType,
  placeBlockCursorMenu,
  planBlockConversion,
  resolveBlockCursorTarget,
  selectionBlockState,
  type NormalBlockType,
} from './blockCursorHint'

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
    horizontalRule: {
      group: 'block',
      atom: true,
      parseDOM: [{ tag: 'hr' }],
      toDOM: () => ['hr'],
    },
    codeBlock: {
      group: 'block',
      content: 'text*',
      code: true,
      parseDOM: [{ tag: 'pre' }],
      toDOM: () => ['pre', ['code', 0]],
    },
    board: {
      group: 'block',
      atom: true,
      parseDOM: [{ tag: 'div[data-type="board"]' }],
      toDOM: () => ['div', { 'data-type': 'board' }],
    },
    text: { group: 'inline' },
    hardBreak: {
      group: 'inline',
      inline: true,
      atom: true,
      selectable: false,
      parseDOM: [{ tag: 'br' }],
      toDOM: () => ['br'],
    },
    image: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: { src: { default: null } },
      parseDOM: [{ tag: 'img[src]' }],
      toDOM: (node) => ['img', { src: node.attrs.src }],
    },
    mention: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: { id: { default: null }, label: { default: '' } },
      parseDOM: [{ tag: 'span[data-mention-id]' }],
      toDOM: (node) => ['span', { 'data-mention-id': node.attrs.id }, `@${node.attrs.label}`],
    },
  },
  marks: {
    bold: {
      parseDOM: [{ tag: 'strong' }],
      toDOM: () => ['strong', 0],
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

function inlineParagraph(...content: PMNode[]): PMNode {
  return schema.nodes.paragraph.create(null, content)
}

function heading(level: number, text = ''): PMNode {
  return schema.nodes.heading.create({ level }, text ? schema.text(text) : null)
}

function richParagraph(): PMNode {
  return schema.nodes.paragraph.create(null, [
    schema.text('粗体', [schema.marks.bold.create()]),
    schema.text('链接', [schema.marks.link.create({ href: 'https://example.com' })]),
  ])
}

function list(kind: 'bulletList' | 'orderedList' | 'taskList', items: PMNode[]): PMNode {
  const itemName = kind === 'taskList' ? 'taskItem' : 'listItem'
  const children = items.map((item) => schema.nodes[itemName].create(
    kind === 'taskList' ? { checked: false } : null,
    [item],
  ))
  return schema.nodes[kind].create(null, children)
}

function blockquote(...blocks: PMNode[]): PMNode {
  return schema.nodes.blockquote.create(null, blocks)
}

function doc(...blocks: PMNode[]): PMNode {
  return schema.nodes.doc.create(null, blocks)
}

function stateFor(document: PMNode, selection?: { from: number; to?: number }): EditorState {
  const initial = EditorState.create({ doc: document, plugins: [history()] })
  if (!selection) return initial
  return initial.apply(initial.tr.setSelection(
    TextSelection.create(initial.doc, selection.from, selection.to ?? selection.from),
  ))
}

function apply(state: EditorState, transaction: Transaction | null): EditorState {
  assert.ok(transaction, 'expected a transaction')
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

// --- F-1 / F-12: block classification and top-level units ------------------------------

assert.equal(normalBlockType(paragraph()), 'paragraph')
assert.equal(normalBlockType(heading(1)), 'heading1')
assert.equal(normalBlockType(heading(2)), 'heading2')
assert.equal(normalBlockType(heading(3)), 'heading3')
assert.equal(normalBlockType(heading(4)), null)
assert.equal(normalBlockType(list('bulletList', [paragraph()])), 'bulletList')
assert.equal(normalBlockType(list('orderedList', [paragraph()])), 'orderedList')
assert.equal(normalBlockType(list('taskList', [paragraph()])), 'taskList')
assert.equal(normalBlockType(blockquote(paragraph())), 'blockquote')
assert.equal(normalBlockType(schema.nodes.horizontalRule.create()), null)
assert.equal(normalBlockType(schema.nodes.codeBlock.create()), null)
assert.equal(normalBlockType(schema.nodes.board.create()), null)

const nestedList = list('bulletList', [
  paragraph('一'),
  schema.nodes.listItem.create(null, [
    paragraph('二'),
    list('bulletList', [paragraph('二之一')]),
  ]),
])
const complexQuote = blockquote(paragraph('引用一'), paragraph('引用二'))
const mixedDoc = doc(
  paragraph('开头'),
  nestedList,
  complexQuote,
  schema.nodes.horizontalRule.create(),
  schema.nodes.codeBlock.create(null, schema.text('const a = 1')),
  schema.nodes.board.create(),
)

const firstPos = 0
const firstSize = mixedDoc.child(0).nodeSize
const listPos = firstSize
const listSecondItemInner = listPos + 1 + 2 + 2
const quotePos = listPos + nestedList.nodeSize
const quoteSecondParagraph = quotePos + 1 + complexQuote.child(0).nodeSize + 1
const hrPos = quotePos + complexQuote.nodeSize
const codePos = hrPos + mixedDoc.child(3).nodeSize
const boardPos = codePos + mixedDoc.child(4).nodeSize

assert.equal(normalBlockAtPosition(mixedDoc, firstPos)?.type, 'paragraph')
assert.equal(normalBlockAtPosition(mixedDoc, listPos)?.type, 'bulletList')
assert.equal(normalBlockAtPosition(mixedDoc, quotePos)?.type, 'blockquote')
assert.equal(normalBlockAtPosition(mixedDoc, hrPos), null)
assert.equal(normalBlockAtPosition(mixedDoc, codePos), null)
assert.equal(normalBlockAtPosition(mixedDoc, boardPos), null)

const nestedListCaret = selectionBlockState(mixedDoc, listSecondItemInner, listSecondItemInner)
assert.equal(nestedListCaret.multiBlock, false)
assert.equal(nestedListCaret.block?.type, 'bulletList')
assert.equal(nestedListCaret.block?.pos, listPos)

const quoteCaret = selectionBlockState(mixedDoc, quoteSecondParagraph, quoteSecondParagraph)
assert.equal(quoteCaret.block?.type, 'blockquote')
assert.equal(quoteCaret.block?.pos, quotePos)

const quoteSelection = selectionBlockState(
  mixedDoc,
  quotePos + 2,
  quotePos + 1 + complexQuote.child(0).nodeSize + 2,
)
assert.equal(quoteSelection.multiBlock, false)
assert.equal(quoteSelection.block?.type, 'blockquote')

const crossSelection = selectionBlockState(mixedDoc, 1, 1 + firstSize + 1)
assert.equal(crossSelection.multiBlock, true)
assert.equal(crossSelection.block, null)

const allSelection = new AllSelection(mixedDoc)
assert.equal(selectionBlockState(mixedDoc, allSelection.from, allSelection.to).multiBlock, true)
assert.equal(resolveBlockCursorTarget(mixedDoc, {
  hoveredPos: firstPos,
  selection: { from: allSelection.from, to: allSelection.to },
}), null, 'select-all suppresses the hint even while hovering a normal block')

const firstNodeSelection = NodeSelection.create(mixedDoc, firstPos)
assert.equal(
  selectionBlockState(mixedDoc, firstNodeSelection.from, firstNodeSelection.to).block?.type,
  'paragraph',
)
const specialNodeSelection = NodeSelection.create(mixedDoc, hrPos)
assert.deepEqual(
  selectionBlockState(mixedDoc, specialNodeSelection.from, specialNodeSelection.to),
  { multiBlock: false, block: null },
)

const specialCaret = selectionBlockState(mixedDoc, codePos + 1, codePos + 1)
assert.equal(specialCaret.multiBlock, false)
assert.equal(specialCaret.block, null)

// --- F-17 / PRD 7.3: recursive visible-content classification --------------------------

assert.equal(blockHasContent(null), false)
assert.equal(blockHasContent(paragraph()), false)
assert.equal(blockHasContent(paragraph(' \t\n\u00a0\u3000')), false, 'Unicode whitespace is not content')
assert.equal(
  blockHasContent(inlineParagraph(schema.nodes.hardBreak.create())),
  false,
  'a hard break by itself is not content',
)
assert.equal(
  blockHasContent(inlineParagraph(schema.text(' \t'), schema.nodes.hardBreak.create())),
  false,
  'whitespace plus a hard break is still empty',
)
assert.equal(
  blockHasContent(inlineParagraph(schema.text('a'), schema.nodes.hardBreak.create())),
  true,
)
assert.equal(blockHasContent(heading(1)), false)
assert.equal(blockHasContent(heading(1, '标题')), true)
assert.equal(blockHasContent(richParagraph()), true)

const imageParagraph = inlineParagraph(schema.nodes.image.create({ src: 'https://example.com/a.png' }))
const mentionParagraph = inlineParagraph(schema.nodes.mention.create({ id: 7, label: '成员' }))
assert.equal(blockHasContent(imageParagraph), true, 'an image counts even if it fails to load')
assert.equal(blockHasContent(mentionParagraph), true)
assert.equal(blockHasContent(list('bulletList', [imageParagraph])), true)

const emptyNestedList = schema.nodes.bulletList.create(null, [
  schema.nodes.listItem.create(null, [
    paragraph(),
    list('bulletList', [paragraph(), paragraph('   ')]),
  ]),
])
assert.equal(blockHasContent(emptyNestedList), false)
const textNestedList = schema.nodes.bulletList.create(null, [
  schema.nodes.listItem.create(null, [
    paragraph(),
    list('bulletList', [paragraph('深层文字')]),
  ]),
])
assert.equal(blockHasContent(textNestedList), true)

const emptyTaskList = schema.nodes.taskList.create(null, [
  schema.nodes.taskItem.create({ checked: false }, [paragraph()]),
  schema.nodes.taskItem.create({ checked: true }, [paragraph(' ')]),
])
assert.equal(blockHasContent(emptyTaskList), false, 'empty checked and unchecked tasks are not content')
const textTaskList = schema.nodes.taskList.create(null, [
  schema.nodes.taskItem.create({ checked: false }, [paragraph()]),
  schema.nodes.taskItem.create({ checked: true }, [paragraph('任务')]),
])
assert.equal(blockHasContent(textTaskList), true)

assert.equal(blockHasContent(blockquote(paragraph(), paragraph())), false)
assert.equal(blockHasContent(blockquote(list('bulletList', [paragraph()]))), false)
assert.equal(blockHasContent(blockquote(paragraph(), paragraph('引用文字'))), true)

// --- F-2: unique active target priority -------------------------------------------------

const priorityDoc = doc(paragraph('A'), heading(2, 'B'), list('orderedList', [paragraph('C')]))
const priorityListPos = priorityDoc.child(0).nodeSize + priorityDoc.child(1).nodeSize
assert.equal(resolveBlockCursorTarget(priorityDoc, {
  lockedPos: priorityListPos,
  hoveredPos: 0,
  selection: { from: 1, to: 1 },
})?.type, 'orderedList')
assert.equal(resolveBlockCursorTarget(priorityDoc, {
  hoveredPos: 0,
  selection: { from: priorityDoc.child(0).nodeSize + 1, to: priorityDoc.child(0).nodeSize + 1 },
})?.pos, 0)
assert.equal(resolveBlockCursorTarget(priorityDoc, {
  selection: { from: priorityDoc.child(0).nodeSize + 1, to: priorityDoc.child(0).nodeSize + 1 },
})?.type, 'heading2')
assert.equal(resolveBlockCursorTarget(priorityDoc, {
  lockedPos: 0,
  hoveredPos: 0,
  selection: { from: 1, to: priorityListPos + 1 },
}), null, 'a selection across top-level blocks suppresses the hint')

// --- F-7: conversion rules and lossless structure --------------------------------------

const rich = richParagraph()
for (const item of NORMAL_BLOCK_TARGETS) {
  const plan = planBlockConversion(rich, item.type)
  assert.equal(plan.allowed, true, `paragraph can convert to ${item.type}`)
  assert.equal(plan.noop, item.type === 'paragraph')
  if (item.type === 'paragraph') {
    assert.equal(plan.node, null)
    continue
  }
  assert.ok(plan.node)
  assert.equal(normalBlockType(plan.node), item.type)
  const convertedText = plan.node!.textBetween(0, plan.node!.content.size)
  assert.equal(convertedText, '粗体链接')
}

const headingPlan = planBlockConversion(rich, 'heading2')
assert.equal(headingPlan.node?.type.name, 'heading')
assert.equal(headingPlan.node?.attrs.level, 2)
assert.equal(headingPlan.node?.firstChild?.marks[0].type.name, 'bold')
assert.equal(headingPlan.node?.lastChild?.marks.at(-1)?.attrs.href, 'https://example.com')

const bulletPlan = planBlockConversion(rich, 'bulletList')
assert.equal(bulletPlan.node?.type.name, 'bulletList')
assert.equal(bulletPlan.node?.firstChild?.type.name, 'listItem')
assert.equal(bulletPlan.node?.firstChild?.firstChild?.firstChild?.marks[0].type.name, 'bold')

const taskPlan = planBlockConversion(rich, 'taskList')
assert.equal(taskPlan.node?.firstChild?.attrs.checked, false)
assert.equal(taskPlan.node?.firstChild?.type.name, 'taskItem')

assert.equal(planBlockConversion(rich, 'paragraph').noop, true)
assert.equal(blockConversionState(rich)?.available, true)

const simpleList = list('orderedList', [rich])
const taskSource = list('taskList', [rich])
assert.equal(blockConversionState(simpleList)?.available, true)
assert.equal(planBlockConversion(simpleList, 'paragraph').node?.textBetween(0, 4), '粗体链接')
assert.equal(blockConversionState(taskSource)?.available, true)
assert.equal(planBlockConversion(taskSource, 'paragraph').node?.type.name, 'paragraph')

for (const block of [nestedList, list('bulletList', [paragraph('a'), paragraph('b')]), complexQuote]) {
  const state = blockConversionState(block)
  assert.equal(state?.available, false)
  assert.equal(state?.reason, BLOCK_CONVERSION_UNAVAILABLE_REASON)
  const plan = planBlockConversion(block, 'paragraph')
  assert.equal(plan.allowed, false)
  assert.equal(plan.node, null)
  assert.equal(plan.reason, BLOCK_CONVERSION_UNAVAILABLE_REASON)
}

assert.equal(blockConversionState(blockquote(paragraph('唯一')))?.available, true)
assert.equal(planBlockConversion(blockquote(paragraph('唯一')), 'heading3').node?.type.name, 'heading')

// --- F-7 / F-14: conversion is one undo step and preserves marks -----------------------

let conversionState = stateFor(doc(rich))
const conversionSequence: NormalBlockType[] = ['heading2', 'bulletList', 'taskList', 'blockquote', 'paragraph']
for (const target of conversionSequence) {
  const transaction = convertBlockTransaction(conversionState, 0, target)
  assert.ok(transaction, `conversion to ${target} should produce a transaction`)
  const next = conversionState.apply(transaction)
  assert.equal(normalBlockType(next.doc.child(0)), target)
  assert.equal(next.doc.child(0).textBetween(0, next.doc.child(0).content.size), '粗体链接')
  conversionState = next
}
assert.equal(undoDepth(conversionState), 5)
for (let index = 0; index < 5; index++) conversionState = undoOnce(conversionState)
assert.equal(normalBlockType(conversionState.doc.child(0)), 'paragraph')
assert.equal(conversionState.doc.child(0).firstChild?.marks[0].type.name, 'bold')

const noopSource = stateFor(doc(rich))
assert.equal(convertBlockTransaction(noopSource, 0, 'paragraph'), null)

// --- F-8: clean plain text extraction ---------------------------------------------------

assert.equal(blockClipboardText(rich), '粗体链接')
assert.equal(blockClipboardText(list('taskList', [paragraph('任务一'), paragraph('任务二')])), '任务一\n任务二')

// --- F-9 / F-14: delete adjacent focus, last block, and one-step history ----------------

const three = doc(paragraph('A'), paragraph('B'), paragraph('C'))
const middlePos = three.child(0).nodeSize
let deleteState = stateFor(three)
deleteState = apply(deleteState, deleteBlockTransaction(deleteState, middlePos))
assert.equal(deleteState.doc.childCount, 2)
assert.equal(deleteState.doc.child(0).textContent, 'A')
assert.equal(deleteState.doc.child(1).textContent, 'C')
assert.equal(deleteState.selection.from, three.child(0).nodeSize + 1, 'focus moves into the following block')
assert.equal(undoDepth(deleteState), 1)
deleteState = undoOnce(deleteState)
assert.equal(deleteState.doc.child(1).textContent, 'B')
deleteState = redoOnce(deleteState)
assert.equal(deleteState.doc.child(1).textContent, 'C')
assert.equal(redoDepth(deleteState), 0)

const lastPos = three.child(0).nodeSize + three.child(1).nodeSize
let lastDeleteState = stateFor(three)
lastDeleteState = apply(lastDeleteState, deleteBlockTransaction(lastDeleteState, lastPos))
assert.equal(lastDeleteState.doc.childCount, 2)
assert.equal(lastDeleteState.doc.child(1).textContent, 'B')
assert.equal(
  lastDeleteState.selection.from,
  lastDeleteState.doc.child(0).nodeSize + lastDeleteState.doc.child(1).nodeSize - 1,
  'deleting the last block focuses the end of the previous block',
)

const only = doc(rich)
let onlyDeleteState = stateFor(only)
onlyDeleteState = apply(onlyDeleteState, deleteBlockTransaction(onlyDeleteState, 0))
assert.equal(onlyDeleteState.doc.childCount, 1)
assert.equal(onlyDeleteState.doc.child(0).type.name, 'paragraph')
assert.equal(onlyDeleteState.doc.child(0).content.size, 0)
assert.equal(onlyDeleteState.selection.from, 1)
assert.equal(undoDepth(onlyDeleteState), 1)
onlyDeleteState = undoOnce(onlyDeleteState)
assert.equal(onlyDeleteState.doc.child(0).textContent, '粗体链接')
onlyDeleteState = redoOnce(onlyDeleteState)
assert.equal(onlyDeleteState.doc.child(0).content.size, 0)

// --- F-5 / F-14: root-only move and one-step undo --------------------------------------

const movePositions = [0, three.child(0).nodeSize, three.child(0).nodeSize + three.child(1).nodeSize]
let moveState = stateFor(three)
const moveTransaction = moveTopLevelBlockTransaction(
  moveState,
  movePositions[0],
  movePositions[1],
  three.child(1).nodeSize,
)
moveState = apply(moveState, moveTransaction)
assert.deepEqual(
  Array.from({ length: moveState.doc.childCount }, (_, index) => moveState.doc.child(index).textContent),
  ['B', 'A', 'C'],
)
assert.equal(undoDepth(moveState), 1)
moveState = undoOnce(moveState)
assert.deepEqual(
  Array.from({ length: moveState.doc.childCount }, (_, index) => moveState.doc.child(index).textContent),
  ['A', 'B', 'C'],
)
assert.equal(
  moveTopLevelBlockTransaction(stateFor(three), 0, three.child(0).nodeSize, 1),
  null,
  'a drop inside a block is rejected',
)

// --- F-13: a locked menu target survives content/type edits, closes on delete/move -----

let mapState = stateFor(doc(paragraph('hello'), paragraph('world')))
let transaction = mapState.tr.insertText('!', 2)
assert.equal(mapBlockCursorTargetThroughTransaction(transaction, 0), 0)

mapState = stateFor(doc(paragraph('hello'), paragraph('world')))
transaction = mapState.tr.setNodeMarkup(0, schema.nodes.heading, { level: 2 })
assert.equal(mapBlockCursorTargetThroughTransaction(transaction, 0), 0)
assert.equal(transaction.doc.nodeAt(0)?.type.name, 'heading')

mapState = stateFor(doc(paragraph('hello'), paragraph('world')))
transaction = mapState.tr.replaceWith(0, 7, heading(2, 'remote'))
assert.equal(mapBlockCursorTargetThroughTransaction(transaction, 0), 0)
assert.equal(transaction.doc.nodeAt(0)?.textContent, 'remote')

mapState = stateFor(doc(paragraph('hello'), paragraph('world')))
transaction = mapState.tr.delete(0, 7)
assert.equal(mapBlockCursorTargetThroughTransaction(transaction, 0), null)

mapState = stateFor(doc(paragraph('hello'), paragraph('world')))
transaction = mapState.tr.delete(0, 7).insert(7, mapState.doc.child(0))
assert.equal(mapBlockCursorTargetThroughTransaction(transaction, 0), null)

mapState = stateFor(doc(paragraph('hello'), paragraph('world')))
transaction = mapState.tr.insert(0, paragraph('before'))
assert.equal(mapBlockCursorTargetThroughTransaction(transaction, 0), paragraph('before').nodeSize)

// --- F-15: menu placement never covers the active block/capsule when room exists -------

const viewport = { top: 0, left: -200, right: 1000, bottom: 800 }
const capsule = { top: 100, left: -50, width: 42, height: 26 }
const block = { top: 100, left: 0, width: 600, height: 120 }
const below = placeBlockCursorMenu({
  capsule,
  block,
  menuWidth: 280,
  menuHeight: 220,
  viewport,
})
assert.equal(below.placement, 'below-block')
assert.equal(below.top, 226)
assert.ok(below.top >= block.top + block.height)

const leftViewport = { top: 0, left: -600, right: 1000, bottom: 800 }
const beside = placeBlockCursorMenu({
  capsule,
  block,
  menuWidth: 280,
  menuHeight: 220,
  viewport: leftViewport,
})
assert.equal(beside.placement, 'below-capsule')
assert.ok(beside.left + 280 <= block.left)

const bottomCapsule = { top: 250, left: -50, width: 42, height: 26 }
const bottomBlock = { top: 250, left: 0, width: 600, height: 180 }
const flipped = placeBlockCursorMenu({
  capsule: bottomCapsule,
  block: bottomBlock,
  menuWidth: 280,
  menuHeight: 220,
  viewport: { top: 0, left: -200, right: 1000, bottom: 500 },
})
assert.equal(flipped.placement, 'above-block')
assert.ok(flipped.top + 220 <= bottomBlock.top)

const shifted = placeBlockCursorMenu({
  capsule: { top: 100, left: -500, width: 42, height: 26 },
  block: { top: 100, left: 0, width: 600, height: 120 },
  menuWidth: 280,
  menuHeight: 220,
  viewport,
})
assert.equal(shifted.left, -192, 'menu is clamped to the viewport edge plus padding')

const fallback = placeBlockCursorMenu({
  capsule: { top: 40, left: -50, width: 42, height: 26 },
  block: { top: 40, left: 0, width: 600, height: 420 },
  menuWidth: 280,
  menuHeight: 220,
  viewport: { top: 0, left: -200, right: 1000, bottom: 500 },
})
assert.equal(fallback.placement, 'fallback')
assert.ok(fallback.top >= 8)
assert.ok(fallback.top + 220 <= 492)
