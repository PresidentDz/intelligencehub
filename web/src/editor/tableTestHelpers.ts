/**
 * Shared ProseMirror schema and builders for the T6 table tests (Node, no DOM). Mirrors
 * the Tiptap table node names/attrs used by `schema.ts` closely enough to exercise the
 * real commands, paste application and history.
 */
import { Schema, type Node as PMNode } from '@tiptap/pm/model'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { CellSelection, TableMap } from '@tiptap/pm/tables'
import { closeHistory, history, undo, redo } from '@tiptap/pm/history'

export function createTableTestSchema(): Schema {
  return new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: {
        group: 'block',
        content: 'inline*',
        parseDOM: [{ tag: 'p' }],
        toDOM: () => ['p', 0],
      },
      text: { group: 'inline' },
      strong: {
        group: 'inline',
        inline: true,
        parseDOM: [{ tag: 'strong' }],
        toDOM: () => ['strong', 0],
      },
      table: {
        group: 'block',
        content: 'tableRow+',
        tableRole: 'table',
        attrs: {
          serial: { default: false },
          stickyHeader: { default: 'none' },
        },
        parseDOM: [{ tag: 'table' }],
        toDOM: () => ['table', ['tbody', 0]],
      },
      tableRow: {
        content: '(tableCell | tableHeader)*',
        tableRole: 'row',
        attrs: {
          stickyRow: { default: false },
          rowHeight: { default: null },
        },
        parseDOM: [{ tag: 'tr' }],
        toDOM: () => ['tr', 0],
      },
      tableCell: {
        content: 'block+',
        tableRole: 'cell',
        attrs: {
          colspan: { default: 1 },
          rowspan: { default: 1 },
          colwidth: { default: null },
          backgroundColor: { default: null },
          textAlign: { default: null },
          verticalAlign: { default: null },
          stickyColumn: { default: false },
        },
        parseDOM: [{ tag: 'td' }],
        toDOM: () => ['td', 0],
      },
      tableHeader: {
        content: 'block+',
        tableRole: 'header_cell',
        attrs: {
          colspan: { default: 1 },
          rowspan: { default: 1 },
          colwidth: { default: null },
          backgroundColor: { default: null },
          textAlign: { default: null },
          verticalAlign: { default: null },
          stickyColumn: { default: false },
        },
        parseDOM: [{ tag: 'th' }],
        toDOM: () => ['th', 0],
      },
    },
  })
}

export const tableTestSchema = createTableTestSchema()

export interface TestCellSpec {
  text?: string | string[]
  header?: boolean
  colspan?: number
  rowspan?: number
  colwidth?: number[] | null
  backgroundColor?: string | null
  textAlign?: string | null
  verticalAlign?: string | null
  stickyColumn?: boolean
}

export type TestCellEntry = TestCellSpec | string | string[]

export function buildTable(
  rows: TestCellEntry[][],
  options: { serial?: boolean; rowAttrs?: Record<string, unknown>[] } = {},
): PMNode {
  const schema = tableTestSchema
  const rowNodes = rows.map((row, rowIndex) => {
    const cells = row.map((entry) => {
      const spec: TestCellSpec = typeof entry === 'string'
        ? { text: entry }
        : Array.isArray(entry)
          ? { text: entry }
          : entry
      const name = spec.header ? 'tableHeader' : 'tableCell'
      const type = schema.nodes[name]
      const paragraphs = spec.text == null
        ? ['']
        : Array.isArray(spec.text)
          ? spec.text
          : [spec.text]
      const content = paragraphs.map((text) => (
        text ? schema.nodes.paragraph.create(null, schema.text(text)) : schema.nodes.paragraph.create()
      ))
      const attrs: Record<string, unknown> = {
        colspan: spec.colspan ?? 1,
        rowspan: spec.rowspan ?? 1,
        colwidth: spec.colwidth ?? null,
        backgroundColor: spec.backgroundColor ?? null,
        textAlign: spec.textAlign ?? null,
        verticalAlign: spec.verticalAlign ?? null,
        stickyColumn: spec.stickyColumn ?? false,
      }
      return type.create(attrs, content)
    })
    const attrs = { stickyRow: false, rowHeight: null, ...(options.rowAttrs?.[rowIndex] ?? {}) }
    return schema.nodes.tableRow.create(attrs, cells)
  })
  return schema.nodes.table.create({ serial: options.serial === true }, rowNodes)
}

export function buildDoc(...blocks: PMNode[]): PMNode {
  return tableTestSchema.nodes.doc.create(null, blocks.length ? blocks : [tableTestSchema.nodes.paragraph.create()])
}

export function createState(doc: PMNode): EditorState {
  return EditorState.create({ doc, plugins: [history()] })
}

export function applyTransaction(state: EditorState, tr: Parameters<EditorState['apply']>[0]): EditorState {
  return state.apply(tr)
}

/** Applies a command transaction as its own history group (separate user action). */
export function applyClosedTransaction(state: EditorState, tr: any): EditorState {
  closeHistory(tr)
  return state.apply(tr)
}

/** Runs a state command with a dispatch that applies the transaction as one undo step. */
export function runTableCommand(
  state: EditorState,
  command: (state: EditorState, dispatch?: (tr: any) => void) => boolean,
): { state: EditorState; handled: boolean } {
  let next = state
  const handled = command(state, (tr) => {
    next = applyClosedTransaction(state, tr)
  })
  return { state: next, handled }
}

export function undoState(state: EditorState): EditorState {
  let next = state
  undo(state, (tr) => { next = state.apply(tr) })
  return next
}

export function redoState(state: EditorState): EditorState {
  let next = state
  redo(state, (tr) => { next = state.apply(tr) })
  return next
}

export function tableAt(doc: PMNode, tablePos = 0): PMNode {
  const node = doc.nodeAt(tablePos)
  if (!node || node.type.name !== 'table') throw new Error(`No table at ${tablePos}`)
  return node
}

export function cellDocPos(tablePos: number, table: PMNode, row: number, column: number): number {
  const map = TableMap.get(table)
  return tablePos + 1 + map.positionAt(row, column, table)
}

export function cellAt(doc: PMNode, row: number, column: number, tablePos = 0): PMNode {
  const table = tableAt(doc, tablePos)
  const map = TableMap.get(table)
  const offset = map.map[row * map.width + column]
  if (offset == null) throw new Error(`No cell at ${row},${column}`)
  const node = table.nodeAt(offset)
  if (!node) throw new Error(`No cell node at ${row},${column}`)
  return node
}

export function cellParagraphTexts(cell: PMNode | null | undefined): string[] {
  if (!cell) return []
  const out: string[] = []
  cell.forEach((child) => out.push(child.textContent))
  return out
}

/** State with a CellSelection spanning the given grid rectangle (inclusive corners). */
export function selectRect(
  state: EditorState,
  rect: { top: number; left: number; bottom: number; right: number },
  tablePos = 0,
): EditorState {
  const table = tableAt(state.doc, tablePos)
  const map = TableMap.get(table)
  const anchorOffset = map.map[rect.top * map.width + rect.left]
  const headOffset = map.map[(rect.bottom - 1) * map.width + (rect.right - 1)]
  if (anchorOffset == null || headOffset == null) throw new Error('Invalid selection rect')
  const selection = CellSelection.create(state.doc, tablePos + 1 + anchorOffset, tablePos + 1 + headOffset)
  return state.apply(state.tr.setSelection(selection))
}

/** State with the caret placed at the start of the cell at (row, column). */
export function caretInCell(
  state: EditorState,
  row: number,
  column: number,
  tablePos = 0,
): EditorState {
  const table = tableAt(state.doc, tablePos)
  const cellPos = cellDocPos(tablePos, table, row, column)
  const selection = TextSelection.near(state.doc.resolve(cellPos + 1), 1)
  return state.apply(state.tr.setSelection(selection))
}
