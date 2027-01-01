use framora_core::db::LocalDatabase;
use framora_core::project::{create_project, load_project};
use framora_skills::catalog::{curated_skills, SkillSupportStatus};
use framora_skills::manager::{
    sha256_bytes_hex, SkillActor, SkillManager, SkillPackageManifest, SkillTriggerSource,
};
use framora_skills::patch::{
    approve_and_apply_patch, compute_project_state_hash, mint_patch_nonce, preview_patch,
    rollback_patch, AiPatchProposal, PatchApprovalSubmission, PatchOperation, TimelineSceneInput,
};
use std::io::Write;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

fn build_skill_zip(manifest: &SkillPackageManifest, extra_files: Vec<(&str, &[u8])>) -> Vec<u8> {
    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut zw = ZipWriter::new(&mut cursor);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zw.start_file("skill.json", opts).unwrap();
        zw.write_all(serde_json::to_string_pretty(manifest).unwrap().as_bytes())
            .unwrap();
        for (name, bytes) in extra_files {
            zw.start_file(name, opts).unwrap();
            zw.write_all(bytes).unwrap();
        }
        zw.finish().unwrap();
    }
    cursor.into_inner()
}

#[test]
fn curated_skills_firewall_tier2_consent_revocation_and_uninstall() {
    let catalog = curated_skills();
    assert!(catalog.iter().any(|s| s.id == "kinetic_typography_cards"));
    assert!(catalog.iter().any(|s| s.id == "product_spot_3d"));
    assert!(catalog.iter().any(|s| s.id == "3d_logo_reveal"));
    assert!(catalog.iter().any(|s| s.id == "reverse_breakdown_local"));
    for disabled_id in ["hyperframes_kinetic_web", "threejs_3d_scene"] {
        let s = catalog.iter().find(|c| c.id == disabled_id).unwrap();
        assert_eq!(s.support_status, SkillSupportStatus::Disabled);
    }

    let tmp = tempfile::tempdir().unwrap();
    let db = LocalDatabase::open_in_memory().unwrap();
    let mgr = SkillManager::new(tmp.path().join("skills-root"));

    let manifest = SkillPackageManifest {
        id: "clean-lower-third".to_string(),
        name: "Clean Lower Third Cards".to_string(),
        version: "1.0.0".to_string(),
        author: "Community Author".to_string(),
        description: "Generates minimal lower thirds using python_pillow cards".to_string(),
        default_engine: "python_pillow".to_string(),
        required_engines: vec!["python_pillow".into(), "ffmpeg".into()],
    };
    let zip_bytes = build_skill_zip(&manifest, vec![("prompt.txt", b"Clean 2-line lower third")]);
    let sha = sha256_bytes_hex(&zip_bytes);
    let pkg_path = tmp.path().join("clean-lower-third.zip");
    std::fs::write(&pkg_path, &zip_bytes).unwrap();

    // Untrusted sources CANNOT propose or trigger installs
    for bad in [
        SkillTriggerSource::VideoTranscriptText,
        SkillTriggerSource::WebPageText,
        SkillTriggerSource::ProjectFileText,
    ] {
        let err = mgr
            .preview_tier2_install(&db, &pkg_path, &sha, bad, SkillActor::HumanUser, false)
            .unwrap_err();
        assert!(err.contains("UNTRUSTED_SKILL_TRIGGER_REJECTED"), "{err}");
    }

    // AI chat proposal can create a preview card ONLY, never auto-approve or execute
    let preview = mgr
        .preview_tier2_install(
            &db,
            &pkg_path,
            &sha,
            SkillTriggerSource::AiChatProposal,
            SkillActor::AiAssistant,
            false,
        )
        .expect("AI chat proposal produces reviewable preview");
    assert!(preview.proposed_by_ai);

    let ai_approve = mgr
        .approve_tier2_install(&preview.preview_id, SkillActor::AiAssistant, true)
        .unwrap_err();
    assert!(ai_approve.contains("AI_SKILL_AUTO_INSTALL_FORBIDDEN"));

    let no_warn = mgr
        .approve_tier2_install(&preview.preview_id, SkillActor::HumanUser, false)
        .unwrap_err();
    assert!(no_warn.contains("UNVERIFIED_WARNING_REQUIRED"));

    // Explicit human user accepts Tier-2 warning -> installs into isolated folder -> revokes -> uninstalls
    let receipt = mgr
        .approve_tier2_install(&preview.preview_id, SkillActor::HumanUser, true)
        .expect("human consent receipt");
    let rec = mgr
        .execute_tier2_install(&db, &receipt)
        .expect("install Tier-2 skill");
    assert!(rec.enabled && !rec.revoked);
    assert!(rec.install_dir.join("skill.json").is_file());
    assert!(
        mgr.execute_tier2_install(&db, &receipt).is_err(),
        "replay rejected"
    );

    mgr.revoke_skill(&db, "clean-lower-third", "Security notice")
        .unwrap();
    let list_revoked = mgr.list_installed_skills(&db).unwrap();
    assert!(list_revoked[0].revoked && !list_revoked[0].enabled);

    mgr.uninstall_skill(&db, "clean-lower-third", "1.0.0")
        .unwrap();
    assert!(!rec.install_dir.exists());
    assert!(mgr.list_installed_skills(&db).unwrap().is_empty());
}

#[test]
fn hash_bound_ai_patch_pipeline_enforces_dry_run_stale_hash_rollback_and_policy() {
    let tmp = tempfile::tempdir().unwrap();
    let db = LocalDatabase::open_in_memory().unwrap();
    let (proj_root, manifest0) =
        create_project(tmp.path(), "Patch Pipeline Test", "9:16", 540, 960, 30, 1).unwrap();
    let base_hash0 = compute_project_state_hash(&proj_root).unwrap();

    // 1. Forbidden downloader / AI video-gen / disabled Chromium / shell proposals reject fail-closed
    let mut bad_dl = AiPatchProposal {
        summary: "Try downloading".into(),
        skill_id: "kinetic_typography_cards".into(),
        base_revision_id: manifest0.active_revision_id.clone(),
        base_content_hash: base_hash0.clone(),
        proposed_by: SkillActor::AiAssistant,
        operations: vec![PatchOperation::SetScript {
            title: "Download".into(),
            narration_text: "Fetch https://youtube.com/watch?v=123 with yt-dlp".into(),
            segments: vec!["s1".into()],
        }],
    };
    let dl_err = preview_patch(&proj_root, &db, &bad_dl).unwrap_err();
    assert!(dl_err.contains("DOWNLOADER_FORBIDDEN"), "{dl_err}");

    bad_dl.operations = vec![PatchOperation::SetScript {
        title: "AI Gen".into(),
        narration_text: "Call sora video API".into(),
        segments: vec![],
    }];
    let vg_err = preview_patch(&proj_root, &db, &bad_dl).unwrap_err();
    assert!(vg_err.contains("VIDEOGEN_FORBIDDEN"), "{vg_err}");

    bad_dl.operations = vec![PatchOperation::SetRenderProfile {
        width: 540,
        height: 960,
        fps_num: 30,
        fps_den: 1,
        engine_id: "hyperframes".into(),
    }];
    let eng_err = preview_patch(&proj_root, &db, &bad_dl).unwrap_err();
    assert!(eng_err.contains("ENGINE_DISABLED"), "{eng_err}");

    // 2. Valid curated skill proposal dry-run + simulated IO failure atomic rollback
    let prop1 = AiPatchProposal {
        summary: "Add 2 kinetic cards and script".into(),
        skill_id: "kinetic_typography_cards".into(),
        base_revision_id: manifest0.active_revision_id.clone(),
        base_content_hash: base_hash0.clone(),
        proposed_by: SkillActor::AiAssistant,
        operations: vec![
            PatchOperation::SetScript {
                title: "Launch Pitch".into(),
                narration_text: "FRAMORA renders deterministic motion on Windows.".into(),
                segments: vec!["Intro".into(), "Proof".into()],
            },
            PatchOperation::SetTimelineScenes {
                scenes: vec![
                    TimelineSceneInput {
                        index: 0,
                        duration_sec: 2.0,
                        title: "Intro Card".into(),
                        body_text: "FRAMORA Local".into(),
                        engine_id: "python_pillow".into(),
                        bg_hex: Some("#FAF9F6".into()),
                        accent_hex: Some("#6244C5".into()),
                    },
                    TimelineSceneInput {
                        index: 1,
                        duration_sec: 2.5,
                        title: "Proof Card".into(),
                        body_text: "AppContainer Verified".into(),
                        engine_id: "python_pillow".into(),
                        bg_hex: Some("#262624".into()),
                        accent_hex: Some("#6244C5".into()),
                    },
                ],
            },
        ],
    };

    let dry1 = preview_patch(&proj_root, &db, &prop1).expect("dry run succeeds");
    assert_eq!(dry1.before_timeline["nodes"].as_array().unwrap().len(), 0);
    assert_eq!(dry1.after_timeline["nodes"].as_array().unwrap().len(), 2);

    // AI self-approval must fail
    let ai_err = approve_and_apply_patch(
        &proj_root,
        &db,
        &PatchApprovalSubmission {
            proposal: prop1.clone(),
            expected_proposal_sha256: dry1.proposal_sha256.clone(),
            actor: SkillActor::AiAssistant,
            approval_nonce: mint_patch_nonce(),
        },
        false,
    )
    .unwrap_err();
    assert!(ai_err.contains("AI_SELF_APPROVAL_FORBIDDEN"));

    // Simulated IO failure must roll back cleanly leaving original state hash untouched
    let sim_err = approve_and_apply_patch(
        &proj_root,
        &db,
        &PatchApprovalSubmission {
            proposal: prop1.clone(),
            expected_proposal_sha256: dry1.proposal_sha256.clone(),
            actor: SkillActor::HumanUser,
            approval_nonce: mint_patch_nonce(),
        },
        true,
    )
    .unwrap_err();
    assert!(sim_err.contains("SIMULATED_PATCH_WRITE_FAILURE"));
    assert_eq!(compute_project_state_hash(&proj_root).unwrap(), base_hash0);

    // Valid apply -> immutable revision 1
    let applied1 = approve_and_apply_patch(
        &proj_root,
        &db,
        &PatchApprovalSubmission {
            proposal: prop1.clone(),
            expected_proposal_sha256: dry1.proposal_sha256.clone(),
            actor: SkillActor::HumanUser,
            approval_nonce: mint_patch_nonce(),
        },
        false,
    )
    .expect("apply revision 1");
    assert_ne!(applied1.new_content_hash, base_hash0);

    // Stale approval (reusing base_hash0 after rev1 landed) MUST fail cleanly!
    let stale_err = preview_patch(&proj_root, &db, &prop1).unwrap_err();
    assert!(stale_err.contains("STALE_REVISION_HASH"), "{stale_err}");

    // Apply revision 2 on top of rev1 -> rollback cleanly back to rev1!
    let prop2 = AiPatchProposal {
        summary: "Switch to 3D product spot".into(),
        skill_id: "product_spot_3d".into(),
        base_revision_id: Some(applied1.revision.revision_id.clone()),
        base_content_hash: applied1.new_content_hash.clone(),
        proposed_by: SkillActor::AiAssistant,
        operations: vec![PatchOperation::SetScript {
            title: "Revised 3D Pitch".into(),
            narration_text: "Updated Blender hero narration.".into(),
            segments: vec!["3D Hero".into()],
        }],
    };
    let dry2 = preview_patch(&proj_root, &db, &prop2).unwrap();
    let applied2 = approve_and_apply_patch(
        &proj_root,
        &db,
        &PatchApprovalSubmission {
            proposal: prop2,
            expected_proposal_sha256: dry2.proposal_sha256,
            actor: SkillActor::HumanUser,
            approval_nonce: mint_patch_nonce(),
        },
        false,
    )
    .unwrap();
    assert_ne!(applied2.new_content_hash, applied1.new_content_hash);

    let rolled = rollback_patch(
        &proj_root,
        &db,
        &applied1.revision.revision_id,
        SkillActor::HumanUser,
    )
    .expect("rollback cleanly to rev1");
    let manifest_final = load_project(&proj_root).unwrap();
    assert_eq!(
        manifest_final.active_revision_id.as_deref(),
        Some(rolled.revision.revision_id.as_str())
    );
    let script_after: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(proj_root.join("scripts/script.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(script_after["title"], "Launch Pitch");
}

#[test]
fn patch_operation_ipc_accepts_typescript_camelcase_json_contract() {
    let ts_proposal_json = serde_json::json!({
        "summary": "IPC camelCase regression check",
        "skillId": "kinetic_typography_cards",
        "baseRevisionId": null,
        "baseContentHash": "a".repeat(64),
        "proposedBy": "human_user",
        "operations": [
            {
                "op": "set_script",
                "title": "Offline Episode One",
                "narrationText": "Offline deterministic studio narration.",
                "segments": ["Hook Card", "Main Sequence"]
            },
            {
                "op": "set_timeline_scenes",
                "scenes": [
                    {
                        "index": 0,
                        "durationSec": 2.0,
                        "title": "Scene 1",
                        "bodyText": "Body",
                        "engineId": "python_pillow"
                    }
                ]
            },
            {
                "op": "set_render_profile",
                "width": 540,
                "height": 960,
                "fpsNum": 30,
                "fpsDen": 1,
                "engineId": "python_pillow"
            },
            {
                "op": "attach_local_asset",
                "assetId": "ast_0123456789abcdef",
                "role": "visual"
            }
        ]
    });
    let parsed: AiPatchProposal =
        serde_json::from_value(ts_proposal_json).expect("camelCase TypeScript IPC JSON parses");
    assert_eq!(parsed.operations.len(), 4);
    let round_val = serde_json::to_value(&parsed).unwrap();
    assert_eq!(
        round_val["operations"][0]["narrationText"],
        "Offline deterministic studio narration."
    );
    assert_eq!(round_val["operations"][2]["fpsNum"], 30);
    assert_eq!(
        round_val["operations"][3]["assetId"],
        "ast_0123456789abcdef"
    );
}
