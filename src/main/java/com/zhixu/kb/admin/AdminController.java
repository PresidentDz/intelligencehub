package com.zhixu.kb.admin;

import com.zhixu.kb.auth.User;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

/** System user management. AuthInterceptor already restricts /api/admin to system admins. */
@RestController
@RequestMapping("/api/admin")
public class AdminController {
    private final AdminMemberService members;

    public AdminController(AdminMemberService members) {
        this.members = members;
    }

    @GetMapping("/users")
    Map<String, Object> users() {
        return Map.of("users", members.listUsers());
    }

    @PostMapping("/users")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> create(@RequestBody Map<String, Object> body) {
        return Map.of("id", members.create(body));
    }

    @PutMapping("/users/{id}")
    Map<String, Object> update(@PathVariable int id, @RequestBody Map<String, Object> body, User current) {
        members.update(id, body, current);
        return Map.of("ok", true);
    }
}
