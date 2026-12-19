package com.zhixu.kb.presence;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Adds the caret/selection, comment-anchor and board-editing columns used to show collaborators' presence. */
@Component
public class PresenceCursorSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public PresenceCursorSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        addColumn("cursor_block", "INT NULL");
        addColumn("cursor_offset", "INT NULL");
        addColumn("cursor_end_block", "INT NULL");
        addColumn("cursor_end_offset", "INT NULL");
        addColumn("comment_block", "INT NULL");
        addColumn("comment_offset", "INT NULL");
        addColumn("comment_end_block", "INT NULL");
        addColumn("comment_end_offset", "INT NULL");
        addColumn("editing_board_id", "INT NULL");
    }

    private void addColumn(String name, String definition) {
        Integer columnCount = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='page_presence' AND COLUMN_NAME=?",
                Integer.class, name);
        if (columnCount != null && columnCount == 0) {
            jdbc.execute("ALTER TABLE page_presence ADD COLUMN " + name + " " + definition);
        }
    }
}
