import assert from 'node:assert/strict'
import { ApiError } from './api'
import {
  canGrantRole,
  grantRoleBlockReason,
  isGenericUnavailableError,
  isPageNoAccessError,
  unicodeLength,
} from './permissionRequestRules'

const pageDenied = new ApiError(403, '无权限', { code: 'PAGE_NO_ACCESS' })
const actionDenied = new ApiError(403, '不能导出', { code: 'ACTION_EXPORT_FORBIDDEN' })
const genericDenied = new ApiError(403, '不可用')

assert.equal(isPageNoAccessError(pageDenied), true)
assert.equal(isPageNoAccessError(actionDenied), false, 'action 403 must not enter the request flow')
assert.equal(isGenericUnavailableError(pageDenied), true)
assert.equal(isGenericUnavailableError(new ApiError(404, '不存在')), true)
assert.equal(isGenericUnavailableError(new ApiError(400, '非法请求')), false)
assert.equal(isGenericUnavailableError(genericDenied), true)

assert.equal(canGrantRole('read', 'none', 'manage'), true)
assert.equal(canGrantRole('read', 'read', 'manage'), false, 'cannot grant a role already effective')
assert.equal(canGrantRole('manage', 'none', 'edit'), false, 'cannot exceed the reviewer role')
assert.equal(canGrantRole('edit', 'read', 'edit'), true)
assert.equal(grantRoleBlockReason('read', 'read', 'manage'), '申请人已拥有该权限')
assert.equal(grantRoleBlockReason('manage', 'none', 'edit'), '超过当前最高可授予权限')
assert.equal(grantRoleBlockReason('edit', 'read', 'edit'), null)

assert.equal(unicodeLength('  权限申请  '), 4)
assert.equal(unicodeLength('😀'.repeat(200)), 200, 'counts Unicode code points, not UTF-16 units')
