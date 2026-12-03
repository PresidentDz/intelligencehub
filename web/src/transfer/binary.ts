/** Image loading shared by the PDF and Word exporters. */

export interface LoadedImage {
  bytes: Uint8Array
  mime: string
  width: number
  height: number
}

const EXT_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
}

function mimeFromName(src: string): string | null {
  const match = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(src)
  return match ? EXT_MIME[match[1].toLowerCase()] ?? null : null
}

/** Browser `ImageRun` in docx and html2canvas both handle these formats. */
const DOCX_SAFE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/bmp'])

async function webpToPng(blob: Blob): Promise<Blob | null> {
  const bitmap = await createImageBitmap(blob).catch(() => null)
  if (!bitmap) return null
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    return null
  }
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise((resolve) => canvas.toBlob((png) => resolve(png), 'image/png'))
}

/**
 * Downloads an image referenced by the article. Uploaded images live on the same origin and
 * need the session cookie; external images are fetched without credentials and dropped when
 * CORS blocks them.
 */
export async function loadImage(src: string): Promise<LoadedImage | null> {
  if (!src) return null
  try {
    const url = new URL(src, location.origin)
    const response = await fetch(url.href, {
      credentials: url.origin === location.origin ? 'include' : 'omit',
    })
    if (!response.ok) return null
    let blob = await response.blob()
    let mime = blob.type || mimeFromName(src) || ''
    if (!mime.startsWith('image/')) {
      const guessed = mimeFromName(src)
      if (!guessed) return null
      mime = guessed
      blob = new Blob([await blob.arrayBuffer()], { type: mime })
    }
    if (!DOCX_SAFE.has(mime)) {
      const png = await webpToPng(blob)
      if (!png) return null
      blob = png
      mime = 'image/png'
    }
    const bitmap = await createImageBitmap(blob).catch(() => null)
    if (!bitmap) return null
    const { width, height } = bitmap
    bitmap.close()
    if (!width || !height) return null
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, width, height }
  } catch {
    return null
  }
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Replaces every <img> with a data URL so html2canvas never hits a cross-origin canvas hang. */
export async function inlineImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll('img'))
  await Promise.all(images.map(async (img) => {
    const src = img.getAttribute('src')
    if (!src || src.startsWith('data:')) return
    const loaded = await loadImage(src)
    if (loaded) img.src = await toDataUrl(new Blob([loaded.bytes as BlobPart], { type: loaded.mime }))
    await new Promise<void>((resolve) => {
      if (img.complete) resolve()
      else {
        img.addEventListener('load', () => resolve(), { once: true })
        img.addEventListener('error', () => resolve(), { once: true })
      }
    })
  }))
}
