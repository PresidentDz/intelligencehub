<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import { useDebouncedValue } from '../useDebouncedValue'
import type { CollaboratorCandidate, CollaboratorItem, PageAccess } from '../types'
import {
  ADD_ROLE_OPTIONS,
  COLLABORATOR_ROLE_OPTIONS,
  collaboratorPropagationText,
  collaboratorSourceText,
  groupCollaborators,
  pageRoleLabel,
} from '../permissionRules'
import { toast } from '../utils'
import Modal from './Modal.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ pageKey: string; access: PageAccess; returnFocusSelector?: string }>()
const emit = defineEmits<{ close: []; permissionsChanged: [] }>()

const query = ref('')
const debouncedQuery = useDebouncedValue(query, 250)
const items = ref<CollaboratorItem[]>([])
const total = ref(0)
const hasMore = ref(false)
const nextCursor = ref<string | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const listError = ref('')
const loadedOnce = ref(false)
let listSeq = 0

const groups = computed(() => groupCollaborators(items.value))

async function loadList(reset = true) {
  if (reset) {
    loading.value = true
    listError.value = ''
    nextCursor.value = null
    hasMore.value = false
  } else {
    if (!hasMore.value || loadingMore.value) return
    loadingMore.value = true
  }
  const seq = ++listSeq
  const cursor = reset ? null : nextCursor.value
  const params = new URLSearchParams({ limit: '50' })
  if (query.value.trim()) params.set('q', query.value.trim())
  if (cursor) params.set('cursor', cursor)
  try {
    const data = await api.get<{
      items: CollaboratorItem[]
      total: number
      hasMore: boolean
      nextCursor: string | null
    }>(`/pages/${encodeURIComponent(props.pageKey)}/collaborators?${params.toString()}`)
    if (seq !== listSeq) return
    items.value = reset ? data.items : [...items.value, ...data.items]
    total.value = data.total
    hasMore.value = data.hasMore
    nextCursor.value = data.nextCursor
    loadedOnce.value = true
  } catch (e) {
    if (seq !== listSeq) return
    if (reset) items.value = []
    listError.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    if (seq === listSeq) {
      loading.value = false
      loadingMore.value = false
    }
  }
}

watch(debouncedQuery, () => { void loadList(true) })
onMounted(() => { void loadList(true) })

function isReadOnly(item: CollaboratorItem): boolean {
  return item.readOnly || item.protected || !item.actionable || !item.canChangeRole
}

function readOnlyReason(item: CollaboratorItem): string {
  if (item.pageOwner) return '页面所有者不能通过协作者面板降权；请转移所有权'
  if (item.systemAdmin) return '系统管理员不可通过页面权限降权'
  if (item.spaceAdmin) return '空间管理员不可通过页面权限降权'
  return '当前角色不能修改该成员的页面权限'
}

interface PendingChange {
  item: CollaboratorItem
  role: CollaboratorItem['effectiveRole']
  includeDescendants: boolean
}

const pendingChange = ref<PendingChange | null>(null)
const busyUser = ref<number | null>(null)
const restoringUser = ref<number | null>(null)

function onRoleSelect(item: CollaboratorItem, event: Event) {
  const select = event.target as HTMLSelectElement
  const role = select.value as CollaboratorItem['effectiveRole']
  select.value = item.effectiveRole
  if (role === item.effectiveRole) return
  pendingChange.value = {
    item,
    role,
    includeDescendants: item.explicit ? item.includeDescendants : false,
  }
}

function cancelRoleChange() {
  pendingChange.value = null
}

async function confirmRoleChange() {
  const change = pendingChange.value
  if (!change || busyUser.value != null) return
  busyUser.value = change.item.userId
  try {
    await api.put(`/pages/${encodeURIComponent(props.pageKey)}/collaborators/${change.item.userId}`, {
      role: change.role,
      includeDescendants: change.includeDescendants,
    })
    toast(`已更新 ${change.item.name} 的权限`)
    pendingChange.value = null
    await loadList(true)
    emit('permissionsChanged')
  } catch (e) {
    toast(errorMessage(e), 'error')
    pendingChange.value = null
    if (e instanceof ApiError && (e.status === 403 || e.status === 400 || e.status === 409)) {
      void loadList(true)
      emit('permissionsChanged')
    }
  } finally {
    busyUser.value = null
  }
}

async function restoreInheritance(item: CollaboratorItem) {
  if (busyUser.value != null || restoringUser.value != null) return
  restoringUser.value = item.userId
  try {
    await api.del(`/pages/${encodeURIComponent(props.pageKey)}/collaborators/${item.userId}`)
    toast(`已恢复 ${item.name} 的继承权限`)
    await loadList(true)
    emit('permissionsChanged')
  } catch (e) {
    toast(errorMessage(e), 'error')
    if (e instanceof ApiError && (e.status === 403 || e.status === 404 || e.status === 409)) {
      void loadList(true)
      emit('permissionsChanged')
    }
  } finally {
    restoringUser.value = null
  }
}

function roleChangeHint(change: PendingChange): string {
  if (change.role === 'none') {
    return change.includeDescendants
      ? `设为无权限后，${change.item.name} 将失去本页及勾选子页面的访问。可随时“恢复继承”。`
      : `设为无权限后，${change.item.name} 将失去本页访问。可随时“恢复继承”。`
  }
  if (change.role === 'manage') {
    return `将 ${change.item.name} 设为可管理：其可管理协作者与页面权限设置。`
  }
  return change.item.source === 'ancestor'
    ? `将在本页创建显式覆盖（不修改祖先页面）：${change.item.name} 变为「${pageRoleLabel(change.role)}」。`
    : `将 ${change.item.name} 的页面权限改为「${pageRoleLabel(change.role)}」。`
}

// ---------------------------------------------------------------- add collaborators

const addOpen = ref(false)
const candQuery = ref('')
const debouncedCandQuery = useDebouncedValue(candQuery, 250)
const candidates = ref<CollaboratorCandidate[]>([])
const candLoading = ref(false)
const candError = ref('')
let candSeq = 0
const selectedIds = ref<number[]>([])
const selectedById = ref<Record<number, CollaboratorCandidate>>({})
const addRole = ref<'read' | 'edit' | 'manage'>('read')
const addIncludeDescendants = ref(true)
const addNotify = ref(true)
const addNote = ref('')
const adding = ref(false)
const addError = ref('')

async function searchCandidates() {
  const seq = ++candSeq
  candLoading.value = true
  candError.value = ''
  try {
    const data = await api.get<{ items: CollaboratorCandidate[] }>(
      `/pages/${encodeURIComponent(props.pageKey)}/collaborator-candidates?q=${encodeURIComponent(debouncedCandQuery.value.trim())}&limit=20`)
    if (seq !== candSeq) return
    candidates.value = data.items
  } catch (e) {
    if (seq !== candSeq) return
    candidates.value = []
    candError.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    if (seq === candSeq) candLoading.value = false
  }
}

function toggleAdd() {
  addOpen.value = !addOpen.value
  addError.value = ''
  if (addOpen.value) void searchCandidates()
}

watch(debouncedCandQuery, () => {
  if (addOpen.value) void searchCandidates()
})

function toggleCandidate(candidate: CollaboratorCandidate) {
  const index = selectedIds.value.indexOf(candidate.id)
  if (index >= 0) {
    selectedIds.value.splice(index, 1)
    const next = { ...selectedById.value }
    delete next[candidate.id]
    selectedById.value = next
  } else {
    selectedIds.value.push(candidate.id)
    selectedById.value = { ...selectedById.value, [candidate.id]: candidate }
  }
}

function removeSelected(id: number) {
  const index = selectedIds.value.indexOf(id)
  if (index >= 0) selectedIds.value.splice(index, 1)
  const next = { ...selectedById.value }
  delete next[id]
  selectedById.value = next
}

const selectedList = computed(() =>
  selectedIds.value.map((id) => selectedById.value[id]).filter((item): item is CollaboratorCandidate => !!item))

function clearAddForm() {
  selectedIds.value = []
  selectedById.value = {}
  addNote.value = ''
  addError.value = ''
}

async function submitAdd() {
  if (!selectedIds.value.length || adding.value) return
  adding.value = true
  addError.value = ''
  try {
    const result = await api.post<{
      added?: { userId: number; name: string }[]
      updated?: { userId: number; name: string }[]
    }>(`/pages/${encodeURIComponent(props.pageKey)}/collaborators`, {
      userIds: selectedIds.value,
      role: addRole.value,
      includeDescendants: addIncludeDescendants.value,
      notify: addNotify.value,
      ...(addNote.value.trim() ? { note: addNote.value.trim() } : {}),
    })
    const added = result.added?.length ?? 0
    const updated = result.updated?.length ?? 0
    const parts: string[] = []
    if (added) parts.push(`新增 ${added} 人`)
    if (updated) parts.push(`更新 ${updated} 人`)
    toast(parts.length ? `已保存协作者：${parts.join('，')}` : '已保存协作者权限')
    clearAddForm()
    addOpen.value = false
    await loadList(true)
    emit('permissionsChanged')
  } catch (e) {
    addError.value = errorMessage(e)
    if (e instanceof ApiError && (e.status === 403 || e.status === 409)) {
      emit('permissionsChanged')
      void searchCandidates()
      void loadList(true)
    }
  } finally {
    adding.value = false
  }
}

const canManage = computed(() => props.access.can.manageCollaborators)
</script>

<template>
  <Modal title="管理协作者" drawer :busy="adding" :return-focus-selector="returnFocusSelector" @close="emit('close')">
    <div class="modal-body collab-body">
      <div class="collab-toolbar">
        <div class="collab-search">
          <AppIcon name="search" :size="15" />
          <input v-model="query" type="search" placeholder="搜索当前空间成员姓名或账号"
                 aria-label="搜索协作者" autocomplete="off" />
        </div>
        <button type="button" class="btn small primary collab-add-toggle" :disabled="!canManage"
                :title="canManage ? '添加协作者' : '当前权限设置不允许管理协作者'" @click="toggleAdd">
          <AppIcon name="plus" :size="15" /> 添加协作者
        </button>
      </div>

      <p v-if="!canManage" class="collab-lock-note">
        <AppIcon name="lock" :size="15" /> 当前权限设置不允许你添加或修改协作者；列表仅供查看。
      </p>

      <section v-if="addOpen" class="collab-add" aria-label="添加协作者">
        <div class="collab-add-head">
          <strong>添加协作者</strong>
          <button type="button" class="icon-btn" aria-label="收起添加协作者" @click="addOpen = false">
            <AppIcon name="close" :size="15" />
          </button>
        </div>
        <div class="collab-add-search">
          <AppIcon name="search" :size="15" />
          <input v-model="candQuery" type="search" placeholder="搜索空间活跃成员" aria-label="搜索候选成员" autocomplete="off" />
        </div>
        <div class="collab-candidates" role="listbox" aria-label="候选成员">
          <p v-if="candLoading" class="collab-state muted">搜索中…</p>
          <div v-else-if="candError" class="collab-state collab-state-error">
            <span>{{ candError }}</span>
            <button type="button" class="btn small" @click="searchCandidates">重试</button>
          </div>
          <p v-else-if="!candidates.length" class="collab-state muted">没有找到匹配的空间成员</p>
          <template v-else>
            <label v-for="candidate in candidates" :key="candidate.id" class="collab-candidate">
              <input type="checkbox" :checked="selectedIds.includes(candidate.id)" @change="toggleCandidate(candidate)" />
              <span class="avatar small">{{ candidate.name.slice(0, 1) }}</span>
              <span class="collab-candidate-text">
                <strong>{{ candidate.name }}</strong>
                <small>{{ candidate.username }}<template v-if="candidate.department"> · {{ candidate.department }}</template></small>
              </span>
            </label>
          </template>
        </div>
        <div v-if="selectedList.length" class="collab-selected">
          <span v-for="person in selectedList" :key="person.id" class="collab-chip">
            {{ person.name }}
            <button type="button" :aria-label="`移除 ${person.name}`" @click="removeSelected(person.id)">
              <AppIcon name="close" :size="12" />
            </button>
          </span>
        </div>
        <div class="collab-add-options">
          <label>
            <span class="collab-field-label">权限</span>
            <select v-model="addRole" aria-label="新协作者权限">
              <option v-for="option in ADD_ROLE_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
            </select>
          </label>
          <label class="collab-check">
            <input v-model="addIncludeDescendants" type="checkbox" />
            <span>允许访问子页面</span>
          </label>
          <label class="collab-check">
            <input v-model="addNotify" type="checkbox" />
            <span>发送站内通知</span>
          </label>
        </div>
        <label class="collab-note">
          <span class="collab-field-label">备注（可选，{{ addNote.length }}/200）</span>
          <textarea v-model="addNote" rows="2" maxlength="200" placeholder="写入站内通知，不包含页面正文" />
        </label>
        <p v-if="addError" class="form-error">{{ addError }}</p>
        <div class="collab-add-actions">
          <button type="button" class="btn small" :disabled="adding" @click="clearAddForm">取消</button>
          <button type="button" class="btn primary small" :disabled="adding || !selectedList.length" @click="submitAdd">
            {{ adding ? '发送中…' : `发送（${selectedList.length}）` }}
          </button>
        </div>
      </section>

      <p v-if="loadedOnce && !listError" class="collab-total muted tiny">
        共 {{ total }} 位可访问成员（含所有者、管理员与继承角色）
      </p>

      <div v-if="loading" class="collab-state muted">加载协作者…</div>
      <div v-else-if="listError" class="collab-state collab-state-error">
        <span>{{ listError }}</span>
        <button type="button" class="btn small" @click="loadList(true)">重试</button>
      </div>
      <div v-else-if="loadedOnce && !items.length" class="collab-state muted">没有找到匹配的协作者</div>

      <template v-else>
        <section v-for="group in groups" :key="group.key" class="collab-group">
          <h4 class="collab-group-title">{{ group.title }} <span class="muted">{{ group.items.length }}</span></h4>
          <div v-for="item in group.items" :key="item.userId" class="collab-row" :data-user-id="item.userId">
            <div class="collab-person">
              <span class="avatar small">{{ (item.name || '?').slice(0, 1) }}</span>
              <span class="collab-person-text">
                <strong>{{ item.name }}<em v-if="item.pageOwner" class="collab-tag">所有者</em></strong>
                <small>{{ item.username }}<template v-if="item.department"> · {{ item.department }}</template></small>
                <small class="collab-source">
                  {{ collaboratorSourceText(item) }}
                  <template v-if="collaboratorPropagationText(item)"> · {{ collaboratorPropagationText(item) }}</template>
                </small>
              </span>
            </div>
            <div class="collab-controls">
              <template v-if="isReadOnly(item)">
                <span class="collab-role-pill">{{ pageRoleLabel(item.effectiveRole) }}</span>
                <span class="collab-lock tiny muted" :title="readOnlyReason(item)">
                  <AppIcon name="lock" :size="13" /> 只读
                </span>
              </template>
              <div v-else-if="pendingChange && pendingChange.item.userId === item.userId" class="collab-confirm">
                <p class="tiny">{{ roleChangeHint(pendingChange) }}</p>
                <label class="collab-check tiny">
                  <input v-model="pendingChange.includeDescendants" type="checkbox" />
                  <span>同时作用于子页面</span>
                </label>
                <div class="collab-confirm-actions">
                  <button type="button" class="btn small" :disabled="busyUser === item.userId" @click="cancelRoleChange">取消</button>
                  <button type="button" class="btn primary small" :disabled="busyUser === item.userId" @click="confirmRoleChange">
                    {{ busyUser === item.userId ? '保存中…' : '确认' }}
                  </button>
                </div>
              </div>
              <template v-else>
                <select :value="item.effectiveRole" :disabled="!canManage || busyUser === item.userId"
                        :aria-label="`${item.name} 的页面权限`" @change="onRoleSelect(item, $event)">
                  <option v-for="option in COLLABORATOR_ROLE_OPTIONS" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </option>
                </select>
                <button v-if="item.explicit" type="button" class="btn small ghost collab-restore"
                        :disabled="!item.canRemove || restoringUser === item.userId"
                        :title="item.canRemove ? '删除本页显式规则，回退到祖先或空间角色' : '不能移除该协作者'"
                        @click="restoreInheritance(item)">
                  {{ restoringUser === item.userId ? '恢复中…' : '恢复继承' }}
                </button>
              </template>
            </div>
          </div>
        </section>
      </template>

      <div v-if="hasMore && !loading" class="collab-more">
        <button type="button" class="btn small" :disabled="loadingMore" @click="loadList(false)">
          {{ loadingMore ? '加载中…' : '加载更多' }}
        </button>
      </div>
    </div>
    <footer class="modal-foot">
      <button type="button" class="btn" @click="emit('close')">完成</button>
    </footer>
  </Modal>
</template>

<style scoped>
.collab-body { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.collab-toolbar { display: flex; align-items: center; gap: 8px; }
.collab-search, .collab-add-search {
  flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 0 9px;
  border: 1px solid var(--line); border-radius: var(--radius); background: #fff;
}
.collab-search .app-icon, .collab-add-search .app-icon { color: var(--text-3); flex: none; }
.collab-search input, .collab-add-search input { border: 0; box-shadow: none; padding: 7px 2px; background: transparent; }
.collab-add-toggle { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.collab-lock-note { display: flex; align-items: center; gap: 6px; margin: 0; padding: 8px 10px; border-radius: var(--radius); background: #f5f6f7; color: var(--text-2); font-size: 12px; }
.collab-add { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; display: flex; flex-direction: column; gap: 9px; background: #fafbfc; }
.collab-add-head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; }
.collab-candidates { max-height: 190px; overflow-y: auto; border: 1px solid var(--line-soft); border-radius: var(--radius); background: #fff; padding: 3px; }
.collab-state { margin: 0; padding: 10px 6px; font-size: 13px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.collab-state-error { color: var(--danger); }
.collab-candidate { display: flex; align-items: center; gap: 8px; padding: 6px 7px; border-radius: var(--radius); cursor: pointer; }
.collab-candidate:hover { background: var(--hover); }
.collab-candidate input[type="checkbox"] { width: auto; }
.collab-candidate-text, .collab-person-text { display: flex; flex-direction: column; min-width: 0; }
.collab-candidate-text strong, .collab-person-text strong { font-weight: 500; }
.collab-candidate-text small, .collab-person-text small { color: var(--text-3); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.collab-selected { display: flex; flex-wrap: wrap; gap: 6px; }
.collab-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px 2px 8px; border-radius: 999px; background: var(--primary-soft); color: var(--primary); font-size: 12px; }
.collab-chip button { border: 0; background: transparent; display: inline-flex; padding: 1px; color: inherit; }
.collab-add-options { display: grid; grid-template-columns: minmax(110px, 1fr) auto auto; gap: 10px; align-items: end; }
.collab-add-options label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.collab-add-options .collab-check { flex-direction: row; align-items: center; gap: 6px; padding-bottom: 7px; white-space: nowrap; }
.collab-check input { width: auto; }
.collab-field-label { color: var(--text-2); font-size: 12px; }
.collab-note { display: flex; flex-direction: column; gap: 4px; }
.collab-add-actions, .collab-confirm-actions { display: flex; justify-content: flex-end; gap: 6px; }
.collab-total { margin: 0; }
.collab-group { display: flex; flex-direction: column; }
.collab-group-title { margin: 10px 0 4px; font-size: 12px; font-weight: 600; color: var(--text-2); }
.collab-group-title .muted { font-weight: 400; margin-left: 4px; }
.collab-row { display: flex; align-items: center; gap: 10px; padding: 8px 2px; border-bottom: 1px solid var(--line-soft); }
.collab-person { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; }
.collab-person-text { gap: 1px; }
.collab-tag { font-style: normal; font-size: 11px; margin-left: 5px; padding: 1px 5px; border-radius: 4px; background: var(--primary-soft); color: var(--primary); }
.collab-source { color: var(--text-2) !important; }
.collab-controls { display: flex; align-items: center; gap: 6px; flex: none; flex-wrap: wrap; justify-content: flex-end; }
.collab-controls select { width: auto; min-width: 96px; padding: 5px 8px; font-size: 12px; }
.collab-role-pill { padding: 3px 8px; border-radius: 999px; background: #f5f6f7; font-size: 12px; color: var(--text-2); }
.collab-lock { display: inline-flex; align-items: center; gap: 3px; }
.collab-confirm { max-width: 290px; padding: 7px 9px; border: 1px solid var(--primary-soft); border-radius: var(--radius); background: #f7f9ff; display: flex; flex-direction: column; gap: 5px; align-items: flex-end; }
.collab-confirm p { margin: 0; text-align: left; color: var(--text-2); line-height: 1.4; }
.collab-restore { white-space: nowrap; }
.collab-more { display: flex; justify-content: center; padding: 10px 0 2px; }
@media (max-width: 640px) {
  .collab-add-options { grid-template-columns: 1fr; }
  .collab-add-options .collab-check { padding-bottom: 0; }
  .collab-row { align-items: flex-start; flex-direction: column; }
  .collab-controls { width: 100%; justify-content: flex-start; }
  .collab-confirm { max-width: none; width: 100%; }
}
</style>
