package com.zhixu.kb.board;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.page.PageService;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

/**
 * The board API of PRD §6.2.
 *
 * <p>A board is a block of a page, so every route checks the page permission first: reading
 * needs the reader role, writing the editor role. A rejected request never carries any canvas
 * content.
 */
@RestController
@RequestMapping("/api")
public class BoardController {
    private final BoardService boards;
    private final BoardCollabService collab;
    private final PageService pages;

    public BoardController(BoardService boards, BoardCollabService collab, PageService pages) {
        this.boards = boards;
        this.collab = collab;
        this.pages = pages;
    }

    /** Creates an empty board in a page. */
    @PostMapping("/pages/{pageKey}/boards")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> create(@PathVariable String pageKey, @RequestBody(required = false) Map<String, Object> body,
                               User user) {
        int pageId = pages.refByKey(pageKey).id();
        String title = body == null ? "" : Input.text(body, "title", BoardService.MAX_TITLE);
        return boards.create(pageId, title, user);
    }

    /** The boards of a page, without their canvas content. */
    @GetMapping("/pages/{pageKey}/boards")
    Map<String, Object> list(@PathVariable String pageKey, User user) {
        int pageId = pages.refByKey(pageKey).id();
        return Map.of("boards", boards.list(pageId, user));
    }

    /** A board with its whole object tree. */
    @GetMapping("/boards/{boardId}")
    Map<String, Object> detail(@PathVariable int boardId, User user) {
        return boards.detail(boardId, user);
    }

    /** Renames a board or switches its theme. */
    @PutMapping("/boards/{boardId}")
    Map<String, Object> update(@PathVariable int boardId, @RequestBody Map<String, Object> body, User user) {
        return boards.update(boardId, body, user);
    }

    /** Moves a board to the trash. It disappears with its page. */
    @DeleteMapping("/boards/{boardId}")
    Map<String, Object> delete(@PathVariable int boardId, User user) {
        boards.delete(boardId, user);
        return Map.of("deleted", true);
    }

    /**
     * Applies a batch of canvas operations. The server sequences them and writes them to the
     * database before it answers.
     */
    @PostMapping("/boards/{boardId}/ops")
    Map<String, Object> ops(@PathVariable int boardId, @RequestBody Map<String, Object> body, User user) {
        long baseSeq = number(body, "baseSeq");
        String clientId = Input.text(body, "clientId", 64);
        Object rawOps = body.get("ops");
        if (!(rawOps instanceof List<?> list)) throw ApiException.badRequest("画板操作不能为空");
        return collab.apply(boardId, baseSeq, clientId, list, user);
    }

    /** The operations a client is missing, or an instruction to reload the board. */
    @GetMapping("/boards/{boardId}/ops")
    Map<String, Object> opsSince(@PathVariable int boardId,
                                 @RequestParam(name = "since", defaultValue = "0") long since, User user) {
        return collab.since(boardId, since, user);
    }

    private static long number(Map<String, Object> body, String key) {
        Object value = body.get(key);
        if (value == null || String.valueOf(value).isBlank()) return 0;
        if (value instanceof Number n) return n.longValue();
        try {
            return Long.parseLong(String.valueOf(value));
        } catch (NumberFormatException e) {
            throw ApiException.badRequest("参数 " + key + " 必须是数字");
        }
    }
}
