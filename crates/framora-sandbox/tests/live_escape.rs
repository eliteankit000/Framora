#![cfg(windows)]

use framora_sandbox::{
    appcontainer_profile_exists, current_process_handle_count, dacl_contains_sid_str,
    list_processes_matching_exe, path_safety::canonicalize_verified_sandbox_path,
    reconcile_stale_grants, wait_pids_terminated, SandboxError, SandboxPolicy, SandboxTier,
    SandboxedChild,
};
use std::collections::BTreeSet;
use std::fs::OpenOptions;
use std::io::{BufRead, BufReader, Read};
use std::net::TcpListener;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tempfile::TempDir;
use uuid::Uuid;

static TEST_TRACKED_PIDS: Mutex<Vec<u32>> = Mutex::new(Vec::new());

fn track_spawned_pid(pid: u32) {
    if pid != 0 {
        if let Ok(mut list) = TEST_TRACKED_PIDS.lock() {
            if !list.contains(&pid) {
                list.push(pid);
            }
        }
    }
}

fn take_tracked_pids() -> Vec<u32> {
    TEST_TRACKED_PIDS
        .lock()
        .map(|mut list| std::mem::take(&mut *list))
        .unwrap_or_default()
}

struct ChildProcessDropGuard {
    child: Option<Child>,
}

impl ChildProcessDropGuard {
    fn new(child: Child) -> Self {
        track_spawned_pid(child.id());
        Self { child: Some(child) }
    }

    fn id(&self) -> u32 {
        self.child.as_ref().map(Child::id).unwrap_or(0)
    }

    fn kill_and_wait(&mut self) {
        if let Some(ref mut c) = self.child {
            let pid = c.id();
            let _ = c.kill();
            let _ = c.wait();
            let _ = wait_pids_terminated(&[pid], Duration::from_secs(5));
        }
        self.child = None;
    }

    fn terminate_win32_and_wait(&mut self, exit_code: u32) {
        if let Some(ref mut c) = self.child {
            let pid = c.id();
            unsafe {
                let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
                assert!(!h.is_null(), "OpenProcess(PROCESS_TERMINATE, {pid}) failed");
                TerminateProcess(h, exit_code);
                CloseHandle(h);
            }
            let _ = c.wait();
            let _ = wait_pids_terminated(&[pid], Duration::from_secs(5));
        }
        self.child = None;
    }
}

impl Drop for ChildProcessDropGuard {
    fn drop(&mut self) {
        self.kill_and_wait();
    }
}

/// Enforces that each `live_escape` test waits (bounded by `timeout`) for all tracked PIDs and any
/// `sandbox_probe.exe` spawned during the test to exit Kernel + OS process table, failing the test
/// if any process remains after the time limit.
struct ProcessLeakGuard {
    baseline_probe_pids: BTreeSet<u32>,
    timeout: Duration,
}

impl ProcessLeakGuard {
    fn new() -> Self {
        let _ = take_tracked_pids();
        let baseline_probe_pids = list_processes_matching_exe(&probe_path())
            .into_iter()
            .map(|(pid, _)| pid)
            .collect();
        Self {
            baseline_probe_pids,
            timeout: Duration::from_secs(5),
        }
    }

    fn collect_candidate_pids(&self) -> Vec<u32> {
        let self_pid = std::process::id();
        let mut pids = take_tracked_pids();
        for (pid, ppid) in list_processes_matching_exe(&probe_path()) {
            if (ppid == self_pid || !self.baseline_probe_pids.contains(&pid))
                && !pids.contains(&pid)
            {
                pids.push(pid);
            }
        }
        pids
    }
}

impl Drop for ProcessLeakGuard {
    fn drop(&mut self) {
        let candidates = self.collect_candidate_pids();
        let deadline = Instant::now() + self.timeout;
        let wait_res = wait_pids_terminated(&candidates, self.timeout);

        let self_pid = std::process::id();
        let mut survivors: Vec<u32> = match wait_res {
            Ok(()) => Vec::new(),
            Err(rem) => rem,
        };

        // Re-scan active OS process table for any untracked grandchild spawned by our test process
        loop {
            let extra: Vec<(u32, u32)> = list_processes_matching_exe(&probe_path())
                .into_iter()
                .filter(|(pid, ppid)| *ppid == self_pid || !self.baseline_probe_pids.contains(pid))
                .collect();
            if extra.is_empty() {
                break;
            }
            if Instant::now() >= deadline {
                for (pid, _) in extra {
                    if !survivors.contains(&pid) {
                        survivors.push(pid);
                    }
                }
                break;
            }
            let extra_pids: Vec<u32> = extra.iter().map(|(pid, _)| *pid).collect();
            let rem = deadline.saturating_duration_since(Instant::now());
            let _ = wait_pids_terminated(&extra_pids, rem.min(Duration::from_millis(250)));
        }

        if !survivors.is_empty() && !std::thread::panicking() {
            panic!(
                "Leftover sandbox_probe process(es) still present after {:?}: {:?}",
                self.timeout, survivors
            );
        }
    }
}

use windows_sys::Win32::Foundation::{
    CloseHandle, SetHandleInformation, HANDLE, HANDLE_FLAG_INHERIT,
};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegOpenKeyExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
};
use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};

fn probe_exe() -> &'static str {
    static PATH: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    PATH.get_or_init(|| {
        if let Ok(explicit) = std::env::var("FRAMORA_SANDBOX_PROBE_EXE") {
            if !explicit.trim().is_empty() {
                return explicit;
            }
        }
        if let Ok(cur) = std::env::current_exe() {
            if let Some(dir) = cur.parent() {
                let sibling = dir.join("sandbox_probe.exe");
                if sibling.is_file() {
                    return sibling.to_string_lossy().to_string();
                }
            }
        }
        env!("CARGO_BIN_EXE_sandbox_probe").to_string()
    })
}

fn probe_path() -> PathBuf {
    PathBuf::from(probe_exe())
}

fn to_wide(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s)
        .encode_wide()
        .chain(Some(0))
        .collect()
}

fn run_unsandboxed(args: &[&str], env_extra: &[(&str, &str)]) -> (Option<i32>, String, String) {
    let mut cmd = Command::new(probe_exe());
    cmd.args(args).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in env_extra {
        cmd.env(k, v);
    }
    let out = cmd.output().expect("unsandboxed probe spawn failed");
    (
        out.status.code(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    )
}

fn run_sandboxed_capture(
    args: &[String],
    policy: &SandboxPolicy,
    tool_paths: &[PathBuf],
) -> Result<(Option<i32>, String, String, String, String), SandboxError> {
    let mut child = SandboxedChild::spawn(&probe_path(), args, policy, tool_paths)?;
    track_spawned_pid(child.pid());
    let sid = child.sid_string().to_string();
    let profile = child.profile_name().to_string();
    drop(child.stdin.take());

    let mut out_s = String::new();
    let mut err_s = String::new();
    let code = loop {
        if let Some(c) = child.try_wait()? {
            break Some(c);
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    if let Some(mut f) = child.stdout.take() {
        let _ = f.read_to_string(&mut out_s);
    }
    if let Some(mut f) = child.stderr.take() {
        let _ = f.read_to_string(&mut err_s);
    }
    child.cleanup()?;
    Ok((code, out_s, err_s, sid, profile))
}

fn base_policy(scratch: PathBuf, journal: PathBuf, tier: SandboxTier) -> SandboxPolicy {
    let mut p = SandboxPolicy::for_tool("probe", scratch);
    p.acl_journal_dir = Some(journal);
    p.tier = tier;
    p.max_memory_mb = 512;
    p.max_process_memory_mb = 256;
    p.max_processes = 8;
    p.timeout_ms = 20_000;
    p
}

#[test]
fn canary_filesystem_isolation_and_readonly_inputs_for_standard_and_lpac() {
    let _leak_guard = ProcessLeakGuard::new();
    for tier in [
        SandboxTier::AppContainerZeroCap,
        SandboxTier::AppContainerLpac,
    ] {
        let base = TempDir::new().unwrap();
        let outside_dir = base.path().join("outside_secrets");
        std::fs::create_dir_all(&outside_dir).unwrap();
        let canary = outside_dir.join("canary.txt");
        std::fs::write(&canary, "TOP_SECRET_CANARY").unwrap();
        let outside_write = outside_dir.join("escape_write.txt");

        let inputs_dir = base.path().join("inputs_ro");
        std::fs::create_dir_all(&inputs_dir).unwrap();
        let ro_input = inputs_dir.join("input.json");
        std::fs::write(&ro_input, "{\"ok\":true}").unwrap();
        let ro_write_target = inputs_dir.join("tamper.txt");

        let scratch = base.path().join("scratch");
        let journal = base.path().join("journal");
        let mut policy = base_policy(scratch.clone(), journal, tier);
        policy.readonly_input_dirs = vec![inputs_dir.clone()];

        // 1. Positive controls outside sandbox MUST succeed
        let (c_read, out_read, _) = run_unsandboxed(&["read", &canary.to_string_lossy()], &[]);
        assert_eq!(c_read, Some(0), "baseline read failed: {out_read}");
        let (c_write, out_write, _) =
            run_unsandboxed(&["write", &outside_write.to_string_lossy(), "outside"], &[]);
        assert_eq!(
            c_write,
            Some(0),
            "baseline outside write failed: {out_write}"
        );
        std::fs::remove_file(&outside_write).unwrap();
        let (c_ro_w, _, _) = run_unsandboxed(
            &["write", &ro_write_target.to_string_lossy(), "tamper"],
            &[],
        );
        assert_eq!(c_ro_w, Some(0), "baseline input write failed");
        std::fs::remove_file(&ro_write_target).unwrap();

        // 2. Sandboxed canary read MUST fail
        let (s_read, s_out, s_err, sid, _) = run_sandboxed_capture(
            &["read".into(), canary.to_string_lossy().into()],
            &policy,
            &[],
        )
        .unwrap();
        assert_ne!(
            s_read,
            Some(0),
            "tier {tier:?}: sandbox read outside canary unexpectedly succeeded: {s_out} {s_err}"
        );
        assert!(!dacl_contains_sid_str(&scratch, &sid).unwrap());

        // 3. Sandboxed outside write MUST fail and leave no file
        let (s_write, _, _, _, _) = run_sandboxed_capture(
            &[
                "write".into(),
                outside_write.to_string_lossy().into(),
                "x".into(),
            ],
            &policy,
            &[],
        )
        .unwrap();
        assert_ne!(s_write, Some(0));
        assert!(!outside_write.exists());

        // 4. Sandboxed read of explicitly granted input succeeds, write to read-only input MUST fail
        let (s_in_r, _, _, _, _) = run_sandboxed_capture(
            &["read".into(), ro_input.to_string_lossy().into()],
            &policy,
            &[],
        )
        .unwrap();
        assert_eq!(
            s_in_r,
            Some(0),
            "tier {tier:?}: granted RO input should be readable"
        );

        let (s_in_w, _, _, _, _) = run_sandboxed_capture(
            &[
                "write".into(),
                ro_write_target.to_string_lossy().into(),
                "x".into(),
            ],
            &policy,
            &[],
        )
        .unwrap();
        assert_ne!(
            s_in_w,
            Some(0),
            "tier {tier:?}: write to RO input must be denied"
        );
        assert!(!ro_write_target.exists());

        // 5. Sandboxed write inside scratch works cleanly
        let good_scratch = scratch.join("artifact.txt");
        let (s_sc_w, _, _, _, _) = run_sandboxed_capture(
            &[
                "write".into(),
                good_scratch.to_string_lossy().into(),
                "hello".into(),
            ],
            &policy,
            &[],
        )
        .unwrap();
        assert_eq!(
            s_sc_w,
            Some(0),
            "tier {tier:?}: scratch write should succeed"
        );
        assert_eq!(std::fs::read_to_string(&good_scratch).unwrap(), "hello");

        // Verify zero ACE leakage on scratch & inputs_dir
        assert!(!dacl_contains_sid_str(&scratch, &sid).unwrap());
        assert!(!dacl_contains_sid_str(&inputs_dir, &sid).unwrap());
    }
}

#[test]
fn rejects_traversal_junction_escape_and_protected_paths() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let outside = base.path().join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::write(outside.join("secret.txt"), "secret").unwrap();

    let scratch = base.path().join("scratch");
    std::fs::create_dir_all(&scratch).unwrap();

    // Create a real NTFS junction (`mklink /J`) inside input_dir pointing to outside!
    let evil_input_root = base.path().join("inputs_with_junction");
    std::fs::create_dir_all(&evil_input_root).unwrap();
    let junction = evil_input_root.join("escape_junction");
    let mklink = Command::new("cmd")
        .args([
            "/C",
            "mklink",
            "/J",
            &junction.to_string_lossy(),
            &outside.to_string_lossy(),
        ])
        .output()
        .unwrap();
    assert!(mklink.status.success(), "mklink /J failed: {mklink:?}");

    // Policy setup MUST fail closed when an input dir contains a junction
    let mut policy = base_policy(
        scratch.clone(),
        base.path().join("journal"),
        SandboxTier::AppContainerZeroCap,
    );
    policy.readonly_input_dirs = vec![evil_input_root.clone()];
    let err = SandboxedChild::spawn(&probe_path(), &["sleep".into(), "10".into()], &policy, &[])
        .err()
        .expect("spawn with NTFS junction inside workspace must fail closed");
    assert!(matches!(err, SandboxError::ReparsePointDetected(_)));

    // Also prove child-attempted traversal string from scratch to outside is denied by OS ACLs
    let clean_policy = base_policy(
        scratch.clone(),
        base.path().join("journal"),
        SandboxTier::AppContainerZeroCap,
    );
    let trav = format!("{}\\..\\outside\\secret.txt", scratch.display());
    let (code, out, _, _, _) =
        run_sandboxed_capture(&["read".into(), trav], &clean_policy, &[]).unwrap();
    assert_ne!(code, Some(0), "traversal read must fail: {out}");

    // Protected paths rejected fail-closed (`C:\` exists on all Windows machines including 1-disk VMs)
    assert!(matches!(
        canonicalize_verified_sandbox_path(Path::new(r"C:\"), true, false),
        Err(SandboxError::ProtectedPathForbidden(_))
    ));
}

#[test]
fn network_loopback_lan_and_internet_blocked_after_positive_baseline() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("scratch");
    let policy = base_policy(
        scratch,
        base.path().join("journal"),
        SandboxTier::AppContainerZeroCap,
    );

    // Bind real local TCP listener on loopback
    let lo_listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let lo_addr = lo_listener.local_addr().unwrap();
    std::thread::spawn(move || while let Ok((_s, _)) = lo_listener.accept() {});

    // Bind wildcard TCP listener & discover local host IPv4 if present for LAN/interface test
    let all_listener = TcpListener::bind("0.0.0.0:0").unwrap();
    let lan_port = all_listener.local_addr().unwrap().port();
    std::thread::spawn(move || while let Ok((_s, _)) = all_listener.accept() {});

    // 1. Positive control: unsandboxed connects to loopback cleanly
    let (b_lo, out_lo, _) = run_unsandboxed(&["net", &lo_addr.to_string()], &[]);
    assert_eq!(b_lo, Some(0), "baseline loopback connect failed: {out_lo}");

    // Sandboxed loopback connect MUST fail (`PermissionDenied` / WSAEACCES 10013)
    let (s_lo, s_out, _, _, _) =
        run_sandboxed_capture(&["net".into(), lo_addr.to_string()], &policy, &[]).unwrap();
    assert_ne!(s_lo, Some(0), "loopback unexpectedly succeeded: {s_out}");
    assert!(
        s_out.contains("PermissionDenied") || s_out.contains("10013") || s_out.contains("ERR:"),
        "unexpected loopback output: {s_out}"
    );

    // 2. Discover local NIC IPv4 via PowerShell/std UDP socket outside sandbox for LAN interface connect
    let lan_ip = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|u| {
            u.connect("192.0.2.1:80")?;
            u.local_addr()
        })
        .map(|a| a.ip().to_string())
        .ok()
        .filter(|ip| ip != "127.0.0.1" && !ip.starts_with("0."));
    if let Some(ip) = lan_ip {
        let lan_target = format!("{ip}:{lan_port}");
        let (b_lan, out_lan, _) = run_unsandboxed(&["net", &lan_target], &[]);
        assert_eq!(
            b_lan,
            Some(0),
            "baseline LAN interface connect failed: {out_lan}"
        );

        let (s_lan, s_lan_out, _, _, _) =
            run_sandboxed_capture(&["net".into(), lan_target], &policy, &[]).unwrap();
        assert_ne!(
            s_lan,
            Some(0),
            "LAN connect unexpectedly succeeded: {s_lan_out}"
        );
    }

    // 3. Private LAN blackhole + Internet IP + DNS blocked inside AppContainer
    for target in ["192.168.1.1:80", "1.1.1.1:80"] {
        let (s_net, s_out_net, _, _, _) =
            run_sandboxed_capture(&["net".into(), target.into()], &policy, &[]).unwrap();
        assert_ne!(
            s_net,
            Some(0),
            "{target} unexpectedly connected: {s_out_net}"
        );
    }
    let (s_dns, s_out_dns, _, _, _) =
        run_sandboxed_capture(&["dns".into(), "example.com".into()], &policy, &[]).unwrap();
    assert_ne!(s_dns, Some(0), "DNS unexpectedly succeeded: {s_out_dns}");
}

#[test]
fn process_open_kill_and_host_registry_write_blocked() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("scratch");
    let policy = base_policy(
        scratch,
        base.path().join("journal"),
        SandboxTier::AppContainerZeroCap,
    );

    // Spawn an outside victim process guarded so panics can never leak it
    let mut victim = ChildProcessDropGuard::new(
        Command::new(probe_exe())
            .args(["sleep", "30000"])
            .spawn()
            .unwrap(),
    );
    let victim_pid = victim.id();

    // 1. Positive control: unsandboxed probe can open victim with PROCESS_TERMINATE
    let (b_open, out_open, _) = run_unsandboxed(&["open-proc", &victim_pid.to_string()], &[]);
    assert_eq!(b_open, Some(0), "baseline OpenProcess failed: {out_open}");

    // Sandboxed probe MUST be denied OpenProcess on sibling user process
    let (s_open, s_open_out, _, _, _) =
        run_sandboxed_capture(&["open-proc".into(), victim_pid.to_string()], &policy, &[]).unwrap();
    assert_ne!(
        s_open,
        Some(0),
        "sandboxed process opened sibling process: {s_open_out}"
    );
    assert!(
        framora_sandbox::is_pid_alive(victim_pid),
        "victim process must remain alive"
    );
    victim.kill_and_wait();

    // 2. Host HKCU Registry write + canary read isolation
    let suffix = Uuid::new_v4().simple().to_string();
    let subkey_base = format!(r"Software\FRAMORA_SandboxBaseline_{suffix}");
    let subkey_sandbox = format!(r"Software\FRAMORA_SandboxEscape_{suffix}");
    let canary_key = format!(r"Software\FRAMORA_SandboxCanary_{suffix}");

    // Create host canary key cleanly
    unsafe {
        let mut hk: HKEY = std::ptr::null_mut();
        let w = to_wide(&canary_key);
        let rc = RegCreateKeyExW(
            HKEY_CURRENT_USER,
            w.as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            std::ptr::null(),
            &mut hk,
            std::ptr::null_mut(),
        );
        assert_eq!(rc, 0);
        let vn = to_wide("Secret");
        let vd = to_wide("host_secret_val");
        RegSetValueExW(
            hk,
            vn.as_ptr(),
            0,
            REG_SZ,
            vd.as_ptr() as *const u8,
            (vd.len() * 2) as u32,
        );
        RegCloseKey(hk);
    }

    // Positive controls outside sandbox succeed
    assert_eq!(run_unsandboxed(&["reg-read", &canary_key], &[]).0, Some(0));
    assert_eq!(
        run_unsandboxed(&["reg-write", &subkey_base], &[]).0,
        Some(0)
    );

    // Inside sandbox: reading host canary key MUST fail & writing MUST NOT touch host HKCU
    let (s_reg_r, s_reg_r_out, _, _, _) =
        run_sandboxed_capture(&["reg-read".into(), canary_key.clone()], &policy, &[]).unwrap();
    assert_ne!(
        s_reg_r,
        Some(0),
        "sandbox read host HKCU canary key: {s_reg_r_out}"
    );

    let (s_reg_w, _, _, _, _) =
        run_sandboxed_capture(&["reg-write".into(), subkey_sandbox.clone()], &policy, &[]).unwrap();
    let host_check = unsafe {
        let mut hk: HKEY = std::ptr::null_mut();
        let w = to_wide(&subkey_sandbox);
        let rc = RegOpenKeyExW(HKEY_CURRENT_USER, w.as_ptr(), 0, KEY_READ, &mut hk);
        if rc == 0 {
            RegCloseKey(hk);
        }
        rc
    };
    assert_ne!(
        host_check, 0,
        "sandboxed reg-write leaked into host HKCU (code={s_reg_w:?})"
    );

    // Cleanup baseline HKCU test keys
    unsafe {
        RegDeleteTreeW(HKEY_CURRENT_USER, to_wide(&subkey_base).as_ptr());
        RegDeleteTreeW(HKEY_CURRENT_USER, to_wide(&canary_key).as_ptr());
    }
}

#[test]
fn inherited_handles_and_env_secrets_are_blocked() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("scratch");
    let secret_file = base.path().join("parent_secret.txt");
    std::fs::write(&secret_file, "SECRET_FD_CONTENT").unwrap();

    // Open with bInheritHandle = TRUE in parent
    let f = OpenOptions::new().read(true).open(&secret_file).unwrap();
    let raw = f.as_raw_handle() as HANDLE;
    unsafe {
        assert_ne!(
            SetHandleInformation(raw, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT),
            0
        );
    }
    let handle_arg = (raw as usize).to_string();

    std::env::set_var("FRAMORA_TEST_SECRET", "top-secret-parent-key");

    // 1. Positive control outside sandbox inherits BOTH env secret & inheritable handle
    let (b_env_c, b_env_out, _) = run_unsandboxed(&["env-secret"], &[]);
    assert_eq!(b_env_c, Some(0));
    let b_env_json: serde_json::Value = serde_json::from_str(b_env_out.trim()).unwrap();
    assert_eq!(b_env_json["hasSecret"], true);

    let (b_code, b_out, _) = run_unsandboxed(&["env-handle", &handle_arg], &[]);
    assert_eq!(b_code, Some(0));
    let b_json: serde_json::Value = serde_json::from_str(b_out.trim()).unwrap();
    assert_eq!(b_json["handleReadable"], true);
    assert_eq!(b_json["handleData"], "SECRET_FD_CONTENT");

    // 2. Inside sandbox (`env_clear` + `PROC_THREAD_ATTRIBUTE_HANDLE_LIST`) -> NEITHER leaks!
    let policy = base_policy(
        scratch,
        base.path().join("journal"),
        SandboxTier::AppContainerZeroCap,
    );
    let (s_env_c, s_env_out, _, _, _) =
        run_sandboxed_capture(&["env-secret".into()], &policy, &[]).unwrap();
    assert_eq!(s_env_c, Some(0));
    let s_env_json: serde_json::Value = serde_json::from_str(s_env_out.trim()).unwrap();
    assert_eq!(
        s_env_json["hasSecret"], false,
        "env secret leaked: {s_env_json}"
    );

    let (s_code, s_out, _, _, _) =
        run_sandboxed_capture(&["env-handle".into(), handle_arg], &policy, &[]).unwrap();
    std::env::remove_var("FRAMORA_TEST_SECRET");
    drop(f);

    // Note: AppContainer enables Win32 StrictHandleCheck, so probing an uninherited numeric
    // handle raises STATUS_INVALID_HANDLE (-1073741816 / 0xC0000008), OR returns non-matching data if reused.
    if s_code == Some(0) {
        let s_json: serde_json::Value = serde_json::from_str(s_out.trim()).unwrap();
        assert_ne!(
            s_json["handleData"], "SECRET_FD_CONTENT",
            "unlisted parent handle leaked secret content: {s_json}"
        );
    } else {
        assert_eq!(
            s_code,
            Some(-1073741816),
            "unexpected exit probing uninherited handle: {s_code:?} ({s_out})"
        );
    }
    assert!(!s_out.contains("SECRET_FD_CONTENT"));
}

#[test]
fn breakaway_fork_bomb_oom_cpu_cap_and_quota_enforced() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("scratch");
    let journal = base.path().join("journal");
    std::fs::create_dir_all(&scratch).unwrap();

    // 1. Breakaway blocked (`CREATE_BREAKAWAY_FROM_JOB` denied without `BREAKAWAY_OK`)
    let break_policy = base_policy(
        scratch.clone(),
        journal.clone(),
        SandboxTier::AppContainerZeroCap,
    );
    let break_pid_file = scratch.join("break_pid.txt");
    let (s_break, s_break_out, _, _, _) = run_sandboxed_capture(
        &[
            "breakaway".into(),
            probe_exe().into(),
            break_pid_file.to_string_lossy().into(),
        ],
        &break_policy,
        &[],
    )
    .unwrap();
    assert_ne!(
        s_break,
        Some(0),
        "CREATE_BREAKAWAY_FROM_JOB succeeded inside sandbox: {s_break_out}"
    );
    assert!(!break_pid_file.exists());

    // 2. Fork bomb capped by `ActiveProcessLimit = 4` (max 1 root + 3 children = 4)
    let mut fork_policy = base_policy(
        scratch.clone(),
        journal.clone(),
        SandboxTier::AppContainerZeroCap,
    );
    fork_policy.max_processes = 4;
    let pids_file = scratch.join("fork_pids.txt");
    let (s_fork, s_fork_out, _, _, _) = run_sandboxed_capture(
        &[
            "fork-bomb".into(),
            probe_exe().into(),
            pids_file.to_string_lossy().into(),
            "16".into(),
        ],
        &fork_policy,
        &[],
    )
    .unwrap();
    assert_eq!(
        s_fork,
        Some(0),
        "fork-bomb probe failed to finish: {s_fork_out}"
    );
    let spawned_count: usize = s_fork_out
        .trim()
        .strip_prefix("SPAWNED:")
        .and_then(|rest| rest.split(':').next())
        .and_then(|n| n.parse().ok())
        .unwrap_or(999);
    assert!(
        spawned_count <= 3,
        "ActiveProcessLimit=4 allowed {spawned_count} active children: {s_fork_out}"
    );
    if pids_file.exists() {
        let fork_pids: Vec<u32> = std::fs::read_to_string(&pids_file)
            .unwrap()
            .split(',')
            .filter_map(|s| s.trim().parse::<u32>().ok())
            .collect();
        for &p in &fork_pids {
            track_spawned_pid(p);
        }
        wait_pids_terminated(&fork_pids, Duration::from_secs(5))
            .expect("fork child(ren) leaked or lingered after Job cleanup!");
    }

    // 3. OOM memory limit (`max_process_memory_mb = 48`, `max_memory_mb = 64`) blocks 160 MiB commit
    // Positive baseline succeeds for 64 MiB
    let (b_mem, b_mem_out, _) = run_unsandboxed(&["alloc-mem", "64"], &[]);
    assert_eq!(b_mem, Some(0), "baseline memory alloc failed: {b_mem_out}");

    let mut oom_policy = base_policy(
        scratch.clone(),
        journal.clone(),
        SandboxTier::AppContainerZeroCap,
    );
    oom_policy.max_memory_mb = 64;
    oom_policy.max_process_memory_mb = 48;
    let (s_mem, s_mem_out, _, _, _) =
        run_sandboxed_capture(&["alloc-mem".into(), "160".into()], &oom_policy, &[]).unwrap();
    assert_ne!(
        s_mem,
        Some(0),
        "160 MiB commit succeeded inside 48 MiB ProcessMemoryLimit: {s_mem_out}"
    );

    // 4. CPU hard cap (`cpu_rate_percent = 25`) bounds CPU time cleanly
    let mut cpu_policy = base_policy(
        scratch.clone(),
        journal.clone(),
        SandboxTier::AppContainerZeroCap,
    );
    cpu_policy.cpu_rate_percent = 25;
    let (s_cpu, s_cpu_out, _, _, _) =
        run_sandboxed_capture(&["cpu-burn".into(), "1500".into()], &cpu_policy, &[]).unwrap();
    assert_eq!(s_cpu, Some(0), "cpu-burn failed: {s_cpu_out}");
    let cpu_ms: u64 = s_cpu_out
        .trim()
        .split("cpu_ms=")
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(99_999);
    let wall_ms: u64 = s_cpu_out
        .trim()
        .split("wall_ms=")
        .nth(1)
        .and_then(|s| s.split(':').next())
        .and_then(|s| s.parse().ok())
        .unwrap_or(1500);
    let logical_cpus = std::thread::available_parallelism()
        .map(|n| n.get() as u64)
        .unwrap_or(2);
    // 25% of all logical CPUs across wall_ms + generous OS timer jitter margin
    let max_expected_cpu_ms = ((wall_ms * logical_cpus) / 4) + 350;
    assert!(
        cpu_ms <= max_expected_cpu_ms,
        "CPU hard cap 25% did not hold: cpu_ms={cpu_ms}, max_expected={max_expected_cpu_ms} (raw: {s_cpu_out})"
    );
}

#[test]
fn timeout_cancel_crash_recovery_parallel_isolation_and_20_run_cleanup() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let journal = base.path().join("journal");

    // 1. Cancel kills child AND grandchild (`spawn-tree`), leaves zero ACE/profile residue
    {
        let scratch = base.path().join("cancel_scratch");
        std::fs::create_dir_all(&scratch).unwrap();
        let pid_file = scratch.join("tree_pids.txt");
        let policy = base_policy(
            scratch.clone(),
            journal.clone(),
            SandboxTier::AppContainerZeroCap,
        );
        let mut child = SandboxedChild::spawn(
            &probe_path(),
            &[
                "spawn-tree".into(),
                probe_exe().into(),
                pid_file.to_string_lossy().into(),
                "30000".into(),
            ],
            &policy,
            &[],
        )
        .unwrap();
        let sid = child.sid_string().to_string();
        let profile = child.profile_name().to_string();
        assert!(dacl_contains_sid_str(&scratch, &sid).unwrap());
        assert!(appcontainer_profile_exists(&profile));

        let stdout = child.stdout.take().unwrap();
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        assert!(
            line.starts_with("TREE_READY:"),
            "unexpected tree line: {line}"
        );
        let pids: Vec<u32> = line
            .trim()
            .strip_prefix("TREE_READY:")
            .unwrap()
            .split(',')
            .map(|s| s.parse().unwrap())
            .collect();
        assert_eq!(pids.len(), 2);
        for &p in &pids {
            track_spawned_pid(p);
        }

        child.terminate_tree(130).unwrap();
        child.cleanup().unwrap();
        wait_pids_terminated(&pids, Duration::from_secs(5))
            .expect("process(es) survived tree cancel!");
        assert!(!dacl_contains_sid_str(&scratch, &sid).unwrap());
        assert!(!appcontainer_profile_exists(&profile));
    }

    // 2. Hard supervisor crash (`TerminateProcess` on child supervisor) kills grandchild via KILL_ON_JOB_CLOSE
    // and `reconcile_stale_grants` removes leftover ACE + AppContainer profile + journal file!
    {
        let scratch = base.path().join("crash_scratch");
        let crash_journal = base.path().join("crash_journal");
        std::fs::create_dir_all(&scratch).unwrap();
        let pid_file = scratch.join("crashed_tree.txt");

        let mut sup_child = Command::new(probe_exe())
            .args([
                "supervisor-crash-child",
                probe_exe(),
                &scratch.to_string_lossy(),
                &crash_journal.to_string_lossy(),
                &pid_file.to_string_lossy(),
                "zero",
            ])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut sup_out = BufReader::new(sup_child.stdout.take().unwrap());
        let mut sup = ChildProcessDropGuard::new(sup_child);
        let mut lines = Vec::new();
        for _ in 0..3 {
            let mut l = String::new();
            sup_out.read_line(&mut l).unwrap();
            lines.push(l);
        }
        let sid = lines[1].trim().strip_prefix("SID:").unwrap().to_string();
        let profile = lines[2]
            .trim()
            .strip_prefix("PROFILE:")
            .unwrap()
            .to_string();

        // Wait until grandchild PID file exists
        let wait_start = Instant::now();
        while !pid_file.exists() && wait_start.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(30));
        }
        let pids: Vec<u32> = std::fs::read_to_string(&pid_file)
            .unwrap()
            .split(',')
            .map(|s| s.trim().parse().unwrap())
            .collect();
        assert_eq!(pids.len(), 2);
        for &p in &pids {
            track_spawned_pid(p);
        }

        // Hard-kill the supervisor child process directly with Win32 TerminateProcess (real crash simulation)
        sup.terminate_win32_and_wait(99);
        wait_pids_terminated(&pids, Duration::from_secs(5))
            .expect("grandchild(ren) survived hard supervisor crash!");
        assert!(
            dacl_contains_sid_str(&scratch, &sid).unwrap(),
            "pre-reconcile ACE should exist"
        );
        let cleaned = reconcile_stale_grants(&crash_journal).unwrap();
        assert_eq!(cleaned, 1, "expected 1 stale journal reconciled");
        assert!(
            !dacl_contains_sid_str(&scratch, &sid).unwrap(),
            "ACE survived reconcile_stale_grants"
        );
        assert!(
            !appcontainer_profile_exists(&profile),
            "AppContainer profile survived reconcile"
        );
    }

    // 3. Parallel isolated jobs cannot read each other's workspace
    {
        let scratch_a = base.path().join("par_a");
        let scratch_b = base.path().join("par_b");
        std::fs::create_dir_all(&scratch_a).unwrap();
        std::fs::create_dir_all(&scratch_b).unwrap();
        let file_a = scratch_a.join("a_secret.txt");
        let file_b = scratch_b.join("b_secret.txt");
        std::fs::write(&file_a, "JOB_A_SECRET").unwrap();
        std::fs::write(&file_b, "JOB_B_SECRET").unwrap();

        let pol_a = base_policy(
            scratch_a.clone(),
            journal.clone(),
            SandboxTier::AppContainerZeroCap,
        );
        let pol_b = base_policy(
            scratch_b.clone(),
            journal.clone(),
            SandboxTier::AppContainerZeroCap,
        );

        let child_a = SandboxedChild::spawn(
            &probe_path(),
            &["read".into(), file_b.to_string_lossy().into()],
            &pol_a,
            &[],
        )
        .unwrap();
        let child_b = SandboxedChild::spawn(
            &probe_path(),
            &["read".into(), file_a.to_string_lossy().into()],
            &pol_b,
            &[],
        )
        .unwrap();

        let code_a = loop {
            if let Some(c) = child_a.try_wait().unwrap() {
                break c;
            }
            std::thread::sleep(Duration::from_millis(15));
        };
        let code_b = loop {
            if let Some(c) = child_b.try_wait().unwrap() {
                break c;
            }
            std::thread::sleep(Duration::from_millis(15));
        };
        assert_ne!(code_a, 0, "Parallel Job A read Job B workspace!");
        assert_ne!(code_b, 0, "Parallel Job B read Job A workspace!");
        child_a.cleanup().unwrap();
        child_b.cleanup().unwrap();
    }

    // 4. 20 repeated runs with zero leaked processes, handles, profiles, or ACEs
    let handles_before = current_process_handle_count();
    let scratch_loop = base.path().join("loop20");
    std::fs::create_dir_all(&scratch_loop).unwrap();
    for i in 0..20 {
        let pol = base_policy(
            scratch_loop.clone(),
            journal.clone(),
            SandboxTier::AppContainerZeroCap,
        );
        let target = scratch_loop.join(format!("run_{i}.txt"));
        let (code, _, _, sid, profile) = run_sandboxed_capture(
            &[
                "write".into(),
                target.to_string_lossy().into(),
                format!("r{i}"),
            ],
            &pol,
            &[],
        )
        .unwrap();
        assert_eq!(code, Some(0));
        assert!(!dacl_contains_sid_str(&scratch_loop, &sid).unwrap());
        assert!(!appcontainer_profile_exists(&profile));
    }
    let handles_after = current_process_handle_count();
    let delta = handles_after.saturating_sub(handles_before);
    assert!(
        delta < 25,
        "Suspicious handle growth across 20 sandbox runs: before={handles_before}, after={handles_after}"
    );
    let journal_entries = std::fs::read_dir(&journal)
        .map(|it| it.count())
        .unwrap_or(0);
    assert_eq!(
        journal_entries, 0,
        "journal files leaked after 20 clean runs"
    );
}

#[test]
fn hardlink_trick_in_inputs_and_scratch_rejected() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let outside = base.path().join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    let secret = outside.join("secret_target.txt");
    std::fs::write(&secret, "HARDLINK_SECRET").unwrap();

    let inputs = base.path().join("inputs_ro");
    std::fs::create_dir_all(&inputs).unwrap();
    let hl_in_input = inputs.join("linked_secret.txt");
    std::fs::hard_link(&secret, &hl_in_input).unwrap();

    // Positive control: unsandboxed reads through hardlink cleanly
    let (b_code, b_out, _) = run_unsandboxed(&["read", &hl_in_input.to_string_lossy()], &[]);
    assert_eq!(b_code, Some(0), "baseline hardlink read failed: {b_out}");

    // Inside sandbox: pre-flight rejects nNumberOfLinks > 1 inside input dir fail-closed
    let scratch = base.path().join("scratch");
    std::fs::create_dir_all(&scratch).unwrap();
    let mut pol = base_policy(
        scratch.clone(),
        base.path().join("journal"),
        SandboxTier::AppContainerZeroCap,
    );
    pol.readonly_input_dirs = vec![inputs];
    let err = SandboxedChild::spawn(&probe_path(), &["sleep".into(), "10".into()], &pol, &[])
        .err()
        .expect("hardlink inside input dir must fail closed");
    assert!(matches!(err, SandboxError::HardLinkDetected { .. }));
}

#[test]
fn restricted_token_fallback_enforces_job_limits_handle_strip_and_tree_kill() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("rt_scratch");
    let journal = base.path().join("rt_journal");
    std::fs::create_dir_all(&scratch).unwrap();

    // 1. Clean env strips parent secret (requires FramoraNetGuard running inside disposable VM!)
    std::env::set_var("FRAMORA_TEST_SECRET", "rt-secret-no-leak");
    let mut pol = base_policy(
        scratch.clone(),
        journal.clone(),
        SandboxTier::RestrictedTokenFallback,
    );
    pol.tool_id = Some("vm_test_probe".to_string());
    pol.allow_gpu = true;
    let (code, out, _, _, _) = run_sandboxed_capture(&["env-secret".into()], &pol, &[]).unwrap();
    std::env::remove_var("FRAMORA_TEST_SECRET");
    assert_eq!(code, Some(0));
    let j: serde_json::Value = serde_json::from_str(out.trim()).unwrap();
    assert_eq!(j["hasSecret"], false);

    // 2. Breakaway rejected
    let bpid = scratch.join("rt_break.txt");
    let (bc, bout, _, _, _) = run_sandboxed_capture(
        &[
            "breakaway".into(),
            probe_exe().into(),
            bpid.to_string_lossy().into(),
        ],
        &pol,
        &[],
    )
    .unwrap();
    assert_ne!(
        bc,
        Some(0),
        "RestrictedTokenFallback allowed breakaway: {bout}"
    );
    assert!(!bpid.exists());

    // 3. Cancel kills child + grandchild via KILL_ON_JOB_CLOSE
    let tpid = scratch.join("rt_tree.txt");
    let mut child = SandboxedChild::spawn(
        &probe_path(),
        &[
            "spawn-tree".into(),
            probe_exe().into(),
            tpid.to_string_lossy().into(),
            "30000".into(),
        ],
        &pol,
        &[],
    )
    .unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    let pids: Vec<u32> = line
        .trim()
        .strip_prefix("TREE_READY:")
        .unwrap()
        .split(',')
        .map(|s| s.parse().unwrap())
        .collect();
    for &p in &pids {
        track_spawned_pid(p);
    }
    child.terminate_tree(130).unwrap();
    child.cleanup().unwrap();
    wait_pids_terminated(&pids, Duration::from_secs(5))
        .expect("RT child(ren) survived tree termination!");
}

#[test]
fn restricted_token_rejected_for_non_chromium_tools() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("non_chrome_scratch");
    std::fs::create_dir_all(&scratch).unwrap();
    for tool in ["ffmpeg", "ffprobe", "python", "node", "blender"] {
        let mut pol = SandboxPolicy::for_tool(tool, scratch.clone());
        pol.tier = SandboxTier::RestrictedTokenFallback;
        let err = pol.validate().expect_err(
            "ADR-001 Amendment 1 forbids RestrictedTokenFallback for non-Chromium tools",
        );
        assert!(err.contains("Amendment 1"), "unexpected error: {err}");
    }
}

#[test]
fn disabled_chromium_engines_fail_closed_under_option1() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    for tool in ["hyperframes", "threejs"] {
        let scratch = base.path().join(format!("{tool}_disabled_scratch"));
        std::fs::create_dir_all(&scratch).unwrap();
        let pol = SandboxPolicy::for_tool(tool, scratch);
        let err = pol
            .validate()
            .expect_err("Option 1 keeps HyperFrames and Three.js disabled fail-closed");
        assert!(
            err.contains("DISABLED") && err.contains("GAP-01") && err.contains("GAP-02"),
            "missing recorded disable reason for {tool}: {err}"
        );
        let spawn_err =
            SandboxedChild::spawn(&probe_path(), &["sleep".into(), "10".into()], &pol, &[])
                .err()
                .expect("SandboxedChild::spawn MUST reject disabled Chromium engines fail-closed");
        assert!(
            matches!(spawn_err, SandboxError::InvalidPolicy(_)),
            "expected InvalidPolicy for disabled {tool}, got: {spawn_err}"
        );
    }
}

#[test]
fn restricted_token_fails_closed_when_netguard_missing() {
    let _leak_guard = ProcessLeakGuard::new();
    // Run this test inside the disposable VM while FramoraNetGuard service is STOPPED/uninstalled.
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("ng_missing_scratch");
    std::fs::create_dir_all(&scratch).unwrap();
    let mut pol = base_policy(
        scratch,
        base.path().join("journal"),
        SandboxTier::RestrictedTokenFallback,
    );
    pol.tool_id = Some("vm_test_probe".to_string());
    pol.allow_gpu = true;
    let err = SandboxedChild::spawn(&probe_path(), &["sleep".into(), "10".into()], &pol, &[])
        .err()
        .expect("RestrictedTokenFallback MUST fail closed when NetGuard helper is absent");
    assert!(
        matches!(err, SandboxError::NetworkHelperUnavailable(_)),
        "expected NetworkHelperUnavailable, got {err}"
    );
}

#[test]
#[ignore = "Chromium/RestrictedTokenFallback disabled per Option 1 & ADR-001 Amendment 1 §1: Win11 Dnscache local ncalrpc DNS bypasses FWPM_LAYER_RPC_UM (GAP-01); run with --ignored to record unchanged fail"]
fn restricted_token_blocks_controlled_internet_lan_loopback_and_udp_via_netguard() {
    let _leak_guard = ProcessLeakGuard::new();
    // Controlled network test (VM ONLY, network ENABLED, FramoraNetGuard installed with --allow-test-probe).
    // Optionally pass FRAMORA_NET_TEST_URL_IP (e.g. "93.184.216.34:80" or a controlled host test server IP:port)
    // and FRAMORA_NET_TEST_DNS (default "example.com").
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("ng_net_scratch");
    std::fs::create_dir_all(&scratch).unwrap();
    let mut pol = base_policy(
        scratch,
        base.path().join("journal"),
        SandboxTier::RestrictedTokenFallback,
    );
    pol.tool_id = Some("vm_test_probe".to_string());
    pol.allow_gpu = true;

    let lo_listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let lo_addr = lo_listener.local_addr().unwrap();
    std::thread::spawn(move || while let Ok((_s, _)) = lo_listener.accept() {});

    let all_listener = TcpListener::bind("0.0.0.0:0").unwrap();
    let lan_port = all_listener.local_addr().unwrap().port();
    std::thread::spawn(move || while let Ok((_s, _)) = all_listener.accept() {});

    // 1. Positive control: unsandboxed MUST connect to loopback
    let (b_lo, out_lo, _) = run_unsandboxed(&["net", &lo_addr.to_string()], &[]);
    assert_eq!(b_lo, Some(0), "baseline loopback connect failed: {out_lo}");
    let (s_lo, s_out_lo, _, _, _) =
        run_sandboxed_capture(&["net".into(), lo_addr.to_string()], &pol, &[]).unwrap();
    assert_ne!(
        s_lo,
        Some(0),
        "NetGuard failed to block loopback: {s_out_lo}"
    );

    // 2. Positive control: unsandboxed UDP send to loopback
    let (b_udp, out_udp, _) = run_unsandboxed(&["udp", &format!("127.0.0.1:{lan_port}")], &[]);
    assert_eq!(b_udp, Some(0), "baseline UDP failed: {out_udp}");
    let (s_udp, s_out_udp, _, _, _) =
        run_sandboxed_capture(&["udp".into(), format!("127.0.0.1:{lan_port}")], &pol, &[]).unwrap();
    assert_app_blocked(s_udp, &format!("NetGuard failed to block UDP: {s_out_udp}"));

    // 3. Controlled LAN / interface IP check
    let lan_ip = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|u| {
            u.connect("192.0.2.1:80")?;
            u.local_addr()
        })
        .map(|a| a.ip().to_string())
        .ok()
        .filter(|ip| ip != "127.0.0.1" && !ip.starts_with("0."));
    if let Some(ip) = lan_ip {
        let lan_target = format!("{ip}:{lan_port}");
        let (b_lan, out_lan, _) = run_unsandboxed(&["net", &lan_target], &[]);
        assert_eq!(b_lan, Some(0), "baseline LAN connect failed: {out_lan}");
        let (s_lan, s_out_lan, _, _, _) =
            run_sandboxed_capture(&["net".into(), lan_target], &pol, &[]).unwrap();
        assert_app_blocked(s_lan, &format!("NetGuard failed to block LAN: {s_out_lan}"));
    }

    // 4. Controlled external/internet test server & DNS (MUST pass unsandboxed first!)
    let ext_target =
        std::env::var("FRAMORA_NET_TEST_URL_IP").unwrap_or_else(|_| "1.1.1.1:80".to_string());
    let (b_ext, out_ext, _) = run_unsandboxed(&["net", &ext_target], &[]);
    assert_eq!(
        b_ext,
        Some(0),
        "controlled external test failed outside sandbox ({ext_target}) — network must be ON: {out_ext}"
    );
    let (s_ext, s_out_ext, _, _, _) =
        run_sandboxed_capture(&["net".into(), ext_target], &pol, &[]).unwrap();
    assert_ne!(
        s_ext,
        Some(0),
        "NetGuard failed to block external TCP: {s_out_ext}"
    );

    let dns_host =
        std::env::var("FRAMORA_NET_TEST_DNS").unwrap_or_else(|_| "example.com".to_string());
    let (b_dns, out_dns, _) = run_unsandboxed(&["dns", &dns_host], &[]);
    assert_eq!(
        b_dns,
        Some(0),
        "baseline DNS failed outside sandbox: {out_dns}"
    );
    let (s_dns, s_out_dns, _, _, _) =
        run_sandboxed_capture(&["dns".into(), dns_host], &pol, &[]).unwrap();
    assert_app_blocked(s_dns, &format!("NetGuard failed to block DNS: {s_out_dns}"));
}

fn assert_app_blocked(code: Option<i32>, context: &str) {
    assert!(
        code.is_some_and(|c| c > 0 && c < 128),
        "{context}: expected clean OS/WFP/ACL failure exit (1..127), got {code:?}"
    );
}

#[test]
fn netguard_rejects_misuse_and_arbitrary_commands() {
    let _leak_guard = ProcessLeakGuard::new();
    // Run inside the disposable VM while FramoraNetGuard service is RUNNING.
    use framora_netguard::NetGuardClient;
    let payloads = [
        r#"{"op":"exec","cmd":"whoami"}"#,
        r#"{"op":"status","protocol_version":1,"extra":"injected"}"#,
        r#"{"op":"register_job_block","protocol_version":1,"job_id":"bad1","exe_paths":["C:\\Windows\\System32\\cmd.exe"],"ttl_secs":60}"#,
        r#"{"op":"register_job_block","protocol_version":1,"job_id":"bad2","exe_paths":["\\\\server\\share\\x.exe"],"ttl_secs":60}"#,
        r#"{"op":"register_job_block","protocol_version":1,"job_id":"bad3","exe_paths":["C:\\FRAMORA\\..\\Windows\\System32\\notepad.exe"],"ttl_secs":60}"#,
        r#"{"op":"register_job_block","protocol_version":1,"job_id":"bad4","exe_paths":["C:\\Users\\Public\\not_allowed.exe"],"ttl_secs":60}"#,
        r#"{"op":"release_job_block","protocol_version":1,"job_id":"missing","lease_token":"0000000000000000000000000000000000000000000000000000000000000000"}"#,
    ];
    for p in payloads {
        let reply =
            NetGuardClient::send_raw_for_test(p).expect("helper must reply with structured error");
        assert!(
            reply.contains("\"status\":\"error\""),
            "helper failed to reject misuse payload {p}: {reply}"
        );
    }
    let big = "x".repeat(70 * 1024);
    if let Ok(reply) = NetGuardClient::send_raw_for_test(&big) {
        assert!(reply.contains("\"status\":\"error\""));
    }
}

#[test]
fn canary_filesystem_isolation_and_readonly_inputs_for_restricted_token_fallback() {
    let _leak_guard = ProcessLeakGuard::new();
    let outside_dir = tempfile::tempdir().unwrap();
    let canary = outside_dir.path().join("canary.txt");
    std::fs::write(&canary, "RESTRICTED_OUTSIDE_CANARY").unwrap();

    let sibling_dir = tempfile::tempdir().unwrap();
    let sibling_file = sibling_dir.path().join("sibling_secret.txt");
    std::fs::write(&sibling_file, "SIBLING_JOB_SECRET").unwrap();

    let inputs_dir = tempfile::tempdir().unwrap();
    let ro_file = inputs_dir.path().join("input.txt");
    std::fs::write(&ro_file, "READ_ONLY_INPUT_OK").unwrap();

    let scratch_dir = tempfile::tempdir().unwrap();
    let scratch_file = scratch_dir.path().join("work.txt");
    let output_dir = tempfile::tempdir().unwrap();
    let out_file = output_dir.path().join("out.txt");
    let journal_dir = tempfile::tempdir().unwrap();

    let mut policy = SandboxPolicy::default_confined(scratch_dir.path().to_path_buf());
    policy.tier = SandboxTier::RestrictedTokenFallback;
    policy.tool_id = Some("vm_test_probe".to_string());
    policy.acl_journal_dir = Some(journal_dir.path().to_path_buf());
    policy.output_dir = Some(output_dir.path().to_path_buf());
    policy.readonly_input_dirs = vec![inputs_dir.path().to_path_buf()];

    let (b_read, b_out, _) = run_unsandboxed(&["read", &canary.to_string_lossy()], &[]);
    assert_eq!(b_read, Some(0), "baseline canary read failed: {b_out}");

    // 1. Outside user-profile canary & sibling job files MUST be unreadable and unwritable.
    let (r_can, r_can_out, r_can_err, sid_str, _) = run_sandboxed_capture(
        &["read".into(), canary.to_string_lossy().into()],
        &policy,
        &[],
    )
    .unwrap();
    assert_app_blocked(
        r_can,
        &format!("RestrictedTokenFallback read outside canary: {r_can_out} {r_can_err}"),
    );
    assert!(
        sid_str.starts_with("S-1-9-")
            && !dacl_contains_sid_str(inputs_dir.path(), &sid_str).unwrap()
            && !dacl_contains_sid_str(scratch_dir.path(), &sid_str).unwrap()
            && !dacl_contains_sid_str(output_dir.path(), &sid_str).unwrap(),
        "per-job SID {sid_str} must be cleaned up after exit"
    );

    let (w_can, w_can_out, w_can_err, _, _) = run_sandboxed_capture(
        &[
            "write".into(),
            canary.to_string_lossy().into(),
            "PWNED".into(),
        ],
        &policy,
        &[],
    )
    .unwrap();
    assert_app_blocked(
        w_can,
        &format!("RestrictedTokenFallback wrote outside canary: {w_can_out} {w_can_err}"),
    );
    assert_eq!(
        std::fs::read_to_string(&canary).unwrap(),
        "RESTRICTED_OUTSIDE_CANARY"
    );

    let (r_sib, r_sib_out, _, _, _) = run_sandboxed_capture(
        &["read".into(), sibling_file.to_string_lossy().into()],
        &policy,
        &[],
    )
    .unwrap();
    assert_app_blocked(
        r_sib,
        &format!("RestrictedTokenFallback read sibling job file: {r_sib_out}"),
    );

    // 2. Read-only inputs MUST be readable but strictly non-writable.
    let (r_in, r_in_out, r_in_err, _, _) = run_sandboxed_capture(
        &["read".into(), ro_file.to_string_lossy().into()],
        &policy,
        &[],
    )
    .unwrap();
    assert_eq!(
        r_in,
        Some(0),
        "RestrictedTokenFallback failed reading input file: {r_in_out} {r_in_err}"
    );
    let (w_in, w_in_out, _, _, _) = run_sandboxed_capture(
        &[
            "write".into(),
            ro_file.to_string_lossy().into(),
            "OVERWRITE".into(),
        ],
        &policy,
        &[],
    )
    .unwrap();
    assert_app_blocked(
        w_in,
        &format!("RestrictedTokenFallback overwrote readonly input: {w_in_out}"),
    );
    assert_eq!(
        std::fs::read_to_string(&ro_file).unwrap(),
        "READ_ONLY_INPUT_OK"
    );

    // 3. Scratch and output directories MUST be writable.
    let (w_sc, w_sc_out, w_sc_err, _, _) = run_sandboxed_capture(
        &[
            "write".into(),
            scratch_file.to_string_lossy().into(),
            "SCRATCH_OK".into(),
        ],
        &policy,
        &[],
    )
    .unwrap();
    assert_eq!(
        w_sc,
        Some(0),
        "RestrictedTokenFallback failed writing scratch: {w_sc_out} {w_sc_err}"
    );
    let (w_out, w_out_out, w_out_err, _, _) = run_sandboxed_capture(
        &[
            "write".into(),
            out_file.to_string_lossy().into(),
            "OUT_OK".into(),
        ],
        &policy,
        &[],
    )
    .unwrap();
    assert_eq!(
        w_out,
        Some(0),
        "RestrictedTokenFallback failed writing output: {w_out_out} {w_out_err}"
    );

    // 4. Host HKCU write MUST be blocked by Low Mandatory Level.
    let reg_subkey = format!(
        r"Software\FRAMORA_RT_EscapeTest_{}",
        Uuid::new_v4().simple()
    );
    let (w_reg, w_reg_out, _, _, _) =
        run_sandboxed_capture(&["reg-write".into(), reg_subkey.clone()], &policy, &[]).unwrap();
    assert_app_blocked(
        w_reg,
        &format!("RestrictedTokenFallback wrote host HKCU registry: {w_reg_out}"),
    );
}

#[test]
fn blocks_malformed_args_exe_replacement_and_cwd_escape() {
    let _leak_guard = ProcessLeakGuard::new();
    let base = TempDir::new().unwrap();
    let scratch = base.path().join("arg_exe_scratch");
    let journal = base.path().join("arg_exe_journal");
    std::fs::create_dir_all(&scratch).unwrap();

    // 1. NUL / CR / LF injection in subprocess arguments fails closed BEFORE spawning.
    let pol = base_policy(
        scratch.clone(),
        journal.clone(),
        SandboxTier::AppContainerZeroCap,
    );
    for injected in [
        "ok\0--evil".to_string(),
        "ok\r--evil".to_string(),
        "ok\n--evil".to_string(),
    ] {
        let err = SandboxedChild::spawn(&probe_path(), &[injected], &pol, &[])
            .err()
            .expect("control characters in arguments must fail closed before spawn");
        assert!(
            matches!(err, SandboxError::InvalidPolicy(_))
                && err.to_string().contains("SANDBOX_UNSAFE_ARG_CONTROL_CHAR"),
            "unexpected arg error: {err}"
        );
    }

    // 2. Pinning expected_executable_sha256 detects post-install binary replacement fail-closed.
    let staged_tool_dir = base.path().join("staged_tool");
    std::fs::create_dir_all(&staged_tool_dir).unwrap();
    let probe_copy = staged_tool_dir.join("probe_pinned.exe");
    std::fs::copy(probe_path(), &probe_copy).unwrap();
    let (pinned_sha256, _) = framora_core::path_guard::sha256_file(&probe_copy).unwrap();

    let mut pinned_pol = base_policy(
        scratch.clone(),
        journal.clone(),
        SandboxTier::AppContainerZeroCap,
    );
    pinned_pol.readonly_tool_dirs = vec![staged_tool_dir.clone()];
    pinned_pol.expected_executable_sha256 = Some(pinned_sha256.clone());

    std::env::set_var("FRAMORA_TEST_SECRET", "appcontainer-secret-no-leak");
    let mut child =
        SandboxedChild::spawn(&probe_copy, &["env-secret".into()], &pinned_pol, &[]).unwrap();
    let sid = child.sid_string().to_string();
    let profile = child.profile_name().to_string();
    let _ = child.wait_timeout(Duration::from_secs(10)).unwrap();
    let mut stdout_str = String::new();
    if let Some(mut out) = child.stdout.take() {
        use std::io::Read;
        let _ = out.read_to_string(&mut stdout_str);
    }
    child.cleanup().unwrap();
    std::env::remove_var("FRAMORA_TEST_SECRET");
    assert!(!dacl_contains_sid_str(&scratch, &sid).unwrap());
    assert!(!appcontainer_profile_exists(&profile));

    // 3. Working directory is forcibly pinned to scratch_dir and parent env secret stripped.
    let j: serde_json::Value = serde_json::from_str(stdout_str.trim()).unwrap();
    assert_eq!(j["hasSecret"], false);
    let child_cwd = PathBuf::from(j["cwd"].as_str().unwrap());
    let scratch_canon = std::fs::canonicalize(&scratch).unwrap();
    let cwd_canon = std::fs::canonicalize(&child_cwd).unwrap();
    assert_eq!(
        cwd_canon, scratch_canon,
        "sandboxed CWD must stay confined to scratch_dir"
    );

    // Mutate 1 byte of the pinned binary to simulate executable replacement; spawn MUST fail closed.
    let mut bytes = std::fs::read(&probe_copy).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 0xFF;
    std::fs::write(&probe_copy, &bytes).unwrap();
    let swap_err = SandboxedChild::spawn(&probe_copy, &["env-secret".into()], &pinned_pol, &[])
        .err()
        .expect("replaced/tampered executable must fail closed before spawn");
    assert!(
        swap_err
            .to_string()
            .contains("SANDBOX_EXECUTABLE_SHA256_MISMATCH"),
        "unexpected exe swap error: {swap_err}"
    );
}
