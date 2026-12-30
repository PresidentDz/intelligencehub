/** Parses the lightweight notification-live event that asks for a fresh permission context. */
export function permissionContextChangeKey(data: string): string | null {
  let message: unknown
  try {
    message = JSON.parse(data)
  } catch {
    return null
  }
  if (!message || typeof message !== 'object') return null
  const { type, pageKey } = message as { type?: unknown; pageKey?: unknown }
  if (type !== 'permission-context-changed' || typeof pageKey !== 'string' || !pageKey) return null
  return pageKey
}

/**
 * Coalesces live context updates: at most one refresh runs at a time, events that arrive
 * while a refresh or form submission is running wait for resume(), and an event received
 * during a refresh schedules one follow-up so a response that raced the commit cannot win.
 */
export function createPermissionContextRefreshQueue(
  canRefresh: () => boolean,
  refresh: () => Promise<void>,
) {
  let pending = false
  let running = false

  async function drain() {
    if (running || !pending || !canRefresh()) return
    pending = false
    running = true
    try {
      await refresh()
    } catch {
      // The existing context stays visible; the next event or manual retry refreshes again.
    } finally {
      running = false
    }
    if (pending) void drain()
  }

  return {
    notify() {
      pending = true
      void drain()
    },
    resume() {
      void drain()
    },
    cancel() {
      pending = false
    },
  }
}
