use crate::path_guard::{resolve_contained_path, sha256_bytes, write_atomic};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutosaveDraft {
    pub saved_at: String,
    pub payload_sha256: String,
    pub payload: serde_json::Value,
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

/// Creates a lightweight atomic snapshot of metadata (`project.json`, `graph/timeline.json`, `assets/assets_index.json`).
pub fn create_backup_snapshot(project_root: &Path) -> Result<PathBuf, String> {
    let stamp = Utc::now().format("%Y%m%dT%H%M%SZ");
    let backup_rel = format!("backups/snap_{stamp}");
    let backup_dir = resolve_contained_path(project_root, &backup_rel)?;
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
