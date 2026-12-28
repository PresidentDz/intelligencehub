import { Heading } from '@tiptap/extension-heading'
import { Paragraph } from '@tiptap/extension-paragraph'
import { closeHistory } from '@tiptap/pm/history'
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'

/**
 * Flat block indentation for top-level paragraphs and headings (Feishu parity).
 *
 * Indentation is stored as an integer `data-indent` attribute (1..BLOCK_INDENT_MAX) on the
 * block itself rather than as nested containers or tab characters. The editor schema, the
 * stored HTML, version history, OT steps and the PDF DOM all keep the same attribute.
 */

/** Visual indent per level (px), shared by editing, reading and PDF export. */
export const BLOCK_INDENT_STEP_PX = 25
/** Maximum indentation levels; JavaScript and HtmlSanitizer must agree. */
export const BLOCK_INDENT_MAX = 6

export type BlockIndentDirection = 'in' | 'out'

export interface BlockIndentOptions {
  /** Override for tests; defaults to BLOCK_INDENT_MAX. */
  max?: number
}

export interface BlockIndentTarget {
  pos: number
  nodeSize: number
  node: PMNode
  type: 'paragraph' | 'heading'
  level: number | null
  indent: number
  nextIndent: number
}

export interface BlockIndentPlan {
  /** The selection covers at least one top-level paragraph/heading. */
  handled: boolean
  /** At least one target's indentation actually changes. */
  changed: boolean
  direction: BlockIndentDirection
  targets: BlockIndentTarget[]
}

export interface BlockIndentResult {
  handled: boolean
  changed: boolean
  transaction: Transaction | null
}

function effectiveMax(max: number | undefined): number {
  if (max == null || !Number.isFinite(max)) return BLOCK_INDENT_MAX
  return Math.max(0, Math.min(BLOCK_INDENT_MAX, Math.floor(max)))
}

/**
 * Parses a stored `data-indent` HTML attribute. Only canonical integers inside 1..MAX are
 * accepted; empty, zero, negative, decimal, out-of-range and malformed values are ignored.
 */
export function parseBlockIndentAttribute(value: string | null | undefined): number | null {
  if (value == null) return null
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= BLOCK_INDENT_MAX ? parsed : null
}

/** Normalizes an in-memory node attribute value to an integer in 0..MAX. */
export function blockIndentValue(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= BLOCK_INDENT_MAX ? value : 0
  }
  if (typeof value === 'string') return parseBlockIndentAttribute(value) ?? 0
  return 0
}

/**
 * Tiptap attribute shared by paragraph and heading. `renderHTML` omits `data-indent` when
 * the value is absent, zero or invalid, so unindented blocks keep their historical HTML.
 */
export const blockIndentAttribute = {
  default: null,
  parseHTML: (element: HTMLElement) => parseBlockIndentAttribute(element.getAttribute('data-indent')),
  renderHTML: (attributes: Record<string, unknown>) => {
    const indent = blockIndentValue(attributes.indent)
    return indent > 0 ? { 'data-indent': String(indent) } : {}
  },
}

/** Paragraph node with the flat `indent` attribute. */
export const IndentParagraph = Paragraph.extend({
  addAttributes() {
    return { ...this.parent?.(), indent: blockIndentAttribute }
  },
})

/** Heading node with the flat `indent` attribute. Editor headings remain H1-H3. */
export const IndentHeading = Heading.extend({
  addAttributes() {
    return { ...this.parent?.(), indent: blockIndentAttribute }
  },
})

function isIndentTarget(node: PMNode | null | undefined): node is PMNode {
  if (!node) return false
  if (node.type.name === 'paragraph') return true
  if (node.type.name === 'heading') {
    const level = Number(node.attrs.level)
    return Number.isInteger(level) && level >= 1 && level <= 3
  }
  return false
}

/**
 * Plans Tab/Shift+Tab for the top-level blocks touched by `[from, to]`.
 *
 * Only direct children of the document that are paragraphs or H1-H3 headings are targets.
 * Lists, blockquotes, code blocks, tables, images and boards inside the selection are left
 * untouched; a selection with no target at all returns `handled: false` so the existing
 * table/list/code keyboard paths continue to run. A target at 0/max is still `handled` so
 * the key is consumed and never inserts a tab or moves focus.
 */
export function planBlockIndent(
  doc: PMNode,
  from: number,
  to: number,
  direction: BlockIndentDirection,
  options: BlockIndentOptions = {},
): BlockIndentPlan {
  const max = effectiveMax(options.max)
  const delta = direction === 'in' ? 1 : -1
  const start = Math.max(0, Math.min(from, to, doc.content.size))
  const end = Math.max(0, Math.min(Math.max(from, to), doc.content.size))
  const targets: BlockIndentTarget[] = []

  doc.forEach((node, offset) => {
    const blockStart = offset
    const blockEnd = offset + node.nodeSize
    const intersects = start === end
      ? start > blockStart && start < blockEnd
      : start < blockEnd && end > blockStart
    if (!intersects || !isIndentTarget(node)) return
    const indent = blockIndentValue(node.attrs.indent)
    const nextIndent = Math.max(0, Math.min(max, indent + delta))
    targets.push({
      pos: offset,
      nodeSize: node.nodeSize,
      node,
      type: node.type.name === 'heading' ? 'heading' : 'paragraph',
      level: node.type.name === 'heading' ? Number(node.attrs.level) : null,
      indent,
      nextIndent,
    })
  })

  return {
    handled: targets.length > 0,
    changed: targets.some((target) => target.nextIndent !== target.indent),
    direction,
    targets,
  }
}

/**
 * Applies one Tab/Shift+Tab command as a single transaction and one undo group.
 * Returns `handled: false` when the selection has no eligible top-level block.
 */
export function applyBlockIndent(
  state: EditorState,
  direction: BlockIndentDirection,
  options: BlockIndentOptions = {},
): BlockIndentResult {
  const plan = planBlockIndent(state.doc, state.selection.from, state.selection.to, direction, options)
  if (!plan.handled || !plan.changed) {
    return { handled: plan.handled, changed: false, transaction: null }
  }
  const transaction = state.tr
  for (const target of plan.targets) {
    if (target.nextIndent === target.indent) continue
    transaction.setNodeMarkup(target.pos, undefined, {
      ...target.node.attrs,
      indent: target.nextIndent,
    })
  }
  closeHistory(transaction)
  return { handled: true, changed: true, transaction }
}
