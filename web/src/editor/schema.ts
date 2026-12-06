import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import {
  TableKit,
  TableCell as BaseTableCell,
  TableHeader as BaseTableHeader,
  TableRow as BaseTableRow,
} from '@tiptap/extension-table'
import { Markdown } from '@tiptap/markdown'
import { MermaidCodeBlock } from './mermaid'
import { MentionNode } from './MentionNode'

/** 表格单元格额外属性：背景色 + 文字对齐（继承原 colspan/rowspan/colwidth）。 */
const cellExtraAttrs = () => ({
  backgroundColor: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-bg-color'),
    renderHTML: (attributes: Record<string, any>) =>
      attributes.backgroundColor ? { 'data-bg-color': attributes.backgroundColor, style: `background-color:${attributes.backgroundColor}` } : {},
  },
  textAlign: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute('data-text-align'),
    renderHTML: (attributes: Record<string, any>) =>
      attributes.textAlign ? { 'data-text-align': attributes.textAlign } : {},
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

const TableRow = BaseTableRow.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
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
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: true, defaultProtocol: 'https', protocols: ['http', 'https', 'mailto'] },
    // Replaced by MermaidCodeBlock, which renders ```mermaid fences as diagrams.
    codeBlock: false,
  }),
  MermaidCodeBlock,
  MentionNode,
  Image.configure({ inline: true, resize: { enabled: true, alwaysPreserveAspectRatio: true } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  TableKit.configure({
    table: { resizable: true, handleWidth: 6, cellMinWidth: 48 },
    tableCell: false,
    tableHeader: false,
    tableRow: false,
  }),
  TableCell,
  TableHeader,
  TableRow,
  Markdown,
]
