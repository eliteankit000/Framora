use crate::protocol::{parse_worker_line, HostMessage, WorkerMessage};
use framora_sandbox::{ensure_dir_exists, reconcile_stale_grants, SandboxPolicy, SandboxedChild};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct WorkerRunResult {
    pub exit_code: Option<i32>,
    pub events: Vec<WorkerMessage>,
    pub stderr_tail: String,
    pub cancelled: bool,
    pub timed_out: bool,
    pub quota_exceeded: Option<String>,
}

impl WorkerRunResult {
    pub fn is_clean_job_done(&self) -> bool {
        !self.cancelled
            && !self.timed_out
            && self.quota_exceeded.is_none()
            && self.exit_code == Some(0)
            && self
                .events
                .iter()
                .any(|e| matches!(e, WorkerMessage::JobDone { .. }))
    }

    pub fn non_retryable_error_reason(&self) -> Option<String> {
        if self.cancelled {
            return Some("Job cancelled by host".to_string());
        }
        if let Some(ref q) = self.quota_exceeded {
            return Some(q.clone());
        }
        for ev in &self.events {
            if let WorkerMessage::JobError {
                code,
                message,
                retryable,
                ..
            } = ev
            {
                if !retryable {
                    return Some(format!("{code}: {message}"));
                }
            }
        }
        None
    }
}

#[derive(Debug, Clone)]
pub struct RetryPolicy {
    pub max_retries: u32,
    pub initial_backoff_ms: u64,
    pub max_backoff_ms: u64,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            max_retries: 2,
            initial_backoff_ms: 150,
            max_backoff_ms: 2_000,
        }
    }
}

#[derive(Debug, Clone)]
pub struct SupervisedWorkerSpec<'a> {
    pub executable: &'a Path,
    pub args: &'a [String],
    pub policy: &'a SandboxPolicy,
    pub tool_path_entries: &'a [PathBuf],
    pub job_msg: &'a HostMessage,
}

#[derive(Debug, Clone)]
pub struct SupervisorRunReport {
    pub result: WorkerRunResult,
    pub attempts: u32,
    pub recovered_from_crash: bool,
    pub retry_history: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct SimpleSandboxCommandOutput {
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub stdout: String,
    pub stderr: String,
}

fn dir_used_bytes(root: &Path, depth: usize) -> u64 {
    if depth > 32 || !root.exists() {
        return 0;
    }
    let Ok(meta) = std::fs::symlink_metadata(root) else {
        return 0;
    };
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }
    let Ok(entries) = std::fs::read_dir(root) else {
        return 0;
    };
    let mut total = 0u64;
    for entry in entries.flatten() {
        total = total.saturating_add(dir_used_bytes(&entry.path(), depth + 1));
    }
    total
}

/// Runs a non-JSONL CLI probe/command strictly inside `framora-sandbox` (`AppContainerZeroCap`),
/// collecting bounded stdout/stderr, enforcing timeout, and guaranteeing zero surviving processes.
pub fn run_simple_sandbox_command(
    executable: &Path,
    args: &[String],
    policy: &SandboxPolicy,
    tool_path_entries: &[PathBuf],
    stdin_payload: Option<&[u8]>,
) -> Result<SimpleSandboxCommandOutput, String> {
    policy.validate()?;
    ensure_dir_exists(&policy.scratch_dir)?;

    let mut child = SandboxedChild::spawn(executable, args, policy, tool_path_entries)
        .map_err(|e| e.to_string())?;

    if let Some(payload) = stdin_payload {
        if let Some(mut si) = child.stdin.take() {
            let _ = si.write_all(payload);
            let _ = si.flush();
        }
    } else {
        drop(child.stdin.take());
    }

    let stdout_handle = child.stdout.take().map(|stdout| {
        std::thread::spawn(move || {
            let mut buf = Vec::with_capacity(8192);
            let _ = stdout.take(256 * 1024).read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).to_string()
        })
    });
    let stderr_handle = child.stderr.take().map(|stderr| {
        std::thread::spawn(move || {
            let mut buf = Vec::with_capacity(8192);
            let _ = stderr.take(128 * 1024).read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).to_string()
        })
    });

    let start = Instant::now();
    let timeout = Duration::from_millis(policy.timeout_ms);
    let mut timed_out = false;
    let mut exit_code = None;
    loop {
        if start.elapsed() >= timeout {
            timed_out = true;
            let _ = child.terminate_tree(124);
            break;
        }
        if let Some(code) = child.try_wait().map_err(|e| e.to_string())? {
            exit_code = Some(code);
            break;
        }
        std::thread::sleep(Duration::from_millis(25));
    }

    if timed_out && exit_code.is_none() {
        exit_code = child
            .wait_timeout(Duration::from_secs(2))
            .map_err(|e| e.to_string())?;
    }

    let stdout = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    child.cleanup().map_err(|e| e.to_string())?;

    Ok(SimpleSandboxCommandOutput {
        exit_code,
        timed_out,
        stdout,
        stderr,
    })
}

/// Runs a single isolated worker speaking framed JSONL over stdin/stdout strictly inside `framora-sandbox`.
/// Enforces AppContainer + NTFS ACLs + Job Object + wall-clock timeout + cancel + disk/output quotas.
/// Never falls back to unsandboxed execution.
pub fn run_worker_job(
    executable: &Path,
    args: &[String],
    policy: &SandboxPolicy,
    tool_path_entries: &[PathBuf],
    job_msg: &HostMessage,
    cancel_flag: Arc<AtomicBool>,
) -> Result<WorkerRunResult, String> {
    run_worker_job_with_progress(
        executable,
        args,
        policy,
        tool_path_entries,
        job_msg,
        cancel_flag,
        None,
    )
}

/// Same isolated worker runner as `run_worker_job`, streaming every parsed `WorkerMessage`
/// (`Progress`, `Log`, `Artifact`, `JobDone`, `JobError`) to `on_event` in real time.
pub fn run_worker_job_with_progress<'cb>(
    executable: &Path,
    args: &[String],
    policy: &SandboxPolicy,
    tool_path_entries: &[PathBuf],
    job_msg: &HostMessage,
    cancel_flag: Arc<AtomicBool>,
    mut on_event: Option<&mut (dyn FnMut(&WorkerMessage) + 'cb)>,
) -> Result<WorkerRunResult, String> {
    policy.validate()?;
    ensure_dir_exists(&policy.scratch_dir)?;

    let mut child = SandboxedChild::spawn(executable, args, policy, tool_path_entries)
        .map_err(|e| e.to_string())?;

    if let Some(mut stdin) = child.stdin.take() {
        let line = serde_json::to_string(job_msg).map_err(|e| e.to_string())?;
        stdin
            .write_all(format!("{line}\n").as_bytes())
            .map_err(|e| format!("Failed writing job.start to worker: {e}"))?;
        let _ = stdin.flush();
        drop(stdin);
    }

    let (tx, rx) = mpsc::channel::<WorkerMessage>();
    let stdout_handle = child.stdout.take().map(|stdout| {
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line_res in reader.lines() {
                let Ok(line) = line_res else {
                    break;
                };
                if line.trim().is_empty() {
                    continue;
                }
                if let Ok(msg) = parse_worker_line(&line) {
                    let _ = tx.send(msg);
                }
            }
        })
    });

    let stderr_handle = child.stderr.take().map(|stderr| {
        std::thread::spawn(move || {
            let mut buf = Vec::with_capacity(8192);
            let _ = stderr.take(64 * 1024).read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).to_string()
        })
    });

    let start = Instant::now();
    let mut last_quota_check = Instant::now();
    let mut events = Vec::new();
    let mut cancelled = false;
    let mut timed_out = false;
    let mut quota_exceeded: Option<String> = None;
    let mut exit_code: Option<i32> = None;

    let mut record_event = |msg: WorkerMessage| {
        if let Some(cb) = on_event.as_deref_mut() {
            cb(&msg);
        }
        events.push(msg);
    };

    loop {
        while let Ok(msg) = rx.try_recv() {
            record_event(msg);
        }

        if cancel_flag.load(Ordering::Relaxed) {
            cancelled = true;
            let _ = child.terminate_tree(130);
            break;
        }

        if start.elapsed().as_millis() as u64 >= policy.timeout_ms {
            timed_out = true;
            let _ = child.terminate_tree(124);
            break;
        }

        if last_quota_check.elapsed() >= Duration::from_millis(200) {
            last_quota_check = Instant::now();
            let scratch_bytes = dir_used_bytes(&policy.scratch_dir, 0);
            if scratch_bytes > policy.max_scratch_bytes {
                quota_exceeded = Some(format!(
                    "Scratch quota exceeded ({scratch_bytes} > {} bytes)",
                    policy.max_scratch_bytes
                ));
                let _ = child.terminate_tree(125);
                break;
            }
            if let Some(ref out_dir) = policy.output_dir {
                let out_bytes = dir_used_bytes(out_dir, 0);
                if out_bytes > policy.max_output_bytes {
                    quota_exceeded = Some(format!(
                        "Output quota exceeded ({out_bytes} > {} bytes)",
                        policy.max_output_bytes
                    ));
                    let _ = child.terminate_tree(125);
                    break;
                }
            }
        }

        if let Some(code) = child.try_wait().map_err(|e| e.to_string())? {
            exit_code = Some(code);
            break;
        }

        match rx.recv_timeout(Duration::from_millis(40)) {
            Ok(msg) => record_event(msg),
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                if let Some(code) = child
                    .wait_timeout(Duration::from_secs(2))
                    .map_err(|e| e.to_string())?
                {
                    exit_code = Some(code);
                    break;
                }
            }
        }
    }

    if exit_code.is_none() {
        exit_code = child
            .wait_timeout(Duration::from_secs(3))
            .map_err(|e| e.to_string())?;
    }

    if let Some(h) = stdout_handle {
        let _ = h.join();
    }
    while let Ok(msg) = rx.try_recv() {
        record_event(msg);
    }

    let stderr_tail = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    child.cleanup().map_err(|e| e.to_string())?;

    Ok(WorkerRunResult {
        exit_code,
        events,
        stderr_tail,
        cancelled,
        timed_out,
        quota_exceeded,
    })
}

/// Runs a supervised worker job with upfront crash recovery (`reconcile_stale_grants`),
/// live progress streaming, cancellation, and bounded retries on transient crashes or retryable
/// `job.error` events. Never retries cancellation, quota violations, policy errors, or
/// non-retryable worker failures, and guarantees zero orphaned child processes.
pub fn run_worker_job_supervised<'cb>(
    spec: &SupervisedWorkerSpec<'_>,
    cancel_flag: Arc<AtomicBool>,
    retry_policy: &RetryPolicy,
    mut on_event: Option<&mut (dyn FnMut(&WorkerMessage) + 'cb)>,
) -> Result<SupervisorRunReport, String> {
    spec.policy.validate()?;
    let recovered_from_crash = reconcile_stale_grants(&spec.policy.effective_journal_dir())
        .map(|n| n > 0)
        .unwrap_or(false);

    let max_attempts = retry_policy.max_retries.saturating_add(1).clamp(1, 5);
    let mut retry_history = Vec::new();
    let mut attempts = 0u32;

    loop {
        attempts += 1;
        let res = run_worker_job_with_progress(
            spec.executable,
            spec.args,
            spec.policy,
            spec.tool_path_entries,
            spec.job_msg,
            Arc::clone(&cancel_flag),
            on_event.as_deref_mut(),
        )?;

        if res.is_clean_job_done() {
            return Ok(SupervisorRunReport {
                result: res,
                attempts,
                recovered_from_crash,
                retry_history,
            });
        }

        if let Some(reason) = res.non_retryable_error_reason() {
            retry_history.push(format!("attempt {attempts} non-retryable: {reason}"));
            return Ok(SupervisorRunReport {
                result: res,
                attempts,
                recovered_from_crash,
                retry_history,
            });
        }

        let summary = if res.timed_out {
            format!("attempt {attempts} timed out")
        } else if let Some(WorkerMessage::JobError { code, message, .. }) = res
            .events
            .iter()
            .rev()
            .find(|e| matches!(e, WorkerMessage::JobError { .. }))
        {
            format!("attempt {attempts} retryable error {code}: {message}")
        } else {
            format!(
                "attempt {attempts} crashed cleanly (exit={:?}, err={})",
                res.exit_code,
                res.stderr_tail.trim().chars().take(160).collect::<String>()
            )
        };
        retry_history.push(summary);

        if attempts >= max_attempts {
            return Ok(SupervisorRunReport {
                result: res,
                attempts,
                recovered_from_crash,
                retry_history,
            });
        }

        let backoff = retry_policy
            .initial_backoff_ms
            .saturating_mul(1u64 << (attempts - 1).min(5))
            .min(retry_policy.max_backoff_ms);
        let sleep_deadline = Instant::now() + Duration::from_millis(backoff);
        while Instant::now() < sleep_deadline {
            if cancel_flag.load(Ordering::Relaxed) {
                return Ok(SupervisorRunReport {
                    result: WorkerRunResult {
                        cancelled: true,
                        ..res
                    },
                    attempts,
                    recovered_from_crash,
                    retry_history,
                });
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}
