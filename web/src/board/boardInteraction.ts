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
import { pointerScreen } from './boardViewport'
import {
  boxContainsPoint,
  connectorEndNodeId,
  connectorEnds,
  nodeBounds,
  nodeCenter,
  rectContains,
  rectFromPoints,
  selectionBoxOf,
  unionBox,
  resizeBox,
  normalizeAngle,
  type BoardBox,
  type BoardNode,
  type BoardRect,
  type BoardTool,
  type Point,
  type ResizeHandle,
} from './boardModel'

export type GeometryPatch = Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation'>>

export interface BoardInteractionHost {
  /** The live objects of the board. */
  nodes(): BoardNode[]
  editable(): boolean
  tool(): BoardTool
  scale(): number
  pan(): Point
  /** The selection the editor knows; the canvas reports its own through `setSelection`. */
  selected(): string[]
  setSelection(next: string[]): void
  /** The pointer in board (world) coordinates. */
  pointer(): Point | null
  emitTransform(payload: { localId: string; patch: GeometryPatch; items?: { localId: string; patch: GeometryPatch }[]; skipIds?: string[] }): void
  /**
   * Shows a whole drag before it is reported. The reported event carries one patch per
   * object, and the store only records the fields that differ: the frame has to be drawn
   * from the gesture itself, not from a copy of the objects that is updated later.
   */
  previewDrag?(items: { localId: string; patch: GeometryPatch }[]): void
  /** The start of a drag: the point the pointer was pressed at and the objects it moves. */
  startDrag?(payload: { start: Point; items: { localId: string; patch: { x: number; y: number } }[] }): void
  emitGestureStart(): void
  emitGestureEnd(): void
  emitCreate(kind: BoardTool, at: Point): void
  emitCreateConnector(payload: { from: Point; fromLocalId: string | null; to: Point; toLocalId: string | null }): void
  emitAttachConnector(payload: { connectorId: string; end: 'from' | 'to'; targetId: string | null }): void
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
const ENDPOINT_GRAB = 9

type Interaction =
  | { kind: 'none' }
  | { kind: 'pan'; startWorld: Point; startPan: Point }
  | { kind: 'move'; startWorld: Point; origins: { localId: string; x: number; y: number }[]; changed: boolean }
  | { kind: 'marquee'; startWorld: Point; box: BoardRect; base: string[]; moved: boolean }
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
      /** The objects a common-box resize changes, with their boxes at its start. */
      handleObjects?: { localId: string; box: BoardBox }[]
      /** The objects whose size was written when the handle was pressed. */
      handleLocalIds?: string[]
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
      moved: boolean
    }
  | {
      kind: 'draw-connector'
      from: Point
      fromLocalId: string | null
      to: Point
      targetId: string | null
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

export function createBoardInteraction(host: BoardInteractionHost) {
  const canvas = host.canvas ?? ''
  /** The press of this canvas claims the release of the page (see `listenCanvasRelease`). */
  const claim = () => {
    pressedByCanvas = canvas
  }
  const interaction = ref<Interaction>({ kind: 'none' })
  /**
   * Where the last native press landed, while the button is still down. It belongs to one
   * mount: every canvas in the page listens to the same window press, and a preview's press
   * must not become the start of the editor's drag.
   */
  let lastPressedAt: Point | null = null

  /** The line drawn while a connection end is dragged to a new object. */
  const pendingConnector = ref<{ from: Point; to: Point } | null>(null)
  /** The selection this canvas reported last; see `watchSelection`. */
  const localSelection = ref<string[]>(host.selected() ? [...host.selected()] : [])
  const spaceDown = ref(false)
  const shiftDown = ref(false)
  let reported: string | null = null
  /** The last pointer position the move step ran for; the same position is one move. */
  let lastMove: Point | null = null

  function findNode(localId: string): BoardNode | undefined {
    return host.nodes().find((node) => node.localId === localId)
  }

  function setSelection(next: string[]): void {
    localSelection.value = next
    ;(globalThis as unknown as { __b2sel?: string[] }).__b2sel = next
    reported = next.join(',')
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
    if (state.kind === 'draw-connector' && state.moved) return rectFromPoints(state.from, state.to)
    return null
  })

  const pendingLine: ComputedRef<{ from: Point; to: Point } | null> = computed(() => {
    const state = interaction.value
    if (state.kind === 'draw-connector' && state.moved) return { from: state.from, to: state.to }
    if (state.kind === 'connect') return pendingConnector.value
    return null
  })


  /**
   * The object a click on `node` picks: the outermost group that contains it, so a member can
   * never be picked on its own (PRD F-10).
   */
  function selectableNode(node: BoardNode): BoardNode {
    let current = node
    const seen = new Set<string>([node.localId])
    for (let depth = 0; depth < 8 && current.parentId != null; depth += 1) {
      const parentId: number = current.parentId
      const parent = host.nodes().find(
        (candidate) => candidate.type === 'group' &&
          // A stored link is the row id of the group, which the group object carries as its
          // server id; a new group is named by its temp id until the answer arrives.
          relationshipKeys(candidate).includes(parentId),
      )
      if (!parent || seen.has(parent.localId)) break
      seen.add(parent.localId)
      current = parent
    }
    return current
  }

  /** The box an object occupies for selection: a group counts by the boxes of its members. */
  function pickBox(node: BoardNode): BoardBox {
    return selectionBoxOf(node, host.nodes())
  }

  /**
   * Objects that a selection rectangle picks: the top-level objects it *completely* contains
   * (PRD F-7, AC-12). A rotated object counts by its bounding box; a group by the bounding
   * box of its members, so the whole group has to be inside the rectangle.
   */
  function nodesInRect(box: BoardRect): string[] {
    return host.nodes()
      .filter((node) => node.parentId == null)
      // A locked object can be picked on its own (to unlock it) but a rectangle does not
      // take it along with its neighbours (PRD F-25, AC-32).
      .filter((node) => !node.data?.locked)
      .filter((node) => rectContains(box, pickBox(node)))
      .map((node) => node.localId)
  }

  /** A line whose ends are both attached; its own box and rotation are not used. */
  function isAttachedLine(node: BoardNode): boolean {
    return node.type === 'connector' && connectorEndNodeId(node, 'from') != null && connectorEndNodeId(node, 'to') != null
  }

  /** The selection frame around the selection. */
  const selectionBounds: ComputedRef<BoardBox | null> = computed(() => {
    const boxes = selectedNodes.value
      .filter((node) => !isAttachedLine(node))
      .map((node) => nodeBounds(node))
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
      seen.add(node.localId)
      origins.push({ localId: node.localId, x: node.x, y: node.y })
    }
    const hasLockedMember = (group: BoardNode): boolean =>
      membersForDrag(group).some((member) => member.data?.locked || (member.type === 'group' && hasLockedMember(member)))
    for (const localId of selection) {
      const node = findNode(localId)
      if (!node) continue
      if (node.type === 'group' && hasLockedMember(node)) continue
      add(node)
      if (node.type === 'group') for (const member of membersForDrag(node)) add(member)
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
      for (const member of membersForDrag(node)) objects.push({ localId: member.localId, box: nodeBounds(member) })
    }
    return objects
  }

  /** The object under the pointer that a connection end can attach to. */
  function attachTargetAt(point: Point, excludeLocalId: string | null): BoardNode | null {
    // The topmost object first: the one the user sees under the pointer wins.
    const candidates = [...host.nodes()]
      .filter((node) => node.localId !== excludeLocalId && node.type !== 'connector' && node.type !== 'group')
      .sort((a, b) => b.zIndex - a.zIndex || b.localId.localeCompare(a.localId))
    for (const node of candidates) {
      const center = nodeCenter(node)
      const local = rotatePointInto(point, center, node.rotation)
      if (boxContainsPoint({ x: node.x, y: node.y, width: node.width, height: node.height }, local)) return node
    }
    return null
  }

  /** The end of a connection line near the pointer, if the press is on one. */
  function connectorEndAt(point: Point): { connectorId: string; end: 'from' | 'to' } | null {
    const tolerance = ENDPOINT_GRAB / host.scale()
    for (const node of host.nodes()) {
      if (node.type !== 'connector') continue
      const ends = connectorEnds(node)
      for (const end of ['from', 'to'] as const) {
        const at = ends[end]
        if (Math.hypot(at.x - point.x, at.y - point.y) <= tolerance * 1.6) return { connectorId: node.localId, end }
      }
    }
    return null
  }

  function onNodeMouseDown(node: BoardNode, event: any) {
    claim()
    if (event) event.cancelBubble = true
    if (!host.editable()) return
    // The object is read again here: a press may come from a canvas that was built before
    // the latest change.
    node = findNode(node.localId) ?? node
    // Cancelling the default of the mouse down keeps the focus in the text overlay.
    if (event?.evt?.preventDefault) event.evt.preventDefault()
    // Konva reports a shape's press before the native listener of the canvas: the pointer
    // of this move may still be the one of the previous move, so the press position that
    // the native listener recorded is the one the drag has to start from.
    const world = lastPressedAt ?? host.pointer()
    if (!world) return
    // A locked object takes no press, even from a canvas built before it was locked.
    if (node.data?.locked) {
      interaction.value = { kind: 'none' }
      return
    }
    if (host.tool() === 'connector') {
      const target = selectableNode(node)
      interaction.value = {
        kind: 'draw-connector',
        from: nodeCenter(target),
        fromLocalId: target.localId,
        to: world,
        targetId: null,
        moved: false,
      }
      return
    }
    if (host.tool() !== 'select') {
      host.emitCreate(host.tool(), world)
      return
    }
    if (spaceDown.value) {
      interaction.value = { kind: 'pan', startWorld: world, startPan: { ...host.pan() } }
      return
    }
    // A press on the end of a connection line grabs that end (PRD F-11).
    if (node.type === 'connector') {
      const end = connectorEndAt(world)
      if (end) {
        interaction.value = {
          kind: 'connect',
          connectorId: end.connectorId,
          end: end.end,
          fromLocalId: connectorEndNodeId(node, 'from') != null ? String(connectorEndNodeId(node, 'from')) : null,
          toLocalId: connectorEndNodeId(node, 'to') != null ? String(connectorEndNodeId(node, 'to')) : null,
          moved: false,
        }
        return
      }
    }
    // A click anywhere on a grouped object picks the group, not the member under the pointer.
    const target = selectableNode(node)
    let selection = currentSelection()
    const shift = shiftDown.value || !!event?.evt?.shiftKey
    if (shift) {
      // Shift toggles the clicked object in or out of the selection (PRD F-7, AC-13).
      selection = selection.includes(target.localId)
        ? selection.filter((localId) => localId !== target.localId)
        : [...selection, target.localId]
      setSelection(selection)
      if (!selection.includes(target.localId)) {
        interaction.value = { kind: 'none' }
        return
      }
    }
    // The press landed on this object: it is part of the selection even if the canvas still
    // showed the list from before (a replay can remove and draw the object again).
    if (!selection.includes(target.localId)) {
      if (shift) {
        setSelection(selection)
        return
      }
      selection = [target.localId]
      setSelection(selection)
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
    const opened: Interaction = { kind: 'move', startWorld: world, origins, changed: false }
    interaction.value = opened
    host.startDrag?.({ start: world, items: origins.map((origin) => ({ localId: origin.localId, patch: { x: origin.x, y: origin.y } })) })
    host.emitGestureStart()
    if (interaction.value !== opened) interaction.value = opened
  }

  function onStageMouseDown(event: any) {
    // Konva reports the press of an object to the stage as well. The stage belongs to a
    // canvas that already took the press natively (or a Konva node of another canvas did).
    if (!host.editable()) return
    if (event?.evt?.preventDefault) event.evt.preventDefault()
    const world = host.pointer()
    if (!world) return
    if (spaceDown.value || event?.evt?.button === 1) {
      interaction.value = { kind: 'pan', startWorld: world, startPan: { ...host.pan() } }
      return
    }
    if (host.tool() === 'connector') {
      const target = attachTargetAt(world, null)
      interaction.value = {
        kind: 'draw-connector',
        from: target ? nodeCenter(target) : world,
        fromLocalId: target?.localId ?? null,
        to: world,
        targetId: null,
        moved: false,
      }
      return
    }
    if (host.tool() !== 'select') {
      host.emitCreate(host.tool(), world)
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
  function onEmptyMouseDown(shiftKey = false) {
    if (!host.editable()) return
    claim()
    const world = host.pointer()
    if (!world) return
    // With a drawing tool the empty press places the new object (PRD F-6); the tool does
    // not start a selection rectangle.
    if (host.tool() !== 'select') {
      host.emitCreate(host.tool(), world)
      return
    }
    interaction.value = {
      kind: 'marquee',
      startWorld: world,
      box: { x: world.x, y: world.y, width: 0, height: 0 },
      base: shiftKey ? [...currentSelection()] : [],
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
    const picked = nodesInRect(state.box).filter((localId) => !state.base.includes(localId) && !kept.includes(localId))
    setSelection([...kept, ...state.base, ...picked])
  }

  /**
   * `at` is the position the native move carried. It overrides the pointer of the stage:
   * Konva can deliver its events a move late (or not at all), and a drag of an object has
   * to follow the pointer, not the last shape it passed.
   */
  /** The pointer's current position, in the order the rest of the interaction reads it. */
  function fullPointer(): Point | null {
    return host.pointer() ?? pointerScreen()
  }

  /** One move of a selection drag: its frame now, and the op that the store records. */
  function stepMoveTo(world: Point | null) {
    const state = interaction.value
    if (!world || state.kind !== 'move') return
    const scale = host.scale()
    const dx = world.x - state.startWorld.x
    const dy = world.y - state.startWorld.y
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

  function onStageMouseMove(shift?: boolean, at?: Point | null) {
    // One native move is one step of the gesture. Konva's drag-and-drop pipeline also feeds
    // every move to the stage (the handles and the objects are not draggable, but the stage
    // still dispatches the event), and running the handler twice per move would report two
    // steps for one pointer move. The second call of the same position is ignored.
    const now = at ?? host.pointer()
    const stateNow = interaction.value
    // A move of the very press starts the drag: the press position is not a move of it.
    // (It only records where the drag starts; it must not be stored as the last move,
    // or the first real move would be the same position and the drag would never begin.)
    if (stateNow.kind === 'move' && !stateNow.changed && now && stateNow.startWorld.x === now.x && stateNow.startWorld.y === now.y) {
      if (!at) lastMove = { x: now.x, y: now.y }
      return
    }
    // One position is one step; the recording of a position that returns to the last one
    // is not moved (Konva and the native listener both report every move).
    if (now && lastMove && now.x === lastMove.x && now.y === lastMove.y) return
    if (now && at) lastMove = { x: now.x, y: now.y }
    else if (!at) lastMove = now ? { x: now.x, y: now.y } : null
    // A mouse move knows whether Shift is held right now, even if its key press never
    // reached this window (focus on a toolbar button). The ratio follows every move (AC-14).
  if (shift != null) shiftDown.value = shift
    const state = interaction.value
    if (state.kind === 'none') return
    const world = now ?? host.pointer()

    if (!world) return
    const scale = host.scale()
    if (state.kind === 'pan') {
      host.emitViewChange({
        scale,
        pan: {
          x: state.startPan.x + (world.x - state.startWorld.x),
          y: state.startPan.y + (world.y - state.startWorld.y),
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
    if (state.kind === 'draw-connector') {
      if (!state.moved && Math.max(Math.abs(world.x - state.from.x), Math.abs(world.y - state.from.y)) * scale < 3) return
      state.moved = true
      state.to = world
      const target = attachTargetAt(world, state.fromLocalId)
      state.targetId = target?.localId ?? null
      if (target) state.to = nodeCenter(target)
      return
    }
    if (state.kind === 'connect') {
      const connector = findNode(state.connectorId)
      if (!connector) return
      if (!state.moved) {
        state.moved = true
        // A grabbed end is shown following the pointer right away; the stored link is
        // replaced when the pointer is released.
      }
      const ends = connectorEnds(connector)
      const from = state.end === 'from' ? world : ends.from
      const to = state.end === 'to' ? world : ends.to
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
            const turn = rotateAround(origin.center, center, delta)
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

  function endInteraction(onlyIfHeld = false) {
    // A plain press of the selection frame is only a click: release does not clear the
    // selection the press just made (AC-8 deletes what a click selected).
    if (onlyIfHeld) return
    const state = interaction.value
    if (state.kind === 'move') {
      // The pointer of a drag is read directly: the shared pointer is owned by the canvas
      // that Konva reports to, and a drag of an object leaves it one frame behind.
      stepMoveTo(fullPointer())
    }
    if (onlyIfHeld && state.kind === 'move' && host.selected().join(',') !== localSelection.value.join(',')) return
    // The gesture is finished before its result is reported: reporting it makes the parent
    // pass the same list back, and that must not be mistaken for a gesture in progress.
    if (state.kind !== 'none') interaction.value = { kind: 'none' }
    lastMove = null
    if (state.kind === 'marquee') finishMarquee(state)
    if (state.kind === 'move' || state.kind === 'resize') host.emitGestureEnd()
    if (state.kind === 'draw-connector') {
      const target = state.moved ? attachTargetAt(state.to, state.fromLocalId) : null
      const fromTarget = state.fromLocalId ? findNode(state.fromLocalId) : null
      const from = fromTarget ? nodeCenter(fromTarget) : state.from
      const to = target ? nodeCenter(target) : state.to
      if (state.moved) {
        host.emitCreateConnector({
          from,
          fromLocalId: state.fromLocalId,
          to,
          toLocalId: target?.localId ?? null,
        })
      }
    }
    if (state.kind === 'connect') {
      const connector = findNode(state.connectorId)
      const point = pendingConnector.value
      if (connector && state.moved && point) {
        // The end snaps onto the object under the pointer, or stays free where it was dropped.
        const target = attachTargetAt(state.end === 'from' ? point.from : point.to, connector.localId)
        host.emitAttachConnector({ connectorId: connector.localId, end: state.end, targetId: target?.localId ?? null })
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
    const point = state.rotation ? rotateAround(at, center, -state.rotation) : at
    const local: Point = { x: point.x - origin.x, y: point.y - origin.y }
    // Only a corner (or a side handle, through the width) grows the box; the height of the
    // SE / E / NE handles and of the SW / W / NW handles stays, so a diagonal SE drag
    // changes the width alone (AC-14). Shift then follows the one dimension that moves.
    if (handle === 'ne' || handle === 'e' || handle === 'se') local.y = origin.height
    if (handle === 'nw' || handle === 'w' || handle === 'sw') local.y = origin.height
    return resizeBox(origin, state.handle, local, keepRatio)
  }

  function onHandleMouseDown(handle: ResizeHandle, localId: string, event: any) {
    if (event) event.cancelBubble = true
    if (!host.editable()) return
    claim()
    if (interaction.value.kind === 'resize') return
    const box = localId ? null : selectionBounds.value
    if (!localId && !box) return
    const node = localId ? findNode(localId) : null
    if (localId && !node) return
    // A selected line draws its resize handles on its own ends: the press goes to the end
    // under it, or the end could not be grabbed while the line is selected (PRD F-11).
    const world = host.pointer()
    if (world) {
      const end = connectorEndAt(world)
      if (end) {
        const connector = findNode(end.connectorId)
        if (connector) {
          interaction.value = {
            kind: 'connect',
            connectorId: connector.localId,
            end: end.end,
            fromLocalId: connectorEndNodeId(connector, 'from') != null ? String(connectorEndNodeId(connector, 'from')) : null,
            toLocalId: connectorEndNodeId(connector, 'to') != null ? String(connectorEndNodeId(connector, 'to')) : null,
            moved: false,
          }
          return
        }
      }
    }
    const origin: BoardBox = node
      ? { x: node.x, y: node.y, width: node.width, height: node.height }
      : { ...(box as BoardBox) }
    // The step of a resize opens with its first move (see `resizeTrackOf`): a click on a
    // handle leaves no empty step. The box itself is written by the first move, with the
    // whole geometry, so the step's prior is the box before the drag (AC-14).
    const rotation = node?.rotation ?? 0
    interaction.value = {
      kind: 'resize', localId, handle, origin, rotation, startSize: { ...origin },
      handleObjects: localId ? undefined : resizeObjects(),
      handleLocalIds: localId ? [localId] : resizeObjects().map((object) => object.localId),
    }
  }

  function onRotateMouseDown(localId: string, event: any) {
    if (event) event.cancelBubble = true
    if (!host.editable()) return
    const nodes = selectedNodes.value
    const node = findNode(localId) ?? nodes[0]
    const world = host.pointer()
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

  function rotateAround(point: Point, center: Point, degree: number): Point {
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

  function resetKeys(): void {
    spaceDown.value = false
    shiftDown.value = false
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
    debug: () => ({ pressedByNative, nativePress, canvas: pressedByCanvas, last: lastPressedAt, kind: interaction.value.kind, hostPointer: host.pointer() }),
    setPressedByNative: (value: boolean) => { pressedByNative = value },
    nativePress: () => nativePress,
    setNativePress: (value: boolean) => { nativePress = value },
    lastPress: () => lastPressedAt,
    markPressedAt: (at: Point | null) => { lastPressedAt = at },
    /** A press on this canvas owns the page's release (see `listenCanvasRelease`). */
    claimCanvas: claim,
    /** The selection reported to the view (local and parent agree; the view reads this). */
    selected: computed(() => localSelection.value),
    spaceDown,
    shiftDown,
    selectedNodes,
    selectionBounds,
    multipleSelection,
    marquee,
    pendingLine,
    selectableNode,
    pickBox,
    nodesInRect,
    isAttachedLine,
    resizableNode,
    rotatableNode,
    membersForDrag,
    attachTargetAt,
    showEndpoints: computed(() => selectedNodes.value.some((node) => node.type === 'connector')),
    watchSelection,
    setSelection,
    onNodeMouseDown,
    onStageMouseDown,
    onEmptyMouseDown,
    onStageMouseMove,
    endInteraction,
    onHandleMouseDown,
    onRotateMouseDown,
    onWheel,
    setSpace,
    setShift,
    resetKeys,
  }
}

export type BoardInteraction = ReturnType<typeof createBoardInteraction>
