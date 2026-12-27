//! Single-purpose WFP egress-block helper for FRAMORA Desktop (ADR-001 Amendment 1 Option A).
//!
//! STATUS: COMPILE-UNVERIFIED until VS2022 Build Tools + Windows 11 SDK + Rust 1.92.0 are installed.
//! SAFETY: Never install, start, or modify WFP/firewall state on developer laptops; install and
//! test ONLY inside the disposable VirtualBox Windows 11 trial VM.

pub mod client;
pub mod policy;
pub mod protocol;

#[cfg(windows)]
pub mod pipe_server;
#[cfg(windows)]
pub mod wfp;

pub use client::{ActiveBlockLease, NetGuardClient};
pub use protocol::{
    NetGuardError, NetGuardRequest, NetGuardResponse, NETGUARD_PROTOCOL_VERSION,
    NETGUARD_SERVICE_NAME, PIPE_NAME,
};
