//! OS Keychain secret store backed by `keyring` (Windows Credential Manager on Win10/11).
//! Secrets are NEVER returned to the webview over IPC; IPC only reports presence booleans.

const SERVICE_NAME: &str = "app.framora.desktop";

pub const ALLOWED_SECRET_KEYS: &[&str] = &[
    "session_token",
    "refresh_token",
    "byok_openai",
    "byok_anthropic",
    "byok_elevenlabs",
];

pub trait KeychainStore: Send + Sync {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), String>;
    fn has_secret(&self, key: &str) -> Result<bool, String>;
    fn delete_secret(&self, key: &str) -> Result<(), String>;
}

pub fn validate_secret_key(key: &str) -> Result<(), String> {
    if ALLOWED_SECRET_KEYS.contains(&key) {
        Ok(())
    } else {
        Err(format!("Secret key '{key}' is not allowlisted"))
    }
}

pub struct OsKeychainStore;

impl KeychainStore for OsKeychainStore {
    fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        validate_secret_key(key)?;
        if value.trim().is_empty() || value.len() > 8192 {
            return Err("Secret value must be non-empty and <= 8192 bytes".to_string());
        }
        let entry = keyring::Entry::new(SERVICE_NAME, key)
            .map_err(|e| format!("Keychain entry error: {e}"))?;
        entry
            .set_password(value)
            .map_err(|e| format!("Keychain write failed: {e}"))
    }

    fn has_secret(&self, key: &str) -> Result<bool, String> {
        validate_secret_key(key)?;
        let entry = keyring::Entry::new(SERVICE_NAME, key)
            .map_err(|e| format!("Keychain entry error: {e}"))?;
        match entry.get_password() {
            Ok(_) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(e) => Err(format!("Keychain read check failed: {e}")),
        }
    }

    fn delete_secret(&self, key: &str) -> Result<(), String> {
        validate_secret_key(key)?;
        let entry = keyring::Entry::new(SERVICE_NAME, key)
            .map_err(|e| format!("Keychain entry error: {e}"))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Keychain delete failed: {e}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unknown_keychain_keys() {
        assert!(validate_secret_key("session_token").is_ok());
        assert!(validate_secret_key("arbitrary_env").is_err());
    }
}
