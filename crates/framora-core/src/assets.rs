use crate::path_guard::{is_reparse_or_symlink, resolve_contained_path, sha256_file, write_atomic};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use walkdir::WalkDir;

pub const MAX_SINGLE_ASSET_BYTES: u64 = 10 * 1024 * 1024 * 1024; // 10 GiB hard cap

const SUPPORTED_ASSET_EXTS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "gif", "bmp", "tiff", "svg", "mp4", "mov", "mkv", "webm", "avi",
    "m4v", "wav", "mp3", "aac", "flac", "ogg", "m4a", "glb", "gltf", "obj", "exr", "blend", "srt",
    "vtt", "ass", "json", "txt",
];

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetIntegrityReport {
    pub checked_assets: usize,
    pub verified_bytes: u64,
    pub ok: bool,
    pub errors: Vec<String>,
}

fn is_valid_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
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

fn stage_copy_and_verify(
    src: &Path,
    dest: &Path,
    expected_sha: &str,
    expected_bytes: u64,
) -> Result<(), String> {
    let parent = dest
        .parent()
        .ok_or_else(|| "Destination asset has no parent directory".to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| format!("Failed creating asset shard dir: {e}"))?;
    let tmp_path = parent.join(format!(
        ".{}.{}.tmp",
        dest.file_name().unwrap_or_default().to_string_lossy(),
        uuid::Uuid::new_v4().simple()
    ));
    let copy_res = (|| -> Result<(), String> {
        std::fs::copy(src, &tmp_path)
            .map_err(|e| format!("Failed copying immutable asset to staging: {e}"))?;
        if let Ok(f) = std::fs::OpenOptions::new().read(true).open(&tmp_path) {
            let _ = f.sync_all();
        }
        let (actual_sha, actual_len) = sha256_file(&tmp_path)?;
        if actual_sha != expected_sha || actual_len != expected_bytes {
            return Err(format!(
                "Staged asset integrity mismatch (expected {expected_sha}/{expected_bytes}, got {actual_sha}/{actual_len})"
            ));
        }
        std::fs::rename(&tmp_path, dest)
            .map_err(|e| format!("Failed committing verified immutable asset: {e}"))?;
        Ok(())
    })();
    if copy_res.is_err() {
        let _ = std::fs::remove_file(&tmp_path);
    }
    copy_res
}

/// Imports an original asset immutably into `assets/sha256/<2>/<64>.<ext>`.
/// Uses staging copy + independent SHA-256 verification before atomic commit;
/// deduplicates identical content hashes without mutating prior rights attestation.
pub fn import_asset_immutable(
    project_root: &Path,
    source_path: &Path,
    role: &str,
    rights_confirmed: bool,
) -> Result<AssetRecord, String> {
    if is_reparse_or_symlink(source_path).map_err(|e| format!("Source asset inaccessible: {e}"))? {
        return Err(
            "ASSET_UNSAFE_SYMLINK: Symlinks and NTFS reparse points cannot be imported".to_string(),
        );
    }
    let meta =
        std::fs::metadata(source_path).map_err(|e| format!("Source asset inaccessible: {e}"))?;
    if !meta.is_file() || meta.len() == 0 {
        return Err("Source asset must be a non-empty regular file".to_string());
    }
    if meta.len() > MAX_SINGLE_ASSET_BYTES {
        return Err("Source asset exceeds maximum allowed size".to_string());
    }

    let role_trimmed = role.trim();
    if role_trimmed.is_empty()
        || role_trimmed.len() > 64
        || !role_trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(
            "INVALID_ASSET_ROLE: Asset role must be 1..=64 ASCII slug characters".to_string(),
        );
    }

    let (sha, total) = sha256_file(source_path)?;
    let ext = source_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| !e.is_empty() && SUPPORTED_ASSET_EXTS.contains(&e.as_str()))
        .ok_or_else(|| {
            format!(
                "UNSUPPORTED_MEDIA_TYPE: Unsupported or disallowed asset extension on '{}'",
                source_path.display()
            )
        })?;

    let rel = format!("assets/sha256/{}/{}.{}", &sha[..2], sha, ext);
    let dest = resolve_contained_path(project_root, &rel)?;

    let need_write = if dest.exists() {
        if is_reparse_or_symlink(&dest)
            .map_err(|e| format!("Existing shard inspection failed: {e}"))?
        {
            return Err(
                "ASSET_CORRUPTED_SYMLINK: Existing asset path is a symlink/reparse point"
                    .to_string(),
            );
        }
        let (existing_sha, existing_len) = sha256_file(&dest)?;
        existing_sha != sha || existing_len != total
    } else {
        true
    };
    if need_write {
        stage_copy_and_verify(source_path, &dest, &sha, total)?;
    }

    let mut index = load_index(project_root)?;
    if let Some(existing) = index.iter().find(|a| a.sha256 == sha) {
        // Independently verify indexed record agrees with real stored bytes before deduplicating.
        if existing.stored_rel_path != rel || existing.bytes != total {
            return Err(format!(
                "ASSET_INDEX_MISMATCH: Existing index record for {} disagrees on path or size",
                existing.asset_id
            ));
        }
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
        role: role_trimmed.to_string(),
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

/// Independently verifies `assets/assets_index.json` metadata and every content-addressed file under
/// `assets/sha256/` (existence, non-symlink, exact byte size, exact SHA-256, and zero unindexed shards).
pub fn verify_project_assets_integrity(
    project_root: &Path,
) -> Result<AssetIntegrityReport, String> {
    let mut errors = Vec::new();
    let mut seen_ids = HashSet::new();
    let mut seen_hashes = HashSet::new();
    let mut expected_shard_paths = HashSet::new();
    let mut verified_bytes = 0u64;

    let idx_path = resolve_contained_path(project_root, "assets/assets_index.json")?;
    let index: Vec<AssetRecord> = if idx_path.exists() {
        let raw = std::fs::read_to_string(&idx_path)
            .map_err(|e| format!("Failed reading assets_index.json: {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("Invalid assets_index.json: {e}"))?
    } else {
        Vec::new()
    };

    for rec in &index {
        if !seen_ids.insert(rec.asset_id.clone()) {
            errors.push(format!(
                "Duplicate assetId in assets_index.json: {}",
                rec.asset_id
            ));
        }
        if !is_valid_sha256_hex(&rec.sha256) {
            errors.push(format!(
                "Invalid sha256 metadata for asset {}",
                rec.asset_id
            ));
            continue;
        }
        if !seen_hashes.insert(rec.sha256.clone()) {
            errors.push(format!(
                "Duplicate sha256 entry in assets_index.json: {}",
                rec.sha256
            ));
        }
        if rec.bytes == 0 || rec.bytes > MAX_SINGLE_ASSET_BYTES {
            errors.push(format!(
                "Invalid byte size {} for asset {}",
                rec.bytes, rec.asset_id
            ));
        }
        let expected_rel = format!(
            "assets/sha256/{}/{}.{}",
            &rec.sha256[..2],
            rec.sha256,
            rec.ext.to_ascii_lowercase()
        );
        if rec.stored_rel_path != expected_rel {
            errors.push(format!(
                "Mismatched storedRelPath for {}: expected {}, got {}",
                rec.asset_id, expected_rel, rec.stored_rel_path
            ));
            continue;
        }
        expected_shard_paths.insert(expected_rel);

        match resolve_contained_path(project_root, &rec.stored_rel_path) {
            Ok(target) => {
                if !target.exists() {
                    errors.push(format!("Missing asset file: {}", rec.stored_rel_path));
                } else if is_reparse_or_symlink(&target).unwrap_or(true) {
                    errors.push(format!(
                        "Unsafe symlink/reparse asset file: {}",
                        rec.stored_rel_path
                    ));
                } else {
                    match sha256_file(&target) {
                        Ok((actual_sha, actual_bytes)) => {
                            if actual_bytes != rec.bytes || actual_sha != rec.sha256 {
                                errors.push(format!(
                                    "Corrupted asset {}: expected {}/{} bytes, got {}/{} bytes",
                                    rec.asset_id, rec.sha256, rec.bytes, actual_sha, actual_bytes
                                ));
                            } else {
                                verified_bytes = verified_bytes.saturating_add(actual_bytes);
                            }
                        }
                        Err(e) => {
                            errors.push(format!("Failed verifying {}: {e}", rec.stored_rel_path))
                        }
                    }
                }
            }
            Err(e) => errors.push(format!("Containment error for {}: {e}", rec.asset_id)),
        }
    }

    let sha_dir = resolve_contained_path(project_root, "assets/sha256")?;
    if sha_dir.is_dir() {
        for entry in WalkDir::new(&sha_dir).follow_links(false) {
            let entry = match entry {
                Ok(e) => e,
                Err(e) => {
                    errors.push(format!("Asset tree walk error: {e}"));
                    continue;
                }
            };
            if is_reparse_or_symlink(entry.path()).unwrap_or(true) {
                errors.push(format!(
                    "Unsafe symlink inside assets/sha256: {}",
                    entry.path().display()
                ));
                continue;
            }
            if !entry.file_type().is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy();
            if file_name.ends_with(".tmp") {
                continue;
            }
            if let Ok(rel) = entry.path().strip_prefix(project_root) {
                let rel_norm = rel.to_string_lossy().replace('\\', "/");
                if !expected_shard_paths.contains(&rel_norm) {
                    errors.push(format!("Unindexed or unexpected asset file: {rel_norm}"));
                }
            }
        }
    }

    let ok = errors.is_empty();
    Ok(AssetIntegrityReport {
        checked_assets: index.len(),
        verified_bytes,
        ok,
        errors,
    })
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
