<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import { copyText } from '../clipboard'
import { useDebouncedValue } from '../useDebouncedValue'
import type { CollaboratorCandidate, PageAccess, Visibility } from '../types'
import { ADD_ROLE_OPTIONS } from '../permissionRules'
import { toast } from '../utils'
import Modal from './Modal.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  pageKey: string
  pageTitle: string
  access: PageAccess
  spaceVisibility: Visibility
  canonicalUrl: string
  returnFocusSelector?: string
}>()
const emit = defineEmits<{
  close: []
  openSettings: []
  openCollaborators: []
  openPermissionRequests: []
  permissionsChanged: []
}>()

const query = ref('')
const debouncedQuery = useDebouncedValue(query, 250)
const searchOpen = ref(false)
const candidates = ref<CollaboratorCandidate[]>([])
const searching = ref(false)
const searchError = ref('')
let searchSeq = 0

const selected = ref<CollaboratorCandidate | null>(null)
const role = ref<'read' | 'edit' | 'manage'>('read')
const includeDescendants = ref(true)
const notify = ref(true)
const note = ref('')
const sending = ref(false)
const sendError = ref('')

const copied = ref(false)
const copyFailed = ref(false)

const canManageCollaborators = computed(() => props.access.can.manageCollaborators)
const canOpenSettings = computed(() => props.access.effectiveRole === 'manage')
const isPublicSpace = computed(() => props.spaceVisibility === 'public')
const settingsTitle = computed(() =>
  canOpenSettings.value ? '权限设置' : '仅可管理角色可修改权限设置')
const manageTitle = computed(() =>
  canManageCollaborators.value ? '管理协作者' : '当前权限设置不允许管理协作者')

async function searchCandidates() {
  if (!canManageCollaborators.value) return
  const seq = ++searchSeq
  searching.value = true
  searchError.value = ''
  try {
    const data = await api.get<{ items: CollaboratorCandidate[] }>(
      `/pages/${encodeURIComponent(props.pageKey)}/collaborator-candidates?q=${encodeURIComponent(debouncedQuery.value.trim())}&limit=20`)
    if (seq !== searchSeq) return
    candidates.value = data.items
  } catch (e) {
    if (seq !== searchSeq) return
    candidates.value = []
    searchError.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

function onSearchFocus() {
  searchOpen.value = true
  if (canManageCollaborators.value) void searchCandidates()
}

watch(debouncedQuery, () => {
  if (searchOpen.value) void searchCandidates()
})

function chooseCandidate(candidate: CollaboratorCandidate) {
  selected.value = candidate
  searchOpen.value = false
  query.value = ''
  candidates.value = []
  role.value = 'read'
  includeDescendants.value = true
  notify.value = true
  note.value = ''
  sendError.value = ''
}

function clearSelected() {
  selected.value = null
  sendError.value = ''
}

async function sendInvite() {
  if (!selected.value || sending.value) return
  sending.value = true
  sendError.value = ''
  try {
    await api.post(`/pages/${encodeURIComponent(props.pageKey)}/collaborators`, {
      userIds: [selected.value.id],
      role: role.value,
      includeDescendants: includeDescendants.value,
      notify: notify.value,
      ...(note.value.trim() ? { note: note.value.trim() } : {}),
    })
    toast(`已邀请 ${selected.value.name}`)
    clearSelected()
    emit('permissionsChanged')
  } catch (e) {
    sendError.value = errorMessage(e)
    if (e instanceof ApiError && (e.status === 403 || e.status === 409)) emit('permissionsChanged')
  } finally {
    sending.value = false
  }
}

async function copyLink() {
  copyFailed.value = false
  const ok = await copyText(props.canonicalUrl)
  if (ok) {
    copied.value = true
    toast('链接已复制')
    setTimeout(() => { copied.value = false }, 2000)
  } else {
    copyFailed.value = true
    toast('复制失败，请手动复制当前地址', 'error')
  }
}

function selectFallbackUrl(event: FocusEvent) {
  const input = event.target as HTMLInputElement
  input.select()
}
</script>

<template>
  <Modal title="分享文档" :busy="sending" :return-focus-selector="returnFocusSelector" @close="emit('close')">
    <template #head-extra>
      <button type="button" class="btn small ghost share-settings-btn" :disabled="!canOpenSettings"
              :title="settingsTitle" @click="emit('openSettings')">
        <AppIcon name="settings" :size="15" /> 权限设置
      </button>
    </template>
    <div class="modal-body share-body">
      <section class="share-section">
        <p class="share-section-title">邀请协作者</p>
        <template v-if="canManageCollaborators">
          <div v-if="!selected" class="share-search-wrap">
            <div class="share-search">
              <AppIcon name="search" :size="15" />
              <input v-model="query" type="search" placeholder="搜索当前空间成员的姓名或账号"
                     aria-label="搜索当前空间成员" autocomplete="off"
                     @focus="onSearchFocus" @keydown.esc.stop="searchOpen = false" />
            </div>
            <div v-if="searchOpen" class="share-results" role="listbox" aria-label="搜索结果">
              <p v-if="searching" class="share-state muted">搜索中…</p>
              <div v-else-if="searchError" class="share-state share-error">
                <span>{{ searchError }}</span>
                <button type="button" class="btn small" @click="searchCandidates">重试</button>
              </div>
              <p v-else-if="!candidates.length" class="share-state muted">没有找到匹配的空间成员</p>
              <template v-else>
                <button v-for="candidate in candidates" :key="candidate.id" type="button"
                        class="share-candidate" role="option" @click="chooseCandidate(candidate)">
                  <span class="avatar small">{{ candidate.name.slice(0, 1) }}</span>
                  <span class="share-candidate-text">
                    <strong>{{ candidate.name }}</strong>
                    <small>{{ candidate.username }}<template v-if="candidate.department"> · {{ candidate.department }}</template></small>
                  </span>
                </button>
              </template>
            </div>
          </div>
          <div v-if="selected" class="share-invite-card">
            <div class="share-invite-who">
              <span class="avatar small">{{ selected.name.slice(0, 1) }}</span>
              <span class="share-candidate-text">
                <strong>{{ selected.name }}</strong>
                <small>{{ selected.username }}<template v-if="selected.department"> · {{ selected.department }}</template></small>
              </span>
              <button type="button" class="icon-btn" aria-label="取消选择" @click="clearSelected">
                <AppIcon name="close" :size="15" />
              </button>
            </div>
            <div class="share-invite-grid">
              <label>
                <span class="share-field-label">权限</span>
                <select v-model="role" aria-label="邀请权限">
                  <option v-for="option in ADD_ROLE_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
              </label>
              <label class="share-check">
                <input v-model="includeDescendants" type="checkbox" />
                <span>允许访问子页面（含子页）</span>
              </label>
              <label class="share-check">
                <input v-model="notify" type="checkbox" />
                <span>发送站内通知</span>
              </label>
            </div>
            <label class="share-note">
              <span class="share-field-label">备注（可选，{{ note.length }}/200）</span>
              <textarea v-model="note" rows="2" maxlength="200" placeholder="附在站内通知里，不会包含页面正文" />
            </label>
            <p v-if="sendError" class="form-error">{{ sendError }}</p>
            <div class="share-invite-actions">
              <button type="button" class="btn small" :disabled="sending" @click="clearSelected">取消</button>
              <button type="button" class="btn primary small" :disabled="sending" @click="sendInvite">
                {{ sending ? '发送中…' : '发送邀请' }}
              </button>
            </div>
          </div>
        </template>
        <p v-else class="share-hint">
          当前权限设置不允许你邀请协作者。可管理角色可在“权限设置”中调整协作者管理范围。
        </p>
      </section>

      <section class="share-section">
        <p class="share-section-title">当前访问范围</p>
        <div class="share-scope">
          <AppIcon :name="isPublicSpace ? 'globe' : 'lock'" :size="18" />
          <div>
            <strong>{{ isPublicSpace ? '空间内已登录用户默认可阅读' : '仅空间成员按权限访问' }}</strong>
            <p class="tiny muted">
              <template v-if="isPublicSpace">公开空间中的已登录用户默认可阅读；显式“无权限”只影响被点名的成员。</template>
              <template v-else>私有空间只允许空间成员按空间角色与页面权限访问；复制链接不会扩大访问范围。</template>
            </p>
          </div>
        </div>
        <p class="tiny muted share-link-note">
          P0 仅复制站内链接，不提供链接分享或搜索开关；链接访问始终受登录与空间/页面权限控制。
        </p>
      </section>

      <section class="share-section share-copy">
        <div class="share-copy-row">
          <div class="share-url ellipsis" :title="canonicalUrl">{{ canonicalUrl }}</div>
          <button type="button" class="btn small" @click="copyLink">
            <AppIcon name="link" :size="15" /> {{ copied ? '已复制' : '复制链接' }}
          </button>
        </div>
        <div v-if="copyFailed" class="share-copy-fallback">
          <p class="tiny share-error">自动复制失败，请手动复制当前地址：</p>
          <input :value="canonicalUrl" readonly aria-label="当前文档地址" @focus="selectFallbackUrl" />
        </div>
      </section>
    </div>
    <footer class="modal-foot share-foot">
      <div class="share-foot-actions">
        <button v-if="canManageCollaborators" type="button" class="btn small ghost"
                @click="emit('openPermissionRequests')">
          <AppIcon name="lock" :size="15" /> 权限申请
        </button>
        <button type="button" class="btn small ghost" :disabled="!canManageCollaborators"
                :title="manageTitle" @click="emit('openCollaborators')">
          <AppIcon name="users" :size="15" /> 管理协作者
        </button>
      </div>
      <button type="button" class="btn primary" @click="emit('close')">完成</button>
    </footer>
  </Modal>
</template>

<style scoped>
.share-settings-btn { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.share-body { display: flex; flex-direction: column; gap: 16px; }
.share-section { display: flex; flex-direction: column; gap: 8px; }
.share-section-title { margin: 0; font-size: 13px; font-weight: 600; color: var(--text); }
.share-search-wrap { position: relative; }
.share-search { display: flex; align-items: center; gap: 6px; padding: 0 9px; border: 1px solid var(--line); border-radius: var(--radius); background: #fff; }
.share-search .app-icon { color: var(--text-3); flex: none; }
.share-search input { border: 0; box-shadow: none; padding: 8px 2px; background: transparent; }
.share-results {
  max-height: 208px; overflow-y: auto; margin-top: 6px; border: 1px solid var(--line);
  border-radius: var(--radius); background: #fff; box-shadow: var(--shadow); padding: 4px;
}
.share-state { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; margin: 0; font-size: 13px; }
.share-error { color: var(--danger); }
.share-candidate {
  width: 100%; display: flex; align-items: center; gap: 8px; padding: 7px 8px; border: 0;
  border-radius: var(--radius); background: transparent; text-align: left;
}
.share-candidate:hover { background: var(--hover); }
.share-candidate-text { display: flex; flex-direction: column; min-width: 0; }
.share-candidate-text strong { font-weight: 500; }
.share-candidate-text small { color: var(--text-3); font-size: 12px; }
.share-invite-card { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
.share-invite-who { display: flex; align-items: center; gap: 8px; }
.share-invite-who .share-candidate-text { flex: 1; }
.share-invite-grid { display: grid; grid-template-columns: minmax(110px, 1fr) auto auto; gap: 10px; align-items: end; }
.share-invite-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.share-invite-grid .share-check { flex-direction: row; align-items: center; gap: 6px; padding-bottom: 7px; white-space: nowrap; }
.share-check input { width: auto; }
.share-field-label { color: var(--text-2); font-size: 12px; }
.share-note { display: flex; flex-direction: column; gap: 4px; }
.share-invite-actions { display: flex; justify-content: flex-end; gap: 8px; }
.share-hint { margin: 0; padding: 10px 12px; border-radius: var(--radius); background: #f5f6f7; color: var(--text-2); font-size: 13px; }
.share-scope { display: flex; align-items: flex-start; gap: 8px; padding: 10px 12px; border: 1px solid var(--line-soft); border-radius: 8px; background: #fafbfc; }
.share-scope .app-icon { color: var(--text-2); margin-top: 1px; flex: none; }
.share-scope p { margin: 3px 0 0; line-height: 1.45; }
.share-link-note { margin: 0; line-height: 1.45; }
.share-copy-row { display: flex; align-items: center; gap: 8px; }
.share-url { flex: 1; min-width: 0; padding: 7px 10px; border: 1px solid var(--line); border-radius: var(--radius); background: #fafbfc; color: var(--text-2); font-size: 12px; }
.share-copy-fallback { display: flex; flex-direction: column; gap: 4px; }
.share-copy-fallback p { margin: 0; }
.share-foot { justify-content: space-between; }
.share-foot-actions { display: flex; align-items: center; gap: 6px; }
@media (max-width: 560px) {
  .share-invite-grid { grid-template-columns: 1fr; }
  .share-invite-grid .share-check { padding-bottom: 0; }
}
</style>
