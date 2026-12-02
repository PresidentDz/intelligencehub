package com.zhixu.kb.notification;

import com.zhixu.kb.auth.User;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/notifications")
public class NotificationController {
    private final NotificationService notifications;

    public NotificationController(NotificationService notifications) {
        this.notifications = notifications;
    }

    /** The caller's inbox plus the unread badge count. */
    @GetMapping
    Map<String, Object> list(User user) {
        return notifications.list(user.id());
    }

    @PostMapping("/{id}/read")
    Map<String, Object> read(@PathVariable int id, User user) {
        notifications.markRead(user.id(), id);
        return Map.of("ok", true);
    }

    @PostMapping("/read-all")
    Map<String, Object> readAll(User user) {
        notifications.markAllRead(user.id());
        return Map.of("ok", true);
    }
}
