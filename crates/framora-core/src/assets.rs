use crate::path_guard::{resolve_contained_path, write_atomic};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::Path;

pub const MAX_SINGLE_ASSET_BYTES: u64 = 10 * 1024 * 1024 * 1024; // 10 GiB hard cap

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetRecord {
    pub asset_id: String,
    pub original_name: String,
    pub sha256: String,
    pub bytes: u64,
    pub ext: String,
    pub stored_rel_path: String,
    pub role: String,
    /// Fail-closed: always defaults to `false` until explicit user attestation.
    pub rights_confirmed: bool,
    pub rights_recorded_at: Option<String>,
    pub imported_at: String,
}

fn load_index(project_root: &Path) -> Result<Vec<AssetRecord>, String> {
    let idx_path = resolve_contained_path(project_root, "assets/assets_index.json")?;
    if !idx_path.exists() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(&idx_path)
        .map_err(|e| format!("Failed reading assets_index.json: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("Invalid assets_index.json: {e}"))
}

fn save_index(project_root: &Path, items: &[AssetRecord]) -> Result<(), String> {
    let idx_path = resolve_contained_path(project_root, "assets/assets_index.json")?;
    let bytes = serde_json::to_vec_pretty(items)
        .map_err(|e| format!("Failed serializing assets_index.json: {e}"))?;
    write_atomic(&idx_path, &bytes)
}

/// Imports an original asset immutably into `assets/sha256/<2>/<64>.<ext>`.
/// Never overwrites existing originals; deduplicates identical content hashes.
pub fn import_asset_immutable(
    project_root: &Path,
    source_path: &Path,
    role: &str,
    rights_confirmed: bool,
) -> Result<AssetRecord, String> {
    let meta =
        std::fs::metadata(source_path).map_err(|e| format!("Source asset inaccessible: {e}"))?;
    if !meta.is_file() || meta.len() == 0 {
        return Err("Source asset must be a non-empty regular file".to_string());
    }
    if meta.len() > MAX_SINGLE_ASSET_BYTES {
        return Err("Source asset exceeds maximum allowed size".to_string());
    }

    let mut file = std::fs::File::open(source_path)
        .map_err(|e| format!("Failed opening source asset: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Failed hashing source asset: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    let sha = hex::encode(hasher.finalize());
    let ext = source_path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric()))
        .unwrap_or_else(|| "bin".to_string());

    let rel = format!("assets/sha256/{}/{}.{}", &sha[..2], sha, ext);
    let dest = resolve_contained_path(project_root, &rel)?;
    if !dest.exists() {
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating asset shard dir: {e}"))?;
        }
        std::fs::copy(source_path, &dest)
            .map_err(|e| format!("Failed copying immutable asset: {e}"))?;
    }

    let mut index = load_index(project_root)?;
    if let Some(existing) = index.iter().find(|a| a.sha256 == sha) {
        return Ok(existing.clone());
    }

    let now = Utc::now().to_rfc3339();
    let record = AssetRecord {
        asset_id: format!("ast_{}", &sha[..16]),
        original_name: source_path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string(),
        sha256: sha,
        bytes: total,
        ext,
        stored_rel_path: rel,
        role: role.to_string(),
        rights_confirmed,
        rights_recorded_at: if rights_confirmed {
            Some(now.clone())
        } else {
            None
        },
        imported_at: now,
    };
    index.push(record.clone());
    save_index(project_root, &index)?;
    Ok(record)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::create_project;

    #[test]
    fn deduplicates_and_preserves_originals_with_fail_closed_rights() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, _) =
            create_project(tmp.path(), "Assets Test", "16:9", 1920, 1080, 30, 1).unwrap();
        let src = tmp.path().join("clip.txt");
        std::fs::write(&src, b"sample-media-bytes").unwrap();

        let a1 = import_asset_immutable(&root, &src, "source_footage", false).unwrap();
        assert!(!a1.rights_confirmed);
        let a2 = import_asset_immutable(&root, &src, "source_footage", true).unwrap();
        assert_eq!(a1.sha256, a2.sha256);
        assert_eq!(a1.asset_id, a2.asset_id);
        assert!(
            !a2.rights_confirmed,
            "existing immutable record must not silently flip rights"
        );
    }
}
