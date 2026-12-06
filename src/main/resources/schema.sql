-- MySQL 8+ schema. Runs on every start; CREATE TABLE IF NOT EXISTS leaves existing tables alone.
-- All timestamps are UTC (the JDBC URL forces the session time zone to UTC).

CREATE TABLE IF NOT EXISTS users(
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  password_salt CHAR(32) NOT NULL,
  password_hash CHAR(64) NOT NULL,
  role VARCHAR(16) NOT NULL DEFAULT 'member',
  department VARCHAR(100) NOT NULL DEFAULT '',
  active TINYINT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT users_role CHECK (role IN ('admin', 'member'))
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
  created_by INT NOT NULL,
  updated_by INT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  KEY pages_tree (space_id, parent_id, position),
  KEY pages_deleted (deleted_at),
  CONSTRAINT pages_space FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE,
  CONSTRAINT pages_parent FOREIGN KEY (parent_id) REFERENCES pages(id),
  CONSTRAINT pages_creator FOREIGN KEY (created_by) REFERENCES users(id),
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
  PRIMARY KEY (user_id, page_id),
  KEY visits_user (user_id, visited_at),
  CONSTRAINT visits_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT visits_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE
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
