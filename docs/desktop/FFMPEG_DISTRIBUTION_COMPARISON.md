# M1.4 Comparison — Managed BtbN `lgpl-shared` FFmpeg DLLs vs Tool Manager Install

**Date:** 2026-12-26  
**Status:** Verified measurements complete — **awaiting owner decision** before bundling or wiring M2 Tool Manager manifest.

---

## 1. Verified Measurements (Inspected Directly on Disk)

| Metric | Host Scoop `ffmpeg` (Current Local) | **Option A: Managed BtbN `lgpl-shared` (`ffmpeg-n8.1.4-49-gaa9f7a5289-win64-lgpl-shared-8.1.zip`)** | **Option B: Tier-1 Tool Manager On-Demand Install (e.g. BtbN `lgpl-shared` or `gpl`)** |
|---|---|---|---|
| **Archive / Download Size** | Already on host (`C:\Users\admin\scoop`) | **`79.42 MiB`** (`83,278,283` bytes zip) | `0 B` in NSIS installer; fetches `79.42 MiB` (`lgpl-shared`) or `~90 MiB` (`gpl-shared`) on first setup |
| **Unpacked Size** | — | **`196.49 MB`** (`237` files; removing optional `ffplay.exe` `18.05 MB` brings runtime to **`~178.4 MB`**) | Same on `D:` / user AppData after Tool Manager download |
| **License (`LICENSE.txt` & `-version`)** | **GPLv3** (`--enable-gpl --enable-version3`) — flagged `safeForProprietaryBundle: false` by `crates/framora-media/src/discovery.rs` | **LGPL v3** (`--enable-version3 --enable-shared --disable-static`; zero `--enable-gpl`, zero `--enable-nonfree`, zero `libx264`/`libx265`) | **LGPL v3** (if pinned to `lgpl-shared`) or **GPLv3** (user-downloaded if `libx264` opted in) |
| **H.264 / AAC Encoders Observed** | `libx264`, HW encoders, `aac` | **`libopenh264`** (Cisco BSD-2-Clause), **`h264_nvenc`**, **`h264_qsv`**, **`h264_amf`**, **`h264_d3d12va`**, **`h264_mf`**, **`aac`**, **`aac_mf`** | Same if fetching BtbN `lgpl-shared`; adds `libx264` only if user installs a GPL build |
| **App Installer Impact** | Not distributable | Adds **~75–85 MB** compressed to FRAMORA's Windows NSIS installer | Keeps FRAMORA's NSIS installer lean; requires internet on first tool setup |
| **Updates & Patching** | Manual `scoop update` | Tied to FRAMORA app auto-update (`M7`) — every user gets deterministic tested FFmpeg version immediately | Updated independently via signed Tier-1 Tool Manager registry + revocation switch |
| **Security & Supply Chain** | Unpinned system `PATH` | Downloaded in CI, SHA-256 pinned, Authenticode-signed by FRAMORA (`M7`), placed in read-only app dir (`CreateAppContainerProfile` RX ACL) | Downloaded from TLS mirror, Ed25519 manifest + SHA-256 checked by `framora-tools`, isolated per-tool dir, revocable |
| **LGPL Compliance Overhead** | **Incompatible** with proprietary app bundle (`GPL` viral) | Requires LGPL v3 relinking obligation (satisfied by **shared DLLs** so user can replace `avcodec-62.dll` etc. + shipping `LICENSE.txt` + written offer / source mirror for the exact FFmpeg commit `aa9f7a5289`) | Same LGPL v3 obligations if FRAMORA redistributes; if Tool Manager fetches directly from upstream BtbN mirror as a separate external tool, cleaner separation from app binary |

---

## 2. Recommendation (For Your Decision)

**Recommended Choice: Hybrid — Tool Manager On-Demand Install of Pinned BtbN `lgpl-shared` (Option B), with an optional Offline/Managed Sidecar Variant ONLY if zero-network first-run is required.**

Why **Tool Manager-installed BtbN `win64-lgpl-shared` (pinned release tag + SHA-256 in Ed25519 Tier-1 registry)** is best:
1. **Cleanest Licensing & Patent Posture:** Keeps FRAMORA's proprietary Tauri/Rust desktop installer free of embedded FFmpeg/x264 binaries (`safeForProprietaryBundle: true` via LGPL v3 shared DLLs, no GPL `libx264`, and Cisco `libopenh264` + Windows `h264_nvenc`/`h264_qsv`/`h264_amf`/`h264_mf` cover both software and hardware H.264 on Windows 10/11). *(Patent review for H.264/HEVC/AAC still goes into the M7 legal review pack — do not treat technical choice as legal sign-off.)*
2. **Smaller Installer & Faster CI:** Keeps the core NSIS installer ~80 MB smaller and fast to sign/update while still enforcing Ed25519 manifest signing, SHA-256 verification, and instant revocation kill-switch in `crates/framora-tools/`.
3. **Zero System `PATH` Dependency:** Unlike Scoop/system FFmpeg, `framora-tools` places `ffmpeg.exe`, `ffprobe.exe`, and the 7 LGPL DLLs in a dedicated read-only tool directory (`tools/ffmpeg/<version>/bin`) with deterministic SHA-256 node fingerprinting in `framora-supervisor`.

**Alternative if offline zero-setup first run is mandatory:** Bundle `BtbN win64-lgpl-shared` (stripping `ffplay.exe` to save `18 MB`, signing `.exe`/`.dll`s with Authenticode, shipping `LICENSE.txt` + FFmpeg source tarball mirror for LGPL v3 compliance).

**Owner Decision (2026-12-26):** **Tool Manager on-demand `BtbN lgpl-shared` approved.**

---

## 3. Exact Pinned Build, Availability Plan & H.264 Export Without `x264`

### 3.1 Pinned Archive Record (Tool Manager Manifest Inputs)
- **Archive Filename:** `ffmpeg-n8.1.4-49-gaa9f7a5289-win64-lgpl-shared-8.1.zip`
- **FFmpeg Source Commit:** `n8.1.4-49-gaa9f7a5289` (`--enable-version3 --enable-shared --disable-static`)
- **Byte Length:** `83,278,283` bytes (`79.42 MiB` compressed; `196.49 MB` unpacked)
- **SHA-256:** `fb5cfaaae79a99030c4f906d8b58b6107213960c9cedafc9a9ab60fc9aeeacab` (verified on disk via `Get-FileHash`)
- **Local Preserved Copy:** `D:\framora-build\pinned-tools\ffmpeg-n8.1.4-49-gaa9f7a5289-win64-lgpl-shared-8.1.zip` (not committed to Git)

### 3.2 How Download Availability Is Guaranteed
Live inspection of `https://api.github.com/repos/BtbN/FFmpeg-Builds/releases` (2026-12-26) showed `39` releases total:
- The `latest` tag is overwritten daily (`ffmpeg-n8.1-latest-win64-lgpl-shared-8.1.zip` already rotated to a different build/hash `070a4496c0...` vs our inspected archive `fb5cfaaa...`).
- Rolling `autobuild-YYYY-MM-DD-*` tags are pruned periodically after roughly two weeks.

**Required availability strategy for M2 (`crates/framora-tools`):**
1. Do **not** point FRAMORA's pinned SHA-256 URL at BtbN's mutable `latest` tag or expiring `autobuild-*` URLs alone.
2. Upload the verified immutable `ffmpeg-n8.1.4-49-gaa9f7a5289-win64-lgpl-shared-8.1.zip` (and its corresponding FFmpeg `n8.1.4-49-gaa9f7a5289` LGPL source tarball to satisfy LGPL v3 §4 source-availability obligations) to **FRAMORA's own immutable release asset host / CDN** (e.g., dedicated GitHub Release asset or R2/S3 release bucket) over TLS, referenced in the Ed25519-signed Tier-1 registry manifest.

### 3.3 How H.264 Export Works Without `libx264`
Both [hw_probe.rs](file:///C:/Users/admin/Downloads/Framora/crates/framora-media/src/hw_probe.rs) and [ffmpeg_worker.py](file:///C:/Users/admin/Downloads/Framora/workers/ffmpeg-worker/ffmpeg_worker.py) already implement deterministic H.264 selection with **no `libx264` dependency**:

1. **Hardware encoders tried first (Windows, zero GPL/x264 needed):**
   - `h264_nvenc` (NVIDIA NVENC)
   - `h264_qsv` (Intel QuickSync — verified passing live on this host)
   - `h264_amf` (AMD AMF)
   *(BtbN `lgpl-shared` also ships `h264_d3d12va` and `h264_mf`.)*
2. **Software H.264 fallback (`libopenh264` — prioritized before `libx264`):**
   - BtbN's `avcodec-62.dll` includes Cisco **`libopenh264`** (`Lavc62.28.104 libopenh264`, BSD-2-Clause) statically linked inside FFmpeg's LGPL shared DLL (no separate `openh264.dll` required).
   - Because `libopenh264` uses target bitrate (`-b:v`) instead of `-crf`, `ffmpeg_worker.py` drives `-b:v <videoBitrateKbps>k` from `schemas/encoding-profiles.json`.
3. **Observed real execution proof (2026-12-26):**
   - Forced software mode (`allowHardware: false`) in `workers/ffmpeg-worker/ffmpeg_worker.py` using BtbN `lgpl-shared` `ffmpeg.exe` & `ffprobe.exe` produced `out_openh264.mp4` (`42,964` bytes, exit `0`) with `"encoder": "libopenh264"`, `"ffmpegLicenseTier": "lgpl"`, `"durationSec": 2.0`, `"integratedLufs": -14.0`, passing all `ffprobe`, `ebur128`, `blackdetect`, and `freezedetect` QA gates.
