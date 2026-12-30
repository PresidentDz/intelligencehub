package com.zhixu.kb.page;

import com.zhixu.kb.common.ApiException;
import org.springframework.http.HttpStatus;

import java.util.LinkedHashMap;
import java.util.Map;

/** Full-payload validation and defaults for the five page permission settings. */
public final class PagePermissionSettingsTest {
    private static int checks;

    public static void main(String[] args) {
        testDefaults();
        testCompletePayload();
        testInvalidPayloads();
        System.out.println("ok PagePermissionSettingsTest (" + checks + " assertions)");
    }

    private static void testDefaults() {
        PagePermissionSettings defaults = PagePermissionSettings.defaults();
        assertEqual("read", defaults.copyMinRole().label(), "copy default is read");
        assertEqual("edit", defaults.exportMinRole().label(), "export default is edit");
        assertEqual("read", defaults.commentMinRole().label(), "comment default is read");
        assertEqual("manage", defaults.collaboratorMinRole().label(), "collaborator default is manage");
        assertEqual("read", defaults.audienceMinRole().label(), "audience default is read");
    }

    private static void testCompletePayload() {
        Map<String, Object> body = validBody();
        PagePermissionSettings parsed = PagePermissionSettings.fromBody(body);
        assertEqual("manage", parsed.copyMinRole().label(), "copy parsed");
        assertEqual("manage", parsed.exportMinRole().label(), "export parsed");
        assertEqual("edit", parsed.commentMinRole().label(), "comment parsed");
        assertEqual("read", parsed.collaboratorMinRole().label(), "collaborator parsed");
        assertEqual("edit", parsed.audienceMinRole().label(), "audience parsed");
        Map<String, Object> map = parsed.toMap();
        assertEqual("manage", map.get("copyMinRole"), "camelCase output copy");
        assertEqual("edit", map.get("commentMinRole"), "camelCase output comment");
    }

    private static void testInvalidPayloads() {
        for (String field : new String[]{"copyMinRole", "exportMinRole", "commentMinRole",
                "collaboratorMinRole", "audienceMinRole"}) {
            Map<String, Object> missing = validBody();
            missing.remove(field);
            expectBadRequest(missing, "missing " + field);

            Map<String, Object> none = validBody();
            none.put(field, "none");
            expectBadRequest(none, "none is invalid for " + field);

            Map<String, Object> unknown = validBody();
            unknown.put(field, "owner");
            expectBadRequest(unknown, "unknown role for " + field);

            Map<String, Object> wrongType = validBody();
            wrongType.put(field, 1);
            expectBadRequest(wrongType, "non-string role for " + field);
        }
        expectBadRequest(null, "nullable body");
    }

    private static Map<String, Object> validBody() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("copyMinRole", "manage");
        body.put("exportMinRole", "manage");
        body.put("commentMinRole", "edit");
        body.put("collaboratorMinRole", "read");
        body.put("audienceMinRole", "edit");
        return body;
    }

    private static void expectBadRequest(Map<String, Object> body, String message) {
        checks++;
        try {
            PagePermissionSettings.fromBody(body);
        } catch (ApiException ex) {
            if (ex.status() != HttpStatus.BAD_REQUEST || !"VALIDATION_ERROR".equals(ex.code())) {
                throw new AssertionError(message + ": unexpected error " + ex.status() + "/" + ex.code());
            }
            return;
        }
        throw new AssertionError(message + ": invalid settings were accepted");
    }

    private static void assertEqual(Object expected, Object actual, String message) {
        checks++;
        if (!java.util.Objects.equals(expected, actual))
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
    }
}
