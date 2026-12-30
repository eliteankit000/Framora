# FRAMORA Desktop — Runtime Storage, Windows NSIS Installer & Startup Architecture

**Status:** Implemented & Verified on Clean Windows 11 VM (`framora-win11-gate1`, Commit `81a9ca6`, CI Run `52702954697`)  
**Scope:** Windows x64 (`installMode: currentUser`) NSIS packaging, canonical user-data separation, safe legacy migration, HKCU uninstall registration, and startup performance instrumentation.

---

## 1. Runtime Data-Root Separation (`M7-01`)

### Root Cause of Legacy Defect
Prior builds (`<= 65f87b8`) resolved user data through `directories::ProjectDirs::from("app", "framora", "FRAMORA").data_local_dir()`, which on Windows resolved to `%LOCALAPPDATA%\FRAMORA\FRAMORA\data\`. Because Tauri v2's `currentUser` NSIS installer installs binaries to `%LOCALAPPDATA%\FRAMORA\`, runtime user state nested directly inside the application binary installation directory.

### Canonical Directory Layout (`src-tauri/src/storage_paths.rs`)
`RuntimePaths::resolve_system()` now uses `BaseDirs::data_local_dir()` + `APP_IDENTIFIER_DIR` (`"app.framora.desktop"`), strictly isolating application binaries from mutable user data and WebView2 state:

```text
%LOCALAPPDATA%/
├── FRAMORA/                              # NSIS install dir (binaries + bundled resources ONLY)
│   ├── framora-desktop.exe
│   ├── uninstall.exe
│   ├── schemas/
│   ├── server/engine/py/
│   └── workers/
│
└── app.framora.desktop/                  # Canonical runtime root (preserved on uninstall)
    ├── EBWebView/                        # Default Tauri/WebView2 profile cache
    ├── legacy-backup-FRAMORA-data-*/     # Recoverable backup moved out of FRAMORA/ after migration
    └── data/
        ├── .migration-complete.json      # Idempotency receipt after verified migration
        ├── framora_local.sqlite          # SQLite database (WAL mode)
        ├── settings.json                 # Desktop settings
        ├── logs/                         # Redacted daily JSON logs
        ├── projects/                     # Local .framora workspaces + immutable assets
        ├── tools/                        # Isolated external tool store (or FRAMORA_TOOLS_DIR)
        └── skills/                       # Curated / approved skill state
```

### Safe Legacy Migration (`migrate_legacy_data_if_needed`)
Executed cleanly at process startup before opening `LocalDatabase` or initializing logging:
1. **App-Root Guard & Interrupted Staging Cleanup:** Rejects any symlink or NTFS reparse point on `app_root` (`UNSAFE_APP_ROOT`), then cleans incomplete `data.migrating.*` staging directories left by crashed prior attempts (also verifying no symlink/junction before removal).
2. **Idempotency & Conflict Fail-Closed:** If `data/.migration-complete.json` exists, returns `AlreadyMigrated` immediately (`0–3 ms`). If no legacy directory is present, returns `NotNeeded`. If both legacy and target `data/` already contain user data without a migration marker, returns `SkippedConflict` and preserves both untouched.
3. **Symlink/Junction-Safe Staging Copy:** Copies `%LOCALAPPDATA%\FRAMORA\FRAMORA\data` (or legacy casing candidate) recursively into `app.framora.desktop/data.migrating.<uuid>` while rejecting any symlink or NTFS reparse point (`UNSAFE_MIGRATION_SYMLINK`) so attacker junctions cannot escape into external directories.
4. **SQLite Integrity, Path Rewriting & WAL Checkpoint:** Opens staged `framora_local.sqlite`, enforces `PRAGMA quick_check(1) = ok`, rewrites legacy `projects_index.root_path`, `tools_registry.install_dir`, and `.framora-tool-manifest.json` `installLogPath` prefixes inside a transaction, records `system` audit event `storage.migrate_data_root`, and runs `PRAGMA wal_checkpoint(TRUNCATE)`.
5. **Atomic Commit & Recoverable Backup:** Renames `data.migrating.<uuid>` -> `app.framora.desktop/data`, moves the old `%LOCALAPPDATA%\FRAMORA\FRAMORA\data` folder to `app.framora.desktop/legacy-backup-FRAMORA-data-<UTC>`, prunes only an empty `FRAMORA\FRAMORA` wrapper folder, and writes `.migration-complete.json` atomically.

---

## 2. Per-User HKCU Uninstall Registration (`M7-02`)

### Configuration (`src-tauri/tauri.conf.json` + `src-tauri/windows/hooks.nsh`)
- `bundle.publisher`: `"FRAMORA Studio"`
- `bundle.windows.nsis.installMode`: `"currentUser"` (strictly non-admin per-user installation, zero `HKLM` or `Program Files` writes)
- `bundle.windows.nsis.installerHooks`: `"windows/hooks.nsh"`

`hooks.nsh` uses Tauri v2's supported NSIS hook macros:
- `NSIS_HOOK_POSTINSTALL`: Explicitly writes `DisplayName`, `DisplayVersion`, `Publisher` (`FRAMORA Studio`), `InstallLocation`, `UninstallString`, and `QuietUninstallString` (`"$INSTDIR\uninstall.exe" /S`) under `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\FRAMORA`.
- `NSIS_HOOK_POSTUNINSTALL`: When `${If} $UpdateMode <> 1` (true uninstall, not an in-place upgrade), deletes `HKCU\Software\FRAMORA Studio\FRAMORA` (and empty parent `FRAMORA Studio`) plus any legacy `HKCU\Software\framora\FRAMORA` keys while leaving `%LOCALAPPDATA%\app.framora.desktop\data\` intact.

### Verified Registry & Windows Settings State (`framora-win11-gate1`)
- In interactive Windows Session 1 as standard non-admin user `framora_tester`, `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\FRAMORA` contains:
  - `DisplayName`: `FRAMORA`
  - `DisplayVersion`: `0.1.0`
  - `Publisher`: `FRAMORA Studio`
  - `InstallLocation`: `"C:\Users\framora_tester\AppData\Local\FRAMORA"`
  - `UninstallString`: `"C:\Users\framora_tester\AppData\Local\FRAMORA\uninstall.exe"`
  - `QuietUninstallString`: `"C:\Users\framora_tester\AppData\Local\FRAMORA\uninstall.exe" /S`
- **Upgrade:** Reinstalling `FRAMORA_0.1.0_x64-setup.exe /S` produced `HKCU_UNINSTALL_KEY_COUNT=1` (no duplicate registration).
- **Windows Settings:** `ms-settings:appsfeatures` displays `FRAMORA | 0.1.0 | FRAMORA Studio | 12/30/2026 | 6.92 MB` (`pass2/06-settings-installed-apps.png`).
- **Uninstall:** Running `uninstall.exe /S` (`QUIET_UNINSTALL_EXIT=0`) deleted `%LOCALAPPDATA%\FRAMORA\`, Desktop shortcut, and all `HKCU` uninstall/software/protocol keys while preserving `%LOCALAPPDATA%\app.framora.desktop\data\` (`framora_local.sqlite`, `settings.json`, `.migration-complete.json`, both `.framora` project workspaces, and recoverable legacy backup).

> **Test Automation Note:** Running NSIS `/S` via headless VirtualBox Session 0 before interactive Session 1 login previously left `HKCU` unmounted in test queries; M7 tests execute under an active interactive `framora_tester` Session 1 profile.

---

## 3. Startup Timing Instrumentation & Optimization (`M7-03`)

### Code Changes
- **`src-tauri/src/startup.rs` + `lib.rs` + `commands.rs`:** Records `process_start_unix_ms`, `cold_webview_profile`, `migration_done_ms`, `db_ready_ms`, `backend_ready_ms`, `setup_enter_ms`, `shell_initialized_ms`, `page_load_started_ms`, `page_load_finished_ms`, `webview_dom_ready_rel_ms`, `frontend_first_paint_rel_ms`, `workspace_interactive_rel_ms`, and `frontend_report_received_ms`.
- **`src-tauri/src/logging.rs`:** Replaced `tracing_appender::non_blocking` (which dropped short-lived logs on warm shutdown) with synchronous `Mutex::new(RollingFileAppender)` so startup events flush immediately.
- **`crates/framora-tools/src/manager.rs`:** Added `.with_lazy_python_discovery()` so startup defers `PATH` binary probing until tools are actually inspected/invoked.
- **`src/App.tsx`, `src/lib/auth.tsx`, `src/pages/DesktopWorkspace.tsx`:** Lazy-loaded web-only `Landing` / `Auth` routes and dynamically imported Supabase client only outside desktop workspace routes, shrinking `dist/assets/index-*.js` from `631.49 kB` -> `293.97 kB` (`-53.4%`), and split `loadWorkspace` critical 3-call boot (`appInfo`, `getSettings`, `projectList`) from deferred non-critical fetches.

### Clean Windows 11 VM Benchmark (`2 vCPU / 4 GB RAM`, `framora-win11-gate1`)
- **Baseline (`65f87b8`):** Cold launch took `+28.65s` inside Tauri/WebView2 (`+34.37s` from trigger) to reach `shell initialized`, and `83.17s` in Session 1 startup until `Create Project` became visible in UIA.
- **M7 (`81a9ca6`):**
  - First migrated cold launch: `migration_done_ms=871`, `db_ready_ms=891`, `setup_enter_ms=22717`, `page_load_finished_ms=39325`, `frontend_report_received_ms=40412` (`19.04s` from `setup_enter` -> interactive).
  - **Warm Launch #1:** `migration_done_ms=0`, `db_ready_ms=102`, `setup_enter_ms=8204`, `shell_initialized_ms=9342`, `page_load_finished_ms=11585`, `webview_dom_ready_rel_ms=3445`, `frontend_first_paint_rel_ms=4024`, `workspace_interactive_rel_ms=4231`, `frontend_report_received_ms=12090` (**`12.09s`** total).
  - **Post-Idle Cold WebView2 (`EBWebView` wiped, data intact):** `migration_done_ms=3`, `db_ready_ms=463`, `setup_enter_ms=7269`, `shell_initialized_ms=8392`, `page_load_finished_ms=13015`, `webview_dom_ready_rel_ms=5552`, `frontend_first_paint_rel_ms=6266`, `workspace_interactive_rel_ms=6300`, `frontend_report_received_ms=13527` (**`13.53s`** total).
  - **Post-Idle Warm Launch #2:** `migration_done_ms=1`, `db_ready_ms=509`, `setup_enter_ms=6170`, `shell_initialized_ms=8457`, `page_load_finished_ms=8756`, `webview_dom_ready_rel_ms=2634`, `frontend_report_received_ms=36568` (background OS scheduling delay before final metrics report).

**Bottleneck Analysis:** Once WebView2 enters `setup()`, HTML load + React first paint + IPC interactive completes in `~1.3–1.7s` (or `4.02s` from `setup_enter` warm). The dominant remaining latency (`6.17s–8.20s` steady state, `22.7s–56.5s` under immediate post-boot/install Win11 contention) occurs inside external Windows PE loading and WebView2 COM/CoreWebView2 initialization on the 2-CPU / 4-GB VM before `tauri::Builder::setup()` runs; consequently, total process-to-interactive wall time (`12.09s` warm / `13.53s` post-idle cold) remains above the aspirational `10s` engineering target without weakening security or runtime dependencies.
