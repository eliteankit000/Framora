pub mod acl_journal;
pub mod error;
pub mod path_safety;
pub mod policy;
#[cfg(not(windows))]
pub mod unix;
#[cfg(windows)]
pub mod windows;

pub use error::SandboxError;
pub use policy::{
    broker_resolve_scratch_path, build_clean_env, ensure_dir_exists, SandboxPolicy, SandboxTier,
};

#[cfg(not(windows))]
pub use unix::{reconcile_stale_grants, SandboxedChild, UnixJobGuard as ProcessTreeGuard};
#[cfg(not(windows))]
pub fn current_process_is_elevated() -> bool {
    false
}
#[cfg(not(windows))]
pub fn strip_protected_dacl_tree(_root: &Path) -> Result<usize, SandboxError> {
    Ok(0)
}
#[cfg(windows)]
pub use windows::{
    appcontainer_profile_exists, current_process_handle_count, current_process_is_elevated,
    dacl_contains_sid_str, is_pid_alive, list_processes_matching_exe, reconcile_stale_grants,
    strip_protected_dacl_tree, wait_pids_terminated, SandboxedChild,
    WindowsJobGuard as ProcessTreeGuard, BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW,
};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::path_safety::{canonicalize_verified_sandbox_path, validate_raw_host_path};

    #[test]
    fn clean_env_strips_secrets_and_blocks_traversal() {
        std::env::set_var("OPENAI_API_KEY", "sk-test-secret-must-not-leak");
        let tmp = tempfile::tempdir().unwrap();
        let policy = SandboxPolicy::default_confined(tmp.path().to_path_buf());
        let env = build_clean_env(&policy, &[]);
        assert!(!env.contains_key("OPENAI_API_KEY"));
        assert!(!env
            .values()
            .any(|v| v.contains("sk-test-secret-must-not-leak")));
        assert!(broker_resolve_scratch_path(&policy, "../../etc/passwd").is_err());
        std::env::remove_var("OPENAI_API_KEY");
    }

    #[test]
    fn rejects_traversal_unc_device_ads_and_protected_roots() {
        assert!(validate_raw_host_path(std::path::Path::new("relative\\dir")).is_err());
        assert!(validate_raw_host_path(std::path::Path::new(r"\\server\share\foo")).is_err());
        assert!(validate_raw_host_path(std::path::Path::new(r"\\.\PhysicalDrive0")).is_err());
        assert!(validate_raw_host_path(std::path::Path::new(r"C:\foo\..\bar")).is_err());
        assert!(validate_raw_host_path(std::path::Path::new(r"C:\foo\file.txt:stream")).is_err());
        assert!(validate_raw_host_path(std::path::Path::new(r"C:\foo\CON")).is_err());

        assert!(
            canonicalize_verified_sandbox_path(std::path::Path::new(r"C:\"), true, false).is_err()
        );
        assert!(canonicalize_verified_sandbox_path(
            std::path::Path::new(r"C:\Windows\System32"),
            true,
            false
        )
        .is_err());
        if let Ok(profile) = std::env::var("USERPROFILE") {
            assert!(canonicalize_verified_sandbox_path(
                std::path::Path::new(&profile),
                true,
                false
            )
            .is_err());
        }
    }

    #[test]
    fn rejects_network_flag_without_signed_capability() {
        let tmp = tempfile::tempdir().unwrap();
        let mut policy = SandboxPolicy::default_confined(tmp.path().to_path_buf());
        policy.allow_network = true;
        assert!(policy.validate().is_err());

        for non_installer in [None, Some("ffmpeg"), Some("python"), Some("hyperframes")] {
            let mut bad_tier = SandboxPolicy::default_confined(tmp.path().to_path_buf());
            bad_tier.tier = SandboxTier::AppContainerInstallInternet;
            bad_tier.tool_id = non_installer.map(str::to_string);
            bad_tier.allow_network = true;
            assert!(
                bad_tier.validate().is_err(),
                "AppContainerInstallInternet must reject tool_id={non_installer:?}"
            );
        }

        let mut installer_ok = SandboxPolicy::default_confined(tmp.path().to_path_buf());
        installer_ok.tier = SandboxTier::AppContainerInstallInternet;
        installer_ok.tool_id = Some("tool_installer".to_string());
        installer_ok.allow_network = true;
        assert!(installer_ok.validate().is_ok());
    }

    #[test]
    fn rejects_restricted_token_for_non_chromium_tools() {
        let tmp = tempfile::tempdir().unwrap();
        for tool in ["ffmpeg", "ffprobe", "python", "node", "blender"] {
            let mut policy = SandboxPolicy::for_tool(tool, tmp.path().to_path_buf());
            policy.tier = SandboxTier::RestrictedTokenFallback;
            assert!(
                policy.validate().is_err(),
                "ADR-001 Amendment 1 forbids RestrictedTokenFallback for {tool}"
            );
        }
        for tool in ["hyperframes", "threejs"] {
            let policy = SandboxPolicy::for_tool(tool, tmp.path().to_path_buf());
            let err = policy.validate().expect_err(
                "Option 1 / ADR-001 Amendment 1 §1 keeps HyperFrames and Three.js disabled",
            );
            assert!(
                err.contains("DISABLED") && err.contains("GAP-01") && err.contains("GAP-02"),
                "expected clear disabled reason for {tool}, got: {err}"
            );
        }
        let mut vm_probe = SandboxPolicy::for_tool("vm_test_probe", tmp.path().to_path_buf());
        vm_probe.tier = SandboxTier::RestrictedTokenFallback;
        assert!(
            vm_probe.validate().is_ok(),
            "expected RestrictedTokenFallback allowed by policy for vm_test_probe"
        );
    }

    #[test]
    fn rejects_control_char_args_and_tampered_executable_hash() {
        use crate::path_safety::{validate_sandbox_args, verify_executable_integrity};

        assert!(validate_sandbox_args(&["-version".into(), "input.mp4".into()]).is_ok());
        assert!(validate_sandbox_args(&["-c".into(), "import sys\nprint('ok')".into()]).is_ok());
        for bad_arg in ["bad\0arg", "bad\rarg", "bad\narg", "bad\x07arg"] {
            let err = validate_sandbox_args(&[bad_arg.to_string()])
                .expect_err("control characters in subprocess args must be rejected fail-closed");
            assert!(
                err.to_string().contains("SANDBOX_UNSAFE_ARG_CONTROL_CHAR"),
                "unexpected arg error: {err}"
            );
        }
        assert!(validate_sandbox_args(&["-c".into(), "import os\0evil".into()]).is_err());

        let tmp = tempfile::tempdir().unwrap();
        let mut policy = SandboxPolicy::default_confined(tmp.path().to_path_buf());
        policy.expected_executable_sha256 = Some("not-a-valid-sha256".to_string());
        assert!(policy.validate().is_err());

        let fake_exe = tmp.path().join("worker.exe");
        std::fs::write(&fake_exe, b"trusted-worker-binary-v1").unwrap();
        let (real_hash, _) = framora_core::path_guard::sha256_file(&fake_exe).unwrap();
        assert!(verify_executable_integrity(&fake_exe, Some(&real_hash)).is_ok());

        std::fs::write(&fake_exe, b"replaced-trojan-binary").unwrap();
        let err = verify_executable_integrity(&fake_exe, Some(&real_hash))
            .expect_err("tampered/replaced executable must fail closed before spawn");
        assert!(
            err.to_string()
                .contains("SANDBOX_EXECUTABLE_SHA256_MISMATCH"),
            "unexpected hash mismatch error: {err}"
        );
    }
}
