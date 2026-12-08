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
     * is the fixed anchor. A block index of -1 means the page title, where offset is the
     * character position in the title textarea. An explicit {@code cursor: null} removes it.
     * An optional {@code comment} uses the same shape for the range a selection comment is
     * being written about, so other readers can show who is commenting where. {@code null}
     * closes that composer's indicator.
     */
    @PostMapping
    @SuppressWarnings("unchecked")
    Map<String, Object> heartbeat(@PathVariable String pageId, @RequestBody(required = false) Map<String, Object> body,
                                  User user) {
        int key = pages.refByKey(pageId).id();
        pages.require(key, user, Role.reader);
        boolean hasCursor = body != null && body.containsKey("cursor");
        boolean hasComment = body != null && body.containsKey("comment");
        PagePresenceService.Cursor cursor = hasCursor ? parseCursor(body.get("cursor")) : null;
        PagePresenceService.Cursor comment = hasComment ? parseCursor(body.get("comment")) : null;
        if (!hasCursor && !hasComment) return broadcast(key, presence.touch(key, user.id()));
        if (hasCursor && hasComment) return broadcast(key, presence.touchBoth(key, user.id(), cursor, comment));
        if (hasCursor) {
            return broadcast(key, cursor == null
                    ? presence.clearCursor(key, user.id())
                    : presence.touchCursor(key, user.id(), cursor));
        }
        return broadcast(key, comment == null
                ? presence.clearComment(key, user.id())
                : presence.touchComment(key, user.id(), comment));
    }

    /** Parses and validates one cursor/selection payload; null means "clear this presence". */
    @SuppressWarnings("unchecked")
    private PagePresenceService.Cursor parseCursor(Object value) {
        if (value == null) return null;
        if (value instanceof Map<?, ?> raw) {
            Map<String, Object> cursor = (Map<String, Object>) raw;
            Integer block = Input.integerOrNull(cursor, "blockIndex");
            Integer offset = Input.integerOrNull(cursor, "offset");
            Integer endBlock = Input.integerOrNull(cursor, "endBlockIndex");
            Integer endOffset = Input.integerOrNull(cursor, "endOffset");
            boolean collapsed = endBlock == null && endOffset == null;
            boolean title = block != null && block == TITLE_CURSOR_BLOCK;
            boolean validRange = collapsed || (validPosition(endBlock, endOffset)
                    && title == (endBlock != null && endBlock == TITLE_CURSOR_BLOCK));
            if (validPosition(block, offset) && validRange) {
                return new PagePresenceService.Cursor(block, offset, endBlock, endOffset);
            }
        }
        throw ApiException.badRequest("光标或评论位置参数无效");
    }

    /** Title cursors use a sentinel block index; their offsets are bounded by the title limit. */
    private static final int TITLE_CURSOR_BLOCK = -1;
    private static final int TITLE_MAX_LENGTH = 240;

    private static boolean validPosition(Integer block, Integer offset) {
        if (block == null || offset == null) return false;
        if (block == TITLE_CURSOR_BLOCK) return offset >= 0 && offset <= TITLE_MAX_LENGTH;
        return block >= 0 && offset >= 0 && block <= 1_000_000 && offset <= 1_000_000;
    }

    /** Called when the page is closed or the client navigates away. */
    @DeleteMapping
    Map<String, Object> leave(@PathVariable String pageId, User user) {
        int key = pages.refByKey(pageId).id();
        pages.require(key, user, Role.reader);
        presence.leave(key, user.id());
        liveEvents.publishReaders(key, presence.readers(key));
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
