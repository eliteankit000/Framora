import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-cm-p9-'));
const mfaKeyPath = path.join(testTempDir, 'mfa_keys.json');
fs.writeFileSync(
  mfaKeyPath,
  JSON.stringify({ activeVersion: '2026-v1', keys: { '2026-v1': crypto.randomBytes(32).toString('hex') } }),
);
process.env.MFA_KEY_PATH = mfaKeyPath;
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'create-mode-phase9-cookie-secret-32c!!';

const { db, closeDatabase, now, uid } = await import('../server/db.ts');
const { attachUser, generateTotpSecret, totpCode, hashPassword } = await import('../server/lib/auth.ts');
const { authRouter } = await import('../server/routes/auth.ts');
const { projectsRouter } = await import('../server/routes/projects.ts');
const { storageRouter } = await import('../server/routes/storage.ts');
const { createModeRouter } = await import('../server/routes/create-mode.ts');
const { createRenderRouter } = await import('../server/routes/render.ts');
const { processBullMqRenderJob } = await import('../server/lib/jobs.ts');
const { HAS_FFMPEG } = await import('../server/lib/media.ts');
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

async function apiJson(
  baseUrl: string,
  cookie: string,
  method: string,
  urlPath: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: {
      cookie,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...extraHeaders,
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
  return { status: res.status, json, headers: res.headers };
}

let enabledServer: http.Server | null = null;

test('Phase 9 Multi-Track Timeline Ops, Undo/Redo, Selective DAG Rerender & 9-Platform Exports + Download', { timeout: 240_000 }, async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(attachUser);
  app.use('/api/auth', authRouter);
  app.use('/api', projectsRouter);
  app.use('/api', storageRouter);
  app.use('/api', createRenderRouter({ assertRendersEnabled: () => {} }));
  app.use('/api', createModeRouter);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  enabledServer = http.createServer(app);
  await new Promise<void>((resolve) => enabledServer!.listen(port, '127.0.0.1', resolve));

  // Sign up verified creator userA + cross-tenant userB + admin grant
  const sA = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `p9-userA-${Date.now()}@framora.test`, password: 'CreatorPass!2026', displayName: 'P9 Creator' }),
  });
  assert.equal(sA.status, 201);
  const cookieA = (sA.headers.get('set-cookie') || '').split(';')[0];
  const userA = ((await sA.json()) as any).user;
  db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(userA.id);

  const sB = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `p9-userB-${Date.now()}@framora.test`, password: 'CreatorPass!2026', displayName: 'P9 Other' }),
  });
  assert.equal(sB.status, 201);
  const cookieB = (sB.headers.get('set-cookie') || '').split(';')[0];
  const userB = ((await sB.json()) as any).user;
  db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(userB.id);

  const adminId = uid('adm_p9');
  const adminEmail = `p9-admin-${Date.now()}@framora.test`;
  const adminPass = 'AdminPass!2026';
  await db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, mfa_enabled, created_at)
     VALUES (?, ?, ?, 'P9 Admin', 'admin', true, false, ?)`,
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

  const adminLogin = await fetch(`${baseUrl}/api/auth/signin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: adminEmail, password: adminPass, mfaCode: totpCode(secret) }),
  });
  const adminCookie = (adminLogin.headers.get('set-cookie') || '').split(';')[0];
  assert.equal(
    (await apiJson(baseUrl, adminCookie, 'POST', '/api/create/admin/entitlements', { userId: userA.id, enabled: true, note: 'P9' })).status,
    200,
  );

  // Build project -> script -> 2-scene storyboard -> approve -> render #1
  const prj = await apiJson(baseUrl, cookieA, 'POST', '/api/projects', {
    title: 'Phase 9 Timeline & Export',
    aspectRatio: '9:16',
    language: 'en',
    format: 'short',
  });
  assert.equal(prj.status, 201);
  const projectId = prj.json.project.id;

  const genScr = await apiJson(baseUrl, cookieA, 'POST', '/api/create/scripts/generate', {
    projectId,
    topic: 'Quantum battery cooling breakthroughs in 2026',
    writingDirection: 'educational_explainer',
    targetDurationSec: 15,
  });
  assert.equal(genScr.status, 201);
  await apiJson(baseUrl, cookieA, 'POST', `/api/create/scripts/${genScr.json.scriptId}/approve`, {
    revisionId: genScr.json.revisionId,
    contentHash: genScr.json.contentHash,
  });

  const sb = await apiJson(baseUrl, cookieA, 'POST', '/api/create/storyboards/generate', {
    projectId,
    scriptId: genScr.json.scriptId,
    scriptRevisionId: genScr.json.revisionId,
  });
  assert.equal(sb.status, 201);

  const ap1 = await apiJson(baseUrl, cookieA, 'POST', `/api/create/storyboards/${sb.json.storyboardId}/approve`, { note: 'P9 initial' });
  assert.equal(ap1.status, 200);

  // 1. Initialize multi-track timeline (8+ layers + markers)
  const initTl = await apiJson(baseUrl, cookieA, 'POST', '/api/create/timelines/initialize', {
    projectId,
    storyboardRevisionId: sb.json.revisionId,
  });
  assert.equal(initTl.status, 201);
  const timelineId = initTl.json.timelineId;
  assert.ok(initTl.json.tracks.length >= 8, 'Should initialize full 8-9 structured tracks');
  assert.ok(initTl.json.markers.length >= 2, 'Should seed scene markers');

  const mainVideoClips = initTl.json.clips.filter((c: any) => c.trackId === 'trk_v_main');
  const textClips = initTl.json.clips.filter((c: any) => c.kind === 'text');
  const audioClips = initTl.json.clips.filter((c: any) => c.kind === 'audio');
  assert.ok(mainVideoClips.length >= 2, 'Expect at least 2 storyboard scene clips');
  const clipScene1 = mainVideoClips[0];
  const clipScene2 = mainVideoClips[1];

  // 2. Direct operations: upserted keyframe + trim + split + duplicate + group + move_group
  const opKf = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/revisions`, {
    operations: [
      {
        op: 'upsert_keyframe',
        clipId: clipScene1.id,
        keyframe: { timeMs: Math.round((clipScene1.endMs - clipScene1.startMs) / 2), property: 'scale', value: 1.18, easing: 'ease_in_out' },
      },
      {
        op: 'split_clip',
        clipId: clipScene1.id,
        splitMs: Math.round((clipScene1.startMs + clipScene1.endMs) / 2),
      },
    ],
    summary: 'Add keyframe and split scene 1',
    triggerSelectiveGraphCheck: true,
  });
  assert.equal(opKf.status, 201);
  assert.equal(opKf.json.revisionNumber, 2);
  assert.equal(opKf.json.canUndo, true);
  assert.equal(opKf.json.canRedo, false);
  const splitParts = opKf.json.clips.filter((c: any) => c.trackId === 'trk_v_main' && c.sceneId === clipScene1.sceneId);
  assert.equal(splitParts.length, 2, 'Split must create 2 contiguous parts cleanly');

  const opGroup = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/revisions`, {
    operations: [
      { op: 'group_clips', clipIds: [splitParts[0].id, splitParts[1].id], groupName: 'Scene 1 Pair' },
      { op: 'copy_paste_clips', clipIds: [clipScene2.id], targetTimeMs: opKf.json.durationMs + 500 },
    ],
    summary: 'Group split parts & copy/paste clip',
  });
  assert.equal(opGroup.status, 201);
  assert.equal(opGroup.json.groups.length, 1);

  // Conflict check: lock track -> reject edit with 409 -> unlock
  const lockMain = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/revisions`, {
    operations: [{ op: 'set_track_state', trackId: 'trk_v_main', locked: true }],
  });
  assert.equal(lockMain.status, 201);
  const lockedErr = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/revisions`, {
    operations: [{ op: 'move_clip', clipId: splitParts[0].id, startMs: 100 }],
  });
  assert.equal(lockedErr.status, 409);

  // Mixed selection conflict check (video + audio -> set_volume -> 409)
  const mixedErr = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/revisions`, {
    selectedIdsForValidation: [splitParts[0].id, audioClips[0].id],
    multiOpName: 'set_volume',
  });
  assert.equal(mixedErr.status, 409);

  // 3. True Undo -> Undo -> Redo -> Restore revision cursor stack
  const undo1 = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/undo`, {});
  assert.equal(undo1.status, 200);
  assert.equal(undo1.json.canUndo, true);
  assert.equal(undo1.json.canRedo, true);

  const undo2 = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/undo`, {});
  assert.equal(undo2.status, 200);
  assert.equal(undo2.json.canRedo, true);

  const redo1 = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/redo`, {});
  assert.equal(redo1.status, 200);
  assert.equal(redo1.json.canRedo, true);

  // Restore cleanly back to v1 (clean storyboard-matched layout before Render #1)
  const restoreV1 = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/restore`, { revisionNumber: 1 });
  assert.equal(restoreV1.status, 200);
  assert.equal(restoreV1.json.clips.length, initTl.json.clips.length);

  // 4. Composer Timeline Patch (Preview without mutating -> Selective DAG check -> Apply)
  const v1MainScene1 = restoreV1.json.clips.find((c: any) => c.trackId === 'trk_v_main' && c.sceneId === clipScene1.sceneId);
  const previewPatch = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/composer-patch`, {
    instruction: 'Make this clip warmer and golden',
    selectedClipIds: [v1MainScene1.id],
    apply: false,
  });
  assert.equal(previewPatch.status, 200);
  assert.equal(previewPatch.json.applied, false);
  assert.ok(previewPatch.json.diffEntries.length >= 1);
  assert.ok(previewPatch.json.selectiveRerender.regeneratedNodes.includes(`node_comp_${clipScene1.sceneId}`));
  assert.ok(previewPatch.json.selectiveRerender.reusedNodes.includes(`node_comp_${clipScene2.sceneId}`), 'Scene 2 comp node must be reused cleanly');

  if (HAS_FFMPEG) {
    // 5. Render #1 (baseline) -> Apply Subtitle-only / Scene-1-only edit -> Render #2 selective DAG cache reuse!
    const sub1 = await apiJson(
      baseUrl,
      cookieA,
      'POST',
      `/api/projects/${projectId}/video/render`,
      { planRevisionId: ap1.json.planRevisionId, contentHash: ap1.json.planHash },
      { 'Idempotency-Key': `p9-r1-${Date.now()}` },
    );
    assert.equal(sub1.status, 202);
    const jobId1 = sub1.json.job.id as string;
    const r1 = await processBullMqRenderJob(jobId1, { workerId: 'p9-worker-1' });
    assert.equal(r1.claimed, true);
    assert.equal(r1.finalStatus, 'completed');

    // Now edit Scene 1 warmth + subtitle via Composer Patch & Apply -> Scene 2 stays cached in cm_production_graph_node_cache!
    const applyWarmth = await apiJson(baseUrl, cookieA, 'POST', `/api/create/timelines/${timelineId}/composer-patch`, {
      instruction: 'Make selected clip warmer',
      selectedClipIds: [v1MainScene1.id],
      apply: true,
    });
    assert.equal(applyWarmth.status, 200);
    assert.equal(applyWarmth.json.applied, true);
    assert.ok(applyWarmth.json.selectiveGraph?.graphId);

    const sub2 = await apiJson(
      baseUrl,
      cookieA,
      'POST',
      `/api/projects/${projectId}/video/render`,
      { planRevisionId: ap1.json.planRevisionId, contentHash: ap1.json.planHash },
      { 'Idempotency-Key': `p9-r2-${Date.now()}` },
    );
    assert.equal(sub2.status, 202);
    const jobId2 = sub2.json.job.id as string;
    const r2 = await processBullMqRenderJob(jobId2, { workerId: 'p9-worker-2' });
    assert.equal(r2.claimed, true);
    assert.equal(r2.finalStatus, 'completed');

    const monAfter = await apiJson(baseUrl, cookieA, 'GET', `/api/create/render/monitor?projectId=${encodeURIComponent(projectId)}`);
    assert.equal(monAfter.status, 200);
    assert.ok(monAfter.json.telemetry.cacheHits >= 1, `Expected selective cache hit >= 1 for untouched Scene 2 (got ${monAfter.json.telemetry.cacheHits})`);

    // 6. 9-Platform Versioned Export Specs & Real FFmpeg Non-Stretched Batch Exports + Authenticated Download
    const specsRes = await apiJson(baseUrl, cookieA, 'GET', '/api/create/exports/platforms');
    assert.equal(specsRes.status, 200);
    assert.equal(specsRes.json.platforms.length, 9);

    const batchRes = await apiJson(baseUrl, cookieA, 'POST', '/api/create/exports/batch', {
      projectId,
      platforms: ['youtube', 'youtube_shorts', 'facebook'],
      cropStrategy: 'scale_pad',
      trimStartSec: 0,
      trimEndSec: 4,
      timelineRevisionId: applyWarmth.json.revisionId,
      executeFfmpegNow: true,
    });
    assert.equal(batchRes.status, 201);
    assert.equal(batchRes.json.succeededCount, 3, `Batch export partial/failed: ${JSON.stringify(batchRes.json)}`);

    const listExp = await apiJson(baseUrl, cookieA, 'GET', `/api/create/exports?projectId=${encodeURIComponent(projectId)}`);
    assert.equal(listExp.status, 200);
    assert.equal(listExp.json.exports.length, 3);

    const ytExp = listExp.json.exports.find((e: any) => e.platform === 'youtube');
    assert.ok(ytExp && ytExp.status === 'completed');
    assert.equal(ytExp.resolution, '1920x1080');
    assert.equal(ytExp.aspectRatio, '16:9');
    assert.equal(ytExp.cropStrategy, 'scale_pad');
    assert.equal(ytExp.qaReport.passed, true);
    assert.ok(String(ytExp.downloadUrl).startsWith('/api/storage/download/'));

    // Real HTTP Download verification via signed URL + cookie + SHA-256 checksum match!
    const dlRes = await fetch(`${baseUrl}${ytExp.downloadUrl}`, { headers: { cookie: cookieA } });
    assert.equal(dlRes.status, 200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    assert.ok(dlBuf.length > 1000, 'Downloaded export MP4 must be non-empty');
    assert.equal(crypto.createHash('sha256').update(dlBuf).digest('hex'), ytExp.outputChecksum);

    // Cross-tenant download must fail with 404
    const dlOther = await fetch(`${baseUrl}${ytExp.downloadUrl}`, { headers: { cookie: cookieB } });
    assert.equal(dlOther.status, 404);
  }

  // 7. Orchestrator Generative UI hydration for timeline_edit + social_export
  const orch = await runCreateModeOrchestratorOutsideTx({
    userId: userA.id,
    userEmail: userA.email,
    projectId,
    prompt: 'Edit timeline and export platform variants for YouTube and Instagram Reels',
  });
  const artifacts = (orch.structuredParts as any).generativeArtifacts || [];
  const types = artifacts.map((a: any) => a.type);
  assert.ok(types.includes('create_timeline_editor'), `Expected create_timeline_editor artifact in [${types.join(', ')}]`);
  assert.ok(types.includes('create_export_hub'), `Expected create_export_hub artifact in [${types.join(', ')}]`);

  // Cross-tenant & entitlement isolation: unentitled userB -> 403, then entitled userB -> 404 on userA timeline/exports
  const unentitledUndo = await apiJson(baseUrl, cookieB, 'POST', `/api/create/timelines/${timelineId}/undo`, {});
  assert.equal(unentitledUndo.status, 403);
  assert.equal(
    (await apiJson(baseUrl, adminCookie, 'POST', '/api/create/admin/entitlements', { userId: userB.id, enabled: true, note: 'P9 cross-tenant test' })).status,
    200,
  );
  const crossUndo = await apiJson(baseUrl, cookieB, 'POST', `/api/create/timelines/${timelineId}/undo`, {});
  assert.equal(crossUndo.status, 404);
  const crossExports = await apiJson(baseUrl, cookieB, 'GET', `/api/create/exports?projectId=${encodeURIComponent(projectId)}`);
  assert.equal(crossExports.status, 200);
  assert.equal(crossExports.json.exports.length, 0);
});

after(async () => {
  if (enabledServer) await new Promise<void>((resolve) => enabledServer!.close(() => resolve()));
  await closeDatabase().catch(() => {});
  fs.rmSync(testTempDir, { recursive: true, force: true });
});
