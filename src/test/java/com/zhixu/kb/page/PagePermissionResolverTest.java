package com.zhixu.kb.page;

import java.util.HashMap;
import java.util.Map;

/** Pure effective-role priority matrix checks for PRD §6.1/§6.2. */
public final class PagePermissionResolverTest {
    private static int checks;

    public static void main(String[] args) {
        testAdministrativeRolesCannotBeDowngraded();
        testPageExplicitAndNoneOverride();
        testAncestorPropagationAndNearestRule();
        testRestoreInheritanceFallback();
        testMemberAndPublicBoundaries();
        testDefaultCompatibility();
        System.out.println("ok PagePermissionResolverTest (" + checks + " assertions)");
    }

    private static void testAdministrativeRolesCannotBeDowngraded() {
        Map<Integer, PagePermissionResolver.Explicit> explicit = Map.of(1,
                new PagePermissionResolver.Explicit(PageRole.NONE, true));
        Map<Integer, Integer> parents = Map.of(1, 0);

        assertResult(PagePermissionResolver.resolve(1, 1, true, false, false, null, "private",
                        explicit, parents), PageRole.MANAGE, PagePermissionResolver.Source.SYSTEM_ADMIN, null,
                "system admin wins over page none");
        assertResult(PagePermissionResolver.resolve(1, 1, false, true, true, "editor", "private",
                        explicit, parents), PageRole.MANAGE, PagePermissionResolver.Source.OWNER, null,
                "page owner wins over page none");
        assertResult(PagePermissionResolver.resolve(1, 1, false, false, true, "admin", "private",
                        explicit, parents), PageRole.MANAGE, PagePermissionResolver.Source.SPACE_ADMIN, null,
                "space admin wins over page none");
    }

    private static void testPageExplicitAndNoneOverride() {
        Map<Integer, PagePermissionResolver.Explicit> explicit = new HashMap<>();
        explicit.put(1, new PagePermissionResolver.Explicit(PageRole.NONE, false));
        explicit.put(2, new PagePermissionResolver.Explicit(PageRole.READ, true));
        Map<Integer, Integer> parents = Map.of(1, 0, 2, 1, 3, 2);

        assertResult(PagePermissionResolver.resolve(1, 7, false, false, true, "editor", "private",
                        explicit, parents), PageRole.NONE, PagePermissionResolver.Source.PAGE, null,
                "explicit page none overrides an editor space role");
        assertResult(PagePermissionResolver.resolve(2, 7, false, false, true, "editor", "private",
                        explicit, parents), PageRole.READ, PagePermissionResolver.Source.PAGE, null,
                "a child explicit read overrides an inherited none");
        assertResult(PagePermissionResolver.resolve(3, 7, false, false, true, "editor", "private",
                        explicit, parents), PageRole.READ, PagePermissionResolver.Source.ANCESTOR, 2,
                "propagating child read is inherited by the grandchild");
    }

    private static void testAncestorPropagationAndNearestRule() {
        Map<Integer, PagePermissionResolver.Explicit> explicit = new HashMap<>();
        explicit.put(10, new PagePermissionResolver.Explicit(PageRole.NONE, true));
        explicit.put(11, new PagePermissionResolver.Explicit(PageRole.EDIT, true));
        Map<Integer, Integer> parents = Map.of(10, 0, 11, 10, 12, 11, 13, 12);

        assertResult(PagePermissionResolver.resolve(13, 3, false, false, true, "reader", "private",
                        explicit, parents), PageRole.EDIT, PagePermissionResolver.Source.ANCESTOR, 11,
                "nearest propagating ancestor wins over a farther none");

        explicit.clear();
        explicit.put(10, new PagePermissionResolver.Explicit(PageRole.READ, false));
        assertResult(PagePermissionResolver.resolve(12, 3, false, false, true, "editor", "private",
                        explicit, parents), PageRole.EDIT, PagePermissionResolver.Source.SPACE, null,
                "an ancestor without include_descendants does not affect descendants");

        explicit.put(11, new PagePermissionResolver.Explicit(PageRole.READ, true));
        assertResult(PagePermissionResolver.resolve(13, 3, false, false, true, "editor", "private",
                        explicit, parents), PageRole.READ, PagePermissionResolver.Source.ANCESTOR, 11,
                "the nearest propagating ancestor is selected across a non-propagating parent");
    }

    private static void testRestoreInheritanceFallback() {
        Map<Integer, Integer> parents = Map.of(1, 0, 2, 1);
        Map<Integer, PagePermissionResolver.Explicit> explicit = Map.of();
        assertResult(PagePermissionResolver.resolve(2, 7, false, false, true, "reader", "private",
                        explicit, parents), PageRole.READ, PagePermissionResolver.Source.SPACE, null,
                "removing a rule restores the space role");

        Map<Integer, PagePermissionResolver.Explicit> currentOnly = Map.of(2,
                new PagePermissionResolver.Explicit(PageRole.READ, false));
        assertResult(PagePermissionResolver.resolve(2, 7, false, false, true, "editor", "private",
                        currentOnly, parents), PageRole.READ, PagePermissionResolver.Source.PAGE, null,
                "an explicit row always applies to its own page regardless of propagation");
    }

    private static void testMemberAndPublicBoundaries() {
        Map<Integer, PagePermissionResolver.Explicit> explicit = Map.of(1,
                new PagePermissionResolver.Explicit(PageRole.MANAGE, true));
        Map<Integer, Integer> parents = Map.of(1, 0);

        assertResult(PagePermissionResolver.resolve(1, 20, false, false, false, null, "private",
                        explicit, parents), PageRole.NONE, PagePermissionResolver.Source.NONE, null,
                "private non-members cannot use a stale explicit row");
        assertResult(PagePermissionResolver.resolve(1, 20, false, false, false, null, "public",
                        explicit, parents), PageRole.READ, PagePermissionResolver.Source.PUBLIC, null,
                "public non-members remain readers and do not inherit page grants");
        assertResult(PagePermissionResolver.resolve(1, 20, false, false, false, "reader", "private",
                        explicit, parents), PageRole.NONE, PagePermissionResolver.Source.NONE, null,
                "an inactive member has no effective access");
    }

    private static void testDefaultCompatibility() {
        Map<Integer, Integer> parents = Map.of(1, 0);
        Map<Integer, PagePermissionResolver.Explicit> explicit = Map.of();
        assertResult(PagePermissionResolver.resolve(1, 1, false, false, true, "reader", "private",
                        explicit, parents), PageRole.READ, PagePermissionResolver.Source.SPACE, null,
                "default space reader");
        assertResult(PagePermissionResolver.resolve(1, 1, false, false, true, "editor", "private",
                        explicit, parents), PageRole.EDIT, PagePermissionResolver.Source.SPACE, null,
                "default space editor");
        assertResult(PagePermissionResolver.resolve(1, 1, false, false, false, null, "private",
                        explicit, parents), PageRole.NONE, PagePermissionResolver.Source.NONE, null,
                "default private outsider");
    }

    private static void assertResult(PagePermissionResolver.Result actual, PageRole role,
                                     PagePermissionResolver.Source source, Integer inheritedFrom,
                                     String message) {
        checks++;
        if (actual == null || actual.role() != role || actual.source() != source
                || !java.util.Objects.equals(inheritedFrom, actual.inheritedFromPageId())) {
            throw new AssertionError(message + ": expected <" + role + "/" + source + "/" + inheritedFrom
                    + "> but was <" + actual + ">");
        }
    }
}
