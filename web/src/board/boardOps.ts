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

export type BoardOpType =
  | 'insert'
  | 'remove'
  | 'transform'
  | 'updateText'
  | 'updateStyle'
  | 'updateData'
  | 'reorder'
  | 'group'
  | 'ungroup'
  /** Undo of a remove: inserts complete objects again. Never spans a user action alone. */
  | 'restore'

export interface LocalOp {
  /** Id of this operation; the server echoes it back. */
  opId: string
  type: BoardOpType
  /** The object this operation is about. */
  localId: string
  payload: Record<string, unknown>
  /**
   * The state of the object *before* this op, for the ops that can be undone
   * (PRD F-16). The undo entry is built from it and nothing else is needed to reverse the
   * op. Client-only: it never goes over the wire.
   *
   * - `transform`: the geometry that the op replaces.
   * - `updateText`: the previous text.
   * - `updateStyle` / `updateData`: the delivered keys before they were written.
   * - `reorder`: the previous zIndex.
   * - `group` / `ungroup`: `{"parentId": <previous parent of each member>}`, keyed by
   *   member local id.
   * - `remove`: not kept here (the objects are gone); `restoreOp` carries full nodes.
   */
  prior?: Record<string, unknown>
  /** The undo step this op belongs to (client only). */
  step?: StepRef
}

/** One user action of the undo history; ops of one action share this object. */
export interface StepRef {
  id: number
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

/**
 * The id of a new row, as the client tells the server. It is a large negative number of
 * its own: the temporary ids of the canvas objects are counted from -1, which can collide
 * with rows other boards already stored.
 */
let clientNodeSeq = 0
export function newClientNodeId(): number {
  clientNodeSeq += 1
  return -(1_000_000_000 + Math.floor(Math.random() * 1_000_000) * 1000 + (clientNodeSeq % 1000))
}

export function insertOp(node: BoardNode): LocalOp {
  const payload = nodeToPayload(node) as Record<string, unknown>
  // The row id of a new object is reserved here, once: a restored object is inserted with
  // the row id its (removed) row had, which the server would otherwise turn into a conflict.
  // A node of the canvas has a `localId`; a node of a step payload may not.
  const localId = node.localId ?? String(payload.localId ?? '')
  delete payload.localId
  if (!(Number(payload.id) < 0)) payload.id = newClientNodeId()
  return {
    opId: newOpId(),
    type: 'insert',
    localId,
    payload: { node: payload },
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

/**
 * Brings removed objects back (undo of a `remove`). The nodes are complete, including
 * their `id` (the negative temp id of a new object, or a fresh negative id so the answer
 * can tell which row belongs to which object). It goes over the wire as one or more
 * `insert` ops, so a restored object takes exactly the same path as a new one. A restored
 * group names its members with `data.memberIds`; the insert answers give them server ids
 * and the group operation is sent afterwards.
 */
export interface RestoreEntry {
  node: BoardNode
  parentLocalId: string | null
  /** The key the object has on the canvas; it is also what the insert answer names. */
  localId?: string
  /**
   * The row the object was last inserted under. A restored object gets a new row on every
   * redo, so the entry keeps the latest answer and the opposite direction removes that one.
   */
  serverId?: number | null
}

export function restoreOp(entries: RestoreEntry[]): LocalOp {
  return {
    opId: newOpId(),
    type: 'restore',
    localId: entries[0]?.node.localId ?? '',
    payload: {
      entries: entries.map((entry) => ({
        node: nodeToPayload(entry.node),
        localId: entry.node.localId,
        parentLocalId: entry.parentLocalId,
      })),
    },
  }
}

/** A transform carries only the fields that changed (PRD §6.4 attribute level merge). */
export function transformOp(
  localId: string,
  patch: Partial<Pick<BoardNode, 'x' | 'y' | 'width' | 'height' | 'rotation'>>,
  prior?: Record<string, unknown>,
): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'transform', localId, payload: { ...patch } }
  if (prior) op.prior = { ...prior }
  return op
}

/** `before`, when given, is the text the op replaces; it is what undo writes back. */
export function updateTextOp(localId: string, text: string, before?: string): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'updateText', localId, payload: { text } }
  if (before != null) op.prior = { text: before }
  return op
}

/** `prior`, when given, holds the values of the delivered style keys before the change. */
export function updateStyleOp(localId: string, style: Record<string, unknown>, prior?: Record<string, unknown>): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'updateStyle', localId, payload: { style: { ...style } } }
  if (prior) op.prior = { style: { ...prior } }
  return op
}

/**
 * Type-private data (the endpoints of a connection line, the member list of a group). An
 * `updateData` merges the delivered keys into the stored `data` JSON, exactly like
 * `updateStyle` merges into `style`.
 */
export function updateDataOp(localId: string, data: Record<string, unknown>, prior?: Record<string, unknown>): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'updateData', localId, payload: { data: { ...data } } }
  if (prior) op.prior = { data: { ...prior } }
  return op
}

export function reorderOp(localId: string, zIndex: number, before?: number): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'reorder', localId, payload: { zIndex } }
  if (before != null) op.prior = { zIndex: before }
  return op
}

/**
 * Attaches objects to a group (PRD F-10). `localId` is the group, so the operation can be
 * sent once the group row exists; the members are named by their client ids and resolved to
 * server ids when the batch is turned into wire ops.
 */
export function groupOp(groupLocalId: string, memberLocalIds: string[], parentId?: number, prior?: Record<string, unknown>): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'group', localId: groupLocalId, payload: { memberIds: [...memberLocalIds] } }
  if (parentId != null) op.payload.parentId = parentId
  if (prior) op.prior = prior
  return op
}

/** Detaches the members of a group. */
export function ungroupOp(groupLocalId: string, memberLocalIds: string[], parentId?: number, prior?: Record<string, unknown>): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'ungroup', localId: groupLocalId, payload: { memberIds: [...memberLocalIds] } }
  if (parentId != null) op.payload.parentId = parentId
  if (prior) op.prior = prior
  return op
}

/**
 * Merges two ops about the same object. Only the operations that address a single object
 * can be merged; an insert has to stay on its own because it creates the server id.
 */
export function mergeOps(previous: LocalOp, next: LocalOp): LocalOp {
  if (previous.type !== next.type) return next
  if (previous.localId !== next.localId) return next
  if (next.type === 'insert' || next.type === 'group' || next.type === 'ungroup' || next.type === 'restore') return next
  if (next.type === 'remove') {
    const ids = new Set([
      ...(previous.payload.nodeIds as string[] | undefined ?? []),
      ...(next.payload.nodeIds as string[] | undefined ?? []),
    ])
    return { ...next, payload: { nodeIds: [...ids] } }
  }
  // The `prior` of the first op is the state before the whole merged change: merging two
  // transforms of one drag keeps the start of the drag as the value undo restores.
  const merged: LocalOp = { ...next, payload: { ...previous.payload, ...next.payload } }
  if (previous.prior) merged.prior = previous.prior
  else delete merged.prior
  return merged
}

/**
 * Turns local ops into the ops the server understands. An op whose object has no server id
 * yet cannot be sent: the server would not find the row. The caller keeps it pending until
 * the matching insert has been answered.
 */
export function toWireOps(
  ops: LocalOp[],
  serverIdOf: (localId: string) => number | null,
  // The insert answers of the batch take effect on the canvas before its other ops: a
  // `remove` row an insert brings back is the row of the removed copy, or, for a redo,
  // the new row the canvas already knows. Objects the canvas knows by a local id only.
  plannedNodeIds?: (op: LocalOp) => number | string | null,
): WireOp[] {
  const wire: WireOp[] = []
  for (const op of ops) {
    if (op.type === 'insert') {
      const node = op.payload.node as Record<string, unknown> | undefined
      if (plannedNodeIds) {
        const planned = plannedNodeIds(op)
        if (planned != null) node!.id = planned
      }
      const tempId = Number(node?.id)
      const payload: Record<string, unknown> = { node: op.payload.node }
      // The answer pairs the new row with the negative id the client sent, so it is repeated
      // here even if the object was already changed after the insert was queued.
      if (Number.isFinite(tempId) && tempId < 0) payload.clientNodeId = tempId
      wire.push({ opId: op.opId, type: 'insert', payload })
      continue
    }
    const serverId = serverIdOf(op.localId)
    if (op.type === 'restore') {
      // The step's objects are new rows. Its next op names one of them by the entry's id
      // (`restoreLocalId`), so the client id the insert carries is planned for it as well.
      const entries = op.payload.entries as { localId?: string; node: Record<string, unknown> }[] | undefined ?? []
      // The object an undo brings back has no id of its own: it is planned like an insert.
      const planned = plannedNodeIds?.(op) ?? newClientNodeId()
      const restored: LocalOp = {
        ...op,
        payload: {
          ...op.payload,
          entries: entries.map((entry) => {
            const node = { ...entry.node }
            // Every restored object is a new row: the id it had (a removed row, or the
            // client id of an earlier insert) is never forwarded as the row's id.
            if (planned != null) node.id = planned
            return { ...entry, node, localId: entry.localId ?? op.localId }
          }),
        },
      }
      for (const wireOp of restoreWireOps(restored, serverIdOf)) wire.push(wireOp)
      continue
    }
    // A remove may name the rows of its objects directly (the objects are gone from the
    // canvas); it needs no row for a local id of its own.
    if (serverId == null && op.type !== 'group' && op.type !== 'ungroup' && op.type !== 'remove') continue
    if (op.type === 'remove') {
      // A remove normally names local ids; an inverse built from row ids (`inverseStep`)
      // names the rows themselves.
      // A local id (`n1-…`) or a temp id (`-n`) resolves through the store; a row id is
      // used as is. An object of the batch whose row is not known yet is named by the
      // negative id its insert carries (`plannedNodeIds`).
      const ids = (op.payload.nodeIds as (string | number)[] | undefined ?? []).flatMap((id) => {
        const numeric = typeof id === 'number' && Number.isFinite(id)
        const temp = numeric && id < 0
        const row = numeric && id > 0 ? id : serverIdOf(String(id))
        if (row != null && row > 0) return [row]
        if (temp) return [plannedNodeIds ? plannedNodeIds(op) : null].filter((v): v is number | string => v != null)
        return []
      })
      if (!ids.length) continue
      wire.push({ opId: op.opId, type: 'remove', payload: { nodeIds: ids.filter((id): id is number => typeof id === 'number') } })
      continue
    }
    if (op.type === 'group') {
      const groupId = serverIdOf(op.localId)
      // A group made on the canvas has no row until the insert in front of it (the same
      // batch) is answered; the server names that row by the negative client id.
      // A group op sent again (a redo) has lost the `node` the paste put in its payload,
      // but the prior of the op keeps the client id of the group row.
      const groupTempId = Number((op.payload.node as Record<string, unknown> | undefined)?.id
        ?? (op.prior as { tempId?: unknown } | undefined)?.tempId)
      // The row an undone ungroup names may still be on its way to the server: the id the
      // insert in front of this op carries (a row that is gone is no row of this batch).
      const plannedParent = Number.isFinite(groupTempId) && groupTempId < 0 ? groupTempId
        : plannedNodeIds && op.payload.node ? Number(plannedNodeIds(op)) : NaN
      const parentId = groupId ?? (plannedParent < 0 ? plannedParent : groupTempId < 0 ? groupTempId : null)
      const memberIds = op.payload.memberIds as string[] | undefined ?? []
      const members = memberIds
        .map((localId) => serverIdOf(localId))
        .filter((id): id is number => id != null)
      if (parentId == null || members.length !== memberIds.length) continue
      wire.push({ opId: op.opId, type: 'group', payload: { parentId, memberIds: members } })
      continue
    }
    if (op.type === 'ungroup') {
      const members = (op.payload.memberIds as string[] | undefined ?? [])
        .map((localId) => serverIdOf(localId))
        .filter((id): id is number => id != null)
      if (!members.length) continue
      // The server removes the row of the group with the ungroup (PRD AC-16), so the op names
      // it: by the row when the group is stored, otherwise by the client id its insert sent.
      const groupRow = serverIdOf(String(op.prior?.groupId ?? op.localId)) ?? (serverId ?? null)
      const payload: Record<string, unknown> = { parentId: null, memberIds: members }
      if (groupRow != null) payload.groupId = groupRow
      wire.push({ opId: op.opId, type: 'ungroup', payload })
      continue
    }
    wire.push({ opId: op.opId, type: op.type, nodeId: serverId ?? undefined, payload: op.payload })
  }
  return wire
}

/**
 * The `insert` ops that bring back the objects of a restore op. The parent of an object is
 * the server id of its group when the group is stored; for a group that is restored in the
 * same action the members are attached afterwards by `groupOp` (the group has no row yet).
 */
export function restoreWireOps(op: LocalOp, serverIdOf: (localId: string) => number | null): WireOp[] {
  const entries = (op.payload.entries as { node: Record<string, unknown>; parentLocalId: string | null; localId?: string }[] | undefined) ?? []
  const result: WireOp[] = []
  const used = new Set<number>()
  for (const entry of entries) {
    const node = { ...entry.node }
    const parentId = entry.parentLocalId == null ? null : serverIdOf(entry.parentLocalId)
    if (entry.parentLocalId != null && parentId == null) {
      // The group of this object is restored by the same action and has no row yet: the
      // object is created at the root (the group carries its member list) and attached
      // when the group exists.
      node.parentId = null
    } else {
      node.parentId = parentId
    }
    // Every restored object is a new row: the id of the object as it was stored is the id
    // of a row that no longer exists and must not be sent as the new row's id.
    node.id = freshClientNodeId(node.id)
    const tempId = Number(node.id)
    // Two objects that shared a negative id before (a group and its members are inserted
    // with different ones, so this is only the same object twice) keep the first id.
    let clientNodeId = Number.isFinite(tempId) && tempId < 0 ? tempId : null
    while (clientNodeId != null && used.has(clientNodeId)) clientNodeId -= 1
    if (clientNodeId != null) {
      used.add(clientNodeId)
      node.id = clientNodeId
    }
    // The object is drawn again under a new row. The key it has on the canvas is a hint for
    // the answer only and is not part of the stored object.
    delete (node as Record<string, unknown>).localId
    const payload: Record<string, unknown> = { node }
    // The local id the restored object has on the canvas, so the answer of this insert can
    // be written back to the restore entry that forward another undo names.
    if (typeof entry.localId === 'string') payload.restoreLocalId = entry.localId
    if (clientNodeId != null) payload.clientNodeId = clientNodeId
    result.push({ opId: `${op.opId}-${result.length}`, type: 'insert', payload })
  }
  return result
}

/** A negative client id a restored object is inserted with. */
function freshClientNodeId(id: unknown): number {
  const value = Number(id)
  return Number.isFinite(value) && value < 0 ? value : -Math.floor(Math.random() * 1e9) - 1
}

/**
 * Applies a local op to the canvas objects. The UI already applied the change optimistically;
 * this is used to replay pending ops after the board was reloaded.
 */
export function applyLocalOp(
  nodes: Map<string, BoardNode>,
  op: LocalOp,
  nextZIndex: () => number,
  stored?: ReadonlyMap<string, BoardNode>,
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
    case 'restore': {
      // Only a replay (redo of a remove) reaches this: a forwarded restore is inserted
      // before it is applied, by `restoreWireOps`.
      for (const entry of (op.payload.entries as RestoreEntry[] | undefined) ?? []) {
        const node = stored?.get(entry.localId ?? entry.node.localId) ?? entry.node
        if (node) nodes.set(node.localId, { ...node, data: { ...node.data }, style: { ...node.style } })
      }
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
    case 'group':
    case 'ungroup': {
      const group = nodes.get(op.localId)
      for (const memberId of (op.payload.memberIds as string[] | undefined ?? [])) {
        const member = nodes.get(memberId)
        if (!member) continue
        // A group that the server has not answered for yet is named by its negative temp id;
        // when the insert answer arrives, `attachMembers` replaces it with the server id.
        // A group's own insert is answered before this op is sent: the group can already
        // carry its row. Until then (a reload replay) the negative temp id names it.
        if (op.type === 'group') member.parentId = group?.serverId ?? (group?.tempId != null ? -group.tempId : null) ?? op.payload.parentId as number
        else member.parentId = null
      }
      break
    }
  }
  void nextZIndex
}

export function nodeFromPayload(localId: string, payload: Record<string, unknown>): BoardNode {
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
    parentId: payload.parentId == null ? null : Number(payload.parentId),
  }
}
