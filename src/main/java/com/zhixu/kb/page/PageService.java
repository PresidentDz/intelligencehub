package com.zhixu.kb.page;

import com.zhixu.kb.auth.User;
import com.zhixu.kb.board.BoardCleanupService;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Db;
import com.zhixu.kb.common.HtmlSanitizer;
import com.zhixu.kb.common.PublicId;
import com.zhixu.kb.notification.NotificationService;
import com.zhixu.kb.space.SpaceAccess;
import com.zhixu.kb.space.SpaceAccess.Role;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Service
public class PageService {
    /** Consecutive snapshots are folded into one auto version while the session stays active. */
    private static final int VERSION_IDLE_MINUTES = 10;
    /** A long editing session is checkpointed at least this often. */
    private static final int VERSION_SESSION_MINUTES = 30;
    /**
     * The collaborative version is the document clock for history. Even while a session stays
     * active, crossing one of these boundaries forces a new auto version, so a continuous
     * writing session still gets periodic checkpoints independent of who is typing.
     */
    private static final long VERSION_CHECKPOINT_STEPS = 1_000L;
    /**
     * A plain save (sync client, API token, restore) replaces the body outside Operational
     * Transformation. Adding this to the collab version makes every open editor's base version
     * stale, so they reload the new body instead of layering steps on top of it.
     */
    public static final long EXTERNAL_WRITE_GAP = 1_000_000L;

    private final JdbcTemplate jdbc;
    private final SpaceAccess access;
    private final NotificationService notifications;
    private final BoardCleanupService boards;
    private final PageAccessService pageAccess;
    private final PageLiveService liveEvents;
    private final PageFileRefService fileRefs;

    public PageService(JdbcTemplate jdbc, SpaceAccess access, NotificationService notifications,
                       BoardCleanupService boards) {
        this(jdbc, access, notifications, boards,
                new PageAccessService(jdbc, access), new PageLiveService(), new PageFileRefService(jdbc));
    }

    @Autowired
    public PageService(JdbcTemplate jdbc, SpaceAccess access, NotificationService notifications,
                       BoardCleanupService boards, PageAccessService pageAccess,
                       PageLiveService liveEvents, PageFileRefService fileRefs) {
        this.jdbc = jdbc;
        this.access = access;
        this.notifications = notifications;
        this.boards = boards;
        this.pageAccess = pageAccess;
        this.liveEvents = liveEvents;
        this.fileRefs = fileRefs;
    }

    public PageAccessService pageAccess() {
        return pageAccess;
    }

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

    public record PageRef(int id, String publicId, int spaceId, Integer parentId) {}

    public PageRef ref(int pageId) {
        List<PageRef> rows = jdbc.query("SELECT id,public_id,space_id,parent_id FROM pages WHERE id=? AND deleted_at IS NULL",
                (rs, n) -> new PageRef(rs.getInt("id"), rs.getString("public_id"), rs.getInt("space_id"),
                        rs.getObject("parent_id", Integer.class)), pageId);
        if (rows.isEmpty()) throw ApiException.pageNotFound();
        return rows.get(0);
    }

    /** Resolves the opaque token used in article URLs. */
    public PageRef refByPublicId(String publicId) {
        List<PageRef> rows = jdbc.query("SELECT id,public_id,space_id,parent_id FROM pages WHERE public_id=? AND deleted_at IS NULL",
                (rs, n) -> new PageRef(rs.getInt("id"), rs.getString("public_id"), rs.getInt("space_id"),
                        rs.getObject("parent_id", Integer.class)), publicId);
        if (rows.isEmpty()) throw ApiException.pageNotFound();
        return rows.get(0);
    }

    /** Resolves an opaque public key or a legacy numeric id. */
    public PageRef refByKey(String key) {
        return PublicId.isNumeric(key) ? ref(Integer.parseInt(key)) : refByPublicId(key);
    }

    /** Like {@link #ref} but also matches soft-deleted pages, for restore/purge. */
    public PageRef refTrashed(int pageId) {
        List<PageRef> rows = jdbc.query("SELECT id,public_id,space_id,parent_id FROM pages WHERE id=?",
                (rs, n) -> new PageRef(rs.getInt("id"), rs.getString("public_id"), rs.getInt("space_id"),
                        rs.getObject("parent_id", Integer.class)), pageId);
        if (rows.isEmpty()) throw ApiException.pageNotFound();
        return rows.get(0);
    }

    /** Like {@link #refByKey} but also matches soft-deleted pages, for restore/purge. */
    public PageRef refTrashedByKey(String key) {
        if (PublicId.isNumeric(key)) return refTrashed(Integer.parseInt(key));
        List<PageRef> rows = jdbc.query("SELECT id,public_id,space_id,parent_id FROM pages WHERE public_id=?",
                (rs, n) -> new PageRef(rs.getInt("id"), rs.getString("public_id"), rs.getInt("space_id"),
                        rs.getObject("parent_id", Integer.class)), key);
        if (rows.isEmpty()) throw ApiException.pageNotFound();
        return rows.get(0);
    }

    /** Loads the page and checks the caller has at least {@code minimum} in its space. */
    public PageRef require(int pageId, User user, Role minimum) {
        PageRef page = ref(pageId);
        pageAccess.require(pageId, user, requiredRole(minimum));
        return page;
    }

    /** Loads the page by public key or legacy id and checks the caller's role. */
    public PageRef requireByKey(String key, User user, Role minimum) {
        PageRef page = refByKey(key);
        pageAccess.require(page.id(), user, requiredRole(minimum));
        return page;
    }

    private static PageRole requiredRole(Role minimum) {
        return switch (minimum) {
            case reader -> PageRole.READ;
            case editor -> PageRole.EDIT;
            case admin -> PageRole.MANAGE;
        };
    }

    @Transactional
    public int create(int spaceId, Integer parentId, String title, String content, User user) {
        if (parentId == null) {
            access.require(spaceId, user, Role.editor);
        } else {
            PageRef parent = ref(parentId);
            if (parent.spaceId() != spaceId) throw ApiException.badRequest("父页面不在该空间中");
            pageAccess.require(parentId, user, PageRole.EDIT);
        }
        String html = HtmlSanitizer.clean(content);
        Integer position = jdbc.queryForObject("SELECT COALESCE(MAX(position),-1)+1 FROM pages WHERE space_id=? AND parent_id <=> ? AND deleted_at IS NULL",
                Integer.class, spaceId, parentId);
        int id = insertPage(spaceId, parentId, title, html, position, user);
        insertVersion(id, title, html, user.id(), "create", "", null, 0L);
        fileRefs.rebuildBody(id, html);
        notifications.notifyMentions(id, spaceId, "", html, user);
        return id;
    }

    /** Inserts with a fresh opaque token, retrying the astronomically unlikely collision. */
    private int insertPage(int spaceId, Integer parentId, String title, String html, int position, User user) {
        for (int attempt = 0; ; attempt++) {
            try {
                return Db.insert(jdbc, "INSERT INTO pages(public_id,space_id,parent_id,title,content,plain_text,position,created_by,owner_id,updated_by) VALUES(?,?,?,?,?,?,?,?,?,?)",
                        PublicId.generate(), spaceId, parentId, title, html, HtmlSanitizer.plainText(html), position,
                        user.id(), user.id(), user.id());
            } catch (DuplicateKeyException e) {
                if (attempt >= 4) throw e;
            }
        }
    }

    public String publicId(int pageId) {
        return jdbc.queryForObject("SELECT public_id FROM pages WHERE id=?", String.class, pageId);
    }

    /** A page to import together with its subpages. */
    public record ImportNode(String title, String content, List<ImportNode> children) {}

    /**
     * Creates the given page trees under {@code parentId} (null = space root) in one
     * transaction, so a failed import leaves nothing behind. Returns the ids of the top-level pages.
     */
    @Transactional
    public List<Integer> importTree(int spaceId, Integer parentId, List<ImportNode> nodes, User user) {
        List<Integer> ids = new ArrayList<>();
        for (ImportNode node : nodes) {
            int id = create(spaceId, parentId, node.title(), node.content(), user);
            importTree(spaceId, id, node.children(), user);
            ids.add(id);
        }
        return ids;
    }

    /**
     * Pages with content for export: the whole space when {@code rootId} is null, otherwise
     * that page and its descendants. Unlike the page detail endpoint, this records no visits.
     */
    public List<Map<String, Object>> exportTree(int spaceId, Integer rootId, User user) {
        if (access.roleOf(spaceId, user) == null)
            throw new ApiException(org.springframework.http.HttpStatus.FORBIDDEN, "PAGE_NO_ACCESS", "你无权访问该知识空间");
        List<Map<String, Object>> candidates;
        if (rootId == null) {
            candidates = jdbc.queryForList(
                    "SELECT id,public_id publicId,parent_id parentId,title,icon,content,position,revision,updated_at updatedAt" +
                            " FROM pages WHERE space_id=? AND deleted_at IS NULL ORDER BY position,id",
                    spaceId);
        } else {
            PageRef root = ref(rootId);
            if (root.spaceId() != spaceId) throw ApiException.pageNotFound();
            pageAccess.requireAction(rootId, user, PageAccessService.Action.EXPORT);
            candidates = jdbc.queryForList(
                    "WITH RECURSIVE t(id) AS (SELECT id FROM pages WHERE id=? AND deleted_at IS NULL" +
                            " UNION ALL SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id AND p.deleted_at IS NULL)" +
                            " SELECT p.id,p.public_id publicId,p.parent_id parentId,p.title,p.icon,p.content,p.position," +
                            "p.revision,p.updated_at updatedAt FROM pages p JOIN t ON t.id=p.id ORDER BY p.position,p.id",
                    rootId);
        }
        return exportableTree(candidates, user);
    }

    /** Keeps only exportable pages and lifts children past a hidden/denied intermediate parent. */
    private List<Map<String, Object>> exportableTree(List<Map<String, Object>> candidates, User user) {
        Map<Integer, Map<String, Object>> candidateById = new HashMap<>();
        for (Map<String, Object> row : candidates)
            candidateById.put(((Number) row.get("id")).intValue(), row);
        Map<Integer, Boolean> allowed = new HashMap<>();
        for (Map<String, Object> row : candidates) {
            int id = ((Number) row.get("id")).intValue();
            allowed.put(id, pageAccess.actionAllowed(id, user, PageAccessService.Action.EXPORT));
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> row : candidates) {
            int id = ((Number) row.get("id")).intValue();
            if (!Boolean.TRUE.equals(allowed.get(id))) continue;
            Map<String, Object> copy = new HashMap<>(row);
            Integer originalParent = row.get("parentId") == null ? null : ((Number) row.get("parentId")).intValue();
            copy.put("parentId", visibleExportParent(originalParent, candidateById, allowed));
            result.add(copy);
        }
        return result;
    }

    private static Integer visibleExportParent(Integer parentId, Map<Integer, Map<String, Object>> candidates,
                                              Map<Integer, Boolean> allowed) {
        Integer cursor = parentId;
        while (cursor != null) {
            if (Boolean.TRUE.equals(allowed.get(cursor))) return cursor;
            Map<String, Object> row = candidates.get(cursor);
            if (row == null) return null;
            cursor = row.get("parentId") == null ? null : ((Number) row.get("parentId")).intValue();
        }
        return null;
    }

    /**
     * Saves the page if {@code baseRevision} matches the stored revision, otherwise rejects
     * with 409 so the client can tell the user someone else changed the page.
     */
    @Transactional
    public Map<String, Object> save(int pageId, String title, String icon, String content, int baseRevision, User user) {
        PageRef page = require(pageId, user, Role.editor);
        String[] meta = resolveMeta(pageId, title, icon);
        title = meta[0];
        icon = meta[1];
        String html = HtmlSanitizer.clean(content);
        // Only read the previous body when this save could actually add a mention.
        String previous = html.contains("data-mention-id")
                ? jdbc.queryForObject("SELECT content FROM pages WHERE id=?", String.class, pageId)
                : "";
        int changed = jdbc.update("UPDATE pages SET title=?,icon=?,content=?,plain_text=?,revision=revision+1," +
                        "collab_version=collab_version+?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND revision=?",
                title, icon, html, HtmlSanitizer.plainText(html), EXTERNAL_WRITE_GAP, user.id(), pageId, baseRevision);
        if (changed == 0) throw ApiException.conflict("页面已被其他人修改，请刷新后再编辑");
        long collabVersion = jdbc.queryForObject(
                "SELECT collab_version FROM pages WHERE id=?", Long.class, pageId);
        fileRefs.rebuildBody(pageId, html);
        recordVersion(pageId, title, html, user.id(), collabVersion);
        notifications.notifyMentions(pageId, page.spaceId(), previous, html, user);
        // Echo the sanitized HTML so sync clients can rewrite their local Markdown to exactly
        // what was stored. The controller strips it for ordinary editor autosaves.
        Map<String, Object> result = new HashMap<>(jdbc.queryForMap("SELECT revision,updated_at updatedAt FROM pages WHERE id=?", pageId));
        result.put("content", html);
        result.put("title", title);
        result.put("icon", icon);
        return result;
    }

    /**
     * Persists the document produced by the collaborative step stream. The caller already
     * sequenced the steps; {@code expectedVersion} is the version that was last written to
     * the database. A plain save in between bumps {@code collab_version}, so the guarded
     * update fails instead of overwriting that newer body.
     */
    @Transactional
    public Map<String, Object> saveCollabSnapshot(int pageId, String title, String icon, String content,
                                                  long collabVersion, long expectedVersion, User user) {
        PageRef page = require(pageId, user, Role.editor);
        String[] meta = resolveMeta(pageId, title, icon);
        title = meta[0];
        icon = meta[1];
        String html = HtmlSanitizer.clean(content);
        String previous = html.contains("data-mention-id")
                ? jdbc.queryForObject("SELECT content FROM pages WHERE id=?", String.class, pageId)
                : "";
        int changed = jdbc.update("UPDATE pages SET title=?,icon=?,content=?,plain_text=?,revision=revision+1," +
                        "collab_version=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND collab_version=?",
                title, icon, html, HtmlSanitizer.plainText(html), collabVersion, user.id(), pageId, expectedVersion);
        if (changed == 0) throw ApiException.conflict("协作版本已变化，请重试");
        fileRefs.rebuildBody(pageId, html);
        recordVersion(pageId, title, html, user.id(), collabVersion);
        notifications.notifyMentions(pageId, page.spaceId(), previous, html, user);
        Map<String, Object> result = new HashMap<>(jdbc.queryForMap("SELECT revision,updated_at updatedAt FROM pages WHERE id=?", pageId));
        result.put("content", html);
        result.put("title", title);
        result.put("icon", icon);
        return result;
    }

    /**
     * Saves title/icon for an open collaborative editor. The document stream is untouched;
     * this only bumps the revision and records the metadata change in the version history.
     */
    @Transactional
    public Map<String, Object> saveCollabMeta(int pageId, String title, String icon, User user) {
        require(pageId, user, Role.editor);
        String[] meta = resolveMeta(pageId, title, icon);
        title = meta[0];
        icon = meta[1];
        jdbc.update("UPDATE pages SET title=?,icon=?,revision=revision+1,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                title, icon, user.id(), pageId);
        Map<String, Object> current = jdbc.queryForMap(
                "SELECT content,collab_version FROM pages WHERE id=?", pageId);
        recordVersion(pageId, title, (String) current.get("content"), user.id(),
                ((Number) current.get("collab_version")).longValue());
        Map<String, Object> result = new HashMap<>(jdbc.queryForMap("SELECT revision,updated_at updatedAt FROM pages WHERE id=?", pageId));
        result.put("title", title);
        result.put("icon", icon);
        return result;
    }

    /**
     * Partial updates may omit title/icon. A missing field keeps the stored value; an explicit
     * empty string still clears it, because the editor lets users remove a page title.
     */
    private String[] resolveMeta(int pageId, String title, String icon) {
        if (title != null && icon != null) return new String[]{title, icon};
        Map<String, Object> current = jdbc.queryForMap("SELECT title,icon FROM pages WHERE id=?", pageId);
        return new String[]{
                title != null ? title : (String) current.get("title"),
                icon != null ? icon : (String) current.get("icon")
        };
    }

    /**
     * Restores a snapshot. Restoring is itself recorded as a new version, so the content that
     * was live before the restore can still be recovered.
     */
    @Transactional
    public void restore(int pageId, int versionId, int baseRevision, User user) {
        PageRef page = require(pageId, user, Role.editor);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT title,content,kind,name,collab_version FROM page_versions WHERE id=? AND page_id=?", versionId, pageId);
        if (rows.isEmpty()) throw ApiException.notFound("版本不存在");
        Map<String, Object> version = rows.get(0);
        String title = (String) version.get("title");
        String content = (String) version.get("content");
        String previous = content.contains("data-mention-id")
                ? jdbc.queryForObject("SELECT content FROM pages WHERE id=?", String.class, pageId)
                : "";
        int changed = jdbc.update("UPDATE pages SET title=?,content=?,plain_text=?,revision=revision+1," +
                        "collab_version=collab_version+?,updated_by=?,updated_at=CURRENT_TIMESTAMP" +
                        " WHERE id=? AND revision=?",
                title, content, HtmlSanitizer.plainText(content), EXTERNAL_WRITE_GAP, user.id(), pageId, baseRevision);
        if (changed == 0) throw ApiException.conflict("页面已被其他人修改，请刷新后再恢复");
        fileRefs.rebuildBody(pageId, content);
        notifications.notifyMentions(pageId, page.spaceId(), previous, content, user);
        String kind = String.valueOf(version.get("kind"));
        String name = version.get("name") == null ? "" : String.valueOf(version.get("name"));
        String label = "named".equals(kind) && !name.isBlank() ? "恢复自「" + name + "」"
                : "restore".equals(kind) && !name.isBlank() ? name
                : "恢复自历史版本";
        long sourceCollabVersion = ((Number) version.get("collab_version")).longValue();
        insertVersion(pageId, title, content, user.id(), "restore", limit(label, 120),
                versionId, sourceCollabVersion);
    }

    /** Snapshots the current page as a named version that autosave folding will never touch. */
    @Transactional
    public Map<String, Object> saveNamedVersion(int pageId, String name, Integer baseRevision, User user) {
        require(pageId, user, Role.editor);
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT title,content,revision,collab_version FROM pages WHERE id=? FOR UPDATE", pageId);
        if (rows.isEmpty()) throw ApiException.pageNotFound();
        Map<String, Object> page = rows.get(0);
        if (baseRevision != null && ((Number) page.get("revision")).intValue() != baseRevision)
            throw ApiException.conflict("页面已被其他人修改，请刷新后再保存版本");
        String label = name == null || name.isBlank() ? "手动保存的版本" : name.trim();
        if (label.length() > 120) throw ApiException.badRequest("版本名称不能超过 120 字");
        long collabVersion = ((Number) page.get("collab_version")).longValue();
        int id = insertVersion(pageId, (String) page.get("title"), (String) page.get("content"),
                user.id(), "named", label, null, collabVersion);
        return Map.of("id", id, "name", label, "collabVersion", collabVersion);
    }

    @Transactional
    public void renameVersion(int pageId, int versionId, String name, User user) {
        require(pageId, user, Role.editor);
        String label = name == null ? "" : name.trim();
        if (label.isEmpty()) throw ApiException.badRequest("请输入版本名称");
        if (label.length() > 120) throw ApiException.badRequest("版本名称不能超过 120 字");
        int changed = jdbc.update("UPDATE page_versions SET name=? WHERE id=? AND page_id=? AND kind='named'",
                label, versionId, pageId);
        if (changed == 0) throw ApiException.notFound("命名版本不存在");
    }

    /** Moves a page under {@code parentId} (null = space root) at sibling {@code index}. */
    @Transactional
    public void move(int pageId, Integer parentId, int index, User user) {
        move(pageId, parentId, index, null, user);
    }

    @Transactional
    public void move(int pageId, Integer parentId, int index, Integer targetSpaceId, User user) {
        PageRef page = require(pageId, user, Role.editor);
        int destinationSpaceId = targetSpaceId == null ? page.spaceId() : targetSpaceId;
        if (destinationSpaceId != page.spaceId()) {
            access.require(destinationSpaceId, user, Role.editor);
            if (parentId != null) throw ApiException.badRequest("跨空间移动只能移动到目标空间根目录");
            moveAcrossSpaces(page, destinationSpaceId, user);
            afterCommit(() -> liveEvents.revokeSubtree(pageId));
            return;
        }
        if (parentId != null) {
            for (Integer cursor = parentId; cursor != null; cursor = ref(cursor).parentId())
                if (cursor == pageId) throw ApiException.badRequest("不能把页面移动到它自己的子页面下");
            if (ref(parentId).spaceId() != page.spaceId()) throw ApiException.badRequest("只能在同一空间内移动");
            pageAccess.require(parentId, user, PageRole.EDIT);
        } else {
            access.require(page.spaceId(), user, Role.editor);
        }
        List<Integer> siblings = new ArrayList<>(jdbc.queryForList(
                "SELECT id FROM pages WHERE space_id=? AND parent_id <=> ? AND id<>? AND deleted_at IS NULL ORDER BY position,id",
                Integer.class, page.spaceId(), parentId, pageId));
        siblings.add(Math.max(0, Math.min(index, siblings.size())), pageId);
        jdbc.update("UPDATE pages SET parent_id=? WHERE id=?", parentId, pageId);
        for (int i = 0; i < siblings.size(); i++)
            jdbc.update("UPDATE pages SET position=? WHERE id=?", i, siblings.get(i));
        afterCommit(() -> liveEvents.revokeSubtree(pageId));
    }

    private void moveAcrossSpaces(PageRef page, int targetSpaceId, User user) {
        int position = jdbc.queryForObject("SELECT position FROM pages WHERE id=?", Integer.class, page.id());
        int targetPosition = jdbc.queryForObject("SELECT COALESCE(MAX(position),-1)+1 FROM pages WHERE space_id=? AND parent_id IS NULL AND deleted_at IS NULL",
                Integer.class, targetSpaceId);
        jdbc.update("UPDATE pages SET position=position-1 WHERE space_id=? AND parent_id <=> ? AND position>? AND deleted_at IS NULL",
                page.spaceId(), page.parentId(), position);
        jdbc.update("WITH RECURSIVE subtree(id) AS (" +
                        "SELECT id FROM pages WHERE id=? UNION ALL " +
                        "SELECT child.id FROM pages child JOIN subtree parent ON child.parent_id=parent.id) " +
                        "UPDATE pages page JOIN subtree ON subtree.id=page.id " +
                        "SET page.space_id=?,page.parent_id=IF(page.id=?,NULL,page.parent_id),page.position=IF(page.id=?, ?,page.position)," +
                        "page.revision=page.revision+1,page.updated_by=?,page.updated_at=CURRENT_TIMESTAMP",
                page.id(), targetSpaceId, page.id(), page.id(), targetPosition, user.id());
    }

    /**
     * Moves the page and its descendants to the trash (soft delete). The subtree stays
     * intact so it can be restored. Use {@link #purge} to delete permanently.
     */
    @Transactional
    public void delete(int pageId, User user) {
        require(pageId, user, Role.editor);
        List<Integer> ids = jdbc.queryForList(
                "WITH RECURSIVE t(id) AS (SELECT id FROM pages WHERE id=? AND deleted_at IS NULL" +
                        " UNION ALL SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id AND p.deleted_at IS NULL) SELECT id FROM t",
                Integer.class, pageId);
        if (ids.isEmpty()) return;
        String in = String.join(",", Collections.nCopies(ids.size(), "?"));
        jdbc.update("UPDATE pages SET deleted_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id IN (" + in + ")", ids.toArray());
        // A board is a block of a page: it goes to the trash with its page (PRD §6.5). The
        // boards remember that they were trashed with the page, so that a later restore can
        // tell them apart from a board that was deleted on its own.
        Timestamp deletedAt = jdbc.queryForObject("SELECT deleted_at FROM pages WHERE id=?", Timestamp.class, pageId);
        boards.trashWithPages(ids, deletedAt);
        afterCommit(() -> liveEvents.revokeSubtree(pageId));
    }

    /** Lists the caller's trashed pages across spaces they can see, newest first. */
    public List<Map<String, Object>> trash(User user) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT p.id,p.public_id publicId,p.title,p.space_id spaceId,s.name spaceName,s.icon spaceIcon,p.deleted_at deletedAt,p.updated_at updatedAt,u.name updatedBy" +
                        " FROM pages p JOIN spaces s ON s.id=p.space_id JOIN users u ON u.id=p.updated_by" +
                        " WHERE p.deleted_at IS NOT NULL AND " + SpaceAccess.VISIBLE +
                        " ORDER BY p.deleted_at DESC LIMIT 200",
                SpaceAccess.params(user));
        List<Map<String, Object>> visible = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            int pageId = ((Number) row.get("id")).intValue();
            if (pageAccess.canEditIncludingDeleted(pageId, user)) visible.add(row);
        }
        return visible;
    }

    /** Restores a trashed page to its original parent, or the space root if that parent is gone. */
    @Transactional
    public void restore(int pageId, User user) {
        PageRef page = refTrashed(pageId);
        pageAccess.requireIncludingDeleted(pageId, user, PageRole.EDIT);
        Integer parentId = page.parentId();
        if (parentId != null) {
            List<Integer> alive = jdbc.queryForList("SELECT id FROM pages WHERE id=? AND deleted_at IS NULL", Integer.class, parentId);
            if (alive.isEmpty()) parentId = null;
        }
        jdbc.update("UPDATE pages SET deleted_at=NULL,parent_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", parentId, pageId);
        // The board comes back with its page, but only if it was trashed together with it.
        boards.restoreWithPage(pageId);
        afterCommit(() -> liveEvents.revokeSubtree(pageId));
    }

    /** Permanently deletes the page and its descendants. This cannot be undone. */
    @Transactional
    public void purge(int pageId, User user) {
        PageRef page = refTrashed(pageId);
        pageAccess.requireIncludingDeleted(pageId, user, PageRole.EDIT);
        List<Integer> ids = jdbc.queryForList(
                "WITH RECURSIVE t(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN t ON p.parent_id=t.id) SELECT id FROM t",
                Integer.class, pageId);
        String in = String.join(",", Collections.nCopies(ids.size(), "?"));
        jdbc.update("UPDATE pages SET parent_id=NULL WHERE id IN (" + in + ")", ids.toArray());
        // A board is a block of a page, and its objects form a tree. The database refuses to
        // delete a group before its members, so the objects are removed here, the members
        // first, and only then are the boards and the pages deleted (PRD §6.1).
        boards.purgePages(ids);
        jdbc.update("DELETE FROM pages WHERE id IN (" + in + ")", ids.toArray());
        afterCommit(() -> liveEvents.revokeSubtree(pageId));
    }

    public List<Map<String, Object>> ancestors(int pageId) {
        return jdbc.queryForList(
                "WITH RECURSIVE a(id,public_id,parent_id,title,depth) AS (SELECT id,public_id,parent_id,title,0 FROM pages WHERE id=? AND deleted_at IS NULL" +
                        " UNION ALL SELECT p.id,p.public_id,p.parent_id,p.title,a.depth+1 FROM pages p JOIN a ON p.id=a.parent_id AND p.deleted_at IS NULL)" +
                        " SELECT id,public_id publicId,title FROM a WHERE depth>0 ORDER BY depth DESC", pageId);
    }

    /** Ancestors that the caller can read; hidden parent titles must not leak to a readable child. */
    public List<Map<String, Object>> ancestors(int pageId, User user) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> ancestor : ancestors(pageId)) {
            int ancestorId = ((Number) ancestor.get("id")).intValue();
            if (pageAccess.canRead(ancestorId, user)) result.add(ancestor);
        }
        return result;
    }

    /**
     * Stores an autosave snapshot. While edits keep arriving (saves less than
     * {@link #VERSION_IDLE_MINUTES} apart) the latest auto version is refreshed, regardless of
     * which collaborator produced the snapshot, and a session is checkpointed after
     * {@link #VERSION_SESSION_MINUTES}. Crossing a {@link #VERSION_CHECKPOINT_STEPS} boundary in
     * the OT version forces a new checkpoint even during a continuous session. Saves that do not
     * change the title or body are ignored, so icon-only edits and retries do not pollute the
     * history.
     */
    private void recordVersion(int pageId, String title, String content, int editorId, long collabVersion) {
        List<Map<String, Object>> latest = jdbc.queryForList(
                "SELECT id,kind,title,content,collab_version," +
                        " updated_at>CURRENT_TIMESTAMP - INTERVAL ? MINUTE within_idle," +
                        " created_at>CURRENT_TIMESTAMP - INTERVAL ? MINUTE within_session" +
                        " FROM page_versions WHERE page_id=? ORDER BY id DESC LIMIT 1",
                VERSION_IDLE_MINUTES, VERSION_SESSION_MINUTES, pageId);
        if (latest.isEmpty()) {
            insertVersion(pageId, title, content, editorId, "auto", "", null, collabVersion);
            return;
        }
        Map<String, Object> row = latest.get(0);
        if (Objects.equals(row.get("title"), title) && Objects.equals(row.get("content"), content)) return;
        boolean auto = "auto".equals(row.get("kind"));
        boolean active = ((Number) row.get("within_idle")).intValue() == 1;
        boolean inSession = ((Number) row.get("within_session")).intValue() == 1;
        long previousVersion = ((Number) row.get("collab_version")).longValue();
        // The OT version is the history clock: even within an active session, crossing a
        // checkpoint boundary starts a new auto version. Otherwise an active session folds,
        // regardless of which editor produced the snapshot.
        boolean checkpoint = collabVersion / VERSION_CHECKPOINT_STEPS
                > previousVersion / VERSION_CHECKPOINT_STEPS;
        if (auto && active && inSession && !checkpoint) {
            jdbc.update("UPDATE page_versions SET title=?,content=?,editor_id=?,collab_version=?," +
                            "updated_at=CURRENT_TIMESTAMP WHERE id=?",
                    title, content, editorId, collabVersion, row.get("id"));
        } else {
            insertVersion(pageId, title, content, editorId, "auto", "", null, collabVersion);
        }
    }

    private int insertVersion(int pageId, String title, String content, int editorId,
                              String kind, String name, Integer sourceVersionId, long collabVersion) {
        return Db.insert(jdbc,
                "INSERT INTO page_versions(page_id,title,content,editor_id,kind,name,source_version_id,collab_version)" +
                        " VALUES(?,?,?,?,?,?,?,?)",
                pageId, title, content, editorId, kind, name, sourceVersionId, collabVersion);
    }

    private static String limit(String value, int max) {
        return value.length() > max ? value.substring(0, max) : value;
    }
}
