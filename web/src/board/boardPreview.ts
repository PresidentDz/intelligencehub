/**
 * Embedded preview layout/zoom and editor viewport memory helpers
 * (PRD board-section-and-exit-view F-18, F-19, F-20).
 *
 * Pure functions: the board block computes the fit layout from the content bounding box,
 * the preview toolbar steps the zoom around the bounding box centre, and the full screen
 * editor remembers its scale/pan per board for the page session (in memory only, a page
 * refresh clears it). Nothing here touches the DOM, so the formulas can be unit tested.
 */
import type { BoardNode, BoardRect, Point } from './boardModel'
import { contentBoundsOf } from './boardNavigation'

/** Preview inner padding on every side, in CSS px (PRD §5.2 `pad=16`). */
export const PREVIEW_PADDING = 16
/** Smallest (and empty board) preview height, in CSS px. */
export const PREVIEW_MIN_HEIGHT = 120
/** Largest preview height, in CSS px; the viewport may lower it to 2× its height. */
export const PREVIEW_MAX_HEIGHT = 640
/** The document body content width is treated as at least this wide (PRD §5.2). */
export const PREVIEW_MIN_WIDTH = 280
/** Manual preview zoom range and step (PRD F-19). */
export const PREVIEW_ZOOM_MIN = 0.1
export const PREVIEW_ZOOM_MAX = 4
export const PREVIEW_ZOOM_STEP = 1.5
/** Content changes refresh the preview after this debounce (PRD F-18: at most 300 ms). */
export const PREVIEW_REFRESH_DEBOUNCE_MS = 120

export interface PreviewLayoutInput {
  nodes: readonly BoardNode[]
  /** The document body content width in CSS px; clamped to at least 280. */
  width: number
  /** The browser viewport height in CSS px (caps the preview at 2× it). */
  viewportHeight: number
}

export interface PreviewLayout {
  /** True when the board has no visible content (empty state, 120 px, 100%). */
  empty: boolean
  /** Effective preview width in CSS px. */
  width: number
  /** Preview height in CSS px, between 120 and `maxHeight`. */
  height: number
  /** The fit scale (not clamped to the manual 10%..400% zoom range). */
  scaleFit: number
  /** Pan that centres the content bounding box in the preview box (`world * scale + pan`). */
  pan: Point
  /** Content bounding box, `null` for an empty board. */
  bbox: BoardRect | null
  /** `min(640, 2 × viewportHeight)` as written in PRD §5.2. */
  maxHeight: number
}

/** The PRD height cap: `min(640px, 2 × viewport height)`. */
export function previewMaxHeight(viewportHeight: number): number {
  const height = Number.isFinite(viewportHeight) ? Math.max(0, viewportHeight) : 0
  return Math.min(PREVIEW_MAX_HEIGHT, height * 2)
}

/** The preview width: the document content width, at least 280 px. */
export function previewWidth(width: number): number {
  if (!Number.isFinite(width)) return PREVIEW_MIN_WIDTH
  return Math.max(PREVIEW_MIN_WIDTH, width)
}

/** Pan that maps the bounding box centre to the centre of a `width × height` box. */
export function previewPanForBox(bbox: BoardRect, scale: number, width: number, height: number): Point {
  return {
    x: width / 2 - (bbox.x + bbox.width / 2) * scale,
    y: height / 2 - (bbox.y + bbox.height / 2) * scale,
  }
}

/**
 * The embedded preview's fit layout (PRD §5.2):
 *
 * - empty board: height 120, scale 100%, centred on the world origin;
 * - otherwise `s0 = min(1, (W-32) / max(bbox.w, 1))`, `h0 = ceil(bbox.h × s0) + 32`;
 * - when `h0 ≤ H_max`: `height = max(120, h0)`, `scaleFit = s0`;
 * - otherwise `height = H_max`, `scaleFit = min((W-32)/bbox.w, (H_max-32)/bbox.h)`.
 */
export function computePreviewLayout(input: PreviewLayoutInput): PreviewLayout {
  const width = previewWidth(input.width)
  const rawMaxHeight = previewMaxHeight(input.viewportHeight)
  // A viewport shorter than 60 px would put the cap under the 120 px minimum; the minimum wins.
  const maxHeight = Math.max(PREVIEW_MIN_HEIGHT, rawMaxHeight)
  const bbox = contentBoundsOf([...input.nodes])
  if (!bbox) {
    const origin: BoardRect = { x: 0, y: 0, width: 0, height: 0 }
    return {
      empty: true,
      width,
      height: PREVIEW_MIN_HEIGHT,
      scaleFit: 1,
      pan: previewPanForBox(origin, 1, width, PREVIEW_MIN_HEIGHT),
      bbox: null,
      maxHeight: rawMaxHeight,
    }
  }
  const availableWidth = Math.max(1, width - PREVIEW_PADDING * 2)
  const boxWidth = Math.max(bbox.width, 1)
  const boxHeight = Math.max(bbox.height, 1)
  const fitWidthScale = Math.min(1, availableWidth / boxWidth)
  const heightAtWidth = Math.ceil(bbox.height * fitWidthScale) + PREVIEW_PADDING * 2
  let height: number
  let scaleFit: number
  if (heightAtWidth <= maxHeight) {
    height = Math.max(PREVIEW_MIN_HEIGHT, heightAtWidth)
    scaleFit = fitWidthScale
  } else {
    height = maxHeight
    const usableHeight = Math.max(1, maxHeight - PREVIEW_PADDING * 2)
    scaleFit = Math.min(availableWidth / boxWidth, usableHeight / boxHeight)
  }
  return {
    empty: false,
    width,
    height,
    scaleFit,
    pan: previewPanForBox(bbox, scaleFit, width, height),
    bbox,
    maxHeight: rawMaxHeight,
  }
}

/** Clamps a manual/remembered zoom into the PRD range 10%..400%. */
export function clampPreviewZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, scale))
}

/** One toolbar zoom step: ×1.5 in, ÷1.5 out, clamped to 10%..400%. */
export function stepPreviewZoom(scale: number, direction: 'in' | 'out'): number {
  const current = Number.isFinite(scale) && scale > 0 ? scale : 1
  const next = direction === 'in' ? current * PREVIEW_ZOOM_STEP : current / PREVIEW_ZOOM_STEP
  return clampPreviewZoom(next)
}

export function previewCanZoomIn(scale: number): boolean {
  return Number.isFinite(scale) && scale < PREVIEW_ZOOM_MAX - 1e-9
}

export function previewCanZoomOut(scale: number): boolean {
  return Number.isFinite(scale) && scale > PREVIEW_ZOOM_MIN + 1e-9
}

/** The toolbar's percentage label: `round(scale × 100)%`. */
export function previewPercent(scale: number): string {
  const value = Number.isFinite(scale) ? scale : 1
  return `${Math.round(value * 100)}%`
}

export interface PreviewView {
  scale: number
  pan: Point
  percent: string
  canZoomIn: boolean
  canZoomOut: boolean
}

/**
 * The preview view to draw: the fit view when `manualScale` is `null`, otherwise the manual
 * zoom kept around the (possibly new) content bounding box centre. An empty board is
 * always 100% and neither zoom button applies (PRD §5.2).
 */
export function resolvePreviewView(layout: PreviewLayout, manualScale: number | null): PreviewView {
  if (layout.empty || !layout.bbox) {
    return {
      scale: 1,
      pan: layout.pan,
      percent: previewPercent(1),
      canZoomIn: false,
      canZoomOut: false,
    }
  }
  const scale = manualScale != null && Number.isFinite(manualScale)
    ? clampPreviewZoom(manualScale)
    : layout.scaleFit
  return {
    scale,
    pan: previewPanForBox(layout.bbox, scale, layout.width, layout.height),
    percent: previewPercent(scale),
    canZoomIn: previewCanZoomIn(scale),
    canZoomOut: previewCanZoomOut(scale),
  }
}

// ---------------------------------------------------------------------------------------
// Editor viewport memory (PRD F-20): scale/pan per board for the page session only.
// ---------------------------------------------------------------------------------------

export interface BoardViewport {
  scale: number
  pan: Point
}

/** Accepts only a finite, positive scale and finite pan; returns a detached copy. */
export function normalizeBoardViewport(view: unknown): BoardViewport | null {
  if (!view || typeof view !== 'object') return null
  const raw = view as { scale?: unknown; pan?: { x?: unknown; y?: unknown } | null }
  const scale = Number(raw.scale)
  const x = Number(raw.pan?.x)
  const y = Number(raw.pan?.y)
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) return null
  return {
    scale: Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, scale)),
    pan: { x, y },
  }
}

export interface BoardViewportMemory {
  remember(boardId: number, view: BoardViewport | { scale: number; pan: Point }): void
  recall(boardId: number): BoardViewport | null
  forget(boardId: number): void
  clear(): void
  size(): number
}

/** An in-memory, per-board viewport map; a page refresh starts with a fresh instance. */
export function createBoardViewportMemory(): BoardViewportMemory {
  const views = new Map<number, BoardViewport>()
  return {
    remember(boardId, view) {
      if (!Number.isFinite(boardId)) return
      const normalized = normalizeBoardViewport(view)
      if (!normalized) return
      views.set(boardId, normalized)
    },
    recall(boardId) {
      if (!Number.isFinite(boardId)) return null
      const view = views.get(boardId)
      return view ? { scale: view.scale, pan: { ...view.pan } } : null
    },
    forget(boardId) {
      views.delete(boardId)
    },
    clear() {
      views.clear()
    },
    size() {
      return views.size
    },
  }
}
