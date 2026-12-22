/**
 * Unit tests for the article link editing rules (PRD article-link-edit F-1～F-14).
 *
 * Run with `node scripts/run-tests.mjs src/editor/linkEdit.test.ts` (or `npm run test:board`).
 */
import assert from 'node:assert/strict'
import { Schema, type Mark, type Node as PMNode } from '@tiptap/pm/model'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import { history, redo, undo } from '@tiptap/pm/history'
import {
  LINK_CONFLICT_MESSAGE,
  LINK_COPY_FAILURE_MESSAGE,
  LINK_COPY_SUCCESS_MESSAGE,
  LINK_INVALID_MESSAGE,
  LINK_PREVIEW_PREFIX,
  LINK_TITLE_CLICK_MISSING_MESSAGE,
  LINK_TITLE_NOT_FOUND_MESSAGE,
  canInsertAt,
  collectLinkRuns,
  deleteLinkTextTransaction,
  isLinkShortcutEvent,
  linkRangeAtPos,
  linkTargetStillMatches,
  normalizeLinkAddress,
  removeLinkTransaction,
  resolveLinkAddressFeedback,
  resolveLinkEntry,
  resolveLinkSubmissionAddress,
  selectionStillMatches,
  shouldPreserveExistingLinkAddress,
  summarizeLinkAddress,
  updateLinkTransaction,
  validateLinkAddress,
} from './linkEdit'
import type { TitleLinkContext } from './linkHeadings'

const linkSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
    text: { group: 'inline' },
    table: {
      group: 'block',
      content: 'tableRow+',
      tableRole: 'table',
      parseDOM: [{ tag: 'table' }],
      toDOM: () => ['table', ['tbody', 0]],
    },
    tableRow: {
      content: '(tableCell | tableHeader)*',
      tableRole: 'row',
      parseDOM: [{ tag: 'tr' }],
      toDOM: () => ['tr', 0],
    },
    tableCell: {
      content: 'block+',
      tableRole: 'cell',
      parseDOM: [{ tag: 'td' }],
      toDOM: () => ['td', 0],
    },
    tableHeader: {
      content: 'block+',
      tableRole: 'header_cell',
      parseDOM: [{ tag: 'th' }],
      toDOM: () => ['th', 0],
    },
  },
  marks: {
    link: {
      attrs: { href: { default: null }, target: { default: null } },
      parseDOM: [{ tag: 'a[href]' }],
      toDOM: (mark) => ['a', { href: mark.attrs.href }, 0],
    },
    bold: {
      parseDOM: [{ tag: 'strong' }],
      toDOM: () => ['strong', 0],
    },
    italic: {
      parseDOM: [{ tag: 'em' }],
      toDOM: () => ['em', 0],
    },
    strike: {
      parseDOM: [{ tag: 's' }],
      toDOM: () => ['s', 0],
    },
  },
})

const linkMark = (href: string): Mark => linkSchema.marks.link.create({ href })
const boldMark = (): Mark => linkSchema.marks.bold.create()
const italicMark = (): Mark => linkSchema.marks.italic.create()

function paragraph(...content: (string | ReturnType<typeof linkSchema.text>)[]): PMNode {
  return linkSchema.nodes.paragraph.create(null, content.map((item) =>
    typeof item === 'string' ? linkSchema.text(item) : item))
}

function doc(...blocks: PMNode[]): PMNode {
  return linkSchema.nodes.doc.create(null, blocks)
}

function stateFor(document: PMNode, from = 0, to = from): EditorState {
  const base = EditorState.create({ doc: document, plugins: [history()] })
  return base.apply(base.tr.setSelection(TextSelection.create(base.doc, from, to)))
}

function apply(state: EditorState, tr: Transaction): EditorState {
  return state.apply(tr)
}

function undoOnce(state: EditorState): EditorState {
  let next = state
  undo(state, (tr) => { next = state.apply(tr) })
  return next
}

function redoOnce(state: EditorState): EditorState {
  let next = state
  redo(state, (tr) => { next = state.apply(tr) })
  return next
}

// --- address validation and normalization (F-6 / AC-10～AC-12 / AC-33～AC-37) ---------

const validAddresses: Array<[string, string, string]> = [
  ['https://example.com', 'https://example.com', 'https://example.com'],
  ['http://example.com/a?b=1#c', 'http://example.com/a?b=1#c', 'http://example.com/a?b=1#c'],
  ['  HTTP://Example.COM  ', 'HTTP://Example.COM', 'HTTP://Example.COM'],
  ['  HTTPS://Example.COM/A?x=1#H  ', 'HTTPS://Example.COM/A?x=1#H', 'HTTPS://Example.COM/A?x=1#H'],
  ['https://sub.example.org/path', 'https://sub.example.org/path', 'https://sub.example.org/path'],
  ['http://intranet', 'http://intranet', 'http://intranet'],
  ['http://localhost:3000/a', 'http://localhost:3000/a', 'http://localhost:3000/a'],
  ['https://127.0.0.1', 'https://127.0.0.1', 'https://127.0.0.1'],
  ['mailto:user@example.com', 'mailto:user@example.com', 'mailto:user@example.com'],
  ['MAILTO:User@Example.COM?subject=Hi', 'MAILTO:User@Example.COM?subject=Hi', 'MAILTO:User@Example.COM?subject=Hi'],
  ['  A@B.COM  ', 'A@B.COM', 'mailto:A@B.COM'],
  ['example.com', 'example.com', 'http://example.com'],
  ['  www.example.com  ', 'www.example.com', 'http://www.example.com'],
  ['example.com/a', 'example.com/a', 'http://example.com/a'],
  ['example.com:3000/a', 'example.com:3000/a', 'http://example.com:3000/a'],
  ['www.example.com:1?x=1#h', 'www.example.com:1?x=1#h', 'http://www.example.com:1?x=1#h'],
  ['www.example.com:65535', 'www.example.com:65535', 'http://www.example.com:65535'],
  ['LOCALHOST', 'LOCALHOST', 'http://LOCALHOST'],
  ['localhost:3000', 'localhost:3000', 'http://localhost:3000'],
  ['localhost:65535/a', 'localhost:65535/a', 'http://localhost:65535/a'],
]
for (const [raw, trimmed, normalized] of validAddresses) {
  const result = validateLinkAddress(raw)
  assert.equal(result.valid, true, `valid link: ${raw}`)
  assert.equal(result.value, trimmed, `validation trims but does not rewrite: ${raw}`)
  assert.equal(result.error, null)
  assert.equal(normalizeLinkAddress(raw), normalized, `normalized link: ${raw}`)
}

const invalidAddresses = [
  '',
  '   ',
  '\t\n',
  'abc',
  'https://',
  'http://',
  'https:example.com',
  'http:/example.com',
  'http://example.com/a b',
  'https://exa\tmple.com',
  'mailto:',
  'mailto:not-an-email',
  'mailto:a@b',
  'mailto:a@b..com',
  'mailto:a@b.com.',
  'mailto:a@-b.com',
  'mailto:user@example.com?subject=a b',
  'a@b',
  '@b.com',
  'a@',
  'a@b..com',
  'a@b.com.',
  'a@-b.com',
  'a@b-.com',
  'a@@b.com',
  'example.com.',
  'a..b.com',
  '-a.com',
  'example-.com',
  'example.c',
  'example.com:0',
  'example.com:65536',
  'example.com:abc',
  'example.com:',
  '127.0.0.1',
  '127.0.0.1:3000',
  'localhost:0',
  'localhost:65536',
  'localhost:abc',
  '/foo',
  './foo',
  '//example.com',
  '#',
  '# a',
  '#%E0%A4%A',
  '#%',
  'javascript:alert(1)',
  'JavaScript:alert(1)',
  'data:text/html,x',
  'vbscript:msgbox(1)',
  'file:///tmp/a',
  'blob:https://example.com/id',
  'ftp://example.com',
  'sftp://example.com',
  'ftps://example.com',
  'nfs://example.com',
  'vscode://example.com',
  'svn://example.com',
  'git://example.com',
  'tel:+123',
] as const
for (const href of invalidAddresses) {
  const result = validateLinkAddress(href)
  assert.equal(result.valid, false, `invalid link: ${JSON.stringify(href)}`)
  assert.equal(result.value, href.trim(), `invalid result keeps trimmed input: ${JSON.stringify(href)}`)
  assert.equal(result.error, LINK_INVALID_MESSAGE)
  assert.equal(normalizeLinkAddress(href), null, `invalid link is never normalized: ${JSON.stringify(href)}`)
}

assert.deepEqual(validateLinkAddress('  https://example.org  '), {
  value: 'https://example.org',
  valid: true,
  error: null,
})
assert.equal(validateLinkAddress('example.com').value, 'example.com', 'validation does not add http://')
assert.equal(validateLinkAddress('a@b.com').value, 'a@b.com', 'validation does not add mailto:')

assert.equal(shouldPreserveExistingLinkAddress('edit', false, 'example.com'), true)
assert.equal(shouldPreserveExistingLinkAddress('edit', false, '/legacy'), true)
assert.equal(shouldPreserveExistingLinkAddress('edit', true, 'example.com'), false)
assert.equal(shouldPreserveExistingLinkAddress('edit', false, ''), false)
assert.equal(shouldPreserveExistingLinkAddress('edit', false, '   '), false)
assert.equal(shouldPreserveExistingLinkAddress('edit', false, null), false)
assert.equal(shouldPreserveExistingLinkAddress('create', false, 'example.com'), false)

assert.equal(resolveLinkSubmissionAddress({
  mode: 'create',
  addressDirty: false,
  originalHref: null,
  rawHref: 'example.com',
}), 'http://example.com')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'create',
  addressDirty: false,
  originalHref: null,
  rawHref: 'A@B.COM',
}), 'mailto:A@B.COM')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'create',
  addressDirty: false,
  originalHref: null,
  rawHref: ' HTTPS://Example.COM/A ',
}), 'HTTPS://Example.COM/A')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: false,
  originalHref: 'example.com',
  rawHref: 'example.com',
}), 'example.com', 'AC-37: untouched existing address is preserved verbatim')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: false,
  originalHref: '/legacy',
  rawHref: '/legacy',
}), '/legacy', 'AC-37: invalid historical address survives a text-only edit')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: false,
  originalHref: 'ftp://legacy.example/file',
  rawHref: 'ftp://legacy.example/file',
}), 'ftp://legacy.example/file')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: false,
  originalHref: '',
  rawHref: '',
}), null, 'empty historical address is not preserved')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: true,
  originalHref: '/legacy',
  rawHref: '/legacy',
}), null, 'editing the address forces validation')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: true,
  originalHref: '/legacy',
  rawHref: 'example.com',
}), 'http://example.com')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: true,
  originalHref: 'example.com',
  rawHref: 'example.com',
}), 'http://example.com', 'AC-36: edited address uses the creation normalization rules')

assert.equal(summarizeLinkAddress('https://example.com/very/long/path', 20), 'https://example.com…')
assert.equal(summarizeLinkAddress('https://example.com'), 'https://example.com')
assert.equal(isLinkShortcutEvent({ key: 'k', ctrlKey: true }), true)
assert.equal(isLinkShortcutEvent({ key: 'K', metaKey: true }), true)
assert.equal(isLinkShortcutEvent({ key: 'k', ctrlKey: true, metaKey: true }), true)
assert.equal(isLinkShortcutEvent({ key: 'k' }), false)
assert.equal(isLinkShortcutEvent({ key: 'k', ctrlKey: true, shiftKey: true }), false)
assert.equal(isLinkShortcutEvent({ key: 'k', ctrlKey: true, altKey: true }), false)
assert.equal(isLinkShortcutEvent({ key: 'j', ctrlKey: true }), false)

// --- link range parsing (F-7/F-8/F-10) -----------------------------------------------

const inlineDoc = doc(paragraph(
  '前文 ',
  linkSchema.text('示例', [linkMark('https://example.com')]),
  ' 后文',
))
const [inlineRun] = collectLinkRuns(inlineDoc)
assert.deepEqual(inlineRun, {
  from: 4,
  to: 6,
  href: 'https://example.com',
  text: '示例',
})

const caret = resolveLinkEntry(inlineDoc, { from: 5, to: 5 }, true)
assert.equal(caret.mode, 'edit')
assert.equal(caret.text, '示例')
assert.equal(caret.href, 'https://example.com')
assert.equal(caret.canRemove, true)
assert.equal(caret.canDelete, true)
assert.deepEqual(caret.target, { from: 4, to: 6, text: '示例', href: 'https://example.com' })

const partialSelection = resolveLinkEntry(inlineDoc, { from: 4, to: 5 }, false)
assert.equal(partialSelection.mode, 'edit')
assert.equal(partialSelection.target?.text, '示例')
assert.equal(partialSelection.canDelete, true)

const plainSelection = resolveLinkEntry(inlineDoc, { from: 1, to: 3 }, false)
assert.equal(plainSelection.mode, 'create')
assert.equal(plainSelection.text, '前文')
assert.equal(plainSelection.href, '')
assert.equal(plainSelection.canRemove, false)
assert.equal(plainSelection.canDelete, false)

const emptyCaret = resolveLinkEntry(doc(paragraph('abc')), { from: 2, to: 2 }, true)
assert.equal(emptyCaret.mode, 'create')
assert.equal(emptyCaret.text, '')
assert.equal(emptyCaret.canDelete, false)

const multiDoc = doc(paragraph(
  linkSchema.text('甲', [linkMark('https://a.example')]),
  linkSchema.text('乙', [linkMark('https://b.example')]),
))
const multi = resolveLinkEntry(multiDoc, { from: 1, to: 3 }, false)
assert.equal(multi.mode, 'create')
assert.equal(multi.text, '甲乙')
assert.equal(multi.canRemove, false)
assert.equal(multi.canDelete, false)
const multiState = stateFor(multiDoc, 1, 3)
const unified = apply(multiState, updateLinkTransaction(multiState, {
  mode: 'create',
  range: { from: 1, to: 3 },
  originalTarget: null,
  originalSelectionText: '甲乙',
  selectionWasEmpty: false,
  text: '甲乙',
  href: 'https://unified.example',
})!)
assert.deepEqual(collectLinkRuns(unified.doc), [{
  from: 1,
  to: 3,
  href: 'https://unified.example',
  text: '甲乙',
}], 'multi-link selection is unified into one link')

assert.deepEqual(linkRangeAtPos(inlineDoc, 6), { from: 4, to: 6 }, 'caret at link end stays on link')
assert.equal(linkRangeAtPos(inlineDoc, 1), null)
assert.equal(canInsertAt(inlineDoc, 1), true)
assert.equal(canInsertAt(inlineDoc, 0), false)

const cellTable = linkSchema.nodes.table.create(null, [
  linkSchema.nodes.tableRow.create(null, [
    linkSchema.nodes.tableCell.create(null, [
      paragraph(
        linkSchema.text('示例', [linkMark('https://example.com')]),
        '说明',
      ),
    ]),
    linkSchema.nodes.tableCell.create(null, [paragraph('其他')]),
  ]),
  linkSchema.nodes.tableRow.create(null, [
    linkSchema.nodes.tableCell.create(null, [paragraph('A')]),
    linkSchema.nodes.tableCell.create(null, [paragraph('B')]),
  ]),
])
const cellDoc = doc(cellTable)
const cellRun = collectLinkRuns(cellDoc)[0]
assert.equal(cellRun.text, '示例')
const cellEntry = resolveLinkEntry(cellDoc, { from: cellRun.from + 1, to: cellRun.from + 1 }, true)
assert.equal(cellEntry.mode, 'edit')
assert.equal(cellEntry.target?.href, 'https://example.com')

// --- edit text / address (F-3/F-4/AC-4～AC-7) ----------------------------------------

const boldLinkDoc = doc(paragraph(
  '前文 ',
  linkSchema.text('示例', [boldMark(), linkMark('https://example.com')]),
  ' 后文',
))
const boldEntry = resolveLinkEntry(boldLinkDoc, { from: 4, to: 6 }, false)
assert.equal(boldEntry.text, '示例')
let state = stateFor(boldLinkDoc, 4, 6)
const editTextTr = updateLinkTransaction(state, {
  mode: 'edit',
  range: boldEntry.target!,
  originalTarget: boldEntry.target,
  originalSelectionText: boldEntry.selectionText,
  selectionWasEmpty: false,
  text: '示例二',
  href: 'https://example.com',
})
assert.ok(editTextTr)
state = apply(state, editTextTr!)
assert.equal(state.doc.textContent, '前文 示例二 后文')
const editedRun = collectLinkRuns(state.doc)[0]
assert.deepEqual(editedRun, {
  from: 4,
  to: 7,
  href: 'https://example.com',
  text: '示例二',
})
const editedTextNode = state.doc.nodeAt(4)!
assert.ok(editedTextNode.marks.some((mark) => mark.type.name === 'bold'), 'AC-7: bold preserved')
assert.equal(state.selection.from, 7, 'caret lands at the end of the new text')
const spaced = apply(stateFor(boldLinkDoc, 4, 6), updateLinkTransaction(stateFor(boldLinkDoc, 4, 6), {
  mode: 'edit',
  range: { from: 4, to: 6 },
  originalTarget: { from: 4, to: 6, text: '示例', href: 'https://example.com' },
  originalSelectionText: '',
  selectionWasEmpty: false,
  text: ' 示例 ',
  href: 'https://example.com',
})!)
assert.equal(spaced.doc.textContent, '前文  示例  后文', 'spaces in link text are preserved')

const editHrefTr = updateLinkTransaction(state, {
  mode: 'edit',
  range: { from: 4, to: 7 },
  originalTarget: { from: 4, to: 7, text: '示例二', href: 'https://example.com' },
  originalSelectionText: '',
  selectionWasEmpty: false,
  text: '示例二',
  href: 'https://example.org/new',
})
state = apply(state, editHrefTr!)
assert.equal(collectLinkRuns(state.doc)[0].href, 'https://example.org/new')
assert.equal(state.doc.textContent, '前文 示例二 后文')

const editBothTr = updateLinkTransaction(state, {
  mode: 'edit',
  range: { from: 4, to: 7 },
  originalTarget: { from: 4, to: 7, text: '示例二', href: 'https://example.org/new' },
  originalSelectionText: '',
  selectionWasEmpty: false,
  text: '新文字',
  href: 'https://example.org',
})
state = apply(state, editBothTr!)
assert.equal(state.doc.textContent, '前文 新文字 后文')
assert.deepEqual(collectLinkRuns(state.doc)[0], {
  from: 4,
  to: 7,
  href: 'https://example.org',
  text: '新文字',
})

const legacyLinkDoc = doc(paragraph(
  '前文 ',
  linkSchema.text('示例', [linkMark('/legacy')]),
  ' 后文',
))
const legacyEntry = resolveLinkEntry(legacyLinkDoc, { from: 4, to: 6 }, false)
const legacyHref = resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: false,
  originalHref: legacyEntry.target?.href ?? null,
  rawHref: legacyEntry.href,
})
assert.equal(legacyHref, '/legacy')
const legacyState = stateFor(legacyLinkDoc, 4, 6)
const legacyUpdated = apply(legacyState, updateLinkTransaction(legacyState, {
  mode: 'edit',
  range: legacyEntry.target!,
  originalTarget: legacyEntry.target,
  originalSelectionText: legacyEntry.selectionText,
  selectionWasEmpty: false,
  text: '新示例',
  href: legacyHref!,
})!)
assert.deepEqual(collectLinkRuns(legacyUpdated.doc)[0], {
  from: 4,
  to: 7,
  href: '/legacy',
  text: '新示例',
}, 'AC-37: text-only edit preserves the historical href without normalization')

// Empty (or whitespace-only) link text falls back to the submitted address (F-2).
const fallback = updateLinkTransaction(state, {
  mode: 'edit',
  range: { from: 4, to: 7 },
  originalTarget: { from: 4, to: 7, text: '新文字', href: 'https://example.org' },
  originalSelectionText: '',
  selectionWasEmpty: false,
  text: '   ',
  href: 'https://fallback.example',
})
assert.equal(apply(state, fallback!).doc.textContent, '前文 https://fallback.example 后文')

// --- create / stored mark (F-9/AC-15～AC-17) -----------------------------------------

const plainDoc = doc(paragraph('前文 后文'))
const plainState = stateFor(plainDoc, 4, 4)
const createTr = updateLinkTransaction(plainState, {
  mode: 'create',
  range: { from: 4, to: 4 },
  originalTarget: null,
  originalSelectionText: '',
  selectionWasEmpty: true,
  text: '官网',
  href: 'https://example.com',
})
const createdState = apply(plainState, createTr!)
assert.equal(createdState.doc.textContent, '前文 官网后文')
assert.deepEqual(collectLinkRuns(createdState.doc)[0], {
  from: 4,
  to: 6,
  href: 'https://example.com',
  text: '官网',
})
assert.equal(createdState.selection.from, 6)

const storedTr = updateLinkTransaction(plainState, {
  mode: 'create',
  range: { from: 4, to: 4 },
  originalTarget: null,
  originalSelectionText: '',
  selectionWasEmpty: true,
  text: '',
  href: 'https://example.com',
})
assert.notEqual(storedTr!.docChanged, true, 'AC-17: empty text does not insert content')
const storedState = apply(plainState, storedTr!)
assert.equal(storedState.doc.textContent, '前文 后文')
assert.ok((storedState.storedMarks ?? []).some((mark) => mark.type.name === 'link'))
const typedDoc = storedState.apply(
  storedState.tr.insert(4, linkSchema.text('abc', storedState.storedMarks ?? [])),
)
assert.deepEqual(collectLinkRuns(typedDoc.doc)[0], {
  from: 4,
  to: 7,
  href: 'https://example.com',
  text: 'abc',
})

const selectedDoc = doc(paragraph(
  '前文 ',
  linkSchema.text('示例', [boldMark()]),
  ' 后文',
))
const selectedState = stateFor(selectedDoc, 4, 6)
const selectedTr = updateLinkTransaction(selectedState, {
  mode: 'create',
  range: { from: 4, to: 6 },
  originalTarget: null,
  originalSelectionText: '示例',
  selectionWasEmpty: false,
  text: '示例',
  href: 'https://example.com',
})
const selectedLinked = apply(selectedState, selectedTr!)
assert.equal(selectedLinked.doc.textContent, '前文 示例 后文')
assert.ok(selectedLinked.doc.nodeAt(4)!.marks.some((mark) => mark.type.name === 'bold'))
assert.equal(collectLinkRuns(selectedLinked.doc)[0].href, 'https://example.com')

// --- remove link / delete text (F-5/F-14/AC-8/AC-9/AC-24～AC-28) ----------------------

const formattedLinkDoc = doc(paragraph(
  '前文 ',
  linkSchema.text('示例', [boldMark(), italicMark(), linkMark('https://example.com')]),
  ' 后文',
))
let linkState = stateFor(formattedLinkDoc, 4, 6)
const removed = apply(linkState, removeLinkTransaction(linkState, { from: 4, to: 6 })!)
assert.equal(removed.doc.textContent, '前文 示例 后文')
assert.equal(collectLinkRuns(removed.doc).length, 0)
const removedNode = removed.doc.nodeAt(4)!
assert.ok(removedNode.marks.some((mark) => mark.type.name === 'bold'))
assert.ok(removedNode.marks.some((mark) => mark.type.name === 'italic'))
assert.equal(removed.selection.from, 6)
assert.equal(undoOnce(removed).doc.eq(formattedLinkDoc), true, 'undo restores the link')
assert.equal(redoOnce(undoOnce(removed)).doc.eq(removed.doc), true, 'redo removes it again')

const deleted = apply(linkState, deleteLinkTextTransaction(linkState, { from: 4, to: 6 })!)
assert.equal(deleted.doc.textContent, '前文  后文')
assert.equal(collectLinkRuns(deleted.doc).length, 0)
assert.equal(deleted.selection.from, 4)
assert.equal(undoOnce(deleted).doc.eq(formattedLinkDoc), true, 'AC-27: undo restores text + link')
assert.equal(redoOnce(undoOnce(deleted)).doc.eq(deleted.doc), true, 'AC-27: redo deletes again')

// One more edit after another action stays a separate undo step.
const deletedUndo = undoOnce(deleted)
const afterEdit = apply(deletedUndo, updateLinkTransaction(deletedUndo, {
  mode: 'edit',
  range: { from: 4, to: 6 },
  originalTarget: { from: 4, to: 6, text: '示例', href: 'https://example.com' },
  originalSelectionText: '',
  selectionWasEmpty: false,
  text: '改',
  href: 'https://example.com',
})!)
assert.equal(undoOnce(afterEdit).doc.eq(deletedUndo.doc), true)

// A link edit right after typing is still a separate undo step (closeHistory).
let typedState = stateFor(doc(paragraph('前文 后文')), 3)
typedState = typedState.apply(typedState.tr.insertText('！', 3))
const typedLinkState = apply(typedState, updateLinkTransaction(typedState, {
  mode: 'create',
  range: { from: 4, to: 4 },
  originalTarget: null,
  originalSelectionText: '',
  selectionWasEmpty: true,
  text: '官网',
  href: 'https://example.com',
})!)
assert.equal(typedLinkState.doc.textContent, '前文！官网 后文')
assert.equal(undoOnce(typedLinkState).doc.textContent, '前文！ 后文', 'undo reverts only the link edit')

// Delete inside a table cell keeps the 2x2 structure and the rest of the cell.
const cellState = stateFor(cellDoc, cellRun.from, cellRun.to)
const cellDeleted = apply(cellState, deleteLinkTextTransaction(cellState, cellRun)!)
assert.equal(cellDeleted.doc.textContent, '说明其他AB')
assert.equal(cellDeleted.doc.firstChild!.childCount, 2, 'rows unchanged')
assert.equal(cellDeleted.doc.firstChild!.firstChild!.childCount, 2, 'columns unchanged')
assert.equal(undoOnce(cellDeleted).doc.eq(cellDoc), true, 'AC-28: undo restores the cell link')

// AC-32: Ctrl/⌘+K in an empty table cell inserts only inside that cell.
const emptyCellTable = linkSchema.nodes.table.create(null, [
  linkSchema.nodes.tableRow.create(null, [
    linkSchema.nodes.tableCell.create(null, [paragraph('左上')]),
    linkSchema.nodes.tableCell.create(null, [paragraph()]),
  ]),
  linkSchema.nodes.tableRow.create(null, [
    linkSchema.nodes.tableCell.create(null, [paragraph('左下')]),
    linkSchema.nodes.tableCell.create(null, [paragraph('右下')]),
  ]),
])
const emptyCellDoc = doc(emptyCellTable)
let emptyCellPos = -1
emptyCellDoc.descendants((node, pos) => {
  if (emptyCellPos < 0 && node.type.name === 'paragraph' && node.content.size === 0) {
    emptyCellPos = pos + 1
  }
})
assert.ok(emptyCellPos > 0)
const emptyCellState = stateFor(emptyCellDoc, emptyCellPos, emptyCellPos)
const emptyCellEntry = resolveLinkEntry(emptyCellDoc, { from: emptyCellPos, to: emptyCellPos }, true)
assert.equal(emptyCellEntry.mode, 'create')
assert.equal(emptyCellEntry.canRemove, false)
assert.equal(emptyCellEntry.canDelete, false)
const emptyCellLinked = apply(emptyCellState, updateLinkTransaction(emptyCellState, {
  mode: 'create',
  range: { from: emptyCellPos, to: emptyCellPos },
  originalTarget: null,
  originalSelectionText: '',
  selectionWasEmpty: true,
  text: '链接',
  href: 'https://example.com',
})!)
assert.equal(emptyCellLinked.doc.textContent, '左上链接左下右下')
assert.deepEqual(collectLinkRuns(emptyCellLinked.doc), [{
  from: emptyCellPos,
  to: emptyCellPos + 2,
  href: 'https://example.com',
  text: '链接',
}])
assert.equal(emptyCellLinked.doc.firstChild!.childCount, 2, 'AC-32: rows unchanged')
assert.equal(emptyCellLinked.doc.firstChild!.firstChild!.childCount, 2, 'AC-32: columns unchanged')

// --- collaboration conflict checks (F-12/AC-21/AC-30) --------------------------------

const originalTarget = { from: 4, to: 6, text: '示例', href: 'https://example.com' }
assert.equal(linkTargetStillMatches(formattedLinkDoc, { from: 4, to: 6 }, originalTarget), true)
const changedText = apply(linkState, linkState.tr.insertText('新', 4))
assert.equal(linkTargetStillMatches(changedText.doc, { from: 4, to: 7 }, originalTarget), false)
const deletedText = apply(linkState, linkState.tr.delete(4, 6))
assert.equal(linkTargetStillMatches(deletedText.doc, { from: 4, to: 4 }, originalTarget), false)
const changedHref = apply(linkState, linkState.tr.addMark(4, 6, linkMark('https://changed.example')))
assert.equal(linkTargetStillMatches(changedHref.doc, { from: 4, to: 6 }, originalTarget), false)
assert.equal(selectionStillMatches(formattedLinkDoc, { from: 1, to: 3 }, '前文'), true)
assert.equal(selectionStillMatches(formattedLinkDoc, { from: 1, to: 3 }, '其他'), false)

// Mapping an insertion before the target keeps the target valid.
const insertTr = linkState.tr.insertText('前置', 1)
const insertedBefore = apply(linkState, insertTr)
const mapped = insertTr.mapping.map(4, 1)
assert.equal(linkTargetStillMatches(insertedBefore.doc, { from: mapped, to: mapped + 2 }, originalTarget), true)

assert.match(LINK_CONFLICT_MESSAGE, /链接所在内容已被修改/)

// --- PRD v2 messages, title targets, feedback and preview (AC-6～AC-9, AC-15～AC-18) ---

assert.equal(
  LINK_INVALID_MESSAGE,
  '请输入有效的链接（支持域名、邮箱、#标题，或 http://、https://、mailto: 地址）',
)
assert.equal(LINK_TITLE_NOT_FOUND_MESSAGE, '当前文档中未找到该标题')
assert.equal(LINK_PREVIEW_PREFIX, '将保存为 ')
assert.equal(LINK_TITLE_CLICK_MISSING_MESSAGE, '未找到该标题')
assert.equal(LINK_COPY_SUCCESS_MESSAGE, '链接已复制')
assert.equal(LINK_COPY_FAILURE_MESSAGE, '复制失败，请检查浏览器剪贴板权限')

const titleContext: TitleLinkContext = {
  origin: 'http://localhost:5173',
  pageKey: 'abc123',
  headingSlugs: new Set([
    '流程图',
    '流程图-2',
    '流程图-2-2',
    'flow-chart',
    '发生的发',
    'bar',
  ]),
}
const titleKey = 'abc123'

// Form A: `#<slug>` matched case-sensitively after a single percent-decoding.
for (const [raw, saved] of [
  ['#流程图', '#流程图'],
  ['  #%E6%B5%81%E7%A8%8B%E5%9B%BE  ', '#流程图'],
  ['#%66low-chart', '#flow-chart'],
  ['#流程图-2', '#流程图-2'],
  ['#流程图-2-2', '#流程图-2-2'],
  ['#flow-chart', '#flow-chart'],
  ['#bar', '#bar'],
  ['#发生的发', '#发生的发'],
] as const) {
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, true, `title target is valid: ${raw}`)
  assert.equal(result.error, null)
  assert.equal(result.value, raw.trim(), 'validation preserves trimmed input')
  assert.equal(normalizeLinkAddress(raw, titleContext), saved, `canonical saved value: ${raw}`)
}
assert.equal(
  normalizeLinkAddress('#%E6%B5%81%E7%A8%8B%E5%9B%BE', titleContext),
  '#流程图',
  'encoded slug saves as the canonical unencoded #<slug>',
)

for (const [raw, expected] of [
  ['#不存在', LINK_TITLE_NOT_FOUND_MESSAGE],
  ['#bar', LINK_TITLE_NOT_FOUND_MESSAGE], // no context: no live heading slugs at all
  ['#%E4%B8%8D%E5%AD%98%E5%9C%A8', LINK_TITLE_NOT_FOUND_MESSAGE],
  ['#Flow-Chart', LINK_TITLE_NOT_FOUND_MESSAGE], // slugs are case-sensitive
  ['#%25E6%B5%81%E7%A8%8B%E5%9B%BE', LINK_TITLE_NOT_FOUND_MESSAGE], // decoded only once
  ['#%20', LINK_TITLE_NOT_FOUND_MESSAGE], // decoded whitespace cannot match a slug
] as const) {
  const context = raw === '#bar' ? undefined : titleContext
  const result = validateLinkAddress(raw, context)
  assert.equal(result.valid, false, `title miss is invalid: ${raw}`)
  assert.equal(result.error, expected, `title-not-found message: ${raw}`)
  assert.equal(normalizeLinkAddress(raw, context), null)
}

for (const raw of ['#', '# a', '#%E0%A4%A', '#%', '  #   ']) {
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, false, `general invalid title-like input: ${raw}`)
  assert.equal(result.error, LINK_INVALID_MESSAGE, `general invalid message: ${raw}`)
  assert.equal(normalizeLinkAddress(raw, titleContext), null)
}

// Form B: same-document canonical URL + `#<slug>` (PRD 5.1 / AC-6).
const sameDocumentHits = [
  `http://localhost:5173/wiki/pages/${titleKey}#发生的发`,
  `http://localhost:5173/wiki/pages/${titleKey}/other-slug#发生的发`,
  `http://localhost:5173/wiki/pages/${titleKey}/发生的发/#%E5%8F%91%E7%94%9F%E7%9A%84%E5%8F%91`,
  `HTTP://LOCALHOST:5173/wiki/pages/${titleKey}#%E5%8F%91%E7%94%9F%E7%9A%84%E5%8F%91`,
  `http://localhost:5173/wiki/pages/${titleKey}/#发生的发`,
]
for (const raw of sameDocumentHits) {
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, true, `same-document URL valid: ${raw}`)
  assert.equal(result.error, null)
  assert.equal(result.value, raw.trim())
  assert.equal(normalizeLinkAddress(raw, titleContext), '#发生的发', `saved as #<slug>: ${raw}`)
}
{
  const raw = `  http://localhost:5173/wiki/pages/${titleKey}#发生%20的发  `
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, false)
  assert.equal(result.error, LINK_TITLE_NOT_FOUND_MESSAGE, 'decoded whitespace misses a heading')
}
for (const raw of [
  `http://localhost:5173/wiki/pages/${titleKey}#不存在`,
  `http://localhost:5173/wiki/pages/${titleKey}/old-title#%E4%B8%8D%E5%AD%98%E5%9C%A8`,
  `http://localhost:5173/wiki/pages/${titleKey}#%25E6%B5%81%E7%A8%8B%E5%9B%BE`,
  `HTTP://LOCALHOST:5173/wiki/pages/${titleKey}#Flow-Chart`,
]) {
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, false, `same-document title miss: ${raw}`)
  assert.equal(result.error, LINK_TITLE_NOT_FOUND_MESSAGE)
  assert.equal(normalizeLinkAddress(raw, titleContext), null)
}
for (const raw of [
  `http://localhost:5173/wiki/pages/${titleKey}#%E0%A4%A`,
  `http://localhost:5173/wiki/pages/${titleKey}/slug#%`,
]) {
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, false, `undecodable title fragment: ${raw}`)
  assert.equal(result.error, LINK_INVALID_MESSAGE)
  assert.equal(normalizeLinkAddress(raw, titleContext), null)
}

// Default ports normalize through URL.origin just like window.location.origin.
assert.equal(
  normalizeLinkAddress('http://localhost:80/wiki/pages/abc123#流程图', {
    origin: 'http://localhost',
    pageKey: 'abc123',
    headingSlugs: titleContext.headingSlugs,
  }),
  '#流程图',
)

// AC-9: these same-origin / cross-page HTTP(S) URLs are NOT title targets; they stay
// ordinary external links: valid, saved trimmed verbatim, no preview, no title check.
const ordinaryHttpUrls = [
  `http://localhost:5173/wiki/pages/${titleKey}?reveal=1#流程图`,
  `http://localhost:5173/wiki/pages/${titleKey}?#流程图`,
  'http://localhost:5173/wiki/spaces/4#流程图',
  `http://localhost:5173/pages/${titleKey}#流程图`,
  `http://localhost:5173/wiki/pages/${titleKey}/slug/extra#流程图`,
  `http://localhost:5173/wiki/pages/${titleKey}`,
  `http://localhost:5999/wiki/pages/${titleKey}#流程图`,
  `https://localhost:5173/wiki/pages/${titleKey}#流程图`,
  'http://localhost:5173/wiki/pages/other-key#流程图',
  'http://localhost:5173/wiki/pages/ABC123#流程图',
  `http://u:p@localhost:5173/wiki/pages/${titleKey}#流程图`,
  `http://localhost:5173/wiki/pages/${titleKey}//#流程图`,
  `http://localhost:5173/wiki/pages/${titleKey}/#`,
  `http://localhost/wiki/pages/${titleKey}#流程图`,
  `http://localhost:5173/wiki/pages/${titleKey}?x=1`,
  `http://localhost:5173/wiki/pages/${titleKey}#`,
]
for (const raw of ordinaryHttpUrls) {
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, true, `ordinary address remains valid: ${raw}`)
  assert.equal(result.error, null)
  assert.equal(result.value, raw.trim())
  assert.equal(normalizeLinkAddress(raw, titleContext), raw.trim(), `saved verbatim: ${raw}`)
  assert.equal(resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: false,
    originalHref: null,
    rawHref: raw,
    titleContext,
  }).preview, null, `no preview for explicit HTTP(S): ${raw}`)
}

// Bare hosts/localhost never become same-document title targets even with matching path
// and `#slug`; they stay ordinary inputs that receive `http://` on submission.
assert.equal(
  normalizeLinkAddress('example.com#流程图', titleContext),
  'http://example.com#流程图',
)
assert.equal(
  normalizeLinkAddress(`localhost:5173/wiki/pages/${titleKey}#流程图`, titleContext),
  `http://localhost:5173/wiki/pages/${titleKey}#流程图`,
)

// Existing v4 baseline rules must not regress when the title context is present.
assert.equal(normalizeLinkAddress('example.com', titleContext), 'http://example.com')
assert.equal(normalizeLinkAddress('www.example.com/a?b=1#part', titleContext), 'http://www.example.com/a?b=1#part')
assert.equal(normalizeLinkAddress('localhost', titleContext), 'http://localhost')
assert.equal(normalizeLinkAddress('LOCALHOST', titleContext), 'http://LOCALHOST')
assert.equal(normalizeLinkAddress('localhost:3000/a', titleContext), 'http://localhost:3000/a')
assert.equal(normalizeLinkAddress('example.com:65535', titleContext), 'http://example.com:65535')
assert.equal(normalizeLinkAddress('A@B.COM', titleContext), 'mailto:A@B.COM')
assert.equal(normalizeLinkAddress('  MAILTO:A@B.COM  ', titleContext), 'MAILTO:A@B.COM')
assert.equal(normalizeLinkAddress('  HTTPS://Example.COM/A?x=1#H  ', titleContext), 'HTTPS://Example.COM/A?x=1#H')
assert.equal(normalizeLinkAddress('  HTTP://Example.com  ', titleContext), 'HTTP://Example.com')
for (const raw of ['abc', '/foo', './foo', '//example.com', '127.0.0.1', '127.0.0.1:3000',
  'javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,x', 'vbscript:msgbox(1)',
  'file:///tmp/a', 'blob:https://example.com/id', 'ftp://example.com', 'sftp://example.com',
  'ftps://example.com', 'nfs://example.com', 'vscode://example.com', 'svn://example.com',
  'git://example.com', 'tel:+123']) {
  const result = validateLinkAddress(raw, titleContext)
  assert.equal(result.valid, false, `v4 rejection preserved: ${raw}`)
  assert.equal(result.error, LINK_INVALID_MESSAGE)
  assert.equal(normalizeLinkAddress(raw, titleContext), null)
}

// Feedback (PRD 5.2): non-error preview appears only when the saved value differs from
// the trimmed input, and never alongside an error.
{
  const createBare = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: false,
    originalHref: null,
    rawHref: 'example.com',
    titleContext,
  })
  assert.equal(createBare.validation.valid, true)
  assert.equal(createBare.error, null)
  assert.equal(createBare.savedValue, 'http://example.com')
  assert.equal(createBare.preview, '将保存为 http://example.com')

  const createEmail = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: '  A@B.COM  ',
    titleContext,
  })
  assert.equal(createEmail.savedValue, 'mailto:A@B.COM')
  assert.equal(createEmail.preview, '将保存为 mailto:A@B.COM')

  const createLocalhost = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: 'LOCALHOST',
    titleContext,
  })
  assert.equal(createLocalhost.savedValue, 'http://LOCALHOST')
  assert.equal(createLocalhost.preview, '将保存为 http://LOCALHOST')

  const explicitHttp = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: '  HTTP://Example.com  ',
    titleContext,
  })
  assert.equal(explicitHttp.savedValue, 'HTTP://Example.com')
  assert.equal(explicitHttp.preview, null, 'trim-only inputs show no preview')

  const explicitMailto = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: '  MAILTO:A@B.COM  ',
    titleContext,
  })
  assert.equal(explicitMailto.savedValue, 'MAILTO:A@B.COM')
  assert.equal(explicitMailto.preview, null)

  const directTitle = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: '#流程图',
    titleContext,
  })
  assert.equal(directTitle.savedValue, '#流程图')
  assert.equal(directTitle.error, null)
  assert.equal(directTitle.preview, null, 'input already equals the saved value')

  const encodedTitle = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: '#%E6%B5%81%E7%A8%8B%E5%9B%BE',
    titleContext,
  })
  assert.equal(encodedTitle.validation.valid, true)
  assert.equal(encodedTitle.savedValue, '#流程图')
  assert.equal(encodedTitle.preview, '将保存为 #流程图')

  const urlTitle = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: `HTTP://LOCALHOST:5173/wiki/pages/${titleKey}/other-slug/#%E5%8F%91%E7%94%9F%E7%9A%84%E5%8F%91`,
    titleContext,
  })
  assert.equal(urlTitle.validation.valid, true)
  assert.equal(urlTitle.savedValue, '#发生的发')
  assert.equal(urlTitle.preview, '将保存为 #发生的发')

  const miss = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: '#不存在',
    titleContext,
  })
  assert.equal(miss.validation.valid, false)
  assert.equal(miss.error, LINK_TITLE_NOT_FOUND_MESSAGE)
  assert.equal(miss.savedValue, null)
  assert.equal(miss.preview, null, 'errors and previews are mutually exclusive')

  const invalid = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: true,
    originalHref: null,
    rawHref: 'abc',
    titleContext,
  })
  assert.equal(invalid.error, LINK_INVALID_MESSAGE)
  assert.equal(invalid.savedValue, null)
  assert.equal(invalid.preview, null)

  const initialBlank = resolveLinkAddressFeedback({
    mode: 'create',
    addressDirty: false,
    originalHref: null,
    rawHref: '',
    titleContext,
  })
  assert.equal(initialBlank.validation.valid, false)
  assert.equal(initialBlank.error, LINK_INVALID_MESSAGE)
  assert.equal(initialBlank.preview, null)
}

// Untouched historical addresses are preserved verbatim even when they fail the new rules
// or their title is gone; editing the address re-validates everything (AC-18).
for (const originalHref of ['/legacy', '#旧标题', `http://localhost:5173/wiki/pages/${titleKey}/old#不存在`, 'example.com']) {
  const preserved = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: false,
    originalHref,
    rawHref: originalHref,
    titleContext,
  })
  assert.equal(preserved.validation.valid, true, `preserved valid: ${originalHref}`)
  assert.equal(preserved.error, null, `no error for untouched history: ${originalHref}`)
  assert.equal(preserved.savedValue, originalHref, `saved verbatim: ${originalHref}`)
  assert.equal(preserved.preview, null, `no preview for untouched history: ${originalHref}`)
}
{
  const dirtyLegacy = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: true,
    originalHref: '/legacy',
    rawHref: '/legacy',
    titleContext,
  })
  assert.equal(dirtyLegacy.validation.valid, false)
  assert.equal(dirtyLegacy.error, LINK_INVALID_MESSAGE)
  assert.equal(dirtyLegacy.savedValue, null)
  assert.equal(dirtyLegacy.preview, null)

  const dirtyStaleTitle = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: true,
    originalHref: '#旧标题',
    rawHref: '#旧标题',
    titleContext,
  })
  assert.equal(dirtyStaleTitle.validation.valid, false)
  assert.equal(dirtyStaleTitle.error, LINK_TITLE_NOT_FOUND_MESSAGE)
  assert.equal(dirtyStaleTitle.savedValue, null)
  assert.equal(dirtyStaleTitle.preview, null)

  const dirtyToTitle = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: true,
    originalHref: '#旧标题',
    rawHref: '#流程图',
    titleContext,
  })
  assert.equal(dirtyToTitle.validation.valid, true)
  assert.equal(dirtyToTitle.error, null)
  assert.equal(dirtyToTitle.savedValue, '#流程图')
  assert.equal(dirtyToTitle.preview, null, 'input equals canonical saved value')

  const dirtyToTitleUrl = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: true,
    originalHref: '#旧标题',
    rawHref: `http://localhost:5173/wiki/pages/${titleKey}#流程图`,
    titleContext,
  })
  assert.equal(dirtyToTitleUrl.savedValue, '#流程图')
  assert.equal(dirtyToTitleUrl.preview, '将保存为 #流程图')

  const dirtyBare = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: true,
    originalHref: '/legacy',
    rawHref: 'example.com',
    titleContext,
  })
  assert.equal(dirtyBare.savedValue, 'http://example.com')
  assert.equal(dirtyBare.preview, '将保存为 http://example.com')

  const dirtyExplicit = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: true,
    originalHref: '#旧标题',
    rawHref: 'https://example.com',
    titleContext,
  })
  assert.equal(dirtyExplicit.savedValue, 'https://example.com')
  assert.equal(dirtyExplicit.preview, null)

  const emptyOriginal = resolveLinkAddressFeedback({
    mode: 'edit',
    addressDirty: false,
    originalHref: '',
    rawHref: '',
    titleContext,
  })
  assert.equal(emptyOriginal.validation.valid, false)
  assert.equal(emptyOriginal.savedValue, null)
  assert.equal(emptyOriginal.preview, null)
}

// Submission resolves through the same feedback (title targets canonicalize to `#<slug>`).
assert.equal(resolveLinkSubmissionAddress({
  mode: 'create',
  addressDirty: true,
  originalHref: null,
  rawHref: '#%E6%B5%81%E7%A8%8B%E5%9B%BE',
  titleContext,
}), '#流程图')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'create',
  addressDirty: true,
  originalHref: null,
  rawHref: `http://localhost:5173/wiki/pages/${titleKey}#发生的发`,
  titleContext,
}), '#发生的发')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'create',
  addressDirty: true,
  originalHref: null,
  rawHref: '#不存在',
  titleContext,
}), null)
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: false,
  originalHref: '#旧标题',
  rawHref: '#旧标题',
  titleContext,
}), '#旧标题', 'text-only edit keeps a stale title link address')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: true,
  originalHref: '#旧标题',
  rawHref: '#旧标题',
  titleContext,
}), null)
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: true,
  originalHref: 'https://example.com',
  rawHref: '#流程图',
  titleContext,
}), '#流程图', 'editing an external link into a title target saves #<slug>')
assert.equal(resolveLinkSubmissionAddress({
  mode: 'edit',
  addressDirty: true,
  originalHref: '#旧标题',
  rawHref: 'https://example.com',
  titleContext,
}), 'https://example.com')
