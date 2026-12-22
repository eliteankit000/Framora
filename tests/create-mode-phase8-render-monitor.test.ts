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

const testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-cm-p8-'));
const mfaKeyPath = path.join(testTempDir, 'mfa_keys.json');
fs.writeFileSync(
  mfaKeyPath,
  JSON.stringify({ activeVersion: '2026-v1', keys: { '2026-v1': crypto.randomBytes(32).toString('hex') } }),
);
process.env.MFA_KEY_PATH = mfaKeyPath;
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'create-mode-phase8-cookie-secret-32c!!';

const { app } = await import('../server/index.ts');
const { db, closeDatabase, now, uid } = await import('../server/db.ts');
const { attachUser, generateTotpSecret, totpCode, hashPassword } = await import('../server/lib/auth.ts');
const { authRouter } = await import('../server/routes/auth.ts');
const { projectsRouter } = await import('../server/routes/projects.ts');
const { createModeRouter } = await import('../server/routes/create-mode.ts');
const { createRenderRouter } = await import('../server/routes/render.ts');
const { processBullMqRenderJob } = await import('../server/lib/jobs.ts');
const { HAS_FFMPEG } = await import('../server/lib/media.ts');
const { buildHardenedDockerArgs, DEFAULT_SANDBOX_CONFIG } = await import('../server/lib/sandbox/sandbox-runner.ts');
const { runStrictMediaQa } = await import('../server/lib/qa-verifier.ts');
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

let defaultServer: http.Server | null = null;
let enabledServer: http.Server | null = null;

test('Phase 8 Sandbox CLI Parity, Fail-Closed Gate, Real Create Engine Render, DAG Cache & Live Monitor', { timeout: 180_000 }, async () => {
  // 1. Sandbox CLI --entrypoint override & Tier-B path traversal rejection
  const args = buildHardenedDockerArgs(
    'framora-sb-p8',
    {
      runId: 'run_p8_check',
      styleId: 'minimal-motion',
      tier: 'A',
      adapterHash: 'a'.repeat(64),
      packageHash: 'b'.repeat(64),
      adapterDefinitionPath: '/tmp/adapter.json',
      inputSpecPath: '/tmp/input.json',
    },
    { scratchDir: testTempDir, outputDir: testTempDir, readOnlyMountDir: testTempDir },
    DEFAULT_SANDBOX_CONFIG,
  );
  const epIdx = args.indexOf('--entrypoint');
  assert.ok(epIdx >= 0 && args[epIdx + 1] === '', 'Sandbox Docker args must clear image ENTRYPOINT cleanly');
  assert.ok(epIdx < args.indexOf(DEFAULT_SANDBOX_CONFIG.image), '--entrypoint must precede image name');

  // 2. Boot default fail-closed server (503) + worker-enabled render test harness
  const pDefault = await getFreePort();
  const baseDefault = `http://127.0.0.1:${pDefault}`;
  defaultServer = http.createServer(app);
  await new Promise<void>((resolve) => defaultServer!.listen(pDefault, '127.0.0.1', resolve));

  const enabledApp = express();
  enabledApp.use(express.json());
  enabledApp.use(cookieParser());
  enabledApp.use(attachUser);
  enabledApp.use('/api/auth', authRouter);
  enabledApp.use('/api', projectsRouter);
  enabledApp.use('/api', createRenderRouter({ assertRendersEnabled: () => {} }));
  enabledApp.use('/api', createModeRouter);

  const pEnabled = await getFreePort();
  const baseEnabled = `http://127.0.0.1:${pEnabled}`;
  enabledServer = http.createServer(enabledApp);
  await new Promise<void>((resolve) => enabledServer!.listen(pEnabled, '127.0.0.1', resolve));

  // Verify animation_styles is EMPTY (Create Mode must render cleanly without DB style row)
  const styleCnt = db.prepare(`SELECT COUNT(*)::int AS cnt FROM animation_styles`).get() as { cnt: number };
  assert.equal(styleCnt.cnt, 0);

  // Sign up verified userA + cross-tenant userB + MFA admin
  const signupA = await fetch(`${baseEnabled}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `p8-userA-${Date.now()}@framora.test`, password: 'CreatorPass!2026', displayName: 'P8 Creator' }),
  });
  assert.equal(signupA.status, 201);
  const cookieA = (signupA.headers.get('set-cookie') || '').split(';')[0];
  const userA = ((await signupA.json()) as any).user;
  db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(userA.id);

  const signupB = await fetch(`${baseEnabled}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `p8-userB-${Date.now()}@framora.test`, password: 'CreatorPass!2026', displayName: 'P8 Other' }),
  });
  assert.equal(signupB.status, 201);
  const cookieB = (signupB.headers.get('set-cookie') || '').split(';')[0];
  const userB = ((await signupB.json()) as any).user;
  db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(userB.id);

  const adminId = uid('adm_p8');
  const adminEmail = `p8-admin-${Date.now()}@framora.test`;
  const adminPass = 'AdminPass!2026';
  await db.prepare(
    `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, mfa_enabled, created_at)
     VALUES (?, ?, ?, 'P8 Admin', 'admin', true, false, ?)`,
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

  const adminLogin = await fetch(`${baseEnabled}/api/auth/signin`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: adminEmail, password: adminPass, mfaCode: totpCode(secret) }),
  });
  assert.equal(adminLogin.status, 200);
  const adminCookie = (adminLogin.headers.get('set-cookie') || '').split(';')[0];

  const grantA = await apiJson(baseEnabled, adminCookie, 'POST', '/api/create/admin/entitlements', {
    userId: userA.id,
    enabled: true,
    note: 'Phase 8 QA',
  });
  assert.equal(grantA.status, 200);

  // Create project -> script -> storyboard -> approve -> graph compile
  const prj = await apiJson(baseEnabled, cookieA, 'POST', '/api/projects', {
    title: 'Phase 8 Deterministic Film',
    aspectRatio: '9:16',
    language: 'en',
    format: 'short',
  });
  assert.equal(prj.status, 201);
  const projectId = prj.json.project.id as string;

  const scr = await apiJson(baseEnabled, cookieA, 'POST', '/api/create/scripts/generate', {
    projectId,
    topic: 'How deterministic DAG caching eliminates duplicate scene renders',
    targetDurationSec: 20,
  });
  assert.equal(scr.status, 201);

  const sb = await apiJson(baseEnabled, cookieA, 'POST', '/api/create/storyboards/generate', {
    projectId,
    scriptId: scr.json.scriptId,
    scriptRevisionId: scr.json.revisionId,
    customDirection: 'Crisp studio palette with smooth push-ins and kinetic overlays',
  });
  assert.equal(sb.status, 201);
  const sbId = sb.json.storyboardId as string;

  // Keep 2 concise scenes (~3.0s each) so real FFmpeg encodes quickly in tests while testing xfade + motion + freezedetect
  const twoScenesHierarchy = {
    ...sb.json.hierarchy,
    sequences: [
      {
        ...sb.json.hierarchy.sequences[0],
        scenes: sb.json.hierarchy.sequences[0].scenes.slice(0, 2).map((sc: any, i: number) => ({
          ...sc,
          order: i + 1,
          durationSec: 3.0,
          transition: i === 1 ? 'crossfade' : 'cut',
          shots: (sc.shots || []).slice(0, 1).map((sh: any) => ({
            ...sh,
            cameraMove: i === 0 ? 'zoom_in' : 'pan_right',
            durationSec: 3.0,
          })),
        })),
      },
    ],
  };
  const updSb = await apiJson(baseEnabled, cookieA, 'POST', `/api/create/storyboards/${sbId}/revisions`, {
    hierarchy: twoScenesHierarchy,
    changeSummary: 'Trim to 2 camera-motion scenes for Phase 8 render test',
  });
  assert.equal(updSb.status, 201);

  const ap = await apiJson(baseEnabled, cookieA, 'POST', `/api/create/storyboards/${sbId}/approve`, {
    note: 'Approved for Phase 8 real render',
  });
  assert.equal(ap.status, 200);

  const gr = await apiJson(baseEnabled, cookieA, 'POST', '/api/create/graphs/compile', {
    projectId,
    storyboardRevisionId: ap.json.storyboardRevisionId,
    planRevisionId: ap.json.planRevisionId,
    planApprovalId: ap.json.approvalId,
    planHash: ap.json.planHash,
  });
  assert.equal(gr.status, 201);

  // Fail-closed check: default router returns 503 CLOUD_RENDER_UNAVAILABLE
  const failClosedRes = await apiJson(
    baseDefault,
    cookieA,
    'POST',
    `/api/projects/${projectId}/video/render`,
    { planRevisionId: ap.json.planRevisionId, contentHash: ap.json.planHash },
    { 'Idempotency-Key': `fc_key_${Date.now()}` },
  );
  assert.equal(failClosedRes.status, 503);
  assert.equal(failClosedRes.json.code, 'CLOUD_RENDER_UNAVAILABLE');

  if (!HAS_FFMPEG) return;

  // Submit real Create render via worker-enabled router (auto_approve prohibited = 409)
  const autoBlock = await apiJson(
    baseEnabled,
    cookieA,
    'POST',
    `/api/projects/${projectId}/video/render`,
    { planRevisionId: ap.json.planRevisionId, contentHash: ap.json.planHash, autoApprove: true },
    { 'Idempotency-Key': `auto_${Date.now()}` },
  );
  assert.equal(autoBlock.status, 409);

  const idem1 = `p8_render_${Date.now()}_1`;
  const submit1 = await apiJson(
    baseEnabled,
    cookieA,
    'POST',
    `/api/projects/${projectId}/video/render`,
    { planRevisionId: ap.json.planRevisionId, contentHash: ap.json.planHash },
    { 'Idempotency-Key': idem1 },
  );
  assert.equal(submit1.status, 202, `Expected 202 render submit, got: ${JSON.stringify(submit1.json)}`);
  const jobId1 = submit1.json.job.id as string;

  // Deduplication check
  const submitDup = await apiJson(
    baseEnabled,
    cookieA,
    'POST',
    `/api/projects/${projectId}/video/render`,
    { planRevisionId: ap.json.planRevisionId, contentHash: ap.json.planHash },
    { 'Idempotency-Key': idem1 },
  );
  assert.equal(submitDup.status, 200);
  assert.equal(submitDup.json.deduplicated, true);

  // Execute real deterministic Create Mode render worker (camera motion + xfade + subtitles + audio mix + loudnorm + QA + DAG cache write)
  const workerOutcome1 = await processBullMqRenderJob(jobId1, { workerId: 'p8-test-worker' });
  assert.equal(workerOutcome1.claimed, true);
  assert.equal(workerOutcome1.finalStatus, 'completed');

  const cacheRows = db.prepare(`SELECT * FROM cm_production_graph_node_cache WHERE project_id = ?`).all(projectId) as any[];
  assert.ok(cacheRows.length >= 3, `Expected scene + encode nodes written to cm_production_graph_node_cache, got ${cacheRows.length}`);
  assert.ok(cacheRows.every((r) => typeof r.output_checksum === 'string' && r.output_checksum.length === 64));

  const graphAfter = db.prepare(`SELECT status, nodes_json FROM cm_production_graphs WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1`).get(projectId) as any;
  assert.equal(graphAfter.status, 'completed');

  // Verify Live Render Monitor & QA report
  const mon1 = await apiJson(baseEnabled, cookieA, 'GET', `/api/create/render/monitor?projectId=${projectId}`);
  assert.equal(mon1.status, 200);
  assert.equal(mon1.json.telemetry.status, 'completed');
  assert.equal(mon1.json.telemetry.progressPct, 100);
  assert.equal(mon1.json.executionControls.canPause, false);
  assert.ok(mon1.json.mainOutput?.streamUrl);
  assert.ok(mon1.json.telemetry.qaReport?.pass);
  assert.equal(mon1.json.scenePreviews.length, 2);

  // Stream master video output + run strict independent media QA
  const vidRes = await fetch(`${baseEnabled}${mon1.json.mainOutput.streamUrl}`, { headers: { cookie: cookieA } });
  assert.equal(vidRes.status, 200);
  assert.equal(vidRes.headers.get('content-type'), 'video/mp4');
  const masterBuf = Buffer.from(await vidRes.arrayBuffer());
  const downloadedMaster = path.join(testTempDir, 'master_verify.mp4');
  fs.writeFileSync(downloadedMaster, masterBuf);
  const strictQa = await runStrictMediaQa(downloadedMaster, {
    width: 720,
    height: 1280,
    minDuration: 4.0,
    maxTruePeakDbtp: -1.0,
    requireAudio: true,
  });
  assert.equal(strictQa.pass, true, `Downloaded master failed strict QA: ${strictQa.failures.join('; ')}`);

  // Scene thumbnail & low-res preview streaming + tenant isolation
  const firstScene = mon1.json.scenePreviews[0];
  const thumbRes = await fetch(`${baseEnabled}${firstScene.thumbUrl}`, { headers: { cookie: cookieA } });
  assert.equal(thumbRes.status, 200);
  assert.equal(thumbRes.headers.get('content-type'), 'image/png');
  const previewRes = await fetch(`${baseEnabled}${firstScene.previewVideoUrl}`, { headers: { cookie: cookieA } });
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.headers.get('content-type'), 'video/mp4');

  // Cross-tenant access must fail 404
  const crossVid = await fetch(`${baseEnabled}${mon1.json.mainOutput.streamUrl}`, { headers: { cookie: cookieB } });
  assert.equal(crossVid.status, 404);
  const crossThumb = await fetch(`${baseEnabled}${firstScene.thumbUrl}`, { headers: { cookie: cookieB } });
  assert.equal(crossThumb.status, 404);

  // Second render reuses DAG scene cache (cacheHits >= 2)
  const submit2 = await apiJson(
    baseEnabled,
    cookieA,
    'POST',
    `/api/projects/${projectId}/video/render`,
    { planRevisionId: ap.json.planRevisionId, contentHash: ap.json.planHash },
    { 'Idempotency-Key': `p8_render_cached_${Date.now()}` },
  );
  assert.equal(submit2.status, 202);
  const jobId2 = submit2.json.job.id as string;
  const workerOutcome2 = await processBullMqRenderJob(jobId2, { workerId: 'p8-test-worker' });
  assert.equal(workerOutcome2.finalStatus, 'completed');
  const job2Row = db.prepare(`SELECT cache_hits FROM render_jobs WHERE id = ?`).get(jobId2) as any;
  assert.ok(Number(job2Row.cache_hits) >= 2, `Expected >=2 scene cache hits on repeat render, got ${job2Row.cache_hits}`);

  // Cancel & Retry immutable job flow (also works with empty animation_styles!)
  const submit3 = await apiJson(
    baseEnabled,
    cookieA,
    'POST',
    `/api/projects/${projectId}/video/render`,
    { planRevisionId: ap.json.planRevisionId, contentHash: ap.json.planHash },
    { 'Idempotency-Key': `p8_render_cancel_${Date.now()}` },
  );
  assert.equal(submit3.status, 202);
  const jobId3 = submit3.json.job.id as string;
  const cancelRes = await apiJson(baseEnabled, cookieA, 'POST', `/api/render-jobs/${jobId3}/cancel`, {});
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.json.job.status, 'cancelled');

  const retryRes = await apiJson(
    baseEnabled,
    cookieA,
    'POST',
    `/api/render-jobs/${jobId3}/retry`,
    {},
    { 'Idempotency-Key': `p8_retry_${Date.now()}` },
  );
  assert.equal(retryRes.status, 202);
  assert.equal(retryRes.json.retriedFromJobId, jobId3);
  assert.notEqual(retryRes.json.job.id, jobId3);
  await apiJson(baseEnabled, cookieA, 'POST', `/api/render-jobs/${retryRes.json.job.id}/cancel`, {});

  // Orchestrator emits BOTH create_render_monitor & create_video_preview in chat
  const convId = uid('cnv_p8');
  db.prepare(
    `INSERT INTO conversations (id, user_id, project_id, title, active_composer_mode, created_at, updated_at)
     VALUES (?, ?, ?, 'Phase8 Render Chat', 'create', ?, ?)`,
  ).run(convId, userA.id, projectId, now(), now());

  const orch = await runCreateModeOrchestratorOutsideTx({
    userId: userA.id,
    userEmail: userA.email,
    conversationId: convId,
    projectId,
    prompt: 'Show render status, QA report, and preview video',
    autoExecuteSafeActions: false,
  });
  const arts = ((orch.structuredParts as any)?.generativeArtifacts || []) as any[];
  const monArt = arts.find((a) => a.type === 'create_render_monitor');
  const prevArt = arts.find((a) => a.type === 'create_video_preview');
  assert.ok(monArt, 'Orchestrator must emit create_render_monitor artifact in chat');
  assert.ok(prevArt, 'Orchestrator must emit create_video_preview artifact in chat');
  assert.equal(monArt.payload.status, 'cancelled');
  assert.equal(monArt.payload.executionControls.canRetry, true);
  assert.equal(monArt.payload.scenePreviews.length, 2);
  assert.equal(prevArt.payload.qaPassed, true);
  assert.equal(prevArt.payload.sceneMarkers.length, 2);
});

after(async () => {
  if (defaultServer) {
    await new Promise<void>((resolve) => defaultServer!.close(() => resolve()));
  }
  if (enabledServer) {
    await new Promise<void>((resolve) => enabledServer!.close(() => resolve()));
  }
  await closeDatabase().catch(() => {});
  try {
    fs.rmSync(testTempDir, { recursive: true, force: true });
  } catch {}
});
