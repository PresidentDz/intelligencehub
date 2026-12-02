import { defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '../api'
import type { NotificationItem } from '../types'

/** The signed-in user's inbox. Shared by the sidebar badge and the notification dialog. */
export const useNotifications = defineStore('notifications', () => {
  const items = ref<NotificationItem[]>([])
  const unread = ref(0)
  const loaded = ref(false)
  const loading = ref(false)

  async function load() {
    loading.value = true
    try {
      const data = await api.get<{ notifications: NotificationItem[]; unread: number }>('/notifications')
      items.value = data.notifications
      unread.value = data.unread
      loaded.value = true
    } finally {
      loading.value = false
    }
  }

  async function markRead(id: number) {
    const item = items.value.find((n) => n.id === id)
    if (!item || item.read) return
    item.read = true
    unread.value = Math.max(0, unread.value - 1)
    await api.post(`/notifications/${id}/read`).catch(() => {})
  }

  async function markAllRead() {
    if (!unread.value) return
    items.value.forEach((n) => { n.read = true })
    unread.value = 0
    await api.post('/notifications/read-all').catch(() => {})
  }

  function reset() {
    items.value = []
    unread.value = 0
    loaded.value = false
  }

  return { items, unread, loaded, loading, load, markRead, markAllRead, reset }
})
