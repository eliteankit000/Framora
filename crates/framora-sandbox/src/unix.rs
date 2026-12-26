//! Future POSIX sandbox implementation placeholder (macOS Seatbelt / Linux bubblewrap+seccomp).
//! On non-Windows hosts, `SandboxedChild::spawn` fails closed with `PlatformUnsupported`.
use crate::error::SandboxError;
use crate::policy::SandboxPolicy;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::Child;
use std::time::Duration;

pub struct UnixJobGuard;

impl UnixJobGuard {
    pub fn create(policy: &SandboxPolicy) -> Result<Self, String> {
        policy.validate()?;
        Ok(Self)
    }

    pub fn assign(&self, _child: &Child) -> Result<(), String> {
        Ok(())
    }

    pub fn terminate_tree(&self, _exit_code: u32) -> Result<(), String> {
        Ok(())
    }
}

pub fn reconcile_stale_grants(_journal_dir: &Path) -> Result<usize, SandboxError> {
    Ok(0)
}

pub struct SandboxedChild {
    pub stdin: Option<File>,
    pub stdout: Option<File>,
    pub stderr: Option<File>,
}

impl SandboxedChild {
    pub fn spawn(
        _executable: &Path,
        _args: &[String],
        _policy: &SandboxPolicy,
        _tool_path_entries: &[PathBuf],
    ) -> Result<Self, SandboxError> {
        Err(SandboxError::PlatformUnsupported(
            "POSIX OS sandbox (bubblewrap/Seatbelt) not yet implemented on this host".to_string(),
        ))
    }

    pub fn pid(&self) -> u32 {
        0
    }

    pub fn terminate_tree(&self, _exit_code: u32) -> Result<(), String> {
        Ok(())
    }

    pub fn try_wait(&self) -> Result<Option<i32>, SandboxError> {
        Ok(Some(1))
    }

    pub fn wait_timeout(&self, _timeout: Duration) -> Result<Option<i32>, SandboxError> {
        Ok(Some(1))
    }

    pub fn cleanup(self) -> Result<(), SandboxError> {
        Ok(())
    }
}
