import type { Department } from './types'

export const MAX_DEPARTMENT_NAME_LENGTH = 100
export const UNCONFIRMED_DEPARTMENT_SEARCH_MESSAGE = '请从搜索结果中选择部门，或清空搜索'

export type MemberDepartmentWrite =
  | { ok: true; departmentId: number | null }
  | { ok: false; error: string }

export function normalizeDepartmentName(value: string): string {
  return value.trim()
}

export function validateDepartmentName(value: string): string | null {
  const name = normalizeDepartmentName(value)
  if (!name) return '部门名称不能为空'
  if ([...name].length > MAX_DEPARTMENT_NAME_LENGTH) return '部门名称不能超过 100 个字符'
  return null
}

export function hasUnconfirmedDepartmentSearch(value: string): boolean {
  return normalizeDepartmentName(value).length > 0
}

export function departmentSaveError(searchText: string): string | null {
  return hasUnconfirmedDepartmentSearch(searchText)
    ? UNCONFIRMED_DEPARTMENT_SEARCH_MESSAGE
    : null
}

export function resolveMemberDepartmentWrite(
  departmentId: number | null,
  searchText: string,
): MemberDepartmentWrite {
  const error = departmentSaveError(searchText)
  return error ? { ok: false, error } : { ok: true, departmentId }
}

export function filterEnabledDepartments(items: Department[], query: string): Department[] {
  const needle = normalizeDepartmentName(query).toLowerCase()
  return items.filter((item) => item.active
    && (!needle || item.name.toLowerCase().includes(needle)))
}

export function moveDepartmentOption(current: number, delta: -1 | 1, count: number): number {
  if (count <= 0) return -1
  if (current < 0) return delta > 0 ? 0 : count - 1
  return (current + delta + count) % count
}

export function departmentOptionForEnter(activeIndex: number, count: number): number {
  return activeIndex >= 0 && activeIndex < count ? activeIndex : -1
}
