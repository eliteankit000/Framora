use crate::path_guard::sha256_bytes;
use chrono::Utc;
use rusqlite::{params, Connection};
use std::path::Path;

pub struct EmbeddedMigration {
    pub version: i64,
    pub name: &'static str,
    pub sql: &'static str,
}

pub const MIGRATIONS: &[EmbeddedMigration] = &[EmbeddedMigration {
    version: 1,
    name: "001_initial",
    sql: include_str!("../migrations/001_initial.sql"),
}];

pub struct LocalDatabase {
    conn: Connection,
}

impl LocalDatabase {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating SQLite dir: {e}"))?;
        }
        let conn = Connection::open(db_path).map_err(|e| format!("SQLite open failed: {e}"))?;
        Self::configure_and_migrate(conn)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn =
            Connection::open_in_memory().map_err(|e| format!("SQLite memory open failed: {e}"))?;
        Self::configure_and_migrate(conn)
    }

    fn configure_and_migrate(conn: Connection) -> Result<Self, String> {
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(|e| format!("WAL mode failed: {e}"))?;
        conn.pragma_update(None, "foreign_keys", "ON")
            .map_err(|e| format!("foreign_keys failed: {e}"))?;
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(|e| format!("synchronous pragma failed: {e}"))?;
        conn.pragma_update(None, "busy_timeout", 5000_i64)
            .map_err(|e| format!("busy_timeout failed: {e}"))?;

        let db = Self { conn };
        db.apply_migrations()?;
        let qc: String = db
            .conn
            .query_row("PRAGMA quick_check(1);", [], |row| row.get(0))
            .map_err(|e| format!("CORRUPT_DATABASE: integrity check query failed: {e}"))?;
        if !qc.eq_ignore_ascii_case("ok") {
            return Err(format!(
                "CORRUPT_DATABASE: PRAGMA quick_check returned '{qc}'"
            ));
        }
        Ok(db)
    }

    fn apply_migrations(&self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS schema_migrations (
                    version INTEGER PRIMARY KEY,
                    name TEXT NOT NULL,
                    checksum_sha256 TEXT NOT NULL,
                    applied_at TEXT NOT NULL
                );",
            )
            .map_err(|e| format!("Failed creating schema_migrations: {e}"))?;

        for mig in MIGRATIONS {
            let expected = sha256_bytes(mig.sql.as_bytes());
            let existing: Option<String> = self
                .conn
                .query_row(
                    "SELECT checksum_sha256 FROM schema_migrations WHERE version = ?1",
                    params![mig.version],
                    |row| row.get(0),
                )
                .ok();

            if let Some(actual) = existing {
                if actual != expected {
                    return Err(format!(
                        "Migration {} ({}) checksum mismatch — refusing to boot tampered DB",
                        mig.version, mig.name
                    ));
                }
                continue;
            }

            let tx = self
                .conn
                .unchecked_transaction()
                .map_err(|e| format!("Migration tx begin failed: {e}"))?;
            tx.execute_batch(mig.sql)
                .map_err(|e| format!("Migration {} failed: {e}", mig.name))?;
            tx.execute(
                "INSERT INTO schema_migrations (version, name, checksum_sha256, applied_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![mig.version, mig.name, expected, Utc::now().to_rfc3339()],
            )
            .map_err(|e| format!("Recording migration {} failed: {e}", mig.name))?;
            tx.commit()
                .map_err(|e| format!("Migration {} commit failed: {e}", mig.name))?;
        }
        Ok(())
    }

    pub fn conn(&self) -> &Connection {
        &self.conn
    }

    pub fn record_audit(
        &self,
        actor_kind: &str,
        action: &str,
        target: &str,
        detail_json: &str,
    ) -> Result<(), String> {
        if !matches!(actor_kind, "user" | "system" | "worker" | "tool") {
            return Err("Invalid audit actor kind".to_string());
        }
        self.conn
            .execute(
                "INSERT INTO audit_log (id, actor_kind, action, target, detail_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    format!("aud_{}", uuid::Uuid::new_v4().simple()),
                    actor_kind,
                    action,
                    target,
                    detail_json,
                    Utc::now().to_rfc3339()
                ],
            )
            .map_err(|e| format!("Audit insert failed: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_in_memory_and_is_idempotent() {
        let db = LocalDatabase::open_in_memory().unwrap();
        db.apply_migrations().unwrap();
        let count: i64 = db
            .conn()
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
        db.record_audit("user", "project.create", "proj_1", "{}")
            .unwrap();
    }
}
