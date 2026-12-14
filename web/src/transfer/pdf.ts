import { inlineImages } from './binary'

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

export type PdfProgress = (detail: string, progress?: number) => void

export interface PdfRenderOptions {
  /** Takes over the board placeholders of the article before it is drawn (§6.6). */
  boardImages?: (article: HTMLElement) => Promise<unknown>
  onProgress?: PdfProgress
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
  style.textContent = `
    .pdf-export-body .pdf-page > :first-child { margin-top: 0 !important; }
    .pdf-export-body .pdf-page > * + * { margin-top: 0.5em; }
    .pdf-export-body table { width: 100% !important; max-width: 100% !important; table-layout: fixed; }
    .pdf-export-body col { width: auto !important; }
    .pdf-export-body th, .pdf-export-body td {
      position: static !important; top: auto !important; left: auto !important;
      z-index: auto !important; min-width: 0 !important;
    }
  `
  host.appendChild(style)
  const article = document.createElement('div')
  article.className = 'doc-body pdf-export-body'
  const heading = document.createElement('h1')
  heading.textContent = title.trim() || '无标题'
  article.appendChild(heading)
  article.insertAdjacentHTML('beforeend', contentHtml || '')
  restoreTaskCheckboxes(article)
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
