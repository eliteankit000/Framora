use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::{fmt, prelude::*, EnvFilter};

static LOG_GUARD: OnceLock<WorkerGuard> = OnceLock::new();

/// Scrub known secret patterns (Bearer tokens, API keys, cookies, passwords) before writing logs or diagnostics.
pub fn scrub_secrets(input: &str) -> String {
    let mut out = input.to_string();
    let prefixes = [
        "sk-ant-",
        "sk-proj-",
        "sk-",
        "sb_secret_",
        "sb_publishable_",
        "ghp_",
        "Bearer ",
        "bearer ",
    ];
    for prefix in prefixes {
        let mut cursor = 0;
        while cursor < out.len() {
            let Some(rel) = out[cursor..].find(prefix) else {
                break;
            };
            let start = cursor + rel + prefix.len();
            let end = out[start..]
                .find(|c: char| {
                    c.is_whitespace() || matches!(c, '"' | '\'' | ',' | ';' | ')' | '}')
                })
                .map(|off| start + off)
                .unwrap_or(out.len());
            if end > start {
                out.replace_range(start..end, "[REDACTED]");
                cursor = start + "[REDACTED]".len();
            } else {
                cursor = start;
            }
        }
    }
    if out.len() > 2000 {
        let mut cut = 2000;
        while cut > 0 && !out.is_char_boundary(cut) {
            cut -= 1;
        }
        out.truncate(cut);
        out.push_str("...[truncated]");
    }
    out
}

pub fn init_logging(log_dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(log_dir)?;
    let file_appender = tracing_appender::rolling::daily(log_dir, "framora-desktop.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);
    let _ = LOG_GUARD.set(guard);

    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,framora_desktop_lib=info"));

    let _ = tracing_subscriber::registry()
        .with(filter)
        .with(
            fmt::layer()
                .json()
                .with_writer(non_blocking)
                .with_ansi(false),
        )
        .try_init();

    Ok(())
}

/// Read the last `max_bytes` of the latest log file, scrubbing secrets and home/user profile paths.
pub fn read_redacted_log_tail(log_dir: &Path, max_bytes: usize) -> String {
    let Ok(entries) = std::fs::read_dir(log_dir) else {
        return String::new();
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| p.is_file())
        .collect();
    files.sort();
    let Some(latest) = files.last() else {
        return String::new();
    };
    let Ok(bytes) = std::fs::read(latest) else {
        return String::new();
    };
    let slice = if bytes.len() > max_bytes {
        &bytes[bytes.len() - max_bytes..]
    } else {
        &bytes[..]
    };
    let mut text = scrub_secrets(&String::from_utf8_lossy(slice));
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.is_empty() {
            text = text.replace(&profile, "%USERPROFILE%");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.is_empty() {
            text = text.replace(&home, "$HOME");
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::scrub_secrets;

    #[test]
    fn redacts_tokens_and_keys() {
        let raw = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abc.def key=sk-ant-api03-secret123";
        let scrubbed = scrub_secrets(raw);
        assert!(!scrubbed.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!scrubbed.contains("api03-secret123"));
        assert!(scrubbed.contains("[REDACTED]"));
    }
}
