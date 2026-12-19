/**
 * Unit checks of the press handling of a board canvas.
 *
 * The native press of a canvas is heard before Konva processes the same press, so the canvas
 * answers it from the objects itself. The handlers of one press are exclusive: a second
 * click on the same object, a click after an empty press and a click after a drag each have
 * to select the object again.
 */
import assert from 'node:assert/strict'
import { createBoardInteraction, handleRectAt, lineEndPick, nearestHandleAt, pressHitsNode, pressTargetAt, rectsOverlap, resizeHandlePoints, selectionAfterStep } from './boardInteraction'
import { createShapeNode, newLocalId, type BoardNode, type BoardTool } from './boardModel'
import { createFreehandNode, defaultBrushSettings, type BrushSettings } from './boardBrush'
import { setPointerScreen } from './boardViewport'

function node(partial: Partial<BoardNode>): BoardNode {
  return {
    serverId: null,
    tempId: null,
    type: 'shape',
    subtype: 'rect',
    x: 0, y: 0, width: 100, height: 60, rotation: 0, zIndex: 1, text: '',
    style: {}, data: {}, parentId: null,
    ...partial,
    localId: partial.localId ?? newLocalId('t'),
  }
}

// AC-18: a press the canvas recorded reaches the shape under it (a press in the overlap goes to
// the shape the rows draw on top), and an object's own press is not cleared when the same press
// is classified again (Konva's compatibility `mousedown`). AC-29: a corner spot that lies
// inside a small selected object is the object's press, not a resize by that corner.
{
  const small = node({ localId: 'small', x: 100, y: 100, width: 170, height: 96, zIndex: 2 })
  const other = node({ localId: 'other', x: 0, y: 0, width: 400, height: 400, zIndex: 1 })
  const h = harness([small, other])
  // The list is in row order; the drawn order puts `other` over `small`.
  h.press(small, { x: 150, y: 150 })
  assert.deepEqual(h.selection(), ['small'], 'the object under the press is picked')
  h.move({ x: 160, y: 155 })
  assert.equal(h.interaction.interaction.value.kind, 'move', 'and its press starts the move')
  const box = { x: small.x, y: small.y, width: small.width, height: small.height }
  const spots = resizeHandlePoints([small], box, (n) => ({ x: n.x, y: n.y, width: n.width, height: n.height }), (n) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 }))
  const centre = { x: small.x + small.width / 2, y: small.y + small.height / 2 }
  const ne = spots.find((spot) => spot.handle === 'ne')!
  assert.equal(nearestHandleAt(spots, { x: ne.x - 1, y: ne.y + 1 }, 4.5), ne, 'a press 1px inside the corner spot grabs it')
  const inBody = (spot: { handle: string; x: number; y: number }) => spot.x > box.x + 2 && spot.x < box.x + box.width - 2 && spot.y > box.y + 2 && spot.y < box.y + box.height - 2
  assert.equal(nearestHandleAt(spots, centre, 4.5, inBody), null, 'a corner spot inside the object body is not the handle')
}

function harness(nodes: BoardNode[], options: { stage?: boolean; tool?: BoardTool; readOnly?: boolean; precise?: boolean; brush?: BrushSettings } = {}) {
  let pointer = { x: 0, y: 0 }
  let scale = 1
  let pan = { x: 0, y: 0 }
  let screen: { x: number; y: number } | null = null
  let selected: string[] = []
  let tool: BoardTool = options.tool ?? 'select'
  const transforms: any[] = []
  const creates: any[] = []
  const steps: string[] = []
  const starts: any[] = []
  const views: any[] = []
  const strokes: any[] = []
  const erases: string[][] = []
  let brush: BrushSettings = options.brush ?? defaultBrushSettings()
  const interaction = createBoardInteraction({
    canvas: `test-${Math.random()}`,
    nodes: () => nodes,
    editable: () => true,
    readOnly: () => !!options.readOnly,
    preciseSelection: () => !!options.precise,
    tool: () => tool,
    scale: () => scale,
    pan: () => ({ ...pan }),
    // The browser's stage frame: the world point under the screen point follows the pan
    // applied by the previous move (the feedback that halved a multi-step pan, F-02).
    ...(options.stage
      ? { screenPoint: () => (screen ? { ...screen } : null) }
      : {}),
    selected: () => selected,
    setSelection: (next) => { selected = [...next] },
    pointer: () => pointer,
    emitTransform: (payload) => { transforms.push(payload) },
    emitGestureStart: () => { steps.push('start') },
    emitGestureEnd: () => { steps.push('end') },
    startDrag: (payload) => { starts.push(payload) },
    emitCreate: (kind, at, box) => { creates.push({ kind, at: { ...at }, box: box ? { ...box } : null }) },
    emitCreateConnector: () => {},
    emitAttachConnector: () => {},
    emitViewChange: (payload) => {
      views.push(payload)
      if (options.stage) pan = { ...payload.pan }
    },
    emitMoveStart: () => {},
    brush: () => brush,
    emitCreateFreehand: (payload) => { strokes.push(payload) },
    emitEraseFreehand: (localIds) => { erases.push(localIds) },
  })
  const press = (node: BoardNode, at: { x: number; y: number }) => {
    const recorded = interaction.beginPress(at)
    // The order of the browser: the native press of the canvas, then Konva's press of the
    // object, then the release.
    assert.equal(recorded, true, `press ${at.x},${at.y} is recorded once`)
    pointer = { x: at.x, y: at.y }
    setPointerScreen(at)
    interaction.onNodeMouseDown(node, { evt: { preventDefault() {} }, cancelBubble: false })
  }
  /** A click of the browser on an object: the native press, the object's press, the release. */
  const click = (node: BoardNode, at: { x: number; y: number }) => {
    press(node, at)
    pointer = { x: at.x, y: at.y }
    interaction.endInteraction()
  }
  /**
   * One move of the pointer. The browser sends its `pointermove` and then the compatibility
   * `mousemove` at the same (rounded) point; both are heard by the canvas, which reports the
   * same position once.
   */
  const move = (at: { x: number; y: number }, shift = false) => {
    pointer = { ...at }
    setPointerScreen(at)
    interaction.onStageMouseMove(shift, at)
    interaction.onStageMouseMove(shift, at)
  }
  /**
   * The release of the pointer. The canvas ends the drag where the release landed (its exact
   * point), the same way `BoardStage.onPointerUp` does.
   */
  const release = (at?: { x: number; y: number }) => {
    if (!at) return interaction.endInteraction()
    pointer = { ...at }
    setPointerScreen(at)
    return interaction.endInteraction(false, at, at)
  }
  /** A stage move: the screen point is expressed in stage pixels and the world follows pan. */
  const screenMove = (at: { x: number; y: number }, shift = false) => {
    screen = { ...at }
    const world = { x: (at.x - pan.x) / scale, y: (at.y - pan.y) / scale }
    pointer = { ...world }
    setPointerScreen(world)
    interaction.onStageMouseMove(shift, world, { ...at })
    return world
  }
  return {
    interaction,
    press,
    click,
    move,
    screenMove,
    release,
    views,
    transforms,
    creates,
    strokes,
    erases,
    setBrush: (next: BrushSettings) => { brush = next },
    steps,
    starts,
    selection: () => [...selected],
    setPointer: (at: { x: number; y: number }) => { pointer = at },
    setTool: (next: BoardTool) => { tool = next },
    setScale: (next: number) => { scale = next },
    setPan: (next: { x: number; y: number }) => { pan = { ...next } },
    setScreen: (at: { x: number; y: number }) => {
      screen = { ...at }
      pointer = { x: (at.x - pan.x) / scale, y: (at.y - pan.y) / scale }
      setPointerScreen(pointer)
    },
    pan: () => ({ ...pan }),
  }
}

// A press is recorded once; the handler that takes it stops the canvas fill from starting a
// rectangle on the same press (that rectangle would clear the selection just made).
{
  const a = node({ x: 200, y: 200 })
  const h = harness([a])
  assert.equal(h.interaction.beginPress({ x: 250, y: 230 }), true)
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  assert.equal(h.interaction.beginPress({ x: 250, y: 230 }), false, 'press taken by the object')
  assert.equal(h.interaction.interaction.value.kind, 'move')
  assert.deepEqual(h.selection(), [a.localId])
}

// R-a (PRD §11.12.2, §11.17.6): the undo of an ungroup inserts the group and links the
// members in one step. The group is selected, as the Ctrl+G that made it selected one, so the
// canvas draws its frame and the eight handles. The history lists the step it took (the
// ungroup, on the redo list) and its inverse (the insert and the `group` op, on the undo
// list); the group key is the one the document draws, the group op's id, or the row of the
// group the ungroup removed (`prior.rows`, `srv<row>`). A redo of the ungroup takes the group
// off the document and drops it from the selection; a delete drops what it removed.
{
  const member = node({ localId: 'm1', parentId: 77 })
  const other = node({ localId: 'm2', parentId: 77 })
  // The editor's round of a Ctrl+G, a drag, a Ctrl+Shift+G and a Ctrl+Z: the ungroup is on
  // the redo list and its inverse (insert and `group`, keyed by the group's own id) on the undo
  // list; the document draws the rebuilt group under the key of the group (`g1-…`).
  const group = node({ type: 'group', localId: 'g1-m1', data: { memberIds: ['m1', 'm2'] } })
  const ungroup = { forward: [{ type: 'ungroup', localId: 'g1-m1', prior: { rows: [77], copy: 'g1-m1', groupId: 'g1-m1' } }] }
  const back = {
    forward: [
      { type: 'insert', localId: 'g1-m1', payload: { node: { id: -3, type: 'group' } }, prior: { rows: [77] } },
      { type: 'group', localId: 'g1-m1', payload: { memberIds: ['m1', 'm2'], parentId: -3 }, prior: { members: ['m1', 'm2'], group: 'g1-m1' } },
    ],
  }
  // The document draws the rebuilt group by the key the undo step recorded (`toRaw(entry)`
  // names it by its server id in the test, the editor draws `g1-…`): the group key of the
  // op is kept, as the round of the editor's history does.
  const docWithGroup = { nodes: new Map([['m1', member], ['m2', other], ['g1-m1', group]]) }
  assert.deepEqual(selectionAfterStep(ungroup, docWithGroup, [], back), ['g1-m1'], 'the undo of an ungroup selects the group it brought back')
  assert.deepEqual(
    selectionAfterStep(ungroup, { nodes: new Map([['m1', member], ['m2', other]]) }, [], back),
    ['g1-m1'],
    'the group is selected by the row its ungroup removed when the document has not drawn it (yet)',
  )
  // `predict` can name the replayed insert by the row of its answer (`srv<row>`): the group
  // is still the one the document draws under its own key.
  const renamed = {
    forward: [
      { type: 'insert', localId: 'op-group', payload: { node: { id: -3, type: 'group' } }, prior: { rows: [78] } },
      { type: 'group', localId: 'op-group', payload: { memberIds: ['m1', 'm2'], parentId: -3 }, prior: { group: 'g1-m1' } },
    ],
  }
  assert.deepEqual(selectionAfterStep(ungroup, docWithGroup, [], renamed), ['g1-m1'], 'the drawn group is found by its type, not only by the op id')
  // A `srv<row>` key of another row is not the group: the key the step recorded for it is.
  assert.deepEqual(
    selectionAfterStep(ungroup, { nodes: new Map([['srv78', group]]) }, [], { forward: renamed.forward.map((op) => ({ ...op, prior: { rows: [78] } })) }),
    ['srv78'],
    'the row of the insert is the key when the document draws it',
  )
  assert.deepEqual(selectionAfterStep(ungroup, { nodes: new Map() }, [], renamed), ['op-group'], 'the key of the group op is the fallback')
  assert.deepEqual(
    selectionAfterStep(ungroup, { nodes: new Map([['srv77', group]]) }, [], { forward: [...renamed.forward] }),
    ['op-group'],
    'the row of the removed group is a fallback, not the key of the rebuilt group',
  )
  assert.deepEqual(selectionAfterStep(ungroup, docWithGroup, [], null), [], 'without the inverse the ungroup in the redo list clears the selection of the group')
  const redoUngroup = {
    forward: [
      { type: 'ungroup', localId: 'g1-m1', payload: { memberIds: ['m1', 'm2'], groupId: 77 }, prior: { rows: [77] } },
      { type: 'remove', localId: 'g1-m1', payload: { nodeIds: ['g1-m1'] } },
    ],
  }
  assert.deepEqual(selectionAfterStep(redoUngroup, { nodes: new Map([['m1', member], ['m2', other]]) }, ['g1-m1']), [], 'a redo of the ungroup clears the selection of the deleted group')
  assert.deepEqual(
    selectionAfterStep({ forward: [{ type: 'ungroup', localId: 'renamed', prior: { group: 'g1-m1' } }] }, { nodes: new Map([['m1', member], ['m2', other]]) }, ['g1-m1']),
    [],
    'an ungroup whose id was renamed still clears the group it planned',
  )
  assert.deepEqual(
    selectionAfterStep({ forward: [{ type: 'remove', localId: 'x9', payload: { nodeIds: ['g1-m1'] } }] }, { nodes: new Map([['m1', member], ['m2', other]]) }, ['g1-m1', 'm1']),
    ['m1'],
    'a delete named by the object ids clears the selection of its object',
  )
  const remove = { forward: [{ type: 'remove', localId: 'm1', payload: { nodeIds: ['m1'] } }] }
  assert.deepEqual(selectionAfterStep(remove, { nodes: new Map([['m2', other]]) }, ['m1', 'm2']), ['m2'], 'a delete removes its object from the selection')
  assert.deepEqual(selectionAfterStep(remove, docWithGroup, ['g1-m1', 'm1']), ['g1-m1'], 'a delete keeps the selection of the objects it did not remove')
  assert.deepEqual(selectionAfterStep({ forward: [{ type: 'transform', localId: 'g1-m1' }] }, docWithGroup, ['g1-m1']), ['g1-m1'], 'a step that removes nothing keeps the selection')
  assert.deepEqual(selectionAfterStep(null, docWithGroup, ['m1']), ['m1'], 'no step keeps the selection')
}

// The second click on the same object selects it again, as does a click after an empty
// press, a click after a drag and the next object clicked after that.
{
  const a = node({ x: 200, y: 200 })
  const b = node({ x: 500, y: 200 })
  const h = harness([a, b])
  h.click(a, { x: 250, y: 230 })
  assert.deepEqual(h.selection(), [a.localId], 'first click selects')
  assert.equal(h.interaction.interaction.value.kind, 'none')
  h.click(a, { x: 250, y: 230 })
  assert.deepEqual(h.selection(), [a.localId], 'a second click on the same object selects it')
  // An empty press starts a rectangle and records its position once.
  assert.equal(h.interaction.beginPress({ x: 900, y: 900 }), true, 'empty press')
  h.setPointer({ x: 900, y: 900 })
  h.interaction.onEmptyMouseDown()
  assert.equal(h.interaction.interaction.value.kind, 'marquee')
  h.interaction.endInteraction()
  assert.deepEqual(h.selection(), [])
  h.click(b, { x: 550, y: 230 })
  assert.deepEqual(h.selection(), [b.localId], 'the first click after an empty press selects')
  h.click(a, { x: 250, y: 230 })
  h.click(b, { x: 550, y: 230 })
  assert.deepEqual(h.selection(), [b.localId], 'the next object clicked after that selects')
  // A drag moves the object once and the click after it selects it again.
  h.click(a, { x: 250, y: 230 })
  h.press(a, { x: 250, y: 230 })
  h.move({ x: 270, y: 245 })
  h.release({ x: 270, y: 245 })
  assert.deepEqual(h.transforms.at(-1).items, [{ localId: a.localId, patch: { x: 220, y: 215 } }])
  h.click(a, { x: 270, y: 245 })
  assert.deepEqual(h.selection(), [a.localId], 'the click after a drag selects')
}

// A click without a move neither moves nor ends the object it pressed; a drag starts from
// the press of its own gesture, not from the last move of the previous one.
{
  const a = node({ x: 200, y: 200 })
  const h = harness([a])
  h.press(a, { x: 250, y: 230 })
  h.move({ x: 260, y: 240 })
  assert.equal(h.transforms.length, 1)
  h.interaction.endInteraction()
  h.press(a, { x: 300, y: 260 })
  const before = h.transforms.length
  h.move({ x: 360, y: 300 })
  h.release({ x: 360, y: 300 })
  assert.equal(h.transforms.length - before, 1, 'the release at the last move is not a second step')
  assert.deepEqual(h.transforms.at(-1).items, [{ localId: a.localId, patch: { x: 260, y: 240 } }])
}

// The native hit test is geometry: every object of the frame, not where Konva's pointer was.
{
  const shape = createShapeNode('rect', 100, 100, 1)
  const line = node({ type: 'connector', localId: 'line', width: 200, height: 100, data: { from: { x: 0, y: 0 }, to: { x: 200, y: 100 } } })
  const group = node({ type: 'group', localId: 'group', serverId: 7, x: 400, y: 300, width: 100, height: 60 })
  const member = node({ localId: 'member', parentId: 7, x: 400, y: 300, width: 100, height: 60 })
  const nodes = [shape, line, group, member]
  assert.equal(pressHitsNode(nodes, { x: 150, y: 150 }), true, 'shape')
  assert.equal(pressHitsNode(nodes, { x: shape.x + shape.width, y: shape.y + shape.height }), true, 'shape corner')
  assert.equal(pressHitsNode(nodes, { x: shape.x + shape.width + 20, y: shape.y + shape.height + 20 }), false, 'empty')
  assert.equal(pressHitsNode(nodes, { x: 100, y: 50 }), true, 'a point on the line counts')
  assert.equal(pressHitsNode(nodes, { x: 100, y: 10 }), false, 'the empty box of a line does not')
  assert.equal(pressHitsNode(nodes, { x: 450, y: 330 }), true, 'a group is hit on its member')
  // A member is hit anywhere on its own box, also after it left the group's box (a member
  // read one move behind its group): its press selects the group through `selectableNode`.
  const moved = node({ localId: 'moved', parentId: 7, x: 400, y: 410, width: 100, height: 60 })
  assert.equal(pressHitsNode([moved], { x: 450, y: 430 }), true, 'a member is hit on its own box')
}

// A line that names a group by its `parentId` is part of that group (AC-29): a click on it
// picks the group, and a press on it starts the group's move instead of its own.
{
  const group = node({ type: 'group', localId: 'gline', serverId: 30, x: 200, y: 200, width: 400, height: 100 })
  const a = node({ localId: 'ga', serverId: 31, parentId: 30, x: 200, y: 200, width: 100, height: 60 })
  const b = node({ localId: 'gb', serverId: 32, parentId: 30, x: 500, y: 200, width: 100, height: 60 })
  const line = node({ type: 'connector', localId: 'gl', serverId: 33, parentId: 30, x: 300, y: 230, width: 200, height: 0,
    data: { from: { x: 300, y: 230 }, to: { x: 500, y: 230 }, fromNodeId: 31, toNodeId: 32 } })
  const h = harness([group, a, b, line])
  h.click(line, { x: 400, y: 230 })
  assert.deepEqual(h.selection(), ['gline'], 'a press on a grouped line picks the group')
  // A drag from the middle of the line moves the group members (not the line's own box), so
  // the line keeps its ends on the members while the group is dragged (AC-17, AC-29).
  h.press(line, { x: 400, y: 230 })
  h.move({ x: 440, y: 260 })
  h.interaction.endInteraction()
  // The line's own frame is written as well (the group's common frame resizes it), so the
  // two members are what the check looks at.
  const moved = h.transforms.at(-1)?.items?.map((item: { localId: string }) => item.localId).filter((id: string) => id !== 'gl').sort()
  assert.deepEqual(moved, ['ga', 'gb'], 'the drag moves the group members: ' + JSON.stringify(h.transforms.at(-1)))
}

// A plain SE drag changes the width alone; with Shift the same drag keeps the ratio, the
// width being the main direction of a horizontal drag (PRD F-8, AC-14).
{
  const drag = (shift: boolean, endX: number) => {
    const a = node({ x: 300, y: 300, width: 160, height: 100 })
    const h = harness([a])
    h.click(a, { x: 380, y: 350 })
    // The lower-right corner is at (460, 400): drag it 120 to the right with no height.
    h.interaction.beginPress({ x: 460, y: 400 })
    // The browser moves the pointer onto the corner before the press; the move handler only
    // carries it while a gesture is on, so the corner is the pointer at the press.
    h.interaction.onHandleMouseDown('se', a.localId, null)
    assert.equal(h.interaction.interaction.value.kind, 'resize', 'the press starts a resize')
    const before = h.transforms.length
    h.move({ x: endX, y: 400 }, shift)
    assert.equal(h.interaction.shiftDown.value, shift)
    assert.equal(h.transforms.length, before + 1, 'the move resizes once' + JSON.stringify(h.transforms.slice(before)))
    const patch = h.transforms.at(-1).items ? h.transforms.at(-1).items[0].patch : h.transforms.at(-1).patch
    h.interaction.endInteraction()
    h.interaction.setShift(false)
    // An se drag to the right alone changes the width; its height stays (AC-14).
    return { width: patch.width, height: patch.height ?? a.height }
  }
  assert.deepEqual(drag(false, 580), { width: 280, height: 100 }, 'a plain SE drag changes the width alone (AC-14)')
  const ratio = drag(true, 580)
  assert.ok(Math.abs(ratio.width - 280) < 1e-9, `Shift SE width ${ratio.width}`)
  assert.ok(Math.abs(ratio.height - 175) < 1e-9, `Shift SE height keeps 1.6 ${ratio.height}`)
}

// D1: the press of the object under the se handle is the resize, not a move: the move's step
// is closed, the objects' original positions are forgotten (null: the editor must not replay
// them at the release, which used to send the object's x and keep the height), and the
// resize opens no second step.
{
  const a = node({ x: 300, y: 300, width: 160, height: 100 })
  const h = harness([a])
  h.click(a, { x: 380, y: 350 })
  h.steps.length = 0
  h.starts.length = 0
  assert.equal(h.interaction.beginPress({ x: 460, y: 400 }), true)
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  assert.equal(h.interaction.interaction.value.kind, 'move', 'the object press starts the move first')
  h.interaction.onHandleMouseDown('se', a.localId, null)
  assert.equal(h.interaction.interaction.value.kind, 'resize', 'the handle takes the press over')
  assert.deepEqual(h.starts.map((start: any) => start && start.items), [[{ localId: a.localId, patch: { x: 300, y: 300 } }], null], 'the move start is replaced by null')
  assert.equal(h.interaction.lastDragStart(), null, 'a resize keeps no move start: ' + JSON.stringify(h.interaction.lastDragStart()))
  assert.deepEqual(h.steps, ['start', 'end'], 'the move step is closed and the resize opens none of its own')
  h.move({ x: 540, y: 400 })
  assert.deepEqual(h.transforms.at(-1), { localId: a.localId, patch: { width: 240 } }, 'se +80 grows the width, never a position')
  assert.deepEqual(h.steps, ['start', 'end', 'start'], 'the resize opens its own step with its first box')
  h.interaction.endInteraction()
  assert.deepEqual(h.steps, ['start', 'end', 'start', 'end'], 'the release closes the resize once')
  assert.deepEqual(h.transforms.at(-1), { localId: a.localId, patch: { width: 240 } }, 'the release adds no position')
}

// D1: a press of the canvas found the se handle first, so the resize is the gesture. The
// object's own handler still hears the same press (Konva delivers it after the native one)
// and must not turn it into a move (it used to send the object's width as its x).
{
  const a = node({ x: 300, y: 300, width: 160, height: 100 })
  const h = harness([a])
  h.click(a, { x: 380, y: 350 })
  const recorded = h.interaction.beginPress({ x: 460, y: 400 })
  assert.equal(recorded, true, 'the press is recorded once')
  const press = h.interaction.interaction.value
  h.interaction.onHandleMouseDown('se', a.localId, null)
  assert.equal(h.interaction.interaction.value.kind, 'resize', 'the handle press starts a resize: ' + JSON.stringify([press, h.interaction.interaction.value]))
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  assert.equal(h.interaction.interaction.value.kind === 'resize', true, 'the object handler leaves the resize alone: ' + JSON.stringify(h.interaction.interaction.value))
  h.move({ x: 580, y: 400 })
  const patch = h.transforms.at(-1).items ? h.transforms.at(-1).items[0].patch : h.transforms.at(-1).patch
  assert.deepEqual(patch, { width: 280 }, 'the drag sends the width, never a position')
}

// D1 / AC-14 (§5.1): a plain SE drag moves the pointer by +80/+40 from the handle centre and
// a corner resizes both ways: width +80, height +40, x/y kept. It used to send *only* the
// width because `resizeBoxOf` pinned y for every right/bottom handle.
function startHandleResize(h: ReturnType<typeof harness>, a: BoardNode, handle: 'se' | 'nw' | 'e', at: { x: number; y: number }) {
  h.click(a, { x: a.x + a.width / 2, y: a.y + a.height / 2 })
  h.interaction.beginPress(at)
  h.setPointer(at)
  setPointerScreen(at)
  h.interaction.onHandleMouseDown(handle, a.localId, null)
  assert.equal(h.interaction.interaction.value.kind, 'resize', `${handle}: the handle press starts a resize`)
}
{
  const a = node({ x: 215, y: 252, width: 170, height: 96 })
  const h = harness([a])
  startHandleResize(h, a, 'se', { x: 385, y: 348 })
  h.move({ x: 465, y: 388 })
  const patch = h.transforms.at(-1).patch as Record<string, number | undefined>
  assert.deepEqual(patch, { width: 250, height: 136 }, 'se +80/+40 resizes both (AC-14): ' + JSON.stringify(h.transforms))
  assert.deepEqual(Object.keys(patch).sort(), ['height', 'width'], 'the wire carries only width/height, no x/y')
  assert.equal(Object.hasOwn(patch, 'x'), false, 'se keeps x')
  assert.equal(Object.hasOwn(patch, 'y'), false, 'se keeps y')
}
{
  // NW owns the left and top edges: a drag -40/-40 moves the origin and grows both sizes.
  const a = node({ x: 215, y: 252, width: 170, height: 96 })
  const h = harness([a])
  startHandleResize(h, a, 'nw', { x: 215, y: 252 })
  h.move({ x: 175, y: 212 })
  // A fresh press, so the box of this test starts at 215,252 again (the harness keeps the
  // node it was given).
  const patch = h.transforms.at(-1).patch as Record<string, number | undefined>
  assert.deepEqual(patch, { x: 175, y: 212, width: 210, height: 136 }, 'nw -40/-40 moves the corner and changes both sizes: ' + JSON.stringify(h.transforms))
}
{
  // Shift on SE keeps the ratio: `resizeBox` scales both by the larger of the two, so the
  // height follows although a plain SE drag leaves it alone (PRD F-8).
  const a = node({ x: 215, y: 252, width: 170, height: 96 })
  const h = harness([a])
  startHandleResize(h, a, 'se', { x: 385, y: 348 })
  h.move({ x: 465, y: 388 }, true)
  const patch = h.transforms.at(-1).patch as Record<string, number | undefined>
  const ratioBefore = 170 / 96
  const ratioAfter = (patch.width ?? 0) / (patch.height ?? 1)
  assert.ok(Math.abs(ratioAfter / ratioBefore - 1) <= 0.01, 'Shift+se keeps the ratio: ' + JSON.stringify(patch))
  assert.equal(Object.hasOwn(patch, 'x'), false, 'Shift+se keeps x')
  assert.equal(Object.hasOwn(patch, 'y'), false, 'Shift+se keeps y')
}
{
  // E changes the width alone, even when the pointer also moves down.
  const a = node({ x: 215, y: 252, width: 170, height: 96 })
  const h = harness([a])
  startHandleResize(h, a, 'e', { x: 385, y: 300 })
  h.move({ x: 465, y: 340 })
  const patch = h.transforms.at(-1).patch as Record<string, number | undefined>
  assert.deepEqual(patch, { width: 250 }, 'e moves the width alone: ' + JSON.stringify(h.transforms))
}
// `resizeHandles` (what a real canvas draws and hit-tests) puts SE / NW on the object's own
// corners in world coordinates: (385,348) / (215,252), the same points a press uses.
{
  const a = node({ x: 215, y: 252, width: 170, height: 96 })
  const box = { x: a.x, y: a.y, width: a.width, height: a.height }
  const bounds = (n: BoardNode) => ({ x: n.x, y: n.y, width: n.width, height: n.height })
  const centre = (n: BoardNode) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 })
  const spots = resizeHandlePoints([a], box, bounds, centre)
  const at = (handle: string) => spots.find((s) => s.handle === handle)
  assert.deepEqual({ x: at('se')!.x, y: at('se')!.y }, { x: 385, y: 348 }, 'resizeHandles se = object (x+width,y+height)')
  assert.deepEqual({ x: at('nw')!.x, y: at('nw')!.y }, { x: 215, y: 252 }, 'resizeHandles nw = object (x,y)')
  assert.deepEqual({ x: at('e')!.x, y: at('e')!.y }, { x: 385, y: 300 }, 'resizeHandles e = right edge midpoint')
  const locked = node({ x: 215, y: 252, width: 170, height: 96, data: { locked: true } })
  assert.deepEqual(resizeHandlePoints([locked], box, bounds, centre), [], 'a locked object has no handle points')
}

// The drawn handle is a 9px square centred on the point `resizeHandles` reports (the
// object's corner): Konva maps a local point p to x + R * (p - offset), so x/y on the point
// with a half-size offset puts the square's centre on the point itself and turns it around
// that point for a rotated object (E11). A zero offset drew it half a size down and right.
{
  const rect = handleRectAt({ x: 385, y: 348 }, 9)
  assert.deepEqual(rect, { x: 385, y: 348, width: 9, height: 9, offsetX: 4.5, offsetY: 4.5 }, 'handleRectAt: x/y on the point, half-size offset')
  assert.deepEqual([rect.x - rect.offsetX + rect.width / 2, rect.y - rect.offsetY + rect.height / 2], [385, 348], 'the drawn rect centre is the handle point')
  assert.deepEqual([rect.x - rect.offsetX, rect.y - rect.offsetY], [380.5, 343.5], 'the drawn square spans point ± size/2')
}

// A press on the centre of a small selected object is a press on the object, not a resize
// of whichever corner happens to come first (AC-29). The corners of a 170 x 96 box are
// about 97px from its centre and every one of them is within half a handle's diagonal.
{
  const a = node({ x: 345, y: 272, width: 170, height: 96 })
  const box = { x: a.x, y: a.y, width: a.width, height: a.height }
  const bounds = (n: BoardNode) => ({ x: n.x, y: n.y, width: n.width, height: n.height })
  const centre = (n: BoardNode) => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 })
  const spots = resizeHandlePoints([a], box, bounds, centre)
  assert.equal(nearestHandleAt(spots, { x: 430, y: 320 }, 4.5), null, 'the centre of a 170 x 96 box grabs no handle')
  assert.equal(nearestHandleAt(spots, { x: 431, y: 320 }, 4.5), null, 'nor one pixel off the centre')
  // A press on the drawn spot still grabs that spot, and the nearest spot wins when two
  // boxes of a common selection touch.
  assert.equal(nearestHandleAt(spots, { x: 516, y: 369 }, 4.5)?.handle, 'se', 'a press 1px inside the se spot grabs se')
  const touching = [
    { handle: 'ne' as const, x: 385, y: 252 }, { handle: 'nw' as const, x: 386, y: 252 }, { handle: 'e' as const, x: 385, y: 300 },
  ]
  assert.equal(nearestHandleAt(touching, { x: 385.6, y: 252 }, 4.5)?.handle, 'nw', 'the closer of two touching corners wins')
}

// AC-18: the canvas groups its objects one per object, and after a reload their list is in row
// order. Konva's press answers the first group that holds the point; the rows say which object
// is drawn on top (its z), and that one is what a press in the overlap must pick.
{
  const under = node({ localId: 'under', x: 0, y: 0, width: 200, height: 200, zIndex: 2 })
  const over = node({ localId: 'over', x: 100, y: 100, width: 200, height: 200, zIndex: 1 })
  // The list is in row order, the drawn order is `over` first and `under` last.
  const list = [over, under]
  assert.equal(pressTargetAt(list, { x: 150, y: 150 })?.localId, 'under', 'the object with the highest z wins in the overlap')
  assert.equal(pressTargetAt(list, { x: 120, y: 120 })?.localId, 'under', 'and it wins over the first group of the list')
  assert.equal(pressTargetAt(list, { x: 50, y: 50 })?.localId, 'under', 'outside the overlap the only object under the point wins')
  assert.equal(pressTargetAt(list, { x: 250, y: 250 })?.localId, 'over', 'the other object outside the overlap')
  assert.equal(pressTargetAt(list, { x: 400, y: 400 }), null, 'empty canvas')
  const sameZ = node({ localId: 'same-z', x: 0, y: 0, width: 50, height: 50, zIndex: 2 })
  assert.equal(pressTargetAt([under, sameZ], { x: 10, y: 10 })?.localId, 'same-z', 'equal z: the later object of the list wins')
  const rotated = node({ localId: 'turned', x: 0, y: 0, width: 200, height: 40, rotation: 45, zIndex: 3 })
  assert.equal(pressTargetAt([rotated], { x: 100, y: 100 })?.localId, 'turned', 'a rotated box is taken by its centre')
  assert.equal(pressTargetAt([rotated], { x: 20, y: -60 })?.localId, 'turned', 'a rotated box is taken by its own box (the bounding box of a line drawn on its centre is degenerate and would miss it)')
}

// A click does not move its object: the release at the press adds no position, although
// opening the board scrolled it under the pointer (D1). The canvas reports that it moved
// nowhere (`movedTo` null) with its release.
{
  const a = node({ x: 300, y: 300 })
  const h = harness([a])
  h.press(a, { x: 388, y: 366 })
  h.interaction.endInteraction(false, { x: 388, y: 366 }, null)
  assert.equal(h.transforms.length, 0, 'a click sends no transform: ' + JSON.stringify(h.transforms))
}

// The release is the last point of a drag when it lands after the last move: that point is
// one more step of the move, and a release at the last move adds none.
{
  const a = node({ x: 300, y: 300 })
  const h = harness([a])
  h.press(a, { x: 330, y: 330 })
  assert.equal(h.interaction.interaction.value.kind, 'move')
  h.move({ x: 350, y: 340 })
  const before = h.transforms.length
  h.interaction.endInteraction(false, { x: 370, y: 350 }, { x: 370, y: 350 })
  assert.equal(h.transforms.length, before + 1, 'a release after the last move is one step')
}

// The end of a selected line is grabbed by the native press of the canvas (the handles of a
// selected line are drawn on its ends): a drag of the end onto empty canvas frees it at the
// release point, in one link of the end, with the other end untouched (AC-17).
{
  const a = node({ type: 'shape', x: 300, y: 300, width: 160, height: 100, serverId: 1 })
  const b = node({ type: 'shape', x: 700, y: 300, width: 160, height: 100, serverId: 2 })
  const line = node({
    type: 'connector', localId: 'line', serverId: 3, x: 460, y: 350, width: 240, height: 0,
    data: { from: { x: 460, y: 350 }, to: { x: 700, y: 350 }, fromNodeId: 1, toNodeId: 2 },
  })
  const nodes = [a, b, line]
  let pointer = { x: 0, y: 0 }
  let selected: string[] = [line.localId]
  const attached: any[] = []
  const interaction = createBoardInteraction({
    canvas: `test-${Math.random()}`,
    nodes: () => nodes,
    editable: () => true,
    tool: () => 'select',
    scale: () => 1,
    pan: () => ({ x: 0, y: 0 }),
    selected: () => selected,
    setSelection: (next) => { selected = [...next] },
    pointer: () => pointer,
    emitTransform: () => {},
    emitGestureStart: () => {},
    emitGestureEnd: () => {},
    emitCreate: () => {},
    emitCreateConnector: () => {},
    emitAttachConnector: (payload) => { attached.push(payload) },
    emitViewChange: () => {},
    emitMoveStart: () => {},
  })
  const press = (at: { x: number; y: number }) => {
    interaction.beginPress(at)
    pointer = { ...at }
    setPointerScreen(at)
  }
  // A press/release on the end is a click on the line: nothing is re-linked, nothing is freed.
  press({ x: 700, y: 350 })
  interaction.onConnectorEndMouseDown({ x: 700, y: 350 })
  assert.equal(interaction.interaction.value.kind, 'connect', 'the press on the end grabs the end')
  interaction.endInteraction()
  assert.equal(attached.length, 0, 'a click on the end keeps the line')
  // The end is dragged +100/+120 onto empty canvas: it is the release point and is free.
  press({ x: 700, y: 350 })
  interaction.onConnectorEndMouseDown({ x: 700, y: 350 })
  pointer = { x: 800, y: 470 }
  setPointerScreen(pointer)
  interaction.onStageMouseMove(false, pointer)
  interaction.endInteraction()
  assert.equal(attached.length, 1, 'one link is written for the drop')
  assert.deepEqual(attached[0], { connectorId: 'line', end: 'to', targetId: null, point: { x: 800, y: 470 } }, 'the freed end keeps the release point')
  assert.deepEqual(selected, ['line'], 'the line stays selected')
}

// A press on the handle spot of an object that is not selected selects it and starts the
// same resize a drawn handle starts (AC-29).
{
  const a = node({ x: 300, y: 300, width: 160, height: 100, serverId: 1 })
  const copy = node({ x: 324, y: 324, width: 160, height: 100, serverId: 2, zIndex: 2 })
  const h = harness([a, copy])
  h.interaction.beginPress({ x: 484, y: 424 })
  h.interaction.onUnselectedHandle(copy.localId, 'se')
  assert.deepEqual(h.selection(), [copy.localId], 'the object under the handle is selected')
  assert.equal(h.interaction.interaction.value.kind, 'resize', 'the press starts a resize')
  assert.equal(h.interaction.interaction.value.localId, copy.localId)
  // A drag of the handle +120 keeps the corner and the position; only the width grows.
  h.move({ x: 604, y: 424 })
  assert.deepEqual(h.transforms.at(-1), { localId: copy.localId, patch: { width: 280 } })
  h.release()
}

// A locked object cannot be moved, but a plain press with the select tool selects the object
// itself (not its group) and starts no move, so the toolbar can unlock it (AC-32). Shift
// presses leave the selection alone, and a read-only board does not select it either.
{
  const a = node({ x: 200, y: 200, data: { locked: true } })
  const h = harness([a])
  h.press(a, { x: 250, y: 230 })
  assert.deepEqual(h.selection(), [a.localId], 'the locked object is selected on its own')
  assert.equal(h.interaction.interaction.value.kind, 'none', 'the press starts no move')
  h.move({ x: 300, y: 280 })
  assert.equal(h.transforms.length, 0, 'a drag of the locked object moves nothing')
  h.release()
  assert.deepEqual({ x: a.x, y: a.y }, { x: 200, y: 200 }, 'the locked object keeps its place')
  // Shift+press does not add the locked object to a selection.
  const b = node({ x: 500, y: 200 })
  h.click(b, { x: 550, y: 230 })
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {}, shiftKey: true }, cancelBubble: false })
  h.release()
  assert.deepEqual(h.selection(), [b.localId], 'Shift+press keeps a locked object out')
}

// A locked member of a group is selected as itself: the group is not picked and nothing moves.
{
  const group = node({ localId: 'g', type: 'group', x: 0, y: 0, width: 600, height: 400, serverId: 10, zIndex: 1 })
  const member = node({ localId: 'm', x: 30, y: 30, parentId: 10, serverId: 11, zIndex: 2, data: { locked: true } })
  const h = harness([group, member])
  h.click(member, { x: 50, y: 50 })
  assert.deepEqual(h.selection(), [member.localId], 'the locked member is selected, not its group')
  assert.equal(h.interaction.interaction.value.kind, 'none')
}

// A locked object is still skipped by a selection rectangle (which is only reported on drop).
{
  const locked = node({ localId: 'locked', x: 100, y: 100, data: { locked: true } })
  const free = node({ localId: 'free', x: 400, y: 100 })
  const h = harness([locked, free])
  const picked = h.interaction.nodesInRect({ x: 0, y: 0, width: 800, height: 400 })
  assert.deepEqual(picked, ['free'], 'the rectangle takes the unlocked object alone')
}

// A locked object drawn as selected has no handle spots to key out for the canvas (AC-32):
// every spot is checked while it is selected, and none while it is not or is unlocked.
{
  const locked = node({ x: 100, y: 100, width: 160, height: 100, data: { locked: true } })
  const free = node({ localId: 'free', x: 400, y: 100, data: { locked: false } })
  const h = harness([locked, free])
  assert.deepEqual(h.interaction.lockedHandleSpots(), [], 'nothing selected: no spots')
  h.click(free, { x: 450, y: 130 })
  assert.deepEqual(h.interaction.lockedHandleSpots(), [], 'an unlocked object: no spots')
  h.click(locked, { x: 220, y: 130 })
  const spots = h.interaction.lockedHandleSpots()
  assert.deepEqual(spots, [
    { x: 100, y: 100 }, { x: 180, y: 100 }, { x: 260, y: 100 }, { x: 260, y: 150 },
    { x: 260, y: 200 }, { x: 180, y: 200 }, { x: 100, y: 200 }, { x: 100, y: 150 },
  ], 'the eight handle spots of the selected locked object')
}

console.log('boardInteraction: press handling ok')

// A multi-object drag at a zoomed canvas follows the pointer of each move, in the order the
// real browser delivers it: the native press, Konva's press of the object (the parent writes
// the selection back), then the moves. The old `fullPointer` read the stage pointer first,
// which at 110% held a rounded copy of the compatibility mousemove (0.6px behind) and made
// the release write a position the pointer never reached.
{
  const a = node({ x: 315, y: 252 })
  const b = node({ x: 635, y: 252 })
  const h = harness([a, b])
  h.setScale(1.1)
  const press = { x: 427, y: 312 }
  h.click(a, { x: 427, y: 312 })
  assert.deepEqual(h.selection(), [a.localId], 'a click selects A')
  // Konva sees the next press with the Shift the browser reports, before the key listener.
  setPointerScreen({ x: 750, y: 312 })
  h.interaction.onNodeMouseDown(b, { evt: { shiftKey: true, preventDefault() {} }, cancelBubble: false })
  assert.deepEqual(h.selection(), [a.localId, b.localId], 'Shift+press adds B')
  h.interaction.endInteraction()
  assert.equal(h.interaction.beginPress(press), true, 'the drag starts with a new press on A')
  h.setPointer({ x: 440, y: 330 })
  setPointerScreen({ x: 440, y: 330 })
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  assert.deepEqual(h.selection(), [a.localId, b.localId], 'the drag keeps both objects selected')
  // Konva's copy of the move arrives after the native one (pointermove, then mousemove) and
  // its stage pointer is the previous, rounded position while the native move is read.
  h.setPointer({ x: 440, y: 330 })
  setPointerScreen({ x: 440, y: 330 })
  h.interaction.onStageMouseMove(false, { x: 452, y: 322 })
  h.interaction.onStageMouseMove(false, { x: 453, y: 323 })
  const items = h.transforms.at(-1)?.items
  // The first point is the drag's start; the second (26, 11) is reported, and the second
  // 25, 10 the old code read would have moved it backwards.
  assert.deepEqual(items, [
    { localId: a.localId, patch: { x: 315 + 26, y: 252 + 11 } },
    { localId: b.localId, patch: { x: 635 + 26, y: 252 + 11 } },
  ], 'the move follows its own point (26, 11), not the stale stage pointer (25, 10): ' + JSON.stringify(h.transforms.at(-1)))
  h.interaction.endInteraction()
  h.click(a, { x: 440, y: 330 })
  assert.equal(h.interaction.beginPress({ x: 417, y: 300 }), true, 'a press on A for the next drag')
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  h.interaction.onStageMouseMove(false, { x: 453, y: 323 })
  const paired = h.transforms.at(-1)
  const dragStart = h.interaction.lastDragStart()?.start
  assert.deepEqual(paired?.items, [
    { localId: a.localId, patch: { x: 315 + 36, y: 252 + 23 } },
    { localId: b.localId, patch: { x: 635 + 36, y: 252 + 23 } },
  ], 'a one-move drag lands on its own point (36, 23): ' + JSON.stringify(paired))
  setPointerScreen({ x: 453, y: 323 })
  h.release({ x: 453, y: 323 })
  assert.deepEqual(h.transforms.at(-1)?.items, paired?.items, 'the release adds no other position: ' + JSON.stringify(h.transforms.at(-1)))
  assert.deepEqual(dragStart, { x: 417, y: 300 }, 'the drag started where the native press landed')
}

// Without a press recorded by this canvas' native listener, the gesture starts at the stage
// pointer (the point Konva moved to before its press): the point of the press this canvas
// already took (a handle, an earlier press of the same gesture) is not the start of a new one.
{
  const a = node({ x: 300, y: 300 })
  {
    const h = harness([a])
    setPointerScreen({ x: 310, y: 310 })
    h.setPointer({ x: 310, y: 310 })
    h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
    assert.equal(h.interaction.interaction.value.kind, 'move')
    const start = h.interaction.interaction.value.kind === 'move' ? h.interaction.interaction.value.startWorld : null
    assert.deepEqual(start, { x: 310, y: 310 }, 'the move starts at the stage pointer of the press')
    h.interaction.endInteraction()
  }
  const h = harness([a])
  // A press of the canvas that a handle took: its point stays recorded (the handle reads it
  // after the object's handler), and that object press is not a new drag from the old point.
  assert.equal(h.interaction.beginPress({ x: 200, y: 200 }), true)
  h.interaction.takeHandlePress()
  h.setPointer({ x: 320, y: 320 })
  setPointerScreen({ x: 320, y: 320 })
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  const start = h.interaction.interaction.value.kind === 'move' ? h.interaction.interaction.value.startWorld : null
  assert.deepEqual(start, { x: 320, y: 320 }, 'a press this canvas did not record starts at the stage pointer: ' + JSON.stringify(h.interaction.interaction.value))
}

// The press of the canvas records the exact point of the gesture: the object's press that
// follows (Konva dispatches it after its own move handler has run) opens the drag there, not
// wherever the stage pointer was left. A release then lands the objects on the pointer's
// point, even when it is under a pixel from the last move (AC-13 / PRD §11.14.4: at 110%
// the persisted drop was a whole event short when the object's press started from an older
// point).
{
  const a = node({ x: 315, y: 252 })
  const b = node({ x: 635, y: 252 })
  const h = harness([a, b])
  h.setScale(1.1)
  h.click(a, { x: 480, y: 334 })
  setPointerScreen({ x: 885, y: 382 })
  h.interaction.onNodeMouseDown(b, { evt: { shiftKey: true, preventDefault() {} }, cancelBubble: false })
  h.interaction.endInteraction()
  assert.equal(h.interaction.beginPress({ x: 480, y: 334 }), true, 'the native press is recorded')
  // Konva moves its pointer before the object's press: the stage pointer is the first move,
  // the recorded press is still where the user pressed.
  setPointerScreen({ x: 485, y: 348 })
  h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  const drag = h.interaction.lastDragStart()
  assert.deepEqual(drag?.start, { x: 480, y: 334 }, 'the drag starts at the recorded press, not at the moved stage pointer: ' + JSON.stringify(drag))
  h.move({ x: 535, y: 378 })
  assert.deepEqual(h.transforms.at(-1)?.items?.[0], { localId: a.localId, patch: { x: 315 + 55, y: 252 + 44 } }, 'the moves count from the press')
  // The release is 0.45 px short of the last move (a rounded compatibility mousemove): the
  // drag still lands on it.
  setPointerScreen({ x: 534.5, y: 377.7 })
  h.release({ x: 534.5, y: 377.7 })
  const landed = h.transforms.at(-1)
  assert.ok(Math.abs(landed?.items?.[0].patch.x - (315 + 54.5)) < 1e-9, 'the release lands on its own point: ' + JSON.stringify(landed))
  h.interaction.setSpace(false)
}

// A press with Space down is a pan of the canvas, never a selection rectangle: the native
// press of the empty canvas must not start a marquee that the moves then grow (the moves of
// a pan are not applied to a rectangle).
{
  const h = harness([])
  h.setPointer({ x: 400, y: 300 })
  h.interaction.setSpace(true)
  h.interaction.onEmptyMouseDown(false)
  assert.equal(h.interaction.interaction.value.kind, 'pan', 'a Space press on empty canvas pans, never a rectangle: ' + JSON.stringify(h.interaction.interaction.value))
  // Konva's copy of the same press (the stage handler) must not restart the pan from the
  // moved pointer, or every pair of moves would alternate between the press and the move.
  h.interaction.onStageMouseDown({ evt: { button: 0 } })
  h.move({ x: 500, y: 400 })
  assert.deepEqual(h.views.at(-1)?.pan, { x: 100, y: 100 }, 'the pan moves the view by the pointer delta: ' + JSON.stringify(h.views.at(-1)))
  assert.equal(h.transforms.length, 0, 'a pan moves no object')
  h.interaction.endInteraction()
  h.interaction.setSpace(false)
}

// A drawn line: its ends are dragged with the pointer, the other end stays where it is, and
// a second press on the end that is picked releases the selection.
{
  const line = node({ localId: 'line1', subtype: 'line', x: 100, y: 200, width: 120, height: 60 })
  const h = harness([line])
  h.interaction.setSelection([line.localId])
  // The canvas finds the end of the line under the press and hands the press to it.
  h.interaction.beginPress({ x: 220, y: 260 })
  h.setPointer({ x: 220, y: 260 })
  h.interaction.onHandleMouseDown('se', line.localId, { evt: { preventDefault() {} }, cancelBubble: false })
  // The end is dragged over the other one: the line may point in any direction.
  h.move({ x: 220, y: 140 })
  const patch = h.transforms.at(-1)?.patch
  assert.ok(patch, 'the drag of an end writes a patch')
  assert.equal(patch.x, 100, 'the frame of the line follows its ends')
  assert.equal(patch.y, 140, 'the frame of the line follows its ends')
  assert.equal(patch.width, 120, 'the frame of the line is the box around its ends')
  assert.equal(patch.height, 60, 'the frame of the line is the box around its ends')
  assert.deepEqual(patch.data?.ends, [{ x: 0, y: 60 }, { x: 120, y: 0 }],
    'the ends of the line are written with its frame: the fixed one stayed, the dragged one moved')
  h.release({ x: 220, y: 140 })
  assert.deepEqual(h.selection(), [line.localId], 'the drag of an end keeps the line selected')

  // A second press on the end that is picked releases the selection.
  h.interaction.beginPress({ x: 220, y: 140 })
  h.setPointer({ x: 220, y: 140 })
  h.interaction.onHandleMouseDown('se', line.localId, { evt: { preventDefault() {} }, cancelBubble: false })
  h.release({ x: 220, y: 140 })
  assert.deepEqual(h.selection(), [], 'a second press on the picked end releases the selection')
  assert.equal(h.interaction.activeLineEnd.value, null, 'and the pick of the end is gone')
}

// The pick of an end of a line is a toggle: the same end picked twice releases it.
assert.deepEqual(lineEndPick(null, 'a', 0), { next: { localId: 'a', index: 0 }, toggleOff: false })
assert.deepEqual(lineEndPick({ localId: 'a', index: 0 }, 'a', 0), { next: null, toggleOff: true })
assert.deepEqual(lineEndPick({ localId: 'a', index: 0 }, 'a', 1), { next: { localId: 'a', index: 1 }, toggleOff: false })
assert.deepEqual(lineEndPick({ localId: 'a', index: 0 }, 'b', 0), { next: { localId: 'b', index: 0 }, toggleOff: false })

// F-01 (AC-01): a gesture starts clean. A marquee that selected everything, a click on the
// empty canvas and a second marquee over A must select A; the stale `gestureRef` of the
// first marquee used to drop every move of the second one.
{
  const a = node({ localId: 'a', x: 100, y: 200, width: 100, height: 60 })
  const b = node({ localId: 'b', x: 300, y: 200, width: 100, height: 60 })
  const h = harness([a, b])
  const marquee = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    assert.equal(h.interaction.beginPress(from), true, `marquee press ${from.x},${from.y} starts a gesture`)
    h.setPointer(from)
    h.interaction.onEmptyMouseDown(false, from)
    assert.equal(h.interaction.interaction.value.kind, 'marquee')
    h.move({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 })
    h.move(to)
    h.release(to)
  }
  marquee({ x: 50, y: 150 }, { x: 450, y: 300 })
  assert.deepEqual([...h.selection()].sort(), [a.localId, b.localId].sort(), 'the first marquee selects both shapes')
  const blank = { x: 800, y: 700 }
  assert.equal(h.interaction.beginPress(blank), true)
  h.setPointer(blank)
  h.interaction.onEmptyMouseDown(false, blank)
  h.interaction.endInteraction()
  assert.deepEqual(h.selection(), [], 'a click on the empty canvas clears the selection')
  marquee({ x: 80, y: 180 }, { x: 250, y: 290 })
  assert.deepEqual(h.selection(), [a.localId], 'the second marquee selects only A')

  // AC-01 ②: a Space pan after a marquee pans the view and clears the selection.
  h.interaction.setSpace(true)
  const start = { x: 400, y: 300 }
  assert.equal(h.interaction.beginPress(start), true)
  h.setPointer(start)
  h.interaction.onEmptyMouseDown(false, start)
  assert.equal(h.interaction.interaction.value.kind, 'pan', 'Space on the empty canvas starts a pan')
  assert.deepEqual(h.selection(), [], 'starting the pan clears the selection')
  h.move({ x: 472, y: 348 })
  assert.deepEqual(h.views.at(-1)?.pan, { x: 72, y: 48 }, 'the pan after a marquee moves by the pointer delta: ' + JSON.stringify(h.views.at(-1)))
  assert.equal(h.transforms.length, 0, 'a pan moves no object')
  h.interaction.endInteraction()
  h.interaction.setSpace(false)
}

// F-02 (AC-02): a Space pan is read in the stage's fixed screen frame; eight moves of
// +9/+6 give a pan of +72/+48 even though the world point under the pointer changes as the
// pan is applied (the old world-delta feedback gave half the drag). A second pan continues
// from the pan the first one left.
{
  const h = harness([node({ localId: 'shape', x: 100, y: 100 })], { stage: true })
  h.interaction.setSpace(true)
  const start = { x: 400, y: 300 }
  h.setScreen(start)
  assert.equal(h.interaction.beginPress(start), true)
  h.interaction.onEmptyMouseDown(false, start)
  for (let step = 1; step <= 8; step += 1) {
    h.screenMove({ x: start.x + 9 * step, y: start.y + 6 * step })
  }
  assert.deepEqual(h.pan(), { x: 72, y: 48 }, '8 steps of +72/+48 pan by exactly +72/+48: ' + JSON.stringify(h.pan()))
  assert.deepEqual(h.views.at(-1)?.pan, { x: 72, y: 48 }, 'the last view change is the full pointer delta')
  assert.equal(h.transforms.length, 0, 'the objects did not move during the pan')
  h.interaction.endInteraction()
  // A second pan in the same canvas is a new gesture and starts from the current pan.
  const start2 = { x: 300, y: 300 }
  h.setScreen(start2)
  const world2 = { x: start2.x - h.pan().x, y: start2.y - h.pan().y }
  assert.equal(h.interaction.beginPress(world2), true)
  h.interaction.onEmptyMouseDown(false, world2)
  h.screenMove({ x: start2.x + 20, y: start2.y + 10 })
  assert.deepEqual(h.pan(), { x: 92, y: 58 }, 'the second pan adds its own screen delta to the existing pan')
  h.interaction.endInteraction()
  // A zoomed stage: the pan still follows the screen delta, not world pixels.
  h.setScale(1.5)
  const start3 = { x: 200, y: 200 }
  h.setScreen(start3)
  const world3 = { x: (start3.x - h.pan().x) / 1.5, y: (start3.y - h.pan().y) / 1.5 }
  assert.equal(h.interaction.beginPress(world3), true)
  h.interaction.onEmptyMouseDown(false, world3)
  h.screenMove({ x: start3.x + 30, y: start3.y + 20 })
  assert.deepEqual(h.pan(), { x: 122, y: 78 }, 'a pan at 150% moves by the pointer screen delta')
  h.interaction.endInteraction()
  h.interaction.setSpace(false)
}


// F-32 (AC-32): a shape tool drags a box out from the press; the preview follows the pointer
// and the release reports the dragged box. A movement of ≤3 screen pixels is a click and
// reports no box (the editor uses the default 120×80 size centred on the click point).
{
  const h = harness([], { tool: 'ellipse' })
  h.interaction.onShapeMouseDown({ x: 100, y: 100 })
  assert.equal(h.interaction.interaction.value.kind, 'draw-shape', 'a shape tool press starts a shape draw')
  assert.equal(h.interaction.pendingShape.value, null, 'no preview before the pointer leaves the click threshold')
  h.move({ x: 180, y: 150 })
  assert.deepEqual(h.interaction.pendingShape.value, { kind: 'ellipse', box: { x: 100, y: 100, width: 80, height: 50 } },
    'the preview shows the dragged box')
  h.move({ x: 250, y: 200 })
  assert.deepEqual(h.interaction.pendingShape.value, { kind: 'ellipse', box: { x: 100, y: 100, width: 150, height: 100 } },
    'the preview grows to 150×100')
  h.release({ x: 250, y: 200 })
  assert.equal(h.creates.length, 1, 'the release creates one shape')
  assert.equal(h.creates[0].kind, 'ellipse')
  assert.deepEqual(h.creates[0].box, { x: 100, y: 100, width: 150, height: 100 },
    'the create carries the dragged box (position and 150×100 size)')
  assert.deepEqual(h.interaction.interaction.value, { kind: 'none' }, 'the gesture ends')

  // A click (no movement) creates at the press point with no box.
  h.interaction.onShapeMouseDown({ x: 300, y: 320 })
  h.release({ x: 300, y: 320 })
  assert.equal(h.creates.length, 2)
  assert.equal(h.creates[1].box, null, 'a click carries no dragged box')
  assert.deepEqual(h.creates[1].at, { x: 300, y: 320 }, 'the click point is the press point')

  // A 2px movement is still a click; a drag at 2x zoom uses screen pixels (1.6 world px).
  h.interaction.onShapeMouseDown({ x: 400, y: 400 })
  h.move({ x: 402, y: 400 })
  assert.equal(h.interaction.pendingShape.value, null, '2px movement is not a drag')
  h.release({ x: 402, y: 400 })
  assert.equal(h.creates[2].box, null, '≤3px movement creates the default shape')
  h.setScale(2)
  h.interaction.onShapeMouseDown({ x: 500, y: 500 })
  h.move({ x: 502, y: 500 })
  assert.ok(h.interaction.pendingShape.value, '4 screen pixels at 2x zoom is a drag')
  h.release({ x: 502, y: 500 })
  assert.deepEqual(h.creates[3].box, { x: 500, y: 500, width: 2, height: 0 }, 'the box is in world units')
  h.setScale(1)
}

// E3b (F-38/AC-38): dragging a connector endpoint near a connection point shows the blue
// snap ring, and the release links the end to that explicit port; dragging it onto another
// object re-attaches it there.
{
  const a = node({ type: 'shape', subtype: 'roundRect', localId: 'a', x: 100, y: 100, width: 120, height: 80, serverId: 1, zIndex: 1 })
  const b = node({ type: 'shape', subtype: 'rect', localId: 'b', x: 500, y: 100, width: 120, height: 80, serverId: 2, zIndex: 2 })
  const c = node({ type: 'shape', subtype: 'rect', localId: 'c', x: 500, y: 400, width: 120, height: 80, serverId: 4, zIndex: 3 })
  const line = node({
    type: 'connector', localId: 'line', serverId: 3, zIndex: 4, x: 220, y: 140, width: 400, height: 0,
    data: {
      from: { x: 220, y: 140 }, to: { x: 620, y: 140 }, fromNodeId: 1, toNodeId: 2,
      fromPort: 'right', toPort: 'right', fromPortDir: { x: 1, y: 0 }, toPortDir: { x: 1, y: 0 },
      fromAnchor: { u: 1, v: 0.5 }, toAnchor: { u: 1, v: 0.5 },
    },
  })
  const nodes = [a, b, c, line]
  let pointer = { x: 0, y: 0 }
  let selected: string[] = [line.localId]
  const attached: any[] = []
  const interaction = createBoardInteraction({
    canvas: `e3b-${Math.random()}`,
    nodes: () => nodes,
    editable: () => true,
    tool: () => 'select',
    scale: () => 1,
    pan: () => ({ x: 0, y: 0 }),
    selected: () => selected,
    setSelection: (next) => { selected = [...next] },
    pointer: () => pointer,
    emitTransform: () => {},
    emitGestureStart: () => {},
    emitGestureEnd: () => {},
    emitCreate: () => {},
    emitCreateConnector: () => {},
    emitAttachConnector: (payload) => { attached.push(payload) },
    emitViewChange: () => {},
    emitMoveStart: () => {},
  })
  const press = (at: { x: number; y: number }) => {
    interaction.beginPress(at)
    pointer = { ...at }
    setPointerScreen(at)
  }
  // Grab the end on B's right port and drag it to the bottom port of B.
  press({ x: 620, y: 140 })
  interaction.onConnectorEndMouseDown({ x: 620, y: 140 })
  pointer = { x: 562, y: 182 }
  setPointerScreen(pointer)
  interaction.onStageMouseMove(false, pointer)
  const snapBottom = interaction.pendingSnap.value
  assert.ok(snapBottom, 'a blue snap ring is shown near the bottom connection point')
  assert.deepEqual({ x: snapBottom!.x, y: snapBottom!.y, port: snapBottom!.port, targetId: snapBottom!.targetId },
    { x: 560, y: 180, port: 'bottom', targetId: 'b' }, 'the snap ring sits on the nearest connection point')
  assert.deepEqual(interaction.pendingLine.value, { from: { x: 220, y: 140 }, to: { x: 560, y: 180 } },
    'the preview line ends at the snapped connection point')
  interaction.endInteraction()
  assert.equal(attached.length, 1, 'one link is written for the drop')
  assert.deepEqual(attached[0], { connectorId: 'line', end: 'to', targetId: 'b', port: 'bottom' },
    'the drop snaps the end to B bottom port')
  // The end is now on B's bottom port; drag it onto C's top port instead.
  line.data = {
    ...line.data, to: { x: 560, y: 180 }, toPort: 'bottom', toPortDir: { x: 0, y: 1 }, toAnchor: { u: 0.5, v: 1 },
  }
  press({ x: 560, y: 180 })
  interaction.onConnectorEndMouseDown({ x: 560, y: 180 })
  pointer = { x: 562, y: 398 }
  setPointerScreen(pointer)
  interaction.onStageMouseMove(false, pointer)
  assert.equal(interaction.pendingSnap.value?.targetId, 'c', 'the snap ring follows an object C')
  assert.equal(interaction.pendingSnap.value?.port, 'top', 'the ring marks C top port')
  interaction.endInteraction()
  assert.equal(attached.length, 2)
  assert.deepEqual(attached[1], { connectorId: 'line', end: 'to', targetId: 'c', port: 'top' },
    'the end re-attaches to another object connection point')
}

// E8: a connector drag shows only the dashed pending line (and the snap ring), never the blue
// selection rectangle. The straight line tool (draw-shape 'line') shows only its shape preview.
{
  const a = node({ type: 'shape', subtype: 'rect', localId: 'a', x: 100, y: 100, width: 120, height: 80, serverId: 1, zIndex: 1 })
  for (const tool of ['connector', 'connectorPolyline', 'connectorCurve'] as BoardTool[]) {
    const h = harness([a], { tool })
    // From empty canvas.
    assert.equal(h.interaction.beginPress({ x: 400, y: 300 }), true)
    h.interaction.onConnectorToolMouseDown({ x: 400, y: 300 })
    assert.equal(h.interaction.interaction.value.kind, 'draw-connector')
    h.move({ x: 520, y: 380 })
    assert.equal(h.interaction.marquee.value, null, `${tool}: no marquee while dragging from empty canvas`)
    assert.deepEqual(h.interaction.pendingLine.value, { from: { x: 400, y: 300 }, to: { x: 520, y: 380 } },
      `${tool}: the dashed pending line follows the pointer from empty canvas`)
    assert.equal(h.interaction.pendingSnap.value, null, `${tool}: no snap ring on empty canvas`)
    h.release({ x: 520, y: 380 })
    assert.equal(h.interaction.marquee.value, null, `${tool}: no marquee after release`)
    assert.equal(h.interaction.interaction.value.kind, 'none')

    // From a shape port (and dragging onto another port shows the ring, still no marquee).
    assert.equal(h.interaction.beginPress({ x: 218, y: 141 }), true)
    h.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
    assert.equal((h.interaction.interaction.value as any).kind, 'draw-connector')
    h.move({ x: 300, y: 260 })
    assert.equal(h.interaction.marquee.value, null, `${tool}: no marquee while dragging from a shape port`)
    assert.ok(h.interaction.pendingLine.value, `${tool}: the pending line shows from a shape port`)
    h.release({ x: 300, y: 260 })
  }

  // A real marquee still reports its blue rectangle.
  const hm = harness([a])
  assert.equal(hm.interaction.beginPress({ x: 40, y: 40 }), true)
  hm.interaction.onEmptyMouseDown(false, { x: 40, y: 40 })
  assert.equal(hm.interaction.interaction.value.kind, 'marquee')
  hm.move({ x: 160, y: 120 })
  assert.deepEqual(hm.interaction.marquee.value, { x: 40, y: 40, width: 120, height: 80 },
    'a real marquee still reports its rectangle')
  hm.release({ x: 160, y: 120 })
  assert.equal(hm.interaction.marquee.value, null, 'the marquee clears on release')

  // The straight line tool (L) previews a shape, not a marquee.
  const hl = harness([], { tool: 'line' })
  hl.interaction.onShapeMouseDown({ x: 100, y: 100 })
  hl.move({ x: 260, y: 160 })
  assert.equal(hl.interaction.marquee.value, null, 'the line tool shows no marquee')
  assert.equal(hl.interaction.pendingShape.value?.kind, 'line', 'the line tool previews the line shape')
  hl.release({ x: 260, y: 160 })
}

// E3b (F-33/F-38): drawing with the connector tool from a port to a port attaches both ends
// to those ports; releasing on empty canvas leaves the end free.
{
  const a = node({ type: 'shape', subtype: 'roundRect', localId: 'a', x: 100, y: 100, width: 120, height: 80, serverId: 1, zIndex: 1 })
  const b = node({ type: 'shape', subtype: 'rect', localId: 'b', x: 500, y: 100, width: 120, height: 80, serverId: 2, zIndex: 2 })
  const nodes = [a, b]
  let pointer = { x: 0, y: 0 }
  let selected: string[] = []
  const created: any[] = []
  const interaction = createBoardInteraction({
    canvas: `e3b-draw-${Math.random()}`,
    nodes: () => nodes,
    editable: () => true,
    tool: () => 'connectorPolyline',
    scale: () => 1,
    pan: () => ({ x: 0, y: 0 }),
    selected: () => selected,
    setSelection: (next) => { selected = [...next] },
    pointer: () => pointer,
    emitTransform: () => {},
    emitGestureStart: () => {},
    emitGestureEnd: () => {},
    emitCreate: () => {},
    emitCreateConnector: (payload) => { created.push(payload) },
    emitAttachConnector: () => {},
    emitViewChange: () => {},
    emitMoveStart: () => {},
  })
  const press = (at: { x: number; y: number }) => {
    interaction.beginPress(at)
    pointer = { ...at }
    setPointerScreen(at)
  }
  // Press on A's right edge: the draw starts at the nearest connection point (right).
  press({ x: 218, y: 141 })
  interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  assert.equal(interaction.interaction.value.kind, 'draw-connector')
  assert.equal((interaction.interaction.value as any).fromPort, 'right', 'the draw starts from the nearest port of A')
  assert.deepEqual((interaction.interaction.value as any).from, { x: 220, y: 140 })
  pointer = { x: 498, y: 142 }
  setPointerScreen(pointer)
  interaction.onStageMouseMove(false, pointer)
  const snap = interaction.pendingSnap.value
  assert.ok(snap, 'the snap ring shows near B left port')
  assert.deepEqual({ x: snap!.x, y: snap!.y, port: snap!.port, targetId: snap!.targetId },
    { x: 500, y: 140, port: 'left', targetId: 'b' })
  interaction.endInteraction(false, pointer, pointer)
  assert.equal(created.length, 1)
  assert.deepEqual(created[0], {
    from: { x: 220, y: 140 }, fromLocalId: 'a', fromPort: 'right',
    to: { x: 500, y: 140 }, toLocalId: 'b', toPort: 'left',
  }, 'both ends store the explicit ports they snapped to')
  // Drawing from A to empty canvas keeps the end free at the release point.
  press({ x: 218, y: 141 })
  interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  pointer = { x: 320, y: 420 }
  setPointerScreen(pointer)
  interaction.onStageMouseMove(false, pointer)
  assert.equal(interaction.pendingSnap.value, null, 'no snap ring on empty canvas')
  interaction.endInteraction(false, pointer, pointer)
  assert.equal(created.length, 2)
  assert.deepEqual(created[1], {
    from: { x: 220, y: 140 }, fromLocalId: 'a', fromPort: 'right',
    to: { x: 320, y: 420 }, toLocalId: null, toPort: null,
  }, 'a drop on empty canvas frees the end at the release point')
}


// E4a (F-19): marquee selection rules — intersect by default, full containment with the
// precise pref or Cmd, Shift appends; Cmd+click penetrates a group; read-only selects only.
{
  const a = node({ localId: 'a', x: 100, y: 100, width: 100, height: 60 })
  const b = node({ localId: 'b', x: 300, y: 100, width: 100, height: 60 })
  checkRectsOverlap(a, b)
  const h = harness([a, b])
  // A marquee overlapping only part of A selects A by default.
  const part = { x: 50, y: 80, width: 80, height: 40 }
  assert.deepEqual(h.interaction.nodesInRect(part, false), ['a'], 'default marquee takes a partly covered object')
  assert.deepEqual(h.interaction.nodesInRect(part, true), [], 'precise marquee needs the object fully inside')
  const full = { x: 50, y: 80, width: 200, height: 100 }
  assert.deepEqual(h.interaction.nodesInRect(full, true), ['a'], 'precise marquee takes a fully contained object')
  assert.deepEqual(h.interaction.nodesInRect(full, false), ['a'], 'intersect marquee takes the fully contained object too')
  const locked = node({ localId: 'locked', x: 500, y: 100, width: 100, height: 60, data: { locked: true } })
  const hl = harness([locked])
  assert.deepEqual(hl.interaction.nodesInRect({ x: 400, y: 0, width: 400, height: 400 }, false), [], 'locked objects are never marquee-selected')
  // Marquee drag with Cmd pressed selects only fully contained objects.
  const marquee = (from: { x: number; y: number }, to: { x: number; y: number }, opts: { shift?: boolean; contain?: boolean } = {}) => {
    assert.equal(h.interaction.beginPress(from), true)
    h.setPointer(from)
    h.interaction.onEmptyMouseDown(!!opts.shift, from, { contain: !!opts.contain })
    h.move({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 })
    h.move(to)
    h.release(to)
  }
  marquee({ x: 50, y: 80 }, { x: 130, y: 120 })
  assert.deepEqual(h.selection(), ['a'], 'marquee intersecting partly A selects it')
  marquee({ x: 50, y: 80 }, { x: 130, y: 120 }, { contain: true })
  assert.deepEqual(h.selection(), [], 'Cmd (precise) marquee does not select a partly covered object')
  // Shift+drag appends to the existing selection.
  marquee({ x: 50, y: 80 }, { x: 360, y: 180 })
  assert.deepEqual([...h.selection()].sort(), ['a', 'b'].sort(), 'a wide marquee without Shift replaces the selection with both')
  marquee({ x: 80, y: 80 }, { x: 160, y: 150 })
  assert.deepEqual(h.selection(), ['a'], 'select A first')
  marquee({ x: 280, y: 80 }, { x: 420, y: 180 }, { shift: true })
  assert.deepEqual([...h.selection()].sort(), ['a', 'b'].sort(), 'Shift+drag appends the marquee pick to the selection')

  // Precise preference host: always full containment.
  const hp = harness([a, b], { precise: true })
  assert.equal(hp.interaction.beginPress({ x: 50, y: 80 }), true)
  hp.setPointer({ x: 50, y: 80 })
  hp.interaction.onEmptyMouseDown(false, { x: 50, y: 80 })
  hp.move({ x: 90, y: 100 })
  hp.move({ x: 130, y: 120 })
  hp.release({ x: 130, y: 120 })
  assert.deepEqual(hp.selection(), [], 'the precise selection pref keeps partial objects out')

  // Cmd/Ctrl+click toggles a top-level object like Shift+click.
  const hc = harness([a, b])
  hc.click(a, { x: 150, y: 130 })
  assert.deepEqual(hc.selection(), ['a'])
  const cmdClick = (target: BoardNode, at: { x: number; y: number }) => {
    assert.equal(hc.interaction.beginPress(at), true)
    hc.setPointer(at)
    hc.interaction.onNodeMouseDown(target, { evt: { preventDefault() {}, metaKey: true }, cancelBubble: false })
  }
  cmdClick(b, { x: 350, y: 130 })
  hc.release({ x: 350, y: 130 })
  assert.deepEqual([...hc.selection()].sort(), ['a', 'b'].sort(), 'Cmd+click on a plain object adds it')
  cmdClick(a, { x: 150, y: 130 })
  hc.release({ x: 150, y: 130 })
  assert.deepEqual(hc.selection(), ['b'], 'Cmd+click on a selected plain object removes it')
}

// E4a (F-19): Cmd+click on a member inside a group penetrates and selects the member.
{
  const group = node({ localId: 'g', type: 'group', subtype: 'group', x: 0, y: 0, width: 300, height: 200, serverId: 10, zIndex: 1 })
  const member = node({ localId: 'm', x: 30, y: 30, width: 100, height: 60, parentId: 10, serverId: 11, zIndex: 2 })
  const other = node({ localId: 'o', x: 400, y: 30, width: 100, height: 60, zIndex: 3 })
  const h = harness([group, member, other])
  h.click(member, { x: 60, y: 50 })
  assert.deepEqual(h.selection(), ['g'], 'a plain click on a member picks its group')
  const cmdClick = (target: BoardNode, at: { x: number; y: number }) => {
    assert.equal(h.interaction.beginPress(at), true)
    h.setPointer(at)
    h.interaction.onNodeMouseDown(target, { evt: { preventDefault() {}, metaKey: true }, cancelBubble: false })
    h.release(at)
  }
  cmdClick(member, { x: 70, y: 55 })
  assert.deepEqual(h.selection(), ['m'], 'Cmd+click penetrates the group and selects the member')
  cmdClick(other, { x: 450, y: 55 })
  assert.deepEqual([...h.selection()].sort(), ['m', 'o'].sort(), 'Cmd+click on something outside toggles it as usual')
  cmdClick(member, { x: 70, y: 55 })
  assert.deepEqual(h.selection(), ['o'], 'Cmd+click on the selected member removes it')
}

// E4a (F-10/F-15): read-only canvas still selects, but never moves or resizes; the hand tool
// pans on a drag over an object.
{
  const a = node({ localId: 'a', x: 100, y: 100, width: 100, height: 60 })
  const h = harness([a], { readOnly: true })
  h.press(a, { x: 150, y: 130 })
  assert.deepEqual(h.selection(), ['a'], 'read-only still selects on a click')
  h.move({ x: 190, y: 150 })
  h.release({ x: 190, y: 150 })
  assert.equal(h.transforms.length, 0, 'read-only never moves an object')
  assert.equal(h.interaction.interaction.value.kind, 'none', 'read-only starts no move gesture')
  // A handle press in read-only does nothing.
  h.interaction.beginPress({ x: 200, y: 160 })
  h.interaction.onHandleMouseDown('se', a.localId, null)
  assert.equal(h.interaction.interaction.value.kind, 'none', 'read-only ignores resize handles')

  const hand = harness([a], { tool: 'hand', stage: true })
  hand.interaction.beginPress({ x: 150, y: 130 })
  hand.setPointer({ x: 150, y: 130 })
  hand.setScreen({ x: 150, y: 130 })
  hand.interaction.onNodeMouseDown(a, { evt: { preventDefault() {} }, cancelBubble: false })
  assert.equal(hand.interaction.interaction.value.kind, 'pan', 'hand tool starts a pan even over an object')
  hand.interaction.onStageMouseMove(false, { x: 200, y: 160 }, { x: 200, y: 160 })
  const pan = hand.views.at(-1)?.pan
  assert.deepEqual(pan, { x: 50, y: 30 }, 'hand drag pans by the pointer delta: ' + JSON.stringify(hand.views))
  hand.interaction.endInteraction()
  assert.equal(hand.transforms.length, 0, 'hand tool moves no object')
  assert.deepEqual(hand.selection(), [], 'hand pan clears selection like space pan')
}

function checkRectsOverlap(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  assert.equal(rectsOverlap(a, { x: 0, y: 0, width: 10, height: 10 }), false, 'disjoint rects do not overlap')
  assert.equal(rectsOverlap(a, { x: 150, y: 120, width: 200, height: 20 }), true, 'partly overlapping rects overlap')
  assert.equal(rectsOverlap(a, b), false, 'separated boxes do not overlap')
}


// ---------------------------------------------------------------------------------------
// E6: brush drawing and whole-stroke eraser gestures (PRD F-58..F-60).
// ---------------------------------------------------------------------------------------
{
  const h = harness([], { tool: 'brush' })
  h.interaction.beginPress({ x: 10, y: 10 })
  h.interaction.onBrushMouseDown({ x: 10, y: 10 })
  assert.equal(h.interaction.interaction.value.kind, 'draw-brush', 'a brush press starts a draw-brush gesture')
  assert.equal(h.interaction.pendingStroke.value?.mode, 'pen')
  assert.equal(h.interaction.pendingStroke.value?.color, '#F54A45', 'pen default colour is red')
  assert.equal(h.interaction.pendingStroke.value?.width, 2, 'pen default width is 2')
  h.move({ x: 40, y: 10 })
  h.move({ x: 90, y: 10 })
  h.move({ x: 120, y: 10 })
  assert.ok((h.interaction.pendingStroke.value?.points.length ?? 0) >= 2, 'the preview follows the pointer')
  h.release({ x: 120, y: 10 })
  assert.equal(h.strokes.length, 1, 'releasing the pen emits one stroke')
  assert.equal(h.strokes[0].mode, 'pen')
  assert.equal(h.strokes[0].color, '#F54A45')
  assert.equal(h.strokes[0].width, 2)
  assert.ok(h.strokes[0].points.length >= 2 && h.strokes[0].points[0].x === 10 && h.strokes[0].points.at(-1).x === 120,
    'the stroke runs from press to release: ' + JSON.stringify(h.strokes[0].points))
  assert.equal(h.interaction.pendingStroke.value, null, 'preview clears after the stroke')
  assert.equal(h.transforms.length, 0, 'drawing never moves an object')
  assert.equal(h.steps.length, 0, 'drawing opens no move step')

  // Highlighter uses the highlighter settings and keeps a straight line to two points.
  const hs = harness([], { tool: 'brush', brush: { ...defaultBrushSettings(), mode: 'highlighter' } })
  hs.interaction.beginPress({ x: 0, y: 0 })
  hs.interaction.onBrushMouseDown({ x: 0, y: 0 })
  hs.move({ x: 50, y: 0 })
  hs.move({ x: 100, y: 0 })
  hs.release({ x: 100, y: 0 })
  assert.equal(hs.strokes.length, 1)
  assert.equal(hs.strokes[0].mode, 'highlighter')
  assert.equal(hs.strokes[0].color, '#FFE928', 'highlighter default colour is yellow')
  assert.equal(hs.strokes[0].width, 2)
  assert.equal(hs.interaction.interaction.value.kind, 'none', 'release ends the brush gesture')

  // A click without a drag draws a one-point dot.
  const dot = harness([], { tool: 'brush' })
  dot.interaction.beginPress({ x: 30, y: 40 })
  dot.interaction.onBrushMouseDown({ x: 30, y: 40 })
  dot.release({ x: 30, y: 40 })
  assert.equal(dot.strokes.length, 1, 'a click creates a dot stroke')
  assert.equal(dot.strokes[0].points.length, 1)
  assert.deepEqual(dot.strokes[0].points[0], { x: 30, y: 40 })

  // Read-only ignores the brush.
  const ro = harness([], { tool: 'brush', readOnly: true })
  ro.interaction.beginPress({ x: 0, y: 0 })
  ro.interaction.onBrushMouseDown({ x: 0, y: 0 })
  assert.equal(ro.interaction.interaction.value.kind, 'none', 'read-only starts no brush gesture')
  ro.release()
  assert.equal(ro.strokes.length, 0)
}

{
  // Eraser: every whole freehand stroke crossed by one drag is deleted in a single batch;
  // shapes, tables, text and connectors are never touched.
  const strokeA = createFreehandNode([{ x: 0, y: 50 }, { x: 100, y: 50 }], 'pen', { color: '#F54A45', width: 2 }, 1)
  const strokeB = createFreehandNode([{ x: 150, y: 0 }, { x: 150, y: 100 }], 'pen', { color: '#F54A45', width: 2 }, 2)
  const strokeC = createFreehandNode([{ x: 300, y: 300 }, { x: 400, y: 300 }], 'pen', { color: '#F54A45', width: 2 }, 3)
  const rect = { ...createShapeNode('rect', 0, 40, 4), localId: 'rect' } as BoardNode
  const table = { ...createShapeNode('rect', 0, 40, 5), localId: 'table', type: 'table' as const } as unknown as BoardNode
  const text = { ...createShapeNode('rect', 0, 40, 6), localId: 'text', type: 'text' as const } as unknown as BoardNode
  const connector = { ...createShapeNode('rect', 0, 40, 7), localId: 'conn', type: 'connector' as const } as unknown as BoardNode
  const eraser = { ...defaultBrushSettings(), mode: 'eraser' as const }
  const h = harness([strokeA, strokeB, strokeC, rect, table, text, connector], { tool: 'brush', brush: eraser })
  h.interaction.beginPress({ x: 10, y: 50 })
  h.interaction.onBrushMouseDown({ x: 10, y: 50 })
  assert.ok(h.interaction.erasedIds.value.has(strokeA.localId), 'a press on a stroke hides the whole stroke at once')
  h.move({ x: 80, y: 50 })
  h.move({ x: 160, y: 50 })
  assert.ok(h.interaction.erasedIds.value.has(strokeB.localId), 'dragging across the second stroke hides it too')
  assert.ok(!h.interaction.erasedIds.value.has(strokeC.localId), 'a stroke away from the drag stays')
  assert.equal(h.erases.length, 0, 'the remove waits for the release')
  h.release({ x: 160, y: 50 })
  assert.equal(h.erases.length, 1, 'one eraser drag emits one remove batch')
  assert.deepEqual([...h.erases[0]].sort(), [strokeA.localId, strokeB.localId].sort(),
    'only the two crossed freehand strokes are in the one batch: ' + JSON.stringify(h.erases))
  assert.equal(h.interaction.erasedIds.value.size, 0, 'the temporary hide list is cleared after the release')
  assert.equal(h.transforms.length, 0)

  // An eraser drag that crosses nothing emits no remove.
  const h2 = harness([strokeC], { tool: 'brush', brush: eraser })
  h2.interaction.beginPress({ x: 0, y: 0 })
  h2.interaction.onBrushMouseDown({ x: 0, y: 0 })
  h2.move({ x: 40, y: 40 })
  h2.release({ x: 40, y: 40 })
  assert.equal(h2.erases.length, 0, 'an empty eraser drag removes nothing')

  // Hit test for selection: only the polyline area picks the stroke, not its bounding box.
  const diagonal = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 'pen', { color: '#F54A45', width: 2 }, 1)
  assert.equal(pressTargetAt([diagonal], { x: 100, y: 50 })?.localId, diagonal.localId, 'a press on the stroke picks it')
  assert.equal(pressTargetAt([diagonal], { x: 10, y: 90 }), null, 'a press inside the bbox but off the stroke picks nothing')
  assert.equal(pressTargetAt([diagonal], { x: 105, y: 50 })?.localId, diagonal.localId, 'hit tolerance is width + 4px (6 world units)')
  assert.equal(pressTargetAt([diagonal], { x: 107, y: 50 }), null, 'beyond width + 4px misses')
}

{
  // Freehand as a canvas object: drag, resize (points scale, width stays), rotate.
  const stroke = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 'pen', { color: '#F54A45', width: 2 }, 1)
  const h = harness([stroke])
  h.click(stroke, { x: 100, y: 50 })
  assert.deepEqual(h.selection(), [stroke.localId], 'clicking a stroke selects it')
  // Drag it by +30/+20.
  h.press(stroke, { x: 100, y: 50 })
  h.move({ x: 130, y: 70 })
  h.release({ x: 130, y: 70 })
  const moved = h.transforms.at(-1)?.items?.[0]?.patch ?? h.transforms.at(-1)?.patch
  assert.equal(moved.x, 30, 'the stroke moves with the drag (x)')
  assert.equal(moved.y, 20, 'the stroke moves with the drag (y)')

  // Resize with the se handle: local points double with the box; the stroke width stays 2.
  const stroke2 = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }], 'pen', { color: '#F54A45', width: 2 }, 1)
  const h2 = harness([stroke2])
  h2.click(stroke2, { x: 100, y: 50 })
  assert.deepEqual(h2.selection(), [stroke2.localId])
  h2.interaction.beginPress({ x: 100, y: 100 })
  h2.setPointer({ x: 100, y: 100 })
  h2.interaction.onHandleMouseDown('se', stroke2.localId, null)
  assert.equal(h2.interaction.interaction.value.kind, 'resize', 'the freehand se handle starts a resize')
  h2.move({ x: 200, y: 200 })
  const patch = h2.transforms.at(-1)?.patch
  assert.equal(patch.width, 200, 'the freehand box doubles in width')
  assert.equal(patch.height, 200, 'the freehand box doubles in height')
  assert.deepEqual(patch.data?.points, [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }],
    'the freehand points scale with the box: ' + JSON.stringify(patch.data))
  assert.equal(JSON.stringify(patch).includes('strokeWidth'), false, 'resizing never changes the stroke width')
  h2.release({ x: 200, y: 200 })

  // Rotate: only the rotation changes; the local points and style stay untouched.
  const stroke3 = createFreehandNode([{ x: 0, y: 0 }, { x: 100, y: 0 }], 'pen', { color: '#F54A45', width: 2 }, 1)
  const h3 = harness([stroke3])
  h3.click(stroke3, { x: 50, y: 0.5 })
  assert.deepEqual(h3.selection(), [stroke3.localId])
  h3.interaction.beginPress({ x: 100, y: 0 })
  h3.interaction.onRotateMouseDown(stroke3.localId, null)
  assert.equal(h3.interaction.interaction.value.kind, 'rotate', 'the rotate handle starts a rotation')
  h3.move({ x: 50, y: 100 })
  const rotPatch = h3.transforms.at(-1)?.patch
  assert.ok(Math.abs((rotPatch.rotation ?? 0) - 90) < 1e-6, 'the freehand stroke rotates 90 degrees: ' + JSON.stringify(rotPatch))
  assert.equal(rotPatch.data, undefined, 'rotation does not rewrite the stored points')
  assert.equal(rotPatch.width, undefined, 'rotation keeps the box size')
  h3.release({ x: 50, y: 100 })
  h3.interaction.setShift(false)
}
