use crate::error::SandboxError;
use std::path::{Component, Path, PathBuf};

const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Validates raw path syntax against traversal, UNC shares, device namespaces,
/// alternate data streams, and Windows reserved device filenames.
pub fn validate_raw_host_path(path: &Path) -> Result<(), SandboxError> {
    let raw = path.to_string_lossy();
    if raw.trim().is_empty() || raw.contains('\0') {
        return Err(SandboxError::UnsafePath {
            path: path.to_path_buf(),
            reason: "Path is empty or contains NUL bytes".to_string(),
        });
    }
    if !path.is_absolute() {
        return Err(SandboxError::UnsafePath {
            path: path.to_path_buf(),
            reason: "Path must be absolute".to_string(),
        });
    }
    if raw.starts_with(r"\\") || raw.starts_with("//") {
        return Err(SandboxError::UnsafePath {
            path: path.to_path_buf(),
            reason: "UNC or Win32 device namespace path rejected".to_string(),
        });
    }

    // Reject colons outside the single drive letter prefix (`C:\...`) to block NTFS ADS.
    let after_drive = raw.get(2..).unwrap_or(&raw);
    if raw.len() >= 2 && raw.as_bytes()[1] == b':' {
        if !raw.as_bytes()[0].is_ascii_alphabetic() || after_drive.contains(':') {
            return Err(SandboxError::UnsafePath {
                path: path.to_path_buf(),
                reason: "Invalid drive prefix or NTFS alternate data stream rejected".to_string(),
            });
        }
    } else if raw.contains(':') {
        return Err(SandboxError::UnsafePath {
            path: path.to_path_buf(),
            reason: "Unexpected colon (NTFS alternate data stream rejected)".to_string(),
        });
    }

    for comp in path.components() {
        match comp {
            Component::ParentDir => {
                return Err(SandboxError::UnsafePath {
                    path: path.to_path_buf(),
                    reason: "Parent traversal '..' rejected".to_string(),
                });
            }
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                let stem = s.split('.').next().unwrap_or("").to_ascii_uppercase();
                if WINDOWS_RESERVED_NAMES.contains(&stem.as_str()) {
                    return Err(SandboxError::UnsafePath {
                        path: path.to_path_buf(),
                        reason: format!("Reserved Windows device name '{s}' rejected"),
                    });
                }
            }
            Component::Prefix(_) | Component::RootDir | Component::CurDir => {}
        }
    }

    Ok(())
}

/// Strips `\\?\` only when canonicalization produced a standard `\\?\C:\...` local drive path.
/// Fails closed on `\\?\UNC\...` or any unexpected namespace.
pub fn normalize_win32_canonical(canon: &Path) -> Result<PathBuf, SandboxError> {
    let raw = canon.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        return Err(SandboxError::UnsafePath {
            path: PathBuf::from(rest),
            reason: "UNC network path rejected after canonicalization".to_string(),
        });
    }
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        let b = rest.as_bytes();
        if b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\' {
            return Ok(PathBuf::from(rest));
        }
        return Err(SandboxError::UnsafePath {
            path: canon.to_path_buf(),
            reason: "Non-drive Win32 device namespace rejected".to_string(),
        });
    }
    Ok(canon.to_path_buf())
}

#[cfg(windows)]
pub(crate) fn is_reparse_or_symlink(path: &Path) -> Result<bool, SandboxError> {
    use std::os::windows::fs::MetadataExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    let meta = std::fs::symlink_metadata(path).map_err(|e| SandboxError::UnsafePath {
        path: path.to_path_buf(),
        reason: format!("Failed reading metadata: {e}"),
    })?;
    Ok(meta.file_type().is_symlink()
        || (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0)
}

#[cfg(not(windows))]
pub(crate) fn is_reparse_or_symlink(path: &Path) -> Result<bool, SandboxError> {
    let meta = std::fs::symlink_metadata(path).map_err(|e| SandboxError::UnsafePath {
        path: path.to_path_buf(),
        reason: format!("Failed reading metadata: {e}"),
    })?;
    Ok(meta.file_type().is_symlink())
}

/// Ensures neither `path` nor any existing ancestor/descendant (when checking trees) is a symlink or NTFS junction.
pub fn reject_reparse_points_along_path(path: &Path) -> Result<(), SandboxError> {
    let mut cur = PathBuf::new();
    for comp in path.components() {
        cur.push(comp);
        if matches!(comp, Component::Prefix(_) | Component::RootDir) {
            continue;
        }
        if cur.exists() && is_reparse_or_symlink(&cur)? {
            return Err(SandboxError::ReparsePointDetected(cur));
        }
    }
    Ok(())
}

/// Rejects files with `nNumberOfLinks > 1` on Windows to stop hard-link privilege tricks inside job workspaces.
#[cfg(windows)]
pub fn check_single_link_file(path: &Path) -> Result<(), SandboxError> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_NORMAL,
        FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
        OPEN_EXISTING,
    };

    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let handle = unsafe {
        CreateFileW(
            wide.as_ptr(),
            0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            std::ptr::null(),
            OPEN_EXISTING,
            FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT,
            std::ptr::null_mut(),
        )
    };
    if handle == INVALID_HANDLE_VALUE {
        return Err(SandboxError::UnsafePath {
            path: path.to_path_buf(),
            reason: format!(
                "Unable to inspect link count: {}",
                std::io::Error::last_os_error()
            ),
        });
    }
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    let ok = unsafe { GetFileInformationByHandle(handle, &mut info) };
    unsafe { CloseHandle(handle) };
    if ok == 0 {
        return Err(SandboxError::UnsafePath {
            path: path.to_path_buf(),
            reason: "GetFileInformationByHandle failed".to_string(),
        });
    }
    if info.nNumberOfLinks > 1 {
        return Err(SandboxError::HardLinkDetected {
            path: path.to_path_buf(),
            link_count: info.nNumberOfLinks,
        });
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn check_single_link_file(_path: &Path) -> Result<(), SandboxError> {
    Ok(())
}

/// Validates a path recursively for symlinks/junctions (and optionally hardlinks for non-system workspaces).
pub fn inspect_tree_safety(
    root: &Path,
    check_hardlinks: bool,
    depth: usize,
) -> Result<(), SandboxError> {
    if depth > 64 {
        return Err(SandboxError::UnsafePath {
            path: root.to_path_buf(),
            reason: "Directory nesting exceeded depth limit (64)".to_string(),
        });
    }
    if is_reparse_or_symlink(root)? {
        return Err(SandboxError::ReparsePointDetected(root.to_path_buf()));
    }
    let meta = std::fs::symlink_metadata(root).map_err(|e| SandboxError::UnsafePath {
        path: root.to_path_buf(),
        reason: e.to_string(),
    })?;
    if meta.is_file() {
        if check_hardlinks {
            check_single_link_file(root)?;
        }
        return Ok(());
    }
    if meta.is_dir() {
        let entries = std::fs::read_dir(root).map_err(|e| SandboxError::UnsafePath {
            path: root.to_path_buf(),
            reason: format!("Failed reading dir: {e}"),
        })?;
        for entry in entries {
            let entry = entry.map_err(|e| SandboxError::UnsafePath {
                path: root.to_path_buf(),
                reason: e.to_string(),
            })?;
            inspect_tree_safety(&entry.path(), check_hardlinks, depth + 1)?;
        }
    }
    Ok(())
}

/// Requires the volume holding `canonical_path` to be NTFS with `FILE_PERSISTENT_ACLS`.
#[cfg(windows)]
pub fn verify_ntfs_persistent_acls(canonical_path: &Path) -> Result<(), SandboxError> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetVolumeInformationW;
    use windows_sys::Win32::System::SystemServices::FILE_PERSISTENT_ACLS;

    let raw = canonical_path.to_string_lossy();
    let bytes = raw.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' {
        return Err(SandboxError::UnsafePath {
            path: canonical_path.to_path_buf(),
            reason: "Expected local drive root for volume ACL verification".to_string(),
        });
    }
    let root_str = format!("{}:\\", raw.chars().next().unwrap());
    let wide_root: Vec<u16> = Path::new(&root_str)
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let mut fs_name_buf = [0u16; 64];
    let mut flags: u32 = 0;

    let ok = unsafe {
        GetVolumeInformationW(
            wide_root.as_ptr(),
            std::ptr::null_mut(),
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &mut flags,
            fs_name_buf.as_mut_ptr(),
            fs_name_buf.len() as u32,
        )
    };
    if ok == 0 {
        return Err(SandboxError::UnsupportedFilesystem {
            path: canonical_path.to_path_buf(),
            fs_name: format!("unknown (win32 {})", std::io::Error::last_os_error()),
        });
    }
    let len = fs_name_buf
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(fs_name_buf.len());
    let fs_name = String::from_utf16_lossy(&fs_name_buf[..len]);
    if (flags & FILE_PERSISTENT_ACLS) == 0 || !fs_name.eq_ignore_ascii_case("NTFS") {
        return Err(SandboxError::UnsupportedFilesystem {
            path: canonical_path.to_path_buf(),
            fs_name,
        });
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn verify_ntfs_persistent_acls(_canonical_path: &Path) -> Result<(), SandboxError> {
    Ok(())
}

/// Refuses to grant AppContainer ACEs on drive roots, user profile roots, or broad OS directories.
pub fn ensure_not_protected_grant_target(canonical_path: &Path) -> Result<(), SandboxError> {
    let norm = canonical_path
        .to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase();

    // Drive roots like `c:` or `c:\`
    if norm.len() <= 3 && norm.chars().nth(1) == Some(':') {
        return Err(SandboxError::ProtectedPathForbidden(
            canonical_path.to_path_buf(),
        ));
    }

    // Specific Windows OS / root folders
    let exact_forbidden_suffixes = [
        r":\users",
        r":\windows",
        r":\windows\system32",
        r":\windows\syswow64",
        r":\program files",
        r":\program files (x86)",
        r":\programdata",
    ];
    for suf in exact_forbidden_suffixes {
        if norm.ends_with(suf) && norm.len() == suf.len() + 1 {
            return Err(SandboxError::ProtectedPathForbidden(
                canonical_path.to_path_buf(),
            ));
        }
    }

    // Block `X:\Users\<account>` and sensitive profile top directories
    let parts: Vec<&str> = norm.split('\\').filter(|s| !s.is_empty()).collect();
    if parts.len() == 3 && parts[1] == "users" {
        return Err(SandboxError::ProtectedPathForbidden(
            canonical_path.to_path_buf(),
        ));
    }
    if parts.len() == 4
        && parts[1] == "users"
        && matches!(
            parts[3],
            "desktop" | "documents" | "downloads" | "appdata" | ".ssh" | ".aws" | ".gnupg"
        )
    {
        return Err(SandboxError::ProtectedPathForbidden(
            canonical_path.to_path_buf(),
        ));
    }
    if norm.ends_with(r"\appdata\local")
        || norm.ends_with(r"\appdata\roaming")
        || norm.ends_with(r"\appdata\local\temp")
    {
        return Err(SandboxError::ProtectedPathForbidden(
            canonical_path.to_path_buf(),
        ));
    }

    for env_key in ["USERPROFILE", "HOME", "APPDATA", "LOCALAPPDATA"] {
        if let Ok(val) = std::env::var(env_key) {
            let clean_env = val
                .replace('/', "\\")
                .trim_end_matches('\\')
                .to_ascii_lowercase();
            if !clean_env.is_empty() && norm == clean_env {
                return Err(SandboxError::ProtectedPathForbidden(
                    canonical_path.to_path_buf(),
                ));
            }
        }
    }

    Ok(())
}

/// Validates syntax, rejects reparse points, canonicalizes, checks NTFS ACL support,
/// and enforces protected-path exclusions.
pub fn canonicalize_verified_sandbox_path(
    path: &Path,
    for_acl_grant: bool,
    check_tree_hardlinks: bool,
) -> Result<PathBuf, SandboxError> {
    validate_raw_host_path(path)?;
    reject_reparse_points_along_path(path)?;
    let canon = std::fs::canonicalize(path).map_err(|e| SandboxError::UnsafePath {
        path: path.to_path_buf(),
        reason: format!("Canonicalization failed: {e}"),
    })?;
    let clean = normalize_win32_canonical(&canon)?;
    reject_reparse_points_along_path(&clean)?;
    verify_ntfs_persistent_acls(&clean)?;
    if for_acl_grant {
        ensure_not_protected_grant_target(&clean)?;
    }
    if check_tree_hardlinks {
        inspect_tree_safety(&clean, true, 0)?;
    } else if clean.exists() {
        inspect_tree_safety(&clean, false, 0)?;
    }
    Ok(clean)
}

/// Rejects Win32 command-line control-character smuggling (`NUL`, non-tab control chars, and
/// `CR`/`LF` outside an explicit `-c` interpreter script argument).
pub fn validate_sandbox_args(args: &[String]) -> Result<(), SandboxError> {
    for (idx, arg) in args.iter().enumerate() {
        let is_c_script_body = idx > 0 && args[idx - 1] == "-c";
        for ch in arg.chars() {
            if ch == '\0' || ch == '\x7f' {
                return Err(SandboxError::InvalidPolicy(format!(
                    "SANDBOX_UNSAFE_ARG_CONTROL_CHAR: argument index {idx} contains disallowed NUL/DEL byte"
                )));
            }
            if ch == '\r' || ch == '\n' {
                if !is_c_script_body {
                    return Err(SandboxError::InvalidPolicy(format!(
                        "SANDBOX_UNSAFE_ARG_CONTROL_CHAR: argument index {idx} contains disallowed CR/LF newline"
                    )));
                }
                continue;
            }
            if (ch as u32) < 0x20 && ch != '\t' {
                return Err(SandboxError::InvalidPolicy(format!(
                    "SANDBOX_UNSAFE_ARG_CONTROL_CHAR: argument index {idx} contains disallowed control char U+{:04X}",
                    ch as u32
                )));
            }
        }
    }
    Ok(())
}

/// Verifies that the canonicalized target executable is a regular file and, when pinned by policy,
/// matches the expected SHA-256 digest prior to process creation.
pub fn verify_executable_integrity(
    exe_canon: &Path,
    expected_sha256: Option<&str>,
) -> Result<(), SandboxError> {
    if !exe_canon.is_file() {
        return Err(SandboxError::UnsafePath {
            path: exe_canon.to_path_buf(),
            reason: "Executable is not a regular file".to_string(),
        });
    }
    if let Some(expected) = expected_sha256 {
        let trimmed = expected.trim();
        let (actual, _) = framora_core::path_guard::sha256_file(exe_canon).map_err(|reason| {
            SandboxError::UnsafePath {
                path: exe_canon.to_path_buf(),
                reason,
            }
        })?;
        if !actual.eq_ignore_ascii_case(trimmed) {
            return Err(SandboxError::UnsafePath {
                path: exe_canon.to_path_buf(),
                reason: format!(
                    "SANDBOX_EXECUTABLE_SHA256_MISMATCH: expected {trimmed}, got {actual}"
                ),
            });
        }
    }
    Ok(())
}
