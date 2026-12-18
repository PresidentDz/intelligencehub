/**
 * Search and replace of the board (PRD F-11, AC-11).
 *
 * Pure helpers: match the board objects whose text (or connector label) contains the query
 * as a case-insensitive literal substring, list the preview segments with the match marked,
 * and compute the new text of a replace / replace-all. The editor turns the changes into
 * `updateText` / `updateData` ops so one action is one undo step.
 */
import { connectorLabelText, MAX_TEXT_LENGTH, type BoardNode } from './boardModel'

export type SearchField = 'text' | 'label'

export interface SearchMatch {
  localId: string
  nodeType: BoardNode['type']
  subtype: string
  field: SearchField
  /** The whole text the match is in (object text or connector label). */
  text: string
  /** Offset of the match in `text` (UTF-16 code units, as JS string indexing). */
  start: number
  /** Length of the matched substring (the query's length). */
  length: number
}

export interface SearchSegment {
  text: string
  match: boolean
}

/** A world-space frame of one search hit, drawn on the canvas (red current / yellow other). */
export interface SearchHighlight {
  x: number
  y: number
  width: number
  height: number
  current: boolean
}

/** The text fields of a node that the search covers (PRD A-18). */
export function searchableFields(node: BoardNode): { field: SearchField; text: string }[] {
  if (node.type === 'shape' || node.type === 'text' || node.type === 'sticky') {
    return typeof node.text === 'string' && node.text.length ? [{ field: 'text', text: node.text }] : []
  }
  if (node.type === 'connector') {
    const label = connectorLabelText(node)
    return label.length ? [{ field: 'label', text: label }] : []
  }
  return []
}

/**
 * Every object whose text or connector label contains `query` (case-insensitive literal
 * substring; spaces count literally). One match per object, in the order of `nodes`.
 */
export function searchBoardNodes(nodes: readonly BoardNode[], query: string): SearchMatch[] {
  if (!query) return []
  const needle = query.toLowerCase()
  const length = query.length
  const matches: SearchMatch[] = []
  for (const node of nodes) {
    for (const { field, text } of searchableFields(node)) {
      const start = text.toLowerCase().indexOf(needle)
      if (start < 0) continue
      matches.push({
        localId: node.localId,
        nodeType: node.type,
        subtype: node.subtype,
        field,
        text,
        start,
        length,
      })
      break
    }
  }
  return matches
}

/** Splits `text` into literal segments, marking every case-insensitive occurrence of `query`. */
export function searchSegments(text: string, query: string): SearchSegment[] {
  if (!query || !text) return [{ text, match: false }]
  const needle = query.toLowerCase()
  const lower = text.toLowerCase()
  const segments: SearchSegment[] = []
  let from = 0
  while (from <= text.length) {
    const at = lower.indexOf(needle, from)
    if (at < 0) {
      if (from < text.length) segments.push({ text: text.slice(from), match: false })
      break
    }
    if (at > from) segments.push({ text: text.slice(from, at), match: false })
    segments.push({ text: text.slice(at, at + query.length), match: true })
    from = at + query.length
    if (query.length === 0) break
  }
  return segments.length ? segments : [{ text, match: false }]
}

/** Replaces every case-insensitive occurrence of `query` in `text` with `replacement`. */
export function replaceAllOccurrences(text: string, query: string, replacement: string): string {
  if (!query) return text
  const needle = query.toLowerCase()
  const lower = text.toLowerCase()
  let out = ''
  let from = 0
  while (from <= text.length) {
    const at = lower.indexOf(needle, from)
    if (at < 0) {
      out += text.slice(from)
      break
    }
    out += text.slice(from, at) + replacement
    from = at + query.length
  }
  return out
}

/** Replaces one match (at `start`, `length`) in `text` with `replacement`. */
export function replaceOccurrence(text: string, start: number, length: number, replacement: string): string {
  if (start < 0 || start > text.length) return text
  return text.slice(0, start) + replacement + text.slice(Math.min(text.length, start + length))
}

/** The text of a match with the replacement applied to its one occurrence. */
export function replaceCurrentMatch(match: SearchMatch, replacement: string): string {
  return replaceOccurrence(match.text, match.start, match.length, replacement)
}

/** The text of a match with every occurrence of `query` replaced. */
export function replaceAllMatches(text: string, query: string, replacement: string): string {
  return replaceAllOccurrences(text, query, replacement)
}

/** PRD F-11: a replacement that makes the text longer than 1,500 characters is refused. */
export function replacementWithinLimit(text: string): boolean {
  return text.length <= MAX_TEXT_LENGTH
}

/** The count text of the search box: `n/m` or 「0 个结果」; empty while the query is empty. */
export function searchCountLabel(total: number, index: number, query: string): string {
  if (!query) return ''
  if (total === 0) return '0 个结果'
  const current = Math.min(Math.max(index + 1, 1), total)
  return `${current}/${total}`
}
