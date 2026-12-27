package com.zhixu.kb.admin;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Creates and backfills department records without changing any user permission or active
 * state. The association update and completion marker share one transaction; schema changes
 * may have committed when a failed run ends, but the service stays unavailable until retried
 * mapping succeeds.
 */
@Component
public class DepartmentSchemaMigration implements ApplicationRunner {
    private static final String TABLE_SQL = "CREATE TABLE IF NOT EXISTS departments("
            + "id INT AUTO_INCREMENT PRIMARY KEY,"
            + "name VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,"
            + "active TINYINT NOT NULL DEFAULT 1,"
            + "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
            + "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
            + "UNIQUE KEY departments_name (name),"
            + "CONSTRAINT departments_active CHECK (active IN (0, 1))"
            + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
    private static final String STATE_SQL = "CREATE TABLE IF NOT EXISTS department_migration_state("
            + "id TINYINT PRIMARY KEY,"
            + "completed TINYINT NOT NULL DEFAULT 0,"
            + "completed_at DATETIME NULL,"
            + "CONSTRAINT department_migration_singleton CHECK (id = 1)"
            + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public DepartmentSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        DataSource dataSource = Objects.requireNonNull(jdbc.getDataSource(), "JdbcTemplate data source");
        this.transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    }

    @Override
    public void run(ApplicationArguments args) {
        ensureSchema();
        jdbc.update("INSERT IGNORE INTO department_migration_state(id,completed) VALUES(1,0)");
        transactions.executeWithoutResult(status -> migrateAssociations());
    }

    private void ensureSchema() {
        if (!hasTable("departments")) jdbc.execute(TABLE_SQL);
        if (!hasTable("department_migration_state")) jdbc.execute(STATE_SQL);
        if (!hasColumn("users", "department_id")) {
            jdbc.execute("ALTER TABLE users ADD COLUMN department_id INT NULL AFTER department");
        }
        if (!hasIndex("users", "users_department_id")) {
            jdbc.execute("ALTER TABLE users ADD KEY users_department_id (department_id)");
        }
        if (!hasConstraint("users", "users_department")) {
            jdbc.execute("ALTER TABLE users ADD CONSTRAINT users_department"
                    + " FOREIGN KEY (department_id) REFERENCES departments(id)");
        }
    }

    private void migrateAssociations() {
        Integer completed = jdbc.queryForObject(
                "SELECT completed FROM department_migration_state WHERE id=1 FOR UPDATE", Integer.class);
        if (completed != null && completed == 1) return;

        Map<String, DepartmentState> departments = new LinkedHashMap<>();
        jdbc.query("SELECT id,name,active FROM departments ORDER BY id", rs -> {
            departments.put(rs.getString("name"),
                    new DepartmentState(rs.getInt("id"), rs.getBoolean("active")));
        });

        List<LegacyUser> users = jdbc.query(
                "SELECT id,department FROM users WHERE department_id IS NULL ORDER BY id FOR UPDATE",
                (rs, row) -> new LegacyUser(rs.getInt("id"), rs.getString("department")));
        for (LegacyUser user : users) {
            String name = DepartmentRules.normalizeName(user.department());
            if (name.isEmpty()) {
                jdbc.update("UPDATE users SET department='' WHERE id=?", user.id());
                continue;
            }
            if (name.codePointCount(0, name.length()) > DepartmentRules.MAX_NAME_LENGTH) {
                throw new IllegalStateException("历史部门名称超过 100 个字符，用户 ID: " + user.id());
            }
            DepartmentState department = departments.get(name);
            if (department == null) {
                jdbc.update("INSERT INTO departments(name,active) VALUES(?,1)", name);
                Integer id = jdbc.queryForObject("SELECT id FROM departments WHERE name=?", Integer.class, name);
                department = new DepartmentState(Objects.requireNonNull(id), true);
                departments.put(name, department);
            }
            if (!department.active()) {
                throw new IllegalStateException("历史成员关联到了已停用部门: " + name);
            }
            jdbc.update("UPDATE users SET department_id=?,department=? WHERE id=?",
                    department.id(), name, user.id());
        }

        Integer invalid = jdbc.queryForObject(
                "SELECT COUNT(*) FROM users u JOIN departments d ON d.id=u.department_id WHERE d.active=0",
                Integer.class);
        if (invalid != null && invalid > 0) {
            throw new IllegalStateException("迁移结果包含关联到已停用部门的成员");
        }
        jdbc.update("UPDATE department_migration_state SET completed=1,completed_at=CURRENT_TIMESTAMP WHERE id=1");
    }

    private boolean hasTable(String table) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
                Integer.class, table);
        return count != null && count > 0;
    }

    private boolean hasColumn(String table, String column) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()"
                        + " AND TABLE_NAME=? AND COLUMN_NAME=?",
                Integer.class, table, column);
        return count != null && count > 0;
    }

    private boolean hasIndex(String table, String index) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE()"
                        + " AND TABLE_NAME=? AND INDEX_NAME=?",
                Integer.class, table, index);
        return count != null && count > 0;
    }

    private boolean hasConstraint(String table, String constraint) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE()"
                        + " AND TABLE_NAME=? AND CONSTRAINT_NAME=?",
                Integer.class, table, constraint);
        return count != null && count > 0;
    }

    private record LegacyUser(int id, String department) {}
    private record DepartmentState(int id, boolean active) {}
}
