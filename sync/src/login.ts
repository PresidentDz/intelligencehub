import { hostname } from 'node:os'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { ApiClient } from './api'
import { loadConfig, manifestPath, saveConfig, saveManifest } from './config'
import type { SyncConfig, VaultManifest } from './types'
import { errorMessage, pathExists } from './util'

export interface LoginOptions {
  server?: string
  spaceId?: number
  token?: string
  username?: string
  password?: string
}

export function normalizeServer(raw: string): string {
  let value = raw.trim().replace(/\/+$/, '')
  if (!value) throw new Error('服务器地址不能为空')
  if (!/^https?:\/\//i.test(value)) {
    value = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(value) ? `http://${value}` : `https://${value}`
  }
  return value
}

async function promptText(question: string): Promise<string> {
  const rl = createInterface({ input: stdin, output: stdout })
  try {
    return (await rl.question(question)).trim()
  } finally {
    rl.close()
  }
}

/** Reads a password without echoing it when attached to a terminal. */
async function promptHidden(question: string): Promise<string> {
  if (!stdin.isTTY) return promptText(question)
  stdout.write(question)
  return new Promise((resolve, reject) => {
    const wasRaw = stdin.isRaw
    stdin.setRawMode(true)
    stdin.resume()
    stdin.setEncoding('utf8')
    let value = ''
    const cleanup = () => {
      stdin.off('data', onData)
      stdin.setRawMode(wasRaw ?? false)
      stdin.pause()
    }
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          cleanup()
          stdout.write('\n')
          resolve(value)
          return
        }
        if (char === '\u0003') {
          cleanup()
          stdout.write('\n')
          reject(new Error('已取消'))
          return
        }
        if (char === '\u007f' || char === '\b') {
          if (value) {
            value = value.slice(0, -1)
            stdout.write('\b \b')
          }
        } else {
          value += char
          stdout.write('*')
        }
      }
    }
    stdin.on('data', onData)
  })
}

function tokenName(): string {
  const name = `zhixu-sync@${hostname()}`
  return name.length > 80 ? name.slice(0, 80) : name
}

async function createToken(server: string, username: string, password: string): Promise<string> {
  let login: Response
  try {
    login = await fetch(`${server}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    throw new Error(`无法连接服务器：${server}`)
  }
  const loginData = (await login.json().catch(() => ({}))) as { error?: string }
  if (!login.ok) throw new Error(loginData.error ?? `登录失败（HTTP ${login.status}）`)

  const cookies = typeof login.headers.getSetCookie === 'function' ? login.headers.getSetCookie() : []
  const session = cookies.map((cookie) => cookie.split(';')[0]).find((cookie) => cookie.startsWith('kb_session='))
  if (!session) throw new Error('登录成功，但服务器没有返回会话 Cookie')

  const created = await fetch(`${server}/api/tokens`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: session },
    body: JSON.stringify({ name: tokenName(), expiresInDays: 365 }),
    signal: AbortSignal.timeout(30_000),
  })
  const createdData = (await created.json().catch(() => ({}))) as { error?: string; token?: string }
  if (!created.ok) {
    if (created.status === 404) throw new Error('服务器版本过旧，不支持访问令牌，请先升级知序后端')
    throw new Error(createdData.error ?? `创建访问令牌失败（HTTP ${created.status}）`)
  }
  if (!createdData.token) throw new Error('服务器没有返回访问令牌')
  return createdData.token
}

/**
 * Authenticates once, creates a long-lived personal access token, and stores it in
 * `<vault>/.zhixu/config.json`. The password is never written to disk.
 */
export async function login(vault: string, options: LoginOptions): Promise<SyncConfig> {
  const server = normalizeServer(options.server ?? process.env.KB_SERVER ?? await promptText('服务器地址（如 https://kb.example.com）: '))
  const spaceInput = options.spaceId ?? (process.env.KB_SPACE ? Number(process.env.KB_SPACE) : Number(await promptText('知识空间 ID: ')))
  if (!Number.isInteger(spaceInput) || spaceInput <= 0) throw new Error('知识空间 ID 无效')

  const configuredToken = options.token ?? process.env.KB_TOKEN
  const token = configuredToken ?? await (async () => {
    const username = options.username ?? process.env.KB_USERNAME ?? await promptText('账号: ')
    const password = options.password ?? process.env.KB_PASSWORD ?? await promptHidden('密码: ')
    if (!username) throw new Error('账号不能为空')
    if (!password) throw new Error('密码不能为空')
    return createToken(server, username, password)
  })()

  const config: SyncConfig = { server, spaceId: spaceInput, token }
  const api = new ApiClient(server, token)
  const me = await api.me()
  if (!me.user) throw new Error('访问令牌无效，请重新登录')
  await saveConfig(vault, config)
  if (!(await pathExists(manifestPath(vault)))) {
    const manifest: VaultManifest = { server, spaceId: spaceInput, lastSyncAt: '', pages: {} }
    await saveManifest(vault, manifest)
  }
  console.log(`登录用户：${me.user.name}（${me.user.username}）`)
  console.log(`空间 ID：${spaceInput}`)
  console.log(`配置已保存：${vault}/.zhixu/config.json`)
  console.log(`下一步：zhixu-sync sync --vault ${vault}`)
  return config
}

/** Re-uses an existing config for commands that only need to show status. */
export async function requireConfig(vault: string): Promise<SyncConfig> {
  try {
    return await loadConfig(vault)
  } catch (error) {
    throw new Error(errorMessage(error))
  }
}
