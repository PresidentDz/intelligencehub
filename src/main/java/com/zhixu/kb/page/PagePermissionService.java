package com.zhixu.kb.page;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhixu.kb.auth.PasswordHasher;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.notification.NotificationService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.nio.charset.StandardCharsets;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** P0 page permission, document-info, visit/operation-log and privacy behavior. */
@Service
public class PagePermissionService {
    private static final int MAX_COLLABORATORS = 200;
    private static final int VISIT_WINDOW_DAYS = 90;
    private static final int LOG_RETENTION_DAYS = 365;
    private static final Set<String> OPERATION_CATEGORIES =
            Set.of("all", "share", "duplicate", "download", "permission");

    private final JdbcTemplate jdbc;
    private final PageAccessService access;
    private final NotificationService notifications;
    private final PageLiveService liveEvents;
    private final ObjectMapper json;
    private final ZoneId displayZone;

    public PagePermissionService(JdbcTemplate jdbc, PageAccessService access,
                                 NotificationService notifications, PageLiveService liveEvents,
                                 ObjectMapper json,
                                 @Value("${kb.display-timezone:Asia/Shanghai}") String displayTimezone) {
        this.jdbc = jdbc;
        this.access = access;
        this.notifications = notifications;
        this.liveEvents = liveEvents;
        this.json = json;
        this.displayZone = ZoneId.of(displayTimezone == null || displayTimezone.isBlank()
                ? "Asia/Shanghai" : displayTimezone);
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

    // ------------------------------------------------------------------ access + settings

    public Map<String, Object> accessInfo(int pageId, User user) {
        PageAccessService.Resolution resolution = access.requireRead(pageId, user);
        PagePermissionSettings settings = access.settings(pageId).settings();
        Map<String, Object> owner = jdbc.queryForMap(
                "SELECT u.id,u.username,u.name FROM pages p JOIN users u" +
                        " ON u.id=COALESCE(p.owner_id,p.created_by) WHERE p.id=?", pageId);
        Map<String, Object> can = new LinkedHashMap<>();
        can.put("edit", resolution.role().atLeast(PageRole.EDIT));
        can.put("copy", resolution.role().atLeast(settings.copyMinRole()));
        can.put("export", resolution.role().atLeast(settings.exportMinRole()));
        can.put("comment", resolution.role().atLeast(settings.commentMinRole()));
        can.put("manageCollaborators", resolution.role().atLeast(settings.collaboratorMinRole()));
        can.put("viewAudience", resolution.role().atLeast(settings.audienceMinRole()));
        can.put("viewVisits", resolution.role() == PageRole.MANAGE);
        can.put("viewOperations", resolution.role() == PageRole.MANAGE);
        can.put("transferOwner", resolution.systemAdmin() || resolution.pageOwner());

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("effectiveRole", resolution.effectiveRole());
        result.put("source", resolution.sourceLabel());
        result.put("inheritedFromPageId", resolution.inheritedFromPageId());
        result.put("owner", owner);
        result.put("can", can);
        result.put("settings", settings.toMap());
        result.put("settingsUpdatedAt", access.settings(pageId).updatedAt());
        return result;
    }

    public Map<String, Object> permissionSettings(int pageId, User user) {
        access.requireManage(pageId, user);
        PageAccessService.SettingsState state = access.settings(pageId);
        Map<String, Object> result = new LinkedHashMap<>(state.settings().toMap());
        result.put("updatedAt", state.updatedAt());
        return result;
    }

    @Transactional
    public Map<String, Object> updatePermissionSettings(int pageId, Map<String, Object> body, User user) {
        lockAlivePage(pageId);
        access.requireManage(pageId, user);
        PagePermissionSettings incoming = PagePermissionSettings.fromBody(body);
        PagePermissionSettings before = access.settings(pageId).settings();
        jdbc.update("INSERT INTO page_permission_settings(page_id,copy_min_role,export_min_role,comment_min_role," +
                        "collaborator_min_role,audience_min_role,updated_by,updated_at)" +
                        " VALUES(?,?,?,?,?,?,?,CURRENT_TIMESTAMP)" +
                        " ON DUPLICATE KEY UPDATE copy_min_role=VALUES(copy_min_role)," +
                        "export_min_role=VALUES(export_min_role),comment_min_role=VALUES(comment_min_role)," +
                        "collaborator_min_role=VALUES(collaborator_min_role),audience_min_role=VALUES(audience_min_role)," +
                        "updated_by=VALUES(updated_by),updated_at=CURRENT_TIMESTAMP",
                pageId, incoming.copyMinRole().label(), incoming.exportMinRole().label(),
                incoming.commentMinRole().label(), incoming.collaboratorMinRole().label(),
                incoming.audienceMinRole().label(), user.id());
        Timestamp updatedAt = jdbc.queryForObject(
                "SELECT updated_at FROM page_permission_settings WHERE page_id=?", Timestamp.class, pageId);
        recordOperation(pageId, user.id(), "permission_change", "update_permission_settings",
                null, "权限设置", json(before.toMap()), json(incoming.toMap()), Map.of());
        afterCommit(() -> liveEvents.revokePage(pageId));
        Map<String, Object> result = new LinkedHashMap<>(incoming.toMap());
        result.put("updatedAt", updatedAt);
        return result;
    }

    // ------------------------------------------------------------------ collaborators

    public Map<String, Object> collaborators(int pageId, String q, String cursor, int limit, User user) {
        PageAccessService.Resolution actor = access.requireAction(pageId, user, PageAccessService.Action.COLLABORATOR);
        PageAccessService.PageTarget target = access.target(pageId, false);
        int size = clampLimit(limit, 50, 200);
        int offset = parseOffset(cursor);
        String needle = q == null ? "" : q.trim().toLowerCase(Locale.ROOT);

        List<Map<String, Object>> candidates = jdbc.queryForList(
                "SELECT u.id,u.username,u.name,u.role,u.active,COALESCE(d.name,u.department,'') department," +
                        " sm.role spaceRole,p.owner_id pageOwnerId,p.created_by creatorId" +
                        " FROM users u" +
                        " JOIN pages p ON p.id=?" +
                        " LEFT JOIN space_members sm ON sm.space_id=p.space_id AND sm.user_id=u.id" +
                        " LEFT JOIN departments d ON d.id=u.department_id" +
                        " WHERE u.active=1 AND (sm.user_id IS NOT NULL OR u.role='admin')" +
                        " ORDER BY u.name,u.id",
                pageId);
        List<Map<String, Object>> filtered = new ArrayList<>();
        for (Map<String, Object> row : candidates) {
            String haystack = (String.valueOf(row.get("name")) + " "
                    + String.valueOf(row.get("username")) + " "
                    + String.valueOf(row.get("department"))).toLowerCase(Locale.ROOT);
            if (!needle.isEmpty() && !haystack.contains(needle)) continue;
            filtered.add(collaboratorItem(pageId, row, target.ownerId(), actor, user));
        }
        int from = Math.min(offset, filtered.size());
        int to = Math.min(from + size, filtered.size());
        List<Map<String, Object>> items = new ArrayList<>(filtered.subList(from, to));
        boolean hasMore = to < filtered.size();
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("items", items);
        result.put("total", filtered.size());
        result.put("hasMore", hasMore);
        result.put("nextCursor", hasMore ? String.valueOf(to) : null);
        return result;
    }

    public Map<String, Object> collaboratorCandidates(int pageId, String q, int limit, User user) {
        access.requireAction(pageId, user, PageAccessService.Action.COLLABORATOR);
        PageAccessService.PageTarget target = access.target(pageId, false);
        int size = clampLimit(limit, 20, 100);
        String needle = q == null ? "" : q.trim().toLowerCase(Locale.ROOT);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT u.id,u.username,u.name,COALESCE(d.name,u.department,'') department,sm.role spaceRole" +
                        " FROM space_members sm JOIN users u ON u.id=sm.user_id" +
                        " LEFT JOIN departments d ON d.id=u.department_id" +
                        " WHERE sm.space_id=? AND u.active=1 ORDER BY u.name,u.id",
                target.spaceId());
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            String haystack = (String.valueOf(row.get("name")) + " "
                    + String.valueOf(row.get("username")) + " "
                    + String.valueOf(row.get("department"))).toLowerCase(Locale.ROOT);
            if (!needle.isEmpty() && !haystack.contains(needle)) continue;
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", ((Number) row.get("id")).intValue());
            item.put("username", row.get("username"));
            item.put("name", row.get("name"));
            item.put("department", row.get("department"));
            items.add(item);
            if (items.size() >= size) break;
        }
        return Map.of("items", items);
    }

    @Transactional
    public Map<String, Object> addCollaborators(int pageId, Map<String, Object> body, User user) {
        lockAlivePage(pageId);
        PageAccessService.Resolution actor = access.requireAction(pageId, user, PageAccessService.Action.COLLABORATOR);
        List<Integer> userIds = parseUserIds(body);
        PageRole role = requiredRole(body, "role", false);
        if (!actor.role().atLeast(role)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    "不能授予高于自身有效角色的权限");
        }
        boolean includeDescendants = boolField(body, "includeDescendants", true);
        boolean notify = boolField(body, "notify", false);
        String note = noteField(body);

        PageAccessService.PageTarget target = access.target(pageId, false);
        List<Map<String, Object>> added = new ArrayList<>();
        List<Map<String, Object>> updated = new ArrayList<>();
        Set<Integer> notifyTargets = new LinkedHashSet<>();
        boolean descendantsAffected = includeDescendants;
        for (Integer userId : userIds) {
            Map<String, Object> person = activeSpaceMember(target.spaceId(), userId, target.ownerId());
            assertCanTouch(pageId, person, actor, role);
            Map<String, Object> before = explicitRow(pageId, userId);
            if (before != null && Boolean.TRUE.equals(before.get("includeDescendants")))
                descendantsAffected = true;
            jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                            " VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)," +
                            "include_descendants=VALUES(include_descendants),updated_by=VALUES(updated_by)," +
                            "updated_at=CURRENT_TIMESTAMP",
                    pageId, userId, role.label(), includeDescendants ? 1 : 0, user.id(), user.id());
            String targetLabel = limitText(String.valueOf(person.get("name")), 240);
            String after = json(Map.of("role", role.label(), "includeDescendants", includeDescendants));
            recordOperation(pageId, user.id(), "share", before == null ? "add_collaborator" : "update_collaborator",
                    userId, targetLabel, before == null ? null : json(before), after,
                    Map.of("includeDescendants", includeDescendants));
            Map<String, Object> summary = new LinkedHashMap<>();
            summary.put("userId", userId);
            summary.put("name", person.get("name"));
            summary.put("previousRole", before == null ? null : before.get("role"));
            summary.put("role", role.label());
            summary.put("includeDescendants", includeDescendants);
            if (before == null) added.add(summary);
            else updated.add(summary);
            if (notify) notifyTargets.add(userId);
        }
        if (!notifyTargets.isEmpty()) {
            for (Integer id : notifyTargets)
                notifications.notifyPagePermission(pageId, id, user, note);
            notifications.publishInboxChanged(notifyTargets);
        }
        final boolean revokeDescendants = descendantsAffected;
        afterCommit(() -> {
            if (revokeDescendants) liveEvents.revokeSubtree(pageId);
            else liveEvents.revokePage(pageId);
        });
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("added", added);
        result.put("updated", updated);
        result.put("items", collaboratorItems(pageId, target.ownerId(), userIds, actor, user));
        return result;
    }

    @Transactional
    public Map<String, Object> updateCollaborator(int pageId, int userId, Map<String, Object> body, User user) {
        lockAlivePage(pageId);
        PageAccessService.Resolution actor = access.requireAction(pageId, user, PageAccessService.Action.COLLABORATOR);
        PageRole role = requiredRole(body, "role", true);
        if (!actor.role().atLeast(role)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    "不能授予高于自身有效角色的权限");
        }
        Map<String, Object> before = explicitRow(pageId, userId);
        boolean includeDescendants = body.containsKey("includeDescendants")
                ? boolField(body, "includeDescendants", false)
                : before != null && ((Number) before.get("includeDescendants")).intValue() == 1;
        final boolean revokeDescendants = includeDescendants
                || (before != null && Boolean.TRUE.equals(before.get("includeDescendants")));
        boolean notify = boolField(body, "notify", false);
        String note = noteField(body);

        PageAccessService.PageTarget target = access.target(pageId, false);
        Map<String, Object> person = activeSpaceMember(target.spaceId(), userId, target.ownerId());
        assertCanTouch(pageId, person, actor, role);
        jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                        " VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)," +
                        "include_descendants=VALUES(include_descendants),updated_by=VALUES(updated_by)," +
                        "updated_at=CURRENT_TIMESTAMP",
                pageId, userId, role.label(), includeDescendants ? 1 : 0, user.id(), user.id());
        String targetLabel = limitText(String.valueOf(person.get("name")), 240);
        String action = before == null ? "add_collaborator"
                : role == PageRole.NONE ? "deny_collaborator" : "update_collaborator";
        recordOperation(pageId, user.id(), "share", action, userId, targetLabel,
                before == null ? null : json(before),
                json(Map.of("role", role.label(), "includeDescendants", includeDescendants)),
                Map.of("includeDescendants", includeDescendants));
        if (notify && role != PageRole.NONE) {
            notifications.notifyPagePermission(pageId, userId, user, note);
            notifications.publishInboxChanged(List.of(userId));
        } else {
            notifications.publishInboxChanged(List.of(userId));
        }
        afterCommit(() -> {
            if (revokeDescendants) liveEvents.revokeSubtree(pageId);
            else liveEvents.revokePage(pageId);
        });
        return collaboratorItems(pageId, target.ownerId(), List.of(userId), actor, user).get(0);
    }

    @Transactional
    public Map<String, Object> removeCollaborator(int pageId, int userId, User user) {
        lockAlivePage(pageId);
        PageAccessService.Resolution actor = access.requireAction(pageId, user, PageAccessService.Action.COLLABORATOR);
        PageAccessService.PageTarget target = access.target(pageId, false);
        Map<String, Object> person = activeSpaceMember(target.spaceId(), userId, target.ownerId());
        assertCanTouch(pageId, person, actor, PageRole.NONE);
        Map<String, Object> before = explicitRow(pageId, userId);
        final boolean revokedDescendants = before != null
                && Boolean.TRUE.equals(before.get("includeDescendants"));
        if (before != null) {
            jdbc.update("DELETE FROM page_permissions WHERE page_id=? AND user_id=?", pageId, userId);
            PageAccessService.Resolution after = access.resolve(pageId, userFrom(person));
            recordOperation(pageId, user.id(), "share", "restore_inheritance", userId,
                    limitText(String.valueOf(person.get("name")), 240), json(before),
                    json(Map.of("effectiveRole", after.effectiveRole(), "source", after.sourceLabel())),
                    Map.of());
            notifications.publishInboxChanged(List.of(userId));
            afterCommit(() -> {
                if (revokedDescendants) liveEvents.revokeSubtree(pageId);
                else liveEvents.revokePage(pageId);
            });
        }
        PageAccessService.Resolution effective = access.resolve(pageId, userFrom(person));
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("userId", userId);
        result.put("removed", before != null);
        result.put("effectiveRole", effective.effectiveRole());
        result.put("source", effective.sourceLabel());
        result.put("explicit", false);
        return result;
    }

    private List<Map<String, Object>> collaboratorItems(int pageId, int ownerId, Collection<Integer> userIds,
                                                        PageAccessService.Resolution actor, User viewer) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Integer userId : userIds) {
            List<Map<String, Object>> rows = jdbc.queryForList(
                    "SELECT u.id,u.username,u.name,u.role,u.active,COALESCE(d.name,u.department,'') department," +
                            "sm.role spaceRole FROM users u" +
                            " LEFT JOIN space_members sm ON sm.space_id=(SELECT space_id FROM pages WHERE id=?)" +
                            " AND sm.user_id=u.id" +
                            " LEFT JOIN departments d ON d.id=u.department_id WHERE u.id=?",
                    pageId, userId);
            if (rows.isEmpty()) continue;
            result.add(collaboratorItem(pageId, rows.get(0), ownerId, actor, viewer));
        }
        return result;
    }

    private Map<String, Object> collaboratorItem(int pageId, Map<String, Object> row, int ownerId,
                                                 PageAccessService.Resolution actor, User viewer) {
        int userId = ((Number) row.get("id")).intValue();
        boolean active = row.get("active") instanceof Number number
                ? number.intValue() == 1 : Boolean.TRUE.equals(row.get("active"));
        String role = row.get("role") == null ? "member" : String.valueOf(row.get("role"));
        User targetUser = new User(userId, String.valueOf(row.get("username")),
                String.valueOf(row.get("name")), role, String.valueOf(row.get("department")), active);
        PageAccessService.Resolution effective = access.resolve(pageId, targetUser);
        boolean explicit = effective.pageExplicit();
        boolean protectedMember = effective.systemAdmin() || effective.pageOwner() || effective.spaceAdmin();
        boolean actionable = !protectedMember && effective.role().ordinal() <= actor.role().ordinal();
        String inheritedTitle = null;
        if (effective.inheritedFromPageId() != null) {
            if (access.canRead(effective.inheritedFromPageId(), viewer)) {
                List<String> titles = jdbc.queryForList(
                        "SELECT title FROM pages WHERE id=?", String.class, effective.inheritedFromPageId());
                if (!titles.isEmpty()) inheritedTitle = titles.get(0);
            }
        }
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("id", userId);
        item.put("userId", userId);
        item.put("username", row.get("username"));
        item.put("name", row.get("name"));
        item.put("department", row.get("department"));
        item.put("spaceRole", row.get("spaceRole"));
        item.put("effectiveRole", effective.effectiveRole());
        item.put("role", effective.effectiveRole());
        item.put("source", effective.sourceLabel());
        item.put("explicit", explicit);
        item.put("includeDescendants", explicit ? effective.pageIncludeDescendants()
                : effective.inheritedFromPageId() != null);
        item.put("inheritedFromPageId", effective.inheritedFromPageId());
        item.put("inheritedFromPageTitle", inheritedTitle);
        item.put("systemAdmin", effective.systemAdmin());
        item.put("pageOwner", effective.pageOwner());
        item.put("spaceAdmin", effective.spaceAdmin());
        item.put("protected", protectedMember);
        item.put("readOnly", !actionable);
        item.put("actionable", actionable);
        item.put("canChangeRole", actionable);
        item.put("canRemove", explicit && actionable);
        return item;
    }

    private Map<String, Object> activeSpaceMember(int spaceId, int userId, int ownerId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT u.id,u.username,u.name,u.role,u.active,COALESCE(d.name,u.department,'') department," +
                        "sm.role spaceRole FROM users u" +
                        " LEFT JOIN space_members sm ON sm.space_id=? AND sm.user_id=u.id" +
                        " LEFT JOIN departments d ON d.id=u.department_id WHERE u.id=?",
                spaceId, userId);
        if (rows.isEmpty()) throw validation("协作者不存在");
        Map<String, Object> row = rows.get(0);
        assertNotProtected(row, ownerId);
        if (((Number) row.get("active")).intValue() != 1 || row.get("spaceRole") == null) {
            throw new ApiException(HttpStatus.CONFLICT, "SPACE_MEMBER_CHANGED",
                    "目标已不是当前空间的活跃成员");
        }
        return row;
    }

    private void assertNotProtected(Map<String, Object> person, int ownerId) {
        int userId = ((Number) person.get("id")).intValue();
        if (userId == ownerId || "admin".equals(person.get("role")) || "admin".equals(person.get("spaceRole"))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    "所有者、系统管理员和空间管理员不能被页面权限降级");
        }
    }

    private void assertCanTouch(int pageId, Map<String, Object> person, PageAccessService.Resolution actor,
                                PageRole requested) {
        PageAccessService.Resolution target = access.resolve(pageId, userFrom(person));
        if (target.role().ordinal() > actor.role().ordinal()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    "不能操作权限高于自身的成员");
        }
        if (!actor.role().atLeast(requested)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACTION_COLLABORATOR_FORBIDDEN",
                    "不能授予高于自身有效角色的权限");
        }
    }

    private User userFrom(Map<String, Object> person) {
        return new User(((Number) person.get("id")).intValue(), String.valueOf(person.get("username")),
                String.valueOf(person.get("name")), String.valueOf(person.get("role")),
                String.valueOf(person.get("department")), true);
    }

    private Map<String, Object> explicitRow(int pageId, int userId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT role,include_descendants includeDescendants FROM page_permissions" +
                        " WHERE page_id=? AND user_id=?", pageId, userId);
        if (rows.isEmpty()) return null;
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("role", rows.get(0).get("role"));
        row.put("includeDescendants", ((Number) rows.get(0).get("includeDescendants")).intValue() == 1);
        return row;
    }

    private List<Integer> parseUserIds(Map<String, Object> body) {
        Object raw = body == null ? null : body.get("userIds");
        if (!(raw instanceof List<?> list) || list.isEmpty())
            throw validation("请选择协作者");
        if (list.size() > MAX_COLLABORATORS) throw validation("一次最多选择 " + MAX_COLLABORATORS + " 位协作者");
        Set<Integer> ids = new LinkedHashSet<>();
        for (Object value : list) {
            if (!(value instanceof Number number) || number.intValue() <= 0
                    || number.longValue() != number.intValue()) {
                throw validation("协作者列表无效");
            }
            if (!ids.add(number.intValue())) throw validation("协作者列表包含重复成员");
        }
        return new ArrayList<>(ids);
    }

    private PageRole requiredRole(Map<String, Object> body, String field, boolean allowNone) {
        if (body == null || !body.containsKey(field)) throw validation("缺少字段 " + field);
        Object raw = body.get(field);
        if (!(raw instanceof String value)) throw validation("字段 " + field + " 无效");
        PageRole role = PageRole.fromLabel(value);
        if (role == null || (!allowNone && role == PageRole.NONE))
            throw validation("角色无效");
        return role;
    }

    private boolean boolField(Map<String, Object> body, String field, boolean fallback) {
        if (body == null || !body.containsKey(field)) return fallback;
        Object raw = body.get(field);
        if (!(raw instanceof Boolean value)) throw validation("字段 " + field + " 必须是布尔值");
        return value;
    }

    private String noteField(Map<String, Object> body) {
        if (body == null || !body.containsKey("note") || body.get("note") == null) return "";
        Object raw = body.get("note");
        if (!(raw instanceof String value)) throw validation("备注无效");
        if (value.codePointCount(0, value.length()) > 200) throw validation("备注不能超过 200 字");
        return value;
    }

    // ------------------------------------------------------------------ transfer owner

    @Transactional
    public Map<String, Object> transferOwner(int pageId, Map<String, Object> body, User user) {
        Integer newOwnerId = requiredInt(body, "newOwnerId");
        Integer expectedOwnerId = requiredInt(body, "expectedOwnerId");
        PageRole previousOwnerRole = body != null && body.containsKey("previousOwnerRole")
                ? requiredRole(body, "previousOwnerRole", true) : PageRole.MANAGE;
        lockAlivePage(pageId);
        Integer currentOwner = jdbc.queryForObject(
                "SELECT COALESCE(owner_id,created_by) FROM pages WHERE id=? FOR UPDATE", Integer.class, pageId);
        if (currentOwner == null) throw new ApiException(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND", "页面不存在");
        PageAccessService.Resolution caller = access.resolve(pageId, user);
        boolean callerOwner = caller.pageOwner();
        boolean systemAdmin = caller.systemAdmin();
        if (!callerOwner && !systemAdmin) {
            // A stale request from the previous owner must report a conflict rather than a
            // generic forbidden, so the client knows to refresh instead of retrying.
            if (currentOwner != expectedOwnerId && user.id() == expectedOwnerId) {
                throw new ApiException(HttpStatus.CONFLICT, "OWNER_CHANGED",
                        "页面所有者已发生变化，请刷新后重试");
            }
            throw new ApiException(HttpStatus.FORBIDDEN, "OWNER_TRANSFER_FORBIDDEN",
                    "只有当前页面所有者或系统管理员可以转移所有权");
        }
        if (currentOwner != expectedOwnerId) {
            throw new ApiException(HttpStatus.CONFLICT, "OWNER_CHANGED", "页面所有者已发生变化，请刷新后重试");
        }
        if (newOwnerId.equals(currentOwner) || newOwnerId.equals(user.id())) {
            throw validation("新所有者不能是当前所有者或自己");
        }
        PageAccessService.PageTarget page = access.target(pageId, false);
        List<Map<String, Object>> users = jdbc.queryForList(
                "SELECT u.id,u.username,u.name,u.active,sm.role spaceRole FROM users u" +
                        " LEFT JOIN space_members sm ON sm.space_id=? AND sm.user_id=u.id WHERE u.id=?",
                page.spaceId(), newOwnerId);
        if (users.isEmpty()) throw validation("新所有者不存在");
        Map<String, Object> newOwner = users.get(0);
        if (((Number) newOwner.get("active")).intValue() != 1 || newOwner.get("spaceRole") == null) {
            throw new ApiException(HttpStatus.CONFLICT, "SPACE_MEMBER_CHANGED",
                    "新所有者已不是当前空间的活跃成员");
        }

        jdbc.update("UPDATE pages SET owner_id=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                newOwnerId, user.id(), pageId);
        Map<String, Object> beforeRow = explicitRow(pageId, currentOwner);
        final boolean revokedDescendants = beforeRow != null
                && Boolean.TRUE.equals(beforeRow.get("includeDescendants"));
        jdbc.update("INSERT INTO page_permissions(page_id,user_id,role,include_descendants,created_by,updated_by)" +
                        " VALUES(?,?,?,0,?,?) ON DUPLICATE KEY UPDATE role=VALUES(role)," +
                        "include_descendants=0,updated_by=VALUES(updated_by),updated_at=CURRENT_TIMESTAMP",
                pageId, currentOwner, previousOwnerRole.label(), user.id(), user.id());
        Map<String, Object> before = new LinkedHashMap<>();
        before.put("ownerId", currentOwner);
        before.put("ownerRole", beforeRow == null ? null : beforeRow.get("role"));
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("ownerId", newOwnerId);
        after.put("previousOwnerRole", previousOwnerRole.label());
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("previousOwnerId", currentOwner);
        detail.put("newOwnerId", newOwnerId);
        detail.put("previousOwnerRole", previousOwnerRole.label());
        recordOperation(pageId, user.id(), "permission_change", "transfer_owner", newOwnerId,
                limitText(String.valueOf(newOwner.get("name")), 240), json(before), json(after), detail);
        notifications.notifyPagePermission(pageId, newOwnerId, user, "你已成为该文档的所有者");
        notifications.publishInboxChanged(List.of(currentOwner, newOwnerId));
        notifications.publishPermissionContextChanged(pageId);
        afterCommit(() -> {
            if (revokedDescendants) liveEvents.revokeSubtree(pageId);
            else liveEvents.revokePage(pageId);
        });
        Map<String, Object> owner = new LinkedHashMap<>();
        owner.put("id", newOwnerId);
        owner.put("username", newOwner.get("username"));
        owner.put("name", newOwner.get("name"));
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("owner", owner);
        result.put("previousOwnerId", currentOwner);
        result.put("previousOwnerRole", previousOwnerRole.label());
        result.put("expectedOwnerId", expectedOwnerId);
        return result;
    }

    // ------------------------------------------------------------------ copy / print

    @Transactional
    public Map<String, Object> copy(int pageId, User user) {
        access.requireAction(pageId, user, PageAccessService.Action.COPY);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT title,plain_text FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
        if (rows.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND", "页面不存在");
        String text = rows.get(0).get("plain_text") == null ? "" : String.valueOf(rows.get(0).get("plain_text"));
        recordOperation(pageId, user.id(), "download", "copy",
                null, limitText(String.valueOf(rows.get(0).get("title")), 240), null, null, Map.of("format", "text"));
        return Map.of("format", "text", "text", text);
    }

    @Transactional
    public Map<String, Object> print(int pageId, User user) {
        access.requireAction(pageId, user, PageAccessService.Action.EXPORT);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT title,content FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
        if (rows.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND", "页面不存在");
        recordOperation(pageId, user.id(), "download", "print",
                null, limitText(String.valueOf(rows.get(0).get("title")), 240), null, null, Map.of("format", "html"));
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("format", "html");
        result.put("title", rows.get(0).get("title"));
        result.put("content", rows.get(0).get("content"));
        return result;
    }

    public void requireExport(int pageId, User user) {
        access.requireAction(pageId, user, PageAccessService.Action.EXPORT);
    }

    public void recordExport(int pageId, User user, String format, String scope, int pageCount) {
        String title = pageTitle(pageId);
        String normalizedFormat = format == null || format.isBlank() ? "json" : limitText(format.trim(), 32);
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("format", normalizedFormat);
        detail.put("scope", scope);
        detail.put("pageCount", pageCount);
        recordOperation(pageId, user.id(), "download", "export", null, title, null, null, detail);
    }

    public void recordBoardExport(int pageId, int boardId, User user) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("format", "png");
        detail.put("scope", "board");
        detail.put("boardId", boardId);
        recordOperation(pageId, user.id(), "download", "export", null, pageTitle(pageId), null, null, detail);
    }

    public void recordFileDownload(int pageId, User user, String fileName, String originalName, String contentType) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("format", "file");
        detail.put("fileName", fileName);
        detail.put("count", 1);
        detail.put("contentType", contentType);
        recordOperation(pageId, user.id(), "download", "download", null,
                limitText(originalName == null ? fileName : originalName, 240), null, null, detail);
    }

    // ------------------------------------------------------------------ document info

    public Map<String, Object> info(int pageId, User user) {
        access.requireRead(pageId, user);
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT p.id,p.title,p.icon,p.content,p.plain_text,p.created_at createdAt,p.updated_at updatedAt," +
                        " p.owner_id ownerId,p.created_by creatorId," +
                        " ou.id ownerUserId,ou.username ownerUsername,ou.name ownerName," +
                        " cu.id creatorUserId,cu.username creatorUsername,cu.name creatorName" +
                        " FROM pages p JOIN users ou ON ou.id=COALESCE(p.owner_id,p.created_by)" +
                        " JOIN users cu ON cu.id=p.created_by WHERE p.id=?", pageId);
        String plain = row.get("plain_text") == null ? "" : String.valueOf(row.get("plain_text"));
        String title = row.get("title") == null ? "" : String.valueOf(row.get("title"));
        String icon = row.get("icon") == null ? "" : String.valueOf(row.get("icon"));
        String html = row.get("content") == null ? "" : String.valueOf(row.get("content"));
        long attachmentBytes = attachmentBytes(pageId);
        long sizeBytes = title.getBytes(StandardCharsets.UTF_8).length
                + icon.getBytes(StandardCharsets.UTF_8).length
                + html.getBytes(StandardCharsets.UTF_8).length
                + attachmentBytes;
        int words = DocumentStatistics.wordCount(plain);
        int chars = DocumentStatistics.characterCount(plain);

        PrivacyAggregates visits = visitAggregates(pageId);
        Integer likes = jdbc.queryForObject(
                "SELECT COUNT(*) FROM page_likes WHERE page_id=?", Integer.class, pageId);
        Integer comments = jdbc.queryForObject(
                "SELECT COUNT(*) FROM comments WHERE page_id=?", Integer.class, pageId);
        int likeCount = likes == null ? 0 : likes;
        int commentCount = comments == null ? 0 : comments;

        Map<String, Object> owner = userSummary(row, "owner");
        Map<String, Object> creator = userSummary(row, "creator");
        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("totalWords", words);
        stats.put("totalChars", chars);
        stats.put("sizeBytes", sizeBytes);
        Map<String, Object> engagement = new LinkedHashMap<>();
        engagement.put("visitors", visits.visitors());
        engagement.put("visits", visits.visits());
        engagement.put("todayVisits", visits.today());
        engagement.put("likes", likeCount);
        engagement.put("comments", commentCount);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("owner", owner);
        result.put("createdBy", creator);
        result.put("creator", creator);
        result.put("createdAt", row.get("createdAt"));
        result.put("updatedAt", row.get("updatedAt"));
        result.put("stats", stats);
        result.put("engagement", engagement);
        // Flat aliases keep simple API clients straightforward without changing the canonical groups.
        result.put("totalWords", words);
        result.put("totalChars", chars);
        result.put("sizeBytes", sizeBytes);
        result.put("visitors", visits.visitors());
        result.put("visits", visits.visits());
        result.put("todayVisits", visits.today());
        result.put("likes", likeCount);
        result.put("comments", commentCount);
        return result;
    }

    private Map<String, Object> userSummary(Map<String, Object> row, String prefix) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", ((Number) row.get(prefix + "UserId")).intValue());
        result.put("username", row.get(prefix + "Username"));
        result.put("name", row.get(prefix + "Name"));
        return result;
    }

    private long attachmentBytes(int pageId) {
        Long bytes = jdbc.queryForObject(
                "SELECT COALESCE(SUM(f.size),0) FROM files f WHERE f.name IN" +
                        " (SELECT file_name FROM page_file_refs WHERE page_id=?)",
                Long.class, pageId);
        return bytes == null ? 0L : bytes;
    }

    private record PrivacyAggregates(int visitors, int visits, int today) {}

    private PrivacyAggregates visitAggregates(int pageId) {
        boolean privacy = tableExists("user_document_privacy");
        boolean daily = tableExists("page_visit_daily");
        String privacyJoin = privacy ? " LEFT JOIN user_document_privacy up ON up.user_id=v.user_id" : "";
        String privacyWhere = privacy ? " AND COALESCE(up.record_visits,1)=1" : "";
        Map<String, Object> total = jdbc.queryForMap(
                "SELECT COUNT(DISTINCT v.user_id) visitors,COALESCE(SUM(v.visit_count),0) visits" +
                        " FROM page_visits v" + privacyJoin + " WHERE v.page_id=?" + privacyWhere, pageId);
        int visitors = ((Number) total.get("visitors")).intValue();
        int visits = ((Number) total.get("visits")).intValue();
        int today = 0;
        if (daily) {
            String dailyPrivacyJoin = privacy ? " LEFT JOIN user_document_privacy up ON up.user_id=d.user_id" : "";
            Integer sum = jdbc.queryForObject(
                    "SELECT COALESCE(SUM(d.visit_count),0) FROM page_visit_daily d" + dailyPrivacyJoin +
                            " WHERE d.page_id=? AND d.visit_date=?" + (privacy ? " AND COALESCE(up.record_visits,1)=1" : ""),
                    Integer.class, pageId, Date.valueOf(LocalDate.now(displayZone)));
            today = sum == null ? 0 : sum;
        }
        return new PrivacyAggregates(visitors, visits, today);
    }

    // ------------------------------------------------------------------ visits

    public Map<String, Object> visits(int pageId, String cursor, int limit, User user) {
        access.requireManage(pageId, user);
        int size = clampLimit(limit, 50, 100);
        int offset = parseOffset(cursor);
        boolean privacy = tableExists("user_document_privacy");
        String privacyJoin = privacy ? " LEFT JOIN user_document_privacy up ON up.user_id=v.user_id" : "";
        String privacyWhere = privacy ? " AND COALESCE(up.record_visits,1)=1" : "";
        Timestamp since = new Timestamp(System.currentTimeMillis() - VISIT_WINDOW_DAYS * 86_400_000L);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT v.user_id userId,v.visited_at visitedAt,v.first_visited_at firstVisitedAt," +
                        " v.visit_count visitCount,u.username,u.name,COALESCE(d.name,u.department,'') department," +
                        " COALESCE(up.show_avatar,1) showAvatar" +
                        " FROM page_visits v JOIN users u ON u.id=v.user_id" +
                        " LEFT JOIN departments d ON d.id=u.department_id" + privacyJoin +
                        " WHERE v.page_id=? AND v.visited_at>=? AND u.active=1" + privacyWhere +
                        " ORDER BY v.visited_at DESC,v.user_id DESC LIMIT ? OFFSET ?",
                pageId, since, size + 1, offset);
        boolean hasMore = rows.size() > size;
        if (hasMore) rows = new ArrayList<>(rows.subList(0, size));
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            Map<String, Object> item = new LinkedHashMap<>(row);
            item.put("id", row.get("userId"));
            boolean showAvatar = ((Number) row.get("showAvatar")).intValue() == 1;
            populateAvatar(item, String.valueOf(row.get("name")), showAvatar);
            items.add(item);
        }
        PrivacyAggregates aggregates = visitAggregates(pageId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("items", items);
        result.put("totalVisitors", aggregates.visitors());
        result.put("visitorCount", aggregates.visitors());
        result.put("visitCount", aggregates.visits());
        result.put("todayNew", aggregates.today());
        result.put("todayVisits", aggregates.today());
        result.put("limit", size);
        result.put("nextCursor", hasMore ? String.valueOf(offset + size) : null);
        result.put("hasMore", hasMore);
        return result;
    }

    private static void populateAvatar(Map<String, Object> item, String name, boolean showAvatar) {
        item.put("showAvatar", showAvatar);
        item.put("avatarMode", showAvatar ? "initials" : "generic");
        item.put("avatarText", showAvatar && !name.isEmpty()
                ? name.substring(0, name.offsetByCodePoints(0, 1)) : "👤");
        item.put("avatarUrl", null);
    }

    // ------------------------------------------------------------------ operations

    public Map<String, Object> operations(int pageId, String category, String cursor, int limit, User user) {
        access.requireManage(pageId, user);
        String normalized = category == null || category.isBlank() ? "all" : category.trim().toLowerCase(Locale.ROOT);
        if (!OPERATION_CATEGORIES.contains(normalized)) throw validation("操作记录类别无效");
        int size = clampLimit(limit, 50, 100);
        Integer beforeId = null;
        if (cursor != null && !cursor.isBlank()) {
            try {
                beforeId = Integer.parseInt(cursor.trim());
            } catch (NumberFormatException ex) {
                throw validation("分页游标无效");
            }
            if (beforeId <= 0) throw validation("分页游标无效");
        }
        jdbc.update("DELETE FROM page_operation_logs WHERE page_id=? AND created_at<CURRENT_TIMESTAMP - INTERVAL ? DAY",
                pageId, LOG_RETENTION_DAYS);
        StringBuilder sql = new StringBuilder(
                "SELECT l.id,l.category,l.action,l.target_user_id targetUserId,l.target_label targetLabel," +
                        "l.before_value beforeValue,l.after_value afterValue,l.detail_json detailJson," +
                        "l.created_at createdAt,l.actor_id actorId,u.username actorUsername,u.name actorName," +
                        "COALESCE(d.name,u.department,'') actorDepartment" +
                        " FROM page_operation_logs l JOIN users u ON u.id=l.actor_id" +
                        " LEFT JOIN departments d ON d.id=u.department_id WHERE l.page_id=?");
        List<Object> args = new ArrayList<>();
        args.add(pageId);
        if (!"all".equals(normalized)) {
            sql.append(" AND l.category=?");
            args.add("permission".equals(normalized) ? "permission_change" : normalized);
        }
        if (beforeId != null) {
            sql.append(" AND l.id<?");
            args.add(beforeId);
        }
        sql.append(" ORDER BY l.id DESC LIMIT ?");
        args.add(size + 1);
        List<Map<String, Object>> rows = jdbc.queryForList(sql.toString(), args.toArray());
        boolean hasMore = rows.size() > size;
        if (hasMore) rows = new ArrayList<>(rows.subList(0, size));
        List<Map<String, Object>> items = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", row.get("id"));
            item.put("category", row.get("category"));
            item.put("categoryKey", "permission_change".equals(row.get("category"))
                    ? "permission" : row.get("category"));
            item.put("action", row.get("action"));
            item.put("actorId", row.get("actorId"));
            item.put("actorName", row.get("actorName"));
            item.put("actorUsername", row.get("actorUsername"));
            item.put("actorDepartment", row.get("actorDepartment"));
            Map<String, Object> actor = new LinkedHashMap<>();
            actor.put("id", row.get("actorId"));
            actor.put("name", row.get("actorName"));
            actor.put("username", row.get("actorUsername"));
            actor.put("department", row.get("actorDepartment"));
            item.put("actor", actor);
            item.put("targetUserId", row.get("targetUserId"));
            item.put("targetLabel", row.get("targetLabel"));
            item.put("beforeValue", row.get("beforeValue"));
            item.put("afterValue", row.get("afterValue"));
            item.put("before", parseJson(row.get("beforeValue")));
            item.put("after", parseJson(row.get("afterValue")));
            item.put("detail", parseJson(row.get("detailJson")));
            item.put("createdAt", row.get("createdAt"));
            items.add(item);
        }
        Integer lastId = items.isEmpty() ? null : ((Number) items.get(items.size() - 1).get("id")).intValue();
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("items", items);
        result.put("hasMore", hasMore);
        result.put("nextCursor", hasMore && lastId != null ? String.valueOf(lastId) : null);
        return result;
    }

    public void recordOperation(int pageId, int actorId, String category, String action,
                                Integer targetUserId, String targetLabel, String beforeValue,
                                String afterValue, Map<String, Object> detail) {
        jdbc.update("DELETE FROM page_operation_logs WHERE page_id=? AND created_at<CURRENT_TIMESTAMP - INTERVAL ? DAY",
                pageId, LOG_RETENTION_DAYS);
        jdbc.update("INSERT INTO page_operation_logs(page_id,actor_id,category,action,target_user_id," +
                        "target_label,before_value,after_value,detail_json)" +
                        " VALUES(?,?,?,?,?,?,?,?,?)",
                pageId, actorId, category, action, targetUserId,
                limitText(targetLabel == null ? "" : targetLabel, 240), beforeValue, afterValue,
                detail == null || detail.isEmpty() ? null : json(detail));
    }

    // ------------------------------------------------------------------ privacy + visit recording

    public Map<String, Object> documentPrivacy(User user) {
        if (!tableExists("user_document_privacy")) {
            return Map.of("recordVisits", true, "showAvatar", true);
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT record_visits recordVisits,show_avatar showAvatar" +
                        " FROM user_document_privacy WHERE user_id=?", user.id());
        boolean recordVisits = true;
        boolean showAvatar = true;
        if (!rows.isEmpty()) {
            recordVisits = ((Number) rows.get(0).get("recordVisits")).intValue() == 1;
            showAvatar = ((Number) rows.get(0).get("showAvatar")).intValue() == 1;
        }
        return Map.of("recordVisits", recordVisits, "showAvatar", showAvatar);
    }

    @Transactional
    public Map<String, Object> updateDocumentPrivacy(Map<String, Object> body, User user) {
        boolean recordVisits = requiredBoolean(body, "recordVisits");
        boolean showAvatar = requiredBoolean(body, "showAvatar");
        jdbc.queryForList("SELECT id FROM users WHERE id=? FOR UPDATE", Integer.class, user.id());
        jdbc.update("INSERT INTO user_document_privacy(user_id,record_visits,show_avatar,updated_at)" +
                        " VALUES(?,?,?,CURRENT_TIMESTAMP) ON DUPLICATE KEY UPDATE record_visits=VALUES(record_visits)," +
                        "show_avatar=VALUES(show_avatar),updated_at=CURRENT_TIMESTAMP",
                user.id(), recordVisits ? 1 : 0, showAvatar ? 1 : 0);
        if (!recordVisits) {
            jdbc.update("DELETE FROM page_visits WHERE user_id=?", user.id());
            jdbc.update("DELETE FROM page_visit_daily WHERE user_id=?", user.id());
        }
        return Map.of("recordVisits", recordVisits, "showAvatar", showAvatar);
    }

    /** One successful interactive detail read; sync requests never call this method. */
    @Transactional
    public void recordVisit(int pageId, int userId) {
        if (!recordsVisits(userId)) return;
        jdbc.update("INSERT INTO page_visits(user_id,page_id,visited_at,visit_count,first_visited_at)" +
                        " VALUES(?,?,CURRENT_TIMESTAMP,1,CURRENT_TIMESTAMP)" +
                        " ON DUPLICATE KEY UPDATE visited_at=CURRENT_TIMESTAMP," +
                        "first_visited_at=COALESCE(first_visited_at,CURRENT_TIMESTAMP)," +
                        "visit_count=visit_count+1",
                userId, pageId);
        if (tableExists("page_visit_daily")) {
            LocalDate today = LocalDate.now(displayZone);
            jdbc.update("INSERT INTO page_visit_daily(page_id,user_id,visit_date,visit_count,last_visited_at)" +
                            " VALUES(?,?,?,1,CURRENT_TIMESTAMP)" +
                            " ON DUPLICATE KEY UPDATE visit_count=visit_count+1,last_visited_at=CURRENT_TIMESTAMP",
                    pageId, userId, Date.valueOf(today));
            jdbc.update("DELETE FROM page_visit_daily WHERE page_id=? AND visit_date<?",
                    pageId, Date.valueOf(today.minusDays(VISIT_WINDOW_DAYS)));
        }
    }

    private boolean recordsVisits(int userId) {
        if (!tableExists("user_document_privacy")) return true;
        List<Integer> values = jdbc.queryForList(
                "SELECT record_visits FROM user_document_privacy WHERE user_id=?",
                Integer.class, userId);
        return values.isEmpty() || values.get(0) != 0;
    }

    // ------------------------------------------------------------------ helpers

    private void lockAlivePage(int pageId) {
        List<Integer> ids = jdbc.queryForList(
                "SELECT id FROM pages WHERE id=? AND deleted_at IS NULL FOR UPDATE", Integer.class, pageId);
        if (ids.isEmpty()) throw new ApiException(HttpStatus.NOT_FOUND, "PAGE_NOT_FOUND", "页面不存在");
    }

    private String pageTitle(int pageId) {
        List<String> titles = jdbc.queryForList("SELECT title FROM pages WHERE id=?", String.class, pageId);
        return titles.isEmpty() ? "" : limitText(titles.get(0), 240);
    }

    private int parseOffset(String cursor) {
        if (cursor == null || cursor.isBlank()) return 0;
        try {
            int value = Integer.parseInt(cursor.trim());
            if (value < 0) throw new NumberFormatException();
            return value;
        } catch (NumberFormatException ex) {
            throw validation("分页游标无效");
        }
    }

    private static int clampLimit(int limit, int fallback, int max) {
        if (limit <= 0) return fallback;
        return Math.min(limit, max);
    }

    private boolean tableExists(String table) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
                Integer.class, table);
        return count != null && count > 0;
    }

    private Integer requiredInt(Map<String, Object> body, String field) {
        if (body == null || !body.containsKey(field)) throw validation("缺少字段 " + field);
        Object raw = body.get(field);
        if (!(raw instanceof Number number) || number.longValue() != number.intValue() || number.intValue() <= 0) {
            throw validation("字段 " + field + " 无效");
        }
        return number.intValue();
    }

    private boolean requiredBoolean(Map<String, Object> body, String field) {
        if (body == null || !body.containsKey(field)) throw validation("缺少字段 " + field);
        Object raw = body.get(field);
        if (!(raw instanceof Boolean value)) throw validation("字段 " + field + " 必须是布尔值");
        return value;
    }

    private String json(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("无法序列化操作摘要", ex);
        }
    }

    private Object parseJson(Object value) {
        if (value == null) return null;
        try {
            return json.readValue(String.valueOf(value), new TypeReference<Map<String, Object>>() {});
        } catch (Exception ex) {
            return String.valueOf(value);
        }
    }

    private static String limitText(String value, int max) {
        String text = value == null ? "" : value;
        if (text.codePointCount(0, text.length()) <= max) return text;
        return text.substring(0, text.offsetByCodePoints(0, max));
    }

    private static ApiException validation(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", message);
    }
}
