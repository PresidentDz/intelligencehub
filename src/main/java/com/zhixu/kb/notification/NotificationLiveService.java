package com.zhixu.kb.notification;

import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * One push channel per signed-in user. Every browser tab subscribes here, so a mention
 * reaches the recipient even when the article that triggered it is not open on their screen.
 */
@Service
public class NotificationLiveService {
    private static final long EMITTER_TIMEOUT_MS = 30 * 60_000L;
    private static final long HEARTBEAT_SECONDS = 15;

    private final Map<Integer, Set<SseEmitter>> subscribers = new ConcurrentHashMap<>();
    private final ScheduledExecutorService heartbeat = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "notification-live-heartbeat");
        thread.setDaemon(true);
        return thread;
    });

    public NotificationLiveService() {
        heartbeat.scheduleAtFixedRate(this::beat, HEARTBEAT_SECONDS, HEARTBEAT_SECONDS, TimeUnit.SECONDS);
    }

    /** Registers one tab. The caller has already authenticated the user. */
    public SseEmitter subscribe(int userId) {
        SseEmitter emitter = new SseEmitter(EMITTER_TIMEOUT_MS);
        subscribers.computeIfAbsent(userId, ignored -> ConcurrentHashMap.newKeySet()).add(emitter);
        emitter.onCompletion(() -> remove(userId, emitter));
        emitter.onTimeout(() -> remove(userId, emitter));
        emitter.onError(error -> remove(userId, emitter));
        Map<String, Object> hello = new LinkedHashMap<>();
        hello.put("type", "hello");
        send(userId, emitter, hello);
        return emitter;
    }

    /** A new notification, carrying enough detail for an immediate in-app toast. */
    public void publish(int userId, Map<String, Object> message) {
        Set<SseEmitter> set = subscribers.get(userId);
        if (set == null || set.isEmpty()) return;
        for (SseEmitter emitter : set) send(userId, emitter, message);
    }

    /** Read state changed in another tab; clients only need to reload their inbox. */
    public void publishChanged(int userId) {
        Map<String, Object> message = new LinkedHashMap<>();
        message.put("type", "notifications-changed");
        message.put("at", System.currentTimeMillis());
        publish(userId, message);
    }

    private void beat() {
        subscribers.forEach((userId, set) -> {
            for (SseEmitter emitter : set) {
                try {
                    synchronized (emitter) {
                        emitter.send(SseEmitter.event().comment("ping"));
                    }
                } catch (Exception e) {
                    remove(userId, emitter);
                }
            }
        });
    }

    private void send(int userId, SseEmitter emitter, Map<String, Object> data) {
        try {
            synchronized (emitter) {
                emitter.send(data);
            }
        } catch (IOException | IllegalStateException e) {
            remove(userId, emitter);
        }
    }

    private void remove(int userId, SseEmitter emitter) {
        Set<SseEmitter> set = subscribers.get(userId);
        if (set == null) return;
        set.remove(emitter);
        if (set.isEmpty()) subscribers.remove(userId, set);
        try {
            emitter.complete();
        } catch (Exception ignored) {
            // Already closed.
        }
    }
}
