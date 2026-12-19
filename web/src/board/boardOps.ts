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
  | 'updateSubtype'
  | 'updateData'
  | 'reorder'
  | 'group'
  | 'ungroup'
  /** Attaches / detaches objects to a section or group (PRD board-section-and-view F-9). */
  | 'reparent'
  /** Undo of a remove: inserts complete objects again. Never spans a user action alone. */
  | 'restore'
  /** Undo of an insert (AC-23): the row stays on the server, hidden, until a redo. */
  | 'undoRemove'
  /** Redo of an insert (AC-23): brings the hidden row back under its own id. */
  | 'tryRestore'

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
   * - `updateStyle`: the delivered keys before they were written.
   * - `updateData`: the whole `data` of the object before the change (a snapshot, so the
   *   undo knows which keys the change added).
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
  // A new object may come with the client id its other ops name (a paste's group link and
  // line ends, on its `tempId`): the insert keeps it, so the batch has one id for it.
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
 * The undo of an insert (AC-23): the objects leave the canvas and the server keeps their rows
 * for the redo under the nonce the answer carries.
 */
export function undoRemoveOp(localIds: string[]): LocalOp {
  return {
    opId: newOpId(),
    type: 'undoRemove',
    localId: localIds[0] ?? '',
    payload: { nodeIds: [...localIds] },
  }
}

/**
 * The redo of an insert (AC-23): the row of the undo comes back with the object as it was. The
 * object is a complete canvas object (`nodeId` is its row), so the row keeps its identity.
 */
export function redoInsertOp(nodeId: number, nonce: string, node: BoardNode): LocalOp {
  const payload = nodeToPayload(node)
  delete payload.id
  return {
    opId: newOpId(),
    type: 'tryRestore',
    localId: node.localId,
    payload: { nodeId, nonce, node: payload },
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

/** Replaces the shape subtype of an object (PRD F-23「更改图形」); `before` is the old one. */
export function updateSubtypeOp(localId: string, subtype: string, before?: string): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'updateSubtype', localId, payload: { subtype } }
  if (before != null) op.prior = { subtype: before }
  return op
}

/**
 * Type-private data (the endpoints of a connection line, the member list of a group). An
 * `updateData` merges the delivered keys into the stored `data` JSON, exactly like
 * `updateStyle` merges into `style`. The keys named in `remove` are taken away from the
 * stored data: a merge cannot do that, and the undo of a change that added a key (the
 * `ends` of a drawn line) has to.
 */
export function updateDataOp(
  localId: string,
  data: Record<string, unknown>,
  prior?: Record<string, unknown>,
  options?: { remove?: string[] },
): LocalOp {
  const op: LocalOp = { opId: newOpId(), type: 'updateData', localId, payload: { data: { ...data } } }
  // `remove` takes the named keys away from the stored data, so a key the change added
  // (the `ends` of a drawn line) is gone again when the change is undone. A merge cannot
  // take a key away.
  if (options?.remove?.length) op.payload.remove = [...options.remove]
  if (prior) op.prior = { data: { ...prior } }
  return op
}

/**
 * The data an `updateData` is undone with. `prior` is the whole data of the object before
 * the change: a key it holds goes back to the value it had, a key it does not hold was added
 * by the change and is taken away again (a merge cannot take a key away).
 */
export function inverseDataPatch(
  applied: Record<string, unknown> | undefined,
  prior: Record<string, unknown> | undefined,
): { data: Record<string, unknown>; remove: string[] } {
  const data: Record<string, unknown> = {}
  const remove: string[] = []
  if (prior) {
    for (const key of Object.keys(applied ?? {})) {
      if (key in prior) data[key] = prior[key]
      else remove.push(key)
    }
  }
  return { data, remove }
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

/**
 * Moves objects under a container (a section / group) or to the top level (`parent`: null).
 * The frontend names the parent by its local id (`parentLocalId`); `toWireOps` turns that
 * into the row or the client id of an insert in the same batch. `prior.parents` keeps each
 * member's previous parent link for a one-step undo.
 */
export function reparentOp(
  parentLocalId: string | null,
  memberLocalIds: string[],
  parentId: number | null = null,
  prior?: Record<string, unknown>,
): LocalOp {
  const op: LocalOp = {
    opId: newOpId(),
    type: 'reparent',
    localId: parentLocalId ?? '',
    payload: { memberIds: [...memberLocalIds], parentId, parentLocalId },
  }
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
  if (next.type === 'undoRemove' || next.type === 'group' || next.type === 'ungroup' || next.type === 'restore' || next.type === 'reparent') return next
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
/**
 * Names the group of an insert on the wire: a group inserted by this batch by the client id
 * of that insert, a stored group by its row. Answers true when the group has no row yet and
 * no insert of the batch brings it (a member waits for the group's insert, never an orphan).
 * The node is changed in place only when the batch can name its parent.
 */
function awaitStoredParent(
  node: Record<string, unknown> | undefined,
  plannedInserts: Map<string, LocalOp>,
  serverIdOf: (localId: string) => number | null,
): boolean {
  if (!node || node.parentId == null) return false
  const parentId = Number(node.parentId)
  if (!Number.isFinite(parentId)) return false
  // The id `serverIdOf` answers for a client id (`-3` for the row `3`); a paste's member
  // already hangs under the client id of the group's insert in its own payload.
  const byClient = serverIdOf(String(parentId))
  const inserted = [...plannedInserts.values()].find((insert) => {
    const id = Number((insert.payload.node as { id?: unknown } | undefined)?.id)
    return id === parentId || (parentId < 0 && id === -parentId)
  })
  const groupId = inserted
    ? Number((inserted.payload.node as { id?: unknown } | undefined)?.id)
    : byClient ?? (parentId > 0 ? parentId : null)
  if (groupId == null || !Number.isFinite(groupId)) return parentId < 0
  node.parentId = groupId
  return false
}

export function toWireOps(
  ops: LocalOp[],
  serverIdOf: (localId: string) => number | null,
  // The insert answers of the batch take effect on the canvas before its other ops: a
  // `remove` row an insert brings back is the row of the removed copy, or, for a redo,
  // the new row the canvas already knows. Objects the canvas knows by a local id only.
  plannedNodeIds?: (op: LocalOp) => number | string | null,
  /**
   * The id an op of this batch names its object by until the insert is answered (a pasted
   * group and its members, the line ends): the client id of the insert of that local id.
   */
  clientIdOf?: (localId: string) => number | null,
  /**
   * The row an object of the canvas already has for the client id its insert carried (the
   * store answers the temp id `-row`): data a later op changes names the row then, because
   * the server resolves a negative data value only inside the batch that inserted it.
   */
  rowOfClientId?: (clientId: number) => number | null,
): WireOp[] {
  const wire: WireOp[] = []
  const restoredClientIds = new Map<string, number>()
  const plannedInserts = new Map<string, LocalOp>()
  for (const op of ops) if (op.type === 'insert') plannedInserts.set(op.localId, op)
  const planned = (op: LocalOp | undefined): number | null => {
    const raw = op ? plannedNodeIds?.(op) : null
    const id = typeof raw === 'number' ? raw : raw == null ? null : Number(raw)
    return id != null && Number.isFinite(id) ? id : null
  }
  // The client id of the insert of `localId` in this batch (the server resolves it to the row
  // of that insert, `BoardCollabService.rowOf`), or the planned id the caller knows.
  const clientRowOf = (localId: string): number | null => {
    if (localId === '') return null
    const insert = plannedInserts.get(localId)
    const insertId = planned(insert)
    const given = clientIdOf ? clientIdOf(localId) : null
    const id = insertId != null ? insertId : given
    return id != null && id < 0 ? id : null
  }
  const batchIds = (): number[] => [...plannedInserts.values()].map((insert) => planned(insert) ?? 0)
  /** A data value of a later op: a client id of this batch stays, a stored one names its row. */
  const dataValue = (value: unknown): unknown => {
    if (typeof value !== 'number' || value >= 0) return value
    if (batchIds().includes(value)) return value
    return rowOfClientId?.(value) ?? value
  }
  for (const op of ops) {
    if (op.type === 'insert') {
      const node = op.payload.node as Record<string, unknown> | undefined
      if (plannedNodeIds) {
        const planned = plannedNodeIds(op)
        if (planned != null) node!.id = planned
      }
      const parentStored = awaitStoredParent(node, plannedInserts, serverIdOf)
      if (parentStored) continue
      // A line inserted in a later batch than the object its end was drawn from names that
      // object by the client id of the earlier insert: the row its answer stored resolves
      // the id here (`rowOfClientId`). An end naming an insert of this same batch keeps its
      // negative client id (the server resolves it inside the batch).
      let wireNode = node
      const rawData = node?.data as Record<string, unknown> | undefined
      if (rawData && typeof rawData === 'object') {
        let changed = false
        const data: Record<string, unknown> = { ...rawData }
        for (const key of ['fromNodeId', 'toNodeId'] as const) {
          const value = data[key]
          if (typeof value !== 'number' || value >= 0) continue
          const resolved = dataValue(value)
          if (resolved !== value) {
            data[key] = resolved
            changed = true
          }
        }
        if (changed) wireNode = { ...(node as Record<string, unknown>), data }
      }
      const tempId = Number(wireNode?.id)
      const payload: Record<string, unknown> = { node: wireNode }
      // The answer pairs the new row with the negative id the client sent, so it is repeated
      // here even if the object was already changed after the insert was queued.
      if (Number.isFinite(tempId) && tempId < 0) payload.clientNodeId = tempId
      wire.push({ opId: op.opId, type: 'insert', payload })
      continue
    }
    const row = serverIdOf(op.localId)
    // The paste draws its objects before the answer; their insert is in front of them in the
    // batch, and the server names their row by the client id the insert carries. The op on
    // the wire names that client id until the row is known (PRD F-22).
    // A row known from the canvas (the paste draws its objects with the planned client id as
    // their temp id) names the client id of the insert in this batch, not a row that is gone.
    // The id has to be a number: Node's type stripping turns a multi-line arrow into a string.
    const clientId = planned(op)
    const serverId = row != null && row > 0 ? row : clientId != null && clientId < 0 ? clientId : row
    if (op.type === 'undoRemove') {
      // The undo names the rows of its objects: they were stored when the undo was made
      // (`prior.rows`), or are the rows of this batch (`inverse.rowsOf`).
      const rows = (op.prior?.rows as number[] | undefined ?? op.payload.rows as number[] | undefined ?? [])
      const ids = rows.filter((id) => Number.isFinite(id) && id > 0)
      if (!ids.length) continue
      wire.push({ opId: op.opId, type: 'undoRemove', payload: { nodeIds: ids } })
      continue
    }
    if (op.type === 'tryRestore') {
      // The redo names the row the undo kept and the nonce that holds it (AC-23).
      const nodeId = Number(op.payload.nodeId)
      const nonce = String(op.payload.nonce ?? '')
      if (!(nodeId > 0) || !nonce) continue
      wire.push({ opId: op.opId, type: 'tryRestore', nodeId, payload: { nodeId, nonce, node: op.payload.node } })
      continue
    }
    if (op.type === 'restore') {
      // The step's objects are new rows. Its next op names one of them by the entry's id
      // (`restoreLocalId`), so the client id the insert carries is planned for it as well.
      const entries = op.payload.entries as { localId?: string; node: Record<string, unknown> }[] | undefined ?? []
      // The object an undo brings back has no id of its own: it is planned like an insert.
      const planned = plannedNodeIds?.(op) ?? newClientNodeId()
      let nextId = Number(planned)
      if (!Number.isFinite(nextId)) nextId = newClientNodeId()
      const restored: LocalOp = {
        ...op,
        payload: {
          ...op.payload,
          entries: entries.map((entry) => {
            const node = { ...entry.node }
            // Every restored object is a new row: the id it had (a removed row, or the
            // client id of an earlier insert) is never forwarded as the row's id.
            const own = Number(node.id)
            const id = Number.isFinite(own) && own < 0 ? own : nextId--
            node.id = id
            const localId = entry.localId ?? op.localId
            restoredClientIds.set(localId, id)
            return { ...entry, node, localId }
          }),
        },
      }
      for (const wireOp of restoreWireOps(restored, serverIdOf)) wire.push(wireOp)
      continue
    }
    // The objects of a paste are drawn before the answer: an op on one of them names the
    // client id of its insert in this batch (PRD F-22). A copy on the canvas also remembers
    // that client id as its temp id, which `clientIdOf` answers when the insert is not in
    // this batch.
    if (op.type !== 'group' && op.type !== 'ungroup' && op.type !== 'remove') {
      const copyRow = clientRowOf(op.localId)
      if (serverId == null && copyRow != null) {
        wire.push({ opId: op.opId, type: op.type, nodeId: copyRow, payload: op.payload })
        continue
      }
    }
    // A remove may name the rows of its objects directly (the objects are gone from the
    // canvas); it needs no row for a local id of its own.
    if (serverId == null && op.type !== 'group' && op.type !== 'ungroup' && op.type !== 'remove' && op.type !== 'reparent') continue
    if (op.type === 'remove') {
      // A remove normally names local ids; an inverse built from row ids (`inverseStep`)
      // names the rows themselves.
      // A local id (`n1-…`) or a temp id (`-n`) resolves through the store; a row id is
      // used as is. An object of the batch whose row is not known yet is named by the
      // negative id its insert carries (`plannedNodeIds`).
      const ids = (op.payload.nodeIds as (string | number)[] | undefined ?? []).flatMap((id) => {
        const numeric = typeof id === 'number' && Number.isFinite(id)
        const temp = numeric && id < 0
        // A row the undo of a new object kept (`srv<row>`) is a row the document names, not
        // an object of the canvas: the remove clears it by that row (AC-23).
        const key = String(id)
        const keptRow = /^srv(\d+)$/.exec(key)
        // The row the store kept for the op (`prior.rows`, the row of its undo) wins over a
        // canvas key that no longer names an object (AC-23). A `srv<row>` key that still
        // names a drawn object resolves through the store first: after a cut and undo the
        // object keeps its old key but has been inserted as a new row (so the old row in the
        // key is stale).
        const keptRows = op.prior?.rows as number[] | undefined ?? []
        const resolved = numeric ? null : serverIdOf(key)
        const row = numeric && id > 0 ? id
          : resolved != null ? resolved
            : keptRow ? Number(keptRow[1])
              : keptRows[0]
        if (row != null && row > 0) return [row]
        if (temp) return [plannedNodeIds ? plannedNodeIds(op) : null].filter((v): v is number | string => v != null)
        return []
      })
      if (!ids.length) continue
      const rowIds = [...new Set(ids.filter((id): id is number => typeof id === 'number'))]
      wire.push({ opId: op.opId, type: 'remove', payload: { nodeIds: rowIds } })
      continue
    }
    if (op.type === 'reparent') {
      const memberIds = op.payload.memberIds as string[] | undefined ?? []
      const parentLocalId = op.payload.parentLocalId as string | null | undefined
      let parentId: number | null = null
      if (parentLocalId != null && parentLocalId !== '') {
        const copyRow = clientRowOf(parentLocalId)
        const restored = restoredClientIds.get(parentLocalId)
        const resolved = copyRow ?? restored ?? serverIdOf(parentLocalId)
        if (resolved == null) continue
        parentId = resolved
      } else if (typeof op.payload.parentId === 'number') {
        parentId = op.payload.parentId as number
      }
      const members = memberIds.map((localId) => {
        const copyRow = clientRowOf(localId)
        if (copyRow != null) return copyRow
        const restored = restoredClientIds.get(localId)
        if (restored != null) return restored
        const waiting = clientIdOf ? clientIdOf(localId) : null
        if (waiting != null && waiting < 0) return waiting
        return serverIdOf(localId)
      }).filter((id): id is number => id != null)
      if (members.length !== memberIds.length) continue
      wire.push({ opId: op.opId, type: 'reparent', payload: { parentId, memberIds: members } })
      continue
    }
    if (op.type === 'group') {
      const memberIds = op.payload.memberIds as string[] | undefined ?? []
      const groupId = serverIdOf(op.localId)
      // A group made on the canvas has no row until the insert in front of it (the same
      // batch) is answered; the server names that row by the negative client id.
      // A group op sent again (a redo) has lost the `node` the paste put in its payload,
      // but the prior of the op keeps the client id of the group row.
      const groupTempId = Number((op.payload.node as Record<string, unknown> | undefined)?.id
        ?? (op.prior as { tempId?: unknown } | undefined)?.tempId)
      // The row an undone ungroup names may still be on its way to the server: the id the
      // insert in front of this op carries (a row that is gone is no row of this batch).
      // A group without a row yet is named by the client id its insert carries, as the
      // insert's own planner (`plannedNodeIds`) answers it; a stored row keeps its row. The
      // group's insert is in front of the members it brings (the paste), so its client id is
      // enough even when the insert itself was not sent in this batch.
      // The client id the insert of the group carries (a paste's `node.id`, a group of the
      // queue's planned id in `plannedNodeIds`): the server resolves it inside this batch.
      const ownPlanned = planned(op)
      const groupLink = clientRowOf(op.localId)
      let parentId: number | null = null
      if (groupLink != null) parentId = groupLink
      else if (ownPlanned != null && ownPlanned < 0) parentId = ownPlanned
      else if (groupId != null) parentId = groupId
      else if (Number.isFinite(groupTempId) && groupTempId < 0) parentId = groupTempId
      // A member of this batch is named by the client id its insert carries (a paste), or by
      // the client id its own insert is waiting with (`op.prior.clientRow`); the server
      // resolves it to the row inside the batch. A stored member names its row.
      const members = memberIds.map((localId) => {
        const copyRow = clientRowOf(localId)
        if (copyRow != null) return copyRow
        // A member whose insert is not in this batch but waits in the queue: the caller
        // knows the id its insert will carry (`clientIdOf`, `plannedNodeIds`).
        const waiting = clientIdOf ? clientIdOf(localId) : null
        if (waiting != null && waiting < 0) return waiting
        const plannedRow = plannedInserts.get(localId)
        const plannedId = planned(plannedRow)
        if (plannedId != null && plannedId < 0) return plannedId
        return serverIdOf(localId)
      }).filter((id): id is number => id != null)
      // A member without a row yet means this group waits: the server names the rows only
      // of inserts it has already applied.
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
    // An update names its object's row and its ends by rows: a client id of an insert of an
    // earlier batch has no meaning to the server (the first batch has written the values).
    const payload = op.type === 'updateData' && op.payload.data
      ? {
        ...op.payload,
        data: Object.fromEntries(Object.entries(op.payload.data as Record<string, unknown>)
          .map(([key, value]) => [key, key === 'fromNodeId' || key === 'toNodeId' ? dataValue(value) : value])),
      }
      : op.payload
    wire.push({ opId: op.opId, type: op.type, nodeId: serverId ?? undefined, payload })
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
    // A parent restored by the same action is named by the negative client id of its insert
    // (resolved inside the batch); a stored parent by its row. A section and its descendants
    // restore with their parent chain intact even if the old row of the section is still
    // remembered in `serverIds`.
    const parentEntry = entry.parentLocalId == null ? null
      : entries.find((other) => (other.localId ?? op.localId) === entry.parentLocalId)
    let parentId: number | null = null
    if (parentEntry) {
      const client = Number(parentEntry.node?.id)
      parentId = Number.isFinite(client) && client < 0 ? client : null
    } else if (entry.parentLocalId != null) {
      parentId = serverIdOf(entry.parentLocalId)
    }
    node.parentId = parentId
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
    case 'undoRemove': {
      // The object waits on the server: the undo only takes it off the canvas.
      const ids = (op.payload.nodeIds as string[] | undefined ?? [])
      for (const localId of ids) nodes.delete(localId)
      break
    }
    case 'tryRestore': {
      // `predict` draws the object back; the row it comes back as is the row the undo kept.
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
    case 'updateSubtype': {
      const node = nodes.get(op.localId)
      if (!node) break
      node.subtype = String(op.payload.subtype ?? node.subtype)
      break
    }
    case 'reorder': {
      const node = nodes.get(op.localId)
      if (!node) break
      node.zIndex = Number(op.payload.zIndex ?? node.zIndex)
      break
    }
    case 'reparent': {
      const payloadParent = op.payload.parentId as number | null | undefined
      for (const memberId of (op.payload.memberIds as string[] | undefined ?? [])) {
        const member = nodes.get(memberId)
        if (member) member.parentId = payloadParent == null ? null : Number(payloadParent)
      }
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
