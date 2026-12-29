# FRAMORA — Master Progress Ledger (`MASTER_PROGRESS.md`)

**Active Branch:** `feat/desktop-step0-prep` (NOT pushed, NOT merged, NOT released)  
**Last Updated:** 2026-12-29  
**Current Stage:** **Phase 2 (`C1–C4`, `C8`) VERIFIED for `AppContainerZeroCap` (`ffmpeg`, `ffprobe`, `python_pillow`), stopping for Owner Review before `C7` (Blender) / additional tools (`faster-whisper`, `PySceneDetect`, `OpenCV`, `Kokoro`) / Phase 3. `HyperFrames` (`C5`) and `Three.js` (`C6`) remain DISABLED (`GAP-01`/`GAP-02`) per ADR-001 Amendment 1 §1 & Owner Option 1.**

---

## Stage Status

| Stage | Status | Result | Summary |
|---|---|---|---|
| **START / Stage A: Verification (A1–A7)** | `DONE` | **`NOT PASSED`** | Clean-checkout JS/TS/desktop-Node/security runs on `D:\framora-stage-a-verify` (preserved cleanly), live read-only GitHub API & Supabase MCP checks, recorded in [`PHASE0_VERIFICATION.md`](PHASE0_VERIFICATION.md) (`cf8c653`). |
| **Desktop Step 0 (Docs + Toolchain)** | `DONE` | **`PASSED`** | `D:\VSBuildTools` (`17.14.38010.16`, MSVC `14.44.35207`), Win11 SDK `10.0.26100.0`, Rust `1.92.0` (`clippy`, `rustfmt`) installed under `D:\framora-build\`. `ADR-001` Amendment 1 `APPROVED` by Ankit Rathor (`2026-12-27`, Option A). |
| **Desktop Phase 1/2 Prep (Domain & Path Cleanup)** | `DONE` | **`PASSED`** | `c6a07bf` (`api.framora.app` disabled, `auto_check_updates: false`, CSP tightened) & `6a67408` (`D:\framora-build` & single Chrome path removed). |
| **Phase 1: Windows Security (Gate 1 — Option 1 Rerun)** | `DONE` *(VM reverted cleanly to `clean-baseline` & powered off)* | **`PASSED` (Option 1: `AppContainerZeroCap` enabled; `RestrictedTokenFallback` / Chromium stays `DISABLED`)** | Root causes of `LEFTOVER=7868` fixed in `42802f5` (`wait_pids_terminated`, `WindowsJobGuard::wait_all_terminated`, `ProcessLeakGuard` bounded 5s fail-on-leak, `PROCESS_SYNCHRONIZE`) and `ERROR_PIPE_BUSY (231)` fixed in `0950d24` (`WaitNamedPipeW` retry in `crates/framora-netguard/src/client.rs`). Full clean-snapshot VM rerun (`0950d24`, Win11 `26H2 Build 26300.9457`) passed Steps A–E (`ALL_STEPS: A=0 B=0 C1=0 C2=0 D=0 E1=0 E2=0 E3=0`): `live_escape` `13 passed; 0 failed; 1 ignored (GAP-01/GAP-02); 1 filtered out`, `live_supervisor` `1 passed; 0 failed`, `LEFTOVER_PROCESSES=NONE`, `POST_E_LEFTOVER=NONE`. Separate `--ignored` diagnostic (`step-d-chromium-dns-diagnostic.log`) returned `exit 101` on `OK:172.66.147.243:80` confirming `Dnscache` ALPC DNS bypass (`GAP-01`), keeping `HyperFrames` and `Three.js` **DISABLED**. Host laptop `FramoraNetGuard` service/registry untouched (`1060`/`False`); `D:\framora-stage-a-verify` intact (`True`). |
| **Phase 2: Rendering Runtime (`C1–C4`, `C8` AppContainer Tools)** | `DONE` *(Awaiting Owner Review before `C7` / extra tools / Phase 3)* | **`PASSED` (`C1–C4`, `C8`)** | Implemented C1 inside-sandbox `EngineRegistry` (`crates/framora-supervisor/src/registry.rs`), C2 bounded-retry/cancel/crash-recovery supervision (`crates/framora-supervisor/src/supervisor.rs`), C3 FFmpeg/FFprobe QA & `full_decode_pass` (`crates/framora-media/src/qa.rs`, `workers/ffmpeg-worker/ffmpeg_worker.py`), C8 hardware/CPU-fallback profiles (`crates/framora-media/src/{hw_probe.rs,profiles.rs}`, `crates/framora-supervisor/src/hardware.rs`), and end-to-end real-sandbox suite (`crates/framora-supervisor/tests/phase2_appcontainer.rs`: `4 passed; 0 failed; 0 ignored; 774.86s`). Tested **for real inside `AppContainerZeroCap`**: `ffmpeg` (`9.0.2-full_build`), `ffprobe` (`9.0.2-full_build`), `python_pillow` (`Python 3.14.9 + Pillow 13.0.0`), C4 `legacy_worker.py`, C3/C8 `ffmpeg_worker.py` (hardware `h264_amf` & CPU fallback `libx264`), negative `solid_black_test`, negative corrupt MP4 `full_decode_pass`. |
| **Phase 2 Remaining (`C5`, `C6`, `C7`, `faster-whisper`, `PySceneDetect`, `OpenCV`, `Kokoro`)** | `NOT_STARTED` / `DISABLED` | — | **`C5` HyperFrames** & **`C6` Three.js** stay explicitly **`DISABLED`** (`GAP-01`/`GAP-02`, fail-closed `ENGINE_DISABLED`). **`C7` Blender** and auxiliary Python/AI tools (`faster-whisper`, `PySceneDetect`, `OpenCV`, `Kokoro`) are not yet tested/enabled and await next phase approval. |
| **Phase 3: Tool Installer (Gate 3)** | `NOT_STARTED` | — | Blocked until owner reviews Phase 2 progress and authorizes Phase 3 / next steps. |

---

## Gate 1 Option 1 Evidence & Checksums (`0950d24`)

- **VM Guest OS (`step-a-missing-helper.log`):** `Windows 10 Enterprise Evaluation DisplayVersion=26H2 Build=26300.9457` (non-admin `FRAMORA-WIN11-G\framora_tester`, `IS_ADMIN=False`; elevated `FRAMORA-WIN11-G\Administrator`, `IS_ADMIN=True`).
- **Pre-Built Static-CRT VM Bundle & ISO (`D:\framora-build\`, `0` dynamic VCRUNTIME/MSVCP deps):**
  - `framora-vm-gate1.iso`: `3,510,272` B | SHA-256 `B3B963AECA801E6B61548B5ACC099C0EA826CE81DFCA5035EF17EB0E38D9D364`
  - `framora_netguard.exe`: `407,552` B | SHA-256 `8C0E6B301992902D32756A242D0D00DDC7F8E46A2CE779A2A4BE6C5840458B39`
  - `live_escape.exe`: `1,323,008` B | SHA-256 `2C3BC2A2A325BD904FA09E54B06D10840021B88B5E8969850783B64068AAEBC4`
  - `live_supervisor.exe`: `1,241,088` B | SHA-256 `F4E3385C86A3C341AD5907E3EE9F30BB2C9BA6DFFB62FB6F8FDCA77DC494B666`
  - `sandbox_probe.exe`: `485,888` B | SHA-256 `94D300B403DD60E60F6B0A0E9BB7DD5EC6D03471F2D6016DCFAC409005FE3227`
- **Verbatim Gate 1 Logs (`D:\framora-build\gate1-logs\`):**
  - `step-0-iso-copy.log` (`433` B), `step-a-missing-helper.log` (`1,720` B), `step-b-network-baseline.log` (`453` B), `step-c-install-netguard.log` (`2,130` B), `step-d-live-escape-and-supervisor.log` (`4,871` B — `13 passed; 0 failed; 1 ignored; 1 filtered out`, `live_supervisor` `1 passed; 0 failed`, `LEFTOVER_PROCESSES=NONE`), `step-d-chromium-dns-diagnostic.log` (`932` B — `DNS_DIAG_EXIT=101`, `DIAG_LEFTOVER=NONE`), `step-e-uninstall-verify.log` (`1,277` B — `POST_E_LEFTOVER=NONE`).

---

## Phase 2 (`C1–C4`, `C8`) Inside-Sandbox Evidence

- **Test Machine Hardware (`detect_hardware_profile()`):** `os=windows`, `arch=x86_64`, `logical_cpus=2`, `total_ram_mb=10116`, `available_ram_mb=4083` at suite start, `recommended_threads=2`, `max_heavy_workers=1`, `max_concurrent_gpu_jobs=1`.
- **C1 Real Inside-`AppContainerZeroCap` Tool Registry (`EngineRegistry::detect_and_probe`):**
  - **`ffmpeg`:** `Ready` (`ffmpeg version 9.0.2-full_build-www.gyan.dev`, SHA-256 `589e50b766d251afdf181dd664d40bd94407e200b019989fd7468c7d118a28d0`)
  - **`ffprobe`:** `Ready` (`ffprobe version 9.0.2-full_build-www.gyan.dev`, SHA-256 `02264dfa4f56baaa31e443ece8aa16d397f6b008200e7fd184d22b9009e75fd3`)
  - **`python_pillow`:** `Ready` (`Python 3.14.9 + Pillow 13.0.0`, SHA-256 `e67f33a86fc64a07798a136af126f38a8e0d3c0a25787c635fb1678c2b66b12a`)
  - **`hyperframes` / `threejs`:** `Disabled` (`ENGINE_DISABLED`, `GAP-01`/`GAP-02` rationale; `build_worker_policy` fails closed)
  - **Missing-tool probe (`ToolPathsConfig` empty):** fails closed with `ENGINE_MISSING` across all engines (zero silent substitution)
  - **FFmpeg License Check (Important Risk):** Host WinGet FFmpeg is `--enable-gpl` (`license_tier: Gpl`, `safe_for_proprietary_bundle: false`, `has_libx264: true`, `has_libopenh264: false`) -> cannot be bundled verbatim in proprietary releases without GPL compliance or external LGPL/user-downloaded binary in Phase 3.
  - **H.264 Encoders Probed Inside `AppContainerZeroCap`:** `h264_nvenc` unavailable (`Cannot load nvcuda.dll`), `h264_qsv` unavailable (`Error creating a MFX session: -9`), **`h264_amf` working (`isHardware: true`)**, **`libx264` working (`isHardware: false`)**.
- **C2 Supervision Inside `AppContainerZeroCap`:** Live JSONL progress/artifact streaming (`25%, 70%, 100%`), bounded retry recovery (`max_retries: 2`, recovers attempt 2, exhausts at attempt 3), crash recovery (`reconcile_stale_grants` cleaned dead-supervisor `AclJournalRecord`, `recovered_from_crash: true`), and immediate process-tree cancel (`attempts=1`, zero surviving grandchild PIDs verified via `wait_pids_terminated`).
- **C4 -> C3 + C8 End-to-End Real Sandboxed Render (`preview_540x960`):**
  - **C4 (`legacy_worker.py` in `AppContainerZeroCap`):** Generated 3 `540x960` PNG frames with valid headers and matching SHA-256 hashes.
  - **C3 Hardware Path (`h264_amf`, `ffmpeg_threads=2`):** `278,714` B, `4.5s`, `540x960`, `30.0` fps, `yuv420p`, `h264` + `aac`, `-14.0 LUFS`, `-13.0 dBFS`, `fullDecodePass: true`, all 10 `MANDATORY_C3_CHECKS` passed, SHA-256 `1c09d83dee72172d201d39e72d0b4fedb07d78f4042b4fc9b243cf3ed0d992ad`.
  - **C8 Forced CPU Fallback Path (`libx264`, `isHardware: false`, `threads=2`, `preset=veryfast`, `quality_preserved: true`):** `168,144` B, `4.5s`, `540x960`, `30.0` fps, `yuv420p`, `h264` + `aac`, `-14.0 LUFS`, `-13.0 dBFS`, `fullDecodePass: true`, all 10 `MANDATORY_C3_CHECKS` passed, SHA-256 `9667738a18295fd8a6b39cfefc6c1632bec9c0eb3be5c403ee3d959b296b6a10`.
  - **Negative Fail-Closed QA Checks Inside `AppContainerZeroCap`:** `solid_black_test` (`QA_FAILED`, `not_all_black` fail, non-retryable `attempts=1`) and truncated `corrupt.mp4` (`qa_only`, failed cleanly, never emitted `job.done`).

---

## Remaining Work & Open Blockers Requiring Owner Review

1. **Disabled Chromium Engines (`GAP-01`/`GAP-02`):** `HyperFrames` (`C5`) and `Three.js` (`C6`) stay disabled under `ADR-001` Amendment 1 §1 until DNS ALPC filtering and real Chromium under `Low` Integrity are solved and proven in the VM.
2. **Untested Phase 2 Engines & Tools:** `C7` Blender (not yet installed/tested in `AppContainerZeroCap`), plus `faster-whisper`, `PySceneDetect`, `OpenCV`, and `Kokoro` remain unstarted; Phase 3 Tool Installer not yet started.
3. **FFmpeg Distribution Licensing:** Host FFmpeg build is GPL (`Gyan.FFmpeg` `--enable-gpl`); proprietary packaging must avoid bundling GPL builds (use user-approved Phase 3 LGPL/external download or GPL compliance).
4. **`AppContainerZeroCap` Runtime Latency Note:** Per-launch recursive `SetNamedSecurityInfoW` ACL grant/revoke across large runtime trees (e.g. `Python314`) made the 4-test `phase2_appcontainer` integration suite take `774.86s` end-to-end (`12m55s`). Caching/scoping read-only tool directories cleanly without weakening ACL safety is an optimization candidate after Gate 2 if desired.
5. **Prior Stage A Backend/Manual Blockers Unchanged:** `PHASE0_VERIFICATION.md` backend CI failure, `db.prepare()` RLS split-brain, manual NVDA/JAWS/VoiceOver, legal/patent checks, Authenticode.
