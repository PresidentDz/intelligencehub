import { inlineImages } from './binary'

/**
 * Renders an article as a PDF in the browser. Page breaks are calculated on DOM blocks (and
 * between table rows, code lines or list items), then each page is rasterised with html2canvas
 * and written with jsPDF. This keeps Chinese text and complex editor styling intact without
 * embedding a CJK font, and never cuts a line of content at a page boundary.
 */

const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
const MARGIN = 40
const RENDER_WIDTH = 794
const RENDER_PADDING = 48
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2
const CONTENT_HEIGHT = PAGE_HEIGHT - MARGIN * 2
const RENDER_CONTENT_WIDTH = RENDER_WIDTH - RENDER_PADDING * 2
/** A page container uses the same width as the PDF content area, so heights map 1:1. */
const PAGE_CONTENT_HEIGHT_PX = CONTENT_HEIGHT * RENDER_CONTENT_WIDTH / CONTENT_WIDTH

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

function fitsInPage(page: HTMLElement, node: HTMLElement): boolean {
  page.appendChild(node)
  const fits = page.getBoundingClientRect().height <= PAGE_CONTENT_HEIGHT_PX + 0.5
  node.remove()
  return fits
}

interface SplitBlock {
  first: HTMLElement
  rest: HTMLElement | null
}

/**
 * Fills the remaining space on a page with as many table rows as fit, repeating the header on
 * the remainder. Row spans cannot be split safely, so those tables move to the next page.
 */
function splitTableToFit(table: HTMLTableElement, page: HTMLElement): SplitBlock | null {
  const rows = Array.from(table.rows)
  if (rows.some((row) => Array.from(row.cells).some((cell) => cell.rowSpan > 1))) return null
  const headerCount = table.tHead?.rows.length ??
    (rows[0] && Array.from(rows[0].cells).every((cell) => cell.tagName === 'TH') ? 1 : 0)
  const bodyRows = rows.slice(headerCount)
  if (bodyRows.length <= 1) return null

  const makeTable = (from: number, to: number): HTMLTableElement => {
    const shell = table.cloneNode(false) as HTMLTableElement
    const colgroup = table.querySelector(':scope > colgroup')
    if (colgroup) shell.appendChild(colgroup.cloneNode(true))
    const body = document.createElement('tbody')
    shell.appendChild(body)
    for (const row of rows.slice(0, headerCount)) body.appendChild(row.cloneNode(true))
    for (const row of bodyRows.slice(from, to)) body.appendChild(row.cloneNode(true))
    return shell
  }

  let low = 1
  let high = bodyRows.length
  let take = 0
  while (low <= high) {
    const middle = (low + high) >> 1
    if (fitsInPage(page, makeTable(0, middle))) {
      take = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  if (!take) return null
  return {
    first: makeTable(0, take),
    rest: take < bodyRows.length ? makeTable(take, bodyRows.length) : null,
  }
}

/** Long code fences flow across pages at line boundaries, never cutting through a line. */
function splitCodeToFit(pre: HTMLPreElement, page: HTMLElement): SplitBlock | null {
  const code = pre.querySelector(':scope > code')
  if (!code || code.childElementCount > 0) return null
  if (/(^|\s)language-mermaid(\s|$)/.test(code.className)) return null
  const lines = (code.textContent ?? '').split('\n')
  if (lines.length <= 1) return null

  const makeBlock = (from: number, to: number): HTMLPreElement => {
    const block = pre.cloneNode(false) as HTMLPreElement
    const codeClone = code.cloneNode(false) as HTMLElement
    codeClone.textContent = lines.slice(from, to).join('\n')
    block.appendChild(codeClone)
    return block
  }

  let low = 1
  let high = lines.length
  let take = 0
  while (low <= high) {
    const middle = (low + high) >> 1
    if (fitsInPage(page, makeBlock(0, middle))) {
      take = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  if (!take) return null
  return {
    first: makeBlock(0, take),
    rest: take < lines.length ? makeBlock(take, lines.length) : null,
  }
}

/** Lists fill the rest of a page between items; ordered lists keep their numbering. */
function splitListToFit(
  list: HTMLUListElement | HTMLOListElement,
  page: HTMLElement,
): SplitBlock | null {
  const items = Array.from(list.children).filter((child) => child.tagName === 'LI') as HTMLElement[]
  if (items.length <= 1) return null
  const ordered = list instanceof HTMLOListElement
  const start = ordered ? Number(list.getAttribute('start') ?? 1) : 1

  const makeList = (from: number, to: number): HTMLElement => {
    const shell = list.cloneNode(false) as HTMLUListElement | HTMLOListElement
    for (const item of items.slice(from, to)) shell.appendChild(item.cloneNode(true))
    if (ordered) shell.setAttribute('start', String(start + from))
    return shell
  }

  let low = 1
  let high = items.length
  let take = 0
  while (low <= high) {
    const middle = (low + high) >> 1
    if (fitsInPage(page, makeList(0, middle))) {
      take = middle
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  if (!take) return null
  return {
    first: makeList(0, take),
    rest: take < items.length ? makeList(take, items.length) : null,
  }
}

function splitToFit(block: HTMLElement, page: HTMLElement): SplitBlock | null {
  if (block instanceof HTMLTableElement) return splitTableToFit(block, page)
  if (block instanceof HTMLPreElement) return splitCodeToFit(block, page)
  if (block instanceof HTMLUListElement || block instanceof HTMLOListElement) {
    return splitListToFit(block, page)
  }
  return null
}

function isHeading(node: Element | null): boolean {
  return node instanceof HTMLElement && /^H[1-6]$/.test(node.tagName)
}

/** Fills each page with blocks (or parts of tables, code and lists) before starting the next. */
function paginate(article: HTMLElement): HTMLElement[] {
  const queue = Array.from(article.children) as HTMLElement[]
  const pages: HTMLElement[] = []
  let page = newPage()
  article.appendChild(page)
  pages.push(page)
  let newPageNext = false

  while (queue.length) {
    if (newPageNext) {
      page = newPage()
      article.appendChild(page)
      pages.push(page)
      newPageNext = false
    }
    const block = queue.shift()!
    page.appendChild(block)
    if (page.getBoundingClientRect().height <= PAGE_CONTENT_HEIGHT_PX + 0.5) continue
    page.removeChild(block)

    const split = splitToFit(block, page)
    if (split) {
      page.appendChild(split.first)
      if (split.rest) queue.unshift(split.rest)
      continue
    }
    if (page.childElementCount > 0) {
      // There may be enough room for this block on a fresh page.
      queue.unshift(block)
      const heading = page.lastElementChild
      if (heading && isHeading(heading) && page.childElementCount > 1) {
        page.removeChild(heading)
        queue.unshift(heading as HTMLElement)
      }
      page = newPage()
      article.appendChild(page)
      pages.push(page)
      continue
    }
    // A single unsplittable block is taller than a page; the renderer scales it to fit.
    page.appendChild(block)
    newPageNext = true
  }

  if (!pages[pages.length - 1]?.childElementCount) pages.pop()?.remove()
  return pages
}

export type PdfProgress = (detail: string, progress?: number) => void

export async function pdfFromHtml(
  title: string,
  contentHtml: string,
  onProgress?: PdfProgress,
): Promise<Blob> {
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
    await inlineImages(article)
    if (document.fonts?.ready) await document.fonts.ready

    onProgress?.('正在计算分页…', 0.12)
    const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true })
    pdf.setProperties({ title: title.trim() || '无标题' })
    const layoutPages = paginate(article)
    const total = layoutPages.length
    for (let index = 0; index < layoutPages.length; index++) {
      if (index > 0) pdf.addPage()
      const canvas = await html2canvas(layoutPages[index], {
        scale: 2,
        backgroundColor: '#ffffff',
        logging: false,
        useCORS: true,
        windowWidth: RENDER_WIDTH,
      })
      const image = canvas.toDataURL('image/jpeg', 0.92)
      let width = CONTENT_WIDTH
      let height = canvas.height * CONTENT_WIDTH / canvas.width
      if (height > CONTENT_HEIGHT + 0.5) {
        const scale = CONTENT_HEIGHT / height
        width *= scale
        height = CONTENT_HEIGHT
      }
      pdf.addImage(image, 'JPEG', MARGIN + (CONTENT_WIDTH - width) / 2, MARGIN, width, height)
      onProgress?.(`正在渲染第 ${index + 1} / ${total} 页…`, 0.15 + 0.75 * (index + 1) / total)
    }

    onProgress?.('正在生成 PDF 文件…', 0.93)
    const pageCount = pdf.getNumberOfPages()
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(150)
    for (let page = 1; page <= pageCount; page++) {
      pdf.setPage(page)
      pdf.text(`${page} / ${pageCount}`, PAGE_WIDTH / 2, PAGE_HEIGHT - 20, { align: 'center' })
    }
    const blob = pdf.output('blob')
    onProgress?.('导出完成', 1)
    return blob
  } finally {
    host.remove()
  }
}
