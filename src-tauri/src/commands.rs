use crate::keychain::KeychainStore;
use crate::logging::{read_redacted_log_tail, scrub_secrets};
use crate::settings::{save_settings_atomic, DesktopSettings};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

pub struct AppState {
    pub settings_path: PathBuf,
    pub log_dir: PathBuf,
    pub settings: Mutex<DesktopSettings>,
    pub keychain: Box<dyn KeychainStore>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub product_name: &'static str,
    pub version: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
    pub is_desktop: bool,
    pub phase_status: &'static str,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepLinkPayload {
    pub kind: String,
    pub state: Option<String>,
    pub has_code: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignInRequest {
    pub state: String,
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticsBundle {
    pub generated_at: String,
    pub app: AppInfo,
    pub telemetry_opt_in: bool,
    pub redacted_log_tail: String,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        product_name: "FRAMORA",
        version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        is_desktop: true,
        phase_status: "shell-v1",
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<DesktopSettings, String> {
    state
        .settings
        .lock()
        .map(|s| s.clone())
        .map_err(|_| "Settings lock poisoned".to_string())
}

#[tauri::command]
pub fn update_settings(
    state: State<'_, AppState>,
    next: DesktopSettings,
) -> Result<DesktopSettings, String> {
    save_settings_atomic(&state.settings_path, &next)?;
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?;
    *guard = next.clone();
    tracing::info!(
        update_channel = %next.update_channel,
        advanced_tools_enabled = next.advanced_tools_enabled,
        "desktop settings updated"
    );
    Ok(next)
}

#[tauri::command]
pub fn keychain_set(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    state.keychain.set_secret(&key, &value)?;
    tracing::info!(key = %key, "keychain secret stored");
    Ok(())
}

#[tauri::command]
pub fn keychain_has(state: State<'_, AppState>, key: String) -> Result<bool, String> {
    state.keychain.has_secret(&key)
}

#[tauri::command]
pub fn keychain_delete(state: State<'_, AppState>, key: String) -> Result<(), String> {
    state.keychain.delete_secret(&key)?;
    tracing::info!(key = %key, "keychain secret deleted");
    Ok(())
}

/// Opens the system browser strictly on the configured allowlisted cloud origin for OAuth sign-in.
/// Never accepts arbitrary URLs from the webview.
#[tauri::command]
pub fn open_system_browser_signin(
    app: AppHandle,
    state: State<'_, AppState>,
    req: SignInRequest,
) -> Result<(), String> {
    if req.state.len() < 16 || req.state.len() > 256 || !req.state.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) {
        return Err("Invalid OAuth state parameter".to_string());
    }
    let origin = state
        .settings
        .lock()
        .map_err(|_| "Settings lock poisoned".to_string())?
        .cloud_api_origin
        .clone();

    let mut url = Url::parse(&origin).map_err(|_| "Configured origin is invalid".to_string())?;
    let safe_path = match req.path.as_deref() {
        Some("/signin") | Some("/signup") | Some("/auth/desktop") => req.path.unwrap(),
        None => "/signin".to_string(),
        Some(_) => return Err("Unsupported sign-in path".to_string()),
    };
    url.set_path(&safe_path);
    url.query_pairs_mut()
        .append_pair("client", "desktop")
        .append_pair("redirect_uri", "framora://auth/callback")
        .append_pair("state", &req.state);

    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|e| format!("Could not open system browser: {e}"))?;
    tracing::info!(path = %safe_path, "opened system browser for desktop sign-in");
    Ok(())
}

#[tauri::command]
pub fn log_frontend_event(level: String, message: String) -> Result<(), String> {
    let scrubbed = scrub_secrets(&message);
    match level.as_str() {
        "error" => tracing::error!(source = "webview", "{scrubbed}"),
        "warn" => tracing::warn!(source = "webview", "{scrubbed}"),
        _ => tracing::info!(source = "webview", "{scrubbed}"),
    }
    Ok(())
}

#[tauri::command]
pub fn export_redacted_diagnostics(state: State<'_, AppState>) -> Result<DiagnosticsBundle, String> {
    let telemetry_opt_in = state
        .settings
        .lock()
        .map(|s| s.telemetry_opt_in)
        .unwrap_or(false);
    Ok(DiagnosticsBundle {
        generated_at: chrono::Utc::now().to_rfc3339(),
        app: app_info(),
        telemetry_opt_in,
        redacted_log_tail: read_redacted_log_tail(&state.log_dir, 32 * 1024),
    })
}

/// Strictly validates incoming `framora://` deep links before forwarding safe metadata to the UI.
pub fn parse_safe_deep_link(raw: &str) -> Option<DeepLinkPayload> {
    let parsed = Url::parse(raw).ok()?;
    if parsed.scheme() != "framora" {
        return None;
    }
    match (parsed.host_str(), parsed.path()) {
        (Some("auth"), "/callback") => {
            let state = parsed
                .query_pairs()
                .find(|(k, _)| k == "state")
                .map(|(_, v)| v.to_string())
                .filter(|v| v.len() >= 16 && v.len() <= 256);
            let has_code = parsed.query_pairs().any(|(k, v)| k == "code" && !v.is_empty());
            Some(DeepLinkPayload {
                kind: "auth_callback".to_string(),
                state,
                has_code,
            })
        }
        (Some("open"), _) => Some(DeepLinkPayload {
            kind: "open_project".to_string(),
            state: None,
            has_code: false,
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::parse_safe_deep_link;

    #[test]
    fn validates_framora_deep_links_only() {
        assert!(parse_safe_deep_link("https://evil.example/auth/callback").is_none());
        assert!(parse_safe_deep_link("framora://unknown/path").is_none());
        let ok = parse_safe_deep_link("framora://auth/callback?code=abc&state=1234567890abcdef").unwrap();
        assert_eq!(ok.kind, "auth_callback");
        assert!(ok.has_code);
        assert_eq!(ok.state.as_deref(), Some("1234567890abcdef"));
    }
}
