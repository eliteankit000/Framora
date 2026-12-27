//! Single-purpose Named Pipe server, Windows Service registration, and HKLM config storage.
//!
//! Security properties:
//! - Pipe SDDL `D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;IU)` + `PIPE_REJECT_REMOTE_CLIENTS`
//! - Max 64 KiB frame size, closed-set JSON schema (`NetGuardRequest`), zero arbitrary commands
//! - Rejects reparse points, UNC, traversal, OS dirs, non-NTFS volumes, and paths outside `AllowedRoot`
//! - Tracks owning client PID (`GetNamedPipeClientProcessId`) and automatically reaps dead/expired leases
//! - On service stop/uninstall, closing the dynamic WFP session removes all kernel filters cleanly

use crate::policy::{LeaseEntry, LeaseTable};
use crate::protocol::{
    decode_request_line, encode_response_line, is_path_under_allowed_root, validate_raw_exe_syntax,
    HKLM_CONFIG_SUBKEY, MAX_FRAME_BYTES, NETGUARD_PROTOCOL_VERSION, NETGUARD_SERVICE_NAME,
    PIPE_NAME,
};
use crate::protocol::{NetGuardError, NetGuardRequest, NetGuardResponse};
use crate::wfp::WfpDynamicSession;
use std::ffi::{c_void, OsStr};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::MetadataExt;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use uuid::Uuid;

use windows_sys::Win32::Foundation::{
    CloseHandle, LocalFree, ERROR_PIPE_CONNECTED, HANDLE, HLOCAL, INVALID_HANDLE_VALUE,
    STILL_ACTIVE,
};
use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
use windows_sys::Win32::Storage::FileSystem::{
    FlushFileBuffers, GetVolumeInformationW, ReadFile, WriteFile, FILE_ATTRIBUTE_REPARSE_POINT,
    PIPE_ACCESS_DUPLEX,
};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, PIPE_READMODE_MESSAGE,
    PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_MESSAGE, PIPE_WAIT,
};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteTreeW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
    HKEY, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE, REG_DWORD, REG_OPTION_NON_VOLATILE, REG_SZ,
};
use windows_sys::Win32::System::SystemServices::FILE_PERSISTENT_ACLS;
use windows_sys::Win32::System::Threading::{
    GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
};

const SDDL_REVISION_1: u32 = 1;
const FILE_FLAG_FIRST_PIPE_INSTANCE: u32 = 0x0008_0000;
const PIPE_SDDL: &str = "D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGW;;;IU)";
const SC_MANAGER_ALL_ACCESS: u32 = 0xF003F;
const SERVICE_ALL_ACCESS: u32 = 0xF01FF;
const SERVICE_WIN32_OWN_PROCESS: u32 = 0x0000_0010;
const SERVICE_AUTO_START: u32 = 0x0000_0002;
const SERVICE_ERROR_NORMAL: u32 = 0x0000_0001;
const SERVICE_CONTROL_STOP: u32 = 0x0000_0001;
const SERVICE_CONTROL_SHUTDOWN: u32 = 0x0000_0005;
const SERVICE_STOPPED: u32 = 0x0000_0001;
const SERVICE_START_PENDING: u32 = 0x0000_0002;
const SERVICE_STOP_PENDING: u32 = 0x0000_0003;
const SERVICE_RUNNING: u32 = 0x0000_0004;
const SERVICE_ACCEPT_STOP: u32 = 0x0000_0001;
const SERVICE_ACCEPT_SHUTDOWN: u32 = 0x0000_0004;

#[repr(C)]
struct ServiceStatus {
    service_type: u32,
    current_state: u32,
    controls_accepted: u32,
    win32_exit_code: u32,
    service_specific_exit_code: u32,
    check_point: u32,
    wait_hint: u32,
}

#[repr(C)]
struct ServiceTableEntryW {
    service_name: *mut u16,
    service_proc: Option<unsafe extern "system" fn(u32, *mut *mut u16)>,
}

#[link(name = "advapi32")]
extern "system" {
    fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
        string_security_descriptor: *const u16,
        string_sd_revision: u32,
        security_descriptor: *mut *mut c_void,
        security_descriptor_size: *mut u32,
    ) -> i32;
    fn OpenSCManagerW(
        machine_name: *const u16,
        database_name: *const u16,
        desired_access: u32,
    ) -> HANDLE;
    fn CreateServiceW(
        sc_manager: HANDLE,
        service_name: *const u16,
        display_name: *const u16,
        desired_access: u32,
        service_type: u32,
        start_type: u32,
        error_control: u32,
        binary_path_name: *const u16,
        load_order_group: *const u16,
        tag_id: *mut u32,
        dependencies: *const u16,
        service_start_name: *const u16,
        password: *const u16,
    ) -> HANDLE;
    fn OpenServiceW(sc_manager: HANDLE, service_name: *const u16, desired_access: u32) -> HANDLE;
    fn StartServiceW(
        service: HANDLE,
        num_service_args: u32,
        service_arg_vectors: *const *const u16,
    ) -> i32;
    fn ControlService(service: HANDLE, control: u32, service_status: *mut ServiceStatus) -> i32;
    fn QueryServiceStatus(service: HANDLE, service_status: *mut ServiceStatus) -> i32;
    fn DeleteService(service: HANDLE) -> i32;
    fn CloseServiceHandle(sc_object: HANDLE) -> i32;
    fn StartServiceCtrlDispatcherW(service_start_table: *const ServiceTableEntryW) -> i32;
    fn RegisterServiceCtrlHandlerExW(
        service_name: *const u16,
        handler_proc: unsafe extern "system" fn(u32, u32, *mut c_void, *mut c_void) -> u32,
        context: *mut c_void,
    ) -> HANDLE;
    fn SetServiceStatus(service_status_handle: HANDLE, service_status: *const ServiceStatus)
        -> i32;
}

#[link(name = "kernel32")]
extern "system" {
    fn GetNamedPipeClientProcessId(pipe: HANDLE, client_process_id: *mut u32) -> i32;
}

#[derive(Debug, Clone)]
pub struct HelperConfig {
    pub allowed_root: PathBuf,
    pub allow_test_probe: bool,
}

struct SharedState {
    config: HelperConfig,
    wfp: WfpDynamicSession,
    leases: LeaseTable,
}

static STOP_FLAG: AtomicBool = AtomicBool::new(false);
static STATUS_HANDLE: Mutex<usize> = Mutex::new(0);

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

fn is_pid_alive(pid: u32) -> bool {
    let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if h.is_null() {
        return false;
    }
    let mut code: u32 = 0;
    let ok = unsafe { GetExitCodeProcess(h, &mut code) };
    unsafe { CloseHandle(h) };
    ok != 0 && code == STILL_ACTIVE as u32
}

fn verify_ntfs_and_no_reparse(path: &Path) -> Result<PathBuf, NetGuardError> {
    let mut cur = PathBuf::new();
    for comp in path.components() {
        cur.push(comp);
        if matches!(comp, Component::Prefix(_) | Component::RootDir) {
            continue;
        }
        if cur.exists() {
            let meta = std::fs::symlink_metadata(&cur).map_err(|e| NetGuardError::InvalidPath {
                path: cur.clone(),
                reason: format!("metadata check failed: {e}"),
            })?;
            if meta.file_type().is_symlink()
                || (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
            {
                return Err(NetGuardError::InvalidPath {
                    path: cur,
                    reason: "Symlink or NTFS junction rejected".to_string(),
                });
            }
        }
    }
    let canon = std::fs::canonicalize(path).map_err(|e| NetGuardError::InvalidPath {
        path: path.to_path_buf(),
        reason: format!("canonicalize failed: {e}"),
    })?;
    let raw = canon.to_string_lossy();
    let clean = if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return Err(NetGuardError::InvalidPath {
            path: PathBuf::from(rest),
            reason: "UNC path rejected".to_string(),
        });
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        canon
    };

    let clean_s = clean.to_string_lossy();
    let drive_root = format!("{}:\\", clean_s.chars().next().unwrap_or('C'));
    let wide_root = to_wide(&drive_root);
    let mut fs_buf = [0u16; 64];
    let mut flags: u32 = 0;
    let ok = unsafe {
        GetVolumeInformationW(
            wide_root.as_ptr(),
            std::ptr::null_mut(),
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut flags,
            fs_buf.as_mut_ptr(),
            fs_buf.len() as u32,
        )
    };
    let len = fs_buf.iter().position(|&c| c == 0).unwrap_or(fs_buf.len());
    let fs_name = String::from_utf16_lossy(&fs_buf[..len]);
    if ok == 0 || (flags & FILE_PERSISTENT_ACLS) == 0 || !fs_name.eq_ignore_ascii_case("NTFS") {
        return Err(NetGuardError::InvalidPath {
            path: clean,
            reason: format!("Volume filesystem '{fs_name}' is not NTFS with persistent ACLs"),
        });
    }
    Ok(clean)
}

fn read_hklm_config() -> Result<HelperConfig, NetGuardError> {
    let subkey = to_wide(HKLM_CONFIG_SUBKEY);
    let mut hkey: HKEY = std::ptr::null_mut();
    let rc = unsafe { RegOpenKeyExW(HKEY_LOCAL_MACHINE, subkey.as_ptr(), 0, KEY_READ, &mut hkey) };
    if rc != 0 {
        return Err(NetGuardError::PipeUnavailable(format!(
            "HKLM\\{HKLM_CONFIG_SUBKEY} missing (error {rc}); helper not installed"
        )));
    }

    let mut root_buf = [0u16; 1024];
    let mut root_bytes: u32 = (root_buf.len() * 2) as u32;
    let mut val_type: u32 = 0;
    let root_name = to_wide("AllowedRoot");
    let qrc = unsafe {
        RegQueryValueExW(
            hkey,
            root_name.as_ptr(),
            std::ptr::null_mut(),
            &mut val_type,
            root_buf.as_mut_ptr() as *mut u8,
            &mut root_bytes,
        )
    };

    let mut tp: u32 = 0;
    let mut tp_size: u32 = std::mem::size_of::<u32>() as u32;
    let tp_name = to_wide("AllowTestProbe");
    let _ = unsafe {
        RegQueryValueExW(
            hkey,
            tp_name.as_ptr(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut tp as *mut u32 as *mut u8,
            &mut tp_size,
        )
    };
    unsafe { RegCloseKey(hkey) };

    if qrc != 0 || val_type != REG_SZ {
        return Err(NetGuardError::PipeUnavailable(format!(
            "AllowedRoot registry value invalid (error {qrc})"
        )));
    }
    let u16_len = (root_bytes as usize / 2).min(root_buf.len());
    let nul_pos = root_buf[..u16_len]
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(u16_len);
    let root_str = String::from_utf16_lossy(&root_buf[..nul_pos]);
    Ok(HelperConfig {
        allowed_root: PathBuf::from(root_str),
        allow_test_probe: tp == 1,
    })
}

fn write_hklm_config(cfg: &HelperConfig) -> Result<(), NetGuardError> {
    let subkey = to_wide(HKLM_CONFIG_SUBKEY);
    let mut hkey: HKEY = std::ptr::null_mut();
    let rc = unsafe {
        RegCreateKeyExW(
            HKEY_LOCAL_MACHINE,
            subkey.as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            std::ptr::null(),
            &mut hkey,
            std::ptr::null_mut(),
        )
    };
    if rc != 0 {
        return Err(NetGuardError::Unauthorized(format!(
            "RegCreateKeyExW failed (error {rc}); run --install as Administrator inside the disposable VM"
        )));
    }
    let root_name = to_wide("AllowedRoot");
    let root_val = to_wide(&cfg.allowed_root.to_string_lossy());
    let r1 = unsafe {
        RegSetValueExW(
            hkey,
            root_name.as_ptr(),
            0,
            REG_SZ,
            root_val.as_ptr() as *const u8,
            (root_val.len() * 2) as u32,
        )
    };
    let tp_name = to_wide("AllowTestProbe");
    let tp_val: u32 = if cfg.allow_test_probe { 1 } else { 0 };
    let r2 = unsafe {
        RegSetValueExW(
            hkey,
            tp_name.as_ptr(),
            0,
            REG_DWORD,
            &tp_val as *const u32 as *const u8,
            std::mem::size_of::<u32>() as u32,
        )
    };
    unsafe { RegCloseKey(hkey) };
    if r1 != 0 || r2 != 0 {
        return Err(NetGuardError::Unauthorized(format!(
            "RegSetValueExW failed (r1={r1}, r2={r2})"
        )));
    }
    Ok(())
}

pub fn install_service(allowed_root: &Path, allow_test_probe: bool) -> Result<(), NetGuardError> {
    let raw = allowed_root.to_string_lossy();
    if raw.len() <= 3 || !allowed_root.is_absolute() {
        return Err(NetGuardError::InvalidPath {
            path: allowed_root.to_path_buf(),
            reason: "AllowedRoot must be a dedicated non-root absolute NTFS directory".to_string(),
        });
    }
    let clean_root = verify_ntfs_and_no_reparse(allowed_root)?;
    let exe_path = std::env::current_exe()
        .map_err(|e| NetGuardError::PipeUnavailable(format!("current_exe failed: {e}")))?;
    let clean_exe = verify_ntfs_and_no_reparse(&exe_path)?;

    write_hklm_config(&HelperConfig {
        allowed_root: clean_root,
        allow_test_probe,
    })?;

    let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_ALL_ACCESS) };
    if scm.is_null() {
        return Err(NetGuardError::Unauthorized(
            "OpenSCManagerW failed; Administrator rights required inside disposable VM".to_string(),
        ));
    }
    let svc_name = to_wide(NETGUARD_SERVICE_NAME);
    let disp_name = to_wide("FRAMORA NetGuard (Chromium Sandbox Egress Blocker)");
    let bin_path = to_wide(&format!("\"{}\" --run-service", clean_exe.display()));
    let svc = unsafe {
        CreateServiceW(
            scm,
            svc_name.as_ptr(),
            disp_name.as_ptr(),
            SERVICE_ALL_ACCESS,
            SERVICE_WIN32_OWN_PROCESS,
            SERVICE_AUTO_START,
            SERVICE_ERROR_NORMAL,
            bin_path.as_ptr(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null(), // LocalSystem
            std::ptr::null(),
        )
    };
    if svc.is_null() {
        unsafe { CloseServiceHandle(scm) };
        return Err(NetGuardError::Unauthorized(format!(
            "CreateServiceW failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let start_ok = unsafe { StartServiceW(svc, 0, std::ptr::null()) };
    let start_err = if start_ok == 0 {
        Some(std::io::Error::last_os_error())
    } else {
        None
    };
    unsafe {
        CloseServiceHandle(svc);
        CloseServiceHandle(scm);
    }
    if let Some(err) = start_err {
        return Err(NetGuardError::PipeUnavailable(format!(
            "Service created but StartServiceW failed: {err}"
        )));
    }
    Ok(())
}

pub fn uninstall_service() -> Result<(), NetGuardError> {
    let scm = unsafe { OpenSCManagerW(std::ptr::null(), std::ptr::null(), SC_MANAGER_ALL_ACCESS) };
    if scm.is_null() {
        return Err(NetGuardError::Unauthorized(
            "OpenSCManagerW failed; Administrator rights required".to_string(),
        ));
    }
    let svc_name = to_wide(NETGUARD_SERVICE_NAME);
    let svc = unsafe { OpenServiceW(scm, svc_name.as_ptr(), SERVICE_ALL_ACCESS) };
    if !svc.is_null() {
        let mut st = ServiceStatus {
            service_type: SERVICE_WIN32_OWN_PROCESS,
            current_state: 0,
            controls_accepted: 0,
            win32_exit_code: 0,
            service_specific_exit_code: 0,
            check_point: 0,
            wait_hint: 0,
        };
        unsafe {
            let _ = ControlService(svc, SERVICE_CONTROL_STOP, &mut st);
        }
        for _ in 0..50 {
            if st.current_state == SERVICE_STOPPED {
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
            if unsafe { QueryServiceStatus(svc, &mut st) } == 0 {
                break;
            }
        }
        let _ = unsafe { DeleteService(svc) };
        unsafe { CloseServiceHandle(svc) };
    }
    unsafe { CloseServiceHandle(scm) };

    let subkey = to_wide(HKLM_CONFIG_SUBKEY);
    let _ = unsafe { RegDeleteTreeW(HKEY_LOCAL_MACHINE, subkey.as_ptr()) };
    Ok(())
}

fn handle_request(
    shared: &Arc<Mutex<SharedState>>,
    line: &str,
    client_pid: u32,
) -> NetGuardResponse {
    let req = match decode_request_line(line) {
        Ok(r) => r,
        Err(e) => {
            return NetGuardResponse::Error {
                protocol_version: NETGUARD_PROTOCOL_VERSION,
                code: "PROTOCOL_ERROR".to_string(),
                message: e.to_string(),
            };
        }
    };

    let mut st = match shared.lock() {
        Ok(g) => g,
        Err(_) => {
            return NetGuardResponse::Error {
                protocol_version: NETGUARD_PROTOCOL_VERSION,
                code: "LOCK_POISONED".to_string(),
                message: "Internal state unavailable".to_string(),
            };
        }
    };

    // Always reap stale leases before servicing requests.
    let stale = st.leases.reap_stale(Instant::now(), is_pid_alive);
    for entry in stale {
        st.wfp.remove_filters(&entry.filter_ids);
    }

    match req {
        NetGuardRequest::Status { protocol_version } => {
            if protocol_version != NETGUARD_PROTOCOL_VERSION {
                return NetGuardResponse::Error {
                    protocol_version: NETGUARD_PROTOCOL_VERSION,
                    code: "VERSION_MISMATCH".to_string(),
                    message: "Unsupported protocol version".to_string(),
                };
            }
            NetGuardResponse::StatusOk {
                protocol_version: NETGUARD_PROTOCOL_VERSION,
                service: NETGUARD_SERVICE_NAME.to_string(),
                wfp_dynamic_session_active: true,
                active_leases: st.leases.len(),
                allow_test_probe: st.config.allow_test_probe,
                allowed_root: st.config.allowed_root.to_string_lossy().to_string(),
            }
        }
        NetGuardRequest::RegisterJobBlock {
            protocol_version,
            job_id,
            exe_paths,
            ttl_secs,
        } => {
            if protocol_version != NETGUARD_PROTOCOL_VERSION {
                return NetGuardResponse::Error {
                    protocol_version: NETGUARD_PROTOCOL_VERSION,
                    code: "VERSION_MISMATCH".to_string(),
                    message: "Unsupported protocol version".to_string(),
                };
            }
            let bounded_ttl = match st.leases.precheck_register(&job_id, &exe_paths, ttl_secs) {
                Ok(t) => t,
                Err(e) => {
                    return NetGuardResponse::Error {
                        protocol_version: NETGUARD_PROTOCOL_VERSION,
                        code: "REJECTED".to_string(),
                        message: e.to_string(),
                    };
                }
            };

            let mut canon_paths = Vec::with_capacity(exe_paths.len());
            for raw in &exe_paths {
                let parsed = match validate_raw_exe_syntax(raw) {
                    Ok(p) => p,
                    Err(e) => {
                        return NetGuardResponse::Error {
                            protocol_version: NETGUARD_PROTOCOL_VERSION,
                            code: "INVALID_PATH".to_string(),
                            message: e.to_string(),
                        };
                    }
                };
                let canon = match verify_ntfs_and_no_reparse(&parsed) {
                    Ok(p) => p,
                    Err(e) => {
                        return NetGuardResponse::Error {
                            protocol_version: NETGUARD_PROTOCOL_VERSION,
                            code: "INVALID_PATH".to_string(),
                            message: e.to_string(),
                        };
                    }
                };
                if !canon.is_file() {
                    return NetGuardResponse::Error {
                        protocol_version: NETGUARD_PROTOCOL_VERSION,
                        code: "INVALID_PATH".to_string(),
                        message: format!("Executable does not exist: {}", canon.display()),
                    };
                }
                let is_allowed_probe = st.config.allow_test_probe
                    && canon
                        .file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.eq_ignore_ascii_case("sandbox_probe.exe"))
                        .unwrap_or(false)
                    && is_path_under_allowed_root(&canon, &st.config.allowed_root);
                if !is_path_under_allowed_root(&canon, &st.config.allowed_root) && !is_allowed_probe
                {
                    return NetGuardResponse::Error {
                        protocol_version: NETGUARD_PROTOCOL_VERSION,
                        code: "PATH_OUTSIDE_ALLOWED_ROOT".to_string(),
                        message: format!(
                            "Refusing to block executable outside AllowedRoot: {}",
                            canon.display()
                        ),
                    };
                }
                canon_paths.push(canon);
            }

            let filter_ids = match st.wfp.block_executables(&job_id, &canon_paths) {
                Ok(ids) => ids,
                Err(e) => {
                    return NetGuardResponse::Error {
                        protocol_version: NETGUARD_PROTOCOL_VERSION,
                        code: "WFP_FAILED".to_string(),
                        message: e.to_string(),
                    };
                }
            };
            let filter_count = filter_ids.len();
            let lease_token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
            st.leases.insert(LeaseEntry {
                job_id: job_id.clone(),
                lease_token: lease_token.clone(),
                client_pid,
                filter_ids,
                exe_paths,
                expires_at: LeaseTable::make_expiry(Instant::now(), bounded_ttl),
            });

            NetGuardResponse::Registered {
                protocol_version: NETGUARD_PROTOCOL_VERSION,
                job_id,
                lease_token,
                filter_count,
                expires_in_secs: bounded_ttl,
            }
        }
        NetGuardRequest::ReleaseJobBlock {
            protocol_version,
            job_id,
            lease_token,
        } => {
            if protocol_version != NETGUARD_PROTOCOL_VERSION {
                return NetGuardResponse::Error {
                    protocol_version: NETGUARD_PROTOCOL_VERSION,
                    code: "VERSION_MISMATCH".to_string(),
                    message: "Unsupported protocol version".to_string(),
                };
            }
            match st
                .leases
                .take_for_release(&job_id, &lease_token, client_pid)
            {
                Ok(entry) => {
                    st.wfp.remove_filters(&entry.filter_ids);
                    NetGuardResponse::Released {
                        protocol_version: NETGUARD_PROTOCOL_VERSION,
                        job_id,
                    }
                }
                Err(e) => NetGuardResponse::Error {
                    protocol_version: NETGUARD_PROTOCOL_VERSION,
                    code: "UNAUTHORIZED".to_string(),
                    message: e.to_string(),
                },
            }
        }
    }
}

fn create_secure_pipe() -> Result<HANDLE, NetGuardError> {
    let sddl_w = to_wide(PIPE_SDDL);
    let mut sd: *mut c_void = std::ptr::null_mut();
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl_w.as_ptr(),
            SDDL_REVISION_1,
            &mut sd,
            std::ptr::null_mut(),
        )
    } == 0
    {
        return Err(NetGuardError::PipeUnavailable(format!(
            "SDDL conversion failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let sa = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: sd,
        bInheritHandle: 0,
    };
    let pipe_w = to_wide(PIPE_NAME);
    let handle = unsafe {
        CreateNamedPipeW(
            pipe_w.as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_MESSAGE | PIPE_READMODE_MESSAGE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            MAX_FRAME_BYTES as u32,
            MAX_FRAME_BYTES as u32,
            2000,
            &sa,
        )
    };
    unsafe { LocalFree(sd as HLOCAL) };
    if handle == INVALID_HANDLE_VALUE {
        return Err(NetGuardError::PipeUnavailable(format!(
            "CreateNamedPipeW failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    Ok(handle)
}

pub fn run_server_loop() -> Result<(), NetGuardError> {
    STOP_FLAG.store(false, Ordering::SeqCst);
    let config = read_hklm_config()?;
    let wfp = WfpDynamicSession::open()?;
    let shared = Arc::new(Mutex::new(SharedState {
        config,
        wfp,
        leases: LeaseTable::new(),
    }));

    // Background reaper guarantees expired / dead-PID job blocks clear even when idle.
    let reaper_shared = Arc::clone(&shared);
    let reaper = std::thread::spawn(move || {
        while !STOP_FLAG.load(Ordering::Relaxed) {
            for _ in 0..8 {
                if STOP_FLAG.load(Ordering::Relaxed) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(250));
            }
            if STOP_FLAG.load(Ordering::Relaxed) {
                break;
            }
            if let Ok(mut st) = reaper_shared.lock() {
                let stale = st.leases.reap_stale(Instant::now(), is_pid_alive);
                for entry in stale {
                    st.wfp.remove_filters(&entry.filter_ids);
                }
            }
        }
    });

    // Hold a single persistent pipe handle created with FILE_FLAG_FIRST_PIPE_INSTANCE
    // to eliminate TOCTOU pipe-squatting windows between client requests.
    let pipe = create_secure_pipe()?;

    while !STOP_FLAG.load(Ordering::SeqCst) {
        let connected = unsafe { ConnectNamedPipe(pipe, std::ptr::null_mut()) };
        if STOP_FLAG.load(Ordering::SeqCst) {
            unsafe { DisconnectNamedPipe(pipe) };
            break;
        }
        let ok = connected != 0
            || std::io::Error::last_os_error().raw_os_error() == Some(ERROR_PIPE_CONNECTED as i32);
        if !ok {
            unsafe { DisconnectNamedPipe(pipe) };
            continue;
        }
        let mut client_pid: u32 = 0;
        let pid_ok = unsafe { GetNamedPipeClientProcessId(pipe, &mut client_pid) };
        if pid_ok == 0 || client_pid == 0 {
            unsafe { DisconnectNamedPipe(pipe) };
            continue;
        }

        let mut buf = vec![0u8; MAX_FRAME_BYTES + 2];
        let mut bytes_read: u32 = 0;
        let read_ok = unsafe {
            ReadFile(
                pipe,
                buf.as_mut_ptr(),
                buf.len() as u32,
                &mut bytes_read,
                std::ptr::null_mut(),
            )
        };
        let resp = if read_ok == 0 || bytes_read as usize > MAX_FRAME_BYTES {
            NetGuardResponse::Error {
                protocol_version: NETGUARD_PROTOCOL_VERSION,
                code: "INVALID_FRAME".to_string(),
                message: "Frame read failed or exceeded 64 KiB cap".to_string(),
            }
        } else {
            let line = String::from_utf8_lossy(&buf[..bytes_read as usize]);
            handle_request(&shared, line.trim(), client_pid)
        };
        if let Ok(encoded) = encode_response_line(&resp) {
            let mut written: u32 = 0;
            unsafe {
                WriteFile(
                    pipe,
                    encoded.as_ptr(),
                    encoded.len() as u32,
                    &mut written,
                    std::ptr::null_mut(),
                );
                FlushFileBuffers(pipe);
            }
        }
        unsafe { DisconnectNamedPipe(pipe) };
    }
    unsafe { CloseHandle(pipe) };

    let _ = reaper.join();
    if let Ok(mut st) = shared.lock() {
        for entry in st.leases.drain_all() {
            st.wfp.remove_filters(&entry.filter_ids);
        }
    }
    Ok(())
}

fn report_status(state: u32, exit_code: u32) {
    let h = STATUS_HANDLE.lock().map(|g| *g).unwrap_or(0) as HANDLE;
    if h.is_null() {
        return;
    }
    let st = ServiceStatus {
        service_type: SERVICE_WIN32_OWN_PROCESS,
        current_state: state,
        controls_accepted: if state == SERVICE_RUNNING {
            SERVICE_ACCEPT_STOP | SERVICE_ACCEPT_SHUTDOWN
        } else {
            0
        },
        win32_exit_code: exit_code,
        service_specific_exit_code: 0,
        check_point: 0,
        wait_hint: if state == SERVICE_RUNNING || state == SERVICE_STOPPED {
            0
        } else {
            5000
        },
    };
    unsafe {
        SetServiceStatus(h, &st);
    }
}

unsafe extern "system" fn ctrl_handler(
    control: u32,
    _event_type: u32,
    _event_data: *mut c_void,
    _context: *mut c_void,
) -> u32 {
    match control {
        SERVICE_CONTROL_STOP | SERVICE_CONTROL_SHUTDOWN => {
            STOP_FLAG.store(true, Ordering::SeqCst);
            report_status(SERVICE_STOP_PENDING, 0);
            // Unblock ConnectNamedPipe on a helper thread without stalling SCM's control dispatcher.
            let _ = std::thread::spawn(|| {
                let _ = crate::client::NetGuardClient::status();
            });
            0
        }
        _ => 0,
    }
}

unsafe extern "system" fn service_main(_argc: u32, _argv: *mut *mut u16) {
    let svc_name = to_wide(NETGUARD_SERVICE_NAME);
    let h = RegisterServiceCtrlHandlerExW(svc_name.as_ptr(), ctrl_handler, std::ptr::null_mut());
    if h.is_null() {
        return;
    }
    if let Ok(mut g) = STATUS_HANDLE.lock() {
        *g = h as usize;
    }
    report_status(SERVICE_START_PENDING, 0);
    report_status(SERVICE_RUNNING, 0);
    let res = run_server_loop();
    report_status(SERVICE_STOPPED, if res.is_ok() { 0 } else { 1 });
}

pub fn run_windows_service() -> Result<(), NetGuardError> {
    let mut name = to_wide(NETGUARD_SERVICE_NAME);
    let table = [
        ServiceTableEntryW {
            service_name: name.as_mut_ptr(),
            service_proc: Some(service_main),
        },
        ServiceTableEntryW {
            service_name: std::ptr::null_mut(),
            service_proc: None,
        },
    ];
    let ok = unsafe { StartServiceCtrlDispatcherW(table.as_ptr()) };
    if ok == 0 {
        return Err(NetGuardError::PipeUnavailable(format!(
            "StartServiceCtrlDispatcherW failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    Ok(())
}
