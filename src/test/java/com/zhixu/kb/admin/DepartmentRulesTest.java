package com.zhixu.kb.admin;

import com.zhixu.kb.common.ApiException;
import org.springframework.http.HttpStatus;

import java.util.HashMap;
import java.util.Map;

/** Pure validation checks for department names, search confirmation and member writes. */
public final class DepartmentRulesTest {
    private static int checks;

    public static void main(String[] args) {
        DepartmentRulesTest test = new DepartmentRulesTest();
        test.testDepartmentNames();
        test.testMemberDepartmentIdsAreStrict();
        test.testLegacyDepartmentTextIsNeverAWrite();
        System.out.println("ok DepartmentRulesTest (" + checks + " assertions)");
    }

    /** Surefire's JUnit 3-style POJO entry point. */
    public void testDepartmentRules() {
        main(new String[0]);
    }

    private void testDepartmentNames() {
        assertEqual("产品部", DepartmentRules.normalizeName(" \t产品部\u3000"), "trims Unicode outer whitespace");
        assertEqual("研发 中心", DepartmentRules.validateName("  研发 中心\n"), "keeps internal whitespace");
        assertEqual("部".repeat(100), DepartmentRules.validateName("部".repeat(100)), "accepts 100 characters");

        expectBadRequest("empty name", "部门名称不能为空",
                () -> DepartmentRules.validateName(" \t\u3000"));
        expectBadRequest("101 characters", "部门名称不能超过 100 个字符",
                () -> DepartmentRules.validateName("部".repeat(101)));
    }

    private void testMemberDepartmentIdsAreStrict() {
        Map<String, Object> validId = new HashMap<>();
        validId.put("departmentId", 42);
        assertEqual(42, DepartmentRules.memberDepartmentId(validId), "accepts an integer id");

        Map<String, Object> explicitNull = new HashMap<>();
        explicitNull.put("departmentId", null);
        assertEqual(null, DepartmentRules.memberDepartmentId(explicitNull), "accepts explicit null as clear");

        for (Object invalid : new Object[]{"1", 1.0, 1.5, true, 1L << 40}) {
            Map<String, Object> body = new HashMap<>();
            body.put("departmentId", invalid);
            expectBadRequest("invalid departmentId " + invalid, "参数 departmentId 必须是整数或 null",
                    () -> DepartmentRules.memberDepartmentId(body));
        }
    }

    private void testLegacyDepartmentTextIsNeverAWrite() {
        Map<String, Object> textOnly = new HashMap<>();
        textOnly.put("department", "产品部");
        expectBadRequest("text alone", DepartmentRules.UNCONFIRMED_SEARCH_MESSAGE,
                () -> DepartmentRules.memberDepartmentId(textOnly));

        Map<String, Object> emptyTextOnly = new HashMap<>();
        emptyTextOnly.put("department", "");
        expectBadRequest("empty text alone", DepartmentRules.UNCONFIRMED_SEARCH_MESSAGE,
                () -> DepartmentRules.memberDepartmentId(emptyTextOnly));

        Map<String, Object> conflictingText = new HashMap<>();
        conflictingText.put("departmentId", 7);
        conflictingText.put("department", "客户端伪造的名称");
        assertEqual(7, DepartmentRules.memberDepartmentId(conflictingText),
                "a valid id wins and the read-only text is never a write source");
    }

    private static void expectBadRequest(String label, String expectedMessage, Runnable action) {
        checks++;
        try {
            action.run();
        } catch (ApiException ex) {
            if (ex.status() != HttpStatus.BAD_REQUEST) {
                throw new AssertionError(label + ": expected 400 but was " + ex.status());
            }
            assertEqual(expectedMessage, ex.getMessage(), label + " message");
            return;
        }
        throw new AssertionError(label + ": request was accepted");
    }

    private static void assertEqual(Object expected, Object actual, String message) {
        checks++;
        if (!java.util.Objects.equals(expected, actual)) {
            throw new AssertionError(message + ": expected <" + expected + "> but was <" + actual + ">");
        }
    }
}
