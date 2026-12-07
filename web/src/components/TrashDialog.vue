<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { api, errorMessage } from '../api'
import type { TrashItem } from '../types'
import { relativeTime, toast } from '../utils'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: [] }>()
const items = ref<TrashItem[]>([])
const loading = ref(true)
const error = ref('')

async function load() {
  loading.value = true
  try {
    const data = await api.get<{ pages: TrashItem[] }>('/trash')
    items.value = data.pages
    error.value = ''
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    loading.value = false
  }
}

async function restore(item: TrashItem) {
  try {
    await api.post('/pages/' + encodeURIComponent(item.publicId) + '/restore')
    toast('已恢复「' + (item.title || '无标题') + '」')
    await load()
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

async function purge(item: TrashItem) {
  if (!confirm('彻底删除「' + (item.title || '无标题') + '」？此操作不可恢复。')) return
  try {
    await api.del('/pages/' + encodeURIComponent(item.publicId) + '/purge')
    toast('已彻底删除')
    await load()
  } catch (e) {
    toast(errorMessage(e), 'error')
  }
}

onMounted(load)
</script>

<template>
  <Modal title="回收站" wide @close="emit('close')">
    <div class="trash-body">
      <p v-if="error" class="form-error pad">{{ error }}</p>
      <p v-else-if="loading" class="muted pad">加载中…</p>
      <p v-else-if="!items.length" class="muted pad">回收站是空的</p>
      <div v-else class="trash-list">
        <div v-for="item in items" :key="item.id" class="trash-row">
          <div class="trash-meta">
            <strong>{{ item.title || '无标题' }}</strong>
            <span class="muted tiny">{{ item.spaceIcon }} {{ item.spaceName }} · {{ item.updatedBy }} 删除于 {{ relativeTime(item.deletedAt) }}</span>
          </div>
          <div class="trash-actions">
            <button class="btn small" @click="restore(item)">恢复</button>
            <button class="btn small danger" @click="purge(item)">彻底删除</button>
          </div>
        </div>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.trash-body { padding: 8px 4px; }
.trash-list { display: flex; flex-direction: column; gap: 8px; }
.trash-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--border, #e5e6eb); border-radius: 8px; }
.trash-meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.trash-actions { display: flex; gap: 8px; flex-shrink: 0; }
</style>
