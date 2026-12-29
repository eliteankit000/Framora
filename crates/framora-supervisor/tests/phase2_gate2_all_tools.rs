#![cfg(windows)]

use framora_media::qa::{QaReport, MANDATORY_C3_CHECKS};
use framora_sandbox::acl_journal::load_all_journals;
use framora_sandbox::SandboxTier;
use framora_supervisor::hardware::detect_hardware_profile;
use framora_supervisor::protocol::{
    HostMessage, WorkerLimits, WorkerMessage, WORKER_PROTOCOL_VERSION,
};
use framora_supervisor::registry::{
    EngineRegistry, EngineStatus, ToolPathsConfig, ENGINE_BLENDER, ENGINE_FASTER_WHISPER,
    ENGINE_FFMPEG, ENGINE_FFPROBE, ENGINE_HYPERFRAMES, ENGINE_KOKORO, ENGINE_OPENCV,
    ENGINE_PYSCENEDETECT, ENGINE_PYTHON_PILLOW, ENGINE_THREEJS,
};
use framora_supervisor::supervisor::{
    run_worker_job_supervised, RetryPolicy, SupervisedWorkerSpec,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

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

fn configured_gate2_paths() -> ToolPathsConfig {
    let root = repo_root();
    let mut cfg = ToolPathsConfig::discover_from_env_and_path(&root);

    if cfg.blender_exe.is_none() {
        let d_blender = PathBuf::from(r"D:\framora-build\tools\blender-4.5.0\blender.exe");
        if d_blender.is_file() {
            cfg.blender_exe = Some(d_blender);
        }
    }
    let d_py_tools = PathBuf::from(r"D:\framora-build\tools\py-tools");
    if d_py_tools.is_dir() && !cfg.python_extra_dirs.iter().any(|p| p == &d_py_tools) {
        cfg.python_extra_dirs.push(d_py_tools);
    }
    if cfg.models_dir.is_none() {
        let d_models = PathBuf::from(r"D:\framora-build\tools\models");
        if d_models.is_dir() {
            cfg.models_dir = Some(d_models);
        }
    }
    cfg
}

fn base_limits(max_memory_mb: u64, timeout_ms: u64, allow_gpu: bool) -> WorkerLimits {
    WorkerLimits {
        max_memory_mb,
        max_processes: 12,
        timeout_ms,
        allow_network: false,
        allow_gpu,
    }
}

#[test]
fn gate2_c1_registry_probes_all_appcontainer_tools_and_enforces_no_substitution() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let scratch_root = tmp.path().join("gate2-c1-probes");
    let journal_dir = tmp.path().join("gate2-c1-journal");
    std::fs::create_dir_all(&scratch_root).expect("mkdir scratch");

    let hw = detect_hardware_profile();
    println!("GATE2_MACHINE_HW: {hw:?}");

    let cfg = configured_gate2_paths();
    let registry = EngineRegistry::detect_and_probe(&cfg, &scratch_root, Some(&journal_dir));

    for id in [
        ENGINE_FFMPEG,
        ENGINE_FFPROBE,
        ENGINE_PYTHON_PILLOW,
        ENGINE_BLENDER,
        ENGINE_FASTER_WHISPER,
        ENGINE_PYSCENEDETECT,
        ENGINE_OPENCV,
        ENGINE_KOKORO,
    ] {
        let rec = registry
            .require_ready(id)
            .unwrap_or_else(|e| panic!("Expected AppContainer engine {id} to be ready: {e}"));
        assert_eq!(rec.status, EngineStatus::Ready);
        assert!(rec.enabled);
        assert!(rec.sandbox_tested);
        assert_eq!(rec.tier, SandboxTier::AppContainerZeroCap);
        println!(
            "GATE2_ENGINE_READY id={} ver={:?} path={:?} sha256={:?} license={:?}",
            rec.id,
            rec.version,
            rec.binary_path,
            rec.binary_sha256,
            rec.details.get("license")
        );
    }

    for disabled_id in [ENGINE_HYPERFRAMES, ENGINE_THREEJS] {
        let err = registry
            .require_ready(disabled_id)
            .expect_err("Chromium engines must remain disabled under Option 1");
        assert!(err.contains("ENGINE_DISABLED"), "{disabled_id} -> {err}");
    }

    // Missing optional py-tools/blender must fail closed without silent substitution.
    let stripped_cfg = ToolPathsConfig {
        ffmpeg_exe: cfg.ffmpeg_exe.clone(),
        ffprobe_exe: cfg.ffprobe_exe.clone(),
        python_exe: cfg.python_exe.clone(),
        blender_exe: None,
        models_dir: None,
        python_extra_dirs: Vec::new(),
        workers_dir: cfg.workers_dir.clone(),
        schemas_dir: cfg.schemas_dir.clone(),
        server_py_dir: cfg.server_py_dir.clone(),
    };
    let stripped_reg = EngineRegistry::detect_and_probe(
        &stripped_cfg,
        &tmp.path().join("gate2-c1-stripped"),
        Some(&journal_dir),
    );
    for missing_id in [ENGINE_BLENDER, ENGINE_PYSCENEDETECT, ENGINE_OPENCV] {
        let err = stripped_reg
            .require_ready(missing_id)
            .expect_err("missing tool must fail closed");
        assert!(err.contains("ENGINE_MISSING"), "{missing_id} -> {err}");
    }
    assert!(stripped_reg.require_ready(ENGINE_PYTHON_PILLOW).is_ok());
    assert!(load_all_journals(&journal_dir).is_empty());
}

#[test]
fn gate2_real_project_e2e_renders_kokoro_whisper_blender_legacy_ffmpeg_opencv_scenedetect() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let cfg = configured_gate2_paths();
    let journal_dir = tmp.path().join("gate2-e2e-journal");
    let registry = EngineRegistry::detect_and_probe(
        &cfg,
        &tmp.path().join("gate2-e2e-probes"),
        Some(&journal_dir),
    );

    let py_rec = registry
        .require_ready(ENGINE_PYTHON_PILLOW)
        .expect("python_pillow ready");
    let ffmpeg_rec = registry.require_ready(ENGINE_FFMPEG).expect("ffmpeg ready");
    let ffprobe_rec = registry
        .require_ready(ENGINE_FFPROBE)
        .expect("ffprobe ready");
    let blender_rec = registry
        .require_ready(ENGINE_BLENDER)
        .expect("blender ready");
    let _ = registry
        .require_ready(ENGINE_FASTER_WHISPER)
        .expect("faster_whisper ready");
    let _ = registry
        .require_ready(ENGINE_PYSCENEDETECT)
        .expect("pyscenedetect ready");
    let _ = registry.require_ready(ENGINE_OPENCV).expect("opencv ready");
    let kokoro_rec = registry.require_ready(ENGINE_KOKORO).expect("kokoro ready");

    let py_exe = py_rec.binary_path.as_ref().expect("py exe");
    let blender_bin = blender_rec
        .binary_path
        .as_ref()
        .expect("blender bin")
        .to_string_lossy()
        .to_string();
    let ffmpeg_bin = ffmpeg_rec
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
    let models_dir = cfg
        .models_dir
        .as_ref()
        .expect("models_dir present on D:")
        .clone();
    let extra_py_strs: Vec<String> = cfg
        .python_extra_dirs
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();

    let project_scratch = tmp.path().join("gate2-project");
    std::fs::create_dir_all(&project_scratch).expect("mkdir project_scratch");
    let retry_none = RetryPolicy {
        max_retries: 0,
        initial_backoff_ms: 50,
        max_backoff_ms: 100,
    };

    // 1. Kokoro ONNX TTS (AppContainerZeroCap) + Fail-closed missing model check
    let audio_worker_py = cfg.workers_dir.join("audio-worker").join("audio_worker.py");
    let pol_kokoro = registry
        .build_worker_policy(
            ENGINE_KOKORO,
            project_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("kokoro policy");

    let job_kokoro_missing = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-kokoro-missing".into(),
        node_id: "n-kokoro-missing".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({ "mode": "kokoro_tts", "text": "Should fail" }),
        config: json!({
            "modelsDir": models_dir.join("kokoro").to_string_lossy(),
            "modelFile": "nonexistent.onnx",
            "voicesFile": "voices-v1.0.bin",
            "outputFile": "never.wav",
        }),
        limits: base_limits(1536, 60_000, false),
    };
    let kokoro_missing_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[audio_worker_py.to_string_lossy().to_string()],
            policy: &pol_kokoro,
            tool_path_entries: &kokoro_rec.path_entries,
            job_msg: &job_kokoro_missing,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run kokoro missing test");
    assert!(!kokoro_missing_rep.result.is_clean_job_done());
    assert!(kokoro_missing_rep.result.events.iter().any(
        |e| matches!(e, WorkerMessage::JobError { code, .. } if code == "KOKORO_MODEL_MISSING")
    ));

    let job_kokoro = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-kokoro-tts".into(),
        node_id: "n-kokoro".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "mode": "kokoro_tts",
            "text": "Framora renders ideas into motion safely on Windows.",
            "voice": "af_bella",
            "speed": 1.0,
            "lang": "en-us",
        }),
        config: json!({
            "modelsDir": models_dir.join("kokoro").to_string_lossy(),
            "modelFile": "kokoro-v1.0.onnx",
            "voicesFile": "voices-v1.0.bin",
            "outputFile": "narration.wav",
        }),
        limits: base_limits(1536, 120_000, false),
    };
    let kokoro_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[audio_worker_py.to_string_lossy().to_string()],
            policy: &pol_kokoro,
            tool_path_entries: &kokoro_rec.path_entries,
            job_msg: &job_kokoro,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run kokoro");
    assert!(
        kokoro_rep.result.is_clean_job_done(),
        "Kokoro failed in AppContainerZeroCap: exit={:?} events={:?} stderr={}",
        kokoro_rep.result.exit_code,
        kokoro_rep.result.events,
        kokoro_rep.result.stderr_tail
    );
    let wav_path = project_scratch.join("narration.wav");
    assert!(wav_path.is_file() && std::fs::metadata(&wav_path).unwrap().len() > 20_000);
    println!(
        "GATE2_KOKORO: sha256={} metrics={:?}",
        sha256_hex_file(&wav_path),
        kokoro_rep.result.events.last()
    );

    // 2. Faster-Whisper Offline STT on narration.wav inside AppContainerZeroCap
    let pol_whisper = registry
        .build_worker_policy(
            ENGINE_FASTER_WHISPER,
            project_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("whisper policy");
    let job_whisper = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-whisper-stt".into(),
        node_id: "n-whisper".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "mode": "faster_whisper_stt",
            "audioFile": "narration.wav",
            "language": "en",
        }),
        config: json!({
            "modelsDir": models_dir.to_string_lossy(),
            "modelSubdir": "faster-whisper-base",
            "outputFile": "transcript.json",
        }),
        limits: base_limits(2048, 120_000, false),
    };
    let whisper_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[audio_worker_py.to_string_lossy().to_string()],
            policy: &pol_whisper,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_whisper,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run faster_whisper");
    assert!(
        whisper_rep.result.is_clean_job_done(),
        "Faster-Whisper failed in AppContainerZeroCap: exit={:?} events={:?} stderr={}",
        whisper_rep.result.exit_code,
        whisper_rep.result.events,
        whisper_rep.result.stderr_tail
    );
    let transcript: Value = serde_json::from_str(
        &std::fs::read_to_string(project_scratch.join("transcript.json")).expect("read transcript"),
    )
    .expect("parse transcript");
    let tx_text = transcript["text"]
        .as_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    assert!(
        transcript["wordCount"].as_u64().unwrap_or(0) >= 4,
        "expected >= 4 recognized words: {transcript}"
    );
    assert!(
        tx_text.contains("motion") || tx_text.contains("windows") || tx_text.contains("idea"),
        "unexpected transcript text: {tx_text}"
    );
    println!("GATE2_WHISPER: transcript={transcript}");

    // 3. C4 Python/Pillow renders 2 stylized framing cards (shot_000 & shot_002)
    let legacy_worker_py = cfg
        .workers_dir
        .join("legacy-worker")
        .join("legacy_worker.py");
    let pol_py = registry
        .build_worker_policy(
            ENGINE_PYTHON_PILLOW,
            project_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("py policy");
    let job_c4 = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-c4-cards".into(),
        node_id: "n-c4".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "shots": [
                {
                    "index": 0,
                    "file": "shot_000.png",
                    "duration": 1.5,
                    "width": 540,
                    "height": 960,
                    "styleName": "FRAMORA",
                    "text": "Framora Local Studio",
                    "palette": ["#FAF9F6", "#F5F4F0"],
                    "accent": "#6244C5",
                    "ink": "#262624"
                },
                {
                    "index": 2,
                    "file": "shot_002.png",
                    "duration": 1.5,
                    "width": 540,
                    "height": 960,
                    "styleName": "FRAMORA",
                    "text": "Verified End To End",
                    "palette": ["#262624", "#1C1B20"],
                    "accent": "#6244C5",
                    "ink": "#FAF9F6"
                }
            ]
        }),
        config: json!({}),
        limits: base_limits(1024, 60_000, false),
    };
    let c4_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[legacy_worker_py.to_string_lossy().to_string()],
            policy: &pol_py,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_c4,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run C4");
    assert!(c4_rep.result.is_clean_job_done(), "C4 failed");

    // 4. C7 Blender 4.5.0 LTS renders a real 3D shot inside AppContainerZeroCap (CYCLES + probe EEVEE)
    let blender_worker_py = cfg
        .workers_dir
        .join("blender-worker")
        .join("blender_worker.py");
    let (pol_blender, path_blender) = registry
        .build_blender_worker_policy(
            project_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("blender policy");

    let job_blender = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-blender-cycles".into(),
        node_id: "n-blender".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "renderEngine": "CYCLES",
            "width": 540,
            "height": 960,
            "samples": 8,
            "titleText": "FRAMORA 3D",
            "bgColor": [0.980, 0.976, 0.965],
            "accentColor": [0.384, 0.267, 0.773],
        }),
        config: json!({
            "blenderBin": blender_bin,
            "outputFile": "blender_shot_001.png",
        }),
        limits: base_limits(4096, 240_000, true),
    };
    let blender_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[blender_worker_py.to_string_lossy().to_string()],
            policy: &pol_blender,
            tool_path_entries: &path_blender,
            job_msg: &job_blender,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run blender CYCLES");
    assert!(
        blender_rep.result.is_clean_job_done(),
        "C7 Blender CYCLES failed inside AppContainerZeroCap: exit={:?} events={:?} stderr={}",
        blender_rep.result.exit_code,
        blender_rep.result.events,
        blender_rep.result.stderr_tail
    );
    let blender_png = project_scratch.join("blender_shot_001.png");
    let raw_bpng = std::fs::read(&blender_png).expect("read blender png");
    assert!(raw_bpng.starts_with(b"\x89PNG\r\n\x1a\n") && raw_bpng.len() > 10_000);
    println!(
        "GATE2_BLENDER_CYCLES: bytes={} sha256={}",
        raw_bpng.len(),
        sha256_hex_file(&blender_png)
    );

    // Also test path traversal rejection in blender_worker.py
    let job_blender_escape = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-blender-escape".into(),
        node_id: "n-blender-esc".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({ "renderEngine": "CYCLES", "width": 256, "height": 256, "samples": 1 }),
        config: json!({ "blenderBin": blender_bin, "outputFile": "..\\outside.png" }),
        limits: base_limits(4096, 60_000, true),
    };
    let blender_esc_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[blender_worker_py.to_string_lossy().to_string()],
            policy: &pol_blender,
            tool_path_entries: &path_blender,
            job_msg: &job_blender_escape,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run blender traversal check");
    assert!(!blender_esc_rep.result.is_clean_job_done());

    // Optional honest probe of EEVEE Next in AppContainerZeroCap (logs real support cleanly)
    let job_eevee = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-blender-eevee-probe".into(),
        node_id: "n-blender-eevee".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({ "renderEngine": "BLENDER_EEVEE_NEXT", "width": 256, "height": 256, "samples": 2, "titleText": "EEVEE" }),
        config: json!({ "blenderBin": blender_bin, "outputFile": "eevee_probe.png" }),
        limits: base_limits(4096, 120_000, true),
    };
    let eevee_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[blender_worker_py.to_string_lossy().to_string()],
            policy: &pol_blender,
            tool_path_entries: &path_blender,
            job_msg: &job_eevee,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run eevee probe");
    println!(
        "GATE2_BLENDER_EEVEE_PROBE: clean_done={} exit={:?} events={:?}",
        eevee_rep.result.is_clean_job_done(),
        eevee_rep.result.exit_code,
        eevee_rep.result.events
    );

    // 5. C3 + C8 Assemble full project (Legacy shot 0 + Blender 3D shot 1 + Legacy shot 2 + Kokoro WAV)
    let ffmpeg_worker_py = cfg
        .workers_dir
        .join("ffmpeg-worker")
        .join("ffmpeg_worker.py");
    let (pol_ff, path_ff) = registry
        .build_ffmpeg_worker_policy(
            project_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("ffmpeg worker policy");
    let hw = detect_hardware_profile();
    let plan = registry
        .resolve_profile_plan("preview_540x960", true, &hw)
        .expect("resolve preview plan");

    let job_ff = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-final-compose".into(),
        node_id: "n-compose".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "mode": "shots",
            "shots": [
                { "file": "shot_000.png", "duration": 1.5 },
                { "file": "blender_shot_001.png", "duration": 2.0 },
                { "file": "shot_002.png", "duration": 1.5 }
            ],
            "audioFile": "narration.wav"
        }),
        config: json!({
            "ffmpegBin": ffmpeg_bin,
            "ffprobeBin": ffprobe_bin,
            "profileId": "preview_540x960",
            "allowHardware": true,
            "threads": plan.ffmpeg_threads,
            "preset": plan.cpu_preset,
            "outputFile": "gate2_project.mp4",
            "qaFile": "gate2_qa.json",
        }),
        limits: base_limits(2048, 120_000, false),
    };
    let ff_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[ffmpeg_worker_py.to_string_lossy().to_string()],
            policy: &pol_ff,
            tool_path_entries: &path_ff,
            job_msg: &job_ff,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run final ffmpeg compose");
    assert!(
        ff_rep.result.is_clean_job_done(),
        "Gate 2 FFmpeg compose/QA failed: exit={:?} events={:?} stderr={}",
        ff_rep.result.exit_code,
        ff_rep.result.events,
        ff_rep.result.stderr_tail
    );

    let qa: QaReport = serde_json::from_str::<QaReport>(
        &std::fs::read_to_string(project_scratch.join("gate2_qa.json")).expect("read gate2_qa"),
    )
    .expect("parse gate2 QaReport")
    .evaluate();
    assert!(qa.overall_pass && qa.full_decode_pass, "QA failed: {qa:?}");
    assert_eq!(qa.width, 540);
    assert_eq!(qa.height, 960);
    assert_eq!(qa.pix_fmt, "yuv420p");
    assert_eq!(qa.video_codec, "h264");
    assert_eq!(qa.audio_codec.as_deref(), Some("aac"));
    assert!(qa.duration_sec >= 4.7 && qa.duration_sec <= 5.3);
    for ck in MANDATORY_C3_CHECKS {
        assert!(
            qa.checks.iter().any(|c| c.key == *ck && c.pass),
            "Missing/failed check {ck}: {:?}",
            qa.checks
        );
    }
    println!(
        "GATE2_FINAL_MP4: bytes={} dur={}s res={}x{} fps={:?} vcodec={} acodec={:?} lufs={:?} tp={:?} fullDecode={} sha256={}",
        qa.file_size_bytes,
        qa.duration_sec,
        qa.width,
        qa.height,
        qa.fps,
        qa.video_codec,
        qa.audio_codec,
        qa.integrated_lufs,
        qa.true_peak_dbtp,
        qa.full_decode_pass,
        qa.sha256
    );

    // 6. OpenCV + PySceneDetect real analysis on gate2_project.mp4 inside AppContainerZeroCap
    let vision_worker_py = cfg
        .workers_dir
        .join("vision-worker")
        .join("vision_worker.py");
    let pol_vision = registry
        .build_worker_policy(
            ENGINE_OPENCV,
            project_scratch.clone(),
            None,
            vec![],
            Some(journal_dir.clone()),
        )
        .expect("vision policy");
    let job_vision = HostMessage::JobStart {
        protocol_version: WORKER_PROTOCOL_VERSION,
        job_id: "gate2-vision-qa".into(),
        node_id: "n-vision".into(),
        scratch_dir: project_scratch.to_string_lossy().to_string(),
        inputs: json!({
            "videoFile": "gate2_project.mp4",
            "sceneThreshold": 15.0,
            "minSceneLenFrames": 10,
        }),
        config: json!({
            "extraPythonDirs": extra_py_strs,
            "outputFile": "vision_report.json",
        }),
        limits: base_limits(1536, 120_000, false),
    };
    let vision_rep = run_worker_job_supervised(
        &SupervisedWorkerSpec {
            executable: py_exe,
            args: &[vision_worker_py.to_string_lossy().to_string()],
            policy: &pol_vision,
            tool_path_entries: &py_rec.path_entries,
            job_msg: &job_vision,
        },
        Arc::new(AtomicBool::new(false)),
        &retry_none,
        None,
    )
    .expect("run vision worker");
    assert!(
        vision_rep.result.is_clean_job_done(),
        "OpenCV + PySceneDetect failed inside AppContainerZeroCap: exit={:?} events={:?} stderr={}",
        vision_rep.result.exit_code,
        vision_rep.result.events,
        vision_rep.result.stderr_tail
    );
    let vision: Value = serde_json::from_str(
        &std::fs::read_to_string(project_scratch.join("vision_report.json"))
            .expect("read vision_report"),
    )
    .expect("parse vision_report");
    assert_eq!(vision["width"].as_u64(), Some(540));
    assert_eq!(vision["height"].as_u64(), Some(960));
    assert!(
        vision["decodedFrames"].as_u64().unwrap_or(0) >= 145,
        "expected >= 145 OpenCV decoded frames: {vision}"
    );
    assert!(
        vision["sceneCount"].as_u64().unwrap_or(0) >= 2,
        "expected PySceneDetect to detect >= 2 scenes across card->Blender->card transitions: {vision}"
    );
    println!("GATE2_VISION: {vision}");

    assert!(
        load_all_journals(&journal_dir).is_empty(),
        "Gate 2 left stale ACL journal files"
    );
}
