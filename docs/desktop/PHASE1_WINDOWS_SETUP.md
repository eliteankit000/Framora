# FRAMORA Desktop — Phase 1 Windows Setup Guide

## Why Drive `D:` Is Recommended On This Machine
Observed host storage on 2026-12-26:
- `C:` — **17.7 GB free** (too tight for MSVC Build Tools + Rust + Cargo `target/` + Chromium + Blender)
- `D:` — **479.4 GB free** (use this for Rust, Cargo cache, build target, and later Tool Manager storage)

## 1. Set Persistent Environment Variables (User Scope — No Admin)
Run in PowerShell:
```powershell
New-Item -ItemType Directory -Force -Path "D:\framora-build\rustup","D:\framora-build\cargo","D:\framora-build\target" | Out-Null
[Environment]::SetEnvironmentVariable("RUSTUP_HOME", "D:\framora-build\rustup", "User")
[Environment]::SetEnvironmentVariable("CARGO_HOME", "D:\framora-build\cargo", "User")
[Environment]::SetEnvironmentVariable("CARGO_TARGET_DIR", "D:\framora-build\target", "User")
```

## 2. Install Visual Studio 2022 Build Tools (Requires Admin UAC)
Run in an **elevated** PowerShell window (or download VS Build Tools installer and select **"Desktop development with C++"** + **Windows 11 SDK**):
```powershell
winget install --id Microsoft.VisualStudio.2022.BuildTools --exact `
  --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended --installPath D:\VSBuildTools"
```

## 3. Install Rustup & Toolchain (`>= 1.92.0`)
Restart PowerShell (so `RUSTUP_HOME`/`CARGO_HOME` load), then run:
```powershell
winget install --id Rustlang.Rustup --exact
rustup toolchain install 1.92.0 --profile minimal
rustup default 1.92.0
rustup component add clippy rustfmt
rustc --version; cargo --version
```

## 4. Verify & Build Unsigned Installer (Phase 1)
```powershell
cd src-tauri
cargo fmt --all -- --check
cargo clippy --all-targets -- -D warnings
cargo test
cd ..
npx @tauri-apps/cli@2.13.1 build --bundles nsis
```
Output: `D:\framora-build\target\release\bundle\nsis\FRAMORA_0.1.0_x64-setup.exe` (unsigned per-user installer — installs without admin rights).

## Security Notes
- Never commit signing keys, Authenticode `.pfx` files, or API provider keys.
- `src-tauri/capabilities/default.json` grants only `core:default` (no `fs`, `shell`, `process`, `http`, or `opener` exposed to the webview).
- Devtools are disabled in release builds.
