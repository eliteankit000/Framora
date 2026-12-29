use serde::{Deserialize, Serialize};
use std::path::Path;
use url::Url;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettings {
    pub schema_version: u32,
    #[serde(default)]
    pub cloud_api_origin: Option<String>,
    #[serde(default)]
    pub update_feed_origin: Option<String>,
    pub telemetry_opt_in: bool,
    pub crash_reports_opt_in: bool,
    pub byok_enabled: bool,
    pub advanced_tools_enabled: bool,
    pub auto_check_updates: bool,
    pub update_channel: String,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            cloud_api_origin: None,
            update_feed_origin: None,
            telemetry_opt_in: false,
            crash_reports_opt_in: false,
            byok_enabled: false,
            advanced_tools_enabled: false,
            auto_check_updates: false,
            update_channel: "stable".to_string(),
        }
    }
}

fn validate_optional_origin(label: &str, raw_opt: &Option<String>) -> Result<(), String> {
    if let Some(ref raw_origin) = raw_opt {
        let trimmed = raw_origin.trim();
        if !trimmed.is_empty() {
            let parsed = Url::parse(trimmed).map_err(|_| format!("{label} must be a valid URL"))?;
            let host = parsed.host_str().unwrap_or_default();
            let is_local_dev = matches!(host, "127.0.0.1" | "localhost");
            if parsed.scheme() != "https"
                && !(cfg!(debug_assertions) && is_local_dev && parsed.scheme() == "http")
            {
                return Err(format!("{label} must use HTTPS in production builds"));
            }
        }
    }
    Ok(())
}

pub fn validate_settings(next: &DesktopSettings) -> Result<(), String> {
    if next.schema_version != 1 {
        return Err("Unsupported settings schema version".to_string());
    }
    validate_optional_origin("cloudApiOrigin", &next.cloud_api_origin)?;
    validate_optional_origin("updateFeedOrigin", &next.update_feed_origin)?;
    if !matches!(next.update_channel.as_str(), "stable" | "beta") {
        return Err("updateChannel must be 'stable' or 'beta'".to_string());
    }
    Ok(())
}

pub fn load_settings(path: &Path) -> DesktopSettings {
    let Ok(raw) = std::fs::read_to_string(path) else {
        return DesktopSettings::default();
    };
    match serde_json::from_str::<DesktopSettings>(&raw) {
        Ok(s) if validate_settings(&s).is_ok() => s,
        _ => DesktopSettings::default(),
    }
}

pub fn save_settings_atomic(path: &Path, settings: &DesktopSettings) -> Result<(), String> {
    validate_settings(settings)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create settings directory: {e}"))?;
    }
    let tmp = path.with_extension("json.tmp");
    let encoded = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    std::fs::write(&tmp, encoded).map_err(|e| format!("Failed to write temp settings: {e}"))?;
    std::fs::rename(&tmp, path)
        .map_err(|e| format!("Failed to commit settings atomically: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_https_and_bad_channel() {
        let bad_origin = DesktopSettings {
            cloud_api_origin: Some("http://evil.example".to_string()),
            ..Default::default()
        };
        assert!(validate_settings(&bad_origin).is_err());

        let bad_channel = DesktopSettings {
            cloud_api_origin: None,
            update_channel: "nightly".to_string(),
            ..Default::default()
        };
        assert!(validate_settings(&bad_channel).is_err());

        let default_disabled = DesktopSettings::default();
        assert!(default_disabled.cloud_api_origin.is_none());
        assert!(default_disabled.update_feed_origin.is_none());
        assert!(!default_disabled.auto_check_updates);
        assert!(!default_disabled.advanced_tools_enabled);
        assert!(validate_settings(&default_disabled).is_ok());

        let bad_update_origin = DesktopSettings {
            update_feed_origin: Some("http://framora.app/updates".to_string()),
            ..Default::default()
        };
        assert!(validate_settings(&bad_update_origin).is_err());

        let valid = DesktopSettings {
            cloud_api_origin: Some("https://example.invalid".to_string()),
            update_channel: "stable".to_string(),
            ..Default::default()
        };
        assert!(validate_settings(&valid).is_ok());
    }
}
