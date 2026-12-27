package com.zhixu.kb.admin;

import com.zhixu.kb.common.ApiException;

import java.math.BigInteger;
import java.util.Map;

/** Validation and wire-format rules shared by department and member administration. */
public final class DepartmentRules {
    public static final int MAX_NAME_LENGTH = 100;
    public static final String UNCONFIRMED_SEARCH_MESSAGE = "请从搜索结果中选择部门，或清空搜索";
    public static final String INVALID_DEPARTMENT_MESSAGE = "所选部门不存在或已停用，请重新选择";

    private DepartmentRules() {}

    public static String normalizeName(Object value) {
        String raw = value == null ? "" : String.valueOf(value);
        int start = 0;
        int end = raw.length();
        while (start < end && isTrimmedWhitespace(raw.codePointAt(start))) {
            start += Character.charCount(raw.codePointAt(start));
        }
        while (end > start) {
            int codePoint = raw.codePointBefore(end);
            if (!isTrimmedWhitespace(codePoint)) break;
            end -= Character.charCount(codePoint);
        }
        return raw.substring(start, end);
    }

    public static String validateName(Object value) {
        String name = normalizeName(value);
        if (name.isEmpty()) throw ApiException.badRequest("部门名称不能为空");
        if (name.codePointCount(0, name.length()) > MAX_NAME_LENGTH) {
            throw ApiException.badRequest("部门名称不能超过 100 个字符");
        }
        return name;
    }

    /**
     * Member writes only use departmentId. A legacy department string is accepted as a read
     * field when an id is also present, but text alone must never turn into a write or a clear.
     */
    public static Integer memberDepartmentId(Map<String, Object> body) {
        if (body.containsKey("departmentId")) return strictIntegerOrNull(body.get("departmentId"));
        if (body.containsKey("department")) throw ApiException.badRequest(UNCONFIRMED_SEARCH_MESSAGE);
        return null;
    }

    private static Integer strictIntegerOrNull(Object value) {
        if (value == null) return null;
        if (value instanceof Integer || value instanceof Short || value instanceof Byte || value instanceof Long) {
            long number = ((Number) value).longValue();
            if (number >= Integer.MIN_VALUE && number <= Integer.MAX_VALUE) return (int) number;
            throw invalidDepartmentId();
        }
        if (value instanceof BigInteger number) {
            if (number.bitLength() < 32) return number.intValue();
            throw invalidDepartmentId();
        }
        throw invalidDepartmentId();
    }

    private static ApiException invalidDepartmentId() {
        return ApiException.badRequest("参数 departmentId 必须是整数或 null");
    }

    private static boolean isTrimmedWhitespace(int codePoint) {
        return Character.isWhitespace(codePoint) || Character.isSpaceChar(codePoint)
                || codePoint == 0xFEFF;
    }
}
