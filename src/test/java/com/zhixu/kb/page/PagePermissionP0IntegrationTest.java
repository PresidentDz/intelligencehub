package com.zhixu.kb.page;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhixu.kb.auth.AuthInterceptor;
import com.zhixu.kb.auth.AuthService;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.board.BoardCleanupService;
import com.zhixu.kb.board.BoardExportController;
import com.zhixu.kb.board.BoardService;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.file.FileController;
import com.zhixu.kb.home.HomeController;
import com.zhixu.kb.notification.NotificationLiveService;
import com.zhixu.kb.notification.NotificationService;
import com.zhixu.kb.presence.PagePresenceService;
import com.zhixu.kb.presence.PresenceCursorSchemaMigration;
import com.zhixu.kb.shortcut.ShortcutService;
import com.zhixu.kb.space.SpaceAccess;
import com.zhixu.kb.space.SpaceController;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitterProbe;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.Date;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * JDBC integration checks for page permissions, settings, visits/privacy, document statistics,
 * ownership transfer and operation logs (PRD §5/§6/§7.2/§9).
 */
public final class PagePermissionP0IntegrationTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");
    private static final String FILE_A = "0123456789abcdef0123456789abcdef.png";
    private static final String TITLE = "父页";
    private static final String ICON = "📘";
    private static final String CONTENT = "<p>知序 KB 2026，测试！</p><p><img src=\"/api/files/"
            + FILE_A + "\"></p>";
    private static final String PLAIN = "知序 KB 2026，测试！";

    private static final User SYS_ADMIN = new User(1, "sysadmin", "系统管理员", "admin", "研发部", true);
    private static final User OWNER = new User(2, "owner", "所有者", "member", "研发部", true);
    private static final User SPACE_ADMIN = new User(3, "spaceadmin", "空间管理员", "member", "研发部", true);
    private static final User EDITOR = new User(4, "editor", "编辑", "member", "研发部", true);
    private static final User READER = new User(5, "reader", "读者", "member", "研发部", true);
    private static final User OUTSIDER = new User(6, "outsider", "外部", "member", "研发部", true);
    private static final User DISABLED = new User(7, "disabled", "停用", "member", "研发部", false);
    private static final User TARGET = new User(8, "target", "目标成员", "member", "研发部", true);
    private static final User VISITOR = new User(9, "visitor", "访客", "member", "研发部", true);
    private static int checks;

    public static void main(String[] args) throws Exception {
        testEffectiveRolesAndInheritance();
        testEntryPointsSyncAndRevocation();
        testSettingsValidationAndActionGates();
        testDocumentInfoVisitsAndPrivacy();
        testCollaboratorsTransferAndOperationLogs();
        testAncestorRevocationSsePresenceAndMove();
        testPeripheralEntryPointsAndCascade();
        testApiTokenScopeAndSync();
        testPageNotFoundCode();
        System.out.println("ok PagePermissionP0IntegrationTest (" + checks + " assertions)");
    }

    private static void testEffectiveRolesAndInheritance() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            assertRole(f.access.resolve(10, READER), PageRole.READ,
                    PagePermissionResolver.Source.SPACE, null, "default reader");
            assertRole(f.access.resolve(10, EDITOR), PageRole.EDIT,
                    PagePermissionResolver.Source.SPACE, null, "default editor");
            assertRole(f.access.resolve(10, OWNER), PageRole.MANAGE,
                    PagePermissionResolver.Source.OWNER, null, "page owner");
            assertRole(f.access.resolve(10, SPACE_ADMIN), PageRole.MANAGE,
                    PagePermissionResolver.Source.SPACE_ADMIN, null, "space admin");
            assertRole(f.access.resolve(10, SYS_ADMIN), PageRole.MANAGE,
                    PagePermissionResolver.Source.SYSTEM_ADMIN, null, "system admin");
            assertRole(f.access.resolve(10, OUTSIDER), PageRole.NONE,
                    PagePermissionResolver.Source.NONE, null, "private outsider");
            assertRole(f.access.resolve(20, OUTSIDER), PageRole.READ,
                    PagePermissionResolver.Source.PUBLIC, null, "public outsider");
            assertRole(f.access.resolve(20, DISABLED), PageRole.NONE,
                    PagePermissionResolver.Source.NONE, null, "disabled user never gets public access");

            explicit(f.jdbc, 10, 5, "none", true);
            assertRole(f.access.resolve(11, READER), PageRole.NONE,
                    PagePermissionResolver.Source.ANCESTOR, 10, "parent none propagates to child");
            assertRole(f.access.resolve(12, READER), PageRole.NONE,
                    PagePermissionResolver.Source.ANCESTOR, 10, "parent none propagates to grandchild");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.access.requireRead(11, READER), "none child read is denied");

            explicit(f.jdbc, 11, 5, "read", true);
            assertRole(f.access.resolve(11, READER), PageRole.READ,
                    PagePermissionResolver.Source.PAGE, null, "child explicit read wins for itself");
            assertRole(f.access.resolve(12, READER), PageRole.READ,
                    PagePermissionResolver.Source.ANCESTOR, 11, "child read propagates below");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_EDIT_REQUIRED",
                    () -> f.access.requireEdit(11, READER), "read child cannot edit");

            explicit(f.jdbc, 12, 5, "none", false);
            assertRole(f.access.resolve(12, READER), PageRole.NONE,
                    PagePermissionResolver.Source.PAGE, null, "child none overrides ancestor read");
            f.jdbc.update("DELETE FROM page_permissions WHERE page_id=12 AND user_id=5");
            assertRole(f.access.resolve(12, READER), PageRole.READ,
                    PagePermissionResolver.Source.ANCESTOR, 11, "deleting override restores inheritance");

            clearPermissions(f.jdbc);
            explicit(f.jdbc, 10, 5, "read", false);
            assertRole(f.access.resolve(11, READER), PageRole.READ,
                    PagePermissionResolver.Source.SPACE, null,
                    "non-propagating parent read does not expand child access");

            explicit(f.jdbc, 10, 5, "read", true);
            assertRole(f.access.resolve(12, READER), PageRole.READ,
                    PagePermissionResolver.Source.ANCESTOR, 10, "farther propagating ancestor works");

            clearPermissions(f.jdbc);
            explicit(f.jdbc, 10, 2, "none", true);
            explicit(f.jdbc, 10, 3, "none", true);
            explicit(f.jdbc, 10, 1, "none", true);
            explicit(f.jdbc, 10, 6, "manage", true);
            explicit(f.jdbc, 10, 7, "edit", true);
            assertRole(f.access.resolve(10, OWNER), PageRole.MANAGE,
                    PagePermissionResolver.Source.OWNER, null, "owner cannot be downgraded");
            assertRole(f.access.resolve(10, SPACE_ADMIN), PageRole.MANAGE,
                    PagePermissionResolver.Source.SPACE_ADMIN, null, "space admin cannot be downgraded");
            assertRole(f.access.resolve(10, SYS_ADMIN), PageRole.MANAGE,
                    PagePermissionResolver.Source.SYSTEM_ADMIN, null, "system admin cannot be downgraded");
            assertRole(f.access.resolve(10, OUTSIDER), PageRole.NONE,
                    PagePermissionResolver.Source.NONE, null, "non-member explicit row is ignored in private space");
            assertRole(f.access.resolve(10, DISABLED), PageRole.NONE,
                    PagePermissionResolver.Source.NONE, null, "inactive member explicit row is ignored");

            explicit(f.jdbc, 20, 6, "manage", true);
            assertRole(f.access.resolve(20, OUTSIDER), PageRole.READ,
                    PagePermissionResolver.Source.PUBLIC, null,
                    "non-member explicit row cannot upgrade a public reader");

            clearPermissions(f.jdbc);
            explicit(f.jdbc, 11, 5, "read", false);
            explicit(f.jdbc, 10, 5, "none", true);
            assertRole(f.access.resolve(11, READER), PageRole.READ,
                    PagePermissionResolver.Source.PAGE, null,
                    "current-page explicit rule outranks a propagating ancestor none");

            expectApi(HttpStatus.FORBIDDEN, "MANAGER_REQUIRED",
                    () -> f.access.requireManage(11, READER), "reader cannot manage the page");
        } finally {
            f.drop();
        }
    }

    private static void testSettingsValidationAndActionGates() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            assertEqual(6, ((Map<?, ?>) f.permissions.permissionSettings(10, OWNER)).size(),
                    "default settings response has five role fields and updatedAt == null");
            Map<String, Object> defaults = f.permissions.permissionSettings(10, OWNER);
            assertEqual("read", defaults.get("copyMinRole"), "default copy setting");
            assertEqual("edit", defaults.get("exportMinRole"), "default export setting");
            assertEqual("read", defaults.get("commentMinRole"), "default comment setting");
            assertEqual("manage", defaults.get("collaboratorMinRole"), "default collaborator setting");
            assertEqual("read", defaults.get("audienceMinRole"), "default audience setting");
            assertEqual(null, defaults.get("updatedAt"), "missing settings row has no updatedAt");

            expectApi(HttpStatus.FORBIDDEN, "MANAGER_REQUIRED",
                    () -> f.permissions.permissionSettings(10, READER),
                    "reader cannot read settings");

            Map<String, Object> invalid = settings("manage", "manage", "edit", "read", "edit");
            invalid.remove("copyMinRole");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> tx(f, () -> f.permissions.updatePermissionSettings(10, invalid, OWNER)),
                    "missing setting field is rejected");
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permission_settings WHERE page_id=10", Integer.class),
                    "invalid settings write nothing");

            Map<String, Object> none = settings("manage", "manage", "edit", "read", "edit");
            none.put("audienceMinRole", "none");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> tx(f, () -> f.permissions.updatePermissionSettings(10, none, OWNER)),
                    "none is invalid in settings");

            Map<String, Object> valid = settings("edit", "manage", "edit", "read", "edit");
            expectApi(HttpStatus.FORBIDDEN, "MANAGER_REQUIRED",
                    () -> tx(f, () -> f.permissions.updatePermissionSettings(10, valid, READER)),
                    "reader cannot modify settings");
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permission_settings WHERE page_id=10", Integer.class),
                    "denied settings write nothing");

            Map<String, Object> saved = tx(f, () -> f.permissions.updatePermissionSettings(10, valid, OWNER));
            assertEqual("edit", saved.get("copyMinRole"), "saved copy setting");
            assertEqual("manage", saved.get("exportMinRole"), "saved export setting");
            assertTrue(saved.get("updatedAt") != null, "saved settings have updatedAt");
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_operation_logs WHERE page_id=10" +
                            " AND category='permission_change' AND action='update_permission_settings'",
                    Integer.class), "settings write records an operation log");

            expectAction(f.access, 10, READER, PageAccessService.Action.COPY,
                    "ACTION_COPY_FORBIDDEN", "reader below custom copy threshold");
            f.access.requireAction(10, EDITOR, PageAccessService.Action.COPY);
            expectAction(f.access, 10, EDITOR, PageAccessService.Action.EXPORT,
                    "ACTION_EXPORT_FORBIDDEN", "editor below custom export threshold");
            f.access.requireAction(10, OWNER, PageAccessService.Action.EXPORT);
            expectAction(f.access, 10, READER, PageAccessService.Action.COMMENT,
                    "ACTION_COMMENT_FORBIDDEN", "reader below custom comment threshold");
            f.access.requireAction(10, EDITOR, PageAccessService.Action.COMMENT);
            f.access.requireAction(10, READER, PageAccessService.Action.COLLABORATOR);
            assertTrue(!f.access.canViewAudience(10, READER), "reader below audience threshold");
            assertTrue(f.access.canViewAudience(10, EDITOR), "editor meets audience threshold");
            expectApi(HttpStatus.FORBIDDEN, "MANAGER_REQUIRED",
                    () -> f.permissions.permissionSettings(10, READER),
                    "collaborator_min_role=read never widens settings access");

            Map<String, Object> info = f.permissions.accessInfo(10, READER);
            Map<?, ?> can = (Map<?, ?>) info.get("can");
            assertEqual(false, can.get("copy"), "access copy capability");
            assertEqual(false, can.get("export"), "access export capability");
            assertEqual(false, can.get("comment"), "access comment capability");
            assertEqual(true, can.get("manageCollaborators"), "access collaborator capability");
            assertEqual(false, can.get("viewAudience"), "access audience capability");
            assertEqual(false, can.get("viewVisits"), "access visits capability");
            assertEqual(false, can.get("transferOwner"), "access transfer capability");
        } finally {
            f.drop();
        }
    }

    private static void testEntryPointsSyncAndRevocation() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            f.pageController.detailByKey("page-parent", true, READER);
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_visits WHERE page_id=10 AND user_id=5",
                    Integer.class), "sync detail does not record a visit");

            f.pageController.detailByKey("page-parent", false, READER);
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT visit_count FROM page_visits WHERE page_id=10 AND user_id=5",
                    Integer.class), "interactive detail records one visit");

            ShortcutService shortcuts = new ShortcutService(f.jdbc, f.spaceAccess, f.access);
            assertTrue(shortcuts.add(ShortcutService.PAGE, 10, READER).created(),
                    "reader can pin a readable page");
            f.jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt)" +
                    " VALUES(5,'mention',2,10,0,'通知')");
            assertEqual(1, ((List<?>) f.notifications.list(5).get("notifications")).size(),
                    "notification is visible before page revocation");
            assertEqual("text", f.permissions.copy(10, READER).get("format"),
                    "default copy setting allows a reader");
            f.collab.state(10, 0, READER);

            explicit(f.jdbc, 10, 5, "none", true);
            int revision = f.jdbc.queryForObject("SELECT revision FROM pages WHERE id=10", Integer.class);
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pageController.detailByKey("page-parent", false, READER),
                    "revoked detail request is denied");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pageController.comments("page-parent", READER),
                    "revoked comments are denied");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pageController.versions("page-parent", null, 20, READER),
                    "revoked history list is denied");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pageController.version("page-parent", 1, READER),
                    "revoked history body is denied");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pageController.favorite("page-parent", READER),
                    "revoked favorite write is denied");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pages.save(10, "越权保存", "", "<p>越权正文</p>", revision, READER),
                    "revoked save is denied");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.collab.accept(10, "reader-client", 0, List.of(Map.of("step", 1)), READER),
                    "revoked collaboration step is denied");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.permissions.copy(10, READER),
                    "revoked application copy is denied");
            assertEqual(revision, f.jdbc.queryForObject(
                    "SELECT revision FROM pages WHERE id=10", Integer.class),
                    "denied write leaves the page revision unchanged");
            assertEqual(0, ((List<?>) f.notifications.list(5).get("notifications")).size(),
                    "revoked page notifications disappear from the inbox");
            assertEqual(0, ((Number) f.notifications.list(5).get("unread")).intValue(),
                    "revoked page notifications do not count as unread");
            assertTrue(shortcuts.list(READER).isEmpty(),
                    "revoked page shortcut disappears from the sidebar");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.collab.state(10, 0, READER),
                    "revoked collaboration state is denied");
            int visitCount = f.jdbc.queryForObject(
                    "SELECT visit_count FROM page_visits WHERE page_id=10 AND user_id=5", Integer.class);
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pageController.detailByKey("page-parent", true, READER),
                    "sync detail must not bypass page ACL");
            assertEqual(visitCount, f.jdbc.queryForObject(
                    "SELECT visit_count FROM page_visits WHERE page_id=10 AND user_id=5", Integer.class),
                    "denied sync detail records no visit");

            clearPermissions(f.jdbc);
            Map<String, Object> commentOnlyManager =
                    settings("read", "edit", "manage", "manage", "read");
            f.permissions.updatePermissionSettings(10, commentOnlyManager, OWNER);
            f.pageController.comments("page-parent", READER);
            int commentsBefore = f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM comments WHERE page_id=10", Integer.class);
            expectApi(HttpStatus.FORBIDDEN, "ACTION_COMMENT_FORBIDDEN",
                    () -> f.pageController.addComment("page-parent", Map.of("body", "不能评论"), READER),
                    "comment threshold gates the write endpoint while reads stay available");
            assertEqual(commentsBefore, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM comments WHERE page_id=10", Integer.class),
                    "denied comment creates no row");
            f.pageController.versions("page-parent", null, 20, READER);
        } finally {
            f.drop();
        }
    }

    private static void testDocumentInfoVisitsAndPrivacy() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            Map<String, Object> info = f.permissions.info(10, READER);
            long expectedSize = TITLE.getBytes(StandardCharsets.UTF_8).length
                    + ICON.getBytes(StandardCharsets.UTF_8).length
                    + CONTENT.getBytes(StandardCharsets.UTF_8).length + 100L;
            assertEqual(DocumentStatistics.wordCount(PLAIN), info.get("totalWords"), "initial word count");
            assertEqual(DocumentStatistics.characterCount(PLAIN), info.get("totalChars"), "initial char count");
            assertEqual(expectedSize, ((Number) info.get("sizeBytes")).longValue(), "initial size includes attachment");
            assertEqual(1, ((Number) info.get("visitors")).intValue(), "initial visitor count");
            assertEqual(5, ((Number) info.get("visits")).intValue(), "initial visit count");
            assertEqual(2, ((Number) info.get("todayVisits")).intValue(), "initial today count");
            assertEqual(1, ((Number) info.get("likes")).intValue(), "initial like count");
            assertEqual(2, ((Number) info.get("comments")).intValue(), "initial root+reply count");
            assertEqual(2, ((Map<?, ?>) info.get("owner")).get("id"), "info owner");
            assertEqual(2, ((Map<?, ?>) info.get("createdBy")).get("id"), "info creator");
            assertTrue(!info.containsKey("content") && !info.containsKey("plainText"),
                    "document info never returns body content");

            Map<String, Object> initialVisits = f.permissions.visits(10, null, 50, OWNER);
            assertEqual(1, ((Number) initialVisits.get("totalVisitors")).intValue(),
                    "total visitors use the all-time page_visits definition");
            assertEqual(5, ((Number) initialVisits.get("visitCount")).intValue(),
                    "total visits include the old aggregate");
            assertEqual(0, ((List<?>) initialVisits.get("items")).size(),
                    "visit list only includes records within 90 days");

            f.permissions.recordVisit(10, 5);
            f.permissions.recordVisit(10, 5);
            f.permissions.recordVisit(10, 8);
            f.jdbc.update("UPDATE page_visits SET visited_at=CURRENT_TIMESTAMP - INTERVAL 1 HOUR" +
                    " WHERE user_id=5 AND page_id=10");

            Map<String, Object> visits = f.permissions.visits(10, null, 50, OWNER);
            List<Map<String, Object>> items = (List<Map<String, Object>>) visits.get("items");
            assertEqual(2, items.size(), "two recent visitors are listed");
            assertEqual(8, ((Number) items.get(0).get("id")).intValue(), "most recent visitor sorts first");
            assertEqual(5, ((Number) items.get(1).get("id")).intValue(), "older visitor sorts second");
            assertEqual(2, ((Number) items.get(1).get("visitCount")).intValue(), "same-user visits accumulate");
            assertEqual(true, items.get(1).get("showAvatar"), "avatar defaults on");
            assertEqual("initials", items.get(1).get("avatarMode"), "initials avatar mode");
            assertTrue(items.get(1).containsKey("avatarUrl") && items.get(1).get("avatarUrl") == null,
                    "avatar URL is never exposed");
            assertEqual(3, ((Number) visits.get("totalVisitors")).intValue(), "all-time visitors count");
            assertEqual(8, ((Number) visits.get("visitCount")).intValue(), "all-time visit count");
            assertEqual(5, ((Number) visits.get("todayVisits")).intValue(), "today visit count");

            Map<String, Object> privacy = f.permissions.documentPrivacy(READER);
            assertEqual(true, privacy.get("recordVisits"), "visit recording defaults on");
            assertEqual(true, privacy.get("showAvatar"), "avatar display defaults on");

            f.permissions.recordVisit(11, 5);
            Map<String, Object> off = tx(f, () -> f.permissions.updateDocumentPrivacy(
                    Map.of("recordVisits", false, "showAvatar", true), READER));
            assertEqual(false, off.get("recordVisits"), "privacy switch turns recording off");
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_visits WHERE user_id=5", Integer.class),
                    "turning recording off deletes all historical page_visits rows");
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_visit_daily WHERE user_id=5", Integer.class),
                    "turning recording off deletes all daily aggregate rows");
            f.permissions.recordVisit(10, 5);
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_visits WHERE user_id=5", Integer.class),
                    "a disabled user is not recorded on later visits");

            Map<String, Object> again = tx(f, () -> f.permissions.updateDocumentPrivacy(
                    Map.of("recordVisits", true, "showAvatar", true), READER));
            assertEqual(true, again.get("recordVisits"), "privacy switch turns recording back on");
            f.permissions.recordVisit(10, 5);
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT visit_count FROM page_visits WHERE user_id=5 AND page_id=10", Integer.class),
                    "reopening recording starts from new visits only");

            Map<String, Object> avatarOff = tx(f, () -> f.permissions.updateDocumentPrivacy(
                    Map.of("recordVisits", true, "showAvatar", false), READER));
            assertEqual(false, avatarOff.get("showAvatar"), "avatar switch persists off");
            Map<String, Object> afterAvatar = f.permissions.visits(10, null, 50, OWNER);
            Map<String, Object> readerItem = ((List<Map<String, Object>>) afterAvatar.get("items")).stream()
                    .filter(item -> ((Number) item.get("id")).intValue() == 5).findFirst().orElseThrow();
            assertEqual(false, readerItem.get("showAvatar"), "visit row reports avatar hidden");
            assertEqual("generic", readerItem.get("avatarMode"), "generic avatar marker");
            assertEqual("👤", readerItem.get("avatarText"), "generic avatar text");
            assertEqual(null, readerItem.get("avatarUrl"), "hidden avatar has no URL");
            assertEqual(3, ((Number) afterAvatar.get("totalVisitors")).intValue(),
                    "avatar visibility does not change visitor totals");

            String newTitle = "新标题";
            String newIcon = "📄";
            String newContent = "<p>更新后</p>";
            f.jdbc.update("UPDATE pages SET title=?,icon=?,content=?,plain_text=? WHERE id=10",
                    newTitle, newIcon, newContent, "更新后");
            new PageFileRefService(f.jdbc).rebuildBody(10, newContent);
            f.jdbc.update("INSERT INTO page_likes(page_id,user_id) VALUES(10,5)");
            f.jdbc.update("DELETE FROM comments WHERE id=2");

            Map<String, Object> refreshed = f.permissions.info(10, READER);
            long newSize = newTitle.getBytes(StandardCharsets.UTF_8).length
                    + newIcon.getBytes(StandardCharsets.UTF_8).length
                    + newContent.getBytes(StandardCharsets.UTF_8).length;
            assertEqual(3, ((Number) refreshed.get("totalWords")).intValue(), "info updates word count");
            assertEqual(3, ((Number) refreshed.get("totalChars")).intValue(), "info updates character count");
            assertEqual(newSize, ((Number) refreshed.get("sizeBytes")).longValue(),
                    "info updates size and drops unbound attachment");
            assertEqual(2, ((Number) refreshed.get("likes")).intValue(), "info updates likes");
            assertEqual(1, ((Number) refreshed.get("comments")).intValue(), "info updates comments");
        } finally {
            f.drop();
        }
    }

    private static void testCollaboratorsTransferAndOperationLogs() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            Map<String, Object> addBody = new LinkedHashMap<>();
            addBody.put("userIds", List.of(8));
            addBody.put("role", "edit");
            addBody.put("includeDescendants", true);
            addBody.put("notify", true);
            addBody.put("note", "欢迎");
            Map<String, Object> added = tx(f, () -> f.permissions.addCollaborators(10, addBody, OWNER));
            assertEqual(1, ((List<?>) added.get("added")).size(), "one collaborator added");
            assertEqual("edit", f.jdbc.queryForObject(
                    "SELECT role FROM page_permissions WHERE page_id=10 AND user_id=8", String.class),
                    "collaborator explicit role stored");
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT include_descendants FROM page_permissions WHERE page_id=10 AND user_id=8",
                    Integer.class), "descendant propagation stored");

            Map<String, Object> inbox = f.notifications.list(8);
            List<Map<String, Object>> notifications =
                    (List<Map<String, Object>>) inbox.get("notifications");
            assertEqual(1, notifications.size(), "invite creates one notification");
            assertEqual("page_permission", notifications.get(0).get("type"), "permission notification type");
            assertEqual(TITLE, notifications.get(0).get("pageTitle"), "notification includes page title");
            assertEqual("所有者", notifications.get(0).get("actorName"), "notification includes inviter");
            assertEqual("欢迎", notifications.get(0).get("excerpt"), "notification includes invite note");
            assertTrue(!String.valueOf(notifications).contains(PLAIN),
                    "permission notification never includes page body");

            int logsBefore = f.jdbc.queryForObject("SELECT COUNT(*) FROM page_operation_logs WHERE page_id=10",
                    Integer.class);
            Map<String, Object> batch = new LinkedHashMap<>();
            batch.put("userIds", List.of(5, 6));
            batch.put("role", "read");
            batch.put("includeDescendants", true);
            expectApi(HttpStatus.CONFLICT, "SPACE_MEMBER_CHANGED",
                    () -> tx(f, () -> f.permissions.addCollaborators(10, batch, OWNER)),
                    "a batch containing a non-member fails atomically");
            assertTrue(f.jdbc.queryForList(
                    "SELECT role FROM page_permissions WHERE page_id=10 AND user_id=5", String.class).isEmpty(),
                    "failed batch leaves no earlier ACL row");
            assertEqual(logsBefore, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_operation_logs WHERE page_id=10", Integer.class),
                    "failed batch leaves no operation log");

            Map<String, Object> candidates = f.permissions.collaboratorCandidates(10, "", 20, OWNER);
            List<Integer> candidateIds = ((List<Map<String, Object>>) candidates.get("items")).stream()
                    .map(item -> ((Number) item.get("id")).intValue()).toList();
            assertTrue(candidateIds.containsAll(List.of(2, 3, 4, 5, 8, 9)),
                    "candidates include active space members");
            assertTrue(!candidateIds.contains(1) && !candidateIds.contains(6) && !candidateIds.contains(7),
                    "candidates exclude non-members, disabled users and non-member admins");
            Map<String, Object> filtered = f.permissions.collaboratorCandidates(10, "目标", 20, OWNER);
            assertEqual(List.of(8), ((List<Map<String, Object>>) filtered.get("items")).stream()
                            .map(item -> ((Number) item.get("id")).intValue()).toList(),
                    "candidate search filters by name");

            Map<String, Object> collaborators = f.permissions.collaborators(10, null, null, 50, OWNER);
            List<Map<String, Object>> rows = (List<Map<String, Object>>) collaborators.get("items");
            Map<String, Object> targetRow = rows.stream()
                    .filter(row -> ((Number) row.get("id")).intValue() == 8).findFirst().orElseThrow();
            assertEqual("edit", targetRow.get("effectiveRole"), "collaborator list reports effective role");
            assertEqual(true, targetRow.get("explicit"), "collaborator list marks explicit row");
            assertEqual(true, targetRow.get("includeDescendants"), "collaborator list marks propagation");
            assertEqual("page", targetRow.get("source"), "collaborator list reports page source");
            Map<String, Object> adminRow = rows.stream()
                    .filter(row -> ((Number) row.get("id")).intValue() == 1).findFirst().orElseThrow();
            assertEqual(true, adminRow.get("protected"), "system admin row is protected");
            assertEqual(false, adminRow.get("actionable"), "system admin row is read-only");

            expectApi(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    () -> tx(f, () -> f.permissions.updateCollaborator(10, 2,
                            Map.of("role", "none"), OWNER)), "owner cannot be downgraded");
            expectApi(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    () -> tx(f, () -> f.permissions.updateCollaborator(10, 3,
                            Map.of("role", "none"), OWNER)), "space admin cannot be downgraded");
            expectApi(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    () -> tx(f, () -> f.permissions.updateCollaborator(10, 1,
                            Map.of("role", "none"), OWNER)), "system admin cannot be downgraded");

            Map<String, Object> denied = tx(f, () -> f.permissions.updateCollaborator(10, 8,
                    Map.of("role", "none", "includeDescendants", false), OWNER));
            assertEqual("none", denied.get("effectiveRole"), "inherited row can be overridden to none");
            assertEqual("page", denied.get("source"), "override reports page source");
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_operation_logs WHERE page_id=10" +
                            " AND action='deny_collaborator'", Integer.class),
                    "none override is logged");
            Map<String, Object> restored = tx(f, () -> f.permissions.removeCollaborator(10, 8, OWNER));
            assertEqual(true, restored.get("removed"), "explicit override is removed");
            assertEqual("edit", restored.get("effectiveRole"), "removing override restores space edit");
            assertEqual("space", restored.get("source"), "restored source is space");
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_operation_logs WHERE page_id=10" +
                            " AND action='restore_inheritance'", Integer.class),
                    "restore inheritance is logged");

            expectApi(HttpStatus.FORBIDDEN, "OWNER_TRANSFER_FORBIDDEN",
                    () -> tx(f, () -> f.permissions.transferOwner(10,
                            transferBody(8, "read", 2), SPACE_ADMIN)),
                    "space admin cannot transfer ownership");
            expectApi(HttpStatus.CONFLICT, "SPACE_MEMBER_CHANGED",
                    () -> tx(f, () -> f.permissions.transferOwner(10,
                            transferBody(7, "read", 2), OWNER)), "disabled target is rejected");
            expectApi(HttpStatus.CONFLICT, "SPACE_MEMBER_CHANGED",
                    () -> tx(f, () -> f.permissions.transferOwner(10,
                            transferBody(6, "read", 2), OWNER)), "non-member target is rejected");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> tx(f, () -> f.permissions.transferOwner(10,
                            transferBody(2, "read", 2), OWNER)), "transferring to self is rejected");

            Map<String, Object> transferred = tx(f, () -> f.permissions.transferOwner(10,
                    transferBody(8, "read", 2), OWNER));
            assertEqual(8, f.jdbc.queryForObject("SELECT owner_id FROM pages WHERE id=10", Integer.class),
                    "ownership moves to the new owner");
            assertEqual(2, f.jdbc.queryForObject("SELECT owner_id FROM pages WHERE id=11", Integer.class),
                    "child ownership is unchanged");
            assertEqual("read", f.jdbc.queryForObject(
                    "SELECT role FROM page_permissions WHERE page_id=10 AND user_id=2", String.class),
                    "previous owner receives the explicit retained role");
            assertEqual("admin", f.jdbc.queryForObject(
                    "SELECT role FROM space_members WHERE space_id=1 AND user_id=3", String.class),
                    "space roles are unchanged by transfer");
            assertEqual(8, ((Map<?, ?>) transferred.get("owner")).get("id"), "transfer response has new owner");
            assertRole(f.access.resolve(10, TARGET), PageRole.MANAGE,
                    PagePermissionResolver.Source.OWNER, null, "new owner resolves as owner");
            assertRole(f.access.resolve(10, OWNER), PageRole.READ,
                    PagePermissionResolver.Source.PAGE, null, "previous owner resolves as explicit reader");
            expectApi(HttpStatus.CONFLICT, "OWNER_CHANGED",
                    () -> tx(f, () -> f.permissions.transferOwner(10,
                            transferBody(9, "read", 2), OWNER)), "stale owner replay reports conflict");

            Map<String, Object> settings = settings("read", "edit", "read", "manage", "read");
            tx(f, () -> f.permissions.updatePermissionSettings(10, settings, TARGET));
            Map<String, Object> copied = f.permissions.copy(10, TARGET);
            assertEqual("text", copied.get("format"), "copy response format");
            assertTrue(String.valueOf(copied.get("text")).contains("知序 KB"),
                    "authorized copy returns page text");
            Map<String, Object> printed = f.permissions.print(10, TARGET);
            assertEqual("html", printed.get("format"), "print response format");
            assertTrue(String.valueOf(printed.get("content")).contains("知序 KB"),
                    "authorized print returns page HTML");
            tx(f, () -> f.permissions.recordExport(10, TARGET, "markdown", "subtree", 3));
            tx(f, () -> f.permissions.recordFileDownload(10, TARGET, FILE_A, "原图.png", "image/png"));

            f.jdbc.update("INSERT INTO page_operation_logs(page_id,actor_id,category,action,created_at)" +
                    " VALUES(10,8,'download','old_export',CURRENT_TIMESTAMP - INTERVAL 400 DAY)");
            Integer oldLogId = f.jdbc.queryForObject(
                    "SELECT id FROM page_operation_logs WHERE action='old_export'", Integer.class);

            Map<String, Object> all = f.permissions.operations(10, "all", null, 100, TARGET);
            List<Map<String, Object>> logs = (List<Map<String, Object>>) all.get("items");
            assertTrue(logs.size() >= 9, "all sensitive actions produced operation logs");
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_operation_logs WHERE id=?", Integer.class, oldLogId),
                    "logs older than 365 days are cleaned on read");
            assertTrue(logs.stream().allMatch(row -> "研发部".equals(row.get("actorDepartment"))),
                    "operation logs include actor department");
            assertTrue(logs.stream().anyMatch(row -> "share".equals(row.get("category"))
                            && "add_collaborator".equals(row.get("action"))
                            && row.get("before") == null && row.get("after") != null),
                    "collaborator addition records an after snapshot");
            assertTrue(logs.stream().anyMatch(row -> "permission_change".equals(row.get("category"))
                            && "transfer_owner".equals(row.get("action"))),
                    "ownership transfer is recorded as a permission change");
            assertTrue(logs.stream().anyMatch(row -> "download".equals(row.get("category"))
                            && "copy".equals(row.get("action"))),
                    "application copy is logged in the download category");
            Map<String, Object> exportLog = logs.stream()
                    .filter(row -> "export".equals(row.get("action"))).findFirst().orElseThrow();
            Map<?, ?> exportDetail = (Map<?, ?>) exportLog.get("detail");
            assertEqual("markdown", exportDetail.get("format"), "export log records format");
            assertEqual("subtree", exportDetail.get("scope"), "export log records scope");
            assertEqual(3, ((Number) exportDetail.get("pageCount")).intValue(), "export log records page count");
            Map<String, Object> downloadLog = logs.stream()
                    .filter(row -> "download".equals(row.get("action"))).findFirst().orElseThrow();
            Map<?, ?> fileDetail = (Map<?, ?>) downloadLog.get("detail");
            assertEqual(1, ((Number) fileDetail.get("count")).intValue(), "file download log records count");
            assertTrue(fileDetail.get("fileName") != null, "file download log records file name");

            String serialized = String.valueOf(logs);
            assertTrue(!serialized.contains(PLAIN), "operation logs contain no page body");
            assertTrue(!serialized.contains("欢迎"), "invitation remarks are not written to operation logs");
            assertTrue(!serialized.contains("127.0.0.1"), "operation logs contain no IP address");

            Map<String, Object> permissionLogs = f.permissions.operations(10, "permission", null, 100, TARGET);
            List<Map<String, Object>> permissionItems =
                    (List<Map<String, Object>>) permissionLogs.get("items");
            assertTrue(!permissionItems.isEmpty() && permissionItems.stream()
                            .allMatch(row -> "permission_change".equals(row.get("category"))
                                    && "permission".equals(row.get("categoryKey"))),
                    "permission filter maps to permission_change records");
            Map<String, Object> duplicateLogs = f.permissions.operations(10, "duplicate", null, 100, TARGET);
            assertEqual(0, ((List<?>) duplicateLogs.get("items")).size(),
                    "P0 duplicate filter has no fabricated entries");
            Map<String, Object> exportLogs = f.permissions.operations(10, "download", null, 100, TARGET);
            assertTrue(((List<?>) exportLogs.get("items")).size() >= 4,
                    "download filter includes copy, print, export and file download");

            Map<String, Object> firstPage = f.permissions.operations(10, "all", null, 2, TARGET);
            assertEqual(2, ((List<?>) firstPage.get("items")).size(), "limit controls page size");
            assertEqual(true, firstPage.get("hasMore"), "first page reports hasMore");
            String cursor = String.valueOf(firstPage.get("nextCursor"));
            Map<String, Object> secondPage = f.permissions.operations(10, "all", cursor, 2, TARGET);
            assertTrue(!((List<?>) secondPage.get("items")).isEmpty(), "cursor returns the next page");
            Set<Integer> firstIds = ((List<Map<String, Object>>) firstPage.get("items")).stream()
                    .map(row -> ((Number) row.get("id")).intValue()).collect(Collectors.toSet());
            Set<Integer> secondIds = ((List<Map<String, Object>>) secondPage.get("items")).stream()
                    .map(row -> ((Number) row.get("id")).intValue()).collect(Collectors.toSet());
            assertTrue(firstIds.stream().noneMatch(secondIds::contains), "pagination has no duplicate rows");

            expectApi(HttpStatus.FORBIDDEN, "MANAGER_REQUIRED",
                    () -> f.permissions.operations(10, "all", null, 20, READER),
                    "ordinary reader cannot view operation logs");
            Map<String, Object> inboxAfter = f.notifications.list(8);
            assertTrue(((Number) inboxAfter.get("unread")).intValue() >= 2,
                    "ownership transfer creates a notification for the new owner");
            assertTrue(!String.valueOf(inboxAfter).contains(PLAIN),
                    "notifications still contain no page body");
        } finally {
            f.drop();
        }
    }

    private static void testAncestorRevocationSsePresenceAndMove() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            SseEmitter directChild = f.live.subscribe(11, 4, "direct-child");
            SseEmitterProbe directChildProbe = new SseEmitterProbe(directChild);
            SseEmitter directGrandchild = f.live.subscribe(12, 4, "direct-grandchild");
            SseEmitterProbe directGrandchildProbe = new SseEmitterProbe(directGrandchild);
            assertTrue(directChildProbe.hasType("hello"), "direct child SSE receives hello");
            assertTrue(directGrandchildProbe.hasType("hello"), "direct grandchild SSE receives hello");
            f.presence.touch(11, 4);
            f.presence.touch(12, 4);

            tx(f, () -> f.permissions.updateCollaborator(11, 4,
                    Map.of("role", "read", "includeDescendants", false), OWNER));
            assertTrue(directChildProbe.completed(), "direct page downgrade closes page SSE");
            assertTrue(directChildProbe.hasType("access-revoked"),
                    "direct page downgrade sends access-revoked");
            assertEqual(0, presenceCount(f, 11, 4), "direct page downgrade clears page presence");
            assertEqual(1, presenceCount(f, 12, 4), "direct page downgrade keeps child presence");
            assertTrue(!directGrandchildProbe.completed(), "direct page downgrade keeps child SSE");
            f.live.publishDraft(12, "other-client", "<p>DIRECT-CHILD-DRAFT</p>", "t", "", "owner");
            assertTrue(directGrandchildProbe.hasText("DIRECT-CHILD-DRAFT"),
                    "unaffected child still receives a draft");

            SseEmitter readReconnect = f.live.subscribe(11, 4, "direct-read");
            SseEmitterProbe readProbe = new SseEmitterProbe(readReconnect);
            f.live.publishDraft(11, "owner-client", "<p>DIRECT-READ-MUST-NOT-LEAK</p>", "t", "", "owner");
            assertTrue(!readProbe.hasText("DIRECT-READ-MUST-NOT-LEAK"),
                    "downgraded read SSE does not receive drafts");
            tx(f, () -> f.permissions.removeCollaborator(11, 4, OWNER));
            f.live.revokePage(11);
            f.live.revokePage(12);

            SseEmitter child = f.live.subscribe(11, 4, "ancestor-child");
            SseEmitterProbe childProbe = new SseEmitterProbe(child);
            SseEmitter grandchild = f.live.subscribe(12, 4, "ancestor-grandchild");
            SseEmitterProbe grandchildProbe = new SseEmitterProbe(grandchild);
            f.presence.touch(11, 4);
            f.presence.touch(12, 4);
            assertEqual(1, presenceCount(f, 11, 4), "child presence exists before ancestor revoke");
            assertEqual(1, presenceCount(f, 12, 4), "grandchild presence exists before ancestor revoke");

            tx(f, () -> f.permissions.updateCollaborator(10, 4,
                    Map.of("role", "none", "includeDescendants", true), OWNER));
            assertTrue(childProbe.completed(), "ancestor none closes child SSE");
            assertTrue(childProbe.hasType("access-revoked"),
                    "ancestor none sends child access-revoked");
            assertTrue(grandchildProbe.completed(), "ancestor none closes grandchild SSE");
            assertTrue(grandchildProbe.hasType("access-revoked"),
                    "ancestor none sends grandchild access-revoked");
            assertEqual(0, presenceCount(f, 11, 4), "ancestor none clears child presence");
            assertEqual(0, presenceCount(f, 12, 4), "ancestor none clears grandchild presence");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.access.requireRead(11, EDITOR), "ancestor none denies child read");

            tx(f, () -> f.permissions.removeCollaborator(10, 4, OWNER));
            f.live.publishDraft(11, "owner-client", "<p>OLD-SSE-AUTO-REVIVE</p>", "t", "", "owner");
            assertTrue(!childProbe.hasText("OLD-SSE-AUTO-REVIVE"),
                    "restoring inheritance does not revive old child SSE");
            assertTrue(!grandchildProbe.hasText("OLD-SSE-AUTO-REVIVE"),
                    "restoring inheritance does not revive old grandchild SSE");
            assertTrue(childProbe.completed() && grandchildProbe.completed(),
                    "old SSE connections remain closed after restoring inheritance");
            assertTrue(!containsUser(f.presence.readers(11), 4),
                    "presence does not reappear after restoring inheritance");
            SseEmitter reconnected = f.live.subscribe(11, 4, "ancestor-new");
            SseEmitterProbe reconnectedProbe = new SseEmitterProbe(reconnected);
            assertTrue(reconnectedProbe.hasType("hello"),
                    "reauthorized user can open a new child SSE");
            f.live.revokePage(11);

            int moveTarget = f.pages.create(1, null, "移动目标", "<p>移动目标正文</p>", OWNER);
            tx(f, () -> f.permissions.updateCollaborator(moveTarget, 5,
                    Map.of("role", "none", "includeDescendants", true), OWNER));
            SseEmitter moving = f.live.subscribe(11, 5, "move-reader");
            SseEmitterProbe movingProbe = new SseEmitterProbe(moving);
            f.presence.touch(11, 5);
            f.presence.touch(12, 5);

            tx(f, () -> f.pages.move(11, moveTarget, 0, EDITOR));
            assertTrue(movingProbe.completed(), "move closes moved page SSE");
            assertTrue(movingProbe.hasType("access-revoked"), "move sends access-revoked");
            assertEqual(0, presenceCount(f, 11, 5), "move clears moved page presence");
            assertEqual(0, presenceCount(f, 12, 5), "move clears moved descendant presence");
            assertRole(f.access.resolve(11, READER), PageRole.NONE,
                    PagePermissionResolver.Source.ANCESTOR, moveTarget,
                    "moved page inherits the new ancestor none");
            f.live.publishDraft(11, "owner-client", "<p>MOVE-OLD-SSE-REVIVE</p>", "t", "", "owner");
            assertTrue(!movingProbe.hasText("MOVE-OLD-SSE-REVIVE"),
                    "moved page old SSE does not receive drafts");

            tx(f, () -> f.pages.move(11, null, 0, EDITOR));
            assertTrue(f.access.canRead(11, READER), "moving back to root restores space read");
            f.live.publishDraft(11, "owner-client", "<p>MOVE-REGRANT-REVIVE</p>", "t", "", "owner");
            assertTrue(!movingProbe.hasText("MOVE-REGRANT-REVIVE"),
                    "old SSE stays dead after moving back to root");
            assertTrue(!containsUser(f.presence.readers(11), 5),
                    "presence does not reappear after move and restore");
            SseEmitter movedReconnect = f.live.subscribe(11, 5, "move-reader-new");
            SseEmitterProbe movedReconnectProbe = new SseEmitterProbe(movedReconnect);
            assertTrue(movedReconnectProbe.hasType("hello"),
                    "reader can reconnect after moving back to root");
            f.live.revokePage(11);
        } finally {
            f.drop();
        }
    }

    private static void testPeripheralEntryPointsAndCascade() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        Path directory = Files.createTempDirectory(Path.of("target"), "permission-p0-files-");
        try {
            f.jdbc.update("INSERT INTO favorites(page_id,user_id) VALUES(10,5)");
            f.permissions.recordVisit(10, 5);

            BoardService boards = new BoardService(f.jdbc, f.pages, new ObjectMapper());
            int boardId = ((Number) boards.create(10, "权限画板", OWNER).get("id")).intValue();
            boards.insertNode(boardId, Map.of("type", "shape", "x", 0, "y", 0,
                    "width", 80, "height", 40), OWNER);
            BoardExportController boardExport = new BoardExportController(boards, f.permissions);

            Path file = directory.resolve(FILE_A);
            Files.write(file, new byte[]{(byte) 0x89, 'P', 'N', 'G'});
            FileController files = new FileController(f.jdbc, f.access, f.permissions,
                    directory.toString());
            HomeController home = new HomeController(f.jdbc, f.access);
            SpaceController spaces = new SpaceController(f.jdbc, f.spaceAccess,
                    new BoardCleanupService(f.jdbc), f.access, f.live);

            assertTrue(rowIds(invoke(home, "search", new Class<?>[]{String.class, User.class},
                            "知序", READER), "results").contains(10),
                    "search includes a readable page");
            assertTrue(rowIds(invoke(home, "recent", new Class<?>[]{User.class}, READER),
                    "pages").contains(10), "recent includes the page");
            assertTrue(rowIds(invoke(home, "favorites", new Class<?>[]{User.class}, READER),
                    "pages").contains(10), "favorites include the page");
            assertTrue(rowIds(invoke(spaces, "pages", new Class<?>[]{String.class, User.class},
                            "space-private", READER), "pages").containsAll(List.of(10, 11, 12)),
                    "space tree initially contains the readable subtree");
            assertTrue(boards.detail(boardId, READER).containsKey("nodes"),
                    "reader can load a board before revocation");
            expectApi(HttpStatus.FORBIDDEN, "ACTION_EXPORT_FORBIDDEN",
                    () -> invoke(boardExport, "png", new Class<?>[]{int.class, int.class, User.class},
                            10, boardId, READER),
                    "board export honors the default edit threshold");
            expectApi(HttpStatus.FORBIDDEN, "ACTION_EXPORT_FORBIDDEN",
                    () -> invoke(files, "download", new Class<?>[]{String.class, boolean.class, User.class},
                            FILE_A, true, READER),
                    "attachment download honors the default edit threshold");
            ResponseEntity<?> inline = (ResponseEntity<?>) invoke(files, "download",
                    new Class<?>[]{String.class, boolean.class, User.class}, FILE_A, false, READER);
            assertEqual(HttpStatus.OK, inline.getStatusCode(), "inline attachment remains readable");

            Map<String, Object> exportRead = settings("read", "read", "read", "manage", "read");
            f.permissions.updatePermissionSettings(10, exportRead, OWNER);
            ResponseEntity<?> png = (ResponseEntity<?>) invoke(boardExport, "png",
                    new Class<?>[]{int.class, int.class, User.class}, 10, boardId, READER);
            assertEqual(HttpStatus.OK, png.getStatusCode(), "board export follows the page export setting");

            explicit(f.jdbc, 10, 5, "none", true);
            assertTrue(!rowIds(invoke(home, "search", new Class<?>[]{String.class, User.class},
                            "知序", READER), "results").contains(10),
                    "revoked page disappears from search");
            assertTrue(rowIds(invoke(home, "recent", new Class<?>[]{User.class}, READER),
                    "pages").isEmpty(), "revoked page disappears from recent pages");
            assertTrue(rowIds(invoke(home, "favorites", new Class<?>[]{User.class}, READER),
                    "pages").isEmpty(), "revoked page disappears from favorites");
            Map<String, Object> deniedTree = invokeMap(spaces, "pages",
                    new Class<?>[]{String.class, User.class}, "space-private", READER);
            List<Map<String, Object>> deniedPages =
                    (List<Map<String, Object>>) deniedTree.get("pages");
            assertTrue(rowIds(deniedTree, "pages").containsAll(List.of(10, 11, 12)),
                    "complete directory keeps the denied subtree");
            assertTrue(deniedPages.stream().filter(row ->
                            List.of(10, 11, 12).contains(((Number) row.get("id")).intValue()))
                    .allMatch(row -> "none".equals(row.get("effectiveRole"))
                            && Boolean.FALSE.equals(row.get("canRead"))),
                    "denied directory nodes expose effectiveRole=none and canRead=false");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> boards.detail(boardId, READER), "board detail is denied after page revocation");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> invoke(boardExport, "png", new Class<?>[]{int.class, int.class, User.class},
                            10, boardId, READER), "board export is denied after page revocation");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> invoke(files, "download", new Class<?>[]{String.class, boolean.class, User.class},
                            FILE_A, false, READER), "inline attachment is denied after page revocation");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pages.exportTree(1, 10, READER), "subtree export is denied at the root");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.pages.delete(10, READER), "revoked reader cannot move a page to trash");

            clearPermissions(f.jdbc);
            explicit(f.jdbc, 10, 5, "none", false);
            explicit(f.jdbc, 11, 5, "read", false);
            Map<String, Object> tree = invokeMap(spaces, "pages",
                    new Class<?>[]{String.class, User.class}, "space-private", READER);
            Map<String, Object> child = ((List<Map<String, Object>>) tree.get("pages")).stream()
                    .filter(row -> ((Number) row.get("id")).intValue() == 11)
                    .findFirst().orElseThrow();
            assertEqual(10, ((Number) child.get("parentId")).intValue(),
                    "complete directory keeps the child's real denied parent id");
            assertEqual("read", child.get("effectiveRole"),
                    "an explicit child grant remains independently readable");
            assertEqual(true, child.get("canRead"),
                    "canRead follows the child's effective role");
            Map<String, Object> search = invokeMap(home, "search",
                    new Class<?>[]{String.class, User.class}, "子页", READER);
            List<Map<String, Object>> results = (List<Map<String, Object>>) search.get("results");
            assertTrue(results.stream().anyMatch(row -> ((Number) row.get("id")).intValue() == 11),
                    "a separately readable child remains searchable");
            assertTrue(results.stream().noneMatch(row -> String.valueOf(row).contains(TITLE)),
                    "search result does not reveal the denied parent title");

            clearPermissions(f.jdbc);
            explicit(f.jdbc, 11, 5, "read", false);
            f.pages.delete(11, EDITOR);
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permissions WHERE page_id=11 AND user_id=5", Integer.class),
                    "soft delete keeps explicit page permissions");
            f.pages.restore(11, EDITOR);
            assertEqual(1, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permissions WHERE page_id=11 AND user_id=5", Integer.class),
                    "restore keeps explicit page permissions");
            f.permissions.recordOperation(11, 2, "download", "copy",
                    null, "子页", null, null, Map.of());
            f.pages.delete(11, EDITOR);
            f.pages.purge(11, EDITOR);
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permissions WHERE page_id IN (11,12)", Integer.class),
                    "purge cascades page permissions");
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_operation_logs WHERE page_id=11", Integer.class),
                    "purge cascades operation logs");

            explicit(f.jdbc, 10, 5, "read", true);
            invoke(spaces, "removeMember", new Class<?>[]{String.class, int.class, User.class},
                    "space-private", 5, SPACE_ADMIN);
            assertEqual(0, f.jdbc.queryForObject(
                    "SELECT COUNT(*) FROM page_permissions WHERE user_id=5", Integer.class),
                    "removing a space member removes that user's page ACL rows");
            assertEqual(false, f.access.canRead(10, READER),
                    "removed member cannot rely on an old page grant");
        } finally {
            Files.deleteIfExists(directory.resolve(FILE_A));
            Files.deleteIfExists(directory);
            f.drop();
        }
    }

    private static void testApiTokenScopeAndSync() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            AuthService auth = new AuthService(f.jdbc);
            String readToken = auth.createApiToken(READER.id(), "只读令牌", null, true);
            String writeToken = auth.createApiToken(READER.id(), "读写令牌", null, false);
            AuthService.TokenAuth readAuth = auth.resolveApiToken(readToken);
            AuthService.TokenAuth writeAuth = auth.resolveApiToken(writeToken);
            assertEqual(true, readAuth.readOnly(), "read token resolves as read-only");
            assertEqual(false, writeAuth.readOnly(), "write token resolves as writable");
            assertEqual(READER.id(), readAuth.user().id(), "token keeps the account identity");

            explicit(f.jdbc, 10, 5, "read", false);
            assertTrue(f.access.canRead(10, readAuth.user()), "read token can read an allowed page");
            assertEqual(false, f.access.canEdit(10, readAuth.user()),
                    "read token cannot amplify the page role into edit");
            explicit(f.jdbc, 10, 5, "none", true);
            assertEqual(false, f.access.canRead(10, readAuth.user()),
                    "read token cannot bypass page ACL");
            assertEqual(false, f.access.canEdit(10, writeAuth.user()),
                    "write token cannot bypass page ACL");

            AuthInterceptor interceptor = new AuthInterceptor(auth);
            Map<String, Object> attributes = new HashMap<>();
            HttpServletRequest get = tokenRequest("GET", "/api/pages/page-parent", readToken, attributes);
            assertTrue(interceptor.preHandle(get, null, new Object()),
                    "read token may issue GET requests");
            assertEqual(AuthInterceptor.TOKEN, AuthInterceptor.authMethod(get),
                    "token authentication is marked as a personal token");
            HttpServletRequest post = tokenRequest("POST", "/api/pages/page-parent",
                    readToken, new HashMap<>());
            expectApi(HttpStatus.FORBIDDEN, null,
                    () -> interceptor.preHandle(post, null, new Object()),
                    "read token cannot issue mutating requests");
        } finally {
            f.drop();
        }
    }

    private static void testPageNotFoundCode() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.pages.ref(999999), "missing page id has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.pages.refByPublicId("no-such-key"), "missing public id has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.pages.refByKey("no-such-key"), "missing key has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.pages.refTrashed(999999), "missing trashed id has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.pages.refTrashedByKey("no-such-key"),
                    "missing trashed key has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.pages.exportTree(1, 20, OWNER),
                    "page from another space has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.accessInfo(999999, OWNER),
                    "access info missing page has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.permissionSettings(999999, OWNER),
                    "permission settings missing page has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.collaborators(999999, null, null, 50, OWNER),
                    "collaborators missing page has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.info(999999, OWNER),
                    "info missing page has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.visits(999999, null, 50, OWNER),
                    "visits missing page has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.operations(999999, "all", null, 50, OWNER),
                    "operations missing page has PAGE_NOT_FOUND");

            f.jdbc.update("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=11");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.pages.ref(11), "soft-deleted page has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.accessInfo(11, OWNER),
                    "soft-deleted access has PAGE_NOT_FOUND");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.permissions.info(11, OWNER),
                    "soft-deleted info has PAGE_NOT_FOUND");
        } finally {
            f.drop();
        }
    }

    private static int presenceCount(Fixture f, int pageId, int userId) {
        Integer count = f.jdbc.queryForObject(
                "SELECT COUNT(*) FROM page_presence WHERE page_id=? AND user_id=?",
                Integer.class, pageId, userId);
        return count == null ? 0 : count;
    }

    private static boolean containsUser(List<Map<String, Object>> readers, int userId) {
        return readers.stream().anyMatch(row -> row.get("id") instanceof Number number
                && number.intValue() == userId);
    }

    private static Set<Integer> rowIds(Object response, String field) {
        return ((List<Map<String, Object>>) ((Map<?, ?>) response).get(field)).stream()
                .map(row -> ((Number) row.get("id")).intValue())
                .collect(Collectors.toSet());
    }

    private static Map<String, Object> invokeMap(Object target, String name, Class<?>[] types,
                                                 Object... args) {
        return (Map<String, Object>) invoke(target, name, types, args);
    }

    private static Object invoke(Object target, String name, Class<?>[] types, Object... args) {
        try {
            Method method = target.getClass().getDeclaredMethod(name, types);
            method.setAccessible(true);
            return method.invoke(target, args);
        } catch (InvocationTargetException ex) {
            Throwable cause = ex.getCause();
            if (cause instanceof RuntimeException runtime) throw runtime;
            if (cause instanceof Error error) throw error;
            throw new AssertionError(cause);
        } catch (ReflectiveOperationException ex) {
            throw new AssertionError("could not invoke " + name, ex);
        }
    }

    private static HttpServletRequest tokenRequest(String method, String uri, String token,
                                                   Map<String, Object> attributes) {
        return (HttpServletRequest) Proxy.newProxyInstance(
                AuthInterceptor.class.getClassLoader(),
                new Class<?>[]{HttpServletRequest.class},
                (proxy, called, args) -> {
                    switch (called.getName()) {
                        case "getMethod":
                            return method;
                        case "getRequestURI":
                            return uri;
                        case "getHeader":
                            return args != null && args.length == 1
                                    && "Authorization".equalsIgnoreCase(String.valueOf(args[0]))
                                    ? "Bearer " + token : null;
                        case "getAttribute":
                            return args == null || args.length != 1 ? null : attributes.get(args[0]);
                        case "setAttribute":
                            if (args != null && args.length == 2) attributes.put(String.valueOf(args[0]), args[1]);
                            return null;
                        default:
                            return defaultValue(called.getReturnType());
                    }
                });
    }

    private static Object defaultValue(Class<?> type) {
        if (!type.isPrimitive()) return null;
        if (type == boolean.class) return false;
        if (type == char.class) return '\0';
        if (type == byte.class) return (byte) 0;
        if (type == short.class) return (short) 0;
        if (type == int.class) return 0;
        if (type == long.class) return 0L;
        if (type == float.class) return 0F;
        if (type == double.class) return 0D;
        return null;
    }

    private static Map<String, Object> transferBody(int newOwnerId, String previousOwnerRole, int expectedOwnerId) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("newOwnerId", newOwnerId);
        body.put("previousOwnerRole", previousOwnerRole);
        body.put("expectedOwnerId", expectedOwnerId);
        return body;
    }

    private static Map<String, Object> settings(String copy, String export, String comment,
                                                String collaborator, String audience) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("copyMinRole", copy);
        body.put("exportMinRole", export);
        body.put("commentMinRole", comment);
        body.put("collaboratorMinRole", collaborator);
        body.put("audienceMinRole", audience);
        return body;
    }

    private static void explicit(JdbcTemplate jdbc, int pageId, int userId, String role, boolean descendants) {
        jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                        " VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)," +
                        "include_descendants=VALUES(include_descendants),updated_by=VALUES(updated_by)",
                pageId, userId, role, descendants ? 1 : 0, 2, 2);
    }

    private static void clearPermissions(JdbcTemplate jdbc) {
        jdbc.update("DELETE FROM page_permissions");
    }

    private static void expectAction(PageAccessService access, int pageId, User user,
                                     PageAccessService.Action action, String code, String message) {
        expectApi(HttpStatus.FORBIDDEN, code, () -> access.requireAction(pageId, user, action), message);
    }

    private static void expectApi(HttpStatus status, String code, Runnable action, String message) {
        checks++;
        try {
            action.run();
        } catch (ApiException ex) {
            if (ex.status() != status || !Objects.equals(code, ex.code())) {
                throw new AssertionError(message + ": expected " + status + "/" + code + " but was "
                        + ex.status() + "/" + ex.code() + " (" + ex.getMessage() + ")");
            }
            return;
        } catch (RuntimeException ex) {
            throw new AssertionError(message + ": unexpected exception " + ex, ex);
        }
        throw new AssertionError(message + ": request was not rejected");
    }

    private static <T> T tx(Fixture f, java.util.function.Supplier<T> action) {
        return f.transactions.execute(status -> action.get());
    }

    private static void tx(Fixture f, Runnable action) {
        f.transactions.executeWithoutResult(status -> action.run());
    }

    private static void assertRole(PageAccessService.Resolution resolution, PageRole role,
                                   PagePermissionResolver.Source source, Integer inheritedFrom,
                                   String message) {
        checks++;
        if (resolution.role() != role || resolution.source() != source
                || !Objects.equals(inheritedFrom, resolution.inheritedFromPageId())) {
            throw new AssertionError(message + ": expected <" + role + "/" + source + "/" + inheritedFrom
                    + "> but was <" + resolution.role() + "/" + resolution.source() + "/"
                    + resolution.inheritedFromPageId() + ">");
        }
    }

    private static void assertTrue(boolean condition, String message) {
        checks++;
        if (!condition) throw new AssertionError(message);
    }

    private static void assertEqual(Object expected, Object actual, String message) {
        checks++;
        if (!Objects.equals(expected, actual))
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
    }

    private static final class Fixture {
        final TestDb db;
        final JdbcTemplate jdbc;
        final SpaceAccess spaceAccess;
        final PageAccessService access;
        final NotificationService notifications;
        final PagePermissionService permissions;
        final TransactionTemplate transactions;
        final PageLiveService live;
        final PagePresenceService presence;
        final PageService pages;
        final PageCollabService collab;
        final PageController pageController;

        private Fixture(TestDb db) {
            this.db = db;
            this.jdbc = db.jdbc;
            this.spaceAccess = new SpaceAccess(jdbc);
            this.access = new PageAccessService(jdbc, spaceAccess);
            NotificationLiveService notificationLive = new NotificationLiveService();
            this.notifications = new NotificationService(jdbc, notificationLive, access);
            this.live = new PageLiveService(jdbc, access);
            this.presence = new PagePresenceService(jdbc, access);
            this.pages = new PageService(jdbc, spaceAccess, notifications, new BoardCleanupService(jdbc),
                    access, live, new PageFileRefService(jdbc));
            this.permissions = new PagePermissionService(jdbc, access, notifications, live,
                    new ObjectMapper(), "Asia/Shanghai");
            this.collab = new PageCollabService(jdbc, pages, live);
            this.pageController = new PageController(jdbc, pages, spaceAccess, presence, live, collab,
                    notifications, access, permissions, new PageFileRefService(jdbc));
            this.transactions = new TransactionTemplate(new DataSourceTransactionManager(db.dataSource));
        }

        static Fixture create() throws Exception {
            TestDb db = TestDb.create();
            if (db == null) return null;
            try {
                try (Connection connection = db.dataSource.getConnection()) {
                    ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
                }
                new PresenceCursorSchemaMigration(db.jdbc).run(null);
                seed(db.jdbc);
                return new Fixture(db);
            } catch (Exception ex) {
                db.drop();
                throw ex;
            }
        }

        void drop() {
            db.drop();
        }
    }

    private static void seed(JdbcTemplate jdbc) {
        jdbc.update("INSERT INTO departments(id,name,active) VALUES(1,'研发部',1)");
        Object[][] users = {
                {1, "sysadmin", "系统管理员", "admin", 1},
                {2, "owner", "所有者", "member", 1},
                {3, "spaceadmin", "空间管理员", "member", 1},
                {4, "editor", "编辑", "member", 1},
                {5, "reader", "读者", "member", 1},
                {6, "outsider", "外部", "member", 1},
                {7, "disabled", "停用", "member", 0},
                {8, "target", "目标成员", "member", 1},
                {9, "visitor", "访客", "member", 1}
        };
        for (Object[] user : users) {
            jdbc.update("INSERT INTO users(id,username,name,password_salt,password_hash,role," +
                            "department,department_id,active) VALUES(?,?,?,?,?,?,?,?,?)",
                    user[0], user[1], user[2], "0".repeat(32), "0".repeat(64),
                    user[3], "研发部", 1, user[4]);
        }
        jdbc.update("INSERT INTO spaces(id,public_id,name,visibility,created_by) VALUES" +
                "(1,'space-private','私有空间','private',2),(2,'space-public','公开空间','public',2)");
        jdbc.update("INSERT INTO space_members(space_id,user_id,role) VALUES" +
                "(1,2,'editor'),(1,3,'admin'),(1,4,'editor'),(1,5,'reader')," +
                "(1,7,'reader'),(1,8,'editor'),(1,9,'reader')");
        jdbc.update("INSERT INTO pages(id,public_id,space_id,parent_id,title,icon,content,plain_text," +
                        "position,created_by,owner_id,updated_by) VALUES" +
                        "(10,'page-parent',1,NULL,?,?,?,?,0,2,2,2)," +
                        "(11,'page-child',1,10,'子页','📄','<p>子页</p>','子页',0,2,2,2)," +
                        "(12,'page-grand',1,11,'孙页','📄','<p>孙页</p>','孙页',0,2,2,2)," +
                        "(20,'page-public',2,NULL,'公开页','📄','<p>公开</p>','公开',0,2,2,2)",
                TITLE, ICON, CONTENT, PLAIN);
        jdbc.update("INSERT INTO files(name,original_name,content_type,size,uploader_id) VALUES" +
                "(?,'原图.png','image/png',100,4),('fedcba9876543210fedcba9876543210.png','二.png','image/png',50,4)",
                FILE_A);
        jdbc.update("INSERT INTO page_file_refs(file_name,page_id,ref_kind) VALUES(?,10,'body')", FILE_A);
        jdbc.update("INSERT INTO comments(id,public_id,page_id,user_id,parent_id,body) VALUES" +
                "(1,'comment-root',10,4,NULL,'根评论')," +
                "(2,'comment-reply',10,4,1,'回复')");
        jdbc.update("INSERT INTO page_likes(page_id,user_id) VALUES(10,4)");
        jdbc.update("INSERT INTO page_visits(user_id,page_id,visited_at,visit_count,first_visited_at) VALUES" +
                "(9,10,CURRENT_TIMESTAMP - INTERVAL 100 DAY,5,CURRENT_TIMESTAMP - INTERVAL 100 DAY)");
        jdbc.update("INSERT INTO page_visit_daily(page_id,user_id,visit_date,visit_count,last_visited_at)" +
                        " VALUES(10,9,?,2,CURRENT_TIMESTAMP)",
                Date.valueOf(LocalDate.now(ZoneId.of("Asia/Shanghai"))));
    }

    private static final class TestDb {
        final String name;
        final String url;
        final DriverManagerDataSource dataSource;
        final JdbcTemplate jdbc;

        private TestDb(String name, String url, DriverManagerDataSource dataSource, JdbcTemplate jdbc) {
            this.name = name;
            this.url = url;
            this.dataSource = dataSource;
            this.jdbc = jdbc;
        }

        static TestDb create() {
            String name = "zhixu_permission_p0_test_" + Long.toHexString(System.nanoTime());
            try {
                try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
                     Statement statement = connection.createStatement()) {
                    statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
                }
                String url = SERVER_URL.replaceFirst("/\\?", "/" + name + "?");
                DriverManagerDataSource dataSource = new DriverManagerDataSource(url, USER, PASSWORD);
                return new TestDb(name, url, dataSource, new JdbcTemplate(dataSource));
            } catch (Exception ex) {
                System.out.println("PagePermissionP0IntegrationTest: database checks skipped (" + ex.getMessage() + ")");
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
