use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use url::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallTriggerSource {
    InteractiveUserClick,
    AdvancedUserCommandBar,
    AiAssistantProposal,
    VideoTranscriptText,
    WebPageText,
    ProjectFileText,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InstallActor {
    HumanUser,
    AiAssistant,
    UntrustedContent,
}

#[derive(Debug, Clone)]
pub struct RewrittenCommand {
    pub tool_id: String,
    pub version: String,
    pub executable: PathBuf,
    pub args: Vec<String>,
    pub display_command: String,
    pub command_sha256: String,
    pub packages: Vec<String>,
}

pub fn sha256_str_hex(input: &str) -> String {
    let mut h = Sha256::new();
    h.update(input.as_bytes());
    hex::encode(h.finalize())
}

pub fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut f =
        std::fs::File::open(path).map_err(|e| format!("Failed opening file for sha256: {e}"))?;
    let mut h = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f
            .read(&mut buf)
            .map_err(|e| format!("Failed hashing file: {e}"))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

pub fn format_display_command(executable: &Path, args: &[String]) -> String {
    let mut parts = Vec::with_capacity(1 + args.len());
    parts.push(quote_for_display(&executable.to_string_lossy()));
    for a in args {
        parts.push(quote_for_display(a));
    }
    parts.join(" ")
}

fn quote_for_display(s: &str) -> String {
    if !s.is_empty()
        && !s
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '&' | '|' | ';'))
    {
        return s.to_string();
    }
    format!("\"{}\"", s.replace('"', "\\\""))
}

/// Validates safe identifier segments (`tool_id`, `version`) used to isolate per-tool folders.
pub fn validate_safe_segment(label: &str, value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err(format!("{label} must be 1..=64 chars"));
    }
    if trimmed == "."
        || trimmed == ".."
        || trimmed.contains("..")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains(':')
        || trimmed.contains('\0')
    {
        return Err(format!(
            "{label} contains unsafe path characters: {trimmed}"
        ));
    }
    let upper = trimmed.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "COM1" | "COM2" | "COM3" | "LPT1" | "LPT2" | "LPT3"
    ) {
        return Err(format!(
            "{label} uses reserved Windows device name: {trimmed}"
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err(format!(
            "{label} may only contain [A-Za-z0-9._-]: {trimmed}"
        ));
    }
    Ok(trimmed.to_ascii_lowercase())
}

/// Enforces that ONLY explicit human interactive triggers can request or approve an install,
/// and text from AI chat, videos, web pages, or project files can NEVER trigger installation.
pub fn validate_trigger_and_actor(
    trigger: InstallTriggerSource,
    actor: InstallActor,
    is_command_mode: bool,
    advanced_tools_enabled: bool,
) -> Result<(), String> {
    if actor != InstallActor::HumanUser {
        return Err(
            "AI_AND_UNTRUSTED_INSTALL_FORBIDDEN: AI assistants and non-human actors cannot trigger or approve tool installations (ADR-001 Amendment 1 §3)."
                .to_string(),
        );
    }
    match trigger {
        InstallTriggerSource::InteractiveUserClick => {
            if is_command_mode {
                return Err(
                    "Command-mode installation requires AdvancedUserCommandBar trigger."
                        .to_string(),
                );
            }
        }
        InstallTriggerSource::AdvancedUserCommandBar => {
            if !advanced_tools_enabled {
                return Err(
                    "ADVANCED_MODE_REQUIRED: Enable Advanced mode before installing tools by command."
                        .to_string(),
                );
            }
        }
        InstallTriggerSource::AiAssistantProposal
        | InstallTriggerSource::VideoTranscriptText
        | InstallTriggerSource::WebPageText
        | InstallTriggerSource::ProjectFileText => {
            return Err(format!(
                "UNTRUSTED_INSTALL_TRIGGER_REJECTED: Source {trigger:?} cannot trigger or approve any tool installation."
            ));
        }
    }
    Ok(())
}

/// Refuses tool installation when host process runs elevated (Administrator rights).
pub fn ensure_non_elevated() -> Result<(), String> {
    if framora_sandbox::current_process_is_elevated() {
        return Err(
            "ADMIN_ELEVATION_FORBIDDEN: User tool installation is blocked while running elevated as Administrator (ADR-001 Amendment 1 §3)."
                .to_string(),
        );
    }
    Ok(())
}

/// Validates download URL strictly (`https://...`, or `file://` ONLY inside an explicit canonicalized test fixture dir).
pub fn validate_download_url(
    raw_url: &str,
    allowed_test_fixture_dir: Option<&Path>,
) -> Result<Url, String> {
    let trimmed = raw_url.trim();
    let parsed = Url::parse(trimmed).map_err(|_| format!("Invalid download URL: {trimmed}"))?;
    let host = parsed.host_str().unwrap_or_default();
    if parsed.scheme() == "https" {
        return Ok(parsed);
    }
    if let Some(fixture_root) = allowed_test_fixture_dir {
        if parsed.scheme() == "file" {
            let file_path = parsed
                .to_file_path()
                .map_err(|_| format!("UNSAFE_DOWNLOAD_URL: Invalid file URL {trimmed}"))?;
            let canon_root = std::fs::canonicalize(fixture_root)
                .map_err(|e| format!("Invalid test fixture dir: {e}"))?;
            let canon_file = std::fs::canonicalize(&file_path)
                .map_err(|e| format!("Fixture file inaccessible: {e}"))?;
            if canon_file.starts_with(&canon_root) && canon_file.is_file() {
                return Ok(parsed);
            }
            return Err(format!(
                "UNSAFE_DOWNLOAD_URL: File URL '{}' escapes allowed test fixture dir",
                file_path.display()
            ));
        }
    }
    Err(format!(
        "UNSAFE_DOWNLOAD_URL: Only HTTPS URLs are permitted (got scheme={} host={host})",
        parsed.scheme()
    ))
}

fn tokenize_no_shell(raw: &str) -> Result<Vec<String>, String> {
    if raw.chars().any(|c| matches!(c, '\0' | '\r' | '\n')) {
        return Err("UNSAFE_COMMAND_REJECTED: Control/newline characters forbidden".to_string());
    }
    for forbidden in [
        "&&",
        "||",
        ";",
        "|",
        "`",
        "$(",
        "${",
        ">",
        "<",
        "&",
        "^",
        "%USERPROFILE%",
        "$HOME",
        "$env:",
        "\\\\",
    ] {
        if raw
            .to_ascii_uppercase()
            .contains(&forbidden.to_ascii_uppercase())
        {
            return Err(format!(
                "UNSAFE_COMMAND_REJECTED: Shell operator or host reference '{forbidden}' is forbidden"
            ));
        }
    }

    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in raw.chars() {
        match (quote, ch) {
            (Some(q), c) if c == q => {
                quote = None;
            }
            (Some(_), c) => cur.push(c),
            (None, '"' | '\'') => {
                quote = Some(ch);
            }
            (None, c) if c.is_whitespace() => {
                if !cur.is_empty() {
                    tokens.push(std::mem::take(&mut cur));
                }
            }
            (None, c) => cur.push(c),
        }
    }
    if quote.is_some() {
        return Err("UNSAFE_COMMAND_REJECTED: Unclosed quote in command".to_string());
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }
    if tokens.is_empty() {
        return Err("Command cannot be empty".to_string());
    }
    Ok(tokens)
}

fn check_no_elevation_or_escape_tokens(
    tokens: &[String],
    allowed_test_fixture_dir: Option<&Path>,
) -> Result<(), String> {
    let blocked_bins = [
        "runas",
        "runas.exe",
        "gsudo",
        "gsudo.exe",
        "sudo",
        "doas",
        "pkexec",
        "msiexec",
        "msiexec.exe",
        "sc",
        "sc.exe",
        "net",
        "net.exe",
        "netsh",
        "netsh.exe",
        "reg",
        "reg.exe",
        "bcdedit",
        "bcdedit.exe",
        "powershell",
        "powershell.exe",
        "pwsh",
        "pwsh.exe",
        "cmd",
        "cmd.exe",
        "wmic",
        "wmic.exe",
    ];
    let first_lower = Path::new(&tokens[0])
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&tokens[0])
        .to_ascii_lowercase();
    if blocked_bins.contains(&first_lower.as_str()) {
        return Err(format!(
            "ADMIN_OR_SHELL_BINARY_BLOCKED: '{first_lower}' is blocked; only isolated non-admin package installs are permitted"
        ));
    }

    for tok in tokens {
        let lower = tok.to_ascii_lowercase();
        let is_validated_test_fixture = allowed_test_fixture_dir.is_some()
            && lower.starts_with("file://")
            && validate_download_url(tok, allowed_test_fixture_dir).is_ok();
        if lower.contains("runas")
            || lower.contains("allusers")
            || lower.contains("--system")
            || lower.contains("c:\\windows")
            || lower.contains("c:/windows")
            || (!is_validated_test_fixture
                && (lower.contains("c:\\users") || lower.contains("c:/users")))
            || lower.contains("system32")
            || lower.contains("hklm")
            || lower.contains("localmachine")
        {
            return Err(format!(
                "ADMIN_OR_SYSTEM_PATH_BLOCKED: Flag or path '{tok}' is forbidden under non-admin isolated installs"
            ));
        }
    }
    Ok(())
}

fn is_valid_pip_requirement(req: &str) -> bool {
    !req.is_empty()
        && !req.starts_with('-')
        && !req.contains("..")
        && !req.contains('\\')
        && !req.contains("://")
        && req.chars().all(|c| {
            c.is_ascii_alphanumeric()
                || matches!(
                    c,
                    '.' | '_' | '-' | '[' | ']' | '=' | '<' | '>' | '!' | '~' | ','
                )
        })
}

/// Validates and rewrites an Advanced-mode developer package command into an isolated
/// non-admin `python -m pip install --target <install_dir> --cache-dir <staging_cache>` invocation.
pub fn parse_and_rewrite_command_install(
    raw_command: &str,
    python_exe: &Path,
    staging_cache_dir: &Path,
    install_dir: &Path,
    allowed_test_fixture_dir: Option<&Path>,
) -> Result<RewrittenCommand, String> {
    ensure_non_elevated()?;
    parse_and_rewrite_command_install_unchecked(
        raw_command,
        python_exe,
        staging_cache_dir,
        install_dir,
        allowed_test_fixture_dir,
    )
}

fn parse_and_rewrite_command_install_unchecked(
    raw_command: &str,
    python_exe: &Path,
    staging_cache_dir: &Path,
    install_dir: &Path,
    allowed_test_fixture_dir: Option<&Path>,
) -> Result<RewrittenCommand, String> {
    let tokens = tokenize_no_shell(raw_command)?;
    check_no_elevation_or_escape_tokens(&tokens, allowed_test_fixture_dir)?;

    let rest: &[String] = match tokens.as_slice() {
        [a, b, tail @ ..] if a.eq_ignore_ascii_case("pip") && b.eq_ignore_ascii_case("install") => {
            tail
        }
        [a, b, c, d, tail @ ..]
            if (a.eq_ignore_ascii_case("python") || a.eq_ignore_ascii_case("python3"))
                && b == "-m"
                && c.eq_ignore_ascii_case("pip")
                && d.eq_ignore_ascii_case("install") =>
        {
            tail
        }
        _ => {
            return Err(
                "UNSUPPORTED_ADVANCED_COMMAND: Supported command forms are `pip install <pkg...>` or `python -m pip install <pkg...>` without admin or global flags."
                    .to_string(),
            );
        }
    };

    if rest.is_empty() {
        return Err("Specify at least one package name to install".to_string());
    }

    let mut packages = Vec::new();
    for tok in rest {
        if tok.starts_with('-') {
            return Err(format!(
                "DISALLOWED_PIP_FLAG: Flag '{tok}' is forbidden; FRAMORA enforces isolated --target and staging cache automatically."
            ));
        }
        if tok.contains("://") {
            let url = validate_download_url(tok, allowed_test_fixture_dir)?;
            packages.push(url.to_string());
        } else if is_valid_pip_requirement(tok) {
            packages.push(tok.clone());
        } else {
            return Err(format!(
                "UNSAFE_PACKAGE_SPEC: Package specifier '{tok}' failed validation"
            ));
        }
    }

    let first_pkg = packages[0]
        .rsplit('/')
        .next()
        .unwrap_or(&packages[0])
        .split(['=', '<', '>', '!', '~', '[', '-'])
        .find(|s| !s.is_empty())
        .unwrap_or("custom-pkg");
    let tool_id = validate_safe_segment("tool_id", &format!("cmd-{first_pkg}"))?;
    let version = "custom".to_string();

    let mut args = vec![
        "-m".to_string(),
        "pip".to_string(),
        "install".to_string(),
        "--no-input".to_string(),
        "--disable-pip-version-check".to_string(),
        "--no-warn-script-location".to_string(),
        "--no-build-isolation".to_string(),
        "--cache-dir".to_string(),
        staging_cache_dir.to_string_lossy().to_string(),
        "--target".to_string(),
        install_dir.to_string_lossy().to_string(),
    ];
    args.extend(packages.iter().cloned());

    let display_command = format_display_command(python_exe, &args);
    let command_sha256 = sha256_str_hex(&display_command);

    Ok(RewrittenCommand {
        tool_id,
        version,
        executable: python_exe.to_path_buf(),
        args,
        display_command,
        command_sha256,
        packages,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn untrusted_sources_and_ai_cannot_trigger_or_approve_install() {
        for bad_trigger in [
            InstallTriggerSource::AiAssistantProposal,
            InstallTriggerSource::VideoTranscriptText,
            InstallTriggerSource::WebPageText,
            InstallTriggerSource::ProjectFileText,
        ] {
            let err = validate_trigger_and_actor(bad_trigger, InstallActor::HumanUser, false, true)
                .unwrap_err();
            assert!(err.contains("UNTRUSTED_INSTALL_TRIGGER_REJECTED"), "{err}");
        }
        for bad_actor in [InstallActor::AiAssistant, InstallActor::UntrustedContent] {
            let err = validate_trigger_and_actor(
                InstallTriggerSource::InteractiveUserClick,
                bad_actor,
                false,
                true,
            )
            .unwrap_err();
            assert!(err.contains("AI_AND_UNTRUSTED_INSTALL_FORBIDDEN"), "{err}");
        }
        let adv_err = validate_trigger_and_actor(
            InstallTriggerSource::AdvancedUserCommandBar,
            InstallActor::HumanUser,
            true,
            false,
        )
        .unwrap_err();
        assert!(adv_err.contains("ADVANCED_MODE_REQUIRED"), "{adv_err}");
    }

    #[test]
    fn blocks_admin_elevation_shell_operators_and_host_paths() {
        let tmp = tempfile::tempdir().unwrap();
        let py = Path::new("python.exe");
        let cache = tmp.path().join("cache");
        let target = tmp.path().join("target");

        for bad_cmd in [
            "runas /user:Administrator pip install foo",
            "powershell -Command Start-Process cmd -Verb RunAs",
            "msiexec /i pkg.msi ALLUSERS=1",
            "pip install foo && calc.exe",
            "pip install foo --target C:\\Users\\Public",
            "pip install foo --allusers",
            "pip install %USERPROFILE%\\evil",
            "pip install -e ../../evil",
            "pip install file:///C:/Windows/System32/bad",
        ] {
            let err =
                parse_and_rewrite_command_install_unchecked(bad_cmd, py, &cache, &target, None)
                    .unwrap_err();
            assert!(!err.is_empty(), "Expected block for {bad_cmd}");
        }

        let fix_dir = tmp.path().join("fixtures");
        std::fs::create_dir_all(&fix_dir).unwrap();
        let outside_bad = tmp.path().join("outside.whl");
        std::fs::write(&outside_bad, b"x").unwrap();
        let outside_uri = Url::from_file_path(&outside_bad).unwrap().to_string();
        assert!(validate_download_url(&outside_uri, Some(&fix_dir)).is_err());
        assert!(validate_download_url("http://example.com/evil.zip", Some(&fix_dir)).is_err());

        let inside_fix = fix_dir.join("ok-0.1.0-py3-none-any.whl");
        std::fs::write(&inside_fix, b"x").unwrap();
        let inside_uri = Url::from_file_path(&inside_fix).unwrap().to_string();
        assert!(parse_and_rewrite_command_install_unchecked(
            &format!("pip install {inside_uri}"),
            py,
            &cache,
            &target,
            Some(&fix_dir),
        )
        .is_ok());
        assert!(parse_and_rewrite_command_install_unchecked(
            &format!("pip install {inside_uri}"),
            py,
            &cache,
            &target,
            None,
        )
        .is_err());

        let ok_pure = parse_and_rewrite_command_install_unchecked(
            "pip install opencv-python-headless==5.1.0.95",
            py,
            &cache,
            &target,
            None,
        )
        .unwrap();
        assert_eq!(ok_pure.tool_id, "cmd-opencv");
        assert!(ok_pure.display_command.contains("--target"));
        assert!(ok_pure
            .display_command
            .contains("opencv-python-headless==5.1.0.95"));

        // Verify live OS elevation guard (blocks elevated CI runneradmin, permits standard user)
        let gated_res = parse_and_rewrite_command_install(
            "pip install opencv-python-headless==5.1.0.95",
            py,
            &cache,
            &target,
            None,
        );
        if framora_sandbox::current_process_is_elevated() {
            let err = gated_res.unwrap_err();
            assert!(err.contains("ADMIN_ELEVATION_FORBIDDEN"), "{err}");
        } else {
            let ok = gated_res.unwrap();
            assert_eq!(ok.tool_id, "cmd-opencv");
        }
    }
}
