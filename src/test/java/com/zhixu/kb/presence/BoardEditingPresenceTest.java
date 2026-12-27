package com.zhixu.kb.presence;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.page.PageLiveService;
import com.zhixu.kb.page.PageService;
import com.zhixu.kb.space.SpaceAccess;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyEmitter;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.lang.reflect.Field;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Checks for the board-editing presence extension (PRD board-editing-presence F-2/F-3):
 * the idempotent migration, the editingBoardId heartbeat semantics (set / explicit null /
 * omitted), permission and board-ownership checks, malformed values, readers() output, leave
 * and the 25s timeout (35s worst-case offline clearance with the 10s observer heartbeat),
 * plus the SSE readers payload.
 *
 * <p>The project uses Maven Surefire's JUnit3 POJO runner (no JUnit dependency), so the
 * checks are plain {@code test*()} methods with a {@code main} for direct runs. The database
 * checks use the local MySQL on 127.0.0.1:3307 with a temporary schema of their own; when it
 * is unreachable they are skipped with a message while the pure validation checks still run.
 */
public final class BoardEditingPresenceTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");

    private static final int PAGE = 10;
    private static final int OTHER_PAGE = 20;
    private static final int BOARD_A = 101;
    private static final int BOARD_B = 102;
    private static final int BOARD_DELETED = 103;
    private static final int BOARD_OTHER_PAGE = 201;

    private static int checks = 0;
    private static Db db;
    private static boolean dbChecked = false;

    /** Lazily initialises the temporary schema; null when the test database is unreachable. */
    private static Db db() {
        if (dbChecked) return db;
        dbChecked = true;
        try {
            String name = "zhixu_presence_t7_" + Long.toHexString(System.nanoTime());
            try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
                 Statement statement = connection.createStatement()) {
                statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
            } catch (Exception e) {
                System.out.println("BoardEditingPresenceTest: database checks skipped (" + e.getMessage() + ")");
                return null;
            }
            String url = SERVER_URL.replaceFirst("/\\?", "/" + name + "?");
            DriverManagerDataSource dataSource = new DriverManagerDataSource(url, USER, PASSWORD);
            JdbcTemplate jdbc = new JdbcTemplate(dataSource);
            createSchema(jdbc);
            seed(jdbc);
            Db created = new Db(name, jdbc);
            Runtime.getRuntime().addShutdownHook(new Thread(created::drop));
            db = created;
            return db;
        } catch (Exception e) {
            System.out.println("BoardEditingPresenceTest: database checks skipped (" + e + ")");
            return null;
        }
    }

    private static final class Db {
        final String name;
        final JdbcTemplate jdbc;
        final SpaceAccess access;
        final PagePresenceService presence;
        final PagePresenceController controller;
        final PageLiveService live;
        final PresenceCursorSchemaMigration migration;

        Db(String name, JdbcTemplate jdbc) {
            this.name = name;
            this.jdbc = jdbc;
            this.access = new SpaceAccess(jdbc);
            this.presence = new PagePresenceService(jdbc);
            this.migration = new PresenceCursorSchemaMigration(jdbc);
            PageService pages = new PageService(jdbc, access, null, null);
            this.live = new PageLiveService();
            this.controller = new PagePresenceController(pages, access, presence, live);
        }

        void drop() {
            try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
                 Statement statement = connection.createStatement()) {
                statement.execute("DROP DATABASE IF EXISTS " + name);
            } catch (Exception ignored) {
                // Best effort cleanup of the temporary schema.
            }
        }
    }

    private static final User ALICE = new User(1, "alice", "Alice", "member", "", true);
    private static final User BOB = new User(2, "bob", "Bob", "member", "", true);
    private static final User CAROL = new User(3, "carol", "Carol", "member", "", true);
    private static final User ADMIN = new User(4, "admin", "Admin", "admin", "", true);

    private static void createSchema(JdbcTemplate jdbc) {
        jdbc.execute("CREATE TABLE departments(id INT PRIMARY KEY, name VARCHAR(100) NOT NULL)");
        jdbc.execute("CREATE TABLE users(id INT PRIMARY KEY, username VARCHAR(40), name VARCHAR(120), role VARCHAR(16), department VARCHAR(100), department_id INT NULL, active TINYINT)");
        jdbc.execute("CREATE TABLE spaces(id INT PRIMARY KEY, public_id VARCHAR(24), visibility VARCHAR(16))");
        jdbc.execute("CREATE TABLE space_members(space_id INT, user_id INT, role VARCHAR(16), PRIMARY KEY(space_id, user_id))");
        jdbc.execute("CREATE TABLE pages(id INT PRIMARY KEY, public_id VARCHAR(24), space_id INT, parent_id INT NULL, deleted_at DATETIME NULL)");
        jdbc.execute("CREATE TABLE boards(id INT PRIMARY KEY, page_id INT, deleted_at DATETIME NULL)");
        // The pre-feature table shape: the migration must add editing_board_id itself.
        jdbc.execute("CREATE TABLE page_presence(" +
                " page_id INT NOT NULL, user_id INT NOT NULL, last_seen DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP," +
                " cursor_block INT NULL, cursor_offset INT NULL, cursor_end_block INT NULL, cursor_end_offset INT NULL," +
                " comment_block INT NULL, comment_offset INT NULL, comment_end_block INT NULL, comment_end_offset INT NULL," +
                " PRIMARY KEY(page_id, user_id))");
    }

    private static void seed(JdbcTemplate jdbc) {
        jdbc.update("INSERT INTO users(id,username,name,role,department,active) VALUES" +
                " (1,'alice','Alice','member','',1),(2,'bob','Bob','member','',1)," +
                " (3,'carol','Carol','member','',1),(4,'admin','Admin','admin','',1),(5,'eve','Eve','member','',1)");
        jdbc.update("INSERT INTO spaces VALUES (1,'sp1','private'),(2,'sp2','private')");
        jdbc.update("INSERT INTO space_members VALUES (1,1,'editor'),(1,2,'reader'),(1,3,'editor'),(2,5,'editor')");
        jdbc.update("INSERT INTO pages VALUES (10,'pageA',1,NULL,NULL),(20,'pageB',1,NULL,NULL)");
        jdbc.update("INSERT INTO boards VALUES (101,10,NULL),(102,10,NULL),(103,10,'2026-01-01 00:00:00'),(201,20,NULL)");
    }

    private static void migrate() {
        db().migration.run(null);
    }

    /** Runs the migration if the database is there and clears presence between checks. */
    private static Db prepare() {
        Db d = db();
        if (d == null) return null;
        migrate();
        d.jdbc.update("DELETE FROM page_presence");
        return d;
    }

    /** The SSE readers payload is the same map the heartbeat returns to the caller. */
    public void testPublishReadersCarriesEditingBoardId() throws Exception {
        Db d = prepare();
        if (d == null) return;
        Map<String, Object> body = new HashMap<>();
        body.put("editingBoardId", BOARD_A);
        d.controller.heartbeat("pageA", body, ALICE);
        List<Map<String, Object>> readers = d.presence.readers(PAGE);

        SseEmitter emitter = d.live.subscribe(PAGE, BOB.id(), "client-b");
        d.live.publishReaders(PAGE, readers);

        Field field = ResponseBodyEmitter.class.getDeclaredField("earlySendAttempts");
        field.setAccessible(true);
        Set<?> attempts = (Set<?>) field.get(emitter);
        Map<?, ?> readersMessage = null;
        for (Object attempt : attempts) {
            Object data = attempt.getClass().getMethod("getData").invoke(attempt);
            if (data instanceof Map<?, ?> map && "readers".equals(map.get("type"))) readersMessage = map;
        }
        assertTrue(readersMessage != null, "an SSE message of type readers was sent");
        List<?> sent = (List<?>) readersMessage.get("readers");
        Map<?, ?> alice = sent.stream().map(item -> (Map<?, ?>) item)
                .filter(item -> Integer.valueOf(1).equals(item.get("id"))).findFirst().orElse(null);
        assertTrue(alice != null, "Alice is in the broadcast readers");
        assertEqual(BOARD_A, ((Number) alice.get("editingBoardId")).intValue(), "SSE readers carry editingBoardId");
        assertTrue(alice.containsKey("editingBoardId"), "the field is present in the map");
    }

    /** F-3: explicit null clears, omitted keeps, a value sets; cursor/comment ride along. */
    public void testSetOmitAndExplicitNull() {
        Db d = prepare();
        if (d == null) return;
        Map<String, Object> body = new HashMap<>();
        body.put("editingBoardId", BOARD_A);
        Map<String, Object> result = d.controller.heartbeat("pageA", body, ALICE);
        assertEqual(BOARD_A, editingOf(result, 1), "a writer's own board is stored and returned");
        assertEqual(1, ((Number) result.get("count")).intValue(), "the writer is a reader");

        // Omitted field: a plain heartbeat keeps the previous value.
        d.controller.heartbeat("pageA", new HashMap<>(), ALICE);
        assertEqual(BOARD_A, editingOf(d.presence.readers(PAGE), 1), "omitted editingBoardId keeps the old value");

        // Cursor/comment beats without the field also keep it, and the field can change together.
        Map<String, Object> cursor = new HashMap<>();
        cursor.put("blockIndex", 0);
        cursor.put("offset", 2);
        Map<String, Object> cursorBeat = new HashMap<>();
        cursorBeat.put("cursor", cursor);
        d.controller.heartbeat("pageA", cursorBeat, ALICE);
        Map<String, Object> row = d.presence.readers(PAGE).get(0);
        assertEqual(BOARD_A, ((Number) row.get("editingBoardId")).intValue(), "a cursor beat keeps editingBoardId");
        assertEqual(0, ((Number) row.get("cursorBlock")).intValue(), "the cursor is stored");
        assertEqual(2, ((Number) row.get("cursorOffset")).intValue(), "the cursor offset is stored");

        Map<String, Object> both = new HashMap<>();
        both.put("cursor", null);
        both.put("comment", null);
        both.put("editingBoardId", BOARD_B);
        d.controller.heartbeat("pageA", both, ALICE);
        Map<String, Object> changed = d.presence.readers(PAGE).get(0);
        assertEqual(BOARD_B, ((Number) changed.get("editingBoardId")).intValue(), "editingBoardId can change with a beat");

        // Explicit null clears only the editing board; the reader stays.
        Map<String, Object> clear = new HashMap<>();
        clear.put("editingBoardId", null);
        Map<String, Object> cleared = d.controller.heartbeat("pageA", clear, ALICE);
        assertTrue(cleared.containsKey("readers"), "the heartbeat still answers readers");
        Map<String, Object> afterClear = d.presence.readers(PAGE).get(0);
        assertTrue(afterClear.containsKey("editingBoardId"), "readers() always has the editingBoardId key");
        assertTrue(afterClear.get("editingBoardId") == null, "explicit null clears editingBoardId");
        assertEqual(1, d.presence.readers(PAGE).size(), "the reader keeps their place in the list");

        // Explicit null on a user with no row yet still creates a reader with null.
        Map<String, Object> fresh = new HashMap<>();
        fresh.put("editingBoardId", null);
        Map<String, Object> freshResult = d.controller.heartbeat("pageA", fresh, CAROL);
        assertEqual(2, ((Number) freshResult.get("count")).intValue(), "a fresh explicit null joins the readers");
        assertTrue(editingOf(freshResult, 3) == null, "fresh reader has no editing board");
    }

    /** F-3 / AC-8: malformed editingBoardId is a 400 and does not disturb other presence. */
    public void testMalformedEditingBoardIdIs400() {
        Db d = prepare();
        if (d == null) return;
        // Valid state first: Alice has a cursor and is editing board A.
        Map<String, Object> cursor = new HashMap<>();
        cursor.put("blockIndex", 0);
        cursor.put("offset", 3);
        Map<String, Object> ok = new HashMap<>();
        ok.put("cursor", cursor);
        ok.put("editingBoardId", BOARD_A);
        d.controller.heartbeat("pageA", ok, ALICE);

        Object[] badValues = {-1, 0, "101", "abc", true, 1.5, 1L << 40, List.of(1), Map.of("id", 1)};
        String[] labels = {"negative", "zero", "string", "non-numeric string", "boolean", "fraction", "overflow", "array", "object"};
        for (int i = 0; i < badValues.length; i++) {
            Map<String, Object> bad = new HashMap<>();
            bad.put("editingBoardId", badValues[i]);
            try {
                d.controller.heartbeat("pageA", bad, ALICE);
                throw new AssertionError("malformed editingBoardId (" + labels[i] + ") must be rejected");
            } catch (ApiException e) {
                checks++;
                assertEqual(HttpStatus.BAD_REQUEST.value(), e.status().value(), "malformed " + labels[i] + " is a 400");
            }
        }
        Map<String, Object> row = d.presence.readers(PAGE).get(0);
        assertEqual(BOARD_A, ((Number) row.get("editingBoardId")).intValue(), "a rejected beat leaves editingBoardId intact");
        assertEqual(3, ((Number) row.get("cursorOffset")).intValue(), "a rejected beat leaves the cursor intact");
        // A read-only user sending an invalid value gets the same 400.
        Map<String, Object> badReader = new HashMap<>();
        badReader.put("editingBoardId", -1);
        try {
            d.controller.heartbeat("pageA", badReader, BOB);
            throw new AssertionError("a reader's malformed value must also be rejected");
        } catch (ApiException e) {
            assertEqual(HttpStatus.BAD_REQUEST.value(), e.status().value(), "reader malformed value is 400");
        }
    }

    /** F-3 / AC-8: no write permission, foreign, deleted or missing boards are ignored as null. */
    public void testIgnoredBoardsBecomeNullWith200() {
        Db d = prepare();
        if (d == null) return;
        Map<String, Object> readerBeat = new HashMap<>();
        readerBeat.put("editingBoardId", BOARD_A);
        Map<String, Object> readerResult = d.controller.heartbeat("pageA", readerBeat, BOB);
        assertTrue(readerResult.containsKey("readers"), "a reader's heartbeat still answers 200");
        assertTrue(editingOf(readerResult, 2) == null, "a reader cannot report board editing");
        assertEqual(1, ((Number) readerResult.get("count")).intValue(), "the reader stays in the reader list");

        Object[][] cases = {
                {ALICE, BOARD_OTHER_PAGE, "board of another page"},
                {ALICE, BOARD_DELETED, "deleted board"},
                {ALICE, 999, "missing board"},
                {ALICE, 0 - 5, "negative board id is rejected elsewhere"},
        };
        for (Object[] item : cases) {
            User user = (User) item[0];
            int board = (Integer) item[1];
            if (board < 0) continue;
            Map<String, Object> body = new HashMap<>();
            body.put("editingBoardId", board);
            Map<String, Object> result = d.controller.heartbeat("pageA", body, user);
            assertTrue(editingOf(result, user.id()) == null, "ignored: " + item[2]);
        }

        // Admin has write permission without an explicit membership row.
        Map<String, Object> adminBeat = new HashMap<>();
        adminBeat.put("editingBoardId", BOARD_A);
        Map<String, Object> adminResult = d.controller.heartbeat("pageA", adminBeat, ADMIN);
        assertEqual(BOARD_A, editingOf(adminResult, ADMIN.id()), "an admin may report a board of the page");

        // Another page of the same space is still isolated.
        Map<String, Object> otherPage = new HashMap<>();
        otherPage.put("editingBoardId", BOARD_A);
        Map<String, Object> otherResult = d.controller.heartbeat("pageB", otherPage, CAROL);
        assertTrue(editingOf(otherResult, CAROL.id()) == null, "board A does not belong to page B");
        assertEqual(1, d.presence.readers(OTHER_PAGE).size(), "page B only lists its own reader");
        assertEqual(0, (int) d.presence.readers(PAGE).stream()
                .filter(r -> Integer.valueOf(CAROL.id()).equals(r.get("id"))).count(), "nothing leaked to page A");
    }

    /** F-3 / AC-7: leave and the 25s heartbeat timeout remove editing naturally. */
    public void testLeaveAndTimeoutClearEditing() throws Exception {
        Db d = prepare();
        Map<String, Object> beat = new HashMap<>();
        beat.put("editingBoardId", BOARD_A);
        d.controller.heartbeat("pageA", beat, ALICE);
        Map<String, Object> beat2 = new HashMap<>();
        beat2.put("editingBoardId", BOARD_A);
        d.controller.heartbeat("pageA", beat2, CAROL);
        assertEqual(2, d.presence.readers(PAGE).size(), "both readers are listed");

        // 25s timeout: 24s old is active, 26s old drops out with its editing board.
        // Worst offline phase: 25s expiry + at most 10s until the observer's next heartbeat
        // refreshes the reader list = 35s, inside AC-7's 40s bound.
        d.jdbc.update("UPDATE page_presence SET last_seen=NOW() - INTERVAL 24 SECOND WHERE user_id=3");
        d.jdbc.update("UPDATE page_presence SET last_seen=NOW() - INTERVAL 26 SECOND WHERE user_id=1");
        List<Map<String, Object>> readers = d.presence.readers(PAGE);
        assertEqual(1, readers.size(), "the stale reader is removed by the timeout");
        assertEqual(3, ((Number) readers.get(0).get("id")).intValue(), "the fresh reader remains");
        assertEqual(BOARD_A, ((Number) readers.get(0).get("editingBoardId")).intValue(), "the fresh reader still edits");

        // Restoring the heartbeat brings the editing board back (the row is overwritten).
        Map<String, Object> again = new HashMap<>();
        again.put("editingBoardId", BOARD_B);
        d.controller.heartbeat("pageA", again, ALICE);
        assertEqual(2, d.presence.readers(PAGE).size(), "a new heartbeat restores the reader");

        // DELETE /presence removes the row (and its editing board) at once.
        Map<String, Object> left = d.controller.leave("pageA", ALICE);
        assertEqual(Boolean.TRUE, left.get("ok"), "leave answers ok");
        List<Map<String, Object>> after = d.presence.readers(PAGE);
        assertEqual(1, after.size(), "the leaving reader is gone");
        assertTrue(after.stream().noneMatch(r -> Integer.valueOf(1).equals(r.get("id"))), "Alice is no longer listed");
    }

    /** Migration adds the nullable column once, however often it runs. */
    public void testMigrationIsIdempotent() {
        Db d = db();
        if (d == null) return;
        Integer before = d.jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='page_presence' AND COLUMN_NAME='editing_board_id'",
                Integer.class);
        if (before != null && before > 0) d.jdbc.execute("ALTER TABLE page_presence DROP COLUMN editing_board_id");
        d.migration.run(null);
        d.migration.run(null);
        Integer count = d.jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='page_presence' AND COLUMN_NAME='editing_board_id'",
                Integer.class);
        assertEqual(1, count == null ? 0 : count, "the column exists once after two migration runs");
        String nullable = d.jdbc.queryForObject(
                "SELECT IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='page_presence' AND COLUMN_NAME='editing_board_id'",
                String.class);
        assertEqual("YES", nullable, "editing_board_id is nullable");
        String type = d.jdbc.queryForObject(
                "SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='page_presence' AND COLUMN_NAME='editing_board_id'",
                String.class);
        assertEqual("int", type == null ? null : type.toLowerCase(), "editing_board_id is an INT");
    }

    /** Pure parsing rules; runs without a database. */
    public void testParseEditingBoardId() {
        assertTrue(PagePresenceController.parseEditingBoardId(null) == null, "null clears");
        assertEqual(12, PagePresenceController.parseEditingBoardId(12), "an integer is accepted");
        assertEqual(12, PagePresenceController.parseEditingBoardId(12L), "a long within range is accepted");
        assertEqual(12, PagePresenceController.parseEditingBoardId(java.math.BigInteger.valueOf(12)), "a BigInteger is accepted");
        assertEqual(Integer.MAX_VALUE, PagePresenceController.parseEditingBoardId(Integer.MAX_VALUE), "the max int is accepted");
        Object[] bad = {-1, 0, "12", true, false, 1.5, 2.0f, Long.MAX_VALUE, java.math.BigInteger.ONE.shiftLeft(40)};
        for (Object value : bad) {
            try {
                PagePresenceController.parseEditingBoardId(value);
                throw new AssertionError("value must be rejected: " + value);
            } catch (ApiException e) {
                assertEqual(HttpStatus.BAD_REQUEST.value(), e.status().value(), "rejected with 400: " + value);
            }
        }
    }

    private static Integer editingOf(Map<String, Object> result, int userId) {
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> readers = (List<Map<String, Object>>) result.get("readers");
        return editingOf(readers, userId);
    }

    private static Integer editingOf(List<Map<String, Object>> readers, int userId) {
        for (Map<String, Object> reader : readers) {
            if (Integer.valueOf(userId).equals(reader.get("id"))) {
                Object value = reader.get("editingBoardId");
                return value == null ? null : ((Number) value).intValue();
            }
        }
        throw new AssertionError("reader " + userId + " is not in the list");
    }

    private static void assertTrue(boolean condition, String message) {
        checks++;
        if (!condition) throw new AssertionError(message);
    }

    private static void assertEqual(Object expected, Object actual, String message) {
        checks++;
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
        }
    }

    public static void main(String[] args) throws Exception {
        BoardEditingPresenceTest test = new BoardEditingPresenceTest();
        test.testParseEditingBoardId();
        test.testMigrationIsIdempotent();
        test.testSetOmitAndExplicitNull();
        test.testMalformedEditingBoardIdIs400();
        test.testIgnoredBoardsBecomeNullWith200();
        test.testLeaveAndTimeoutClearEditing();
        test.testPublishReadersCarriesEditingBoardId();
        System.out.println("ok BoardEditingPresenceTest (" + checks + " assertions)");
    }
}
