# FRAMORA — Engineering Status Ledger (`STATUS.md`)

**Last Verified:** 2026-12-26 (Phase 0 Audit + **M1.1 & M1.2 Complete** + **ADR-001 Accepted**; M2 `READY`)  
**Workspace:** `C:\Users\admin\Downloads\Framora` (build toolchain, caches, venv & node_modules stage on `D:\framora-build\`)  
**Verification Policy:** No item is `DONE` without a real observed command/check result on disk. Compiled or scaffolded-only code is `UNVERIFIED`.

---

## 1. Environment & Repository Discrepancies (Observed vs Prompt Baseline)

| Item | Prompt / Doc Assumption | Verified Reality (2026-12-26) | Impact |
|---|---|---|---|
| **C: / D: disk space & host** | `17.7 GB` / `479.4 GB` | **`7.56 GB` free on `C:` (NTFS)** / **`99.85 GB` free on `D:` (NTFS)**; `Windows 10 Pro 10.0.19045` Build `19045` x64; `REST\admin`, `IsAdmin=False` | Toolchains, Cargo cache, `target`, npm cache, `py-venv`, `HF_HOME` stay on `D:\`. |
| **Toolchain (`M0.1`)** | Install Rustup >= 1.92.0, VS2022 BT, Win11 SDK | Installed `rustc 1.92.0`, `cargo 1.92.0`, `D:\VSBuildTools` (`17.14.38010.16`), MSVC `14.44.35207`, Windows 11 SDK `10.0.26100.0` | Verified locally on non-admin shell (`M0.1` **`PASS`**). |
| **Process Spawn Audit** | Inspect all spawn paths | Desktop Rust has **only 1 spawn path**: `framora-supervisor/src/supervisor.rs` (now wired exclusively to `SandboxedChild::spawn`, zero `Command::new`, zero unsandboxed fallback). Workers (`ffmpeg_worker.py` `subprocess.run`, `hyperframes_worker.mjs` `chromium.launch`, `legacy_worker.py` `render_shots.py`) run as supervised worker children; `src-tauri` uses `tauri_plugin_opener` strictly for allowlisted HTTPS OAuth URLs. Web/Cloud (`server/*`) retains server-side Docker/FFmpeg/Python helpers cleanly outside desktop sandbox. | Zero unguarded Rust spawn paths remain in desktop crates. |
| **Cloud-Only vs Local Desktop Conflict** | Specs require cloud-only MVP | Quoted exact conflicts in `GEMINI.md §2.1`, `ARCHITECTURE.md §2.2`, `SYSTEM_DESIGN.md §2.2`, `PRD.md §11/§12.3/FRM-045/DEC-008` vs commits `1adb452..ca9d23d`. | Resolved via [`ADR-001`](docs/architecture/ADR-001-DESKTOP-LOCAL-RENDERING-VS-CLOUD-MVP.md) (`Status: ACCEPTED`, Option 3; `CONF-009`) + [`MASTER_EXECUTION_PLAN.md`](docs/planning/MASTER_EXECUTION_PLAN.md). |
| **Node Junction & Tool Dirs** | Workspace `node_modules` directory | `C:\Users\admin\Downloads\Framora\node_modules` is an NTFS junction -> `D:\framora-build\npm-stage\node_modules`. Pre-flight `reject_reparse_points_along_path` intentionally blocks junctions inside sandbox inputs/tools. | M2 Tool Manager (`crates/framora-tools`) must extract clean non-junction tool directories (verified with staged `D:\framora-build\scratch\eval-hf`). |

---

## 2. Phase 0 Audit & Verification Results (`ca9d23d` Baseline)

| Item | Result | Live Verification Evidence |
|---|---|---|
| **M0.1** Host toolchain & `D:` paths | **`PASS`** | `rustc 1.92.0`, `cargo 1.92.0`, `D:\VSBuildTools` `17.14.38010.16`, MSVC `14.44.35207`, Win11 SDK `10.0.26100.0`, all `D:` env vars active. |
| **M0.2** Build, lint, test, NSIS installer | **`PASS`** | `cargo fmt` (`0`), `cargo clippy --workspace --all-targets -- -D warnings` (`0`), `cargo test --workspace` (`24 passed, 0 failed` post-M1), `npm run design:check` (`0`), `npm run typecheck` (`0`), `npm run build` (`0`), NSIS `D:\framora-build\target\release\bundle\nsis\FRAMORA_0.1.0_x64-setup.exe` (`2,547,534` bytes, SHA-256 `EF5E44E1FE663201EDF241A08F286227439189F2C0860074AEF5745CA7D6156F`). |
| **M0.3** `desktop-ci.yml` on `windows-latest` | **`PASS`** | GitHub API confirmed run `51965677305` (`head_sha=c81f700795276c9e3ef113107293435abacb8766`) `completed/success` across Steps 1–13; uploaded `framora-windows-x64-nsis-unsigned` (`2,517,105` bytes). |
| **M1.3** `@hyperframes/core@0.10.74` & `gsap` | **`PASS`** | Both absent from `package.json`/`package-lock.json`; clean tarball SHA-512 `sha512-z6sdMg1lIFsbVb6vam8sRnYvSK9Ye9thPC9PyHPeRKmGEUWTfp+SQI5/hjAG59/61XtM+qxKVjV6Tf/RBNt+dw==` matches npm registry metadata identically; `gsap@3.15.1` excluded. |
| **M1.4** Pinned BtbN `lgpl-shared` FFmpeg decision | **`PASS`** | Archive `ffmpeg-n8.1.4-49-gaa9f7a5289-win64-lgpl-shared-8.1.zip` (`83,278,283` bytes, SHA-256 `FB5CFAAAE79A99030C4F906D8B58B6107213960C9CEDAFC9A9AB60FC9AEEACAB`) verified; `libopenh264` + LGPL detected (`licenseTier: lgpl`, `safeForProprietaryBundle: true`). *(Note: existing `tests/desktop-phase4-ffmpeg-pipeline.test.ts:134` expects `gpl` on host Scoop until M2 Tool Manager switches it to BtbN `lgpl-shared`; with default `PATH` it passes `0`.)* |

---

## 3. Milestone Roadmap (`M0` – `M7`)

| ID | Work Item | Status | Evidence | Blockers | Next Step |
|---|---|---|---|---|---|
| **M0.1–M0.3** | Build foundation & Desktop CI | **`DONE`** | Verified again in Phase 0 (`cargo test`, `typecheck`, `build`, `design:check`, CI `51965677305`). | None. | — |
| **M1.1** | Threat model + Win32 AppContainer, LPAC eval, handle list, NTFS DACLs + journal, Job Objects (`JOB_LIST`/`CREATE_SUSPENDED`), supervisor quotas, Chromium `RestrictedTokenFallback` | **`DONE`** | Authored [`WINDOWS_SANDBOX_THREAT_MODEL.md`](docs/security/WINDOWS_SANDBOX_THREAT_MODEL.md); implemented `error.rs`, `path_safety.rs`, `acl_journal.rs`, `windows.rs` (`SandboxedChild` AppContainer + `spawn_restricted_token`), `policy.rs`, and `supervisor.rs` (zero unsandboxed fallback). Verified by `cargo fmt --all -- --check` (`0`), `cargo clippy --workspace --all-targets -- -D warnings` (`0`), `cargo test --workspace` (`24 passed, 0 failed, 0 ignored`). | None. | Maintained with M1.2. |
| **M1.2** | Live escape tests (`sandbox_probe` + `live_escape` + `live_supervisor`), real tool verification inside sandbox (`ffmpeg`, `python`, `node`, `hyperframes`/Chromium) & `SANDBOX_WINDOWS_GAPS.md` | **`DONE`** | `live_escape` (`9/9` pass incl. `restricted_token_fallback_enforces_job_limits_handle_strip_and_tree_kill` in `18.59s`), `live_supervisor` (`1/1` pass in `2.41s`), `tools_eval` (`exit=0`: `ffmpeg.exe`, `node.exe`, `legacy_worker.py`, `ffmpeg_worker.py` inside `AppContainerZeroCap`; `hyperframes_chrome_native_sandbox` + `hyperframes_chrome_egress_block` with `blockedRequests=1` inside `RestrictedTokenFallback` and `chromiumSandbox: true`), `design:check` (`0`), `typecheck` (`0`), `vite build` (`0`), and 4/4 desktop Node suites (`25.35s`) pass. Chromium Option 1 documented in [`SANDBOX_WINDOWS_GAPS.md`](docs/desktop/SANDBOX_WINDOWS_GAPS.md). | None for M1 (residual architectural trade-offs documented in `GAP-01`/`GAP-02`). | Proceed to **M2 (`crates/framora-tools/`)**. |
| **M1.3–M1.4** | Dependency integrity (`@hyperframes/core`, `gsap` exclusion) & FFmpeg `lgpl-shared` decision | **`DONE`** | Verified in Phase 0 (`SHA-512` & `SHA-256` match on disk). | None. | Wire pinned BtbN zip into M2. |
| **M2** | Tool Manager (`crates/framora-tools/`): Ed25519 Tier-1 registry, TLS, SHA-256, revocation kill switch, `--ignore-scripts` | **`READY`** | Unblocked by M1 exit gate closure (`M1.1` & `M1.2` `DONE`) and accepted `ADR-001`. | None. | Implement `crates/framora-tools/` Tier-1 registry & verifier. |
| **M3** | Three.js 2.5D/3D (`workers/threejs-worker/`, Phase 6) | `NOT_STARTED` | — | Depends on **M1.2, M2**. | — |
| **M4** | Blender Worker (`workers/blender-worker/`, Phase 7) | `NOT_STARTED` | — | Depends on **M1.2, M2**. | — |
| **M5** | Skills Crate (`crates/framora-skills/`), Tier-2 consent, `"framora tool ..."` & `.framora` hardening (Phase 8) | `NOT_STARTED` | — | Depends on **M2, M3, M4**. | — |
| **M6** | AI Coding Chat Integration & 3 curated skills (Phase 9) | `NOT_STARTED` | — | Depends on **M3, M4, M5**. | — |
| **M7** | Windows release, Authenticode signing, signed auto-update, SBOM/legal pack, `.woff2` self-hosting, clean VM & `J-01..J-10` (Phase 10) | `BLOCKED` | `J-01..J-10` drafted in [DESKTOP_ACCEPTANCE_JOURNEYS_DRAFT.md](docs/desktop/DESKTOP_ACCEPTANCE_JOURNEYS_DRAFT.md). | **Owner-only items** (OV/EV cert, CDN, legal sign-off, clean Win10/11 VMs, `J-01..J-10` approval). | Execute after M6. |

---

## 4. Parallel Track (`W1` – `W5`) & Open Owner Decisions

- **W1 (24 artifact components):** `PAUSED` *(recommended pick **`16 KEEP + 8 CONVERT = 24`** in [W1_ARTIFACT_COMPONENTS_AUDIT.md](docs/audit/W1_ARTIFACT_COMPONENTS_AUDIT.md); non-blocking for Desktop M2, awaits product prioritization before UI edits).*
- **W2 (Migration 033):** `BLOCKED` on explicit owner DB backup & live-apply approval of Migration `033` / Rollback `033` ([W2_SUPABASE_ADVISOR_PROPOSAL.md](docs/security/W2_SUPABASE_ADVISOR_PROPOSAL.md)); never apply to prod without explicit approval.
- **W3 & W4:** `DONE`.
- **W5:** `UNVERIFIED` (human NVDA/JAWS/VoiceOver run needed before release).
- **ADR-001 (`ACCEPTED`):** Option 3 adopted ([`ADR-001`](docs/architecture/ADR-001-DESKTOP-LOCAL-RENDERING-VS-CLOUD-MVP.md); `CONF-009` in [SPECIFICATION_CONFLICTS.md](docs/audit/SPECIFICATION_CONFLICTS.md)) — Desktop renders locally in OS sandbox; Web/Cloud SaaS remains unchanged.
