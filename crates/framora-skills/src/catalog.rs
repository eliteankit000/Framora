use framora_sandbox::policy::CHROMIUM_DISABLED_REASON;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillTrustTier {
    Tier1Curated,
    Tier2Unverified,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillSupportStatus {
    Supported,
    Disabled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CuratedSkillSpec {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub trust_tier: SkillTrustTier,
    pub support_status: SkillSupportStatus,
    pub disabled_reason: Option<String>,
    pub required_engines: Vec<String>,
    pub default_engine: String,
    pub category: String,
}

/// Returns curated Desktop skills aligned with verified `AppContainerZeroCap` engines.
/// Chromium-dependent skills (`hyperframes`, `threejs`) stay explicitly `Disabled` under GAP-01/GAP-02.
pub fn curated_skills() -> Vec<CuratedSkillSpec> {
    vec![
        CuratedSkillSpec {
            id: "kinetic_typography_cards".to_string(),
            name: "Kinetic Typography Cards".to_string(),
            version: "1.0.0".to_string(),
            description: "Deterministic crisp card sequences with local Kokoro narration and FFmpeg mastering.".to_string(),
            trust_tier: SkillTrustTier::Tier1Curated,
            support_status: SkillSupportStatus::Supported,
            disabled_reason: None,
            required_engines: vec![
                "python_pillow".to_string(),
                "ffmpeg".to_string(),
                "ffprobe".to_string(),
            ],
            default_engine: "python_pillow".to_string(),
            category: "create".to_string(),
        },
        CuratedSkillSpec {
            id: "product_spot_3d".to_string(),
            name: "Product Spot 3D (Blender + Cards)".to_string(),
            version: "1.0.0".to_string(),
            description: "Hybrid Blender 3D hero render combined with kinetic framing cards and EBU R128 mastering.".to_string(),
            trust_tier: SkillTrustTier::Tier1Curated,
            support_status: SkillSupportStatus::Supported,
            disabled_reason: None,
            required_engines: vec![
                "blender".to_string(),
                "python_pillow".to_string(),
                "ffmpeg".to_string(),
                "ffprobe".to_string(),
            ],
            default_engine: "blender".to_string(),
            category: "create".to_string(),
        },
        CuratedSkillSpec {
            id: "3d_logo_reveal".to_string(),
            name: "3D Logo Reveal".to_string(),
            version: "1.0.0".to_string(),
            description: "Offline Blender Cycles/EEVEE 3D emblem sequence rendered inside AppContainerZeroCap.".to_string(),
            trust_tier: SkillTrustTier::Tier1Curated,
            support_status: SkillSupportStatus::Supported,
            disabled_reason: None,
            required_engines: vec![
                "blender".to_string(),
                "ffmpeg".to_string(),
                "ffprobe".to_string(),
            ],
            default_engine: "blender".to_string(),
            category: "create".to_string(),
        },
        CuratedSkillSpec {
            id: "reverse_breakdown_local".to_string(),
            name: "Local Video Breakdown".to_string(),
            version: "1.0.0".to_string(),
            description: "Analyzes a user-supplied local video via PySceneDetect, OpenCV, and Faster-Whisper (no URL downloader).".to_string(),
            trust_tier: SkillTrustTier::Tier1Curated,
            support_status: SkillSupportStatus::Supported,
            disabled_reason: None,
            required_engines: vec![
                "opencv".to_string(),
                "pyscenedetect".to_string(),
                "faster_whisper".to_string(),
            ],
            default_engine: "opencv".to_string(),
            category: "reverse".to_string(),
        },
        CuratedSkillSpec {
            id: "hyperframes_kinetic_web".to_string(),
            name: "HyperFrames HTML Compositor".to_string(),
            version: "disabled".to_string(),
            description: "HTML/CSS Chromium frame rendering (disabled pending Windows Dnscache/Chrome sandbox fix).".to_string(),
            trust_tier: SkillTrustTier::Tier1Curated,
            support_status: SkillSupportStatus::Disabled,
            disabled_reason: Some(CHROMIUM_DISABLED_REASON.to_string()),
            required_engines: vec!["hyperframes".to_string(), "ffmpeg".to_string()],
            default_engine: "hyperframes".to_string(),
            category: "create".to_string(),
        },
        CuratedSkillSpec {
            id: "threejs_3d_scene".to_string(),
            name: "Three.js WebGL/SwiftShader 3D".to_string(),
            version: "disabled".to_string(),
            description: "Three.js Chromium 3D rendering (disabled pending Windows Dnscache/Chrome sandbox fix).".to_string(),
            trust_tier: SkillTrustTier::Tier1Curated,
            support_status: SkillSupportStatus::Disabled,
            disabled_reason: Some(CHROMIUM_DISABLED_REASON.to_string()),
            required_engines: vec!["threejs".to_string(), "ffmpeg".to_string()],
            default_engine: "threejs".to_string(),
            category: "create".to_string(),
        },
    ]
}

pub fn find_curated_skill(skill_id: &str) -> Option<CuratedSkillSpec> {
    curated_skills().into_iter().find(|s| s.id == skill_id)
}
