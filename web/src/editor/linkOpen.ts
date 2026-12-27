import { resolveTitleLinkTarget, type TitleLinkContext } from './linkHeadings'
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

/** Maps the running browser to the platform modifier (PRD v3 F-3). */
export function linkPlatformFromNavigator(navigatorLike?: NavigatorLike | null): LinkPlatform {
  const hints = [
    navigatorLike?.userAgentData?.platform,
    navigatorLike?.platform,
    navigatorLike?.userAgent,
  ].filter(Boolean).join(' ').toLowerCase()
  return /mac|iphone|ipad|ipod/.test(hints) ? 'mac' : 'other'
}

/**
 * Whether a primary click should open a link (PRD v3 F-3 / 5.3).
 *
 * A plain primary click (no Alt/Shift) opens links in every interactive state: editing,
 * reading, read-only, history preview, full-screen boards and so on. Editing mode also
 * keeps the platform modifier click (⌘ on macOS, Ctrl elsewhere). macOS Ctrl+click belongs
 * to the native context menu and never opens a link; Windows/Linux Meta (Win) alone never
 * opens one either. `editable` is kept for callers but no longer changes the result.
 */
export function isLinkOpenGesture(
  input: LinkModifierInput,
  editable: boolean,
  platform: LinkPlatform,
): boolean {
  void editable
  if ((input.button ?? 0) !== 0) return false
  if (input.altKey === true || input.shiftKey === true) return false
  if (platform === 'mac') {
    if (input.ctrlKey === true) return false
    return true
  }
  if (input.metaKey === true) return false
  return true
}

/**
 * Whether a click is a plain primary click with no modifier key at all (PRD v3.2 5.5).
 *
 * History version diff title links require an unmodified click; unlike the editor, the
 * platform modifier (⌘ / Ctrl) does not open a link there and must never fall through to
 * the native `target=_blank` anchor.
 */
export function isUnmodifiedPrimaryClick(input: LinkModifierInput): boolean {
  return (input.button ?? 0) === 0 &&
    input.ctrlKey !== true &&
    input.metaKey !== true &&
    input.altKey !== true &&
    input.shiftKey !== true
}

/**
 * Whether a click uses the platform modifier that opens a link while preserving the
 * previous selection/caret in editing mode (⌘ on macOS, Ctrl elsewhere; PRD v3 F-3).
 *
 * Editing mode suppresses the default mousedown action only for this gesture. A plain
 * click also opens links under v3, but keeps ProseMirror's default behaviour so the caret
 * lands at the click position and a drag still selects text.
 */
export function isLinkModifierOpenGesture(
  input: LinkModifierInput,
  platform: LinkPlatform,
): boolean {
  if ((input.button ?? 0) !== 0) return false
  if (input.altKey === true || input.shiftKey === true) return false
  if (platform === 'mac') return input.metaKey === true && input.ctrlKey !== true
  return input.ctrlKey === true && input.metaKey !== true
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
 * Whether a pre-existing selection must block opening (PRD v3 F-3 / 5.3).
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
  /** Actual editable state at the time the click is handled (reported, not a gate in v3). */
  editable: boolean
  /** Whether the editor has a non-empty selection when the click is handled. */
  selectionNonEmpty: boolean
}

/**
 * Decides whether a completed pointer gesture is a real link-opening click (PRD v3 F-3 /
 * 5.3). The gesture is only valid when the press and release both happened on the same link
 * without dragging, leaving the link, holding, or clicking while the link editor is open.
 *
 * Opening does not depend on the editable state: a plain primary click opens in editing,
 * reading, read-only and every other interactive state. Editing mode additionally accepts
 * the platform modifier click. A pre-existing selection does not block opening; only a
 * selection covering two or more links that contains the clicked target blocks it, and a
 * new non-empty selection created after the press (a drag) always blocks it. In editing
 * mode a plain click collapses a non-cross-link selection before the click is handled, so
 * `click.selectionNonEmpty` is false while `gesture.selectionNonEmpty` still records the
 * press-time selection.
 */
export interface LinkOpenClickOptions {
  /**
   * When false, only an unmodified primary click opens (history version diff title links,
   * PRD v3.2 5.5: modifier clicks never jump and must not open a new tab). Defaults to true.
   */
  allowPlatformModifier?: boolean
}

export function shouldOpenLinkOnClick(
  gesture: LinkGesture | null,
  click: LinkClickInput,
  options?: LinkOpenClickOptions,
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
  if (options?.allowPlatformModifier === false) return isUnmodifiedPrimaryClick(click)
  return isLinkOpenGesture(click, click.editable, gesture.platform)
}

/**
 * Whether a modifier-gesture click must keep the selection/caret that existed before the
 * press (PRD v3 F-3 / AC-5 / AC-30). Editing mode suppresses mousedown's default action
 * for this gesture; browsers may still collapse the native DOM selection after the click
 * when the same link position was clicked earlier (T11-verify D-2), so the editor restores
 * the snapshotted selection when this returns true. Plain clicks, drags and gestures that
 * left the link never preserve the old selection.
 */
export function shouldPreserveLinkModifierSelection(
  gesture: LinkGesture | null,
  click: LinkModifierInput,
): boolean {
  if (!gesture) return false
  if (gesture.cancelled || gesture.moved || gesture.leftLink || gesture.popupOpen) return false
  if (!gesture.startedOnLink || !gesture.endedOnLink) return false
  if (gesture.button !== 0) return false
  return isLinkModifierOpenGesture(click, gesture.platform)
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

export type LinkOpenTarget =
  | { kind: 'title-hit'; slug: string }
  /** Title-form link whose slug is missing, undecodable or has a malformed `%` fragment. */
  | { kind: 'title-miss' }
  | { kind: 'http'; value: string }
  | { kind: 'mailto'; value: string }
  /** Any other stored address: never opened, never executed, never navigated. */
  | { kind: 'blocked' }

/**
 * Classifies a clicked link for read-only views such as the history version diff (PRD v3.2
 * 5.5). Title-form links take precedence with the live article's title context; plain
 * explicit HTTP(S) and `mailto:` follow the editor whitelist; everything else is blocked.
 */
export function classifyLinkOpenTarget(
  rawHref: unknown,
  titleContext?: TitleLinkContext | null,
): LinkOpenTarget {
  const raw = typeof rawHref === 'string' ? rawHref : ''
  const title = resolveTitleLinkTarget(raw, titleContext)
  if (title.kind === 'hit') return { kind: 'title-hit', slug: title.slug }
  if (title.kind === 'miss' || title.kind === 'invalid-fragment') return { kind: 'title-miss' }
  const address = resolveOpenableLinkAddress(raw)
  if (!address) return { kind: 'blocked' }
  if (address.protocol === 'mailto') return { kind: 'mailto', value: address.value }
  return { kind: 'http', value: address.value }
}
