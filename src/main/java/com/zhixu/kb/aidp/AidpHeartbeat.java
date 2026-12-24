package com.zhixu.kb.aidp;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.InetAddress;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 定时向 AI 诊断平台上报知识库系统健康状态。
 *
 * <p>数据库可访问时上报 OK，数据库检查失败时上报 DEGRADED（此时应用仍在运行，平台仍能收到心跳）；
 * 应用整体不可用时不再发送心跳，平台超过 300 秒未收到会显示为「离线」。
 */
@Component
public class AidpHeartbeat {
    private static final Logger log = LoggerFactory.getLogger(AidpHeartbeat.class);

    private final AidpClient client;
    private final AidpReporter reporter;
    private final JdbcTemplate jdbc;
    private final String version;
    private final Instant startedAt = Instant.now();
    private final String instance = resolveHostName();
    private boolean loggedDisabled;

    public AidpHeartbeat(AidpClient client, AidpReporter reporter, JdbcTemplate jdbc,
                         @Value("${aidp.app-version:2.0.0}") String version) {
        this.client = client;
        this.reporter = reporter;
        this.jdbc = jdbc;
        this.version = version;
    }

    @Scheduled(fixedDelayString = "${aidp.heartbeat-interval-ms:30000}",
            initialDelayString = "${aidp.heartbeat-initial-delay-ms:4000}")
    public void tick() {
        if (!client.isEnabled()) {
            if (!loggedDisabled) {
                loggedDisabled = true;
                log.info("AI 诊断平台接入未开启（aidp.enabled=false 或缺少 appId/secret），跳过心跳上报");
            }
            return;
        }
        boolean dbOk;
        try {
            Integer one = jdbc.queryForObject("SELECT 1", Integer.class);
            dbOk = one != null && one == 1;
        } catch (Exception ex) {
            dbOk = false;
            log.warn("心跳前数据库检查失败：{}", ex.toString());
        }
        String status = dbOk ? "OK" : "DEGRADED";
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("db", dbOk);
        meta.put("uptimeSeconds", Duration.between(startedAt, Instant.now()).getSeconds());
        meta.put("javaVersion", System.getProperty("java.version"));
        meta.put("instance", instance);
        boolean ok = client.heartbeat(status, version, meta);
        reporter.recordHeartbeat(status, ok);
        if (!ok) {
            log.warn("向 AI 诊断平台上报心跳失败（status={}）", status);
        }
    }

    private static String resolveHostName() {
        try {
            return InetAddress.getLocalHost().getHostName();
        } catch (Exception ex) {
            return "unknown";
        }
    }
}
