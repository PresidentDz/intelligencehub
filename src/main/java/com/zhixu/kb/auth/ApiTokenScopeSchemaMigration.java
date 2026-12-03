package com.zhixu.kb.auth;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Adds the read/write scope to personal access tokens created before scopes existed. */
@Component
public class ApiTokenScopeSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public ApiTokenScopeSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        Integer columns = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME='api_tokens' AND COLUMN_NAME='scope'",
                Integer.class);
        if (columns != null && columns == 0) {
            // Existing tokens keep their current (write) abilities.
            jdbc.execute("ALTER TABLE api_tokens ADD COLUMN scope VARCHAR(16) NOT NULL DEFAULT 'write' AFTER token_hash");
        }
    }
}
