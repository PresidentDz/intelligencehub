package com.zhixu.kb.shortcut;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * The signed-in user's sidebar shortcuts.
 *
 * <p>Every route works on the session user; no request may name another account, and the
 * response never carries article bodies.
 */
@RestController
@RequestMapping("/api/shortcuts")
public class ShortcutController {
    private final ShortcutService shortcuts;

    public ShortcutController(ShortcutService shortcuts) {
        this.shortcuts = shortcuts;
    }

    @GetMapping
    Map<String, Object> list(User user) {
        return Map.of("shortcuts", shortcuts.list(user));
    }

    /**
 * Pins a page or a space. Pinning the same target twice is a no-op that reports
 * {@code created: false} instead of creating a second entry.
     */
    @PostMapping
    ResponseEntity<Map<String, Object>> add(@RequestBody Map<String, Object> body, User user) {
        String targetType = targetType(body);
        int targetId = targetId(body);
        ShortcutService.AddResult result = shortcuts.add(targetType, targetId, user);
        return ResponseEntity.status(result.created() ? HttpStatus.CREATED : HttpStatus.OK)
                .body(Map.of("shortcut", result.item(), "created", result.created()));
    }

    @DeleteMapping("/{id}")
    Map<String, Object> remove(@PathVariable int id, User user) {
        shortcuts.remove(id, user);
        return Map.of("ok", true);
    }

    /** Rewrites the order of the caller's shortcuts; the ids are listed in the wanted order. */
    @PutMapping("/order")
    Map<String, Object> order(@RequestBody Map<String, Object> body, User user) {
        Object raw = body.get("ids");
        if (!(raw instanceof List<?> list) || list.isEmpty()) throw ApiException.badRequest("参数无效");
        List<Integer> ids = new ArrayList<>();
        for (Object value : list) {
            if (!(value instanceof Number number) || number.intValue() <= 0)
                throw ApiException.badRequest("参数无效");
            ids.add(number.intValue());
        }
        shortcuts.reorder(ids, user);
        return Map.of("ok", true);
    }

    private static String targetType(Map<String, Object> body) {
        Object value = body.get("targetType");
        String type = value == null ? "" : String.valueOf(value);
        if (!ShortcutService.PAGE.equals(type) && !ShortcutService.SPACE.equals(type))
            throw ApiException.badRequest("参数无效");
        return type;
    }

    private static int targetId(Map<String, Object> body) {
        Object value = body.get("targetId");
        int id;
        if (value instanceof Number number) id = number.intValue();
        else {
            String text = value == null ? "" : String.valueOf(value).trim();
            if (!text.matches("-?\\d+")) throw ApiException.badRequest("参数无效");
            id = Integer.parseInt(text);
        }
        if (id <= 0) throw ApiException.badRequest("参数无效");
        return id;
    }
}
