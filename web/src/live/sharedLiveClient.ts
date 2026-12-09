import { apiPath } from '../api'

export type LiveHandlers = {
  onOpen?: () => void
  onError?: () => void
  onMessage?: (data: string) => void
}

let worker: SharedWorker | undefined
let workerPort: MessagePort | undefined
let workerUnavailable = false
const notificationHandlers = new Set<LiveHandlers>()
const pageHandlers = new Map<string, Set<LiveHandlers>>()

function messageHandlers(data: unknown): void {
  const message = data as {
    type?: string
    key?: string
    data?: string
  }
  if (message.type === 'notifications-open') {
    for (const handler of notificationHandlers) handler.onOpen?.()
    return
  }
  if (message.type === 'notifications-error') {
    for (const handler of notificationHandlers) handler.onError?.()
    return
  }
  if (message.type === 'notifications-message' && typeof message.data === 'string') {
    for (const handler of notificationHandlers) handler.onMessage?.(message.data)
    return
  }
  if (!message.key) return
  const handlers = pageHandlers.get(message.key)
  if (!handlers) return
  for (const handler of handlers) {
    if (message.type === 'page-open') handler.onOpen?.()
    else if (message.type === 'page-error') handler.onError?.()
    else if (message.type === 'page-message' && typeof message.data === 'string') handler.onMessage?.(message.data)
  }
}

function connectWorker(): MessagePort | undefined {
  if (workerPort) return workerPort
  if (workerUnavailable || typeof SharedWorker === 'undefined') return undefined
  try {
    worker = new SharedWorker(new URL('./sharedLive.worker.ts', import.meta.url), {
      name: 'zhixu-live',
      type: 'module',
    })
    workerPort = worker.port
    workerPort.onmessage = (event) => messageHandlers(event.data)
    workerPort.start()
    return workerPort
  } catch {
    workerUnavailable = true
    worker = undefined
    workerPort = undefined
    return undefined
  }
}

function directEventSource(path: string, handlers: LiveHandlers): () => void {
  const source = new EventSource(path)
  source.onopen = () => handlers.onOpen?.()
  source.onerror = () => handlers.onError?.()
  source.onmessage = (event) => handlers.onMessage?.(event.data)
  return () => source.close()
}

export function subscribeNotifications(handlers: LiveHandlers): () => void {
  notificationHandlers.add(handlers)
  const port = connectWorker()
  if (port) {
    port.postMessage({ type: 'subscribe-notifications', url: apiPath('/notifications/live') })
    return () => {
      notificationHandlers.delete(handlers)
      if (!notificationHandlers.size) port.postMessage({ type: 'unsubscribe-notifications' })
    }
  }
  return directEventSource(apiPath('/notifications/live'), handlers)
}

export function subscribePage(
  key: string,
  clientId: string,
  handlers: LiveHandlers,
): () => void {
  const port = connectWorker()
  if (!port) {
    return directEventSource(
      apiPath(`/pages/${encodeURIComponent(key)}/live?clientId=${encodeURIComponent(clientId)}`),
      handlers,
    )
  }
  let set = pageHandlers.get(key)
  if (!set) {
    set = new Set()
    pageHandlers.set(key, set)
  }
  set.add(handlers)
  const sharedClientId = `shared:${key}`
  port.postMessage({
    type: 'subscribe-page',
    key,
    url: apiPath(
      `/pages/${encodeURIComponent(key)}/live?clientId=${encodeURIComponent(sharedClientId)}`,
    ),
  })
  return () => {
    const current = pageHandlers.get(key)
    if (!current) return
    current.delete(handlers)
    if (current.size) return
    pageHandlers.delete(key)
    port.postMessage({ type: 'unsubscribe-page', key })
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    workerPort?.postMessage({ type: 'disconnect' })
    workerPort?.close()
    worker?.port.close()
    workerPort = undefined
    worker = undefined
  })
}
