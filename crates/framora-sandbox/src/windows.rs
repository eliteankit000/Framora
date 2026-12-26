//! Windows native process-tree containment via Win32 Job Objects.
//!
//! Enforces:
//! - `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` (zero orphan child processes on cancel or crash)
//! - `JOB_OBJECT_LIMIT_ACTIVE_PROCESS` (blocks fork bombs)
//! - `JOB_OBJECT_LIMIT_JOB_MEMORY` (caps committed memory across the entire tree)
//! - `JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION`
//! - NO `BREAKAWAY_OK` / `SILENT_BREAKAWAY_OK`
//! - `CREATE_NO_WINDOW` (prevents flashing console windows on Windows)
//! - `BELOW_NORMAL_PRIORITY_CLASS` (keeps desktop UI responsive on low-core CPUs)

use crate::policy::SandboxPolicy;
use std::os::windows::io::AsRawHandle;
use std::process::Child;
use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_ACTIVE_PROCESS, JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION,
    JOB_OBJECT_LIMIT_JOB_MEMORY, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;
pub const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;

pub struct WindowsJobGuard {
    handle: HANDLE,
}

unsafe impl Send for WindowsJobGuard {}
unsafe impl Sync for WindowsJobGuard {}

impl WindowsJobGuard {
    pub fn create(policy: &SandboxPolicy) -> Result<Self, String> {
        policy.validate()?;
        let handle = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if handle.is_null() {
            return Err("CreateJobObjectW failed".to_string());
        }

        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            | JOB_OBJECT_LIMIT_ACTIVE_PROCESS
            | JOB_OBJECT_LIMIT_JOB_MEMORY
            | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
        info.BasicLimitInformation.ActiveProcessLimit = policy.max_processes;
        info.JobMemoryLimit = (policy.max_memory_mb as usize) * 1024 * 1024;

        let ok = unsafe {
            SetInformationJobObject(
                handle,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        if ok == 0 {
            unsafe { CloseHandle(handle) };
            return Err("SetInformationJobObject failed".to_string());
        }
        Ok(Self { handle })
    }

    pub fn assign(&self, child: &Child) -> Result<(), String> {
        let proc_handle = child.as_raw_handle() as HANDLE;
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
