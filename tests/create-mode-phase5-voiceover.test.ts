import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const { db, closeDatabase, now, STORAGE_DIR, uid, withTransaction } = await import('../server/db.ts');
const { HAS_FFMPEG, ffmpeg } = await import('../server/lib/media.ts');
const { sha256Canonical, sha256Hex } = await import('../server/lib/canonical-hash.ts');
const { resolveContainedStoragePath } = await import('../server/lib/media-probe-worker.ts');
const { createScriptRevisionTx, approveScriptRevisionTx } = await import('../server/lib/create-mode/scripts.ts');
const { runCreateModeOrchestratorOutsideTx } = await import('../server/lib/create-mode/orchestrator.ts');
const {
  DELIVERY_EMOTIONS,
  ELEVENLABS_MODEL_CAPABILITIES,
  auditionElevenLabsVoiceOutsideTx,
  buildVadWordAlignment,
  createVoiceoverSessionTx,
  listElevenLabsVoices,
  rebuildAlignmentAndStitchOutsideTx,
  runAudioQaCheck,
  synthesizeVoiceoverSegmentOutsideTx,
  updateVoiceoverSessionTx,
} = await import('../server/lib/create-mode/voiceover.ts');

test('Phase 5 Capabilities, Discovery Filters & Audition Calibration: outside-TX ElevenLabs, consent gates & fail-closed checks', async () => {
  assert.equal(DELIVERY_EMOTIONS.length, 12);
  assert.ok(DELIVERY_EMOTIONS.some((e) => e.id === 'neutral'));
  assert.equal(ELEVENLABS_MODEL_CAPABILITIES.eleven_flash_v2_5.supportsSimilarity, false);
  assert.equal(ELEVENLABS_MODEL_CAPABILITIES.eleven_flash_v2_5.supportsAudioTags, false);
  assert.equal(ELEVENLABS_MODEL_CAPABILITIES.eleven_v3.supportsAudioTags, true);
  assert.equal(ELEVENLABS_MODEL_CAPABILITIES.eleven_v3.supportsSentenceDelivery, true);

  const missingKey = await listElevenLabsVoices({ apiKey: '' });
  assert.equal(missingKey.configured, false);
  assert.equal(missingKey.voices.length, 0);

  const filtered = await listElevenLabsVoices({
    apiKey: 'el-test-key',
    filters: { language: 'en', accent: 'british', presentation: 'warm' },
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          voices: [
            {
              voice_id: 'v_uk_1',
              name: 'Arthur',
              category: 'premade',
              labels: { language: 'en', accent: 'british', gender: 'warm baritone', age: 'middle_aged', use_case: 'documentary' },
              preview_url: 'https://cdn.example/arthur.mp3',
            },
            {
              voice_id: 'v_us_2',
              name: 'Maya',
              category: 'cloned',
              labels: { language: 'en', accent: 'american', gender: 'crisp' },
              fine_tuning: { is_allowed_to_fine_tune: false },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });
  assert.equal(filtered.configured, true);
  assert.equal(filtered.voices.length, 1);
  assert.equal(filtered.voices[0].voiceId, 'v_uk_1');

  // Missing ElevenLabs API key fails closed cleanly on audition
  const blockedAud = await auditionElevenLabsVoiceOutsideTx({
    userId: 'usr_none',
    voiceId: 'v_uk_1',
    sampleText: 'Testing natural optical narration pacing.',
    elevenlabsApiKey: '',
  });
  assert.equal(blockedAud.blocked, true);

  // Live mocked audition runs outside any DB transaction & computes sample calibration
  const fakeMp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1200, 1)]);
  let txDuringAudition = false;
  const okAud = await auditionElevenLabsVoiceOutsideTx({
    userId: 'usr_aud',
    voiceId: 'v_uk_1',
    modelId: 'eleven_flash_v2_5',
    sampleText: 'Photonic waveguides bend light inside silicon.',
    totalScriptWordCount: 120,
    elevenlabsApiKey: 'el-test-key',
    fetchFn: async () => {
      const txRow = (await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get()) as any;
      txDuringAudition = Boolean(txRow?.txid);
      return new Response(
        JSON.stringify({
          audio_base64: fakeMp3.toString('base64'),
          alignment: {
            characters: 'Photonic waveguides bend light inside silicon.'.split(''),
            character_start_times_seconds: 'Photonic waveguides bend light inside silicon.'
              .split('')
              .map((_, i) => Number((i * 0.06).toFixed(2))),
            character_end_times_seconds: 'Photonic waveguides bend light inside silicon.'
              .split('')
              .map((_, i) => Number(((i + 1) * 0.06).toFixed(2))),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });
  assert.equal(txDuringAudition, false);
  assert.equal(okAud.blocked, false);
  if (!okAud.blocked) {
    assert.ok(okAud.measuredSampleSec > 2.0);
    assert.ok(okAud.calibratedScriptDurationSec > 35);
    assert.ok(String(okAud.audioUrl).startsWith('data:audio/mpeg;base64,'));
  }
});

test('Phase 5 Full Synthesis, FFmpeg VAD & Stitching, Permissions, Revisions & Orchestrator Generative UI', async () => {
  const userId = uid('usr_cm_p5');
  const projectId = uid('prj_cm_p5');
  const convId = uid('cnv_cm_p5');
  const scriptId = uid('scr_cm_p5');
  const ts = now();

  const createdFiles: string[] = [];

  await db
    .prepare(
      `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, created_at)
       VALUES (?, ?, 'hash', 'Phase5 Producer', 'user', true, ?)`,
    )
    .run(userId, `${userId}@framora.test`, ts);

  await db
    .prepare(
      `INSERT INTO projects (id, user_id, title, name, description, aspect_ratio, format, target_duration_sec, language, created_at, updated_at)
       VALUES (?, ?, 'Voiceover Photonics', 'Voiceover Photonics', '', '9:16', 'short', 60, 'en', ?, ?)`,
    )
    .run(projectId, userId, ts, ts);

  await db
    .prepare(
      `INSERT INTO conversations (id, project_id, user_id, title, aspect_ratio, active_composer_mode, created_at, updated_at)
       VALUES (?, ?, ?, 'VO Studio Conv', '9:16', 'create', ?, ?)`,
    )
    .run(convId, projectId, userId, ts, ts);

  const initialSegs = [
    {
      id: 'seg_vo_1',
      order: 1,
      type: 'hook' as const,
      text: 'Watch SiPh lasers lock phase across silicon waveguides!',
      wordCount: 8,
      estimatedDurationSec: 4,
      writingDirection: 'Opening hook',
      deliverySuggestion: 'confident',
      sourceRefs: [],
      qaStatus: 'PASS' as const,
      locked: false,
    },
    {
      id: 'seg_vo_2',
      order: 2,
      type: 'main_explanation' as const,
      text: 'Every interferometer ring measures tiny phase drift inside the chip.',
      wordCount: 10,
      estimatedDurationSec: 5,
      writingDirection: 'Clear explanation',
      deliverySuggestion: 'neutral',
      sourceRefs: [],
      qaStatus: 'PASS' as const,
      locked: false,
    },
  ];

  await db
    .prepare(
      `INSERT INTO scripts (id, project_id, user_id, title, content, format, language, version, actual_count, target_count, created_at, updated_at)
       VALUES (?, ?, ?, 'SiPh Script', ?, 'short', 'en', 1, 18, 25, ?, ?)`,
    )
    .run(scriptId, projectId, userId, initialSegs.map((s) => s.text).join('\n\n'), ts, ts);

  const draftRev = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p5_seed_script_rev' },
    (tx) =>
      createScriptRevisionTx(tx, {
        userId,
        scriptId,
        segments: initialSegs,
        editSource: 'manual_edit',
        editSummary: 'Draft for VO',
      }),
  );

  // Unapproved script must block creating a production voiceover session (409)
  await assert.rejects(
    () =>
      withTransaction({ tenantId: userId, userId, roleContext: 'api', purpose: 'p5_unapproved_vo' }, (tx) =>
        createVoiceoverSessionTx(tx, {
          userId,
          projectId,
          scriptId,
          scriptRevisionId: draftRev.revisionId,
          voiceId: 'voice_v3',
          modelId: 'eleven_v3',
        }),
      ),
    (err: any) => err?.status === 409,
  );

  // Approve exact script revision hash
  await withTransaction({ tenantId: userId, userId, roleContext: 'api', purpose: 'p5_approve_script' }, (tx) =>
    approveScriptRevisionTx(tx, {
      userId,
      userEmail: `${userId}@framora.test`,
      scriptId,
      revisionId: draftRev.revisionId,
      contentHash: draftRev.contentHash,
    }),
  );

  // Custom voice provider without explicit cloningPermissionConfirmed must fail 400
  await assert.rejects(
    () =>
      withTransaction({ tenantId: userId, userId, roleContext: 'api', purpose: 'p5_consent_gate' }, (tx) =>
        createVoiceoverSessionTx(tx, {
          userId,
          projectId,
          scriptId,
          scriptRevisionId: draftRev.revisionId,
          provider: 'custom',
          voiceId: 'custom_clone_1',
          modelId: 'eleven_v3',
          cloningPermissionConfirmed: false,
        }),
      ),
    (err: any) => err?.status === 400,
  );

  // Create session filtering settings strictly through eleven_flash_v2_5 capability mask
  const flashSess = await withTransaction(
    { tenantId: userId, userId, roleContext: 'api', purpose: 'p5_flash_cap' },
    (tx) =>
      createVoiceoverSessionTx(tx, {
        userId,
        projectId,
        scriptId,
        scriptRevisionId: draftRev.revisionId,
        provider: 'elevenlabs',
        voiceId: 'voice_v3',
        voiceName: 'Studio Narrator',
        modelId: 'eleven_flash_v2_5',
        settings: { speed: 1.05, stability: 0.6, similarityBoost: 0.9, style: 0.7, speakerBoost: true },
        globalDelivery: 'confident',
        pronunciationDict: [{ term: 'SiPh', spokenAs: 'sigh-figh' }],
      }),
  );
  assert.equal(flashSess.modelCapabilities.supportsSimilarity, false);

  const flashRow = (await db
    .prepare(`SELECT settings_json FROM cm_voiceover_sessions WHERE id = ?`)
    .get(flashSess.sessionId)) as any;
  const flashSettings = typeof flashRow.settings_json === 'string' ? JSON.parse(flashRow.settings_json) : flashRow.settings_json;
  assert.equal(flashSettings.speed, 1.05);
  assert.equal(flashSettings.similarityBoost, undefined);
  assert.equal(flashSettings.style, undefined);
  assert.equal(flashSettings.speakerBoost, undefined);

  // Upgrade session to eleven_v3 and check audio-tag synthesis outside DB TX + pronunciation substitution
  await withTransaction({ tenantId: userId, userId, roleContext: 'api', purpose: 'p5_upg_v3' }, (tx) =>
    updateVoiceoverSessionTx(tx, {
      userId,
      sessionId: flashSess.sessionId,
      modelId: 'eleven_v3',
      settings: { style: 0.25, similarityBoost: 0.85, speakerBoost: true },
      segmentUpdates: [{ segmentId: 'seg_vo_1', delivery: 'confident', pauseAfterSec: 0.6 }],
    }),
  );

  // Create real MP3/WAV audio fixtures via FFmpeg when available so Audio QA + VAD + Stitching execute end-to-end
  let synthSampleBytes: Buffer;
  let uploadWavKey = '';
  let uploadAssetId = '';
  if (HAS_FFMPEG) {
    const tmpMp3Key = path.join('storage', 'assets', userId, `${uid('seg1')}.mp3`);
    const tmpMp3Abs = resolveContainedStoragePath(tmpMp3Key, STORAGE_DIR)!;
    fs.mkdirSync(path.dirname(tmpMp3Abs), { recursive: true });
    const genMp3 = await ffmpeg(
      ['-f', 'lavfi', '-i', 'sine=frequency=340:duration=1.4', '-af', 'volume=-12dB', '-c:a', 'libmp3lame', '-y', tmpMp3Abs],
    );
    assert.equal(genMp3.code, 0);
    synthSampleBytes = fs.readFileSync(tmpMp3Abs);
    createdFiles.push(tmpMp3Abs);

    // Uploaded segment 2 WAV with a real middle silence gap so FFmpeg VAD distinguishes 2 spoken windows
    uploadWavKey = path.join('storage', 'assets', userId, `${uid('seg2')}.wav`);
    const wavAbs = resolveContainedStoragePath(uploadWavKey, STORAGE_DIR)!;
    fs.mkdirSync(path.dirname(wavAbs), { recursive: true });
    const genWav = await ffmpeg([
      '-f', 'lavfi', '-i', 'sine=frequency=380:sample_rate=44100:duration=0.9',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=0.5',
      '-f', 'lavfi', '-i', 'sine=frequency=410:sample_rate=44100:duration=0.9',
      '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1,volume=-10dB[a]',
      '-map', '[a]', '-y', wavAbs,
    ]);
    assert.equal(genWav.code, 0);
    createdFiles.push(wavAbs);
    const wavBuf = fs.readFileSync(wavAbs);
    uploadAssetId = uid('ast');
    await db
      .prepare(
        `INSERT INTO project_assets (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, checksum, duration, storage_key, status, scan_status, created_at)
         VALUES (?, ?, ?, 'voiceover', 'uploaded-seg2.wav', 'uploaded-seg2.wav', 'audio/wav', 'audio/wav', ?, ?, 2.3, ?, 'ready', 'clean', ?)`,
      )
      .run(uploadAssetId, projectId, userId, wavBuf.length, sha256Hex(wavBuf), uploadWavKey, ts);
  } else {
    synthSampleBytes = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(1024, 1)]);
  }

  let txDuringTts = false;
  let capturedTtsText = '';
  const spokenSampleText = '[confident] Watch sigh-figh lasers lock phase across silicon waveguides!';
  const s1Res = await synthesizeVoiceoverSegmentOutsideTx({
    userId,
    sessionId: flashSess.sessionId,
    segmentId: 'seg_vo_1',
    elevenlabsApiKey: 'el-test-key',
    fetchFn: async (_url, init) => {
      const txRow = (await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get()) as any;
      txDuringTts = Boolean(txRow?.txid);
      const bodyObj = JSON.parse(String(init?.body || '{}'));
      capturedTtsText = String(bodyObj.text || '');
      return new Response(
        JSON.stringify({
          audio_base64: synthSampleBytes.toString('base64'),
          alignment: {
            characters: spokenSampleText.split(''),
            character_start_times_seconds: spokenSampleText.split('').map((_, i) => Number((i * 0.02).toFixed(3))),
            character_end_times_seconds: spokenSampleText.split('').map((_, i) => Number(((i + 1) * 0.02).toFixed(3))),
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  assert.equal(txDuringTts, false);
  assert.ok(capturedTtsText.includes('[confident]'), 'eleven_v3 audio tag must be applied');
  assert.ok(capturedTtsText.includes('sigh-figh'), 'Pronunciation dictionary substitution must run before TTS');
  assert.equal(s1Res.blocked, false);
  if (!s1Res.blocked) {
    assert.equal(s1Res.segment.alignmentSource, 'elevenlabs_timestamps');
    assert.equal(s1Res.segment.wordTimings.some((w) => w.uncertain), false);
    if (s1Res.segment.storageKey) {
      const abs1 = resolveContainedStoragePath(s1Res.segment.storageKey, STORAGE_DIR);
      if (abs1) createdFiles.push(abs1);
    }
  }

  // Test uploaded recording + FFmpeg RMS/VAD alignment + real combined track stitching on segment 2
  if (HAS_FFMPEG && uploadAssetId) {
    const s2Res = await synthesizeVoiceoverSegmentOutsideTx({
      userId,
      sessionId: flashSess.sessionId,
      segmentId: 'seg_vo_2',
      uploadedAssetId: uploadAssetId,
    });
    assert.equal(s2Res.blocked, false);
    if (!s2Res.blocked) {
      assert.equal(s2Res.segment.alignmentSource, 'ffmpeg_vad_estimated');
      assert.equal(s2Res.segment.wordTimings.every((w) => w.uncertain === true), true);
      assert.ok(s2Res.combinedAssetId, 'Multi-segment synthesis must stitch playable combined_asset_id');
      assert.ok(s2Res.measuredTotalDurationSec >= 3.5);
    }

    const stitchedRes = await rebuildAlignmentAndStitchOutsideTx({
      userId,
      sessionId: flashSess.sessionId,
    });
    assert.ok(stitchedRes.combinedAssetId);
    assert.ok(stitchedRes.wordCount >= 16);

    // Apply manual word-timing override & approve exact contentHash
    const manualUpd = await withTransaction(
      { tenantId: userId, userId, roleContext: 'api', purpose: 'p5_manual_align' },
      (tx) =>
        updateVoiceoverSessionTx(tx, {
          userId,
          sessionId: flashSess.sessionId,
          wordTimingOverrides: {
            seg_vo_2: [
              { word: 'Every', startSec: 0.05, endSec: 0.35 },
              { word: 'interferometer', startSec: 0.4, endSec: 0.9 },
            ],
          },
        }),
    );
    assert.equal(manualUpd.segments[1].alignmentSource, 'manual_override');
    assert.equal(manualUpd.history.length >= 2, true);
  }

  // Check buildVadWordAlignment directly without FFmpeg dependency too
  const vadDirect = buildVadWordAlignment(
    'One two three four',
    [
      { startSec: 0.0, endSec: 0.8 },
      { startSec: 1.5, endSec: 2.3 },
    ],
    2.5,
  );
  assert.equal(vadDirect.source, 'ffmpeg_vad_estimated');
  assert.equal(vadDirect.words.length, 4);
  assert.ok(vadDirect.words[3].startSec >= 1.4, 'Trailing words map cleanly across post-silence speech window');

  // Direct Audio QA check on nonexistent path must block honestly
  const missingQa = await runAudioQaCheck(path.join(STORAGE_DIR, 'nonexistent-file.mp3'), 'hello');
  assert.equal(missingQa.status, 'BLOCKED');

  // Orchestrator emits create_voiceover_studio Generative UI artifact when user requests voiceover
  const orch = await runCreateModeOrchestratorOutsideTx({
    userId,
    userEmail: `${userId}@framora.test`,
    conversationId: convId,
    projectId,
    prompt: 'Generate ElevenLabs voiceover and audio alignment for my approved script',
    autoExecuteSafeActions: false,
  });
  const genArts = ((orch.structuredParts as any)?.generativeArtifacts || []) as any[];
  assert.ok(genArts.some((a) => a.type === 'create_voiceover_studio'));

  // Clean temp test files safely inside STORAGE_DIR
  for (const p of createdFiles) {
    try {
      fs.rmSync(p, { force: true });
    } catch {}
  }
  try {
    fs.rmSync(path.join(STORAGE_DIR, 'assets', userId), { recursive: true, force: true });
  } catch {}
});

after(async () => {
  await closeDatabase().catch(() => {});
});
