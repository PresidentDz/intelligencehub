import { generateHTML, generateJSON, type JSONContent } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import { schemaExtensions } from '../editor/schema'
import {
  isHeaderCell,
  layoutTableRows,
  rowsFromTableNode,
  tableSerialPlan,
} from '../editor/tableModel'

/**
 * Markdown <-> editor HTML conversion. Both directions go through the editor's own schema
 * (via Tiptap JSON), so imported pages contain only what the editor can display and edit.
 */

// The editor only has H1-H3. Parse with all six levels and clamp afterwards, otherwise
// marked turns #### headings into plain paragraphs.
const parseExtensions = schemaExtensions.map((e) =>
  e.name === 'starterKit' ? e.configure({ heading: { levels: [1, 2, 3, 4, 5, 6] } }) : e,
)
let parser: MarkdownManager | undefined
let serializer: MarkdownManager | undefined

function walk(node: JSONContent, fn: (n: JSONContent) => void) {
  fn(node)
  node.content?.forEach((child) => walk(child, fn))
}

export interface ParsedMarkdown {
  title: string | null
  doc: JSONContent
}

/**
 * Parses a Markdown file. The title comes from front matter or, failing that, from a leading
 * H1, which is then removed from the body (exported files start with "# 页面标题").
 */
export function parseMarkdown(source: string, fileTitle?: string): ParsedMarkdown {
  parser ??= new MarkdownManager({ extensions: parseExtensions })
  let text = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  let title: string | null = null
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text)
  if (front) {
    const m = /^title:\s*(.+)$/m.exec(front[1])
    if (m) title = m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim() || null
    text = text.slice(front[0].length)
  }
  const doc = parser.parse(text)
  walk(doc, (n) => {
    if (n.type === 'heading' && Number(n.attrs?.level) > 3) n.attrs = { ...n.attrs, level: 3 }
  })
  // A leading H1 is the document title when it is the only H1 or matches the file name (the
  // layout written by export). Otherwise several H1s are section headings and stay in the body.
  const first = doc.content?.[0]
  const h1Count = (doc.content ?? []).filter((n) => n.type === 'heading' && n.attrs?.level === 1).length
  if (first?.type === 'heading' && first.attrs?.level === 1) {
    const h1 = (first.content ?? []).map((c) => c.text ?? '').join('').trim()
    const isTitle = h1Count === 1 || (fileTitle != null && h1 === fileTitle) || h1 === title
    if (h1 && isTitle && (title == null || h1 === title)) {
      title = h1
      doc.content!.shift()
    }
  }
  return { title, doc }
}

/** Calls {@code fn} for every image node; it returns the new src, or null to remove the image. */
export async function mapImages(doc: JSONContent, fn: (src: string) => Promise<string | null>) {
  if (!doc.content) return
  const kept: JSONContent[] = []
  for (const child of doc.content) {
    if (child.type === 'image' && child.attrs?.src) {
      const src = await fn(String(child.attrs.src))
      if (src == null) continue
      child.attrs = { ...child.attrs, src }
    }
    await mapImages(child, fn)
    kept.push(child)
  }
  doc.content = kept
}

export function docToHtml(doc: JSONContent): string {
  return generateHTML(doc, schemaExtensions)
}

export function htmlToDoc(html: string): JSONContent {
  return generateJSON(html || '<p></p>', schemaExtensions) as JSONContent
}

/** Cell attributes for Markdown: styles are dropped (PRD §4.3, Q-7), GFM alignment is not emitted. */
function markdownCellAttrs(attrs: Record<string, any> | undefined): Record<string, any> {
  return { ...(attrs ?? {}), align: null, backgroundColor: null, textAlign: null, verticalAlign: null }
}

/**
 * Rewrites one table for Markdown export (F-06, Q-7):
 * - merged cells are expanded into a rectangle: anchor cell keeps its text, covered cells are empty;
 * - a serial column gets its visible labels (「序号」 on a header row, then 1..n) as text;
 * - background, alignment, column widths and row heights are ignored (GFM has no cell styles).
 * The stored HTML is never touched; this runs on the JSON copy being exported.
 */
function expandTableForMarkdown(table: JSONContent): void {
  const rowNodes = table.content ?? []
  if (!rowNodes.length) return
  const rowShapes = rowsFromTableNode({ content: rowNodes })
  const layout = layoutTableRows(rowShapes)
  if (layout.columns <= 0) return
  const serial = table.attrs?.serial === true || table.attrs?.serial === 'true'
  const serialPlan = tableSerialPlan(serial, rowShapes)
  const firstRowHeader = (rowShapes[0]?.cells.length ?? 0) > 0 && rowShapes[0].cells.every(isHeaderCell)
  table.content = rowNodes.map((rowNode, rowIndex) => {
    const sourceCells = rowNode.content ?? []
    const starts = layout.rows[rowIndex]?.starts ?? []
    const startToIndex = new Map<number, number>()
    starts.forEach((start, index) => {
      if (!startToIndex.has(start)) startToIndex.set(start, index)
    })
    const rowSerial = serialPlan?.[rowIndex]
    const cells: JSONContent[] = []
    for (let column = 0; column < layout.columns; column++) {
      const sourceIndex = startToIndex.get(column)
      if (sourceIndex == null) {
        cells.push({
          type: rowIndex === 0 && firstRowHeader ? 'tableHeader' : 'tableCell',
          attrs: { align: null },
          content: [{ type: 'paragraph' }],
        })
        continue
      }
      const source = sourceCells[sourceIndex]
      if (rowSerial && rowSerial.label != null && column === 0) {
        cells.push({
          ...source,
          attrs: markdownCellAttrs(source.attrs),
          content: [{ type: 'paragraph', content: [{ type: 'text', text: rowSerial.label }] }],
        })
      } else {
        cells.push({ ...source, attrs: markdownCellAttrs(source.attrs) })
      }
    }
    return { ...rowNode, content: cells }
  })
}

function transformTablesForMarkdown(node: JSONContent): void {
  if (node.type === 'table') expandTableForMarkdown(node)
  node.content?.forEach(transformTablesForMarkdown)
}

/** Renders a page as Markdown with its title as the leading H1. */
export function pageToMarkdown(title: string, doc: JSONContent): string {
  serializer ??= new MarkdownManager({ extensions: schemaExtensions })
  // The image serializer writes alt text verbatim, so a "]" would end it early.
  walk(doc, (n) => {
    if (n.type === 'image' && n.attrs?.alt) n.attrs = { ...n.attrs, alt: String(n.attrs.alt).replace(/[[\]\\]/g, '\\$&') }
  })
  transformTablesForMarkdown(doc)
  const body = serializer.serialize(doc).trim()
  const heading = `# ${title || '无标题'}`
  return body ? `${heading}\n\n${body}\n` : `${heading}\n`
}
