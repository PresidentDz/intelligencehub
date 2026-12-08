package com.zhixu.kb.space;

import com.zhixu.kb.common.PublicId;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Adds the opaque public id used in space URLs and backfills existing spaces. The column is
 * added nullable first so the backfill can run, then tightened to NOT NULL.
 */
@Component
public class SpacePublicIdSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public SpacePublicIdSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columns = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='spaces' AND COLUMN_NAME='public_id'",
                Integer.class);
        if (columns != null && columns == 0) {
            jdbc.execute("ALTER TABLE spaces ADD COLUMN public_id VARCHAR(24) NULL, ADD UNIQUE KEY spaces_public_id (public_id)");
        }
        List<Integer> missing = jdbc.queryForList("SELECT id FROM spaces WHERE public_id IS NULL", Integer.class);
        for (int spaceId : missing) {
            assign(spaceId);
        }
        String nullable = jdbc.queryForObject(
                "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='spaces' AND COLUMN_NAME='public_id'",
                String.class);
        if ("YES".equals(nullable)) {
            jdbc.execute("ALTER TABLE spaces MODIFY COLUMN public_id VARCHAR(24) NOT NULL");
        }
    }

    private void assign(int spaceId) {
        for (int attempt = 0; ; attempt++) {
            try {
                jdbc.update("UPDATE spaces SET public_id=? WHERE id=?", PublicId.generate(), spaceId);
                return;
            } catch (DuplicateKeyException e) {
                if (attempt >= 4) throw e;
            }
        }
    }
}
