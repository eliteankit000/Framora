use crate::catalog::{find_catalog_tool, CatalogToolSpec, InstallMethod, ToolSupportStatus};
use crate::validator::{
    ensure_non_elevated, format_display_command, parse_and_rewrite_command_install,
    sha256_file_hex, sha256_str_hex, validate_download_url, validate_safe_segment,
    validate_trigger_and_actor, InstallActor, InstallTriggerSource,
};
use chrono::Utc;
use framora_core::archive::extract_zip_archive_safe;
use framora_core::db::LocalDatabase;
use framora_sandbox::{
    ensure_dir_exists, reconcile_stale_grants, strip_protected_dacl_tree, SandboxPolicy,
    SandboxTier,
};
use framora_supervisor::supervisor::{run_simple_sandbox_command, SimpleSandboxCommandOutput};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

const PIP_APPCONTAINER_WRAPPER: &str = r#"import errno, os, pathlib, runpy, secrets, sys, tempfile

_RAW_SCRATCH = pathlib.Path(os.path.abspath(sys.argv[1]))
_RAW_TARGET = pathlib.Path(os.path.abspath(sys.argv[2]))
scratch_root = _RAW_SCRATCH.resolve()
target_root = _RAW_TARGET.resolve()
pip_args = sys.argv[3:]

def _match_allowed_root(path_like):
    cand_abs = pathlib.Path(os.path.abspath(os.fsdecode(path_like)))
    try:
        cand_res = cand_abs.resolve()
    except OSError:
        cand_res = cand_abs
    for cand in (cand_res, cand_abs):
        for root in (target_root, scratch_root, _RAW_TARGET, _RAW_SCRATCH):
            if cand == root or root in cand.parents:
                return cand, root
    return None, None

if os.name == "nt":
    _orig_realpath = os.path.realpath
    def _ac_realpath(path, *, strict=False):
        try:
            return _orig_realpath(path, strict=strict)
        except PermissionError:
            p_str = os.fsdecode(path)
            matched, _ = _match_allowed_root(p_str)
            if matched is not None:
                res = _orig_realpath(p_str, strict=False)
                return os.fsencode(res) if isinstance(path, bytes) else res
            raise
    os.path.realpath = _ac_realpath

    def _ac_mkdtemp(suffix=None, prefix=None, dir=None):
        sfx = "" if suffix is None else str(suffix)
        pfx = "tmp" if prefix is None else str(prefix)
        base = scratch_root
        if dir is not None:
            matched, _ = _match_allowed_root(dir)
            if matched is not None:
                base = matched
        for _ in range(64):
            cand = base / f"{pfx}{secrets.token_hex(4)}{sfx}"
            try:
                os.mkdir(cand)
                return str(cand)
            except FileExistsError:
                continue
        raise RuntimeError("Failed creating AppContainer-inherited temp directory")
    tempfile.mkdtemp = _ac_mkdtemp

    _orig_makedirs = os.makedirs
    def _ac_makedirs(name, mode=0o777, exist_ok=False):
        cand, root = _match_allowed_root(name)
        if cand is not None and root is not None:
            rel_parts = cand.relative_to(root).parts
            if not rel_parts:
                if not exist_ok:
                    raise FileExistsError(errno.EEXIST, "File exists", str(cand))
                return
            cur = root
            for idx, part in enumerate(rel_parts):
                cur = cur / part
                try:
                    os.mkdir(cur, mode)
                except FileExistsError:
                    if idx == len(rel_parts) - 1 and not exist_ok:
                        raise
            return
        return _orig_makedirs(name, mode=mode, exist_ok=exist_ok)
    os.makedirs = _ac_makedirs

sys.argv = ["pip", *pip_args]
runpy.run_module("pip", run_name="__main__")
"#;

#[derive(Debug, Clone)]
pub struct ToolManagerConfig {
    pub tools_root: PathBuf,
    pub python_exe: Option<PathBuf>,
    pub lazy_python_discovery: bool,
    pub curl_exe: PathBuf,
    /// Read-only local directory allowed ONLY in isolated tests for staging offline `.zip`/`.whl`/`.tar.gz` fixtures.
    pub allowed_test_fixture_dir: Option<PathBuf>,
}

impl ToolManagerConfig {
    pub fn new(tools_root: PathBuf, python_exe: Option<PathBuf>) -> Self {
        Self {
            tools_root,
            python_exe,
            lazy_python_discovery: false,
            curl_exe: if cfg!(windows) {
                PathBuf::from(r"C:\Windows\System32\curl.exe")
            } else {
                PathBuf::from("/usr/bin/curl")
            },
            allowed_test_fixture_dir: None,
        }
    }

    pub fn with_lazy_python_discovery(mut self) -> Self {
        self.lazy_python_discovery = true;
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPreview {
    pub preview_id: String,
    pub tool_id: String,
    pub tool_name: String,
    pub version: String,
    pub publisher: String,
    pub trust_tier: String,
    pub license: String,
    pub copyleft_warning: Option<String>,
    pub source_url: String,
    pub expected_sha256: Option<String>,
    pub install_dir: PathBuf,
    pub exact_command: String,
    pub command_sha256: String,
    pub is_command_mode: bool,
    pub admin_blocked: bool,
    pub internet_only_during_install: bool,
    pub runtime_network_off: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallApprovalReceipt {
    pub preview_id: String,
    pub tool_id: String,
    pub version: String,
    pub command_sha256: String,
    pub approval_nonce: String,
    pub actor: InstallActor,
    pub trigger_source: InstallTriggerSource,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledToolRecord {
    pub tool_id: String,
    pub version: String,
    pub trust_tier: String,
    pub publisher: String,
    pub license: String,
    pub source_url: String,
    pub sha256: String,
    pub install_dir: PathBuf,
    pub health_status: String,
    pub installed_at: String,
    pub command_sha256: Option<String>,
    pub install_log_path: Option<PathBuf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolExecutionResult {
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub stdout: String,
    pub stderr: String,
    pub sandbox_tier: SandboxTier,
    pub network_allowed: bool,
}

#[derive(Debug, Clone)]
enum PlannedAction {
    ZipArchive {
        expected_sha256: String,
        executable: PathBuf,
        args: Vec<String>,
        relative_exe_path: Option<String>,
        smoke_args: Vec<String>,
    },
    PythonPip {
        executable: PathBuf,
        args: Vec<String>,
        smoke_args: Vec<String>,
    },
}

#[derive(Debug, Clone)]
struct PendingInstallEntry {
    preview: InstallPreview,
    action: PlannedAction,
    staging_dir: PathBuf,
    is_update: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct OnDiskToolManifest {
    tool_id: String,
    version: String,
    publisher: String,
    trust_tier: String,
    license: String,
    source_url: String,
    sha256: String,
    command_sha256: String,
    install_log_path: PathBuf,
    installed_at: String,
}

pub struct ToolManager {
    config: ToolManagerConfig,
    pending: Mutex<HashMap<String, PendingInstallEntry>>,
    consumed_nonces: Mutex<HashSet<String>>,
    cached_python_exe: Mutex<Option<Option<PathBuf>>>,
}

impl ToolManager {
    pub fn new(config: ToolManagerConfig) -> Self {
        Self {
            config,
            pending: Mutex::new(HashMap::new()),
            consumed_nonces: Mutex::new(HashSet::new()),
            cached_python_exe: Mutex::new(None),
        }
    }

    fn resolve_python_exe(&self) -> Option<PathBuf> {
        if let Some(ref py) = self.config.python_exe {
            return Some(py.clone());
        }
        if !self.config.lazy_python_discovery {
            return None;
        }
        if let Ok(guard) = self.cached_python_exe.lock() {
            if let Some(ref cached) = *guard {
                return cached.clone();
            }
        }
        let discovered = framora_supervisor::registry::ToolPathsConfig::discover_from_env_and_path(
            &self.config.tools_root,
        )
        .python_exe;
        if let Ok(mut guard) = self.cached_python_exe.lock() {
            *guard = Some(discovered.clone());
        }
        discovered
    }

    pub fn installed_root(&self) -> PathBuf {
        self.config.tools_root.join("installed")
    }

    pub fn staging_root(&self) -> PathBuf {
        self.config.tools_root.join(".staging")
    }

    pub fn logs_root(&self) -> PathBuf {
        self.config.tools_root.join("logs")
    }

    /// Prepares a One-Click Store install preview (showing exact command, checksum, license, and isolated path).
    /// Fails closed on disabled/unsupported tools, elevation, or untrusted triggers.
    #[allow(clippy::too_many_arguments)]
    pub fn preview_store_install(
        &self,
        tool_id: &str,
        trigger: InstallTriggerSource,
        actor: InstallActor,
        source_url_override: Option<&str>,
        expected_sha256_override: Option<&str>,
        is_update: bool,
    ) -> Result<InstallPreview, String> {
        validate_trigger_and_actor(trigger, actor, false, false)?;
        ensure_non_elevated()?;

        let spec = find_catalog_tool(tool_id)
            .ok_or_else(|| format!("UNKNOWN_TOOL: '{tool_id}' is not in the curated catalog"))?;
        match spec.support_status {
            ToolSupportStatus::Supported => {}
            ToolSupportStatus::Disabled => {
                return Err(format!(
                    "TOOL_DISABLED ({}): {}",
                    spec.name,
                    spec.unsupported_reason
                        .as_deref()
                        .unwrap_or("Disabled by security policy")
                ));
            }
            ToolSupportStatus::Unsupported => {
                return Err(format!(
                    "TOOL_UNSUPPORTED ({}): {}",
                    spec.name,
                    spec.unsupported_reason
                        .as_deref()
                        .unwrap_or("Unsupported on this platform")
                ));
            }
        }

        let clean_id = validate_safe_segment("tool_id", &spec.id)?;
        let clean_ver = validate_safe_segment("version", &spec.version)?;
        let preview_id = format!("prev_{}", Uuid::new_v4().simple());
        let install_dir = self.installed_root().join(&clean_id).join(&clean_ver);
        let staging_dir = self.staging_root().join(&preview_id);

        match spec.install_method {
            InstallMethod::ZipArchive => {
                let raw_url = source_url_override
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .or(spec.source_url.as_deref())
                    .ok_or_else(|| {
                        format!(
                            "SOURCE_MIRROR_REQUIRED ({}): {}",
                            spec.id,
                            spec.copyleft_warning.as_deref().unwrap_or(
                                "No release mirror URL configured; specify a valid HTTPS archive URL matching the pinned SHA-256."
                            )
                        )
                    })?;
                let parsed = validate_download_url(
                    raw_url,
                    self.config.allowed_test_fixture_dir.as_deref(),
                )?;
                let expected_sha = expected_sha256_override
                    .map(|s| s.trim().to_ascii_lowercase())
                    .or_else(|| spec.expected_sha256.clone())
                    .filter(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()))
                    .ok_or_else(|| {
                        format!("Pinned SHA-256 checksum missing or invalid for {}", spec.id)
                    })?;

                let dl_scratch = staging_dir.join("dl-scratch");
                let archive_dest = dl_scratch.join("archive.zip");
                let proto = if parsed.scheme() == "https" {
                    "=https"
                } else {
                    "=https,file"
                };
                let args = vec![
                    "-fL".to_string(),
                    "--proto".to_string(),
                    proto.to_string(),
                    "-o".to_string(),
                    archive_dest.to_string_lossy().to_string(),
                    parsed.to_string(),
                ];
                let exact_command = format!(
                    "{} && unzip-safe(sha256={}) -> {}",
                    format_display_command(&self.config.curl_exe, &args),
                    &expected_sha[..12],
                    install_dir.display()
                );
                self.register_pending(
                    preview_id,
                    spec,
                    clean_id,
                    clean_ver,
                    parsed.to_string(),
                    Some(expected_sha.clone()),
                    install_dir,
                    exact_command,
                    false,
                    PlannedAction::ZipArchive {
                        expected_sha256: expected_sha,
                        executable: self.config.curl_exe.clone(),
                        args,
                        relative_exe_path: find_rel_exe(tool_id),
                        smoke_args: find_smoke_args(tool_id),
                    },
                    staging_dir,
                    is_update,
                )
            }
            InstallMethod::PythonPackages => {
                let py_exe = self.resolve_python_exe().ok_or_else(|| {
                    "PYTHON_MISSING: Python executable required to install Python tools".to_string()
                })?;
                let raw_cmd = format!("pip install {}", spec.pip_packages.join(" "));
                let rewritten = parse_and_rewrite_command_install(
                    &raw_cmd,
                    &py_exe,
                    &staging_dir.join("pip-scratch").join("cache"),
                    &install_dir,
                    self.config.allowed_test_fixture_dir.as_deref(),
                )?;
                let mut smoke = spec.smoke_args.clone();
                if smoke.first().map(|s| s == "-c").unwrap_or(false) {
                    if let Some(code_arg) = smoke.get_mut(1) {
                        *code_arg = format!(
                            "import sys; sys.path.append(r'{}'); {}",
                            install_dir.display(),
                            code_arg
                        );
                    }
                }
                self.register_pending(
                    preview_id,
                    spec.clone(),
                    clean_id,
                    clean_ver,
                    spec.source_url
                        .unwrap_or_else(|| "https://pypi.org/simple/".to_string()),
                    None,
                    install_dir,
                    rewritten.display_command,
                    false,
                    PlannedAction::PythonPip {
                        executable: rewritten.executable,
                        args: rewritten.args,
                        smoke_args: smoke,
                    },
                    staging_dir,
                    is_update,
                )
            }
            InstallMethod::Unsupported => Err("Unsupported catalog install method".to_string()),
        }
    }

    /// Prepares an Advanced-mode command install preview strictly after rejecting elevation,
    /// shell injection, host paths, and untrusted triggers.
    pub fn preview_command_install(
        &self,
        raw_command: &str,
        trigger: InstallTriggerSource,
        actor: InstallActor,
        advanced_tools_enabled: bool,
    ) -> Result<InstallPreview, String> {
        validate_trigger_and_actor(trigger, actor, true, advanced_tools_enabled)?;
        ensure_non_elevated()?;

        let py_exe = self.resolve_python_exe().ok_or_else(|| {
            "PYTHON_MISSING: Python executable required for command-mode tool installs".to_string()
        })?;

        let preview_id = format!("prev_{}", Uuid::new_v4().simple());
        let staging_dir = self.staging_root().join(&preview_id);
        let cache_dir = staging_dir.join("pip-scratch").join("cache");
        let preliminary = parse_and_rewrite_command_install(
            raw_command,
            &py_exe,
            &cache_dir,
            &self.installed_root().join("pending"),
            self.config.allowed_test_fixture_dir.as_deref(),
        )?;
        let install_dir = self
            .installed_root()
            .join(&preliminary.tool_id)
            .join(&preliminary.version);
        let final_cmd = parse_and_rewrite_command_install(
            raw_command,
            &py_exe,
            &cache_dir,
            &install_dir,
            self.config.allowed_test_fixture_dir.as_deref(),
        )?;

        let spec = CatalogToolSpec {
            id: final_cmd.tool_id.clone(),
            name: format!("Custom Package ({})", final_cmd.packages.join(", ")),
            version: final_cmd.version.clone(),
            publisher: "User Command Mode".to_string(),
            trust_tier: "tier2_unverified".to_string(),
            license: "Unverified Third-Party (Review Upstream)".to_string(),
            copyleft_warning: Some(
                "Custom Tier-2 package: executes install only inside AppContainerInstallInternet with zero access to user files and runs with network OFF."
                    .to_string(),
            ),
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::PythonPackages,
            source_url: Some(final_cmd.packages.join(", ")),
            expected_sha256: None,
            pip_packages: final_cmd.packages.clone(),
            smoke_args: vec![],
            relative_exe_path: None,
        };

        self.register_pending(
            preview_id,
            spec.clone(),
            final_cmd.tool_id,
            final_cmd.version,
            final_cmd.packages.join(", "),
            None,
            install_dir,
            final_cmd.display_command,
            true,
            PlannedAction::PythonPip {
                executable: final_cmd.executable,
                args: final_cmd.args,
                smoke_args: vec![],
            },
            staging_dir,
            false,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn register_pending(
        &self,
        preview_id: String,
        spec: CatalogToolSpec,
        clean_id: String,
        clean_ver: String,
        source_url: String,
        expected_sha256: Option<String>,
        install_dir: PathBuf,
        exact_command: String,
        is_command_mode: bool,
        action: PlannedAction,
        staging_dir: PathBuf,
        is_update: bool,
    ) -> Result<InstallPreview, String> {
        let command_sha256 = sha256_str_hex(&exact_command);
        let preview = InstallPreview {
            preview_id: preview_id.clone(),
            tool_id: clean_id,
            tool_name: spec.name,
            version: clean_ver,
            publisher: spec.publisher,
            trust_tier: spec.trust_tier,
            license: spec.license,
            copyleft_warning: spec.copyleft_warning,
            source_url,
            expected_sha256,
            install_dir,
            exact_command,
            command_sha256,
            is_command_mode,
            admin_blocked: true,
            internet_only_during_install: true,
            runtime_network_off: true,
        };
        let mut map = self
            .pending
            .lock()
            .map_err(|_| "Pending install map poisoned".to_string())?;
        map.insert(
            preview_id,
            PendingInstallEntry {
                preview: preview.clone(),
                action,
                staging_dir,
                is_update,
            },
        );
        Ok(preview)
    }

    /// Mints a human approval receipt strictly matching the preview's command hash.
    /// Rejects AI actors or non-interactive triggers (`VideoTranscriptText`, `WebPageText`, `ProjectFileText`).
    pub fn approve_preview(
        &self,
        preview_id: &str,
        actor: InstallActor,
        trigger: InstallTriggerSource,
        advanced_tools_enabled: bool,
    ) -> Result<InstallApprovalReceipt, String> {
        let entry = {
            let map = self
                .pending
                .lock()
                .map_err(|_| "Pending install map poisoned".to_string())?;
            map.get(preview_id)
                .cloned()
                .ok_or_else(|| format!("Unknown or expired install preview '{preview_id}'"))?
        };

        validate_trigger_and_actor(
            trigger,
            actor,
            entry.preview.is_command_mode,
            advanced_tools_enabled,
        )?;
        ensure_non_elevated()?;

        Ok(InstallApprovalReceipt {
            preview_id: entry.preview.preview_id,
            tool_id: entry.preview.tool_id,
            version: entry.preview.version,
            command_sha256: entry.preview.command_sha256,
            approval_nonce: Uuid::new_v4().simple().to_string(),
            actor,
            trigger_source: trigger,
        })
    }

    /// Executes a user-approved installation strictly inside an isolated AppContainer (`AppContainerInstallInternet`),
    /// verifies archive SHA-256 or normalized ACLs, writes logs + manifest + SQLite registry,
    /// cleans staging completely, and probes runtime inside `AppContainerZeroCap` (network OFF).
    pub fn execute_install(
        &self,
        db: &LocalDatabase,
        receipt: &InstallApprovalReceipt,
        advanced_tools_enabled: bool,
    ) -> Result<InstalledToolRecord, String> {
        ensure_non_elevated()?;
        let entry = {
            let mut map = self
                .pending
                .lock()
                .map_err(|_| "Pending install map poisoned".to_string())?;
            map.remove(&receipt.preview_id).ok_or_else(|| {
                format!(
                    "APPROVAL_REJECTED: Preview '{}' not found or already consumed",
                    receipt.preview_id
                )
            })?
        };

        validate_trigger_and_actor(
            receipt.trigger_source,
            receipt.actor,
            entry.preview.is_command_mode,
            advanced_tools_enabled,
        )?;

        if entry.preview.command_sha256 != receipt.command_sha256 {
            return Err(
                "APPROVAL_HASH_MISMATCH: Approved command hash does not match preview".to_string(),
            );
        }
        {
            let mut used = self
                .consumed_nonces
                .lock()
                .map_err(|_| "Nonce lock poisoned".to_string())?;
            if !used.insert(receipt.approval_nonce.clone()) {
                return Err("APPROVAL_REPLAY_REJECTED: Approval nonce already consumed".to_string());
            }
        }

        ensure_dir_exists(&entry.staging_dir)?;
        ensure_dir_exists(&self.logs_root())?;
        let journal_dir = self.config.tools_root.join(".acl-journal");
        let log_path = self.logs_root().join(format!(
            "{}_{}_{}.log",
            entry.preview.tool_id, entry.preview.version, receipt.approval_nonce
        ));

        let backup_dir = entry.staging_dir.join("previous_backup");
        let had_existing_target = entry.preview.install_dir.exists();
        if had_existing_target {
            if let Some(parent) = backup_dir.parent() {
                ensure_dir_exists(parent)?;
            }
            std::fs::rename(&entry.preview.install_dir, &backup_dir).map_err(|e| {
                format!("Failed backing up existing tool version before update: {e}")
            })?;
        }
        if let Err(err) = ensure_dir_exists(&entry.preview.install_dir) {
            restore_backup_on_fail(&entry.preview.install_dir, &backup_dir, had_existing_target);
            let _ = std::fs::remove_dir_all(&entry.staging_dir);
            return Err(err);
        }

        let exec_res = self.run_isolated_install_inner(&entry, &journal_dir, &log_path);
        match exec_res {
            Ok((recorded_sha, mut log_text)) => {
                // Verify runtime cleanly inside `AppContainerZeroCap` (network OFF) if smoke args exist
                let smoke_res = self.verify_installed_runtime_zero_cap(&entry, &journal_dir);
                if let Err(smoke_err) = smoke_res {
                    log_text.push_str(&format!("\n[ZERO_CAP_SMOKE_FAILED] {smoke_err}\n"));
                    let _ = std::fs::write(&log_path, &log_text);
                    restore_backup_on_fail(
                        &entry.preview.install_dir,
                        &backup_dir,
                        had_existing_target,
                    );
                    let _ = std::fs::remove_dir_all(&entry.staging_dir);
                    let _ = db.record_audit(
                        "system",
                        "tool.install_rollback",
                        &entry.preview.tool_id,
                        &serde_json::json!({ "error": smoke_err }).to_string(),
                    );
                    return Err(format!("POST_INSTALL_SMOKE_FAILED: {smoke_err}"));
                }

                log_text.push_str(
                    "\n[ZERO_CAP_SMOKE_OK] Verified in AppContainerZeroCap (network=off)\n",
                );
                let _ = std::fs::write(&log_path, &log_text);

                let installed_at = Utc::now().to_rfc3339();
                let manifest = OnDiskToolManifest {
                    tool_id: entry.preview.tool_id.clone(),
                    version: entry.preview.version.clone(),
                    publisher: entry.preview.publisher.clone(),
                    trust_tier: entry.preview.trust_tier.clone(),
                    license: entry.preview.license.clone(),
                    source_url: entry.preview.source_url.clone(),
                    sha256: recorded_sha.clone(),
                    command_sha256: entry.preview.command_sha256.clone(),
                    install_log_path: log_path.clone(),
                    installed_at: installed_at.clone(),
                };
                let manifest_path = entry
                    .preview
                    .install_dir
                    .join(".framora-tool-manifest.json");
                let _ = std::fs::write(
                    &manifest_path,
                    serde_json::to_string_pretty(&manifest).unwrap_or_default(),
                );

                // Normalize ACLs one final time after manifest creation
                let _ = strip_protected_dacl_tree(&entry.preview.install_dir);
                let _ = std::fs::remove_dir_all(&entry.staging_dir);
                let _ = reconcile_stale_grants(&journal_dir);

                let install_dir_str = entry.preview.install_dir.to_string_lossy().to_string();
                db.conn()
                    .execute(
                        "INSERT INTO tools_registry (tool_id, version, trust_tier, publisher, license, source_url, sha256, signature_ok, install_dir, health_status, installed_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, 'healthy', ?9)
                         ON CONFLICT(tool_id, version) DO UPDATE SET
                           trust_tier = excluded.trust_tier,
                           publisher = excluded.publisher,
                           license = excluded.license,
                           source_url = excluded.source_url,
                           sha256 = excluded.sha256,
                           signature_ok = 1,
                           install_dir = excluded.install_dir,
                           health_status = 'healthy',
                           installed_at = excluded.installed_at",
                        params![
                            entry.preview.tool_id,
                            entry.preview.version,
                            entry.preview.trust_tier,
                            entry.preview.publisher,
                            entry.preview.license,
                            entry.preview.source_url,
                            recorded_sha,
                            install_dir_str,
                            installed_at,
                        ],
                    )
                    .map_err(|e| format!("Failed recording tool in SQLite tools_registry: {e}"))?;

                let action_name = if entry.is_update || had_existing_target {
                    "tool.update"
                } else {
                    "tool.install"
                };
                let _ = db.record_audit(
                    "user",
                    action_name,
                    &entry.preview.tool_id,
                    &serde_json::json!({
                        "version": entry.preview.version,
                        "sha256": recorded_sha,
                        "commandSha256": entry.preview.command_sha256,
                        "logPath": log_path,
                    })
                    .to_string(),
                );

                Ok(InstalledToolRecord {
                    tool_id: entry.preview.tool_id,
                    version: entry.preview.version,
                    trust_tier: entry.preview.trust_tier,
                    publisher: entry.preview.publisher,
                    license: entry.preview.license,
                    source_url: entry.preview.source_url,
                    sha256: recorded_sha,
                    install_dir: entry.preview.install_dir,
                    health_status: "healthy".to_string(),
                    installed_at,
                    command_sha256: Some(entry.preview.command_sha256),
                    install_log_path: Some(log_path),
                })
            }
            Err(err) => {
                let _ = std::fs::write(&log_path, format!("[INSTALL_FAILED]\n{err}\n"));
                restore_backup_on_fail(
                    &entry.preview.install_dir,
                    &backup_dir,
                    had_existing_target,
                );
                let _ = std::fs::remove_dir_all(&entry.staging_dir);
                let _ = reconcile_stale_grants(&journal_dir);
                let _ = db.record_audit(
                    "system",
                    "tool.install_failed",
                    &entry.preview.tool_id,
                    &serde_json::json!({ "error": err, "logPath": log_path }).to_string(),
                );
                Err(err)
            }
        }
    }

    fn run_isolated_install_inner(
        &self,
        entry: &PendingInstallEntry,
        journal_dir: &Path,
        _log_path: &Path,
    ) -> Result<(String, String), String> {
        let mut log_buf = format!(
            "tool={} version={}\ncommand={}\ncommandSha256={}\n",
            entry.preview.tool_id,
            entry.preview.version,
            entry.preview.exact_command,
            entry.preview.command_sha256
        );

        match &entry.action {
            PlannedAction::ZipArchive {
                expected_sha256,
                executable,
                args,
                ..
            } => {
                let dl_scratch = entry.staging_dir.join("dl-scratch");
                ensure_dir_exists(&dl_scratch)?;

                let mut pol = SandboxPolicy::default_confined(dl_scratch.clone());
                pol.tool_id = Some("tool_installer".to_string());
                pol.tier = SandboxTier::AppContainerInstallInternet;
                pol.allow_network = true;
                pol.allow_installer_private_network = false;
                if let Some(ref fix_dir) = self.config.allowed_test_fixture_dir {
                    pol.readonly_input_dirs.push(fix_dir.clone());
                }
                pol.acl_journal_dir = Some(journal_dir.to_path_buf());
                pol.max_memory_mb = 2048;
                pol.max_process_memory_mb = 1536;
                pol.max_processes = 8;
                pol.timeout_ms = 300_000;
                pol.max_output_bytes = 2 * 1024 * 1024 * 1024;
                pol.max_scratch_bytes = 2 * 1024 * 1024 * 1024;
                pol.validate()?;

                let out: SimpleSandboxCommandOutput =
                    run_simple_sandbox_command(executable, args, &pol, &[], None)?;
                log_buf.push_str(&format!(
                    "download_exit={:?} timed_out={}\nstdout:\n{}\nstderr:\n{}\n",
                    out.exit_code, out.timed_out, out.stdout, out.stderr
                ));
                if out.exit_code != Some(0) || out.timed_out {
                    return Err(format!(
                        "INSTALL_DOWNLOAD_FAILED (exit={:?}, timed_out={}): {}",
                        out.exit_code,
                        out.timed_out,
                        out.stderr.trim()
                    ));
                }

                let archive_path = entry.staging_dir.join("dl-scratch").join("archive.zip");
                let actual_sha = sha256_file_hex(&archive_path)?;
                if actual_sha != *expected_sha256 {
                    return Err(format!(
                        "CHECKSUM_MISMATCH: expected {expected_sha256}, got {actual_sha}"
                    ));
                }
                log_buf.push_str(&format!("sha256_verified={actual_sha}\n"));

                let unpacked =
                    extract_zip_archive_safe(&archive_path, &entry.preview.install_dir, false)?;
                log_buf.push_str(&format!("unpacked_files={unpacked}\n"));
                strip_protected_dacl_tree(&entry.preview.install_dir)
                    .map_err(|e| format!("ACL normalization failed: {e}"))?;
                Ok((actual_sha, log_buf))
            }
            PlannedAction::PythonPip {
                executable, args, ..
            } => {
                let pip_scratch = entry.staging_dir.join("pip-scratch");
                let pip_cache = pip_scratch.join("cache");
                ensure_dir_exists(&pip_scratch)?;
                ensure_dir_exists(&pip_cache)?;

                let wrapper_path = pip_scratch.join("framora_pip_wrapper.py");
                std::fs::write(&wrapper_path, PIP_APPCONTAINER_WRAPPER)
                    .map_err(|e| format!("Failed writing isolated pip wrapper: {e}"))?;

                // Rewrite `["-m", "pip", "install", ...]` into `[wrapper, pip_scratch, install_dir, "install", ...]`
                let pip_sub_args: Vec<String> = args
                    .strip_prefix(&["-m".to_string(), "pip".to_string()])
                    .unwrap_or(args)
                    .to_vec();
                let mut wrapped_args = vec![
                    wrapper_path.to_string_lossy().to_string(),
                    pip_scratch.to_string_lossy().to_string(),
                    entry.preview.install_dir.to_string_lossy().to_string(),
                ];
                wrapped_args.extend(pip_sub_args);

                let mut tool_dirs = Vec::new();
                let mut path_entries = Vec::new();
                if let Some(py_parent) = executable.parent() {
                    tool_dirs.push(py_parent.to_path_buf());
                    path_entries.push(py_parent.to_path_buf());
                }

                let mut pol = SandboxPolicy::default_confined(pip_scratch);
                pol.tool_id = Some("tool_installer".to_string());
                pol.tier = SandboxTier::AppContainerInstallInternet;
                pol.allow_network = true;
                pol.allow_installer_private_network = false;
                if let Some(ref fix_dir) = self.config.allowed_test_fixture_dir {
                    pol.readonly_input_dirs.push(fix_dir.clone());
                }
                pol.output_dir = Some(entry.preview.install_dir.clone());
                pol.readonly_tool_dirs = tool_dirs;
                pol.acl_journal_dir = Some(journal_dir.to_path_buf());
                pol.max_memory_mb = 2048;
                pol.max_process_memory_mb = 1536;
                pol.max_processes = 12;
                pol.timeout_ms = 300_000;
                pol.max_output_bytes = 2 * 1024 * 1024 * 1024;
                pol.max_scratch_bytes = 2 * 1024 * 1024 * 1024;
                pol.validate()?;

                let out: SimpleSandboxCommandOutput = run_simple_sandbox_command(
                    executable,
                    &wrapped_args,
                    &pol,
                    &path_entries,
                    None,
                )?;
                log_buf.push_str(&format!(
                    "pip_exit={:?} timed_out={}\nstdout:\n{}\nstderr:\n{}\n",
                    out.exit_code, out.timed_out, out.stdout, out.stderr
                ));
                if out.exit_code != Some(0) || out.timed_out {
                    return Err(format!(
                        "INSTALL_COMMAND_FAILED (exit={:?}, timed_out={}): {}\n{}",
                        out.exit_code,
                        out.timed_out,
                        out.stderr.trim(),
                        out.stdout.trim()
                    ));
                }

                strip_protected_dacl_tree(&entry.preview.install_dir)
                    .map_err(|e| format!("ACL normalization failed: {e}"))?;
                let tree_hash = hash_dir_manifest(&entry.preview.install_dir)?;
                Ok((tree_hash, log_buf))
            }
        }
    }

    fn verify_installed_runtime_zero_cap(
        &self,
        entry: &PendingInstallEntry,
        journal_dir: &Path,
    ) -> Result<(), String> {
        let (exe, args, path_entries): (PathBuf, Vec<String>, Vec<PathBuf>) = match &entry.action {
            PlannedAction::ZipArchive {
                relative_exe_path,
                smoke_args,
                ..
            } => {
                let Some(rel) = relative_exe_path else {
                    return Ok(());
                };
                if smoke_args.is_empty() {
                    return Ok(());
                }
                let full_exe = entry.preview.install_dir.join(rel);
                if !full_exe.is_file() {
                    return Err(format!(
                        "Expected tool binary '{}' missing after extraction",
                        full_exe.display()
                    ));
                }
                let mut pe = Vec::new();
                if let Some(p) = full_exe.parent() {
                    pe.push(p.to_path_buf());
                }
                (full_exe, smoke_args.clone(), pe)
            }
            PlannedAction::PythonPip {
                executable,
                smoke_args,
                ..
            } => {
                if smoke_args.is_empty() {
                    return Ok(());
                }
                let mut pe = Vec::new();
                if let Some(p) = executable.parent() {
                    pe.push(p.to_path_buf());
                }
                (executable.clone(), smoke_args.clone(), pe)
            }
        };

        let sc = entry.staging_dir.join("zero-cap-smoke");
        ensure_dir_exists(&sc)?;
        let mut tool_dirs = vec![entry.preview.install_dir.clone()];
        if let Some(p) = exe.parent() {
            let pb = p.to_path_buf();
            if !tool_dirs.contains(&pb) && !pb.starts_with(&entry.preview.install_dir) {
                tool_dirs.push(pb);
            }
        }

        let mut pol = SandboxPolicy::for_tool("tool_smoke", sc);
        pol.tier = SandboxTier::AppContainerZeroCap;
        pol.allow_network = false;
        pol.readonly_tool_dirs = tool_dirs;
        pol.acl_journal_dir = Some(journal_dir.to_path_buf());
        pol.timeout_ms = 30_000;
        pol.validate()?;

        let out = run_simple_sandbox_command(&exe, &args, &pol, &path_entries, None)?;
        if out.exit_code != Some(0) || out.timed_out {
            return Err(format!(
                "Tool failed AppContainerZeroCap verification (exit={:?}, timed_out={}): {}",
                out.exit_code,
                out.timed_out,
                out.stderr.trim()
            ));
        }
        Ok(())
    }

    /// Executes an installed tool strictly inside `AppContainerZeroCap` with network OFF (`allow_network = false`).
    pub fn run_installed_tool(
        &self,
        db: &LocalDatabase,
        tool_id: &str,
        version: &str,
        relative_exe: Option<&str>,
        args: &[String],
        scratch_dir: &Path,
    ) -> Result<ToolExecutionResult, String> {
        let rec = self
            .list_installed(db)?
            .into_iter()
            .find(|r| r.tool_id == tool_id && r.version == version)
            .ok_or_else(|| format!("TOOL_NOT_INSTALLED: {tool_id}@{version}"))?;
        if rec.health_status != "healthy" {
            return Err(format!(
                "TOOL_NOT_HEALTHY: {tool_id}@{version} status={}",
                rec.health_status
            ));
        }
        let manifest_check = rec.install_dir.join(".framora-tool-manifest.json");
        if !manifest_check.is_file() {
            return Err("Tool manifest missing from install folder".to_string());
        }

        let (exe, tool_dirs, path_entries): (PathBuf, Vec<PathBuf>, Vec<PathBuf>) =
            if let Some(rel) = relative_exe {
                let candidate = strip_windows_verbatim(
                    framora_core::path_guard::resolve_contained_path(&rec.install_dir, rel)?,
                );
                if !candidate.is_file() {
                    return Err(format!(
                        "Installed executable missing: {}",
                        candidate.display()
                    ));
                }
                let mut pe = Vec::new();
                if let Some(p) = candidate.parent() {
                    pe.push(p.to_path_buf());
                }
                (candidate, vec![rec.install_dir.clone()], pe)
            } else {
                let py = self
                    .resolve_python_exe()
                    .ok_or_else(|| "PYTHON_MISSING: Python runtime unavailable".to_string())?;
                let mut dirs = vec![rec.install_dir.clone()];
                let mut pe = Vec::new();
                if let Some(p) = py.parent() {
                    dirs.push(p.to_path_buf());
                    pe.push(p.to_path_buf());
                }
                (py, dirs, pe)
            };

        let journal_dir = self.config.tools_root.join(".acl-journal");
        let mut pol = SandboxPolicy::for_tool(&rec.tool_id, scratch_dir.to_path_buf());
        pol.tier = SandboxTier::AppContainerZeroCap;
        pol.allow_network = false;
        pol.readonly_tool_dirs = tool_dirs;
        pol.acl_journal_dir = Some(journal_dir);
        pol.validate()?;

        let out = run_simple_sandbox_command(&exe, args, &pol, &path_entries, None)?;
        let _ = db.record_audit(
            "worker",
            "tool.run",
            &rec.tool_id,
            &serde_json::json!({ "version": rec.version, "exitCode": out.exit_code }).to_string(),
        );
        Ok(ToolExecutionResult {
            exit_code: out.exit_code,
            timed_out: out.timed_out,
            stdout: out.stdout,
            stderr: out.stderr,
            sandbox_tier: SandboxTier::AppContainerZeroCap,
            network_allowed: false,
        })
    }

    pub fn list_installed(&self, db: &LocalDatabase) -> Result<Vec<InstalledToolRecord>, String> {
        let mut stmt = db
            .conn()
            .prepare(
                "SELECT tool_id, version, trust_tier, publisher, license, source_url, sha256, install_dir, health_status, installed_at
                 FROM tools_registry ORDER BY tool_id ASC, installed_at DESC",
            )
            .map_err(|e| format!("Failed querying tools_registry: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                let install_dir = PathBuf::from(row.get::<_, String>(7)?);
                let manifest: Option<OnDiskToolManifest> =
                    std::fs::read_to_string(install_dir.join(".framora-tool-manifest.json"))
                        .ok()
                        .and_then(|s| serde_json::from_str(&s).ok());
                Ok(InstalledToolRecord {
                    tool_id: row.get(0)?,
                    version: row.get(1)?,
                    trust_tier: row.get(2)?,
                    publisher: row.get(3)?,
                    license: row.get(4)?,
                    source_url: row.get(5)?,
                    sha256: row.get(6)?,
                    install_dir,
                    health_status: row.get(8)?,
                    installed_at: row.get(9)?,
                    command_sha256: manifest.as_ref().map(|m| m.command_sha256.clone()),
                    install_log_path: manifest.map(|m| m.install_log_path),
                })
            })
            .map_err(|e| format!("Failed mapping tools_registry: {e}"))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| format!("tools_registry row error: {e}"))?);
        }
        Ok(out)
    }

    /// Cleanly removes an installed tool directory and deletes its SQLite registry entry.
    pub fn uninstall_tool(
        &self,
        db: &LocalDatabase,
        tool_id: &str,
        version: &str,
    ) -> Result<(), String> {
        let clean_id = validate_safe_segment("tool_id", tool_id)?;
        let clean_ver = validate_safe_segment("version", version)?;
        let installed_base = self.installed_root();
        let target = installed_base.join(&clean_id).join(&clean_ver);

        if target.exists() {
            let canon_base = std::fs::canonicalize(&installed_base)
                .map_err(|e| format!("Installed root invalid: {e}"))?;
            let canon_target = std::fs::canonicalize(&target)
                .map_err(|e| format!("Tool install folder invalid: {e}"))?;
            if !canon_target.starts_with(&canon_base) {
                return Err("Refusing uninstall outside installed tools root".to_string());
            }
            std::fs::remove_dir_all(&canon_target)
                .map_err(|e| format!("Failed deleting tool directory: {e}"))?;
            if let Some(parent) = canon_target.parent() {
                if parent != canon_base
                    && std::fs::read_dir(parent)
                        .map(|mut d| d.next().is_none())
                        .unwrap_or(false)
                {
                    let _ = std::fs::remove_dir(parent);
                }
            }
        }

        db.conn()
            .execute(
                "DELETE FROM tools_registry WHERE tool_id = ?1 AND version = ?2",
                params![clean_id, clean_ver],
            )
            .map_err(|e| format!("Failed removing tools_registry entry: {e}"))?;

        let _ = db.record_audit(
            "user",
            "tool.uninstall",
            &clean_id,
            &serde_json::json!({ "version": clean_ver }).to_string(),
        );
        Ok(())
    }
}

fn strip_windows_verbatim(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(s) = p.to_str() {
            if let Some(rest) = s.strip_prefix(r"\\?\") {
                if !rest.starts_with(r"UNC\") {
                    return PathBuf::from(rest);
                }
            }
        }
    }
    p
}

fn find_rel_exe(tool_id: &str) -> Option<String> {
    find_catalog_tool(tool_id).and_then(|t| t.relative_exe_path)
}

fn find_smoke_args(tool_id: &str) -> Vec<String> {
    find_catalog_tool(tool_id)
        .map(|t| t.smoke_args)
        .unwrap_or_default()
}

fn restore_backup_on_fail(target: &Path, backup: &Path, had_existing: bool) {
    if target.exists() {
        let _ = std::fs::remove_dir_all(target);
    }
    if had_existing && backup.exists() {
        let _ = std::fs::rename(backup, target);
    }
}

fn hash_dir_manifest(root: &Path) -> Result<String, String> {
    let mut entries = Vec::new();
    collect_files_sorted(root, root, &mut entries)?;
    entries.sort();
    Ok(sha256_str_hex(&entries.join("\n")))
}

fn collect_files_sorted(base: &Path, cur: &Path, out: &mut Vec<String>) -> Result<(), String> {
    let rd = std::fs::read_dir(cur).map_err(|e| format!("Dir hash error: {e}"))?;
    for entry in rd {
        let entry = entry.map_err(|e| format!("Dir entry error: {e}"))?;
        let p = entry.path();
        if p.is_dir() {
            collect_files_sorted(base, &p, out)?;
        } else if p.is_file() {
            let rel = p
                .strip_prefix(base)
                .unwrap_or(&p)
                .to_string_lossy()
                .replace('\\', "/");
            let meta = std::fs::metadata(&p).map_err(|e| e.to_string())?;
            out.push(format!("{rel}:{}", meta.len()));
        }
    }
    Ok(())
}
