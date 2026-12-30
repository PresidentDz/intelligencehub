package com.zhixu.kb.presence;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.page.PageAccessService;
import com.zhixu.kb.page.PageLiveService;
import com.zhixu.kb.page.PageService;
import com.zhixu.kb.space.SpaceAccess;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/pages/{pageId}/presence")
public class PagePresenceController {
    private final PageService pages;
    private final PageAccessService pageAccess;
    private final PagePresenceService presence;
    private final PageLiveService liveEvents;

    public PagePresenceController(PageService pages, SpaceAccess ignoredAccess, PagePresenceService presence,
                                  PageLiveService liveEvents) {
        this.pages = pages;
        this.pageAccess = pages.pageAccess();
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
     * closes that composer's indicator. An optional {@code editingBoardId} (positive integer
     * or {@code null}) shares which board of this page the caller is editing; omitted keeps
     * the previous value and an explicit {@code null} clears it. It is ignored as {@code null}
     * when the caller cannot edit the page or the board does not belong to it and is not
     * deleted; a malformed value is a 400 like the cursor fields.
     */
    @PostMapping
    @SuppressWarnings("unchecked")
    Map<String, Object> heartbeat(@PathVariable String pageId, @RequestBody(required = false) Map<String, Object> body,
                                  User user) {
        PageService.PageRef ref = pages.refByKey(pageId);
        int key = ref.id();
        pages.require(key, user, Role.reader);
        boolean hasCursor = body != null && body.containsKey("cursor");
        boolean hasComment = body != null && body.containsKey("comment");
        boolean hasEditing = body != null && body.containsKey("editingBoardId");
        PagePresenceService.Cursor cursor = hasCursor ? parseCursor(body.get("cursor")) : null;
        PagePresenceService.Cursor comment = hasComment ? parseCursor(body.get("comment")) : null;
        Integer requestedBoard = hasEditing ? parseEditingBoardId(body.get("editingBoardId")) : null;
        Integer editingBoardId = null;
        if (requestedBoard != null) {
            boolean canWrite = pageAccess.canEdit(key, user);
            if (canWrite && presence.boardBelongsToPage(key, requestedBoard)) editingBoardId = requestedBoard;
        }
        Map<String, Object> result;
        if (!hasCursor && !hasComment) result = presence.touch(key, user.id());
        else if (hasCursor && hasComment) result = presence.touchBoth(key, user.id(), cursor, comment);
        else if (hasCursor) {
            result = cursor == null
                    ? presence.clearCursor(key, user.id())
                    : presence.touchCursor(key, user.id(), cursor);
        } else {
            result = comment == null
                    ? presence.clearComment(key, user.id())
                    : presence.touchComment(key, user.id(), comment);
        }
        if (hasEditing) result = presence.setEditingBoardId(key, user.id(), editingBoardId);
        broadcast(key, result);
        if (pageAccess.canViewAudience(key, user)) return result;
        Map<String, Object> masked = new java.util.LinkedHashMap<>(result);
        masked.put("readers", List.of());
        return masked;
    }

    /**
     * Parses {@code editingBoardId}: null clears, a positive integer is a board id. Strings,
     * booleans, fractions, zero and negative values are rejected with 400.
     */
    static Integer parseEditingBoardId(Object value) {
        if (value == null) return null;
        long id;
        if (value instanceof Integer || value instanceof Short || value instanceof Byte) {
            id = ((Number) value).longValue();
        } else if (value instanceof Long) {
            id = (Long) value;
        } else if (value instanceof java.math.BigInteger) {
            java.math.BigInteger big = (java.math.BigInteger) value;
            if (big.bitLength() > 31) throw ApiException.badRequest("画板编辑状态参数无效");
            id = big.longValue();
        } else {
            throw ApiException.badRequest("画板编辑状态参数无效");
        }
        if (id <= 0 || id > Integer.MAX_VALUE) throw ApiException.badRequest("画板编辑状态参数无效");
        return (int) id;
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
