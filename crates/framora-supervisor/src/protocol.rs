use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const WORKER_PROTOCOL_VERSION: u32 = 1;
pub const MAX_PROTOCOL_LINE_BYTES: usize = 1_048_576; // 1 MiB guard

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkerLimits {
    pub max_memory_mb: u64,
    pub max_processes: u32,
    pub timeout_ms: u64,
    pub allow_network: bool,
    pub allow_gpu: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum HostMessage {
    #[serde(rename = "job.start", rename_all = "camelCase")]
    JobStart {
        protocol_version: u32,
        job_id: String,
        node_id: String,
        scratch_dir: String,
        inputs: Value,
        config: Value,
        limits: WorkerLimits,
    },
    #[serde(rename = "job.cancel", rename_all = "camelCase")]
    JobCancel { job_id: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum WorkerMessage {
    #[serde(rename = "progress", rename_all = "camelCase")]
    Progress {
        job_id: String,
        phase: String,
        current: u64,
        total: u64,
        pct: f64,
        #[serde(default)]
        eta_ms: Option<u64>,
    },
    #[serde(rename = "log", rename_all = "camelCase")]
    Log {
        job_id: String,
        level: String,
        message: String,
    },
    #[serde(rename = "artifact", rename_all = "camelCase")]
    Artifact {
        job_id: String,
        path: String,
        sha256: String,
        bytes: u64,
        kind: String,
    },
    #[serde(rename = "job.done", rename_all = "camelCase")]
    JobDone {
        job_id: String,
        status: String,
        metrics: Value,
    },
    #[serde(rename = "job.error", rename_all = "camelCase")]
    JobError {
        job_id: String,
        code: String,
        message: String,
        retryable: bool,
    },
}

pub fn parse_worker_line(line: &str) -> Result<WorkerMessage, String> {
    if line.len() > MAX_PROTOCOL_LINE_BYTES {
        return Err("Worker protocol line exceeded 1 MiB limit".to_string());
    }
    serde_json::from_str::<WorkerMessage>(line)
        .map_err(|e| format!("Invalid worker JSONL frame: {e}"))
}
