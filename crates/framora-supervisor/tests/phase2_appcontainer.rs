#![cfg(windows)]

use framora_media::profiles::find_profile;
use framora_media::qa::{QaReport, MANDATORY_C3_CHECKS};
use framora_sandbox::acl_journal::{load_all_journals, write_journal_atomic, AclJournalRecord};
use framora_sandbox::{wait_pids_terminated, SandboxPolicy, SandboxTier};
use framora_supervisor::hardware::detect_hardware_profile;
use framora_supervisor::protocol::{
    HostMessage, WorkerLimits, WorkerMessage, WORKER_PROTOCOL_VERSION,
};
use framora_supervisor::registry::{
    EngineRegistry, EngineStatus, ToolPathsConfig, ENGINE_FFMPEG, ENGINE_FFPROBE,
    ENGINE_HYPERFRAMES, ENGINE_PYTHON_PILLOW, ENGINE_THREEJS,
};
use framora_supervisor::supervisor::{
    run_worker_job_supervised, RetryPolicy, SupervisedWorkerSpec,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(|p| p.parent())
        .expect("crates/framora-supervisor sits 2 levels below repo root")
        .to_path_buf()
}

fn sha256_hex_file(path: &Path) -> String {
    let mut f = std::fs::File::open(path).expect("open file for sha256");
    let mut h = Sha256::new();
    std::io::copy(&mut f, &mut h).expect("hash file");
    hex::encode(h.finalize())
}

fn base_limits(allow_gpu: bool) -> WorkerLimits {
    WorkerLimits {
        max_memory_mb: 2048,
        max_processes: 8,
        timeout_ms: 120_000,
        allow_network: false,
        allow_gpu,
    }
}

#[test]
fn c1_engine_registry_probes_appcontainer_tools_and_disables_chromium_with_no_substitution() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let scratch_root = tmp.path().join("c1-probes");
    let journal_dir = tmp.path().join("c1-journal");
    std::fs::create_dir_all(&scratch_root).expect("mkdir scratch");

    let hw = detect_hardware_profile();
    println!("MACHINE_HW: {hw:?}");

    let root = repo_root();
    let cfg = ToolPathsConfig::discover_from_env_and_path(&root);
    let registry = EngineRegistry::detect_and_probe(&cfg, &scratch_root, Some(&journal_dir));

    for id in [ENGINE_FFMPEG, ENGINE_FFPROBE, ENGINE_PYTHON_PILLOW] {
        let rec = registry
            .require_ready(id)
            .unwrap_or_else(|e| panic!("Expected AppContainer tool {id} to be ready: {e}"));
        assert_eq!(rec.status, EngineStatus::Ready);
        assert!(rec.enabled);
        assert!(rec.sandbox_tested);
        assert_eq!(rec.tier, SandboxTier::AppContainerZeroCap);
        assert!(rec.version.as_deref().unwrap_or("").len() > 2);
        assert!(rec.binary_path.as_ref().is_some_and(|p| p.is_file()));
        assert!(rec.binary_sha256.as_ref().is_some_and(|s| s.len() == 64));
        println!(
            "ENGINE_READY id={} ver={:?} path={:?} sha256={:?}",
            rec.id, rec.version, rec.binary_path, rec.binary_sha256
        );
    }

    if let Some(ref lic) = registry.ffmpeg_license {
        println!(
            "FFMPEG_LICENSE tier={:?} proprietarySafe={} libx264={} openh264={} line={:?}",
            lic.license_tier,
            lic.safe_for_proprietary_bundle,
            lic.has_libx264,
            lic.has_libopenh264,
            lic.version_line
        );
    } else {
        panic!("Expected ffmpeg_license telemetry from C1 probe");
    }

    if let Some(ref h264) = registry.h264_encoder_probe {
        println!("H264_PROBE: {h264:?}");
        assert!(
            !h264.verified_working.is_empty(),
            "At least one H.264 encoder must work inside AppContainerZeroCap"
        );
    } else {
        panic!("Expected h264_encoder_probe telemetry from C1 probe");
    }

    // Option 1 / ADR-001 Amendment 1 §1: HyperFrames and Three.js MUST stay disabled and fail closed.
    for disabled_id in [ENGINE_HYPERFRAMES, ENGINE_THREEJS] {
        let rec = registry.get(disabled_id).expect("registered");
        assert!(!rec.enabled);
        assert_eq!(rec.status, EngineStatus::Disabled);
        let err = registry
            .require_ready(disabled_id)
            .expect_err("disabled engine must fail closed");
        assert!(
            err.contains("ENGINE_DISABLED") && err.contains("GAP-01") && err.contains("GAP-02"),
            "unexpected disabled error for {disabled_id}: {err}"
        );
        let pol_err = registry
            .build_worker_policy(
                disabled_id,
                tmp.path().join(format!("sc-{disabled_id}")),
                None,
                vec![],
                Some(journal_dir.clone()),
            )
            .expect_err("cannot build policy for disabled engine");
        assert!(pol_err.contains("ENGINE_DISABLED"));
    }

    // Missing tools MUST report ENGINE_MISSING without silent substitution.
    let missing_cfg = ToolPathsConfig {
        ffmpeg_exe: None,
        ffprobe_exe: None,
        python_exe: None,
        blender_exe: None,
        models_dir: None,
        python_extra_dirs: vec![],
        workers_dir: cfg.workers_dir.clone(),
        schemas_dir: cfg.schemas_dir.clone(),
        server_py_dir: cfg.server_py_dir.clone(),
    };
    let missing_reg = EngineRegistry::detect_and_probe(
        &missing_cfg,
        &tmp.path().join("c1-missing"),
        Some(&journal_dir),
    );
    for id in [ENGINE_FFMPEG, ENGINE_FFPROBE, ENGINE_PYTHON_PILLOW] {
        let err = missing_reg
            .require_ready(id)
            .expect_err("missing tool must fail closed");
        assert!(err.contains("ENGINE_MISSING"), "got: {err}");
    }
    assert!(missing_reg
        .resolve_profile_plan("preview_540x960", true, &hw)
        .is_err());
    assert!(missing_reg
        .build_ffmpeg_worker_policy(
            tmp.path().join("missing-ff"),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .is_err());
    assert!(
        load_all_journals(&journal_dir).is_empty(),
        "C1 probe left stale ACL journal files"
    );
}

#[test]
fn c2_supervisor_streams_progress_retries_bounds_and_recovers_stale_journal() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let root = repo_root();
    let cfg = ToolPathsConfig::discover_from_env_and_path(&root);
    let journal_dir = tmp.path().join("c2-journal");
    let registry =
        EngineRegistry::detect_and_probe(&cfg, &tmp.path().join("c2-probes"), Some(&journal_dir));
    let py_rec = registry
        .require_ready(ENGINE_PYTHON_PILLOW)
        .expect("python_pillow ready");
    let py_exe = py_rec.binary_path.as_ref().expect("py exe");

    // 2a. Progress + Artifact + JobDone live event streaming inside AppContainerZeroCap
    let sc_ok = tmp.path().join("c2-ok");
    std::fs::create_dir_all(&sc_ok).expect("mkdir sc_ok");
    let ok_script = sc_ok.join("stream_worker.py");
    std::fs::write(
        &ok_script,
        r#"import hashlib, json, pathlib, sys
msg = json.loads(sys.stdin.readline())
jid = msg["jobId"]
sc = pathlib.Path(msg["scratchDir"])
for i, pct in [(1, 25), (2, 70), (3, 100)]:
    print(json.dumps({"type":"progress","jobId":jid,"phase":"step","current":i,"total":3,"pct":pct,"etaMs":None}), flush=True)
out = sc / "hello.txt"
out.write_text("framora-c2-ok", encoding="utf-8")
h = hashlib.sha256(out.read_bytes()).hexdigest()
print(json.dumps({"type":"artifact","jobId":jid,"path":"hello.txt","sha256":h,"bytes":out.stat().st_size,"kind":"text"}), flush=True)
print(json.dumps({"type":"job.done","jobId":jid,"status":"ok","metrics":{"step":"done"}}), flush=True)
"#,
    )
    .expect("write ok_script");

    let pol_ok = registry
        .build_worker_policy(
            ENGINE_PYTHON_PILLOW,
            sc_ok.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("policy");
    let args_ok = vec![ok_script.to_string_lossy().to_string()];
    let job_ok = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "c2-stream-ok".into(),
        node_id: "n-ok".into(),
        scratch_dir: sc_ok.to_string_lossy().to_string(),
        inputs: json!({}),
        config: json!({}),
        limits: base_limits(false),
    };
    let mut streamed_pcts = Vec::new();
    let mut streamed_artifacts = 0usize;
    let cancel = Arc::new(AtomicBool::new(false));
    let report = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &args_ok,
            policy: &pol_ok,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_ok,
        },
        cancel,
        &RetryPolicy {
            max_retries: 2,
            initial_backoff_ms: 40,
            max_backoff_ms: 100,
        },
        Some(&mut |ev| match ev {
            WorkerMessage::Progress { pct, .. } => streamed_pcts.push(*pct),
            WorkerMessage::Artifact { .. } => streamed_artifacts += 1,
            _ => {}
        }),
    )
    .expect("run ok supervised");
    assert_eq!(report.attempts, 1);
    assert!(report.result.is_clean_job_done());
    assert_eq!(streamed_pcts, vec![25.0, 70.0, 100.0]);
    assert_eq!(streamed_artifacts, 1);

    // 2b. Bounded retry recovery: fail once (retryable: true), succeed attempt 2
    let sc_retry = tmp.path().join("c2-retry");
    std::fs::create_dir_all(&sc_retry).expect("mkdir sc_retry");
    let retry_script = sc_retry.join("flaky_worker.py");
    std::fs::write(
        &retry_script,
        r#"import json, pathlib, sys
msg = json.loads(sys.stdin.readline())
jid = msg["jobId"]
sc = pathlib.Path(msg["scratchDir"])
marker = sc / "attempt.txt"
n = int(marker.read_text()) + 1 if marker.exists() else 1
marker.write_text(str(n), encoding="utf-8")
if n < 2:
    print(json.dumps({"type":"job.error","jobId":jid,"code":"TRANSIENT_IO","message":"simulated glitch","retryable":True}), flush=True)
    sys.exit(1)
print(json.dumps({"type":"progress","jobId":jid,"phase":"recover","current":1,"total":1,"pct":100,"etaMs":0}), flush=True)
print(json.dumps({"type":"job.done","jobId":jid,"status":"ok","metrics":{"attempt":n}}), flush=True)
"#,
    )
    .expect("write retry_script");

    let pol_retry = registry
        .build_worker_policy(
            ENGINE_PYTHON_PILLOW,
            sc_retry.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("policy retry");
    let args_retry = vec![retry_script.to_string_lossy().to_string()];
    let job_retry = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "c2-retry-recover".into(),
        node_id: "n-retry".into(),
        scratch_dir: sc_retry.to_string_lossy().to_string(),
        inputs: json!({}),
        config: json!({}),
        limits: base_limits(false),
    };
    let retry_report = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &args_retry,
            policy: &pol_retry,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_retry,
        },
        Arc::new(AtomicBool::new(false)),
        &RetryPolicy {
            max_retries: 2,
            initial_backoff_ms: 40,
            max_backoff_ms: 100,
        },
        None,
    )
    .expect("run retry supervised");
    assert_eq!(retry_report.attempts, 2);
    assert_eq!(retry_report.retry_history.len(), 1);
    assert!(retry_report.result.is_clean_job_done());

    // 2c. Bounded retry cap on persistent failure + crash recovery via stale journal
    let dead_child = Command::new(py_exe)
        .arg("-c")
        .arg("pass")
        .spawn()
        .expect("spawn short python process");
    let dead_pid = dead_child.id();
    let _ = dead_child.wait_with_output();

    let sc_perm = tmp.path().join("c2-perm");
    std::fs::create_dir_all(&sc_perm).expect("mkdir sc_perm");
    write_journal_atomic(
        &journal_dir,
        &AclJournalRecord {
            job_id: "stale-crashed-job".into(),
            owner_pid: dead_pid,
            profile_name: "FRAMORA.Sandbox.C2StaleCrash".into(),
            sid_string: "S-1-15-2-1000-2000-3000-4000-5000-6000-7000".into(),
            granted_paths: vec![sc_perm.clone()],
        },
    )
    .expect("write stale journal");

    let perm_script = sc_perm.join("fail_always.py");
    std::fs::write(
        &perm_script,
        r#"import json, sys
msg = json.loads(sys.stdin.readline())
jid = msg["jobId"]
print(json.dumps({"type":"job.error","jobId":jid,"code":"RETRY_EXHAUST","message":"always fails","retryable":True}), flush=True)
sys.exit(2)
"#,
    )
    .expect("write perm_script");

    let pol_perm = registry
        .build_worker_policy(
            ENGINE_PYTHON_PILLOW,
            sc_perm.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("policy perm");
    let args_perm = vec![perm_script.to_string_lossy().to_string()];
    let job_perm = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "c2-cap-recover".into(),
        node_id: "n-perm".into(),
        scratch_dir: sc_perm.to_string_lossy().to_string(),
        inputs: json!({}),
        config: json!({}),
        limits: base_limits(false),
    };
    let perm_report = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &args_perm,
            policy: &pol_perm,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_perm,
        },
        Arc::new(AtomicBool::new(false)),
        &RetryPolicy {
            max_retries: 2,
            initial_backoff_ms: 30,
            max_backoff_ms: 60,
        },
        None,
    )
    .expect("run perm supervised");
    assert!(
        perm_report.recovered_from_crash,
        "stale dead-supervisor ACL journal must trigger crash recovery"
    );
    assert_eq!(perm_report.attempts, 3);
    assert!(!perm_report.result.is_clean_job_done());
    assert!(
        load_all_journals(&journal_dir).is_empty(),
        "crash recovery + cleanup must leave zero journal files"
    );
}

#[test]
fn c2_supervisor_cancel_kills_process_tree_immediately_with_zero_orphans() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let root = repo_root();
    let cfg = ToolPathsConfig::discover_from_env_and_path(&root);
    let journal_dir = tmp.path().join("c2-cancel-journal");
    let registry = EngineRegistry::detect_and_probe(
        &cfg,
        &tmp.path().join("c2-cancel-probes"),
        Some(&journal_dir),
    );
    let py_rec = registry
        .require_ready(ENGINE_PYTHON_PILLOW)
        .expect("python_pillow ready");
    let py_exe = py_rec.binary_path.as_ref().expect("py exe");

    let sc_cancel = tmp.path().join("c2-cancel");
    std::fs::create_dir_all(&sc_cancel).expect("mkdir sc_cancel");
    let sleeper_script = sc_cancel.join("cancel_tree_worker.py");
    std::fs::write(
        &sleeper_script,
        r#"import json, subprocess, sys, time
msg = json.loads(sys.stdin.readline())
jid = msg["jobId"]
child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(45)"])
print(json.dumps({"type":"log","jobId":jid,"level":"info","message":f"CHILD_PID={child.pid}"}), flush=True)
print(json.dumps({"type":"progress","jobId":jid,"phase":"running","current":1,"total":10,"pct":10,"etaMs":None}), flush=True)
time.sleep(45)
"#,
    )
    .expect("write sleeper_script");

    let pol_cancel = registry
        .build_worker_policy(
            ENGINE_PYTHON_PILLOW,
            sc_cancel.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("policy cancel");
    let args_cancel = vec![sleeper_script.to_string_lossy().to_string()];
    let job_cancel = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "c2-cancel-tree".into(),
        node_id: "n-cancel".into(),
        scratch_dir: sc_cancel.to_string_lossy().to_string(),
        inputs: json!({}),
        config: json!({}),
        limits: base_limits(false),
    };

    let cancel_flag = Arc::new(AtomicBool::new(false));
    let cancel_trigger = Arc::clone(&cancel_flag);
    let mut observed_child_pid: Option<u32> = None;

    let report = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &args_cancel,
            policy: &pol_cancel,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_cancel,
        },
        cancel_flag,
        &RetryPolicy {
            max_retries: 2,
            initial_backoff_ms: 40,
            max_backoff_ms: 100,
        },
        Some(&mut |ev| match ev {
            WorkerMessage::Log { message, .. } => {
                if let Some(pid_s) = message.strip_prefix("CHILD_PID=") {
                    observed_child_pid = pid_s.trim().parse::<u32>().ok();
                }
            }
            WorkerMessage::Progress { .. } => {
                cancel_trigger.store(true, Ordering::SeqCst);
            }
            _ => {}
        }),
    )
    .expect("run cancel supervised");

    assert!(report.result.cancelled, "expected cancelled=true");
    assert_eq!(report.attempts, 1, "cancelled job must NEVER be retried");
    assert!(report.result.non_retryable_error_reason().is_some());

    let child_pid = observed_child_pid.expect("worker reported grandchild CHILD_PID");
    wait_pids_terminated(&[child_pid], Duration::from_secs(5))
        .expect("Orphaned grandchild process survived cancel");
    assert!(
        load_all_journals(&journal_dir).is_empty(),
        "Cancelled job left stale ACL journal"
    );
}

#[test]
fn c4_c3_c8_end_to_end_sandboxed_render_hardware_and_cpu_fallback_pass_full_qa() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let root = repo_root();
    let cfg = ToolPathsConfig::discover_from_env_and_path(&root);
    let journal_dir = tmp.path().join("e2e-journal");
    let registry =
        EngineRegistry::detect_and_probe(&cfg, &tmp.path().join("e2e-probes"), Some(&journal_dir));
    let hw = detect_hardware_profile();

    let py_rec = registry
        .require_ready(ENGINE_PYTHON_PILLOW)
        .expect("python_pillow ready");
    let _ffmpeg_rec = registry.require_ready(ENGINE_FFMPEG).expect("ffmpeg ready");
    let ffprobe_rec = registry
        .require_ready(ENGINE_FFPROBE)
        .expect("ffprobe ready");
    let py_exe = py_rec.binary_path.as_ref().expect("py exe");
    let ffmpeg_bin = _ffmpeg_rec
        .binary_path
        .as_ref()
        .expect("ffmpeg bin")
        .to_string_lossy()
        .to_string();
    let ffprobe_bin = ffprobe_rec
        .binary_path
        .as_ref()
        .expect("ffprobe bin")
        .to_string_lossy()
        .to_string();

    // C8 plan verification: both auto & forced CPU fallback preserve profile quality
    let target_profile = find_profile("preview_540x960").expect("preview profile");
    let plan_auto = registry
        .resolve_profile_plan("preview_540x960", true, &hw)
        .expect("resolve auto plan");
    let plan_cpu = registry
        .resolve_profile_plan("preview_540x960", false, &hw)
        .expect("resolve cpu plan");
    assert!(plan_auto.quality_preserved && plan_cpu.quality_preserved);
    assert!(!plan_cpu.is_hardware);
    assert_eq!(plan_cpu.profile.width, target_profile.width);
    assert_eq!(plan_cpu.profile.height, target_profile.height);
    assert_eq!(plan_cpu.profile.fps_num, target_profile.fps_num);
    assert_eq!(plan_cpu.profile.fps_den, target_profile.fps_den);
    assert_eq!(plan_cpu.profile.pix_fmt, target_profile.pix_fmt);
    assert_eq!(
        plan_cpu.profile.video_bitrate_kbps,
        target_profile.video_bitrate_kbps
    );
    assert_eq!(plan_cpu.profile.target_lufs, target_profile.target_lufs);
    println!("C8_PLAN_AUTO: {plan_auto:?}");
    println!("C8_PLAN_CPU: {plan_cpu:?}");

    let render_scratch = tmp.path().join("render-scratch");
    std::fs::create_dir_all(&render_scratch).expect("mkdir render_scratch");

    // Step 1 (C4): Legacy Python/Pillow renderer creates 3 deterministic PNG shots in AppContainerZeroCap
    let legacy_worker_py = cfg
        .workers_dir
        .join("legacy-worker")
        .join("legacy_worker.py");
    let pol_py = registry
        .build_worker_policy(
            ENGINE_PYTHON_PILLOW,
            render_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("build python policy");
    let shots = vec![
        json!({
            "index": 0,
            "file": "shot_000.png",
            "duration": 1.5,
            "width": 540,
            "height": 960,
            "styleName": "FRAMORA",
            "text": "Framora Desktop Sandboxed Render",
            "palette": ["#FAF9F6", "#F5F4F0"],
            "accent": "#6244C5",
            "ink": "#262624"
        }),
        json!({
            "index": 1,
            "file": "shot_001.png",
            "duration": 1.5,
            "width": 540,
            "height": 960,
            "styleName": "FRAMORA",
            "text": "Deterministic Local Encoding",
            "palette": ["#FAF9F6", "#F5F4F0"],
            "accent": "#6244C5",
            "ink": "#262624"
        }),
        json!({
            "index": 2,
            "file": "shot_002.png",
            "duration": 1.5,
            "width": 540,
            "height": 960,
            "styleName": "FRAMORA",
            "text": "FFprobe Bitstream Verified",
            "palette": ["#FAF9F6", "#F5F4F0"],
            "accent": "#6244C5",
            "ink": "#262624"
        }),
    ];
    let args_c4 = vec![legacy_worker_py.to_string_lossy().to_string()];
    let job_c4 = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "c4-legacy-shots".into(),
        node_id: "node-c4".into(),
        scratch_dir: render_scratch.to_string_lossy().to_string(),
        inputs: json!({ "shots": shots }),
        config: json!({}),
        limits: base_limits(false),
    };
    let c4_report = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &args_c4,
            policy: &pol_py,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_c4,
        },
        Arc::new(AtomicBool::new(false)),
        &RetryPolicy {
            max_retries: 0,
            initial_backoff_ms: 50,
            max_backoff_ms: 100,
        },
        None,
    )
    .expect("run C4 legacy worker");
    assert!(
        c4_report.result.is_clean_job_done(),
        "C4 legacy_worker failed inside AppContainerZeroCap: exit={:?} stderr={}",
        c4_report.result.exit_code,
        c4_report.result.stderr_tail
    );
    let mut png_artifacts = 0usize;
    for ev in &c4_report.result.events {
        if let WorkerMessage::Artifact {
            path,
            sha256,
            bytes,
            ..
        } = ev
        {
            png_artifacts += 1;
            let fpath = render_scratch.join(path);
            let raw = std::fs::read(&fpath).expect("read PNG");
            assert!(raw.starts_with(b"\x89PNG\r\n\x1a\n"), "bad PNG header");
            assert_eq!(raw.len() as u64, *bytes);
            assert_eq!(&sha256_hex_file(&fpath), sha256);
        }
    }
    assert_eq!(png_artifacts, 3, "expected 3 real PNG frames from C4");

    // Step 2 (C3 + C8): Run ffmpeg_worker.py in AppContainerZeroCap (auto + forced CPU fallback)
    let ffmpeg_worker_py = cfg
        .workers_dir
        .join("ffmpeg-worker")
        .join("ffmpeg_worker.py");
    let (pol_ff, path_ff) = registry
        .build_ffmpeg_worker_policy(
            render_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("build ffmpeg worker policy");
    let args_c3 = vec![ffmpeg_worker_py.to_string_lossy().to_string()];

    for (label, allow_hw, mp4_name, qa_name, plan_ref) in [
        ("auto", true, "preview_auto.mp4", "qa_auto.json", &plan_auto),
        (
            "cpu_fallback",
            false,
            "preview_cpu.mp4",
            "qa_cpu.json",
            &plan_cpu,
        ),
    ] {
        let job_ff = HostMessage::JobStart {
            protocol_version: WORKER_PROTOCOL_VERSION,
            job_id: format!("c3-{label}"),
            node_id: format!("node-{label}"),
            scratch_dir: render_scratch.to_string_lossy().to_string(),
            inputs: json!({
                "mode": "shots",
                "shots": [
                    { "file": "shot_000.png", "duration": 1.5 },
                    { "file": "shot_001.png", "duration": 1.5 },
                    { "file": "shot_002.png", "duration": 1.5 }
                ]
            }),
            config: json!({
                "ffmpegBin": ffmpeg_bin,
                "ffprobeBin": ffprobe_bin,
                "profileId": "preview_540x960",
                "allowHardware": allow_hw,
                "threads": plan_ref.ffmpeg_threads,
                "preset": plan_ref.cpu_preset,
                "outputFile": mp4_name,
                "qaFile": qa_name,
            }),
            limits: base_limits(false),
        };
        let mut live_phases = Vec::new();
        let ff_report = run_worker_job_supervised(
            &SupervisedWorkerSpec {
                executable: py_exe,
                args: &args_c3,
                policy: &pol_ff,
                tool_path_entries: &path_ff,
                job_msg: &job_ff,
            },
            Arc::new(AtomicBool::new(false)),
            &RetryPolicy {
                max_retries: 0,
                initial_backoff_ms: 50,
                max_backoff_ms: 100,
            },
            Some(&mut |ev| {
                if let WorkerMessage::Progress { phase, pct, .. } = ev {
                    live_phases.push(format!("{phase}:{pct}"));
                }
            }),
        )
        .expect("run ffmpeg_worker");
        assert!(
            ff_report.result.is_clean_job_done(),
            "C3 {label} failed: exit={:?} events={:?} stderr={}",
            ff_report.result.exit_code,
            ff_report.result.events,
            ff_report.result.stderr_tail
        );
        assert!(live_phases.len() >= 4, "expected 4 live progress phases");

        let qa_path = render_scratch.join(qa_name);
        let qa_raw = std::fs::read_to_string(&qa_path).expect("read qa json");
        let qa: QaReport = serde_json::from_str::<QaReport>(&qa_raw)
            .expect("parse QaReport")
            .evaluate();
        assert!(qa.overall_pass, "QaReport {label} failed: {qa:?}");
        assert!(qa.full_decode_pass, "full_decode_pass must be true");
        assert_eq!(qa.width, 540);
        assert_eq!(qa.height, 960);
        assert_eq!(qa.pix_fmt, "yuv420p");
        assert_eq!(qa.video_codec, "h264");
        assert_eq!(qa.audio_codec.as_deref(), Some("aac"));
        assert!((qa.fps.expect("fps present") - 30.0).abs() <= 0.1);
        assert!(qa.duration_sec >= 4.0 && qa.duration_sec <= 5.0);
        assert!(qa.integrated_lufs.is_some());
        for check_key in MANDATORY_C3_CHECKS {
            let ck = qa
                .checks
                .iter()
                .find(|c| c.key == *check_key)
                .unwrap_or_else(|| panic!("Missing mandatory check {check_key}"));
            assert!(ck.pass, "Mandatory check {check_key} failed: {ck:?}");
        }

        let mp4_path = render_scratch.join(mp4_name);
        let disk_sha = sha256_hex_file(&mp4_path);
        assert_eq!(disk_sha, qa.sha256);

        let done_metrics = ff_report
            .result
            .events
            .iter()
            .find_map(|e| match e {
                WorkerMessage::JobDone { metrics, .. } => Some(metrics.clone()),
                _ => None,
            })
            .expect("job.done metrics");
        if !allow_hw {
            assert_eq!(done_metrics["isHardware"].as_bool(), Some(false));
        }
        println!(
            "RENDER_QA_{label} metrics={done_metrics} bytes={} dur={}s res={}x{} fps={:?} pix={} vcodec={} acodec={:?} lufs={:?} tp={:?} fullDecode={} sha256={}",
            qa.file_size_bytes,
            qa.duration_sec,
            qa.width,
            qa.height,
            qa.fps,
            qa.pix_fmt,
            qa.video_codec,
            qa.audio_codec,
            qa.integrated_lufs,
            qa.true_peak_dbtp,
            qa.full_decode_pass,
            qa.sha256
        );
    }

    // Step 3 (C3 Negative Fail-Closed #1): Solid black video MUST fail QA (not_all_black)
    let job_black = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "c3-neg-black".into(),
        node_id: "node-black".into(),
        scratch_dir: render_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "mode": "solid_black_test",
            "durationSec": 2.0
        }),
        config: json!({
            "ffmpegBin": ffmpeg_bin,
            "ffprobeBin": ffprobe_bin,
            "profileId": "preview_540x960",
            "allowHardware": false,
            "outputFile": "black.mp4",
            "qaFile": "qa_black.json",
        }),
        limits: base_limits(false),
    };
    let black_report = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &args_c3,
            policy: &pol_ff,
            tool_path_entries: &path_ff,
            job_msg: &job_black,
        },
        Arc::new(AtomicBool::new(false)),
        &RetryPolicy {
            max_retries: 1,
            initial_backoff_ms: 40,
            max_backoff_ms: 100,
        },
        None,
    )
    .expect("run black fail-closed test");
    assert_eq!(
        black_report.attempts, 1,
        "QA_FAILED is non-retryable and must not retry"
    );
    assert!(!black_report.result.is_clean_job_done());
    assert!(black_report
        .result
        .events
        .iter()
        .any(|e| matches!(e, WorkerMessage::JobError { code, .. } if code == "QA_FAILED")));
    let qa_black: QaReport = serde_json::from_str::<QaReport>(
        &std::fs::read_to_string(render_scratch.join("qa_black.json")).expect("qa_black"),
    )
    .expect("parse qa_black")
    .evaluate();
    assert!(!qa_black.overall_pass);
    assert!(
        qa_black
            .checks
            .iter()
            .any(|c| c.key == "not_all_black" && !c.pass),
        "expected not_all_black failure in {qa_black:?}"
    );

    // Step 4 (C3 Negative Fail-Closed #2): Truncated/corrupted MP4 MUST fail full_decode_pass / ffprobe
    let mut corrupt_bytes =
        std::fs::read(render_scratch.join("preview_cpu.mp4")).expect("read valid cpu mp4");
    assert!(corrupt_bytes.len() > 20_000);
    corrupt_bytes.truncate(corrupt_bytes.len() / 2);
    std::fs::write(render_scratch.join("corrupt.mp4"), &corrupt_bytes).expect("write corrupt.mp4");

    let job_corrupt = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "c3-neg-corrupt".into(),
        node_id: "node-corrupt".into(),
        scratch_dir: render_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "mode": "qa_only",
            "videoFile": "corrupt.mp4",
            "expectedDurationSec": 4.5,
            "requireAudio": true,
        }),
        config: json!({
            "ffmpegBin": ffmpeg_bin,
            "ffprobeBin": ffprobe_bin,
            "profileId": "preview_540x960",
            "allowHardware": false,
            "qaFile": "qa_corrupt.json",
        }),
        limits: base_limits(false),
    };
    let corrupt_report = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &args_c3,
            policy: &pol_ff,
            tool_path_entries: &path_ff,
            job_msg: &job_corrupt,
        },
        Arc::new(AtomicBool::new(false)),
        &RetryPolicy {
            max_retries: 0,
            initial_backoff_ms: 40,
            max_backoff_ms: 100,
        },
        None,
    )
    .expect("run corrupt fail-closed test");
    assert!(
        !corrupt_report.result.is_clean_job_done(),
        "corrupted/truncated MP4 must NEVER pass C3 QA"
    );
    assert!(corrupt_report
        .result
        .events
        .iter()
        .any(|e| matches!(e, WorkerMessage::JobError { .. })));

    assert!(
        load_all_journals(&journal_dir).is_empty(),
        "E2E render tests left stale ACL journal files"
    );
    let _ = SandboxPolicy::for_tool("ffmpeg", render_scratch);
}
