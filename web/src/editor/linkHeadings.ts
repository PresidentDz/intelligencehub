import type { Node as PMNode } from '@tiptap/pm/model'
import { slugify } from '../pageLinks'

/**
 * Pure logic for in-document heading links (PRD article-link-jump-optimization F-2/F-3/F-6).
 *
 * The slug set must match the table of contents exactly, so both `PageView.vue` and the
 * editor build it with {@link buildHeadingSlugs} from the live h1–h3 headings.
 */

/** A heading as the article table of contents sees it (same fields as `TocHeading`). */
export interface HeadingSlugEntry {
  text: string
  index: number
}

/**
 * Stable, shareable fragments for each heading (duplicates get -2, -3, …).
 *
 * `slugify(text)` is the base; an empty slug falls back to `section-<index + 1>`, where
 * `index` is the heading's zero-based position among all h1–h3 headings (empty titles keep
 * their position even though they are not listed in the TOC).
 */
export function buildHeadingSlugs(headings: readonly HeadingSlugEntry[]): Map<number, string> {
  const used = new Set<string>()
  const result = new Map<number, string>()
  for (const heading of headings) {
    const base = slugify(heading.text) || `section-${heading.index + 1}`
    let slug = base
    let suffix = 2
    while (used.has(slug)) slug = `${base}-${suffix++}`
    used.add(slug)
    result.set(heading.index, slug)
  }
  return result
}

export interface EditorHeadingEntry extends HeadingSlugEntry {
  level: number
  /** Document position of the heading node. */
  pos: number
}

/**
 * Text of a heading node as the serialized HTML/DOM would expose it: text nodes plus the
 * `@label` an inline mention renders. Other inline atoms (images, hard breaks) add no text.
 */
function headingText(node: PMNode): string {
  return node.textBetween(0, node.content.size, '', (leaf) =>
    leaf.type.name === 'mention' ? `@${String(leaf.attrs?.label ?? '')}` : '')
}

/**
 * Reads all h1–h3 headings from the live editor document in document order. Headings whose
 * trimmed text is empty are not listed, but they still increment the ordinal `index`.
 */
export function collectHeadingSlugEntries(doc: PMNode): EditorHeadingEntry[] {
  const entries: EditorHeadingEntry[] = []
  let index = 0
  doc.descendants((node, pos) => {
    if (node.type.name !== 'heading') return
    const level = Number(node.attrs?.level ?? 0)
    if (level < 1 || level > 3) return
    const text = headingText(node).trim()
    if (text) entries.push({ level, text, index, pos })
    index += 1
  })
  return entries
}

/** Slug set the live editor document currently exposes to the TOC. */
export function headingSlugSetFromDoc(doc: PMNode): Set<string> {
  return new Set(buildHeadingSlugs(collectHeadingSlugEntries(doc)).values())
}

export interface TitleLinkContext {
  /** `window.location.origin` of the article being edited. */
  origin: string
  /** Current article key (`publicId`), matched case-sensitively in `/wiki/pages/<key>`. */
  pageKey: string | null
  /** Slugs the live article headings currently expose in the TOC. */
  headingSlugs: ReadonlySet<string>
}

export type TitleLinkResolution =
  | { kind: 'hit'; slug: string; savedValue: string }
  | { kind: 'miss'; slug: string; undecodable?: true }
  | { kind: 'invalid-fragment' }
  | { kind: 'none' }

type FragmentDecode =
  | { kind: 'decoded'; value: string }
  | { kind: 'malformed' }
  | { kind: 'unmatched' }

const EMPTY_SLUGS: ReadonlySet<string> = new Set()

/**
 * Decodes a fragment's percent-encoding once. A `%` that is not followed by two hex
 * digits is a malformed sequence and keeps the general-invalid error. Well-formed escapes
 * that decodeURIComponent rejects because their bytes are not valid UTF-8 cannot match a
 * heading; they stay a title-form miss (AC-8's double-encoded `#%25E6%B5…` example lands
 * here: JS decodeURIComponent throws on it, yet the PRD expects "当前文档中未找到该标题").
 */
function decodeFragment(fragment: string): FragmentDecode {
  if (/%(?![0-9A-Fa-f]{2})/.test(fragment)) return { kind: 'malformed' }
  try {
    return { kind: 'decoded', value: decodeURIComponent(fragment) }
  } catch {
    return { kind: 'unmatched' }
  }
}

function resolveDecodedFragment(
  decoded: FragmentDecode,
  rawFragment: string,
  headingSlugs: ReadonlySet<string>,
): TitleLinkResolution {
  if (decoded.kind === 'malformed') return { kind: 'invalid-fragment' }
  if (decoded.kind === 'unmatched') return { kind: 'miss', slug: rawFragment, undecodable: true }
  return headingSlugs.has(decoded.value)
    ? { kind: 'hit', slug: decoded.value, savedValue: `#${decoded.value}` }
    : { kind: 'miss', slug: decoded.value }
}

function isSameDocumentPath(pathname: string, pageKey: string): boolean {
  const withoutTrailingSlash = pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  const match = /^\/wiki\/pages\/([^/]+)(?:\/([^/]+))?$/.exec(withoutTrailingSlash)
  return match !== null && match[1] === pageKey
}

function resolveSameDocumentUrl(value: string, context?: TitleLinkContext | null): TitleLinkResolution {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return { kind: 'none' }
  }
  const protocol = parsed.protocol.toLowerCase()
  if (protocol !== 'http:' && protocol !== 'https:') return { kind: 'none' }
  const pageKey = context?.pageKey ?? null
  if (!context || !pageKey) return { kind: 'none' }
  if (parsed.origin !== context.origin) return { kind: 'none' }
  if (parsed.username !== '' || parsed.password !== '') return { kind: 'none' }
  const hashIndex = value.indexOf('#')
  if (hashIndex < 0) return { kind: 'none' }
  // A query string (even an empty `?`) before the fragment keeps the URL a plain link.
  if (value.slice(0, hashIndex).includes('?')) return { kind: 'none' }
  if (!isSameDocumentPath(parsed.pathname, pageKey)) return { kind: 'none' }
  if (parsed.hash.length <= 1) return { kind: 'none' }
  const rawFragment = parsed.hash.slice(1)
  return resolveDecodedFragment(
    decodeFragment(rawFragment),
    rawFragment,
    context.headingSlugs ?? EMPTY_SLUGS,
  )
}

/**
 * Classifies a trimmed address as an in-document title target (PRD 5.1).
 *
 * - `hit`: `#<slug>` or same-document canonical URL + `#<slug>` that matches a live heading;
 *   `savedValue` is the canonical `#<slug>` that must be stored.
 * - `miss`: title-form input whose fragment matches no live heading (`undecodable` marks
 *   well-formed escapes that are not valid UTF-8, e.g. AC-8's double-encoded example).
 * - `invalid-fragment`: title-form input whose fragment has a malformed `%` escape.
 * - `none`: not a title target; continue with the ordinary HTTP(S)/mailto/domain/email rules.
 */
export function resolveTitleLinkTarget(
  raw: string,
  context?: TitleLinkContext | null,
): TitleLinkResolution {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value || /\s/.test(value)) return { kind: 'none' }
  if (value.startsWith('#')) {
    if (value.length < 2) return { kind: 'none' }
    const rawFragment = value.slice(1)
    return resolveDecodedFragment(
      decodeFragment(rawFragment),
      rawFragment,
      context?.headingSlugs ?? EMPTY_SLUGS,
    )
  }
  if (!/^https?:\/\//i.test(value)) return { kind: 'none' }
  return resolveSameDocumentUrl(value, context)
}

export interface CopyLinkContext extends TitleLinkContext {
  /** `window.location.pathname` of the canonical article URL. */
  pathname: string
}

/**
 * Value copied by the hover toolbar's "复制链接" action (PRD F-6).
 *
 * Plain addresses (HTTP(S), mailto and historical invalid values) copy the saved address
 * trimmed. Title-form links copy the current article's canonical URL + `#<encoded slug>`;
 * an undecodable fragment falls back to the saved address trimmed.
 */
export function resolveCopyLinkValue(rawHref: string, context: CopyLinkContext): string {
  const saved = (typeof rawHref === 'string' ? rawHref : '').trim()
  if (!saved) return saved
  const title = resolveTitleLinkTarget(saved, context)
  if (title.kind === 'hit' || (title.kind === 'miss' && !title.undecodable)) {
    return `${context.origin}${context.pathname}#${encodeURIComponent(title.slug)}`
  }
  return saved
}
