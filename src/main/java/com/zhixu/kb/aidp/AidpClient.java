package com.zhixu.kb.aidp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * 企业级 AI 诊断平台（ai-diagnosis-platform）开放接口客户端。
 *
 * <p>按 docs/open-api.md 的约定对每次请求做 HMAC-SHA256 签名（X-App-Id / X-Timestamp /
 * X-Nonce / X-Signature），用于上报心跳、创建问题单与上传附件。所有方法都不会抛出异常：
 * 平台不可达或返回错误时只记录日志并返回空结果，避免监控通道反过来影响知识库主流程。
 */
@Component
public class AidpClient {
    private static final Logger log = LoggerFactory.getLogger(AidpClient.class);
    private static final String PREFIX = "/api/open/v1";

    private final boolean enabled;
    private final String baseUrl;
    private final String appId;
    private final String appSecret;
    private final Duration timeout;
    private final ObjectMapper mapper;
    private final HttpClient http;

    public AidpClient(@Value("${aidp.enabled:false}") boolean enabled,
                      @Value("${aidp.base-url:http://localhost:8088}") String baseUrl,
                      @Value("${aidp.app-id:}") String appId,
                      @Value("${aidp.app-secret:}") String appSecret,
                      @Value("${aidp.request-timeout-ms:5000}") long timeoutMs,
                      ObjectMapper mapper) {
        this.enabled = enabled;
        this.baseUrl = baseUrl == null ? "" : baseUrl.replaceAll("/+$", "");
        this.appId = appId == null ? "" : appId.trim();
        this.appSecret = appSecret == null ? "" : appSecret.trim();
        this.timeout = Duration.ofMillis(Math.max(500, timeoutMs));
        this.mapper = mapper;
        this.http = HttpClient.newBuilder().connectTimeout(this.timeout).build();
    }

    /** 只有显式开启并配置了 appId / secret / baseUrl 才会向平台发送请求。 */
    public boolean isEnabled() {
        return enabled && !appId.isEmpty() && !appSecret.isEmpty() && !baseUrl.isEmpty();
    }

    public String appId() {
        return appId;
    }

    /** 连通性检查：返回平台返回的 appName，失败返回空。 */
    public Optional<String> ping() {
        if (!isEnabled()) return Optional.empty();
        return send("GET", PREFIX + "/ping", null, null, Map.of())
                .flatMap(res -> readTree(res.body()))
                .map(node -> node.path("appName").asText(appId));
    }

    /** 上报心跳（OK / DEGRADED / DOWN）。 */
    public boolean heartbeat(String status, String version, Map<String, Object> meta) {
        if (!isEnabled()) return false;
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", status);
        body.put("version", version);
        body.put("meta", meta);
        return send("POST", PREFIX + "/heartbeat", json(body), "application/json", Map.of())
                .map(res -> res.statusCode() >= 200 && res.statusCode() < 300)
                .orElse(false);
    }

    /** 上传附件（原始字节），返回附件 ID。 */
    public Optional<Long> uploadAttachment(String fileName, byte[] bytes, String contentType) {
        if (!isEnabled()) return Optional.empty();
        String encodedName = URLEncoder.encode(fileName, StandardCharsets.UTF_8).replace("+", "%20");
        String type = contentType == null || contentType.isBlank() ? "application/octet-stream" : contentType;
        return send("POST", PREFIX + "/attachments", bytes, type, Map.of("X-File-Name", encodedName))
                .filter(res -> res.statusCode() >= 200 && res.statusCode() < 300)
                .flatMap(res -> readTree(res.body()))
                .map(node -> node.path("id").asLong())
                .filter(id -> id > 0);
    }

    /** 创建问题单（支持 sourceKey 幂等）。 */
    public Optional<ReportedCase> createCase(Map<String, Object> payload) {
        if (!isEnabled()) return Optional.empty();
        return send("POST", PREFIX + "/cases", json(payload), "application/json", Map.of())
                .filter(res -> res.statusCode() >= 200 && res.statusCode() < 300)
                .flatMap(res -> readTree(res.body()))
                .map(node -> new ReportedCase(node.path("caseNo").asText(""),
                        node.path("deduplicated").asBoolean(false)));
    }

    public record ReportedCase(String caseNo, boolean deduplicated) {}

    // ------------------------------------------------------------------ 内部：签名与 HTTP

    private byte[] json(Object value) {
        try {
            return mapper.writeValueAsBytes(value);
        } catch (Exception ex) {
            throw new IllegalStateException("无法序列化上报内容", ex);
        }
    }

    private Optional<JsonNode> readTree(String body) {
        if (body == null || body.isBlank()) return Optional.empty();
        try {
            return Optional.of(mapper.readTree(body));
        } catch (Exception ex) {
            log.warn("AI 诊断平台返回内容不是合法 JSON：{}", abbreviate(body, 200));
            return Optional.empty();
        }
    }

    private Optional<HttpResponse<String>> send(String method, String path, byte[] body, String contentType,
                                                Map<String, String> extraHeaders) {
        try {
            byte[] payload = body == null ? new byte[0] : body;
            String timestamp = String.valueOf(System.currentTimeMillis() / 1000);
            String nonce = UUID.randomUUID().toString().replace("-", "");
            String signature = sign(method, path, timestamp, nonce, payload);

            HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .timeout(timeout)
                    .header("X-App-Id", appId)
                    .header("X-Timestamp", timestamp)
                    .header("X-Nonce", nonce)
                    .header("X-Signature", signature);
            if (contentType != null) builder.header("Content-Type", contentType);
            extraHeaders.forEach(builder::header);
            if ("GET".equals(method)) {
                builder.GET();
            } else {
                builder.method(method, HttpRequest.BodyPublishers.ofByteArray(payload));
            }
            HttpResponse<String> response = http.send(builder.build(), HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                log.warn("AI 诊断平台 {} {} 返回 {}：{}", method, path, response.statusCode(), abbreviate(response.body(), 200));
                return Optional.empty();
            }
            return Optional.of(response);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            log.warn("调用 AI 诊断平台被中断：{} {}", method, path);
            return Optional.empty();
        } catch (Exception ex) {
            log.warn("调用 AI 诊断平台失败（{} {}）：{}", method, path, ex.toString());
            return Optional.empty();
        }
    }

    private String sign(String method, String path, String timestamp, String nonce, byte[] body) throws Exception {
        String canonical = method + "\n" + path + "\n" + appId + "\n" + timestamp + "\n" + nonce + "\n" + sha256Hex(body);
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(appSecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return HexFormat.of().formatHex(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)));
    }

    static String sha256Hex(byte[] data) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    }

    private static String abbreviate(String text, int max) {
        if (text == null) return "";
        return text.length() <= max ? text : text.substring(0, max) + "…";
    }
}
