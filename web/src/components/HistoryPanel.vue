<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import type { PageDetail, Version } from '../types'
import { fullTime, parseTime, toast } from '../utils'
import { useAuth } from '../stores/auth'
import BlockEditor from '../editor/BlockEditor.vue'
import type { TitleLinkContext } from '../editor/linkHeadings'
import Modal from './Modal.vue'
import VersionDiff from './VersionDiff.vue'

const props = defineProps<{
  pageKey: string
  canRestore: boolean
  /** Live title-link context of the current article (PRD v3.2 5.5/D-11). */
  titleLinkContext: TitleLinkContext
  /** Flushes pending editor changes and returns the revision the snapshot should be based on. */
  savePending: () => Promise<number>
}>()
const emit = defineEmits<{ close: []; restored: []; conflict: []; linkHeading: [slug: string] }>()

const auth = useAuth()

const COLLAPSED_AUTOS = 4

const versions = ref<Version[]>([])
const loading = ref(true)
const loadingMore = ref(false)
const hasMore = ref(false)
const expandedDays = ref<Set<string>>(new Set())

const preview = ref<Version | null>(null)
const previewLoading = ref(false)
const previewMode = ref<'content' | 'diff'>('content')
const baseline = ref<{ html: string; label: string; title: string } | null>(null)
const baselineLoading = ref(false)
const confirmingRestore = ref(false)
const restoring = ref(false)

const compareMode = ref(false)
const compareSelection = ref<number[]>([])
const compareLoading = ref(false)
const comparison = ref<{ old: Version; new: Version } | null>(null)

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
    const data = await api.get<{ versions: Version[]; hasMore: boolean }>(
      `/pages/${encodeURIComponent(props.pageKey)}/versions${cursor}`)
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

let previewToken = 0

function versionStamp(version: Version): string {
  return `${versionLabel(version)} · ${fullTime(version.updatedAt)}`
}

async function fetchVersion(id: number): Promise<Version> {
  return (await api.get<{ version: Version }>(
    `/pages/${encodeURIComponent(props.pageKey)}/versions/${id}`)).version
}

async function loadBaseline(version: Version, token: number) {
  baselineLoading.value = true
  try {
    let html = ''
    let label = ''
    let title = ''
    if (version.id === currentVersionId.value) {
      const index = versions.value.findIndex((item) => item.id === version.id)
      const previous = versions.value[index + 1]
      if (!previous) {
        if (token === previewToken) {
          baseline.value = null
          previewMode.value = 'content'
        }
        return
      }
      html = (await fetchVersion(previous.id)).content ?? ''
      label = `上一版本 · ${versionStamp(previous)}`
      title = previous.title
    } else {
      const page = (await api.get<{ page: PageDetail }>(
        `/pages/${encodeURIComponent(props.pageKey)}?sync=true`)).page
      html = page.content
      label = '当前版本'
      title = page.title
    }
    if (token !== previewToken) return
    baseline.value = { html, label, title }
    previewMode.value = 'diff'
  } catch {
    if (token === previewToken) {
      baseline.value = null
      previewMode.value = 'content'
    }
  } finally {
    if (token === previewToken) baselineLoading.value = false
  }
}

async function open(version: Version) {
  if (previewLoading.value) return
  const token = ++previewToken
  previewLoading.value = true
  previewMode.value = 'content'
  baseline.value = null
  try {
    const detail = await fetchVersion(version.id)
    if (token !== previewToken) return
    preview.value = detail
    confirmingRestore.value = false
    renaming.value = false
    renameValue.value = ''
    void loadBaseline(detail, token)
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    if (token === previewToken) previewLoading.value = false
  }
}

const diffPair = computed(() => {
  const version = preview.value
  const base = baseline.value
  if (!version || !base) return null
  if (version.id === currentVersionId.value) {
    return {
      oldHtml: base.html,
      newHtml: version.content ?? '',
      oldLabel: base.label,
      newLabel: `此版本 · ${versionStamp(version)}`,
      oldTitle: base.title,
      newTitle: version.title,
    }
  }
  return {
    oldHtml: version.content ?? '',
    newHtml: base.html,
    oldLabel: `此版本 · ${versionStamp(version)}`,
    newLabel: base.label,
    oldTitle: version.title,
    newTitle: base.title,
  }
})

function toggleCompareMode() {
  compareMode.value = !compareMode.value
  compareSelection.value = []
}

function isSelectedForCompare(id: number): boolean {
  return compareSelection.value.includes(id)
}

function toggleCompareVersion(version: Version) {
  const index = compareSelection.value.indexOf(version.id)
  if (index >= 0) {
    compareSelection.value.splice(index, 1)
    return
  }
  if (compareSelection.value.length >= 2) {
    toast('最多选择两个版本进行对比', 'error')
    return
  }
  compareSelection.value.push(version.id)
}

async function openComparison() {
  if (compareSelection.value.length !== 2) return
  const ids = [...compareSelection.value].sort((a, b) => a - b)
  const older = versions.value.find((version) => version.id === ids[0])
  const newer = versions.value.find((version) => version.id === ids[1])
  if (!older || !newer) return
  compareLoading.value = true
  try {
    const [oldVersion, newVersion] = await Promise.all([fetchVersion(older.id), fetchVersion(newer.id)])
    comparison.value = { old: oldVersion, new: newVersion }
    compareSelection.value = []
  } catch (e) {
    toast(errorMessage(e), 'error')
  } finally {
    compareLoading.value = false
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
    await api.post(`/pages/${encodeURIComponent(props.pageKey)}/versions`, { name, revision })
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
    await api.put(`/pages/${encodeURIComponent(props.pageKey)}/versions/${preview.value.id}`, { name })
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
    await api.post(`/pages/${encodeURIComponent(props.pageKey)}/versions/${preview.value.id}/restore`, { revision })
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

/** A title-form link clicked in the read-only "原文" or "差异" preview jumps the live article. */
function onPreviewLinkHeading(slug: string) {
  emit('linkHeading', slug)
}
</script>

<template>
  <aside class="side-panel">
    <header class="panel-head"><h3>版本历史</h3><button class="icon-btn" aria-label="关闭" @click="emit('close')">✕</button></header>
    <div class="panel-body">
      <div class="version-toolbar">
        <div class="version-toolbar-actions">
          <button class="btn small version-save" @click="openNaming">☆ 另存为版本</button>
          <button class="btn small version-compare-toggle" :class="{ on: compareMode }" @click="toggleCompareMode">
            ⇄ 版本对比
          </button>
        </div>
        <p class="version-hint">
          {{ compareMode ? '选择两个版本进行对比，旧版本删除的内容标红，新版本新增的内容标绿。' : '自动版本按编辑时段合并，并每跨过 1,000 个协作版本生成检查点；命名版本会长期保留。' }}
        </p>
      </div>
      <div v-if="compareMode" class="version-compare-bar">
        <span class="muted">已选 {{ compareSelection.length }}/2</span>
        <button class="btn small" @click="toggleCompareMode">取消</button>
        <button class="btn small primary" :disabled="compareSelection.length !== 2 || compareLoading" @click="openComparison">
          {{ compareLoading ? '加载中…' : '对比所选版本' }}
        </button>
      </div>

      <div v-if="loading" class="version-empty muted">加载中…</div>
      <div v-else-if="!versions.length" class="version-empty muted">还没有历史版本</div>
      <div v-else class="version-list">
        <section v-for="group in groups" :key="group.key" class="version-day">
          <h4 class="version-day-label">{{ group.label }}</h4>
          <button v-for="version in visibleItems(group)" :key="version.id" class="version-row"
                  :class="{ selected: compareMode && isSelectedForCompare(version.id) }"
                  @click="compareMode ? toggleCompareVersion(version) : open(version)">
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
            <span v-if="compareMode" class="version-check" :class="{ on: isSelectedForCompare(version.id) }">
              {{ isSelectedForCompare(version.id) ? '✓' : '' }}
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
          <div class="version-view-toggle">
            <button :class="{ on: previewMode === 'content' }" @click="previewMode = 'content'">原文</button>
            <button :class="{ on: previewMode === 'diff' }" :disabled="baselineLoading || !baseline" @click="previewMode = 'diff'">
              差异
            </button>
          </div>
          <span class="version-banner-time">{{ fullTime(preview.updatedAt) }}</span>
        </div>
        <template v-if="previewMode === 'content'">
          <h1 class="preview-title">{{ preview.title || '无标题' }}</h1>
          <BlockEditor :content="preview.content || ''" :editable="false" :commentable="false" :current-user-id="auth.user?.id"
                       :title-link-context="titleLinkContext" @link-heading="onPreviewLinkHeading" />
        </template>
        <template v-else>
          <div v-if="baselineLoading" class="version-empty muted">正在生成差异…</div>
          <VersionDiff v-else-if="diffPair" :old-html="diffPair.oldHtml" :new-html="diffPair.newHtml"
                       :old-label="diffPair.oldLabel" :new-label="diffPair.newLabel"
                       :old-title="diffPair.oldTitle" :new-title="diffPair.newTitle"
                       :title-link-context="titleLinkContext" @link-heading="onPreviewLinkHeading" />
          <div v-else class="version-empty muted">没有可对比的版本</div>
        </template>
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

    <Modal v-if="comparison" wide title="版本对比" @close="comparison = null">
      <div class="modal-body version-preview">
        <VersionDiff :old-html="comparison.old.content || ''" :new-html="comparison.new.content || ''"
                     :old-label="versionStamp(comparison.old)" :new-label="versionStamp(comparison.new)"
                     :old-title="comparison.old.title" :new-title="comparison.new.title"
                     :title-link-context="titleLinkContext" @link-heading="onPreviewLinkHeading" />
      </div>
      <footer class="modal-foot">
        <button class="btn" @click="comparison = null">关闭</button>
      </footer>
    </Modal>
  </aside>
</template>
