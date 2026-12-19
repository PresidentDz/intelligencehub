/**
 * The pointer state machine of a board canvas.
 *
 * It lives outside the `.vue` component on purpose. With the state inside the component, the
 * Vite dev server could hand the template and the script side two copies of the same module
 * (the component is also reachable through `BOARD_TEXT_OVERLAY` and Konva), and the two
 * copies shared no state: a press set a selection rectangle on one copy while the move
 * listener read `none` from the other. The listeners and the template now import the same
 * functions from this module, so there is only ever one state.
 *
 * The module knows geometry and the gesture at hand. It reports the result through the small
 * `BoardInteractionHost` callbacks; the board editor owns the objects, the store and the
 * history.
 */
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { pointerScreen, setPointerDown } from './boardViewport'
import { isShapeDrag, isShapeTool, shapeDragRect, type BoardShapeKind } from './shapes'
import { isConnectableTarget, snapPortAt } from './boardConnectorSnap'
import {
  ERASER_RADIUS,
  defaultBrushSettings,
  eraserHitsStroke,
  isFreehandHit,
  isFreehandShape,
  limitStrokePoints,
  scaleFreehandPoints,
  simplifyStroke,
  freehandLocalPoints,
  type BrushMode,
  type BrushPaintMode,
  type BrushSettings,
} from './boardBrush'
import {
  boxContainsPoint,
  rotatePoint,
  connectorEndNodeId,
  connectorEnds,
  connectorObstacles,
  connectorPath,
  connectorPathBox,
  connectorStrokePath,
  nearestPortToPoint,
  nodeBounds,
  nodeCenter,
  portPointOn,
  rectContains,
  rectFromPoints,
  selectionBoxOf,
  unionBox,
  resizeBox,
  normalizeAngle,
  isLineShape,
  isConnectorTool,
  lineEnds,
  lineFrameFromEnds,
  type BoardBox,
  type BoardNode,
  type BoardRect,
  type BoardTool,
  type ConnectorPort,
  type LineEnds,
  type Point,
  type ResizeHandle,
} from './boardModel'
import {
  clampSectionResize,
  descendantIds,
  owningSectionOf,
  sectionTitle,
  sectionVisual,
} from './boardSection'

export type GeometryPatch = Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation'>> & {
  /**
   * The type-private data of the object the patch moves (the ends of a drawn line). It is
   * written by an `updateData` operation of its own, in the same step as the geometry.
   */
  data?: Record<string, unknown>
}

/**
 * The pick of an end of a drawn line.
 *
 * Picking an end shows it as picked; picking the end that is already picked releases the
 * selection. The pick is a toggle, and the release happens where the pointer is.
 */
export function lineEndPick(
  active: { localId: string; index: number } | null,
  localId: string,
  index: number,
): { next: { localId: string; index: number } | null; toggleOff: boolean } {
  const toggleOff = !!active && active.localId === localId && active.index === index
  return { next: toggleOff ? null : { localId, index }, toggleOff }
}

/** A step of the board history as the selection settlement reads it (see `selectionAfterStep`). */
export interface SelectionStep {
  forward: readonly {
    type: string
    localId?: string
    payload?: Record<string, unknown>
    prior?: Record<string, unknown>
  }[]
}

/** The objects a document draws, for a selection that has to follow an undone step. */
export interface SelectionDoc {
  nodes: ReadonlyMap<string, Pick<BoardNode, 'type'>>
}

/**
 * Reads a Map through the proxy Vue puts around a document's map (`reactive`): a method taken
 * from a proxy runs with the proxy as `this`, and the native Map methods reject it ("incompatible
 * receiver"). The entries are read once in a way both Map shapes answer.
 */
export function mapEntries<T>(nodes: ReadonlyMap<string, T>): [string, T][] {
  const entries: [string, T][] = []
  const each = (nodes as unknown as { forEach?: (run: (value: T, key: string) => void) => void }).forEach
  if (typeof each === 'function') {
    try {
      each.call(nodes, (value, key) => { entries.push([key, value]) })
      return entries
    } catch {
      // not a Map the proxy can iterate: the entries below
    }
  }
  for (const [key, value] of nodes as Iterable<[string, T]>) entries.push([key, value])
  return entries
}

function typeOf(doc: SelectionDoc, key: string | undefined): string | undefined {
  if (!key) return undefined
  if (typeof doc.nodes.get === 'function') return doc.nodes.get(key)?.type
  return mapEntries(doc.nodes).find(([item]) => item === key)?.[1].type
}

/**
 * Position of a node for hit testing: origin, size, `rotation` and `scale`, with a rotated
 * or scaled frame written as the axis-aligned box it covers.
 *
 * A row keeps its rotation and scale in `data` (the node's own fields carry the unrotated
 * box). Reading only the fields made a row-turned object a 0×0 box at (0,0): an empty press
 * there hit it (and never opened a selection rectangle), and a rectangle could never contain
 * it (AC-12).
 */
export function hitBoxOf(node: Pick<BoardNode, 'type' | 'x' | 'y' | 'width' | 'height' | 'rotation' | 'data'>): BoardBox {
  const data = (node.data ?? {}) as { rotation?: unknown; scaleX?: unknown; scaleY?: unknown }
  const num = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
  const x = num(node.x, 0)
  const y = num(node.y, 0)
  const width = Math.abs(num(node.width, 0) * num(data.scaleX, 1))
  const height = Math.abs(num(node.height, 0) * num(data.scaleY, 1))
  const rotation = num(node.rotation, num(data.rotation, 0))
  if (!rotation) return { x, y, width, height }
  // Rotation is around the centre (the frame the canvas draws the object in).
  const angle = (rotation * Math.PI) / 180
  const cos = Math.abs(Math.cos(angle))
  const sin = Math.abs(Math.sin(angle))
  const coveredWidth = width * cos + height * sin
  const coveredHeight = width * sin + height * cos
  return { x: x + width / 2 - coveredWidth / 2, y: y + height / 2 - coveredHeight / 2, width: coveredWidth, height: coveredHeight }
}

/**
 * Whether a world point is inside the frame an object is drawn in (`hitBoxOf`: its origin,
 * size, rotation and `data.scale`). A group has no frame of its own: it is drawn as its
 * members, and its outline is the view of a selection (see `pressHitsNode`).
 */
export function insideObjectBox(node: BoardNode, world: Point): boolean {
  if (node.type === 'group' || node.type === 'connector') return false
  if (node.type === 'section') {
    const box = hitBoxOf(node)
    if (world.x >= box.x && world.x <= box.x + box.width && world.y >= box.y && world.y <= box.y + box.height) return true
    if (!sectionTitle(node)) return false
    const capsule = sectionVisual(node).capsule
    return world.x >= capsule.x && world.x <= capsule.x + capsule.width
      && world.y >= capsule.y && world.y <= capsule.y + capsule.height
  }
  if (isFreehandShape(node)) return isFreehandHit(node, world)
  const box = hitBoxOf(node)
  return world.x >= box.x && world.x <= box.x + box.width && world.y >= box.y && world.y <= box.y + box.height
}

/**
 * The key of the group the document draws when it does not draw it under a key the step
 * names: a member drawn under the row of its group (or under a client id the step kept as
 * its `groupId` / `copy`) still names the group object. The ties go from the step's own keys
 * to the parent the document draws: the row of the group, a member whose parent it is.
 */
function groupByMembers(doc: SelectionDoc, ops: readonly SelectionStep['forward'][number][]): string | undefined {
  const rows = new Set<string>()
  for (const op of ops) {
    if (op.type !== 'ungroup') continue
    const row = Number((op.payload as { groupId?: unknown } | undefined)?.groupId
      ?? (op.prior as { rows?: number[] } | undefined)?.rows?.[0])
    if (Number.isFinite(row)) rows.add(row > 0 ? String(row) : `-${-row}`)
  }
  const parentOf = (node: Pick<BoardNode, 'type'>): string | undefined => {
    const parentId = (node as { parentId?: unknown }).parentId
    return typeof parentId === 'number' ? String(parentId) : undefined
  }
  const entries = mapEntries(doc.nodes)
  for (const [key, node] of entries) {
    if (node.type !== 'group') continue
    if (rows.has(String((node as { serverId?: unknown }).serverId ?? ''))) return key
  }
  for (const parent of new Set(entries.map(([, node]) => parentOf(node)).filter((id): id is string => !!id))) {
    const shown = entries.find(([, node]) => node.type === 'group' && (parentOf(node) == null || parentOf(node) === parent))
    if (shown) return shown[0]
  }
  return undefined
}

function has(doc: SelectionDoc, key: string | undefined): boolean {
  if (!key) return false
  if (typeof doc.nodes.has === 'function') return doc.nodes.has(key)
  return mapEntries(doc.nodes).some(([item]) => item === key)
}

/**
 * Whether two axis-aligned rectangles overlap (touching edges count). A marquee with the
 * default "intersect" rule takes every object whose box overlaps it (PRD F-19).
 */
export function rectsOverlap(a: BoardRect, b: BoardRect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
}

/**
 * Whether a world point is on the stroke of a connection line (not on the empty box between
 * its ends): the line answers a press within 8 units of its stroke, as the canvas draws it.
 */
export function isLineHit(node: Pick<BoardNode, 'type' | 'data' | 'style' | 'x' | 'y' | 'width' | 'height'>, world: Point, nodes?: readonly BoardNode[]): boolean {
  if (node.type !== 'connector') return false
  // The line is hit on each of its segments, the same routed line the canvas draws (E12).
  const obstacles = nodes ? connectorObstacles(nodes) : undefined
  const path = connectorStrokePath(node as BoardNode, obstacles)
  for (let index = 0; index + 1 < path.length; index++) {
    const a = path[index]
    const b = path[index + 1]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length === 0) {
      if (Math.hypot(world.x - a.x, world.y - a.y) <= 8) return true
      continue
    }
    const t = Math.max(0, Math.min(1, ((world.x - a.x) * (b.x - a.x) + (world.y - a.y) * (b.y - a.y)) / (length * length)))
    if (Math.hypot(world.x - (a.x + t * (b.x - a.x)), world.y - (a.y + t * (b.y - a.y))) <= 8) return true
  }
  return false
}

/**
 * The editor's selection after undo / redo settled a step (R-a, PRD §11.12.2 and §11.17.6).
 *
 * `step` is the step the command landed. The inverse of an ungroup, an insert followed by a
 * `group` op, is the step that brings the group back; an ungroup names the group that is
 * gone. `inverse` is that step. The group the inverse brings back
 * is selected as a newly created one is, so the canvas draws its frame with the eight handles
 * and a member press still picks the group (AC-16). Without the inverse (or with it naming
 * no group) the step only drops the ids it took off the document: an ungroup, a delete or a
 * redo of a group leaves no selection pointing at an object that is gone. A step that brings
 * several groups back selects the last one (the group op's own id). `before` is the selection
 * the command started with. The undo of an ungroup selects the group even when the document
 * no longer draws it: the key comes from the group op of the inverse.
 */
export function selectionAfterStep(
  step: SelectionStep | null | undefined,
  doc: SelectionDoc,
  before: readonly string[] = [],
  inverse?: SelectionStep | null,
): string[] {
  if (!step) return [...before]
  const ops = [...step.forward, ...(inverse?.forward ?? [])]
  const adds = ops.filter((op) => op.type === 'insert')
  // The key of a group on the canvas: the group op's own id, the key the step recorded for
  // it (`prior.group`), or the row its insert is planned with (`prior.rows`, `srv<row>`).
  const groupKeys = (op: SelectionStep['forward'][number]): string[] => {
    const keys = [op.localId, op.prior?.group].filter((key): key is string => typeof key === 'string' && key.length > 0)
    const row = Number((op.prior?.rows as number[] | undefined)?.[0])
    if (Number.isFinite(row) && row > 0) keys.push(`srv${row}`)
    const id = Number(op.payload?.node && (op.payload.node as { id?: unknown }).id)
    if (Number.isFinite(id) && id < 0) keys.push(`srv${-id}`)
    return keys
  }
  const groupOps = ops.filter((op) => op.type === 'group')
  // The undo of an ungroup is an insert and a `group` op in one step; the ungroup itself
  // (`rooted`) only says which group is gone. An insert of a plain object is not a group.
  const rooted = (inverse?.forward ?? []).some((op) => op.type === 'ungroup')
  if (adds.length && groupOps.length && (rooted || (inverse?.forward ?? []).some((op) => op.type === 'group'))) {
    // An insert without a `group` op is not the undo of an ungroup; the group op of the
    // inverse is, whether the document drew the group yet or not.
    const groupOp = groupOps[groupOps.length - 1]
    const drawn = groupKeys(groupOp).find((key) => typeOf(doc, key) === 'group')
      ?? groupByMembers(doc, [...ops, ...(step.forward.some((op) => op.type === 'ungroup') ? step.forward : [])])
    const planned = groupKeys(groupOp).find((key) => has(doc, key)) ?? groupKeys(groupOp)[0]
    return [drawn ?? planned]
  }
  const gone = new Set<string>()
  for (const op of ops) {
    if (op.type !== 'ungroup' && op.type !== 'remove') continue
    for (const id of [op.localId, op.prior?.group, ...(op.payload?.nodeIds as string[] | undefined ?? [])]) {
      if (typeof id === 'string' && id.length) gone.add(id)
    }
  }
  if (!gone.size) return [...before]
  // A deleted group is gone from the document: the redo of an ungroup removes it and its
  // selection. The insert of an undone new object is removed by its `undoRemove`, not here.
  return before.filter((localId) => !gone.has(localId))
}

/**
 * The placement of a resize handle of `size` centred on the point `resizeHandles` reports.
 * A Konva rect sits with its top-left at `x + width / 2 - offsetX`: the offset is 0, so the
 * centre of the drawn rect is the point itself. A positive half-size offset drew it half a
 * size up and left of the corner, so a press on the drawn centre missed the handle (D1).
 * The tests pin it here; `BoardStage.handleConfigAt` spreads it into its rect config.
 */
/**
 * The handle a press at `at` grabs, if any (AC-29). A handle is the round spot drawn at its
 * point; a press belongs to the handle whose spot it is closest to, among the spots it is
 * within `radius` of. The first spot within a square box instead made a press on the centre
 * of a small selected object a resize by whichever corner came first.
 */
export function nearestHandleAt(
  spots: readonly { handle: ResizeHandle; x: number; y: number }[],
  at: Point,
  radius: number,
  covered: (spot: { handle: ResizeHandle; x: number; y: number }) => boolean = () => false,
): { handle: ResizeHandle; x: number; y: number } | null {
  let best: { handle: ResizeHandle; x: number; y: number } | null = null
  let bestDistance = Infinity
  for (const spot of spots) {
    const distance = Math.hypot(at.x - spot.x, at.y - spot.y)
    if (distance - radius > 0) continue
    if (covered(spot)) continue
    if (distance < bestDistance) {
      best = spot
      bestDistance = distance
    }
  }
  return best
}

/**
 * The object a press on the canvas reaches: the one drawn last among the objects whose box
 * contains the point. The canvas draws its objects in `nodes` order, and the topmost one of
 * a point decides what its press picks (AC-18). The list is not to be trusted for a press
 * that lands on two objects: the z is what the rows say the order is, also after a reload.
 */
export function pressTargetAt(nodes: readonly BoardNode[], world: Point): BoardNode | null {
  const list = [...nodes]
  const hits: BoardNode[] = []
  list.forEach((node) => {
    if (node.type === 'connector') return
    if (node.type === 'section') {
      if (!insideObjectBox(node, world)) return
      hits.push(node)
      return
    }
    if (isFreehandShape(node)) {
      if (!isFreehandHit(node, world)) return
    } else {
      const box = selectionBoxOf(node, list)
      if (!boxContainsPoint(box, world)) return
    }
    hits.push(node)
  })
  // A child of a section (even through a group) is drawn above the section background and
  // takes the press before its section (PRD F-7 / F-9).
  const usable = hits.filter((node) => node.type !== 'section'
    || !hits.some((other) => other.localId !== node.localId && owningSectionOf(list, other.localId)?.localId === node.localId))
  let target: BoardNode | null = null
  let targetIndex = -1
  let top = -Infinity
  usable.forEach((node) => {
    const index = list.indexOf(node)
    if (!target || node.zIndex > top || (node.zIndex === top && index > targetIndex)) {
      target = node
      targetIndex = index
      top = node.zIndex
    }
  })
  return target
}

/**
 * An object's place in the drawing: the rows' `zIndex`, ties broken by local id. Two objects of
 * the same z keep one order however the list arrives (a board read again orders its rows by
 * row, not by z).
 */
export function orderOf(node: BoardNode): number {
  return node.zIndex
}

/**
 * The objects in the order they are drawn, topmost last: by `zIndex`, ties by local id. The
 * canvas draws a later child on top, so the last object of the list is the one a press in an
 * overlap reaches. A list already in that order is returned as it is (a new array would redraw
 * the canvas on every read).
 */
export function drawOrder(nodes: readonly BoardNode[]): BoardNode[] {
  const list = [...nodes]
  const ordered = (a: BoardNode, b: BoardNode) => orderOf(a) - orderOf(b) || a.localId.localeCompare(b.localId)
  for (let index = 1; index < list.length; index += 1) {
    if (ordered(list[index - 1], list[index]) > 0) return list.sort(ordered)
  }
  return list
}

/**
 * The placement of a resize handle of `size` centred on the point `resizeHandles` reports.
 * Konva draws a rect from its local origin to (width, height) and maps local points to
 * `(x, y) + R * (local - offset)`: with `x/y` on the handle point and a half-size offset the
 * square is centred on the point (it spans `point ± size/2`) and a rotated object turns it
 * around that point instead of its top-left corner (E11). A zero offset drew the square half
 * a size down and right of the point, reaching `size` px outside the frame and overlapping
 * the outward quick create dots; a press on the drawn spot also missed the handle.
 * The tests pin it here; `BoardStage.handleConfigAt` spreads it into its rect config.
 */
export function handleRectAt(point: Point, size: number): { x: number; y: number; width: number; height: number; offsetX: number; offsetY: number } {
  return { x: point.x, y: point.y, width: size, height: size, offsetX: size / 2, offsetY: size / 2 }
}

/**
 * The eight handle points of a selection, in world coordinates (AC-14). For a single object
 * they are the corners of its box — SE = (x + width, y + height), NW = (x, y) for an
 * unrotated box — and for a group or several objects the corners of the selection frame. A
 * rotated object's points are turned around its centre. The canvas draws and hit-tests a
 * handle at exactly these points (`handleRectAt`), so a press on the drawn centre starts the
 * resize of the matching corner (D1).
 */
export function resizeHandlePoints(
  nodes: BoardNode[],
  selection: BoardBox | null,
  boundsOf: (node: BoardNode) => BoardBox,
  centerOf: (node: BoardNode) => Point,
): { handle: ResizeHandle; x: number; y: number }[] {
  if (!selection || nodes.length !== 1) {
    if (!selection || nodes.length < 2) return []
    return sidePoints(selection)
  }
  const node = nodes[0]
  // A locked object has no handles (AC-32).
  if (node.data?.locked) return []
  // A drawn line has two ends and nothing else: the dots on its ends are the handles,
  // and they sit on the ends the line is drawn between. They are read from the same
  // geometry the canvas draws the line from, so a dot can never drift away from the
  // line it belongs to.
  if (isLineShape(node)) {
    const ends = lineEnds(node)
    return [
      { handle: 'nw', x: ends.from.x, y: ends.from.y },
      { handle: 'se', x: ends.to.x, y: ends.to.y },
    ]
  }
  // A selected line's handles are drawn on its ends (its box is the selection frame); a
  // group's frame is the frame of its members; an object's is its own box.
  const frame = node.type === 'connector' || node.type === 'group' ? selection : boundsOf(node)
  const points = sidePoints(frame)
  if (node.rotation) return points.map((point) => ({ handle: point.handle, ...rotatePoint(point, centerOf(node), node.rotation) }))
  return points
}

function sidePoints(box: BoardBox): { handle: ResizeHandle; x: number; y: number }[] {
  const midX = box.x + box.width / 2
  const midY = box.y + box.height / 2
  const right = box.x + box.width
  const bottom = box.y + box.height
  return [
    { handle: 'nw', x: box.x, y: box.y },
    { handle: 'n', x: midX, y: box.y },
    { handle: 'ne', x: right, y: box.y },
    { handle: 'e', x: right, y: midY },
    { handle: 'se', x: right, y: bottom },
    { handle: 's', x: midX, y: bottom },
    { handle: 'sw', x: box.x, y: bottom },
    { handle: 'w', x: box.x, y: midY },
  ]
}

export interface BoardInteractionHost {
  /** The live objects of the board. */
  nodes(): BoardNode[]
  editable(): boolean
  /** True when the canvas is in read-only mode: selection/pan/zoom only, no edits. */
  readOnly?(): boolean
  /** Whether the `···` precise selection pref is on (full containment marquee). */
  preciseSelection?(): boolean
  tool(): BoardTool
  scale(): number
  pan(): Point
  /** The selection the editor knows; the canvas reports its own through `setSelection`. */
  selected(): string[]
  setSelection(next: string[]): void
  /** The pointer in board (world) coordinates. */
  pointer(): Point | null
  /**
   * The pointer in the stage's own screen pixels (independent of the current pan and zoom).
   * A pan reads its delta from this frame so that applying the pan does not feed back into
   * the next move's world coordinates. Optional: a host that does not provide it falls back
   * to the world pointer (the unit tests drive a fixed world pointer).
   */
  screenPoint?(): Point | null
  emitTransform(payload: { localId: string; patch: GeometryPatch; items?: { localId: string; patch: GeometryPatch }[]; skipIds?: string[] }): void
  /**
   * Shows a whole drag before it is reported. The reported event carries one patch per
   * object, and the store only records the fields that differ: the frame has to be drawn
   * from the gesture itself, not from a copy of the objects that is updated later.
   */
  previewDrag?(items: { localId: string; patch: GeometryPatch }[]): void
  /**
   * The start of a drag: the point the pointer was pressed at and the objects it moves.
   * `null` forgets the start: a handle press that took over the press of a drag is not a
   * move, and the editor must not replay the drag's positions at its release (D1).
   */
  startDrag?(payload: { start: Point; items: { localId: string; patch: { x: number; y: number } }[] } | null): void
  emitGestureStart(): void
  emitGestureEnd(): void
  emitCreate(kind: BoardTool, at: Point, box?: BoardRect | null): void
  emitCreateConnector(payload: {
    from: Point
    fromLocalId: string | null
    to: Point
    toLocalId: string | null
    fromPort?: ConnectorPort | null
    toPort?: ConnectorPort | null
  }): void
  emitAttachConnector(payload: {
    connectorId: string
    end: 'from' | 'to'
    targetId: string | null
    point?: Point | null
    port?: ConnectorPort | null
  }): void
  /** The brush sub-tool and its pen / highlighter settings (PRD F-58, F-59). */
  brush?(): BrushSettings
  /** A finished freehand stroke drawn with the pen or highlighter (one insert, F-59). */
  emitCreateFreehand?(payload: { points: Point[]; mode: BrushPaintMode; color: string; width: number }): void
  /** The whole freehand strokes crossed by one eraser drag (one remove, F-60). */
  emitEraseFreehand?(localIds: string[]): void
  emitViewChange(payload: { scale: number; pan: Point }): void
  /** A press started a drag of the selection; the editor may start its undo step now. */
  emitMoveStart(): void
  /**
   * Whether steps started by the gestures of this canvas are recorded when the pointer is
   * released. A press on a shape ends its move in Konva before the release reaches the
   * canvas listener, so those steps stay open until then; a step without a pointer
   * gesture is recorded at once.
   */
  delaySteps?(): boolean
  /**
   * Whether a pointer gesture of this canvas is still held down. Two canvases listen to the
   * window's release; a click elsewhere in the page must only end the gesture that the
   * press started, not one that belongs to another canvas.
   */
  pointerHeld?(): boolean
  /** The mount this state machine belongs to (see `listenCanvasRelease`). */
  canvas?: string
}

/** How close (in screen pixels) the pointer has to be to a connection end to grab it. */
export const ENDPOINT_GRAB = 9
/** The side of a resize handle, in screen pixels (see `handleAt`). */
export const HANDLE_SIZE = 9

type Interaction =
  | { kind: 'none' }
  | { kind: 'pan'; startWorld: Point; startPan: Point; startScreen?: Point | null }
  | { kind: 'move'; startWorld: Point; origins: { localId: string; x: number; y: number }[]; changed: boolean }
  | { kind: 'marquee'; startWorld: Point; box: BoardRect; base: string[]; contain: boolean; moved: boolean }
  /**
   * `handleBox` is the box the drag produced when the handle was pressed: the moves of the
   * gesture only move it (see `resizeTrackOf`).
   */
  | {
      kind: 'resize'
      localId: string
      handle: ResizeHandle
      origin: BoardBox
      /** The size the drag produces: the size of the box when the handle was pressed. */
      startSize: BoardBox
      /** The rotation of a box that is resized alone (the common box is not rotated). */
      rotation?: number
      /**
       * The ends of a drawn line, when the drag moves one of them. A line has no box to
       * resize: one of its ends follows the pointer and the other one stays where it is,
       * in any direction (the end may even swing over the other one).
       */
      line?: {
        /** The ends of the line when the drag began, in world coordinates. */
        ends: LineEnds
        /** Which end the press grabbed: 0 is the first end, 1 the second one. */
        index: number
        /** The offset between the pointer and the grabbed end when the press happened. */
        grab: Point
        /** The press was a second one on the end that was picked: it releases the selection. */
        toggleOff: boolean
      }
      /** Whether the drag has changed the object yet. */
      changed?: boolean
      /** The objects a common-box resize changes, with their boxes at its start. */
      handleObjects?: { localId: string; box: BoardBox }[]
      /** The objects whose size was written when the handle was pressed. */
      handleLocalIds?: string[]
      /** The local points of a freehand stroke when the drag began (scaled with the box). */
      freehandPoints?: Point[]
      /** Starting points / boxes of every freehand object in a common-box resize. */
      freehandStarts?: Record<string, { points: Point[]; box: BoardBox }>
    }
  | {
      kind: 'rotate'
      localId: string
      center: Point
      startAngle: number
      startRotation: number
      /** For several objects: their boxes when the rotation started. */
      multiBox?: BoardBox
      multiOrigins?: { localId: string; center: Point; width: number; height: number; rotation: number }[]
    }
  | {
      kind: 'connect'
      connectorId: string
      end: 'from' | 'to'
      fromLocalId: string | null
      toLocalId: string | null
      /** The point of the end that is not dragged, as it was when the drag began. */
      otherEnd: Point | null
      /** The connection point the dragged end snaps to now (PRD F-38). */
      targetId: string | null
      targetPort: ConnectorPort | null
      moved: boolean
    }
  | {
      kind: 'draw-connector'
      from: Point
      fromLocalId: string | null
      fromPort: ConnectorPort | null
      to: Point
      targetId: string | null
      targetPort: ConnectorPort | null
      moved: boolean
    }
  | {
      kind: 'draw-shape'
      tool: BoardShapeKind | 'table' | 'section'
      startWorld: Point
      current: Point
      moved: boolean
    }
  | {
      kind: 'draw-brush'
      mode: BrushMode
      /** Points of the pen / highlighter stroke being drawn (world coordinates). */
      points: Point[]
      /** Trail of the eraser pointer (world coordinates). */
      eraserPath: Point[]
      color: string
      width: number
      last: Point
      pointer: Point
      moved: boolean
    }

/** Shared by every mount (the preview and the editor): a click is one gesture, not two. */
let pressedByNative = false
let nativePress = false
/**
 * Identifies the mount (the canvas) a press belongs to. One canvas can be replaced while
 * its drag is still held down (the editor remounts after a reload, or a hot update swaps
 * the component); the release then reaches the new mount, and the flags a later press of
 * that new mount sets must not end the drag the old mount started.
 */
let pressedByCanvas: string | null = null

/** Clears the press a canvas no longer owns (its mount is gone). Used by the browser check. */
export function releaseCanvasPress(): void {
  pressedByCanvas = null
}

/**
 * Where the native press of a canvas landed, in world coordinates. Konva hears the press
 * after the native listener of the canvas and hands its handlers the position of the
 * previous *move*: a press on the corner handle or near it would start a move of the object
 * from an older point (D1). The canvas records the exact press here and every handler of
 * that press reads it; a press without a position (a remote or synthetic one) falls back to
 * the event.
 */
let pressAt: Point | null = null
export function setPressPoint(point: Point | null): void {
  pressAt = point ? { ...point } : null
}
export function pressPoint(): Point | null {
  return pressAt ? { ...pressAt } : null
}

/** A handle of a selection box: its place, the rotation of the box and the ratio it keeps. */
export interface SelectionHandle {
  handle: ResizeHandle
  x: number
  y: number
  rotation: number
  /** The place of the rotation handle, when the selection has one. */
  rotate?: Point
}

/**
 * The handle a world point grabs. The handles are drawn on the corners and the sides of the
 * selection frame and on the rotation handle above it; a press within half a handle plus a
 * few pixels is on it. The object under the pointer comes first in Konva, and the corner
 * handle of a selected object sits on the corner of the object: the canvas asks this before
 * it lets the object start a move (D1).
 */
export function handleAt(
  point: Point,
  handles: readonly SelectionHandle[],
  scale: number,
): { kind: 'resize'; handle: ResizeHandle } | { kind: 'rotate' } | null {
  const tolerance = (HANDLE_SIZE / 2 + 4) / (scale > 0 ? scale : 1)
  const near = (spot: Point) => Math.abs(spot.x - point.x) <= tolerance && Math.abs(spot.y - point.y) <= tolerance
  const rotation = handles.find((item) => item.rotate && near(item.rotate))
  if (rotation) return { kind: 'rotate' }
  const resize = handles.find((item) => near(item))
  return resize ? { kind: 'resize', handle: resize.handle } : null
}

export interface CanvasRelease {
  dispose(): void
}

/** How long a canvas may vanish before its press counts as gone (a remount takes a tick). */
const CANVAS_GONE_AFTER = 500
const lostSince = new Map<string, number>()

/**
 * The release (`pointerup`) of the canvas that was pressed. Only that canvas ends its
 * gesture: while two canvases are mounted (a document preview and the editor, or an editor
 * that was replaced during a drag) one release used to finish every drag on the page. A
 * canvas that was pressed but has left the page (a remount) no longer ends anything.
 */
export function listenCanvasRelease(canvas: string, onRelease: (event: Event) => void): CanvasRelease {
  const released = (event: Event) => {
    if (pressedByCanvas !== null && pressedByCanvas !== canvas) {
      if (!canvasIsGone(pressedByCanvas)) return
      pressedByCanvas = null
    }
    if (pressedByCanvas === canvas) pressedByCanvas = null
    onRelease(event)
  }
  window.addEventListener('pointerup', released)
  window.addEventListener('pointercancel', released)
  return {
    dispose: () => {
      window.removeEventListener('pointerup', released)
      window.removeEventListener('pointercancel', released)
      if (pressedByCanvas === canvas) pressedByCanvas = null
    },
  }
}

function canvasIsGone(canvas: string): boolean {
  const mounts = (globalThis as unknown as { __boardCanvasMounts?: Map<string, boolean> }).__boardCanvasMounts
  const there = mounts?.get(canvas) === true
  if (there) {
    lostSince.delete(canvas)
    return false
  }
  const since = lostSince.get(canvas) ?? Date.now()
  lostSince.set(canvas, since)
  return Date.now() - since > CANVAS_GONE_AFTER
}

/**
 * Whether a world point hits an object of the canvas, as the canvas draws it. Konva's own
 * hit test cannot answer a native press: that press is heard before Konva processes it and
 * moves its pointer, so the lookup would use the position of the previous move.
 */
export function pressHitsNode(nodes: BoardNode[], world: Point): boolean {
  // Same slack the canvas has always accepted around a box.
  const slack = 2
  // Later objects are drawn on top; the answer only says that one is hit, but it is the
  // topmost one that decides which box the press belongs to.
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index]
    if (node.type === 'group') continue
    if (node.type === 'connector') {
      // The line is only its stroke (`hitStrokeWidth` 16 on the canvas); the empty box
      // between its ends is not a press on the line. The stroke follows the routed path.
      if (isLineHit(node, world, nodes)) return true
      continue
    }
  const box = selectionBoxOf(node, nodes)
    if (isFreehandShape(node)) {
      if (isFreehandHit(node, world)) return true
      continue
    }
    if (world.x >= box.x - slack && world.x <= box.x + box.width + slack && world.y >= box.y - slack && world.y <= box.y + box.height + slack) return true
  }
  return false
}

export function createBoardInteraction(host: BoardInteractionHost) {
  const canvas = host.canvas ?? ''
  /** The press of this canvas claims the release of the page (see `listenCanvasRelease`). */
  const claim = () => {
    pressedByCanvas = canvas
  }
  /** Whether the press that is down was taken by a handler (`onNodeMouseDown`). */
  let pressHandled = false
  let lastPressedAt: Point | null = null
  /**
   * Whether a handle press converted the move of the same press into its resize, and closed
   * the move gesture that press had opened (`emitGestureEnd`, without a step). The release of
   * that press is still the end of a gesture the editor closes (it may have no step yet); the
   * canvas says so with `emitGestureEnd` once, before its report of the resize.
   */
  let convertedMoveClosed = false
  /**
   * The start of the drag this press opened (the objects' positions at the press), cleared
   * when a handle takes the press over: a resize has no move start to replay (D1).
   */
  let dragOrigins: { start: Point; items: { localId: string; patch: { x: number; y: number } }[] } | null = null
  /** The record of a press is used by one handler only. */
  function takePress() {
    pressHandled = true
    lastPressedAt = null
    // The record of the press stays: the handle (or the stage) reads it after the object's
    // handler has run, and it is the only exact point of the gesture until the next one.
    // The next press records its own point with `beginPress`.
  }
  /** Whether the press of an earlier gesture still owns the page's release and selection. */
  function previousPressHeld() {
    return pressedByNative || nativePress || (interaction.value.kind !== 'none' && !convertedMoveClosed)
  }
  /**
   * A handle press arrives as a press of the object under it first (Konva) and the handle
   * second (the canvas): the object's press may already have opened a move of the selection,
   * with the objects' original positions as the drag's origins. The resize is the gesture of
   * that press, so the move's step is closed here (it holds nothing), its origins are
   * forgotten (the editor must not replay them at the release, D1), and the press keeps no
   * release. A press that did not belong to this resize (nothing was held) keeps the page's
   * release alone.
   */
  function convertMoveToResize() {
    // The press was present before the resize takes it (it may have been a move of it).
    const present = previousPressHeld()
    if (interaction.value.kind === 'move') {
      interaction.value = { kind: 'none' }
      host.emitGestureEnd()
      dragOrigins = null
      host.startDrag?.(null)
      pressHandled = true
      lastPressedAt = null
      setPressPoint(null)
    }
    if (present) convertedMoveClosed = true
  }
  /**
   * Between the release of one press and the next press is no gesture, so a new press is
   * free to start one. The record of a press that an object handler already took is only
   * read by that handler; the next press takes it before asking.
   */
  function freePressIfIdle() {
    if (pressHandled && interaction.value.kind === 'none' && !lastPressedAt) pressHandled = false
  }
  const interaction = ref<Interaction>({ kind: 'none' })
  /**
   * A handle press the canvas took after the object's handler had opened a move of the same
   * press: the move is not the gesture (its first move was already read as a move, D1). The
   * object handler steps no move for the gesture while this is set; the resize is the gesture.
   */
  let pressTakenByHandle = false

  /** The line drawn while a connection end is dragged to a new object. */
  const pendingConnector = ref<{ from: Point; to: Point } | null>(null)
  /**
   * The end of a drawn line the user picked last (the dot on it is shown as picked). A
   * second press on the same end releases the selection: the pick is a toggle, not a
   * one-way door.
   */
  const activeLineEnd = ref<{ localId: string; index: number } | null>(null)
  /** The stroke being drawn with the pen / highlighter (live preview, PRD F-59). */
  const pendingStroke = ref<{ points: Point[]; mode: BrushPaintMode; color: string; width: number } | null>(null)
  /** The whole freehand strokes already crossed by the eraser drag (hidden at once, F-60). */
  const erasedIds = ref<Set<string>>(new Set())
  const brushHover = ref<Point | null>(null)
  /** The selection this canvas reported last; see `watchSelection`. */
  const localSelection = ref<string[]>(host.selected() ? [...host.selected()] : [])
  const spaceDown = ref(false)
  const shiftDown = ref(false)
  let reported: string | null = null
  /** The last pointer position the move step ran for; the same position is one move. */
  let lastMove: Point | null = null

  function findNode(localId: string): BoardNode | undefined {
    const nodes = host.nodes()
    const found = nodes.find((node) => node.localId === localId)
    if (found) return found
    // A reload draws the same objects by the key of their rows (`srv<row>`) where the
    // selection and the history keep their client id (`g1-…`): the object is still there.
    const row = /^srv(\d+)$/.exec(localId)?.[1]
    return row ? nodes.find((node) => node.serverId === Number(row)) : undefined
  }

  function setSelection(next: string[]): void {
    localSelection.value = next
    reported = next.join(',')
    // The end of a line that was picked belongs to a selection: when the selection goes,
    // the pick goes with it.
    if (activeLineEnd.value && !next.includes(activeLineEnd.value.localId)) activeLineEnd.value = null
    host.setSelection(next)
  }

  // The view hands the selection back after every report (and writes a shortcut's selection
  // on every change of the objects). Only a list this canvas did not report is a change
  // from outside; echoing it back would overwrite a selection the user just made.
  watch(() => host.selected().join(','), (next) => {
    if (next === reported || next === localSelection.value.join(',')) return
    localSelection.value = next ? next.split(',') : []
    reported = next
  }, { flush: 'pre' })

  /**
   * Follows a selection that was changed from outside (the editor's Ctrl+A, a group created
   * by a command). The canvas reports its own selection instead, and the parent passes that
   * list back; the last list this canvas sent is skipped once, so it never overwrites its own
   * newest selection with the older list.
   */
  function watchSelection(): void {
    const next = host.selected()
    // The last list the parent passed back is the selection this canvas already shows; a
    // shortcut (Ctrl+A, a group command) makes the parent pass a list it did not get here,
    // and that one has to reach the canvas even while a press was just started.
    if (next.join(',') !== reported && next.join(',') !== localSelection.value.join(',')) {
      localSelection.value = [...next]
    }
    const now = host.selected().join(',')
    if (reported != null && now === reported) {
      reported = null
      return
    }
    // A gesture in progress (a selection rectangle just started) is not cancelled by the
    // parent passing the selection the gesture itself reported.
    if (interaction.value.kind !== 'none') return
    localSelection.value = [...host.selected()]
  }

  /** The objects of the selection that still exist, for the frame and its handles. */
  const selectedNodes: ComputedRef<BoardNode[]> = computed(() =>
    localSelection.value
      .map((localId) => findNode(localId))
      .filter((node): node is BoardNode => !!node),
  )

  function currentSelection(): string[] {
    return localSelection.value
  }

  /** The selection rectangle shown while dragging one out. */
  const marquee: ComputedRef<BoardRect | null> = computed(() => {
    const state = interaction.value
    if (state.kind === 'marquee' && state.moved) return state.box
    return null
  })

  const pendingLine: ComputedRef<{ from: Point; to: Point } | null> = computed(() => {
    const state = interaction.value
    if (state.kind === 'draw-connector' && state.moved) return { from: state.from, to: state.to }
    if (state.kind === 'connect') return pendingConnector.value
    return null
  })

  /** The connection point a dragged end snaps to right now (the blue ring, PRD F-38). */
  const pendingSnap: ComputedRef<{ x: number; y: number; port: ConnectorPort; targetId: string } | null> = computed(() => {
    const state = interaction.value
    if (state.kind === 'draw-connector' && state.moved && state.targetId && state.targetPort) {
      return { x: state.to.x, y: state.to.y, port: state.targetPort, targetId: state.targetId }
    }
    if (state.kind === 'connect' && state.moved && state.targetId && state.targetPort && pendingConnector.value) {
      const point = state.end === 'from' ? pendingConnector.value.from : pendingConnector.value.to
      return { x: point.x, y: point.y, port: state.targetPort, targetId: state.targetId }
    }
    return null
  })

  /** The box of the shape being dragged out with a shape tool (PRD F-32 preview). */
  const pendingShape: ComputedRef<{ kind: BoardShapeKind; box: BoardRect } | null> = computed(() => {
    const state = interaction.value
    if (state.kind !== 'draw-shape' || !state.moved || state.tool === 'table' || state.tool === 'section') return null
    return { kind: state.tool, box: shapeDragRect(state.startWorld, state.current) }
  })

  /** The box of the section being dragged out with the section tool (PRD F-2). */
  const pendingSection: ComputedRef<BoardRect | null> = computed(() => {
    const state = interaction.value
    if (state.kind !== 'draw-shape' || state.tool !== 'section' || !state.moved) return null
    return shapeDragRect(state.startWorld, state.current)
  })

  /** The box of the table being dragged out with the table tool (PRD F-52 preview). */
  const pendingTable: ComputedRef<BoardRect | null> = computed(() => {
    const state = interaction.value
    if (state.kind !== 'draw-shape' || state.tool !== 'table' || !state.moved) return null
    return shapeDragRect(state.startWorld, state.current)
  })


  /**
   * The object a click on `node` picks: the outermost group that contains it, so a member can
   * never be picked on its own (PRD F-10).
   */
  // Exported for the canvas' check of which handle spots a locked selection must key out (AC-32).
  function selectableNode(node: BoardNode): BoardNode {
    let current = node
    const seen = new Set<string>([node.localId])
    for (let depth = 0; depth < 8 && current.parentId != null; depth += 1) {
      const parentId: number = current.parentId
      // A link is the row id of the group, or the negated temp id of a group the server has
      // not answered yet. Only a group answers: the local id `srv<row>` of an older object
      // must not be taken for the group of a pasted copy (AC-29).
      const parent = host.nodes().find(
        (candidate) => candidate.type === 'group' && relationshipKeys(candidate).includes(parentId),
      )
      if (!parent || seen.has(parent.localId)) break
      seen.add(parent.localId)
      current = parent
    }
    return current
  }

  /**
   * The frame of a group for a press or a line: the boxes of its members, never the line
   * members. A grouped line whose ends are on the group's members keeps its own endpoints
   * (see `connectorEnds`); its stored box is the box of the previous gesture, so a group
   * frame that took it in would keep growing with every drag.
   */
  function groupBoxOf(node: BoardNode): BoardBox {
    const keys = relationshipKeys(node)
    const members = host.nodes().filter((member) => member.localId !== node.localId && member.parentId != null
      && keys.includes(member.parentId) && member.type !== 'connector')
    return members.length ? unionBox(members.map(nodeBounds)) : nodeBounds(node)
  }

  /** The box of a routed connector: its actual obstacle-avoiding path, not its stored ends box. */
  function connectorBoxOf(node: BoardNode, nodes: readonly BoardNode[]): BoardBox {
    const path = connectorPath(node, connectorObstacles(nodes))
    return path.length ? connectorPathBox(path) : rectFromPoints(connectorEnds(node).from, connectorEnds(node).to)
  }

  /** The box an object occupies for selection: a group counts by the boxes of its members. */
  function pickBox(node: BoardNode): BoardBox {
    if (node.type === 'group') return groupBoxOf(node)
    if (node.type === 'connector') return connectorBoxOf(node, host.nodes())
    return selectionBoxOf(node, host.nodes())
  }

  /**
   * The eight resize handle spots of a single selected locked object (its box, rotated with
   * it). A locked object draws no handles (AC-32); a press on a spot where one would be
   * belongs to the object, not to the empty canvas. Empty for anything else.
   */
  function lockedHandleSpots(): Point[] {
    // The selection may not have reached this canvas yet when the press is answered (the
    // editor reports it just before it hands the press to the canvas): the objects already
    // say the object is locked, and the editor's selection names it.
    {
      const only = host.selected().length === 1 ? findNode(host.selected()[0]) : null
      if (only?.data?.locked && only.type !== 'connector' && only.type !== 'group') {
        const frame = nodeBounds(only)
        const points = [
          { x: frame.x, y: frame.y }, { x: frame.x + frame.width / 2, y: frame.y },
          { x: frame.x + frame.width, y: frame.y }, { x: frame.x + frame.width, y: frame.y + frame.height / 2 },
          { x: frame.x + frame.width, y: frame.y + frame.height }, { x: frame.x + frame.width / 2, y: frame.y + frame.height },
          { x: frame.x, y: frame.y + frame.height }, { x: frame.x, y: frame.y + frame.height / 2 },
        ]
        if (!only.rotation) return points
        const center = nodeCenter(only)
        return points.map((point) => rotatePoint(point, center, only.rotation))
      }
    }

    const nodes = selectedNodes.value
    const target = nodes.length === 1 ? nodes[0] : null
    if (!target?.data?.locked || target.type === 'connector' || target.type === 'group') return []
    const frame = nodeBounds(target)
    const points = [
      { x: frame.x, y: frame.y }, { x: frame.x + frame.width / 2, y: frame.y },
      { x: frame.x + frame.width, y: frame.y }, { x: frame.x + frame.width, y: frame.y + frame.height / 2 },
      { x: frame.x + frame.width, y: frame.y + frame.height }, { x: frame.x + frame.width / 2, y: frame.y + frame.height },
      { x: frame.x, y: frame.y + frame.height }, { x: frame.x, y: frame.y + frame.height / 2 },
    ]
    if (!target.rotation) return points
    const center = nodeCenter(target)
    return points.map((point) => rotatePoint(point, center, target.rotation))
  }

  /**
   * Objects that a selection rectangle picks: the top-level objects it *completely* contains
   * (PRD F-7, AC-12). A rotated object counts by its bounding box; a group by the bounding
   * box of its members, so the whole group has to be inside the rectangle.
   */
  function nodesInRect(box: BoardRect, containOnly = false): string[] {
    return host.nodes()
      .filter((node) => node.parentId == null && node.type !== 'section')
      // A locked object can be picked on its own (to unlock it) but a rectangle does not
      // take it along with its neighbours (PRD F-25, AC-32).
      .filter((node) => !node.data?.locked)
      .filter((node) => containOnly ? rectContains(box, pickBox(node)) : rectsOverlap(box, pickBox(node)))
      .map((node) => node.localId)
  }

  /** The frame of a line is the box around its routed path (E12); its stored box is not used. */
  function selectionBoxOfNode(node: BoardNode): BoardBox {
    return node.type === 'connector' ? connectorBoxOf(node, host.nodes()) : hitBoxOf(node)
  }

  /** The selection frame around the selection. */
  const selectionBounds: ComputedRef<BoardBox | null> = computed(() => {
    const boxes = selectedNodes.value.map(selectionBoxOfNode)
    return boxes.length ? unionBox(boxes) : null
  })

  const multipleSelection: ComputedRef<boolean> = computed(() => selectedNodes.value.length > 1)

  /** The object a resize or rotate acts on: the one object, or nothing (the whole selection). */

  /** The members of a group that move with it. */
  function membersForDrag(group: BoardNode): BoardNode[] {
    // The store links a member by the row of its group once the group's insert is answered,
    // while the canvas keeps the client id of a group it made until that answer arrives.
    const keys = relationshipKeys(group)
    if (!keys.length) return []
    return host.nodes().filter((node) => node.parentId != null && keys.includes(node.parentId) && node.localId !== group.localId)
  }

  /** Every id a child's `parentId` can use for this group (see `membersForDrag`). */
  function relationshipKeys(group: BoardNode): number[] {
    const keys: number[] = []
    if (group.serverId != null) keys.push(group.serverId)
    if (group.tempId != null && group.tempId < 0) keys.push(-group.tempId)
    return keys
  }

  /**
   * The objects a drag moves with the same delta: the picked objects, plus the members of
   * every picked group. A group row only carries the group's own x/y, so the members have
   * to be moved explicitly; otherwise the group and its members drift apart on reload
   * (PRD F-10).
   */
  function moveOrigins(selection: string[]): { localId: string; x: number; y: number }[] {
    const seen = new Set<string>()
    const origins: { localId: string; x: number; y: number }[] = []
    const add = (node: BoardNode) => {
      // Locked objects do not move, and a group with a locked member does not move either:
      // moving only part of it would change the locked object's place on the canvas.
      if (seen.has(node.localId) || node.type === 'group' || node.data?.locked) return
      // A line has no box of its own: its ends are written from the members it connects (the
      // store's `lineUpdatesOf`), so moving a group lists its members, not its line (AC-29).
      if (node.type === 'connector') return
      seen.add(node.localId)
      origins.push({ localId: node.localId, x: node.x, y: node.y })
    }
    const hasLockedMember = (group: BoardNode): boolean =>
      membersForDrag(group).some((member) => member.data?.locked || (member.type === 'group' && hasLockedMember(member)))
    const all = host.nodes()
    for (const localId of selection) {
      const node = findNode(localId)
      if (!node) continue
      if (node.type === 'group' && hasLockedMember(node)) continue
      add(node)
      if (node.type === 'group') for (const member of membersForDrag(node)) add(member)
      if (node.type === 'section') {
        // Every descendant (members of nested groups, tables, shapes, notes) moves with the
        // section; attached connector ends follow their own objects in the store.
        for (const id of descendantIds(all, node.localId)) {
          const child = findNode(id)
          if (child) add(child)
        }
      }
    }
    return origins
  }

  /** Turns a canvas point into the frame of an object box (for a hit test). */
  function rotatePointInto(point: Point, center: Point, rotation: number): Point {
    const rad = (rotation * Math.PI) / 180
    const dx = point.x - center.x
    const dy = point.y - center.y
    return { x: center.x + dx * Math.cos(-rad) - dy * Math.sin(-rad), y: center.y + dx * Math.sin(-rad) + dy * Math.cos(-rad) }
  }



  /** The objects a move of the selection lands on, one patch each (the whole gesture). */
  function moveItems(state: { origins: { localId: string; x: number; y: number }[] }, dx: number, dy: number) {
    return state.origins.map((origin) => ({ localId: origin.localId, patch: { x: origin.x + dx, y: origin.y + dy } }))
  }

  /**
   * One patch per object for a resize of several objects (or a group), from the common box
   * `origin` to `box`. The sizes follow the scale of the box; positions follow the place of
   * each object in it. `ownSize` tells the objects whose size was already written when the
   * handle was pressed: only their position is left to the moves.
   */
  function resizeItemsOf(
    origin: BoardBox,
    box: BoardBox,
    objects: { localId: string; box: BoardBox }[],
    ownSize: Set<string>,
  ): { localId: string; patch: GeometryPatch }[] {
    const sx = box.width / origin.width
    const sy = box.height / origin.height
    return objects.map((object) => {
      const patch: GeometryPatch = {
        x: box.x + (object.box.x - origin.x) * sx,
        y: box.y + (object.box.y - origin.y) * sy,
      }
      if (!ownSize.has(object.localId)) {
        patch.width = Math.max(1, object.box.width * sx)
        patch.height = Math.max(1, object.box.height * sy)
      }
      return { localId: object.localId, patch }
    })
  }

  /** The objects a common-box resize changes, with their boxes at the start of the gesture. */
  function resizeObjects(): { localId: string; box: BoardBox }[] {
    const objects: { localId: string; box: BoardBox }[] = []
    for (const node of selectedNodes.value) {
      objects.push({ localId: node.localId, box: node.type === 'group' ? pickBox(node) : nodeBounds(node) })
      if (node.type !== 'group') continue
      // A line resizes with its ends (the store follows them), never by scaling its box.
      for (const member of membersForDrag(node)) {
        if (member.type === 'connector') continue
        objects.push({ localId: member.localId, box: nodeBounds(member) })
      }
    }
    return objects
  }

  /** The object under the pointer that a connection end can attach to. */
  function attachTargetAt(point: Point, excludeLocalId: string | null): BoardNode | null {
    // The topmost object first: the one the user sees under the pointer wins.
    const candidates = [...host.nodes()]
      .filter((node) => node.localId !== excludeLocalId && node.type !== 'connector' && node.type !== 'group')
      .filter((node) => !isFreehandShape(node))
      .sort((a, b) => b.zIndex - a.zIndex || b.localId.localeCompare(a.localId))
    for (const node of candidates) {
      const center = nodeCenter(node)
      const local = rotatePointInto(point, center, node.rotation)
      if (boxContainsPoint({ x: node.x, y: node.y, width: node.width, height: node.height }, local)) return node
    }
    return null
  }

  /** The end of a connection line near the pointer, if the press is on one. */
  function connectorEndAt(point: Point, prefer: string | null = null): { connectorId: string; end: 'from' | 'to' } | null {
    const tolerance = ENDPOINT_GRAB / host.scale()
    const lines = host.nodes()
      .filter((node) => node.type === 'connector')
      // The topmost line under the press answers first: the end of a line drawn over another
      // line is the one the user sees there (AC-17).
      .sort((a, b) => (a.localId === prefer ? -1 : 0) - (b.localId === prefer ? -1 : 0)
        || b.zIndex - a.zIndex || b.localId.localeCompare(a.localId))
    for (const node of lines) {
      const ends = connectorEnds(node)
      for (const end of ['from', 'to'] as const) {
        const at = ends[end]
        if (Math.hypot(at.x - point.x, at.y - point.y) <= tolerance * 1.6) return { connectorId: node.localId, end }
      }
    }
    return null
  }


  function onNodeMouseDown(node: BoardNode, event: any) {
    if (event?.evt?.button === 2 || event?.button === 2) return
    // In brush mode every press on the canvas draws over the objects, even when Konva hands
    // the press to an object under the pointer.
    if (host.tool() === 'brush') {
      if (event) event.cancelBubble = true
      return
    }
    if (spaceDown.value || host.tool() === 'hand') {
      const panAt = lastPressedAt ?? pressPoint() ?? host.pointer()
      if (panAt) {
        claim()
        if (event) event.cancelBubble = true
        startPan(panAt)
        return
      }
    }
    // A press in the overlap of two shapes belongs to the one the rows draw on top (AC-18).
    // Konva names the node it hit, and after a reload the list it searches is in row order, so
    // the node it names is not always the top one. The press goes to the shape the rows draw
    // on top at that point; a group is drawn as its members and a line from its ends, so their
    // own press keeps its node.
    const pressedAt = lastPressedAt ?? pressPoint() ?? host.pointer()
    const cmdPress = !!event?.evt?.metaKey || !!event?.evt?.ctrlKey
    // Cmd/Ctrl+click on a grouped member must keep the member under the pointer (penetrate),
    // not the group row whose box also covers the point (the group row is drawn on top).
    if (cmdPress && node.type === 'group' && pressedAt) {
      const keys = relationshipKeys(node)
      const under = host.nodes()
        .filter((member) => member.localId !== node.localId && member.parentId != null
          && keys.includes(member.parentId) && member.type !== 'connector' && member.type !== 'group'
          && boxContainsPoint(selectionBoxOf(member, host.nodes()), pressedAt))
        .sort((a, b) => b.zIndex - a.zIndex || b.localId.localeCompare(a.localId))[0]
      if (under) node = under
    }
    if (pressedAt && node.type !== 'group' && node.type !== 'connector' && !(cmdPress && node.parentId != null)) {
      const top = pressTargetAt(host.nodes(), pressedAt)
      if (top) node = top
    }

    if (node.type === 'connector') {
      // The display of a line uses the box around its ends (see the canvas' group config), so
      // its data must not be read as a position. A press on the line picks it; a press on a
      // handle of its frame is the handle's own gesture and is left to it (AC-17). A line
      // whose `parentId` names a group (it was grouped with its ends, AC-29) is picked and
      // moved as that group, like any other member.
      claim()
      if (event) event.cancelBubble = true
      const grouped = host.editable() && node.parentId != null ? selectableNode(node) : null
      const target = grouped && grouped.localId !== node.localId ? grouped : null
      if (host.editable()) setSelection([target ? target.localId : node.localId])
      if (interaction.value.kind === 'resize' || interaction.value.kind === 'rotate') return
      if (host.readOnly?.()) {
        interaction.value = { kind: 'none' }
        return
      }
      if (target) {
        const world = lastPressedAt ?? pressPoint() ?? host.pointer()
        if (!world) return
        setPointerDown(true)
        pressedByNative = true
        const origins = moveOrigins([target.localId])
        if (origins.length) {
          interaction.value = { kind: 'move', startWorld: world, origins, changed: false }
          host.emitGestureStart()
        } else {
          interaction.value = { kind: 'none' }
        }
        return
      }
      setPointerDown(true)
      pressedByNative = true
      interaction.value = { kind: 'none' }
      return
    }
    // A press another handler already took is another gesture. The canvas classified this
    // press (it runs first); the object handler that Konva delivers the same press to must
    // still be the one that starts the drag, so a recorded, unread press is not a reason to
    // return (a resize the canvas started is).
    // A press on a handle is heard by the native listener of the canvas, and grabbing the
    // handle leaves Konva's pointer over an object that is no longer under it: Konva then
    // answers the same press with an `out` and a `leave` of that object, whose handler must
    // not classify the press again (D1). Those events are marked by the canvas.
    const release = !!(event?.evt?.__boardReleaseHandlePress || event?.__boardReleaseHandlePress)
    if (!release && (interaction.value.kind === 'resize' || interaction.value.kind === 'rotate')) return
    freePressIfIdle()
    if (pressHandled && interaction.value.kind === 'none' && lastPressedAt) pressHandled = false
    if (pressHandled) return
    // The native listener runs before Konva and records the exact point: Konva's own event
    // still carries the position of the previous move for a press that follows a drag. The
    // record of the press stays for the other handlers of the same press (a handle reads
    // it after this one), but it is only the start of a drag that a press recorded. A press
    // this canvas did not record (a synthetic one) starts where the stage pointer is.
    const thisPress = lastPressedAt
    takePress()
    claim()
    if (event) event.cancelBubble = true
    if (!host.editable()) return
    const readOnly = !!host.readOnly?.()
    // Reading mode: a section cannot be selected or edited (PRD F-14).
    if (readOnly && node.type === 'section') {
      interaction.value = { kind: 'none' }
      return
    }
    // The object is read again here: a press may come from a canvas that was built before
    // the latest change. A member picks its group, which may itself be a member (nested
    // groups) and is the object the history recorded as `g1-…`.
    node = findNode(node.localId) ?? node
    // Cancelling the default of the mouse down keeps the focus in the text overlay.
    if (event?.evt?.preventDefault) event.evt.preventDefault()
    // Konva reports a shape's press before the native listener of the canvas: the pointer
    // of this move may still be the one of the previous move, so the press position that
    // the native listener recorded is the one the drag has to start from.
    const world = thisPress ?? host.pointer()
    if (!world) return
    // A locked object takes no press, even from a canvas built before it was locked. The one
    // exception is a plain select-tool press: it selects the object itself (not its group),
    // without starting a move, so the toolbar's lock button can unlock it (AC-32). A Shift
    // press, another tool and a read-only board keep leaving a locked object alone.
    if (node.data?.locked) {
      if (host.tool() === 'select' && !spaceDown.value && !shiftDown.value && !event?.evt?.shiftKey) {
        setSelection([node.localId])
      }
      interaction.value = { kind: 'none' }
      return
    }
    // Space + drag and the hand tool pan the canvas (PRD F-15).
    if (spaceDown.value || host.tool() === 'hand') {
      startPan(world)
      return
    }
    if (!readOnly) {
      if (isConnectorTool(host.tool())) {
        // A line that belongs to a group is a part of that group, not an end to draw from (AC-29).
        if (node.type === 'connector' && node.parentId != null) {
          interaction.value = { kind: 'none' }
          return
        }
        startConnectorDraw(world, selectableNode(node))
        return
      }
      const activeTool = host.tool()
      if (activeTool !== 'select') {
        if (isShapeTool(activeTool)) {
          startShapeDraw(activeTool, world)
          return
        }
        if (activeTool === 'table') {
          startShapeDraw('table', world)
          return
        }
        if (activeTool === 'section') {
          startShapeDraw('section', world)
          return
        }
        if (activeTool === 'brush') {
          interaction.value = { kind: 'none' }
          return
        }
        host.emitCreate(activeTool, world)
        return
      }
    }
    // A press on the end of a connection line grabs that end (PRD F-11).
    if (!readOnly && node.type === 'connector') {
      // A line of a group with both ends on members of that group moves with the group: its
      // ends are not grabbed on their own, the same way its body is not (AC-29).
      const end = node.parentId != null && connectorEndsOnGroup(node) ? null : connectorEndAt(world)
      if (end) {
        interaction.value = {
          kind: 'connect',
          connectorId: end.connectorId,
          end: end.end,
          fromLocalId: connectorEndNodeId(node, 'from') != null ? String(connectorEndNodeId(node, 'from')) : null,
          toLocalId: connectorEndNodeId(node, 'to') != null ? String(connectorEndNodeId(node, 'to')) : null,
          otherEnd: null,
          targetId: null,
          targetPort: null,
          moved: false,
        }
        return
      }
    }
    // A click anywhere on a grouped object picks the group, not the member under the pointer.
    // Cmd/Ctrl+click on a member inside a group penetrates and picks that member (PRD F-19).
    const cmd = !!event?.evt?.metaKey || !!event?.evt?.ctrlKey
    const parentGroup = node.parentId != null ? selectableNode(node) : null
    const penetrate = cmd && parentGroup != null && parentGroup.localId !== node.localId
    const target = penetrate ? node : selectableNode(node)
    let selection = currentSelection()
    const shift = shiftDown.value || !!event?.evt?.shiftKey
    const toggle = shift || cmd
    if (toggle) {
      // Shift/Cmd toggles the clicked object in or out of the selection (PRD F-19).
      let next = selection.includes(target.localId)
        ? selection.filter((localId) => localId !== target.localId)
        : [...selection, target.localId]
      if (penetrate && parentGroup) {
        if (selection.includes(target.localId)) {
          next = next.filter((localId) => localId !== parentGroup.localId)
        } else {
          next = [...selection.filter((localId) => localId !== parentGroup.localId), target.localId]
        }
      }
      selection = next
      setSelection(selection)
      if (!selection.includes(target.localId)) {
        interaction.value = { kind: 'none' }
        return
      }
    }
    // The press landed on this object: it is part of the selection even if the canvas still
    // showed the list from before (a replay can remove and draw the object again).
    if (!selection.includes(target.localId)) {
      if (toggle) {
        setSelection(selection)
        return
      }
      selection = [target.localId]
      setSelection(selection)
    }
    if (readOnly) {
      interaction.value = { kind: 'none' }
      return
    }
    const origins = moveOrigins(selection)
    // Every move of the selection is one undo step, however many objects it has.
    // A locked object under the press is not moved: the drag would look like a move of
    // content the user protected (PRD F-25, AC-32).
    if (!origins.length) {
      interaction.value = { kind: 'none' }
      return
    }
    // The press opens this canvas' own gesture. A report of the press must not close it again
    // (the parent passes the new selection back before it records the press); the gesture is
    // reported with its first move, as a run this canvas did not start needs no gesture.
    // The press that started this drag is the exact native press of the canvas. Konva can
    // deliver the object's press after it has already moved its pointer (at 110% it holds the
    // rounded point of the previous move, or of the first move), and `world` would then be
    // that point: the drag's start is a step off, and a run that adds no last move lands the
    // object a whole step short of the pointer (AC-13 / PRD §11.14.4). Without a recorded
    // native press (a synthetic one) the gesture starts where the press says.
    const startWorld = world
    const opened: Interaction = { kind: 'move', startWorld, origins, changed: false }
    // The last move of the previous gesture must not be taken for a move of this press: at
    // the press position there is nothing to step yet.
    lastMove = { x: startWorld.x, y: startWorld.y }
    interaction.value = opened
    dragOrigins = { start: startWorld, items: origins.map((origin) => ({ localId: origin.localId, patch: { x: origin.x, y: origin.y } })) }
    host.startDrag?.(dragOrigins)
    host.emitGestureStart()
    if (interaction.value !== opened) interaction.value = opened
    // The move that began this drag (the press and the first moves may arrive before Konva
    // moved its pointer) is reported here: from the native pointer, not the stage's.
    const now = fullPointer()
    stepMoveTo(now)
  }

  /**
   * Whether both ends of `line` sit on objects of the group it is a member of (AC-29), so the
   * line moves with that group and not on its own.
   */
  function connectorEndsOnGroup(line: BoardNode): boolean {
    const group = line.parentId != null ? selectableNode(line) : line
    if (group.localId === line.localId) return false
    const keys = relationshipKeys(group)
    const ends = [connectorEndNodeId(line, 'from'), connectorEndNodeId(line, 'to')]
    if (ends.some((row) => row == null)) return false
    const members = host.nodes().filter((member) => member.parentId != null && keys.includes(member.parentId))
    return ends.every((row) => members.some((member) => member.serverId === row))
  }

  /**
   * A press on the end of a selected line, from the native press of the canvas. The handles
   * of a selected line are drawn on its ends, but an end is not a resize corner: the press
   * grabs the end under it and leaves its object, like a press on the end of a line that is
   * not selected (AC-17).
   */
  function onConnectorEndMouseDown(world: Point) {
    if (!host.editable() || host.readOnly?.()) return
    claim()
    const end = connectorEndAt(world)
    const connector = end ? findNode(end.connectorId) : null
    if (!end || !connector) return
    // A line of a group with both ends on members of it is moved by its group; its ends do
    // not leave the members on their own (AC-29).
    if (connector.parentId != null && connectorEndsOnGroup(connector)) return
    // The press on a selected line first selects it and opens a drag of it: Konva reports
    // that drag after this native press. The end is the gesture of the press, so the record
    // of the press is taken here and the line's own handler leaves the press alone.
    takePress()
    // A resize of the same press that is up would otherwise run alongside the drag of the end.
    if (interaction.value.kind === 'resize') interaction.value = { kind: 'none' }
    // The press that opened this gesture may also have started the move step of a drag that
    // never changed anything; the end grabbed on the selected line is the only gesture (the
    // editor records no undo step for a drag that moved nothing).
    if (interaction.value.kind === 'move' && !interaction.value.changed) host.emitGestureEnd()
    if (!localSelection.value.includes(connector.localId)) setSelection([connector.localId])
    interaction.value = {
      kind: 'connect',
      connectorId: connector.localId,
      end: end.end,
      fromLocalId: connectorEndNodeId(connector, 'from') != null ? String(connectorEndNodeId(connector, 'from')) : null,
      toLocalId: connectorEndNodeId(connector, 'to') != null ? String(connectorEndNodeId(connector, 'to')) : null,
      otherEnd: null,
      targetId: null,
      targetPort: null,
      moved: false,
    }
    lastMove = { x: world.x, y: world.y }
  }

  function onStageMouseDown(event: any) {
    // Konva reports the press of an object to the stage as well. The stage belongs to a
    // canvas that already took the press natively (or a Konva node of another canvas did).
    if (event?.evt?.button === 2) return
    if (!host.editable()) return
    if (event?.evt?.preventDefault) event.evt.preventDefault()
    const world = host.pointer()
    if (!world) return
    // A press this canvas already classified is this canvas' gesture: Konva's copy of a pan
    // (or of the selection rectangle) must not open a second one from the same press.
    if (pressHandled && (interaction.value.kind === 'pan' || interaction.value.kind === 'marquee' || interaction.value.kind === 'draw-shape')) return
    if (spaceDown.value || host.tool() === 'hand' || event?.evt?.button === 1) {
      startPan(world)
      return
    }
    if (host.readOnly?.()) return
    if (isConnectorTool(host.tool())) {
      const start = connectorStartAt(world)
      startConnectorDraw(world, start.target, start.port)
      return
    }
    const activeTool = host.tool()
    if (activeTool !== 'select') {
      if (isShapeTool(activeTool)) {
        startShapeDraw(activeTool, world)
        return
      }
      if (activeTool === 'section') {
        startShapeDraw('section', world)
        return
      }
      if (activeTool === 'brush') return
      host.emitCreate(activeTool, world)
      return
    }
    // A press on empty canvas does not start a rectangle here. Konva also reports the press
    // of a shape as a press of the stage; a rectangle started from it would clear the
    // selection the press of the shape just made, and a click on an object would become an
    // empty click. Empty presses are reported first (`onEmptyMouseDown`), from the native
    // event of the canvas fill, so this handler never starts a rectangle.
    return
    // Pressing on empty canvas starts a selection rectangle. A click without a drag clears
    // the selection when it ends. The press cannot select anything by itself, so the
    // previous selection is reported right away; the rectangle only changes it on release.
  }

  /**
   * Starts a selection rectangle from the native press on the canvas fill. A press that a
   * shape took never gets here: the shape cancels the bubbling of its press.
   */
  function onEmptyMouseDown(shiftKey = false, at?: Point | null, options: { contain?: boolean } = {}) {
    if (pressHandled) return
    takePress()
    if (!host.editable()) return
    claim()
    const world = at ?? host.pointer()
    if (!world) return
    // F-01: every gesture starts with no position of the previous one. A stale `gestureRef`
    // made the second marquee (or a pan after a marquee) drop every move that was not farther
    // from its start than the last position of the earlier gesture.
    gestureRef = null
    const readOnly = !!host.readOnly?.()
    // Space held down / the hand tool pans the canvas (PRD F-3/F-15).
    if (spaceDown.value || host.tool() === 'hand') {
      startPan(world)
      return
    }
    // With a drawing tool the empty press places the new object (PRD F-6); a shape tool
    // drags a box out (PRD F-32), the others still place their object on the press.
    const activeTool = readOnly ? 'select' : host.tool()
    if (activeTool !== 'select') {
      if (isShapeTool(activeTool)) {
        startShapeDraw(activeTool, world)
        return
      }
      if (isConnectorTool(activeTool)) {
        const start = connectorStartAt(world)
        startConnectorDraw(world, start.target, start.port)
        return
      }
      if (activeTool === 'table') {
        startShapeDraw('table', world)
        return
      }
      if (activeTool === 'section') {
        startShapeDraw('section', world)
        return
      }
      if (activeTool === 'brush') return
      host.emitCreate(activeTool, world)
      return
    }
    lastMove = { x: world.x, y: world.y }
    interaction.value = {
      kind: 'marquee',
      startWorld: world,
      box: { x: world.x, y: world.y, width: 0, height: 0 },
      base: shiftKey ? [...currentSelection()] : [],
      contain: !!options.contain || !!host.preciseSelection?.(),
      moved: false,
    }
    setSelection(interaction.value.base)
  }

  /** The selection after a rectangle drag, or after a plain click on empty canvas. */
  function finishMarquee(state: Extract<Interaction, { kind: 'marquee' }>) {
    if (!state.moved) {
      setSelection([...state.base])
      return
    }
    // The selection was changed (elsewhere) after this canvas was mounted: only the part of
    // the list this canvas created itself is replaced, the rest of the selection is kept.
    const base = new Set(state.base)
    const kept = currentSelection().filter((localId) => !base.has(localId))
    const picked = nodesInRect(state.box, state.contain).filter((localId) => !state.base.includes(localId) && !kept.includes(localId))
    setSelection([...kept, ...state.base, ...picked])
  }

  /**
   * `at` is the position the native move carried. It overrides the pointer of the stage:
   * Konva can deliver its events a move late (or not at all), and a drag of an object has
   * to follow the pointer, not the last shape it passed.
   */
  /** The pointer's current position, in the order the rest of the interaction reads it. */
  function fullPointer(): Point | null {
    // The stage pointer is the engine's copy of the last native event it saw, and it can be
    // reported a move late (or carry the round of one of the two events a real pointer sends
    // for the same move): the press position and the moves of this gesture are the points
    // the native listener read, and they are the ones the drag follows.
    return pressPoint() ?? pointerScreen() ?? host.pointer()
  }

  /** One move of a selection drag: its frame now, and the op that the store records. */
  function stepMoveTo(world: Point | null) {
    const state = interaction.value
    if (!world || state.kind !== 'move') return
    const scale = host.scale()
    const dx = world.x - state.startWorld.x
    const dy = world.y - state.startWorld.y
    // The move threshold is a screen distance (a press that jitters by under a pixel is a
    // click), but not a limit on where the drag can end: the release lands the objects on
    // the pointer's point (AC-13, PRD §11.14.4), so every step after the first is reported.
    if (!state.changed && Math.max(Math.abs(dx), Math.abs(dy)) * scale < 1) return
    state.changed = true
    // The move is reported once for the whole set; the editor applies it to every object,
    // so one round never carries two pending changes to the same object.
    const items = moveItems(state, dx, dy)
    host.previewDrag?.(items)
    host.emitTransform({
      items,
      // The editor stores the `patch` for `localId` and `items` for the drag: a `localId`
      // here would make the generic branch queue the same move a second time (with a
      // prior equal to its result). A group row carries no position of its own; its
      // members move and it keeps its box.
      localId: '',
      patch: {},
      skipIds: [...localSelection.value].filter((localId) => findNode(localId)?.type === 'group'),
    })
  }

  /** The world point the open pan or marquee stepped at last (see the step rule below). */
  let gestureRef: Point | null = null

  /**
   * Starts a pan of the canvas. The screen point at the press is fixed for the whole
   * gesture, so every move's pan is `startPan + (screen - startScreen)` and the pan applied
   * by the previous move never changes the frame the next move is read in (F-02).
   */
  function startPan(world: Point) {
    gestureRef = null
    // A pan takes the canvas' selection away (AC-01: marquee then Space-drag leaves the
    // selection cleared); the press itself selects nothing.
    setSelection([])
    interaction.value = {
      kind: 'pan',
      startWorld: world,
      startPan: { ...host.pan() },
      startScreen: host.screenPoint?.() ?? null,
    }
  }

  /** Right-button drag pan (PRD F-15): keeps the selection; starts after the 3px threshold. */
  function beginRightPan(world: Point, screen: Point | null, startPan: Point) {
    gestureRef = null
    interaction.value = {
      kind: 'pan',
      startWorld: world,
      startPan: { ...startPan },
      startScreen: screen ? { ...screen } : null,
    }
  }

  /** Starts a connection line from a press (PRD F-33/F-38): attached when a target is under it. */
  function startConnectorDraw(world: Point, target?: BoardNode | null, port?: ConnectorPort | null) {
    const targetNode = target ?? null
    const fromPort = targetNode && isConnectableTarget(targetNode) ? (port ?? nearestPortToPoint(targetNode, world)) : null
    const from = targetNode
      ? fromPort ? portPointOn(targetNode, fromPort) : nodeCenter(targetNode)
      : { ...world }
    interaction.value = {
      kind: 'draw-connector',
      from,
      fromLocalId: targetNode?.localId ?? null,
      fromPort,
      to: { ...world },
      targetId: null,
      targetPort: null,
      moved: false,
    }
    lastMove = { x: world.x, y: world.y }
  }

  /** The connection point under a press with a connector tool armed (inside or near an object). */
  function connectorStartAt(world: Point): { target: BoardNode | null; port: ConnectorPort | null } {
    const snap = snapPortAt(host.nodes(), world, host.scale())
    if (snap) {
      const node = host.nodes().find((item) => item.localId === snap.target.localId) ?? snap.target
      return { target: selectableNode(node), port: isConnectableTarget(node) ? snap.port : null }
    }
    const hit = attachTargetAt(world, null)
    return { target: hit ? selectableNode(hit) : null, port: null }
  }

  /** A native press on empty canvas with a connector tool armed: starts the drawn line. */
  function onConnectorToolMouseDown(world: Point) {
    if (!host.editable()) return
    claim()
    takePress()
    const start = connectorStartAt(world)
    startConnectorDraw(world, start.target, start.port)
  }

  /** A shape tool press begins a drag-out creation (PRD F-32); release decides drag or click. */
  function startShapeDraw(tool: BoardShapeKind | 'table' | 'section', world: Point) {
    gestureRef = null
    lastMove = { x: world.x, y: world.y }
    interaction.value = {
      kind: 'draw-shape',
      tool,
      startWorld: { ...world },
      current: { ...world },
      moved: false,
    }
  }

  /**
   * A press of the canvas with a shape tool armed (from the native pointer listener of
   * `BoardStage`): claims the press and its release, so the moves reach the canvas and the
   * release ends the creation. Clicking without moving creates the default shape (A-1).
   */
  function onShapeMouseDown(world: Point) {
    if (!host.editable()) return
    claim()
    takePress()
    const tool = host.tool()
    if (!isShapeTool(tool)) return
    startShapeDraw(tool, world)
  }

  /** A press of the canvas with the table tool armed: drags out a table box (PRD F-52). */
  function onTableMouseDown(world: Point) {
    if (!host.editable()) return
    claim()
    takePress()
    if (host.tool() !== 'table') return
    startShapeDraw('table', world)
  }

  /** A press of the canvas with the section tool armed: drags out a section box (PRD F-2). */
  function onSectionMouseDown(world: Point) {
    if (!host.editable()) return
    claim()
    takePress()
    if (host.tool() !== 'section') return
    startShapeDraw('section', world)
  }

  /** The eraser radius in world units at the current zoom. */
  function eraserRadiusWorld(): number {
    return ERASER_RADIUS / Math.max(0.01, host.scale())
  }

  /** Adds every freehand stroke the eraser trail touches to `erasedIds` (whole strokes). */
  function eraseWithPath(path: readonly Point[]): void {
    if (!path.length) return
    const next = new Set(erasedIds.value)
    for (const node of host.nodes()) {
      if (!isFreehandShape(node) || next.has(node.localId) || node.data?.locked) continue
      if (eraserHitsStroke(path, node, eraserRadiusWorld())) next.add(node.localId)
    }
    if (next.size !== erasedIds.value.size) erasedIds.value = next
  }

  /**
   * A press of the canvas with the brush tool armed (PRD F-58..F-60): starts a pen /
   * highlighter stroke or an eraser drag. The settings of the current sub-tool come from the
   * editor; the gesture stays in `draw-brush` until the pointer is released.
   */
  function onBrushMouseDown(world: Point) {
    if (!host.editable() || host.readOnly?.()) return
    const settings = host.brush?.() ?? defaultBrushSettings()
    claim()
    takePress()
    gestureRef = null
    lastMove = { x: world.x, y: world.y }
    const mode = settings.mode
    if (mode === 'eraser') {
      erasedIds.value = new Set()
      const state: Extract<Interaction, { kind: 'draw-brush' }> = {
        kind: 'draw-brush',
        mode: 'eraser',
        points: [],
        eraserPath: [{ x: world.x, y: world.y }],
        color: '',
        width: 0,
        last: { x: world.x, y: world.y },
        pointer: { x: world.x, y: world.y },
        moved: false,
      }
      interaction.value = state
      eraseWithPath(state.eraserPath)
      return
    }
    const sub = mode === 'highlighter' ? settings.highlighter : settings.pen
    const state: Extract<Interaction, { kind: 'draw-brush' }> = {
      kind: 'draw-brush',
      mode,
      points: [{ x: world.x, y: world.y }],
      eraserPath: [],
      color: sub.color,
      width: sub.width,
      last: { x: world.x, y: world.y },
      pointer: { x: world.x, y: world.y },
      moved: false,
    }
    interaction.value = state
    pendingStroke.value = { points: [{ x: world.x, y: world.y }], mode, color: sub.color, width: sub.width }
  }

  /** One move of the brush gesture: sample the stroke, or erase the strokes the trail hits. */
  function stepBrush(world: Point): void {
    const state = interaction.value
    if (state.kind !== 'draw-brush') return
    state.pointer = { x: world.x, y: world.y }
    const scale = Math.max(0.01, host.scale())
    if (state.mode === 'eraser') {
      if (Math.hypot(world.x - state.last.x, world.y - state.last.y) < 1 / scale) return
      state.eraserPath.push({ x: world.x, y: world.y })
      state.last = { x: world.x, y: world.y }
      state.moved = true
      eraseWithPath(state.eraserPath)
      return
    }
    // Sample the pointer as it moves: one point per screen pixel keeps the curve faithful
    // without storing every event's duplicate positions.
    if (Math.hypot(world.x - state.last.x, world.y - state.last.y) < Math.max(0.5, 1 / scale)) return
    if (state.points.length < 4000) state.points.push({ x: world.x, y: world.y })
    state.last = { x: world.x, y: world.y }
    state.moved = true
    pendingStroke.value = {
      points: state.points.map((point) => ({ x: point.x, y: point.y })),
      mode: state.mode,
      color: state.color,
      width: state.width,
    }
  }

  function onStageMouseMove(shift?: boolean, at?: Point | null, screen?: Point | null) {
    // One native move is one step of the gesture. Konva's drag-and-drop pipeline also feeds
    // every move to the stage (the handles and the objects are not draggable, but the stage
    // still dispatches the event), and running the handler twice per move would report two
    // steps for one pointer move. The second call of the same position is ignored.
    const now = at ?? host.pointer()
    const stateNow = interaction.value
    // A pan reads its positions in screen pixels so that applying the pan does not move the
    // point the next move is compared with (the world point under a fixed screen point
    // changes as the stage is panned, which halved every drag of the view).
    const panScreen = stateNow.kind === 'pan' && screen ? screen : null
    const stepPoint = panScreen ?? now
    const stepStart = panScreen && stateNow.kind === 'pan' ? stateNow.startScreen ?? null : stateNow.kind === 'pan' || stateNow.kind === 'marquee' ? stateNow.startWorld : null
    // A pan and a marquee are driven once per pointer position. The page delivers a move as
    // its `pointermove` and the compatibility `mousemove`, and re-dispatches it on the
    // window of every canvas (a copy carries the stage's own point, the press point for a
    // press on empty canvas). A position the canvas already stepped at, or one behind the
    // step it is at (the copy of a stage that did not move), is not a step of its own.
    if ((stateNow.kind === 'pan' || stateNow.kind === 'marquee') && stepPoint) {
      const ref = gestureRef
      if (ref && stepPoint.x === ref.x && stepPoint.y === ref.y) return
      if (ref && stepStart && Math.hypot(stepPoint.x - stepStart.x, stepPoint.y - stepStart.y) < Math.hypot(ref.x - stepStart.x, ref.y - stepStart.y)) return
      gestureRef = { x: stepPoint.x, y: stepPoint.y }
    }
    // A move of the very press starts the drag: the press position is not a move of it.
    // (It only records where the drag starts; it must not be stored as the last move,
    // or the first real move would be the same position and the drag would never begin.)
    if (stateNow.kind === 'move' && !stateNow.changed && now && stateNow.startWorld.x === now.x && stateNow.startWorld.y === now.y) {
      // `lastMove` stays the press of the gesture: the first step compares against it, so
      // that exactly one threshold applies to the first move (and the release at the press).
      return
    }
    // A handle press took this gesture over (D1): a move the object's handler still reports
    // for the same press is not a gesture of the press any more.
    // The handle that took the press keeps its own last position; the gesture's `lastMove`
    // (the press, when no move has been read yet) is left for the object handler's copy.
    if (stateNow.kind === 'move' && pressTakenByHandle) return
    // One position is one step; the recording of a position that returns to the last one
    // is not moved (Konva and the native listener both report every move). A pan is read in
    // its screen frame: the world point under the pointer stays put while the pan follows
    // it, so the world comparison would drop every other step of a drag of the view.
    if (stateNow.kind !== 'pan' && now && lastMove && now.x === lastMove.x && now.y === lastMove.y) return
    // `lastMove` records the last position, also when a move arrives without a world point
    // (`at` absent): the pointer did move, and the release compares against that position.
    // Leaving it at the press replays the whole drag on release (a body drag of +60/+30 was
    // written as +42/+21 — D1).
    // Without a point the last position stays: a move the canvas could not place is not a
    // position, and the next real one is still compared with the last real one.
    if (now && stateNow.kind !== 'pan') lastMove = { x: now.x, y: now.y }
    // A mouse move knows whether Shift is held right now, even if its key press never
    // reached this window (focus on a toolbar button). The ratio follows every move (AC-14).
    if (shift != null) shiftDown.value = shift
    const state = interaction.value
    if (state.kind === 'none') return
    const world = now ?? host.pointer()
    if (!world) return
    const scale = host.scale()
    if (state.kind === 'pan') {
      // F-02: the delta is taken in the fixed screen frame of the press when the host has
      // one; the world point under the pointer moves with the pan itself.
      const screenNow = panScreen ?? host.screenPoint?.() ?? null
      const fromScreen = state.startScreen && screenNow
      const dx = fromScreen ? screenNow.x - state.startScreen!.x : world.x - state.startWorld.x
      const dy = fromScreen ? screenNow.y - state.startScreen!.y : world.y - state.startWorld.y
      host.emitViewChange({
        scale,
        pan: {
          x: state.startPan.x + dx,
          y: state.startPan.y + dy,
        },
      })
      return
    }
    if (state.kind === 'marquee') {
      const box = rectFromPoints(state.startWorld, world)
      state.box = box
      if (!state.moved && Math.max(box.width, box.height) * scale < 3) return
      state.moved = true
      return
    }
    if (state.kind === 'draw-shape') {
      state.current = { x: world.x, y: world.y }
      state.moved = isShapeDrag(state.startWorld, world, scale)
      return
    }
    if (state.kind === 'draw-brush') {
      stepBrush(world)
      return
    }
    if (state.kind === 'draw-connector') {
      if (!state.moved && Math.max(Math.abs(world.x - state.from.x), Math.abs(world.y - state.from.y)) * scale < 3) return
      state.moved = true
      const snap = snapPortAt(host.nodes(), world, scale, { excludeLocalId: state.fromLocalId })
      state.targetId = snap?.target.localId ?? null
      state.targetPort = snap?.port ?? null
      state.to = snap ? snap.point : world
      return
    }
    if (state.kind === 'connect') {
      const connector = findNode(state.connectorId)
      if (!connector) return
      if (!state.moved) {
        state.moved = true
        // A grabbed end is shown following the pointer right away; the stored link is
        // replaced when the pointer is released.
        // A short drag that ends where it began (a click with a few pixels of jitter) leaves
        // the end where it was: the drawing, and the release, read this press point.
        const grabbed = state.otherEnd
        const reach = ENDPOINT_GRAB / host.scale()
        if (grabbed && Math.hypot(world.x - grabbed.x, world.y - grabbed.y) <= reach) {
          state.moved = false
          return
        }
      }
      // The other end keeps the stored point it had when the drag began: the line must not
      // jump while the moved end passes over an object (the link is decided on release).
      state.otherEnd ??= connectorEnds(connector)[state.end === 'from' ? 'to' : 'from']
      const snap = snapPortAt(host.nodes(), world, host.scale(), { excludeLocalId: connector.localId })
      state.targetId = snap?.target.localId ?? null
      state.targetPort = snap?.port ?? null
      const endPoint = snap ? snap.point : world
      const from = state.end === 'from' ? endPoint : state.otherEnd
      const to = state.end === 'to' ? endPoint : state.otherEnd
      pendingConnector.value = { from, to }
      return
    }
    if (state.kind === 'move') {
      stepMoveTo(world)
      return
    }
    if (state.kind === 'resize') {
      if (state.localId) {
        const node = findNode(state.localId)
        if (!node || node.type === 'group') return
        // A drawn line is moved by its ends, not by a box: the end under the pointer
        // follows it and the other end stays where it is.
        if (state.line) {
          const patch = lineResizePatch(state, world)
          if (!patch) return
          state.changed = true
          host.emitTransform({ localId: state.localId, patch })
          return
        }
        // The whole box is written at the press (see `onHandleMouseDown`), and every move of
        // the gesture that changes it writes one box. The release is the last box: it adds
        // no step of its own when the box is already there, and the store folds a step of
        // positions into the step that set the size (AC-14).
        const box = resizeTrackOf(state, world)
        const patch: GeometryPatch = {}
        if (box.x !== node.x) patch.x = box.x
        if (box.y !== node.y) patch.y = box.y
        if (Math.abs(box.width - node.width) > 0.001) patch.width = box.width
        if (Math.abs(box.height - node.height) > 0.001) patch.height = box.height
        // A freehand stroke scales its points with the box; its stroke width stays as set
        // (PRD F-61). The points travel in the same step as the geometry.
        if (isFreehandShape(node) && state.freehandPoints) {
          patch.data = { points: scaleFreehandPoints(state.freehandPoints, state.origin, box) }
        }
        if (!Object.keys(patch).length) return
        host.emitTransform({
          localId: state.localId,
          patch,
        })
      } else {
        // The box around a group or several objects is not rotated; `worldToLocal` with a
        // zero rotation only subtracts its corner.
        const origin = state.origin
        const objects = state.handleObjects ?? []
        if (!origin || origin.width <= 0 || origin.height <= 0 || !objects.length) return
        const box = resizeTrackOf(state, world)
        const ownSize = new Set(state.handleLocalIds ?? [])
        const items = resizeItemsOf(origin, box, objects, ownSize).flatMap((item) => {
          const node = findNode(item.localId)
          if (!node) return []
          const patch: GeometryPatch = {}
          if (item.patch.x != null && item.patch.x !== node.x) patch.x = item.patch.x
          if (item.patch.y != null && item.patch.y !== node.y) patch.y = item.patch.y
          if (item.patch.width != null && Math.abs(item.patch.width - node.width) > 0.001) patch.width = item.patch.width
          if (item.patch.height != null && Math.abs(item.patch.height - node.height) > 0.001) patch.height = item.patch.height
          const start = state.freehandStarts?.[item.localId]
          if (start && isFreehandShape(node)) {
            // A stroke in a multi / group resize follows the common box: its points scale
            // with the new box and its stroke width stays as set (F-61).
            const sx = origin.width > 0 ? box.width / origin.width : 1
            const sy = origin.height > 0 ? box.height / origin.height : 1
            const nextWidth = Math.max(1, start.box.width * sx)
            const nextHeight = Math.max(1, start.box.height * sy)
            if (Math.abs(nextWidth - node.width) > 0.001) patch.width = nextWidth
            if (Math.abs(nextHeight - node.height) > 0.001) patch.height = nextHeight
            patch.data = {
              points: scaleFreehandPoints(start.points, start.box, { width: nextWidth, height: nextHeight }),
            }
          }
          return Object.keys(patch).length ? [{ localId: item.localId, patch }] : []
        })
        if (!items.length) return
        host.emitTransform({ localId: '', patch: {}, items })
      }
      return
    }
    if (state.kind === 'rotate') {
      const nodes = selectedNodes.value
      if (nodes.length > 1) {
        // Several objects rotate around the centre of their common box, as one rigid body:
        // every object turns by the same angle and its centre moves along the same circle.
        // Only the angle is rotation, so the boxes keep their width and height (AC-15).
        const box = state.multiBox ?? selectionBounds.value
        if (!box) return
        const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        const angle = (Math.atan2(world.y - center.y, world.x - center.x) * 180) / Math.PI
        let delta = normalizeAngle(angle - state.startAngle)
        if (shiftDown.value) delta = Math.round(delta / 15) * 15
        const origins = state.multiOrigins ?? []
        host.emitTransform({
          localId: '',
          patch: {},
          items: origins.map((origin) => {
            const turn = rotatePoint(origin.center, center, delta)
            // Every object of the step is sent on every move: the moves of a drag are merged
            // into the object's last change, so an object left out of a later move would
            // keep its coordinates from that move (the next one would see it at the wrong
            // place). Sending both objects with every move keeps them in step.
            return {
              localId: origin.localId,
              patch: { x: turn.x - origin.width / 2, y: turn.y - origin.height / 2, rotation: normalizeAngle(origin.rotation + delta) },
            }
          }),
        })
        return
      }
      const node = findNode(state.localId) ?? nodes[0]
      if (!node) return
      const center = nodeCenter(node)
      const angle = (Math.atan2(world.y - center.y, world.x - center.x) * 180) / Math.PI
      let rotation = normalizeAngle(state.startRotation + (angle - state.startAngle))
      if (shiftDown.value) rotation = Math.round(rotation / 15) * 15
      host.emitTransform({ localId: node.localId, patch: { rotation } })
    }
  }

  function endInteraction(onlyIfHeld = false, release: Point | null = fullPointer(), movedTo?: Point | null) {
    // A plain press of the selection frame is only a click: release does not clear the
    // selection the press just made (AC-8 deletes what a click selected).
    if (onlyIfHeld) return
    if (interaction.value.kind === 'none') return
    const state = interaction.value
    if (state.kind === 'move') {
      // The pointer of a drag is read directly: the shared pointer is owned by the canvas
      // that Konva reports to, and a drag of an object leaves it one frame behind.
      // The moves of the drag reported every object at its last point. The canvas passes
      // where its drag moved (`movedTo`): `null` when its moves covered the release (and
      // for a click that never moved), a point only when it ended between two moves. A
      // release that ends a drag adds no step of its own (D1).
      if (movedTo !== undefined) {
        if (movedTo && (!lastMove || movedTo.x !== lastMove.x || movedTo.y !== lastMove.y)) stepMoveTo(movedTo)
      } else if (!lastMove || !release || release.x !== lastMove.x || release.y !== lastMove.y) stepMoveTo(release)
    }
    if (onlyIfHeld && state.kind === 'move' && host.selected().join(',') !== localSelection.value.join(',')) return
    // The gesture is finished before its result is reported: reporting it makes the parent
    // pass the same list back, and that must not be mistaken for a gesture in progress.
    interaction.value = { kind: 'none' }
    lastMove = null
    gestureRef = null
    pressTakenByHandle = false
    if (state.kind === 'marquee') finishMarquee(state)
    // A second press on the end of a line that was already picked releases the selection:
    // the press that did not move the line is a click on the end, and the selection goes
    // where the pointer is.
    if (state.kind === 'resize' && state.line?.toggleOff && !state.changed) {
      activeLineEnd.value = null
      setSelection([])
    }
    // The editor ends a gesture for every release it hears: the move a handle press converted
    // closed its gesture at the start, and a resize that never moved opened no step, so this
    // press still has to close what the editor holds (D1). A resize that reported its box
    // already closed its step with the first report.
    if (convertedMoveClosed) {
      host.emitGestureEnd()
      convertedMoveClosed = false
    } else if (state.kind === 'move' || state.kind === 'resize') host.emitGestureEnd()
    if (state.kind === 'draw-shape') {
      const end = movedTo ?? release ?? state.current
      const moved = isShapeDrag(state.startWorld, end, host.scale())
      if (state.tool === 'table') {
        // PRD F-52: a click without a drag creates no table; the tool stays armed.
        if (moved) host.emitCreate('table', state.startWorld, shapeDragRect(state.startWorld, end))
      } else if (state.tool === 'section') {
        if (moved) host.emitCreate('section', state.startWorld, shapeDragRect(state.startWorld, end))
        else host.emitCreate('section', state.startWorld)
      } else if (moved) host.emitCreate(state.tool, state.startWorld, shapeDragRect(state.startWorld, end))
      else host.emitCreate(state.tool, state.startWorld)
    }
    if (state.kind === 'draw-brush') {
      const end = movedTo ?? release ?? state.pointer
      if (state.mode === 'eraser') {
        if (end && state.eraserPath.length) {
          const last = state.eraserPath[state.eraserPath.length - 1]
          if (Math.hypot(end.x - last.x, end.y - last.y) > 0.001) {
            state.eraserPath.push({ x: end.x, y: end.y })
            eraseWithPath(state.eraserPath)
          }
        }
        const ids = [...erasedIds.value]
        // One eraser action removes all crossed strokes as one step (F-60).
        if (ids.length) host.emitEraseFreehand?.(ids)
        erasedIds.value = new Set()
      } else {
        if (end && state.points.length) {
          const last = state.points[state.points.length - 1]
          if (Math.hypot(end.x - last.x, end.y - last.y) > 0.01) state.points.push({ x: end.x, y: end.y })
        }
        const simplified = limitStrokePoints(simplifyStroke(state.points))
        if (simplified.length) {
          host.emitCreateFreehand?.({
            points: simplified,
            mode: state.mode,
            color: state.color,
            width: state.width,
          })
        }
        pendingStroke.value = null
      }
    }
    if (state.kind === 'draw-connector') {
      const snap = state.moved
        ? snapPortAt(host.nodes(), state.to, host.scale(), { excludeLocalId: state.fromLocalId })
        : null
      const target = snap?.target ?? null
      const fromTarget = state.fromLocalId ? findNode(state.fromLocalId) : null
      const fromPort = fromTarget && state.fromPort && isConnectableTarget(fromTarget) ? state.fromPort : null
      const from = fromTarget ? (fromPort ? portPointOn(fromTarget, fromPort) : nodeCenter(fromTarget)) : state.from
      const to = snap ? snap.point : state.to
      if (state.moved) {
        host.emitCreateConnector({
          from,
          fromLocalId: state.fromLocalId,
          fromPort,
          to,
          toLocalId: target?.localId ?? null,
          toPort: snap?.port ?? null,
        })
      }
    }
    if (state.kind === 'connect') {
      const connector = findNode(state.connectorId)
      const point = pendingConnector.value ?? lastMove
      if (connector && state.moved && point) {
        const at = state.end === 'from' ? point.from : point.to
        // The link of this drop is written once, here, not while the end is dragged (a move
        // that passed an object must not re-attach the end, D1 / AC-17). Only a drop that
        // lands on a connection point links the end: a drop on empty canvas frees it, and a
        // drop back on the object it was attached to leaves it there (AC-17).
        const target = state.targetId ? findNode(state.targetId) : null
        if (target && state.targetPort) {
          host.emitAttachConnector({ connectorId: connector.localId, end: state.end, targetId: target.localId, port: state.targetPort })
        } else {
          // A free end keeps the point of the release: it is written in the same `updateData`
          // as the link, so the stored end is the drop and the line does not stay on the object
          // it left (AC-17).
          host.emitAttachConnector({ connectorId: connector.localId, end: state.end, targetId: null, point: at })
        }
      }
    }
    pendingConnector.value = null
    // A rotation opens its step here, from the native release. A resize only opens one: its
    // step was already closed at the start of the gesture (see `onHandleMouseDown`).
    if (state.kind === 'rotate') host.emitGestureEnd()
  }

  /**
   * Where the box of a resize is at this pointer position. The pointer is only where the
   * handle was grabbed; its offset from the handled corner is kept, so the drag moves the
   * edges the handle moves by the pointer delta (AC-14). The size is the one recorded when
   * the handle was pressed: the release of the native drag does not change the box, only
   * the place of its handled corner.
   */
  function resizeTrackOf(state: Extract<Interaction, { kind: 'resize' }>, world?: Point | null): BoardBox {
    host.emitGestureStart()
    return resizeBoxOf(state, shiftDown.value, world)
  }

  /**
   * The box a handle drag produces. The pointer is where it is now; its offset from where it
   * grabbed the handle is kept, so the drag moves the edges of the handle by the delta of
   * the pointer (AC-14). `resizeBox` reads the pointer in the frame of the box: (0, 0) is
   * its top-left corner and (width, height) its bottom-right; a rotated box is turned back
   * around its centre first.
   */
  function resizeBoxOf(state: Extract<Interaction, { kind: 'resize' }>, keepRatio: boolean, world?: Point | null): BoardBox {
    const origin = state.origin
    const center = { x: origin.x + origin.width / 2, y: origin.y + origin.height / 2 }
    // The canvas reports the pointer in the stage's world frame while a gesture is on: the
    // box's edges follow the pointer of the move.
    const pointer = world ?? host.pointer()
    if (!pointer) return { ...origin }
    const handle = state.handle
    const at = { x: pointer.x, y: pointer.y }
    const point = state.rotation ? rotatePoint(at, center, -state.rotation) : at
    // AC-14: a corner changes both edges, a side handle one (it pins the axis it does not
    // own). SE: right/bottom, NW: left/top, E/W: the height stays, N/S: the width stays.
    const local: Point = { x: point.x - origin.x, y: point.y - origin.y }
    if (!keepRatio) {
      if (handle === 'e' || handle === 'w') local.y = origin.height
      if (handle === 'n' || handle === 's') local.x = origin.width
    }
    const box = resizeBox(origin, state.handle, local, keepRatio)
    const target = state.localId ? findNode(state.localId) : null
    return target?.type === 'section' ? clampSectionResize(box, state.handle, origin) : box
  }

  /**
   * The geometry a drag of one end of a drawn line produces.
   *
   * The end under the pointer follows it (the offset it was grabbed with is kept), the
   * other end stays exactly where it was, and the line may point in any direction: the
   * end may swing over the other one and around it, as often as the pointer goes. The
   * frame of the line is the box around its two ends, and the ends themselves are
   * written with it, so the canvas keeps drawing the line from the ends it stores.
   */
  function lineResizePatch(state: Extract<Interaction, { kind: 'resize' }>, world?: Point | null): GeometryPatch | null {
    const line = state.line
    if (!line) return null
    const pointer = world ?? host.pointer()
    if (!pointer) return null
    host.emitGestureStart()
    const dragged = { x: pointer.x + line.grab.x, y: pointer.y + line.grab.y }
    const fixed = line.index === 0 ? line.ends.to : line.ends.from
    const ends = line.index === 0 ? { from: dragged, to: fixed } : { from: fixed, to: dragged }
    const frame = lineFrameFromEnds(ends)
    return {
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      // The line keeps the ends it has; the rotation of its frame is not needed to draw
      // it and would only move the end that has to stay where it is.
      rotation: 0,
      data: {
        ends: [
          { x: frame.ends.from.x, y: frame.ends.from.y },
          { x: frame.ends.to.x, y: frame.ends.to.y },
        ],
      },
    }
  }


  function onHandleMouseDown(handle: ResizeHandle, localId: string, event: any) {
    if (event) event.cancelBubble = true
    if (!host.editable() || host.readOnly?.()) return
    // The press's repeat begins the resize: a move the object's handler started for the same
    // press is dropped, or the rest of the drag would move the object instead (D1 repeat).
    // Its step is ended here, not carried into the resize, and the objects' original
    // positions are forgotten: the editor replays the start of a drag only for a move.
    convertMoveToResize()
    pressTakenByHandle = true
    // The canvas found this handle at its exact native press; the gesture is the resize,
    // not the move of the object whose corner handler Konva also delivered the press to.
    if (interaction.value.kind === 'resize' && interaction.value.handle === handle) return
    claim()
    if (interaction.value.kind === 'resize') return
    // A selected line has no box of its own to resize: its handles sit on its ends, so a handle
    // of a line is never a resize, whichever name the press carried (AC-17).
    if (!localId && selectionBounds.value && host.selected().some((id) => findNode(id)?.type === 'connector')) {
      const onLine = pressPoint() ?? host.pointer()
      const atEnd = onLine ? connectorEndAt(onLine) : null
      const line = atEnd ? findNode(atEnd.connectorId) : null
      if (atEnd && line) {
        interaction.value = {
          kind: 'connect',
          connectorId: line.localId,
          end: atEnd.end,
          fromLocalId: connectorEndNodeId(line, 'from') != null ? String(connectorEndNodeId(line, 'from')) : null,
          toLocalId: connectorEndNodeId(line, 'to') != null ? String(connectorEndNodeId(line, 'to')) : null,
          otherEnd: null,
          targetId: null,
          targetPort: null,
          moved: false,
        }
        return
      }
    }
    const box = localId ? null : selectionBounds.value
    if (!localId && !box) return
    const node = localId ? findNode(localId) : null
    if (localId && !node) return
    // A selected line draws its resize handles on its own ends: the press goes to the end
    // under it, or the end could not be grabbed while the line is selected (PRD F-11).
    // The canvas found this handle at its exact press; the Konva pointer of the same
    // press may be missing (Konva answers without a position before its first move), so
    // the recorded press is read first.
    const world = pressPoint() ?? host.pointer()
    // `localId` names the line the handle belongs to: the press at the handle's corner
    // (`pressPoint`) can be the point where the line leaves the object it is attached to, and
    // two ends there would otherwise be told apart by order alone (D1, AC-17).
    // A selected line shows its handles on its own ends: the handle under the exact press
    // A line shows its resize handles on its two ends: the exact press is the grab point.
    // Only the selected connection line drags its own end here. A drawn line or a shape
    // that has a connection attached at its handle still resizes/moves its own end.
    const selectedIsConnector = !localId || node?.type === 'connector'
    const end = selectedIsConnector && world ? connectorEndAt(world) : null
    if (end) {
        const connector = findNode(end.connectorId)
        if (connector) {
          interaction.value = {
            kind: 'connect',
            connectorId: connector.localId,
            end: end.end,
            fromLocalId: connectorEndNodeId(connector, 'from') != null ? String(connectorEndNodeId(connector, 'from')) : null,
            toLocalId: connectorEndNodeId(connector, 'to') != null ? String(connectorEndNodeId(connector, 'to')) : null,
            otherEnd: null,
            targetId: null,
            targetPort: null,
            moved: false,
          }
          return
        }
    }
    const origin: BoardBox = node
      ? { x: node.x, y: node.y, width: node.width, height: node.height }
      : { ...(box as BoardBox) }
    // The step of a resize opens with its first move (see `resizeTrackOf`): a click on a
    // handle leaves no empty step. The box itself is written by the first move, with the
    // whole geometry, so the step's prior is the box before the drag (AC-14).
    const rotation = node?.rotation ?? 0
    // A drawn line has no box to resize: its handles are the two dots on its ends, and a
    // press on one of them moves that end. The other end stays where it is, and the moved
    // end follows the pointer in any direction (it may even swing over the other one).
    let line: Extract<Interaction, { kind: 'resize' }>['line']
    if (node && isLineShape(node)) {
      const ends = lineEnds(node)
      const index = handle === 'se' ? 1 : 0
      const end = index === 0 ? ends.from : ends.to
      const grab = world ? { x: world.x - end.x, y: world.y - end.y } : { x: 0, y: 0 }
      // A second press on the end that is already picked releases the selection: the pick
      // is a toggle, and the release happens where the pointer is.
      const pick = lineEndPick(activeLineEnd.value, node.localId, index)
      activeLineEnd.value = pick.next
      line = { ends, index, grab, toggleOff: pick.toggleOff }
    }
    interaction.value = {
      kind: 'resize', localId, handle, origin, rotation, startSize: { ...origin },
      line,
      freehandPoints: node && isFreehandShape(node) ? freehandLocalPoints(node) : undefined,
      freehandStarts: localId ? undefined : Object.fromEntries(
        resizeObjects().flatMap((object) => {
          const item = findNode(object.localId)
          return item && isFreehandShape(item)
            ? [[object.localId, { points: freehandLocalPoints(item), box: { ...object.box } }]]
            : []
        }),
      ),
      handleObjects: localId ? undefined : resizeObjects(),
      handleLocalIds: localId ? [localId] : resizeObjects().map((object) => object.localId),
    }
  }

  function onRotateMouseDown(localId: string, event: any) {
    if (event) event.cancelBubble = true
    if (!host.editable() || host.readOnly?.()) return
    if (interaction.value.kind === 'rotate') return
    convertMoveToResize()
    const nodes = selectedNodes.value
    const node = findNode(localId) ?? nodes[0]
    // The press the canvas found on the rotation handle (see `onHandleMouseDown`).
    const world = pressPoint() ?? host.pointer()
    if (!node || !world) return
    const box = selectionBounds.value
    const center = nodes.length > 1 && box
      ? { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      : nodeCenter(node)
    host.emitGestureStart()
    interaction.value = {
      kind: 'rotate',
      localId: node.localId,
      center,
      startAngle: (Math.atan2(world.y - center.y, world.x - center.x) * 180) / Math.PI,
      startRotation: node.rotation,
      multiBox: nodes.length > 1 && box ? { ...box } : undefined,
      multiOrigins: nodes.length > 1
        ? nodes.map((item) => ({ localId: item.localId, center: nodeCenter(item), width: item.width, height: item.height, rotation: item.rotation }))
        : undefined,
    }
  }

  function rotatePoint(point: Point, center: Point, degree: number): Point {
    const rad = (degree * Math.PI) / 180
    const dx = point.x - center.x
    const dy = point.y - center.y
    return { x: center.x + dx * Math.cos(rad) - dy * Math.sin(rad), y: center.y + dx * Math.sin(rad) + dy * Math.cos(rad) }
  }

  function onWheel(event: WheelEvent) {
    if (!host.editable()) return
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const world = host.pointer()
    if (!world) return
    const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
    const scale = Math.min(4, Math.max(0.1, host.scale() * factor))
    if (scale === host.scale()) return
    host.emitViewChange({
      scale,
      pan: { x: world.x - world.x * scale, y: world.y - world.y * scale },
    })
  }

  function setSpace(value: boolean): void {
    spaceDown.value = value
  }

  function setShift(value: boolean): void {
    shiftDown.value = value
  }

  /** The hovered point while the eraser sub-tool is armed (shows the eraser ring). */
  function setBrushHover(point: Point | null): void {
    brushHover.value = point ? { x: point.x, y: point.y } : null
  }

  function resetKeys(): void {
    spaceDown.value = false
    shiftDown.value = false
  }

    /**
     * A press on the visible handle spot of an object that is not selected (its handles are
     * not drawn): the press selects the object and starts the same resize a press on its
     * drawn handle would (AC-29). The selection is reported before the resize is opened, so
     * the box the resize reads is the object's own.
     */
  function onUnselectedHandle(localId: string, handle: ResizeHandle, _event?: any): void {
    const node = findNode(localId)
    if (!node || !host.editable() || host.readOnly?.()) return
    const shown = interaction.value
    if (shown.kind === 'resize' || shown.kind === 'rotate' || shown.kind === 'connect') return
    if (interaction.value.kind === 'move' && !interaction.value.changed) host.emitGestureEnd()
    setSelection([node.localId])
    onHandleMouseDown(handle, node.localId, _event)
  }

  /** The object a resize handle acts on: one selected object of its own; else the whole selection. */
  function resizableNode(): BoardNode | null {
    const nodes = selectedNodes.value
    return nodes.length === 1 && nodes[0].type !== 'connector' && nodes[0].type !== 'group' ? nodes[0] : null
  }

  /** The object the rotation handle starts from; a multiline selection rotates as a whole. */
  function rotatableNode(): BoardNode | null {
    const nodes = selectedNodes.value
    return nodes.length ? nodes[0] : null
  }

  return {
    interaction: interaction as Ref<Interaction>,
    pendingConnector,
    localSelection,
    pressedByNative: () => pressedByNative,
    debug: () => ({ pressedByNative, nativePress, canvas: pressedByCanvas, last: pressHandled ? null : lastPressedAt, kind: interaction.value.kind, hostPointer: host.pointer() }),
    setPressedByNative: (value: boolean) => { pressedByNative = value },
    nativePress: () => nativePress,
    setNativePress: (value: boolean) => { nativePress = value },
    lastPress: () => (pressHandled ? null : lastPressedAt),
    /**
     * Records a press of this canvas once. `false` means the press is already being handled
     * (an object's handler ran before the canvas fill heard the same press), and starting a
     * second gesture from it would clear the selection the first one just made.
     */
    pressHandled: () => pressHandled,
    beginPress: (at: Point) => {
      freePressIfIdle()
      if (pressHandled) return false
      lastPressedAt = { ...at }
      setPressPoint(at)
      return true
    },
    /**
     * The canvas found the press of a handle before Konva: the press that `beginPress`
     * recorded is the handle's, not another gesture's. It is marked as handed over, so a
     * Konva handler that hears the same press after this one leaves it alone.
     */
    takeHandlePress: () => {
      pressHandled = true
      lastPressedAt = null
    },
    /** A press on this canvas owns the page's release (see `listenCanvasRelease`). */
    claimCanvas: claim,
    /**
     * Ends the move a press opened before the same press was read as a handle press: the
     * move is no gesture of its own, and the resize that follows is the gesture of that
     * press (D1). Nothing is reported for it.
     */
    dropStartedMove: () => {
      if (interaction.value.kind !== 'move' || interaction.value.changed) return
      interaction.value = { kind: 'none' }
      lastMove = null
      dragOrigins = null
      host.startDrag?.(null)
    },
    /** The selection reported to the view (local and parent agree; the view reads this). */
    selected: computed(() => localSelection.value),
    spaceDown,
    shiftDown,
    selectedNodes,
    selectionBounds,
    multipleSelection,
    marquee,
    pendingLine,
    pendingSnap,
    pendingShape,
    pendingTable,
    pendingSection,
    pendingStroke,
    erasedIds,
    eraserPointer: computed<Point | null>(() => {
      const state = interaction.value
      if (state.kind === 'draw-brush' && state.mode === 'eraser') return state.pointer
      if (host.tool() === 'brush' && (host.brush?.() ?? defaultBrushSettings()).mode === 'eraser') return brushHover.value
      return null
    }),
    onBrushMouseDown,
    setBrushHover,
    selectableNode,
    lockedHandleSpots,
    pickBox,
    nodesInRect,
    resizableNode,
    rotatableNode,
    membersForDrag,
    attachTargetAt,
    showEndpoints: computed(() => selectedNodes.value.some((node) => node.type === 'connector')),
    /** The end of a drawn line the user picked last; its dot is shown as picked. */
    activeLineEnd,
    watchSelection,
    setSelection,
    onNodeMouseDown,
    onStageMouseDown,
    onEmptyMouseDown,
    onShapeMouseDown,
    onTableMouseDown,
    onSectionMouseDown,
    onConnectorToolMouseDown,
    onStageMouseMove,
    beginRightPan,
    /** A press starts a new gesture: the next move names the canvas it belongs to. */
    connectorEndAt: (point: Point) => connectorEndAt(point),
    endInteraction,
    /** The start of the drag this canvas last opened; null once a handle takes it over (D1). */
    lastDragStart: () => dragOrigins,
    onHandleMouseDown,
    onUnselectedHandle,
    onConnectorEndMouseDown,
    onRotateMouseDown,
    onWheel,
    setSpace,
    setShift,
    resetKeys,
  }
}

export type BoardInteraction = ReturnType<typeof createBoardInteraction>
