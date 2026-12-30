import type { TreePage } from '../types'

export interface TreePermissionNode extends TreePage {
  children?: TreePermissionNode[]
}

export function isNoReadAccess(page: Pick<TreePage, 'effectiveRole' | 'canRead'>): boolean {
  return page.canRead === false || page.effectiveRole === 'none'
}

export function containsNoReadAccess(node: TreePermissionNode): boolean {
  return isNoReadAccess(node) || (node.children ?? []).some(containsNoReadAccess)
}

export function createChildBlockReason(node: TreePermissionNode): string | null {
  return isNoReadAccess(node) ? '缺少该页面的编辑权限' : null
}

export function moveBlockReason(node: TreePermissionNode): string | null {
  if (isNoReadAccess(node)) return '缺少该页面的编辑权限'
  if (containsNoReadAccess(node)) return '子树包含无权限页面，不能连带移动'
  return null
}

export function deleteBlockReason(node: TreePermissionNode): string | null {
  if (isNoReadAccess(node)) return '缺少该页面的编辑权限'
  if (containsNoReadAccess(node)) return '子树包含无权限页面，不能连带删除'
  return null
}
