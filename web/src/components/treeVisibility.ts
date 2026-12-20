import type { TreePage } from '../types'

export interface TreeRevealMetrics {
  scrollTop: number
  rowTop: number
  rowBottom: number
  viewportTop: number
  viewportBottom: number
}

export interface TreeRevealResult {
  found: boolean
  changed: boolean
  scroller: HTMLElement | null
  scrollTop: number | null
}

/** Resolve the route's opaque (or legacy numeric) key to the page id used by the tree. */
export function resolveTreePageId(
  key: unknown,
  pages: Pick<TreePage, 'id' | 'publicId'>[],
): number | null {
  if (typeof key !== 'string' || !key) return null
  const byPublicId = pages.find((page) => page.publicId === key)
  if (byPublicId) return byPublicId.id
  if (!/^\d+$/.test(key)) return null
  return pages.find((page) => page.id === Number(key))?.id ?? null
}

/**
 * Return the minimal scrollTop change that puts the row inside the viewport, or null when
 * the row is already fully visible. Values use viewport coordinates, so a sticky header's
 * bottom can be passed as viewportTop.
 */
export function scrollTopToReveal(metrics: TreeRevealMetrics): number | null {
  const { scrollTop, rowTop, rowBottom, viewportTop, viewportBottom } = metrics
  if (rowTop >= viewportTop && rowBottom <= viewportBottom) return null
  if (rowTop < viewportTop) {
    return Math.max(0, scrollTop - (viewportTop - rowTop))
  }
  return scrollTop + (rowBottom - viewportBottom)
}

/**
 * Bring the active page row into the sidebar's own scroll viewport without moving the
 * article or reserving space under the sticky space header.
 */
export function revealTreeRow(root: HTMLElement | null, pageId: number): TreeRevealResult {
  const row = root?.querySelector<HTMLElement>(`.tree-row[data-page-id="${pageId}"]`)
  if (!row) return { found: false, changed: false, scroller: null, scrollTop: null }
  const scroller = row.closest<HTMLElement>('.sidebar-section')
  if (!scroller) return { found: false, changed: false, scroller: null, scrollTop: null }
  const stickyHeader = row.closest<HTMLElement>('.space-group')?.querySelector<HTMLElement>('.space-entry')

  // A browser can clamp the first scrollTop when a long tree replaces a shorter one, which
  // may leave the target under the sticky header. Re-read the geometry and correct it.
  const applied: number[] = [scroller.scrollTop]
  let changed = false
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const scrollerRect = scroller.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    const stickyBottom = stickyHeader?.getBoundingClientRect().bottom ?? scrollerRect.top
    const nextScrollTop = scrollTopToReveal({
      scrollTop: scroller.scrollTop,
      rowTop: rowRect.top,
      rowBottom: rowRect.bottom,
      viewportTop: Math.max(scrollerRect.top, stickyBottom),
      viewportBottom: scrollerRect.bottom,
    })
    if (nextScrollTop == null) break
    const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    const clamped = Math.min(maxScrollTop, Math.max(0, nextScrollTop))
    if (Math.abs(clamped - scroller.scrollTop) < 0.01) break
    if (applied.some((position) => Math.abs(position - clamped) < 0.01)) break
    scroller.scrollTop = clamped
    applied.push(clamped)
    changed = true
  }
  return {
    found: true,
    changed,
    scroller,
    scrollTop: changed ? scroller.scrollTop : null,
  }
}
