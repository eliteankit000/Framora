use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub os: String,
    pub arch: String,
    pub logical_cpus: usize,
    pub total_ram_mb: u64,
    pub available_ram_mb: u64,
    pub recommended_threads: u32,
    pub max_heavy_workers: usize,
    pub max_concurrent_gpu_jobs: usize,
    pub note: String,
}

#[cfg(windows)]
fn query_ram_mb() -> (u64, u64) {
    #[repr(C)]
    #[allow(non_snake_case)]
    struct MemoryStatusEx {
        dwLength: u32,
        dwMemoryLoad: u32,
        ullTotalPhys: u64,
        ullAvailPhys: u64,
        ullTotalPageFile: u64,
        ullAvailPageFile: u64,
        ullTotalVirtual: u64,
        ullAvailVirtual: u64,
        ullAvailExtendedVirtual: u64,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
    }

    let mut ms = MemoryStatusEx {
        dwLength: std::mem::size_of::<MemoryStatusEx>() as u32,
        dwMemoryLoad: 0,
        ullTotalPhys: 0,
        ullAvailPhys: 0,
        ullTotalPageFile: 0,
        ullAvailPageFile: 0,
        ullTotalVirtual: 0,
        ullAvailVirtual: 0,
        ullAvailExtendedVirtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut ms) };
    if ok != 0 {
        (
            ms.ullTotalPhys / (1024 * 1024),
            ms.ullAvailPhys / (1024 * 1024),
        )
    } else {
        (0, 0)
    }
}

#[cfg(not(windows))]
fn query_ram_mb() -> (u64, u64) {
    (0, 0)
}

/// Hardware profile tuned to avoid UI stalls or GPU contention on low-spec hosts
/// (e.g., 2C/2T / ~10 GB RAM dev machines) and scale safely on higher-core systems.
pub fn detect_hardware_profile() -> HardwareProfile {
    let logical_cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    let (total_ram_mb, available_ram_mb) = query_ram_mb();
    let constrained_ram = total_ram_mb > 0 && total_ram_mb <= 10_240;
    let max_heavy_workers = if logical_cpus <= 4 || constrained_ram {
        1
    } else {
        2
    };
    let recommended_threads = if logical_cpus <= 2 {
        2
    } else if constrained_ram {
        (logical_cpus as u32).min(4)
    } else {
        (logical_cpus as u32).min(8)
    };
    HardwareProfile {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        logical_cpus,
        total_ram_mb,
        available_ram_mb,
        recommended_threads,
        max_heavy_workers,
        max_concurrent_gpu_jobs: 1, // Never let heavy GPU jobs contend concurrently
        note: "Physical RAM + CPU topology measured; pair with EngineRegistry inside-sandbox GPU/CPU probe"
            .to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hardware_profile_has_valid_bounds() {
        let hp = detect_hardware_profile();
        assert!(hp.logical_cpus >= 1);
        assert!(hp.recommended_threads >= 1);
        assert!(hp.max_heavy_workers >= 1);
        assert_eq!(hp.max_concurrent_gpu_jobs, 1);
        if cfg!(windows) {
            assert!(hp.total_ram_mb > 1024);
        }
    }
}
