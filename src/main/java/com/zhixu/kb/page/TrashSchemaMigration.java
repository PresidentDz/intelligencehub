package com.zhixu.kb.page;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Adds the soft-delete column used by the trash (recycle bin) feature. */
@Component
public class TrashSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public TrashSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columnCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pages' AND COLUMN_NAME='deleted_at'",
                Integer.class);
        if (columnCount != null && columnCount == 0) {
            jdbc.execute("ALTER TABLE pages ADD COLUMN deleted_at DATETIME NULL, ADD KEY pages_deleted (deleted_at)");
        }
    }
}
