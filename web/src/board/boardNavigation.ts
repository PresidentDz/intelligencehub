/**
 * Zoom / fit / pan navigation math (PRD F-15, AC-15).
 *
 * Pure functions over the same world coordinates the canvas uses: a world point is drawn at
 * `world * scale + pan` inside the canvas viewport. `⌘0` resets to 100%, `Shift+1` fits all
 * visible content with a 24 world-unit margin, `Shift+2` fits the selection with the same
 * margin; both clamp the zoom to [10%, 400%]. An empty board fits to 100% centred on the
 * origin.
 */
import {
  connectorObstacles,
  connectorPath,
  connectorPathBox,
  nodeBounds,
  selectionBoxOf,
  unionBox,
  type BoardNode,
  type BoardRect,
  type Point,
} from './boardModel'
import { sectionVisualBox } from './boardSection'

export const ZOOM_MIN = 0.1
export const ZOOM_MAX = 4
export const FIT_PADDING = 24
/** A right-button move farther than this many screen pixels is a pan, not a context menu. */
export const RIGHT_DRAG_THRESHOLD = 3

export interface ViewportSize {
  width: number
  height: number
}

export interface ViewTransform {
  scale: number
  pan: Point
}

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return 1
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale))
}

/**
 * The visual box of one object: a connector by its actual (obstacle-avoiding) route, the
 * rest by its box. `all` supplies the obstacles the route was planned around (E12).
 */
export function objectVisualBox(node: BoardNode, all: readonly BoardNode[] = [node]): BoardRect {
  if (node.type === 'connector') {
    const path = connectorPath(node, connectorObstacles(all))
    if (!path.length) return nodeBounds(node)
    return connectorPathBox(path)
  }
  if (node.type === 'group') return selectionBoxOf(node, all)
  if (node.type === 'section') return sectionVisualBox(node)
  return nodeBounds(node)
}

/** The bounding box of every visible object on the board, or null for an empty board. */
export function contentBoundsOf(nodes: readonly BoardNode[]): BoardRect | null {
  const boxes: BoardRect[] = []
  for (const node of nodes) {
    if (node.type === 'group') continue
    boxes.push(objectVisualBox(node, nodes))
  }
  return boxes.length ? unionBox(boxes) : null
}

/** The bounding box of the selected objects, or null when none is selected. */
export function selectionBoundsOf(nodes: readonly BoardNode[], selection: readonly string[]): BoardRect | null {
  const byId = new Map(nodes.map((node) => [node.localId, node]))
  const boxes: BoardRect[] = []
  for (const localId of selection) {
    const node = byId.get(localId)
    if (!node) continue
    boxes.push(objectVisualBox(node, nodes))
  }
  return boxes.length ? unionBox(boxes) : null
}

/** The scale that fits `box` into `viewport` with `padding` world units on every side. */
export function fitScaleFor(viewport: ViewportSize, box: BoardRect, padding = FIT_PADDING): number {
  const usableWidth = Math.max(1, viewport.width - padding * 2)
  const usableHeight = Math.max(1, viewport.height - padding * 2)
  const width = Math.max(1e-6, box.width)
  const height = Math.max(1e-6, box.height)
  return clampZoom(Math.min(usableWidth / width, usableHeight / height))
}

/** The transform that centres `box` in the viewport at the given scale. */
export function centeredTransform(viewport: ViewportSize, box: BoardRect, scale: number): ViewTransform {
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  return {
    scale,
    pan: {
      x: viewport.width / 2 - centerX * scale,
      y: viewport.height / 2 - centerY * scale,
    },
  }
}

/** Fits a box into the viewport (24 world units margin, zoom clamped to [10%, 400%]). */
export function fitTransform(viewport: ViewportSize, box: BoardRect, padding = FIT_PADDING): ViewTransform {
  const scale = fitScaleFor(viewport, box, padding)
  return centeredTransform(viewport, box, scale)
}

/** `Shift+1`: all visible objects fit and centred; an empty board is 100% centred on origin. */
export function fitAllView(nodes: readonly BoardNode[], viewport: ViewportSize, padding = FIT_PADDING): ViewTransform {
  const box = contentBoundsOf(nodes)
  if (!box) return centeredTransform(viewport, { x: 0, y: 0, width: 0, height: 0 }, 1)
  return fitTransform(viewport, box, padding)
}

/** `Shift+2`: the selection fits and is centred; null when nothing is selected. */
export function fitSelectionView(
  nodes: readonly BoardNode[],
  selection: readonly string[],
  viewport: ViewportSize,
  padding = FIT_PADDING,
): ViewTransform | null {
  const box = selectionBoundsOf(nodes, selection)
  if (!box) return null
  return fitTransform(viewport, box, padding)
}

/** Changes the zoom while keeping the world point under the viewport centre fixed. */
export function zoomAtCenter(current: ViewTransform, viewport: ViewportSize, nextScale: number): ViewTransform {
  const scale = clampZoom(nextScale)
  const cx = viewport.width / 2
  const cy = viewport.height / 2
  const world = {
    x: (cx - current.pan.x) / current.scale,
    y: (cy - current.pan.y) / current.scale,
  }
  return {
    scale,
    pan: { x: cx - world.x * scale, y: cy - world.y * scale },
  }
}

/** `⌘0`: 100%, keeping the viewport centre fixed. */
export function zoomTo100(current: ViewTransform, viewport: ViewportSize): ViewTransform {
  return zoomAtCenter(current, viewport, 1)
}
