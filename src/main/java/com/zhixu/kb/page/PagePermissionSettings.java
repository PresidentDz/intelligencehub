package com.zhixu.kb.page;

import com.zhixu.kb.common.ApiException;

import java.util.LinkedHashMap;
import java.util.Map;

/** The five per-page action thresholds. Missing rows use {@link #defaults()}. */
public record PagePermissionSettings(PageRole copyMinRole, PageRole exportMinRole, PageRole commentMinRole,
                                     PageRole collaboratorMinRole, PageRole audienceMinRole) {
    public static PagePermissionSettings defaults() {
        return new PagePermissionSettings(PageRole.READ, PageRole.EDIT, PageRole.READ, PageRole.MANAGE, PageRole.READ);
    }

    /**
     * Parses a complete settings payload. Every field is required and must be read/edit/manage;
     * no partial write is accepted.
     */
    public static PagePermissionSettings fromBody(Map<String, Object> body) {
        if (body == null) throw validation("请求参数无效");
        return new PagePermissionSettings(
                role(body, "copyMinRole"),
                role(body, "exportMinRole"),
                role(body, "commentMinRole"),
                role(body, "collaboratorMinRole"),
                role(body, "audienceMinRole"));
    }

    public Map<String, Object> toMap() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("copyMinRole", copyMinRole.label());
        result.put("exportMinRole", exportMinRole.label());
        result.put("commentMinRole", commentMinRole.label());
        result.put("collaboratorMinRole", collaboratorMinRole.label());
        result.put("audienceMinRole", audienceMinRole.label());
        return result;
    }

    private static PageRole role(Map<String, Object> body, String field) {
        if (!body.containsKey(field)) throw validation("缺少字段 " + field);
        Object raw = body.get(field);
        if (!(raw instanceof String value)) throw validation("字段 " + field + " 无效");
        PageRole role = PageRole.fromLabel(value);
        if (role == null || role == PageRole.NONE) throw validation("字段 " + field + " 必须是 read、edit 或 manage");
        return role;
    }

    private static ApiException validation(String message) {
        return new ApiException(org.springframework.http.HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", message);
    }
}
