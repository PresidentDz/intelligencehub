<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { api, errorMessage } from '../api'
import type { ApiToken } from '../types'
import { fullTime, relativeTime, toast } from '../utils'

const tokens = ref<ApiToken[]>([])
const loading = ref(false)
const creating = ref(false)
const error = ref('')
const created = ref<string | null>(null)
const form = reactive<{ name: string; scope: 'read' | 'write'; expiresInDays: number | null }>({ name: '', scope: 'write', expiresInDays: 365 })

async function load() {
  loading.value = true
  try {
    tokens.value = (await api.get<{ tokens: ApiToken[] }>('/tokens')).tokens
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

onMounted(load)

async function create() {
  if (creating.value) return
  error.value = ''
  creating.value = true
  try {
    const res = await api.post<{ token: string; name: string }>('/tokens', {
      name: form.name.trim(),
      scope: form.scope,
      expiresInDays: form.expiresInDays,
    })
    created.value = res.token
    form.name = ''
    await load()
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    creating.value = false
  }
}

async function revoke(token: ApiToken) {
  if (!window.confirm(`撤销令牌「${token.name}」？使用它的同步客户端会立即失效。`)) return
  try {
    await api.del(`/tokens/${token.id}`)
    if (created.value) created.value = null
    await load()
    toast('已撤销')
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

async function copy() {
  if (!created.value) return
  try {
    await navigator.clipboard.writeText(created.value)
    toast('已复制到剪贴板')
  } catch {
    toast('复制失败，请手动选择令牌文本', 'error')
  }
}
</script>

<template>
  <div class="token-manager">
    <p class="muted small">
      本地 Markdown 同步客户端使用访问令牌连接服务器。令牌只在创建时显示一次，
      请立即保存；丢失后只能撤销并重新创建。只读令牌只能拉取内容，无法保存修改。
    </p>

    <form class="token-create" @submit.prevent="create">
      <label class="field">
        <span>名称</span>
        <input v-model="form.name" required maxlength="80" placeholder="例如：我的笔记本" />
      </label>
      <label class="field">
        <span>权限</span>
        <select v-model="form.scope">
          <option value="write">读写</option>
          <option value="read">只读</option>
        </select>
      </label>
      <label class="field">
        <span>有效期</span>
        <select v-model="form.expiresInDays">
          <option :value="30">30 天</option>
          <option :value="90">90 天</option>
          <option :value="365">365 天</option>
          <option :value="null">永不过期</option>
        </select>
      </label>
      <button class="btn primary" :disabled="creating">{{ creating ? '创建中…' : '创建令牌' }}</button>
    </form>

    <div v-if="created" class="token-secret">
      <div>
        <strong>新令牌（只显示一次）</strong>
        <code>{{ created }}</code>
      </div>
      <button class="btn small" @click="copy">复制</button>
    </div>

    <p v-if="error" class="form-error">{{ error }}</p>

    <h4 class="token-list-title">已创建的令牌</h4>
    <p v-if="loading" class="muted small">加载中…</p>
    <p v-else-if="!tokens.length" class="muted small">还没有访问令牌。</p>
    <div v-else class="token-table-wrap">
      <table class="table">
        <thead>
          <tr><th>名称</th><th>权限</th><th>创建时间</th><th>最近使用</th><th>过期时间</th><th /></tr>
        </thead>
        <tbody>
          <tr v-for="t in tokens" :key="t.id">
            <td>{{ t.name }}</td>
            <td class="muted tiny">{{ t.scope === 'read' ? '只读' : '读写' }}</td>
            <td class="muted tiny">{{ fullTime(t.createdAt) }}</td>
            <td class="muted tiny">{{ t.lastUsedAt ? relativeTime(t.lastUsedAt) : '从未' }}</td>
            <td class="muted tiny">{{ t.expiresAt ? fullTime(t.expiresAt) : '永不' }}</td>
            <td class="right"><button class="link-btn" @click="revoke(t)">撤销</button></td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
