/**
 * The right-click context menu model (PRD F-18, AC-18).
 *
 * Pure builder: the editor resolves what was right-clicked and the current state, and the
 * `BoardContextMenu` component renders the entries. Read-only boards keep only the read
 * actions; connectors have no flip entries (B3 §8).
 */
export interface ContextMenuItem {
  kind: 'item'
  id: string
  label: string
  shortcut?: string
  disabled?: boolean
  submenu?: ContextMenuEntry[]
}

export interface ContextMenuDivider {
  kind: 'divider'
}

export type ContextMenuEntry = ContextMenuItem | ContextMenuDivider

export type ContextMenuKind = 'object' | 'connector' | 'multi' | 'blank'

export interface ContextMenuOptions {
  kind: ContextMenuKind
  readOnly?: boolean
  canPaste?: boolean
  hasStyleClipboard?: boolean
  selectedLocked?: boolean
  commentsOpen?: boolean
  quickCreateVisible?: boolean
  gridVisible?: boolean
  /** The right-clicked object is a section (PRD board-section-and-exit-view F-10..F-13). */
  section?: boolean
}

export interface ContextMenuModel {
  kind: ContextMenuKind
  items: ContextMenuEntry[]
}

const item = (
  id: string,
  label: string,
  shortcut?: string,
  extra: Partial<Omit<ContextMenuItem, 'kind' | 'id' | 'label' | 'shortcut'>> = {},
): ContextMenuItem => ({ kind: 'item', id, label, shortcut, ...extra })

const divider: ContextMenuDivider = { kind: 'divider' }

export function buildContextMenu(options: ContextMenuOptions): ContextMenuModel {
  const readOnly = !!options.readOnly
  if (options.kind === 'blank') {
    if (readOnly) {
      return {
        kind: 'blank',
        items: [
          item('toggle-comments', options.commentsOpen ? '隐藏评论' : '显示评论', 'Shift+C'),
          item('toggle-grid', options.gridVisible ? '隐藏网格' : '显示网格', 'Shift+G'),
          divider,
          item('zoom-in', '放大'),
          item('zoom-out', '缩小'),
          item('zoom-100', '缩放至 100%', '⌘0'),
          item('zoom-fit', '画布全览', 'Shift+1'),
        ],
      }
    }
    return {
      kind: 'blank',
      items: [
        item('paste', '粘贴', '⌘V', { disabled: !options.canPaste }),
        divider,
        item('toggle-comments', options.commentsOpen ? '隐藏评论' : '显示评论', 'Shift+C'),
        item('toggle-quick-create', options.quickCreateVisible ? '隐藏快捷创建' : '显示快捷创建', 'Shift+Q'),
        item('toggle-grid', options.gridVisible ? '隐藏网格' : '显示网格', 'Shift+G'),
        divider,
        item('zoom-in', '放大'),
        item('zoom-out', '缩小'),
        item('zoom-100', '缩放至 100%', '⌘0'),
        item('zoom-fit', '画布全览', 'Shift+1'),
      ],
    }
  }
  if (readOnly) {
    return {
      kind: options.kind,
      items: [
        item('copy', '复制', '⌘C'),
        item('copy-image', '复制为图片', '⌘⇧C'),
      ],
    }
  }
  if (options.section) {
    // A section menu (PRD F-10 / F-12 / F-13): copy / paste / duplicate, layer, delete (with
    // descendants) and 移除分区 (drops only the frame). Sections are created from the left
    // shelf (F-2); the multi-selection menu keeps 组合 and no 「创建分区」 entry (F-28/P1 F-22).
    return {
      kind: 'object',
      items: [
        item('copy', '复制', '⌘C'),
        item('paste', '粘贴', '⌘V', { disabled: !options.canPaste }),
        item('duplicate', '创建副本', '⌘D'),
        divider,
        item('layer', '层级', undefined, {
          submenu: [
            item('layer-up', '上移一层', '⌘⌥]'),
            item('layer-down', '下移一层', '⌘⌥['),
            item('layer-top', '置于顶层', '⌘]'),
            item('layer-bottom', '置于底层', '⌘['),
          ],
        }),
        divider,
        item('delete', '删除', '⌫'),
        item('remove-section', '移除分区'),
      ],
    }
  }
  if (options.kind === 'multi') {
    // PRD F-28: the multi-selection `···` menu has 组合 and no 「创建分区」 entry; a section
    // is inserted from the left shelf's 分区 button (PRD board-section-and-exit-view AC-2).
    return {
      kind: 'multi',
      items: [
        item('copy', '复制', '⌘C'),
        item('copy-image', '复制为图片', '⌘⇧C'),
        item('paste', '粘贴', '⌘V', { disabled: !options.canPaste }),
        item('duplicate', '创建副本', '⌘D'),
        divider,
        item('group', '组合', '⌘G'),
        divider,
        item('layer', '层级', undefined, {
          submenu: [
            item('layer-up', '上移一层', '⌘⌥]'),
            item('layer-down', '下移一层', '⌘⌥['),
            item('layer-top', '置于顶层', '⌘]'),
            item('layer-bottom', '置于底层', '⌘['),
          ],
        }),
        item('rotate', '旋转', undefined, {
          submenu: [
            item('rotate-cw', '顺时针旋转 90°'),
            item('rotate-ccw', '逆时针旋转 90°'),
            item('rotate-180', '旋转 180°'),
          ],
        }),
        item('lock', options.selectedLocked ? '解锁' : '锁定', '⌘⌥L'),
        item('delete', '删除', '⌫'),
      ],
    }
  }
  const entries: ContextMenuEntry[] = [
    item('copy', '复制', '⌘C'),
    item('copy-image', '复制为图片', '⌘⇧C'),
    item('paste', '粘贴', '⌘V', { disabled: !options.canPaste }),
    item('duplicate', '创建副本', '⌘D'),
    divider,
    item('layer', '层级', undefined, {
      submenu: [
        item('layer-up', '上移一层', '⌘⌥]'),
        item('layer-down', '下移一层', '⌘⌥['),
        item('layer-top', '置于顶层', '⌘]'),
        item('layer-bottom', '置于底层', '⌘['),
      ],
    }),
    divider,
    item('copy-style', '复制样式', '⌘⌥C'),
    item('paste-style', '粘贴样式', '⌘⌥V', { disabled: !options.hasStyleClipboard }),
  ]
  if (options.kind !== 'connector') {
    entries.push(
      item('flip-h', '水平翻转', 'Shift+H'),
      item('flip-v', '垂直翻转', 'Shift+V'),
    )
  }
  entries.push(
    item('rotate', '旋转', undefined, {
      submenu: [
        item('rotate-cw', '顺时针旋转 90°'),
        item('rotate-ccw', '逆时针旋转 90°'),
        item('rotate-180', '旋转 180°'),
      ],
    }),
    item('lock', options.selectedLocked ? '解锁' : '锁定', '⌘⌥L'),
    item('delete', '删除', '⌫'),
  )
  return { kind: options.kind, items: entries }
}

/** Flattens the visible entries (used by tests and keyboard navigation checks). */
export function flattenMenuEntries(entries: readonly ContextMenuEntry[]): ContextMenuItem[] {
  const out: ContextMenuItem[] = []
  for (const entry of entries) {
    if (entry.kind !== 'item') continue
    out.push(entry)
    if (entry.submenu) out.push(...flattenMenuEntries(entry.submenu))
  }
  return out
}
