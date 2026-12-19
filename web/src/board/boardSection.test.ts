/**
 * Section P0 pure-logic checks (PRD board-section-and-exit-view F-1..F-14, F-16):
 * defaults/constants, title cap, ownership (centre, topmost zIndex, no nesting), subtree,
 * copy/paste remap with offset +24, preview bounds including the title capsule, shortcut,
 * menu and read-mode routing. Run with `npm run test:board`.
 */
import assert from 'node:assert/strict'
import {
  SECTION_COLORS,
  SECTION_DEFAULT_ACCENT,
  SECTION_DEFAULT_FILL,
  SECTION_DEFAULT_HEIGHT,
  SECTION_DEFAULT_TITLE,
  SECTION_DEFAULT_WIDTH,
  SECTION_MAX_TITLE_LENGTH,
  SECTION_MIN_HEIGHT,
  SECTION_MIN_WIDTH,
  SECTION_PRESETS,
  clampSectionResize,
  clampSectionSize,
  clampSectionTitle,
  containerKeys,
  createSectionNode,
  descendantIds,
  directChildIds,
  dropSectionTarget,
  entityCenter,
  initialSectionInsertState,
  nestsAnotherSection,
  owningSectionOf,
  sectionAtPoint,
  sectionButtonClickState,
  sectionEscapeState,
  sectionFillColor,
  sectionFillOpacity,
  sectionHoverState,
  sectionOpacityPercent,
  sectionOutsidePressState,
  sectionPresetById,
  sectionPresetSelectState,
  sectionShortcutState,
  sectionTitle,
  sectionVisual,
  sectionVisualBox,
  sectionsToAbsorb,
  topLevelSections,
} from './boardSection'
import { createStickyNode, nodeBounds, type BoardNode } from './boardModel'
import { makeClipboard, planPaste, pasteOps, COPY_OFFSET } from './BoardCopyPaste'
import { computePreviewLayout, previewPercent } from './boardPreview'
import { contentBoundsOf } from './boardNavigation'
import { normalizeKeyEvent, routeBoardShortcut, SHORTCUT_GROUPS } from './boardShortcuts'
import { buildContextMenu, flattenMenuEntries } from './boardMenu'
import type { BoardKeyEvent, ShortcutContext } from './boardShortcuts'

// §5.1 / §2 constants
assert.deepEqual(SECTION_COLORS.map((c) => c.name), ['白', '灰', '紫', '蓝', '绿', '黄', '橙', '红'])
assert.deepEqual(SECTION_COLORS.map((c) => [c.fill, c.accent]), [
  ['#ffffff', '#8f959e'], ['#f5f6f7', '#8f959e'], ['#f5f1fd', '#7b61ff'], ['#f3f5fc', '#3370ff'],
  ['#f1f9f2', '#2ea121'], ['#fffcf2', '#de7802'], ['#fff6ee', '#f54a00'], ['#fff3f0', '#f54a45'],
])
assert.equal(SECTION_DEFAULT_FILL, '#f3f5fc')
assert.equal(SECTION_DEFAULT_ACCENT, '#3370ff')
assert.equal(SECTION_MIN_WIDTH, 120)
assert.equal(SECTION_MIN_HEIGHT, 80)
assert.equal(SECTION_DEFAULT_WIDTH, 640)
assert.equal(SECTION_DEFAULT_HEIGHT, 400)
assert.deepEqual(SECTION_PRESETS.map((p) => p.id), ['custom', '16:9', '4:3', '1:1', 'A4'])
assert.deepEqual(SECTION_PRESETS.map((p) => [p.width, p.height]), [[640, 400], [960, 540], [800, 600], [640, 640], [595, 842]])
assert.equal(sectionPresetById('16:9').width, 960)
assert.equal(sectionPresetById('unknown').id, '16:9')
assert.deepEqual(clampSectionSize(50, 50), { width: 120, height: 80 })
assert.deepEqual(clampSectionResize({ x: 100, y: 100, width: 50, height: 50 }, 'se', { x: 0, y: 0, width: 100, height: 100 }), { x: 100, y: 100, width: 120, height: 80 })
assert.deepEqual(clampSectionResize({ x: 50, y: 50, width: 50, height: 50 }, 'nw', { x: 0, y: 0, width: 100, height: 100 }), { x: -20, y: 20, width: 120, height: 80 })

// Default node & title cap
const section = createSectionNode(100, 200, 5)
assert.equal(section.type, 'section')
assert.equal(sectionTitle(section), SECTION_DEFAULT_TITLE)
assert.equal(sectionFillColor(section), '#f3f5fc')
assert.equal(sectionFillOpacity(section), 1)
assert.equal(sectionOpacityPercent(section), 100)
assert.equal(section.parentId, null)
assert.equal(clampSectionTitle('a'.repeat(2000)).length, SECTION_MAX_TITLE_LENGTH)
assert.equal(Array.from(clampSectionTitle('字'.repeat(2000))).length, SECTION_MAX_TITLE_LENGTH)

// Visual rules: default blue, capsule outside top-left 4px above, 1px border, no fill style
const visual = sectionVisual(section)
assert.equal(visual.accent, '#3370ff')
assert.equal(visual.capsuleBg, '#3370ff')
assert.equal(visual.borderColor, '#3370ff')
assert.equal(visual.borderWidth, 1)
assert.equal(visual.borderDash, undefined)
assert.equal(visual.cornerRadius, 4)
assert.equal(visual.capsule.height, 24)
assert.equal(visual.capsule.y, section.y - 4 - 24)
assert.equal(visual.capsule.x, section.x)
assert.equal(visual.capsule.width, 40) // 2 CJK chars × 12 + 16 padding
const green = { ...section, data: { ...section.data, fillColor: '#f1f9f2' } }
assert.equal(sectionVisual(green).accent, '#2ea121')
assert.equal(sectionVisual(green).capsuleBg, '#2ea121')
const noFill = { ...section, data: { ...section.data, fillColor: null, title: '空' } }
assert.equal(sectionVisual(noFill).fill, null)
assert.equal(sectionVisual(noFill).borderColor, '#8f959e')
assert.deepEqual(sectionVisual(noFill).borderDash, [4, 3])
assert.equal(sectionVisual(noFill).capsuleBg, '#646a73')
const half = { ...section, data: { ...section.data, fillOpacity: 0.5 } }
assert.equal(sectionOpacityPercent(half), 50)
assert.equal(sectionVisual(half).opacity, 0.5)
assert.equal(sectionVisual(half).capsuleBg, '#3370ff') // capsule stays opaque colour
// Empty title: no capsule, bbox is the rect only
const untitled = { ...section, data: { ...section.data, title: '' } }
assert.equal(sectionVisual(untitled).titleVisible, false)
assert.deepEqual(sectionVisualBox(untitled), nodeBounds(untitled))
// Non-empty title adds the capsule to the box
const withTitleBox = sectionVisualBox(section)
assert.equal(withTitleBox.y, section.y - 28)
assert.ok(withTitleBox.height >= section.height + 28)

// Ownership & subtree
const s1 = { ...createSectionNode(0, 0, 10), localId: 's1', tempId: null, serverId: 100, width: 400, height: 300 }
const s2 = { ...createSectionNode(100, 100, 20), localId: 's2', tempId: null, serverId: 200, width: 400, height: 300 }
const a = { ...createStickyNode(50, 50, 1), localId: 'a', tempId: null, serverId: 101, parentId: 100 }
const b = { ...createStickyNode(60, 60, 2), localId: 'b', tempId: null, serverId: 102, parentId: 100 }
const g = { ...createStickyNode(80, 80, 3), localId: 'g', type: 'group' as const, subtype: 'group', tempId: null, serverId: 103, parentId: 100 }
const c = { ...createStickyNode(90, 90, 4), localId: 'c', tempId: null, serverId: 104, parentId: 103 }
const all: BoardNode[] = [s1, s2, a, b, g, c]
assert.deepEqual(descendantIds(all, 's1').sort(), ['a', 'b', 'c', 'g'])
assert.deepEqual(directChildIds(all, s1).sort(), ['a', 'b', 'g'])
assert.deepEqual(containerKeys(s1).sort(), [-100, 100])
assert.equal(owningSectionOf(all, 'c')?.localId, 's1')
assert.equal(owningSectionOf(all, 'a')?.localId, 's1')
assert.equal(owningSectionOf(all, 's2'), null)
assert.equal(sectionAtPoint(all, { x: 150, y: 150 })?.localId, 's2') // topmost zIndex wins
assert.equal(sectionAtPoint([s1, { ...s2, zIndex: 1 }], { x: 150, y: 150 })?.localId, 's1')
assert.equal(sectionAtPoint(all, { x: 900, y: 900 }), null)
assert.equal(nestsAnotherSection(all, s1, { x: 250, y: 250 }), true)
assert.equal(nestsAnotherSection(all, s1, { x: 50, y: 250 }), false)
// An already-overlapping section (e.g. a pasted copy) can be moved around freely.
assert.equal(nestsAnotherSection(all, s1, { x: 250, y: 250 }, { x: 200, y: 150 }), false)
assert.equal(nestsAnotherSection(all, s1, { x: 250, y: 250 }, { x: -200, y: -200 }), true)

// Drop rules: child out -> top level; top-level into section -> section; unchanged inside
const loose = { ...createStickyNode(600, 600, 5), localId: 'loose', tempId: null, serverId: 105, parentId: null }
const nodes2 = [...all, loose]
assert.equal(dropSectionTarget(nodes2, loose, entityCenter(loose, nodes2))!.target, null)
assert.equal(dropSectionTarget(nodes2, loose, { x: 50, y: 50 })!.target?.localId, 's1')
assert.equal(dropSectionTarget(nodes2, loose, { x: 150, y: 150 })!.target?.localId, 's2')
assert.equal(dropSectionTarget(nodes2, a, { x: 450, y: 450 })!.target, null) // dragged out of s1
assert.equal(dropSectionTarget(nodes2, a, { x: 50, y: 50 })!.target?.localId, 's1')
assert.equal(dropSectionTarget(nodes2, a, { x: 550, y: 550 })!.target, null)
// a member of a group keeps its group
assert.equal(dropSectionTarget(nodes2, c, { x: 50, y: 50 }), undefined)
// a section never nests
assert.equal(dropSectionTarget(nodes2, s1, { x: 150, y: 150 }), undefined)

// New section absorbs top-level objects whose centre is inside, not other sections
const fresh = createSectionNode(0, 0, 30, { width: 300, height: 200 })
const absorbNodes: BoardNode[] = [
  { ...createStickyNode(10, 10, 1), localId: 'in', tempId: null, serverId: 301, parentId: null, width: 50, height: 50 },
  { ...createStickyNode(400, 400, 2), localId: 'out', tempId: null, serverId: 302, parentId: null },
  { ...createStickyNode(20, 20, 3), localId: 'owned', tempId: null, serverId: 303, parentId: 999 },
  { ...createSectionNode(20, 20, 4), localId: 'other', tempId: null, serverId: 304 },
]
assert.deepEqual(sectionsToAbsorb(absorbNodes, fresh), ['in'])
assert.deepEqual(topLevelSections(absorbNodes).map((s) => s.localId), ['other'])

// Copy/paste of a section subtree: new ids, parentId remapped, +24 offset, reparent op,
// copy above the original, original untouched.
const original: BoardNode[] = [
  { ...createSectionNode(100, 100, 10), localId: 'sec1', tempId: null, serverId: 500, width: 400, height: 300 },
  { ...createStickyNode(120, 120, 11), localId: 'm1', tempId: null, serverId: 501, parentId: 500 },
  { ...createStickyNode(140, 140, 12), localId: 'm2', tempId: null, serverId: 502, parentId: 500 },
]
const clipboard = makeClipboard(1, original, ['sec1'])!
assert.equal(clipboard.items.length, 3, 'a section copy carries its descendants')
const plan = planPaste(clipboard, COPY_OFFSET)
assert.equal(plan.nodes.length, 3)
const copiedSection = plan.nodes.find((n) => n.type === 'section')!
const copiedChildren = plan.nodes.filter((n) => n.type !== 'section')
assert.notEqual(copiedSection.localId, 'sec1')
assert.equal(copiedSection.x, 124)
assert.equal(copiedSection.y, 124)
assert.equal(copiedSection.parentId, null)
assert.ok(copiedSection.zIndex > 10, 'the copy is placed above the original')
for (const child of copiedChildren) {
  assert.ok(!['m1', 'm2'].includes(child.localId), 'fresh local id')
  assert.equal(child.parentId, -(copiedSection.tempId!), 'child points at the copied section, not the original')
  assert.ok(child.tempId != null && child.tempId < 0)
}
const childA = plan.nodes.find((n) => n.localId === plan.localIds.get('m1'))!
assert.equal(childA.x, 144)
assert.equal(childA.y, 144)
const ops = pasteOps(plan)
assert.equal(ops.filter((op) => op.type === 'insert').length, 3)
const reparent = ops.find((op) => op.type === 'reparent')!
assert.ok(reparent, 'the copied children are attached to the copied section')
assert.equal(reparent.payload.parentLocalId, copiedSection.localId)
assert.equal((reparent.payload.memberIds as string[]).length, 2)
assert.ok((reparent.payload.memberIds as string[]).every((id) => copiedChildren.some((n) => n.localId === id)))

// Preview bounds include a section rect and a non-empty title capsule; empty title excluded
const previewNodes = [{ ...createSectionNode(0, 0, 1, { width: 1000, height: 400 }), localId: 'psec', tempId: null, serverId: 1 }]
const bounds = contentBoundsOf(previewNodes)!
assert.equal(bounds.y, -28)
assert.equal(bounds.height, 428)
const layout = computePreviewLayout({ nodes: previewNodes, width: 800, viewportHeight: 900 })
assert.ok(Math.abs(layout.height - (Math.ceil(428 * Math.min(1, 768 / 1000)) + 32)) <= 2, `preview height ${layout.height}`)
const noTitle = [{ ...previewNodes[0], data: { ...previewNodes[0].data, title: '' } }]
assert.equal(contentBoundsOf(noTitle)!.y, 0)
assert.equal(previewPercent(0.2), '20%')

// Shortcut routing: Shift+S arms the section tool in edit mode only; typing / read blocked
const key = (patch: Partial<BoardKeyEvent>): BoardKeyEvent => ({ key: '', code: '', mod: false, ctrl: false, meta: false, alt: false, shift: false, ...patch })
const edit: ShortcutContext = { mode: 'edit', editable: true, typing: false, composing: false }
const read: ShortcutContext = { mode: 'read', editable: true, typing: false, composing: false }
const reader: ShortcutContext = { mode: 'edit', editable: false, typing: false, composing: false }
const route = (k: BoardKeyEvent, ctx: ShortcutContext = edit) => routeBoardShortcut(normalizeKeyEvent({ metaKey: k.meta, ctrlKey: k.ctrl, altKey: k.alt, shiftKey: k.shift, key: k.key, code: k.code } as unknown as KeyboardEvent), ctx).action
assert.equal(route(key({ key: 'S', code: 'KeyS', shift: true })), 'tool-section')
assert.equal(route(key({ key: 'S', code: 'KeyS', shift: true }), read), null)
assert.equal(route(key({ key: 'S', code: 'KeyS', shift: true }), reader), null)
assert.equal(route(key({ key: 's', code: 'KeyS', shift: true }), { ...edit, typing: true }), null)
assert.equal(route(key({ key: 's', code: 'KeyS', shift: true }), { ...edit, composing: true }), null)
assert.equal(route(key({ key: 's', code: 'KeyS' })), 'tool-rect', 'plain S stays rect')
assert.ok(SHORTCUT_GROUPS.flatMap((g) => g.rows).some((r) => r.keys === 'Shift + S'))
assert.ok(SHORTCUT_GROUPS.flatMap((g) => g.rows).some((r) => r.label === '分区'))

// Menu: section has copy / paste / duplicate / layer / delete / remove-section, no rotate/lock
const sectionMenu = buildContextMenu({ kind: 'object', section: true, canPaste: true })
const sectionIds = flattenMenuEntries(sectionMenu.items).map((item) => item.id)
for (const id of ['copy', 'paste', 'duplicate', 'layer-up', 'layer-down', 'layer-top', 'layer-bottom', 'delete', 'remove-section']) {
  assert.ok(sectionIds.includes(id), `section menu contains ${id}`)
}
assert.ok(!sectionIds.includes('rotate-cw') && !sectionIds.includes('lock'))
assert.equal(flattenMenuEntries(sectionMenu.items).find((item) => item.id === 'remove-section')!.label, '移除分区')
const multi = buildContextMenu({ kind: 'multi', canPaste: true })
const multiIds = flattenMenuEntries(multi.items).map((item) => item.id)
assert.ok(!multiIds.some((id) => id.includes('section')), 'the multi menu still has no 创建分区 entry (F-28)')
const readSection = buildContextMenu({ kind: 'object', section: true, readOnly: true })
assert.deepEqual(flattenMenuEntries(readSection.items).map((item) => item.id), ['copy', 'copy-image'])

// Section entry interaction (F-2, T26): hover previews only; click selects the current
// preset (16:9 by default) and arms the insert tool while keeping the flyout open; picking
// another preset switches it; outside press keeps the armed tool; Esc cancels it.
{
  const base = initialSectionInsertState()
  assert.deepEqual(base, { preset: '16:9', armed: false, flyoutOpen: false })

  // Hover opens the flyout without arming the tool, and is idempotent.
  const hovered = sectionHoverState(base, true)
  assert.deepEqual(hovered, { preset: '16:9', armed: false, flyoutOpen: true })
  assert.equal(sectionHoverState(hovered, true), hovered)
  assert.equal(sectionHoverState(base, false), base, 'read-only / read mode hover does nothing')

  // Clicking the section button keeps the flyout open and arms the default 16:9 preset.
  const clicked = sectionButtonClickState(hovered, true)
  assert.deepEqual(clicked, { preset: '16:9', armed: true, flyoutOpen: true })
  // A repeated click never toggles the flyout shut or changes the selection.
  assert.deepEqual(sectionButtonClickState(clicked, true), clicked)
  // Read-only / read mode click does nothing.
  assert.equal(sectionButtonClickState(base, false), base)
  assert.equal(sectionButtonClickState(hovered, false), hovered)

  // Clicking the button after another preset was chosen re-selects that current preset.
  const a4 = sectionPresetSelectState(clicked, 'A4', true)
  assert.deepEqual(a4, { preset: 'A4', armed: true, flyoutOpen: false })
  const reclick = sectionButtonClickState(a4, true)
  assert.deepEqual(reclick, { preset: 'A4', armed: true, flyoutOpen: true })

  // Choosing another preset in the flyout arms it and closes the flyout; unknown ids fall back.
  for (const [id, size] of [['custom', [640, 400]], ['4:3', [800, 600]], ['1:1', [640, 640]], ['A4', [595, 842]]] as const) {
    const picked = sectionPresetSelectState(hovered, id, true)
    assert.deepEqual(picked, { preset: id, armed: true, flyoutOpen: false })
    const preset = sectionPresetById(picked.preset)
    assert.deepEqual([preset.width, preset.height], size)
  }
  assert.equal(sectionPresetSelectState(hovered, 'nope', true).preset, '16:9')
  assert.equal(sectionPresetSelectState(hovered, '4:3', false), hovered, 'read-only preset click ignored')

  // An outside press closes the flyout but keeps the armed tool: the same click places.
  const armedNoFlyout = sectionOutsidePressState(clicked)
  assert.deepEqual(armedNoFlyout, { preset: '16:9', armed: true, flyoutOpen: false })
  assert.equal(sectionOutsidePressState(armedNoFlyout), armedNoFlyout)

  // Esc closes the flyout and cancels an armed insert tool; hover-only Esc only closes.
  assert.deepEqual(sectionEscapeState(clicked), { preset: '16:9', armed: false, flyoutOpen: false })
  assert.deepEqual(sectionEscapeState(hovered), { preset: '16:9', armed: false, flyoutOpen: false })
  assert.deepEqual(sectionEscapeState(armedNoFlyout), { preset: '16:9', armed: false, flyoutOpen: false })
  assert.equal(sectionEscapeState(base), base)

  // Shift+S always arms 16:9 and closes the flyout; read-only is ignored.
  assert.deepEqual(sectionShortcutState(a4, true), { preset: '16:9', armed: true, flyoutOpen: false })
  assert.deepEqual(sectionShortcutState(hovered, true), { preset: '16:9', armed: true, flyoutOpen: false })
  assert.equal(sectionShortcutState(hovered, false), hovered)
}

console.log('boardSection tests: constants, geometry, ownership, subtree, copy/paste, preview, shortcut/menu, entry interaction ok')
