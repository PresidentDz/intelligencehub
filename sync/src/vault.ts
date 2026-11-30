import { promises as fs } from 'node:fs'
import path from 'node:path'
import { safeName } from '../../web/src/transfer/files'
import type { FrontMatter, RemotePage } from './types'
import { normalizeRel } from './util'

export const MARKDOWN = /\.(md|markdown)$/i

/** Resolves a manifest-relative path inside the vault and rejects path traversal. */
export function vaultPath(vault: string, relative: string): string {
  const root = path.resolve(vault)
  const full = path.resolve(root, ...relative.split('/'))
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) throw new Error(`路径越界：${relative}`)
  return full
}

export function titleFromPath(relative: string): string {
  const name = relative.slice(relative.lastIndexOf('/') + 1)
  return name.replace(MARKDOWN, '')
}

/** Splits `---` front matter from the Markdown body and reads the fields the sync client owns. */
export function splitFrontMatter(source: string): { meta: FrontMatter; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)
  if (!match) return { meta: {}, body: source }
  const meta: FrontMatter = {}
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (!field) continue
    const [, key, raw] = field
    let value = raw.trim()
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
      if (value.startsWith('"')) {
        try {
          value = String(JSON.parse(value))
        } catch {
          value = value.slice(1, -1)
        }
      } else {
        value = value.slice(1, -1)
      }
    }
    if (key === 'id' || key === 'revision') {
      const number = Number(value)
      if (Number.isInteger(number) && number > 0) meta[key] = number
    } else if (key === 'icon') {
      meta.icon = value
    } else if (key === 'title') {
      meta.title = value
    }
  }
  return { meta, body: source.slice(match[0].length) }
}

export function buildVaultMarkdown(markdown: string, meta: { id: number; revision: number; icon: string }): string {
  const body = markdown.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const header = ['---', `id: ${meta.id}`, `revision: ${meta.revision}`, `icon: ${JSON.stringify(meta.icon ?? '')}`, '---', '', '']
  return `${header.join('\n')}${body.endsWith('\n') ? body : `${body}\n`}`
}

/**
 * Assigns every remote page a vault-relative Markdown path. A page with children owns
 * "标题.md" and a sibling "标题/" folder, matching the importer/exporter layout. Sibling
 * names are de-duplicated case-insensitively because Windows and macOS are case-insensitive.
 */
export function computePaths(pages: RemotePage[]): Map<number, string> {
  const byParent = new Map<number | null, RemotePage[]>()
  for (const page of pages) {
    const siblings = byParent.get(page.parentId) ?? []
    siblings.push(page)
    byParent.set(page.parentId, siblings)
  }
  for (const siblings of byParent.values()) siblings.sort((a, b) => a.position - b.position || a.id - b.id)

  const paths = new Map<number, string>()
  const walk = (parentId: number | null, dir: string) => {
    const used = new Set<string>()
    for (const page of byParent.get(parentId) ?? []) {
      const base = safeName(page.title || '无标题')
      let name = base
      for (let suffix = 2; used.has(name.toLowerCase()); suffix++) name = `${base} (${suffix})`
      used.add(name.toLowerCase())
      const relative = normalizeRel(dir ? `${dir}/${name}` : name)
      paths.set(page.id, `${relative}.md`)
      walk(page.id, relative)
    }
  }
  walk(null, '')
  return paths
}

/** Recursively lists Markdown files, skipping .zhixu, .git, node_modules and other dot entries. */
export async function listMarkdown(vault: string): Promise<string[]> {
  const result: string[] = []
  const walk = async (relativeDir: string) => {
    let entries
    try {
      entries = await fs.readdir(vaultPath(vault, relativeDir), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') await walk(relative)
      } else if (entry.isFile() && MARKDOWN.test(entry.name)) {
        result.push(normalizeRel(relative))
      }
    }
  }
  await walk('')
  return result.sort()
}
