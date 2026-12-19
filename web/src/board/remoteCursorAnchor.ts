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
