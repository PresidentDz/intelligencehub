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
import { boxEdgePoint, connectorAnchorFor, nodeCenter, type BoardNode, type Point } from './boardModel'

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

/**
 * The line with the ends the canvas drew: an attached end is pinned to the edge of its
 * object at the point the user drew it (the way a released end is stored), so the insert
 * carries both `fromNodeId` / `toNodeId` and the two points as it is sent.
 */
export function withDrawnEnds(
  line: BoardNode,
  payload: { from: Point; to: Point; fromLocalId?: string | null; toLocalId?: string | null },
  objects: readonly BoardNode[],
): BoardNode {
  const ends = drawnLineEnds(payload)
  const objectOf = (localId: string | null) => (localId == null ? null : objects.find((node) => node.localId === localId) ?? null)
  const fromObject = objectOf(ends.from)
  const toObject = objectOf(ends.to)
  const from = fromObject
    ? boxEdgePoint({ x: fromObject.x, y: fromObject.y, width: fromObject.width, height: fromObject.height },
      toObject ? nodeCenter(toObject) : payload.to, nodeCenter(fromObject), fromObject)
    : { ...payload.from }
  const to = toObject
    ? boxEdgePoint({ x: toObject.x, y: toObject.y, width: toObject.width, height: toObject.height },
      fromObject ? nodeCenter(fromObject) : payload.from, nodeCenter(toObject), toObject)
    : { ...payload.to }
  // The anchor keeps an attached end at the same spot on its object when that object moves.
  const fromAnchor = fromObject ? connectorAnchorFor(fromObject, from) : null
  const toAnchor = toObject ? connectorAnchorFor(toObject, to) : null
  return line.data === undefined || line.data === null
    ? { ...line, data: { fromNodeId: null, toNodeId: null, from, to, fromAnchor, toAnchor } }
    : (line.data.fromNodeId === undefined && line.data.toNodeId === undefined)
      ? { ...line, data: { ...line.data, fromNodeId: null, toNodeId: null, from, to, fromAnchor, toAnchor } }
      : { ...line, data: { ...line.data, from, to, fromAnchor, toAnchor } }
}
