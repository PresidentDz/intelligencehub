/**
 * Undo and redo of canvas changes (PRD F-16, acceptance AC-23).
 *
 * One *user action* is one step. The store opens a step for a gesture (a drag, a resize,
 * a rotation) and records every op of that gesture in it; the step is closed when the
 * pointer is released. Every other change (insert, delete, text, style, a layer button,
 * group, ungroup) is a step of its own.
 *
 * Undo does not replay a log: it turns the recorded ops into *inverse* ops, applies them
 * to the canvas objects exactly like a forward change, and sends them through the same
 * queue, flush and `baseSeq` path as a user change (a reversed op is a normal op to the
 * server). The inverse ops are kept for redo, which sends the original values again.
 *
 * The inverse of an op is derived from the op itself (`prior` in `boardOps.ts`) and from
 * the objects as they are when the undo runs, not from a copy of the scene when the op was
 * recorded. Objects changed by somebody else in between therefore keep their newest value
 * for the attributes this op did not touch.
 */

import {
  mergeOps,
  restoreOp,
  transformOp,
  updateDataOp,
  updateStyleOp,
  updateSubtypeOp,
  updateTextOp,
  type LocalOp,
  type RestoreEntry,
} from './boardOps'

/**
 * A property change kept by a step. `op.type` is the canvas op it writes, so the marker
 * is a field of its own: a kept transform and a drag step are both `transform` ops, and
 * the steps of a history would not tell them apart otherwise.
 */
export interface HistoryChange extends LocalOp {
  kind?: 'keep'
}

/** The steps a board remembers. The oldest one is dropped when the list is full. */
export const HISTORY_LIMIT = 100

/** One user action. `forward` are the ops the action sent, `inverse` the ops that undo it. */
/** The object changes a step makes when it is played in a direction. */
export interface ReplayEffect {
  /** Objects drawn again (as new rows). */
  draws: import('./boardModel').BoardNode[]
  /** Objects taken away, with the copy that brings them back. */
  takes: (RestoreEntry & {
    /** The row of the object as it was before the effect (a regular remove). */
    previousRow?: number
  })[]
  /** Property changes that keep their recorded inverse. */
  keeps: HistoryChange[]
  /** Rows of the objects this effect removes, by local id (a copy may have a new one). */
  rowOf?: Record<string, number>
}

export interface HistoryEntry {
  forward: LocalOp[]
  inverse: LocalOp[]
  /**
   * The rows the objects of a restored step received: the local id of an object to the row
   * its insert answer created. A restore that is undone again removes exactly those rows.
   */
  rowOf?: Record<string, number>
  /**
   * Copies of objects a step brings back (a redo of an insert). They are complete canvas
   * objects, not rows: the redo inserts them as new rows.
   */
  restoreOf?: RestoreEntry[]
  /** The object changes of the recorded inverse (undo of this entry's redo). */
  effect?: ReplayEffect
  /** The copy of the step before it was undone: what a redo of an undone step plays. */
  prior?: Omit<HistoryEntry, 'prior'>
  /**
   * Set by the undo that produced this redo entry: its redo plays that undo's step back,
   * not the change the undo made.
   */
  fresh?: boolean
}

export interface BoardHistory {
  undo: HistoryEntry[]
  redo: HistoryEntry[]
}

export function createHistory(): BoardHistory {
  return { undo: [], redo: [] }
}

/**
 * Groups the ops of one step by the object they change, in first-sent order: a drag that
 * was flushed while it was still running became several ops of the same object, and the
 * step has to name each object once. The order of the first op of every object is kept.
 */
export function coalesceStep(ops: LocalOp[]): LocalOp[] {
  const result: (LocalOp | null)[] = []
  const at = new Map<string, number>()
  for (const op of ops) {
    if (op.type === 'insert' || op.type === 'remove' || op.type === 'restore') {
      result.push(op)
      continue
    }
    const key = `${op.type}:${op.localId}`
    const index = at.get(key)
    if (index != null && result[index]) {
      result[index] = mergeOps(result[index]!, op)
    } else {
      at.set(key, result.length)
      result.push(op)
    }
  }
  return result.filter((op): op is LocalOp => op != null)
}

/**
 * Records a finished user action. A new action drops the redo list: the branch that was
 * undone is no longer reachable.
 */
export function recordEntry(history: BoardHistory, offset: number, entry: HistoryEntry): void {
  const undo = history.undo.slice(0, Math.max(0, offset))
  if (!entry.inverse.length) {
    history.undo = undo
    history.redo = []
    return
  }
  undo.push(entry)
  while (undo.length > HISTORY_LIMIT) undo.shift()
  history.undo = undo
  history.redo = []
}

export function pushHistory(list: HistoryEntry[], entry: HistoryEntry): void {
  list.push(entry)
  if (list.length > HISTORY_LIMIT) list.shift()
}

/** Whether a map lists a key. Iterating it is the one answer that holds for a proxy map. */
export function hasIn(map: ReadonlyMap<string, unknown>, key: string): boolean {
  for (const item of map.keys()) if (item === key) return true
  return false
}

/** The value of `key`, found by iterating: a proxy map can miss a key its entries hold. */
function valueIn(map: ReadonlyMap<string, unknown>, key: string): unknown {
  for (const [item, value] of map.entries()) if (item === key) return value
  return undefined
}

function numberValue(value: unknown): number | undefined {
  const result = Number(value)
  return value != null && Number.isFinite(result) ? result : undefined
}

/**
 * The inverse of one op: the op direction is unchanged (a transform is undone by a
 * transform, a reorder by a reorder), and the payload is the previous state.
 */
export function inverseOp(op: LocalOp, before: ReadonlyMap<string, unknown>): LocalOp | null {
  switch (op.type) {
    case 'transform': {
      const keys = ['x', 'y', 'width', 'height', 'rotation'] as const
      const patch: Record<string, number> = {}
      const node = valueIn(before, op.localId) as Record<string, unknown> | undefined
      for (const key of keys) {
        if (!(key in op.payload)) continue
        const previous = numberValue(op.prior?.[key]) ?? numberValue(node?.[key])
        if (previous != null) patch[key] = previous
      }
      if (!Object.keys(patch).length) return null
      const inverse = transformOp(op.localId, patch)
      // What the inverse replaces is the value of the change it undoes.
      const prior: Record<string, number> = {}
      for (const key of keys) if (key in op.payload && numberValue(op.payload[key]) != null) prior[key] = numberValue(op.payload[key])!
      inverse.prior = prior
      return inverse
    }
    case 'updateText': {
      const previous = op.prior?.text
      return previous == null ? null : updateTextOp(op.localId, String(previous))
    }
    case 'updateStyle': {
      const applied = op.payload.style as Record<string, unknown> | undefined
      const prior = (op.prior?.style as Record<string, unknown> | undefined) ?? {}
      const style: Record<string, unknown> = {}
      for (const key of Object.keys(applied ?? {})) {
        const node = valueIn(before, op.localId) as { style?: Record<string, unknown> } | undefined
        const previous = key in prior ? prior[key] : node?.style?.[key]
        if (previous !== undefined) style[key] = previous
      }
      return Object.keys(style).length ? updateStyleOp(op.localId, style) : null
    }
    case 'updateSubtype': {
      const previous = op.prior?.subtype
      return previous == null ? null : updateSubtypeOp(op.localId, String(previous))
    }
    case 'updateData': {
      const applied = op.payload.data as Record<string, unknown> | undefined
      const prior = op.prior?.data as Record<string, unknown> | undefined
      const data: Record<string, unknown> = {}
      const remove: string[] = []
      if (prior) {
        // The data before the change is a whole snapshot of the object (`updateDataOp`): a key
        // it holds goes back to the value it had, a key it does not hold was added by the
        // change and is taken away again (a merge cannot take a key away).
        for (const key of Object.keys(applied ?? {})) {
          if (key in prior) data[key] = prior[key]
          else remove.push(key)
        }
      } else {
        // Without a prior (a step recorded before the ends were stored) the value the object
        // holds is the best that is known: it is written back unchanged.
        for (const key of Object.keys(applied ?? {})) {
          const node = valueIn(before, op.localId) as { data?: Record<string, unknown> } | undefined
          const previous = node?.data?.[key]
          if (previous !== undefined) data[key] = previous
        }
      }
      if (!Object.keys(data).length && !remove.length) return null
      return updateDataOp(op.localId, data, undefined, { remove })
    }
    case 'reorder': {
      const node = valueIn(before, op.localId) as { zIndex?: number } | undefined
      const previous = numberValue(op.prior?.zIndex) ?? node?.zIndex
      return previous == null ? null : { opId: op.opId, type: 'reorder', localId: op.localId, payload: { zIndex: previous } }
    }
    case 'group':
    case 'ungroup': {
      // A `group` is undone by detaching the members; an `ungroup` by attaching them to the
      // group again. The store builds both (it knows the member local ids and the group
      // node); see `ungroupNodes` / `groupSelection` for the membership at undo time.
      return null
    }
    case 'remove':
    case 'restore':
    case 'insert':
      // These carry whole objects and are built by `inverseStep`, which has the objects.
      return null
    default:
      return null
  }
}

/** The inverse of one step, in the order its ops have to be sent. */
/**
 * The ops that undo one recorded step, in the order they have to be sent.
 *
 * The inverse of an op is derived from the op itself (`prior`) and, where the op does not
 * carry enough, from `before`: the objects as they were before the step, when the store
 * still has them, otherwise the objects as they are now. The latter is the case after a
 * reload, when the canvas only holds the state after the step: reversing the geometry
 * then takes a *complementary patch* (old + new - current), which is exact when the object
 * still sits where the step left it. If somebody else moved it in the meantime, undo
 * leaves the axes the step did not change alone instead of snapping the object back.
 */
export function inverseStep(ops: LocalOp[], before: ReadonlyMap<string, unknown>, current: ReadonlyMap<string, unknown>,
                            copies: Record<string, unknown> = {}): LocalOp[] {
  const result: LocalOp[] = []
  // Undo is the reverse of the step: the last change is the first one taken back.
  const reversed = [...ops].reverse()
  for (const op of reversed) {
    if (op.type === 'insert') {
      // A new object disappears. A group takes its members with it, so one remove for the
      // group row is enough and the removes of its members are skipped below.
      result.push({ opId: op.opId, type: 'remove', localId: op.localId, payload: { nodeIds: [op.localId] } })
      continue
    }
    if (op.type === 'restore') {
      // The insert answers carry the local ids of the restored objects and the rows made
      // for them; a forwarded restore (redo) undoes exactly those rows.
      const entries = (op.payload.entries as { localId?: string; serverId?: number }[] | undefined) ?? []
      const localIds = entries.map((entry) => String(entry.localId ?? '')).filter(Boolean)
      const nodeIds = entries.map((entry) => Number(entry.serverId)).filter((id) => Number.isFinite(id))
      // A step whose objects were already off the canvas never received row ids (they were
      // made after the step: an insert that was undone, then redone, waits for its answer
      // when this inverse is built); the row registry has them, so the remove names the
      // local ids and `toWireOps` resolves them before sending.
      if (localIds.length) {
        const nodeIdsOrLocal = localIds.length === nodeIds.length ? nodeIds : localIds
        result.push({ opId: op.opId, type: 'remove', localId: localIds[0], payload: { nodeIds: nodeIdsOrLocal } })
      }
      continue
    }
    if (op.type === 'remove') {
      const ids = (op.payload.nodeIds as string[] | undefined) ?? []
      const entries: RestoreEntry[] = []
      for (const localId of ids) {
        const node = valueIn(before, localId) as Record<string, unknown> | undefined
        if (!node) continue
        const copy = JSON.parse(JSON.stringify(node)) as Record<string, unknown>
        if (copy.type === 'group') {
          const groupId = Number(copy.serverId ?? (copy.tempId != null ? -Number(copy.tempId) : NaN))
          const members = ids.filter((id) => id !== localId &&
            Number((valueIn(before, id) as { parentId?: number | null } | undefined)?.parentId) === groupId)
          copy.data = { ...((copy.data as Record<string, unknown> | undefined) ?? {}), memberIds: members }
        }
        // The payload names the row the object had; a restored object is sent with a fresh
        // negative client id (`restoreWireOps`), so the old row id must not be forwarded.
        delete copy.id
        delete copy.serverId
        delete copy.tempId
        entries.push({ node: copy as never, parentLocalId: localId })
      }
      if (entries.length) result.push(restoreOp(entries))
      continue
    }
    if (op.type === 'group') {
      const members = (op.payload.memberIds as string[] | undefined) ?? []
      result.push({ opId: op.opId, type: 'ungroup', localId: op.localId, payload: { memberIds: members } })
      continue
    }
    if (op.type === 'ungroup') {
      const members = (op.payload.memberIds as string[] | undefined) ?? []
      // The op names its group by the local id it removed; `parentLocalId` is read too for a
      // step recorded by an older client.
      const groupLocal = typeof op.prior?.parentLocalId === 'string' ? op.prior.parentLocalId : op.localId
      // The ungroup removed the row of its group, stored or still on its way: its undo
      // inserts the group again (under its local id) and then attaches the members to the row
      // that insert creates. The object was taken off the canvas, so the step's own copy is
      // used when `before` has none.
      const group = (valueIn(before, groupLocal) ?? copies[groupLocal]) as unknown as Record<string, unknown> | undefined
      if (group) {
        const copy = JSON.parse(JSON.stringify(group)) as Record<string, unknown>
        copy.data = { ...((copy.data as Record<string, unknown> | undefined) ?? {}), memberIds: [...members] }
        // The object is a new row: the id of the removed one must not be forwarded (the
        // server would read it as an update of that row).
        delete copy.id
        delete copy.serverId
        delete copy.tempId
        copy.parentId = null
        result.push(restoreOp([{ node: copy as never, parentLocalId: groupLocal }]))
      }
      result.push({ opId: op.opId, type: 'group', localId: groupLocal, payload: { memberIds: members } })
      continue
    }
    if (op.type === 'transform') {
      const keys = ['x', 'y', 'width', 'height', 'rotation'] as const
      const patch: Record<string, number> = {}
      const node = valueIn(current, op.localId) as Record<string, unknown> | undefined
      const old = valueIn(before, op.localId) as Record<string, unknown> | undefined
      for (const key of keys) {
        if (!(key in op.payload)) continue
        let value: number | undefined
        const then = numberValue(op.prior?.[key])
        if (old) {
          // The state before the step is on the canvas: write it back.
          value = numberValue(old[key]) ?? then
        } else {
          // After a reload only the state after the step is known: go back by exactly the
          // amount the step moved the object (a complementary patch). The object keeps the
          // changes somebody else made in the meantime for this axis.
          const now = numberValue(node?.[key])
          value = now != null && then != null ? now - (Number(op.payload[key]) - then) : then
        }
        if (value != null) patch[key] = value
      }
      if (Object.keys(patch).length) result.push(transformOp(op.localId, patch))
      continue
    }
    if (op.type === 'reorder') {
      const node = valueIn(current, op.localId) as { zIndex?: number } | undefined
      const now = numberValue(node?.zIndex)
      const then = numberValue(op.prior?.zIndex)
      // If somebody else stacked the object after the step, stepping back by this step's
      // own change keeps that newer decision (there is no lower bound to restore to).
      const value = then == null ? now : now != null ? now - (Number(op.payload.zIndex) - then) : then
      if (value != null) result.push({ opId: op.opId, type: 'reorder', localId: op.localId, payload: { zIndex: value } })
      continue
    }
    const inverse = inverseOp(op, current)
    if (inverse) result.push(inverse)
  }
  return result
}
