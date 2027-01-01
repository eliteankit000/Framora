use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

const WINDOWS_RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

pub fn sha256_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

/// Computes streaming SHA-256 hex digest and byte length of a file without buffering the entire file.
pub fn sha256_file(path: &Path) -> Result<(String, u64), String> {
    let mut file =
        std::fs::File::open(path).map_err(|e| format!("Failed opening file for hashing: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("Failed reading file during SHA-256 check: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total += n as u64;
    }
    Ok((hex::encode(hasher.finalize()), total))
}

/// Returns `true` if `path` is a symlink or (on Windows) an NTFS reparse point/junction.
pub fn is_reparse_or_symlink(path: &Path) -> std::io::Result<bool> {
    let meta = std::fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() {
        return Ok(true);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
        if (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0 {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Validates a relative path strictly against traversal, absolute prefixes, UNC paths,
/// NTFS alternate data streams (`:`), and Windows reserved device names.
pub fn validate_relative_path(rel: &str) -> Result<PathBuf, String> {
    if rel.trim().is_empty()
        || rel.contains('\0')
        || rel.chars().any(|c| c.is_control() || c == '\u{FFFD}')
    {
        return Err(
            "Relative path must be valid non-empty UTF-8 with no control or NUL characters"
                .to_string(),
        );
    }
    if rel.starts_with('/') || rel.starts_with('\\') || rel.starts_with("//") {
        return Err(format!("Absolute or UNC path rejected: {rel}"));
    }
    if rel.contains(':') {
        return Err(format!(
            "Drive prefix or NTFS alternate data stream rejected: {rel}"
        ));
    }

    let mut clean = PathBuf::new();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                let upper = s.split('.').next().unwrap_or("").to_ascii_uppercase();
                if WINDOWS_RESERVED_NAMES.contains(&upper.as_str()) {
                    return Err(format!("Reserved device filename rejected: {s}"));
                }
                clean.push(seg);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Path traversal component rejected: {rel}"));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("Resolved relative path is empty".to_string());
    }
    Ok(clean)
}

/// Resolves `rel` strictly inside `root`, rejecting symlink/junction escapes for existing paths.
pub fn resolve_contained_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let clean_rel = validate_relative_path(rel)?;
    let canon_root = std::fs::canonicalize(root)
        .map_err(|e| format!("Root directory cannot be canonicalized: {e}"))?;
    let candidate = canon_root.join(&clean_rel);

    if candidate.exists() {
        let canon_cand = std::fs::canonicalize(&candidate)
            .map_err(|e| format!("Target path cannot be canonicalized: {e}"))?;
        if !canon_cand.starts_with(&canon_root) {
            return Err(format!("Symlink/junction escape blocked: {rel}"));
        }
        return Ok(canon_cand);
    }

    // Walk deepest existing ancestor to ensure no symlink ancestor escapes `root`
    let mut ancestor = candidate.as_path();
    while let Some(parent) = ancestor.parent() {
        if parent.exists() {
            let canon_parent = std::fs::canonicalize(parent)
                .map_err(|e| format!("Parent directory cannot be canonicalized: {e}"))?;
            if !canon_parent.starts_with(&canon_root) {
                return Err(format!("Parent symlink escape blocked: {rel}"));
            }
            break;
        }
        ancestor = parent;
    }

    Ok(candidate)
}

/// Writes bytes atomically via temp file + fsync + rename inside the same directory.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Atomic write target has no parent directory".to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent dir: {e}"))?;

    let tmp_name = format!(
        ".{}.{}.tmp",
        target.file_name().unwrap_or_default().to_string_lossy(),
        uuid::Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);
    {
        let mut f = std::fs::File::create(&tmp_path)
            .map_err(|e| format!("Failed creating temp file: {e}"))?;
        f.write_all(bytes)
            .map_err(|e| format!("Failed writing temp file: {e}"))?;
        f.sync_all()
            .map_err(|e| format!("Failed syncing temp file: {e}"))?;
    }
    std::fs::rename(&tmp_path, target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp_path);
        format!("Failed committing atomic rename: {e}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_traversal_unc_ads_and_reserved_names() {
        assert!(validate_relative_path("../escape.txt").is_err());
        assert!(validate_relative_path("a/../../b").is_err());
        assert!(validate_relative_path("\\\\server\\share\\x").is_err());
        assert!(validate_relative_path("file.txt:stream").is_err());
        assert!(validate_relative_path("CON.json").is_err());
        assert!(validate_relative_path("assets/clip_01.mp4").is_ok());
    }
}
