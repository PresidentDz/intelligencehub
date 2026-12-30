import assert from 'node:assert/strict'
import type { CollaboratorItem, OperationItem } from './types'
import {
  accessCan,
  audienceAvatarIsGeneric,
  audienceAvatarText,
  canFromLegacyRole,
  collaboratorGroupKey,
  collaboratorPropagationText,
  collaboratorSourceText,
  formatBytes,
  groupCollaborators,
  operationActionLabel,
  operationSummary,
  pageRoleAtLeast,
  pageRoleLabel,
  permissionSourceLabel,
} from './permissionRules'

function collab(overrides: Partial<CollaboratorItem> & Pick<CollaboratorItem, 'userId' | 'name'>): CollaboratorItem {
  const { userId, name, ...rest } = overrides
  return {
    id: userId,
    userId,
    username: name.toLowerCase(),
    name,
    department: '产品部',
    spaceRole: 'editor',
    effectiveRole: 'edit',
    role: 'edit',
    source: 'space',
    explicit: false,
    includeDescendants: false,
    inheritedFromPageId: null,
    inheritedFromPageTitle: null,
    systemAdmin: false,
    pageOwner: false,
    spaceAdmin: false,
    protected: false,
    readOnly: false,
    actionable: true,
    canChangeRole: true,
    canRemove: false,
    ...rest,
  }
}

function op(overrides: Partial<OperationItem>): OperationItem {
  return {
    id: 1,
    category: 'share',
    action: 'add_collaborator',
    actorId: 1,
    actorName: '管理员',
    actorUsername: 'admin',
    actorDepartment: '产品部',
    targetUserId: 2,
    targetLabel: '张三',
    beforeValue: null,
    afterValue: null,
    before: null,
    after: null,
    detail: null,
    createdAt: '2026-12-29 10:00:00',
    ...overrides,
  }
}

assert.equal(pageRoleAtLeast('manage', 'edit'), true)
assert.equal(pageRoleAtLeast('read', 'edit'), false)
assert.equal(pageRoleAtLeast('none', 'none'), true)
assert.equal(pageRoleLabel('read'), '可阅读')
assert.equal(pageRoleLabel('none'), '无权限')
assert.equal(permissionSourceLabel('ancestor'), '继承自父级')
assert.equal(permissionSourceLabel('system_admin'), '系统管理员')
assert.equal(permissionSourceLabel('unknown'), 'unknown')

assert.equal(canFromLegacyRole('admin'), 'manage')
assert.equal(canFromLegacyRole('editor'), 'edit')
assert.equal(canFromLegacyRole('reader'), 'read')

assert.equal(accessCan({ can: { copy: false } }, 'copy', true), false)
assert.equal(accessCan({ can: { copy: false } }, 'comment', true), true)
assert.equal(accessCan(null, 'copy', true), true)

const hiddenAudience = {
  name: '隐私用户',
  showAvatar: false,
  avatarMode: 'generic',
  avatarText: '👤',
}
assert.equal(audienceAvatarIsGeneric(hiddenAudience), true)
assert.equal(audienceAvatarText(hiddenAudience), '👤',
  'a hidden audience avatar always renders the generic marker')
assert.equal(audienceAvatarText({
  name: '隐私用户',
  showAvatar: true,
  avatarMode: 'generic',
  avatarText: '隐',
}), '👤', 'avatarMode=generic wins even if the server text conflicts')
assert.equal(audienceAvatarText({
  name: '隐私用户',
  showAvatar: false,
  avatarMode: 'initials',
  avatarText: '隐',
}), '👤', 'showAvatar=false cannot fall back to a name initial')
assert.equal(audienceAvatarText({
  name: '隐私用户',
  showAvatar: true,
  avatarMode: 'initials',
  avatarText: '隐',
}), '隐', 'a visible avatar consumes the server avatar text')
assert.equal(audienceAvatarText({ name: '旧接口用户' }), '旧',
  'older responses without avatar metadata keep initials')

const owner = collab({ userId: 1, name: '所有者', pageOwner: true, source: 'owner', effectiveRole: 'manage', role: 'manage' })
const admin = collab({ userId: 2, name: '系统管理员', systemAdmin: true, source: 'system_admin', effectiveRole: 'manage' })
const spaceAdmin = collab({ userId: 3, name: '空间管理员', spaceAdmin: true, source: 'space_admin', effectiveRole: 'manage' })
const explicitNone = collab({
  userId: 4, name: '被拒绝', source: 'page', explicit: true, effectiveRole: 'none', role: 'none',
  includeDescendants: true, canRemove: true,
})
const inherited = collab({
  userId: 5, name: '继承成员', source: 'ancestor', effectiveRole: 'read', inheritedFromPageTitle: '父页面',
})
const spaceMember = collab({ userId: 6, name: '空间成员' })

assert.equal(collaboratorGroupKey(owner), 'owner')
assert.equal(collaboratorGroupKey(admin), 'system_admin')
assert.equal(collaboratorGroupKey(spaceAdmin), 'space_admin')
assert.equal(collaboratorGroupKey(explicitNone), 'page')
assert.equal(collaboratorGroupKey(inherited), 'ancestor')
assert.equal(collaboratorGroupKey(spaceMember), 'space')

assert.equal(collaboratorSourceText(explicitNone), '页面级显式权限')
assert.equal(collaboratorSourceText(inherited), '继承自父级「父页面」')
assert.equal(collaboratorSourceText(spaceMember), '继承自空间角色')
assert.equal(collaboratorPropagationText(explicitNone), '同时作用于子页面')
assert.equal(collaboratorPropagationText(spaceMember), '')

const grouped = groupCollaborators([spaceMember, inherited, explicitNone, spaceAdmin, admin, owner, owner])
assert.deepEqual(grouped.map((group) => group.key), ['owner', 'system_admin', 'space_admin', 'page', 'ancestor', 'space'])
assert.equal(grouped[0].items.length, 1, 'duplicate rows are shown once')
assert.equal(grouped[3].items[0].name, '被拒绝')

assert.equal(operationActionLabel('restore_inheritance'), '恢复继承')
assert.equal(operationActionLabel('mystery'), 'mystery')
assert.equal(
  operationSummary(op({ after: { role: 'read', includeDescendants: true } })),
  '设为「可阅读」，同时作用于子页面',
)
assert.equal(
  operationSummary(op({
    action: 'update_collaborator',
    before: { role: 'edit', includeDescendants: false },
    after: { role: 'none', includeDescendants: true },
  })),
  '由「可编辑」改为「无权限」，同时作用于子页面',
)
assert.equal(
  operationSummary(op({
    action: 'restore_inheritance',
    before: { role: 'none' },
    after: { effectiveRole: 'edit', source: 'space' },
  })),
  '移除页面级「无权限」，恢复为空间角色「可编辑」',
)
assert.equal(
  operationSummary(op({
    action: 'update_permission_settings',
    before: {
      copyMinRole: 'read', exportMinRole: 'edit', commentMinRole: 'read',
      collaboratorMinRole: 'manage', audienceMinRole: 'read',
    },
    after: {
      copyMinRole: 'edit', exportMinRole: 'edit', commentMinRole: 'read',
      collaboratorMinRole: 'manage', audienceMinRole: 'read',
    },
  })),
  '复制内容：可阅读的用户 → 可编辑的用户',
)
assert.equal(
  operationSummary(op({
    action: 'transfer_owner',
    targetLabel: '李四',
    after: { previousOwnerRole: 'read' },
  })),
  '所有者变更为「李四」；原所有者保留「可阅读」',
)
assert.equal(
  operationSummary(op({ action: 'export', category: 'download', detail: { format: 'pdf', scope: 'page', pageCount: 1 } })),
  '范围 page，格式 pdf，共 1 页',
)
assert.equal(
  operationSummary(op({ action: 'download', category: 'download', detail: { fileName: 'a.pdf', count: 2 } })),
  '下载文件「a.pdf」，共 2 个',
)

assert.equal(formatBytes(0), '0 B')
assert.equal(formatBytes(1536), '1.5 KB')
assert.equal(formatBytes(2 * 1024 * 1024), '2.0 MB')

console.log('permissionRules tests passed')
