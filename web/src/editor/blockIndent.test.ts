/**
 * Unit tests for flat block indentation (Tab / Shift+Tab on top-level paragraphs and
 * H1-H3 headings): bounds, multi-block selection, one-step undo, OT step round-trip,
 * non-target blocks (table/list/code/quote/h4) and data-indent HTML serialization.
 *
 * Run with `node scripts/run-tests.mjs src/editor/blockIndent.test.ts` (or
 * `npm run test:board`).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TableKit } from '@tiptap/extension-table'
import { MarkdownManager } from '@tiptap/markdown'
import type { JSONContent } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { history, redo, undo } from '@tiptap/pm/history'
import { Step } from '@tiptap/pm/transform'
import {
  BLOCK_INDENT_MAX,
  BLOCK_INDENT_STEP_PX,
  IndentHeading,
  IndentParagraph,
  applyBlockIndent,
  blockIndentAttribute,
  blockIndentValue,
  parseBlockIndentAttribute,
  planBlockIndent,
  type BlockIndentDirection,
} from './blockIndent'
import { PDF_BLOCK_INDENT_CSS, pdfExportStyleText } from '../transfer/pdf'
import { markdownParseExtensions } from './markdownSchema'

const schema = getSchema([
  StarterKit.configure({ heading: false, paragraph: false }),
  IndentParagraph,
  IndentHeading.configure({ levels: [1, 2, 3] }),
  TableKit,
])

function paragraph(text = '', attrs: Record<string, unknown> = {}): PMNode {
  return schema.nodes.paragraph.create(attrs, text ? schema.text(text) : null)
}

function heading(level: number, text = '', attrs: Record<string, unknown> = {}): PMNode {
  return schema.nodes.heading.create({ level, ...attrs }, text ? schema.text(text) : null)
}

function codeBlock(text = 'code'): PMNode {
  return schema.nodes.codeBlock.create(null, schema.text(text))
}

function bulletList(text = 'item'): PMNode {
  const item = schema.nodes.listItem.create(null, [paragraph(text)])
  return schema.nodes.bulletList.create(null, [item])
}

function blockquote(text = 'quote'): PMNode {
  return schema.nodes.blockquote.create(null, [paragraph(text)])
}

function table(text = 'cell'): PMNode {
  const cell = schema.nodes.tableCell.create(null, [paragraph(text)])
  const row = schema.nodes.tableRow.create(null, [cell])
  return schema.nodes.table.create(null, [row])
}

function makeDoc(...blocks: PMNode[]): PMNode {
  return schema.nodes.doc.create(null, blocks)
}

function topLevelOffsets(doc: PMNode): { pos: number; node: PMNode }[] {
  const result: { pos: number; node: PMNode }[] = []
  doc.forEach((node, offset) => result.push({ pos: offset, node }))
  return result
}

function stateAt(doc: PMNode, from: number, to = from): EditorState {
  const base = EditorState.create({ doc, plugins: [history()] })
  return base.apply(base.tr.setSelection(TextSelection.create(doc, from, to)))
}

function runIndent(
  state: EditorState,
  direction: BlockIndentDirection,
  options: { max?: number } = {},
): { state: EditorState; handled: boolean; changed: boolean; applied: boolean } {
  const result = applyBlockIndent(state, direction, options)
  return {
    state: result.transaction ? state.apply(result.transaction) : state,
    handled: result.handled,
    changed: result.changed,
    applied: result.transaction != null,
  }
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

function indentAt(doc: PMNode, index: number): number {
  return blockIndentValue(doc.child(index).attrs.indent)
}

// --- constants + attribute serialization -------------------------------------------------

assert.equal(BLOCK_INDENT_STEP_PX, 25, 'one indent level is 25px')
assert.equal(BLOCK_INDENT_MAX, 6, 'indentation is capped at 6 levels')

assert.equal(parseBlockIndentAttribute('2'), 2)
assert.equal(parseBlockIndentAttribute(' 6 '), 6)
assert.equal(parseBlockIndentAttribute('0'), null, 'zero is not stored/parsed')
assert.equal(parseBlockIndentAttribute('7'), null, 'above max is rejected')
assert.equal(parseBlockIndentAttribute('-1'), null)
assert.equal(parseBlockIndentAttribute('2.5'), null)
assert.equal(parseBlockIndentAttribute('2px'), null)
assert.equal(parseBlockIndentAttribute('abc'), null)
assert.equal(parseBlockIndentAttribute(null), null)
assert.equal(blockIndentValue(99), 0, 'out-of-range in-memory value falls back to zero')
assert.equal(blockIndentValue('3'), 3)
assert.equal(blockIndentValue(null), 0)

assert.deepEqual(blockIndentAttribute.renderHTML({ indent: 2 }), { 'data-indent': '2' })
assert.deepEqual(blockIndentAttribute.renderHTML({ indent: 0 }), {}, 'zero is never serialized')
assert.deepEqual(blockIndentAttribute.renderHTML({ indent: null }), {}, 'unset is never serialized')
assert.deepEqual(blockIndentAttribute.renderHTML({ indent: 7 }), {}, 'invalid value is never serialized')

function fakeElement(attrs: Record<string, string>): HTMLElement {
  return { getAttribute: (name: string) => attrs[name] ?? null } as unknown as HTMLElement
}

assert.equal(blockIndentAttribute.parseHTML(fakeElement({ 'data-indent': '4' })), 4)
assert.equal(blockIndentAttribute.parseHTML(fakeElement({ 'data-indent': '9' })), null)
assert.equal(blockIndentAttribute.parseHTML(fakeElement({})), null)

{
  // Real Tiptap paragraph/heading node specs: renderHTML output -> parseDOM getAttrs ->
  // node attrs round trip (no DOM needed; Node specs are pure).
  for (const target of [paragraph('p', { indent: 2 }), heading(2, 'h2', { indent: 5 })]) {
    const dom = target.type.spec.toDOM?.(target) as [string, Record<string, string>, number]
    const expectedTag = target.type.name === 'paragraph' ? 'p' : 'h2'
    assert.equal(dom[0], expectedTag)
    assert.equal(dom[1]['data-indent'], String(target.attrs.indent))
    const parseRule = schema.nodes[target.type.name].spec.parseDOM?.find((rule) => rule.tag === expectedTag)
    assert.ok(parseRule?.getAttrs, `${expectedTag} parse rule has getAttrs`)
    const parsedAttrs = parseRule.getAttrs(fakeElement(dom[1])) as Record<string, unknown>
    assert.equal(parsedAttrs.indent, target.attrs.indent, `${expectedTag} data-indent round trips`)
  }
  // Unindented nodes never emit the attribute, and invalid stored values are ignored.
  const plainDom = schema.nodes.paragraph.spec.toDOM?.(paragraph('plain')) as [string, Record<string, string>]
  assert.equal(plainDom[1]['data-indent'], undefined)
  const h1Rule = schema.nodes.heading.spec.parseDOM?.find((rule) => rule.tag === 'h1')
  assert.deepEqual(h1Rule?.getAttrs?.(fakeElement({ 'data-indent': '7' })), { level: 1 })
  const h1Parsed = h1Rule?.getAttrs?.(fakeElement({ 'data-indent': '3' })) as Record<string, unknown>
  assert.deepEqual(h1Parsed, { level: 1, indent: 3 })
}

// --- single block: indent / outdent / bounds ---------------------------------------------

{
  const doc = makeDoc(paragraph('hello'))
  let state = stateAt(doc, 1)
  let result = runIndent(state, 'in')
  assert.equal(result.handled, true)
  assert.equal(result.changed, true)
  assert.equal(indentAt(result.state.doc, 0), 1)
  assert.equal(result.state.selection.from, 1, 'caret stays in the editor block')
  assert.equal(result.state.selection.to, 1)
  assert.equal(result.state.doc.textContent, 'hello', 'no tab character is inserted')
  assert.ok(!result.state.doc.textContent!.includes('\t'))

  result = runIndent(result.state, 'in')
  assert.equal(indentAt(result.state.doc, 0), 2)
  result = runIndent(result.state, 'out')
  assert.equal(indentAt(result.state.doc, 0), 1)
  result = runIndent(result.state, 'out')
  assert.equal(indentAt(result.state.doc, 0), 0)
  assert.equal(result.changed, true)

  // At zero, Shift+Tab is still consumed (handled) but produces no transaction.
  result = runIndent(result.state, 'out')
  assert.equal(result.handled, true, 'outdent at 0 is consumed')
  assert.equal(result.changed, false)
  assert.equal(result.applied, false)
  assert.equal(indentAt(result.state.doc, 0), 0)
  assert.equal(result.state.doc.textContent, 'hello')

  // At max, Tab is still consumed and stays at the cap.
  let capped = stateAt(makeDoc(paragraph('max', { indent: BLOCK_INDENT_MAX })), 1)
  result = runIndent(capped, 'in')
  assert.equal(result.handled, true, 'indent at max is consumed')
  assert.equal(result.changed, false)
  assert.equal(result.applied, false)
  assert.equal(indentAt(result.state.doc, 0), BLOCK_INDENT_MAX)

  // A custom max is honoured (kept within 0..BLOCK_INDENT_MAX).
  result = runIndent(stateAt(makeDoc(paragraph('two')), 1), 'in', { max: 2 })
  assert.equal(indentAt(result.state.doc, 0), 1)
  result = runIndent(result.state, 'in', { max: 2 })
  assert.equal(indentAt(result.state.doc, 0), 2)
  result = runIndent(result.state, 'in', { max: 2 })
  assert.equal(indentAt(result.state.doc, 0), 2)
}

{
  // H1, H2 and H3 all support indentation while keeping their level.
  for (const level of [1, 2, 3]) {
    const state = stateAt(makeDoc(heading(level, `H${level}`)), 1)
    const plan = planBlockIndent(state.doc, state.selection.from, state.selection.to, 'in')
    assert.equal(plan.handled, true, `H${level} is an indent target`)
    assert.equal(plan.targets[0].type, 'heading')
    assert.equal(plan.targets[0].level, level)
    const result = runIndent(state, 'in')
    assert.equal(indentAt(result.state.doc, 0), 1)
    assert.equal(Number(result.state.doc.child(0).attrs.level), level)
    assert.equal(result.state.doc.child(0).type.name, 'heading')
  }
}

// --- multi-block selection: all targets, single undo -------------------------------------

{
  const doc = makeDoc(paragraph('one'), heading(2, 'two'), paragraph('three'))
  const end = doc.content.size - 1
  const state = stateAt(doc, 1, end)
  const result = runIndent(state, 'in')
  assert.equal(result.handled, true)
  assert.equal(result.changed, true)
  for (let index = 0; index < 3; index++) {
    assert.equal(indentAt(result.state.doc, index), 1, `block ${index} indented`)
  }
  assert.equal(result.state.selection.from, 1, 'selection is preserved')
  assert.equal(result.state.selection.to, end)
  // All blocks live in one transaction and one history group: one undo reverts all.
  const undone = undoOnce(result.state)
  for (let index = 0; index < 3; index++) assert.equal(indentAt(undone.doc, index), 0)
  const redone = redoOnce(undone)
  for (let index = 0; index < 3; index++) assert.equal(indentAt(redone.doc, index), 1)
}

{
  // A block at 0 and a block at 2: outdent moves only the indented one, still one undo.
  const doc = makeDoc(paragraph('zero', { indent: 0 }), paragraph('two', { indent: 2 }))
  const state = stateAt(doc, 1, doc.content.size - 1)
  const result = runIndent(state, 'out')
  assert.equal(result.handled, true)
  assert.equal(result.changed, true)
  assert.equal(indentAt(result.state.doc, 0), 0)
  assert.equal(indentAt(result.state.doc, 1), 1)
  const undone = undoOnce(result.state)
  assert.equal(indentAt(undone.doc, 1), 2)
}

{
  // Rapid back-to-back Tab presses are separate undo steps (closeHistory per command).
  const doc = makeDoc(paragraph('one'), paragraph('two'))
  const state = stateAt(doc, 1, doc.content.size - 1)
  const first = runIndent(state, 'in')
  const second = runIndent(first.state, 'in')
  assert.equal(indentAt(second.state.doc, 0), 2)
  assert.equal(indentAt(second.state.doc, 1), 2)
  const once = undoOnce(second.state)
  assert.equal(indentAt(once.doc, 0), 1, 'one undo reverts only the latest Tab')
  assert.equal(indentAt(once.doc, 1), 1)
  const twice = undoOnce(once)
  assert.equal(indentAt(twice.doc, 0), 0)
  assert.equal(indentAt(twice.doc, 1), 0)
}

// --- non-target blocks and boundaries ----------------------------------------------------

{
  // Each non-target block returns handled=false so the existing editor paths keep running.
  const cases: { name: string; block: PMNode; caret: number }[] = [
    { name: 'code block', block: codeBlock('x'), caret: 1 },
    { name: 'bullet list', block: bulletList('x'), caret: 3 },
    { name: 'blockquote', block: blockquote('x'), caret: 2 },
    { name: 'table', block: table('x'), caret: 4 },
  ]
  for (const item of cases) {
    const doc = makeDoc(item.block)
    const state = stateAt(doc, item.caret)
    const plan = planBlockIndent(doc, item.caret, item.caret, 'in')
    assert.equal(plan.handled, false, `${item.name} is not an indent target`)
    assert.equal(plan.targets.length, 0)
    const result = runIndent(state, 'in')
    assert.equal(result.handled, false, `${item.name} Tab is left to its own handler`)
    assert.equal(result.applied, false)
    assert.ok(result.state.doc.eq(state.doc), `${item.name} document unchanged`)
  }

  // H4 is not part of the editor's H1-H3 scope.
  const h4 = heading(4, 'four')
  const h4Plan = planBlockIndent(makeDoc(h4), 1, 1, 'in')
  assert.equal(h4Plan.handled, false, 'H4 is not an indent target')
}

{
  // Mixed selection: only top-level paragraphs/headings change; code block and list stay.
  const doc = makeDoc(paragraph('one'), codeBlock('keep'), bulletList('item'), heading(3, 'last'))
  const blocks = topLevelOffsets(doc)
  const from = blocks[0].pos + 1
  const last = blocks[blocks.length - 1]
  const to = last.pos + last.node.nodeSize - 1
  const state = stateAt(doc, from, to)
  const result = runIndent(state, 'in')
  assert.equal(result.handled, true)
  assert.equal(indentAt(result.state.doc, 0), 1, 'leading paragraph indented')
  assert.equal(result.state.doc.child(1).type.name, 'codeBlock')
  assert.equal(result.state.doc.child(1).textContent, 'keep', 'code block content untouched')
  assert.equal(result.state.doc.child(2).type.name, 'bulletList', 'list untouched')
  assert.equal(indentAt(result.state.doc, 3), 1, 'trailing heading indented')
}

{
  // A selection entirely inside a code block / list / table cell is out of scope too.
  const mixed = makeDoc(paragraph('a'), codeBlock('code'), paragraph('b'))
  const from = 1
  const to = mixed.content.size - 1
  const state = stateAt(mixed, from, to)
  const result = runIndent(state, 'in')
  assert.equal(result.handled, true)
  assert.equal(indentAt(result.state.doc, 0), 1)
  assert.equal(result.state.doc.child(1).type.name, 'codeBlock')
  assert.equal(indentAt(result.state.doc, 2), 1)
}

// --- OT step round-trip ------------------------------------------------------------------

{
  const doc = makeDoc(paragraph('one'), heading(2, 'two'))
  const state = stateAt(doc, 1, doc.content.size - 1)
  const result = applyBlockIndent(state, 'in')
  assert.ok(result.transaction)
  const next = state.apply(result.transaction)
  const serialized = result.transaction.steps.map((step) => step.toJSON())
  assert.ok(serialized.length > 0, 'indent produces ProseMirror steps for collaboration')
  const replay = state.tr
  for (const json of serialized) replay.step(Step.fromJSON(schema, json))
  const replayed = state.apply(replay)
  assert.ok(replayed.doc.eq(next.doc), 'serialized OT steps reproduce the indented document')
  assert.equal(indentAt(replayed.doc, 0), 1)
  assert.equal(indentAt(replayed.doc, 1), 1)
}

// --- CSS + PDF style parity --------------------------------------------------------------

{
  const editorCss = readFileSync(new URL('../styles/editor.css', import.meta.url), 'utf8')
  const style = pdfExportStyleText()
  for (let level = 1; level <= BLOCK_INDENT_MAX; level++) {
    const px = level * BLOCK_INDENT_STEP_PX
    const selector = `p[data-indent="${level}"]`
    assert.ok(editorCss.includes(selector), `editor.css defines ${selector}`)
    assert.match(editorCss, new RegExp(`${selector.replace(/[[\]]/g, '\\$&')}[^{]*\\{[^}]*padding-left:\\s*${px}px`))
    assert.match(style, new RegExp(`\\.pdf-export-body ${selector.replace(/[[\]]/g, '\\$&')}[^{]*\\{[^}]*padding-left:\\s*${px}px`))
  }
  assert.ok(PDF_BLOCK_INDENT_CSS.includes('h4[data-indent="6"]'))
  assert.ok(style.includes(PDF_BLOCK_INDENT_CSS.trim()), 'PDF style injects block indentation')
}

// --- Markdown H1-H6 and data-indent compatibility ----------------------------------------

{
  const configured = markdownParseExtensions([
    StarterKit.configure({ heading: false, paragraph: false }),
    IndentParagraph,
    IndentHeading.configure({ levels: [1, 2, 3] }),
  ])
  const starter = configured.find((extension) => extension.name === 'starterKit') as {
    options?: { heading?: unknown }
  }
  assert.equal(starter.options?.heading, false, 'Markdown parse must not re-enable StarterKit heading')
  const headings = configured.filter((extension) => extension.name === 'heading')
  assert.equal(headings.length, 1, 'only the IndentHeading extension provides headings')
  assert.deepEqual(
    (headings[0] as { options?: { levels?: number[] } }).options?.levels,
    [1, 2, 3, 4, 5, 6],
    'Markdown import parses all six heading levels',
  )

  const markdown = new MarkdownManager({ extensions: configured })
  const parsed = markdown.parse('# H1\n\n## H2\n\n### H3\n\n#### H4\n\n##### H5\n\n###### H6\n\nplain paragraph')
  const parsedHeadings = (parsed.content ?? []).filter((node) => node.type === 'heading')
  assert.deepEqual(
    parsedHeadings.map((node) => node.attrs?.level),
    [1, 2, 3, 4, 5, 6],
    'H1-H6 parse as headings (production then clamps H4-H6 to H3)',
  )
  assert.equal((parsed.content ?? []).filter((node) => node.type === 'paragraph').length, 1)

  // Flat data-indent blocks export as normal Markdown; re-importing Markdown starts with
  // the default indent, so markdown never carries stale HTML attributes.
  const indentedDoc: JSONContent = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2, indent: 1 }, content: [{ type: 'text', text: '标题' }] },
      { type: 'paragraph', attrs: { indent: 2 }, content: [{ type: 'text', text: '段落' }] },
    ],
  }
  const exported = markdown.serialize(indentedDoc)
  assert.match(exported, /## 标题/)
  assert.match(exported, /段落/)
  assert.ok(!exported.includes('data-indent'), 'Markdown does not emit HTML attributes')
  const reimported = markdown.parse(exported)
  for (const node of reimported.content ?? []) {
    assert.equal(node.attrs?.indent ?? null, null, 'Markdown import starts unindented')
  }
}

console.log('ok blockIndent.test')
