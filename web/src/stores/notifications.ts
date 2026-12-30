import { acceptHMRUpdate, defineStore } from 'pinia'
import { ref } from 'vue'
import { api } from '../api'
import type { NotificationItem } from '../types'
import { toast } from '../utils'
import { subscribeNotifications } from '../live/sharedLiveClient'

/** The signed-in user's inbox. Shared by the sidebar badge and the notification dialog. */
export const useNotifications = defineStore('notifications', () => {
  const items = ref<NotificationItem[]>([])
  const unread = ref(0)
  const loaded = ref(false)
  const loading = ref(false)
  let disconnectLive: (() => void) | undefined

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
    if (disconnectLive) return
    disconnectLive = subscribeNotifications({
      onOpen: () => {
        void load().catch(() => {})
      },
      onMessage: (data) => {
        let message: { type?: string; kind?: string; actorName?: string; pageTitle?: string; excerpt?: string }
        try {
          message = JSON.parse(data) as typeof message
        } catch {
          return
        }
        if (message.type === 'notification') {
          if (message.kind === 'task') {
            toast(message.excerpt || `任务提醒：《${message.pageTitle || '无标题'}》`)
          } else if (message.kind === 'perm_request') {
            toast(`新的页面权限申请：《${message.pageTitle || '无标题'}》`)
          } else if (message.kind === 'perm_granted') {
            toast(`页面权限申请已通过：《${message.pageTitle || '无标题'}》`)
          } else if (message.kind === 'perm_rejected') {
            toast(`页面权限申请未通过：《${message.pageTitle || '无标题'}》`)
          } else {
            const where = message.kind === 'comment' ? '的评论中' : ''
            toast(`${message.actorName || '有人'} 在《${message.pageTitle || '无标题'}》${where} @ 了你`)
          }
        }
        if (message.type === 'notification' || message.type === 'notifications-changed') {
          void load().catch(() => {})
        }
      },
    })
  }

  function disconnect() {
    disconnectLive?.()
    disconnectLive = undefined
  }

  return { items, unread, loaded, loading, load, markRead, markAllRead, reset, connect, disconnect }
})

if (import.meta.hot) acceptHMRUpdate(useNotifications, import.meta.hot)
