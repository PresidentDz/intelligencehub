<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { api, errorMessage } from '../api'
import Modal from '../components/Modal.vue'
import type { Department } from '../types'
import { normalizeDepartmentName, validateDepartmentName } from '../departmentRules'
import { toast } from '../utils'

const departments = ref<Department[]>([])
const loading = ref(true)
const loadError = ref('')
const actionError = ref('')
const busyId = ref<number | null>(null)
let loadSequence = 0
const editor = reactive({
  mode: null as 'create' | 'edit' | null,
  id: null as number | null,
  name: '',
  error: '',
  saving: false,
})

async function load() {
  const current = ++loadSequence
  loading.value = true
  loadError.value = ''
  try {
    const result = await api.get<{ departments: Department[] }>('/admin/departments')
    if (current === loadSequence) departments.value = result.departments
  } catch (cause) {
    if (current === loadSequence) loadError.value = errorMessage(cause)
  } finally {
    if (current === loadSequence) loading.value = false
  }
}

onMounted(load)

function openCreate() {
  Object.assign(editor, { mode: 'create', id: null, name: '', error: '', saving: false })
}

function openEdit(department: Department) {
  Object.assign(editor, { mode: 'edit', id: department.id, name: department.name, error: '', saving: false })
}

function closeEditor() {
  if (editor.saving) return
  editor.mode = null
}

async function saveDepartment() {
  if (!editor.mode || editor.saving) return
  editor.error = validateDepartmentName(editor.name) || ''
  if (editor.error) return
  editor.saving = true
  try {
    const name = normalizeDepartmentName(editor.name)
    if (editor.mode === 'create') {
      await api.post<Department>('/admin/departments', { name })
      toast('已新增部门')
    } else {
      await api.put<Department>(`/admin/departments/${editor.id}`, { name })
      toast('已保存部门名称')
    }
    editor.mode = null
    await load()
  } catch (cause) {
    editor.error = errorMessage(cause)
  } finally {
    editor.saving = false
  }
}

async function setActive(department: Department, active: boolean) {
  if (busyId.value != null) return
  busyId.value = department.id
  actionError.value = ''
  try {
    await api.put<Department>(`/admin/departments/${department.id}`, { active })
    toast(active ? '已启用部门' : '已停用部门')
    await load()
  } catch (cause) {
    actionError.value = errorMessage(cause)
  } finally {
    busyId.value = null
  }
}
</script>

<template>
  <div class="page-scroll">
    <div class="settings">
      <header class="settings-head">
        <h1>部门管理</h1>
        <p class="muted small">维护成员可选择的部门。已停用部门仍会保留，但不会出现在成员部门搜索结果中。</p>
        <div class="hero-actions"><button class="btn primary" @click="openCreate">＋ 新增部门</button></div>
      </header>

      <div v-if="actionError" class="department-alert" role="alert">
        <span>{{ actionError }}</span>
        <button class="link-btn" @click="actionError = ''">关闭</button>
      </div>

      <section v-if="loading" class="card department-state">正在加载部门…</section>
      <section v-else-if="loadError" class="card department-state department-load-error" role="alert">
        <strong>部门加载失败</strong>
        <span>{{ loadError }}</span>
        <button class="btn" @click="load">重新加载</button>
      </section>
      <section v-else-if="!departments.length" class="card department-state">暂无部门</section>
      <section v-else class="card">
        <table class="table">
          <thead><tr><th>部门名称</th><th>状态</th><th>成员数</th><th /></tr></thead>
          <tbody>
            <tr v-for="department in departments" :key="department.id" :class="{ inactive: !department.active }">
              <td>{{ department.name }}</td>
              <td>{{ department.active ? '启用' : '已停用' }}</td>
              <td>{{ department.memberCount }}</td>
              <td class="right department-actions">
                <button class="link-btn" @click="openEdit(department)">编辑</button>
                <button
                  v-if="department.active"
                  class="link-btn"
                  :disabled="busyId === department.id"
                  @click="setActive(department, false)"
                >停用</button>
                <button
                  v-else
                  class="link-btn"
                  :disabled="busyId === department.id"
                  @click="setActive(department, true)"
                >启用</button>
              </td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>

    <Modal v-if="editor.mode" :title="editor.mode === 'create' ? '新增部门' : '编辑部门'" @close="closeEditor">
      <form class="modal-body" @submit.prevent="saveDepartment">
        <label class="field">
          <span>部门名称</span>
          <input v-model="editor.name" autofocus placeholder="请输入部门名称" />
        </label>
        <p v-if="editor.error" class="form-error" role="alert">{{ editor.error }}</p>
        <footer class="modal-foot">
          <button type="button" class="btn" :disabled="editor.saving" @click="closeEditor">取消</button>
          <button class="btn primary" :disabled="editor.saving">{{ editor.saving ? '保存中…' : '保存' }}</button>
        </footer>
      </form>
    </Modal>
  </div>
</template>

<style scoped>
.department-state { display: flex; align-items: center; gap: 12px; min-height: 96px; padding: 20px; color: var(--text-3); }
.department-load-error { color: var(--danger); }
.department-load-error .btn { margin-left: auto; }
.department-alert { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; padding: 10px 14px; border: 1px solid rgba(216, 57, 49, .25); border-radius: 8px; color: var(--danger); background: rgba(216, 57, 49, .06); }
.department-actions { white-space: nowrap; }
.department-actions .link-btn + .link-btn { margin-left: 12px; }
</style>
