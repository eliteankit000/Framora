declare const document: any;
declare const window: any;
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright-core';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.EDIT_MODE_ALLOW_DETERMINISTIC = 'true';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-unified-3m-'));
const mfaKeyPath = path.join(tmpDir, 'mfa_keys.json');
fs.writeFileSync(
  mfaKeyPath,
  JSON.stringify({
    activeVersion: '2026-v1',
    keys: { '2026-v1': crypto.randomBytes(32).toString('hex') },
  }),
);
process.env.MFA_KEY_PATH = mfaKeyPath;
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'unified-3mode-cookie-secret-32chars!';

const CHROME_PATH =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const { app } = await import('../server/index.ts');
const distDir = path.resolve(process.cwd(), 'dist');
app.use(express.static(distDir, { index: false }));
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(distDir, 'index.html'));
  }
  return next();
});
const { db, closeDatabase, withTransaction } = await import('../server/db.ts');
const { ffmpeg } = await import('../server/lib/media.ts');
const {
  createPlanRevisionTx,
  approvePlanRevisionTx,
  authorizeRenderFromApprovedPlanTx,
  PlanAuthorizationError,
} = await import('../server/lib/production-plans.ts');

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

async function signupVerifiedUser(baseUrl: string, email: string, password: string, displayName: string) {
  const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });
  assert.equal(signupRes.status, 201);
  const rawSetCookie = signupRes.headers.get('set-cookie') || '';
  const cookie = rawSetCookie.split(';')[0];
  const body = (await signupRes.json()) as any;
  const userId = body.user.id as string;
  db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(userId);
  return { userId, cookie, email };
}

test('Unified 3-Mode Chat Integration: Default Mode, Announcements, Continuity, Isolation, Mobile & Hash-Lock (Tests 1-10)', async () => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  const footagePath = path.join(tmpDir, 'raw_footage_demo.mp4');
  const refVideoPath = path.join(tmpDir, 'style_ref_clip.mp4');
  const audioTrackPath = path.join(tmpDir, 'bg_audio.wav');

  const r1 = await ffmpeg([
    '-y',
    '-f', 'lavfi', '-t', '1.8', '-i', 'color=c=#1E3A5F:s=720x1280:r=30',
    '-f', 'lavfi', '-t', '1.8', '-i', 'sine=frequency=440:sample_rate=44100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    footagePath,
  ]);
  assert.equal(r1.code, 0, `FFmpeg footage error: ${r1.stderr}`);

  const r2 = await ffmpeg([
    '-y',
    '-f', 'lavfi', '-t', '1.8', '-i', 'color=c=#D97757:s=720x1280:r=30',
    '-f', 'lavfi', '-t', '1.8', '-i', 'sine=frequency=523:sample_rate=44100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    refVideoPath,
  ]);
  assert.equal(r2.code, 0, `FFmpeg ref error: ${r2.stderr}`);

  const r3 = await ffmpeg([
    '-y', '-f', 'lavfi', '-t', '1.8', '-i', 'sine=frequency=330:sample_rate=44100', audioTrackPath,
  ]);
  assert.equal(r3.code, 0, `FFmpeg wav error: ${r3.stderr}`);

  const stamp = Date.now();
  const user = await signupVerifiedUser(
    baseUrl,
    `u3m-${stamp}@framora.test`,
    'Unified3Mode!2026',
    'Unified Producer',
  );
  db.prepare(
    `UPDATE users SET create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
  ).run(user.userId);

  let browser: any = null;
  try {
    // -------------------------------------------------------------------------
    // TEST 1 (Backend baseline) & TEST 6 / TEST 7 API Mode Isolation Checks
    // -------------------------------------------------------------------------
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Three-Mode Continuity Project', aspectRatio: '9:16', format: 'short' }),
    });
    assert.equal(projRes.status, 201);
    const project = ((await projRes.json()) as any).project;

    const convsRes = await (
      await fetch(`${baseUrl}/api/projects/${project.id}/conversations`, { headers: { cookie: user.cookie } })
    ).json() as any;
    const conv = convsRes.conversations[0];
    assert.ok(conv?.id);
    assert.equal(conv.active_composer_mode, 'create', 'TEST 1: New conversation must default to create');

    // TEST 7 (Backend API Mode Isolation): while active mode is 'create', block edit-only requests & tools
    const spoofedEditMsg = await fetch(`${baseUrl}/api/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Trim raw clips now', composerMode: 'edit' }),
    });
    assert.equal(spoofedEditMsg.status, 403);
    const spoofedEditBody = (await spoofedEditMsg.json()) as any;
    assert.equal(spoofedEditBody.code, 'MODE_ISOLATION_VIOLATION');

    const crossToolMsg = await fetch(`${baseUrl}/api/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Cut clip silently', requestedTool: 'apply_cut_or_pacing' }),
    });
    assert.equal(crossToolMsg.status, 403);
    assert.equal(((await crossToolMsg.json()) as any).code, 'CROSS_MODE_TOOL_FORBIDDEN');

    const crossOrch = await fetch(`${baseUrl}/api/edit/orchestrate`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ conversationId: conv.id, projectId: project.id, prompt: 'Remove silences' }),
    });
    assert.equal(crossOrch.status, 403);
    assert.equal(((await crossOrch.json()) as any).code, 'MODE_ISOLATION_VIOLATION');

    // Shared read capability remains permitted without mode violation
    const sharedCapMsg = await fetch(`${baseUrl}/api/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Summarize project goals and ideas.', requestedTool: 'project_overview', composerMode: 'create' }),
    });
    assert.equal(sharedCapMsg.status, 201);

    // TEST 6 (Backend API Duplicate Click Protection): switching to 'create' when already 'create' emits 0 announcements
    const noopSwitch = await fetch(`${baseUrl}/api/conversations/${conv.id}/mode`, {
      method: 'PATCH',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'create' }),
    });
    assert.equal(noopSwitch.status, 200);
    const noopJson = (await noopSwitch.json()) as any;
    assert.equal(noopJson.changed, false);
    assert.equal(noopJson.announcement, null);

    // Upload real reference clip to storage & run Reverse Engineering job -> save style recipe for TEST 4
    const refBuf = fs.readFileSync(refVideoPath);
    const ticketRes = await fetch(`${baseUrl}/api/storage/upload-intent`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        projectId: project.id,
        conversationId: conv.id,
        filename: 'style_ref_clip.mp4',
        mimeType: 'video/mp4',
        kind: 'reference_video',
        size: refBuf.length,
      }),
    });
    assert.equal(ticketRes.status, 201);
    const ticket = (await ticketRes.json()) as any;
    const upRes = await fetch(`${baseUrl}${ticket.uploadUrl}`, {
      method: 'PUT',
      headers: { cookie: user.cookie, 'content-type': 'application/octet-stream' },
      body: refBuf,
    });
    assert.equal(upRes.status, 200);
    const confirmRes = await fetch(`${baseUrl}${ticket.confirmUrl}`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.ok(confirmRes.status === 200 || confirmRes.status === 201);
    const refAssetId = ((await confirmRes.json()) as any).asset.id as string;
    db.prepare(`UPDATE project_assets SET status = 'ready', scan_status = 'clean' WHERE id = ?`).run(refAssetId);

    const setCreateRes = await fetch(`${baseUrl}/api/reverse-engineering/sets`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        projectId: project.id,
        conversationId: conv.id,
        title: 'Docu Noir Kinetic Set',
        styleName: 'Docu Noir Kinetic Recipe',
        modeGoal: 'style_and_template',
        targetAspectRatio: '9:16',
        sources: [{ assetId: refAssetId, role: 'overall', rightsConfirmed: true }],
        autoStart: true,
      }),
    });
    assert.equal(setCreateRes.status, 201);
    const stepRes = await fetch(`${baseUrl}/api/reverse-engineering/worker/step`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(stepRes.status, 200);
    const stepJson = (await stepRes.json()) as any;
    assert.equal(stepJson.status, 'completed', `RE worker step failed: ${JSON.stringify(stepJson)}`);

    const stylesList = (await (
      await fetch(`${baseUrl}/api/reverse-engineering/styles`, { headers: { cookie: user.cookie } })
    ).json()) as any;
    assert.ok(Array.isArray(stylesList.styles) && stylesList.styles.length >= 1);
    const reStyleId = stylesList.styles[0].id as string;

    const saveStyleRes = await fetch(`${baseUrl}/api/reverse-engineering/styles/${reStyleId}/save`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Docu Noir Kinetic Recipe',
        productionType: '2d',
        styleCategory: 'documentary',
        description: 'Extracted fast contrast style saved for Create & Edit reuse',
        preferredTargetMode: 'create',
        visibilityIntent: 'private',
      }),
    });
    assert.equal(saveStyleRes.status, 200);

    // -------------------------------------------------------------------------
    // TEST 10 — Plan Hash-Lock Safety Check across mode switches & plan edit
    // -------------------------------------------------------------------------
    const genScriptMsg = await fetch(`${baseUrl}/api/conversations/${conv.id}/messages`, {
      method: 'POST',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ content: 'Write a 15-second launch script.', composerMode: 'create' }),
    });
    assert.equal(genScriptMsg.status, 201);
    const scriptRow = db.prepare(`SELECT id FROM scripts WHERE project_id = ? AND user_id = ? LIMIT 1`).get(project.id, user.userId) as any;
    assert.ok(scriptRow?.id, 'Script row must exist before compiling finalized storyboard plan');

    let styleRow = db.prepare(`SELECT id FROM animation_styles LIMIT 1`).get() as any;
    if (!styleRow?.id) {
      const testStyleId = `sty_u3m_${stamp}`;
      db.prepare(
        `INSERT INTO animation_styles (id, name, slug, category, status, published) VALUES (?, 'Kinetic Test', ?, 'Typography', 'DISCOVERED', false)`,
      ).run(testStyleId, `kinetic-${stamp}`);
      styleRow = { id: testStyleId };
    }

    const rendererContract = {
      rendererVersion: '2.0.0',
      fpsRational: { num: 30, den: 1 },
      width: 1080,
      height: 1920,
      aspectRatio: '9:16',
    };
    const planCheck = await withTransaction(
      { tenantId: user.userId, userId: user.userId, roleContext: 'api', purpose: 'test10_hash_lock' },
      async (tx) => {
        const v1 = await createPlanRevisionTx(tx, {
          projectId: project.id,
          ownerUserId: user.userId,
          scriptId: scriptRow.id,
          styleId: styleRow.id,
          referenceProfileId: null,
          voiceoverAssetId: null,
          aspectRatio: '9:16',
          resolution: '1080x1920',
          planSchemaVersion: 2,
          revisionStage: 'final_storyboard',
          storyboardChecksum: crypto.createHash('sha256').update('sb-v1').digest('hex'),
          timelineChecksum: crypto.createHash('sha256').update('tl-v1').digest('hex'),
          rendererContract,
          planDocument: { title: 'Plan v1', sceneCount: 3 },
        });
        const approvalV1 = await approvePlanRevisionTx(tx, {
          projectId: project.id,
          userId: user.userId,
          userEmail: user.email,
          planRevisionId: v1.revision.id,
          planHash: v1.revision.content_hash,
          note: 'Initial approval before mode switch',
        });
        return { v1, approvalV1 };
      },
    );
    assert.equal(planCheck.approvalV1.approval_status, 'approved');

    // Switch conversation mode Create -> Edit -> Create and verify render count stays 0
    await fetch(`${baseUrl}/api/composer/sessions/${conv.id}/mode`, {
      method: 'PATCH',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'edit' }),
    });
    await fetch(`${baseUrl}/api/composer/sessions/${conv.id}/mode`, {
      method: 'PATCH',
      headers: { cookie: user.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'create' }),
    });
    const renderCountAfterSwitch = db
      .prepare(`SELECT COUNT(*) AS c FROM render_jobs WHERE project_id = ?`)
      .get(project.id) as any;
    assert.equal(Number(renderCountAfterSwitch?.c ?? 0), 0, 'TEST 10: switching modes must never trigger render jobs');

    // Modify the plan after mode switch (v2 new hash revokes v1 approval) & prove stale v1 + unapproved v2 both fail closed
    await withTransaction(
      { tenantId: user.userId, userId: user.userId, roleContext: 'api', purpose: 'test10_invalidate_stale_hash' },
      async (tx) => {
        const v2 = await createPlanRevisionTx(tx, {
          projectId: project.id,
          ownerUserId: user.userId,
          scriptId: scriptRow.id,
          styleId: styleRow.id,
          referenceProfileId: null,
          voiceoverAssetId: null,
          aspectRatio: '9:16',
          resolution: '1080x1920',
          planSchemaVersion: 2,
          revisionStage: 'final_storyboard',
          storyboardChecksum: crypto.createHash('sha256').update('sb-v2').digest('hex'),
          timelineChecksum: crypto.createHash('sha256').update('tl-v2').digest('hex'),
          rendererContract,
          planDocument: { title: 'Plan v2 edited after mode switch', sceneCount: 5 },
        });
        assert.notEqual(v2.revision.content_hash, planCheck.v1.revision.content_hash);

        let v1Rejected = false;
        try {
          await authorizeRenderFromApprovedPlanTx(tx, {
            projectId: project.id,
            userId: user.userId,
            planRevisionId: planCheck.v1.revision.id,
            planHash: planCheck.v1.revision.content_hash,
          });
        } catch (err) {
          v1Rejected = err instanceof PlanAuthorizationError;
        }
        assert.equal(v1Rejected, true, 'TEST 10: superseded v1 hash must fail closed after plan edit');

        let v2UnapprovedRejected = false;
        try {
          await authorizeRenderFromApprovedPlanTx(tx, {
            projectId: project.id,
            userId: user.userId,
            planRevisionId: v2.revision.id,
            planHash: v2.revision.content_hash,
          });
        } catch (err) {
          v2UnapprovedRejected = err instanceof PlanAuthorizationError;
        }
        assert.equal(v2UnapprovedRejected, true, 'TEST 10: unapproved v2 hash must require explicit re-approval');
      },
    );

    // -------------------------------------------------------------------------
    // FULL PLAYWRIGHT BROWSER E2E (Tests 1, 2, 3, 4, 5, 6, 7, 8, 9)
    // -------------------------------------------------------------------------
    if (!fs.existsSync(CHROME_PATH)) {
      return;
    }

    browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const pageErrors: string[] = [];
    const badApiResponses: string[] = [];
    const modePatchRequests: Array<{ mode: string }> = [];
    const submittedPayloads: Array<{ composerMode: string; attachmentCount: number }> = [];

    page.on('pageerror', (e: Error) => pageErrors.push(e.message));
    page.on('response', (res: any) => {
      if (res.url().includes('/api/') && res.status() >= 400 && res.status() !== 401 && res.status() !== 503) {
        badApiResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });
    page.on('request', (req: any) => {
      if (req.method() === 'PATCH' && req.url().includes('/mode')) {
        modePatchRequests.push(req.postDataJSON() as any);
      }
      if (req.method() === 'POST' && /\/api\/conversations\/[^/]+\/messages$/.test(req.url())) {
        const body = req.postDataJSON() as any;
        submittedPayloads.push({
          composerMode: body.composerMode,
          attachmentCount: Array.isArray(body.attachments) ? body.attachments.length : 0,
        });
      }
    });

    await page.goto(`${baseUrl}/signin`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email', { exact: true }).fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill('Unified3Mode!2026');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/legacy-ui');
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 25_000 });

    // TEST 1: Selector integrated directly inside composer bottom toolbar + defaults to 'create'
    const modeBar = page.getByTestId('composer-mode-selector');
    await modeBar.waitFor({ timeout: 5_000 });
    assert.equal(await page.getByTestId('composer-mode-option-create').getAttribute('aria-checked'), 'true');
    const placement = await page.evaluate(() => {
      const cardEl = document.querySelector('.composer-card');
      const toolbarEl = document.querySelector('[data-testid="composer-bottom-toolbar"]');
      const selectorEl = document.querySelector('[data-testid="composer-mode-selector"]');
      const card = cardEl?.getBoundingClientRect();
      const selector = selectorEl?.getBoundingClientRect();
      const textarea = document.querySelector('[data-testid="composer-textarea"]')?.getBoundingClientRect();
      return {
        inCard: Boolean(cardEl && selectorEl && cardEl.contains(selectorEl)),
        inToolbar: Boolean(toolbarEl && selectorEl && toolbarEl.contains(selectorEl)),
        withinBounds: Boolean(card && selector && textarea && selector.top >= textarea.bottom - 1 && selector.bottom <= card.bottom + 1),
      };
    });
    assert.equal(placement.inCard, true, 'Mode selector must render inside unified composer card');
    assert.equal(placement.inToolbar, true, 'Mode selector must sit inside integrated composer bottom toolbar');
    assert.equal(placement.withinBounds, true, 'Mode selector must remain vertically bounded below textarea inside card');

    // TEST 4 (browser verification): Create mode prompt sees Docu Noir Kinetic Recipe saved in RE!
    const textarea = page.getByTestId('composer-textarea');
    await textarea.fill('Write a 15-second launch script using my saved Docu Noir Kinetic Recipe style.');
    const createMsgReq = page.waitForResponse((r: any) => r.url().includes('/messages') && r.request().method() === 'POST');
    await textarea.press('Enter');
    assert.equal((await createMsgReq).status(), 201);
    assert.equal(submittedPayloads.at(-1)?.composerMode, 'create');
    await page.getByText('Docu Noir Kinetic Recipe', { exact: false }).first().waitFor({ timeout: 10_000 });

    // TEST 7 (UI natural-language cross-mode block without silent switching + 1-click CTA)
    await textarea.fill('Remove silences and cut my uploaded raw footage now.');
    const blockedReq = page.waitForResponse((r: any) => r.url().includes('/messages') && r.request().method() === 'POST');
    await textarea.press('Enter');
    assert.equal((await blockedReq).status(), 201);
    await page.getByTestId('cross-mode-guidance-card').waitFor({ timeout: 10_000 });
    assert.equal(
      await page.getByTestId('composer-mode-option-create').getAttribute('aria-checked'),
      'true',
      'Cross-mode chat block must NOT silently switch away from Create',
    );
    const jobsStillZero = db.prepare(`SELECT COUNT(*) AS c FROM em_edit_jobs WHERE project_id = ?`).get(project.id) as any;
    assert.equal(Number(jobsStillZero?.c ?? 0), 0);

    // Click explicit "Switch to Edit Mode" CTA -> TEST 2 (Edit announcement + preserved Create messages)
    const ctaSwitchReq = page.waitForResponse((r: any) => r.url().includes('/mode') && r.request().method() === 'PATCH');
    await page.getByTestId('cross-mode-switch-cta').click();
    assert.equal((await ctaSwitchReq).status(), 200);
    await page.locator('[data-testid="mode-announcement-card"][data-announcement-mode="edit"]').last().waitFor({ timeout: 5_000 });
    const editBannerText = await page.locator('[data-testid="mode-announcement-card"][data-announcement-mode="edit"]').last().textContent();
    assert.ok(editBannerText?.includes('EDIT MODE ACTIVATED'));
    assert.equal(await page.getByTestId('composer-mode-option-edit').getAttribute('aria-checked'), 'true');
    // Previous Create history remained intact
    assert.ok((await page.getByText('Docu Noir Kinetic Recipe', { exact: false }).count()) >= 1);

    // TEST 8: Upload shared footage + audio in Edit Mode -> verify persisted & accessible across RE & Create switches
    await page.getByTestId('composer-attach-btn').click();
    await page.getByTestId('composer-attach-footage-tray').click();
    await page.getByTestId('edit-media-upload-panel').waitFor({ timeout: 5_000 });
    const fileInput = page.getByTestId('edit-upload-file-input');
    await page.getByTestId('edit-upload-category-primary_footage').click();
    await fileInput.setInputFiles(footagePath);
    await page.getByTestId('edit-upload-category-audio').click();
    await fileInput.setInputFiles(audioTrackPath);
    await page.waitForFunction(
      () => {
        const badge = document.querySelector('[data-testid="edit-media-attached-badge"]')?.textContent || '';
        const toggle = document.querySelector('[data-testid="edit-media-upload-toggle"]')?.textContent || '';
        return badge.includes('2') && toggle.includes('2 ready');
      },
      null,
      { timeout: 30_000 },
    );

    await textarea.fill('Cut silent gaps in this footage and open the timeline.');
    const submitBtn = page.getByTestId('composer-submit-btn');
    await submitBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(
      () => !(document.querySelector('[data-testid="composer-submit-btn"]') as HTMLButtonElement | null)?.disabled,
      null,
      { timeout: 10_000 },
    );
    const editSendReq = page.waitForResponse(
      (r: any) => r.url().includes('/messages') && r.request().method() === 'POST',
      { timeout: 60_000 },
    );
    await submitBtn.click();
    assert.equal((await editSendReq).status(), 201);
    assert.equal(submittedPayloads.at(-1)?.composerMode, 'edit');
    assert.equal(submittedPayloads.at(-1)?.attachmentCount, 2);

    // TEST 3: Switch Edit -> Reverse Engineering -> announcement renders & RE prompt works
    const patchCountBeforeRe = modePatchRequests.length;
    const reSwitchReq = page.waitForResponse((r: any) => r.url().includes('/mode') && r.request().method() === 'PATCH');
    await page.getByTestId('composer-mode-option-reverse_engineering').click();
    assert.equal((await reSwitchReq).status(), 200);
    await page.locator('[data-testid="mode-announcement-card"][data-announcement-mode="reverse_engineering"]').last().waitFor({ timeout: 5_000 });
    assert.equal(await page.getByTestId('composer-mode-option-reverse_engineering').getAttribute('aria-checked'), 'true');

    // TEST 6 (UI Duplicate Click Protection): Clicking Reverse again must NOT emit another PATCH or announcement card!
    const cardsBeforeDupe = await page.getByTestId('mode-announcement-card').count();
    const patchesAfterRe = modePatchRequests.length;
    assert.equal(patchesAfterRe, patchCountBeforeRe + 1);
    await page.getByTestId('composer-mode-option-reverse_engineering').click();
    await page.waitForTimeout(250);
    assert.equal(modePatchRequests.length, patchesAfterRe, 'Clicking active mode again must not hit /mode API');
    assert.equal(await page.getByTestId('mode-announcement-card').count(), cardsBeforeDupe, 'Duplicate announcement card prohibited');

    // TEST 5: Page reload restores last active mode ('reverse_engineering') & preserves all system announcement cards cleanly
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 25_000 });
    assert.equal(
      await page.getByTestId('composer-mode-option-reverse_engineering').getAttribute('aria-checked'),
      'true',
      'TEST 5: Refresh must restore reverse_engineering as active mode',
    );
    assert.equal(
      await page.getByTestId('mode-announcement-card').count(),
      cardsBeforeDupe,
      'TEST 5: Refresh must restore exact persisted announcement count without duplication',
    );

    // TEST 8 continued: verify shared project assets remain intact in DB/API after mode switches
    const projectAssetRows = db
      .prepare(`SELECT id, original_name, kind FROM project_assets WHERE project_id = ? AND user_id = ?`)
      .all(project.id, user.userId) as any[];
    assert.ok(projectAssetRows.length >= 3, 'TEST 8: uploaded reference, footage & audio remain persisted on shared project');
    const sharedEditMedia = (await (
      await fetch(`${baseUrl}/api/edit/projects/${project.id}/media`, { headers: { cookie: user.cookie } })
    ).json()) as any;
    assert.ok(Array.isArray(sharedEditMedia.media) && sharedEditMedia.media.length >= 2, 'TEST 8: edit media registry preserved across mode switches');

    // TEST 9: Mobile viewport (390x844) layout, zero clipping/overlap, interactive mode switch works
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    const mobileAudit = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="composer-mode-selector"]');
      const opts = [
        document.querySelector('[data-testid="composer-mode-option-create"]'),
        document.querySelector('[data-testid="composer-mode-option-edit"]'),
        document.querySelector('[data-testid="composer-mode-option-reverse_engineering"]'),
      ].map((el) => el?.getBoundingClientRect());
      if (!bar || opts.some((r) => !r)) return null;
      const b = bar.getBoundingClientRect();
      const nonOverlapping =
        opts[0]!.right <= opts[1]!.left + 2 && opts[1]!.right <= opts[2]!.left + 2;
      return {
        docOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
        barVisible: b.width > 0 && b.height > 0 && b.right <= window.innerWidth + 1,
        allVisible: opts.every((r) => r!.width > 0 && r!.height > 0 && r!.left >= 0 && r!.right <= window.innerWidth + 1),
        nonOverlapping,
      };
    });
    assert.ok(mobileAudit && mobileAudit.docOverflow && mobileAudit.barVisible && mobileAudit.allVisible && mobileAudit.nonOverlapping);

    const mobileSwitchCreate = page.waitForResponse((r: any) => r.url().includes('/mode') && r.request().method() === 'PATCH');
    await page.getByTestId('composer-mode-option-create').click();
    assert.equal((await mobileSwitchCreate).status(), 200);
    await page.locator('[data-testid="mode-announcement-card"][data-announcement-mode="create"]').last().waitFor({ timeout: 5_000 });

    assert.deepEqual(pageErrors, []);
    assert.deepEqual(badApiResponses, []);
    console.log('[u3m] All Tests 1-10 assertions passed cleanly');
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
