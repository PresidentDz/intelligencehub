package com.zhixu.kb.admin;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/admin/departments")
public class DepartmentController {
    private final DepartmentService departments;

    public DepartmentController(DepartmentService departments) {
        this.departments = departments;
    }

    @GetMapping
    Map<String, Object> list(@RequestParam(required = false) Boolean active,
                             @RequestParam(defaultValue = "") String q) {
        return Map.of("departments", departments.list(active, q));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    DepartmentService.Department create(@RequestBody Map<String, Object> body) {
        return departments.create(nameValue(body.get("name")));
    }

    @PutMapping("/{id}")
    DepartmentService.Department update(@PathVariable int id, @RequestBody Map<String, Object> body) {
        boolean hasName = body.containsKey("name");
        Boolean active = null;
        if (body.containsKey("active")) {
            Object value = body.get("active");
            if (!(value instanceof Boolean flag)) {
                throw com.zhixu.kb.common.ApiException.badRequest("参数 active 必须是布尔值");
            }
            active = flag;
        }
        String name = hasName ? nameValue(body.get("name")) : null;
        return departments.update(id, name, active, hasName);
    }

    private static String nameValue(Object value) {
        if (value == null) return "";
        if (value instanceof String name) return name;
        throw com.zhixu.kb.common.ApiException.badRequest("参数 name 必须是字符串");
    }
}
