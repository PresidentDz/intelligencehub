/** Remote page metadata returned by /api/spaces/{id}/manifest and /export. */
export interface RemotePage {
  id: number
  parentId: number | null
  title: string
  icon: string
  position: number
  revision: number
  updatedAt: string
  content?: string
}

export interface RemoteManifest {
  spaceId: number
  pages: RemotePage[]
}

export interface RemoteExport {
  pages: RemotePage[]
}

/** One locally tracked page. {@code hash} is the semantic hash at the last successful sync. */
export interface ManifestEntry {
  path: string
  revision: number
  hash: string
  icon: string
  /** Set when both sides changed; the page is skipped until `resolve` is run. */
  conflict?: boolean
}

export interface VaultManifest {
  server: string
  spaceId: number
  lastSyncAt: string
  pages: Record<string, ManifestEntry>
}

export interface SyncConfig {
  server: string
  spaceId: number
  token: string
}

export interface FrontMatter {
  id?: number
  revision?: number
  icon?: string
  title?: string
}
