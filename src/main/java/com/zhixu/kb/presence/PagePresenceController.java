package com.zhixu.kb.presence;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.page.PageLiveService;
import com.zhixu.kb.page.PageService;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/pages/{pageId}/presence")
public class PagePresenceController {
    private final PageService pages;
    private final PagePresenceService presence;
    private final PageLiveService liveEvents;

    public PagePresenceController(PageService pages, PagePresenceService presence, PageLiveService liveEvents) {
        this.pages = pages;
        this.presence = presence;
        this.liveEvents = liveEvents;
    }

    /**
     * Heartbeat from an open page; the response is the current list of readers. An optional
     * {@code cursor} ({blockIndex, offset, endBlockIndex?, endOffset?}) shares the caret or
     * selected range; blockIndex/offset is the moving caret (selection head) and the end pair
     * is the fixed anchor. An explicit {@code cursor: null} removes it again.
     */
    @PostMapping
    @SuppressWarnings("unchecked")
    Map<String, Object> heartbeat(@PathVariable int pageId, @RequestBody(required = false) Map<String, Object> body,
                                  User user) {
        pages.require(pageId, user, Role.reader);
        if (body == null || !body.containsKey("cursor")) return broadcast(pageId, presence.touch(pageId, user.id()));
        Object value = body.get("cursor");
        if (value == null) return broadcast(pageId, presence.clearCursor(pageId, user.id()));
        if (value instanceof Map<?, ?> raw) {
            Map<String, Object> cursor = (Map<String, Object>) raw;
            Integer block = Input.integerOrNull(cursor, "blockIndex");
            Integer offset = Input.integerOrNull(cursor, "offset");
            Integer endBlock = Input.integerOrNull(cursor, "endBlockIndex");
            Integer endOffset = Input.integerOrNull(cursor, "endOffset");
            boolean collapsed = endBlock == null && endOffset == null;
            if (validPosition(block, offset) &&
                    (collapsed || (validPosition(endBlock, endOffset)))) {
                return broadcast(pageId, presence.touchCursor(pageId, user.id(),
                        new PagePresenceService.Cursor(block, offset, endBlock, endOffset)));
            }
        }
        throw ApiException.badRequest("cursor 参数无效");
    }

    private static boolean validPosition(Integer block, Integer offset) {
        return block != null && offset != null && block >= 0 && offset >= 0 &&
                block <= 1_000_000 && offset <= 1_000_000;
    }

    /** Called when the page is closed or the client navigates away. */
    @DeleteMapping
    Map<String, Object> leave(@PathVariable int pageId, User user) {
        pages.require(pageId, user, Role.reader);
        presence.leave(pageId, user.id());
        liveEvents.publishReaders(pageId, presence.readers(pageId));
        return Map.of("ok", true);
    }

    /** Presence rides on the live channel too, so readers update without a content poll. */
    @SuppressWarnings("unchecked")
    private Map<String, Object> broadcast(int pageId, Map<String, Object> result) {
        Object readers = result.get("readers");
        if (readers instanceof List<?> list) liveEvents.publishReaders(pageId, list);
        return result;
    }
}
