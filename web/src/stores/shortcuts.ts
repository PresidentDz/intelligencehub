import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api } from '../api'
import type { Shortcut, ShortcutTargetType } from '../types'

/** At most this many shortcuts per user (product decision Q1). */
export const MAX_SHORTCUTS = 20

/**
 * The signed-in user's sidebar shortcuts.
 *
 * <p>Personal by design: the server only ever returns the caller's own entries, and the
 * store keeps a single copy of that list for the whole application.
 */
export const useShortcuts = defineStore('shortcuts', () => {
  const items = ref<Shortcut[]>([])
  const loaded = ref(false)
  const loading = ref(false)

  const count = computed(() => items.value.length)
  /** True once the user hit the cap; the UI hides or disables the "add" entry points. */
  const full = computed(() => items.value.length >= MAX_SHORTCUTS)
  /** Entries whose target cannot be opened any more. */
  const invalid = computed(() => items.value.filter((item) => item.status !== 'ok'))

  async function load() {
    loading.value = true
    try {
      const data = await api.get<{ shortcuts: Shortcut[] }>('/shortcuts')
      items.value = data.shortcuts
      loaded.value = true
    } finally {
      loading.value = false
    }
  }

  /** Pins a target. Returns whether a new entry was created; false means it was already there. */
  async function add(targetType: ShortcutTargetType, targetId: number) {
    const data = await api.post<{ shortcut: Shortcut; created: boolean }>('/shortcuts', { targetType, targetId })
    if (data.created) {
      items.value = sortByPosition([...items.value, data.shortcut])
    } else {
      const existing = items.value.find((item) => item.id === data.shortcut.id)
      if (existing) Object.assign(existing, data.shortcut)
    }
    return data.created
  }

  async function remove(id: number) {
    await api.del(`/shortcuts/${id}`)
    items.value = items.value.filter((item) => item.id !== id)
  }

  /** Moves an entry to the front of the list (F-14). */
  async function moveToFront(id: number) {
    const ids = items.value.map((item) => item.id)
    const at = ids.indexOf(id)
    if (at <= 0) return
    ids.splice(at, 1)
    ids.unshift(id)
    await reorder(ids)
  }

  /** Persists a new order; the local list is updated first so the drag feels immediate. */
  async function reorder(ids: number[]) {
    const previous = items.value
    // The server rewrites the positions, so the local copy has to follow or the list
    // would still be sorted by the old positions.
    items.value = ids
      .map((id, index) => {
        const item = previous.find((entry) => entry.id === id)
        return item ? { ...item, position: index } : undefined
      })
      .filter((item): item is Shortcut => !!item)
    try {
      await api.put('/shortcuts/order', { ids })
    } catch (e) {
      items.value = previous
      throw e
    }
  }

  function reset() {
    items.value = []
    loaded.value = false
  }

  function sortByPosition(list: Shortcut[]): Shortcut[] {
    return [...list].sort((a, b) => a.position - b.position || a.id - b.id)
  }

  return { items, loaded, loading, count, full, invalid, load, add, remove, reorder, moveToFront, reset }
})
