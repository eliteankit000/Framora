# FRAMORA Windows OS Sandbox — Threat Model & Isolation Design (M1.1)

**Date:** 2026-12-26  
**Scope:** `crates/framora-sandbox/`, `crates/framora-supervisor/`, all local workers (`legacy-worker`, `ffmpeg-worker`, `hyperframes-worker`, future `threejs-worker`, `blender-worker`, Tool Manager child binaries)  
**Target Privilege Level:** Normal non-elevated Windows 10/11 user account (`IsAdmin=False`).

---

## 1. Security Assumption & Adversary Model

Every supervised child process is treated as **adversarial / untrusted code** (e.g., AI-generated HTML/JS/Three.js, untrusted Python/Blender scripts, malformed glTF 2.0 assets, hostile media streams triggering parser/codec vulnerabilities, or compromised third-party binaries).

An attacker achieving arbitrary code execution inside a sandboxed worker MUST be prevented from:
1. **Reading secrets or user data:** `%USERPROFILE%` (`Documents`, `.ssh`, browser cookies/tokens, cloud CLI credentials), other `.framora` projects, FRAMORA app SQLite DB/settings/keychain, or host API keys in parent environment variables or inherited file handles.
2. **Writing or tampering outside its assigned job workspace:** host system directories, `%USERPROFILE%`, desktop app binaries, read-only tool directories, read-only project input files, or sibling concurrent job directories.
3. **Network or IPC egress:** outbound Internet TCP/UDP/DNS, LAN hosts (`192.168/16`, `10/8`, `172.16/12`), and host loopback (`127.0.0.1`, `::1`, e.g., local DBs/Redis/admin services) when `allow_network == false`.
4. **Lateral process / UI tampering:** opening handles to (`OpenProcess`), injecting into, or terminating sibling/user/parent processes; sniffing/injecting clipboard contents; posting cross-desktop window messages (`FindWindow`/`PostMessage`); or breaking out of the Job Object (`CREATE_BREAKAWAY_FROM_JOB`).
5. **Persisting or escaping resource bounds:** outliving parent cancellation/timeout/crash (`KILL_ON_JOB_CLOSE`), fork-bombing (`ActiveProcessLimit`), exhausting host RAM (`ProcessMemoryLimit` + `JobMemoryLimit`), starving desktop UI CPU (`JobObjectCpuRateControlInformation`), or filling the disk (`supervisor` output & scratch byte quotas).

---

## 2. Trust Boundaries & Layered Controls (No Unsandboxed Fallback)

| Layer | Mechanism (Win32 Official APIs) | Enforced Invariant | Fail-Closed Behavior |
|---|---|---|---|
| **Identity & Token** | `CreateAppContainerProfile` / `DeriveAppContainerSidFromAppContainerName` + `STARTUPINFOEXW` `PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES` (`Capabilities = NULL`, `CapabilityCount = 0`) + LPAC policy evaluation (`PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY`) | Runs inside dedicated per-job AppContainer SID with **zero capabilities** by default (`internetClient`, `privateNetworkClientServer`, `documentsLibrary`, etc. all omitted). | If AppContainer profile/SID creation fails, refuse launch cleanly (`SandboxError`); zero unsandboxed fallback. |
| **Handle & Env Isolation** | `CreateProcessW` with `EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS | CREATE_SUSPENDED` + `PROC_THREAD_ATTRIBUTE_HANDLE_LIST` (`stdin`/`stdout`/`stderr` pipes only) | Parent process handles (SQLite FDs, log handles, HTTP sockets) are never inherited; parent API keys/tokens never exist in environment block. | `UpdateProcThreadAttribute` failure aborts before process creation. |
| **Filesystem DACLs & NTFS** | `GetVolumeInformationW` (`FILE_PERSISTENT_ACLS` / NTFS required) -> pre-write journal -> `GetNamedSecurityInfoW` + `SetEntriesInAclW` + `SetNamedSecurityInfoW` merging ACE for AppContainer SID | Tools & inputs granted RX / R read-only; job scratch & output dir granted RWX+DELETE; never replaces existing DACLs; never grants on drive root or user profile. | Non-NTFS/ACL-less volume fails closed; canonicalization rejects `..`, UNC, device paths, ADS `:`, reparse/junction/symlink chains, and hard-link anomalies. |
| **Kernel Job Object** | `CreateJobObjectW` attached before first user instruction (`PROC_THREAD_ATTRIBUTE_JOB_LIST` + `CREATE_SUSPENDED` assign verification + `ResumeThread`) | Enforces `KILL_ON_JOB_CLOSE`, `DIE_ON_UNHANDLED_EXCEPTION`, active-process cap, per-process + job memory caps, hard CPU rate cap, strict `JobObjectBasicUIRestrictions`, zero breakaway flags. | Assignment failure immediately terminates suspended process (`TerminateProcess`) + rolls back ACLs & profile. |
| **Supervisor Runtime Quotas** | Non-blocking piped reader threads + supervisor deadline/cancel monitor + directory walk size accounting | Enforces `timeout_ms` wall-clock timeout, immediate `TerminateJobObject` on cancel, bounded `output` & `scratch` byte quotas, bounded protocol frames & stderr tail. | Timeout/cancel/quota breach terminates entire Job Object tree and runs full ACL + AppContainer profile cleanup. |
| **Crash Recovery Journal** | Persistent ACE & profile journal flushed before applying DACLs (`cleanup_stale_grants` on startup + `Drop` guard on normal/panic exit) | Removes orphaned FRAMORA AppContainer SID ACEs and deletes orphaned AppContainer profiles after hard crashes. | Never leaves user folders with lingering sandbox SIDs across repeated or crashed runs. |

---

## 3. Residual Risks & Explicit Trade-Off Policy

- **Shared OS Kernel & GPU Drivers:** AppContainer + Job Objects cannot mitigate Windows kernel or GPU driver local-privilege-escalation zero-days.
- **`ALL APPLICATION PACKAGES` (`S-1-15-2-1`) vs. LPAC (`S-1-15-2-2`):** Standard AppContainers retain `S-1-15-2-1` group membership, permitting read access to system/program directories already ACLed with `ALL APPLICATION PACKAGES` RX on Windows; **LPAC** (`PROCESS_CREATION_ALL_APPLICATION_PACKAGES_OPT_OUT`) drops `S-1-15-2-1` so only explicitly granted paths and `ALL RESTRICTED APPLICATION PACKAGES` (`S-1-15-2-2`) remain readable. This choice is empirically evaluated against host system binaries (`ffmpeg`, `node`, `python`, Chromium) and documented in `SANDBOX_WINDOWS_GAPS.md`.
- **Headless Chromium Inner Sandbox / IPC:** No `--no-sandbox`, loopback exemption, or extra capability will ever be added silently; any incompatibility between Chromium's internal sandbox and AppContainer will be reported with exact evidence and trade-offs for explicit owner authorization.
