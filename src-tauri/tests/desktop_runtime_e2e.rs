#![cfg(windows)]

use framora_core::db::LocalDatabase;
use framora_core::project::create_project;
use framora_desktop_lib::desktop_runtime::{
    export_project_to_managed_zip, import_project_from_zip, load_project_bundle,
    render_project_local, reverse_analyze_local_video, LocalRenderRequest,
};
use framora_skills::manager::SkillActor;
use framora_skills::patch::{
    approve_and_apply_patch, compute_project_state_hash, mint_patch_nonce, preview_patch,
    AiPatchProposal, PatchApprovalSubmission, PatchOperation, TimelineSceneInput,
};
use framora_tools::manager::{ToolManager, ToolManagerConfig};

#[test]
fn tauri_desktop_runtime_executes_patch_local_render_reverse_analyze_and_zip_roundtrip() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let data_dir = tmp.path().join("app-data");
    let projects_dir = data_dir.join("projects");
    std::fs::create_dir_all(&projects_dir).expect("mkdir projects");

    let db = LocalDatabase::open_in_memory().expect("db");
    let tool_mgr = ToolManager::new(ToolManagerConfig::new(data_dir.join("tools"), None));

    // 1. Create local .framora project and index in SQLite
    let (proj_root, manifest) =
        create_project(&projects_dir, "Desktop End-to-End", "9:16", 540, 960, 30, 1)
            .expect("create project");
    let base_hash = compute_project_state_hash(&proj_root).expect("hash0");

    // 2. Preview & Approve hash-bound script + card timeline scenes (Python/Pillow + optional Kokoro)
    let proposal = AiPatchProposal {
        summary: "Approve initial 2-card sequence".to_string(),
        skill_id: "kinetic_typography_cards".to_string(),
        base_revision_id: manifest.active_revision_id.clone(),
        base_content_hash: base_hash,
        proposed_by: SkillActor::AiAssistant,
        operations: vec![
            PatchOperation::SetScript {
                title: "Desktop E2E Title".to_string(),
                narration_text: "Framora desktop executes renders inside Windows AppContainer."
                    .to_string(),
                segments: vec!["Card 1".into(), "Card 2".into()],
            },
            PatchOperation::SetTimelineScenes {
                scenes: vec![
                    TimelineSceneInput {
                        index: 0,
                        duration_sec: 1.6,
                        title: "FRAMORA Desktop".to_string(),
                        body_text: "Hash-Bound Approval".to_string(),
                        engine_id: "python_pillow".to_string(),
                        bg_hex: Some("#FAF9F6".to_string()),
                        accent_hex: Some("#6244C5".to_string()),
                    },
                    TimelineSceneInput {
                        index: 1,
                        duration_sec: 1.6,
                        title: "AppContainer Render".to_string(),
                        body_text: "Deterministic Output".to_string(),
                        engine_id: "python_pillow".to_string(),
                        bg_hex: Some("#262624".to_string()),
                        accent_hex: Some("#6244C5".to_string()),
                    },
                ],
            },
        ],
    };
    let dry = preview_patch(&proj_root, &db, &proposal).expect("dry run");
    let applied = approve_and_apply_patch(
        &proj_root,
        &db,
        &PatchApprovalSubmission {
            proposal,
            expected_proposal_sha256: dry.proposal_sha256,
            actor: SkillActor::HumanUser,
            approval_nonce: mint_patch_nonce(),
        },
        false,
    )
    .expect("approve patch");

    // 3. Real local render via Tauri runtime (AppContainerZeroCap Python/Pillow + Kokoro + FFmpeg QA)
    let render_res = render_project_local(
        &data_dir,
        None,
        &db,
        &tool_mgr,
        &proj_root,
        &LocalRenderRequest {
            project_id: manifest.id.clone(),
            expected_content_hash: applied.new_content_hash,
            require_voiceover: false,
            allow_hardware: true,
        },
    )
    .expect("desktop local render passes inside AppContainerZeroCap");
    assert!(render_res.qa_report.overall_pass && render_res.qa_report.full_decode_pass);
    assert_eq!(render_res.qa_report.width, 540);
    assert_eq!(render_res.qa_report.height, 960);
    let out_mp4 = proj_root.join(&render_res.output_rel_path);
    assert!(out_mp4.is_file());

    // 4. Reverse-analyze user-supplied local MP4 inside AppContainerZeroCap (OpenCV + PySceneDetect + Whisper)
    let rev_res = reverse_analyze_local_video(
        &data_dir,
        None,
        &db,
        &tool_mgr,
        &proj_root,
        &manifest.id,
        &render_res.output_full_path,
    )
    .expect("reverse analyze local mp4 passes inside AppContainerZeroCap");
    assert!(rev_res.vision_report["decodedFrames"].as_u64().unwrap_or(0) >= 60);
    assert!(rev_res.vision_report["sceneCount"].as_u64().unwrap_or(0) >= 1);

    // 5. Open bundle, export .framora.zip, and safely re-import into SQLite
    let opened = load_project_bundle(&proj_root).expect("open bundle");
    assert_eq!(opened.revisions.len(), 1);
    assert_eq!(opened.latest_outputs.len(), 1);

    let zip_path = export_project_to_managed_zip(&projects_dir, &proj_root, &opened.manifest)
        .expect("export zip");
    let imported = import_project_from_zip(&projects_dir, &db, &zip_path).expect("import zip");
    assert_eq!(imported.id, manifest.id);
    assert_eq!(
        imported.active_revision_id.as_deref(),
        Some(applied.revision.revision_id.as_str())
    );
}
