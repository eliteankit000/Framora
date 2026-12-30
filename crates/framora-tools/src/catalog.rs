use framora_sandbox::policy::CHROMIUM_DISABLED_REASON;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolSupportStatus {
    Supported,
    Disabled,
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallMethod {
    ZipArchive,
    PythonPackages,
    Unsupported,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogToolSpec {
    pub id: String,
    pub name: String,
    pub version: String,
    pub publisher: String,
    pub trust_tier: String,
    pub license: String,
    pub copyleft_warning: Option<String>,
    pub support_status: ToolSupportStatus,
    pub unsupported_reason: Option<String>,
    pub install_method: InstallMethod,
    pub source_url: Option<String>,
    pub expected_sha256: Option<String>,
    pub pip_packages: Vec<String>,
    pub smoke_args: Vec<String>,
    pub relative_exe_path: Option<String>,
}

/// Returns FRAMORA Desktop's curated one-click tool store catalog alongside explicit
/// explanations for disabled/unsupported tools. No unowned `framora.app` or `framora.ai`
/// CDN URLs are hard-coded.
pub fn curated_catalog() -> Vec<CatalogToolSpec> {
    vec![
        CatalogToolSpec {
            id: "ffmpeg-lgpl".to_string(),
            name: "FFmpeg + FFprobe (LGPL v3 Shared)".to_string(),
            version: "8.1.4".to_string(),
            publisher: "BtbN / FFmpeg".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "LGPL-3.0-or-later".to_string(),
            copyleft_warning: Some(
                "LGPL v3 shared DLL build (no libx264/GPL); preserve LICENSE.txt and FFmpeg source offer for redistribution."
                    .to_string(),
            ),
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::ZipArchive,
            // No unowned domain CDN URL hard-coded; user or release mirror supplies HTTPS/local archive matching expectedSha256.
            source_url: None,
            expected_sha256: Some(
                "fb5cfaaae79a99030c4f906d8b58b6107213960c9cedafc9a9ab60fc9aeeacab".to_string(),
            ),
            pip_packages: vec![],
            smoke_args: vec!["-version".to_string()],
            relative_exe_path: Some("bin/ffmpeg.exe".to_string()),
        },
        CatalogToolSpec {
            id: "blender-lts".to_string(),
            name: "Blender 4.5 LTS (3D Engine)".to_string(),
            version: "4.5.0".to_string(),
            publisher: "Blender Foundation".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "GPL-3.0-or-later".to_string(),
            copyleft_warning: Some(
                "GPL-3.0-or-later: downloaded strictly externally into its own isolated folder and executed inside AppContainerZeroCap per ADR-001 Amendment 1 §2."
                    .to_string(),
            ),
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::ZipArchive,
            source_url: Some(
                "https://download.blender.org/release/Blender4.5/blender-4.5.0-windows-x64.zip"
                    .to_string(),
            ),
            expected_sha256: Some(
                "2ee75e9466d293a784fdf020f60fe1309c1e0610ecf73c64f1fc09b01e5eec56".to_string(),
            ),
            pip_packages: vec![],
            smoke_args: vec![
                "--background".to_string(),
                "--factory-startup".to_string(),
                "--disable-autoexec".to_string(),
                "--version".to_string(),
            ],
            relative_exe_path: Some("blender.exe".to_string()),
        },
        CatalogToolSpec {
            id: "python-pillow".to_string(),
            name: "Pillow (Deterministic Card Renderer)".to_string(),
            version: "13.0.0".to_string(),
            publisher: "Python Pillow Contributors".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "MIT-CMU".to_string(),
            copyleft_warning: None,
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::PythonPackages,
            source_url: Some("https://pypi.org/simple/pillow/".to_string()),
            expected_sha256: None,
            pip_packages: vec!["pillow==13.0.0".to_string()],
            smoke_args: vec![
                "-c".to_string(),
                "import PIL; print(PIL.__version__)".to_string(),
            ],
            relative_exe_path: None,
        },
        CatalogToolSpec {
            id: "faster-whisper".to_string(),
            name: "Faster-Whisper Offline STT".to_string(),
            version: "1.2.1".to_string(),
            publisher: "SYSTRAN / CTranslate2".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "MIT (PyAV av.libs includes GPL libx264/libx265 DLLs)".to_string(),
            copyleft_warning: Some(
                "faster-whisper & ctranslate2 are MIT, but the PyPI `av` wheel bundles FFmpeg/libx264/libx265 (GPL); keep externally installed in its own isolated tool folder."
                    .to_string(),
            ),
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::PythonPackages,
            source_url: Some("https://pypi.org/simple/faster-whisper/".to_string()),
            expected_sha256: None,
            pip_packages: vec!["faster-whisper==1.2.1".to_string()],
            smoke_args: vec![
                "-c".to_string(),
                "import faster_whisper; print(faster_whisper.__version__)".to_string(),
            ],
            relative_exe_path: None,
        },
        CatalogToolSpec {
            id: "pyscenedetect".to_string(),
            name: "PySceneDetect (Shot Analyzer)".to_string(),
            version: "0.7.4".to_string(),
            publisher: "Breakthrough / Brandon Castellano".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "BSD-3-Clause".to_string(),
            copyleft_warning: None,
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::PythonPackages,
            source_url: Some("https://pypi.org/simple/scenedetect/".to_string()),
            expected_sha256: None,
            pip_packages: vec!["scenedetect==0.7.4".to_string()],
            smoke_args: vec![
                "-c".to_string(),
                "import scenedetect; print(scenedetect.__version__)".to_string(),
            ],
            relative_exe_path: None,
        },
        CatalogToolSpec {
            id: "opencv".to_string(),
            name: "OpenCV Headless Video Analyzer".to_string(),
            version: "5.1.0.95".to_string(),
            publisher: "OpenCV.org".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "Apache-2.0 (includes LGPL third-party video I/O notices)".to_string(),
            copyleft_warning: Some(
                "Core OpenCV is Apache-2.0, with bundled third-party video decoding libraries (see cv2/LICENSE-3RD-PARTY.txt); keep installed externally per tool folder."
                    .to_string(),
            ),
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::PythonPackages,
            source_url: Some("https://pypi.org/simple/opencv-python-headless/".to_string()),
            expected_sha256: None,
            pip_packages: vec!["opencv-python-headless==5.1.0.95".to_string()],
            smoke_args: vec![
                "-c".to_string(),
                "import cv2; print(cv2.__version__)".to_string(),
            ],
            relative_exe_path: None,
        },
        CatalogToolSpec {
            id: "kokoro".to_string(),
            name: "Kokoro ONNX Local TTS".to_string(),
            version: "0.4.7".to_string(),
            publisher: "thewh1teagle / hexgrad".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "MIT + Apache-2.0 (G2P phonemizer-fork/espeak-ng: GPL-3.0)".to_string(),
            copyleft_warning: Some(
                "kokoro-onnx/onnxruntime are MIT; runtime phonemizer-fork/espeakng-loader dependency is GPL-3.0 and stays external per user tool isolation."
                    .to_string(),
            ),
            support_status: ToolSupportStatus::Supported,
            unsupported_reason: None,
            install_method: InstallMethod::PythonPackages,
            source_url: Some("https://pypi.org/simple/kokoro-onnx/".to_string()),
            expected_sha256: None,
            pip_packages: vec!["kokoro-onnx==0.4.7".to_string()],
            smoke_args: vec![
                "-c".to_string(),
                "import kokoro_onnx; print('ok')".to_string(),
            ],
            relative_exe_path: None,
        },
        CatalogToolSpec {
            id: "hyperframes".to_string(),
            name: "HyperFrames HTML/Chromium Engine".to_string(),
            version: "disabled".to_string(),
            publisher: "FRAMORA".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "Internal + Chromium".to_string(),
            copyleft_warning: None,
            support_status: ToolSupportStatus::Disabled,
            unsupported_reason: Some(CHROMIUM_DISABLED_REASON.to_string()),
            install_method: InstallMethod::Unsupported,
            source_url: None,
            expected_sha256: None,
            pip_packages: vec![],
            smoke_args: vec![],
            relative_exe_path: None,
        },
        CatalogToolSpec {
            id: "threejs".to_string(),
            name: "Three.js 2.5D/3D Chromium Engine".to_string(),
            version: "disabled".to_string(),
            publisher: "Mr.doob / FRAMORA".to_string(),
            trust_tier: "tier1_curated".to_string(),
            license: "MIT + Chromium".to_string(),
            copyleft_warning: None,
            support_status: ToolSupportStatus::Disabled,
            unsupported_reason: Some(CHROMIUM_DISABLED_REASON.to_string()),
            install_method: InstallMethod::Unsupported,
            source_url: None,
            expected_sha256: None,
            pip_packages: vec![],
            smoke_args: vec![],
            relative_exe_path: None,
        },
        CatalogToolSpec {
            id: "admin-msi".to_string(),
            name: "System-Wide Admin Installers (.msi / UAC)".to_string(),
            version: "blocked".to_string(),
            publisher: "Unsupported".to_string(),
            trust_tier: "tier2_unverified".to_string(),
            license: "N/A".to_string(),
            copyleft_warning: None,
            support_status: ToolSupportStatus::Unsupported,
            unsupported_reason: Some(
                "ADR-001 Amendment 1 §3 blocks administrator rights for all user tool installs; only isolated non-admin folder installs are supported."
                    .to_string(),
            ),
            install_method: InstallMethod::Unsupported,
            source_url: None,
            expected_sha256: None,
            pip_packages: vec![],
            smoke_args: vec![],
            relative_exe_path: None,
        },
    ]
}

pub fn find_catalog_tool(id: &str) -> Option<CatalogToolSpec> {
    curated_catalog().into_iter().find(|t| t.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chromium_and_admin_tools_stay_disabled_or_unsupported_with_no_unowned_domains() {
        let cat = curated_catalog();
        for id in ["hyperframes", "threejs"] {
            let spec = cat.iter().find(|t| t.id == id).expect("chromium tool spec");
            assert_eq!(spec.support_status, ToolSupportStatus::Disabled);
            assert!(spec
                .unsupported_reason
                .as_deref()
                .unwrap_or("")
                .contains("GAP-01"));
        }
        let admin = cat
            .iter()
            .find(|t| t.id == "admin-msi")
            .expect("admin-msi spec");
        assert_eq!(admin.support_status, ToolSupportStatus::Unsupported);
        for item in &cat {
            if let Some(ref url) = item.source_url {
                assert!(
                    !url.contains("framora.app") && !url.contains("framora.ai"),
                    "Unowned domain in {}: {}",
                    item.id,
                    url
                );
            }
        }
    }
}
