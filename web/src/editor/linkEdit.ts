import type { Mark, Node as PMNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'
import { TextSelection } from '@tiptap/pm/state'
import { closeHistory } from '@tiptap/pm/history'
import { resolveTitleLinkTarget, type TitleLinkContext } from './linkHeadings'

/** General invalid address (PRD article-link-jump-optimization D-8 / 5.2). */
export const LINK_INVALID_MESSAGE = '请输入有效的链接（支持域名、邮箱、#标题，或 http://、https://、mailto: 地址）'
/** Recognised title target whose slug matches no live heading (PRD 5.2). */
export const LINK_TITLE_NOT_FOUND_MESSAGE = '当前文档中未找到该标题'
/** Non-error preview prefix shown when submission will rewrite the address (PRD 5.2). */
export const LINK_PREVIEW_PREFIX = '将保存为 '
/** Toast when clicking a title link whose target no longer exists (PRD F-3). */
export const LINK_TITLE_CLICK_MISSING_MESSAGE = '未找到该标题'
export const LINK_COPY_SUCCESS_MESSAGE = '链接已复制'
export const LINK_COPY_FAILURE_MESSAGE = '复制失败，请检查浏览器剪贴板权限'
export const LINK_CONFLICT_MESSAGE = '链接所在内容已被修改，请重新操作'

export interface LinkRange {
  from: number
  to: number
}

export interface LinkTarget extends LinkRange {
  text: string
  href: string
}

export interface LinkEntry {
  mode: 'edit' | 'create'
  text: string
  href: string
  /** The whole link range when editing an existing link. */
  target: LinkTarget | null
  /** Current selection range. For existing links the target is the whole mark range. */
  selection: LinkRange
  selectionText: string
  canRemove: boolean
  canDelete: boolean
}

export interface LinkAddressValidation {
  value: string
  valid: boolean
  error: string | null
}

function invalid(value: string): LinkAddressValidation {
  return { value, valid: false, error: LINK_INVALID_MESSAGE }
}

function isValidDomainLabel(label: string): boolean {
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)
}

function isValidDomainName(domain: string, minimumTldLength: number): boolean {
  const labels = domain.split('.')
  if (labels.length < 2 || !labels.every(isValidDomainLabel)) return false
  const tld = labels[labels.length - 1]
  return tld.length >= minimumTldLength && /[A-Za-z]/.test(tld)
}

function isValidPort(port: string): boolean {
  if (!/^\d+$/.test(port)) return false
  const value = Number(port)
  return Number.isInteger(value) && value >= 1 && value <= 65535
}

function isValidMailbox(value: string): boolean {
  const parts = value.split('@')
  if (parts.length !== 2) return false
  const [local, domain] = parts
  if (!local || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false
  if (!/^[^\s@]+$/.test(local)) return false
  return isValidDomainName(domain, 1)
}

function isValidHttpAddress(value: string): boolean {
  try {
    const parsed = new URL(value)
    const protocol = parsed.protocol.toLowerCase()
    return (protocol === 'http:' || protocol === 'https:') && parsed.hostname !== ''
  } catch {
    return false
  }
}

function isValidBareHost(value: string): boolean {
  const authorityEnd = value.search(/[/?#]/)
  const authority = authorityEnd === -1 ? value : value.slice(0, authorityEnd)
  if (!authority) return false

  const firstColon = authority.indexOf(':')
  if (firstColon !== -1 && authority.indexOf(':', firstColon + 1) !== -1) return false
  const host = firstColon === -1 ? authority : authority.slice(0, firstColon)
  const port = firstColon === -1 ? null : authority.slice(firstColon + 1)
  if (!host || (port !== null && !isValidPort(port))) return false
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false
  if (host.toLowerCase() === 'localhost') return true
  return isValidDomainName(host, 2)
}

function hasExplicitAllowedProtocol(value: string): boolean {
  return /^(?:https?:\/\/|mailto:)/i.test(value)
}

/**
 * Validates a link address (PRD F-2/F-4) without rewriting it. The returned value is
 * trimmed and preserves protocol/host casing; normalization happens only on submission.
 *
 * In-document title targets (`#<slug>` or same-document canonical URL + `#<slug>`, 5.1)
 * are checked first against the live heading slugs in `titleContext`; every other input
 * keeps the v4 baseline rules. A malformed percent escape in a title fragment is a general
 * invalid address, while a decodable fragment with no matching heading reports the
 * title-not-found error.
 */
export function validateLinkAddress(
  raw: string,
  titleContext?: TitleLinkContext | null,
): LinkAddressValidation {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return invalid(value)
  if (/\s/.test(value)) return invalid(value)
  const title = resolveTitleLinkTarget(value, titleContext)
  if (title.kind === 'hit') return { value, valid: true, error: null }
  if (title.kind === 'miss') return { value, valid: false, error: LINK_TITLE_NOT_FOUND_MESSAGE }
  if (title.kind === 'invalid-fragment') return invalid(value)
  if (/^https?:\/\//i.test(value)) {
    return isValidHttpAddress(value)
      ? { value, valid: true, error: null }
      : invalid(value)
  }
  if (/^mailto:/i.test(value)) {
    const address = value.slice(value.indexOf(':') + 1).split('?')[0]
    return isValidMailbox(address)
      ? { value, valid: true, error: null }
      : invalid(value)
  }
  if (isValidMailbox(value)) return { value, valid: true, error: null }
  if (isValidBareHost(value)) return { value, valid: true, error: null }
  return invalid(value)
}

/** Normalizes an address that already passed {@link validateLinkAddress}. */
function normalizeValidatedAddress(value: string, titleContext?: TitleLinkContext | null): string {
  const title = resolveTitleLinkTarget(value, titleContext)
  if (title.kind === 'hit') return title.savedValue
  if (hasExplicitAllowedProtocol(value)) return value
  if (isValidMailbox(value)) return `mailto:${value}`
  return `http://${value}`
}

/** Adds a protocol only after validation succeeds (PRD F-4 / 5.2). */
export function normalizeLinkAddress(
  raw: string,
  titleContext?: TitleLinkContext | null,
): string | null {
  const validation = validateLinkAddress(raw, titleContext)
  if (!validation.valid) return null
  return normalizeValidatedAddress(validation.value, titleContext)
}

export interface LinkAddressFeedbackInput {
  mode: 'edit' | 'create'
  addressDirty: boolean
  originalHref: string | null
  rawHref: string
  titleContext?: TitleLinkContext | null
}

export type LinkSubmissionAddressInput = LinkAddressFeedbackInput

export interface LinkAddressFeedback {
  validation: LinkAddressValidation
  /** Address that "确定" will write, or null while the input is invalid. */
  savedValue: string | null
  /** Inline validation error (general invalid or title not found), or null when valid. */
  error: string | null
  /** Non-error "将保存为 <值>" preview, or null when not shown. */
  preview: string | null
}

export function shouldPreserveExistingLinkAddress(
  mode: 'edit' | 'create',
  addressDirty: boolean,
  originalHref: string | null,
): boolean {
  return mode === 'edit' &&
    !addressDirty &&
    typeof originalHref === 'string' &&
    originalHref.trim() !== ''
}

/**
 * Resolves the address-box feedback for the link editor (PRD 5.2): validation, the value
 * that will be saved, the inline error, and the non-error "将保存为 …" preview.
 *
 * An untouched non-empty existing address is preserved verbatim for text-only edits (even
 * when it no longer passes the rules or its title disappeared), without error or preview.
 */
export function resolveLinkAddressFeedback(input: LinkAddressFeedbackInput): LinkAddressFeedback {
  const originalHref = typeof input.originalHref === 'string' ? input.originalHref : null
  if (shouldPreserveExistingLinkAddress(input.mode, input.addressDirty, originalHref)) {
    const preserved = originalHref as string
    return {
      validation: { value: preserved.trim(), valid: true, error: null },
      savedValue: preserved,
      error: null,
      preview: null,
    }
  }
  const validation = validateLinkAddress(input.rawHref, input.titleContext)
  if (!validation.valid) {
    return { validation, savedValue: null, error: validation.error, preview: null }
  }
  const savedValue = normalizeValidatedAddress(validation.value, input.titleContext)
  const previewAllowed = input.mode === 'create' || input.addressDirty
  const preview = previewAllowed && savedValue !== validation.value
    ? `${LINK_PREVIEW_PREFIX}${savedValue}`
    : null
  return { validation, savedValue, error: null, preview }
}

export function resolveLinkSubmissionAddress(input: LinkSubmissionAddressInput): string | null {
  return resolveLinkAddressFeedback(input).savedValue
}

/** Shortens a link address for the hover toolbar while keeping the beginning readable. */
export function summarizeLinkAddress(href: string, maxLength = 44): string {
  const value = (href ?? '').trim()
  if (maxLength <= 1 || value.length <= maxLength) return value
  return `${value.slice(0, maxLength - 1)}…`
}

/** `Ctrl+K` (Windows/Linux) or `⌘+K` (macOS), without other modifiers (PRD F-9/F-10). */
export function isLinkShortcutEvent(event: {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
}): boolean {
  return (event.ctrlKey === true || event.metaKey === true) &&
    event.altKey !== true &&
    event.shiftKey !== true &&
    event.key.toLowerCase() === 'k'
}

function linkMarkAt(doc: PMNode, pos: number): Mark | null {
  const safe = Math.max(0, Math.min(pos, doc.content.size))
  const resolved = doc.resolve(safe)
  const after = resolved.marks().find((mark) => mark.type.name === 'link') ?? null
  if (after) return after
  if (safe > 0) {
    const before = doc.resolve(safe - 1).marks().find((mark) => mark.type.name === 'link') ?? null
    if (before) return before
  }
  return null
}

function hrefOfMark(mark: Mark | null): string {
  const href = mark?.attrs?.href
  return typeof href === 'string' ? href : ''
}

interface LinkRun extends LinkRange {
  href: string
  text: string
}

/** Collects contiguous text runs sharing a link mark, merging adjacent text nodes. */
export function collectLinkRuns(doc: PMNode): LinkRun[] {
  const runs: LinkRun[] = []
  doc.descendants((node, pos) => {
    if (!node.isText) return
    const mark = node.marks.find((item) => item.type.name === 'link')
    if (!mark) return
    const href = hrefOfMark(mark)
    const from = pos
    const to = pos + node.nodeSize
    const last = runs[runs.length - 1]
    if (last && last.to === from && last.href === href) {
      last.to = to
      last.text += node.text ?? ''
      return
    }
    runs.push({ from, to, href, text: node.text ?? '' })
  })
  return runs
}

export function linkRangeAtPos(doc: PMNode, pos: number): LinkRange | null {
  const safe = Math.max(0, Math.min(pos, doc.content.size))
  const runs = collectLinkRuns(doc)
  const candidates = runs.filter((run) => run.from <= safe && safe <= run.to)
  if (!candidates.length) return null
  const mark = linkMarkAt(doc, safe)
  const href = hrefOfMark(mark)
  const preferred = href
    ? candidates.find((run) => run.href === href)
    : undefined
  const run = preferred ?? candidates[0]
  return { from: run.from, to: run.to }
}

function linkRunAtPos(doc: PMNode, pos: number): LinkRun | null {
  const range = linkRangeAtPos(doc, pos)
  if (!range) return null
  return collectLinkRuns(doc).find((run) => run.from === range.from && run.to === range.to) ?? null
}

function linkHrefsInRange(doc: PMNode, from: number, to: number): string[] {
  if (from >= to) return []
  const hrefs = new Set<string>()
  doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return
    const mark = node.marks.find((item) => item.type.name === 'link')
    if (mark) hrefs.add(hrefOfMark(mark))
  })
  return [...hrefs]
}

/**
 * Resolves what the link entry should edit (PRD F-7/F-8). A caret or selection inside one
 * link edits that whole link; a selection spanning multiple links or no link creates a new
 * unified link and hides the single-link remove/delete actions.
 */
export function resolveLinkEntry(
  doc: PMNode,
  selection: LinkRange,
  empty: boolean,
): LinkEntry {
  const from = Math.max(0, Math.min(selection.from, doc.content.size))
  const to = Math.max(from, Math.min(selection.to, doc.content.size))
  if (empty) {
    const run = linkRunAtPos(doc, from)
    if (run) {
      return {
        mode: 'edit',
        text: run.text,
        href: run.href,
        target: { from: run.from, to: run.to, text: run.text, href: run.href },
        selection: { from, to: to },
        selectionText: '',
        canRemove: true,
        canDelete: true,
      }
    }
    return {
      mode: 'create',
      text: '',
      href: '',
      target: null,
      selection: { from, to: to },
      selectionText: '',
      canRemove: false,
      canDelete: false,
    }
  }

  const selectionText = doc.textBetween(from, to, '\n', '')
  const runs = collectLinkRuns(doc)
  const intersecting = runs.filter((run) => run.from < to && run.to > from)
  if (intersecting.length === 1) {
    const run = intersecting[0]
    return {
      mode: 'edit',
      text: run.text,
      href: run.href,
      target: { from: run.from, to: run.to, text: run.text, href: run.href },
      selection: { from, to },
      selectionText,
      canRemove: true,
      canDelete: true,
    }
  }
  return {
    mode: 'create',
    text: selectionText,
    href: '',
    target: null,
    selection: { from, to },
    selectionText,
    canRemove: false,
    canDelete: false,
  }
}

/** True when an existing link target still has the same text and the same unique href. */
export function linkTargetStillMatches(
  doc: PMNode,
  range: LinkRange,
  original: LinkTarget,
): boolean {
  if (!range || range.from < 0 || range.to > doc.content.size || range.from > range.to) return false
  if (doc.textBetween(range.from, range.to, '\n', '') !== original.text) return false
  const hrefs = linkHrefsInRange(doc, range.from, range.to)
  return hrefs.length === 1 && hrefs[0] === original.href
}

/** True when selected text awaiting a new link is still the same text. */
export function selectionStillMatches(doc: PMNode, range: LinkRange, originalText: string): boolean {
  if (!range || range.from < 0 || range.to > doc.content.size || range.from > range.to) return false
  return doc.textBetween(range.from, range.to, '\n', '') === originalText
}

export function canInsertAt(doc: PMNode, pos: number): boolean {
  if (pos < 0 || pos > doc.content.size) return false
  try {
    return doc.resolve(pos).parent.inlineContent
  } catch {
    return false
  }
}

function commonNonLinkMarks(doc: PMNode, from: number, to: number, linkType: Mark['type']): Mark[] {
  let common: Mark[] | null = null
  doc.nodesBetween(from, to, (node) => {
    if (!node.isText) return
    const marks = node.marks.filter((mark) => mark.type !== linkType)
    if (common === null) {
      common = marks
      return
    }
    common = common.filter((mark) => marks.some((other) => other.eq(mark)))
  })
  return common ?? []
}

function linkMarkFor(
  doc: PMNode,
  range: LinkRange,
  linkType: Mark['type'],
  href: string,
): Mark {
  const existing = linkMarkAt(doc, range.from)
  return existing ? existing.type.create({ ...existing.attrs, href }) : linkType.create({ href })
}

export interface LinkUpdateRequest {
  mode: 'edit' | 'create'
  /** Whole link range for edit, current selection range for create. */
  range: LinkRange
  originalTarget: LinkTarget | null
  originalSelectionText: string
  selectionWasEmpty: boolean
  /** Raw link text input. */
  text: string
  /** Validated, trimmed address. */
  href: string
}

function setCaret(tr: Transaction, pos: number): Transaction {
  return tr.setSelection(TextSelection.create(tr.doc, pos))
}

/**
 * Builds one ProseMirror transaction for "确定" (PRD F-3/F-4/F-9). The transaction closes
 * the previous history group so undo/redo treats the whole operation as one step.
 */
export function updateLinkTransaction(state: EditorState, request: LinkUpdateRequest): Transaction | null {
  const linkType = state.schema.marks.link
  const doc = state.doc
  const { from, to } = request.range
  if (!linkType || from < 0 || to > doc.content.size || from > to) return null

  const textTrimmed = request.text.trim()
  const displayText = textTrimmed === '' ? request.href : request.text
  const newMark = linkMarkFor(doc, request.range, linkType, request.href)

  if (request.mode === 'edit' && request.originalTarget) {
    const original = request.originalTarget
    const tr = state.tr
    if (displayText === original.text) {
      tr.removeMark(from, to, linkType)
      tr.addMark(from, to, newMark)
      setCaret(tr, to)
    } else {
      const marks = [...commonNonLinkMarks(doc, from, to, linkType), newMark]
      const node = state.schema.text(displayText, marks)
      tr.replaceWith(from, to, node)
      setCaret(tr, from + displayText.length)
    }
    return closeHistory(tr)
  }

  if (request.selectionWasEmpty && from === to) {
    const marksAtCaret = state.storedMarks ?? doc.resolve(from).marks()
    const nonLink = marksAtCaret.filter((mark) => mark.type !== linkType)
    if (textTrimmed === '') {
      const tr = state.tr.setStoredMarks([...nonLink, newMark])
      return tr
    }
    const tr = state.tr
    const node = state.schema.text(request.text, [...nonLink, newMark])
    tr.replaceWith(from, to, node)
    setCaret(tr, from + request.text.length)
    return closeHistory(tr)
  }

  const tr = state.tr
  if (displayText === request.originalSelectionText) {
    tr.removeMark(from, to, linkType)
    tr.addMark(from, to, newMark)
  } else {
    const marks = [...commonNonLinkMarks(doc, from, to, linkType), newMark]
    const node = state.schema.text(displayText, marks)
    tr.replaceWith(from, to, node)
    setCaret(tr, from + displayText.length)
  }
  return closeHistory(tr)
}

/** Removes only the link mark, keeping text and all other marks (PRD F-5). */
export function removeLinkTransaction(state: EditorState, range: LinkRange): Transaction | null {
  const linkType = state.schema.marks.link
  if (!linkType) return null
  const { from, to } = range
  if (from < 0 || to > state.doc.content.size || from > to) return null
  const tr = state.tr.removeMark(from, to, linkType)
  setCaret(tr, to)
  return closeHistory(tr)
}

/** Deletes the whole linked text range, keeping surrounding content intact (PRD F-14). */
export function deleteLinkTextTransaction(state: EditorState, range: LinkRange): Transaction | null {
  const { from, to } = range
  if (from < 0 || to > state.doc.content.size || from > to) return null
  const tr = state.tr.delete(from, to)
  setCaret(tr, from)
  return closeHistory(tr)
}
