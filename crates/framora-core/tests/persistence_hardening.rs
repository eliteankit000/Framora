use framora_core::archive::{export_project_zip, import_project_zip_safe};
use framora_core::assets::{import_asset_immutable, verify_project_assets_integrity};
use framora_core::disk::{compute_project_disk_usage, preflight_disk_guard, purge_project_cache};
use framora_core::path_guard::sha256_bytes;
use framora_core::project::{
    create_project, load_project, migrate_project_manifest, update_project_metadata,
    ProjectManifest,
};
use framora_core::recovery::{
    cleanup_incomplete_project_temps, clear_autosave, create_backup_snapshot, recover_autosave,
    write_autosave,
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

fn build_valid_manifest_bytes(id: &str, schema_version: u32) -> Vec<u8> {
    serde_json::to_vec_pretty(&serde_json::json!({
        "schemaVersion": schema_version,
        "id": id,
        "title": "Test Archive",
        "aspectRatio": "16:9",
        "width": 1280,
        "height": 720,
        "fpsNum": 30,
        "fpsDen": 1,
        "engineVersions": {},
        "activeRevisionId": null,
        "createdAt": "2026-12-30T00:00:00Z",
        "updatedAt": "2026-12-30T00:00:00Z"
    }))
    .unwrap()
}

fn build_zip_from_entries(
    path: &std::path::Path,
    entries: &[(&str, &[u8], Option<u32>, CompressionMethod)],
) {
    let f = std::fs::File::create(path).unwrap();
    let mut zw = ZipWriter::new(f);
    for (name, data, mode, method) in entries {
        let mut opts = SimpleFileOptions::default().compression_method(*method);
        if let Some(m) = mode {
            opts = opts.unix_permissions(*m);
        }
        zw.start_file(*name, opts).unwrap();
        zw.write_all(data).unwrap();
    }
    zw.finish().unwrap();
}

#[test]
fn framora_sha256_asset_integrity_corruption_missing_and_dedup_guards() {
    let tmp = tempfile::tempdir().unwrap();
    let (root, _) = create_project(tmp.path(), "Asset Matrix", "9:16", 540, 960, 30, 1).unwrap();

    let payload_a = b"\x89PNG\r\n\x1a\nORIGINAL_A_12345";
    let p_a = tmp.path().join("hero_v1.png");
    let p_a_renamed = tmp.path().join("hero_different_filename.png");
    std::fs::write(&p_a, payload_a).unwrap();
    std::fs::write(&p_a_renamed, payload_a).unwrap();

    let r1 = import_asset_immutable(&root, &p_a, "visual", true).unwrap();
    assert_eq!(r1.sha256, sha256_bytes(payload_a));
    assert_eq!(r1.bytes, payload_a.len() as u64);

    // Same content under a different filename deduplicates to identical content-addressed asset
    let r_dup = import_asset_immutable(&root, &p_a_renamed, "visual", true).unwrap();
    assert_eq!(r1.asset_id, r_dup.asset_id);
    assert_eq!(r1.stored_rel_path, r_dup.stored_rel_path);

    // Modified content creates distinct content-addressed record
    let payload_b = b"\x89PNG\r\n\x1a\nMODIFIED_B_67890";
    let p_b = tmp.path().join("hero_v1_modified.png");
    std::fs::write(&p_b, payload_b).unwrap();
    let r2 = import_asset_immutable(&root, &p_b, "visual", true).unwrap();
    assert_ne!(r1.sha256, r2.sha256);

    let ok_rep = verify_project_assets_integrity(&root).unwrap();
    assert!(
        ok_rep.ok,
        "unexpected integrity errors: {:?}",
        ok_rep.errors
    );
    assert_eq!(ok_rep.checked_assets, 2);

    // Corrupted on-disk shard must fail integrity AND block export
    let shard_a = root.join(&r1.stored_rel_path);
    std::fs::write(&shard_a, b"CORRUPTED_BYTES").unwrap();
    let corrupt_rep = verify_project_assets_integrity(&root).unwrap();
    assert!(!corrupt_rep.ok);
    assert!(
        corrupt_rep
            .errors
            .iter()
            .any(|e| e.contains("Corrupted asset")),
        "{:?}",
        corrupt_rep.errors
    );
    assert!(export_project_zip(&root, &tmp.path().join("blocked.zip"), false).is_err());

    // Self-heal by re-importing authentic source file
    let healed = import_asset_immutable(&root, &p_a, "visual", true).unwrap();
    assert_eq!(healed.sha256, r1.sha256);
    assert!(verify_project_assets_integrity(&root).unwrap().ok);

    // Missing asset file must fail closed
    std::fs::remove_file(&shard_a).unwrap();
    let miss_rep = verify_project_assets_integrity(&root).unwrap();
    assert!(!miss_rep.ok);
    assert!(
        miss_rep.errors.iter().any(|e| e.contains("Missing asset")),
        "{:?}",
        miss_rep.errors
    );

    // Invalid metadata in assets_index.json must fail closed
    std::fs::write(root.join("assets/assets_index.json"), b"[{bad json").unwrap();
    assert!(verify_project_assets_integrity(&root).is_err());
}

#[test]
fn framora_crash_recovery_temps_and_metadata_updates() {
    let tmp = tempfile::tempdir().unwrap();
    let (root, manifest) =
        create_project(tmp.path(), "Crash Rec", "9:16", 540, 960, 30, 1).unwrap();

    // Update metadata cleanly and confirm timeline sync
    let updated = update_project_metadata(
        &root,
        Some("Renamed Offline"),
        Some("16:9"),
        Some(1280),
        Some(720),
        Some(30),
        Some(1),
    )
    .unwrap();
    assert_eq!(updated.id, manifest.id);
    assert_eq!(updated.title, "Renamed Offline");
    assert_eq!(updated.width, 1280);
    assert_eq!(updated.aspect_ratio, "16:9");

    // Simulate crashed atomic temp files alongside valid autosave & committed files
    write_autosave(
        &root,
        serde_json::json!({ "scriptTitle": "Crash Safe Draft" }),
    )
    .unwrap();
    let abandoned1 = root.join(".project.json.crashed123.tmp");
    let abandoned2 = root.join("assets/sha256/ab/.part.tmp");
    std::fs::create_dir_all(abandoned2.parent().unwrap()).unwrap();
    std::fs::write(&abandoned1, b"partial-write").unwrap();
    std::fs::write(&abandoned2, b"partial-asset").unwrap();

    let cleanup = cleanup_incomplete_project_temps(&root).unwrap();
    assert_eq!(cleanup.removed_temp_files, 2);
    assert!(!abandoned1.exists());
    assert!(!abandoned2.exists());

    // Idempotent recovery & non-colliding rapid backup snapshots
    assert_eq!(
        recover_autosave(&root).unwrap().unwrap().payload["scriptTitle"],
        "Crash Safe Draft"
    );
    assert_eq!(
        recover_autosave(&root).unwrap().unwrap().payload["scriptTitle"],
        "Crash Safe Draft"
    );
    let b1 = create_backup_snapshot(&root).unwrap();
    let b2 = create_backup_snapshot(&root).unwrap();
    assert_ne!(b1, b2);
}

#[test]
fn framora_malicious_archive_rejection_matrix() {
    let tmp = tempfile::tempdir().unwrap();
    let valid_manifest = build_valid_manifest_bytes("prj_valid1234", 1);
    let empty_idx = b"[]";

    // 1. Absolute / drive / UNC paths
    for bad_name in [
        "C:\\Windows\\win.ini",
        "/etc/passwd",
        "\\\\evil\\share\\x.txt",
        "file.txt:ads",
    ] {
        let zp = tmp.path().join("bad_path.zip");
        build_zip_from_entries(
            &zp,
            &[
                (
                    "project.json",
                    &valid_manifest,
                    None,
                    CompressionMethod::Stored,
                ),
                (
                    "assets/assets_index.json",
                    empty_idx,
                    None,
                    CompressionMethod::Stored,
                ),
                (bad_name, b"evil", None, CompressionMethod::Stored),
            ],
        );
        let dest = tmp.path().join("out_bad_path");
        assert!(
            import_project_zip_safe(&zp, &dest).is_err(),
            "expected failure for {bad_name}"
        );
        assert!(!dest.exists());
    }

    // 2. Symlink entry
    {
        let zp = tmp.path().join("symlink.zip");
        {
            let f = std::fs::File::create(&zp).unwrap();
            let mut zw = ZipWriter::new(f);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
            zw.start_file("project.json", opts).unwrap();
            zw.write_all(&valid_manifest).unwrap();
            zw.start_file("assets/assets_index.json", opts).unwrap();
            zw.write_all(empty_idx).unwrap();
            zw.add_symlink("assets/link", "/etc/passwd", opts).unwrap();
            zw.finish().unwrap();
        }
        let dest = tmp.path().join("out_sym");
        assert!(import_project_zip_safe(&zp, &dest).is_err());
        assert!(!dest.exists());
    }

    // 3. Duplicate & case-insensitive path collision
    {
        let zp = tmp.path().join("case_collision.zip");
        build_zip_from_entries(
            &zp,
            &[
                (
                    "project.json",
                    &valid_manifest,
                    None,
                    CompressionMethod::Stored,
                ),
                (
                    "PROJECT.JSON",
                    &valid_manifest,
                    None,
                    CompressionMethod::Stored,
                ),
                (
                    "assets/assets_index.json",
                    empty_idx,
                    None,
                    CompressionMethod::Stored,
                ),
            ],
        );
        let dest = tmp.path().join("out_case");
        assert!(import_project_zip_safe(&zp, &dest).is_err());
    }

    // 4. Unexpected executable payload
    {
        let zp = tmp.path().join("exec.zip");
        build_zip_from_entries(
            &zp,
            &[
                (
                    "project.json",
                    &valid_manifest,
                    None,
                    CompressionMethod::Stored,
                ),
                (
                    "assets/assets_index.json",
                    empty_idx,
                    None,
                    CompressionMethod::Stored,
                ),
                (
                    "outputs/malware.exe",
                    b"MZ",
                    None,
                    CompressionMethod::Stored,
                ),
            ],
        );
        let dest = tmp.path().join("out_exec");
        assert!(import_project_zip_safe(&zp, &dest).is_err());
    }

    // 5. Missing manifest & missing assets_index & unsupported version
    {
        let zp_miss = tmp.path().join("no_manifest.zip");
        build_zip_from_entries(
            &zp_miss,
            &[(
                "assets/assets_index.json",
                empty_idx,
                None,
                CompressionMethod::Stored,
            )],
        );
        assert!(import_project_zip_safe(&zp_miss, &tmp.path().join("out_nom")).is_err());

        let zp_ver = tmp.path().join("bad_ver.zip");
        let bad_ver_m = build_valid_manifest_bytes("prj_badver", 999);
        build_zip_from_entries(
            &zp_ver,
            &[
                ("project.json", &bad_ver_m, None, CompressionMethod::Stored),
                (
                    "assets/assets_index.json",
                    empty_idx,
                    None,
                    CompressionMethod::Stored,
                ),
            ],
        );
        assert!(import_project_zip_safe(&zp_ver, &tmp.path().join("out_ver")).is_err());
    }

    // 6. High-ratio deflate bomb (>512 KiB, >200:1)
    {
        let zp_bomb = tmp.path().join("bomb.zip");
        let zeros = vec![0u8; 2 * 1024 * 1024];
        build_zip_from_entries(
            &zp_bomb,
            &[
                (
                    "project.json",
                    &valid_manifest,
                    None,
                    CompressionMethod::Stored,
                ),
                (
                    "assets/assets_index.json",
                    empty_idx,
                    None,
                    CompressionMethod::Stored,
                ),
                ("graph/bomb.json", &zeros, None, CompressionMethod::Deflated),
            ],
        );
        assert!(import_project_zip_safe(&zp_bomb, &tmp.path().join("out_bomb")).is_err());
    }

    // 7. Invalid asset hash mismatch inside archive
    {
        let zp_bad_hash = tmp.path().join("tampered_asset.zip");
        let fake_sha = "0".repeat(64);
        let rel = format!("assets/sha256/{}/{}.png", &fake_sha[..2], fake_sha);
        let idx = serde_json::to_vec_pretty(&serde_json::json!([{
            "assetId": "ast_0000000000000000",
            "originalName": "bad.png",
            "sha256": fake_sha,
            "bytes": 9,
            "ext": "png",
            "storedRelPath": rel,
            "role": "visual",
            "rightsConfirmed": true,
            "rightsRecordedAt": "2026-12-30T00:00:00Z",
            "importedAt": "2026-12-30T00:00:00Z"
        }]))
        .unwrap();
        build_zip_from_entries(
            &zp_bad_hash,
            &[
                (
                    "project.json",
                    &valid_manifest,
                    None,
                    CompressionMethod::Stored,
                ),
                (
                    "assets/assets_index.json",
                    &idx,
                    None,
                    CompressionMethod::Stored,
                ),
                (&rel, b"TAMPERED!", None, CompressionMethod::Stored),
            ],
        );
        let dest = tmp.path().join("out_hash");
        let err = import_project_zip_safe(&zp_bad_hash, &dest).unwrap_err();
        assert!(err.contains("ARCHIVE_ASSET_INTEGRITY_FAILED"), "{err}");
        assert!(!dest.exists());
    }
}
