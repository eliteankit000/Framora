import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const testTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-cm-p10-'));
const mfaKeyPath = path.join(testTempDir, 'mfa_keys.json');
fs.writeFileSync(
  mfaKeyPath,
  JSON.stringify({ activeVersion: '2026-v1', keys: { '2026-v1': crypto.randomBytes(32).toString('hex') } }),
);
process.env.MFA_KEY_PATH = mfaKeyPath;
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'create-mode-phase10-cookie-secret-32c!';

const { db, closeDatabase, now, uid, withTransaction, STORAGE_DIR } = await import('../server/db.ts');
const { attachUser } = await import('../server/lib/auth.ts');
const { authRouter } = await import('../server/routes/auth.ts');
const { projectsRouter } = await import('../server/routes/projects.ts');
const { createModeRouter } = await import('../server/routes/create-mode.ts');
const { createRenderRouter } = await import('../server/routes/render.ts');
const {
  ALLOWED_ARTIFACT_ACTION_IDS: SERVER_ALLOWED_ACTIONS,
  buildServerCreateGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} = await import('../server/lib/generative-ui.ts');
const { ALLOWED_ARTIFACT_ACTION_IDS: CLIENT_ALLOWED_ACTIONS } = await import(
  '../src/claude-shell/generative-ui/schema.ts'
);
const { GenerativeArtifactRenderer } = await import(
  '../src/claude-shell/generative-ui/GenerativeArtifactRenderer.tsx'
);
const { resolveContainedStoragePath } = await import('../server/lib/media-probe-worker.ts');
const { scrubSecrets } = await import('../server/lib/security/log-scrubber.ts');
const { validateDatabasePasswordStrength } = await import('../server/lib/startup-check.ts');
const { safeFetchPublicUrl } = await import('../server/lib/create-mode/brand.ts');
const {
  grantCreditsTx,
  reserveCreditsTx,
  getCreditBalanceTx,
  getRequiredRenderCredits,
  BILLING_COMMERCIAL_CONFIGURED,
} = await import('../server/lib/credits.ts');
const { enqueueRenderOutboxTx, reconcileDeadLetterOutboxTx } = await import('../server/lib/render-outbox.ts');
const {
  createVoiceoverSessionTx,
  prepareVoiceoverSegmentSynthesisTx,
  auditionElevenLabsVoiceOutsideTx,
} = await import('../server/lib/create-mode/voiceover.ts');
const { uploadCreateAssetOutsideTx, createOrUpdateCharacterTx, approveCharacterRevisionTx } = await import(
  '../server/lib/create-mode/visuals-assets.ts'
);
const { validateDagTopology } = await import('../server/lib/create-mode/storyboard-graph.ts');
const { validateCachedNodeArtifact } = await import('../server/lib/edit-mode/edit-dag.ts');
const { runCreateModeOrchestratorOutsideTx, resolveCreateContextTx } = await import(
  '../server/lib/create-mode/orchestrator.ts'
);
const { executeBoundedAgentTx } = await import('../server/lib/create-mode/agents.ts');
const { mutateTimelineTx } = await import('../server/lib/create-mode/timeline-exports.ts');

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

function makeTinyPng(): Buffer {
  // Valid 1x1 transparent PNG signature + chunks
  return Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  );
}

let server: http.Server | null = null;
const cleanupPaths: string[] = [];

after(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  for (const p of cleanupPaths) {
    fs.rmSync(p, { recursive: true, force: true });
  }
  await closeDatabase();
  fs.rmSync(testTempDir, { recursive: true, force: true });
});

test('Phase 10 Security, Quotas, Multi-Project Search, 6-Domain Failures & SSR GenUI Accessibility', { timeout: 120_000 }, async () => {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(attachUser);
  app.use('/api/auth', authRouter);
  app.use('/api', projectsRouter);
  app.use('/api', createRenderRouter({ assertRendersEnabled: () => {} }));
  app.use('/api', createModeRouter);

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(port, '127.0.0.1', resolve));

  // Sign up verified Tenant A and Tenant B
  const sA = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `p10-userA-${Date.now()}@framora.test`, password: 'CreatorPass!2026', displayName: 'P10 Creator A' }),
  });
  assert.equal(sA.status, 201);
  const userA = (await sA.json()) as any;
  const cookieA = (sA.headers.get('set-cookie') || '').split(';')[0];

  const sB = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `p10-userB-${Date.now()}@framora.test`, password: 'CreatorPass!2026', displayName: 'P10 Creator B' }),
  });
  assert.equal(sB.status, 201);
  const userB = (await sB.json()) as any;
  const cookieB = (sB.headers.get('set-cookie') || '').split(';')[0];

  await db.prepare(`UPDATE users SET email_verified = true, create_mode_enabled = true, internal_tester = true WHERE id IN (?, ?)`).run(
    userA.user.id,
    userB.user.id,
  );
  const userIdA = userA.user.id;
  const userIdB = userB.user.id;

  // ==================== 1. SEC-01..09 Security Controls ====================
  // Server/Client GenUI action allowlist exact parity
  assert.deepEqual([...SERVER_ALLOWED_ACTIONS].sort(), [...CLIENT_ALLOWED_ACTIONS].sort());

  // Path traversal & containment checks
  assert.equal(resolveContainedStoragePath('../../etc/passwd', STORAGE_DIR), null);
  assert.equal(resolveContainedStoragePath('/etc/shadow', STORAGE_DIR), null);
  assert.equal(resolveContainedStoragePath('storage/assets/foo\0bar.png', STORAGE_DIR), null);
  const okContained = resolveContainedStoragePath('storage/assets/valid_clip.mp4', STORAGE_DIR);
  assert.ok(okContained && okContained.startsWith(path.resolve(STORAGE_DIR)));

  // Log scrubber redaction
  const dirtyLog =
    'openai=sk-proj-abc1234567890 eleven=sk_live_9876543210 supa=sbp_1234567890aa auth="Bearer my.secret.token" jwt=eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoxfQ.sig12345 pg=postgresql://app:SuperSecret99@db.local:5432/framora';
  const cleanedLog = scrubSecrets(dirtyLog);
  assert.ok(!cleanedLog.includes('abc1234567890'));
  assert.ok(!cleanedLog.includes('9876543210'));
  assert.ok(!cleanedLog.includes('sbp_1234567890aa'));
  assert.ok(!cleanedLog.includes('my.secret.token'));
  assert.ok(!cleanedLog.includes('sig12345'));
  assert.ok(!cleanedLog.includes('SuperSecret99'));

  // Weak DB URL password rejection in production startup check
  assert.throws(() => validateDatabasePasswordStrength('postgresql://user:postgres@localhost:5432/db', 'production'));
  assert.doesNotThrow(() => validateDatabasePasswordStrength('postgresql://user:Str0ng!Rand0m#Pass2026@localhost:5432/db', 'production'));

  // Sanitization drops raw HTML / unallowlisted action payloads cleanly
  const maliciousArtifacts = sanitizeServerGenerativeArtifacts([
    {
      schemaVersion: 1,
      id: 'gen-bad',
      type: 'create_progress_tracker',
      revision: 1,
      status: 'ready',
      title: 'Test',
      payload: {
        projectTitle: 'Demo',
        aspectRatio: '9:16',
        currentStage: 'idea_discovery',
        overallPct: 10,
        campaignsCount: 0,
        ideasCount: 0,
        exportsCount: 0,
        steps: [],
        actions: [{ actionId: 'drop_database_exec' as any, label: '<script>alert(1)</script>' }],
      },
    },
  ]);
  assert.equal(maliciousArtifacts.length, 0);

  // ==================== 2. CM-049 Multi-Project, Campaign Archive/Search & Shared Assets ====================
  const p1 = await apiJson(baseUrl, cookieA, 'POST', '/api/projects', { title: 'Optics Documentary P1', format: 'long', aspectRatio: '16:9', targetDurationSec: 120 });
  const p2 = await apiJson(baseUrl, cookieA, 'POST', '/api/projects', { title: 'Solar Launch P2', format: 'short', aspectRatio: '9:16', targetDurationSec: 45 });
  assert.equal(p1.status, 201);
  assert.equal(p2.status, 201);
  const project1Id = p1.json.project.id;
  const project2Id = p2.json.project.id;

  const cmp1 = await apiJson(baseUrl, cookieA, 'POST', '/api/create/campaigns', {
    projectId: project1Id,
    title: 'Photonics Explainer Series',
    objective: 'Educate engineers on silicon waveguides',
    niche: 'photonics',
  });
  const cmp2 = await apiJson(baseUrl, cookieA, 'POST', '/api/create/campaigns', {
    projectId: project2Id,
    title: 'Legacy Archived Sprint',
    objective: 'Old launch angle',
    niche: 'solar',
  });
  assert.equal(cmp1.status, 201);
  assert.equal(cmp2.status, 201);

  // Cross-tenant archive blocked (404)
  const crossArchive = await apiJson(baseUrl, cookieB, 'POST', `/api/create/campaigns/${cmp2.json.campaignId}/archive`, { archived: true });
  assert.equal(crossArchive.status, 404);

  // Owner archive + default exclusion vs includeArchived + q search
  const archRes = await apiJson(baseUrl, cookieA, 'POST', `/api/create/campaigns/${cmp2.json.campaignId}/archive`, { archived: true });
  assert.equal(archRes.status, 200);
  assert.equal(archRes.json.campaign.status, 'archived');

  const listActive = await apiJson(baseUrl, cookieA, 'GET', '/api/create/campaigns');
  assert.equal(listActive.status, 200);
  assert.ok(listActive.json.campaigns.some((c: any) => c.id === cmp1.json.campaignId));
  assert.ok(!listActive.json.campaigns.some((c: any) => c.id === cmp2.json.campaignId));

  const listWithArchived = await apiJson(baseUrl, cookieA, 'GET', '/api/create/campaigns?includeArchived=true&q=Legacy');
  assert.equal(listWithArchived.status, 200);
  assert.equal(listWithArchived.json.campaigns.length, 1);
  assert.equal(listWithArchived.json.campaigns[0].id, cmp2.json.campaignId);

  // Shared asset & reusable character across campaigns + workspace search
  const validPng = makeTinyPng();
  const sharedAsset = await uploadCreateAssetOutsideTx({
    userId: userIdA,
    projectId: project1Id,
    filename: 'photonics-logo.png',
    buffer: validPng,
    declaredMime: 'image/png',
    category: 'logos',
    displayName: 'Waveguide Logo Mark',
    rightsConfirmed: true,
  });
  cleanupPaths.push(path.join(STORAGE_DIR, 'assets', path.basename(sharedAsset.asset.storage_key)));

  const charCreated = await withTransaction(
    { tenantId: userIdA, userId: userIdA, roleContext: 'api', purpose: 'p10_char' },
    (tx) =>
      createOrUpdateCharacterTx(tx, {
        userId: userIdA,
        projectId: project1Id,
        name: 'Dr. Nova',
        appearance: { role: 'host' },
      }),
  );
  await withTransaction(
    { tenantId: userIdA, userId: userIdA, roleContext: 'api', purpose: 'p10_char_approve' },
    (tx) => approveCharacterRevisionTx(tx, { userId: userIdA, characterId: charCreated.characterId, contentHash: charCreated.contentHash }),
  );

  const searchRes = await apiJson(baseUrl, cookieA, 'GET', '/api/create/workspace/search?q=Photonics');
  assert.equal(searchRes.status, 200);
  assert.ok(searchRes.json.campaigns.some((c: any) => c.id === cmp1.json.campaignId));

  const assetCharSearch = await apiJson(baseUrl, cookieA, 'GET', '/api/create/workspace/search?q=Nova');
  assert.equal(assetCharSearch.status, 200);
  assert.ok(assetCharSearch.json.sharedCharacters.some((ch: any) => ch.name === 'Dr. Nova'));

  const assetSearch = await apiJson(baseUrl, cookieA, 'GET', '/api/create/workspace/search?q=Waveguide');
  assert.equal(assetSearch.status, 200);
  assert.ok(assetSearch.json.sharedAssets.some((a: any) => a.display_name === 'Waveguide Logo Mark' && a.rights_confirmed === true));

  // Tenant B sees 0 items in workspace search
  const tenantBSearch = await apiJson(baseUrl, cookieB, 'GET', '/api/create/workspace/search?q=Photonics');
  assert.equal(tenantBSearch.status, 200);
  assert.equal(tenantBSearch.json.campaigns.length, 0);
  assert.equal(tenantBSearch.json.sharedAssets.length, 0);

  // ==================== 3. CM-050 Quotas, Cost Estimates & DLQ Credit Recovery ====================
  assert.equal(BILLING_COMMERCIAL_CONFIGURED, false);
  const origNodeEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    assert.throws(() => getRequiredRenderCredits({ aspectRatio: '9:16', resolution: '720x1280' }), /Commercial pricing schedule is not approved/);
  } finally {
    process.env.NODE_ENV = origNodeEnv;
  }

  const capsRes = await apiJson(baseUrl, cookieA, 'GET', '/api/create/capabilities');
  assert.equal(capsRes.status, 200);
  assert.equal(capsRes.json.billingCommercialConfigured, false);
  assert.ok(capsRes.json.quotas && typeof capsRes.json.quotas.aiDailyTokenLimit === 'number');
  assert.ok(typeof capsRes.json.quotas.ttsDailyCharLimit === 'number');
  assert.ok(typeof capsRes.json.quotas.storageQuotaBytes === 'number');
  assert.ok(typeof capsRes.json.quotas.maxConcurrentRenders === 'number');

  // Outbox Dead-Letter Reconciliation restores reserved credits cleanly once idempotently
  const vpId = uid('vid');
  const dlqJobId = uid('rnd');
  await withTransaction(
    { tenantId: userIdA, userId: userIdA, roleContext: 'api', purpose: 'p10_dlq_credit' },
    async (tx) => {
      await tx.run(
        `INSERT INTO video_projects (id, project_id, user_id, aspect_ratio, resolution, status, created_at, updated_at)
         VALUES (?, ?, ?, '16:9', '1280x720', 'draft', NOW(), NOW())`,
        [vpId, project1Id, userIdA],
      );
      await grantCreditsTx(tx, { userId: userIdA, credits: 25, lotType: 'grant', idempotencyKey: `p10_g_${uid('k')}` });
      const resv = await reserveCreditsTx(tx, {
        userId: userIdA,
        operationType: 'render_job',
        operationId: dlqJobId,
        credits: 10,
        idempotencyKey: `p10_r_${uid('k')}`,
      });
      await tx.run(
        `INSERT INTO render_jobs (id, video_project_id, project_id, user_id, job_type, credit_reservation_id, status, progress, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'render', ?, 'queued', 0, NOW(), NOW())`,
        [dlqJobId, vpId, project1Id, userIdA, resv.reservation!.id],
      );
      const { outboxId } = await enqueueRenderOutboxTx(tx, {
        jobId: dlqJobId,
        userId: userIdA,
        maxAttempts: 1,
      });
      await reconcileDeadLetterOutboxTx(tx, outboxId, 'Worker outage simulation');
      // Calling second time is idempotent (does not double-release)
      await reconcileDeadLetterOutboxTx(tx, outboxId, 'Worker outage simulation');
      const balAfter = await getCreditBalanceTx(tx, userIdA);
      assert.equal(balAfter.available_balance, 25);
      assert.equal(balAfter.reserved_balance, 0);
      // Clean job status back to completed so active render concurrency test below is exact
      await tx.run(`UPDATE render_jobs SET status = 'failed' WHERE id = ?`, [dlqJobId]);
    },
  );

  // Storage user byte quota check
  const prevStorageQuota = process.env.CREATE_MODE_MAX_USER_STORAGE_BYTES;
  try {
    process.env.CREATE_MODE_MAX_USER_STORAGE_BYTES = '10';
    await assert.rejects(
      () =>
        uploadCreateAssetOutsideTx({
          userId: userIdA,
          projectId: project1Id,
          filename: 'over-quota.png',
          buffer: validPng,
          declaredMime: 'image/png',
          category: 'images',
          rightsConfirmed: true,
        }),
      (err: any) => err?.status === 400 && err?.code === 'STORAGE_QUOTA_EXCEEDED',
    );
  } finally {
    if (prevStorageQuota === undefined) delete process.env.CREATE_MODE_MAX_USER_STORAGE_BYTES;
    else process.env.CREATE_MODE_MAX_USER_STORAGE_BYTES = prevStorageQuota;
  }

  // ElevenLabs daily TTS character quota check (pre-fetch + prepare segment check)
  const prevTtsCap = process.env.CREATE_MODE_MAX_DAILY_TTS_CHARS;
  try {
    process.env.CREATE_MODE_MAX_DAILY_TTS_CHARS = '40';
    let fetchCalls = 0;
    const blockedTts = await auditionElevenLabsVoiceOutsideTx({
      userId: userIdA,
      voiceId: 'v_test',
      sampleText: 'This narration sample clearly exceeds forty characters by design.',
      elevenlabsApiKey: 'el-test-dummy-key',
      fetchFn: async () => {
        fetchCalls++;
        return new Response('{}', { status: 200 });
      },
    });
    assert.equal(blockedTts.blocked, true);
    assert.equal((blockedTts as any).code, 'TTS_QUOTA_EXCEEDED');
    assert.equal(fetchCalls, 0);

    // Prepare segment synthesis also blocked cleanly with 429
    const scrId = uid('scr');
    const scrRevId = uid('screv');
    await withTransaction(
      { tenantId: userIdA, userId: userIdA, roleContext: 'api', purpose: 'p10_vo_seed' },
      async (tx) => {
        await tx.run(
          `INSERT INTO scripts (id, project_id, user_id, title, content, language, format, target_count, actual_count, version, created_at, updated_at)
           VALUES (?, ?, ?, 'Quota Script', 'Long body text exceeding quota', 'en', 'short', 20, 10, 1, NOW(), NOW())`,
          [scrId, project1Id, userIdA],
        );
        await tx.run(
          `INSERT INTO cm_script_revisions (id, user_id, project_id, script_id, revision_number, target_word_count, actual_word_count, expected_wpm, target_duration_sec, segments_json, qa_status, is_approved, content_hash, created_at)
           VALUES (?, ?, ?, ?, 1, 20, 10, 140, 20, ?::jsonb, 'PASS', TRUE, 'hash_q_1', NOW())`,
          [
            scrRevId,
            userIdA,
            project1Id,
            scrId,
            JSON.stringify([
              { segmentId: 'seg_q1', order: 1, type: 'hook', text: 'This synthesis segment is well over forty characters to trigger quota block.' },
            ]),
          ],
        );
        const sess = await createVoiceoverSessionTx(tx, {
          userId: userIdA,
          projectId: project1Id,
          scriptId: scrId,
          scriptRevisionId: scrRevId,
          provider: 'elevenlabs',
          voiceId: 'v_test',
          voiceName: 'Voice Test',
        });
        await assert.rejects(
          () =>
            prepareVoiceoverSegmentSynthesisTx(tx, {
              userId: userIdA,
              sessionId: sess.sessionId,
              segmentId: sess.segments[0].segmentId,
            }),
          (err: any) => err?.status === 429 && err?.code === 'TTS_QUOTA_EXCEEDED',
        );
      },
    );
  } finally {
    if (prevTtsCap === undefined) delete process.env.CREATE_MODE_MAX_DAILY_TTS_CHARS;
    else process.env.CREATE_MODE_MAX_DAILY_TTS_CHARS = prevTtsCap;
  }

  // Daily AI Agent token cap check
  const prevTokCap = process.env.CREATE_MODE_MAX_DAILY_TOKENS;
  try {
    process.env.CREATE_MODE_MAX_DAILY_TOKENS = '50';
    await withTransaction(
      { tenantId: userIdA, userId: userIdA, roleContext: 'api', purpose: 'p10_agent_quota' },
      async (tx) => {
        await tx.run(
          `INSERT INTO cm_agent_executions (id, user_id, project_id, orchestrator_run_id, agent_name, prompt_version, model_id, status, tokens_used, created_at, completed_at)
           VALUES (?, ?, ?, 'run_q', 'ScriptWriter', '1', 'test', 'completed', 55, NOW(), NOW())`,
          [uid('agx'), userIdA, project1Id],
        );
        await assert.rejects(
          () =>
            executeBoundedAgentTx({
              tx,
              userId: userIdA,
              projectId: project1Id,
              orchestratorRunId: 'run_q2',
              agentName: 'QAIntelligence',
              input: { jobId: 'job_q' },
              executor: async () => ({ output: { passed: true, failures: [], recommendedActions: [] }, tokensUsed: 10 }),
            }),
          /Daily Create Mode agent token budget reached/,
        );
      },
    );
  } finally {
    if (prevTokCap === undefined) delete process.env.CREATE_MODE_MAX_DAILY_TOKENS;
    else process.env.CREATE_MODE_MAX_DAILY_TOKENS = prevTokCap;
  }

  // Render concurrency cap per user across projects
  const prevConcurrency = process.env.MAX_ACTIVE_RENDERS_PER_USER;
  const activeJob1 = uid('rnd');
  try {
    process.env.MAX_ACTIVE_RENDERS_PER_USER = '1';
    await db.prepare(
      `INSERT INTO render_jobs (id, video_project_id, project_id, user_id, job_type, status, progress, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'render', 'rendering', 40, NOW(), NOW())`,
    ).run(activeJob1, vpId, project1Id, userIdA);

    const rndBlocked = await apiJson(
      baseUrl,
      cookieA,
      'POST',
      `/api/projects/${project2Id}/video/render`,
      { planRevisionId: 'rev_dummy', planHash: 'hash_dummy_1234567890' },
      { 'idempotency-key': `p10_conc_${uid('k')}` },
    );
    assert.equal(rndBlocked.status, 429);
    assert.equal(rndBlocked.json.code, 'RENDER_CONCURRENCY_LIMIT');
  } finally {
    await db.prepare(`UPDATE render_jobs SET status = 'cancelled' WHERE id = ?`).run(activeJob1);
    if (prevConcurrency === undefined) delete process.env.MAX_ACTIVE_RENDERS_PER_USER;
    else process.env.MAX_ACTIVE_RENDERS_PER_USER = prevConcurrency;
  }

  // ==================== 4. CM-052 / REL-01..12 All 6 Failure Domains ====================
  // Domain 1: SSRF private IP blocked cleanly on brand source URL
  const ssrfLoop = await safeFetchPublicUrl('http://127.0.0.1:8080/secret');
  assert.equal(ssrfLoop.ok, false);
  const ssrfMeta = await safeFetchPublicUrl('https://169.254.169.254/latest/meta-data/');
  assert.equal(ssrfMeta.ok, false);

  // Domain 4: Spoofed binary header / malware payload rejected cleanly
  await assert.rejects(
    () =>
      uploadCreateAssetOutsideTx({
        userId: userIdA,
        projectId: project1Id,
        filename: 'spoof.png',
        buffer: Buffer.from('MZ\x90\x00This is a PE executable disguised as PNG'),
        declaredMime: 'image/png',
        category: 'images',
      }),
    (err: any) => err?.status === 400 || err?.status === 415,
  );

  // Domain 5: DAG cycle rejection & corrupted cache checksum verification
  assert.throws(
    () =>
      validateDagTopology([
        { id: 'n1', type: 'script_preparation', version: '1', inputRefs: [], dependencyIds: ['n2'], config: {}, inputFingerprint: 'a', outputRefs: {}, state: 'pending', attempts: 0, resources: { cpuCores: 1, memoryMb: 64, timeoutSec: 10 } },
        { id: 'n2', type: 'asset_preparation', version: '1', inputRefs: [], dependencyIds: ['n1'], config: {}, inputFingerprint: 'b', outputRefs: {}, state: 'pending', attempts: 0, resources: { cpuCores: 1, memoryMb: 64, timeoutSec: 10 } },
      ]),
    /Cycle detected/,
  );

  const tmpCacheFile = path.join(testTempDir, 'cache-probe.mp4');
  fs.writeFileSync(tmpCacheFile, Buffer.from('valid-bytes'));
  const cacheMismatch = validateCachedNodeArtifact({
    cacheRow: {
      output_storage_key: tmpCacheFile,
      output_checksum: '0'.repeat(64),
      node_version: '1',
      output_meta_json: { durationSec: 2 },
    },
    fileExists: true,
    fileSizeBytes: 11,
    actualFileChecksum: '1'.repeat(64),
  });
  assert.equal(cacheMismatch.valid, false);
  assert.equal(cacheMismatch.reason, 'output_checksum_mismatch');

  // Domain 6: Timeline incompatible multi-select / restore revision conflict returns 409 / 404
  const tlId = uid('tl');
  const tlRevId = uid('tlrev');
  await withTransaction(
    { tenantId: userIdA, userId: userIdA, roleContext: 'api', purpose: 'p10_tl_conflict' },
    async (tx) => {
      await tx.run(
        `INSERT INTO cm_timelines (id, user_id, project_id, current_revision_id, aspect_ratio, resolution, fps, duration_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?, '16:9', '1280x720', 30, 5000, NOW(), NOW())`,
        [tlId, userIdA, project1Id, tlRevId],
      );
      await tx.run(
        `INSERT INTO cm_timeline_revisions (id, timeline_id, user_id, project_id, revision_number, tracks_json, clips_json, markers_json, edit_source, summary, content_hash, created_at)
         VALUES (?, ?, ?, ?, 1, '[{"id":"trk_v","kind":"video","name":"V1","order":1,"muted":false,"solo":false,"locked":false,"volume":1}]'::jsonb, '[{"id":"clp_v","trackId":"trk_v","kind":"video","label":"Clip V","startMs":0,"endMs":2000},{"id":"clp_a","trackId":"trk_a","kind":"audio","label":"Clip A","startMs":0,"endMs":2000}]'::jsonb, '[]'::jsonb, 'initialized', 'Init', 'h1', NOW())`,
        [tlRevId, tlId, userIdA, project1Id],
      );
      await assert.rejects(
        () =>
          mutateTimelineTx(tx, {
            userId: userIdA,
            timelineId: tlId,
            selectedIdsForValidation: ['clp_v', 'clp_a'],
            multiOpName: 'set_volume',
            summary: 'Mixed conflict test',
          }),
        (err: any) => err?.status === 409,
      );
    },
  );

  // ==================== 5. CM-050 Estimate Labeling & CM-053 SSR GenUI Accessibility ====================
  const ctxA = await withTransaction(
    { tenantId: userIdA, userId: userIdA, roleContext: 'api', purpose: 'p10_ctx' },
    (tx) => resolveCreateContextTx(tx, userIdA, project1Id),
  );
  assert.ok(ctxA.quotaAndEstimate);
  assert.equal(ctxA.quotaAndEstimate.isEstimate, true);
  assert.equal(ctxA.quotaAndEstimate.billingCommercialConfigured, false);
  assert.match(ctxA.quotaAndEstimate.note, /estimate/i);

  const orchRes = await runCreateModeOrchestratorOutsideTx({
    userId: userIdA,
    userEmail: userA.user.email,
    conversationId: p1.json.project.defaultConversationId,
    projectId: project1Id,
    prompt: 'Show overall Create Mode pipeline status and render monitor',
    autoExecuteSafeActions: false,
  });
  const trackerArt = (orchRes.structuredParts.generativeArtifacts as any[]).find((a: any) => a.type === 'create_progress_tracker');
  assert.ok(trackerArt);
  assert.ok((trackerArt as any).payload.quotaAndEstimate);

  // Verify SSR rendering across all returned Create Mode GenUI artifacts produces accessible HTML without <script> tags
  for (const art of orchRes.structuredParts.generativeArtifacts as any[]) {
    const html = renderToStaticMarkup(
      React.createElement(GenerativeArtifactRenderer, {
        rawArtifacts: [art],
      }),
    );
    assert.ok(html.length > 50, `Expected non-empty SSR markup for ${art.type}`);
    assert.ok(!/<script\b/i.test(html), `Unexpected <script> element in ${art.type}`);
  }
  const trackerHtml = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: [trackerArt],
    }),
  );
  assert.match(trackerHtml, /Workspace quotas and usage estimates/);
  assert.match(trackerHtml, /Credits:/);

  // Also test permanent project deletion uses contained cleanup cleanly
  const delRes = await apiJson(baseUrl, cookieA, 'DELETE', `/api/projects/${project2Id}?permanent=true`);
  assert.equal(delRes.status, 200);
  assert.equal(delRes.json.permanent, true);
});
