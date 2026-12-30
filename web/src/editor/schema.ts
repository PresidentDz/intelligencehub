import { mergeAttributes, Node } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { TaskList } from '@tiptap/extension-list'
import { TaskItem } from './taskItem'
import { TaskListBehavior } from './taskList'
import { IndentHeading, IndentParagraph } from './blockIndent'
import {
  TableKit,
  Table as BaseTable,
  TableCell as BaseTableCell,
  TableHeader as BaseTableHeader,
  TableRow as BaseTableRow,
} from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import { MermaidCodeBlock } from './mermaid'
import { MentionNode } from './MentionNode'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import BoardBlock from '../components/BoardBlock.vue'
import { normalizeBgColor, normalizeTextAlign, normalizeValign } from './tableModel'
import { TextColor, TextHighlight } from './textMarks'
import { TableColumnResize, withoutAutomaticColwidthFix } from './tableColumnResizePlugin'
import { TableColumnResizeView } from './tableColumnResizeView'

/**
 * A board inside the document (PRD F-1).
 *
 * The document only stores the placeholder `<div data-type="board" data-board-id="…">`; the
 * canvas objects live in their own tables, because they cannot be part of the linear
 * document the collaboration of the text is based on (PRD §2.3).
 */
export const BoardNode = Node.create({
  name: 'board',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      boardId: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = Number(element.getAttribute('data-board-id'))
          return Number.isFinite(value) && value > 0 ? value : null
        },
        renderHTML: (attributes: Record<string, any>) =>
          attributes.boardId == null ? {} : { 'data-board-id': String(attributes.boardId) },
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="board"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'board' })]
  },

  // The plain text of a page shows that there is a board on it.
  renderText() {
    return '画板'
  },

  // Markdown keeps the placeholder, so an export and an import round trip (PRD §6.9).
  renderMarkdown: (node) => {
    const id = node.attrs?.boardId
    return id == null ? '<div data-type="board"></div>' : `<div data-type="board" data-board-id="${Number(id)}"></div>`
  },

  addNodeView() {
    return VueNodeViewRenderer(BoardBlock)
  },
})

/**
 * 表格单元格额外属性：背景色 + 水平/垂直对齐（继承原 colspan/rowspan/colwidth）。
 * 只序列化 data-* 属性：服务端 HtmlSanitizer 会剥离 style，渲染由 editor.css 的
 * `[data-bg-color]` / `[data-text-align]` / `[data-valign]` 规则驱动（PRD F-01～F-03）。
 */
const cellExtraAttrs = () => ({
  backgroundColor: {
    default: null,
    parseHTML: (element: HTMLElement) => normalizeBgColor(element.getAttribute('data-bg-color')),
    renderHTML: (attributes: Record<string, any>) => {
      const color = normalizeBgColor(attributes.backgroundColor)
      return color ? { 'data-bg-color': color } : {}
    },
  },
  textAlign: {
    default: null,
    parseHTML: (element: HTMLElement) => normalizeTextAlign(element.getAttribute('data-text-align')),
    renderHTML: (attributes: Record<string, any>) => {
      const align = normalizeTextAlign(attributes.textAlign)
      return align ? { 'data-text-align': align } : {}
    },
  },
  verticalAlign: {
    default: null,
    parseHTML: (element: HTMLElement) => normalizeValign(element.getAttribute('data-valign')),
    renderHTML: (attributes: Record<string, any>) => {
      const valign = normalizeValign(attributes.verticalAlign)
      return valign ? { 'data-valign': valign } : {}
    },
  },
  stickyColumn: {
    default: false,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-sticky-column') === 'true',
    renderHTML: (attributes: Record<string, any>) =>
      attributes.stickyColumn ? { 'data-sticky-column': 'true' } : {},
  },
})

const TableCell = BaseTableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellExtraAttrs() }
  },
})

const TableHeader = BaseTableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...cellExtraAttrs() }
  },
})

/**
 * Sticky settings are opt-in. Rows and cells carry their own flags so inserting or deleting
 * nearby rows/columns moves the sticky edge with the content. `stickyHeader` is the older
 * table-level setting kept for documents written before per-row/column sticky.
 */
const Table = BaseTable.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      serial: {
        default: false,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-serial') === 'true',
        renderHTML: (attributes: Record<string, any>) =>
          attributes.serial ? { 'data-serial': 'true' } : {},
      },
      stickyHeader: {
        default: 'none',
        parseHTML: (element: HTMLElement) => {
          const value = element.getAttribute('data-sticky-header')
          return value === 'row' || value === 'column' || value === 'both' ? value : 'none'
        },
        renderHTML: (attributes: Record<string, any>) =>
          attributes.stickyHeader === 'row' || attributes.stickyHeader === 'column' || attributes.stickyHeader === 'both'
            ? { 'data-sticky-header': attributes.stickyHeader }
            : {},
      },
    }
  },

  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map(withoutAutomaticColwidthFix)
  },
})

const TableRow = BaseTableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      stickyRow: {
        default: false,
        parseHTML: (element: HTMLElement) => element.getAttribute('data-sticky-row') === 'true',
        renderHTML: (attributes: Record<string, any>) =>
          attributes.stickyRow ? { 'data-sticky-row': 'true' } : {},
      },
      rowHeight: {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = Number.parseFloat(
            element.getAttribute('height') ||
            element.getAttribute('data-row-height') ||
            element.style.height ||
            '',
          )
          return Number.isFinite(value) ? Math.max(48, Math.round(value)) : null
        },
        renderHTML: (attributes: Record<string, any>) => {
          const height = Number(attributes.rowHeight)
          return Number.isFinite(height) && height > 0
            ? { height: String(height) }
            : {}
        },
      },
    }
  },
})

/**
 * Extensions that define the document schema. Shared by the editor and the Markdown
 * import/export so both read and write exactly the same set of nodes and marks.
 */
export const schemaExtensions = [
  StarterKit.configure({
    // Replaced by IndentParagraph / IndentHeading so flat `data-indent` is parsed and
    // serialized on every paragraph and H1-H3 block.
    heading: false,
    paragraph: false,
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['http', 'https', 'mailto'] },
    // Replaced by MermaidCodeBlock, which renders ```mermaid fences as diagrams.
    codeBlock: false,
  }),
  IndentParagraph,
  IndentHeading.configure({ levels: [1, 2, 3] }),
  MermaidCodeBlock,
  MentionNode,
  BoardNode,
  Image.configure({ inline: true, resize: { enabled: true, alwaysPreserveAspectRatio: true } }),
  TaskList,
  TaskItem.configure({
    nested: true,
    a11y: {
      checkboxLabel: (node, checked) => {
        const text = node.firstChild?.textContent.trim() || '空任务'
        return `${checked ? '取消完成' : '完成任务'}：${text}`
      },
    },
  }),
  TaskListBehavior,
  TextColor,
  TextHighlight,
  TableKit.configure({
    table: false,
    tableCell: false,
    tableHeader: false,
    tableRow: false,
  }),
  // The stock prosemirror-tables plugin rewrites the colgroup and commits on every mouseup,
  // even when the pointer did not move. Our replacement defers all DOM/document changes
  // until a real width change while retaining the same table schema and TableView.
  Table.configure({
    resizable: false,
    handleWidth: 10,
    cellMinWidth: 48,
    View: TableColumnResizeView,
  }),
  TableColumnResize.configure({ handleWidth: 10, cellMinWidth: 48 }),
  TableCell,
  TableHeader,
  TableRow,
  Markdown,
]
