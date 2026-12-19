/**
 * Embedded preview layout/zoom and editor viewport memory (PRD board-section-and-exit-view
 * F-18, F-19, F-20): the §5.2 fit formula, height bounds (120..min(640, 2×viewport)),
 * empty board state, manual zoom steps/bounds anchored at the content bounding box centre,
 * and the in-memory per-board editor viewport.
 */
import assert from 'node:assert/strict'
import type { BoardNode } from './boardModel'
import {
  PREVIEW_MAX_HEIGHT, PREVIEW_MIN_HEIGHT, PREVIEW_REFRESH_DEBOUNCE_MS, PREVIEW_ZOOM_MAX, PREVIEW_ZOOM_MIN,
  clampPreviewZoom, computePreviewLayout, createBoardViewportMemory, normalizeBoardViewport, previewCanZoomIn,
  previewCanZoomOut, previewMaxHeight, previewPanForBox, previewPercent, resolvePreviewView, stepPreviewZoom,
} from './boardPreview'
import {
  clearBoardViewportMemory, forgetBoardViewport, recallBoardViewport, rememberBoardViewport,
} from './boardEvents'

function mk(localId: string, x: number, y: number, w: number, h: number, extra: Partial<BoardNode> = {}): BoardNode {
  return {
    localId, serverId: null, tempId: null, type: 'shape', subtype: 'rect', x, y, width: w, height: h,
    rotation: 0, zIndex: 1, text: '', style: {}, data: {}, parentId: null, ...extra,
  }
}

function near(a: number, b: number, tolerance = 1e-6): boolean {
  return Math.abs(a - b) <= tolerance
}

function mapsTo(_bbox: { x: number; y: number; width: number; height: number }, view: { scale: number; pan: { x: number; y: number } }, point: { x: number; y: number }) {
  return { x: point.x * view.scale + view.pan.x, y: point.y * view.scale + view.pan.y }
}

assert.ok(PREVIEW_REFRESH_DEBOUNCE_MS > 0 && PREVIEW_REFRESH_DEBOUNCE_MS <= 300, 'content changes refresh within 300 ms')
assert.equal(PREVIEW_MIN_HEIGHT, 120)
assert.equal(PREVIEW_MAX_HEIGHT, 640)
assert.equal(previewMaxHeight(800), 640, 'tall viewport caps at 640')
assert.equal(previewMaxHeight(250), 500, 'short viewport caps at 2× viewport height')
assert.equal(previewMaxHeight(320), 640)

// --- Fit layout: PRD §5.2 formula (AC-17) ------------------------------------------------
{
  // ① W=800 (avail 768), bbox 1000×400 → height = ceil(400×0.768)+32 = 340.
  const layout = computePreviewLayout({ nodes: [mk('a', 100, 50, 1000, 400)], width: 800, viewportHeight: 800 })
  assert.equal(layout.empty, false)
  assert.equal(layout.height, 340)
  assert.ok(near(layout.scaleFit, 0.768), `scaleFit ${layout.scaleFit}`)
  assert.equal(previewPercent(layout.scaleFit), '77%')
  const view = resolvePreviewView(layout, null)
  const center = mapsTo(layout.bbox!, view, { x: 600, y: 250 })
  assert.ok(near(center.x, 400, 2) && near(center.y, 170, 2), `centred: ${JSON.stringify(center)}`)
  // The content fits completely: 16 px margins horizontally, ~16 px vertically.
  const left = mapsTo(layout.bbox!, view, { x: 100, y: 50 })
  const right = mapsTo(layout.bbox!, view, { x: 1100, y: 450 })
  assert.ok(left.x >= 14 && left.x <= 18, `left margin ${left.x}`)
  assert.ok(right.x <= 786 && right.x >= 782, `right edge ${right.x}`)
  assert.ok(left.y >= 14 && right.y <= 326, `vertical fit ${left.y}..${right.y}`)

  // Negative world coordinates (content can be dragged to any coordinate): still centred.
  const negative = computePreviewLayout({ nodes: [mk('n', -700, -350, 1000, 400)], width: 800, viewportHeight: 800 })
  assert.equal(negative.height, 340)
  assert.ok(near(negative.scaleFit, 0.768))
  const negativeView = resolvePreviewView(negative, null)
  const negativeCenter = mapsTo(negative.bbox!, negativeView, { x: -200, y: -150 })
  assert.ok(near(negativeCenter.x, 400, 2) && near(negativeCenter.y, 170, 2), `negative centred ${JSON.stringify(negativeCenter)}`)
}

{
  // ② 200×100 → s0=1, h0=ceil(100)+32=132, height 132.
  const layout = computePreviewLayout({ nodes: [mk('a', 0, 0, 200, 100)], width: 800, viewportHeight: 800 })
  assert.equal(layout.height, 132)
  assert.equal(layout.scaleFit, 1)
  assert.equal(previewPercent(layout.scaleFit), '100%')

  // Below the 120 px minimum: height clamps to 120, content still centred.
  const tiny = computePreviewLayout({ nodes: [mk('a', 0, 0, 200, 10)], width: 800, viewportHeight: 800 })
  assert.equal(tiny.height, 120)
  assert.equal(tiny.scaleFit, 1)
  const tinyView = resolvePreviewView(tiny, null)
  const tinyCenter = mapsTo(tiny.bbox!, tinyView, { x: 100, y: 5 })
  assert.ok(near(tinyCenter.x, 400, 2) && near(tinyCenter.y, 60, 2), `tiny centred ${JSON.stringify(tinyCenter)}`)
}

{
  // ③ 2000×4000: h0 > H_max → height = min(640, 2×viewport), scale = min(W_avail/w, (H-32)/h).
  const layout = computePreviewLayout({ nodes: [mk('a', 0, 0, 2000, 4000)], width: 800, viewportHeight: 800 })
  assert.equal(layout.height, 640)
  assert.ok(near(layout.scaleFit, Math.min(768 / 2000, 608 / 4000)), `scaleFit ${layout.scaleFit}`)
  const view = resolvePreviewView(layout, null)
  const corners = [
    mapsTo(layout.bbox!, view, { x: 0, y: 0 }),
    mapsTo(layout.bbox!, view, { x: 2000, y: 4000 }),
  ]
  for (const corner of corners) {
    assert.ok(corner.x >= 15 && corner.x <= 785, `x inside ${corner.x}`)
    assert.ok(corner.y >= 15 && corner.y <= 625, `y inside ${corner.y}`)
  }

  // A short viewport lowers the cap to 2× its height.
  const short = computePreviewLayout({ nodes: [mk('a', 0, 0, 2000, 4000)], width: 800, viewportHeight: 250 })
  assert.equal(short.height, 500)
  assert.ok(near(short.scaleFit, Math.min(768 / 2000, 468 / 4000)))
  const veryShort = computePreviewLayout({ nodes: [mk('a', 0, 0, 2000, 4000)], width: 800, viewportHeight: 200 })
  assert.equal(veryShort.height, 400)
}

{
  // Boundary of the two height branches: h0 == 640 stays on the width-fit branch.
  const atCap = computePreviewLayout({ nodes: [mk('a', 0, 0, 1000, 791)], width: 800, viewportHeight: 800 })
  assert.equal(atCap.height, 640)
  assert.ok(near(atCap.scaleFit, 0.768), `at cap keeps s0: ${atCap.scaleFit}`)
  const overCap = computePreviewLayout({ nodes: [mk('a', 0, 0, 1000, 792)], width: 800, viewportHeight: 800 })
  assert.equal(overCap.height, 640)
  assert.ok(near(overCap.scaleFit, 608 / 792), `over cap uses height fit: ${overCap.scaleFit}`)
  assert.ok(overCap.scaleFit < 0.768)
}

{
  // The preview width is at least 280 px.
  const layout = computePreviewLayout({ nodes: [mk('a', 0, 0, 1000, 400)], width: 200, viewportHeight: 800 })
  assert.equal(layout.width, 280)
  assert.ok(near(layout.scaleFit, 248 / 1000))
  assert.equal(layout.height, Math.ceil(400 * 0.248) + 32)
}

{
  // ④ Empty board: 120 px, 100%, origin centred; a lone group row draws nothing.
  for (const nodes of [[], [mk('g', 0, 0, 100, 100, { type: 'group', subtype: 'group' })]]) {
    const layout = computePreviewLayout({ nodes, width: 800, viewportHeight: 800 })
    assert.equal(layout.empty, true)
    assert.equal(layout.height, 120)
    assert.equal(layout.scaleFit, 1)
    assert.equal(layout.bbox, null)
    const view = resolvePreviewView(layout, null)
    assert.equal(view.scale, 1)
    assert.equal(view.percent, '100%')
    assert.equal(view.canZoomIn, false, 'an empty preview cannot zoom in')
    assert.equal(view.canZoomOut, false, 'an empty preview cannot zoom out')
    const origin = mapsTo({ x: 0, y: 0, width: 0, height: 0 }, view, { x: 0, y: 0 })
    assert.ok(near(origin.x, 400, 2) && near(origin.y, 60, 2), `origin centred ${JSON.stringify(origin)}`)
    // A manual zoom leftover is ignored on an empty board (100% stays).
    assert.equal(resolvePreviewView(layout, 2).percent, '100%')
  }
}

// --- Manual zoom (PRD F-19 / AC-18) ------------------------------------------------------
{
  assert.equal(previewPercent(stepPreviewZoom(0.2, 'in')), '30%', '20% × 1.5 = 30%')
  assert.equal(previewPercent(stepPreviewZoom(0.2, 'out')), '13%', '20% ÷ 1.5 → 13%')
  assert.ok(near(stepPreviewZoom(0.2, 'in'), 0.3))
  assert.ok(near(stepPreviewZoom(0.2, 'out'), 0.2 / 1.5))

  // Repeated + reaches 400% and disables; repeated − reaches 10% and disables.
  let scale = 0.2
  let steps = 0
  while (previewCanZoomIn(scale) && steps < 100) {
    const next = stepPreviewZoom(scale, 'in')
    assert.ok(next >= scale)
    scale = next
    steps += 1
  }
  assert.ok(steps > 0 && steps < 100)
  assert.equal(scale, PREVIEW_ZOOM_MAX)
  assert.equal(previewPercent(scale), '400%')
  assert.equal(previewCanZoomIn(scale), false)
  assert.equal(stepPreviewZoom(scale, 'in'), PREVIEW_ZOOM_MAX)

  scale = 0.2
  steps = 0
  while (previewCanZoomOut(scale) && steps < 100) {
    const next = stepPreviewZoom(scale, 'out')
    assert.ok(next <= scale)
    scale = next
    steps += 1
  }
  assert.ok(steps > 0 && steps < 100)
  assert.equal(scale, PREVIEW_ZOOM_MIN)
  assert.equal(previewPercent(scale), '10%')
  assert.equal(previewCanZoomOut(scale), false)
  assert.equal(stepPreviewZoom(scale, 'out'), PREVIEW_ZOOM_MIN)

  // A fit scale below the manual minimum cannot zoom out; + clamps back to 10%.
  assert.equal(previewCanZoomOut(0.05), false)
  assert.equal(previewCanZoomIn(0.05), true)
  assert.equal(stepPreviewZoom(0.05, 'out'), 0.1)
  assert.equal(stepPreviewZoom(0.05, 'in'), 0.1)
  assert.equal(clampPreviewZoom(99), 4)
  assert.equal(clampPreviewZoom(0), 0.1)
  assert.equal(clampPreviewZoom(Number.NaN), 1)
}

{
  // Manual zoom is anchored at the content bounding box centre and keeps its percentage
  // when the content changes (height/scaleFit recompute, percentage stays); fit resets.
  const layoutA = computePreviewLayout({ nodes: [mk('a', 0, 0, 1000, 400)], width: 800, viewportHeight: 800 })
  const fitView = resolvePreviewView(layoutA, null)
  const manual = stepPreviewZoom(fitView.scale, 'in')
  const manualView = resolvePreviewView(layoutA, manual)
  assert.ok(near(manualView.scale, manual))
  assert.equal(manualView.percent, previewPercent(manual))
  const bboxCenterA = { x: 500, y: 200 }
  const anchorA = mapsTo(layoutA.bbox!, manualView, bboxCenterA)
  assert.ok(near(anchorA.x, 400, 2) && near(anchorA.y, layoutA.height / 2, 2), `anchor at centre ${JSON.stringify(anchorA)}`)
  // Changing the zoom keeps the bounding box centre at the same screen point.
  const fitAgain = resolvePreviewView(layoutA, null)
  const fitCenter = mapsTo(layoutA.bbox!, fitAgain, bboxCenterA)
  assert.ok(near(fitCenter.x, 400, 2) && near(fitCenter.y, layoutA.height / 2, 2))

  const layoutB = computePreviewLayout({
    nodes: [mk('a', 3000, 2000, 1000, 400), mk('b', -800, -400, 300, 200)],
    width: 800, viewportHeight: 800,
  })
  assert.notEqual(layoutB.scaleFit, layoutA.scaleFit)
  assert.notEqual(layoutB.height, layoutA.height)
  const kept = resolvePreviewView(layoutB, manual)
  assert.equal(kept.scale, manual, 'manual zoom keeps its percentage while content changes')
  assert.equal(kept.percent, previewPercent(manual))
  const bboxCenterB = {
    x: layoutB.bbox!.x + layoutB.bbox!.width / 2,
    y: layoutB.bbox!.y + layoutB.bbox!.height / 2,
  }
  const anchorB = mapsTo(layoutB.bbox!, kept, bboxCenterB)
  assert.ok(near(anchorB.x, 400, 2) && near(anchorB.y, layoutB.height / 2, 2), `new bbox centred ${JSON.stringify(anchorB)}`)
  // 适应 (fit) drops the manual scale: back to the fit percentage of the new bounding box.
  const refit = resolvePreviewView(layoutB, null)
  assert.equal(refit.scale, layoutB.scaleFit)
  assert.equal(refit.percent, previewPercent(layoutB.scaleFit))
}

{
  // The pan helper maps any bounding box centre to the centre of the preview box.
  const pan = previewPanForBox({ x: -150, y: 80, width: 300, height: 120 }, 0.5, 800, 340)
  assert.ok(near(0.5 * 0 + pan.x, 400, 1e-6) && near(0.5 * 140 + pan.y, 170, 1e-6))
}

// --- Editor viewport memory (PRD F-20 / AC-19) -------------------------------------------
{
  const memory = createBoardViewportMemory()
  assert.equal(memory.recall(1), null, 'a first open has no remembered viewport')
  memory.remember(1, { scale: 0.5, pan: { x: 120, y: -40 } })
  const first = memory.recall(1)
  assert.deepEqual(first, { scale: 0.5, pan: { x: 120, y: -40 } })
  // Recall returns a copy: mutating it cannot change the remembered viewport.
  first!.pan.x = 9999
  assert.equal(memory.recall(1)!.pan.x, 120)
  // Boards are kept separately by boardId.
  memory.remember(2, { scale: 1, pan: { x: 160, y: 100 } })
  assert.deepEqual(memory.recall(2), { scale: 1, pan: { x: 160, y: 100 } })
  assert.deepEqual(memory.recall(1), { scale: 0.5, pan: { x: 120, y: -40 } })
  // A later exit overwrites the earlier viewport.
  memory.remember(1, { scale: 1, pan: { x: 160, y: 100 } })
  assert.deepEqual(memory.recall(1), { scale: 1, pan: { x: 160, y: 100 } })
  assert.equal(memory.size(), 2)
  // Invalid values are ignored; the zoom is clamped to 10%..400%.
  memory.remember(3, { scale: Number.NaN, pan: { x: 0, y: 0 } })
  memory.remember(4, { scale: 1, pan: { x: Number.POSITIVE_INFINITY, y: 0 } })
  memory.remember(5, { scale: 0, pan: { x: 0, y: 0 } })
  assert.equal(memory.recall(3), null)
  assert.equal(memory.recall(4), null)
  assert.equal(memory.recall(5), null)
  memory.remember(6, { scale: 99, pan: { x: 1, y: 2 } })
  assert.equal(memory.recall(6)!.scale, PREVIEW_ZOOM_MAX)
  memory.remember(7, { scale: 0.001, pan: { x: 1, y: 2 } })
  assert.equal(memory.recall(7)!.scale, PREVIEW_ZOOM_MIN)
  assert.equal(normalizeBoardViewport(null), null)
  memory.forget(1)
  assert.equal(memory.recall(1), null)
  assert.deepEqual(memory.recall(2), { scale: 1, pan: { x: 160, y: 100 } }, 'forgetting one board keeps the others')
  memory.clear()
  assert.equal(memory.size(), 0)
}

{
  // Context-level state: the module memory starts clean (a page reload is a fresh module),
  // restores per board and clears on demand.
  clearBoardViewportMemory()
  assert.equal(recallBoardViewport(42), null)
  rememberBoardViewport(42, { scale: 1, pan: { x: 160, y: 100 } })
  assert.deepEqual(recallBoardViewport(42), { scale: 1, pan: { x: 160, y: 100 } })
  rememberBoardViewport(43, { scale: 2, pan: { x: 0, y: 0 } })
  assert.deepEqual(recallBoardViewport(43), { scale: 2, pan: { x: 0, y: 0 } })
  forgetBoardViewport(43)
  assert.equal(recallBoardViewport(43), null)
  clearBoardViewportMemory()
  assert.equal(recallBoardViewport(42), null)
}

console.log('board preview: fit layout, zoom bounds, empty state and viewport memory ok')
