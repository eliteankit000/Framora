pub mod policy;
#[cfg(not(windows))]
pub mod unix;
#[cfg(windows)]
pub mod windows;

pub use policy::{
    broker_resolve_scratch_path, build_clean_env, ensure_dir_exists, SandboxPolicy, SandboxTier,
};

#[cfg(not(windows))]
pub use unix::UnixJobGuard as ProcessTreeGuard;
#[cfg(windows)]
pub use windows::{
    WindowsJobGuard as ProcessTreeGuard, BELOW_NORMAL_PRIORITY_CLASS, CREATE_NO_WINDOW,
};

#[cfg(test)]
mod tests {
    use super::*;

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
}
