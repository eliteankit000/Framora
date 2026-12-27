# FRAMORA Desktop — Disposable VirtualBox Windows 11 VM Guide (Gate 1)

**Purpose:** Run Phase 1 escape tests and install/test `framora-netguard.exe` **safely inside a disposable Windows 11 trial VM** — **never** on Ankit's main laptop.  
**Build Strategy:** Compile all binaries (`framora_netguard.exe`, `sandbox_probe.exe`, `tools_eval.exe`, and `--no-run` test executable `live_escape-*.exe` / `live_supervisor-*.exe`) **on the main laptop** and copy them into the VM. **Do NOT install Rust or VS Build Tools inside the VM** (unless a specific test later proves it needs them).

> **Host Hardware Note:** Your main laptop has `2 cores / 2 threads` and `9.88 GB` RAM (`~3.19 GB` free before closing apps). Close Chrome and heavy apps before launching the VM.

---

## 1. Create the Disposable VM (One-Time)
1. Install **Oracle VirtualBox 7.x** from virtualbox.org.
2. In VirtualBox **Preferences → General → Default Machine Folder**, set **`D:\VirtualBoxVMs`**.
3. Download the official **Windows 11 Enterprise Evaluation ISO** (90-day trial) to `D:\VirtualBoxVMs\iso\`.
4. Click **New**:
   - Name: `framora-win11-gate1` | Folder: `D:\VirtualBoxVMs`
   - Type: `Microsoft Windows` | Version: `Windows 11 (64-bit)`
   - **RAM:** `4096 MB` | **CPUs:** `2`
   - **EFI + TPM 2.0:** enabled (default for Win11 in VirtualBox 7)
   - **Disk:** `80 GB` dynamically allocated VDI on `D:\`
   - **Shared Clipboard / Drag & Drop / Shared Folders:** keep **OFF** during escape tests.
   - **Network Adapter:** `NAT` (so we can run controlled network positive controls — do **NOT** simply switch the network off!).
5. Complete Windows 11 setup with a **local trial account** (no personal Microsoft/GitHub/Google logins).
6. Shut down cleanly and take a VirtualBox snapshot named **`clean-baseline`**.

---

## 2. Copy Pre-Built Test Binaries From Laptop (No Compilers or VC++ Redist Required in VM)
All 4 Gate 1 executables are pre-built on the main laptop with static CRT (`+crt-static`), so clean Windows 11 needs **no Rust, no VS Build Tools, and no Visual C++ Redistributable**:
- `framora_netguard.exe`
- `sandbox_probe.exe`
- `live_escape.exe`
- `live_supervisor.exe`

1. Attach `D:\framora-build\framora-vm-gate1.iso` as the VM optical drive in VirtualBox.
2. Inside the VM as **VM Administrator**, create `C:\FRAMORA_TEST\bin\`, copy all 4 `.exe` files from the ISO (`D:\*.exe`) into `C:\FRAMORA_TEST\bin\`, and grant standard users + AppContainer/LPAC Read & Execute (while keeping write locked to Admin):
```powershell
New-Item -ItemType Directory -Force C:\FRAMORA_TEST\bin | Out-Null
Copy-Item D:\*.exe C:\FRAMORA_TEST\bin\ -Force
icacls C:\FRAMORA_TEST\bin /grant "*S-1-15-2-1:(OI)(CI)(RX)" "*S-1-15-2-2:(OI)(CI)(RX)" "Users:(OI)(CI)(RX)"
```
3. **Eject the ISO** from VirtualBox before running escape tests.
4. Create a non-admin local test user (`framora_tester`, `IsAdmin=False`) to prove non-admin containment matches real user privilege!

---

## 3. Gate 1 Test Sequence Inside the VM (Network **ON**!)

### Step A — Verify Missing-Helper Fail-Closed Behavior (Before Installing Helper)
As **`framora_tester`** (non-admin):
```powershell
$env:FRAMORA_SANDBOX_PROBE_EXE = "C:\FRAMORA_TEST\bin\sandbox_probe.exe"
C:\FRAMORA_TEST\bin\live_escape.exe restricted_token_fails_closed_when_netguard_missing --exact --nocapture
C:\FRAMORA_TEST\bin\live_escape.exe restricted_token_rejected_for_non_chromium_tools --exact --nocapture
```
**Expected:** Both PASS (`NetworkHelperUnavailable` returned; zero child spawned).

### Step B — Start a Controlled Test HTTP/TCP Server (Positive Control)
In a separate window inside the VM (or on a controlled test host reachable over NAT):
```powershell
# Optional local controlled listener on VM port 18080 if testing custom IP:port:
python -m http.server 18080 --bind 0.0.0.0
```
*(Or let the test use its built-in loopback + LAN-interface TCP listeners plus `FRAMORA_NET_TEST_URL_IP=1.1.1.1:80` and `FRAMORA_NET_TEST_DNS=example.com`.)*

### Step C — Install Single-Purpose WFP Helper (VM Admin — One-Time)
Inside an **elevated Admin PowerShell in the VM ONLY**:
```powershell
C:\FRAMORA_TEST\bin\framora_netguard.exe --install --allowed-root C:\FRAMORA_TEST\bin --allow-test-probe
C:\FRAMORA_TEST\bin\framora_netguard.exe --status
```
**Expected:** `status_ok`, `wfp_dynamic_session_active: true`, `allow_test_probe: true`.

### Step D — Run Full Escape, Controlled-Network & Helper-Misuse Suite (Non-Admin!)
Switch back to **`framora_tester`** (non-admin, network **ON**!):
```powershell
$env:FRAMORA_NET_TEST_URL_IP = "1.1.1.1:80"
$env:FRAMORA_NET_TEST_DNS = "example.com"
C:\FRAMORA_TEST\bin\live_escape.exe --nocapture --test-threads=1
C:\FRAMORA_TEST\bin\live_supervisor.exe --nocapture --test-threads=1
```
*(Note: `restricted_token_fails_closed_when_netguard_missing` runs in Step A while stopped; expect it to fail during Step D if helper is running — record exact separate logs for Step A and Step D!)*

**Check specifically:**
1. Positive controls outside sandbox **succeed** (`loopback`, `UDP`, `LAN`, `internet`, `DNS`, canary read/write, `OpenProcess`, HKCU read/write, env/handle inheritance).
2. Inside `AppContainerZeroCap` / `AppContainerLpac`: **all** denied/contained, zero leftover ACEs/profiles/journals across 20 runs.
3. Inside `RestrictedTokenFallback` + `FramoraNetGuard`: `loopback`, `UDP`, `LAN`, `internet`, `DNS`, `breakaway`, `env-secret`, and tree-kill **all blocked/contained**.
4. Helper misuse (`exec`, extra JSON fields, `cmd.exe`, UNC, traversal, outside `AllowedRoot`, bad `lease_token`, `> 64 KiB` frame): **all rejected**.

### Step E — Uninstall Helper & Confirm Clean Removal (VM Admin)
```powershell
C:\FRAMORA_TEST\bin\framora_netguard.exe --uninstall
sc.exe query FramoraNetGuard
reg query HKLM\SOFTWARE\FRAMORA\NetGuard
```
**Expected:** Service not found (`1060`), registry key deleted, and dynamic WFP filters gone automatically (re-run Step A to confirm `NetworkHelperUnavailable` again!).

### Step F — Capture Evidence & Revert Snapshot
Copy the plain-text test logs out of the VM, then revert VirtualBox to **`clean-baseline`**.
