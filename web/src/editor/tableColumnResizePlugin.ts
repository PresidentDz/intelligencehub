import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TableMap, cellAround } from '@tiptap/pm/tables'

import {
  TABLE_COLUMN_RESIZE_MIN_WIDTH,
  columnEndAtCellPosition,
  columnResizeHitRadius,
  documentsDifferOnlyByColwidth,
  hasColumnResizeDragStarted,
  leftColumnHandlePosition,
  pickColumnBoundaryAtPoint,
  planColumnResizeWidths,
  planTableColumnWidthUpdates,
  tableCellInfoAtPosition,
  type ColumnBoundaryCandidate,
  type ColumnResizePlan,
} from './tableColumnResize'

export interface TableColumnResizeOptions {
  handleWidth: number
  cellMinWidth: number
}

/** Keep this above @tiptap/extension-table's default 100 priority. */
export const TABLE_COLUMN_RESIZE_PRIORITY = 200

interface ResizePluginState {
  activeHandle: number
}

const tableColumnResizeKey = new PluginKey<ResizePluginState>('tableColumnResize')

/**
 * prosemirror-tables' tableEditing plugin automatically fills missing colwidths after any
 * transaction when one cell in a column has a width. That turns a resize undo on a merged
 * cell into a second, unrequested attribute write. Keep its structural repair and selection
 * behavior, but reject appended transactions whose only effect is those width attrs.
 */
export function withoutAutomaticColwidthFix<P extends Plugin>(plugin: P): P {
  const appendTransaction = plugin.spec.appendTransaction
  if (!appendTransaction) return plugin
  plugin.spec.appendTransaction = (transactions, oldState, newState) => {
    const appended = appendTransaction(transactions, oldState, newState)
    if (
      appended &&
      appended.docChanged &&
      documentsDifferOnlyByColwidth(newState.doc, appended.doc)
    ) {
      return null
    }
    return appended
  }
  return plugin
}

interface DragSession {
  view: EditorView
  handle: number
  initialCell: PMNode
  targetColumn: number
  startX: number
  table: HTMLTableElement
  columns: HTMLTableColElement[]
  initialWidths: number[]
  initialColumnStyles: string[]
  initialTableWidth: string
  initialTableMinWidth: string
  minWidth: number
  handleWidth: number
  dragStarted: boolean
  previewApplied: boolean
  currentWidth: number
}

function handleDecorations(doc: PMNode, cellPosition: number): DecorationSet {
  const info = tableCellInfoAtPosition(doc, cellPosition)
  if (!info) return DecorationSet.empty
  const map = TableMap.get(info.table)
  const column = info.rect.right - 1
  if (column < 0) return DecorationSet.empty

  const decorations: Decoration[] = []
  const seen = new Set<number>()
  for (let row = 0; row < map.height; row++) {
    const offset = map.map[row * map.width + column]
    if (offset == null || seen.has(offset)) continue
    seen.add(offset)
    const rect = map.findCell(offset)
    if (rect.right - 1 !== column) continue
    const cell = info.table.nodeAt(offset)
    if (!cell) continue
    const widgetPos = info.tableStart + offset + cell.nodeSize - 1
    const handle = document.createElement('div')
    handle.className = 'column-resize-handle'
    decorations.push(Decoration.widget(widgetPos, handle))
  }
  return DecorationSet.create(doc, decorations)
}

function setActiveHandle(view: EditorView, handle: number): void {
  const current = tableColumnResizeKey.getState(view.state)
  if ((current?.activeHandle ?? -1) === handle) return
  view.dispatch(view.state.tr.setMeta(tableColumnResizeKey, { handle }))
}

function clearActiveHandle(view: EditorView): void {
  if (view.isDestroyed) return
  const current = tableColumnResizeKey.getState(view.state)?.activeHandle ?? -1
  if (current >= 0) setActiveHandle(view, -1)
}

function cellPositionForDom(view: EditorView, cell: HTMLTableCellElement): number | null {
  try {
    const $cell = cellAround(view.state.doc.resolve(view.posAtDOM(cell, 0)))
    return $cell?.pos ?? null
  } catch {
    return null
  }
}

function columnBoundaryAtPoint(
  view: EditorView,
  clientX: number,
  clientY: number,
  handleWidth: number,
): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return -1
  const hitRadius = columnResizeHitRadius(handleWidth)
  if (hitRadius <= 0) return -1
  const doc = view.dom.ownerDocument
  const elements = typeof doc.elementsFromPoint === 'function'
    ? doc.elementsFromPoint(clientX, clientY)
    : []
  const candidates: ColumnBoundaryCandidate[] = []
  const hitCells = new Set<HTMLTableCellElement>()
  for (const element of elements) {
    if (!(element instanceof Element)) continue
    const cell = element.closest<HTMLTableCellElement>('td, th')
    if (cell && view.dom.contains(cell)) hitCells.add(cell)
  }

  const addCellCandidates = (cell: HTMLTableCellElement) => {
    const rect = cell.getBoundingClientRect()
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientY < rect.top ||
      clientY > rect.bottom ||
      (Math.abs(clientX - rect.right) > hitRadius &&
        Math.abs(clientX - rect.left) > hitRadius)
    ) {
      return
    }
    const cellPosition = cellPositionForDom(view, cell)
    if (cellPosition == null) return
    const push = (position: number, edgeX: number) => {
      const targetColumn = columnEndAtCellPosition(view.state.doc, position)
      if (targetColumn == null) return
      candidates.push({
        cellPosition: position,
        targetColumn,
        edgeX,
        top: rect.top,
        bottom: rect.bottom,
      })
    }
    if (Math.abs(clientX - rect.right) <= hitRadius) {
      push(cellPosition, rect.right)
    }
    if (Math.abs(clientX - rect.left) <= hitRadius) {
      const leftPosition = leftColumnHandlePosition(view.state.doc, cellPosition)
      if (leftPosition != null) push(leftPosition, rect.left)
    }
  }

  // The common case only inspects the cell under the pointer. A target hit on the table or
  // wrapper (notably the visible line at the last column's outer edge) falls back to geometry.
  for (const cell of hitCells) addCellCandidates(cell)
  if (!hitCells.size) {
    const tables = new Map<HTMLTableElement, true>()
    const addTable = (table: HTMLTableElement | null) => {
      if (table && view.dom.contains(table)) tables.set(table, true)
    }
    for (const element of elements) {
      if (element instanceof Element) addTable(element.closest<HTMLTableElement>('table'))
    }
    for (const table of view.dom.querySelectorAll<HTMLTableElement>('table')) {
      const rect = table.getBoundingClientRect()
      if (
        clientX >= rect.left - hitRadius &&
        clientX <= rect.right + hitRadius &&
        clientY >= rect.top - 1 &&
        clientY <= rect.bottom + 1
      ) {
        addTable(table)
      }
    }
    for (const table of tables.keys()) {
      for (const cell of table.querySelectorAll<HTMLTableCellElement>('td, th')) {
        if (view.dom.contains(cell)) addCellCandidates(cell)
      }
    }
  }
  return pickColumnBoundaryAtPoint(candidates, clientX, clientY, handleWidth)?.cellPosition ?? -1
}

function handleAtPoint(
  view: EditorView,
  event: MouseEvent,
  handleWidth: number,
): number {
  if (!view.editable || event.buttons !== 0) return -1
  return columnBoundaryAtPoint(view, event.clientX, event.clientY, handleWidth)
}

function tableDomForCell(view: EditorView, cellPosition: number): HTMLTableElement | null {
  try {
    const node = view.nodeDOM(cellPosition)
    const element = node instanceof Element ? node : node?.parentElement ?? null
    const cell = element?.closest<HTMLTableCellElement>('td, th') ?? null
    const table = cell?.closest('table') ?? null
    if (table && view.dom.contains(table)) return table
    const at = view.domAtPos(cellPosition + 1)
    const fallback = at.node instanceof Element ? at.node : at.node.parentElement
    return fallback?.closest('td, th')?.closest('table') ?? null
  } catch {
    return null
  }
}

function tableColumns(table: HTMLTableElement): HTMLTableColElement[] {
  const colgroup = Array.from(table.children).find(
    (child): child is HTMLTableColElement => child.tagName === 'COLGROUP',
  )
  if (!colgroup) return []
  return Array.from(colgroup.children).filter(
    (child): child is HTMLTableColElement => child.tagName === 'COL',
  )
}

function renderedWidths(columns: HTMLTableColElement[], expected: number): number[] | null {
  if (columns.length !== expected) return null
  const widths = columns.map((column) => column.getBoundingClientRect().width)
  if (!widths.every((width) => Number.isFinite(width) && width > 0)) return null
  return widths
}

function restorePreview(session: DragSession): void {
  if (!session.previewApplied) return
  session.columns.forEach((column, index) => {
    column.style.width = session.initialColumnStyles[index] ?? ''
  })
  session.table.style.width = session.initialTableWidth
  session.table.style.minWidth = session.initialTableMinWidth
  session.previewApplied = false
}

function applyPreview(session: DragSession, plan: ColumnResizePlan): void {
  if (!plan.changed) {
    restorePreview(session)
    session.currentWidth = plan.targetWidth
    return
  }
  const column = session.columns[plan.targetColumn]
  if (!column) return
  column.style.width = `${plan.targetWidth}px`
  session.table.style.width = `${plan.tableWidth}px`
  session.table.style.minWidth = ''
  session.previewApplied = true
  session.currentWidth = plan.targetWidth
}

function stopDragListeners(session: DragSession): void {
  const win = session.view.dom.ownerDocument.defaultView ?? window
  win.removeEventListener('mousemove', onDragMove, true)
  win.removeEventListener('mouseup', onDragEnd, true)
  win.removeEventListener('blur', onDragBlur)
  win.removeEventListener('keydown', onDragKeyDown, true)
}

let activeDrag: DragSession | null = null

function cancelDrag(): void {
  const session = activeDrag
  if (!session) return
  activeDrag = null
  stopDragListeners(session)
  restorePreview(session)
}

function commitDrag(session: DragSession): void {
  const view = session.view
  if (
    view.state.doc.nodeAt(session.handle) !== session.initialCell ||
    session.targetColumn !== columnEndAtCellPosition(view.state.doc, session.handle) ||
    !session.table.isConnected ||
    session.currentWidth === session.initialWidths[session.targetColumn]
  ) {
    restorePreview(session)
    return
  }

  const info = tableCellInfoAtPosition(view.state.doc, session.handle)
  if (!info) {
    restorePreview(session)
    return
  }
  const widths = session.initialWidths.slice()
  widths[session.targetColumn] = session.currentWidth
  const updates = planTableColumnWidthUpdates(info.table, widths, session.targetColumn)
  if (!updates) {
    restorePreview(session)
    return
  }
  const transaction = view.state.tr
  for (const update of updates) {
    const position = info.tableStart + update.offset
    const cell = view.state.doc.nodeAt(position)
    if (!cell) {
      restorePreview(session)
      return
    }
    transaction.setNodeMarkup(position, undefined, {
      ...cell.attrs,
      colwidth: update.colwidth,
    })
  }
  if (!transaction.docChanged) {
    restorePreview(session)
    return
  }
  try {
    view.dispatch(transaction)
  } catch (error) {
    restorePreview(session)
    throw error
  }
}

function onDragMove(event: MouseEvent): void {
  const session = activeDrag
  if (!session) return
  if (event.buttons === 0) {
    cancelDrag()
    clearActiveHandle(session.view)
    return
  }
  const pointerDelta = event.clientX - session.startX
  if (!session.dragStarted) {
    if (!hasColumnResizeDragStarted(pointerDelta)) {
      event.preventDefault()
      return
    }
    session.dragStarted = true
  }
  const plan = planColumnResizeWidths(
    session.initialWidths,
    session.targetColumn,
    pointerDelta,
    session.minWidth,
  )
  if (!plan) return
  applyPreview(session, plan)
  event.preventDefault()
}

function onDragEnd(event: MouseEvent): void {
  if (event.type !== 'mouseup') return
  const session = activeDrag
  if (!session) return
  activeDrag = null
  stopDragListeners(session)
  commitDrag(session)
  if (session.view.isDestroyed) return
  // Keep the visible handle/cursor at the new boundary after release so the user can
  // immediately drag the same line again without moving the pointer away and back.
  const handle = session.view.editable
    ? columnBoundaryAtPoint(session.view, event.clientX, event.clientY, session.handleWidth)
    : -1
  setActiveHandle(session.view, handle)
}

function onDragBlur(): void {
  const session = activeDrag
  cancelDrag()
  if (session) clearActiveHandle(session.view)
}

function onDragKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  const session = activeDrag
  if (!session) return
  cancelDrag()
  clearActiveHandle(session.view)
  event.preventDefault()
  event.stopPropagation()
}

function startDrag(
  view: EditorView,
  event: MouseEvent,
  activeHandle: number,
  minWidth: number,
  handleWidth: number,
): boolean {
  const targetColumn = columnEndAtCellPosition(view.state.doc, activeHandle)
  const table = tableDomForCell(view, activeHandle)
  if (targetColumn == null || !table) return false
  const columns = tableColumns(table)
  let expectedColumns = 0
  const info = tableCellInfoAtPosition(view.state.doc, activeHandle)
  if (!info) return false
  const initialCell = info.table.nodeAt(info.offset)
  if (!initialCell) return false
  expectedColumns = TableMap.get(info.table).width
  const widths = renderedWidths(columns, expectedColumns)
  if (!widths) return false
  const plan = planColumnResizeWidths(widths, targetColumn, 0, minWidth)
  if (!plan) return false

  const session: DragSession = {
    view,
    handle: activeHandle,
    initialCell,
    targetColumn,
    startX: event.clientX,
    table,
    columns,
    initialWidths: widths,
    initialColumnStyles: columns.map((column) => column.style.width),
    initialTableWidth: table.style.width,
    initialTableMinWidth: table.style.minWidth,
    minWidth,
    handleWidth,
    dragStarted: false,
    previewApplied: false,
    currentWidth: widths[targetColumn] as number,
  }
  activeDrag = session
  const win = view.dom.ownerDocument.defaultView ?? window
  win.addEventListener('mousemove', onDragMove, true)
  win.addEventListener('mouseup', onDragEnd, true)
  win.addEventListener('blur', onDragBlur)
  win.addEventListener('keydown', onDragKeyDown, true)
  return true
}

export const TableColumnResize = Extension.create<TableColumnResizeOptions>({
  name: 'tableColumnResize',
  priority: TABLE_COLUMN_RESIZE_PRIORITY,

  addOptions() {
    return {
      handleWidth: 10,
      cellMinWidth: TABLE_COLUMN_RESIZE_MIN_WIDTH,
    }
  },

  addProseMirrorPlugins() {
    const options = this.options
    return [
      new Plugin<ResizePluginState>({
        key: tableColumnResizeKey,
        state: {
          init: () => ({ activeHandle: -1 }),
          apply(transaction, previous) {
            const meta = transaction.getMeta(tableColumnResizeKey) as { handle?: unknown } | undefined
            if (meta && typeof meta.handle === 'number') {
              return {
                activeHandle: Number.isInteger(meta.handle) && meta.handle >= 0 ? meta.handle : -1,
              }
            }
            if (previous.activeHandle < 0 || !transaction.docChanged) return previous
            const mapped = transaction.mapping.map(previous.activeHandle, -1)
            return {
              activeHandle: tableCellInfoAtPosition(transaction.doc, mapped) ? mapped : -1,
            }
          },
        },
        props: {
          attributes(state): Record<string, string> {
            return (tableColumnResizeKey.getState(state)?.activeHandle ?? -1) >= 0
              ? { class: 'resize-cursor' }
              : {}
          },
          decorations(state) {
            const handle = tableColumnResizeKey.getState(state)?.activeHandle ?? -1
            if (handle < 0) return DecorationSet.empty
            return handleDecorations(state.doc, handle)
          },
          handleDOMEvents: {
            mousemove(view, event) {
              if (activeDrag) return false
              const handle = handleAtPoint(view, event, options.handleWidth)
              setActiveHandle(view, handle)
              return false
            },
            mouseleave(view) {
              if (!activeDrag) setActiveHandle(view, -1)
              return false
            },
            mousedown(view, event) {
              if (!view.editable || event.button !== 0) return false
              if (activeDrag) return false
              const activeHandle = columnBoundaryAtPoint(
                view,
                event.clientX,
                event.clientY,
                options.handleWidth,
              )
              if (activeHandle < 0) return false
              if (!startDrag(view, event, activeHandle, options.cellMinWidth, options.handleWidth)) return false
              setActiveHandle(view, activeHandle)
              event.preventDefault()
              return true
            },
          },
        },
        view(view) {
          const doc = view.dom.ownerDocument
          const win = doc.defaultView
          const onDocumentMouseDown = (event: MouseEvent) => {
            if (event.button !== 0 || !view.editable || activeDrag) return
            const target = event.target
            if (!(target instanceof Node) || !view.dom.contains(target)) return
            const activeHandle = columnBoundaryAtPoint(
              view,
              event.clientX,
              event.clientY,
              options.handleWidth,
            )
            if (activeHandle < 0) return
            if (!startDrag(view, event, activeHandle, options.cellMinWidth, options.handleWidth)) return
            view.focus()
            setActiveHandle(view, activeHandle)
            event.preventDefault()
            // Capture phase runs before ProseMirror's editorProps/plugin mousedown handlers
            // and tableEditing. Stop here so cell-click correction cannot swallow the press
            // or start cell-range tracking when no hover class was set beforehand.
            event.stopPropagation()
          }
          const onFocusLost = () => {
            if (activeDrag?.view === view) cancelDrag()
            clearActiveHandle(view)
          }
          doc.addEventListener('mousedown', onDocumentMouseDown, true)
          view.dom.addEventListener('blur', onFocusLost)
          win?.addEventListener('blur', onFocusLost)
          return {
            update(updatedView) {
              if (!updatedView.editable) {
                if (activeDrag?.view === updatedView) cancelDrag()
                const current = tableColumnResizeKey.getState(updatedView.state)?.activeHandle ?? -1
                if (current >= 0) {
                  updatedView.dom.classList.remove('resize-cursor')
                  queueMicrotask(() => {
                    if (!updatedView.isDestroyed && !updatedView.editable) {
                      updatedView.dispatch(updatedView.state.tr.setMeta(tableColumnResizeKey, { handle: -1 }))
                    }
                  })
                }
              }
            },
            destroy() {
              doc.removeEventListener('mousedown', onDocumentMouseDown, true)
              view.dom.removeEventListener('blur', onFocusLost)
              win?.removeEventListener('blur', onFocusLost)
              if (activeDrag?.view === view) cancelDrag()
            },
          }
        },
      }),
    ]
  },
})
