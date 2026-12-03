import { parseBlocks, type Block } from './mergeContent'

export interface DiffBlock {
  kind: 'same' | 'added' | 'removed'
  html: string
}

export interface ArticleDiff {
  blocks: DiffBlock[]
  added: number
  removed: number
}

/** Blocks are already sanitised server-side; this strips the few active constructs anyway. */
function safeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.body.querySelectorAll('script,style,iframe,object,embed,link,meta,base').forEach((node) => node.remove())
  doc.body.querySelectorAll('*').forEach((element) => {
    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name) || attribute.name === 'srcdoc') {
        element.removeAttribute(attribute.name)
      } else if ((attribute.name === 'href' || attribute.name === 'src') &&
                 /^\s*javascript:/i.test(attribute.value)) {
        element.removeAttribute(attribute.name)
      }
    }
  })
  return doc.body.innerHTML
}

function block(kind: DiffBlock['kind'], source: Block): DiffBlock {
  return { kind, html: safeHtml(source.html) }
}

/** Empty editor paragraphs are serialiser noise, not a meaningful version change. */
function meaningful(item: DiffBlock): boolean {
  const doc = new DOMParser().parseFromString(item.html, 'text/html')
  if ((doc.body.textContent ?? '').trim()) return true
  return !!doc.body.querySelector('img,table,video,audio,iframe,hr')
}

/**
 * Block-level unified diff. A changed paragraph appears as a removed old block followed by an
 * added new block, which is what the version viewer renders with red/green gutters.
 */
export function articleDiff(baseHtml: string, changedHtml: string): ArticleDiff {
  const base = parseBlocks(baseHtml)
  const changed = parseBlocks(changedHtml)

  let prefix = 0
  while (prefix < base.length && prefix < changed.length && base[prefix].key === changed[prefix].key) prefix++
  let suffix = 0
  while (
    suffix < base.length - prefix &&
    suffix < changed.length - prefix &&
    base[base.length - 1 - suffix].key === changed[changed.length - 1 - suffix].key
  ) suffix++

  const blocks: DiffBlock[] = []
  for (let i = 0; i < prefix; i++) blocks.push(block('same', base[i]))

  const a = base.slice(prefix, base.length - suffix)
  const b = changed.slice(prefix, changed.length - suffix)
  const m = a.length
  const n = b.length
  if (m || n) {
    const lcs: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        lcs[i][j] = a[i].key === b[j].key
          ? lcs[i + 1][j + 1] + 1
          : Math.max(lcs[i + 1][j], lcs[i][j + 1])
      }
    }

    const raw: DiffBlock[] = []
    let i = 0
    let j = 0
    while (i < m || j < n) {
      if (i < m && j < n && a[i].key === b[j].key) {
        raw.push(block('same', a[i]))
        i++
        j++
      } else if (j >= n || (i < m && lcs[i + 1][j] >= lcs[i][j + 1])) {
        raw.push(block('removed', a[i]))
        i++
      } else {
        raw.push(block('added', b[j]))
        j++
      }
    }

    // Within one changed region, git-like output lists deletions before additions.
    for (let start = 0; start < raw.length;) {
      if (raw[start].kind === 'same') {
        blocks.push(raw[start++])
        continue
      }
      const removed: DiffBlock[] = []
      const added: DiffBlock[] = []
      while (start < raw.length && raw[start].kind !== 'same') {
        if (raw[start].kind === 'removed') removed.push(raw[start])
        else added.push(raw[start])
        start++
      }
      blocks.push(...removed, ...added)
    }
  }

  for (let i = base.length - suffix; i < base.length; i++) blocks.push(block('same', base[i]))

  const visible = blocks.filter(meaningful)
  return {
    blocks: visible,
    added: visible.reduce((count, item) => count + (item.kind === 'added' ? 1 : 0), 0),
    removed: visible.reduce((count, item) => count + (item.kind === 'removed' ? 1 : 0), 0),
  }
}
