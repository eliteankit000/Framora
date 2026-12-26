use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Explicit OS isolation tier applied to a worker process.
/// Never overclaim `RestrictedTokenFallback` as equivalent to network-isolated zero-cap AppContainer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SandboxTier {
    /// Zero-capability AppContainer (no default filesystem, registry, or network access).
    AppContainerZeroCap,
    /// Restricted token + Windows Job Object (used when GPU/D3D11 drivers cannot launch in zero-cap AppContainer).
    /// Non-admin Windows cannot install persistent WFP firewall blocks on this tier.
    RestrictedTokenFallback,
    /// Future POSIX placeholder (`bubblewrap` / `seccomp` / Seatbelt).
    UnixProcessGroup,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SandboxPolicy {
    pub project_dir: Option<PathBuf>,
    pub scratch_dir: PathBuf,
    pub readonly_tool_dirs: Vec<PathBuf>,
    pub allow_network: bool,
    pub allow_gpu: bool,
    pub max_memory_mb: u64,
    pub max_processes: u32,
    pub timeout_ms: u64,
    pub tier: SandboxTier,
}

impl SandboxPolicy {
    pub fn default_confined(scratch_dir: PathBuf) -> Self {
        Self {
            project_dir: None,
            scratch_dir,
            readonly_tool_dirs: Vec::new(),
            allow_network: false,
            allow_gpu: false,
            max_memory_mb: 1024,
            max_processes: 8,
            timeout_ms: 120_000,
            tier: if cfg!(windows) {
                SandboxTier::AppContainerZeroCap
            } else {
                SandboxTier::UnixProcessGroup
            },
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.max_memory_mb < 64 || self.max_memory_mb > 65_536 {
            return Err("maxMemoryMb out of bounds (64..=65536)".to_string());
        }
        if self.max_processes == 0 || self.max_processes > 64 {
            return Err("maxProcesses out of bounds (1..=64)".to_string());
        }
        if self.timeout_ms < 1000 || self.timeout_ms > 86_400_000 {
            return Err("timeoutMs out of bounds".to_string());
        }
        if !self.scratch_dir.is_absolute() {
            return Err("scratchDir must be an absolute canonical path".to_string());
        }
        Ok(())
    }
}

/// Strictly allowlisted minimal environment keys — matches `server/lib/media.ts` `buildChildProcessEnv`.
/// Guarantees API keys, session tokens, cookies, and Supabase credentials NEVER enter worker processes.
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
    env.insert("USERPROFILE".to_string(), scratch);
    env.insert("PYTHONUTF8".to_string(), "1".to_string());
    env.insert("PYTHONIOENCODING".to_string(), "utf-8".to_string());
    env
}

/// Checks that a worker-requested relative path resolves strictly inside `scratch_dir` or `project_dir`.
pub fn broker_resolve_scratch_path(policy: &SandboxPolicy, rel: &str) -> Result<PathBuf, String> {
    framora_core::path_guard::resolve_contained_path(&policy.scratch_dir, rel)
}

pub fn ensure_dir_exists(dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("Failed creating sandbox dir: {e}"))
}
