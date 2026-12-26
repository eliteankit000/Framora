use crate::error::SandboxError;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AclJournalRecord {
    pub job_id: String,
    pub owner_pid: u32,
    pub profile_name: String,
    pub sid_string: String,
    pub granted_paths: Vec<PathBuf>,
}

pub fn write_journal_atomic(
    journal_dir: &Path,
    record: &AclJournalRecord,
) -> Result<PathBuf, SandboxError> {
    std::fs::create_dir_all(journal_dir)
        .map_err(|e| SandboxError::JournalIo(format!("Failed creating journal dir: {e}")))?;
    let final_path = journal_dir.join(format!("{}.json", record.job_id));
    let tmp_path = journal_dir.join(format!(".{}.{}.tmp", record.job_id, Uuid::new_v4()));
    let bytes = serde_json::to_vec_pretty(record)
        .map_err(|e| SandboxError::JournalIo(format!("Journal serialize failed: {e}")))?;

    {
        let mut f = std::fs::File::create(&tmp_path)
            .map_err(|e| SandboxError::JournalIo(format!("Journal create failed: {e}")))?;
        f.write_all(&bytes)
            .map_err(|e| SandboxError::JournalIo(format!("Journal write failed: {e}")))?;
        f.sync_all()
            .map_err(|e| SandboxError::JournalIo(format!("Journal fsync failed: {e}")))?;
    }
    std::fs::rename(&tmp_path, &final_path)
        .map_err(|e| SandboxError::JournalIo(format!("Journal atomic rename failed: {e}")))?;
    Ok(final_path)
}

pub fn remove_journal(path: &Path) {
    let _ = std::fs::remove_file(path);
}

pub fn load_all_journals(journal_dir: &Path) -> Vec<(PathBuf, AclJournalRecord)> {
    let Ok(entries) = std::fs::read_dir(journal_dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) != Some("json") {
            continue;
        }
        if let Ok(raw) = std::fs::read(&path) {
            if let Ok(rec) = serde_json::from_slice::<AclJournalRecord>(&raw) {
                out.push((path, rec));
            }
        }
    }
    out
}
