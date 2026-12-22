# FRAMORA — Master Full-Stack Production Audit Report

**Audit Date:** 2026-12-19  
**Repository Workspace:** `c:\Users\LAPTOP WORLD\Downloads\FRAMORA\framora`  
**Audit Scope:** Full-stack discovery, architecture/governance traceability, automated unit/integration suite execution, live headless Chromium UI/responsive audit across 7 viewports, PostgreSQL 16 RLS & OWASP ASVS Level 2 security verification, concurrency/FFmpeg/QA benchmarking, safe defect remediation, and post-fix re-verification.

---

## 1. Executive Decision & Independent Readiness Scores

| Assessment Dimension | Score / Status | Notes |
|---|---|---|
| **Frontend Production Readiness** | **72 / 100** | Zero client TS errors post-fix (`tsc -p tsconfig.json`), clean Vite build (`6.13s`), `0px` overflow across all 7 viewports (`320×568`–`1920×1080`), Edit Mode GenUI crash & Reverse Mode transition bug resolved. Penalized by `check-design.js` excluding `111` active files in `src/claude-shell/`, unpersisted inputs in `SettingsModal.tsx`, console `400` from hybrid Supabase signin, `>500 kB` bundles, and 10+ stale/failing UI regression suites. |
| **Backend Production Readiness** | **64 / 100** | Zero TS errors inside `server/` post-fix, strong `401`/`403`/`404` route isolation on tested endpoints, real PG16 29-migration schema + FFmpeg/Strict QA pass cleanly, Edit Mode `e1–e7,e9,e11` + `edit-mode-full-pipeline` + `create-mode-full-pipeline` + `test:security` pass post-fix. Penalized by PG16 RLS split-brain (`370` `db.prepare()` calls across 13 route files), unprovisioned cloud/infra dependencies, incomplete RE worker step in E2E (`rjob status: 'failed'`), and outdated architecture/API docs (`2026-11-24`). |
| **Weighted Engineering Score** (`0.40 × FE + 0.60 × BE`) | **67.2 / 100** | Below the `70.0` staging threshold and below the `85.0` production release bar. |
| **Release Gate Override** | **Capped <= 69 / 100** | Mandatory cap triggered by active hard release blockers (`server/index.ts:153`, `server/worker.ts:31`, `CLOUD_RENDER_WORKER_CONFIGURED=false`, `BILLING_COMMERCIAL_CONFIGURED=false`, PG16 `db.prepare()` RLS split-brain). |
| **Release Recommendation** | **NO-GO (Production)** | **Not ready for public production release.** Eligible for gated local dev / controlled QA staging once open blockers are remediated. |

Full weighted breakdowns and exit criteria are documented in [PRODUCTION_READINESS_SCORECARD.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/PRODUCTION_READINESS_SCORECARD.md).

---

## 2. Hard Production Blockers (Release Gate Overrides)

1. **Intentional Production Startup Locks (`server/index.ts:153`, `server/worker.ts:31`):** Both the HTTP API server and the standalone background worker explicitly throw and refuse to boot when `NODE_ENV=production`.
2. **Cloud Render & External Infrastructure Unprovisioned (`server/lib/render-capability.ts:2`):** `CLOUD_RENDER_WORKER_CONFIGURED = false` (`assertCloudRenderEnabled()` throws `503:CLOUD_RENDER_UNAVAILABLE`); `docker`, `clamscan`, external Redis/BullMQ, S3/R2 storage, and live OpenAI/ElevenLabs/Resend credentials are not configured in this environment. Without `PLANNER_ALLOW_DETERMINISTIC=true`, planning fails closed (`unconfigured-production`).
3. **Commercial Billing Unapproved (`server/lib/credits.ts:5`):** `BILLING_COMMERCIAL_CONFIGURED = false`; `getRequiredRenderCredits()` throws `'Commercial pricing schedule is not approved for production renders'` when `NODE_ENV=production`, and Razorpay integration is sandbox-only (`017_razorpay_orders_sandbox.sql`).
4. **PostgreSQL 16 Least-Privilege RLS Split-Brain (`SEC-PG-01`):** `370` direct `db.prepare()` queries remain across `13` route modules (`auth.ts: 93`, `styles.ts: 51`, `projects.ts: 43`, `dna.ts: 32`, `messages.ts: 27`, `admin-styles.ts: 27`, `references.ts: 22`, `admin-skills.ts: 21`, `conversations.ts: 21`, `chat.ts: 19`, `plans.ts: 7`, `public-styles.ts: 4`, `search.ts: 3`) plus `server/lib/auth.ts`. Empirical testing against real Embedded PostgreSQL 16.16 confirmed `framora_api` sees `0` rows and fails `INSERT` (`new row violates row-level security policy for table "projects"`) whenever `app.tenant_id` is not pinned via `withTransaction()`. Meanwhile, `users` remains readable (`2` rows) by `framora_api` without tenant context.

---

## 3. Defects Fixed & Verified During Audit (Phase 9 -> Phase 10)

| ID | Severity | Component / File(s) | Root Cause & Remediation | Post-Fix Verification |
|---|---|---|---|---|
| **DEF-01** | **P1 Critical** | `src/claude-shell/generative-ui/GenerativeArtifactFrame.tsx`, `EditStyleRecipeArtifact.tsx`, `FootageAnalysisArtifact.tsx`, `MediaIntakeArtifact.tsx`, `MediaSearchArtifact.tsx`, `ProjectPickerArtifact.tsx`, `EditStoryboardArtifact.tsx`, `LiveStyleChatTracker.tsx` | Five Edit Mode GenUI artifact components passed raw JSX instead of a render-prop function to `GenerativeArtifactFrame`, causing `TypeError: h is not a function` that wiped `#root` (`0` bytes) and persisted a lockout crash across reloads. Fixed callers (`{() => (...)}`), guarded `typeof children === 'function'` in `GenerativeArtifactFrame`, fixed props/TS mismatches (`lockedNodeIds`, `note: ... || null`, removed nonexistent `setSaveModalOpen`). | `tsc -p tsconfig.json` -> **`0` errors**. Playwright Edit flow: `postStatus: 201`, `rootHtmlLenAfterEdit: 133797` (was `0`), `crashedPageErrors: []`, `pageErrors: []`. |
| **DEF-02** | **P1 High** | `server/lib/pg-client.ts` (`lines 105, 130`) | `PostgresClientBridge` kept its Node Worker thread alive with an active ref, causing standalone scripts (8 Edit Mode test files) to hang indefinitely at exit after printing `X passed, 0 failed`. Added `this.worker.unref()` and typed error cast. | All `8` formerly hanging Edit Mode suites (`e1, e2, e4, e5, e6, e7, e9, e11`) + `e3` exit cleanly (`exit=0`) in `7.7s–10.3s` each; `pg-client-worker.test.ts` passes (`3/3`). |
| **DEF-03** | **P1 High** | `src/claude-shell/ClaudeCodeShell.tsx` (`serverConvModeRef`), triggered from Edit/Reverse flows | `conversations.ts:67` initializes conversations to `'create'`, and `handleSendMessage` skipped mode sync when `convId` already existed, triggering `403 MODE_ISOLATION_VIOLATION` on Edit/Reverse first send. Added `serverConvModeRef` tracking and automatic mode sync prior to `sendMessage`. | Playwright Reverse flow (`reFlow`): `postStatus: 201` (rendered `generative-artifact-notice`, `0` console/page crash); `unified-three-mode-chat` & `reverse-engineering-mode` progressed past `403` / `PATCH /mode` timeout. |
| **DEF-04** | **P1 High** | `server/lib/edit-mode/intelligence-engine.ts` (`line 488+`) | Thumbnail generation spawned bare `'ffmpeg'` inheriting full `process.env` secrets and lacked `!params.asset.storage_key` validation. Switched to `FFMPEG` binary resolver + `buildChildProcessEnv(process.env)` + `storage_key` guard. | Verified `edit-mode-e3.test.ts` passes (`7/7`, previously `6/7`), `test:security` passes (`EXIT=0`), `server/` TS errors = `0`. |
| **DEF-05** | **P2 Medium** | `server/lib/generative-ui.ts` (`lines 5251, 5417`), `server/lib/edit-mode/reference-styles.ts` (`line 537`), `server/lib/edit-mode/orchestrator.ts` (`lines 584, 723`) | Nullability TS errors on `latestStoryboardRev?.revision_number`; missing tenant filter `AND user_id = ?` in `applyStyleRecipeToProjectTx`; two unreachable duplicate `else if` TS2367 branches in `orchestrator.ts`. Applied all three fixes. | `server/` directory TS errors dropped to **`0`** (`TSC_SERVER_DIR_ERRORS=0`); `edit-mode-e3` fixed (`7/7`). |
| **DEF-06** | **P2 Medium** | `src/components/landing/LandingHeader.tsx`, `scripts/boot.sh` (`lines 93-102`) | Hamburger button clipped offscreen at `320×568` (`left: 294, right: 330`). Tightened mobile header padding/gap (`px-3 sm:px-5`, `gap-2 sm:gap-4`, `h-10 w-10`). `scripts/boot.sh` checked deprecated SQLite `data/vistoon.db` / `better-sqlite3`; updated check to PostgreSQL readiness log. | Playwright `320×568` Landing & Workspace both report `htmlOverflow: 0`, `bodyOverflow: 0`, `offscreenCount: 0`. |

---

## 4. Remaining Open Issues & Technical Debt (Honest Residual Risk Register)

1. **Reverse Engineering Background Job Failure (`rjob status: 'failed'`):** After `DEF-03` unblocked conversation mode sync, `reverse-engineering-mode.test.ts` (`27.7s`) and `unified-three-mode-chat.test.ts` (`11.3s`) both reached `/api/reverse-engineering/worker/step` and failed with `AssertionError: 'failed' !== 'completed'` on `rjob` (`style_showcase` preview/analysis step in isolated test environment). Requires dedicated triage of `renderStyleSamplePreview` / `reverse_analyze` failure path under local Windows isolated execution.
2. **Stale/Failing Baseline Test Suites (`12` Remaining Failures Outside Targeted Fix Set):**
   - `5` security/E2E suites fail in test setup by issuing direct `INSERT INTO animation_styles ... VALUES (..., 'published', ...)` against `015` `trg_fn_protect_style_status` (`audit-remediation.test.ts`, `mvp-launch-blockers.test.ts`, `r1-backend-security-e2e.test.ts`, `r1-db-contract-pg16.test.ts`, `ui04-complete-e2e.test.ts`).
   - `edit-mode-e8.test.ts` (`5/7` fail: stale `classifyEditPrompt(..., boolean)` signature & missing `em_media_assets` mock) and `edit-mode-e10.test.ts` (`6/8` fail: stale `!choppy_cuts` expectation & missing `content_hash` mock).
   - `8+` UI regression suites (`chat-workspace-e2e`, `composer-mode-plan-layout`, `composer-mode-selector`, `prompt-box-unlock-modes`, `ui01-routing-navigation`, `ui02-design-governance`, `ui03-accessibility-tokens`, `unified-workspace-e2e`, plus slow/hanging `edit-mode-e1-selector`, `generative-ui-e2e`) assert pre-redesign UI selectors/text; `popover-opacity.test.ts` expects an external dev server on `127.0.0.1:3000`; `step4d-supabase-hardening.test.ts` requires external Supabase DNS; `step4-admin-style-review.test.ts` (`52/55`) has stricter `409`/`503` wording mismatch; `mfa-crypto.test.ts` requires `VISTOON_TEST_ISOLATED=1`.
3. **CSRF Origin-Guard Gap (`server/lib/origin-guard.ts:14`):** Forged `Origin` returns `403`, but requests sending a forged cross-site `Referer` without `Origin` or `Sec-Fetch-Site` pass the guard (`forgedRefererDelete: 404`).
4. **Missing HTTP CSP Header & Unverified Project Creation:** HTTP responses return `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `X-Request-Id`, but `Content-Security-Policy` is `null`. Additionally, `POST /api/projects` returned `201` for a signed-in user before email verification (`email_verified = false`), while mode execution endpoints enforce `requireVerifiedEmail`.
5. **Non-Persisted `SettingsModal` Inputs & Missing Label Bindings:** Profile Name (`SettingsModal.tsx:138`), Brand Kit color/aspect (`225-247`), and checkbox (`316`) hold local state without API persistence and lack `<label for>` bindings.
6. **Hybrid Supabase Signin Console Error (`Auth.tsx:276`):** Local email/password signins trigger a `400` network error against `supabase.co/auth/v1/token` before falling back to `/api/auth/signin` whenever `VITE_SUPABASE_URL` is configured.
7. **Design Check Coverage Exclusion & Docs Drift:** `scripts/check-design.js` excludes `111` files under `src/claude-shell/` despite `/legacy-ui` being the primary mounted studio shell; `docs/{api,database,ai,video,billing}` (`2026-11-24`) remain misaligned with PG16 + Razorpay sandbox + Createmode M12 architecture.
8. **Touch Target Sizes & Large Bundle Chunks:** Workspace mobile header icon buttons (`28×28px` on `topbar-brand-home` & `topbar-sidebar-toggle`) and 15 Landing mobile links/pills fall below `40×40px`; `ClaudeCodeShell` (`1,158,281 B` raw / `278.18 kB` gzip) and `index` (`601,514 B` raw / `227.86 kB` gzip) trigger Vite >500 kB warnings.

---

## 5. Linked Audit Deliverables

- [FRONTEND_TEST_REPORT.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/FRONTEND_TEST_REPORT.md)
- [BACKEND_TEST_REPORT.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/BACKEND_TEST_REPORT.md)
- [SECURITY_AUDIT_REPORT.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/SECURITY_AUDIT_REPORT.md)
- [FEATURE_COVERAGE_MATRIX.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/FEATURE_COVERAGE_MATRIX.md)
- [PRODUCTION_READINESS_SCORECARD.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/PRODUCTION_READINESS_SCORECARD.md)
- [TEST_EXECUTION_LOG.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/TEST_EXECUTION_LOG.md)
