# FRAMORA — Backend Verification, Pipeline & Performance Report

**Audit Date:** 2026-12-19  
**Runtime Stack:** Node `v24.22.1`, Python `3.14.9` (`PIL 13.0.0`, `numpy 2.5.5`, `scipy 1.18.1`), `ffmpeg` / `ffprobe` `9.0.2-full_build`, PostgreSQL `16.16` (embedded audit) + in-process `PGlite` (test runner).

---

## 1. Automated Backend Suite Results (Baseline vs Post-Fix)

### Full `73`-Suite `.test.ts` Baseline Overview
- **`40` suites passed cleanly (`exit=0`)** including Create Mode Phases 1–10 (`create-mode-phase1` through `phase10`), `create-mode-pg16-rls`, `edit-mode-pg16-rls`, `re-mode-pg16-rls`, `database-transaction-rls`, `launch-backup-restore-drill`, `launch-e2e-reliability`, `mfa-auth-integration`, `razorpay-sandbox`, `security-auth-tokens`, `security-csrf-request-id`, `security-media-probe-sandbox`, `security-tenant-isolation`, `step2/3/4b/4c/5/6`, and `task14-hardening`.
- **`8` Edit Mode suites hung on exit (`exit=124 HUNG_ON_EXIT`)** despite printing `54/54` sub-cases passing, caused by non-unrefed `PostgresClientBridge` worker thread (`DEF-02`).
- **`25` suites failed in baseline** across 4 categories: `5` `015`-trigger fixture violations, `3` Edit Mode test/mock/regression issues (`e3`, `e8`, `e10`), `10` UI/layout drift & timeout specs, and `7` infra/external/message mismatches (`mfa-crypto` missing `VISTOON_TEST_ISOLATED`, `step4d` external Supabase DNS, `step4-admin-style-review` `409`/`503` message checks, `reverse-engineering-mode` `403`, `unified-three-mode-chat` timeout, `popover-opacity`, `supabase-auth`).

### Post-Fix Targeted Re-Verification (`NODE_ENV=test`, `VISTOON_TEST_ISOLATED=1`, `PLANNER_ALLOW_DETERMINISTIC=true`)

| Suite / Command | Post-Fix Result | Timing | Notes |
|---|---|---:|---|
| `tsc --noEmit -p tsconfig.server.json` (`server/` filter) | **`0` errors in `server/`** | 24s (combined) | Fixed `pg-client.ts`, `intelligence-engine.ts`, `generative-ui.ts` (x2), and `orchestrator.ts` (x2). |
| `node --import tsx tests/security-slice.mjs` | **`EXIT=0` PASS** | <10s | Subprocess scrubbing, origin protection, ownership, cloud-render fail-closed, ZIP/media validation. |
| `python tests/contain_admin_test.py` | **`EXIT=0` PASS** | <5s | Isolated containment, rollback, session revocation. |
| `node --import tsx --test tests/pg-client-worker.test.ts` | **`EXIT=0` (`3/3 pass`)** | 6.87s | `worker.unref()` verified safely without breaking worker bridge startup/isolation contracts. |
| `tests/edit-mode-e1.test.ts` | **`EXIT=0` (`8/8 pass`)** | 7.94s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-e2.test.ts` | **`EXIT=0` (`7/7 pass`)** | 9.04s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-e3.test.ts` | **`EXIT=0` (`7/7 pass`)** | 7.92s | **REPAIRED** (was `6/7` fail in baseline; fixed `DEF-04` + `DEF-05`). |
| `tests/edit-mode-e4.test.ts` | **`EXIT=0` (`6/6 pass`)** | 8.88s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-e5.test.ts` | **`EXIT=0` (`6/6 pass`)** | 7.79s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-e6.test.ts` | **`EXIT=0` (`9/9 pass`)** | 7.72s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-e7.test.ts` | **`EXIT=0` (`4/4 pass`)** | 7.75s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-e9.test.ts` | **`EXIT=0` (`8/8 pass`)** | 8.92s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-e11.test.ts` | **`EXIT=0` (`6/6 pass`)** | 10.29s | **Unblocked from `HUNG_ON_EXIT`.** |
| `tests/edit-mode-full-pipeline.test.ts` | **`EXIT=0` (`1/1 pass`)** | 43.47s | Full E2E Edit Mode pipeline verified cleanly after fixes. |
| `tests/create-mode-full-pipeline.test.ts` | **`EXIT=0` (`1/1 pass`)** | 30.46s | Full E2E Create Mode pipeline verified cleanly. |
| `tests/edit-mode-e8.test.ts` | **`EXIT=1` (`5/7 pass`)** | 10.02s | Stale test arg `classifyEditPrompt(..., boolean)` + missing `em_media_assets` mock in fixture. |
| `tests/edit-mode-e10.test.ts` | **`EXIT=1` (`6/8 pass`)** | 8.71s | Asserts `choppy_cuts` pacing issue + mock omits `content_hash` on `em_edit_storyboard_revisions`. |
| `tests/reverse-engineering-mode.test.ts` | **`EXIT=1` FAIL** | 27.68s | Progressed past `DEF-03` `403`, then failed (`actual: 'failed', expected: 'completed'`) on RE worker step. |
| `tests/unified-three-mode-chat.test.ts` | **`EXIT=1` FAIL** | 11.33s | Progressed past `DEF-03` `PATCH /mode` timeout, then failed at line `245` (`/api/reverse-engineering/worker/step` -> `rjob status: 'failed'`). |

---

## 2. Database & Migration Verification

- **Sequential Migrations:** All `29` SQL migrations (`001_initial_schema.sql` through `029_create_mode_visual_assets_m6.sql`) applied cleanly on both `PGlite` and `EmbeddedPostgres 16.16`.
- **Transaction-Pinned RLS Suites:** `create-mode-pg16-rls.test.ts`, `edit-mode-pg16-rls.test.ts`, `re-mode-pg16-rls.test.ts`, and `database-transaction-rls.test.ts` all passed baseline.
- **Architectural Debt (`SEC-PG-01`):** `370` `db.prepare()` calls across `13` route files remain un-migrated to `withTransaction()` (proven in [SECURITY_AUDIT_REPORT.md](file:///c:/Users/LAPTOP%20WORLD/Downloads/FRAMORA/framora/docs/testing/SECURITY_AUDIT_REPORT.md) to fail under `framora_api` without `app.tenant_id`).
- **Immutability Trigger Fixture Failures (`5` tests):** `audit-remediation`, `mvp-launch-blockers`, `r1-backend-security-e2e`, `r1-db-contract-pg16`, and `ui04-complete-e2e` failed during setup by attempting raw `INSERT ... 'published'` into `animation_styles`, which is correctly blocked by `015` `trg_fn_protect_style_status()`.

---

## 3. Concurrency Benchmarks, Media Processing & Fail-Closed Production Gates

Measured in isolated `PGlite` mode on host (`win32 10.0.26100`, 2-core AMD Athlon Silver 3050U, 9.88 GB RAM):

| Benchmark / Check | Config / Input | Errors | Throughput / Metric | p50 | p95 | Max |
|---|---|---:|---:|---:|---:|---:|
| `GET /api/health` | `c=20, n=60` | `0` | **229.8 RPS** | 74.47 ms | 113.93 ms | 115.83 ms |
| `GET /api/projects` | `c=10, n=40` | `0` | **122.7 RPS** | 81.61 ms | 84.75 ms | 85.18 ms |
| `GET /api/create/workspace/search` | `c=10, n=40` | `0` | **38.3 RPS** | 202.41 ms | 465.27 ms | 465.85 ms |
| `POST /api/projects` | `c=5, n=15` | `0` | **96.1 RPS** | 50.85 ms | 54.81 ms | 54.81 ms |

- **FFmpeg Render Probe:** Real `ffmpeg 9.0.2` 3-second `720×1280` H.264/AAC synthetic encode succeeded (`exit 0`, **`355 ms`**, **`55,451 bytes`**).
- **Chunked Upload + Validation Roundtrip:** `upload-intent` (`201`) -> `PUT` (`200`) -> `confirm` (`201`) completed in **`153.5 ms`**.
- **Strict Media QA Gate:** `runStrictMediaQa` executed cleanly against the generated MP4 in **`405.2 ms`** (`strictQaPassed: true`, `strictQaFailures: []`).
- **Process Memory Delta:** RSS moved from **`460.1 MB` to `473.0 MB`** (`+12.9 MB`) across HTTP benchmarks + FFmpeg + upload + Strict QA.
- **Fail-Closed Verification:**
  - `initDefaultProvider()` without API keys or `PLANNER_ALLOW_DETERMINISTIC=true` returns `unconfigured-production`.
  - `CLOUD_RENDER_WORKER_CONFIGURED = false` (`assertCloudRenderEnabled()` throws `503:CLOUD_RENDER_UNAVAILABLE`).
  - `BILLING_COMMERCIAL_CONFIGURED = false` (`getRequiredRenderCredits()` throws `'Commercial pricing schedule is not approved for production renders'` in `production`).
  - `server/index.ts:153` & `server/worker.ts:31` refuse boot when `NODE_ENV=production`.
