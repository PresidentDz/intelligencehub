import assert from 'node:assert/strict'
import { resolveTreePageId, revealTreeRow, scrollTopToReveal } from './treeVisibility'

const pages = [
  { id: 10, publicId: 'opaque-a' },
  { id: 20, publicId: '20' },
  { id: 30, publicId: 'opaque-c' },
]

assert.equal(resolveTreePageId('opaque-a', pages), 10, 'resolves an opaque public key')
assert.equal(resolveTreePageId('20', pages), 20, 'prefers an exact numeric public key')
assert.equal(resolveTreePageId('30', pages), 30, 'supports legacy numeric ids')
assert.equal(resolveTreePageId('missing', pages), null, 'ignores unrelated route keys')
assert.equal(resolveTreePageId(undefined, pages), null, 'ignores non-article routes')

const fullyVisible = scrollTopToReveal({
  scrollTop: 100,
  rowTop: 140,
  rowBottom: 172,
  viewportTop: 120,
  viewportBottom: 400,
})
assert.equal(fullyVisible, null, 'an already visible row produces no scroll')

const below = scrollTopToReveal({
  scrollTop: 100,
  rowTop: 430,
  rowBottom: 462,
  viewportTop: 120,
  viewportBottom: 400,
})
assert.equal(below, 162, 'scrolls down by the exact amount needed to expose the full row')

const above = scrollTopToReveal({
  scrollTop: 300,
  rowTop: 80,
  rowBottom: 112,
  viewportTop: 120,
  viewportBottom: 400,
})
assert.equal(above, 260, 'scrolls up to reveal the top edge')

const underStickyHeader = scrollTopToReveal({
  scrollTop: 200,
  rowTop: 94,
  rowBottom: 126,
  viewportTop: 120,
  viewportBottom: 400,
})
assert.equal(underStickyHeader, 174, 'moves a row out from under a sticky header')

const atTop = scrollTopToReveal({
  scrollTop: 0,
  rowTop: 5,
  rowBottom: 37,
  viewportTop: 20,
  viewportBottom: 400,
})
assert.equal(atTop, 0, 'never computes a negative scrollTop')

// A sticky header can settle at a different height once scrolling begins. The DOM helper
// must re-check the final row and correct a row that is still partly covered.
let fakeScrollTop = 100
const fakeScroller = {
  scrollHeight: 500,
  clientHeight: 154,
  get scrollTop() {
    return fakeScrollTop
  },
  set scrollTop(value: number) {
    fakeScrollTop = value
  },
  getBoundingClientRect: () => ({ top: 300, bottom: 454 }),
}
const fakeHeader = {
  getBoundingClientRect: () => ({ bottom: fakeScrollTop > 20 ? 328 : 336 }),
}
const fakeRow = {
  getBoundingClientRect: () => {
    const top = 342 - fakeScrollTop
    return { top, bottom: top + 32 }
  },
  closest: (selector: string) => {
    if (selector === '.sidebar-section') return fakeScroller
    if (selector === '.space-group') return { querySelector: () => fakeHeader }
    return null
  },
}
const fakeRoot = {
  querySelector: (selector: string) => selector.includes('[data-page-id="42"]') ? fakeRow : null,
} as unknown as HTMLElement

const revealResult = revealTreeRow(fakeRoot, 42)
assert.equal(revealResult.found, true)
assert.equal(revealResult.changed, true)
assert.equal(revealResult.scrollTop, 6)
assert.equal(fakeScrollTop, 6, 're-checking fixes a row that the sticky header still covers')
assert.ok(fakeRow.getBoundingClientRect().top >= 336, 'the corrected row clears the sticky header')

const repeatResult = revealTreeRow(fakeRoot, 42)
assert.equal(repeatResult.found, true)
assert.equal(repeatResult.changed, false, 'an already visible row is not scrolled again')
assert.equal(fakeScrollTop, 6)
