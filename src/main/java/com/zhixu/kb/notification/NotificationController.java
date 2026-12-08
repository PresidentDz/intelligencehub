package com.zhixu.kb.notification;

import com.zhixu.kb.auth.User;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.Map;

@RestController
@RequestMapping("/api/notifications")
public class NotificationController {
    private final NotificationService notifications;
    private final NotificationLiveService liveEvents;

    public NotificationController(NotificationService notifications, NotificationLiveService liveEvents) {
        this.notifications = notifications;
        this.liveEvents = liveEvents;
    }

    /** Per-user push channel; EventSource reconnects automatically after a drop. */
    @GetMapping("/live")
    SseEmitter live(User user, HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Accel-Buffering", "no");
        return liveEvents.subscribe(user.id());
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
