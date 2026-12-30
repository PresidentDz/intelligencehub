import type {
  CollaboratorItem,
  OperationCategory,
  OperationItem,
  PageAccessCan,
  PagePermissionSettings,
  PageRoleValue,
  PageSettingRole,
} from './types'

export const PAGE_ROLE_ORDER: Record<PageRoleValue, number> = {
  none: 0,
  read: 1,
  edit: 2,
  manage: 3,
}

export const PAGE_ROLE_LABEL: Record<PageRoleValue, string> = {
  manage: '可管理',
  edit: '可编辑',
  read: '可阅读',
  none: '无权限',
}

export const PAGE_SETTING_ROLE_LABEL: Record<PageSettingRole, string> = {
  read: '可阅读的用户',
  edit: '可编辑的用户',
  manage: '可管理的用户',
}

export const PAGE_SETTING_OPTIONS: { value: PageSettingRole; label: string }[] = [
  { value: 'read', label: '可阅读的用户' },
  { value: 'edit', label: '可编辑的用户' },
  { value: 'manage', label: '可管理的用户' },
]

export const COLLABORATOR_ROLE_OPTIONS: { value: PageRoleValue; label: string }[] = [
  { value: 'manage', label: '可管理' },
  { value: 'edit', label: '可编辑' },
  { value: 'read', label: '可阅读' },
  { value: 'none', label: '无权限' },
]

export const ADD_ROLE_OPTIONS: { value: PageSettingRole; label: string }[] = [
  { value: 'read', label: '可阅读' },
  { value: 'edit', label: '可编辑' },
  { value: 'manage', label: '可管理' },
]

export interface AudienceAvatarIdentity {
  name: string
  showAvatar?: boolean
  avatarMode?: 'initials' | 'generic' | string
  avatarText?: string
}

export function audienceAvatarIsGeneric(identity: AudienceAvatarIdentity): boolean {
  return identity.showAvatar === false || identity.avatarMode === 'generic'
}

export function audienceAvatarText(identity: AudienceAvatarIdentity): string {
  if (audienceAvatarIsGeneric(identity)) return '👤'
  const fromServer = identity.avatarText?.trim()
  if (fromServer) return fromServer
  return Array.from((identity.name || '?').trim())[0] || '?'
}

const SOURCE_LABELS: Record<string, string> = {
  system_admin: '系统管理员',
  owner: '页面所有者',
  space_admin: '空间管理员',
  page: '页面级权限',
  ancestor: '继承自父级',
  space: '空间角色',
  public: '公开空间默认访问',
  none: '无权限',
}

export function pageRoleAtLeast(role: PageRoleValue, min: PageRoleValue): boolean {
  return PAGE_ROLE_ORDER[role] >= PAGE_ROLE_ORDER[min]
}

export function pageRoleLabel(role: PageRoleValue | string | null | undefined): string {
  if (!role) return '无权限'
  return PAGE_ROLE_LABEL[role as PageRoleValue] ?? String(role)
}

export function permissionSourceLabel(source: string | null | undefined): string {
  if (!source) return '未知来源'
  return SOURCE_LABELS[source] ?? source
}

export function settingRoleLabel(role: PageSettingRole | string | null | undefined): string {
  if (!role) return ''
  return PAGE_SETTING_ROLE_LABEL[role as PageSettingRole] ?? String(role)
}

export function collaboratorSourceText(item: CollaboratorItem): string {
  if (item.pageOwner) return '页面所有者'
  if (item.systemAdmin) return '系统管理员'
  if (item.spaceAdmin) return '空间管理员'
  if (item.source === 'ancestor') {
    return item.inheritedFromPageTitle
      ? `继承自父级「${item.inheritedFromPageTitle}」`
      : '继承自父级页面'
  }
  if (item.source === 'page') {
    return item.explicit ? '页面级显式权限' : '页面级权限'
  }
  if (item.source === 'public') return '公开空间默认访问'
  if (item.source === 'space') return '继承自空间角色'
  if (item.source === 'none') return '无访问权限'
  return permissionSourceLabel(item.source)
}

export function collaboratorPropagationText(item: CollaboratorItem): string {
  if (item.explicit) return item.includeDescendants ? '同时作用于子页面' : '仅作用于本页'
  if (item.source === 'ancestor') return '来自祖先页面的传播规则'
  return ''
}

export type CollaboratorGroupKey =
  | 'owner'
  | 'system_admin'
  | 'space_admin'
  | 'page'
  | 'ancestor'
  | 'space'

export const COLLABORATOR_GROUP_TITLES: Record<CollaboratorGroupKey, string> = {
  owner: '页面所有者',
  system_admin: '系统管理员',
  space_admin: '空间管理员',
  page: '页面级协作者',
  ancestor: '继承自父级',
  space: '空间成员（继承空间角色）',
}

export function collaboratorGroupKey(item: CollaboratorItem): CollaboratorGroupKey {
  if (item.pageOwner) return 'owner'
  if (item.systemAdmin) return 'system_admin'
  if (item.spaceAdmin) return 'space_admin'
  if (item.explicit && item.source === 'page') return 'page'
  if (item.source === 'ancestor') return 'ancestor'
  return 'space'
}

export interface CollaboratorGroup {
  key: CollaboratorGroupKey
  title: string
  items: CollaboratorItem[]
}

export function groupCollaborators(items: CollaboratorItem[]): CollaboratorGroup[] {
  const order: CollaboratorGroupKey[] = ['owner', 'system_admin', 'space_admin', 'page', 'ancestor', 'space']
  const buckets = new Map<CollaboratorGroupKey, CollaboratorItem[]>()
  const seen = new Set<number>()
  for (const item of items) {
    if (seen.has(item.userId)) continue
    seen.add(item.userId)
    const key = collaboratorGroupKey(item)
    const list = buckets.get(key) ?? []
    list.push(item)
    buckets.set(key, list)
  }
  return order
    .filter((key) => (buckets.get(key) ?? []).length > 0)
    .map((key) => ({ key, title: COLLABORATOR_GROUP_TITLES[key], items: buckets.get(key) ?? [] }))
}

export function accessCan(
  access: { can?: Partial<PageAccessCan> } | null | undefined,
  key: keyof PageAccessCan,
  fallback: boolean,
): boolean {
  return access?.can?.[key] ?? fallback
}

export const OPERATION_FILTERS: { key: OperationCategory; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'share', label: '分享授权' },
  { key: 'duplicate', label: '创建副本' },
  { key: 'download', label: '下载' },
  { key: 'permission', label: '权限设置变更' },
]

const OPERATION_ACTION_LABELS: Record<string, string> = {
  add_collaborator: '添加协作者',
  update_collaborator: '修改协作者权限',
  deny_collaborator: '设为无权限',
  restore_inheritance: '恢复继承',
  update_permission_settings: '修改权限设置',
  transfer_owner: '转移所有权',
  copy: '复制内容',
  print: '打印文档',
  export: '导出文档',
  download: '下载文件',
}

export function operationActionLabel(action: string | null | undefined): string {
  if (!action) return '未知操作'
  return OPERATION_ACTION_LABELS[action] ?? action
}

const OPERATION_SUMMARY_FIELDS: { key: keyof PagePermissionSettings; label: string }[] = [
  { key: 'collaboratorMinRole', label: '协作者管理' },
  { key: 'copyMinRole', label: '复制内容' },
  { key: 'exportMinRole', label: '副本/打印/下载/导出' },
  { key: 'commentMinRole', label: '评论' },
  { key: 'audienceMinRole', label: '查看身份头像' },
]

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function stringValue(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return ''
  }
}

export function operationSummary(item: OperationItem): string {
  const before = asRecord(item.before)
  const after = asRecord(item.after)
  const detail = asRecord(item.detail)
  switch (item.action) {
    case 'add_collaborator':
    case 'update_collaborator':
    case 'deny_collaborator': {
      const beforeRole = before?.role != null ? pageRoleLabel(stringValue(before.role)) : ''
      const afterRole = after?.role != null ? pageRoleLabel(stringValue(after.role)) : ''
      const propagate = after?.includeDescendants ?? detail?.includeDescendants
      const scope = typeof propagate === 'boolean' ? (propagate ? '，同时作用于子页面' : '，仅作用于本页') : ''
      if (!beforeRole && afterRole) return `设为「${afterRole}」${scope}`
      if (beforeRole && afterRole && beforeRole !== afterRole) return `由「${beforeRole}」改为「${afterRole}」${scope}`
      if (afterRole) return `权限保持「${afterRole}」${scope}`
      return fallbackOperationSummary(item)
    }
    case 'restore_inheritance': {
      const removed = before?.role != null ? `移除页面级「${pageRoleLabel(stringValue(before.role))}」，` : ''
      const effective = after?.effectiveRole != null ? pageRoleLabel(stringValue(after.effectiveRole)) : ''
      const source = after?.source != null ? permissionSourceLabel(stringValue(after.source)) : ''
      if (effective) return `${removed}恢复为${source}「${effective}」`
      return removed ? `${removed}恢复继承` : '恢复继承'
    }
    case 'update_permission_settings': {
      const changes: string[] = []
      for (const field of OPERATION_SUMMARY_FIELDS) {
        const from = before?.[field.key]
        const to = after?.[field.key]
        if (from != null && to != null && from !== to) {
          changes.push(`${field.label}：${settingRoleLabel(stringValue(from))} → ${settingRoleLabel(stringValue(to))}`)
        }
      }
      return changes.length ? changes.join('；') : '权限设置未变更'
    }
    case 'transfer_owner': {
      const target = item.targetLabel || (detail?.newOwnerId != null ? `用户 #${stringValue(detail.newOwnerId)}` : '新所有者')
      const role = after?.previousOwnerRole != null
        ? `；原所有者保留「${pageRoleLabel(stringValue(after.previousOwnerRole))}」`
        : ''
      return `所有者变更为「${target}」${role}`
    }
    case 'copy':
      return '复制正文（纯文本）'
    case 'print':
      return '打印文档（HTML）'
    case 'export': {
      const format = detail?.format != null ? `格式 ${stringValue(detail.format)}` : ''
      const scope = detail?.scope != null ? `范围 ${stringValue(detail.scope)}` : ''
      const count = detail?.pageCount != null ? `，共 ${stringValue(detail.pageCount)} 页` : ''
      return [scope, format].filter(Boolean).join('，') + count || '导出文档'
    }
    case 'download': {
      const file = detail?.fileName != null ? `文件「${stringValue(detail.fileName)}」` : '附件'
      const count = detail?.count != null && Number(detail.count) > 1 ? `，共 ${stringValue(detail.count)} 个` : ''
      return `下载${file}${count}`
    }
    default:
      return fallbackOperationSummary(item)
  }
}

function fallbackOperationSummary(item: OperationItem): string {
  if (item.beforeValue && item.afterValue) return `${item.beforeValue} → ${item.afterValue}`
  if (item.afterValue) return item.afterValue
  if (item.detail) return stringValue(item.detail)
  return '—'
}

export function formatBytes(bytes: number | null | undefined): string {
  const value = Number(bytes) || 0
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`
  return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

export function canFromLegacyRole(role: 'admin' | 'editor' | 'reader' | null | undefined): PageRoleValue {
  if (role === 'admin') return 'manage'
  if (role === 'editor') return 'edit'
  return 'read'
}
