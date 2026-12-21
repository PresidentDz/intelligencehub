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
  LINK_INVALID_MESSAGE,
  canInsertAt,
  collectLinkRuns,
  deleteLinkTextTransaction,
  isLinkShortcutEvent,
  linkRangeAtPos,
  linkTargetStillMatches,
  normalizeLinkAddress,
  removeLinkTransaction,
  resolveLinkEntry,
  resolveLinkSubmissionAddress,
  selectionStillMatches,
  shouldPreserveExistingLinkAddress,
  summarizeLinkAddress,
  updateLinkTransaction,
  validateLinkAddress,
} from './linkEdit'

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
  '#bar',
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
