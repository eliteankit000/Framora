use crate::hardware::HardwareProfile;
use crate::supervisor::run_simple_sandbox_command;
use framora_media::discovery::{classify_ffmpeg_license, FfmpegDiscovery};
use framora_media::hw_probe::{
    parse_h264_encoders_from_ffmpeg_output, select_render_encoder, EncoderAttempt,
    EncoderCandidate, HardwareEncoderProbeResult, SelectedEncoderPlan,
};
use framora_media::profiles::{
    build_hardware_aware_profile_plan, find_profile, HardwareAwareProfilePlan,
};
use framora_sandbox::policy::{SandboxPolicy, SandboxTier, CHROMIUM_DISABLED_REASON};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub const ENGINE_FFMPEG: &str = "ffmpeg";
pub const ENGINE_FFPROBE: &str = "ffprobe";
pub const ENGINE_PYTHON_PILLOW: &str = "python_pillow";
pub const ENGINE_BLENDER: &str = "blender";
pub const ENGINE_FASTER_WHISPER: &str = "faster_whisper";
pub const ENGINE_PYSCENEDETECT: &str = "pyscenedetect";
pub const ENGINE_OPENCV: &str = "opencv";
pub const ENGINE_KOKORO: &str = "kokoro";
pub const ENGINE_HYPERFRAMES: &str = "hyperframes";
pub const ENGINE_THREEJS: &str = "threejs";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EngineStatus {
    Ready,
    Missing,
    SandboxFailed,
    Disabled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRecord {
    pub id: String,
    pub display_name: String,
    pub tier: SandboxTier,
    pub enabled: bool,
    pub status: EngineStatus,
    pub sandbox_tested: bool,
    pub version: Option<String>,
    pub binary_path: Option<PathBuf>,
    pub binary_sha256: Option<String>,
    pub readonly_tool_dirs: Vec<PathBuf>,
    pub path_entries: Vec<PathBuf>,
    pub reason: Option<String>,
    pub details: BTreeMap<String, serde_json::Value>,
}

#[derive(Debug, Clone)]
pub struct ToolPathsConfig {
    pub ffmpeg_exe: Option<PathBuf>,
    pub ffprobe_exe: Option<PathBuf>,
    pub python_exe: Option<PathBuf>,
    pub blender_exe: Option<PathBuf>,
    pub models_dir: Option<PathBuf>,
    pub python_extra_dirs: Vec<PathBuf>,
    pub workers_dir: PathBuf,
    pub schemas_dir: PathBuf,
    pub server_py_dir: PathBuf,
}

fn clean_win_canon(path: &Path) -> Option<PathBuf> {
    let c = std::fs::canonicalize(path).ok()?;
    let raw = c.to_string_lossy();
    let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    Some(PathBuf::from(stripped))
}

fn push_unique_dir(list: &mut Vec<PathBuf>, dir: PathBuf) {
    if !dir.is_dir() {
        return;
    }
    if !list.iter().any(|p| p == &dir) {
        list.push(dir);
    }
}

fn find_exe_on_path(exe_name: &str) -> Option<PathBuf> {
    let path_env = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_env) {
        let cand = dir.join(exe_name);
        if cand.is_file() {
            if let Some(canon) = clean_win_canon(&cand) {
                // Skip Windows Store AppExecLink zero-byte placeholders when real binary is absent
                if canon
                    .to_string_lossy()
                    .to_ascii_lowercase()
                    .contains(r"\windowsapps\")
                    && std::fs::metadata(&canon).map(|m| m.len()).unwrap_or(0) == 0
                {
                    continue;
                }
                if canon.is_file() {
                    return Some(canon);
                }
            }
        }
    }
    None
}

fn read_pyvenv_home_dir(python_exe: &Path) -> Option<PathBuf> {
    let venv_root = python_exe.parent()?.parent()?;
    let cfg = venv_root.join("pyvenv.cfg");
    let text = std::fs::read_to_string(cfg).ok()?;
    for line in text.lines() {
        if let Some((k, v)) = line.split_once('=') {
            if k.trim().eq_ignore_ascii_case("home") {
                let p = PathBuf::from(v.trim());
                if p.is_dir() {
                    return clean_win_canon(&p).or(Some(p));
                }
            }
        }
    }
    None
}

fn sha256_file_hex(path: &Path) -> Option<String> {
    let mut f = std::fs::File::open(path).ok()?;
    let mut h = Sha256::new();
    std::io::copy(&mut f, &mut h).ok()?;
    Some(hex::encode(h.finalize()))
}

impl ToolPathsConfig {
    /// Discovers host binaries strictly from explicit environment overrides or `PATH`.
    /// Missing binaries stay `None` — never silently substitutes a different engine.
    pub fn discover_from_env_and_path(repo_root: &Path) -> Self {
        let exe_suffix = if cfg!(windows) { ".exe" } else { "" };
        let env_path = |k: &str| {
            std::env::var_os(k)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
        };

        let ffmpeg_exe = env_path("FRAMORA_FFMPEG_EXE")
            .or_else(|| {
                env_path("FRAMORA_EVAL_FFMPEG_BIN").map(|d| d.join(format!("ffmpeg{exe_suffix}")))
            })
            .and_then(|p| clean_win_canon(&p))
            .filter(|p| p.is_file())
            .or_else(|| find_exe_on_path(&format!("ffmpeg{exe_suffix}")));

        let ffprobe_exe = env_path("FRAMORA_FFPROBE_EXE")
            .or_else(|| {
                env_path("FRAMORA_EVAL_FFMPEG_BIN").map(|d| d.join(format!("ffprobe{exe_suffix}")))
            })
            .or_else(|| {
                ffmpeg_exe
                    .as_ref()
                    .and_then(|p| p.parent())
                    .map(|d| d.join(format!("ffprobe{exe_suffix}")))
            })
            .and_then(|p| clean_win_canon(&p))
            .filter(|p| p.is_file())
            .or_else(|| find_exe_on_path(&format!("ffprobe{exe_suffix}")));

        let py_name = if cfg!(windows) {
            "python.exe"
        } else {
            "python3"
        };
        let python_exe = env_path("FRAMORA_PYTHON_EXE")
            .or_else(|| {
                env_path("FRAMORA_EVAL_PY_VENV").map(|v| {
                    if cfg!(windows) {
                        v.join("Scripts").join(py_name)
                    } else {
                        v.join("bin").join(py_name)
                    }
                })
            })
            .and_then(|p| clean_win_canon(&p))
            .filter(|p| p.is_file())
            .or_else(|| find_exe_on_path(py_name));

        let mut python_extra_dirs = Vec::new();
        if let Some(d) = env_path("FRAMORA_EVAL_PY_DIR").and_then(|p| clean_win_canon(&p)) {
            push_unique_dir(&mut python_extra_dirs, d);
        }
        if let Some(raw_extra) = std::env::var_os("FRAMORA_PYTHON_EXTRA_DIRS") {
            for dir in std::env::split_paths(&raw_extra) {
                if let Some(canon) = clean_win_canon(&dir) {
                    push_unique_dir(&mut python_extra_dirs, canon);
                }
            }
        }
        if let Some(ref py) = python_exe {
            if let Some(parent) = py.parent() {
                push_unique_dir(&mut python_extra_dirs, parent.to_path_buf());
                if parent
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.eq_ignore_ascii_case("scripts") || n.eq_ignore_ascii_case("bin"))
                    .unwrap_or(false)
                {
                    if let Some(venv_root) = parent.parent() {
                        push_unique_dir(&mut python_extra_dirs, venv_root.to_path_buf());
                    }
                }
            }
            if let Some(home_dir) = read_pyvenv_home_dir(py) {
                push_unique_dir(&mut python_extra_dirs, home_dir);
            }
        }

        let blender_name = if cfg!(windows) {
            "blender.exe"
        } else {
            "blender"
        };
        let blender_exe = env_path("FRAMORA_BLENDER_EXE")
            .and_then(|p| clean_win_canon(&p))
            .filter(|p| p.is_file())
            .or_else(|| find_exe_on_path(blender_name));

        let models_dir = env_path("FRAMORA_MODELS_DIR")
            .and_then(|p| clean_win_canon(&p))
            .filter(|p| p.is_dir());

        let clean_repo = clean_win_canon(repo_root).unwrap_or_else(|| repo_root.to_path_buf());
        Self {
            ffmpeg_exe,
            ffprobe_exe,
            python_exe,
            blender_exe,
            models_dir,
            python_extra_dirs,
            workers_dir: clean_repo.join("workers"),
            schemas_dir: clean_repo.join("schemas"),
            server_py_dir: clean_repo.join("server").join("engine").join("py"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineRegistry {
    pub engines: BTreeMap<String, EngineRecord>,
    pub ffmpeg_license: Option<FfmpegDiscovery>,
    pub h264_encoder_probe: Option<HardwareEncoderProbeResult>,
}

impl EngineRegistry {
    /// Detects installed tools AND probes every enabled `AppContainerZeroCap` engine **inside
    /// its OS sandbox** (`ffmpeg`, `ffprobe`, `python_pillow`). Keeps `hyperframes` and `threejs`
    /// explicitly `Disabled` under ADR-001 Amendment 1 §1 & Owner Option 1 (`GAP-01`/`GAP-02`).
    pub fn detect_and_probe(
        cfg: &ToolPathsConfig,
        probe_scratch_root: &Path,
        journal_dir: Option<&Path>,
    ) -> Self {
        let mut engines = BTreeMap::new();
        let (ffmpeg_rec, ffmpeg_license, h264_probe) =
            probe_ffmpeg(cfg, probe_scratch_root, journal_dir);
        let ffprobe_rec = probe_ffprobe(cfg, probe_scratch_root, journal_dir);
        let blender_rec = probe_blender(cfg, probe_scratch_root, journal_dir);
        let py_records = probe_python_engines(cfg, probe_scratch_root, journal_dir);

        engines.insert(ENGINE_FFMPEG.to_string(), ffmpeg_rec);
        engines.insert(ENGINE_FFPROBE.to_string(), ffprobe_rec);
        engines.insert(ENGINE_BLENDER.to_string(), blender_rec);
        for rec in py_records {
            engines.insert(rec.id.clone(), rec);
        }
        engines.insert(
            ENGINE_HYPERFRAMES.to_string(),
            disabled_chromium_record(ENGINE_HYPERFRAMES, "HyperFrames HTML/Chromium Engine"),
        );
        engines.insert(
            ENGINE_THREEJS.to_string(),
            disabled_chromium_record(ENGINE_THREEJS, "Three.js 2.5D/3D Chromium Engine"),
        );

        Self {
            engines,
            ffmpeg_license,
            h264_encoder_probe: h264_probe,
        }
    }

    pub fn get(&self, id: &str) -> Option<&EngineRecord> {
        self.engines.get(id)
    }

    /// Requires `id` to be enabled, present, and verified working inside `AppContainerZeroCap`.
    /// Never silently substitutes another engine.
    pub fn require_ready(&self, id: &str) -> Result<&EngineRecord, String> {
        let Some(rec) = self.engines.get(id) else {
            return Err(format!("ENGINE_UNKNOWN: '{id}' is not registered"));
        };
        match rec.status {
            EngineStatus::Ready if rec.enabled && rec.sandbox_tested => Ok(rec),
            EngineStatus::Disabled => Err(format!(
                "ENGINE_DISABLED ({}): {}",
                rec.display_name,
                rec.reason.as_deref().unwrap_or(CHROMIUM_DISABLED_REASON)
            )),
            EngineStatus::Missing => Err(format!(
                "ENGINE_MISSING ({}): {}",
                rec.display_name,
                rec.reason
                    .as_deref()
                    .unwrap_or("Executable not found; install required tool cleanly")
            )),
            EngineStatus::SandboxFailed | EngineStatus::Ready => Err(format!(
                "ENGINE_SANDBOX_FAILED ({}): {}",
                rec.display_name,
                rec.reason
                    .as_deref()
                    .unwrap_or("Inside-sandbox capability check failed")
            )),
        }
    }

    /// Constructs a validated `AppContainerZeroCap` `SandboxPolicy` for running the engine or its worker.
    pub fn build_worker_policy(
        &self,
        id: &str,
        scratch_dir: PathBuf,
        output_dir: Option<PathBuf>,
        readonly_inputs: Vec<PathBuf>,
        acl_journal_dir: Option<PathBuf>,
    ) -> Result<SandboxPolicy, String> {
        let rec = self.require_ready(id)?;
        let mut policy = SandboxPolicy::for_tool(id, scratch_dir);
        policy.output_dir = output_dir;
        policy.readonly_input_dirs = readonly_inputs;
        let mut tool_dirs = rec.readonly_tool_dirs.clone();
        // Blender worker launches blender.exe through Python inside AppContainerZeroCap.
        if id == ENGINE_BLENDER {
            if let Ok(py) = self.require_ready(ENGINE_PYTHON_PILLOW) {
                for dir in &py.readonly_tool_dirs {
                    push_unique_dir(&mut tool_dirs, dir.clone());
                }
            }
        }
        policy.readonly_tool_dirs = tool_dirs;
        policy.acl_journal_dir = acl_journal_dir;
        policy.tier = SandboxTier::AppContainerZeroCap;
        policy.allow_network = false;
        policy.validate()?;
        Ok(policy)
    }

    /// Constructs a validated `AppContainerZeroCap` `SandboxPolicy` and `PATH` entries for
    /// running `workers/blender-worker/blender_worker.py` (requires Python + Blender).
    /// Fails closed if either engine is missing or failed `AppContainerZeroCap`.
    pub fn build_blender_worker_policy(
        &self,
        scratch_dir: PathBuf,
        output_dir: Option<PathBuf>,
        readonly_inputs: Vec<PathBuf>,
        acl_journal_dir: Option<PathBuf>,
    ) -> Result<(SandboxPolicy, Vec<PathBuf>), String> {
        let blender = self.require_ready(ENGINE_BLENDER)?;
        let py = self.require_ready(ENGINE_PYTHON_PILLOW)?;

        let mut tool_dirs = Vec::new();
        for dir in blender
            .readonly_tool_dirs
            .iter()
            .chain(py.readonly_tool_dirs.iter())
        {
            push_unique_dir(&mut tool_dirs, dir.clone());
        }
        let mut path_entries = Vec::new();
        for dir in blender.path_entries.iter().chain(py.path_entries.iter()) {
            push_unique_dir(&mut path_entries, dir.clone());
        }

        let mut policy = SandboxPolicy::for_tool(ENGINE_BLENDER, scratch_dir);
        policy.output_dir = output_dir;
        policy.readonly_input_dirs = readonly_inputs;
        policy.readonly_tool_dirs = tool_dirs;
        policy.acl_journal_dir = acl_journal_dir;
        policy.tier = SandboxTier::AppContainerZeroCap;
        policy.allow_network = false;
        policy.validate()?;
        Ok((policy, path_entries))
    }

    /// Constructs a validated `AppContainerZeroCap` `SandboxPolicy` and `PATH` entries for
    /// running `workers/ffmpeg-worker/ffmpeg_worker.py` (requires Python + FFmpeg + FFprobe).
    /// Fails closed if any of the three engines is missing or failed its sandbox probe.
    pub fn build_ffmpeg_worker_policy(
        &self,
        scratch_dir: PathBuf,
        output_dir: Option<PathBuf>,
        readonly_inputs: Vec<PathBuf>,
        acl_journal_dir: Option<PathBuf>,
    ) -> Result<(SandboxPolicy, Vec<PathBuf>), String> {
        let ffmpeg = self.require_ready(ENGINE_FFMPEG)?;
        let _ffprobe = self.require_ready(ENGINE_FFPROBE)?;
        let py = self.require_ready(ENGINE_PYTHON_PILLOW)?;

        let mut tool_dirs = Vec::new();
        for dir in py
            .readonly_tool_dirs
            .iter()
            .chain(ffmpeg.readonly_tool_dirs.iter())
        {
            push_unique_dir(&mut tool_dirs, dir.clone());
        }
        let mut path_entries = Vec::new();
        for dir in py.path_entries.iter().chain(ffmpeg.path_entries.iter()) {
            push_unique_dir(&mut path_entries, dir.clone());
        }

        let mut policy = SandboxPolicy::for_tool(ENGINE_FFMPEG, scratch_dir);
        policy.output_dir = output_dir;
        policy.readonly_input_dirs = readonly_inputs;
        policy.readonly_tool_dirs = tool_dirs;
        policy.acl_journal_dir = acl_journal_dir;
        policy.tier = SandboxTier::AppContainerZeroCap;
        policy.allow_network = false;
        policy.validate()?;
        Ok((policy, path_entries))
    }

    /// Resolves a C8 hardware-aware encoding profile plan backed by C1 inside-sandbox FFmpeg probes.
    pub fn resolve_profile_plan(
        &self,
        profile_id: &str,
        allow_hardware: bool,
        hw: &HardwareProfile,
    ) -> Result<HardwareAwareProfilePlan, String> {
        self.require_ready(ENGINE_FFMPEG)?;
        self.require_ready(ENGINE_FFPROBE)?;
        let probe = self
            .h264_encoder_probe
            .as_ref()
            .ok_or_else(|| "FFmpeg H.264 encoder probe missing".to_string())?;
        let encoder_plan: SelectedEncoderPlan = select_render_encoder(probe, allow_hardware)?;
        let profile = find_profile(profile_id)?;
        build_hardware_aware_profile_plan(profile, &encoder_plan, hw.logical_cpus, hw.total_ram_mb)
    }
}

fn disabled_chromium_record(id: &str, display_name: &str) -> EngineRecord {
    EngineRecord {
        id: id.to_string(),
        display_name: display_name.to_string(),
        tier: SandboxTier::RestrictedTokenFallback,
        enabled: false,
        status: EngineStatus::Disabled,
        sandbox_tested: false,
        version: None,
        binary_path: None,
        binary_sha256: None,
        readonly_tool_dirs: Vec::new(),
        path_entries: Vec::new(),
        reason: Some(CHROMIUM_DISABLED_REASON.to_string()),
        details: BTreeMap::new(),
    }
}

fn base_probe_policy(
    tool_id: &str,
    scratch: PathBuf,
    journal_dir: Option<&Path>,
    tool_dirs: Vec<PathBuf>,
) -> SandboxPolicy {
    let mut pol = SandboxPolicy::for_tool(tool_id, scratch);
    pol.tier = SandboxTier::AppContainerZeroCap;
    pol.readonly_tool_dirs = tool_dirs;
    pol.acl_journal_dir = journal_dir.map(Path::to_path_buf);
    pol.timeout_ms = 12_000;
    pol.max_processes = 4;
    pol.allow_gpu = false;
    pol
}

fn probe_ffmpeg(
    cfg: &ToolPathsConfig,
    scratch_root: &Path,
    journal_dir: Option<&Path>,
) -> (
    EngineRecord,
    Option<FfmpegDiscovery>,
    Option<HardwareEncoderProbeResult>,
) {
    let Some(ref exe) = cfg.ffmpeg_exe else {
        return (
            EngineRecord {
                id: ENGINE_FFMPEG.to_string(),
                display_name: "FFmpeg Renderer".to_string(),
                tier: SandboxTier::AppContainerZeroCap,
                enabled: true,
                status: EngineStatus::Missing,
                sandbox_tested: false,
                version: None,
                binary_path: None,
                binary_sha256: None,
                readonly_tool_dirs: Vec::new(),
                path_entries: Vec::new(),
                reason: Some(
                    "ffmpeg binary not found (set FRAMORA_FFMPEG_EXE or install FFmpeg)"
                        .to_string(),
                ),
                details: BTreeMap::new(),
            },
            None,
            None,
        );
    };

    let mut tool_dirs = Vec::new();
    if let Some(parent) = exe.parent() {
        push_unique_dir(&mut tool_dirs, parent.to_path_buf());
    }
    let sha = sha256_file_hex(exe);

    let sc_ver = scratch_root.join("c1_ffmpeg_ver");
    let pol_ver = base_probe_policy("probe", sc_ver, journal_dir, tool_dirs.clone());
    let ver_res =
        run_simple_sandbox_command(exe, &["-version".to_string()], &pol_ver, &tool_dirs, None);
    let ver_out = match ver_res {
        Ok(o) if o.exit_code == Some(0) && !o.timed_out => format!("{}\n{}", o.stdout, o.stderr),
        Ok(o) => {
            return (
                EngineRecord {
                    id: ENGINE_FFMPEG.to_string(),
                    display_name: "FFmpeg Renderer".to_string(),
                    tier: SandboxTier::AppContainerZeroCap,
                    enabled: true,
                    status: EngineStatus::SandboxFailed,
                    sandbox_tested: true,
                    version: None,
                    binary_path: Some(exe.clone()),
                    binary_sha256: sha,
                    readonly_tool_dirs: tool_dirs.clone(),
                    path_entries: tool_dirs,
                    reason: Some(format!(
                        "ffmpeg -version failed inside AppContainer (exit={:?}, timed_out={}): {}",
                        o.exit_code,
                        o.timed_out,
                        o.stderr.trim()
                    )),
                    details: BTreeMap::new(),
                },
                None,
                None,
            );
        }
        Err(e) => {
            return (
                EngineRecord {
                    id: ENGINE_FFMPEG.to_string(),
                    display_name: "FFmpeg Renderer".to_string(),
                    tier: SandboxTier::AppContainerZeroCap,
                    enabled: true,
                    status: EngineStatus::SandboxFailed,
                    sandbox_tested: true,
                    version: None,
                    binary_path: Some(exe.clone()),
                    binary_sha256: sha,
                    readonly_tool_dirs: tool_dirs.clone(),
                    path_entries: tool_dirs,
                    reason: Some(format!("ffmpeg AppContainer spawn failed: {e}")),
                    details: BTreeMap::new(),
                },
                None,
                None,
            );
        }
    };

    let license = classify_ffmpeg_license(&ver_out);

    let sc_enc = scratch_root.join("c1_ffmpeg_enc");
    let pol_enc = base_probe_policy("probe", sc_enc, journal_dir, tool_dirs.clone());
    let enc_list = run_simple_sandbox_command(
        exe,
        &["-hide_banner".to_string(), "-encoders".to_string()],
        &pol_enc,
        &tool_dirs,
        None,
    )
    .ok()
    .map(|o| o.stdout)
    .unwrap_or_default();

    let candidates: Vec<EncoderCandidate> =
        parse_h264_encoders_from_ffmpeg_output(&enc_list, std::env::consts::OS);
    let available_in_build: Vec<String> = candidates.iter().map(|c| c.name.clone()).collect();
    let mut attempts = Vec::new();
    let mut verified_working = Vec::new();

    for cand in candidates {
        let sc_try = scratch_root.join(format!("c1_enc_{}", cand.name));
        let mut pol_try = base_probe_policy("ffmpeg", sc_try, journal_dir, tool_dirs.clone());
        pol_try.timeout_ms = 8_000;
        let args = vec![
            "-hide_banner".to_string(),
            "-loglevel".to_string(),
            "error".to_string(),
            "-f".to_string(),
            "lavfi".to_string(),
            "-i".to_string(),
            "color=c=black:s=256x256:r=30:d=0.1".to_string(),
            "-c:v".to_string(),
            cand.name.clone(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
            "-frames:v".to_string(),
            "2".to_string(),
            "-f".to_string(),
            "null".to_string(),
            "-".to_string(),
        ];
        match run_simple_sandbox_command(exe, &args, &pol_try, &tool_dirs, None) {
            Ok(o) if o.exit_code == Some(0) && !o.timed_out => {
                attempts.push(EncoderAttempt {
                    encoder: cand.name.clone(),
                    is_hardware: cand.is_hardware,
                    working_in_sandbox: true,
                    detail: "ok".to_string(),
                });
                verified_working.push(cand);
            }
            Ok(o) => {
                attempts.push(EncoderAttempt {
                    encoder: cand.name,
                    is_hardware: cand.is_hardware,
                    working_in_sandbox: false,
                    detail: o.stderr.trim().chars().take(180).collect(),
                });
            }
            Err(e) => {
                attempts.push(EncoderAttempt {
                    encoder: cand.name,
                    is_hardware: cand.is_hardware,
                    working_in_sandbox: false,
                    detail: e,
                });
            }
        }
    }

    let enc_probe = HardwareEncoderProbeResult {
        os: std::env::consts::OS.to_string(),
        available_in_build,
        attempts,
        verified_working,
    };

    let status = if enc_probe.verified_working.is_empty() {
        EngineStatus::SandboxFailed
    } else {
        EngineStatus::Ready
    };
    let reason = if status == EngineStatus::SandboxFailed {
        Some("No H.264 encoder passed inside-AppContainer encode probe".to_string())
    } else {
        None
    };

    let mut details = BTreeMap::new();
    if let Ok(v) = serde_json::to_value(&license) {
        details.insert("license".to_string(), v);
    }
    if let Ok(v) = serde_json::to_value(&enc_probe) {
        details.insert("h264Probe".to_string(), v);
    }

    let mut full_tool_dirs = tool_dirs.clone();
    if cfg.schemas_dir.is_dir() {
        push_unique_dir(&mut full_tool_dirs, cfg.schemas_dir.clone());
    }
    if cfg.workers_dir.is_dir() {
        push_unique_dir(&mut full_tool_dirs, cfg.workers_dir.clone());
    }

    let rec = EngineRecord {
        id: ENGINE_FFMPEG.to_string(),
        display_name: "FFmpeg Renderer".to_string(),
        tier: SandboxTier::AppContainerZeroCap,
        enabled: true,
        status,
        sandbox_tested: true,
        version: Some(license.version_line.clone()),
        binary_path: Some(exe.clone()),
        binary_sha256: sha,
        readonly_tool_dirs: full_tool_dirs,
        path_entries: tool_dirs,
        reason,
        details,
    };

    (rec, Some(license), Some(enc_probe))
}

fn probe_ffprobe(
    cfg: &ToolPathsConfig,
    scratch_root: &Path,
    journal_dir: Option<&Path>,
) -> EngineRecord {
    let Some(ref exe) = cfg.ffprobe_exe else {
        return EngineRecord {
            id: ENGINE_FFPROBE.to_string(),
            display_name: "FFprobe Media Inspector".to_string(),
            tier: SandboxTier::AppContainerZeroCap,
            enabled: true,
            status: EngineStatus::Missing,
            sandbox_tested: false,
            version: None,
            binary_path: None,
            binary_sha256: None,
            readonly_tool_dirs: Vec::new(),
            path_entries: Vec::new(),
            reason: Some(
                "ffprobe binary not found (set FRAMORA_FFPROBE_EXE or install FFmpeg)".to_string(),
            ),
            details: BTreeMap::new(),
        };
    };

    let mut tool_dirs = Vec::new();
    if let Some(parent) = exe.parent() {
        push_unique_dir(&mut tool_dirs, parent.to_path_buf());
    }
    let sha = sha256_file_hex(exe);
    let sc = scratch_root.join("c1_ffprobe_ver");
    let pol = base_probe_policy("probe", sc, journal_dir, tool_dirs.clone());
    match run_simple_sandbox_command(exe, &["-version".to_string()], &pol, &tool_dirs, None) {
        Ok(o) if o.exit_code == Some(0) && !o.timed_out => {
            let ver = o.stdout.lines().next().map(|s| s.trim().to_string());
            EngineRecord {
                id: ENGINE_FFPROBE.to_string(),
                display_name: "FFprobe Media Inspector".to_string(),
                tier: SandboxTier::AppContainerZeroCap,
                enabled: true,
                status: EngineStatus::Ready,
                sandbox_tested: true,
                version: ver,
                binary_path: Some(exe.clone()),
                binary_sha256: sha,
                readonly_tool_dirs: tool_dirs.clone(),
                path_entries: tool_dirs,
                reason: None,
                details: BTreeMap::new(),
            }
        }
        Ok(o) => EngineRecord {
            id: ENGINE_FFPROBE.to_string(),
            display_name: "FFprobe Media Inspector".to_string(),
            tier: SandboxTier::AppContainerZeroCap,
            enabled: true,
            status: EngineStatus::SandboxFailed,
            sandbox_tested: true,
            version: None,
            binary_path: Some(exe.clone()),
            binary_sha256: sha,
            readonly_tool_dirs: tool_dirs.clone(),
            path_entries: tool_dirs,
            reason: Some(format!(
                "ffprobe -version failed inside AppContainer (exit={:?}): {}",
                o.exit_code,
                o.stderr.trim()
            )),
            details: BTreeMap::new(),
        },
        Err(e) => EngineRecord {
            id: ENGINE_FFPROBE.to_string(),
            display_name: "FFprobe Media Inspector".to_string(),
            tier: SandboxTier::AppContainerZeroCap,
            enabled: true,
            status: EngineStatus::SandboxFailed,
            sandbox_tested: true,
            version: None,
            binary_path: Some(exe.clone()),
            binary_sha256: sha,
            readonly_tool_dirs: tool_dirs.clone(),
            path_entries: tool_dirs,
            reason: Some(format!("ffprobe AppContainer spawn failed: {e}")),
            details: BTreeMap::new(),
        },
    }
}

fn probe_blender(
    cfg: &ToolPathsConfig,
    scratch_root: &Path,
    journal_dir: Option<&Path>,
) -> EngineRecord {
    let worker_script = cfg
        .workers_dir
        .join("blender-worker")
        .join("blender_worker.py");
    let Some(ref exe) = cfg.blender_exe else {
        return EngineRecord {
            id: ENGINE_BLENDER.to_string(),
            display_name: "Blender 3D Engine".to_string(),
            tier: SandboxTier::AppContainerZeroCap,
            enabled: true,
            status: EngineStatus::Missing,
            sandbox_tested: false,
            version: None,
            binary_path: None,
            binary_sha256: None,
            readonly_tool_dirs: Vec::new(),
            path_entries: Vec::new(),
            reason: Some(
                "blender executable not found (set FRAMORA_BLENDER_EXE or install Blender)"
                    .to_string(),
            ),
            details: BTreeMap::new(),
        };
    };
    if !worker_script.is_file() {
        return EngineRecord {
            id: ENGINE_BLENDER.to_string(),
            display_name: "Blender 3D Engine".to_string(),
            tier: SandboxTier::AppContainerZeroCap,
            enabled: true,
            status: EngineStatus::Missing,
            sandbox_tested: false,
            version: None,
            binary_path: Some(exe.clone()),
            binary_sha256: sha256_file_hex(exe),
            readonly_tool_dirs: Vec::new(),
            path_entries: Vec::new(),
            reason: Some(format!(
                "Worker script missing: {}",
                worker_script.display()
            )),
            details: BTreeMap::new(),
        };
    }

    let mut tool_dirs = Vec::new();
    let mut path_entries = Vec::new();
    if let Some(parent) = exe.parent() {
        push_unique_dir(&mut tool_dirs, parent.to_path_buf());
        push_unique_dir(&mut path_entries, parent.to_path_buf());
    }
    push_unique_dir(&mut tool_dirs, cfg.workers_dir.clone());
    if cfg.schemas_dir.is_dir() {
        push_unique_dir(&mut tool_dirs, cfg.schemas_dir.clone());
    }

    let sha = sha256_file_hex(exe);
    let mut pol = SandboxPolicy::for_tool(ENGINE_BLENDER, scratch_root.join("c1_blender_ver"));
    pol.tier = SandboxTier::AppContainerZeroCap;
    pol.allow_network = false;
    pol.readonly_tool_dirs = tool_dirs.clone();
    pol.acl_journal_dir = journal_dir.map(Path::to_path_buf);
    pol.timeout_ms = 30_000;

    let args = vec![
        "--background".to_string(),
        "--factory-startup".to_string(),
        "--disable-autoexec".to_string(),
        "--version".to_string(),
    ];
    let mut details = BTreeMap::new();
    details.insert("license".to_string(), serde_json::json!("GPL-3.0-or-later"));

    match run_simple_sandbox_command(exe, &args, &pol, &path_entries, None) {
        Ok(o) if o.exit_code == Some(0) && !o.timed_out => {
            let ver = o
                .stdout
                .lines()
                .find(|l| !l.trim().is_empty())
                .map(|l| l.trim().to_string());
            EngineRecord {
                id: ENGINE_BLENDER.to_string(),
                display_name: "Blender 3D Engine".to_string(),
                tier: SandboxTier::AppContainerZeroCap,
                enabled: true,
                status: EngineStatus::Ready,
                sandbox_tested: true,
                version: ver,
                binary_path: Some(exe.clone()),
                binary_sha256: sha,
                readonly_tool_dirs: tool_dirs,
                path_entries,
                reason: None,
                details,
            }
        }
        Ok(o) => EngineRecord {
            id: ENGINE_BLENDER.to_string(),
            display_name: "Blender 3D Engine".to_string(),
            tier: SandboxTier::AppContainerZeroCap,
            enabled: false,
            status: EngineStatus::SandboxFailed,
            sandbox_tested: true,
            version: None,
            binary_path: Some(exe.clone()),
            binary_sha256: sha,
            readonly_tool_dirs: tool_dirs,
            path_entries,
            reason: Some(format!(
                "ADR-001 Amendment 1 §2: blender failed inside AppContainerZeroCap (exit={:?}, timed_out={}): {}",
                o.exit_code,
                o.timed_out,
                o.stderr.trim()
            )),
            details,
        },
        Err(e) => EngineRecord {
            id: ENGINE_BLENDER.to_string(),
            display_name: "Blender 3D Engine".to_string(),
            tier: SandboxTier::AppContainerZeroCap,
            enabled: false,
            status: EngineStatus::SandboxFailed,
            sandbox_tested: true,
            version: None,
            binary_path: Some(exe.clone()),
            binary_sha256: sha,
            readonly_tool_dirs: tool_dirs,
            path_entries,
            reason: Some(format!(
                "ADR-001 Amendment 1 §2: blender AppContainerZeroCap spawn failed: {e}"
            )),
            details,
        },
    }
}

fn probe_python_engines(
    cfg: &ToolPathsConfig,
    scratch_root: &Path,
    journal_dir: Option<&Path>,
) -> Vec<EngineRecord> {
    let specs: &[(&str, &str, &str, &str)] = &[
        (
            ENGINE_PYTHON_PILLOW,
            "Python + Pillow Card Renderer",
            "pillow",
            "MIT-CMU (Pillow)",
        ),
        (
            ENGINE_FASTER_WHISPER,
            "Faster-Whisper Offline STT",
            "faster_whisper",
            "MIT (faster-whisper + ctranslate2)",
        ),
        (
            ENGINE_PYSCENEDETECT,
            "PySceneDetect Shot Analyzer",
            "pyscenedetect",
            "BSD-3-Clause (scenedetect)",
        ),
        (
            ENGINE_OPENCV,
            "OpenCV Video Analyzer",
            "opencv",
            "Apache-2.0 (opencv-python-headless)",
        ),
        (
            ENGINE_KOKORO,
            "Kokoro ONNX Local TTS",
            "kokoro",
            "MIT/Apache-2.0 (kokoro-onnx/onnxruntime); GPL-3.0 G2P dependency (phonemizer-fork/espeakng-loader)",
        ),
    ];

    let Some(ref py_exe) = cfg.python_exe else {
        return specs
            .iter()
            .map(|(id, name, _, lic)| {
                let mut details = BTreeMap::new();
                details.insert("license".to_string(), serde_json::json!(lic));
                EngineRecord {
                    id: (*id).to_string(),
                    display_name: (*name).to_string(),
                    tier: SandboxTier::AppContainerZeroCap,
                    enabled: true,
                    status: EngineStatus::Missing,
                    sandbox_tested: false,
                    version: None,
                    binary_path: None,
                    binary_sha256: None,
                    readonly_tool_dirs: Vec::new(),
                    path_entries: Vec::new(),
                    reason: Some(
                        "python executable not found (set FRAMORA_PYTHON_EXE or install Python 3)"
                            .to_string(),
                    ),
                    details,
                }
            })
            .collect();
    };

    let mut tool_dirs = cfg.python_extra_dirs.clone();
    let mut path_entries = Vec::new();
    if let Some(py_parent) = py_exe.parent() {
        push_unique_dir(&mut tool_dirs, py_parent.to_path_buf());
        push_unique_dir(&mut path_entries, py_parent.to_path_buf());
    }
    push_unique_dir(&mut tool_dirs, cfg.workers_dir.clone());
    push_unique_dir(&mut tool_dirs, cfg.server_py_dir.clone());
    if cfg.schemas_dir.is_dir() {
        push_unique_dir(&mut tool_dirs, cfg.schemas_dir.clone());
    }
    if let Some(ref ff) = cfg.ffmpeg_exe {
        if let Some(ff_dir) = ff.parent() {
            push_unique_dir(&mut tool_dirs, ff_dir.to_path_buf());
            push_unique_dir(&mut path_entries, ff_dir.to_path_buf());
        }
    }

    let dirs_for_engine = |id: &str| -> Vec<PathBuf> {
        let mut dirs = tool_dirs.clone();
        if matches!(id, ENGINE_FASTER_WHISPER | ENGINE_KOKORO) {
            if let Some(ref mdir) = cfg.models_dir {
                push_unique_dir(&mut dirs, mdir.clone());
            }
        }
        dirs
    };

    let sha = sha256_file_hex(py_exe);
    let sc = scratch_root.join("c1_py_suite");
    let mut pol = base_probe_policy("python", sc, journal_dir, tool_dirs.clone());
    pol.timeout_ms = 25_000;

    let extra_strs: Vec<String> = cfg
        .python_extra_dirs
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    let extra_json = serde_json::to_string(&extra_strs).unwrap_or_else(|_| "[]".to_string());

    let probe_code = r#"
import importlib, json, sys
for p in json.loads(sys.argv[1]):
    if p not in sys.path:
        sys.path.append(p)
res = {"python": ".".join(map(str, sys.version_info[:3])), "mods": {}}
def chk(name, fn):
    try:
        res["mods"][name] = {"ok": True, "ver": fn()}
    except Exception as exc:
        res["mods"][name] = {"ok": False, "err": str(exc)[:240]}
chk("pillow", lambda: importlib.import_module("PIL").__version__)
chk("faster_whisper", lambda: importlib.import_module("faster_whisper").__version__)
chk("pyscenedetect", lambda: importlib.import_module("scenedetect").__version__)
chk("opencv", lambda: importlib.import_module("cv2").__version__)
def chk_ko():
    importlib.import_module("kokoro_onnx")
    ort = importlib.import_module("onnxruntime")
    return f"kokoro-onnx + onnxruntime {ort.__version__}"
chk("kokoro", chk_ko)
print(json.dumps(res))
"#;

    let probe_res = run_simple_sandbox_command(
        py_exe,
        &["-c".to_string(), probe_code.to_string(), extra_json],
        &pol,
        &path_entries,
        None,
    );

    let script_ok = |id: &str| -> Result<(), String> {
        match id {
            ENGINE_PYTHON_PILLOW => {
                let a = cfg
                    .workers_dir
                    .join("legacy-worker")
                    .join("legacy_worker.py");
                let b = cfg.server_py_dir.join("render_shots.py");
                if a.is_file() && b.is_file() {
                    Ok(())
                } else {
                    Err(format!(
                        "Worker script missing: {} or {}",
                        a.display(),
                        b.display()
                    ))
                }
            }
            ENGINE_FASTER_WHISPER | ENGINE_KOKORO => {
                let a = cfg.workers_dir.join("audio-worker").join("audio_worker.py");
                if a.is_file() {
                    Ok(())
                } else {
                    Err(format!("Worker script missing: {}", a.display()))
                }
            }
            ENGINE_PYSCENEDETECT | ENGINE_OPENCV => {
                let a = cfg
                    .workers_dir
                    .join("vision-worker")
                    .join("vision_worker.py");
                if a.is_file() {
                    Ok(())
                } else {
                    Err(format!("Worker script missing: {}", a.display()))
                }
            }
            _ => Ok(()),
        }
    };

    match probe_res {
        Ok(o) if o.exit_code == Some(0) && !o.timed_out => {
            let parsed: Option<serde_json::Value> = serde_json::from_str(o.stdout.trim()).ok();
            let py_ver = parsed
                .as_ref()
                .and_then(|v| v.get("python"))
                .and_then(|v| v.as_str())
                .unwrap_or("3")
                .to_string();

            specs
                .iter()
                .map(|(id, name, mod_key, lic)| {
                    let mut details = BTreeMap::new();
                    details.insert("license".to_string(), serde_json::json!(lic));
                    if let Err(missing_msg) = script_ok(id) {
                        return EngineRecord {
                            id: (*id).to_string(),
                            display_name: (*name).to_string(),
                            tier: SandboxTier::AppContainerZeroCap,
                            enabled: true,
                            status: EngineStatus::Missing,
                            sandbox_tested: true,
                            version: None,
                            binary_path: Some(py_exe.clone()),
                            binary_sha256: sha.clone(),
                            readonly_tool_dirs: tool_dirs.clone(),
                            path_entries: path_entries.clone(),
                            reason: Some(missing_msg),
                            details,
                        };
                    }
                    let mod_info = parsed
                        .as_ref()
                        .and_then(|v| v.get("mods"))
                        .and_then(|m| m.get(*mod_key));
                    let is_ok = mod_info
                        .and_then(|m| m.get("ok"))
                        .and_then(|b| b.as_bool())
                        .unwrap_or(false);
                    if is_ok {
                        let mver = mod_info
                            .and_then(|m| m.get("ver"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("ok");
                        details.insert(
                            "capabilities".to_string(),
                            serde_json::json!({ "python": py_ver, "package": mver }),
                        );
                        EngineRecord {
                            id: (*id).to_string(),
                            display_name: (*name).to_string(),
                            tier: SandboxTier::AppContainerZeroCap,
                            enabled: true,
                            status: EngineStatus::Ready,
                            sandbox_tested: true,
                            version: Some(format!("Python {py_ver} + {mod_key} {mver}")),
                            binary_path: Some(py_exe.clone()),
                            binary_sha256: sha.clone(),
                            readonly_tool_dirs: dirs_for_engine(id),
                            path_entries: path_entries.clone(),
                            reason: None,
                            details,
                        }
                    } else {
                        let err_msg = mod_info
                            .and_then(|m| m.get("err"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("Python package import failed inside AppContainerZeroCap");
                        EngineRecord {
                            id: (*id).to_string(),
                            display_name: (*name).to_string(),
                            tier: SandboxTier::AppContainerZeroCap,
                            enabled: true,
                            status: EngineStatus::Missing,
                            sandbox_tested: true,
                            version: None,
                            binary_path: Some(py_exe.clone()),
                            binary_sha256: sha.clone(),
                            readonly_tool_dirs: tool_dirs.clone(),
                            path_entries: path_entries.clone(),
                            reason: Some(format!("{mod_key} missing: {err_msg}")),
                            details,
                        }
                    }
                })
                .collect()
        }
        Ok(o) => specs
            .iter()
            .map(|(id, name, _, lic)| {
                let mut details = BTreeMap::new();
                details.insert("license".to_string(), serde_json::json!(lic));
                EngineRecord {
                    id: (*id).to_string(),
                    display_name: (*name).to_string(),
                    tier: SandboxTier::AppContainerZeroCap,
                    enabled: true,
                    status: EngineStatus::SandboxFailed,
                    sandbox_tested: true,
                    version: None,
                    binary_path: Some(py_exe.clone()),
                    binary_sha256: sha.clone(),
                    readonly_tool_dirs: tool_dirs.clone(),
                    path_entries: path_entries.clone(),
                    reason: Some(format!(
                        "Python suite probe failed inside AppContainer (exit={:?}): {}",
                        o.exit_code,
                        o.stderr.trim()
                    )),
                    details,
                }
            })
            .collect(),
        Err(e) => specs
            .iter()
            .map(|(id, name, _, lic)| {
                let mut details = BTreeMap::new();
                details.insert("license".to_string(), serde_json::json!(lic));
                EngineRecord {
                    id: (*id).to_string(),
                    display_name: (*name).to_string(),
                    tier: SandboxTier::AppContainerZeroCap,
                    enabled: true,
                    status: EngineStatus::SandboxFailed,
                    sandbox_tested: true,
                    version: None,
                    binary_path: Some(py_exe.clone()),
                    binary_sha256: sha.clone(),
                    readonly_tool_dirs: tool_dirs.clone(),
                    path_entries: path_entries.clone(),
                    reason: Some(format!("Python AppContainer spawn failed: {e}")),
                    details,
                }
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disabled_and_missing_engines_fail_closed_with_no_silent_substitution() {
        let tmp = tempfile::tempdir().unwrap();
        let cfg = ToolPathsConfig {
            ffmpeg_exe: None,
            ffprobe_exe: None,
            python_exe: None,
            blender_exe: None,
            models_dir: None,
            python_extra_dirs: Vec::new(),
            workers_dir: tmp.path().join("workers"),
            schemas_dir: tmp.path().join("schemas"),
            server_py_dir: tmp.path().join("server/engine/py"),
        };
        let reg = EngineRegistry::detect_and_probe(&cfg, tmp.path(), None);

        for id in [
            ENGINE_FFMPEG,
            ENGINE_FFPROBE,
            ENGINE_PYTHON_PILLOW,
            ENGINE_BLENDER,
            ENGINE_FASTER_WHISPER,
            ENGINE_PYSCENEDETECT,
            ENGINE_OPENCV,
            ENGINE_KOKORO,
        ] {
            let err = reg.require_ready(id).unwrap_err();
            assert!(err.starts_with("ENGINE_MISSING"), "{id} -> {err}");
        }

        let err_hf = reg.require_ready(ENGINE_HYPERFRAMES).unwrap_err();
        assert!(
            err_hf.starts_with("ENGINE_DISABLED") && err_hf.contains("GAP-01"),
            "{err_hf}"
        );
        let err_three = reg.require_ready(ENGINE_THREEJS).unwrap_err();
        assert!(
            err_three.starts_with("ENGINE_DISABLED") && err_three.contains("GAP-02"),
            "{err_three}"
        );
    }
}
