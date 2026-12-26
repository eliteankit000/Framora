# Windows Process Sandbox — Design & Honest Security Gaps

## Implemented / Enforced (Non-Admin Windows 10/11 x64)
1. **Job Object Tree Containment (`crates/framora-sandbox/src/windows.rs`):**
   - `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`: kernel terminates entire child/grandchild process tree on supervisor cancel or crash (prevents orphan Chromium/FFmpeg/Blender processes).
   - `JOB_OBJECT_LIMIT_ACTIVE_PROCESS`: caps active processes (stops fork bombs).
   - `JOB_OBJECT_LIMIT_JOB_MEMORY`: caps committed memory across the whole tree.
   - `JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION`: prevents modal Windows error-reporting dialogs hanging headless workers.
   - Breakaway flags (`BREAKAWAY_OK`, `SILENT_BREAKAWAY_OK`) are **never** enabled.
   - `CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS`: suppresses console flashes and keeps the UI responsive on low-core hosts.
2. **Environment & Path Containment (`policy.rs` + `framora-core/path_guard.rs`):**
   - `env_clear()` + strict allowlist (`SYSTEMROOT`, `WINDIR`, `PATH` scoped to tool dir + `System32`, `TEMP`/`TMP`/`HOME` redirected to `scratchDir`). Zero tokens, API keys, or app config enter workers.
   - Path broker canonicalizes and blocks `..`, UNC, drive prefixes/ADS `:`, reserved device names, and escaping symlinks/junctions.
3. **Preview Isolation:** AI-authored previews run in an origin-restricted surface with zero Tauri IPC capability binding.

## Honest Gaps (Must Not Overclaim)
1. **Non-Admin Outbound Network Blocking:**
   - Zero-capability **AppContainer** blocks outbound TCP/UDP/DNS without admin privileges, **but** full `CreateAppContainerProfile` + DACL ACE wiring is pending Phase 3 native Windows compilation/testing (`rustc`/`cargo` + MSVC absent on dev host).
   - GPU-accelerated **Chromium D3D11 / Blender** binaries frequently fail inside strict zero-cap AppContainer and must fall back to `RestrictedTokenFallback`. On standard non-admin Windows accounts, programmatic persistent **Windows Filtering Platform / Defender Firewall** rules require elevation — so network denial on fallback tiers relies on browser request interception / runtime flags rather than kernel firewall enforcement.
2. **Not a Hypervisor VM:** Process sandboxes share the Windows kernel and GPU driver stack; kernel or GPU driver zero-days are outside what Job Objects/AppContainer can stop.
3. **Verification Status:** `windows.rs` Job Object enforcement, fork-bomb caps, memory-cap OOM kills, and network-denial escape tests remain **`UNVERIFIED`** until compiled & executed on a Windows host with Rust + MSVC Build Tools.
