package com.zhixu.kb.page;

import com.zhixu.kb.common.PublicId;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Adds the opaque public id used in comment links and backfills existing comments. The column
 * is added nullable first so the backfill can run, then tightened to NOT NULL.
 */
@Component
public class CommentPublicIdSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public CommentPublicIdSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columns = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='comments' AND COLUMN_NAME='public_id'",
                Integer.class);
        if (columns != null && columns == 0) {
            jdbc.execute("ALTER TABLE comments ADD COLUMN public_id VARCHAR(24) NULL, ADD UNIQUE KEY comments_public_id (public_id)");
        }
        List<Integer> missing = jdbc.queryForList("SELECT id FROM comments WHERE public_id IS NULL", Integer.class);
        for (int commentId : missing) {
            assign(commentId);
        }
        String nullable = jdbc.queryForObject(
                "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='comments' AND COLUMN_NAME='public_id'",
                String.class);
        if ("YES".equals(nullable)) {
            jdbc.execute("ALTER TABLE comments MODIFY COLUMN public_id VARCHAR(24) NOT NULL");
        }
    }

    private void assign(int commentId) {
        for (int attempt = 0; ; attempt++) {
            try {
                jdbc.update("UPDATE comments SET public_id=? WHERE id=?", PublicId.generate(), commentId);
                return;
            } catch (DuplicateKeyException e) {
                if (attempt >= 4) throw e;
            }
        }
    }
}
