# FRAMORA Edit Workspace — Phase 0 Audit & Requirements Traceability Matrix

**Date:** 2026-12-21  
**Branch / Repo:** `main` (`c:\Users\LAPTOP WORLD\Downloads\FRAMORA\framora`), `206` pre-existing dirty entries (`105 M`, `28 D`, `73 ??` — untouched in Phase 0)  
**Feature Scope:** Strictly additive **Edit Workspace** view toggled from Edit Mode chat (`Open workspace` / `Back to chat`), behind feature flag `VITE_EDIT_WORKSPACE_ENABLED` (default off/env-gated).

> [!IMPORTANT]
> **REMOVED BY USER DECISION (2026-12-25):** On branch `chore/remove-edit-workspace`, rows `WS-001` through `WS-040` (the `"Open workspace"` / `"Back to chat"` toggle, `src/claude-shell/edit-workspace/` [32 files, 8,930 lines], the `TopBar` portal slot, the `workspaceMinimal` Composer variant and CSS, and `VITE_EDIT_WORKSPACE_ENABLED` in `.env.example`) were removed while keeping Edit Mode chat, Generative UI artifacts, backend APIs/migrations, and the prior top-left arrow removal (`WS-041`) intact. A minimal per-file media rights confirmation chip was added to the normal Edit chat Composer (`Composer.tsx`) before removing `workspaceMinimal`.
>
> **Restore from backup tag (`pre-workspace-removal` on `2523fa2`):**
> - Full branch restore: `git checkout -b restore/edit-workspace pre-workspace-removal`
> - Folder-only restore: `git checkout pre-workspace-removal -- src/claude-shell/edit-workspace`

> **Sources of Truth Note:**
> - **Wireframe images:** **Not attached** in this request or located in `.user_uploaded/` or `framora/docs/`. All layout regions, names, orders, and behaviors below are mapped verbatim from the prompt's authoritative wireframe description. Attach PNGs if visual spacing/chrome details must be verified beyond text.
> - **`EDITMODE.md`:** Present both at `.user_uploaded/media_1797440871566_467a6017.md` (`5,599` lines, `122,809` bytes, SHA-256 `53D32D2E...`) and `docs/EDITMODE.md` (`5,626` lines, `131,881` bytes, SHA-256 `1C01970D...`). Content matches through line `5600`; `docs/EDITMODE.md` appends `Appendix D — E0 Repository & Renderer Audit Reconciliation (2026-11-29)`. Layout/frontend sections (Part I §30, layout parts of §31, Part II §§24 & 31) are overridden by the wireframe layout rules and dark matte `#080808` / `#D97757` tokens (`src/claude-shell/theme.css`).

---

## 1. Status Vocabulary & Baseline Verification Policy

- `PLANNED`: Not yet built or scheduled in a future phase (`W1`–`W7`).
- `IN_PROGRESS`: Actively being built/wired.
- `BLOCKED`: Cannot operate/verify end-to-end due to missing external config, API, legal approval, or unattached source.
- `IMPLEMENTED`: Existing backend/UI code exists on disk, not yet wired or re-verified in the new Edit Workspace.
- `VERIFIED`: Executed and passed with real evidence in the current baseline run.
- `ACCEPTED`: User-accepted after end-to-end verification (none in Phase 0).
- `DEFERRED`: Explicitly deferred with user approval.

---

## 2. Wireframe Shell & Toggle Traceability Matrix

| ID | Wireframe Region / Control | Order / Requirement | Phase | Implementing Component / Source | Status |
|---|---|---|---|---|---|
| `WS-001` | Feature flag | Entire Edit Workspace behind feature flag (`VITE_EDIT_WORKSPACE_ENABLED`) | W1 | `src/claude-shell/edit-workspace/featureFlag.ts` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-002` | View toggle button | Top right of Edit Mode chat content area; visible only when Edit Mode active & project open; hidden on empty greeting; `Open workspace` / `Back to chat` with icon, tooltip, accessible name, focus ring, `aria-pressed` | W1 | `src/claude-shell/edit-workspace/EditWorkspaceToggle.tsx` mounted in `ClaudeCodeShell.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-003` | Non-destructive mount & persistence | Chat stays mounted (hidden) when workspace open; preserves scroll, draft text, attachments, proposals; remembers last view per project | W1 | `ClaudeCodeShell.tsx` + `editSessionStore.ts` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-004` | `editSession` single store | Per-project store: `projectId`, `timelineRevisionId`, `previewRevisionId`, `planRevisionId`, `selection` (`type`, `ids`, `timeRanges`, `locked`), `playhead`, `activeLeftItem`, `activeDockTab`, `activeRightTab`, `jobStatus`, `qaStatus`, `saveState` | W1 | `src/claude-shell/edit-workspace/editSessionStore.ts` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-005` | Inset frame & dark tokens | Rounded inset card reusing `--panel-radius` (`12px`), `--panel-gutter` (`8px`), `--cc-page` `#080808`, `--cc-sidebar` `#111111`, `--cc-card` `#181818`, `--cc-accent` `#D97757`; no UI library | W1 | `src/claude-shell/edit-workspace/EditWorkspaceShell.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-006` | Top Bar — Logo & save badge | Merged into app `TopBar` slot (`2026-12-22`, user decision: remove second bar & reclaim height): Logo **`REMOVED BY USER DECISION`**; `Saved` badge **`MOVED`** to app `TopBar` right toolbar (`aria-live="polite"`) | W1/Merge | `WorkspaceTopBarControls.tsx` -> `#framora-edit-workspace-topbar-slot` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-007` | Top Bar button 1: `Project` | **`REMOVED BY USER DECISION`** (`2026-12-22`): second bar removed; project switcher/rename/new remain in app `TopBar` left dropdown (`TopBar.tsx`); `WorkspaceTopBar.tsx` kept unreferenced for reversibility | W1 | `TopBar.tsx` left menu (existing) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-008` | Top Bar button 2: `Edit Mode` | **`REMOVED BY USER DECISION`** (`2026-12-22`): redundant indicator dropped when merging into app `TopBar`; `Back to chat` (`EditWorkspaceToggle`) returns to Edit chat | W1 | `EditWorkspaceToggle.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-009` | Top Bar button 3: `Revision` | **`MOVED`** (`2026-12-22`) to app `TopBar` right toolbar (`More` menu `<1024px`), preserving revision list popover & compare/restore behavior | W1/Merge | `WorkspaceTopBarControls.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-010` | Top Bar buttons 4–5: `Undo` / `Redo` | **`MOVED`** (`2026-12-22`) to app `TopBar` right toolbar (icon-only w/ tooltip & `aria-describedby` reason; `More` menu `<768px`) | W1/Merge | `WorkspaceTopBarControls.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-011` | Top Bar button 6: `Save` | **`MOVED`** (`2026-12-22`) to app `TopBar` right toolbar (`aria-disabled="true"` w/ `aria-describedby` reason; `More` menu `<1024px`; checkpoint API still unbuilt) | W1/Merge | `WorkspaceTopBarControls.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-012` | Top Bar button 7: `Render` | **`MOVED`** (`2026-12-22`) to app `TopBar` right toolbar (always visible, gate popover & fail-closed blockers unchanged; `CLOUD_RENDER_WORKER_CONFIGURED=false`) | W1/Merge | `WorkspaceTopBarControls.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-013` | Top Bar button 8: `Credits` | **`REMOVED BY USER DECISION`** (`2026-12-22`): render point removed from workspace top bar; `/api/dashboard` & Settings Billing/Usage remain intact elsewhere | W1 | `SettingsModal` (existing) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-014` | Top Bar button 9: `Notifications` | **`REMOVED BY USER DECISION`** (`2026-12-22`): render point removed from workspace top bar; session events remain in `editSessionStore` | W1 | `editSessionStore.ts` (existing) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-015` | Top Bar button 10: `Help` | **`REMOVED BY USER DECISION`** (`2026-12-22`): render point removed from workspace top bar | W1 | Unrendered (`WorkspaceTopBar.tsx` retained) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-016` | Top Bar button 11: `Profile` | **`REMOVED BY USER DECISION`** (`2026-12-22`): render point removed from workspace top bar; profile/settings remain reachable via sidebar bottom-left account row | W1 | `Sidebar.tsx` / `SettingsModal` (existing) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-017` | Left Nav (13 items, collapsible ~220px) | `Media` (default), `References`, `Scenes`, `Storyboard`, `Editing Plan`, `Styles`, `Brand Assets`, `Music & SFX`, `Captions`, `Graphics`, `Effects`, `Transitions`, `Exports` | W1 | `WorkspaceLeftNav.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-018` | Center View: `Media` | **`REFINED`** (`2026-12-22`): Visible `"Media"` title, `"Conversational workspace view · synced with real project data"` subtitle, and divider removed for Media ONLY (`aria-label="Media workspace view"` + `<h2 className="sr-only">Media</h2>` preserved); preview uses real `aspectRatio` framing (`aspect-video` / `aspect-[9/16]` / `aspect-square`, `object-contain`, never stretched). Other 12 center views keep their header unchanged. | W2/W5/Refine | `panels/MediaPanel.tsx`, `WorkspaceCenterView.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-019` | Center View: `References` | Videos/images/moodboards/audio refs, analysis status, rights/licensing, multi-ref role assignment, conflicts, precedence, limitations | W3 | `panels/ReferencesPanel.tsx` (upload `201`, conflict banner, role assign, rights gate, extract `201` on `7s` clips; **open bug:** `server/lib/refs.ts:51` `<5s` clip -> `500`) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-020` | Center View: `Scenes` | Detected scenes/shots, thumbnails, classification, camera motion, subjects (no sensitive attributes), quality warnings, transcript, confidence, corrections via Composer | W2 | `panels/ScenesPanel.tsx` (authorized thumbnails, segments, selection sync, transcript attach) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-021` | Center View: `Storyboard` | Video→Sequence→Scene→Shot hierarchy, asset & in/out timestamps, B-roll, narration, audio, captions, transitions, style, selection, proposals, diff, exact hash approval | W4 | `panels/StoryboardPanel.tsx` + `WorkspaceDock.tsx` (generate `201`, lock -> `v2` `201`, diff box, exact hash approval `201` / `Hash Approved`, dock card sync; `e5` `6/6`) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-022` | Center View: `Editing Plan` | Brief (objective, audience, platform, duration, language, style, refs, brand, constraints), director strategy, revisions/diffs, missing info, approval state | W4 | `panels/EditingPlanPanel.tsx` (create brief `201`, clarification checks, `15`-agent registry `200`, Generate Storyboard `201`; `e4` `6/6`) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-023` | Center View: `Styles` | Shared style/recipe library: revisions, compare, duplicate, archive, restore, 4 application modes, unsupported traits | W3 | `panels/StylesPanel.tsx` (extract/detail/apply `200`/clone `201`/archive+restore `200`; `Active` badge awaits brief binding or single pointer in `applyStyleRecipeToProjectTx`; recipe-vs-recipe diff planned) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-024` | Center View: `Brand Assets` | Logos, fonts, graphics, brand colours/rules, licensing | W3/W6 | `panels/BrandAssetsPanel.tsx` (upload `201`, license toggle `200`; uses `em_project_media` roles — no standalone Edit brand colours/rules table) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-025` | Center View: `Music & SFX` | Music/VO/SFX assets, licensing, placement, beat markers (estimates), ducking rules, SFX plan | W6 | `panels/MusicSfxPanel.tsx` (audio upload/rights, beat-sync estimates, 3 ducking profiles; E2E verified visible) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-026` | Center View: `Captions` | Transcript, timed captions, word corrections, styles, highlights, safe zones, subtitle import, brand styling (Composer proposals) | W6 | `panels/CaptionsPanel.tsx` (manual attach `201`, single-line PNG renderer scope disclosure, Composer prefill) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-027` | Center View: `Graphics` | Titles, lower thirds, callouts, CTA cards, logos, watermarks, typography & safe zones | W6 | `panels/GraphicsPanel.tsx` + `WorkspaceDock.tsx` (bounded to real watermark/caption/PiP support; unavailable templates disclosed) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-028` | Center View: `Effects` | Only effects registered in renderer capability registry; unsupported shown unavailable w/ reason | W6 | `panels/EffectsPanel.tsx` (`apply-reframe` `200` -> `v2`, strict supported vs unavailable capability cards) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-029` | Center View: `Transitions` | Project transition instances + supported types (`cut`, `crossfade`, `slide`, `wipe`) + overlap/timing validation | W6 | `panels/TransitionsPanel.tsx` (supported vs `Unavailable`, shot transitions list, `<0.6s` overlap check) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-030` | Center View: `Exports` | 9 platform configs (`YouTube`, `Shorts`, `Reels`, `TikTok`, `Facebook`, `LinkedIn`, `Pinterest`, `Snapchat`, `X`), ratios `16:9`/`9:16`/`1:1`/custom, safe zones, multi-export, QA, checksum, history | W7 | `panels/ExportsPanel.tsx` (`9` cards, crop strategy, batch gate, history, stale recovery, E10 intelligence; verified at `1440`/`768`/`390px`; `e11` `6/6`) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-031` | Bottom Dock (center width only, compact `clamp(160px, 24vh, 240px)`, `max-h-[35%]`) | Pill tabs in order: `Timeline`, `Storyboard`, `Audio`, `Captions`, `Graphics`, `Effects`, `Processing`, `QA`, `History`, `Exports` (scrollable left) + fixed right-end aspect-ratio radiogroup (`16:9`, `9:16`, `1:1`; `WS-040`). Identical height across all 10 tabs & `0/1/5/20` tracks; per-tab scroll position preserved; compact 1-headline + 1-line empty states (`2026-12-22`) | W1/Refine | `WorkspaceDock.tsx`, `dock/DockAspectRatioToggle.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-032` | Dock `Timeline` (selection-only!) | Real project tracks, scene markers, compact `34px` rows, sticky time ruler (`top-0 z-20`), sticky left label col (`left-0 z-10 w-[144px]`), `overflow-auto overscroll-contain` (`tabIndex={0}`, `aria-label="Timeline tracks, scrollable"`), minimal `scrollIntoView` on selection change, arrows/Shift/Esc keyboard; NO drag/trim/keyframe edits. Verified `0/1/5/20` tracks (`rulerTopDrift=0`, `labelLeftDrift=0`, `scrollTop=300/scrollLeft=180` restored across tab switch, `pageScrollY=0`) | W1/W6/Refine | `dock/EditWorkspaceTimeline.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-033` | Dock `Storyboard`, `Audio`, `Captions`, `Graphics`, `Effects` | Time-based selection lanes reading shared `editSession` state | W4/W6 | `WorkspaceDock.tsx` + `EditWorkspaceTimeline.tsx` (all 5 dock tabs wired to shared session & real media/storyboard) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-034` | Dock `Processing` & `QA` | Edit DAG nodes/state/retries/fingerprints/invalidation + real job stage progress + objective vs editorial QA & repair attempts | W5/W6 | `dock/ProcessingDock.tsx`, `dock/QaDock.tsx`, `WorkspaceRightPanel.tsx` (verified `6`-node compiled DAG, fail-closed worker banner, cache invalidation UI, job cancel/retry, dual-gate QA; `e6` `9/9`, `e7` `4/4`) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-035` | Dock `History` & `Exports` | Operations/revisions undo/redo/restore/compare + export queue/results | W6/W7 | `dock/HistoryDock.tsx` + `dock/ExportsDock.tsx` (both verified E2E in W6/W7) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-036` | Right Area Top (collapsible ~348px) | Pill tabs: `Inspector` (default, read-only), `Properties` (read values + `Change with Composer` prefill), `QA`, `History` | W1/W5/W6 | `WorkspaceRightPanel.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-037` | Right Area Bottom: `Composer Chat` | **`REFINED`** (`2026-12-22`, workspace-only `.composer-card--workspace-minimal`): Full-width `border-box`, `9px` radius on box + `+` + Send (no pill), `#202020` surface (`1.23:1` vs `#080808`), `#737373` idle border (`4.22:1` vs `#080808`, `3.44:1` vs `#202020`), `#D97757` border + inset `2px` orange glow when focused/filled (`6.42:1` vs `#080808`), `#A1A1AA` placeholder (`6.36:1` vs `#202020`), dark `#111111` ink on enabled Send (`6.05:1`), `44×44` mobile targets, `+` & Send + single rights checkbox only. Normal chat composer untouched (`0` diff px on composer crops). | W1/Refine | `WorkspaceComposerEmbed.tsx`, `Composer.tsx`, `theme.css` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-038` | Bottom Status Bar (`aria-live="polite"`) | Full width: `Autosaved`, `Selected clip`, `Revision vN`, `Processing`, `QA`, `Storage`, `Notifications` count — real data only | W1/W4 | `WorkspaceStatusBar.tsx` (`statusBarOverflowPx: 0` verified at `1440px`) | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-039` | Responsive breakpoints | `>=1280px` all regions; `1024–1279px` right drawer; `768–1023px` compact left selector + dock below; `<768px` single-panel + bottom switcher (`Workspace`, `Timeline`, `Inspector`, `Composer`) | W1 | `EditWorkspaceShell.tsx` | `REMOVED BY USER DECISION (2026-12-25)` |
| `WS-040` | Dock Aspect-Ratio Radiogroup (`16:9`, `9:16`, `1:1`) | **`ADDED`** (`2026-12-22`): Fixed right end of dock tab bar across all 10 tabs; options read from `/api/edit/capabilities` (`supportedAspectRatios` + `reframeModes`, no hardcoded list, unsupported disabled w/ tooltip). Opens confirmation dialog (`old → new`, canvas resolution, reframe mode picker, stale approval/DAG/exports/QA reset/`No media affected`, estimate cost note, `Esc`/Cancel/Apply); commits reversible `set_aspect_ratio` revision (`POST /api/edit/projects/:id/aspect-ratio`, `409 STALE_REVISION` & `409 JOB_RUNNING` guards, invalidates approval & DAG while preserving `audio_mix`); `Undo` restores previous ratio & syncs `TopBar` badge + `MediaPanel` preview. Icon-only `<900px`, `44×44` tap targets `<768px` (`barHeight=53px`, `overflow=0`). | Refine | `dock/DockAspectRatioToggle.tsx`, `WorkspaceDock.tsx`, `selective-edit.ts`, `edit-mode-studio.ts`, `access.ts` | `REMOVED BY USER DECISION (2026-12-25)` *(backend route retained)* |
| `WS-041` | App Top-Left Back/Forward Arrows (`sidebar-nav-back`, `sidebar-nav-forward`) | **`REMOVED BY USER DECISION`** (`2026-12-22`): Render points removed from `Sidebar.tsx` `48px` top row (`justify-between` → `gap-1.5` to close gap between Logo, Toggle, and Search). Props (`canGoBack`/`canGoForward`/`onGoBack`/`onGoForward`), history logic, and browser/keyboard navigation preserved untouched. No Electron/Tauri desktop shell in repo (`desktop-drag-region` remains on row). | Refine | `src/claude-shell/components/Sidebar.tsx` | `REMOVED BY USER DECISION` |

---

## 3. `EDITMODE.md` Functional & Milestone Traceability Matrix (`E0–E11`, Part II §§1–37)

| ID | Spec Ref | Requirement Summary | Owner Phase | Backend / Frontend Module | Status |
|---|---|---|---|---|---|
| `EM-001` | E0 / §12 / §36.19 | Inspect & reuse existing renderer, FFmpeg, storage, Python; no AI video-gen; no local-render fallback | 0 | `server/lib/edit-mode/editing-engine.ts`, `media.ts`, `qa-verifier.ts`, `render-capability.ts` | `VERIFIED` |
| `EM-002` | E1 / §2–4 | Edit Mode activation, NL request router, project picker, multi-file upload, persistent records, asset permissions | W2 | `routes/edit-mode.ts`, `edit-mode-studio.ts`, `em_project_media`, `edit-mode-e1.test.ts` (`8/8`) | `VERIFIED` |
| `EM-003` | E1 / §4.5 / §28 | Native Framora project vs flattened imported video distinction & non-overwrite of originals | W2 | `footage-intelligence.ts`, `timelineAdapter.ts:499` (`isFlattened`) | `VERIFIED` |
| `EM-004` | E2 / §5–6 | FFprobe inspection, checksums, scan status, scene detection, thumbnails, shot class, camera/quality/audio analysis, transcript, non-filename search, best takes, duplicates, unused footage, B-roll matching | W2 | `footage-intelligence.ts`, `edit-mode-e2.test.ts` (`7/7`) | `VERIFIED` |
| `EM-005` | E2 / §5.8 | Automated speech-to-text transcription when OpenAI/provider keys exist (honest unavailable when absent) | W2 | `footage-intelligence.ts` (`OPENAI_API_KEY` unconfigured locally) | `BLOCKED` |
| `EM-006` | E3 / §7 / §20 | Reference upload, 12-step analysis (rhythm, camera, transitions, colour, typography, audio, storytelling), style recipe, multi-ref roles/conflicts/precedence, 4 application modes, versioned style library | W3 | `reference-styles.ts`, `edit-mode-e3.test.ts` (`7/7`), `re_style_profiles` (**open bug:** `server/lib/refs.ts:51` hardcoded `fps=12/60=0.2` returns `500` on `<5s` video) | `VERIFIED` |
| `EM-007` | E4 / §8–9 | Editing brief, automatic Edit Director bounded optimization, source-grounded cut/audio/visual plan | W4 | `director-storyboard.ts`, `edit-mode-e4.test.ts` (`6/6`) | `VERIFIED` |
| `EM-008` | E4 / §11 | Internal bounded AI mini-agents (`15` registered in `agents.ts` with Zod I/O, tokens, timeouts, denied caps; gap vs spec's `Continuity`/`Camera`/`Colour`/`SFX` split) | W4 | `server/lib/edit-mode/agents.ts` (`EDIT_AGENT_REGISTRY`) | `IMPLEMENTED` |
| `EM-009` | E5 / §10 | Hierarchical Storyboard (Video→Sequence→Scene→Shot), exact asset/timestamp refs, locks, chat revisions, compare/restore, exact hash approval | W4 | `director-storyboard.ts`, `edit-mode-e5.test.ts` (`6/6`), `em_manifest_approvals` | `VERIFIED` |
| `EM-010` | E6 / §12 / §22 | Immutable manifest, VFR-safe extraction, composition, camera motion, transitions, color EQ, speed, audio mix/ducking, captions, FFmpeg encoding | W5 | `editing-engine.ts`, `edit-mode-e6.test.ts` (`9/9`) | `VERIFIED` |
| `EM-011` | E6 / §22.2 / §36.21 | Isolated cloud worker execution only; production boot lock & `CLOUD_RENDER_WORKER_CONFIGURED=false` | W5 | `render-capability.ts`, `server/worker.ts:31` | `BLOCKED` |
| `EM-012` | E7 / §15–16 / §23 | Mandatory technical + editorial QA, bounded automatic repair, `VERIFIED_DRAFT` gating, diagnostic preview vs verified draft | W5 | `qa-verifier.ts`, `editing-engine.ts:459`, `edit-mode-e7.test.ts` (`4/4`) | `VERIFIED` |
| `EM-013` | E8 / §17–18 / §32 | Strict chat-based editing (no manual drag/trim/keyframe primary workflow), timeline selection targeting, multi-select compatibility, proposals, validation, confirmation, undo/redo, revisions | W6 | `selective-edit.ts`, `edit-mode-e8.test.ts` (`5/7` — **FAIL** stale signature + mock gap) | `IMPLEMENTED` |
| `EM-014` | E9 / §21 | Edit processing DAG, SHA-256 node fingerprints, cache validation, invalidation diff, selective reprocessing | W6 | `edit-dag.ts`, `edit-mode-e9.test.ts` (`8/8`) | `VERIFIED` |
| `EM-015` | E10 / §19 | Best-take selection, beat-sync (estimate), smart reframing, audio ducking, long→Shorts, unused footage, scene replacement, supported effects/object limits | W7 | `intelligence-engine.ts`, `edit-mode-e10.test.ts` (`6/8` — **FAIL** `choppy_cuts` + `content_hash` mock) | `IMPLEMENTED` |
| `EM-016` | E11 / §25 / §30 | 9-platform versioned export profiles, non-stretch adaptation, safe zones, batch exports, export QA, history, worker lease recovery, cancel/retry | W7 | `timeline-exports.ts`, `worker-reliability.ts`, `edit-mode-e11.test.ts` (`6/6`), `edit-mode-full-pipeline.test.ts` (`1/1`) | `VERIFIED` |
| `EM-017` | §27 | Credits, resource estimation, storage quota disclosure (commercial pricing hold active: `BILLING_COMMERCIAL_CONFIGURED=false`) | W7 | `server/lib/credits.ts`, `access.ts` | `BLOCKED` |
| `EM-018` | §29 / §36.28 | Tenant isolation, PG16 `ENABLE`+`FORCE RLS` on `em_*` tables, private signed URLs, OWASP ASVS L2, prompt-injection defense | W1–W7 | `020/021_edit_mode_*.sql`, `edit-mode-pg16-rls.test.ts` (`1/1`), `security-slice.mjs` (`EXIT=0`) | `VERIFIED` |
| `EM-019` | §36.22 / GenUI | Schema-validated artifacts, registry, allowlisted action IDs, XSS plain-text fallback, in-place updates by id+rev | W1–W7 | `src/claude-shell/generative-ui/`, `generative-ui-unit.test.ts` (`17/17`) | `VERIFIED` |

### Final Phase W7 Traceability Status Totals (`58` total rows: `39` Wireframe + `19` `EDITMODE.md`)
- `VERIFIED`: **40** *(+2 from W6: `WS-030`, `WS-035`; all `13` left-nav views, `10` dock tabs, `4` right tabs, and `11` top-bar controls implemented with zero placeholders; multi-viewport `1440`/`768`/`390px` `overflow: 0`)*
- `IMPLEMENTED`: **12** *(`WS-007, 009, 010, 014, 015, 016, 019, 023, 024` + `EM-008, 013, 015` — pending optional approvals below)*
- `PLANNED`: **0**
- `BLOCKED`: **6** *(`WS-011` Save checkpoint API, `WS-012` / `EM-011` cloud render worker unconfigured, `WS-013` / `EM-017` billing hold, `EM-005` STT keys unconfigured)*
- `IN_PROGRESS` / `ACCEPTED` / `DEFERRED`: **0**
- **Total:** `40 + 12 + 0 + 6 = 58`

### Phase W4 Agent Registry Reconciliation (`EDIT_AGENT_REGISTRY` vs `EDITMODE.md` §12)
Both define `15` bounded roles; `server/lib/edit-mode/agents.ts` was kept untouched (additive only):
| `EDITMODE.md` §12 Role | Existing `EDIT_AGENT_REGISTRY` Mapping |
|---|---|
| 1. Master Edit Orchestrator | `EditOrchestrator` |
| 2. Footage Intelligence Agent | `FootageInspectorAgent` (+ `TranscriptIndexerAgent`) |
| 3. Reference Style Analyst | `ReferenceStyleAnalyst` (+ `StyleRecipeSynthesizer`) |
| 4. Edit Director | `EditDirectorAgent` |
| 5. Story Editor | `EditBriefPlanner` + `EditIntentAnalyst` |
| 6. Shot Selection Agent | `EditDirectorAgent` / `SelectiveEditPlannerAgent` |
| 7. B-roll Matching Agent | `BRollMatcherAgent` |
| 8. Camera and Motion Analyst | *Merged into* `FootageInspectorAgent` |
| 9. Colour Director | *Merged into* `ReferenceStyleAnalyst` / `StyleRecipeSynthesizer` |
| 10. Audio Director | `AudioMixPlannerAgent` |
| 11. SFX Designer | *Merged into* `AudioMixPlannerAgent` |
| 12. Caption Director | `CaptionTimingAgent` |
| 13. Continuity Agent | *Merged into* `EditorialQAAgent` |
| 14. Dependency Agent | *Deterministic* `edit-dag.ts` + `SelectiveEditPlannerAgent` |
| 15. Edit QA Agent | `TechnicalQAAgent` + `EditorialQAAgent` |

### Open Backend Bugs / Gaps Awaiting Approval (Not Modified)
1. **`server/lib/refs.ts:51` (`extractFrames`):** Hardcodes `fps=${Math.max(0.05, count / 60)}` (`0.2` fps for `count=12`). Reference videos shorter than ~5s fail `POST /api/edit/styles/analyze` with HTTP `500` (`no frames found`).
2. **`server/lib/edit-mode/reference-styles.ts:532-537` (`applyStyleRecipeToProjectTx`):** Sets `em_style_recipes.project_id = proj.id` without storing a single active recipe pointer on `projects` or updating `em_editing_briefs`, so `StylesPanel`'s `Active` badge stays off when no brief exists yet.
3. **`Brand Assets` (`WS-024`):** Uses `em_project_media` roles (`logo_watermark`, `font_file`, `image_graphic`); no standalone Edit Mode brand colours/rules table exists.
4. **Resolved in W5:** `StoryboardPanel.tsx` now checks `latestApproval.approval_status === 'approved'`; `MediaPanel.tsx` now reads `latestJob.downloadUrl` (matching `GET /jobs` at `edit-mode-studio.ts:789`) instead of `output_url`, and enforces `status === 'verified_draft' && qa_passed`.
5. **Minor observation in W5 E2E:** `verify_w5_execution_qa.mts` clicked `Analyze Footage` (`POST /media/analyze` returned `200`) and `ProcessingDock` honestly displayed `0 ready · 0 pending · 1 failed` for that synthetic run's per-item status — worth checking why `analyze-media` flagged 1 failure inside HTTP `200` on `primary_exec.mp4` during W6/W7 testing.
6. **Resolved in W4:** `WorkspaceStatusBar.tsx` right-edge clipping at `1440px` is fixed (`statusBarOverflowPx: 0`).

---

## 4. Renderer Capability Table (Code-Verified Evidence)

| Capability | Status | Exact Evidence |
|---|---|---|
| Trim / extract / concat | **SUPPORTED** | `director-storyboard.ts:9` (`trim`, `concat`), `editing-engine.ts:275` |
| Reframing / crop | **SUPPORTED (4 modes)** | `intelligence-engine.ts:10–15`: `letterbox`, `smart_crop_center`, `subject_left`, `subject_right` (`editing-engine.ts:217–225`) |
| B-roll overlay | **SUPPORTED (`cutaway` / `pip`)** | `editing-engine.ts:244–254` |
| Speed adjustment | **SUPPORTED (`0.5×–2.0×`)** | `director-storyboard.ts:12–13`, `editing-engine.ts:172,206` (`setpts`/`atempo`) |
| Camera motion (synthetic) | **SUPPORTED (`static`, `zoom_in`, `zoom_out`, `pan_left`, `pan_right`)** | `editing-engine.ts:132–163` (`zoompan`, `scale`+`crop`) |
| Color grading (`eq`) | **SUPPORTED** | `editing-engine.ts:200–204,239` (brightness, contrast, saturation, vignette) |
| Effect presets | **SUPPORTED (5 presets only)** | `intelligence-engine.ts:17–23`: `none`, `cinematic_warm`, `cool_contrast`, `soft_glow`, `film_grain` |
| Blur / masks / freeze-frame / object tracking / rotoscoping | **UNSUPPORTED** | Absent from `editing-engine.ts` & `director-storyboard.ts`; must render unavailable with reason |
| Transitions | **SUPPORTED (`cut`, `crossfade`, `slide`, `wipe`)** | `editing-engine.ts:286,334–340` (`xfade`/`acrossfade`, 2–16 shots) |
| Audio mix / ducking / loudness | **SUPPORTED** | `editing-engine.ts:374–426` (`sidechaincompress`, `amix`, `loudnorm` EBU R128), `intelligence-engine.ts:25–29` (`subtle -10dB`, `balanced -16dB`, `aggressive -22dB`) |
| Beat detection | **SUPPORTED (estimate only)** | `intelligence-engine.ts:367,457` (`detectAudioBeatsFromBuffer` / `analyzeAudioBeatsOutsideTx`) |
| Caption burn-in | **SUPPORTED (single-line banner PNG)** | `render_caption_overlay.py:1–48` (`PIL`, max 120 chars, lower-third 78% Y) — word-level kinetic highlight burn-in NOT yet supported |
| Graphics / watermark overlay | **PARTIAL** | Watermark overlay supported on export (`worker-reliability.ts:31–36`); arbitrary lower-thirds/callouts/CTA templates NOT yet registered in `editing-engine.ts` |
| Platform exports (9 targets) | **SUPPORTED (config-driven `2026.1`)** | `timeline-exports.ts:124–232`: `youtube`, `youtube_shorts`, `instagram_reels`, `tiktok`, `facebook`, `linkedin`, `pinterest`, `snapchat`, `x` |
| Shot-frame card fallback | **SUPPORTED (code-driven PNG)** | `render_shots.py:1–199` (PIL deterministic frames; no AI video-gen) |
| Production cloud worker | **BLOCKED (`false`)** | `render-capability.ts`, `server/worker.ts:31`, `server/index.ts:153` |

---

## 5. Reuse vs New Foundations

**Reused As-Is (Zero Refactoring):**
- **Backend DB & API:** All `19` `em_*` tables (`020_edit_mode_foundation.sql`, `021_edit_mode_execution.sql`), all `11` routes in `server/routes/edit-mode.ts` + `40` routes in `server/routes/edit-mode-studio.ts`, `server/routes/projects.ts` (`PATCH`, `archive`, `duplicate`, `DELETE`), `server/routes/render.ts` (`/api/usage`, `/api/dashboard`), `server/lib/edit-mode/*`.
- **Frontend Clients & Controllers:** `src/lib/edit-mode-api.ts` (`editModeApi`, `editStudioApi`), `src/claude-shell/components/workspace/useEditWorkspace.ts`, `src/claude-shell/components/workspace/timelineAdapter.ts` (read-only consumption).
- **Generative UI Components (12 Edit types):** `ProjectPickerArtifact`, `MediaIntakeArtifact`, `FootageAnalysisArtifact`, `MediaSearchArtifact`, `EditStyleRecipeArtifact`, `EditPlanArtifact`, `EditStoryboardArtifact`, `EditExecutionArtifact`, `EditQaPreviewArtifact`, `EditTimelineProposalsArtifact`, `EditIntelligenceArtifact`, `EditExportsArtifact` + `GenerativeArtifactRenderer` / `registry.ts`.
- **Shared Shell Components:** `<Composer />`, `<MessageList />`, `<FramoraLogo />`, `<SettingsModal />`, existing `theme.css` tokens (`--panel-gutter`, `--panel-radius`, `--cc-*`).

**New Files Planned (strictly inside `src/claude-shell/edit-workspace/`):**
- `featureFlag.ts`, `editSessionStore.ts`, `EditWorkspaceToggle.tsx`, `EditWorkspaceShell.tsx`, `WorkspaceTopBar.tsx`, `WorkspaceLeftNav.tsx`, `WorkspaceDock.tsx`, `WorkspaceRightPanel.tsx`, `WorkspaceStatusBar.tsx`, `WorkspaceComposerEmbed.tsx` (W1)
- `dock/EditWorkspaceTimeline.tsx` (selection-only — never edits media; avoids mutating existing `MultiTrackTimeline.tsx`, which currently marks `em_tracks` `isEditable: true` at `timelineAdapter.ts:521`!)
- `panels/*.tsx` (W2–W7) wrapping existing Edit GenUI components with workspace chrome, empty/loading/error/stale/permission states.

---

## 6. Proposed Existing-File Integration Points (Minimal Additive Only)

1. **`src/claude-shell/ClaudeCodeShell.tsx`** *(~25–35 lines added)*:
   - Read `isEditWorkspaceEnabled()` feature flag.
   - Maintain per-project `workspaceView` preference (`'chat' | 'workspace'`, remembered via `localStorage` key `framora.editWorkspace.view.<projectId>`).
   - Mount `<EditWorkspaceToggle />` top-right inside `<main data-testid="unified-chat-main">` when `resolvedComposerMode === 'edit' && Boolean(activeSession.projectId) && !showEmptyCentered`.
   - Render `<EditWorkspaceShell />` as a sibling inside `<main>` while keeping `<section data-testid="conversation-region">` mounted with CSS `hidden` (`display: none`) so scroll, draft text, attachments, and pending proposals remain intact.
   - Bind shared `selectionContext` / `setSelectionContext` and `editController` into `editSessionStore`.
2. **`.env.example`** *(optional 2 lines added)*: document `VITE_EDIT_WORKSPACE_ENABLED=true`.
3. **NOT modified in W1:** `Sidebar.tsx`, `TopBar.tsx`, `Composer.tsx`, `MessageList.tsx`, `theme.css`, `src/App.tsx`, `server/*`, `server/migrations/*`, `registry.ts`.

---

## 7. Phase 0 Baseline Test & Screenshot Results

### Automated Checks Executed (`2026-12-21`, `NODE_ENV=test`, `VISTOON_TEST_ISOLATED=1`, `PLANNER_ALLOW_DETERMINISTIC=true`)
- `tsc --noEmit -p tsconfig.json` -> **`EXIT=0`** (`0` errors)
- `tsc --noEmit -p tsconfig.server.json` (`server/` filter) -> **`0` errors in `server/`**
- `node scripts/check-design.js` -> **`EXIT=0`** (`0` violations across `35` active files; excludes `111` files in `src/claude-shell/`)
- `node --import tsx tests/security-slice.mjs` -> **`EXIT=0`** (`PASS`)
- `tests/edit-mode-e1.test.ts` -> **`EXIT=0`** (`8 passed, 0 failed`, `6.8s`)
- `tests/edit-mode-e2.test.ts` -> **`EXIT=0`** (`7 passed, 0 failed`, `6.7s`)
- `tests/edit-mode-e3.test.ts` -> **`EXIT=0`** (`7 passed, 0 failed`, `6.5s`)
- `tests/edit-mode-e4.test.ts` -> **`EXIT=0`** (`6 passed, 0 failed`, `6.6s`)
- `tests/edit-mode-e5.test.ts` -> **`EXIT=0`** (`6 passed, 0 failed`, `6.6s`)
- `tests/edit-mode-e6.test.ts` -> **`EXIT=0`** (`9 passed, 0 failed`, `6.5s`)
- `tests/edit-mode-e7.test.ts` -> **`EXIT=0`** (`4 passed, 0 failed`, `6.5s`)
- `tests/edit-mode-e8.test.ts` -> **`EXIT=1`** (`5/7`: stale `classifyEditPrompt(..., boolean)` + missing `em_media_assets` mock)
- `tests/edit-mode-e9.test.ts` -> **`EXIT=0`** (`8 passed, 0 failed`, `6.4s`)
- `tests/edit-mode-e10.test.ts` -> **`EXIT=1`** (`6/8`: `!choppy_cuts` + missing `content_hash` mock)
- `tests/edit-mode-e11.test.ts` -> **`EXIT=0`** (`6 passed, 0 failed`, `7.0s`)
- `tests/edit-mode-pg16-rls.test.ts` -> **`EXIT=0`** (`1/1 pass`, `22.9s`)
- `tests/edit-mode-full-pipeline.test.ts` -> **`EXIT=0`** (`1/1 pass`, `41.9s`)
- `tests/generative-ui-unit.test.ts` -> **`EXIT=0`** (`17/17 pass`, `8.0s`)

### Baseline Screenshots Captured (`docs/screenshots/edit-workspace-baseline/`, Chromium, `pageErrors: []`, `editChatPostStatus=201`)
- `landing-1440.png`, `landing-390.png`
- `edit-empty-1440.png`, `edit-empty-1024.png`, `edit-empty-768.png`, `edit-empty-390.png`
- `edit-chat-1440.png`, `edit-chat-1024.png`, `edit-chat-768.png`, `edit-chat-390.png`

---

## 8. Risks & Open Questions Requiring Approval Before Phase W1

1. **Unattached Wireframe PNGs:** Wireframe images were not attached in this turn; layout design relies on the prompt's text structure. Please upload PNGs if visual layout fidelity differs from the text.
2. **Exact Toggle Location:** The prompt states *"top right of the Edit Mode chat content area, inside the existing content panel (where the project row and window controls sit). Do not modify the app top bar or sidebar."* In the current DOM (`TopBar.tsx` sits *above* `<main className="framora-inset-panel">`). To keep `TopBar.tsx` 100% untouched, we propose mounting the toggle at the top-right **inside `<main>`** (`conversation-region` header row). Please confirm this or approve a 1-slot addition inside `TopBar.tsx`.
3. **Keyboard Shortcut Proposal:** Only `Cmd/Ctrl+K`, `Cmd/Ctrl+B`, `Cmd/Ctrl+Enter`, and `Escape` are bound in `src/claude-shell/`. `Alt+W` or `Ctrl+Shift+E` appear free; per instruction, **none will be added** until you approve one.
4. **Missing Backend APIs for Top Bar / Status Bar:**
   - No `notifications` table or API exists (`WS-014`). Proposed: render in-session real event log (from job/analysis/QA state changes) and disclose "Session events only — persistent notification API not built yet".
   - No named checkpoint `Save` endpoint exists separately from revision creation (`WS-011`). Proposed: render `Save` disabled with tooltip explaining why in W1 until W4/W6 adds it.
   - No dedicated `GET /api/credits/balance` or Edit-scoped `storageQuotaBytes` endpoint exists on `editModeApi` (`GET /api/usage` & `GET /api/dashboard` exist; `BILLING_COMMERCIAL_CONFIGURED=false`). Proposed: display real data from `/api/dashboard` where available and disable unconfigured actions with exact reasons.
   - No standalone `Brand Assets` table exists for Edit Mode (`WS-024`; media roles exist in `em_project_media`). Should `Brand Assets` reuse `cm_brand_profiles` (read-only cross-mode) or stay scoped to `em_project_media` roles (`logo_watermark`, `font_file`, `image_graphic`)?
5. **`Composer` Compact Width (`320px` right rail):** Existing `<Composer />` already adapts responsively to container width (verified on `390px` screenshot `edit-chat-390.png`!). We will reuse `<Composer />` untouched first; if `320px` needs tighter spacing, we will ask before adding any optional `compact` prop.
6. **Existing Unrelated Test Failures (`edit-mode-e8`, `edit-mode-e10`):** Should we leave them untouched until W6/W7 or fix their stale test signatures/mocks in Phase W6/W7?
7. **Note on `docs/EDITMODE.md`:** Repo copy has `Appendix D` (`27` extra lines) compared to the attached copy. Confirm whether both should remain as-is.
8. **Note on `AGENTS` Count:** `EDIT_AGENT_REGISTRY` implements `15` bounded agents (`agents.ts:62–78`), whereas `EDITMODE.md` Part II §11 names additional specialized roles (`Continuity`, `Camera & Motion Analyst`, `Colour Director`, `SFX Designer`, `Dependency`). Proposed: map/extend cleanly in Phase W4 without altering existing working agent names.
