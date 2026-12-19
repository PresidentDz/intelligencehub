/**
 * Geometry and scheduling helpers for anchoring remote collaboration overlays (carets,
 * selections, comment flags) to the article's scrolling content coordinates (T29).
 *
 * Kept DOM-free so the coordinate math and reflow coalescing rules can be exercised under
 * `npm run test:board`.
 */

export interface CursorPoint {
  top: number
  left: number
}

export interface RectLike {
  top: number
  left: number
}

export interface BoxRect {
  top: number
  left: number
  width: number
  height: number
}

export interface Bounds {
  top: number
  left: number
  right: number
  bottom: number
}

export function boundsOfRect(rect: BoxRect): Bounds {
  return { top: rect.top, left: rect.left, right: rect.left + rect.width, bottom: rect.top + rect.height }
}

/** Intersection of two axis-aligned bounds; null when they do not overlap. */
export function intersectBounds(a: Bounds, b: Bounds): Bounds | null {
  const top = Math.max(a.top, b.top)
  const left = Math.max(a.left, b.left)
  const right = Math.min(a.right, b.right)
  const bottom = Math.min(a.bottom, b.bottom)
  if (!(right > left && bottom > top)) return null
  if (!Number.isFinite(top) || !Number.isFinite(left) || !Number.isFinite(right) || !Number.isFinite(bottom)) {
    return null
  }
  return { top, left, right, bottom }
}

export function boundsToRect(bounds: Bounds): BoxRect {
  return {
    top: bounds.top,
    left: bounds.left,
    width: Math.max(0, bounds.right - bounds.left),
    height: Math.max(0, bounds.bottom - bounds.top),
  }
}

/**
 * Converts a viewport-space rectangle of bounds to the scroll container's content coordinates.
 * Overlay clipping bounds (a table wrapper's client box, the scroll viewport) use the same
 * coordinate space as the overlay marks themselves.
 */
export function boundsToContent(
  bounds: Bounds,
  containerViewport: RectLike,
  scroll: { top: number; left: number },
): Bounds {
  const dx = scroll.left - containerViewport.left
  const dy = scroll.top - containerViewport.top
  return {
    top: bounds.top + dy,
    left: bounds.left + dx,
    right: bounds.right + dx,
    bottom: bounds.bottom + dy,
  }
}

/** Clips a line/caret rectangle to visible bounds; the original object returns when unchanged. */
export function clipRectToBounds<T extends BoxRect>(rect: T, bounds: Bounds): T | null {
  const top = Math.max(rect.top, bounds.top)
  const left = Math.max(rect.left, bounds.left)
  const bottom = Math.min(rect.top + rect.height, bounds.bottom)
  const right = Math.min(rect.left + rect.width, bounds.right)
  const width = right - left
  const height = bottom - top
  if (!(width > 0 && height > 0)) return null
  if (!Number.isFinite(top) || !Number.isFinite(left) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return null
  }
  if (top === rect.top && left === rect.left && width === rect.width && height === rect.height) return rect
  return { top, left, width, height } as T
}

/**
 * Splits a rectangle around a hole (a sticky header/column cell painted over table body
 * content). The pieces partition the part of the rectangle outside the hole.
 */
export function subtractRect(rect: BoxRect, hole: BoxRect): BoxRect[] {
  if (!(rect.width > 0 && rect.height > 0)) return []
  if (!(hole.width > 0 && hole.height > 0)) return [rect]
  const rLeft = rect.left
  const rRight = rect.left + rect.width
  const rTop = rect.top
  const rBottom = rect.top + rect.height
  const iLeft = Math.max(rLeft, hole.left)
  const iRight = Math.min(rRight, hole.left + hole.width)
  const iTop = Math.max(rTop, hole.top)
  const iBottom = Math.min(rBottom, hole.top + hole.height)
  if (!(iRight > iLeft && iBottom > iTop)) return [rect]
  const pieces: BoxRect[] = []
  if (iTop > rTop) pieces.push({ top: rTop, left: rLeft, width: rect.width, height: iTop - rTop })
  if (rBottom > iBottom) pieces.push({ top: iBottom, left: rLeft, width: rect.width, height: rBottom - iBottom })
  if (iLeft > rLeft) pieces.push({ top: iTop, left: rLeft, width: iLeft - rLeft, height: iBottom - iTop })
  if (rRight > iRight) pieces.push({ top: iTop, left: iRight, width: rRight - iRight, height: iBottom - iTop })
  return pieces.filter(piece => piece.width > 0.01 && piece.height > 0.01)
}

/** Clips a rectangle to bounds and removes sticky-cell holes; returns the visible fragments. */
export function clipRectExcluding(
  rect: BoxRect,
  bounds: Bounds,
  holes: readonly BoxRect[] = [],
): BoxRect[] {
  const clipped = clipRectToBounds(rect, bounds)
  if (!clipped) return []
  let pieces: BoxRect[] = [clipped]
  for (const hole of holes) {
    if (!hole || !(hole.width > 0 && hole.height > 0)) continue
    const next: BoxRect[] = []
    for (const piece of pieces) next.push(...subtractRect(piece, hole))
    pieces = next
    if (!pieces.length) break
  }
  return pieces.filter(piece => piece.width > 0.01 && piece.height > 0.01)
}

export function rectsOverlap(a: BoxRect, b: BoxRect): boolean {
  return a.left < b.left + b.width && a.left + a.width > b.left &&
    a.top < b.top + b.height && a.top + a.height > b.top
}

export interface CaretBoxLike {
  top: number
  left: number
  height: number
  width?: number
}

export interface CaretClipResult {
  top: number
  left: number
  width: number
  height: number
  /** True when bounds or a sticky cell trimmed the caret (the name tag should be hidden). */
  clipped: boolean
  /** True when a sticky cell overlaps the caret. */
  occluded: boolean
}

/**
 * Clips a thin caret against the visible bounds and removes sticky-cell occluders. A caret
 * split by an occluder keeps its largest visible vertical segment.
 */
export function clipCaretRect(
  caret: CaretBoxLike,
  bounds: Bounds,
  holes: readonly BoxRect[] = [],
): CaretClipResult | null {
  const width = caret.width ?? 2
  const origTop = caret.top
  const origLeft = caret.left
  const origBottom = origTop + caret.height
  const origRight = origLeft + width
  if (!(origBottom > origTop && origRight > origLeft)) return null
  const clippedLeft = Math.max(origLeft, bounds.left)
  const clippedRight = Math.min(origRight, bounds.right)
  if (!(clippedRight > clippedLeft)) return null
  const clippedTop = Math.max(origTop, bounds.top)
  const clippedBottom = Math.min(origBottom, bounds.bottom)
  if (!(clippedBottom > clippedTop)) return null
  let occluded = false
  let segments: { top: number; bottom: number }[] = [{ top: clippedTop, bottom: clippedBottom }]
  for (const hole of holes) {
    if (!hole || !(hole.width > 0 && hole.height > 0)) continue
    const hLeft = hole.left
    const hRight = hole.left + hole.width
    const hTop = hole.top
    const hBottom = hole.top + hole.height
    if (!(hRight > origLeft && hLeft < origRight)) continue
    if (hBottom > origTop && hTop < origBottom) occluded = true
    const next: { top: number; bottom: number }[] = []
    for (const segment of segments) {
      if (!(hBottom > segment.top && hTop < segment.bottom)) {
        next.push(segment)
        continue
      }
      if (hTop > segment.top) next.push({ top: segment.top, bottom: Math.min(segment.bottom, hTop) })
      if (hBottom < segment.bottom) next.push({ top: Math.max(segment.top, hBottom), bottom: segment.bottom })
    }
    segments = next
    if (!segments.length) break
  }
  if (!segments.length) return null
  let best = segments[0]
  for (const segment of segments) {
    if (segment.bottom - segment.top > best.bottom - best.top) best = segment
  }
  const clipped = Math.abs(clippedLeft - origLeft) > 0.01 ||
    Math.abs(clippedRight - origRight) > 0.01 ||
    Math.abs(best.top - origTop) > 0.01 ||
    Math.abs(best.bottom - origBottom) > 0.01
  return {
    top: best.top,
    left: clippedLeft,
    width: clippedRight - clippedLeft,
    height: best.bottom - best.top,
    clipped,
    occluded,
  }
}

/** CSS `clip-path: inset(...)` that clips an overlay box (and its name tag) to content bounds. */
export function overlayClipPath(rect: BoxRect, bounds: { top: number; left: number; width: number; height: number }): string {
  const top = bounds.top - rect.top
  const left = bounds.left - rect.left
  const right = rect.left + rect.width - (bounds.left + bounds.width)
  const bottom = rect.top + rect.height - (bounds.top + bounds.height)
  return `inset(${top}px ${right}px ${bottom}px ${left}px)`
}

/** Converts a viewport-space point to the scroll container's content coordinates. */
export function viewportPointToContent(
  viewportPoint: RectLike,
  containerViewport: RectLike,
  scroll: { top: number; left: number },
): CursorPoint {
  return {
    top: viewportPoint.top - containerViewport.top + scroll.top,
    left: viewportPoint.left - containerViewport.left + scroll.left,
  }
}

export interface StickyDisplacement {
  dx: number
  dy: number
}

export const NO_STICKY_DISPLACEMENT: StickyDisplacement = { dx: 0, dy: 0 }

/**
 * How far a `position: sticky` element's rendered box is displaced from its natural flow
 * box. Subtracting it recovers the element's article-content position, so a remote caret
 * inside a sticky table row/column does not stay pinned to the viewport while the reader
 * scrolls.
 */
export function stickyDisplacement(visual: RectLike, natural: RectLike): StickyDisplacement {
  const dx = visual.left - natural.left
  const dy = visual.top - natural.top
  return Number.isFinite(dx) && Number.isFinite(dy) ? { dx, dy } : NO_STICKY_DISPLACEMENT
}

/** Removes a sticky displacement from a viewport-space box; the box keeps its size. */
export function removeStickyDisplacement<T extends RectLike>(rect: T, shift: StickyDisplacement): T {
  if (!shift.dx && !shift.dy) return rect
  // Do not spread the input: DOMRect exposes top/left/width/height as prototype getters, and
  // a spread would drop width/height (leaving selection boxes with undefined size).
  const source = rect as unknown as { width?: unknown; height?: unknown }
  const moved: RectLike & { width?: number; height?: number } = {
    top: rect.top - shift.dy,
    left: rect.left - shift.dx,
  }
  if (typeof source.width === 'number') moved.width = source.width
  if (typeof source.height === 'number') moved.height = source.height
  return moved as T
}

/** Natural left edge of a cell: its row's left edge plus the preceding cells' widths. */
export function naturalCellLeft(rowLeft: number, precedingWidths: readonly number[]): number {
  let left = rowLeft
  for (const width of precedingWidths) {
    if (Number.isFinite(width)) left += width
  }
  return left
}

export interface RecomputeTimers {
  setTimeout(callback: () => void, delayMs: number): unknown
  clearTimeout(handle: unknown): void
  now(): number
}

const defaultTimers: RecomputeTimers = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
}

export interface TrailingRecomputeOptions {
  /** Quiet period after the last trigger before running. */
  delayMs: number
  /** Hard deadline after the first trigger of a burst; the refresh budget is ≤300ms. */
  maxDelayMs: number
  timers?: RecomputeTimers
}

export interface TrailingRecompute {
  trigger(): void
  cancel(): void
  readonly pending: boolean
}

/**
 * Coalesces a stream of layout-change signals into one trailing recompute. A continuous
 * stream (a preview resizing or an image decoding in steps) still fires within
 * `maxDelayMs`, so the cursor refresh keeps its ≤300ms budget without measuring on every
 * mutation.
 */
export function createTrailingRecompute(
  run: () => void,
  options: TrailingRecomputeOptions,
): TrailingRecompute {
  const timers = options.timers ?? defaultTimers
  const delayMs = Math.max(0, Number.isFinite(options.delayMs) ? options.delayMs : 0)
  const maxDelayMs = Math.max(delayMs, Number.isFinite(options.maxDelayMs) ? options.maxDelayMs : delayMs)
  let timer: unknown
  let scheduled = false
  let firstAt = 0

  const fire = () => {
    if (!scheduled) return
    scheduled = false
    timer = undefined
    run()
  }

  return {
    trigger() {
      const now = timers.now()
      if (!scheduled) {
        scheduled = true
        firstAt = now
        timer = timers.setTimeout(fire, delayMs)
        return
      }
      if (now - firstAt >= maxDelayMs) {
        timers.clearTimeout(timer)
        fire()
        return
      }
      timers.clearTimeout(timer)
      const remaining = Math.max(0, maxDelayMs - (now - firstAt))
      timer = timers.setTimeout(fire, Math.min(delayMs, remaining))
    },
    cancel() {
      if (timer !== undefined) timers.clearTimeout(timer)
      timer = undefined
      scheduled = false
    },
    get pending() {
      return scheduled
    },
  }
}
