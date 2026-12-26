# FRAMORA — Master Progress Ledger (`MASTER_PROGRESS.md`)

**Active Branch:** `docs/stage-a-phase0-verification` (branched from `main` @ `a7e848fb696d914011f122d7fe32b3395283d980`; NOT pushed, NOT merged)  
**Last Updated:** 2026-12-27  
**Current Stage:** **Stage A Complete — STOPPED Awaiting Owner Approval** (Stage B and Stage C NOT started)

---

## Stage Status

| Stage | Status | Result | Summary |
|---|---|---|---|
| **START** | `DONE` | OK | Recorded branch, commit, clean tree, Win11 Home host specs, tool versions, drives, and read governing docs (`ADR-001`, `STATUS.md`, `IMPLEMENTATION_PLAN.md`, `SANDBOX_WINDOWS_GAPS.md`, `FEATURE_COMPLETION_MATRIX.md`, `PRODUCTION_READINESS_SCORECARD.md`, `PRODUCTION_AUDIT_REPORT.md`, `W2_SUPABASE_ADVISOR_PROPOSAL.md`, and related `docs/audit/*`). |
| **Stage A: Verification (A1–A7)** | `DONE` (STOPPED for approval) | **`NOT PASSED`** | Zero source code changes. Full clean-checkout JS/TS/desktop-Node/security runs executed on `D:\framora-stage-a-verify`. Live read-only GitHub API & Supabase MCP checks executed. Written to [`PHASE0_VERIFICATION.md`](PHASE0_VERIFICATION.md). Several items remain `FAILED` or `UNVERIFIABLE` (listed below). |
| **Stage B: Phase 1 Windows Desktop Security** | `NOT_STARTED` | — | Blocked pending owner approval of Stage A findings, disposable Windows VM + Rust toolchain, and resolution of `ADR-001` / `GAP-01` Chromium conflict (`RestrictedTokenFallback` vs strict AppContainer-no-capabilities). |
| **Stage C: Phase 2 Desktop Rendering Runtime** | `NOT_STARTED` | — | Blocked pending Gate B `PASSED`. |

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

**STOP and wait for owner decisions & approval** (see report §5). Resume Stage B only after:
1. Owner explicitly confirms `ADR-001` and resolves the `B1` vs `GAP-01` (Chromium `RestrictedTokenFallback`) policy.
2. Disposable Windows 10/11 VM with Rust `1.92.0` + MSVC + Win11 SDK (or CI runner) is available for `cargo test` and `live_escape`.
3. Owner approves proceeding to Stage B.
