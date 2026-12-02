<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { api, errorMessage } from '../api'
import { useAuth } from '../stores/auth'
import { toast } from '../utils'
import TokenManager from '../components/TokenManager.vue'

const auth = useAuth()

const form = reactive({ currentPassword: '', newPassword: '', confirmPassword: '' })
const error = ref('')
const saving = ref(false)
const tokenRefresh = ref(0)

const roleLabel = computed(() => (auth.user?.role === 'admin' ? '系统管理员' : '成员'))

onMounted(() => {
  document.title = '个人中心 · 知序'
})
onBeforeUnmount(() => {
  document.title = '知序 · 团队知识库'
})

async function submit() {
  if (saving.value) return
  error.value = ''
  if (!form.currentPassword) {
    error.value = '请输入当前密码'
    return
  }
  if (form.newPassword.length < 8) {
    error.value = '新密码至少 8 位'
    return
  }
  if (form.newPassword !== form.confirmPassword) {
    error.value = '两次输入的新密码不一致'
    return
  }
  if (form.newPassword === form.currentPassword) {
    error.value = '新密码不能与当前密码相同'
    return
  }
  saving.value = true
  try {
    await api.put('/auth/password', {
      currentPassword: form.currentPassword,
      newPassword: form.newPassword,
    })
    form.currentPassword = ''
    form.newPassword = ''
    form.confirmPassword = ''
    // Changing the password revokes every token, so refresh the list below.
    tokenRefresh.value++
    toast('密码已修改，其他设备已退出登录')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="page-scroll">
    <div v-if="auth.user" class="settings profile-page">
      <header class="settings-head">
        <h1>个人中心</h1>
        <p class="muted small">管理你的账号信息、登录密码和本地同步令牌。</p>
      </header>

      <div class="profile-layout">
        <aside class="card profile-side">
          <div class="profile-hero">
            <span class="avatar large">{{ auth.user.name.slice(0, 1) }}</span>
            <div class="profile-identity">
              <strong>{{ auth.user.name }}</strong>
              <span class="muted small">@{{ auth.user.username }}</span>
            </div>
          </div>
          <dl class="profile-facts">
            <div><dt>部门</dt><dd>{{ auth.user.department || '未设置' }}</dd></div>
            <div><dt>系统角色</dt><dd>{{ roleLabel }}</dd></div>
            <div><dt>账号状态</dt><dd><span class="profile-status"><i />正常</span></dd></div>
          </dl>
        </aside>

        <div class="profile-main">
          <section class="card profile-section">
            <h2 class="section-title">修改密码</h2>
            <form class="profile-form" @submit.prevent="submit">
              <label class="field">
                <span>当前密码</span>
                <input v-model="form.currentPassword" type="password" autocomplete="current-password" required />
              </label>
              <label class="field">
                <span>新密码</span>
                <input v-model="form.newPassword" type="password" autocomplete="new-password" minlength="8" required placeholder="至少 8 位" />
              </label>
              <label class="field">
                <span>确认新密码</span>
                <input v-model="form.confirmPassword" type="password" autocomplete="new-password" minlength="8" required />
              </label>
              <p v-if="error" class="form-error">{{ error }}</p>
              <p class="muted tiny profile-note">
                修改后，其他浏览器会话和所有访问令牌（包括本地同步客户端）都会被注销，当前登录保持有效。
              </p>
              <div class="profile-actions">
                <button class="btn primary" :disabled="saving">{{ saving ? '保存中…' : '修改密码' }}</button>
              </div>
            </form>
          </section>

          <section class="card profile-section">
            <h2 class="section-title">访问令牌</h2>
            <TokenManager :key="tokenRefresh" />
          </section>
        </div>
      </div>
    </div>
  </div>
</template>
