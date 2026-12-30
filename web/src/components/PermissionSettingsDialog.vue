<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api, ApiError, errorMessage } from '../api'
import type { PageAccess, PagePermissionSettings, PageSettingRole } from '../types'
import { PAGE_SETTING_OPTIONS } from '../permissionRules'
import { toast } from '../utils'
import Modal from './Modal.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ pageKey: string; access: PageAccess; returnFocusSelector?: string }>()
const emit = defineEmits<{ close: []; saved: []; permissionsChanged: [] }>()

const FIELDS: {
  key: keyof PagePermissionSettings
  label: string
  hint: string
  advanced?: boolean
}[] = [
  {
    key: 'collaboratorMinRole',
    label: '谁可以查看、添加、移除协作者',
    hint: '控制分享弹层中的邀请与“管理协作者”面板。',
  },
  {
    key: 'copyMinRole',
    label: '谁可以复制内容',
    hint: '控制应用内“复制正文”。',
  },
  {
    key: 'exportMinRole',
    label: '谁可以创建副本、打印、下载和导出',
    hint: '控制打印、导出、附件下载与子页面导出。',
  },
  {
    key: 'commentMinRole',
    label: '谁可以评论、回复和点赞',
    hint: '控制评论、回复以及页面和评论点赞。',
  },
  {
    key: 'audienceMinRole',
    label: '谁可以查看访问者与点赞者身份头像',
    hint: '控制在线协作者、访问记录和点赞者列表中的姓名与头像展示。',
    advanced: true,
  },
]

const form = ref<PagePermissionSettings>({ ...props.access.settings })
const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
const saveError = ref('')
const advancedOpen = ref(false)

async function loadSettings() {
  loading.value = true
  loadError.value = ''
  try {
    const data = await api.get<PagePermissionSettings & { updatedAt: string | null }>(
      `/pages/${encodeURIComponent(props.pageKey)}/permission-settings`)
    form.value = {
      copyMinRole: data.copyMinRole,
      exportMinRole: data.exportMinRole,
      commentMinRole: data.commentMinRole,
      collaboratorMinRole: data.collaboratorMinRole,
      audienceMinRole: data.audienceMinRole,
    }
  } catch (e) {
    loadError.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    loading.value = false
  }
}

async function saveSettings() {
  if (saving.value || loading.value || loadError.value) return
  saving.value = true
  saveError.value = ''
  try {
    const body: PagePermissionSettings = {
      copyMinRole: form.value.copyMinRole as PageSettingRole,
      exportMinRole: form.value.exportMinRole as PageSettingRole,
      commentMinRole: form.value.commentMinRole as PageSettingRole,
      collaboratorMinRole: form.value.collaboratorMinRole as PageSettingRole,
      audienceMinRole: form.value.audienceMinRole as PageSettingRole,
    }
    const data = await api.put<PagePermissionSettings & { updatedAt: string | null }>(
      `/pages/${encodeURIComponent(props.pageKey)}/permission-settings`, body)
    form.value = {
      copyMinRole: data.copyMinRole,
      exportMinRole: data.exportMinRole,
      commentMinRole: data.commentMinRole,
      collaboratorMinRole: data.collaboratorMinRole,
      audienceMinRole: data.audienceMinRole,
    }
    toast('权限设置已保存')
    emit('saved')
    emit('close')
  } catch (e) {
    saveError.value = errorMessage(e)
    if (e instanceof ApiError && e.status === 403) emit('permissionsChanged')
  } finally {
    saving.value = false
  }
}

onMounted(() => { void loadSettings() })
</script>

<template>
  <Modal title="权限设置" :busy="saving" :return-focus-selector="returnFocusSelector" @close="emit('close')">
    <div class="modal-body perm-body">
      <p v-if="loading" class="perm-state muted">加载权限设置…</p>
      <div v-else-if="loadError" class="perm-state form-error">
        <span>{{ loadError }}</span>
        <button type="button" class="btn small" @click="loadSettings">重试</button>
      </div>
      <template v-else>
        <p class="perm-lead tiny muted">
          以下设置只对当前文档生效；选择“可阅读/可编辑/可管理的用户”表示该动作需要至少达到对应页面有效角色。
        </p>
        <div v-for="field in FIELDS.filter((f) => !f.advanced)" :key="field.key" class="perm-field">
          <div class="perm-field-text">
            <label :for="`perm-${field.key}`">{{ field.label }}</label>
            <small class="muted">{{ field.hint }}</small>
          </div>
          <select :id="`perm-${field.key}`" v-model="form[field.key]" :disabled="saving">
            <option v-for="option in PAGE_SETTING_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </div>

        <div class="perm-advanced">
          <button type="button" class="perm-advanced-toggle" :aria-expanded="advancedOpen"
                  @click="advancedOpen = !advancedOpen">
            <AppIcon name="settings" :size="15" />
            <span>更多高级设置</span>
            <svg class="perm-caret" :class="{ open: advancedOpen }" viewBox="0 0 20 20" aria-hidden="true">
              <path d="m6 8 4 4 4-4" />
            </svg>
          </button>
          <div v-if="advancedOpen" class="perm-advanced-body">
            <template v-for="field in FIELDS.filter((f) => f.advanced)" :key="field.key">
              <div class="perm-field">
                <div class="perm-field-text">
                  <label :for="`perm-${field.key}`">{{ field.label }}</label>
                  <small class="muted">{{ field.hint }}</small>
                </div>
                <select :id="`perm-${field.key}`" v-model="form[field.key]" :disabled="saving">
                  <option v-for="option in PAGE_SETTING_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
                </select>
              </div>
            </template>
            <p class="perm-na tiny muted">
              对外分享、加密链接、上级申请与自动授权不在本期 P0 范围内，当前不提供这些开关，也不将其显示为可生效的关闭状态。
            </p>
          </div>
        </div>

        <p v-if="saveError" class="form-error perm-error">保存失败：{{ saveError }}。当前输入已保留，可修正后重试。</p>
      </template>
    </div>
    <footer class="modal-foot">
      <button type="button" class="btn" :disabled="saving" @click="emit('close')">取消</button>
      <button type="button" class="btn primary" :disabled="saving || loading || !!loadError" @click="saveSettings">
        {{ saving ? '保存中…' : '保存' }}
      </button>
    </footer>
  </Modal>
</template>

<style scoped>
.perm-body { display: flex; flex-direction: column; gap: 12px; }
.perm-lead { margin: 0; line-height: 1.5; }
.perm-state { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; padding: 12px 0; }
.perm-field { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid var(--line-soft); }
.perm-field:last-child { border-bottom: 0; }
.perm-field-text { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.perm-field-text label { font-size: 13px; color: var(--text); }
.perm-field-text small { line-height: 1.4; }
.perm-field select { width: 150px; flex: none; }
.perm-advanced { border-top: 1px solid var(--line-soft); padding-top: 8px; }
.perm-advanced-toggle {
  display: flex; align-items: center; gap: 6px; width: 100%; padding: 7px 0; border: 0;
  background: transparent; color: var(--text-2); font-size: 13px;
}
.perm-advanced-toggle:hover { color: var(--text); }
.perm-caret { width: 16px; height: 16px; margin-left: auto; fill: none; stroke: currentColor; stroke-width: 1.5; transition: transform 0.15s ease; }
.perm-caret.open { transform: rotate(180deg); }
.perm-advanced-body { display: flex; flex-direction: column; gap: 4px; padding-top: 2px; }
.perm-na { margin: 8px 0 0; padding: 9px 10px; border-radius: var(--radius); background: #f5f6f7; line-height: 1.5; }
.perm-error { margin: 0; padding: 8px 10px; border-radius: var(--radius); background: #fff1f0; }
@media (max-width: 560px) {
  .perm-field { align-items: stretch; flex-direction: column; gap: 6px; }
  .perm-field select { width: 100%; }
}
</style>
