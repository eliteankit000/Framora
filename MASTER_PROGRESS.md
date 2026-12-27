# FRAMORA — Master Progress Ledger (`MASTER_PROGRESS.md`)

**Active Branch:** `feat/desktop-step0-prep` (branched from `docs/stage-a-phase0-verification` @ `cf8c653`; `main` @ `a7e848fb`; NOT pushed, NOT merged)  
**Last Updated:** 2026-12-27  
**Current Stage:** **Step 0 Toolchain `VERIFIED` — Phase 1 Build/Lint/Unit Tests `PASSED` (`20/20`) — STOPPED at Gate 1 Waiting on Disposable Win11 VM**

---

## Stage Status

| Stage | Status | Result | Summary |
|---|---|---|---|
| **START / Stage A: Verification (A1–A7)** | `DONE` | **`NOT PASSED`** | Clean-checkout JS/TS/desktop-Node/security runs on `D:\framora-stage-a-verify` (kept until Gate 1 passes), live read-only GitHub API & Supabase MCP checks, written to [`PHASE0_VERIFICATION.md`](PHASE0_VERIFICATION.md) (`cf8c653`). |
| **Desktop Step 0 (Docs + Toolchain)** | `DONE` | **`PASSED`** *(toolchain verified)* | `D:\VSBuildTools` (`17.14.38010.16`, MSVC `14.44.35207`), Win11 SDK `10.0.26100.0`, Rust `1.92.0` (`clippy`, `rustfmt`, `rustup-init.exe` SHA-256 `0DC87B5146CAE6CC2F7DD73BA0C44D5937CDBB50B3937D6A5BB3B9A8F303876B` verified) installed strictly on `D:\framora-build\`. `C:` free: `73.65 GB`, `D:` free: `469.94 GB`. `ADR-001` Amendment 1 `APPROVED` by Ankit Rathor (`2026-12-27`, Option A). |
| **Desktop Phase 1/2 Prep (Domain & Path Cleanup)** | `DONE` | **`PASSED`** *(unit/JS/TS verified)* | `c6a07bf` (`api.framora.app` disabled, `auto_check_updates: false`, CSP tightened) & `6a67408` (`D:\framora-build` & single Chrome path removed) now compile cleanly under `cargo clippy --workspace --all-targets -- -D warnings` (`0`) and pass `settings` unit tests + JS/TS/HyperFrames checks. |
| **Phase 1: Windows Security (Gate 1)** | `IN_PROGRESS` *(static-CRT VM ISO staged; VM runtime pending)* | **`NOT PASSED`** *(Gate 1 needs real VM run)* | `framora-netguard` WFP helper + non-admin SCM pipe-PID sandwich verification + `SECURITY_SQOS_PRESENT \| SECURITY_IDENTIFICATION` (`client.rs`) + fail-closed `framora-sandbox` wiring + 1-disk VM `C:\` path fix (`live_escape.rs`) pass `cargo fmt --check` (`0`), `cargo clippy --workspace --all-targets -- -D warnings` (`0`), and `cargo test --workspace --lib --bins` (`20 passed, 0 failed, 0 ignored`). Static-CRT (`+crt-static`) VM binaries (`framora_netguard.exe`, `sandbox_probe.exe`, `live_escape.exe`, `live_supervisor.exe`) staged in `D:\framora-build\vm-gate1-bundle\` (verified `0` VC++ runtime DLLs via `dumpbin /dependents`) and packaged/verified in **`D:\framora-build\framora-vm-gate1.iso`** (`13,500,416` B, SHA-256 `7213B3B8A5278E3C6A57B3DD397352A8C7FB6D314123557A5293B65BD1AE37F9`). **Never installed/run `FramoraNetGuard` or `live_escape` on laptop.** Open critical check: `RestrictedTokenFallback` outer coordinator Medium-integrity file reads (`GAP-02`). |
| **Phase 2: Desktop Rendering (Gate 2)** | `NOT_STARTED` | — | Blocked on Gate 1 `PASSED`. |
| **Phase 3: Tool Installer (Gate 3)** | `NOT_STARTED` | — | Blocked on Gate 2 `PASSED` (Amendment 1 §3 `APPROVED` by Ankit Rathor, `2026-12-27`). |

---

## Completed Work & Evidence (Step 0)

- **Branch & Commit:** `feat/desktop-step0-prep` off `cf8c653`; `D:\framora-stage-a-verify` retained intact (`Test-Path` → `True`).
- **ADR-001 & Conflicts:** Marked `Amendment 1` **`APPROVED`** (**Ankit Rathor**, `2026-12-27`, Option A) in [`ADR-001`](docs/architecture/ADR-001-DESKTOP-LOCAL-RENDERING-VS-CLOUD-MVP.md) and updated `CONF-009`, `CONF-010`, `CONF-014`, `CONF-015` in [`SPECIFICATION_CONFLICTS.md`](docs/audit/SPECIFICATION_CONFLICTS.md).
- **Hardcoded Domain Audit:** Located `src-tauri/src/settings.rs:5`, `src-tauri/tauri.conf.json:28-29` (`api.framora.app`), `schemas/*.schema.json:3` (`framora.app`), `server/lib/create-mode/brand.ts:146`, `docs/BACKEND.md:617`, `docs/OPERATIONS.md:362-363`, `docs/audit/INFRASTRUCTURE_AND_OPERATIONS_AUDIT.md:111` & `REMAINING_WORK_AND_EXECUTION_ROADMAP.md:94` (`framora.ai`), `.env.example:119` (`app.framora.example.com`). Confirmed zero updater plugin/endpoint in `src-tauri/Cargo.toml` / `tauri.conf.json` (`auto_check_updates: true` in `settings.rs:15` is currently inert).
- **Licence Audit:** Checked `ffmpeg-static@5.3.0` (`GPL-3.0-or-later`), host WinGet FFmpeg `9.0.2` (GPL), `playwright-core@1.65.0` (`Apache-2.0`), Pillow `13.0.0` (`MIT-CMU`), plus licensing flags for all 10 initial desktop tools (incl. Blender GPL, FFmpeg LGPLv3 shared DLLs, and Cisco `libopenh264` patent-fee caveat when statically linked by third-party BtbN builds).
- **Host Python Package Probe:** `PIL` (`True`), `numpy` (`True`), `faster_whisper` (`True`), `kokoro_onnx` (`True`), `torch` (`True`), `onnxruntime` (`True`); `cv2` (`False`), `scenedetect` (`False`), `kokoro` (`False`).
- **Reverse Engineering Downloader Check:** `yt-dlp` already disabled in `server/lib/reverse-engineering/capabilities.ts:164-168`; zero downloader code in desktop crates/workers.

---

## Completed Work & Evidence (Stage A)

- **Clean Checkout:** `D:\framora-stage-a-verify` @ `a7e848fb696d914011f122d7fe32b3395283d980`, `npm ci --no-audit --no-fund` exit `0` (`301` packages).
- **A1 Passed (Exit `0`):** `npm run design:check` (`36` active, `123` skipped in `src/claude-shell/`), `npm run typecheck`, `npm run build` (`vite v8.3.8`, `2403` modules, 2 chunks `>500 kB`), `npm run test:security`, `tests/desktop-schemas.test.ts` (`1/1`), `tests/desktop-phase3-legacy-worker.test.ts` (`1/1`, unsandboxed), `tests/desktop-phase4-ffmpeg-pipeline.test.ts` (`1/1`, unsandboxed Gyan GPL FFmpeg + `h264_amf`), `tests/desktop-phase5-hyperframes-engine.test.ts` (`1/1`, unsandboxed `15/15` bit-exact frames).
- **A1 Failed / Unverifiable:** `cargo test`, `live_supervisor`, `tools_eval` (`UNVERIFIABLE`: no `rustc`/`cargo`, no `D:\framora-build`); `live_escape` (`UNVERIFIABLE`: personal Windows 11 Home host, NOT a disposable VM).
- **A2 Live GitHub API:** Verified Desktop CI run `51965677305` (`success`, `c81f700`) + artifact `17918707997` (`2,517,105` bytes) + newer Desktop CI run `51983288729` (`success`, `a7e848f`). Discovered Backend CI run `51983302034` (`a7e848f`) **FAILED** at step 9 (logs `403`). **Zero PRs, zero issues, zero commit comments** → **no human approval found** for `ADR-001` or `GAP-01`.
- **A3 Planning Docs:** Located `C:\Users\LAPTOP WORLD\Downloads\Txt Files\VISTOON_COMPLETE_30_DAY_PLAN_SECURITY_UPGRADED.md` (SHA-256 `349E1377...`, conflicts with `ADR-001` cloud-only & `#D97757` accent). `FRAMORA_PRODUCTION_READINESS_MASTER_PLAN.txt` and original planning source remain missing.
- **A4 `D:\framora-build`:** Does not exist on this host. NSIS CI reproduces shell build without `D:\`, but `tools_eval.rs`, `hyperframes_worker.mjs:25`, 22 test files, and `composer-mode-selector.test.ts:30` contain machine-local paths.
- **A5 External Systems (read-only):** Supabase project `Framora` (`lhqtouhmnzfjrvqpgmwy`, `ap-southeast-1`, Postgres `17.12.0.002`, `free` plan) has `001`–`032` in `public.schema_migrations` (`37` rows incl. duplicate bare numbers; `030`–`032` in Supabase tracker; `033` NOT applied; `113` public tables), `25` security advisor findings (`18` INFO + `7` WARN), `0` health lints. `api.framora.app` and `framora.app` fail DNS (`framora.ai` resolves to `216.150.1.1`). MFA key file (`/run/secrets/mfa_keys.json` / `MFA_KEY_PATH`) is absent from compose/env. R2/S3, Redis, Hetzner, ClamAV, SES, Razorpay are `UNVERIFIABLE` (no credentials/hosts).
- **A6 Manual Gates:** All `NOT DONE` / `UNVERIFIED` (NVDA/JAWS/VoiceOver, licensing/patents, Authenticode, clean Win10/11 VMs, draft `J-01..J-10`).
- **A7 Code Re-Checks:** `db.prepare()` = **`382`** in `server/routes/` (`messages.ts` = `39`) and **`557`** across all `server/`; `origin-guard.ts` has zero `Referer` check (confirmed bypass); `reverse-engineering-mode.test.ts` passed L282 (`worker/step`) and **failed L710 (`202 !== 201`)**; `src/claude-shell/` skip count = **`123`**; `r1-backend-security-e2e.test.ts` has `0` null bytes (`17,613` bytes); `AI_AND_RENDERING_AUDIT.md:66` falsely claims `@remotion/bundler`; `server/routes/projects.ts:95` attaches `requireVerifiedEmail` (enforced only in prod or `ENFORCE_EMAIL_VERIFICATION=true` per `server/lib/auth.ts:127`).

---

## Open Blockers

1. **Human owner approval missing** for `ADR-001` Option 3, `GAP-01` Chromium `RestrictedTokenFallback` (which conflicts directly with Stage B1's strict "AppContainer with no capabilities... never fall back" rule), and Phase 0 reference docs (`FRAMORA_PRODUCTION_READINESS_MASTER_PLAN.txt`, original planning source, `VISTOON_COMPLETE_30_DAY_PLAN_SECURITY_UPGRADED.md` hash diff).
2. **Disposable Windows VM + Rust `1.92.0` + MSVC Build Tools missing** on this personal Windows 11 Home laptop — required to run `cargo test`, `live_escape`, `live_supervisor`, `tools_eval`, and all Stage B/C sandbox checks safely.
3. **`D:\framora-build` pinned artifacts absent** on this host (especially immutable BtbN `lgpl-shared` FFmpeg zip `fb5cfaaa...` + source mirror).
4. **Backend CI failure (`51983302034`)** + `reverse-engineering-mode.test.ts` L710 (`202 !== 201`) + `origin-guard.ts` `Referer` bypass + `382`/`557` `db.prepare()` RLS split-brain + `25` Supabase security advisor findings + missing MFA key custody + `api.framora.app` DNS failure + `free` Supabase plan (no PITR/leaked-pw protection).
5. **All manual/legal gates `NOT DONE`** (NVDA/JAWS/VoiceOver, LGPL/GPL/codec patents, Authenticode, clean Win10/11 VMs, `J-01..J-10`).

---

## Next Step

**STOP at Gate 1 — waiting on disposable VirtualBox Windows 11 trial VM run:**
1. Owner sets up the disposable VirtualBox Win11 VM (`D:\VirtualBoxVMs`, `4 GB` RAM, `2` cores, `80 GB` disk, `NAT` **ON**, no shared folders/clipboard, local account, snapshot **`clean-baseline`**) per [`docs/desktop/VM_GATE1_GUIDE.md`](docs/desktop/VM_GATE1_GUIDE.md).
2. Attach **`D:\framora-build\framora-vm-gate1.iso`** (`13,500,416` bytes, SHA-256 `7213B3B8A5278E3C6A57B3DD397352A8C7FB6D314123557A5293B65BD1AE37F9`, zero compilers or VC++ runtime DLLs needed), copy `D:\*.exe` into `C:\FRAMORA_TEST\bin\` as VM Admin, apply `icacls` read+execute grants for `Users`, `S-1-15-2-1`, and `S-1-15-2-2`, then eject the ISO.
3. Run Gate 1 Steps A–F inside the VM (`framora_tester` non-admin + VM Admin only for `--install`/`--uninstall`), capture plain-text logs, and send back the output so we verify every denial (incl. controlled network ON, helper misuse, non-admin pipe-owner check `ERROR_ACCESS_DENIED` behavior, and the outer Chromium broker file-read gap `GAP-02`).
4. Revert VM to `clean-baseline`. Keep `D:\framora-stage-a-verify` until Gate 1 passes.
