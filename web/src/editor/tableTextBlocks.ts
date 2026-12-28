/**
 * Pure rules for adjusting text blocks inside article table cells
 * (PRD table-text-block-adjustments F-1～F-14).
 *
 * A "cell block" is a direct child of `td`/`th` (paragraph, heading, list, quote,
 * code block or horizontal rule). Lists/quotes stay a single cell block even when they
 * contain several sub-blocks; those are reported as not convertible, matching the
 * top-level block menu rules in blockCursorHint.ts.
 */
import type { Fragment, Node as PMNode, Schema } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { closeHistory } from '@tiptap/pm/history'
import {
  BLOCK_CONVERSION_UNAVAILABLE_REASON,
  blockConversionState,
  blockHasContent,
  normalBlockType,
  singleParagraphContent,
  type NormalBlockType,
} from './blockCursorHint'
import type { BlockCommandIcon } from './commands'

export type CellBlockType = NormalBlockType | 'codeBlock' | 'horizontalRule'

export interface CellBlockTargetMeta {
  type: CellBlockType
  label: string
  icon: BlockCommandIcon
}

/** P0 8 types + P1 code block/divider (U-2=A). Shared by both cell menus. */
export const CELL_BLOCK_TARGETS: readonly CellBlockTargetMeta[] = [
  { type: 'paragraph', label: '正文', icon: 'text' },
  { type: 'heading1', label: '一级标题', icon: 'heading-1' },
  { type: 'heading2', label: '二级标题', icon: 'heading-2' },
  { type: 'heading3', label: '三级标题', icon: 'heading-3' },
  { type: 'bulletList', label: '无序列表', icon: 'bullet-list' },
  { type: 'orderedList', label: '有序列表', icon: 'ordered-list' },
  { type: 'taskList', label: '待办列表', icon: 'task' },
  { type: 'blockquote', label: '引用', icon: 'quote' },
  { type: 'codeBlock', label: '代码块', icon: 'code' },
  { type: 'horizontalRule', label: '分割线', icon: 'divider' },
]

/**
 * Feishu paragraph-style dropdown order (PRD table-text-editing-feishu-parity AC-7):
 * ordered list before unordered, task list, code block / divider, quote last.
 * Conversion menus keep `CELL_BLOCK_TARGETS` for their existing contract.
 */
export const PARAGRAPH_STYLE_TARGETS: readonly CellBlockTargetMeta[] = [
  { type: 'paragraph', label: '正文', icon: 'text' },
  { type: 'heading1', label: '一级标题', icon: 'heading-1' },
  { type: 'heading2', label: '二级标题', icon: 'heading-2' },
  { type: 'heading3', label: '三级标题', icon: 'heading-3' },
  { type: 'orderedList', label: '有序列表', icon: 'ordered-list' },
  { type: 'bulletList', label: '无序列表', icon: 'bullet-list' },
  { type: 'taskList', label: '待办列表', icon: 'task' },
  { type: 'codeBlock', label: '代码块', icon: 'code' },
  { type: 'horizontalRule', label: '分割线', icon: 'divider' },
  { type: 'blockquote', label: '引用', icon: 'quote' },
]

const INLINE_ONLY_CODE_BLOCK_NODES = new Set(['text', 'hardBreak'])

export function cellBlockTypeLabel(type: CellBlockType): string {
  return CELL_BLOCK_TARGETS.find((item) => item.type === type)?.label ?? '内容块'
}

export function cellBlockType(node: PMNode | null | undefined): CellBlockType | null {
  if (!node) return null
  if (node.type.name === 'codeBlock') return 'codeBlock'
  if (node.type.name === 'horizontalRule') return 'horizontalRule'
  return normalBlockType(node)
}

export interface CellBlockLocation {
  cellPos: number
  cellNode: PMNode
  blockPos: number
  blockIndex: number
  node: PMNode
  type: CellBlockType | null
  serial: boolean
}

interface CellInfo {
  cellPos: number
  cellNode: PMNode
  cellDepth: number
}

function cellAt(doc: PMNode, position: number): CellInfo | null {
  if (!Number.isInteger(position) || position < 0 || position > doc.content.size) return null
  const $pos = doc.resolve(position)
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth)
    const role = (node.type.spec as { tableRole?: string }).tableRole
    if (role === 'cell' || role === 'header_cell' ||
      node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
      return { cellPos: $pos.before(depth), cellNode: node, cellDepth: depth }
    }
  }
  return null
}

function enclosingTable(doc: PMNode, cellPos: number): { table: PMNode; tableStart: number } | null {
  const $pos = doc.resolve(Math.min(doc.content.size, cellPos + 1))
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name === 'table') {
      return { table: $pos.node(depth), tableStart: $pos.start(depth) }
    }
  }
  return null
}

/** The first column of a `serial` table is generated and never editable (F-8/F-10). */
export function isSerialTableCell(doc: PMNode, cellPos: number): boolean {
  const found = enclosingTable(doc, cellPos)
  if (!found || found.table.attrs?.serial !== true) return false
  try {
    const map = TableMap.get(found.table)
    return map.findCell(cellPos - found.tableStart).left === 0
  } catch {
    return false
  }
}

function locationFrom(
  doc: PMNode,
  cell: CellInfo,
  blockIndex: number,
  blockPos: number,
): CellBlockLocation | null {
  const node = cell.cellNode.child(blockIndex)
  if (!node) return null
  return {
    cellPos: cell.cellPos,
    cellNode: cell.cellNode,
    blockPos,
    blockIndex,
    node,
    type: cellBlockType(node),
    serial: isSerialTableCell(doc, cell.cellPos),
  }
}

/** Direct cell child containing `position` (caret/selection endpoint). */
export function cellBlockLocationAt(doc: PMNode, position: number): CellBlockLocation | null {
  const cell = cellAt(doc, position)
  if (!cell) return null
  const contentStart = cell.cellPos + 1
  let offset = contentStart
  for (let index = 0; index < cell.cellNode.childCount; index++) {
    const child = cell.cellNode.child(index)
    const end = offset + child.nodeSize
    if (position >= offset && position < end) return locationFrom(doc, cell, index, offset)
    offset = end
  }
  if (position === offset && cell.cellNode.childCount > 0) {
    const lastIndex = cell.cellNode.childCount - 1
    let lastPos = contentStart
    for (let index = 0; index < lastIndex; index++) lastPos += cell.cellNode.child(index).nodeSize
    return locationFrom(doc, cell, lastIndex, lastPos)
  }
  return null
}

/**
 * The single direct cell child covered by `[from, to]`. A selection crossing two blocks
 * in the same cell, or two cells, returns `null` (D-3/F-1).
 */
export function cellBlockForRange(
  doc: PMNode,
  from: number,
  to: number,
): CellBlockLocation | null {
  const start = Math.min(from, to)
  const end = Math.max(from, to)
  const fromCell = cellAt(doc, start)
  const toCell = cellAt(doc, end)
  if (!fromCell || !toCell || fromCell.cellPos !== toCell.cellPos) return null
  const contentStart = fromCell.cellPos + 1
  let offset = contentStart
  const hits: { index: number; pos: number }[] = []
  for (let index = 0; index < fromCell.cellNode.childCount; index++) {
    const child = fromCell.cellNode.child(index)
    const blockEnd = offset + child.nodeSize
    const intersects = start === end
      ? start >= offset && start < blockEnd
      : end > offset && start < blockEnd
    if (intersects) hits.push({ index, pos: offset })
    offset = blockEnd
  }
  if (hits.length === 0 && start === end && fromCell.cellNode.childCount > 0) {
    const lastIndex = fromCell.cellNode.childCount - 1
    let lastPos = contentStart
    for (let index = 0; index < lastIndex; index++) lastPos += fromCell.cellNode.child(index).nodeSize
    hits.push({ index: lastIndex, pos: lastPos })
  }
  if (hits.length !== 1) return null
  return locationFrom(doc, fromCell, hits[0].index, hits[0].pos)
}

/** The cell block under the caret / text selection; `null` for CellSelection. */
export function cellBlockForSelection(state: EditorState): CellBlockLocation | null {
  const selection = state.selection
  if (selection instanceof CellSelection) return null
  return cellBlockForRange(state.doc, selection.from, selection.to)
}

export interface CellBlockConversionState {
  current: CellBlockType
  available: boolean
  reason: string | null
}

export function cellBlockConversionState(node: PMNode): CellBlockConversionState | null {
  const type = cellBlockType(node)
  if (!type) return null
  if (type === 'codeBlock' || type === 'horizontalRule') {
    return { current: type, available: true, reason: null }
  }
  const state = blockConversionState(node)
  if (!state) return null
  return { current: state.current, available: state.available, reason: state.reason }
}

export interface CellTextBlockStyleState {
  current: CellBlockType
  available: boolean
  reason: string | null
  /** True when the selected cells hold different block types. */
  mixed?: boolean
}

/**
 * 「段落样式」回显/可用状态: only a non-empty text selection inside one cell block that
 * is a normal text block (not a code block, divider or generated serial cell).
 */
export function cellTextBlockStyleForSelection(state: EditorState): CellTextBlockStyleState | null {
  const selection = state.selection
  if (selection instanceof CellSelection || selection.empty) return null
  const location = cellBlockForRange(state.doc, selection.from, selection.to)
  if (!location || !location.type || location.serial) return null
  if (location.type === 'codeBlock' || location.type === 'horizontalRule') return null
  const conversion = cellBlockConversionState(location.node)
  if (!conversion) return null
  return { current: conversion.current, available: conversion.available, reason: conversion.reason }
}

/**
 * Paragraph-style availability for a CellSelection: every selected cell must
 * contain exactly one convertible block (AC-3). Mixed cell types are allowed
 * (all become the chosen target) and reported as `mixed` for the menu state.
 */
export function cellTextBlockStyleForCellSelection(state: EditorState): CellTextBlockStyleState | null {
  const selection = state.selection
  if (!(selection instanceof CellSelection)) return null
  let reason: string | null = null
  let current: CellBlockType | null = null
  let uniform = true
  let convertible = 0
  selection.forEachCell((cellNode, cellPos) => {
    if (isSerialTableCell(state.doc, cellPos)) {
      reason ??= '序号列不支持段落样式'
      return
    }
    if (cellNode.childCount !== 1) {
      reason ??= BLOCK_CONVERSION_UNAVAILABLE_REASON
      return
    }
    const conversion = cellBlockConversionState(cellNode.child(0))
    if (!conversion) {
      reason ??= '当前内容块不支持转换'
      return
    }
    if (!conversion.available) {
      reason ??= conversion.reason ?? BLOCK_CONVERSION_UNAVAILABLE_REASON
      return
    }
    convertible += 1
    if (current == null) current = conversion.current
    else if (current !== conversion.current) uniform = false
  })
  if (reason == null && convertible === 0) reason = BLOCK_CONVERSION_UNAVAILABLE_REASON
  return {
    current: uniform && current ? current : 'paragraph',
    available: reason == null,
    reason,
    mixed: !uniform,
  }
}

export interface CellSelectionBlockConversionPlan {
  allowed: boolean
  reason: string | null
  replacements: { from: number; to: number; nodes: PMNode[] }[]
  anchorCell: number | null
  headCell: number | null
}

/** Plans a batch block conversion over all selected cells without touching the doc. */
export function planCellSelectionBlockConversion(
  state: EditorState,
  target: CellBlockType,
): CellSelectionBlockConversionPlan {
  const selection = state.selection
  if (!(selection instanceof CellSelection)) {
    return { allowed: false, reason: '请先选择单元格区域', replacements: [], anchorCell: null, headCell: null }
  }
  const style = cellTextBlockStyleForCellSelection(state)
  if (!style?.available) {
    return {
      allowed: false,
      reason: style?.reason ?? BLOCK_CONVERSION_UNAVAILABLE_REASON,
      replacements: [],
      anchorCell: null,
      headCell: null,
    }
  }
  const replacements: CellSelectionBlockConversionPlan['replacements'] = []
  let reason: string | null = null
  selection.forEachCell((cellNode, cellPos) => {
    if (reason != null || cellNode.childCount !== 1) return
    const block = cellNode.child(0)
    if (style.mixed && cellBlockConversionState(block)?.current === target && target !== 'paragraph') {
      // A mixed cell selection applies the chosen style to every cell; cells already
      // in the target style stay put instead of hitting the single-cell toggle-off rule.
      return
    }
    const plan = planCellBlockConversion(block, target)
    if (!plan.allowed) {
      reason = plan.reason ?? BLOCK_CONVERSION_UNAVAILABLE_REASON
      return
    }
    if (plan.noop || !plan.nodes) return
    const from = cellPos + 1
    replacements.push({ from, to: from + block.nodeSize, nodes: plan.nodes })
  })
  if (reason != null) {
    return { allowed: false, reason, replacements: [], anchorCell: null, headCell: null }
  }
  return {
    allowed: true,
    reason: null,
    replacements: replacements.sort((left, right) => right.from - left.from),
    anchorCell: selection.$anchorCell.pos,
    headCell: selection.$headCell.pos,
  }
}

export interface CellSelectionBlockConversionResult {
  transaction: Transaction | null
  allowed: boolean
  reason: string | null
}

/**
 * Applies a paragraph style to every selected cell in one transaction / one undo
 * step, preserving the CellSelection over the same cells where possible.
 */
export function convertSelectedCellBlocksTransaction(
  state: EditorState,
  target: CellBlockType,
): CellSelectionBlockConversionResult {
  const plan = planCellSelectionBlockConversion(state, target)
  if (!plan.allowed) return { transaction: null, allowed: false, reason: plan.reason }
  if (plan.replacements.length === 0) return { transaction: null, allowed: true, reason: null }
  const transaction = state.tr
  for (const replacement of plan.replacements) {
    transaction.replaceWith(replacement.from, replacement.to, replacement.nodes)
  }
  if (plan.anchorCell != null && plan.headCell != null) {
    const anchor = transaction.mapping.map(plan.anchorCell, 1)
    const head = transaction.mapping.map(plan.headCell, 1)
    try {
      transaction.setSelection(CellSelection.create(transaction.doc, anchor, head))
    } catch {
      // Positions may no longer resolve to a cell for unusual merged tables; the
      // mapped text selection remains valid.
    }
  }
  closeHistory(transaction)
  return { transaction, allowed: true, reason: null }
}

export interface CellBlockConversionPlan {
  allowed: boolean
  noop: boolean
  nodes: PMNode[] | null
  focus: 'first' | 'after-divider' | null
  reason: string | null
}

function disallowed(reason: string): CellBlockConversionPlan {
  return { allowed: false, noop: false, nodes: null, focus: null, reason }
}

function inlineFromCodeBlock(node: PMNode): PMNode[] {
  const schema = node.type.schema
  const text = node.textContent ?? ''
  if (!text) return []
  const hardBreak = schema.nodes.hardBreak
  const parts: PMNode[] = []
  let start = 0
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== '\n') continue
    if (index > start) parts.push(schema.text(text.slice(start, index)))
    if (hardBreak) parts.push(hardBreak.create())
    start = index + 1
  }
  if (start < text.length) parts.push(schema.text(text.slice(start)))
  return parts
}

function inlineContentFor(node: PMNode): Fragment | PMNode[] | null {
  const type = cellBlockType(node)
  if (type === 'horizontalRule') return []
  if (type === 'codeBlock') return inlineFromCodeBlock(node)
  return singleParagraphContent(node)
}

function containsUnsupportedCodeBlockContent(inline: Fragment | PMNode[]): boolean {
  const nodes: PMNode[] = Array.isArray(inline)
    ? inline
    : Array.from({ length: inline.childCount }, (_, index) => inline.child(index))
  return nodes.some((node) => !INLINE_ONLY_CODE_BLOCK_NODES.has(node.type.name))
}

function codeBlockText(inline: Fragment | PMNode[]): string {
  const nodes: PMNode[] = Array.isArray(inline)
    ? inline
    : Array.from({ length: inline.childCount }, (_, index) => inline.child(index))
  let text = ''
  for (const node of nodes) {
    if (node.isText) text += node.text ?? ''
    else if (node.type.name === 'hardBreak') text += '\n'
    else if (node.type.name === 'mention') text += `@${String(node.attrs.label ?? '')}`
  }
  return text
}

function buildCellBlockNode(
  schema: Schema,
  inline: Fragment | PMNode[],
  target: CellBlockType,
): PMNode | null {
  const nodes = Array.isArray(inline)
    ? inline
    : Array.from({ length: inline.childCount }, (_, index) => inline.child(index))
  const paragraph = () => {
    const type = schema.nodes.paragraph
    if (!type) return null
    return type.create(null, nodes)
  }
  if (target === 'paragraph') return paragraph()
  if (target === 'heading1' || target === 'heading2' || target === 'heading3') {
    const heading = schema.nodes.heading
    return heading ? heading.create({ level: Number(target.slice(-1)) }, nodes) : null
  }
  if (target === 'codeBlock') {
    const codeBlock = schema.nodes.codeBlock
    if (!codeBlock) return null
    const text = codeBlockText(inline)
    return codeBlock.create(null, text ? schema.text(text) : null)
  }
  if (target === 'blockquote') {
    const blockquote = schema.nodes.blockquote
    const content = paragraph()
    return blockquote && content ? blockquote.create(null, [content]) : null
  }
  if (target === 'bulletList' || target === 'orderedList') {
    const list = schema.nodes[target]
    const listItem = schema.nodes.listItem
    const content = paragraph()
    if (!list || !listItem || !content) return null
    return list.create(null, [listItem.create(null, [content])])
  }
  if (target === 'taskList') {
    const taskList = schema.nodes.taskList
    const taskItem = schema.nodes.taskItem
    const content = paragraph()
    if (!taskList || !taskItem || !content) return null
    return taskList.create(null, [taskItem.create({ checked: false }, [content])])
  }
  return null
}

export function planCellBlockConversion(node: PMNode, target: CellBlockType): CellBlockConversionPlan {
  const state = cellBlockConversionState(node)
  if (!state) return disallowed('当前内容块不支持转换')
  if (!state.available) return disallowed(state.reason ?? BLOCK_CONVERSION_UNAVAILABLE_REASON)
  const schema = node.type.schema
  const paragraphType = schema.nodes.paragraph
  if (!paragraphType) return disallowed('当前内容块不支持转换')

  // 「正文」always exits wrappers and preserves the text content.
  if (target === 'paragraph') {
    if (state.current === 'paragraph') {
      return { allowed: true, noop: true, nodes: null, focus: 'first', reason: null }
    }
    if (state.current === 'horizontalRule') {
      return { allowed: true, noop: false, nodes: [paragraphType.create()], focus: 'first', reason: null }
    }
    const inline = inlineContentFor(node)
    if (!inline) return disallowed(BLOCK_CONVERSION_UNAVAILABLE_REASON)
    return {
      allowed: true,
      noop: false,
      nodes: [paragraphType.create(null, Array.isArray(inline) ? inline : inline.content)],
      focus: 'first',
      reason: null,
    }
  }

  if (target === 'horizontalRule') {
    const rule = schema.nodes.horizontalRule
    if (!rule) return disallowed('当前编辑器不支持分割线')
    if (state.current === 'horizontalRule') {
      return { allowed: true, noop: false, nodes: [paragraphType.create()], focus: 'first', reason: null }
    }
    // Never drop text: an empty block becomes [divider, paragraph], a filled block keeps
    // its content and gets a divider + empty paragraph after it.
    if (!blockHasContent(node)) {
      return {
        allowed: true,
        noop: false,
        nodes: [rule.create(), paragraphType.create()],
        focus: 'after-divider',
        reason: null,
      }
    }
    return {
      allowed: true,
      noop: false,
      nodes: [node, rule.create(), paragraphType.create()],
      focus: 'after-divider',
      reason: null,
    }
  }

  // Same type toggles back to a normal paragraph (F-2/F-13).
  if (state.current === target) {
    const inline = inlineContentFor(node)
    if (!inline) return disallowed(BLOCK_CONVERSION_UNAVAILABLE_REASON)
    return {
      allowed: true,
      noop: false,
      nodes: [paragraphType.create(null, Array.isArray(inline) ? inline : inline.content)],
      focus: 'first',
      reason: null,
    }
  }

  const inline = inlineContentFor(node)
  if (!inline) return disallowed(BLOCK_CONVERSION_UNAVAILABLE_REASON)
  if (target === 'codeBlock' && containsUnsupportedCodeBlockContent(inline)) {
    return disallowed('包含图片等内联内容，暂不支持转换为代码块')
  }
  const next = buildCellBlockNode(schema, inline, target)
  if (!next) return disallowed('无法转换为目标块类型')
  return { allowed: true, noop: false, nodes: [next], focus: 'first', reason: null }
}

function firstTextblockContentPosition(node: PMNode, position: number): number | null {
  if (node.isTextblock) return position + 1
  let childPos = position + 1
  for (let index = 0; index < node.childCount; index++) {
    const found = firstTextblockContentPosition(node.child(index), childPos)
    if (found != null) return found
    childPos += node.child(index).nodeSize
  }
  return null
}

function firstTextblockSize(node: PMNode | undefined): number {
  if (!node) return 0
  if (node.isTextblock) return node.content.size
  for (let index = 0; index < node.childCount; index++) {
    const found = firstTextblockSize(node.child(index))
    if (found > 0 || node.child(index).isTextblock) return found
  }
  return 0
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/**
 * Converts one cell block in place. The transaction preserves the text selection offsets
 * where possible and is closed as one history step (F-2).
 */
export function convertCellBlockTransaction(
  state: EditorState,
  position: number,
  target: CellBlockType,
): Transaction | null {
  const location = cellBlockLocationAt(state.doc, position)
  if (!location || location.serial) return null
  const plan = planCellBlockConversion(location.node, target)
  if (!plan.allowed || plan.noop || !plan.nodes) return null

  const oldBlockEnd = location.blockPos + location.node.nodeSize
  const oldInlinePos = firstTextblockContentPosition(location.node, location.blockPos)
  const oldInlineLength = firstTextblockSize(location.node)
  const oldSelection = state.selection

  const transaction = state.tr.replaceWith(location.blockPos, oldBlockEnd, plan.nodes)

  if (plan.focus === 'after-divider') {
    let paragraphPos = location.blockPos
    for (let index = 0; index < plan.nodes.length - 1; index++) {
      paragraphPos += plan.nodes[index].nodeSize
    }
    const focus = Math.min(transaction.doc.content.size, paragraphPos + 1)
    transaction.setSelection(TextSelection.create(transaction.doc, focus))
  } else {
    const first = plan.nodes[0]
    const newInlinePos = first ? firstTextblockContentPosition(first, location.blockPos) : null
    if (newInlinePos != null) {
      const newInlineLength = firstTextblockSize(first)
      const insideOld = oldInlinePos != null &&
        oldSelection.from >= oldInlinePos &&
        oldSelection.to <= oldInlinePos + oldInlineLength
      const fromOffset = insideOld && oldInlinePos != null ? oldSelection.from - oldInlinePos : 0
      const toOffset = insideOld && oldInlinePos != null ? oldSelection.to - oldInlinePos : fromOffset
      const newFrom = newInlinePos + clamp(fromOffset, 0, newInlineLength)
      const newTo = newInlinePos + clamp(toOffset, 0, newInlineLength)
      transaction.setSelection(TextSelection.create(transaction.doc, newFrom, newTo))
    }
  }
  closeHistory(transaction)
  return transaction
}
