/**
 * Copy, paste and duplicate of canvas objects (PRD F-22, AC-29).
 *
 * A copy is a plain snapshot of the objects (groups bring their members, members bring the
 * connectors attached to them), so a later move of the original never reaches the copy. A
 * paste gives every object a new local id and a small offset, and sends one insert per
 * object followed by the operation that links groups and connection ends.
 */
import { newLocalId, nodeToPayload, type BoardNode } from './boardModel'
import { insertOp, newClientNodeId, updateDataOp, type LocalOp } from './boardOps'

export interface ClipboardNode {
  sourceId: string
  node: BoardNode
  /** The local id of the copied group row this object belongs to, if any. */
  groupSource: string | null
}

export interface BoardClipboard {
  boardId: number
  items: ClipboardNode[]
  copies: number
}

/** The offset between an object and its paste / duplicate, in world pixels. */
export const COPY_OFFSET = 24

function cloneNode(node: BoardNode): BoardNode {
  return {
    ...node,
    style: JSON.parse(JSON.stringify(node.style ?? {})),
    data: JSON.parse(JSON.stringify(node.data ?? {})),
  }
}

/** A group id the way the board links its members: the row, or the temporary id. */
export function parentRowOf(node: BoardNode): number | null {
  if (node.serverId != null) return node.serverId
  return node.tempId != null && node.tempId < 0 ? -node.tempId : null
}

/**
 * The group a member belongs to. The store attaches a member to its group by the row of the
 * group when the insert is answered, while the group of the canvas keeps its client id until
 * its own insert is answered (`tempId`), and the editor names the group by its local id. All
 * three name the same group; a member is found through any of them.
 */
/**
 * The groups a child belongs to, by any name a link of its parent can use: a stored link is
 * the row of the group, a link in the editor may be the negated temp id, and the editor
 * object of the group is named by its local id too. A child that names the row of a group
 * while the group is drawn under its temp id belongs to that group (the store moves the
 * members to the row when the group's insert is answered).
 */
function groupsOf(nodes: readonly BoardNode[], child: BoardNode): BoardNode[] {
  const parent = child.parentId
  if (parent == null) return []
  return nodes.filter((node) => node.type === 'group' && node.localId !== child.localId && isLinkTo(node, parent))
}

/** True when `parent` (a `parentId` of a member) names `group` by any of its ids. */
export function isLinkTo(group: BoardNode, parent: string | number): boolean {
  if (group.localId === parent) return true
  if (group.serverId != null && (parent === group.serverId || String(parent) === String(group.serverId))) return true
  if (group.tempId != null && (parent === group.tempId || parent === -group.tempId)) return true
  return false
}

export function isMemberOf(child: BoardNode, group: BoardNode): boolean {
  const parent = child.parentId
  if (parent == null) return false
  return isLinkTo(group, parent)
}

/**
 * The objects a copy of `selection` has to carry: the picked ones, every member of a picked
 * group (top level or nested), and every connection line whose end is on one of them.
 */
export function collectCopyNodes(nodes: readonly BoardNode[], selection: readonly string[]): BoardNode[] {
  const byId = new Map(nodes.map((node) => [node.localId, node]))
  const picked = new Set(selection.filter((localId) => byId.has(localId)))
  const membersOf = (group: BoardNode): BoardNode[] => nodes.filter((child) => isMemberOf(child, group))
  // Down: a picked group brings everything below it (members, nested groups, their members).
  const expand = (group: BoardNode) => {
    for (const child of membersOf(group)) {
      if (picked.has(child.localId)) continue
      picked.add(child.localId)
      if (child.type === 'group') expand(child)
    }
  }
  for (const localId of [...picked]) {
    const node = byId.get(localId)
    if (node?.type === 'group') expand(node)
  }
  // Up: a picked member (or a member brought in by a group) keeps its groups.
  const seenGroups = new Set<string>()
  const up = (child: BoardNode) => {
    for (const group of groupsOf(nodes, child)) {
      if (seenGroups.has(group.localId)) continue
      seenGroups.add(group.localId)
      if (!picked.has(group.localId)) picked.add(group.localId)
      // The group of a picked member is copied with the member; its own members come along.
      expand(group)
      up(group)
    }
  }
  for (const localId of [...picked]) {
    const node = byId.get(localId)
    if (node) up(node)
  }
  const pickedRows = new Set<number>()
  const pickedIds = new Set<string>()
  for (const localId of picked) {
    const node = byId.get(localId)
    if (!node) continue
    // The row of an object and the row of its group: a line onto a grouped object names the
    // member row on one end and may name the group row on the other.
    pickedIds.add(node.localId)
    if (node.serverId != null) pickedRows.add(node.serverId)
    const parent = node.parentId
    if (parent != null) pickedRows.add(parent)
    // A member is attached in the editor through the row of its group (its own `parentId`
    // is only the group): a line onto the group row comes along with a copied member.
    if (parent != null) {
      for (const group of nodes.filter((other) => other.type === 'group' && isLinkTo(other, parent))) {
        if (group.serverId != null) pickedRows.add(group.serverId)
        if (group.tempId != null) pickedRows.add(-group.tempId)
      }
    }
  }
  for (const node of nodes) {
    if (node.type !== 'connector') continue
    const rawFrom = node.data?.fromNodeId
    const rawTo = node.data?.toNodeId
    // An end names a row of an object, or the row of its group; a copy may still name a
    // local id. A line is copied when both of its ends are in the copy; with one end outside
    // it would be stretched from the copy to the original, a new drawing rather than a copy.
    const inside = (raw: unknown) => pickedRows.has(Number(raw)) || (raw != null && pickedIds.has(String(raw)))
    if (inside(rawFrom) && inside(rawTo)) picked.add(node.localId)
  }
  return nodes.filter((node) => picked.has(node.localId))
}

/** The snapshot a copy keeps on the clipboard. */
export function makeClipboard(boardId: number, nodes: readonly BoardNode[], selection: readonly string[]): BoardClipboard | null {
  const picked = collectCopyNodes(nodes, selection)
  if (!picked.length) return null
  return {
    boardId,
    copies: 0,
    items: picked.map((node) => ({
      sourceId: node.localId,
      node: cloneNode(node),
      // A nested member points at its nearest group (the one with the largest row id).
      groupSource: picked.filter((other) => other.type === 'group' && other.localId !== node.localId
        && isMemberOf(node, other))
        .sort((a, b) => Number(parentRowOf(b) ?? 0) - Number(parentRowOf(a) ?? 0))[0]?.localId ?? null,
    })),
  }
}

export interface PastePlan {
  nodes: BoardNode[]
  /** The local id and the row link of each pasted object, by its id in the copy. */
  ids: Map<string, { localId: string; row: number | null }>
  /** The client id (negative) each copied group's new row is inserted with. */
  groupClientIds: Map<string, number>
  /** The client id (negative) each copied object is inserted with, its connection ends. */
  links: Map<string, number>
  /** Connector ends, by the local id of the connector in the copy. */
  attachments: { localId: string; end: 'from' | 'to'; targetSourceId: string }[]
}

/**
 * Builds the objects of a paste. Every object has a new local id; members point at the new
 * copy of their group, and a connector end that was attached inside the copy is re-attached
 * to the copied object, so the copy stays connected to itself and not to the original.
 */
export function planPaste(clipboard: BoardClipboard, offset = COPY_OFFSET, clientId?: () => number): PastePlan {
  const ids = new Map<string, string>()
  for (const item of clipboard.items) ids.set(item.sourceId, newLocalId(item.node.type === 'group' ? 'g' : 'n'))
  // Every copied object gets the client id its insert carries, so a copied line names the
  // copy of its ends: the server resolves the id inside the same batch (no 0 / NaN).
  const groupClientIds = new Map<string, number>()
  const links = new Map<string, number>()
  const nextClientId = clientId ?? newClientNodeId
  // The group row comes first, so the client id its members name is known from the start:
  // a group is inserted in front of its members, and the line ends are resolved below.
  const ordered = [...clipboard.items].sort((a, b) => (a.node.type === 'group' ? 0 : 1) - (b.node.type === 'group' ? 0 : 1))
  for (const item of ordered) {
    const id = nextClientId()
    links.set(item.sourceId, id)
    if (item.node.type === 'group') groupClientIds.set(item.sourceId, id)
  }
  const nodes: BoardNode[] = []
  for (const item of ordered) {
    const node = cloneNode(item.node)
    node.localId = ids.get(item.sourceId)!
    node.serverId = null
    // The negative id the insert will use: the store pairs the answer with it.
    node.tempId = links.get(item.sourceId) ?? null
    node.x += offset
    node.y += offset
    // A member of a copied group points at the new group by the negative client id its row
    // is inserted with (the same way a group made on the canvas links its members); the
    // answer of the group's insert replaces it with the row.
    const groupClientId = item.groupSource && ids.has(item.groupSource)
      ? groupClientIds.get(item.groupSource) ?? null
      : null
    node.parentId = groupClientId != null ? -groupClientId : null
    nodes.push(node)
  }
  const idsOf = new Map<string, { localId: string; row: number | null }>()
  for (const node of nodes) {
    // The row of the object itself (a member's `parentId` is its group, not its row): a
    // copied object normally has none, and the line names its client id until the answer.
    const source = clipboard.items.find((item) => ids.get(item.sourceId) === node.localId)
    if (!source) continue
    idsOf.set(source.sourceId,
      { localId: node.localId, row: node.serverId != null && node.serverId > 0 ? node.serverId : null })
  }
  const attachments: PastePlan['attachments'] = []
  for (const item of clipboard.items) {
    if (item.node.type !== 'connector') continue
    const sourceFrom = sourceOfRow(clipboard.items, item.node.data?.fromNodeId)
    const sourceTo = sourceOfRow(clipboard.items, item.node.data?.toNodeId)
    const copy = nodes.find((node) => node.localId === ids.get(item.sourceId))!
    // Both ends belong to the copy (a line with one end outside is not part of a copy). The
    // ends name the client id of the copy, which the server resolves to the row of the
    // insert in the same batch; an end it cannot name is dropped, never written as 0/NaN.
    copy.data = {
      ...copy.data,
      fromNodeId: sourceFrom ? groupClientIdOf(links, sourceFrom) : undefined,
      toNodeId: sourceTo ? groupClientIdOf(links, sourceTo) : undefined,
    }
    if (sourceFrom) attachments.push({ localId: copy.localId, end: 'from', targetSourceId: sourceFrom })
    if (sourceTo) attachments.push({ localId: copy.localId, end: 'to', targetSourceId: sourceTo })
  }
  return { nodes, ids: idsOf, groupClientIds, links, attachments }
}

/** The client id of a copied object, or of the group row it names. */
function groupClientIdOf(clientIds: Map<string, number>, sourceId: string): number | null {
  const id = clientIds.get(sourceId)
  return id != null && id < 0 ? id : null
}

function sourceOfRow(items: readonly ClipboardNode[], row: unknown): string | null {
  if (row == null || row === '') return null
  // A stored end names an object row (the server validates that); an end of a copy may
  // still name the local id of an object of the copy.
  const hit = items.find((item) => item.node.serverId === Number(row) || (item.node.localId as unknown) === row)
  return hit?.sourceId ?? null
}

/**
 * The operations of a paste: one insert per object (groups first), then the connector ends
 * and the group members as the board links them locally.
 */
export function pasteOps(plan: PastePlan): LocalOp[] {
  // The store sends a batch in queue order, with every insert in front of the ops that wait
  // for their rows: the objects are inserted first, then the group links and the line ends
  // (a group's own insert is in front too, so the server names its row by the client id).
  // The group row comes first, then its members, then the lines (a copy's order otherwise).
  const groupFirst = [...plan.nodes].sort((a, b) => (a.type === 'group' ? 0 : 1) - (b.type === 'group' ? 0 : 1))
  const ops: LocalOp[] = []
  const localOfSource = new Map<string, string>()
  for (const [sourceId, entry] of plan.ids) localOfSource.set(entry.localId, sourceId)
  for (const node of groupFirst) {
    // Built by hand: `nodeToPayload` would write the copy-time temp id as the row id.
    const payload: Record<string, unknown> = { ...nodeToPayload(node) }
    // See above: a member of a copied group is inserted as a root; the `group` op attaches it.
    payload.parentId = null
    // The row id is the client id allocated by this paste, never the copy-time temp id or
    // the row of the original (the copy is a new object).
    delete payload.id
    // A copy never carries the row of its original: no id at all (a `null` id would reach
    // the server as row 0). Every object carries the client id its copied line names; the
    // server resolves it within the batch.
    const sourceId = localOfSource.get(node.localId)
    const clientId = sourceId ? plan.links.get(sourceId) : null
    if (clientId != null) payload.id = clientId
    const op = insertOp(node)
    op.payload.node = payload
    ops.push(op)
  }
  for (const node of plan.nodes) {
    if (node.type !== 'group') continue
    // The group op that runs with the insert has to name the old row of the group: without a
    // row an op is not ready, and a ready group is executed with its insert (`insertOp`
    // stamps the node with the negated temp id, which keeps the server link of the group).
    const sourceId = localOfSource.get(node.localId)
    const clientId = sourceId ? plan.groupClientIds.get(sourceId) : null
    if (clientId == null) continue
    // A member of the copy names the new group by its client id until the rows are known
    // (the canvas links the two the same way).
    const members = plan.nodes.filter((member) => member.parentId === -clientId).map((member) => member.localId)
    if (!members.length) continue
    ops.push({
      opId: `copy-group-${node.localId}`,
      type: 'group',
      localId: node.localId,
      payload: { memberIds: members, parentId: clientId, node: { id: clientId } },
      // A redo sends the group with its insert again, so the wire op keeps the client id.
      prior: { members, group: node.localId, tempId: clientId, clientRow: true },
    })
  }
  for (const attachment of plan.attachments) {
    if (!attachment.targetSourceId) continue
    const node = plan.nodes.find((item) => item.localId === attachment.localId)
    if (!node) continue
    // The insert of the named copy is in this batch; the server resolves its negative client
    // id when it checks the stores this end, so a copied line points at the copy. A 0 / NaN
    // would fail the whole batch (`validateConnector`): an end the copy cannot name loses
    // the link and keeps the coordinates.
    const link = groupClientIdOf(plan.links, attachment.targetSourceId)
    if (link == null) {
      node.data = { ...node.data, [attachment.end === 'from' ? 'fromNodeId' : 'toNodeId']: null }
      continue
    }
    const data = attachment.end === 'from' ? { fromNodeId: link } : { toNodeId: link }
    ops.push(updateDataOp(node.localId, data, node.data))
  }
  return ops
}

/** True when a pasted object has a fresh identity (never a row of the original). */
export function isIndependent(original: BoardNode, copy: BoardNode): boolean {
  return original.localId !== copy.localId
    && (copy.serverId == null || copy.serverId !== original.serverId)
    && copy.x !== original.x
    && copy.y !== original.y
}

export function nextOffset(clipboard: BoardClipboard): number {
  return COPY_OFFSET * (clipboard.copies + 1)
}
