use crate::hw_probe::SelectedEncoderPlan;
use serde::{Deserialize, Serialize};

const EMBEDDED_PROFILES_JSON: &str = include_str!("../../../schemas/encoding-profiles.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncodingProfile {
    pub id: String,
    pub label: String,
    pub width: u32,
    pub height: u32,
    pub fps_num: u32,
    pub fps_den: u32,
    pub pix_fmt: String,
    pub color_range: String,
    pub video_bitrate_kbps: u32,
    pub crf: u32,
    pub audio_codec: String,
    pub audio_sample_rate: u32,
    pub audio_channels: u32,
    pub audio_bitrate_kbps: u32,
    pub target_lufs: f64,
    pub max_true_peak_dbtp: f64,
    pub faststart: bool,
    pub container: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProfilesDocument {
    pub schema_version: u32,
    pub profiles: Vec<EncodingProfile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareAwareProfilePlan {
    pub profile: EncodingProfile,
    pub encoder: String,
    pub is_hardware: bool,
    pub fell_back_to_cpu: bool,
    pub fallback_reason: Option<String>,
    pub ffmpeg_threads: u32,
    pub cpu_preset: Option<String>,
    pub max_concurrent_renders: u32,
    pub quality_preserved: bool,
}

pub fn load_embedded_profiles() -> Result<Vec<EncodingProfile>, String> {
    let doc: ProfilesDocument = serde_json::from_str(EMBEDDED_PROFILES_JSON)
        .map_err(|e| format!("Invalid embedded encoding profiles: {e}"))?;
    if doc.schema_version != 1 {
        return Err("Unsupported encoding profile schema version".to_string());
    }
    Ok(doc.profiles)
}

pub fn find_profile(id: &str) -> Result<EncodingProfile, String> {
    load_embedded_profiles()?
        .into_iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("Unknown encoding profile: {id}"))
}

/// Non-stretching aspect-preserving scale + pad filtergraph matching target dimensions.
pub fn build_scale_pad_filter(profile: &EncodingProfile) -> String {
    format!(
        "scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black,fps={fn}/{fd},format={pf}",
        w = profile.width,
        h = profile.height,
        fn = profile.fps_num,
        fd = profile.fps_den,
        pf = profile.pix_fmt,
    )
}

/// Builds a hardware-aware render plan using a sandbox-verified encoder with CPU fallback.
/// Never reduces target resolution, frame rate, pixel format, bitrate, or audio loudness/peak.
pub fn build_hardware_aware_profile_plan(
    profile: EncodingProfile,
    encoder_plan: &SelectedEncoderPlan,
    logical_cpus: usize,
    total_ram_mb: u64,
) -> Result<HardwareAwareProfilePlan, String> {
    if profile.width < 16 || profile.height < 16 || profile.fps_num == 0 || profile.fps_den == 0 {
        return Err(format!(
            "Invalid encoding profile dimensions/fps: {}",
            profile.id
        ));
    }
    let constrained = logical_cpus <= 4 || (total_ram_mb > 0 && total_ram_mb <= 10_240);
    let ffmpeg_threads = if logical_cpus <= 2 {
        2
    } else if constrained {
        logical_cpus as u32
    } else {
        (logical_cpus as u32).min(8)
    };
    let cpu_preset = if !encoder_plan.is_hardware && encoder_plan.encoder == "libx264" {
        Some(if constrained { "veryfast" } else { "medium" }.to_string())
    } else {
        None
    };

    Ok(HardwareAwareProfilePlan {
        profile,
        encoder: encoder_plan.encoder.clone(),
        is_hardware: encoder_plan.is_hardware,
        fell_back_to_cpu: encoder_plan.fell_back_to_cpu,
        fallback_reason: encoder_plan.fallback_reason.clone(),
        ffmpeg_threads,
        cpu_preset,
        max_concurrent_renders: if constrained { 1 } else { 2 },
        quality_preserved: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_fallback_preserves_target_profile_quality_and_bounds_threads() {
        let prof = find_profile("youtube_1080p").unwrap();
        let cpu_plan = SelectedEncoderPlan {
            encoder: "libx264".into(),
            is_hardware: false,
            fell_back_to_cpu: true,
            fallback_reason: Some("amf unavailable".into()),
        };
        let plan = build_hardware_aware_profile_plan(prof.clone(), &cpu_plan, 2, 9_880).unwrap();
        assert_eq!(plan.profile.width, prof.width);
        assert_eq!(plan.profile.height, prof.height);
        assert_eq!(plan.profile.video_bitrate_kbps, prof.video_bitrate_kbps);
        assert_eq!(plan.profile.target_lufs, -14.0);
        assert!(plan.quality_preserved);
        assert_eq!(plan.ffmpeg_threads, 2);
        assert_eq!(plan.max_concurrent_renders, 1);
        assert_eq!(plan.cpu_preset.as_deref(), Some("veryfast"));
    }
}
