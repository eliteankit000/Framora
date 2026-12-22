import assert from 'node:assert/strict';
import {
  auditPacingAndUnusedFootage,
  compareBestTakes,
  detectAudioBeatsFromBuffer,
  resolveDuckingProfileDb,
  snapShotsToBeats,
} from '../server/lib/edit-mode/intelligence-engine.ts';
import { buildShotFilterComplex } from '../server/lib/edit-mode/editing-engine.ts';
import {
  applyTimelineOpsTx,
  createEditProposalTx,
} from '../server/lib/edit-mode/selective-edit.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editIntelligencePayloadSchema,
} from '../src/claude-shell/generative-ui/schema.ts';
import { dispatchGenerativeAction } from '../src/claude-shell/generative-ui/actions.ts';
import { getRegisteredArtifactTypes } from '../src/claude-shell/generative-ui/registry.ts';

let passed = 0;
let failed = 0;

async function runCase(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`FAIL: ${name} -> ${err?.message || err}`);
  }
}

await runCase('server and client allowlists include all E10 intelligence actions and registry includes edit_intelligence', () => {
  const e10Actions = [
    'apply_best_take',
    'apply_beat_sync',
    'apply_smart_reframe',
    'repurpose_shorts_plan',
  ] as const;
  for (const act of e10Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `Server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `Client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
  assert.ok(getRegisteredArtifactTypes().includes('edit_intelligence'));
});

await runCase('compareBestTakes penalizes filler-heavy blurry takes and recommends highest clarity complete take', () => {
  const mediaRows = [
    { id: 'med_1', asset_id: 'ast_1', original_name: 'founder_take1.mp4', media_role: 'raw_footage' },
    { id: 'med_2', asset_id: 'ast_2', original_name: 'founder_take2.mp4', media_role: 'raw_footage' },
  ];
  const segments = [
    {
      id: 'seg_t1',
      media_id: 'med_1',
      asset_id: 'ast_1',
      segment_kind: 'speech',
      start_sec: 0,
      end_sec: 5,
      stability_score: 0.6,
      sharpness_score: 0.6,
      energy_score: 0.65,
      quality_score: 0.6,
      is_best_take: false,
      visual_summary: 'Founder launching product announcement take',
    },
    {
      id: 'seg_t2',
      media_id: 'med_2',
      asset_id: 'ast_2',
      segment_kind: 'speech',
      start_sec: 0,
      end_sec: 5,
      stability_score: 0.94,
      sharpness_score: 0.92,
      energy_score: 0.88,
      quality_score: 0.93,
      is_best_take: true,
      visual_summary: 'Founder launching product announcement take',
    },
  ];
  const transcripts = [
    {
      asset_id: 'ast_1',
      segments_json: JSON.stringify([{ startSec: 0, endSec: 5, text: 'Welcome everyone to the product launch' }]),
      fillers_json: JSON.stringify([
        { startSec: 0.5, endSec: 0.8, word: 'um' },
        { startSec: 2.1, endSec: 2.4, word: 'uh' },
        { startSec: 3.4, endSec: 3.7, word: 'like' },
      ]),
    },
    {
      asset_id: 'ast_2',
      segments_json: JSON.stringify([{ startSec: 0, endSec: 5, text: 'Welcome everyone to the product launch!' }]),
      fillers_json: '[]',
    },
  ];

  const groups = compareBestTakes({ mediaRows, segments, transcripts });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].recommendedSegmentId, 'seg_t2');
  assert.ok(groups[0].takes[0].score > groups[0].takes[1].score);
  assert.equal(groups[0].takes[0].fillerCount, 0);
});

await runCase('auditPacingAndUnusedFootage discovers unused strong clips without auto-insert and flags pacing issues', () => {
  const mediaRows = [
    { id: 'm1', asset_id: 'a1', original_name: 'main.mp4', media_role: 'raw_footage' },
    { id: 'm2', asset_id: 'a2', original_name: 'macro_broll.mp4', media_role: 'b_roll' },
  ];
  const segments = [
    { id: 'sg1', media_id: 'm1', asset_id: 'a1', segment_kind: 'speech', start_sec: 0, end_sec: 9.5, quality_score: 0.65, energy_score: 0.42 },
    { id: 'sg_unused', media_id: 'm1', asset_id: 'a1', segment_kind: 'speech', start_sec: 12, end_sec: 17, quality_score: 0.91, energy_score: 0.89, visual_summary: 'Energetic product reveal' },
    { id: 'sg_broll', media_id: 'm2', asset_id: 'a2', segment_kind: 'motion', start_sec: 0, end_sec: 4, quality_score: 0.85, energy_score: 0.78, visual_summary: 'Studio close-up gimbal shot' },
  ];
  const shots = [
    { id: 'sh_1', assetId: 'a1', inSec: 0, outSec: 9.5, durationSec: 9.5, cameraMotion: 'static', brollOverlayAssetId: null },
    { id: 'sh_2', assetId: 'a1', inSec: 18, outSec: 18.6, durationSec: 0.6, cameraMotion: 'static', brollOverlayAssetId: null },
  ];

  const audit = auditPacingAndUnusedFootage({ mediaRows, segments, shots });
  assert.equal(audit.unusedRecommendations.length, 2);
  assert.ok(audit.unusedRecommendations.some((u) => u.suggestedRole === 'hook_replacement'));
  assert.ok(audit.unusedRecommendations.some((u) => u.suggestedRole === 'b_roll_cutaway'));
  assert.ok(audit.pacingIssues.some((p) => p.kind === 'long_static_shot'));
  assert.ok(audit.pacingIssues.some((p) => p.kind === 'choppy_cuts'));
  assert.ok(audit.pacingIssues.some((p) => p.kind === 'weak_opening'));
});

await runCase('detectAudioBeatsFromBuffer measures ~120 BPM from periodic PCM impulses and reports silent audio honestly', () => {
  const sr = 8000;
  const totalSamples = sr * 8; // 8 seconds
  const buf = new Float32Array(totalSamples);
  // Inject drum transient kicks every 0.50 seconds (exact 120 BPM)
  for (let sec = 0.5; sec < 7.8; sec += 0.5) {
    const startIdx = Math.floor(sec * sr);
    for (let k = 0; k < 240 && startIdx + k < totalSamples; k++) {
      buf[startIdx + k] = 0.85 * Math.sin(k * 0.25) * Math.exp(-k / 70);
    }
  }
  const detected = detectAudioBeatsFromBuffer(buf, sr);
  assert.equal(detected.available, true);
  assert.ok(detected.bpm !== null && detected.bpm >= 114 && detected.bpm <= 126, `Expected ~120 BPM, got ${detected.bpm}`);
  assert.ok(detected.beatsSec.length >= 10);
  assert.ok(detected.confidence >= 0.7);

  // Silent buffer must NOT fabricate fake beats
  const silent = detectAudioBeatsFromBuffer(new Float32Array(sr * 6), sr);
  assert.equal(silent.available, false);
  assert.equal(silent.bpm, null);
  assert.equal(silent.beatsSec.length, 0);
});

await runCase('snapShotsToBeats aligns unlocked cuts onto beats while respecting locked shots and min durations', () => {
  const res = snapShotsToBeats({
    shots: [
      { id: 'sh_1', inSec: 0, outSec: 1.9, durationSec: 1.9, speedFactor: 1, locked: false },
      { id: 'sh_2', inSec: 2, outSec: 4.15, durationSec: 2.15, speedFactor: 1, locked: true },
      { id: 'sh_3', inSec: 5, outSec: 7.5, durationSec: 2.5, speedFactor: 1, locked: false },
    ],
    beatsSec: [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0],
    toleranceSec: 0.35,
  });
  assert.equal(res.snappedCount, 1);
  assert.equal(res.shots[0].durationSec, 2.0);
  assert.equal(res.shots[1].durationSec, 2.15); // locked shot unchanged
});

await runCase('buildShotFilterComplex emits deterministic smart reframe crops, visual presets, and ducking db lookup', () => {
  const center = buildShotFilterComplex({
    targetW: 720,
    targetH: 1280,
    fps: 30,
    segDur: 3,
    speedFactor: 1,
    reframeMode: 'smart_crop_center',
    effectPreset: 'cinematic_warm',
    brollIdx: -1,
    capIdx: -1,
    hasAudioSrc: true,
  });
  assert.ok(center.filterComplex.includes('force_original_aspect_ratio=increase,crop=720:1280'));
  assert.ok(center.filterComplex.includes('colorbalance=rs=0.04'));

  const grain = buildShotFilterComplex({
    targetW: 1280,
    targetH: 720,
    fps: 30,
    segDur: 2,
    speedFactor: 1,
    reframeMode: 'subject_left',
    effectPreset: 'film_grain',
    brollIdx: -1,
    capIdx: -1,
    hasAudioSrc: false,
  });
  assert.ok(grain.filterComplex.includes('*0.25'));
  assert.ok(grain.filterComplex.includes('noise=alls=7'));

  assert.equal(resolveDuckingProfileDb('subtle'), -10);
  assert.equal(resolveDuckingProfileDb('balanced'), -16);
  assert.equal(resolveDuckingProfileDb('aggressive'), -22);
});

await runCase('createEditProposalTx & applyTimelineOpsTx stage and sync set_reframe and set_effect cleanly', async () => {
  const clips = [
    {
      id: 'sh_1',
      sceneId: 'scn_1',
      shotOrder: 1,
      assetId: 'ast_1',
      label: 'Shot 1',
      inSec: 0,
      outSec: 4,
      speedFactor: 1,
      transition: 'cut',
      cameraMotion: 'static',
      audioGainDb: 0,
      reframeMode: 'letterbox',
      effectPreset: 'none',
      timelineStartMs: 0,
      timelineEndMs: 4000,
    },
  ];
  const tables: Record<string, any[]> = {
    em_timelines: [{ id: 'emtl_1', user_id: 'u1', project_id: 'p1', current_revision_id: 'rev1', fps: 30, duration_ms: 4000, aspect_ratio: '9:16', resolution: '720x1280' }],
    em_timeline_revisions: [{ id: 'rev1', timeline_id: 'emtl_1', revision_number: 1, tracks_json: '[]', clips_json: JSON.stringify(clips), captions_json: '[]', edit_source: 'initial_render', summary: 'init' }],
    em_edit_proposals: [],
    em_edit_storyboards: [{ id: 'sb1', user_id: 'u1', project_id: 'p1', current_revision_id: 'sbr1', status: 'approved' }],
    em_edit_storyboard_revisions: [],
    em_edit_manifests: [],
    em_manifest_approvals: [],
    em_edit_graphs: [],
  };
  const mockTx: any = {
    async get(sql: string, p: any[] = []) {
      const r = await this.all(sql, p);
      return r[0] ?? null;
    },
    async all(sql: string, p: any[] = []) {
      if (sql.includes('MAX(revision_number)') && sql.includes('em_timeline_revisions')) {
        return [{ mx: tables.em_timeline_revisions.reduce((m, x) => Math.max(m, x.revision_number), 0) }];
      }
      if (sql.includes('MAX(revision_number)') && sql.includes('em_edit_storyboard_revisions')) {
        return [{ mx: tables.em_edit_storyboard_revisions.reduce((m, x) => Math.max(m, x.revision_number), 0) }];
      }
      if (sql.includes('MAX(version_number)') && sql.includes('em_edit_manifests')) return [{ mx: 1 }];
      if (sql.includes('FROM em_timelines')) return tables.em_timelines.filter((t) => t.id === p[0]);
      if (sql.includes('FROM em_timeline_revisions')) return tables.em_timeline_revisions.filter((r) => r.id === p[0]);
      if (sql.includes('FROM em_edit_proposals')) return tables.em_edit_proposals.filter((x) => x.id === p[0]);
      if (sql.includes('FROM em_edit_storyboards')) return tables.em_edit_storyboards.filter((x) => x.project_id === p[0]);
      if (sql.includes('FROM em_edit_storyboard_revisions')) return tables.em_edit_storyboard_revisions.filter((x) => x.id === p[0]);
      return [];
    },
    async run(sql: string, p: any[] = []) {
      if (sql.startsWith('INSERT INTO em_edit_proposals')) {
        tables.em_edit_proposals.push({
          id: p[0],
          instruction: p[6],
          operations_json: p[7],
          inverse_operations_json: p[8],
          status: 'proposed',
        });
      } else if (sql.startsWith('INSERT INTO em_timeline_revisions')) {
        tables.em_timeline_revisions.push({
          id: p[0],
          revision_number: p[4],
          clips_json: p[8],
          captions_json: p[10],
        });
      } else if (sql.startsWith('UPDATE em_timelines')) {
        tables.em_timelines[0].current_revision_id = p[0];
      } else if (sql.startsWith('INSERT INTO em_edit_storyboard_revisions')) {
        tables.em_edit_storyboard_revisions.push({ id: p[0], hierarchy_json: p[5] });
      } else if (sql.startsWith('INSERT INTO em_edit_manifests')) {
        tables.em_edit_manifests.push({ id: p[0] });
      } else if (sql.startsWith('INSERT INTO em_manifest_approvals')) {
        tables.em_manifest_approvals.push({ id: p[0] });
      }
    },
  };

  const prop = await createEditProposalTx(mockTx, {
    userId: 'u1',
    timelineId: 'emtl_1',
    instruction: 'Reframe to smart crop center',
    selection: { clipIds: ['sh_1'] },
  });
  const ops = JSON.parse(prop.operations_json);
  assert.equal(ops[0].type, 'set_reframe');
  assert.equal(ops[0].reframeMode, 'smart_crop_center');

  await applyTimelineOpsTx(mockTx, {
    userId: 'u1',
    userEmail: 'u1@framora.io',
    timelineId: 'emtl_1',
    proposalId: prop.id,
    ops,
    editSource: 'composer_proposal',
    summary: 'Apply smart crop center',
  });
  const sbHier = JSON.parse(tables.em_edit_storyboard_revisions[0].hierarchy_json);
  assert.equal(sbHier.sequences[0].scenes[0].shots[0].reframeMode, 'smart_crop_center');
});

await runCase('buildServerEditGenerativeArtifacts emits valid edit_intelligence and dispatchGenerativeAction validates E10 actions', async () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'conv_e10',
    userPrompt: 'Show best takes, unused footage, beat sync and reframe intelligence',
    activeProject: { id: 'p1', name: 'E10 Project', aspect_ratio: '9:16', target_duration_sec: 30 },
    projectsList: [{ id: 'p1', title: 'E10 Project', aspectRatio: '9:16', targetDurationSec: 30, mediaCount: 2, analyzedMediaCount: 2, currentStage: 'storyboard' }],
    mediaRows: [{ id: 'm1', asset_id: 'a1', original_name: 'unused.mp4', media_role: 'b_roll' }],
    segments: [{ id: 's1', media_id: 'm1', asset_id: 'a1', segment_kind: 'motion', start_sec: 0, end_sec: 4, quality_score: 0.9, energy_score: 0.8 }],
    transcripts: [],
    latestStoryboardRev: {
      id: 'sbr1',
      revision_number: 1,
      content_hash: 'h1',
      hierarchy_json: JSON.stringify({
        aspectRatio: '9:16',
        resolution: '720x1280',
        fps: 30,
        shotsCount: 1,
        sequences: [{ id: 'sq1', order: 1, title: 'Seq', scenes: [{ id: 'sc1', order: 1, title: 'Scn', durationSec: 9, locked: false, notes: '', shots: [{ id: 'sh1', order: 1, title: 'Shot 1', assetId: 'other', inSec: 0, outSec: 9, durationSec: 9, speedFactor: 1, transition: 'cut', cameraMotion: 'static', reframeMode: 'smart_crop_center', effectPreset: 'cinematic_warm', captionText: '', audioGainDb: 0, locked: false }] }] }],
      }),
    },
    beatAnalysis: { available: true, bpm: 120, confidence: 0.9, beatsSec: [0.5, 1.0, 1.5, 2.0], sourceAssetId: 'music_1', sourceName: 'beat.mp3' },
    shortsCandidates: [{ id: 'shrt_1', rank: 1, title: 'Highlight #1', assetId: 'a1', inSec: 0, outSec: 15, durationSec: 15, aspectRatio: '9:16', score: 0.88, reason: 'Strong hook' }],
    intents: ['repurpose_shorts'],
    hasAttachments: false,
  });

  const intelArt = artifacts.find((a) => a.type === 'edit_intelligence');
  assert.ok(intelArt);
  const parsed = editIntelligencePayloadSchema.parse(intelArt!.payload);
  assert.equal(parsed.activeReframeMode, 'smart_crop_center');
  assert.equal(parsed.activeEffectPreset, 'cinematic_warm');
  assert.equal(parsed.beatAnalysis.bpm, 120);
  assert.equal(parsed.unusedRecommendations.length, 1);
  assert.equal(sanitizeServerGenerativeArtifacts([intelArt]).length, 1);

  const calls: string[] = [];
  await dispatchGenerativeAction(
    'apply_best_take',
    { projectId: 'p1', segmentId: 'seg_2', mode: 'replace_shot' },
    { onApplyBestTake: (d) => { calls.push(`take:${d.segmentId}:${d.mode}`); } },
  );
  await dispatchGenerativeAction(
    'apply_beat_sync',
    { projectId: 'p1', toleranceSec: 0.35 },
    { onApplyBeatSync: (d) => { calls.push(`beat:${d.toleranceSec}`); } },
  );
  await dispatchGenerativeAction(
    'apply_smart_reframe',
    { projectId: 'p1', reframeMode: 'subject_right', effectPreset: 'film_grain' },
    { onApplySmartReframe: (d) => { calls.push(`reframe:${d.reframeMode}:${d.effectPreset}`); } },
  );
  await dispatchGenerativeAction(
    'repurpose_shorts_plan',
    { projectId: 'p1', aspectRatio: '9:16', clipDurationSec: 15, createStoryboardDraft: true },
    { onRepurposeShortsPlan: (d) => { calls.push(`shorts:${d.aspectRatio}:${d.createStoryboardDraft}`); } },
  );
  assert.deepEqual(calls, [
    'take:seg_2:replace_shot',
    'beat:0.35',
    'reframe:subject_right:film_grain',
    'shorts:9:16:true',
  ]);
});

console.log(`\nEdit Mode E10 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
