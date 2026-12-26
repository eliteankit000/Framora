# ADR-001: Dual-Target Execution Architecture — Desktop Local Sandboxed Rendering vs. Cloud-Only Web MVP

- **Status:** `ACCEPTED` *(Option 3 adopted per owner decision on 2026-12-26; supersedes cloud-only restriction for the FRAMORA Desktop target under `CONF-009`)*
- **Date:** 2026-12-26
- **Scope:** FRAMORA Desktop (`src-tauri/`, `crates/*`, `workers/*`) and FRAMORA Web/Cloud SaaS (`src/`, `server/`, Docker worker stack)

---

## 1. Context & Specification Conflict

Authoritative MVP specifications in the repository strictly restrict MVP/v1 to **cloud-only rendering** and exclude local/desktop rendering:

1. **`GEMINI.md` (§2, rule 1):**
   > *"Cloud rendering only in MVP: No desktop application, no local computer rendering, no hybrid rendering in MVP."*
2. **`AGENTS.md`:** References `docs/reference/FRAMORA_COMPLETE_30_DAY_PLAN_SECURITY_UPGRADED.md` (§17), noting `docs/reference/` is absent in this workspace; historical security specs assume multi-tenant server + isolated cloud container rendering.
3. **`ARCHITECTURE.md` (§2.2, line 58) & `docs/architecture/SYSTEM_DESIGN.md` (§2.2, line 99):**
   > *"- Cloud rendering only. Local rendering and desktop agent are future scope."*
4. **`PRD.md` (§11 Non-Goals, line 181; §12.3 Deferred, line 218; §15 `FRM-045`, line 319; Appendix A `DEC-008`, line 949; §5, line 1041):**
   > *"OUT OF V1: Local rendering, desktop agent and hybrid local/cloud rendering."* / `| FRM-045 | Local rendering/desktop agent | WON'T | Explicitly excluded | No MVP/v1 |` / `| DEC-008 | Cloud rendering only in MVP | CONFIRMED | Product plan / production-readiness plan | No local rendering/desktop agent |`

However, Phases 1–5 of the Desktop track (`commits 1adb452` through `ca9d23d`) introduced and built a Windows Tauri v2 desktop application (`src-tauri/`, `crates/framora-core`, `crates/framora-sandbox`, `crates/framora-supervisor`, `crates/framora-media`, `workers/legacy-worker`, `workers/ffmpeg-worker`, `workers/hyperframes-worker`, `.github/workflows/desktop-ci.yml`) that executes deterministic code-driven renderers locally on the user's Windows workstation, alongside unresolved cloud worker/infra holds (`CLOUD_RENDER_WORKER_CONFIGURED=false`, `BILLING_COMMERCIAL_CONFIGURED=false`).

Neither `docs/audit/SPECIFICATION_CONFLICTS.md` nor `docs/audit/REQUIREMENTS_CONFLICT_REGISTER.md` currently records this boundary decision.

---

## 2. Options Considered

1. **Option 1 — Revert/Freeze Desktop Local Rendering (Strict Cloud-Only MVP):**
   - Abandon `src-tauri/`, `crates/*`, and `workers/*` until cloud launch completes.
   - *Drawback:* Discards completed Windows installer, SQLite `.framora` project store, FFmpeg LGPL HW/SW pipeline, and HyperFrames worker; delays workstation 2.5D/3D/Blender capability.
2. **Option 2 — Replace Cloud Rendering With Desktop-Only Everywhere:**
   - Remove server Docker sandboxes, BullMQ render dispatch, and web cloud-render architecture.
   - *Drawback:* Breaks multi-tenant Web SaaS architecture (`server/routes/*`, PostgreSQL 16 + RLS, S3/R2 storage, Razorpay/billing specs).
3. **Option 3 — Dual-Target Separation (Recommended Default):**
   - **FRAMORA Desktop** renders locally on the user's machine inside a mandatory, fail-closed OS sandbox (`AppContainer` + NTFS ACL scoping + `Job Object` resource/process/crash containment; no unsandboxed fallback) using deterministic code-driven engines (`legacy-worker`, `hyperframes-worker`, `threejs-worker`, `blender-worker`, `ffmpeg-worker`).
   - **FRAMORA Web/Cloud SaaS** (`server/`, `src/`) remains **unchanged**: cloud-only rendering via hardened Docker containers + BullMQ + S3/R2, preserving all tenant isolation, RLS, and fail-closed `CLOUD_RENDER_WORKER_CONFIGURED` / `BILLING_COMMERCIAL_CONFIGURED` release gates.
   - **Shared Invariants Across Both Targets:** No AI video-generation/text-to-video APIs; all AI patches are typed, schema-validated, and bound to user-approved revision hashes (`AI_SELF_APPROVAL_FORBIDDEN`).

---

## 3. Recommendation

Approve **Option 3 (Dual-Target Separation)**:
- Supersede `DEC-008` / `FRM-045` *exclusively for the native FRAMORA Desktop product line* to permit **local OS-sandboxed rendering**.
- Keep `DEC-008` and all cloud/security invariants (`server/`, PostgreSQL 16 RLS, Docker container sandbox, fail-closed boot/render guards) **intact** for Web/Cloud SaaS.
- Require `M1.1–M1.2` AppContainer + DACL + Job Object escape tests to pass on real Windows before any untrusted media/AI composition or Phase 6–9 local workers ship.

---

## 4. Consequences

- **Positive:** Unblocks M1–M7 Windows Desktop delivery cleanly without rewriting or weakening the Web/Cloud SaaS codebase or bypassing OWASP ASVS L2 server controls.
- **Negative / Obligations:** Requires strict Windows sandbox guarantees (`M1.1–M1.2`), explicit Tier-1/Tier-2 tool trust UX (`M2`, `M5`), license/patent compliance pack (`M7`: Blender GPL, FFmpeg LGPLv3 shared DLLs, H.264/HEVC/AAC notices), and updating `SPECIFICATION_CONFLICTS.md` / `GEMINI.md` / `PRD.md` upon owner approval.

---

## 5. Affected Files

- Governance / Specs (upon approval): `docs/audit/SPECIFICATION_CONFLICTS.md`, `docs/audit/REQUIREMENTS_CONFLICT_REGISTER.md`, `PRD.md` (`DEC-008`, `FRM-045`), `ARCHITECTURE.md` (§2.2), `docs/architecture/SYSTEM_DESIGN.md` (§2.2), `GEMINI.md` (§2 rule 1).
- Desktop Runtime & Sandbox: `crates/framora-sandbox/`, `crates/framora-supervisor/`, `crates/framora-tools/`, `crates/framora-skills/`, `crates/framora-core/`, `crates/framora-media/`, `src-tauri/`, `workers/*`.
- Web/Cloud (explicitly **unchanged** by this ADR): `server/*`, `src/*`.

---

## Owner Decision

**ACCEPTED — Option 3** (authorized 2026-12-26): FRAMORA Desktop renders locally inside the Windows `framora-sandbox` isolation layer (`AppContainerZeroCap` for FFmpeg/Python/standalone Node/probe; `RestrictedTokenFallback` + Win32 Job Object + Chrome's native `chromiumSandbox: true` for Headless Chromium workers), while the existing Web/Cloud SaaS stack (`src/`, `server/`, BullMQ, PostgreSQL 16 RLS, Docker render worker) remains cloud-only and unchanged. Tracked as `CONF-009` in [SPECIFICATION_CONFLICTS.md](../audit/SPECIFICATION_CONFLICTS.md).
