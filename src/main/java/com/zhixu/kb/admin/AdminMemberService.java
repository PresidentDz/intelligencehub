package com.zhixu.kb.admin;

import com.zhixu.kb.auth.AuthService;
import com.zhixu.kb.auth.User;
import com.zhixu.kb.common.ApiException;
import com.zhixu.kb.common.Input;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

@Service
public class AdminMemberService {
    private static final Pattern USERNAME = Pattern.compile("[a-zA-Z0-9_.-]{2,40}");
    private static final Set<String> ROLES = Set.of("admin", "member");

    private final JdbcTemplate jdbc;
    private final AuthService auth;
    private final DepartmentService departments;
    private final TransactionTemplate transactions;

    public AdminMemberService(JdbcTemplate jdbc, AuthService auth, DepartmentService departments) {
        this.jdbc = jdbc;
        this.auth = auth;
        this.departments = departments;
        DataSource dataSource = Objects.requireNonNull(jdbc.getDataSource(), "JdbcTemplate data source");
        this.transactions = new TransactionTemplate(new DataSourceTransactionManager(dataSource));
    }

    public List<AdminUser> listUsers() {
        departments.requireReady();
        return jdbc.query(
                "SELECT u.id,u.username,u.name,u.role,"
                        + "COALESCE(d.name,u.department,'') department,"
                        + "u.department_id departmentId,u.active"
                        + " FROM users u LEFT JOIN departments d ON d.id=u.department_id ORDER BY u.id",
                (rs, row) -> new AdminUser(rs.getInt("id"), rs.getString("username"), rs.getString("name"),
                        rs.getString("role"), rs.getString("department"), rs.getObject("departmentId", Integer.class),
                        rs.getBoolean("active")));
    }

    public int create(Map<String, Object> body) {
        String username = Input.text(body, "username", 40).trim();
        String name = Input.text(body, "name", 120).trim();
        String password = Input.text(body, "password", 1000);
        String role = Input.oneOf(body, "role", "member", ROLES);
        Integer departmentId = DepartmentRules.memberDepartmentId(body);
        if (!USERNAME.matcher(username).matches()) {
            throw ApiException.badRequest("账号只能包含字母、数字和 _ . -，长度 2-40");
        }
        if (name.isEmpty()) throw ApiException.badRequest("姓名不能为空");
        if (password.length() < 8) throw ApiException.badRequest("密码至少 8 位");

        Integer created = transactions.execute(status -> {
            departments.requireReady();
            DepartmentService.Department department = departmentId == null
                    ? null : departments.lockAssignable(departmentId);
            return auth.createUser(username, name, password, role,
                    department == null ? "" : department.name(), departmentId);
        });
        return Objects.requireNonNull(created);
    }

    public void update(int id, Map<String, Object> body, User current) {
        String role = Input.oneOf(body, "role", "member", ROLES);
        boolean active = !Boolean.FALSE.equals(body.get("active"));
        String name = Input.required(body, "name", 120, "姓名不能为空");
        String password = Input.text(body, "password", 1000);
        Integer departmentId = DepartmentRules.memberDepartmentId(body);
        if (id == current.id() && (!role.equals("admin") || !active)) {
            throw ApiException.badRequest("不能停用或降级自己的管理员账号");
        }
        if (!password.isEmpty() && password.length() < 8) {
            throw ApiException.badRequest("密码至少 8 位");
        }

        transactions.executeWithoutResult(status -> {
            departments.requireReady();
            DepartmentService.Department department = departmentId == null
                    ? null : departments.lockAssignable(departmentId);
            List<Integer> existing = jdbc.queryForList("SELECT id FROM users WHERE id=? FOR UPDATE", Integer.class, id);
            if (existing.isEmpty()) throw ApiException.notFound("用户不存在");
            jdbc.update("UPDATE users SET name=?,role=?,department=?,department_id=?,active=? WHERE id=?",
                    name, role, department == null ? "" : department.name(), departmentId, active ? 1 : 0, id);
            if (!active) jdbc.update("DELETE FROM sessions WHERE user_id=?", id);
            if (!password.isEmpty()) auth.setPassword(id, password);
        });
    }

    public record AdminUser(int id, String username, String name, String role, String department,
                            Integer departmentId, boolean active) {}
}
