/**
 * Copy, paste and duplicate of canvas objects (PRD F-22, AC-29).
 *
 * A copy is a plain snapshot of the objects (groups bring their members, members bring the
 * connectors attached to them), so a later move of the original never reaches the copy. A
 * paste gives every object a new local id and a small offset, and sends one insert per
 * object followed by the operation that links groups and connection ends.
 */
import {
  anchorPointOn,
  boxEdgePoint,
  connectorAnchorFor,
  connectorAnchorOf,
  connectorEnds,
  connectorPortAnchor,
  connectorPortDirection,
  connectorPortOf,
  newLocalId,
  nodeBounds,
  nodeToPayload,
  portPointOn,
  unionBox,
  type BoardBox,
  type BoardNode,
  type ConnectorAnchor,
} from './boardModel'
import { insertOp, newClientNodeId, reparentOp, updateDataOp, type LocalOp } from './boardOps'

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

/**
 * Every id a child's `parentId` can use for `group`: the row, the negated row a member names
 * the group by right after Ctrl+G (the store writes `-row` until the group's answer), and the
 * temp id of a group made on the canvas. `isLinkTo` matches against these.
 */
export function groupLinkKeys(group: BoardNode): number[] {
  const keys = new Set<number>()
  if (group.serverId != null) {
    keys.add(group.serverId)
    keys.add(-group.serverId)
  }
  if (group.tempId != null) {
    keys.add(group.tempId)
    keys.add(-group.tempId)
  }
  return [...keys].filter((key) => key !== 0)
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
  const key = Number(parent)
  return Number.isFinite(key) && groupLinkKeys(group).includes(key)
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
  // Down: a picked group or section brings everything below it (members, nested groups,
  // their members; PRD board-section-and-exit-view F-12).
  const expand = (container: BoardNode) => {
    for (const child of membersOf(container)) {
      if (picked.has(child.localId)) continue
      picked.add(child.localId)
      if (child.type === 'group' || child.type === 'section') expand(child)
    }
  }
  for (const localId of [...picked]) {
    const node = byId.get(localId)
    if (node?.type === 'group' || node?.type === 'section') expand(node)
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
  // The rows an end can name: the objects of the copy. A line's own row never counts (a line
  // is not an object its own end can name), however the line came into the copy.
  const adds = (node: BoardNode) => {
    if (node.type === 'connector') return
    pickedIds.add(node.localId)
    if (node.serverId != null) pickedRows.add(node.serverId)
  }
  for (const localId of picked) {
    const node = byId.get(localId)
    if (!node) continue
    // The row of an object and the row of its group: a line onto a grouped object names the
    // member row on one end and may name the group row on the other.
    adds(node)
    const parent = node.parentId
    // A member is attached in the editor through (any name of) the row of its group (its own
    // `parentId` is only the group): a line onto the group row comes along with a copied
    // member. The link may be `-row` right after Ctrl+G, which `isLinkTo` recognises.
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
    // A line picked on its own is not an object its own end can name: the row of the line
    // is left out of the rows an end can name, so a free line in a multi-selection stays
    // out while a line between copied objects comes along.
    const fromInside = endInCopy(node, rawFrom, pickedRows, pickedIds)
    const toInside = endInCopy(node, rawTo, pickedRows, pickedIds)
    if (fromInside && toInside) {
      picked.add(node.localId)
    }
  }
  return nodes.filter((node) => picked.has(node.localId))
}

/** Whether an end of `line` names an object of the copy (its row, or a local id). */
function endInCopy(line: BoardNode, raw: unknown, rows: Set<number>, ids: Set<string>): boolean {
  if (raw == null) return false
  const row = Number(raw)
  // The row of the line itself is not an object one of its ends can name.
  if (line.serverId != null && row === line.serverId) return false
  return rows.has(row) || (typeof raw === 'string' && ids.has(raw))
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
      // A nested member points at its nearest container (group or section); the one with the
      // largest row id / temp id is its immediate parent.
      groupSource: picked.filter((other) => (other.type === 'group' || other.type === 'section')
        && other.localId !== node.localId && isMemberOf(node, other))
        .sort((a, b) => Number(parentRowOf(b) ?? Math.abs(Number(b.tempId ?? 0))) - Number(parentRowOf(a) ?? Math.abs(Number(a.tempId ?? 0))))[0]?.localId ?? null,
    })),
  }
}

export interface PastePlan {
  nodes: BoardNode[]
  /** The local id and the row link of each pasted object, by its id in the copy. */
  ids: Map<string, { localId: string; row: number | null }>
  /** The client id (negative) each copied group's new row is inserted with. */
  groupClientIds: Map<string, number>
  /** The client id (negative) of every copied container (group or section). */
  containerClientIds: Map<string, number>
  /** The client id (negative) each copied object is inserted with, its connection ends. */
  links: Map<string, number>
  /** The local id each copied object has on the canvas, by its id in the copy. */
  localIds: Map<string, string>
  /** Connector ends, by the local id of the connector in the copy. */
  attachments: { localId: string; end: 'from' | 'to'; targetSourceId: string }[]
}

/**
 * Builds the objects of a paste. Every object has a new local id; members point at the new
 * copy of their group, and a connector end that was attached inside the copy is re-attached
 * to the copied object, so the copy stays connected to itself and not to the original.
 */
/**
 * One entry per object of a copy. `planPaste` used to walk the snapshot as it was, and a
 * snapshot that named one object twice (the copy of a group, then the group that holds it,
 * or a line once per link in an older copy) made two copies of that object: two members
 * under the copied group. A paste is one copy of each object.
 */
export function uniqueCopyItems(items: readonly ClipboardNode[]): ClipboardNode[] {
  return items.filter((item, index, all) => all.findIndex((other) => other.sourceId === item.sourceId) === index)
}

export function planPaste(clipboard: BoardClipboard, offset = COPY_OFFSET, clientId?: () => number): PastePlan {
  // Every object of the copy once: a snapshot may name one twice (the copy itself, then the
  // group that holds it, or one line per link in an older snapshot), and a paste of it made
  // a second copy of those objects (duplicate members and lines under the group).
  const items = uniqueCopyItems(clipboard.items)
  const ids = new Map<string, string>()
  for (const item of items) ids.set(item.sourceId, newLocalId(item.node.type === 'group' ? 'g' : item.node.type === 'section' ? 'sec' : 'n'))
  // Every copied object gets the client id its insert carries, so a copied line names the
  // copy of its ends: the server resolves the id inside the same batch (no 0 / NaN).
  const groupClientIds = new Map<string, number>()
  const containerClientIds = new Map<string, number>()
  const links = new Map<string, number>()
  const nextClientId = clientId ?? newClientNodeId
  // The container (group / section) row comes first, so the client id its members name is
  // known from the start: it is inserted in front of its children, and line ends are
  // resolved below.
  const containerFirst = (type: string) => (type === 'section' ? 0 : type === 'group' ? 1 : 2)
  const ordered = [...items].sort((a, b) => containerFirst(a.node.type) - containerFirst(b.node.type))
  for (const item of ordered) {
    const id = nextClientId()
    links.set(item.sourceId, id)
    if (item.node.type === 'group') groupClientIds.set(item.sourceId, id)
    if (item.node.type === 'group' || item.node.type === 'section') containerClientIds.set(item.sourceId, id)
  }
  // The copy is pasted above every original (`pasteOps` gives it the top of the board's
  // order): a copy drawn in the order of its source went under the originals when the
  // pasted group's row was drawn below them, and its first drag was read as a drag of the
  // original group under the press.
  const top = Math.max(0, ...clipboard.items.map((item) => Number(item.node.zIndex) || 0)) + 1
  const nodes: BoardNode[] = []
  ordered.forEach((item, index) => {
    const node = cloneNode(item.node)
    node.zIndex = top + index
    node.localId = ids.get(item.sourceId)!
    node.serverId = null
    // The negative id the insert will use: the store pairs the answer with it.
    node.tempId = links.get(item.sourceId) ?? null
    node.x += offset
    node.y += offset
    // A member of a copied group points at the new group by the negative client id its row
    // is inserted with (the same way a group made on the canvas links its members); the
    // answer of the group's insert replaces it with the row.
    // `makeClipboard` sets `groupSource` for every member of a copied group, however the
    // source names the group: the copy's member links the copy of the group, or the server
    // would store members without their group and drop the line that ends on the group.
    const groupClientId = groupClientIdOf(containerClientIds, item.groupSource ?? '')
    node.parentId = groupClientId != null ? -groupClientId : null
    nodes.push(node)
  })
  // The group a line is attached to (the editor attaches a line on a member to its group):
  // its copy names the copied group by the client id of the group's new row (AC-29).
  const groupsByName = (name: unknown): string[] => {
    if (name == null) return []
    const key = Number(name)
    return items.filter((item) => item.node.type === 'group' && (item.node.localId === name
      || (Number.isFinite(key) && groupLinkKeys(item.node).includes(key)))).map((item) => item.sourceId)
  }
  const attachTarget = (sourceId: string | null): string | null => {
    const item = items.find((other) => other.sourceId === sourceId)
    if (!item || item.node.type !== 'connector') return sourceId
    for (const end of ['fromNodeId', 'toNodeId'] as const) {
      const named = sourceOfRow(clipboard.items, item.node.data?.[end])
      if (named !== item.sourceId) continue
      const groups = [...groupsByName(item.node.data?.[end]), ...groupsOf(items.map((entry) => entry.node), item.node).map((node) => node.localId)]
      const group = groups.find((localId) => localId !== item.sourceId)
      if (group) return group
    }
    return sourceId
  }
  const idsOf = new Map<string, { localId: string; row: number | null }>()
  for (const node of nodes) {
    // The row of the object itself (a member's `parentId` is its group, not its row): a
    // copied object normally has none, and the line names its client id until the answer.
    const source = items.find((item) => ids.get(item.sourceId) === node.localId)
    if (!source) continue
    idsOf.set(source.sourceId,
      { localId: node.localId, row: node.serverId != null && node.serverId > 0 ? node.serverId : null })
  }
  const attachments: PastePlan['attachments'] = []
  // G-1: the box of a copied member (a group counts by the boxes of its copied members) for
  // recomputing the copied line's ends on the copy, never the original's stored coordinates.
  const copyTargetOf = (sourceId: string | null): { node: BoardNode; box: BoardBox } | null => {
    if (!sourceId) return null
    const localId = ids.get(sourceId)
    const node = localId ? nodes.find((item) => item.localId === localId) : undefined
    if (!node) return null
    if (node.type === 'group') {
      const members = nodes.filter((member) => member.localId !== node.localId && member.type !== 'connector' && isMemberOf(member, node))
      if (members.length) {
        return {
          node,
          box: unionBox(members.map((member) => nodeBounds(member))),
        }
      }
    }
    return { node, box: { x: node.x, y: node.y, width: node.width, height: node.height } }
  }
  const boxCenter = (box: BoardBox) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
  for (const item of items) {
    if (item.node.type !== 'connector') continue
    const rawFrom = item.node.data?.fromNodeId
    const rawTo = item.node.data?.toNodeId
    const sourceFrom = sourceOfRow(clipboard.items, rawFrom)
    const sourceTo = sourceOfRow(clipboard.items, rawTo)
    const copy = nodes.find((node) => node.localId === ids.get(item.sourceId))!
    // An end that names an object outside this copy (a connector picked on its own, with
    // its objects not selected) cannot be re-attached to the copy: the copied line keeps
    // its offset point as a free end instead (PRD AC-37: a connector with its label can be
    // copied on its own). The ends inside the copy name the client id of the copy, which the
    // server resolves in the same batch; an end it cannot name is null, never 0/NaN.
    const fromClientId = sourceFrom ? groupClientIdOf(links, attachTarget(sourceFrom) ?? '') : null
    const toClientId = sourceTo ? groupClientIdOf(links, attachTarget(sourceTo) ?? '') : null
    if ((sourceFrom && fromClientId == null) || (sourceTo && toClientId == null)) {
      throw new Error('连接线端点没有可命名的副本，未创建副本')
    }
    const nextData = { ...copy.data, fromNodeId: fromClientId, toNodeId: toClientId } as Record<string, unknown>
    if (!sourceFrom) {
      nextData.fromNodeId = null
      delete nextData.fromAnchor
      delete nextData.fromPort
      delete nextData.fromPortDir
    }
    if (!sourceTo) {
      nextData.toNodeId = null
      delete nextData.toAnchor
      delete nextData.toPort
      delete nextData.toPortDir
    }
    // The copied line is created (one row at a time) by its own insert, so both ends have to
    // be on that insert: an end left to the `updateData` is not on the row when the insert
    // is written, and the update that names the client id of the same batch arrives after
    // the server resolved the ends. The insert names the client ids, the server resolves them
    // to the copied rows, and `pasteOps` still lists the two links (one per end) as before.
    copy.data = nextData as BoardNode['data']
    // The ends move with the objects (AC-29): the copy's line keeps its shape on the copy,
    // not on the original. An attached end is then recomputed from the copied member's box
    // (G-1): when the source row stored a stale point, adding the paste offset kept it off
    // the copy's border until the first drag.
    for (const key of ['from', 'to'] as const) {
      const point = copy.data[key] as { x?: unknown; y?: unknown } | undefined
      if (point && typeof point.x === 'number' && typeof point.y === 'number') {
        copy.data[key] = { ...point, x: point.x + offset, y: point.y + offset }
      } else {
        // An older board may have stored a line with only its box (the canvas draws the
        // missing ends at the box corners): the copy keeps that shape, 24px away, instead of
        // keeping no end and jumping back to the original's ends on the first drag.
        const end = connectorEnds(item.node)[key]
        copy.data[key] = { x: end.x + offset, y: end.y + offset }
      }
    }
    const ends = connectorEnds(copy)
    const fromTarget = copyTargetOf(sourceFrom)
    const toTarget = copyTargetOf(sourceTo)
    const onBoxBorder = (box: BoardBox, point: { x: number; y: number }, tolerance = 0.75) => {
      const inside = point.x >= box.x - tolerance && point.x <= box.x + box.width + tolerance
        && point.y >= box.y - tolerance && point.y <= box.y + box.height + tolerance
      const edge = Math.abs(point.x - box.x) <= tolerance
        || Math.abs(point.x - (box.x + box.width)) <= tolerance
        || Math.abs(point.y - box.y) <= tolerance
        || Math.abs(point.y - (box.y + box.height)) <= tolerance
      return inside && edge
    }
    let from = { ...ends.from }
    let to = { ...ends.to }
    // A recomputed anchor replaces a stale one (old rows get a centre anchor {u:.5,v:.5} from
    // ensureConnectorAnchors when loaded); an anchor already on the border is kept as it is.
    let fromAnchor: ConnectorAnchor | null = null
    let toAnchor: ConnectorAnchor | null = null
    if (fromTarget) {
      const target = { ...fromTarget.node, ...fromTarget.box }
      const anchor = connectorAnchorOf(item.node, 'from')
      const port = connectorPortOf(item.node, 'from')
      if (port) {
        // An explicit connection point is copied onto the same point of the copied object.
        from = portPointOn(target, port)
        fromAnchor = connectorPortAnchor(port)
        copy.data.fromPortDir = connectorPortDirection(port, target.rotation ?? 0)
      } else if (anchor) {
        const candidate = anchorPointOn(target, anchor)
        if (onBoxBorder(fromTarget.box, candidate)) {
          from = candidate
        } else {
          // BUG-AC03-01: an anchor that is not on the copy's border (a centre anchor from old
          // data) would leave the pasted end inside the copy; recompute it on the border.
          const other = toTarget ? boxCenter(toTarget.box) : to
          from = boxEdgePoint(fromTarget.box, other, boxCenter(fromTarget.box), fromTarget.node)
          fromAnchor = connectorAnchorFor(target, from)
        }
      } else {
        const other = toTarget ? boxCenter(toTarget.box) : to
        from = boxEdgePoint(fromTarget.box, other, boxCenter(fromTarget.box), fromTarget.node)
      }
    }
    if (toTarget) {
      const target = { ...toTarget.node, ...toTarget.box }
      const anchor = connectorAnchorOf(item.node, 'to')
      const port = connectorPortOf(item.node, 'to')
      if (port) {
        to = portPointOn(target, port)
        toAnchor = connectorPortAnchor(port)
        copy.data.toPortDir = connectorPortDirection(port, target.rotation ?? 0)
      } else if (anchor) {
        const candidate = anchorPointOn(target, anchor)
        if (onBoxBorder(toTarget.box, candidate)) {
          to = candidate
        } else {
          const other = fromTarget ? boxCenter(fromTarget.box) : from
          to = boxEdgePoint(toTarget.box, other, boxCenter(toTarget.box), toTarget.node)
          toAnchor = connectorAnchorFor(target, to)
        }
      } else {
        const other = fromTarget ? boxCenter(fromTarget.box) : from
        to = boxEdgePoint(toTarget.box, other, boxCenter(toTarget.box), toTarget.node)
      }
    }
    copy.data = {
      ...copy.data,
      from,
      to,
      ...(fromAnchor ? { fromAnchor } : {}),
      ...(toAnchor ? { toAnchor } : {}),
    }
    if (sourceFrom) attachments.push({ localId: copy.localId, end: 'from', targetSourceId: sourceFrom })
    if (sourceTo) attachments.push({ localId: copy.localId, end: 'to', targetSourceId: sourceTo })
  }
  const localIds = new Map<string, string>()
  for (const [sourceId, entry] of idsOf) localIds.set(sourceId, entry.localId)
  return { nodes, ids: idsOf, groupClientIds, containerClientIds, links, localIds, attachments }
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
    // A line attached before its object answered names the client id of the object's insert
    // (`-tempId` on the canvas): the copy's end names the copy of that object (AC-29).
    ?? items.find((item) => item.node.serverId == null && item.node.type !== 'connector'
      && item.node.tempId != null && Math.abs(item.node.tempId) === Math.abs(Number(row)))
  return hit?.sourceId ?? null
}

/**
 * The operations of a paste: one insert per object (groups first), then the connector ends
 * and the group members as the board links them locally.
 */
/**
 * `zIndexOf` gives the order a copy is drawn in. A copy is pasted over its original, so it
 * comes above every object of the board; the insert carries that order and the server writes
 * it, so the copy is above its original after a refresh too (AC-29).
 */
export function pasteOps(plan: PastePlan, zIndexOf?: (node: BoardNode) => number, under?: (node: BoardNode) => number): LocalOp[] {
  // The store sends a batch in queue order, with every insert in front of the ops that wait
  // for their rows: the objects are inserted first, then the group links and the line ends
  // (a group's own insert is in front too, so the server names its row by the client id).
  // The group row comes first, then its members, then the lines (a copy's order otherwise).
  const containerRank = (type: string) => (type === 'section' ? 0 : type === 'group' ? 1 : 2)
  const groupFirst = [...plan.nodes].sort((a, b) => containerRank(a.type) - containerRank(b.type))
  const ops: LocalOp[] = []
  const localOfSource = new Map<string, string>()
  for (const [sourceId, entry] of plan.ids) localOfSource.set(entry.localId, sourceId)
  for (const node of groupFirst) {
    // Built by hand: `nodeToPayload` would write the copy-time temp id as the row id.
    const payload: Record<string, unknown> = { ...nodeToPayload(node) }
    // See above: a member of a copied group is inserted as a root; the `group` op attaches it.
    // A member of a copied group is inserted as a root; the `group` op attaches it. Its
    // parent is left for the caller (`under`), which may name the group's client id in the
    // same batch: a member inserted without its group is stored at the root and can lose
    // its line on the server (AC-29).
    payload.parentId = node.type === 'group' ? null : under ? under(node) : null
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
  // The insert is pasted above its original: `insertOp` copies the node's own order, so the
  // order of a copy is set on the payload it built (AC-29: a copy is drawn on top).
  if (zIndexOf) {
    const zOf = new Map(plan.nodes.map((node) => [node.localId, node]))
    for (const op of ops) {
      if (op.type !== 'insert') continue
      const node = zOf.get(op.localId)
      if (node) (op.payload.node as Record<string, unknown>).zIndex = zIndexOf(node)
    }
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
  for (const node of plan.nodes) {
    if (node.type !== 'section') continue
    const sourceId = localOfSource.get(node.localId)
    const clientId = sourceId ? plan.containerClientIds.get(sourceId) : null
    if (clientId == null) continue
    const members = plan.nodes.filter((member) => member.parentId === -clientId).map((member) => member.localId)
    if (!members.length) continue
    ops.push(reparentOp(node.localId, members))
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
    // The insert already carries both ends as client ids (its `data`); `updateData` writes
    // them field by field, and the copy's own insert is written later (the rows go out in
    // order in `preview` / the op goes out with the insert): the end is read with the row it
    // names, in the batch that creates it.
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
