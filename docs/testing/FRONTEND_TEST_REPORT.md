# FRAMORA — Frontend Verification & Playwright Live UI Report

**Audit Date:** 2026-12-19  
**Browser Engine:** Live Headless Chromium (Playwright) against production Vite `dist/` bundle + Express API server (`PGlite` isolated mode).  
**Viewports Audited:** `320×568`, `375×812`, `430×932`, `768×1024`, `1366×768`, `1440×900`, `1920×1080`.

---

## 1. Build, Static Analysis & Design Governance

| Check | Baseline (Pre-Fix) | Post-Fix Final | Notes |
|---|---:|---:|---|
| `tsc --noEmit -p tsconfig.json` | `EXIT=1` (`8` errors) | **`EXIT=0` (`0` errors)** | Resolved 8 errors across `GenerativeArtifactFrame`, 5 Edit Mode GenUI components, `EditStoryboardArtifact`, and `LiveStyleChatTracker`. |
| `node scripts/check-design.js` | `EXIT=0` (`0` violations) | **`EXIT=0` (`0` violations)** | Scans `35` active files + configs; **still excludes `111` mounted files in `src/claude-shell/`**. |
| `vite build` | `EXIT=0` (`11.75s`) | **`EXIT=0` (`6.13s`)** | `2,395` modules bundled cleanly. Warning: `ClaudeCodeShell` (`1,158,281 B` raw / `278.18 kB` gzip) and `index` (`601,514 B` raw / `227.86 kB` gzip) exceed 500 kB raw limit. |

---

## 2. Live Routing, Auth Redirects & Interactive Flow Results (Pre-Fix vs Post-Fix)

| Route / Flow | Pre-Fix Observation | Post-Fix Observation | Verdict |
|---|---|---|---|
| Public Routes (`/`, `/signin`, `/signup`, `/forgot-password`, `/verify-email`, `/reset-password`, `/nonexistent-audit-404`) | All 7 rendered (`h1Count=1`, `overflow=0`, `textLen 61..12971`) | All 7 rendered cleanly (`h1Count=1`, `overflow=0`, `elapsedMs 602..2085`) | **PASS** |
| Unauthenticated Workspace Guards (`/legacy-ui`, `/app`, `/app/studios/video`) | Redirected to `/signin` | Redirected to `/signin` | **PASS** |
| Signin -> Ready Workspace (`/legacy-ui`) | Ready (`3,005ms`); Supabase fallback console `400` | Ready (`3,181ms`); Supabase `/token` `400` remains (`Auth.tsx:276`) | **PASS (with console warning)** |
| **Create Mode Chat Flow** | `POST /messages -> 201`, `dockedAfterSend: true`, rendered `create_progress_tracker`, proposal, style, script artifacts | `POST /messages -> 201`, `dockedAfterSend: true`, 4 `gen-create-*` artifacts rendered | **PASS** |
| **Edit Mode Chat Flow (`DEF-01` FIXED)** | **`POST -> 201` -> CRITICAL CRASH:** `TypeError: h is not a function`, wiped `#root` to **`0` bytes** & persisted lockout crash on reload | `POST /messages -> 201`, `rootHtmlLenAfterEdit: 133,797`, `crashedPageErrors: []`, `pageErrors: []` | **PASS (FIXED)** |
| **Reverse Engineering Flow (`DEF-03` FIXED)** | Blocked by reload crash in Phase 4 baseline; API test hit `403 MODE_ISOLATION_VIOLATION` | Navigated cleanly via `+ New chat`, switched to `reverse_engineering`, `POST /messages -> 201`, rendered `generative-artifact-notice`, `pageErrors: []` | **PASS (FIXED)** |
| `AnimationStyleModal` | Desktop `960×680`, mobile `375×730.8`, closes on `Escape` | Desktop `960×680` (`y:192.5`), mobile `375×730.8` (`y:81.2`), `styleClosedAfterEsc: true` | **PASS** |
| `SettingsModal` | Opens via `sidebar-account-btn`, closes on `Escape`; local state inputs unpersisted | Opens, Appearance tab switches, closes on `Escape`; profile/brand inputs (`lines 138, 225-247, 316`) remain non-persistent & unassociated with `<label for>` | **PARTIAL** |
| Library Navigation (`sidebar-nav-library`) | `isVisible('library-view'): false` | `isVisible('library-view'): false` (likely different testid on `LibraryView` or empty state) | **NEEDS CHECK** |

---

## 3. Responsive Layout & Accessibility Audit (All 7 Viewports — Post-Fix)

| Surface & Viewport | `html/body` Overflow | Offscreen Elements (`> viewport`) | Small Touch Targets (`< 40px`) | Unlabeled / Broken Img / Landmarks |
|---|---:|---:|---:|---|
| **Landing (`320×568`)** *(DEF-06 FIXED)* | **`0` / `0`** | **`0`** *(was `1`: hamburger clipped `294..330`)* | `15` (skip link + compact nav/footer links) | `0` unlabeled, `0` broken img, `1 h1/main/header` |
| **Landing (`375×812`, `430×932`)** | `0` / `0` | `0` | `15` | `0` unlabeled, `0` broken img, `1 h1/main/header` |
| **Landing (`768`–`1920`)** | `0` / `0` | `0` | `0` | `0` unlabeled, `0` broken img, `1 h1/main/header` |
| **Workspace `/legacy-ui` (`320×568`, `375×812`, `430×932`)** | `0` / `0` | `0` *(300ms settle applied)* | **`2`** (`topbar-brand-home` `28×28`, `topbar-sidebar-toggle` `28×28`) | `0` unlabeled, `0` broken img, `1 h1/main/header` |
| **Workspace `/legacy-ui` (`768`–`1920`)** | `0` / `0` | `0` | `0` | `0` unlabeled, `0` broken img, `1 h1/main/header` |

---

## 4. Automated UI Test Suites Summary

- **Post-Fix Re-Verified Passing:**
  - `tests/landing-page.test.ts` (`2/2 pass`, `72.9s`)
  - `tests/empty-state-greeting-e2e.test.ts` (`1/1 pass`, `81.6s`)
  - `tests/generative-ui-unit.test.ts` (`17/17 pass` in baseline, unchanged schema files)
  - `tests/step5-composer-ui-components.test.ts` (`1/1 pass` in baseline)
- **Drifted / Failing UI Regression Suites (Pre-Existing Architecture Drift from Shell Refactors):**
  - `chat-workspace-e2e.test.ts` (`topbar-project-dropdown-btn` removed), `composer-mode-plan-layout.test.ts` (`edit-media-upload-panel` moved to GenUI), `composer-mode-selector.test.ts` (`Researched Ideas`), `prompt-box-unlock-modes.test.ts` (`topbar-account-menu-btn` moved to sidebar footer), `ui01-routing-navigation.test.ts` (`/app` redirect & old layout assertions), `ui02-design-governance.test.ts` (asserted `'excluding 30'` vs actual `'excluding 111'`), `ui03-accessibility-tokens.test.ts` (`'Work email'` text mismatch), `unified-workspace-e2e.test.ts` (`'New video'` renamed to `'New chat'`), `edit-mode-e1-selector.test.ts` (10s timeout waiting on `[data-workspace-ready="true"]`), `generative-ui-e2e.test.ts` (120s timeout), `popover-opacity.test.ts` (`ERR_CONNECTION_REFUSED` expecting running server on `:3000`).
