package com.zhixu.kb.page;

import java.util.Map;

/**
 * Pure effective-role resolver. Kept free of JDBC so the priority matrix can be checked
 * without a database. The caller supplies only rows that belong to the active page space.
 */
public final class PagePermissionResolver {
    public enum Source {
        SYSTEM_ADMIN("system_admin"),
        OWNER("owner"),
        SPACE_ADMIN("space_admin"),
        PAGE("page"),
        ANCESTOR("ancestor"),
        SPACE("space"),
        PUBLIC("public"),
        NONE("none");

        private final String label;

        Source(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public record Explicit(PageRole role, boolean includeDescendants) {}

    public record Result(PageRole role, Source source, Integer inheritedFromPageId) {}

    private PagePermissionResolver() {}

    /**
     * @param explicitByPage current page and ancestor rows for this user
     * @param parentByPage   parent link for the current page and every ancestor
     */
    public static Result resolve(int pageId, int userId, boolean systemAdmin, boolean pageOwner,
                                 boolean activeSpaceMember, String spaceMemberRole, String spaceVisibility,
                                 Map<Integer, Explicit> explicitByPage, Map<Integer, Integer> parentByPage) {
        if (systemAdmin) return new Result(PageRole.MANAGE, Source.SYSTEM_ADMIN, null);
        if (pageOwner) return new Result(PageRole.MANAGE, Source.OWNER, null);
        if (activeSpaceMember && "admin".equals(spaceMemberRole))
            return new Result(PageRole.MANAGE, Source.SPACE_ADMIN, null);

        // Explicit page/ancestor rules only apply to current active members. Stale rows for a
        // removed member or a cross-space move can therefore never grant access.
        if (activeSpaceMember) {
            Explicit own = explicitByPage.get(pageId);
            if (own != null) return new Result(own.role(), Source.PAGE, null);
            Integer parent = parentByPage.get(pageId);
            while (parent != null) {
                Explicit inherited = explicitByPage.get(parent);
                if (inherited != null && inherited.includeDescendants())
                    return new Result(inherited.role(), Source.ANCESTOR, parent);
                parent = parentByPage.get(parent);
            }
        }

        if (activeSpaceMember) {
            if ("reader".equals(spaceMemberRole)) return new Result(PageRole.READ, Source.SPACE, null);
            if ("editor".equals(spaceMemberRole)) return new Result(PageRole.EDIT, Source.SPACE, null);
        }
        if ("public".equals(spaceVisibility)) return new Result(PageRole.READ, Source.PUBLIC, null);
        return new Result(PageRole.NONE, Source.NONE, null);
    }
}
