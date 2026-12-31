use framora_core::archive::{export_project_zip, import_project_zip_safe};
use framora_core::assets::{
    import_asset_immutable, verify_project_assets_integrity, AssetIntegrityReport, AssetRecord,
};
use framora_core::db::LocalDatabase;
use framora_core::path_guard::{is_reparse_or_symlink, resolve_contained_path, write_atomic};
use framora_core::project::{load_project, update_project_metadata, ProjectManifest};
use framora_core::recovery::{
    cleanup_incomplete_project_temps, clear_autosave, recover_autosave, write_autosave,
    AutosaveDraft, RecoveryCleanupReport,
};
use framora_core::revisions::RevisionRecord;
use framora_media::qa::QaReport;
use framora_skills::patch::{compute_project_state_hash, TimelineSceneInput};
use framora_supervisor::hardware::{detect_hardware_profile, HardwareProfile};
use framora_supervisor::protocol::{HostMessage, WorkerLimits, WORKER_PROTOCOL_VERSION};
use framora_supervisor::registry::{
    EngineRegistry, ToolPathsConfig, ENGINE_BLENDER, ENGINE_FASTER_WHISPER, ENGINE_FFMPEG,
    ENGINE_FFPROBE, ENGINE_KOKORO, ENGINE_OPENCV, ENGINE_PYTHON_PILLOW,
};
use framora_supervisor::supervisor::{
    run_worker_job_supervised, RetryPolicy, SupervisedWorkerSpec,
};
use framora_tools::manager::{InstalledToolRecord, ToolManager};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopCapabilitiesReport {
    pub hardware: HardwareProfile,
    pub registry: EngineRegistry,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectOpenBundle {
    pub manifest: ProjectManifest,
    pub current_content_hash: String,
    pub timeline: Value,
    pub script: Value,
    pub assets: Vec<AssetRecord>,
    pub revisions: Vec<RevisionRecord>,
    pub autosave_draft: Option<AutosaveDraft>,
    pub latest_outputs: Vec<String>,
    pub integrity_ok: bool,
    pub integrity_errors: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalRenderRequest {
    pub project_id: String,
    pub expected_content_hash: String,
    #[serde(default)]
    pub require_voiceover: bool,
    #[serde(default = "default_allow_hardware")]
    pub allow_hardware: bool,
}

fn default_allow_hardware() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalRenderResult {
    pub job_id: String,
    pub revision_id: String,
    pub output_rel_path: String,
    pub output_full_path: String,
    pub qa_report: QaReport,
    pub used_kokoro: bool,
    pub used_blender: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReverseAnalyzeResult {
    pub job_id: String,
    pub asset: AssetRecord,
    pub vision_report: Value,
    pub transcript_report: Option<Value>,
    pub report_rel_path: String,
}

fn strip_win_verbatim(p: &Path) -> PathBuf {
    let raw = p.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    PathBuf::from(stripped)
}

fn push_unique_dir(list: &mut Vec<PathBuf>, dir: PathBuf) {
    if dir.is_dir() && !list.iter().any(|x| x == &dir) {
        list.push(dir);
    }
}

fn resolve_base_repo_or_resource_dir(resource_dir: Option<&Path>) -> PathBuf {
    if let Some(res) = resource_dir {
        let clean = strip_win_verbatim(res);
        if clean
            .join("workers")
            .join("ffmpeg-worker")
            .join("ffmpeg_worker.py")
            .is_file()
        {
            return clean;
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(strip_win_verbatim)
        .unwrap_or_else(|| PathBuf::from("."))
}

/// Resolves runtime tool paths cleanly without holding a SQLite lock during worker runs.
pub fn resolve_runtime_paths_from_installed(
    data_dir: &Path,
    resource_dir: Option<&Path>,
    installed: &[InstalledToolRecord],
) -> ToolPathsConfig {
    let base_dir = resolve_base_repo_or_resource_dir(resource_dir);
    let mut cfg = ToolPathsConfig::discover_from_env_and_path(&base_dir);

    for rec in installed {
        if rec.health_status != "healthy" {
            continue;
        }
        match rec.tool_id.as_str() {
            "ffmpeg-lgpl" => {
                let ff = rec.install_dir.join("bin").join("ffmpeg.exe");
                let fp = rec.install_dir.join("bin").join("ffprobe.exe");
                if ff.is_file() {
                    cfg.ffmpeg_exe = Some(strip_win_verbatim(&ff));
                }
                if fp.is_file() {
                    cfg.ffprobe_exe = Some(strip_win_verbatim(&fp));
                }
            }
            "blender-lts" => {
                let bl = rec.install_dir.join("blender.exe");
                if bl.is_file() {
                    cfg.blender_exe = Some(strip_win_verbatim(&bl));
                }
            }
            "python-pillow" | "faster-whisper" | "pyscenedetect" | "opencv" | "kokoro" => {
                push_unique_dir(
                    &mut cfg.python_extra_dirs,
                    strip_win_verbatim(&rec.install_dir),
                );
            }
            other if other.starts_with("cmd-") => {
                push_unique_dir(
                    &mut cfg.python_extra_dirs,
                    strip_win_verbatim(&rec.install_dir),
                );
            }
            _ => {}
        }
    }

    if cfg.models_dir.is_none() {
        let local_models = data_dir.join("tools").join("models");
        if local_models.is_dir() {
            cfg.models_dir = Some(strip_win_verbatim(&local_models));
        } else {
            let dev_models = PathBuf::from(r"D:\framora-build\tools\models");
            if dev_models.is_dir() {
                cfg.models_dir = Some(dev_models);
            }
        }
    }
    if cfg.blender_exe.is_none() {
        let dev_blender = PathBuf::from(r"D:\framora-build\tools\blender-4.5.0\blender.exe");
        if dev_blender.is_file() {
            cfg.blender_exe = Some(dev_blender);
        }
    }
    let dev_py = PathBuf::from(r"D:\framora-build\tools\py-tools");
    if dev_py.is_dir() {
        push_unique_dir(&mut cfg.python_extra_dirs, dev_py);
    }

    cfg
}

/// Discovers worker binaries from environment overrides, `PATH`, and installed `ToolManager` records.
pub fn resolve_runtime_paths(
    data_dir: &Path,
    resource_dir: Option<&Path>,
    db: &LocalDatabase,
    tool_manager: &ToolManager,
) -> ToolPathsConfig {
    let installed = tool_manager.list_installed(db).unwrap_or_default();
    resolve_runtime_paths_from_installed(data_dir, resource_dir, &installed)
}

pub fn probe_capabilities_with_cfg(
    data_dir: &Path,
    cfg: &ToolPathsConfig,
) -> DesktopCapabilitiesReport {
    let probe_scratch = strip_win_verbatim(&data_dir.join(".probe-scratch"));
    let journal_dir = strip_win_verbatim(&data_dir.join(".acl-journal"));
    let _ = std::fs::create_dir_all(&probe_scratch);
    let registry = EngineRegistry::detect_and_probe(cfg, &probe_scratch, Some(&journal_dir));
    let _ = std::fs::remove_dir_all(&probe_scratch);
    DesktopCapabilitiesReport {
        hardware: detect_hardware_profile(),
        registry,
    }
}

pub fn probe_capabilities(
    data_dir: &Path,
    resource_dir: Option<&Path>,
    db: &LocalDatabase,
    tool_manager: &ToolManager,
) -> DesktopCapabilitiesReport {
    let cfg = resolve_runtime_paths(data_dir, resource_dir, db, tool_manager);
    probe_capabilities_with_cfg(data_dir, &cfg)
}

fn read_json_default(path: &Path, fallback: Value) -> Value {
    if !path.is_file() {
        return fallback;
    }
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(fallback)
}

pub fn load_project_bundle(project_root: &Path) -> Result<ProjectOpenBundle, String> {
    let manifest = load_project(project_root)?;
    let current_content_hash = compute_project_state_hash(project_root)?;
    let timeline = read_json_default(
        &resolve_contained_path(project_root, "graph/timeline.json")?,
        json!({ "nodes": [], "tracks": [] }),
    );
    let script = read_json_default(
        &resolve_contained_path(project_root, "scripts/script.json")?,
        json!({}),
    );
    let assets: Vec<AssetRecord> = {
        let p = resolve_contained_path(project_root, "assets/assets_index.json")?;
        if p.is_file() {
            serde_json::from_str(&std::fs::read_to_string(p).unwrap_or_default())
                .unwrap_or_default()
        } else {
            Vec::new()
        }
    };

    let rev_dir = resolve_contained_path(project_root, "revisions")?;
    let mut revisions = Vec::new();
    if rev_dir.is_dir() {
        if let Ok(rd) = std::fs::read_dir(&rev_dir) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("json") {
                    if let Ok(raw) = std::fs::read_to_string(&p) {
                        if let Ok(r) = serde_json::from_str::<RevisionRecord>(&raw) {
                            revisions.push(r);
                        }
                    }
                }
            }
        }
    }
    revisions.sort_by(|a, b| b.approved_at.cmp(&a.approved_at));

    let out_dir = resolve_contained_path(project_root, "outputs")?;
    let mut latest_outputs = Vec::new();
    if out_dir.is_dir() {
        if let Ok(rd) = std::fs::read_dir(&out_dir) {
            for ent in rd.flatten() {
                let p = ent.path();
                if p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("mp4") {
                    if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                        latest_outputs.push(name.to_string());
                    }
                }
            }
        }
    }
    latest_outputs.sort();
    latest_outputs.reverse();

    let _ = cleanup_incomplete_project_temps(project_root);
    let integrity = verify_project_assets_integrity(project_root)?;
    let autosave_draft = recover_autosave(project_root).ok().flatten();
    Ok(ProjectOpenBundle {
        manifest,
        current_content_hash,
        timeline,
        script,
        assets,
        revisions,
        autosave_draft,
        latest_outputs,
        integrity_ok: integrity.ok,
        integrity_errors: integrity.errors,
    })
}

/// Cleans incomplete `.import_*` staging directories and `.export_*.zip.tmp` files inside
/// `projects_dir` after a crash or forced termination (never touching committed projects).
pub fn cleanup_incomplete_workspace_temps(projects_dir: &Path) -> Result<u64, String> {
    if !projects_dir.is_dir() || is_reparse_or_symlink(projects_dir).unwrap_or(true) {
        return Ok(0);
    }
    let mut cleaned = 0u64;
    if let Ok(entries) = std::fs::read_dir(projects_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if is_reparse_or_symlink(&p).unwrap_or(true) {
                continue;
            }
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.starts_with(".import_") && p.is_dir() {
                    if std::fs::remove_dir_all(&p).is_ok() {
                        cleaned += 1;
                    }
                } else if p.is_dir() && name.ends_with(".framora") {
                    if let Ok(rep) = cleanup_incomplete_project_temps(&p) {
                        cleaned += rep.removed_temp_files;
                    }
                }
            }
        }
    }
    let exports_dir = projects_dir.join("exports");
    if exports_dir.is_dir() && !is_reparse_or_symlink(&exports_dir).unwrap_or(true) {
        if let Ok(entries) = std::fs::read_dir(&exports_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if is_reparse_or_symlink(&p).unwrap_or(true) {
                    continue;
                }
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    if name.starts_with(".export_")
                        && name.ends_with(".tmp")
                        && p.is_file()
                        && std::fs::remove_file(&p).is_ok()
                    {
                        cleaned += 1;
                    }
                }
            }
        }
    }
    Ok(cleaned)
}

pub fn handle_autosave_recovery(
    project_root: &Path,
    clear: bool,
) -> Result<Option<AutosaveDraft>, String> {
    let _ = cleanup_incomplete_project_temps(project_root);
    if clear {
        clear_autosave(project_root)?;
        Ok(None)
    } else {
        recover_autosave(project_root)
    }
}

pub fn save_project_autosave_draft(
    project_root: &Path,
    payload: Value,
) -> Result<AutosaveDraft, String> {
    write_autosave(project_root, payload)?;
    recover_autosave(project_root)?
        .ok_or_else(|| "Autosave disappeared immediately after atomic write".to_string())
}

pub fn verify_project_integrity_report(
    project_root: &Path,
) -> Result<AssetIntegrityReport, String> {
    let _ = load_project(project_root)?;
    verify_project_assets_integrity(project_root)
}

pub fn recover_project_temps(project_root: &Path) -> Result<RecoveryCleanupReport, String> {
    cleanup_incomplete_project_temps(project_root)
}

#[derive(Debug, Default, Clone, Copy)]
pub struct ProjectMetadataUpdate<'a> {
    pub title: Option<&'a str>,
    pub aspect_ratio: Option<&'a str>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps_num: Option<u32>,
    pub fps_den: Option<u32>,
}

#[derive(Debug, Default, Clone, Copy)]
pub struct AssetScopeDirs<'a> {
    pub data_dir: Option<&'a Path>,
    pub projects_dir: Option<&'a Path>,
}

pub fn update_project_metadata_synced(
    project_root: &Path,
    db: &LocalDatabase,
    update: ProjectMetadataUpdate<'_>,
) -> Result<ProjectManifest, String> {
    let updated = update_project_metadata(
        project_root,
        update.title,
        update.aspect_ratio,
        update.width,
        update.height,
        update.fps_num,
        update.fps_den,
    )?;
    sync_project_index_row(db, project_root, &updated)?;
    let _ = db.record_audit(
        "user",
        "project.update_metadata",
        &updated.id,
        &json!({ "title": updated.title, "aspectRatio": updated.aspect_ratio }).to_string(),
    );
    Ok(updated)
}

pub fn sync_project_index_row(
    db: &LocalDatabase,
    project_root: &Path,
    manifest: &ProjectManifest,
) -> Result<(), String> {
    db.conn()
        .execute(
            "UPDATE projects_index
             SET title = ?2, schema_version = ?3, aspect_ratio = ?4, fps_num = ?5, fps_den = ?6,
                 width = ?7, height = ?8, active_revision_id = ?9, updated_at = ?10, root_path = ?11
             WHERE id = ?1",
            rusqlite::params![
                manifest.id,
                manifest.title,
                manifest.schema_version,
                manifest.aspect_ratio,
                manifest.fps_num,
                manifest.fps_den,
                manifest.width,
                manifest.height,
                manifest.active_revision_id,
                manifest.updated_at,
                strip_win_verbatim(project_root)
                    .to_string_lossy()
                    .to_string(),
            ],
        )
        .map_err(|e| format!("Failed syncing projects_index for {}: {e}", manifest.id))?;
    Ok(())
}

fn ensure_isolated_asset_source(
    data_dir: Option<&Path>,
    projects_dir: Option<&Path>,
    project_root: &Path,
    source_path: &Path,
) -> Result<(), String> {
    if is_reparse_or_symlink(source_path).map_err(|e| format!("Source asset inaccessible: {e}"))? {
        return Err(
            "PROJECT_ISOLATION_VIOLATION: Symlinks and NTFS reparse points cannot be imported"
                .to_string(),
        );
    }
    let canon_src = std::fs::canonicalize(source_path)
        .map_err(|e| format!("Source asset inaccessible: {e}"))?;
    let canon_proj = std::fs::canonicalize(project_root)
        .map_err(|e| format!("Project root inaccessible: {e}"))?;

    if let Some(p_dir) = projects_dir.or_else(|| project_root.parent()) {
        if let Ok(canon_projects) = std::fs::canonicalize(p_dir) {
            if canon_src.starts_with(&canon_projects) && !canon_src.starts_with(&canon_proj) {
                return Err(
                    "PROJECT_ISOLATION_VIOLATION: Cannot import unauthorized files from another project directory."
                        .to_string(),
                );
            }
        }
    }

    if let Some(d_dir) = data_dir {
        if let Ok(canon_data) = std::fs::canonicalize(d_dir) {
            if canon_src.starts_with(&canon_data) && !canon_src.starts_with(&canon_proj) {
                return Err(
                    "STORAGE_ISOLATION_VIOLATION: Cannot import internal FRAMORA runtime/database files as project assets."
                        .to_string(),
                );
            }
        }
    }
    Ok(())
}

pub fn import_local_asset_file_scoped(
    scope: AssetScopeDirs<'_>,
    project_root: &Path,
    db: &LocalDatabase,
    project_id: &str,
    source_path: &str,
    role: &str,
    rights_confirmed: bool,
) -> Result<AssetRecord, String> {
    let trimmed = source_path.trim();
    if trimmed.contains("://")
        || trimmed.to_ascii_lowercase().contains("youtube")
        || trimmed.to_ascii_lowercase().contains("instagram")
    {
        return Err(
            "DOWNLOADER_FORBIDDEN: Only user-supplied local files may be imported (no URL downloaders)."
                .to_string(),
        );
    }
    let src = Path::new(trimmed);
    ensure_isolated_asset_source(scope.data_dir, scope.projects_dir, project_root, src)?;
    let rec = import_asset_immutable(project_root, src, role, rights_confirmed)?;
    let _ = db.record_audit(
        "user",
        "project.import_asset",
        project_id,
        &json!({ "assetId": rec.asset_id, "sha256": rec.sha256 }).to_string(),
    );
    Ok(rec)
}

pub fn import_local_asset_file(
    project_root: &Path,
    db: &LocalDatabase,
    project_id: &str,
    source_path: &str,
    role: &str,
    rights_confirmed: bool,
) -> Result<AssetRecord, String> {
    import_local_asset_file_scoped(
        AssetScopeDirs {
            data_dir: None,
            projects_dir: project_root.parent(),
        },
        project_root,
        db,
        project_id,
        source_path,
        role,
        rights_confirmed,
    )
}

pub fn export_project_to_managed_zip(
    projects_dir: &Path,
    project_root: &Path,
    manifest: &ProjectManifest,
) -> Result<PathBuf, String> {
    let export_dir = projects_dir.join("exports");
    std::fs::create_dir_all(&export_dir).map_err(|e| format!("Exports dir error: {e}"))?;
    let safe_slug: String = manifest
        .title
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .take(40)
        .collect();
    let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%SZ");
    let out_zip = export_dir.join(format!(
        "{}_{}_{}.framora.zip",
        safe_slug,
        &manifest.id[..8.min(manifest.id.len())],
        stamp
    ));
    export_project_zip(project_root, &out_zip, false)?;
    Ok(out_zip)
}

pub fn import_project_from_zip(
    projects_dir: &Path,
    db: &LocalDatabase,
    zip_path: &Path,
) -> Result<ProjectManifest, String> {
    std::fs::create_dir_all(projects_dir)
        .map_err(|e| format!("Failed creating projects directory: {e}"))?;
    let staging = projects_dir.join(format!(".import_{}", Uuid::new_v4().simple()));
    let res = (|| -> Result<ProjectManifest, String> {
        import_project_zip_safe(zip_path, &staging)?;
        let mut manifest = load_project(&staging)?;
        let original_id = manifest.id.clone();

        // Never overwrite an existing indexed project row or root directory on ID collision.
        let exists_count: i64 = db
            .conn()
            .query_row(
                "SELECT COUNT(*) FROM projects_index WHERE id = ?1",
                [&manifest.id],
                |row| row.get(0),
            )
            .unwrap_or(0);
        if exists_count > 0 {
            manifest.id = format!("prj_{}", Uuid::new_v4().simple());
            manifest.updated_at = chrono::Utc::now().to_rfc3339();
            let encoded = serde_json::to_vec_pretty(&manifest)
                .map_err(|e| format!("Failed rewriting restored project manifest id: {e}"))?;
            write_atomic(&resolve_contained_path(&staging, "project.json")?, &encoded)?;
        }

        let target_dir = projects_dir.join(format!(
            "imported_{}.framora",
            &Uuid::new_v4().simple().to_string()[..10]
        ));
        std::fs::rename(&staging, &target_dir)
            .map_err(|e| format!("Failed finalizing imported project folder: {e}"))?;

        let now = chrono::Utc::now().to_rfc3339();
        db.conn()
            .execute(
                "INSERT INTO projects_index (id, title, root_path, schema_version, aspect_ratio, fps_num, fps_den, width, height, active_revision_id, last_opened_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                rusqlite::params![
                    manifest.id,
                    manifest.title,
                    strip_win_verbatim(&target_dir).to_string_lossy().to_string(),
                    manifest.schema_version,
                    manifest.aspect_ratio,
                    manifest.fps_num,
                    manifest.fps_den,
                    manifest.width,
                    manifest.height,
                    manifest.active_revision_id,
                    now,
                    manifest.created_at,
                    now,
                ],
            )
            .map_err(|e| format!("Failed indexing imported project: {e}"))?;
        let _ = db.record_audit(
            "user",
            "project.import_zip",
            &manifest.id,
            &json!({ "originalProjectId": original_id }).to_string(),
        );
        Ok(manifest)
    })();
    if staging.exists() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    res
}

fn select_ffmpeg_profile(width: u32, height: u32) -> &'static str {
    if width == 540 && height == 960 {
        "preview_540x960"
    } else if height > width {
        "shorts_1080x1920"
    } else {
        "youtube_1080p"
    }
}

fn base_worker_limits(max_memory_mb: u64, timeout_ms: u64, allow_gpu: bool) -> WorkerLimits {
    WorkerLimits {
        max_memory_mb,
        max_processes: 12,
        timeout_ms,
        allow_network: false,
        allow_gpu,
    }
}

fn parse_timeline_scenes(manifest: &ProjectManifest, timeline: &Value) -> Vec<TimelineSceneInput> {
    let nodes = timeline
        .get("nodes")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let parsed: Vec<TimelineSceneInput> = nodes
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .collect();
    if !parsed.is_empty() {
        return parsed;
    }
    vec![TimelineSceneInput {
        index: 0,
        duration_sec: 2.5,
        title: manifest.title.clone(),
        body_text: "Approved FRAMORA Studio Project".to_string(),
        engine_id: "python_pillow".to_string(),
        bg_hex: Some("#FAF9F6".to_string()),
        accent_hex: Some("#6244C5".to_string()),
    }]
}

/// Executes an end-to-end local Desktop render strictly on the currently approved revision inside
/// `AppContainerZeroCap` without holding a database lock across worker runs.
pub fn render_project_local_with_cfg(
    data_dir: &Path,
    cfg: &ToolPathsConfig,
    project_root: &Path,
    req: &LocalRenderRequest,
) -> Result<LocalRenderResult, String> {
    let manifest = load_project(project_root)?;
    let Some(revision_id) = manifest.active_revision_id.clone() else {
        return Err(
            "APPROVAL_REQUIRED: Approve at least one script/timeline revision before rendering."
                .to_string(),
        );
    };
    let asset_check = verify_project_assets_integrity(project_root)?;
    if !asset_check.ok {
        return Err(format!(
            "ASSET_INTEGRITY_FAILED: Refusing render with corrupted/missing assets: {}",
            asset_check.errors.join("; ")
        ));
    }
    let live_hash = compute_project_state_hash(project_root)?;
    if live_hash != req.expected_content_hash {
        return Err(
            "STALE_REVISION_HASH: Project changed since preview; refresh approval before rendering."
                .to_string(),
        );
    }

    let timeline = read_json_default(
        &resolve_contained_path(project_root, "graph/timeline.json")?,
        json!({ "nodes": [] }),
    );
    let script = read_json_default(
        &resolve_contained_path(project_root, "scripts/script.json")?,
        json!({}),
    );
    let scenes = parse_timeline_scenes(&manifest, &timeline);
    for s in &scenes {
        if matches!(s.engine_id.as_str(), "hyperframes" | "threejs") {
            return Err(format!(
                "ENGINE_DISABLED: Scene '{}' requests disabled Chromium engine '{}' (GAP-01/GAP-02).",
                s.title, s.engine_id
            ));
        }
    }

    let job_id = format!("rnd_{}", &Uuid::new_v4().simple().to_string()[..10]);
    let journal_dir = strip_win_verbatim(&data_dir.join(".acl-journal"));
    let job_scratch = strip_win_verbatim(&resolve_contained_path(
        project_root,
        &format!("cache/render_{job_id}"),
    )?);
    std::fs::create_dir_all(&job_scratch).map_err(|e| format!("Job scratch error: {e}"))?;

    let result = (|| -> Result<LocalRenderResult, String> {
        let probe_scratch = job_scratch.join("probes");
        std::fs::create_dir_all(&probe_scratch).map_err(|e| e.to_string())?;
        let registry = EngineRegistry::detect_and_probe(cfg, &probe_scratch, Some(&journal_dir));

        let py_rec = registry.require_ready(ENGINE_PYTHON_PILLOW)?;
        let ffmpeg_rec = registry.require_ready(ENGINE_FFMPEG)?;
        let ffprobe_rec = registry.require_ready(ENGINE_FFPROBE)?;
        let py_exe = py_rec
            .binary_path
            .as_ref()
            .ok_or("PYTHON_MISSING: python executable unavailable")?;
        let ffmpeg_bin = ffmpeg_rec
            .binary_path
            .as_ref()
            .ok_or("FFMPEG_MISSING")?
            .to_string_lossy()
            .to_string();
        let ffprobe_bin = ffprobe_rec
            .binary_path
            .as_ref()
            .ok_or("FFPROBE_MISSING")?
            .to_string_lossy()
            .to_string();

        let retry = RetryPolicy::default();
        let narration_text = script
            .get("narrationText")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let mut used_kokoro = false;
        let mut audio_rel: Option<String> = None;

        if !narration_text.is_empty() {
            if let Ok(kokoro_rec) = registry.require_ready(ENGINE_KOKORO) {
                if let Some(ref models_dir) = cfg.models_dir {
                    let kokoro_models = models_dir.join("kokoro");
                    if kokoro_models.join("kokoro-v1.0.onnx").is_file() {
                        let pol_k = registry.build_worker_policy(
                            ENGINE_KOKORO,
                            job_scratch.clone(),
                            None,
                            vec![],
                            Some(journal_dir.clone()),
                        )?;
                        let audio_py = cfg.workers_dir.join("audio-worker").join("audio_worker.py");
                        let job_k = HostMessage::JobStart {
                            protocol_version: WORKER_PROTOCOL_VERSION,
                            job_id: format!("{job_id}-kokoro"),
                            node_id: "kokoro_tts".into(),
                            scratch_dir: job_scratch.to_string_lossy().to_string(),
                            inputs: json!({
                                "mode": "kokoro_tts",
                                "text": narration_text,
                                "voice": "af_bella",
                                "speed": 1.0,
                                "lang": "en-us",
                            }),
                            config: json!({
                                "modelsDir": kokoro_models.to_string_lossy(),
                                "modelFile": "kokoro-v1.0.onnx",
                                "voicesFile": "voices-v1.0.bin",
                                "outputFile": "narration.wav",
                            }),
                            limits: base_worker_limits(1536, 120_000, false),
                        };
                        let rep_k = run_worker_job_supervised(
                            &SupervisedWorkerSpec {
                                executable: py_exe,
                                args: &[audio_py.to_string_lossy().to_string()],
                                policy: &pol_k,
                                tool_path_entries: &kokoro_rec.path_entries,
                                job_msg: &job_k,
                            },
                            Arc::new(AtomicBool::new(false)),
                            &retry,
                            None,
                        )?;
                        if !rep_k.result.is_clean_job_done() {
                            return Err(format!(
                                "Kokoro narration synthesis failed: {}",
                                rep_k.result.stderr_tail
                            ));
                        }
                        used_kokoro = true;
                        audio_rel = Some("narration.wav".to_string());
                    } else if req.require_voiceover {
                        return Err("KOKORO_MODEL_MISSING: Kokoro model files not found".into());
                    }
                } else if req.require_voiceover {
                    return Err("KOKORO_MODEL_MISSING: FRAMORA_MODELS_DIR not configured".into());
                }
            } else if req.require_voiceover {
                registry.require_ready(ENGINE_KOKORO)?;
            }
        }

        let mut legacy_shots = Vec::new();
        let mut ffmpeg_shots = Vec::new();
        let mut used_blender = false;

        for scene in &scenes {
            let shot_file = format!("shot_{:03}.png", scene.index);
            if scene.engine_id == ENGINE_BLENDER {
                let blender_rec = registry.require_ready(ENGINE_BLENDER)?;
                let blender_bin = blender_rec
                    .binary_path
                    .as_ref()
                    .ok_or("BLENDER_MISSING")?
                    .to_string_lossy()
                    .to_string();
                let (pol_b, path_b) = registry.build_blender_worker_policy(
                    job_scratch.clone(),
                    None,
                    vec![],
                    Some(journal_dir.clone()),
                )?;
                let blender_py = cfg
                    .workers_dir
                    .join("blender-worker")
                    .join("blender_worker.py");
                let job_b = HostMessage::JobStart {
                    protocol_version: WORKER_PROTOCOL_VERSION,
                    job_id: format!("{job_id}-bl-{}", scene.index),
                    node_id: format!("blender_{}", scene.index),
                    scratch_dir: job_scratch.to_string_lossy().to_string(),
                    inputs: json!({
                        "renderEngine": "CYCLES",
                        "width": manifest.width,
                        "height": manifest.height,
                        "samples": 8,
                        "titleText": scene.title,
                        "bgColor": [0.980, 0.976, 0.965],
                        "accentColor": [0.384, 0.267, 0.773],
                    }),
                    config: json!({
                        "blenderBin": blender_bin,
                        "outputFile": shot_file,
                    }),
                    limits: base_worker_limits(4096, 240_000, true),
                };
                let rep_b = run_worker_job_supervised(
                    &SupervisedWorkerSpec {
                        executable: py_exe,
                        args: &[blender_py.to_string_lossy().to_string()],
                        policy: &pol_b,
                        tool_path_entries: &path_b,
                        job_msg: &job_b,
                    },
                    Arc::new(AtomicBool::new(false)),
                    &retry,
                    None,
                )?;
                if !rep_b.result.is_clean_job_done() {
                    return Err(format!(
                        "Blender render failed on scene '{}': {}",
                        scene.title, rep_b.result.stderr_tail
                    ));
                }
                used_blender = true;
            } else {
                legacy_shots.push(json!({
                    "index": scene.index,
                    "file": shot_file,
                    "duration": scene.duration_sec,
                    "width": manifest.width,
                    "height": manifest.height,
                    "styleName": "FRAMORA",
                    "text": format!("{} — {}", scene.title, scene.body_text),
                    "palette": [
                        scene.bg_hex.as_deref().unwrap_or("#FAF9F6"),
                        "#F5F4F0"
                    ],
                    "accent": scene.accent_hex.as_deref().unwrap_or("#6244C5"),
                    "ink": "#262624"
                }));
            }
            ffmpeg_shots.push(json!({ "file": shot_file, "duration": scene.duration_sec }));
        }

        if !legacy_shots.is_empty() {
            let pol_py = registry.build_worker_policy(
                ENGINE_PYTHON_PILLOW,
                job_scratch.clone(),
                None,
                vec![],
                Some(journal_dir.clone()),
            )?;
            let legacy_py = cfg
                .workers_dir
                .join("legacy-worker")
                .join("legacy_worker.py");
            let job_py = HostMessage::JobStart {
                protocol_version: WORKER_PROTOCOL_VERSION,
                job_id: format!("{job_id}-legacy"),
                node_id: "legacy_cards".into(),
                scratch_dir: job_scratch.to_string_lossy().to_string(),
                inputs: json!({ "shots": legacy_shots }),
                config: json!({}),
                limits: base_worker_limits(1024, 60_000, false),
            };
            let rep_py = run_worker_job_supervised(
                &SupervisedWorkerSpec {
                    executable: py_exe,
                    args: &[legacy_py.to_string_lossy().to_string()],
                    policy: &pol_py,
                    tool_path_entries: &py_rec.path_entries,
                    job_msg: &job_py,
                },
                Arc::new(AtomicBool::new(false)),
                &retry,
                None,
            )?;
            if !rep_py.result.is_clean_job_done() {
                return Err(format!(
                    "Python/Pillow card render failed: {}",
                    rep_py.result.stderr_tail
                ));
            }
        }

        // Compose final MP4 + full QA inside AppContainerZeroCap
        let (pol_ff, path_ff) = registry.build_ffmpeg_worker_policy(
            job_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )?;
        let hw = detect_hardware_profile();
        let profile_id = select_ffmpeg_profile(manifest.width, manifest.height);
        let plan = registry.resolve_profile_plan(profile_id, req.allow_hardware, &hw)?;
        let ffmpeg_py = cfg
            .workers_dir
            .join("ffmpeg-worker")
            .join("ffmpeg_worker.py");
        let mut ff_inputs = json!({ "mode": "shots", "shots": ffmpeg_shots });
        if let Some(aud) = audio_rel {
            ff_inputs
                .as_object_mut()
                .unwrap()
                .insert("audioFile".into(), json!(aud));
        }

        let job_ff = HostMessage::JobStart {
            protocol_version: WORKER_PROTOCOL_VERSION,
            job_id: format!("{job_id}-compose"),
            node_id: "ffmpeg_compose".into(),
            scratch_dir: job_scratch.to_string_lossy().to_string(),
            inputs: ff_inputs,
            config: json!({
                "ffmpegBin": ffmpeg_bin,
                "ffprobeBin": ffprobe_bin,
                "profileId": profile_id,
                "allowHardware": req.allow_hardware,
                "threads": plan.ffmpeg_threads,
                "preset": plan.cpu_preset,
                "outputFile": "render_out.mp4",
                "qaFile": "render_qa.json",
            }),
            limits: base_worker_limits(2048, 180_000, false),
        };
        let rep_ff = run_worker_job_supervised(
            &SupervisedWorkerSpec {
                executable: py_exe,
                args: &[ffmpeg_py.to_string_lossy().to_string()],
                policy: &pol_ff,
                tool_path_entries: &path_ff,
                job_msg: &job_ff,
            },
            Arc::new(AtomicBool::new(false)),
            &retry,
            None,
        )?;
        if !rep_ff.result.is_clean_job_done() {
            return Err(format!(
                "FFmpeg assembly/QA failed inside AppContainerZeroCap: {}",
                rep_ff.result.stderr_tail
            ));
        }

        let qa_raw = std::fs::read_to_string(job_scratch.join("render_qa.json"))
            .map_err(|e| format!("Missing QA output: {e}"))?;
        let qa_report = serde_json::from_str::<QaReport>(&qa_raw)
            .map_err(|e| format!("Invalid QA JSON: {e}"))?
            .evaluate();
        if !qa_report.overall_pass || !qa_report.full_decode_pass {
            return Err(
                "RENDER_QA_FAILED: Video did not pass mandatory FFprobe/decode QA checks.".into(),
            );
        }

        let out_rel = format!("outputs/{job_id}.mp4");
        let qa_rel = format!("outputs/{job_id}_qa.json");
        let out_dest = resolve_contained_path(project_root, &out_rel)?;
        let qa_dest = resolve_contained_path(project_root, &qa_rel)?;
        std::fs::copy(job_scratch.join("render_out.mp4"), &out_dest)
            .map_err(|e| format!("Failed saving final MP4: {e}"))?;
        write_atomic(
            &qa_dest,
            serde_json::to_vec_pretty(&qa_report)
                .map_err(|e| e.to_string())?
                .as_slice(),
        )?;

        Ok(LocalRenderResult {
            job_id,
            revision_id,
            output_rel_path: out_rel,
            output_full_path: strip_win_verbatim(&out_dest).to_string_lossy().to_string(),
            qa_report,
            used_kokoro,
            used_blender,
        })
    })();

    let _ = std::fs::remove_dir_all(&job_scratch);
    result
}

pub fn render_project_local(
    data_dir: &Path,
    resource_dir: Option<&Path>,
    db: &LocalDatabase,
    tool_manager: &ToolManager,
    project_root: &Path,
    req: &LocalRenderRequest,
) -> Result<LocalRenderResult, String> {
    let cfg = resolve_runtime_paths(data_dir, resource_dir, db, tool_manager);
    let out = render_project_local_with_cfg(data_dir, &cfg, project_root, req)?;
    let _ = db.record_audit(
        "worker",
        "project.render",
        &req.project_id,
        &json!({
            "jobId": out.job_id,
            "revisionId": out.revision_id,
            "sha256": out.qa_report.sha256
        })
        .to_string(),
    );
    Ok(out)
}

/// Runs vision + optional Whisper STT analysis inside `AppContainerZeroCap` without holding a DB lock.
pub fn reverse_analyze_local_video_with_cfg(
    data_dir: &Path,
    cfg: &ToolPathsConfig,
    project_root: &Path,
    asset: AssetRecord,
) -> Result<ReverseAnalyzeResult, String> {
    let job_id = format!("rev_az_{}", &Uuid::new_v4().simple().to_string()[..10]);
    let journal_dir = strip_win_verbatim(&data_dir.join(".acl-journal"));
    let job_scratch = strip_win_verbatim(&resolve_contained_path(
        project_root,
        &format!("cache/rev_{job_id}"),
    )?);
    std::fs::create_dir_all(&job_scratch).map_err(|e| format!("Reverse scratch error: {e}"))?;

    let res = (|| -> Result<ReverseAnalyzeResult, String> {
        let probe_scratch = job_scratch.join("probes");
        std::fs::create_dir_all(&probe_scratch).map_err(|e| e.to_string())?;
        let registry = EngineRegistry::detect_and_probe(cfg, &probe_scratch, Some(&journal_dir));
        let py_rec = registry.require_ready(ENGINE_PYTHON_PILLOW)?;
        let _ = registry.require_ready(ENGINE_OPENCV)?;
        let py_exe = py_rec
            .binary_path
            .as_ref()
            .ok_or("PYTHON_MISSING: python executable unavailable")?;

        let input_src = resolve_contained_path(project_root, &asset.stored_rel_path)?;
        let scratch_video_name = format!("input.{}", asset.ext);
        std::fs::copy(&input_src, job_scratch.join(&scratch_video_name))
            .map_err(|e| format!("Failed staging video into job scratch: {e}"))?;

        let retry = RetryPolicy::default();
        let extra_py_strs: Vec<String> = cfg
            .python_extra_dirs
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect();

        let pol_v = registry.build_worker_policy(
            ENGINE_OPENCV,
            job_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )?;
        let vision_py = cfg
            .workers_dir
            .join("vision-worker")
            .join("vision_worker.py");
        let job_v = HostMessage::JobStart {
            protocol_version: WORKER_PROTOCOL_VERSION,
            job_id: format!("{job_id}-vision"),
            node_id: "vision".into(),
            scratch_dir: job_scratch.to_string_lossy().to_string(),
            inputs: json!({ "videoFile": scratch_video_name, "sceneThreshold": 15.0, "minSceneLenFrames": 10 }),
            config: json!({ "extraPythonDirs": extra_py_strs, "outputFile": "vision_report.json" }),
            limits: base_worker_limits(1536, 120_000, false),
        };
        let rep_v = run_worker_job_supervised(
            &SupervisedWorkerSpec {
                executable: py_exe,
                args: &[vision_py.to_string_lossy().to_string()],
                policy: &pol_v,
                tool_path_entries: &py_rec.path_entries,
                job_msg: &job_v,
            },
            Arc::new(AtomicBool::new(false)),
            &retry,
            None,
        )?;
        if !rep_v.result.is_clean_job_done() {
            return Err(format!(
                "Vision analysis failed: {}",
                rep_v.result.stderr_tail
            ));
        }
        let vision_report: Value = serde_json::from_str(
            &std::fs::read_to_string(job_scratch.join("vision_report.json"))
                .map_err(|e| format!("Vision report missing: {e}"))?,
        )
        .map_err(|e| format!("Vision report invalid JSON: {e}"))?;

        let mut transcript_report: Option<Value> = None;
        if registry.require_ready(ENGINE_FASTER_WHISPER).is_ok() {
            if let Some(ref models_dir) = cfg.models_dir {
                if models_dir
                    .join("faster-whisper-base")
                    .join("model.bin")
                    .is_file()
                {
                    let pol_w = registry.build_worker_policy(
                        ENGINE_FASTER_WHISPER,
                        job_scratch.clone(),
                        None,
                        vec![],
                        Some(journal_dir.clone()),
                    )?;
                    let audio_py = cfg.workers_dir.join("audio-worker").join("audio_worker.py");
                    let job_w = HostMessage::JobStart {
                        protocol_version: WORKER_PROTOCOL_VERSION,
                        job_id: format!("{job_id}-whisper"),
                        node_id: "whisper".into(),
                        scratch_dir: job_scratch.to_string_lossy().to_string(),
                        inputs: json!({ "mode": "faster_whisper_stt", "audioFile": scratch_video_name }),
                        config: json!({
                            "modelsDir": models_dir.to_string_lossy(),
                            "modelSubdir": "faster-whisper-base",
                            "outputFile": "transcript.json"
                        }),
                        limits: base_worker_limits(2048, 120_000, false),
                    };
                    if let Ok(rep_w) = run_worker_job_supervised(
                        &SupervisedWorkerSpec {
                            executable: py_exe,
                            args: &[audio_py.to_string_lossy().to_string()],
                            policy: &pol_w,
                            tool_path_entries: &py_rec.path_entries,
                            job_msg: &job_w,
                        },
                        Arc::new(AtomicBool::new(false)),
                        &retry,
                        None,
                    ) {
                        if rep_w.result.is_clean_job_done() {
                            transcript_report =
                                std::fs::read_to_string(job_scratch.join("transcript.json"))
                                    .ok()
                                    .and_then(|s| serde_json::from_str(&s).ok());
                        }
                    }
                }
            }
        }

        let report_rel = format!("qa/{job_id}_reverse.json");
        let report_dest = resolve_contained_path(project_root, &report_rel)?;
        let bundle = json!({
            "jobId": job_id,
            "asset": asset,
            "vision": vision_report,
            "transcript": transcript_report,
        });
        write_atomic(
            &report_dest,
            serde_json::to_vec_pretty(&bundle)
                .map_err(|e| e.to_string())?
                .as_slice(),
        )?;

        Ok(ReverseAnalyzeResult {
            job_id,
            asset,
            vision_report,
            transcript_report,
            report_rel_path: report_rel,
        })
    })();

    let _ = std::fs::remove_dir_all(&job_scratch);
    res
}

/// Reverse-analyzes a **user-supplied local video file** inside `AppContainerZeroCap`.
/// Strictly rejects URLs or social media downloaders (`DOWNLOADER_FORBIDDEN`).
pub fn reverse_analyze_local_video(
    data_dir: &Path,
    resource_dir: Option<&Path>,
    db: &LocalDatabase,
    tool_manager: &ToolManager,
    project_root: &Path,
    project_id: &str,
    local_video_path: &str,
) -> Result<ReverseAnalyzeResult, String> {
    let asset = import_local_asset_file(
        project_root,
        db,
        project_id,
        local_video_path,
        "reverse_reference",
        true,
    )?;
    let cfg = resolve_runtime_paths(data_dir, resource_dir, db, tool_manager);
    reverse_analyze_local_video_with_cfg(data_dir, &cfg, project_root, asset)
}

#[cfg(test)]
mod tests {
    use super::*;
    use framora_core::project::create_project;

    #[test]
    fn rejects_unapproved_render_chromium_engines_and_url_downloaders() {
        let tmp = tempfile::tempdir().unwrap();
        let db = LocalDatabase::open_in_memory().unwrap();
        let tool_mgr = ToolManager::new(framora_tools::manager::ToolManagerConfig::new(
            tmp.path().join("tools"),
            None,
        ));
        let (proj_root, manifest) =
            create_project(tmp.path(), "Guard Test", "9:16", 540, 960, 30, 1).unwrap();
        let h = compute_project_state_hash(&proj_root).unwrap();

        let unapproved = render_project_local(
            tmp.path(),
            None,
            &db,
            &tool_mgr,
            &proj_root,
            &LocalRenderRequest {
                project_id: manifest.id.clone(),
                expected_content_hash: h,
                require_voiceover: false,
                allow_hardware: false,
            },
        )
        .unwrap_err();
        assert!(unapproved.contains("APPROVAL_REQUIRED"), "{unapproved}");

        let dl_err = reverse_analyze_local_video(
            tmp.path(),
            None,
            &db,
            &tool_mgr,
            &proj_root,
            &manifest.id,
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        )
        .unwrap_err();
        assert!(dl_err.contains("DOWNLOADER_FORBIDDEN"), "{dl_err}");
    }
}
