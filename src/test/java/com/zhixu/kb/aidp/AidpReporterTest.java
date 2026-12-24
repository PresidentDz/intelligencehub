package com.zhixu.kb.aidp;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Checks AidpReporter against a local stub of the diagnosis platform: unhandled backend errors
 * become one case with a stack-trace attachment (deduplicated locally within 10 minutes), and
 * user feedback becomes a web-feedback case. Run with {@code java -cp ... AidpReporterTest}.
 */
public final class AidpReporterTest {
    private static final String SECRET = "test-secret-0123456789abcdef";
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static int checks = 0;

    public static void main(String[] args) throws Exception {
        AidpReporterTest test = new AidpReporterTest();
        test.testUnhandledReportedOnceWithAttachment();
        test.testFeedbackPayloadAndValidation();
        System.out.println("ok AidpReporterTest (" + checks + " assertions)");
    }

    public void testUnhandledReportedOnceWithAttachment() throws Exception {
        Stub stub = new Stub();
        try {
            AidpReporter reporter = new AidpReporter(stub.client(), true, "2.0.0", "test");
            reporter.reportUnhandled(boom(), null);
            waitUntil(() -> stub.cases().size() >= 1, 4000);
            assertEqual(1, stub.cases().size(), "one case reported");
            JsonNode payload = stub.cases().get(0);
            assertTrue("title carries exception", payload.path("title").asText().startsWith("知识库后端异常：IllegalStateException：boom 123"));
            assertEqual("auto-exception", payload.path("channel").asText(), "channel");
            assertEqual("HIGH", payload.path("severity").asText(), "severity");
            assertEqual("知序知识库", payload.path("product").asText(), "product");
            assertEqual("2.0.0", payload.path("productVersion").asText(), "product version");
            assertEqual("test", payload.path("environment").asText(), "environment");
            assertTrue("sourceKey has fingerprint bucket", payload.path("sourceKey").asText().startsWith("kb-ex-"));
            assertTrue("attachment linked", payload.path("attachmentIds").get(0).asLong() == 99L);
            assertTrue("stack attached", stub.lastAttachmentName.startsWith("stacktrace-"));
            assertTrue("stack content contains exception", stub.lastAttachmentBody.contains("IllegalStateException: boom 123"));
            assertTrue("description contains request hint", payload.path("description").asText().contains("知识库后端出现未处理的异常"));

            // 同一指纹 10 分钟内再次出现：本地去重，不再请求平台
            reporter.reportUnhandled(boom(), null);
            Thread.sleep(400);
            assertEqual(1, stub.cases().size(), "duplicate suppressed locally");

            // 不同异常：应正常上报
            reporter.reportUnhandled(new IllegalArgumentException("other 456"), null);
            waitUntil(() -> stub.cases().size() >= 2, 4000);
            assertEqual(2, stub.cases().size(), "distinct exception reported");
            reporter.shutdown();
        } finally {
            stub.server.stop(0);
        }
    }

    public void testFeedbackPayloadAndValidation() throws Exception {
        Stub stub = new Stub();
        try {
            AidpReporter reporter = new AidpReporter(stub.client(), true, "2.0.0", "test");
            User user = new User(1, "admin", "系统管理员", "admin", "产品部", true);
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("title", "搜索偶发无结果");
            body.put("description", "按 Ctrl+K 搜索时偶发空白");
            body.put("expectedBehavior", "返回匹配页面");
            body.put("actualBehavior", "结果为空");
            body.put("errorText", "请求失败（500）");
            body.put("frequency", "sometimes");
            body.put("severity", "high");
            body.put("pageUrl", "http://localhost:5173/wiki");
            AidpClient.ReportedCase result = reporter.reportFeedback(user, body, null);
            assertTrue("feedback caseNo returned", result.caseNo().startsWith("CASE-"));
            JsonNode payload = stub.cases().get(0);
            assertEqual("搜索偶发无结果", payload.path("title").asText(), "feedback title");
            assertEqual("web-feedback", payload.path("channel").asText(), "feedback channel");
            assertEqual("系统管理员 (admin)", payload.path("reporter").asText(), "feedback reporter");
            assertEqual("HIGH", payload.path("severity").asText(), "severity normalized");
            assertEqual("sometimes", payload.path("frequency").asText(), "frequency");
            assertEqual("知序知识库", payload.path("product").asText(), "feedback product");
            assertTrue("no sourceKey for manual feedback", payload.path("sourceKey").isMissingNode() || payload.path("sourceKey").isNull());

            boolean rejected = false;
            try {
                reporter.reportFeedback(user, Map.of("title", ""), null);
            } catch (ApiException ex) {
                rejected = true;
            }
            assertTrue("empty title rejected", rejected);
            reporter.shutdown();
        } finally {
            stub.server.stop(0);
        }
    }

    /** Same throw site for both calls so the fingerprint (exception type + top frame + message) matches. */
    private static IllegalStateException boom() {
        return new IllegalStateException("boom 123");
    }

    // ------------------------------------------------------------------ stub

    private static final class Stub {
        final HttpServer server;
        final ConcurrentLinkedQueue<JsonNode> casePayloads = new ConcurrentLinkedQueue<>();
        final AtomicInteger attachmentId = new AtomicInteger(99);
        volatile String lastAttachmentName = "";
        volatile String lastAttachmentBody = "";

        Stub() throws IOException {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/api/open/v1", this::handle);
            server.start();
        }

        AidpClient client() {
            return new AidpClient(true, "http://127.0.0.1:" + server.getAddress().getPort(),
                    "kb-test", SECRET, 3000, MAPPER);
        }

        List<JsonNode> cases() {
            return new ArrayList<>(casePayloads);
        }

        private void handle(HttpExchange exchange) throws IOException {
            byte[] body = exchange.getRequestBody().readAllBytes();
            String path = exchange.getRequestURI().getPath();
            if ("/api/open/v1/attachments".equals(path)) {
                lastAttachmentName = URLDecoder.decode(exchange.getRequestHeaders().getFirst("X-File-Name"), StandardCharsets.UTF_8);
                lastAttachmentBody = new String(body, StandardCharsets.UTF_8);
                respond(exchange, 201, "{\"id\":" + attachmentId.get() + "}");
            } else if ("/api/open/v1/cases".equals(path)) {
                JsonNode json = MAPPER.readTree(body);
                casePayloads.add(json);
                respond(exchange, 201, "{\"id\":" + casePayloads.size() + ",\"caseNo\":\"CASE-20261224-0000"
                        + casePayloads.size() + "\",\"deduplicated\":false}");
            } else {
                respond(exchange, 200, "{\"ok\":true}");
            }
        }

        private static void respond(HttpExchange exchange, int status, String json) throws IOException {
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        }
    }

    private interface Condition {
        boolean test();
    }

    private static void waitUntil(Condition condition, long timeoutMs) throws InterruptedException {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (System.currentTimeMillis() < deadline && !condition.test()) Thread.sleep(50);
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
