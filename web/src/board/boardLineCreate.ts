/**
 * A line drawn with the connector tool, as one step (PRD F-11, AC-29).
 *
 * The canvas reports the objects its ends were drawn from (`create-connector`); the editor
 * used to insert the line through `addNode`, which sends the line object as it was made with
 * no ends at all (`fromNodeId` / `toNodeId` null). The row then had no ends to group, to
 * copy or to follow a move of its objects. Here both ends go on the insert itself: the store
 * names an object that waits for its row by the client id of its insert, in the same step,
 * so the line is readable as soon as the batch is written.
 */
import {
  boxEdgePoint,
  connectorAnchorFor,
  connectorPortAnchor,
  connectorPortDirection,
  nodeCenter,
  portPointOn,
  type BoardNode,
  type BoardTool,
  type ConnectorPort,
  type Point,
} from './boardModel'

export interface DrawnLineEnds {
  /** The object the start was drawn on (a local id of the canvas), or null. */
  from: string | null
  /** The object the end was drawn on, or null. */
  to: string | null
}

/** The local id an end names, or null when the canvas reports none. */
export function drawnEndId(value: string | null | undefined): string | null {
  if (value == null) return null
  const id = String(value).trim()
  return id ? id : null
}

/** The two objects of the canvas a drawn line's ends name. */
export function drawnLineEnds(payload: { fromLocalId?: string | null; toLocalId?: string | null }): DrawnLineEnds {
  return { from: drawnEndId(payload.fromLocalId), to: drawnEndId(payload.toLocalId) }
}

export interface DrawnLinePayload {
  from: Point
  to: Point
  fromLocalId?: string | null
  toLocalId?: string | null
  fromPort?: ConnectorPort | null
  toPort?: ConnectorPort | null
}

/**
 * The line with the ends the canvas drew: an attached end is pinned to the connection point
 * of its object when the canvas reports a port (PRD F-38), otherwise to the edge of its
 * object at the point the user drew it (the way a released end is stored). The insert
 * carries both `fromNodeId` / `toNodeId`, the port and the anchor as it is sent.
 */
export function withDrawnEnds(
  line: BoardNode,
  payload: DrawnLinePayload,
  objects: readonly BoardNode[],
): BoardNode {
  const ends = drawnLineEnds(payload)
  const objectOf = (localId: string | null) => (localId == null ? null : objects.find((node) => node.localId === localId) ?? null)
  const fromObject = objectOf(ends.from)
  const toObject = objectOf(ends.to)
  const fromPort = fromObject ? payload.fromPort ?? null : null
  const toPort = toObject ? payload.toPort ?? null : null
  const from = fromObject
    ? fromPort
      ? portPointOn(fromObject, fromPort)
      : boxEdgePoint({ x: fromObject.x, y: fromObject.y, width: fromObject.width, height: fromObject.height },
        toObject ? nodeCenter(toObject) : payload.to, nodeCenter(fromObject), fromObject)
    : { ...payload.from }
  const to = toObject
    ? toPort
      ? portPointOn(toObject, toPort)
      : boxEdgePoint({ x: toObject.x, y: toObject.y, width: toObject.width, height: toObject.height },
        fromObject ? nodeCenter(fromObject) : payload.from, nodeCenter(toObject), toObject)
    : { ...payload.to }
  // The anchor keeps an attached end at the same spot on its object when that object moves.
  const fromAnchor = fromObject ? (fromPort ? connectorPortAnchor(fromPort) : connectorAnchorFor(fromObject, from)) : null
  const toAnchor = toObject ? (toPort ? connectorPortAnchor(toPort) : connectorAnchorFor(toObject, to)) : null
  const portData: Record<string, unknown> = {}
  if (fromObject && fromPort) {
    portData.fromPort = fromPort
    portData.fromPortDir = connectorPortDirection(fromPort, fromObject.rotation ?? 0)
  }
  if (toObject && toPort) {
    portData.toPort = toPort
    portData.toPortDir = connectorPortDirection(toPort, toObject.rotation ?? 0)
  }
  const extra = { from, to, fromAnchor, toAnchor, ...portData }
  return line.data === undefined || line.data === null
    ? { ...line, data: { fromNodeId: null, toNodeId: null, ...extra } }
    : (line.data.fromNodeId === undefined && line.data.toNodeId === undefined)
      ? { ...line, data: { ...line.data, fromNodeId: null, toNodeId: null, ...extra } }
      : { ...line, data: { ...line.data, ...extra } }
}

/** The editor state after a drawn connection line has been inserted. */
export interface ConnectorCreatedState {
  /** The new line is the selection. */
  selection: string[]
  /** The drawing tool goes back to select (F-32), like after a shape is drawn. */
  tool: BoardTool
  /** A release on empty canvas still opens the insert-shape panel (F-39). */
  openInsertShape: boolean
}

/**
 * F-32 after a connection line: drawing one line returns the editor to the select tool so
 * the connector button stops being active and the next canvas press selects instead of
 * drawing another line. The line stays selected and a free end keeps the insert-shape
 * panel; both are reported here so the editor does not have to special-case each end.
 */
export function connectorCreatedState(lineLocalId: string, toLocalId: string | null | undefined): ConnectorCreatedState {
  return {
    selection: [lineLocalId],
    tool: 'select',
    openInsertShape: !toLocalId,
  }
}
