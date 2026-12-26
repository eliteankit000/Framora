//! Future POSIX sandbox implementation placeholder (macOS Seatbelt / Linux bubblewrap+seccomp).
use crate::policy::SandboxPolicy;
use std::process::Child;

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
