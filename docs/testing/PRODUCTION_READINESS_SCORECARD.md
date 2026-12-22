# FRAMORA — Production Readiness Scorecard

**Date:** 2026-12-19  
**Release Decision:** **NO-GO (Production)** | Eligible for **Local Dev / Controlled Staging Only**  
**Overall Weighted Engineering Score:** **67.2 / 100**  
**Mandatory Blocker Override Cap:** **<= 69 / 100** (Active Critical/High Blockers Present)

---

## 1. Frontend Production Readiness Score — `72 / 100`

| Category | Max Weight | Earned | Verified Evidence & Deductions |
|---|---:|---:|---|
| UI Routes, Live Chat Flows & Bundle Build | 20 | **15** | **Pass:** `vite build` (`6.13s`, `2395` modules), all 7 public routes + SPA auth redirects + `404` render cleanly; post-fix Create (`201`), Edit (`201`, `#root 133,797 B`, `0` page errors), Reverse (`201`, `generative-artifact-notice`) operate in Chromium. **Deduct (-5):** `ClaudeCodeShell` (`1.16 MB` raw / `278 kB` gzip) and `index` (`601 kB` raw / `228 kB` gzip) >500 kB chunks; `SettingsModal` static non-persisted profile/brand controls; `Auth.tsx` logs console `400` against Supabase on local signins; `library-view` testid check returned `false`. |
| TypeScript & Static Client Integrity | 15 | **13** | **Pass:** `tsc --noEmit -p tsconfig.json` -> **`0` errors** (`EXIT=0`, fixed from `8`). **Deduct (-2):** Cross-compiling `src/lib/api.ts` & `registry.ts` under `tsconfig.server.json` still emits `--jsx` (`TS6142`) and DOM global notices (`TS2304`/`TS2812`). |
| Design Governance Compliance | 15 | **9** | **Pass:** `node scripts/check-design.js` passes `0` violations across `35` active non-shell files (`EXIT=0`). **Deduct (-6):** Checker explicitly skips all `111` files under mounted `src/claude-shell/`, leaving the core studio UI unaudited by automated token rules. |
| Responsive Layout (7 Viewports `320px–1920px`) | 15 | **14** | **Pass:** Post-fix Playwright across `320×568`, `375×812`, `430×932`, `768×1024`, `1366×768`, `1440×900`, `1920×1080` shows `0px` `htmlOverflow`/`bodyOverflow` and `0` offscreen elements on both Landing (`DEF-06` fixed!) and Workspace. `AnimationStyleModal` renders centered on desktop (`960×680`) and bottom sheet on mobile (`375×730.8`). **Deduct (-1):** Mobile header uses tight compact controls requiring CSS transition settle (`300ms`). |
| Accessibility & Mobile Usability | 15 | **10** | **Pass:** `unlabeledCount: 0`, `brokenImages: 0`, `h1Count: 1`, `mainCount: 1`, `headerCount: 1`; Escape closes dialogs cleanly. **Deduct (-5):** `2` workspace header buttons (`topbar-brand-home`, `topbar-sidebar-toggle`, `28×28px`) and `15` landing links/buttons `<40×40px` on small viewports; `SettingsModal` lacks `htmlFor`/`id` bindings on profile/brand inputs. |
| Frontend Regression Suite Health | 20 | **11** | **Pass:** Post-fix `landing-page.test.ts` (`2/2`), `empty-state-greeting-e2e.test.ts` (`1/1`), baseline `generative-ui-unit.test.ts` (`17/17`), `step5-composer-*` pass cleanly. **Deduct (-9):** 10+ UI suites (`chat-workspace-e2e`, `composer-mode-*`, `prompt-box-unlock-modes`, `ui01..ui03`, `unified-workspace-e2e`, `edit-mode-e1-selector`, `generative-ui-e2e`, `popover-opacity`) fail/timeout on drifted assertions or require external server; unupdated after prior shell redesigns. |
| **TOTAL FRONTEND SCORE** | **100** | **72** | |

---

## 2. Backend Production Readiness Score — `64 / 100`

| Category | Max Weight | Earned | Verified Evidence & Deductions |
|---|---:|---:|---|
| Core API Logic, Pipelines & Type Safety | 20 | **15** | **Pass:** `TSC_SERVER_DIR_ERRORS=0`; `edit-mode-e1..e7,e9,e11` exit `0` without hanging (`e3` repaired `7/7`), `edit-mode-full-pipeline.test.ts`, `create-mode-full-pipeline.test.ts`, `pg-client-worker.test.ts` (`3/3`), and `contain_admin_test.py` all pass post-fix. **Deduct (-5):** `reverse-engineering-mode.test.ts` & `unified-three-mode-chat.test.ts` still fail at `/api/reverse-engineering/worker/step` (`rjob status: 'failed'`); `edit-mode-e8` (`5/7`) and `edit-mode-e10` (`6/8`) have assertion/mock drift. |
| PostgreSQL 16 Migrations & Tenant RLS Isolation | 20 | **10** | **Pass:** Real PG16 runs all `001`–`029` migrations cleanly; `create-mode-pg16-rls`, `edit-mode-pg16-rls`, `re-mode-pg16-rls`, `database-transaction-rls`, `launch-backup-restore-drill` pass baseline. **Deduct (-10):** `370` `db.prepare()` calls across `13` route files execute outside transaction-pinned `app.tenant_id` (proven on PG16 to return `0` rows or fail RLS insert under `framora_api`); `users` table readable (`2` rows) by `framora_api` without tenant context; `5` tests violate `015` trigger; `step4d` DNS fails without cloud Supabase DB. |
| Authentication, OWASP ASVS L2 & Media Validation | 20 | **15** | **Pass:** 11/11 anonymous probes -> `401`; 6/6 IDOR/BOLA -> `404`; admin without MFA -> `403`; SQLi -> `200`, `0` leaked; spoofed MP4 -> `400`; path traversal contained; `inspectZip` rejects zip slip; `test:security` passes (`EXIT=0`); FFmpeg env scrubbed (`DEF-04`). **Deduct (-5):** `origin-guard.ts` fails to reject cross-site `Referer` when `Origin`/`Sec-Fetch-Site` absent (`404` vs `403`); `Content-Security-Policy` missing (`null`); `POST /api/projects` returns `201` for unverified accounts. |
| Media Engine, QA Gates & Production Fail-Closed Readiness | 20 | **11** | **Pass:** Real FFmpeg H.264/AAC (`355ms`, `55,451 B`), chunked upload (`153.5ms`), `runStrictMediaQa` (`405.2ms`), AI fails closed without keys (`unconfigured-production`), production HTTP/worker startup guards, cloud render `503`, billing hold active. **Deduct (-9):** Cannot run in production (`server/index.ts:153` & `server/worker.ts:31` throw intentionally, `CLOUD_RENDER_WORKER_CONFIGURED=false`, `BILLING_COMMERCIAL_CONFIGURED=false`, Docker/ClamAV/Redis/S3 unprovisioned). |
| Performance, Concurrency & Ops Hygiene | 10 | **8** | **Pass:** 0 HTTP errors under concurrency (`health: 229.8 RPS p95 113.93ms`; `projects: 122.7 RPS p95 84.75ms`; `createProjects: 96.1 RPS p95 54.81ms`; `search: 38.3 RPS p95 465.27ms`), bounded RSS (`+12.9 MB`), stale SQLite check fixed in `scripts/boot.sh`. **Deduct (-2):** Measured on in-process PGlite instead of multi-container PG16 + Redis cluster; search p95 approaches `465ms` at c=10. |
| Documentation & Governance Alignment | 10 | **5** | **Pass:** `CLAUDE.md`, `PRD.md`, `FEATURES.md`, `DEVELOPMENT_PROGRESS.md`, and `docs/testing/TEST_PLAN.md` maintain strong history & controls. **Deduct (-5):** `docs/{api,database,ai,video,billing}` (`2026-11-24`) contradict active PG16 + Razorpay + Create/Edit/RE runtime reality. |
| **TOTAL BACKEND SCORE** | **100** | **64** | |

---

## 3. Score Aggregation & Release Blocker Override

- **Weighted Overall Score:** `(0.40 × 72) + (0.60 × 64) = 28.8 + 38.4 =` **`67.2 / 100`**
- **Release Gate Policy:** Any Critical/High blocker preventing safe multi-tenant production boot, least-privilege DB execution, malware/sandbox containment, or commercial billing caps final readiness at **`<= 69 / 100`** -> **`67.2 / 100` (`NO-GO`)**.

---

## 4. Mandatory Exit Criteria (NO-GO -> CONDITIONAL GO / GO)

1. **Eliminate DB RLS Split-Brain:** Migrate the remaining `370` `db.prepare()` call sites across `13` route files + `server/lib/auth.ts` to `withTransaction()`, apply tenant/self policy hardening to `users`, and run production services strictly as least-privilege roles (`framora_api`, `framora_worker`, `framora_runner`).
2. **Provision Isolated Production Infrastructure:** Provision external PostgreSQL 16 (with `step4d` passing), Redis/BullMQ, S3/R2 storage, Docker + `framora_runner` + ClamAV (`clamscan`), OpenAI + ElevenLabs + Resend production secrets, and verified `CLOUD_RENDER_WORKER_CONFIGURED=true`.
3. **Approve Commercial Billing & Resolve Production Startup Locks:** Complete legal/commercial pricing review (`BILLING_COMMERCIAL_CONFIGURED=true`, live Razorpay webhooks & reconciliation) before lifting `server/index.ts:153` & `server/worker.ts:31` locks.
4. **Fix Open Runtime/Security Bugs:** Triage and pass `reverse-engineering/worker/step` (`rjob`), tighten `origin-guard.ts` `Referer` + `Content-Security-Policy` headers, enforce email-verification policy consistently on `POST /api/projects`, and resolve `SettingsModal` persistence & `Auth.tsx` console `400`.
5. **Restore Green CI & Design Governance:** Expand `scripts/check-design.js` to cover mounted `src/claude-shell/`, remediate/update all failing UI & `015`-trigger test fixtures so the full `npm test` matrix passes `100%` without skipped/hung suites, and update `2026-11-24` legacy specs.
