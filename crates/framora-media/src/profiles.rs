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
