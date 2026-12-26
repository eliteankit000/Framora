use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IntervalSec {
    pub start_sec: f64,
    pub end_sec: f64,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QaCheck {
    pub key: String,
    pub pass: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QaReport {
    pub overall_pass: bool,
    pub sha256: String,
    pub file_size_bytes: u64,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub video_codec: String,
    pub audio_codec: Option<String>,
    pub pix_fmt: String,
    pub integrated_lufs: Option<f64>,
    pub true_peak_dbtp: Option<f64>,
    pub black_intervals: Vec<IntervalSec>,
    pub freeze_intervals: Vec<IntervalSec>,
    pub checks: Vec<QaCheck>,
}

impl QaReport {
    /// Enforces fail-closed QA: any failed mandatory check forces `overall_pass = false`.
    pub fn evaluate(mut self) -> Self {
        self.overall_pass = !self.checks.is_empty() && self.checks.iter().all(|c| c.pass);
        self
    }
}
