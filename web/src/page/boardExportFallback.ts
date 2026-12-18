/**
 * Board placeholders in an exported page (PRD §6.6, EXT-1).
 *
 * A page export is built from the stored HTML, which only has `<div data-type="board">`. The
 * board is rendered to a PNG first and put in place of the placeholder. A board that cannot be
 * rendered becomes the text 「［画板］」: one failed board never fails the whole export.
 */
import { BOARD_EXPORT_FALLBACK } from '../board/BoardExport'

export interface BoardExportOptions {
  /** Fetches the PNG of a board as a data URL; null when the board has nothing to draw. */
  render: (boardId: number) => Promise<string | null>
  /** How many boards are rendered at the same time. */
  concurrency?: number
}

export interface BoardExportResult {
  rendered: number
  fallback: number
}

function boardPlaceholders(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-type="board"]'))
}

/** The placeholder text for a board that could not be drawn. */
export function fallbackElement(doc: Document, boardId: number): HTMLElement {
  const block = doc.createElement('p')
  block.className = 'board-export-fallback'
  block.setAttribute('data-board-id', String(boardId))
  block.textContent = BOARD_EXPORT_FALLBACK
  return block
}

/**
 * Replaces every board placeholder of `root` with its PNG, or with the fallback text. The
 * returned counts are evidence for the export; the promise never rejects for a board.
 */
export async function replaceBoardPlaceholders(root: HTMLElement, options: BoardExportOptions): Promise<BoardExportResult> {
  const holders = boardPlaceholders(root)
  let rendered = 0
  let fallback = 0
  const queue = [...holders]
  const workers = Math.max(1, Math.min(options.concurrency ?? 3, queue.length || 1))
  const run = async () => {
    for (;;) {
      const holder = queue.shift()
      if (!holder) return
      const rawId = Number(holder.getAttribute('data-board-id'))
      const boardId = Number.isFinite(rawId) && rawId > 0 ? rawId : 0
      let dataUrl: string | null = null
      if (boardId) {
        try {
          dataUrl = await options.render(boardId)
        } catch {
          dataUrl = null
        }
      }
      if (dataUrl) {
        const img = root.ownerDocument.createElement('img')
        img.src = dataUrl
        img.alt = holder.getAttribute('aria-label') || '画板'
        img.className = 'board-export-image'
        img.style.maxWidth = '100%'
        holder.replaceWith(img)
        rendered += 1
      } else {
        holder.replaceWith(fallbackElement(root.ownerDocument, boardId))
        fallback += 1
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, run))
  return { rendered, fallback }
}

/** Tells the export code whether a page has a board placeholder at all (no board: no work). */
export function hasBoardPlaceholders(html: string): boolean {
  return /data-type\s*=\s*["']board["']/i.test(html)
}
