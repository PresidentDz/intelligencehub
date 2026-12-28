/**
 * Inline formatting rules that also work for a ProseMirror `CellSelection`
 * (PRD table-text-editing-feishu-parity AC-3/AC-4).
 *
 * A CellSelection has no text range of its own, so the editor's built-in
 * `toggleBold()` / `setMark()` commands do nothing. These helpers expand the
 * selected cells into their content ranges and apply one transaction, which is
 * exactly one undo step.
 */
import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import { closeHistory } from '@tiptap/pm/history'

export interface TextMarkRange {
  from: number
  to: number
}

export interface TextMarkSummary {
  /** Shared value for value marks (e.g. text color); null if mixed or unset. */
  value: string | null
  /** True when the selected text contains more than one value state. */
  mixed: boolean
  /** True when every selected text node carries the mark. */
  active: boolean
  hasText: boolean
}

/** Content ranges covered by the current selection (all selected cells for CellSelection). */
export function textRangesForSelection(state: EditorState): TextMarkRange[] {
  const selection = state.selection
  if (selection instanceof CellSelection) {
    const ranges: TextMarkRange[] = []
    selection.forEachCell((node, pos) => {
      const from = pos + 1
      const to = pos + node.nodeSize - 1
      if (to > from) ranges.push({ from, to })
    })
    return ranges
  }
  if (selection.empty) return []
  return [{ from: selection.from, to: selection.to }]
}

function markValue(mark: { attrs?: Record<string, unknown> } | undefined): string | null {
  if (!mark) return null
  const value = mark.attrs?.value
  return typeof value === 'string' && value ? value : null
}

/**
 * Summarises one mark over all selected text. Boolean marks (bold, italic…)
 * ignore values; value marks report the shared palette token and whether the
 * selection is mixed (some text differs or has no mark).
 */
export function summarizeMarkInSelection(
  state: EditorState,
  markName: string,
): TextMarkSummary {
  const ranges = textRangesForSelection(state)
  let textNodes = 0
  let markedNodes = 0
  const values = new Set<string | null>()
  for (const range of ranges) {
    state.doc.nodesBetween(range.from, range.to, (node) => {
      if (!node.isText) return
      textNodes += 1
      const mark = node.marks.find((candidate) => candidate.type.name === markName)
      if (mark) markedNodes += 1
      values.add(markValue(mark))
    })
  }
  if (textNodes === 0) return { value: null, mixed: false, active: false, hasText: false }
  const valueEntries = [...values]
  const isValueMark = valueEntries.some((entry) => entry !== null)
  const onlyValue = isValueMark && valueEntries.length === 1 ? valueEntries[0] : null
  return {
    value: onlyValue,
    mixed: isValueMark ? values.size > 1 : markedNodes > 0 && markedNodes < textNodes,
    active: markedNodes === textNodes,
    hasText: true,
  }
}

function rangesOverlapNode(state: EditorState, ranges: TextMarkRange[]): boolean {
  return ranges.some((range) => {
    let found = false
    state.doc.nodesBetween(range.from, range.to, (node) => {
      if (node.isText) found = true
    })
    return found
  })
}

/**
 * Toggles a boolean mark over every selected cell in one transaction. If all
 * selected text already has the mark it is removed; otherwise it is added so
 * mixed cells become uniform.
 */
export function toggleMarkInSelection(state: EditorState, markName: string): Transaction | null {
  const markType = state.schema.marks[markName]
  if (!markType) return null
  const ranges = textRangesForSelection(state)
  if (!ranges.length || !rangesOverlapNode(state, ranges)) return null
  const summary = summarizeMarkInSelection(state, markName)
  const add = !summary.active
  const transaction = state.tr
  for (const range of ranges) {
    if (add) transaction.addMark(range.from, range.to, markType.create())
    else transaction.removeMark(range.from, range.to, markType)
  }
  if (!transaction.docChanged) return null
  closeHistory(transaction)
  return transaction
}

/**
 * Replaces a value mark (text colour / highlight) across all selected text in
 * one transaction. `value == null` clears the mark.
 */
export function setMarkValueInSelection(
  state: EditorState,
  markName: string,
  value: string | null,
): Transaction | null {
  const markType = state.schema.marks[markName]
  if (!markType) return null
  const ranges = textRangesForSelection(state)
  if (!ranges.length || !rangesOverlapNode(state, ranges)) return null
  const transaction = state.tr
  for (const range of ranges) transaction.removeMark(range.from, range.to, markType)
  if (value != null) {
    for (const range of ranges) {
      transaction.addMark(range.from, range.to, markType.create({ value }))
    }
  }
  if (!transaction.docChanged) return null
  closeHistory(transaction)
  return transaction
}

/** Removes several marks (e.g. text colour + highlight) in a single undo step. */
export function clearMarksInSelection(
  state: EditorState,
  markNames: readonly string[],
): Transaction | null {
  const markTypes = markNames
    .map((name) => state.schema.marks[name])
    .filter((type): type is NonNullable<typeof type> => Boolean(type))
  if (!markTypes.length) return null
  const ranges = textRangesForSelection(state)
  if (!ranges.length || !rangesOverlapNode(state, ranges)) return null
  const transaction = state.tr
  for (const range of ranges) {
    for (const markType of markTypes) transaction.removeMark(range.from, range.to, markType)
  }
  if (!transaction.docChanged) return null
  closeHistory(transaction)
  return transaction
}

/** True when a cell contains at least one text node carrying `markName`. */
export function cellHasMark(node: PMNode, markName: string): boolean {
  let found = false
  node.descendants((child) => {
    if (found) return false
    if (child.isText && child.marks.some((mark) => mark.type.name === markName)) found = true
    return !found
  })
  return found
}
