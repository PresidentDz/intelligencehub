package com.zhixu.kb.page;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class CommentAnchorScopeSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public CommentAnchorScopeSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columns = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME='comment_anchors' AND COLUMN_NAME='anchor_scope'",
                Integer.class);
        if (columns != null && columns == 0) {
            jdbc.execute("ALTER TABLE comment_anchors ADD COLUMN anchor_scope VARCHAR(16) NOT NULL DEFAULT 'body'");
        }
    }
}
