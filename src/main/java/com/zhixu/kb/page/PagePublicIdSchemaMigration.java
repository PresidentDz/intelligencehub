package com.zhixu.kb.page;

import com.zhixu.kb.common.PublicId;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Adds the opaque public id used in article URLs and backfills existing pages. The column is
 * added nullable first so the backfill can run, then tightened to NOT NULL.
 */
@Component
public class PagePublicIdSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public PagePublicIdSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columns = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pages' AND COLUMN_NAME='public_id'",
                Integer.class);
        if (columns != null && columns == 0) {
            jdbc.execute("ALTER TABLE pages ADD COLUMN public_id VARCHAR(24) NULL, ADD UNIQUE KEY pages_public_id (public_id)");
        }
        List<Integer> missing = jdbc.queryForList("SELECT id FROM pages WHERE public_id IS NULL", Integer.class);
        for (int pageId : missing) {
            assign(pageId);
        }
        String nullable = jdbc.queryForObject(
                "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pages' AND COLUMN_NAME='public_id'",
                String.class);
        if ("YES".equals(nullable)) {
            jdbc.execute("ALTER TABLE pages MODIFY COLUMN public_id VARCHAR(24) NOT NULL");
        }
    }

    private void assign(int pageId) {
        for (int attempt = 0; ; attempt++) {
            try {
                jdbc.update("UPDATE pages SET public_id=? WHERE id=?", PublicId.generate(), pageId);
                return;
            } catch (DuplicateKeyException e) {
                if (attempt >= 4) throw e;
            }
        }
    }
}
