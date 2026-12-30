package com.zhixu.kb.space;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.PublicId;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;

/**
 * Resolves a user's role in a space. System admins act as space admins everywhere;
 * signed-in non-members get reader access to public spaces.
 */
@Component
public class SpaceAccess {
    public enum Role { reader, editor, admin }

    public record SpaceRef(int id, String publicId) {}

    /** SQL predicate over alias {@code s}; bind {@link #params(User)} after it. */
    public static final String VISIBLE = "(?=1 OR s.visibility='public' OR EXISTS(SELECT 1 FROM space_members m WHERE m.space_id=s.id AND m.user_id=?))";

    private final JdbcTemplate jdbc;

    public SpaceAccess(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public static Object[] params(User user) {
        return new Object[]{user.isAdmin() ? 1 : 0, user.id()};
    }

    /** Resolves a public key or a legacy numeric id. */
    public SpaceRef refByKey(String key) {
        if (PublicId.isNumeric(key)) {
            List<SpaceRef> rows = jdbc.query("SELECT id,public_id FROM spaces WHERE id=?",
                    (rs, n) -> new SpaceRef(rs.getInt("id"), rs.getString("public_id")),
                    Integer.parseInt(key));
            if (rows.isEmpty()) throw spaceNotFound();
            return rows.get(0);
        }
        List<SpaceRef> rows = jdbc.query("SELECT id,public_id FROM spaces WHERE public_id=?",
                (rs, n) -> new SpaceRef(rs.getInt("id"), rs.getString("public_id")), key);
        if (rows.isEmpty()) throw spaceNotFound();
        return rows.get(0);
    }

    public int idByKey(String key) {
        return refByKey(key).id();
    }

    public String publicId(int spaceId) {
        return jdbc.queryForObject("SELECT public_id FROM spaces WHERE id=?", String.class, spaceId);
    }

    /** Returns whether a live space is visible to the user without revealing why it is not. */
    public boolean visible(int spaceId, User user) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM spaces s WHERE s.id=? AND " + VISIBLE,
                Integer.class, concat(spaceId, params(user)));
        return count != null && count > 0;
    }

    /** Directory/context access: invisible and nonexistent spaces deliberately look identical. */
    public void requireVisible(int spaceId, User user) {
        if (!visible(spaceId, user)) {
            throw spaceNotFound();
        }
    }

    /** Returns null when the user cannot see the space. Throws 404 if the space does not exist. */
    public Role roleOf(int spaceId, User user) {
        List<String> visibility = jdbc.queryForList("SELECT visibility FROM spaces WHERE id=?", String.class, spaceId);
        if (visibility.isEmpty()) throw spaceNotFound();
        if (user.isAdmin()) return Role.admin;
        List<String> member = jdbc.queryForList("SELECT role FROM space_members WHERE space_id=? AND user_id=?", String.class, spaceId, user.id());
        if (!member.isEmpty()) return Role.valueOf(member.get(0));
        return "public".equals(visibility.get(0)) ? Role.reader : null;
    }

    public Role require(int spaceId, User user, Role minimum) {
        Role role = roleOf(spaceId, user);
        if (role == null) throw ApiException.forbidden("你不是该知识空间的成员");
        if (role.ordinal() < minimum.ordinal())
            throw ApiException.forbidden(minimum == Role.admin ? "需要空间管理员权限" : "你在该空间只有阅读权限");
        return role;
    }

    private static Object[] concat(int first, Object[] rest) {
        Object[] result = new Object[rest.length + 1];
        result[0] = first;
        System.arraycopy(rest, 0, result, 1, rest.length);
        return result;
    }

    private static ApiException spaceNotFound() {
        return new ApiException(HttpStatus.NOT_FOUND, "SPACE_NOT_FOUND", "知识空间不存在");
    }
}
