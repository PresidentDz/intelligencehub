package com.zhixu.kb.page;

import com.zhixu.kb.auth.User;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** P0 page-permission, document-information and personal-privacy API (PRD §7.2). */
@RestController
@RequestMapping("/api")
public class PagePermissionController {
    private final PageService pages;
    private final PagePermissionService permissions;

    public PagePermissionController(PageService pages, PagePermissionService permissions) {
        this.pages = pages;
        this.permissions = permissions;
    }

    @GetMapping("/pages/{key}/access")
    Map<String, Object> access(@PathVariable String key, User user) {
        return permissions.accessInfo(pageId(key), user);
    }

    @GetMapping("/pages/{key}/permission-settings")
    Map<String, Object> permissionSettings(@PathVariable String key, User user) {
        return permissions.permissionSettings(pageId(key), user);
    }

    @PutMapping("/pages/{key}/permission-settings")
    Map<String, Object> updatePermissionSettings(@PathVariable String key,
                                                  @RequestBody Map<String, Object> body, User user) {
        return permissions.updatePermissionSettings(pageId(key), body, user);
    }

    @GetMapping("/pages/{key}/collaborators")
    Map<String, Object> collaborators(@PathVariable String key,
                                      @RequestParam(required = false) String q,
                                      @RequestParam(required = false) String cursor,
                                      @RequestParam(defaultValue = "50") int limit,
                                      User user) {
        return permissions.collaborators(pageId(key), q, cursor, limit, user);
    }

    @PostMapping("/pages/{key}/collaborators")
    Map<String, Object> addCollaborators(@PathVariable String key,
                                         @RequestBody Map<String, Object> body, User user) {
        return permissions.addCollaborators(pageId(key), body, user);
    }

    @PutMapping("/pages/{key}/collaborators/{userId}")
    Map<String, Object> updateCollaborator(@PathVariable String key, @PathVariable int userId,
                                           @RequestBody Map<String, Object> body, User user) {
        return permissions.updateCollaborator(pageId(key), userId, body, user);
    }

    @DeleteMapping("/pages/{key}/collaborators/{userId}")
    Map<String, Object> removeCollaborator(@PathVariable String key, @PathVariable int userId, User user) {
        return permissions.removeCollaborator(pageId(key), userId, user);
    }

    @GetMapping("/pages/{key}/collaborator-candidates")
    Map<String, Object> collaboratorCandidates(@PathVariable String key,
                                               @RequestParam(required = false) String q,
                                               @RequestParam(defaultValue = "20") int limit,
                                               User user) {
        return permissions.collaboratorCandidates(pageId(key), q, limit, user);
    }

    @PostMapping("/pages/{key}/transfer-owner")
    Map<String, Object> transferOwner(@PathVariable String key,
                                      @RequestBody Map<String, Object> body, User user) {
        return permissions.transferOwner(pageId(key), body, user);
    }

    @PostMapping("/pages/{key}/copy")
    Map<String, Object> copy(@PathVariable String key, User user) {
        return permissions.copy(pageId(key), user);
    }

    @PostMapping("/pages/{key}/print")
    Map<String, Object> print(@PathVariable String key, User user) {
        return permissions.print(pageId(key), user);
    }

    @GetMapping("/pages/{key}/info")
    Map<String, Object> info(@PathVariable String key, User user) {
        return permissions.info(pageId(key), user);
    }

    @GetMapping("/pages/{key}/visits")
    Map<String, Object> visits(@PathVariable String key,
                               @RequestParam(required = false) String cursor,
                               @RequestParam(defaultValue = "50") int limit,
                               User user) {
        return permissions.visits(pageId(key), cursor, limit, user);
    }

    @GetMapping("/pages/{key}/operations")
    Map<String, Object> operations(@PathVariable String key,
                                   @RequestParam(defaultValue = "all") String category,
                                   @RequestParam(required = false) String cursor,
                                   @RequestParam(defaultValue = "50") int limit,
                                   User user) {
        return permissions.operations(pageId(key), category, cursor, limit, user);
    }

    @GetMapping("/me/document-privacy")
    Map<String, Object> documentPrivacy(User user) {
        return permissions.documentPrivacy(user);
    }

    @PutMapping("/me/document-privacy")
    Map<String, Object> updateDocumentPrivacy(@RequestBody Map<String, Object> body, User user) {
        return permissions.updateDocumentPrivacy(body, user);
    }

    private int pageId(String key) {
        return pages.refByKey(key).id();
    }
}
