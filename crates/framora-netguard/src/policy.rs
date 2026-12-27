//! Pure state machine managing per-job WFP block leases and caller-PID lifecycle.
//! Separates policy enforcement from Win32 FFI so unit tests run cleanly without Admin/WFP.
//! STATUS: COMPILE-UNVERIFIED (pending VS Build Tools + Win11 SDK + Rust 1.92.0).

use crate::protocol::{
    ct_eq, validate_job_id, validate_lease_token, NetGuardError, DEFAULT_TTL_SECS,
    MAX_CONCURRENT_JOBS, MAX_EXES_PER_JOB, MAX_TTL_SECS,
};
use std::collections::BTreeMap;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct LeaseEntry {
    pub job_id: String,
    pub lease_token: String,
    pub client_pid: u32,
    pub filter_ids: Vec<u64>,
    pub exe_paths: Vec<String>,
    pub expires_at: Instant,
}

#[derive(Debug, Default)]
pub struct LeaseTable {
    entries: BTreeMap<String, LeaseEntry>,
}

impl LeaseTable {
    pub fn new() -> Self {
        Self {
            entries: BTreeMap::new(),
        }
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Validates registration invariants BEFORE touching kernel WFP filters.
    pub fn precheck_register(
        &self,
        job_id: &str,
        exe_paths: &[String],
        ttl_secs: u64,
    ) -> Result<u64, NetGuardError> {
        validate_job_id(job_id)?;
        if exe_paths.is_empty() {
            return Err(NetGuardError::ProtocolViolation(
                "exe_paths must contain at least one executable".to_string(),
            ));
        }
        if exe_paths.len() > MAX_EXES_PER_JOB {
            return Err(NetGuardError::CapacityExceeded(format!(
                "exe_paths count {} exceeds max {MAX_EXES_PER_JOB}",
                exe_paths.len()
            )));
        }
        if self.entries.contains_key(job_id) {
            return Err(NetGuardError::ProtocolViolation(format!(
                "job_id '{job_id}' already holds an active lease"
            )));
        }
        if self.entries.len() >= MAX_CONCURRENT_JOBS {
            return Err(NetGuardError::CapacityExceeded(format!(
                "Active leases reached max {MAX_CONCURRENT_JOBS}"
            )));
        }
        let bounded_ttl = if ttl_secs == 0 {
            DEFAULT_TTL_SECS
        } else {
            ttl_secs.min(MAX_TTL_SECS)
        };
        Ok(bounded_ttl)
    }

    pub fn insert(&mut self, entry: LeaseEntry) {
        self.entries.insert(entry.job_id.clone(), entry);
    }

    /// Verifies both lease_token (constant-time) and owning client PID (or explicit admin bypass = None).
    pub fn take_for_release(
        &mut self,
        job_id: &str,
        lease_token: &str,
        caller_pid: u32,
    ) -> Result<LeaseEntry, NetGuardError> {
        validate_job_id(job_id)?;
        validate_lease_token(lease_token)?;
        let Some(existing) = self.entries.get(job_id) else {
            return Err(NetGuardError::Unauthorized(format!(
                "Unknown job_id '{job_id}'"
            )));
        };
        if !ct_eq(&existing.lease_token, lease_token) {
            return Err(NetGuardError::Unauthorized(
                "Invalid lease_token".to_string(),
            ));
        }
        if existing.client_pid != caller_pid {
            return Err(NetGuardError::Unauthorized(
                "Only the registering client PID may release this lease".to_string(),
            ));
        }
        Ok(self.entries.remove(job_id).expect("checked present"))
    }

    /// Removes all leases that have expired or whose owning client PID has exited.
    pub fn reap_stale<F>(&mut self, now: Instant, is_pid_alive: F) -> Vec<LeaseEntry>
    where
        F: Fn(u32) -> bool,
    {
        let stale_ids: Vec<String> = self
            .entries
            .iter()
            .filter(|(_, e)| now >= e.expires_at || !is_pid_alive(e.client_pid))
            .map(|(id, _)| id.clone())
            .collect();
        let mut removed = Vec::with_capacity(stale_ids.len());
        for id in stale_ids {
            if let Some(entry) = self.entries.remove(&id) {
                removed.push(entry);
            }
        }
        removed
    }

    pub fn drain_all(&mut self) -> Vec<LeaseEntry> {
        let keys: Vec<String> = self.entries.keys().cloned().collect();
        keys.into_iter()
            .filter_map(|k| self.entries.remove(&k))
            .collect()
    }

    pub fn make_expiry(now: Instant, ttl_secs: u64) -> Instant {
        now + Duration::from_secs(ttl_secs)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_entry(id: &str, tok: &str, pid: u32, ttl_secs: u64) -> LeaseEntry {
        LeaseEntry {
            job_id: id.to_string(),
            lease_token: tok.to_string(),
            client_pid: pid,
            filter_ids: vec![1, 2, 3, 4],
            exe_paths: vec![r"D:\FRAMORA\tools\node\node.exe".to_string()],
            expires_at: LeaseTable::make_expiry(Instant::now(), ttl_secs),
        }
    }

    #[test]
    fn enforces_max_jobs_exes_and_ttl_cap() {
        let mut tbl = LeaseTable::new();
        assert_eq!(
            tbl.precheck_register("job1", &["a.exe".into()], 999_999)
                .unwrap(),
            MAX_TTL_SECS
        );
        assert!(tbl.precheck_register("job1", &[], 60).is_err());
        let too_many: Vec<String> = (0..=MAX_EXES_PER_JOB)
            .map(|i| format!("x{i}.exe"))
            .collect();
        assert!(tbl.precheck_register("job1", &too_many, 60).is_err());

        for i in 0..MAX_CONCURRENT_JOBS {
            tbl.insert(mk_entry(&format!("j{i}"), &"a".repeat(64), 100, 60));
        }
        assert!(tbl
            .precheck_register("overflow", &["a.exe".into()], 60)
            .is_err());
    }

    #[test]
    fn rejects_wrong_token_or_pid_and_reaps_dead_pid() {
        let mut tbl = LeaseTable::new();
        let good_tok = "1".repeat(64);
        let bad_tok = "2".repeat(64);
        tbl.insert(mk_entry("job_a", &good_tok, 4242, 60));

        assert!(tbl.take_for_release("job_a", &bad_tok, 4242).is_err());
        assert!(tbl.take_for_release("job_a", &good_tok, 9999).is_err());
        let released = tbl.take_for_release("job_a", &good_tok, 4242).unwrap();
        assert_eq!(released.job_id, "job_a");
        assert!(tbl.is_empty());

        tbl.insert(mk_entry("job_dead", &good_tok, 5555, 60));
        let reaped = tbl.reap_stale(Instant::now(), |pid| pid != 5555);
        assert_eq!(reaped.len(), 1);
        assert!(tbl.is_empty());
    }
}
