import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.NODE_ENV = 'test';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const { db, closeDatabase, now, STORAGE_DIR, uid, withTransaction } = await import('../server/db.ts');
const { HAS_FFMPEG, ffmpeg } = await import('../server/lib/media.ts');
const { sha256Canonical } = await import('../server/lib/canonical-hash.ts');
const { validateEditAst } = await import('../server/lib/reverse-engineering/edit-ast.ts');
const { runCreateModeOrchestratorOutsideTx } = await import('../server/lib/create-mode/orchestrator.ts');
const { generateStoryboardTx } = await import('../server/lib/create-mode/storyboard-graph.ts');
const {
  ASSET_CATEGORIES,
  COPYRIGHT_SAFEGUARD_NOTICE,
  analyzeVisualReferencesOutsideTx,
  approveCharacterRevisionTx,
  approveVisualStyleProfileTx,
  checkCharacterContinuityTx,
  computeVisualStyleRevisionDiff,
  createOrUpdateCharacterTx,
  importReStyleToVisualProfileTx,
  listAssetsWithUsageTx,
  replaceCreateAssetOutsideTx,
  updateVisualStyleProfileTx,
  uploadCreateAssetOutsideTx,
  upsertAssetMetadataTx,
  verifyAssetChecksumOutsideTx,
  visualProfileToEditAst,
} = await import('../server/lib/create-mode/visuals-assets.ts');

function makePngBuffer(width = 32, height = 32, r = 217, g = 119, b = 87): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  row[0] = 0;
  for (let x = 0; x < width; x++) {
    row[1 + x * 3] = r;
    row[2 + x * 3] = g;
    row[3 + x * 3] = b;
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
    const out = Buffer.alloc(4);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
    return out;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    return Buffer.concat([len, t, data, crc32(Buffer.concat([t, data]))]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('Phase 6 Visual Reference Intelligence, RE Bridge, 12-Category Assets & Canonical Characters', { timeout: 90_000 }, async () => {
  assert.equal(ASSET_CATEGORIES.length, 12);

  const userId = uid('usr_p6');
  const projectId = uid('prj_p6');
  const convId = uid('cnv_p6');
  const ts = now();
  const createdFiles: string[] = [];

  await db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, created_at)
     VALUES (?, ?, 'hash', 'Phase6 Tester', 'user', true, ?)`,
  ).run(userId, `${userId}@framora.test`, ts);
  await db.prepare(
    `INSERT INTO projects (id, user_id, name, aspect_ratio, language, created_at, updated_at)
     VALUES (?, ?, 'Phase6 Visuals Project', '9:16', 'en', ?, ?)`,
  ).run(projectId, userId, ts, ts);
  await db.prepare(
    `INSERT INTO conversations (id, user_id, project_id, title, active_composer_mode, created_at, updated_at)
     VALUES (?, ?, ?, 'Phase6 Chat', 'create', ?, ?)`,
  ).run(convId, userId, projectId, ts, ts);

  // 1. Security checks: reject EICAR & bad binary; enforce rightsConfirmed never auto-true
  await assert.rejects(
    () =>
      uploadCreateAssetOutsideTx({
        userId,
        projectId,
        filename: 'malware.png',
        buffer: Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'),
        category: 'images',
      }),
    /Security validation rejected/i,
  );

  await assert.rejects(
    () =>
      uploadCreateAssetOutsideTx({
        userId,
        projectId,
        filename: 'fake.png',
        buffer: Buffer.from('not-a-real-png-binary'),
        category: 'images',
      }),
    /Unsupported or unrecognized binary/i,
  );

  const imgBuf = makePngBuffer(48, 48, 217, 119, 87);
  const uploadedImg = await uploadCreateAssetOutsideTx({
    userId,
    projectId,
    filename: 'moodboard.png',
    buffer: imgBuf,
    category: 'images',
    // rightsConfirmed intentionally omitted -> must default to FALSE!
  });
  assert.equal(uploadedImg.metadata.rightsConfirmed, false, 'rights_confirmed must NEVER auto-default to true');
  createdFiles.push(path.join(STORAGE_DIR, 'assets', path.basename(uploadedImg.asset.storage_key)));

  // Omitting rightsConfirmed on update preserves existing FALSE
  const preservedFalse = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_meta_preserve' },
    (tx) => upsertAssetMetadataTx(tx, { userId, assetId: uploadedImg.asset.id, category: 'backgrounds' }),
  );
  assert.equal(preservedFalse.rightsConfirmed, false);

  // Explicit confirmation sets true
  const confirmedTrue = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_meta_confirm' },
    (tx) => upsertAssetMetadataTx(tx, { userId, assetId: uploadedImg.asset.id, category: 'backgrounds', rightsConfirmed: true }),
  );
  assert.equal(confirmedTrue.rightsConfirmed, true);

  // Upload optional genuine FFmpeg MP4 reference video if FFmpeg present
  const refAssetIds = [uploadedImg.asset.id];
  if (HAS_FFMPEG) {
    const mp4Temp = path.join(STORAGE_DIR, 'cache', `p6-ref-${Date.now()}.mp4`);
    fs.mkdirSync(path.dirname(mp4Temp), { recursive: true });
    const ffRes = await ffmpeg([
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=12:duration=2.0',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2.0',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-y', mp4Temp,
    ]);
    if (ffRes.code === 0 && fs.existsSync(mp4Temp)) {
      const mp4Buf = fs.readFileSync(mp4Temp);
      fs.rmSync(mp4Temp, { force: true });
      const uploadedVid = await uploadCreateAssetOutsideTx({
        userId,
        projectId,
        filename: 'ref-clip.mp4',
        buffer: mp4Buf,
        category: 'videos',
        rightsConfirmed: true,
      });
      refAssetIds.push(uploadedVid.asset.id);
      createdFiles.push(path.join(STORAGE_DIR, 'assets', path.basename(uploadedVid.asset.storage_key)));
    }
  }

  // 2. Analyze Visual References outside DB TX (rightsConfirmed required)
  await assert.rejects(
    () =>
      analyzeVisualReferencesOutsideTx({
        userId,
        projectId,
        name: 'Blocked Style',
        sourceAssetIds: refAssetIds,
        rightsConfirmed: false,
      }),
    /Confirm rights/i,
  );

  const vsp = await analyzeVisualReferencesOutsideTx({
    userId,
    projectId,
    name: 'Studio Terracotta Direction',
    description: 'Clean high-clarity explainer framing',
    applicationMode: 'enhanced_cinematic',
    sourceAssetIds: refAssetIds,
    rightsConfirmed: true,
  });
  assert.ok(vsp.id.startsWith('vsp_'));
  assert.equal(vsp.revisionNumber, 1);
  assert.equal(vsp.animationVocabulary.copyrightSafeguard, COPYRIGHT_SAFEGUARD_NOTICE);
  assert.ok(Array.isArray(vsp.colorRules?.palette) && (vsp.colorRules.palette as string[]).length > 0);
  assert.equal(vsp.qaReport.checks.rightsStatus, 'confirmed');

  // Edit profile rules -> Rev 2, diff Rev 1 vs Rev 2, restore Rev 1 -> Rev 3, then hash-approve!
  const updRev2 = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_upd_vsp' },
    (tx) =>
      updateVisualStyleProfileTx(tx, {
        userId,
        profileId: vsp.id,
        applicationMode: 'faithful',
        cameraRules: { ...vsp.cameraRules, shotDurationTargetSec: 2.1 },
        resolvedAnswers: { uq_typography: 'Clean Geometric Sans Bold' },
        changeSummary: 'Tighten cut cadence & set typography font',
      }),
  );
  assert.equal(updRev2.revisionNumber, 2);

  const diffs = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_diff_vsp' },
    async (tx) => {
      const revs = await tx.all<any>(
        `SELECT * FROM cm_visual_style_profile_revisions WHERE profile_id = ? AND user_id = ? ORDER BY revision_number ASC`,
        [vsp.id, userId],
      );
      return computeVisualStyleRevisionDiff(revs[0], revs[1]);
    },
  );
  assert.ok(diffs.some((d) => d.field === 'applicationMode'));
  assert.ok(diffs.some((d) => d.field === 'cameraRules'));

  const restoredRev3 = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_restore_vsp' },
    (tx) => updateVisualStyleProfileTx(tx, { userId, profileId: vsp.id, restoreRevisionNumber: 1 }),
  );
  assert.equal(restoredRev3.revisionNumber, 3);

  await assert.rejects(
    () =>
      withTransaction(
        { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_bad_approve' },
        (tx) => approveVisualStyleProfileTx(tx, { userId, profileId: vsp.id, contentHash: 'wrong-hash' }),
      ),
    /hash mismatch/i,
  );

  const approvedVsp = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_approve_vsp' },
    (tx) => approveVisualStyleProfileTx(tx, { userId, profileId: vsp.id, contentHash: restoredRev3.contentHash }),
  );
  assert.equal(approvedVsp.approved, true);

  // Bidirectional RE bridge: visualProfileToEditAst + importReStyleToVisualProfileTx
  const vspRow = await db.prepare(`SELECT * FROM cm_visual_style_profiles WHERE id = ?`).get(vsp.id) as any;
  const convertedAst = visualProfileToEditAst(vspRow);
  assert.equal(convertedAst.schemaVersion, '1.0');
  assert.ok(convertedAst.color.palette.length >= 1);

  const reProfileId = uid('rsp');
  const reRevId = uid('rsr');
  const astJson = validateEditAst(convertedAst);
  await db.prepare(
    `INSERT INTO re_style_profiles (id, user_id, project_id, name, description, current_revision_id, created_at, updated_at)
     VALUES (?, ?, ?, 'Extracted RE Kinetic', 'From RE test', ?, ?, ?)`,
  ).run(reProfileId, userId, projectId, reRevId, ts, ts);
  await db.prepare(
    `INSERT INTO re_style_profile_revisions (id, style_profile_id, user_id, revision_number, edit_ast_json, content_hash, created_at)
     VALUES (?, ?, ?, 1, ?, ?, ?)`,
  ).run(reRevId, reProfileId, userId, JSON.stringify(astJson), sha256Canonical(astJson), ts);

  const bridgedVsp = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_import_re' },
    (tx) =>
      importReStyleToVisualProfileTx(tx, {
        userId,
        projectId,
        reStyleProfileId: reProfileId,
        applicationMode: 'original_framora',
        rightsConfirmed: true,
      }),
  );
  assert.ok(bridgedVsp.name.includes('Extracted RE Kinetic'));
  assert.equal(bridgedVsp.applicationMode, 'original_framora');

  // 3. Canonical Character Sheet versioning, continuity check & approved video protection
  const charRev1 = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_char1' },
    (tx) =>
      createOrUpdateCharacterTx(tx, {
        userId,
        projectId,
        name: 'Ada Narrator',
        appearance: { hair: 'dark_bob', glasses: true },
        proportions: { headToBody: '1:6' },
        colors: { palette: ['#D97757', '#18181B'] },
        clothing: { jacket: 'terracotta_blazer' },
        expressions: ['neutral', 'explaining', 'excited'],
        referenceAssetIds: [uploadedImg.asset.id],
        approve: true,
      }),
  );
  assert.equal(charRev1.approved, true);

  // Drafting revision 2 changes proportions & colors without silently mutating approved revision 1!
  const charRev2 = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_char2' },
    (tx) =>
      createOrUpdateCharacterTx(tx, {
        userId,
        projectId,
        characterId: charRev1.characterId,
        name: 'Ada Narrator',
        appearance: { hair: 'dark_bob', glasses: true },
        proportions: { headToBody: '1:4' },
        colors: { palette: ['#F4F4F5', '#09090B'] },
        clothing: { jacket: 'denim_coat' },
        expressions: ['neutral', 'explaining'],
        referenceAssetIds: [uploadedImg.asset.id],
        approve: false,
      }),
  );
  assert.equal(charRev2.revisionNumber, 2);
  assert.equal(charRev2.approved, false);

  const charRowMid = await db.prepare(`SELECT * FROM cm_characters WHERE id = ?`).get(charRev1.characterId) as any;
  assert.equal(charRowMid.approved_revision_id, charRev1.revisionId, 'Approved revision must stay pinned to rev 1');

  const contReport = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_char_cont' },
    (tx) => checkCharacterContinuityTx(tx, { userId, characterId: charRev1.characterId }),
  );
  assert.equal(contReport.preservesApprovedVideos, true);
  assert.equal(contReport.status, 'WARNING');
  assert.ok(contReport.issues.some((i: any) => i.field === 'proportions'));
  assert.ok(contReport.issues.some((i: any) => i.field === 'colors'));

  // Hash-locked character approval
  await assert.rejects(
    () =>
      withTransaction(
        { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_char_bad_hash' },
        (tx) => approveCharacterRevisionTx(tx, { userId, characterId: charRev1.characterId, contentHash: 'stale-hash' }),
      ),
    /hash mismatch/i,
  );
  const charApprovedRev2 = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_char_approve_2' },
    (tx) => approveCharacterRevisionTx(tx, { userId, characterId: charRev1.characterId, contentHash: charRev2.contentHash }),
  );
  assert.equal(charApprovedRev2.approvedRevisionId, charRev2.revisionId);

  // 4. Live Asset Usage, Checksum Verification & Replacement Invalidation
  // Seed minimal-motion builtin style FK fixture (matching full pipeline setup) for storyboard compilation
  if (!db.prepare('SELECT id FROM animation_styles WHERE id = ?').get('minimal-motion')) {
    const { buildStyleAdapter } = await import('../server/lib/style-adapter.ts');
    const { signSandboxAttestation } = await import('../server/lib/sandbox/attestation.ts');
    const pkgHash = crypto.randomBytes(32).toString('hex');
    db.prepare(
      `INSERT INTO project_assets (id, user_id, kind, filename, original_name, mime, detected_mime, size, checksum, storage_key, status, created_at)
       VALUES ('ast_mm_pkg', ?, 'other', 'mm.zip', 'mm.zip', 'application/zip', 'application/zip', 512, ?, 'storage/skills/mm.zip', 'ready', ?)`,
    ).run(userId, pkgHash, ts);
    db.prepare(
      `INSERT INTO animation_skills (id, name, description, version, asset_id, storage_key, checksum, size, status, uploaded_by, created_at, updated_at)
       VALUES ('skl_mm_pkg', 'Minimal Motion Pack', 'Builtin pack', '1.0.0', 'ast_mm_pkg', 'storage/skills/mm.zip', ?, 512, 'analyzed', ?, ?, ?)`,
    ).run(pkgHash, userId, ts, ts);
    db.prepare(
      `INSERT INTO animation_styles (id, name, slug, category, description, skill_id, skill_package_id, capabilities, ratios, resolutions, example_status, status, published, version, evidence, tags, created_at, updated_at)
       VALUES ('minimal-motion', 'Minimal Motion', 'minimal-motion', '2d', 'Builtin preset', 'skl_mm_pkg', 'skl_mm_pkg', '[]', '["9:16","16:9","1:1"]', '["1080x1920","1920x1080","1280x720","720x1280"]', 'placeholder', 'DISCOVERED', FALSE, 1, '[]', '[]', ?, ?)`,
    ).run(ts, ts);
    const adapter = await buildStyleAdapter('minimal-motion', { id: userId, email: `${userId}@framora.test` });
    db.prepare(
      `INSERT INTO project_assets (id, user_id, kind, filename, original_name, mime, detected_mime, size, checksum, storage_key, status, created_at)
       VALUES ('ast_mm_out', ?, 'other', 'mm_out.mp4', 'mm_out.mp4', 'video/mp4', 'video/mp4', 1024, 'chk_mm_out', 'storage/assets/mm_out.mp4', 'ready', ?)`,
    ).run(userId, ts);
    const sig = signSandboxAttestation({
      runId: 'tst_mm_run',
      styleId: 'minimal-motion',
      isolationType: 'container',
      packageHash: pkgHash,
      adapterHash: adapter.adapter_hash,
      outputAssetId: 'ast_mm_out',
    });
    db.prepare(
      `INSERT INTO style_test_runs (id, style_id, actor_id, status, environment, isolation_type, input_spec, checks_report, output_asset_id, duration_ms, package_hash, adapter_hash, attestation_signature, created_at, updated_at)
       VALUES ('tst_mm_run', 'minimal-motion', ?, 'passed', 'isolated_container', 'container', '{}', '{"overallPass":true}', 'ast_mm_out', 1000, ?, ?, ?, ?, ?)`,
    ).run(userId, pkgHash, adapter.adapter_hash, sig, ts, ts);
  }
  const scrId = uid('scr');
  const scrRevId = uid('srev');
  await db.prepare(
    `INSERT INTO scripts (id, project_id, user_id, title, content, language, format, target_type, target_count, actual_count, count_pass, score, score_report, version, created_at, updated_at)
     VALUES (?, ?, ?, 'P6 SB Script', 'Narrating photonic scene.', 'en', 'short', 'words', 20, 4, true, 90, '{}', 1, ?, ?)`,
  ).run(scrId, projectId, userId, ts, ts);
  await db.prepare(
    `INSERT INTO cm_script_revisions (id, script_id, user_id, project_id, revision_number, segments_json, actual_word_count, is_approved, content_hash, created_at)
     VALUES (?, ?, ?, ?, 1, ?, 4, true, 'p6shash', ?)`,
  ).run(scrRevId, scrId, userId, projectId, JSON.stringify([{ id: 'seg1', order: 1, type: 'hook', text: 'Narrating photonic scene.', estimatedDurationSec: 5 }]), ts);

  const sb = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_sb_gen' },
    async (tx) => {
      const gen = await generateStoryboardTx(tx, {
        userId,
        projectId,
        scriptId: scrId,
        scriptRevisionId: scrRevId,
        visualStyleProfileId: vsp.id,
        characterIds: [charRev1.characterId],
      });
      // Bind uploadedImg into Scene 1 assets so usage/invalidation tracks it
      gen.hierarchy.sequences[0].scenes[0].assetIds.push(uploadedImg.asset.id);
      await tx.run(`UPDATE cm_storyboard_revisions SET hierarchy_json = ? WHERE id = ?`, [JSON.stringify(gen.hierarchy), gen.revisionId]);
      return gen;
    },
  );
  assert.ok(sb.hierarchy.sequences[0].scenes[0].shots[0].characterPositions.some((p: any) => p.name === 'Ada Narrator'));

  const usageRes = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p6_list_usage' },
    (tx) => listAssetsWithUsageTx(tx, { userId, projectId }),
  );
  const bgRow = usageRes.assets.find((a) => a.id === uploadedImg.asset.id);
  assert.ok(bgRow);
  assert.ok(bgRow.usageRefs.some((u: string) => u.includes('Storyboard')));
  assert.ok(bgRow.dependentScenes.length >= 1);

  const chkOk = await verifyAssetChecksumOutsideTx(userId, uploadedImg.asset.id);
  assert.equal(chkOk.verified, true);

  // Replace asset cleanly -> downstream storyboard invalidated!
  const imgBufV2 = makePngBuffer(64, 64, 30, 140, 220);
  const replaced = await replaceCreateAssetOutsideTx({
    userId,
    oldAssetId: uploadedImg.asset.id,
    filename: 'moodboard-v2.png',
    buffer: imgBufV2,
    rightsConfirmed: true,
  });
  createdFiles.push(path.join(STORAGE_DIR, 'assets', path.basename(replaced.newAsset.storage_key)));
  assert.equal(replaced.version, 2);
  assert.ok(replaced.invalidatedTargets.includes(`storyboard:${sb.storyboardId}`));
  const sbAfter = await db.prepare(`SELECT status FROM cm_storyboards WHERE id = ?`).get(sb.storyboardId) as any;
  assert.equal(sbAfter.status, 'invalidated');

  // 5. Orchestrator emits both create_visual_profile and create_asset_library in chat
  const orch = await runCreateModeOrchestratorOutsideTx({
    userId,
    userEmail: `${userId}@framora.test`,
    conversationId: convId,
    projectId,
    prompt: 'Analyze visual reference direction and inspect characters in the asset library',
    autoExecuteSafeActions: false,
  });
  const arts = ((orch.structuredParts as any)?.generativeArtifacts || []) as any[];
  assert.ok(arts.some((a) => a.type === 'create_visual_profile'));
  assert.ok(arts.some((a) => a.type === 'create_asset_library'));

  // Cleanup temp files cleanly inside STORAGE_DIR
  for (const f of createdFiles) {
    try { fs.rmSync(f, { force: true }); } catch {}
  }
});

after(async () => {
  await closeDatabase().catch(() => {});
});
