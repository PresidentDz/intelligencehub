import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'
import { TableMap, cellAround } from '@tiptap/pm/tables'

import {
  TABLE_COLUMN_RESIZE_MIN_WIDTH,
  columnEndAtCellPosition,
  documentsDifferOnlyByColwidth,
  leftColumnHandlePosition,
  planColumnResizeWidths,
  planTableColumnWidthUpdates,
  tableCellInfoAtPosition,
  type ColumnResizePlan,
} from './tableColumnResize'

export interface TableColumnResizeOptions {
  handleWidth: number
  cellMinWidth: number
}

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
  targetColumn: number
  startX: number
  table: HTMLTableElement
  columns: HTMLTableColElement[]
  initialWidths: number[]
  initialColumnStyles: string[]
  initialTableWidth: string
  initialTableMinWidth: string
  minWidth: number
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
  for (let row = 0; row < map.height; row++) {
    const index = row * map.width + column
    const offset = map.map[index]
    if (
      offset == null ||
      (column !== map.width - 1 && map.map[index] === map.map[index + 1]) ||
      (row > 0 && map.map[index] === map.map[index - map.width])
    ) {
      continue
    }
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

function cellPositionForDom(view: EditorView, cell: HTMLTableCellElement): number | null {
  try {
    const $cell = cellAround(view.state.doc.resolve(view.posAtDOM(cell, 0)))
    return $cell?.pos ?? null
  } catch {
    return null
  }
}

function handleAtPoint(
  view: EditorView,
  event: MouseEvent,
  handleWidth: number,
): number {
  if (!view.editable || event.buttons !== 0) return -1
  const target = event.target instanceof Element ? event.target : null
  const cell = target?.closest<HTMLTableCellElement>('td, th') ?? null
  if (!cell || !view.dom.contains(cell)) return -1
  const rect = cell.getBoundingClientRect()
  const nearLeft = event.clientX - rect.left <= handleWidth
  const nearRight = rect.right - event.clientX <= handleWidth
  if (!nearLeft && !nearRight) return -1
  const cellPosition = cellPositionForDom(view, cell)
  if (cellPosition == null) return -1
  return nearLeft
    ? (leftColumnHandlePosition(view.state.doc, cellPosition) ?? -1)
    : cellPosition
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
  const currentHandle = tableColumnResizeKey.getState(view.state)?.activeHandle ?? -1
  if (
    currentHandle !== session.handle ||
    session.targetColumn !== columnEndAtCellPosition(view.state.doc, currentHandle) ||
    !session.table.isConnected ||
    session.currentWidth === session.initialWidths[session.targetColumn]
  ) {
    restorePreview(session)
    return
  }

  const info = tableCellInfoAtPosition(view.state.doc, currentHandle)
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
    return
  }
  const plan = planColumnResizeWidths(
    session.initialWidths,
    session.targetColumn,
    event.clientX - session.startX,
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
}

function onDragBlur(): void {
  cancelDrag()
}

function startDrag(
  view: EditorView,
  event: MouseEvent,
  activeHandle: number,
  minWidth: number,
): void {
  const targetColumn = columnEndAtCellPosition(view.state.doc, activeHandle)
  const table = tableDomForCell(view, activeHandle)
  if (targetColumn == null || !table) return
  const columns = tableColumns(table)
  let expectedColumns = 0
  const info = tableCellInfoAtPosition(view.state.doc, activeHandle)
  if (!info) return
  expectedColumns = TableMap.get(info.table).width
  const widths = renderedWidths(columns, expectedColumns)
  if (!widths) return
  const plan = planColumnResizeWidths(widths, targetColumn, 0, minWidth)
  if (!plan) return

  const session: DragSession = {
    view,
    handle: activeHandle,
    targetColumn,
    startX: event.clientX,
    table,
    columns,
    initialWidths: widths,
    initialColumnStyles: columns.map((column) => column.style.width),
    initialTableWidth: table.style.width,
    initialTableMinWidth: table.style.minWidth,
    minWidth,
    previewApplied: false,
    currentWidth: widths[targetColumn] as number,
  }
  activeDrag = session
  const win = view.dom.ownerDocument.defaultView ?? window
  win.addEventListener('mousemove', onDragMove, true)
  win.addEventListener('mouseup', onDragEnd, true)
  win.addEventListener('blur', onDragBlur)
}

export const TableColumnResize = Extension.create<TableColumnResizeOptions>({
  name: 'tableColumnResize',

  addOptions() {
    return {
      handleWidth: 6,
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
              const activeHandle = tableColumnResizeKey.getState(view.state)?.activeHandle ?? -1
              if (activeHandle < 0 || activeDrag) return false
              event.preventDefault()
              startDrag(view, event, activeHandle, options.cellMinWidth)
              return true
            },
          },
        },
        view(view) {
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
              if (activeDrag?.view === view) cancelDrag()
            },
          }
        },
      }),
    ]
  },
})
