import { anchorScope } from './commentAnchors'
import type { DirectoryUser, TextAnchor } from './types'

export const COMMENT_DRAFT_PREFIX = 'zhixu.comment-draft:'

export interface CommentDraft {
  body: string
  quote: string
  mentions: DirectoryUser[]
  images: string[]
}

export interface StoredCommentDraft {
  anchor: TextAnchor
  draft: CommentDraft
}

export function commentDraftKey(pageId: number, anchor: TextAnchor): string {
  const scope = anchorScope(anchor) === 'title'
    ? 'title:'
    : anchorScope(anchor) === 'image' ? 'image:' : ''
  return `${COMMENT_DRAFT_PREFIX}${pageId}:${scope}${anchor.start}:${anchor.end}`
}

function parseDraft(raw: string | null, quote: string): CommentDraft | null {
  if (!raw) return null
  try {
    const saved = JSON.parse(raw) as { body?: unknown; quote?: unknown; mentions?: unknown; images?: unknown }
    if (typeof saved.body !== 'string' || saved.quote !== quote) return null
    const mentions = Array.isArray(saved.mentions) ? saved.mentions.flatMap((item) => {
      if (!item || typeof item !== 'object') return []
      const user = item as Record<string, unknown>
      if (typeof user.id !== 'number' || typeof user.name !== 'string' || typeof user.username !== 'string') return []
      return [{
        id: user.id,
        name: user.name,
        username: user.username,
        department: typeof user.department === 'string' ? user.department : '',
      }]
    }) : []
    const images = Array.isArray(saved.images)
      ? saved.images.filter((item): item is string => typeof item === 'string' && !!item)
      : []
    if (!saved.body.trim() && !images.length) return null
    return { body: saved.body, quote, mentions, images }
  } catch {
    return null
  }
}

export function readCommentDraft(pageId: number, anchor: TextAnchor): CommentDraft | null {
  try {
    return parseDraft(localStorage.getItem(commentDraftKey(pageId, anchor)), anchor.quote)
  } catch {
    return null
  }
}

export function writeCommentDraft(pageId: number, anchor: TextAnchor, draft: CommentDraft): void {
  try {
    localStorage.setItem(commentDraftKey(pageId, anchor), JSON.stringify(draft))
  } catch {
    /* localStorage may be unavailable in private mode */
  }
}

export function removeCommentDraft(pageId: number, anchor: TextAnchor): void {
  try {
    localStorage.removeItem(commentDraftKey(pageId, anchor))
  } catch {
    /* localStorage may be unavailable in private mode */
  }
}

/** All non-empty selection-comment drafts saved for one page. */
export function listCommentDrafts(pageId: number): StoredCommentDraft[] {
  try {
    const prefix = `${COMMENT_DRAFT_PREFIX}${pageId}:`
    const drafts: StoredCommentDraft[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (!key?.startsWith(prefix)) continue
      let serialized = key.slice(prefix.length)
      const scope = serialized.startsWith('title:')
        ? 'title'
        : serialized.startsWith('image:') ? 'image' : 'body'
      if (scope === 'title') serialized = serialized.slice('title:'.length)
      else if (scope === 'image') serialized = serialized.slice('image:'.length)
      const [startText, endText, ...rest] = serialized.split(':')
      if (rest.length || !startText || !endText) continue
      const start = Number(startText)
      const end = Number(endText)
      if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) continue
      if (scope !== 'title' && start < 1) continue
      if (scope === 'title' && start < 0) continue
      const raw = localStorage.getItem(key)
      if (!raw) continue
      try {
        const saved = JSON.parse(raw) as { quote?: unknown }
        if (typeof saved.quote !== 'string') continue
        const draft = parseDraft(raw, saved.quote)
        if (draft) drafts.push({ anchor: { scope, start, end, quote: saved.quote }, draft })
      } catch {
        /* Ignore corrupt drafts instead of blocking the panel. */
      }
    }
    return drafts
  } catch {
    return []
  }
}
