use crate::path_guard::resolve_contained_path;
use serde::{Deserialize, Serialize};
use std::path::Path;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProjectDiskUsage {
    pub assets_bytes: u64,
    pub outputs_bytes: u64,
    pub cache_bytes: u64,
    pub revisions_bytes: u64,
    pub other_bytes: u64,
    pub total_bytes: u64,
}

fn dir_size(path: &Path) -> u64 {
    if !path.exists() {
        return 0;
    }
    WalkDir::new(path)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok().map(|m| m.len()))
        .sum()
}

pub fn compute_project_disk_usage(project_root: &Path) -> Result<ProjectDiskUsage, String> {
    let assets_bytes = dir_size(&resolve_contained_path(project_root, "assets")?);
    let outputs_bytes = dir_size(&resolve_contained_path(project_root, "outputs")?);
    let cache_bytes = dir_size(&resolve_contained_path(project_root, "cache")?);
    let revisions_bytes = dir_size(&resolve_contained_path(project_root, "revisions")?);
    let total_bytes = dir_size(project_root);
    let known = assets_bytes + outputs_bytes + cache_bytes + revisions_bytes;
    let other_bytes = total_bytes.saturating_sub(known);
    Ok(ProjectDiskUsage {
        assets_bytes,
        outputs_bytes,
        cache_bytes,
        revisions_bytes,
        other_bytes,
        total_bytes,
    })
}

pub fn preflight_disk_guard(
    available_bytes: u64,
    estimated_required_bytes: u64,
    safety_margin_bytes: u64,
) -> Result<(), String> {
    let needed = estimated_required_bytes.saturating_add(safety_margin_bytes);
    if available_bytes < needed {
        return Err(format!(
            "Insufficient disk space: {available_bytes} bytes free, need at least {needed} bytes (including safety margin)"
        ));
    }
    Ok(())
}

/// Safely purges ONLY rebuildable `cache/` contents — never touches `assets/`, `revisions/`, or `outputs/`.
pub fn purge_project_cache(project_root: &Path) -> Result<u64, String> {
    let cache_dir = resolve_contained_path(project_root, "cache")?;
    let freed = dir_size(&cache_dir);
    if cache_dir.exists() {
        for entry in std::fs::read_dir(&cache_dir).map_err(|e| format!("Cache read error: {e}"))? {
            let entry = entry.map_err(|e| format!("Cache entry error: {e}"))?;
            let path = entry.path();
            if path.is_dir() {
                std::fs::remove_dir_all(&path)
                    .map_err(|e| format!("Cache dir remove error: {e}"))?;
            } else {
                std::fs::remove_file(&path).map_err(|e| format!("Cache file remove error: {e}"))?;
            }
        }
    }
    Ok(freed)
}
