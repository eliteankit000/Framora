import assert from 'node:assert/strict';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  classifyEditPrompt,
} from '../server/lib/edit-mode/orchestrator.ts';
import {
  applyTimelineOpsTx,
  createEditProposalTx,
  rejectEditProposalTx,
  resolveTargetClipsFromInstruction,
  validateSelectionCompatibility,
} from '../server/lib/edit-mode/selective-edit.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editTimelineProposalsPayloadSchema,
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

const SAMPLE_CLIPS = [
  {
    id: 'sh_1',
    trackId: 'trk_v1_main',
    sceneId: 'scn_1',
    shotOrder: 1,
    assetId: 'ast_raw_1',
    label: 'Shot 1 Intro',
    inSec: 0,
    outSec: 4,
    speedFactor: 1,
    transition: 'cut',
    cameraMotion: 'static',
    audioGainDb: 0,
    timelineStartMs: 0,
    timelineEndMs: 4000,
    brollOverlayAssetId: 'ast_br_1',
  },
  {
    id: 'sh_2',
    trackId: 'trk_v1_main',
    sceneId: 'scn_2',
    shotOrder: 2,
    assetId: 'ast_raw_1',
    label: 'Shot 2 Detail',
    inSec: 4,
    outSec: 9,
    speedFactor: 1,
    transition: 'cut',
    cameraMotion: 'static',
    audioGainDb: 0,
    timelineStartMs: 4000,
    timelineEndMs: 9000,
    brollOverlayAssetId: 'ast_br_1',
  },
  {
    id: 'sh_3',
    trackId: 'trk_v1_main',
    sceneId: 'scn_3',
    shotOrder: 3,
    assetId: 'ast_raw_2',
    label: 'Shot 3 Outro',
    inSec: 0,
    outSec: 3,
    speedFactor: 1,
    transition: 'cut',
    cameraMotion: 'static',
    audioGainDb: 0,
    timelineStartMs: 9000,
    timelineEndMs: 12000,
    brollOverlayAssetId: null,
  },
];

await runCase('server and client allowlists include all E8 timeline/proposal actions and registry has edit_timeline_proposals', () => {
  const e8Actions = [
    'set_timeline_selection',
    'apply_edit_proposal',
    'reject_edit_proposal',
    'undo_timeline_revision',
    'redo_timeline_revision',
    'restore_timeline_revision',
  ] as const;
  for (const act of e8Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `Server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `Client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
  assert.ok(getRegisteredArtifactTypes().includes('edit_timeline_proposals'));
});

await runCase('classifyEditPrompt routes post-render natural-language edits and timeline selection to selective_timeline_edit', () => {
  const opening = classifyEditPrompt('Tighten the opening 5 seconds and add crossfade', false);
  assert.ok(opening.intents.includes('selective_timeline_edit'));

  const ending = classifyEditPrompt('Slow down the ending by 20%', false);
  assert.ok(ending.intents.includes('selective_timeline_edit'));

  const around = classifyEditPrompt('Around 0:06 zoom in subtly', false);
  assert.ok(around.intents.includes('selective_timeline_edit'));

  const selected = classifyEditPrompt('Make this look punchier', true);
  assert.ok(selected.intents.includes('selective_timeline_edit'));
});

await runCase('validateSelectionCompatibility detects locked clips, invalid ranges, and nonexistent clips while deduplicating IDs', () => {
  const okDedup = validateSelectionCompatibility(
    { clipIds: ['sh_1', 'sh_1', 'sh_2'], timeRangeSec: { start: 1, end: 5 } },
    SAMPLE_CLIPS,
  );
  assert.equal(okDedup.length, 0);

  const conflicts = validateSelectionCompatibility(
    {
      clipIds: ['sh_1', 'missing_clip'],
      lockedClipIds: ['sh_1'],
      timeRangeSec: { start: 6, end: 3 },
    },
    SAMPLE_CLIPS,
  );
  assert.equal(conflicts.length, 3);
  assert.ok(conflicts.some((c) => /greater than start/i.test(c)));
  assert.ok(conflicts.some((c) => /locked/i.test(c)));
  assert.ok(conflicts.some((c) => /does not exist/i.test(c)));
});

await runCase('resolveTargetClipsFromInstruction targets explicit multi-select, scene, range, track, AND unselected NL phrases', () => {
  assert.deepEqual(
    resolveTargetClipsFromInstruction({ clipIds: ['sh_1', 'sh_3', 'sh_1'] }, SAMPLE_CLIPS, 'speed up').targetClipIds,
    ['sh_1', 'sh_3'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({ sceneIds: ['scn_2'] }, SAMPLE_CLIPS, 'speed up').targetClipIds,
    ['sh_2'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({ timeRangeSec: { start: 3.5, end: 9.5 } }, SAMPLE_CLIPS, 'speed up').targetClipIds,
    ['sh_1', 'sh_2', 'sh_3'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({ trackIds: ['trk_v2_broll'] }, SAMPLE_CLIPS, 'replace cutaway').targetClipIds,
    ['sh_1', 'sh_2'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({}, SAMPLE_CLIPS, 'Make the first 5 seconds faster').targetClipIds,
    ['sh_1', 'sh_2'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({}, SAMPLE_CLIPS, 'Change the ending').targetClipIds,
    ['sh_3'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({}, SAMPLE_CLIPS, 'Use crossfade around 0:06').targetClipIds,
    ['sh_2'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({}, SAMPLE_CLIPS, 'Shot 2 zoom in').targetClipIds,
    ['sh_2'],
  );
  assert.deepEqual(
    resolveTargetClipsFromInstruction({}, SAMPLE_CLIPS, 'Replace repeated b-roll').targetClipIds,
    ['sh_2'],
  );
});

await runCase('createEditProposalTx, applyTimelineOpsTx, and rejectEditProposalTx handle speed/transition/camera ops and guard applied rejection', async () => {
  const tables: Record<string, any[]> = {
    em_timelines: [
      {
        id: 'emtl_1',
        user_id: 'usr_1',
        project_id: 'prj_1',
        edit_job_id: 'emjob_1',
        manifest_id: 'emman_1',
        current_revision_id: 'emtlr_1',
        fps: 30,
        duration_ms: 12000,
        aspect_ratio: '9:16',
        resolution: '720x1280',
      },
    ],
    em_timeline_revisions: [
      {
        id: 'emtlr_1',
        timeline_id: 'emtl_1',
        user_id: 'usr_1',
        project_id: 'prj_1',
        revision_number: 1,
        tracks_json: JSON.stringify([{ id: 'trk_v1_main', name: 'V1', category: 'video' }]),
        clips_json: JSON.stringify(SAMPLE_CLIPS),
        markers_json: '[]',
        captions_json: '[]',
        operations_json: '[]',
        edit_source: 'initial_render',
        summary: 'Initial render',
        content_hash: 'h1',
        created_at: '2026-12-17T00:00:00.000Z',
      },
    ],
    em_media_assets: [],
    em_media_segments: [],
    em_edit_proposals: [],
    em_edit_storyboards: [
      { id: 'emsb_1', user_id: 'usr_1', project_id: 'prj_1', current_revision_id: 'emsbrev_1', status: 'approved' },
    ],
    em_edit_storyboard_revisions: [],
    em_edit_manifests: [],
    em_manifest_approvals: [],
    em_edit_graphs: [],
    em_agent_runs: [],
  };

  const mockTx: any = {
    async get(sql: string, params: any[] = []) {
      const rows = await this.all(sql, params);
      return rows[0] ?? null;
    },
    async all(sql: string, params: any[] = []) {
      if (sql.includes('MAX(revision_number)') && sql.includes('em_timeline_revisions')) {
        const list = tables.em_timeline_revisions.filter((r) => r.timeline_id === params[0]);
        const mx = list.reduce((m, r) => Math.max(m, r.revision_number), 0);
        return [{ mx }];
      }
      if (sql.includes('MAX(revision_number)') && sql.includes('em_edit_storyboard_revisions')) {
        const list = tables.em_edit_storyboard_revisions.filter((r) => r.storyboard_id === params[0]);
        const mx = list.reduce((m, r) => Math.max(m, r.revision_number), 0);
        return [{ mx }];
      }
      if (sql.includes('MAX(version_number)') && sql.includes('em_edit_manifests')) {
        return [{ mx: 1 }];
      }
      if (sql.includes('FROM em_timelines')) return tables.em_timelines.filter((t) => t.id === params[0]);
      if (sql.includes('FROM em_timeline_revisions')) return tables.em_timeline_revisions.filter((r) => r.id === params[0]);
      if (sql.includes('FROM em_edit_proposals')) return tables.em_edit_proposals.filter((p) => p.id === params[0]);
      if (sql.includes('FROM em_edit_storyboards')) return tables.em_edit_storyboards.filter((s) => s.project_id === params[0]);
      if (sql.includes('FROM em_edit_storyboard_revisions')) return tables.em_edit_storyboard_revisions.filter((s) => s.id === params[0]);
      return [];
    },
    async run(sql: string, params: any[] = []) {
      if (sql.startsWith('INSERT INTO em_edit_proposals')) {
        tables.em_edit_proposals.push({
          id: params[0],
          user_id: params[1],
          project_id: params[2],
          timeline_id: params[3],
          base_revision_id: params[4],
          target_selection_json: params[5],
          instruction: params[6],
          operations_json: params[7],
          inverse_operations_json: params[8],
          estimated_affected_nodes_json: params[9],
          conflict_warnings_json: params[10],
          status: 'proposed',
          created_at: params[11],
        });
      } else if (sql.startsWith('UPDATE em_edit_proposals SET status = ?, rejected_at')) {
        const p = tables.em_edit_proposals.find((x) => x.id === params[2]);
        if (p) p.status = params[0];
      } else if (sql.startsWith('UPDATE em_edit_proposals SET status = ?, resulting_revision_id')) {
        const p = tables.em_edit_proposals.find((x) => x.id === params[3]);
        if (p) {
          p.status = params[0];
          p.resulting_revision_id = params[1];
        }
      } else if (sql.startsWith('INSERT INTO em_timeline_revisions')) {
        tables.em_timeline_revisions.push({
          id: params[0],
          timeline_id: params[1],
          user_id: params[2],
          project_id: params[3],
          revision_number: params[4],
          parent_revision_id: params[5],
          tracks_json: params[7],
          clips_json: params[8],
          captions_json: params[10],
          operations_json: params[11],
          edit_source: params[12],
          summary: params[13],
          created_at: params[15],
        });
      } else if (sql.startsWith('UPDATE em_timelines')) {
        const t = tables.em_timelines.find((x) => x.id === params[3]);
        if (t) t.current_revision_id = params[0];
      } else if (sql.startsWith('INSERT INTO em_edit_storyboard_revisions')) {
        tables.em_edit_storyboard_revisions.push({
          id: params[0],
          storyboard_id: params[1],
          revision_number: params[4],
          hierarchy_json: params[5],
          content_hash: params[7],
        });
      } else if (sql.startsWith('INSERT INTO em_edit_manifests')) {
        tables.em_edit_manifests.push({ id: params[0], manifest_hash: params[9] });
      } else if (sql.startsWith('INSERT INTO em_manifest_approvals')) {
        tables.em_manifest_approvals.push({ id: params[0] });
      } else if (sql.startsWith('INSERT INTO em_edit_graphs')) {
        tables.em_edit_graphs.push({ id: params[0] });
      }
    },
  };

  const propZoom = await createEditProposalTx(mockTx, {
    userId: 'usr_1',
    timelineId: 'emtl_1',
    instruction: 'Shot 2 zoom in',
    selection: { clipIds: ['sh_2'] },
  });
  const opsZoom = JSON.parse(propZoom.operations_json);
  assert.equal(opsZoom[0].type, 'set_camera_motion');
  assert.equal(opsZoom[0].cameraMotion, 'zoom_in');

  const applied = await applyTimelineOpsTx(mockTx, {
    userId: 'usr_1',
    userEmail: 'creator@framora.io',
    timelineId: 'emtl_1',
    proposalId: propZoom.id,
    ops: opsZoom,
    editSource: 'composer_proposal',
    summary: 'Zoom in shot 2',
  });
  assert.equal(applied.revision.revision_number, 2);
  const syncedSb = JSON.parse(tables.em_edit_storyboard_revisions[0].hierarchy_json);
  const shot2Synced = syncedSb.sequences[0].scenes[0].shots.find((s: any) => s.id === 'sh_2');
  assert.equal(shot2Synced.cameraMotion, 'zoom_in');

  // Cannot reject an already-applied proposal
  await assert.rejects(
    () => rejectEditProposalTx(mockTx, { userId: 'usr_1', proposalId: propZoom.id }),
    (err: any) => err?.status === 409,
  );

  // Can create and reject a second proposal cleanly
  const propReject = await createEditProposalTx(mockTx, {
    userId: 'usr_1',
    timelineId: 'emtl_1',
    instruction: 'Use crossfade on shot 1',
    selection: { clipIds: ['sh_1'] },
  });
  const rejected = await rejectEditProposalTx(mockTx, { userId: 'usr_1', proposalId: propReject.id });
  assert.equal(rejected.status, 'rejected');
});

await runCase('buildServerEditGenerativeArtifacts emits validated edit_timeline_proposals with DAG nodes, selection, undo/redo, and revisions', () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'conv_e8',
    userPrompt: 'Make shot 2 crossfade and zoom in',
    activeProject: { id: 'prj_1', name: 'Launch Edit', aspect_ratio: '9:16', target_duration_sec: 12 },
    projectsList: [{ id: 'prj_1', title: 'Launch Edit', aspectRatio: '9:16', targetDurationSec: 12, mediaCount: 2, analyzedMediaCount: 2, currentStage: 'verified_draft' }],
    mediaRows: [],
    activeTimeline: {
      id: 'emtl_1',
      current_revision_id: 'emtlr_2',
      fps: 30,
      duration_ms: 12000,
      aspect_ratio: '9:16',
      resolution: '720x1280',
    },
    timelineRevisions: [
      {
        id: 'emtlr_2',
        revision_number: 2,
        parent_revision_id: 'emtlr_1',
        edit_source: 'composer_proposal',
        summary: 'Applied zoom_in on Shot 2',
        tracks_json: JSON.stringify([{ id: 'trk_v1_main', name: 'V1 Main', category: 'video' }]),
        clips_json: JSON.stringify(SAMPLE_CLIPS),
        captions_json: JSON.stringify([{ shotId: 'sh_1', text: 'Hook caption', startMs: 0, endMs: 2500 }]),
        created_at: '2026-12-17T00:05:00.000Z',
      },
      {
        id: 'emtlr_1',
        revision_number: 1,
        parent_revision_id: null,
        edit_source: 'initial_render',
        summary: 'Initial render',
        tracks_json: '[]',
        clips_json: '[]',
        captions_json: '[]',
        created_at: '2026-12-17T00:00:00.000Z',
      },
    ],
    timelineProposals: [
      {
        id: 'emprop_1',
        status: 'proposed',
        instruction: 'Use crossfade on shot 1',
        target_selection_json: JSON.stringify({ clipIds: ['sh_1'], timeRangeSec: { start: 0, end: 4 } }),
        operations_json: JSON.stringify([{ type: 'set_transition', clipId: 'sh_1', transition: 'crossfade' }]),
        estimated_affected_nodes_json: JSON.stringify(['node_trim_sh_1', 'node_compose_master']),
        conflict_warnings_json: '[]',
      },
    ],
    activeSelection: { clipIds: ['sh_1'], timeRangeSec: { start: 0, end: 4 }, sourceLabel: 'Shot 1 Intro' },
    justCreatedProposal: true,
    workerStatus: { workerEnabled: true, cloudConfigured: true, ffmpegAvailable: true, message: 'Ready' },
    intents: ['selective_timeline_edit'],
    hasAttachments: false,
  });

  const tlArt = artifacts.find((a) => a.type === 'edit_timeline_proposals');
  assert.ok(tlArt, 'Expected edit_timeline_proposals artifact');
  const parsed = editTimelineProposalsPayloadSchema.parse(tlArt!.payload);
  assert.equal(parsed.timeline?.clips.length, 3);
  assert.equal(parsed.timeline?.clips[0]?.captionText, 'Hook caption');
  assert.equal(parsed.canUndo, true);
  assert.equal(parsed.canRedo, false);
  assert.equal(parsed.activeSelection?.clipIds?.[0], 'sh_1');
  assert.equal(parsed.proposals[0]?.affectedNodeIds.length, 2);
  assert.equal(parsed.proposals[0]?.preservedNodeIds.length, 2);
  assert.equal(sanitizeServerGenerativeArtifacts([tlArt]).length, 1);
});

await runCase('dispatchGenerativeAction validates and routes all E8 timeline and proposal actions', async () => {
  const calls: string[] = [];
  assert.equal((await dispatchGenerativeAction('apply_edit_proposal', { projectId: 'p1' }, { onApplyEditProposal: () => {} })).handled, false);
  assert.equal((await dispatchGenerativeAction('reject_edit_proposal', { projectId: 'p1', proposalId: '' }, { onRejectEditProposal: () => {} })).handled, false);
  assert.equal((await dispatchGenerativeAction('restore_timeline_revision', { projectId: 'p1', timelineId: 't1' }, { onRestoreTimelineRevision: () => {} })).handled, false);

  await dispatchGenerativeAction(
    'set_timeline_selection',
    { projectId: 'p1', clipIds: ['sh_1'], trackIds: ['trk_v2_broll'], start: 0, end: 4, sourceLabel: 'Shot 1' },
    {
      onSetTimelineSelection: (d) => {
        calls.push(`sel:${d.clipIds?.join(',')}:${d.timeRangeSec?.start}-${d.timeRangeSec?.end}`);
      },
    },
  );
  await dispatchGenerativeAction(
    'apply_edit_proposal',
    { projectId: 'p1', proposalId: 'emprop_1', executeSelective: true },
    {
      onApplyEditProposal: (d) => {
        calls.push(`apply:${d.proposalId}:${Boolean(d.executeSelective)}`);
      },
    },
  );
  await dispatchGenerativeAction(
    'reject_edit_proposal',
    { projectId: 'p1', proposalId: 'emprop_2' },
    {
      onRejectEditProposal: (d) => {
        calls.push(`reject:${d.proposalId}`);
      },
    },
  );
  await dispatchGenerativeAction(
    'undo_timeline_revision',
    { projectId: 'p1', timelineId: 'emtl_1', executeSelective: false },
    {
      onUndoTimelineRevision: (d) => {
        calls.push(`undo:${d.timelineId}`);
      },
    },
  );
  await dispatchGenerativeAction(
    'redo_timeline_revision',
    { projectId: 'p1', timelineId: 'emtl_1', executeSelective: false },
    {
      onRedoTimelineRevision: (d) => {
        calls.push(`redo:${d.timelineId}`);
      },
    },
  );
  await dispatchGenerativeAction(
    'restore_timeline_revision',
    { projectId: 'p1', timelineId: 'emtl_1', revisionId: 'emtlr_1', executeSelective: true },
    {
      onRestoreTimelineRevision: (d) => {
        calls.push(`restore:${d.revisionId}`);
      },
    },
  );

  assert.deepEqual(calls, [
    'sel:sh_1:0-4',
    'apply:emprop_1:true',
    'reject:emprop_2',
    'undo:emtl_1',
    'redo:emtl_1',
    'restore:emtlr_1',
  ]);
});

console.log(`\nEdit Mode E8 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
