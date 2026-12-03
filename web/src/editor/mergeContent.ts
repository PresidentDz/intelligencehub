/**
 * Three-way merge for a page that more than one person edits at once. The article is merged
 * block by block (top-level elements): changes in different blocks are all kept. When both
 * sides change the same block the local version wins, and the other version is still
 * available in the page's version history.
 */

export interface MergedArticle {
  content: string
  /** Number of regions both sides changed; the local version was kept there. */
  conflicts: number
}

export interface Block {
  /** Canonical form used for comparison; ignores attribute order and serialiser quirks. */
  key: string
  /** HTML as produced by the side that owns the block. */
  html: string
}

interface Hunk {
  /** First base block that was replaced/removed, or an insertion point. */
  start: number
  /** One past the last base block that was replaced/removed (equal to start for insertions). */
  end: number
  blocks: Block[]
}

interface Region {
  start: number
  end: number
  local: Hunk[]
  remote: Hunk[]
}

/** Stable representation of a DOM subtree, independent of attribute order and pretty-printing. */
function canonicalNode(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return `#${node.nodeValue ?? ''}`
  if (node.nodeType === Node.COMMENT_NODE) return `!${node.nodeValue ?? ''}`
  if (node.nodeType !== Node.ELEMENT_NODE) return ''
  const element = node as Element
  const attributes = Array.from(element.attributes)
    .map((attribute) => `${attribute.name}=${attribute.value}`)
    .sort()
    .join('\u0001')
  const children = Array.from(element.childNodes, canonicalNode).join('\u0002')
  return `${element.tagName.toLowerCase()}\u0003${attributes}\u0003${children}`
}

export function parseBlocks(html: string): Block[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return Array.from(doc.body.children, (element) => ({
    key: canonicalNode(element),
    html: element.outerHTML,
  }))
}

/** Edit script between two block sequences, expressed as hunks over the base sequence. */
function diff(base: Block[], changed: Block[]): Hunk[] {
  // Identical prefixes and suffixes are the common case for autosaves; trimming keeps the
  // quadratic LCS table small.
  let prefix = 0
  while (prefix < base.length && prefix < changed.length && base[prefix].key === changed[prefix].key) prefix++
  let suffix = 0
  while (
    suffix < base.length - prefix &&
    suffix < changed.length - prefix &&
    base[base.length - 1 - suffix].key === changed[changed.length - 1 - suffix].key
  ) suffix++

  const a = base.slice(prefix, base.length - suffix)
  const b = changed.slice(prefix, changed.length - suffix)
  const m = a.length
  const n = b.length
  if (!m && !n) return []

  const lcs: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      lcs[i][j] = a[i].key === b[j].key
        ? lcs[i + 1][j + 1] + 1
        : Math.max(lcs[i + 1][j], lcs[i][j + 1])
    }
  }

  const deleted = new Array<boolean>(m).fill(false)
  const inserted = new Map<number, Block[]>()
  let i = 0
  let j = 0
  while (i < m || j < n) {
    if (i < m && j < n && a[i].key === b[j].key) {
      i++
      j++
    } else if (j >= n || (i < m && lcs[i + 1][j] >= lcs[i][j + 1])) {
      deleted[i] = true
      i++
    } else {
      const at = inserted.get(i)
      if (at) at.push(b[j])
      else inserted.set(i, [b[j]])
      j++
    }
  }

  const hunks: Hunk[] = []
  let x = 0
  while (x <= m) {
    const ins = inserted.get(x)
    const removable = x < m && deleted[x]
    if (!ins && !removable) {
      x++
      continue
    }
    const start = prefix + x
    const blocks: Block[] = ins ? [...ins] : []
    let end = start
    let consumed = false
    while (x < m && deleted[x]) {
      x++
      end = prefix + x
      consumed = true
    }
    // An insertion after a removed range belongs to the same replacement.
    if (consumed) {
      const tail = inserted.get(x)
      if (tail) {
        blocks.push(...tail)
        inserted.delete(x)
      }
    }
    hunks.push({ start, end, blocks })
    // A pure insertion sits before an unchanged block; move past that block next round.
    if (!consumed) x++
  }
  return hunks
}

/** Groups hunks from both sides that touch the same base range into one region. */
function buildRegions(local: Hunk[], remote: Hunk[]): Region[] {
  const events = [
    ...local.map((hunk) => ({ hunk, side: 'local' as const })),
    ...remote.map((hunk) => ({ hunk, side: 'remote' as const })),
  ].sort((a, b) => a.hunk.start - b.hunk.start || a.hunk.end - b.hunk.end)

  const regions: Region[] = []
  for (const { hunk, side } of events) {
    const last = regions[regions.length - 1]
    if (last && hunk.start < last.end) {
      last.end = Math.max(last.end, hunk.end)
      ;(side === 'local' ? last.local : last.remote).push(hunk)
    } else {
      regions.push({
        start: hunk.start,
        end: hunk.end,
        local: side === 'local' ? [hunk] : [],
        remote: side === 'remote' ? [hunk] : [],
      })
    }
  }
  return regions
}

/** Renders one changed region, preferring local hunks when both sides touched it. */
function renderRegion(region: Region, base: Block[]): { blocks: Block[]; conflict: boolean } {
  const out: Block[] = []
  const conflict = region.local.length > 0 && region.remote.length > 0

  const localAt = new Map<number, Hunk[]>()
  for (const hunk of region.local) {
    const list = localAt.get(hunk.start)
    if (list) list.push(hunk)
    else localAt.set(hunk.start, [hunk])
  }
  const remoteAt = new Map<number, Hunk[]>()
  for (const hunk of region.remote) {
    const list = remoteAt.get(hunk.start)
    if (list) list.push(hunk)
    else remoteAt.set(hunk.start, [hunk])
  }

  if (region.start === region.end) {
    // Pure insertions at one point: keep both sides, local first.
    for (const hunk of region.local) out.push(...hunk.blocks)
    for (const hunk of region.remote) out.push(...hunk.blocks)
    return { blocks: out, conflict }
  }

  const pushInsertions = (at: number) => {
    for (const hunk of localAt.get(at) ?? []) if (hunk.end === at) out.push(...hunk.blocks)
    for (const hunk of remoteAt.get(at) ?? []) if (hunk.end === at) out.push(...hunk.blocks)
  }

  let position = region.start
  while (position < region.end) {
    pushInsertions(position)
    const local = (localAt.get(position) ?? []).find((hunk) => hunk.end > position)
    const remote = (remoteAt.get(position) ?? []).find((hunk) => hunk.end > position)
    if (local) {
      out.push(...local.blocks)
      position = local.end
    } else if (remote) {
      out.push(...remote.blocks)
      position = remote.end
    } else {
      out.push(base[position])
      position++
    }
  }
  pushInsertions(region.end)
  return { blocks: out, conflict }
}

export function mergeArticle(baseHtml: string, localHtml: string, remoteHtml: string): MergedArticle {
  const base = parseBlocks(baseHtml)
  const local = parseBlocks(localHtml)
  const remote = parseBlocks(remoteHtml)
  const regions = buildRegions(diff(base, local), diff(base, remote))

  const out: Block[] = []
  let position = 0
  let conflicts = 0
  for (const region of regions) {
    while (position < region.start) out.push(base[position++])
    const rendered = renderRegion(region, base)
    out.push(...rendered.blocks)
    if (rendered.conflict) conflicts++
    position = Math.max(position, region.end)
  }
  while (position < base.length) out.push(base[position++])
  return { content: out.map((block) => block.html).join(''), conflicts }
}

/** Keeps the remote title when it is the only side that changed; both changed keeps local. */
export function mergeTitle(base: string, local: string, remote: string): string {
  return local === base ? remote : local
}
