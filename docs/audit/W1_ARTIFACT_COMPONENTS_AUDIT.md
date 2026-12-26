# W1 Audit — 24 Older Inline-Form Create / Edit / RE Artifact Components

**Date:** 2026-12-26  
**Status:** Audit complete — **awaiting owner decision** (no UI conversions or deletions performed).  
**Scope:** All components under `src/claude-shell/generative-ui/components/` containing inline HTML form controls (`<input>`, `<textarea>`, `<select>`).

---

## 1. Executive Summary

- Out of **35** artifact view components in `src/claude-shell/generative-ui/components/` (plus 10 selection-only/read-only views in `catalog/SelectionOnlyCatalog.tsx`), **exactly 24** components contain `<input>`, `<textarea>`, or `<select>` elements.
- **Upload control status:** **0 of 35** components render `<input type="file">`, dropzones, or direct file-upload triggers. All file uploads were previously consolidated into the Composer `+` attach button (verified by `tests/artifact-catalog-policy.test.ts` and `CreateAssetLibraryArtifact.tsx`'s `asset-library-readonly-notice`, though `CreateAssetLibraryArtifact.tsx` still retains unused `fileInputRef` / `handleUploadFile` / `handleReplaceFile` dead code).
- **Architectural tension:**
  - The newer canonical catalog (`catalog/SelectionOnlyCatalog.tsx`, `OptionPickerArtifact.tsx`, `NoticeArtifact.tsx`, and read-only views like `CreateRenderMonitorArtifact.tsx`, `CreateVideoPreviewArtifact.tsx`, `EditExecutionArtifact.tsx`, `EditIntelligenceArtifact.tsx`) enforces **strict selection-only / read-only cards** (`0` inputs/textareas/selects).
  - The **24 inline-form components** duplicate or replace multi-step Studio UIs inside chat messages (some are complex interactive workspaces like script locking, timeline keyframing, or voiceover segment synthesis; others are tiny single-input search/filter/rename forms).

---

## 2. Inventory & Per-Group Analysis

### Group A — Create Mode Studio Artifacts (12 components)

| Component | Lines | Controls (`input`/`textarea`/`select`) | Current Role |
|---|---:|---|---|
| `CreateAssetLibraryArtifact.tsx` | 532 | 9 / 0 / 0 (`text`, `number`, `checkbox`) | Read-only 12-category asset filter + rights/checksum buttons + canonical character builder form (`upsert`, `continuity`, `approve`). Has dead leftover `fileInputRef` / `handleUploadFile` / `handleReplaceFile` refs. |
| `CreateBrandIntelligenceArtifact.tsx` | 471 | 4 / 0 / 2 (`text`, `url`) | Brand profile creation, niche select, public HTTPS URL source intake, field-level `verify`/`edit`/`reject` & approval. |
| `CreateCampaignBriefArtifact.tsx` | 236 | 5 / 1 / 2 (`text`, `number`) | Campaign brief fields (title, objective, niche, target audience, platform, ratio, duration, tone). |
| `CreateComposerProposalArtifact.tsx` | 212 | 1 / 0 / 0 (`checkbox`) | Dry-run composer patch diff preview + confirmation checkbox. |
| `CreateExportHubArtifact.tsx` | 267 | 0 / 0 / 1 | Platform multi-toggle + crop strategy `<select>` (`smart_center` vs `scale_pad`). |
| `CreateResearchHubArtifact.tsx` | 375 | 2 / 0 / 1 (`text`) | Topic/country discovery query form, idea lifecycle status filters, compare/schedule actions. |
| `CreateScriptStudioArtifact.tsx` | 522 | 2 / 1 / 0 (`text`, `checkbox`) | Segment multi-select checkboxes, segment lock toggles, inline Composer rewrite `<textarea>`, QA report, diff/restore, hash approval. |
| `CreateStoryboardStudioArtifact.tsx` | 808 | 4 / 1 / 3 (`text`, `number`) | Scene add/edit/reorder/split/merge, lock toggles, NL patch `<textarea>`, camera/transition `<select>`s. |
| `CreateTimelineEditorArtifact.tsx` | 579 | 4 / 0 / 2 (`text`, `number`) | Multi-track timeline ops, keyframe property/easing `<select>`s, Composer patch input, undo/redo/restore. |
| `CreateVisualProfileArtifact.tsx` | 490 | 7 / 1 / 1 (`text`, `number`, `checkbox`) | Visual direction mode (`faithful`/`enhanced_cinematic`/`original_framora`), unresolved-question inputs, palette/rules editors. |
| `CreateVoiceoverStudioArtifact.tsx` | 838 | 13 / 0 / 4 (`text`, `number`, `range`, `checkbox`) | Voice filters (language/accent/presentation), model capability sliders, pronunciation dictionary inputs, per-segment emotion/pause controls. |
| `CreateWritingStyleArtifact.tsx` | 326 | 3 / 1 / 2 (`text`, `number`) | 14-style catalog picker, hybrid mixer, reference sample `<textarea>`, duration calibration inputs. |

- **Recommendation for Group A (12 components):** **KEEP all 10 multi-field studio components** (`CreateAssetLibrary`, `CreateBrandIntelligence`, `CreateCampaignBrief`, `CreateResearchHub`, `CreateScriptStudio`, `CreateStoryboardStudio`, `CreateTimelineEditor`, `CreateVisualProfile`, `CreateVoiceoverStudio`, `CreateWritingStyle`); **CONVERT 2 thin 1-control cards** (`CreateExportHubArtifact` [1 `<select>` for `cropStrategy`], `CreateComposerProposalArtifact` [1 `<input type="checkbox">` for `rightsConfirmed`]) **OR KEEP all 12** depending on whether you want uniform thin-card cleanup (`16 KEEP + 8 CONVERT = 24`) or zero Create-mode churn (`18 KEEP + 6 CONVERT = 24`).
  - **Rationale:** The 10 rich Create studios (`CreateAssetLibrary`..`CreateWritingStyle`) have no standalone `/app/studios/*` pages left (redirected in `src/App.tsx`). Converting them into plain selection-only cards + text prompts would severely degrade precision editing. By contrast, `CreateExportHubArtifact` only embeds a 1-field `<select>` (`smart_center`/`scale_pad`) and `CreateComposerProposalArtifact` only embeds per-asset rights confirmation `<input type="checkbox">` rows — both can cleanly route through `option_picker` / `approval_gate` / Composer confirmation if uniform conversion of thin cards is desired.
  - **Quick hygiene (safe either way):** Remove the dead unused `fileInputRef` / `handleUploadFile` / `handleReplaceFile` code in `CreateAssetLibraryArtifact.tsx`.
  - **Effort:** **Low** (~0.5 day) to keep all 12 + clean dead refs; **Low–Medium** (~1 day) to convert the 2 thin Create cards; **High** (~3–5 dev-days) to convert all 12.
  - **Risk:** **High** UX regression risk if converting the 10 rich studios; **Low** risk to keep them or convert only the 2 thin cards (`CreateExportHubArtifact`, `CreateComposerProposalArtifact`).

### Group B — Edit Mode Artifacts (6 components)

| Component | Lines | Controls (`input`/`textarea`/`select`) | Current Role |
|---|---:|---|---|
| `EditExportsArtifact.tsx` | 277 | 0 / 0 / 1 | Platform selection + crop strategy `<select>` (`smart_center`/`scale_pad`). |
| `EditPlanArtifact.tsx` | 572 | 3 / 1 / 7 (`text`, `number`, `checkbox`) | 4-tab Edit Brief + cutaways + B-roll matching + audio balance `<select>`/`<textarea>` form. |
| `EditQaPreviewArtifact.tsx` | 375 | 1 / 0 / 1 (`text`) | Draft preview player + targeted change request input + approval/accept CTA. |
| `EditStoryboardArtifact.tsx` | 732 | 6 / 0 / 3 (`text`, `number`) | Sequence/scene/shot editor, lock toggles, shot timing/caption/transition edits, approval note. |
| `EditStyleRecipeArtifact.tsx` | 507 | 3 / 0 / 4 (`text`, `number`, `checkbox`) | Style recipe name, application mode, tempo/transition/LUFS/caption placement `<select>`/`<input>`. |
| `EditTimelineProposalsArtifact.tsx` | 528 | 2 / 0 / 0 (`text`, `checkbox`) | Timeline proposal diff viewer + selective execution toggles/notes. |

- **Recommendation for Group B (6 components):** **CONVERT 3 simple-picker/input cards (`EditExportsArtifact`, `EditQaPreviewArtifact`, `EditTimelineProposalsArtifact`) to `SelectionOnlyCatalog` patterns (`option_picker` + `preview_player` + `approval_gate` + Composer prompt); KEEP 3 structured editors (`EditPlanArtifact`, `EditStoryboardArtifact`, `EditStyleRecipeArtifact`) unless Edit Mode is consolidated onto Create Mode's shared editor.**
  - **Rationale:** `EditQaPreviewArtifact` duplicates `preview_player` + Composer prompt; `EditExportsArtifact` only adds a 1-field crop `<select>`; `EditTimelineProposalsArtifact` duplicates `approval_gate` / proposal diff. Meanwhile `EditPlan`, `EditStoryboard`, and `EditStyleRecipe` carry multi-field structured parameters tied to `edit-mode-e3..e8` workflows.
  - **Effort:** **Medium** (~1.5–2 dev-days) for the 3 simpler cards; **High** (~3 dev-days) for all 6.
  - **Risk:** **Medium** (requires updating `edit-mode-e*` and `generative-ui-unit` assertions and ensuring Composer prompt handles crop/revision-note parameters).

### Group C — Reverse Engineering & Shared Artifacts (6 components)

| Component | Lines | Controls (`input`/`textarea`/`select`) | Current Role |
|---|---:|---|---|
| `FootageAnalysisArtifact.tsx` | 428 | 0 / 1 / 2 | Transcript `<textarea>` paste + segment reclassification `<select>`s. |
| `MediaIntakeArtifact.tsx` | 349 | 0 / 0 / 1 | Per-asset media role `<select>` + rights confirmation / remove buttons (delegates upload to Composer `+`). |
| `MediaSearchArtifact.tsx` | 177 | 2 / 0 / 1 (`text`, `checkbox`) | Inline search query input, role `<select>`, best-take checkbox. |
| `ProjectPickerArtifact.tsx` | 162 | 1 / 0 / 1 (`text`) | Project list buttons + inline "Create New Edit Project" `<form>` (title + aspect ratio `<select>`). |
| `StyleArtifactCard.tsx` | 641 | 5 / 0 / 1 (`text`, `range`, `checkbox`) | Style metadata form (name, 2D/3D/2.5D, category, visibility, rights checkbox) + sample aspect/duration (`<input type="range">`) render controls. |
| `StyleLibraryArtifact.tsx` | 420 | 1 / 0 / 0 (`text`) | Template search/create name input + public catalog / personal template actions. |

- **Recommendation for Group C (6 components):** **CONVERT 3 (`ProjectPickerArtifact`, `MediaSearchArtifact`, `StyleLibraryArtifact`) to `SelectionOnlyCatalog` (`option_picker` / `result_list`) + Composer commands; KEEP 3 (`MediaIntakeArtifact`, `FootageAnalysisArtifact`, `StyleArtifactCard`) with bounded inline controls.**
  - **Rationale:**
    - `ProjectPickerArtifact` and `MediaSearchArtifact` overlap `option_picker` / `result_list` and Sidebar/TopBar project creation.
    - `MediaIntakeArtifact` needs a compact per-asset role `<select>` (`raw_footage`, `b_roll`, `voiceover`, etc.) and explicit `rightsConfirmed` toggle directly alongside uploaded assets.
    - `FootageAnalysisArtifact` needs the manual transcript/SRT `<textarea>` fallback when offline ASR (`faster_whisper`) is unavailable.
    - `StyleArtifactCard` drives the FRM-051 style metadata save, visibility attestation, and 10–30s sample aspect/duration render controls.
  - **Effort:** **Medium** (~1.5 dev-days) for the 3 recommended conversions; **Low** (~0.5 day) if kept as-is.
  - **Risk:** **Low–Medium** (ensure `reverse-engineering-mode.test.ts` and `edit-mode-e1/e2` tests align if `ProjectPicker` or `StyleLibrary` changes).

---

## 3. Decision Summary Matrix — Full 24 / 24 Accounting

> Note: Prior summary (`16 + 6 = 22`) inadvertently omitted the **2** Group A thin cards (`CreateExportHubArtifact.tsx`, `CreateComposerProposalArtifact.tsx`). Every one of the **24** inline-form components is explicitly accounted for below (`12 + 6 + 6 = 24`):

| Group | Total | KEEP (Rich Studio / Bounded Editors) | CONVERT (Thin Picker / Checkbox / Single-Input Cards) |
|---|---:|---|---|
| **A. Create Studio (`Create*`)** | **12** | **10:** `CreateAssetLibrary`, `CreateBrandIntelligence`, `CreateCampaignBrief`, `CreateResearchHub`, `CreateScriptStudio`, `CreateStoryboardStudio`, `CreateTimelineEditor`, `CreateVisualProfile`, `CreateVoiceoverStudio`, `CreateWritingStyle` | **2:** `CreateExportHubArtifact` (1 `<select>`), `CreateComposerProposalArtifact` (1 rights `<input type="checkbox">` pattern) |
| **B. Edit Studio (`Edit*`)** | **6** | **3:** `EditPlanArtifact`, `EditStoryboardArtifact`, `EditStyleRecipeArtifact` | **3:** `EditExportsArtifact`, `EditQaPreviewArtifact`, `EditTimelineProposalsArtifact` |
| **C. RE / Shared** | **6** | **3:** `MediaIntakeArtifact`, `FootageAnalysisArtifact`, `StyleArtifactCard` | **3:** `ProjectPickerArtifact`, `MediaSearchArtifact`, `StyleLibraryArtifact` |
| **Total** | **24** | **16** | **8** |

**Explicit Hybrid Options (Awaiting Your Final Confirmation):**
1. **Recommended Uniform Hybrid (`16 KEEP + 8 CONVERT = 24`, ~2.5–3 dev-days):** Keep all 16 rich editors (`10 Create + 3 Edit + 3 RE/Shared`), convert all 8 thin picker/input cards (`CreateExportHub`, `CreateComposerProposal`, `EditExports`, `EditQaPreview`, `EditTimelineProposals`, `ProjectPicker`, `MediaSearch`, `StyleLibrary`) to `SelectionOnlyCatalog` + Composer prompts, and delete dead upload refs in `CreateAssetLibraryArtifact.tsx`.
2. **Low-Churn Hybrid (`18 KEEP + 6 CONVERT = 24`, ~1.5–2 dev-days):** Keep all 12 `Create*` components untouched (+ `3 Edit + 3 RE/Shared`), convert only the 6 Edit/RE thin cards, and delete dead upload refs in `CreateAssetLibraryArtifact.tsx`.
3. **Keep All `24` (`24 KEEP + 0 CONVERT = 24`, ~0.5 day):** Keep all 24 as-is; remove only dead upload refs in `CreateAssetLibraryArtifact.tsx`.
4. **Strict Minimalism (`0 KEEP + 24 CONVERT = 24`, ~6–8 dev-days, High UX Risk):** Convert all 24 inline-form artifacts into pure read-only cards + chat commands.
