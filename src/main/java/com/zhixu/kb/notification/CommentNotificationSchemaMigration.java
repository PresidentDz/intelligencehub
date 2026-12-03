package com.zhixu.kb.notification;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Adds the comment link used by "someone @mentioned you in a comment" notifications. */
@Component
public class CommentNotificationSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public CommentNotificationSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columns = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME='notifications' AND COLUMN_NAME='comment_id'",
                Integer.class);
        if (columns != null && columns == 0) {
            jdbc.execute("ALTER TABLE notifications ADD COLUMN comment_id INT NULL");
        }
    }
}
