package com.zhixu.kb.auth;

import com.zhixu.kb.common.ApiException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.MethodParameter;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * Requires a valid session for every /api route except the public auth endpoints,
 * requires the system admin role under /api/admin, and injects {@link User} into handlers.
 *
 * <p>Browser clients authenticate with the session cookie. Non-browser clients (the local
 * Markdown sync tool) may instead send {@code Authorization: Bearer <personal access token>};
 * token management endpoints deliberately accept sessions only.
 */
@Component
public class AuthInterceptor implements HandlerInterceptor, HandlerMethodArgumentResolver {
    private static final String ATTR = AuthInterceptor.class.getName() + ".user";
    private static final String METHOD_ATTR = AuthInterceptor.class.getName() + ".authMethod";
    public static final String SESSION = "session";
    public static final String TOKEN = "token";

    private final AuthService auth;

    public AuthInterceptor(AuthService auth) {
        this.auth = auth;
    }

    public static String token(HttpServletRequest request) {
        if (request.getCookies() == null) return null;
        for (Cookie cookie : request.getCookies())
            if (AuthService.COOKIE.equals(cookie.getName())) return cookie.getValue();
        return null;
    }

    public static String bearerToken(HttpServletRequest request) {
        String value = request.getHeader("Authorization");
        if (value == null || !value.regionMatches(true, 0, "Bearer ", 0, 7)) return null;
        return value.substring(7).trim();
    }

    /** "session", "token", or null when the request was not authenticated. */
    public static String authMethod(HttpServletRequest request) {
        Object value = request.getAttribute(METHOD_ATTR);
        return value == null ? null : String.valueOf(value);
    }

    /** Token management must only be reachable from the web session, never from a token itself. */
    public static void requireSession(HttpServletRequest request) {
        if (!SESSION.equals(authMethod(request)))
            throw ApiException.forbidden("请先在网页中登录后再管理访问令牌");
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if ("OPTIONS".equals(request.getMethod())) return true;
        String method = SESSION;
        User user = auth.resolve(token(request));
        boolean readOnly = false;
        if (user == null) {
            AuthService.TokenAuth apiToken = auth.resolveApiToken(bearerToken(request));
            if (apiToken != null) {
                user = apiToken.user();
                readOnly = apiToken.readOnly();
            }
            method = TOKEN;
        }
        if (user == null) throw ApiException.unauthorized("请先登录");
        // A read-only token may pull pages but never mutate the knowledge base.
        if (readOnly && !"GET".equals(request.getMethod()) && !"HEAD".equals(request.getMethod()))
            throw ApiException.forbidden("只读访问令牌不能修改内容");
        if (request.getRequestURI().startsWith("/api/admin/") && !user.isAdmin())
            throw ApiException.forbidden("需要系统管理员权限");
        request.setAttribute(ATTR, user);
        request.setAttribute(METHOD_ATTR, method);
        return true;
    }

    @Override
    public boolean supportsParameter(MethodParameter parameter) {
        return parameter.getParameterType() == User.class;
    }

    @Override
    public Object resolveArgument(MethodParameter parameter, ModelAndViewContainer mav, NativeWebRequest request, WebDataBinderFactory binder) {
        Object user = request.getAttribute(ATTR, NativeWebRequest.SCOPE_REQUEST);
        if (user == null) throw ApiException.unauthorized("请先登录");
        return user;
    }
}
