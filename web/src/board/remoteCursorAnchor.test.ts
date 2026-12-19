/**
 * Remote collaboration cursor anchoring (T29): viewport -> content coordinates, sticky
 * table cell correction, and layout-change recompute coalescing.
 */
import assert from 'node:assert/strict'
import {
  createTrailingRecompute,
  naturalCellLeft,
  NO_STICKY_DISPLACEMENT,
  removeStickyDisplacement,
  stickyDisplacement,
  viewportPointToContent,
  type RecomputeTimers,
} from './remoteCursorAnchor'

// --- viewport -> content coordinates ------------------------------------------------

const container = { top: 56, left: 300 }
const contentTop = 3407.77
for (const scrollTop of [0, 120, 900, 3400, 5432]) {
  const viewportTop = container.top + contentTop - scrollTop
  const point = viewportPointToContent({ top: viewportTop, left: 485 }, container, {
    top: scrollTop,
    left: 0,
  })
  assert.ok(Math.abs(point.top - contentTop) < 1e-6, `content top is scroll invariant at scrollTop=${scrollTop}`)
  assert.equal(point.left, 185)
}

const scrolledX = viewportPointToContent(
  { top: 10, left: 20 },
  { top: 5, left: 30 },
  { top: 40, left: 50 },
)
assert.deepEqual(scrolledX, { top: 45, left: 40 })

// --- sticky table cells -------------------------------------------------------------

// A sticky header cell stays at viewport y=55.7 while its natural row scrolls up.
const stickyTop = 55.67
const naturalRowTop = -139.83
const shift = stickyDisplacement(
  { top: stickyTop, left: 446.27 },
  { top: naturalRowTop, left: 446.27 },
)
assert.ok(Math.abs(shift.dy - 195.5) < 1e-6)
assert.equal(shift.dx, 0)

// The remote caret keeps the same content coordinate before and after the row sticks.
// At scrollTop=3600 the sticky header shows the caret at viewport y=59.3 (content 3603.3),
// while the row's in-flow position is still the original content coordinate 3407.77.
const caretInFlow = { top: 3407.77, left: 484.8, width: 0, height: 28.8 }
const visualCaret = { top: 59.3, left: 484.8, width: 0, height: 28.8 }
const unstuckCaret = removeStickyDisplacement(visualCaret, shift)
const unstuckContentTop = viewportPointToContent(
  { top: unstuckCaret.top, left: unstuckCaret.left },
  { top: 56, left: 0 },
  { top: 3600, left: 0 },
).top
assert.ok(Math.abs(unstuckContentTop - caretInFlow.top) < 0.1)
assert.equal(unstuckCaret.height, 28.8, 'unstick keeps the caret height')
assert.equal(caretInFlow.top, 3407.77, 'input rectangle is not mutated')

// A caret in a sticky header is not pinned to the same screen position as the reader scrolls.
const screenTops: number[] = []
const viewportBoxTop = 56
for (const scrollTop of [3400, 3550, 3700, 3850]) {
  // Row natural position and visual sticky position at this scroll offset.
  const rowTop = viewportBoxTop + 3455 - scrollTop
  const visualTop = Math.max(rowTop, 55.7)
  const localShift = stickyDisplacement({ top: visualTop, left: 446 }, { top: rowTop, left: 446 })
  const caretViewportTop = visualTop + 4
  const content = viewportPointToContent(
    { top: removeStickyDisplacement({ top: caretViewportTop, left: 0 }, localShift).top, left: 0 },
    { top: viewportBoxTop, left: 0 },
    { top: scrollTop, left: 0 },
  )
  // Screen position = content coordinate minus scroll; it moves with the row, not fixed.
  screenTops.push(content.top - scrollTop)
}
assert.ok(screenTops[0] !== screenTops[1] && screenTops[1] !== screenTops[2], 'caret scrolls with content')

// Sticky column: natural left comes from the row edge plus preceding cell widths.
assert.equal(naturalCellLeft(446.27, []), 446.27)
assert.equal(naturalCellLeft(446.27, [120, 140]), 706.27)
assert.equal(naturalCellLeft(446.27, [120, Number.NaN, 140]), 706.27)
const columnShift = stickyDisplacement(
  { top: 300, left: 446.27 },
  { top: 300, left: 806.27 },
)
assert.equal(columnShift.dy, 0)
assert.equal(columnShift.dx, -360)
assert.deepEqual(removeStickyDisplacement({ top: 1, left: 446.27 }, columnShift), { top: 1, left: 806.27 })

// DOMRect-like objects expose width/height on the prototype; they must survive the shift.
function fakeDOMRect(top: number, left: number, width: number, height: number) {
  const proto = {
    get top() { return top },
    get left() { return left },
    get width() { return width },
    get height() { return height },
  }
  return Object.create(proto) as { top: number; left: number; width: number; height: number }
}
const shiftedDomRect = removeStickyDisplacement(fakeDOMRect(63.8, 484.8, 120, 48), shift)
assert.equal(shiftedDomRect.width, 120, 'prototype getter width is copied')
assert.equal(shiftedDomRect.height, 48, 'prototype getter height is copied')
assert.ok(Math.abs(shiftedDomRect.top - (63.8 - shift.dy)) < 1e-6)

assert.deepEqual(stickyDisplacement({ top: 1, left: 2 }, { top: 1, left: 2 }), NO_STICKY_DISPLACEMENT)
assert.deepEqual(
  stickyDisplacement({ top: Number.NaN, left: 2 }, { top: 1, left: 2 }),
  NO_STICKY_DISPLACEMENT,
  'non-finite geometry falls back to no shift',
)
const untouched = { top: 1, left: 2 }
assert.equal(removeStickyDisplacement(untouched, NO_STICKY_DISPLACEMENT), untouched)

// --- trailing recompute coalescing --------------------------------------------------

function fakeTimers() {
  let current = 0
  let nextId = 1
  const tasks = new Map<number, { at: number; run: () => void }>()
  const timers: RecomputeTimers = {
    setTimeout(callback, delayMs) {
      const id = nextId++
      tasks.set(id, { at: current + Math.max(0, delayMs), run: callback })
      return id
    },
    clearTimeout(handle) {
      tasks.delete(handle as number)
    },
    now: () => current,
  }
  return {
    timers,
    pendingCount: () => tasks.size,
    advance(ms: number) {
      const target = current + ms
      while (true) {
        let next: [number, { at: number; run: () => void }] | null = null
        for (const entry of tasks.entries()) {
          if (entry[1].at <= target && (!next || entry[1].at < next[1].at)) next = entry
        }
        if (!next) break
        tasks.delete(next[0])
        current = next[1].at
        next[1].run()
      }
      current = target
    },
  }
}

{
  const clock = fakeTimers()
  let runs = 0
  const recompute = createTrailingRecompute(() => { runs += 1 }, {
    delayMs: 80,
    maxDelayMs: 250,
    timers: clock.timers,
  })
  recompute.trigger()
  assert.equal(runs, 0)
  assert.equal(recompute.pending, true)
  clock.advance(50)
  recompute.trigger()
  clock.advance(50)
  assert.equal(runs, 0, 'a trigger inside the quiet window delays the trailing run')
  clock.advance(30)
  assert.equal(runs, 1, 'one run for a burst')
  assert.equal(recompute.pending, false)
  assert.equal(clock.pendingCount(), 0)
}

{
  // Continuous mutations must still refresh within maxDelayMs (≤300ms budget).
  const clock = fakeTimers()
  const runTimes: number[] = []
  const recompute = createTrailingRecompute(() => { runTimes.push(clock.timers.now()) }, {
    delayMs: 80,
    maxDelayMs: 250,
    timers: clock.timers,
  })
  for (let index = 0; index < 6; index++) {
    recompute.trigger()
    clock.advance(60)
  }
  assert.ok(runTimes.length >= 1, 'a continuous mutation stream still triggers a run')
  assert.ok(runTimes[0] <= 250, `first run happens within maxDelayMs (was ${runTimes[0]})`)
  for (let index = 1; index < runTimes.length; index++) {
    assert.ok(runTimes[index] - runTimes[index - 1] <= 250, 'gap between runs stays within maxDelayMs')
  }
}

{
  const clock = fakeTimers()
  let runs = 0
  const recompute = createTrailingRecompute(() => { runs += 1 }, {
    delayMs: 80,
    maxDelayMs: 250,
    timers: clock.timers,
  })
  recompute.trigger()
  recompute.cancel()
  clock.advance(1000)
  assert.equal(runs, 0, 'cancel drops a pending run')
  recompute.trigger()
  clock.advance(80)
  assert.equal(runs, 1, 'a new trigger after cancel runs normally')
  recompute.trigger()
  clock.advance(80)
  assert.equal(runs, 2, 'the scheduler remains usable after firing')
}

console.log('remote cursor anchor: content coordinates, sticky cells, trailing recompute ok')
