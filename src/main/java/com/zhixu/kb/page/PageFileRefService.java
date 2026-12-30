package com.zhixu.kb.page;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Maintains the file-name references used to gate old attachment URLs. */
@Service
public class PageFileRefService {
    private static final Pattern FILE_URL =
            Pattern.compile("/api/files/([a-f0-9]{32}\\.(?:png|jpg|gif|webp))");

    private final JdbcTemplate jdbc;

    public PageFileRefService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** File names referenced by page HTML; order is stable but duplicates are removed. */
    public static Set<String> extractNames(String html) {
        Set<String> names = new LinkedHashSet<>();
        if (html == null || html.isEmpty()) return names;
        Matcher matcher = FILE_URL.matcher(html);
        while (matcher.find()) names.add(matcher.group(1));
        return names;
    }

    /** Rebuilds both body and comment references for one page. */
    public void rebuildAll(int pageId) {
        List<String> rows = jdbc.queryForList("SELECT content FROM pages WHERE id=?", String.class, pageId);
        if (rows.isEmpty()) return;
        rebuildBody(pageId, rows.get(0));
        rebuildComments(pageId);
    }

    /** Replaces the page-body references after a successful body save. */
    public void rebuildBody(int pageId, String html) {
        jdbc.update("DELETE FROM page_file_refs WHERE page_id=? AND ref_kind='body'", pageId);
        for (String name : extractNames(html)) {
            Integer exists = jdbc.queryForObject("SELECT COUNT(*) FROM files WHERE name=?", Integer.class, name);
            if (exists != null && exists > 0) {
                jdbc.update("INSERT IGNORE INTO page_file_refs(file_name,page_id,ref_kind) VALUES(?,?,'body')",
                        name, pageId);
            }
        }
    }

    /** Rebuilds comment-image references from the page's current comment rows. */
    public void rebuildComments(int pageId) {
        jdbc.update("DELETE FROM page_file_refs WHERE page_id=? AND ref_kind='comment'", pageId);
        jdbc.update("INSERT IGNORE INTO page_file_refs(file_name,page_id,ref_kind)" +
                        " SELECT ci.file_name,c.page_id,'comment' FROM comment_images ci" +
                        " JOIN comments c ON c.id=ci.comment_id WHERE c.page_id=?",
                pageId);
    }
}
