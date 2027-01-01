//! Windows native process-tree, AppContainer/LPAC, handle-list, and NTFS DACL sandbox.
//!
//! Security guarantees (all fail-closed, zero unsandboxed fallback):
//! 1. Dedicated per-job AppContainer SID (`CreateAppContainerProfile`) with zero capabilities by default,
//!    plus optional LPAC (`PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY = OPT_OUT`).
//! 2. Explicit handle allowlist (`PROC_THREAD_ATTRIBUTE_HANDLE_LIST`) limited strictly to child stdio pipes.
//! 3. Pre-execution Job Object attachment (`PROC_THREAD_ATTRIBUTE_JOB_LIST` + `CREATE_SUSPENDED` + `IsProcessInJob` check):
//!    - `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`
//!    - `JOB_OBJECT_LIMIT_ACTIVE_PROCESS`
//!    - `JOB_OBJECT_LIMIT_JOB_MEMORY` & `JOB_OBJECT_LIMIT_PROCESS_MEMORY`
//!    - `JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION`
//!    - `JobObjectCpuRateControlInformation` (`HARD_CAP`)
//!    - `JobObjectBasicUIRestrictions` (desktop, clipboard, hooks/handles, display/system params)
//!    - ZERO `BREAKAWAY_OK` / `SILENT_BREAKAWAY_OK`
//! 4. NTFS persistent-ACL verification (`GetVolumeInformationW`), path safety & reparse/hardlink guards,
//!    per-SID DACL merge (`GetNamedSecurityInfoW` + `SetEntriesInAclW` + `SetNamedSecurityInfoW`),
//!    atomic ACL rollback journal before grant, and automatic crash/drop cleanup.

use crate::acl_journal::{
    load_all_journals, remove_journal, write_journal_atomic, AclJournalRecord,
};
use crate::error::SandboxError;
use crate::path_safety::{canonicalize_verified_sandbox_path, ensure_not_protected_grant_target};
use crate::policy::{build_clean_env, SandboxPolicy, SandboxTier};
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fs::File;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle};
use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use uuid::Uuid;

use windows_sys::Win32::Foundation::{
    CloseHandle, GetLastError, LocalFree, SetHandleInformation, BOOL, ERROR_ALREADY_EXISTS,
    ERROR_SUCCESS, HANDLE, HANDLE_FLAG_INHERIT, HLOCAL, INVALID_HANDLE_VALUE, STILL_ACTIVE,
    WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
    ConvertStringSidToSidW, GetNamedSecurityInfoW, SetEntriesInAclW, SetNamedSecurityInfoW,
    EXPLICIT_ACCESS_W, GRANT_ACCESS, REVOKE_ACCESS, SE_FILE_OBJECT, TRUSTEE_IS_SID,
    TRUSTEE_IS_UNKNOWN, TRUSTEE_W,
};
use windows_sys::Win32::Security::Isolation::{
    CreateAppContainerProfile, DeleteAppContainerProfile, DeriveAppContainerSidFromAppContainerName,
};
use windows_sys::Win32::Security::{
    AclSizeInformation, CreateRestrictedToken, EqualSid, FreeSid, GetAce, GetAclInformation,
    GetSecurityDescriptorDacl, GetSecurityDescriptorSacl, GetTokenInformation, IsValidSid,
    SetTokenInformation, TokenDefaultDacl, TokenElevation, TokenGroups, TokenIntegrityLevel,
    TokenUser, ACCESS_ALLOWED_ACE, ACL, ACL_SIZE_INFORMATION, DACL_SECURITY_INFORMATION,
    DISABLE_MAX_PRIVILEGE, LABEL_SECURITY_INFORMATION, NO_INHERITANCE, PSECURITY_DESCRIPTOR, PSID,
    SECURITY_ATTRIBUTES, SECURITY_CAPABILITIES, SID_AND_ATTRIBUTES,
    SUB_CONTAINERS_AND_OBJECTS_INHERIT, TOKEN_ADJUST_DEFAULT, TOKEN_ASSIGN_PRIMARY,
    TOKEN_DEFAULT_DACL, TOKEN_DUPLICATE, TOKEN_ELEVATION, TOKEN_GROUPS, TOKEN_MANDATORY_LABEL,
    TOKEN_QUERY, TOKEN_USER, UNPROTECTED_DACL_SECURITY_INFORMATION,
};
use windows_sys::Win32::Storage::FileSystem::{
    DELETE, FILE_DELETE_CHILD, FILE_GENERIC_EXECUTE, FILE_GENERIC_READ, FILE_GENERIC_WRITE,
    FILE_TRAVERSE, SYNCHRONIZE,
};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob,
    JobObjectBasicAccountingInformation, JobObjectBasicProcessIdList, JobObjectBasicUIRestrictions,
    JobObjectCpuRateControlInformation, JobObjectExtendedLimitInformation,
    QueryInformationJobObject, SetInformationJobObject, TerminateJobObject,
    JOBOBJECT_BASIC_ACCOUNTING_INFORMATION, JOBOBJECT_BASIC_PROCESS_ID_LIST,
    JOBOBJECT_BASIC_UI_RESTRICTIONS, JOBOBJECT_CPU_RATE_CONTROL_INFORMATION,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_CPU_RATE_CONTROL_ENABLE,
    JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP, JOB_OBJECT_LIMIT_ACTIVE_PROCESS,
    JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION, JOB_OBJECT_LIMIT_JOB_MEMORY,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOB_OBJECT_LIMIT_PROCESS_MEMORY,
    JOB_OBJECT_UILIMIT_DESKTOP, JOB_OBJECT_UILIMIT_DISPLAYSETTINGS, JOB_OBJECT_UILIMIT_EXITWINDOWS,
    JOB_OBJECT_UILIMIT_GLOBALATOMS, JOB_OBJECT_UILIMIT_HANDLES, JOB_OBJECT_UILIMIT_READCLIPBOARD,
    JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS, JOB_OBJECT_UILIMIT_WRITECLIPBOARD,
};
use windows_sys::Win32::System::Pipes::CreatePipe;
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
};
use windows_sys::Win32::System::Threading::{
    CreateProcessAsUserW, CreateProcessW, DeleteProcThreadAttributeList, GetCurrentProcess,
    GetCurrentProcessId, GetExitCodeProcess, GetProcessHandleCount, GetStartupInfoW,
    InitializeProcThreadAttributeList, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
    ResumeThread, TerminateProcess, UpdateProcThreadAttribute, WaitForSingleObject,
    CREATE_SUSPENDED, CREATE_UNICODE_ENVIRONMENT, EXTENDED_STARTUPINFO_PRESENT,
    LPPROC_THREAD_ATTRIBUTE_LIST, PROCESS_INFORMATION, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SYNCHRONIZE, PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY,
    PROC_THREAD_ATTRIBUTE_HANDLE_LIST, PROC_THREAD_ATTRIBUTE_JOB_LIST,
    PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES, STARTF_USESTDHANDLES, STARTUPINFOEXW,
    STARTUPINFOW,
};
use windows_sys::Win32::System::WindowsProgramming::PROCESS_CREATION_ALL_APPLICATION_PACKAGES_OPT_OUT;

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
pub const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

static ACL_MUTEX: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessLevel {
    ReadOnly,
    ReadExecute,
    ReadWriteDelete,
}

fn to_wide_null(s: &OsStr) -> Vec<u16> {
    s.encode_wide().chain(Some(0)).collect()
}

fn str_to_wide_null(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

fn hresult_from_win32(err: u32) -> i32 {
    if err == 0 {
        0
    } else {
        ((err & 0x0000_FFFF) | 0x8007_0000) as i32
    }
}

/// Quotes an argument according to Win32 `CommandLineToArgvW` rules.
fn quote_win32_arg(arg: &str) -> String {
    if !arg.is_empty()
        && !arg
            .chars()
            .any(|c| matches!(c, ' ' | '\t' | '\n' | '\r' | '"'))
    {
        return arg.to_string();
    }
    let mut out = String::from('"');
    let mut backslashes = 0usize;
    for ch in arg.chars() {
        match ch {
            '\\' => {
                backslashes += 1;
            }
            '"' => {
                out.extend(std::iter::repeat_n('\\', backslashes * 2 + 1));
                out.push('"');
                backslashes = 0;
            }
            _ => {
                if backslashes > 0 {
                    out.extend(std::iter::repeat_n('\\', backslashes));
                    backslashes = 0;
                }
                out.push(ch);
            }
        }
    }
    if backslashes > 0 {
        out.extend(std::iter::repeat_n('\\', backslashes * 2));
    }
    out.push('"');
    out
}

fn build_unicode_env_block(env: &BTreeMap<String, String>) -> Vec<u16> {
    let mut pairs: Vec<(&String, &String)> = env.iter().collect();
    pairs.sort_by(|a, b| a.0.to_ascii_uppercase().cmp(&b.0.to_ascii_uppercase()));
    let mut block = Vec::new();
    for (k, v) in pairs {
        let entry = format!("{k}={v}");
        block.extend(OsStr::new(&entry).encode_wide());
        block.push(0);
    }
    if block.is_empty() {
        block.push(0);
    }
    block.push(0);
    block
}

fn sid_to_string(sid: PSID) -> Result<String, SandboxError> {
    let mut wide_ptr: *mut u16 = std::ptr::null_mut();
    let ok = unsafe { ConvertSidToStringSidW(sid, &mut wide_ptr) };
    if ok == 0 || wide_ptr.is_null() {
        return Err(SandboxError::AppContainerSetup(format!(
            "ConvertSidToStringSidW failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let mut len = 0usize;
    unsafe {
        while *wide_ptr.add(len) != 0 {
            len += 1;
        }
    }
    let s = String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(wide_ptr, len) });
    unsafe { LocalFree(wide_ptr as HLOCAL) };
    Ok(s)
}

unsafe fn apply_appcontainer_ace(
    path: &Path,
    sid: PSID,
    level: AccessLevel,
) -> Result<(), SandboxError> {
    let _guard = ACL_MUTEX
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let is_dir = std::fs::symlink_metadata(path)
        .map_err(|e| SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("metadata failed: {e}"),
        })?
        .is_dir();

    let access_mask = match (level, is_dir) {
        (AccessLevel::ReadOnly, true) => FILE_GENERIC_READ | FILE_TRAVERSE | SYNCHRONIZE,
        (AccessLevel::ReadOnly, false) => FILE_GENERIC_READ | SYNCHRONIZE,
        (AccessLevel::ReadExecute, true) => {
            FILE_GENERIC_READ | FILE_GENERIC_EXECUTE | FILE_TRAVERSE | SYNCHRONIZE
        }
        (AccessLevel::ReadExecute, false) => FILE_GENERIC_READ | FILE_GENERIC_EXECUTE | SYNCHRONIZE,
        (AccessLevel::ReadWriteDelete, true) => {
            FILE_GENERIC_READ
                | FILE_GENERIC_WRITE
                | FILE_GENERIC_EXECUTE
                | FILE_TRAVERSE
                | FILE_DELETE_CHILD
                | DELETE
                | SYNCHRONIZE
        }
        (AccessLevel::ReadWriteDelete, false) => {
            FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE | DELETE | SYNCHRONIZE
        }
    };

    let wide_path = to_wide_null(path.as_os_str());
    let mut old_dacl: *mut ACL = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();

    let res = GetNamedSecurityInfoW(
        wide_path.as_ptr(),
        SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION,
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        &mut old_dacl,
        std::ptr::null_mut(),
        &mut sd,
    );
    if res != ERROR_SUCCESS {
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("GetNamedSecurityInfoW failed with Win32 error {res}"),
        });
    }

    let ea = EXPLICIT_ACCESS_W {
        grfAccessPermissions: access_mask,
        grfAccessMode: GRANT_ACCESS,
        grfInheritance: if is_dir {
            SUB_CONTAINERS_AND_OBJECTS_INHERIT
        } else {
            NO_INHERITANCE
        },
        Trustee: TRUSTEE_W {
            pMultipleTrustee: std::ptr::null_mut(),
            MultipleTrusteeOperation: 0,
            TrusteeForm: TRUSTEE_IS_SID,
            TrusteeType: TRUSTEE_IS_UNKNOWN,
            ptstrName: sid as *mut u16,
        },
    };

    let mut new_dacl: *mut ACL = std::ptr::null_mut();
    let acl_res = SetEntriesInAclW(1, &ea, old_dacl, &mut new_dacl);
    if acl_res != ERROR_SUCCESS {
        if !sd.is_null() {
            LocalFree(sd as HLOCAL);
        }
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("SetEntriesInAclW(GRANT) failed with Win32 error {acl_res}"),
        });
    }

    let mut mut_path = wide_path;
    let set_res = SetNamedSecurityInfoW(
        mut_path.as_mut_ptr(),
        SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION,
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        new_dacl,
        std::ptr::null_mut(),
    );

    if !new_dacl.is_null() {
        LocalFree(new_dacl as HLOCAL);
    }
    if !sd.is_null() {
        LocalFree(sd as HLOCAL);
    }
    if set_res != ERROR_SUCCESS {
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("SetNamedSecurityInfoW(GRANT) failed with Win32 error {set_res}"),
        });
    }
    Ok(())
}

unsafe fn revoke_appcontainer_ace(path: &Path, sid: PSID) -> Result<(), SandboxError> {
    if !path.exists() {
        return Ok(());
    }
    let _guard = ACL_MUTEX
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let wide_path = to_wide_null(path.as_os_str());
    let mut old_dacl: *mut ACL = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();

    let res = GetNamedSecurityInfoW(
        wide_path.as_ptr(),
        SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION,
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        &mut old_dacl,
        std::ptr::null_mut(),
        &mut sd,
    );
    if res != ERROR_SUCCESS {
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("GetNamedSecurityInfoW(REVOKE) failed with Win32 error {res}"),
        });
    }

    let ea = EXPLICIT_ACCESS_W {
        grfAccessPermissions: 0,
        grfAccessMode: REVOKE_ACCESS,
        grfInheritance: SUB_CONTAINERS_AND_OBJECTS_INHERIT,
        Trustee: TRUSTEE_W {
            pMultipleTrustee: std::ptr::null_mut(),
            MultipleTrusteeOperation: 0,
            TrusteeForm: TRUSTEE_IS_SID,
            TrusteeType: TRUSTEE_IS_UNKNOWN,
            ptstrName: sid as *mut u16,
        },
    };

    let mut new_dacl: *mut ACL = std::ptr::null_mut();
    let acl_res = SetEntriesInAclW(1, &ea, old_dacl, &mut new_dacl);
    if acl_res != ERROR_SUCCESS {
        if !sd.is_null() {
            LocalFree(sd as HLOCAL);
        }
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("SetEntriesInAclW(REVOKE) failed with Win32 error {acl_res}"),
        });
    }

    let mut mut_path = wide_path;
    let set_res = SetNamedSecurityInfoW(
        mut_path.as_mut_ptr(),
        SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION,
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        new_dacl,
        std::ptr::null_mut(),
    );
    if !new_dacl.is_null() {
        LocalFree(new_dacl as HLOCAL);
    }
    if !sd.is_null() {
        LocalFree(sd as HLOCAL);
    }
    if set_res != ERROR_SUCCESS {
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("SetNamedSecurityInfoW(REVOKE) failed with Win32 error {set_res}"),
        });
    }
    Ok(())
}

/// Checks whether `path`'s current DACL contains any ACE matching `sid_str`.
pub fn dacl_contains_sid_str(path: &Path, sid_str: &str) -> Result<bool, SandboxError> {
    if !path.exists() {
        return Ok(false);
    }
    let wide_sid = str_to_wide_null(sid_str);
    let mut sid: PSID = std::ptr::null_mut();
    let ok = unsafe { ConvertStringSidToSidW(wide_sid.as_ptr(), &mut sid) };
    if ok == 0 || sid.is_null() {
        return Err(SandboxError::AppContainerSetup(format!(
            "ConvertStringSidToSidW failed for {sid_str}"
        )));
    }
    let res = unsafe { dacl_contains_sid(path, sid) };
    unsafe { LocalFree(sid as HLOCAL) };
    res
}

struct OwnedLocalSid(PSID);

impl OwnedLocalSid {
    fn from_str(sid_str: &str) -> Result<Self, SandboxError> {
        let wide_sid = str_to_wide_null(sid_str);
        let mut sid: PSID = std::ptr::null_mut();
        let ok = unsafe { ConvertStringSidToSidW(wide_sid.as_ptr(), &mut sid) };
        if ok == 0 || sid.is_null() || unsafe { IsValidSid(sid) } == 0 {
            if !sid.is_null() {
                unsafe { LocalFree(sid as HLOCAL) };
            }
            return Err(SandboxError::SpawnFailed(format!(
                "ConvertStringSidToSidW failed for {sid_str}: {}",
                std::io::Error::last_os_error()
            )));
        }
        Ok(Self(sid))
    }

    fn as_raw(&self) -> PSID {
        self.0
    }

    fn into_raw(mut self) -> PSID {
        let raw = self.0;
        self.0 = std::ptr::null_mut();
        raw
    }
}

fn extract_logon_sid(token: HANDLE) -> Result<OwnedLocalSid, SandboxError> {
    const SE_GROUP_LOGON_ID: u32 = 0xC000_0000;
    let mut needed: u32 = 0;
    unsafe {
        let _ = GetTokenInformation(token, TokenGroups, std::ptr::null_mut(), 0, &mut needed);
    }
    if needed == 0 {
        return Err(SandboxError::SpawnFailed(format!(
            "GetTokenInformation(TokenGroups) size query failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let mut buf = vec![0u8; needed as usize];
    if unsafe {
        GetTokenInformation(
            token,
            TokenGroups,
            buf.as_mut_ptr() as *mut _,
            needed,
            &mut needed,
        )
    } == 0
    {
        return Err(SandboxError::SpawnFailed(format!(
            "GetTokenInformation(TokenGroups) failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let tg = unsafe { &*(buf.as_ptr() as *const TOKEN_GROUPS) };
    let groups = unsafe { std::slice::from_raw_parts(tg.Groups.as_ptr(), tg.GroupCount as usize) };
    for grp in groups {
        if (grp.Attributes & SE_GROUP_LOGON_ID) == SE_GROUP_LOGON_ID && !grp.Sid.is_null() {
            let s = sid_to_string(grp.Sid)?;
            return OwnedLocalSid::from_str(&s);
        }
    }
    Err(SandboxError::SpawnFailed(
        "Current token has no SE_GROUP_LOGON_ID Logon SID".to_string(),
    ))
}

fn extract_user_sid(token: HANDLE) -> Result<String, SandboxError> {
    let mut needed: u32 = 0;
    unsafe {
        let _ = GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut needed);
    }
    if needed == 0 {
        return Err(SandboxError::SpawnFailed(format!(
            "GetTokenInformation(TokenUser) size query failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let mut buf = vec![0u8; needed as usize];
    if unsafe {
        GetTokenInformation(
            token,
            TokenUser,
            buf.as_mut_ptr() as *mut _,
            needed,
            &mut needed,
        )
    } == 0
    {
        return Err(SandboxError::SpawnFailed(format!(
            "GetTokenInformation(TokenUser) failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let tu = unsafe { &*(buf.as_ptr() as *const TOKEN_USER) };
    sid_to_string(tu.User.Sid)
}

fn apply_restricted_default_dacl(
    token: HANDLE,
    user_sid_str: &str,
    job_sid_str: &str,
) -> Result<(), SandboxError> {
    let sddl = format!("D:(A;;GA;;;SY)(A;;GA;;;{user_sid_str})(A;;GA;;;{job_sid_str})");
    let wide_sddl = str_to_wide_null(&sddl);
    let mut sd_raw: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            wide_sddl.as_ptr(),
            1,
            &mut sd_raw,
            std::ptr::null_mut(),
        )
    } == 0
        || sd_raw.is_null()
    {
        return Err(SandboxError::SpawnFailed(format!(
            "ConvertStringSecurityDescriptorToSecurityDescriptorW(DefaultDacl) failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    let mut present: BOOL = 0;
    let mut dacl: *mut ACL = std::ptr::null_mut();
    let mut defaulted: BOOL = 0;
    let ok = unsafe {
        GetSecurityDescriptorDacl(sd_raw, &mut present, &mut dacl, &mut defaulted) != 0
            && present != 0
            && !dacl.is_null()
    };
    if !ok {
        unsafe { LocalFree(sd_raw as HLOCAL) };
        return Err(SandboxError::SpawnFailed(
            "GetSecurityDescriptorDacl(DefaultDacl) failed".to_string(),
        ));
    }
    let td = TOKEN_DEFAULT_DACL { DefaultDacl: dacl };
    let set_ok = unsafe {
        SetTokenInformation(
            token,
            TokenDefaultDacl,
            &td as *const _ as *const _,
            std::mem::size_of::<TOKEN_DEFAULT_DACL>() as u32,
        )
    };
    unsafe { LocalFree(sd_raw as HLOCAL) };
    if set_ok == 0 {
        return Err(SandboxError::SpawnFailed(format!(
            "SetTokenInformation(TokenDefaultDacl) failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    Ok(())
}

impl Drop for OwnedLocalSid {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                LocalFree(self.0 as HLOCAL);
            }
            self.0 = std::ptr::null_mut();
        }
    }
}

unsafe fn set_path_mandatory_label(
    path: &Path,
    sddl_label: Option<&str>,
) -> Result<(), SandboxError> {
    let _guard = ACL_MUTEX
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut wide_path = to_wide_null(path.as_os_str());
    let (sd, sacl): (PSECURITY_DESCRIPTOR, *mut ACL) = if let Some(sddl) = sddl_label {
        let wide_sddl = str_to_wide_null(sddl);
        let mut sd_raw: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            wide_sddl.as_ptr(),
            1,
            &mut sd_raw,
            std::ptr::null_mut(),
        ) == 0
            || sd_raw.is_null()
        {
            return Err(SandboxError::DaclMutation {
                path: path.to_path_buf(),
                detail: format!(
                    "ConvertStringSecurityDescriptorToSecurityDescriptorW({sddl}) failed: {}",
                    std::io::Error::last_os_error()
                ),
            });
        }
        let mut sacl_present: BOOL = 0;
        let mut sacl_ptr: *mut ACL = std::ptr::null_mut();
        let mut sacl_defaulted: BOOL = 0;
        if GetSecurityDescriptorSacl(
            sd_raw,
            &mut sacl_present,
            &mut sacl_ptr,
            &mut sacl_defaulted,
        ) == 0
        {
            LocalFree(sd_raw as HLOCAL);
            return Err(SandboxError::DaclMutation {
                path: path.to_path_buf(),
                detail: format!(
                    "GetSecurityDescriptorSacl failed: {}",
                    std::io::Error::last_os_error()
                ),
            });
        }
        (sd_raw, sacl_ptr)
    } else {
        (std::ptr::null_mut(), std::ptr::null_mut())
    };

    let set_res = SetNamedSecurityInfoW(
        wide_path.as_mut_ptr(),
        SE_FILE_OBJECT,
        LABEL_SECURITY_INFORMATION,
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        sacl,
    );
    if !sd.is_null() {
        LocalFree(sd as HLOCAL);
    }
    if set_res != ERROR_SUCCESS {
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("SetNamedSecurityInfoW(LABEL_SECURITY_INFORMATION) failed with Win32 error {set_res}"),
        });
    }
    Ok(())
}

struct SidAclGuard {
    sid: PSID,
    applied: Vec<PathBuf>,
    low_integrity_paths: Vec<PathBuf>,
    journal_path: PathBuf,
    armed: bool,
}

impl SidAclGuard {
    fn disarm(mut self) -> (Vec<PathBuf>, Vec<PathBuf>) {
        self.armed = false;
        let applied = std::mem::take(&mut self.applied);
        let integrity = std::mem::take(&mut self.low_integrity_paths);
        (applied, integrity)
    }
}

impl Drop for SidAclGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        for p in &self.low_integrity_paths {
            let _ = unsafe { set_path_mandatory_label(p, None) };
        }
        if !self.sid.is_null() {
            for p in &self.applied {
                let _ = unsafe { revoke_appcontainer_ace(p, self.sid) };
            }
        }
        if !self.journal_path.as_os_str().is_empty() {
            remove_journal(&self.journal_path);
        }
    }
}

unsafe fn dacl_check_sid(
    path: &Path,
    target_sid: PSID,
    require_rx: bool,
) -> Result<bool, SandboxError> {
    let wide_path = to_wide_null(path.as_os_str());
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    let mut dacl: *mut ACL = std::ptr::null_mut();

    let res = GetNamedSecurityInfoW(
        wide_path.as_ptr(),
        SE_FILE_OBJECT,
        DACL_SECURITY_INFORMATION,
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        &mut dacl,
        std::ptr::null_mut(),
        &mut sd,
    );
    if res != ERROR_SUCCESS {
        return Err(SandboxError::DaclMutation {
            path: path.to_path_buf(),
            detail: format!("GetNamedSecurityInfoW inspect failed: {res}"),
        });
    }

    let mut present: BOOL = 0;
    let mut defaulted: BOOL = 0;
    let mut sd_dacl: *mut ACL = std::ptr::null_mut();
    let mut found = false;

    const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;
    const ACCESS_DENIED_ACE_TYPE: u8 = 1;
    const INHERIT_ONLY_ACE_FLAG: u8 = 0x08;
    const GENERIC_ALL_MASK: u32 = 0x1000_0000;
    const GENERIC_READ_EXEC_MASK: u32 = 0xA000_0000;
    let specific_rx = FILE_GENERIC_READ | FILE_GENERIC_EXECUTE;

    if GetSecurityDescriptorDacl(sd, &mut present, &mut sd_dacl, &mut defaulted) != 0
        && present != 0
        && !sd_dacl.is_null()
    {
        let mut info: ACL_SIZE_INFORMATION = std::mem::zeroed();
        if GetAclInformation(
            sd_dacl,
            &mut info as *mut _ as *mut _,
            std::mem::size_of::<ACL_SIZE_INFORMATION>() as u32,
            AclSizeInformation,
        ) != 0
        {
            for i in 0..info.AceCount {
                let mut ace_ptr: *mut core::ffi::c_void = std::ptr::null_mut();
                if GetAce(sd_dacl, i, &mut ace_ptr) != 0 && !ace_ptr.is_null() {
                    let ace = &*(ace_ptr as *const ACCESS_ALLOWED_ACE);
                    if (ace.Header.AceFlags & INHERIT_ONLY_ACE_FLAG) != 0 {
                        continue;
                    }
                    let ace_sid = &ace.SidStart as *const u32 as PSID;
                    if EqualSid(ace_sid, target_sid) == 0 {
                        continue;
                    }
                    if ace.Header.AceType == ACCESS_DENIED_ACE_TYPE {
                        found = false;
                        break;
                    }
                    if ace.Header.AceType == ACCESS_ALLOWED_ACE_TYPE {
                        if !require_rx {
                            found = true;
                            break;
                        }
                        let mask = ace.Mask;
                        let has_rx = (mask & specific_rx) == specific_rx
                            || (mask & GENERIC_READ_EXEC_MASK) == GENERIC_READ_EXEC_MASK
                            || (mask & GENERIC_ALL_MASK) != 0;
                        if has_rx {
                            found = true;
                            break;
                        }
                    }
                }
            }
        }
    }

    if !sd.is_null() {
        LocalFree(sd as HLOCAL);
    }
    Ok(found)
}

unsafe fn dacl_contains_sid(path: &Path, target_sid: PSID) -> Result<bool, SandboxError> {
    dacl_check_sid(path, target_sid, false)
}

pub fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let sync_handle = unsafe {
        OpenProcess(
            PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
            0,
            pid,
        )
    };
    if !sync_handle.is_null() {
        let signaled = unsafe { WaitForSingleObject(sync_handle, 0) } == WAIT_OBJECT_0;
        unsafe { CloseHandle(sync_handle) };
        return !signaled;
    }
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return false;
    }
    let mut code: u32 = 0;
    let ok = unsafe { GetExitCodeProcess(handle, &mut code) };
    unsafe { CloseHandle(handle) };
    ok != 0 && code == STILL_ACTIVE as u32
}

fn process_in_os_snapshot(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snap.is_null() || snap == INVALID_HANDLE_VALUE {
        return false;
    }
    let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
    entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
    let mut found = false;
    if unsafe { Process32FirstW(snap, &mut entry) } != 0 {
        loop {
            if entry.th32ProcessID == pid {
                found = true;
                break;
            }
            if unsafe { Process32NextW(snap, &mut entry) } == 0 {
                break;
            }
        }
    }
    unsafe { CloseHandle(snap) };
    found
}

fn normalize_win_path_lower(s: &str) -> String {
    s.trim()
        .strip_prefix(r"\\?\")
        .unwrap_or(s.trim())
        .to_ascii_lowercase()
}

/// Enumerates `(pid, parent_pid)` pairs in the Win32 process table whose executable image
/// matches `exe_path` (by full image path via `QueryFullProcessImageNameW`, or matching exe
/// basename when a dying process no longer exposes its image path).
pub fn list_processes_matching_exe(exe_path: &Path) -> Vec<(u32, u32)> {
    let target_full = normalize_win_path_lower(&exe_path.to_string_lossy());
    let target_name = exe_path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snap.is_null() || snap == INVALID_HANDLE_VALUE {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
    entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
    if unsafe { Process32FirstW(snap, &mut entry) } != 0 {
        loop {
            let pid = entry.th32ProcessID;
            if pid != 0 {
                let end = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let exe_name =
                    String::from_utf16_lossy(&entry.szExeFile[..end]).to_ascii_lowercase();
                if exe_name == target_name {
                    let mut matched = true;
                    let ph = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
                    if !ph.is_null() {
                        let mut buf = vec![0u16; 1024];
                        let mut sz = buf.len() as u32;
                        let qok =
                            unsafe { QueryFullProcessImageNameW(ph, 0, buf.as_mut_ptr(), &mut sz) };
                        unsafe { CloseHandle(ph) };
                        if qok != 0 && sz > 0 {
                            let full = normalize_win_path_lower(&String::from_utf16_lossy(
                                &buf[..sz as usize],
                            ));
                            matched = full == target_full;
                        }
                    }
                    if matched {
                        out.push((pid, entry.th32ParentProcessID));
                    }
                }
            }
            if unsafe { Process32NextW(snap, &mut entry) } == 0 {
                break;
            }
        }
    }
    unsafe { CloseHandle(snap) };
    out
}

/// Waits up to `timeout` until every PID in `pids` has signaled termination (`SYNCHRONIZE`)
/// AND disappeared from the OS process table (`CreateToolhelp32Snapshot`), preventing false
/// "dead" reports during kernel `EPROCESS` rundown. Returns `Err(remaining_pids)` on timeout.
pub fn wait_pids_terminated(pids: &[u32], timeout: Duration) -> Result<(), Vec<u32>> {
    let mut unique: Vec<u32> = pids.iter().copied().filter(|&p| p != 0).collect();
    unique.sort_unstable();
    unique.dedup();
    if unique.is_empty() {
        return Ok(());
    }

    let deadline = Instant::now() + timeout;
    for &pid in &unique {
        let now = Instant::now();
        if now >= deadline {
            break;
        }
        let rem_ms = (deadline - now).as_millis().min(u32::MAX as u128) as u32;
        let h = unsafe {
            OpenProcess(
                PROCESS_SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION,
                0,
                pid,
            )
        };
        if !h.is_null() {
            let _ = unsafe { WaitForSingleObject(h, rem_ms) };
            unsafe { CloseHandle(h) };
        }
    }

    loop {
        let remaining: Vec<u32> = unique
            .iter()
            .copied()
            .filter(|&pid| is_pid_alive(pid) || process_in_os_snapshot(pid))
            .collect();
        if remaining.is_empty() {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(remaining);
        }
        std::thread::sleep(Duration::from_millis(15));
    }
}

/// Cleans up orphaned ACL grants and AppContainer profiles left behind by crashed supervisors.
pub fn reconcile_stale_grants(journal_dir: &Path) -> Result<usize, SandboxError> {
    let records = load_all_journals(journal_dir);
    let mut cleaned = 0usize;
    for (jpath, rec) in records {
        if is_pid_alive(rec.owner_pid) {
            continue;
        }
        let wide_sid = str_to_wide_null(&rec.sid_string);
        let mut sid: PSID = std::ptr::null_mut();
        if unsafe { ConvertStringSidToSidW(wide_sid.as_ptr(), &mut sid) } != 0 && !sid.is_null() {
            for p in &rec.granted_paths {
                let _ = unsafe { revoke_appcontainer_ace(p, sid) };
            }
            unsafe { LocalFree(sid as HLOCAL) };
        }
        let wide_profile = str_to_wide_null(&rec.profile_name);
        if !rec.profile_name.is_empty() {
            unsafe {
                let _ = DeleteAppContainerProfile(wide_profile.as_ptr());
            }
        }
        remove_journal(&jpath);
        cleaned += 1;
    }
    Ok(cleaned)
}

/// Checks whether a given AppContainer profile SID still exists in Windows' user AppContainer mappings.
pub fn appcontainer_profile_exists(profile_name: &str) -> bool {
    let wide_profile = str_to_wide_null(profile_name);
    let mut sid: PSID = std::ptr::null_mut();
    let hr = unsafe { DeriveAppContainerSidFromAppContainerName(wide_profile.as_ptr(), &mut sid) };
    if hr < 0 || sid.is_null() {
        return false;
    }
    let sid_str = sid_to_string(sid);
    unsafe { FreeSid(sid) };
    let Ok(sid_str) = sid_str else {
        return false;
    };
    let subkey = format!(
        r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppContainer\Mappings\{sid_str}"
    );
    let wide_sub = str_to_wide_null(&subkey);
    let mut hkey: HKEY = std::ptr::null_mut();
    let rc = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, wide_sub.as_ptr(), 0, KEY_READ, &mut hkey) };
    if rc == ERROR_SUCCESS {
        unsafe { RegCloseKey(hkey) };
        true
    } else {
        false
    }
}

/// Returns the current Win32 open handle count for this supervisor process (for leak verification).
pub fn current_process_handle_count() -> u32 {
    let mut count: u32 = 0;
    unsafe {
        let _ = GetProcessHandleCount(GetCurrentProcess(), &mut count);
    }
    count
}

/// Kernel Job Object guard enforcing process tree termination, process cap,
/// job/process memory caps, hard CPU cap, and UI isolation.
pub struct WindowsJobGuard {
    handle: HANDLE,
}

unsafe impl Send for WindowsJobGuard {}
unsafe impl Sync for WindowsJobGuard {}

impl WindowsJobGuard {
    pub fn raw_handle(&self) -> HANDLE {
        self.handle
    }

    pub fn create(policy: &SandboxPolicy) -> Result<Self, String> {
        policy.validate()?;
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err(SandboxError::JobObjectSetup(format!(
                "CreateJobObjectW failed: {}",
                std::io::Error::last_os_error()
            ))
            .into());
        }

        let mut ext: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        ext.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
            | JOB_OBJECT_LIMIT_JOB_MEMORY
            | JOB_OBJECT_LIMIT_PROCESS_MEMORY
            | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
        ext.BasicLimitInformation.ActiveProcessLimit = policy.max_processes;
        ext.ProcessMemoryLimit = (policy.max_process_memory_mb as usize) * 1024 * 1024;
        ext.JobMemoryLimit = (policy.max_memory_mb as usize) * 1024 * 1024;

        let ok_ext = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                &ext as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if ok_ext == 0 {
            let err = std::io::Error::last_os_error();
            unsafe { CloseHandle(handle) };
            return Err(SandboxError::JobObjectSetup(format!(
                "SetInformationJobObject(ExtendedLimit) failed: {err}"
            ))
            .into());
        }

        let mut cpu: JOBOBJECT_CPU_RATE_CONTROL_INFORMATION = unsafe { std::mem::zeroed() };
        cpu.ControlFlags =
            JOB_OBJECT_CPU_RATE_CONTROL_ENABLE | JOB_OBJECT_CPU_RATE_CONTROL_HARD_CAP;
        cpu.Anonymous.CpuRate = policy.cpu_rate_percent.clamp(1, 100) * 100;
        let ok_cpu = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectCpuRateControlInformation,
                &cpu as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_CPU_RATE_CONTROL_INFORMATION>() as u32,
            )
        };
        if ok_cpu == 0 {
            let err = std::io::Error::last_os_error();
            unsafe { CloseHandle(handle) };
            return Err(SandboxError::JobObjectSetup(format!(
                "SetInformationJobObject(CpuRateControl) failed: {err}"
            ))
            .into());
        }

        // Chromium's multi-process GPU sandbox fails with `SBOX_ERROR / error_code=18`
        // under ANY JobObjectBasicUIRestrictions on Windows 10. All AppContainer tiers and
        // non-GPU RestrictedTokenFallback jobs still enforce full 8-flag UI isolation.
        if !(policy.tier == SandboxTier::RestrictedTokenFallback && policy.allow_gpu) {
            let ui = JOBOBJECT_BASIC_UI_RESTRICTIONS {
                UIRestrictionsClass: JOB_OBJECT_UILIMIT_DESKTOP
                    | JOB_OBJECT_UILIMIT_DISPLAYSETTINGS
                    | JOB_OBJECT_UILIMIT_EXITWINDOWS
                    | JOB_OBJECT_UILIMIT_GLOBALATOMS
                    | JOB_OBJECT_UILIMIT_HANDLES
                    | JOB_OBJECT_UILIMIT_READCLIPBOARD
                    | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS
                    | JOB_OBJECT_UILIMIT_WRITECLIPBOARD,
            };
            let ok_ui = unsafe {
                SetInformationJobObject(
                    handle,
                    JobObjectBasicUIRestrictions,
                    &ui as *const _ as *const _,
                    std::mem::size_of::<JOBOBJECT_BASIC_UI_RESTRICTIONS>() as u32,
                )
            };
            if ok_ui == 0 {
                let err = std::io::Error::last_os_error();
                unsafe { CloseHandle(handle) };
                return Err(SandboxError::JobObjectSetup(format!(
                    "SetInformationJobObject(BasicUIRestrictions) failed: {err}"
                ))
                .into());
            }
        }

        Ok(Self { handle })
    }

    pub fn assign(&self, child: &Child) -> Result<(), String> {
        let proc_handle: HANDLE = child.as_raw_handle();
        let ok = unsafe { AssignProcessToJobObject(self.handle, proc_handle) };
        if ok == 0 {
            return Err("AssignProcessToJobObject failed".to_string());
        }
        Ok(())
    }

    pub fn terminate_tree(&self, exit_code: u32) -> Result<(), String> {
        let ok = unsafe { TerminateJobObject(self.handle, exit_code) };
        if ok == 0 {
            return Err("TerminateJobObject failed".to_string());
        }
        Ok(())
    }

    pub fn collect_process_ids(&self) -> Vec<u32> {
        let mut cap_pids = 64usize;
        for _ in 0..4 {
            let byte_sz = std::mem::size_of::<JOBOBJECT_BASIC_PROCESS_ID_LIST>()
                + cap_pids.saturating_sub(1) * std::mem::size_of::<usize>();
            let words = byte_sz.div_ceil(std::mem::size_of::<usize>());
            let mut buf = vec![0usize; words];
            let mut ret_len: u32 = 0;
            let ok = unsafe {
                QueryInformationJobObject(
                    self.handle,
                    JobObjectBasicProcessIdList,
                    buf.as_mut_ptr() as *mut _,
                    (words * std::mem::size_of::<usize>()) as u32,
                    &mut ret_len,
                )
            };
            let list = unsafe { &*(buf.as_ptr() as *const JOBOBJECT_BASIC_PROCESS_ID_LIST) };
            let assigned = list.NumberOfAssignedProcesses as usize;
            let in_list = list.NumberOfProcessIdsInList as usize;
            if ok != 0 && assigned <= in_list {
                let mut pids = Vec::with_capacity(in_list);
                let ptr = list.ProcessIdList.as_ptr();
                for i in 0..in_list {
                    let pid = unsafe { *ptr.add(i) } as u32;
                    if pid != 0 {
                        pids.push(pid);
                    }
                }
                return pids;
            }
            if assigned > cap_pids {
                cap_pids = assigned + 16;
            } else {
                break;
            }
        }
        Vec::new()
    }

    pub fn active_process_count(&self) -> Option<u32> {
        let mut acct: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = unsafe { std::mem::zeroed() };
        let mut ret_len: u32 = 0;
        let ok = unsafe {
            QueryInformationJobObject(
                self.handle,
                JobObjectBasicAccountingInformation,
                &mut acct as *mut _ as *mut _,
                std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                &mut ret_len,
            )
        };
        if ok != 0 {
            Some(acct.ActiveProcesses)
        } else {
            None
        }
    }

    /// Waits synchronously until all processes assigned to this Job Object signal exit and
    /// `ActiveProcesses == 0`. Returns all observed Job PIDs on success or surviving PIDs on timeout.
    pub fn wait_all_terminated(&self, timeout: Duration) -> Result<Vec<u32>, Vec<u32>> {
        let deadline = Instant::now() + timeout;
        let mut seen = Vec::new();
        loop {
            let cur = self.collect_process_ids();
            for &p in &cur {
                if !seen.contains(&p) {
                    seen.push(p);
                }
            }
            for &p in &cur {
                let now = Instant::now();
                if now >= deadline {
                    break;
                }
                let rem_ms = (deadline - now).as_millis().min(200) as u32;
                let h = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, p) };
                if !h.is_null() {
                    let _ = unsafe { WaitForSingleObject(h, rem_ms) };
                    unsafe { CloseHandle(h) };
                }
            }
            let active = self.active_process_count().unwrap_or(0);
            let remaining = self.collect_process_ids();
            if active == 0 && remaining.is_empty() {
                return Ok(seen);
            }
            if Instant::now() >= deadline {
                return Err(if remaining.is_empty() {
                    seen
                } else {
                    remaining
                });
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    }
}

impl Drop for WindowsJobGuard {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe {
                CloseHandle(self.handle);
            }
        }
    }
}

struct PipePair {
    read: HANDLE,
    write: HANDLE,
}

unsafe fn create_pipe_uninherited() -> Result<PipePair, SandboxError> {
    let sa = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: std::ptr::null_mut(),
        bInheritHandle: 0,
    };
    let mut read: HANDLE = std::ptr::null_mut();
    let mut write: HANDLE = std::ptr::null_mut();
    if CreatePipe(&mut read, &mut write, &sa, 0) == 0 {
        return Err(SandboxError::SpawnFailed(format!(
            "CreatePipe failed: {}",
            std::io::Error::last_os_error()
        )));
    }
    Ok(PipePair { read, write })
}

fn paths_overlap(a: &Path, b: &Path) -> bool {
    a == b || a.starts_with(b) || b.starts_with(a)
}

/// Live isolated Win32 child running inside AppContainer + Job Object + scoped NTFS DACLs.
/// Dropping `SandboxedChild` terminates any remaining processes in the Job, revokes all ACL ACEs,
/// deletes the AppContainer profile, and removes the recovery journal entry.
pub struct SandboxedChild {
    pid: u32,
    process_handle: HANDLE,
    pub stdin: Option<File>,
    pub stdout: Option<File>,
    pub stderr: Option<File>,
    job: Option<WindowsJobGuard>,
    app_container_sid: PSID,
    sid_is_local_alloc: bool,
    sid_string: String,
    profile_name: String,
    granted_paths: Vec<PathBuf>,
    low_integrity_paths: Vec<PathBuf>,
    journal_path: PathBuf,
    lpac_applied: bool,
    netguard_lease: Option<framora_netguard::ActiveBlockLease>,
    cleaned: bool,
}

unsafe impl Send for SandboxedChild {}

impl SandboxedChild {
    pub fn pid(&self) -> u32 {
        self.pid
    }

    pub fn sid_string(&self) -> &str {
        &self.sid_string
    }

    pub fn profile_name(&self) -> &str {
        &self.profile_name
    }

    pub fn lpac_applied(&self) -> bool {
        self.lpac_applied
    }

    pub fn granted_paths(&self) -> &[PathBuf] {
        &self.granted_paths
    }

    pub fn terminate_tree(&self, exit_code: u32) -> Result<(), String> {
        if let Some(ref job) = self.job {
            job.terminate_tree(exit_code)
        } else {
            Ok(())
        }
    }

    pub fn try_wait(&self) -> Result<Option<i32>, SandboxError> {
        let wait_res = unsafe { WaitForSingleObject(self.process_handle, 0) };
        if wait_res == WAIT_OBJECT_0 {
            let mut code: u32 = 1;
            if unsafe { GetExitCodeProcess(self.process_handle, &mut code) } == 0 {
                return Err(SandboxError::SpawnFailed(
                    "GetExitCodeProcess failed".to_string(),
                ));
            }
            Ok(Some(code as i32))
        } else {
            Ok(None)
        }
    }

    pub fn wait_timeout(&self, timeout: Duration) -> Result<Option<i32>, SandboxError> {
        let ms = timeout.as_millis().min(u32::MAX as u128) as u32;
        let wait_res = unsafe { WaitForSingleObject(self.process_handle, ms) };
        if wait_res == WAIT_OBJECT_0 {
            self.try_wait()
        } else {
            Ok(None)
        }
    }

    pub fn spawn(
        executable: &Path,
        args: &[String],
        policy: &SandboxPolicy,
        tool_path_entries: &[PathBuf],
    ) -> Result<Self, SandboxError> {
        policy.validate().map_err(SandboxError::InvalidPolicy)?;
        crate::path_safety::validate_sandbox_args(args)?;

        let (use_lpac, use_install_net) = match policy.tier {
            SandboxTier::AppContainerZeroCap => (false, false),
            SandboxTier::AppContainerLpac => (true, false),
            SandboxTier::AppContainerInstallInternet => (false, true),
            SandboxTier::RestrictedTokenFallback => {
                return Self::spawn_restricted_token(executable, args, policy, tool_path_entries);
            }
            SandboxTier::UnixProcessGroup => {
                return Err(SandboxError::PlatformUnsupported(
                    "UnixProcessGroup is invalid on Windows".to_string(),
                ));
            }
        };

        // Ensure scratch_dir parent exists without reparse points, then create & verify scratch_dir.
        crate::path_safety::validate_raw_host_path(&policy.scratch_dir)?;
        crate::path_safety::reject_reparse_points_along_path(&policy.scratch_dir)?;
        std::fs::create_dir_all(&policy.scratch_dir).map_err(|e| SandboxError::UnsafePath {
            path: policy.scratch_dir.clone(),
            reason: format!("Failed creating scratch_dir: {e}"),
        })?;
        let scratch_canon = canonicalize_verified_sandbox_path(
            &policy.scratch_dir,
            true,
            policy.strict_hardlink_check,
        )?;

        let output_canon = if let Some(ref out) = policy.output_dir {
            crate::path_safety::validate_raw_host_path(out)?;
            crate::path_safety::reject_reparse_points_along_path(out)?;
            std::fs::create_dir_all(out).map_err(|e| SandboxError::UnsafePath {
                path: out.clone(),
                reason: format!("Failed creating output_dir: {e}"),
            })?;
            Some(canonicalize_verified_sandbox_path(
                out,
                true,
                policy.strict_hardlink_check,
            )?)
        } else {
            None
        };

        let exe_canon = canonicalize_verified_sandbox_path(executable, false, false)?;
        crate::path_safety::verify_executable_integrity(
            &exe_canon,
            policy.expected_executable_sha256.as_deref(),
        )?;

        let mut ro_inputs = Vec::new();
        for inp in &policy.readonly_input_dirs {
            let clean =
                canonicalize_verified_sandbox_path(inp, true, policy.strict_hardlink_check)?;
            if paths_overlap(&clean, &scratch_canon) {
                return Err(SandboxError::InvalidPolicy(format!(
                    "Read-only input {} cannot overlap writable scratch {}",
                    clean.display(),
                    scratch_canon.display()
                )));
            }
            if let Some(ref out) = output_canon {
                if paths_overlap(&clean, out) {
                    return Err(SandboxError::InvalidPolicy(format!(
                        "Read-only input {} cannot overlap writable output {}",
                        clean.display(),
                        out.display()
                    )));
                }
            }
            ro_inputs.push(clean);
        }

        let mut rx_tools = Vec::new();
        for tdir in &policy.readonly_tool_dirs {
            let clean = canonicalize_verified_sandbox_path(tdir, true, false)?;
            if paths_overlap(&clean, &scratch_canon) {
                return Err(SandboxError::InvalidPolicy(format!(
                    "Read-only tool dir {} cannot overlap writable scratch {}",
                    clean.display(),
                    scratch_canon.display()
                )));
            }
            rx_tools.push(clean);
        }
        if policy.grant_executable_parent_rx
            && ensure_not_protected_grant_target(&exe_canon).is_ok()
            && !paths_overlap(&exe_canon, &scratch_canon)
            && output_canon
                .as_ref()
                .map(|o| !paths_overlap(&exe_canon, o))
                .unwrap_or(true)
            && !rx_tools
                .iter()
                .any(|existing| exe_canon.starts_with(existing))
        {
            // Grant RX strictly to the executable file itself (least privilege; avoids walking sibling dirs like target/debug).
            rx_tools.push(exe_canon.clone());
        }

        // Reconcile any orphaned crash journals before creating new grants
        let journal_dir = policy.effective_journal_dir();
        let _ = reconcile_stale_grants(&journal_dir);

        // Create dedicated zero-cap AppContainer profile
        let job_uuid = Uuid::new_v4().simple().to_string();
        let profile_name = format!("framora.w.{}", &job_uuid[..16]);
        let wide_profile = str_to_wide_null(&profile_name);
        let wide_disp = str_to_wide_null("FRAMORA Worker Sandbox");
        let wide_desc = str_to_wide_null("Isolated FRAMORA local execution profile");

        let mut cap_allocated_sids: Vec<PSID> = Vec::new();
        let mut cap_attrs: Vec<SID_AND_ATTRIBUTES> = Vec::new();
        if use_install_net && policy.allow_network {
            let mut cap_sid_strs = vec!["S-1-15-3-1"]; // internetClient
            if policy.allow_installer_private_network {
                cap_sid_strs.push("S-1-15-3-3"); // privateNetworkClientServer
            }
            const SE_GROUP_ENABLED_FLAG: u32 = 0x0000_0004;
            for sid_str in cap_sid_strs {
                let wide = str_to_wide_null(sid_str);
                let mut psid: PSID = std::ptr::null_mut();
                if unsafe { ConvertStringSidToSidW(wide.as_ptr(), &mut psid) } == 0
                    || psid.is_null()
                {
                    for s in cap_allocated_sids {
                        unsafe { LocalFree(s as HLOCAL) };
                    }
                    return Err(SandboxError::AppContainerSetup(format!(
                        "ConvertStringSidToSidW failed for capability {sid_str}"
                    )));
                }
                cap_allocated_sids.push(psid);
                cap_attrs.push(SID_AND_ATTRIBUTES {
                    Sid: psid,
                    Attributes: SE_GROUP_ENABLED_FLAG,
                });
            }
        }

        let mut app_sid: PSID = std::ptr::null_mut();
        let mut hr = unsafe {
            CreateAppContainerProfile(
                wide_profile.as_ptr(),
                wide_disp.as_ptr(),
                wide_desc.as_ptr(),
                if cap_attrs.is_empty() {
                    std::ptr::null()
                } else {
                    cap_attrs.as_ptr()
                },
                cap_attrs.len() as u32,
                &mut app_sid,
            )
        };
        if hr == hresult_from_win32(ERROR_ALREADY_EXISTS) {
            unsafe {
                let _ = DeleteAppContainerProfile(wide_profile.as_ptr());
            }
            hr = unsafe {
                CreateAppContainerProfile(
                    wide_profile.as_ptr(),
                    wide_disp.as_ptr(),
                    wide_desc.as_ptr(),
                    if cap_attrs.is_empty() {
                        std::ptr::null()
                    } else {
                        cap_attrs.as_ptr()
                    },
                    cap_attrs.len() as u32,
                    &mut app_sid,
                )
            };
        }
        if hr < 0 || app_sid.is_null() {
            for s in cap_allocated_sids {
                unsafe { LocalFree(s as HLOCAL) };
            }
            return Err(SandboxError::AppContainerSetup(format!(
                "CreateAppContainerProfile failed: HRESULT 0x{:08X}",
                hr as u32
            )));
        }

        let sid_string = match sid_to_string(app_sid) {
            Ok(s) => s,
            Err(e) => {
                unsafe {
                    let _ = DeleteAppContainerProfile(wide_profile.as_ptr());
                    FreeSid(app_sid);
                }
                for s in cap_allocated_sids {
                    unsafe { LocalFree(s as HLOCAL) };
                }
                return Err(e);
            }
        };

        // Windows kernel rewrites child TEMP/TMP/LOCALAPPDATA inside AppContainer to
        // `<LOCALAPPDATA>\Packages\<profile_name>\AC\Temp`. Pre-create it inside `scratch_canon`
        // so tools (`node`, `playwright`, `ffmpeg`) always have an existing writable temp dir.
        let ac_base = scratch_canon
            .join("Packages")
            .join(&profile_name)
            .join("AC");
        for sub in ["Temp", "LocalAppData"] {
            if let Err(e) = std::fs::create_dir_all(ac_base.join(sub)) {
                unsafe {
                    let _ = DeleteAppContainerProfile(wide_profile.as_ptr());
                    FreeSid(app_sid);
                }
                return Err(SandboxError::UnsafePath {
                    path: ac_base.join(sub),
                    reason: format!("Failed creating AppContainer AC subdir: {e}"),
                });
            }
        }

        // Plan all ACL grants & journal BEFORE touching any DACL
        let mut grants: Vec<(PathBuf, AccessLevel)> = Vec::new();
        grants.push((scratch_canon.clone(), AccessLevel::ReadWriteDelete));
        if let Some(ref out) = output_canon {
            if out != &scratch_canon {
                grants.push((out.clone(), AccessLevel::ReadWriteDelete));
            }
        }
        for inp in ro_inputs {
            grants.push((inp, AccessLevel::ReadOnly));
        }
        for tool in rx_tools {
            grants.push((tool, AccessLevel::ReadExecute));
        }

        let already_granted_mask_ok = |path: &Path, level: AccessLevel| -> bool {
            if !matches!(level, AccessLevel::ReadOnly | AccessLevel::ReadExecute) {
                return false;
            }
            let has_restricted = dacl_contains_sid_str(path, "S-1-15-2-2").unwrap_or(false);
            let has_all_pkg =
                !use_lpac && dacl_contains_sid_str(path, "S-1-15-2-1").unwrap_or(false);
            has_restricted || has_all_pkg
        };

        let mut mutating_grants: Vec<(PathBuf, AccessLevel)> = Vec::new();
        for (p, level) in grants {
            if already_granted_mask_ok(&p, level) {
                continue;
            }
            mutating_grants.push((p, level));
        }

        let all_grant_paths: Vec<PathBuf> =
            mutating_grants.iter().map(|(p, _)| p.clone()).collect();
        let journal_rec = AclJournalRecord {
            job_id: job_uuid.clone(),
            owner_pid: unsafe { GetCurrentProcessId() },
            profile_name: profile_name.clone(),
            sid_string: sid_string.clone(),
            granted_paths: all_grant_paths.clone(),
        };
        let journal_path = match write_journal_atomic(&journal_dir, &journal_rec) {
            Ok(p) => p,
            Err(e) => {
                unsafe {
                    let _ = DeleteAppContainerProfile(wide_profile.as_ptr());
                    FreeSid(app_sid);
                }
                return Err(e);
            }
        };

        // Build rollback closure helper if anything below fails
        let mut applied_paths: Vec<PathBuf> = Vec::new();
        for (p, level) in &mutating_grants {
            if let Err(e) = unsafe { apply_appcontainer_ace(p, app_sid, *level) } {
                for rev in &applied_paths {
                    let _ = unsafe { revoke_appcontainer_ace(rev, app_sid) };
                }
                unsafe {
                    let _ = DeleteAppContainerProfile(wide_profile.as_ptr());
                    FreeSid(app_sid);
                }
                remove_journal(&journal_path);
                return Err(e);
            }
            applied_paths.push(p.clone());
        }

        let rollback_all = |applied: &[PathBuf], sid: PSID, jpath: &Path| {
            for rev in applied {
                let _ = unsafe { revoke_appcontainer_ace(rev, sid) };
            }
            unsafe {
                let _ = DeleteAppContainerProfile(wide_profile.as_ptr());
                FreeSid(sid);
            }
            remove_journal(jpath);
        };

        // Create hardened Kernel Job Object BEFORE process spawn
        let job = match WindowsJobGuard::create(policy) {
            Ok(j) => j,
            Err(e) => {
                rollback_all(&applied_paths, app_sid, &journal_path);
                return Err(SandboxError::JobObjectSetup(e));
            }
        };

        // Create non-inheritable pipes, then allow inheritance STRICTLY on the 3 child ends
        let (stdin_pipe, stdout_pipe, stderr_pipe) = unsafe {
            let p_in = match create_pipe_uninherited() {
                Ok(p) => p,
                Err(e) => {
                    drop(job);
                    rollback_all(&applied_paths, app_sid, &journal_path);
                    return Err(e);
                }
            };
            let p_out = match create_pipe_uninherited() {
                Ok(p) => p,
                Err(e) => {
                    CloseHandle(p_in.read);
                    CloseHandle(p_in.write);
                    drop(job);
                    rollback_all(&applied_paths, app_sid, &journal_path);
                    return Err(e);
                }
            };
            let p_err = match create_pipe_uninherited() {
                Ok(p) => p,
                Err(e) => {
                    CloseHandle(p_in.read);
                    CloseHandle(p_in.write);
                    CloseHandle(p_out.read);
                    CloseHandle(p_out.write);
                    drop(job);
                    rollback_all(&applied_paths, app_sid, &journal_path);
                    return Err(e);
                }
            };
            (p_in, p_out, p_err)
        };

        let child_handles_ok = unsafe {
            SetHandleInformation(stdin_pipe.read, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) != 0
                && SetHandleInformation(stdout_pipe.write, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)
                    != 0
                && SetHandleInformation(stderr_pipe.write, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)
                    != 0
        };
        if !child_handles_ok {
            unsafe {
                CloseHandle(stdin_pipe.read);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stdout_pipe.write);
                CloseHandle(stderr_pipe.read);
                CloseHandle(stderr_pipe.write);
            }
            drop(job);
            rollback_all(&applied_paths, app_sid, &journal_path);
            return Err(SandboxError::SpawnFailed(
                "SetHandleInformation on child stdio pipes failed".to_string(),
            ));
        }

        // Build STARTUPINFOEXW attribute list
        let attr_count: u32 = if use_lpac { 4 } else { 3 };
        let mut attr_size: usize = 0;
        unsafe {
            InitializeProcThreadAttributeList(std::ptr::null_mut(), attr_count, 0, &mut attr_size);
        }
        let mut attr_buf = vec![0u8; attr_size.max(64)];
        let attr_list = attr_buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if unsafe { InitializeProcThreadAttributeList(attr_list, attr_count, 0, &mut attr_size) }
            == 0
        {
            unsafe {
                CloseHandle(stdin_pipe.read);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stdout_pipe.write);
                CloseHandle(stderr_pipe.read);
                CloseHandle(stderr_pipe.write);
            }
            drop(job);
            rollback_all(&applied_paths, app_sid, &journal_path);
            return Err(SandboxError::SpawnFailed(
                "InitializeProcThreadAttributeList failed".to_string(),
            ));
        }

        let sec_caps = SECURITY_CAPABILITIES {
            AppContainerSid: app_sid,
            Capabilities: if cap_attrs.is_empty() {
                std::ptr::null_mut()
            } else {
                cap_attrs.as_mut_ptr()
            },
            CapabilityCount: cap_attrs.len() as u32,
            Reserved: 0,
        };
        let mut handle_list = [stdin_pipe.read, stdout_pipe.write, stderr_pipe.write];
        let mut job_list = [job.raw_handle()];
        let lpac_policy: u32 = PROCESS_CREATION_ALL_APPLICATION_PACKAGES_OPT_OUT;

        let mut attr_ok = unsafe {
            UpdateProcThreadAttribute(
                attr_list,
                0,
                PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES as usize,
                &sec_caps as *const _ as *const _,
                std::mem::size_of::<SECURITY_CAPABILITIES>(),
                std::ptr::null_mut(),
                std::ptr::null(),
            ) != 0
                && UpdateProcThreadAttribute(
                    attr_list,
                    0,
                    PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                    handle_list.as_mut_ptr() as *const _,
                    std::mem::size_of_val(&handle_list),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                ) != 0
                && UpdateProcThreadAttribute(
                    attr_list,
                    0,
                    PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                    job_list.as_mut_ptr() as *const _,
                    std::mem::size_of_val(&job_list),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                ) != 0
        };
        if attr_ok && use_lpac {
            attr_ok = unsafe {
                UpdateProcThreadAttribute(
                    attr_list,
                    0,
                    PROC_THREAD_ATTRIBUTE_ALL_APPLICATION_PACKAGES_POLICY as usize,
                    &lpac_policy as *const _ as *const _,
                    std::mem::size_of::<u32>(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                ) != 0
            };
        }

        if !attr_ok {
            let err = std::io::Error::last_os_error();
            unsafe {
                DeleteProcThreadAttributeList(attr_list);
                CloseHandle(stdin_pipe.read);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stdout_pipe.write);
                CloseHandle(stderr_pipe.read);
                CloseHandle(stderr_pipe.write);
            }
            drop(job);
            rollback_all(&applied_paths, app_sid, &journal_path);
            return Err(SandboxError::SpawnFailed(format!(
                "UpdateProcThreadAttribute failed: {err}"
            )));
        }

        let clean_env = build_clean_env(policy, tool_path_entries);
        let env_block = build_unicode_env_block(&clean_env);

        let exe_wide = to_wide_null(exe_canon.as_os_str());
        let mut cmd_parts = vec![quote_win32_arg(&exe_canon.to_string_lossy())];
        for a in args {
            cmd_parts.push(quote_win32_arg(a));
        }
        let cmd_str = cmd_parts.join(" ");
        let mut cmd_wide = str_to_wide_null(&cmd_str);
        let cwd_wide = to_wide_null(scratch_canon.as_os_str());
        let mut desktop_wide_override = build_sandbox_desktop_override_wide();

        let mut si_ex: STARTUPINFOEXW = unsafe { std::mem::zeroed() };
        si_ex.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        si_ex.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si_ex.StartupInfo.hStdInput = stdin_pipe.read;
        si_ex.StartupInfo.hStdOutput = stdout_pipe.write;
        si_ex.StartupInfo.hStdError = stderr_pipe.write;
        if let Some(ref mut desk) = desktop_wide_override {
            si_ex.StartupInfo.lpDesktop = desk.as_mut_ptr();
        }
        si_ex.lpAttributeList = attr_list;

        const DETACHED_PROCESS_FLAG: u32 = 0x0000_0008;
        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        let creation_flags = EXTENDED_STARTUPINFO_PRESENT
            | CREATE_UNICODE_ENVIRONMENT
            | DETACHED_PROCESS_FLAG
            | BELOW_NORMAL_PRIORITY_CLASS
            | CREATE_SUSPENDED;

        let spawn_ok = unsafe {
            CreateProcessW(
                exe_wide.as_ptr(),
                cmd_wide.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1, // TRUE: inherit strictly handles listed in PROC_THREAD_ATTRIBUTE_HANDLE_LIST
                creation_flags,
                env_block.as_ptr() as *const _,
                cwd_wide.as_ptr(),
                &si_ex.StartupInfo,
                &mut pi,
            )
        };
        let spawn_err = if spawn_ok == 0 {
            Some(std::io::Error::last_os_error())
        } else {
            None
        };

        unsafe {
            DeleteProcThreadAttributeList(attr_list);
            // Always close parent's copy of child pipe ends immediately!
            CloseHandle(stdin_pipe.read);
            CloseHandle(stdout_pipe.write);
            CloseHandle(stderr_pipe.write);
            for s in cap_allocated_sids {
                LocalFree(s as HLOCAL);
            }
        }

        if let Some(err) = spawn_err {
            unsafe {
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stderr_pipe.read);
            }
            drop(job);
            rollback_all(&applied_paths, app_sid, &journal_path);
            return Err(SandboxError::SpawnFailed(format!(
                "CreateProcessW inside AppContainer failed: {err}"
            )));
        }

        // Belt-and-suspenders: confirm process is assigned to Job Object BEFORE resuming thread 0.
        let mut in_job: BOOL = 0;
        let check_ok = unsafe { IsProcessInJob(pi.hProcess, job.raw_handle(), &mut in_job) };
        if (check_ok == 0 || in_job == 0)
            && unsafe { AssignProcessToJobObject(job.raw_handle(), pi.hProcess) } == 0
        {
            unsafe {
                TerminateProcess(pi.hProcess, 1);
                WaitForSingleObject(pi.hProcess, 2000);
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stderr_pipe.read);
            }
            drop(job);
            rollback_all(&applied_paths, app_sid, &journal_path);
            return Err(SandboxError::JobObjectSetup(
                "Child was not attached to Job Object prior to resume; terminated fail-closed"
                    .to_string(),
            ));
        }

        if unsafe { ResumeThread(pi.hThread) } == u32::MAX {
            let err = std::io::Error::last_os_error();
            unsafe {
                TerminateProcess(pi.hProcess, 1);
                WaitForSingleObject(pi.hProcess, 2000);
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stderr_pipe.read);
            }
            drop(job);
            rollback_all(&applied_paths, app_sid, &journal_path);
            return Err(SandboxError::SpawnFailed(format!(
                "ResumeThread failed: {err}"
            )));
        }
        unsafe { CloseHandle(pi.hThread) };

        let stdin_file = unsafe { File::from_raw_handle(stdin_pipe.write as _) };
        let stdout_file = unsafe { File::from_raw_handle(stdout_pipe.read as _) };
        let stderr_file = unsafe { File::from_raw_handle(stderr_pipe.read as _) };

        Ok(Self {
            pid: pi.dwProcessId,
            process_handle: pi.hProcess,
            stdin: Some(stdin_file),
            stdout: Some(stdout_file),
            stderr: Some(stderr_file),
            job: Some(job),
            app_container_sid: app_sid,
            sid_is_local_alloc: false,
            sid_string,
            profile_name,
            granted_paths: applied_paths,
            low_integrity_paths: Vec::new(),
            journal_path,
            lpac_applied: use_lpac,
            netguard_lease: None,
            cleaned: false,
        })
    }

    pub fn cleanup(mut self) -> Result<(), SandboxError> {
        self.cleanup_inner()
    }

    fn cleanup_inner(&mut self) -> Result<(), SandboxError> {
        if self.cleaned {
            return Ok(());
        }
        self.cleaned = true;

        drop(self.stdin.take());
        drop(self.stdout.take());
        drop(self.stderr.take());

        let mut first_err: Option<SandboxError> = None;
        let mut observed_pids: Vec<u32> = Vec::new();
        if self.pid != 0 {
            observed_pids.push(self.pid);
        }

        // Terminate ALL processes in the Job Object tree and wait until both the root handle AND
        // every descendant process in the Job have exited before releasing Job/handles/profile.
        if let Some(ref job) = self.job {
            for p in job.collect_process_ids() {
                if !observed_pids.contains(&p) {
                    observed_pids.push(p);
                }
            }
            let _ = job.terminate_tree(1);
        }
        if !self.process_handle.is_null() && self.process_handle != INVALID_HANDLE_VALUE {
            unsafe {
                WaitForSingleObject(self.process_handle, 5000);
                CloseHandle(self.process_handle);
            }
            self.process_handle = std::ptr::null_mut();
        }
        if let Some(ref job) = self.job {
            match job.wait_all_terminated(Duration::from_secs(5)) {
                Ok(job_pids) => {
                    for p in job_pids {
                        if !observed_pids.contains(&p) {
                            observed_pids.push(p);
                        }
                    }
                }
                Err(surviving) => {
                    for &p in &surviving {
                        if !observed_pids.contains(&p) {
                            observed_pids.push(p);
                        }
                    }
                    first_err = Some(SandboxError::SpawnFailed(format!(
                        "Sandboxed Job Object process(es) survived termination timeout: {surviving:?}"
                    )));
                }
            }
        }
        drop(self.job.take());

        // Now that this supervisor holds zero handles to the child processes or Job Object,
        // verify kernel rundown removes all observed PIDs from the active process table cleanly.
        if let Err(lingering) = wait_pids_terminated(&observed_pids, Duration::from_secs(10)) {
            if first_err.is_none() {
                let diag: Vec<String> = lingering
                    .iter()
                    .map(|&p| {
                        format!(
                            "{p}(alive={},snap={})",
                            is_pid_alive(p),
                            process_in_os_snapshot(p)
                        )
                    })
                    .collect();
                first_err = Some(SandboxError::SpawnFailed(format!(
                    "Sandboxed process(es) still present in OS process table after cleanup timeout: [{}]",
                    diag.join(", ")
                )));
            }
        }

        // Give Windows kernel briefly if process handle just closed before deleting AppContainer profile
        if !self.profile_name.is_empty() {
            let deadline = Instant::now() + Duration::from_millis(200);
            let wide_profile = str_to_wide_null(&self.profile_name);
            loop {
                let hr = unsafe { DeleteAppContainerProfile(wide_profile.as_ptr()) };
                if hr >= 0 || Instant::now() >= deadline {
                    break;
                }
                std::thread::sleep(Duration::from_millis(15));
            }
        }

        for p in &self.low_integrity_paths {
            if p.exists() {
                let _ = unsafe { set_path_mandatory_label(p, None) };
            }
        }
        if !self.app_container_sid.is_null() {
            for p in &self.granted_paths {
                if let Err(e) = unsafe { revoke_appcontainer_ace(p, self.app_container_sid) } {
                    if first_err.is_none() {
                        first_err = Some(e);
                    }
                }
            }
            unsafe {
                if self.sid_is_local_alloc {
                    LocalFree(self.app_container_sid as HLOCAL);
                } else {
                    FreeSid(self.app_container_sid);
                }
            }
            self.app_container_sid = std::ptr::null_mut();
        }

        if first_err.is_none() && !self.journal_path.as_os_str().is_empty() {
            remove_journal(&self.journal_path);
        }

        // Release WFP dynamic block lease ONLY AFTER child Job Object tree has been terminated and waited on.
        if let Some(lease) = self.netguard_lease.take() {
            let _ = lease.release();
        }

        match first_err {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    fn spawn_restricted_token(
        executable: &Path,
        args: &[String],
        policy: &SandboxPolicy,
        tool_path_entries: &[PathBuf],
    ) -> Result<Self, SandboxError> {
        crate::path_safety::validate_sandbox_args(args)?;
        crate::path_safety::validate_raw_host_path(&policy.scratch_dir)?;
        crate::path_safety::reject_reparse_points_along_path(&policy.scratch_dir)?;
        std::fs::create_dir_all(&policy.scratch_dir).map_err(|e| SandboxError::UnsafePath {
            path: policy.scratch_dir.clone(),
            reason: format!("Failed creating scratch_dir: {e}"),
        })?;
        let scratch_canon = canonicalize_verified_sandbox_path(
            &policy.scratch_dir,
            true,
            policy.strict_hardlink_check,
        )?;

        let output_canon = if let Some(ref out) = policy.output_dir {
            crate::path_safety::validate_raw_host_path(out)?;
            crate::path_safety::reject_reparse_points_along_path(out)?;
            std::fs::create_dir_all(out).map_err(|e| SandboxError::UnsafePath {
                path: out.clone(),
                reason: format!("Failed creating output_dir: {e}"),
            })?;
            Some(canonicalize_verified_sandbox_path(
                out,
                true,
                policy.strict_hardlink_check,
            )?)
        } else {
            None
        };

        let exe_canon = canonicalize_verified_sandbox_path(executable, false, false)?;
        crate::path_safety::verify_executable_integrity(
            &exe_canon,
            policy.expected_executable_sha256.as_deref(),
        )?;
        let mut ro_inputs = Vec::new();
        for inp in &policy.readonly_input_dirs {
            let clean =
                canonicalize_verified_sandbox_path(inp, true, policy.strict_hardlink_check)?;
            if paths_overlap(&clean, &scratch_canon) {
                return Err(SandboxError::InvalidPolicy(format!(
                    "Read-only input {} cannot overlap writable scratch {}",
                    clean.display(),
                    scratch_canon.display()
                )));
            }
            if let Some(ref out) = output_canon {
                if paths_overlap(&clean, out) {
                    return Err(SandboxError::InvalidPolicy(format!(
                        "Read-only input {} cannot overlap writable output {}",
                        clean.display(),
                        out.display()
                    )));
                }
            }
            ro_inputs.push(clean);
        }
        let mut ro_tools = Vec::new();
        for tdir in &policy.readonly_tool_dirs {
            let clean = canonicalize_verified_sandbox_path(tdir, true, false)?;
            ro_tools.push(clean);
        }

        // ADR-001 Amendment 1 §1 (Option A): RestrictedTokenFallback MUST hold an active,
        // verified kernel WFP block lease from the privileged `framora-netguard` service
        // BEFORE spawning any child process. If helper is missing, untrusted, or fails -> fail closed!
        let mut block_targets: Vec<PathBuf> = vec![exe_canon.clone()];
        for extra in &policy.extra_netguard_blocked_exes {
            let clean_extra = canonicalize_verified_sandbox_path(extra, false, false)?;
            if !block_targets.iter().any(|p| p == &clean_extra) {
                block_targets.push(clean_extra);
            }
        }
        let block_refs: Vec<&Path> = block_targets.iter().map(PathBuf::as_path).collect();
        let netguard_job_id = format!("ng_{}", Uuid::new_v4().simple());
        let lease_ttl_secs = (policy.timeout_ms / 1000)
            .saturating_add(60)
            .clamp(60, 1800);
        let netguard_lease = framora_netguard::NetGuardClient::register_block(
            &netguard_job_id,
            &block_refs,
            lease_ttl_secs,
        )
        .map_err(|e| SandboxError::NetworkHelperUnavailable(e.to_string()))?;

        let job = match WindowsJobGuard::create(policy).map_err(SandboxError::JobObjectSetup) {
            Ok(j) => j,
            Err(e) => {
                let _ = netguard_lease.release();
                return Err(e);
            }
        };

        // Synthesize per-job restricting SID + FRAMORA marker SID + minimal OS SIDs so:
        // 1. User profile directories (`%USERPROFILE%`, Desktop, Documents, `%TEMP%`) and sibling
        //    jobs are unreadable & unwritable (User SID / Authenticated Users absent from RestrictingSids).
        // 2. Low Mandatory Integrity (`S-1-16-4096`) blocks writes to host files, registry, & processes.
        // 3. `FRAMORA_RESTRICTED_WORKER_SID` is matched by `FramoraNetGuard` `FWPM_LAYER_RPC_UM`
        //    to block out-of-process `Dnscache` resolution strictly for FRAMORA workers.
        let sid_uid = Uuid::new_v4();
        let b = sid_uid.as_bytes();
        let w1 = u32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        let w2 = u32::from_le_bytes([b[4], b[5], b[6], b[7]]);
        let w3 = u32::from_le_bytes([b[8], b[9], b[10], b[11]]);
        let job_sid_str = format!("S-1-9-1179795794-1380861266-2-{w1}-{w2}-{w3}");

        let users_sid = OwnedLocalSid::from_str("S-1-5-32-545")?;
        let world_sid = OwnedLocalSid::from_str("S-1-1-0")?;
        let restricted_sid = OwnedLocalSid::from_str("S-1-5-12")?;
        let marker_sid =
            OwnedLocalSid::from_str(framora_netguard::protocol::FRAMORA_RESTRICTED_WORKER_SID)?;
        let low_il_sid = OwnedLocalSid::from_str("S-1-16-4096")?;
        let job_sid = OwnedLocalSid::from_str(&job_sid_str)?;

        let mut cur_tok: HANDLE = std::ptr::null_mut();
        if unsafe {
            OpenProcessToken(
                GetCurrentProcess(),
                TOKEN_QUERY | TOKEN_DUPLICATE | TOKEN_ASSIGN_PRIMARY | TOKEN_ADJUST_DEFAULT,
                &mut cur_tok,
            )
        } == 0
        {
            return Err(SandboxError::SpawnFailed(format!(
                "OpenProcessToken failed: {}",
                std::io::Error::last_os_error()
            )));
        }
        let logon_sid = match extract_logon_sid(cur_tok) {
            Ok(s) => s,
            Err(e) => {
                unsafe { CloseHandle(cur_tok) };
                return Err(e);
            }
        };
        let user_sid_str = match extract_user_sid(cur_tok) {
            Ok(s) => s,
            Err(e) => {
                unsafe { CloseHandle(cur_tok) };
                return Err(e);
            }
        };

        let restrict_sids = [
            SID_AND_ATTRIBUTES {
                Sid: users_sid.as_raw(),
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: world_sid.as_raw(),
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: restricted_sid.as_raw(),
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: logon_sid.as_raw(),
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: marker_sid.as_raw(),
                Attributes: 0,
            },
            SID_AND_ATTRIBUTES {
                Sid: job_sid.as_raw(),
                Attributes: 0,
            },
        ];

        let mut restricted_tok: HANDLE = std::ptr::null_mut();
        let rt_ok = unsafe {
            CreateRestrictedToken(
                cur_tok,
                DISABLE_MAX_PRIVILEGE,
                0,
                std::ptr::null(),
                0,
                std::ptr::null(),
                restrict_sids.len() as u32,
                restrict_sids.as_ptr(),
                &mut restricted_tok,
            )
        };
        unsafe { CloseHandle(cur_tok) };
        if rt_ok == 0 || restricted_tok.is_null() {
            return Err(SandboxError::SpawnFailed(format!(
                "CreateRestrictedToken(DISABLE_MAX_PRIVILEGE+SidsToRestrict) failed: {}",
                std::io::Error::last_os_error()
            )));
        }

        const SE_GROUP_INTEGRITY: u32 = 0x0000_0020; // winnt.h
        let tml = TOKEN_MANDATORY_LABEL {
            Label: SID_AND_ATTRIBUTES {
                Sid: low_il_sid.as_raw(),
                Attributes: SE_GROUP_INTEGRITY,
            },
        };
        let il_ok = unsafe {
            SetTokenInformation(
                restricted_tok,
                TokenIntegrityLevel,
                &tml as *const _ as *const _,
                std::mem::size_of::<TOKEN_MANDATORY_LABEL>() as u32,
            )
        };
        if il_ok == 0 {
            let err = std::io::Error::last_os_error();
            unsafe { CloseHandle(restricted_tok) };
            return Err(SandboxError::SpawnFailed(format!(
                "SetTokenInformation(TokenIntegrityLevel=Low) failed: {err}"
            )));
        }
        if let Err(e) = apply_restricted_default_dacl(restricted_tok, &user_sid_str, &job_sid_str) {
            unsafe { CloseHandle(restricted_tok) };
            return Err(e);
        }

        // Build per-job NTFS DACL grants and Low Mandatory Labels before spawning child.
        let mut grant_plan: Vec<(PathBuf, AccessLevel, bool)> =
            vec![(scratch_canon.clone(), AccessLevel::ReadWriteDelete, true)];
        if let Some(ref out) = output_canon {
            if !grant_plan.iter().any(|(p, _, _)| p == out) {
                grant_plan.push((out.clone(), AccessLevel::ReadWriteDelete, true));
            }
        }
        for inp in &ro_inputs {
            if !grant_plan.iter().any(|(p, _, _)| p == inp) {
                grant_plan.push((inp.clone(), AccessLevel::ReadOnly, false));
            }
        }
        for tdir in &ro_tools {
            if !grant_plan.iter().any(|(p, _, _)| p == tdir) {
                let users_already_ok =
                    unsafe { dacl_check_sid(tdir, users_sid.as_raw(), true) }.unwrap_or(false);
                if !users_already_ok {
                    grant_plan.push((tdir.clone(), AccessLevel::ReadExecute, false));
                }
            }
        }
        if policy.grant_executable_parent_rx {
            if let Some(exe_dir) = exe_canon.parent() {
                let exe_dir_buf = exe_dir.to_path_buf();
                if !grant_plan.iter().any(|(p, _, _)| p == &exe_dir_buf) {
                    let users_dir_ok =
                        unsafe { dacl_check_sid(&exe_dir_buf, users_sid.as_raw(), true) }
                            .unwrap_or(false);
                    let users_exe_ok =
                        unsafe { dacl_check_sid(&exe_canon, users_sid.as_raw(), true) }
                            .unwrap_or(false);
                    if !(users_dir_ok && users_exe_ok) {
                        grant_plan.push((exe_dir_buf, AccessLevel::ReadExecute, false));
                    }
                }
            }
        }

        for (p, _, _) in &grant_plan {
            if let Err(e) = ensure_not_protected_grant_target(p) {
                unsafe { CloseHandle(restricted_tok) };
                return Err(e);
            }
        }

        let journal_dir = policy.effective_journal_dir();
        let all_grant_paths: Vec<PathBuf> = grant_plan.iter().map(|(p, _, _)| p.clone()).collect();
        let journal_path = match write_journal_atomic(
            &journal_dir,
            &AclJournalRecord {
                job_id: netguard_job_id,
                owner_pid: unsafe { GetCurrentProcessId() },
                profile_name: String::new(),
                sid_string: job_sid_str.clone(),
                granted_paths: all_grant_paths,
            },
        ) {
            Ok(jp) => jp,
            Err(e) => {
                unsafe { CloseHandle(restricted_tok) };
                return Err(e);
            }
        };

        let mut acl_guard = SidAclGuard {
            sid: job_sid.as_raw(),
            applied: Vec::new(),
            low_integrity_paths: Vec::new(),
            journal_path: journal_path.clone(),
            armed: true,
        };

        for (p, level, set_low_il) in &grant_plan {
            if let Err(e) = unsafe { apply_appcontainer_ace(p, job_sid.as_raw(), *level) } {
                unsafe { CloseHandle(restricted_tok) };
                return Err(e);
            }
            acl_guard.applied.push(p.clone());
            if *set_low_il {
                if let Err(e) = unsafe { set_path_mandatory_label(p, Some("S:(ML;OICI;NW;;;LW)")) }
                {
                    unsafe { CloseHandle(restricted_tok) };
                    return Err(e);
                }
                acl_guard.low_integrity_paths.push(p.clone());
            }
        }

        let (stdin_pipe, stdout_pipe, stderr_pipe) = unsafe {
            let p_in = match create_pipe_uninherited() {
                Ok(p) => p,
                Err(e) => {
                    CloseHandle(restricted_tok);
                    return Err(e);
                }
            };
            let p_out = match create_pipe_uninherited() {
                Ok(p) => p,
                Err(e) => {
                    CloseHandle(p_in.read);
                    CloseHandle(p_in.write);
                    CloseHandle(restricted_tok);
                    return Err(e);
                }
            };
            let p_err = match create_pipe_uninherited() {
                Ok(p) => p,
                Err(e) => {
                    CloseHandle(p_in.read);
                    CloseHandle(p_in.write);
                    CloseHandle(p_out.read);
                    CloseHandle(p_out.write);
                    CloseHandle(restricted_tok);
                    return Err(e);
                }
            };
            (p_in, p_out, p_err)
        };

        let handles_ok = unsafe {
            SetHandleInformation(stdin_pipe.read, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT) != 0
                && SetHandleInformation(stdout_pipe.write, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)
                    != 0
                && SetHandleInformation(stderr_pipe.write, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)
                    != 0
        };
        if !handles_ok {
            unsafe {
                CloseHandle(stdin_pipe.read);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stdout_pipe.write);
                CloseHandle(stderr_pipe.read);
                CloseHandle(stderr_pipe.write);
                CloseHandle(restricted_tok);
            }
            return Err(SandboxError::SpawnFailed(
                "SetHandleInformation failed for RestrictedTokenFallback".to_string(),
            ));
        }

        let mut attr_size: usize = 0;
        unsafe {
            InitializeProcThreadAttributeList(std::ptr::null_mut(), 2, 0, &mut attr_size);
        }
        let mut attr_buf = vec![0u8; attr_size.max(64)];
        let attr_list = attr_buf.as_mut_ptr() as LPPROC_THREAD_ATTRIBUTE_LIST;
        if unsafe { InitializeProcThreadAttributeList(attr_list, 2, 0, &mut attr_size) } == 0 {
            unsafe {
                CloseHandle(stdin_pipe.read);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stdout_pipe.write);
                CloseHandle(stderr_pipe.read);
                CloseHandle(stderr_pipe.write);
                CloseHandle(restricted_tok);
            }
            return Err(SandboxError::SpawnFailed(
                "InitializeProcThreadAttributeList failed for RestrictedTokenFallback".to_string(),
            ));
        }

        let mut handle_list = [stdin_pipe.read, stdout_pipe.write, stderr_pipe.write];
        let mut job_list = [job.raw_handle()];
        let attr_ok = unsafe {
            UpdateProcThreadAttribute(
                attr_list,
                0,
                PROC_THREAD_ATTRIBUTE_HANDLE_LIST as usize,
                handle_list.as_mut_ptr() as *const _,
                std::mem::size_of_val(&handle_list),
                std::ptr::null_mut(),
                std::ptr::null(),
            ) != 0
                && UpdateProcThreadAttribute(
                    attr_list,
                    0,
                    PROC_THREAD_ATTRIBUTE_JOB_LIST as usize,
                    job_list.as_mut_ptr() as *const _,
                    std::mem::size_of_val(&job_list),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                ) != 0
        };
        if !attr_ok {
            let err = std::io::Error::last_os_error();
            unsafe {
                DeleteProcThreadAttributeList(attr_list);
                CloseHandle(stdin_pipe.read);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stdout_pipe.write);
                CloseHandle(stderr_pipe.read);
                CloseHandle(stderr_pipe.write);
                CloseHandle(restricted_tok);
            }
            return Err(SandboxError::SpawnFailed(format!(
                "UpdateProcThreadAttribute failed for RestrictedTokenFallback: {err}"
            )));
        }

        let clean_env = build_clean_env(policy, tool_path_entries);
        let env_block = build_unicode_env_block(&clean_env);
        let exe_wide = to_wide_null(exe_canon.as_os_str());
        let mut cmd_parts = vec![quote_win32_arg(&exe_canon.to_string_lossy())];
        for a in args {
            cmd_parts.push(quote_win32_arg(a));
        }
        let cmd_str = cmd_parts.join(" ");
        let mut cmd_wide = str_to_wide_null(&cmd_str);
        let cwd_wide = to_wide_null(scratch_canon.as_os_str());
        let mut desktop_wide_override = build_sandbox_desktop_override_wide();

        let mut si_ex: STARTUPINFOEXW = unsafe { std::mem::zeroed() };
        si_ex.StartupInfo.cb = std::mem::size_of::<STARTUPINFOEXW>() as u32;
        si_ex.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        si_ex.StartupInfo.hStdInput = stdin_pipe.read;
        si_ex.StartupInfo.hStdOutput = stdout_pipe.write;
        si_ex.StartupInfo.hStdError = stderr_pipe.write;
        if let Some(ref mut desk) = desktop_wide_override {
            si_ex.StartupInfo.lpDesktop = desk.as_mut_ptr();
        }
        si_ex.lpAttributeList = attr_list;

        const DETACHED_PROCESS_FLAG: u32 = 0x0000_0008;
        let mut pi: PROCESS_INFORMATION = unsafe { std::mem::zeroed() };
        let creation_flags = EXTENDED_STARTUPINFO_PRESENT
            | CREATE_UNICODE_ENVIRONMENT
            | DETACHED_PROCESS_FLAG
            | BELOW_NORMAL_PRIORITY_CLASS
            | CREATE_SUSPENDED;

        let spawn_ok = unsafe {
            CreateProcessAsUserW(
                restricted_tok,
                exe_wide.as_ptr(),
                cmd_wide.as_mut_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
                creation_flags,
                env_block.as_ptr() as *const _,
                cwd_wide.as_ptr(),
                &si_ex.StartupInfo,
                &mut pi,
            )
        };
        let spawn_err = if spawn_ok == 0 {
            Some(std::io::Error::last_os_error())
        } else {
            None
        };

        unsafe {
            DeleteProcThreadAttributeList(attr_list);
            CloseHandle(restricted_tok);
            CloseHandle(stdin_pipe.read);
            CloseHandle(stdout_pipe.write);
            CloseHandle(stderr_pipe.write);
        }

        if let Some(err) = spawn_err {
            unsafe {
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stderr_pipe.read);
            }
            return Err(SandboxError::SpawnFailed(format!(
                "CreateProcessAsUserW (RestrictedTokenFallback) failed: {err}"
            )));
        }

        let mut in_job: BOOL = 0;
        let check_ok = unsafe { IsProcessInJob(pi.hProcess, job.raw_handle(), &mut in_job) };
        if (check_ok == 0 || in_job == 0)
            && unsafe { AssignProcessToJobObject(job.raw_handle(), pi.hProcess) } == 0
        {
            unsafe {
                TerminateProcess(pi.hProcess, 1);
                WaitForSingleObject(pi.hProcess, 2000);
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stderr_pipe.read);
            }
            return Err(SandboxError::JobObjectSetup(
                "RestrictedTokenFallback child not attached to Job Object".to_string(),
            ));
        }

        if unsafe { ResumeThread(pi.hThread) } == u32::MAX {
            let err = std::io::Error::last_os_error();
            unsafe {
                TerminateProcess(pi.hProcess, 1);
                WaitForSingleObject(pi.hProcess, 2000);
                CloseHandle(pi.hThread);
                CloseHandle(pi.hProcess);
                CloseHandle(stdin_pipe.write);
                CloseHandle(stdout_pipe.read);
                CloseHandle(stderr_pipe.read);
            }
            return Err(SandboxError::SpawnFailed(format!(
                "ResumeThread (RestrictedTokenFallback) failed: {err}"
            )));
        }
        unsafe { CloseHandle(pi.hThread) };

        let (granted_paths, low_integrity_paths) = acl_guard.disarm();
        Ok(Self {
            pid: pi.dwProcessId,
            process_handle: pi.hProcess,
            stdin: Some(unsafe { File::from_raw_handle(stdin_pipe.write as _) }),
            stdout: Some(unsafe { File::from_raw_handle(stdout_pipe.read as _) }),
            stderr: Some(unsafe { File::from_raw_handle(stderr_pipe.read as _) }),
            job: Some(job),
            app_container_sid: job_sid.into_raw(),
            sid_is_local_alloc: true,
            sid_string: job_sid_str,
            profile_name: String::new(),
            granted_paths,
            low_integrity_paths,
            journal_path,
            lpac_applied: false,
            netguard_lease: Some(netguard_lease),
            cleaned: false,
        })
    }
}

impl Drop for SandboxedChild {
    fn drop(&mut self) {
        let _ = self.cleanup_inner();
    }
}

pub fn last_os_error_code() -> u32 {
    unsafe { GetLastError() }
}

/// Returns `true` if the current process runs with an elevated (Administrator) token.
/// User tool installation MUST remain non-elevated under ADR-001 Amendment 1 §3.
pub fn current_process_is_elevated() -> bool {
    let mut token: HANDLE = std::ptr::null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0
        || token.is_null()
    {
        return false;
    }
    let mut elev = TOKEN_ELEVATION { TokenIsElevated: 0 };
    let mut ret_len: u32 = 0;
    let ok = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            &mut elev as *mut _ as *mut _,
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        )
    };
    unsafe { CloseHandle(token) };
    ok != 0 && elev.TokenIsElevated != 0
}

/// Clears `SE_DACL_PROTECTED` inheritance blocks across an installed tool directory tree
/// (without crossing reparse points/symlinks) so `AppContainerZeroCap` RX ACEs propagate
/// cleanly to files extracted from `0o700` temp directories (e.g. Python 3.14 `pip` wheels).
pub fn strip_protected_dacl_tree(root: &Path) -> Result<usize, SandboxError> {
    fn walk_clear(path: &Path, depth: usize, updated: &mut usize) -> Result<(), SandboxError> {
        if depth > 64 {
            return Err(SandboxError::UnsafePath {
                path: path.to_path_buf(),
                reason: "Tool install tree exceeded recursion depth limit (64)".to_string(),
            });
        }
        if crate::path_safety::is_reparse_or_symlink(path)? {
            return Err(SandboxError::ReparsePointDetected(path.to_path_buf()));
        }
        let meta = std::fs::symlink_metadata(path).map_err(|e| SandboxError::UnsafePath {
            path: path.to_path_buf(),
            reason: e.to_string(),
        })?;
        let mut wide = to_wide_null(path.as_os_str());
        let mut old_dacl: *mut ACL = std::ptr::null_mut();
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        let gres = unsafe {
            GetNamedSecurityInfoW(
                wide.as_ptr(),
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut old_dacl,
                std::ptr::null_mut(),
                &mut sd,
            )
        };
        if gres == ERROR_SUCCESS {
            let sres = unsafe {
                SetNamedSecurityInfoW(
                    wide.as_mut_ptr(),
                    SE_FILE_OBJECT,
                    DACL_SECURITY_INFORMATION | UNPROTECTED_DACL_SECURITY_INFORMATION,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    old_dacl,
                    std::ptr::null_mut(),
                )
            };
            if !sd.is_null() {
                unsafe { LocalFree(sd as HLOCAL) };
            }
            if sres != ERROR_SUCCESS {
                return Err(SandboxError::DaclMutation {
                    path: path.to_path_buf(),
                    detail: format!(
                        "SetNamedSecurityInfoW(UNPROTECTED_DACL) failed with Win32 error {sres}"
                    ),
                });
            }
            *updated += 1;
        }
        if meta.is_dir() {
            let entries = std::fs::read_dir(path).map_err(|e| SandboxError::UnsafePath {
                path: path.to_path_buf(),
                reason: e.to_string(),
            })?;
            for entry in entries {
                let entry = entry.map_err(|e| SandboxError::UnsafePath {
                    path: path.to_path_buf(),
                    reason: e.to_string(),
                })?;
                walk_clear(&entry.path(), depth + 1, updated)?;
            }
        }
        Ok(())
    }

    ensure_not_protected_grant_target(root)?;
    let _guard = ACL_MUTEX
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let mut count = 0usize;
    walk_clear(root, 0, &mut count)?;
    Ok(count)
}

/// Resolves an explicit `WinSta0\Default` desktop override when the parent process
/// inherited a non-`Default` custom `WinSta0` desktop (e.g. an automated headless
/// runner's `exebox-*` desktop) where AppContainer `user32.dll`/`gdi32.dll`
/// initialization would fail with `0xC0000142`. Standard interactive desktops
/// (`WinSta0\Default`) and non-interactive service window stations return `None`.
fn resolve_sandbox_desktop_override_for_name(parent_desktop: Option<&str>) -> Option<&'static str> {
    let raw = parent_desktop?.trim();
    if raw.is_empty() {
        return None;
    }
    let lower = raw.to_ascii_lowercase();
    if (!lower.contains('\\') && lower != "default")
        || (lower.starts_with("winsta0\\") && lower != "winsta0\\default")
    {
        return Some("WinSta0\\Default");
    }
    None
}

fn current_process_desktop_name() -> Option<String> {
    let mut si: STARTUPINFOW = unsafe { std::mem::zeroed() };
    si.cb = std::mem::size_of::<STARTUPINFOW>() as u32;
    unsafe { GetStartupInfoW(&mut si) };
    if si.lpDesktop.is_null() {
        return None;
    }
    let mut len = 0usize;
    unsafe {
        while *si.lpDesktop.add(len) != 0 && len < 1024 {
            len += 1;
        }
        let slice = std::slice::from_raw_parts(si.lpDesktop, len);
        Some(String::from_utf16_lossy(slice))
    }
}

fn build_sandbox_desktop_override_wide() -> Option<Vec<u16>> {
    let current = current_process_desktop_name();
    resolve_sandbox_desktop_override_for_name(current.as_deref()).map(str_to_wide_null)
}

#[cfg(test)]
mod tests {
    use super::resolve_sandbox_desktop_override_for_name;

    #[test]
    fn desktop_override_only_targets_custom_winsta0_desktops() {
        assert_eq!(resolve_sandbox_desktop_override_for_name(None), None);
        assert_eq!(resolve_sandbox_desktop_override_for_name(Some("")), None);
        assert_eq!(
            resolve_sandbox_desktop_override_for_name(Some("WinSta0\\Default")),
            None
        );
        assert_eq!(
            resolve_sandbox_desktop_override_for_name(Some("Default")),
            None
        );
        assert_eq!(
            resolve_sandbox_desktop_override_for_name(Some("Service-0x0-3e7$\\Default")),
            None
        );
        assert_eq!(
            resolve_sandbox_desktop_override_for_name(Some("exebox-TTS2GYT3RDCDW3YXWW4LA25HDN")),
            Some("WinSta0\\Default")
        );
        assert_eq!(
            resolve_sandbox_desktop_override_for_name(Some("WinSta0\\exebox-test")),
            Some("WinSta0\\Default")
        );
    }
}
