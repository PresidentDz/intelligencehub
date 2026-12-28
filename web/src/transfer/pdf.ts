import { inlineImages } from './binary'
import {
  normalizeBgColor,
  normalizeTextAlign,
  normalizeValign,
  resolveColumnWidthsPx,
  scaleColumnWidths,
  tableSerialPlan,
  type TableRowShape,
} from '../editor/tableModel'
import { textToneCss } from '../editor/textPalette'

/**
 * Renders an article as one continuous PDF page in the browser. The whole document is
 * rasterised with html2canvas at up to 300 DPI and written with jsPDF, which keeps Chinese
 * text and complex editor styling intact without embedding a CJK font and never splits
 * content across pages.
 */

const PAGE_WIDTH = 595.28
const MARGIN = 40
const RENDER_WIDTH = 794
const RENDER_PADDING = 48
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const RENDER_CONTENT_WIDTH = RENDER_WIDTH - RENDER_PADDING * 2
/** PDF 1.6 caps a page at 14,400 units; leave a little headroom for the margins. */
const MAX_PAGE_HEIGHT = 14_400
/** Browsers reject canvases above roughly 32k pixels in either direction. */
const MAX_CANVAS_DIMENSION = 32_000
/** Cap the pixel budget so a long page does not exhaust memory while rasterising. */
const MAX_CANVAS_AREA = 48_000_000
/** Aim at print-grade text instead of the default ~195 DPI bitmap. */
const TARGET_DPI = 300
/** Rendered CSS pixels per PDF inch at scale 1 (the page is mapped onto A4 width). */
const BASE_DPI = 72 * RENDER_CONTENT_WIDTH / CONTENT_WIDTH

/**
 * The server's HTML whitelist drops <label>/<input>, so rendering the stored task list
 * directly would hide the checkboxes. Rebuild only that part; the content is unchanged.
 */
function restoreTaskCheckboxes(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('ul[data-type="taskList"] > li').forEach((item) => {
    if (item.querySelector(':scope > label')) return
    const checked = item.getAttribute('data-checked') === 'true'
    const label = document.createElement('label')
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.checked = checked
    input.disabled = true
    label.appendChild(input)
    item.insertBefore(label, item.firstChild)
    if (!item.querySelector(':scope > div')) {
      const body = document.createElement('div')
      while (item.childNodes.length > 1) body.appendChild(item.lastChild!)
      item.appendChild(body)
    }
  })
}

/**
 * The stored HTML keeps Mermaid fences as code blocks; draw them as diagrams in the PDF the
 * same way the reader sees them. Invalid diagrams fall back to their source.
 */
async function renderMermaid(root: HTMLElement): Promise<void> {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('pre > code'))
    .filter((code) => /(^|\s)language-mermaid(\s|$)/.test(code.className))
  if (!blocks.length) return
  try {
    const mermaid = (await import('mermaid')).default
    mermaid.initialize({ startOnLoad: false, theme: 'default' })
    let index = 0
    for (const code of blocks) {
      const pre = code.parentElement
      if (!pre) continue
      try {
        const { svg } = await mermaid.render(`pdf-mermaid-${Date.now()}-${index++}`, code.textContent ?? '')
        const box = document.createElement('div')
        box.className = 'kb-mermaid-preview'
        box.innerHTML = svg
        pre.replaceWith(box)
      } catch {
        // Keep the source code block when the diagram is invalid.
      }
    }
  } catch {
    // Mermaid failed to load; the code block is still exported.
  }
}

function newPage(): HTMLElement {
  const page = document.createElement('div')
  page.className = 'pdf-page'
  page.style.display = 'flow-root'
  page.style.width = '100%'
  return page
}

/** Marks a cell whose visible serial number was injected for export only. */
const SERIAL_EXPORT_CLASS = 'table-serial-export'

function isTableCellElement(node: Element): node is HTMLTableCellElement {
  return node.tagName === 'TD' || node.tagName === 'TH'
}

function tableRowsFromDom(table: HTMLTableElement): TableRowShape[] {
  return Array.from(table.rows).map((row) => ({
    cells: Array.from(row.children)
      .filter(isTableCellElement)
      .map((cell) => ({
        type: cell.tagName.toLowerCase(),
        colspan: cell.getAttribute('colspan'),
        rowspan: cell.getAttribute('rowspan'),
        colwidth: cell.getAttribute('colwidth'),
      })),
  }))
}

function applyColumnWidths(table: HTMLTableElement, widths: number[]): void {
  const total = widths.reduce((sum, width) => sum + width, 0)
  if (total <= 0) return
  table.style.setProperty('width', `${total}px`, 'important')
  table.style.setProperty('max-width', '100%', 'important')
  table.style.setProperty('table-layout', 'fixed', 'important')
  let colgroup = Array.from(table.children).find((child) => child.tagName === 'COLGROUP') as HTMLTableColElement | undefined
  if (!colgroup) {
    colgroup = document.createElement('colgroup')
    table.insertBefore(colgroup, table.firstChild)
  }
  colgroup.textContent = ''
  for (const width of widths) {
    const col = document.createElement('col')
    col.style.width = `${width}px`
    colgroup.appendChild(col)
  }
}

/**
 * Prepares stored article tables for the offscreen PDF host (PRD F-04):
 * - `.tableWrapper` must not clip long tables (its 640px scroll box is removed);
 * - `colwidth` proportions are kept and scaled down when wider than the page;
 * - serial column numbers / 「序号」 are painted as real text on this copy only;
 * - `tr[height]` becomes a real row height; sticky offsets are flattened by the export CSS.
 */
export function preparePdfTables(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('.tableWrapper').forEach((wrapper) => {
    wrapper.style.setProperty('max-height', 'none', 'important')
    wrapper.style.setProperty('overflow', 'visible', 'important')
  })
  root.querySelectorAll<HTMLTableElement>('table').forEach((table) => {
    table.removeAttribute('style')
    const rows = tableRowsFromDom(table)
    const serial = table.getAttribute('data-serial') === 'true'
    if (serial) {
      const plan = tableSerialPlan(true, rows)
      const rowElements = Array.from(table.rows)
      plan?.forEach((rowPlan, rowIndex) => {
        if (rowPlan.label == null || rowPlan.columnZeroCellIndex < 0) return
        const rowElement = rowElements[rowIndex]
        if (!rowElement) return
        const cells = Array.from(rowElement.children).filter(isTableCellElement)
        const cell = cells[rowPlan.columnZeroCellIndex]
        if (!cell) return
        cell.classList.add(SERIAL_EXPORT_CLASS)
        cell.textContent = ''
        const paragraph = document.createElement('p')
        paragraph.textContent = rowPlan.label
        cell.appendChild(paragraph)
      })
    }
    table.querySelectorAll<HTMLTableRowElement>('tr[height]').forEach((row) => {
      const height = Number.parseFloat(row.getAttribute('height') || '')
      if (Number.isFinite(height) && height > 0) row.style.height = `${height}px`
    })
    // Sticky headers are flattened in the exported file (PRD §4.3: 吸顶不导出).
    table.querySelectorAll<HTMLElement>('tr[data-sticky-row]').forEach((row) => {
      row.style.setProperty('position', 'static', 'important')
    })
    table.querySelectorAll<HTMLElement>('th, td').forEach((cell) => {
      // Export from the canonical attributes only: raw stored style attributes and values
      // outside the palette / alignment sets are ignored (PRD AC-08).
      cell.removeAttribute('style')
      for (const [name, normalize] of [
        ['data-bg-color', normalizeBgColor],
        ['data-text-align', normalizeTextAlign],
        ['data-valign', normalizeValign],
      ] as const) {
        if (!cell.hasAttribute(name)) continue
        const value = normalize(cell.getAttribute(name))
        if (value == null) cell.removeAttribute(name)
        else cell.setAttribute(name, value)
      }
      cell.style.setProperty('position', 'static', 'important')
      cell.style.setProperty('top', 'auto', 'important')
      cell.style.setProperty('left', 'auto', 'important')
      cell.style.setProperty('z-index', 'auto', 'important')
    })
    const resolved = resolveColumnWidthsPx(rows, { serial })
    if (resolved) {
      applyColumnWidths(table, scaleColumnWidths(resolved.widths, RENDER_CONTENT_WIDTH))
    } else {
      // No colwidth anywhere: keep the previous full-width equal distribution.
      table.style.setProperty('width', '100%', 'important')
      table.style.setProperty('max-width', '100%', 'important')
      table.style.setProperty('table-layout', 'fixed', 'important')
    }
  })
}

export type PdfProgress = (detail: string, progress?: number) => void

export interface PdfRenderOptions {
  /** Takes over the board placeholders of the article before it is drawn (§6.6). */
  boardImages?: (article: HTMLElement) => Promise<unknown>
  onProgress?: PdfProgress
}

/**
 * Export-only wrapping for code blocks inside table cells (PRD AC-19 / AC-22, DEF-1).
 *
 * Stored article HTML is rendered outside ProseMirror, so it does not inherit
 * `.ProseMirror pre { white-space: pre-wrap }`. A default `<pre>` keeps `white-space: pre`
 * and html2canvas rasterises only the clipped prefix of a line longer than the cell.
 * Wrapping is constrained to `.pdf-export-body` so the editor/reader styles (U-5=B:
 * 14px body, H1/H2/H3 26/22/20px) stay untouched.
 */
export const PDF_CELL_CODE_CSS = `
    .pdf-export-body th .kb-code-block, .pdf-export-body td .kb-code-block,
    .pdf-export-body th .kb-code-body, .pdf-export-body td .kb-code-body,
    .pdf-export-body th pre, .pdf-export-body td pre {
      max-width: 100% !important;
      min-width: 0 !important;
      box-sizing: border-box !important;
      overflow: visible !important;
    }
    .pdf-export-body th .kb-code-block, .pdf-export-body td .kb-code-block {
      width: 100% !important;
      contain: none !important;
    }
    .pdf-export-body th pre, .pdf-export-body td pre,
    .pdf-export-body th pre code, .pdf-export-body td pre code {
      white-space: pre-wrap !important;
      overflow-wrap: anywhere !important;
      word-break: break-word !important;
    }
`

/** Flat block indentation in the offscreen PDF host (mirrors editor.css, 25px per level). */
export const PDF_BLOCK_INDENT_CSS = `
    .pdf-export-body p[data-indent="1"], .pdf-export-body h1[data-indent="1"], .pdf-export-body h2[data-indent="1"], .pdf-export-body h3[data-indent="1"], .pdf-export-body h4[data-indent="1"] { padding-left: 25px; }
    .pdf-export-body p[data-indent="2"], .pdf-export-body h1[data-indent="2"], .pdf-export-body h2[data-indent="2"], .pdf-export-body h3[data-indent="2"], .pdf-export-body h4[data-indent="2"] { padding-left: 50px; }
    .pdf-export-body p[data-indent="3"], .pdf-export-body h1[data-indent="3"], .pdf-export-body h2[data-indent="3"], .pdf-export-body h3[data-indent="3"], .pdf-export-body h4[data-indent="3"] { padding-left: 75px; }
    .pdf-export-body p[data-indent="4"], .pdf-export-body h1[data-indent="4"], .pdf-export-body h2[data-indent="4"], .pdf-export-body h3[data-indent="4"], .pdf-export-body h4[data-indent="4"] { padding-left: 100px; }
    .pdf-export-body p[data-indent="5"], .pdf-export-body h1[data-indent="5"], .pdf-export-body h2[data-indent="5"], .pdf-export-body h3[data-indent="5"], .pdf-export-body h4[data-indent="5"] { padding-left: 125px; }
    .pdf-export-body p[data-indent="6"], .pdf-export-body h1[data-indent="6"], .pdf-export-body h2[data-indent="6"], .pdf-export-body h3[data-indent="6"], .pdf-export-body h4[data-indent="6"] { padding-left: 150px; }
`

/** The complete `<style>` text injected into the offscreen PDF host. Pure for unit tests. */
export function pdfExportStyleText(): string {
  return `
    .pdf-export-body .pdf-page > :first-child { margin-top: 0 !important; }
    .pdf-export-body .pdf-page > * + * { margin-top: 0.5em; }
    .pdf-export-body table { max-width: 100% !important; table-layout: fixed; }
    .pdf-export-body .tableWrapper { max-height: none !important; overflow: visible !important; }
    .pdf-export-body th, .pdf-export-body td {
      position: static !important; top: auto !important; left: auto !important;
      z-index: auto !important; min-width: 0 !important;
    }
    .pdf-export-body tr[data-sticky-row] { position: static !important; }
    /* Serial column values injected into the export copy (storage HTML stays empty). */
    .pdf-export-body .table-serial-export { width: 48px; min-width: 48px; padding: 0; text-align: center; vertical-align: middle; }
    .pdf-export-body .table-serial-export p {
      margin: 0; padding: 6px 4px; text-align: center; font-size: 13px; line-height: 20px; color: #646a73;
    }
    ${PDF_CELL_CODE_CSS}
    ${textToneCss('.pdf-export-body')}
    ${PDF_BLOCK_INDENT_CSS}
  `
}

export async function pdfFromHtml(title: string, contentHtml: string, options: PdfRenderOptions = {}): Promise<Blob> {
  const onProgress = options.onProgress
  const [{ jsPDF }, html2canvasModule] = await Promise.all([import('jspdf'), import('html2canvas')])
  const html2canvas = html2canvasModule.default

  const host = document.createElement('div')
  host.style.cssText = [
    'position:fixed',
    'left:-10000px',
    'top:0',
    `width:${RENDER_WIDTH}px`,
    `padding:${RENDER_PADDING}px`,
    'box-sizing:border-box',
    'background:#ffffff',
    'pointer-events:none',
    'z-index:-1',
  ].join(';')
  const style = document.createElement('style')
  style.textContent = pdfExportStyleText()
  host.appendChild(style)
  const article = document.createElement('div')
  article.className = 'doc-body pdf-export-body'
  const heading = document.createElement('h1')
  heading.textContent = title.trim() || '无标题'
  article.appendChild(heading)
  article.insertAdjacentHTML('beforeend', contentHtml || '')
  restoreTaskCheckboxes(article)
  preparePdfTables(article)
  host.appendChild(article)
  document.body.appendChild(host)

  try {
    onProgress?.('正在准备文档…', 0.04)
    await renderMermaid(article)
    if (options.boardImages) await options.boardImages(article)
    await inlineImages(article)
    if (document.fonts?.ready) await document.fonts.ready

    onProgress?.('正在计算页面…', 0.12)
    const page = newPage()
    while (article.firstChild) page.appendChild(article.firstChild)
    article.appendChild(page)
    const pageHeightPx = page.getBoundingClientRect().height
    const naturalContentHeight = pageHeightPx * CONTENT_WIDTH / RENDER_CONTENT_WIDTH
    let pageHeight = naturalContentHeight + MARGIN * 2
    let imageHeight = naturalContentHeight
    let imageWidth = CONTENT_WIDTH
    if (pageHeight > MAX_PAGE_HEIGHT) {
      imageHeight = MAX_PAGE_HEIGHT - MARGIN * 2
      imageWidth = CONTENT_WIDTH * imageHeight / naturalContentHeight
      pageHeight = MAX_PAGE_HEIGHT
    }
    const pdf = new jsPDF({
      unit: 'pt',
      format: [PAGE_WIDTH, pageHeight],
      // jsPDF swaps custom formats to satisfy the named orientation; a short document must
      // still keep the A4 width instead of turning into a narrow portrait page.
      orientation: pageHeight < PAGE_WIDTH ? 'landscape' : 'portrait',
      compress: true,
    })
    pdf.setProperties({ title: title.trim() || '无标题' })
    // Keep the raster below browser canvas limits; the image is mapped to the page size.
    // Text is embedded as a bitmap, so render close to 300 DPI where memory allows.
    const rasterScale = Math.min(
      TARGET_DPI / BASE_DPI,
      MAX_CANVAS_DIMENSION / Math.max(pageHeightPx, 1),
      Math.sqrt(MAX_CANVAS_AREA / Math.max(RENDER_CONTENT_WIDTH * pageHeightPx, 1)),
    )
    onProgress?.('正在渲染整页…', 0.15)
    const canvas = await html2canvas(page, {
      scale: Math.max(rasterScale, 0.2),
      backgroundColor: '#ffffff',
      logging: false,
      useCORS: true,
      windowWidth: RENDER_WIDTH,
    })
    // JPEG keeps the export fast and compact; the extra raster resolution is what makes
    // glyphs crisp on screen and in print.
    const image = canvas.toDataURL('image/jpeg', 0.94)
    pdf.addImage(
      image,
      'JPEG',
      MARGIN + (CONTENT_WIDTH - imageWidth) / 2,
      MARGIN,
      imageWidth,
      imageHeight,
    )
    onProgress?.('正在生成 PDF 文件…', 0.93)
    const blob = pdf.output('blob')
    onProgress?.('导出完成', 1)
    return blob
  } finally {
    host.remove()
  }
}
