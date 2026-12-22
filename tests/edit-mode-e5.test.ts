import assert from 'node:assert/strict';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  applyPromptStoryboardPatchTx,
  compileAndApproveManifestTx,
  restoreEditStoryboardRevisionTx,
  updateEditStoryboardRevisionTx,
  type EditStoryboardHierarchy,
} from '../server/lib/edit-mode/director-storyboard.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editStoryboardPayloadSchema,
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

await runCase('server and client allowlists include all E5 Storyboard & Approval actions identically', () => {
  const e5Actions = [
    'save_edit_storyboard_revision',
    'toggle_storyboard_node_lock',
    'restore_edit_storyboard_revision',
    'approve_edit_storyboard',
  ] as const;

  for (const act of e5Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

function createStoryboardHarness() {
  const baseHierarchy: EditStoryboardHierarchy = {
    videoTitle: 'Launch Reel',
    aspectRatio: '9:16',
    resolution: '720x1280',
    fps: 30,
    totalDurationSec: 5.0,
    sourceMode: 'multi_clip',
    shotsCount: 2,
    sequences: [
      {
        id: 'eseq_1',
        order: 1,
        title: 'Main Edit',
        scenes: [
          {
            id: 'escn_1',
            order: 1,
            title: 'Opening',
            durationSec: 5.0,
            locked: false,
            notes: 'Source grounded',
            shots: [
              {
                id: 'esht_1',
                order: 1,
                title: 'Shot 1 · a_roll.mp4',
                assetId: 'ast_aroll',
                originalName: 'a_roll.mp4',
                mediaRole: 'raw_footage',
                inSec: 0,
                outSec: 2.5,
                durationSec: 2.5,
                speedFactor: 1,
                transition: 'cut',
                cameraMotion: 'zoom_in',
                brollOverlayAssetId: null,
                captionText: 'Opening hook',
                audioGainDb: 0,
                locked: false,
              },
              {
                id: 'esht_2',
                order: 2,
                title: 'Shot 2 · a_roll.mp4',
                assetId: 'ast_aroll',
                originalName: 'a_roll.mp4',
                mediaRole: 'raw_footage',
                inSec: 2.5,
                outSec: 5.0,
                durationSec: 2.5,
                speedFactor: 1,
                transition: 'cut',
                cameraMotion: 'static',
                brollOverlayAssetId: 'ast_broll',
                captionText: 'Core workflow',
                audioGainDb: 0,
                locked: false,
              },
            ],
          },
        ],
      },
    ],
  };

  const storyboard: any = {
    id: 'emsb_1',
    user_id: 'usr_1',
    project_id: 'prj_1',
    edit_brief_id: 'ebrf_1',
    style_recipe_id: null,
    current_revision_id: 'emsbrev_1',
    approved_revision_id: null,
    status: 'draft',
  };

  const revisions = new Map<string, any>([
    [
      'emsbrev_1',
      {
        id: 'emsbrev_1',
        storyboard_id: 'emsb_1',
        user_id: 'usr_1',
        project_id: 'prj_1',
        revision_number: 1,
        parent_revision_id: null,
        source_mode: 'multi_clip',
        hierarchy_json: JSON.stringify(baseHierarchy),
        cut_decisions_json: JSON.stringify([{ kind: 'keep', shotId: 'esht_1', assetId: 'ast_aroll', inSec: 0, outSec: 2.5 }]),
        broll_matches_json: JSON.stringify([{ shotOrder: 2, shotId: 'esht_2', brollAssetId: 'ast_broll' }]),
        missing_footage_json: '[]',
        locked_node_ids_json: '[]',
        change_summary: 'Initial v1',
        edit_source: 'generated',
        content_hash: 'hash_v1_initial',
      },
    ],
  ]);

  const manifests = new Map<string, any>();
  const approvals: any[] = [];
  const graphs: any[] = [];
  const media = [
    { asset_id: 'ast_aroll', probe_json: JSON.stringify({ duration: 12 }), duration: 12, checksum_sha256: 'chk_a', media_role: 'raw_footage' },
    { asset_id: 'ast_broll', probe_json: JSON.stringify({ duration: 8 }), duration: 8, checksum_sha256: 'chk_b', media_role: 'b_roll' },
  ];

  const tx: any = {
    async get(sql: string, params: any[]) {
      if (sql.includes('FROM em_edit_storyboards WHERE project_id = ? AND user_id = ?')) {
        return params[0] === 'prj_1' && params[1] === 'usr_1' ? storyboard : undefined;
      }
      if (sql.includes('FROM em_edit_storyboards WHERE id = ?')) {
        return params[0] === storyboard.id ? storyboard : undefined;
      }
      if (sql.includes('MAX(revision_number)')) {
        return { mx: Array.from(revisions.values()).reduce((m, r) => Math.max(m, r.revision_number), 0) };
      }
      if (sql.includes('JOIN em_edit_storyboards sb ON sb.id = r.storyboard_id')) {
        const rev = revisions.get(params[0]);
        return rev && rev.project_id === params[1] && rev.user_id === params[2]
          ? { ...rev, style_recipe_id: storyboard.style_recipe_id, edit_brief_id: storyboard.edit_brief_id }
          : undefined;
      }
      if (sql.includes('FROM em_edit_storyboard_revisions WHERE id = ?')) {
        return revisions.get(params[0]);
      }
      if (sql.includes('FROM em_edit_manifests WHERE id = ?')) {
        return manifests.get(params[0]);
      }
      if (sql.includes('FROM em_manifest_approvals WHERE id = ?')) {
        return approvals.find((a) => a.id === params[0]);
      }
      if (sql.includes('FROM em_edit_graphs WHERE id = ?')) {
        return graphs.find((g) => g.id === params[0]);
      }
      return undefined;
    },
    async all(sql: string) {
      if (sql.includes('FROM em_project_media')) return media;
      return [];
    },
    async run(sql: string, params: any[]) {
      if (sql.includes('INSERT INTO em_edit_storyboard_revisions')) {
        const isRestore = sql.includes("'restore'");
        revisions.set(params[0], {
          id: params[0],
          storyboard_id: params[1],
          user_id: params[2],
          project_id: params[3],
          revision_number: params[4],
          parent_revision_id: params[5],
          source_mode: params[6],
          hierarchy_json: params[7],
          cut_decisions_json: params[8],
          broll_matches_json: params[9],
          missing_footage_json: params[10],
          locked_node_ids_json: params[11],
          change_summary: params[12],
          edit_source: isRestore ? 'restore' : params[13],
          content_hash: isRestore ? params[13] : params[14],
          created_at: isRestore ? params[14] : params[15],
        });
      }
      if (sql.includes('UPDATE em_edit_storyboards SET current_revision_id = ?')) {
        storyboard.current_revision_id = params[0];
        storyboard.status = 'draft';
      }
      if (sql.includes('UPDATE em_edit_storyboards SET approved_revision_id = ?')) {
        storyboard.approved_revision_id = params[0];
        storyboard.status = 'approved';
      }
      if (sql.includes('UPDATE em_edit_storyboard_revisions SET approved_at = ?')) {
        const r = revisions.get(params[1]);
        if (r) r.approved_at = params[0];
      }
      if (sql.includes('INSERT INTO em_edit_manifests')) {
        manifests.set(params[0], {
          id: params[0],
          storyboard_revision_id: params[4],
          manifest_hash: params[15],
          operations_json: params[11],
        });
      }
      if (sql.includes('INSERT INTO em_manifest_approvals')) {
        approvals.push({
          id: params[0],
          manifest_id: params[3],
          storyboard_revision_id: params[4],
          manifest_hash: params[5],
          storyboard_hash: params[6],
          approval_status: 'approved',
        });
      }
      if (sql.includes('INSERT INTO em_edit_graphs')) {
        graphs.push({
          id: params[0],
          manifest_id: params[3],
          manifest_hash: params[4],
          graph_hash: params[5],
          nodes_json: params[6],
          execution_order_json: params[7],
          status: 'compiled',
        });
      }
      return { changes: 1 };
    },
  };

  return { tx, storyboard, revisions, manifests, approvals, graphs, baseHierarchy };
}

await runCase('updateEditStoryboardRevisionTx enforces shot & scene locks, bounds, and preserves metadata', async () => {
  const h = createStoryboardHarness();
  // 1. Reject unregistered asset & out-of-bounds outSec
  const badAssetH = JSON.parse(JSON.stringify(h.baseHierarchy));
  badAssetH.sequences[0].scenes[0].shots[0].assetId = 'ast_evil_unregistered';
  await assert.rejects(
    () => updateEditStoryboardRevisionTx(h.tx, { userId: 'usr_1', projectId: 'prj_1', hierarchy: badAssetH }),
    (err: any) => err?.status === 400,
  );

  const oobH = JSON.parse(JSON.stringify(h.baseHierarchy));
  oobH.sequences[0].scenes[0].shots[0].outSec = 45; // exceeds 12s source asset
  await assert.rejects(
    () => updateEditStoryboardRevisionTx(h.tx, { userId: 'usr_1', projectId: 'prj_1', hierarchy: oobH }),
    (err: any) => err?.status === 400,
  );

  // 2. Lock scene escn_1 (pure lock toggle allowed)
  const v2 = await updateEditStoryboardRevisionTx(h.tx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    hierarchy: JSON.parse(JSON.stringify(h.baseHierarchy)),
    lockedNodeIds: ['escn_1'],
    changeSummary: 'Lock Opening Scene',
  });
  assert.equal(v2.revision_number, 2);

  // 3. Attempting to mutate a shot inside locked scene throws 409 LOCKED_STORYBOARD_NODE
  const mutatedLocked = JSON.parse(JSON.stringify(h.baseHierarchy));
  mutatedLocked.sequences[0].scenes[0].shots[0].captionText = 'Tampered!';
  await assert.rejects(
    () => updateEditStoryboardRevisionTx(h.tx, { userId: 'usr_1', projectId: 'prj_1', hierarchy: mutatedLocked }),
    (err: any) => err?.status === 409 && err?.code === 'LOCKED_STORYBOARD_NODE',
  );
});

await runCase('applyPromptStoryboardPatchTx applies chat edits, honors locks, and restore creates forward revision', async () => {
  const h = createStoryboardHarness();

  const lockRes = await applyPromptStoryboardPatchTx(h.tx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    prompt: 'Lock shot 1',
  });
  assert.ok(lockRes && lockRes.revision.revision_number === 2);

  await assert.rejects(
    () =>
      applyPromptStoryboardPatchTx(h.tx, {
        userId: 'usr_1',
        projectId: 'prj_1',
        prompt: 'Set shot 1 transition to crossfade',
      }),
    (err: any) => err?.status === 409 && err?.code === 'LOCKED_STORYBOARD_NODE',
  );

  const patchShot2 = await applyPromptStoryboardPatchTx(h.tx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    prompt: 'Set shot 2 transition to crossfade at 1.5x speed',
  });
  assert.ok(patchShot2 && patchShot2.revision.revision_number === 3);
  const patchedHier = JSON.parse(patchShot2!.revision.hierarchy_json);
  assert.equal(patchedHier.sequences[0].scenes[0].shots[1].transition, 'crossfade');
  assert.equal(patchedHier.sequences[0].scenes[0].shots[1].speedFactor, 1.5);

  const restored = await restoreEditStoryboardRevisionTx(h.tx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    targetRevisionId: 'emsbrev_1',
  });
  assert.equal(restored.revision.revision_number, 4, 'restore creates forward v4 preserving v1..v3');
  assert.equal(h.storyboard.status, 'draft');
});

await runCase('compileAndApproveManifestTx enforces exact storyboardHash and resets status on subsequent edit', async () => {
  const h = createStoryboardHarness();
  const rev1 = h.revisions.get('emsbrev_1');

  // Mismatched hash must be blocked with 409
  await assert.rejects(
    () =>
      compileAndApproveManifestTx(h.tx, {
        userId: 'usr_1',
        userEmail: 'editor@framora.ai',
        projectId: 'prj_1',
        storyboardRevisionId: rev1.id,
        storyboardHash: 'stale_wrong_hash_value',
      }),
    (err: any) => err?.status === 409 && err?.code === 'REVISION_HASH_MISMATCH',
  );

  const approved = await compileAndApproveManifestTx(h.tx, {
    userId: 'usr_1',
    userEmail: 'editor@framora.ai',
    projectId: 'prj_1',
    storyboardRevisionId: rev1.id,
    storyboardHash: rev1.content_hash,
    note: 'Exact approval sign-off',
  });

  assert.equal(h.storyboard.status, 'approved');
  assert.equal(approved.approval.storyboard_hash, rev1.content_hash);
  assert.ok(approved.graph.nodes_json.includes('qa_verification'));

  // Any subsequent material edit must reset status back to draft (needs re-approval)
  const modH = JSON.parse(rev1.hierarchy_json);
  modH.sequences[0].scenes[0].shots[0].transition = 'wipe';
  await updateEditStoryboardRevisionTx(h.tx, {
    userId: 'usr_1',
    projectId: 'prj_1',
    hierarchy: modH,
    changeSummary: 'Adjusted transition after approval',
  });
  assert.equal(h.storyboard.status, 'draft');
  assert.notEqual(h.storyboard.current_revision_id, h.storyboard.approved_revision_id);
});

await runCase('buildServerEditGenerativeArtifacts emits schema-valid edit_storyboard payload and detects needs_reapproval', () => {
  const h = createStoryboardHarness();
  const rev1 = h.revisions.get('emsbrev_1');
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_e5',
    userPrompt: 'Review storyboard and approve manifest',
    activeProject: {
      id: 'prj_1',
      name: 'Launch Reel',
      aspect_ratio: '9:16',
      target_duration_sec: 30,
    },
    projectsList: [],
    mediaRows: [
      {
        id: 'emmd_a',
        asset_id: 'ast_aroll',
        original_name: 'a_roll.mp4',
        media_role: 'raw_footage',
        rights_confirmed: true,
        inspection_status: 'ready',
        duration: 12,
        thumbnail_paths_json: JSON.stringify(['thumbs/t0.jpg']),
      },
    ],
    activeStoryboard: {
      id: 'emsb_1',
      current_revision_id: 'emsbrev_2',
      approved_revision_id: 'emsbrev_1',
      status: 'draft',
    },
    latestStoryboardRev: {
      ...rev1,
      id: 'emsbrev_2',
      revision_number: 2,
      content_hash: 'hash_v2_modified',
    },
    storyboardRevisions: [
      {
        id: 'emsbrev_2',
        revision_number: 2,
        edit_source: 'manual_edit',
        change_summary: 'Changed transition',
        content_hash: 'hash_v2_modified',
        approved_at: null,
      },
      rev1,
    ],
    latestApproval: {
      id: 'emapr_1',
      manifest_id: 'emman_1',
      manifest_hash: 'manhash_1',
      storyboard_revision_id: 'emsbrev_1',
      storyboard_hash: rev1.content_hash,
      approval_status: 'approved',
      approved_by_email: 'editor@framora.ai',
      note: 'Signed',
    },
    intents: ['approve_edit_plan'],
    hasAttachments: false,
  });

  const sbArt = artifacts.find((a) => a.type === 'edit_storyboard');
  assert.ok(sbArt, 'expected edit_storyboard artifact');
  const parsed = editStoryboardPayloadSchema.parse(sbArt!.payload);
  assert.equal(parsed.status, 'needs_reapproval', 'v2 after approved v1 must require re-approval');
  assert.equal(parsed.revisions.length, 2);
  assert.equal(parsed.sequences[0].scenes[0].shots.length, 2);
  assert.equal(sanitizeServerGenerativeArtifacts([sbArt]).length, 1);
});

await runCase('dispatchGenerativeAction handles E5 actions cleanly and validates required hashes', async () => {
  let approvedHash = '';
  const bad = await dispatchGenerativeAction(
    'approve_edit_storyboard',
    { projectId: 'prj_1', storyboardRevisionId: 'rev_1', storyboardHash: 'short' },
    { onApproveEditStoryboard: () => {} },
  );
  assert.equal(bad.handled, false);

  const ok = await dispatchGenerativeAction(
    'approve_edit_storyboard',
    { projectId: 'prj_1', storyboardRevisionId: 'rev_2', storyboardHash: 'sha256_valid_revision_hash' },
    {
      onApproveEditStoryboard: (data) => {
        approvedHash = data.storyboardHash;
      },
    },
  );
  assert.equal(ok.handled, true);
  assert.equal(approvedHash, 'sha256_valid_revision_hash');
});

console.log(`\nEdit Mode E5 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
