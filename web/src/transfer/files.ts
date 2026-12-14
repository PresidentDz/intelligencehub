/** Browser file helpers for Markdown import/export. */

export interface PickedFile {
  /** Path relative to the selection, "/"-separated. Plain file name when files were picked individually. */
  path: string
  file: File
}

/** Opens a file or folder picker; resolves with an empty list if cancelled. */
export function pickFiles(directory: boolean): Promise<PickedFile[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    if (directory) input.webkitdirectory = true
    else input.accept = '.md,.markdown,image/png,image/jpeg,image/gif,image/webp'
    input.onchange = () =>
      resolve(Array.from(input.files ?? []).map((file) => ({ path: file.webkitRelativePath || file.name, file })))
    input.oncancel = () => resolve([])
    input.click()
  })
}

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path)

/** Reads a text file as UTF-8, falling back to GB18030 for files saved by older Chinese editors. */
export async function readText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('gb18030').decode(bytes)
  }
}

/**
 * What a page export did with its boards (`rendered` images, `fallback` placeholders). A
 * fallback says that part of the page is not in the file, so the download is reported as
 * partial and the caller shows it (PRD §6.6, EXT-1).
 */
export interface SaveNote {
  boardImages?: { rendered: number; fallback: number }
}

export interface SavedFile {
  partial: boolean
  boardImages?: { rendered: number; fallback: number }
}

function recordBoardExport(filename: string, size: number, boardImages: { rendered: number; fallback: number }): void {
  (globalThis as unknown as { __boardPageExport?: unknown }).__boardPageExport = {
    file: filename,
    size,
    ...boardImages,
  }
}

export function saveBlob(blob: Blob, filename: string, note: SaveNote = {}): SavedFile {
  if (note.boardImages) recordBoardExport(filename, blob.size, note.boardImages)
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { partial: (note.boardImages?.fallback ?? 0) > 0, ...(note.boardImages ? { boardImages: note.boardImages } : {}) }
}

interface SaveFileHandle {
  name: string
  createWritable(): Promise<{
    write(data: Blob): Promise<void>
    close(): Promise<void>
  }>
}

type ShowSaveFilePicker = (options?: { suggestedName?: string }) => Promise<SaveFileHandle>

export interface SaveTarget {
  filename: string
  /** True when the browser asked the user for a location; false means the default download folder. */
  askLocation: boolean
  write(blob: Blob, note?: SaveNote): Promise<void>
}

export function downloadTarget(filename: string): SaveTarget {
  return {
    filename,
    askLocation: false,
    write: async (blob, note) => {
      await saveBlob(blob, filename, note)
    },
  }
}

/**
 * Opens the system save dialog when the browser supports the File System Access API. The
 * dialog is opened before any async export work, while the click still counts as a user
 * gesture. Browsers without the API, or a denied picker, fall back to a normal download.
 */
export async function chooseSaveTarget(filename: string): Promise<SaveTarget | null> {
  const picker = (window as Window & { showSaveFilePicker?: ShowSaveFilePicker }).showSaveFilePicker
  if (!picker) return downloadTarget(filename)
  try {
    const handle = await picker.call(window, { suggestedName: filename })
    return {
      filename: handle.name || filename,
      askLocation: true,
      write: async (blob, note) => {
        if (note?.boardImages) recordBoardExport(handle.name || filename, blob.size, note.boardImages)
        const writable = await handle.createWritable()
        try {
          await writable.write(blob)
        } finally {
          await writable.close()
        }
      },
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null
    return downloadTarget(filename)
  }
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i

/** Turns a page title into a file name that is valid on Windows, macOS and Linux. */
export function safeName(title: string): string {
  let name = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim().slice(0, 80)
  if (!name) name = '无标题'
  return RESERVED.test(name) ? `${name}_` : name
}
