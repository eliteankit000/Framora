use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EncoderCandidate {
    pub name: String,
    pub is_hardware: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncoderAttempt {
    pub encoder: String,
    pub is_hardware: bool,
    pub working_in_sandbox: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareEncoderProbeResult {
    pub os: String,
    pub available_in_build: Vec<String>,
    pub attempts: Vec<EncoderAttempt>,
    pub verified_working: Vec<EncoderCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedEncoderPlan {
    pub encoder: String,
    pub is_hardware: bool,
    pub fell_back_to_cpu: bool,
    pub fallback_reason: Option<String>,
}

/// Ordered H.264 encoder preference per OS — never selects Apple VideoToolbox on Windows.
pub fn ordered_h264_candidates(os: &str) -> Vec<EncoderCandidate> {
    match os {
        "windows" => vec![
            EncoderCandidate {
                name: "h264_nvenc".into(),
                is_hardware: true,
            },
            EncoderCandidate {
                name: "h264_qsv".into(),
                is_hardware: true,
            },
            EncoderCandidate {
                name: "h264_amf".into(),
                is_hardware: true,
            },
            EncoderCandidate {
                name: "libopenh264".into(),
                is_hardware: false,
            },
            EncoderCandidate {
                name: "libx264".into(),
                is_hardware: false,
            },
        ],
        "macos" => vec![
            EncoderCandidate {
                name: "h264_videotoolbox".into(),
                is_hardware: true,
            },
            EncoderCandidate {
                name: "libopenh264".into(),
                is_hardware: false,
            },
            EncoderCandidate {
                name: "libx264".into(),
                is_hardware: false,
            },
        ],
        _ => vec![
            EncoderCandidate {
                name: "h264_nvenc".into(),
                is_hardware: true,
            },
            EncoderCandidate {
                name: "h264_vaapi".into(),
                is_hardware: true,
            },
            EncoderCandidate {
                name: "libopenh264".into(),
                is_hardware: false,
            },
            EncoderCandidate {
                name: "libx264".into(),
                is_hardware: false,
            },
        ],
    }
}

/// Filters `ordered_h264_candidates(os)` to encoders advertised by `ffmpeg -encoders`.
pub fn parse_h264_encoders_from_ffmpeg_output(
    encoders_stdout: &str,
    os: &str,
) -> Vec<EncoderCandidate> {
    let available: Vec<String> = encoders_stdout
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            // Encoder rows look like: `V..... libx264 ...`
            if !trimmed.starts_with('V') {
                return None;
            }
            let mut parts = trimmed.split_whitespace();
            let flags = parts.next()?;
            let name = parts.next()?;
            if flags.len() == 6 {
                Some(name.to_string())
            } else {
                None
            }
        })
        .collect();
    ordered_h264_candidates(os)
        .into_iter()
        .filter(|cand| available.iter().any(|name| name == &cand.name))
        .collect()
}

/// Selects the best verified encoder from real inside-sandbox probes with deterministic CPU fallback.
/// Never silently picks an untested or non-working encoder.
pub fn select_render_encoder(
    probe: &HardwareEncoderProbeResult,
    allow_hardware: bool,
) -> Result<SelectedEncoderPlan, String> {
    if allow_hardware {
        if let Some(hw) = probe.verified_working.iter().find(|c| c.is_hardware) {
            return Ok(SelectedEncoderPlan {
                encoder: hw.name.clone(),
                is_hardware: true,
                fell_back_to_cpu: false,
                fallback_reason: None,
            });
        }
    }

    if let Some(cpu) = probe.verified_working.iter().find(|c| !c.is_hardware) {
        let failed_hw: Vec<String> = probe
            .attempts
            .iter()
            .filter(|a| a.is_hardware && !a.working_in_sandbox)
            .map(|a| format!("{}: {}", a.encoder, a.detail))
            .collect();
        let reason = if !allow_hardware {
            Some("Hardware encoding disabled by policy; using verified CPU encoder".to_string())
        } else if failed_hw.is_empty() {
            Some(
                "No hardware H.264 encoder available in FFmpeg build; using verified CPU encoder"
                    .to_string(),
            )
        } else {
            Some(format!(
                "Hardware encoder probe failed inside sandbox ({}); fell back cleanly to CPU encoder",
                failed_hw.join("; ")
            ))
        };
        return Ok(SelectedEncoderPlan {
            encoder: cpu.name.clone(),
            is_hardware: false,
            fell_back_to_cpu: allow_hardware,
            fallback_reason: reason,
        });
    }

    Err(format!(
        "NO_WORKING_H264_ENCODER: no H.264 encoder passed sandbox probe (attempts: {})",
        probe
            .attempts
            .iter()
            .map(|a| format!("{}={}", a.encoder, a.detail))
            .collect::<Vec<_>>()
            .join(", ")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ffmpeg_encoders_preserving_os_preference_order() {
        let raw = "Encoders:\n V....D h264_amf             AMD AMF H.264\n V....D libx264              libx264\n V....D h264_videotoolbox    Apple\n";
        let win = parse_h264_encoders_from_ffmpeg_output(raw, "windows");
        let names: Vec<&str> = win.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, vec!["h264_amf", "libx264"]);
    }

    #[test]
    fn selects_cpu_fallback_when_hardware_fails_and_errors_if_none_work() {
        let probe = HardwareEncoderProbeResult {
            os: "windows".into(),
            available_in_build: vec!["h264_amf".into(), "libx264".into()],
            attempts: vec![
                EncoderAttempt {
                    encoder: "h264_amf".into(),
                    is_hardware: true,
                    working_in_sandbox: false,
                    detail: "device init failed".into(),
                },
                EncoderAttempt {
                    encoder: "libx264".into(),
                    is_hardware: false,
                    working_in_sandbox: true,
                    detail: "ok".into(),
                },
            ],
            verified_working: vec![EncoderCandidate {
                name: "libx264".into(),
                is_hardware: false,
            }],
        };
        let plan = select_render_encoder(&probe, true).unwrap();
        assert_eq!(plan.encoder, "libx264");
        assert!(!plan.is_hardware);
        assert!(plan.fell_back_to_cpu);
        assert!(plan.fallback_reason.unwrap().contains("h264_amf"));

        let empty_probe = HardwareEncoderProbeResult {
            verified_working: vec![],
            ..probe
        };
        assert!(select_render_encoder(&empty_probe, true).is_err());
    }
}
