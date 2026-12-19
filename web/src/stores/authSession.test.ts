/**
 * Regression tests for logging out from an article page (T4).
 *
 * The article's onBeforeRouteLeave used to save while the logout had already cleared the
 * session cookie: the save answers 401, the global 401 handler starts another navigation to
 * login from inside the pending leave guard, and the article never leaves. These tests pin:
 *  - the leave-guard decision skips saves without an active session (logout running or done)
 *    while keeping saves for a normal logged-in navigation;
 *  - the API 401 handler runs once per unauthenticated burst and re-arms after a new login;
 *  - the auth store exposes `loggingOut` for the whole logout transition.
 *
 * Run with `node scripts/run-tests.mjs src/stores/authSession.test.ts` (or
 * `npm run test:board` once it is in the default list).
 */
import assert from 'node:assert/strict'
import { createPinia, setActivePinia } from 'pinia'
import { api, resetUnauthorizedHandler, setUnauthorizedHandler } from '../api'
import { hasActiveSession, shouldSaveBeforeLeave, useAuth } from './auth'
import type { User } from '../types'

const user: User = { id: 1, username: 'admin', name: '管理员', role: 'admin', department: '', active: true }

// 1. Pure leave-guard decision.
assert.equal(shouldSaveBeforeLeave({ user, loggingOut: false }), true, 'logged-in navigation must still save')
assert.equal(shouldSaveBeforeLeave({ user, loggingOut: true }), false, 'logout in progress must not save')
assert.equal(shouldSaveBeforeLeave({ user: null, loggingOut: false }), false, 'logged-out leave must not save')
assert.equal(shouldSaveBeforeLeave({ user: null, loggingOut: true }), false)
assert.equal(hasActiveSession({ user, loggingOut: false }), true)
assert.equal(hasActiveSession({ user, loggingOut: true }), false)

// 2. The API 401 handler fires once for a burst of unauthorized responses.
setActivePinia(createPinia())
const calls: Array<{ url: string; method: string }> = []
const responses: Array<{ status: number; body: unknown }> = []
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  calls.push({ url, method: init?.method ?? 'GET' })
  const next = responses.shift() ?? { status: 500, body: {} }
  return new Response(JSON.stringify(next.body), { status: next.status, headers: { 'Content-Type': 'application/json' } })
}) as typeof fetch

let unauthorizedCount = 0
setUnauthorizedHandler(() => { unauthorizedCount += 1 })
const unauthorizedBody = { error: '未登录' }

// Several concurrent 401s (e.g. meta save, collab flush, presence) → one handler call.
responses.push({ status: 401, body: unauthorizedBody }, { status: 401, body: unauthorizedBody }, { status: 401, body: unauthorizedBody })
await Promise.allSettled([
  api.post('/pages/abc/collab/meta', {}),
  api.post('/pages/abc/collab/snapshot', {}),
  api.del('/pages/abc/presence'),
])
assert.equal(unauthorizedCount, 1, '401 handler must not re-enter for every failed request')

// A later non-auth 401 while still unauthenticated is ignored as well.
responses.push({ status: 401, body: unauthorizedBody })
await api.get('/pages/abc/state').catch(() => {})
assert.equal(unauthorizedCount, 1)

// Logging in again re-arms the handler (auth paths reset the gate on success).
responses.push({ status: 200, body: { user } })
await api.post('/auth/login', { username: 'admin', password: 'x' })
responses.push({ status: 401, body: unauthorizedBody })
await api.get('/pages/abc/state').catch(() => {})
assert.equal(unauthorizedCount, 2, 'a new session must report its own 401 once')
resetUnauthorizedHandler()

// 3. Auth store logout keeps `loggingOut` set (leaving guard skips save, 401 handler ignores)
//    and clears the user, then finishLogout releases the flag after navigation.
let resolveLogout: (() => void) | undefined
const responses2: Array<{ status: number; body: unknown }> = []
const pending = new Promise<void>((resolve) => { resolveLogout = resolve })
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.includes('/auth/logout')) {
    await pending
    return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } })
  }
  return new Response(JSON.stringify(responses2.shift()?.body ?? {}), { status: responses2[0]?.status ?? 200 })
}) as typeof fetch

const auth = useAuth()
auth.user = user
const logoutDone = auth.logout()
assert.equal(auth.loggingOut, true, 'logout flag is set before the request resolves')
assert.equal(shouldSaveBeforeLeave(auth), false, 'leaving during logout skips save')
resolveLogout?.()
await logoutDone
assert.equal(auth.user, null, 'logout clears the user')
assert.equal(auth.loggingOut, true, 'flag stays set until the route change finishes')
assert.equal(shouldSaveBeforeLeave(auth), false)
auth.finishLogout()
assert.equal(auth.loggingOut, false, 'finishLogout releases the flag after navigation')

globalThis.fetch = realFetch
console.log('auth session: logout leave guard and unauthorized re-entry guard ok')
