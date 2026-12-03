<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import type { Version } from '../types'
import { fullTime, parseTime, toast } from '../utils'
import { useAuth } from '../stores/auth'
import BlockEditor from '../editor/BlockEditor.vue'
import Modal from './Modal.vue'

const props = defineProps<{
  pageId: number
  canRestore: boolean
  /** Flushes pending editor changes and returns the revision the snapshot should be based on. */
  savePending: () => Promise<number>
}>()
const emit = defineEmits<{ close: []; restored: []; conflict: [] }>()

const auth = useAuth()

const COLLAPSED_AUTOS = 4

const versions = ref<Version[]>([])
const loading = ref(true)
const loadingMore = ref(false)
const hasMore = ref(false)
const expandedDays = ref<Set<string>>(new Set())

const preview = ref<Version | null>(null)
const previewLoading = ref(false)
const confirmingRestore = ref(false)
const restoring = ref(false)

const naming = ref(false)
const versionName = ref('')
const nameInput = ref<HTMLInputElement | null>(null)
const savingName = ref(false)

const renaming = ref(false)
const renameValue = ref('')
const savingRename = ref(false)

const currentVersionId = computed(() => versions.value[0]?.id ?? null)

async function load(reset = true) {
  if (reset) loading.value = true
  else loadingMore.value = true
  try {
    const cursor = !reset && versions.value.length
      ? `?beforeId=${versions.value[versions.value.length - 1].id}`
      : ''
    const data = await api.get<{ versions: Version[]; hasMore: boolean }>(`/pages/${props.pageId}/versions${cursor}`)
    versions.value = reset ? data.versions : [...versions.value, ...data.versions]
    hasMore.value = data.hasMore
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    loading.value = false
    loadingMore.value = false
  }
}

onMounted(() => void load())

function dayKey(s: string): string {
  const d = parseTime(s)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function dayLabel(s: string): string {
  const d = parseTime(s)
  const now = new Date()
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const days = Math.round((today - start) / 86_400_000)
  if (days === 0) return '今天'
  if (days === 1) return '昨天'
  return d.getFullYear() === now.getFullYear()
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
}

function timeLabel(s: string): string {
  const d = parseTime(s)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

interface DayGroup {
  key: string
  label: string
  items: Version[]
}

const groups = computed<DayGroup[]>(() => {
  const result: DayGroup[] = []
  for (const version of versions.value) {
    const key = dayKey(version.updatedAt)
    let group = result[result.length - 1]
    if (!group || group.key !== key) {
      group = { key, label: dayLabel(version.updatedAt), items: [] }
      result.push(group)
    }
    group.items.push(version)
  }
  return result
})

function isPinned(version: Version): boolean {
  return version.kind !== 'auto' && version.kind !== 'create'
}

/** Named and restore records stay visible; only the noisiest automatic versions fold away. */
function visibleItems(group: DayGroup): Version[] {
  if (expandedDays.value.has(group.key)) return group.items
  const automatic = group.items.filter((version) => !isPinned(version))
  if (automatic.length <= COLLAPSED_AUTOS) return group.items
  const keep = new Set(automatic.slice(0, COLLAPSED_AUTOS).map((version) => version.id))
  group.items.forEach((version) => {
    if (isPinned(version)) keep.add(version.id)
  })
  return group.items.filter((version) => keep.has(version.id))
}

function hiddenCount(group: DayGroup): number {
  return group.items.length - visibleItems(group).length
}

function toggleDay(group: DayGroup) {
  const next = new Set(expandedDays.value)
  if (next.has(group.key)) next.delete(group.key)
  else next.add(group.key)
  expandedDays.value = next
}

function versionLabel(version: Version): string {
  if (version.kind === 'named') return version.name || '命名版本'
  if (version.kind === 'restore') return version.name || '恢复历史版本'
  if (version.kind === 'create') return '创建文档'
  return '自动保存'
}

function versionMeta(version: Version): string {
  const title = version.title.trim()
  const author = title ? `${version.editor} · ${title}` : version.editor
  return version.collabVersion
    ? `${author} · 协作版本 v${version.collabVersion.toLocaleString()}`
    : author
}

function kindLabel(version: Version): string {
  if (version.kind === 'named') return '命名版本'
  if (version.kind === 'restore') return '恢复记录'
  if (version.kind === 'create') return '创建记录'
  return '自动保存的版本'
}

function avatarText(name: string): string {
  return (name || '?').trim().slice(0, 1)
}

async function open(version: Version) {
  if (previewLoading.value) return
  previewLoading.value = true
  try {
    preview.value = (await api.get<{ version: Version }>(`/pages/${props.pageId}/versions/${version.id}`)).version
    confirmingRestore.value = false
    renaming.value = false
    renameValue.value = ''
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    previewLoading.value = false
  }
}

const previewTitle = computed(() => {
  const version = preview.value
  if (!version) return ''
  const name = version.kind === 'named' && version.name ? version.name : fullTime(version.updatedAt)
  return `${name} · ${version.editor}`
})

function defaultVersionName(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `版本 ${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

async function openNaming() {
  versionName.value = defaultVersionName()
  naming.value = true
  await nextTick()
  nameInput.value?.select()
}

function handleVersionError(e: unknown) {
  if (e instanceof ApiError && e.status === 409) emit('conflict')
  toast(errorMessage(e), 'error')
}

async function submitName() {
  const name = versionName.value.trim()
  if (!name) {
    toast('请输入版本名称', 'error')
    return
  }
  savingName.value = true
  try {
    const revision = await props.savePending()
    await api.post(`/pages/${props.pageId}/versions`, { name, revision })
    naming.value = false
    await load()
    toast('已另存为版本')
  } catch (e) {
    handleVersionError(e)
  } finally {
    savingName.value = false
  }
}

function startRename() {
  if (!preview.value) return
  renameValue.value = preview.value.name || ''
  renaming.value = true
}

async function submitRename() {
  if (!preview.value) return
  const name = renameValue.value.trim()
  if (!name) {
    toast('请输入版本名称', 'error')
    return
  }
  savingRename.value = true
  try {
    await api.put(`/pages/${props.pageId}/versions/${preview.value.id}`, { name })
    preview.value.name = name
    const item = versions.value.find((version) => version.id === preview.value?.id)
    if (item) item.name = name
    renaming.value = false
    toast('已重命名')
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    savingRename.value = false
  }
}

async function restore() {
  if (!preview.value) return
  restoring.value = true
  try {
    const revision = await props.savePending()
    await api.post(`/pages/${props.pageId}/versions/${preview.value.id}/restore`, { revision })
    preview.value = null
    emit('restored')
  } catch (e) {
    handleVersionError(e)
  } finally {
    restoring.value = false
  }
}

/** Keeps the dialog open while a restore is in flight so the result is not hidden. */
function closePreview() {
  if (!restoring.value) preview.value = null
}
</script>

<template>
  <aside class="side-panel">
    <header class="panel-head"><h3>版本历史</h3><button class="icon-btn" aria-label="关闭" @click="emit('close')">✕</button></header>
    <div class="panel-body">
      <div class="version-toolbar">
        <button class="btn small version-save" @click="openNaming">☆ 另存为版本</button>
        <p class="version-hint">自动版本按编辑时段合并，并每跨过 1,000 个协作版本生成检查点；命名版本会长期保留。</p>
      </div>

      <div v-if="loading" class="version-empty muted">加载中…</div>
      <div v-else-if="!versions.length" class="version-empty muted">还没有历史版本</div>
      <div v-else class="version-list">
        <section v-for="group in groups" :key="group.key" class="version-day">
          <h4 class="version-day-label">{{ group.label }}</h4>
          <button v-for="version in visibleItems(group)" :key="version.id" class="version-row" @click="open(version)">
            <span class="version-avatar" aria-hidden="true">{{ avatarText(version.editor) }}</span>
            <span class="version-body">
              <span class="version-line">
                <span class="version-time">{{ timeLabel(version.updatedAt) }}</span>
                <span class="version-label ellipsis">{{ versionLabel(version) }}</span>
                <span v-if="version.kind === 'named'" class="version-star" title="命名版本">★</span>
                <span v-if="version.id === currentVersionId" class="badge version-current">当前</span>
              </span>
              <span class="version-meta ellipsis">{{ versionMeta(version) }}</span>
            </span>
          </button>
          <button v-if="hiddenCount(group)" class="version-expand" @click="toggleDay(group)">
            展开其余 {{ hiddenCount(group) }} 个自动版本
          </button>
          <button v-else-if="expandedDays.has(group.key)" class="version-expand" @click="toggleDay(group)">收起</button>
        </section>
        <button v-if="hasMore" class="version-more" :disabled="loadingMore" @click="load(false)">
          {{ loadingMore ? '加载中…' : '加载更早的版本' }}
        </button>
      </div>
    </div>

    <Modal v-if="naming" title="另存为版本" @close="naming = false">
      <div class="modal-body">
        <label class="field">
          <span>版本名称</span>
          <input ref="nameInput" v-model="versionName" maxlength="120" placeholder="例如：上线前定稿"
                 @keydown.enter.prevent="submitName" />
        </label>
        <p class="muted tiny">命名版本不会被后续自动保存覆盖，适合标记重要的修改节点。</p>
      </div>
      <footer class="modal-foot">
        <button class="btn" @click="naming = false">取消</button>
        <button class="btn primary" :disabled="savingName" @click="submitName">{{ savingName ? '保存中…' : '保存版本' }}</button>
      </footer>
    </Modal>

    <Modal v-if="preview" wide :title="previewTitle" @close="closePreview">
      <div class="modal-body version-preview">
        <div class="version-banner">
          <span class="version-banner-dot" aria-hidden="true" />
          <span>{{ kindLabel(preview) }}</span>
          <span v-if="preview.collabVersion" class="version-banner-version">
            协作版本 v{{ preview.collabVersion.toLocaleString() }}
          </span>
          <span v-if="preview.id === currentVersionId" class="badge">当前版本</span>
          <span class="version-banner-time">{{ fullTime(preview.updatedAt) }}</span>
        </div>
        <h1 class="preview-title">{{ preview.title || '无标题' }}</h1>
        <BlockEditor :content="preview.content || ''" :editable="false" :commentable="false" :current-user-id="auth.user?.id" />
      </div>
      <footer class="modal-foot version-preview-foot">
        <template v-if="confirmingRestore">
          <span class="version-confirm-text">当前内容会先保存为一个新的历史版本，再恢复到这里。</span>
          <button class="btn" :disabled="restoring" @click="confirmingRestore = false">取消</button>
          <button class="btn danger" :disabled="restoring" @click="restore">{{ restoring ? '恢复中…' : '确认恢复' }}</button>
        </template>
        <template v-else-if="renaming">
          <input v-model="renameValue" class="version-name-input" maxlength="120" placeholder="版本名称"
                 @keydown.enter.prevent="submitRename" />
          <button class="btn" :disabled="savingRename" @click="renaming = false">取消</button>
          <button class="btn primary" :disabled="savingRename" @click="submitRename">{{ savingRename ? '保存中…' : '保存名称' }}</button>
        </template>
        <template v-else>
          <button v-if="preview.kind === 'named'" class="btn" @click="startRename">重命名</button>
          <button v-if="canRestore && preview.id !== currentVersionId" class="btn primary" @click="confirmingRestore = true">恢复此版本</button>
          <button class="btn" @click="closePreview">关闭</button>
        </template>
      </footer>
    </Modal>
  </aside>
</template>
