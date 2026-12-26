use crate::path_guard::{resolve_contained_path, sha256_bytes, write_atomic};
use crate::project::{load_project, ProjectManifest};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevisionRecord {
    pub revision_id: String,
    pub parent_revision_id: Option<String>,
    pub content_hash: String,
    pub summary: String,
    pub approved_by_actor_kind: String,
    pub approved_at: String,
    pub files: Vec<String>,
    pub rolled_back_from: Option<String>,
}

/// Commits an immutable revision bound to an explicit user approval (never AI/model).
pub fn commit_revision(
    project_root: &Path,
    summary: &str,
    files: Vec<String>,
    content_hash: &str,
    approved_by_actor_kind: &str,
    rolled_back_from: Option<String>,
) -> Result<RevisionRecord, String> {
    if approved_by_actor_kind != "user" {
        return Err(
            "AI_SELF_APPROVAL_FORBIDDEN: Only an explicit user approval may commit a revision"
                .to_string(),
        );
    }
    let mut manifest: ProjectManifest = load_project(project_root)?;
    let rev_id = format!("rev_{}", &uuid::Uuid::new_v4().simple().to_string()[..12]);
    let now = Utc::now().to_rfc3339();
    let rec = RevisionRecord {
        revision_id: rev_id.clone(),
        parent_revision_id: manifest.active_revision_id.clone(),
        content_hash: content_hash.to_string(),
        summary: summary.trim().to_string(),
        approved_by_actor_kind: "user".to_string(),
        approved_at: now.clone(),
        files,
        rolled_back_from,
    };

    let rev_rel = format!("revisions/{rev_id}.json");
    let rev_path = resolve_contained_path(project_root, &rev_rel)?;
    if rev_path.exists() {
        return Err("Refusing to overwrite immutable revision".to_string());
    }
    let encoded = serde_json::to_vec_pretty(&rec).map_err(|e| e.to_string())?;
    write_atomic(&rev_path, &encoded)?;

    manifest.active_revision_id = Some(rev_id);
    manifest.updated_at = now;
    let m_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    write_atomic(
        &resolve_contained_path(project_root, "project.json")?,
        &m_bytes,
    )?;

    Ok(rec)
}

/// Forward-only rollback: creates a brand-new immutable revision pointing at `target_revision_id`.
pub fn rollback_to_revision(
    project_root: &Path,
    target_revision_id: &str,
    approved_by_actor_kind: &str,
) -> Result<RevisionRecord, String> {
    let target_rel = format!("revisions/{target_revision_id}.json");
    let target_path = resolve_contained_path(project_root, &target_rel)?;
    let raw = std::fs::read_to_string(&target_path)
        .map_err(|_| format!("Target revision '{target_revision_id}' not found"))?;
    let target: RevisionRecord =
        serde_json::from_str(&raw).map_err(|e| format!("Corrupt revision file: {e}"))?;
    let next_hash =
        sha256_bytes(format!("rollback:{}:{}", target.revision_id, target.content_hash).as_bytes());
    commit_revision(
        project_root,
        &format!("Rollback to {}", target.revision_id),
        target.files,
        &next_hash,
        approved_by_actor_kind,
        Some(target.revision_id),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::project::create_project;

    #[test]
    fn enforces_user_only_approval_and_forward_rollback() {
        let tmp = tempfile::tempdir().unwrap();
        let (root, _) = create_project(tmp.path(), "Rev Test", "16:9", 1920, 1080, 30, 1).unwrap();
        assert!(commit_revision(&root, "AI attempt", vec![], "h1", "ai", None).is_err());

        let r1 = commit_revision(
            &root,
            "Initial cut",
            vec!["graph/timeline.json".into()],
            "hash1",
            "user",
            None,
        )
        .unwrap();
        let r2 = commit_revision(
            &root,
            "Second cut",
            vec!["graph/timeline.json".into()],
            "hash2",
            "user",
            None,
        )
        .unwrap();
        assert_eq!(
            r2.parent_revision_id.as_deref(),
            Some(r1.revision_id.as_str())
        );

        let r3 = rollback_to_revision(&root, &r1.revision_id, "user").unwrap();
        assert_eq!(
            r3.parent_revision_id.as_deref(),
            Some(r2.revision_id.as_str())
        );
        assert_eq!(
            r3.rolled_back_from.as_deref(),
            Some(r1.revision_id.as_str())
        );
    }
}
