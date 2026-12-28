# FRAMORA — Master Progress Ledger (`MASTER_PROGRESS.md`)

**Active Branch:** `feat/desktop-step0-prep` (at commit `1270944` for compiled Gate 1 code + subsequent doc update; NOT pushed, NOT merged)  
**Last Updated:** 2026-12-28  
**Current Stage:** **Gate 1 Stopped for Owner Review (`NOT PASSED` overall — `AppContainerZeroCap` / `AppContainerLpac` / `live_supervisor` `PASSED` in Win11 VM; `RestrictedTokenFallback` `FAILED` DNS block (`Dnscache` ALPC `GAP-01`) and real Chrome unverified (`GAP-02`) -> Chromium engines stay DISABLED per `ADR-001` Amendment 1 §1)**

---

## Stage Status

| Stage | Status | Result | Summary |
|---|---|---|---|
| **START / Stage A: Verification (A1–A7)** | `DONE` | **`NOT PASSED`** | Clean-checkout JS/TS/desktop-Node/security runs on `D:\framora-stage-a-verify` (kept until Gate 1 passes), live read-only GitHub API & Supabase MCP checks, recorded in [`PHASE0_VERIFICATION.md`](PHASE0_VERIFICATION.md) (`cf8c653`). |
| **Desktop Step 0 (Docs + Toolchain)** | `DONE` | **`PASSED`** | `D:\VSBuildTools` (`17.14.38010.16`, MSVC `14.44.35207`), Win11 SDK `10.0.26100.0`, Rust `1.92.0` (`clippy`, `rustfmt`, `rustup-init.exe` SHA-256 `0DC87B5146CAE6CC2F7DD73BA0C44D5937CDBB50B3937D6A5BB3B9A8F303876B`) installed on `D:\framora-build\`. `ADR-001` Amendment 1 `APPROVED` by Ankit Rathor (`2026-12-27`, Option A). |
| **Desktop Phase 1/2 Prep (Domain & Path Cleanup)** | `DONE` | **`PASSED`** | `c6a07bf` (`api.framora.app` disabled, `auto_check_updates: false`, CSP tightened) & `6a67408` (`D:\framora-build` & single Chrome path removed). |
| **Phase 1: Windows Security (Gate 1)** | `STOPPED_FOR_REVIEW` *(VM reverted cleanly to `clean-baseline`)* | **`NOT PASSED`** *(Overall; `AppContainerZeroCap` passed 100%, `RestrictedTokenFallback` DNS failed)* | Host checks at `1270944`: `cargo fmt --check` (`0`), `cargo clippy --workspace --all-targets -- -D warnings` (`0`), `cargo test --workspace --lib --bins` (`0` — `20 passed, 0 failed`). VirtualBox VM `framora-win11-gate1` (`4096 MB` RAM, `2` CPUs, `80 GB` dynamic VDI on `D:\`, `EFI` + TPM, `NAT` ON, clipboard/DnD OFF, Win11 Evaluation `26H2 Build 26300.9457`) ran Steps A–E cleanly under non-admin `framora_tester` / elevated `Administrator`. **All 10 `AppContainer` escape tests + `live_supervisor` + Step A/E missing-helper fail-closed + Step C/E admin install/uninstall + `FramoraNetGuard` misuse + `RestrictedTokenFallback` canary/ACL/job/TCP/UDP/LAN/loopback tests PASSED (`12/13` active Step D `live_escape`, `1/1` Step A/E fail-closed, `1/1` `live_supervisor`).** **FAILED (`live_escape.rs:1140`):** `DNS` resolution (`OK:104.20.23.154:80`) bypassed `FramoraNetGuard` because Windows 11 `Dnscache` uses local `ncalrpc` (`\RPC Control\DNSResolver`) which `FWPM_LAYER_RPC_UM` does not filter. Real `chrome.exe` also absent in VM and previously aborted at Low Integrity (`2147483651`). Logs saved in `D:\framora-build\gate1-logs\`. VM powered off & restored to `clean-baseline`. Host laptop `FramoraNetGuard` service/registry untouched (`False`/`False`); `D:\framora-stage-a-verify` preserved (`True`). |
| **Phase 2: Desktop Rendering (Gate 2)** | `NOT_STARTED` | — | Stopped pending owner decision on Gate 1 split result (`AppContainerZeroCap` ready vs `RestrictedTokenFallback` Chromium engines disabled per Amendment 1 §1). |
| **Phase 3: Tool Installer (Gate 3)** | `NOT_STARTED` | — | Blocked on Gate 2. |

---

## Gate 1 Evidence & Checksums (`1270944`)

- **VM Guest OS (`step-a-missing-helper.log`):** `Windows 10 Enterprise Evaluation DisplayVersion=26H2 Build=26300.9457` (non-admin `FRAMORA-WIN11-G\framora_tester`, `IS_ADMIN=False`, `Mandatory Label\Medium Mandatory Level`, `HKU_SELF_CLASSES=True`; elevated `FRAMORA-WIN11-G\Administrator`, `IS_ADMIN=True`, `Mandatory Label\High Mandatory Level`).
- **Pre-Built Static-CRT VM Bundle & ISO (`D:\framora-build\`):**
  - `framora-vm-gate1.iso`: `3,461,120` B | `961B8E7B63EBC78160FE5621EB2A1C5735EB8FE50DF7914DC1D2FAC0F9EB100E`
  - `framora_netguard.exe`: `406,528` B | `6659251C13C0B8DCB7A8777085193873708282AE0667E016176E29455E4DFA01`
  - `live_escape.exe`: `1,290,752` B | `BC7C9AB808C4BED06B54D727062E290DE2EC572FF7A802AF9072D5FC1D88A4B9`
  - `live_supervisor.exe`: `1,224,192` B | `21650693876A8DF64ED36B463851B3715D685F4D6A48B1DB5EE654B0AC6B1F0A`
  - `sandbox_probe.exe`: `484,864` B | `2D727B2469EFB9117A78CC6555A65DA0E006E5171DF1210A464EA7A15F932C82`
- **Verbatim Gate 1 Logs (`D:\framora-build\gate1-logs\`):**
  - `step-a-missing-helper.log` (`1,517` B): Service `1060`, pipe `os error 2`, `restricted_token_fails_closed_when_netguard_missing` **PASS**, `restricted_token_rejected_for_non_chromium_tools` **PASS**.
  - `step-b-network-baseline.log` (`452` B): Unsandboxed `framora_tester` connected cleanly over loopback TCP, LAN IP `10.0.2.15` TCP, loopback UDP, external internet TCP (`1.1.1.1:80`), and DNS (`example.com -> 104.20.23.154:80`).
  - `step-c-install-netguard.log` (`2,196` B): Non-admin install denied (`exit 1`, error `5`); elevated Admin install `exit 0`, service `RUNNING` (`LocalSystem`), registry `AllowedRoot=C:\FRAMORA_TEST\bin`, `AllowTestProbe=1`, `--status` `wfp_dynamic_session_active: true`.
  - `step-d-live-escape-and-supervisor.log` (`5,033` B): `live_escape` `12 passed; 1 failed; 0 ignored; 1 filtered out` (failed at `live_escape.rs:1140` on `DNS: OK:104.20.23.154:80`); `live_supervisor` `1 passed; 0 failed` (`3.33s`); post-test host DNS ok; transient `LEFTOVER=7868` absent in follow-up `task-1498`/`task-1590`/`task-1595`/`task-1608` (`PROCS=0`).
  - `step-e-uninstall-verify.log` (`1,042` B): Non-admin uninstall denied (`exit 1`); elevated Admin uninstall `exit 0`, `sc query` `1060`, reg deleted (`1`); post-uninstall `restricted_token_fails_closed_when_netguard_missing` **PASS** (`0.02s`).

---

## Key Open Blockers & Risks Requiring Owner Decision

1. **`Dnscache` ALPC DNS Bypass (`GAP-01`) Under `RestrictedTokenFallback`:** Windows 11 `FWPM_LAYER_RPC_UM` does not intercept local `ncalrpc` calls to `\RPC Control\DNSResolver`, so `getaddrinfo()` still resolves external domains inside `RestrictedTokenFallback`.
2. **Real `chrome.exe` Unverified in VM Under `Low Integrity` (`GAP-02`):** Clean VM has no `chrome.exe`, and earlier `tools_eval` saw `Low Integrity` abort `chrome.exe` (`2147483651`). Per `ADR-001` Amendment 1 §1, `HyperFrames` & `Three.js` **must remain disabled** until resolved & proven.
3. **Prior Stage A Backend/Manual Blockers Unchanged:** `PHASE0_VERIFICATION.md` backend CI failure, `db.prepare()` RLS split-brain, manual NVDA/JAWS/VoiceOver, licensing/codecs, Authenticode.

---

## Next Step (Awaiting Ankit Rathor Approval)

STOPPED at Gate 1 for owner decision:
- **Option 1 (Fastest path to Phase 2 without weakening Amendment 1):** Accept `AppContainerZeroCap` + `AppContainerLpac` as **PASSED** for non-Chromium engines (`FFmpeg`, `FFprobe`, `Python`/`Pillow`, standalone `Node`, `faster-whisper`, `PySceneDetect`, `OpenCV`, `Kokoro`), keep **`HyperFrames` & `Three.js` disabled** per `ADR-001` Amendment 1 §1 (since `RestrictedTokenFallback` failed Gate 1 DNS & Chrome compatibility is unverified), and authorize starting **Phase 2 (`C1–C4`, `C8`)** for the verified AppContainer tools first.
- **Option 2 (Try solving DNS + Chromium before Phase 2):** Investigate either (a) disabling `Dnscache` delegation vs custom kernel WFP callout / signed driver (high complexity/signing scope), or (b) installing Chrome inside the VM to test `Low Integrity` first before investing in DNS interception.
