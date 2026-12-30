package com.zhixu.kb.page;

import com.zhixu.kb.space.SpaceAccess;

import java.util.Locale;

/** Effective page role; ordinal order is also the permission order. */
public enum PageRole {
    NONE("none"),
    READ("read"),
    EDIT("edit"),
    MANAGE("manage");

    private final String label;

    PageRole(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }

    public boolean atLeast(PageRole required) {
        return ordinal() >= required.ordinal();
    }

    public static PageRole fromLabel(String value) {
        if (value == null) return null;
        String normal = value.trim().toLowerCase(Locale.ROOT);
        for (PageRole role : values()) {
            if (role.label.equals(normal)) return role;
        }
        return null;
    }

    public static PageRole fromSpaceRole(SpaceAccess.Role role) {
        if (role == null) return NONE;
        return switch (role) {
            case reader -> READ;
            case editor -> EDIT;
            case admin -> MANAGE;
        };
    }

    /** The legacy value used by the page detail payload's {@code myRole} field. */
    public String legacySpaceLabel() {
        return switch (this) {
            case READ -> "reader";
            case EDIT -> "editor";
            case MANAGE -> "admin";
            case NONE -> "reader";
        };
    }
}
