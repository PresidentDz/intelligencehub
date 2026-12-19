/**
 * Exporting a board (PRD F-17, F-24, AC-27, AC-33).
 *
 * The canvas on screen only shows the viewport (with its pan and zoom), so an export draws
 * the objects into an off-screen Konva stage of their own: the content bounding box of every
 * object, viewport or not, without the selection frame, handles or any editor UI. The PNG is
 * at twice the world size; the PDF puts the same image on one A4 page.
 */
import { BOARD_FONT_FAMILY, CONNECTOR_LABEL_LINE_HEIGHT, colorWithAlpha, connectorCaps, connectorDashArray, connectorEnds, connectorGeometry,
  connectorLabelLayout, connectorObstacles, connectorVisualBounds, GROUP_FRAME, groupContentBounds, nodeBounds, nodeFontSize, nodeTextAlign, nodeTextBackground,
  nodeTextColor, nodeTextColorOpacity, nodeTextContentBox, nodeTextDecoration, nodeHasStroke, nodeStrokeDashArray,
  lineLocalEnds, nodeTextPadding, stickyColorOf, type BoardNode, type ConnectorObstacle } from './boardModel'
import { shapeGeometry } from './shapes'
import { tableRenderModel } from './boardTable'
import {
  SECTION_CAPSULE_FONT_SIZE,
  SECTION_CAPSULE_PADDING_X,
  SECTION_CAPSULE_RADIUS,
  containerKeys,
  sectionVisual,
  sectionVisualBox,
} from './boardSection'
import {
  freehandEffectiveWidth,
  freehandLocalPoints,
  freehandOpacity,
  freehandStrokeColor,
  isFreehandShape,
} from './boardBrush'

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
  /** The ratio the image was actually drawn at (may be below the requested one, see below). */
  ratio: number
  requestedRatio: number
  /** True when the pixel limit lowered the ratio (PRD F-62: 自动降档). */
  limited: boolean
  background: ExportBackground
}

/** PRD F-62: 小 / 中 / 大 are PNG at 1x / 2x / 4x of the content bounding box. */
export type ExportSizeKey = 'small' | 'medium' | 'large'
export type ExportBackground = 'white' | 'transparent'
export const EXPORT_SIZE_RATIOS: Record<ExportSizeKey, number> = { small: 1, medium: 2, large: 4 }

/** What an export size yields for a content box: the pixels the PNG will really have. */
export interface ExportPlan {
  size: ExportSizeKey
  requestedRatio: number
  ratio: number
  limited: boolean
  width: number
  height: number
  worldWidth: number
  worldHeight: number
}

/** White unless the dialog's transparent switch is on (PRD F-62). */
export function exportBackgroundFill(background: ExportBackground): string | null {
  return background === 'transparent' ? null : '#ffffff'
}

interface StageLike {
  destroy(): void
  toDataURL(config?: Record<string, unknown>): string
}

/** The box an object occupies for an export, rotation included (PRD F-15: a section adds its title capsule). */
export function exportBoxOf(node: BoardNode, obstacles?: readonly ConnectorObstacle[] | null): ExportBox {
  if (node.type === 'section') return sectionVisualBox(node)
  if (node.type === 'connector') {
    const box = connectorVisualBounds(node, obstacles)
    // A straight line has no area: the content box keeps a few pixels around it.
    return { x: box.x - 1, y: box.y - 1, width: box.width + 2, height: box.height + 2 }
  }
  return nodeBounds(node)
}

/**
 * The order the objects are drawn in (PRD F-4/F-13, F-15). Without a section it is the zIndex
 * order the export always used. With sections it follows the canvas (`BoardStage`): a section
 * frame is drawn at its own place among the top-level objects and every descendant right after
 * it, so a child is always above its section background.
 */
export function exportDrawOrder(nodes: readonly BoardNode[]): BoardNode[] {
  if (!nodes.some((node) => node.type === 'section')) {
    return [...nodes].sort((a, b) => a.zIndex - b.zIndex)
  }
  const ordered = [...nodes].sort((a, b) => a.zIndex - b.zIndex || a.localId.localeCompare(b.localId))
  const byId = new Map(ordered.map((node) => [node.localId, node]))
  const childrenOf = (parent: BoardNode) => {
    const keys = containerKeys(parent)
    return ordered.filter((node) => node.parentId != null && keys.includes(node.parentId) && node.localId !== parent.localId)
  }
  const used = new Set<string>()
  const out: BoardNode[] = []
  const visit = (node: BoardNode) => {
    if (used.has(node.localId)) return
    const current = byId.get(node.localId) ?? node
    used.add(current.localId)
    out.push(current)
    if (current.type === 'section' || current.type === 'group') {
      for (const child of childrenOf(current)) visit(child)
    }
  }
  for (const node of ordered) if (node.parentId == null) visit(node)
  for (const node of ordered) if (!used.has(node.localId)) visit(node)
  return out
}

/** The content bounding box of every object, with padding; `null` for an empty board. */
export function contentBounds(nodes: readonly BoardNode[], padding = EXPORT_PADDING): ExportBox | null {
  // A group only draws its members' frame: its own row adds no content of its own (a group
  // without members is not drawn and makes no picture).
  const obstacles = connectorObstacles(nodes)
  const boxes = nodes.filter((node) => node.type !== 'group').map((node) => exportBoxOf(node, obstacles))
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

/** The pixel size of one size option for a content box (the export dialog shows this). */
export function exportPlanForBox(box: ExportBox, size: ExportSizeKey): ExportPlan {
  const worldWidth = Math.max(1, Math.ceil(box.width))
  const worldHeight = Math.max(1, Math.ceil(box.height))
  const requestedRatio = EXPORT_SIZE_RATIOS[size]
  const ratio = exportPixelRatio(box, requestedRatio)
  return {
    size,
    requestedRatio,
    ratio,
    limited: ratio < requestedRatio - 1e-9,
    // Konva sizes the export canvas with Math.floor(size * pixelRatio): the dialog must
    // show the pixels the PNG will really have.
    width: Math.max(1, Math.floor(worldWidth * ratio)),
    height: Math.max(1, Math.floor(worldHeight * ratio)),
    worldWidth,
    worldHeight,
  }
}

/** The plan of a size option for the board's content; null for an empty board. */
export function exportPlanForNodes(
  nodes: readonly BoardNode[],
  size: ExportSizeKey,
  padding = EXPORT_PADDING,
): ExportPlan | null {
  const box = contentBounds(nodes, padding)
  return box ? exportPlanForBox(box, size) : null
}

function fillOf(node: BoardNode): string {
  return node.type === 'sticky' ? stickyColorOf(node.style) : node.style.fill ?? '#ffffff'
}

function strokeOf(node: BoardNode): string {
  return node.style.stroke ?? '#000000'
}

function strokeWidthOf(node: BoardNode): number {
  const value = Number(node.style.strokeWidth)
  return Number.isFinite(value) ? value : 2
}

function opacityOf(node: BoardNode): number {
  const value = Number(node.style.opacity)
  return Number.isFinite(value) ? value : 1
}

function drawNode(
  konva: any,
  layer: any,
  node: BoardNode,
  all: readonly BoardNode[],
  obstacles?: readonly ConnectorObstacle[],
): void {
  // The same stack as the canvas (boardModel.ts BOARD_FONT_FAMILY), so the Latin glyphs of
  // the export measure and wrap exactly like the text drawn on the canvas (D-E5-2).
  const fontFamily = BOARD_FONT_FAMILY
  if (node.type === 'section') {
    // A section frame (PRD F-4 / §5.1, F-15): the background and border (together with the
    // fill opacity), then the opaque title capsule outside the top-left corner (4px above).
    const visual = sectionVisual(node)
    layer.add(new konva.Rect({
      x: node.x,
      y: node.y,
      width: Math.max(1, node.width),
      height: Math.max(1, node.height),
      cornerRadius: visual.cornerRadius,
      fill: visual.fill ?? 'rgba(0, 0, 0, 0)',
      stroke: visual.borderColor,
      strokeWidth: visual.borderWidth,
      dash: visual.borderDash,
      opacity: visual.opacity,
      listening: false,
    }))
    if (visual.titleVisible) {
      layer.add(new konva.Rect({
        x: visual.capsule.x,
        y: visual.capsule.y,
        width: visual.capsule.width,
        height: visual.capsule.height,
        cornerRadius: SECTION_CAPSULE_RADIUS,
        fill: visual.capsuleBg,
        listening: false,
      }))
      layer.add(new konva.Text({
        x: visual.capsule.x + SECTION_CAPSULE_PADDING_X,
        y: visual.capsule.y,
        width: visual.capsuleTextWidth,
        height: visual.capsule.height,
        text: visual.title,
        fontSize: SECTION_CAPSULE_FONT_SIZE,
        fontFamily,
        fill: '#ffffff',
        align: 'left',
        verticalAlign: 'middle',
        wrap: 'none',
        ellipsis: true,
        listening: false,
      }))
    }
    return
  }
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
    // The line, its caps and the label are drawn from the same geometry as the canvas,
    // including the obstacle-avoiding route (E12).
    const routeObstacles = obstacles ?? connectorObstacles(all)
    const geometry = connectorGeometry(node, routeObstacles)
    const origin = geometry.origin
    const points = geometry.stroke.flatMap((point) => [point.x - origin.x, point.y - origin.y])
    layer.add(new konva.Line({
      x: origin.x,
      y: origin.y,
      points,
      dash: connectorDashArray(node),
      stroke: strokeOf(node),
      strokeWidth: strokeWidthOf(node),
      lineCap: 'round',
      lineJoin: 'round',
      opacity: opacityOf(node),
      listening: false,
    }))
    for (const cap of geometry.caps) {
      for (const path of cap.paths) {
        layer.add(new konva.Line({
          x: origin.x,
          y: origin.y,
          points: path.points.flatMap((point) => [point.x - origin.x, point.y - origin.y]),
          closed: path.closed,
          fill: path.fill === 'color' ? strokeOf(node) : path.fill === 'white' ? '#ffffff' : undefined,
          stroke: path.stroke ? strokeOf(node) : undefined,
          strokeWidth: path.stroke ? strokeWidthOf(node) : 0,
          lineCap: 'round',
          lineJoin: 'round',
          opacity: opacityOf(node),
          listening: false,
        }))
      }
    }
    const label = connectorLabelLayout(node, routeObstacles)
    if (label) {
      layer.add(new konva.Rect({
        x: label.box.x,
        y: label.box.y,
        width: label.width,
        height: label.height,
        cornerRadius: 4,
        fill: '#ffffff',
        listening: false,
      }))
      layer.add(new konva.Text({
        x: label.box.x + label.paddingX,
        y: label.box.y + label.paddingY,
        width: Math.max(1, label.width - label.paddingX * 2),
        height: Math.max(1, label.height - label.paddingY * 2),
        text: label.lines.join('\n'),
        fontSize: label.fontSize,
        fontFamily,
        fontStyle: label.bold ? 'bold' : 'normal',
        lineHeight: CONNECTOR_LABEL_LINE_HEIGHT,
        fill: label.color,
        align: label.align,
        verticalAlign: 'middle',
        wrap: 'none',
        listening: false,
      }))
    }
    return
  }
  const flipX = Number(node.data?.scaleX)
  const flipY = Number(node.data?.scaleY)
  const group = new konva.Group({
    x: node.x + node.width / 2,
    y: node.y + node.height / 2,
    offsetX: node.width / 2,
    offsetY: node.height / 2,
    scaleX: Number.isFinite(flipX) && flipX !== 0 ? Math.sign(flipX) : 1,
    scaleY: Number.isFinite(flipY) && flipY !== 0 ? Math.sign(flipY) : 1,
    rotation: node.rotation,
    listening: false,
  })
  if (isFreehandShape(node)) {
    // Freehand stroke (PRD F-59): the same points, width, opacity and round caps as the
    // canvas (a highlighter is 2x wide and semi-transparent).
    const points = freehandLocalPoints(node)
    const visualWidth = freehandEffectiveWidth(node)
    const stroke = freehandStrokeColor(node)
    const opacity = freehandOpacity(node)
    if (points.length === 1) {
      group.add(new konva.Circle({
        x: points[0].x, y: points[0].y, radius: Math.max(0.01, visualWidth / 2),
        fill: stroke, opacity, listening: false,
      }))
    } else {
      group.add(new konva.Line({
        points: points.flatMap((point) => [point.x, point.y]),
        stroke, strokeWidth: visualWidth, opacity,
        lineCap: 'round', lineJoin: 'round', listening: false,
      }))
    }
    layer.add(group)
    return
  }
  if (node.type === 'table') {
    // The table is drawn from the same render model as the canvas (PRD F-57): fills, grid
    // lines (merged cells leave no inner line) and wrapped cell text in the group frame.
    const model = tableRenderModel(node)
    for (const fill of model.fills) {
      group.add(new konva.Rect({
        x: fill.x, y: fill.y, width: Math.max(0, fill.width), height: Math.max(0, fill.height),
        fill: fill.fill, opacity: fill.opacity, listening: false,
      }))
    }
    for (const line of model.lines) {
      group.add(new konva.Line({
        points: line.points, stroke: line.stroke, strokeWidth: line.strokeWidth,
        dash: line.dash, opacity: line.opacity, lineCap: 'butt', listening: false,
      }))
    }
    for (const text of model.texts) {
      const config: Record<string, unknown> = {
        x: text.x, y: text.y, width: text.width, height: text.height,
        text: text.text, fontSize: text.fontSize, fontFamily,
        fontStyle: text.fontStyle, lineHeight: text.lineHeight, fill: text.fill,
        align: text.align, verticalAlign: text.verticalAlign, wrap: text.wrap,
        opacity: text.opacity, listening: false,
      }
      if (text.decoration) config.textDecoration = text.decoration
      group.add(new konva.Text(config))
    }
    layer.add(group)
    return
  }
  const strokeVisible = nodeHasStroke(node)
  const common = {
    fill: fillOf(node),
    stroke: strokeVisible ? strokeOf(node) : undefined,
    strokeWidth: strokeVisible ? strokeWidthOf(node) : 0,
    dash: nodeStrokeDashArray(node),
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
      dash: common.dash,
      lineCap: 'round', stroke: common.stroke, strokeWidth: common.strokeWidth, opacity: common.opacity, listening: false,
    }))
  } else if (node.subtype === 'rect' || node.subtype === 'roundRect' || node.subtype === 'roundRectFull' || node.type === 'sticky') {
    const cornerRadius = node.subtype === 'roundRect' ? 12
      : node.subtype === 'roundRectFull' ? Math.min(node.width, node.height) / 2
        : node.type === 'sticky' ? 3 : 0
    group.add(new konva.Rect({
      width: node.width,
      height: node.height,
      cornerRadius,
      ...common,
      // The note's shadow is part of the canvas drawing (BoardStage rectConfig): the exports
      // draw the same shadow so the three outputs match.
      shadowColor: node.type === 'sticky' ? 'rgba(31, 35, 41, 0.16)' : undefined,
      shadowBlur: node.type === 'sticky' ? 8 : 0,
      shadowOffsetY: node.type === 'sticky' ? 2 : 0,
    }))
  } else {
    // Every other shape of the 25 (and the old diamond) is drawn from the shared outline:
    // the same points the canvas and the Java export draw.
    const geometry = shapeGeometry(node.subtype, node.width, node.height)
    group.add(new konva.Line({
      points: geometry.outline.flatMap((point) => [point.x, point.y]),
      closed: true,
      lineJoin: 'round',
      ...common,
    }))
    for (const detail of geometry.details) {
      group.add(new konva.Line({
        points: detail.flatMap((point) => [point.x, point.y]),
        closed: false,
        dash: common.dash,
        stroke: common.stroke,
        strokeWidth: common.strokeWidth,
        opacity: common.opacity,
        lineCap: 'round',
        lineJoin: 'round',
        listening: false,
      }))
    }
  }
  if (node.text) {
    const padding = nodeTextPadding(node)
    const inBox = node.type === 'shape' || node.type === 'sticky'
    const background = nodeTextBackground(node)
    if (background) {
      const box = nodeTextContentBox(node)
      group.add(new konva.Rect({
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        fill: colorWithAlpha(background, opacityOf(node)),
        cornerRadius: 2,
        listening: false,
      }))
    }
    const config: Record<string, unknown> = {
      x: padding,
      y: padding,
      width: Math.max(10, node.width - padding * 2),
      text: node.text,
      fontSize: nodeFontSize(node),
      fontFamily,
      fontStyle: [node.style.bold ? 'bold' : '', node.style.italic ? 'italic' : ''].filter(Boolean).join(' ') || 'normal',
      lineHeight: 1.5,
      fill: colorWithAlpha(nodeTextColor(node), opacityOf(node) * nodeTextColorOpacity(node)),
      align: nodeTextAlign(node),
      // Only shapes centre their text vertically; a note's text starts at the top padding,
      // exactly like the canvas (BoardStage textConfig, D-V7-2).
      verticalAlign: node.type === 'shape' ? 'middle' : 'top',
      wrap: inBox ? 'char' : 'word',
      listening: false,
    }
    const decoration = nodeTextDecoration(node)
    if (decoration) config.textDecoration = decoration
    if (inBox) config.height = Math.max(10, node.height - padding * 2)
    group.add(new konva.Text(config))
  }
  layer.add(group)
}

/**
 * The small white dots on a connector end without a cap (PRD F-35: 有箭头端不画端点圆点).
 * The canvas draws them in a top layer; the exports draw them after every object too, so the
 * three outputs show the same connector. Sized like the canvas at 100% zoom.
 */
function drawConnectorEndDots(konva: any, layer: any, node: BoardNode): void {
  const caps = connectorCaps(node)
  const ends = connectorEnds(node)
  const dot = (point: { x: number; y: number }) => layer.add(new konva.Circle({
    x: point.x, y: point.y, radius: 3.5,
    fill: '#ffffff', stroke: strokeOf(node), strokeWidth: Math.max(1, strokeWidthOf(node)),
    listening: false,
  }))
  if (caps.start === 'none') dot(ends.from)
  if (caps.end === 'none') dot(ends.to)
}

/**
 * Draws the objects off screen and returns the PNG. The background is white unless asked
 * to be transparent (PRD F-62: the dialog's switch, off by default).
 */
export async function renderBoardPng(
  nodes: readonly BoardNode[],
  pixelRatio = 2,
  options: { background?: ExportBackground } = {},
): Promise<BoardImage | null> {
  const box = contentBounds(nodes)
  if (!box) return null
  const background: ExportBackground = options.background === 'transparent' ? 'transparent' : 'white'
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
    const fill = exportBackgroundFill(background)
    if (fill) {
      // The layer is shifted by -box.x / -box.y: this rect covers the whole exported canvas.
      layer.add(new (konva as any).Rect({
        x: box.x, y: box.y, width, height, fill, listening: false,
      }))
    }
    const ordered = exportDrawOrder(nodes)
    const obstacles = connectorObstacles(nodes)
    for (const node of ordered) drawNode(konva, layer, node, nodes, obstacles)
    for (const node of ordered) {
      if (node.type === 'connector') drawConnectorEndDots(konva, layer, node)
    }
    layer.draw()
    const ratio = exportPixelRatio(box, pixelRatio)
    const requestedRatio = Math.max(0.01, pixelRatio)
    const dataUrl = stage.toDataURL({ pixelRatio: ratio, mimeType: 'image/png' })
    return {
      dataUrl,
      width: Math.floor(width * ratio),
      height: Math.floor(height * ratio),
      worldWidth: width,
      worldHeight: height,
      ratio,
      requestedRatio,
      limited: ratio < requestedRatio - 1e-9,
      background,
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

/** Downloads the board as a PNG (PRD F-17, AC-27; F-62). Null for an empty board. */
export async function exportBoardPng(
  nodes: readonly BoardNode[],
  title: string,
  pixelRatio = 2,
  background: ExportBackground = 'white',
): Promise<BoardImage | null> {
  const image = await renderBoardPng(nodes, pixelRatio, { background })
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
