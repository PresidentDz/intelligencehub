/**
 * Press hit priority (PRD A-12).
 *
 * A press on the canvas is classified once, highest priority first:
 * connection-line endpoints / rotation handle > resize handles > quick create dots >
 * objects > empty canvas. The canvas calls its hit tests in this order; this module pins the
 * order as a pure function so the interaction tests can check every pair.
 */
export type BoardHitKind = 'connector-end' | 'rotate' | 'resize' | 'quick-create' | 'object' | 'blank'

export const BOARD_HIT_PRIORITY: BoardHitKind[] = [
  'connector-end',
  'rotate',
  'resize',
  'quick-create',
  'object',
  'blank',
]

export function pressHitPriority(hits: Partial<Record<BoardHitKind, boolean | null | undefined>>): BoardHitKind {
  for (const kind of BOARD_HIT_PRIORITY) {
    if (hits[kind]) return kind
  }
  return 'blank'
}
