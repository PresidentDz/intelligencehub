package com.zhixu.kb.aidp;

import com.zhixu.kb.auth.AuthInterceptor;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 把知识库的运行异常与用户反馈上报为 AI 诊断平台的问题单。
 *
 * <p>后端未处理异常按「异常类型 + 顶层堆栈 + 归一化消息」生成指纹，同一指纹 10 分钟内只上报一次
 * （sourceKey 带 10 分钟时间桶，平台侧同样幂等），每分钟最多上报 20 条，避免异常风暴压垮平台。
 * 上报在单独的守护线程中执行，不阻塞业务请求。
 */
@Component
public class AidpReporter {
    private static final Logger log = LoggerFactory.getLogger(AidpReporter.class);
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final Set<String> SEVERITIES = Set.of("CRITICAL", "HIGH", "MEDIUM", "LOW");
    private static final Set<String> FREQUENCIES = Set.of("always", "sometimes", "once");
    private static final long DEDUPE_MILLIS = 10 * 60_000L;
    private static final long SOURCE_KEY_BUCKET_MILLIS = 10 * 60_000L;
    private static final int MAX_REPORTS_PER_MINUTE = 20;
    private static final String PRODUCT = "知序知识库";

    private final AidpClient client;
    private final boolean reportEnabled;
    private final String version;
    private final String environment;

    private final ExecutorService executor = Executors.newSingleThreadExecutor(runnable -> {
        Thread thread = new Thread(runnable, "aidp-reporter");
        thread.setDaemon(true);
        return thread;
    });
    private final ConcurrentHashMap<String, Long> lastReported = new ConcurrentHashMap<>();
    private final Object rateLock = new Object();
    private long windowStart = 0L;
    private int windowCount = 0;

    private final AtomicLong reportsSent = new AtomicLong();
    private volatile String lastHeartbeatStatus;
    private volatile boolean lastHeartbeatOk;
    private volatile LocalDateTime lastHeartbeatAt;
    private volatile String lastCaseNo;
    private volatile LocalDateTime lastReportAt;

    public AidpReporter(AidpClient client,
                        @Value("${aidp.report-enabled:true}") boolean reportEnabled,
                        @Value("${aidp.app-version:2.0.0}") String version,
                        @Value("${aidp.environment:local}") String environment) {
        this.client = client;
        this.reportEnabled = reportEnabled;
        this.version = version;
        this.environment = environment;
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }

    public boolean enabled() {
        return client.isEnabled() && reportEnabled;
    }

    // ------------------------------------------------------------------ 后端未处理异常

    /** 在全局异常处理器中调用：异步上报未处理异常，绝不向调用方抛出异常。 */
    public void reportUnhandled(Throwable error, HttpServletRequest request) {
        if (!enabled() || error == null) return;
        try {
            String fingerprint = fingerprint(error);
            if (!shouldReport(fingerprint)) return;
            String stack = stackTrace(error, 100_000);
            String method = request == null ? "" : request.getMethod();
            String uri = request == null ? "" : request.getRequestURI();
            String query = request == null ? null : request.getQueryString();
            String user = describeUser(request);
            String traceId = request == null ? null : request.getHeader("X-Request-Id");
            if (traceId == null || traceId.isBlank()) traceId = "kb-" + UUID.randomUUID().toString().replace("-", "").substring(0, 16);
            String key = "kb-ex-" + shortHash(fingerprint + ":" + (System.currentTimeMillis() / SOURCE_KEY_BUCKET_MILLIS));
            String finalTraceId = traceId;

            executor.submit(() -> {
                try {
                    sendUnhandled(error, fingerprint, stack, method, uri, query, user, finalTraceId, key);
                } catch (Exception ex) {
                    log.warn("上报后端异常到 AI 诊断平台失败：{}", ex.toString());
                }
            });
        } catch (Exception ex) {
            log.warn("构造后端异常上报内容失败：{}", ex.toString());
        }
    }

    private void sendUnhandled(Throwable error, String fingerprint, String stack, String method, String uri,
                               String query, String user, String traceId, String sourceKey) {
        String message = error.getMessage() == null ? "" : error.getMessage().trim();
        String title = "知识库后端异常：" + error.getClass().getSimpleName()
                + (message.isEmpty() ? "" : "：" + truncate(oneLine(message), 150));

        StringBuilder description = new StringBuilder();
        description.append("知识库后端出现未处理的异常（HTTP 500）。\n\n");
        description.append("异常类型：").append(error.getClass().getName()).append('\n');
        if (!message.isEmpty()) description.append("异常消息：").append(truncate(message, 500)).append('\n');
        if (!uri.isEmpty()) description.append("请求：").append(method).append(' ').append(uri)
                .append(query == null || query.isBlank() ? "" : "?" + truncate(query, 200)).append('\n');
        if (user != null) description.append("用户：").append(user).append('\n');
        description.append("时间：").append(TIME.format(LocalDateTime.now())).append('\n');
        description.append("环境：").append(environment).append(" · 版本 ").append(version).append('\n');
        description.append("TraceId：").append(traceId).append('\n');
        description.append("指纹：").append(fingerprint).append("\n\n");
        description.append("堆栈（前 3000 字，完整内容见附件 stacktrace.txt）：\n");
        description.append(truncate(stack, 3000));

        List<Long> attachmentIds = new ArrayList<>();
        try {
            String fileName = "stacktrace-" + DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").format(LocalDateTime.now()) + ".txt";
            byte[] bytes = ("TraceId: " + traceId + "\n" + stack).getBytes(StandardCharsets.UTF_8);
            client.uploadAttachment(fileName, bytes, "text/plain").ifPresent(attachmentIds::add);
        } catch (Exception ex) {
            log.debug("上传堆栈附件失败，将继续创建问题单：{}", ex.toString());
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("title", truncate(title, 240));
        payload.put("description", truncate(description.toString(), 8000));
        payload.put("channel", "auto-exception");
        payload.put("severity", "HIGH");
        payload.put("reporter", user == null ? "intelligencehub" : truncate(user, 128));
        payload.put("environment", truncate(environment, 64));
        payload.put("traceId", truncate(traceId, 128));
        payload.put("pageUrl", truncate(uri.isEmpty() ? "intelligencehub" : method + " " + uri, 1000));
        payload.put("errorCode", truncate(error.getClass().getSimpleName(), 128));
        payload.put("errorText", truncate(message, 1000));
        payload.put("expectedBehavior", "请求正常处理并返回业务响应，不出现未处理异常");
        payload.put("actualBehavior", "服务端返回 500 服务器内部错误");
        payload.put("frequency", "sometimes");
        payload.put("product", PRODUCT);
        payload.put("productVersion", truncate(version, 64));
        payload.put("sourceKey", sourceKey);
        if (!attachmentIds.isEmpty()) payload.put("attachmentIds", attachmentIds);
        Map<String, Object> extra = new LinkedHashMap<>();
        extra.put("source", "intelligencehub-backend");
        extra.put("exception", error.getClass().getName());
        extra.put("fingerprint", fingerprint);
        payload.put("extra", extra);

        client.createCase(payload).ifPresentOrElse(result -> {
            lastCaseNo = result.caseNo();
            lastReportAt = LocalDateTime.now();
            reportsSent.incrementAndGet();
            log.info("已将后端异常上报到 AI 诊断平台：{}（caseNo={}，deduplicated={}）",
                    error.getClass().getSimpleName(), result.caseNo(), result.deduplicated());
        }, () -> log.warn("上报后端异常到 AI 诊断平台未成功（平台不可用或配置有误）"));
    }

    // ------------------------------------------------------------------ 用户反馈

    /** 同步上报用户反馈，返回平台问题单号；失败时抛出 ApiException 供前端提示。 */
    public AidpClient.ReportedCase reportFeedback(User user, Map<String, Object> body, HttpServletRequest request) {
        if (!client.isEnabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "诊断平台尚未接入，暂时无法提交反馈");
        }
        String title = Input.required(body, "title", 240, "请填写问题标题");
        String description = Input.text(body, "description", 8000).trim();
        String expected = Input.text(body, "expectedBehavior", 2000).trim();
        String actual = Input.text(body, "actualBehavior", 2000).trim();
        String errorText = Input.text(body, "errorText", 1000).trim();
        String pageUrl = Input.text(body, "pageUrl", 1000).trim();
        String frequency = Input.text(body, "frequency", 32).trim().toLowerCase(Locale.ROOT);
        if (!frequency.isEmpty() && !FREQUENCIES.contains(frequency)) {
            throw ApiException.badRequest("参数 frequency 无效");
        }
        String severity = Input.text(body, "severity", 16).trim().toUpperCase(Locale.ROOT);
        if (!severity.isEmpty() && !SEVERITIES.contains(severity)) {
            throw ApiException.badRequest("参数 severity 无效");
        }
        if (description.isEmpty() && expected.isEmpty() && actual.isEmpty() && errorText.isEmpty()) {
            throw ApiException.badRequest("请补充问题描述、期望结果或实际结果");
        }
        if (pageUrl.isEmpty() && request != null) {
            String referer = request.getHeader("Referer");
            if (referer != null && !referer.isBlank()) pageUrl = referer;
        }

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("title", title);
        payload.put("description", description.isEmpty() ? title : description);
        payload.put("channel", "web-feedback");
        payload.put("reporter", truncate(user.name() + " (" + user.username() + ")", 128));
        payload.put("environment", truncate(environment, 64));
        payload.put("pageUrl", truncate(pageUrl, 1000));
        payload.put("expectedBehavior", expected.isEmpty() ? null : expected);
        payload.put("actualBehavior", actual.isEmpty() ? null : actual);
        payload.put("errorText", errorText.isEmpty() ? null : errorText);
        payload.put("frequency", frequency.isEmpty() ? null : frequency);
        if (!severity.isEmpty()) payload.put("severity", severity);
        payload.put("product", PRODUCT);
        payload.put("productVersion", truncate(version, 64));
        Map<String, Object> extra = new LinkedHashMap<>();
        extra.put("source", "intelligencehub-web");
        extra.put("username", user.username());
        if (request != null) {
            String ua = request.getHeader("User-Agent");
            if (ua != null && !ua.isBlank()) extra.put("userAgent", truncate(ua, 300));
        }
        payload.put("extra", extra);

        AidpClient.ReportedCase result = client.createCase(payload)
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_GATEWAY, "诊断平台暂时不可用，反馈未提交，请稍后重试"));
        lastCaseNo = result.caseNo();
        lastReportAt = LocalDateTime.now();
        reportsSent.incrementAndGet();
        return result;
    }

    // ------------------------------------------------------------------ 状态与心跳记录

    void recordHeartbeat(String status, boolean ok) {
        lastHeartbeatStatus = status;
        lastHeartbeatOk = ok;
        lastHeartbeatAt = LocalDateTime.now();
    }

    public Map<String, Object> status() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("enabled", client.isEnabled());
        result.put("reportEnabled", enabled());
        result.put("appId", client.appId());
        result.put("version", version);
        result.put("environment", environment);
        result.put("lastHeartbeatStatus", lastHeartbeatStatus);
        result.put("lastHeartbeatOk", lastHeartbeatOk);
        result.put("lastHeartbeatAt", lastHeartbeatAt == null ? null : TIME.format(lastHeartbeatAt));
        result.put("lastReportedCaseNo", lastCaseNo);
        result.put("lastReportAt", lastReportAt == null ? null : TIME.format(lastReportAt));
        result.put("reportsSent", reportsSent.get());
        return result;
    }

    // ------------------------------------------------------------------ 内部工具

    private boolean shouldReport(String fingerprint) {
        long now = System.currentTimeMillis();
        Long previous = lastReported.get(fingerprint);
        if (previous != null && now - previous < DEDUPE_MILLIS) return false;
        synchronized (rateLock) {
            if (now - windowStart >= 60_000L) {
                windowStart = now;
                windowCount = 0;
            }
            if (windowCount >= MAX_REPORTS_PER_MINUTE) return false;
            windowCount++;
        }
        lastReported.put(fingerprint, now);
        if (lastReported.size() > 500) {
            lastReported.entrySet().removeIf(entry -> now - entry.getValue() > DEDUPE_MILLIS);
        }
        return true;
    }

    private static String fingerprint(Throwable error) {
        String message = error.getMessage() == null ? "" : error.getMessage();
        String normalized = message.replaceAll("[0-9a-fA-F]{8}-[0-9a-fA-F-]{27,}", "<uuid>")
                .replaceAll("\\d+", "#")
                .replaceAll("\\s+", " ")
                .trim();
        String top = "";
        StackTraceElement[] frames = error.getStackTrace();
        if (frames != null && frames.length > 0) {
            StackTraceElement frame = frames[0];
            top = frame.getClassName() + "." + frame.getMethodName() + ":" + frame.getLineNumber();
        }
        return error.getClass().getName() + "|" + top + "|" + truncate(normalized, 160);
    }

    private static String describeUser(HttpServletRequest request) {
        if (request == null) return null;
        Object attr = request.getAttribute(AuthInterceptor.class.getName() + ".user");
        if (attr instanceof User user) return user.name() + " (" + user.username() + ")";
        return null;
    }

    private static String stackTrace(Throwable error, int max) {
        StringWriter writer = new StringWriter();
        error.printStackTrace(new PrintWriter(writer));
        return truncate(writer.toString(), max);
    }

    private static String shortHash(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest).substring(0, 32);
        } catch (Exception ex) {
            return Integer.toHexString(value.hashCode());
        }
    }

    private static String oneLine(String text) {
        return text.replaceAll("[\\r\\n\\t]+", " ").replaceAll(" {2,}", " ").trim();
    }

    private static String truncate(String text, int max) {
        if (text == null) return null;
        return text.length() <= max ? text : text.substring(0, max);
    }
}
