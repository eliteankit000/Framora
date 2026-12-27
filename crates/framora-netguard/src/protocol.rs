//! Strict fixed-schema IPC protocol for `framora-netguard` (ADR-001 Amendment 1 Option A).
//! Zero arbitrary commands, shell strings, or firewall rule expressions are accepted.
//! STATUS: COMPILE-UNVERIFIED (pending VS Build Tools + Win11 SDK + Rust 1.92.0).

use serde::{Deserialize, Serialize};
use std::fmt;
use std::path::{Component, Path, PathBuf};

pub const NETGUARD_PROTOCOL_VERSION: u32 = 1;
pub const NETGUARD_SERVICE_NAME: &str = "FramoraNetGuard";
pub const PIPE_NAME: &str = r"\\.\pipe\framora-netguard-v1";
pub const MAX_FRAME_BYTES: usize = 64 * 1024;
pub const MAX_EXES_PER_JOB: usize = 8;
pub const MAX_CONCURRENT_JOBS: usize = 8;
pub const MAX_TTL_SECS: u64 = 1800;
pub const DEFAULT_TTL_SECS: u64 = 300;
pub const HKLM_CONFIG_SUBKEY: &str = r"SOFTWARE\FRAMORA\NetGuard";
/// Marker SID injected into every `RestrictedTokenFallback` process's `SidsToRestrict`.
/// Matched by `FramoraNetGuard`'s `FWPM_LAYER_RPC_UM` rule to block `Dnscache` (`DNSResolver`)
/// resolution calls strictly for FRAMORA restricted workers without affecting normal Windows apps.
pub const FRAMORA_RESTRICTED_WORKER_SID: &str = "S-1-9-1179795794-1380861266-1";

const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NetGuardError {
    PipeUnavailable(String),
    UntrustedServer(String),
    ProtocolViolation(String),
    Unauthorized(String),
    InvalidPath { path: PathBuf, reason: String },
    CapacityExceeded(String),
    WfpError(String),
    PlatformUnsupported,
}

impl fmt::Display for NetGuardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PipeUnavailable(m) => write!(f, "NETGUARD_UNAVAILABLE: {m}"),
            Self::UntrustedServer(m) => write!(f, "NETGUARD_UNTRUSTED_SERVER: {m}"),
            Self::ProtocolViolation(m) => write!(f, "NETGUARD_PROTOCOL_VIOLATION: {m}"),
            Self::Unauthorized(m) => write!(f, "NETGUARD_UNAUTHORIZED: {m}"),
            Self::InvalidPath { path, reason } => {
                write!(f, "NETGUARD_INVALID_PATH ({}): {reason}", path.display())
            }
            Self::CapacityExceeded(m) => write!(f, "NETGUARD_CAPACITY_EXCEEDED: {m}"),
            Self::WfpError(m) => write!(f, "NETGUARD_WFP_ERROR: {m}"),
            Self::PlatformUnsupported => {
                write!(f, "NETGUARD_PLATFORM_UNSUPPORTED: Windows only")
            }
        }
    }
}

impl std::error::Error for NetGuardError {}

/// Strict closed-set IPC requests. `deny_unknown_fields` rejects any injected keys such as `cmd`/`args`/`rule`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum NetGuardRequest {
    Status {
        protocol_version: u32,
    },
    RegisterJobBlock {
        protocol_version: u32,
        job_id: String,
        exe_paths: Vec<String>,
        ttl_secs: u64,
    },
    ReleaseJobBlock {
        protocol_version: u32,
        job_id: String,
        lease_token: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum NetGuardResponse {
    StatusOk {
        protocol_version: u32,
        service: String,
        wfp_dynamic_session_active: bool,
        active_leases: usize,
        allow_test_probe: bool,
        allowed_root: String,
    },
    Registered {
        protocol_version: u32,
        job_id: String,
        lease_token: String,
        filter_count: usize,
        expires_in_secs: u64,
    },
    Released {
        protocol_version: u32,
        job_id: String,
    },
    Error {
        protocol_version: u32,
        code: String,
        message: String,
    },
}

/// Validates a strictly bounded ASCII job identifier.
pub fn validate_job_id(job_id: &str) -> Result<(), NetGuardError> {
    if job_id.is_empty()
        || job_id.len() > 64
        || !job_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(NetGuardError::ProtocolViolation(
            "job_id must be 1..=64 ASCII alphanumeric, '-', or '_' characters".to_string(),
        ));
    }
    Ok(())
}

/// Validates a hex lease token format (64 lowercase/uppercase hex chars = 256 bits).
pub fn validate_lease_token(token: &str) -> Result<(), NetGuardError> {
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(NetGuardError::Unauthorized(
            "lease_token must be 64 hex characters".to_string(),
        ));
    }
    Ok(())
}

/// Constant-time byte comparison for lease tokens.
pub fn ct_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Rejects syntax-level unsafe Windows executable paths (relative, traversal, UNC, device, ADS, reserved).
pub fn validate_raw_exe_syntax(raw: &str) -> Result<PathBuf, NetGuardError> {
    let p = Path::new(raw);
    if raw.trim().is_empty() || raw.contains('\0') {
        return Err(NetGuardError::InvalidPath {
            path: p.to_path_buf(),
            reason: "Path is empty or contains NUL bytes".to_string(),
        });
    }
    if raw.starts_with(r"\\") || raw.starts_with("//") {
        return Err(NetGuardError::InvalidPath {
            path: p.to_path_buf(),
            reason: "UNC or device namespace path rejected".to_string(),
        });
    }
    if !p.is_absolute() {
        return Err(NetGuardError::InvalidPath {
            path: p.to_path_buf(),
            reason: "Executable path must be absolute".to_string(),
        });
    }
    let after_drive = raw.get(2..).unwrap_or(raw);
    if raw.len() >= 2 && raw.as_bytes()[1] == b':' {
        if !raw.as_bytes()[0].is_ascii_alphabetic() || after_drive.contains(':') {
            return Err(NetGuardError::InvalidPath {
                path: p.to_path_buf(),
                reason: "Invalid drive prefix or NTFS alternate data stream rejected".to_string(),
            });
        }
    } else {
        return Err(NetGuardError::InvalidPath {
            path: p.to_path_buf(),
            reason: "Windows drive-letter absolute path required".to_string(),
        });
    }
    for comp in p.components() {
        match comp {
            Component::ParentDir => {
                return Err(NetGuardError::InvalidPath {
                    path: p.to_path_buf(),
                    reason: "Parent traversal '..' rejected".to_string(),
                });
            }
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                let stem = s.split('.').next().unwrap_or("").to_ascii_uppercase();
                if WINDOWS_RESERVED_NAMES.contains(&stem.as_str()) {
                    return Err(NetGuardError::InvalidPath {
                        path: p.to_path_buf(),
                        reason: format!("Reserved Windows device name '{s}' rejected"),
                    });
                }
            }
            Component::Prefix(_) | Component::RootDir | Component::CurDir => {}
        }
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "exe" {
        return Err(NetGuardError::InvalidPath {
            path: p.to_path_buf(),
            reason: "Only canonical .exe binaries may be registered".to_string(),
        });
    }
    Ok(p.to_path_buf())
}

/// Ensures an unprivileged caller cannot use the helper to DoS OS binaries, browsers, or anything outside `allowed_root`.
pub fn is_path_under_allowed_root(candidate: &Path, allowed_root: &Path) -> bool {
    let norm = |p: &Path| {
        p.to_string_lossy()
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase()
    };
    let c = norm(candidate);
    let r = norm(allowed_root);
    if r.is_empty() || r.len() <= 3 {
        // Never treat a drive root (e.g. C:\) as an allowed root.
        return false;
    }
    // Explicitly block critical OS dirs regardless of configuration mis-setup.
    for blocked in [
        r":\windows\",
        r":\program files\",
        r":\program files (x86)\",
    ] {
        if c.contains(blocked) {
            return false;
        }
    }
    let prefix = format!("{r}\\");
    c.starts_with(&prefix)
}

pub fn decode_request_line(line: &str) -> Result<NetGuardRequest, NetGuardError> {
    if line.len() > MAX_FRAME_BYTES {
        return Err(NetGuardError::ProtocolViolation(format!(
            "Frame exceeds {MAX_FRAME_BYTES} byte limit"
        )));
    }
    serde_json::from_str::<NetGuardRequest>(line)
        .map_err(|e| NetGuardError::ProtocolViolation(format!("Invalid request schema: {e}")))
}

pub fn encode_response_line(resp: &NetGuardResponse) -> Result<String, NetGuardError> {
    let mut s = serde_json::to_string(resp)
        .map_err(|e| NetGuardError::ProtocolViolation(format!("Encode failed: {e}")))?;
    s.push('\n');
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_arbitrary_commands_and_unknown_fields() {
        assert!(decode_request_line(r#"{"op":"exec","cmd":"whoami"}"#).is_err());
        assert!(decode_request_line(
            r#"{"op":"status","protocol_version":1,"extra_shell":"cmd /c dir"}"#
        )
        .is_err());
        assert!(decode_request_line(&"a".repeat(MAX_FRAME_BYTES + 1)).is_err());
    }

    #[test]
    fn rejects_traversal_unc_ads_non_exe_and_os_paths() {
        assert!(validate_raw_exe_syntax(r"\\server\share\a.exe").is_err());
        assert!(validate_raw_exe_syntax(r"C:\FRAMORA\..\Windows\cmd.exe").is_err());
        assert!(validate_raw_exe_syntax(r"C:\FRAMORA\tools\node.exe:stream").is_err());
        assert!(validate_raw_exe_syntax(r"C:\FRAMORA\tools\script.bat").is_err());
        assert!(validate_raw_exe_syntax(r"tools\node.exe").is_err());
        assert!(validate_raw_exe_syntax(r"C:\FRAMORA\tools\node.exe").is_ok());

        let root = Path::new(r"D:\FRAMORA\tools");
        assert!(is_path_under_allowed_root(
            Path::new(r"D:\FRAMORA\tools\chromium\chrome.exe"),
            root
        ));
        assert!(!is_path_under_allowed_root(
            Path::new(r"C:\Windows\System32\svchost.exe"),
            Path::new(r"C:\")
        ));
        assert!(!is_path_under_allowed_root(
            Path::new(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
            root
        ));
        assert!(!is_path_under_allowed_root(
            Path::new(r"D:\FRAMORA\tools_evil\a.exe"),
            root
        ));
    }

    #[test]
    fn validates_tokens_and_constant_time_compare() {
        let tok_a = "a".repeat(64);
        let tok_b = "b".repeat(64);
        assert!(validate_lease_token(&tok_a).is_ok());
        assert!(validate_lease_token("short").is_err());
        assert!(ct_eq(&tok_a, &tok_a));
        assert!(!ct_eq(&tok_a, &tok_b));
        assert!(!ct_eq(&tok_a, "short"));
    }
}
