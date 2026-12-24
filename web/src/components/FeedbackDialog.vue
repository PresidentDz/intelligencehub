<script setup lang="ts">
import { reactive, ref } from 'vue'
import { api, errorMessage } from '../api'
import { toast } from '../utils'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: [] }>()
const form = reactive({
  title: '',
  description: '',
  expectedBehavior: '',
  actualBehavior: '',
  errorText: '',
  frequency: '',
  severity: 'MEDIUM',
})
const error = ref('')
const busy = ref(false)
const caseNo = ref('')

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const res = await api.post<{ caseNo: string }>('/feedback', { ...form, pageUrl: location.href })
    caseNo.value = res.caseNo
    toast(`反馈已提交，问题单号 ${res.caseNo}`)
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Modal title="问题反馈" @close="emit('close')">
    <form v-if="!caseNo" class="modal-body" @submit.prevent="submit">
      <p class="muted tiny feedback-tip">反馈会提交到企业级 AI 诊断平台并生成问题单，便于跟踪处理进展。</p>
      <label class="field">
        <span>问题标题</span>
        <input v-model="form.title" maxlength="240" required autofocus placeholder="一句话描述问题，如：保存页面时提示服务器内部错误" />
      </label>
      <label class="field">
        <span>问题描述</span>
        <textarea v-model="form.description" maxlength="8000" rows="3" placeholder="操作步骤、现象、发生时间等" />
      </label>
      <div class="feedback-row">
        <label class="field"><span>期望结果</span><input v-model="form.expectedBehavior" maxlength="2000" placeholder="你期望发生什么" /></label>
        <label class="field"><span>实际结果</span><input v-model="form.actualBehavior" maxlength="2000" placeholder="实际发生了什么" /></label>
      </div>
      <label class="field">
        <span>报错文案（选填）</span>
        <input v-model="form.errorText" maxlength="1000" placeholder="页面上出现的报错提示" />
      </label>
      <div class="feedback-row">
        <label class="field">
          <span>发生频率</span>
          <select v-model="form.frequency">
            <option value="">不确定</option>
            <option value="always">必现</option>
            <option value="sometimes">偶现</option>
            <option value="once">仅一次</option>
          </select>
        </label>
        <label class="field">
          <span>严重程度</span>
          <select v-model="form.severity">
            <option value="CRITICAL">紧急</option>
            <option value="HIGH">高</option>
            <option value="MEDIUM">中</option>
            <option value="LOW">低</option>
          </select>
        </label>
      </div>
      <p v-if="error" class="form-error">{{ error }}</p>
      <footer class="modal-foot">
        <button type="button" class="btn" @click="emit('close')">取消</button>
        <button class="btn primary" :disabled="busy">{{ busy ? '提交中…' : '提交反馈' }}</button>
      </footer>
    </form>
    <div v-else class="modal-body">
      <p class="feedback-done">反馈已提交，问题单号：<strong>{{ caseNo }}</strong></p>
      <p class="muted tiny">可将单号告知平台管理员，处理进展会在诊断平台控制台跟踪。</p>
      <footer class="modal-foot">
        <button type="button" class="btn primary" @click="emit('close')">知道了</button>
      </footer>
    </div>
  </Modal>
</template>

<style scoped>
.feedback-tip { margin: 0 0 12px; }
.feedback-row { display: flex; gap: 12px; }
.feedback-row .field { flex: 1; min-width: 0; }
.feedback-done { margin: 4px 0 8px; }
</style>
