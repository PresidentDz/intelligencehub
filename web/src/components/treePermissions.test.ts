import assert from 'node:assert/strict'
import {
  containsNoReadAccess,
  createChildBlockReason,
  deleteBlockReason,
  isNoReadAccess,
  moveBlockReason,
  type TreePermissionNode,
} from './treePermissions'

const base = { publicId: 'p', parentId: null, title: '', icon: '', position: 0 }
const readable: TreePermissionNode = {
  ...base,
  id: 1,
  effectiveRole: 'edit',
  canRead: true,
  children: [{
    ...base,
    id: 2,
    publicId: 'child',
    parentId: 1,
    effectiveRole: 'none',
    canRead: false,
  }],
}

assert.equal(isNoReadAccess(readable.children![0]), true)
assert.equal(isNoReadAccess(readable), false)
assert.equal(containsNoReadAccess(readable), true, 'detects an inaccessible descendant')
assert.equal(moveBlockReason(readable), '子树包含无权限页面，不能连带移动')
assert.equal(deleteBlockReason(readable), '子树包含无权限页面，不能连带删除')
assert.equal(moveBlockReason(readable.children![0]), '缺少该页面的编辑权限')
assert.equal(createChildBlockReason(readable), null)
assert.equal(createChildBlockReason(readable.children![0]), '缺少该页面的编辑权限')
