# W5 Manual Screen-Reader Accessibility Test Script (NVDA, VoiceOver, JAWS)

**Status:** **`UNVERIFIED`** (Written and ready for human execution; stays `UNVERIFIED` until a person runs and records results on Windows NVDA/JAWS and macOS VoiceOver).  
**Scope:** FRAMORA Light-Only Public & Auth Routes (`/`, `/signin`, `/signup`) and Unified Chat Studio (`/legacy-ui` / Desktop WebView).  
**Accessibility Target:** WCAG 2.2 AA (`NFR-009`).

---

## 1. Test Environment Matrix

| Tester | Screen Reader | Browser / Shell | OS | Status |
|---|---|---|---|---|
| Human Tester 1 | **NVDA** (latest stable) | Google Chrome / Edge (or FRAMORA Desktop WebView2) | Windows 10/11 | `UNVERIFIED` |
| Human Tester 2 | **JAWS** (latest stable) | Google Chrome / Edge | Windows 10/11 | `UNVERIFIED` |
| Human Tester 3 | **VoiceOver** (`Cmd+F5`) | Safari / Chrome | macOS | `UNVERIFIED` |

### Preparation Checklist
- Start FRAMORA cleanly (local dev/staging test account with verified email; never use production customer data).
- Turn off visual mouse assistance; use keyboard only (`Tab`, `Shift+Tab`, `Enter`, `Space`, `ArrowLeft`/`ArrowRight`/`ArrowUp`/`ArrowDown`, `Escape`).
- For NVDA/JAWS: verify Browse Mode vs Focus/Forms Mode announcements cleanly when entering `<textarea>` and `<select>`.
- For VoiceOver: enable `Quick Nav` test (`Left+Right`) and `VO+Arrow` rotor checks (`Landmarks`, `Headings`, `Form Controls`, `Buttons`).

---

## 2. Step-by-Step Verification Script

### Scenario SR-01 — Public Landing (`/`) Landmarks, Headings & Theme Integrity
1. Navigate to `/` and let page finish loading.
2. Open Headings list (NVDA: `NVDA+F7` -> Headings; JAWS: `Ins+F6`; VoiceOver: `VO+U` -> Headings).
   - **Expected:** Exactly one `<h1>`, logical `<h2>`/`<h3>` hierarchy without skipped levels.
3. Open Landmarks list (`NVDA+F7` -> Elements List -> Landmarks; JAWS: `Ins+Ctrl+R`; VO: `VO+U` -> Landmarks).
   - **Expected:** `<header>` / banner, `<main>`, `<nav>`, and `<footer>` present and uniquely labeled where repeated.
4. `Tab` through header links, hero CTAs (`Start creating`, `Sign in`), and interactive hero preview tabs.
   - **Expected:** Every control has a clear accessible name, visible focus indicator, and no dark-mode toggle or decorative icon noise (`aria-hidden="true"` on decorative SVGs).

### Scenario SR-02 — Sign In & Sign Up (`/signin`, `/signup`) Form Errors & Announcements
1. Navigate to `/signin`.
2. Verify all inputs (`Email`, `Password`) announce explicit `<label>` associations (not placeholder-only).
3. Submit an empty or invalid form with `Enter`.
   - **Expected:** Validation/API error banner has `role="alert"` or `aria-live="assertive"` / `"polite"`, screen reader announces the exact error message automatically, and focus either moves to the first invalid control or stays predictable.
4. Repeat on `/signup` and check password visibility toggle (`aria-label` + `aria-pressed` state change announced).

### Scenario SR-03 — Workspace Chrome, Sidebar Drawer & Keyboard Navigation (`/legacy-ui`)
1. Sign in and land on `/legacy-ui`.
2. Verify initial focus / greeting heading (`new-chat-greeting`) announces `"Morning/Afternoon/Evening, <Name>"` cleanly without unannounced modal steals.
3. Test desktop sidebar toggle button and `Ctrl+B` / `Cmd+B`:
   - **Expected:** Button announces `"Toggle sidebar"` / `"Expand sidebar"` / `"Collapse sidebar"` and `aria-expanded` reflects live state.
4. Resize viewport to mobile (`390x844`) and activate `"Open navigation"` (`menu` button):
   - **Expected:** Slide-over drawer opens with `role="dialog"` / `aria-modal="true"`, focus moves inside the drawer, background scrolling/tabbing is trapped, and pressing `Escape` closes the drawer and **returns focus to the trigger button**.
5. Open Command Palette (`Ctrl+K` / `Cmd+K`):
   - **Expected:** Dialog announces title/search input (`role="dialog"`), `ArrowUp`/`ArrowDown` moves selection (`aria-activedescendant` or roving focus), and `Escape` closes and returns focus.

### Scenario SR-04 — Composer, Mode Switcher, Popovers & File Attachment (`+`)
1. Focus the message `<textarea>` (`Describe what you want FRAMORA to do...`).
   - **Expected:** Announces accessible label/placeholder cleanly.
2. `Tab` to the mode segmented switch (`Create`, `Edit`, `Reverse`):
   - **Expected:** Container exposes `role="radiogroup"` (or `tablist`) with `aria-checked`/`aria-selected`; `ArrowLeft`/`ArrowRight` moves between modes without triggering renders; switching mode announces the persisted system mode-change notice cleanly (`aria-live="polite"`).
3. Activate `+` Attach, Style selector, and Model selector popovers:
   - **Expected:** Popover opens with `aria-expanded="true"`, list options announce names and active states, `Escape` closes the popover and returns focus to its trigger button (never leaving focus lost on `document.body`).
4. Attach a test asset via `+`:
   - **Expected:** Attachment chip announces filename, removal button (`Remove <filename>`), and explicit rights-confirmation toggle (if Create Mode).

### Scenario SR-05 — Streaming Turn, `Escape` Interrupt & Live Regions
1. Send a prompt in Create or Edit mode.
2. During streaming/progress:
   - **Expected:** Live status/progress updates announce politely without spamming every token (`aria-live="polite"` on status summaries, not raw character-by-character token deltas).
3. Press `Escape` or activate Cancel during an active run:
   - **Expected:** Run stops cleanly and screen reader announces cancellation/ready state.

### Scenario SR-06 — Generative UI Artifacts, Selection Chips & Hash-Bound Approvals
1. Navigate to an `OptionPickerArtifact` (`role="listbox"`, `aria-multiselectable="true"`) or `SelectionOnlyCatalog` list (`scene_selector`, `asset_selector`, `timeline_selector`):
   - **Expected:** Keyboard arrows / `Space` / `Enter` toggle selection, `aria-selected` updates, and the Composer selection chip appears and announces `"<N> selected"` with an accessible remove button.
2. Navigate to an `approval_gate` (`InlineApprovalCard`):
   - **Expected:** Card announces action summary, bound revision ID, truncated content hash, estimated cost label (`Estimate`), and numbered options (`1 Approve`, `2 Reject`); pressing shortcut `1` (when card active / unfocused input) or activating `Approve` updates status cleanly without losing keyboard focus.
3. Navigate to `preview_player` / `CreateVideoPreviewArtifact`:
   - **Expected:** Native `<video controls>` / `<audio controls>` have accessible Play/Pause/Seek/Volume controls and time-jump marker buttons announce timestamps.
4. Check `SettingsModal`:
   - **Expected:** Every input (`Display Name`, `Brand`, switches, checkboxes) has a bound `<label for="...">` (note historical `PRODUCTION_READINESS_SCORECARD.md` flag to verify `SettingsModal` labels during testing).

### Scenario SR-07 — Reduced Motion & High Contrast / 200% Zoom
1. Enable OS **Reduce Motion** (`prefers-reduced-motion: reduce`) and **200% Browser Zoom**.
   - **Expected:** No spinning/pulsing animations override reduced motion, no clipped buttons or overlapping dialogs, and zero horizontal scrolling at 1280px@200% (`320px` CSS equivalent check).

---

## 3. Recording Template (Fill Out Per Run)

| Scenario | NVDA Result | JAWS Result | VoiceOver Result | Defect / Notes |
|---|---|---|---|---|
| SR-01 Landing | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | |
| SR-02 Auth Forms | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | |
| SR-03 Shell & Drawers | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | |
| SR-04 Composer & Mode Switch | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | |
| SR-05 Streaming & Esc Cancel | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | |
| SR-06 Artifacts & Approvals | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | |
| SR-07 Zoom & Reduced Motion | `UNVERIFIED` | `UNVERIFIED` | `UNVERIFIED` | |
