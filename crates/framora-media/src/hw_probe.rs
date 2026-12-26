use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncoderCandidate {
    pub name: String,
    pub is_hardware: bool,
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
