package com.zhixu.kb.presence;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.page.PageService;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/pages/{pageId}/presence")
public class PagePresenceController {
    private final PageService pages;
    private final PagePresenceService presence;

    public PagePresenceController(PageService pages, PagePresenceService presence) {
        this.pages = pages;
        this.presence = presence;
    }

    /**
     * Heartbeat from an open page; the response is the current list of readers. An optional
     * {@code cursor} ({blockIndex, offset}) shares where this person is editing; an explicit
     * {@code cursor: null} removes it again.
     */
    @PostMapping
    @SuppressWarnings("unchecked")
    Map<String, Object> heartbeat(@PathVariable int pageId, @RequestBody(required = false) Map<String, Object> body,
                                  User user) {
        pages.require(pageId, user, Role.reader);
        if (body == null || !body.containsKey("cursor")) return presence.touch(pageId, user.id());
        Object value = body.get("cursor");
        if (value == null) return presence.clearCursor(pageId, user.id());
        if (value instanceof Map<?, ?> raw) {
            Map<String, Object> cursor = (Map<String, Object>) raw;
            Integer block = Input.integerOrNull(cursor, "blockIndex");
            Integer offset = Input.integerOrNull(cursor, "offset");
            if (block != null && offset != null && block >= 0 && offset >= 0 && block <= 1_000_000 && offset <= 1_000_000) {
                return presence.touchCursor(pageId, user.id(), new PagePresenceService.Cursor(block, offset));
            }
        }
        throw ApiException.badRequest("cursor 参数无效");
    }

    /** Called when the page is closed or the client navigates away. */
    @DeleteMapping
    Map<String, Object> leave(@PathVariable int pageId, User user) {
        pages.require(pageId, user, Role.reader);
        presence.leave(pageId, user.id());
        return Map.of("ok", true);
    }
}
