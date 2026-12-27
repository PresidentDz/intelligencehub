package com.zhixu.kb.admin;

import com.zhixu.kb.common.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Upgrade checks from the pre-department {@code users.department} text column: trimming,
 * preservation of disabled users and unrelated relationships, repeat execution, transaction
 * rollback before readiness and successful retry after repairing the blocker.
 */
public final class DepartmentSchemaMigrationTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");
    private static int checks;

    /** Surefire's JUnit 3-style POJO entry point. */
    public void testDepartmentSchemaMigration() throws Exception {
        main(new String[0]);
    }

    public static void main(String[] args) throws Exception {
        testFreshSchemaCanBeInitializedAndMigratedTwice();
        testMigratesLegacyTextAndIsIdempotent();
        testFailedMigrationRollsBackAndRetryConverges();
        System.out.println("ok DepartmentSchemaMigrationTest (" + checks + " assertions)");
    }

    private static void testFreshSchemaCanBeInitializedAndMigratedTwice() throws Exception {
        TestDb db = TestDb.createEmpty();
        if (db == null) return;
        try {
            DriverManagerDataSource dataSource = new DriverManagerDataSource(db.url, USER, PASSWORD);
            try (Connection connection = dataSource.getConnection()) {
                ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
            }
            db.jdbc.update("INSERT INTO users(id,username,name,password_salt,password_hash,role,department,active)"
                            + " VALUES(1,'fresh','新库成员','00000000000000000000000000000000',?,'member',' 产品部 ',1)",
                    "0".repeat(64));
            DepartmentSchemaMigration migration = new DepartmentSchemaMigration(db.jdbc);
            migration.run(null);
            migration.run(null);

            assertEqual(List.of("产品部"),
                    db.jdbc.queryForList("SELECT name FROM departments", String.class),
                    "the shipped schema supports a clean upgrade");
            assertEqual("产品部", db.jdbc.queryForObject(
                    "SELECT d.name FROM users u JOIN departments d ON d.id=u.department_id WHERE u.id=1",
                    String.class), "fresh-schema migration associates the normalized department");
            assertEqual(1, db.jdbc.queryForObject(
                    "SELECT completed FROM department_migration_state WHERE id=1", Integer.class),
                    "fresh-schema migration records completion");
        } finally {
            db.drop();
        }
    }

    private static void testMigratesLegacyTextAndIsIdempotent() {
        TestDb db = TestDb.create();
        if (db == null) return;
        try {
            seedLegacy(db.jdbc, new Object[][]{
                    {1, "one", "甲", "member", "研发部", 1},
                    {2, "two", "乙", "member", " \t研发部 \n", 0},
                    {3, "three", "丙", "member", "销售部", 1},
                    {4, "four", "丁", "member", "   ", 1},
                    {5, "five", "戊", "member", "研发 中心", 1},
                    {6, "six", "己", "member", "研发中心", 1},
            });
            db.jdbc.update("INSERT INTO spaces(id,name) VALUES(1,'设计空间')");
            db.jdbc.update("INSERT INTO space_members(space_id,user_id,role) VALUES"
                    + "(1,1,'admin'),(1,2,'editor'),(1,3,'reader'),(1,4,'reader')");

            DepartmentSchemaMigration migration = new DepartmentSchemaMigration(db.jdbc);
            migration.run(null);

            List<Map<String, Object>> departments = db.jdbc.queryForList(
                    "SELECT id,name,active FROM departments ORDER BY id");
            assertEqual(List.of("研发部", "销售部", "研发 中心", "研发中心"),
                    departments.stream().map(row -> row.get("name")).toList(),
                    "outer-whitespace variants merge while all other differences remain separate");
            assertTrue(departments.stream().allMatch(row -> ((Number) row.get("active")).intValue() == 1),
                    "migrated departments start active");

            Map<Integer, Long> associations = userDepartmentIds(db.jdbc);
            assertTrue(associations.get(1) != null && associations.get(1).equals(associations.get(2)),
                    "normal and disabled users with trimmed-equal text share one department");
            assertTrue(associations.get(3) != null && !associations.get(3).equals(associations.get(1)),
                    "a distinct department remains separate");
            assertEqual(null, associations.get(4), "a whitespace-only legacy value becomes unset");
            assertTrue(associations.get(5) != null && !associations.get(5).equals(associations.get(6)),
                    "internal-space and no-space names are not fuzzily merged");

            Map<String, Object> trimmed = db.jdbc.queryForMap(
                    "SELECT department,active,role FROM users WHERE id=2");
            assertEqual("研发部", trimmed.get("department"), "the legacy read column is normalized");
            assertEqual(0, ((Number) trimmed.get("active")).intValue(), "migration preserves disabled accounts");
            assertEqual("member", trimmed.get("role"), "migration preserves roles");
            assertEqual("", db.jdbc.queryForObject(
                    "SELECT department FROM users WHERE id=4", String.class), "blank legacy text stays empty");
            assertEqual(4, db.jdbc.queryForObject("SELECT COUNT(*) FROM space_members", Integer.class),
                    "space membership rows are untouched");
            assertEqual("editor", db.jdbc.queryForObject(
                    "SELECT role FROM space_members WHERE user_id=2", String.class),
                    "space permissions are untouched");
            new DepartmentService(db.jdbc).requireReady();

            Map<Integer, String> stableDepartments = departmentsById(db.jdbc);
            Map<Integer, Long> stableAssociations = userDepartmentIds(db.jdbc);
            db.jdbc.update("INSERT INTO departments(name,active) VALUES('产品部',1)");
            Integer productId = db.jdbc.queryForObject(
                    "SELECT id FROM departments WHERE name='产品部'", Integer.class);
            db.jdbc.update("UPDATE users SET department_id=?,department='产品部' WHERE id=1", productId);
            Map<Integer, String> afterChangeDepartments = departmentsById(db.jdbc);
            Map<Integer, Long> afterChangeAssociations = userDepartmentIds(db.jdbc);

            migration.run(null);
            migration.run(null);
            assertEqual(afterChangeDepartments, departmentsById(db.jdbc),
                    "repeated migration leaves department rows and ids unchanged");
            assertEqual(afterChangeAssociations, userDepartmentIds(db.jdbc),
                    "repeated migration leaves established member associations unchanged");
            assertTrue(stableDepartments.values().containsAll(List.of("研发部", "销售部")),
                    "baseline departments remain readable");
            assertEqual(stableAssociations.get(2), associations.get(2),
                    "the disabled user's stable association is unchanged before and after repeat");
        } finally {
            db.drop();
        }
    }

    private static void testFailedMigrationRollsBackAndRetryConverges() {
        TestDb db = TestDb.create();
        if (db == null) return;
        try {
            db.jdbc.execute("CREATE TABLE departments("
                    + "id INT AUTO_INCREMENT PRIMARY KEY,"
                    + "name VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,"
                    + "active TINYINT NOT NULL DEFAULT 1,"
                    + "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                    + "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                    + "UNIQUE KEY departments_name(name),"
                    + "CONSTRAINT departments_active CHECK(active IN (0,1))"
                    + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
            db.jdbc.execute("CREATE TABLE department_migration_state("
                    + "id TINYINT PRIMARY KEY,completed TINYINT NOT NULL DEFAULT 0,"
                    + "completed_at DATETIME NULL,"
                    + "CONSTRAINT department_migration_singleton CHECK(id=1)"
                    + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
            db.jdbc.update("INSERT INTO department_migration_state(id,completed) VALUES(1,0)");
            db.jdbc.update("INSERT INTO departments(name,active) VALUES('研发部',0)");
            seedLegacy(db.jdbc, new Object[][]{
                    {1, "one", "甲", "member", "销售部", 1},
                    {2, "two", "乙", "member", "研发部", 0},
            });

            DepartmentSchemaMigration migration = new DepartmentSchemaMigration(db.jdbc);
            boolean failed = false;
            try {
                migration.run(null);
            } catch (RuntimeException expected) {
                failed = true;
            }
            assertTrue(failed, "a legacy user linked to an inactive department blocks completion");
            assertEqual(0, db.jdbc.queryForObject(
                    "SELECT completed FROM department_migration_state WHERE id=1", Integer.class),
                    "a failed migration never marks itself complete");
            assertEqual(1, db.jdbc.queryForObject("SELECT COUNT(*) FROM departments", Integer.class),
                    "new departments inserted before the failure are rolled back");
            assertEqual(null, userDepartmentIds(db.jdbc).get(1),
                    "partial member associations are rolled back");
            assertEqual(null, userDepartmentIds(db.jdbc).get(2),
                    "the conflicting member is not partially migrated");
            assertEqual("销售部", db.jdbc.queryForObject(
                    "SELECT department FROM users WHERE id=1", String.class),
                    "failed migration preserves the original legacy name");
            assertEqual("销售部", db.jdbc.queryForObject(
                    "SELECT COALESCE(d.name,u.department,'') FROM users u"
                            + " LEFT JOIN departments d ON d.id=u.department_id WHERE u.id=1",
                    String.class), "old readers still see the original assignment while migration is blocked");
            expectUnavailable(() -> new DepartmentService(db.jdbc).requireReady());

            db.jdbc.update("UPDATE departments SET active=1 WHERE name='研发部'");
            migration.run(null);
            migration.run(null);

            assertEqual(1, db.jdbc.queryForObject(
                    "SELECT completed FROM department_migration_state WHERE id=1", Integer.class),
                    "a repaired migration completes");
            assertEqual(Set.of("研发部", "销售部"),
                    new HashSet<>(db.jdbc.queryForList("SELECT name FROM departments", String.class)),
                    "the retry creates exactly the expected departments once");
            Map<Integer, Long> associations = userDepartmentIds(db.jdbc);
            assertTrue(associations.get(1) != null && associations.get(2) != null
                            && !associations.get(1).equals(associations.get(2)),
                    "the retry assigns each user to the correct stable department");
            assertEqual(0, db.jdbc.queryForObject(
                    "SELECT active FROM users WHERE id=2", Integer.class),
                    "migration preserves the disabled account state");
            assertEqual(1, db.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM departments WHERE name='研发部'", Integer.class),
                    "the retry does not duplicate the repaired department");
        } finally {
            db.drop();
        }
    }

    private static void seedLegacy(JdbcTemplate jdbc, Object[][] rows) {
        for (Object[] row : rows) {
            jdbc.update("INSERT INTO users(id,username,name,role,department,active) VALUES(?,?,?,?,?,?)",
                    row[0], row[1], row[2], row[3], row[4], row[5]);
        }
    }

    private static Map<Integer, Long> userDepartmentIds(JdbcTemplate jdbc) {
        Map<Integer, Long> result = new LinkedHashMap<>();
        jdbc.queryForList("SELECT id,department_id FROM users ORDER BY id").forEach(row -> {
            Number departmentId = (Number) row.get("department_id");
            result.put(((Number) row.get("id")).intValue(),
                    departmentId == null ? null : departmentId.longValue());
        });
        return result;
    }

    private static Map<Integer, String> departmentsById(JdbcTemplate jdbc) {
        Map<Integer, String> result = new LinkedHashMap<>();
        jdbc.queryForList("SELECT id,name FROM departments ORDER BY id").forEach(row ->
                result.put(((Number) row.get("id")).intValue(), (String) row.get("name")));
        return result;
    }

    private static void expectUnavailable(Runnable action) {
        checks++;
        try {
            action.run();
        } catch (ApiException ex) {
            assertEqual(HttpStatus.SERVICE_UNAVAILABLE, ex.status(),
                    "an incomplete migration keeps the new feature unavailable");
            return;
        }
        throw new AssertionError("incomplete migration was exposed as ready");
    }

    private static void assertTrue(boolean condition, String message) {
        checks++;
        if (!condition) throw new AssertionError(message);
    }

    private static void assertEqual(Object expected, Object actual, String message) {
        checks++;
        if (!Objects.equals(expected, actual)) {
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
        }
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

        static TestDb create() {
            TestDb db = createEmpty();
            if (db == null) return null;
            try {
                db.jdbc.execute("CREATE TABLE users("
                        + "id INT PRIMARY KEY,username VARCHAR(40) NOT NULL UNIQUE,name VARCHAR(120) NOT NULL,"
                        + "role VARCHAR(16) NOT NULL,department VARCHAR(100) NOT NULL,active TINYINT NOT NULL"
                        + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
                db.jdbc.execute("CREATE TABLE spaces(id INT PRIMARY KEY,name VARCHAR(80) NOT NULL)");
                db.jdbc.execute("CREATE TABLE space_members(space_id INT NOT NULL,user_id INT NOT NULL,"
                        + "role VARCHAR(16) NOT NULL,PRIMARY KEY(space_id,user_id))");
                return db;
            } catch (Exception ex) {
                db.drop();
                throw new IllegalStateException("could not create the legacy migration fixture", ex);
            }
        }

        static TestDb createEmpty() {
            String name = "zhixu_department_migration_test_" + Long.toHexString(System.nanoTime());
            try {
                try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
                     Statement statement = connection.createStatement()) {
                    statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
                }
                String url = SERVER_URL.replaceFirst("/\\?", "/" + name + "?");
                JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(url, USER, PASSWORD));
                return new TestDb(name, url, jdbc);
            } catch (Exception ex) {
                System.out.println("DepartmentSchemaMigrationTest: database checks skipped (" + ex.getMessage() + ")");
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
                // Best-effort cleanup of the test-owned schema.
            }
        }
    }
}
