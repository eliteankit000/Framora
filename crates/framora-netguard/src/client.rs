//! Fail-closed client for `framora-netguard` (used by `framora-sandbox`).
//!
//! Anti-spoofing: verifies the named pipe server runs as `LOCAL SYSTEM` (`S-1-5-18`)
//! or holds an enabled `BUILTIN\Administrators` (`S-1-5-32-544`) group SID before trusting any reply.
//! STATUS: COMPILE-UNVERIFIED (pending VS Build Tools + Win11 SDK + Rust 1.92.0).

use crate::protocol::{NetGuardError, NetGuardResponse};
#[cfg(windows)]
use crate::protocol::{NetGuardRequest, DEFAULT_TTL_SECS, NETGUARD_PROTOCOL_VERSION};
use std::path::Path;

/// RAII handle representing an active kernel WFP egress block lease for a Chromium worker job.
/// Dropping releases the lease cleanly (and the helper also reaps dead PIDs / expired TTLs).
#[derive(Debug)]
pub struct ActiveBlockLease {
    pub job_id: String,
    pub lease_token: String,
    pub filter_count: usize,
    released: bool,
}

impl ActiveBlockLease {
    pub fn release(mut self) -> Result<(), NetGuardError> {
        self.release_inner()
    }

    fn release_inner(&mut self) -> Result<(), NetGuardError> {
        if self.released {
            return Ok(());
        }
        self.released = true;
        NetGuardClient::release_block(&self.job_id, &self.lease_token)
    }
}

impl Drop for ActiveBlockLease {
    fn drop(&mut self) {
        let _ = self.release_inner();
    }
}

pub struct NetGuardClient;

#[cfg(not(windows))]
impl NetGuardClient {
    pub fn status() -> Result<NetGuardResponse, NetGuardError> {
        Err(NetGuardError::PlatformUnsupported)
    }

    pub fn register_block(
        _job_id: &str,
        _exe_paths: &[&Path],
        _ttl_secs: u64,
    ) -> Result<ActiveBlockLease, NetGuardError> {
        Err(NetGuardError::PlatformUnsupported)
    }

    pub fn release_block(_job_id: &str, _lease_token: &str) -> Result<(), NetGuardError> {
        Err(NetGuardError::PlatformUnsupported)
    }

    pub fn send_raw_for_test(_raw_json: &str) -> Result<String, NetGuardError> {
        Err(NetGuardError::PlatformUnsupported)
    }
}

#[cfg(windows)]
mod win {
    use super::ActiveBlockLease;
    use crate::protocol::{
        NetGuardError, NetGuardRequest, NetGuardResponse, MAX_FRAME_BYTES,
        NETGUARD_PROTOCOL_VERSION, PIPE_NAME,
    };
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use windows_sys::Win32::Foundation::{
        CloseHandle, LocalFree, GENERIC_READ, GENERIC_WRITE, HANDLE, HLOCAL, INVALID_HANDLE_VALUE,
    };
    use windows_sys::Win32::Security::Authorization::ConvertSidToStringSidW;
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenGroups, TokenUser, PSID, TOKEN_GROUPS, TOKEN_QUERY, TOKEN_USER,
    };
    const SE_GROUP_ENABLED: u32 = 0x0000_0004;
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, ReadFile, WriteFile, FILE_SHARE_NONE, OPEN_EXISTING,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    #[link(name = "kernel32")]
    extern "system" {
        fn GetNamedPipeServerProcessId(pipe: HANDLE, server_process_id: *mut u32) -> i32;
    }

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(Some(0)).collect()
    }

    unsafe fn sid_to_string(sid: PSID) -> Option<String> {
        let mut raw: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(sid, &mut raw) == 0 || raw.is_null() {
            return None;
        }
        let mut len = 0usize;
        while *raw.add(len) != 0 {
            len += 1;
        }
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(raw, len));
        LocalFree(raw as HLOCAL);
        Some(s)
    }

    fn verify_pipe_server_privileged(pipe: HANDLE) -> Result<(), NetGuardError> {
        let mut server_pid: u32 = 0;
        if unsafe { GetNamedPipeServerProcessId(pipe, &mut server_pid) } == 0 || server_pid == 0 {
            return Err(NetGuardError::UntrustedServer(
                "Could not determine named pipe server PID".to_string(),
            ));
        }
        let proc_h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, server_pid) };
        if proc_h.is_null() {
            // Access denied opening a SYSTEM/elevated process from a normal non-admin client is expected
            // only if the server runs at higher privilege; verify fail-closed by treating inability to inspect
            // as untrusted unless server grants QUERY_LIMITED. To keep anti-spoofing strict, fail closed!
            return Err(NetGuardError::UntrustedServer(format!(
                "Cannot verify NetGuard server PID {server_pid} token: {}",
                std::io::Error::last_os_error()
            )));
        }
        let mut tok: HANDLE = std::ptr::null_mut();
        let tok_ok = unsafe { OpenProcessToken(proc_h, TOKEN_QUERY, &mut tok) };
        unsafe { CloseHandle(proc_h) };
        if tok_ok == 0 || tok.is_null() {
            return Err(NetGuardError::UntrustedServer(
                "OpenProcessToken on NetGuard server failed".to_string(),
            ));
        }

        // 1. Check TokenUser == S-1-5-18 (LOCAL SYSTEM)
        let mut user_len: u32 = 0;
        unsafe {
            GetTokenInformation(tok, TokenUser, std::ptr::null_mut(), 0, &mut user_len);
        }
        if user_len > 0 {
            let mut ubuf = vec![0u8; user_len as usize];
            if unsafe {
                GetTokenInformation(
                    tok,
                    TokenUser,
                    ubuf.as_mut_ptr() as *mut c_void,
                    user_len,
                    &mut user_len,
                )
            } != 0
            {
                let tu = unsafe { &*(ubuf.as_ptr() as *const TOKEN_USER) };
                if unsafe { sid_to_string(tu.User.Sid) }.as_deref() == Some("S-1-5-18") {
                    unsafe { CloseHandle(tok) };
                    return Ok(());
                }
            }
        }

        // 2. Check enabled BUILTIN\Administrators (S-1-5-32-544) group SID
        let mut grp_len: u32 = 0;
        unsafe {
            GetTokenInformation(tok, TokenGroups, std::ptr::null_mut(), 0, &mut grp_len);
        }
        if grp_len > 0 {
            let mut gbuf = vec![0u8; grp_len as usize];
            if unsafe {
                GetTokenInformation(
                    tok,
                    TokenGroups,
                    gbuf.as_mut_ptr() as *mut c_void,
                    grp_len,
                    &mut grp_len,
                )
            } != 0
            {
                let tg = unsafe { &*(gbuf.as_ptr() as *const TOKEN_GROUPS) };
                let groups = unsafe {
                    std::slice::from_raw_parts(tg.Groups.as_ptr(), tg.GroupCount as usize)
                };
                for g in groups {
                    if (g.Attributes & SE_GROUP_ENABLED) != 0
                        && unsafe { sid_to_string(g.Sid) }.as_deref() == Some("S-1-5-32-544")
                    {
                        unsafe { CloseHandle(tok) };
                        return Ok(());
                    }
                }
            }
        }

        unsafe { CloseHandle(tok) };
        Err(NetGuardError::UntrustedServer(
            "NetGuard pipe server is neither LOCAL SYSTEM nor enabled Administrator (possible pipe squatting)"
                .to_string(),
        ))
    }

    pub fn exchange_raw(raw_json: &str) -> Result<String, NetGuardError> {
        let pipe_w = to_wide(PIPE_NAME);
        let pipe = unsafe {
            CreateFileW(
                pipe_w.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_NONE,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                std::ptr::null_mut(),
            )
        };
        if pipe == INVALID_HANDLE_VALUE {
            return Err(NetGuardError::PipeUnavailable(format!(
                "Cannot open {PIPE_NAME}: {}",
                std::io::Error::last_os_error()
            )));
        }

        if let Err(e) = verify_pipe_server_privileged(pipe) {
            unsafe { CloseHandle(pipe) };
            return Err(e);
        }

        let payload = raw_json.as_bytes();
        let mut written: u32 = 0;
        let wr_ok = unsafe {
            WriteFile(
                pipe,
                payload.as_ptr(),
                payload.len().min(u32::MAX as usize) as u32,
                &mut written,
                std::ptr::null_mut(),
            )
        };
        if wr_ok == 0 {
            let err = std::io::Error::last_os_error();
            unsafe { CloseHandle(pipe) };
            return Err(NetGuardError::PipeUnavailable(format!(
                "Pipe write failed: {err}"
            )));
        }

        let mut buf = vec![0u8; MAX_FRAME_BYTES + 2];
        let mut bytes_read: u32 = 0;
        let rd_ok = unsafe {
            ReadFile(
                pipe,
                buf.as_mut_ptr(),
                buf.len() as u32,
                &mut bytes_read,
                std::ptr::null_mut(),
            )
        };
        unsafe { CloseHandle(pipe) };
        if rd_ok == 0 {
            return Err(NetGuardError::PipeUnavailable(format!(
                "Pipe read failed: {}",
                std::io::Error::last_os_error()
            )));
        }
        Ok(String::from_utf8_lossy(&buf[..bytes_read as usize])
            .trim()
            .to_string())
    }

    pub fn exchange(req: &NetGuardRequest) -> Result<NetGuardResponse, NetGuardError> {
        let raw = serde_json::to_string(req)
            .map_err(|e| NetGuardError::ProtocolViolation(e.to_string()))?;
        let reply = exchange_raw(&raw)?;
        serde_json::from_str::<NetGuardResponse>(&reply)
            .map_err(|e| NetGuardError::ProtocolViolation(format!("Bad reply: {e} ({reply})")))
    }

    pub fn register_block(
        job_id: &str,
        exe_paths: &[&Path],
        ttl_secs: u64,
    ) -> Result<ActiveBlockLease, NetGuardError> {
        let paths = exe_paths
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect();
        match exchange(&NetGuardRequest::RegisterJobBlock {
            protocol_version: NETGUARD_PROTOCOL_VERSION,
            job_id: job_id.to_string(),
            exe_paths: paths,
            ttl_secs,
        })? {
            NetGuardResponse::Registered {
                protocol_version: NETGUARD_PROTOCOL_VERSION,
                job_id,
                lease_token,
                filter_count,
                ..
            } if filter_count >= exe_paths.len() * 4 => Ok(ActiveBlockLease {
                job_id,
                lease_token,
                filter_count,
                released: false,
            }),
            NetGuardResponse::Error { code, message, .. } => {
                Err(NetGuardError::WfpError(format!("{code}: {message}")))
            }
            other => Err(NetGuardError::ProtocolViolation(format!(
                "Unexpected NetGuard response: {other:?}"
            ))),
        }
    }
}

#[cfg(windows)]
impl NetGuardClient {
    pub fn status() -> Result<NetGuardResponse, NetGuardError> {
        win::exchange(&NetGuardRequest::Status {
            protocol_version: NETGUARD_PROTOCOL_VERSION,
        })
    }

    pub fn register_block(
        job_id: &str,
        exe_paths: &[&Path],
        ttl_secs: u64,
    ) -> Result<ActiveBlockLease, NetGuardError> {
        let ttl = if ttl_secs == 0 {
            DEFAULT_TTL_SECS
        } else {
            ttl_secs
        };
        win::register_block(job_id, exe_paths, ttl)
    }

    pub fn release_block(job_id: &str, lease_token: &str) -> Result<(), NetGuardError> {
        match win::exchange(&NetGuardRequest::ReleaseJobBlock {
            protocol_version: NETGUARD_PROTOCOL_VERSION,
            job_id: job_id.to_string(),
            lease_token: lease_token.to_string(),
        })? {
            NetGuardResponse::Released { .. } => Ok(()),
            NetGuardResponse::Error { code, message, .. } => {
                Err(NetGuardError::WfpError(format!("{code}: {message}")))
            }
            other => Err(NetGuardError::ProtocolViolation(format!(
                "Unexpected release response: {other:?}"
            ))),
        }
    }

    pub fn send_raw_for_test(raw_json: &str) -> Result<String, NetGuardError> {
        win::exchange_raw(raw_json)
    }
}
