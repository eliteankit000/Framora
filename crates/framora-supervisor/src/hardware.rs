use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub os: &'static str,
    pub arch: &'static str,
    pub logical_cpus: usize,
    pub max_heavy_workers: usize,
    pub max_concurrent_gpu_jobs: usize,
    pub note: &'static str,
}

/// Conservative hardware profile avoiding UI stalls or GPU contention on low-spec hosts
/// (e.g., 2C/2T Athlon Silver 3050U / 9.9 GB RAM dev laptop).
pub fn detect_hardware_profile() -> HardwareProfile {
    let logical_cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    let max_heavy_workers = if logical_cpus <= 4 { 1 } else { 2 };
    HardwareProfile {
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        logical_cpus,
        max_heavy_workers,
        max_concurrent_gpu_jobs: 1, // Never let Blender & WebGL Chromium fight for the GPU
        note: "GPU driver/encoder probe populated dynamically by framora-media in Phase 4",
    }
}
