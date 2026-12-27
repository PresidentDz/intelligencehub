import type { Fragment, Node as PMNode, Schema } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { ReplaceAroundStep, ReplaceStep } from '@tiptap/pm/transform'

/**
 * Pure rules for the generic block-level cursor hint (PRD editor-block-cursor-hint
 * F-1～F-15). Kept DOM-free so block selection, conversion, moving, deleting and menu
 * placement can be tested under `npm run test:board`.
 */

export type NormalBlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulletList'
  | 'orderedList'
  | 'taskList'
  | 'blockquote'

export interface NormalBlockTargetMeta {
  type: NormalBlockType
  label: string
  shortLabel: string
}

export const NORMAL_BLOCK_TARGETS: readonly NormalBlockTargetMeta[] = [
  { type: 'paragraph', label: '正文', shortLabel: 'T' },
  { type: 'heading1', label: '一级标题', shortLabel: 'H1' },
  { type: 'heading2', label: '二级标题', shortLabel: 'H2' },
  { type: 'heading3', label: '三级标题', shortLabel: 'H3' },
  { type: 'bulletList', label: '无序列表', shortLabel: '•' },
  { type: 'orderedList', label: '有序列表', shortLabel: '1.' },
  { type: 'taskList', label: '待办列表', shortLabel: '☑' },
  { type: 'blockquote', label: '引用', shortLabel: '❝' },
]

export const BLOCK_CONVERSION_UNAVAILABLE_REASON = '包含多个子块，暂不支持转换'

const SPECIAL_BLOCK_TYPES = new Set(['table', 'codeBlock', 'board', 'horizontalRule'])
const VISIBLE_INLINE_NODE_TYPES = new Set(['image', 'mention'])

export interface TopLevelBlock {
  index: number
  pos: number
  node: PMNode
}

export interface TopLevelNormalBlock extends TopLevelBlock {
  type: NormalBlockType
}

export interface SelectionBlockState {
  multiBlock: boolean
  block: TopLevelNormalBlock | null
}

export interface BlockCursorTargetInput {
  lockedPos?: number | null
  hoveredPos?: number | null
  selection?: { from: number; to: number } | null
}

export interface BlockConversionState {
  current: NormalBlockType
  available: boolean
  reason: string | null
}

export interface BlockConversionPlan {
  allowed: boolean
  noop: boolean
  node: PMNode | null
  reason: string | null
}

export interface MenuRect {
  top: number
  left: number
  width: number
  height: number
}

export interface MenuPlacementInput {
  capsule: MenuRect
  block: MenuRect
  menuWidth: number
  menuHeight: number
  viewport: { top: number; left: number; right: number; bottom: number }
  edgePadding?: number
  gap?: number
}

export interface MenuPlacement {
  top: number
  left: number
  placement: 'below-capsule' | 'below-block' | 'above-block' | 'above-capsule' | 'fallback'
}

export function normalBlockType(node: PMNode | null | undefined): NormalBlockType | null {
  if (!node) return null
  const name = node.type.name
  if (name === 'paragraph' || name === 'bulletList' || name === 'orderedList' ||
    name === 'taskList' || name === 'blockquote') return name
  if (name === 'heading') {
    const level = Number(node.attrs.level)
    if (level === 1 || level === 2 || level === 3) return `heading${level}` as NormalBlockType
  }
  return null
}

export function isNormalBlockNode(node: PMNode | null | undefined): boolean {
  return normalBlockType(node) != null
}

/**
 * Whether a normal block contains anything visible to the user (F-17 / PRD 7.3).
 * Structure such as list items, quotes, bullets, task checkboxes and hard breaks does
 * not count on its own; non-whitespace text, images and mentions do, recursively.
 */
export function blockHasContent(node: PMNode | null | undefined): boolean {
  if (!node) return false
  if (node.isText) return /\S/u.test(node.text ?? '')
  if (VISIBLE_INLINE_NODE_TYPES.has(node.type.name)) return true
  for (let index = 0; index < node.childCount; index++) {
    if (blockHasContent(node.child(index))) return true
  }
  return false
}

export function isSpecialBlockNode(node: PMNode | null | undefined): boolean {
  return !!node && SPECIAL_BLOCK_TYPES.has(node.type.name)
}

export function blockTypeLabel(type: NormalBlockType): string {
  return NORMAL_BLOCK_TARGETS.find((item) => item.type === type)?.label ?? '内容块'
}

function topLevelBlockAt(doc: PMNode, position: number): TopLevelBlock | null {
  let offset = 0
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index)
    if (offset === position) return { index, pos: offset, node }
    offset += node.nodeSize
  }
  return null
}

export function normalBlockAtPosition(doc: PMNode, position: number): TopLevelNormalBlock | null {
  if (!Number.isInteger(position) || position < 0) return null
  const block = topLevelBlockAt(doc, position)
  if (!block) return null
  const type = normalBlockType(block.node)
  return type ? { ...block, type } : null
}

function topLevelIndexAtResolvedPosition(doc: PMNode, position: number): number | null {
  const safe = Math.max(0, Math.min(position, doc.content.size))
  const resolved = doc.resolve(safe)
  if (resolved.depth < 1) return null
  try {
    return resolved.index(0)
  } catch {
    return null
  }
}

function topLevelBlockByIndex(doc: PMNode, index: number): TopLevelBlock | null {
  if (index < 0 || index >= doc.childCount) return null
  let offset = 0
  for (let current = 0; current < index; current++) offset += doc.child(current).nodeSize
  return { index, pos: offset, node: doc.child(index) }
}

function normalizeRange(doc: PMNode, from: number, to: number): { from: number; to: number } {
  const size = doc.content.size
  const start = Math.max(0, Math.min(from, size))
  const end = Math.max(start, Math.min(to, size))
  return { from: start, to: end }
}

/**
 * Classifies a ProseMirror selection by top-level block. A whole list or blockquote is a
 * single top-level block even when the selection covers several nested children.
 */
export function selectionBlockState(doc: PMNode, from: number, to: number): SelectionBlockState {
  const range = normalizeRange(doc, from, to)
  if (range.from === range.to) {
    const index = topLevelIndexAtResolvedPosition(doc, range.from)
    const block = index == null ? null : topLevelBlockByIndex(doc, index)
    const type = normalBlockType(block?.node)
    return { multiBlock: false, block: block && type ? { ...block, type } : null }
  }

  // Compare by top-level node geometry. This also covers AllSelection (0..content.size),
  // NodeSelection ranges, and selections that begin or end exactly on a block boundary.
  let firstIndex: number | null = null
  let lastIndex: number | null = null
  let offset = 0
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index)
    if (range.from < offset + node.nodeSize && range.to > offset) {
      firstIndex ??= index
      lastIndex = index
    }
    offset += node.nodeSize
  }
  if (firstIndex != null && lastIndex != null) {
    if (firstIndex !== lastIndex) return { multiBlock: true, block: null }
    const block = topLevelBlockByIndex(doc, firstIndex)
    const type = normalBlockType(block?.node)
    return { multiBlock: false, block: block && type ? { ...block, type } : null }
  }
  return { multiBlock: false, block: null }
}

/**
 * Applies the PRD's fixed priority: a menu/drag lock beats hover, hover beats the caret,
 * and any selection spanning top-level blocks suppresses every generic hint.
 */
export function resolveBlockCursorTarget(
  doc: PMNode,
  input: BlockCursorTargetInput,
): TopLevelNormalBlock | null {
  const selection = input.selection
    ? selectionBlockState(doc, input.selection.from, input.selection.to)
    : null
  if (selection?.multiBlock) return null

  if (input.lockedPos != null) {
    const locked = normalBlockAtPosition(doc, input.lockedPos)
    if (locked) return locked
  }
  if (input.hoveredPos != null) {
    const hovered = normalBlockAtPosition(doc, input.hoveredPos)
    if (hovered) return hovered
  }
  return selection?.block ?? null
}

/** Inline content of a single-paragraph block (paragraph/heading/single-item list/quote). */
export function singleParagraphContent(node: PMNode): Fragment | null {
  if (node.type.name === 'paragraph' || node.type.name === 'heading') return node.content
  if (node.type.name === 'blockquote') {
    if (node.childCount !== 1) return null
    const paragraph = node.firstChild
    return paragraph?.type.name === 'paragraph' ? paragraph.content : null
  }
  if (node.type.name === 'bulletList' || node.type.name === 'orderedList' ||
    node.type.name === 'taskList') {
    if (node.childCount !== 1) return null
    const item = node.firstChild
    if (!item || item.childCount !== 1) return null
    const expectedItem = node.type.name === 'taskList' ? 'taskItem' : 'listItem'
    if (item.type.name !== expectedItem) return null
    const paragraph = item.firstChild
    return paragraph?.type.name === 'paragraph' ? paragraph.content : null
  }
  return null
}

export function blockConversionState(node: PMNode): BlockConversionState | null {
  const current = normalBlockType(node)
  if (!current) return null
  const available = singleParagraphContent(node) != null
  return {
    current,
    available,
    reason: available ? null : BLOCK_CONVERSION_UNAVAILABLE_REASON,
  }
}

function createTargetNode(
  schema: Schema,
  inline: Fragment,
  target: NormalBlockType,
): PMNode | null {
  const paragraph = schema.nodes.paragraph
  if (!paragraph) return null
  const paragraphNode = paragraph.create(null, inline)
  if (target === 'paragraph') return paragraphNode

  if (target === 'heading1' || target === 'heading2' || target === 'heading3') {
    const heading = schema.nodes.heading
    if (!heading) return null
    return heading.create({ level: Number(target.slice(-1)) }, inline)
  }

  if (target === 'blockquote') {
    const blockquote = schema.nodes.blockquote
    return blockquote ? blockquote.create(null, [paragraphNode]) : null
  }

  if (target === 'bulletList' || target === 'orderedList') {
    const list = schema.nodes[target]
    const listItem = schema.nodes.listItem
    if (!list || !listItem) return null
    const item = listItem.create(null, [paragraphNode])
    return list.create(null, [item])
  }

  const taskList = schema.nodes.taskList
  const taskItem = schema.nodes.taskItem
  if (!taskList || !taskItem) return null
  const item = taskItem.create({ checked: false }, [paragraphNode])
  return taskList.create(null, [item])
}

export function planBlockConversion(node: PMNode, target: NormalBlockType): BlockConversionPlan {
  const state = blockConversionState(node)
  if (!state) {
    return { allowed: false, noop: false, node: null, reason: '当前内容块不支持转换' }
  }
  if (!state.available) {
    return { allowed: false, noop: false, node: null, reason: state.reason }
  }
  if (state.current === target) {
    return { allowed: true, noop: true, node: null, reason: null }
  }
  const inline = singleParagraphContent(node)
  if (!inline) {
    return { allowed: false, noop: false, node: null, reason: BLOCK_CONVERSION_UNAVAILABLE_REASON }
  }
  const next = createTargetNode(node.type.schema, inline, target)
  return {
    allowed: next != null,
    noop: false,
    node: next,
    reason: next ? null : '无法转换为目标块类型',
  }
}

function firstTextblockContentPosition(node: PMNode, position: number): number | null {
  if (node.isTextblock) return position + 1
  if (node.childCount === 0) return null
  return firstTextblockContentPosition(node.firstChild!, position + 1)
}

function lastTextblockContentEnd(node: PMNode, position: number): number | null {
  if (node.isTextblock) return position + node.nodeSize - 1
  if (node.childCount === 0) return null
  let childPos = position + 1
  for (let index = 0; index < node.childCount - 1; index++) {
    childPos += node.child(index).nodeSize
  }
  return lastTextblockContentEnd(node.child(node.childCount - 1), childPos)
}

function topLevelBlockOffset(doc: PMNode, index: number): number {
  let offset = 0
  for (let current = 0; current < index; current++) offset += doc.child(current).nodeSize
  return offset
}

function isTopLevelBoundary(doc: PMNode, position: number): boolean {
  if (position === 0) return true
  let offset = 0
  for (let index = 0; index < doc.childCount; index++) {
    offset += doc.child(index).nodeSize
    if (offset === position) return true
  }
  return false
}

function isTopLevelStart(doc: PMNode, position: number): boolean {
  if (position === 0 && doc.childCount > 0) return true
  let offset = 0
  for (let index = 0; index < doc.childCount; index++) {
    if (offset === position) return true
    offset += doc.child(index).nodeSize
  }
  return false
}

/**
 * Replaces one top-level normal block with a converted node. Selection stays at the
 * start of the converted block and the transaction is explicitly closed as one history
 * step.
 */
export function convertBlockTransaction(
  state: EditorState,
  position: number,
  target: NormalBlockType,
): Transaction | null {
  const block = normalBlockAtPosition(state.doc, position)
  if (!block) return null
  const plan = planBlockConversion(block.node, target)
  if (!plan.allowed || plan.noop || !plan.node) return null
  const transaction = state.tr.replaceWith(block.pos, block.pos + block.node.nodeSize, plan.node)
  const focus = firstTextblockContentPosition(plan.node, block.pos)
  if (focus != null) transaction.setSelection(TextSelection.create(transaction.doc, focus))
  closeHistory(transaction)
  return transaction
}

/**
 * Deletes one top-level normal block. A document whose only block is deleted keeps one
 * empty paragraph, all in the same transaction so undo/redo is one step.
 */
export function deleteBlockTransaction(state: EditorState, position: number): Transaction | null {
  const block = normalBlockAtPosition(state.doc, position)
  if (!block) return null
  const doc = state.doc
  if (doc.childCount === 1) {
    const paragraph = doc.type.schema.nodes.paragraph
    if (!paragraph) return null
    const transaction = state.tr.replaceWith(0, doc.content.size, paragraph.create())
    transaction.setSelection(TextSelection.create(transaction.doc, 1))
    closeHistory(transaction)
    return transaction
  }

  const transaction = state.tr.delete(block.pos, block.pos + block.node.nodeSize)
  const nextDoc = transaction.doc
  const hasNext = block.index < nextDoc.childCount
  const targetIndex = hasNext ? block.index : nextDoc.childCount - 1
  const target = nextDoc.child(targetIndex)
  const targetPos = topLevelBlockOffset(nextDoc, targetIndex)
  const focus = hasNext
    ? firstTextblockContentPosition(target, targetPos)
    : lastTextblockContentEnd(target, targetPos)
  if (focus != null) {
    transaction.setSelection(TextSelection.create(nextDoc, focus))
  } else {
    const near = Math.min(block.pos, nextDoc.content.size)
    transaction.setSelection(TextSelection.near(nextDoc.resolve(near), hasNext ? 1 : -1))
  }
  closeHistory(transaction)
  return transaction
}

/**
 * Moves a top-level normal block to another top-level boundary. `insert` is the position
 * in the document after the source block has been removed, matching the existing drop
 * target convention (`blockDropTarget`).
 */
export function moveTopLevelBlockTransaction(
  state: EditorState,
  from: number,
  to: number,
  insert: number,
): Transaction | null {
  const block = normalBlockAtPosition(state.doc, from)
  if (!block || to !== from + block.node.nodeSize || insert === from) return null
  const transaction = state.tr.delete(from, to)
  if (!isTopLevelBoundary(transaction.doc, insert)) return null
  transaction.insert(insert, block.node)
  closeHistory(transaction)
  return transaction
}

/**
 * Keeps a menu target attached to the same block while a transaction arrives. Content
 * edits and wrapper changes keep the target; deleting or moving it out of the root
 * returns `null` so the old menu is closed instead of acting on the next block.
 */
export function mapBlockCursorTargetThroughTransaction(
  transaction: Transaction,
  position: number,
): number | null {
  const before = normalBlockAtPosition(transaction.before, position)
  if (!before) return null
  if (!transaction.docChanged) return position

  let start = before.pos
  let end = before.pos + before.node.nodeSize
  for (let index = 0; index < transaction.steps.length; index++) {
    const step = transaction.steps[index]
    const docAfter = index + 1 < transaction.docs.length
      ? transaction.docs[index + 1]
      : transaction.doc
    const map = step.getMap()

    if (step instanceof ReplaceStep) {
      const from = step.from
      const to = step.to
      if (from >= start + 1 && to <= end - 1) {
        start = map.map(start, 1)
        end = map.map(end, -1)
        continue
      }
      if (from <= start && to >= end) {
        if (step.slice.size === 0) return null
        if (from === start && to === end && step.slice.content.childCount === 1) {
          const inserted = step.slice.content.firstChild
          if (inserted && isNormalBlockNode(inserted)) {
            start = from
            end = from + inserted.nodeSize
            continue
          }
        }
        return null
      }
      if (from < end && to > start) return null
      start = map.map(start, 1)
      end = map.map(end, -1)
      if (end <= start) return null
      continue
    }

    if (step instanceof ReplaceAroundStep) {
      const mappedStart = map.map(start, 1)
      const mappedNode = docAfter.nodeAt(mappedStart)
      if (!mappedNode || !isNormalBlockNode(mappedNode) || !isTopLevelStart(docAfter, mappedStart)) {
        return null
      }
      start = mappedStart
      end = mappedStart + mappedNode.nodeSize
      continue
    }

    start = map.map(start, 1)
    end = map.map(end, -1)
    if (end <= start) return null
  }

  const finalNode = transaction.doc.nodeAt(start)
  if (!finalNode || !isNormalBlockNode(finalNode) || !isTopLevelStart(transaction.doc, start)) {
    return null
  }
  return start
}

export function blockClipboardText(node: PMNode): string {
  return node.textBetween(0, node.content.size, '\n', '\n')
}

function intersects(a: MenuRect, b: MenuRect): boolean {
  return a.left < b.left + b.width &&
    a.left + a.width > b.left &&
    a.top < b.top + b.height &&
    a.top + a.height > b.top
}

/**
 * Places the generic block menu without covering the active block or its capsule. It
 * prefers the space under the capsule/block, flips upward when needed, and always clamps
 * inside the visible article viewport.
 */
export function placeBlockCursorMenu(input: MenuPlacementInput): MenuPlacement {
  const edge = Math.max(0, input.edgePadding ?? 8)
  const gap = Math.max(0, input.gap ?? 6)
  const { capsule, block, menuWidth, menuHeight, viewport } = input
  const minLeft = viewport.left + edge
  const maxLeft = Math.max(minLeft, viewport.right - edge - menuWidth)
  const clampLeft = (left: number) => Math.max(minLeft, Math.min(maxLeft, left))
  const fitsVertical = (top: number) =>
    top >= viewport.top + edge && top + menuHeight <= viewport.bottom - edge

  const valid = (top: number, left: number): boolean => {
    if (!fitsVertical(top) || left < minLeft || left + menuWidth > viewport.right - edge) return false
    const rect = { top, left, width: menuWidth, height: menuHeight }
    return !intersects(rect, block) && !intersects(rect, capsule)
  }

  // Directly below the capsule, to the left of the active block when the gutter has room.
  const besideBlockLeft = Math.min(capsule.left, block.left - gap - menuWidth)
  const belowCapsuleTop = capsule.top + capsule.height + gap
  if (valid(belowCapsuleTop, besideBlockLeft)) {
    return { top: belowCapsuleTop, left: besideBlockLeft, placement: 'below-capsule' }
  }

  // Below the whole block, aligned with the capsule and shifted into the viewport.
  const belowBlockTop = block.top + block.height + gap
  const belowBlockLeft = clampLeft(capsule.left)
  if (valid(belowBlockTop, belowBlockLeft)) {
    return { top: belowBlockTop, left: belowBlockLeft, placement: 'below-block' }
  }

  // Flip above the block when the viewport bottom is too close.
  const aboveBlockTop = block.top - gap - menuHeight
  if (valid(aboveBlockTop, belowBlockLeft)) {
    return { top: aboveBlockTop, left: belowBlockLeft, placement: 'above-block' }
  }

  const aboveCapsuleTop = capsule.top - gap - menuHeight
  if (valid(aboveCapsuleTop, besideBlockLeft)) {
    return { top: aboveCapsuleTop, left: besideBlockLeft, placement: 'above-capsule' }
  }

  const fallbackTop = Math.max(
    viewport.top + edge,
    Math.min(viewport.bottom - edge - menuHeight, belowBlockTop),
  )
  return { top: fallbackTop, left: belowBlockLeft, placement: 'fallback' }
}
