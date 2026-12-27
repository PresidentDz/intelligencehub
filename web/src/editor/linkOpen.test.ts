/**
 * Unit tests for opening article links (PRD article-link-jump-optimization v3 F-3/5.3,
 * article-link-open F-1～F-10).
 *
 * Run with `node scripts/run-tests.mjs src/editor/linkOpen.test.ts` (or `npm run test:board`).
 */
import assert from 'node:assert/strict'
import {
  LINK_CLICK_SLOP_PX,
  LINK_LONG_PRESS_MS,
  classifyLinkOpenTarget,
  createLinkGesture,
  isLinkDragBeyondSlop,
  isLinkModifierOpenGesture,
  isLinkOpenGesture,
  isUnmodifiedPrimaryClick,
  linkPlatformFromNavigator,
  markLinkGestureMoved,
  openLinkAddress,
  resolveOpenableLinkAddress,
  selectionBlocksLinkOpen,
  shouldOpenLinkOnClick,
  shouldPreserveLinkModifierSelection,
  type LinkClickInput,
  type LinkGesture,
} from './linkOpen'
import type { TitleLinkContext } from './linkHeadings'

// --- protocol validation (F-6/F-7) -----------------------------------------------------

assert.deepEqual(resolveOpenableLinkAddress('https://example.com/a?b=1#c'), {
  value: 'https://example.com/a?b=1#c',
  protocol: 'https',
})
assert.deepEqual(resolveOpenableLinkAddress('  HTTP://example.com  '), {
  value: 'HTTP://example.com',
  protocol: 'http',
})
assert.deepEqual(resolveOpenableLinkAddress('  HTTPS://Example.COM/A?x=1#H  '), {
  value: 'HTTPS://Example.COM/A?x=1#H',
  protocol: 'https',
})
assert.deepEqual(resolveOpenableLinkAddress('HTTP://intranet'), {
  value: 'HTTP://intranet',
  protocol: 'http',
})
assert.deepEqual(resolveOpenableLinkAddress('http://127.0.0.1:3000/a'), {
  value: 'http://127.0.0.1:3000/a',
  protocol: 'http',
})
assert.deepEqual(resolveOpenableLinkAddress('mailto:user@example.com?subject=%E6%B5%8B%E8%AF%95'), {
  value: 'mailto:user@example.com?subject=%E6%B5%8B%E8%AF%95',
  protocol: 'mailto',
})
assert.deepEqual(resolveOpenableLinkAddress('MAILTO:user@example.com'), {
  value: 'MAILTO:user@example.com',
  protocol: 'mailto',
})

for (const href of [
  '',
  '   ',
  'javascript:alert(1)',
  'JavaScript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'file:///tmp/a',
  'vbscript:msgbox(1)',
  'blob:https://example.com/id',
  'ftp://example.com/file',
  'sftp://example.com/file',
  'ftps://example.com/file',
  'nfs://example.com/file',
  'vscode://example.com/file',
  'svn://example.com/file',
  'git://example.com/file',
  'tel:+123',
  '/relative/path',
  './relative',
  '//example.com/protocol-relative',
  '#anchor',
  'example.com',
  'www.example.com',
  'example.com/a',
  'example.com:3000/a',
  'localhost',
  'localhost:3000',
  'a@b.com',
  '  A@B.COM  ',
  '127.0.0.1',
  'example.com.',
  'a..b.com',
  '-a.com',
  'example.c',
  'example.com:0',
  'example.com:65536',
  'https://',
  'https:example.com',
  'http://example.com/a b',
  'https://exa\tmple.com',
  'mailto:',
  'mailto:not-an-email',
  'mailto:user@example.com?subject=a b',
  null,
  undefined,
  42,
]) {
  assert.equal(resolveOpenableLinkAddress(href), null, `blocked address: ${JSON.stringify(href)}`)
}

// --- platform modifier (F-2) -----------------------------------------------------------

assert.equal(linkPlatformFromNavigator({
  platform: 'MacIntel',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
}), 'mac')
assert.equal(linkPlatformFromNavigator({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' }), 'mac')
assert.equal(linkPlatformFromNavigator({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }), 'other')
assert.equal(linkPlatformFromNavigator({ platform: 'Linux x86_64' }), 'other')
assert.equal(linkPlatformFromNavigator({ userAgentData: { platform: 'macOS' } }), 'mac')
assert.equal(linkPlatformFromNavigator(undefined), 'other')

// --- opening gesture matrix (v3 F-3 / 5.3) ---------------------------------------------

// v3: a plain primary click opens in every interactive state (editing, reading, read-only...).
// The editable parameter is kept for callers but no longer changes the result.
for (const editable of [false, true]) {
  const state = editable ? 'editing' : 'non-editing'
  assert.equal(isLinkOpenGesture({ button: 0 }, editable, 'mac'), true, `macOS plain click (${state})`)
  assert.equal(isLinkOpenGesture({ button: 0 }, editable, 'other'), true, `non-macOS plain click (${state})`)
  // Platform modifier click also opens: ⌘ on macOS, Ctrl elsewhere.
  assert.equal(isLinkOpenGesture({ button: 0, metaKey: true }, editable, 'mac'), true, `macOS Cmd+click (${state})`)
  assert.equal(isLinkOpenGesture({ button: 0, ctrlKey: true }, editable, 'other'), true, `non-macOS Ctrl+click (${state})`)
  // macOS Ctrl+click is the native context menu; Windows/Linux Meta (Win) never opens.
  assert.equal(isLinkOpenGesture({ button: 0, ctrlKey: true }, editable, 'mac'), false, `macOS Ctrl+click (${state})`)
  assert.equal(
    isLinkOpenGesture({ button: 0, ctrlKey: true, metaKey: true }, editable, 'mac'),
    false,
    `macOS Ctrl+Cmd+click (${state})`,
  )
  assert.equal(isLinkOpenGesture({ button: 0, metaKey: true }, editable, 'other'), false, `non-macOS Meta+click (${state})`)
  assert.equal(
    isLinkOpenGesture({ button: 0, ctrlKey: true, metaKey: true }, editable, 'other'),
    false,
    `non-macOS Ctrl+Meta+click (${state})`,
  )
  // Alt/Shift and non-primary buttons never open.
  assert.equal(isLinkOpenGesture({ button: 0, altKey: true }, editable, 'other'), false, `Alt+click (${state})`)
  assert.equal(isLinkOpenGesture({ button: 0, shiftKey: true }, editable, 'other'), false, `Shift+click (${state})`)
  assert.equal(isLinkOpenGesture({ button: 0, altKey: true }, editable, 'mac'), false, `macOS Alt+click (${state})`)
  assert.equal(
    isLinkOpenGesture({ button: 0, shiftKey: true, ctrlKey: true }, editable, 'other'),
    false,
    `Ctrl+Shift+click (${state})`,
  )
  assert.equal(
    isLinkOpenGesture({ button: 0, altKey: true, metaKey: true }, editable, 'mac'),
    false,
    `Cmd+Alt+click (${state})`,
  )
  assert.equal(
    isLinkOpenGesture({ button: 0, shiftKey: true, metaKey: true }, editable, 'mac'),
    false,
    `Cmd+Shift+click (${state})`,
  )
  assert.equal(isLinkOpenGesture({ button: 2 }, editable, 'other'), false, `right click (${state})`)
  assert.equal(isLinkOpenGesture({ button: 1 }, editable, 'other'), false, `middle click (${state})`)
  assert.equal(isLinkOpenGesture({ button: 2 }, editable, 'mac'), false, `macOS right click (${state})`)
}

// Editing mode suppresses the default mousedown action only for the platform modifier
// click (⌘ on macOS, Ctrl elsewhere), so only that gesture preserves the old selection/caret.
for (const platform of ['mac', 'other'] as const) {
  const isMac = platform === 'mac'
  assert.equal(isLinkModifierOpenGesture({ button: 0 }, platform), false, `plain click is not the modifier gesture (${platform})`)
  assert.equal(isLinkModifierOpenGesture({ button: 0, metaKey: true }, platform), isMac, `Cmd+click (${platform})`)
  assert.equal(isLinkModifierOpenGesture({ button: 0, ctrlKey: true }, platform), !isMac, `Ctrl+click (${platform})`)
  assert.equal(
    isLinkModifierOpenGesture({ button: 0, ctrlKey: true, metaKey: true }, platform),
    false,
    `Ctrl+Cmd+click (${platform})`,
  )
  assert.equal(
    isLinkModifierOpenGesture({ button: 0, altKey: true, metaKey: true }, platform),
    false,
    `Alt+Cmd+click (${platform})`,
  )
  assert.equal(
    isLinkModifierOpenGesture({ button: 0, shiftKey: true, ctrlKey: true }, platform),
    false,
    `Shift+Ctrl+click (${platform})`,
  )
  assert.equal(isLinkModifierOpenGesture({ button: 2 }, platform), false, `right button (${platform})`)
}
assert.equal(isLinkModifierOpenGesture({ button: 1, metaKey: true }, 'mac'), false, 'macOS middle button with Cmd')
assert.equal(isLinkModifierOpenGesture({ button: 1, ctrlKey: true }, 'other'), false, 'non-macOS middle button with Ctrl')

// --- real click gestures (F-3/F-4/F-9) -------------------------------------------------

function gesture(overrides: Partial<LinkGesture> = {}): LinkGesture {
  return {
    ...createLinkGesture({
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      x: 100,
      y: 100,
      time: 1000,
      selectionNonEmpty: false,
      crossLinkSelectionBlocked: false,
      popupOpen: false,
      onLink: true,
      platform: 'other',
    }),
    endedOnLink: true,
    ...overrides,
  }
}

const baseClick: LinkClickInput = {
  button: 0,
  detail: 1,
  time: 1100,
  editable: false,
  selectionNonEmpty: false,
}

assert.equal(shouldOpenLinkOnClick(gesture(), baseClick), true, 'non-editing single click')
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), baseClick),
  true,
  'non-editing plain single click on macOS',
)
assert.equal(shouldOpenLinkOnClick(null, baseClick), false, 'keyboard/programmatic click has no gesture')
assert.equal(shouldOpenLinkOnClick(gesture({ moved: true }), baseClick), false, 'drag beyond slop')
assert.equal(shouldOpenLinkOnClick(gesture({ leftLink: true }), baseClick), false, 'pointer left the link')
assert.equal(shouldOpenLinkOnClick(gesture({ cancelled: true }), baseClick), false, 'cancelled/long-press menu')
assert.equal(shouldOpenLinkOnClick(gesture({ startedOnLink: false }), baseClick), false, 'press started outside link')
assert.equal(shouldOpenLinkOnClick(gesture({ endedOnLink: false }), baseClick), false, 'release outside link')
assert.equal(
  shouldOpenLinkOnClick(gesture({ selectionNonEmpty: true }), baseClick),
  true,
  'a pre-existing selection inside one link or unrelated text does not block opening',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ selectionNonEmpty: true, crossLinkSelectionBlocked: true }), baseClick),
  false,
  'a pre-existing selection covering two or more links and containing the target blocks opening',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ crossLinkSelectionBlocked: true }), baseClick),
  false,
  'a cross-link selection always blocks opening',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, selectionNonEmpty: true }),
  false,
  'a new selection created after the press (drag) blocks opening',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ selectionNonEmpty: true }), { ...baseClick, selectionNonEmpty: true }),
  true,
  'a pre-existing non-cross-link selection may remain while opening',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ popupOpen: true }), baseClick),
  false,
  'the click that dismisses the link editor never opens',
)
assert.equal(shouldOpenLinkOnClick(gesture(), { ...baseClick, detail: 2 }), false, 'second click of a double click')
assert.equal(shouldOpenLinkOnClick(gesture(), { ...baseClick, detail: 3 }), false, 'third click')
assert.equal(shouldOpenLinkOnClick(gesture(), { ...baseClick, button: 2 }), false, 'right click')
assert.equal(shouldOpenLinkOnClick(gesture({ button: 2 }), baseClick), false, 'press with non-primary button')
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, time: 1000 + LINK_LONG_PRESS_MS + 1 }),
  false,
  'long press',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, time: 1000 + LINK_LONG_PRESS_MS }),
  true,
  'long-press threshold boundary',
)
assert.equal(shouldOpenLinkOnClick(gesture(), { ...baseClick, time: 900 }), false, 'non-monotonic time')

// Editing mode at click time (actual state wins if it changed after press).
// v3: a plain primary click opens in editing mode just like every other state.
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, editable: true }),
  true,
  'editing plain single click',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, editable: true }),
  true,
  'editing plain single click on macOS',
)
assert.equal(
  shouldOpenLinkOnClick(
    gesture({ selectionNonEmpty: true }),
    { ...baseClick, editable: true, selectionNonEmpty: false },
  ),
  true,
  'editing plain click collapses a non-cross-link selection to the click point and opens',
)
assert.equal(
  shouldOpenLinkOnClick(
    gesture({ selectionNonEmpty: false }),
    { ...baseClick, editable: true, selectionNonEmpty: true },
  ),
  false,
  'editing plain drag that creates a new selection never opens',
)
assert.equal(
  shouldOpenLinkOnClick(
    gesture({ selectionNonEmpty: true, crossLinkSelectionBlocked: true }),
    { ...baseClick, editable: true, selectionNonEmpty: false },
  ),
  false,
  'editing plain click stays blocked by a press-time cross-link selection after it collapses',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ moved: true }), { ...baseClick, editable: true }),
  false,
  'editing drag beyond slop',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ leftLink: true }), { ...baseClick, editable: true }),
  false,
  'editing press left the link or returned after leaving',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ cancelled: true }), { ...baseClick, editable: true }),
  false,
  'editing cancelled gesture (wheel/pointercancel)',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ popupOpen: true }), { ...baseClick, editable: true }),
  false,
  'editing click that dismisses the link editor only closes it',
)
assert.equal(
  shouldOpenLinkOnClick(
    gesture({ platform: 'other', popupOpen: true }),
    { ...baseClick, editable: true, ctrlKey: true },
  ),
  false,
  'editing Ctrl+click that dismisses the link editor never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ startedOnLink: false }), { ...baseClick, editable: true }),
  false,
  'editing press started outside the link',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ endedOnLink: false }), { ...baseClick, editable: true }),
  false,
  'editing release outside the link',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, editable: true, detail: 2 }),
  false,
  'editing second click of a double click',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, editable: true, detail: 3 }),
  false,
  'editing third click',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, editable: true, time: 1000 + LINK_LONG_PRESS_MS + 1 }),
  false,
  'editing long press',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, editable: true, time: 1000 + LINK_LONG_PRESS_MS }),
  true,
  'editing long-press threshold boundary',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, editable: true, altKey: true }),
  false,
  'editing Alt+click never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, editable: true, shiftKey: true }),
  false,
  'editing Shift+click never opens',
)
// Editing platform modifier click still opens and may keep the selection/caret.
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, editable: true, ctrlKey: true }),
  true,
)
assert.equal(
  shouldOpenLinkOnClick(
    gesture({ platform: 'other', selectionNonEmpty: true }),
    { ...baseClick, editable: true, ctrlKey: true, selectionNonEmpty: true },
  ),
  true,
  'editing Ctrl+click opens and may keep a non-cross-link selection',
)
assert.equal(
  shouldOpenLinkOnClick(
    gesture({ platform: 'other', selectionNonEmpty: true, crossLinkSelectionBlocked: true }),
    { ...baseClick, editable: true, ctrlKey: true, selectionNonEmpty: true },
  ),
  false,
  'editing Ctrl+click is blocked by a cross-link selection containing the target',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, editable: true, metaKey: true }),
  true,
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, editable: true, metaKey: true }),
  false,
  'Windows/Linux Meta (Win) click never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, editable: true, ctrlKey: true }),
  false,
  'macOS Ctrl+click in editing mode stays a context menu',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, editable: false, ctrlKey: true }),
  false,
  'macOS Ctrl+click never opens, even in reading mode',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), {
    ...baseClick,
    editable: true,
    ctrlKey: true,
    shiftKey: true,
  }),
  false,
  'Shift+Ctrl+click extends selection instead of opening',
)
// Non-editing states keep their existing modifier handling alongside the plain click.
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, editable: false, metaKey: true }),
  true,
  'macOS Cmd+click in a non-editing state still opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, editable: false, ctrlKey: true }),
  true,
  'non-macOS Ctrl+click in a non-editing state still opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, editable: false, metaKey: true }),
  false,
  'non-macOS Meta+click never opens',
)

// Slop is a pure distance threshold; leaving the link is tracked separately.
assert.equal(isLinkDragBeyondSlop(10, 10, 10 + LINK_CLICK_SLOP_PX, 10), false)
assert.equal(isLinkDragBeyondSlop(10, 10, 10 + LINK_CLICK_SLOP_PX + 1, 10), true)
const movedWithinSlop = markLinkGestureMoved(gesture(), 100 + LINK_CLICK_SLOP_PX, 100)
assert.equal(movedWithinSlop.moved, false, 'movement within slop is not a drag')
assert.equal(shouldOpenLinkOnClick(movedWithinSlop, baseClick), true, 'click within slop opens')
const movedPastSlop = markLinkGestureMoved(gesture(), 100 + LINK_CLICK_SLOP_PX + 1, 100)
assert.equal(shouldOpenLinkOnClick(movedPastSlop, baseClick), false, 'movement past slop blocks opening')
const movedOnce = markLinkGestureMoved(gesture(), 200, 200)
assert.equal(movedOnce.moved, true)
assert.equal(markLinkGestureMoved(movedOnce, 100, 100).moved, true, 'movement never resets')

// --- cross-link selection blocking (v3 F-3/5.3, AC-6 / AC-9 / AC-30) ------------------

const linkA = { from: 4, to: 8 }
const linkB = { from: 12, to: 16 }
const linkC = { from: 24, to: 28 }
const twoLinks = [linkA, linkB]

assert.equal(
  selectionBlocksLinkOpen({ from: 5, to: 14 }, twoLinks, linkA),
  true,
  'cross-link selection containing the clicked target blocks opening',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 5, to: 14 }, twoLinks, linkB),
  true,
  'cross-link selection blocks either covered link',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 5, to: 14 }, twoLinks, linkC),
  false,
  'a link outside the cross-link selection is not blocked',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 5, to: 8 }, [linkA], linkA),
  false,
  'selection covering only one link does not block',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 5, to: 14 }, [linkA], linkA),
  false,
  'one link plus plain text does not block',
)
assert.equal(
  selectionBlocksLinkOpen(null, twoLinks, linkA),
  false,
  'no selection does not block',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 5, to: 14 }, twoLinks, null),
  false,
  'a non-link target is not blocked by a cross-link selection',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 6, to: 6 }, twoLinks, linkA),
  false,
  'a collapsed selection does not block',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 12, to: 16 }, [linkA, linkB], linkA),
  false,
  'a selection starting at the target end does not overlap the target',
)
assert.equal(
  selectionBlocksLinkOpen({ from: 8, to: 12 }, [linkA, linkB], linkA),
  false,
  'touching link boundaries do not count as covered links',
)

// --- dispatch (F-5/F-6/F-7) ------------------------------------------------------------

const openedTabs: string[] = []
const openedMail: string[] = []
const actions = {
  openNewTab: (url: string) => openedTabs.push(url),
  openMailto: (url: string) => openedMail.push(url),
}

assert.equal(openLinkAddress('  https://example.com/a  ', actions)?.protocol, 'https')
assert.equal(openLinkAddress('http://example.com', actions)?.protocol, 'http')
assert.equal(openLinkAddress('mailto:user@example.com?subject=hi', actions)?.protocol, 'mailto')
assert.equal(openLinkAddress('javascript:alert(1)', actions), null)
assert.equal(openLinkAddress('data:text/html,hi', actions), null)
assert.equal(openLinkAddress('file:///tmp/a', actions), null)
assert.equal(openLinkAddress('ftp://example.com', actions), null)
assert.equal(openLinkAddress('example.com', actions), null)
assert.equal(openLinkAddress('a@b.com', actions), null)
assert.equal(openLinkAddress('localhost:3000', actions), null)
assert.equal(openLinkAddress('/relative', actions), null)
assert.deepEqual(openedTabs, ['https://example.com/a', 'http://example.com'])
assert.deepEqual(openedMail, ['mailto:user@example.com?subject=hi'])
assert.equal(openedTabs.length + openedMail.length, 3, 'unsupported addresses dispatch nothing')

// --- title links stay a separate branch (PRD v2 F-3/F-6, AC-38) ------------------------
// `linkOpen` itself is unchanged: `#<slug>` is never an external address, while a full
// same-document URL is still a valid explicit HTTP(S) address (the editor intercepts it
// as a title target before reaching this whitelist). Title links never take the
// `example.com` / `a@b.com` / `localhost` routes.
assert.equal(resolveOpenableLinkAddress('#流程图'), null)
assert.equal(resolveOpenableLinkAddress('#bar'), null)
assert.deepEqual(resolveOpenableLinkAddress('  http://localhost:5173/wiki/pages/abc123#流程图  '), {
  value: 'http://localhost:5173/wiki/pages/abc123#流程图',
  protocol: 'http',
})
assert.deepEqual(resolveOpenableLinkAddress('https://example.com/article#section'), {
  value: 'https://example.com/article#section',
  protocol: 'https',
})

// --- v3.2 history preview / version diff title links (PRD D-11/5.5/AC-44) --------------
// The diff title-link gesture is a plain primary click with no modifier at all: on macOS
// even ⌘+click must not jump (and must never fall through to the native target=_blank).
assert.equal(isUnmodifiedPrimaryClick({ button: 0 }), true, 'unmodified primary click')
assert.equal(isUnmodifiedPrimaryClick({ button: 0, metaKey: true }), false, 'macOS Cmd+click is modified')
assert.equal(isUnmodifiedPrimaryClick({ button: 0, ctrlKey: true }), false, 'Ctrl+click is modified')
assert.equal(isUnmodifiedPrimaryClick({ button: 0, altKey: true }), false, 'Alt+click is modified')
assert.equal(isUnmodifiedPrimaryClick({ button: 0, shiftKey: true }), false, 'Shift+click is modified')
assert.equal(isUnmodifiedPrimaryClick({ button: 1 }), false, 'middle click is not primary')
assert.equal(isUnmodifiedPrimaryClick({ button: 2 }), false, 'right click is not primary')

const diffOptions = { allowPlatformModifier: false }
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), baseClick, diffOptions),
  true,
  'diff plain click opens on macOS',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, metaKey: true }, diffOptions),
  false,
  'diff Cmd+click never opens on macOS',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, ctrlKey: true }, diffOptions),
  false,
  'diff Ctrl+click never opens elsewhere',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, altKey: true }, diffOptions),
  false,
  'diff Alt+click never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'other' }), { ...baseClick, shiftKey: true }, diffOptions),
  false,
  'diff Shift+click never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, detail: 2 }, diffOptions),
  false,
  'diff second click of a double click never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ moved: true }), baseClick, diffOptions),
  false,
  'diff drag never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ leftLink: true }), baseClick, diffOptions),
  false,
  'diff press moved off the link never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ cancelled: true }), baseClick, diffOptions),
  false,
  'diff wheel/cancel never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, time: 1000 + LINK_LONG_PRESS_MS + 1 }, diffOptions),
  false,
  'diff long press never opens',
)
assert.equal(
  shouldOpenLinkOnClick(gesture(), { ...baseClick, time: 1000 + LINK_LONG_PRESS_MS }, diffOptions),
  true,
  'diff long-press threshold boundary',
)
assert.equal(
  shouldOpenLinkOnClick(gesture({ platform: 'mac' }), { ...baseClick, metaKey: true }),
  true,
  'editor still accepts the platform modifier click without the diff option',
)

// Live context: the same link resolves against the live article's current headings only.
const liveContext: TitleLinkContext = {
  origin: 'http://localhost:5173',
  pageKey: 'abc123',
  headingSlugs: new Set(['流程图']),
}
const renamedContext: TitleLinkContext = {
  origin: 'http://localhost:5173',
  pageKey: 'abc123',
  headingSlugs: new Set(['流程总览']),
}
assert.deepEqual(classifyLinkOpenTarget('#流程图', liveContext), { kind: 'title-hit', slug: '流程图' })
assert.deepEqual(classifyLinkOpenTarget('#流程图', renamedContext), { kind: 'title-miss' })
assert.deepEqual(
  classifyLinkOpenTarget('http://localhost:5173/wiki/pages/abc123#%E6%B5%81%E7%A8%8B%E5%9B%BE', liveContext),
  { kind: 'title-hit', slug: '流程图' },
  'same-document URL hits with the live title set',
)
assert.deepEqual(
  classifyLinkOpenTarget('http://localhost:5173/wiki/pages/abc123#%E6%B5%81%E7%A8%8B%E5%9B%BE', renamedContext),
  { kind: 'title-miss' },
  'same-document URL misses when only the snapshot had the heading',
)
assert.deepEqual(classifyLinkOpenTarget('#旧标题', liveContext), { kind: 'title-miss' })
assert.deepEqual(classifyLinkOpenTarget('#%E0%A4%A', liveContext), { kind: 'title-miss' }, 'malformed fragment')
assert.deepEqual(classifyLinkOpenTarget('#%20', liveContext), { kind: 'title-miss' }, 'a decoded space never matches a slug')
assert.deepEqual(
  classifyLinkOpenTarget('#%25E6%B5%81%E7%A8%8B%E5%9B%BE', liveContext),
  { kind: 'title-miss' },
  'undecodable fragment',
)
assert.deepEqual(classifyLinkOpenTarget('https://example.com/a', liveContext), {
  kind: 'http',
  value: 'https://example.com/a',
})
assert.deepEqual(classifyLinkOpenTarget('mailto:a@b.com?subject=x', liveContext), {
  kind: 'mailto',
  value: 'mailto:a@b.com?subject=x',
})
for (const blocked of [
  '/legacy', 'example.com', 'a@b.com', 'localhost:3000', 'javascript:alert(1)',
  'data:text/html,x', 'file:///tmp/a', 'ftp://example.com', '#', '# a', '  ',
]) {
  assert.deepEqual(classifyLinkOpenTarget(blocked, liveContext), { kind: 'blocked' }, `blocked: ${JSON.stringify(blocked)}`)
}
assert.deepEqual(
  classifyLinkOpenTarget('http://localhost:5173/wiki/pages/abc123?reveal=1#流程图', liveContext),
  { kind: 'http', value: 'http://localhost:5173/wiki/pages/abc123?reveal=1#流程图' },
  'same-document URL with a query is an ordinary external link',
)
assert.deepEqual(
  classifyLinkOpenTarget('http://localhost:5173/wiki/pages/other#流程图', liveContext),
  { kind: 'http', value: 'http://localhost:5173/wiki/pages/other#流程图' },
  'another article key stays an external link',
)

// --- modifier click selection preservation (PRD AC-5/AC-30, T11 D-2) -------------------
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac' }), { button: 0, metaKey: true }),
  true,
  'macOS Cmd+click keeps the previous selection',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'other' }), { button: 0, ctrlKey: true }),
  true,
  'non-macOS Ctrl+click keeps the previous selection',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac', crossLinkSelectionBlocked: true }), { button: 0, metaKey: true }),
  true,
  'a blocked cross-link modifier click still keeps the previous selection',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac' }), { button: 0 }),
  false,
  'a plain click never restores the previous selection',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac' }), { button: 0, ctrlKey: true }),
  false,
  'macOS Ctrl+click is a context menu, not a modifier open',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'other' }), { button: 0, metaKey: true }),
  false,
  'Windows/Linux Meta+click is not a modifier open',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac' }), { button: 0, metaKey: true, altKey: true }),
  false,
  'Alt+click never opens or restores',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac', moved: true }), { button: 0, metaKey: true }),
  false,
  'a modifier drag selects new text instead of restoring the old selection',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac', leftLink: true }), { button: 0, metaKey: true }),
  false,
  'leaving the link cancels restoration',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac', cancelled: true }), { button: 0, metaKey: true }),
  false,
  'a cancelled gesture never restores',
)
assert.equal(
  shouldPreserveLinkModifierSelection(gesture({ platform: 'mac', endedOnLink: false }), { button: 0, metaKey: true }),
  false,
  'releasing outside the link never restores',
)
assert.equal(shouldPreserveLinkModifierSelection(null, { button: 0, metaKey: true }), false, 'no gesture')
