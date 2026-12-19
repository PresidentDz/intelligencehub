/**
 * Section export checks for the front-end model (PRD board-section-and-exit-view F-15 / AC-15):
 * the export bounding box covers section rectangles and title capsules (empty sections included),
 * the draw order puts a section background under its descendants (and follows zIndex among
 * top-level objects), and the Java export constants mirror `boardSection.ts` one for one.
 * The pixel check of the real PNG/PDF is `src/test/board-section-export-check.mjs`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { contentBounds, exportBoxOf, exportDrawOrder } from '../../web/src/board/BoardExport'
import {
  SECTION_BORDER_WIDTH,
  SECTION_CAPSULE_FONT_SIZE,
  SECTION_CAPSULE_GAP,
  SECTION_CAPSULE_HEIGHT,
  SECTION_CAPSULE_MAX_WIDTH,
  SECTION_CAPSULE_PADDING_X,
  SECTION_CAPSULE_RADIUS,
  SECTION_COLORS,
  SECTION_CORNER_RADIUS,
  SECTION_DEFAULT_ACCENT,
  SECTION_DEFAULT_FILL,
  SECTION_NO_FILL_BORDER,
  SECTION_NO_FILL_CAPSULE,
  sectionVisual,
  sectionVisualBox,
} from '../../web/src/board/boardSection'
import { nodeBounds, type BoardNode } from '../../web/src/board/boardModel'

let seq = 0
function node(partial: Partial<BoardNode>): BoardNode {
  seq += 1
  return {
    localId: partial.localId ?? `n${seq}`,
    serverId: partial.serverId ?? seq,
    tempId: null,
    type: 'shape',
    subtype: 'rect',
    x: 0, y: 0, width: 100, height: 60, rotation: 0, zIndex: seq, text: '',
    style: {}, data: {}, parentId: null,
    ...partial,
  }
}

const LONG_TITLE = '这是一个非常非常长的分区标题用于验证标题胶囊在三百二十像素处被截断且导出包围盒包含完整标题胶囊'
const longSection = node({
  localId: 'sec-long', serverId: 1, type: 'section', subtype: 'section',
  x: 100, y: 200, width: 300, height: 150, zIndex: 1,
  data: { title: LONG_TITLE, fillColor: '#f3f5fc', fillOpacity: 1 },
})
const visual = sectionVisual(longSection)
assert.equal(visual.capsule.width, 320, 'a long title capsule is capped at 320 world px')
assert.equal(visual.capsule.height, SECTION_CAPSULE_HEIGHT)
assert.equal(visual.capsule.y, longSection.y - SECTION_CAPSULE_GAP - SECTION_CAPSULE_HEIGHT)
assert.deepEqual(exportBoxOf(longSection), sectionVisualBox(longSection))
// The capsule is wider than the 300px section rect: the box grows to 320 and up by 28px.
const longBox = sectionVisualBox(longSection)
assert.deepEqual(longBox, { x: 100, y: 172, width: 320, height: 178 })
assert.deepEqual(contentBounds([longSection], 24), { x: 76, y: 148, width: 368, height: 226 })
assert.deepEqual(contentBounds([longSection], 0), longBox)

// An empty section (no title) exports its rect only; an untitled one keeps no capsule space.
const untitled = { ...longSection, localId: 'sec-untitled', data: { title: '', fillColor: null, fillOpacity: 1 } }
assert.equal(sectionVisual(untitled).titleVisible, false)
assert.deepEqual(sectionVisualBox(untitled), nodeBounds(untitled))
assert.deepEqual(contentBounds([untitled], 24), { x: 76, y: 176, width: 348, height: 198 })

// An empty section with a title is still content and includes its capsule.
const emptyTitled = node({
  localId: 'sec-empty', serverId: 2, type: 'section', subtype: 'section',
  x: 500, y: 120, width: 280, height: 200, zIndex: 2,
  data: { title: '空分区', fillColor: null, fillOpacity: 1 },
})
assert.deepEqual(contentBounds([emptyTitled], 0), {
  x: 500, y: 92, width: 280, height: 228,
})
assert.equal(sectionVisual(emptyTitled).capsuleBg, '#646a73')
assert.equal(sectionVisual(emptyTitled).borderColor, '#8f959e')
assert.deepEqual(sectionVisual(emptyTitled).borderDash, [4, 3])

// A group row alone adds no content; a group with a section does.
assert.equal(contentBounds([node({ type: 'group' })]), null)
assert.ok(contentBounds([node({ type: 'group', x: 0, y: 0, width: 10, height: 10 }), longSection]))

// Draw order: a section frame sits at its zIndex among top-level objects and its children come
// right after it, above its background.
const secA = node({
  localId: 'secA', serverId: 10, type: 'section', subtype: 'section',
  x: 0, y: 100, width: 400, height: 300, zIndex: 10,
  data: { title: '流程 A', fillColor: '#f3f5fc', fillOpacity: 1 },
})
const child = node({ localId: 'child', serverId: 11, x: 40, y: 140, width: 100, height: 60, zIndex: 1, parentId: 10 })
const low = node({ localId: 'low', serverId: 12, x: 0, y: 0, width: 50, height: 50, zIndex: 5 })
const high = node({ localId: 'high', serverId: 13, x: 0, y: 0, width: 50, height: 50, zIndex: 20 })
assert.deepEqual(exportDrawOrder([high, child, secA, low]).map((n) => n.localId), ['low', 'secA', 'child', 'high'])
// Without a section the zIndex order is unchanged.
assert.deepEqual(exportDrawOrder([node({ localId: 'b', zIndex: 2 }), node({ localId: 'a', zIndex: 1 })]).map((n) => n.localId), ['a', 'b'])

// Visual constants shared with the Java export (PRD §5.1): read the Java source and compare.
const javaSource = readFileSync(
  new URL('../main/java/com/zhixu/kb/board/BoardExportController.java', import.meta.url), 'utf8')
const javaInts = Object.fromEntries(
  [...javaSource.matchAll(/static final int (SECTION_[A-Z_]+)\s*=\s*(\d+);/g)].map((m) => [m[1], Number(m[2])]))
assert.equal(javaInts.SECTION_CORNER_RADIUS, SECTION_CORNER_RADIUS)
assert.equal(javaInts.SECTION_BORDER_WIDTH, SECTION_BORDER_WIDTH)
assert.equal(javaInts.SECTION_CAPSULE_HEIGHT, SECTION_CAPSULE_HEIGHT)
assert.equal(javaInts.SECTION_CAPSULE_FONT_SIZE, SECTION_CAPSULE_FONT_SIZE)
assert.equal(javaInts.SECTION_CAPSULE_PADDING_X, SECTION_CAPSULE_PADDING_X)
assert.equal(javaInts.SECTION_CAPSULE_RADIUS, SECTION_CAPSULE_RADIUS)
assert.equal(javaInts.SECTION_CAPSULE_GAP, SECTION_CAPSULE_GAP)
assert.equal(javaInts.SECTION_CAPSULE_MAX_WIDTH, SECTION_CAPSULE_MAX_WIDTH)
const javaStrings = Object.fromEntries(
  [...javaSource.matchAll(/static final String (SECTION_[A-Z_]+)\s*=\s*"([^"]+)";/g)].map((m) => [m[1], m[2]]))
assert.equal(javaStrings.SECTION_DEFAULT_FILL, SECTION_DEFAULT_FILL)
assert.equal(javaStrings.SECTION_DEFAULT_ACCENT, SECTION_DEFAULT_ACCENT)
assert.equal(javaStrings.SECTION_NO_FILL_BORDER, SECTION_NO_FILL_BORDER)
assert.equal(javaStrings.SECTION_NO_FILL_CAPSULE, SECTION_NO_FILL_CAPSULE)
const colorsBlock = /SECTION_COLORS\s*=\s*\{([\s\S]*?)\};/.exec(javaSource)
assert.ok(colorsBlock, 'Java SECTION_COLORS found')
const javaColors = [...colorsBlock![1].matchAll(/\{"(#[0-9a-fA-F]{6})",\s*"(#[0-9a-fA-F]{6})"\}/g)]
  .map((m) => ({ fill: m[1].toLowerCase(), accent: m[2].toLowerCase() }))
assert.deepEqual(javaColors, SECTION_COLORS.map((c) => ({ fill: c.fill.toLowerCase(), accent: c.accent.toLowerCase() })))

console.log('board-section-export: all checks passed')
