import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  PageNumber,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  type FileChild,
  type ILevelsOptions,
  type IParagraphOptions,
  type NumberingDefinition,
  type ParagraphChild,
} from 'docx'
import type { JSONContent } from '@tiptap/core'
import { htmlToDoc } from './markdown'
import { loadImage } from './binary'
import {
  bgColorToWordFill,
  layoutTableRows,
  normalizeTextAlign,
  normalizeValign,
  resolveColumnWidthsPx,
  rowsFromTableNode,
  scaleWidthsToTotal,
  tableSerialPlan,
  TABLE_HEADER_FILL,
} from '../editor/tableModel'
import { textColorOption, textHighlightOption } from '../editor/textPalette'

/**
 * Converts the editor document to a real .docx file (not an HTML wrapper): headings,
 * paragraphs, marks, links, lists, tables, code and images remain editable in Word.
 */

interface DocNode {
  type?: string
  attrs?: Record<string, any>
  content?: DocNode[]
  text?: string
  marks?: { type: string; attrs?: Record<string, any> }[]
}

type Block = Paragraph | Table

interface Context {
  numbering: NumberingDefinition[]
  newOrdered: () => string
  header?: boolean
  /** Cell-level horizontal alignment applied to paragraphs inside a table cell. */
  cellAlign?: string | null
}

const IMAGE_TYPE: Record<string, 'jpg' | 'png' | 'gif' | 'bmp'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
}

const MAX_IMAGE_WIDTH = 620
const CODE_FONT = 'Consolas'
// A4 with 2 cm margins, in twentieths of a point.
const CONTENT_WIDTH_TWIPS = 11906 - 1134 * 2

function orderedLevels(): ILevelsOptions[] {
  return Array.from({ length: 6 }, (_, level) => ({
    level,
    format: LevelFormat.DECIMAL,
    text: `%${level + 1}.`,
    alignment: AlignmentType.START,
    style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
  }))
}

function alignmentOf(value: unknown) {
  if (value === 'center') return AlignmentType.CENTER
  if (value === 'right') return AlignmentType.RIGHT
  if (value === 'left') return AlignmentType.LEFT
  return undefined
}

/** Word vertical alignment from `data-valign`; unset keeps Word's default (top). */
function verticalAlignOf(value: unknown) {
  const valign = normalizeValign(value)
  if (valign === 'top') return VerticalAlign.TOP
  if (valign === 'middle') return VerticalAlign.CENTER
  if (valign === 'bottom') return VerticalAlign.BOTTOM
  return undefined
}

/** `w:shd` fill for a palette colour, optionally falling back to the header fill. */
function shadingOf(value: unknown, fallback?: string) {
  const fill = bgColorToWordFill(value) ?? fallback
  if (!fill) return undefined
  return { type: ShadingType.CLEAR, fill, color: 'auto' } as const
}

function spanOf(value: unknown): number | undefined {
  const number = Number(value)
  return Number.isInteger(number) && number > 1 ? number : undefined
}

function hasMark(node: DocNode, name: string): boolean {
  return (node.marks ?? []).some((mark) => mark.type === name)
}

function linkOf(node: DocNode): string | null {
  const href = (node.marks ?? []).find((mark) => mark.type === 'link')?.attrs?.href
  return typeof href === 'string' && /^(https?:|mailto:)/i.test(href) ? href : null
}

async function imageRun(attrs: Record<string, any> | undefined): Promise<ImageRun | null> {
  const source = typeof attrs?.src === 'string' ? attrs.src : ''
  const loaded = await loadImage(source)
  if (!loaded) return null
  const type = IMAGE_TYPE[loaded.mime]
  if (!type) return null
  const scale = Math.min(1, MAX_IMAGE_WIDTH / loaded.width)
  return new ImageRun({
    type,
    data: loaded.bytes,
    transformation: {
      width: Math.max(1, Math.round(loaded.width * scale)),
      height: Math.max(1, Math.round(loaded.height * scale)),
    },
    altText: {
      name: String(attrs?.alt ?? '图片'),
      description: String(attrs?.alt ?? ''),
      title: String(attrs?.title ?? ''),
    },
  })
}

/** One text node may carry several marks; links wrap the run in a Word hyperlink. */
function textRun(node: DocNode, boldAll: boolean): ParagraphChild {
  const code = hasMark(node, 'code')
  const colorMark = (node.marks ?? []).find((mark) => mark.type === 'textColor')
  const highlightMark = (node.marks ?? []).find((mark) => mark.type === 'textHighlight')
  const color = textColorOption(colorMark?.attrs?.value)
  const highlight = textHighlightOption(highlightMark?.attrs?.value)
  const run = new TextRun({
    text: node.text ?? '',
    bold: boldAll || hasMark(node, 'bold') || undefined,
    italics: hasMark(node, 'italic') || undefined,
    strike: hasMark(node, 'strike') || undefined,
    underline: hasMark(node, 'underline') ? { type: UnderlineType.SINGLE } : undefined,
    font: code ? CODE_FONT : undefined,
    size: code ? 19 : undefined,
    color: color?.wordFill ?? (code ? 'D83931' : undefined),
    shading: highlight
      ? { type: ShadingType.CLEAR, fill: highlight.wordFill, color: 'auto' }
      : code
        ? { type: ShadingType.CLEAR, fill: 'F2F3F5', color: 'auto' }
        : undefined,
  })
  const link = linkOf(node)
  return link ? new ExternalHyperlink({ link, children: [run] }) : run
}

async function inlineChildren(nodes: DocNode[] | undefined, boldAll = false): Promise<ParagraphChild[]> {
  const result: ParagraphChild[] = []
  for (const node of nodes ?? []) {
    if (node.type === 'text') {
      result.push(textRun(node, boldAll))
    } else if (node.type === 'mention') {
      result.push(new TextRun({ text: `@${node.attrs?.label ?? ''}`, color: '1746D1', bold: boldAll || undefined }))
    } else if (node.type === 'hardBreak') {
      result.push(new TextRun({ break: 1 }))
    } else if (node.type === 'image') {
      const image = await imageRun(node.attrs)
      if (image) result.push(image)
    } else if (node.content) {
      result.push(...await inlineChildren(node.content, boldAll))
    }
  }
  return result
}

async function paragraphOf(node: DocNode, ctx: Context, extra: Partial<IParagraphOptions> = {}): Promise<Paragraph> {
  return new Paragraph({
    children: await inlineChildren(node.content, ctx.header),
    alignment: alignmentOf(normalizeTextAlign(node.attrs?.textAlign) ?? ctx.cellAlign),
    ...extra,
  })
}

function quoteStyle(): Partial<IParagraphOptions> {
  return {
    indent: { left: 720 },
    border: { left: { style: BorderStyle.SINGLE, size: 8, color: 'BBBBBB', space: 8 } },
  }
}

async function convertLists(node: DocNode, ordered: boolean, level: number, ctx: Context, reference?: string): Promise<Block[]> {
  const ref = ordered ? reference ?? ctx.newOrdered() : undefined
  const out: Block[] = []
  for (const item of node.content ?? []) {
    let first = true
    for (const child of item.content ?? []) {
      if (child.type === 'paragraph') {
        const marker = first && ordered ? { numbering: { reference: ref!, level } }
          : first ? { bullet: { level } }
            : { indent: { left: 720 * (level + 1) } }
        out.push(new Paragraph({
          ...marker,
          children: await inlineChildren(child.content, ctx.header),
          alignment: alignmentOf(normalizeTextAlign(child.attrs?.textAlign) ?? ctx.cellAlign),
        }))
      } else if (child.type === 'bulletList') {
        out.push(...await convertLists(child, false, level + 1, ctx))
      } else if (child.type === 'orderedList') {
        out.push(...await convertLists(child, true, level + 1, ctx, ref))
      } else if (child.type === 'taskList') {
        out.push(...await convertTaskList(child, level + 1, ctx))
      } else {
        out.push(...await blocksOf(child, ctx))
      }
      first = false
    }
  }
  return out
}

async function convertTaskList(node: DocNode, level: number, ctx: Context): Promise<Block[]> {
  const out: Block[] = []
  for (const item of node.content ?? []) {
    const checked = item.attrs?.checked === true || item.attrs?.checked === 'true'
    const indent = { left: 720 * (level + 1) }
    let first = true
    for (const child of item.content ?? []) {
      if (child.type === 'paragraph') {
        out.push(new Paragraph({
          indent,
          alignment: alignmentOf(normalizeTextAlign(child.attrs?.textAlign) ?? ctx.cellAlign),
          children: [
            ...(first ? [new TextRun({ text: checked ? '☑ ' : '☐ ' })] : []),
            ...await inlineChildren(child.content, ctx.header),
          ],
        }))
      } else if (child.type === 'taskList') {
        out.push(...await convertTaskList(child, level + 1, ctx))
      } else if (child.type === 'bulletList') {
        out.push(...await convertLists(child, false, level + 1, ctx))
      } else if (child.type === 'orderedList') {
        out.push(...await convertLists(child, true, level + 1, ctx))
      } else {
        out.push(...await blocksOf(child, ctx))
      }
      first = false
    }
  }
  return out
}

async function convertTable(node: DocNode, ctx: Context): Promise<Table> {
  const sourceRows = node.content ?? []
  const rowShapes = rowsFromTableNode(node)
  const layout = layoutTableRows(rowShapes)
  const columns = Math.max(1, layout.columns)
  const serial = node.attrs?.serial === true || node.attrs?.serial === 'true'
  const serialPlan = tableSerialPlan(serial, rowShapes)
  // Column widths follow `colwidth` proportions across the page content width; tables
  // without any colwidth fall back to the previous equal distribution (PRD F-05).
  const resolved = resolveColumnWidthsPx(rowShapes, { serial })
  const columnWidths = resolved
    ? scaleWidthsToTotal(resolved.widths, CONTENT_WIDTH_TWIPS)
    : scaleWidthsToTotal(Array.from({ length: columns }, () => 1), CONTENT_WIDTH_TWIPS)
  const rows: TableRow[] = []
  for (let rowIndex = 0; rowIndex < sourceRows.length; rowIndex++) {
    const row = sourceRows[rowIndex]
    const sourceCells = row.content ?? []
    const rowLayout = layout.rows[rowIndex]
    const rowSerial = serialPlan?.[rowIndex]
    const cells: TableCell[] = []
    for (let cellIndex = 0; cellIndex < sourceCells.length; cellIndex++) {
      const cell = sourceCells[cellIndex]
      const header = cell.type === 'tableHeader' || ctx.header === true
      const colspan = spanOf(cell.attrs?.colspan) ?? 1
      const start = rowLayout?.starts[cellIndex] ?? 0
      const width = columnWidths.slice(start, start + colspan).reduce((sum, value) => sum + value, 0)
      const cellAlign = normalizeTextAlign(cell.attrs?.textAlign)
      const cellCtx: Context = { ...ctx, header, cellAlign }
      const serialLabel = rowSerial && rowSerial.label != null && cellIndex === rowSerial.columnZeroCellIndex
        ? rowSerial.label
        : null
      let children: Block[]
      if (serialLabel != null) {
        children = [new Paragraph({
          alignment: alignmentOf(cellAlign) ?? AlignmentType.CENTER,
          children: [new TextRun({ text: serialLabel, bold: header || undefined })],
        })]
      } else {
        const converted = await blocksOf({ ...cell, type: 'cell' }, cellCtx)
        children = converted.length ? converted : [new Paragraph('')]
      }
      cells.push(new TableCell({
        children,
        columnSpan: spanOf(cell.attrs?.colspan),
        rowSpan: spanOf(cell.attrs?.rowspan),
        shading: shadingOf(cell.attrs?.backgroundColor, header ? TABLE_HEADER_FILL : undefined),
        verticalAlign: verticalAlignOf(cell.attrs?.verticalAlign),
        width: { size: width || 1, type: WidthType.DXA },
      }))
    }
    rows.push(new TableRow({
      tableHeader: sourceCells.length > 0 && sourceCells.every((cell) => cell.type === 'tableHeader'),
      children: cells,
    }))
  }
  return new Table({
    rows,
    width: { size: CONTENT_WIDTH_TWIPS, type: WidthType.DXA },
    columnWidths,
  })
}

async function svgToPng(svg: string): Promise<Blob | null> {
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('SVG load failed'))
    image.src = url
  })
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round((image.naturalWidth || 800) * scale))
  canvas.height = Math.max(1, Math.round((image.naturalHeight || 600) * scale))
  const context = canvas.getContext('2d')
  if (!context) return null
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'))
}

/** Draws a Mermaid fence as an image so the Word file shows the diagram, not the source. */
async function mermaidImage(source: string): Promise<ImageRun | null> {
  try {
    const mermaid = (await import('mermaid')).default
    mermaid.initialize({ startOnLoad: false, theme: 'default' })
    const id = `docx-mermaid-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const { svg } = await mermaid.render(id, source)
    const blob = await svgToPng(svg)
    if (!blob) return null
    const bitmap = await createImageBitmap(blob)
    const { width, height } = bitmap
    bitmap.close()
    if (!width || !height) return null
    const scale = Math.min(1, MAX_IMAGE_WIDTH / width)
    return new ImageRun({
      type: 'png',
      data: new Uint8Array(await blob.arrayBuffer()),
      transformation: { width: Math.round(width * scale), height: Math.round(height * scale) },
      altText: { name: 'Mermaid 图表', description: '', title: '' },
    })
  } catch {
    return null
  }
}

async function codeBlockOf(node: DocNode): Promise<Block[]> {
  const text = (node.content ?? []).map((child) => child.text ?? '').join('').replace(/\n$/, '')
  if (node.attrs?.language === 'mermaid') {
    const image = await mermaidImage(text)
    if (image) return [new Paragraph({ alignment: AlignmentType.CENTER, children: [image] })]
  }
  const lines = text.split('\n')
  return [new Paragraph({
    children: lines.flatMap((line, index) => [
      new TextRun({ text: line || ' ', font: CODE_FONT, size: 18, break: index > 0 ? 1 : undefined }),
    ]),
    shading: { type: ShadingType.CLEAR, fill: 'F5F6F7', color: 'auto' },
    indent: { left: 240, right: 240 },
    spacing: { line: 260, after: 80 },
  })]
}

async function blocksOf(node: DocNode, ctx: Context): Promise<Block[]> {
  switch (node.type) {
    case 'paragraph':
      return [await paragraphOf(node, ctx)]
    case 'heading': {
      const level = Number(node.attrs?.level)
      const heading = level <= 1 ? HeadingLevel.HEADING_1 : level === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3
      return [new Paragraph({ heading, children: await inlineChildren(node.content, ctx.header) })]
    }
    case 'bulletList':
      return convertLists(node, false, 0, ctx)
    case 'orderedList':
      return convertLists(node, true, 0, ctx)
    case 'taskList':
      return convertTaskList(node, 0, ctx)
    case 'blockquote': {
      const out: Block[] = []
      for (const child of node.content ?? []) {
        if (child.type === 'paragraph' || child.type === 'heading') {
          out.push(await paragraphOf(child, ctx, quoteStyle()))
        } else {
          out.push(...await blocksOf(child, ctx))
        }
      }
      return out
    }
    case 'codeBlock':
      return codeBlockOf(node)
    case 'horizontalRule':
      return [new Paragraph({
        children: [new TextRun({ text: '' })],
        border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CCCCCC', space: 1 } },
        spacing: { before: 120, after: 120 },
      })]
    case 'image': {
      const image = await imageRun(node.attrs)
      return image ? [new Paragraph({ alignment: AlignmentType.CENTER, children: [image] })] : []
    }
    case 'table':
      return [await convertTable(node, ctx)]
    default: {
      const out: Block[] = []
      for (const child of node.content ?? []) out.push(...await blocksOf(child, ctx))
      return out
    }
  }
}

export interface DocxRenderOptions {
  /** Turns the board placeholders into images (or fallback text) before conversion (§6.6). */
  prepare?: (root: HTMLElement) => Promise<void>
}

/** `htmlToDoc`, but image sources stay in the document instead of being dropped as base64. */
function docWithDataImages(html: string): JSONContent {
  const root = document.createElement('div')
  root.innerHTML = html
  const images = Array.from(root.querySelectorAll('img'))
  images.forEach((img, index) => {
    img.setAttribute('data-image-src', img.getAttribute('src') ?? '')
    img.setAttribute('data-image-alt', img.getAttribute('alt') ?? '')
    img.setAttribute('src', `__board-image-${index}__`)
  })
  const doc = htmlToDoc(root.innerHTML) as { content?: JSONContent[] }
  const keep = (node: JSONContent | undefined) => {
    if (!node) return
    if (node.type === 'image' && typeof node.attrs?.src === 'string') {
      const match = /^__board-image-(\d+)__$/.exec(node.attrs.src)
      const img = match ? images[Number(match[1])] : undefined
      if (img) node.attrs = { ...node.attrs, src: img.getAttribute('data-image-src'), alt: img.getAttribute('data-image-alt') }
    }
    ;(node.content ?? []).forEach(keep)
  }
  keep(doc as JSONContent)
  return doc as JSONContent
}

export async function docxFromHtml(title: string, contentHtml: string, options: DocxRenderOptions = {}): Promise<Blob> {
  const documentJson = htmlToDoc(contentHtml) as DocNode
  if (options.prepare) {
    // The Word conversion reads a DOM tree; the same preparation the PDF export does (a
    // board drawn to an image, or 「［画板］」 when it cannot be drawn) happens on this copy.
    const root = document.createElement('div')
    root.innerHTML = contentHtml || ''
    await options.prepare(root)
    // The image node in the editor schema does not parse `data:` URLs, and a board is drawn
    // as a data URL on purpose: this copy keeps the board images as node JSON (§6.6, EXT-1).
    const converted = docWithDataImages(root.innerHTML) as { content?: JSONContent[] }
    ;(documentJson as { content?: JSONContent[] }).content = converted.content
  }
  const numbering: NumberingDefinition[] = []
  let orderedCount = 0
  const ctx: Context = {
    numbering,
    newOrdered: () => {
      const reference = `zhixu-ol-${++orderedCount}`
      numbering.push({ reference, levels: orderedLevels() })
      return reference
    },
  }

  const body: FileChild[] = await blocksOf(documentJson, ctx)
  body.unshift(new Paragraph({
    heading: HeadingLevel.TITLE,
    children: [new TextRun({ text: title.trim() || '无标题' })],
  }))

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 22, color: '1F2329' },
          paragraph: { spacing: { line: 360, after: 120 } },
        },
        title: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 44, bold: true },
          paragraph: { spacing: { after: 240 } },
        },
        heading1: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 36, bold: true },
          paragraph: { spacing: { before: 320, after: 140 } },
        },
        heading2: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 30, bold: true },
          paragraph: { spacing: { before: 280, after: 120 } },
        },
        heading3: {
          run: { font: { ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 26, bold: true },
          paragraph: { spacing: { before: 240, after: 100 } },
        },
      },
    },
    numbering: numbering.length ? { config: numbering } : undefined,
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1134, right: 1134, bottom: 1134, left: 1134 },
        },
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({
              children: ['第 ', PageNumber.CURRENT, ' 页 / 共 ', PageNumber.TOTAL_PAGES, ' 页'],
              size: 18,
              color: '888888',
            })],
          })],
        }),
      },
      children: body,
    }],
  })
  return Packer.toBlob(doc)
}
