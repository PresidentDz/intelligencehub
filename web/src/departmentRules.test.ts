import assert from 'node:assert/strict'
import {
  UNCONFIRMED_DEPARTMENT_SEARCH_MESSAGE,
  departmentOptionForEnter,
  departmentSaveError,
  filterEnabledDepartments,
  moveDepartmentOption,
  normalizeDepartmentName,
  resolveMemberDepartmentWrite,
  validateDepartmentName,
} from './departmentRules'
import type { Department } from './types'

const departments: Department[] = [
  { id: 1, name: 'Product', active: true, memberCount: 2 },
  { id: 2, name: '产品研发部', active: true, memberCount: 0 },
  { id: 3, name: '销售部', active: false, memberCount: 0 },
]

assert.equal(normalizeDepartmentName('  产品部  '), '产品部')
assert.equal(validateDepartmentName('   '), '部门名称不能为空')
assert.equal(validateDepartmentName('部'.repeat(101)), '部门名称不能超过 100 个字符')
assert.equal(validateDepartmentName('部'.repeat(100)), null)
assert.equal(validateDepartmentName('😀'.repeat(100)), null, 'length is counted in Unicode characters')

assert.deepEqual(
  filterEnabledDepartments(departments, 'PRO').map((item) => item.name),
  ['Product'],
  'Latin search ignores case',
)
assert.deepEqual(
  filterEnabledDepartments(departments, '研发').map((item) => item.name),
  ['产品研发部'],
  'Chinese search is a substring match',
)
assert.deepEqual(
  filterEnabledDepartments(departments, '销售'),
  [],
  'disabled departments never appear in selector results',
)
assert.deepEqual(
  filterEnabledDepartments(departments, '').map((item) => item.id),
  [1, 2],
)

assert.equal(moveDepartmentOption(-1, 1, 3), 0)
assert.equal(moveDepartmentOption(0, 1, 3), 1)
assert.equal(moveDepartmentOption(2, 1, 3), 0)
assert.equal(moveDepartmentOption(-1, -1, 3), 2)
assert.equal(moveDepartmentOption(0, 1, 0), -1)
assert.equal(departmentOptionForEnter(-1, 2), -1, 'Enter cannot confirm an unhighlighted option')
assert.equal(departmentOptionForEnter(1, 2), 1)
assert.equal(departmentOptionForEnter(2, 2), -1)

assert.equal(departmentSaveError('还没有确认'), UNCONFIRMED_DEPARTMENT_SEARCH_MESSAGE)
assert.equal(departmentSaveError('   '), null)
assert.equal(departmentSaveError(''), null)
assert.deepEqual(resolveMemberDepartmentWrite(7, ''), { ok: true, departmentId: 7 })
assert.deepEqual(resolveMemberDepartmentWrite(null, ''), { ok: true, departmentId: null })
assert.deepEqual(
  resolveMemberDepartmentWrite(7, '没有确认'),
  { ok: false, error: UNCONFIRMED_DEPARTMENT_SEARCH_MESSAGE },
)

console.log('department rules: validation, search, keyboard and unconfirmed input ok')
