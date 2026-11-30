import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { SyncConfig, VaultManifest } from './types'
import { pathExists, readJson, writeJson } from './util'

export const ZHIXU_DIR = '.zhixu'

export function zhixuPath(vault: string): string {
  return path.join(vault, ZHIXU_DIR)
}

export function configPath(vault: string): string {
  return path.join(zhixuPath(vault), 'config.json')
}

export function manifestPath(vault: string): string {
  return path.join(zhixuPath(vault), 'manifest.json')
}

export async function loadConfig(vault: string): Promise<SyncConfig> {
  const config = await readJson<SyncConfig | null>(configPath(vault), null)
  if (!config) {
    throw new Error('还没有登录。请先运行：zhixu-sync login --vault <目录> --server <地址> --space <空间ID>')
  }
  if (!config.server || !config.spaceId || !config.token) throw new Error('同步配置不完整，请重新运行 login')
  return config
}

export async function saveConfig(vault: string, config: SyncConfig): Promise<void> {
  await fs.mkdir(zhixuPath(vault), { recursive: true })
  await writeJson(configPath(vault), config)
  // Best effort on Windows, where POSIX modes are ignored.
  await fs.chmod(configPath(vault), 0o600).catch(() => {})
}

export async function loadManifest(vault: string, config: SyncConfig): Promise<VaultManifest> {
  const manifest = await readJson<VaultManifest | null>(manifestPath(vault), null)
  if (!manifest) return { server: config.server, spaceId: config.spaceId, lastSyncAt: '', pages: {} }
  if (!manifest.pages) manifest.pages = {}
  if (manifest.server !== config.server || manifest.spaceId !== config.spaceId) {
    throw new Error(
      `这个文件夹已经绑定到 ${manifest.server} 的空间 ${manifest.spaceId}，` +
      `与当前配置（${config.server} / ${config.spaceId}）不一致。请换一个空文件夹，或先移除 .zhixu/manifest.json。`,
    )
  }
  return manifest
}

export async function saveManifest(vault: string, manifest: VaultManifest): Promise<void> {
  await writeJson(manifestPath(vault), manifest)
}

export async function isInitialized(vault: string): Promise<boolean> {
  return pathExists(manifestPath(vault))
}
