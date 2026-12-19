import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { api } from '../api'
import type { User } from '../types'

/**
 * Whether the tab holds a live, interactive session. While a logout is running the session
 * cookie has already been cleared, so requests issued in the meantime would fail with 401.
 * Pure so the route-leave decision stays unit-testable without a browser.
 */
export function hasActiveSession(state: { user: User | null; loggingOut: boolean }): boolean {
  return !!state.user && !state.loggingOut
}

/** Leaving a view (e.g. the article's onBeforeRouteLeave) only persists edits with a session. */
export function shouldSaveBeforeLeave(state: { user: User | null; loggingOut: boolean }): boolean {
  return hasActiveSession(state)
}

export const useAuth = defineStore('auth', () => {
  const user = ref<User | null>(null)
  const loaded = ref(false)
  /** Set before the logout request clears the cookie and kept until the leave finishes. */
  const loggingOut = ref(false)
  const isAdmin = computed(() => user.value?.role === 'admin')

  async function load() {
    const data = await api.get<{ user: User | null }>('/auth/me')
    user.value = data.user ?? null
    if (data.user) loggingOut.value = false
    loaded.value = true
  }

  async function login(username: string, password: string) {
    const data = await api.post<{ user: User }>('/auth/login', { username, password })
    user.value = data.user
    loggingOut.value = false
  }

  /**
   * Clears the session. `loggingOut` stays true until the caller has finished navigating
   * away so the route-leave guard and the global 401 handler skip requests without a cookie.
   */
  async function logout() {
    if (loggingOut.value) return
    loggingOut.value = true
    try {
      await api.post('/auth/logout')
    } catch {
      // The session may already be gone; local state still has to be cleared.
    }
    user.value = null
  }

  function finishLogout() {
    loggingOut.value = false
  }

  return { user, loaded, loggingOut, isAdmin, load, login, logout, finishLogout }
})
