package com.zhixu.kb.page;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.space.SpaceAccess;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.sql.Timestamp;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The single server-side page permission resolver used by content, engagement, collaboration,
 * notifications, search, exports, files, boards and personal lists.
 */
@Service
public class PageAccessService {
    public enum Action {
        COPY("ACTION_COPY_FORBIDDEN", "当前页面不允许复制内容"),
        EXPORT("ACTION_EXPORT_FORBIDDEN", "当前页面不允许导出、下载或打印"),
        COMMENT("ACTION_COMMENT_FORBIDDEN", "当前页面不允许评论或点赞"),
        COLLABORATOR("ACTION_COLLABORATOR_FORBIDDEN", "当前页面不允许管理协作者");

        private final String code;
        private final String message;

        Action(String code, String message) {
            this.code = code;
            this.message = message;
        }
    }

    public record PageTarget(int id, String publicId, int spaceId, Integer parentId, int ownerId,
                             boolean deleted, String visibility) {}

    public record Resolution(int pageId, int spaceId, int ownerId, PageRole role,
                             PagePermissionResolver.Source source, Integer inheritedFromPageId,
                             boolean pageExplicit, boolean pageIncludeDescendants,
                             boolean systemAdmin, boolean pageOwner, boolean spaceAdmin,
                             boolean activeSpaceMember) {
        public String effectiveRole() {
            return role.label();
        }

        public String sourceLabel() {
            return source.label();
        }
    }

    public record SettingsState(PagePermissionSettings settings, Timestamp updatedAt, boolean stored) {}

    private final JdbcTemplate jdbc;
    private final SpaceAccess spaceAccess;
    private volatile Boolean permissionSchemaReady;
    private volatile Boolean settingsTableReady;

    public PageAccessService(JdbcTemplate jdbc, SpaceAccess spaceAccess) {
        this.jdbc = jdbc;
        this.spaceAccess = spaceAccess;
    }

    /**
     * Resolves an alive page; a missing or soft-deleted page is a 404. For trash/purge code,
     * callers use {@link #resolveIncludingDeleted(int, User)}.
     */
    public Resolution resolve(int pageId, User user) {
        return resolve(pageId, user, false);
    }

    public Resolution resolveIncludingDeleted(int pageId, User user) {
        return resolve(pageId, user, true);
    }

    public Resolution resolve(int pageId, User user, boolean includeDeleted) {
        PageTarget target = target(pageId, includeDeleted);
        if (!user.active()) {
            return new Resolution(target.id(), target.spaceId(), target.ownerId(), PageRole.NONE,
                    PagePermissionResolver.Source.NONE, null, false, false,
                    false, false, false, false);
        }
        if (!permissionSchemaReady()) return resolveLegacy(target, user);

        boolean systemAdmin = user.isAdmin();
        String memberRole = spaceMemberRole(target.spaceId(), user.id());
        boolean activeMember = memberRole != null;
        // A page owner is protected from page-level downgrade while they remain an active
        // member of the page's space. Removal from a space or a cross-space move must not
        // carry old ownership into a private space as an access grant (AC-28 / AC-29).
        boolean owner = activeMember && target.ownerId() == user.id();

        Map<Integer, PagePermissionResolver.Explicit> explicit = new HashMap<>();
        boolean pageExplicit = false;
        boolean pageIncludeDescendants = false;
        if (activeMember && !systemAdmin && !owner && !"admin".equals(memberRole)) {
            List<Map<String, Object>> own = jdbc.queryForList(
                    "SELECT role,include_descendants FROM page_permissions WHERE page_id=? AND user_id=?",
                    pageId, user.id());
            if (!own.isEmpty()) {
                Map<String, Object> row = own.get(0);
                PageRole role = PageRole.fromLabel(String.valueOf(row.get("role")));
                if (role != null) {
                    explicit.put(pageId, new PagePermissionResolver.Explicit(role,
                            ((Number) row.get("include_descendants")).intValue() == 1));
                    pageExplicit = true;
                    pageIncludeDescendants = ((Number) row.get("include_descendants")).intValue() == 1;
                }
            }
        }

        Map<Integer, Integer> parentByPage = new HashMap<>();
        parentByPage.put(pageId, target.parentId());
        if (activeMember && !systemAdmin && !owner && !"admin".equals(memberRole) && !pageExplicit) {
            Integer parentId = target.parentId();
            while (parentId != null) {
                List<Map<String, Object>> rows = jdbc.queryForList(
                        "SELECT p.parent_id,pp.role,pp.include_descendants" +
                                " FROM pages p LEFT JOIN page_permissions pp" +
                                " ON pp.page_id=p.id AND pp.user_id=?" +
                                " WHERE p.id=? AND p.deleted_at IS NULL",
                        user.id(), parentId);
                if (rows.isEmpty()) break;
                Map<String, Object> row = rows.get(0);
                Integer next = row.get("parent_id") == null ? null : ((Number) row.get("parent_id")).intValue();
                parentByPage.put(parentId, next);
                if (row.get("role") != null && ((Number) row.get("include_descendants")).intValue() == 1) {
                    PageRole role = PageRole.fromLabel(String.valueOf(row.get("role")));
                    if (role != null && !explicit.containsKey(parentId)) {
                        explicit.put(parentId, new PagePermissionResolver.Explicit(role, true));
                    }
                }
                parentId = next;
            }
        }

        PagePermissionResolver.Result resolved = PagePermissionResolver.resolve(
                pageId, user.id(), systemAdmin, owner, activeMember, memberRole, target.visibility(),
                explicit, parentByPage);
        return new Resolution(pageId, target.spaceId(), target.ownerId(), resolved.role(), resolved.source(),
                resolved.inheritedFromPageId(), pageExplicit, pageIncludeDescendants,
                systemAdmin, owner, activeMember && "admin".equals(memberRole), activeMember);
    }

    /** Compatibility path for databases/tests that predate the new permission tables. */
    private Resolution resolveLegacy(PageTarget target, User user) {
        if (!user.active()) {
            return new Resolution(target.id(), target.spaceId(), target.ownerId(), PageRole.NONE,
                    PagePermissionResolver.Source.NONE, null, false, false,
                    false, false, false, false);
        }
        if (user.isAdmin()) {
            return new Resolution(target.id(), target.spaceId(), target.ownerId(), PageRole.MANAGE,
                    PagePermissionResolver.Source.SYSTEM_ADMIN, null, false, false,
                    true, false, false, false);
        }
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT s.visibility,sm.role memberRole FROM spaces s" +
                        " LEFT JOIN space_members sm ON sm.space_id=s.id AND sm.user_id=?" +
                        " WHERE s.id=?", user.id(), target.spaceId());
        if (rows.isEmpty()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "SPACE_NOT_FOUND", "知识空间不存在");
        }
        Map<String, Object> row = rows.get(0);
        String memberRole = row.get("memberRole") == null ? null : String.valueOf(row.get("memberRole"));
        String visibility = row.get("visibility") == null ? null : String.valueOf(row.get("visibility"));
        boolean member = memberRole != null;
        PageRole role;
        PagePermissionResolver.Source source;
        if (member) {
            role = switch (memberRole) {
                case "admin" -> PageRole.MANAGE;
                case "editor" -> PageRole.EDIT;
                default -> PageRole.READ;
            };
            source = memberRole.equals("admin")
                    ? PagePermissionResolver.Source.SPACE_ADMIN : PagePermissionResolver.Source.SPACE;
        } else if ("public".equals(visibility)) {
            role = PageRole.READ;
            source = PagePermissionResolver.Source.PUBLIC;
        } else {
            role = PageRole.NONE;
            source = PagePermissionResolver.Source.NONE;
        }
        return new Resolution(target.id(), target.spaceId(), target.ownerId(),
                role, source, null, false, false,
                false, false, member && "admin".equals(memberRole), member);
    }

    public PageTarget target(int pageId, boolean includeDeleted) {
        boolean hasOwner = permissionSchemaReady();
        String sql = hasOwner
                ? "SELECT p.id,p.public_id,p.space_id,p.parent_id,COALESCE(p.owner_id,p.created_by) owner_id," +
                " p.deleted_at,s.visibility FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=?"
                : "SELECT p.id,p.public_id,p.space_id,p.parent_id,0 owner_id,p.deleted_at,s.visibility" +
                " FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id=?";
        List<PageTarget> rows = jdbc.query(sql, (rs, n) -> new PageTarget(
                rs.getInt("id"), rs.getString("public_id"), rs.getInt("space_id"),
                rs.getObject("parent_id", Integer.class), rs.getInt("owner_id"),
                rs.getTimestamp("deleted_at") != null, rs.getString("visibility")), pageId);
        if (rows.isEmpty()) {
            throw ApiException.pageNotFound();
        }
        PageTarget target = rows.get(0);
        if (target.deleted() && !includeDeleted) {
            throw ApiException.pageNotFound();
        }
        return target;
    }

    public boolean canRead(int pageId, User user) {
        return canRead(pageId, user, false);
    }

    public boolean canReadIncludingDeleted(int pageId, User user) {
        return canRead(pageId, user, true);
    }

    private boolean canRead(int pageId, User user, boolean includeDeleted) {
        try {
            return resolve(pageId, user, includeDeleted).role().atLeast(PageRole.READ);
        } catch (ApiException ex) {
            if (ex.status() == HttpStatus.NOT_FOUND) return false;
            throw ex;
        }
    }

    public boolean canRead(int pageId, int userId) {
        User user = userById(userId);
        return user != null && canRead(pageId, user);
    }

    public boolean canEdit(int pageId, User user) {
        try {
            return resolve(pageId, user).role().atLeast(PageRole.EDIT);
        } catch (ApiException ex) {
            if (ex.status() == HttpStatus.NOT_FOUND) return false;
            throw ex;
        }
    }

    public boolean canEditIncludingDeleted(int pageId, User user) {
        try {
            return resolveIncludingDeleted(pageId, user).role().atLeast(PageRole.EDIT);
        } catch (ApiException ex) {
            if (ex.status() == HttpStatus.NOT_FOUND) return false;
            throw ex;
        }
    }

    public Resolution require(int pageId, User user, PageRole minimum) {
        Resolution resolution = resolve(pageId, user);
        if (!resolution.role().atLeast(minimum)) denied(resolution, minimum, null);
        return resolution;
    }

    public Resolution requireIncludingDeleted(int pageId, User user, PageRole minimum) {
        Resolution resolution = resolveIncludingDeleted(pageId, user);
        if (!resolution.role().atLeast(minimum)) denied(resolution, minimum, null);
        return resolution;
    }

    public Resolution requireRead(int pageId, User user) {
        return require(pageId, user, PageRole.READ);
    }

    public Resolution requireEdit(int pageId, User user) {
        return require(pageId, user, PageRole.EDIT);
    }

    public Resolution requireManage(int pageId, User user) {
        return require(pageId, user, PageRole.MANAGE);
    }

    public Resolution requireAction(int pageId, User user, Action action) {
        Resolution resolution = resolve(pageId, user);
        PageRole threshold = threshold(settings(pageId).settings(), action);
        if (!resolution.role().atLeast(threshold)) {
            if (resolution.role() == PageRole.NONE) {
                throw new ApiException(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS", "你无权访问该文档");
            }
            throw new ApiException(HttpStatus.FORBIDDEN, action.code, action.message);
        }
        return resolution;
    }

    public boolean actionAllowed(int pageId, User user, Action action) {
        try {
            Resolution resolution = resolve(pageId, user);
            return resolution.role().atLeast(threshold(settings(pageId).settings(), action));
        } catch (ApiException ex) {
            if (ex.status() == HttpStatus.NOT_FOUND || ex.status() == HttpStatus.FORBIDDEN) return false;
            throw ex;
        }
    }

    public boolean canViewAudience(int pageId, User user) {
        try {
            Resolution resolution = resolve(pageId, user);
            return resolution.role().atLeast(settings(pageId).settings().audienceMinRole());
        } catch (ApiException ex) {
            if (ex.status() == HttpStatus.NOT_FOUND || ex.status() == HttpStatus.FORBIDDEN) return false;
            throw ex;
        }
    }

    public SettingsState settings(int pageId) {
        if (!settingsTableReady()) return new SettingsState(PagePermissionSettings.defaults(), null, false);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT copy_min_role,export_min_role,comment_min_role,collaborator_min_role,audience_min_role,updated_at" +
                        " FROM page_permission_settings WHERE page_id=?",
                pageId);
        if (rows.isEmpty()) return new SettingsState(PagePermissionSettings.defaults(), null, false);
        Map<String, Object> row = rows.get(0);
        PagePermissionSettings defaults = PagePermissionSettings.defaults();
        PageRole copy = orDefault(PageRole.fromLabel(String.valueOf(row.get("copy_min_role"))), defaults.copyMinRole());
        PageRole export = orDefault(PageRole.fromLabel(String.valueOf(row.get("export_min_role"))), defaults.exportMinRole());
        PageRole comment = orDefault(PageRole.fromLabel(String.valueOf(row.get("comment_min_role"))), defaults.commentMinRole());
        PageRole collaborator = orDefault(PageRole.fromLabel(String.valueOf(row.get("collaborator_min_role"))),
                defaults.collaboratorMinRole());
        PageRole audience = orDefault(PageRole.fromLabel(String.valueOf(row.get("audience_min_role"))), defaults.audienceMinRole());
        Object updated = row.get("updated_at");
        Timestamp timestamp = updated instanceof Timestamp ts ? ts : null;
        return new SettingsState(new PagePermissionSettings(copy, export, comment, collaborator, audience),
                timestamp, true);
    }

    private static PageRole threshold(PagePermissionSettings settings, Action action) {
        return switch (action) {
            case COPY -> settings.copyMinRole();
            case EXPORT -> settings.exportMinRole();
            case COMMENT -> settings.commentMinRole();
            case COLLABORATOR -> settings.collaboratorMinRole();
        };
    }

    private void denied(Resolution resolution, PageRole minimum, Action action) {
        if (resolution.role() == PageRole.NONE) {
            throw new ApiException(HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS", "你无权访问该文档");
        }
        if (action != null) {
            throw new ApiException(HttpStatus.FORBIDDEN, action.code, action.message);
        }
        if (minimum == PageRole.MANAGE) {
            throw new ApiException(HttpStatus.FORBIDDEN, "MANAGER_REQUIRED", "需要页面管理权限");
        }
        throw new ApiException(HttpStatus.FORBIDDEN, "PAGE_EDIT_REQUIRED", "需要页面编辑权限");
    }

    private String spaceMemberRole(int spaceId, int userId) {
        List<String> roles = jdbc.queryForList(
                "SELECT role FROM space_members WHERE space_id=? AND user_id=?", String.class, spaceId, userId);
        return roles.isEmpty() ? null : roles.get(0);
    }

    private User userById(int userId) {
        List<User> users = jdbc.query(
                "SELECT u.id,u.username,u.name,u.role,COALESCE(d.name,u.department,'') department,u.active" +
                        " FROM users u LEFT JOIN departments d ON d.id=u.department_id" +
                        " WHERE u.id=? AND u.active=1",
                (rs, n) -> User.from(rs), userId);
        return users.isEmpty() ? null : users.get(0);
    }

    private boolean permissionSchemaReady() {
        if (Boolean.TRUE.equals(permissionSchemaReady)) return true;
        Integer ready = jdbc.queryForObject(
                "SELECT (SELECT COUNT(*) FROM information_schema.TABLES" +
                        " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='page_permissions')>0" +
                        " AND (SELECT COUNT(*) FROM information_schema.COLUMNS" +
                        " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pages' AND COLUMN_NAME='owner_id')>0" +
                        " AND (SELECT COUNT(*) FROM information_schema.COLUMNS" +
                        " WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='pages' AND COLUMN_NAME='created_by')>0",
                Integer.class);
        boolean isReady = ready != null && ready == 1;
        if (isReady) permissionSchemaReady = true;
        return isReady;
    }

    private boolean settingsTableReady() {
        if (Boolean.TRUE.equals(settingsTableReady)) return true;
        boolean isReady = tableExists("page_permission_settings");
        if (isReady) settingsTableReady = true;
        return isReady;
    }

    private boolean tableExists(String table) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
                Integer.class, table);
        return count != null && count > 0;
    }

    private boolean hasColumn(String table, String column) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()" +
                        " AND TABLE_NAME=? AND COLUMN_NAME=?",
                Integer.class, table, column);
        return count != null && count > 0;
    }

    private static PageRole orDefault(PageRole value, PageRole fallback) {
        return value == null || value == PageRole.NONE ? fallback : value;
    }
}
