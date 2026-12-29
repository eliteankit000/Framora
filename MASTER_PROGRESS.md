# FRAMORA — Master Progress Ledger (`MASTER_PROGRESS.md`)

**Active Branch:** `feat/desktop-step0-prep` (NOT pushed, NOT merged, NOT released)  
**Last Updated:** 2026-12-29  
**Current Stage:** **Phase 2 / Gate 2 `PASSED` for ALL `AppContainerZeroCap` tools (`ffmpeg`, `ffprobe`, `python_pillow`, `blender 4.5.0`, `faster_whisper`, `pyscenedetect`, `opencv`, `kokoro`), stopping at Gate 2 for Owner Approval to begin Phase 3 (Tool Installer + remaining `framora.app`/`framora.ai` & license audit cleanup). `HyperFrames` (`C5`) and `Three.js` (`C6`) remain DISABLED (`GAP-01`/`GAP-02`) per ADR-001 Amendment 1 §1 & Owner Option 1.**

---

## Stage Status

| Stage | Status | Result | Summary |
|---|---|---|---|
| **START / Stage A: Verification (A1–A7)** | `DONE` | **`NOT PASSED`** | Clean-checkout JS/TS/desktop-Node/security runs on `D:\framora-stage-a-verify` (preserved cleanly), live read-only GitHub API & Supabase MCP checks, recorded in [`PHASE0_VERIFICATION.md`](PHASE0_VERIFICATION.md) (`cf8c653`). |
| **Desktop Step 0 (Docs + Toolchain)** | `DONE` | **`PASSED`** | `D:\VSBuildTools` (`17.14.38010.16`, MSVC `14.44.35207`), Win11 SDK `10.0.26100.0`, Rust `1.92.0` (`clippy`, `rustfmt`) installed under `D:\framora-build\`. `ADR-001` Amendment 1 `APPROVED` by Ankit Rathor (`2026-12-27`, Option A). |
| **Desktop Phase 1/2 Prep (Domain & Path Cleanup)** | `DONE` | **`PASSED`** | `c6a07bf` (`api.framora.app` disabled, `auto_check_updates: false`, CSP tightened) & `6a67408` (`D:\framora-build` & single Chrome path removed). |
| **Phase 1: Windows Security (Gate 1 — Option 1 Rerun)** | `DONE` *(VM reverted cleanly to `clean-baseline` & powered off)* | **`PASSED` (Option 1: `AppContainerZeroCap` enabled; `RestrictedTokenFallback` / Chromium stays `DISABLED`)** | Root causes of `LEFTOVER=7868` fixed in `42802f5` and `ERROR_PIPE_BUSY (231)` fixed in `0950d24`. Full clean-snapshot VM rerun (`0950d24`, Win11 `26H2 Build 26300.9457`) passed Steps A–E (`ALL_STEPS: A=0 B=0 C1=0 C2=0 D=0 E1=0 E2=0 E3=0`): `live_escape` `13 passed; 0 failed; 1 ignored (GAP-01/GAP-02); 1 filtered out`, `live_supervisor` `1 passed; 0 failed`, `LEFTOVER_PROCESSES=NONE`, `POST_E_LEFTOVER=NONE`. Separate `--ignored` diagnostic returned `exit 101` on `OK:172.66.147.243:80` confirming `GAP-01`, keeping `HyperFrames` & `Three.js` **DISABLED**. Host laptop `FramoraNetGuard` untouched (`1060`/`False`); `D:\framora-stage-a-verify` intact (`True`). |
| **Phase 2: Rendering Runtime (`C1–C4`, `C7`, `C8` + Audio/Vision Tools — Gate 2)** | `DONE` *(Stopped at Gate 2 for Owner Approval before Phase 3)* | **`PASSED` (`AppContainerZeroCap` tools verified end to end)** | Verified **for real inside `AppContainerZeroCap`** across `phase2_appcontainer.rs` (`4 passed; 0 failed; 0 ignored; 1032.11s`) and `phase2_gate2_all_tools.rs` (`2 passed; 0 failed; 0 ignored; 553.89s`): **C1** 8-engine `EngineRegistry` + zero-substitution `ENGINE_MISSING` + Chromium `ENGINE_DISABLED`, **C2** supervision (streaming progress, retries, crash recovery, tree cancel with zero orphans), **C3/C8** FFmpeg/FFprobe QA & `full_decode_pass` (`h264_amf` hardware + `libx264` CPU fallback + negative `solid_black_test` & truncated MP4 rejection), **C4** `legacy_worker.py`, **C7** `blender_worker.py` (`Blender 4.5.0 LTS` `CYCLES` & `BLENDER_EEVEE_NEXT`), **Kokoro ONNX TTS** + **Faster-Whisper STT** (`audio_worker.py`), and **OpenCV 5.1.0 + PySceneDetect 0.7.4** (`vision_worker.py`). |
| **Disabled Chromium Engines (`C5` HyperFrames, `C6` Three.js)** | `DISABLED` | — | Explicitly blocked fail-closed (`ENGINE_DISABLED`) under `ADR-001` Amendment 1 §1 & Owner Option 1 (`GAP-01` `Dnscache` ALPC DNS bypass + `GAP-02` `Low` Integrity Chrome unverified). |
| **Phase 3: Tool Installer (Gate 3)** | `NOT_STARTED` | — | Ready to start upon Gate 2 owner approval (`ALSO` includes license pack check & remaining `schemas/*.schema.json` `framora.app` `$id` configurability audit). |

---

## Gate 1 Option 1 Evidence & Checksums (`0950d24`)

- **VM Guest OS:** `Windows 10 Enterprise Evaluation DisplayVersion=26H2 Build=26300.9457` (`CurrentSnapshotName="clean-baseline"`, `VMState="poweroff"`).
- **VM Bundle & ISO (`D:\framora-build\`):**
  - `framora-vm-gate1.iso`: `3,510,272` B | SHA-256 `B3B963AECA801E6B61548B5ACC099C0EA826CE81DFCA5035EF17EB0E38D9D364`
  - `framora_netguard.exe`: `407,552` B | SHA-256 `8C0E6B301992902D32756A242D0D00DDC7F8E46A2CE779A2A4BE6C5840458B39`
  - `live_escape.exe`: `1,323,008` B | SHA-256 `2C3BC2A2A325BD904FA09E54B06D10840021B88B5E8969850783B64068AAEBC4`
  - `live_supervisor.exe`: `1,241,088` B | SHA-256 `F4E3385C86A3C341AD5907E3EE9F30BB2C9BA6DFFB62FB6F8FDCA77DC494B666`
  - `sandbox_probe.exe`: `485,888` B | SHA-256 `94D300B403DD60E60F6B0A0E9BB7DD5EC6D03471F2D6016DCFAC409005FE3227`
- **VM Gate 1 Logs (`D:\framora-build\gate1-logs\`):** `step-0-iso-copy.log` (`433` B), `step-a-missing-helper.log` (`1,720` B), `step-b-network-baseline.log` (`453` B), `step-c-install-netguard.log` (`2,130` B), `step-d-live-escape-and-supervisor.log` (`4,871` B), `step-d-chromium-dns-diagnostic.log` (`932` B), `step-e-uninstall-verify.log` (`1,277` B).

---

## Gate 2 (`C1–C4`, `C7`, `C8`, Audio & Vision Tools) Inside-Sandbox Evidence

- **Machine Specs (`detect_hardware_profile()`):** `os=windows`, `arch=x86_64`, `logical_cpus=2`, `total_ram_mb=10116`, `recommended_threads=2`, `max_heavy_workers=1`, `max_concurrent_gpu_jobs=1`. Tools staged strictly on `D:\framora-build\tools\` (`0` large installs on `C:`: `C:` `69.47 GB` free, `D:` `439.84 GB` free).
- **C1 Real Inside-`AppContainerZeroCap` Engine Probes + License Inventory:**
  - `ffmpeg`: `Ready` (`9.0.2-full_build`, SHA-256 `f2447dcc...61ebd3`) — License: **GPL** (`safeForProprietaryBundle: false`, requires LGPL replacement or Phase 3 external install)
  - `ffprobe`: `Ready` (`9.0.2-full_build`, SHA-256 `a5f936c2...a1e7fe`) — Companion to FFmpeg build above
  - `python_pillow`: `Ready` (`Python 3.14.9 + pillow 13.0.0`, SHA-256 `e67f33a8...b66b12a`) — License: **MIT-CMU** (`Pillow`), **PSF-2.0** (`Python`)
  - `blender`: `Ready` (`Blender 4.5.0`, `D:\framora-build\tools\blender-4.5.0\blender.exe`, archive SHA-256 `2ee75e94...e5eec56`, exe SHA-256 `a6511d5d...fe612fd0`) — License: **GPL-3.0-or-later** (external download only, never static bundle)
  - `faster_whisper`: `Ready` (`1.2.1` + `ctranslate2 4.9.2`, offline model `D:\framora-build\tools\models\faster-whisper-base`) — License: **MIT**
  - `pyscenedetect`: `Ready` (`0.7.4`, `D:\framora-build\tools\py-tools`) — License: **BSD-3-Clause**
  - `opencv`: `Ready` (`5.1.0` `opencv-python-headless`, `D:\framora-build\tools\py-tools`) — License: **Apache-2.0**
  - `kokoro`: `Ready` (`kokoro-onnx 0.4.7` + `onnxruntime 1.32.0`, offline weights `D:\framora-build\tools\models\kokoro`) — License: **MIT/Apache-2.0** (`kokoro-onnx`/`onnxruntime`) + **GPL-3.0 G2P runtime dependency (`phonemizer-fork 3.3.1` / `espeakng-loader`)** -> external download only
  - `hyperframes` / `threejs`: **`Disabled`** (`ENGINE_DISABLED`, `GAP-01`/`GAP-02`, zero silent substitution)
- **End-to-End Real Multi-Tool Project Render Inside `AppContainerZeroCap` (`phase2_gate2_all_tools.rs`):**
  1. **Kokoro ONNX TTS (`audio_worker.py`):** Synthesized `3.691s` `24kHz` WAV (`rmsLevel=0.07338`, SHA-256 `e3b268f788f7fb5ea6d646e9a339a346ce3d90874f0081ad8277b81e097ae807`). Verified fail-closed `KOKORO_MODEL_MISSING`. Note: overridden `tempfile.mkdtemp` cleanly inside `scratchDir` (`enable_appcontainer_mkdtemp`) to prevent CPython 3.13+ `0o700` `SE_DACL_PROTECTED` from locking `phonemizer` out of its own temp subdir inside `AppContainerZeroCap`.
  2. **Faster-Whisper Offline STT (`audio_worker.py`):** Loaded offline `faster-whisper-base` (`local_files_only=True`) and transcribed 8 word-timestamped words (`"Framera renders ideas into motion, safely on windows."`, `0.00s..3.38s`).
  3. **Python/Pillow (`legacy_worker.py`):** Rendered `shot_000.png` & `shot_002.png` (`540x960`).
  4. **Blender 4.5.0 (`blender_worker.py`):** Rendered real 3D stylized scene `blender_shot_001.png` (`CYCLES` CPU, `540x960`, 8 samples, `649,908` B, SHA-256 `f20eb533...db43e`) AND proved `BLENDER_EEVEE_NEXT` also succeeds inside `AppContainerZeroCap` (`256x256`, `58,826` B, SHA-256 `3f7183a4...31fba`); verified path traversal rejection.
  5. **FFmpeg/FFprobe (`ffmpeg_worker.py`):** Assembled `shot_000 (1.5s) -> blender_shot_001 (2.0s) -> shot_002 (1.5s)` + `narration.wav` (`apad` + `loudnorm`) into `gate2_project.mp4` (`936,134` B, `5.0s`, `540x960`, `30.0` fps, `yuv420p`, `h264`/`aac`, `-15.3 LUFS`, `-4.0 dBFS`, `fullDecodePass=true`, SHA-256 `a616f2c80e1cfdaa0930abd6010eb133409becc02af79efd939fec3c810ea9f9`), passing all 10 `MANDATORY_C3_CHECKS`.
  6. **OpenCV 5.1.0 + PySceneDetect 0.7.4 (`vision_worker.py`):** Decoded all `150` frames (`meanSharpnessVar=393.337`, `maxMotionDelta=0.6139`) and detected `3` shot segments (`0.0–1.533s`, `1.533–3.533s`, `3.533–5.0s`).
- **`phase2_appcontainer.rs` Re-Verified After Final Code Edits (`4 passed; 0 failed; 0 ignored; 1032.11s`):** C2 progress streaming, bounded retry recovery & cap, crash recovery (`reconcile_stale_grants`), cancel zero-orphans, C8 `h264_amf` (`278,714` B) & `libx264` fallback (`168,144` B), negative `solid_black_test`, and truncated `corrupt.mp4` `full_decode_pass` failure all verified cleanly.

---

## Remaining Work & Open Blockers Requiring Owner Review Before Phase 3

1. **Disabled Chromium Engines (`GAP-01`/`GAP-02`):** `HyperFrames` (`C5`) and `Three.js` (`C6`) stay `DISABLED` until `Dnscache` ALPC DNS filtering and `Low` Integrity Chrome compatibility are solved and proven in `framora-win11-gate1`.
2. **GPL External Tools Requiring Clean Phase 3 Download Boundary:** `FFmpeg` (if GPL build), `Blender` (`GPL-3.0-or-later`), and `Kokoro` G2P (`phonemizer-fork`/`espeakng-loader` `GPL-3.0`) carry GPL copyleft obligations and must stay user-downloaded / external isolated tools in Phase 3 (use BtbN `lgpl-shared` for LGPL FFmpeg).
3. **AppContainer Launch Latency:** Recursive ACL grant/revoke across large directories (`Python314`'s `34,554` files) causes ~70–80s overhead per Python AppContainer launch. Keeping a dedicated trimmed embedded/tool runtime in Phase 3 instead of full system `Python314` will cut launch latency significantly without weakening ACL checks.
4. **Prior Stage A Backend/Manual Blockers Unchanged:** `PHASE0_VERIFICATION.md` backend CI failure, `db.prepare()` RLS split-brain, manual NVDA/JAWS/VoiceOver, legal/patent checks, Authenticode.
