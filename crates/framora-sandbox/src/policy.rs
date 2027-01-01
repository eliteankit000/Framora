use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Authoritative reason why Headless Chromium workers (`hyperframes`, `threejs`) are disabled
/// under ADR-001 Amendment 1 §1 and Owner Option 1 (`2026-12-28`).
pub const CHROMIUM_DISABLED_REASON: &str = "ADR-001 Amendment 1 §1 & Owner Option 1 (2026-12-28): RestrictedTokenFallback failed Win11 VM Gate 1 DNS egress blocking (Dnscache local ncalrpc bypasses FWPM_LAYER_RPC_UM, GAP-01) and real Chromium Low-Integrity execution is unverified in VM (GAP-02)";

/// Explicit OS isolation tier applied to a worker process.
/// Never overclaim `RestrictedTokenFallback` as equivalent to network-isolated zero-cap AppContainer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SandboxTier {
    /// Zero-capability AppContainer (no capabilities granted; inherits `ALL APPLICATION PACKAGES` RX only on standard Windows paths).
    AppContainerZeroCap,
    /// Less Privileged AppContainer (`PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY = OPT_OUT`, zero capabilities).
    AppContainerLpac,
    /// Restricted token + Windows Job Object fallback (requires explicit owner decision if ever enabled).
    RestrictedTokenFallback,
    /// Temporary installation-only AppContainer granting `internetClient` (`S-1-15-3-1`) exclusively
    /// while `tool_id == Some("tool_installer")`. Never permitted for rendering or analysis workers.
    AppContainerInstallInternet,
    /// Future POSIX placeholder (`bubblewrap` / `seccomp` / Seatbelt).
    UnixProcessGroup,
}

fn default_max_process_memory_mb() -> u64 {
    768
}

fn default_cpu_rate_percent() -> u32 {
    80
}

fn default_max_output_bytes() -> u64 {
    512 * 1024 * 1024
}

fn default_max_scratch_bytes() -> u64 {
    1024 * 1024 * 1024
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxPolicy {
    pub project_dir: Option<PathBuf>,
    pub scratch_dir: PathBuf,
    #[serde(default)]
    pub output_dir: Option<PathBuf>,
    #[serde(default)]
    pub readonly_input_dirs: Vec<PathBuf>,
    pub readonly_tool_dirs: Vec<PathBuf>,
    #[serde(default)]
    pub acl_journal_dir: Option<PathBuf>,
    pub allow_network: bool,
    /// Only valid with `SandboxTier::AppContainerInstallInternet` (`tool_id == "tool_installer"`)
    /// when a local test server on LAN/loopback serves fixtures; never used for render workers.
    #[serde(default)]
    pub allow_installer_private_network: bool,
    pub allow_gpu: bool,
    pub max_memory_mb: u64,
    #[serde(default = "default_max_process_memory_mb")]
    pub max_process_memory_mb: u64,
    pub max_processes: u32,
    #[serde(default = "default_cpu_rate_percent")]
    pub cpu_rate_percent: u32,
    pub timeout_ms: u64,
    #[serde(default = "default_max_output_bytes")]
    pub max_output_bytes: u64,
    #[serde(default = "default_max_scratch_bytes")]
    pub max_scratch_bytes: u64,
    #[serde(default = "default_true")]
    pub grant_executable_parent_rx: bool,
    #[serde(default = "default_true")]
    pub strict_hardlink_check: bool,
    /// Additional executable paths (e.g. FRAMORA-managed Chromium binary spawned by Node)
    /// that `framora-netguard` must block via kernel WFP before launching a `RestrictedTokenFallback` worker.
    #[serde(default)]
    pub extra_netguard_blocked_exes: Vec<PathBuf>,
    /// Optional lowercase hex SHA-256 digest pinning the canonical target executable before spawn.
    #[serde(default)]
    pub expected_executable_sha256: Option<String>,
    /// Explicit tool class enforcing ADR-001 Amendment 1: `RestrictedTokenFallback` is restricted
    /// strictly to `"hyperframes"`, `"threejs"`, or `"vm_test_probe"`.
    #[serde(default)]
    pub tool_id: Option<String>,
    pub tier: SandboxTier,
}

impl SandboxPolicy {
    pub fn default_confined(scratch_dir: PathBuf) -> Self {
        Self {
            project_dir: None,
            scratch_dir,
            output_dir: None,
            readonly_input_dirs: Vec::new(),
            readonly_tool_dirs: Vec::new(),
            acl_journal_dir: None,
            allow_network: false,
            allow_installer_private_network: false,
            allow_gpu: false,
            max_memory_mb: 1024,
            max_process_memory_mb: 768,
            max_processes: 8,
            cpu_rate_percent: 80,
            timeout_ms: 120_000,
            max_output_bytes: 512 * 1024 * 1024,
            max_scratch_bytes: 1024 * 1024 * 1024,
            grant_executable_parent_rx: true,
            strict_hardlink_check: true,
            extra_netguard_blocked_exes: Vec::new(),
            expected_executable_sha256: None,
            tool_id: None,
            tier: if cfg!(windows) {
                SandboxTier::AppContainerZeroCap
            } else {
                SandboxTier::UnixProcessGroup
            },
        }
    }

    /// Per-tool safe baseline resource limits.
    pub fn for_tool(tool_id: &str, scratch_dir: PathBuf) -> Self {
        let mut policy = Self::default_confined(scratch_dir);
        policy.tool_id = Some(tool_id.to_string());
        match tool_id {
            "probe" => {
                policy.max_memory_mb = 256;
                policy.max_process_memory_mb = 192;
                policy.max_processes = 4;
                policy.cpu_rate_percent = 50;
                policy.timeout_ms = 20_000;
                policy.max_output_bytes = 64 * 1024 * 1024;
                policy.max_scratch_bytes = 128 * 1024 * 1024;
            }
            "ffmpeg" => {
                policy.max_memory_mb = 2048;
                policy.max_process_memory_mb = 1536;
                policy.max_processes = 8;
                policy.cpu_rate_percent = 85;
                policy.timeout_ms = 300_000;
                policy.max_output_bytes = 2 * 1024 * 1024 * 1024;
                policy.max_scratch_bytes = 4 * 1024 * 1024 * 1024;
            }
            "hyperframes" | "threejs" => {
                policy.max_memory_mb = 2560;
                policy.max_process_memory_mb = 1536;
                policy.max_processes = 20;
                policy.cpu_rate_percent = 85;
                policy.timeout_ms = 300_000;
                policy.allow_gpu = true;
                // Chromium enforces its own multi-process AppContainer renderer/GPU sandbox
                // (`chromiumSandbox: true`) which conflicts with an outer AppContainer named-pipe broker.
                if cfg!(windows) {
                    policy.tier = SandboxTier::RestrictedTokenFallback;
                }
            }
            "blender" => {
                policy.max_memory_mb = 4096;
                policy.max_process_memory_mb = 3584;
                policy.max_processes = 12;
                policy.cpu_rate_percent = 90;
                policy.timeout_ms = 600_000;
                policy.allow_gpu = true;
            }
            _ => {}
        }
        policy
    }

    pub fn effective_journal_dir(&self) -> PathBuf {
        if let Some(ref dir) = self.acl_journal_dir {
            return dir.clone();
        }
        self.scratch_dir
            .parent()
            .unwrap_or(&self.scratch_dir)
            .join(".framora-sandbox-journal")
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.max_memory_mb < 32 || self.max_memory_mb > 65_536 {
            return Err("maxMemoryMb out of bounds (32..=65536)".to_string());
        }
        if self.max_process_memory_mb < 16 || self.max_process_memory_mb > self.max_memory_mb {
            return Err(format!(
                "maxProcessMemoryMb out of bounds (16..={})",
                self.max_memory_mb
            ));
        }
        if self.max_processes == 0 || self.max_processes > 64 {
            return Err("maxProcesses out of bounds (1..=64)".to_string());
        }
        if self.cpu_rate_percent == 0 || self.cpu_rate_percent > 100 {
            return Err("cpuRatePercent out of bounds (1..=100)".to_string());
        }
        if self.timeout_ms < 500 || self.timeout_ms > 86_400_000 {
            return Err("timeoutMs out of bounds (500..=86400000)".to_string());
        }
        if self.max_output_bytes < 1024 || self.max_scratch_bytes < 1024 {
            return Err("output/scratch quotas must be >= 1024 bytes".to_string());
        }
        if !self.scratch_dir.is_absolute() {
            return Err("scratchDir must be an absolute path".to_string());
        }
        if let Some(ref out) = self.output_dir {
            if !out.is_absolute() {
                return Err("outputDir must be an absolute path".to_string());
            }
        }
        for p in &self.readonly_input_dirs {
            if !p.is_absolute() {
                return Err(format!(
                    "readonlyInputDirs entry must be absolute: {}",
                    p.display()
                ));
            }
        }
        for p in &self.readonly_tool_dirs {
            if !p.is_absolute() {
                return Err(format!(
                    "readonlyToolDirs entry must be absolute: {}",
                    p.display()
                ));
            }
        }
        if let Some(ref hash) = self.expected_executable_sha256 {
            let clean = hash.trim();
            if clean.len() != 64 || !clean.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err(
                    "expectedExecutableSha256 must be a 64-character hex SHA-256 digest"
                        .to_string(),
                );
            }
        }
        let is_tool_installer_net = self.tier == SandboxTier::AppContainerInstallInternet
            && self.tool_id.as_deref() == Some("tool_installer");
        if self.tier == SandboxTier::AppContainerInstallInternet && !is_tool_installer_net {
            return Err(
                "AppContainerInstallInternet is restricted exclusively to tool_id=\"tool_installer\""
                    .to_string(),
            );
        }
        if self.allow_installer_private_network && !is_tool_installer_net {
            return Err(
                "allowInstallerPrivateNetwork is restricted exclusively to tool_installer"
                    .to_string(),
            );
        }
        if self.allow_network && !is_tool_installer_net {
            return Err(
                "allowNetwork=true rejected: network egress is denied by default without explicit signed capability approval"
                    .to_string(),
            );
        }
        // Option 1 & ADR-001 Amendment 1 §1: Headless Chromium workers (`hyperframes`, `threejs`)
        // stay DISABLED until RestrictedTokenFallback proves DNS + Chromium Low-Integrity safety on real Windows.
        if matches!(
            self.tool_id.as_deref(),
            Some("hyperframes") | Some("threejs")
        ) {
            return Err(format!(
                "Chromium worker {:?} is DISABLED ({CHROMIUM_DISABLED_REASON})",
                self.tool_id
            ));
        }
        // ADR-001 Amendment 1 §1 & §2: RestrictedTokenFallback is strictly limited to
        // disposable VM Gate 1 probe tests while Chromium engines remain disabled.
        // Blender, FFmpeg, FFprobe, Python, and standalone Node MUST remain in AppContainerZeroCap.
        if self.tier == SandboxTier::RestrictedTokenFallback {
            let allowed = matches!(self.tool_id.as_deref(), Some("vm_test_probe"));
            if !allowed {
                return Err(format!(
                    "RestrictedTokenFallback denied for tool_id={:?}: ADR-001 Amendment 1 & Option 1 permit it only for disabled Chromium (once proved) or vm_test_probe",
                    self.tool_id
                ));
            }
        }
        Ok(())
    }
}

/// Strictly allowlisted minimal environment keys.
/// Guarantees API keys, session tokens, cookies, and credentials NEVER enter worker processes.
const ALLOWED_ENV_KEYS: &[&str] = &[
    "SYSTEMROOT",
    "WINDIR",
    "COMSPEC",
    "SYSTEMDRIVE",
    "PATHEXT",
    "LANG",
    "LC_ALL",
    "TZ",
    "PYTHONUTF8",
    "PYTHONIOENCODING",
];

pub fn build_clean_env(
    policy: &SandboxPolicy,
    tool_path_entries: &[PathBuf],
) -> BTreeMap<String, String> {
    let mut env = BTreeMap::new();
    for key in ALLOWED_ENV_KEYS {
        if let Ok(val) = std::env::var(key) {
            env.insert((*key).to_string(), val);
        }
    }
    let sep = if cfg!(windows) { ";" } else { ":" };
    let mut path_parts: Vec<String> = tool_path_entries
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    if cfg!(windows) {
        if let Ok(sysroot) = std::env::var("SYSTEMROOT") {
            path_parts.push(format!("{sysroot}\\System32"));
        }
    } else {
        path_parts.push("/usr/bin".to_string());
        path_parts.push("/bin".to_string());
    }
    env.insert("PATH".to_string(), path_parts.join(sep));

    let scratch = policy.scratch_dir.to_string_lossy().to_string();
    env.insert("TEMP".to_string(), scratch.clone());
    env.insert("TMP".to_string(), scratch.clone());
    env.insert("TMPDIR".to_string(), scratch.clone());
    env.insert("HOME".to_string(), scratch.clone());
    // Chrome 136+ DevTools non-default `--user-data-dir` validation checks `%USERPROFILE%`.
    // Keep APPDATA/LOCALAPPDATA/TEMP/HOME strictly inside `scratch_dir`; only preserve OS USERPROFILE
    // for RestrictedTokenFallback+GPU browser launches so Chrome initializes its own AppContainer sandbox cleanly.
    if policy.tier == SandboxTier::RestrictedTokenFallback && policy.allow_gpu {
        if let Ok(up) = std::env::var("USERPROFILE") {
            env.insert("USERPROFILE".to_string(), up);
        } else {
            env.insert("USERPROFILE".to_string(), scratch.clone());
        }
    } else {
        env.insert("USERPROFILE".to_string(), scratch.clone());
    }
    // Win32 CreateProcessW inside AppContainer resolves `%LOCALAPPDATA%`; redirect safely to scratch.
    env.insert("LOCALAPPDATA".to_string(), scratch.clone());
    env.insert("APPDATA".to_string(), scratch);
    env.insert("PYTHONUTF8".to_string(), "1".to_string());
    env.insert("PYTHONIOENCODING".to_string(), "utf-8".to_string());
    env
}

/// Checks that a worker-requested relative path resolves strictly inside `scratch_dir`.
pub fn broker_resolve_scratch_path(policy: &SandboxPolicy, rel: &str) -> Result<PathBuf, String> {
    framora_core::path_guard::resolve_contained_path(&policy.scratch_dir, rel)
}

pub fn ensure_dir_exists(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("Failed creating sandbox dir: {e}"))
}
