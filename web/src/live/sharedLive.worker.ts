/// <reference lib="webworker" />

type Port = MessagePort

type PageStream = {
  source: EventSource
  ports: Set<Port>
  open: boolean
}

const ports = new Set<Port>()
const notificationPorts = new Set<Port>()
const pageStreams = new Map<string, PageStream>()
let notificationStream: EventSource | undefined
let notificationsOpen = false

function post(port: Port, message: unknown): void {
  try {
    port.postMessage(message)
  } catch {
    cleanupPort(port)
  }
}

function postPage(stream: PageStream, message: unknown): void {
  for (const port of stream.ports) post(port, message)
}

function openNotifications(url: string): void {
  if (notificationStream) return
  notificationsOpen = false
  const source = new EventSource(url)
  notificationStream = source
  source.onopen = () => {
    notificationsOpen = true
    for (const port of notificationPorts) post(port, { type: 'notifications-open' })
  }
  source.onerror = () => {
    notificationsOpen = false
    for (const port of notificationPorts) post(port, { type: 'notifications-error' })
  }
  source.onmessage = (event) => {
    for (const port of notificationPorts) post(port, { type: 'notifications-message', data: event.data })
  }
}

function closeNotificationsIfIdle(): void {
  if (notificationPorts.size) return
  notificationStream?.close()
  notificationStream = undefined
  notificationsOpen = false
}

function openPage(key: string, url: string): void {
  if (pageStreams.has(key)) return
  // The worker is a single receiver for every tab of this page. Tabs filter their own drafts
  // by clientId, so the shared stream deliberately uses an id no tab owns.
  const source = new EventSource(url)
  const stream: PageStream = { source, ports: new Set(), open: false }
  pageStreams.set(key, stream)
  source.onopen = () => {
    stream.open = true
    postPage(stream, { type: 'page-open', key })
  }
  source.onerror = () => {
    stream.open = false
    postPage(stream, { type: 'page-error', key })
  }
  source.onmessage = (event) => postPage(stream, { type: 'page-message', key, data: event.data })
}

function closePageIfIdle(key: string): void {
  const stream = pageStreams.get(key)
  if (!stream || stream.ports.size) return
  stream.source.close()
  pageStreams.delete(key)
}

function unsubscribe(port: Port, key: string): void {
  pageStreams.get(key)?.ports.delete(port)
  closePageIfIdle(key)
}

function cleanupPort(port: Port): void {
  if (!ports.delete(port)) return
  notificationPorts.delete(port)
  for (const [key, stream] of pageStreams) {
    stream.ports.delete(port)
    closePageIfIdle(key)
  }
  closeNotificationsIfIdle()
  port.close()
}

function handle(port: Port, message: { type?: string; key?: string; url?: string }): void {
  if (message.type === 'subscribe-notifications') {
    notificationPorts.add(port)
    if (message.url) openNotifications(message.url)
    if (notificationsOpen) post(port, { type: 'notifications-open' })
    return
  }
  if (message.type === 'unsubscribe-notifications') {
    notificationPorts.delete(port)
    closeNotificationsIfIdle()
    return
  }
  if (message.type === 'subscribe-page' && message.key) {
    if (message.url) openPage(message.key, message.url)
    const stream = pageStreams.get(message.key)
    stream?.ports.add(port)
    if (stream?.open) post(port, { type: 'page-open', key: message.key })
    return
  }
  if (message.type === 'unsubscribe-page' && message.key) {
    unsubscribe(port, message.key)
    return
  }
  if (message.type === 'disconnect') {
    cleanupPort(port)
  }
}

const workerScope = self as unknown as SharedWorkerGlobalScope

workerScope.onconnect = (event: MessageEvent) => {
  const port = event.ports[0]
  if (!port) return
  ports.add(port)
  port.onmessage = (message) => handle(port, message.data as { type?: string; key?: string; url?: string })
  port.addEventListener('close', () => cleanupPort(port))
  port.start()
}
