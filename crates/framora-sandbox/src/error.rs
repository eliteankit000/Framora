use std::fmt;
use std::path::PathBuf;

/// Typed fail-closed error returned by `framora-sandbox`.
/// No operation ever falls back to unsandboxed execution on error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SandboxError {
    InvalidPolicy(String),
    UnsafePath { path: PathBuf, reason: String },
    ReparsePointDetected(PathBuf),
    HardLinkDetected { path: PathBuf, link_count: u32 },
    ProtectedPathForbidden(PathBuf),
    UnsupportedFilesystem { path: PathBuf, fs_name: String },
    JournalIo(String),
    AppContainerSetup(String),
    DaclMutation { path: PathBuf, detail: String },
    JobObjectSetup(String),
    NetworkHelperUnavailable(String),
    SpawnFailed(String),
    QuotaExceeded { kind: String, detail: String },
    PlatformUnsupported(String),
}

impl fmt::Display for SandboxError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidPolicy(msg) => write!(f, "SANDBOX_INVALID_POLICY: {msg}"),
            Self::UnsafePath { path, reason } => {
                write!(f, "SANDBOX_UNSAFE_PATH ({}): {reason}", path.display())
            }
            Self::ReparsePointDetected(path) => write!(
                f,
                "SANDBOX_REPARSE_POINT_BLOCKED: symlink or junction detected at {}",
                path.display()
            ),
            Self::HardLinkDetected { path, link_count } => write!(
                f,
                "SANDBOX_HARDLINK_BLOCKED: {} has {link_count} links (> 1)",
                path.display()
            ),
            Self::ProtectedPathForbidden(path) => write!(
                f,
                "SANDBOX_PROTECTED_PATH_FORBIDDEN: refusing ACL grant on {}",
                path.display()
            ),
            Self::UnsupportedFilesystem { path, fs_name } => write!(
                f,
                "SANDBOX_UNSUPPORTED_FS: {} resides on '{}' without persistent DACLs",
                path.display(),
                fs_name
            ),
            Self::JournalIo(msg) => write!(f, "SANDBOX_JOURNAL_IO: {msg}"),
            Self::AppContainerSetup(msg) => write!(f, "SANDBOX_APPCONTAINER_SETUP: {msg}"),
            Self::DaclMutation { path, detail } => {
                write!(f, "SANDBOX_DACL_ERROR ({}): {detail}", path.display())
            }
            Self::JobObjectSetup(msg) => write!(f, "SANDBOX_JOB_OBJECT_ERROR: {msg}"),
            Self::NetworkHelperUnavailable(msg) => {
                write!(f, "SANDBOX_NETGUARD_UNAVAILABLE: {msg}")
            }
            Self::SpawnFailed(msg) => write!(f, "SANDBOX_SPAWN_FAILED: {msg}"),
            Self::QuotaExceeded { kind, detail } => {
                write!(f, "SANDBOX_QUOTA_EXCEEDED ({kind}): {detail}")
            }
            Self::PlatformUnsupported(msg) => write!(f, "SANDBOX_PLATFORM_UNSUPPORTED: {msg}"),
        }
    }
}

impl std::error::Error for SandboxError {}

impl From<SandboxError> for String {
    fn from(err: SandboxError) -> Self {
        err.to_string()
    }
}
