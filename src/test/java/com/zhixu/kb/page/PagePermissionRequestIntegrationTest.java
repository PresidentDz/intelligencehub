package com.zhixu.kb.page;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.board.BoardCleanupService;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.home.HomeController;
import com.zhixu.kb.notification.NotificationLiveService;
import com.zhixu.kb.notification.NotificationService;
import com.zhixu.kb.space.SpaceAccess;
import com.zhixu.kb.space.SpaceController;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitterProbe;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.Supplier;

/** Server-side AC-1 through AC-15 coverage for directory metadata and permission requests. */
public final class PagePermissionRequestIntegrationTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");
    private static final String TITLE = "父页";
    private static final String BODY = "只属于正文的秘密";

    private static final User SYS_ADMIN = new User(1, "sysadmin", "系统管理员", "admin", "研发部", true);
    private static final User OWNER = new User(2, "owner", "所有者", "member", "研发部", true);
    private static final User SPACE_ADMIN = new User(3, "spaceadmin", "空间管理员", "member", "研发部", true);
    private static final User EDITOR = new User(4, "editor", "编辑", "member", "研发部", true);
    private static final User READER = new User(5, "reader", "读者", "member", "研发部", true);
    private static final User OUTSIDER = new User(6, "outsider", "外部", "member", "研发部", true);
    private static final User DISABLED = new User(7, "disabled", "停用", "member", "研发部", false);
    private static final User TARGET = new User(8, "target", "申请人", "member", "研发部", true);
    private static final User REVIEWER = new User(9, "reviewer", "协作者", "member", "研发部", true);
    private static int checks;

    public static void main(String[] args) throws Exception {
        testDirectoryAndContext();
        testSubmissionValidationAndConcurrency();
        testLifecycleApprovalsAndAudit();
        testApprovalEligibilityAndRoleLimits();
        testTransactionRollback();
        testOwnerTransferContextEvents();
        testNotificationVisibilityAndMemberCleanup();
        testSchemaAndMigrationConsistency();
        testLegacyEntryPoints();
        System.out.println("ok PagePermissionRequestIntegrationTest (" + checks + " assertions)");
    }

    private static void testDirectoryAndContext() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            explicit(f.jdbc, 10, 5, "none", true);
            Map<String, Object> tree = invokeMap(f.spaces, "pages",
                    new Class<?>[]{String.class, User.class}, "space-private", READER);
            List<Map<String, Object>> pages = (List<Map<String, Object>>) tree.get("pages");
            assertEqual(List.of(10, 11, 12, 13), ints(pages, "id"),
                    "directory keeps every undeleted page in position/id order");
            Map<String, Object> child = page(pages, 11);
            assertEqual(10, number(child.get("parentId")),
                    "directory returns the real parent id instead of flattening a denied node");
            assertEqual("none", child.get("effectiveRole"), "propagated denial is reported in directory metadata");
            assertEqual(false, child.get("canRead"), "canRead remains false for effectiveRole none");
            assertEqual("read", page(pages, 13).get("effectiveRole"),
                    "unrelated directory node keeps its effective role");

            ApiException hidden = expectApi(HttpStatus.NOT_FOUND, "SPACE_NOT_FOUND",
                    () -> invoke(f.spaces, "pages", new Class<?>[]{String.class, User.class},
                            "space-private", OUTSIDER),
                    "private-space outsider gets unified space-not-found");
            assertTrue(!String.valueOf(hidden.getMessage()).contains(TITLE),
                    "space-not-found error does not echo a page title");
            assertEqual(4, ints((List<Map<String, Object>>) invokeMap(f.spaces, "pages",
                            new Class<?>[]{String.class, User.class}, "space-private", SYS_ADMIN)
                    .get("pages"), "id").size(), "system admin sees the full private directory");
            Map<String, Object> publicTree = invokeMap(f.spaces, "pages",
                    new Class<?>[]{String.class, User.class}, "space-public", OUTSIDER);
            assertEqual(List.of(20), ints((List<Map<String, Object>>) publicTree.get("pages"), "id"),
                    "public-space outsider sees its directory");
            assertEqual("read", ((List<Map<String, Object>>) publicTree.get("pages")).get(0).get("effectiveRole"),
                    "public outsider gets the public reader role");

            Map<String, Object> context = f.requests.context("page-child", READER);
            Map<String, Object> identity = (Map<String, Object>) context.get("page");
            assertEqual("子页", identity.get("title"), "context exposes the whitelisted page identity");
            assertEqual(Map.of("publicId", "space-private", "name", "私有空间"), identity.get("space"),
                    "context exposes only whitelisted space identity");
            assertEqual(Map.of("id", 2, "name", "所有者"), identity.get("owner"),
                    "context exposes the current owner");
            assertTrue(!String.valueOf(context).contains(BODY),
                    "context contains no page body");
            assertTrue(!identity.containsKey("content") && !identity.containsKey("plainText")
                            && !identity.containsKey("commentCount") && !identity.containsKey("visitCount"),
                    "context has no content, comment, or count fields");
            Map<String, Object> request = (Map<String, Object>) context.get("request");
            assertEqual(true, request.get("canSubmit"), "denied active member can submit");
            assertEqual(List.of("read", "edit", "manage"), request.get("requestableRoles"),
                    "requestable roles are strictly above the effective role");
            assertEqual(null, request.get("blockReason"), "normal submit has no block reason");

            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.requests.context("page-child", OUTSIDER),
                    "invisible private-space page context is not enumerated");
            Map<String, Object> publicContext = f.requests.context("page-public", OUTSIDER);
            assertEqual(false, ((Map<?, ?>) publicContext.get("request")).get("canSubmit"),
                    "public outsider cannot apply for membership-bound permissions");
            assertEqual("SPACE_MEMBER_REQUIRED", ((Map<?, ?>) publicContext.get("request")).get("blockReason"),
                    "public outsider sees the stable membership block reason");

            f.jdbc.update("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=13");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_DELETED",
                    () -> f.requests.context("page-extra", READER),
                    "visible-space member can distinguish a deleted page");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.requests.context("page-extra", OUTSIDER),
                    "deleted private page is still hidden from a space outsider");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.requests.context("page-missing", READER),
                    "missing page uses the safe not-found code");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND",
                    () -> f.requests.context("9999999999", READER),
                    "an overflowing numeric page key uses the safe not-found code");
        } finally {
            f.drop();
        }
    }

    private static void testSubmissionValidationAndConcurrency() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            explicit(f.jdbc, 13, TARGET.id(), "none", false);
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> tx(f, () -> f.requests.submit("13", Map.of(), TARGET)),
                    "missing requested role is rejected");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> tx(f, () -> f.requests.submit("13", Map.of("role", "none"), TARGET)),
                    "none is not requestable");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> tx(f, () -> f.requests.submit("13",
                            Map.of("role", "read", "note", "😀".repeat(201)), TARGET)),
                    "notes are limited by Unicode character count");
            assertEqual(0, count(f.jdbc, "page_permission_requests"), "invalid submissions write no request");
            assertEqual(0, count(f.jdbc, "notifications"), "invalid submissions write no notification");
            assertEqual(0, count(f.jdbc, "page_operation_logs"), "invalid submissions write no success log");

            Map<String, Object> submitted = tx(f, () -> f.requests.submit("13",
                    Map.of("role", "edit", "note", "   "), TARGET));
            Map<String, Object> saved = (Map<String, Object>) submitted.get("request");
            assertEqual("pending", saved.get("status"), "valid submission becomes pending");
            assertEqual(1, number(saved.get("version")), "initial submission starts at version one");
            assertEqual(null, saved.get("note"), "blank notes normalize to null");
            expectApi(HttpStatus.CONFLICT, "PERMISSION_REQUEST_PENDING",
                    () -> tx(f, () -> f.requests.submit("page-extra",
                            Map.of("role", "manage"), TARGET)),
                    "a second pending submission is rejected");
            assertEqual(1, count(f.jdbc, "page_permission_requests"),
                    "one current row is kept per page and requester");
            assertEqual(1, countWhere(f.jdbc, "notifications", "type='perm_request'"),
                    "a successful submission writes one owner notification");
            assertEqual(1, countWhere(f.jdbc, "page_operation_logs",
                            "category='permission_change' AND action='permission_request_submit'"),
                    "a successful submission writes one stable audit action");

            explicit(f.jdbc, 12, READER.id(), "none", false);
            CountDownLatch start = new CountDownLatch(1);
            Future<String> first = pool.submit(() -> concurrentSubmit(f, start));
            Future<String> second = pool.submit(() -> concurrentSubmit(f, start));
            start.countDown();
            List<String> outcomes = new ArrayList<>(List.of(first.get(), second.get()));
            assertEqual(1L, outcomes.stream().filter("ok"::equals).count(),
                    "exactly one concurrent submission succeeds");
            assertEqual(1L, outcomes.stream().filter("PERMISSION_REQUEST_PENDING"::equals).count(),
                    "the other concurrent submission receives the pending conflict");
            assertEqual(1, countWhere(f.jdbc, "page_permission_requests",
                            "page_id=12 AND requester_id=5"), "concurrency leaves exactly one request row");
            assertEqual(1, countWhere(f.jdbc, "notifications",
                            "type='perm_request' AND page_id=12"), "concurrency writes one notification");
            assertEqual(1, countWhere(f.jdbc, "page_operation_logs",
                            "page_id=12 AND action='permission_request_submit'"), "concurrency logs one success");

            int concurrentRequestId = f.jdbc.queryForObject(
                    "SELECT id FROM page_permission_requests WHERE page_id=12 AND requester_id=5",
                    Integer.class);
            CountDownLatch approvalStart = new CountDownLatch(1);
            Future<String> approvalOne = pool.submit(() ->
                    concurrentApprove(f, approvalStart, concurrentRequestId));
            Future<String> approvalTwo = pool.submit(() ->
                    concurrentApprove(f, approvalStart, concurrentRequestId));
            approvalStart.countDown();
            List<String> approvalOutcomes = new ArrayList<>(List.of(approvalOne.get(), approvalTwo.get()));
            assertEqual(1L, approvalOutcomes.stream().filter("ok"::equals).count(),
                    "exactly one concurrent approval succeeds");
            assertEqual(1L, approvalOutcomes.stream().filter("PERMISSION_REQUEST_STALE"::equals).count(),
                    "the competing approval sees its version as stale");
            assertEqual(1, countWhere(f.jdbc, "page_permissions",
                            "page_id=12 AND user_id=5 AND role='read' AND include_descendants=0"),
                    "concurrent approval writes one current-page grant");
            assertEqual(1, countWhere(f.jdbc, "notifications",
                            "page_id=12 AND type='perm_granted'"), "concurrent approval sends one result notification");

            explicit(f.jdbc, 11, READER.id(), "none", false);
            tx(f, () -> f.requests.submit("11", Map.of("role", "read"), READER));
            tx(f, () -> f.requests.submit("11", Map.of("role", "edit"), TARGET));
            Map<String, Object> firstPage = f.requests.pending("11", null, null, 1, OWNER);
            assertEqual(true, firstPage.get("hasMore"), "pending listing reports another page");
            assertTrue(firstPage.get("nextCursor") != null, "pending listing returns an opaque cursor");
            Map<String, Object> secondPage = f.requests.pending("11", "pending",
                    String.valueOf(firstPage.get("nextCursor")), 1, OWNER);
            assertEqual(false, secondPage.get("hasMore"), "the cursor reaches the final page");
            assertTrue(!firstPage.get("items").equals(secondPage.get("items")),
                    "cursor pagination advances to a different item");
            PagePermissionRequestController controller = new PagePermissionRequestController(f.requests);
            assertEqual(2, ((List<?>) controller.pending("11", null, null, null, OWNER).get("items")).size(),
                    "an omitted controller limit defaults to fifty");
            assertEqual(1, ((List<?>) controller.pending("11", null, null, "1", OWNER).get("items")).size(),
                    "the controller accepts a valid limit");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> f.requests.pending("11", "", null, 50, OWNER),
                    "an explicitly empty status is not treated as an omitted status");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.pending("11", "approved", null, null, OWNER),
                    "the controller rejects an unsupported status with the stable code");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.pending("11", null, null, "0", OWNER),
                    "zero is rejected as an invalid limit");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.pending("11", null, null, "-1", OWNER),
                    "negative values are rejected as invalid limits");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.pending("11", null, null, "101", OWNER),
                    "the controller enforces the maximum limit");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.pending("11", null, null, "abc", OWNER),
                    "a non-numeric limit returns VALIDATION_ERROR instead of a binding error");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.pending("11", null, null, "999999999999", OWNER),
                    "an overflowing limit returns VALIDATION_ERROR");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.approve("11", "abc", Map.of("version", 1, "role", "read"), OWNER),
                    "a non-numeric request id returns VALIDATION_ERROR");
            expectApi(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR",
                    () -> controller.reject("11", "999999999999", Map.of("version", 1), OWNER),
                    "an overflowing request id returns VALIDATION_ERROR");
        } finally {
            pool.shutdownNow();
            f.drop();
        }
    }

    private static String concurrentSubmit(Fixture f, CountDownLatch start) throws Exception {
        start.await();
        try {
            tx(f, () -> f.requests.submit("12", Map.of("role", "edit"), READER));
            return "ok";
        } catch (ApiException ex) {
            return ex.code();
        }
    }

    private static String concurrentApprove(Fixture f, CountDownLatch start, int requestId) throws Exception {
        start.await();
        try {
            tx(f, () -> f.requests.approve("12", requestId,
                    Map.of("version", 1, "role", "read"), OWNER));
            return "ok";
        } catch (ApiException ex) {
            return ex.code();
        }
    }

    private static void testLifecycleApprovalsAndAudit() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            explicit(f.jdbc, 10, TARGET.id(), "none", true);
            explicit(f.jdbc, 11, TARGET.id(), "none", false);
            setCollaboratorMinimum(f.jdbc, 10, "edit");
            Map<String, Object> submitted = tx(f, () -> f.requests.submit("10",
                    Map.of("role", "edit", "note", "申请自由文本"), TARGET));
            int requestId = number(((Map<?, ?>) submitted.get("request")).get("id"));
            Map<String, Object> beforeReject = f.jdbc.queryForMap(
                    "SELECT role,include_descendants FROM page_permissions WHERE page_id=10 AND user_id=8");
            Map<String, Object> rejected = tx(f, () -> f.requests.reject("10", requestId,
                    Map.of("version", 1, "note", "拒绝自由文本"), OWNER));
            Map<String, Object> rejectedRequest = (Map<String, Object>) rejected.get("request");
            assertEqual("rejected", rejectedRequest.get("status"), "reject closes the pending request");
            assertEqual(2, number(rejectedRequest.get("version")), "reject advances the request version");
            assertEqual("拒绝自由文本", rejectedRequest.get("reviewNote"),
                    "the requester can read the optional review note");
            assertEqual(beforeReject, f.jdbc.queryForMap(
                            "SELECT role,include_descendants FROM page_permissions WHERE page_id=10 AND user_id=8"),
                    "reject never modifies page permissions");

            Map<String, Object> rejectedContext = f.requests.context("page-parent", TARGET);
            Map<?, ?> rejectedState = (Map<?, ?>) rejectedContext.get("request");
            assertEqual(true, rejectedState.get("canSubmit"), "a rejected request can be resubmitted");
            assertEqual("rejected", ((Map<?, ?>) rejectedState.get("latest")).get("status"),
                    "context exposes the requester's latest rejected state");
            expectApi(HttpStatus.CONFLICT, "PERMISSION_REQUEST_STALE",
                    () -> tx(f, () -> f.requests.approve("10", requestId,
                            Map.of("version", 1, "role", "read"), OWNER)),
                    "an old approval version is stale after rejection");

            Map<String, Object> resubmitted = tx(f, () -> f.requests.submit("page-parent",
                    Map.of("role", "read", "note", "重新申请文本"), TARGET));
            Map<String, Object> pending = (Map<String, Object>) resubmitted.get("request");
            assertEqual(3, number(pending.get("version")), "resubmission increments the version");
            expectApi(HttpStatus.CONFLICT, "PERMISSION_REQUEST_STALE",
                    () -> tx(f, () -> f.requests.approve("10", requestId,
                            Map.of("version", 2, "role", "read"), OWNER)),
                    "a pre-resubmission version cannot approve the newer request");

            Map<String, Object> approved = tx(f, () -> f.requests.approve("10", requestId,
                    Map.of("version", 3, "role", "read", "note", "批准文本"), OWNER));
            Map<String, Object> approvedRequest = (Map<String, Object>) approved.get("request");
            assertEqual("approved", approvedRequest.get("status"), "approval persists the result");
            assertEqual(4, number(approvedRequest.get("version")), "approval advances the version");
            assertEqual("read", approvedRequest.get("grantedRole"), "approval records the final role");
            assertEqual("read", f.access.resolve(10, TARGET).effectiveRole(),
                    "approval grants the current visible page");
            Map<String, Object> permission = f.jdbc.queryForMap(
                    "SELECT role,include_descendants FROM page_permissions WHERE page_id=10 AND user_id=8");
            assertEqual("read", permission.get("role"), "approval updates the current-page ACL row");
            assertEqual(0, number(permission.get("include_descendants")),
                    "approval converts an existing propagating row to current-page only");
            assertEqual("none", f.access.resolve(11, TARGET).effectiveRole(),
                    "approval does not propagate to a child with its own denial");

            List<Map<String, Object>> logs = f.jdbc.queryForList(
                    "SELECT action,category,target_user_id,before_value,after_value,detail_json" +
                            " FROM page_operation_logs WHERE page_id=10 AND category='permission_change'" +
                            " ORDER BY id");
            assertEqual(List.of("permission_request_submit", "permission_request_reject",
                            "permission_request_resubmit", "permission_request_approve"),
                    logs.stream().map(row -> row.get("action")).toList(),
                    "the full lifecycle uses the four stable permission_change actions");
            assertTrue(logs.stream().allMatch(row -> number(row.get("target_user_id")) == TARGET.id()),
                    "each operation log targets the applicant");
            assertTrue(logs.stream().allMatch(row -> row.get("before_value") != null
                            || "permission_request_submit".equals(row.get("action"))),
                    "non-initial actions record the previous state");
            Map<String, Object> approveLog = logs.get(logs.size() - 1);
            assertTrue(String.valueOf(approveLog.get("after_value")).contains("\"status\":\"approved\"")
                            && String.valueOf(approveLog.get("after_value")).contains("\"version\":4"),
                    "approval log records status and version after values");
            assertTrue(!String.valueOf(logs).contains("申请自由文本")
                            && !String.valueOf(logs).contains("拒绝自由文本")
                            && !String.valueOf(logs).contains("批准文本"),
                    "operation records never copy free-text notes");
        } finally {
            f.drop();
        }
    }

    private static void testApprovalEligibilityAndRoleLimits() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            explicit(f.jdbc, 10, TARGET.id(), "none", false);
            explicit(f.jdbc, 10, REVIEWER.id(), "edit", false);
            explicit(f.jdbc, 12, EDITOR.id(), "none", false);
            setCollaboratorMinimum(f.jdbc, 10, "edit");

            Map<String, Object> submitted = tx(f, () -> f.requests.submit("10",
                    Map.of("role", "manage"), TARGET));
            int requestId = number(((Map<?, ?>) submitted.get("request")).get("id"));
            for (User reviewer : List.of(OWNER, SPACE_ADMIN, SYS_ADMIN)) {
                Map<String, Object> list = f.requests.pending("10", "pending", null, 50, reviewer);
                assertEqual(1, ((List<?>) list.get("items")).size(),
                        "current owner/space admin/system admin can list pending requests");
            }
            Map<String, Object> editList = f.requests.pending("10", "pending", null, 50, REVIEWER);
            Map<String, Object> item = ((List<Map<String, Object>>) editList.get("items")).get(0);
            assertEqual("none", item.get("requesterEffectiveRole"),
                    "pending items expose the requester's current effective role");
            assertEqual("edit", item.get("maxGrantRole"),
                    "maxGrantRole comes from the approver's current ACL role");
            assertEqual(true, item.get("canApprove"), "an eligible edit collaborator can approve a lower grant");

            expectApi(HttpStatus.FORBIDDEN, "ROLE_GRANT_EXCEEDS_ACTOR",
                    () -> tx(f, () -> f.requests.approve("10", requestId,
                            Map.of("version", 1, "role", "manage"), REVIEWER)),
                    "an edit approver cannot grant manage");
            assertEqual("pending", f.jdbc.queryForObject(
                            "SELECT status FROM page_permission_requests WHERE id=?", String.class, requestId),
                    "a denied over-grant leaves the request pending");
            assertEqual(0, countWhere(f.jdbc, "page_operation_logs",
                            "action='permission_request_approve'"), "a denied over-grant writes no success log");

            Map<String, Object> noChange = tx(f, () -> f.requests.submit("12",
                    Map.of("role", "edit"), EDITOR));
            int noChangeId = number(((Map<?, ?>) noChange.get("request")).get("id"));
            f.jdbc.update("DELETE FROM page_permissions WHERE page_id=12 AND user_id=4");
            expectApi(HttpStatus.CONFLICT, "PERMISSION_ALREADY_EFFECTIVE",
                    () -> tx(f, () -> f.requests.approve("12", noChangeId,
                            Map.of("version", 1, "role", "edit"), OWNER)),
                    "approval refuses a role the applicant already has");

            f.jdbc.update("UPDATE users SET active=0 WHERE id=4");
            Map<String, Object> inactiveList = f.requests.pending("12", null, null, 50, OWNER);
            Map<String, Object> inactiveItem = ((List<Map<String, Object>>) inactiveList.get("items")).get(0);
            assertEqual(false, inactiveItem.get("canApprove"),
                    "an inactive applicant cannot be approved");
            assertEqual(true, inactiveItem.get("canReject"),
                    "an inactive applicant can still have a pending request rejected");
            expectApi(HttpStatus.CONFLICT, "SPACE_MEMBER_CHANGED",
                    () -> tx(f, () -> f.requests.approve("12", noChangeId,
                            Map.of("version", 1, "role", "read"), OWNER)),
                    "approval fails when the requester is no longer an active member");
            Map<String, Object> rejected = tx(f, () -> f.requests.reject("12", noChangeId,
                    Map.of("version", 1), OWNER));
            assertEqual("rejected", ((Map<?, ?>) rejected.get("request")).get("status"),
                    "reject can close a pending request for an inactive applicant");

            explicit(f.jdbc, 10, REVIEWER.id(), "none", false);
            expectApi(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    () -> f.requests.pending("10", null, null, 50, REVIEWER),
                    "lost collaborator eligibility immediately hides the pending list");
            expectApi(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    () -> tx(f, () -> f.requests.reject("10", requestId,
                            Map.of("version", 1), REVIEWER)),
                    "lost collaborator eligibility blocks approval actions too");
        } finally {
            f.drop();
        }
    }

    private static void testTransactionRollback() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            explicit(f.jdbc, 13, TARGET.id(), "none", true);
            Map<String, Object> submitted = tx(f, () -> f.requests.submit("13",
                    Map.of("role", "edit", "note", "备注不写日志"), TARGET));
            int requestId = number(((Map<?, ?>) submitted.get("request")).get("id"));
            int logsBefore = count(f.jdbc, "page_operation_logs");
            int grantNotificationsBefore = countWhere(f.jdbc, "notifications", "type='perm_granted'");
            f.jdbc.execute("CREATE TRIGGER fail_permission_request_notify BEFORE INSERT ON notifications" +
                    " FOR EACH ROW BEGIN IF NEW.type='perm_granted' THEN" +
                    " SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected notification failure'; END IF; END");
            boolean failed = false;
            try {
                tx(f, () -> f.requests.approve("13", requestId,
                        Map.of("version", 1, "role", "read"), OWNER));
            } catch (RuntimeException ex) {
                failed = true;
            }
            assertTrue(failed, "injected failure aborts approval");
            Map<String, Object> request = f.jdbc.queryForMap(
                    "SELECT version,status,granted_role,reviewer_id FROM page_permission_requests WHERE id=?",
                    requestId);
            assertEqual(1, number(request.get("version")), "failed approval rolls the version back");
            assertEqual("pending", request.get("status"), "failed approval restores pending status");
            assertEqual(null, request.get("granted_role"), "failed approval rolls back its result role");
            Map<String, Object> permission = f.jdbc.queryForMap(
                    "SELECT role,include_descendants FROM page_permissions WHERE page_id=13 AND user_id=8");
            assertEqual("none", permission.get("role"), "failed approval rolls back the page grant");
            assertEqual(1, number(permission.get("include_descendants")),
                    "failed approval restores the prior propagation setting");
            assertEqual(logsBefore, count(f.jdbc, "page_operation_logs"),
                    "failed approval rolls back its success log");
            assertEqual(grantNotificationsBefore, countWhere(f.jdbc, "notifications", "type='perm_granted'"),
                    "failed approval rolls back its notification");
            f.jdbc.update("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP WHERE id=13");
            expectApi(HttpStatus.NOT_FOUND, "PAGE_DELETED",
                    () -> tx(f, () -> f.requests.approve("13", requestId,
                            Map.of("version", 1, "role", "read"), OWNER)),
                    "a request cannot approve a page deleted after submission");
            assertEqual("pending", f.jdbc.queryForObject(
                            "SELECT status FROM page_permission_requests WHERE id=?", String.class, requestId),
                    "deleted-page approval leaves the request unchanged");
            f.jdbc.execute("DROP TRIGGER fail_permission_request_notify");
        } finally {
            f.drop();
        }
    }

    private static void testOwnerTransferContextEvents() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            explicit(f.jdbc, 10, READER.id(), "none", false);
            explicit(f.jdbc, 20, REVIEWER.id(), "none", false);
            f.jdbc.update("INSERT INTO space_members(space_id,user_id,role) VALUES" +
                    "(2,?,'reader'),(2,?,'reader')", TARGET.id(), REVIEWER.id());

            SseEmitterProbe privateReader = new SseEmitterProbe(
                    f.notificationLive.subscribe(READER.id()));
            SseEmitterProbe privateOwner = new SseEmitterProbe(
                    f.notificationLive.subscribe(OWNER.id()));
            SseEmitterProbe privateAdmin = new SseEmitterProbe(
                    f.notificationLive.subscribe(SYS_ADMIN.id()));
            SseEmitterProbe privateTarget = new SseEmitterProbe(
                    f.notificationLive.subscribe(TARGET.id()));
            SseEmitterProbe privateOutsider = new SseEmitterProbe(
                    f.notificationLive.subscribe(OUTSIDER.id()));
            SseEmitterProbe privateDisabled = new SseEmitterProbe(
                    f.notificationLive.subscribe(DISABLED.id()));

            expectApi(HttpStatus.CONFLICT, "OWNER_CHANGED",
                    () -> tx(f, () -> f.permissions.transferOwner(10,
                            Map.of("newOwnerId", TARGET.id(), "expectedOwnerId", 999,
                                    "previousOwnerRole", "none"), OWNER)),
                    "stale expectedOwnerId is rejected before any event is scheduled");
            assertEqual(0L, eventCount(privateReader, "permission-context-changed"),
                    "conflicted transfer pushes no context event");

            f.transactions.execute(status -> {
                f.permissions.transferOwner(10, Map.of("newOwnerId", TARGET.id(),
                        "expectedOwnerId", OWNER.id(), "previousOwnerRole", "none"), OWNER);
                assertEqual(0L, eventCount(privateReader, "permission-context-changed"),
                        "context event waits until the owner transfer commits");
                return null;
            });
            for (SseEmitterProbe probe : List.of(privateReader, privateOwner, privateAdmin, privateTarget)) {
                assertEqual(1L, eventCount(probe, "permission-context-changed"),
                        "every active private-space viewer gets exactly one context event");
            }
            assertEqual(0L, eventCount(privateOutsider, "permission-context-changed"),
                    "private-space non-member receives no context event");
            assertEqual(0L, eventCount(privateDisabled, "permission-context-changed"),
                    "inactive member receives no context event");
            Map<?, ?> event = firstEvent(privateReader, "permission-context-changed");
            assertEqual("page-parent", event.get("pageKey"),
                    "event carries the page public id for filtering");
            assertTrue(!String.valueOf(event).contains(TITLE) && !String.valueOf(event).contains(BODY)
                            && !String.valueOf(event).contains(OWNER.name())
                            && !String.valueOf(event).contains(TARGET.name()),
                    "event payload contains no page title, body or owner metadata");
            Map<String, Object> context = f.requests.context("page-parent", READER);
            assertEqual(Map.of("id", TARGET.id(), "name", TARGET.name()),
                    ((Map<?, ?>) context.get("page")).get("owner"),
                    "no-access context resolves the new owner after commit");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.live.subscribe(10, READER.id(), "after-transfer"),
                    "page live stream stays forbidden for effectiveRole none");

            int deliveredBeforeRollback = privateReader.events().size();
            f.transactions.executeWithoutResult(status -> {
                f.permissions.transferOwner(10, Map.of("newOwnerId", OWNER.id(),
                        "expectedOwnerId", TARGET.id(), "previousOwnerRole", "read"), TARGET);
                status.setRollbackOnly();
            });
            assertEqual(deliveredBeforeRollback, privateReader.events().size(),
                    "rolled-back owner transfer pushes no context event");
            assertEqual(TARGET.id(), f.jdbc.queryForObject(
                            "SELECT owner_id FROM pages WHERE id=10", Integer.class),
                    "rolled-back transfer keeps the committed owner");

            f.jdbc.execute("CREATE TRIGGER fail_owner_transfer_log BEFORE INSERT ON page_operation_logs" +
                    " FOR EACH ROW BEGIN IF NEW.action='transfer_owner' THEN" +
                    " SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected owner transfer failure'; END IF; END");
            boolean failed = false;
            try {
                tx(f, () -> f.permissions.transferOwner(10, Map.of("newOwnerId", OWNER.id(),
                        "expectedOwnerId", TARGET.id(), "previousOwnerRole", "read"), TARGET));
            } catch (RuntimeException ex) {
                failed = true;
            }
            f.jdbc.execute("DROP TRIGGER IF EXISTS fail_owner_transfer_log");
            assertTrue(failed, "injected failure aborts the owner transfer transaction");
            assertEqual(deliveredBeforeRollback, privateReader.events().size(),
                    "failed owner transfer pushes no context event");
            assertEqual(TARGET.id(), f.jdbc.queryForObject(
                            "SELECT owner_id FROM pages WHERE id=10", Integer.class),
                    "failed transfer rolls the owner back");

            SseEmitterProbe publicOutsider = new SseEmitterProbe(
                    f.notificationLive.subscribe(OUTSIDER.id()));
            SseEmitterProbe publicReader = new SseEmitterProbe(
                    f.notificationLive.subscribe(READER.id()));
            SseEmitterProbe publicAdmin = new SseEmitterProbe(
                    f.notificationLive.subscribe(SYS_ADMIN.id()));
            SseEmitterProbe publicDisabled = new SseEmitterProbe(
                    f.notificationLive.subscribe(DISABLED.id()));
            SseEmitterProbe publicReviewer = new SseEmitterProbe(
                    f.notificationLive.subscribe(REVIEWER.id()));
            tx(f, () -> f.permissions.transferOwner(20, Map.of("newOwnerId", TARGET.id(),
                    "expectedOwnerId", OWNER.id(), "previousOwnerRole", "read"), SYS_ADMIN));
            for (SseEmitterProbe probe : List.of(publicOutsider, publicReader, publicAdmin, publicReviewer)) {
                assertEqual(1L, eventCount(probe, "permission-context-changed"),
                        "every active signed-in user gets a public-space context event");
            }
            assertEqual(0L, eventCount(publicDisabled, "permission-context-changed"),
                    "inactive user receives no public-space context event");
            Map<String, Object> publicContext = f.requests.context("page-public", OUTSIDER);
            assertEqual(TARGET.name(),
                    ((Map<?, ?>) ((Map<?, ?>) publicContext.get("page")).get("owner")).get("name"),
                    "public-space non-member context shows the new owner");
            Map<String, Object> publicNoAccess = f.requests.context("page-public", REVIEWER);
            assertEqual(false, publicNoAccess.get("canRead"),
                    "public-space member with explicit denial remains unreadable");
            assertEqual(TARGET.name(),
                    ((Map<?, ?>) ((Map<?, ?>) publicNoAccess.get("page")).get("owner")).get("name"),
                    "public-space no-access context shows the new owner");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.live.subscribe(20, REVIEWER.id(), "public-none"),
                    "public page live stream remains forbidden for explicit denial");
        } finally {
            f.drop();
        }
    }

    private static long eventCount(SseEmitterProbe probe, String type) {
        return probe.events().stream()
                .filter(event -> event instanceof Map<?, ?> map && type.equals(map.get("type")))
                .count();
    }

    private static Map<?, ?> firstEvent(SseEmitterProbe probe, String type) {
        return probe.events().stream()
                .filter(event -> event instanceof Map<?, ?> map && type.equals(map.get("type")))
                .map(event -> (Map<?, ?>) event)
                .findFirst()
                .orElseThrow();
    }

    private static void testNotificationVisibilityAndMemberCleanup() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            explicit(f.jdbc, 13, TARGET.id(), "none", false);
            explicit(f.jdbc, 12, TARGET.id(), "none", false);
            setCollaboratorMinimum(f.jdbc, 13, "edit");
            explicit(f.jdbc, 13, REVIEWER.id(), "edit", false);
            Map<String, Object> submitted = tx(f, () -> f.requests.submit("13",
                    Map.of("role", "edit", "note", "绝密申请备注"), TARGET));
            int requestId = number(((Map<?, ?>) submitted.get("request")).get("id"));

            Map<String, Object> ownerInbox = f.notifications.list(OWNER.id());
            List<Map<String, Object>> ownerItems =
                    (List<Map<String, Object>>) ownerInbox.get("notifications");
            assertEqual(1L, ownerItems.stream().filter(row -> "perm_request".equals(row.get("type"))).count(),
                    "submission notifies the current owner once");
            assertEqual(1, number(ownerInbox.get("unread")), "the lifecycle notification contributes to unread count");
            assertTrue(!String.valueOf(ownerItems).contains("绝密申请备注")
                            && !String.valueOf(ownerItems).contains(BODY),
                    "the request inbox excerpt contains neither note nor page body");
            assertTrue(((List<?>) f.notifications.list(TARGET.id()).get("notifications")).isEmpty(),
                    "the applicant does not receive their own request notification");

            f.jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt)" +
                    " VALUES(?,'perm_request',?,13,0,'通用摘要')", REVIEWER.id(), TARGET.id());
            assertEqual(1, ((List<?>) f.notifications.list(REVIEWER.id()).get("notifications")).size(),
                    "a currently eligible collaborator can see the request notification");
            explicit(f.jdbc, 13, REVIEWER.id(), "none", false);
            assertEqual(0, ((List<?>) f.notifications.list(REVIEWER.id()).get("notifications")).size(),
                    "losing approval eligibility hides that request notification");

            Map<String, Object> rejected = tx(f, () -> f.requests.reject("13", requestId,
                    Map.of("version", 1, "note", "绝密拒绝备注"), OWNER));
            assertEqual("rejected", ((Map<?, ?>) rejected.get("request")).get("status"),
                    "owner rejects the request");
            assertEqual(0L, ((List<?>) f.notifications.list(OWNER.id()).get("notifications")).stream()
                            .filter(row -> ((Map<?, ?>) row).get("type").equals("perm_request")).count(),
                    "a handled request notification disappears from the owner inbox");
            assertEqual(0, number(f.notifications.list(OWNER.id()).get("unread")),
                    "a hidden handled request no longer contributes to unread count");
            List<Map<String, Object>> rejectedInbox =
                    (List<Map<String, Object>>) f.notifications.list(TARGET.id()).get("notifications");
            assertTrue(rejectedInbox.stream().anyMatch(row -> "perm_rejected".equals(row.get("type"))),
                    "the no-read applicant can see the rejection notification");
            assertEqual(1, number(f.notifications.list(TARGET.id()).get("unread")),
                    "the visible rejection notification is counted as unread");
            assertTrue(!String.valueOf(rejectedInbox).contains("绝密拒绝备注"),
                    "rejection notification does not copy the review note");

            Map<String, Object> resubmitted = tx(f, () -> f.requests.submit("13",
                    Map.of("role", "read"), TARGET));
            int currentVersion = number(((Map<?, ?>) resubmitted.get("request")).get("version"));
            assertEqual(1L, ((List<?>) f.notifications.list(OWNER.id()).get("notifications")).stream()
                            .filter(row -> ((Map<?, ?>) row).get("type").equals("perm_request")).count(),
                    "resubmission leaves only the latest owner request notification visible");
            tx(f, () -> f.requests.approve("13", requestId,
                    Map.of("version", currentVersion, "role", "read"), OWNER));
            Map<String, Object> activeGrantContext = f.requests.context("13", TARGET);
            assertEqual("APPROVED_ROLE_ACTIVE",
                    ((Map<?, ?>) activeGrantContext.get("request")).get("blockReason"),
                    "an active approved role blocks another request until that role is revoked");
            explicit(f.jdbc, 13, TARGET.id(), "none", false);
            Map<String, Object> revokedContext = f.requests.context("13", TARGET);
            assertEqual(true, ((Map<?, ?>) revokedContext.get("request")).get("canSubmit"),
                    "revoking the granted role allows a later resubmission");
            List<Map<String, Object>> grantedInbox =
                    (List<Map<String, Object>>) f.notifications.list(TARGET.id()).get("notifications");
            assertTrue(grantedInbox.stream().anyMatch(row -> "perm_granted".equals(row.get("type"))),
                    "granted notification remains visible after page read is revoked");
            assertEqual(2, number(f.notifications.list(TARGET.id()).get("unread")),
                    "both visible lifecycle results remain in the unread count without page read");

            f.jdbc.update("INSERT INTO notifications(user_id,type,actor_id,page_id,occurrence,excerpt)" +
                    " VALUES(?,'mention',?,13,0,'正文摘要')", TARGET.id(), OWNER.id());
            assertTrue(((List<Map<String, Object>>) f.notifications.list(TARGET.id()).get("notifications"))
                            .stream().noneMatch(row -> "mention".equals(row.get("type"))),
                    "the lifecycle visibility exception does not apply to mention notifications");

            Map<String, Object> rejectedAgain = tx(f, () -> f.requests.submit("12",
                    Map.of("role", "read"), TARGET));
            int secondRequestId = number(((Map<?, ?>) rejectedAgain.get("request")).get("id"));
            tx(f, () -> f.requests.reject("12", secondRequestId, Map.of("version", 1), OWNER));
            f.pages.delete(12, OWNER);
            assertTrue(((List<Map<String, Object>>) f.notifications.list(TARGET.id()).get("notifications"))
                            .stream().noneMatch(row -> number(row.get("pageId")) == 12),
                    "deleting a page hides every lifecycle notification for it");

            Map<String, Object> pendingAgain = tx(f, () -> f.requests.submit("13",
                    Map.of("role", "edit"), TARGET));
            int cleanupId = number(((Map<?, ?>) pendingAgain.get("request")).get("id"));
            invoke(f.spaces, "removeMember", new Class<?>[]{String.class, int.class, User.class},
                    "space-private", TARGET.id(), SPACE_ADMIN);
            assertEqual(0, countWhere(f.jdbc, "page_permission_requests",
                            "id=" + cleanupId + " AND status='pending'"),
                    "member removal deletes that user's pending request in the same operation");
            assertEqual(0L, ((List<?>) f.notifications.list(OWNER.id()).get("notifications")).stream()
                            .filter(row -> "perm_request".equals(((Map<?, ?>) row).get("type"))).count(),
                    "removing the requester hides its stale owner notification");
            assertEqual(0, ((List<?>) f.notifications.list(TARGET.id()).get("notifications")).size(),
                    "losing private-space visibility hides all lifecycle notifications");
            assertEqual(0, number(f.notifications.list(TARGET.id()).get("unread")),
                    "losing space visibility also clears those notifications from unread count");
        } finally {
            f.drop();
        }
    }

    private static void testSchemaAndMigrationConsistency() throws Exception {
        TestDb db = TestDb.create();
        if (db == null) return;
        try {
            try (Connection connection = db.dataSource.getConnection()) {
                ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
            }
            seed(db.jdbc);
            List<Map<String, Object>> schemaColumns = columns(db.jdbc, "page_permission_requests");
            List<Map<String, Object>> schemaIndexes = indexes(db.jdbc, "page_permission_requests");
            List<Map<String, Object>> schemaConstraints = constraints(db.jdbc, "page_permission_requests");
            List<Map<String, Object>> schemaForeignKeys = foreignKeys(db.jdbc, "page_permission_requests");
            db.jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                    " VALUES(10,8,'none',1,2,2)");
            int permissionsBefore = count(db.jdbc, "page_permissions");
            db.jdbc.execute("DROP TABLE page_permission_requests");

            PagePermissionSchemaMigration migration =
                    new PagePermissionSchemaMigration(db.jdbc, new PageFileRefService(db.jdbc));
            migration.run(null);
            migration.run(null);
            assertEqual(schemaColumns, columns(db.jdbc, "page_permission_requests"),
                    "migration columns match schema.sql");
            assertEqual(schemaIndexes, indexes(db.jdbc, "page_permission_requests"),
                    "migration indexes match schema.sql");
            assertEqual(schemaConstraints, constraints(db.jdbc, "page_permission_requests"),
                    "migration constraints match schema.sql");
            assertEqual(schemaForeignKeys, foreignKeys(db.jdbc, "page_permission_requests"),
                    "migration foreign-key actions match schema.sql");
            assertEqual(0, count(db.jdbc, "page_permission_requests"),
                    "migration does not pre-populate requests");
            assertEqual(permissionsBefore, count(db.jdbc, "page_permissions"),
                    "migration leaves existing page permission rows unchanged");

            db.jdbc.update("INSERT INTO page_permission_requests(page_id,requester_id,status,requested_role,submitted_at)" +
                    " VALUES(10,8,'pending','read',CURRENT_TIMESTAMP)");
            migration.run(null);
            assertEqual(1, count(db.jdbc, "page_permission_requests"),
                    "a repeated migration preserves an existing request");
            expectDataFailure(() -> db.jdbc.update(
                    "INSERT INTO page_permission_requests(page_id,requester_id,status,requested_role,submitted_at)" +
                            " VALUES(10,8,'pending','read',CURRENT_TIMESTAMP)"),
                    "the unique page/requester key rejects a second row");
            expectDataFailure(() -> db.jdbc.update(
                    "INSERT INTO page_permission_requests(page_id,requester_id,status,requested_role,submitted_at)" +
                            " VALUES(12,8,'bogus','read',CURRENT_TIMESTAMP)"),
                    "the status CHECK rejects unknown values");
            expectDataFailure(() -> db.jdbc.update(
                    "INSERT INTO page_permission_requests(page_id,requester_id,status,requested_role," +
                            "reviewer_id,submitted_at) VALUES(12,9,'pending','read',2,CURRENT_TIMESTAMP)"),
                    "the state constraint rejects inconsistent pending metadata");
        } finally {
            db.drop();
        }
    }

    private static void testLegacyEntryPoints() throws Exception {
        Fixture f = Fixture.create();
        if (f == null) return;
        try {
            explicit(f.jdbc, 10, READER.id(), "none", true);
            f.jdbc.update("INSERT INTO favorites(user_id,page_id) VALUES(5,11)");
            f.jdbc.update("INSERT INTO page_visits(user_id,page_id) VALUES(5,11)");
            HomeController home = new HomeController(f.jdbc, f.access);
            assertTrue(ints((List<Map<String, Object>>) invokeMap(home, "search",
                            new Class<?>[]{String.class, User.class}, "子页", READER).get("results"), "id")
                            .isEmpty(), "search still excludes a directory-visible denied page");
            assertTrue(((List<?>) invokeMap(home, "recent", new Class<?>[]{User.class}, READER)
                            .get("pages")).isEmpty(), "recent pages still exclude denied pages");
            assertTrue(((List<?>) invokeMap(home, "favorites", new Class<?>[]{User.class}, READER)
                            .get("pages")).isEmpty(), "favorites still exclude denied pages");
            expectApi(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS",
                    () -> f.access.requireRead(11, READER),
                    "ordinary page access still rejects effectiveRole none");
            Map<String, Object> directory = invokeMap(f.spaces, "pages",
                    new Class<?>[]{String.class, User.class}, "space-private", READER);
            assertEqual(4, ((List<?>) directory.get("pages")).size(),
                    "the same denied nodes remain available only through the complete directory");
        } finally {
            f.drop();
        }
    }

    private static final class Fixture {
        final TestDb db;
        final JdbcTemplate jdbc;
        final SpaceAccess spaceAccess;
        final PageAccessService access;
        final NotificationLiveService notificationLive;
        final NotificationService notifications;
        final PageLiveService live;
        final PagePermissionService permissions;
        final PageService pages;
        final PagePermissionRequestService requests;
        final SpaceController spaces;
        final TransactionTemplate transactions;

        private Fixture(TestDb db) {
            this.db = db;
            this.jdbc = db.jdbc;
            this.spaceAccess = new SpaceAccess(jdbc);
            this.access = new PageAccessService(jdbc, spaceAccess);
            this.notificationLive = new NotificationLiveService();
            this.notifications = new NotificationService(jdbc, notificationLive, access);
            this.live = new PageLiveService(jdbc, access);
            this.permissions = new PagePermissionService(jdbc, access, notifications, live,
                    new ObjectMapper(), "Asia/Shanghai");
            this.pages = new PageService(jdbc, spaceAccess, notifications, new BoardCleanupService(jdbc),
                    access, live, new PageFileRefService(jdbc));
            ObjectMapper objectMapper = new ObjectMapper();
            this.requests = new PagePermissionRequestService(jdbc, pages, spaceAccess, access,
                    notifications, permissions, live, objectMapper);
            this.spaces = new SpaceController(jdbc, spaceAccess, new BoardCleanupService(jdbc), access, live);
            this.transactions = new TransactionTemplate(new DataSourceTransactionManager(db.dataSource));
        }

        static Fixture create() throws Exception {
            TestDb db = TestDb.create();
            if (db == null) return null;
            try {
                try (Connection connection = db.dataSource.getConnection()) {
                    ScriptUtils.executeSqlScript(connection, new ClassPathResource("schema.sql"));
                }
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
                {8, "target", "申请人", "member", 1},
                {9, "reviewer", "协作者", "member", 1}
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
                "(1,2,'admin'),(1,3,'admin'),(1,4,'editor'),(1,5,'reader')," +
                "(1,7,'reader'),(1,8,'reader'),(1,9,'editor')");
        jdbc.update("INSERT INTO pages(id,public_id,space_id,parent_id,title,icon,content,plain_text," +
                        "position,created_by,owner_id,updated_by) VALUES" +
                        "(10,'page-parent',1,NULL,?,?,?,?,0,2,2,2)," +
                        "(11,'page-child',1,10,'子页','📄','<p>子页</p>','子页',0,2,2,2)," +
                        "(12,'page-grand',1,11,'孙页','📄','<p>孙页</p>','孙页',0,2,2,2)," +
                        "(13,'page-extra',1,NULL,'额外页','📄','<p>额外</p>','额外',1,2,2,2)," +
                        "(20,'page-public',2,NULL,'公开页','📄','<p>公开</p>','公开',0,2,2,2)",
                TITLE, "📘", "<p>" + BODY + "</p>", BODY);
    }

    private static void explicit(JdbcTemplate jdbc, int pageId, int userId, String role, boolean descendants) {
        jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                        " VALUES(?,?,?,?,2,2) ON DUPLICATE KEY UPDATE role=VALUES(role)," +
                        "include_descendants=VALUES(include_descendants),updated_by=VALUES(updated_by)",
                pageId, userId, role, descendants ? 1 : 0);
    }

    private static void setCollaboratorMinimum(JdbcTemplate jdbc, int pageId, String role) {
        jdbc.update("INSERT INTO page_permission_settings(page_id,collaborator_min_role,updated_by)" +
                        " VALUES(?,?,2) ON DUPLICATE KEY UPDATE collaborator_min_role=VALUES(collaborator_min_role)," +
                        "updated_by=VALUES(updated_by)",
                pageId, role);
    }

    private static <T> T tx(Fixture fixture, Supplier<T> action) {
        return fixture.transactions.execute(status -> action.get());
    }

    private static List<Integer> ints(List<Map<String, Object>> rows, String key) {
        return rows.stream().map(row -> number(row.get(key))).toList();
    }

    private static Map<String, Object> page(List<Map<String, Object>> pages, int id) {
        return pages.stream().filter(row -> number(row.get("id")) == id).findFirst().orElseThrow();
    }

    private static int number(Object value) {
        return ((Number) value).intValue();
    }

    private static int count(JdbcTemplate jdbc, String table) {
        return countWhere(jdbc, table, "1=1");
    }

    private static int countWhere(JdbcTemplate jdbc, String table, String predicate) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE " + predicate, Integer.class);
        return count == null ? 0 : count;
    }

    private static List<Map<String, Object>> columns(JdbcTemplate jdbc, String table) {
        return jdbc.queryForList(
                "SELECT COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE,COLUMN_DEFAULT,EXTRA" +
                        " FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?" +
                        " ORDER BY ORDINAL_POSITION", table);
    }

    private static List<Map<String, Object>> indexes(JdbcTemplate jdbc, String table) {
        return jdbc.queryForList(
                "SELECT INDEX_NAME,SEQ_IN_INDEX,COLUMN_NAME,NON_UNIQUE" +
                        " FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?" +
                        " ORDER BY INDEX_NAME,SEQ_IN_INDEX", table);
    }

    private static List<Map<String, Object>> constraints(JdbcTemplate jdbc, String table) {
        return jdbc.queryForList(
                "SELECT CONSTRAINT_NAME,CONSTRAINT_TYPE FROM information_schema.TABLE_CONSTRAINTS" +
                        " WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME=?" +
                        " ORDER BY CONSTRAINT_NAME,CONSTRAINT_TYPE", table);
    }

    private static List<Map<String, Object>> foreignKeys(JdbcTemplate jdbc, String table) {
        return jdbc.queryForList(
                "SELECT CONSTRAINT_NAME,UPDATE_RULE,DELETE_RULE FROM information_schema.REFERENTIAL_CONSTRAINTS" +
                        " WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY CONSTRAINT_NAME", table);
    }

    private static void expectDataFailure(Runnable action, String message) {
        checks++;
        try {
            action.run();
        } catch (DataAccessException ex) {
            return;
        }
        throw new AssertionError(message);
    }

    private static ApiException expectApi(HttpStatus status, String code, Runnable action, String message) {
        checks++;
        try {
            action.run();
        } catch (ApiException ex) {
            if (ex.status() != status || !Objects.equals(code, ex.code())) {
                throw new AssertionError(message + ": expected " + status + "/" + code
                        + " but was " + ex.status() + "/" + ex.code());
            }
            return ex;
        }
        throw new AssertionError(message + ": expected an API error");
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

    @SuppressWarnings("unchecked")
    private static Map<String, Object> invokeMap(Object target, String name, Class<?>[] types, Object... args) {
        return (Map<String, Object>) invoke(target, name, types, args);
    }

    private static Object invoke(Object target, String name, Class<?>[] types, Object... args) {
        try {
            Method method = target.getClass().getDeclaredMethod(name, types);
            method.setAccessible(true);
            return method.invoke(target, args);
        } catch (InvocationTargetException ex) {
            if (ex.getCause() instanceof RuntimeException runtime) throw runtime;
            throw new RuntimeException(ex.getCause());
        } catch (ReflectiveOperationException ex) {
            throw new RuntimeException(ex);
        }
    }

    private static final class TestDb {
        final String name;
        final DriverManagerDataSource dataSource;
        final JdbcTemplate jdbc;

        private TestDb(String name, DriverManagerDataSource dataSource, JdbcTemplate jdbc) {
            this.name = name;
            this.dataSource = dataSource;
            this.jdbc = jdbc;
        }

        static TestDb create() {
            String name = "zhixu_permission_request_test_" + Long.toHexString(System.nanoTime());
            try {
                try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
                     Statement statement = connection.createStatement()) {
                    statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
                }
                String url = SERVER_URL.replaceFirst("/\\?", "/" + name + "?");
                DriverManagerDataSource dataSource = new DriverManagerDataSource(url, USER, PASSWORD);
                return new TestDb(name, dataSource, new JdbcTemplate(dataSource));
            } catch (Exception ex) {
                System.out.println("PagePermissionRequestIntegrationTest: database checks skipped ("
                        + ex.getMessage() + ")");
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
            }
        }
    }
}
