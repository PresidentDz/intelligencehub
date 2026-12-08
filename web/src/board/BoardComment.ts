/**
 * Whole-board comments (PRD F-20, AC-26).
 *
 * A board comment is an ordinary comment of the page whose anchor scope is `board`; the
 * anchor start/end carry the board row so the comment can be found for the board and the
 * page can scroll to it. Editing, deleting and listing reuse the existing comment API.
 */
import { ApiError, api } from '../api'
import type { Comment } from '../types'

export const BOARD_COMMENT_SCOPE = 'board'
export const BOARD_COMMENT_MAX = 3000

export interface BoardCommentAnchor {
  scope: typeof BOARD_COMMENT_SCOPE
  start: number
  end: number
  quote: string
}

export function boardCommentAnchor(boardId: number, boardTitle: string): BoardCommentAnchor {
  return {
    scope: BOARD_COMMENT_SCOPE,
    start: boardId,
    end: boardId + 1,
    quote: (boardTitle.trim() || '画板').slice(0, 5000),
  }
}

/** True for a comment posted on the board as a whole. */
function scopeOf(comment: { anchorScope?: string | null }): string | null {
  return comment.anchorScope ?? null
}

export function isBoardComment(comment: { anchorScope?: string | null; anchorStart: number | null; anchorEnd: number | null }): boolean {
  return scopeOf(comment) === BOARD_COMMENT_SCOPE && comment.anchorStart != null && comment.anchorEnd != null
}

export function boardIdOfComment(comment: { anchorScope?: string | null; anchorStart: number | null }): number | null {
  if (scopeOf(comment) !== BOARD_COMMENT_SCOPE || comment.anchorStart == null) return null
  const id = Number(comment.anchorStart)
  return Number.isInteger(id) && id > 0 ? id : null
}

/** The comments of one board, top level ones with their replies. */
export function commentsOfBoard(comments: readonly Comment[], boardId: number): Comment[] {
  return comments.filter((comment) => boardIdOfComment(comment) === boardId)
}

function checkText(text: string): string {
  const body = text.trim()
  if (!body) throw new Error('评论内容不能为空')
  if (body.length > BOARD_COMMENT_MAX) throw new Error(`评论最多 ${BOARD_COMMENT_MAX} 个字符`)
  return body
}

/** Posts a comment on the board; readers may comment, as with any other comment. */
export async function createBoardComment(pageId: number, boardId: number, title: string, text: string,
  options: { parentId?: number } = {}): Promise<void> {
  const body = checkText(text)
  await api.post(`/pages/${pageId}/comments`, {
    body,
    ...(options.parentId ? { parentId: options.parentId } : {}),
    ...(options.parentId ? {} : { anchor: boardCommentAnchor(boardId, title) }),
  })
}

export async function listPageComments(pageId: number): Promise<Comment[]> {
  const { comments } = await api.get<{ comments: Comment[] }>(`/pages/${pageId}/comments`)
  return comments
}

export async function updateBoardComment(commentId: number, text: string): Promise<void> {
  await api.put(`/comments/${commentId}`, { body: checkText(text) })
}

export async function deleteBoardComment(commentId: number): Promise<void> {
  await api.del(`/comments/${commentId}`)
}

/**
 * The comments of a page that a board comment looks like to the page's comment panel: a
 * fixed quote with a marker's index as its start, so the panel lists it without looking for
 * a text range in the body that does not exist.
 */
export function pagePanelComments(comments: readonly Comment[], boardTitleById: (boardId: number) => string): Comment[] {
  return comments.map((comment) => {
    const boardId = boardIdOfComment(comment)
    if (boardId == null) return comment
    return {
      ...comment,
      anchorScope: 'body',
      anchorStart: 1_000_000 + boardId,
      anchorEnd: 1_000_001 + boardId,
      quote: `画板「${boardTitleById(boardId)}」`,
    } as unknown as Comment
  })
}

/**
 * Brings the board block into view on the page, from a comment card. The title is used
 * for the page export, so the block is found by its `data-board-id`.
 */
export function scrollToBoard(boardId: number): boolean {
  const block = document.querySelector<HTMLElement>(`[data-type="board"][data-board-id="${boardId}"]`)
  if (!block) return false
  block.scrollIntoView({ behavior: 'smooth', block: 'center' })
  block.animate?.(
    [{ outline: '2px solid rgba(51,112,255,0.9)' }, { outline: '2px solid rgba(51,112,255,0)' }],
    { duration: 1200, easing: 'ease-out' },
  )
  return true
}

/** The reply tree flattened, replies first, for a panel of one board. */
export interface BoardCommentRow {
  comment: Comment
  depth: number
}

export function flattenThreads(comments: readonly Comment[]): BoardCommentRow[] {
  const out: BoardCommentRow[] = []
  const walk = (list: readonly Comment[], depth: number) => {
    for (const comment of list) {
      out.push({ comment, depth })
      walk(comment.replies ?? [], depth + 1)
    }
  }
  walk(comments, 0)
  return out
}

/** The error text of a failed comment request. */
export function boardCommentError(error: unknown): string {
  if (error instanceof ApiError) return error.message
  return error instanceof Error ? error.message : String(error)
}
