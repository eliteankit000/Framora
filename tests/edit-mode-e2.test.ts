import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  parseBlackDetectFromStderr,
  resolveAuthorizedThumbnailPathTx,
  searchProjectMediaTx,
  updateMediaSegmentTx,
} from '../server/lib/edit-mode/footage-intelligence.ts';
import { classifyEditPrompt } from '../server/lib/edit-mode/orchestrator.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  footageAnalysisPayloadSchema,
  mediaSearchPayloadSchema,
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

await runCase('server and client allowlists match and include all E2 actions', () => {
  const e2Actions = [
    'reclassify_edit_segment',
    'submit_edit_transcript',
    'search_edit_media',
    'target_edit_segment',
  ] as const;
  for (const act of e2Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

await runCase('parseBlackDetectFromStderr extracts black frame intervals cleanly', () => {
  const stderr = [
    'frame=  120 fps= 30 q=-0.0 size=N/A time=00:00:04.00',
    '[blackdetect @ 0x55] black_start:0.500 black_end:1.250 black_duration:0.750',
    '[blackdetect @ 0x55] black_start:4.100 black_end:4.600 black_duration:0.500',
  ].join('\n');
  const parsed = parseBlackDetectFromStderr(stderr);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[0], { startSec: 0.5, endSec: 1.25, durationSec: 0.75 });
  assert.deepEqual(parsed[1], { startSec: 4.1, endSec: 4.6, durationSec: 0.5 });
});

await runCase('buildServerEditGenerativeArtifacts emits valid footage_analysis and media_search with honest blocked transcript state', () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_e2_1',
    userPrompt: 'Inspect footage and find best B-roll outdoor shots',
    activeProject: {
      id: 'prj_e2_1',
      name: 'Documentary Edit',
      aspect_ratio: '16:9',
      target_duration_sec: 60,
    },
    projectsList: [],
    mediaRows: [
      {
        id: 'emmd_1',
        asset_id: 'ast_1',
        original_name: 'interview_a.mp4',
        media_role: 'raw_footage',
        source_origin: 'uploaded',
        is_flattened_warning: false,
        rights_confirmed: true,
        inspection_status: 'ready',
        width: 1920,
        height: 1080,
        duration: 14.5,
        camera_type: 'primary_smooth_motion',
        lighting_quality: 'balanced',
        audio_quality: 'clean_speech',
        sharpness_score: 0.84,
        stability_score: 0.91,
        probe_json: {
          duration: 14.5,
          width: 1920,
          height: 1080,
          fps: 29.97,
          videoCodec: 'h264',
          audioCodec: 'aac',
          blackFrames: [{ startSec: 0.0, endSec: 0.35, durationSec: 0.35 }],
        },
        loudness_json: { integratedLufs: -15.2, truePeakDbtp: -1.4, clippingDetected: false },
        silence_intervals_json: [{ startSec: 3.1, endSec: 4.2, durationSec: 1.1 }],
        frozen_intervals_json: [],
        thumbnail_paths_json: ['data/edit-scratch/frames/prj_e2_1/ast_1/thumb_1.jpg'],
      },
    ],
    segments: [
      {
        id: 'emseg_1',
        media_id: 'emmd_1',
        asset_id: 'ast_1',
        segment_index: 0,
        start_sec: 0,
        end_sec: 6.5,
        duration_sec: 6.5,
        segment_kind: 'scene',
        camera_framing: 'medium',
        visual_summary: 'raw footage shot 1 (medium, smooth_motion, 6.5s) from interview_a.mp4',
        quality_score: 0.88,
        energy_score: 0.75,
        is_best_take: true,
        tags_json: JSON.stringify(['raw_footage', 'medium', 'balanced']),
        thumbnail_path: 'data/edit-scratch/frames/prj_e2_1/ast_1/thumb_1.jpg',
        metadata_json: JSON.stringify({ confidence: 0.89 }),
      },
    ],
    transcripts: [
      {
        id: 'emtr_1',
        media_id: 'emmd_1',
        asset_id: 'ast_1',
        status: 'blocked',
        provider: 'unavailable',
        full_text: '',
        blocked_reason: 'Automatic speech-to-text transcription requires OPENAI_API_KEY, WHISPER_CLI_PATH, or user-supplied .srt/.vtt captions.',
      },
    ],
    searchMatches: [
      {
        mediaId: 'emmd_1',
        assetId: 'ast_1',
        segmentId: 'emseg_1',
        originalName: 'interview_a.mp4',
        mediaRole: 'raw_footage',
        startSec: 0,
        endSec: 6.5,
        matchReason: 'Segment match (best take) · raw footage shot 1',
        score: 1.05,
        matchSource: 'visual_segment',
        isBestTake: true,
        cameraFraming: 'medium',
        qualityScore: 0.88,
        thumbnailUrl: '/api/edit/projects/prj_e2_1/media/emmd_1/thumbnail/0',
      },
    ],
    searchQuery: 'best outdoor shots',
    justAnalyzed: true,
    intents: ['analyze_footage', 'search_media'],
    hasAttachments: false,
  });

  const analysisArt = artifacts.find((a) => a.type === 'footage_analysis');
  const searchArt = artifacts.find((a) => a.type === 'media_search');
  assert.ok(analysisArt, 'expected footage_analysis artifact');
  assert.ok(searchArt, 'expected media_search artifact');

  const parsedAnalysis = footageAnalysisPayloadSchema.parse(analysisArt!.payload);
  assert.equal(parsedAnalysis.inspectedAssetsCount, 1);
  assert.equal(parsedAnalysis.transcriptsBlockedCount, 1);
  assert.equal(parsedAnalysis.assets[0].blackFrameCount, 1);
  assert.equal(parsedAnalysis.assets[0].silenceCount, 1);
  assert.equal(parsedAnalysis.assets[0].segments[0].isBestTake, true);

  const parsedSearch = mediaSearchPayloadSchema.parse(searchArt!.payload);
  assert.equal(parsedSearch.matches.length, 1);
  assert.equal(parsedSearch.matches[0].matchSource, 'visual_segment');

  const sanitized = sanitizeServerGenerativeArtifacts([analysisArt, searchArt]);
  assert.equal(sanitized.length, 2);
});

await runCase('dispatchGenerativeAction validates E2 action parameters and dispatches handlers', async () => {
  const missingSeg = await dispatchGenerativeAction(
    'reclassify_edit_segment',
    { projectId: 'prj_1', segmentId: '' },
    { onReclassifyEditSegment: () => {} },
  );
  assert.equal(missingSeg.handled, false);
  assert.equal(missingSeg.reason, 'invalid_params');

  let updatedSeg: any = null;
  const okSeg = await dispatchGenerativeAction(
    'reclassify_edit_segment',
    { projectId: 'prj_1', segmentId: 'emseg_1', cameraFraming: 'close_up', isBestTake: true },
    {
      onReclassifyEditSegment: (d) => {
        updatedSeg = d;
      },
    },
  );
  assert.equal(okSeg.handled, true);
  assert.equal(updatedSeg.cameraFraming, 'close_up');
  assert.equal(updatedSeg.isBestTake, true);

  let pinned: any = null;
  const okPin = await dispatchGenerativeAction(
    'target_edit_segment',
    { projectId: 'prj_1', mediaId: 'emmd_1', assetId: 'ast_1', segmentId: 'emseg_1', originalName: 'clip.mp4', startSec: 1.5, endSec: 4.2 },
    {
      onTargetEditSegment: (d) => {
        pinned = d;
      },
    },
  );
  assert.equal(okPin.handled, true);
  assert.equal(pinned.startSec, 1.5);
  assert.equal(pinned.endSec, 4.2);
});

await runCase('resolveAuthorizedThumbnailPathTx blocks traversal outside project/asset thumbnail root', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-e2-thumb-'));
  try {
    const thumbDir = path.join(tmpRoot, 'data', 'edit-scratch', 'frames', 'prj_1', 'ast_1');
    fs.mkdirSync(thumbDir, { recursive: true });
    const validFile = path.join(thumbDir, 'thumb_1.jpg');
    fs.writeFileSync(validFile, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const mockTx = (thumbs: string[]): any => ({
      async get() {
        return {
          id: 'emmd_1',
          asset_id: 'ast_1',
          project_id: 'prj_1',
          thumbnail_paths_json: JSON.stringify(thumbs),
        };
      },
    });

    const ok = await resolveAuthorizedThumbnailPathTx(
      mockTx(['data/edit-scratch/frames/prj_1/ast_1/thumb_1.jpg']),
      { userId: 'usr_1', projectId: 'prj_1', mediaIdOrAssetId: 'emmd_1', thumbIndex: 0, rootDir: tmpRoot },
    );
    assert.equal(path.resolve(ok.absPath), path.resolve(validFile));

    await assert.rejects(
      () =>
        resolveAuthorizedThumbnailPathTx(
          mockTx(['data/edit-scratch/frames/prj_1/ast_1/../../../../etc/passwd']),
          { userId: 'usr_1', projectId: 'prj_1', mediaIdOrAssetId: 'emmd_1', thumbIndex: 0, rootDir: tmpRoot },
        ),
      (err: any) => err?.status === 403,
    );

    const emptyTx: any = { async get() { return undefined; } };
    await assert.rejects(
      () =>
        resolveAuthorizedThumbnailPathTx(emptyTx, {
          userId: 'usr_other',
          projectId: 'prj_1',
          mediaIdOrAssetId: 'emmd_1',
          thumbIndex: 0,
          rootDir: tmpRoot,
        }),
      (err: any) => err?.status === 404,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

await runCase('updateMediaSegmentTx clears sibling best-take flags when user marks a new best take', async () => {
  const segs: Record<string, any> = {
    emseg_1: {
      id: 'emseg_1',
      media_id: 'emmd_1',
      project_id: 'prj_1',
      user_id: 'usr_1',
      segment_kind: 'scene',
      camera_framing: 'medium',
      visual_summary: 'Shot 1',
      is_best_take: true,
      tags_json: '[]',
      metadata_json: '{}',
    },
    emseg_2: {
      id: 'emseg_2',
      media_id: 'emmd_1',
      project_id: 'prj_1',
      user_id: 'usr_1',
      segment_kind: 'broll_candidate',
      camera_framing: 'wide',
      visual_summary: 'Shot 2',
      is_best_take: false,
      tags_json: '[]',
      metadata_json: '{}',
    },
  };

  const mockTx: any = {
    async get(sql: string, params: any[]) {
      if (sql.includes('AND project_id = ? AND user_id = ?')) {
        const s = segs[params[0]];
        return s && s.project_id === params[1] && s.user_id === params[2] ? s : undefined;
      }
      return segs[params[0]];
    },
    async run(sql: string, params: any[]) {
      if (sql.includes('SET is_best_take = FALSE')) {
        for (const s of Object.values(segs)) {
          if (s.media_id === params[0] && s.user_id === params[1] && s.id !== params[2]) {
            s.is_best_take = false;
          }
        }
      } else if (sql.includes('UPDATE em_media_segments')) {
        const s = segs[params[6]];
        s.segment_kind = params[0];
        s.camera_framing = params[1];
        s.visual_summary = params[2];
        s.is_best_take = params[3];
        s.tags_json = params[4];
        s.metadata_json = params[5];
      }
      return { changes: 1 };
    },
  };

  const updated = await updateMediaSegmentTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    segmentId: 'emseg_2',
    cameraFraming: 'close_up',
    isBestTake: true,
  });

  assert.equal(updated.is_best_take, true);
  assert.equal(updated.camera_framing, 'close_up');
  assert.equal(segs.emseg_1.is_best_take, false, 'sibling best-take must be cleared');
  const meta = JSON.parse(updated.metadata_json);
  assert.equal(meta.userCorrected, true);
  assert.equal(meta.confidence, 1);
});

await runCase('searchProjectMediaTx matches by filters + transcript + visual tags (non-filename)', async () => {
  const mockTx: any = {
    async all(sql: string) {
      if (sql.includes('FROM em_media_segments')) {
        return [
          {
            id: 'emseg_broll',
            media_id: 'emmd_b',
            asset_id: 'ast_b',
            original_name: 'DSC_0091.MP4',
            media_role: 'b_roll',
            start_sec: 1.0,
            end_sec: 5.5,
            segment_kind: 'broll_candidate',
            camera_framing: 'close_up',
            visual_summary: 'product espresso pour in golden hour lighting',
            lighting_quality: 'balanced',
            audio_quality: 'no_audio',
            tags_json: '["b_roll","espresso","product"]',
            thumbnail_paths_json: '["data/edit-scratch/frames/prj_1/ast_b/thumb_1.jpg"]',
            thumbnail_path: 'data/edit-scratch/frames/prj_1/ast_b/thumb_1.jpg',
            quality_score: 0.92,
            is_best_take: true,
          },
        ];
      }
      return [
        {
          id: 'emtr_1',
          media_id: 'emmd_a',
          asset_id: 'ast_a',
          original_name: 'IMG_0012.MOV',
          media_role: 'raw_footage',
          thumbnail_paths_json: '[]',
          segments_json: JSON.stringify([{ startSec: 2.0, endSec: 6.0, text: 'Here is our morning espresso calibration routine' }]),
        },
      ];
    },
  };

  const results = await searchProjectMediaTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    query: 'espresso',
  });
  assert.equal(results.length, 2);
  assert.ok(results.some((r) => r.matchSource === 'visual_segment' && r.originalName === 'DSC_0091.MP4'));
  assert.ok(results.some((r) => r.matchSource === 'transcript' && r.originalName === 'IMG_0012.MOV'));

  const filtered = await searchProjectMediaTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    query: '',
    roleFilter: 'b_roll',
    bestOnly: true,
  });
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].isBestTake, true);

  const intentParsed = classifyEditPrompt('Find best B-roll clips of espresso pour');
  assert.ok(intentParsed.intents.includes('search_media'));
});

console.log(`\nEdit Mode E2 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
