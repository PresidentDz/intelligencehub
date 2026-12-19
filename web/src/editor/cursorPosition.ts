import { NodeSelection, type Selection } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'

/**
 * Collaborative cursor positions travel as a top-level block index plus a character offset.
 *
 * A plain text offset cannot tell apart positions that have no characters between them: the end
 * of one table cell and the start of the next empty cell both follow the same number of visible
 * characters, so the remote caret lands in the previous cell. Counting one virtual character for
 * every block-level element gives each structural boundary its own offset (tables, cells, empty
 * paragraphs) while keeping the wire format unchanged.
 *
 * Both sides derive offsets from the rendered ProseMirror DOM, which is identical for every
 * client, so inline decorations and node views cannot skew the count.
 */

const STRUCTURE_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'HR',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH',
  'FIGURE', 'FIGCAPTION',
])

export interface DomPoint {
  node: Node
  offset: number
}

export interface CursorSelectionPoints {
  head: number
  anchor: number | null
}

/**
 * Maps a ProseMirror selection to the two positions carried by presence.
 *
 * NodeSelection spans from before an atom node to after it, but an atom has no text range to
 * highlight. Reporting its `to` position as the moving caret makes the following block look
 * selected, so atom selections collapse to their start and never become cross-block ranges.
 */
export function cursorSelectionPoints(selection: Selection): CursorSelectionPoints {
  if (selection instanceof NodeSelection) return { head: selection.from, anchor: null }
  if (selection instanceof CellSelection) {
    const head = selection.$headCell.pos
    const anchor = selection.$anchorCell.pos
    return { head, anchor: anchor === head ? null : anchor }
  }
  return {
    head: selection.head,
    anchor: selection.empty ? null : selection.anchor,
  }
}

/** Whether a rendered top-level block is an atom and has no native text caret. */
export function isAtomicBlockElement(element: Element): boolean {
  return element.matches('[data-type="board"], img, hr, iframe, video, audio, object, embed')
}

function isStructure(node: Node): boolean {
  return node.nodeType === Node.ELEMENT_NODE && STRUCTURE_TAGS.has((node as Element).tagName)
}

/** Flattened length of a node: text length plus one character per structural element. */
export function flatSize(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.length
  if (node.nodeType !== Node.ELEMENT_NODE) return 0
  let size = isStructure(node) ? 1 : 0
  for (let child = node.firstChild; child; child = child.nextSibling) size += flatSize(child)
  return size
}

function precedingSize(element: Element, count: number): number {
  let size = 0
  let child = element.firstChild
  for (let index = 0; index < count && child; index++, child = child.nextSibling) {
    size += flatSize(child)
  }
  return size
}

/** Flattened offset of a DOM point measured from the start of {@code root}. */
export function flatOffsetWithin(root: Element, point: DomPoint): number | null {
  const found = offsetInNode(root, point)
  return found
}

function offsetInNode(node: Node, point: DomPoint): number | null {
  if (point.node === node) {
    if (node.nodeType === Node.TEXT_NODE) {
      return Math.min(Math.max(point.offset, 0), (node as Text).data.length)
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null
    const element = node as Element
    return (isStructure(element) ? 1 : 0) + precedingSize(element, point.offset)
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const element = node as Element
  let size = isStructure(element) ? 1 : 0
  for (let child = element.firstChild; child; child = child.nextSibling) {
    const inner = offsetInNode(child, point)
    if (inner != null) return size + inner
    size += flatSize(child)
  }
  return null
}

/** The DOM point at a flattened offset inside {@code root}. */
export function flatPointAt(root: Element, offset: number): DomPoint | null {
  // Positions can arrive before the matching content (presence vs. collab steps); clamp rather
  // than dropping the caret so it stays on the block instead of jumping to its top-left corner.
  const target = Math.min(Math.max(0, offset), flatSize(root))
  if (target === 0) return { node: root, offset: 0 }
  return resolvePoint(root, 0, target)
}

function resolvePoint(node: Node, base: number, target: number): DomPoint | null {
  if (node.nodeType === Node.TEXT_NODE) {
    const length = (node as Text).data.length
    return target >= base && target <= base + length ? { node, offset: target - base } : null
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const element = node as Element
  let cursor = base
  if (isStructure(element)) {
    cursor += 1
    // The gap before the element belongs to its parent; the first gap inside it is after
    // the synthetic character, i.e. before the first child.
    if (target === cursor) return { node: element, offset: 0 }
    if (target < cursor) return null
  }
  for (let index = 0; index < element.childNodes.length; index++) {
    if (target === cursor) return { node: element, offset: index }
    const child = element.childNodes[index]
    const size = flatSize(child)
    // The end of a child's flattened span is the end of its content, not the gap before the
    // next sibling: an offset at a table cell's end must resolve inside that cell.
    if (target <= cursor + size) {
      const inner = resolvePoint(child, cursor, target)
      if (inner) return inner
    }
    cursor += size
  }
  if (target === cursor) return { node: element, offset: element.childNodes.length }
  return null
}
