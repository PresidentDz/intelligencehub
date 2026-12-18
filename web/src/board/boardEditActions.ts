/**
 * Edit commands shared by the keyboard shortcuts and the context menu (PRD F-20, F-16).
 *
 * Pure helpers: the style clipboard, alignment / distribution patches, flip data, rotation
 * patches and the font-size ladder. The editor turns these into store operations so each
 * command is one undo step.
 */
import {
  SHAPE_LABEL,
  nodeBounds,
  nodeCenter,
  normalizeAngle,
  rotatePoint,
  unionBox,
  type BoardNode,
  type BoardRect,
} from './boardModel'

/** The style keys every kind of object accepts (also used by the legacy side panel). */
export const BOARD_STYLE_KEYS: Record<string, string[]> = {
  shape: ['fill', 'stroke', 'strokeWidth', 'strokeStyle', 'opacity', 'color', 'fontSize', 'textAlign', 'bold', 'italic', 'underline', 'strikethrough', 'textBackground', 'textColorOpacity'],
  sticky: ['fill', 'stroke', 'strokeWidth', 'strokeStyle', 'opacity', 'color', 'fontSize', 'textAlign', 'bold', 'italic', 'underline', 'strikethrough', 'textBackground', 'textColorOpacity'],
  text: ['opacity', 'color', 'fontSize', 'textAlign', 'bold', 'italic', 'underline', 'strikethrough', 'textBackground', 'textColorOpacity'],
  connector: ['stroke', 'strokeWidth', 'opacity', 'arrow', 'lineShape', 'lineStyle', 'dash', 'startCap', 'endCap', 'labelColor', 'labelFontSize', 'labelBold', 'labelAlign'],
  table: ['fill', 'stroke', 'strokeWidth', 'strokeStyle', 'opacity', 'color', 'fontSize', 'textAlign', 'bold', 'italic', 'underline', 'strikethrough', 'textBackground', 'textColorOpacity'],
  group: ['opacity'],
}

export const FONT_SIZE_LADDER = [12, 14, 18, 24, 36, 48, 72, 96]

export interface StyleClipboard {
  sourceType: BoardNode['type']
  style: Record<string, unknown>
}

/** Takes a copy of an object's style; null for an object without style keys. */
export function copyStyleFrom(node: BoardNode): StyleClipboard | null {
  const keys = BOARD_STYLE_KEYS[node.type]
  if (!keys || !keys.length) return null
  const style: Record<string, unknown> = {}
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(node.style ?? {}, key)) {
      style[key] = JSON.parse(JSON.stringify((node.style as Record<string, unknown>)[key]))
    }
  }
  return { sourceType: node.type, style }
}

/**
 * The style keys of the clipboard that apply to `target`: all of them for the same type,
 * the shared keys for compatible types (shape ↔ sticky ↔ text).
 */
export function pasteStylePatch(clip: StyleClipboard, target: BoardNode): Record<string, unknown> {
  const allowed = new Set(BOARD_STYLE_KEYS[target.type] ?? [])
  const sourceAllowed = new Set(BOARD_STYLE_KEYS[clip.sourceType] ?? [])
  const patch: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(clip.style)) {
    if (!allowed.has(key) || !sourceAllowed.has(key)) continue
    patch[key] = JSON.parse(JSON.stringify(value))
  }
  return patch
}

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'

export interface TransformPatch {
  x?: number
  y?: number
  width?: number
  height?: number
  rotation?: number
  data?: Record<string, unknown>
}

export interface PatchItem {
  localId: string
  patch: TransformPatch
}

function movable(node: BoardNode): boolean {
  return node.type !== 'connector' && node.type !== 'group' && !node.data?.locked
}

function pickedNodes(nodes: readonly BoardNode[], selection: readonly string[]): BoardNode[] {
  const byId = new Map(nodes.map((node) => [node.localId, node]))
  return selection.map((id) => byId.get(id)).filter((node): node is BoardNode => !!node && movable(node))
}

/** Aligns the selected objects to the selection's bounding box (A-6). One patch per object. */
export function alignPatches(nodes: readonly BoardNode[], selection: readonly string[], mode: AlignMode): PatchItem[] {
  const picked = pickedNodes(nodes, selection)
  if (picked.length < 2) return []
  const boxes = new Map(picked.map((node) => [node.localId, nodeBounds(node)] as const))
  const union: BoardRect = unionBox([...boxes.values()])
  return picked.map((node) => {
    const box = boxes.get(node.localId)!
    let dx = 0
    let dy = 0
    if (mode === 'left') dx = union.x - box.x
    else if (mode === 'center') dx = union.x + union.width / 2 - (box.x + box.width / 2)
    else if (mode === 'right') dx = union.x + union.width - (box.x + box.width)
    else if (mode === 'top') dy = union.y - box.y
    else if (mode === 'middle') dy = union.y + union.height / 2 - (box.y + box.height / 2)
    else dy = union.y + union.height - (box.y + box.height)
    const patch: TransformPatch = {}
    if (Math.abs(dx) > 1e-6) patch.x = node.x + dx
    if (Math.abs(dy) > 1e-6) patch.y = node.y + dy
    return { localId: node.localId, patch }
  }).filter((item) => Object.keys(item.patch).length > 0)
}

/** Distributes the selected objects evenly between the first and last (A-6). */
export function distributePatches(nodes: readonly BoardNode[], selection: readonly string[], axis: 'h' | 'v'): PatchItem[] {
  const picked = pickedNodes(nodes, selection)
  if (picked.length < 3) return []
  const boxes = new Map(picked.map((node) => [node.localId, nodeBounds(node)] as const))
  const sorted = [...picked].sort((a, b) => {
    const ba = boxes.get(a.localId)!
    const bb = boxes.get(b.localId)!
    if (axis === 'h') return ba.x - bb.x || ba.y - bb.y
    return ba.y - bb.y || ba.x - bb.x
  })
  const first = boxes.get(sorted[0].localId)!
  const last = boxes.get(sorted[sorted.length - 1].localId)!
  const start = axis === 'h' ? first.x + first.width / 2 : first.y + first.height / 2
  const end = axis === 'h' ? last.x + last.width / 2 : last.y + last.height / 2
  const step = (end - start) / (sorted.length - 1)
  const patches: PatchItem[] = []
  for (let index = 1; index < sorted.length - 1; index += 1) {
    const node = sorted[index]
    const box = boxes.get(node.localId)!
    const center = axis === 'h' ? box.x + box.width / 2 : box.y + box.height / 2
    const target = start + step * index
    const delta = target - center
    if (Math.abs(delta) < 1e-6) continue
    patches.push({
      localId: node.localId,
      patch: axis === 'h' ? { x: node.x + delta } : { y: node.y + delta },
    })
  }
  return patches
}

/** The data patch of a horizontal / vertical flip (mirrors around the object's centre). */
export function flipDataPatch(node: BoardNode, axis: 'h' | 'v'): Record<string, unknown> | null {
  if (node.type === 'connector' || node.data?.locked) return null
  const currentX = Number(node.data?.scaleX)
  const currentY = Number(node.data?.scaleY)
  const sx = Number.isFinite(currentX) && currentX !== 0 ? Math.sign(currentX) : 1
  const sy = Number.isFinite(currentY) && currentY !== 0 ? Math.sign(currentY) : 1
  return axis === 'h' ? { scaleX: -sx } : { scaleY: -sy }
}

/** Rotates the selected objects by a multiple of 90°, around the selection centre. */
export function rotatePatches(nodes: readonly BoardNode[], selection: readonly string[], degrees: number): PatchItem[] {
  const picked = pickedNodes(nodes, selection)
  if (!picked.length) return []
  // One object turns around its own centre: its position does not change (no float drift).
  if (picked.length === 1) {
    return [{ localId: picked[0].localId, patch: { rotation: normalizeAngle(picked[0].rotation + degrees) } }]
  }
  const union = unionBox(picked.map((node) => nodeBounds(node)))
  const pivot = { x: union.x + union.width / 2, y: union.y + union.height / 2 }
  const clean = (value: number) => (Math.abs(value - Math.round(value)) < 1e-9 ? Math.round(value) : value)
  return picked.map((node) => {
    const center = nodeCenter(node)
    const next = rotatePoint(center, pivot, degrees)
    return {
      localId: node.localId,
      patch: {
        x: clean(next.x - node.width / 2),
        y: clean(next.y - node.height / 2),
        rotation: normalizeAngle(node.rotation + degrees),
      },
    }
  })
}

/** The next/previous font size on the 8-step ladder. */
export function stepFontSize(current: number, direction: 1 | -1): number {
  const value = Number.isFinite(current) && current > 0 ? current : 14
  if (direction > 0) {
    const next = FONT_SIZE_LADDER.find((size) => size > value)
    return next ?? FONT_SIZE_LADDER[FONT_SIZE_LADDER.length - 1]
  }
  const previous = [...FONT_SIZE_LADDER].reverse().find((size) => size < value)
  return previous ?? FONT_SIZE_LADDER[0]
}

/** Whether an object takes node-level text formatting (shape, note, text box). */
export function isTextStyleTarget(node: BoardNode): boolean {
  return node.type === 'shape' || node.type === 'sticky' || node.type === 'text'
}

// ---------------------------------------------------------------------------------------
// Multi-selection filter (PRD F-48, AC-46)
// ---------------------------------------------------------------------------------------
export interface SelectionFilterEntry {
  key: string
  label: string
  count: number
}

/** The object types that appear in the selected objects, with their counts (F-48). */
export function selectionFilterEntries(selectedNodes: readonly BoardNode[]): SelectionFilterEntry[] {
  const list: SelectionFilterEntry[] = []
  // Drawn strokes (freehand, the brush of the next batch) are listed as 绘画 after 连线,
  // like the Feishu filter (B3 §9.1); 所有图形 counts the library shapes.
  const shapes = selectedNodes.filter((node) => node.type === 'shape' && node.subtype !== 'freehand')
  if (shapes.length) list.push({ key: 'all-shapes', label: '所有图形', count: shapes.length })
  const subtypes = new Map<string, number>()
  for (const shape of shapes) subtypes.set(shape.subtype, (subtypes.get(shape.subtype) ?? 0) + 1)
  for (const [subtype, count] of subtypes) {
    const label = SHAPE_LABEL[subtype as keyof typeof SHAPE_LABEL] ?? subtype
    list.push({ key: `shape:${subtype}`, label, count })
  }
  const connectors = selectedNodes.filter((node) => node.type === 'connector').length
  if (connectors) list.push({ key: 'connector', label: '连线', count: connectors })
  const freehand = selectedNodes.filter((node) => node.type === 'shape' && node.subtype === 'freehand').length
  if (freehand) list.push({ key: 'shape:freehand', label: '绘画', count: freehand })
  const sticky = selectedNodes.filter((node) => node.type === 'sticky').length
  if (sticky) list.push({ key: 'sticky', label: '便签', count: sticky })
  const text = selectedNodes.filter((node) => node.type === 'text').length
  if (text) list.push({ key: 'text', label: '文本', count: text })
  const groups = selectedNodes.filter((node) => node.type === 'group').length
  if (groups) list.push({ key: 'group', label: '分组', count: groups })
  return list
}

/** The selected objects of one filter entry (empty when the type is not in the selection). */
export function filterSelectionIds(selectedNodes: readonly BoardNode[], key: string): string[] {
  if (key === 'all-shapes') {
    return selectedNodes.filter((node) => node.type === 'shape' && node.subtype !== 'freehand').map((node) => node.localId)
  }
  if (key.startsWith('shape:')) {
    const subtype = key.slice('shape:'.length)
    return selectedNodes.filter((node) => node.type === 'shape' && node.subtype === subtype).map((node) => node.localId)
  }
  if (key === 'connector' || key === 'sticky' || key === 'text' || key === 'group') {
    return selectedNodes.filter((node) => node.type === key).map((node) => node.localId)
  }
  return []
}

// ---------------------------------------------------------------------------------------
// Batch format mode (PRD F-49, AC-47)
// ---------------------------------------------------------------------------------------
export const BATCH_FORMAT_GAP = 40

export type BatchFormatAction = 'same-width' | 'same-height' | 'same-size' | 'tidy'

/** The objects a batch format action resizes / rearranges (movable boxes, not lines/groups). */
function batchTargets(nodes: readonly BoardNode[], selection: readonly string[]): BoardNode[] {
  return pickedNodes(nodes, selection).filter((node) => node.type !== 'connector' && node.type !== 'group')
}

/**
 * The baseline object of a batch format action: the selected target with the smallest x;
 * a tie is broken by the smallest y (PRD F-49).
 */
export function batchBaselineNode(nodes: readonly BoardNode[], selection: readonly string[]): BoardNode | null {
  const targets = batchTargets(nodes, selection)
  if (!targets.length) return null
  return [...targets].sort((a, b) => a.x - b.x || a.y - b.y || a.localId.localeCompare(b.localId))[0]
}

/** 同宽: every target gets the baseline's width; x/y/height unchanged. */
export function sameWidthPatches(nodes: readonly BoardNode[], selection: readonly string[]): PatchItem[] {
  const baseline = batchBaselineNode(nodes, selection)
  if (!baseline) return []
  return batchTargets(nodes, selection)
    .filter((node) => node.localId !== baseline.localId && Math.abs(node.width - baseline.width) > 1e-6)
    .map((node) => ({ localId: node.localId, patch: { width: baseline.width } }))
}

/** 同高: every target gets the baseline's height. */
export function sameHeightPatches(nodes: readonly BoardNode[], selection: readonly string[]): PatchItem[] {
  const baseline = batchBaselineNode(nodes, selection)
  if (!baseline) return []
  return batchTargets(nodes, selection)
    .filter((node) => node.localId !== baseline.localId && Math.abs(node.height - baseline.height) > 1e-6)
    .map((node) => ({ localId: node.localId, patch: { height: baseline.height } }))
}

/** 同尺寸: every target gets the baseline's width and height. */
export function sameSizePatches(nodes: readonly BoardNode[], selection: readonly string[]): PatchItem[] {
  const baseline = batchBaselineNode(nodes, selection)
  if (!baseline) return []
  const items: PatchItem[] = []
  for (const node of batchTargets(nodes, selection)) {
    if (node.localId === baseline.localId) continue
    const patch: TransformPatch = {}
    if (Math.abs(node.width - baseline.width) > 1e-6) patch.width = baseline.width
    if (Math.abs(node.height - baseline.height) > 1e-6) patch.height = baseline.height
    if (Object.keys(patch).length) items.push({ localId: node.localId, patch })
  }
  return items
}

/**
 * 整理: sorts the targets by their current centre (y first, x second), places them in
 * `ceil(sqrt(n))` columns in a grid with 40 world-unit gaps, keeps every object's size and
 * aligns the grid's top-left corner with the selection's top-left corner (PRD F-49).
 */
export function tidyPatches(nodes: readonly BoardNode[], selection: readonly string[]): PatchItem[] {
  const targets = batchTargets(nodes, selection)
  if (targets.length < 2) return []
  const byId = new Map(nodes.map((node) => [node.localId, node] as const))
  const selectedBoxes = selection
    .map((id) => byId.get(id))
    .filter((node): node is BoardNode => !!node)
    .map((node) => nodeBounds(node))
  const union = unionBox(selectedBoxes.length ? selectedBoxes : targets.map((node) => nodeBounds(node)))
  const boxes = new Map(targets.map((node) => [node.localId, nodeBounds(node)] as const))
  const sorted = [...targets].sort((a, b) => {
    const ca = nodeCenter(a)
    const cb = nodeCenter(b)
    return ca.y - cb.y || ca.x - cb.x || a.localId.localeCompare(b.localId)
  })
  const columns = Math.max(1, Math.ceil(Math.sqrt(sorted.length)))
  const rows = Math.ceil(sorted.length / columns)
  const columnWidths = new Array<number>(columns).fill(0)
  const rowHeights = new Array<number>(rows).fill(0)
  for (let index = 0; index < sorted.length; index += 1) {
    const box = boxes.get(sorted[index].localId)!
    const column = index % columns
    const row = Math.floor(index / columns)
    columnWidths[column] = Math.max(columnWidths[column], box.width)
    rowHeights[row] = Math.max(rowHeights[row], box.height)
  }
  const columnX: number[] = []
  const rowY: number[] = []
  let x = union.x
  for (let column = 0; column < columns; column += 1) {
    columnX.push(x)
    x += columnWidths[column] + BATCH_FORMAT_GAP
  }
  let y = union.y
  for (let row = 0; row < rows; row += 1) {
    rowY.push(y)
    y += rowHeights[row] + BATCH_FORMAT_GAP
  }
  const patches: PatchItem[] = []
  for (let index = 0; index < sorted.length; index += 1) {
    const node = sorted[index]
    const box = boxes.get(node.localId)!
    const column = index % columns
    const row = Math.floor(index / columns)
    const dx = columnX[column] - box.x
    const dy = rowY[row] - box.y
    const patch: TransformPatch = {}
    if (Math.abs(dx) > 1e-6) patch.x = node.x + dx
    if (Math.abs(dy) > 1e-6) patch.y = node.y + dy
    if (Object.keys(patch).length) patches.push({ localId: node.localId, patch })
  }
  return patches
}

/** The transform patches of one batch format action. */
export function batchFormatPatches(
  nodes: readonly BoardNode[],
  selection: readonly string[],
  action: BatchFormatAction,
): PatchItem[] {
  if (action === 'same-width') return sameWidthPatches(nodes, selection)
  if (action === 'same-height') return sameHeightPatches(nodes, selection)
  if (action === 'same-size') return sameSizePatches(nodes, selection)
  return tidyPatches(nodes, selection)
}
