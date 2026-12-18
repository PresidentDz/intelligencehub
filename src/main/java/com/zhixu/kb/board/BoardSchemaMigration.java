package com.zhixu.kb.board;

import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Creates the three board tables on databases that predate the feature.
 *
 * <p>{@code schema.sql} already creates them on a fresh install; this runner adds them to an
 * existing installation, following the idempotent information_schema check used by
 * {@code TrashSchemaMigration}.
 */
@Component
public class BoardSchemaMigration implements ApplicationRunner {
    private final JdbcTemplate jdbc;

    public BoardSchemaMigration(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (missing("boards")) createBoards();
        if (missing("board_nodes")) createNodes();
        if (missing("board_snapshots")) createSnapshots();
        // An installation that already has the board tables still needs the marker that tells
        // a board trashed with its page apart from a board deleted on its own.
        if (!missing("boards") && !hasColumn("boards", "deleted_with_page")) {
            jdbc.execute("ALTER TABLE boards ADD COLUMN deleted_with_page TINYINT NOT NULL DEFAULT 0");
        }
        // A delete made for an undo keeps its rows until the user redoes something else, makes
        // another change or reloads (AC-23: a redo restores the same row): they wait under a nonce.
        if (!missing("board_nodes") && !hasColumn("board_nodes", "recover_nonce")) {
            jdbc.execute("ALTER TABLE board_nodes ADD COLUMN recover_nonce VARCHAR(32) NULL");
        }
    }

    private boolean missing(String table) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?",
                Integer.class, table);
        return count == null || count == 0;
    }

    private boolean hasColumn(String table, String column) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()"
                        + " AND TABLE_NAME=? AND COLUMN_NAME=?",
                Integer.class, table, column);
        return count != null && count > 0;
    }

    private void createBoards() {
        jdbc.execute("CREATE TABLE IF NOT EXISTS boards("
                + "id INT AUTO_INCREMENT PRIMARY KEY,"
                + "page_id INT NOT NULL,"
                + "title VARCHAR(120) NOT NULL DEFAULT '',"
                + "theme VARCHAR(16) NOT NULL DEFAULT 'default',"
                + "op_seq BIGINT NOT NULL DEFAULT 0,"
                + "created_by INT NOT NULL,"
                + "updated_by INT NOT NULL,"
                + "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                + "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                + "deleted_at DATETIME NULL,"
                + "deleted_with_page TINYINT NOT NULL DEFAULT 0,"
                + "KEY boards_page (page_id, deleted_at),"
                + "CONSTRAINT boards_page FOREIGN KEY (page_id) REFERENCES pages(id) ON DELETE CASCADE,"
                + "CONSTRAINT boards_creator FOREIGN KEY (created_by) REFERENCES users(id),"
                + "CONSTRAINT boards_updater FOREIGN KEY (updated_by) REFERENCES users(id)"
                + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    }

    private void createNodes() {
        jdbc.execute("CREATE TABLE IF NOT EXISTS board_nodes("
                + "id INT AUTO_INCREMENT PRIMARY KEY,"
                + "board_id INT NOT NULL,"
                + "parent_id INT NULL,"
                + "type VARCHAR(16) NOT NULL,"
                + "subtype VARCHAR(32) NOT NULL DEFAULT '',"
                + "x DOUBLE NOT NULL DEFAULT 0,"
                + "y DOUBLE NOT NULL DEFAULT 0,"
                + "width DOUBLE NOT NULL DEFAULT 0,"
                + "height DOUBLE NOT NULL DEFAULT 0,"
                + "rotation DOUBLE NOT NULL DEFAULT 0,"
                + "z_index INT NOT NULL DEFAULT 0,"
                + "text MEDIUMTEXT NOT NULL,"
                + "style JSON NOT NULL,"
                + "data JSON NOT NULL,"
                + "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                + "KEY board_nodes_board (board_id, z_index),"
                + "KEY board_nodes_parent (parent_id),"
                + "CONSTRAINT board_nodes_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,"
                + "CONSTRAINT board_nodes_parent FOREIGN KEY (parent_id) REFERENCES board_nodes(id)"
                + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    }

    private void createSnapshots() {
        jdbc.execute("CREATE TABLE IF NOT EXISTS board_snapshots("
                + "id INT AUTO_INCREMENT PRIMARY KEY,"
                + "board_id INT NOT NULL,"
                + "page_version_id INT NULL,"
                + "data MEDIUMTEXT NOT NULL,"
                + "created_by INT NOT NULL,"
                + "created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
                + "KEY board_snapshots_board (board_id, id),"
                + "CONSTRAINT board_snapshots_board FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,"
                + "CONSTRAINT board_snapshots_version FOREIGN KEY (page_version_id) REFERENCES page_versions(id) ON DELETE SET NULL,"
                + "CONSTRAINT board_snapshots_creator FOREIGN KEY (created_by) REFERENCES users(id)"
                + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    }
}
