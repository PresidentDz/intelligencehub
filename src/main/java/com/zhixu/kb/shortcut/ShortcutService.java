package com.zhixu.kb.shortcut;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Db;
import com.zhixu.kb.page.PageAccessService;
import com.zhixu.kb.space.SpaceAccess;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Personal shortcuts pinned to the sidebar.
 *
 * <p>Everything is scoped to the signed-in user: no endpoint accepts a user id and no query
 * ever returns another account's rows. The readability of a target always follows the
 * target's own current permissions (see {@link SpaceAccess}) — an entry whose target
 * became unreachable keeps its slot and is only flagged, never expanded.
 */
@Service
public class ShortcutService {
    /** At most this many shortcuts per user (product decision Q1). */
    public static final int MAX_ITEMS = 20;

    public static final String PAGE = "page";
    public static final String SPACE = "space";

    /** One row of the sidebar list. Carries no body text, ever. */
    public record Item(int id, String targetType, int targetId, String targetKey, String title, String icon,
                       Integer spaceId, String spaceName, String spaceIcon, int position, String status,
                       String createdAt) {}

    /** Result of pinning a target: {@code created} is false when the target was already pinned. */
    public record AddResult(Item item, boolean created) {}

    private final JdbcTemplate jdbc;
    private final SpaceAccess access;
    private final PageAccessService pageAccess;

    public ShortcutService(JdbcTemplate jdbc, SpaceAccess access, PageAccessService pageAccess) {
        this.jdbc = jdbc;
        this.access = access;
        this.pageAccess = pageAccess;
    }

    /** The signed-in user's shortcuts, ordered by the position they arranged themselves. */
    public List<Item> list(User user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,page_id pageId,space_id spaceId,position,"
                        + "DATE_FORMAT(created_at,'%Y-%m-%d %H:%i:%s') createdAt"
                        + " FROM shortcuts WHERE user_id=? ORDER BY position,id",
                user.id());
        if (rows.isEmpty()) return List.of();

        List<Integer> pageIds = new ArrayList<>();
        List<Integer> spaceIds = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            Integer pageId = (Integer) row.get("pageId");
            if (pageId != null) pageIds.add(pageId);
            else spaceIds.add((Integer) row.get("spaceId"));
        }
        Map<Integer, Map<String, Object>> pages = pageTargets(pageIds, user);
        Map<Integer, Map<String, Object>> spaces = spaceTargets(spaceIds, user);

        List<Item> items = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            Integer pageId = (Integer) row.get("pageId");
            Integer spaceId = (Integer) row.get("spaceId");
            int id = ((Number) row.get("id")).intValue();
            int position = ((Number) row.get("position")).intValue();
            String createdAt = String.valueOf(row.get("createdAt"));
            if (pageId != null) {
                Map<String, Object> target = pages.get(pageId);
                // A hard purge or a deleted space cascades the shortcut row away, so the
                // page is normally still there; skip anything that vanished meanwhile.
                if (target == null) continue;
                boolean deleted = target.get("deletedAt") != null;
                if (pageAccess.canReadIncludingDeleted(pageId, user) == false) continue;
                String status = deleted ? "deleted" : "ok";
                items.add(new Item(id, PAGE, pageId, String.valueOf(target.get("publicKey")),
                        String.valueOf(target.get("title")), String.valueOf(target.get("icon")),
                        ((Number) target.get("spaceId")).intValue(), String.valueOf(target.get("spaceName")),
                        String.valueOf(target.get("spaceIcon")), position, status, createdAt));
            } else {
                Map<String, Object> target = spaces.get(spaceId);
                if (target == null) continue;
                String status = visible(target) ? "ok" : "forbidden";
                items.add(new Item(id, SPACE, spaceId, String.valueOf(target.get("publicKey")), String.valueOf(target.get("name")),
                        String.valueOf(target.get("icon")), spaceId, "", "", position, status, createdAt));
            }
        }
        return items;
    }

    /**
 * Pins a target. Pinning is idempotent: a target that is already pinned returns the
 * existing entry instead of creating a second one.
 */
    public AddResult add(String targetType, int targetId, User user) {
        if (PAGE.equals(targetType)) {
            Map<String, Object> target = pageTarget(targetId);
            if (target.get("deletedAt") != null) throw ApiException.badRequest("目标已被删除，无法固定");
            if (!pageAccess.canRead(targetId, user)) throw ApiException.forbidden("你无权访问该目标");
            Integer existing = existing(user.id(), PAGE, targetId);
            if (existing != null) return new AddResult(item(user, existing), false);
            enforceLimit(user.id());
            int position = nextPosition(user.id());
            int id = Db.insert(jdbc, "INSERT INTO shortcuts(user_id,page_id,space_id,position) VALUES(?,?,NULL,?)",
                    user.id(), targetId, position);
            return new AddResult(item(user, id), true);
        }
        if (spaceTarget(targetId) == null) throw ApiException.notFound("快捷方式目标不存在");
        if (!readable(targetId, user)) throw ApiException.forbidden("你无权访问该目标");
        Integer existing = existing(user.id(), SPACE, targetId);
        if (existing != null) return new AddResult(item(user, existing), false);
        enforceLimit(user.id());
        int position = nextPosition(user.id());
        int id = Db.insert(jdbc, "INSERT INTO shortcuts(user_id,page_id,space_id,position) VALUES(?,NULL,?,?)",
                user.id(), targetId, position);
        return new AddResult(item(user, id), true);
    }

    /** Removes one of the caller's own shortcuts. The target page or space is untouched. */
    public void remove(int id, User user) {
        int removed = jdbc.update("DELETE FROM shortcuts WHERE id=? AND user_id=?", id, user.id());
        if (removed == 0) throw ApiException.notFound("快捷方式不存在");
    }

    /**
 * Rewrites the order. The given ids come first in the given order; shortcuts the caller
 * left out keep their relative order behind them. Unknown or foreign ids are rejected.
     */
    public void reorder(List<Integer> ids, User user) {
        if (ids == null || ids.isEmpty()) throw ApiException.badRequest("参数无效");
        Set<Integer> wanted = new HashSet<>();
        for (Integer id : ids) {
            if (id == null || id <= 0 || !wanted.add(id)) throw ApiException.badRequest("参数无效");
        }
        List<Integer> owned = jdbc.queryForList(
                "SELECT id FROM shortcuts WHERE user_id=? ORDER BY position,id", Integer.class, user.id());
        for (Integer id : wanted)
            if (!owned.contains(id)) throw ApiException.badRequest("包含不属于当前用户的快捷方式");

        List<Integer> order = new ArrayList<>(ids);
        for (Integer id : owned) if (!wanted.contains(id)) order.add(id);
        for (int index = 0; index < order.size(); index++)
            jdbc.update("UPDATE shortcuts SET position=? WHERE id=? AND user_id=?", index, order.get(index), user.id());
    }

    /** Reads one entry back so a response always shows the stored order and status. */
    private Item item(User user, int id) {
        for (Item item : list(user)) if (item.id() == id) return item;
        throw ApiException.notFound("快捷方式不存在");
    }

    private void enforceLimit(int userId) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM shortcuts WHERE user_id=?", Integer.class, userId);
        if (count != null && count >= MAX_ITEMS)
            throw ApiException.badRequest("快捷方式数量已达上限（" + MAX_ITEMS + "）");
    }

    private int nextPosition(int userId) {
        Integer position = jdbc.queryForObject(
                "SELECT COALESCE(MAX(position),-1)+1 FROM shortcuts WHERE user_id=?", Integer.class, userId);
        return position == null ? 0 : position;
    }

    private Integer existing(int userId, String targetType, int targetId) {
        String sql = PAGE.equals(targetType)
                ? "SELECT id FROM shortcuts WHERE user_id=? AND page_id=? AND space_id IS NULL"
                : "SELECT id FROM shortcuts WHERE user_id=? AND space_id=? AND page_id IS NULL";
        List<Integer> rows = jdbc.queryForList(sql, Integer.class, userId, targetId);
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** One target page plus the visibility of its space for the given user. */
    private Map<String, Object> pageTarget(int pageId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id,space_id spaceId,deleted_at deletedAt FROM pages WHERE id=?", pageId);
        if (rows.isEmpty()) throw ApiException.notFound("快捷方式目标不存在");
        return rows.get(0);
    }

    /** One target space; null when it does not exist. */
    private Map<String, Object> spaceTarget(int spaceId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id FROM spaces WHERE id=?", spaceId);
        if (rows.isEmpty()) return null;
        return rows.get(0);
    }

    /** True when the user may read the target's space; system admins always may. */
    private boolean readable(int spaceId, User user) {
        return access.roleOf(spaceId, user) != null;
    }

    private Map<Integer, Map<String, Object>> pageTargets(List<Integer> ids, User user) {
        if (ids.isEmpty()) return Map.of();
        String sql = "SELECT p.id,p.public_id publicKey,p.title,p.icon,p.deleted_at deletedAt,p.space_id spaceId,"
                + "s.name spaceName,s.icon spaceIcon,(" + SpaceAccess.VISIBLE + ") visible"
                + " FROM pages p JOIN spaces s ON s.id=p.space_id WHERE p.id IN (" + placeholders(ids.size()) + ")";
        Map<Integer, Map<String, Object>> result = new LinkedHashMap<>();
        for (Map<String, Object> row : jdbc.queryForList(sql, concat(SpaceAccess.params(user), ids)))
            result.put(((Number) row.get("id")).intValue(), row);
        return result;
    }

    private Map<Integer, Map<String, Object>> spaceTargets(List<Integer> ids, User user) {
        if (ids.isEmpty()) return Map.of();
        String sql = "SELECT s.id,s.public_id publicKey,s.name,s.icon,s.visibility,(" + SpaceAccess.VISIBLE + ") visible"
                + " FROM spaces s WHERE s.id IN (" + placeholders(ids.size()) + ")";
        Map<Integer, Map<String, Object>> result = new LinkedHashMap<>();
        for (Map<String, Object> row : jdbc.queryForList(sql, concat(SpaceAccess.params(user), ids)))
            result.put(((Number) row.get("id")).intValue(), row);
        return result;
    }

    /** Mirrors {@link SpaceAccess.VISIBLE}: system admins, public spaces and members see it. */
    private static boolean visible(Map<String, Object> target) {
        Object value = target.get("visible");
        return value instanceof Number number && number.intValue() == 1;
    }

    private static String placeholders(int count) {
        return String.join(",", java.util.Collections.nCopies(count, "?"));
    }

    /** Flattens the bind values; a collection must not be passed as a single parameter. */
    private static Object[] concat(Object[] head, Collection<?> tail) {
        Object[] all = new Object[head.length + tail.size()];
        System.arraycopy(head, 0, all, 0, head.length);
        int index = head.length;
        for (Object value : tail) all[index++] = value;
        return all;
    }
}
