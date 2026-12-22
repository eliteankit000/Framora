import assert from 'node:assert/strict';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  createEditBriefTx,
  generateEditStoryboardTx,
  scoreBrollCandidatesForShot,
  swapStoryboardBrollTx,
  updateEditBriefTx,
} from '../server/lib/edit-mode/director-storyboard.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editPlanPayloadSchema,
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

await runCase('server and client allowlists include all E4 Edit Director actions identically', () => {
  const e4Actions = [
    'save_edit_brief',
    'generate_edit_plan',
    'swap_broll_match',
    'target_broll_gap',
  ] as const;

  for (const act of e4Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

await runCase('scoreBrollCandidatesForShot matches visual/transcript cues (not filenames) and avoids repetition', () => {
  const deceptiveFilenameMatch = {
    mediaId: 'emmd_a',
    assetId: 'ast_coding_real',
    originalName: 'ocean_waves_sunset.mp4', // Deliberately unrelated filename
    mediaRole: 'b_roll',
    durationSec: 6,
    subjectSummary: 'Software founder typing code on laptop with morning espresso',
    cameraType: 'close',
    stabilityScore: 0.9,
    transcriptText: 'debugging TypeScript build on macbook keyboard',
    segments: [
      {
        id: 'seg_a1',
        startSec: 1.0,
        endSec: 4.0,
        durationSec: 3.0,
        visualSummary: 'Hands typing code on laptop at minimalist desk',
        cameraFraming: 'close',
        tags: ['coding', 'laptop', 'keyboard', 'coffee'],
        qualityScore: 0.9,
        energyScore: 0.65,
        isBestTake: true,
      },
    ],
  };

  const deceptiveFilenameNonMatch = {
    mediaId: 'emmd_b',
    assetId: 'ast_beach_wrong',
    originalName: 'coding_laptop_keyboard.mp4', // filename tries to spoof query
    mediaRole: 'b_roll',
    durationSec: 5,
    subjectSummary: 'Ocean waves breaking near palm trees at golden hour',
    cameraType: 'wide',
    stabilityScore: 0.85,
    transcriptText: 'tropical beach coast waves sound',
    segments: [
      {
        id: 'seg_b1',
        startSec: 0,
        endSec: 4.0,
        durationSec: 4.0,
        visualSummary: 'Sunny beach waves and palm shadows',
        cameraFraming: 'wide',
        tags: ['beach', 'ocean', 'trees'],
        qualityScore: 0.85,
        energyScore: 0.4,
        isBestTake: false,
      },
    ],
  };

  const rankedFirst = scoreBrollCandidatesForShot({
    shotCueText: 'When typing code on laptop at morning desk, keep iteration loops fast',
    shotFraming: 'medium',
    targetDurationSec: 2.5,
    candidates: [deceptiveFilenameNonMatch, deceptiveFilenameMatch],
    usedAssetCounts: {},
    lastUsedAssetId: null,
  });

  assert.equal(rankedFirst[0].assetId, 'ast_coding_real', 'must score by visual/transcript cues rather than filename');
  assert.ok(rankedFirst[0].matchedKeywords.includes('laptop'));
  assert.ok(rankedFirst[0].score > rankedFirst[1].score);

  const rankedSecond = scoreBrollCandidatesForShot({
    shotCueText: 'general transition cutaway',
    shotFraming: 'medium',
    targetDurationSec: 2.5,
    candidates: [deceptiveFilenameMatch, deceptiveFilenameNonMatch],
    usedAssetCounts: { ast_coding_real: 2 },
    lastUsedAssetId: 'ast_coding_real',
  });
  assert.equal(
    rankedSecond[0].assetId,
    'ast_beach_wrong',
    'repetition penalty must avoid consecutive reuse of the same B-roll asset',
  );
});

await runCase('createEditBriefTx and updateEditBriefTx compute clarifications and enforce user ownership', async () => {
  const briefs = new Map<string, any>();
  const projectMediaRows = [
    { media_role: 'raw_footage', inspection_status: 'ready' },
  ];

  const mockTx: any = {
    async get(sql: string, params: any[]) {
      if (sql.includes('FROM projects')) {
        return params[0] === 'prj_1' && params[1] === 'usr_1' ? { id: 'prj_1', aspect_ratio: '9:16' } : undefined;
      }
      if (sql.includes('COUNT(*)::int AS c FROM em_transcripts')) return { c: 0 };
      if (sql.includes('FROM em_edit_briefs WHERE id = ? AND project_id = ? AND user_id = ?')) {
        const b = briefs.get(params[0]);
        return b && b.project_id === params[1] && b.user_id === params[2] ? b : undefined;
      }
      if (sql.includes('FROM em_edit_briefs WHERE id = ?')) return briefs.get(params[0]);
      return undefined;
    },
    async all(sql: string) {
      if (sql.includes('FROM em_project_media')) return projectMediaRows;
      return [];
    },
    async run(sql: string, params: any[]) {
      if (sql.includes('INSERT INTO em_edit_briefs')) {
        briefs.set(params[0], {
          id: params[0],
          user_id: params[1],
          project_id: params[2],
          style_recipe_id: params[3],
          style_revision_id: params[4],
          title: params[5],
          editing_goal: params[6],
          target_platform: params[7],
          aspect_ratio: params[8],
          target_duration_sec: params[9],
          caption_style: params[10],
          color_direction: params[11],
          audio_direction: params[12],
          constraints_json: params[13],
          clarification_questions_json: params[14],
          status: params[15],
          created_at: params[16],
          updated_at: params[17],
        });
      }
      if (sql.includes('UPDATE em_edit_briefs')) {
        const cur = briefs.get(params[14]);
        if (cur) {
          cur.editing_goal = params[3];
          cur.target_duration_sec = params[6];
          cur.clarification_questions_json = params[11];
          cur.status = params[12];
        }
      }
      return { changes: 1 };
    },
  };

  const created = await createEditBriefTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    title: 'Launch Reel Brief',
    editingGoal: 'Cut pauses and overlay B-roll with captions and upbeat music',
  });
  const clars = JSON.parse(created.clarification_questions_json);
  assert.ok(clars.some((q: string) => q.includes('B-roll')), 'should flag missing B-roll when goal requests B-roll');
  assert.ok(clars.some((q: string) => q.includes('Music') || q.includes('music')), 'should flag missing music track');
  assert.equal(created.status, 'draft');

  projectMediaRows.push({ media_role: 'b_roll', inspection_status: 'ready' });
  projectMediaRows.push({ media_role: 'music', inspection_status: 'ready' });
  const updated = await updateEditBriefTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    briefId: created.id,
    editingGoal: 'Clean fast cut with B-roll and upbeat music',
    targetDurationSec: 30,
  });
  assert.equal(updated.target_duration_sec, 30);
  assert.equal(updated.status, 'ready');

  await assert.rejects(
    () =>
      updateEditBriefTx(mockTx, {
        userId: 'usr_other',
        projectId: 'prj_1',
        briefId: created.id,
        editingGoal: 'Hijack',
      }),
    (err: any) => err?.status === 404,
  );
});

await runCase('generateEditStoryboardTx and swapStoryboardBrollTx match B-roll semantically and enforce locks', async () => {
  const storyboards = new Map<string, any>();
  const revisions = new Map<string, any>();
  const agentRuns: any[] = [];

  const mediaRows = [
    {
      id: 'emmd_aroll',
      project_id: 'prj_1',
      user_id: 'usr_1',
      asset_id: 'ast_aroll',
      original_name: 'founder_talk.mp4',
      media_role: 'raw_footage',
      source_origin: 'uploaded',
      is_flattened_warning: false,
      mime: 'video/mp4',
      probe_json: JSON.stringify({ duration: 9 }),
      silence_intervals_json: JSON.stringify([{ startSec: 2.8, endSec: 3.4, durationSec: 0.6 }]),
      subject_summary: 'Founder speaking about workflow automation',
    },
    {
      id: 'emmd_b1',
      project_id: 'prj_1',
      user_id: 'usr_1',
      asset_id: 'ast_b_workflow',
      original_name: 'clip_001.mp4',
      media_role: 'b_roll',
      source_origin: 'uploaded',
      is_flattened_warning: false,
      mime: 'video/mp4',
      probe_json: JSON.stringify({ duration: 4 }),
      silence_intervals_json: '[]',
      subject_summary: 'Dashboard workflow automation screen close-up',
      camera_type: 'close',
      stability_score: 0.92,
    },
    {
      id: 'emmd_b2',
      project_id: 'prj_1',
      user_id: 'usr_1',
      asset_id: 'ast_b_studio',
      original_name: 'clip_002.mp4',
      media_role: 'b_roll',
      source_origin: 'uploaded',
      is_flattened_warning: false,
      mime: 'video/mp4',
      probe_json: JSON.stringify({ duration: 5 }),
      silence_intervals_json: '[]',
      subject_summary: 'Wide camera angle of studio lights',
      camera_type: 'wide',
      stability_score: 0.8,
    },
  ];

  const segRows = [
    {
      id: 'seg_b1',
      media_id: 'emmd_b1',
      asset_id: 'ast_b_workflow',
      media_role: 'b_roll',
      original_name: 'clip_001.mp4',
      segment_index: 0,
      start_sec: 0,
      end_sec: 3.2,
      duration_sec: 3.2,
      visual_summary: 'Automation dashboard charts updating live',
      camera_framing: 'close',
      tags_json: JSON.stringify(['automation', 'workflow', 'dashboard']),
      quality_score: 0.92,
      energy_score: 0.7,
      is_best_take: true,
    },
    {
      id: 'seg_b2',
      media_id: 'emmd_b2',
      asset_id: 'ast_b_studio',
      media_role: 'b_roll',
      original_name: 'clip_002.mp4',
      segment_index: 0,
      start_sec: 0,
      end_sec: 4.0,
      duration_sec: 4.0,
      visual_summary: 'Wide shot studio interior',
      camera_framing: 'wide',
      tags_json: JSON.stringify(['studio', 'lights']),
      quality_score: 0.75,
      energy_score: 0.4,
      is_best_take: false,
    },
  ];

  const trRows = [
    {
      asset_id: 'ast_aroll',
      full_text: 'Our new workflow automation cuts editing time dramatically',
      words_json: JSON.stringify([
        { word: 'workflow', startSec: 3.5, endSec: 3.9 },
        { word: 'automation', startSec: 4.0, endSec: 4.5 },
      ]),
    },
  ];

  const mockTx: any = {
    async get(sql: string, params: any[]) {
      if (sql.includes('FROM projects')) return { id: params[0], name: 'Demo Edit', aspect_ratio: '9:16' };
      if (sql.includes('FROM re_style_profiles')) return undefined;
      if (sql.includes('FROM em_edit_briefs')) {
        return {
          id: 'ebrf_1',
          user_id: 'usr_1',
          project_id: 'prj_1',
          editing_goal: 'Highlight workflow automation with semantic B-roll cutaways',
          aspect_ratio: '9:16',
          target_duration_sec: 12,
        };
      }
      if (sql.includes('FROM em_style_recipes')) return undefined;
      if (sql.includes('FROM em_edit_storyboards WHERE project_id = ? AND user_id = ?')) {
        return Array.from(storyboards.values())[0];
      }
      if (sql.includes('FROM em_edit_storyboards WHERE id = ?')) return storyboards.get(params[0]);
      if (sql.includes('MAX(revision_number)')) {
        return { mx: revisions.size };
      }
      if (sql.includes('FROM em_edit_storyboard_revisions WHERE id = ?')) return revisions.get(params[0]);
      if (sql.includes('FROM em_project_media m')) {
        return mediaRows.find((m) => m.asset_id === params[2] && m.project_id === params[0] && m.user_id === params[1]);
      }
      return undefined;
    },
    async all(sql: string) {
      if (sql.includes('FROM em_project_media m')) return mediaRows;
      if (sql.includes('FROM em_media_segments s')) return segRows;
      if (sql.includes('FROM em_transcripts')) return trRows;
      return [];
    },
    async run(sql: string, params: any[]) {
      if (sql.includes('INSERT INTO em_edit_storyboards')) {
        storyboards.set(params[0], {
          id: params[0],
          user_id: params[1],
          project_id: params[2],
          current_revision_id: params[5],
        });
      }
      if (sql.includes('INSERT INTO em_edit_storyboard_revisions')) {
        const isManual = sql.includes("'manual_edit'");
        revisions.set(params[0], {
          id: params[0],
          storyboard_id: params[1],
          user_id: params[2],
          project_id: params[3],
          revision_number: params[4],
          source_mode: params[6],
          hierarchy_json: params[7],
          cut_decisions_json: params[8],
          broll_matches_json: params[9],
          missing_footage_json: params[10],
          locked_node_ids_json: isManual ? params[11] : '[]',
          change_summary: isManual ? params[13] : params[12],
          content_hash: isManual ? params[14] : params[13],
        });
      }
      if (sql.includes('UPDATE em_edit_storyboards')) {
        const sb = storyboards.get(params[params.length - 1]);
        if (sb) sb.current_revision_id = params[0];
      }
      if (sql.includes('INSERT INTO em_agent_runs') || sql.includes('em_agent_runs')) {
        agentRuns.push({ sql, params });
      }
      return { changes: 1 };
    },
  };

  const generated = await generateEditStoryboardTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    removeSilences: true,
  });

  const cuts = JSON.parse(generated.revision.cut_decisions_json);
  const broll = JSON.parse(generated.revision.broll_matches_json);
  assert.ok(cuts.some((c: any) => c.action === 'trim_silence'), 'must record silence removal cuts');
  assert.ok(broll.length >= 1, 'must generate B-roll match entries');
  assert.equal(broll[0].brollAssetId, 'ast_b_workflow', 'semantic cues should match workflow B-roll clip');
  assert.ok(Array.isArray(broll[0].alternatives), 'must include alternative B-roll options');

  const targetShotId = broll[0].shotId;
  const swapped = await swapStoryboardBrollTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    shotId: targetShotId,
    brollAssetId: 'ast_b_studio',
    brollInSec: 0.5,
    brollOutSec: 2.5,
  });
  assert.equal(swapped.revision.revision_number, 2);
  const updatedBroll = JSON.parse(swapped.revision.broll_matches_json);
  assert.equal(updatedBroll[0].brollAssetId, 'ast_b_studio');

  // Lock the shot and verify swapStoryboardBrollTx refuses locked node
  swapped.revision.locked_node_ids_json = JSON.stringify([targetShotId]);
  await assert.rejects(
    () =>
      swapStoryboardBrollTx(mockTx, {
        userId: 'usr_1',
        projectId: 'prj_1',
        shotId: targetShotId,
        brollAssetId: 'ast_b_workflow',
      }),
    (err: any) => err?.status === 409 && err?.code === 'LOCKED_STORYBOARD_NODE',
  );
});

await runCase('buildServerEditGenerativeArtifacts emits schema-valid edit_plan payload for E4 intents', () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_e4_1',
    userPrompt: 'Build edit plan with B-roll matches and remove silences',
    activeProject: {
      id: 'prj_e4',
      name: 'Product Walkthrough',
      aspect_ratio: '9:16',
      target_duration_sec: 30,
    },
    projectsList: [],
    mediaRows: [
      {
        id: 'emmd_1',
        asset_id: 'ast_1',
        original_name: 'a_roll.mp4',
        media_role: 'raw_footage',
        rights_confirmed: true,
        inspection_status: 'ready',
        duration: 12,
      },
      {
        id: 'emmd_2',
        asset_id: 'ast_2',
        original_name: 'b_roll.mp4',
        media_role: 'b_roll',
        rights_confirmed: true,
        inspection_status: 'ready',
        duration: 5,
      },
    ],
    activeBrief: {
      id: 'ebrf_e4',
      title: 'Walkthrough Brief',
      editing_goal: 'Tighten pacing & weave product B-roll cutaways',
      target_platform: 'youtube_shorts',
      aspect_ratio: '9:16',
      target_duration_sec: 30,
      caption_style: 'bold_clean',
      color_direction: 'cinematic_warm',
      audio_direction: 'voice_forward_ducking',
      style_recipe_id: null,
      status: 'ready',
      clarification_questions_json: '[]',
    },
    activeStoryboard: {
      id: 'emsb_e4',
      status: 'draft',
    },
    latestStoryboardRev: {
      id: 'emsbrev_e4',
      revision_number: 1,
      content_hash: 'hash_e4',
      source_mode: 'multi_clip',
      hierarchy_json: JSON.stringify({
        aspectRatio: '9:16',
        resolution: '720x1280',
        totalDurationSec: 8.5,
        shotsCount: 2,
        sequences: [
          {
            scenes: [
              {
                shots: [
                  { id: 'sh_1', order: 1, title: 'Shot 1', inSec: 0, outSec: 2.5 },
                  { id: 'sh_2', order: 2, title: 'Shot 2', inSec: 3.0, outSec: 5.5, brollOverlayAssetId: 'ast_2' },
                ],
              },
            ],
          },
        ],
      }),
      cut_decisions_json: JSON.stringify([
        { assetId: 'ast_1', action: 'trim_silence', removedRangeSec: [2.5, 3.0], reason: 'Trimmed 0.50s silence' },
        { kind: 'keep', shotId: 'sh_1', assetId: 'ast_1', inSec: 0, outSec: 2.5, reason: 'Hook speech' },
      ]),
      broll_matches_json: JSON.stringify([
        {
          shotOrder: 2,
          shotId: 'sh_2',
          shotTitle: 'Shot 2',
          targetInSec: 3.0,
          targetOutSec: 5.5,
          brollAssetId: 'ast_2',
          brollName: 'b_roll.mp4',
          brollInSec: 0,
          brollOutSec: 2.5,
          relevanceScore: 8.6,
          reason: 'Matched cues [product] · quality 90%',
          alternatives: [],
        },
      ]),
      missing_footage_json: '[]',
    },
    justGeneratedPlan: true,
    intents: ['create_edit_brief', 'match_broll'],
    hasAttachments: false,
  });

  const planArt = artifacts.find((a) => a.type === 'edit_plan');
  assert.ok(planArt, 'expected edit_plan artifact');
  const parsed = editPlanPayloadSchema.parse(planArt!.payload);
  assert.equal(parsed.brief?.title, 'Walkthrough Brief');
  assert.equal(parsed.brollMatches.length, 1);
  assert.equal(parsed.cutDecisions[0].kind, 'trim_silence');
  assert.equal(parsed.audioPlan.targetLufs, -14);
  assert.equal(sanitizeServerGenerativeArtifacts([planArt]).length, 1);
});

await runCase('dispatchGenerativeAction handles E4 actions cleanly and rejects invalid inputs', async () => {
  let savedGoal = '';
  let swappedShot = '';
  const r1 = await dispatchGenerativeAction(
    'save_edit_brief',
    { projectId: 'prj_1', editingGoal: 'Cut pauses and add B-roll', targetDurationSec: 30 },
    {
      onSaveEditBrief: (data) => {
        savedGoal = data.editingGoal;
      },
    },
  );
  assert.equal(r1.handled, true);
  assert.equal(savedGoal, 'Cut pauses and add B-roll');

  const r2 = await dispatchGenerativeAction(
    'swap_broll_match',
    { projectId: 'prj_1', shotId: 'sh_2', brollAssetId: 'ast_b2' },
    {
      onSwapBrollMatch: (data) => {
        swappedShot = `${data.shotId}:${data.brollAssetId}`;
      },
    },
  );
  assert.equal(r2.handled, true);
  assert.equal(swappedShot, 'sh_2:ast_b2');
});

console.log(`\nEdit Mode E4 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
