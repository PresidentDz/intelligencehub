import type { RouteLocationRaw } from 'vue-router'

/** Human-readable URL segment. Keeps letters/digits (including CJK), collapses the rest. */
export function slugify(value: string, maxLength = 60): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return Array.from(slug).slice(0, maxLength).join('').replace(/-+$/g, '')
}

export function pageSlug(title: string | null | undefined): string {
  return slugify(title ?? '')
}

/**
 * Canonical article location: `/wiki/pages/<publicKey>/<readable-slug?>`. The key is an opaque
 * token (or a legacy numeric id) and the slug is cosmetic, so renaming never breaks a link.
 */
export function pageLocation(
  pageKey: number | string,
  title?: string | null,
  query?: Record<string, string>,
): RouteLocationRaw {
  const slug = pageSlug(title)
  const params: Record<string, string> = { key: String(pageKey) }
  if (slug) params.slug = slug
  return { name: 'page', params, ...(query ? { query } : {}) }
}
