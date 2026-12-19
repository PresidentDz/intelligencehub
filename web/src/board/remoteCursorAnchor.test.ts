/**
 * Remote collaboration cursor anchoring (T29): viewport -> content coordinates, sticky
 * table cell correction, and layout-change recompute coalescing.
 */
import assert from 'node:assert/strict'
import {
  boundsOfRect,
  boundsToContent,
  boundsToRect,
  clipCaretRect,
  clipRectExcluding,
  clipRectToBounds,
  createTrailingRecompute,
  intersectBounds,
  naturalCellLeft,
  NO_STICKY_DISPLACEMENT,
  overlayClipPath,
  rectsOverlap,
  removeStickyDisplacement,
  stickyDisplacement,
  subtractRect,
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

// --- overlay clipping (scroll containers, sticky cells) ------------------------------

const viewport = { top: 56, left: 0, right: 1400, bottom: 900 }
const scrollBox = { top: 56, left: 252 }
const wrapperViewport = { top: 124.6, left: 445.8, right: 1206.2, bottom: 754.6 }
const wrapperClip = intersectBounds(viewport, wrapperViewport)
assert.ok(wrapperClip)
assert.equal(wrapperClip.top, 124.6)
assert.equal(wrapperClip.bottom, 754.6)
assert.equal(intersectBounds(viewport, { top: 1000, left: 0, right: 10, bottom: 1100 }), null)
assert.deepEqual(boundsOfRect({ top: 10, left: 20, width: 30, height: 40 }), { top: 10, left: 20, right: 50, bottom: 50 })
assert.deepEqual(boundsToRect({ top: 10, left: 20, right: 50, bottom: 50 }), { top: 10, left: 20, width: 30, height: 40 })

// Viewport bounds -> article content bounds for overlay positioning. The table wrapper's
// visible box converted to content coordinates stays anchored while the page scrolls.
const wrapperContent = boundsToContent(wrapperViewport, scrollBox, { top: 250, left: 0 })
assert.ok(Math.abs(wrapperContent.top - (124.6 - 56 + 250)) < 1e-6)
assert.ok(Math.abs(wrapperContent.left - (445.8 - 252)) < 1e-6)
assert.ok(Math.abs((wrapperContent.right - wrapperContent.left) - (wrapperViewport.right - wrapperViewport.left)) < 1e-6)

// A line box scrolled above the table wrapper's visible top is clipped away instead of
// painting over the code block above the table.
const aboveWrapper = { top: 100, left: 500, width: 120, height: 24 }
assert.deepEqual(clipRectExcluding(aboveWrapper, wrapperViewport), [])
const straddling = { top: 114.6, left: 500, width: 120, height: 24 }
const trimmedLine = clipRectExcluding(straddling, wrapperViewport)
assert.equal(trimmedLine.length, 1)
assert.equal(trimmedLine[0].top, 124.6)
assert.equal(trimmedLine[0].height, 14)

const unchangedLine = { top: 200, left: 500, width: 120, height: 24 }
assert.equal(clipRectToBounds(unchangedLine, viewport), unchangedLine, 'unchanged rect returns the input')

// A body-cell selection line scrolling behind a sticky header keeps only the part below
// the header (its top is also clipped by the wrapper's visible top).
const bodyLine = { top: 120, left: 460, width: 100, height: 60 }
const headerHole = { top: 124.6, left: 445.8, width: 120, height: 48 }
const pieces = clipRectExcluding(bodyLine, wrapperViewport, [headerHole])
assert.equal(pieces.length, 1)
assert.ok(Math.abs(pieces[0].top - 172.6) < 1e-6)
assert.ok(Math.abs(pieces[0].height - 7.4) < 1e-6)
let covered = 0
for (const piece of pieces) covered += piece.width * piece.height
const clippedArea = 100 * (180 - 124.6)
const overlap = 100 * (172.6 - 124.6)
assert.ok(Math.abs(covered - (clippedArea - overlap)) < 1e-6)

// A sticky cell in the middle of a visible line splits it into two fragments.
const splitLine = { top: 130, left: 460, width: 100, height: 80 }
const midHole = { top: 150, left: 445.8, width: 120, height: 20 }
const splitPieces = clipRectExcluding(splitLine, wrapperViewport, [midHole])
assert.equal(splitPieces.length, 2)
assert.ok(Math.abs(splitPieces[0].top - 130) < 1e-6 && Math.abs(splitPieces[0].height - 20) < 1e-6)
assert.ok(Math.abs(splitPieces[1].top - 170) < 1e-6 && Math.abs(splitPieces[1].height - 40) < 1e-6)

// subtractRect returns a disjoint partition around a hole.
const split = subtractRect({ top: 0, left: 0, width: 10, height: 10 }, { top: 2, left: 3, width: 4, height: 5 })
assert.equal(split.length, 4)
let splitArea = 0
for (const piece of split) splitArea += piece.width * piece.height
assert.equal(splitArea, 100 - 20)
assert.deepEqual(subtractRect({ top: 0, left: 0, width: 10, height: 10 }, { top: 20, left: 20, width: 5, height: 5 }), [
  { top: 0, left: 0, width: 10, height: 10 },
])

// A body caret scrolled behind a page-sticky header is occluded: the visible part below
// the header survives, a fully covered caret disappears, and a caret in its own sticky cell
// (hole excluded by the caller) is untouched.
const stickyHeaderHole = { top: 56, left: 445.8, width: 120, height: 48 }
const bodyCaret = { top: 90, left: 500, width: 2, height: 29 }
const clippedCaret = clipCaretRect(bodyCaret, viewport, [stickyHeaderHole])
assert.ok(clippedCaret)
assert.equal(clippedCaret.occluded, true)
assert.equal(clippedCaret.clipped, true)
assert.ok(Math.abs(clippedCaret.top - 104) < 1e-6)
assert.ok(Math.abs(clippedCaret.height - 15) < 1e-6)
assert.equal(clippedCaret.left, 500)
assert.equal(clippedCaret.width, 2)

assert.equal(clipCaretRect({ top: 60, left: 500, width: 2, height: 29 }, viewport, [stickyHeaderHole]), null)
const ownStickyCaret = { top: 130, left: 500, width: 2, height: 29 }
const ownSticky = clipCaretRect(ownStickyCaret, wrapperViewport, [])
assert.ok(ownSticky)
assert.equal(ownSticky.clipped, false)
assert.equal(ownSticky.occluded, false)
assert.equal(ownSticky.top, 130)

// Horizontal/wrapper clipping trims the caret and flags it as clipped (hide name tag).
const trimmedCaret = clipCaretRect({ top: 114.6, left: 500, width: 2, height: 29 }, wrapperViewport)
assert.ok(trimmedCaret)
assert.ok(Math.abs(trimmedCaret.top - 124.6) < 1e-6)
assert.ok(Math.abs(trimmedCaret.height - 19) < 1e-6)
assert.equal(trimmedCaret.clipped, true)
assert.equal(clipCaretRect({ top: 100, left: 500, width: 2, height: 20 }, wrapperViewport), null)

assert.equal(rectsOverlap({ top: 0, left: 0, width: 10, height: 10 }, { top: 5, left: 5, width: 10, height: 10 }), true)
assert.equal(rectsOverlap({ top: 0, left: 0, width: 10, height: 10 }, { top: 10, left: 0, width: 10, height: 10 }), false)

// The inline clip-path expands the caret's border box to its clip region so the name tag
// (which sits above/right of the 2px caret) is clipped to the same bounds.
const path = overlayClipPath(
  { top: 130, left: 500, width: 2, height: 29 },
  { top: 124.6, left: 445.8, width: 760.4, height: 630 },
)
assert.ok(path.startsWith('inset('))
const nums = path.slice('inset('.length, -1).split('px').map(Number)
assert.ok(Math.abs(nums[0] - (-5.4)) < 1e-6)
assert.ok(Math.abs(nums[1] - (-704.2)) < 1e-6)
assert.ok(Math.abs(nums[2] - (-595.6)) < 1e-6)
assert.ok(Math.abs(nums[3] - (-54.2)) < 1e-6)

console.log('remote cursor anchor: content coordinates, sticky cells, clipping, trailing recompute ok')