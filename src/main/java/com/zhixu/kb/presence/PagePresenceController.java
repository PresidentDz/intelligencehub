package com.zhixu.kb.presence;

import com.zhixu.kb.auth.User;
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

    /** Heartbeat from an open page; the response is the current list of readers. */
    @PostMapping
    Map<String, Object> heartbeat(@PathVariable int pageId, User user) {
        pages.require(pageId, user, Role.reader);
        return presence.touch(pageId, user.id());
    }

    /** Called when the page is closed or the client navigates away. */
    @DeleteMapping
    Map<String, Object> leave(@PathVariable int pageId, User user) {
        pages.require(pageId, user, Role.reader);
        presence.leave(pageId, user.id());
        return Map.of("ok", true);
    }
}
