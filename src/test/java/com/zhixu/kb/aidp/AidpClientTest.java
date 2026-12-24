package com.zhixu.kb.aidp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Checks AidpClient's HMAC signing and request shapes against a local stub of the
 * ai-diagnosis-platform open API. No JUnit dependency: run with
 * {@code mvn test -Dtest=AidpClientTest} or call {@link #main(String[])}.
 */
public final class AidpClientTest {
    private static final String SECRET = "test-secret-0123456789abcdef";
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static int checks = 0;

    public static void main(String[] args) throws Exception {
        AidpClientTest test = new AidpClientTest();
        test.testSignedRequestsAgainstStub();
        test.testDisabledClientDoesNothing();
        test.testBadSecretReturnsEmpty();
        System.out.println("ok AidpClientTest (" + checks + " assertions)");
    }

    public void testSignedRequestsAgainstStub() throws Exception {
        AtomicBoolean signatureValid = new AtomicBoolean(true);
        AtomicBoolean heartbeatSeen = new AtomicBoolean(false);
        AtomicBoolean fileNameDecoded = new AtomicBoolean(false);
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/open/v1", exchange -> {
            byte[] body = exchange.getRequestBody().readAllBytes();
            if (!verifySignature(exchange, body)) signatureValid.set(false);
            String path = exchange.getRequestURI().getPath();
            if ("/api/open/v1/ping".equals(path)) {
                respond(exchange, 200, "{\"ok\":true,\"appId\":\"kb-test\",\"appName\":\"知序知识库\"}");
            } else if ("/api/open/v1/heartbeat".equals(path)) {
                JsonNode json = MAPPER.readTree(body);
                if ("OK".equals(json.path("status").asText()) && "2.0.0".equals(json.path("version").asText())
                        && json.path("meta").path("db").asBoolean()) {
                    heartbeatSeen.set(true);
                }
                respond(exchange, 200, "{\"ok\":true}");
            } else if ("/api/open/v1/attachments".equals(path)) {
                String raw = exchange.getRequestHeaders().getFirst("X-File-Name");
                String decoded = URLDecoder.decode(raw, StandardCharsets.UTF_8);
                if ("stacktrace-1.txt".equals(decoded) && "text/plain".equals(exchange.getRequestHeaders().getFirst("Content-Type"))) {
                    fileNameDecoded.set(true);
                }
                respond(exchange, 201, "{\"id\":42,\"fileName\":\"stacktrace-1.txt\"}");
            } else if ("/api/open/v1/cases".equals(path)) {
                JsonNode json = MAPPER.readTree(body);
                if (!"kb-ex-abc".equals(json.path("sourceKey").asText())
                        || json.path("attachmentIds").get(0).asLong() != 42L
                        || !"知序知识库".equals(json.path("product").asText())) {
                    signatureValid.set(false);
                }
                respond(exchange, 201, "{\"id\":7,\"caseNo\":\"CASE-20261224-00007\",\"status\":\"RECEIVED\",\"severity\":\"HIGH\",\"deduplicated\":false}");
            } else {
                respond(exchange, 404, "{\"error\":\"not found\",\"code\":\"NOT_FOUND\"}");
            }
        });
        server.start();
        try {
            String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort();
            AidpClient client = new AidpClient(true, baseUrl, "kb-test", SECRET, 3000, MAPPER);
            assertTrue("client enabled", client.isEnabled());
            assertEqual("知序知识库", client.ping().orElse(""), "ping returns appName");

            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("db", true);
            assertTrue("heartbeat accepted", client.heartbeat("OK", "2.0.0", meta));
            assertTrue("heartbeat payload correct", heartbeatSeen.get());

            byte[] stack = "java.lang.IllegalStateException: boom".getBytes(StandardCharsets.UTF_8);
            assertEqual(42L, client.uploadAttachment("stacktrace-1.txt", stack, "text/plain").orElse(0L), "attachment id");
            assertTrue("file name is URL-encoded and decoded by server", fileNameDecoded.get());

            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("title", "知识库后端异常：IllegalStateException：boom");
            payload.put("product", "知序知识库");
            payload.put("sourceKey", "kb-ex-abc");
            payload.put("attachmentIds", java.util.List.of(42L));
            AidpClient.ReportedCase created = client.createCase(payload).orElse(null);
            assertTrue("case created", created != null && "CASE-20261224-00007".equals(created.caseNo()));
            assertTrue("signature valid for all requests", signatureValid.get());
        } finally {
            server.stop(0);
        }
    }

    public void testDisabledClientDoesNothing() throws Exception {
        AidpClient disabled = new AidpClient(false, "http://127.0.0.1:1", "kb-test", SECRET, 500, MAPPER);
        assertTrue("disabled client", !disabled.isEnabled());
        assertTrue("disabled ping empty", disabled.ping().isEmpty());
        assertTrue("disabled heartbeat false", !disabled.heartbeat("OK", "2.0.0", Map.of()));
        assertTrue("disabled create empty", disabled.createCase(Map.of("title", "x")).isEmpty());
    }

    public void testBadSecretReturnsEmpty() throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/open/v1", exchange -> {
            exchange.getRequestBody().readAllBytes();
            respond(exchange, 401, "{\"error\":\"签名校验失败\",\"code\":\"AUTH_SIGNATURE_MISMATCH\"}");
        });
        server.start();
        try {
            AidpClient client = new AidpClient(true, "http://127.0.0.1:" + server.getAddress().getPort(),
                    "kb-test", "wrong-secret", 3000, MAPPER);
            assertTrue("401 yields empty result", client.createCase(Map.of("title", "x")).isEmpty());
            assertTrue("401 heartbeat false", !client.heartbeat("OK", "2.0.0", Map.of()));
        } finally {
            server.stop(0);
        }
    }

    // ------------------------------------------------------------------ helpers

    private static boolean verifySignature(HttpExchange exchange, byte[] body) {
        try {
            String appId = exchange.getRequestHeaders().getFirst("X-App-Id");
            String timestamp = exchange.getRequestHeaders().getFirst("X-Timestamp");
            String nonce = exchange.getRequestHeaders().getFirst("X-Nonce");
            String signature = exchange.getRequestHeaders().getFirst("X-Signature");
            if (appId == null || timestamp == null || nonce == null || signature == null) return false;
            String bodyHash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(body));
            String canonical = exchange.getRequestMethod() + "\n" + exchange.getRequestURI().getPath() + "\n"
                    + appId + "\n" + timestamp + "\n" + nonce + "\n" + bodyHash;
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            String expected = HexFormat.of().formatHex(mac.doFinal(canonical.getBytes(StandardCharsets.UTF_8)));
            return expected.equals(signature) && "kb-test".equals(appId)
                    && Math.abs(System.currentTimeMillis() / 1000 - Long.parseLong(timestamp)) < 300;
        } catch (Exception ex) {
            return false;
        }
    }

    private static void respond(HttpExchange exchange, int status, String json) throws IOException {
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    private static void assertTrue(String label, boolean condition) {
        checks++;
        if (!condition) throw new AssertionError("FAILED: " + label);
    }

    private static void assertEqual(Object expected, Object actual, String label) {
        checks++;
        if (expected == null ? actual != null : !expected.equals(actual)) {
            throw new AssertionError("FAILED: " + label + " expected=" + expected + " actual=" + actual);
        }
    }
}
