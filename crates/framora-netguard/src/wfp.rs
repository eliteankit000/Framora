//! Dynamic Windows Filtering Platform (WFP) egress & inbound blocker via `fwpuclnt.dll`.
//!
//! Uses `FWPM_SESSION_FLAG_DYNAMIC` so the Base Filtering Engine (BFE) automatically removes
//! every provider, sublayer, and filter if the helper service stops or crashes.
//! Uses `FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT` + sublayer weight `0xFFFF` across IPv4/IPv6
//! `ALE_RESOURCE_ASSIGNMENT` (synchronous TCP/UDP socket bind/port-allocation block),
//! `ALE_AUTH_CONNECT` (outbound TCP/UDP/DNS incl. loopback/LAN/internet), and
//! `ALE_AUTH_RECV_ACCEPT` (inbound/accept) keyed by canonical executable path (`FWPM_CONDITION_ALE_APP_ID`).

use crate::protocol::NetGuardError;
use std::ffi::{c_void, OsStr};
use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;
use uuid::Uuid;

const ERROR_SUCCESS: u32 = 0;
const RPC_C_AUTHN_DEFAULT: u32 = 0xFFFF_FFFF;
const FWPM_SESSION_FLAG_DYNAMIC: u32 = 0x0000_0001;
const FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT: u32 = 0x0000_0008;
const FWP_ACTION_BLOCK: u32 = 0x0000_1001;
const FWP_EMPTY: u32 = 0;
const FWP_UINT8: u32 = 1;
const FWP_BYTE_BLOB_TYPE: u32 = 12;
const FWP_MATCH_EQUAL: u32 = 0;

#[repr(C)]
#[derive(Clone, Copy)]
struct Guid {
    data1: u32,
    data2: u16,
    data3: u16,
    data4: [u8; 8],
}

impl Guid {
    const ZERO: Self = Self {
        data1: 0,
        data2: 0,
        data3: 0,
        data4: [0; 8],
    };

    fn from_uuid(u: Uuid) -> Self {
        let (d1, d2, d3, d4) = u.as_fields();
        Self {
            data1: d1,
            data2: d2,
            data3: d3,
            data4: *d4,
        }
    }

    fn random() -> Self {
        Self::from_uuid(Uuid::new_v4())
    }
}

// Official Microsoft WFP GUIDs (fwpmu.h / fwpmtypes.h)
const FWPM_LAYER_ALE_RESOURCE_ASSIGNMENT_V4: Guid = Guid {
    data1: 0x1247_d66d,
    data2: 0x0b60,
    data3: 0x4a15,
    data4: [0x8d, 0x44, 0x71, 0x55, 0xd0, 0xf5, 0x3a, 0x0c],
};
const FWPM_LAYER_ALE_RESOURCE_ASSIGNMENT_V6: Guid = Guid {
    data1: 0x55a6_50e1,
    data2: 0x5f0a,
    data3: 0x4eca,
    data4: [0xa6, 0x53, 0x88, 0xf5, 0x3b, 0x26, 0xaa, 0x8c],
};
const FWPM_LAYER_ALE_AUTH_CONNECT_V4: Guid = Guid {
    data1: 0xc38d_57d1,
    data2: 0x05a7,
    data3: 0x4c33,
    data4: [0x90, 0x4f, 0x7f, 0xbc, 0xee, 0xe6, 0x0e, 0x82],
};
const FWPM_LAYER_ALE_AUTH_CONNECT_V6: Guid = Guid {
    data1: 0x4a72_393b,
    data2: 0x319f,
    data3: 0x44bc,
    data4: [0x84, 0xc3, 0xba, 0x54, 0xdc, 0xb3, 0xb6, 0xb4],
};
const FWPM_LAYER_ALE_AUTH_RECV_ACCEPT_V4: Guid = Guid {
    data1: 0xe1cd_9fe7,
    data2: 0xf4b5,
    data3: 0x4273,
    data4: [0x96, 0xc0, 0x59, 0x2e, 0x48, 0x7b, 0x86, 0x50],
};
const FWPM_LAYER_ALE_AUTH_RECV_ACCEPT_V6: Guid = Guid {
    data1: 0xa3b4_2c97,
    data2: 0x9f04,
    data3: 0x4672,
    data4: [0xb8, 0x7e, 0xce, 0xe9, 0xc4, 0x83, 0x25, 0x7f],
};
const FWPM_CONDITION_ALE_APP_ID: Guid = Guid {
    data1: 0xd78e_1e87,
    data2: 0x8644,
    data3: 0x4ea5,
    data4: [0x94, 0x37, 0xd8, 0x09, 0xec, 0xef, 0xc9, 0x71],
};

// Fixed deterministic GUIDs owned by FRAMORA NetGuard
const FRAMORA_PROVIDER_GUID: Guid = Guid {
    data1: 0x6f72_616d,
    data2: 0x6f72,
    data3: 0x4100,
    data4: [0x90, 0x01, 0x46, 0x52, 0x41, 0x4d, 0x00, 0x01],
};
const FRAMORA_SUBLAYER_GUID: Guid = Guid {
    data1: 0x6f72_616d,
    data2: 0x6f72,
    data3: 0x4100,
    data4: [0x90, 0x01, 0x46, 0x52, 0x41, 0x4d, 0x00, 0x02],
};

#[repr(C)]
struct FwpmDisplayData0 {
    name: *mut u16,
    description: *mut u16,
}

#[repr(C)]
struct FwpByteBlob {
    size: u32,
    data: *mut u8,
}

#[repr(C)]
struct FwpmSession0 {
    session_key: Guid,
    display_data: FwpmDisplayData0,
    flags: u32,
    txn_wait_timeout_in_msec: u32,
    process_id: u32,
    sid: *mut c_void,
    username: *mut u16,
    kernel_mode: i32,
}

#[repr(C)]
struct FwpmProvider0 {
    provider_key: Guid,
    display_data: FwpmDisplayData0,
    flags: u32,
    provider_data: FwpByteBlob,
    service_name: *mut u16,
}

#[repr(C)]
struct FwpmSublayer0 {
    sub_layer_key: Guid,
    display_data: FwpmDisplayData0,
    flags: u32,
    provider_key: *mut Guid,
    provider_data: FwpByteBlob,
    weight: u16,
}

#[repr(C)]
struct FwpValue0 {
    value_type: u32,
    payload: u64,
}

#[repr(C)]
struct FwpConditionValue0 {
    value_type: u32,
    payload: u64,
}

#[repr(C)]
struct FwpmFilterCondition0 {
    field_key: Guid,
    match_type: u32,
    condition_value: FwpConditionValue0,
}

#[repr(C)]
struct FwpmAction0 {
    action_type: u32,
    filter_type: Guid,
}

#[repr(C)]
struct FwpmFilter0 {
    filter_key: Guid,
    display_data: FwpmDisplayData0,
    flags: u32,
    provider_key: *mut Guid,
    provider_data: FwpByteBlob,
    layer_key: Guid,
    sub_layer_key: Guid,
    weight: FwpValue0,
    num_filter_conditions: u32,
    filter_condition: *mut FwpmFilterCondition0,
    action: FwpmAction0,
    raw_context_or_provider_context: Guid,
    reserved: *mut Guid,
    filter_id: u64,
    effective_weight: FwpValue0,
}

#[link(name = "fwpuclnt")]
extern "system" {
    fn FwpmEngineOpen0(
        server_name: *const u16,
        authn_service: u32,
        auth_identity: *const c_void,
        session: *const FwpmSession0,
        engine_handle: *mut *mut c_void,
    ) -> u32;
    fn FwpmEngineClose0(engine_handle: *mut c_void) -> u32;
    fn FwpmProviderAdd0(
        engine_handle: *mut c_void,
        provider: *const FwpmProvider0,
        sd: *const c_void,
    ) -> u32;
    fn FwpmSubLayerAdd0(
        engine_handle: *mut c_void,
        sub_layer: *const FwpmSublayer0,
        sd: *const c_void,
    ) -> u32;
    fn FwpmFilterAdd0(
        engine_handle: *mut c_void,
        filter: *const FwpmFilter0,
        sd: *const c_void,
        id: *mut u64,
    ) -> u32;
    fn FwpmFilterGetById0(
        engine_handle: *mut c_void,
        id: u64,
        filter: *mut *mut FwpmFilter0,
    ) -> u32;
    fn FwpmFilterDeleteById0(engine_handle: *mut c_void, id: u64) -> u32;
    fn FwpmGetAppIdFromFileName0(file_name: *const u16, app_id: *mut *mut FwpByteBlob) -> u32;
    fn FwpmFreeMemory0(p: *mut *mut c_void);
}

fn to_wide_null(s: &str) -> Vec<u16> {
    OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

pub struct WfpDynamicSession {
    engine: *mut c_void,
}

unsafe impl Send for WfpDynamicSession {}

impl WfpDynamicSession {
    pub fn open() -> Result<Self, NetGuardError> {
        let mut name = to_wide_null("FRAMORA NetGuard Dynamic Session");
        let mut desc = to_wide_null("Single-purpose Chromium worker egress blocker");
        let session = FwpmSession0 {
            session_key: Guid::random(),
            display_data: FwpmDisplayData0 {
                name: name.as_mut_ptr(),
                description: desc.as_mut_ptr(),
            },
            flags: FWPM_SESSION_FLAG_DYNAMIC,
            txn_wait_timeout_in_msec: 5000,
            process_id: 0,
            sid: std::ptr::null_mut(),
            username: std::ptr::null_mut(),
            kernel_mode: 0,
        };
        let mut engine: *mut c_void = std::ptr::null_mut();
        let rc = unsafe {
            FwpmEngineOpen0(
                std::ptr::null(),
                RPC_C_AUTHN_DEFAULT,
                std::ptr::null(),
                &session,
                &mut engine,
            )
        };
        if rc != ERROR_SUCCESS || engine.is_null() {
            return Err(NetGuardError::WfpError(format!(
                "FwpmEngineOpen0 failed: 0x{rc:08X} (requires Admin/SYSTEM inside VM)"
            )));
        }

        let mut p_name = to_wide_null("FRAMORA NetGuard");
        let mut p_desc = to_wide_null("Single-purpose WFP provider for Chromium sandbox isolation");
        let provider = FwpmProvider0 {
            provider_key: FRAMORA_PROVIDER_GUID,
            display_data: FwpmDisplayData0 {
                name: p_name.as_mut_ptr(),
                description: p_desc.as_mut_ptr(),
            },
            flags: 0,
            provider_data: FwpByteBlob {
                size: 0,
                data: std::ptr::null_mut(),
            },
            service_name: std::ptr::null_mut(),
        };
        let prc = unsafe { FwpmProviderAdd0(engine, &provider, std::ptr::null()) };
        if prc != ERROR_SUCCESS {
            unsafe {
                let _ = FwpmEngineClose0(engine);
            }
            return Err(NetGuardError::WfpError(format!(
                "FwpmProviderAdd0 failed: 0x{prc:08X}"
            )));
        }

        let mut s_name = to_wide_null("FRAMORA NetGuard Block Sublayer");
        let mut s_desc = to_wide_null("High-weight sublayer blocking sandboxed Chromium traffic");
        let mut prov_key = FRAMORA_PROVIDER_GUID;
        let sublayer = FwpmSublayer0 {
            sub_layer_key: FRAMORA_SUBLAYER_GUID,
            display_data: FwpmDisplayData0 {
                name: s_name.as_mut_ptr(),
                description: s_desc.as_mut_ptr(),
            },
            flags: 0,
            provider_key: &mut prov_key,
            provider_data: FwpByteBlob {
                size: 0,
                data: std::ptr::null_mut(),
            },
            weight: 0xFFFF,
        };
        let src = unsafe { FwpmSubLayerAdd0(engine, &sublayer, std::ptr::null()) };
        if src != ERROR_SUCCESS {
            unsafe {
                let _ = FwpmEngineClose0(engine);
            }
            return Err(NetGuardError::WfpError(format!(
                "FwpmSubLayerAdd0 failed: 0x{src:08X}"
            )));
        }

        Ok(Self { engine })
    }

    /// Blocks outbound & inbound IPv4/IPv6 (TCP, UDP, DNS, loopback, LAN, internet) for `exe_paths`.
    /// Verifies each filter via `FwpmFilterGetById0` and rolls back all added filters on any error.
    pub fn block_executables(
        &self,
        job_id: &str,
        exe_paths: &[PathBuf],
    ) -> Result<Vec<u64>, NetGuardError> {
        let mut filter_ids: Vec<u64> = Vec::new();
        let layers = [
            ("bind_v4", FWPM_LAYER_ALE_RESOURCE_ASSIGNMENT_V4),
            ("bind_v6", FWPM_LAYER_ALE_RESOURCE_ASSIGNMENT_V6),
            ("connect_v4", FWPM_LAYER_ALE_AUTH_CONNECT_V4),
            ("connect_v6", FWPM_LAYER_ALE_AUTH_CONNECT_V6),
            ("recv_v4", FWPM_LAYER_ALE_AUTH_RECV_ACCEPT_V4),
            ("recv_v6", FWPM_LAYER_ALE_AUTH_RECV_ACCEPT_V6),
        ];

        for exe in exe_paths {
            let exe_str = exe.to_string_lossy();
            let exe_w = to_wide_null(&exe_str);
            let mut app_id: *mut FwpByteBlob = std::ptr::null_mut();
            let arc = unsafe { FwpmGetAppIdFromFileName0(exe_w.as_ptr(), &mut app_id) };
            if arc != ERROR_SUCCESS || app_id.is_null() {
                self.remove_filters(&filter_ids);
                return Err(NetGuardError::WfpError(format!(
                    "FwpmGetAppIdFromFileName0({}) failed: 0x{arc:08X}",
                    exe.display()
                )));
            }

            for (label, layer_key) in layers {
                let mut f_name = to_wide_null(&format!("FRAMORA Block {job_id} {label}"));
                let mut f_desc = to_wide_null("Temporary dynamic block for sandboxed Chromium job");
                let mut prov_key = FRAMORA_PROVIDER_GUID;
                let mut cond = FwpmFilterCondition0 {
                    field_key: FWPM_CONDITION_ALE_APP_ID,
                    match_type: FWP_MATCH_EQUAL,
                    condition_value: FwpConditionValue0 {
                        value_type: FWP_BYTE_BLOB_TYPE,
                        payload: app_id as u64,
                    },
                };
                let filter = FwpmFilter0 {
                    filter_key: Guid::random(),
                    display_data: FwpmDisplayData0 {
                        name: f_name.as_mut_ptr(),
                        description: f_desc.as_mut_ptr(),
                    },
                    flags: FWPM_FILTER_FLAG_CLEAR_ACTION_RIGHT,
                    provider_key: &mut prov_key,
                    provider_data: FwpByteBlob {
                        size: 0,
                        data: std::ptr::null_mut(),
                    },
                    layer_key,
                    sub_layer_key: FRAMORA_SUBLAYER_GUID,
                    weight: FwpValue0 {
                        value_type: FWP_UINT8,
                        payload: 15,
                    },
                    num_filter_conditions: 1,
                    filter_condition: &mut cond,
                    action: FwpmAction0 {
                        action_type: FWP_ACTION_BLOCK,
                        filter_type: Guid::ZERO,
                    },
                    raw_context_or_provider_context: Guid::ZERO,
                    reserved: std::ptr::null_mut(),
                    filter_id: 0,
                    effective_weight: FwpValue0 {
                        value_type: FWP_EMPTY,
                        payload: 0,
                    },
                };
                let mut id: u64 = 0;
                let frc =
                    unsafe { FwpmFilterAdd0(self.engine, &filter, std::ptr::null(), &mut id) };
                if frc != ERROR_SUCCESS || id == 0 {
                    unsafe {
                        let mut p = app_id as *mut c_void;
                        FwpmFreeMemory0(&mut p);
                    }
                    self.remove_filters(&filter_ids);
                    return Err(NetGuardError::WfpError(format!(
                        "FwpmFilterAdd0({label}) failed: 0x{frc:08X}"
                    )));
                }

                // Verify kernel actually holds the filter before returning success.
                let mut verified: *mut FwpmFilter0 = std::ptr::null_mut();
                let vrc = unsafe { FwpmFilterGetById0(self.engine, id, &mut verified) };
                if vrc != ERROR_SUCCESS || verified.is_null() {
                    let _ = unsafe { FwpmFilterDeleteById0(self.engine, id) };
                    unsafe {
                        let mut p = app_id as *mut c_void;
                        FwpmFreeMemory0(&mut p);
                    }
                    self.remove_filters(&filter_ids);
                    return Err(NetGuardError::WfpError(format!(
                        "FwpmFilterGetById0({label}) verify failed: 0x{vrc:08X}"
                    )));
                }
                unsafe {
                    let mut p = verified as *mut c_void;
                    FwpmFreeMemory0(&mut p);
                }
                filter_ids.push(id);
            }

            unsafe {
                let mut p = app_id as *mut c_void;
                FwpmFreeMemory0(&mut p);
            }
        }

        Ok(filter_ids)
    }

    pub fn remove_filters(&self, filter_ids: &[u64]) {
        for &id in filter_ids {
            unsafe {
                let _ = FwpmFilterDeleteById0(self.engine, id);
            }
        }
    }
}

impl Drop for WfpDynamicSession {
    fn drop(&mut self) {
        if !self.engine.is_null() {
            unsafe {
                let _ = FwpmEngineClose0(self.engine);
            }
            self.engine = std::ptr::null_mut();
        }
    }
}
