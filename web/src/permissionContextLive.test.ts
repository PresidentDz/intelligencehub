import assert from 'node:assert/strict'
import {
  createPermissionContextRefreshQueue,
  permissionContextChangeKey,
} from './permissionContextLive'

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

assert.equal(
  permissionContextChangeKey(JSON.stringify({ type: 'permission-context-changed', pageKey: 'pg_one' })),
  'pg_one',
)
assert.equal(
  permissionContextChangeKey(JSON.stringify({ type: 'permission-context-changed', pageKey: '' })),
  null,
)
assert.equal(
  permissionContextChangeKey(JSON.stringify({ type: 'notifications-changed', pageKey: 'pg_one' })),
  null,
  'unrelated notification-live messages are ignored',
)
assert.equal(permissionContextChangeKey('not-json'), null)

{
  let releaseFirst: (() => void) | undefined
  let calls = 0
  const queue = createPermissionContextRefreshQueue(
    () => true,
    async () => {
      calls += 1
      if (calls === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve
        })
      }
    },
  )
  queue.notify()
  queue.notify()
  queue.notify()
  assert.equal(calls, 1, 'events arriving during a refresh do not start concurrent refreshes')
  releaseFirst?.()
  await flush()
  assert.equal(calls, 2, 'events during a refresh coalesce into exactly one follow-up')
  await flush()
  assert.equal(calls, 2, 'the follow-up is not repeated after the queue drains')
}

{
  let canRefresh = false
  let calls = 0
  const queue = createPermissionContextRefreshQueue(
    () => canRefresh,
    async () => {
      calls += 1
    },
  )
  queue.notify()
  await flush()
  assert.equal(calls, 0, 'events wait while the form is submitting or the context is loading')
  canRefresh = true
  queue.resume()
  await flush()
  assert.equal(calls, 1, 'resume applies the pending event once the form is idle')
}

{
  let calls = 0
  const queue = createPermissionContextRefreshQueue(
    () => true,
    async () => {
      calls += 1
    },
  )
  queue.notify()
  queue.cancel()
  await flush()
  assert.equal(calls, 1, 'cancel only drops queued refreshes')

  let canRefresh = false
  const waiting = createPermissionContextRefreshQueue(
    () => canRefresh,
    async () => {
      calls += 1
    },
  )
  waiting.notify()
  waiting.cancel()
  canRefresh = true
  waiting.resume()
  await flush()
  assert.equal(calls, 1, 'cancelled pending work does not refresh after unmount')
}

console.log('ok permissionContextLive.test')
