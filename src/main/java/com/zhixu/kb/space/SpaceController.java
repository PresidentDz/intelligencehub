package com.zhixu.kb.space;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.board.BoardCleanupService;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Db;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.common.PublicId;
import com.zhixu.kb.page.PageAccessService;
import com.zhixu.kb.page.PageLiveService;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping("/api/spaces")
public class SpaceController {
    private static final Set<String> VISIBILITY = Set.of("private", "public");
    private static final Set<String> ROLES = Set.of("admin", "editor", "reader");

    private final JdbcTemplate jdbc;
    private final SpaceAccess access;
    private final BoardCleanupService boards;
    private final PageAccessService pageAccess;
    private final PageLiveService liveEvents;

    public SpaceController(JdbcTemplate jdbc, SpaceAccess access, BoardCleanupService boards,
                           PageAccessService pageAccess, PageLiveService liveEvents) {
        this.jdbc = jdbc;
        this.access = access;
        this.boards = boards;
        this.pageAccess = pageAccess;
        this.liveEvents = liveEvents;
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

    @GetMapping
    Map<String, Object> list(User user) {
        List<Map<String, Object>> spaces = jdbc.queryForList(
                "SELECT s.id,s.public_id publicId,s.name,s.description,s.icon,s.visibility,s.created_at createdAt," +
                        " (SELECT role FROM space_members m WHERE m.space_id=s.id AND m.user_id=?) memberRole," +
                        " (SELECT COUNT(*) FROM pages p WHERE p.space_id=s.id AND p.deleted_at IS NULL) pageCount" +
                        " FROM spaces s WHERE " + SpaceAccess.VISIBLE + " ORDER BY s.name",
                concat(new Object[]{user.id()}, SpaceAccess.params(user)));
        for (Map<String, Object> s : spaces) s.put("myRole", effectiveRole(user, (String) s.remove("memberRole")));
        return Map.of("spaces", spaces);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    Map<String, Object> create(@RequestBody Map<String, Object> body, User user) {
        String name = Input.required(body, "name", 80, "空间名称不能为空");
        int id = insertSpace(name, Input.text(body, "description", 500).trim(), icon(body),
                Input.oneOf(body, "visibility", "private", VISIBILITY), user.id());
        jdbc.update("INSERT INTO space_members(space_id,user_id,role) VALUES(?,?,'admin')", id, user.id());
        return Map.of("space", get(id, user));
    }

    @GetMapping("/{id}")
    Map<String, Object> detail(@PathVariable String id, User user) {
        int spaceId = access.idByKey(id);
        access.require(spaceId, user, Role.reader);
        return Map.of("space", get(spaceId, user));
    }

    @PutMapping("/{id}")
    Map<String, Object> update(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        int spaceId = access.idByKey(id);
        access.require(spaceId, user, Role.admin);
        String previousVisibility = jdbc.queryForObject(
                "SELECT visibility FROM spaces WHERE id=?", String.class, spaceId);
        String visibility = Input.oneOf(body, "visibility", "private", VISIBILITY);
        jdbc.update("UPDATE spaces SET name=?,description=?,icon=?,visibility=? WHERE id=?",
                Input.required(body, "name", 80, "空间名称不能为空"), Input.text(body, "description", 500).trim(), icon(body),
                visibility, spaceId);
        if (!Objects.equals(previousVisibility, visibility))
            afterCommit(() -> liveEvents.revokeSpace(spaceId));
        return Map.of("space", get(spaceId, user));
    }

    @DeleteMapping("/{id}")
    @Transactional
    Map<String, Object> delete(@PathVariable String id, User user) {
        int spaceId = access.idByKey(id);
        access.require(spaceId, user, Role.admin);
        // Flatten the tree first so the space→pages cascade stays one level deep.
        jdbc.update("UPDATE pages SET parent_id=NULL WHERE space_id=?", spaceId);
        // A board is a block of a page, and its objects form a tree. The database refuses to
        // delete a group before its members, so the objects are removed here, the members
        // first, and only then are the boards deleted. This is the same cleanup a page purge
        // does (PRD §6.1).
        boards.purgePages(jdbc.queryForList("SELECT id FROM pages WHERE space_id=?", Integer.class, spaceId));
        jdbc.update("DELETE FROM spaces WHERE id=?", spaceId);
        afterCommit(() -> liveEvents.revokeSpace(spaceId));
        return Map.of("ok", true);
    }

    @GetMapping("/{id}/members")
    Map<String, Object> members(@PathVariable String id, User user) {
        int spaceId = access.idByKey(id);
        access.require(spaceId, user, Role.reader);
        return Map.of("members", jdbc.queryForList(
                "SELECT u.id,u.username,u.name,COALESCE(d.name,u.department,'') department,m.role"
                        + " FROM space_members m JOIN users u ON u.id=m.user_id"
                        + " LEFT JOIN departments d ON d.id=u.department_id" +
                        " WHERE m.space_id=? ORDER BY CASE m.role WHEN 'admin' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.name", spaceId));
    }

    /** Adds a member or changes their role. */
    @PutMapping("/{id}/members/{userId}")
    @Transactional
    Map<String, Object> setMember(@PathVariable String id, @PathVariable int userId, @RequestBody Map<String, Object> body, User user) {
        int spaceId = access.idByKey(id);
        access.require(spaceId, user, Role.admin);
        String role = Input.oneOf(body, "role", "reader", ROLES);
        Integer exists = jdbc.queryForObject("SELECT COUNT(*) FROM users WHERE id=? AND active=1", Integer.class, userId);
        if (exists == null || exists == 0) throw ApiException.notFound("用户不存在或已停用");
        List<String> oldRoles = jdbc.queryForList(
                "SELECT role FROM space_members WHERE space_id=? AND user_id=?", String.class, spaceId, userId);
        jdbc.update("INSERT INTO space_members(space_id,user_id,role) VALUES(?,?,?) ON DUPLICATE KEY UPDATE role=?",
                spaceId, userId, role, role);
        ensureAdminRemains(spaceId);
        if (oldRoles.isEmpty() || !role.equals(oldRoles.get(0)))
            afterCommit(() -> liveEvents.revokeUserInSpace(spaceId, userId));
        return Map.of("ok", true);
    }

    @DeleteMapping("/{id}/members/{userId}")
    @Transactional
    Map<String, Object> removeMember(@PathVariable String id, @PathVariable int userId, User user) {
        int spaceId = access.idByKey(id);
        if (userId != user.id()) access.require(spaceId, user, Role.admin);
        jdbc.update("DELETE pp FROM page_permissions pp JOIN pages p ON p.id=pp.page_id" +
                " WHERE p.space_id=? AND pp.user_id=?", spaceId, userId);
        jdbc.update("DELETE FROM space_members WHERE space_id=? AND user_id=?", spaceId, userId);
        ensureAdminRemains(spaceId);
        afterCommit(() -> liveEvents.revokeUserInSpace(spaceId, userId));
        return Map.of("ok", true);
    }

    /** Flat page list; the client builds the tree from parentId and position. */
    @GetMapping("/{id}/pages")
    Map<String, Object> pages(@PathVariable String id, User user) {
        int spaceId = access.idByKey(id);
        access.require(spaceId, user, Role.reader);
        List<Map<String, Object>> candidates = jdbc.queryForList(
                "SELECT p.id,p.public_id publicId,p.parent_id parentId,p.title,p.icon,p.position," +
                        " COALESCE(p.owner_id,p.created_by) ownerId,o.name ownerName" +
                        " FROM pages p LEFT JOIN users o ON o.id=COALESCE(p.owner_id,p.created_by)" +
                        " WHERE p.space_id=? AND p.deleted_at IS NULL ORDER BY p.position,p.id", spaceId);
        Map<Integer, Map<String, Object>> byId = new HashMap<>();
        for (Map<String, Object> row : candidates)
            byId.put(((Number) row.get("id")).intValue(), row);
        Set<Integer> readable = new HashSet<>();
        for (Map<String, Object> row : candidates) {
            int pageId = ((Number) row.get("id")).intValue();
            if (pageAccess.canRead(pageId, user)) readable.add(pageId);
        }
        List<Map<String, Object>> pages = new ArrayList<>();
        for (Map<String, Object> row : candidates) {
            int pageId = ((Number) row.get("id")).intValue();
            if (!readable.contains(pageId)) continue;
            Integer originalParent = row.get("parentId") == null ? null : ((Number) row.get("parentId")).intValue();
            Map<String, Object> item = new LinkedHashMap<>(row);
            Integer visibleParent = originalParent;
            while (visibleParent != null && !readable.contains(visibleParent)) {
                Map<String, Object> parent = byId.get(visibleParent);
                visibleParent = parent == null || parent.get("parentId") == null
                        ? null : ((Number) parent.get("parentId")).intValue();
            }
            item.put("parentId", visibleParent);
            pages.add(item);
        }
        return Map.of("pages", pages);
    }

    private int insertSpace(String name, String description, String icon, String visibility, int userId) {
        for (int attempt = 0; ; attempt++) {
            try {
                return Db.insert(jdbc, "INSERT INTO spaces(public_id,name,description,icon,visibility,created_by) VALUES(?,?,?,?,?,?)",
                        PublicId.generate(), name, description, icon, visibility, userId);
            } catch (DuplicateKeyException e) {
                if (attempt >= 4) throw e;
            }
        }
    }

    private void ensureAdminRemains(int spaceId) {
        Integer admins = jdbc.queryForObject("SELECT COUNT(*) FROM space_members WHERE space_id=? AND role='admin'", Integer.class, spaceId);
        if (admins == null || admins == 0) throw ApiException.badRequest("空间至少需要保留一位管理员");
    }

    private Map<String, Object> get(int id, User user) {
        Map<String, Object> s = jdbc.queryForMap(
                "SELECT s.id,s.public_id publicId,s.name,s.description,s.icon,s.visibility,s.created_at createdAt FROM spaces s WHERE s.id=?", id);
        s.put("myRole", access.roleOf(id, user).name());
        return s;
    }

    private static String effectiveRole(User user, String memberRole) {
        if (user.isAdmin()) return "admin";
        return memberRole != null ? memberRole : "reader";
    }

    private static String icon(Map<String, Object> body) {
        String icon = Input.text(body, "icon", 16).trim();
        return icon.isEmpty() ? "📘" : icon;
    }

    private static Object[] concat(Object[] a, Object[] b) {
        Object[] r = Arrays.copyOf(a, a.length + b.length);
        System.arraycopy(b, 0, r, a.length, b.length);
        return r;
    }
}
