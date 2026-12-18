/**
 * Insert a shape into / at the end of a connector (PRD F-39, AC-39).
 *
 * Two entry points share the same 25-shape panel and the same default 120×80 box:
 *
 * - a connector drawn onto empty canvas and released there: choosing a shape creates it at
 *   the drop point and attaches the connector's end to its nearest connection point;
 * - a connector double-clicked at a point: choosing a shape creates it at that point and
 *   splits the connector into two (start → new shape → end), keeping free ends free. The
 *   split and the new shape are one batch, hence one undo step.
 */
import {
  connectorCaps,
  connectorEnds,
  connectorLineShape,
  connectorPortAnchor,
  connectorPortDirection,
  createConnectorNode,
  createShapeNode,
  nearestPortToPoint,
  oppositeConnectorPort,
  portPointOn,
  type BoardNode,
  type ConnectorPort,
  type Point,
} from './boardModel'
import { insertOp, updateDataOp, type LocalOp } from './boardOps'
import { shapeDefaultBox, type ShapeId } from './shapes'

export interface InsertShapeAtEndParams {
  connector: BoardNode
  shapeId: ShapeId
  at: Point
  zIndex: number
  end?: 'from' | 'to'
}

export interface InsertShapePlan {
  shape: BoardNode
  ops: LocalOp[]
}

/** Create the shape at the drop point and attach one end of the connector to it. */
export function planInsertShapeAtEnd(params: InsertShapeAtEndParams): InsertShapePlan | null {
  const { connector, shapeId, at, zIndex } = params
  const end = params.end ?? 'to'
  if (connector.type !== 'connector') return null
  const shape = createShapeNode(shapeId, 0, 0, zIndex)
  const box = shapeDefaultBox(shapeId, at)
  shape.x = box.x
  shape.y = box.y
  shape.width = box.width
  shape.height = box.height
  const ends = connectorEnds(connector)
  const other = end === 'to' ? ends.from : ends.to
  const port = nearestPortToPoint(shape, other)
  const point = portPointOn(shape, port)
  const prior = JSON.parse(JSON.stringify(connector.data ?? {})) as Record<string, unknown>
  const patch: Record<string, unknown> = {
    [end]: point,
    [`${end}NodeId`]: shape.tempId,
    [`${end}Port`]: port,
    [`${end}PortDir`]: connectorPortDirection(port, shape.rotation ?? 0),
    [`${end}Anchor`]: connectorPortAnchor(port),
  }
  return {
    shape,
    ops: [insertOp(shape), updateDataOp(connector.localId, patch, prior)],
  }
}

export interface SplitConnectorParams {
  connector: BoardNode
  shapeId: ShapeId
  at: Point
  zIndex: number
}

export interface SplitConnectorPlan {
  shape: BoardNode
  second: BoardNode
  ops: LocalOp[]
}

function attachedEndKeys(data: Record<string, unknown>, end: 'from' | 'to'): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const suffix of ['Anchor', 'Port', 'PortDir']) {
    const key = `${end}${suffix}`
    if (Object.prototype.hasOwnProperty.call(data, key)) result[key] = data[key]
  }
  return result
}

/**
 * Split a connector at `at`: the original keeps its start and ends at the new shape (with a
 * second connector continuing from the shape to the original end). Free outer ends stay
 * free; both segments, the new shape and the update of the original are one op batch.
 */
export function planSplitConnector(params: SplitConnectorParams): SplitConnectorPlan | null {
  const { connector, shapeId, at, zIndex } = params
  if (connector.type !== 'connector') return null
  const shape = createShapeNode(shapeId, 0, 0, zIndex)
  const box = shapeDefaultBox(shapeId, at)
  shape.x = box.x
  shape.y = box.y
  shape.width = box.width
  shape.height = box.height
  const ends = connectorEnds(connector)
  const data = (connector.data ?? {}) as Record<string, unknown>
  const portIn = nearestPortToPoint(shape, ends.from)
  let portOut = nearestPortToPoint(shape, ends.to)
  if (portOut === portIn) portOut = oppositeConnectorPort(portIn)
  const pointIn = portPointOn(shape, portIn)
  const pointOut = portPointOn(shape, portOut)
  const rotation = shape.rotation ?? 0
  const lineShape = connectorLineShape(connector)
  const caps = connectorCaps(connector)
  const second = createConnectorNode(pointOut, ends.to, zIndex + 1, { lineShape })
  second.style = {
    ...JSON.parse(JSON.stringify(connector.style ?? {})),
    startCap: 'none',
    endCap: caps.end,
  }
  const toRow = data.toNodeId ?? null
  const secondData: Record<string, unknown> = {
    from: pointOut,
    to: ends.to,
    fromNodeId: shape.tempId,
    toNodeId: toRow,
    fromPort: portOut,
    fromPortDir: connectorPortDirection(portOut, rotation),
    fromAnchor: connectorPortAnchor(portOut),
  }
  if (toRow != null) Object.assign(secondData, attachedEndKeys(data, 'to'))
  second.data = secondData
  const prior = JSON.parse(JSON.stringify(data)) as Record<string, unknown>
  const patch: Record<string, unknown> = {
    to: pointIn,
    toNodeId: shape.tempId,
    toPort: portIn,
    toPortDir: connectorPortDirection(portIn, rotation),
    toAnchor: connectorPortAnchor(portIn),
  }
  return {
    shape,
    second,
    ops: [
      insertOp(shape),
      insertOp(second),
      updateDataOp(connector.localId, patch, prior),
    ],
  }
}

/** Re-exported for callers that want the port type next to the plan helpers. */
export type { ConnectorPort }
