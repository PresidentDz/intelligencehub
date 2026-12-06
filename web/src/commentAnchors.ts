import type { AnchorScope, TextAnchor } from './types'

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
