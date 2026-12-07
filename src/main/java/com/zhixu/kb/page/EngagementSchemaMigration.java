package com.zhixu.kb.page;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Adds document and comment likes without requiring a manual database upgrade. */
@Component
public class EngagementSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public EngagementSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer versionColumn = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS" +
                        " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pages' AND COLUMN_NAME='engagement_version'",
                Integer.class);
        if (versionColumn == null || versionColumn == 0) {
            jdbc.execute("ALTER TABLE pages ADD COLUMN engagement_version BIGINT NOT NULL DEFAULT 0");
        }
        jdbc.execute("CREATE TABLE IF NOT EXISTS page_likes(" +
                "page_id INT NOT NULL," +
                "user_id INT NOT NULL," +
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                "PRIMARY KEY (page_id,user_id)," +
                "KEY page_likes_recent (page_id,created_at)," +
                "CONSTRAINT page_likes_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE," +
                "CONSTRAINT page_likes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE" +
                ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        jdbc.execute("CREATE TABLE IF NOT EXISTS comment_likes(" +
                "comment_id INT NOT NULL," +
                "user_id INT NOT NULL," +
                "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                "PRIMARY KEY (comment_id,user_id)," +
                "KEY comment_likes_recent (comment_id,created_at)," +
                "CONSTRAINT comment_likes_comment FOREIGN KEY (comment_id) REFERENCES comments(id) ON DELETE CASCADE," +
                "CONSTRAINT comment_likes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE" +
                ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    }
}
