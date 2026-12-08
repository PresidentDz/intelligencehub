import { inlineImages } from './binary'

/**
 * Renders an article as a PDF in the browser. Each chunk of the document is rasterised with
 * html2canvas and laid out on A4 pages with jsPDF, which keeps Chinese text and complex
 * editor styling intact without embedding a CJK font. Chunks are capped so a long page never
 * exceeds the browser's canvas height limit.
 */

const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
const MARGIN = 40
const RENDER_WIDTH = 794
const MAX_CHUNK_HEIGHT = 2600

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

function newChunk(): HTMLElement {  const chunk = document.createElement('div')
  chunk.className = 'doc-body pdf-chunk'
  chunk.style.display = 'flow-root'
  chunk.style.width = '100%'
  return chunk
}

/** Groups top-level blocks so each html2canvas call stays within a safe canvas size. */
function buildChunks(root: HTMLElement): HTMLElement[] {
  const blocks = Array.from(root.children)
  const chunks: HTMLElement[] = []
  let current = newChunk()
  root.appendChild(current)
  chunks.push(current)
  for (const block of blocks) {
    current.appendChild(block)
    if (current.getBoundingClientRect().height >= MAX_CHUNK_HEIGHT && current.childElementCount > 1) {
      current = newChunk()
      root.appendChild(current)
      chunks.push(current)
    }
  }
  if (!current.childElementCount) {
    current.remove()
    chunks.pop()
  }
  return chunks
}

export interface PdfRenderOptions {
  /** Takes over the board placeholders of the article before it is drawn (§6.6). */
  boardImages?: (article: HTMLElement) => Promise<unknown>
}

export async function pdfFromHtml(title: string, contentHtml: string, options: PdfRenderOptions = {}): Promise<Blob> {
  const [{ jsPDF }, html2canvasModule] = await Promise.all([import('jspdf'), import('html2canvas')])
  const html2canvas = html2canvasModule.default

  const host = document.createElement('div')
  host.style.cssText = [
    'position:fixed',
    'left:-10000px',
    'top:0',
    `width:${RENDER_WIDTH}px`,
    'padding:48px',
    'box-sizing:border-box',
    'background:#ffffff',
    'pointer-events:none',
    'z-index:-1',
  ].join(';')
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
    await renderMermaid(article)
    if (options.boardImages) await options.boardImages(article)
    await inlineImages(article)
    if (document.fonts?.ready) await document.fonts.ready

    const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true })
    pdf.setProperties({ title: title.trim() || '无标题' })
    const contentWidth = PAGE_WIDTH - MARGIN * 2
    let y = MARGIN

    const chunks = buildChunks(article)
    for (const chunk of chunks) {
      const canvas = await html2canvas(chunk, {
        scale: 2,
        backgroundColor: '#ffffff',
        logging: false,
        useCORS: true,
        windowWidth: RENDER_WIDTH,
      })
      const image = canvas.toDataURL('image/jpeg', 0.92)
      const height = canvas.height * contentWidth / canvas.width

      // Avoid starting a page with only a few points of a chunk.
      if (y > MARGIN && PAGE_HEIGHT - MARGIN - y < 80) {
        pdf.addPage()
        y = MARGIN
      }
      let left = height
      let offset = 0
      while (left > 0.5) {
        const space = PAGE_HEIGHT - MARGIN - y
        if (space <= 1) {
          pdf.addPage()
          y = MARGIN
          continue
        }
        pdf.addImage(image, 'JPEG', MARGIN, y - offset, contentWidth, height)
        const take = Math.min(left, space)
        left -= take
        offset += take
        y += take
        if (left > 0.5) {
          pdf.addPage()
          y = MARGIN
        }
      }
    }

    const pages = pdf.getNumberOfPages()
    pdf.setFont('helvetica', 'normal')
    pdf.setFontSize(9)
    pdf.setTextColor(150)
    for (let page = 1; page <= pages; page++) {
      pdf.setPage(page)
      pdf.text(`${page} / ${pages}`, PAGE_WIDTH / 2, PAGE_HEIGHT - 20, { align: 'center' })
    }
    return pdf.output('blob')
  } finally {
    host.remove()
  }
}
