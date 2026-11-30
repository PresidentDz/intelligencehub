import type { RemoteExport, RemoteManifest, RemotePage } from './types'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export interface UserInfo {
  id: number
  username: string
  name: string
  role: string
  department: string
  active: boolean
}

export interface SaveResponse {
  revision: number
  updatedAt: string
  content?: string
}

/** Thin Bearer-token client for the sync endpoints. */
export class ApiClient {
  private readonly server: string
  private readonly token: string

  constructor(server: string, token: string) {
    this.server = server.replace(/\/$/, '')
    this.token = token
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.token}` }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    let response: Response
    try {
      response = await fetch(`${this.server}/api${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      })
    } catch {
      throw new ApiError(0, `无法连接服务器：${this.server}`)
    }
    const data = (await response.json().catch(() => ({}))) as { error?: string }
    if (!response.ok) {
      const message = data.error ?? `请求失败（HTTP ${response.status}）`
      if (response.status === 401) throw new ApiError(401, '访问令牌无效或已过期，请重新运行 login')
      throw new ApiError(response.status, message)
    }
    return data as T
  }

  me(): Promise<{ user: UserInfo | null }> {
    return this.request('GET', '/auth/me')
  }

  manifest(spaceId: number): Promise<RemoteManifest> {
    return this.request('GET', `/spaces/${spaceId}/manifest`)
  }

  exportSpace(spaceId: number): Promise<RemoteExport> {
    return this.request('GET', `/spaces/${spaceId}/export`)
  }

  /** Uses sync=true so pulling pages does not pollute the home page's "recently visited". */
  async page(id: number): Promise<RemotePage> {
    const data = await this.request<{ page: RemotePage }>('GET', `/pages/${id}?sync=true`)
    return data.page
  }

  save(id: number, body: { title: string; icon: string; content: string; revision: number; echoContent: boolean }): Promise<SaveResponse> {
    return this.request('PUT', `/pages/${id}`, body)
  }
}
