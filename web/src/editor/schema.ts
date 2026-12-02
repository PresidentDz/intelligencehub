import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import { TaskItem, TaskList } from '@tiptap/extension-list'
import { TableKit, TableCell as BaseTableCell, TableHeader as BaseTableHeader } from '@tiptap/extension-table'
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
  TableKit.configure({ table: { resizable: true }, tableCell: false, tableHeader: false }),
  TableCell,
  TableHeader,
  Markdown,
]
