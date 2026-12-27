/**
 * Unit tests for in-document heading links: TOC-compatible slug sets, `#<slug>` and
 * same-document canonical URL resolution, and the hover toolbar copy value
 * (PRD article-link-jump-optimization F-2/F-3/F-6, AC-5～AC-9, AC-20).
 *
 * Run with `node scripts/run-tests.mjs src/editor/linkHeadings.test.ts` (or `npm run test:board`).
 */
import assert from 'node:assert/strict'
import { Schema, type Node as PMNode } from '@tiptap/pm/model'
import {
  buildHeadingSlugs,
  collectHeadingSlugEntries,
  headingSlugSetFromDoc,
  resolveCopyLinkValue,
  resolveTitleLinkTarget,
  type CopyLinkContext,
  type TitleLinkContext,
} from './linkHeadings'

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { level: { default: 1 } },
    },
    text: { group: 'inline' },
    mention: {
      group: 'inline',
      inline: true,
      atom: true,
      attrs: { id: { default: null }, label: { default: '' } },
    },
  },
  marks: {},
})

function paragraph(...content: (string | PMNode)[]): PMNode {
  return schema.nodes.paragraph.create(
    null,
    content.map((item) => typeof item === 'string' ? schema.text(item) : item),
  )
}

function heading(level: number, ...content: (string | PMNode)[]): PMNode {
  return schema.nodes.heading.create(
    { level },
    content.map((item) => typeof item === 'string' ? schema.text(item) : item),
  )
}

function doc(...blocks: PMNode[]): PMNode {
  return schema.nodes.doc.create(null, blocks)
}

// --- heading slug set (PRD 5.1 / AC-7) --------------------------------------------------

assert.deepEqual([...buildHeadingSlugs([]).entries()], [])

const liveDoc = doc(
  heading(1, '***'), // index 0: non-empty text whose slugify is empty -> section-<0 + 1>
  heading(2), // index 1: empty text is omitted from the TOC but keeps its ordinal
  paragraph('正文不参与编号'),
  heading(3, '流程图'), // index 2
  heading(2, '流程图'), // index 3 -> duplicate gets -2
  heading(3, '流程图-2'), // index 4 -> base already used -> chained -2-2
  heading(1, 'Flow Chart'), // index 5 -> flow-chart
  heading(2, '???'), // index 6 -> section-<6 + 1>
  heading(1, '看 ', schema.nodes.mention.create({ label: '张三' })), // index 7 -> 看-张三
  heading(4, '第四级标题'), // not h1–h3: ignored and does not consume an ordinal
  heading(2, '结尾'), // index 8
)

const entries = collectHeadingSlugEntries(liveDoc)
assert.deepEqual(
  entries.map(({ level, text, index }) => ({ level, text, index })),
  [
    { level: 1, text: '***', index: 0 },
    { level: 3, text: '流程图', index: 2 },
    { level: 2, text: '流程图', index: 3 },
    { level: 3, text: '流程图-2', index: 4 },
    { level: 1, text: 'Flow Chart', index: 5 },
    { level: 2, text: '???', index: 6 },
    { level: 1, text: '看 @张三', index: 7 },
    { level: 2, text: '结尾', index: 8 },
  ],
)
assert.equal(entries[0].pos, 0, 'entries carry their document position')
assert.ok(entries.every((entry) => entry.pos >= 0))

assert.deepEqual(
  [...buildHeadingSlugs(entries).entries()],
  [
    [0, 'section-1'],
    [2, '流程图'],
    [3, '流程图-2'],
    [4, '流程图-2-2'],
    [5, 'flow-chart'],
    [6, 'section-7'],
    [7, '看-张三'],
    [8, '结尾'],
  ],
)
assert.deepEqual(
  [...headingSlugSetFromDoc(liveDoc)],
  ['section-1', '流程图', '流程图-2', '流程图-2-2', 'flow-chart', 'section-7', '看-张三', '结尾'],
)

assert.deepEqual(
  [...buildHeadingSlugs([
    { text: 'x', index: 0 },
    { text: 'x', index: 1 },
    { text: 'x', index: 2 },
  ]).values()],
  ['x', 'x-2', 'x-3'],
  'three identical headings get -2 and -3',
)
assert.deepEqual(
  [...buildHeadingSlugs([
    { text: '流程图', index: 0 },
    { text: '流程图', index: 1 },
    { text: '流程图-2', index: 2 },
  ]).values()],
  ['流程图', '流程图-2', '流程图-2-2'],
  'AC-7: duplicate suffixes chain',
)

// --- title target resolution (PRD 5.1 / AC-5～AC-9) -------------------------------------

const headingSlugs: ReadonlySet<string> = new Set([
  '流程图',
  '流程图-2',
  '流程图-2-2',
  'flow-chart',
  '发生的发',
  'bar',
])
const context: TitleLinkContext = {
  origin: 'http://localhost:5173',
  pageKey: 'abc123',
  headingSlugs,
}

// Form A: `#<slug>`
assert.deepEqual(resolveTitleLinkTarget('#流程图', context), {
  kind: 'hit',
  slug: '流程图',
  savedValue: '#流程图',
})
assert.deepEqual(resolveTitleLinkTarget('  #%E6%B5%81%E7%A8%8B%E5%9B%BE  ', context), {
  kind: 'hit',
  slug: '流程图',
  savedValue: '#流程图',
})
assert.deepEqual(resolveTitleLinkTarget('#%66low-chart', context), {
  kind: 'hit',
  slug: 'flow-chart',
  savedValue: '#flow-chart',
})
assert.equal(resolveTitleLinkTarget('#flow-chart', context).kind, 'hit')
assert.equal(resolveTitleLinkTarget('#流程图-2', context).kind, 'hit')
assert.equal(resolveTitleLinkTarget('#流程图-2-2', context).kind, 'hit')
assert.equal(resolveTitleLinkTarget('#bar', context).kind, 'hit')
assert.equal(resolveTitleLinkTarget('#bar').kind, 'miss', 'no context means no live headings')

assert.deepEqual(resolveTitleLinkTarget('#Flow-Chart', context), {
  kind: 'miss',
  slug: 'Flow-Chart',
})
assert.deepEqual(resolveTitleLinkTarget('#不存在', context), { kind: 'miss', slug: '不存在' })
assert.deepEqual(resolveTitleLinkTarget('#%E4%B8%8D%E5%AD%98%E5%9C%A8', context), {
  kind: 'miss',
  slug: '不存在',
})
assert.deepEqual(resolveTitleLinkTarget('#%25E6%B5%81%E7%A8%8B%E5%9B%BE', context), {
  kind: 'miss',
  slug: '%25E6%B5%81%E7%A8%8B%E5%9B%BE',
  undecodable: true,
}, 'AC-8 double-encoded fragment: decoding once cannot match a heading')
assert.deepEqual(resolveTitleLinkTarget('#%25E6%25B5%2581%25E7%25A8%258B%25E5%259B%25BE', context), {
  kind: 'miss',
  slug: '%E6%B5%81%E7%A8%8B%E5%9B%BE',
}, 'true double encoding decodes once to %E6… and does not match')
assert.deepEqual(resolveTitleLinkTarget('#%20', context), { kind: 'miss', slug: ' ' })

for (const raw of ['#', '  #  ', 'abc', '# a', '#流程图 extra', '', '   ']) {
  assert.deepEqual(resolveTitleLinkTarget(raw, context), { kind: 'none' }, `not a title target: ${JSON.stringify(raw)}`)
}
for (const raw of ['#%E0%A4%A', '#%', '  #%E0%A4%A  ']) {
  assert.deepEqual(resolveTitleLinkTarget(raw, context), { kind: 'invalid-fragment' }, `bad percent encoding: ${raw}`)
}

// Form B: same-document canonical URL + `#<slug>`
const key = 'abc123'
const sameDocumentHits = [
  `http://localhost:5173/wiki/pages/${key}#发生的发`,
  `http://localhost:5173/wiki/pages/${key}/other-slug#发生的发`,
  `http://localhost:5173/wiki/pages/${key}/发生的发/#%E5%8F%91%E7%94%9F%E7%9A%84%E5%8F%91`,
  `HTTP://LOCALHOST:5173/wiki/pages/${key}#%E5%8F%91%E7%94%9F%E7%9A%84%E5%8F%91`,
  `http://localhost:5173/wiki/pages/${key}/#发生的发`,
  `  http://localhost:5173/wiki/pages/${key}#%E5%8F%91%E7%94%9F%E7%9A%84%E5%8F%91  `,
]
for (const raw of sameDocumentHits) {
  assert.deepEqual(resolveTitleLinkTarget(raw, context), {
    kind: 'hit',
    slug: '发生的发',
    savedValue: '#发生的发',
  }, `same-document hit: ${raw}`)
}
assert.deepEqual(
  resolveTitleLinkTarget(`http://localhost:5173/wiki/pages/${key}#%66low-chart`, context),
  { kind: 'hit', slug: 'flow-chart', savedValue: '#flow-chart' },
)
assert.deepEqual(
  resolveTitleLinkTarget(`http://localhost:5173/wiki/pages/${key}#bar`, context),
  { kind: 'hit', slug: 'bar', savedValue: '#bar' },
)
assert.deepEqual(
  resolveTitleLinkTarget(`http://localhost:80/wiki/pages/${key}#流程图`, {
    origin: 'http://localhost',
    pageKey: key,
    headingSlugs,
  }),
  { kind: 'hit', slug: '流程图', savedValue: '#流程图' },
  'default port normalizes through URL.origin',
)

for (const raw of [
  `http://localhost:5173/wiki/pages/${key}#不存在`,
  `http://localhost:5173/wiki/pages/${key}/old-title#%E4%B8%8D%E5%AD%98%E5%9C%A8`,
  `http://localhost:5173/wiki/pages/${key}#Flow-Chart`,
  `http://localhost:5173/wiki/pages/${key}#%25E6%B5%81%E7%A8%8B%E5%9B%BE`,
  `http://localhost:5173/wiki/pages/${key}#%20`,
  `http://localhost:5173/wiki/pages/${key}#流程图?x`,
]) {
  const result = resolveTitleLinkTarget(raw, context)
  assert.equal(result.kind, 'miss', `same-document title miss: ${raw}`)
}
assert.deepEqual(resolveTitleLinkTarget(`http://localhost:5173/wiki/pages/${key}#%20`, context), {
  kind: 'miss',
  slug: ' ',
})

for (const raw of [
  `http://localhost:5173/wiki/pages/${key}#%E0%A4%A`,
  `http://localhost:5173/wiki/pages/${key}/slug#%`,
]) {
  assert.deepEqual(resolveTitleLinkTarget(raw, context), { kind: 'invalid-fragment' }, `bad URL fragment: ${raw}`)
}

const notTitleTargets = [
  `http://localhost:5173/wiki/pages/${key}?reveal=1#流程图`, // query before fragment
  `http://localhost:5173/wiki/pages/${key}?#流程图`, // empty query still counts
  'http://localhost:5173/wiki/spaces/4#流程图', // not an article path
  `http://localhost:5173/pages/${key}#流程图`, // legacy path format
  `http://localhost:5173/wiki/pages/${key}/slug/extra#流程图`, // too many path segments
  `http://localhost:5173/wiki/pages/${key}//#流程图`, // two trailing slashes
  `http://localhost:5173/wiki/pages/${key}`, // no fragment
  `http://localhost:5173/wiki/pages/${key}#`, // empty fragment
  `http://localhost:5173/wiki/pages/${key}/#`, // empty fragment with trailing slash
  'http://localhost:5999/wiki/pages/abc123#流程图', // different origin (port)
  `https://localhost:5173/wiki/pages/${key}#流程图`, // different origin (protocol)
  'http://localhost:5173/wiki/pages/other-key#流程图', // different article key
  'http://localhost:5173/wiki/pages/ABC123#流程图', // key is case-sensitive
  `http://user:pass@localhost:5173/wiki/pages/${key}#流程图`, // credentials
  `http://localhost:5173/wiki/pagesX/${key}#流程图`, // literal prefix mismatch
  `http://localhost/wiki/pages/${key}#流程图`, // origin differs (default vs 5173)
  `ftp://localhost:5173/wiki/pages/${key}#流程图`, // not HTTP(S)
  'example.com#流程图',
  `localhost:5173/wiki/pages/${key}#流程图`,
  'not a url',
  '',
]
for (const raw of notTitleTargets) {
  assert.deepEqual(
    resolveTitleLinkTarget(raw, context),
    { kind: 'none' },
    `not a same-document title target: ${raw}`,
  )
}
assert.equal(
  resolveTitleLinkTarget(`http://localhost:5173/wiki/pages/${key}#流程图`, null).kind,
  'none',
  'no context cannot prove the same document',
)
assert.equal(
  resolveTitleLinkTarget(`http://localhost:5173/wiki/pages/${key}#流程图`, {
    origin: 'http://localhost:5173',
    pageKey: null,
    headingSlugs,
  }).kind,
  'none',
  'a missing article key cannot identify the current document',
)

// --- copy link value (PRD F-6 / AC-20) --------------------------------------------------

const copyContext: CopyLinkContext = {
  origin: 'http://localhost:5173',
  pathname: `/wiki/pages/${key}/flow-chart`,
  pageKey: key,
  headingSlugs,
}
const canonicalFlowUrl = `http://localhost:5173/wiki/pages/${key}/flow-chart#%E6%B5%81%E7%A8%8B%E5%9B%BE`

assert.equal(resolveCopyLinkValue(`http://localhost:5173/wiki/pages/${key}/flow-chart#%E6%B5%81%E7%A8%8B%E5%9B%BE`, copyContext), canonicalFlowUrl)
assert.equal(resolveCopyLinkValue('https://example.com/a', copyContext), 'https://example.com/a')
assert.equal(resolveCopyLinkValue('  https://example.com/a  ', copyContext), 'https://example.com/a')
assert.equal(resolveCopyLinkValue('mailto:a@b.com?subject=x', copyContext), 'mailto:a@b.com?subject=x')
assert.equal(resolveCopyLinkValue('/legacy', copyContext), '/legacy')
assert.equal(resolveCopyLinkValue('example.com', copyContext), 'example.com', 'historical bare host copies its saved value')
assert.equal(resolveCopyLinkValue('javascript:alert(1)', copyContext), 'javascript:alert(1)')
assert.equal(resolveCopyLinkValue('   ', copyContext), '')

assert.equal(resolveCopyLinkValue('#流程图', copyContext), canonicalFlowUrl)
assert.equal(resolveCopyLinkValue('  #%E6%B5%81%E7%A8%8B%E5%9B%BE  ', copyContext), canonicalFlowUrl)
assert.equal(resolveCopyLinkValue('  #流程图  ', copyContext), canonicalFlowUrl, 'copies are trimmed first')
assert.equal(
  resolveCopyLinkValue(`http://localhost:5173/wiki/pages/${key}/old-title#%E6%B5%81%E7%A8%8B%E5%9B%BE`, copyContext),
  canonicalFlowUrl,
  'stored same-document URL copies the current canonical pathname, not the old one',
)
assert.equal(
  resolveCopyLinkValue(`HTTP://LOCALHOST:5173/wiki/pages/${key}#流程图`, copyContext),
  canonicalFlowUrl,
  'same-document URL with different protocol/host casing still copies the current origin',
)
assert.deepEqual(
  resolveTitleLinkTarget('#旧标题', copyContext),
  { kind: 'miss', slug: '旧标题' },
)
assert.equal(
  resolveCopyLinkValue('#旧标题', copyContext),
  `http://localhost:5173/wiki/pages/${key}/flow-chart#${encodeURIComponent('旧标题')}`,
  'a decodable stale title link still copies the current article URL + slug',
)
assert.equal(
  resolveCopyLinkValue(`http://localhost:5173/wiki/pages/${key}/old#旧标题`, copyContext),
  `http://localhost:5173/wiki/pages/${key}/flow-chart#${encodeURIComponent('旧标题')}`,
)
assert.equal(resolveCopyLinkValue('#%E0%A4%A', copyContext), '#%E0%A4%A', 'undecodable fragment falls back to the saved address')
assert.equal(
  resolveCopyLinkValue(`http://localhost:5173/wiki/pages/${key}#%E0%A4%A`, copyContext),
  `http://localhost:5173/wiki/pages/${key}#%E0%A4%A`,
  'undecodable same-document fragment falls back to the saved address',
)
assert.equal(
  resolveCopyLinkValue('#%25E6%B5%81%E7%A8%8B%E5%9B%BE', copyContext),
  '#%25E6%B5%81%E7%A8%8B%E5%9B%BE',
  'invalid-UTF-8 double-encoded fragments also fall back to the saved address',
)
assert.equal(resolveCopyLinkValue('#', copyContext), '#')
assert.equal(resolveCopyLinkValue('# a', copyContext), '# a')
assert.equal(
  resolveCopyLinkValue('http://localhost:5173/wiki/pages/other-key#流程图', copyContext),
  'http://localhost:5173/wiki/pages/other-key#流程图',
  'cross-page links are not title targets: copy the saved address',
)
assert.equal(
  resolveCopyLinkValue(`http://localhost:5173/wiki/pages/${key}?x=1#流程图`, copyContext),
  `http://localhost:5173/wiki/pages/${key}?x=1#流程图`,
  'same-document URLs with a query are ordinary links',
)
assert.equal(
  resolveCopyLinkValue('http://localhost:5173/wiki/pages/abc123#流程图', copyContext),
  canonicalFlowUrl,
  'uses window.location.origin + window.location.pathname, not the stored pathname',
)

// --- v3.2 history previews resolve against the live article headings (PRD 5.5/AC-44) ----
// The preview snapshot may be missing a heading the live article has (V3) or keep one that
// was later renamed/deleted (V4); resolution only consults the supplied live context.
const livePreviewContext: TitleLinkContext = {
  origin: 'http://localhost:5173',
  pageKey: key,
  headingSlugs: new Set(['流程图']),
}
const staleSnapshotContext: TitleLinkContext = {
  origin: 'http://localhost:5173',
  pageKey: key,
  headingSlugs: new Set(['流程总览']),
}
assert.deepEqual(resolveTitleLinkTarget('#流程图', livePreviewContext), {
  kind: 'hit',
  slug: '流程图',
  savedValue: '#流程图',
})
assert.deepEqual(
  resolveTitleLinkTarget('#流程图', staleSnapshotContext),
  { kind: 'miss', slug: '流程图' },
  'a heading present only in the preview snapshot is a miss against the live article',
)
assert.deepEqual(
  resolveTitleLinkTarget(`http://localhost:5173/wiki/pages/${key}#%E6%B5%81%E7%A8%8B%E5%9B%BE`, livePreviewContext),
  { kind: 'hit', slug: '流程图', savedValue: '#流程图' },
  'same-document URL hits against the live article even when the snapshot lacked the heading',
)
assert.deepEqual(
  resolveTitleLinkTarget(`http://localhost:5173/wiki/pages/${key}#%E6%B5%81%E7%A8%8B%E5%9B%BE`, staleSnapshotContext),
  { kind: 'miss', slug: '流程图' },
  'same-document URL misses when the live article no longer has the heading',
)
assert.deepEqual(
  resolveTitleLinkTarget('#旧标题', livePreviewContext),
  { kind: 'miss', slug: '旧标题' },
  'a deleted heading is a miss',
)
assert.deepEqual(
  resolveTitleLinkTarget('#%E0%A4%A', livePreviewContext),
  { kind: 'invalid-fragment' },
  'a malformed percent escape is reported for the toast',
)
