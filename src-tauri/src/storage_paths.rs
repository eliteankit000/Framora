use chrono::Utc;
use directories::{BaseDirs, ProjectDirs};
use framora_core::db::LocalDatabase;
use framora_core::path_guard::write_atomic;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use uuid::Uuid;

pub const APP_IDENTIFIER_DIR: &str = "app.framora.desktop";
const MIGRATION_MARKER_FILE: &str = ".migration-complete.json";

#[derive(Debug, Clone)]
pub struct RuntimePaths {
    pub local_app_data_root: PathBuf,
    pub app_root: PathBuf,
    pub data_dir: PathBuf,
    pub projects_dir: PathBuf,
    pub log_dir: PathBuf,
    pub settings_path: PathBuf,
    pub db_path: PathBuf,
    pub tools_dir: PathBuf,
    pub skills_dir: PathBuf,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MigrationStatus {
    NotNeeded,
    Migrated,
    AlreadyMigrated,
    SkippedConflict,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationOutcome {
    pub status: MigrationStatus,
    pub legacy_dir_detected: Option<PathBuf>,
    pub backup_dir: Option<PathBuf>,
    pub copied_files: u64,
    pub migrated_projects: usize,
    pub migrated_tools: usize,
    pub integrity_ok: bool,
    pub cleaned_interrupted_staging: u64,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MigrationReceipt {
    schema_version: u32,
    migrated_at: String,
    from_dir: String,
    to_dir: String,
    backup_dir: Option<String>,
    migrated_projects: usize,
    migrated_tools: usize,
    integrity_ok: bool,
}

impl RuntimePaths {
    pub fn resolve_system() -> Self {
        let local_root = BaseDirs::new()
            .map(|b| b.data_local_dir().to_path_buf())
            .or_else(|| {
                std::env::var_os("LOCALAPPDATA")
                    .filter(|v| !v.is_empty())
                    .map(PathBuf::from)
            })
            .expect("Could not resolve OS local application data directory");
        Self::from_local_app_data_root(&local_root)
    }

    pub fn from_local_app_data_root(local_app_data_root: &Path) -> Self {
        let clean_root = strip_win_verbatim(local_app_data_root);
        let app_root = clean_root.join(APP_IDENTIFIER_DIR);
        let data_dir = app_root.join("data");
        Self {
            local_app_data_root: clean_root,
            app_root,
            projects_dir: data_dir.join("projects"),
            log_dir: data_dir.join("logs"),
            settings_path: data_dir.join("settings.json"),
            db_path: data_dir.join("framora_local.sqlite"),
            tools_dir: std::env::var_os("FRAMORA_TOOLS_DIR")
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| data_dir.join("tools")),
            skills_dir: data_dir.join("skills"),
            data_dir,
        }
    }
}

fn strip_win_verbatim(p: &Path) -> PathBuf {
    let raw = p.to_string_lossy();
    PathBuf::from(raw.strip_prefix(r"\\?\").unwrap_or(&raw))
}

fn is_reparse_or_symlink(path: &Path) -> std::io::Result<bool> {
    let meta = std::fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() {
        return Ok(true);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return Ok(true);
        }
    }
    Ok(false)
}

fn paths_equal_platform(a: &Path, b: &Path) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().to_ascii_lowercase() == b.to_string_lossy().to_ascii_lowercase()
    } else {
        a == b
    }
}

fn find_legacy_data_candidates(local_app_data_root: &Path) -> Vec<PathBuf> {
    let mut cands: Vec<PathBuf> = Vec::new();
    // Exact historical layout produced by NSIS %LOCALAPPDATA%\FRAMORA + directories::ProjectDirs("app", "framora", "FRAMORA")
    let candidates = [
        local_app_data_root
            .join("FRAMORA")
            .join("FRAMORA")
            .join("data"),
        local_app_data_root
            .join("framora")
            .join("FRAMORA")
            .join("data"),
        ProjectDirs::from("app", "framora", "FRAMORA")
            .map(|d| d.data_local_dir().to_path_buf())
            .unwrap_or_else(|| {
                local_app_data_root
                    .join("framora")
                    .join("FRAMORA")
                    .join("data")
            }),
    ];
    for cand in candidates {
        let clean = strip_win_verbatim(&cand);
        if !cands
            .iter()
            .any(|existing: &PathBuf| paths_equal_platform(existing.as_path(), &clean))
        {
            cands.push(clean);
        }
    }
    cands
}

fn has_legacy_user_data(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    dir.join("framora_local.sqlite").is_file()
        || dir.join("settings.json").is_file()
        || dir.join("projects").is_dir()
        || dir.join("tools").is_dir()
        || dir.join("skills").is_dir()
}

fn has_target_user_data(data_dir: &Path) -> bool {
    if !data_dir.is_dir() {
        return false;
    }
    data_dir.join(MIGRATION_MARKER_FILE).is_file()
        || data_dir.join("framora_local.sqlite").is_file()
        || data_dir.join("settings.json").is_file()
        || data_dir
            .join("projects")
            .read_dir()
            .map(|mut rd| rd.next().is_some())
            .unwrap_or(false)
}

fn copy_tree_safe_no_symlinks(
    src: &Path,
    dst: &Path,
    copied_files: &mut u64,
) -> Result<(), String> {
    if is_reparse_or_symlink(src).map_err(|e| format!("Failed inspecting {src:?}: {e}"))? {
        return Err(format!(
            "UNSAFE_MIGRATION_SYMLINK: Refusing to follow reparse point or symlink during migration: {}",
            src.display()
        ));
    }
    std::fs::create_dir_all(dst)
        .map_err(|e| format!("Failed creating staging dir {dst:?}: {e}"))?;
    let rd =
        std::fs::read_dir(src).map_err(|e| format!("Failed reading legacy dir {src:?}: {e}"))?;
    for entry in rd {
        let entry = entry.map_err(|e| format!("Directory entry error in {src:?}: {e}"))?;
        let src_path = entry.path();
        if is_reparse_or_symlink(&src_path)
            .map_err(|e| format!("Failed inspecting {src_path:?}: {e}"))?
        {
            return Err(format!(
                "UNSAFE_MIGRATION_SYMLINK: Refusing symlink/junction inside legacy data root: {}",
                src_path.display()
            ));
        }
        let name = entry.file_name();
        let dst_path = dst.join(&name);
        if src_path.is_dir() {
            copy_tree_safe_no_symlinks(&src_path, &dst_path, copied_files)?;
        } else if src_path.is_file() {
            std::fs::copy(&src_path, &dst_path).map_err(|e| {
                format!(
                    "Failed copying {} -> {}: {e}",
                    src_path.display(),
                    dst_path.display()
                )
            })?;
            *copied_files += 1;
        }
    }
    Ok(())
}

fn replace_prefix_path(raw: &str, old_prefixes: &[&Path], new_prefix: &Path) -> Option<String> {
    let raw_trimmed = raw.trim();
    let new_base = new_prefix.to_string_lossy();
    let new_clean = new_base.trim_end_matches(['\\', '/']);
    for prefix in old_prefixes {
        let p_str = prefix.to_string_lossy();
        let p_clean = p_str.trim_end_matches(['\\', '/']);
        if p_clean.is_empty() {
            continue;
        }
        let matches = if cfg!(windows) {
            raw_trimmed
                .to_ascii_lowercase()
                .starts_with(&p_clean.to_ascii_lowercase())
        } else {
            raw_trimmed.starts_with(p_clean)
        };
        if matches {
            let tail = &raw_trimmed[p_clean.len()..];
            if tail.is_empty() || tail.starts_with('\\') || tail.starts_with('/') {
                return Some(format!("{new_clean}{tail}"));
            }
        }
    }
    None
}

fn rewrite_migrated_sqlite_and_manifests(
    staging_dir: &Path,
    target_data_dir: &Path,
    old_prefixes: &[&Path],
) -> Result<(usize, usize, bool), String> {
    let mut updated_projects = 0usize;
    let mut updated_tools = 0usize;
    let integrity_ok = true;

    // Rewrite `.framora-tool-manifest.json` `installLogPath` values inside staging tools tree
    let tools_installed = staging_dir.join("tools").join("installed");
    if tools_installed.is_dir() {
        if let Ok(tool_dirs) = std::fs::read_dir(&tools_installed) {
            for t_entry in tool_dirs.flatten() {
                if !t_entry.path().is_dir() {
                    continue;
                }
                if let Ok(ver_dirs) = std::fs::read_dir(t_entry.path()) {
                    for v_entry in ver_dirs.flatten() {
                        let manifest_path = v_entry.path().join(".framora-tool-manifest.json");
                        if !manifest_path.is_file() {
                            continue;
                        }
                        if let Ok(raw) = std::fs::read_to_string(&manifest_path) {
                            if let Ok(mut json_val) =
                                serde_json::from_str::<serde_json::Value>(&raw)
                            {
                                if let Some(old_log) =
                                    json_val.get("installLogPath").and_then(|v| v.as_str())
                                {
                                    if let Some(next_log) =
                                        replace_prefix_path(old_log, old_prefixes, target_data_dir)
                                    {
                                        json_val["installLogPath"] =
                                            serde_json::Value::String(next_log);
                                        if let Ok(encoded) = serde_json::to_vec_pretty(&json_val) {
                                            let _ = write_atomic(&manifest_path, &encoded);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let db_path = staging_dir.join("framora_local.sqlite");
    if !db_path.is_file() {
        return Ok((0, 0, true));
    }

    let db = LocalDatabase::open(&db_path)?;
    let qc: String = db
        .conn()
        .query_row("PRAGMA quick_check(1)", [], |r| r.get(0))
        .map_err(|e| format!("Migrated SQLite integrity check failed: {e}"))?;
    if !qc.eq_ignore_ascii_case("ok") {
        return Err(format!(
            "Migrated SQLite failed integrity verification: {qc}"
        ));
    }

    let mut project_updates: Vec<(String, String)> = Vec::new();
    {
        let mut stmt = db
            .conn()
            .prepare("SELECT id, root_path FROM projects_index")
            .map_err(|e| format!("Failed reading migrated projects_index: {e}"))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
            .map_err(|e| format!("Failed mapping migrated projects_index: {e}"))?;
        for row in rows {
            let (id, root_path) = row.map_err(|e| e.to_string())?;
            if let Some(next_path) = replace_prefix_path(&root_path, old_prefixes, target_data_dir)
            {
                project_updates.push((id, next_path));
            }
        }
    }

    let mut tool_updates: Vec<(String, String, String)> = Vec::new();
    {
        let mut stmt = db
            .conn()
            .prepare("SELECT tool_id, version, install_dir FROM tools_registry")
            .map_err(|e| format!("Failed reading migrated tools_registry: {e}"))?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .map_err(|e| format!("Failed mapping migrated tools_registry: {e}"))?;
        for row in rows {
            let (tid, ver, inst_dir) = row.map_err(|e| e.to_string())?;
            if let Some(next_dir) = replace_prefix_path(&inst_dir, old_prefixes, target_data_dir) {
                tool_updates.push((tid, ver, next_dir));
            }
        }
    }

    {
        let tx = db
            .conn()
            .unchecked_transaction()
            .map_err(|e| format!("Migration DB tx begin failed: {e}"))?;
        for (id, next_path) in &project_updates {
            tx.execute(
                "UPDATE projects_index SET root_path = ?1 WHERE id = ?2",
                params![next_path, id],
            )
            .map_err(|e| format!("Failed updating project path for {id}: {e}"))?;
            updated_projects += 1;
        }
        for (tid, ver, next_dir) in &tool_updates {
            tx.execute(
                "UPDATE tools_registry SET install_dir = ?1 WHERE tool_id = ?2 AND version = ?3",
                params![next_dir, tid, ver],
            )
            .map_err(|e| format!("Failed updating tool path for {tid}@{ver}: {e}"))?;
            updated_tools += 1;
        }
        tx.commit()
            .map_err(|e| format!("Migration DB tx commit failed: {e}"))?;
    }

    let _ = db.record_audit(
        "system",
        "storage.migrate_data_root",
        APP_IDENTIFIER_DIR,
        &serde_json::json!({
            "migratedProjects": updated_projects,
            "migratedTools": updated_tools,
            "integrityOk": integrity_ok,
        })
        .to_string(),
    );

    // Merge WAL frames into primary database file and drop connection cleanly before folder rename.
    let _ = db.conn().execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    drop(db);

    Ok((updated_projects, updated_tools, integrity_ok))
}

fn cleanup_empty_legacy_parents(legacy_data_dir: &Path, local_app_data_root: &Path) {
    // Only prune empty wrapper directory `%LOCALAPPDATA%\FRAMORA\FRAMORA` (never delete populated install dir).
    if let Some(parent) = legacy_data_dir.parent() {
        if !paths_equal_platform(parent, local_app_data_root)
            && parent
                .read_dir()
                .map(|mut rd| rd.next().is_none())
                .unwrap_or(false)
        {
            let _ = std::fs::remove_dir(parent);
        }
    }
}

/// Safely migrates legacy `%LOCALAPPDATA%\FRAMORA\FRAMORA\data` user data into
/// `%LOCALAPPDATA%\app.framora.desktop\data` with interrupted-migration recovery,
/// SQLite integrity + path-prefix rewriting, atomic commit, and recoverable backup.
pub fn migrate_legacy_data_if_needed(paths: &RuntimePaths) -> Result<MigrationOutcome, String> {
    if is_reparse_or_symlink(&paths.app_root).unwrap_or(false) {
        return Err(format!(
            "UNSAFE_APP_ROOT: Application data root cannot be a symlink or junction: {}",
            paths.app_root.display()
        ));
    }
    std::fs::create_dir_all(&paths.app_root)
        .map_err(|e| format!("Failed creating application data root: {e}"))?;

    // Clean up any leftover partial `.migrating.*` directories from a crashed attempt.
    let mut cleaned_interrupted = 0u64;
    if let Ok(entries) = std::fs::read_dir(&paths.app_root) {
        for entry in entries.flatten() {
            let p = entry.path();
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.starts_with("data.migrating") {
                    if is_reparse_or_symlink(&p).unwrap_or(false) {
                        return Err(format!(
                            "UNSAFE_STAGING_SYMLINK: Refusing reparse point {}",
                            p.display()
                        ));
                    }
                    if p.is_dir() && std::fs::remove_dir_all(&p).is_ok() {
                        cleaned_interrupted += 1;
                    }
                }
            }
        }
    }

    let legacy_candidates = find_legacy_data_candidates(&paths.local_app_data_root);
    let active_legacy = legacy_candidates
        .iter()
        .find(|cand| has_legacy_user_data(cand))
        .cloned();

    if paths.data_dir.join(MIGRATION_MARKER_FILE).is_file() {
        return Ok(MigrationOutcome {
            status: MigrationStatus::AlreadyMigrated,
            legacy_dir_detected: active_legacy,
            backup_dir: None,
            copied_files: 0,
            migrated_projects: 0,
            migrated_tools: 0,
            integrity_ok: true,
            cleaned_interrupted_staging: cleaned_interrupted,
            note: "Target data directory already finalized; skipping migration cleanly."
                .to_string(),
        });
    }

    let Some(legacy_dir) = active_legacy else {
        return Ok(MigrationOutcome {
            status: MigrationStatus::NotNeeded,
            legacy_dir_detected: None,
            backup_dir: None,
            copied_files: 0,
            migrated_projects: 0,
            migrated_tools: 0,
            integrity_ok: true,
            cleaned_interrupted_staging: cleaned_interrupted,
            note: "No legacy runtime data directory detected.".to_string(),
        });
    };

    if has_target_user_data(&paths.data_dir) {
        return Ok(MigrationOutcome {
            status: MigrationStatus::SkippedConflict,
            legacy_dir_detected: Some(legacy_dir),
            backup_dir: None,
            copied_files: 0,
            migrated_projects: 0,
            migrated_tools: 0,
            integrity_ok: true,
            cleaned_interrupted_staging: cleaned_interrupted,
            note: "Target data directory already contains user data; legacy folder preserved untouched without overwriting.".to_string(),
        });
    }

    let staging_dir = paths
        .app_root
        .join(format!("data.migrating.{}", Uuid::new_v4().simple()));
    let mut copied_files = 0u64;
    if let Err(err) = copy_tree_safe_no_symlinks(&legacy_dir, &staging_dir, &mut copied_files) {
        let _ = std::fs::remove_dir_all(&staging_dir);
        return Err(err);
    }

    let old_prefix_refs: Vec<&Path> = legacy_candidates.iter().map(|p| p.as_path()).collect();
    let (migrated_projects, migrated_tools, integrity_ok) =
        match rewrite_migrated_sqlite_and_manifests(&staging_dir, &paths.data_dir, &old_prefix_refs)
        {
            Ok(counts) => counts,
            Err(err) => {
                let _ = std::fs::remove_dir_all(&staging_dir);
                return Err(err);
            }
        };

    // If `target_data_dir` exists only as an empty directory, remove it cleanly before atomic rename.
    if paths.data_dir.is_dir() {
        if paths
            .data_dir
            .read_dir()
            .map(|mut rd| rd.next().is_none())
            .unwrap_or(false)
        {
            let _ = std::fs::remove_dir(&paths.data_dir);
        } else {
            let _ = std::fs::remove_dir_all(&staging_dir);
            return Err("Target data directory became non-empty during migration".to_string());
        }
    }

    if let Err(err) = std::fs::rename(&staging_dir, &paths.data_dir) {
        let _ = std::fs::remove_dir_all(&staging_dir);
        return Err(format!("Failed finalizing migrated data directory: {err}"));
    }

    // Preserve legacy directory as a recoverable backup moved outside `%LOCALAPPDATA%\FRAMORA\`
    // so uninstalling the app binaries never interacts with legacy user files.
    let backup_candidate = paths.app_root.join(format!(
        "legacy-backup-FRAMORA-data-{}",
        Utc::now().format("%Y%m%dT%H%M%SZ")
    ));
    let backup_dir = match std::fs::rename(&legacy_dir, &backup_candidate) {
        Ok(()) => {
            cleanup_empty_legacy_parents(&legacy_dir, &paths.local_app_data_root);
            Some(backup_candidate)
        }
        Err(_) => Some(legacy_dir.clone()),
    };

    let receipt = MigrationReceipt {
        schema_version: 1,
        migrated_at: Utc::now().to_rfc3339(),
        from_dir: legacy_dir.to_string_lossy().to_string(),
        to_dir: paths.data_dir.to_string_lossy().to_string(),
        backup_dir: backup_dir.as_ref().map(|p| p.to_string_lossy().to_string()),
        migrated_projects,
        migrated_tools,
        integrity_ok,
    };
    let receipt_bytes = serde_json::to_vec_pretty(&receipt)
        .map_err(|e| format!("Failed serializing migration receipt: {e}"))?;
    write_atomic(&paths.data_dir.join(MIGRATION_MARKER_FILE), &receipt_bytes)?;

    Ok(MigrationOutcome {
        status: MigrationStatus::Migrated,
        legacy_dir_detected: Some(legacy_dir),
        backup_dir,
        copied_files,
        migrated_projects,
        migrated_tools,
        integrity_ok,
        cleaned_interrupted_staging: cleaned_interrupted,
        note: "Migrated legacy FRAMORA user data into app.framora.desktop/data with recoverable backup."
            .to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use framora_core::project::create_project;

    #[test]
    fn resolves_canonical_paths_outside_nsis_install_dir() {
        let local_root = PathBuf::from(if cfg!(windows) {
            r"C:\Users\Tester\AppData\Local"
        } else {
            "/tmp/local_app_data"
        });
        let paths = RuntimePaths::from_local_app_data_root(&local_root);
        let nsis_install_dir = local_root.join("FRAMORA");
        assert_eq!(paths.app_root, local_root.join("app.framora.desktop"));
        assert_eq!(
            paths.data_dir,
            local_root.join("app.framora.desktop").join("data")
        );
        assert_eq!(paths.db_path, paths.data_dir.join("framora_local.sqlite"));
        assert_eq!(paths.settings_path, paths.data_dir.join("settings.json"));
        assert_eq!(paths.projects_dir, paths.data_dir.join("projects"));
        assert_eq!(paths.log_dir, paths.data_dir.join("logs"));
        assert!(!paths.data_dir.starts_with(&nsis_install_dir));
    }

    #[test]
    fn migrates_legacy_data_safely_preserves_backup_and_is_idempotent() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let local_root = tmp.path().join("LocalAppData");
        let legacy_data = local_root.join("FRAMORA").join("FRAMORA").join("data");
        let legacy_projects = legacy_data.join("projects");
        std::fs::create_dir_all(legacy_data.join("logs")).unwrap();
        std::fs::create_dir_all(&legacy_projects).unwrap();

        // Populate legacy settings, logs, project, and SQLite index pointing at legacy root
        std::fs::write(
            legacy_data.join("settings.json"),
            r#"{"schemaVersion":1,"advancedToolsEnabled":true,"telemetryOptIn":false,"crashReportsOptIn":false,"byokEnabled":false,"autoCheckUpdates":false,"updateChannel":"stable"}"#,
        )
        .unwrap();
        std::fs::write(legacy_data.join("logs").join("old.log"), "legacy-log-ok").unwrap();

        let (proj_root, manifest) = create_project(
            &legacy_projects,
            "Migrated Project",
            "9:16",
            540,
            960,
            30,
            1,
        )
        .unwrap();
        {
            let db = LocalDatabase::open(&legacy_data.join("framora_local.sqlite")).unwrap();
            db.conn()
                .execute(
                    "INSERT INTO projects_index (id, title, root_path, schema_version, aspect_ratio, fps_num, fps_den, width, height, active_revision_id, last_opened_at, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                    params![
                        manifest.id,
                        manifest.title,
                        proj_root.to_string_lossy().to_string(),
                        manifest.schema_version,
                        manifest.aspect_ratio,
                        manifest.fps_num,
                        manifest.fps_den,
                        manifest.width,
                        manifest.height,
                        manifest.active_revision_id,
                        manifest.updated_at,
                        manifest.created_at,
                        manifest.updated_at,
                    ],
                )
                .unwrap();
        }

        // Simulate interrupted earlier staging directory AND unrelated installer binary inside `%LOCALAPPDATA%\FRAMORA\`
        let paths = RuntimePaths::from_local_app_data_root(&local_root);
        let interrupted_staging = paths.app_root.join("data.migrating.crashed");
        std::fs::create_dir_all(&interrupted_staging).unwrap();
        std::fs::write(interrupted_staging.join("partial.tmp"), b"corrupt").unwrap();
        std::fs::write(
            local_root.join("FRAMORA").join("framora-desktop.exe"),
            b"bin",
        )
        .unwrap();

        let res1 = migrate_legacy_data_if_needed(&paths).expect("first migration");
        assert_eq!(res1.status, MigrationStatus::Migrated);
        assert_eq!(res1.migrated_projects, 1);
        assert!(res1.integrity_ok);
        assert_eq!(res1.cleaned_interrupted_staging, 1);
        assert!(!interrupted_staging.exists());
        assert!(local_root
            .join("FRAMORA")
            .join("framora-desktop.exe")
            .is_file());
        assert!(paths.db_path.is_file());
        assert!(paths.settings_path.is_file());
        assert!(paths.log_dir.join("old.log").is_file());

        let backup = res1.backup_dir.expect("recoverable backup created");
        assert!(backup.join("framora_local.sqlite").is_file());
        assert!(!legacy_data.exists());

        // Verify SQLite projects_index root_path now points inside target `app.framora.desktop/data/projects/...`
        let db2 = LocalDatabase::open(&paths.db_path).unwrap();
        let migrated_root: String = db2
            .conn()
            .query_row(
                "SELECT root_path FROM projects_index WHERE id = ?1",
                params![manifest.id],
                |r| r.get(0),
            )
            .unwrap();
        let migrated_root_pb = PathBuf::from(&migrated_root);
        assert!(migrated_root_pb.starts_with(&paths.projects_dir));
        assert!(migrated_root_pb.join("project.json").is_file());
        drop(db2);

        // Idempotency check on second launch
        let res2 = migrate_legacy_data_if_needed(&paths).expect("second migration idempotent");
        assert_eq!(res2.status, MigrationStatus::AlreadyMigrated);
        assert_eq!(res2.copied_files, 0);
    }

    #[test]
    fn skips_overwrite_when_target_already_has_user_data() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let local_root = tmp.path().join("LocalAppData");
        let legacy_data = local_root.join("FRAMORA").join("FRAMORA").join("data");
        std::fs::create_dir_all(&legacy_data).unwrap();
        std::fs::write(legacy_data.join("settings.json"), r#"{"old":true}"#).unwrap();

        let paths = RuntimePaths::from_local_app_data_root(&local_root);
        std::fs::create_dir_all(&paths.data_dir).unwrap();
        std::fs::write(paths.settings_path.clone(), r#"{"schemaVersion":1}"#).unwrap();

        let outcome = migrate_legacy_data_if_needed(&paths).expect("conflict check");
        assert_eq!(outcome.status, MigrationStatus::SkippedConflict);
        let kept = std::fs::read_to_string(&paths.settings_path).unwrap();
        assert_eq!(kept, r#"{"schemaVersion":1}"#);
        assert!(legacy_data.join("settings.json").is_file());
    }

    #[test]
    fn rewrites_tools_registry_and_tool_manifest_paths_on_migration() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let local_root = tmp.path().join("LocalAppData");
        let legacy_data = local_root.join("FRAMORA").join("FRAMORA").join("data");
        let legacy_tool_dir = legacy_data
            .join("tools")
            .join("installed")
            .join("ffmpeg-lgpl")
            .join("8.1.4");
        let legacy_log = legacy_data.join("tools").join("logs").join("install.log");
        std::fs::create_dir_all(&legacy_tool_dir).unwrap();
        std::fs::create_dir_all(legacy_log.parent().unwrap()).unwrap();
        std::fs::write(&legacy_log, "ok").unwrap();
        std::fs::write(
            legacy_tool_dir.join(".framora-tool-manifest.json"),
            serde_json::to_vec_pretty(&serde_json::json!({
                "toolId": "ffmpeg-lgpl",
                "version": "8.1.4",
                "publisher": "BtbN / FFmpeg",
                "trustTier": "tier1_curated",
                "license": "LGPL-3.0-or-later",
                "sourceUrl": "https://example.invalid/ffmpeg.zip",
                "sha256": "a".repeat(64),
                "commandSha256": "b".repeat(64),
                "installLogPath": legacy_log.to_string_lossy().to_string(),
                "installedAt": Utc::now().to_rfc3339(),
            }))
            .unwrap(),
        )
        .unwrap();

        {
            let db = LocalDatabase::open(&legacy_data.join("framora_local.sqlite")).unwrap();
            db.conn()
                .execute(
                    "INSERT INTO tools_registry (tool_id, version, trust_tier, publisher, license, source_url, sha256, signature_ok, install_dir, health_status, installed_at)
                     VALUES ('ffmpeg-lgpl', '8.1.4', 'tier1_curated', 'BtbN / FFmpeg', 'LGPL-3.0-or-later', 'https://example.invalid/ffmpeg.zip', ?1, 1, ?2, 'healthy', ?3)",
                    params![
                        "a".repeat(64),
                        legacy_tool_dir.to_string_lossy().to_string(),
                        Utc::now().to_rfc3339()
                    ],
                )
                .unwrap();
        }

        let paths = RuntimePaths::from_local_app_data_root(&local_root);
        let outcome = migrate_legacy_data_if_needed(&paths).expect("migrate tools");
        assert_eq!(outcome.status, MigrationStatus::Migrated);
        assert_eq!(outcome.migrated_tools, 1);

        let db2 = LocalDatabase::open(&paths.db_path).unwrap();
        let migrated_tool_dir: String = db2
            .conn()
            .query_row(
                "SELECT install_dir FROM tools_registry WHERE tool_id = 'ffmpeg-lgpl'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert!(PathBuf::from(&migrated_tool_dir).starts_with(&paths.data_dir));
        let manifest_raw = std::fs::read_to_string(
            PathBuf::from(&migrated_tool_dir).join(".framora-tool-manifest.json"),
        )
        .unwrap();
        let val: serde_json::Value = serde_json::from_str(&manifest_raw).unwrap();
        let log_path = PathBuf::from(val["installLogPath"].as_str().unwrap());
        assert!(log_path.starts_with(&paths.data_dir));
        assert!(log_path.is_file());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_junction_symlink_inside_legacy_data_without_touching_external_files() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let local_root = tmp.path().join("LocalAppData");
        let legacy_data = local_root.join("FRAMORA").join("FRAMORA").join("data");
        std::fs::create_dir_all(&legacy_data).unwrap();
        std::fs::write(legacy_data.join("settings.json"), r#"{"schemaVersion":1}"#).unwrap();

        let outside = tmp.path().join("outside-secret");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("canary.txt"), b"do-not-read").unwrap();

        let junc = legacy_data.join("projects");
        let out = std::process::Command::new("cmd")
            .args([
                "/C",
                "mklink",
                "/J",
                &junc.to_string_lossy(),
                &outside.to_string_lossy(),
            ])
            .output()
            .expect("mklink");
        assert!(out.status.success(), "mklink /J failed cleanly");

        let paths = RuntimePaths::from_local_app_data_root(&local_root);
        let err = migrate_legacy_data_if_needed(&paths).expect_err("junction must fail closed");
        assert!(err.contains("UNSAFE_MIGRATION_SYMLINK"));
        assert!(!paths.data_dir.join("projects").join("canary.txt").exists());
    }
}
