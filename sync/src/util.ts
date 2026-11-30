import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

export async function pathExists(file: string): Promise<boolean> {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}

export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true })
}

/** Write through a temp file so editors and watchers never see a half-written page. */
export async function atomicWrite(file: string, data: string): Promise<void> {
  await ensureDir(path.dirname(file))
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(16).slice(2)}`
  await fs.writeFile(tmp, data, 'utf8')
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fs.rename(tmp, file)
      return
    } catch (error) {
      if (attempt === 4) {
        await fs.unlink(tmp).catch(() => {})
        throw error
      }
      // Windows can briefly hold the destination open while an editor saves it.
      await sleep(40 * (attempt + 1))
    }
  }
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`)
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function toPosix(value: string): string {
  return value.split(path.sep).join('/')
}

/** macOS stores filenames as NFD; use NFC for every manifest key and comparison. */
export function normalizeRel(value: string): string {
  return toPosix(value).normalize('NFC')
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
