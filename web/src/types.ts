export type SystemRole = 'admin' | 'member'
export type SpaceRole = 'admin' | 'editor' | 'reader'
export type Visibility = 'private' | 'public'

export interface User {
  id: number
  username: string
  name: string
  role: SystemRole
  department: string
  active: boolean
}

export interface AdminUser extends User {
  departmentId: number | null
}

export interface Department {
  id: number
  name: string
  active: boolean
  memberCount: number
}

export interface Space {
  id: number
  /** Opaque token used in space URLs and space-scoped APIs. */
  publicId: string
  name: string
  description: string
  icon: string
  visibility: Visibility
  createdAt: string
  myRole: SpaceRole
  pageCount?: number
}

export interface TreePage {
  id: number
  /** Opaque token used in article URLs; never exposes the numeric id. */
  publicId: string
  parentId: number | null
  title: string
  icon: string
  position: number
  ownerId?: number
  ownerName?: string
  effectiveRole?: PageRoleValue
  canRead?: boolean
}

export interface PageDetail {
  id: number
  publicId: string
  spaceId: number
  spacePublicId: string
  parentId: number | null
  title: string
  icon: string
  content: string
  revision: number
  /** Version of the collaboration step stream this stored body corresponds to. */
  collabVersion: number
  /** Ordered version of likes/comments for this page. */
  engagementVersion: number
  createdAt: string
  updatedAt: string
  createdBy: string
  updatedBy: string
  spaceName: string
  spaceIcon: string
  favorite: boolean
  likeCount: number
  likedByMe: boolean
  likers: PageLiker[]
  ancestors: { id: number; publicId: string; title: string }[]
  myRole: SpaceRole
  /** Effective page role resolved by the server (PRD §6.1). */
  effectiveRole?: PageRoleValue
  permissionSource?: string
}

export type PageRoleValue = 'manage' | 'edit' | 'read' | 'none'
export type PageSettingRole = 'read' | 'edit' | 'manage'

export interface PageAccessCan {
  edit: boolean
  copy: boolean
  export: boolean
  comment: boolean
  manageCollaborators: boolean
  viewAudience: boolean
  viewVisits: boolean
  viewOperations: boolean
  transferOwner: boolean
}

export interface PagePermissionSettings {
  copyMinRole: PageSettingRole
  exportMinRole: PageSettingRole
  commentMinRole: PageSettingRole
  collaboratorMinRole: PageSettingRole
  audienceMinRole: PageSettingRole
}

export interface PageAccess {
  effectiveRole: PageRoleValue
  source: string
  inheritedFromPageId: number | null
  owner: { id: number; username?: string; name: string }
  can: PageAccessCan
  settings: PagePermissionSettings
  settingsUpdatedAt: string | null
}

export interface CollaboratorItem {
  id: number
  userId: number
  username: string
  name: string
  department: string
  spaceRole: SpaceRole | null
  effectiveRole: PageRoleValue
  role: PageRoleValue
  source: string
  explicit: boolean
  includeDescendants: boolean
  inheritedFromPageId: number | null
  inheritedFromPageTitle: string | null
  systemAdmin: boolean
  pageOwner: boolean
  spaceAdmin: boolean
  protected: boolean
  readOnly: boolean
  actionable: boolean
  canChangeRole: boolean
  canRemove: boolean
}

export interface CollaboratorCandidate {
  id: number
  username: string
  name: string
  department: string
}

export interface DocumentInfo {
  owner: { id: number; username: string; name: string }
  createdBy: { id: number; username: string; name: string }
  creator?: { id: number; username: string; name: string }
  createdAt: string
  updatedAt: string
  stats: { totalWords: number; totalChars: number; sizeBytes: number }
  engagement: {
    visitors: number
    visits: number
    todayVisits: number
    likes: number
    comments: number
  }
}

export interface VisitItem {
  id: number
  userId: number
  username: string
  name: string
  department: string
  showAvatar: boolean
  avatarMode: 'initials' | 'generic' | string
  avatarText: string
  avatarUrl: string | null
  visitedAt: string
  firstVisitedAt: string | null
  visitCount: number
}

export type OperationCategory = 'all' | 'share' | 'duplicate' | 'download' | 'permission'

export interface OperationItem {
  id: number
  category: string
  categoryKey?: string
  action: string
  actorId: number
  actorName: string
  actorUsername: string
  actorDepartment: string
  actor?: { id: number; name: string; username: string; department: string }
  targetUserId: number | null
  targetLabel: string | null
  beforeValue: string | null
  afterValue: string | null
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  detail: Record<string, unknown> | null
  createdAt: string
}

export interface DocumentPrivacy {
  recordVisits: boolean
  showAvatar: boolean
}

export interface PageLiker {
  id: number
  name: string
  username: string
  showAvatar?: boolean
  avatarMode?: 'initials' | 'generic' | string
  avatarText?: string
  avatarUrl?: string | null
}

export interface PageSummary {
  id: number
  publicId: string
  title: string
  icon: string
  updatedAt: string
  updatedBy: string
  spaceId: number
  spaceName: string
  spaceIcon: string
  excerpt?: string
  visitedAt?: string
  favoritedAt?: string
}

export interface PageReader {
  id: number
  name: string
  department: string
  showAvatar?: boolean
  avatarMode?: 'initials' | 'generic' | string
  avatarText?: string
  avatarUrl?: string | null
  /**
   * Caret position (selection head) while this reader is editing; null in read mode.
   * -1 means the page title, with offset as a character position inside the title input.
   */
  cursorBlock?: number | null
  cursorOffset?: number | null
  /** Selection anchor, i.e. the fixed other end; null when the caret is collapsed. */
  cursorEndBlock?: number | null
  cursorEndOffset?: number | null
  /** Quoted range of an open selection-comment composer, using the same block/offset shape. */
  commentBlock?: number | null
  commentOffset?: number | null
  commentEndBlock?: number | null
  commentEndOffset?: number | null
  /** Board of this page the reader is editing in the full screen editor; null when not editing. */
  editingBoardId?: number | null
}

export interface NotificationItem {
  id: number
  /** Article mentions, comments/tasks, and page permission lifecycle notifications. */
  type: 'mention' | 'comment' | 'task' | 'perm_request' | 'perm_granted' | 'perm_rejected' | string
  occurrence: number
  commentId?: number | null
  commentPublicId?: string | null
  excerpt: string
  read: boolean
  createdAt: string
  actorId: number
  actorName: string
  actorDepartment: string
  pageId: number
  pagePublicId: string
  pageTitle: string
  spaceId: number
  spaceName: string
  spaceIcon: string
}

export interface PermissionRequestItem {
  id: number
  version: number
  status: 'pending' | 'approved' | 'rejected'
  requestedRole: PageSettingRole
  note: string | null
  grantedRole: PageSettingRole | null
  reviewer: { id: number; name: string } | null
  reviewNote: string | null
  submittedAt: string
  reviewedAt: string | null
}

export interface PermissionRequestContext {
  page: {
    publicId: string
    title: string
    icon: string
    space: { publicId: string; name: string }
    owner: { id: number; name: string }
  }
  effectiveRole: PageRoleValue
  canRead: boolean
  request: {
    canSubmit: boolean
    requestableRoles: PageSettingRole[]
    blockReason: 'PENDING' | 'ALREADY_EFFECTIVE' | 'SPACE_MEMBER_REQUIRED' | 'APPROVED_ROLE_ACTIVE' | 'PAGE_DELETED' | null
    latest: PermissionRequestItem | null
  }
}

export interface PendingPermissionRequest {
  id: number
  version: number
  requester: { id: number; username: string; name: string }
  requesterEffectiveRole: PageRoleValue
  requestedRole: PageSettingRole
  note: string | null
  submittedAt: string
  canApprove: boolean
  canReject: boolean
  maxGrantRole: PageSettingRole
}

export interface TrashItem {
  id: number
  publicId: string
  title: string
  spaceId: number
  spaceName: string
  spaceIcon: string
  deletedAt: string
  updatedAt: string
  updatedBy: string
}

export interface TocHeading {
  level: number
  text: string
  index: number
}

export interface Version {
  id: number
  title: string
  kind: 'auto' | 'named' | 'restore' | 'create' | string
  name: string
  sourceVersionId: number | null
  collabVersion: number
  createdAt: string
  updatedAt: string
  editor: string
  content?: string
}

export interface Comment {
  id: number
  /** Opaque token used in comment links and comment-scoped APIs. */
  publicId: string
  parentId: number | null
  body: string
  createdAt: string
  userId: number
  author: string
  anchorScope?: AnchorScope | null
  anchorStart: number | null
  anchorEnd: number | null
  quote: string | null
  mentions?: DirectoryUser[]
  images?: string[]
  likeCount: number
  likedByMe: boolean
  likers: PageLiker[]
  replies?: Comment[]
}

export type AnchorScope = 'body' | 'title' | 'image'

export interface TextAnchor {
  scope?: AnchorScope
  start: number
  end: number
  quote: string
}

export interface CommentAnchor extends TextAnchor {
  id: number
  active?: boolean
}

export interface DirectoryUser {
  id: number
  username: string
  name: string
  department: string
}

export interface Member extends DirectoryUser {
  role: SpaceRole
}

/** Personal access token shown in the token manager; the secret itself is never listed. */
export interface ApiToken {
  id: number
  name: string
  /** 'write' tokens may save pages; 'read' tokens are limited to GET requests. */
  scope: 'read' | 'write' | string
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
}

/** 'ok' = the target can be opened, 'deleted' = trashed, 'forbidden' = no access any more. */
export type ShortcutStatus = 'ok' | 'deleted' | 'forbidden'

export type ShortcutTargetType = 'page' | 'space'

/** One entry of the sidebar "快捷方式" section. Carries display data only, never a body. */
export interface Shortcut {
  id: number
  targetType: ShortcutTargetType
  targetId: number
  /** Opaque key of the target article or space. */
  targetKey: string
  title: string
  icon: string
  /** Owning space of an article target; the space itself for space targets. */
  spaceId: number | null
  spaceName: string
  spaceIcon: string
  position: number
  status: ShortcutStatus
  createdAt: string
}

export const SPACE_ROLE_LABEL: Record<SpaceRole, string> = { admin: '管理员', editor: '可编辑', reader: '可阅读' }
