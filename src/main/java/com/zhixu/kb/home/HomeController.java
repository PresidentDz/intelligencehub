package com.zhixu.kb.home;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.page.PageAccessService;
import com.zhixu.kb.space.SpaceAccess;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Recent pages, favorites and global search. All queries only return pages in spaces the user can see. */
@RestController
@RequestMapping("/api")
public class HomeController {
    private static final String PAGE_FIELDS =
            "p.id,p.public_id publicId,p.title,p.icon,p.updated_at updatedAt,s.id spaceId,s.name spaceName,s.icon spaceIcon,u.name updatedBy";
    private static final String PAGE_JOIN = " FROM pages p JOIN spaces s ON s.id=p.space_id JOIN users u ON u.id=p.updated_by";

    private final JdbcTemplate jdbc;
    private final PageAccessService pageAccess;

    public HomeController(JdbcTemplate jdbc, PageAccessService pageAccess) {
        this.jdbc = jdbc;
        this.pageAccess = pageAccess;
    }

    @GetMapping("/home/recent")
    Map<String, Object> recent(User user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT " + PAGE_FIELDS + ",v.visited_at visitedAt" + PAGE_JOIN + " JOIN page_visits v ON v.page_id=p.id AND v.user_id=?" +
                        " WHERE p.deleted_at IS NULL AND " + SpaceAccess.VISIBLE + " ORDER BY v.visited_at DESC",
                user.id(), SpaceAccess.params(user)[0], user.id());
        return Map.of("pages", readable(rows, user, 20));
    }

    @GetMapping("/home/favorites")
    Map<String, Object> favorites(User user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT " + PAGE_FIELDS + ",f.created_at favoritedAt" + PAGE_JOIN + " JOIN favorites f ON f.page_id=p.id AND f.user_id=?" +
                        " WHERE p.deleted_at IS NULL AND " + SpaceAccess.VISIBLE + " ORDER BY f.created_at DESC",
                user.id(), SpaceAccess.params(user)[0], user.id());
        return Map.of("pages", readable(rows, user, 100));
    }

    @GetMapping("/search")
    Map<String, Object> search(@RequestParam(defaultValue = "") String q, User user) {
        String query = q.trim();
        if (query.isEmpty()) return Map.of("results", List.of());
        if (query.length() > 100) query = query.substring(0, 100);
        String like = Input.like(query);
        List<Map<String, Object>> candidates = jdbc.queryForList(
                "SELECT " + PAGE_FIELDS + ",p.plain_text plainText" + PAGE_JOIN +
                        " WHERE p.deleted_at IS NULL AND (p.title LIKE ?" + Input.ESCAPE + " OR p.plain_text LIKE ?" + Input.ESCAPE + ") AND " + SpaceAccess.VISIBLE +
                        " ORDER BY (p.title LIKE ?" + Input.ESCAPE + ") DESC, p.updated_at DESC",
                like, like, SpaceAccess.params(user)[0], user.id(), like);
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map<String, Object> row : candidates) {
            if (rows.size() >= 50) break;
            int pageId = ((Number) row.get("id")).intValue();
            if (pageAccess.canRead(pageId, user)) rows.add(row);
        }
        for (Map<String, Object> row : rows) row.put("excerpt", excerpt((String) row.remove("plainText"), query));
        return Map.of("results", rows);
    }

    private List<Map<String, Object>> readable(List<Map<String, Object>> rows, User user, int limit) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            if (result.size() >= limit) break;
            int pageId = ((Number) row.get("id")).intValue();
            if (pageAccess.canRead(pageId, user)) result.add(row);
        }
        return result;
    }

    /** About 120 characters around the first match, or the start of the page. */
    static String excerpt(String text, String query) {
        if (text == null || text.isEmpty()) return "";
        int at = text.toLowerCase(Locale.ROOT).indexOf(query.toLowerCase(Locale.ROOT));
        int start = at < 0 ? 0 : Math.max(0, at - 40);
        int end = Math.min(text.length(), start + 120);
        return (start > 0 ? "…" : "") + text.substring(start, end) + (end < text.length() ? "…" : "");
    }
}
