#![cfg(windows)]

use framora_sandbox::{
    list_processes_matching_exe, wait_pids_terminated, SandboxPolicy, SandboxTier, SandboxedChild,
};
use framora_supervisor::protocol::{HostMessage, WorkerLimits};
use framora_supervisor::supervisor::run_worker_job;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempfile::TempDir;

#[test]
fn supervisor_enforces_timeout_cancel_and_disk_quota_over_sandbox_tree() {
    // Locate sibling built `sandbox_probe.exe` next to current test binary in target/debug/deps -> target/debug
    let cur_exe = std::env::current_exe().unwrap();
    let deps_dir = cur_exe.parent().unwrap();
    let debug_dir = deps_dir.parent().unwrap();
    let sibling_probe = deps_dir.join("sandbox_probe.exe");
    let probe_exe = std::env::var_os("FRAMORA_SANDBOX_PROBE_EXE")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.exists())
        .or_else(|| sibling_probe.exists().then_some(sibling_probe))
        .unwrap_or_else(|| debug_dir.join("sandbox_probe.exe"));
    if !probe_exe.exists() {
        let cargo_bin = std::env::var("CARGO").unwrap_or_else(|_| "cargo".to_string());
        let st = std::process::Command::new(cargo_bin)
            .args(["build", "-p", "framora-sandbox", "--bin", "sandbox_probe"])
            .status()
            .expect("failed invoking cargo build for sandbox_probe");
        assert!(st.success(), "cargo build sandbox_probe failed");
    }
    assert!(
        probe_exe.exists(),
        "Expected built sandbox_probe.exe at {}",
        probe_exe.display()
    );

    let base = TempDir::new().unwrap();
    let journal = base.path().join("sup_journal");

    // 1. Timeout enforcement kills hung process tree
    {
        let scratch = base.path().join("timeout_scratch");
        std::fs::create_dir_all(&scratch).unwrap();
        let pid_file = scratch.join("timeout_pids.txt");

        let mut policy = SandboxPolicy::for_tool("probe", scratch.clone());
        policy.acl_journal_dir = Some(journal.clone());
        policy.timeout_ms = 700;
        policy.tier = SandboxTier::AppContainerZeroCap;

        let msg = HostMessage::JobStart {
            protocol_version: 1,
            job_id: "job_timeout".to_string(),
            node_id: "n1".to_string(),
            scratch_dir: scratch.to_string_lossy().to_string(),
            inputs: serde_json::json!({}),
            config: serde_json::json!({}),
            limits: WorkerLimits {
                max_memory_mb: 256,
                max_processes: 4,
                timeout_ms: 700,
                allow_network: false,
                allow_gpu: false,
            },
        };
        let cancel = Arc::new(AtomicBool::new(false));
        let started = Instant::now();
        let res = run_worker_job(
            &probe_exe,
            &[
                "spawn-tree".into(),
                probe_exe.to_string_lossy().into(),
                pid_file.to_string_lossy().into(),
                "30000".into(),
            ],
            &policy,
            &[],
            &msg,
            cancel,
        )
        .unwrap();
        assert!(res.timed_out, "expected timed_out=true");
        assert!(
            started.elapsed() < Duration::from_secs(12),
            "timeout took too long: {:?}",
            started.elapsed()
        );
        if pid_file.exists() {
            let pids: Vec<u32> = std::fs::read_to_string(&pid_file)
                .unwrap()
                .split(',')
                .filter_map(|s| s.trim().parse::<u32>().ok())
                .collect();
            wait_pids_terminated(&pids, Duration::from_secs(5))
                .expect("process(es) survived timeout!");
        }
    }

    // 2. Cancel flag kills hung child + grandchild immediately
    {
        let scratch = base.path().join("cancel_scratch");
        std::fs::create_dir_all(&scratch).unwrap();
        let pid_file = scratch.join("cancel_pids.txt");

        let mut policy = SandboxPolicy::for_tool("probe", scratch.clone());
        policy.acl_journal_dir = Some(journal.clone());
        policy.timeout_ms = 30_000;
        policy.tier = SandboxTier::AppContainerZeroCap;

        let msg = HostMessage::JobStart {
            protocol_version: 1,
            job_id: "job_cancel".to_string(),
            node_id: "n2".to_string(),
            scratch_dir: scratch.to_string_lossy().to_string(),
            inputs: serde_json::json!({}),
            config: serde_json::json!({}),
            limits: WorkerLimits {
                max_memory_mb: 256,
                max_processes: 4,
                timeout_ms: 30_000,
                allow_network: false,
                allow_gpu: false,
            },
        };
        let cancel = Arc::new(AtomicBool::new(false));
        let cancel_bg = Arc::clone(&cancel);
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(450));
            cancel_bg.store(true, Ordering::Relaxed);
        });
        let started = Instant::now();
        let res = run_worker_job(
            &probe_exe,
            &[
                "spawn-tree".into(),
                probe_exe.to_string_lossy().into(),
                pid_file.to_string_lossy().into(),
                "30000".into(),
            ],
            &policy,
            &[],
            &msg,
            cancel,
        )
        .unwrap();
        assert!(res.cancelled, "expected cancelled=true");
        assert!(started.elapsed() < Duration::from_secs(12));
        if pid_file.exists() {
            let pids: Vec<u32> = std::fs::read_to_string(&pid_file)
                .unwrap()
                .split(',')
                .filter_map(|s| s.trim().parse::<u32>().ok())
                .collect();
            wait_pids_terminated(&pids, Duration::from_secs(5))
                .expect("process(es) survived cancel!");
        }
    }

    // 3. Scratch disk quota termination
    {
        let scratch = base.path().join("quota_scratch");
        std::fs::create_dir_all(&scratch).unwrap();

        let mut policy = SandboxPolicy::for_tool("probe", scratch.clone());
        policy.acl_journal_dir = Some(journal.clone());
        policy.timeout_ms = 15_000;
        policy.max_scratch_bytes = 64 * 1024;
        policy.tier = SandboxTier::AppContainerZeroCap;

        let msg = HostMessage::JobStart {
            protocol_version: 1,
            job_id: "job_quota".to_string(),
            node_id: "n3".to_string(),
            scratch_dir: scratch.to_string_lossy().to_string(),
            inputs: serde_json::json!({}),
            config: serde_json::json!({}),
            limits: WorkerLimits {
                max_memory_mb: 256,
                max_processes: 4,
                timeout_ms: 15_000,
                allow_network: false,
                allow_gpu: false,
            },
        };
        let cancel = Arc::new(AtomicBool::new(false));
        let res = run_worker_job(
            &probe_exe,
            &[
                "quota-spam".into(),
                scratch.to_string_lossy().into(),
                "512".into(),
            ],
            &policy,
            &[],
            &msg,
            cancel,
        )
        .unwrap();
        assert!(
            res.quota_exceeded.is_some(),
            "expected quota_exceeded=Some(...), got None (exit={:?}, err={})",
            res.exit_code,
            res.stderr_tail
        );
    }

    // 3b. Separate `output_dir` `max_output_bytes` quota termination
    {
        let scratch = base.path().join("outquota_scratch");
        let output = base.path().join("outquota_output");
        std::fs::create_dir_all(&scratch).unwrap();
        std::fs::create_dir_all(&output).unwrap();

        let mut policy = SandboxPolicy::for_tool("probe", scratch.clone());
        policy.output_dir = Some(output.clone());
        policy.acl_journal_dir = Some(journal.clone());
        policy.timeout_ms = 15_000;
        policy.max_scratch_bytes = 10 * 1024 * 1024;
        policy.max_output_bytes = 64 * 1024;
        policy.tier = SandboxTier::AppContainerZeroCap;

        let msg = HostMessage::JobStart {
            protocol_version: 1,
            job_id: "job_out_quota".to_string(),
            node_id: "n3b".to_string(),
            scratch_dir: scratch.to_string_lossy().to_string(),
            inputs: serde_json::json!({}),
            config: serde_json::json!({}),
            limits: WorkerLimits {
                max_memory_mb: 256,
                max_processes: 4,
                timeout_ms: 15_000,
                allow_network: false,
                allow_gpu: false,
            },
        };
        let cancel = Arc::new(AtomicBool::new(false));
        let res = run_worker_job(
            &probe_exe,
            &[
                "quota-spam".into(),
                output.to_string_lossy().into(),
                "512".into(),
            ],
            &policy,
            &[],
            &msg,
            cancel,
        )
        .unwrap();
        assert!(
            res.quota_exceeded
                .as_deref()
                .unwrap_or("")
                .contains("Output quota"),
            "expected Output quota exceeded, got {:?}",
            res.quota_exceeded
        );
    }

    // 4. Probe ALL APPLICATION PACKAGES vs LPAC path readability on host paths
    for tier in [
        SandboxTier::AppContainerZeroCap,
        SandboxTier::AppContainerLpac,
    ] {
        let scratch = base.path().join(format!("paths_{tier:?}"));
        std::fs::create_dir_all(&scratch).unwrap();
        let mut policy = SandboxPolicy::for_tool("probe", scratch);
        policy.acl_journal_dir = Some(journal.clone());
        policy.tier = tier;

        let mut targets: Vec<String> = vec![
            "probe-paths".into(),
            r"C:\Windows".into(),
            r"C:\Windows\System32\kernel32.dll".into(),
            r"C:\Windows\Fonts\segoeui.ttf".into(),
            r"C:\Windows\Temp".into(),
            r"C:\Program Files".into(),
            r"C:\Program Files\Google\Chrome\Application\chrome.exe".into(),
            r"C:\Program Files\nodejs\node.exe".into(),
            r"C:\Program Files\Python311\python.exe".into(),
            r"C:\ProgramData".into(),
            r"C:\Users".into(),
            r"C:\Users\Public".into(),
            r"D:\".into(),
        ];
        if let Ok(up) = std::env::var("USERPROFILE") {
            targets.push(up);
        }
        let mut child =
            SandboxedChild::spawn(&probe_exe, &targets, &policy, &[] as &[PathBuf]).unwrap();
        drop(child.stdin.take());
        let code = child.wait_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(code, Some(0));
        let mut out = String::new();
        if let Some(mut f) = child.stdout.take() {
            let _ = f.read_to_string(&mut out);
        }
        child.cleanup().unwrap();
        eprintln!("=== PROBE_PATHS {tier:?} ===\n{out}");
    }

    // 5. Verify no supervisor-launched `sandbox_probe` child remains in OS process table.
    let self_pid = std::process::id();
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let mine: Vec<u32> = list_processes_matching_exe(&probe_exe)
            .into_iter()
            .filter(|(_, ppid)| *ppid == self_pid)
            .map(|(pid, _)| pid)
            .collect();
        if mine.is_empty() {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "supervisor left sandbox_probe child(ren) alive after timeout: {mine:?}"
        );
        let _ = wait_pids_terminated(&mine, Duration::from_millis(250));
    }
}
