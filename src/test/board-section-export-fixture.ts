/**
 * Browser-side fixture for src/test/board-section-export-check.mjs (PRD board-section-and-exit-view
 * F-15 / AC-15). The checker copies this file to web/src/__boardSectionExportCheck.ts for the
 * duration of the run and serves it through Vite, so the real board export (Konva PNG, jsPDF
 * PDF and the page-export placement fallback) runs in Chrome on the same sample board the Java
 * test renders (src/test/java/com/zhixu/kb/board/BoardSectionExportTest.java).
 */
import { boardPdf, contentBounds, renderBoardPng, type BoardNode } from './board/BoardExport'
import { createSectionNode, sectionVisual } from './board/boardSection'
import { replaceBoardPlaceholders } from './page/boardExportFallback'

const LONG_TITLE = '这是一个非常非常长的分区标题用于验证标题胶囊在三百二十像素处被截断且导出包围盒包含完整标题胶囊'

/** AC-15 sample: 50% section with a child, empty no-fill section, empty long-title section. */
function sampleBoard(): BoardNode[] {
  const a = {
    ...createSectionNode(0, 120, 10, { width: 420, height: 280, title: '流程 A 主分区', fillColor: '#f1f9f2', fillOpacity: 0.5 }),
    localId: 'sec-a', serverId: 1, tempId: null, parentId: null,
  }
  const child: BoardNode = {
    localId: 'child-1', serverId: 2, tempId: null,
    type: 'shape', subtype: 'rect',
    x: 80, y: 200, width: 140, height: 80, rotation: 0, zIndex: 11, text: '',
    style: { fill: '#333333', stroke: '#000000', strokeWidth: 2, opacity: 1 },
    data: {}, parentId: 1,
  }
  const b = {
    ...createSectionNode(500, 120, 12, { width: 280, height: 200, title: '空分区', fillColor: null, fillOpacity: 1 }),
    localId: 'sec-b', serverId: 12, tempId: null, parentId: null,
  }
  const c = {
    ...createSectionNode(0, 520, 13, { width: 300, height: 140, title: LONG_TITLE, fillColor: '#f3f5fc', fillOpacity: 1 }),
    localId: 'sec-c', serverId: 13, tempId: null, parentId: null,
  }
  return [a, child, b, c]
}

interface Sample {
  key: string
  world: [number, number]
  expect: [number, number, number]
}

// Two points in every section background and two in every title capsule (PRD AC-15), plus the
// child rect that must sit above the section background.
const SAMPLES: Sample[] = [
  { key: 'A background 1', world: [40, 160], expect: [248, 252, 248] },
  { key: 'A background 2', world: [380, 360], expect: [248, 252, 248] },
  { key: 'A capsule 1', world: [48, 94.5], expect: [46, 161, 33] },
  { key: 'A capsule 2', world: [48, 113.5], expect: [46, 161, 33] },
  { key: 'A child rect', world: [150, 240], expect: [51, 51, 51] },
  { key: 'B background 1', world: [560, 200], expect: [255, 255, 255] },
  { key: 'B background 2', world: [700, 280], expect: [255, 255, 255] },
  { key: 'B capsule 1', world: [526, 94.5], expect: [100, 106, 115] },
  { key: 'B capsule 2', world: [526, 113.5], expect: [100, 106, 115] },
  { key: 'C background 1', world: [40, 560], expect: [243, 245, 252] },
  { key: 'C background 2', world: [260, 640], expect: [243, 245, 252] },
  { key: 'C capsule 1', world: [12, 494.5], expect: [51, 112, 255] },
  { key: 'C capsule 2 beyond rect', world: [308, 494.5], expect: [51, 112, 255] },
  { key: 'above C capsule', world: [160, 490], expect: [255, 255, 255] },
]

const RATIO = 2

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image failed to load'))
    img.src = src
  })
}

async function toCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
  const img = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0)
  return canvas
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('blob read failed'))
    reader.readAsDataURL(blob)
  })
}

interface Box { x: number; y: number; width: number; height: number }

function pixelAt(canvas: HTMLCanvasElement, px: number, py: number): [number, number, number] {
  const data = canvas.getContext('2d')!.getImageData(px, py, 1, 1).data
  return [data[0], data[1], data[2]]
}

function near(rgb: [number, number, number], expect: [number, number, number], tolerance: number): boolean {
  return Math.max(Math.abs(rgb[0] - expect[0]), Math.abs(rgb[1] - expect[1]), Math.abs(rgb[2] - expect[2])) <= tolerance
}

function analyze(canvas: HTMLCanvasElement, box: Box) {
  const samples: Record<string, [number, number, number]> = {}
  for (const sample of SAMPLES) {
    const px = Math.floor((sample.world[0] - box.x) * RATIO)
    const py = Math.floor((sample.world[1] - box.y) * RATIO)
    samples[sample.key] = pixelAt(canvas, px, py)
  }
  // Dashed border of the no-fill section B along its top edge (world y=120, x 520..760).
  const topRow = Math.floor((120 - box.y) * RATIO)
  let borderPixels = 0
  let gapPixels = 0
  for (let row = topRow - 1; row <= topRow + 1; row++) {
    for (let px = Math.floor((520 - box.x) * RATIO); px < Math.floor((760 - box.x) * RATIO); px++) {
      const rgb = pixelAt(canvas, px, row)
      if (near(rgb, [143, 149, 158], 40)) borderPixels++
      if (row === topRow && rgb[0] >= 245 && rgb[1] >= 245 && rgb[2] >= 245) gapPixels++
    }
  }
  // Geometry relative to the bounding box: capsule A top edge and capsule C right edge (which
  // extends past the 300px section rect to 320px).
  const capsuleAColumn = Math.floor((48 - box.x) * RATIO)
  let capsuleATopRow = -1
  for (let py = 0; py < canvas.height; py++) {
    if (near(pixelAt(canvas, capsuleAColumn, py), [46, 161, 33], 60)) { capsuleATopRow = py; break }
  }
  const capsuleCRow = Math.floor((494.5 - box.y) * RATIO)
  let capsuleCRightX = -1
  for (let px = canvas.width - 1; px >= 0; px--) {
    if (near(pixelAt(canvas, px, capsuleCRow), [51, 112, 255], 60)) { capsuleCRightX = px; break }
  }
  return {
    width: canvas.width,
    height: canvas.height,
    samples,
    borderPixels,
    gapPixels,
    capsuleATopRow,
    capsuleCRightX,
  }
}

interface FallbackResult {
  rendered: number
  fallback: number
  hasImg: boolean
  text: string
  analyzed?: ReturnType<typeof analyze>
}

async function runFallback(render: (boardId: number) => Promise<string | null>, box: Box): Promise<FallbackResult> {
  const host = document.createElement('div')
  host.innerHTML = '<div data-type="board" data-board-id="7" aria-label="分区画板"></div>'
  document.body.appendChild(host)
  try {
    const result = await replaceBoardPlaceholders(host, { render })
    const img = host.querySelector('img')
    let analyzed: ReturnType<typeof analyze> | undefined
    if (img && img.getAttribute('src')) {
      const canvas = await toCanvas(img.getAttribute('src')!)
      analyzed = analyze(canvas, box)
    }
    return {
      rendered: result.rendered,
      fallback: result.fallback,
      hasImg: !!img,
      text: host.textContent ?? '',
      analyzed,
    }
  } finally {
    host.remove()
  }
}

async function run() {
  const params = new URLSearchParams(location.search)
  const resultPort = params.get('resultPort')
  const result: Record<string, unknown> = {}
  try {
    const nodes = sampleBoard()
    const box = contentBounds(nodes, 24)
    result.box = box
    result.summary = {
      capsuleA: sectionVisual(nodes[0]).capsule,
      capsuleB: sectionVisual(nodes[2]).capsule,
      capsuleC: sectionVisual(nodes[3]).capsule,
    }
    const image = await renderBoardPng(nodes, RATIO, { background: 'white' })
    if (!image || !box) throw new Error('front-end render returned nothing')
    const frontendCanvas = await toCanvas(image.dataUrl)
    result.frontend = analyze(frontendCanvas, box)
    result.frontendReported = { width: image.width, height: image.height, ratio: image.ratio }

    // PDF (AC-15 ①).
    const pdfBlob = await boardPdf(image, '分区导出')
    const pdfBytes = new Uint8Array(await pdfBlob.arrayBuffer())
    result.pdf = {
      size: pdfBlob.size,
      header: new TextDecoder().decode(pdfBytes.slice(0, 5)),
    }

    // Server export PNG (AC-15 ②), fetched from the check server and decoded like any picture.
    const backendResponse = await fetch(`http://127.0.0.1:${resultPort}/backend.png`)
    if (!backendResponse.ok) throw new Error(`backend.png ${backendResponse.status}`)
    const backendDataUrl = await blobToDataUrl(await backendResponse.blob())
    const backendCanvas = await toCanvas(backendDataUrl)
    result.backend = analyze(backendCanvas, box)

    // Page export / insert-body fallback chain (AC-15 ③): the placeholder is replaced by the
    // board picture (front-end PNG for 插入正文图片, backend PNG for page export) and contains
    // the same sections.
    result.fallbackFrontend = await runFallback(async (boardId) => (boardId === 7 ? image.dataUrl : null), box)
    result.fallbackBackend = await runFallback(async (boardId) => (boardId === 7 ? backendDataUrl : null), box)
    result.fallbackMissing = await runFallback(async () => null, box)
  } catch (error) {
    result.fatal = String(error instanceof Error ? `${error.message}\n${error.stack}` : error)
  }
  await fetch(`http://127.0.0.1:${resultPort}/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(result),
  })
}

void run()
