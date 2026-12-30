<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import type {
  DocumentInfo,
  DocumentPrivacy,
  OperationCategory,
  OperationItem,
  PageAccess,
  VisitItem,
} from '../types'
import {
  OPERATION_FILTERS,
  audienceAvatarIsGeneric,
  audienceAvatarText,
  formatBytes,
  operationActionLabel,
  operationSummary,
  pageRoleLabel,
} from '../permissionRules'
import { fullTime, toast } from '../utils'
import Modal from './Modal.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ pageKey: string; pageTitle: string; access: PageAccess; returnFocusSelector?: string }>()
const emit = defineEmits<{ close: []; permissionsChanged: [] }>()

type InfoTab = 'info' | 'visits' | 'operations' | 'privacy'
const tab = ref<InfoTab>('info')

// ---------------------------------------------------------------- info & stats

const info = ref<DocumentInfo | null>(null)
const infoLoading = ref(true)
const infoError = ref('')
let infoSeq = 0

async function loadInfo() {
  const seq = ++infoSeq
  infoLoading.value = true
  infoError.value = ''
  try {
    const data = await api.get<DocumentInfo>(`/pages/${encodeURIComponent(props.pageKey)}/info`)
    if (seq !== infoSeq) return
    info.value = data
  } catch (e) {
    if (seq !== infoSeq) return
    infoError.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    if (seq === infoSeq) infoLoading.value = false
  }
}

onMounted(() => { void loadInfo() })

// ---------------------------------------------------------------- visits

const visits = ref<VisitItem[]>([])
const visitsMeta = ref<{ visitors: number; visitCount: number; todayNew: number }>({
  visitors: 0,
  visitCount: 0,
  todayNew: 0,
})
const visitsHasMore = ref(false)
const visitsCursor = ref<string | null>(null)
const visitsLoading = ref(false)
const visitsLoadingMore = ref(false)
const visitsError = ref('')
const visitsLoaded = ref(false)
const visitsForbidden = ref(false)
let visitsSeq = 0

const visitsLocked = computed(() => !props.access.can.viewVisits || visitsForbidden.value)

async function loadVisits(reset = true) {
  if (visitsLocked.value) return
  if (!reset && (!visitsHasMore.value || visitsLoadingMore.value)) return
  if (reset) {
    visitsLoading.value = true
    visitsError.value = ''
    visitsCursor.value = null
  } else {
    visitsLoadingMore.value = true
  }
  const seq = ++visitsSeq
  const params = new URLSearchParams({ limit: '20' })
  if (!reset && visitsCursor.value) params.set('cursor', visitsCursor.value)
  try {
    const data = await api.get<{
      items: VisitItem[]
      totalVisitors: number
      visitorCount: number
      visitCount: number
      todayNew: number
      todayVisits?: number
      hasMore: boolean
      nextCursor: string | null
    }>(`/pages/${encodeURIComponent(props.pageKey)}/visits?${params.toString()}`)
    if (seq !== visitsSeq) return
    visits.value = reset ? data.items : [...visits.value, ...data.items]
    visitsMeta.value = {
      visitors: data.totalVisitors ?? data.visitorCount ?? 0,
      visitCount: data.visitCount ?? 0,
      todayNew: data.todayNew ?? data.todayVisits ?? 0,
    }
    visitsHasMore.value = data.hasMore
    visitsCursor.value = data.nextCursor
    visitsLoaded.value = true
  } catch (e) {
    if (seq !== visitsSeq) return
    if (e instanceof ApiError && e.status === 403) {
      visitsForbidden.value = true
      visits.value = []
      emit('permissionsChanged')
    } else {
      if (reset) visitsError.value = errorMessage(e)
      else visitsError.value = errorMessage(e)
    }
  } finally {
    if (seq === visitsSeq) {
      visitsLoading.value = false
      visitsLoadingMore.value = false
    }
  }
}

// ---------------------------------------------------------------- operations

const opFilter = ref<OperationCategory>('all')
const operations = ref<OperationItem[]>([])
const opsHasMore = ref(false)
const opsCursor = ref<string | null>(null)
const opsLoading = ref(false)
const opsLoadingMore = ref(false)
const opsError = ref('')
const opsLoaded = ref(false)
const opsForbidden = ref(false)
let opsSeq = 0

const opsLocked = computed(() => !props.access.can.viewOperations || opsForbidden.value)
const opsFilterLabel = computed(() =>
  OPERATION_FILTERS.find((item) => item.key === opFilter.value)?.label ?? '全部')
const opsEmptyText = computed(() => {
  if (opFilter.value === 'duplicate') return '暂无创建副本的操作记录'
  if (opFilter.value === 'all') return '暂无操作记录'
  return `暂无「${opsFilterLabel.value}」操作记录`
})

async function loadOperations(reset = true) {
  if (opsLocked.value) return
  if (!reset && (!opsHasMore.value || opsLoadingMore.value)) return
  if (reset) {
    opsLoading.value = true
    opsError.value = ''
    opsCursor.value = null
  } else {
    opsLoadingMore.value = true
  }
  const seq = ++opsSeq
  const params = new URLSearchParams({ category: opFilter.value, limit: '20' })
  if (!reset && opsCursor.value) params.set('cursor', opsCursor.value)
  try {
    const data = await api.get<{
      items: OperationItem[]
      hasMore: boolean
      nextCursor: string | null
    }>(`/pages/${encodeURIComponent(props.pageKey)}/operations?${params.toString()}`)
    if (seq !== opsSeq) return
    operations.value = reset ? data.items : [...operations.value, ...data.items]
    opsHasMore.value = data.hasMore
    opsCursor.value = data.nextCursor
    opsLoaded.value = true
    opsError.value = ''
  } catch (e) {
    if (seq !== opsSeq) return
    if (e instanceof ApiError && e.status === 403) {
      opsForbidden.value = true
      operations.value = []
      emit('permissionsChanged')
    } else {
      opsError.value = errorMessage(e)
    }
  } finally {
    if (seq === opsSeq) {
      opsLoading.value = false
      opsLoadingMore.value = false
    }
  }
}

function chooseFilter(key: OperationCategory) {
  if (opFilter.value === key) return
  opFilter.value = key
  operations.value = []
  opsLoaded.value = false
  if (tab.value === 'operations' && !opsLocked.value) void loadOperations(true)
}

// ---------------------------------------------------------------- privacy

const privacy = ref<DocumentPrivacy | null>(null)
const privacyLoading = ref(false)
const privacyLoaded = ref(false)
const privacyError = ref('')
const privacySaving = ref(false)
const confirmRecordOff = ref(false)

async function loadPrivacy() {
  if (privacyLoaded.value) return
  privacyLoading.value = true
  privacyError.value = ''
  try {
    privacy.value = await api.get<DocumentPrivacy>('/me/document-privacy')
    privacyLoaded.value = true
  } catch (e) {
    privacyError.value = errorMessage(e)
  } finally {
    privacyLoading.value = false
  }
}

async function savePrivacy(next: DocumentPrivacy) {
  if (!privacy.value || privacySaving.value) return
  const previous = { ...privacy.value }
  privacy.value = { ...next }
  privacySaving.value = true
  privacyError.value = ''
  try {
    privacy.value = await api.put<DocumentPrivacy>('/me/document-privacy', {
      recordVisits: next.recordVisits,
      showAvatar: next.showAvatar,
    })
    toast('隐私设置已保存')
  } catch (e) {
    privacy.value = previous
    privacyError.value = errorMessage(e)
    toast(`隐私设置保存失败：${errorMessage(e)}`, 'error')
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    privacySaving.value = false
  }
}

function requestRecordVisits(next: boolean) {
  if (!privacy.value || privacySaving.value) return
  if (!next) {
    confirmRecordOff.value = true
    return
  }
  void savePrivacy({ recordVisits: true, showAvatar: privacy.value.showAvatar })
}

function confirmDisableRecordVisits() {
  confirmRecordOff.value = false
  if (!privacy.value) return
  void savePrivacy({ recordVisits: false, showAvatar: privacy.value.showAvatar })
}

function requestShowAvatar(next: boolean) {
  if (!privacy.value || privacySaving.value) return
  void savePrivacy({ recordVisits: privacy.value.recordVisits, showAvatar: next })
}

// ---------------------------------------------------------------- tabs

function switchTab(next: InfoTab) {
  tab.value = next
  if (next === 'visits' && !visitsLocked.value && !visitsLoaded.value && !visitsLoading.value) {
    void loadVisits(true)
  }
  if (next === 'operations' && !opsLocked.value && !opsLoaded.value && !opsLoading.value) {
    void loadOperations(true)
  }
  if (next === 'privacy') void loadPrivacy()
}

watch(() => props.access.can.viewVisits, (can) => {
  if (!can) {
    visitsForbidden.value = true
    visits.value = []
  }
})
watch(() => props.access.can.viewOperations, (can) => {
  if (!can) {
    opsForbidden.value = true
    operations.value = []
  }
})
watch(() => props.access.effectiveRole, (role) => {
  if (role === 'manage') {
    visitsForbidden.value = false
    opsForbidden.value = false
  }
})
</script>

<template>
  <Modal title="文档信息" wide xwide :return-focus-selector="returnFocusSelector" @close="emit('close')">
    <div class="docinfo-layout">
      <nav class="docinfo-nav" aria-label="文档信息导航">
        <p class="docinfo-doc-title ellipsis" :title="pageTitle">{{ pageTitle || '无标题' }}</p>
        <button type="button" :class="{ on: tab === 'info' }" @click="switchTab('info')">
          <AppIcon name="file" :size="16" /> 信息与数据
        </button>
        <button type="button" :class="{ on: tab === 'visits' }" @click="switchTab('visits')">
          <AppIcon name="users" :size="16" />
          <span>访问记录</span>
          <AppIcon v-if="visitsLocked" name="lock" :size="13" class="docinfo-nav-lock" />
        </button>
        <button type="button" :class="{ on: tab === 'operations' }" @click="switchTab('operations')">
          <AppIcon name="clock" :size="16" />
          <span>操作记录</span>
          <AppIcon v-if="opsLocked" name="lock" :size="13" class="docinfo-nav-lock" />
        </button>
        <span class="docinfo-nav-spacer" />
        <button type="button" class="docinfo-nav-privacy" :class="{ on: tab === 'privacy' }"
                @click="switchTab('privacy')">
          <AppIcon name="settings" :size="16" /> 隐私设置
        </button>
      </nav>

      <div class="docinfo-content">
        <!-- 信息与数据 -->
        <section v-if="tab === 'info'" class="docinfo-panel" aria-label="信息与数据">
          <div v-if="infoLoading" class="docinfo-state muted">加载文档信息…</div>
          <div v-else-if="infoError" class="docinfo-state form-error">
            <span>{{ infoError }}</span>
            <button type="button" class="btn small" @click="loadInfo">重试</button>
          </div>
          <template v-else-if="info">
            <h4 class="docinfo-section-title">基础信息</h4>
            <dl class="docinfo-meta-grid">
              <div>
                <dt>所有者</dt>
                <dd>{{ info.owner.name }}<small v-if="info.owner.username" class="muted">（{{ info.owner.username }}）</small></dd>
              </div>
              <div>
                <dt>创建者</dt>
                <dd>{{ info.createdBy.name }}<small v-if="info.createdBy.username" class="muted">（{{ info.createdBy.username }}）</small></dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{{ fullTime(info.createdAt) }}</dd>
              </div>
              <div>
                <dt>最近修改</dt>
                <dd>{{ fullTime(info.updatedAt) }}</dd>
              </div>
            </dl>

            <h4 class="docinfo-section-title">文档统计</h4>
            <div class="docinfo-stat-grid three">
              <div class="docinfo-stat">
                <span>总字数</span>
                <strong>{{ info.stats.totalWords }}</strong>
              </div>
              <div class="docinfo-stat">
                <span>总字符数</span>
                <strong>{{ info.stats.totalChars }}</strong>
              </div>
              <div class="docinfo-stat">
                <span>文档大小</span>
                <strong>{{ formatBytes(info.stats.sizeBytes) }}</strong>
              </div>
            </div>

            <h4 class="docinfo-section-title">互动统计</h4>
            <div class="docinfo-stat-grid five">
              <div class="docinfo-stat">
                <span>访问人数</span>
                <strong>{{ info.engagement.visitors }}</strong>
              </div>
              <div class="docinfo-stat">
                <span>访问次数</span>
                <strong>{{ info.engagement.visits }}</strong>
              </div>
              <div class="docinfo-stat">
                <span>今日新增</span>
                <strong>{{ info.engagement.todayVisits }}</strong>
              </div>
              <div class="docinfo-stat">
                <span>点赞总数</span>
                <strong>{{ info.engagement.likes }}</strong>
              </div>
              <div class="docinfo-stat">
                <span>评论总数</span>
                <strong>{{ info.engagement.comments }}</strong>
              </div>
            </div>
            <p class="docinfo-note tiny muted">
              统计由服务端实时计算；关闭“展示访问记录”的用户及其历史访问会从访问统计中移除。
            </p>
          </template>
        </section>

        <!-- 访问记录 -->
        <section v-else-if="tab === 'visits'" class="docinfo-panel" aria-label="访问记录">
          <div v-if="visitsLocked" class="docinfo-locked">
            <AppIcon name="lock" :size="22" />
            <strong>访问记录仅文档可管理者可查看</strong>
            <p class="muted tiny">
              你当前对该文档的有效角色为「{{ pageRoleLabel(access.effectiveRole) }}」。为避免无效请求，此页不会加载访问者数据。
            </p>
          </div>
          <template v-else>
            <div class="docinfo-inline-stats">
              <span>访问人数 <strong>{{ visitsMeta.visitors }}</strong></span>
              <span>访问次数 <strong>{{ visitsMeta.visitCount }}</strong></span>
              <span>今日新增 <strong>{{ visitsMeta.todayNew }}</strong></span>
            </div>
            <p class="docinfo-note tiny muted">
              仅显示最近 90 天内有访问记录的用户，按最近访问时间倒序；同步、API 轮询、导出和在线心跳不计入访问。
            </p>
            <div v-if="visitsLoading" class="docinfo-state muted">加载访问记录…</div>
            <div v-else-if="visitsError" class="docinfo-state form-error">
              <span>{{ visitsError }}</span>
              <button type="button" class="btn small" @click="loadVisits(true)">重试</button>
            </div>
            <div v-else-if="visitsLoaded && !visits.length" class="docinfo-empty">
              <strong>暂无访问记录</strong>
              <p class="muted tiny">最近 90 天内没有可展示的访问者。</p>
            </div>
            <template v-else-if="visits.length">
              <div class="docinfo-table-head visit-grid">
                <span>访问者</span><span>部门</span><span>访问次数</span><span>最近访问时间</span>
              </div>
              <div v-for="visit in visits" :key="visit.userId" class="docinfo-table-row visit-grid">
                <span class="visit-person">
                  <span class="avatar small" :class="{ generic: audienceAvatarIsGeneric(visit) }">{{ audienceAvatarText(visit) }}</span>
                  <span class="visit-person-text">
                    <strong>{{ visit.name }}</strong>
                    <small class="muted">{{ visit.username }}</small>
                  </span>
                </span>
                <span class="muted">{{ visit.department || '未设置部门' }}</span>
                <span>{{ visit.visitCount }}</span>
                <span :title="fullTime(visit.visitedAt)">{{ fullTime(visit.visitedAt) }}</span>
              </div>
              <div v-if="visitsHasMore" class="docinfo-more">
                <button type="button" class="btn small" :disabled="visitsLoadingMore" @click="loadVisits(false)">
                  {{ visitsLoadingMore ? '加载中…' : '加载更多' }}
                </button>
              </div>
            </template>
          </template>
        </section>

        <!-- 操作记录 -->
        <section v-else-if="tab === 'operations'" class="docinfo-panel" aria-label="操作记录">
          <div v-if="opsLocked" class="docinfo-locked">
            <AppIcon name="lock" :size="22" />
            <strong>操作记录仅文档可管理者可查看</strong>
            <p class="muted tiny">
              你当前对该文档的有效角色为「{{ pageRoleLabel(access.effectiveRole) }}」。此页不会发起操作记录请求。
            </p>
          </div>
          <template v-else>
            <div class="docinfo-filters" role="tablist" aria-label="操作记录筛选">
              <button v-for="filter in OPERATION_FILTERS" :key="filter.key" type="button"
                      role="tab" :aria-selected="opFilter === filter.key"
                      :class="{ on: opFilter === filter.key }" @click="chooseFilter(filter.key)">
                {{ filter.label }}
              </button>
            </div>
            <div v-if="opsLoading" class="docinfo-state muted">加载操作记录…</div>
            <div v-else-if="opsError" class="docinfo-state form-error">
              <span>{{ opsError }}</span>
              <button type="button" class="btn small" @click="loadOperations(true)">重试</button>
            </div>
            <div v-else-if="opsLoaded && !operations.length" class="docinfo-empty">
              <strong>{{ opsEmptyText }}</strong>
              <p v-if="opFilter === 'duplicate'" class="muted tiny">
                P0 暂不提供创建副本功能，因此不会有该类记录；后续版本会在这里展示。
              </p>
              <p v-else class="muted tiny">当前筛选下没有可展示的操作。</p>
            </div>
            <template v-else-if="operations.length">
              <div class="docinfo-table-head op-grid">
                <span>操作人</span><span>时间</span><span>动作</span><span>对象</span><span>变更摘要</span>
              </div>
              <div v-for="item in operations" :key="item.id" class="docinfo-table-row op-grid">
                <span class="op-actor">
                  <strong>{{ item.actorName || item.actor?.name || '未知用户' }}</strong>
                  <small class="muted">{{ item.actorDepartment || item.actor?.department || '未设置部门' }}</small>
                </span>
                <span :title="fullTime(item.createdAt)">{{ fullTime(item.createdAt) }}</span>
                <span class="op-action">{{ operationActionLabel(item.action) }}</span>
                <span class="ellipsis" :title="item.targetLabel || '—'">{{ item.targetLabel || '—' }}</span>
                <span class="op-summary">{{ operationSummary(item) }}</span>
              </div>
              <div v-if="opsHasMore" class="docinfo-more">
                <button type="button" class="btn small" :disabled="opsLoadingMore" @click="loadOperations(false)">
                  {{ opsLoadingMore ? '加载中…' : '加载更多' }}
                </button>
              </div>
            </template>
          </template>
        </section>

        <!-- 隐私设置 -->
        <section v-else class="docinfo-panel" aria-label="隐私设置">
          <div v-if="privacyLoading" class="docinfo-state muted">加载隐私设置…</div>
          <div v-else-if="privacyError && !privacy" class="docinfo-state form-error">
            <span>{{ privacyError }}</span>
            <button type="button" class="btn small" @click="loadPrivacy">重试</button>
          </div>
          <template v-else-if="privacy">
            <h4 class="docinfo-section-title">权限与隐私</h4>
            <p class="docinfo-note tiny muted">
              以下为你的个人级隐私设置，对你访问的所有文档生效；关闭只影响访问记录与头像展示，不会删除操作记录。
            </p>
            <div class="privacy-row">
              <div class="privacy-text">
                <strong>展示访问记录</strong>
                <p class="muted tiny">默认开启。关闭后停止记录你的访问，并将你历史访问从访问人数、访问次数、今日新增和访问列表中移除。</p>
              </div>
              <button type="button" class="switch" role="switch" :aria-checked="privacy.recordVisits"
                      :class="{ on: privacy.recordVisits }" :disabled="privacySaving"
                      :aria-label="privacy.recordVisits ? '关闭展示访问记录' : '开启展示访问记录'"
                      @click="requestRecordVisits(!privacy.recordVisits)">
                <span class="switch-knob" />
              </button>
            </div>
            <div v-if="confirmRecordOff" class="privacy-confirm" role="alertdialog" aria-label="确认关闭展示访问记录">
              <p><strong>确认关闭“展示访问记录”？</strong></p>
              <p class="tiny">关闭后，历史访问会从统计中移除且不再记录；重新开启后旧访问不会恢复。</p>
              <div class="privacy-confirm-actions">
                <button type="button" class="btn small" :disabled="privacySaving" @click="confirmRecordOff = false">取消</button>
                <button type="button" class="btn primary small" :disabled="privacySaving" @click="confirmDisableRecordVisits">
                  {{ privacySaving ? '保存中…' : '确认关闭' }}
                </button>
              </div>
            </div>
            <div class="privacy-row">
              <div class="privacy-text">
                <strong>展示访问头像</strong>
                <p class="muted tiny">默认开启。关闭后不影响访问人数、次数与访问行，只在访问记录、在线协作者和点赞列表中显示通用头像。</p>
              </div>
              <button type="button" class="switch" role="switch" :aria-checked="privacy.showAvatar"
                      :class="{ on: privacy.showAvatar }" :disabled="privacySaving"
                      :aria-label="privacy.showAvatar ? '关闭展示访问头像' : '开启展示访问头像'"
                      @click="requestShowAvatar(!privacy.showAvatar)">
                <span class="switch-knob" />
              </button>
            </div>
            <p v-if="privacyError" class="form-error privacy-error">保存失败：{{ privacyError }}（已恢复原开关状态）</p>
          </template>
        </section>
      </div>
    </div>
    <footer class="modal-foot">
      <button type="button" class="btn" @click="emit('close')">关闭</button>
    </footer>
  </Modal>
</template>

<style scoped>
.docinfo-layout { display: flex; min-height: 0; flex: 1; }
.docinfo-nav { width: 170px; flex: none; padding: 10px 10px 14px; border-right: 1px solid var(--line-soft); display: flex; flex-direction: column; gap: 3px; }
.docinfo-doc-title { margin: 2px 8px 8px; font-size: 12px; color: var(--text-3); }
.docinfo-nav button {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 8px 9px; border: 0;
  border-radius: var(--radius); background: transparent; text-align: left; font-size: 13px; color: var(--text-2);
}
.docinfo-nav button:hover { background: var(--hover); }
.docinfo-nav button.on { background: var(--primary-soft); color: var(--primary); font-weight: 500; }
.docinfo-nav-lock { margin-left: auto; color: var(--text-3); }
.docinfo-nav-spacer { flex: 1; min-height: 16px; }
.docinfo-nav-privacy { border-top: 1px solid var(--line-soft) !important; border-radius: 0 !important; padding-top: 11px !important; }
.docinfo-content { flex: 1; min-width: 0; overflow-y: auto; padding: 12px 20px 16px; max-height: 60vh; }
.docinfo-panel { display: flex; flex-direction: column; gap: 9px; }
.docinfo-state { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; padding: 22px 4px; font-size: 13px; }
.docinfo-empty { padding: 18px 8px; text-align: center; display: flex; flex-direction: column; gap: 4px; }
.docinfo-empty strong { font-weight: 500; color: var(--text-2); }
.docinfo-section-title { margin: 6px 0 0; font-size: 13px; font-weight: 600; }
.docinfo-section-title:first-child { margin-top: 0; }
.docinfo-meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 9px 16px; margin: 0; }
.docinfo-meta-grid div { min-width: 0; }
.docinfo-meta-grid dt { color: var(--text-3); font-size: 12px; margin-bottom: 2px; }
.docinfo-meta-grid dd { margin: 0; font-size: 13px; overflow-wrap: anywhere; }
.docinfo-stat-grid { display: grid; gap: 8px; }
.docinfo-stat-grid.three { grid-template-columns: repeat(3, 1fr); }
.docinfo-stat-grid.five { grid-template-columns: repeat(5, 1fr); }
.docinfo-stat { padding: 9px 10px; border: 1px solid var(--line-soft); border-radius: 8px; background: #fafbfc; display: flex; flex-direction: column; gap: 3px; }
.docinfo-stat span { color: var(--text-3); font-size: 11px; }
.docinfo-stat strong { font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; }
.docinfo-note { margin: 0; line-height: 1.5; }
.docinfo-locked { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 28px 16px; text-align: center; }
.docinfo-locked .app-icon { color: var(--text-3); }
.docinfo-locked p { margin: 0; max-width: 340px; line-height: 1.5; }
.docinfo-inline-stats { display: flex; flex-wrap: wrap; gap: 8px 18px; font-size: 13px; color: var(--text-2); }
.docinfo-inline-stats strong { color: var(--text); font-weight: 600; margin-left: 4px; }
.docinfo-table-head { display: grid; gap: 10px; padding: 7px 8px; border-radius: 6px; background: var(--table-head-bg); color: var(--text-2); font-size: 12px; }
.docinfo-table-row { display: grid; gap: 10px; align-items: center; padding: 9px 8px; border-bottom: 1px solid var(--line-soft); font-size: 12px; }
.visit-grid { grid-template-columns: minmax(160px, 1.4fr) minmax(90px, 1fr) 64px minmax(130px, 1.1fr); }
.op-grid { grid-template-columns: minmax(96px, 1fr) minmax(108px, 1.2fr) 74px minmax(68px, .8fr) minmax(120px, 1.6fr); }
.visit-person { display: flex; align-items: center; gap: 7px; min-width: 0; }
.visit-person .avatar.generic { background: #eef0f2; color: var(--text-3); }
.visit-person-text, .op-actor { display: flex; flex-direction: column; min-width: 0; }
.visit-person-text strong, .op-actor strong { font-weight: 500; }
.visit-person-text small, .op-actor small { font-size: 11px; }
.op-action { color: var(--text); font-weight: 500; }
.op-summary { color: var(--text-2); overflow-wrap: anywhere; }
.docinfo-more { display: flex; justify-content: center; padding-top: 6px; }
.docinfo-filters { display: flex; flex-wrap: wrap; gap: 4px; }
.docinfo-filters button { border: 0; border-radius: 999px; padding: 5px 10px; background: transparent; color: var(--text-2); font-size: 12px; }
.docinfo-filters button:hover { background: var(--hover); }
.docinfo-filters button.on { background: var(--primary-soft); color: var(--primary); font-weight: 500; }
.privacy-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 11px 0; border-bottom: 1px solid var(--line-soft); }
.privacy-row:last-of-type { border-bottom: 0; }
.privacy-text { display: flex; flex-direction: column; gap: 3px; }
.privacy-text strong { font-size: 13px; font-weight: 500; }
.privacy-text p { margin: 0; line-height: 1.5; }
.switch {
  position: relative; width: 38px; height: 22px; flex: none; border: 0; border-radius: 999px;
  background: #d7d9dd; transition: background 0.15s ease; padding: 0;
}
.switch.on { background: var(--primary); }
.switch:disabled { opacity: .6; }
.switch-knob { position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.2); transition: transform 0.15s ease; }
.switch.on .switch-knob { transform: translateX(16px); }
.privacy-confirm { padding: 10px 12px; border: 1px solid #f3d19e; border-radius: 8px; background: #fff8eb; display: flex; flex-direction: column; gap: 6px; }
.privacy-confirm p { margin: 0; line-height: 1.45; }
.privacy-confirm-actions { display: flex; justify-content: flex-end; gap: 6px; }
.privacy-error { margin: 0; padding: 8px 10px; border-radius: var(--radius); background: #fff1f0; }
@media (max-width: 780px) {
  .docinfo-layout { flex-direction: column; }
  .docinfo-nav { width: 100%; border-right: 0; border-bottom: 1px solid var(--line-soft); flex-direction: row; flex-wrap: wrap; align-items: center; padding: 8px 10px; }
  .docinfo-doc-title { width: 100%; margin: 0 0 4px; }
  .docinfo-nav-spacer { display: none; }
  .docinfo-nav button { width: auto; white-space: nowrap; }
  .docinfo-nav-privacy { border-top: 0 !important; padding-top: 8px !important; }
  .docinfo-content { max-height: 54vh; padding: 12px 14px 14px; }
  .docinfo-stat-grid.five { grid-template-columns: repeat(3, 1fr); }
  .visit-grid { grid-template-columns: minmax(130px, 1.3fr) minmax(80px, 1fr) 56px; }
  .visit-grid > span:nth-child(4) { display: none; }
  .op-grid { grid-template-columns: 1fr 1fr; }
  .op-grid > span:nth-child(2), .op-grid > span:nth-child(4) { display: none; }
}
</style>
