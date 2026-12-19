<script setup lang="ts">
/**
 * The whole-board comment panel of the editor (PRD F-20, AC-26). It lists the comments of
 * this board and posts new ones through the page comment API; a comment of the author can be
 * edited or deleted here, with the same API the page's comment panel uses.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { ApiError } from '../api'
import { useAuth } from '../stores/auth'
import { relativeTime, toast } from '../utils'
import type { Comment } from '../types'
import {
  boardCommentError,
  commentsOfBoard,
  createBoardComment,
  deleteBoardComment,
  flattenThreads,
  listPageComments,
  updateBoardComment,
} from './BoardComment'

/**
 * Comment permission is separate from board editing (PRD §9.1, B7 ruling A): space readers
 * may view and post comments while the board stays read-only. If the server refuses the
 * account (401 / 403), the panel falls back to a read-only notice and shows the error.
 */
const props = withDefaults(defineProps<{
  pageId: number
  boardId: number
  title: string
  /** Whether this account may write comments (default: any account that may read the page). */
  commentable?: boolean
}>(), { commentable: true })
const emit = defineEmits<{ (e: 'close'): void; (e: 'comments-changed'): void }>()

const auth = useAuth()
const all = ref<Comment[]>([])
const body = ref('')
const busy = ref(false)
const error = ref('')
const loading = ref(false)
const editingId = ref<number | null>(null)
const editBody = ref('')
const replyTo = ref<number | null>(null)
const replyBody = ref('')
const canComment = computed(() => props.commentable)
/** The server said this account may not comment (401 / 403). */
const commentDenied = ref(false)

function noteError(e: unknown): void {
  error.value = boardCommentError(e)
  if (e instanceof ApiError && (e.status === 401 || e.status === 403)) commentDenied.value = true
}

const threads = computed(() => commentsOfBoard(all.value, props.boardId))
const rows = computed(() => flattenThreads(threads.value))

async function load() {
  loading.value = true
  error.value = ''
  try {
    all.value = await listPageComments(props.pageId)
  } catch (e) {
    noteError(e)
  } finally {
    loading.value = false
  }
}

async function submit() {
  if (!canComment.value || commentDenied.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await createBoardComment(props.pageId, props.boardId, props.title, body.value)
    body.value = ''
    await load()
    emit('comments-changed')
    toast('评论已发布')
  } catch (e) {
    noteError(e)
  } finally {
    busy.value = false
  }
}

async function submitReply(parentId: number) {
  if (!canComment.value || commentDenied.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await createBoardComment(props.pageId, props.boardId, props.title, replyBody.value, { parentId })
    replyBody.value = ''
    replyTo.value = null
    await load()
    emit('comments-changed')
  } catch (e) {
    noteError(e)
  } finally {
    busy.value = false
  }
}

function startEdit(comment: Comment) {
  editingId.value = comment.id
  editBody.value = comment.body
}

async function saveEdit(comment: Comment) {
  if (!canComment.value || commentDenied.value) return
  busy.value = true
  error.value = ''
  try {
    await updateBoardComment(comment.id, editBody.value)
    editingId.value = null
    await load()
    emit('comments-changed')
  } catch (e) {
    noteError(e)
  } finally {
    busy.value = false
  }
}

async function remove(comment: Comment) {
  if (!canComment.value || commentDenied.value) return
  busy.value = true
  error.value = ''
  try {
    await deleteBoardComment(comment.id)
    await load()
    emit('comments-changed')
    toast('评论已删除')
  } catch (e) {
    noteError(e)
  } finally {
    busy.value = false
  }
}

function isMine(comment: Comment): boolean {
  return auth.user?.id === comment.userId
}

onMounted(load)
watch(() => props.boardId, load)
</script>

<template>
  <aside class="board-comments" aria-label="画板评论" data-board-comments>
    <header class="board-comments-head">
      <span class="board-comments-title">评论 ( {{ rows.length }} )</span>
      <button type="button" class="board-comments-close" title="收起评论" aria-label="收起评论" data-action="close-comments" @click="emit('close')">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </header>
    <div class="board-comments-list">
      <p v-if="loading" class="board-comments-empty">加载中…</p>
      <p v-else-if="!rows.length" class="board-comments-empty">还没有评论</p>
      <article v-for="row in rows" :key="row.comment.id" class="board-comment" :style="{ marginLeft: `${row.depth * 18}px` }"
               :data-comment-id="row.comment.id">
        <div class="board-comment-meta">
          <strong>{{ row.comment.author }}</strong>
          <span>{{ relativeTime(row.comment.createdAt) }}</span>
          <span v-if="row.depth" class="board-comment-reply">回复</span>
        </div>
        <template v-if="editingId === row.comment.id">
          <textarea v-model="editBody" class="board-comment-input" data-comment-edit-input />
          <div class="board-comment-actions">
            <button type="button" class="board-control" data-action="save-comment" @click="saveEdit(row.comment)">保存</button>
            <button type="button" class="board-control" @click="editingId = null">取消</button>
          </div>
        </template>
        <template v-else>
          <p class="board-comment-body">{{ row.comment.body }}</p>
          <div class="board-comment-actions">
            <button v-if="canComment && !commentDenied" type="button" class="board-comment-link" data-action="reply-comment" @click="replyTo = row.comment.id">回复</button>
            <template v-if="isMine(row.comment) && canComment && !commentDenied">
              <button type="button" class="board-comment-link" data-action="edit-comment" @click="startEdit(row.comment)">编辑</button>
              <button type="button" class="board-comment-link" data-action="delete-comment" @click="remove(row.comment)">删除</button>
            </template>
          </div>
          <div v-if="replyTo === row.comment.id && canComment && !commentDenied" class="board-comment-reply-form">
            <textarea v-model="replyBody" class="board-comment-input" placeholder="回复这条评论" data-reply-input />
            <button type="button" class="board-control" data-action="send-reply" @click="submitReply(row.comment.id)">发送</button>
          </div>
        </template>
      </article>
    </div>
    <p v-if="error" class="board-comments-error" role="alert" data-comment-error>{{ error }}</p>
    <div v-if="canComment && !commentDenied" class="board-comment-form">
      <textarea v-model="body" class="board-comment-input" placeholder="对整块画板发表评论…" data-board-comment-input />
      <button type="button" class="board-control" :disabled="busy || !body.trim()" data-action="send-board-comment" @click="submit">发表评论</button>
    </div>
    <p v-else class="board-comments-empty" data-comment-readonly>只读，不能评论</p>
  </aside>
</template>

<style scoped>
.board-comments {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 8;
  display: flex;
  flex-direction: column;
  width: 297px;
  border-left: 1px solid var(--line);
  background: #fff;
}
.board-comments-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 12px;
  box-sizing: border-box;
  border-bottom: 1px solid var(--line);
  font-weight: 600;
  font-size: 14px;
}
.board-comments-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-size: 18px;
  cursor: pointer;
}
.board-comments-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px;
}
.board-comments-empty {
  margin: 8px 0;
  font-size: 12px;
  color: var(--text-2);
}
.board-comment {
  margin-bottom: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line-soft);
}
.board-comment-meta {
  display: flex;
  gap: 8px;
  align-items: baseline;
  font-size: 12px;
  color: var(--text-2);
}
.board-comment-meta strong {
  color: var(--text-1);
}
.board-comment-reply {
  padding: 0 4px;
  border-radius: 3px;
  background: var(--line-soft);
}
.board-comment-body {
  margin: 4px 0;
  font-size: 13px;
  white-space: pre-wrap;
  word-break: break-word;
}
.board-comment-actions {
  display: flex;
  gap: 10px;
}
.board-comment-link {
  padding: 0;
  border: 0;
  background: none;
  font-size: 12px;
  color: var(--primary);
  cursor: pointer;
}
.board-comment-input {
  width: 100%;
  min-height: 56px;
  margin: 6px 0;
  padding: 6px 8px;
  box-sizing: border-box;
  border: 1px solid var(--line);
  border-radius: 6px;
  font: inherit;
  font-size: 13px;
  resize: vertical;
}
.board-comment-reply-form {
  margin-top: 6px;
}
.board-comment-form {
  padding: 10px 12px;
  border-top: 1px solid var(--line);
}
.board-comments-error {
  margin: 0;
  padding: 6px 12px;
  font-size: 12px;
  color: #d83931;
}
</style>
