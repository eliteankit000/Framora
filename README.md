# FRAMORA

**Official product name:** FRAMORA. **Tagline:** Where Ideas Become Motion. VISTOON is the former product name; internal paths and identifiers are retained for compatibility. See [brand naming decision](docs/BRAND_NAMING_DECISION.md) and [coding-agent instructions](AGENTS.md).

**Specifications:** [FRAMORA security-upgraded 30-day plan](docs/reference/FRAMORA_COMPLETE_30_DAY_PLAN_SECURITY_UPGRADED.md) is present. The required `docs/reference/FRAMORA_PRODUCTION_READINESS_MASTER_PLAN.txt` has not been supplied; do not assume its requirements. Current progress is in [the development ledger](docs/DEVELOPMENT_PROGRESS.md). Prior work is preserved; do not restart the schedule.

> **SECURITY HOLD:** Production startup and the legacy demo seeder are blocked. Do not expose the development server. The older operational and security claims below may be outdated; see [security guidance](docs/SECURITY.md) and the [remediation report](docs/audit/SECURITY_REMEDIATION_REPORT.md) for current status.

Script-to-video and AI conversational production studio — full-stack PostgreSQL 16 + BullMQ/outbox + Chat Generative UI application.
Everything the product claims is measured: word counts come from code, reference attributes
from pixel statistics, and render QA from the actual MP4 on disk via FFmpeg/FFprobe.

### Development and preview safety

The existing workspace directory retains the internal name `vistoon`. The frontend-only Vite preview on port 4173 does not provide an authentication backend or live product functionality. Build and test results must be reported for the specific run; historical results are not current verification.

Do not use `scripts/boot.sh` on a shared host: it may terminate unrelated port owners. The old public demo authentication and reseed endpoints are retired, and the legacy seeder is blocked. Do not attempt automatic database recovery or reseeding. Inspect processes and security restrictions before restarting services; do not expose a development server publicly. See [security guidance](docs/SECURITY.md).

## Authentication and demo status

Public demo authentication and reseeding are retired. The formerly seeded administrator is suspended; secure recovery and production MFA are not yet implemented. Do not use historical credentials. See the current security reports for evidence and restrictions.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Client | Vite + React 19 + TypeScript + Tailwind | Fast dev loop (`#FAF9F6` / `#6244C5` on landing & auth; matte `#080808` / `#D97757` workspace shell per `CONF-001` in `DESIGN.md`) |
| API | Express + Zod + PostgreSQL 16 (`pg` / `@electric-sql/pglite` dev) | Real persistence (`001`–`029` SQL migrations), `FORCE ROW LEVEL SECURITY`, strict `.strict()` schemas |
| Auth | scrypt + HttpOnly session cookies + RFC 6238 TOTP MFA | Supabase auth identity bridge + encrypted MFA secrets + `requireVerifiedEmail` |
| Storage | Private StorageProvider (`local` / S3-compatible) + signed URLs | Contained paths (`resolveContainedStoragePath`), magic-byte + malware scan, 500 MB quota |
| Queue & Outbox | BullMQ + Redis + PostgreSQL `render_outbox` & RPCs (`028`) | Transactional outbox enqueue, dead-letter reconciliation releasing credits, lease recovery |
| Video Engine | Create Mode (`render-engine.ts`, `timeline-exports.ts`), Edit Mode, Reverse Engineering V2 | Deterministic FFmpeg/Python composition, 11-node selective DAG cache, `-14 LUFS` master + strict QA |

## What is genuinely real

- **Exact length validator** — deterministic counter (Latin/Devanagari/Hinglish, contractions, hyphenation, emoji excluded). Up to **3 correction rounds**, hard-capped. The API reports `exact: false` with the actual number rather than claiming success.
- **Quality score** — 9 explainable dimensions, weighted /100, target 85, with factual-caution flags. Never presented as a virality prediction.
- **DNA Analyzer** — cumulative analysis of every transcript in a collection; 5 epistemic labels, evidence excerpts with offsets, counterexamples, confidence, plus an always-present `UNVERIFIED_HYPOTHESIS` finding about the sample itself.
- **Reference Studio** — real FFmpeg frame sampling + Pillow pixel statistics: palette (median cut), luma/contrast, saturation, edge density, frame deltas, scene-change cut detection → shot length and cuts/min. Unmeasurable dimensions are marked `needs_review` or `unavailable`, never invented.
- **Render pipeline** — script → deterministic shot plan → word timings → timeline → PNG shot frames → H.264 encode → synthesized bed mixed with sidechain ducking → `loudnorm` to −14 LUFS / −1 dBTP → independent QA (container, resolution, duration, loudness, true peak, blackdetect, size). The seeded demo job and the style preview MP4s are produced by this pipeline at seed time.
- **Shot cache** — SHA-256 fingerprints over text, beat, style version, aspect, engine and renderer; re-renders hit the cache instead of re-rendering unchanged shots.
- **Admin ZIP inspection** — reads the ZIP central directory only. Path traversal, absolute paths, symlinks, device entries, nested archives, compression-ratio bombs and size limits are rejected before anything is stored. **No package code is extracted or executed by the API process.**
- **Style lifecycle** — `draft → needs_review → testing → verified → published` (+ disabled/archived). User visibility and publication require recorded passing QA from an OS/network-isolated runner; this repository has no such runner, so local reference renders remain in review and are not eligible for publication.

## Security controls implemented

- **Database & Tenant Isolation:** PostgreSQL 16 with `FORCE ROW LEVEL SECURITY` (`app.tenant_id`, role pinning via `framora_api` / `framora_worker` / `framora_runner`, `404` on foreign resources) across core, billing, Create Mode (`018`, `019`, `029`), Edit Mode (`020`, `021`), and Reverse Engineering (`023`, `024`).
- **Quotas & Cost Safety:** Per-user 24h AI token cap (`CREATE_MODE_MAX_DAILY_TOKENS`), ElevenLabs 24h TTS character cap (`CREATE_MODE_MAX_DAILY_TTS_CHARS`), 500 MB account storage quota (`CREATE_MODE_MAX_USER_STORAGE_BYTES`), per-user concurrent render limit (`MAX_ACTIVE_RENDERS_PER_USER`), and transactional credit reservation/release + outbox DLQ credit restoration.
- **Upload & Secrets Hygiene:** Magic-byte validation + ClamAV/malware scan (`scanBufferForMalware`), ZIP central-directory bomb rejection, `resolveContainedStoragePath` containment, prompt-injection delimiter isolation, `scrubSecrets()` log redaction, and `buildChildProcessEnv()` stripped worker environments.
- **Release Holds Retained:** `CLOUD_RENDER_WORKER_CONFIGURED = false` (`server/lib/render-capability.ts`) and `BILLING_COMMERCIAL_CONFIGURED = false` (`server/lib/credits.ts`, `COM-01..17` blocked) fail closed in production until isolated cloud render workers, commercial pricing, external pen-test, and incident/backup drills are formally signed off.

## Deliberately *not* claimed

- **No commercial billing or auto-publishing claims:** `BILLING_COMMERCIAL_CONFIGURED = false` keeps production credit charging blocked (`COM-01..17`), and `cm_platform_exports` / `em_platform_exports` produce verified downloadable media assets rather than OAuth direct social posting.
- **External AI / Cloud dependencies:** OpenAI (`OPENAI_API_KEY`), ElevenLabs (`ELEVENLABS_API_KEY`), Redis (`REDIS_URL`), and isolated Docker render sandboxes require live credentials and infrastructure; tests use `CREATE_MODE_ALLOW_DETERMINISTIC` / `PLANNER_ALLOW_DETERMINISTIC` and `assertRendersEnabled` DI where noted.

## Project layout

```
server/
  index.ts            app wiring, security headers, rate limits, static/vite
  db.ts               schema, migrations-by-CREATE, audit + usage helpers
  seed.ts             demo workspace (renders real videos once)
  lib/auth.ts         scrypt, sessions, ownership guard, TOTP
  lib/text.ts         counting convention + quality scoring
  lib/llm.ts          provider-agnostic adapter (+ deterministic local engine)
  lib/dna.ts          DNA detectors, labels, evidence ledger, Markdown export
  lib/refs.ts         reference analysis (FFmpeg sampling + Pillow metrics)
  lib/zip.ts          safe central-directory ZIP inspection + capability classifier
  lib/engine.ts       renderer adapter: plan → timeline → frames → encode → mix → master → QA
  lib/jobs.ts         durable queue, worker loop, state machine, restart recovery
  engine/py/          render_shots.py (Pillow frames), analyze_media.py (metrics + contact sheet)
  routes/             auth, projects/scripts/assets, dna, references, styles+admin, render
src/
  components/         design system (ui.tsx), app shell, icons, shared widgets
  pages/              Landing, Auth, Dashboard, Projects, ProjectWorkspace, ScriptStudio,
                      DnaAnalyzer, ReferenceStudio, VideoStudio, Library, RenderQueue,
                      Settings, Admin
tests/run.ts          84 integration tests (auth, isolation, length, DNA, admin gates, render)
```

## PRD traceability (30-day plan)

| Days | Requirement | Status in this build |
|---|---|---|
| 1–2 | Light design system, app shell, all primary screens | Implemented (12 screens, responsive, empty/loading/error/success states) |
| 3 | Inspect renderer, adapter contract | Adapter implemented; **supplied setup archive absent**, documented instead |
| 4 | DB, auth, authorisation, cross-tenant tests | Implemented (SQLite + guard + tests) |
| 5 | Projects & private storage | Implemented (signature-validated uploads, signed-route reads) |
| 6 | Queue, worker, observability | Implemented (durable worker, events, restart recovery) |
| 7 | Admin roles, settings, audit, kill switches | Implemented |
| 8–10 | LLM adapter, exact length, scoring | Implemented (local engine + hosted adapter) |
| 11–12 | DNA intake, ledger, exports | Implemented |
| 13–15 | Reference upload, analysis, editable profiles | Implemented |
| 16–20 | ZIP inspection, capability analysis, drafts, isolated test, publication | Implemented (verification render is real; imported package code stays unexecuted) |
| 21–25 | Render, alignment, storyboard, incremental cache, mastering + QA | Implemented on the bundled engine |
| 26–27 | Integration/security buffers | Covered by `npm test` (84 checks) |
| 28–30 | Deploy, beta, launch gates | Deployment/pen-test/restore gates **outstanding** — see "Deliberately not claimed" |

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `NODE_ENV` | — | `production` enables Secure cookies, HSTS and the built client |
| `APP_ORIGIN` | request origin | Optional canonical origin for rejecting cross-origin API state changes (for example, `https://framora.example`) |
| `VISTOON_DEMO` | legacy | Historical configuration name; the demo-code and reseed endpoints are retired regardless of this setting. |
| `VISTOON_LLM_PROVIDER` | — | `openai` or `anthropic` |
| `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` | — | Server-side only |
| `VISTOON_LLM_MODEL` | provider default | Model id |
| `VISTOON_FFMPEG` | bundled `ffmpeg-static` | Override the FFmpeg binary |
| `VISTOON_PYTHON` | `python3` | Override the Python interpreter |

## Specification & Documentation Index

| Document | Canonical Path | Status |
|---|---|---|
| Universal AI Agent Guide | `AI_AGENT_GUIDE.md` | Imported |
| Claude Code Constitution | `CLAUDE.md` | Imported |
| Product Requirements Document | `PRD.md` | Imported |
| Product Features Specification | `FEATURES.md` | Imported |
| System Architecture | `ARCHITECTURE.md` | Imported |
| Security Engineering Specification | `docs/SECURITY.md` | Imported |
| API Specification | `docs/api/API_SPEC.md` | Imported |
| Database Schema Specification | `docs/database/DATABASE_SCHEMA.md` | Imported |
| AI Provider Specification | `docs/ai/AI_PROVIDER_SPEC.md` | Imported |
| Billing & Credits Specification | `docs/billing/BILLING_AND_CREDITS_SPEC.md` | Imported |
| Billing & Commercial Policy | `docs/operations/BILLING_AND_COMMERCIAL_POLICY.md` | Imported |
| Deployment & Operations Runbook | `docs/operations/DEPLOYMENT_AND_OPERATIONS_RUNBOOK.md` | Imported |
| Privacy & Data Governance | `docs/operations/PRIVACY_AND_DATA_GOVERNANCE.md` | Imported |
| Implementation Plan | `docs/planning/IMPLEMENTATION_PLAN.md` | Imported |
| Design Rulebook (Rev 2.1) | `../../DESIGN.md` (via `DESIGN.md`) | Imported (theme conflict logged; light-only `#6244C5` remains active) |
| Documentation Migration Report | `docs/audit/DOCUMENTATION_MIGRATION_REPORT.md` | Created |
| Requirements Conflict Register | `docs/audit/REQUIREMENTS_CONFLICT_REGISTER.md` | Created |
| System Design | `docs/architecture/SYSTEM_DESIGN.md` | Imported |
| Video Pipeline & Renderer Spec | `docs/video/VIDEO_PIPELINE_AND_RENDERER_SPEC.md` | Imported |
| Test Plan | `docs/testing/TEST_PLAN.md` | Imported |
| Legacy 30-Day Plan (VISTOON) | `docs/reference/VISTOON_COMPLETE_30_DAY_PLAN_SECURITY_UPGRADED.md` | **MISSING / BLOCKED** (see `../../docs/archive/FRAMORA_COMPLETE_30_DAY_PLAN_SECURITY_UPGRADED.md`) |
| Legacy Production Readiness Plan | `docs/reference/VISTOON-—-PRODUCTION-READINESS-MASTER-PLAN.txt` | **MISSING / BLOCKED** (see `../uploads/PRODUCTION-READINESS-MASTER-PLAN.txt`) |
