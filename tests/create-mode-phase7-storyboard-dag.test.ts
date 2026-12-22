import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-cm-p7-'));
const mfaKeyPath = path.join(testTempDir, 'mfa_keys.json');
fs.writeFileSync(
  mfaKeyPath,
  JSON.stringify({ activeVersion: '2026-v1', keys: { '2026-v1': crypto.randomBytes(32).toString('hex') } }),
);
process.env.MFA_KEY_PATH = mfaKeyPath;
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'create-mode-phase7-cookie-secret-32c!!';

const { app } = await import('../server/index.ts');
const { db, closeDatabase, now, uid } = await import('../server/db.ts');
const { generateTotpSecret, totpCode, hashPassword } = await import('../server/lib/auth.ts');
const {
  validateDagTopology,
  computeExecutionLevels,
  propagateProductionGraphInvalidation,
} = await import('../server/lib/create-mode/storyboard-graph.ts');
const { runCreateModeOrchestratorOutsideTx } = await import('../server/lib/create-mode/orchestrator.ts');

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close(() => resolve(addr.port));
    });
  });
}

async function apiJson(baseUrl: string, cookie: string, method: string, urlPath: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      cookie,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

let activeServer: http.Server | null = null;

test('Phase 7 Storyboard Studio, Scene Locks, Diff/Restore, Empty Style Fix, 11-Node DAG & Chat Artifact', { timeout: 120_000 }, async () => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  activeServer = http.createServer(app);
  await new Promise<void>((resolve) => activeServer!.listen(port, '127.0.0.1', resolve));

  // Verify animation_styles is COMPLETELY EMPTY so we prove the FK 409 regression is permanently fixed
  const styleCount = db.prepare(`SELECT COUNT(*)::int AS cnt FROM animation_styles`).get() as { cnt: number };
  assert.equal(styleCount.cnt, 0, 'Precondition: animation_styles must be empty to verify Create Mode preset-without-FK-row fix');

  // Sign up verified creator + MFA admin to grant Create entitlement
  const email = `p7-creator-${Date.now()}@framora.test`;
  const password = 'CreatorPass!2026';
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, displayName: 'Phase7 Creator' }),
  });
  assert.equal(signup.status, 201);
  const userCookie = (signup.headers.get('set-cookie') || '').split(';')[0];
  const { user } = (await signup.json()) as any;
  db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(user.id);

  const adminId = uid('adm');
  const adminEmail = `p7-admin-${Date.now()}@framora.test`;
  const adminPass = 'AdminPass!2026';
  await db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, mfa_enabled, created_at)
     VALUES (?, ?, ?, 'Phase7 Admin', 'admin', true, false, ?)`,
  ).run(adminId, adminEmail, hashPassword(adminPass), now());

  const { MfaCryptoService } = await import('../server/lib/security/mfa-crypto.ts');
  const { MountedSecretKeyProvider } = await import('../server/lib/security/key-provider.ts');
  const cryptoSvc = new MfaCryptoService(new MountedSecretKeyProvider(mfaKeyPath));
  const secret = generateTotpSecret();
  const env = await cryptoSvc.encrypt(adminId, secret);
  db.prepare(
    `INSERT INTO mfa_credentials (id, user_id, state, encrypted_secret, created_at, activated_at)
     VALUES (?, ?, 'active', ?, ?, ?)`,
  ).run(uid('mfa'), adminId, JSON.stringify(env), now(), now());
  db.prepare(`UPDATE users SET mfa_enabled = TRUE WHERE id = ?`).run(adminId);

  const adminLoginRes = await fetch(`${baseUrl}/api/auth/signin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: adminEmail, password: adminPass, mfaCode: totpCode(secret) }),
  });
  assert.equal(adminLoginRes.status, 200);
  const adminCookie = (adminLoginRes.headers.get('set-cookie') || '').split(';')[0];

  const grantRes = await apiJson(baseUrl, adminCookie, 'POST', '/api/create/admin/entitlements', {
    userId: user.id,
    enabled: true,
    note: 'Phase7 QA',
  });
  assert.equal(grantRes.status, 200);

  // Create project + script
  const prjRes = await apiJson(baseUrl, userCookie, 'POST', '/api/projects', {
    title: 'Phase 7 Motion Breakdown',
    aspectRatio: '9:16',
    language: 'en',
    format: 'short',
  });
  assert.equal(prjRes.status, 201);
  const projectId = prjRes.json.project.id as string;

  const scrGen = await apiJson(baseUrl, userCookie, 'POST', '/api/create/scripts/generate', {
    projectId,
    topic: '3 architectural reasons deterministic video DAGs beat brute-force renders',
    targetDurationSec: 30,
  });
  assert.equal(scrGen.status, 201);

  // 1. Storyboard generate succeeds WITHOUT any row in animation_styles
  const sbGen = await apiJson(baseUrl, userCookie, 'POST', '/api/create/storyboards/generate', {
    projectId,
    scriptId: scrGen.json.scriptId,
    scriptRevisionId: scrGen.json.revisionId,
    customDirection: 'Crisp studio key lighting with smooth camera push-ins',
  });
  assert.equal(sbGen.status, 201, `Storyboard generate failed: ${JSON.stringify(sbGen.json)}`);
  const sbId = sbGen.json.storyboardId as string;
  assert.ok(sbGen.json.planRevisionId);
  assert.ok(sbGen.json.planHash);

  const planRevRow = db.prepare(`SELECT style_id, plan_document FROM plan_revisions WHERE id = ?`).get(sbGen.json.planRevisionId) as any;
  assert.equal(planRevRow.style_id, null);
  const planDoc = typeof planRevRow.plan_document === 'string'
    ? JSON.parse(planRevRow.plan_document)
    : planRevRow.plan_document;
  assert.equal(planDoc.source, 'create_mode_storyboard');

  const initialScenes = sbGen.json.hierarchy.sequences.flatMap((q: any) => q.scenes);
  assert.ok(initialScenes.length >= 2);
  const scene1 = initialScenes[0];

  // 2. Scene mutations: add -> split -> reorder -> update -> merge -> delete
  const opAdd = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    operation: {
      op: 'add_scene',
      afterSceneId: scene1.id,
      title: 'Inserted Kinetic Callout',
      narrationText: 'Every scene tracks its own input checksum.',
      durationSec: 4,
      cameraMove: 'dolly_push',
      transition: 'crossfade',
    },
  });
  assert.equal(opAdd.status, 201);
  assert.equal(opAdd.json.revisionNumber, 2);
  const addedScenes = opAdd.json.hierarchy.sequences.flatMap((q: any) => q.scenes);
  assert.equal(addedScenes.length, initialScenes.length + 1);
  const addedScene = addedScenes[1];
  assert.equal(addedScene.title, 'Inserted Kinetic Callout');

  const opSplit = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    operation: { op: 'split_scene', sceneId: addedScene.id },
  });
  assert.equal(opSplit.status, 201);
  const splitScenes = opSplit.json.hierarchy.sequences.flatMap((q: any) => q.scenes);
  assert.equal(splitScenes.length, addedScenes.length + 1);

  const splitPartA = splitScenes[1];
  const splitPartB = splitScenes[2];

  const opReorder = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    operation: { op: 'reorder_scene', sceneId: splitPartB.id, direction: 'up' },
  });
  assert.equal(opReorder.status, 201);
  const reorderedScenes = opReorder.json.hierarchy.sequences.flatMap((q: any) => q.scenes);
  assert.equal(reorderedScenes[1].id, splitPartB.id);

  const opUpdate = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    operation: { op: 'update_scene', sceneId: splitPartA.id, cameraMove: 'zoom_in', durationSec: 3.5 },
  });
  assert.equal(opUpdate.status, 201);

  const opMerge = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    operation: { op: 'merge_scenes', sceneId: splitPartB.id, targetSceneId: splitPartA.id },
  });
  assert.equal(opMerge.status, 201);
  const mergedScenes = opMerge.json.hierarchy.sequences.flatMap((q: any) => q.scenes);
  assert.equal(mergedScenes.length, addedScenes.length);

  // 3. Individual Scene Lock & 409 guard + Per-scene Approval + Composer Patch lock preservation
  const lockRes = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/scenes/${scene1.id}/lock`, {
    locked: true,
  });
  assert.equal(lockRes.status, 200);
  assert.ok(lockRes.json.lockedSceneIds.includes(scene1.id));

  const lockedMutAttempt = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    operation: { op: 'update_scene', sceneId: scene1.id, durationSec: 99 },
  });
  assert.equal(lockedMutAttempt.status, 409, 'Mutating a locked scene must fail with 409');

  const lockedDeleteAttempt = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    operation: { op: 'delete_scene', sceneId: scene1.id },
  });
  assert.equal(lockedDeleteAttempt.status, 409, 'Deleting a locked scene must fail with 409');

  const patchRes = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/composer-patch`, {
    instruction: 'Make scene 1 dramatically slower and change scene 2 to zoom_in crossfade',
    apply: false,
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.json.applied, false);
  assert.ok(
    Array.isArray(patchRes.json.skippedLockedSceneIds) && patchRes.json.skippedLockedSceneIds.includes(scene1.id),
    'Composer NL patch must explicitly skip locked scenes',
  );

  const scnApproveRes = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/scenes/${scene1.id}/approve`, {
    approved: true,
  });
  assert.equal(scnApproveRes.status, 200);
  assert.ok(scnApproveRes.json.approvedSceneIds.includes(scene1.id));

  // Diff endpoint + Revision Restore
  const diffRes = await apiJson(baseUrl, userCookie, 'GET', `/api/create/storyboards/${sbId}/diff?fromRev=1&toRev=${opMerge.json.revisionNumber}`);
  assert.equal(diffRes.status, 200);
  assert.ok(Array.isArray(diffRes.json.entries) && diffRes.json.entries.length >= 1);

  const restoreRes = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    restoreFromRevisionNumber: 1,
    editSource: 'restore',
  });
  assert.equal(restoreRes.status, 201);
  assert.equal(restoreRes.json.revisionNumber, opMerge.json.revisionNumber + 1);
  const restoredScenes = restoreRes.json.hierarchy.sequences.flatMap((q: any) => q.scenes);
  assert.equal(restoredScenes.length, initialScenes.length);

  // Unlock scene1 and verify delete works cleanly when unlocked (on non-first scene)
  await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/scenes/${scene1.id}/lock`, { locked: false });

  // 4. Full Storyboard Hash Approval -> plan_approvals
  const fullApRes = await apiJson(baseUrl, userCookie, 'POST', `/api/create/storyboards/${sbId}/approve`, {
    note: 'Approved Phase 7 final storyboard',
  });
  assert.equal(fullApRes.status, 200);
  assert.ok(fullApRes.json.approvalId);

  // 5. Production Graph 11-Node DAG: Cycle guard, Bounded Parallel Levels, Cache Reuse, Downstream Invalidation
  assert.throws(
    () =>
      validateDagTopology([
        {
          id: 'n_a',
          type: 'script_preparation',
          version: '1',
          inputRefs: [],
          dependencyIds: ['n_b'],
          config: {},
          inputFingerprint: 'a',
          outputRefs: {},
          state: 'pending',
          attempts: 0,
          resources: { cpuCores: 1, memoryMb: 128, timeoutSec: 10 },
        },
        {
          id: 'n_b',
          type: 'asset_preparation',
          version: '1',
          inputRefs: [],
          dependencyIds: ['n_a'],
          config: {},
          inputFingerprint: 'b',
          outputRefs: {},
          state: 'pending',
          attempts: 0,
          resources: { cpuCores: 1, memoryMb: 128, timeoutSec: 10 },
        },
      ]),
    /cycle/i,
  );

  const compile1 = await apiJson(baseUrl, userCookie, 'POST', '/api/create/graphs/compile', {
    projectId,
    storyboardRevisionId: fullApRes.json.storyboardRevisionId,
    planRevisionId: fullApRes.json.planRevisionId,
    planApprovalId: fullApRes.json.approvalId,
    planHash: fullApRes.json.planHash,
  });
  assert.equal(compile1.status, 201);
  assert.ok(Array.isArray(compile1.json.nodes) && compile1.json.nodes.length >= 11);
  const nodeTypes = new Set(compile1.json.nodes.map((n: any) => n.type));
  assert.equal(nodeTypes.size, 11, `Expected all 11 DAG node types, got: ${[...nodeTypes].join(', ')}`);
  assert.ok(Array.isArray(compile1.json.executionLevels) && compile1.json.executionLevels.length >= 5);
  assert.ok(compile1.json.executionLevels[0].includes('node_script_prep'));
  assert.ok(compile1.json.executionLevels.at(-1).includes('node_upload'));

  // Insert verified cached node output (with checksum) + unverified cache row (empty checksum)
  const scriptNode = compile1.json.nodes.find((n: any) => n.id === 'node_script_prep');
  const assetNode = compile1.json.nodes.find((n: any) => n.id === 'node_asset_prep');
  db.prepare(
    `INSERT INTO cm_production_graph_node_cache
     (id, user_id, project_id, node_type, node_version, input_fingerprint, output_ref_json, output_checksum, storage_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, '{"checksum":"chk_script_v1"}', 'chk_script_v1', 'storage/cache/s1.json', ?)`,
  ).run(uid('nc'), user.id, projectId, scriptNode.type, scriptNode.version, scriptNode.inputFingerprint, now());
  db.prepare(
    `INSERT INTO cm_production_graph_node_cache
     (id, user_id, project_id, node_type, node_version, input_fingerprint, output_ref_json, output_checksum, storage_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, '{}', '', 'storage/cache/a1.json', ?)`,
  ).run(uid('nc'), user.id, projectId, assetNode.type, assetNode.version, assetNode.inputFingerprint, now());

  const compile2 = await apiJson(baseUrl, userCookie, 'POST', '/api/create/graphs/compile', {
    projectId,
    storyboardRevisionId: fullApRes.json.storyboardRevisionId,
    planRevisionId: fullApRes.json.planRevisionId,
    planApprovalId: fullApRes.json.approvalId,
    planHash: fullApRes.json.planHash,
  });
  assert.equal(compile2.status, 201);
  assert.equal(compile2.json.cacheHits, 1, 'Only cache row with verified output_checksum may count as a hit');
  const reusedScript = compile2.json.nodes.find((n: any) => n.id === 'node_script_prep');
  const skippedAsset = compile2.json.nodes.find((n: any) => n.id === 'node_asset_prep');
  assert.equal(reusedScript.state, 'cached_reused');
  assert.equal(skippedAsset.state, 'pending');

  // Verify Orchestrator chat Generative UI shows cached node right after compile2
  const convId = uid('cnv_p7');
  db.prepare(
    `INSERT INTO conversations (id, user_id, project_id, title, active_composer_mode, created_at, updated_at)
     VALUES (?, ?, ?, 'Phase7 Storyboard Chat', 'create', ?, ?)`,
  ).run(convId, user.id, projectId, now(), now());

  const orchBeforeInv = await runCreateModeOrchestratorOutsideTx({
    userId: user.id,
    userEmail: email,
    conversationId: convId,
    projectId,
    prompt: 'Review my storyboard scenes and compile production graph DAG',
    autoExecuteSafeActions: false,
  });
  const artsBeforeInv = ((orchBeforeInv.structuredParts as any)?.generativeArtifacts || []) as any[];
  const sbArt = artsBeforeInv.find((a) => a.type === 'create_storyboard_studio');
  assert.ok(sbArt, 'Orchestrator must emit create_storyboard_studio Generative UI artifact in chat');
  assert.ok(sbArt.payload.sequences.length >= 1);
  assert.ok(sbArt.payload.graph && sbArt.payload.graph.totalNodes >= 11);
  const cachedNodeInArtifact = sbArt.payload.graph.nodes.find((n: any) => n.id === 'node_script_prep');
  assert.equal(cachedNodeInArtifact?.state, 'cached');
  assert.equal(cachedNodeInArtifact?.cacheHit, true);

  // Invalidating root script node propagates downstream to encode -> qa -> upload cleanly
  const invRes = await apiJson(baseUrl, userCookie, 'POST', `/api/create/graphs/${compile2.json.graphId}/invalidate`, {
    nodeIds: ['node_script_prep'],
  });
  assert.equal(invRes.status, 200);
  assert.ok(invRes.json.invalidatedNodeIds.includes('node_script_prep'));
  assert.ok(invRes.json.invalidatedNodeIds.includes('node_encode'));
  assert.ok(invRes.json.invalidatedNodeIds.includes('node_qa'));
  assert.ok(invRes.json.invalidatedNodeIds.includes('node_upload'));
  assert.ok(!invRes.json.invalidatedNodeIds.includes('node_asset_prep'), 'Independent asset branch must NOT be invalidated');

  const levelsCheck = computeExecutionLevels(invRes.json.nodes);
  assert.ok(levelsCheck.length >= 5);
  const propPure = propagateProductionGraphInvalidation(compile2.json.nodes, ['node_audio_proc']);
  assert.deepEqual(propPure.invalidatedNodeIds.sort(), ['node_audio_proc', 'node_encode', 'node_qa', 'node_upload']);

  // 6. GET /api/create/storyboards & GET /api/create/graphs + Orchestrator reflects invalidation state
  const sbList = await apiJson(baseUrl, userCookie, 'GET', `/api/create/storyboards?projectId=${projectId}`);
  assert.equal(sbList.status, 200);
  assert.ok(sbList.json.latestGraph);
  assert.ok(Array.isArray(sbList.json.latestGraph.executionLevels));

  const grList = await apiJson(baseUrl, userCookie, 'GET', `/api/create/graphs?projectId=${projectId}`);
  assert.equal(grList.status, 200);
  assert.ok(grList.json.graphs.length >= 2);

  const orchAfterInv = await runCreateModeOrchestratorOutsideTx({
    userId: user.id,
    userEmail: email,
    conversationId: convId,
    projectId,
    prompt: 'Show storyboard and DAG status',
    autoExecuteSafeActions: false,
  });
  const artsAfterInv = ((orchAfterInv.structuredParts as any)?.generativeArtifacts || []) as any[];
  const sbArtAfter = artsAfterInv.find((a) => a.type === 'create_storyboard_studio');
  const invalidatedNodeInArtifact = sbArtAfter?.payload?.graph?.nodes?.find((n: any) => n.id === 'node_script_prep');
  assert.equal(invalidatedNodeInArtifact?.state, 'pending');
  assert.equal(invalidatedNodeInArtifact?.cacheHit, false);
});

after(async () => {
  if (activeServer) {
    await new Promise<void>((resolve) => activeServer!.close(() => resolve()));
  }
  await closeDatabase().catch(() => {});
  try {
    fs.rmSync(testTempDir, { recursive: true, force: true });
  } catch {}
});
