package com.zhixu.kb.page;

import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * New-schema checks, legacy upgrade backfills and repeated-execution idempotency for
 * {@link PagePermissionSchemaMigration} (PRD §5.2/§5.3).
 */
public final class PagePermissionSchemaMigrationTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");
    private static final String FILE_A = "0123456789abcdef0123456789abcdef.png";
    private static final String FILE_B = "fedcba9876543210fedcba9876543210.png";
    private static int checks;

    public static void main(String[] args) throws Exception {
        testFreshSchemaDeclaresAllNewObjects();
        testLegacyUpgradeBackfillsAndIsRepeatable();
        System.out.println("ok PagePermissionSchemaMigrationTest (" + checks + " assertions)");
    }

    private static void testFreshSchemaDeclaresAllNewObjects() throws Exception {
        TestDb db = TestDb.createEmpty();
        if (db == null) return;
        try {
            DriverManagerDataSource dataSource = new DriverManagerDataSource(db.url, USER, PASSWORD);
            try (Connection connection = dataSource.getConnection()) {
                ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
            }
            assertEqual(1, columnCount(db.jdbc, "pages", "owner_id"), "schema.sql creates pages.owner_id");
            assertEqual(1, columnCount(db.jdbc, "page_visits", "visit_count"), "schema.sql creates visit_count");
            assertEqual(1, columnCount(db.jdbc, "page_visits", "first_visited_at"),
                    "schema.sql creates first_visited_at");
            for (String table : List.of("page_permissions", "page_permission_requests", "page_permission_settings", "page_operation_logs",
                    "user_document_privacy", "page_visit_daily", "page_file_refs")) {
                assertEqual(1, tableCount(db.jdbc, table), "schema.sql creates " + table);
            }

            db.jdbc.update("INSERT INTO users(id,username,name,password_salt,password_hash,role,department,active)" +
                            " VALUES(1,'fresh','新库成员','00000000000000000000000000000000',?,'member','',1)",
                    "0".repeat(64));
            db.jdbc.update("INSERT INTO spaces(id,public_id,name,created_by) VALUES(1,'spacefresh','空间',1)");
            db.jdbc.update("INSERT INTO pages(id,public_id,space_id,title,content,plain_text,created_by,updated_by,owner_id)" +
                    " VALUES(1,'pagefresh',1,'标题','<p>正文</p>','正文',1,1,1)");
            PagePermissionSchemaMigration migration =
                    new PagePermissionSchemaMigration(db.jdbc, new PageFileRefService(db.jdbc));
            migration.run(null);
            migration.run(null);
            assertEqual(1, db.jdbc.queryForObject("SELECT COUNT(*) FROM pages", Integer.class),
                    "repeated migration does not duplicate pages");
            assertEqual(1, db.jdbc.queryForObject("SELECT owner_id FROM pages WHERE id=1", Integer.class),
                    "fresh install keeps its owner id");
        } finally {
            db.drop();
        }
    }

    private static void testLegacyUpgradeBackfillsAndIsRepeatable() {
        TestDb db = TestDb.createLegacy();
        if (db == null) return;
        try {
            seedLegacy(db.jdbc);
            PagePermissionSchemaMigration migration =
                    new PagePermissionSchemaMigration(db.jdbc, new PageFileRefService(db.jdbc));
            migration.run(null);

            assertEqual(10, db.jdbc.queryForObject("SELECT owner_id FROM pages WHERE id=1", Integer.class),
                    "existing page owner is backfilled from created_by");
            assertEqual(20, db.jdbc.queryForObject("SELECT owner_id FROM pages WHERE id=2", Integer.class),
                    "all existing pages are backfilled");
            assertEqual("legacy-one", db.jdbc.queryForObject("SELECT legacy_marker FROM pages WHERE id=1", String.class),
                    "old columns remain readable after the additive migration");
            assertEqual("editor", db.jdbc.queryForObject(
                    "SELECT role FROM space_members WHERE space_id=1 AND user_id=10", String.class),
                    "space member data is untouched");
            assertEqual("reader", db.jdbc.queryForObject(
                    "SELECT role FROM space_members WHERE space_id=1 AND user_id=20", String.class),
                    "space role data is untouched");

            Map<String, Object> visit = db.jdbc.queryForMap(
                    "SELECT visit_count,first_visited_at,visited_at FROM page_visits" +
                            " WHERE user_id=10 AND page_id=1");
            assertEqual(1, ((Number) visit.get("visit_count")).intValue(), "legacy visit count starts at one");
            assertEqual(visit.get("visited_at"), visit.get("first_visited_at"),
                    "first_visited_at is backfilled from the legacy visited_at");

            assertEqual(0, db.jdbc.queryForObject("SELECT COUNT(*) FROM page_permissions", Integer.class),
                    "migration does not pre-populate page permissions");
            assertEqual(0, db.jdbc.queryForObject("SELECT COUNT(*) FROM page_permission_requests", Integer.class),
                    "migration does not pre-populate permission requests");
            assertEqual(0, db.jdbc.queryForObject("SELECT COUNT(*) FROM page_permission_settings", Integer.class),
                    "migration does not pre-populate page settings");
            assertEqual(0, db.jdbc.queryForObject("SELECT COUNT(*) FROM user_document_privacy", Integer.class),
                    "migration does not pre-populate privacy rows");
            assertEqual(0, db.jdbc.queryForObject("SELECT COUNT(*) FROM page_operation_logs", Integer.class),
                    "migration does not create fake operation logs");

            List<Map<String, Object>> refs = db.jdbc.queryForList(
                    "SELECT file_name,page_id,ref_kind FROM page_file_refs ORDER BY file_name,ref_kind");
            assertEqual(3, refs.size(), "body and comment references are rebuilt and deduplicated");
            assertEqual(FILE_A, refs.get(0).get("file_name"), "deduplicated file reference is FILE_A");
            assertEqual("body", refs.get(0).get("ref_kind"), "body reference is rebuilt");
            assertEqual("comment", refs.get(1).get("ref_kind"), "comment reference is rebuilt");

            db.jdbc.update("UPDATE pages SET owner_id=20 WHERE id=1");
            db.jdbc.update("UPDATE page_visits SET visit_count=7,first_visited_at='2024-01-02 03:04:05'" +
                    " WHERE user_id=10 AND page_id=1");
            db.jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                    " VALUES(1,20,'none',1,10,10)");
            db.jdbc.update("INSERT INTO page_permission_settings(page_id,updated_by) VALUES(1,10)");
            db.jdbc.update("INSERT INTO user_document_privacy(user_id,record_visits,show_avatar) VALUES(10,0,0)");
            db.jdbc.update("UPDATE pages SET content='<p>changed</p>' WHERE id=1");

            migration.run(null);
            migration.run(null);

            assertEqual(20, db.jdbc.queryForObject("SELECT owner_id FROM pages WHERE id=1", Integer.class),
                    "repeated migration never overwrites an existing owner_id");
            Map<String, Object> preserved = db.jdbc.queryForMap(
                    "SELECT visit_count,DATE_FORMAT(first_visited_at,'%Y-%m-%d %H:%i:%s') first_visited_at" +
                            " FROM page_visits WHERE user_id=10 AND page_id=1");
            assertEqual(7, ((Number) preserved.get("visit_count")).intValue(),
                    "repeated migration preserves accumulated visit_count");
            assertEqual("2024-01-02 03:04:05", preserved.get("first_visited_at"),
                    "repeated migration preserves an existing first_visited_at");
            assertEqual("none", db.jdbc.queryForObject(
                    "SELECT role FROM page_permissions WHERE page_id=1 AND user_id=20", String.class),
                    "repeated migration preserves explicit ACL rows");
            assertEqual(1, db.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permission_settings WHERE page_id=1", Integer.class),
                    "repeated migration preserves settings rows");
            assertEqual(0, db.jdbc.queryForObject(
                    "SELECT record_visits FROM user_document_privacy WHERE user_id=10", Integer.class),
                    "repeated migration preserves personal privacy");
            assertEqual(0, db.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_file_refs WHERE page_id=1 AND ref_kind='body'", Integer.class),
                    "repeated migration rebuilds changed body references without stale rows");
            assertEqual(2, db.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_file_refs WHERE page_id=1 AND ref_kind='comment'", Integer.class),
                    "repeated migration keeps comment references");
            assertEqual(2, db.jdbc.queryForObject("SELECT COUNT(*) FROM pages", Integer.class),
                    "repeated migration keeps the original page count");
        } finally {
            db.drop();
        }
    }

    private static void seedLegacy(JdbcTemplate jdbc) {
        jdbc.update("INSERT INTO users(id) VALUES(10),(20)");
        jdbc.update("INSERT INTO spaces(id) VALUES(1)");
        jdbc.update("INSERT INTO space_members(space_id,user_id,role) VALUES(1,10,'editor'),(1,20,'reader')");
        jdbc.update("INSERT INTO pages(id,created_by,content,legacy_marker) VALUES" +
                        "(1,10,?, 'legacy-one'),(2,20,'<p>two</p>','legacy-two')",
                "<p><img src=\"/api/files/" + FILE_A + "\"><img src=\"/api/files/" + FILE_A + "\"></p>");
        jdbc.update("INSERT INTO page_visits(user_id,page_id,visited_at) VALUES" +
                "(10,1,'2025-02-03 04:05:06'),(20,2,'2025-03-04 05:06:07')");
        jdbc.update("INSERT INTO files(name) VALUES(?)", FILE_A);
        jdbc.update("INSERT INTO files(name) VALUES(?)", FILE_B);
        jdbc.update("INSERT INTO comments(id,page_id) VALUES(1,1)");
        jdbc.update("INSERT INTO comment_images(comment_id,file_name) VALUES(1,?),(1,?)", FILE_A, FILE_B);
    }

    private static int tableCount(JdbcTemplate jdbc, String table) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
                Integer.class, table);
        return count == null ? 0 : count;
    }

    private static int columnCount(JdbcTemplate jdbc, String table, String column) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME=? AND COLUMN_NAME=?", Integer.class, table, column);
        return count == null ? 0 : count;
    }

    private static void assertEqual(Object expected, Object actual, String message) {
        checks++;
        if (!Objects.equals(expected, actual))
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
    }

    private static final class TestDb {
        final String name;
        final String url;
        final JdbcTemplate jdbc;

        private TestDb(String name, String url, JdbcTemplate jdbc) {
            this.name = name;
            this.url = url;
            this.jdbc = jdbc;
        }

        static TestDb createLegacy() {
            TestDb db = createEmpty();
            if (db == null) return null;
            try {
                db.jdbc.execute("CREATE TABLE users(id INT PRIMARY KEY) ENGINE=InnoDB");
                db.jdbc.execute("CREATE TABLE spaces(id INT PRIMARY KEY) ENGINE=InnoDB");
                db.jdbc.execute("CREATE TABLE space_members(space_id INT NOT NULL,user_id INT NOT NULL," +
                        "role VARCHAR(16) NOT NULL,PRIMARY KEY(space_id,user_id)) ENGINE=InnoDB");
                db.jdbc.execute("CREATE TABLE pages(id INT PRIMARY KEY,created_by INT NOT NULL," +
                        "content MEDIUMTEXT NOT NULL,legacy_marker VARCHAR(40) NOT NULL) ENGINE=InnoDB");
                db.jdbc.execute("CREATE TABLE page_visits(user_id INT NOT NULL,page_id INT NOT NULL," +
                        "visited_at DATETIME NOT NULL,PRIMARY KEY(user_id,page_id)) ENGINE=InnoDB");
                db.jdbc.execute("CREATE TABLE files(name VARCHAR(64) PRIMARY KEY) ENGINE=InnoDB");
                db.jdbc.execute("CREATE TABLE comments(id INT PRIMARY KEY,page_id INT NOT NULL) ENGINE=InnoDB");
                db.jdbc.execute("CREATE TABLE comment_images(id INT AUTO_INCREMENT PRIMARY KEY," +
                        "comment_id INT NOT NULL,file_name VARCHAR(64) NOT NULL) ENGINE=InnoDB");
                return db;
            } catch (Exception ex) {
                db.drop();
                throw new IllegalStateException("could not create the legacy permission fixture", ex);
            }
        }

        static TestDb createEmpty() {
            String name = "zhixu_permission_migration_test_" + Long.toHexString(System.nanoTime());
            try {
                try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
                     Statement statement = connection.createStatement()) {
                    statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
                }
                String url = SERVER_URL.replaceFirst("/\\?", "/" + name + "?");
                JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(url, USER, PASSWORD));
                return new TestDb(name, url, jdbc);
            } catch (Exception ex) {
                System.out.println("PagePermissionSchemaMigrationTest: database checks skipped (" + ex.getMessage() + ")");
                dropDatabase(name);
                return null;
            }
        }

        void drop() {
            dropDatabase(name);
        }

        private static void dropDatabase(String name) {
            try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
                 Statement statement = connection.createStatement()) {
                statement.execute("DROP DATABASE IF EXISTS " + name);
            } catch (Exception ignored) {
                // Best-effort cleanup of this test's own schema.
            }
        }
    }
}
