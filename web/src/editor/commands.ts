import type { Editor, Range } from '@tiptap/vue-3'
import { tableCellContextForSelection } from './tableCommands'
import type { CellBlockType } from './tableTextBlocks'

export interface TableSize {
  rows: number
  cols: number
}

export type BlockCommandIcon =
  | 'text'
  | 'heading-1'
  | 'heading-2'
  | 'heading-3'
  | 'bullet-list'
  | 'ordered-list'
  | 'task'
  | 'quote'
  | 'code'
  | 'divider'
  | 'table'
  | 'image'
  | 'board'

export interface BlockCommand {
  title: string
  hint: string
  icon: BlockCommandIcon
  /** Extra search terms, e.g. markdown shortcuts and pinyin initials. */
  keywords: string[]
  /** Render an inline size picker before running the command. */
  picker?: 'table'
  /** Filled in by the picker when the command is confirmed. */
  tableSize?: TableSize
  /** Text block type when the command runs inside a table cell (U-2=A). */
  cellTarget?: CellBlockType
  run: (editor: Editor, range: Range, tableSize?: TableSize) => void
}

/** Opens a file picker and resolves with the chosen image, or null if cancelled. */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/png,image/jpeg,image/gif,image/webp'
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

export function blockCommands(
  insertImage: (editor: Editor) => void,
  insertBoard: (editor: Editor) => void,
): BlockCommand[] {
  const chain = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range)
  return [
    { title: '正文', hint: '普通段落', icon: 'text', keywords: ['text', 'p', 'zw'], cellTarget: 'paragraph', run: (e, r) => chain(e, r).setParagraph().run() },
    { title: '一级标题', hint: '#', icon: 'heading-1', keywords: ['h1', 'heading', 'bt'], cellTarget: 'heading1', run: (e, r) => chain(e, r).setHeading({ level: 1 }).run() },
    { title: '二级标题', hint: '##', icon: 'heading-2', keywords: ['h2', 'heading', 'bt'], cellTarget: 'heading2', run: (e, r) => chain(e, r).setHeading({ level: 2 }).run() },
    { title: '三级标题', hint: '###', icon: 'heading-3', keywords: ['h3', 'heading', 'bt'], cellTarget: 'heading3', run: (e, r) => chain(e, r).setHeading({ level: 3 }).run() },
    { title: '无序列表', hint: '-', icon: 'bullet-list', keywords: ['ul', 'bullet', 'list', 'lb'], cellTarget: 'bulletList', run: (e, r) => chain(e, r).toggleBulletList().run() },
    { title: '有序列表', hint: '1.', icon: 'ordered-list', keywords: ['ol', 'ordered', 'list', 'lb'], cellTarget: 'orderedList', run: (e, r) => chain(e, r).toggleOrderedList().run() },
    { title: '待办列表', hint: '[]', icon: 'task', keywords: ['todo', 'task', 'check', 'db'], cellTarget: 'taskList', run: (e, r) => chain(e, r).toggleTaskList().run() },
    { title: '引用', hint: '>', icon: 'quote', keywords: ['quote', 'blockquote', 'yy'], cellTarget: 'blockquote', run: (e, r) => chain(e, r).toggleBlockquote().run() },
    { title: '代码块', hint: '```', icon: 'code', keywords: ['code', 'pre', 'dm'], cellTarget: 'codeBlock', run: (e, r) => chain(e, r).toggleCodeBlock().run() },
    { title: '分割线', hint: '---', icon: 'divider', keywords: ['hr', 'divider', 'line', 'fgx'], cellTarget: 'horizontalRule', run: (e, r) => chain(e, r).setHorizontalRule().run() },
    {
      title: '表格', hint: '选择行列', icon: 'table', keywords: ['table', 'bg'], picker: 'table',
      run: (e, r, size = { rows: 3, cols: 3 }) => {
        // Nested tables are not allowed inside a cell (PRD F-19).
        if (tableCellContextForSelection(e.state)) return
        chain(e, r).insertTable({ rows: size.rows, cols: size.cols, withHeaderRow: false }).run()
      },
    },
    {
      title: '图片', hint: '上传图片', icon: 'image', keywords: ['image', 'img', 'picture', 'tp'],
      run: (e, r) => {
        chain(e, r).run()
        insertImage(e)
      },
    },
    {
      title: '画板', hint: '插入画布', icon: 'board', keywords: ['board', 'huaban', 'hb', 'canvas', 'huabu'],
      run: (e, r) => {
        chain(e, r).run()
        insertBoard(e)
      },
    },
  ]
}

export function filterCommands(commands: BlockCommand[], query: string): BlockCommand[] {
  const q = query.trim().toLowerCase()
  if (!q) return commands
  return commands.filter((c) => c.title.includes(q) || c.keywords.some((k) => k.startsWith(q)))
}

/**
 * Inside a table cell the `/` and `+` menus only keep text-block commands
 * (U-2=A: 正文/H1-H3/无序/有序/待办/引用/代码块/分割线); table, image and board are hidden.
 */
export function commandsForTableCellContext(
  commands: BlockCommand[],
  inTableCell: boolean,
): BlockCommand[] {
  if (!inTableCell) return commands
  return commands.filter((command) => command.cellTarget != null)
}
