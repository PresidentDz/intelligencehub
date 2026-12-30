package com.zhixu.kb.page;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.notification.NotificationService;
import com.zhixu.kb.space.SpaceAccess;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Directory-visible page permission request workflow (PRD page-permission-request §4-§5). */
@Service
public class PagePermissionRequestService {
    private static final List<PageRole> REQUESTABLE_ROLES =
            List.of(PageRole.READ, PageRole.EDIT, PageRole.MANAGE);

    private final JdbcTemplate jdbc;
    private final PageService pages;
    private final SpaceAccess spaces;
    private final PageAccessService access;
    private final NotificationService notifications;
    private final PagePermissionService permissions;
    private final PageLiveService liveEvents;
    private final ObjectMapper json;

    public PagePermissionRequestService(JdbcTemplate jdbc, PageService pages, SpaceAccess spaces,
                                        PageAccessService access, NotificationService notifications,
                                        PagePermissionService permissions, PageLiveService liveEvents,
                                        ObjectMapper json) {
        this.jdbc = jdbc;
        this.pages = pages;
        this.spaces = spaces;
        this.access = access;
        this.notifications = notifications;
        this.permissions = permissions;
        this.liveEvents = liveEvents;
        this.json = json;
    }

    private static void afterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    public Map<String, Object> context(String key, User user) {
        PageRefVisible page = visiblePage(key, user);
        if (page.deleted()) throw pageDeleted();
        User current = freshUser(user.id());
        PageAccessService.Resolution resolution = current == null
                ? access.resolve(page.id(), user)
                : access.resolve(page.id(), current);
        PageRole effective = current == null ? PageRole.NONE : resolution.role();
        Map<String, Object> identity = jdbc.queryForMap(
                "SELECT p.public_id pagePublicId,p.title,p.icon," +
                        "s.public_id spacePublicId,s.name spaceName," +
                        "o.id ownerId,o.name ownerName" +
                        " FROM pages p JOIN spaces s ON s.id=p.space_id" +
                        " JOIN users o ON o.id=COALESCE(p.owner_id,p.created_by) WHERE p.id=?",
                page.id());
        Map<String, Object> space = new LinkedHashMap<>();
        space.put("publicId", identity.get("spacePublicId"));
        space.put("name", identity.get("spaceName"));
        Map<String, Object> owner = new LinkedHashMap<>();
        owner.put("id", identity.get("ownerId"));
        owner.put("name", identity.get("ownerName"));
        Map<String, Object> pageMap = new LinkedHashMap<>();
        pageMap.put("publicId", identity.get("pagePublicId"));
        pageMap.put("title", identity.get("title"));
        pageMap.put("icon", identity.get("icon"));
        pageMap.put("space", space);
        pageMap.put("owner", owner);

        Map<String, Object> latestRow = requestForRequester(page.id(), user.id(), false);
        List<String> requestable = REQUESTABLE_ROLES.stream()
                .filter(role -> role.ordinal() > effective.ordinal())
                .map(PageRole::label)
                .toList();
        boolean activeMember = activeSpaceMember(page.spaceId(), user.id());
        boolean canSubmit;
        String blockReason;
        if (latestRow != null && "pending".equals(latestRow.get("status"))) {
            canSubmit = false;
            blockReason = "PENDING";
        } else if (!activeMember) {
            canSubmit = false;
            blockReason = "SPACE_MEMBER_REQUIRED";
        } else if (latestRow != null && "approved".equals(latestRow.get("status"))
                && effective.ordinal() >= PageRole.fromLabel(String.valueOf(latestRow.get("granted_role"))).ordinal()) {
            canSubmit = false;
            blockReason = "APPROVED_ROLE_ACTIVE";
        } else if (requestable.isEmpty()) {
            canSubmit = false;
            blockReason = "ALREADY_EFFECTIVE";
        } else {
            canSubmit = true;
            blockReason = null;
        }
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("canSubmit", canSubmit);
        request.put("requestableRoles", requestable);
        request.put("blockReason", blockReason);
        request.put("latest", latestRow == null ? null : requestMap(latestRow));

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("page", pageMap);
        result.put("effectiveRole", effective.label());
        result.put("canRead", effective != PageRole.NONE);
        result.put("request", request);
        return result;
    }

    @Transactional
    public Map<String, Object> submit(String key, Map<String, Object> body, User user) {
        PageRefVisible visible = visiblePage(key, user);
        Map<String, Object> page = lockAlivePage(visible.id());
        int spaceId = ((Number) page.get("spaceId")).intValue();
        lockSpaceMembership(spaceId, user.id());
        User requester = lockRequester(user.id());
        if (requester == null || !requester.active() || spaceMemberRole(spaceId, user.id()) == null) {
            throw error(HttpStatus.FORBIDDEN, "SPACE_MEMBER_REQUIRED", "只有空间活跃成员可以提交权限申请");
        }
        PageRole requested = requiredRole(body, "role");
        String note = optionalText(body, "note");
        PageRole effective = access.resolve(visible.id(), requester).role();
        Map<String, Object> existing = requestForRequester(visible.id(), user.id(), true);
        if (existing != null && "pending".equals(existing.get("status"))) {
            throw error(HttpStatus.CONFLICT, "PERMISSION_REQUEST_PENDING", "已有待处理申请");
        }
        if (existing != null && "approved".equals(existing.get("status"))) {
            PageRole granted = PageRole.fromLabel(String.valueOf(existing.get("granted_role")));
            if (granted == null || effective.ordinal() >= granted.ordinal()) {
                throw alreadyEffective();
            }
        }
        if (requested.ordinal() <= effective.ordinal()) throw alreadyEffective();

        String action;
        Map<String, Object> before = existing == null ? null : state(existing);
        long requestId;
        if (existing == null) {
            action = "permission_request_submit";
            try {
                jdbc.update("INSERT INTO page_permission_requests(page_id,requester_id,version,status," +
                                "requested_role,note,submitted_at) VALUES(?,?,1,'pending',?,?,CURRENT_TIMESTAMP)",
                        visible.id(), user.id(), requested.label(), note);
            } catch (DuplicateKeyException ex) {
                throw error(HttpStatus.CONFLICT, "PERMISSION_REQUEST_PENDING", "已有待处理申请");
            }
            requestId = jdbc.queryForObject(
                    "SELECT id FROM page_permission_requests WHERE page_id=? AND requester_id=?",
                    Long.class, visible.id(), user.id());
        } else {
            action = "permission_request_resubmit";
            requestId = ((Number) existing.get("id")).longValue();
            int changed = jdbc.update("UPDATE page_permission_requests SET version=version+1,status='pending'," +
                            "requested_role=?,note=?,reviewer_id=NULL,granted_role=NULL,review_note=NULL," +
                            "submitted_at=CURRENT_TIMESTAMP,reviewed_at=NULL,updated_at=CURRENT_TIMESTAMP" +
                            " WHERE id=? AND version=? AND status IN ('rejected','approved')",
                    requested.label(), note, requestId, ((Number) existing.get("version")).intValue());
            if (changed != 1) throw stale();
        }
        Map<String, Object> after = requestById(visible.id(), (int) requestId);
        recordOperation(visible.id(), user.id(), action, requester, before, state(after));
        int ownerId = ((Number) page.get("ownerId")).intValue();
        notifications.notifyPermissionRequest(visible.id(), ownerId, user);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("request", requestMap(after));
        result.put("canSubmit", false);
        result.put("blockReason", "PENDING");
        return result;
    }

    public Map<String, Object> pending(String key, String status, String cursor, int limit, User user) {
        PageRefVisible page = visiblePage(key, user);
        if (page.deleted()) throw pageDeleted();
        PageAccessService.Resolution actor = requireReviewer(page, user);
        String normalizedStatus = status == null ? null : status.trim();
        if (normalizedStatus != null && !"pending".equals(normalizedStatus)) {
            throw validation("status 只能是 pending");
        }
        if (limit < 1 || limit > 100) throw validation("limit 必须在 1 到 100 之间");
        Cursor decoded = decodeCursor(cursor);

        StringBuilder sql = new StringBuilder(
                "SELECT pr.id,pr.version,pr.status,pr.requested_role,pr.note,pr.submitted_at," +
                        "u.id requesterId,u.username requesterUsername,u.name requesterName,u.active requesterActive" +
                        " FROM page_permission_requests pr JOIN users u ON u.id=pr.requester_id" +
                        " WHERE pr.page_id=? AND pr.status='pending'");
        List<Object> args = new ArrayList<>();
        args.add(page.id());
        if (decoded != null) {
            sql.append(" AND (pr.submitted_at<? OR (pr.submitted_at=? AND pr.id<?))");
            args.add(decoded.submittedAt());
            args.add(decoded.submittedAt());
            args.add(decoded.id());
        }
        sql.append(" ORDER BY pr.submitted_at DESC,pr.id DESC LIMIT ?");
        args.add(limit + 1);
        List<Map<String, Object>> rows = jdbc.queryForList(sql.toString(), args.toArray());
        boolean hasMore = rows.size() > limit;
        if (hasMore) rows = new ArrayList<>(rows.subList(0, limit));

        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            int requesterId = ((Number) row.get("requesterId")).intValue();
            boolean member = ((Number) row.get("requesterActive")).intValue() == 1
                    && activeSpaceMember(page.spaceId(), requesterId);
            PageRole requesterRole = member
                    ? access.resolve(page.id(), userById(requesterId)).role()
                    : PageRole.NONE;
            boolean canApprove = member && REQUESTABLE_ROLES.stream().anyMatch(role ->
                    role.ordinal() > requesterRole.ordinal() && role.ordinal() <= actor.role().ordinal());
            Map<String, Object> requester = new LinkedHashMap<>();
            requester.put("id", requesterId);
            requester.put("username", row.get("requesterUsername"));
            requester.put("name", row.get("requesterName"));
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", row.get("id"));
            item.put("version", row.get("version"));
            item.put("requester", requester);
            item.put("requesterEffectiveRole", requesterRole.label());
            item.put("requestedRole", row.get("requested_role"));
            item.put("note", row.get("note"));
            item.put("submittedAt", utcTime(row.get("submitted_at")));
            item.put("canApprove", canApprove);
            item.put("canReject", true);
            item.put("maxGrantRole", actor.role().label());
            items.add(item);
        }
        String next = null;
        if (hasMore && !rows.isEmpty()) {
            Map<String, Object> last = rows.get(rows.size() - 1);
            next = encodeCursor(asTimestamp(last.get("submitted_at")),
                    ((Number) last.get("id")).intValue());
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("items", items);
        result.put("nextCursor", next);
        result.put("hasMore", hasMore);
        return result;
    }

    @Transactional
    public Map<String, Object> approve(String key, int requestId, Map<String, Object> body, User user) {
        PageRefVisible visible = visiblePage(key, user);
        Map<String, Object> page = lockAlivePage(visible.id());
        Map<String, Object> request = lockRequest(visible.id(), requestId);
        if (request == null) throw requestNotFound();
        int requesterId = ((Number) request.get("requester_id")).intValue();
        User requester = lockRequester(requesterId);
        PageAccessService.Resolution actor = requireReviewerAfterRequesterLock(page, user);
        lockSpaceMembership(((Number) page.get("spaceId")).intValue(), requesterId);
        requiredVersion(body);
        PageRole finalRole = requiredRole(body, "role");
        String reviewNote = optionalText(body, "note");
        verifyVersionAndPending(request, body);
        if (requester == null || !requester.active()
                || spaceMemberRole(((Number) page.get("spaceId")).intValue(), requesterId) == null) {
            throw error(HttpStatus.CONFLICT, "SPACE_MEMBER_CHANGED", "申请人已不是该空间的活跃成员");
        }
        PageRole effective = access.resolve(visible.id(), requester).role();
        if (effective.ordinal() >= finalRole.ordinal()) throw alreadyEffective();
        if (!actor.role().atLeast(finalRole)) {
            throw error(HttpStatus.FORBIDDEN, "ROLE_GRANT_EXCEEDS_ACTOR", "不能授予高于自身有效角色的权限");
        }

        jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                        " VALUES(?,?,?,0,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)," +
                        "include_descendants=0,updated_by=VALUES(updated_by),updated_at=CURRENT_TIMESTAMP",
                visible.id(), requesterId, finalRole.label(), user.id(), user.id());
        int updated = jdbc.update("UPDATE page_permission_requests SET version=version+1,status='approved'," +
                        "reviewer_id=?,granted_role=?,review_note=?,reviewed_at=CURRENT_TIMESTAMP," +
                        "updated_at=CURRENT_TIMESTAMP WHERE id=? AND page_id=? AND version=? AND status='pending'",
                user.id(), finalRole.label(), reviewNote, requestId, visible.id(),
                ((Number) request.get("version")).intValue());
        if (updated != 1) throw stale();

        Map<String, Object> after = requestById(visible.id(), requestId);
        recordOperation(visible.id(), user.id(), "permission_request_approve",
                requester, state(request), state(after));
        notifications.notifyPermissionResult(visible.id(), requesterId, user, true);
        afterCommit(() -> liveEvents.revokePage(visible.id()));
        return Map.of("request", requestMap(after));
    }

    @Transactional
    public Map<String, Object> reject(String key, int requestId, Map<String, Object> body, User user) {
        PageRefVisible visible = visiblePage(key, user);
        Map<String, Object> page = lockAlivePage(visible.id());
        Map<String, Object> request = lockRequest(visible.id(), requestId);
        if (request == null) throw requestNotFound();
        int requesterId = ((Number) request.get("requester_id")).intValue();
        User requester = lockRequester(requesterId);
        requireReviewerAfterRequesterLock(page, user);
        lockSpaceMembership(((Number) page.get("spaceId")).intValue(), requesterId);
        requiredVersion(body);
        String note = optionalText(body, "note");
        verifyVersionAndPending(request, body);
        int updated = jdbc.update("UPDATE page_permission_requests SET version=version+1,status='rejected'," +
                        "reviewer_id=?,granted_role=NULL,review_note=?,reviewed_at=CURRENT_TIMESTAMP," +
                        "updated_at=CURRENT_TIMESTAMP WHERE id=? AND page_id=? AND version=? AND status='pending'",
                user.id(), note, requestId, visible.id(), ((Number) request.get("version")).intValue());
        if (updated != 1) throw stale();

        Map<String, Object> after = requestById(visible.id(), requestId);
        recordOperation(visible.id(), user.id(), "permission_request_reject",
                requester, state(request), state(after));
        notifications.notifyPermissionResult(visible.id(), requesterId, user, false);
        return Map.of("request", requestMap(after));
    }

    private PageAccessService.Resolution requireReviewer(PageRefVisible page, User user) {
        return requireReviewer(page.id(), page.spaceId(), user);
    }

    private PageAccessService.Resolution requireReviewerAfterRequesterLock(Map<String, Object> page, User user) {
        return requireReviewer(((Number) page.get("id")).intValue(),
                ((Number) page.get("spaceId")).intValue(), user);
    }

    private PageAccessService.Resolution requireReviewer(int pageId, int spaceId, User user) {
        lockSpaceMembership(spaceId, user.id());
        User actorUser = userById(user.id());
        PageAccessService.Resolution resolution = actorUser == null || !actorUser.active()
                ? access.resolve(pageId, user)
                : access.resolve(pageId, actorUser);
        PageRole minimum = access.settings(pageId).settings().collaboratorMinRole();
        if (!resolution.role().atLeast(minimum)) {
            throw error(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    "当前用户不能查看或处置页面权限申请");
        }
        return resolution;
    }

    private Map<String, Object> lockAlivePage(int pageId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT p.id,p.space_id spaceId,COALESCE(p.owner_id,p.created_by) ownerId,p.deleted_at deletedAt" +
                        " FROM pages p WHERE p.id=? FOR UPDATE", pageId);
        if (rows.isEmpty()) throw ApiException.pageNotFound();
        if (rows.get(0).get("deletedAt") != null) throw pageDeleted();
        return rows.get(0);
    }

    private void lockSpaceMembership(int spaceId, int userId) {
        jdbc.queryForList("SELECT role FROM space_members WHERE space_id=? AND user_id=? FOR UPDATE",
                spaceId, userId);
    }

    private User lockRequester(int userId) {
        List<User> users = jdbc.query(
                "SELECT u.id,u.username,u.name,u.role,COALESCE(d.name,u.department,'') department,u.active" +
                        " FROM users u LEFT JOIN departments d ON d.id=u.department_id WHERE u.id=? FOR UPDATE",
                (rs, n) -> User.from(rs), userId);
        return users.isEmpty() ? null : users.get(0);
    }

    private Map<String, Object> lockRequest(int pageId, int requestId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,page_id,requester_id,version,status,requested_role,note,reviewer_id,granted_role," +
                        "review_note,submitted_at,reviewed_at,created_at,updated_at" +
                        " FROM page_permission_requests WHERE id=? AND page_id=? FOR UPDATE",
                requestId, pageId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> requestForRequester(int pageId, int requesterId, boolean lock) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,page_id,requester_id,version,status,requested_role,note,reviewer_id,granted_role," +
                        "review_note,submitted_at,reviewed_at,created_at,updated_at" +
                        " FROM page_permission_requests WHERE page_id=? AND requester_id=?" +
                        (lock ? " FOR UPDATE" : ""),
                pageId, requesterId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private Map<String, Object> requestById(int pageId, int requestId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT pr.id,pr.page_id,pr.requester_id,pr.version,pr.status,pr.requested_role,pr.note," +
                        "pr.reviewer_id,pr.granted_role,pr.review_note,pr.submitted_at,pr.reviewed_at," +
                        "pr.created_at,pr.updated_at,rv.username reviewerUsername,rv.name reviewerName" +
                        " FROM page_permission_requests pr LEFT JOIN users rv ON rv.id=pr.reviewer_id" +
                        " WHERE pr.page_id=? AND pr.id=?",
                pageId, requestId);
        if (rows.isEmpty()) throw requestNotFound();
        return rows.get(0);
    }

    private Map<String, Object> requestMap(Map<String, Object> row) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", row.get("id"));
        result.put("version", row.get("version"));
        result.put("status", row.get("status"));
        result.put("requestedRole", row.get("requested_role"));
        result.put("note", row.get("note"));
        result.put("grantedRole", row.get("granted_role"));
        if (row.get("reviewer_id") == null) {
            result.put("reviewer", null);
        } else {
            Map<String, Object> reviewer = new LinkedHashMap<>();
            reviewer.put("id", row.get("reviewer_id"));
            reviewer.put("name", row.get("reviewerName"));
            result.put("reviewer", reviewer);
        }
        result.put("reviewNote", row.get("review_note"));
        result.put("submittedAt", utcTime(row.get("submitted_at")));
        result.put("reviewedAt", utcTime(row.get("reviewed_at")));
        return result;
    }

    private Map<String, Object> state(Map<String, Object> row) {
        Map<String, Object> value = new LinkedHashMap<>();
        value.put("status", row.get("status"));
        value.put("requestedRole", row.get("requested_role"));
        value.put("grantedRole", row.get("granted_role"));
        value.put("version", row.get("version"));
        return value;
    }

    private void recordOperation(int pageId, int actorId, String action, User requester,
                                 Map<String, Object> before, Map<String, Object> after) {
        permissions.recordOperation(pageId, actorId, "permission_change", action, requester.id(),
                requester.name(), before == null ? null : json(before), json(after), Map.of());
    }

    private PageRefVisible visiblePage(String key, User user) {
        PageService.PageRef page;
        try {
            page = pages.refTrashedByKey(key);
        } catch (NumberFormatException ex) {
            throw ApiException.pageNotFound();
        }
        if (!spaces.visible(page.spaceId(), user)) throw ApiException.pageNotFound();
        Boolean deleted = jdbc.queryForObject(
                "SELECT deleted_at IS NOT NULL FROM pages WHERE id=?", Boolean.class, page.id());
        return new PageRefVisible(page.id(), page.publicId(), page.spaceId(), Boolean.TRUE.equals(deleted));
    }

    private User freshUser(int userId) {
        return userById(userId);
    }

    private User userById(int userId) {
        List<User> users = jdbc.query(
                "SELECT u.id,u.username,u.name,u.role,COALESCE(d.name,u.department,'') department,u.active" +
                        " FROM users u LEFT JOIN departments d ON d.id=u.department_id WHERE u.id=?",
                (rs, n) -> User.from(rs), userId);
        return users.isEmpty() ? null : users.get(0);
    }

    private boolean activeSpaceMember(int spaceId, int userId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM users u JOIN space_members sm ON sm.user_id=u.id" +
                        " WHERE u.id=? AND u.active=1 AND sm.space_id=?",
                Integer.class, userId, spaceId);
        return count != null && count > 0;
    }

    private String spaceMemberRole(int spaceId, int userId) {
        List<String> roles = jdbc.queryForList(
                "SELECT role FROM space_members WHERE space_id=? AND user_id=?", String.class, spaceId, userId);
        return roles.isEmpty() ? null : roles.get(0);
    }

    private static void verifyVersionAndPending(Map<String, Object> request, Map<String, Object> body) {
        int expectedVersion = ((Number) request.get("version")).intValue();
        if (requiredVersion(body) != expectedVersion) throw stale();
        if (!"pending".equals(request.get("status"))) {
            throw error(HttpStatus.CONFLICT, "PERMISSION_REQUEST_NOT_PENDING", "申请已处理");
        }
    }

    private static PageRole requiredRole(Map<String, Object> body, String field) {
        if (body == null || !body.containsKey(field)) throw validation("缺少字段 " + field);
        Object raw = body.get(field);
        if (!(raw instanceof String value)) throw validation("字段 " + field + " 无效");
        PageRole role = PageRole.fromLabel(value);
        if (role == null || role == PageRole.NONE) throw validation("字段 " + field + " 必须是 read、edit 或 manage");
        return role;
    }

    private static int requiredVersion(Map<String, Object> body) {
        if (body == null || !body.containsKey("version")) throw validation("缺少字段 version");
        Object raw = body.get("version");
        if (!(raw instanceof Number number) || number.longValue() != number.intValue() || number.intValue() < 1) {
            throw validation("字段 version 无效");
        }
        return number.intValue();
    }

    private static String optionalText(Map<String, Object> body, String field) {
        if (body == null || !body.containsKey(field) || body.get(field) == null) return null;
        Object raw = body.get(field);
        if (!(raw instanceof String value)) throw validation("字段 " + field + " 必须是字符串");
        String normalized = value.strip();
        if (normalized.isEmpty()) return null;
        if (normalized.codePointCount(0, normalized.length()) > 200) {
            throw validation("字段 " + field + " 不能超过 200 个字符");
        }
        return normalized;
    }

    private Cursor decodeCursor(String cursor) {
        if (cursor == null || cursor.isBlank()) return null;
        try {
            String decoded = new String(Base64.getUrlDecoder().decode(cursor), StandardCharsets.UTF_8);
            String[] parts = decoded.split(":", 2);
            if (parts.length != 2) throw new IllegalArgumentException();
            long millis = Long.parseLong(parts[0]);
            int id = Integer.parseInt(parts[1]);
            if (id < 1) throw new IllegalArgumentException();
            return new Cursor(new Timestamp(millis), id);
        } catch (IllegalArgumentException ex) {
            throw validation("分页游标无效");
        }
    }

    private static String encodeCursor(Timestamp timestamp, int id) {
        String raw = timestamp.getTime() + ":" + id;
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    private static Instant utcTime(Object value) {
        if (value == null) return null;
        if (value instanceof Timestamp timestamp) return timestamp.toInstant();
        if (value instanceof LocalDateTime local) return local.toInstant(ZoneOffset.UTC);
        if (value instanceof Instant instant) return instant;
        throw new IllegalStateException("无法转换数据库时间");
    }

    private static Timestamp asTimestamp(Object value) {
        Instant instant = utcTime(value);
        return instant == null ? null : Timestamp.from(instant);
    }

    private String json(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("无法序列化申请状态", ex);
        }
    }

    private static ApiException pageDeleted() {
        return error(HttpStatus.NOT_FOUND, "PAGE_DELETED", "页面已删除");
    }

    private static ApiException requestNotFound() {
        return error(HttpStatus.NOT_FOUND, "PERMISSION_REQUEST_NOT_FOUND", "权限申请不存在");
    }

    private static ApiException stale() {
        return error(HttpStatus.CONFLICT, "PERMISSION_REQUEST_STALE", "申请版本已变化");
    }

    private static ApiException alreadyEffective() {
        return error(HttpStatus.CONFLICT, "PERMISSION_ALREADY_EFFECTIVE", "申请人已具有不低于该角色的权限");
    }

    private static ApiException validation(String message) {
        return error(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", message);
    }

    private static ApiException error(HttpStatus status, String code, String message) {
        return new ApiException(status, code, message);
    }

    private record PageRefVisible(int id, String publicId, int spaceId, boolean deleted) {}
    private record Cursor(Timestamp submittedAt, int id) {}
}
