use crate::path_guard::{resolve_contained_path, write_atomic};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const CURRENT_PROJECT_SCHEMA_VERSION: u32 = 1;

pub const PROJECT_SUBDIRS: &[&str] = &[
    "assets",
    "assets/sha256",
    "compositions",
    "scenes/three",
    "scenes/blender",
    "graph",
    "revisions",
    "outputs",
    "qa",
    "cache",
    "backups",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectManifest {
    pub schema_version: u32,
    pub id: String,
    pub title: String,
    pub aspect_ratio: String,
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub engine_versions: BTreeMap<String, String>,
    pub active_revision_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl ProjectManifest {
    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version == 0 || self.schema_version > CURRENT_PROJECT_SCHEMA_VERSION {
            return Err(format!(
                "Unsupported project schema version: {}",
                self.schema_version
            ));
        }
        if self.id.len() < 4
            || self.id.len() > 120
            || !self
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            return Err("Project id contains unsupported characters or length".to_string());
        }
        if self.title.trim().is_empty() || self.title.len() > 200 {
            return Err("Project title must be 1..=200 characters".to_string());
        }
        if !matches!(
            self.aspect_ratio.as_str(),
            "9:16" | "16:9" | "1:1" | "4:5" | "21:9"
        ) {
            return Err(format!("Unsupported aspect ratio: {}", self.aspect_ratio));
        }
        if self.width < 16 || self.height < 16 || self.width > 7680 || self.height > 4320 {
            return Err("Project resolution out of supported bounds".to_string());
        }
        if self.fps_num == 0
            || self.fps_den == 0
            || self.fps_den > 1001
            || self.fps_num > 240_000
            || self.fps_num / self.fps_den > 240
        {
            return Err("Project frame rate rational out of supported bounds".to_string());
        }
        Ok(())
    }
}

/// Forward-only schema migration hook for older `.framora` project manifests.
pub fn migrate_project_manifest(mut value: serde_json::Value) -> Result<ProjectManifest, String> {
    let ver = value
        .get("schemaVersion")
        .and_then(|v| v.as_u64())
        .ok_or_else(|| "Missing schemaVersion in project.json".to_string())? as u32;
    if ver == 0 {
        return Err("schemaVersion 0 is invalid".to_string());
    }
    if ver > CURRENT_PROJECT_SCHEMA_VERSION {
        return Err(format!(
            "Project schemaVersion {ver} is newer than supported {CURRENT_PROJECT_SCHEMA_VERSION}"
        ));
    }
    if let Some(obj) = value.as_object_mut() {
        obj.entry("engineVersions".to_string())
            .or_insert_with(|| serde_json::json!({}));
    }
    let manifest: ProjectManifest = serde_json::from_value(value)
        .map_err(|e| format!("Invalid project manifest structure: {e}"))?;
    manifest.validate()?;
    Ok(manifest)
}

pub fn create_project(
    parent_dir: &Path,
    title: &str,
    aspect_ratio: &str,
    width: u32,
    height: u32,
    fps_num: u32,
    fps_den: u32,
) -> Result<(PathBuf, ProjectManifest), String> {
    let safe_slug: String = title
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .take(64)
        .collect();
    let folder_name = format!(
        "{}_{}.framora",
        safe_slug.trim_matches('_'),
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    );
    let root = parent_dir.join(folder_name);
    std::fs::create_dir_all(&root).map_err(|e| format!("Failed creating project folder: {e}"))?;
    for sub in PROJECT_SUBDIRS {
        std::fs::create_dir_all(root.join(sub))
            .map_err(|e| format!("Failed creating project subdir {sub}: {e}"))?;
    }

    let now = Utc::now().to_rfc3339();
    let manifest = ProjectManifest {
        schema_version: CURRENT_PROJECT_SCHEMA_VERSION,
        id: format!("prj_{}", uuid::Uuid::new_v4().simple()),
        title: title.trim().to_string(),
        aspect_ratio: aspect_ratio.to_string(),
        width,
        height,
        fps_num,
        fps_den,
        engine_versions: BTreeMap::new(),
        active_revision_id: None,
        created_at: now.clone(),
        updated_at: now,
    };
    manifest.validate()?;

    let encoded = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| format!("Failed serializing project manifest: {e}"))?;
    write_atomic(&root.join("project.json"), &encoded)?;
    write_atomic(&root.join("assets/assets_index.json"), b"[]")?;
    write_atomic(
        &root.join("graph/timeline.json"),
        serde_json::to_vec_pretty(&serde_json::json!({
            "schemaVersion": 1,
            "fpsNum": fps_num,
            "fpsDen": fps_den,
            "width": width,
            "height": height,
            "nodes": [],
            "tracks": []
        }))
        .map_err(|e| e.to_string())?
        .as_slice(),
    )?;

    Ok((root, manifest))
}

pub fn load_project(root: &Path) -> Result<ProjectManifest, String> {
    let manifest_path = resolve_contained_path(root, "project.json")?;
    let raw = std::fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed reading project.json: {e}"))?;
    let value: serde_json::Value =
        serde_json::from_str(&raw).map_err(|e| format!("Malformed project.json: {e}"))?;
    migrate_project_manifest(value)
}

/// Atomically updates project metadata in `project.json` (and matching dimension fields in
/// `graph/timeline.json` if present) with rollback on partial write failure.
pub fn update_project_metadata(
    root: &Path,
    title: Option<&str>,
    aspect_ratio: Option<&str>,
    width: Option<u32>,
    height: Option<u32>,
    fps_num: Option<u32>,
    fps_den: Option<u32>,
) -> Result<ProjectManifest, String> {
    let mut manifest = load_project(root)?;
    if let Some(t) = title {
        manifest.title = t.trim().to_string();
    }
    if let Some(ar) = aspect_ratio {
        manifest.aspect_ratio = ar.trim().to_string();
    }
    if let Some(w) = width {
        manifest.width = w;
    }
    if let Some(h) = height {
        manifest.height = h;
    }
    if let Some(fn_) = fps_num {
        manifest.fps_num = fn_;
    }
    if let Some(fd) = fps_den {
        manifest.fps_den = fd;
    }
    manifest.updated_at = Utc::now().to_rfc3339();
    manifest.validate()?;

    let proj_path = resolve_contained_path(root, "project.json")?;
    let prev_proj = std::fs::read(&proj_path).ok();
    let encoded = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| format!("Failed serializing project manifest: {e}"))?;
    write_atomic(&proj_path, &encoded)?;

    let timeline_path = resolve_contained_path(root, "graph/timeline.json")?;
    if timeline_path.is_file() {
        let tl_res: Result<(), String> = (|| {
            let raw = std::fs::read_to_string(&timeline_path)
                .map_err(|e| format!("Failed reading timeline.json: {e}"))?;
            let mut val: serde_json::Value =
                serde_json::from_str(&raw).map_err(|e| format!("Malformed timeline.json: {e}"))?;
            if let Some(obj) = val.as_object_mut() {
                obj.insert("width".into(), serde_json::json!(manifest.width));
                obj.insert("height".into(), serde_json::json!(manifest.height));
                obj.insert("fpsNum".into(), serde_json::json!(manifest.fps_num));
                obj.insert("fpsDen".into(), serde_json::json!(manifest.fps_den));
            }
            let bytes = serde_json::to_vec_pretty(&val).map_err(|e| e.to_string())?;
            write_atomic(&timeline_path, &bytes)
        })();
        if let Err(err) = tl_res {
            if let Some(prev) = prev_proj {
                let _ = write_atomic(&proj_path, &prev);
            }
            return Err(err);
        }
    }

    Ok(manifest)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_and_loads_framora_project_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, created) =
            create_project(tmp.path(), "Launch Reel", "9:16", 1080, 1920, 30, 1).unwrap();
        assert!(root.join("assets/sha256").is_dir());
        assert!(root.join("graph/timeline.json").is_file());
        let loaded = load_project(&root).unwrap();
        assert_eq!(loaded.id, created.id);
        assert_eq!(loaded.width, 1080);
    }
}
