package com.zhixu.kb.admin;

import com.zhixu.kb.common.ApiException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

@Service
public class DepartmentService {
    private final JdbcTemplate jdbc;
    private final TransactionTemplate transactions;

    public DepartmentService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        DataSource dataSource = Objects.requireNonNull(jdbc.getDataSource(), "JdbcTemplate data source");
        DataSourceTransactionManager manager = new DataSourceTransactionManager(dataSource);
        this.transactions = new TransactionTemplate(manager);
    }

    public List<Department> list(Boolean activeFilter, String query) {
        requireReady();
        String normalizedQuery = query == null ? "" : DepartmentRules.normalizeName(query).toLowerCase(Locale.ROOT);
        return jdbc.query(
                "SELECT d.id,d.name,d.active,COUNT(u.id) member_count FROM departments d"
                        + " LEFT JOIN users u ON u.department_id=d.id"
                        + " GROUP BY d.id,d.name,d.active ORDER BY d.id",
                (rs, row) -> new Department(rs.getInt("id"), rs.getString("name"), rs.getBoolean("active"),
                        rs.getInt("member_count")))
                .stream()
                .filter(department -> activeFilter == null || department.active() == activeFilter)
                .filter(department -> normalizedQuery.isEmpty()
                        || department.name().toLowerCase(Locale.ROOT).contains(normalizedQuery))
                .toList();
    }

    public Department create(String rawName) {
        String name = DepartmentRules.validateName(rawName);
        return transactions.execute(status -> {
            requireReady();
            ensureNameAvailable(name, null);
            try {
                jdbc.update("INSERT INTO departments(name,active) VALUES(?,1)", name);
            } catch (DuplicateKeyException ex) {
                throw duplicateName();
            }
            Integer id = jdbc.queryForObject("SELECT LAST_INSERT_ID()", Integer.class);
            return find(Objects.requireNonNull(id));
        });
    }

    public Department update(int id, String rawName, Boolean active, boolean hasName) {
        return transactions.execute(status -> {
            requireReady();
            Department current = lock(id);
            String name = hasName ? DepartmentRules.validateName(rawName) : current.name();
            if (hasName) ensureNameAvailable(name, id);
            if (active != null && !active) {
                int members = memberCount(id);
                if (members > 0) {
                    throw ApiException.conflict("仍有 " + members + " 名成员，请先调整这些成员的部门");
                }
            }
            boolean nextActive = active == null ? current.active() : active;
            try {
                jdbc.update("UPDATE departments SET name=?,active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
                        name, nextActive ? 1 : 0, id);
            } catch (DuplicateKeyException ex) {
                throw duplicateName();
            }
            if (hasName && !name.equals(current.name())) {
                jdbc.update("UPDATE users SET department=? WHERE department_id=?", name, id);
            }
            return find(id);
        });
    }

    /**
     * Locks the department row before a member read/update. Deactivation locks the same row,
     * so assigning the last member and deactivating the department cannot both succeed.
     */
    public Department lockAssignable(int id) {
        List<Department> rows = lockRows(id);
        if (rows.isEmpty() || !rows.get(0).active()) {
            throw ApiException.badRequest(DepartmentRules.INVALID_DEPARTMENT_MESSAGE);
        }
        return rows.get(0);
    }

    public void requireReady() {
        Integer completed = jdbc.queryForObject(
                "SELECT completed FROM department_migration_state WHERE id=1", Integer.class);
        if (completed == null || completed != 1) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "部门数据尚未完成升级，请稍后重试");
        }
    }

    private Department lock(int id) {
        List<Department> rows = lockRows(id);
        if (rows.isEmpty()) throw ApiException.notFound("部门不存在");
        return rows.get(0);
    }

    private List<Department> lockRows(int id) {
        List<LockedDepartment> rows = jdbc.query(
                "SELECT id,name,active FROM departments WHERE id=? FOR UPDATE",
                (rs, row) -> new LockedDepartment(rs.getInt("id"), rs.getString("name"), rs.getBoolean("active")),
                id);
        return rows.stream()
                .map(row -> new Department(row.id(), row.name(), row.active(), memberCount(row.id())))
                .toList();
    }

    private Department find(int id) {
        List<Department> rows = jdbc.query(
                "SELECT d.id,d.name,d.active,COUNT(u.id) member_count FROM departments d"
                        + " LEFT JOIN users u ON u.department_id=d.id WHERE d.id=?"
                        + " GROUP BY d.id,d.name,d.active",
                (rs, row) -> new Department(rs.getInt("id"), rs.getString("name"), rs.getBoolean("active"),
                        rs.getInt("member_count")),
                id);
        if (rows.isEmpty()) throw ApiException.notFound("部门不存在");
        return rows.get(0);
    }

    private int memberCount(int id) {
        // A locking read is a current read, so after waiting for a department row lock this
        // sees a member association committed by the transaction that held that lock first.
        return jdbc.queryForList("SELECT id FROM users WHERE department_id=? FOR UPDATE", Integer.class, id).size();
    }

    private void ensureNameAvailable(String name, Integer exceptId) {
        List<Integer> ids = exceptId == null
                ? jdbc.queryForList("SELECT id FROM departments WHERE name=? LIMIT 1", Integer.class, name)
                : jdbc.queryForList("SELECT id FROM departments WHERE name=? AND id<>? LIMIT 1",
                Integer.class, name, exceptId);
        if (!ids.isEmpty()) throw duplicateName();
    }

    private static ApiException duplicateName() {
        return ApiException.conflict("部门名称已存在");
    }

    public record Department(int id, String name, boolean active, int memberCount) {}
    private record LockedDepartment(int id, String name, boolean active) {}
}
