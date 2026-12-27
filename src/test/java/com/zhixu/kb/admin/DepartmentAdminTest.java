package com.zhixu.kb.admin;

import com.zhixu.kb.auth.AuthInterceptor;
import com.zhixu.kb.auth.AuthService;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.bind.annotation.DeleteMapping;

import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Instant;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Database-backed checks for department CRUD, reference protection, member writes, transaction
 * rollback, deactivation races and the admin API authentication boundary. Uses the local
 * MySQL test instance and a temporary schema; skips only when that instance is unavailable.
 */
public final class DepartmentAdminTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");
    private static int checks;

    /** Surefire's JUnit 3-style POJO entry point. */
    public void testDepartmentAdministration() throws Exception {
        main(new String[0]);
    }

    public static void main(String[] args) throws Exception {
        testCrudSearchAndReferenceProtection();
        testMemberWritesAreAtomicAndStrict();
        testConcurrentAssignAndDeactivateAllowsOnlyOneWinner();
        testAdminBoundaryAndNoHardDelete();
        System.out.println("ok DepartmentAdminTest (" + checks + " assertions)");
    }

    private static void testCrudSearchAndReferenceProtection() {
        TestDb db = TestDb.create();
        if (db == null) return;
        try {
            DepartmentService service = new DepartmentService(db.jdbc);
            DepartmentController controller = new DepartmentController(service);
            assertEqual(0, service.list(null, "").size(), "a new database has no departments");

            DepartmentService.Department product = service.create(" 产品部 ");
            assertEqual("产品部", product.name(), "create trims outer whitespace");
            assertTrue(product.active(), "a newly created department is active");
            assertEqual(0, product.memberCount(), "a newly created department has no members");

            expectBadRequest("blank name", "部门名称不能为空", () -> service.create(" \t "));
            expectBadRequest("non-string name", "参数 name 必须是字符串",
                    () -> controller.create(Map.of("name", 12)));
            expectBadRequest("over 100 characters", "部门名称不能超过 100 个字符",
                    () -> service.create("部".repeat(101)));
            expectConflict("enabled duplicate", "部门名称已存在", () -> service.create(" 产品部 "));

            DepartmentService.Department sales = service.create("销售部");
            service.update(sales.id(), null, false, false);
            expectConflict("disabled duplicate", "部门名称已存在", () -> service.create(" 销售部 "));

            DepartmentService.Department productTeam = service.create("Product Team");
            DepartmentService.Department productLower = service.create("product team");
            assertTrue(productTeam.id() != productLower.id(),
                    "only outer whitespace is normalized; case remains distinct");
            assertEqual(1L, service.list(true, "PRODUCT").stream()
                    .filter(item -> item.name().equals("Product Team")).count(), "search ignores Latin case");
            assertTrue(service.list(true, "团队").isEmpty(), "unrelated text does not fuzzy match");
            assertTrue(service.list(true, "销售部").stream().noneMatch(item -> item.id() == sales.id()),
                    "inactive departments never appear in active search results");
            assertEqual(1L, service.list(true, "产品").stream()
                    .filter(item -> item.id() == product.id()).count(), "search is a substring match");
            Map<String, Object> nullName = new HashMap<>();
            nullName.put("name", null);
            expectBadRequest("null update name", "部门名称不能为空",
                    () -> controller.update(product.id(), nullName));

            insertUser(db.jdbc, "active-member", "启用成员", "成员", product.id(), true);
            insertUser(db.jdbc, "disabled-member", "停用成员", "成员", product.id(), false);
            assertEqual(2, service.list(null, "").stream()
                    .filter(item -> item.id() == product.id()).findFirst().orElseThrow().memberCount(),
                    "member count includes disabled accounts");
            AdminMemberService members = new AdminMemberService(
                    db.jdbc, new AuthService(db.jdbc), service);
            AdminMemberService.AdminUser listed = members.listUsers().stream()
                    .filter(user -> user.username().equals("disabled-member")).findFirst().orElseThrow();
            assertEqual(product.id(), listed.departmentId(), "member management exposes the stable department id");
            assertEqual("产品部", listed.department(), "member management exposes the current department name");

            DepartmentService.Department renamed = service.update(product.id(), " 产品研发部 ", null, true);
            assertEqual("产品研发部", renamed.name(), "rename normalizes the submitted name");
            assertEqual(2, renamed.memberCount(), "rename preserves the member count");
            assertEqual(2, db.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM users WHERE department_id=? AND department='产品研发部'",
                    Integer.class, product.id()), "rename refreshes every legacy display string");
            assertEqual("产品研发部", members.listUsers().stream()
                            .filter(user -> user.username().equals("disabled-member")).findFirst().orElseThrow()
                            .department(),
                    "member management rereads the renamed department through its stable id");

            expectConflict("rename collision", "部门名称已存在",
                    () -> service.update(sales.id(), "产品研发部", null, true));
            assertEqual("销售部", db.jdbc.queryForObject(
                    "SELECT name FROM departments WHERE id=?", String.class, sales.id()),
                    "failed rename leaves the original name");

            expectConflict("deactivation with members", "仍有 2 名成员，请先调整这些成员的部门",
                    () -> service.update(product.id(), null, false, false));
            assertTrue(service.list(null, "").stream()
                    .filter(item -> item.id() == product.id()).findFirst().orElseThrow().active(),
                    "failed deactivation leaves the department active");

            db.jdbc.update("UPDATE users SET department='',department_id=NULL WHERE department_id=?", product.id());
            DepartmentService.Department stopped = service.update(product.id(), null, false, false);
            assertTrue(!stopped.active(), "an unused department can be deactivated");
            assertTrue(service.list(true, "产品").stream().noneMatch(item -> item.id() == product.id()),
                    "deactivation removes the department from selector results");
            assertTrue(service.list(null, "").stream().anyMatch(item -> item.id() == product.id()),
                    "the department remains visible to administrators");

            DepartmentService.Department restarted = service.update(product.id(), null, true, false);
            assertTrue(restarted.active() && restarted.id() == product.id(),
                    "reactivation preserves the stable department id");
            assertEqual(1L, service.list(true, "产品").stream()
                    .filter(item -> item.id() == product.id()).count(), "reactivated department is searchable again");
            assertEqual(1, db.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM departments WHERE name='产品研发部'", Integer.class),
                    "reactivation does not create a duplicate");
        } finally {
            db.drop();
        }
    }

    private static void testMemberWritesAreAtomicAndStrict() {
        TestDb db = TestDb.create();
        if (db == null) return;
        try {
            DepartmentService departments = new DepartmentService(db.jdbc);
            AuthService auth = new AuthService(db.jdbc);
            AdminMemberService members = new AdminMemberService(db.jdbc, auth, departments);
            DepartmentService.Department first = departments.create("产品部");
            DepartmentService.Department second = departments.create("研发部");
            insertUser(db.jdbc, "existing", "原姓名", "member", first.id(), true);

            User actor = new User(99, "admin", "管理员", "admin", "", true);
            Map<String, Object> invalidUpdate = memberBody("改名后的成员", "admin", 99999);
            invalidUpdate.put("active", true);
            expectBadRequest("missing department id", DepartmentRules.INVALID_DEPARTMENT_MESSAGE,
                    () -> members.update(1, invalidUpdate, actor));
            assertMemberUnchanged(db.jdbc, 1, "原姓名", "member", first.id(), true);

            DepartmentService.Department disabled = departments.create("已停用部门");
            departments.update(disabled.id(), null, false, false);
            Map<String, Object> disabledUpdate = memberBody("不应保存", "member", disabled.id());
            disabledUpdate.put("active", true);
            expectBadRequest("disabled department id", DepartmentRules.INVALID_DEPARTMENT_MESSAGE,
                    () -> members.update(1, disabledUpdate, actor));
            assertMemberUnchanged(db.jdbc, 1, "原姓名", "member", first.id(), true);

            Map<String, Object> textOnly = new HashMap<>();
            textOnly.put("name", "不应保存");
            textOnly.put("role", "member");
            textOnly.put("active", true);
            textOnly.put("department", "产品部");
            expectBadRequest("text only member write", DepartmentRules.UNCONFIRMED_SEARCH_MESSAGE,
                    () -> members.update(1, textOnly, actor));
            assertMemberUnchanged(db.jdbc, 1, "原姓名", "member", first.id(), true);

            Map<String, Object> replace = memberBody("成员", "member", second.id());
            replace.put("active", true);
            members.update(1, replace, actor);
            assertMemberUnchanged(db.jdbc, 1, "成员", "member", second.id(), true);

            Map<String, Object> clear = memberBody("成员", "member", null);
            clear.put("active", true);
            members.update(1, clear, actor);
            assertEqual(null, db.jdbc.queryForObject(
                    "SELECT department_id FROM users WHERE id=1", Integer.class), "explicit null clears the association");
            assertEqual("", db.jdbc.queryForObject(
                    "SELECT department FROM users WHERE id=1", String.class), "clearing also empties the legacy display field");

            int before = db.jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class);
            Map<String, Object> invalidCreate = new HashMap<>();
            invalidCreate.put("username", "should-not-exist");
            invalidCreate.put("name", "不应新增");
            invalidCreate.put("password", "password123");
            invalidCreate.put("role", "member");
            invalidCreate.put("departmentId", 99999);
            expectBadRequest("invalid create department", DepartmentRules.INVALID_DEPARTMENT_MESSAGE,
                    () -> members.create(invalidCreate));
            assertEqual(before, db.jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class),
                    "a failed create inserts no partial user");

            Map<String, Object> disabledCreate = new HashMap<>(invalidCreate);
            disabledCreate.put("username", "disabled-department");
            disabledCreate.put("departmentId", disabled.id());
            expectBadRequest("create with disabled department", DepartmentRules.INVALID_DEPARTMENT_MESSAGE,
                    () -> members.create(disabledCreate));
            assertEqual(before, db.jdbc.queryForObject("SELECT COUNT(*) FROM users", Integer.class),
                    "disabled department create remains atomic");
        } finally {
            db.drop();
        }
    }

    private static void testConcurrentAssignAndDeactivateAllowsOnlyOneWinner() throws Exception {
        TestDb db = TestDb.create();
        if (db == null) return;
        try {
            DepartmentService departments = new DepartmentService(db.jdbc);
            AdminMemberService members = new AdminMemberService(db.jdbc, new AuthService(db.jdbc), departments);
            DepartmentService.Department department = departments.create("并发部门");
            ExecutorService executor = Executors.newFixedThreadPool(2);
            try {
                for (int round = 0; round < 10; round++) {
                    int currentRound = round;
                    db.jdbc.update("DELETE FROM sessions");
                    db.jdbc.update("DELETE FROM users");
                    db.jdbc.update("UPDATE departments SET active=1 WHERE id=?", department.id());
                    CountDownLatch ready = new CountDownLatch(2);
                    CountDownLatch start = new CountDownLatch(1);

                    Future<Outcome> assign = executor.submit(() -> concurrently(ready, start, () -> {
                        Map<String, Object> body = new HashMap<>();
                        body.put("username", "race" + currentRound);
                        body.put("name", "并发成员");
                        body.put("password", "password123");
                        body.put("role", "member");
                        body.put("departmentId", department.id());
                        members.create(body);
                    }));
                    Future<Outcome> deactivate = executor.submit(() -> concurrently(ready, start,
                            () -> departments.update(department.id(), null, false, false)));

                    ready.await(5, TimeUnit.SECONDS);
                    start.countDown();
                    Outcome assigned = assign.get(20, TimeUnit.SECONDS);
                    Outcome stopped = deactivate.get(20, TimeUnit.SECONDS);
                    assertTrue(assigned.success != stopped.success,
                            "exactly one side succeeds when assigning and deactivating race");

                    int linked = db.jdbc.queryForObject(
                            "SELECT COUNT(*) FROM users WHERE department_id=?", Integer.class, department.id());
                    boolean active = db.jdbc.queryForObject(
                            "SELECT active FROM departments WHERE id=?", Boolean.class, department.id());
                    assertEqual(linked == 0, !active, "the final state never has a member linked to a disabled department");
                    if (assigned.success) {
                        assertEqual(1, linked, "the successful assignment remains");
                        assertTrue(active, "the losing deactivation leaves the department active");
                        assertEqual("仍有 1 名成员，请先调整这些成员的部门",
                                stopped.error.getMessage(), "the losing deactivation explains the reference conflict");
                        assertEqual(HttpStatus.CONFLICT, stopped.error.status(),
                                "the losing deactivation reports a conflict");
                    } else {
                        assertTrue(stopped.success, "a failed assignment must be accompanied by a successful deactivation");
                        assertEqual(0, linked, "the failed assignment leaves no member");
                        assertTrue(!active, "the winning deactivation remains in effect");
                        assertEqual(HttpStatus.BAD_REQUEST, assigned.error.status(),
                                "the losing assignment reports an invalid department");
                    }
                }
            } finally {
                executor.shutdownNow();
                executor.awaitTermination(5, TimeUnit.SECONDS);
            }
        } finally {
            db.drop();
        }
    }

    private static void testAdminBoundaryAndNoHardDelete() {
        TestDb db = TestDb.create();
        if (db == null) return;
        try {
            insertUser(db.jdbc, "admin-session", "管理员", "admin", null, true);
            insertUser(db.jdbc, "member-session", "成员", "member", null, true);
            long expires = Instant.now().getEpochSecond() + 3600;
            String adminToken = "a".repeat(64);
            String memberToken = "b".repeat(64);
            db.jdbc.update("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,1,?)", adminToken, expires);
            db.jdbc.update("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,2,?)", memberToken, expires);
            AuthInterceptor interceptor = new AuthInterceptor(new AuthService(db.jdbc));

            expectForbidden("ordinary member", () -> interceptor.preHandle(
                    request("/api/admin/departments", memberToken), null, new Object()));
            assertTrue(interceptor.preHandle(request("/api/admin/departments", adminToken), null, new Object()),
                    "a system administrator can reach department management APIs");

            boolean deleteMapping = Arrays.stream(DepartmentController.class.getDeclaredMethods())
                    .anyMatch(method -> method.isAnnotationPresent(DeleteMapping.class));
            assertTrue(!deleteMapping, "the department controller exposes no hard-delete handler");
        } finally {
            db.drop();
        }
    }

    @FunctionalInterface
    private interface ThrowingAction {
        void run() throws Exception;
    }

    private record Outcome(boolean success, ApiException error) {}

    private static Outcome concurrently(CountDownLatch ready, CountDownLatch start, ThrowingAction action) {
        ready.countDown();
        try {
            if (!start.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("race start timed out");
            action.run();
            return new Outcome(true, null);
        } catch (ApiException ex) {
            return new Outcome(false, ex);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private static Map<String, Object> memberBody(String name, String role, Integer departmentId) {
        Map<String, Object> body = new HashMap<>();
        body.put("name", name);
        body.put("role", role);
        body.put("departmentId", departmentId);
        body.put("password", "");
        return body;
    }

    private static void assertMemberUnchanged(JdbcTemplate jdbc, int id, String name, String role,
                                              int departmentId, boolean active) {
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT name,role,department_id,active FROM users WHERE id=?", id);
        assertEqual(name, row.get("name"), "failed member write leaves name unchanged");
        assertEqual(role, row.get("role"), "failed member write leaves role unchanged");
        assertEqual(departmentId, ((Number) row.get("department_id")).intValue(),
                "failed member write leaves department unchanged");
        assertEqual(active, ((Number) row.get("active")).intValue() == 1,
                "failed member write leaves account state unchanged");
    }

    private static HttpServletRequest request(String path, String token) {
        Map<String, Object> attributes = new HashMap<>();
        return (HttpServletRequest) Proxy.newProxyInstance(
                DepartmentAdminTest.class.getClassLoader(), new Class<?>[]{HttpServletRequest.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "getCookies" -> new Cookie[]{new Cookie(AuthService.COOKIE, token)};
                    case "getRequestURI" -> path;
                    case "getMethod" -> "GET";
                    case "setAttribute" -> {
                        attributes.put((String) args[0], args[1]);
                        yield null;
                    }
                    case "getAttribute" -> attributes.get((String) args[0]);
                    case "toString" -> "TestHttpServletRequest";
                    case "hashCode" -> System.identityHashCode(proxy);
                    case "equals" -> proxy == args[0];
                    default -> throw new UnsupportedOperationException(method.getName());
                });
    }

    private static void expectBadRequest(String label, String expectedMessage, Runnable action) {
        expectApiError(label, HttpStatus.BAD_REQUEST, expectedMessage, action);
    }

    private static void expectConflict(String label, String expectedMessage, Runnable action) {
        expectApiError(label, HttpStatus.CONFLICT, expectedMessage, action);
    }

    private static void expectForbidden(String label, Runnable action) {
        expectApiError(label, HttpStatus.FORBIDDEN, "需要系统管理员权限", action);
    }

    private static void expectApiError(String label, HttpStatus expectedStatus, String expectedMessage,
                                       Runnable action) {
        checks++;
        try {
            action.run();
        } catch (ApiException ex) {
            assertEqual(expectedStatus, ex.status(), label + " status");
            assertEqual(expectedMessage, ex.getMessage(), label + " message");
            return;
        }
        throw new AssertionError(label + ": request was accepted");
    }

    private static void insertUser(JdbcTemplate jdbc, String username, String name, String role,
                                   Integer departmentId, boolean active) {
        String department = departmentId == null ? "" : jdbc.queryForObject(
                "SELECT name FROM departments WHERE id=?", String.class, departmentId);
        jdbc.update("INSERT INTO users(username,name,password_salt,password_hash,role,department,department_id,active)"
                        + " VALUES(?,?,?,?,?,?,?,?)",
                username, name, "00000000000000000000000000000000", "0".repeat(64), role, department,
                departmentId, active ? 1 : 0);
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
        final JdbcTemplate jdbc;

        private TestDb(String name, JdbcTemplate jdbc) {
            this.name = name;
            this.jdbc = jdbc;
        }

        static TestDb create() {
            String name = "zhixu_department_test_" + Long.toHexString(System.nanoTime());
            try {
                createDatabase(name);
            } catch (Exception ex) {
                System.out.println("DepartmentAdminTest: database checks skipped (" + ex.getMessage() + ")");
                return null;
            }
            TestDb db = new TestDb(name, new JdbcTemplate(
                    new DriverManagerDataSource(databaseUrl(name), USER, PASSWORD)));
            try {
                createTables(db.jdbc);
                return db;
            } catch (Exception ex) {
                db.drop();
                throw new IllegalStateException("could not create the department test fixture", ex);
            }
        }

        void drop() {
            dropDatabase(name);
        }
    }

    private static void createDatabase(String name) throws Exception {
        try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
             Statement statement = connection.createStatement()) {
            statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
        }
    }

    private static void dropDatabase(String name) {
        try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
             Statement statement = connection.createStatement()) {
            statement.execute("DROP DATABASE IF EXISTS " + name);
        } catch (Exception ignored) {
            // Best-effort cleanup of the test-owned schema.
        }
    }

    private static String databaseUrl(String name) {
        return SERVER_URL.replaceFirst("/\\?", "/" + name + "?");
    }

    private static void createTables(JdbcTemplate jdbc) {
        jdbc.execute("CREATE TABLE departments("
                + "id INT AUTO_INCREMENT PRIMARY KEY,"
                + "name VARCHAR(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL,"
                + "active TINYINT NOT NULL DEFAULT 1,"
                + "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                + "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                + "UNIQUE KEY departments_name(name),"
                + "CONSTRAINT departments_active CHECK(active IN (0,1))"
                + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        jdbc.execute("CREATE TABLE department_migration_state("
                + "id TINYINT PRIMARY KEY,completed TINYINT NOT NULL DEFAULT 0,"
                + "completed_at DATETIME NULL,CONSTRAINT department_migration_singleton CHECK(id=1)"
                + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        jdbc.update("INSERT INTO department_migration_state(id,completed) VALUES(1,1)");
        jdbc.execute("CREATE TABLE users("
                + "id INT AUTO_INCREMENT PRIMARY KEY,username VARCHAR(40) NOT NULL UNIQUE,"
                + "name VARCHAR(120) NOT NULL,password_salt CHAR(32) NOT NULL,password_hash CHAR(64) NOT NULL,"
                + "role VARCHAR(16) NOT NULL DEFAULT 'member',department VARCHAR(100) NOT NULL DEFAULT '',"
                + "department_id INT NULL,active TINYINT NOT NULL DEFAULT 1,"
                + "KEY users_department_id(department_id),"
                + "CONSTRAINT users_department FOREIGN KEY(department_id) REFERENCES departments(id)"
                + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        jdbc.execute("CREATE TABLE sessions(token CHAR(64) PRIMARY KEY,user_id INT NOT NULL,"
                + "expires_at BIGINT NOT NULL)");
    }
}
