use serde::{Deserialize, Serialize};

pub const MANDATORY_C3_CHECKS: &[&str] = &[
    "video_stream_present",
    "resolution_match",
    "frame_rate_match",
    "pix_fmt_yuv420p",
    "duration_within_tolerance",
    "not_all_black",
    "non_empty_file",
    "full_decode_pass",
    "audio_stream_present",
    "no_severe_clipping",
];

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
    #[serde(default)]
    pub fps: Option<f64>,
    pub video_codec: String,
    pub audio_codec: Option<String>,
    pub pix_fmt: String,
    #[serde(default)]
    pub full_decode_pass: bool,
    pub integrated_lufs: Option<f64>,
    pub true_peak_dbtp: Option<f64>,
    pub black_intervals: Vec<IntervalSec>,
    pub freeze_intervals: Vec<IntervalSec>,
    pub checks: Vec<QaCheck>,
}

impl QaReport {
    /// Enforces fail-closed QA: any failed mandatory check or missing full decode forces `overall_pass = false`.
    pub fn evaluate(mut self) -> Self {
        self.overall_pass =
            self.full_decode_pass && !self.checks.is_empty() && self.checks.iter().all(|c| c.pass);
        self
    }

    pub fn has_check(&self, key: &str) -> bool {
        self.checks.iter().any(|c| c.key == key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluate_fails_closed_if_full_decode_or_any_check_fails() {
        let base = QaReport {
            overall_pass: true,
            sha256: "abc".into(),
            file_size_bytes: 4096,
            duration_sec: 1.5,
            width: 540,
            height: 960,
            fps: Some(30.0),
            video_codec: "h264".into(),
            audio_codec: Some("aac".into()),
            pix_fmt: "yuv420p".into(),
            full_decode_pass: true,
            integrated_lufs: Some(-14.0),
            true_peak_dbtp: Some(-1.0),
            black_intervals: vec![],
            freeze_intervals: vec![],
            checks: vec![
                QaCheck {
                    key: "video_stream_present".into(),
                    pass: true,
                    detail: "h264".into(),
                },
                QaCheck {
                    key: "frame_rate_match".into(),
                    pass: true,
                    detail: "30.00".into(),
                },
            ],
        };
        assert!(base.clone().evaluate().overall_pass);

        let mut no_decode = base.clone();
        no_decode.full_decode_pass = false;
        assert!(!no_decode.evaluate().overall_pass);

        let mut bad_fps = base;
        bad_fps.checks[1].pass = false;
        assert!(!bad_fps.evaluate().overall_pass);
    }
}
