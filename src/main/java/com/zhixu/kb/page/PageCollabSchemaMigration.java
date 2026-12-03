package com.zhixu.kb.page;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Adds the operational-transform version counter to existing page tables. */
@Component
public class PageCollabSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public PageCollabSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columnCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME='pages' AND COLUMN_NAME='collab_version'",
                Integer.class);
        if (columnCount != null && columnCount == 0) {
            jdbc.execute("ALTER TABLE pages ADD COLUMN collab_version BIGINT NOT NULL DEFAULT 0");
        }
    }
}
