package com.zhixu.kb.aidp;

import com.zhixu.kb.auth.User;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 问题反馈入口：用户在知识库内提交的问题会同步创建为 AI 诊断平台的问题单（渠道 web-feedback）。
 * 需要登录（与其他 /api 接口一致）。
 */
@RestController
@RequestMapping("/api/feedback")
public class FeedbackController {
    private final AidpReporter reporter;

    public FeedbackController(AidpReporter reporter) {
        this.reporter = reporter;
    }

    @PostMapping
    Map<String, Object> submit(@RequestBody Map<String, Object> body, HttpServletRequest request, User user) {
        AidpClient.ReportedCase result = reporter.reportFeedback(user, body, request);
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("ok", true);
        response.put("caseNo", result.caseNo());
        response.put("deduplicated", result.deduplicated());
        return response;
    }

    /** 接入状态与最近一次心跳 / 上报结果，供排查接入问题。 */
    @GetMapping("/status")
    Map<String, Object> status() {
        return reporter.status();
    }
}
