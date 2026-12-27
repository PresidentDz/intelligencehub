package com.zhixu.kb.auth;

import com.zhixu.kb.common.ApiException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

@Service
public class AuthService {
    public static final String COOKIE = "kb_session";
    public static final int SESSION_SECONDS = 1_209_600;
    /** Session tokens and personal access tokens share the same 32-byte hex format. */
    private static final String TOKEN_PATTERN = "[a-f0-9]{64}";

    private final JdbcTemplate jdbc;

    public AuthService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public User resolve(String token) {
        if (token == null || !token.matches(TOKEN_PATTERN)) return null;
        List<User> rows = jdbc.query(
                "SELECT u.id,u.username,u.name,u.role,COALESCE(d.name,u.department,'') department,u.active"
                        + " FROM sessions s JOIN users u ON u.id=s.user_id"
                        + " LEFT JOIN departments d ON d.id=u.department_id"
                        + " WHERE s.token=? AND s.expires_at>? AND u.active=1",
                (rs, n) -> User.from(rs), token, Instant.now().getEpochSecond());
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Resolves a personal access token sent as {@code Authorization: Bearer ...}. Tokens are
     * independent of browser sessions and stay valid until revoked or their expiry passes.
     */
    public TokenAuth resolveApiToken(String token) {
        if (token == null || !token.matches(TOKEN_PATTERN)) return null;
        List<TokenUser> rows = jdbc.query(
                "SELECT t.id token_id,t.scope token_scope,u.id,u.username,u.name,u.role," +
                        "COALESCE(d.name,u.department,'') department,u.active" +
                        " FROM api_tokens t JOIN users u ON u.id=t.user_id LEFT JOIN departments d ON d.id=u.department_id" +
                        " WHERE t.token_hash=? AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at>?) AND u.active=1",
                (rs, n) -> new TokenUser(rs.getInt("token_id"), rs.getString("token_scope"), User.from(rs)),
                hashToken(token), Instant.now().getEpochSecond());
        if (rows.isEmpty()) return null;
        // last_used_at is informational only; throttle the write so a polling client does not
        // cost one UPDATE per request.
        jdbc.update("UPDATE api_tokens SET last_used_at=CURRENT_TIMESTAMP" +
                " WHERE id=? AND (last_used_at IS NULL OR last_used_at<CURRENT_TIMESTAMP - INTERVAL 5 MINUTE)", rows.get(0).tokenId());
        TokenUser row = rows.get(0);
        return new TokenAuth(row.user(), "read".equals(row.scope()));
    }

    /**
     * Creates a personal access token. {@code expiresInDays} null means it never expires.
     * {@code readOnly} tokens may only issue GET requests. Returns the raw token, which is
     * not stored and cannot be recovered later.
     */
    public String createApiToken(int userId, String name, Integer expiresInDays, boolean readOnly) {
        String token = PasswordHasher.randomHex(32);
        String scope = readOnly ? "read" : "write";
        if (expiresInDays == null) {
            jdbc.update("INSERT INTO api_tokens(user_id,name,token_hash,scope) VALUES(?,?,?,?)",
                    userId, name, hashToken(token), scope);
        } else {
            jdbc.update("INSERT INTO api_tokens(user_id,name,token_hash,scope,expires_at) VALUES(?,?,?,?,CURRENT_TIMESTAMP + INTERVAL ? DAY)",
                    userId, name, hashToken(token), scope, expiresInDays);
        }
        return token;
    }

    /** Active tokens only; the hash is intentionally never returned. */
    public List<Map<String, Object>> apiTokens(int userId) {
        return jdbc.queryForList(
                "SELECT id,name,scope,created_at createdAt,last_used_at lastUsedAt,expires_at expiresAt FROM api_tokens" +
                        " WHERE user_id=? AND revoked_at IS NULL ORDER BY id DESC", userId);
    }

    public void revokeApiToken(int userId, int tokenId) {
        int changed = jdbc.update(
                "UPDATE api_tokens SET revoked_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=? AND revoked_at IS NULL",
                tokenId, userId);
        if (changed == 0) throw ApiException.notFound("访问令牌不存在");
    }

    private static String hashToken(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.US_ASCII));
            return HexFormat.of().formatHex(digest);
        } catch (Exception ex) {
            throw new IllegalStateException("Token hashing is unavailable", ex);
        }
    }

    private record TokenUser(int tokenId, String scope, User user) {}

    /** Authenticated token plus its capabilities, so the interceptor can enforce read-only. */
    public record TokenAuth(User user, boolean readOnly) {}

    /** Returns the new session token. */
    public String login(String username, String password) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT id,password_salt,password_hash FROM users WHERE username=? AND active=1", username);
        if (rows.isEmpty() || !PasswordHasher.verify(password, (String) rows.get(0).get("password_salt"), (String) rows.get(0).get("password_hash")))
            throw ApiException.unauthorized("账号或密码不正确");
        long now = Instant.now().getEpochSecond();
        jdbc.update("DELETE FROM sessions WHERE expires_at<=?", now);
        String token = PasswordHasher.randomHex(32);
        jdbc.update("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)", token, rows.get(0).get("id"), now + SESSION_SECONDS);
        return token;
    }

    public void logout(String token) {
        if (token != null) jdbc.update("DELETE FROM sessions WHERE token=?", token);
    }

    public int createUser(String username, String name, String password, String role,
                          String department, Integer departmentId) {
        String salt = PasswordHasher.randomHex(16);
        jdbc.update("INSERT INTO users(username,name,password_salt,password_hash,role,department,department_id)"
                        + " VALUES(?,?,?,?,?,?,?)",
                username, name, salt, PasswordHasher.hash(password, salt), role, department, departmentId);
        return jdbc.queryForObject("SELECT id FROM users WHERE username=?", Integer.class, username);
    }

    public void setPassword(int userId, String password) {
        String salt = PasswordHasher.randomHex(16);
        jdbc.update("UPDATE users SET password_salt=?,password_hash=? WHERE id=?", salt, PasswordHasher.hash(password, salt), userId);
        jdbc.update("DELETE FROM sessions WHERE user_id=?", userId);
        // A password reset is a good moment to revoke tokens issued to old clients.
        jdbc.update("UPDATE api_tokens SET revoked_at=CURRENT_TIMESTAMP WHERE user_id=? AND revoked_at IS NULL", userId);
    }

    /**
     * Changes the user's own password after verifying the current one. The browser session
     * that made the request stays signed in; other sessions and all API tokens are revoked
     * because they were authorized with the old password.
     */
    @Transactional
    public void changePassword(int userId, String currentPassword, String newPassword, String currentSessionToken) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT password_salt,password_hash FROM users WHERE id=? AND active=1", userId);
        if (rows.isEmpty()) throw ApiException.notFound("用户不存在");
        String salt = (String) rows.get(0).get("password_salt");
        String hash = (String) rows.get(0).get("password_hash");
        if (!PasswordHasher.verify(currentPassword, salt, hash))
            throw ApiException.badRequest("当前密码不正确");
        if (PasswordHasher.verify(newPassword, salt, hash))
            throw ApiException.badRequest("新密码不能与当前密码相同");

        String nextSalt = PasswordHasher.randomHex(16);
        jdbc.update("UPDATE users SET password_salt=?,password_hash=? WHERE id=?",
                nextSalt, PasswordHasher.hash(newPassword, nextSalt), userId);
        if (currentSessionToken == null || currentSessionToken.isBlank())
            jdbc.update("DELETE FROM sessions WHERE user_id=?", userId);
        else
            jdbc.update("DELETE FROM sessions WHERE user_id=? AND token<>?", userId, currentSessionToken);
        jdbc.update("UPDATE api_tokens SET revoked_at=CURRENT_TIMESTAMP WHERE user_id=? AND revoked_at IS NULL", userId);
    }
}
