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

> **Audit Note (2026-12-27, Stage A):** Verification (`PHASE0_VERIFICATION.md` A2.2) found **no named approver, PR, issue, or commit comment** on `a7e848f` / `42d5aae` / `ba3fac0` recording who approved Option 3 or `GAP-01` Chromium `RestrictedTokenFallback`. On 2026-12-27, the desktop master prompt reaffirmed Option 3 as the product direction (still pending owner name sign-off) and separated the Chromium exception, Blender policy, command-mode tool installs, and v1 AI video-generation ban into **Amendment 1** below.

---

## Amendment 1 — Chromium Sandbox Exception, Blender Isolation, Command-Mode Tool Installs & v1 Scope

- **Status:** **`PROPOSED`** *(NOT approved — in the 2026-12-27 prompt, `I approve ADR-001 Amendment 1 (below): [yes / no]` and `Owner name: [your name]` were left unchanged)*
- **Date Proposed:** 2026-12-27
- **Approver Name:** *(pending)*
- **Approval Date:** *(pending)*
- **Relationship to ADR-001:** Narrowly governs FRAMORA Desktop execution & tool-install rules under Option 3. Does **not** alter Web/Cloud SaaS (`server/`, `src/`).

### Proposed Terms
1. **Chromium `RestrictedTokenFallback` Exception (HyperFrames & Three.js Only):**
   - `RestrictedTokenFallback` is permitted **only** for Headless Chromium workers (`hyperframes-worker`, future `threejs-worker`).
   - It ships **only** if tests on real Windows (inside a disposable Windows 11 VM) prove that **network** (internet, LAN, loopback) and **unauthorized file access** are blocked. Otherwise these engines stay **disabled**.
   - **Important Technical Fact (Observed in Code, `crates/framora-sandbox/src/windows.rs:1397-1727` & `policy.rs:259-269`):** A Windows restricted token (`CreateRestrictedToken(DISABLE_MAX_PRIVILEGE)`) **alone does NOT block network access or user-SID file reads**. It currently uses only application-layer Chromium flags (`--host-resolver-rules=MAP * ~NOTFOUND`, `--disable-background-networking`), Playwright `page.route` abort, and static regex checks (`validate_composition.mjs`), while omitting all 8 `JobObjectBasicUIRestrictions` flags on GPU jobs (`windows.rs:612`) and keeping host `USERPROFILE` (`policy.rs:262-265`). True OS-level outbound network blocking on Windows (WFP / Defender Firewall rule) requires **Administrator rights** (or a one-time admin-installed helper service), unless a non-admin local proxy/isolation design is proved.
   - **No worker runs unsandboxed.**
2. **Blender Isolation:**
   - Blender runs inside **`AppContainer` (`AppContainerZeroCap`)**. If it cannot run cleanly inside AppContainer, Blender stays **disabled** until a new ADR amendment is explicitly approved.
3. **Command-Mode Tool Installs (Advanced Mode):**
   - Users may install tools by command in **Advanced mode**.
   - Each install displays the **exact command** and requires **explicit user approval**. AI cannot approve its own tool proposals or installs; text from videos, web pages, or projects can never trigger an install.
   - **Administrator installs are blocked.**
   - Installed tools run sandboxed with **network off by default** (internet permitted only during installation, isolated from user files).
4. **No AI Video-Generation in Version 1:**
   - Version 1 uses **no** AI video-generation or text-to-video services.

### Consequences While `PROPOSED`
- HyperFrames and Three.js **cannot** be treated as approved for shipping under `RestrictedTokenFallback` until the owner explicitly approves Amendment 1 **and** real Windows VM escape/network tests pass.
- Command-mode arbitrary/user-entered tool installs remain **unapproved** for implementation.
- Work may proceed only on items independent of Amendment 1 (e.g., `AppContainerZeroCap` hardening, path/domain decoupling, licence audit, setup instructions, non-browser tool registry design).

### Related Product Decisions Recorded (2026-12-27)
- Simple screen by default; Advanced mode for developers.
- Windows 11 first; Windows 10 only after testing.
- Hardware floor: 8 GB RAM minimum, 16 GB recommended; heavy 3D requires a capable GPU.
- Initial tool set: FFmpeg, Python with Pillow, Node.js, HyperFrames, Three.js, Blender, `faster-whisper`, `PySceneDetect`, `OpenCV`, `Kokoro` (download large tools only when needed).
- Reverse engineering accepts **user-supplied video files only**; no YouTube/Instagram downloader.
- Payment, subscription, Cashfree, and domain purchase/hosting are **postponed** (do not build).
- Old VISTOON 30-day plan is **reference only**; missing `FRAMORA_PRODUCTION_READINESS_MASTER_PLAN.txt` and original planning source are **waived**. `ADR-001` and approved amendments are authoritative.
