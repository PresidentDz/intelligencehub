/**
 * Exporting a board (PRD F-17, F-24, AC-27, AC-33).
 *
 * The canvas on screen only shows the viewport (with its pan and zoom), so an export draws
 * the objects into an off-screen Konva stage of their own: the content bounding box of every
 * object, viewport or not, without the selection frame, handles or any editor UI. The PNG is
 * at twice the world size; the PDF puts the same image on one A4 page.
 */
import { arrowHeadPoints, connectorArrow, connectorDash, connectorEndDirection, connectorPath, connectorPathBox, connectorStrokePath, GROUP_FRAME,
  groupContentBounds, nodeBounds, nodeFontSize, nodeTextAlign, nodeTextColor,
  lineLocalEnds, nodeTextPadding, stickyColorOf, type BoardNode } from './boardModel'

export const BOARD_EMPTY_MESSAGE = '画板还是空的，请先添加内容再导出'
export const BOARD_EXPORT_FALLBACK = '［画板］'
/** The largest PNG an export draws; larger boards are scaled down instead of failing. */
export const MAX_EXPORT_PIXELS = 8_000_000
export const MAX_EXPORT_SIDE = 8192
/** The padding around the content in a PNG. */
export const EXPORT_PADDING = 24
const A4_WIDTH = 595.28
const A4_HEIGHT = 841.89
const A4_MARGIN = 24

export interface ExportBox {
  x: number
  y: number
  width: number
  height: number
}

export interface BoardImage {
  dataUrl: string
  width: number
  height: number
  /** CSS pixels of the content box, before the pixel ratio was applied. */
  worldWidth: number
  worldHeight: number
}

interface StageLike {
  destroy(): void
  toDataURL(config?: Record<string, unknown>): string
}

/** The box an object occupies for an export, rotation included. */
export function exportBoxOf(node: BoardNode): ExportBox {
  if (node.type === 'connector') {
    const box = connectorPathBox(connectorPath(node))
    // A straight line has no area: the content box keeps a few pixels around it.
    return { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 }
  }
  return nodeBounds(node)
}

/** The content bounding box of every object, with padding; `null` for an empty board. */
export function contentBounds(nodes: readonly BoardNode[], padding = EXPORT_PADDING): ExportBox | null {
  // A group only draws its members' frame: its own row adds no content of its own (a group
  // without members is not drawn and makes no picture).
  const boxes = nodes.filter((node) => node.type !== 'group').map(exportBoxOf)
  if (!boxes.length) return null
  const left = Math.min(...boxes.map((box) => box.x))
  const top = Math.min(...boxes.map((box) => box.y))
  const right = Math.max(...boxes.map((box) => box.x + box.width))
  const bottom = Math.max(...boxes.map((box) => box.y + box.height))
  return { x: left - padding, y: top - padding, width: right - left + padding * 2, height: bottom - top + padding * 2 }
}

/**
 * The pixel ratio of an export: the requested one, or less when the picture would exceed a
 * browser canvas. A huge board still exports, only smaller (PRD §6.6 "超大画布").
 */
export function exportPixelRatio(box: ExportBox, requested = 2): number {
  const width = Math.max(1, box.width)
  const height = Math.max(1, box.height)
  let ratio = Math.max(0.01, requested)
  ratio = Math.min(ratio, MAX_EXPORT_SIDE / width, MAX_EXPORT_SIDE / height)
  const pixels = width * height * ratio * ratio
  if (pixels > MAX_EXPORT_PIXELS) ratio *= Math.sqrt(MAX_EXPORT_PIXELS / pixels)
  return Math.max(0.01, Math.floor(ratio * 1000) / 1000)
}

function fillOf(node: BoardNode): string {
  return node.type === 'sticky' ? stickyColorOf(node.style) : node.style.fill ?? '#ffffff'
}

function strokeOf(node: BoardNode): string {
  return node.style.stroke ?? '#1a73e8'
}

function strokeWidthOf(node: BoardNode): number {
  const value = Number(node.style.strokeWidth)
  return Number.isFinite(value) ? value : 2
}

function opacityOf(node: BoardNode): number {
  const value = Number(node.style.opacity)
  return Number.isFinite(value) ? value : 1
}

function drawNode(konva: any, layer: any, node: BoardNode, all: readonly BoardNode[]): void {
  const fontFamily = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif'
  if (node.type === 'group') {
    // The group's visible bottom (see `GROUP_FRAME`): members' box, as drawn on the canvas.
    const box = groupContentBounds(node, all)
    layer.add(new konva.Rect({
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      cornerRadius: 8,
      fill: GROUP_FRAME.fill,
      stroke: GROUP_FRAME.stroke,
      strokeWidth: GROUP_FRAME.strokeWidth,
      dash: [6, 4],
      listening: false,
    }))
    return
  }
  if (node.type === 'connector') {
    const path = connectorPath(node)
    const drawn = connectorStrokePath(node)
    const box = connectorPathBox(path)
    const points = drawn.flatMap((point) => [point.x - box.x, point.y - box.y])
    layer.add(new konva.Line({
      x: box.x,
      y: box.y,
      points,
      dash: connectorDash(node) ? [8, 6] : [],
      stroke: strokeOf(node),
      strokeWidth: strokeWidthOf(node),
      lineCap: 'round',
      lineJoin: 'round',
      opacity: opacityOf(node),
      listening: false,
    }))
    const arrow = connectorArrow(node)
    const heads: Array<{ tip: { x: number; y: number }; direction: { x: number; y: number } }> = []
    if (arrow === 'end' || arrow === 'both') {
      heads.push({ tip: path[path.length - 1], direction: connectorEndDirection(path, 'to') })
    }
    if (arrow === 'both') {
      heads.push({ tip: path[0], direction: connectorEndDirection(path, 'from') })
    }
    for (const head of heads) {
      layer.add(new konva.Line({
        x: box.x,
        y: box.y,
        points: arrowHeadPoints(head.tip, head.direction).map((value, index) =>
          (index % 2 === 0 ? value - box.x : value - box.y)),
        closed: true,
        fill: strokeOf(node),
        strokeWidth: 0,
        opacity: opacityOf(node),
        listening: false,
      }))
    }
    return
  }
  const group = new konva.Group({
    x: node.x + node.width / 2,
    y: node.y + node.height / 2,
    offsetX: node.width / 2,
    offsetY: node.height / 2,
    rotation: node.rotation,
    listening: false,
  })
  const common = {
    fill: fillOf(node),
    stroke: strokeOf(node),
    strokeWidth: strokeWidthOf(node),
    opacity: opacityOf(node),
    listening: false,
  }
  if (node.subtype === 'ellipse') {
    group.add(new konva.Ellipse({ x: node.width / 2, y: node.height / 2, radiusX: node.width / 2, radiusY: node.height / 2, ...common }))
  } else if (node.subtype === 'line') {
    // The line is exported between the ends it stores: the same ends the canvas draws it
    // from, so the export looks like the board.
    const ends = lineLocalEnds(node)
    group.add(new konva.Line({
      points: [ends.from.x, ends.from.y, ends.to.x, ends.to.y],
      lineCap: 'round', stroke: common.stroke, strokeWidth: common.strokeWidth, opacity: common.opacity, listening: false,
    }))
  } else if (node.subtype === 'diamond') {
    const w = node.width
    const h = node.height
    group.add(new konva.Line({ points: [w / 2, 0, w, h / 2, w / 2, h, 0, h / 2], closed: true, ...common }))
  } else {
    group.add(new konva.Rect({
      width: node.width,
      height: node.height,
      cornerRadius: node.subtype === 'roundRect' ? 12 : node.type === 'sticky' ? 3 : 0,
      ...common,
    }))
  }
  if (node.text) {
    const padding = nodeTextPadding(node)
    const inBox = node.type === 'shape' || node.type === 'sticky'
    const config: Record<string, unknown> = {
      x: padding,
      y: padding,
      width: Math.max(10, node.width - padding * 2),
      text: node.text,
      fontSize: nodeFontSize(node),
      fontFamily,
      fontStyle: node.style.bold ? 'bold' : 'normal',
      lineHeight: 1.5,
      fill: nodeTextColor(node),
      align: nodeTextAlign(node),
      verticalAlign: inBox ? 'middle' : 'top',
      wrap: 'word',
      listening: false,
    }
    if (inBox) config.height = Math.max(10, node.height - padding * 2)
    group.add(new konva.Text(config))
  }
  layer.add(group)
}

/** Draws the objects off screen and returns the PNG. */
export async function renderBoardPng(nodes: readonly BoardNode[], pixelRatio = 2): Promise<BoardImage | null> {
  const box = contentBounds(nodes)
  if (!box) return null
  const { loadEngine } = await import('./boardEngine')
  const { konva } = await loadEngine()
  const width = Math.max(1, Math.ceil(box.width))
  const height = Math.max(1, Math.ceil(box.height))
  const host = document.createElement('div')
  host.style.cssText = 'position:fixed;left:-200000px;top:0;pointer-events:none;opacity:0;'
  const container = document.createElement('div')
  host.appendChild(container)
  document.body.appendChild(host)
  let stage: StageLike | null = null
  try {
    stage = new (konva as any).Stage({ container, width, height }) as StageLike
    const layer = new (konva as any).Layer({ x: -box.x, y: -box.y, listening: false })
    ;(stage as any).add(layer)
    for (const node of [...nodes].sort((a, b) => a.zIndex - b.zIndex)) drawNode(konva, layer, node, nodes)
    layer.draw()
    const ratio = exportPixelRatio(box, pixelRatio)
    const dataUrl = stage.toDataURL({ pixelRatio: ratio, mimeType: 'image/png' })
    return {
      dataUrl,
      width: Math.round(width * ratio),
      height: Math.round(height * ratio),
      worldWidth: width,
      worldHeight: height,
    }
  } finally {
    stage?.destroy()
    host.remove()
  }
}

/** The PNG on one A4 page, centred, scaled to fit inside the margins. */
export async function boardPdf(image: BoardImage, title: string): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true })
  pdf.setProperties({ title: title.trim() || '画板' })
  const available = { width: A4_WIDTH - A4_MARGIN * 2, height: A4_HEIGHT - A4_MARGIN * 2 }
  const scale = Math.min(available.width / image.width, available.height / image.height)
  const width = image.width * scale
  const height = image.height * scale
  pdf.addImage(image.dataUrl, 'PNG', (A4_WIDTH - width) / 2, (A4_HEIGHT - height) / 2, width, height)
  return pdf.output('blob')
}

/** Saves a blob under `name` through a temporary link. */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** A file name safe for a download. */
export function exportFileName(title: string, extension: string): string {
  const base = (title.trim() || '画板').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
  return `${base}.${extension}`
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(',')
  if (!body) throw new Error('图片数据为空')
  const type = /data:([^;]+)/.exec(head)?.[1] ?? 'image/png'
  const binary = atob(body)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type })
}

export function imageFileName(title: string): string {
  return exportFileName(title, 'png')
}

/** Downloads the board as a PNG (PRD F-17, AC-27). Null for an empty board. */
export async function exportBoardPng(nodes: readonly BoardNode[], title: string, pixelRatio = 2): Promise<BoardImage | null> {
  const image = await renderBoardPng(nodes, pixelRatio)
  if (!image) return null
  const blob = dataUrlToBlob(image.dataUrl)
  downloadBlob(blob, exportFileName(title, 'png'))
  return image
}

/** Downloads the board as a one page A4 PDF (PRD F-17, AC-33). Null for an empty board. */
export async function exportBoardPdf(nodes: readonly BoardNode[], title: string, pixelRatio = 2): Promise<BoardImage | null> {
  const image = await renderBoardPng(nodes, pixelRatio)
  if (!image) return null
  const blob = await boardPdf(image, title)
  downloadBlob(blob, exportFileName(title, 'pdf'))
  return image
}
