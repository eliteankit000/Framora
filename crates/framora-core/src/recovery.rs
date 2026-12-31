use crate::path_guard::{
    is_reparse_or_symlink, resolve_contained_path, sha256_bytes, write_atomic,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutosaveDraft {
    pub saved_at: String,
    pub payload_sha256: String,
    pub payload: serde_json::Value,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryCleanupReport {
    pub removed_temp_files: u64,
    pub intact_backups: usize,
}

pub fn write_autosave(project_root: &Path, payload: serde_json::Value) -> Result<(), String> {
    let serialized = serde_json::to_vec(&payload).map_err(|e| e.to_string())?;
    let draft = AutosaveDraft {
        saved_at: Utc::now().to_rfc3339(),
        payload_sha256: sha256_bytes(&serialized),
        payload,
    };
    let encoded = serde_json::to_vec_pretty(&draft).map_err(|e| e.to_string())?;
    write_atomic(
        &resolve_contained_path(project_root, "autosave.json")?,
        &encoded,
    )
}

/// Checks for an uncommitted crash autosave draft and validates its integrity checksum.
pub fn recover_autosave(project_root: &Path) -> Result<Option<AutosaveDraft>, String> {
    let path = resolve_contained_path(project_root, "autosave.json")?;
    if !path.exists() {
        return Ok(None);
    }
    let raw =
        std::fs::read_to_string(&path).map_err(|e| format!("Failed reading autosave: {e}"))?;
    let draft: AutosaveDraft =
        serde_json::from_str(&raw).map_err(|e| format!("Corrupt autosave draft: {e}"))?;
    let payload_bytes = serde_json::to_vec(&draft.payload).map_err(|e| e.to_string())?;
    if sha256_bytes(&payload_bytes) != draft.payload_sha256 {
        return Err("Autosave checksum mismatch — refusing corrupted draft".to_string());
    }
    Ok(Some(draft))
}

pub fn clear_autosave(project_root: &Path) -> Result<(), String> {
    let path = resolve_contained_path(project_root, "autosave.json")?;
    if path.exists() {
        std::fs::remove_file(&path).map_err(|e| format!("Failed clearing autosave: {e}"))?;
    }
    Ok(())
}

/// Removes incomplete atomic `.tmp` staging files left behind by interrupted operations inside
/// `project_root` without modifying committed metadata, revisions, outputs, or intact backups.
pub fn cleanup_incomplete_project_temps(
    project_root: &Path,
) -> Result<RecoveryCleanupReport, String> {
    if is_reparse_or_symlink(project_root).unwrap_or(true) {
        return Err("Refusing recovery sweep on symlink/reparse project root".to_string());
    }
    let mut removed = 0u64;
    for entry in WalkDir::new(project_root).follow_links(false) {
        let entry = match entry {
            Ok(e) => e,
            Err(_) => continue,
        };
        let p = entry.path();
        if is_reparse_or_symlink(p).unwrap_or(false) {
            continue;
        }
        if entry.file_type().is_file() {
            let name = entry.file_name().to_string_lossy();
            if name.ends_with(".tmp") && std::fs::remove_file(p).is_ok() {
                removed += 1;
            }
        }
    }
    let backups_dir = resolve_contained_path(project_root, "backups")?;
    let intact_backups = if backups_dir.is_dir() {
        std::fs::read_dir(&backups_dir)
            .map(|rd| rd.flatten().filter(|e| e.path().is_dir()).count())
            .unwrap_or(0)
    } else {
        0
    };
    Ok(RecoveryCleanupReport {
        removed_temp_files: removed,
        intact_backups,
    })
}

/// Creates a lightweight atomic snapshot of metadata (`project.json`, `graph/timeline.json`, `assets/assets_index.json`).
pub fn create_backup_snapshot(project_root: &Path) -> Result<PathBuf, String> {
    let stamp = Utc::now().format("%Y%m%dT%H%M%SZ");
    let base_rel = format!("backups/snap_{stamp}");
    let mut backup_dir = resolve_contained_path(project_root, &base_rel)?;
    if backup_dir.exists() {
        let suffix = &uuid::Uuid::new_v4().simple().to_string()[..6];
        backup_dir =
            resolve_contained_path(project_root, &format!("backups/snap_{stamp}_{suffix}"))?;
    }
    std::fs::create_dir_all(&backup_dir).map_err(|e| format!("Failed creating backup dir: {e}"))?;

    for file_rel in [
        "project.json",
        "graph/timeline.json",
        "assets/assets_index.json",
    ] {
        let src = resolve_contained_path(project_root, file_rel)?;
        if src.exists() {
            let bytes = std::fs::read(&src).map_err(|e| format!("Backup read failed: {e}"))?;
            let flat = file_rel.replace('/', "__");
            write_atomic(&backup_dir.join(flat), &bytes)?;
        }
    }
    Ok(backup_dir)
}
