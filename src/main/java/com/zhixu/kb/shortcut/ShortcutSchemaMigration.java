package com.zhixu.kb.shortcut;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Creates the {@code shortcuts} table on databases that predate the feature.
 *
 * <p>{@code schema.sql} already creates it on a fresh install; this runner adds it to an
 * existing installation, following the idempotent information_schema check used by
 * {@code TrashSchemaMigration}.
 */
@Component
public class ShortcutSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public ShortcutSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer tables = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='shortcuts'",
                Integer.class);
        if (tables != null && tables == 0) {
            jdbc.execute("CREATE TABLE IF NOT EXISTS shortcuts("
                    + "id INT AUTO_INCREMENT PRIMARY KEY,"
                    + "user_id INT NOT NULL,"
                    + "page_id INT NULL,"
                    + "space_id INT NULL,"
                    + "position INT NOT NULL DEFAULT 0,"
                    + "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                    + "KEY shortcuts_user (user_id, position, id),"
                    + "CONSTRAINT shortcuts_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,"
                    + "CONSTRAINT shortcuts_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,"
                    + "CONSTRAINT shortcuts_space FOREIGN KEY (space_id) REFERENCES spaces(id) ON DELETE CASCADE,"
                    + "CONSTRAINT shortcuts_target CHECK ((page_id IS NULL) <> (space_id IS NULL))"
                    + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        }
    }
}
