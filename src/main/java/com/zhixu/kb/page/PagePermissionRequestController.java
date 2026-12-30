package com.zhixu.kb.page;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** Page permission request API (PRD page-permission-request §4.3-§4.7). */
@RestController
@RequestMapping("/api")
public class PagePermissionRequestController {
    private final PagePermissionRequestService requests;

    public PagePermissionRequestController(PagePermissionRequestService requests) {
        this.requests = requests;
    }

    @GetMapping("/pages/{key}/permission-request-context")
    Map<String, Object> context(@PathVariable String key, User user) {
        return requests.context(key, user);
    }

    @PostMapping("/pages/{key}/permission-requests")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> submit(@PathVariable String key, @RequestBody Map<String, Object> body, User user) {
        return requests.submit(key, body, user);
    }

    @GetMapping("/pages/{key}/permission-requests")
    Map<String, Object> pending(@PathVariable String key,
                                @RequestParam(required = false) String status,
                                @RequestParam(required = false) String cursor,
                                @RequestParam(required = false) String limit,
                                User user) {
        return requests.pending(key, status, cursor, parseLimit(limit), user);
    }

    @PostMapping("/pages/{key}/permission-requests/{requestId}/approve")
    Map<String, Object> approve(@PathVariable String key, @PathVariable String requestId,
                                @RequestBody Map<String, Object> body, User user) {
        return requests.approve(key, parseRequestId(requestId), body, user);
    }

    @PostMapping("/pages/{key}/permission-requests/{requestId}/reject")
    Map<String, Object> reject(@PathVariable String key, @PathVariable String requestId,
                               @RequestBody Map<String, Object> body, User user) {
        return requests.reject(key, parseRequestId(requestId), body, user);
    }

    private static int parseLimit(String raw) {
        if (raw == null) return 50;
        return parseInteger(raw, "limit 必须是 1 到 100 的整数");
    }

    private static int parseRequestId(String raw) {
        return parseInteger(raw, "申请 ID 无效");
    }

    private static int parseInteger(String raw, String message) {
        String value = raw == null ? "" : raw.trim();
        if (!value.matches("[+-]?\\d+")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", message);
        }
        try {
            return Integer.parseInt(value);
        } catch (NumberFormatException ex) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", message);
        }
    }
}
