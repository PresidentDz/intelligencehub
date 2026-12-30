-- MySQL 8+ schema. Runs on every start; CREATE TABLE IF NOT EXISTS leaves existing tables alone.
-- All timestamps are UTC (the JDBC URL forces the session time zone to UTC).

CREATE TABLE IF NOT EXISTS departments(
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,
  active TINYINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY departments_name (name),
  CONSTRAINT departments_active CHECK (active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- The row is locked while legacy users.department text is mapped. completed=1 is written in
-- the same transaction as the mapping, so retries never expose or repeat a partial backfill.
CREATE TABLE IF NOT EXISTS department_migration_state(
  id TINYINT PRIMARY KEY,
  completed TINYINT NOT NULL DEFAULT 0,
  completed_at DATETIME NULL,
  CONSTRAINT department_migration_singleton CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS users(
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  password_salt CHAR(32) NOT NULL,
  password_hash CHAR(64) NOT NULL,
  role VARCHAR(16) NOT NULL DEFAULT 'member',
  department VARCHAR(100) NOT NULL DEFAULT '',
  department_id INT NULL,
  active TINYINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY users_department_id (department_id),
  CONSTRAINT users_role CHECK (role IN ('admin', 'member')),
  CONSTRAINT users_department FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sessions(
  token CHAR(64) PRIMARY KEY,
  user_id INT NOT NULL,
  expires_at BIGINT NOT NULL,
  KEY sessions_expires (expires_at),
  CONSTRAINT sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS spaces(
  id INT AUTO_INCREMENT PRIMARY KEY,
  public_id VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(500) NOT NULL DEFAULT '',
  icon VARCHAR(16) NOT NULL DEFAULT '📘',
  visibility VARCHAR(16) NOT NULL DEFAULT 'private',
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT spaces_visibility CHECK (visibility IN ('private', 'public')),
  CONSTRAINT spaces_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS space_members(
  space_id INT NOT NULL,
  user_id INT NOT NULL,
  role VARCHAR(16) NOT NULL,
  PRIMARY KEY (space_id, user_id),
  CONSTRAINT members_role CHECK (role IN ('admin', 'editor', 'reader')),
  CONSTRAINT members_space FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE,
  CONSTRAINT members_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- parent_id has no ON DELETE CASCADE: MySQL limits cascades to 15 levels, so PageService
-- deletes a subtree explicitly instead.
CREATE TABLE IF NOT EXISTS pages(
  id INT AUTO_INCREMENT PRIMARY KEY,
  public_id VARCHAR(24) NOT NULL UNIQUE,
  space_id INT NOT NULL,
  parent_id INT NULL,
  title VARCHAR(240) NOT NULL DEFAULT '',
  icon VARCHAR(16) NOT NULL DEFAULT '',
  content MEDIUMTEXT NOT NULL,
  plain_text MEDIUMTEXT NOT NULL,
  position INT NOT NULL DEFAULT 0,
  revision INT NOT NULL DEFAULT 1,
  collab_version BIGINT NOT NULL DEFAULT 0,
  engagement_version BIGINT NOT NULL DEFAULT 0,
  created_by INT NOT NULL,
  owner_id INT NULL,
  updated_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  KEY pages_tree (space_id, parent_id, position),
  KEY pages_deleted (deleted_at),
  KEY pages_owner (owner_id),
  CONSTRAINT pages_space FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE,
  CONSTRAINT pages_parent FOREIGN KEY (parent_id) REFERENCES pages(id),
  CONSTRAINT pages_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT pages_owner_user FOREIGN KEY (owner_id) REFERENCES users(id),
  CONSTRAINT pages_updater FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS page_versions(
  id INT AUTO_INCREMENT PRIMARY KEY,
  page_id INT NOT NULL,
  title VARCHAR(240) NOT NULL,
  content MEDIUMTEXT NOT NULL,
  editor_id INT NOT NULL,
  kind VARCHAR(16) NOT NULL DEFAULT 'auto',
  name VARCHAR(120) NOT NULL DEFAULT '',
  source_version_id INT NULL,
  collab_version BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY versions_page (page_id, id),
  CONSTRAINT versions_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT versions_editor FOREIGN KEY (editor_id) REFERENCES users(id),
  CONSTRAINT versions_source FOREIGN KEY (source_version_id) REFERENCES page_versions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS comments(
  id INT AUTO_INCREMENT PRIMARY KEY,
  public_id VARCHAR(24) NOT NULL UNIQUE,
  page_id INT NOT NULL,
  user_id INT NOT NULL,
  parent_id INT NULL,
  body TEXT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY comments_page (page_id, id),
  KEY comments_parent (parent_id),
  CONSTRAINT comments_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT comments_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT comments_parent FOREIGN KEY (parent_id) REFERENCES comments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS comment_anchors(
  comment_id INT PRIMARY KEY,
  anchor_scope VARCHAR(16) NOT NULL DEFAULT 'body',
  anchor_start INT NOT NULL,
  anchor_end INT NOT NULL,
  quote TEXT NOT NULL,
  CONSTRAINT comment_anchors_comment FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS comment_mentions(
  comment_id INT NOT NULL,
  user_id INT NOT NULL,
  PRIMARY KEY (comment_id, user_id),
  CONSTRAINT comment_mentions_comment FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE,
  CONSTRAINT comment_mentions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS page_likes(
  page_id INT NOT NULL,
  user_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (page_id, user_id),
  KEY page_likes_recent (page_id, created_at),
  CONSTRAINT page_likes_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT page_likes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS comment_likes(
  comment_id INT NOT NULL,
  user_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (comment_id, user_id),
  KEY comment_likes_recent (comment_id, created_at),
  CONSTRAINT comment_likes_comment FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE,
  CONSTRAINT comment_likes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Inbox notifications. "occurrence" is the 0-based index of this recipient's mention among
-- the mentions in the page body, so the client can scroll to the right passage.
CREATE TABLE IF NOT EXISTS notifications(
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  type VARCHAR(16) NOT NULL DEFAULT 'mention',
  actor_id INT NOT NULL,
  page_id INT NOT NULL,
  occurrence INT NOT NULL DEFAULT 0,
  comment_id INT NULL,
  excerpt VARCHAR(300) NOT NULL DEFAULT '',
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY notifications_user (user_id, read_at, id),
  KEY notifications_page (page_id),
  CONSTRAINT notifications_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT notifications_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT notifications_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per delivered task reminder. The frontend stores the deadline and reminder offset
-- on the task list item; the scheduler parses the saved body and uses this key to avoid
-- notifying the same assignee twice for the same task/deadline combination.
CREATE TABLE IF NOT EXISTS task_reminder_deliveries(
  id INT AUTO_INCREMENT PRIMARY KEY,
  page_id INT NOT NULL,
  task_key CHAR(64) NOT NULL,
  user_id INT NOT NULL,
  sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY task_reminder_once (page_id, task_key, user_id),
  KEY task_reminder_user (user_id, sent_at),
  CONSTRAINT task_reminder_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT task_reminder_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Ephemeral "who has this page open" presence. Clients heartbeat while the page is visible;
-- rows that stop heartbeating are ignored by readers and pruned periodically.
CREATE TABLE IF NOT EXISTS page_presence(
  page_id INT NOT NULL,
  user_id INT NOT NULL,
  last_seen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  cursor_block INT NULL,
  cursor_offset INT NULL,
  cursor_end_block INT NULL,
  cursor_end_offset INT NULL,
  comment_block INT NULL,
  comment_offset INT NULL,
  comment_end_block INT NULL,
  comment_end_offset INT NULL,
  PRIMARY KEY (page_id, user_id),
  KEY page_presence_seen (last_seen),
  CONSTRAINT page_presence_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT page_presence_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS favorites(
  user_id INT NOT NULL,
  page_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, page_id),
  CONSTRAINT favorites_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT favorites_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS page_visits(
  user_id INT NOT NULL,
  page_id INT NOT NULL,
  visited_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  visit_count INT NOT NULL DEFAULT 1,
  first_visited_at DATETIME NULL,
  PRIMARY KEY (user_id, page_id),
  KEY visits_user (user_id, visited_at),
  KEY visits_page (page_id, visited_at),
  CONSTRAINT visits_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT visits_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Explicit page-level ACL. Missing rows mean inheritance; role='none' is a deliberate denial.
CREATE TABLE IF NOT EXISTS page_permissions(
  page_id INT NOT NULL,
  user_id INT NOT NULL,
  role VARCHAR(16) NOT NULL,
  include_descendants TINYINT NOT NULL DEFAULT 0,
  created_by INT NOT NULL,
  updated_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (page_id, user_id),
  KEY page_permissions_user (user_id),
  CONSTRAINT page_permissions_role CHECK (role IN ('manage', 'edit', 'read', 'none')),
  CONSTRAINT page_permissions_descendants CHECK (include_descendants IN (0, 1)),
  CONSTRAINT page_permissions_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT page_permissions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT page_permissions_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT page_permissions_updater FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One current request per page and requester. Resubmission reuses the row and increments version;
-- successful actions are preserved separately in page_operation_logs.
CREATE TABLE IF NOT EXISTS page_permission_requests(
  id INT AUTO_INCREMENT PRIMARY KEY,
  page_id INT NOT NULL,
  requester_id INT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  status VARCHAR(16) NOT NULL,
  requested_role VARCHAR(16) NOT NULL,
  note VARCHAR(200) NULL,
  reviewer_id INT NULL,
  granted_role VARCHAR(16) NULL,
  review_note VARCHAR(200) NULL,
  submitted_at DATETIME NOT NULL,
  reviewed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY permission_request_page_requester (page_id, requester_id),
  KEY permission_request_pending (page_id, status, submitted_at, id),
  KEY permission_request_requester (requester_id, updated_at, id),
  CONSTRAINT permission_request_status CHECK (status IN ('pending', 'approved', 'rejected')),
  CONSTRAINT permission_request_requested_role CHECK (requested_role IN ('read', 'edit', 'manage')),
  CONSTRAINT permission_request_granted_role CHECK (granted_role IS NULL OR granted_role IN ('read', 'edit', 'manage')),
  CONSTRAINT permission_request_state CHECK (
    (status = 'pending' AND reviewer_id IS NULL AND granted_role IS NULL AND reviewed_at IS NULL)
    OR (status = 'approved' AND reviewer_id IS NOT NULL AND granted_role IS NOT NULL AND reviewed_at IS NOT NULL)
    OR (status = 'rejected' AND reviewer_id IS NOT NULL AND granted_role IS NULL AND reviewed_at IS NOT NULL)
  ),
  CONSTRAINT permission_request_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT permission_request_requester FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT permission_request_reviewer FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- One row per page; a missing row uses the defaults (copy=read, export=edit, comment=read,
-- collaborator=manage, audience=read).
CREATE TABLE IF NOT EXISTS page_permission_settings(
  page_id INT PRIMARY KEY,
  copy_min_role VARCHAR(16) NOT NULL DEFAULT 'read',
  export_min_role VARCHAR(16) NOT NULL DEFAULT 'edit',
  comment_min_role VARCHAR(16) NOT NULL DEFAULT 'read',
  collaborator_min_role VARCHAR(16) NOT NULL DEFAULT 'manage',
  audience_min_role VARCHAR(16) NOT NULL DEFAULT 'read',
  updated_by INT NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT settings_copy CHECK (copy_min_role IN ('read', 'edit', 'manage')),
  CONSTRAINT settings_export CHECK (export_min_role IN ('read', 'edit', 'manage')),
  CONSTRAINT settings_comment CHECK (comment_min_role IN ('read', 'edit', 'manage')),
  CONSTRAINT settings_collaborator CHECK (collaborator_min_role IN ('read', 'edit', 'manage')),
  CONSTRAINT settings_audience CHECK (audience_min_role IN ('read', 'edit', 'manage')),
  CONSTRAINT settings_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT settings_updater FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Successful page actions only. No page body, visit trail, IP address, or invite note.
CREATE TABLE IF NOT EXISTS page_operation_logs(
  id INT AUTO_INCREMENT PRIMARY KEY,
  page_id INT NOT NULL,
  actor_id INT NOT NULL,
  category VARCHAR(24) NOT NULL,
  action VARCHAR(64) NOT NULL,
  target_user_id INT NULL,
  target_label VARCHAR(240) NOT NULL DEFAULT '',
  before_value TEXT NULL,
  after_value TEXT NULL,
  detail_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY logs_page (page_id, created_at, id),
  KEY logs_category (page_id, category, created_at, id),
  CONSTRAINT logs_category_check CHECK (category IN ('share', 'duplicate', 'download', 'permission_change')),
  CONSTRAINT logs_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT logs_actor FOREIGN KEY (actor_id) REFERENCES users(id),
  CONSTRAINT logs_target FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Personal document privacy. A missing row means both switches are on.
CREATE TABLE IF NOT EXISTS user_document_privacy(
  user_id INT PRIMARY KEY,
  record_visits TINYINT NOT NULL DEFAULT 1,
  show_avatar TINYINT NOT NULL DEFAULT 1,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT privacy_record CHECK (record_visits IN (0, 1)),
  CONSTRAINT privacy_avatar CHECK (show_avatar IN (0, 1)),
  CONSTRAINT privacy_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Daily visit aggregate used for "today" without storing individual events.
CREATE TABLE IF NOT EXISTS page_visit_daily(
  page_id INT NOT NULL,
  user_id INT NOT NULL,
  visit_date DATE NOT NULL,
  visit_count INT NOT NULL DEFAULT 1,
  last_visited_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (page_id, user_id, visit_date),
  KEY visits_daily_page (page_id, visit_date),
  KEY visits_daily_user (user_id),
  CONSTRAINT visits_daily_page_fk FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT visits_daily_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS files(
  name VARCHAR(64) PRIMARY KEY,
  original_name VARCHAR(200) NOT NULL,
  content_type VARCHAR(40) NOT NULL,
  size BIGINT NOT NULL,
  uploader_id INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT files_uploader FOREIGN KEY (uploader_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS comment_images(
  id INT AUTO_INCREMENT PRIMARY KEY,
  comment_id INT NOT NULL,
  file_name VARCHAR(64) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  KEY comment_images_comment (comment_id, position),
  CONSTRAINT comment_images_comment FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE,
  CONSTRAINT comment_images_file FOREIGN KEY (file_name) REFERENCES files(name) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Which page content/comments currently reference an uploaded file. Used to gate old file URLs.
CREATE TABLE IF NOT EXISTS page_file_refs(
  file_name VARCHAR(64) NOT NULL,
  page_id INT NOT NULL,
  ref_kind VARCHAR(16) NOT NULL,
  PRIMARY KEY (file_name, page_id, ref_kind),
  KEY page_file_refs_page (page_id),
  CONSTRAINT page_file_refs_kind CHECK (ref_kind IN ('body', 'comment')),
  CONSTRAINT page_file_refs_file FOREIGN KEY (file_name) REFERENCES files(name) ON DELETE CASCADE,
  CONSTRAINT page_file_refs_page_fk FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Personal access tokens for non-browser clients (the local Markdown sync client).
-- Only the SHA-256 hash is stored; the raw token is shown once when it is created.
CREATE TABLE IF NOT EXISTS api_tokens(
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  name VARCHAR(80) NOT NULL,
  token_hash CHAR(64) NOT NULL UNIQUE,
  scope VARCHAR(16) NOT NULL DEFAULT 'write',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL,
  expires_at DATETIME NULL,
  revoked_at DATETIME NULL,
  KEY tokens_user (user_id),
  CONSTRAINT tokens_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Personal shortcuts pinned to the sidebar. Two nullable foreign keys instead of a
-- polymorphic target_type/target_id pair, because MySQL cannot put a foreign key on a
-- polymorphic column. Exactly one of them is set (enforced by the CHECK below).
-- A soft-deleted page keeps its shortcut row, which is what the "keep the entry, mark it
-- invalid" behaviour needs; a hard purge or a deleted space cascades the row away.
CREATE TABLE IF NOT EXISTS shortcuts(
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  page_id INT NULL,
  space_id INT NULL,
  position INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY shortcuts_user (user_id, position, id),
  CONSTRAINT shortcuts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT shortcuts_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT shortcuts_space FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE,
  CONSTRAINT shortcuts_target CHECK ((page_id IS NULL) <> (space_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 画板元数据：一张画板属于一个页面，权限继承页面
CREATE TABLE IF NOT EXISTS boards(
  id INT AUTO_INCREMENT PRIMARY KEY,
  page_id INT NOT NULL,
  title VARCHAR(120) NOT NULL DEFAULT '',
  theme VARCHAR(16) NOT NULL DEFAULT 'default',
  op_seq BIGINT NOT NULL DEFAULT 0,          -- 已落库的对象操作序号（客户端据此提交 baseSeq）
  created_by INT NOT NULL,
  updated_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  deleted_with_page TINYINT NOT NULL DEFAULT 0,  -- 1 = 随所在页面一起被回收（用于恢复时区分「单独删除」）
  KEY boards_page (page_id, deleted_at),
  CONSTRAINT boards_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,
  CONSTRAINT boards_creator FOREIGN KEY (created_by) REFERENCES users(id),
  CONSTRAINT boards_updater FOREIGN KEY (updated_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 画布对象：行级存储，一行一个对象
CREATE TABLE IF NOT EXISTS board_nodes(
  id INT AUTO_INCREMENT PRIMARY KEY,
  board_id INT NOT NULL,
  parent_id INT NULL,                        -- 分组的父对象；为 NULL 表示挂在画布根下
  type VARCHAR(16) NOT NULL,                 -- shape | text | sticky | connector | group
  subtype VARCHAR(32) NOT NULL DEFAULT '',   -- rect | ellipse | diamond | line | note | ...
  x DOUBLE NOT NULL DEFAULT 0,
  y DOUBLE NOT NULL DEFAULT 0,
  width DOUBLE NOT NULL DEFAULT 0,
  height DOUBLE NOT NULL DEFAULT 0,
  rotation DOUBLE NOT NULL DEFAULT 0,
  z_index INT NOT NULL DEFAULT 0,
  text MEDIUMTEXT NOT NULL,
  style JSON NOT NULL,                       -- fill / stroke / strokeWidth / opacity / fontSize / textAlign / bold ...
  data JSON NOT NULL,                        -- 类型私有：连线端点、便签颜色、分组成员顺序 ...
  recover_nonce VARCHAR(32) NULL,            -- 本次写入将删除的对象的恢复标识（撤销）；NULL 表示正常删除
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY board_nodes_board (board_id, z_index),
  KEY board_nodes_parent (parent_id),
  CONSTRAINT board_nodes_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT board_nodes_parent FOREIGN KEY (parent_id) REFERENCES board_nodes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 画板快照：随页面版本留档，用于整体回滚（V1 不做差异高亮）
CREATE TABLE IF NOT EXISTS board_snapshots(
  id INT AUTO_INCREMENT PRIMARY KEY,
  board_id INT NOT NULL,
  page_version_id INT NULL,                 -- 关联的页面版本；页面版本被删时置空
  data MEDIUMTEXT NOT NULL,                 -- 该画板完整节点树的 JSON
  created_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY board_snapshots_board (board_id, id),
  CONSTRAINT board_snapshots_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
  CONSTRAINT board_snapshots_version FOREIGN KEY (page_version_id) REFERENCES page_versions(id) ON DELETE SET NULL,
  CONSTRAINT board_snapshots_creator FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
