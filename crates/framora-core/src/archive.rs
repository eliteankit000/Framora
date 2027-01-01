use crate::assets::verify_project_assets_integrity;
use crate::path_guard::{is_reparse_or_symlink, resolve_contained_path, validate_relative_path};
use crate::project::{load_project, migrate_project_manifest};
use crate::revisions::RevisionRecord;
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::Path;
use walkdir::WalkDir;
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

const MAX_ZIP_ENTRIES: usize = 10_000;
const MAX_SINGLE_ENTRY_BYTES: u64 = 2 * 1024 * 1024 * 1024; // 2 GiB
const MAX_TOTAL_UNPACKED_BYTES: u64 = 10 * 1024 * 1024 * 1024; // 10 GiB
const MAX_MANIFEST_ENTRY_BYTES: u64 = 1024 * 1024; // 1 MiB
const MAX_COMPRESSION_RATIO: u64 = 200;
const RATIO_CHECK_MIN_BYTES: u64 = 512 * 1024; // 512 KiB

const FORBIDDEN_EXECUTABLE_EXTS: &[&str] = &[
    "exe", "dll", "sys", "drv", "ocx", "scr", "cpl", "msi", "msix", "bat", "cmd", "ps1", "psm1",
    "psd1", "vbs", "vbe", "wsf", "wsh", "hta", "com", "pif", "lnk", "jar", "reg", "msc", "vb",
    "inf",
];

fn has_forbidden_extension(rel: &Path) -> bool {
    rel.extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            let low = ext.to_ascii_lowercase();
            FORBIDDEN_EXECUTABLE_EXTS.contains(&low.as_str())
        })
        .unwrap_or(false)
}

fn check_ratio(unpacked: u64, compressed: u64, entry_name: &str) -> Result<(), String> {
    if unpacked > RATIO_CHECK_MIN_BYTES && unpacked / compressed.max(1) > MAX_COMPRESSION_RATIO {
        return Err(format!(
            "Suspicious compression ratio (zip bomb guard): {entry_name}"
        ));
    }
    Ok(())
}

/// Exports a `.framora` project directory atomically to a `.framora.zip` archive after verifying
/// manifest & asset SHA-256 integrity, excluding rebuildable `cache/` and incomplete `.tmp` files.
pub fn export_project_zip(
    project_root: &Path,
    output_zip: &Path,
    include_cache: bool,
) -> Result<u64, String> {
    if is_reparse_or_symlink(project_root).unwrap_or(true) {
        return Err("Refusing to export symlinked project root".to_string());
    }
    load_project(project_root)?;
    let report = verify_project_assets_integrity(project_root)?;
    if !report.ok {
        return Err(format!(
            "ARCHIVE_EXPORT_BLOCKED: Asset integrity check failed: {}",
            report.errors.join("; ")
        ));
    }

    let parent = output_zip
        .parent()
        .ok_or_else(|| "Export output ZIP path has no parent directory".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("Failed creating export output directory: {e}"))?;
    let tmp_zip = parent.join(format!(".export_{}.zip.tmp", uuid::Uuid::new_v4().simple()));

    let write_res: Result<u64, String> = (|| {
        let file = std::fs::File::create(&tmp_zip)
            .map_err(|e| format!("Failed creating temp export zip: {e}"))?;
        let mut writer = ZipWriter::new(file);
        let opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut count = 0u64;

        for entry in WalkDir::new(project_root).follow_links(false) {
            let entry = entry.map_err(|e| format!("Export walk error: {e}"))?;
            if is_reparse_or_symlink(entry.path()).unwrap_or(true) {
                return Err(format!(
                    "Refusing symlink/reparse entry during export: {}",
                    entry.path().display()
                ));
            }
            if !entry.file_type().is_file() {
                continue;
            }
            let file_name = entry.file_name().to_string_lossy();
            if file_name.ends_with(".tmp") || file_name == "autosave.json" {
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

        let inner_file = writer
            .finish()
            .map_err(|e| format!("Zip finish error: {e}"))?;
        let _ = inner_file.sync_all();
        drop(inner_file);

        // Self-check exported archive readability before committing atomically.
        let verify_f = std::fs::File::open(&tmp_zip)
            .map_err(|e| format!("Failed opening staged zip for verification: {e}"))?;
        ZipArchive::new(verify_f).map_err(|e| format!("Staged export zip invalid: {e}"))?;

        std::fs::rename(&tmp_zip, output_zip)
            .map_err(|e| format!("Failed finalizing export zip: {e}"))?;
        Ok(count)
    })();

    if write_res.is_err() {
        let _ = std::fs::remove_file(&tmp_zip);
    }
    write_res
}

/// Extracts a generic ZIP archive (skill package or verified tool distribution) into `dest_dir`
/// while enforcing symlink/reparse rejection, zip-slip bounds, case-insensitive NTFS collision
/// rejection, ratio/budget caps, and optional executable blocking.
pub fn extract_zip_archive_safe(
    zip_path: &Path,
    dest_dir: &Path,
    block_executables: bool,
) -> Result<usize, String> {
    extract_zip_core(zip_path, dest_dir, block_executables, false)
}

/// Imports a `.framora` project ZIP strictly enforcing pre-extraction manifest/schema validation,
/// zip-slip & symlink/reparse rejection, case-insensitive collision rejection, executable blocking,
/// actual decompression bomb caps, and full post-extraction SHA-256 asset integrity verification.
pub fn import_project_zip_safe(zip_path: &Path, dest_dir: &Path) -> Result<usize, String> {
    extract_zip_core(zip_path, dest_dir, true, true)
}

fn extract_zip_core(
    zip_path: &Path,
    dest_dir: &Path,
    block_executables: bool,
    require_project_manifest: bool,
) -> Result<usize, String> {
    if is_reparse_or_symlink(zip_path).map_err(|e| format!("Failed inspecting zip path: {e}"))? {
        return Err("UNSAFE_ARCHIVE_SYMLINK: Symlink/reparse ZIP path rejected".to_string());
    }
    let file = std::fs::File::open(zip_path).map_err(|e| format!("Failed opening zip: {e}"))?;
    let mut archive = ZipArchive::new(file).map_err(|e| format!("Invalid zip archive: {e}"))?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err(format!("Zip exceeds entry limit ({MAX_ZIP_ENTRIES})"));
    }

    // Pass 1: Validate central directory metadata, paths, collisions, symlinks, executables, and
    // manifest presence BEFORE creating or writing payload files into `dest_dir`.
    let mut seen_paths_lower = HashSet::new();
    let mut declared_total = 0u64;
    let mut manifest_index: Option<usize> = None;
    let mut assets_index_entry: Option<usize> = None;

    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("Zip entry read error: {e}"))?;
        if entry.is_symlink() {
            return Err("Symlink entry inside project archive rejected".to_string());
        }
        if std::str::from_utf8(entry.name_raw()).is_err() {
            return Err("Invalid non-UTF-8 filename inside archive rejected".to_string());
        }
        if let Some(mode) = entry.unix_mode() {
            let ftype = mode & 0o170000;
            if ftype != 0 && ftype != 0o100000 && ftype != 0o040000 {
                return Err(format!("Special mode entry rejected: {}", entry.name()));
            }
        }
        let clean_rel = validate_relative_path(entry.name())?;
        let norm_rel = clean_rel.to_string_lossy().replace('\\', "/");
        let norm_lower = norm_rel.to_ascii_lowercase();
        if !seen_paths_lower.insert(norm_lower) {
            return Err(format!(
                "Duplicate or case-colliding archive entry rejected: {}",
                entry.name()
            ));
        }
        if entry.is_dir() {
            continue;
        }
        if block_executables && has_forbidden_extension(&clean_rel) {
            return Err(format!(
                "Forbidden executable file rejected in project archive: {}",
                entry.name()
            ));
        }
        let size = entry.size();
        let compressed = entry.compressed_size();
        if size > MAX_SINGLE_ENTRY_BYTES {
            return Err(format!(
                "Zip entry exceeds single-file cap: {}",
                entry.name()
            ));
        }
        check_ratio(size, compressed, entry.name())?;
        declared_total = declared_total.saturating_add(size);
        if declared_total > MAX_TOTAL_UNPACKED_BYTES {
            return Err("Archive exceeds total unpacked size limit".to_string());
        }
        if norm_rel == "project.json" {
            manifest_index = Some(i);
        } else if norm_rel == "assets/assets_index.json" {
            assets_index_entry = Some(i);
        }
    }

    if require_project_manifest {
        let m_idx = manifest_index
            .ok_or_else(|| "MISSING_MANIFEST: Archive missing required project.json".to_string())?;
        let a_idx = assets_index_entry.ok_or_else(|| {
            "MISSING_ASSETS_INDEX: Archive missing required assets/assets_index.json".to_string()
        })?;
        {
            let m_entry = archive
                .by_index(m_idx)
                .map_err(|e| format!("Failed reading project.json entry: {e}"))?;
            if m_entry.size() > MAX_MANIFEST_ENTRY_BYTES {
                return Err("project.json exceeds 1 MiB limit".to_string());
            }
            let mut raw_buf = Vec::new();
            m_entry
                .take(MAX_MANIFEST_ENTRY_BYTES + 1)
                .read_to_end(&mut raw_buf)
                .map_err(|e| format!("Failed reading project.json: {e}"))?;
            if raw_buf.len() as u64 > MAX_MANIFEST_ENTRY_BYTES {
                return Err("project.json stream exceeded 1 MiB limit".to_string());
            }
            let val: serde_json::Value = serde_json::from_slice(&raw_buf)
                .map_err(|e| format!("Malformed project.json in archive: {e}"))?;
            migrate_project_manifest(val)?;
        }
        {
            let a_entry = archive
                .by_index(a_idx)
                .map_err(|e| format!("Failed reading assets_index.json entry: {e}"))?;
            if a_entry.size() > MAX_MANIFEST_ENTRY_BYTES {
                return Err("assets/assets_index.json exceeds 1 MiB limit".to_string());
            }
            let mut raw_buf = Vec::new();
            a_entry
                .take(MAX_MANIFEST_ENTRY_BYTES + 1)
                .read_to_end(&mut raw_buf)
                .map_err(|e| format!("Failed reading assets_index.json: {e}"))?;
            if raw_buf.len() as u64 > MAX_MANIFEST_ENTRY_BYTES {
                return Err("assets/assets_index.json stream exceeded 1 MiB limit".to_string());
            }
            let _: Vec<crate::assets::AssetRecord> = serde_json::from_slice(&raw_buf)
                .map_err(|e| format!("Malformed assets/assets_index.json in archive: {e}"))?;
        }
    }

    // Pass 2: Extract bounded entries into isolated staging `dest_dir`, cleaning up on any failure.
    std::fs::create_dir_all(dest_dir).map_err(|e| format!("Failed creating dest dir: {e}"))?;
    let extract_res: Result<usize, String> = (|| {
        let mut total_actual_unpacked = 0u64;
        let mut written_files = 0usize;

        for i in 0..archive.len() {
            let entry = archive
                .by_index(i)
                .map_err(|e| format!("Zip entry read error: {e}"))?;
            let clean_rel = validate_relative_path(entry.name())?;
            if entry.is_dir() {
                let dir_target = dest_dir.join(&clean_rel);
                std::fs::create_dir_all(&dir_target).map_err(|e| e.to_string())?;
                continue;
            }
            let declared_size = entry.size();
            let compressed = entry.compressed_size();
            let remaining = MAX_TOTAL_UNPACKED_BYTES.saturating_sub(total_actual_unpacked);
            let entry_cap = declared_size.min(remaining);

            let target = dest_dir.join(&clean_rel);
            if target.exists() && is_reparse_or_symlink(&target).unwrap_or(true) {
                return Err("Extraction target cannot be a symlink/reparse point".to_string());
            }
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let mut out = std::fs::File::create(&target).map_err(|e| e.to_string())?;
            let mut limited = entry.take(entry_cap.saturating_add(1));
            let copied = std::io::copy(&mut limited, &mut out).map_err(|e| e.to_string())?;
            if copied > entry_cap || copied != declared_size {
                let _ = std::fs::remove_file(&target);
                return Err(
                    "Decompressed stream exceeded declared size or archive budget".to_string(),
                );
            }
            check_ratio(copied, compressed, &clean_rel.to_string_lossy())?;
            total_actual_unpacked = total_actual_unpacked.saturating_add(copied);
            written_files += 1;
        }

        if require_project_manifest {
            // Pass 3: Post-extraction containment + manifest + asset SHA-256 + revision validation.
            load_project(dest_dir)?;
            let tl_path = resolve_contained_path(dest_dir, "graph/timeline.json")?;
            if tl_path.is_file() {
                let raw = std::fs::read_to_string(&tl_path)
                    .map_err(|e| format!("Failed reading imported timeline.json: {e}"))?;
                let _: serde_json::Value = serde_json::from_str(&raw)
                    .map_err(|e| format!("Invalid timeline.json in archive: {e}"))?;
            }
            let rev_dir = resolve_contained_path(dest_dir, "revisions")?;
            if rev_dir.is_dir() {
                for ent in std::fs::read_dir(&rev_dir)
                    .map_err(|e| format!("Failed reading revisions dir: {e}"))?
                    .flatten()
                {
                    let p = ent.path();
                    if p.is_file() && p.extension().and_then(|e| e.to_str()) == Some("json") {
                        let raw = std::fs::read_to_string(&p)
                            .map_err(|e| format!("Failed reading revision file: {e}"))?;
                        let _: RevisionRecord = serde_json::from_str(&raw)
                            .map_err(|e| format!("Invalid revision JSON in archive: {e}"))?;
                    }
                }
            }
            let integrity = verify_project_assets_integrity(dest_dir)?;
            if !integrity.ok {
                return Err(format!(
                    "ARCHIVE_ASSET_INTEGRITY_FAILED: {}",
                    integrity.errors.join("; ")
                ));
            }
        }

        Ok(written_files)
    })();

    if extract_res.is_err() {
        let _ = std::fs::remove_dir_all(dest_dir);
    }
    extract_res
}
