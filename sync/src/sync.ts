import { promises as fs } from 'node:fs'
import path from 'node:path'
import chokidar from 'chokidar'
import { ApiClient, ApiError, type SaveResponse } from './api'
import { loadConfig, loadManifest, saveManifest } from './config'
import { docToHtml, htmlToDoc, pageToMarkdown, parseMarkdown } from './markdown'
import type { FrontMatter, RemotePage, VaultManifest } from './types'
import { buildVaultMarkdown, computePaths, listMarkdown, splitFrontMatter, titleFromPath, vaultPath } from './vault'
import { atomicWrite, ensureDir, errorMessage, normalizeRel, pathExists, sha256 } from './util'

type Doc = Parameters<typeof docToHtml>[0]

export interface SyncResult {
  pulled: number
  pushed: number
  restored: number
  moved: number
  trashed: number
  conflicts: string[]
  warnings: string[]
}

interface LocalPage {
  rel: string
  raw: string
  source: string
  meta: FrontMatter
  title: string
  icon: string
  doc: Doc
  hash: string
}

interface PushResult {
  conflict: boolean
  response?: SaveResponse
}

function semanticHash(title: string, doc: Doc, icon: string): string {
  return sha256(JSON.stringify({ title, icon, doc }))
}

/** Reads a page from the vault. Returns null when the file has been deleted. */
async function readLocalPage(vault: string, relative: string): Promise<LocalPage | null> {
  let raw: string
  try {
    raw = await fs.readFile(vaultPath(vault, relative), 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  const source = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n')
  const { meta, body } = splitFrontMatter(source)
  const fileTitle = titleFromPath(relative)
  const parsed = parseMarkdown(body, fileTitle)
  const title = (parsed.title ?? meta.title ?? fileTitle).trim() || '无标题'
  const icon = meta.icon ?? ''
  return { rel: relative, raw, source, meta, title, icon, doc: parsed.doc, hash: semanticHash(title, parsed.doc, icon) }
}

async function writeConflict(vault: string, page: RemotePage): Promise<string> {
  const doc = htmlToDoc(page.content ?? '')
  const relative = normalizeRel(`.zhixu/conflicts/${page.id}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}.md`)
  const markdown = pageToMarkdown(page.title || '无标题', doc)
  await atomicWrite(vaultPath(vault, relative), buildVaultMarkdown(markdown, {
    id: page.id,
    revision: page.revision,
    icon: page.icon,
  }))
  return relative
}

/**
 * Writes a server page to its computed path. Returns a conflict path when the target
 * already belongs to a different page, so a local file is never silently overwritten.
 */
async function writeRemotePage(vault: string, manifest: VaultManifest, page: RemotePage, relative: string): Promise<string | null> {
  const target = vaultPath(vault, relative)
  if (await pathExists(target)) {
    const existing = await readLocalPage(vault, relative)
    if (existing && existing.meta.id !== page.id) return writeConflict(vault, page)
  }
  const doc = htmlToDoc(page.content ?? '')
  const title = (page.title || '无标题').trim()
  const icon = page.icon ?? ''
  const markdown = pageToMarkdown(title, doc)
  await atomicWrite(target, buildVaultMarkdown(markdown, { id: page.id, revision: page.revision, icon }))
  manifest.pages[String(page.id)] = {
    path: relative,
    revision: page.revision,
    hash: semanticHash(title, doc, icon),
    icon,
  }
  return null
}

async function pushLocal(api: ApiClient, page: RemotePage, local: LocalPage): Promise<PushResult> {
  try {
    const response = await api.save(page.id, {
      title: local.title,
      icon: local.icon,
      content: docToHtml(local.doc),
      revision: page.revision,
      echoContent: true,
    })
    return { conflict: false, response }
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) return { conflict: true }
    throw error
  }
}

let chain: Promise<unknown> = Promise.resolve()

/** Serializes sync runs so the watcher cannot start a second pass over the same manifest. */
export function syncOnce(vault: string, options: { full?: boolean } = {}): Promise<SyncResult> {
  const run = chain.then(() => doSync(vault, options))
  chain = run.catch(() => {})
  return run
}

async function doSync(vault: string, options: { full?: boolean }): Promise<SyncResult> {
  const config = await loadConfig(vault)
  const api = new ApiClient(config.server, config.token)
  const manifest = await loadManifest(vault, config)
  const result: SyncResult = { pulled: 0, pushed: 0, restored: 0, moved: 0, trashed: 0, conflicts: [], warnings: [] }

  const manifestEmpty = Object.keys(manifest.pages).length === 0
  if (manifestEmpty) {
    const existing = await listMarkdown(vault)
    if (existing.length) {
      throw new Error('本地文件夹已有 Markdown 文件，但还没有同步清单。请换一个空文件夹初始化，避免覆盖已有内容。')
    }
  }

  const remote = await api.manifest(config.spaceId)
  const remoteById = new Map(remote.pages.map((page) => [page.id, page]))
  const paths = computePaths(remote.pages)

  let exportPages: Map<number, RemotePage> | null = null
  if (manifestEmpty || options.full) {
    const exported = await api.exportSpace(config.spaceId)
    exportPages = new Map(exported.pages.map((page) => [page.id, page]))
  }
  const fullPage = async (id: number): Promise<RemotePage> => {
    const cached = exportPages?.get(id)
    if (cached?.content != null) return cached
    const page = await api.page(id)
    exportPages?.set(id, page)
    return page
  }

  // A tracked file renamed by the user would otherwise look deleted, restoring a duplicate at
  // the old path. Match untracked files back to their page by the front matter id instead.
  let untrackedIds: Map<number, string> | null = null
  const findRenamedLocal = async (pageId: number): Promise<string | null> => {
    if (!untrackedIds) {
      untrackedIds = new Map()
      const trackedPaths = new Set(Object.values(manifest.pages).map((entry) => entry.path))
      for (const relative of await listMarkdown(vault)) {
        if (trackedPaths.has(relative)) continue
        const raw = await fs.readFile(vaultPath(vault, relative), 'utf8').catch(() => null)
        if (raw == null) continue
        const { meta } = splitFrontMatter(raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n'))
        if (meta.id != null && manifest.pages[String(meta.id)] && !untrackedIds.has(meta.id)) {
          untrackedIds.set(meta.id, relative)
        }
      }
    }
    const found = untrackedIds.get(pageId) ?? null
    if (found) untrackedIds.delete(pageId)
    return found
  }

  for (const page of remote.pages) {
    const relative = paths.get(page.id)
    if (!relative) {
      result.warnings.push(`页面 ${page.id}（${page.title || '无标题'}）无法确定本地路径，已跳过`)
      continue
    }
    const key = String(page.id)
    const entry = manifest.pages[key]

    if (!entry) {
      const full = await fullPage(page.id)
      const conflict = await writeRemotePage(vault, manifest, full, relative)
      if (conflict) result.conflicts.push(`${relative} 已存在且属于其他页面；服务器版本写入 ${conflict}`)
      else result.pulled++
      await saveManifest(vault, manifest)
      continue
    }

    if (entry.conflict) {
      result.warnings.push(`${entry.path} 存在未解决冲突，已跳过（运行 resolve 命令处理）`)
      continue
    }

    let local = await readLocalPage(vault, entry.path)
    if (!local) {
      const renamed = await findRenamedLocal(page.id)
      if (renamed) {
        local = await readLocalPage(vault, renamed)
        if (local) {
          result.warnings.push(`本地文件已重命名：${entry.path} → ${renamed}`)
          entry.path = renamed
          await saveManifest(vault, manifest)
        }
      }
    }
    if (!local) {
      // Conservative deletion policy: a missing local file is restored from the server.
      const full = await fullPage(page.id)
      const conflict = await writeRemotePage(vault, manifest, full, relative)
      if (conflict) result.conflicts.push(`${entry.path} 已从服务器恢复失败：${conflict}`)
      else {
        result.restored++
        result.warnings.push(`本地文件 ${entry.path} 不存在，已从服务器恢复`)
      }
      await saveManifest(vault, manifest)
      continue
    }

    if (local.meta.id != null && local.meta.id !== page.id) {
      result.warnings.push(`文件 ${entry.path} 的 id=${local.meta.id} 与同步清单中的页面 ${page.id} 不一致，已跳过`)
      continue
    }

    const localChanged = local.hash !== entry.hash
    const remoteChanged = page.revision !== entry.revision

    if (localChanged && remoteChanged) {
      const full = await fullPage(page.id)
      const conflictPath = await writeConflict(vault, full)
      result.conflicts.push(`${entry.path}（服务器版本：${conflictPath}）`)
      entry.conflict = true
      await saveManifest(vault, manifest)
      continue
    }

    // Moving/reordering a page in the web UI does not bump its revision, so a path change
    // must be detected on its own or the local vault keeps the old folder layout.
    const moved = relative !== entry.path
    if (remoteChanged || moved) {
      if (moved) {
        const existing = await readLocalPage(vault, relative)
        if (existing && existing.meta.id !== page.id) {
          const full = await fullPage(page.id)
          const conflictPath = await writeConflict(vault, full)
          result.conflicts.push(`${entry.path} 的标题/位置已变化，但 ${relative} 已存在；服务器版本写入 ${conflictPath}`)
          continue
        }
      }
      if (remoteChanged) {
        const full = await fullPage(page.id)
        const previousPath = entry.path
        const conflict = await writeRemotePage(vault, manifest, full, relative)
        if (conflict) {
          result.conflicts.push(`${previousPath} 更新失败：${conflict}`)
          continue
        }
        // The local copy is unchanged in this branch, so the old path is safe to remove.
        if (moved) await fs.unlink(vaultPath(vault, previousPath)).catch(() => {})
        result.pulled++
        await saveManifest(vault, manifest)
        if (!localChanged) continue
      } else {
        const previousPath = entry.path
        const target = vaultPath(vault, relative)
        await ensureDir(path.dirname(target))
        try {
          await fs.rename(vaultPath(vault, previousPath), target)
        } catch {
          await fs.copyFile(vaultPath(vault, previousPath), target)
          await fs.unlink(vaultPath(vault, previousPath))
        }
        entry.path = relative
        result.moved++
        await saveManifest(vault, manifest)
        if (!localChanged) continue
      }
    }

    if (localChanged) {
      const pushed = await pushLocal(api, page, local)
      if (pushed.conflict) {
        const full = await fullPage(page.id)
        const conflictPath = await writeConflict(vault, full)
        result.conflicts.push(`${entry.path}（服务器版本：${conflictPath}）`)
        entry.conflict = true
        await saveManifest(vault, manifest)
        continue
      }
      const response = pushed.response!
      const currentRaw = await fs.readFile(vaultPath(vault, entry.path), 'utf8').catch(() => null)
      if (currentRaw === local.raw) {
        const doc = htmlToDoc(response.content ?? docToHtml(local.doc))
        const markdown = pageToMarkdown(local.title, doc)
        await atomicWrite(vaultPath(vault, entry.path), buildVaultMarkdown(markdown, {
          id: page.id,
          revision: response.revision,
          icon: local.icon,
        }))
        manifest.pages[key] = {
          path: entry.path,
          revision: response.revision,
          hash: semanticHash(local.title, doc, local.icon),
          icon: local.icon,
        }
      } else {
        // The user saved again while the request was in flight; keep that edit dirty.
        manifest.pages[key] = { ...entry, revision: response.revision }
      }
      result.pushed++
      await saveManifest(vault, manifest)
    }
  }

  // Pages deleted on the server: preserve the local copy in .zhixu/trash.
  for (const [key, entry] of Object.entries({ ...manifest.pages })) {
    const id = Number(key)
    if (remoteById.has(id)) continue
    const local = await readLocalPage(vault, entry.path)
    if (!local) {
      delete manifest.pages[key]
      await saveManifest(vault, manifest)
      continue
    }
    if (local.hash === entry.hash) {
      const trashRelative = normalizeRel(`.zhixu/trash/${Date.now()}/${entry.path}`)
      const target = vaultPath(vault, trashRelative)
      await ensureDir(path.dirname(target))
      try {
        await fs.rename(vaultPath(vault, entry.path), target)
      } catch {
        await fs.copyFile(vaultPath(vault, entry.path), target)
        await fs.unlink(vaultPath(vault, entry.path))
      }
      delete manifest.pages[key]
      await saveManifest(vault, manifest)
      result.trashed++
      result.warnings.push(`服务器已删除 ${entry.path}，本地文件已移到 ${trashRelative}`)
    } else {
      result.warnings.push(`服务器已删除 ${entry.path}，但本地有未同步修改，已保留`)
    }
  }

  const tracked = new Set(Object.values(manifest.pages).map((entry) => entry.path))
  const newFiles = (await listMarkdown(vault)).filter((relative) => !tracked.has(relative))
  if (newFiles.length) {
    result.warnings.push(`以下本地新文件尚未同步（新建页面将在后续版本支持）：${newFiles.join('、')}`)
  }

  manifest.lastSyncAt = new Date().toISOString()
  await saveManifest(vault, manifest)
  return result
}

export function formatResult(result: SyncResult, quietIfEmpty = false): string | null {
  const changed = result.pulled + result.pushed + result.restored + result.moved + result.trashed
  if (quietIfEmpty && !changed && !result.conflicts.length && !result.warnings.length) return null
  const parts: string[] = []
  if (result.pulled) parts.push(`拉取 ${result.pulled}`)
  if (result.pushed) parts.push(`推送 ${result.pushed}`)
  if (result.restored) parts.push(`恢复 ${result.restored}`)
  if (result.moved) parts.push(`移动 ${result.moved}`)
  if (result.trashed) parts.push(`移入回收站 ${result.trashed}`)
  if (result.conflicts.length) parts.push(`冲突 ${result.conflicts.length}`)
  const lines = [`[sync] ${parts.length ? parts.join('，') : '已是最新'}`]
  for (const warning of result.warnings) lines.push(`[warn] ${warning}`)
  for (const conflict of result.conflicts) lines.push(`[conflict] ${conflict}`)
  return lines.join('\n')
}

/** Runs a first sync, then syncs on local changes and polls the server every 30 seconds. */
export async function watchVault(vault: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  const run = async (quiet: boolean) => {
    if (running) return
    running = true
    try {
      const output = formatResult(await syncOnce(vault), quiet)
      if (output) console.log(output)
    } catch (error) {
      console.error(`[sync] ${errorMessage(error)}`)
    } finally {
      running = false
    }
  }

  await run(false)

  const ignored = (file: string) => {
    const relative = path.relative(vault, file)
    if (!relative) return false
    return relative.split(path.sep).some((part) => part === '.zhixu' || part === '.git' || part === 'node_modules' || part.startsWith('.'))
  }
  const watcher = chokidar.watch(vault, {
    ignored,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
  })
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void run(true), 800)
  }
  watcher.on('add', schedule).on('change', schedule).on('unlink', schedule)
  const interval = setInterval(() => void run(true), 30_000)

  const stop = async () => {
    clearTimeout(timer)
    clearInterval(interval)
    await watcher.close()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
  console.log(`[sync] 监听中：${vault}（Ctrl+C 退出）`)
  await new Promise<void>(() => {})
}

/** Human-readable state without modifying the vault or the server. */
export async function status(vault: string): Promise<string> {
  const config = await loadConfig(vault)
  const api = new ApiClient(config.server, config.token)
  const manifest = await loadManifest(vault, config)
  const [me, remote] = await Promise.all([api.me(), api.manifest(config.spaceId)])
  const remoteById = new Map(remote.pages.map((page) => [page.id, page]))
  const paths = computePaths(remote.pages)

  let localChanges = 0
  let remoteChanges = 0
  let remoteMoves = 0
  let conflicts = 0
  let missing = 0
  for (const [key, entry] of Object.entries(manifest.pages)) {
    const local = await readLocalPage(vault, entry.path)
    if (!local) {
      missing++
      continue
    }
    const page = remoteById.get(Number(key))
    if (!page) {
      remoteChanges++
      continue
    }
    if (entry.conflict) {
      conflicts++
      continue
    }
    const localChanged = local.hash !== entry.hash
    const remoteChanged = page.revision !== entry.revision
    if (localChanged && remoteChanged) conflicts++
    else if (localChanged) localChanges++
    else if (remoteChanged) remoteChanges++
    else if (paths.get(Number(key)) !== entry.path) remoteMoves++
  }

  const tracked = new Set(Object.values(manifest.pages).map((entry) => entry.path))
  const newFiles = (await listMarkdown(vault)).filter((relative) => !tracked.has(relative))

  return [
    `服务器：${config.server}`,
    `空间：${config.spaceId}（${me.user?.name ?? '未知用户'}）`,
    `上次同步：${manifest.lastSyncAt || '从未'}`,
    `已跟踪页面：${Object.keys(manifest.pages).length}`,
    `本地有改动：${localChanges}`,
    `远端有更新：${remoteChanges}`,
    `远端路径变化：${remoteMoves}`,
    `未解决冲突：${conflicts}`,
    `本地缺失（下次同步会恢复）：${missing}`,
    `未跟踪的新文件：${newFiles.length}`,
  ].join('\n')
}

/**
 * Resolves a page flagged as conflicting. "local" keeps the local file and forces the next
 * sync to push it; "server" overwrites the local file with the server version.
 */
export async function resolveConflict(vault: string, pageId: number, keep: 'local' | 'server'): Promise<void> {
  const config = await loadConfig(vault)
  const api = new ApiClient(config.server, config.token)
  const manifest = await loadManifest(vault, config)
  const key = String(pageId)
  const entry = manifest.pages[key]
  if (!entry) throw new Error(`同步清单中没有页面 ${pageId}`)
  const remote = await api.manifest(config.spaceId)
  const page = remote.pages.find((item) => item.id === pageId)
  if (!page) throw new Error(`服务器上已不存在页面 ${pageId}`)

  if (keep === 'server') {
    const full = await api.page(pageId)
    const relative = computePaths(remote.pages).get(pageId)
    if (!relative) throw new Error(`无法确定页面 ${pageId} 的本地路径`)
    const oldPath = entry.path
    const conflict = await writeRemotePage(vault, manifest, full, relative)
    if (conflict) throw new Error(`写入服务器版本失败：${conflict}`)
    if (relative !== oldPath) await fs.unlink(vaultPath(vault, oldPath)).catch(() => {})
    delete entry.conflict
    await saveManifest(vault, manifest)
    return
  }

  // Empty hash never matches, so the next sync sees a local change and pushes it with the
  // freshly read server revision.
  entry.revision = page.revision
  entry.hash = ''
  delete entry.conflict
  await saveManifest(vault, manifest)
}
