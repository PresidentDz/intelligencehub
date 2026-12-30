package com.zhixu.kb.page;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import com.zhixu.kb.common.PublicId;
import com.zhixu.kb.notification.NotificationService;
import com.zhixu.kb.page.PageService.ImportNode;
import com.zhixu.kb.page.PageService.PageRef;
import com.zhixu.kb.presence.PagePresenceService;
import com.zhixu.kb.space.SpaceAccess;
import com.zhixu.kb.space.SpaceAccess.Role;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.net.URI;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@RestController
@RequestMapping("/api")
public class PageController {
    private static final int MAX_CONTENT = 2_000_000;
    private static final int MAX_IMPORT_PAGES = 2000;
    private static final int MAX_IMPORT_DEPTH = 30;
    private static final int MAX_COMMENT_IMAGES = 6;
    private static final Pattern COMMENT_IMAGE_PATH =
            Pattern.compile("/api/files/([a-f0-9]{32}\\.(?:png|jpg|gif|webp))");

    private final JdbcTemplate jdbc;
    private final PageService pages;
    private final SpaceAccess access;
    private final PagePresenceService presence;
    private final PageLiveService liveEvents;
    private final PageCollabService collab;
    private final NotificationService notifications;
    private final PageAccessService pageAccess;
    private final PagePermissionService permissions;
    private final PageFileRefService fileRefs;

    public PageController(JdbcTemplate jdbc, PageService pages, SpaceAccess access, PagePresenceService presence,
                          PageLiveService liveEvents, PageCollabService collab, NotificationService notifications,
                          PageAccessService pageAccess, PagePermissionService permissions,
                          PageFileRefService fileRefs) {
        this.jdbc = jdbc;
        this.pages = pages;
        this.access = access;
        this.presence = presence;
        this.liveEvents = liveEvents;
        this.collab = collab;
        this.notifications = notifications;
        this.pageAccess = pageAccess;
        this.permissions = permissions;
        this.fileRefs = fileRefs;
    }

    /** Live events must not reach readers before the surrounding transaction commits. */
    private static void afterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
        } else {
            action.run();
        }
    }

    /**
     * Engagement events are ordered like OT steps: one page-level version per accepted
     * mutation. The row update both locks the page and gives concurrent requests a total order.
     */
    private long nextEngagementVersion(int pageId) {
        jdbc.update("UPDATE pages SET engagement_version=engagement_version+1 WHERE id=?", pageId);
        Long version = jdbc.queryForObject("SELECT engagement_version FROM pages WHERE id=?", Long.class, pageId);
        return version == null ? 0 : version;
    }

    @PostMapping("/spaces/{spaceKey}/pages")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> create(@PathVariable String spaceKey, @RequestBody Map<String, Object> body, User user) {
        int spaceId = access.idByKey(spaceKey);
        int id = pages.create(spaceId, Input.integerOrNull(body, "parentId"), Input.text(body, "title", 240).trim(),
                Input.text(body, "content", MAX_CONTENT), user);
        return Map.of("id", id, "publicId", pages.publicId(id));
    }

    /** Body: {parentId, pages: [{title, content, children: [...]}]}, content already converted to HTML. */
    @PostMapping("/spaces/{spaceKey}/import")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> importPages(@PathVariable String spaceKey, @RequestBody Map<String, Object> body, User user) {
        int spaceId = access.idByKey(spaceKey);
        int[] budget = {MAX_IMPORT_PAGES};
        List<ImportNode> nodes = importNodes(body.get("pages"), budget, 0);
        if (nodes.isEmpty()) throw ApiException.badRequest("没有可导入的页面");
        List<Integer> ids = pages.importTree(spaceId, Input.integerOrNull(body, "parentId"), nodes, user);
        Map<String, Object> result = new HashMap<>();
        result.put("ids", ids);
        result.put("count", MAX_IMPORT_PAGES - budget[0]);
        if (!ids.isEmpty()) result.put("firstPublicId", pages.publicId(ids.get(0)));
        return result;
    }

    @GetMapping("/spaces/{spaceKey}/export")
    Map<String, Object> exportPages(@PathVariable String spaceKey,
                                    @RequestParam(required = false) String pageKey,
                                    @RequestParam(required = false) String format, User user) {
        int spaceId = access.idByKey(spaceKey);
        Integer pageId = pageKey == null || pageKey.isBlank() ? null : pages.refByKey(pageKey).id();
        List<Map<String, Object>> exported = pages.exportTree(spaceId, pageId, user);
        String exportFormat = format == null || format.isBlank() ? "json" : format;
        if (pageId != null) {
            String scope = exported.size() <= 1 ? "page" : "subtree";
            permissions.recordExport(pageId, user, exportFormat, scope, exported.size());
        } else if (!exported.isEmpty()) {
            Map<String, Object> logged = exported.stream()
                    .filter(row -> row.get("parentId") == null)
                    .findFirst().orElse(exported.get(0));
            permissions.recordExport(((Number) logged.get("id")).intValue(), user, exportFormat, "space",
                    exported.size());
        }
        return Map.of("pages", exported);
    }

    @SuppressWarnings("unchecked")
    private static List<ImportNode> importNodes(Object value, int[] budget, int depth) {
        if (value == null) return List.of();
        if (!(value instanceof List<?> list)) throw ApiException.badRequest("参数 pages 无效");
        if (depth > MAX_IMPORT_DEPTH) throw ApiException.badRequest("目录层级不能超过 " + MAX_IMPORT_DEPTH + " 层");
        List<ImportNode> nodes = new ArrayList<>();
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> raw)) throw ApiException.badRequest("参数 pages 无效");
            if (--budget[0] < 0) throw ApiException.badRequest("一次最多导入 " + MAX_IMPORT_PAGES + " 个页面");
            Map<String, Object> map = (Map<String, Object>) raw;
            String title = Input.text(map, "title", 240).trim();
            String content = Input.text(map, "content", MAX_CONTENT + 1);
            if (content.length() > MAX_CONTENT) throw ApiException.badRequest("「" + title + "」内容过长，无法导入");
            nodes.add(new ImportNode(title, content, importNodes(map.get("children"), budget, depth + 1)));
        }
        return nodes;
    }

    /**
     * Page detail. {@code sync=true} is used by the local sync client: it skips the
     * "recently visited" write so pulling hundreds of pages does not flood the home page.
     */
    @GetMapping("/pages/by-key/{key}")
    Map<String, Object> detailByKey(@PathVariable String key, @RequestParam(name = "sync", defaultValue = "false") boolean sync, User user) {
        return detailBody(resolveKey(key), sync, user);
    }

    @GetMapping("/pages/{id}")
    Map<String, Object> detail(@PathVariable String id, @RequestParam(name = "sync", defaultValue = "false") boolean sync, User user) {
        return detailBody(pages.refByKey(id), sync, user);
    }

    /** Accepts legacy numeric ids as well as the opaque tokens that article URLs use. */
    private PageRef resolveKey(String key) {
        return pages.refByKey(key);
    }

    private Map<String, Object> detailBody(PageRef ref, boolean sync, User user) {
        int id = ref.id();
        PageAccessService.Resolution resolution = pageAccess.requireRead(id, user);
        Map<String, Object> page = jdbc.queryForMap(
                "SELECT p.id,p.public_id publicId,p.space_id spaceId,s.public_id spacePublicId,p.parent_id parentId,p.title,p.icon,p.content,p.revision,p.collab_version collabVersion," +
                        "p.engagement_version engagementVersion," +
                        "p.created_at createdAt,p.updated_at updatedAt," +
                        " p.created_by createdById,c.name createdBy,COALESCE(p.owner_id,p.created_by) ownerId,o.name ownerName," +
                        " u.name updatedBy,s.name spaceName,s.icon spaceIcon," +
                        " EXISTS(SELECT 1 FROM favorites f WHERE f.page_id=p.id AND f.user_id=?) favorite," +
                        " (SELECT COUNT(*) FROM page_likes pl WHERE pl.page_id=p.id) likeCount," +
                        " EXISTS(SELECT 1 FROM page_likes pl WHERE pl.page_id=p.id AND pl.user_id=?) likedByMe" +
                        " FROM pages p JOIN spaces s ON s.id=p.space_id JOIN users c ON c.id=p.created_by" +
                        " JOIN users u ON u.id=p.updated_by LEFT JOIN users o ON o.id=COALESCE(p.owner_id,p.created_by)" +
                        " WHERE p.id=?",
                user.id(), user.id(), id);
        page.put("favorite", ((Number) page.get("favorite")).intValue() == 1);
        page.put("likeCount", ((Number) page.get("likeCount")).intValue());
        page.put("likedByMe", ((Number) page.get("likedByMe")).intValue() == 1);
        page.put("engagementVersion", ((Number) page.get("engagementVersion")).longValue());
        page.put("likers", pageAccess.canViewAudience(id, user) ? pageLikers(id) : List.of());
        page.put("ancestors", pages.ancestors(id, user));
        page.put("myRole", resolution.role().legacySpaceLabel());
        page.put("effectiveRole", resolution.effectiveRole());
        page.put("permissionSource", resolution.sourceLabel());
        if (!sync) {
            permissions.recordVisit(id, user.id());
        }
        return Map.of("page", page);
    }

    /**
     * Cheap poll for other people's edits while a page is open. The body is only sent when
     * the revision moved, so unchanged polls stay a few dozen bytes. The reader list rides
     * on the same poll, which keeps "who is reading" fresh without extra requests.
     */
    @GetMapping("/pages/{id}/state")
    Map<String, Object> state(@PathVariable String id, @RequestParam(defaultValue = "0") int revision,
                              User user, HttpServletResponse response) {
        PageRef ref = pages.refByKey(id);
        int pageId = ref.id();
        pageAccess.requireRead(pageId, user);
        // Polls must never be answered from the browser cache: a cached "unchanged" would
        // hide later edits until something else changed the URL.
        response.setHeader("Cache-Control", "no-store");
        Integer storedRevision = jdbc.queryForObject("SELECT revision FROM pages WHERE id=?", Integer.class, pageId);
        int current = storedRevision == null ? 0 : storedRevision;
        Map<String, Object> readers = presenceView(pageId, user);
        if (current == revision) {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("changed", false);
            result.put("revision", current);
            result.put("readers", readers.get("readers"));
            result.put("readerCount", readers.get("count"));
            return result;
        }
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT p.revision,p.title,p.icon,p.content,p.updated_at updatedAt,u.name updatedBy" +
                        " FROM pages p JOIN users u ON u.id=p.updated_by WHERE p.id=?", pageId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("changed", true);
        result.put("revision", current);
        result.put("title", row.get("title"));
        result.put("icon", row.get("icon"));
        result.put("content", row.get("content"));
        result.put("updatedAt", row.get("updatedAt"));
        result.put("updatedBy", row.get("updatedBy"));
        result.put("readers", readers.get("readers"));
        result.put("readerCount", readers.get("count"));
        return result;
    }

    /** Metadata for the local sync client; deliberately excludes page bodies. */
    @GetMapping("/spaces/{spaceKey}/manifest")
    Map<String, Object> manifest(@PathVariable String spaceKey, User user) {
        int spaceId = access.idByKey(spaceKey);
        access.require(spaceId, user, Role.reader);
        List<Map<String, Object>> candidates = jdbc.queryForList(
                "SELECT id,public_id publicId,parent_id parentId,title,icon,position,revision,updated_at updatedAt" +
                        " FROM pages WHERE space_id=? AND deleted_at IS NULL ORDER BY position,id", spaceId);
        Map<Integer, Map<String, Object>> byId = new HashMap<>();
        for (Map<String, Object> row : candidates)
            byId.put(((Number) row.get("id")).intValue(), row);
        Set<Integer> readable = new HashSet<>();
        for (Map<String, Object> row : candidates) {
            int pageId = ((Number) row.get("id")).intValue();
            if (pageAccess.canRead(pageId, user)) readable.add(pageId);
        }
        List<Map<String, Object>> visible = new ArrayList<>();
        for (Map<String, Object> row : candidates) {
            int pageId = ((Number) row.get("id")).intValue();
            if (!readable.contains(pageId)) continue;
            Integer originalParent = row.get("parentId") == null ? null : ((Number) row.get("parentId")).intValue();
            Map<String, Object> item = new LinkedHashMap<>(row);
            item.put("parentId", nearestReadableAncestor(originalParent, byId, readable));
            visible.add(item);
        }
        return Map.of("spaceId", spaceId, "spacePublicId", access.publicId(spaceId), "pages", visible);
    }

    @PutMapping("/pages/{id}")
    Map<String, Object> save(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        int pageId = pages.refByKey(id).id();
        Integer revision = Input.integerOrNull(body, "revision");
        if (revision == null) throw ApiException.badRequest("缺少 revision");
        String title = body.containsKey("title") ? Input.text(body, "title", 240).trim() : null;
        String icon = body.containsKey("icon") ? Input.text(body, "icon", 16).trim() : null;
        String content = Input.text(body, "content", MAX_CONTENT);
        Map<String, Object> result = pages.save(pageId, title, icon, content, revision, user);
        // A non-collaborative write makes every open editor's step base invalid.
        collab.invalidate(pageId);
        // Open tabs receive the committed, sanitized body right away; the polling endpoint
        // below remains as a fallback for clients without EventSource.
        liveEvents.publishSaved(pageId, ((Number) result.get("revision")).intValue(), (String) result.get("content"),
                (String) result.get("title"), (String) result.get("icon"), result.get("updatedAt"), user.name());
        // Sync clients ask for the sanitized body so they can re-serialize their local Markdown
        // and avoid a diff on every pull. Ordinary editor autosaves do not need it.
        Object echo = body.get("echoContent");
        boolean echoContent = echo instanceof Boolean value ? value : "true".equalsIgnoreCase(String.valueOf(echo));
        if (!echoContent) result.remove("content");
        return result;
    }

    /**
     * Server-Sent Events channel for an open article. Editors push drafts here and the server
     * fans them out to every other tab; saved revisions arrive on the same connection. The
     * clientId identifies one browser tab so an editor never receives its own draft back.
     */
    @GetMapping("/pages/{id}/live")
    SseEmitter live(@PathVariable String id, @RequestParam(defaultValue = "") String clientId,
                    User user, HttpServletResponse response) {
        PageRef ref = pages.refByKey(id);
        int pageId = ref.id();
        pageAccess.requireRead(pageId, user);
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("X-Accel-Buffering", "no");
        return liveEvents.subscribe(pageId, user.id(), clientId);
    }

    /**
     * The editor's current body while typing. It is relayed to readers immediately but is not
     * stored: autosave remains the only writer, so a crash never leaves a half-saved draft.
     */
    @PostMapping("/pages/{id}/draft")
    Map<String, Object> draft(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        int pageId = pages.requireByKey(id, user, Role.editor).id();
        liveEvents.publishDraft(pageId, Input.text(body, "clientId", 120), Input.text(body, "content", MAX_CONTENT),
                Input.text(body, "title", 240).trim(), Input.text(body, "icon", 16).trim(), user.name());
        return Map.of("ok", true);
    }

    /** Steps a client produced since {@code version}; a reset tells it to reload the body. */
    @GetMapping("/pages/{id}/collab/state")
    Map<String, Object> collabState(@PathVariable String id, @RequestParam(defaultValue = "0") long version, User user) {
        PageCollabService.State state = collab.state(pages.refByKey(id).id(), version, user);
        return collabStateBody(state);
    }

    /**
     * Appends one client's steps. A stale base version is rejected with the missed steps, so
     * the client can rebase its own unconfirmed steps and retry.
     */
    @PostMapping("/pages/{id}/collab/steps")
    Map<String, Object> collabSteps(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        String clientId = Input.text(body, "clientId", 120);
        long version = longValue(body, "version");
        List<Object> steps = stepList(body);
        PageCollabService.State state = collab.accept(pages.refByKey(id).id(), clientId, version, steps, user);
        return collabStateBody(state);
    }

    /**
     * Persists the collaboration document. The client sends this after the server has
     * confirmed all of its steps, so {@code content} is exactly the body at {@code version}.
     */
    @PostMapping("/pages/{id}/collab/snapshot")
    Map<String, Object> collabSnapshot(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        String clientId = Input.text(body, "clientId", 120);
        long version = longValue(body, "version");
        String title = body.containsKey("title") ? Input.text(body, "title", 240).trim() : null;
        String icon = body.containsKey("icon") ? Input.text(body, "icon", 16).trim() : null;
        String content = Input.text(body, "content", MAX_CONTENT);
        Map<String, Object> saved = collab.snapshot(pages.refByKey(id).id(), version, content, title, icon, clientId, user);
        saved.remove("content");
        return saved;
    }

    /** Title/icon edits do not touch the document, so they stay outside the step stream. */
    @PostMapping("/pages/{id}/collab/meta")
    Map<String, Object> collabMeta(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        int pageId = pages.refByKey(id).id();
        String title = body.containsKey("title") ? Input.text(body, "title", 240).trim() : null;
        String icon = body.containsKey("icon") ? Input.text(body, "icon", 16).trim() : null;
        Map<String, Object> saved = pages.saveCollabMeta(pageId, title, icon, user);
        liveEvents.publishCollabMeta(pageId, ((Number) saved.get("revision")).intValue(),
                (String) saved.get("title"), (String) saved.get("icon"),
                Input.text(body, "clientId", 120), saved.get("updatedAt"), user.name());
        return saved;
    }

    private static Map<String, Object> collabStateBody(PageCollabService.State state) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("version", state.version());
        body.put("snapshotVersion", state.snapshotVersion());
        body.put("steps", state.steps());
        body.put("clientIds", state.clientIds());
        body.put("reset", state.reset());
        return body;
    }

    private static long longValue(Map<String, Object> body, String key) {
        Object value = body.get(key);
        if (value instanceof Number number) return number.longValue();
        try {
            return Long.parseLong(String.valueOf(value));
        } catch (NumberFormatException ex) {
            throw ApiException.badRequest("参数 " + key + " 无效");
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Object> stepList(Map<String, Object> body) {
        Object raw = body.get("steps");
        if (!(raw instanceof List<?> list) || list.isEmpty()) throw ApiException.badRequest("缺少编辑步骤");
        if (list.size() > 500) throw ApiException.badRequest("一次提交的编辑步骤过多");
        return new ArrayList<>((List<Object>) list);
    }

    @PostMapping("/pages/{id}/move")
    Map<String, Object> move(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        int pageId = pages.refByKey(id).id();
        Integer index = Input.integerOrNull(body, "index");
        pages.move(pageId, Input.integerOrNull(body, "parentId"), index == null ? Integer.MAX_VALUE : index,
                Input.integerOrNull(body, "targetSpaceId"), user);
        return Map.of("ok", true);
    }

    @DeleteMapping("/pages/{id}")
    Map<String, Object> delete(@PathVariable String id, User user) {
        pages.delete(pages.refByKey(id).id(), user);
        return Map.of("ok", true);
    }

    /** Trash (recycle bin): pages soft-deleted by the caller across spaces they can see. */
    @GetMapping("/trash")
    Map<String, Object> trash(User user) {
        return Map.of("pages", pages.trash(user));
    }

    @PostMapping("/pages/{id}/restore")
    Map<String, Object> restore(@PathVariable String id, User user) {
        pages.restore(pages.refTrashedByKey(id).id(), user);
        return Map.of("ok", true);
    }

    @DeleteMapping("/pages/{id}/purge")
    Map<String, Object> purge(@PathVariable String id, User user) {
        pages.purge(pages.refTrashedByKey(id).id(), user);
        return Map.of("ok", true);
    }

    /**
     * Version history, newest first. Viewing the history follows page read access; creating,
     * renaming or restoring versions below still requires edit access.
     * Cursor pagination: pass the id of the last loaded version as {@code beforeId}.
     */
    @GetMapping("/pages/{id}/versions")
    Map<String, Object> versions(@PathVariable String id,
                                 @RequestParam(required = false) Integer beforeId,
                                 @RequestParam(defaultValue = "50") int limit,
                                 User user) {
        int pageId = pages.requireByKey(id, user, Role.reader).id();
        int size = Math.max(1, Math.min(limit, 100));
        String sql = "SELECT v.id,v.title,v.kind,v.name,v.source_version_id sourceVersionId," +
                " v.collab_version collabVersion,v.created_at createdAt,v.updated_at updatedAt,u.name editor" +
                " FROM page_versions v JOIN users u ON u.id=v.editor_id WHERE v.page_id=?" +
                (beforeId == null ? "" : " AND v.id<?") +
                " ORDER BY v.id DESC LIMIT ?";
        List<Map<String, Object>> rows = beforeId == null
                ? jdbc.queryForList(sql, pageId, size + 1)
                : jdbc.queryForList(sql, pageId, beforeId, size + 1);
        boolean hasMore = rows.size() > size;
        if (hasMore) rows = new ArrayList<>(rows.subList(0, size));
        return Map.of("versions", rows, "hasMore", hasMore);
    }

    @GetMapping("/pages/{id}/versions/{versionId}")
    Map<String, Object> version(@PathVariable String id, @PathVariable int versionId, User user) {
        int pageId = pages.requireByKey(id, user, Role.reader).id();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT v.id,v.title,v.content,v.kind,v.name,v.source_version_id sourceVersionId," +
                        " v.collab_version collabVersion,v.updated_at updatedAt,u.name editor" +
                        " FROM page_versions v JOIN users u ON u.id=v.editor_id" +
                        " WHERE v.id=? AND v.page_id=?",
                versionId, pageId);
        if (rows.isEmpty()) throw ApiException.notFound("版本不存在");
        return Map.of("version", rows.get(0));
    }

    /** Snapshots the current document as a named version, e.g. before a big rewrite. */
    @PostMapping("/pages/{id}/versions")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> saveVersion(@PathVariable String id, @RequestBody Map<String, Object> body, User user) {
        Integer revision = Input.integerOrNull(body, "revision");
        return pages.saveNamedVersion(pages.refByKey(id).id(), Input.text(body, "name", 120), revision, user);
    }

    @PutMapping("/pages/{id}/versions/{versionId}")
    Map<String, Object> renameVersion(@PathVariable String id, @PathVariable int versionId,
                                      @RequestBody Map<String, Object> body, User user) {
        pages.renameVersion(pages.refByKey(id).id(), versionId, Input.text(body, "name", 120), user);
        return Map.of("ok", true);
    }

    @PostMapping("/pages/{id}/versions/{versionId}/restore")
    Map<String, Object> restore(@PathVariable String id, @PathVariable int versionId,
                                @RequestBody Map<String, Object> body, User user) {
        int pageId = pages.refByKey(id).id();
        Integer revision = Input.integerOrNull(body, "revision");
        if (revision == null) throw ApiException.badRequest("缺少 revision");
        pages.restore(pageId, versionId, revision, user);
        collab.invalidate(pageId);
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT p.revision,p.title,p.icon,p.content,p.updated_at updatedAt,u.name updatedBy" +
                        " FROM pages p JOIN users u ON u.id=p.updated_by WHERE p.id=?", pageId);
        liveEvents.publishSaved(pageId, ((Number) row.get("revision")).intValue(), (String) row.get("content"),
                (String) row.get("title"), (String) row.get("icon"), row.get("updatedAt"),
                String.valueOf(row.get("updatedBy")));
        return Map.of("ok", true);
    }

    @GetMapping("/pages/{key}/comments")
    @Transactional(readOnly = true)
    Map<String, Object> comments(@PathVariable String key, User user) {
        int id = pages.requireByKey(key, user, Role.reader).id();
        Long storedVersion = jdbc.queryForObject("SELECT engagement_version FROM pages WHERE id=?", Long.class, id);
        long engagementVersion = storedVersion == null ? 0 : storedVersion;
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT c.id,c.public_id publicId,c.parent_id parentId,c.body,c.created_at createdAt,c.user_id userId,u.name author," +
                        "a.anchor_scope anchorScope,a.anchor_start anchorStart,a.anchor_end anchorEnd,a.quote," +
                        " (SELECT COUNT(*) FROM comment_likes cl WHERE cl.comment_id=c.id) likeCount," +
                        " EXISTS(SELECT 1 FROM comment_likes cl WHERE cl.comment_id=c.id AND cl.user_id=?) likedByMe" +
                        " FROM comments c JOIN users u ON u.id=c.user_id" +
                        " LEFT JOIN comment_anchors a ON a.comment_id=c.id" +
                        " WHERE c.page_id=? ORDER BY c.id", user.id(), id);
        List<Map<String, Object>> result = rows.stream().map(LinkedHashMap::new).map(row -> (Map<String, Object>) row).toList();
        if (!result.isEmpty()) {
            for (Map<String, Object> comment : result) {
                comment.put("likeCount", ((Number) comment.get("likeCount")).intValue());
                comment.put("likedByMe", ((Number) comment.get("likedByMe")).intValue() == 1);
                comment.put("images", new ArrayList<String>());
            }
            List<Integer> commentIds = result.stream().map(row -> ((Number) row.get("id")).intValue()).toList();
            String placeholders = String.join(",", java.util.Collections.nCopies(commentIds.size(), "?"));
            List<Map<String, Object>> mentionRows = jdbc.queryForList(
                    "SELECT m.comment_id commentId,u.id,u.username,u.name,"
                            + "COALESCE(d.name,u.department,'') department FROM comment_mentions m" +
                            " JOIN users u ON u.id=m.user_id LEFT JOIN departments d ON d.id=u.department_id"
                            + " WHERE m.comment_id IN (" + placeholders + ") ORDER BY u.name",
                    commentIds.toArray());
            Map<Integer, List<Map<String, Object>>> mentionsByComment = new HashMap<>();
            for (Map<String, Object> mention : mentionRows) {
                int commentId = ((Number) mention.get("commentId")).intValue();
                Map<String, Object> userInfo = new LinkedHashMap<>(mention);
                userInfo.remove("commentId");
                mentionsByComment.computeIfAbsent(commentId, ignored -> new ArrayList<>()).add(userInfo);
            }
            for (Map<String, Object> comment : result)
                comment.put("mentions", mentionsByComment.getOrDefault(((Number) comment.get("id")).intValue(), List.of()));
            List<Map<String, Object>> imageRows = jdbc.queryForList(
                    "SELECT comment_id commentId,CONCAT('/api/files/',file_name) url FROM comment_images" +
                            " WHERE comment_id IN (" + placeholders + ") ORDER BY comment_id,position,id",
                    commentIds.toArray());
            Map<Integer, List<String>> imagesByComment = new HashMap<>();
            for (Map<String, Object> image : imageRows) {
                int commentId = ((Number) image.get("commentId")).intValue();
                imagesByComment.computeIfAbsent(commentId, ignored -> new ArrayList<>())
                        .add(String.valueOf(image.get("url")));
            }
            for (Map<String, Object> comment : result)
                comment.put("images", imagesByComment.getOrDefault(((Number) comment.get("id")).intValue(), List.of()));
            Map<Integer, List<Map<String, Object>>> likersByComment = new HashMap<>();
            if (pageAccess.canViewAudience(id, user)) {
                List<Map<String, Object>> likerRows = jdbc.queryForList(
                        "SELECT cl.comment_id commentId,u.id,u.name,u.username,COALESCE(up.show_avatar,1) showAvatar"
                                + " FROM comment_likes cl JOIN users u ON u.id=cl.user_id"
                                + " LEFT JOIN user_document_privacy up ON up.user_id=u.id"
                                + " WHERE cl.comment_id IN (" + placeholders + ")"
                                + " ORDER BY cl.comment_id,cl.created_at,u.id",
                        commentIds.toArray());
                for (Map<String, Object> liker : likerRows) {
                    int commentId = ((Number) liker.get("commentId")).intValue();
                    Map<String, Object> userInfo = new LinkedHashMap<>(liker);
                    userInfo.remove("commentId");
                    boolean showAvatar = ((Number) userInfo.remove("showAvatar")).intValue() == 1;
                    putAvatarFields(userInfo, showAvatar);
                    likersByComment.computeIfAbsent(commentId, ignored -> new ArrayList<>()).add(userInfo);
                }
            }
            for (Map<String, Object> comment : result)
                comment.put("likers", likersByComment.getOrDefault(((Number) comment.get("id")).intValue(), List.of()));
        }
        Map<Integer, Map<String, Object>> commentsById = new HashMap<>();
        for (Map<String, Object> comment : result) {
            comment.put("replies", new ArrayList<Map<String, Object>>());
            commentsById.put(((Number) comment.get("id")).intValue(), comment);
        }
        List<Map<String, Object>> roots = new ArrayList<>();
        for (Map<String, Object> comment : result) {
            Number parentId = (Number) comment.get("parentId");
            if (parentId == null) roots.add(comment);
            else {
                Map<String, Object> parent = commentsById.get(parentId.intValue());
                if (parent != null) ((List<Map<String, Object>>) parent.get("replies")).add(comment);
            }
        }
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("comments", roots);
        response.put("engagementVersion", engagementVersion);
        response.putAll(pageLikeState(id, user));
        return response;
    }

    /** Commenting follows the page's comment_min_role; reading comments only needs read. */
    @PostMapping("/pages/{key}/comments")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    Map<String, Object> addComment(@PathVariable String key, @RequestBody Map<String, Object> body, User user) {
        PageRef ref = pages.refByKey(key);
        int id = ref.id();
        pageAccess.requireAction(id, user, PageAccessService.Action.COMMENT);
        String text = Input.text(body, "body", 3000).trim();
        List<String> images = commentImages(body.get("images"));
        if (text.isEmpty() && images.isEmpty()) throw ApiException.badRequest("评论内容和图片不能同时为空");
        Integer parentId = commentParentId(body);
        if (parentId != null) {
            Integer validParent = jdbc.query("SELECT id FROM comments WHERE id=? AND page_id=?",
                    rs -> rs.next() ? rs.getInt(1) : null, parentId, id);
            if (validParent == null) throw ApiException.badRequest("回复的评论不存在");
        }
        String commentPublicId = PublicId.generate();
        jdbc.update("INSERT INTO comments(public_id,page_id,user_id,parent_id,body) VALUES(?,?,?,?,?)",
                commentPublicId, id, user.id(), parentId, text);
        Integer commentId = jdbc.queryForObject("SELECT LAST_INSERT_ID()", Integer.class);
        for (int index = 0; index < images.size(); index++)
            jdbc.update("INSERT INTO comment_images(comment_id,file_name,position) VALUES(?,?,?)",
                    commentId, images.get(index), index);
        String anchorQuote = "";
        Object anchorValue = body.get("anchor");
        if (anchorValue instanceof Map<?, ?> anchor) {
            Map<String, Object> anchorBody = new java.util.HashMap<>();
            anchor.forEach((anchorKey, value) -> {
                if (anchorKey instanceof String name) anchorBody.put(name, value);
            });
            Integer start = Input.integerOrNull(anchorBody, "start");
            Integer end = Input.integerOrNull(anchorBody, "end");
            Object scopeValue = anchorBody.get("scope");
            String scope = scopeValue == null ? "body" : String.valueOf(scopeValue);
            Object quoteValue = anchorBody.get("quote");
            String quote = quoteValue == null ? "" : String.valueOf(quoteValue);
            if (!"body".equals(scope) && !"title".equals(scope) && !"image".equals(scope) && !"board".equals(scope))
                throw ApiException.badRequest("评论锚点范围无效");
            if ("board".equals(scope)) {
                // A whole-board comment (PRD F-20): start/end carry the board row, the quote
                // its title. The board has to belong to this page.
                Integer boardId = jdbc.query("SELECT b.id FROM boards b" +
                                " WHERE b.id=? AND b.page_id=? AND b.deleted_at IS NULL",
                        rs -> rs.next() ? rs.getInt(1) : null, start, id);
                if (boardId == null) throw ApiException.badRequest("评论的画板不存在");
                quote = Input.text(anchorBody, "quote", 5000).trim();
                if (quote.isBlank()) quote = "画板";
                anchorQuote = quote;
                jdbc.update("INSERT INTO comment_anchors(comment_id,anchor_scope,anchor_start,anchor_end,quote) VALUES(?,?,?,?,?)",
                        commentId, "board", boardId, boardId + 1, quote);
            } else {
                if (!"title".equals(scope)) quote = quote.trim();
                int minimumStart = "title".equals(scope) ? 0 : 1;
                if (start == null || end == null || start < minimumStart || end <= start || quote.isBlank() || quote.length() > 5000)
                    throw ApiException.badRequest("选中内容无效或过长");
                anchorQuote = quote;
                jdbc.update("INSERT INTO comment_anchors(comment_id,anchor_scope,anchor_start,anchor_end,quote) VALUES(?,?,?,?,?)",
                        commentId, scope, start, end, quote);
            }
        } else if (anchorValue != null) {
            throw ApiException.badRequest("评论锚点无效");
        }
        Set<Integer> mentionIds = new LinkedHashSet<>();
        Object mentionsValue = body.get("mentions");
        if (mentionsValue != null) {
            if (!(mentionsValue instanceof List<?> mentions)) throw ApiException.badRequest("@用户列表无效");
            for (Object value : mentions) {
                if (!(value instanceof Number number) || number.intValue() < 1)
                    throw ApiException.badRequest("@用户列表无效");
                mentionIds.add(number.intValue());
            }
            if (!mentionIds.isEmpty()) {
                String placeholders = String.join(",", java.util.Collections.nCopies(mentionIds.size(), "?"));
                List<Integer> activeUsers = jdbc.queryForList(
                        "SELECT id FROM users WHERE active=1 AND id IN (" + placeholders + ")",
                        Integer.class, mentionIds.toArray());
                if (activeUsers.size() != mentionIds.size()) throw ApiException.badRequest("@用户已不存在或已停用");
                for (Integer mentionId : mentionIds)
                    jdbc.update("INSERT INTO comment_mentions(comment_id,user_id) VALUES(?,?)", commentId, mentionId);
            }
        }
        fileRefs.rebuildComments(id);
        notifications.notifyComment(id, ref.spaceId(), commentId,
                text.isEmpty() ? "发送了一张图片" : text, user, mentionIds);
        int createdCommentId = commentId;
        String createdQuote = anchorQuote;
        long engagementVersion = nextEngagementVersion(id);
        afterCommit(() -> liveEvents.publishComment(id, engagementVersion, "comment-created", createdCommentId, parentId,
                createdQuote, user.id(), user.name()));
        return Map.of("ok", true, "publicId", commentPublicId);
    }

    @PutMapping("/comments/{commentKey}")
    @Transactional
    Map<String, Object> updateComment(@PathVariable String commentKey, @RequestBody Map<String, Object> body, User user) {
        int commentId = commentIdByKey(commentKey);
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT page_id,user_id FROM comments WHERE id=?", commentId);
        if (rows.isEmpty()) throw ApiException.notFound("璇勮涓嶅瓨鍦?");
        int pageId = ((Number) rows.get(0).get("page_id")).intValue();
        boolean own = ((Number) rows.get(0).get("user_id")).intValue() == user.id();
        PageRef ref = pages.ref(pageId);
        pageAccess.requireAction(pageId, user, PageAccessService.Action.COMMENT);
        if (!own) pageAccess.requireManage(pageId, user);
        String text = Input.text(body, "body", 3000).trim();
        List<String> images = body.containsKey("images") ? commentImages(body.get("images")) : null;
        int existingImages = images == null
                ? jdbc.queryForObject("SELECT COUNT(*) FROM comment_images WHERE comment_id=?", Integer.class, commentId)
                : images.size();
        if (text.isEmpty() && existingImages == 0) throw ApiException.badRequest("评论内容和图片不能同时为空");
        jdbc.update("UPDATE comments SET body=? WHERE id=?", text, commentId);
        if (images != null) {
            jdbc.update("DELETE FROM comment_images WHERE comment_id=?", commentId);
            for (int index = 0; index < images.size(); index++)
                jdbc.update("INSERT INTO comment_images(comment_id,file_name,position) VALUES(?,?,?)",
                        commentId, images.get(index), index);
        }
        if (body.containsKey("mentions")) {
            Object mentionsValue = body.get("mentions");
            if (!(mentionsValue instanceof List<?> mentions)) throw ApiException.badRequest("@鐢ㄦ埛鍒楄〃鏃犳晥");
            Set<Integer> mentionIds = new LinkedHashSet<>();
            for (Object value : mentions) {
                if (!(value instanceof Number number) || number.intValue() < 1)
                    throw ApiException.badRequest("@鐢ㄦ埛鍒楄〃鏃犳晥");
                mentionIds.add(number.intValue());
            }
            if (!mentionIds.isEmpty()) {
                String placeholders = String.join(",", java.util.Collections.nCopies(mentionIds.size(), "?"));
                List<Integer> activeUsers = jdbc.queryForList(
                        "SELECT id FROM users WHERE active=1 AND id IN (" + placeholders + ")",
                        Integer.class, mentionIds.toArray());
                if (activeUsers.size() != mentionIds.size()) throw ApiException.badRequest("@鐢ㄦ埛宸蹭笉瀛樺湪鎴栧凡鍋滅敤");
            }
            List<Integer> before = jdbc.queryForList(
                    "SELECT user_id FROM comment_mentions WHERE comment_id=?", Integer.class, commentId);
            jdbc.update("DELETE FROM comment_mentions WHERE comment_id=?", commentId);
            for (Integer mentionId : mentionIds)
                jdbc.update("INSERT INTO comment_mentions(comment_id,user_id) VALUES(?,?)", commentId, mentionId);
            Set<Integer> added = new LinkedHashSet<>(mentionIds);
            added.removeAll(before);
            notifications.notifyComment(pageId, ref.spaceId(), commentId,
                    text.isEmpty() ? "发送了一张图片" : text, user, added);
        }
        fileRefs.rebuildComments(pageId);
        long engagementVersion = nextEngagementVersion(pageId);
        afterCommit(() -> liveEvents.publishComment(pageId, engagementVersion, "comment-updated", commentId, null,
                "", user.id(), user.name()));
        return Map.of("ok", true);
    }

    /** Accepts only images already stored by this service and returns their stored file names. */
    private List<String> commentImages(Object value) {
        if (value == null) return List.of();
        if (!(value instanceof List<?> images)) throw ApiException.badRequest("评论图片列表无效");
        if (images.size() > MAX_COMMENT_IMAGES) throw ApiException.badRequest("每条评论最多添加 6 张图片");
        Set<String> names = new LinkedHashSet<>();
        for (Object item : images) {
            if (!(item instanceof String raw) || raw.length() > 2048)
                throw ApiException.badRequest("评论图片地址无效");
            String name = commentImageName(raw);
            if (name == null) throw ApiException.badRequest("评论图片不存在或格式不支持");
            Integer exists = jdbc.queryForObject("SELECT COUNT(*) FROM files WHERE name=?", Integer.class, name);
            if (exists == null || exists == 0) throw ApiException.badRequest("评论图片不存在");
            names.add(name);
        }
        return new ArrayList<>(names);
    }

    private static String commentImageName(String raw) {
        try {
            URI uri = URI.create(raw);
            String path = uri.isAbsolute() ? uri.getPath() : raw;
            if (path == null) return null;
            int query = path.indexOf('?');
            if (query >= 0) path = path.substring(0, query);
            Matcher matcher = COMMENT_IMAGE_PATH.matcher(path);
            return matcher.matches() ? matcher.group(1) : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    @DeleteMapping("/comments/{commentKey}")
    @Transactional
    Map<String, Object> deleteComment(@PathVariable String commentKey, User user) {
        int commentId = commentIdByKey(commentKey);
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT page_id,user_id FROM comments WHERE id=?", commentId);
        if (rows.isEmpty()) throw ApiException.notFound("评论不存在");
        int pageId = ((Number) rows.get(0).get("page_id")).intValue();
        boolean own = ((Number) rows.get(0).get("user_id")).intValue() == user.id();
        pageAccess.requireAction(pageId, user, PageAccessService.Action.COMMENT);
        if (!own) pageAccess.requireManage(pageId, user);
        jdbc.update("DELETE FROM comments WHERE id=?", commentId);
        fileRefs.rebuildComments(pageId);
        long engagementVersion = nextEngagementVersion(pageId);
        afterCommit(() -> liveEvents.publishComment(pageId, engagementVersion, "comment-deleted", commentId, null,
                "", user.id(), user.name()));
        return Map.of("ok", true);
    }

    @PutMapping("/pages/{key}/like")
    @Transactional
    Map<String, Object> likePage(@PathVariable String key, User user) {
        int id = pages.refByKey(key).id();
        pageAccess.requireAction(id, user, PageAccessService.Action.COMMENT);
        int changed = jdbc.update("INSERT IGNORE INTO page_likes(page_id,user_id) VALUES(?,?)", id, user.id());
        Map<String, Object> state = pageLikeState(id, user);
        if (changed > 0) {
            long engagementVersion = nextEngagementVersion(id);
            int likeCount = (Integer) state.get("likeCount");
            List<?> likers = pageLikers(id);
            afterCommit(() -> liveEvents.publishPageLike(id, engagementVersion, likeCount, likers,
                    user.id(), user.name(), true));
        }
        return state;
    }

    @DeleteMapping("/pages/{key}/like")
    @Transactional
    Map<String, Object> unlikePage(@PathVariable String key, User user) {
        int id = pages.refByKey(key).id();
        pageAccess.requireAction(id, user, PageAccessService.Action.COMMENT);
        int changed = jdbc.update("DELETE FROM page_likes WHERE page_id=? AND user_id=?", id, user.id());
        Map<String, Object> state = pageLikeState(id, user);
        if (changed > 0) {
            long engagementVersion = nextEngagementVersion(id);
            int likeCount = (Integer) state.get("likeCount");
            List<?> likers = pageLikers(id);
            afterCommit(() -> liveEvents.publishPageLike(id, engagementVersion, likeCount, likers,
                    user.id(), user.name(), false));
        }
        return state;
    }

    private Map<String, Object> pageLikeState(int pageId, User user) {
        Map<String, Object> state = jdbc.queryForMap(
                "SELECT (SELECT COUNT(*) FROM page_likes WHERE page_id=?) likeCount," +
                        " EXISTS(SELECT 1 FROM page_likes WHERE page_id=? AND user_id=?) likedByMe",
                pageId, pageId, user.id());
        return Map.of(
                "likeCount", ((Number) state.get("likeCount")).intValue(),
                "likedByMe", ((Number) state.get("likedByMe")).intValue() == 1,
                "likers", pageAccess.canViewAudience(pageId, user) ? pageLikers(pageId) : List.of());
    }

    private List<Map<String, Object>> pageLikers(int pageId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT u.id,u.name,u.username,COALESCE(up.show_avatar,1) showAvatar"
                        + " FROM page_likes pl JOIN users u ON u.id=pl.user_id"
                        + " LEFT JOIN user_document_privacy up ON up.user_id=u.id"
                        + " WHERE pl.page_id=? AND u.active=1 ORDER BY pl.created_at DESC,u.id",
                pageId);
        for (Map<String, Object> row : rows) {
            boolean showAvatar = ((Number) row.remove("showAvatar")).intValue() == 1;
            putAvatarFields(row, showAvatar);
        }
        return rows;
    }

    @PutMapping("/comments/{commentKey}/like")
    @Transactional
    Map<String, Object> likeComment(@PathVariable String commentKey, User user) {
        int commentId = commentIdByKey(commentKey);
        int pageId = commentPageId(commentId);
        pageAccess.requireAction(pageId, user, PageAccessService.Action.COMMENT);
        int changed = jdbc.update("INSERT IGNORE INTO comment_likes(comment_id,user_id) VALUES(?,?)", commentId, user.id());
        Map<String, Object> state = commentLikeState(commentId, user);
        if (changed > 0) {
            long engagementVersion = nextEngagementVersion(pageId);
            int likeCount = (Integer) state.get("likeCount");
            List<?> likers = commentLikers(commentId);
            afterCommit(() -> liveEvents.publishCommentLike(pageId, engagementVersion, commentId, likeCount,
                    likers, user.id(), user.name(), true));
        }
        return state;
    }

    @DeleteMapping("/comments/{commentKey}/like")
    @Transactional
    Map<String, Object> unlikeComment(@PathVariable String commentKey, User user) {
        int commentId = commentIdByKey(commentKey);
        int pageId = commentPageId(commentId);
        pageAccess.requireAction(pageId, user, PageAccessService.Action.COMMENT);
        int changed = jdbc.update("DELETE FROM comment_likes WHERE comment_id=? AND user_id=?", commentId, user.id());
        Map<String, Object> state = commentLikeState(commentId, user);
        if (changed > 0) {
            long engagementVersion = nextEngagementVersion(pageId);
            int likeCount = (Integer) state.get("likeCount");
            List<?> likers = commentLikers(commentId);
            afterCommit(() -> liveEvents.publishCommentLike(pageId, engagementVersion, commentId, likeCount,
                    likers, user.id(), user.name(), false));
        }
        return state;
    }

    /** Reply targets accept the opaque comment key; the legacy numeric id still works. */
    private Integer commentParentId(Map<String, Object> body) {
        Object publicId = body.get("parentPublicId");
        if (publicId instanceof String value && !value.isBlank()) return commentIdByKey(value);
        if (publicId != null) throw ApiException.badRequest("回复的评论不存在");
        return Input.integerOrNull(body, "parentId");
    }

    private int commentIdByKey(String key) {
        List<Integer> ids = PublicId.isNumeric(key)
                ? jdbc.queryForList("SELECT id FROM comments WHERE id=?", Integer.class, Integer.parseInt(key))
                : jdbc.queryForList("SELECT id FROM comments WHERE public_id=?", Integer.class, key);
        if (ids.isEmpty()) throw ApiException.notFound("评论不存在");
        return ids.get(0);
    }

    private int commentPageId(int commentId) {
        List<Integer> pageIds = jdbc.queryForList("SELECT page_id FROM comments WHERE id=?", Integer.class, commentId);
        if (pageIds.isEmpty()) throw ApiException.notFound("评论不存在");
        return pageIds.get(0);
    }

    private Map<String, Object> commentLikeState(int commentId, User user) {
        Map<String, Object> state = jdbc.queryForMap(
                "SELECT (SELECT COUNT(*) FROM comment_likes WHERE comment_id=?) likeCount," +
                        " EXISTS(SELECT 1 FROM comment_likes WHERE comment_id=? AND user_id=?) likedByMe",
                commentId, commentId, user.id());
        return Map.of(
                "likeCount", ((Number) state.get("likeCount")).intValue(),
                "likedByMe", ((Number) state.get("likedByMe")).intValue() == 1,
                "likers", pageAccess.canViewAudience(commentPageId(commentId), user)
                        ? commentLikers(commentId) : List.of());
    }

    private List<Map<String, Object>> commentLikers(int commentId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT u.id,u.name,u.username,COALESCE(up.show_avatar,1) showAvatar"
                        + " FROM comment_likes cl JOIN users u ON u.id=cl.user_id"
                        + " LEFT JOIN user_document_privacy up ON up.user_id=u.id"
                        + " WHERE cl.comment_id=? AND u.active=1 ORDER BY cl.created_at,u.id",
                commentId);
        for (Map<String, Object> row : rows) {
            boolean showAvatar = ((Number) row.remove("showAvatar")).intValue() == 1;
            putAvatarFields(row, showAvatar);
        }
        return rows;
    }

    private Map<String, Object> presenceView(int pageId, User user) {
        List<Map<String, Object>> readers = presence.readers(pageId);
        int count = readers.size();
        if (!pageAccess.canViewAudience(pageId, user)) {
            return Map.of("readers", List.of(), "count", count);
        }
        return Map.of("readers", readers, "count", count);
    }

    private static Integer nearestReadableAncestor(Integer parentId, Map<Integer, Map<String, Object>> byId,
                                                   Set<Integer> readable) {
        Integer cursor = parentId;
        while (cursor != null && !readable.contains(cursor)) {
            Map<String, Object> parent = byId.get(cursor);
            cursor = parent == null || parent.get("parentId") == null
                    ? null : ((Number) parent.get("parentId")).intValue();
        }
        return cursor;
    }

    private static void putAvatarFields(Map<String, Object> item, boolean showAvatar) {
        Object rawName = item.get("name");
        String name = rawName == null ? "" : String.valueOf(rawName);
        item.put("showAvatar", showAvatar);
        item.put("avatarMode", showAvatar ? "initials" : "generic");
        item.put("avatarText", showAvatar && !name.isEmpty()
                ? name.substring(0, name.offsetByCodePoints(0, 1)) : "👤");
        item.put("avatarUrl", null);
    }

    @PutMapping("/pages/{key}/favorite")
    Map<String, Object> favorite(@PathVariable String key, User user) {
        int id = pages.requireByKey(key, user, Role.reader).id();
        jdbc.update("INSERT IGNORE INTO favorites(user_id,page_id) VALUES(?,?)", user.id(), id);
        return Map.of("favorite", true);
    }

    @DeleteMapping("/pages/{key}/favorite")
    Map<String, Object> unfavorite(@PathVariable String key, User user) {
        int id = pages.requireByKey(key, user, Role.reader).id();
        jdbc.update("DELETE FROM favorites WHERE user_id=? AND page_id=?", user.id(), id);
        return Map.of("favorite", false);
    }
}
