import type { AnchorScope, Comment, TextAnchor } from './types'

export function anchorScope(anchor: Pick<TextAnchor, 'scope'> | null | undefined): AnchorScope {
  if (anchor?.scope === 'title') return 'title'
  if (anchor?.scope === 'image') return 'image'
  return 'body'
}

export function sameTextAnchor(
  left: Pick<TextAnchor, 'scope' | 'start' | 'end'> | null,
  right: Pick<TextAnchor, 'scope' | 'start' | 'end'> | null,
): boolean {
  if (left == null || right == null) return left === right
  return anchorScope(left) === anchorScope(right) && left.start === right.start && left.end === right.end
}

/** Counts a comment together with all nested replies, so every counter uses the same unit. */
export function commentThreadCount(comment: Pick<Comment, 'replies'>): number {
  return 1 + (comment.replies ?? []).reduce((total, reply) => total + commentThreadCount(reply), 0)
}
