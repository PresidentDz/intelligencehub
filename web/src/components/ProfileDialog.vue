<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { api, errorMessage } from '../api'
import { useAuth } from '../stores/auth'
import { toast } from '../utils'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: [] }>()
const auth = useAuth()

const form = reactive({ currentPassword: '', newPassword: '', confirmPassword: '' })
const error = ref('')
const saving = ref(false)

const metaLine = computed(() => [
  auth.user?.department,
  auth.user?.role === 'admin' ? '系统管理员' : '成员',
].filter(Boolean).join(' · '))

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
    toast('密码已修改，其他设备已退出登录')
    emit('close')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Modal title="个人中心" @close="emit('close')">
    <div class="modal-body">
      <div class="profile-card">
        <span class="avatar large">{{ auth.user?.name.slice(0, 1) }}</span>
        <div class="profile-meta">
          <strong>{{ auth.user?.name }}</strong>
          <span class="muted small">@{{ auth.user?.username }}</span>
          <span v-if="metaLine" class="muted tiny">{{ metaLine }}</span>
        </div>
      </div>

      <h4 class="profile-title">修改密码</h4>
      <form @submit.prevent="submit">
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
          <button type="button" class="btn" @click="emit('close')">取消</button>
          <button class="btn primary" :disabled="saving">{{ saving ? '保存中…' : '修改密码' }}</button>
        </div>
      </form>
    </div>
  </Modal>
</template>
