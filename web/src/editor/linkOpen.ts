import { validateLinkAddress } from './linkEdit'

export type LinkOpenProtocol = 'http' | 'https' | 'mailto'

export interface OpenableLinkAddress {
  /** Address after trimming, exactly as stored in the document. */
  value: string
  protocol: LinkOpenProtocol
}

export type LinkPlatform = 'mac' | 'other'

export interface NavigatorLike {
  platform?: string
  userAgent?: string
  userAgentData?: { platform?: string }
}

export interface LinkModifierInput {
  button?: number
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}

export const LINK_CLICK_SLOP_PX = 6
export const LINK_LONG_PRESS_MS = 500

/**
 * Resolves an address that may be opened by a link click (PRD F-6).
 *
 * The editor also accepts bare hosts and email addresses, but opening never adds a
 * protocol: the stored address must already use an explicit safe protocol.
 */
export function resolveOpenableLinkAddress(raw: unknown): OpenableLinkAddress | null {
  if (typeof raw !== 'string') return null
  const validation = validateLinkAddress(raw)
  if (!validation.valid || !/^(?:https?:\/\/|mailto:)/i.test(validation.value)) return null
  let parsed: URL
  try {
    parsed = new URL(validation.value)
  } catch {
    return null
  }
  const protocol = parsed.protocol.toLowerCase()
  if (protocol === 'http:') return { value: validation.value, protocol: 'http' }
  if (protocol === 'https:') return { value: validation.value, protocol: 'https' }
  if (protocol === 'mailto:') return { value: validation.value, protocol: 'mailto' }
  return null
}

/** Maps the running browser to the platform modifier from PRD F-2. */
export function linkPlatformFromNavigator(navigatorLike?: NavigatorLike | null): LinkPlatform {
  const hints = [
    navigatorLike?.userAgentData?.platform,
    navigatorLike?.platform,
    navigatorLike?.userAgent,
  ].filter(Boolean).join(' ').toLowerCase()
  return /mac|iphone|ipad|ipod/.test(hints) ? 'mac' : 'other'
}

/**
 * Whether a primary click should open a link.
 *
 * Reading mode opens on a plain primary click. Editing mode requires the platform
 * modifier (⌘ on macOS, Ctrl elsewhere). macOS Ctrl+click belongs to the native context
 * menu and never opens a link.
 */
export function isLinkOpenGesture(
  input: LinkModifierInput,
  editable: boolean,
  platform: LinkPlatform,
): boolean {
  if ((input.button ?? 0) !== 0) return false
  if (input.altKey === true || input.shiftKey === true) return false
  if (platform === 'mac') {
    if (input.ctrlKey === true) return false
    return editable ? input.metaKey === true : true
  }
  if (editable) return input.ctrlKey === true && input.metaKey !== true
  return input.metaKey !== true
}

export interface LinkGestureStart {
  pointerId: number
  pointerType: string
  button: number
  x: number
  y: number
  time: number
  selectionNonEmpty: boolean
  crossLinkSelectionBlocked: boolean
  popupOpen: boolean
  onLink: boolean
  platform: LinkPlatform
}

export interface LinkGesture {
  pointerId: number
  pointerType: string
  button: number
  startX: number
  startY: number
  startedAt: number
  selectionNonEmpty: boolean
  crossLinkSelectionBlocked: boolean
  popupOpen: boolean
  startedOnLink: boolean
  endedOnLink: boolean
  leftLink: boolean
  moved: boolean
  cancelled: boolean
  platform: LinkPlatform
}

export function createLinkGesture(start: LinkGestureStart): LinkGesture {
  return {
    pointerId: start.pointerId,
    pointerType: start.pointerType,
    button: start.button,
    startX: start.x,
    startY: start.y,
    startedAt: start.time,
    selectionNonEmpty: start.selectionNonEmpty,
    crossLinkSelectionBlocked: start.crossLinkSelectionBlocked,
    popupOpen: start.popupOpen,
    startedOnLink: start.onLink,
    endedOnLink: false,
    leftLink: false,
    moved: false,
    cancelled: false,
    platform: start.platform,
  }
}

export function isLinkDragBeyondSlop(startX: number, startY: number, x: number, y: number): boolean {
  return Math.hypot(x - startX, y - startY) > LINK_CLICK_SLOP_PX
}

export function markLinkGestureMoved(gesture: LinkGesture, x: number, y: number): LinkGesture {
  if (gesture.moved || !isLinkDragBeyondSlop(gesture.startX, gesture.startY, x, y)) return gesture
  return { ...gesture, moved: true }
}

export interface LinkTextRange {
  from: number
  to: number
}

/**
 * Whether a pre-existing selection must block opening (PRD v2 F-4).
 *
 * Only a non-empty selection that overlaps the clicked target and covers at least two
 * link ranges is a block. A selection inside one link, one link plus plain text, an
 * unrelated selection, or a cross-link selection that excludes the target does not block.
 */
export function selectionBlocksLinkOpen(
  selection: LinkTextRange | null,
  linkRuns: readonly LinkTextRange[],
  target: LinkTextRange | null,
): boolean {
  if (!selection || !target || selection.from >= selection.to) return false
  if (!(target.from < selection.to && target.to > selection.from)) return false
  let coveredLinks = 0
  for (const run of linkRuns) {
    if (run.from < selection.to && run.to > selection.from) {
      coveredLinks += 1
      if (coveredLinks >= 2) return true
    }
  }
  return false
}

export interface LinkClickInput {
  button: number
  detail: number
  time: number
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  /** Actual editable state at the time the click is handled. */
  editable: boolean
  /** Whether the editor has a non-empty selection when the click is handled. */
  selectionNonEmpty: boolean
}

/**
 * Decides whether a completed pointer gesture is a real link-opening click (PRD F-3/F-4).
 * The gesture is only valid when the press and release both happened on the same link
 * without dragging, leaving the link, holding, or clicking while the link editor is open.
 *
 * A pre-existing selection does not block opening (v2 F-4). Only a selection covering two
 * or more links that contains the clicked target blocks it, and a new non-empty selection
 * created after the press (a drag) always blocks it.
 */
export function shouldOpenLinkOnClick(
  gesture: LinkGesture | null,
  click: LinkClickInput,
): boolean {
  if (!gesture) return false
  if (gesture.cancelled || gesture.moved || gesture.leftLink) return false
  if (!gesture.startedOnLink || !gesture.endedOnLink) return false
  if (gesture.crossLinkSelectionBlocked) return false
  if (!gesture.selectionNonEmpty && click.selectionNonEmpty) return false
  if (gesture.popupOpen) return false
  if (gesture.button !== 0 || click.button !== 0) return false
  if (click.detail > 1) return false
  const elapsed = click.time - gesture.startedAt
  if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed > LINK_LONG_PRESS_MS) return false
  return isLinkOpenGesture(click, click.editable, gesture.platform)
}

export interface LinkOpenActions {
  openNewTab: (url: string) => void
  openMailto: (url: string) => void
}

/**
 * Dispatches a validated address to the browser. `http`/`https` open a new tab through
 * `openNewTab` (which must preserve noopener semantics); `mailto` goes to `openMailto`
 * so the current page never navigates. Unsupported addresses do nothing.
 */
export function openLinkAddress(
  raw: unknown,
  actions: LinkOpenActions,
): OpenableLinkAddress | null {
  const address = resolveOpenableLinkAddress(raw)
  if (!address) return null
  if (address.protocol === 'mailto') actions.openMailto(address.value)
  else actions.openNewTab(address.value)
  return address
}
