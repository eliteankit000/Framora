use crate::protocol::{parse_worker_line, HostMessage, WorkerMessage};
use framora_sandbox::{build_clean_env, ensure_dir_exists, ProcessTreeGuard, SandboxPolicy};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub struct WorkerRunResult {
    pub exit_code: Option<i32>,
    pub events: Vec<WorkerMessage>,
    pub stderr_tail: String,
    pub cancelled: bool,
}

/// Runs a single isolated worker speaking framed JSONL over stdin/stdout inside `ProcessTreeGuard`.
/// Guarantees clean minimal env, scratch cwd, bounded stderr capture, and process-tree kill on cancel.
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

    let guard = ProcessTreeGuard::create(policy)?;
    let clean_env = build_clean_env(policy, tool_path_entries);

    let mut cmd = Command::new(executable);
    cmd.args(args)
        .current_dir(&policy.scratch_dir)
        .env_clear()
        .envs(clean_env)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        cmd.creation_flags(
            framora_sandbox::CREATE_NO_WINDOW | framora_sandbox::BELOW_NORMAL_PRIORITY_CLASS,
        );
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed spawning worker: {e}"))?;
    if let Err(err) = guard.assign(&child) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(err);
    }

    if let Some(mut stdin) = child.stdin.take() {
        let line = serde_json::to_string(job_msg).map_err(|e| e.to_string())?;
        stdin
            .write_all(format!("{line}\n").as_bytes())
            .map_err(|e| format!("Failed writing job.start to worker: {e}"))?;
        let _ = stdin.flush();
    }

    let mut events = Vec::new();
    let mut cancelled = false;
    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line_res in reader.lines() {
            if cancel_flag.load(Ordering::Relaxed) {
                cancelled = true;
                let _ = guard.terminate_tree(130);
                break;
            }
            let Ok(line) = line_res else {
                break;
            };
            if line.trim().is_empty() {
                continue;
            }
            if let Ok(msg) = parse_worker_line(&line) {
                events.push(msg);
            }
        }
    }

    let status = child
        .wait()
        .map_err(|e| format!("Worker wait failed: {e}"))?;
    let mut stderr_tail = String::new();
    if let Some(stderr) = child.stderr.take() {
        use std::io::Read;
        let mut buf = Vec::with_capacity(8192);
        let _ = stderr.take(64 * 1024).read_to_end(&mut buf);
        stderr_tail = String::from_utf8_lossy(&buf).to_string();
    }

    Ok(WorkerRunResult {
        exit_code: status.code(),
        events,
        stderr_tail,
        cancelled,
    })
}
