//! Empirical evaluator running real tools (`ffmpeg`, `node`, `python`/`legacy-worker`,
//! `hyperframes-worker` + headless Chromium) inside `AppContainerZeroCap` and `AppContainerLpac`.
//! Never adds `--no-sandbox`, loopback exemptions, or extra capabilities.

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows only");
}

#[cfg(windows)]
fn main() {
    win_main();
}

#[cfg(windows)]
fn win_main() {
    use framora_sandbox::{SandboxPolicy, SandboxTier, SandboxedChild};
    use std::io::{Read, Write};
    use std::path::{Path, PathBuf};
    use std::time::{Duration, Instant};

    struct TempWorkspace(PathBuf);
    impl Drop for TempWorkspace {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    struct ToolEvalCase<'a> {
        label: &'a str,
        tier: SandboxTier,
        exe: &'a Path,
        args: &'a [String],
        tool_dirs: &'a [PathBuf],
        input_dirs: &'a [PathBuf],
        path_entries: &'a [PathBuf],
        stdin_payload: Option<&'a str>,
        allow_gpu: bool,
        scratch: &'a Path,
        journal: &'a Path,
    }

    fn run_tool(case: ToolEvalCase<'_>) -> (Option<i32>, String, String) {
        let mut policy = SandboxPolicy::default_confined(case.scratch.to_path_buf());
        policy.acl_journal_dir = Some(case.journal.to_path_buf());
        policy.readonly_tool_dirs = case.tool_dirs.to_vec();
        policy.readonly_input_dirs = case.input_dirs.to_vec();
        policy.tier = case.tier;
        if case.tier == SandboxTier::RestrictedTokenFallback {
            policy.tool_id = Some("hyperframes".to_string());
            for td in case.tool_dirs {
                let candidate = td.join("chrome.exe");
                if candidate.is_file() {
                    policy.extra_netguard_blocked_exes.push(candidate);
                }
            }
        }
        policy.allow_gpu = case.allow_gpu;
        policy.max_memory_mb = 2048;
        policy.max_process_memory_mb = 1536;
        policy.max_processes = 24;
        policy.cpu_rate_percent = 90;
        policy.timeout_ms = 20_000;

        let started = Instant::now();
        let mut child = match SandboxedChild::spawn(case.exe, case.args, &policy, case.path_entries)
        {
            Ok(c) => c,
            Err(e) => {
                println!("TOOL|{}|{:?}|SPAWN_ERR|{}", case.label, case.tier, e);
                return (None, String::new(), e.to_string());
            }
        };

        if let Some(payload) = case.stdin_payload {
            if let Some(mut si) = child.stdin.take() {
                let _ = si.write_all(payload.as_bytes());
                let _ = si.flush();
            }
        } else {
            drop(child.stdin.take());
        }

        let out_h = child.stdout.take().map(|mut f| {
            std::thread::spawn(move || {
                let mut s = String::new();
                let _ = f.read_to_string(&mut s);
                s
            })
        });
        let err_h = child.stderr.take().map(|mut f| {
            std::thread::spawn(move || {
                let mut s = String::new();
                let _ = f.read_to_string(&mut s);
                s
            })
        });

        let code = loop {
            if started.elapsed() > Duration::from_secs(6) {
                let _ = child.terminate_tree(124);
                break None;
            }
            if let Ok(Some(c)) = child.try_wait() {
                break Some(c);
            }
            std::thread::sleep(Duration::from_millis(40));
        };

        let _ = child.cleanup();
        let out = out_h.and_then(|h| h.join().ok()).unwrap_or_default();
        let err = err_h.and_then(|h| h.join().ok()).unwrap_or_default();
        println!(
            "TOOL|{}|{:?}|exit={:?}|ms={}|out_tail={}|err_tail={}",
            case.label,
            case.tier,
            code,
            started.elapsed().as_millis(),
            out.trim()
                .chars()
                .take(4000)
                .collect::<String>()
                .replace(['\r', '\n'], " "),
            err.trim()
                .chars()
                .take(1500)
                .collect::<String>()
                .replace(['\r', '\n'], " "),
        );
        (code, out, err)
    }

    let root_tmp = std::env::temp_dir().join(format!(
        "framora-tools-eval-{}",
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&root_tmp).unwrap();
    let _guard = TempWorkspace(root_tmp.clone());

    let journal = root_tmp.join("tools_journal");
    let repo_root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .canonicalize()
        .unwrap();
    let clean_repo = PathBuf::from(
        repo_root
            .to_string_lossy()
            .strip_prefix(r"\\?\")
            .unwrap_or(&repo_root.to_string_lossy()),
    );

    let env_opt = |key: &str| -> Option<PathBuf> {
        std::env::var_os(key)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    let btbn_bin = env_opt("FRAMORA_EVAL_FFMPEG_BIN").unwrap_or_default();
    let ffmpeg_exe = btbn_bin.join("ffmpeg.exe");
    let node_dir = env_opt("FRAMORA_EVAL_NODE_DIR").unwrap_or_default();
    let node_exe = node_dir.join("node.exe");
    let py_dir = env_opt("FRAMORA_EVAL_PY_DIR").unwrap_or_default();
    let py_venv_root = env_opt("FRAMORA_EVAL_PY_VENV").unwrap_or_default();
    let py_venv_scripts = py_venv_root.join("Scripts");
    let py_exe = py_venv_scripts.join("python.exe");
    let chrome_dir = env_opt("FRAMORA_EVAL_CHROME_DIR")
        .or_else(|| {
            std::env::var_os("PROGRAMFILES").map(|p| {
                PathBuf::from(p)
                    .join("Google")
                    .join("Chrome")
                    .join("Application")
            })
        })
        .unwrap_or_default();
    let workers_dir = clean_repo.join("workers");
    let server_py_dir = clean_repo.join("server").join("engine").join("py");
    let hf_eval_workers = env_opt("FRAMORA_EVAL_HF_WORKERS").unwrap_or_else(|| workers_dir.clone());
    let hf_script = hf_eval_workers
        .join("hyperframes-worker")
        .join("hyperframes_worker.mjs");
    if !ffmpeg_exe.exists() {
        eprintln!("MISSING_TOOL|ffmpeg|set FRAMORA_EVAL_FFMPEG_BIN");
    }
    if !node_exe.exists() {
        eprintln!("MISSING_TOOL|node|set FRAMORA_EVAL_NODE_DIR");
    }
    if !py_exe.exists() || !py_dir.exists() {
        eprintln!("MISSING_TOOL|python|set FRAMORA_EVAL_PY_DIR and FRAMORA_EVAL_PY_VENV");
    }
    if !chrome_dir.join("chrome.exe").exists() {
        eprintln!("MISSING_TOOL|chrome|set FRAMORA_EVAL_CHROME_DIR");
    }

    for tier in [
        SandboxTier::AppContainerZeroCap,
        SandboxTier::AppContainerLpac,
    ] {
        if ffmpeg_exe.exists() {
            let sc = root_tmp.join(format!("ff_{tier:?}"));
            std::fs::create_dir_all(&sc).unwrap();
            let mp4 = sc.join("out.mp4");
            run_tool(ToolEvalCase {
                label: "ffmpeg_openh264",
                tier,
                exe: &ffmpeg_exe,
                args: &[
                    "-y".into(),
                    "-f".into(),
                    "lavfi".into(),
                    "-i".into(),
                    "testsrc=size=320x240:rate=10:duration=1".into(),
                    "-c:v".into(),
                    "libopenh264".into(),
                    "-b:v".into(),
                    "300k".into(),
                    "-pix_fmt".into(),
                    "yuv420p".into(),
                    mp4.to_string_lossy().into(),
                ],
                tool_dirs: std::slice::from_ref(&btbn_bin),
                input_dirs: &[],
                path_entries: std::slice::from_ref(&btbn_bin),
                stdin_payload: None,
                allow_gpu: false,
                scratch: &sc,
                journal: &journal,
            });
            println!("FFMPEG_MP4_EXISTS={}|TIER={tier:?}", mp4.exists());
        }

        if node_exe.exists() {
            let sc = root_tmp.join(format!("node_{tier:?}"));
            std::fs::create_dir_all(&sc).unwrap();
            run_tool(ToolEvalCase {
                label: "node_basic",
                tier,
                exe: &node_exe,
                args: &[
                    "-e".into(),
                    "const fs=require('fs'),os=require('os'); console.log(JSON.stringify({ok:true,v:process.version,tmp:os.tmpdir(),exists:fs.existsSync(os.tmpdir()),envTmp:process.env.TEMP}))".into(),
                ],
                tool_dirs: std::slice::from_ref(&node_dir),
                input_dirs: &[],
                path_entries: std::slice::from_ref(&node_dir),
                stdin_payload: None,
                allow_gpu: false,
                scratch: &sc,
                journal: &journal,
            });
        }

        if py_exe.exists() {
            let sc = root_tmp.join(format!("py_{tier:?}"));
            std::fs::create_dir_all(&sc).unwrap();
            let legacy_script = workers_dir.join("legacy-worker").join("legacy_worker.py");
            let payload = serde_json::json!({
                "type": "job.start",
                "protocolVersion": 1,
                "jobId": "tool_eval_py",
                "nodeId": "shot_0",
                "scratchDir": sc.to_string_lossy(),
                "inputs": {
                    "shots": [{
                        "file": "shot_000.png",
                        "width": 320, "height": 240,
                        "palette": ["#080808", "#181818"],
                        "accent": "#6244C5", "ink": "#FAF9F6",
                        "text": "Sandbox Python Test"
                    }]
                },
                "config": {},
                "limits": { "maxMemoryMb": 512, "maxProcesses": 4, "timeoutMs": 30000, "allowNetwork": false, "allowGpu": false }
            })
            .to_string()
                + "\n";
            run_tool(ToolEvalCase {
                label: "python_legacy_worker",
                tier,
                exe: &py_exe,
                args: &[legacy_script.to_string_lossy().into()],
                tool_dirs: &[
                    py_dir.clone(),
                    py_venv_root.clone(),
                    workers_dir.clone(),
                    server_py_dir.clone(),
                ],
                input_dirs: &[],
                path_entries: std::slice::from_ref(&py_venv_scripts),
                stdin_payload: Some(&payload),
                allow_gpu: false,
                scratch: &sc,
                journal: &journal,
            });
            println!(
                "LEGACY_PNG_EXISTS={}|TIER={tier:?}",
                sc.join("shot_000.png").exists()
            );

            // Real ffmpeg_worker.py + BtbN lgpl-shared ffmpeg/ffprobe inside sandbox!
            if ffmpeg_exe.exists() {
                let sc_fw = root_tmp.join(format!("ffw_{tier:?}"));
                std::fs::create_dir_all(&sc_fw).unwrap();
                let ffw_script = workers_dir.join("ffmpeg-worker").join("ffmpeg_worker.py");
                let schemas_dir = clean_repo.join("schemas");
                let ffw_payload = serde_json::json!({
                    "type": "job.start",
                    "protocolVersion": 1,
                    "jobId": "tool_eval_ffw",
                    "nodeId": "ffw_0",
                    "scratchDir": sc_fw.to_string_lossy(),
                    "inputs": { "mode": "solid_black_test", "durationSec": 1.0 },
                    "config": { "profileId": "preview_540x960", "outputFile": "black.mp4", "qaFile": "qa.json", "allowHardware": false },
                    "limits": { "maxMemoryMb": 1024, "maxProcesses": 8, "timeoutMs": 60000, "allowNetwork": false, "allowGpu": false }
                })
                .to_string()
                    + "\n";
                run_tool(ToolEvalCase {
                    label: "python_ffmpeg_worker_black_qa_failclosed",
                    tier,
                    exe: &py_exe,
                    args: &[ffw_script.to_string_lossy().into()],
                    tool_dirs: &[
                        py_dir.clone(),
                        py_venv_root.clone(),
                        workers_dir.clone(),
                        btbn_bin.clone(),
                        schemas_dir.clone(),
                    ],
                    input_dirs: &[],
                    path_entries: &[py_venv_scripts.clone(), btbn_bin.clone()],
                    stdin_payload: Some(&ffw_payload),
                    allow_gpu: false,
                    scratch: &sc_fw,
                    journal: &journal,
                });
                println!(
                    "FFW_MP4_EXISTS={}|TIER={tier:?}",
                    sc_fw.join("black.mp4").exists()
                );

                // Also encode a real playable MP4 from a rendered PNG inside sandbox!
                let shot_src = root_tmp.join(format!("py_{tier:?}")).join("shot_000.png");
                if shot_src.exists() {
                    std::fs::copy(&shot_src, sc_fw.join("shot_000.png")).unwrap();
                    let ok_payload = serde_json::json!({
                        "type": "job.start",
                        "protocolVersion": 1,
                        "jobId": "tool_eval_ffw_ok",
                        "nodeId": "ffw_1",
                        "scratchDir": sc_fw.to_string_lossy(),
                        "inputs": { "mode": "shots", "shots": [{ "file": "shot_000.png", "duration": 1.2 }] },
                        "config": { "profileId": "preview_540x960", "outputFile": "ok_render.mp4", "qaFile": "qa_ok.json", "allowHardware": false },
                        "limits": { "maxMemoryMb": 1024, "maxProcesses": 8, "timeoutMs": 60000, "allowNetwork": false, "allowGpu": false }
                    })
                    .to_string()
                        + "\n";
                    run_tool(ToolEvalCase {
                        label: "python_ffmpeg_worker_mp4_qa_pass",
                        tier,
                        exe: &py_exe,
                        args: &[ffw_script.to_string_lossy().into()],
                        tool_dirs: &[
                            py_dir.clone(),
                            py_venv_root.clone(),
                            workers_dir.clone(),
                            btbn_bin.clone(),
                            schemas_dir,
                        ],
                        input_dirs: &[],
                        path_entries: &[py_venv_scripts.clone(), btbn_bin.clone()],
                        stdin_payload: Some(&ok_payload),
                        allow_gpu: false,
                        scratch: &sc_fw,
                        journal: &journal,
                    });
                    println!(
                        "FFW_OK_MP4_EXISTS={}|TIER={tier:?}",
                        sc_fw.join("ok_render.mp4").exists()
                    );
                }
            }
        }

        if node_exe.exists()
            && chrome_dir.join("chrome.exe").exists()
            && tier == SandboxTier::AppContainerZeroCap
        {
            let sc = root_tmp.join(format!("hf_{tier:?}"));
            std::fs::create_dir_all(&sc).unwrap();
            let tpl = std::fs::read_to_string(
                workers_dir
                    .join("hyperframes-worker")
                    .join("templates")
                    .join("kinetic_typography.html"),
            )
            .unwrap();
            std::fs::write(sc.join("composition.html"), tpl).unwrap();
            let payload = serde_json::json!({
                "type": "job.start",
                "protocolVersion": 1,
                "jobId": "tool_eval_hf",
                "nodeId": "hf_0",
                "scratchDir": sc.to_string_lossy(),
                "inputs": { "compositionFile": "composition.html" },
                "config": { "width": 320, "height": 240, "fps": 5, "durationSec": 0.4, "seed": 7, "framesDir": "frames" },
                "limits": { "maxMemoryMb": 2048, "maxProcesses": 24, "timeoutMs": 45000, "allowNetwork": false, "allowGpu": true }
            })
            .to_string()
                + "\n";
            run_tool(ToolEvalCase {
                label: "hyperframes_chrome",
                tier,
                exe: &node_exe,
                args: &[
                    "--preserve-symlinks".into(),
                    "--preserve-symlinks-main".into(),
                    hf_script.to_string_lossy().into(),
                ],
                tool_dirs: &[
                    node_dir.clone(),
                    chrome_dir.clone(),
                    hf_eval_workers.clone(),
                ],
                input_dirs: &[],
                path_entries: std::slice::from_ref(&node_dir),
                stdin_payload: Some(&payload),
                allow_gpu: true,
                scratch: &sc,
                journal: &journal,
            });
            println!(
                "HF_FRAME_EXISTS={}|TIER={tier:?}",
                sc.join("frames").join("frame_00000.png").exists()
            );

            // Direct probe showing Chrome named-pipe refusal inside AppContainer
            let sc_c = root_tmp.join(format!("chrome_dir_{tier:?}"));
            std::fs::create_dir_all(&sc_c).unwrap();
            run_tool(ToolEvalCase {
                label: "chrome_direct_headless",
                tier,
                exe: &chrome_dir.join("chrome.exe"),
                args: &[
                    "--headless".into(),
                    "--disable-gpu".into(),
                    "--no-first-run".into(),
                    "--disable-crash-reporter".into(),
                    format!("--user-data-dir={}", sc_c.join("prof1").to_string_lossy()),
                    "--dump-dom".into(),
                    "data:text/html,<h1>HI</h1>".into(),
                ],
                tool_dirs: std::slice::from_ref(&chrome_dir),
                input_dirs: &[],
                path_entries: &[],
                stdin_payload: None,
                allow_gpu: false,
                scratch: &sc_c,
                journal: &journal,
            });
        }
    }

    // HyperFrames + Headless Chromium (`chromiumSandbox: true`) under RestrictedTokenFallback + Win32 Job Object
    if node_exe.exists() && chrome_dir.join("chrome.exe").exists() {
        let sc = root_tmp.join("hf_RestrictedTokenFallback");
        std::fs::create_dir_all(&sc).unwrap();
        let tpl = std::fs::read_to_string(
            workers_dir
                .join("hyperframes-worker")
                .join("templates")
                .join("kinetic_typography.html"),
        )
        .unwrap();
        std::fs::write(sc.join("composition.html"), tpl).unwrap();
        let payload = serde_json::json!({
            "type": "job.start",
            "protocolVersion": 1,
            "jobId": "tool_eval_hf_rt",
            "nodeId": "hf_0",
            "scratchDir": sc.to_string_lossy(),
            "inputs": { "compositionFile": "composition.html" },
            "config": { "width": 320, "height": 240, "fps": 5, "durationSec": 0.4, "seed": 7, "framesDir": "frames" },
            "limits": { "maxMemoryMb": 2048, "maxProcesses": 24, "timeoutMs": 45000, "allowNetwork": false, "allowGpu": true }
        })
        .to_string()
            + "\n";
        let (code, _, _) = run_tool(ToolEvalCase {
            label: "hyperframes_chrome_native_sandbox",
            tier: SandboxTier::RestrictedTokenFallback,
            exe: &node_exe,
            args: &[
                "--preserve-symlinks".into(),
                "--preserve-symlinks-main".into(),
                hf_script.to_string_lossy().into(),
            ],
            tool_dirs: &[
                node_dir.clone(),
                chrome_dir.clone(),
                hf_eval_workers.clone(),
            ],
            input_dirs: &[],
            path_entries: std::slice::from_ref(&node_dir),
            stdin_payload: Some(&payload),
            allow_gpu: true,
            scratch: &sc,
            journal: &journal,
        });
        println!(
            "HF_FRAME_EXISTS={}|EXIT={code:?}|TIER=RestrictedTokenFallback",
            sc.join("frames").join("frame_00000.png").exists()
        );

        // Verify Chromium egress block inside RestrictedTokenFallback (DNS blackhole + route guard)
        let sc_leak = root_tmp.join("hf_rt_egress");
        std::fs::create_dir_all(&sc_leak).unwrap();
        std::fs::write(
            sc_leak.join("composition.html"),
            "<div data-composition-id=\"leak\" data-duration=\"0.2\"><script>fetch(\"https://example.com/leak\").catch(()=>{});window.__HF_SEEK_TO__=()=>{};</script></div>",
        )
        .unwrap();
        let leak_payload = serde_json::json!({
            "type": "job.start",
            "protocolVersion": 1,
            "jobId": "tool_eval_hf_leak",
            "nodeId": "hf_leak",
            "scratchDir": sc_leak.to_string_lossy(),
            "inputs": { "compositionFile": "composition.html" },
            "config": { "width": 320, "height": 240, "fps": 5, "durationSec": 0.2, "seed": 1, "testBypassStaticValidationOnly": true },
            "limits": { "maxMemoryMb": 2048, "maxProcesses": 24, "timeoutMs": 30000, "allowNetwork": false, "allowGpu": true }
        })
        .to_string()
            + "\n";
        let (l_code, l_out, _) = run_tool(ToolEvalCase {
            label: "hyperframes_chrome_egress_block",
            tier: SandboxTier::RestrictedTokenFallback,
            exe: &node_exe,
            args: &[
                "--preserve-symlinks".into(),
                "--preserve-symlinks-main".into(),
                hf_script.to_string_lossy().into(),
            ],
            tool_dirs: &[node_dir.clone(), chrome_dir, hf_eval_workers],
            input_dirs: &[],
            path_entries: std::slice::from_ref(&node_dir),
            stdin_payload: Some(&leak_payload),
            allow_gpu: true,
            scratch: &sc_leak,
            journal: &journal,
        });
        assert_eq!(l_code, Some(0), "egress test crashed: {l_out}");
        assert!(
            l_out.contains("\"blockedRequests\":1") || l_out.contains("\"blockedRequests\":2"),
            "expected blockedRequests >= 1 in RestrictedTokenFallback egress check: {l_out}"
        );
    }
}
