import type { Node as PMNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'
import { TableView } from '@tiptap/extension-table'

/**
 * Tiptap's stock updateColumns writes `min-width` for a column without `colwidth` but never
 * clears a width left by an earlier resize preview. Undo therefore restores the document
 * while leaving the rendered column at the dragged width. This complete synchronizer sets
 * both properties on every update, keeping preview, commit and undo visually identical.
 */
function syncColumns(
  node: PMNode,
  colgroup: HTMLTableColElement,
  table: HTMLTableElement,
  minWidth: number,
): void {
  let totalWidth = 0
  let fixedWidth = true
  let next = colgroup.firstChild
  const row = node.firstChild
  if (row) {
    for (let index = 0, column = 0; index < row.childCount; index++) {
      const { colspan, colwidth } = row.child(index).attrs
      for (let offset = 0; offset < colspan; offset++, column++) {
        const rawWidth = colwidth?.[offset]
        const width = typeof rawWidth === 'number' && Number.isFinite(rawWidth) && rawWidth > 0
          ? Math.max(minWidth, rawWidth)
          : null
        let col = next as HTMLTableColElement | null
        if (!col) {
          col = colgroup.ownerDocument.createElement('col')
          colgroup.appendChild(col)
        } else {
          next = next?.nextSibling ?? null
        }
        col.style.width = width == null ? '' : `${width}px`
        col.style.minWidth = width == null ? `${minWidth}px` : ''
        totalWidth += width ?? minWidth
        if (width == null) fixedWidth = false
      }
    }
  }
  while (next) {
    const after = next.nextSibling
    next.parentNode?.removeChild(next)
    next = after
  }

  const hasUserWidth: boolean = typeof node.attrs.style === 'string' &&
    /\bwidth\s*:/i.test(node.attrs.style)
  if (fixedWidth && !hasUserWidth) {
    table.style.width = `${totalWidth}px`
    table.style.minWidth = ''
  } else {
    table.style.width = ''
    table.style.minWidth = `${totalWidth}px`
  }
}

export class TableColumnResizeView extends TableView {
  constructor(
    node: PMNode,
    cellMinWidth: number,
    view?: EditorView,
    HTMLAttributes: Record<string, any> = {},
  ) {
    super(node, cellMinWidth, view, HTMLAttributes)
    syncColumns(node, this.colgroup, this.table, cellMinWidth)
  }

  update(node: PMNode): boolean {
    if (!node.sameMarkup(this.node)) return false
    this.node = node
    syncColumns(node, this.colgroup, this.table, this.cellMinWidth)
    return true
  }
}
