use crate::catalog::{find_curated_skill, SkillSupportStatus, SkillTrustTier};
use chrono::Utc;
use framora_core::archive::extract_zip_archive_safe;
use framora_core::db::LocalDatabase;
use framora_core::path_guard::write_atomic;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillTriggerSource {
    InteractiveUserClick,
    CommandBar,
    AiChatProposal,
    VideoTranscriptText,
    WebPageText,
    ProjectFileText,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SkillActor {
    HumanUser,
    AiAssistant,
    UntrustedContent,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillPackageManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub description: String,
    pub default_engine: String,
    pub required_engines: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInstallPreview {
    pub preview_id: String,
    pub skill_id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub trust_tier: SkillTrustTier,
    pub archive_path: PathBuf,
    pub expected_sha256: String,
    pub manifest_sha256: String,
    pub install_dir: PathBuf,
    pub unverified_warning: String,
    pub proposed_by_ai: bool,
    pub is_update: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInstallApprovalReceipt {
    pub preview_id: String,
    pub skill_id: String,
    pub version: String,
    pub manifest_sha256: String,
    pub approval_nonce: String,
    pub actor: SkillActor,
    pub accepted_unverified_warning: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledSkillRecord {
    pub skill_id: String,
    pub version: String,
    pub trust_tier: String,
    pub sha256: String,
    pub enabled: bool,
    pub revoked: bool,
    pub revoke_reason: Option<String>,
    pub install_dir: PathBuf,
    pub manifest: SkillPackageManifest,
    pub installed_at: String,
}

#[derive(Debug, Clone)]
struct PendingSkillInstall {
    preview: SkillInstallPreview,
    staging_dir: PathBuf,
    manifest: SkillPackageManifest,
}

pub struct SkillManager {
    skills_root: PathBuf,
    pending: Mutex<HashMap<String, PendingSkillInstall>>,
    consumed_nonces: Mutex<HashSet<String>>,
}

pub fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    hex::encode(h.finalize())
}

pub fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let mut f =
        std::fs::File::open(path).map_err(|e| format!("Failed reading archive {path:?}: {e}"))?;
    let mut h = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf).map_err(|e| format!("Hash error: {e}"))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex::encode(h.finalize()))
}

fn validate_safe_segment(label: &str, raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 80
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        || trimmed.contains("..")
    {
        return Err(format!("INVALID_SKILL_SEGMENT ({label}): '{trimmed}'"));
    }
    Ok(trimmed.to_string())
}

pub fn validate_skill_manifest(manifest: &SkillPackageManifest) -> Result<(), String> {
    let _ = validate_safe_segment("skill_id", &manifest.id)?;
    let _ = validate_safe_segment("version", &manifest.version)?;
    if manifest.name.trim().is_empty() || manifest.author.trim().is_empty() {
        return Err("Skill manifest must include non-empty name and author".to_string());
    }
    let lowered_desc = format!(
        "{} {} {}",
        manifest.name, manifest.description, manifest.default_engine
    )
    .to_ascii_lowercase();
    for bad in [
        "sora",
        "runway",
        "kling",
        "pika",
        "yt-dlp",
        "youtube.com",
        "instagram.com",
        "http://",
        "https://",
        "runas",
        "powershell",
    ] {
        if lowered_desc.contains(bad) {
            return Err(format!(
                "SKILL_POLICY_VIOLATION: Forbidden capability reference '{bad}' in skill manifest"
            ));
        }
    }
    if matches!(
        manifest.default_engine.as_str(),
        "hyperframes" | "threejs" | "chromium"
    ) || manifest
        .required_engines
        .iter()
        .any(|e| matches!(e.as_str(), "hyperframes" | "threejs"))
    {
        return Err(
            "ENGINE_DISABLED: Chromium-based skills cannot be enabled while HyperFrames/Three.js remain disabled under ADR-001 Amendment 1 §1."
                .to_string(),
        );
    }
    if let Some(cur) = find_curated_skill(&manifest.id) {
        if cur.support_status == SkillSupportStatus::Disabled {
            return Err(format!(
                "SKILL_DISABLED: '{}': {}",
                cur.id,
                cur.disabled_reason.unwrap_or_default()
            ));
        }
    }
    Ok(())
}

pub fn check_skill_not_revoked(
    db: &LocalDatabase,
    skill_id: &str,
    version: &str,
) -> Result<(), String> {
    let mut stmt = db
        .conn()
        .prepare(
            "SELECT entity_kind, version_constraint, reason FROM revocations
             WHERE entity_kind IN ('skill', 'version') AND entity_id = ?1",
        )
        .map_err(|e| format!("Failed checking skill revocations: {e}"))?;
    let rows = stmt
        .query_map(params![skill_id], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|e| format!("Failed mapping revocations: {e}"))?;
    for r in rows {
        let (kind, ver_c, reason) = r.map_err(|e| format!("Revocation row error: {e}"))?;
        if kind == "skill"
            || ver_c.as_deref().is_none()
            || ver_c.as_deref() == Some(version)
            || ver_c.as_deref() == Some("*")
        {
            return Err(format!(
                "SKILL_REVOKED: Skill '{skill_id}@{version}' is revoked ({reason})"
            ));
        }
    }
    Ok(())
}

impl SkillManager {
    pub fn new(skills_root: PathBuf) -> Self {
        Self {
            skills_root,
            pending: Mutex::new(HashMap::new()),
            consumed_nonces: Mutex::new(HashSet::new()),
        }
    }

    pub fn installed_root(&self) -> PathBuf {
        self.skills_root.join("installed")
    }

    fn staging_root(&self) -> PathBuf {
        self.skills_root.join(".staging")
    }

    /// Creates a reviewable Tier-2 skill installation preview from a local `.zip` package.
    /// Untrusted video/web/project sources are rejected immediately; AI chat proposals produce
    /// a review card ONLY and still require explicit human consent + unverified warning acceptance.
    pub fn preview_tier2_install(
        &self,
        db: &LocalDatabase,
        archive_path: &Path,
        expected_sha256: &str,
        trigger: SkillTriggerSource,
        actor: SkillActor,
        is_update: bool,
    ) -> Result<SkillInstallPreview, String> {
        match trigger {
            SkillTriggerSource::VideoTranscriptText
            | SkillTriggerSource::WebPageText
            | SkillTriggerSource::ProjectFileText => {
                return Err(format!(
                    "UNTRUSTED_SKILL_TRIGGER_REJECTED: Source '{trigger:?}' cannot trigger skill installation."
                ));
            }
            SkillTriggerSource::InteractiveUserClick
            | SkillTriggerSource::CommandBar
            | SkillTriggerSource::AiChatProposal => {}
        }
        if actor == SkillActor::UntrustedContent {
            return Err(
                "UNTRUSTED_SKILL_ACTOR_REJECTED: Untrusted content cannot propose installs."
                    .to_string(),
            );
        }

        let clean_sha = expected_sha256.trim().to_ascii_lowercase();
        if clean_sha.len() != 64 || !clean_sha.chars().all(|c| c.is_ascii_hexdigit()) {
            return Err(
                "Expected 64-char hex SHA-256 checksum for Tier-2 skill archive".to_string(),
            );
        }
        let canon_archive = std::fs::canonicalize(archive_path)
            .map_err(|e| format!("Skill archive inaccessible: {e}"))?;
        let actual_sha = sha256_file_hex(&canon_archive)?;
        if actual_sha != clean_sha {
            return Err(format!(
                "CHECKSUM_MISMATCH: expected {clean_sha}, got {actual_sha}"
            ));
        }

        let preview_id = format!("skprev_{}", Uuid::new_v4().simple());
        let staging_dir = self.staging_root().join(&preview_id);
        let inspect_dir = staging_dir.join("inspect");
        extract_zip_archive_safe(&canon_archive, &inspect_dir, true)?;

        let manifest_path = inspect_dir.join("skill.json");
        let manifest_raw = std::fs::read_to_string(&manifest_path).map_err(|_| {
            "Skill archive must include a top-level skill.json manifest".to_string()
        })?;
        let manifest: SkillPackageManifest = serde_json::from_str(&manifest_raw)
            .map_err(|e| format!("Invalid skill.json manifest: {e}"))?;
        validate_skill_manifest(&manifest)?;
        check_skill_not_revoked(db, &manifest.id, &manifest.version)?;

        let clean_id = validate_safe_segment("skill_id", &manifest.id)?;
        let clean_ver = validate_safe_segment("version", &manifest.version)?;
        let install_dir = self.installed_root().join(&clean_id).join(&clean_ver);
        let manifest_sha256 = sha256_bytes_hex(manifest_raw.as_bytes());
        let proposed_by_ai =
            trigger == SkillTriggerSource::AiChatProposal || actor == SkillActor::AiAssistant;

        let preview = SkillInstallPreview {
            preview_id: preview_id.clone(),
            skill_id: clean_id,
            name: manifest.name.clone(),
            version: clean_ver,
            author: manifest.author.clone(),
            trust_tier: SkillTrustTier::Tier2Unverified,
            archive_path: canon_archive,
            expected_sha256: clean_sha,
            manifest_sha256,
            install_dir,
            unverified_warning: "Tier-2 Unverified Community Skill: Not verified by FRAMORA. Inspect author, required engines, and patch diffs before granting consent.".to_string(),
            proposed_by_ai,
            is_update,
        };

        let mut map = self
            .pending
            .lock()
            .map_err(|_| "Pending skills lock poisoned".to_string())?;
        map.insert(
            preview_id,
            PendingSkillInstall {
                preview: preview.clone(),
                staging_dir,
                manifest,
            },
        );
        Ok(preview)
    }

    /// Mints an explicit single-use approval receipt ONLY for a `HumanUser` who explicitly checked
    /// the Tier-2 unverified risk warning. AI assistants and untrusted triggers always fail closed.
    pub fn approve_tier2_install(
        &self,
        preview_id: &str,
        actor: SkillActor,
        accepted_unverified_warning: bool,
    ) -> Result<SkillInstallApprovalReceipt, String> {
        if actor != SkillActor::HumanUser {
            return Err(
                "AI_SKILL_AUTO_INSTALL_FORBIDDEN: AI/untrusted actors cannot approve skill installs."
                    .to_string(),
            );
        }
        if !accepted_unverified_warning {
            return Err(
                "UNVERIFIED_WARNING_REQUIRED: User must explicitly accept the Tier-2 unverified skill warning."
                    .to_string(),
            );
        }
        let map = self
            .pending
            .lock()
            .map_err(|_| "Pending skills lock poisoned".to_string())?;
        let entry = map
            .get(preview_id)
            .ok_or_else(|| format!("Unknown or expired skill preview '{preview_id}'"))?;

        Ok(SkillInstallApprovalReceipt {
            preview_id: entry.preview.preview_id.clone(),
            skill_id: entry.preview.skill_id.clone(),
            version: entry.preview.version.clone(),
            manifest_sha256: entry.preview.manifest_sha256.clone(),
            approval_nonce: Uuid::new_v4().simple().to_string(),
            actor,
            accepted_unverified_warning,
        })
    }

    /// Installs a verified, user-approved Tier-2 skill package into an isolated skill folder and SQLite.
    pub fn execute_tier2_install(
        &self,
        db: &LocalDatabase,
        receipt: &SkillInstallApprovalReceipt,
    ) -> Result<InstalledSkillRecord, String> {
        if receipt.actor != SkillActor::HumanUser || !receipt.accepted_unverified_warning {
            return Err(
                "AI_SKILL_AUTO_INSTALL_FORBIDDEN: Explicit human consent + unverified warning acceptance required."
                    .to_string(),
            );
        }
        {
            let mut nonces = self
                .consumed_nonces
                .lock()
                .map_err(|_| "Skill nonce lock poisoned".to_string())?;
            if !nonces.insert(receipt.approval_nonce.clone()) {
                return Err("APPROVAL_REPLAY_REJECTED: Skill approval nonce reused".to_string());
            }
        }
        let entry = {
            let mut map = self
                .pending
                .lock()
                .map_err(|_| "Pending skills lock poisoned".to_string())?;
            map.remove(&receipt.preview_id).ok_or_else(|| {
                format!(
                    "APPROVAL_REJECTED: Skill preview '{}' missing or already consumed",
                    receipt.preview_id
                )
            })?
        };
        if entry.preview.manifest_sha256 != receipt.manifest_sha256 {
            let _ = std::fs::remove_dir_all(&entry.staging_dir);
            return Err("MANIFEST_HASH_MISMATCH: Approved skill manifest hash changed".to_string());
        }
        check_skill_not_revoked(db, &entry.preview.skill_id, &entry.preview.version)?;

        let backup_dir = entry.staging_dir.join("backup_prev");
        let had_existing = entry.preview.install_dir.exists();
        if had_existing {
            std::fs::rename(&entry.preview.install_dir, &backup_dir)
                .map_err(|e| format!("Failed backing up previous skill version: {e}"))?;
        }

        let inspect_dir = entry.staging_dir.join("inspect");
        if let Some(parent) = entry.preview.install_dir.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Skill root error: {e}"))?;
        }
        if let Err(err) = std::fs::rename(&inspect_dir, &entry.preview.install_dir) {
            if had_existing && backup_dir.exists() {
                let _ = std::fs::rename(&backup_dir, &entry.preview.install_dir);
            }
            let _ = std::fs::remove_dir_all(&entry.staging_dir);
            return Err(format!("Failed activating skill directory: {err}"));
        }

        let _ = write_atomic(
            &entry
                .preview
                .install_dir
                .join(".framora-skill-consent.json"),
            serde_json::to_string_pretty(receipt)
                .unwrap_or_default()
                .as_bytes(),
        );
        let _ = std::fs::remove_dir_all(&entry.staging_dir);

        let now = Utc::now().to_rfc3339();
        let manifest_json = serde_json::to_string(&entry.manifest).map_err(|e| e.to_string())?;
        db.conn()
            .execute(
                "INSERT INTO skills_registry (skill_id, version, trust_tier, sha256, enabled, manifest_json, installed_at)
                 VALUES (?1, ?2, 'tier2_unverified', ?3, 1, ?4, ?5)
                 ON CONFLICT(skill_id, version) DO UPDATE SET
                   sha256 = excluded.sha256,
                   enabled = 1,
                   manifest_json = excluded.manifest_json,
                   installed_at = excluded.installed_at",
                params![
                    entry.preview.skill_id,
                    entry.preview.version,
                    entry.preview.expected_sha256,
                    manifest_json,
                    now
                ],
            )
            .map_err(|e| format!("Failed recording skill in SQLite: {e}"))?;

        let action = if entry.preview.is_update || had_existing {
            "skill.update"
        } else {
            "skill.install"
        };
        let _ = db.record_audit(
            "user",
            action,
            &entry.preview.skill_id,
            &serde_json::json!({
                "version": entry.preview.version,
                "sha256": entry.preview.expected_sha256,
                "proposedByAi": entry.preview.proposed_by_ai
            })
            .to_string(),
        );

        Ok(InstalledSkillRecord {
            skill_id: entry.preview.skill_id,
            version: entry.preview.version,
            trust_tier: "tier2_unverified".to_string(),
            sha256: entry.preview.expected_sha256,
            enabled: true,
            revoked: false,
            revoke_reason: None,
            install_dir: entry.preview.install_dir,
            manifest: entry.manifest,
            installed_at: now,
        })
    }

    pub fn list_installed_skills(
        &self,
        db: &LocalDatabase,
    ) -> Result<Vec<InstalledSkillRecord>, String> {
        let mut stmt = db
            .conn()
            .prepare(
                "SELECT s.skill_id, s.version, s.trust_tier, s.sha256, s.enabled, s.manifest_json, s.installed_at,
                        (SELECT r.reason FROM revocations r
                         WHERE r.entity_id = s.skill_id
                           AND (r.entity_kind = 'skill' OR (r.entity_kind = 'version' AND (r.version_constraint IS NULL OR r.version_constraint = s.version)))
                         LIMIT 1) AS rev_reason
                 FROM skills_registry s
                 ORDER BY s.skill_id ASC, s.installed_at DESC",
            )
            .map_err(|e| format!("Query skills_registry failed: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                let skill_id: String = row.get(0)?;
                let version: String = row.get(1)?;
                let manifest_json: String = row.get(5)?;
                let rev_reason: Option<String> = row.get(7)?;
                let manifest: SkillPackageManifest = serde_json::from_str(&manifest_json)
                    .unwrap_or_else(|_| SkillPackageManifest {
                        id: skill_id.clone(),
                        name: skill_id.clone(),
                        version: version.clone(),
                        author: "Unknown".to_string(),
                        description: String::new(),
                        default_engine: "python_pillow".to_string(),
                        required_engines: vec![],
                    });
                Ok(InstalledSkillRecord {
                    install_dir: self.installed_root().join(&skill_id).join(&version),
                    skill_id,
                    version,
                    trust_tier: row.get(2)?,
                    sha256: row.get(3)?,
                    enabled: row.get::<_, i64>(4)? == 1 && rev_reason.is_none(),
                    revoked: rev_reason.is_some(),
                    revoke_reason: rev_reason,
                    manifest,
                    installed_at: row.get(6)?,
                })
            })
            .map_err(|e| format!("Map skills_registry failed: {e}"))?;

        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    pub fn revoke_skill(
        &self,
        db: &LocalDatabase,
        skill_id: &str,
        reason: &str,
    ) -> Result<(), String> {
        let clean_id = validate_safe_segment("skill_id", skill_id)?;
        let now = Utc::now().to_rfc3339();
        db.conn()
            .execute(
                "INSERT INTO revocations (entity_kind, entity_id, version_constraint, reason, revoked_at)
                 VALUES ('skill', ?1, NULL, ?2, ?3)
                 ON CONFLICT(entity_kind, entity_id) DO UPDATE SET reason = excluded.reason, revoked_at = excluded.revoked_at",
                params![clean_id, reason.trim(), now],
            )
            .map_err(|e| format!("Failed recording skill revocation: {e}"))?;
        let _ = db.conn().execute(
            "UPDATE skills_registry SET enabled = 0 WHERE skill_id = ?1",
            params![clean_id],
        );
        let _ = db.record_audit("user", "skill.revoke", &clean_id, reason);
        Ok(())
    }

    pub fn uninstall_skill(
        &self,
        db: &LocalDatabase,
        skill_id: &str,
        version: &str,
    ) -> Result<(), String> {
        let clean_id = validate_safe_segment("skill_id", skill_id)?;
        let clean_ver = validate_safe_segment("version", version)?;
        let base = self.installed_root();
        let target = base.join(&clean_id).join(&clean_ver);
        if target.exists() {
            let canon_base = std::fs::canonicalize(&base).map_err(|e| e.to_string())?;
            let canon_target = std::fs::canonicalize(&target).map_err(|e| e.to_string())?;
            if !canon_target.starts_with(&canon_base) {
                return Err("Refusing skill uninstall outside skills root".to_string());
            }
            std::fs::remove_dir_all(&canon_target).map_err(|e| e.to_string())?;
        }
        db.conn()
            .execute(
                "DELETE FROM skills_registry WHERE skill_id = ?1 AND version = ?2",
                params![clean_id, clean_ver],
            )
            .map_err(|e| format!("Failed deleting skill record: {e}"))?;
        let _ = db.record_audit("user", "skill.uninstall", &clean_id, &clean_ver);
        Ok(())
    }
}
