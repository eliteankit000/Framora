import assert from 'node:assert/strict';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  buildAudioBedMixArgs,
  buildCameraMotionFilter,
  buildShotAudioFilter,
  buildShotFilterComplex,
  buildTransitionConcatPlan,
  getEditWorkerStatus,
} from '../server/lib/edit-mode/editing-engine.ts';
import {
  compileAndApproveManifestTx,
  type EditStoryboardHierarchy,
} from '../server/lib/edit-mode/director-storyboard.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editExecutionPayloadSchema,
} from '../src/claude-shell/generative-ui/schema.ts';
import { dispatchGenerativeAction } from '../src/claude-shell/generative-ui/actions.ts';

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

await runCase('server and client allowlists include execute_edit_job identically', () => {
  assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes('execute_edit_job'));
  assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes('execute_edit_job'));
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

await runCase('buildCameraMotionFilter produces deterministic FFmpeg expressions and null for static', () => {
  assert.equal(buildCameraMotionFilter({ cameraMotion: 'static', width: 720, height: 1280, fps: 30, durationSec: 3 }), null);

  const zi = buildCameraMotionFilter({ cameraMotion: 'zoom_in', width: 720, height: 1280, fps: 30, durationSec: 3 });
  assert.ok(zi && zi.includes('zoompan=z=') && zi.includes('s=720x1280') && zi.includes('d=90'));

  const zo = buildCameraMotionFilter({ cameraMotion: 'zoom_out', width: 1280, height: 720, fps: 24, durationSec: 2 });
  assert.ok(zo && zo.includes('zoompan=z=') && zo.includes('s=1280x720') && zo.includes('d=48'));

  const pl = buildCameraMotionFilter({ cameraMotion: 'pan_left', width: 720, height: 1280, fps: 30, durationSec: 2 });
  assert.ok(pl && pl.includes('crop=720:1280'));

  const pr = buildCameraMotionFilter({ cameraMotion: 'pan_right', width: 720, height: 1280, fps: 30, durationSec: 2 });
  assert.ok(pr && pr.includes('crop=720:1280'));
});

await runCase('buildShotAudioFilter preserves A/V sync via atempo and applies gain dB', () => {
  assert.equal(buildShotAudioFilter({ speedFactor: 1.0, audioGainDb: 0, hasAudioSrc: true }), null);
  assert.equal(buildShotAudioFilter({ speedFactor: 1.5, audioGainDb: -3, hasAudioSrc: false }), null);

  const f = buildShotAudioFilter({ speedFactor: 1.5, audioGainDb: -3.5, hasAudioSrc: true });
  assert.equal(f, 'atempo=1.5000,volume=-3.5dB');
});

await runCase('buildShotFilterComplex handles cutaway vs pip B-roll, camera motion, captions, and audio', () => {
  const cutaway = buildShotFilterComplex({
    targetW: 720,
    targetH: 1280,
    fps: 30,
    segDur: 3.0,
    speedFactor: 1.25,
    cameraMotion: 'zoom_in',
    colorGrade: { saturationBoost: 1.15, targetBrightness: 0.55 },
    brollIdx: 2,
    brollMode: 'cutaway',
    brollSpanSec: 2.0,
    capIdx: 3,
    audioGainDb: 2.0,
    hasAudioSrc: true,
  });

  assert.ok(cutaway.filterComplex.includes('setpts=0.8000*PTS'));
  assert.ok(cutaway.filterComplex.includes('zoompan='));
  assert.ok(cutaway.filterComplex.includes("overlay=0:0:enable='between(t,0,2.000)'"));
  assert.ok(cutaway.filterComplex.includes('[v1][3:v]overlay=0:0:shortest=1[vout]'));
  assert.equal(cutaway.videoLabel, '[vout]');
  assert.equal(cutaway.audioLabel, '[asrc]');

  const pip = buildShotFilterComplex({
    targetW: 720,
    targetH: 1280,
    fps: 30,
    segDur: 3.0,
    speedFactor: 1.0,
    cameraMotion: 'static',
    brollIdx: 2,
    brollMode: 'pip',
    brollSpanSec: 2.5,
    capIdx: -1,
    audioGainDb: 0,
    hasAudioSrc: false,
  });
  assert.ok(pip.filterComplex.includes('overlay=W-w-24:24:enable='));
  assert.equal(pip.audioLabel, null);
});

await runCase('buildTransitionConcatPlan uses xfade/acrossfade for crossfade/slide/wipe and concat for cuts', () => {
  const cutPlan = buildTransitionConcatPlan({
    shotFiles: ['a.mp4', 'b.mp4'],
    shotDurations: [2.5, 3.0],
    transitions: ['cut', 'cut'],
    fps: 30,
    composedFile: 'out.mp4',
    concatListPath: 'concat.txt',
  });
  assert.equal(cutPlan.mode, 'concat');
  assert.ok(cutPlan.args.includes('-f') && cutPlan.args.includes('concat'));

  const fadePlan = buildTransitionConcatPlan({
    shotFiles: ['a.mp4', 'b.mp4', 'c.mp4'],
    shotDurations: [2.5, 3.0, 2.0],
    transitions: ['cut', 'crossfade', 'slide'],
    fps: 30,
    composedFile: 'out.mp4',
  });
  assert.equal(fadePlan.mode, 'xfade');
  const fcStr = fadePlan.args[fadePlan.args.indexOf('-filter_complex') + 1];
  assert.ok(fcStr.includes('xfade=transition=fade:duration=0.35:offset=2.15'));
  assert.ok(fcStr.includes('xfade=transition=slideleft:duration=0.35'));
  assert.ok(fcStr.includes('acrossfade=d=0.35'));
});

await runCase('buildAudioBedMixArgs composes ducked music bed, voiceover stem, and loudnorm target', () => {
  assert.equal(
    buildAudioBedMixArgs({
      videoInFile: 'composed.mp4',
      outFile: 'mixed.mp4',
      musicFile: null,
      voiceoverFile: null,
      durationSec: 6,
    }),
    null,
  );

  const args = buildAudioBedMixArgs({
    videoInFile: 'composed.mp4',
    outFile: 'mixed.mp4',
    voiceoverFile: 'vo.mp3',
    musicFile: 'bed.mp3',
    durationSec: 8,
    duckingDb: -16,
    targetLufs: -14,
    maxTruePeakDbtp: -1.5,
  })!;
  assert.ok(args.includes('-stream_loop') && args.includes('bed.mp3'));
  const fc = args[args.indexOf('-filter_complex') + 1];
  assert.ok(fc.includes('sidechaincompress='));
  assert.ok(fc.includes('loudnorm=I=-14:TP=-1.5'));
});

await runCase('compileAndApproveManifestTx persists audio stems, brollMode, audioGainDb in immutable manifest', async () => {
  const insertedManifests: any[] = [];
  const hierarchy: EditStoryboardHierarchy = {
    videoTitle: 'Tech Cut',
    aspectRatio: '9:16',
    resolution: '720x1280',
    fps: 30,
    totalDurationSec: 4,
    sourceMode: 'multi_clip',
    shotsCount: 1,
    sequences: [
      {
        id: 'sq1',
        order: 1,
        title: 'Main',
        scenes: [
          {
            id: 'sc1',
            order: 1,
            title: 'Scene 1',
            durationSec: 4,
            locked: false,
            notes: '',
            shots: [
              {
                id: 'sh1',
                order: 1,
                title: 'Shot 1',
                assetId: 'ast_a',
                originalName: 'a.mp4',
                mediaRole: 'raw_footage',
                inSec: 0,
                outSec: 4,
                durationSec: 4,
                speedFactor: 1,
                transition: 'crossfade',
                cameraMotion: 'zoom_in',
                brollOverlayAssetId: 'ast_gfx',
                brollInSec: 0,
                brollOutSec: 2,
                captionText: 'Hello world',
                audioGainDb: 3,
                locked: false,
              },
            ],
          },
        ],
      },
    ],
  };

  const rev = {
    id: 'rev_1',
    storyboard_id: 'sb_1',
    user_id: 'usr_1',
    project_id: 'prj_1',
    revision_number: 1,
    content_hash: 'valid_hash_123',
    style_recipe_id: null,
    edit_brief_id: null,
    hierarchy_json: JSON.stringify(hierarchy),
  };

  const mockTx: any = {
    async get(sql: string) {
      if (sql.includes('JOIN em_edit_storyboards')) return rev;
      if (sql.includes('FROM em_edit_manifests')) return insertedManifests[0];
      if (sql.includes('FROM em_manifest_approvals')) return { id: 'apr_1' };
      if (sql.includes('FROM em_edit_graphs')) return { id: 'dag_1' };
      return undefined;
    },
    async all(sql: string) {
      if (sql.includes('FROM em_project_media')) {
        return [
          { asset_id: 'ast_a', checksum_sha256: 'chk_a', media_role: 'raw_footage' },
          { asset_id: 'ast_gfx', checksum_sha256: 'chk_g', media_role: 'image_graphic' },
          { asset_id: 'ast_vo', checksum_sha256: 'chk_v', media_role: 'voiceover' },
          { asset_id: 'ast_mus', checksum_sha256: 'chk_m', media_role: 'music' },
        ];
      }
      return [];
    },
    async run(sql: string, params: any[]) {
      if (sql.includes('INSERT INTO em_edit_manifests')) {
        insertedManifests.push({
          id: params[0],
          operations_json: params[11],
          audio_plan_json: params[13],
          manifest_hash: params[15],
        });
      }
      return { changes: 1 };
    },
  };

  await compileAndApproveManifestTx(mockTx, {
    userId: 'usr_1',
    userEmail: 'ed@framora.ai',
    projectId: 'prj_1',
    storyboardRevisionId: 'rev_1',
    storyboardHash: 'valid_hash_123',
  });

  const ops = JSON.parse(insertedManifests[0].operations_json);
  const audioPlan = JSON.parse(insertedManifests[0].audio_plan_json);
  assert.equal(ops[0].audioGainDb, 3);
  assert.equal(ops[0].brollMode, 'pip', 'image_graphic overlay must default to PiP mode');
  assert.equal(audioPlan.voiceoverAssetId, 'ast_vo');
  assert.equal(audioPlan.musicAssetId, 'ast_mus');
});

await runCase('getEditWorkerStatus and buildServerEditGenerativeArtifacts emit schema-valid edit_execution', () => {
  const prev = process.env.EDIT_MODE_WORKER_ENABLED;
  process.env.EDIT_MODE_WORKER_ENABLED = 'false';
  const disabledStatus = getEditWorkerStatus();
  assert.equal(disabledStatus.workerEnabled, false);
  if (prev === undefined) delete process.env.EDIT_MODE_WORKER_ENABLED;
  else process.env.EDIT_MODE_WORKER_ENABLED = prev;

  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_e6',
    userPrompt: 'Execute approved edit manifest and check DAG',
    activeProject: { id: 'prj_1', name: 'Launch Cut', aspect_ratio: '9:16', target_duration_sec: 20 },
    projectsList: [],
    mediaRows: [],
    activeStoryboard: {
      id: 'sb_1',
      current_revision_id: 'rev_1',
      approved_revision_id: 'rev_1',
    },
    latestStoryboardRev: { id: 'rev_1', revision_number: 1, content_hash: 'sbhash_1' },
    latestManifest: {
      id: 'emman_1',
      storyboard_revision_id: 'rev_1',
      manifest_hash: 'manhash_1',
      aspect_ratio: '9:16',
      resolution: '720x1280',
      operations_json: JSON.stringify([{ shotId: 'sh1' }]),
      audio_plan_json: JSON.stringify({ musicAssetId: 'ast_mus', voiceoverAssetId: null }),
    },
    latestApproval: {
      id: 'apr_1',
      approval_status: 'approved',
      manifest_id: 'emman_1',
      manifest_hash: 'manhash_1',
      storyboard_hash: 'sbhash_1',
    },
    latestGraph: {
      id: 'dag_1',
      nodes_json: JSON.stringify([
        { id: 'node_trim_sh1', type: 'extract_trim_shot', shotId: 'sh1', inputFingerprint: 'fp123456', state: 'completed' },
      ]),
    },
    editJobs: [
      {
        id: 'emjob_1',
        job_kind: 'full_edit',
        status: 'verified_draft',
        progress_pct: 100,
        current_stage: 'verified_draft',
        repair_attempts: 0,
        cached_node_ids_json: '[]',
        affected_node_ids_json: '["node_trim_sh1"]',
        output_duration_sec: 4.0,
        downloadUrl: '/api/storage/signed/ast_out',
      },
    ],
    workerStatus: {
      workerEnabled: true,
      cloudConfigured: false,
      ffmpegAvailable: true,
      message: 'Deterministic worker ready',
    },
    intents: ['execute_edit_render'],
    hasAttachments: false,
  });

  const execArt = artifacts.find((a) => a.type === 'edit_execution');
  assert.ok(execArt, 'expected edit_execution artifact');
  const parsed = editExecutionPayloadSchema.parse(execArt!.payload);
  assert.equal(parsed.approvedManifest?.hasMusicStem, true);
  assert.equal(parsed.dagNodes.length, 1);
  assert.equal(parsed.jobs[0].status, 'verified_draft');
  assert.equal(sanitizeServerGenerativeArtifacts([execArt]).length, 1);
});

await runCase('dispatchGenerativeAction validates execute_edit_job parameters', async () => {
  const bad = await dispatchGenerativeAction(
    'execute_edit_job',
    { projectId: 'prj_1', manifestId: '', approvalId: 'apr_1' },
    { onExecuteEditJob: () => {} },
  );
  assert.equal(bad.handled, false);

  let triggered = '';
  const ok = await dispatchGenerativeAction(
    'execute_edit_job',
    { projectId: 'prj_1', manifestId: 'emman_1', approvalId: 'apr_1', jobKind: 'full_edit' },
    {
      onExecuteEditJob: (d) => {
        triggered = `${d.projectId}:${d.manifestId}:${d.approvalId}`;
      },
    },
  );
  assert.equal(ok.handled, true);
  assert.equal(triggered, 'prj_1:emman_1:apr_1');
});

console.log(`\nEdit Mode E6 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
