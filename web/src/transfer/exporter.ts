import { strToU8, zipSync, type Zippable } from 'fflate'
import { api, apiPath, downloadUploadedFile, UPLOADED_FILE } from '../api'
import { htmlToDoc, mapImages, pageToMarkdown } from './markdown'
import { safeName, saveBlob, type SaveTarget } from './files'
import { replaceBoardPlaceholders } from '../page/boardExportFallback'

interface ExportPage {
  id: number
  parentId: number | null
  title: string
  content: string
  position: number
}

interface ExportNode extends ExportPage {
  children: ExportNode[]
}

/** A page export result: a board that could not be drawn makes the file partial. */
export interface PageExportResult {
  partial: boolean
  rendered: number
  fallback: number
}

async function fetchTree(spaceKey: string, pageKey: string | null): Promise<ExportNode[]> {
  const query = pageKey == null ? '' : `?pageKey=${encodeURIComponent(pageKey)}`
  const { pages } = await api.get<{ pages: ExportPage[] }>(
    `/spaces/${encodeURIComponent(spaceKey)}/export${query}`)
  const nodes = new Map<number, ExportNode>(pages.map((p) => [p.id, { ...p, children: [] }]))
  const roots: ExportNode[] = []
  for (const node of nodes.values()) {
    const parent = node.parentId == null ? undefined : nodes.get(node.parentId)
    ;(parent ? parent.children : roots).push(node)
  }
  const sort = (list: ExportNode[]) => {
    list.sort((a, b) => a.position - b.position || a.id - b.id)
    list.forEach((n) => sort(n.children))
  }
  sort(roots)
  return roots
}

/** Exports one page as a .md file. Uploaded images are linked by absolute URL. */
export async function exportPageMarkdown(spaceKey: string, pageKey: string, target?: SaveTarget) {
  const [page] = await fetchTree(spaceKey, pageKey)
  if (!page) throw new Error('页面不存在')
  const doc = htmlToDoc(page.content)
  await mapImages(doc, async (src) => (src.startsWith('/') ? new URL(src, location.origin).href : src))
  const blob = new Blob([pageToMarkdown(page.title, doc)], { type: 'text/markdown;charset=utf-8' })
  if (target) await target.write(blob)
  else saveBlob(blob, `${safeName(page.title)}.md`)
}

/** Exports one page as a PDF. Rendering runs in the browser so Chinese fonts and styles survive. */
export async function exportPagePdf(
  spaceKey: string,
  pageKey: string,
  onProgress?: (detail: string, progress?: number) => void,
  target?: SaveTarget,
): Promise<PageExportResult> {
  const [page] = await fetchTree(spaceKey, pageKey)
  if (!page) throw new Error('页面不存在')
  const { pdfFromHtml } = await import('./pdf')
  const boardImages = boardRenderer(page.id)
  let result = { rendered: 0, fallback: 0 }
  const blob = await pdfFromHtml(page.title, page.content, {
    onProgress,
    boardImages: async (article) => { result = await replaceBoardPlaceholders(article, { render: boardImages }) },
  })
  if (target) {
    await target.write(blob, { boardImages: result })
    return { partial: result.fallback > 0, rendered: result.rendered, fallback: result.fallback }
  }
  const saved = saveBlob(blob, `${safeName(page.title)}.pdf`, { boardImages: result })
  return { partial: saved.partial, rendered: result.rendered, fallback: result.fallback }
}

/** Exports one page as an editable Word document. */
export async function exportPageDocx(
  spaceKey: string,
  pageKey: string,
  target?: SaveTarget,
): Promise<PageExportResult> {
  const [page] = await fetchTree(spaceKey, pageKey)
  if (!page) throw new Error('页面不存在')
  const { docxFromHtml } = await import('./docx')
  const boardImages = boardRenderer(page.id)
  let result = { rendered: 0, fallback: 0 }
  const blob = await docxFromHtml(page.title, page.content, {
    prepare: async (root) => { result = await replaceBoardPlaceholders(root, { render: boardImages }) },
  })
  if (target) {
    await target.write(blob, { boardImages: result })
    return { partial: result.fallback > 0, rendered: result.rendered, fallback: result.fallback }
  }
  const saved = saveBlob(blob, `${safeName(page.title)}.docx`, { boardImages: result })
  return { partial: saved.partial, rendered: result.rendered, fallback: result.fallback }
}

/** The PNG of a board for the page export (§6.6); a failed board becomes 「［画板］」. */
function boardRenderer(pageId: number) {
  return async (boardId: number): Promise<string | null> => {
    try {
      const res = await fetch(apiPath(`/pages/${pageId}/boards/${boardId}/export.png`), { credentials: 'include' })
      if (!res.ok) return null
      const blob = await res.blob()
      if (!blob.size) return null
      return await new Promise<string | null>((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
        reader.onerror = () => resolve(null)
        reader.readAsDataURL(blob)
      })
    } catch {
      return null
    }
  }
}

/**
 * Exports a page with its subpages (or the whole space when {@code pageId} is null) as a zip.
 * A page with subpages becomes "标题.md" plus a "标题/" folder, which is the layout the folder
 * import reads back. Uploaded images are bundled under assets/ and linked relatively.
 */
export async function exportZip(spaceKey: string, pageKey: string | null, zipName: string,
                                onProgress: (text: string) => void, target?: SaveTarget): Promise<number> {
  const roots = await fetchTree(spaceKey, pageKey)
  if (!roots.length) throw new Error('没有可导出的页面')
  const zip: Zippable = {}
  const assets: Zippable = {}
  const images = new Map<string, Promise<boolean>>()
  let done = 0

  async function write(nodes: ExportNode[], folder: Zippable, depth: number) {
    // The top level reserves "assets" for the bundled images.
    const used = new Set<string>(depth === 0 ? ['assets'] : [])
    const unique = (base: string) => {
      let name = base
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})`
      used.add(name.toLowerCase())
      return name
    }
    for (const node of nodes) {
      const name = unique(safeName(node.title))
      const doc = htmlToDoc(node.content)
      await mapImages(doc, async (src) => {
        const file = UPLOADED_FILE.exec(src)?.[1]
        if (!file) return src.startsWith('/') ? new URL(src, location.origin).href : src
        if (!images.has(file)) {
          images.set(file, downloadUploadedFile(file).then((bytes) => {
            assets[file] = [bytes, { level: 0 }]
            return true
          }, () => false))
        }
        return (await images.get(file)) ? `${'../'.repeat(depth)}assets/${file}` : new URL(src, location.origin).href
      })
      folder[`${name}.md`] = strToU8(pageToMarkdown(node.title, doc))
      onProgress(`正在导出 ${++done} 个页面`)
      if (node.children.length) {
        const sub: Zippable = {}
        folder[name] = sub
        await write(node.children, sub, depth + 1)
      }
    }
  }

  await write(roots, zip, 0)
  if (Object.keys(assets).length) zip.assets = assets
  onProgress('正在打包…')
  const data = zipSync(zip, { level: 6 })
  const blob = new Blob([data], { type: 'application/zip' })
  if (target) await target.write(blob)
  else saveBlob(blob, `${safeName(zipName)}.zip`)
  return done
}
