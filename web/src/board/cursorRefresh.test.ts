/**
 * Body caret refresh decision: when a tab returns from the background, BlockEditor may
 * re-announce its current selection only while the body is editable, owns focus and the
 * page is visible; a read-mode, unfocused or hidden editor must stay silent.
 */
import assert from 'node:assert/strict'
import { bodyCursorRefreshable } from './boardEvents'

assert.equal(
  bodyCursorRefreshable({ editable: true, hasFocus: true, visibilityState: 'visible' }),
  true,
  'an editable, focused body in a visible tab re-announces its caret',
)
assert.equal(
  bodyCursorRefreshable({ editable: true, hasFocus: true, visibilityState: 'visible', suppressed: false }),
  true,
  'an explicitly unsuppressed caret is announced',
)
assert.equal(
  bodyCursorRefreshable({ editable: false, hasFocus: true, visibilityState: 'visible' }),
  false,
  'read mode never reports a body caret',
)
assert.equal(
  bodyCursorRefreshable({ editable: true, hasFocus: false, visibilityState: 'visible' }),
  false,
  'a body editor without focus stays silent',
)
assert.equal(
  bodyCursorRefreshable({ editable: true, hasFocus: true, visibilityState: 'hidden' }),
  false,
  'a hidden tab does not announce its caret',
)
assert.equal(
  bodyCursorRefreshable({ editable: true, hasFocus: true, visibilityState: 'visible', suppressed: true }),
  false,
  'a temporary content replacement keeps the caret suppressed',
)

console.log('cursor refresh: body caret refresh decision ok')
