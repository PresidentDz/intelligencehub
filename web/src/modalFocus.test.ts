import assert from 'node:assert/strict'
import { initialFocusIndex, tabFocusIndex, tabTrapAction } from './modalFocus'

assert.equal(initialFocusIndex(0), -1, 'no controls fall back to the dialog container')
assert.equal(initialFocusIndex(1), 0)
assert.equal(initialFocusIndex(4), 0, 'first focusable control receives initial focus')

assert.equal(tabFocusIndex(0, -1, false), -1)
assert.equal(tabFocusIndex(0, -1, true), -1)
assert.equal(tabTrapAction(0, -1, false), 'container')
assert.equal(tabTrapAction(0, -1, true), 'container')

assert.equal(tabFocusIndex(4, -1, false), 0, 'Tab from the dialog container enters the first control')
assert.equal(tabFocusIndex(4, -1, true), 3, 'Shift+Tab from the dialog container enters the last control')
assert.equal(tabTrapAction(4, -1, false), 'wrap')
assert.equal(tabTrapAction(4, -1, true), 'wrap')

assert.equal(tabFocusIndex(4, 0, true), 3, 'Shift+Tab from first wraps to last')
assert.equal(tabTrapAction(4, 0, true), 'wrap')
assert.equal(tabFocusIndex(4, 3, false), 0, 'Tab from last wraps to first')
assert.equal(tabTrapAction(4, 3, false), 'wrap')

assert.equal(tabFocusIndex(4, 1, false), 2)
assert.equal(tabFocusIndex(4, 1, true), 0)
assert.equal(tabTrapAction(4, 1, false), 'native')
assert.equal(tabTrapAction(4, 1, true), 'native')

assert.equal(tabFocusIndex(1, 0, false), 0, 'single control stays inside the dialog')
assert.equal(tabFocusIndex(1, 0, true), 0)
assert.equal(tabTrapAction(1, 0, false), 'wrap')
assert.equal(tabTrapAction(1, 0, true), 'wrap')

assert.equal(tabFocusIndex(3, 3, false), 0, 'out-of-range index normalises forward')
assert.equal(tabFocusIndex(3, 3, true), 2, 'out-of-range index normalises backward')

console.log('modalFocus tests passed')
