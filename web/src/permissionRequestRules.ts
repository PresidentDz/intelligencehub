import { ApiError, apiErrorCode } from './api'
import { PAGE_ROLE_ORDER } from './permissionRules'
import type { PageRoleValue, PageSettingRole } from './types'

export function isPageNoAccessError(error: unknown): boolean {
  return apiErrorCode(error) === 'PAGE_NO_ACCESS'
}

export function isGenericUnavailableError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404)
}

export function unicodeLength(value: string): number {
  return Array.from(value.trim()).length
}

export function canGrantRole(
  role: PageSettingRole,
  requesterEffectiveRole: PageRoleValue,
  maxGrantRole: PageSettingRole,
): boolean {
  return PAGE_ROLE_ORDER[role] > PAGE_ROLE_ORDER[requesterEffectiveRole]
    && PAGE_ROLE_ORDER[role] <= PAGE_ROLE_ORDER[maxGrantRole]
}

export function grantRoleBlockReason(
  role: PageSettingRole,
  requesterEffectiveRole: PageRoleValue,
  maxGrantRole: PageSettingRole,
): string | null {
  if (PAGE_ROLE_ORDER[role] <= PAGE_ROLE_ORDER[requesterEffectiveRole]) return '申请人已拥有该权限'
  if (PAGE_ROLE_ORDER[role] > PAGE_ROLE_ORDER[maxGrantRole]) return '超过当前最高可授予权限'
  return null
}
