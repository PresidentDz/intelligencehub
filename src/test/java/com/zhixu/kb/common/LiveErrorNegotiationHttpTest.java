package com.zhixu.kb.common;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhixu.kb.KnowledgeBaseApplication;
import org.slf4j.LoggerFactory;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.web.context.WebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

/**
 * Real HTTP checks for browser EventSource error negotiation: a browser sends
 * {@code Accept: text/event-stream}, and auth/404/403 failures on SSE endpoints must still
 * produce the PRD JSON error contract instead of a 500 / empty body.
 */
public final class LiveErrorNegotiationHttpTest {
    private static final String SERVER_URL = System.getenv().getOrDefault("KB_TEST_DB_SERVER",
            "jdbc:mysql://127.0.0.1:3307/?characterEncoding=UTF-8&connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true&connectTimeout=2000&socketTimeout=10000");
    private static final String USER = System.getenv().getOrDefault("KB_TEST_DB_USER", "root");
    private static final String PASSWORD = System.getenv().getOrDefault("KB_TEST_DB_PASSWORD", "root");
    private static final String SECRET_TITLE = "秘密标题TOPSECRET7C41";
    private static final String SECRET_BODY = "保密正文BODYSECRET7C41";
    private static final String TRASH_TITLE = "已删除标题TRASHED7C41";
    private static final String TRASH_BODY = "已删除正文TRASHSECRET7C41";
    private static final String OWNER_COOKIE = "kb_session=" + "a".repeat(64);
    private static final String READER_COOKIE = "kb_session=" + "b".repeat(64);
    private static final String OUTSIDER_COOKIE = "kb_session=" + "c".repeat(64);
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String[] ACCEPTS = {"text/event-stream", "*/*", "application/json"};
    private static int checks;

    public static void main(String[] args) {
        String dbName = "zhixu_live_http_test_" + Long.toHexString(System.nanoTime());
        String dbUrl = SERVER_URL.replaceFirst("/\\?", "/" + dbName + "?");
        Path uploadDir = null;
        Logger root = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        ListAppender<ILoggingEvent> logs = new ListAppender<>();
        logs.start();
        root.addAppender(logs);
        ConfigurableApplicationContext context = null;
        boolean failed = false;
        try {
            try {
                createDatabase(dbName);
            } catch (Exception ex) {
                System.out.println("LiveErrorNegotiationHttpTest: database checks skipped (" + ex.getMessage() + ")");
                return;
            }
            uploadDir = Files.createTempDirectory("zhixu-live-http-uploads-");
            context = SpringApplication.run(KnowledgeBaseApplication.class,
                    "--server.port=0",
                    "--server.address=127.0.0.1",
                    "--spring.datasource.url=" + dbUrl,
                    "--spring.datasource.username=" + USER,
                    "--spring.datasource.password=" + PASSWORD,
                    "--spring.sql.init.mode=always",
                    "--kb.upload-dir=" + uploadDir,
                    "--aidp.enabled=false",
                    "--spring.lifecycle.timeout-per-shutdown-phase=1s",
                    "--spring.main.banner-mode=off");
            int port = ((WebServerApplicationContext) context).getWebServer().getPort();
            String baseUrl = "http://127.0.0.1:" + port;
            seed(context.getBean(JdbcTemplate.class));

            testLiveEndpointErrors(baseUrl);
            testSuccessfulSse(baseUrl);
            testNonSseNegotiation(baseUrl);
            assertNoNegotiationErrors(logs.list);
            System.out.println("ok LiveErrorNegotiationHttpTest (" + checks + " assertions)");
        } catch (Throwable ex) {
            failed = true;
            ex.printStackTrace();
        } finally {
            root.detachAppender(logs);
            if (context != null) {
                try {
                    context.close();
                } catch (Exception ignored) {
                    // Best-effort test server shutdown.
                }
            }
            dropDatabase(dbName);
            deleteTree(uploadDir);
        }
        System.exit(failed ? 1 : 0);
    }

    private static void testLiveEndpointErrors(String baseUrl) throws Exception {
        for (String accept : ACCEPTS) {
            Resp r = request(baseUrl, "/api/pages/live-private/live", null, accept);
            check("unauthenticated page /live Accept=" + accept + " -> 401", r.status == 401, r.describe());
            check("unauthenticated page /live Accept=" + accept + " JSON error body",
                    isJson(r) && hasError(r) && r.body.contains("请先登录"), r.describe());
        }
        for (String accept : ACCEPTS) {
            Resp r = request(baseUrl, "/api/pages/live-private/live", OUTSIDER_COOKIE, accept);
            check("no-access page /live Accept=" + accept + " -> 403 PAGE_NO_ACCESS",
                    r.status == 403 && "PAGE_NO_ACCESS".equals(code(r)), r.describe());
            check("no-access page /live Accept=" + accept + " does not leak page content",
                    !r.body.contains(SECRET_TITLE) && !r.body.contains(SECRET_BODY), r.describe());
        }
        for (String accept : ACCEPTS) {
            Resp r = request(baseUrl, "/api/pages/live-missing/live", READER_COOKIE, accept);
            check("missing page /live Accept=" + accept + " -> 404 PAGE_NOT_FOUND",
                    r.status == 404 && "PAGE_NOT_FOUND".equals(code(r)), r.describe());
        }
        for (String accept : ACCEPTS) {
            Resp r = request(baseUrl, "/api/pages/live-trashed/live", READER_COOKIE, accept);
            check("trashed page /live Accept=" + accept + " -> 404 PAGE_NOT_FOUND",
                    r.status == 404 && "PAGE_NOT_FOUND".equals(code(r)), r.describe());
            check("trashed page /live Accept=" + accept + " does not leak page content",
                    !r.body.contains(TRASH_TITLE) && !r.body.contains(TRASH_BODY), r.describe());
        }
        for (String accept : ACCEPTS) {
            Resp r = request(baseUrl, "/api/notifications/live", null, accept);
            check("unauthenticated notifications /live Accept=" + accept + " -> 401",
                    r.status == 401 && isJson(r) && hasError(r), r.describe());
        }
    }

    private static void testSuccessfulSse(String baseUrl) throws Exception {
        SseResp page = openSse(baseUrl, "/api/pages/live-private/live", READER_COOKIE);
        check("authorized page /live -> 200", page.status == 200, page.describe());
        check("authorized page /live -> text/event-stream",
                page.contentType != null && page.contentType.startsWith("text/event-stream"), page.describe());
        check("authorized page /live sends hello event",
                page.firstEvent.contains("data:") && page.firstEvent.contains("\"type\":\"hello\""), page.describe());

        SseResp notifications = openSse(baseUrl, "/api/notifications/live", READER_COOKIE);
        check("authorized notifications /live -> 200", notifications.status == 200, notifications.describe());
        check("authorized notifications /live -> text/event-stream",
                notifications.contentType != null && notifications.contentType.startsWith("text/event-stream"),
                notifications.describe());
        check("authorized notifications /live sends hello event",
                notifications.firstEvent.contains("data:") && notifications.firstEvent.contains("\"type\":\"hello\""),
                notifications.describe());
    }

    private static void testNonSseNegotiation(String baseUrl) throws Exception {
        Resp r = request(baseUrl, "/api/pages/live-private", READER_COOKIE, "text/event-stream");
        check("non-SSE page endpoint with EventSource Accept -> 406 (not 5xx)",
                r.status == 406 && isJson(r), r.describe());
    }

    private static void assertNoNegotiationErrors(List<ILoggingEvent> events) {
        List<String> errors = events.stream()
                .filter(event -> event.getLevel().isGreaterOrEqual(Level.ERROR))
                .map(ILoggingEvent::getFormattedMessage)
                .limit(5)
                .toList();
        check("backend logged no ERROR during EventSource error checks", errors.isEmpty(), String.join(" | ", errors));
        List<String> negotiation = events.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .filter(message -> message.contains("HttpMediaTypeNotAcceptableException")
                        || message.contains("No acceptable representation"))
                .limit(5)
                .toList();
        check("backend logged no HttpMediaTypeNotAcceptableException", negotiation.isEmpty(),
                String.join(" | ", negotiation));
    }

    private static void seed(JdbcTemplate jdbc) {
        String salt = "0".repeat(32);
        String hash = "0".repeat(64);
        jdbc.update("INSERT INTO departments(id,name,active) VALUES(1,'研发部',1)");
        jdbc.update("INSERT INTO users(id,username,name,password_salt,password_hash,role," +
                        "department,department_id,active) VALUES" +
                        "(1,'sysadmin','系统管理员',?,?,'admin','研发部',1,1)," +
                        "(2,'owner','所有者',?,?,'member','研发部',1,1)," +
                        "(3,'reader','读者',?,?,'member','研发部',1,1)," +
                        "(4,'outsider','外部',?,?,'member','研发部',1,1)",
                salt, hash, salt, hash, salt, hash, salt, hash);
        jdbc.update("INSERT INTO spaces(id,public_id,name,visibility,created_by) " +
                "VALUES(1,'space-live-qa','私有空间','private',2)");
        jdbc.update("INSERT INTO space_members(space_id,user_id,role) VALUES(1,2,'editor'),(1,3,'reader')");
        jdbc.update("INSERT INTO pages(id,public_id,space_id,parent_id,title,icon,content,plain_text," +
                        "position,created_by,owner_id,updated_by) VALUES" +
                        "(10,'live-private',1,NULL,?,'P',?,?,0,2,2,2)",
                SECRET_TITLE, "<p>" + SECRET_BODY + "</p>", SECRET_BODY);
        jdbc.update("INSERT INTO pages(id,public_id,space_id,parent_id,title,icon,content,plain_text," +
                        "position,created_by,owner_id,updated_by,deleted_at) VALUES" +
                        "(11,'live-trashed',1,NULL,?,'P',?,?,1,2,2,2,CURRENT_TIMESTAMP)",
                TRASH_TITLE, "<p>" + TRASH_BODY + "</p>", TRASH_BODY);
        long expires = Instant.now().getEpochSecond() + 3600;
        jdbc.update("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)", "a".repeat(64), 2, expires);
        jdbc.update("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)", "b".repeat(64), 3, expires);
        jdbc.update("INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)", "c".repeat(64), 4, expires);
    }

    private static Resp request(String baseUrl, String path, String cookie, String accept) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create(baseUrl + path).toURL().openConnection();
        try {
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(10000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", accept);
            if (cookie != null) connection.setRequestProperty("Cookie", cookie);
            int status = connection.getResponseCode();
            String contentType = connection.getContentType();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            String body = stream == null ? "" : new String(stream.readAllBytes(), StandardCharsets.UTF_8);
            return new Resp(status, contentType, body);
        } finally {
            connection.disconnect();
        }
    }

    private static SseResp openSse(String baseUrl, String path, String cookie) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) URI.create(baseUrl + path).toURL().openConnection();
        try {
            connection.setRequestMethod("GET");
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(5000);
            connection.setRequestProperty("Accept", "text/event-stream");
            if (cookie != null) connection.setRequestProperty("Cookie", cookie);
            int status = connection.getResponseCode();
            String contentType = connection.getContentType();
            StringBuilder firstEvent = new StringBuilder();
            if (status == 200) {
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        if (line.isEmpty()) {
                            if (firstEvent.length() > 0) break;
                        } else {
                            firstEvent.append(line).append('\n');
                        }
                    }
                }
            }
            return new SseResp(status, contentType, firstEvent.toString());
        } finally {
            connection.disconnect();
        }
    }

    private static Map<String, Object> parse(Resp response) {
        try {
            return JSON.readValue(response.body, Map.class);
        } catch (Exception ex) {
            return null;
        }
    }

    private static boolean isJson(Resp response) {
        return response.contentType != null
                && response.contentType.toLowerCase().startsWith("application/json");
    }

    private static boolean hasError(Resp response) {
        Map<String, Object> body = parse(response);
        return body != null && body.get("error") instanceof String text && !text.isBlank();
    }

    private static Object code(Resp response) {
        Map<String, Object> body = parse(response);
        return body == null ? null : body.get("code");
    }

    private static void createDatabase(String name) throws Exception {
        try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
             Statement statement = connection.createStatement()) {
            statement.execute("CREATE DATABASE " + name + " CHARACTER SET utf8mb4");
        }
    }

    private static void dropDatabase(String name) {
        try (Connection connection = DriverManager.getConnection(SERVER_URL, USER, PASSWORD);
             Statement statement = connection.createStatement()) {
            statement.execute("DROP DATABASE IF EXISTS " + name);
        } catch (Exception ignored) {
            // Best-effort cleanup of this test's own schema.
        }
    }

    private static void deleteTree(Path dir) {
        if (dir == null) return;
        try (Stream<Path> paths = Files.walk(dir)) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (Exception ignored) {
                    // Best-effort cleanup of the temporary upload directory.
                }
            });
        } catch (Exception ignored) {
            // Best-effort cleanup of the temporary upload directory.
        }
    }

    private static void check(String name, boolean condition, String detail) {
        checks++;
        if (!condition) throw new AssertionError(name + (detail == null || detail.isEmpty() ? "" : " :: " + detail));
    }

    private record Resp(int status, String contentType, String body) {
        String describe() {
            return "status=" + status + " contentType=" + contentType + " body=" + body;
        }
    }

    private record SseResp(int status, String contentType, String firstEvent) {
        String describe() {
            return "status=" + status + " contentType=" + contentType + " firstEvent=" + firstEvent;
        }
    }
}
