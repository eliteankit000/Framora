declare const document: any;
declare const window: any;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright-core';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.EDIT_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'chat-workspace-e2e-secret-32chars!!';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const { app } = await import('../server/index.ts');
const distDir = path.resolve(process.cwd(), 'dist');
app.use(express.static(distDir, { index: false }));
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(distDir, 'index.html'));
  }
  return next();
});
const { db, closeDatabase } = await import('../server/db.ts');
const { classifyUnifiedPrompt } = await import('../server/lib/unified-orchestrator.ts');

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

test('Unit: Unified natural-language orchestrator classifies all production intents without mode toggles', () => {
  const s = classifyUnifiedPrompt('Write a 30-second SaaS promo script with hook and CTA', {});
  assert.equal(s.domain, 'create');
  assert.ok(s.unifiedIntents.includes('SCRIPT_CREATE'));

  const e = classifyUnifiedPrompt('Trim silences from my uploaded footage and sync timeline captions', {
    hasEditMedia: true,
    hasEditAttachments: true,
  });
  assert.equal(e.domain, 'edit');
  assert.ok(e.unifiedIntents.includes('TIMELINE_EDIT'));

  const r = classifyUnifiedPrompt('Reverse engineer a 14-domain video style and render a 10s sample preview', {
    hasRefAttachments: true,
  });
  assert.equal(r.domain, 'reverse_engineering');
  assert.ok(r.unifiedIntents.includes('REFERENCE_ANALYZE'));
  assert.ok(r.unifiedIntents.includes('VIDEO_PREVIEW'));
});

test('Chromium E2E: Unified Chat-First Production Workspace (Scenarios A–G, Zero Old Chrome, DB Persistence & Security)', { timeout: 180_000 }, async () => {
  assert.ok(fs.existsSync(CHROME_PATH), `Expected Chrome at ${CHROME_PATH}`);
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'Run npm run build before browser E2E');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  const pageErrors: string[] = [];

  try {
    // Provision User A (authorized non-admin creator) + User B (cross-tenant attacker)
    const stamp = Date.now();
    const pass = 'UnifiedChat!2026';
    const emailA = `chat-owner-${stamp}@framora.test`;
    const emailB = `chat-tenant-b-${stamp}@framora.test`;

    const signupA = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: emailA, password: pass, displayName: 'Creator One' }),
    });
    assert.equal(signupA.status, 201);
    const cookieA = (signupA.headers.get('set-cookie') || '').split(';')[0];
    const { user: userA } = (await signupA.json()) as any;
    db.prepare(
      `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
    ).run(userA.id);

    const signupB = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: emailB, password: pass, displayName: 'Tenant Two' }),
    });
    assert.equal(signupB.status, 201);
    const cookieB = (signupB.headers.get('set-cookie') || '').split(';')[0];
    const { user: userB } = (await signupB.json()) as any;
    db.prepare(
      `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
    ).run(userB.id);

    browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${baseUrl}/signin`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email', { exact: true }).fill(emailA);
    await page.getByLabel('Password', { exact: true }).fill(pass);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/legacy-ui');

    // Assert unified chat shell + Minimal Header + ZERO old right-panel/mode chrome
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });
    await page.getByTestId('unified-main-topbar').waitFor({ timeout: 5_000 });
    await page.getByTestId('topbar-project-dropdown-btn').waitFor({ timeout: 5_000 });
    await page.getByTestId('topbar-new-chat-btn').waitFor({ timeout: 5_000 });
    await page.getByTestId('topbar-account-menu-btn').waitFor({ timeout: 5_000 });

    assert.equal(await page.getByTestId('right-panel-drawer').count(), 0, 'RightPanel drawer must not exist');
    assert.equal(await page.getByTestId('workspace-panel-switcher').count(), 0, 'Panel switcher must not exist');
    await page.getByTestId('composer-mode-selector').waitFor({ timeout: 5_000 });
    assert.equal(await page.getByTestId('composer-mode-option-create').getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByTestId('topbar-export-btn').count(), 0, 'Duplicate topbar Export button must not exist');

    // Non-admin security check: Admin Animation Library must NOT appear in Account Menu
    await page.getByTestId('topbar-account-menu-btn').click();
    await page.getByTestId('topbar-account-menu').waitFor({ timeout: 3_000 });
    assert.equal(await page.getByTestId('account-menu-admin-library').count(), 0);
    await page.getByTestId('topbar-account-menu-btn').click();

    // Scenario G (partial): Shift+Enter adds newline without submitting; Enter submits cleanly
    const composerTextarea = page.getByTestId('composer-textarea');
    await composerTextarea.fill('Line one');
    await composerTextarea.press('Shift+Enter');
    await composerTextarea.type('Write a 30-second SaaS promo script with hook and CTA.');
    assert.ok((await composerTextarea.inputValue()).includes('\n'), 'Shift+Enter must preserve newline without submitting');

    // Scenario A: Send prompt via Enter -> SCRIPT_EDITOR artifact renders inline -> edit & save revision -> reload persistence
    const msgRespPromise = page.waitForResponse(
      (res) => res.url().includes('/messages') && res.request().method() === 'POST',
    );
    await composerTextarea.press('Enter');
    const msgResp = await msgRespPromise;
    assert.equal(msgResp.status(), 201);
    const msgPayload = (await msgResp.json()) as any;
    assert.ok(
      Array.isArray(msgPayload.assistantMessage?.structured_parts?.artifacts),
      'Unified orchestrator must persist typed ConversationArtifact[]',
    );

    const scriptCard = page.getByTestId('chat-artifact-SCRIPT_EDITOR').first();
    await scriptCard.waitFor({ timeout: 10_000 });
    if ((await scriptCard.getAttribute('data-artifact-expanded')) !== 'true') {
      await scriptCard.getByTestId('artifact-toggle-SCRIPT_EDITOR').click();
    }

    const seg0 = scriptCard.getByTestId('artifact-script-segment-0');
    await seg0.waitFor({ timeout: 8_000 });
    const updatedHook = `Edited SaaS hook @${stamp}: Ship 10x faster with deterministic motion.`;
    await seg0.fill(updatedHook);

    const saveScriptResp = page.waitForResponse(
      (res) => res.url().includes('/api/create/scripts/') && res.request().method() === 'POST',
    );
    await scriptCard.getByTestId('artifact-save-script-btn').click();
    const saveStatus = (await saveScriptResp).status();
    assert.ok(saveStatus === 200 || saveStatus === 201, `Expected 200/201 saving script revision, got ${saveStatus}`);

    // Reload and confirm edited script revision persists from PostgreSQL
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });
    const reloadedScriptCard = page.getByTestId('chat-artifact-SCRIPT_EDITOR').first();
    await reloadedScriptCard.waitFor({ timeout: 10_000 });
    if ((await reloadedScriptCard.getAttribute('data-artifact-expanded')) !== 'true') {
      await reloadedScriptCard.getByTestId('artifact-toggle-SCRIPT_EDITOR').click();
    }
    const persistedVal = await reloadedScriptCard.getByTestId('artifact-script-segment-0').inputValue();
    assert.equal(persistedVal, updatedHook, 'Saved script revision must persist across page reload');

    // Scenario B & Focus Trap Modal Check: Storyboard + Timeline in chat, fullscreen overlay Escape restore
    await composerTextarea.fill('Build a storyboard and open the multi-track timeline.');
    const sbReq = page.waitForResponse(
      (res) => res.url().includes('/messages') && res.request().method() === 'POST',
    );
    await composerTextarea.press('Enter');
    assert.equal((await sbReq).status(), 201);

    const sbCard = page.getByTestId('chat-artifact-STORYBOARD').last();
    await sbCard.waitFor({ timeout: 10_000 });
    await page.getByTestId('chat-artifact-TIMELINE_EDITOR').last().waitFor({ timeout: 10_000 });

    const fsBtn = sbCard.getByTestId('artifact-fullscreen-STORYBOARD');
    await fsBtn.click();
    await page.getByTestId('artifact-overlay-STORYBOARD').waitFor({ timeout: 3_000 });
    await page.keyboard.press('Escape');
    assert.equal(await page.getByTestId('artifact-overlay-STORYBOARD').count(), 0, 'Escape must close fullscreen modal');

    // Scenario C: Switch to Reverse Engineering Mode below composer -> extract 14-domain style profile -> switch back to Create
    const switchReReq = page.waitForResponse(
      (res) => res.url().includes('/mode') && res.request().method() === 'PATCH',
    );
    await page.getByTestId('composer-mode-option-reverse_engineering').click();
    assert.equal((await switchReReq).status(), 200);
    await page.locator('[data-testid="mode-announcement-card"][data-announcement-mode="reverse_engineering"]').waitFor({ timeout: 5_000 });

    await composerTextarea.fill('Reverse engineer a high-contrast editorial style and build a 14-domain style profile.');
    const reReq = page.waitForResponse(
      (res) => res.url().includes('/messages') && res.request().method() === 'POST',
    );
    await composerTextarea.press('Enter');
    assert.equal((await reReq).status(), 201);
    const reArtifact = page.locator('[data-testid="chat-artifact-STYLE_EDITOR"], [data-testid="chat-artifact-REFERENCE_ANALYSIS"], [data-testid="style-chat-artifact-card"]').last();
    await reArtifact.waitFor({ timeout: 10_000 });

    // Switch back to Create Mode for final video preview & plan checks
    const switchCreateReq = page.waitForResponse(
      (res) => res.url().includes('/mode') && res.request().method() === 'PATCH',
    );
    await page.getByTestId('composer-mode-option-create').click();
    assert.equal((await switchCreateReq).status(), 200);
    await page.locator('[data-testid="mode-announcement-card"][data-announcement-mode="create"]').waitFor({ timeout: 5_000 });

    // Scenario D: Video Preview ratio synchronization + zero frame clipping across 16:9 / 1:1 / 4:5 / 9:16
    await composerTextarea.fill('Open interactive video preview, production plan, QA report, and social exports.');
    const prevReq = page.waitForResponse(
      (res) => res.url().includes('/messages') && res.request().method() === 'POST',
    );
    await composerTextarea.press('Enter');
    assert.equal((await prevReq).status(), 201);

    const previewCard = page.getByTestId('chat-artifact-VIDEO_PREVIEW').last();
    await previewCard.waitFor({ timeout: 10_000 });
    if ((await previewCard.getAttribute('data-artifact-expanded')) !== 'true') {
      await previewCard.getByTestId('artifact-toggle-VIDEO_PREVIEW').click();
    }
    await previewCard.getByTestId('unified-previewer').waitFor({ timeout: 5_000 });
    const stageVp = previewCard.getByTestId('previewer-stage-viewport');
    await stageVp.waitFor({ timeout: 5_000 });

    for (const [ratioLabel, expectedRatio] of [
      ['16:9', 16 / 9],
      ['1:1', 1],
      ['4:5', 4 / 5],
      ['9:16', 9 / 16],
    ] as const) {
      await previewCard.getByTestId(`previewer-ratio-${ratioLabel}`).click();
      await page.waitForTimeout(200);
      const vpBox = await stageVp.boundingBox();
      const frameBox = await previewCard.getByTestId('previewer-aspect-frame').boundingBox();
      assert.ok(vpBox && frameBox && frameBox.width > 0 && frameBox.height > 0, `Frame missing for ${ratioLabel}`);
      const actualRatio = frameBox.width / frameBox.height;
      assert.ok(
        Math.abs(actualRatio - expectedRatio) < 0.08,
        `Expected ~${expectedRatio.toFixed(3)} for ${ratioLabel}, got ${actualRatio.toFixed(3)}`,
      );
      assert.ok(
        frameBox.width <= vpBox.width + 2 && frameBox.height <= vpBox.height + 2,
        `Preview frame overflows viewport at ${ratioLabel}`,
      );
    }

    // Scenario E: Production Plan + Fail-Closed Cloud Render Gate + QA + Exports inline
    await page.getByTestId('chat-artifact-PRODUCTION_PLAN').last().waitFor({ timeout: 5_000 });
    await page.getByTestId('chat-artifact-QA_REPORT').last().waitFor({ timeout: 5_000 });
    await page.getByTestId('chat-artifact-EXPORT_CARD').last().waitFor({ timeout: 5_000 });

    // Confirm fail-closed /video/render API behavior cleanly (no fake render)
    const projectsRes = await (await fetch(`${baseUrl}/api/projects`, { headers: { cookie: cookieA } })).json() as any;
    const activeProjectId = projectsRes.projects[0]?.id as string;
    assert.ok(activeProjectId, 'Owner project must exist');

    const failClosedRender = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(activeProjectId)}/video/render`, {
      method: 'POST',
      headers: {
        cookie: cookieA,
        'content-type': 'application/json',
        'Idempotency-Key': `idem-${stamp}`,
      },
      body: JSON.stringify({ planRevisionId: 'rev-missing', contentHash: '0123456789abcdef0123456789abcdef' }),
    });
    assert.ok(
      failClosedRender.status === 503 || failClosedRender.status === 400 || failClosedRender.status === 404,
      `Expected fail-closed render status when worker unconfigured, got ${failClosedRender.status}`,
    );

    // Scenario F: Strict cross-tenant isolation (User B denied on User A's project & conversations)
    const bGetProject = await fetch(`${baseUrl}/api/projects/${encodeURIComponent(activeProjectId)}`, {
      headers: { cookie: cookieB },
    });
    assert.ok(bGetProject.status === 404 || bGetProject.status === 403, `Expected 404/403 cross-tenant denial, got ${bGetProject.status}`);

    const convsA = await (
      await fetch(`${baseUrl}/api/projects/${encodeURIComponent(activeProjectId)}/conversations`, {
        headers: { cookie: cookieA },
      })
    ).json() as any;
    const convAId = convsA.conversations?.[0]?.id as string;
    if (convAId) {
      const bMsgs = await fetch(`${baseUrl}/api/conversations/${encodeURIComponent(convAId)}/messages`, {
        headers: { cookie: cookieB },
      });
      assert.ok(bMsgs.status === 404 || bMsgs.status === 403, `Expected cross-tenant message denial, got ${bMsgs.status}`);
    }

    // Scenario G: Responsive breakpoints check (1440x900, 1024x768, 768x1024, 390x844)
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(150);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1,
      );
      assert.equal(overflow, true, `Expected zero horizontal overflow at ${vp.width}x${vp.height}`);
    }

    assert.deepEqual(pageErrors, []);
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
  }
});
