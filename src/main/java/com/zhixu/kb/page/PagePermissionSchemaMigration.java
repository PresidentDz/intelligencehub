package com.zhixu.kb.page;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.util.List;
import java.util.Objects;

/**
 * Idempotent incremental migration for page permissions, page information and access privacy.
 * Existing rows keep their old effective access because no permission/settings/privacy rows are
 * pre-populated and owner values only fill NULLs.
 */
@Component
public class PagePermissionSchemaMigration implements ApplicationRunner {
    private static final String LOCK_NAME = "zhixu_page_permission_schema_migration";

    private static final String PAGE_PERMISSIONS_SQL =
            "CREATE TABLE IF NOT EXISTS page_permissions(" +
                    "page_id INT NOT NULL," +
                    "user_id INT NOT NULL," +
                    "role VARCHAR(16) NOT NULL," +
                    "include_descendants TINYINT NOT NULL DEFAULT 0," +
                    "created_by INT NOT NULL," +
                    "updated_by INT NOT NULL," +
                    "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "PRIMARY KEY (page_id, user_id)," +
                    "KEY page_permissions_user (user_id)," +
                    "CONSTRAINT page_permissions_role CHECK (role IN ('manage', 'edit', 'read', 'none'))," +
                    "CONSTRAINT page_permissions_descendants CHECK (include_descendants IN (0, 1))," +
                    "CONSTRAINT page_permissions_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE," +
                    "CONSTRAINT page_permissions_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE," +
                    "CONSTRAINT page_permissions_creator FOREIGN KEY (created_by) REFERENCES users(id)," +
                    "CONSTRAINT page_permissions_updater FOREIGN KEY (updated_by) REFERENCES users(id)" +
                    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private static final String SETTINGS_SQL =
            "CREATE TABLE IF NOT EXISTS page_permission_settings(" +
                    "page_id INT PRIMARY KEY," +
                    "copy_min_role VARCHAR(16) NOT NULL DEFAULT 'read'," +
                    "export_min_role VARCHAR(16) NOT NULL DEFAULT 'edit'," +
                    "comment_min_role VARCHAR(16) NOT NULL DEFAULT 'read'," +
                    "collaborator_min_role VARCHAR(16) NOT NULL DEFAULT 'manage'," +
                    "audience_min_role VARCHAR(16) NOT NULL DEFAULT 'read'," +
                    "updated_by INT NOT NULL," +
                    "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "CONSTRAINT settings_copy CHECK (copy_min_role IN ('read', 'edit', 'manage'))," +
                    "CONSTRAINT settings_export CHECK (export_min_role IN ('read', 'edit', 'manage'))," +
                    "CONSTRAINT settings_comment CHECK (comment_min_role IN ('read', 'edit', 'manage'))," +
                    "CONSTRAINT settings_collaborator CHECK (collaborator_min_role IN ('read', 'edit', 'manage'))," +
                    "CONSTRAINT settings_audience CHECK (audience_min_role IN ('read', 'edit', 'manage'))," +
                    "CONSTRAINT settings_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE," +
                    "CONSTRAINT settings_updater FOREIGN KEY (updated_by) REFERENCES users(id)" +
                    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private static final String REQUESTS_SQL =
            "CREATE TABLE IF NOT EXISTS page_permission_requests(" +
                    "id INT AUTO_INCREMENT PRIMARY KEY," +
                    "page_id INT NOT NULL," +
                    "requester_id INT NOT NULL," +
                    "version INT NOT NULL DEFAULT 1," +
                    "status VARCHAR(16) NOT NULL," +
                    "requested_role VARCHAR(16) NOT NULL," +
                    "note VARCHAR(200) NULL," +
                    "reviewer_id INT NULL," +
                    "granted_role VARCHAR(16) NULL," +
                    "review_note VARCHAR(200) NULL," +
                    "submitted_at DATETIME NOT NULL," +
                    "reviewed_at DATETIME NULL," +
                    "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "UNIQUE KEY permission_request_page_requester (page_id, requester_id)," +
                    "KEY permission_request_pending (page_id, status, submitted_at, id)," +
                    "KEY permission_request_requester (requester_id, updated_at, id)," +
                    "CONSTRAINT permission_request_status CHECK (status IN ('pending', 'approved', 'rejected'))," +
                    "CONSTRAINT permission_request_requested_role CHECK (requested_role IN ('read', 'edit', 'manage'))," +
                    "CONSTRAINT permission_request_granted_role CHECK (granted_role IS NULL OR granted_role IN ('read', 'edit', 'manage'))," +
                    "CONSTRAINT permission_request_state CHECK (" +
                    "(status = 'pending' AND reviewer_id IS NULL AND granted_role IS NULL AND reviewed_at IS NULL)" +
                    " OR (status = 'approved' AND reviewer_id IS NOT NULL AND granted_role IS NOT NULL AND reviewed_at IS NOT NULL)" +
                    " OR (status = 'rejected' AND reviewer_id IS NOT NULL AND granted_role IS NULL AND reviewed_at IS NOT NULL))," +
                    "CONSTRAINT permission_request_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE," +
                    "CONSTRAINT permission_request_requester FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE," +
                    "CONSTRAINT permission_request_reviewer FOREIGN KEY (reviewer_id) REFERENCES users(id) ON DELETE RESTRICT" +
                    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private static final String LOGS_SQL =
            "CREATE TABLE IF NOT EXISTS page_operation_logs(" +
                    "id INT AUTO_INCREMENT PRIMARY KEY," +
                    "page_id INT NOT NULL," +
                    "actor_id INT NOT NULL," +
                    "category VARCHAR(24) NOT NULL," +
                    "action VARCHAR(64) NOT NULL," +
                    "target_user_id INT NULL," +
                    "target_label VARCHAR(240) NOT NULL DEFAULT ''," +
                    "before_value TEXT NULL," +
                    "after_value TEXT NULL," +
                    "detail_json JSON NULL," +
                    "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "KEY logs_page (page_id, created_at, id)," +
                    "KEY logs_category (page_id, category, created_at, id)," +
                    "CONSTRAINT logs_category_check CHECK (category IN ('share', 'duplicate', 'download', 'permission_change'))," +
                    "CONSTRAINT logs_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE," +
                    "CONSTRAINT logs_actor FOREIGN KEY (actor_id) REFERENCES users(id)," +
                    "CONSTRAINT logs_target FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE SET NULL" +
                    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private static final String PRIVACY_SQL =
            "CREATE TABLE IF NOT EXISTS user_document_privacy(" +
                    "user_id INT PRIMARY KEY," +
                    "record_visits TINYINT NOT NULL DEFAULT 1," +
                    "show_avatar TINYINT NOT NULL DEFAULT 1," +
                    "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "CONSTRAINT privacy_record CHECK (record_visits IN (0, 1))," +
                    "CONSTRAINT privacy_avatar CHECK (show_avatar IN (0, 1))," +
                    "CONSTRAINT privacy_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE" +
                    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private static final String VISIT_DAILY_SQL =
            "CREATE TABLE IF NOT EXISTS page_visit_daily(" +
                    "page_id INT NOT NULL," +
                    "user_id INT NOT NULL," +
                    "visit_date DATE NOT NULL," +
                    "visit_count INT NOT NULL DEFAULT 1," +
                    "last_visited_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                    "PRIMARY KEY (page_id, user_id, visit_date)," +
                    "KEY visits_daily_page (page_id, visit_date)," +
                    "KEY visits_daily_user (user_id)," +
                    "CONSTRAINT visits_daily_page_fk FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE," +
                    "CONSTRAINT visits_daily_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE" +
                    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private static final String FILE_REFS_SQL =
            "CREATE TABLE IF NOT EXISTS page_file_refs(" +
                    "file_name VARCHAR(64) NOT NULL," +
                    "page_id INT NOT NULL," +
                    "ref_kind VARCHAR(16) NOT NULL," +
                    "PRIMARY KEY (file_name, page_id, ref_kind)," +
                    "KEY page_file_refs_page (page_id)," +
                    "CONSTRAINT page_file_refs_kind CHECK (ref_kind IN ('body', 'comment'))," +
                    "CONSTRAINT page_file_refs_file FOREIGN KEY (file_name) REFERENCES files(name) ON DELETE CASCADE," +
                    "CONSTRAINT page_file_refs_page_fk FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE" +
                    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private final JdbcTemplate jdbc;
    private final PageFileRefService fileRefs;
    private final TransactionTemplate transactions;

    public PagePermissionSchemaMigration(JdbcTemplate jdbc, PageFileRefService fileRefs) {
        this.jdbc = jdbc;
        this.fileRefs = fileRefs;
        DataSource dataSource = Objects.requireNonNull(jdbc.getDataSource(), "JdbcTemplate data source");
        this.transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    }

    @Override
    public void run(ApplicationArguments args) {
        transactions.executeWithoutResult(status -> {
            Integer locked = jdbc.queryForObject("SELECT GET_LOCK(?, 60)", Integer.class, LOCK_NAME);
            if (locked == null || locked != 1)
                throw new IllegalStateException("无法获取页面权限迁移锁");
            try {
                migrate();
            } finally {
                jdbc.queryForObject("SELECT RELEASE_LOCK(?)", Integer.class, LOCK_NAME);
            }
        });
    }

    private void migrate() {
        if (!hasColumn("pages", "owner_id")) {
            jdbc.execute("ALTER TABLE pages ADD COLUMN owner_id INT NULL AFTER created_by");
        }
        if (!hasIndex("pages", "pages_owner")) {
            jdbc.execute("ALTER TABLE pages ADD KEY pages_owner (owner_id)");
        }
        if (!hasConstraint("pages", "pages_owner_user")) {
            jdbc.execute("ALTER TABLE pages ADD CONSTRAINT pages_owner_user FOREIGN KEY (owner_id) REFERENCES users(id)");
        }
        jdbc.update("UPDATE pages SET owner_id=created_by WHERE owner_id IS NULL");

        if (!hasColumn("page_visits", "visit_count")) {
            jdbc.execute("ALTER TABLE page_visits ADD COLUMN visit_count INT NOT NULL DEFAULT 1");
        }
        if (!hasColumn("page_visits", "first_visited_at")) {
            jdbc.execute("ALTER TABLE page_visits ADD COLUMN first_visited_at DATETIME NULL");
        }
        if (!hasIndex("page_visits", "visits_page")) {
            jdbc.execute("ALTER TABLE page_visits ADD KEY visits_page (page_id, visited_at)");
        }
        jdbc.update("UPDATE page_visits SET first_visited_at=visited_at WHERE first_visited_at IS NULL");

        jdbc.execute(PAGE_PERMISSIONS_SQL);
        jdbc.execute(REQUESTS_SQL);
        jdbc.execute(SETTINGS_SQL);
        jdbc.execute(LOGS_SQL);
        jdbc.execute(PRIVACY_SQL);
        jdbc.execute(VISIT_DAILY_SQL);
        jdbc.execute(FILE_REFS_SQL);

        // Rebuild only reference rows; the primary key makes the operation idempotent.
        List<Integer> pageIds = jdbc.queryForList("SELECT id FROM pages ORDER BY id", Integer.class);
        for (Integer pageId : pageIds) fileRefs.rebuildAll(pageId);
    }

    private boolean hasColumn(String table, String column) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME=? AND COLUMN_NAME=?",
                Integer.class, table, column);
        return count != null && count > 0;
    }

    private boolean hasIndex(String table, String index) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME=? AND INDEX_NAME=?",
                Integer.class, table, index);
        return count != null && count > 0;
    }

    private boolean hasConstraint(String table, String constraint) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME=? AND CONSTRAINT_NAME=?",
                Integer.class, table, constraint);
        return count != null && count > 0;
    }
}
