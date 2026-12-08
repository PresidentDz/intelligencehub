import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'
import { api, apiPath } from '../api'
import type { NotificationItem } from '../types'
import { toast } from '../utils'

/** The signed-in user's inbox. Shared by the sidebar badge and the notification dialog. */
export const useNotifications = defineStore('notifications', () => {
  const items = ref<NotificationItem[]>([])
  const unread = ref(0)
  const loaded = ref(false)
  const loading = ref(false)
  let source: EventSource | undefined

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

  /**
   * The server pushes each committed notification with toast details, then we reload the
   * inbox so the badge and list stay on exactly the same data.
   */
  function connect() {
    if (source || typeof EventSource === 'undefined') return
    const stream = new EventSource(apiPath('/notifications/live'))
    source = stream
    stream.onopen = () => {
      void load().catch(() => {})
    }
    stream.onmessage = (event) => {
      let message: { type?: string; kind?: string; actorName?: string; pageTitle?: string }
      try {
        message = JSON.parse(event.data) as typeof message
      } catch {
        return
      }
      if (message.type === 'notification') {
        const where = message.kind === 'comment' ? '的评论中' : ''
        toast(`${message.actorName || '有人'} 在《${message.pageTitle || '无标题'}》${where} @ 了你`)
      }
      if (message.type === 'notification' || message.type === 'notifications-changed') {
        void load().catch(() => {})
      }
    }
  }

  function disconnect() {
    source?.close()
    source = undefined
  }

  return { items, unread, loaded, loading, load, markRead, markAllRead, reset, connect, disconnect }
})

if (import.meta.hot) acceptHMRUpdate(useNotifications, import.meta.hot)
