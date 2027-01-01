use crate::desktop_runtime::{
    export_project_to_managed_zip, handle_autosave_recovery, import_local_asset_file_scoped,
    import_project_from_zip, load_project_bundle, probe_capabilities_with_cfg,
    render_project_local_with_cfg, resolve_runtime_paths_from_installed,
    reverse_analyze_local_video_with_cfg, save_project_autosave_draft, sync_project_index_row,
    update_project_metadata_synced, verify_project_integrity_report, AssetScopeDirs,
    DesktopCapabilitiesReport, LocalRenderRequest, LocalRenderResult, ProjectMetadataUpdate,
    ProjectOpenBundle, ReverseAnalyzeResult,
};
use crate::keychain::KeychainStore;
use crate::logging::{read_redacted_log_tail, scrub_secrets};
use crate::settings::{save_settings_atomic, DesktopSettings};
use crate::startup::{FrontendStartupReport, StartupMetricsSnapshot, StartupTracker};
use framora_core::assets::{AssetIntegrityReport, AssetRecord};
use framora_core::db::LocalDatabase;
use framora_core::disk::{compute_project_disk_usage, purge_project_cache, ProjectDiskUsage};
use framora_core::path_guard::is_reparse_or_symlink;
use framora_core::project::{create_project, ProjectManifest};
use framora_core::recovery::{create_backup_snapshot, AutosaveDraft};
use framora_skills::catalog::{curated_skills, CuratedSkillSpec};
use framora_skills::manager::{
    InstalledSkillRecord, SkillActor, SkillInstallApprovalReceipt, SkillInstallPreview,
    SkillManager, SkillTriggerSource,
};
use framora_skills::patch::{
    approve_and_apply_patch, preview_patch, rollback_patch, AiPatchProposal, AppliedPatchResult,
    PatchApprovalSubmission, PatchDryRunPreview,
};
use framora_tools::catalog::{curated_catalog, CatalogToolSpec};
use framora_tools::manager::{
    InstallApprovalReceipt, InstallPreview, InstalledToolRecord, ToolManager,
};
use framora_tools::validator::{InstallActor, InstallTriggerSource};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

pub struct AppState {
    pub data_dir: PathBuf,
    pub projects_dir: PathBuf,
    pub settings_path: PathBuf,
    pub log_dir: PathBuf,
    pub resource_dir: Mutex<Option<PathBuf>>,
    pub db: Mutex<LocalDatabase>,
    pub settings: Mutex<DesktopSettings>,
    pub keychain: Box<dyn KeychainStore>,
    pub tool_manager: ToolManager,
    pub skill_manager: SkillManager,
    pub engine_cache: Mutex<Option<DesktopCapabilitiesReport>>,
    pub startup: Arc<StartupTracker>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectRequest {
    pub title: String,
    pub aspect_ratio: String,
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub title: String,
    pub aspect_ratio: String,
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub active_revision_id: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub product_name: &'static str,
    pub version: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
    pub is_desktop: bool,
    pub phase_status: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkPayload {
    pub kind: String,
    pub state: Option<String>,
    pub has_code: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignInRequest {
    pub state: String,
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsBundle {
    pub generated_at: String,
    pub app: AppInfo,
    pub telemetry_opt_in: bool,
    pub redacted_log_tail: String,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        product_name: "FRAMORA",
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        is_desktop: true,
        phase_status: "shell-v1",
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<DesktopSettings, String> {
    state
        .settings
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Settings lock poisoned".to_string())
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    next: DesktopSettings,
) -> Result<DesktopSettings, String> {
    save_settings_atomic(&state.settings_path, &next)?;
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    *guard = next.clone();
    tracing::info!(
        update_channel = %next.update_channel,
        advanced_tools_enabled = next.advanced_tools_enabled,
        "desktop settings updated"
    );
    Ok(next)
}

#[tauri::command]
pub fn keychain_set(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    state.keychain.set_secret(&key, &value)?;
    tracing::info!(key = %key, "keychain secret stored");
    Ok(())
}

#[tauri::command]
pub fn keychain_has(state: State<'_, AppState>, key: String) -> Result<bool, String> {
    state.keychain.has_secret(&key)
}

#[tauri::command]
pub fn keychain_delete(state: State<'_, AppState>, key: String) -> Result<(), String> {
    state.keychain.delete_secret(&key)?;
    tracing::info!(key = %key, "keychain secret deleted");
    Ok(())
}

/// Opens the system browser strictly on the configured allowlisted cloud origin for OAuth sign-in.
/// Never accepts arbitrary URLs from the webview.
#[tauri::command]
pub fn open_system_browser_signin(
    app: AppHandle,
    state: State<'_, AppState>,
    req: SignInRequest,
) -> Result<(), String> {
    if req.state.len() < 16
        || req.state.len() > 256
        || !req
            .state
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err("Invalid OAuth state parameter".to_string());
    }
    let origin = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .cloud_api_origin
        .clone()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "Cloud API origin is not configured; desktop sign-in is disabled until a domain is configured."
                .to_string()
        })?;

    let mut url = Url::parse(&origin).map_err(|_| "Configured origin is invalid".to_string())?;
    let safe_path = match req.path.as_deref() {
        Some("/signin") | Some("/signup") | Some("/auth/desktop") => req.path.unwrap(),
        None => "/signin".to_string(),
        Some(_) => return Err("Unsupported sign-in path".to_string()),
    };
    url.set_path(&safe_path);
    url.query_pairs_mut()
        .append_pair("client", "desktop")
        .append_pair("redirect_uri", "framora://auth/callback")
        .append_pair("state", &req.state);

    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|e| format!("Could not open system browser: {e}"))?;
    tracing::info!(path = %safe_path, "opened system browser for desktop sign-in");
    Ok(())
}

#[tauri::command]
pub fn log_frontend_event(level: String, message: String) -> Result<(), String> {
    let scrubbed = scrub_secrets(&message);
    match level.as_str() {
        "error" => tracing::error!(source = "webview", "{scrubbed}"),
        "warn" => tracing::warn!(source = "webview", "{scrubbed}"),
        _ => tracing::info!(source = "webview", "{scrubbed}"),
    }
    Ok(())
}

#[tauri::command]
pub fn export_redacted_diagnostics(
    state: State<'_, AppState>,
) -> Result<DiagnosticsBundle, String> {
    let telemetry_opt_in = state
        .settings
        .lock()
        .map(|s| s.telemetry_opt_in)
        .unwrap_or(false);
    Ok(DiagnosticsBundle {
        generated_at: chrono::Utc::now().to_rfc3339(),
        app: app_info(),
        telemetry_opt_in,
        redacted_log_tail: read_redacted_log_tail(&state.log_dir, 32 * 1024),
    })
}

fn validate_project_id(project_id: &str) -> Result<(), String> {
    if project_id.len() < 4
        || project_id.len() > 120
        || !project_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err(
            "INVALID_PROJECT_ID: Project identifier contains unsafe characters".to_string(),
        );
    }
    Ok(())
}

/// Looks up a registered project's root path strictly by ID from SQLite and enforces
/// containment inside `state.projects_dir` — never accepts raw filesystem paths from the webview.
fn lookup_project_root(state: &State<'_, AppState>, project_id: &str) -> Result<PathBuf, String> {
    validate_project_id(project_id)?;
    let raw_path = {
        let db = state
            .db
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        db.conn()
            .query_row(
                "SELECT root_path FROM projects_index WHERE id = ?1",
                [project_id],
                |row| row.get::<_, String>(0),
            )
            .map(PathBuf::from)
            .map_err(|_| format!("Project '{project_id}' not found"))?
    };

    if is_reparse_or_symlink(&raw_path).unwrap_or(true) {
        return Err(
            "PROJECT_ISOLATION_VIOLATION: Project root is missing or a symlink/reparse point"
                .to_string(),
        );
    }
    let canon_projects = std::fs::canonicalize(&state.projects_dir)
        .map_err(|e| format!("Projects directory invalid: {e}"))?;
    let canon_root =
        std::fs::canonicalize(&raw_path).map_err(|e| format!("Project root inaccessible: {e}"))?;
    if !canon_root.starts_with(&canon_projects) || canon_root == canon_projects {
        return Err(
            "PROJECT_ISOLATION_VIOLATION: Project root escapes workspace projects directory"
                .to_string(),
        );
    }
    Ok(canon_root)
}

#[tauri::command]
pub fn project_create(
    state: State<'_, AppState>,
    req: CreateProjectRequest,
) -> Result<ProjectManifest, String> {
    std::fs::create_dir_all(&state.projects_dir)
        .map_err(|e| format!("Failed creating projects directory: {e}"))?;
    let (root, manifest) = create_project(
        &state.projects_dir,
        &req.title,
        &req.aspect_ratio,
        req.width,
        req.height,
        req.fps_num,
        req.fps_den,
    )?;
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    db.conn()
        .execute(
            "INSERT INTO projects_index (id, title, root_path, schema_version, aspect_ratio, fps_num, fps_den, width, height, active_revision_id, last_opened_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            rusqlite::params![
                manifest.id,
                manifest.title,
                root.to_string_lossy().to_string(),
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
        .map_err(|e| format!("Failed indexing project in SQLite: {e}"))?;
    let _ = db.record_audit("user", "project.create", &manifest.id, "{}");
    Ok(manifest)
}

#[tauri::command]
pub fn project_list(state: State<'_, AppState>) -> Result<Vec<ProjectSummary>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    let mut stmt = db
        .conn()
        .prepare(
            "SELECT id, title, aspect_ratio, width, height, fps_num, fps_den, active_revision_id, updated_at
             FROM projects_index ORDER BY updated_at DESC LIMIT 200",
        )
        .map_err(|e| format!("Project list query failed: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ProjectSummary {
                id: row.get(0)?,
                title: row.get(1)?,
                aspect_ratio: row.get(2)?,
                width: row.get(3)?,
                height: row.get(4)?,
                fps_num: row.get(5)?,
                fps_den: row.get(6)?,
                active_revision_id: row.get(7)?,
                updated_at: row.get(8)?,
            })
        })
        .map_err(|e| format!("Project list map failed: {e}"))?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| format!("Project row error: {e}"))?);
    }
    Ok(out)
}

#[tauri::command]
pub fn project_disk_usage(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ProjectDiskUsage, String> {
    let root = lookup_project_root(&state, &project_id)?;
    compute_project_disk_usage(&root)
}

#[tauri::command]
pub fn project_purge_cache(state: State<'_, AppState>, project_id: String) -> Result<u64, String> {
    let root = lookup_project_root(&state, &project_id)?;
    let freed = purge_project_cache(&root)?;
    if let Ok(db) = state.db.lock() {
        let _ = db.record_audit(
            "user",
            "project.cache_purge",
            &project_id,
            &format!("{{\"freedBytes\":{freed}}}"),
        );
    }
    Ok(freed)
}

#[tauri::command]
pub fn project_create_backup(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<String, String> {
    let root = lookup_project_root(&state, &project_id)?;
    let dir = create_backup_snapshot(&root)?;
    let name = dir
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    Ok(name)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatusReport {
    pub enabled: bool,
    pub configured_origin: Option<String>,
    pub channel: String,
    pub message: String,
}

#[tauri::command]
pub fn update_status(state: State<'_, AppState>) -> Result<UpdateStatusReport, String> {
    let s = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    let origin = s
        .update_feed_origin
        .as_ref()
        .map(|o| o.trim().to_string())
        .filter(|o| !o.is_empty());
    let enabled = s.auto_check_updates && origin.is_some();
    let message = match (&origin, s.auto_check_updates) {
        (None, _) => {
            "Auto-updates are disabled because no update feed domain is configured."
                .to_string()
        }
        (Some(_), false) => {
            "Update feed is configured, and automatic checks are currently paused by user preference."
                .to_string()
        }
        (Some(url), true) => format!("Update checks configured for {url} ({}).", s.update_channel),
    };
    Ok(UpdateStatusReport {
        enabled,
        configured_origin: origin,
        channel: s.update_channel.clone(),
        message,
    })
}

#[tauri::command]
pub fn tools_list_catalog() -> Vec<CatalogToolSpec> {
    curated_catalog()
}

#[tauri::command]
pub fn tools_list_installed(
    state: State<'_, AppState>,
) -> Result<Vec<InstalledToolRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state.tool_manager.list_installed(&db)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorePreviewRequest {
    pub tool_id: String,
    pub trigger_source: InstallTriggerSource,
    #[serde(default)]
    pub actor: Option<InstallActor>,
    #[serde(default)]
    pub source_url_override: Option<String>,
    #[serde(default)]
    pub expected_sha256_override: Option<String>,
    #[serde(default)]
    pub is_update: bool,
}

#[tauri::command]
pub fn tools_preview_store_install(
    state: State<'_, AppState>,
    req: StorePreviewRequest,
) -> Result<InstallPreview, String> {
    let actor = req.actor.unwrap_or(InstallActor::HumanUser);
    state.tool_manager.preview_store_install(
        &req.tool_id,
        req.trigger_source,
        actor,
        req.source_url_override.as_deref(),
        req.expected_sha256_override.as_deref(),
        req.is_update,
    )
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandPreviewRequest {
    pub raw_command: String,
    pub trigger_source: InstallTriggerSource,
    #[serde(default)]
    pub actor: Option<InstallActor>,
}

#[tauri::command]
pub fn tools_preview_command_install(
    state: State<'_, AppState>,
    req: CommandPreviewRequest,
) -> Result<InstallPreview, String> {
    let advanced_enabled = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .advanced_tools_enabled;
    let actor = req.actor.unwrap_or(InstallActor::HumanUser);
    state.tool_manager.preview_command_install(
        &req.raw_command,
        req.trigger_source,
        actor,
        advanced_enabled,
    )
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovePreviewRequest {
    pub preview_id: String,
    pub trigger_source: InstallTriggerSource,
    #[serde(default)]
    pub actor: Option<InstallActor>,
}

#[tauri::command]
pub fn tools_approve_preview(
    state: State<'_, AppState>,
    req: ApprovePreviewRequest,
) -> Result<InstallApprovalReceipt, String> {
    let advanced_enabled = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .advanced_tools_enabled;
    let actor = req.actor.unwrap_or(InstallActor::HumanUser);
    state
        .tool_manager
        .approve_preview(&req.preview_id, actor, req.trigger_source, advanced_enabled)
}

#[tauri::command]
pub fn tools_execute_install(
    state: State<'_, AppState>,
    receipt: InstallApprovalReceipt,
) -> Result<InstalledToolRecord, String> {
    let advanced_enabled = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .advanced_tools_enabled;
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state
        .tool_manager
        .execute_install(&db, &receipt, advanced_enabled)
}

#[tauri::command]
pub fn tools_uninstall(
    state: State<'_, AppState>,
    tool_id: String,
    version: String,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state.tool_manager.uninstall_tool(&db, &tool_id, &version)
}

#[tauri::command]
pub fn tools_revoke(
    state: State<'_, AppState>,
    tool_id: String,
    version: Option<String>,
    reason: String,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state
        .tool_manager
        .revoke_tool(&db, &tool_id, version.as_deref(), &reason)
}

#[tauri::command]
pub fn tools_read_install_log(
    state: State<'_, AppState>,
    tool_id: String,
    version: String,
) -> Result<String, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    let rec = state
        .tool_manager
        .list_installed(&db)?
        .into_iter()
        .find(|r| r.tool_id == tool_id && r.version == version)
        .ok_or_else(|| format!("Installed tool {tool_id}@{version} not found"))?;
    let Some(log_path) = rec.install_log_path else {
        return Ok(String::new());
    };
    let logs_canon = std::fs::canonicalize(state.tool_manager.logs_root())
        .map_err(|e| format!("Logs root invalid: {e}"))?;
    let log_canon =
        std::fs::canonicalize(&log_path).map_err(|e| format!("Install log invalid: {e}"))?;
    if !log_canon.starts_with(&logs_canon) {
        return Err("Refusing to read log outside tools/logs root".to_string());
    }
    let raw = std::fs::read_to_string(&log_canon).map_err(|e| format!("Read log failed: {e}"))?;
    Ok(scrub_secrets(&raw))
}

#[tauri::command]
pub async fn desktop_capabilities(
    state: State<'_, AppState>,
    force_probe: Option<bool>,
) -> Result<DesktopCapabilitiesReport, String> {
    if !force_probe.unwrap_or(false) {
        if let Ok(guard) = state.engine_cache.lock() {
            if let Some(ref cached) = *guard {
                return Ok(cached.clone());
            }
        }
    }
    let installed = {
        let db = state
            .db
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        state.tool_manager.list_installed(&db)?
    };
    let res_dir = state.resource_dir.lock().ok().and_then(|g| g.clone());
    let data_dir = state.data_dir.clone();
    let cfg = resolve_runtime_paths_from_installed(&data_dir, res_dir.as_deref(), &installed);

    let report =
        tauri::async_runtime::spawn_blocking(move || probe_capabilities_with_cfg(&data_dir, &cfg))
            .await
            .map_err(|e| format!("Capabilities probe task failed: {e}"))?;

    if let Ok(mut guard) = state.engine_cache.lock() {
        *guard = Some(report.clone());
    }
    Ok(report)
}

#[tauri::command]
pub fn project_open(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<ProjectOpenBundle, String> {
    let root = lookup_project_root(&state, &project_id)?;
    load_project_bundle(&root)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProjectMetadataRequest {
    pub project_id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub aspect_ratio: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub fps_num: Option<u32>,
    #[serde(default)]
    pub fps_den: Option<u32>,
}

#[tauri::command]
pub fn project_update_metadata(
    state: State<'_, AppState>,
    req: UpdateProjectMetadataRequest,
) -> Result<ProjectManifest, String> {
    let root = lookup_project_root(&state, &req.project_id)?;
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    update_project_metadata_synced(
        &root,
        &db,
        ProjectMetadataUpdate {
            title: req.title.as_deref(),
            aspect_ratio: req.aspect_ratio.as_deref(),
            width: req.width,
            height: req.height,
            fps_num: req.fps_num,
            fps_den: req.fps_den,
        },
    )
}

#[tauri::command]
pub fn project_save_autosave(
    state: State<'_, AppState>,
    project_id: String,
    payload: serde_json::Value,
) -> Result<AutosaveDraft, String> {
    let root = lookup_project_root(&state, &project_id)?;
    save_project_autosave_draft(&root, payload)
}

#[tauri::command]
pub fn project_verify_integrity(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<AssetIntegrityReport, String> {
    let root = lookup_project_root(&state, &project_id)?;
    verify_project_integrity_report(&root)
}

#[tauri::command]
pub fn project_recover_autosave(
    state: State<'_, AppState>,
    project_id: String,
    clear: Option<bool>,
) -> Result<Option<AutosaveDraft>, String> {
    let root = lookup_project_root(&state, &project_id)?;
    handle_autosave_recovery(&root, clear.unwrap_or(false))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAssetRequest {
    pub project_id: String,
    pub source_file_path: String,
    pub role: String,
    pub rights_confirmed: bool,
}

#[tauri::command]
pub fn project_import_asset(
    state: State<'_, AppState>,
    req: ImportAssetRequest,
) -> Result<AssetRecord, String> {
    let root = lookup_project_root(&state, &req.project_id)?;
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    import_local_asset_file_scoped(
        AssetScopeDirs {
            data_dir: Some(&state.data_dir),
            projects_dir: Some(&state.projects_dir),
        },
        &root,
        &db,
        &req.project_id,
        &req.source_file_path,
        &req.role,
        req.rights_confirmed,
    )
}

#[tauri::command]
pub fn project_export_zip(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<String, String> {
    let root = lookup_project_root(&state, &project_id)?;
    let manifest = framora_core::project::load_project(&root)?;
    let out = export_project_to_managed_zip(&state.projects_dir, &root, &manifest)?;
    Ok(out.to_string_lossy().to_string())
}

#[tauri::command]
pub fn project_import_zip(
    state: State<'_, AppState>,
    zip_path: String,
) -> Result<ProjectManifest, String> {
    let trimmed = zip_path.trim();
    if trimmed.contains("://") {
        return Err("DOWNLOADER_FORBIDDEN: Provide a local .framora.zip file path".to_string());
    }
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    import_project_from_zip(&state.projects_dir, &db, std::path::Path::new(trimmed))
}

#[tauri::command]
pub fn skills_list_curated() -> Vec<CuratedSkillSpec> {
    curated_skills()
}

#[tauri::command]
pub fn skills_list_installed(
    state: State<'_, AppState>,
) -> Result<Vec<InstalledSkillRecord>, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state.skill_manager.list_installed_skills(&db)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier2SkillPreviewRequest {
    pub archive_path: String,
    pub expected_sha256: String,
    pub trigger_source: SkillTriggerSource,
    #[serde(default)]
    pub actor: Option<SkillActor>,
    #[serde(default)]
    pub is_update: bool,
}

#[tauri::command]
pub fn skills_preview_tier2_install(
    state: State<'_, AppState>,
    req: Tier2SkillPreviewRequest,
) -> Result<SkillInstallPreview, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state.skill_manager.preview_tier2_install(
        &db,
        std::path::Path::new(req.archive_path.trim()),
        &req.expected_sha256,
        req.trigger_source,
        req.actor.unwrap_or(SkillActor::HumanUser),
        req.is_update,
    )
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tier2SkillApproveRequest {
    pub preview_id: String,
    pub accepted_unverified_warning: bool,
    #[serde(default)]
    pub actor: Option<SkillActor>,
}

#[tauri::command]
pub fn skills_approve_tier2_install(
    state: State<'_, AppState>,
    req: Tier2SkillApproveRequest,
) -> Result<SkillInstallApprovalReceipt, String> {
    state.skill_manager.approve_tier2_install(
        &req.preview_id,
        req.actor.unwrap_or(SkillActor::HumanUser),
        req.accepted_unverified_warning,
    )
}

#[tauri::command]
pub fn skills_execute_tier2_install(
    state: State<'_, AppState>,
    receipt: SkillInstallApprovalReceipt,
) -> Result<InstalledSkillRecord, String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state.skill_manager.execute_tier2_install(&db, &receipt)
}

#[tauri::command]
pub fn skills_revoke(
    state: State<'_, AppState>,
    skill_id: String,
    reason: String,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state.skill_manager.revoke_skill(&db, &skill_id, &reason)
}

#[tauri::command]
pub fn skills_uninstall(
    state: State<'_, AppState>,
    skill_id: String,
    version: String,
) -> Result<(), String> {
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    state
        .skill_manager
        .uninstall_skill(&db, &skill_id, &version)
}

#[tauri::command]
pub fn skills_preview_patch(
    state: State<'_, AppState>,
    project_id: String,
    proposal: AiPatchProposal,
) -> Result<PatchDryRunPreview, String> {
    let root = lookup_project_root(&state, &project_id)?;
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    preview_patch(&root, &db, &proposal)
}

#[tauri::command]
pub fn skills_approve_and_apply_patch(
    state: State<'_, AppState>,
    project_id: String,
    submission: PatchApprovalSubmission,
) -> Result<AppliedPatchResult, String> {
    let root = lookup_project_root(&state, &project_id)?;
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    let res = approve_and_apply_patch(&root, &db, &submission, false)?;
    let manifest_after = framora_core::project::load_project(&root)?;
    sync_project_index_row(&db, &root, &manifest_after)?;
    Ok(res)
}

#[tauri::command]
pub fn skills_rollback_patch(
    state: State<'_, AppState>,
    project_id: String,
    target_revision_id: String,
    actor: Option<SkillActor>,
) -> Result<AppliedPatchResult, String> {
    let root = lookup_project_root(&state, &project_id)?;
    let db = state
        .db
        .lock()
        .map_err(|_| "DB lock poisoned".to_string())?;
    let res = rollback_patch(
        &root,
        &db,
        &target_revision_id,
        actor.unwrap_or(SkillActor::HumanUser),
    )?;
    let manifest_after = framora_core::project::load_project(&root)?;
    sync_project_index_row(&db, &root, &manifest_after)?;
    Ok(res)
}

#[tauri::command]
pub async fn desktop_render_project(
    state: State<'_, AppState>,
    req: LocalRenderRequest,
) -> Result<LocalRenderResult, String> {
    let root = lookup_project_root(&state, &req.project_id)?;
    let installed = {
        let db = state
            .db
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        state.tool_manager.list_installed(&db)?
    };
    let res_dir = state.resource_dir.lock().ok().and_then(|g| g.clone());
    let data_dir = state.data_dir.clone();
    let cfg = resolve_runtime_paths_from_installed(&data_dir, res_dir.as_deref(), &installed);

    let req_clone = req.clone();
    let out = tauri::async_runtime::spawn_blocking(move || {
        render_project_local_with_cfg(&data_dir, &cfg, &root, &req_clone)
    })
    .await
    .map_err(|e| format!("Render execution task failed: {e}"))??;

    if let Ok(db) = state.db.lock() {
        let _ = db.record_audit(
            "worker",
            "project.render",
            &req.project_id,
            &serde_json::json!({
                "jobId": out.job_id,
                "revisionId": out.revision_id,
                "sha256": out.qa_report.sha256
            })
            .to_string(),
        );
    }
    Ok(out)
}

#[tauri::command]
pub async fn desktop_reverse_analyze_file(
    state: State<'_, AppState>,
    project_id: String,
    local_video_path: String,
) -> Result<ReverseAnalyzeResult, String> {
    let root = lookup_project_root(&state, &project_id)?;
    let (asset, installed) = {
        let db = state
            .db
            .lock()
            .map_err(|_| "DB lock poisoned".to_string())?;
        let asset = import_local_asset_file_scoped(
            AssetScopeDirs {
                data_dir: Some(&state.data_dir),
                projects_dir: Some(&state.projects_dir),
            },
            &root,
            &db,
            &project_id,
            &local_video_path,
            "reverse_reference",
            true,
        )?;
        let installed = state.tool_manager.list_installed(&db)?;
        (asset, installed)
    };
    let res_dir = state.resource_dir.lock().ok().and_then(|g| g.clone());
    let data_dir = state.data_dir.clone();
    let cfg = resolve_runtime_paths_from_installed(&data_dir, res_dir.as_deref(), &installed);

    let out = tauri::async_runtime::spawn_blocking(move || {
        reverse_analyze_local_video_with_cfg(&data_dir, &cfg, &root, asset)
    })
    .await
    .map_err(|e| format!("Reverse analysis task failed: {e}"))??;

    if let Ok(db) = state.db.lock() {
        let _ = db.record_audit(
            "worker",
            "project.reverse_analyze",
            &project_id,
            &serde_json::json!({ "jobId": out.job_id, "assetId": out.asset.asset_id }).to_string(),
        );
    }
    Ok(out)
}

#[tauri::command]
pub fn get_startup_metrics(state: State<'_, AppState>) -> StartupMetricsSnapshot {
    state.startup.snapshot()
}

#[tauri::command]
pub fn report_frontend_startup_metrics(
    state: State<'_, AppState>,
    report: FrontendStartupReport,
) -> StartupMetricsSnapshot {
    let snap = state.startup.record_frontend_report(&report);
    tracing::info!(
        cold_webview_profile = snap.cold_webview_profile,
        migration_done_ms = snap.migration_done_ms,
        db_ready_ms = snap.db_ready_ms,
        backend_ready_ms = snap.backend_ready_ms,
        shell_initialized_ms = snap.shell_initialized_ms,
        page_load_started_ms = snap.page_load_started_ms,
        page_load_finished_ms = snap.page_load_finished_ms,
        frontend_report_received_ms = snap.frontend_report_received_ms,
        webview_dom_ready_rel_ms = snap.webview_dom_ready_rel_ms,
        frontend_first_paint_rel_ms = snap.frontend_first_paint_rel_ms,
        workspace_interactive_rel_ms = snap.workspace_interactive_rel_ms,
        "FRAMORA startup metrics recorded"
    );
    snap
}

/// Strictly validates incoming `framora://` deep links before forwarding safe metadata to the UI.
pub fn parse_safe_deep_link(raw: &str) -> Option<DeepLinkPayload> {
    let parsed = Url::parse(raw).ok()?;
    if parsed.scheme() != "framora" {
        return None;
    }
    match (parsed.host_str(), parsed.path()) {
        (Some("auth"), "/callback") => {
            let state = parsed
                .query_pairs()
                .find(|(k, _)| k == "state")
                .map(|(_, v)| v.to_string())
                .filter(|v| v.len() >= 16 && v.len() <= 256);
            let has_code = parsed
                .query_pairs()
                .any(|(k, v)| k == "code" && !v.is_empty());
            Some(DeepLinkPayload {
                kind: "auth_callback".to_string(),
                state,
                has_code,
            })
        }
        (Some("open"), _) => Some(DeepLinkPayload {
            kind: "open_project".to_string(),
            state: None,
            has_code: false,
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::parse_safe_deep_link;

    #[test]
    fn validates_framora_deep_links_only() {
        assert!(parse_safe_deep_link("https://evil.example/auth/callback").is_none());
        assert!(parse_safe_deep_link("framora://unknown/path").is_none());
        let ok = parse_safe_deep_link("framora://auth/callback?code=abc&state=1234567890abcdef")
            .unwrap();
        assert_eq!(ok.kind, "auth_callback");
        assert!(ok.has_code);
        assert_eq!(ok.state.as_deref(), Some("1234567890abcdef"));
    }
}
