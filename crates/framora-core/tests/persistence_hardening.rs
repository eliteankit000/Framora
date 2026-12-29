use framora_core::archive::{export_project_zip, import_project_zip_safe};
use framora_core::assets::import_asset_immutable;
use framora_core::disk::{compute_project_disk_usage, preflight_disk_guard, purge_project_cache};
use framora_core::project::{
    create_project, load_project, migrate_project_manifest, ProjectManifest,
};
use framora_core::recovery::{
    clear_autosave, create_backup_snapshot, recover_autosave, write_autosave,
};
use framora_core::revisions::{commit_revision, rollback_to_revision};
use std::io::Write;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

#[test]
fn framora_project_migration_crash_autosave_cache_purge_and_backup_recovery() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let (root, manifest) = create_project(
        tmp.path(),
        "Hardening Verification",
        "9:16",
        540,
        960,
        30,
        1,
    )
    .expect("create project");
    assert_eq!(manifest.schema_version, 1);

    // 1. Forward-only schema migration & corrupt manifest fail-closed guards
    assert!(migrate_project_manifest(serde_json::json!({ "schemaVersion": 0 })).is_err());
    assert!(migrate_project_manifest(serde_json::json!({ "schemaVersion": 999 })).is_err());

    let mut legacy_v1 = serde_json::to_value(&manifest).unwrap();
    legacy_v1.as_object_mut().unwrap().remove("engineVersions");
    let migrated = migrate_project_manifest(legacy_v1).expect("v1 missing optional map migrates");
    assert!(migrated.engine_versions.is_empty());

    let bad_proj_dir = tmp.path().join("corrupt.framora");
    std::fs::create_dir_all(&bad_proj_dir).unwrap();
    std::fs::write(bad_proj_dir.join("project.json"), b"{not valid json").unwrap();
    assert!(load_project(&bad_proj_dir).is_err());

    // 2. Crash autosave write, integrity verification, tamper rejection, and clear
    assert!(recover_autosave(&root).unwrap().is_none());
    write_autosave(&root, serde_json::json!({ "script": "Draft before crash" })).unwrap();
    let recovered = recover_autosave(&root)
        .unwrap()
        .expect("recoverable draft exists");
    assert_eq!(recovered.payload["script"], "Draft before crash");

    let autosave_path = root.join("autosave.json");
    let orig_autosave = std::fs::read_to_string(&autosave_path).unwrap();
    let tampered = orig_autosave.replace("Draft before crash", "Hacked draft!");
    std::fs::write(&autosave_path, tampered).unwrap();
    let tamper_err = recover_autosave(&root).unwrap_err();
    assert!(tamper_err.contains("checksum mismatch"), "{tamper_err}");

    clear_autosave(&root).unwrap();
    assert!(recover_autosave(&root).unwrap().is_none());

    // 3. Asset import deduplication + immutable preservation + cache purge boundary
    let src_media = tmp.path().join("clip.png");
    std::fs::write(&src_media, b"\x89PNG\r\n\x1a\nFAKE_MEDIA_PAYLOAD_123").unwrap();
    let empty_media = tmp.path().join("empty.png");
    std::fs::write(&empty_media, b"").unwrap();
    assert!(import_asset_immutable(&root, &empty_media, "visual", false).is_err());

    let rec1 = import_asset_immutable(&root, &src_media, "visual", false).expect("import asset");
    assert!(!rec1.rights_confirmed, "rights_confirmed must fail closed");
    let rec2 = import_asset_immutable(&root, &src_media, "visual", true).expect("dedup asset");
    assert_eq!(rec1.asset_id, rec2.asset_id);
    assert_eq!(rec1.sha256, rec2.sha256);

    // Put files in outputs/, revisions/, and cache/ -> purge_project_cache must ONLY delete cache/
    std::fs::create_dir_all(root.join("cache/nested")).unwrap();
    std::fs::write(root.join("cache/nested/tmp.bin"), vec![7u8; 4096]).unwrap();
    std::fs::write(root.join("outputs/final.mp4"), b"PROTECTED_OUTPUT").unwrap();

    let usage_before = compute_project_disk_usage(&root).unwrap();
    assert!(usage_before.cache_bytes >= 4096);
    assert!(preflight_disk_guard(10_000, 2_000, 1_000).is_ok());
    assert!(preflight_disk_guard(1_500, 2_000, 1_000).is_err());

    let freed = purge_project_cache(&root).unwrap();
    assert!(freed >= 4096);
    assert!(!root.join("cache/nested/tmp.bin").exists());
    assert!(root.join("outputs/final.mp4").is_file());
    assert!(root.join(&rec1.stored_rel_path).is_file());

    // 4. Backup snapshot captures project.json, timeline.json, and assets_index.json
    let snap_dir = create_backup_snapshot(&root).expect("backup snapshot");
    assert!(snap_dir.join("project.json").is_file());
    assert!(snap_dir.join("graph__timeline.json").is_file());
    assert!(snap_dir.join("assets__assets_index.json").is_file());
}

#[test]
fn framora_archive_round_trip_and_corruption_zipslip_protection() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let (root, _) = create_project(tmp.path(), "Archive Cycle", "16:9", 1280, 720, 30, 1).unwrap();

    // Commit revision + block AI self-approval + add asset & rebuildable cache
    let ai_err = commit_revision(
        &root,
        "AI auto approve",
        vec!["graph/timeline.json".into()],
        "hash_ai",
        "ai_assistant",
        None,
    )
    .unwrap_err();
    assert!(ai_err.contains("AI_SELF_APPROVAL_FORBIDDEN"), "{ai_err}");

    let rev1 = commit_revision(
        &root,
        "Initial scene plan",
        vec!["graph/timeline.json".into()],
        "hash_rev1",
        "user",
        None,
    )
    .unwrap();
    let rev2 = commit_revision(
        &root,
        "Tweaked timing",
        vec!["graph/timeline.json".into()],
        "hash_rev2",
        "user",
        None,
    )
    .unwrap();
    assert_eq!(
        rev2.parent_revision_id.as_deref(),
        Some(rev1.revision_id.as_str())
    );
    let rb = rollback_to_revision(&root, &rev1.revision_id, "user").unwrap();
    assert_eq!(
        rb.rolled_back_from.as_deref(),
        Some(rev1.revision_id.as_str())
    );

    let asset_src = tmp.path().join("voice.wav");
    std::fs::write(&asset_src, b"RIFF0000WAVEfmt ").unwrap();
    let asset = import_asset_immutable(&root, &asset_src, "audio", true).unwrap();
    std::fs::write(root.join("cache/should_skip.tmp"), b"skip_me").unwrap();

    // Round-trip ZIP export (excluding cache/) -> import cleanly
    let export_zip = tmp.path().join("project_bundle.framora.zip");
    let exported_count = export_project_zip(&root, &export_zip, false).unwrap();
    assert!(exported_count >= 5);

    let restored_dir = tmp.path().join("restored.framora");
    let imported_count = import_project_zip_safe(&export_zip, &restored_dir).unwrap();
    assert_eq!(imported_count as u64, exported_count);
    let restored_manifest: ProjectManifest = load_project(&restored_dir).unwrap();
    assert_eq!(
        restored_manifest.active_revision_id.as_deref(),
        Some(rb.revision_id.as_str())
    );
    assert!(restored_dir.join(&asset.stored_rel_path).is_file());
    assert!(!restored_dir.join("cache/should_skip.tmp").exists());

    // Truncated corrupt ZIP fails closed
    let corrupt_zip = tmp.path().join("corrupt.zip");
    let raw_zip = std::fs::read(&export_zip).unwrap();
    std::fs::write(&corrupt_zip, &raw_zip[..raw_zip.len() / 2]).unwrap();
    assert!(import_project_zip_safe(&corrupt_zip, &tmp.path().join("bad_out1")).is_err());

    // Malicious zip-slip archive fails closed with zero outside writes
    let zipslip_path = tmp.path().join("zipslip.zip");
    {
        let f = std::fs::File::create(&zipslip_path).unwrap();
        let mut zw = ZipWriter::new(f);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zw.start_file("../../escape_framora.txt", opts).unwrap();
        zw.write_all(b"evil").unwrap();
        zw.finish().unwrap();
    }
    let out_slip = tmp.path().join("slip_dest");
    assert!(import_project_zip_safe(&zipslip_path, &out_slip).is_err());
    assert!(!tmp.path().join("escape_framora.txt").exists());
}
