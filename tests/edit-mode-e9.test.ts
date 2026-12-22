import assert from 'node:assert/strict';
import {
  EDIT_DAG_RENDERER_VERSION,
  compileEditDependencyGraph,
  computeDagInvalidationDiff,
  validateCachedNodeArtifact,
  validateDagAcyclic,
  type EditDagNode,
} from '../server/lib/edit-mode/edit-dag.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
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

const BASE_OPS = [
  {
    shotId: 'sh_1',
    sceneId: 'scn_1',
    assetId: 'ast_1',
    inSec: 0,
    outSec: 3,
    speedFactor: 1,
    transition: 'cut',
    cameraMotion: 'static',
    audioGainDb: 0,
    brollOverlayAssetId: null,
  },
  {
    shotId: 'sh_2',
    sceneId: 'scn_2',
    assetId: 'ast_1',
    inSec: 3,
    outSec: 7,
    speedFactor: 1,
    transition: 'cut',
    cameraMotion: 'static',
    audioGainDb: 0,
    brollOverlayAssetId: 'ast_b1',
  },
  {
    shotId: 'sh_3',
    sceneId: 'scn_3',
    assetId: 'ast_2',
    inSec: 0,
    outSec: 4,
    speedFactor: 1,
    transition: 'cut',
    cameraMotion: 'static',
    audioGainDb: 0,
    brollOverlayAssetId: null,
  },
];

const BASE_CHECKSUMS = {
  ast_1: 'sha_raw_1',
  ast_2: 'sha_raw_2',
  ast_b1: 'sha_broll_1',
  ast_music_1: 'sha_music_1',
  ast_music_2: 'sha_music_2',
};

await runCase('allowlist includes invalidate_edit_cache across server and client identically', () => {
  assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes('invalidate_edit_cache'));
  assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes('invalidate_edit_cache'));
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

await runCase('validateDagAcyclic catches missing dependencies and cycles while sorting valid DAGs', () => {
  const validDag = compileEditDependencyGraph({
    operations: BASE_OPS,
    captionCues: [{ shotId: 'sh_1', text: 'Opening hook' }],
    audioPlan: { targetLufs: -14, musicAssetId: 'ast_music_1' },
    colorGrade: { saturationBoost: 1.0 },
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });
  const ok = validateDagAcyclic(validDag.nodes);
  assert.equal(ok.valid, true);
  assert.equal(ok.executionOrder.length, validDag.nodes.length);

  const missingDep: EditDagNode[] = [
    {
      id: 'node_compose_master',
      type: 'compose_video',
      version: '1',
      dependencyIds: ['node_does_not_exist'],
      inputFingerprint: 'fp1',
      config: {},
      state: 'pending',
    },
  ];
  const badRef = validateDagAcyclic(missingDep);
  assert.equal(badRef.valid, false);
  assert.equal(badRef.code, 'DAG_INVALID_DEPENDENCY');

  const cyclic: EditDagNode[] = [
    { id: 'a', type: 'compose_video', version: '1', dependencyIds: ['b'], inputFingerprint: 'fpa', config: {}, state: 'pending' },
    { id: 'b', type: 'audio_mix', version: '1', dependencyIds: ['a'], inputFingerprint: 'fpb', config: {}, state: 'pending' },
  ];
  const badCycle = validateDagAcyclic(cyclic);
  assert.equal(badCycle.valid, false);
  assert.equal(badCycle.code, 'DAG_CYCLE_DETECTED');
});

await runCase('changing transition only invalidates compose->downstream and preserves ALL shot trims', () => {
  const baseDag = compileEditDependencyGraph({
    operations: BASE_OPS,
    captionCues: [{ shotId: 'sh_1', text: 'Hook' }],
    audioPlan: { targetLufs: -14, musicAssetId: 'ast_music_1' },
    colorGrade: {},
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });
  const nextOps = BASE_OPS.map((o) => (o.shotId === 'sh_2' ? { ...o, transition: 'crossfade' } : o));
  const nextDag = compileEditDependencyGraph({
    operations: nextOps,
    captionCues: [{ shotId: 'sh_1', text: 'Hook' }],
    audioPlan: { targetLufs: -14, musicAssetId: 'ast_music_1' },
    colorGrade: {},
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });

  const diff = computeDagInvalidationDiff({
    previousNodes: baseDag.nodes,
    nextNodes: nextDag.nodes,
  });
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_1'));
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_2'));
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_3'));
  assert.ok(diff.preservedNodeIds.includes('node_caption_overlay'));
  assert.ok(diff.affectedNodeIds.includes('node_compose_master'));
  assert.ok(diff.affectedNodeIds.includes('node_audio_mix'));
  assert.ok(diff.affectedNodeIds.includes('node_encode_loudnorm'));
  assert.ok(diff.affectedNodeIds.includes('node_qa_verify'));
  assert.ok(!diff.affectedNodeIds.includes('node_trim_sh_2'));
});

await runCase('changing background music reuses BOTH all shot trims AND composed video intermediate', () => {
  const baseDag = compileEditDependencyGraph({
    operations: BASE_OPS,
    captionCues: [],
    audioPlan: { targetLufs: -14, musicAssetId: 'ast_music_1', duckingDb: -16 },
    colorGrade: {},
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });
  const musicSwappedDag = compileEditDependencyGraph({
    operations: BASE_OPS,
    captionCues: [],
    audioPlan: { targetLufs: -14, musicAssetId: 'ast_music_2', duckingDb: -16 },
    colorGrade: {},
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });

  const diff = computeDagInvalidationDiff({
    previousNodes: baseDag.nodes,
    nextNodes: musicSwappedDag.nodes,
  });
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_1'));
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_2'));
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_3'));
  assert.ok(diff.preservedNodeIds.includes('node_compose_master'));
  assert.deepEqual(diff.affectedNodeIds, ['node_audio_mix', 'node_encode_loudnorm', 'node_qa_verify']);
});

await runCase('editing a single shot preserves sibling shots in DAG cache diff', () => {
  const baseDag = compileEditDependencyGraph({
    operations: BASE_OPS,
    captionCues: [],
    audioPlan: { targetLufs: -14 },
    colorGrade: {},
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });
  const speedChangedOps = BASE_OPS.map((o) => (o.shotId === 'sh_2' ? { ...o, speedFactor: 1.5 } : o));
  const nextDag = compileEditDependencyGraph({
    operations: speedChangedOps,
    captionCues: [],
    audioPlan: { targetLufs: -14 },
    colorGrade: {},
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });

  const diff = computeDagInvalidationDiff({
    previousNodes: baseDag.nodes,
    nextNodes: nextDag.nodes,
  });
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_1'));
  assert.ok(diff.preservedNodeIds.includes('node_trim_sh_3'));
  assert.ok(diff.affectedNodeIds.includes('node_trim_sh_2'));
  assert.ok(!diff.affectedNodeIds.includes('node_trim_sh_1'));
  assert.ok(!diff.affectedNodeIds.includes('node_trim_sh_3'));
});

await runCase('validateCachedNodeArtifact enforces checksum, file size, renderer version, duration, and resolution', () => {
  const validRow = {
    output_storage_key: 'edit-nodes/prj_1/abc.mp4',
    output_checksum: 'chk_valid_123',
    node_version: '1',
    output_meta_json: JSON.stringify({
      durationSec: 3.5,
      resolution: '720x1280',
      rendererVersion: EDIT_DAG_RENDERER_VERSION,
    }),
  };

  assert.equal(
    validateCachedNodeArtifact({
      cacheRow: validRow,
      fileExists: true,
      fileSizeBytes: 24576,
      actualFileChecksum: 'chk_valid_123',
      expectedResolution: '720x1280',
      expectedNodeVersion: '1',
    }).valid,
    true,
  );

  const badChecksum = validateCachedNodeArtifact({
    cacheRow: validRow,
    fileExists: true,
    fileSizeBytes: 24576,
    actualFileChecksum: 'chk_corrupted_999',
    expectedResolution: '720x1280',
  });
  assert.equal(badChecksum.valid, false);
  assert.equal(badChecksum.reason, 'output_checksum_mismatch');

  const badRenderer = validateCachedNodeArtifact({
    cacheRow: {
      ...validRow,
      output_meta_json: JSON.stringify({ durationSec: 3.5, rendererVersion: 'old_renderer_v0' }),
    },
    fileExists: true,
    fileSizeBytes: 24576,
    actualFileChecksum: 'chk_valid_123',
  });
  assert.equal(badRenderer.valid, false);
  assert.equal(badRenderer.reason, 'renderer_version_mismatch');

  const badEmpty = validateCachedNodeArtifact({
    cacheRow: validRow,
    fileExists: true,
    fileSizeBytes: 0,
    actualFileChecksum: 'chk_valid_123',
  });
  assert.equal(badEmpty.valid, false);
  assert.equal(badEmpty.reason, 'cached_file_empty_or_missing');
});

await runCase('buildServerEditGenerativeArtifacts exposes warm cacheSummary & invalidate_edit_cache action', () => {
  const dag = compileEditDependencyGraph({
    operations: BASE_OPS.slice(0, 2),
    captionCues: [],
    audioPlan: { targetLufs: -14 },
    colorGrade: {},
    resolution: '720x1280',
    fps: 30,
    aspectRatio: '9:16',
    checksumMap: BASE_CHECKSUMS,
  });
  const warmNode = dag.nodes.find((n) => n.id === 'node_trim_sh_1')!;
  const composeNode = dag.nodes.find((n) => n.id === 'node_compose_master')!;

  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'conv_e9',
    userPrompt: 'Show cache and selective rerender DAG status',
    activeProject: { id: 'prj_1', name: 'E9 Project', aspect_ratio: '9:16', target_duration_sec: 10 },
    projectsList: [{ id: 'prj_1', title: 'E9 Project', aspectRatio: '9:16', targetDurationSec: 10, mediaCount: 2, analyzedMediaCount: 2, currentStage: 'verified_draft' }],
    mediaRows: [],
    activeStoryboard: { id: 'emsb_1', current_revision_id: 'emsbrev_1', approved_revision_id: 'emsbrev_1', status: 'approved' },
    latestStoryboardRev: { id: 'emsbrev_1', revision_number: 1, content_hash: 'sbhash_1' },
    latestManifest: {
      id: 'emman_1',
      storyboard_revision_id: 'emsbrev_1',
      manifest_hash: 'manhash_1',
      aspect_ratio: '9:16',
      resolution: '720x1280',
      operations_json: JSON.stringify(BASE_OPS.slice(0, 2)),
      audio_plan_json: '{}',
    },
    latestApproval: { id: 'emapr_1', manifest_id: 'emman_1', manifest_hash: 'manhash_1', storyboard_hash: 'sbhash_1', approval_status: 'approved' },
    latestGraph: { id: 'emdag_1', graph_hash: dag.graphHash, nodes_json: JSON.stringify(dag.nodes), status: 'compiled' },
    cacheEntries: [
      { id: 'c1', node_type: 'extract_trim_shot', input_fingerprint: warmNode.inputFingerprint },
      { id: 'c2', node_type: 'compose_video', input_fingerprint: composeNode.inputFingerprint },
    ],
    intents: ['execute_edit_render'],
    hasAttachments: false,
  });

  const execArt = artifacts.find((a) => a.type === 'edit_execution');
  assert.ok(execArt, 'Expected edit_execution artifact');
  const parsed = editExecutionPayloadSchema.parse(execArt!.payload);
  assert.ok(parsed.cacheSummary);
  assert.equal(parsed.cacheSummary?.totalCachedEntries, 2);
  assert.equal(parsed.cacheSummary?.shotsCachedCount, 1);
  assert.equal(parsed.cacheSummary?.composeCached, true);
  assert.equal(parsed.cacheSummary?.warmDagNodesCount, 2);
  assert.ok(parsed.actions?.some((a) => a.actionId === 'invalidate_edit_cache'));
  assert.equal(sanitizeServerGenerativeArtifacts([execArt]).length, 1);
});

await runCase('dispatchGenerativeAction validates and invokes invalidate_edit_cache cleanly', async () => {
  const invalid = await dispatchGenerativeAction('invalidate_edit_cache', { projectId: '' }, { onInvalidateEditCache: () => {} });
  assert.equal(invalid.handled, false);

  let called = '';
  const ok = await dispatchGenerativeAction(
    'invalidate_edit_cache',
    { projectId: 'prj_1', shotIds: ['sh_2'], all: false },
    {
      onInvalidateEditCache: (d) => {
        called = `${d.projectId}:${d.shotIds?.join(',')}:${Boolean(d.all)}`;
      },
    },
  );
  assert.equal(ok.handled, true);
  assert.equal(called, 'prj_1:sh_2:false');
});

console.log(`\nEdit Mode E9 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
