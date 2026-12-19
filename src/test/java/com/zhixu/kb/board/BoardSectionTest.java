package com.zhixu.kb.board;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Section node checks for the backend (PRD board-section-and-exit-view F-1/F-16):
 * the {@code section} type is accepted, a section cannot be nested (parentId 4xx), parents
 * are limited to section/group, section data (title length, colour, opacity) is validated,
 * remove / undoRemove cover the section subtree and restore its parent chain.
 *
 * Plain POJO like BoardEditingPresenceTest (no JUnit dependency). Uses a temporary schema
 * on the test MySQL at 127.0.0.1:3307; the checks are skipped with a message when it is
 * unreachable.
 */
public final class BoardSectionTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER_NAME = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");
    private static final User ALICE = new User(1, "alice", "Alice", "member", "", true);
    private static int checks = 0;

    private static void check(String name, boolean condition) {
        checks += 1;
        if (!condition) throw new AssertionError("FAILED: " + name);
        System.out.println("ok - " + name);
    }

    private static void expectBadRequest(String name, Runnable run) {
        checks += 1;
        try {
            run.run();
        } catch (ApiException e) {
            if (e.status().value() >= 400 && e.status().value() < 500) {
                System.out.println("ok - " + name + " (" + e.getMessage() + ")");
                return;
            }
            throw new AssertionError("FAILED: " + name + " status " + e.status());
        }
        throw new AssertionError("FAILED: " + name + " was accepted");
    }

    private static Map<String, Object> node(String type, String subtype, Integer parentId, Map<String, Object> data) {
        Map<String, Object> node = new LinkedHashMap<>();
        node.put("type", type);
        node.put("subtype", subtype);
        node.put("parentId", parentId);
        node.put("x", 0);
        node.put("y", 0);
        node.put("width", 640);
        node.put("height", 400);
        node.put("rotation", 0);
        node.put("zIndex", 1);
        node.put("text", "");
        node.put("style", Map.of());
        node.put("data", data == null ? Map.of() : data);
        return node;
    }

    /** Surefire entry (the project uses the JUnit3 POJO runner, no JUnit dependency). */
    public void testSectionNodes() throws Exception {
        main(new String[0]);
    }

    public static void main(String[] args) throws Exception {
        String schema = "zhixu_section_test_" + Long.toHexString(System.nanoTime());
        try (Connection connection = DriverManager.getConnection(SERVER_URL, USER_NAME, PASSWORD);
             Statement statement = connection.createStatement()) {
            statement.execute("CREATE DATABASE " + schema + " CHARACTER SET utf8mb4");
        } catch (Exception e) {
            System.out.println("BoardSectionTest: database checks skipped (" + e.getMessage() + ")");
            return;
        }
        String url = SERVER_URL.replaceFirst("/\\?", "/" + schema + "?");
        JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(url, USER_NAME, PASSWORD));
        try {
            jdbc.execute("CREATE TABLE board_nodes(id INT AUTO_INCREMENT PRIMARY KEY, board_id INT NOT NULL,"
                    + "parent_id INT NULL, type VARCHAR(32) NOT NULL, subtype VARCHAR(64) NOT NULL,"
                    + "x DOUBLE NOT NULL DEFAULT 0, y DOUBLE NOT NULL DEFAULT 0, width DOUBLE NOT NULL DEFAULT 0,"
                    + "height DOUBLE NOT NULL DEFAULT 0, rotation DOUBLE NOT NULL DEFAULT 0, z_index INT NOT NULL DEFAULT 0,"
                    + "text VARCHAR(4096) NOT NULL DEFAULT '', style TEXT NULL, data TEXT NULL,"
                    + "recover_nonce VARCHAR(64) NULL, updated_at DATETIME NULL)");
            BoardService service = new BoardService(jdbc, null, new ObjectMapper());
            int board = 1;
            Map<String, Object> sectionData = new LinkedHashMap<>();
            sectionData.put("title", "分区");
            sectionData.put("fillColor", "#f3f5fc");
            sectionData.put("fillOpacity", 1);
            int sectionId = service.insertNode(board, node("section", "section", null, sectionData), ALICE);
            check("section type is accepted and stored", sectionId > 0);
            int childId = service.insertNode(board, node("shape", "rect", sectionId, Map.of()), ALICE);
            check("a shape can be a child of a section", childId > 0);
            int grandChildGroup = service.insertNode(board, node("group", "group", sectionId, Map.of()), ALICE);
            int member = service.insertNode(board, node("sticky", "note", grandChildGroup, Map.of()), ALICE);
            check("a group and its members can live in a section", member > 0);

            Map<String, Object> nested = new LinkedHashMap<>();
            nested.put("title", "内嵌");
            expectBadRequest("a section with a parent id is refused (4xx)", () ->
                    service.insertNode(board, node("section", "section", sectionId, nested), ALICE));
            expectBadRequest("a child of a non-container (shape) is refused", () ->
                    service.insertNode(board, node("shape", "rect", childId, Map.of()), ALICE));
            expectBadRequest("a section title over 1024 characters is refused", () -> {
                Map<String, Object> data = new LinkedHashMap<>();
                data.put("title", "a".repeat(1025));
                service.insertNode(board, node("section", "section", null, data), ALICE);
            });
            expectBadRequest("an invalid fill colour is refused", () -> {
                Map<String, Object> data = new LinkedHashMap<>();
                data.put("fillColor", "red");
                service.insertNode(board, node("section", "section", null, data), ALICE);
            });
            expectBadRequest("an opacity outside 0..1 is refused", () -> {
                Map<String, Object> data = new LinkedHashMap<>();
                data.put("fillOpacity", 2);
                service.insertNode(board, node("section", "section", null, data), ALICE);
            });
            // A section cannot be moved under another section through reparent.
            int otherSection = service.insertNode(board, node("section", "section", null, sectionData), ALICE);
            expectBadRequest("reparent moves a section into another section is refused", () ->
                    service.reparent(board, otherSection, List.of(sectionId)));
            expectBadRequest("reparent into a non-container is refused", () ->
                    service.reparent(board, childId, List.of(member)));
            service.reparent(board, sectionId, List.of(member));
            check("reparent into a section is accepted", jdbc.queryForObject(
                    "SELECT parent_id FROM board_nodes WHERE id=?", Integer.class, member).equals(sectionId));
            // updateData validation for a section.
            expectBadRequest("updateData with a 1025-character title is refused", () ->
                    service.updateData(board, sectionId, Map.of("title", "b".repeat(1025))));
            service.updateData(board, sectionId, Map.of("title", "流程", "fillOpacity", 0.5, "fillColor", "#f1f9f2"));
            check("updateData accepts a valid section title / colour / opacity", true);

            // Remove covers the section subtree (section, child, group, member).
            service.remove(board, List.of(sectionId));
            check("remove deletes the section and its whole subtree",
                    jdbc.queryForObject("SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND id IN (?,?,?,?)",
                            Integer.class, board, sectionId, childId, grandChildGroup, member) == 0);
            check("other sections are untouched", service.exists(board, otherSection));

            // Undo of a remove: the rows are kept under a nonce and the subtree comes back.
            int sectionB = service.insertNode(board, node("section", "section", null, sectionData), ALICE);
            int childB = service.insertNode(board, node("shape", "rect", sectionB, Map.of()), ALICE);
            service.undoRemove(board, List.of(sectionB), "nonce-1");
            check("undoRemove hides the section and its child", jdbc.queryForObject(
                    "SELECT COUNT(*) FROM board_nodes WHERE board_id=? AND recover_nonce='nonce-1' AND id IN (?,?)",
                    Integer.class, board, sectionB, childB) == 2);
            List<Map<String, Object>> visible = service.nodes(board);
            check("hidden subtree rows are not returned by nodes()", visible.stream()
                    .noneMatch(row -> Integer.valueOf(sectionB).equals(row.get("id"))
                            || Integer.valueOf(childB).equals(row.get("id"))));

            System.out.println("BoardSectionTest: " + checks + " checks passed");
        } finally {
            try (Connection connection = DriverManager.getConnection(SERVER_URL, USER_NAME, PASSWORD);
                 Statement statement = connection.createStatement()) {
                statement.execute("DROP DATABASE IF EXISTS " + schema);
            } catch (Exception ignored) {
                // best effort cleanup
            }
        }
    }
}
