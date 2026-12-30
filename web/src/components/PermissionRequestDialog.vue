<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import { ADD_ROLE_OPTIONS, PAGE_ROLE_LABEL } from '../permissionRules'
import { canGrantRole, grantRoleBlockReason, unicodeLength } from '../permissionRequestRules'
import type { PendingPermissionRequest, PageRoleValue, PageSettingRole } from '../types'
import { fullTime, toast } from '../utils'
import Modal from './Modal.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  pageKey: string
  pageTitle: string
  returnFocusSelector?: string
}>()
const emit = defineEmits<{ close: []; permissionsChanged: [] }>()

interface Draft {
  role: PageSettingRole
  note: string
  busy: boolean
  error: string
}

const items = ref<PendingPermissionRequest[]>([])
const drafts = reactive<Record<number, Draft>>({})
const loading = ref(false)
const loadingMore = ref(false)
const loadedOnce = ref(false)
const error = ref('')
const nextCursor = ref<string | null>(null)
const hasMore = ref(false)
let loadSequence = 0

function roleAllowed(item: PendingPermissionRequest, role: PageSettingRole): boolean {
  return canGrantRole(role, item.requesterEffectiveRole as PageRoleValue, item.maxGrantRole)
}

function allowedRoles(item: PendingPermissionRequest): PageSettingRole[] {
  return ADD_ROLE_OPTIONS.map((option) => option.value).filter((role) => roleAllowed(item, role))
}

function roleReason(item: PendingPermissionRequest, role: PageSettingRole): string {
  return grantRoleBlockReason(role, item.requesterEffectiveRole as PageRoleValue, item.maxGrantRole) ?? ''
}

function defaultRole(item: PendingPermissionRequest): PageSettingRole {
  if (roleAllowed(item, item.requestedRole)) return item.requestedRole
  return allowedRoles(item)[0] ?? item.requestedRole
}

function ensureDrafts(reset = false) {
  if (reset) {
    Object.keys(drafts).forEach((key) => { delete drafts[Number(key)] })
  }
  items.value.forEach((item) => {
    const current = drafts[item.id]
    if (!current || !roleAllowed(item, current.role)) {
      drafts[item.id] = {
        role: defaultRole(item),
        note: current?.note ?? '',
        busy: false,
        error: current?.error ?? '',
      }
    }
  })
}

async function load(reset = true) {
  const sequence = ++loadSequence
  error.value = ''
  if (reset) {
    loading.value = true
    nextCursor.value = null
    hasMore.value = false
  } else {
    if (loadingMore.value || !hasMore.value) return
    loadingMore.value = true
  }
  const query = new URLSearchParams({ status: 'pending', limit: '50' })
  if (!reset && nextCursor.value) query.set('cursor', nextCursor.value)
  try {
    const data = await api.get<{
      items: PendingPermissionRequest[]
      nextCursor: string | null
      hasMore: boolean
    }>(`/pages/${encodeURIComponent(props.pageKey)}/permission-requests?${query.toString()}`)
    if (sequence !== loadSequence) return
    items.value = reset ? data.items : [...items.value, ...data.items]
    nextCursor.value = data.nextCursor
    hasMore.value = data.hasMore
    loadedOnce.value = true
    ensureDrafts(reset)
  } catch (e) {
    if (sequence !== loadSequence) return
    if (reset) {
      items.value = []
      ensureDrafts(true)
    }
    error.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    if (sequence === loadSequence) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

function noteLength(value: string): number {
  return unicodeLength(value)
}

async function review(item: PendingPermissionRequest, action: 'approve' | 'reject') {
  const draft = drafts[item.id]
  if (!draft || draft.busy) return
  if (noteLength(draft.note) > 200) {
    draft.error = '审批备注不能超过 200 个字符'
    return
  }
  if (action === 'approve' && !roleAllowed(item, draft.role)) {
    draft.error = '请选择严格高于申请人当前权限且不超过自身权限的角色'
    return
  }
  draft.busy = true
  draft.error = ''
  try {
    const body = action === 'approve'
      ? { version: item.version, role: draft.role, ...(draft.note.trim() ? { note: draft.note.trim() } : {}) }
      : { version: item.version, ...(draft.note.trim() ? { note: draft.note.trim() } : {}) }
    await api.post(
      `/pages/${encodeURIComponent(props.pageKey)}/permission-requests/${item.id}/${action}`,
      body,
    )
    items.value = items.value.filter((candidate) => candidate.id !== item.id)
    delete drafts[item.id]
    toast(action === 'approve' ? '已同意权限申请' : '已拒绝权限申请')
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      await load(true)
      toast('申请状态已变化，已刷新待处理列表', 'error')
    } else {
      draft.error = errorMessage(e)
      draft.busy = false
      if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
    }
  }
}

onMounted(() => { void load(true) })
</script>

<template>
  <Modal title="权限申请" wide :busy="items.some((item) => drafts[item.id]?.busy)"
         :return-focus-selector="returnFocusSelector" @close="emit('close')">
    <div class="permission-request-dialog">
      <p class="dialog-context">
        <span class="ellipsis">《{{ pageTitle || '无标题' }}》</span>
        <span v-if="loadedOnce && !loading" class="muted">
          {{ hasMore ? `${items.length}+` : items.length }} 条待处理
        </span>
      </p>
      <div v-if="loading && !loadedOnce" class="dialog-state muted">正在加载权限申请…</div>
      <div v-else-if="error && !items.length" class="dialog-state dialog-error">
        <span>{{ error }}</span>
        <button type="button" class="btn small" @click="load(true)">重试</button>
      </div>
      <div v-else-if="!items.length" class="dialog-state muted">暂无待处理申请</div>
      <div v-else class="request-list">
        <article v-for="item in items" :key="item.id" class="request-card">
          <header class="request-head">
            <span class="avatar small">{{ item.requester.name.slice(0, 1) }}</span>
            <div class="requester">
              <strong>{{ item.requester.name }}</strong>
              <span class="muted tiny">{{ item.requester.username }} · 当前{{ PAGE_ROLE_LABEL[item.requesterEffectiveRole] }}</span>
            </div>
            <time class="muted tiny" :datetime="item.submittedAt" :title="fullTime(item.submittedAt)">{{ fullTime(item.submittedAt) }}</time>
          </header>
          <dl class="request-details">
            <div><dt>申请权限</dt><dd>{{ PAGE_ROLE_LABEL[item.requestedRole] }}</dd></div>
            <div><dt>申请备注</dt><dd>{{ item.note || '未填写' }}</dd></div>
          </dl>
          <div v-if="item.canApprove" class="review-grid">
            <label>
              <span class="field-label">最终角色</span>
              <select v-model="drafts[item.id].role" :disabled="drafts[item.id].busy" aria-label="最终角色">
                <option v-for="option in ADD_ROLE_OPTIONS" :key="option.value" :value="option.value"
                        :disabled="!roleAllowed(item, option.value)">
                  {{ option.label }}{{ roleReason(item, option.value) ? `（${roleReason(item, option.value)}）` : '' }}
                </option>
              </select>
            </label>
            <label>
              <span class="field-label">审批备注（可选，{{ noteLength(drafts[item.id].note) }}/200）</span>
              <textarea v-model="drafts[item.id].note" rows="2" :disabled="drafts[item.id].busy"
                        placeholder="同意或拒绝时可填写" />
            </label>
          </div>
          <label v-else>
            <span class="field-label">拒绝备注（可选，{{ noteLength(drafts[item.id].note) }}/200）</span>
            <textarea v-model="drafts[item.id].note" rows="2" :disabled="drafts[item.id].busy"
                      placeholder="申请人已无法获得授权，可填写拒绝原因" />
          </label>
          <p v-if="!item.canApprove" class="role-lock">
            <AppIcon name="lock" :size="14" /> 申请人当前权限或成员状态不允许批准，仅可拒绝并关闭待办。
          </p>
          <p v-if="drafts[item.id].error" class="form-error">{{ drafts[item.id].error }}</p>
          <footer class="request-actions">
            <button type="button" class="btn small" :disabled="drafts[item.id].busy || !item.canReject"
                    @click="review(item, 'reject')">
              {{ drafts[item.id].busy ? '处理中…' : '拒绝' }}
            </button>
            <button type="button" class="btn primary small"
                    :disabled="drafts[item.id].busy || !item.canApprove || !roleAllowed(item, drafts[item.id].role)"
                    :title="item.canApprove ? '按所选角色同意' : '当前不能批准该申请'"
                    @click="review(item, 'approve')">
              同意并授权
            </button>
          </footer>
        </article>
        <div v-if="error" class="dialog-state dialog-error">
          <span>{{ error }}</span>
          <button type="button" class="btn small" @click="load(false)">重试加载更多</button>
        </div>
        <button v-if="hasMore && !error" type="button" class="btn small load-more"
                :disabled="loadingMore" @click="load(false)">
          {{ loadingMore ? '加载中…' : '加载更多' }}
        </button>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.permission-request-dialog { display: flex; flex-direction: column; gap: 12px; padding: 6px 18px 18px; min-height: 0; }
.dialog-context { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0; }
.dialog-state { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 28px 12px; text-align: center; }
.dialog-error { color: var(--danger); }
.request-list { display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
.request-card { display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; }
.request-head { display: flex; align-items: center; gap: 8px; }
.requester { display: flex; flex: 1; min-width: 0; flex-direction: column; }
.request-details { display: grid; grid-template-columns: 1fr 2fr; gap: 10px; margin: 0; }
.request-details div { min-width: 0; }
.request-details dt, .field-label { color: var(--text-2); font-size: 12px; }
.request-details dd { margin: 3px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.review-grid { display: grid; grid-template-columns: 190px 1fr; gap: 10px; }
.review-grid label, .request-card > label { display: flex; flex-direction: column; gap: 4px; }
.role-lock { display: flex; align-items: center; gap: 5px; margin: 0; color: var(--text-2); font-size: 12px; }
.request-actions { display: flex; justify-content: flex-end; gap: 8px; }
.load-more { align-self: center; }
@media (max-width: 560px) {
  .request-details, .review-grid { grid-template-columns: 1fr; }
}
</style>
