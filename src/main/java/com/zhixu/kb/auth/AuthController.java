package com.zhixu.kb.auth;

import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.common.PublicId;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final AuthService auth;
    private final JdbcTemplate jdbc;

    public AuthController(AuthService auth, JdbcTemplate jdbc) {
        this.auth = auth;
        this.jdbc = jdbc;
    }

    /** Public endpoint: returns {"user": null} when not signed in. Also accepts a Bearer token. */
    @GetMapping("/me")
    Map<String, Object> me(HttpServletRequest request) {
        User user = auth.resolve(AuthInterceptor.token(request));
        if (user == null) {
            AuthService.TokenAuth token = auth.resolveApiToken(AuthInterceptor.bearerToken(request));
            if (token != null) user = token.user();
        }
        Map<String, Object> result = new HashMap<>();
        result.put("user", user);
        return result;
    }

    @PostMapping("/login")
    Map<String, Object> login(@RequestBody Map<String, Object> body, HttpServletRequest request, HttpServletResponse response) {
        String token = auth.login(Input.text(body, "username", 80), Input.text(body, "password", 1000));
        response.addHeader("Set-Cookie", cookie(token, AuthService.SESSION_SECONDS, request));
        return Map.of("user", auth.resolve(token));
    }

    @PostMapping("/logout")
    Map<String, Object> logout(HttpServletRequest request, HttpServletResponse response) {
        auth.logout(AuthInterceptor.token(request));
        response.addHeader("Set-Cookie", cookie("", 0, request));
        return Map.of("ok", true);
    }

    /**
     * Self-service password change from the personal center. Only a browser session may call
     * this: a bearer token must not be able to rotate the account's credentials.
     */
    @PutMapping("/password")
    Map<String, Object> changePassword(@RequestBody Map<String, Object> body, HttpServletRequest request, User user) {
        AuthInterceptor.requireSession(request);
        String current = Input.text(body, "currentPassword", 1000);
        String next = Input.text(body, "newPassword", 1000);
        if (current.isEmpty()) throw ApiException.badRequest("请输入当前密码");
        if (next.length() < 8) throw ApiException.badRequest("新密码至少 8 位");
        auth.changePassword(user.id(), current, next, AuthInterceptor.token(request));
        return Map.of("ok", true);
    }

    /**
     * Lightweight user directory used by the @member picker. When a space is given, it only
     * returns people who can open that space, so every mention notification has a working link.
     */
    @GetMapping("/users")
    Map<String, Object> directory(@RequestParam(defaultValue = "") String q,
                                  @RequestParam(required = false) String spaceKey,
                                  @RequestParam(required = false) String spaceId) {
        String like = Input.like(q.trim());
        String match = " AND (u.username LIKE ?" + Input.ESCAPE + " OR u.name LIKE ?" + Input.ESCAPE + ")";
        String key = spaceKey != null ? spaceKey : spaceId;
        Integer spacePk = null;
        if (key != null && !key.isBlank()) {
            spacePk = PublicId.isNumeric(key)
                    ? Integer.parseInt(key)
                    : jdbc.query("SELECT id FROM spaces WHERE public_id=?",
                            rs -> rs.next() ? rs.getInt(1) : null, key);
            if (spacePk == null) throw ApiException.notFound("知识空间不存在");
        }
        List<Map<String, Object>> users;
        if (spacePk == null) {
            users = jdbc.queryForList(
                    "SELECT u.id,u.username,u.name,COALESCE(d.name,u.department,'') department"
                            + " FROM users u LEFT JOIN departments d ON d.id=u.department_id"
                            + " WHERE u.active=1" + match + " ORDER BY u.name LIMIT 20",
                    like, like);
        } else {
            users = jdbc.queryForList(
                    "SELECT DISTINCT u.id,u.username,u.name,COALESCE(d.name,u.department,'') department"
                            + " FROM users u JOIN spaces s ON s.id=?"
                            + " LEFT JOIN departments d ON d.id=u.department_id" +
                            " LEFT JOIN space_members m ON m.space_id=s.id AND m.user_id=u.id WHERE u.active=1" +
                            " AND (u.role='admin' OR s.visibility='public' OR m.user_id IS NOT NULL)" + match +
                            " ORDER BY u.name LIMIT 20",
                    spacePk, like, like);
        }
        return Map.of("users", users);
    }

    /** Profile data for the card shown when an @mention in an article is clicked. */
    @GetMapping("/users/{id}")
    Map<String, Object> directoryUser(@PathVariable int id) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT u.id,u.username,u.name,COALESCE(d.name,u.department,'') department"
                        + " FROM users u LEFT JOIN departments d ON d.id=u.department_id"
                        + " WHERE u.id=? AND u.active=1", id);
        if (rows.isEmpty()) throw ApiException.notFound("用户不存在或已停用");
        return Map.of("user", rows.get(0));
    }

    private static String cookie(String value, int maxAge, HttpServletRequest request) {
        boolean secure = request.isSecure() || "https".equalsIgnoreCase(request.getHeader("X-Forwarded-Proto"));
        return AuthService.COOKIE + "=" + value + "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" + maxAge + (secure ? "; Secure" : "");
    }
}
