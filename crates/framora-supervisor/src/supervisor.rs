use crate::protocol::{parse_worker_line, HostMessage, WorkerMessage};
use framora_sandbox::{ensure_dir_exists, SandboxPolicy, SandboxedChild};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::time::{Duration, Instant};

pub struct WorkerRunResult {
    pub exit_code: Option<i32>,
    pub events: Vec<WorkerMessage>,
    pub stderr_tail: String,
    pub cancelled: bool,
    pub timed_out: bool,
    pub quota_exceeded: Option<String>,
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

    loop {
        while let Ok(msg) = rx.try_recv() {
            events.push(msg);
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
            Ok(msg) => events.push(msg),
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
        events.push(msg);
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
