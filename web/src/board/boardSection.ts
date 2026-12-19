/**
 * Board sections (PRD board-section-and-exit-view F-1..F-13).
 *
 * Pure model helpers: the visual constants of §5.1, the default sizes / presets, the
 * subtree and ownership rules (a child points at its container through `parentId`, the
 * link is the container's row or its negated temp id) and the hit / drop rules. Nothing
 * here touches the DOM or the Konva engine, so the rules can be unit tested in Node.
 */
import {
  boxContainsPoint,
  groupContentBounds,
  newLocalId,
  newTempId,
  nodeBounds,
  unionBox,
  type BoardNode,
  type BoardRect,
  type Point,
} from './boardModel'

export const SECTION_DEFAULT_TITLE = '分区'
export const SECTION_MAX_TITLE_LENGTH = 1024
export const SECTION_MIN_WIDTH = 120
export const SECTION_MIN_HEIGHT = 80
export const SECTION_DEFAULT_WIDTH = 640
export const SECTION_DEFAULT_HEIGHT = 400
export const SECTION_CORNER_RADIUS = 4
export const SECTION_BORDER_WIDTH = 1
export const SECTION_CAPSULE_HEIGHT = 24
export const SECTION_CAPSULE_FONT_SIZE = 12
export const SECTION_CAPSULE_PADDING_X = 8
export const SECTION_CAPSULE_RADIUS = 4
export const SECTION_CAPSULE_GAP = 4
export const SECTION_CAPSULE_MAX_WIDTH = 320
export const SECTION_DEFAULT_FILL = '#f3f5fc'
export const SECTION_DEFAULT_ACCENT = '#3370ff'
export const SECTION_NO_FILL_BORDER = '#8f959e'
export const SECTION_NO_FILL_CAPSULE = '#646a73'

export interface SectionColor {
  id: string
  name: string
  fill: string
  accent: string
}

/** The eight fill colours of PRD §5.1, in panel order. */
export const SECTION_COLORS: SectionColor[] = [
  { id: 'white', name: '白', fill: '#ffffff', accent: '#8f959e' },
  { id: 'gray', name: '灰', fill: '#f5f6f7', accent: '#8f959e' },
  { id: 'purple', name: '紫', fill: '#f5f1fd', accent: '#7b61ff' },
  { id: 'blue', name: '蓝', fill: '#f3f5fc', accent: '#3370ff' },
  { id: 'green', name: '绿', fill: '#f1f9f2', accent: '#2ea121' },
  { id: 'yellow', name: '黄', fill: '#fffcf2', accent: '#de7802' },
  { id: 'orange', name: '橙', fill: '#fff6ee', accent: '#f54a00' },
  { id: 'red', name: '红', fill: '#fff3f0', accent: '#f54a45' },
]

export interface SectionPreset {
  id: 'custom' | '16:9' | '4:3' | '1:1' | 'A4'
  label: string
  width: number
  height: number
  /** A click (no drag) places this size; any preset can also be dragged out. */
  defaultSize: boolean
}

/** The five entries of the section flyout, in PRD F-2 order. */
export const SECTION_PRESETS: SectionPreset[] = [
  { id: 'custom', label: '自定义', width: 640, height: 400, defaultSize: true },
  { id: '16:9', label: '16:9', width: 960, height: 540, defaultSize: true },
  { id: '4:3', label: '4:3', width: 800, height: 600, defaultSize: true },
  { id: '1:1', label: '1:1', width: 640, height: 640, defaultSize: true },
  { id: 'A4', label: 'A4', width: 595, height: 842, defaultSize: true },
]

export const SECTION_DEFAULT_PRESET = SECTION_PRESETS[1]

export function sectionPresetById(id: string | null | undefined): SectionPreset {
  return SECTION_PRESETS.find((preset) => preset.id === id) ?? SECTION_DEFAULT_PRESET
}

/**
 * Interaction state of the section entry (left-toolbar button + preset flyout) and whether
 * the insert tool is armed. Pure transitions so the click / hover / Esc rules can be tested
 * without the DOM.
 */
export interface SectionInsertState {
  /** The highlighted preset id (default 16:9), also used for the next placement. */
  preset: string
  /** True while a canvas click places a section (tool === 'section'). */
  armed: boolean
  /** True while the preset flyout is open. */
  flyoutOpen: boolean
}

export function initialSectionInsertState(): SectionInsertState {
  return { preset: SECTION_DEFAULT_PRESET.id, armed: false, flyoutOpen: false }
}

/** Hovering the entry only previews the presets; it never arms the insert tool. */
export function sectionHoverState(state: SectionInsertState, editable: boolean): SectionInsertState {
  if (!editable || state.flyoutOpen) return state
  return { ...state, flyoutOpen: true }
}

/**
 * Clicking the entry keeps the flyout open, keeps the current preset selected (16:9 by
 * default) and arms the insert tool, so the next canvas click places a section directly.
 * A repeated click is idempotent: it never toggles the flyout shut.
 */
export function sectionButtonClickState(state: SectionInsertState, editable: boolean): SectionInsertState {
  if (!editable) return state
  return { ...state, preset: sectionPresetById(state.preset).id, flyoutOpen: true, armed: true }
}

/** Choosing a preset in the flyout selects it, arms the tool and closes the flyout. */
export function sectionPresetSelectState(
  state: SectionInsertState,
  presetId: string | null | undefined,
  editable: boolean,
): SectionInsertState {
  if (!editable) return state
  return { preset: sectionPresetById(presetId).id, armed: true, flyoutOpen: false }
}

/** Shift+S arms the default 16:9 preset directly and closes the flyout. */
export function sectionShortcutState(state: SectionInsertState, editable: boolean): SectionInsertState {
  if (!editable) return state
  return { preset: SECTION_DEFAULT_PRESET.id, armed: true, flyoutOpen: false }
}

/**
 * A press outside the flyout closes it but keeps an armed tool: the same press on the
 * canvas must still place a section.
 */
export function sectionOutsidePressState(state: SectionInsertState): SectionInsertState {
  return state.flyoutOpen ? { ...state, flyoutOpen: false } : state
}

/**
 * Esc closes an open flyout and cancels an armed insert tool (PRD F-2「Esc 取消插入工具」).
 * Hover alone never armed the tool, so closing that flyout leaves the tool untouched.
 */
export function sectionEscapeState(state: SectionInsertState): SectionInsertState {
  if (!state.flyoutOpen && !state.armed) return state
  return { ...state, flyoutOpen: false, armed: false }
}

/** Limits a section title to the PRD maximum (1024 characters). */
export function clampSectionTitle(raw: unknown): string {
  const text = raw == null ? '' : String(raw)
  const chars = Array.from(text)
  return chars.length > SECTION_MAX_TITLE_LENGTH ? chars.slice(0, SECTION_MAX_TITLE_LENGTH).join('') : text
}

/** Clamps a width / height to the section minimum (120×80). */
export function clampSectionSize(width: number, height: number): { width: number; height: number } {
  const w = Number.isFinite(width) ? width : SECTION_MIN_WIDTH
  const h = Number.isFinite(height) ? height : SECTION_MIN_HEIGHT
  return { width: Math.max(SECTION_MIN_WIDTH, w), height: Math.max(SECTION_MIN_HEIGHT, h) }
}

/** Clamps a resize box (from `resizeBox`) to the section minimum, keeping the edges the handle moves. */
export function clampSectionResize(
  box: BoardRect,
  handle: string,
  origin: BoardRect,
): BoardRect {
  const width = Math.max(SECTION_MIN_WIDTH, box.width)
  const height = Math.max(SECTION_MIN_HEIGHT, box.height)
  const resizedWest = handle === 'w' || handle === 'nw' || handle === 'sw'
  const resizedNorth = handle === 'n' || handle === 'ne' || handle === 'nw'
  return {
    x: resizedWest ? origin.x + origin.width - width : box.x,
    y: resizedNorth ? origin.y + origin.height - height : box.y,
    width,
    height,
  }
}

export function createSectionNode(
  x: number,
  y: number,
  zIndex: number,
  options: { width?: number; height?: number; title?: string; fillColor?: string | null; fillOpacity?: number } = {},
): BoardNode {
  const size = clampSectionSize(
    options.width ?? SECTION_DEFAULT_WIDTH,
    options.height ?? SECTION_DEFAULT_HEIGHT,
  )
  const title = options.title === undefined ? SECTION_DEFAULT_TITLE : clampSectionTitle(options.title)
  return {
    localId: newLocalId('sec'),
    serverId: null,
    tempId: newTempId(),
    type: 'section',
    subtype: 'section',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(size.width),
    height: Math.round(size.height),
    rotation: 0,
    zIndex,
    text: '',
    style: {},
    data: {
      title,
      fillColor: options.fillColor === undefined ? SECTION_DEFAULT_FILL : options.fillColor,
      fillOpacity: options.fillOpacity === undefined ? 1 : clampSectionOpacity(options.fillOpacity),
    },
    parentId: null,
  }
}

export function clampSectionOpacity(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(0, Math.min(1, value))
}

export function sectionTitle(node: Pick<BoardNode, 'data'>): string {
  const raw = node.data?.title
  return typeof raw === 'string' ? raw : ''
}

/** The fill colour of a section; `null` means 无填充. */
export function sectionFillColor(node: Pick<BoardNode, 'data'>): string | null {
  const raw = node.data?.fillColor
  if (raw === null) return null
  if (typeof raw === 'string') return raw.trim() ? raw : null
  return SECTION_DEFAULT_FILL
}

/** Opacity (0..1) of the background and border; the capsule is always opaque. */
export function sectionFillOpacity(node: Pick<BoardNode, 'data'>): number {
  const raw = node.data?.fillOpacity
  if (raw === undefined || raw === null) return 1
  const value = Number(raw)
  return Number.isFinite(value) ? clampSectionOpacity(value) : 1
}

export function sectionOpacityPercent(node: Pick<BoardNode, 'data'>): number {
  return Math.round(sectionFillOpacity(node) * 100)
}

export function sectionColorOf(fill: string | null): SectionColor | null {
  if (!fill) return null
  const lower = fill.toLowerCase()
  return SECTION_COLORS.find((color) => color.fill.toLowerCase() === lower) ?? null
}

export interface SectionVisual {
  title: string
  titleVisible: boolean
  fill: string | null
  accent: string
  capsuleBg: string
  borderColor: string
  borderWidth: number
  borderDash: number[] | undefined
  opacity: number
  cornerRadius: number
  capsule: BoardRect
  capsuleTextWidth: number
}

/** The complete visual description of a section (shared by the canvas and tests). */
export function sectionVisual(node: BoardNode): SectionVisual {
  const title = sectionTitle(node)
  const titleVisible = title.length > 0
  const fill = sectionFillColor(node)
  const color = sectionColorOf(fill)
  const noFill = fill == null
  const accent = noFill
    ? SECTION_NO_FILL_CAPSULE
    : color?.accent ?? SECTION_DEFAULT_ACCENT
  const capsuleBg = noFill ? SECTION_NO_FILL_CAPSULE : accent
  const textWidth = Math.min(
    SECTION_CAPSULE_MAX_WIDTH - SECTION_CAPSULE_PADDING_X * 2,
    Math.max(0, estimateSectionTitleWidth(title)),
  )
  const capsuleWidth = Math.min(
    SECTION_CAPSULE_MAX_WIDTH,
    Math.max(SECTION_CAPSULE_PADDING_X * 2 + textWidth, titleVisible ? 24 : 0),
  )
  return {
    title,
    titleVisible,
    fill,
    accent,
    capsuleBg,
    borderColor: noFill ? SECTION_NO_FILL_BORDER : accent,
    borderWidth: SECTION_BORDER_WIDTH,
    borderDash: noFill ? [4, 3] : undefined,
    opacity: sectionFillOpacity(node),
    cornerRadius: SECTION_CORNER_RADIUS,
    capsule: {
      x: node.x,
      y: node.y - SECTION_CAPSULE_GAP - SECTION_CAPSULE_HEIGHT,
      width: capsuleWidth,
      height: SECTION_CAPSULE_HEIGHT,
    },
    capsuleTextWidth: Math.max(1, capsuleWidth - SECTION_CAPSULE_PADDING_X * 2),
  }
}

/** A rough single-line width of the title capsule (12 px). */
export function estimateSectionTitleWidth(title: string): number {
  if (!title) return 0
  let width = 0
  for (const char of Array.from(title)) {
    const code = char.codePointAt(0) ?? 0
    // CJK and full-width glyphs are one em; Latin letters about 0.56 em.
    width += code > 0x2e80 ? SECTION_CAPSULE_FONT_SIZE : SECTION_CAPSULE_FONT_SIZE * 0.56
  }
  return Math.ceil(width)
}

/** The box a section occupies for layout / preview: the rect plus its non-empty title capsule. */
export function sectionVisualBox(node: BoardNode): BoardRect {
  const rect = nodeBounds(node)
  if (!sectionTitle(node)) return rect
  const capsule = sectionVisual(node).capsule
  return unionBox([rect, capsule])
}

/** True when `node` is a section. */
export function isSection(node: Pick<BoardNode, 'type'> | null | undefined): node is BoardNode {
  return !!node && node.type === 'section'
}

/** Every numeric id a child can use to name `container` in `parentId`. */
export function containerKeys(container: Pick<BoardNode, 'serverId' | 'tempId'>): number[] {
  const keys = new Set<number>()
  if (container.serverId != null) {
    keys.add(container.serverId)
    keys.add(-container.serverId)
  }
  if (container.tempId != null) {
    keys.add(container.tempId)
    keys.add(-container.tempId)
  }
  keys.delete(0)
  return [...keys]
}

/** The link a new child writes into `parentId` for `container`. */
export function parentLinkOf(container: Pick<BoardNode, 'serverId' | 'tempId'>): number | null {
  if (container.serverId != null) return container.serverId
  if (container.tempId != null && container.tempId < 0) return -container.tempId
  if (container.tempId != null) return container.tempId
  return null
}

/** Whether `child.parentId` names `container`. */
export function isChildOf(child: Pick<BoardNode, 'parentId' | 'localId'>, container: BoardNode): boolean {
  if (child.localId === container.localId || child.parentId == null) return false
  return containerKeys(container).includes(child.parentId)
}

/** The container (group or section) a node points at, if any. */
export function containerOf(nodes: readonly BoardNode[], node: Pick<BoardNode, 'parentId' | 'localId'>): BoardNode | null {
  if (node.parentId == null) return null
  return nodes.find((other) => other.localId !== node.localId
    && (other.type === 'group' || other.type === 'section')
    && containerKeys(other).includes(node.parentId!)) ?? null
}

/** The section a node belongs to through its parent chain (its own section excluded). */
export function owningSectionOf(nodes: readonly BoardNode[], localId: string): BoardNode | null {
  let current = nodes.find((node) => node.localId === localId)
  const seen = new Set<string>()
  while (current && current.parentId != null && !seen.has(current.localId)) {
    seen.add(current.localId)
    const parent = containerOf(nodes, current)
    if (!parent) return null
    if (parent.type === 'section') return parent
    current = parent
  }
  return null
}

/** Every descendant of `rootLocalId`, parents before children (does not include the root). */
export function descendantIds(nodes: readonly BoardNode[], rootLocalId: string): string[] {
  const root = nodes.find((node) => node.localId === rootLocalId)
  if (!root) return []
  const byLink = new Map<number, BoardNode[]>()
  for (const node of nodes) {
    if (node.parentId == null || node.localId === root.localId) continue
    const list = byLink.get(node.parentId) ?? []
    list.push(node)
    byLink.set(node.parentId, list)
  }
  const result: string[] = []
  const seen = new Set<string>([root.localId])
  const queue: BoardNode[] = [root]
  while (queue.length) {
    const parent = queue.shift()!
    for (const key of containerKeys(parent)) {
      for (const child of byLink.get(key) ?? []) {
        if (seen.has(child.localId)) continue
        seen.add(child.localId)
        result.push(child.localId)
        queue.push(child)
      }
    }
  }
  return result
}

/** Direct children of a container. */
export function directChildIds(nodes: readonly BoardNode[], container: BoardNode): string[] {
  return nodes
    .filter((node) => node.localId !== container.localId && isChildOf(node, container))
    .map((node) => node.localId)
}

/** The top-level sections of a board, ordered by zIndex (highest last). */
export function topLevelSections(nodes: readonly BoardNode[]): BoardNode[] {
  return nodes
    .filter((node) => node.type === 'section' && node.parentId == null)
    .sort((a, b) => a.zIndex - b.zIndex || a.localId.localeCompare(b.localId))
}

/**
 * The section that would own a drop at `point`: the top-level section containing the point
 * with the largest zIndex. `excludeId` skips the entity being moved.
 */
export function sectionAtPoint(
  nodes: readonly BoardNode[],
  point: Point,
  excludeId: string | null = null,
): BoardNode | null {
  const candidates = topLevelSections(nodes).filter((section) => section.localId !== excludeId
    && boxContainsPoint(nodeBounds(section), point))
  return candidates.length ? candidates[candidates.length - 1] : null
}

/** The centre used by ownership: a group counts by its whole bounding box, others by their box. */
export function entityCenter(node: BoardNode, nodes: readonly BoardNode[]): Point {
  const box = node.type === 'group' ? groupContentBounds(node, nodes) : nodeBounds(node)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/**
 * The section a moved entity should belong to after it is dropped, or `undefined` when its
 * membership must not change (a member of a group stays in its group; a section never nests).
 */
export function dropSectionTarget(
  nodes: readonly BoardNode[],
  entity: BoardNode,
  center: Point,
): { target: BoardNode | null } | undefined {
  if (entity.type === 'section') return undefined
  if (entity.parentId != null) {
    const parent = containerOf(nodes, entity)
    if (parent && parent.type === 'group') return undefined
    if (parent && parent.type === 'section') {
      const target = sectionAtPoint(nodes, center, entity.localId)
      return { target: target && target.localId !== parent.localId ? target : target?.localId === parent.localId ? parent : null }
    }
    return undefined
  }
  return { target: sectionAtPoint(nodes, center, entity.localId) }
}

/**
 * Whether a section being dropped at `center` would newly land inside another section.
 * A section whose centre already overlaps another section at the start of the drag (two
 * sections can overlap, or a pasted copy sits +24,+24 over its original) may still be moved
 * around: only entering another section from outside is refused (PRD F-9 / AC-9 ⑥).
 */
export function nestsAnotherSection(
  nodes: readonly BoardNode[],
  section: BoardNode,
  center: Point,
  startCenter?: Point,
): boolean {
  if (section.type !== 'section') return false
  const target = sectionAtPoint(nodes, center, section.localId)
  if (!target) return false
  if (startCenter) {
    const startedIn = sectionAtPoint(nodes, startCenter, section.localId)
    if (startedIn && startedIn.localId === target.localId) return false
  }
  return true
}

/** Top-level objects whose centre is inside `section` (absorbed when a section is created). */
export function sectionsToAbsorb(nodes: readonly BoardNode[], section: BoardNode): string[] {
  const box = nodeBounds(section)
  return nodes
    .filter((node) => node.localId !== section.localId && node.parentId == null && node.type !== 'section')
    .filter((node) => boxContainsPoint(box, entityCenter(node, nodes)))
    .map((node) => node.localId)
}
