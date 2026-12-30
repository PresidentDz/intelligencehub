<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import { useDebouncedValue } from '../useDebouncedValue'
import { useAuth } from '../stores/auth'
import type { CollaboratorCandidate, CollaboratorItem, PageAccess, PageRoleValue } from '../types'
import { COLLABORATOR_ROLE_OPTIONS, pageRoleLabel } from '../permissionRules'
import { toast } from '../utils'
import Modal from './Modal.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  pageKey: string
  pageTitle: string
  access: PageAccess
  returnFocusSelector?: string
}>()
const emit = defineEmits<{ close: []; transferred: []; permissionsChanged: [] }>()
const auth = useAuth()

const query = ref('')
const debouncedQuery = useDebouncedValue(query, 250)
const candidates = ref<CollaboratorCandidate[]>([])
const searching = ref(false)
const searchError = ref('')
let searchSeq = 0

const selected = ref<CollaboratorCandidate | null>(null)
const keepPermission = ref(true)
const keepRole = ref<PageRoleValue>('manage')
const busy = ref(false)
const submitError = ref('')

const ownerId = computed(() => props.access.owner.id)
// Optimistic concurrency token: captured when the dialog opens so a transfer made
// elsewhere while this dialog is open is reported as 409 OWNER_CHANGED (not 403).
const expectedOwnerId = ref(props.access.owner.id)
const staleConflict = ref(false)
const sameAsOwner = ref<CollaboratorItem | null>(null)
const ownerIsAdmin = computed(() => !!sameAsOwner.value && (sameAsOwner.value.systemAdmin || sameAsOwner.value.spaceAdmin))
const ownerAdminLabel = computed(() => {
  if (!sameAsOwner.value) return ''
  if (sameAsOwner.value.systemAdmin && sameAsOwner.value.spaceAdmin) return '系统管理员和空间管理员'
  return sameAsOwner.value.systemAdmin ? '系统管理员' : '空间管理员'
})

async function searchCandidates() {
  const seq = ++searchSeq
  searching.value = true
  searchError.value = ''
  try {
    const data = await api.get<{ items: CollaboratorCandidate[] }>(
      `/pages/${encodeURIComponent(props.pageKey)}/collaborator-candidates?q=${encodeURIComponent(debouncedQuery.value.trim())}&limit=20`)
    if (seq !== searchSeq) return
    candidates.value = data.items.filter((item) => item.id !== ownerId.value && item.id !== auth.user?.id)
  } catch (e) {
    if (seq !== searchSeq) return
    candidates.value = []
    searchError.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    if (seq === searchSeq) searching.value = false
  }
}

async function loadOwnerFlags() {
  try {
    const data = await api.get<{ items: CollaboratorItem[] }>(
      `/pages/${encodeURIComponent(props.pageKey)}/collaborators?limit=200`)
    sameAsOwner.value = data.items.find((item) => item.pageOwner) ?? null
  } catch {
    // The admin hint is best-effort; the transfer itself is still served correctly.
  }
}

watch(debouncedQuery, () => { void searchCandidates() })
onMounted(() => {
  void searchCandidates()
  void loadOwnerFlags()
})

function choose(candidate: CollaboratorCandidate) {
  selected.value = candidate
  submitError.value = ''
}

const previousOwnerRole = computed<PageRoleValue>(() => keepPermission.value ? keepRole.value : 'none')

watch(() => props.access, (next) => {
  if (!staleConflict.value) return
  if (next.can.transferOwner) {
    expectedOwnerId.value = next.owner.id
    submitError.value = '页面所有者已被其他操作修改，已刷新最新所有者信息，请重新选择并确认。'
    staleConflict.value = false
  } else {
    submitError.value = '页面所有者已被其他操作修改，已刷新最新所有者信息。你已不是当前所有者，无法继续转移。'
  }
})

async function submitTransfer() {
  if (!selected.value || busy.value) return
  busy.value = true
  submitError.value = ''
  try {
    await api.post(`/pages/${encodeURIComponent(props.pageKey)}/transfer-owner`, {
      newOwnerId: selected.value.id,
      previousOwnerRole: previousOwnerRole.value,
      expectedOwnerId: expectedOwnerId.value,
    })
    toast(`已将所有权转移给 ${selected.value.name}`)
    emit('transferred')
    emit('permissionsChanged')
    emit('close')
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const code = (e.data as { code?: string } | null)?.code
      if (code === 'OWNER_CHANGED') {
        staleConflict.value = true
        selected.value = null
        emit('permissionsChanged')
        if (props.access.can.transferOwner) {
          expectedOwnerId.value = props.access.owner.id
          submitError.value = '页面所有者已被其他操作修改，已刷新最新所有者信息，请重新选择并确认。'
          staleConflict.value = false
        } else {
          submitError.value = '页面所有者已被其他操作修改，已刷新最新所有者信息。你已不是当前所有者，无法继续转移。'
        }
      } else if (code === 'SPACE_MEMBER_CHANGED') {
        submitError.value = '目标用户已不是当前空间的活跃成员，请重新搜索选择。'
        selected.value = null
        void searchCandidates()
      } else {
        submitError.value = errorMessage(e)
      }
    } else {
      submitError.value = errorMessage(e)
      if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal title="转移所有权" :busy="busy" :return-focus-selector="returnFocusSelector" @close="emit('close')">
    <div class="modal-body transfer-body">
      <div class="transfer-page">
        <span class="muted tiny">当前文档</span>
        <strong class="ellipsis">{{ pageTitle || '无标题' }}</strong>
      </div>
      <p class="transfer-current tiny muted">
        当前所有者：{{ access.owner.name }}<template v-if="access.owner.username">（{{ access.owner.username }}）</template>
      </p>
      <p v-if="ownerIsAdmin" class="transfer-admin-hint tiny">
        <AppIcon name="lock" :size="14" />
        当前所有者是{{ ownerAdminLabel }}；转移后其{{ ownerAdminLabel }}权限不受影响，仍可管理该文档。
      </p>

      <section class="transfer-section">
        <p class="transfer-label">选择新的所有者（仅当前空间活跃成员）</p>
        <div class="transfer-search">
          <AppIcon name="search" :size="15" />
          <input v-model="query" type="search" placeholder="搜索空间成员姓名或账号" aria-label="搜索新所有者" autocomplete="off" />
        </div>
        <div class="transfer-results" role="listbox" aria-label="新所有者候选">
          <p v-if="searching" class="transfer-state muted">搜索中…</p>
          <div v-else-if="searchError" class="transfer-state transfer-error">
            <span>{{ searchError }}</span>
            <button type="button" class="btn small" @click="searchCandidates">重试</button>
          </div>
          <p v-else-if="!candidates.length" class="transfer-state muted">没有找到可转移的空间活跃成员</p>
          <template v-else>
            <button v-for="candidate in candidates" :key="candidate.id" type="button"
                    class="transfer-candidate" :class="{ selected: selected?.id === candidate.id }"
                    role="option" :aria-selected="selected?.id === candidate.id"
                    @click="choose(candidate)">
              <span class="avatar small">{{ candidate.name.slice(0, 1) }}</span>
              <span class="transfer-candidate-text">
                <strong>{{ candidate.name }}</strong>
                <small>{{ candidate.username }}<template v-if="candidate.department"> · {{ candidate.department }}</template></small>
              </span>
              <span v-if="selected?.id === candidate.id" class="transfer-check">已选择</span>
            </button>
          </template>
        </div>
      </section>

      <section class="transfer-section">
        <p class="transfer-label">转移后，我的权限 <span class="muted tiny">（原所有者）</span></p>
        <label class="transfer-choice">
          <input v-model="keepPermission" type="radio" :value="true" />
          <span>保留我的权限</span>
          <select v-model="keepRole" :disabled="!keepPermission || busy" aria-label="原所有者保留的权限">
            <option v-for="option in COLLABORATOR_ROLE_OPTIONS" :key="option.value" :value="option.value">
              {{ option.label }}
            </option>
          </select>
        </label>
        <label class="transfer-choice">
          <input v-model="keepPermission" type="radio" :value="false" />
          <span>不保留我的协作权限（设为无权限）</span>
        </label>
        <p v-if="!keepPermission" class="transfer-warn tiny">
          转移后你将失去该文档的访问能力（更高优先级的管理员规则除外），且无法再打开此文档。
        </p>
        <p v-else class="transfer-note tiny muted">
          转移后，你将仅保留页面级「{{ pageRoleLabel(keepRole) }}」权限；子页面与空间角色不变。
        </p>
      </section>
      <p v-if="submitError" class="form-error transfer-error">{{ submitError }}</p>
    </div>
    <footer class="modal-foot">
      <button type="button" class="btn" :disabled="busy" @click="emit('close')">取消</button>
      <button type="button" class="btn primary" :disabled="busy || !selected" @click="submitTransfer">
        {{ busy ? '转移中…' : '转移' }}
      </button>
    </footer>
  </Modal>
</template>

<style scoped>
.transfer-body { display: flex; flex-direction: column; gap: 10px; }
.transfer-page { display: flex; flex-direction: column; gap: 2px; padding: 9px 11px; border: 1px solid var(--line-soft); border-radius: var(--radius); background: #fafbfc; }
.transfer-page .ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.transfer-current { margin: 0; }
.transfer-admin-hint { display: flex; align-items: flex-start; gap: 6px; margin: 0; padding: 8px 10px; border-radius: var(--radius); background: #fff7e6; color: #8a5a00; line-height: 1.45; }
.transfer-admin-hint .app-icon { flex: none; margin-top: 2px; }
.transfer-section { display: flex; flex-direction: column; gap: 7px; }
.transfer-label { margin: 0; font-size: 13px; font-weight: 600; }
.transfer-search { display: flex; align-items: center; gap: 6px; padding: 0 9px; border: 1px solid var(--line); border-radius: var(--radius); background: #fff; }
.transfer-search .app-icon { color: var(--text-3); flex: none; }
.transfer-search input { border: 0; box-shadow: none; padding: 7px 2px; background: transparent; }
.transfer-results { max-height: 170px; overflow-y: auto; border: 1px solid var(--line); border-radius: var(--radius); padding: 3px; }
.transfer-state { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; padding: 8px 7px; font-size: 13px; }
.transfer-error { color: var(--danger); }
.transfer-candidate { width: 100%; display: flex; align-items: center; gap: 8px; padding: 6px 7px; border: 0; border-radius: var(--radius); background: transparent; text-align: left; }
.transfer-candidate:hover { background: var(--hover); }
.transfer-candidate.selected { background: var(--primary-soft); }
.transfer-candidate-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.transfer-candidate-text strong { font-weight: 500; }
.transfer-candidate-text small { color: var(--text-3); font-size: 12px; }
.transfer-check { color: var(--primary); font-size: 12px; }
.transfer-choice { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--line-soft); border-radius: var(--radius); font-size: 13px; }
.transfer-choice input[type="radio"] { width: auto; }
.transfer-choice select { width: auto; min-width: 96px; margin-left: auto; padding: 4px 8px; font-size: 12px; }
.transfer-warn { margin: 0; color: #b33a35; line-height: 1.45; }
.transfer-note { margin: 0; line-height: 1.45; }
</style>
