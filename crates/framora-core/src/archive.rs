use crate::path_guard::validate_relative_path;
use std::io::{Read, Write};
use std::path::Path;
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

const MAX_ZIP_ENTRIES: usize = 10_000;
const MAX_SINGLE_ENTRY_BYTES: u64 = 2 * 1024 * 1024 * 1024; // 2 GiB
const MAX_TOTAL_UNPACKED_BYTES: u64 = 10 * 1024 * 1024 * 1024; // 10 GiB
const MAX_COMPRESSION_RATIO: u64 = 200;

/// Exports a `.framora` project directory to a ZIP archive, excluding rebuildable `cache/` by default.
pub fn export_project_zip(
    project_root: &Path,
    output_zip: &Path,
    include_cache: bool,
) -> Result<u64, String> {
    let file = std::fs::File::create(output_zip)
        .map_err(|e| format!("Failed creating export zip: {e}"))?;
    let mut writer = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut count = 0u64;

    for entry in WalkDir::new(project_root).follow_links(false) {
        let entry = entry.map_err(|e| format!("Export walk error: {e}"))?;
        if !entry.file_type().is_file() {
            continue;
        }
        let rel = entry
            .path()
            .strip_prefix(project_root)
            .map_err(|_| "Export strip_prefix failed".to_string())?;
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if !include_cache && (rel_str == "cache" || rel_str.starts_with("cache/")) {
            continue;
        }
        writer
            .start_file(&rel_str, opts)
            .map_err(|e| format!("Zip start_file error: {e}"))?;
        let mut f = std::fs::File::open(entry.path()).map_err(|e| e.to_string())?;
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = f.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            writer.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        }
        count += 1;
    }

    writer
        .finish()
        .map_err(|e| format!("Zip finish error: {e}"))?;
    Ok(count)
}

/// Imports a `.framora` project ZIP strictly enforcing zip-slip protection, entry caps,
/// decompression-bomb ratio checks, and total unpacked size limits.
pub fn import_project_zip_safe(zip_path: &Path, dest_dir: &Path) -> Result<usize, String> {
    let file = std::fs::File::open(zip_path).map_err(|e| format!("Failed opening zip: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(format!("Zip exceeds entry limit ({MAX_ZIP_ENTRIES})"));
    }

    std::fs::create_dir_all(dest_dir).map_err(|e| format!("Failed creating dest dir: {e}"))?;
    let mut total_unpacked = 0u64;
    let mut written_files = 0usize;

    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("Zip entry read error: {e}"))?;
        if entry.is_symlink() {
            return Err("Symlink entry inside project archive rejected".to_string());
        }
        let clean_rel = validate_relative_path(entry.name())?;
        if entry.is_dir() {
            std::fs::create_dir_all(dest_dir.join(&clean_rel)).map_err(|e| e.to_string())?;
            continue;
        }
        let size = entry.size();
        let compressed = entry.compressed_size().max(1);
        if size > MAX_SINGLE_ENTRY_BYTES {
            return Err(format!(
                "Zip entry exceeds single-file cap: {}",
                entry.name()
            ));
        }
        if size > 1024 * 1024 && size / compressed > MAX_COMPRESSION_RATIO {
            return Err(format!(
                "Suspicious compression ratio (zip bomb guard): {}",
                entry.name()
            ));
        }
        total_unpacked = total_unpacked.saturating_add(size);
        if total_unpacked > MAX_TOTAL_UNPACKED_BYTES {
            return Err("Archive exceeds total unpacked size limit".to_string());
        }

        let target = dest_dir.join(&clean_rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::File::create(&target).map_err(|e| e.to_string())?;
        let mut limited = entry.take(MAX_SINGLE_ENTRY_BYTES + 1);
        let copied = std::io::copy(&mut limited, &mut out).map_err(|e| e.to_string())?;
        if copied > MAX_SINGLE_ENTRY_BYTES {
            let _ = std::fs::remove_file(&target);
            return Err("Decompressed stream exceeded declared single-file limit".to_string());
        }
        written_files += 1;
    }

    Ok(written_files)
}
