use crate::catalog::{find_curated_skill, SkillSupportStatus};
use crate::manager::{check_skill_not_revoked, sha256_bytes_hex, SkillActor};
use framora_core::assets::AssetRecord;
use framora_core::db::LocalDatabase;
use framora_core::path_guard::{resolve_contained_path, write_atomic};
use framora_core::project::{load_project, ProjectManifest};
use framora_core::recovery::create_backup_snapshot;
use framora_core::revisions::{commit_revision, rollback_to_revision, RevisionRecord};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineSceneInput {
    pub index: u32,
    pub duration_sec: f64,
    pub title: String,
    pub body_text: String,
    pub engine_id: String,
    #[serde(default)]
    pub bg_hex: Option<String>,
    #[serde(default)]
    pub accent_hex: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum PatchOperation {
    SetScript {
        title: String,
        #[serde(rename = "narrationText", alias = "narration_text")]
        narration_text: String,
        segments: Vec<String>,
    },
    SetTimelineScenes {
        scenes: Vec<TimelineSceneInput>,
    },
    SetRenderProfile {
        width: u32,
        height: u32,
        #[serde(rename = "fpsNum", alias = "fps_num")]
        fps_num: u32,
        #[serde(rename = "fpsDen", alias = "fps_den")]
        fps_den: u32,
        #[serde(rename = "engineId", alias = "engine_id")]
        engine_id: String,
    },
    AttachLocalAsset {
        #[serde(rename = "assetId", alias = "asset_id")]
        asset_id: String,
        role: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiPatchProposal {
    pub summary: String,
    pub skill_id: String,
    pub base_revision_id: Option<String>,
    pub base_content_hash: String,
    pub proposed_by: SkillActor,
    pub operations: Vec<PatchOperation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchDryRunPreview {
    pub proposal_sha256: String,
    pub summary: String,
    pub skill_id: String,
    pub base_revision_id: Option<String>,
    pub base_content_hash: String,
    pub changed_files: Vec<String>,
    pub before_timeline: serde_json::Value,
    pub after_timeline: serde_json::Value,
    pub before_script: serde_json::Value,
    pub after_script: serde_json::Value,
    pub proposed_width: u32,
    pub proposed_height: u32,
    pub proposed_fps_num: u32,
    pub proposed_fps_den: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PatchApprovalSubmission {
    pub proposal: AiPatchProposal,
    pub expected_proposal_sha256: String,
    pub actor: SkillActor,
    pub approval_nonce: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedPatchResult {
    pub revision: RevisionRecord,
    pub new_content_hash: String,
    pub proposal_sha256: String,
    pub backup_dir_name: String,
}

static USED_PATCH_NONCES: std::sync::LazyLock<Mutex<HashSet<String>>> =
    std::sync::LazyLock::new(|| Mutex::new(HashSet::new()));

fn validate_safe_patch_text(field: &str, value: &str) -> Result<(), String> {
    if value.contains('\0') {
        return Err(format!("UNSAFE_PATCH_PAYLOAD: Null byte in {field}"));
    }
    let lower = value.to_ascii_lowercase();
    for bad in [
        "sora",
        "runwayml",
        "pika.art",
        "klingai",
        "luma labs",
        "text-to-video",
    ] {
        if lower.contains(bad) {
            return Err(format!(
                "VIDEOGEN_FORBIDDEN ({field}): AI video-generation API '{bad}' is forbidden by ADR-001 Amendment 1 §4."
            ));
        }
    }
    for dl in [
        "youtube.com",
        "youtu.be",
        "instagram.com",
        "tiktok.com",
        "yt-dlp",
        "youtube-dl",
        "gallery-dl",
        "http://",
        "https://",
    ] {
        if lower.contains(dl) {
            return Err(format!(
                "DOWNLOADER_FORBIDDEN ({field}): External URL/downloader '{dl}' is forbidden; only user-supplied local files are allowed."
            ));
        }
    }
    for shell_op in [
        "&&",
        "||",
        "$(",
        "`",
        "cmd.exe",
        "powershell",
        "runas",
        "..\\",
    ] {
        if lower.contains(shell_op) {
            return Err(format!(
                "UNSAFE_PATCH_PAYLOAD ({field}): Forbidden operator or path token '{shell_op}'"
            ));
        }
    }
    Ok(())
}

fn validate_allowed_engine(engine_id: &str) -> Result<(), String> {
    match engine_id {
        "python_pillow" | "blender" | "ffmpeg" => Ok(()),
        "hyperframes" | "threejs" => Err(format!(
            "ENGINE_DISABLED: Engine '{engine_id}' is disabled pending Windows Chromium sandbox closure (GAP-01/GAP-02)."
        )),
        other => Err(format!(
            "UNSUPPORTED_ENGINE: Unknown or unapproved engine '{other}'"
        )),
    }
}

fn read_json_or_empty(path: &Path) -> Result<serde_json::Value, String> {
    if !path.exists() {
        return Ok(serde_json::json!({}));
    }
    let raw = std::fs::read_to_string(path).map_err(|e| format!("Failed reading {path:?}: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON in {path:?}: {e}"))
}

/// Computes canonical deterministic state hash across `project.json` dimensions/revision,
/// `graph/timeline.json`, and `scripts/script.json`.
pub fn compute_project_state_hash(project_root: &Path) -> Result<String, String> {
    let manifest = load_project(project_root)?;
    let timeline = read_json_or_empty(&resolve_contained_path(
        project_root,
        "graph/timeline.json",
    )?)?;
    let script = read_json_or_empty(&resolve_contained_path(
        project_root,
        "scripts/script.json",
    )?)?;
    let canonical = serde_json::json!({
        "activeRevisionId": manifest.active_revision_id,
        "width": manifest.width,
        "height": manifest.height,
        "fpsNum": manifest.fps_num,
        "fpsDen": manifest.fps_den,
        "timeline": timeline,
        "script": script,
    });
    let encoded = serde_json::to_vec(&canonical).map_err(|e| e.to_string())?;
    Ok(sha256_bytes_hex(&encoded))
}

fn validate_proposal_against_project(
    project_root: &Path,
    db: &LocalDatabase,
    proposal: &AiPatchProposal,
) -> Result<(), String> {
    if proposal.operations.is_empty() {
        return Err("Patch proposal must include at least one typed operation".to_string());
    }
    validate_safe_patch_text("summary", &proposal.summary)?;
    validate_safe_patch_text("skill_id", &proposal.skill_id)?;

    if let Some(cur) = find_curated_skill(&proposal.skill_id) {
        if cur.support_status == SkillSupportStatus::Disabled {
            return Err(format!(
                "SKILL_DISABLED: Skill '{}' is disabled ({})",
                cur.id,
                cur.disabled_reason.unwrap_or_default()
            ));
        }
    } else {
        let installed: i64 = db
            .conn()
            .query_row(
                "SELECT COUNT(*) FROM skills_registry WHERE skill_id = ?1 AND enabled = 1",
                [&proposal.skill_id],
                |row| row.get(0),
            )
            .unwrap_or(0);
        if installed == 0 {
            return Err(format!(
                "SKILL_NOT_AVAILABLE: Unknown or disabled skill '{}'",
                proposal.skill_id
            ));
        }
    }
    check_skill_not_revoked(db, &proposal.skill_id, "*")?;

    let assets: Vec<AssetRecord> = {
        let idx_path = resolve_contained_path(project_root, "assets/assets_index.json")?;
        if idx_path.exists() {
            serde_json::from_str(&std::fs::read_to_string(&idx_path).unwrap_or_default())
                .unwrap_or_default()
        } else {
            Vec::new()
        }
    };

    for op in &proposal.operations {
        match op {
            PatchOperation::SetScript {
                title,
                narration_text,
                segments,
            } => {
                validate_safe_patch_text("script.title", title)?;
                validate_safe_patch_text("script.narrationText", narration_text)?;
                for (i, seg) in segments.iter().enumerate() {
                    validate_safe_patch_text(&format!("script.segments[{i}]"), seg)?;
                }
            }
            PatchOperation::SetTimelineScenes { scenes } => {
                if scenes.is_empty() || scenes.len() > 200 {
                    return Err("Timeline must contain 1..=200 scenes".to_string());
                }
                for s in scenes {
                    validate_safe_patch_text("scene.title", &s.title)?;
                    validate_safe_patch_text("scene.bodyText", &s.body_text)?;
                    validate_allowed_engine(&s.engine_id)?;
                    if !s.duration_sec.is_finite()
                        || s.duration_sec <= 0.1
                        || s.duration_sec > 300.0
                    {
                        return Err(format!(
                            "Scene {} duration {}s out of valid bounds (0.1..=300s)",
                            s.index, s.duration_sec
                        ));
                    }
                }
            }
            PatchOperation::SetRenderProfile {
                width,
                height,
                fps_num,
                fps_den,
                engine_id,
            } => {
                validate_allowed_engine(engine_id)?;
                if *width < 16 || *height < 16 || *width > 7680 || *height > 4320 {
                    return Err("Proposed resolution out of bounds".to_string());
                }
                if *fps_num == 0 || *fps_den == 0 || *fps_num / *fps_den > 240 {
                    return Err("Proposed frame rate out of bounds".to_string());
                }
            }
            PatchOperation::AttachLocalAsset { asset_id, role } => {
                validate_safe_patch_text("asset.role", role)?;
                if !assets.iter().any(|a| a.asset_id == *asset_id) {
                    return Err(format!(
                        "ASSET_NOT_FOUND: Local asset '{asset_id}' not registered in project assets"
                    ));
                }
            }
        }
    }
    Ok(())
}

/// Performs static validation, verifies `base_revision_id` + `base_content_hash`, and computes a
/// dry-run diff preview strictly in memory without mutating disk.
pub fn preview_patch(
    project_root: &Path,
    db: &LocalDatabase,
    proposal: &AiPatchProposal,
) -> Result<PatchDryRunPreview, String> {
    validate_proposal_against_project(project_root, db, proposal)?;
    let manifest = load_project(project_root)?;
    let live_hash = compute_project_state_hash(project_root)?;
    if manifest.active_revision_id != proposal.base_revision_id
        || live_hash != proposal.base_content_hash
    {
        return Err(format!(
            "STALE_REVISION_HASH: Proposal was built for revision {:?} ({}), but live project is at {:?} ({}). Regenerate preview before approval.",
            proposal.base_revision_id,
            &proposal.base_content_hash.chars().take(12).collect::<String>(),
            manifest.active_revision_id,
            &live_hash.chars().take(12).collect::<String>(),
        ));
    }

    let before_timeline = read_json_or_empty(&resolve_contained_path(
        project_root,
        "graph/timeline.json",
    )?)?;
    let before_script = read_json_or_empty(&resolve_contained_path(
        project_root,
        "scripts/script.json",
    )?)?;

    let mut after_timeline = before_timeline.clone();
    let mut after_script = before_script.clone();
    let mut w = manifest.width;
    let mut h = manifest.height;
    let mut fps_num = manifest.fps_num;
    let mut fps_den = manifest.fps_den;
    let mut changed = HashSet::new();

    for op in &proposal.operations {
        match op {
            PatchOperation::SetScript {
                title,
                narration_text,
                segments,
            } => {
                after_script = serde_json::json!({
                    "title": title,
                    "narrationText": narration_text,
                    "segments": segments,
                    "skillId": proposal.skill_id,
                });
                changed.insert("scripts/script.json".to_string());
            }
            PatchOperation::SetTimelineScenes { scenes } => {
                if let Some(obj) = after_timeline.as_object_mut() {
                    obj.insert(
                        "nodes".to_string(),
                        serde_json::to_value(scenes).unwrap_or_default(),
                    );
                    obj.insert("skillId".to_string(), serde_json::json!(proposal.skill_id));
                }
                changed.insert("graph/timeline.json".to_string());
            }
            PatchOperation::SetRenderProfile {
                width,
                height,
                fps_num: fn_n,
                fps_den: fn_d,
                engine_id,
            } => {
                w = *width;
                h = *height;
                fps_num = *fn_n;
                fps_den = *fn_d;
                if let Some(obj) = after_timeline.as_object_mut() {
                    obj.insert("width".to_string(), serde_json::json!(w));
                    obj.insert("height".to_string(), serde_json::json!(h));
                    obj.insert("fpsNum".to_string(), serde_json::json!(fps_num));
                    obj.insert("fpsDen".to_string(), serde_json::json!(fps_den));
                    obj.insert("engineId".to_string(), serde_json::json!(engine_id));
                }
                changed.insert("graph/timeline.json".to_string());
                changed.insert("project.json".to_string());
            }
            PatchOperation::AttachLocalAsset { asset_id, role } => {
                if let Some(obj) = after_timeline.as_object_mut() {
                    let tracks = obj
                        .entry("attachedAssets")
                        .or_insert_with(|| serde_json::json!([]));
                    if let Some(arr) = tracks.as_array_mut() {
                        arr.push(serde_json::json!({ "assetId": asset_id, "role": role }));
                    }
                }
                changed.insert("graph/timeline.json".to_string());
            }
        }
    }

    let mut changed_files: Vec<String> = changed.into_iter().collect();
    changed_files.sort();
    let proposal_bytes = serde_json::to_vec(proposal).map_err(|e| e.to_string())?;
    let proposal_sha256 = sha256_bytes_hex(&proposal_bytes);

    Ok(PatchDryRunPreview {
        proposal_sha256,
        summary: proposal.summary.clone(),
        skill_id: proposal.skill_id.clone(),
        base_revision_id: proposal.base_revision_id.clone(),
        base_content_hash: proposal.base_content_hash.clone(),
        changed_files,
        before_timeline,
        after_timeline,
        before_script,
        after_script,
        proposed_width: w,
        proposed_height: h,
        proposed_fps_num: fps_num,
        proposed_fps_den: fps_den,
    })
}

fn save_revision_snapshot(
    project_root: &Path,
    revision_id: &str,
    timeline: &serde_json::Value,
    script: &serde_json::Value,
    manifest: &ProjectManifest,
) -> Result<(), String> {
    let snap_dir =
        resolve_contained_path(project_root, &format!("revisions/snapshots/{revision_id}"))?;
    std::fs::create_dir_all(&snap_dir).map_err(|e| format!("Snapshot dir error: {e}"))?;
    write_atomic(
        &snap_dir.join("timeline.json"),
        serde_json::to_vec_pretty(timeline)
            .map_err(|e| e.to_string())?
            .as_slice(),
    )?;
    write_atomic(
        &snap_dir.join("script.json"),
        serde_json::to_vec_pretty(script)
            .map_err(|e| e.to_string())?
            .as_slice(),
    )?;
    write_atomic(
        &snap_dir.join("manifest.json"),
        serde_json::to_vec_pretty(manifest)
            .map_err(|e| e.to_string())?
            .as_slice(),
    )?;
    Ok(())
}

/// Applies an approved hash-bound AI patch atomically inside the project folder,
/// committing an immutable `RevisionRecord` and rolling back completely on any error.
pub fn approve_and_apply_patch(
    project_root: &Path,
    db: &LocalDatabase,
    submission: &PatchApprovalSubmission,
    simulate_io_failure: bool,
) -> Result<AppliedPatchResult, String> {
    if submission.actor != SkillActor::HumanUser {
        return Err(
            "AI_SELF_APPROVAL_FORBIDDEN: Only HumanUser may approve and apply project patches."
                .to_string(),
        );
    }
    let dry = preview_patch(project_root, db, &submission.proposal)?;
    if dry.proposal_sha256 != submission.expected_proposal_sha256 {
        return Err(
            "PATCH_HASH_MISMATCH: Approved proposal hash does not match current dry-run diff."
                .to_string(),
        );
    }
    if submission.approval_nonce.trim().is_empty() {
        return Err("Approval nonce cannot be empty".to_string());
    }
    {
        let mut set = USED_PATCH_NONCES
            .lock()
            .map_err(|_| "Patch nonce lock poisoned".to_string())?;
        if !set.insert(submission.approval_nonce.clone()) {
            return Err("PATCH_REPLAY_REJECTED: Approval nonce already consumed".to_string());
        }
    }

    let snap_backup = create_backup_snapshot(project_root)?;
    let backup_dir_name = snap_backup
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();

    let timeline_path = resolve_contained_path(project_root, "graph/timeline.json")?;
    let script_path = resolve_contained_path(project_root, "scripts/script.json")?;
    let proj_path = resolve_contained_path(project_root, "project.json")?;
    let prev_timeline_bytes = std::fs::read(&timeline_path).ok();
    let prev_script_bytes = std::fs::read(&script_path).ok();
    let prev_proj_bytes = std::fs::read(&proj_path).ok();

    let write_res: Result<(), String> = (|| {
        if let Some(parent) = script_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("scripts dir error: {e}"))?;
        }
        write_atomic(
            &timeline_path,
            serde_json::to_vec_pretty(&dry.after_timeline)
                .map_err(|e| e.to_string())?
                .as_slice(),
        )?;
        write_atomic(
            &script_path,
            serde_json::to_vec_pretty(&dry.after_script)
                .map_err(|e| e.to_string())?
                .as_slice(),
        )?;
        let mut manifest = load_project(project_root)?;
        manifest.width = dry.proposed_width;
        manifest.height = dry.proposed_height;
        manifest.fps_num = dry.proposed_fps_num;
        manifest.fps_den = dry.proposed_fps_den;
        write_atomic(
            &proj_path,
            serde_json::to_vec_pretty(&manifest)
                .map_err(|e| e.to_string())?
                .as_slice(),
        )?;
        if simulate_io_failure {
            return Err("SIMULATED_PATCH_WRITE_FAILURE: rolling back atomically".to_string());
        }
        Ok(())
    })();

    if let Err(err) = write_res {
        if let Some(bytes) = prev_timeline_bytes {
            let _ = write_atomic(&timeline_path, &bytes);
        }
        if let Some(bytes) = prev_script_bytes {
            let _ = write_atomic(&script_path, &bytes);
        } else if script_path.exists() {
            let _ = std::fs::remove_file(&script_path);
        }
        if let Some(bytes) = prev_proj_bytes {
            let _ = write_atomic(&proj_path, &bytes);
        }
        return Err(err);
    }

    let files_hash = compute_project_state_hash(project_root)?;
    let rev = commit_revision(
        project_root,
        &submission.proposal.summary,
        dry.changed_files,
        &files_hash,
        "user",
        None,
    )?;
    let manifest_after = load_project(project_root)?;
    let post_hash = compute_project_state_hash(project_root)?;
    save_revision_snapshot(
        project_root,
        &rev.revision_id,
        &dry.after_timeline,
        &dry.after_script,
        &manifest_after,
    )?;

    let _ = db.record_audit(
        "user",
        "skill.patch_apply",
        &manifest_after.id,
        &serde_json::json!({
            "revisionId": rev.revision_id,
            "skillId": submission.proposal.skill_id,
            "proposalSha256": dry.proposal_sha256,
            "newContentHash": post_hash
        })
        .to_string(),
    );

    Ok(AppliedPatchResult {
        revision: rev,
        new_content_hash: post_hash,
        proposal_sha256: dry.proposal_sha256,
        backup_dir_name,
    })
}

/// Forward-only rollback of timeline, script, and resolution/fps to a previously committed revision snapshot.
pub fn rollback_patch(
    project_root: &Path,
    db: &LocalDatabase,
    target_revision_id: &str,
    actor: SkillActor,
) -> Result<AppliedPatchResult, String> {
    if actor != SkillActor::HumanUser {
        return Err("AI_SELF_APPROVAL_FORBIDDEN: Only HumanUser may roll back revisions.".into());
    }
    let snap_dir = resolve_contained_path(
        project_root,
        &format!("revisions/snapshots/{target_revision_id}"),
    )?;
    let snap_timeline = read_json_or_empty(&snap_dir.join("timeline.json"))?;
    let snap_script = read_json_or_empty(&snap_dir.join("script.json"))?;
    let snap_manifest: ProjectManifest = serde_json::from_str(
        &std::fs::read_to_string(snap_dir.join("manifest.json"))
            .map_err(|_| format!("Snapshot for revision '{target_revision_id}' missing"))?,
    )
    .map_err(|e| format!("Invalid snapshot manifest: {e}"))?;

    let backup = create_backup_snapshot(project_root)?;
    let backup_dir_name = backup
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();

    let timeline_path = resolve_contained_path(project_root, "graph/timeline.json")?;
    let script_path = resolve_contained_path(project_root, "scripts/script.json")?;
    let proj_path = resolve_contained_path(project_root, "project.json")?;

    if let Some(parent) = script_path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    write_atomic(
        &timeline_path,
        serde_json::to_vec_pretty(&snap_timeline)
            .map_err(|e| e.to_string())?
            .as_slice(),
    )?;
    write_atomic(
        &script_path,
        serde_json::to_vec_pretty(&snap_script)
            .map_err(|e| e.to_string())?
            .as_slice(),
    )?;
    let mut cur_manifest = load_project(project_root)?;
    cur_manifest.width = snap_manifest.width;
    cur_manifest.height = snap_manifest.height;
    cur_manifest.fps_num = snap_manifest.fps_num;
    cur_manifest.fps_den = snap_manifest.fps_den;
    write_atomic(
        &proj_path,
        serde_json::to_vec_pretty(&cur_manifest)
            .map_err(|e| e.to_string())?
            .as_slice(),
    )?;

    let rev = rollback_to_revision(project_root, target_revision_id, "user")?;
    let post_hash = compute_project_state_hash(project_root)?;
    let manifest_after = load_project(project_root)?;
    save_revision_snapshot(
        project_root,
        &rev.revision_id,
        &snap_timeline,
        &snap_script,
        &manifest_after,
    )?;

    let _ = db.record_audit(
        "user",
        "skill.patch_rollback",
        &manifest_after.id,
        &serde_json::json!({
            "revisionId": rev.revision_id,
            "rolledBackTo": target_revision_id,
            "newContentHash": post_hash
        })
        .to_string(),
    );

    Ok(AppliedPatchResult {
        revision: rev,
        new_content_hash: post_hash.clone(),
        proposal_sha256: post_hash,
        backup_dir_name,
    })
}

pub fn mint_patch_nonce() -> String {
    Uuid::new_v4().simple().to_string()
}
