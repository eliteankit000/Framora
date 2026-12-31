#![cfg(windows)]

use framora_core::db::LocalDatabase;
use framora_core::project::create_project;
use framora_desktop_lib::desktop_runtime::{
    cleanup_incomplete_workspace_temps, export_project_to_managed_zip,
    import_local_asset_file_scoped, import_project_from_zip, load_project_bundle,
    render_project_local, reverse_analyze_local_video, update_project_metadata_synced,
    verify_project_integrity_report, AssetScopeDirs, LocalRenderRequest, ProjectMetadataUpdate,
};
use framora_skills::manager::SkillActor;
use framora_skills::patch::{
    approve_and_apply_patch, compute_project_state_hash, mint_patch_nonce, preview_patch,
    AiPatchProposal, PatchApprovalSubmission, PatchOperation, TimelineSceneInput,
};
use framora_tools::manager::{ToolManager, ToolManagerConfig};
use std::io::Write;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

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

#[test]
fn m8_project_isolation_collision_safe_import_and_sqlite_crash_recovery() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let data_dir = tmp.path().join("app-data");
    let projects_dir = data_dir.join("projects");
    std::fs::create_dir_all(&projects_dir).expect("mkdir projects");
    let db_path = data_dir.join("framora_local.sqlite");
    let db = LocalDatabase::open(&db_path).expect("open WAL SQLite");

    // Create Project A and Project B indexed cleanly in SQLite
    let (root_a, man_a) =
        create_project(&projects_dir, "Project A", "9:16", 540, 960, 30, 1).expect("proj A");
    let (root_b, man_b) =
        create_project(&projects_dir, "Project B", "16:9", 1280, 720, 30, 1).expect("proj B");
    for (m, r) in [(&man_a, &root_a), (&man_b, &root_b)] {
        db.conn()
            .execute(
                "INSERT INTO projects_index (id, title, root_path, schema_version, aspect_ratio, fps_num, fps_den, width, height, active_revision_id, last_opened_at, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                rusqlite::params![
                    m.id, m.title, r.to_string_lossy().to_string(), m.schema_version,
                    m.aspect_ratio, m.fps_num, m.fps_den, m.width, m.height,
                    m.active_revision_id, m.updated_at, m.created_at, m.updated_at
                ],
            )
            .unwrap();
    }

    // Import valid asset into B and check cross-project & internal-DB isolation
    let external_dir = tmp.path().join("user-media");
    std::fs::create_dir_all(&external_dir).unwrap();
    let media_b = external_dir.join("b_clip.png");
    std::fs::write(&media_b, b"\x89PNG\r\n\x1a\nPROJECT_B_SECRET_ASSET").unwrap();
    let scope = AssetScopeDirs {
        data_dir: Some(&data_dir),
        projects_dir: Some(&projects_dir),
    };
    let rec_b = import_local_asset_file_scoped(
        scope,
        &root_b,
        &db,
        &man_b.id,
        &media_b.to_string_lossy(),
        "visual",
        true,
    )
    .expect("import valid external asset into B");

    let b_shard = root_b.join(&rec_b.stored_rel_path);
    let iso_err = import_local_asset_file_scoped(
        scope,
        &root_a,
        &db,
        &man_a.id,
        &b_shard.to_string_lossy(),
        "visual",
        true,
    )
    .unwrap_err();
    assert!(iso_err.contains("PROJECT_ISOLATION_VIOLATION"), "{iso_err}");

    let db_leak_err = import_local_asset_file_scoped(
        scope,
        &root_a,
        &db,
        &man_a.id,
        &db_path.to_string_lossy(),
        "visual",
        true,
    )
    .unwrap_err();
    assert!(
        db_leak_err.contains("STORAGE_ISOLATION_VIOLATION"),
        "{db_leak_err}"
    );

    // Update Project A metadata in SQLite + project.json, export A, re-import into SAME DB -> NO overwrite!
    let updated_a = update_project_metadata_synced(
        &root_a,
        &db,
        ProjectMetadataUpdate {
            title: Some("Project A Edited"),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(updated_a.title, "Project A Edited");
    let media_a = external_dir.join("a_clip.png");
    std::fs::write(&media_a, b"\x89PNG\r\n\x1a\nPROJECT_A_ASSET_BYTES").unwrap();
    let rec_a = import_local_asset_file_scoped(
        scope,
        &root_a,
        &db,
        &man_a.id,
        &media_a.to_string_lossy(),
        "brand",
        true,
    )
    .unwrap();

    let exported_a = export_project_to_managed_zip(&projects_dir, &root_a, &updated_a).unwrap();
    let imported_copy = import_project_from_zip(&projects_dir, &db, &exported_a).unwrap();
    assert_ne!(
        imported_copy.id, man_a.id,
        "collision must allocate a distinct id instead of overwriting existing Project A"
    );
    assert_eq!(imported_copy.title, "Project A Edited");
    let total_rows: i64 = db
        .conn()
        .query_row("SELECT COUNT(*) FROM projects_index", [], |r| r.get(0))
        .unwrap();
    assert_eq!(total_rows, 3);

    // Original Project A root path remains untouched and restored copy passes SHA-256 asset verification
    let orig_root_in_db: String = db
        .conn()
        .query_row(
            "SELECT root_path FROM projects_index WHERE id = ?1",
            [&man_a.id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(orig_root_in_db.contains("Project_A_"));
    let restored_root_in_db: String = db
        .conn()
        .query_row(
            "SELECT root_path FROM projects_index WHERE id = ?1",
            [&imported_copy.id],
            |r| r.get(0),
        )
        .unwrap();
    let restored_bundle = load_project_bundle(std::path::Path::new(&restored_root_in_db)).unwrap();
    assert!(restored_bundle.integrity_ok);
    assert_eq!(restored_bundle.assets.len(), 1);
    assert_eq!(restored_bundle.assets[0].sha256, rec_a.sha256);

    // Malicious archive attempting ID collision + exe payload fails cleanly leaving Project B untouched
    let evil_zip = tmp.path().join("hijack_b.framora.zip");
    {
        let f = std::fs::File::create(&evil_zip).unwrap();
        let mut zw = ZipWriter::new(f);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zw.start_file("project.json", opts).unwrap();
        zw.write_all(&std::fs::read(root_b.join("project.json")).unwrap())
            .unwrap();
        zw.start_file("assets/assets_index.json", opts).unwrap();
        zw.write_all(b"[]").unwrap();
        zw.start_file("payload.exe", opts).unwrap();
        zw.write_all(b"MZ").unwrap();
        zw.finish().unwrap();
    }
    assert!(import_project_from_zip(&projects_dir, &db, &evil_zip).is_err());

    // Simulate crashed workspace temps and verify recovery cleanup + SQLite quick_check
    let crash_import_dir = projects_dir.join(".import_crashed_999");
    let crash_export_tmp = projects_dir.join("exports/.export_crashed_999.zip.tmp");
    std::fs::create_dir_all(&crash_import_dir).unwrap();
    std::fs::write(crash_import_dir.join("partial.bin"), b"123").unwrap();
    std::fs::write(&crash_export_tmp, b"partial-zip").unwrap();
    let cleaned = cleanup_incomplete_workspace_temps(&projects_dir).unwrap();
    assert_eq!(cleaned, 2);
    assert!(!crash_import_dir.exists());
    assert!(!crash_export_tmp.exists());

    let qc: String = db
        .conn()
        .query_row("PRAGMA quick_check(1);", [], |r| r.get(0))
        .unwrap();
    assert_eq!(qc, "ok");
    assert!(verify_project_integrity_report(&root_b).unwrap().ok);
}
