/**
 * Canvas operations (PRD §6.2).
 *
 * The canvas is synchronised with an object-level operation log: every change to an object
 * becomes one op, ops are batched and sent to the server, and the server sequences them and
 * writes them to the database before it answers.
 *
 * Two shapes of the same op live here:
 *
 * - a *local* op, which the UI creates. It refers to objects by their client-side `localId`,
 *   because an object that was just created does not have a server id yet.
 * - a *wire* op, which is what the server understands. It refers to objects by their
 *   `board_nodes.id`.
 */

import { nodeToPayload, type BoardNode } from './boardModel'

export type BoardOpType = 'insert' | 'remove' | 'transform' | 'updateText' | 'updateStyle' | 'reorder'

export interface LocalOp {
  /** Id of this operation; the server echoes it back. */
  opId: string
  type: BoardOpType
  /** The object this operation is about. */
  localId: string
  payload: Record<string, unknown>
}

export interface WireOp {
  opId: string
  type: BoardOpType
  nodeId?: number
  payload: Record<string, unknown>
}

let opSeq = 0

export function newOpId(): string {
  opSeq += 1
  return `op${opSeq}-${Math.random().toString(36).slice(2, 8)}`
}

export function insertOp(node: BoardNode): LocalOp {
  return {
    opId: newOpId(),
    type: 'insert',
    localId: node.localId,
    payload: { node: nodeToPayload(node) },
  }
}

export function removeOp(localIds: string[]): LocalOp {
  return {
    opId: newOpId(),
    type: 'remove',
    localId: localIds[0] ?? '',
    payload: { nodeIds: [...localIds] },
  }
}

/** A transform carries only the fields that changed (PRD §6.4 attribute level merge). */
export function transformOp(
  localId: string,
  patch: Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation'>>,
): LocalOp {
  return { opId: newOpId(), type: 'transform', localId, payload: { ...patch } }
}

export function updateTextOp(localId: string, text: string): LocalOp {
  return { opId: newOpId(), type: 'updateText', localId, payload: { text } }
}

export function updateStyleOp(localId: string, style: Record<string, unknown>): LocalOp {
  return { opId: newOpId(), type: 'updateStyle', localId, payload: { style: { ...style } } }
}

export function reorderOp(localId: string, zIndex: number): LocalOp {
  return { opId: newOpId(), type: 'reorder', localId, payload: { zIndex } }
}

/**
 * Merges two ops about the same object. Only the operations that address a single object
 * can be merged; an insert has to stay on its own because it creates the server id.
 */
export function mergeOps(previous: LocalOp, next: LocalOp): LocalOp {
  if (previous.type !== next.type) return next
  if (previous.localId !== next.localId) return next
  if (next.type === 'insert') return next
  if (next.type === 'remove') {
    const ids = new Set([
      ...(previous.payload.nodeIds as string[] | undefined ?? []),
      ...(next.payload.nodeIds as string[] | undefined ?? []),
    ])
    return { ...next, payload: { nodeIds: [...ids] } }
  }
  return { ...next, payload: { ...previous.payload, ...next.payload } }
}

/**
 * Turns local ops into the ops the server understands. An op whose object has no server id
 * yet cannot be sent: the server would not find the row. The caller keeps it pending until
 * the matching insert has been answered.
 */
export function toWireOps(ops: LocalOp[], serverIdOf: (localId: string) => number | null): WireOp[] {
  const wire: WireOp[] = []
  for (const op of ops) {
    if (op.type === 'insert') {
      wire.push({ opId: op.opId, type: 'insert', payload: { node: op.payload.node } })
      continue
    }
    const serverId = serverIdOf(op.localId)
    if (serverId == null) continue
    if (op.type === 'remove') {
      const ids = (op.payload.nodeIds as string[] | undefined ?? [])
        .map((localId) => serverIdOf(localId))
        .filter((id): id is number => id != null)
      if (!ids.length) continue
      wire.push({ opId: op.opId, type: 'remove', payload: { nodeIds: ids } })
      continue
    }
    wire.push({ opId: op.opId, type: op.type, nodeId: serverId, payload: op.payload })
  }
  return wire
}

/**
 * Applies a local op to the canvas objects. The UI already applied the change optimistically;
 * this is used to replay pending ops after the board was reloaded.
 */
export function applyLocalOp(
  nodes: Map<string, BoardNode>,
  op: LocalOp,
  nextZIndex: () => number,
): void {
  switch (op.type) {
    case 'insert': {
      const payload = op.payload.node as Record<string, unknown> | undefined
      if (!payload) break
      const node = nodeFromPayload(op.localId, payload)
      nodes.set(node.localId, node)
      break
    }
    case 'remove': {
      const ids = (op.payload.nodeIds as string[] | undefined ?? [])
      for (const localId of ids) nodes.delete(localId)
      break
    }
    case 'transform': {
      const node = nodes.get(op.localId)
      if (!node) break
      const patch = op.payload as Partial<BoardNode>
      if (patch.x != null) node.x = patch.x
      if (patch.y != null) node.y = patch.y
      if (patch.width != null) node.width = patch.width
      if (patch.height != null) node.height = patch.height
      if (patch.rotation != null) node.rotation = patch.rotation
      break
    }
    case 'updateText': {
      const node = nodes.get(op.localId)
      if (!node) break
      node.text = String(op.payload.text ?? '')
      break
    }
    case 'updateStyle': {
      const node = nodes.get(op.localId)
      if (!node) break
      node.style = { ...node.style, ...(op.payload.style as BoardNode['style'] ?? {}) }
      break
    }
    case 'reorder': {
      const node = nodes.get(op.localId)
      if (!node) break
      node.zIndex = Number(op.payload.zIndex ?? node.zIndex)
      break
    }
  }
  void nextZIndex
}

function nodeFromPayload(localId: string, payload: Record<string, unknown>): BoardNode {
  return {
    localId,
    serverId: null,
    tempId: typeof payload.id === 'number' ? payload.id : null,
    type: (payload.type as BoardNode['type']) || 'shape',
    subtype: String(payload.subtype ?? ''),
    x: Number(payload.x ?? 0),
    y: Number(payload.y ?? 0),
    width: Number(payload.width ?? 0),
    height: Number(payload.height ?? 0),
    rotation: Number(payload.rotation ?? 0),
    zIndex: Number(payload.zIndex ?? 0),
    text: String(payload.text ?? ''),
    style: { ...(payload.style as BoardNode['style'] ?? {}) },
    data: { ...(payload.data as Record<string, unknown> ?? {}) },
  }
}
