/**
 * Viewport placement for table-toolbar popovers (AC-12).
 *
 * The table toolbar is positioned by Floating UI through the Tiptap BubbleMenu. Its
 * popovers are rendered with `position: fixed` so they can use the same viewport
 * geometry without depending on an ancestor's overflow or offsetParent. Keeping this
 * calculation DOM-free makes the edge/flip rules directly testable.
 */

export interface PlacementRect {
  top: number
  bottom: number
  left: number
  right: number
}

export interface PlacementSize {
  width: number
  height: number
}

export interface ToolbarPopoverPlacementInput {
  trigger: PlacementRect
  panel: PlacementSize
  viewport: PlacementRect
  /** Current text/CellSelection rectangle; used only to prefer the side away from it. */
  selection?: PlacementRect | null
  align?: 'left' | 'right'
  margin?: number
  gap?: number
}

export interface ToolbarPopoverPlacement {
  side: 'above' | 'below'
  top: number
  left: number
  maxHeight: number
  maxWidth: number
}

const MIN_USABLE_PANEL_HEIGHT = 120

function finite(value: number): boolean {
  return Number.isFinite(value)
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.max(min, Math.min(max, value))
}

function horizontalBounds(
  input: ToolbarPopoverPlacementInput,
  margin: number,
): { left: number; right: number; width: number } {
  const viewportLeft = finite(input.viewport.left) ? input.viewport.left : 0
  const viewportRight = finite(input.viewport.right) ? input.viewport.right : viewportLeft
  const left = Math.min(viewportLeft, viewportRight) + margin
  const right = Math.max(viewportLeft, viewportRight) - margin
  return { left, right, width: Math.max(0, right - left) }
}

function verticalBounds(
  input: ToolbarPopoverPlacementInput,
  margin: number,
): { top: number; bottom: number; height: number } {
  const viewportTop = finite(input.viewport.top) ? input.viewport.top : 0
  const viewportBottom = finite(input.viewport.bottom) ? input.viewport.bottom : viewportTop
  const top = Math.min(viewportTop, viewportBottom) + margin
  const bottom = Math.max(viewportTop, viewportBottom) - margin
  return { top, bottom, height: Math.max(0, bottom - top) }
}

function preferredSide(
  input: ToolbarPopoverPlacementInput,
  bounds: { top: number; bottom: number },
  gap: number,
  panelHeight: number,
): 'above' | 'below' {
  const selection = input.selection
  if (selection) {
    // Keep the popover on the side of the toolbar away from the selected text so the
    // selected cells/words remain visible while a palette or style menu is open.
    if (input.trigger.bottom <= selection.top + 0.5) return 'above'
    if (input.trigger.top >= selection.bottom - 0.5) return 'below'
  }
  const above = availableHeight('above', input.trigger, bounds, gap)
  const below = availableHeight('below', input.trigger, bounds, gap)
  if (below >= panelHeight) return 'below'
  if (above >= panelHeight) return 'above'
  return above > below ? 'above' : 'below'
}

function availableHeight(
  side: 'above' | 'below',
  trigger: PlacementRect,
  bounds: { top: number; bottom: number },
  gap: number,
): number {
  return side === 'above'
    ? Math.max(0, trigger.top - gap - bounds.top)
    : Math.max(0, bounds.bottom - (trigger.bottom + gap))
}

interface VerticalCandidate {
  top: number
  maxHeight: number
}

function verticalCandidate(
  side: 'above' | 'below',
  input: ToolbarPopoverPlacementInput,
  bounds: { top: number; bottom: number },
  gap: number,
  panelHeight: number,
): VerticalCandidate {
  if (side === 'above') {
    let anchorBottom = input.trigger.top - gap
    // The toolbar sits below the selection: when flipping above the toolbar, keep
    // the panel above the selection as well instead of covering it.
    if (input.selection && input.trigger.top >= input.selection.bottom - 0.5) {
      anchorBottom = Math.min(anchorBottom, input.selection.top - gap)
    }
    const maxHeight = Math.max(0, Math.min(bounds.bottom - bounds.top, anchorBottom - bounds.top))
    return {
      maxHeight,
      top: Math.max(bounds.top, anchorBottom - Math.min(panelHeight, maxHeight)),
    }
  }

  let anchorTop = input.trigger.bottom + gap
  // The toolbar sits above the selection: when flipping below the toolbar, start
  // the panel below the selection rather than over the selected text.
  if (input.selection && input.trigger.bottom <= input.selection.top + 0.5) {
    anchorTop = Math.max(anchorTop, input.selection.bottom + gap)
  }
  const maxHeight = Math.max(0, Math.min(bounds.bottom - bounds.top, bounds.bottom - anchorTop))
  return {
    maxHeight,
    top: Math.min(
      Math.max(bounds.top, bounds.bottom - Math.min(panelHeight, maxHeight)),
      anchorTop,
    ),
  }
}

function chooseVerticalCandidate(
  input: ToolbarPopoverPlacementInput,
  bounds: { top: number; bottom: number },
  gap: number,
  panelHeight: number,
): { side: 'above' | 'below'; candidate: VerticalCandidate } {
  const preferred = preferredSide(input, bounds, gap, panelHeight)
  const opposite = preferred === 'above' ? 'below' : 'above'
  const preferredCandidate = verticalCandidate(preferred, input, bounds, gap, panelHeight)
  const oppositeCandidate = verticalCandidate(opposite, input, bounds, gap, panelHeight)
  if (preferredCandidate.maxHeight >= panelHeight) return { side: preferred, candidate: preferredCandidate }
  if (oppositeCandidate.maxHeight >= panelHeight) return { side: opposite, candidate: oppositeCandidate }
  if (preferredCandidate.maxHeight >= MIN_USABLE_PANEL_HEIGHT) {
    return { side: preferred, candidate: preferredCandidate }
  }
  if (oppositeCandidate.maxHeight >= MIN_USABLE_PANEL_HEIGHT) {
    return { side: opposite, candidate: oppositeCandidate }
  }
  return preferredCandidate.maxHeight >= oppositeCandidate.maxHeight
    ? { side: preferred, candidate: preferredCandidate }
    : { side: opposite, candidate: oppositeCandidate }
}

/**
 * Place a table-toolbar popover inside the viewport.
 *
 * Vertically the panel opens away from the selection when possible; if that side is
 * too small it flips. Horizontally it starts aligned with the trigger, flips to the
 * other edge, and finally clamps to the viewport. The returned maxHeight/maxWidth let
 * the popover scroll instead of overflowing a very short/narrow viewport.
 */
export function placeToolbarPopover(
  input: ToolbarPopoverPlacementInput,
): ToolbarPopoverPlacement {
  const margin = Math.max(0, input.margin ?? 8)
  const gap = Math.max(0, input.gap ?? 6)
  const viewport = verticalBounds(input, margin)
  const horizontal = horizontalBounds(input, margin)
  const panelWidth = finite(input.panel.width) ? Math.max(0, input.panel.width) : 0
  const panelHeight = finite(input.panel.height) ? Math.max(0, input.panel.height) : 0
  const { side, candidate } = chooseVerticalCandidate(input, viewport, gap, panelHeight)
  const maxHeight = candidate.maxHeight
  const maxWidth = horizontal.width
  const top = clamp(
    candidate.top,
    viewport.top,
    Math.max(viewport.top, viewport.bottom - Math.min(panelHeight, maxHeight)),
  )

  const align = input.align ?? 'left'
  let left = align === 'right'
    ? input.trigger.right - panelWidth
    : input.trigger.left
  // Flip the horizontal anchor before clamping so a popover near the right edge stays
  // visually attached to its trigger instead of only sliding away from it.
  if (left < horizontal.left) {
    left = align === 'right' ? input.trigger.left : input.trigger.right - panelWidth
  } else if (left + panelWidth > horizontal.right) {
    left = align === 'left' ? input.trigger.right - panelWidth : input.trigger.left
  }
  left = clamp(left, horizontal.left, Math.max(horizontal.left, horizontal.right - panelWidth))

  return { side, top, left, maxHeight, maxWidth }
}
