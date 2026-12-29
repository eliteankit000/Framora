# FRAMORA Desktop & Workspace License Audit (`LICENSE_AUDIT.md`)

**Date:** 2026-12-29  
**Branch:** `feat/desktop-step0-prep`  
**Scope:** Bundled Rust workspace crates (`Cargo.toml` / `cargo tree`), UI & server npm dependencies (`package.json`), and external Phase 2/3 video, audio, vision, and runtime tools.

> **Disclaimer:** Technical license inventory only — NOT formal legal advice or codec-patent clearance. Commercial distribution, patent pool licensing (H.264/HEVC/AAC), and final EULA/NOTICE generation still require owner legal review before release.

---

## 1. Executive Summary

| Layer | Verdict | Key Finding |
|---|---|---|
| **FRAMORA Desktop Rust Binary (`src-tauri` + `crates/*`)** | **CLEAN FOR PROPRIETARY/MIT BINARY** *(5 `MPL-2.0` file-level crates)* | Zero GPL/LGPL/AGPL Rust crates in the Windows dependency graph (`cargo tree -p framora-desktop`). Tauri v2 dynamically binds Windows WebView2; `rusqlite` statically embeds SQLite (Public Domain). |
| **Desktop React UI (`src/`)** | **CLEAN** | Production frontend packages (`react`, `react-dom`, `react-router-dom`, `lucide-react`, `zod`) are all **MIT** or **ISC**. |
| **Legacy Cloud Server (`package.json`)** | **FLAGGED (`ffmpeg-static`: `GPL-3.0-or-later`)** | `ffmpeg-static ^5.3.0` is **GPL-3.0-or-later**. Never bundle `ffmpeg-static` or WinGet `Gyan.FFmpeg` inside FRAMORA Desktop installers. |
| **External User-Downloaded Tools (Phase 2/3 Tool Store)** | **MUST REMAIN EXTERNAL / ISOLATED** | `Blender 4.5.0` (`GPL-2.0/3.0-or-later`), `Kokoro` G2P deps (`phonemizer-fork` / `espeakng-loader` `GPL-3.0`), and PyPI `av` wheel inside `faster-whisper` (`av.libs/libx264` & `libx265` GPL DLLs) carry copyleft obligations. Keeping them user-downloaded into per-tool folders via Phase 3 Tool Store and invoked as sandboxed CLI subprocesses enforces strict separation. |
| **Recommended Desktop FFmpeg Build** | **BtbN `lgpl-shared` (`LGPL-3.0-or-later`)** | Shared DLLs (`avcodec-62.dll`, etc.) + Cisco `libopenh264` (`BSD-2-Clause`) + Windows HW encoders (`h264_nvenc`/`qsv`/`amf`/`mf`); no `--enable-gpl` / `libx264`. Preserve `LICENSE.txt` and provide exact source tarball mirror on redistribution. |

---

## 2. Bundled / Linked Rust Workspace Dependencies (`cargo tree --workspace`)

Verified via `cargo tree -p framora-desktop --prefix none --format '{p} [{l}]'` on Windows x86_64:

| Component | Version(s) | License | Copyleft / Action Required |
|---|---|---|---|
| Workspace Crates (`framora-core`, `framora-media`, `framora-sandbox`, `framora-supervisor`, `framora-tools`, `framora-netguard`, `framora-desktop`) | `0.1.0` | Internal repository code | Add explicit `license` + root `LICENSE` before source/binary distribution. |
| Direct Rust Crates (`tauri`, `tauri-build`, `tauri-plugin-*`, `chrono`, `directories`, `hex`, `keyring`, `rusqlite`, `serde`, `serde_json`, `sha2`, `tempfile`, `tracing*`, `url`, `uuid`, `walkdir`, `zip`, `windows`, `windows-sys`) | Current `Cargo.lock` | `MIT`, `Apache-2.0`, `MIT OR Apache-2.0`, `Unlicense/MIT` | Permissive; include third-party attribution `THIRD_PARTY_NOTICES.txt` on release. |
| Tauri / Servo Selector & CSS Helper Crates (`cssparser v0.38.0`, `cssparser-macros v0.7.1`, `dtoa-short v0.3.5`, `option-ext v0.2.0`, `selectors v0.41.0`) | `Cargo.lock` | **`MPL-2.0`** *(weak file-level copyleft)* | Compatible with proprietary binaries. If we modify files within those crates, publish modified `.rs` files under `MPL-2.0`. Include license notice in `THIRD_PARTY_NOTICES.txt`. |
| Remaining Transitive Windows Crates | `Cargo.lock` | `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `Unicode-3.0`, `Zlib`, `0BSD`, `CC0-1.0`, `Unlicense` | Permissive (`0` GPL/AGPL crates detected). |

---

## 3. Frontend & Server npm Dependencies (`package.json`)

| Package Group | Packages | License | Status / Action |
|---|---|---|---|
| Desktop UI Runtime (`dependencies`) | `react`, `react-dom`, `react-router-dom`, `zod`, `lucide-react` | `MIT` / `ISC` | Safe for desktop UI bundle. |
| Cloud API / Queue / DB (`dependencies`) | `express`, `bullmq`, `@supabase/supabase-js`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `pg`, `multer`, `nanoid`, `cookie-parser`, `@types/pg` | `MIT` / `Apache-2.0` | Cloud-only (`server/`); not bundled in Windows desktop `.exe`. |
| **Legacy Cloud Binary (`dependencies`)** | **`ffmpeg-static` (`^5.3.0`)** | **`GPL-3.0-or-later`** | **BLOCKED FROM DESKTOP INSTALLER.** Keep confined to legacy server dev/cloud only; desktop uses external `ffmpeg-lgpl`. |
| Dev/Build/Test Tooling (`devDependencies`) | `vite`, `typescript`, `tailwindcss`, `postcss`, `autoprefixer`, `tsx`, `@vitejs/plugin-react`, `playwright-core`, `puppeteer-core`, `@electric-sql/pglite`, `embedded-postgres`, `@types/*` | `MIT` / `Apache-2.0` | Build/dev/test only; not shipped in production binary. |

---

## 4. External Video, Audio, Vision & Runtime Tools

| Tool ID | Package / Source Inspected | License | Copyleft / Patent Risk & Mitigation |
|---|---|---|---|
| **`ffmpeg-lgpl`** *(Curated Store)* | `BtbN ffmpeg-n8.1.4-49-gaa9f7a5289-win64-lgpl-shared-8.1.zip` (SHA-256 `fb5cfaaa...aeeacab`) | **`LGPL-3.0-or-later`** (`libopenh264`: `BSD-2-Clause`) | Keep shared DLLs intact; ship `LICENSE.txt` and matching source tarball mirror if redistributed. **Patent flag:** H.264/HEVC/AAC legal review required. |
| *Host Dev FFmpeg (`Gyan.FFmpeg`)* | `9.0.2-full_build` on dev machine (`--enable-gpl --enable-libx264 --enable-libx265`) | **`GPL-3.0-or-later`** | Local dev test fallback ONLY. Rejected (`safeForProprietaryBundle: false`) by `framora-media`. Never distribute with FRAMORA. |
| **`blender-lts`** *(Curated Store)* | `Blender 4.5.0 LTS` (`copyright.txt`, `license/license.md`) | **`GPL-2.0-or-later` / `GPL-3.0-or-later`** | **Strong copyleft.** User-downloaded externally into isolated `tools/installed/blender-lts/4.5.0/` folder and executed out-of-process in `AppContainerZeroCap`. Never statically bundle or link. |
| **`python-pillow`** *(Curated Store)* | `CPython 3.14.9` + `pillow 13.0.0` | `PSF-2.0` + `MIT-CMU` | Permissive; preserve `PSF` & `Pillow` notices if embedded Python runtime is later bundled. |
| **`faster-whisper`** *(Curated Store)* | `faster-whisper 1.2.1` + `ctranslate2 4.9.2` + `av 18.1.1` + `huggingface-hub 2.6.0` + `tokenizers 0.23.3` | `MIT` + `Apache-2.0` + `BSD-3-Clause` *(PyAV wheel bundles `avcodec-62`, `libx264`, `libx265` DLLs)* | **Hidden GPL in PyPI `av` wheel (`av.libs/libx264` & `libx265`).** Keep external user-installed via Tool Store; do NOT bundle pre-installed `av` wheels in proprietary installer. `faster-whisper-base` model weights (`MIT`). |
| **`pyscenedetect`** *(Curated Store)* | `scenedetect 0.7.4` (`numpy 2.6.0`, `platformdirs 4.16.0`) | `BSD-3-Clause` (`numpy`: `BSD-3-Clause AND 0BSD AND MIT AND CC0-1.0`) | Permissive. |
| **`opencv`** *(Curated Store)* | `opencv-python-headless 5.1.0.95` (`cv2/LICENSE-3RD-PARTY.txt`) | `Apache-2.0` *(plus third-party LGPL/FFmpeg notice)* | Core Apache-2.0; external per-tool folder isolates bundled `cv2` video codec notices. |
| **`kokoro`** *(Curated Store)* | `kokoro-onnx 0.4.7`, `onnxruntime 1.32.0`, `phonemizer-fork 3.3.1`, `espeakng-loader 0.2.4` | `MIT` (`kokoro-onnx` / `onnxruntime`) + **`GPL-3.0`** (`phonemizer-fork` / `espeakng-loader`) | **GPL-3.0 transitive G2P dependency.** Must stay user-downloaded externally in isolated per-tool folder; never ship bundled inside proprietary app installer. *(Check `hexgrad/Kokoro-82M` Apache-2.0 model card notice on mirror download.)* |
| **`hyperframes` / `threejs`** | **CURRENTLY DISABLED** (`GAP-01` / `GAP-02`) | Chromium BSD + Web/JS deps (`Three.js`: `MIT`; Remotion/HyperFrames upstream TBD) | Remains `ToolSupportStatus::Disabled` until Windows Chromium sandbox security passes Gate 1; review upstream license and Widevine/codec terms before any future enablement. |
| `curl.exe` (`System32`) | Windows OS inbox tool | `MIT/curl` (OS component) | Not bundled; invoked cleanly in `AppContainerInstallInternet`. |

---

## 5. `framora.app` / `framora.ai` Domain Audit (`2026-12-29`)

Owner decision (`2026-12-27`): **No domain is owned yet — disable or make configurable.**

Verified via workspace-wide search (`framora\.(app|ai)`):
- **`src-tauri/tauri.conf.json`:** `connect-src 'self'` only; **NO** `framora.app` / `framora.ai` network endpoints. *(Bundle ID `app.framora.desktop` retained per `AGENTS.md` identifier rule.)*
- **`src-tauri/src/settings.rs`:** `cloud_api_origin: None` and `update_feed_origin: None` by default (`auto_check_updates: false`, `telemetry_enabled: false`). Any future user/operator-configured `update_feed_origin` enforces strict **HTTPS** validation (`http://framora.app/...` only appears inside `#[test] settings::tests::rejects_non_https_and_bad_channel` negative test!).
- **`schemas/{project,timeline,worker-protocol}.schema.json`:** `$id` changed from `https://framora.app/schemas/*.schema.json` to **`urn:framora:schema:{project,timeline,worker-protocol}:v1`**.
- **`server/lib/create-mode/brand.ts`:** Replaced hardcoded `+https://framora.app` in `user-agent` with `process.env.FRAMORA_PUBLIC_ORIGIN` (defaulting to `'FRAMORA-CreateMode-Fetcher/1.0'`).
- **`crates/framora-tools/src/catalog.rs`:** Zero unowned domain CDN URLs; `ffmpeg-lgpl` uses `source_url: None` until an immutable mirror/origin is provided; PyPI / `download.blender.org` point strictly to official upstream HTTPS origins.
- **Remaining occurrences:** Historical docs under `docs/`, `MASTER_PROGRESS.md`, `PHASE0_VERIFICATION.md`, and synthetic fixture emails (`editor@framora.ai`) in `tests/edit-mode-e5.test.ts` & `e6.test.ts`. Zero live runtime calls to any unowned `framora.app` or `framora.ai` host remain.
