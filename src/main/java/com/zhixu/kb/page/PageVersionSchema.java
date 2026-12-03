package com.zhixu.kb.page;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Brings an existing page_versions table up to the current shape.
 *
 * <p>schema.sql only creates missing tables, so databases created before version metadata
 * existed need the new columns added in place. MySQL has no {@code ADD COLUMN IF NOT EXISTS},
 * hence the information_schema check.
 */
@Component
class PageVersionSchema implements ApplicationRunner {
    private static final String TABLE = "page_versions";

    private final JdbcTemplate jdbc;

    PageVersionSchema(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        addColumn("kind", "VARCHAR(16) NOT NULL DEFAULT 'auto'");
        addColumn("name", "VARCHAR(120) NOT NULL DEFAULT ''");
        addColumn("source_version_id", "INT NULL");
        addColumn("collab_version", "BIGINT NOT NULL DEFAULT 0");
    }

    private void addColumn(String name, String definition) {
        Integer existing = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.columns" +
                        " WHERE table_schema=DATABASE() AND table_name=? AND column_name=?",
                Integer.class, TABLE, name);
        if (existing != null && existing == 0)
            jdbc.execute("ALTER TABLE " + TABLE + " ADD COLUMN " + name + " " + definition);
    }
}
