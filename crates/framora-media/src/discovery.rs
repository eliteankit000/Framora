use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FfmpegLicenseTier {
    Lgpl,
    Gpl,
    NonFree,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegDiscovery {
    pub version_line: String,
    pub license_tier: FfmpegLicenseTier,
    pub has_libx264: bool,
    pub has_libx265: bool,
    pub has_libopenh264: bool,
    pub safe_for_proprietary_bundle: bool,
}

/// Detects FFmpeg license tier strictly from its `-version` build configuration output.
pub fn classify_ffmpeg_license(version_output: &str) -> FfmpegDiscovery {
    let version_line = version_output
        .lines()
        .next()
        .unwrap_or("unknown")
        .trim()
        .to_string();
    let lower = version_output.to_ascii_lowercase();
    let nonfree = lower.contains("--enable-nonfree");
    let gpl = lower.contains("--enable-gpl")
        || lower.contains("--enable-libx264")
        || lower.contains("--enable-libx265");
    let license_tier = if nonfree {
        FfmpegLicenseTier::NonFree
    } else if gpl {
        FfmpegLicenseTier::Gpl
    } else if lower.contains("configuration:") {
        FfmpegLicenseTier::Lgpl
    } else {
        FfmpegLicenseTier::Unknown
    };
    FfmpegDiscovery {
        version_line,
        license_tier,
        has_libx264: lower.contains("--enable-libx264"),
        has_libx265: lower.contains("--enable-libx265"),
        has_libopenh264: lower.contains("--enable-libopenh264"),
        safe_for_proprietary_bundle: license_tier == FfmpegLicenseTier::Lgpl,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flags_gpl_builds_as_unsafe_for_proprietary_bundle() {
        let gpl = "ffmpeg version 9.0.2\nconfiguration: --enable-gpl --enable-libx264";
        let d = classify_ffmpeg_license(gpl);
        assert_eq!(d.license_tier, FfmpegLicenseTier::Gpl);
        assert!(!d.safe_for_proprietary_bundle);

        let lgpl = "ffmpeg version 7.1\nconfiguration: --enable-shared --enable-libopenh264";
        let d2 = classify_ffmpeg_license(lgpl);
        assert_eq!(d2.license_tier, FfmpegLicenseTier::Lgpl);
        assert!(d2.safe_for_proprietary_bundle);
    }
}
