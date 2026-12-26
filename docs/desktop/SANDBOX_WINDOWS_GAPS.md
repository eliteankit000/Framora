# Windows Process Sandbox — Verified Controls, Evaluations & Honest Security Gaps (`M1.1–M1.2`)

**Last Verified:** 2026-12-26 (Windows 10 Pro `10.0.19045` Build `19045`, non-admin `REST\admin`, `IsAdmin=False`)  
**Threat Model:** [WINDOWS_SANDBOX_THREAT_MODEL.md](../security/WINDOWS_SANDBOX_THREAT_MODEL.md)  
**Implementation:** `crates/framora-sandbox/src/{lib,error,policy,path_safety,acl_journal,windows}.rs`, `crates/framora-supervisor/src/supervisor.rs`  
**Live Probe & Suites:** `crates/framora-sandbox/src/bin/sandbox_probe.rs`, `crates/framora-sandbox/tests/live_escape.rs`, `crates/framora-supervisor/tests/live_supervisor.rs`

---

## 1. VERIFIED Enforcement Controls (Observed Pass Under Live Win32 Probes)

Every denial below was verified by **first confirming the positive control succeeds outside the sandbox**, then asserting failure/containment inside the sandbox (zero skipped or ignored tests):

| Control | Win32 Mechanism | Live Verification Command & Result |
|---|---|---|
| **AppContainer Zero-Capability Identity & Handle/Env Allowlist** | `CreateAppContainerProfile` (0 capabilities), `STARTUPINFOEXW` (`PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES`, `PROC_THREAD_ATTRIBUTE_HANDLE_LIST` for stdio pipes only), stripped allowlisted env + `AC\Temp` / `AC\LocalAppData` | `live_escape`: `inherited_handles_and_env_secrets_are_blocked` **PASS** (baseline read secret env + inherited handle `SECRET_FD_CONTENT`; sandbox leaked neither; `StrictHandleCheck` `-1073741816` / zero secret bytes) |
| **Filesystem Isolation & Read-Only Input Enforcement** | NTFS `FILE_PERSISTENT_ACLS` check (`GetVolumeInformationW`), per-SID DACL merge (`GetNamedSecurityInfoW` + `SetEntriesInAclW` + `SetNamedSecurityInfoW`), protected-path block (`C:\`, `D:\`, `Windows\System32`, `%USERPROFILE%`, etc.), zero `S-1-15-2-*` override on user folders | `live_escape`: `canary_filesystem_isolation_and_readonly_inputs_for_standard_and_lpac` **PASS** (both `AppContainerZeroCap` & `AppContainerLpac`: canary read outside denied, outside write denied, RO input write denied, RO input read ok, scratch write ok, 0 leftover ACEs) |
| **Traversal, NTFS Junctions & Hard-Link Blocking** | Pre-flight `validate_raw_host_path`, `FILE_ATTRIBUTE_REPARSE_POINT` tree check, `GetFileInformationByHandle` (`nNumberOfLinks > 1` check), OS DACL enforcement | `live_escape`: `rejects_traversal_junction_escape_and_protected_paths` (`mklink /J` rejected `ReparsePointDetected`, `..\` blocked) + `hardlink_trick_in_inputs_and_scratch_rejected` (`HardLinkDetected`) **PASS** |
| **Network, Loopback & DNS Denial** | Zero `internetClient` / `internetClientServer` / `privateNetworkClientServer` AppContainer capabilities | `live_escape`: `network_loopback_lan_and_internet_blocked_after_positive_baseline` **PASS** (baseline loopback `127.0.0.1` & LAN NIC TCP connected; sandbox blocked loopback, LAN NIC, `192.168.1.1:80`, `1.1.1.1:80`, and `example.com` DNS) |
| **Cross-Process & Host HKCU Registry Isolation** | AppContainer token boundary + isolated container registry hive | `live_escape`: `process_open_kill_and_host_registry_write_blocked` **PASS** (baseline `OpenProcess(PROCESS_TERMINATE)` & HKCU read/write succeeded; sandbox denied sibling `OpenProcess` and HKCU read/write never touched host HKCU) |
| **Breakaway, Fork Bomb, OOM & CPU Hard Caps** | `CreateJobObjectW` attached pre-execution (`PROC_THREAD_ATTRIBUTE_JOB_LIST` + `CREATE_SUSPENDED` + `IsProcessInJob` + `ResumeThread`): `KILL_ON_JOB_CLOSE`, `DIE_ON_UNHANDLED_EXCEPTION`, `ActiveProcessLimit`, `ProcessMemoryLimit`, `JobMemoryLimit`, `JobObjectCpuRateControlInformation` (`HARD_CAP`), `JobObjectBasicUIRestrictions`, zero breakaway flags | `live_escape`: `breakaway_fork_bomb_oom_cpu_cap_and_quota_enforced` **PASS** (`CREATE_BREAKAWAY_FROM_JOB` denied, `ActiveProcessLimit=4` stopped 16-child fork bomb at `<= 3` children, `48 MiB` cap killed `160 MiB` alloc, `25%` CPU hard cap bounded burn) |
| **Timeout, Cancel, Crash Recovery, Parallel Isolation & Leak Check** | `run_worker_job` deadline + cancel flag (`TerminateJobObject`), pre-grant atomic ACL rollback journal + `reconcile_stale_grants`, per-job `SandboxedChild::cleanup` + `Drop` | `live_escape`: `timeout_cancel_crash_recovery_parallel_isolation_and_20_run_cleanup` (`TerminateProcess` on supervisor killed grandchild PID cleanly, `reconcile_stale_grants` removed orphaned ACE/profile/journal, parallel Jobs A/B isolated, 20 repeated runs showed zero ACE/profile/journal/handle leaks) + `live_supervisor` **PASS** |
| **Scratch & Output Byte Quotas** | `supervisor::dir_used_bytes` periodic monitor + `TerminateJobObject` | `live_supervisor` **PASS** (enforced both `max_scratch_bytes` and separate `output_dir` `max_output_bytes`) |
| **Real Media/Worker Binaries Verified Inside `AppContainerZeroCap`** | Supervised AppContainer launch with explicit RO tool dirs (`BtbN lgpl-shared`, isolated `py-venv`, clean scratch) | `cargo run -p framora-sandbox --bin tools_eval` (**PASS** for 3 tools): `ffmpeg.exe` (`libopenh264` MP4 `exit=0`), `node.exe` (`v24.22.1` single-process JS `exit=0`), `legacy_worker.py` (`Pillow` PNG `exit=0`), `ffmpeg_worker.py` (`ffprobe`+`ebur128`+`blackdetect`+`freezedetect` pass `exit=0` and black fail-closed `exit=2`) |

---

## 2. VERIFIED Evaluation: Standard Zero-Cap AppContainer vs. LPAC

- **Test Basis:** `live_supervisor` path readability probe (`PROBE_PATHS`) + `tools_eval` binary matrix across `AppContainerZeroCap` and `AppContainerLpac` (`PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY = PROCESS_CREATION_ALL_APPLICATION_PACKAGES_OPT_OUT`).
- **Observed `ALL APPLICATION PACKAGES` (`S-1-15-2-1`) / `ALL RESTRICTED APPLICATION PACKAGES` (`S-1-15-2-2`) Readability:**
  - **Readable in BOTH tiers (`OK_DIR`/`OK_FILE`):** `C:\Windows`, `C:\Windows\System32\kernel32.dll`, `C:\Windows\Fonts\segoeui.ttf`, `C:\Program Files`, `C:\Program Files\Python311\python.exe`, `C:\Program Files\Google\Chrome\Application\chrome.exe` (all carry explicit RX ACEs for both `S-1-15-2-1` and `S-1-15-2-2` on Windows 10).
  - **Denied in BOTH tiers (`PermissionDenied`):** `C:\Windows\Temp`, `C:\Program Files\nodejs\node.exe`, `C:\ProgramData`, `C:\Users`, `C:\Users\Public`, `C:\Users\admin`, `D:\`.
- **Runtime Behavior Difference Under `AppContainerLpac` (Zero Extra Capabilities):**
  - `sandbox_probe.exe` and static `ffmpeg.exe` (`libopenh264`) succeeded under LPAC (`ffmpeg.exe` emitted `Error in auto_init()` warning on stderr).
  - `node.exe` (`v24.22.1`) **crashed immediately**: `WSAStartup: (10107) A system call has failed` (`exit=-2147483645`).
  - `pyvenv` Python (`3.11`) **failed to spawn base interpreter**: `Unable to create process` (`exit=101`).
  - `chrome.exe` **crashed on loader/init**: `exit=-1073741790` (`0xC0000142`).
- **Recorded Decision:** Use **`AppContainerZeroCap`** as the verified default sandbox tier for general runtime workers (`FFmpeg`, `Python`, single-process `Node`), while keeping `AppContainerLpac` implemented and verified for minimal native binaries (`sandbox_probe`).

---

## 3. Security Gaps, Blockers & Mitigations (VERIFIED vs UNVERIFIED)

| ID | Gap / Limitation | Verification State | Severity | Releases Blocked? | Mitigation & Owner Action Needed |
|---|---|---|---|---|---|
| **GAP-01** | **Headless Chromium & Node Multi-Process IPC Incompatible With Zero-Cap AppContainer** | **VERIFIED** (`tools_eval`: `hyperframes_chrome` failed `browserType.launch: spawn EPERM`; `chrome_direct_headless` aborted `crashpad_client_win.cc:331 CreateNamedPipe: Access is denied (0x5)`; `node` child-process pipe tests blocked because Windows AppContainer denies `\\.\pipe\*` creation outside `\AppContainerNamedObjects\<SID>\`, and Chromium's own multi-process GPU/Renderer broker conflicts with nested outer AppContainer + blocked loopback CDP) | **CRITICAL** | **YES — Blocks M1 exit gate & M3/M6** | **`hyperframes-worker` and future M3 `threejs-worker` cannot run inside AppContainer as currently architected.** Pending explicit owner decision (see trade-off options below) — we do **not** add `--no-sandbox`, loopback exemptions, or broad capabilities silently. |
| **GAP-02** | **Non-Admin Fallback Tier Has No Kernel Firewall (`WFP`) Network Block** | **VERIFIED** by Windows architecture (`IsAdmin=False` cannot program WFP / Defender Firewall rules; `RestrictedTokenFallback` is currently disabled fail-closed in `windows.rs:SandboxedChild::spawn`) | High (if fallback used) | Yes *only if* a non-AppContainer tier is approved for Chromium | Rely on Chromium `--host-resolver-rules="MAP * ~NOTFOUND"` + Playwright route blocking + strict composition AST validation; consider isolated local HTTP proxy or VM/Hyper-V/Windows Sandbox if defense-in-depth kernel egress block is required for Chromium. |
| **GAP-03** | **`C:\Windows\System32`, Fonts & Default `Program Files` Remain Readable** | **VERIFIED** (`PROBE_PATHS` output on both `AppContainerZeroCap` & `AppContainerLpac`) | Low (Expected OS baseline) | No | Standard OS runtime DLL/font/GPU driver requirement. Sensitive user paths (`%USERPROFILE%`, `C:\Users`, `C:\ProgramData`, `C:\Windows\Temp`, `D:\`) are verified **denied**. |
| **GAP-04** | **Tool & Workspace Trees Cannot Contain NTFS Junctions/Symlinks or Hard-Links** | **VERIFIED** (`tools_eval` blocked repo `node_modules` junction to `D:\framora-build\npm-stage\node_modules`; `live_escape` blocked `mklink /J` & hard-link) | Low (Intentional security guard) | No | M2 Tool Manager (`crates/framora-tools`) and M5 `.framora` manager must install tools and extract assets as real directory copies (`npm ci --install-strategy=hoisted` or junction-free staging), never junctions. |
| **GAP-05** | **Kernel & GPU Driver Attack Surface** | **UNVERIFIED** (process sandboxes share host kernel & Win32/D3D driver stack) | Inherent OS risk | No | Mitigated by static AST validation, local glTF URI/path checks, capability-gated workers, and pre-execution user revision approval. |
| **GAP-06** | **Blender (`blender-worker`) & Three.js ANGLE/SwiftShader Containment** | **UNVERIFIED** (workers belong to M3/M4, not yet built) | High (Future phase) | **Blocks M3/M4** (not M1 core) | Blender `4.5`/`5.2` LTS GPU/Python execution inside AppContainer vs restricted fallback must be measured empirically when M3/M4 begin. |
| **GAP-07** | **POSIX Sandbox (`unix.rs`) For macOS/Linux** | **UNVERIFIED** (currently fails closed with `PlatformUnsupported`) | Medium (Cross-platform future) | No (Windows MVP) | Keep fail-closed on non-Windows until macOS Seatbelt / Linux bubblewrap+seccomp are implemented and escape-tested. |

---

## 4. Owner Decision Required for Headless Chromium (`GAP-01`)

To unblock **`hyperframes-worker` (M1.2 exit)** and **`threejs-worker` (M3)** on Windows without silently weakening security, choose how Chromium is isolated:

1. **Option 1 (Recommended Best Defense-in-Depth): Direct Job-Object Browser Broker + Chromium Native Multi-Process Sandbox (`chromiumSandbox: true`, NO `--no-sandbox`)**
   - *How it works:* Run Chromium (either driven directly over CDP anonymous/named pipe or Node outside AppContainer inside a strict **FRAMORA Win32 Job Object** with `KILL_ON_JOB_CLOSE`, zero breakaway, memory/CPU caps, clean env, explicit handle list, timeouts & quotas) AND enable Playwright **`chromiumSandbox: true`** so Chromium's **own** Win32 renderer/GPU AppContainer + Restricted Token sandboxes protect untrusted JS/HTML/WebGL/Skia! Keep network denied at Playwright route interception + Chromium `--host-resolver-rules="MAP * ~NOTFOUND"` + `--disable-background-networking`.
   - *Trade-off:* Untrusted HTML/JS/Three.js stays trapped inside Chromium's multi-process renderer/GPU AppContainer, and the outer Node/Chrome-browser process tree is still killed by `framora-sandbox` Job Object caps; **however**, the outer Node/Chrome-browser process (not the renderer) is not wrapped in FRAMORA's outer AppContainer SID (requiring firewall/proxy or host integrity trust for the browser binary itself, and CDP/Playwright uses standard user IPC rather than AppContainer firewall denial).
2. **Option 2: Add AppContainer Capability (`privateNetworkClientServer`?) + Crashpad/Named-Pipe Workaround Investigation**
   - *Trade-off:* Broad capabilities (like `privateNetworkClientServer` or COM/pipe overrides) STILL do not solve `libuv`'s `\\.\pipe\*` creation block or Chromium spawning nested child AppContainers from *inside* an outer AppContainer (a known Windows Chromium broker limitation), and relaxing AppContainer network capabilities undermines strict egress containment without eliminating `CreateNamedPipe` failures.
3. **Option 3: Replace Headless Chromium Frame Rendering With Embedded Non-Chromium Canvas/WebGPU Engine (`wgpu`/`resvg`/`@napi-rs/canvas` Only)**
   - *Trade-off:* Eliminates Chromium completely, runs inside zero-cap AppContainer cleanly, but **violates M3** (`Three.js` + `HyperFrames` HTML/CSS/WebGL fidelity) and breaks WebGL/CSS/DOM animations in HyperFrames templates.
