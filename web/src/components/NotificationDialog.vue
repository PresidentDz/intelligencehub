<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { errorMessage } from '../api'
import { useNotifications } from '../stores/notifications'
import type { NotificationItem } from '../types'
import { relativeTime } from '../utils'
import { pageLocation } from '../pageLinks'
import Modal from './Modal.vue'

const emit = defineEmits<{ close: [] }>()
const store = useNotifications()
const router = useRouter()
const error = ref('')
const marking = ref(false)

onMounted(async () => {
  try {
    await store.load()
  } catch (e) {
    error.value = errorMessage(e)
  }
})

async function readAll() {
  marking.value = true
  try {
    await store.markAllRead()
  } finally {
    marking.value = false
  }
}

/** Opens the page and asks it to scroll to this mention, or to the comment that mentions you. */
async function open(item: NotificationItem) {
  void store.markRead(item.id)
  emit('close')
  const permissionType = item.type === 'perm_request'
    || item.type === 'perm_granted'
    || item.type === 'perm_rejected'
  const query: Record<string, string> = permissionType
    ? {}
    : item.type === 'comment' && (item.commentPublicId || item.commentId)
      ? { comment: String(item.commentPublicId ?? item.commentId) }
      : item.type === 'task' ? {} : { mention: String(item.occurrence) }
  if (item.type === 'perm_request') query.permissionRequests = '1'
  if (permissionType) query.permissionRecheck = String(Date.now())
  else {
    // Keep the marker in the URL so it can be shared/reloaded, and change the nonce so the
    // same notification reveals again even when its article is already open.
    query.reveal = String(Date.now())
  }
  await router.push(pageLocation(item.pagePublicId, item.pageTitle, query))
}

function notificationIcon(type: NotificationItem['type']): string {
  if (type === 'task') return '⏰'
  if (type === 'perm_request') return '🔐'
  if (type === 'perm_granted') return '✓'
  if (type === 'perm_rejected') return '×'
  return ''
}
</script>

<template>
  <Modal title="通知" wide @close="emit('close')">
    <div class="inbox-body">
      <div class="inbox-tools">
        <span class="muted tiny">{{ store.unread ? `${store.unread} 条未读` : '全部已读' }}</span>
        <button v-if="store.unread" class="btn small ghost" :disabled="marking" @click="readAll">全部标为已读</button>
      </div>
      <p v-if="error" class="form-error pad">{{ error }}</p>
      <p v-else-if="store.loading && !store.loaded" class="muted pad">加载中…</p>
      <p v-else-if="!store.items.length" class="muted pad">暂无通知。有人在文章里 @ 你或任务到期时，会出现在这里。</p>
      <div v-else class="inbox-list">
        <button v-for="item in store.items" :key="item.id" class="inbox-row" :class="{ unread: !item.read }" @click="open(item)">
          <span class="inbox-avatar" :class="{ task: item.type === 'task', permission: item.type.startsWith('perm_') }">
            {{ notificationIcon(item.type) || item.actorName.slice(0, 1) }}
          </span>
          <span class="inbox-main">
            <span v-if="item.type === 'task'" class="inbox-line"><strong>任务提醒</strong> ·《{{ item.pageTitle || '无标题' }}》</span>
            <span v-else-if="item.type === 'perm_request'" class="inbox-line">
              <strong>{{ item.actorName }}</strong> 申请访问《{{ item.pageTitle || '无标题' }}》
            </span>
            <span v-else-if="item.type === 'perm_granted'" class="inbox-line">
              《{{ item.pageTitle || '无标题' }}》的权限申请已通过
            </span>
            <span v-else-if="item.type === 'perm_rejected'" class="inbox-line">
              《{{ item.pageTitle || '无标题' }}》的权限申请未通过
            </span>
            <span v-else class="inbox-line"><strong>{{ item.actorName }}</strong> 在《{{ item.pageTitle || '无标题' }}》<template v-if="item.type === 'comment'">的评论中</template> @ 了你</span>
            <span v-if="item.excerpt" class="inbox-excerpt">{{ item.excerpt }}</span>
            <span class="inbox-meta">{{ item.spaceIcon }} {{ item.spaceName }} · {{ relativeTime(item.createdAt) }}</span>
          </span>
          <span v-if="!item.read" class="inbox-dot" title="未读" />
        </button>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.inbox-body { padding: 4px 8px 12px; overflow-y: auto; }
.inbox-tools { display: flex; align-items: center; justify-content: space-between; padding: 4px 12px 8px; }
.inbox-list { display: flex; flex-direction: column; gap: 2px; }
.inbox-row {
  display: flex; align-items: flex-start; gap: 10px; width: 100%; padding: 10px 12px;
  border: 0; border-radius: 8px; background: none; text-align: left;
}
.inbox-row:hover { background: var(--hover); }
.inbox-row.unread { background: rgba(51, 112, 255, 0.04); }
.inbox-row.unread:hover { background: rgba(51, 112, 255, 0.08); }
.inbox-avatar {
  display: inline-flex; align-items: center; justify-content: center; flex: none; width: 30px; height: 30px;
  margin-top: 1px; border-radius: 50%; background: var(--primary); color: #fff; font-size: 13px;
}
.inbox-avatar.task { background: #fff3e8; color: #d9730d; font-size: 15px; }
.inbox-avatar.permission { background: #edf3ff; color: #315fcb; font-size: 15px; }
.inbox-main { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
.inbox-line { font-size: 14px; line-height: 1.5; color: var(--text); }
.inbox-excerpt {
  font-size: 13px; line-height: 1.5; color: var(--text-2);
  overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
}
.inbox-meta { font-size: 12px; color: var(--text-3); }
.inbox-dot { flex: none; width: 8px; height: 8px; margin-top: 7px; border-radius: 50%; background: var(--primary); }
</style>
