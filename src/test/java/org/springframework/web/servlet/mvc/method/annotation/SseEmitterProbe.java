package org.springframework.web.servlet.mvc.method.annotation;

import org.springframework.http.MediaType;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

/** Captures SseEmitter events without an HTTP container for main-method integration checks. */
public final class SseEmitterProbe {
    private final List<Object> events = new CopyOnWriteArrayList<>();
    private final AtomicBoolean completed = new AtomicBoolean();
    private final ResponseBodyEmitter.Handler handler = new ResponseBodyEmitter.Handler() {
        @Override
        public void send(Object object, MediaType mediaType) {
            events.add(object);
        }

        @Override
        public void send(Set<ResponseBodyEmitter.DataWithMediaType> dataToSend) {
            for (ResponseBodyEmitter.DataWithMediaType item : dataToSend) events.add(item.getData());
        }

        @Override
        public void complete() {
            completed.set(true);
        }

        @Override
        public void completeWithError(Throwable failure) {
            completed.set(true);
        }

        @Override
        public void onTimeout(Runnable callback) {
        }

        @Override
        public void onError(Consumer<Throwable> callback) {
        }

        @Override
        public void onCompletion(Runnable callback) {
        }
    };

    public SseEmitterProbe(SseEmitter emitter) throws IOException {
        emitter.initialize(handler);
    }

    public List<Object> events() {
        return events;
    }

    public boolean completed() {
        return completed.get();
    }

    public boolean hasType(String type) {
        return events.stream().anyMatch(event -> event instanceof Map<?, ?> map
                && type.equals(map.get("type")));
    }

    public boolean hasText(String text) {
        return events.stream().anyMatch(event -> String.valueOf(event).contains(text));
    }
}
