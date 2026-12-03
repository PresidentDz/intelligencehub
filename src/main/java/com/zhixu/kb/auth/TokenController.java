package com.zhixu.kb.auth;

import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;

/**
 * Personal access tokens for non-browser clients such as the local Markdown sync tool.
 * Only a logged-in browser session may create or revoke tokens; a token cannot manage tokens.
 */
@RestController
@RequestMapping("/api/tokens")
public class TokenController {
    private static final int MAX_EXPIRES_DAYS = 3650;

    private final AuthService auth;

    public TokenController(AuthService auth) {
        this.auth = auth;
    }

    @GetMapping
    Map<String, Object> list(HttpServletRequest request, User user) {
        AuthInterceptor.requireSession(request);
        return Map.of("tokens", auth.apiTokens(user.id()));
    }

    /** Body: {name, scope?, expiresInDays?}. The raw token is returned once and never stored in plain text. */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> create(@RequestBody Map<String, Object> body, HttpServletRequest request, User user) {
        AuthInterceptor.requireSession(request);
        String name = Input.required(body, "name", 80, "请输入令牌名称").trim();
        String scope = Input.text(body, "scope", 16).trim();
        if (scope.isEmpty()) scope = "write";
        if (!"read".equals(scope) && !"write".equals(scope)) throw ApiException.badRequest("令牌权限必须是 read 或 write");
        Integer days = Input.integerOrNull(body, "expiresInDays");
        if (days != null) {
            if (days < 1) throw ApiException.badRequest("有效期至少为 1 天");
            if (days > MAX_EXPIRES_DAYS) throw ApiException.badRequest("有效期不能超过 " + MAX_EXPIRES_DAYS + " 天");
        }
        Map<String, Object> result = new HashMap<>();
        result.put("name", name);
        result.put("scope", scope);
        result.put("token", auth.createApiToken(user.id(), name, days, "read".equals(scope)));
        return result;
    }

    @DeleteMapping("/{id}")
    Map<String, Object> revoke(@PathVariable int id, HttpServletRequest request, User user) {
        AuthInterceptor.requireSession(request);
        auth.revokeApiToken(user.id(), id);
        return Map.of("ok", true);
    }
}
