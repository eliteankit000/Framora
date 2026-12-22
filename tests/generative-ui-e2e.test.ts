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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-genui-e2e-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'genui-e2e-cookie-secret-32chars!';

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

const { db, closeDatabase } = await import('../server/db.ts');
const { ffmpeg } = await import('../server/lib/media.ts');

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
  db.prepare(
    `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
  ).run(userId);
  return { userId, cookie, email };
}

test('Generative UI Full-Stack + Chromium E2E: Empty State, Triggers, In-Place Updates, A11y Modal, Persistence & Responsive Widths', async () => {
  assert.ok(fs.existsSync(CHROME_PATH), `Chrome executable required at ${CHROME_PATH}`);
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'dist/index.html must be built before E2E');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  const refClipPath = path.join(tmpDir, 'ref_sample_genui.mp4');
  const ff = await ffmpeg([
    '-y',
    '-f', 'lavfi', '-t', '1.6', '-i', 'color=c=#D97757:s=720x1280:r=30',
    '-f', 'lavfi', '-t', '1.6', '-i', 'sine=frequency=440:sample_rate=44100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    refClipPath,
  ]);
  assert.equal(ff.code, 0, `FFmpeg failed: ${ff.stderr}`);

  const stamp = Date.now();
  const user = await signupVerifiedUser(
    baseUrl,
    `genui-${stamp}@framora.test`,
    'GenUiPass!2026',
    'Gen UI Tester',
  );

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const badHttpResponses: string[] = [];
  const apiCounts = new Map<string, number>();

  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('request', (req) => {
      const u = req.url();
      if (u.includes('/api/')) {
        const pathOnly = `${req.method()} ${new URL(u).pathname}`;
        apiCounts.set(pathOnly, (apiCounts.get(pathOnly) || 0) + 1);
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        badHttpResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    // Sign in and land on /legacy-ui
    await page.goto(`${baseUrl}/signin`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email', { exact: true }).fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill('GenUiPass!2026');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/legacy-ui');
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 25_000 });

    // 1. Empty Reverse mode shows NO hardcoded banner, task bar, style card, or artifacts; prompt box stays centered
    await page.getByTestId('composer-mode-option-reverse_engineering').click();
    await page.waitForTimeout(150);

    assert.equal(await page.getByTestId('composer-dock-wrapper').getAttribute('data-composer-docked'), 'false');
    assert.equal(await page.getByText('Style Creation Mode Active').count(), 0);
    assert.equal(await page.getByTestId('live-style-chat-tracker').count(), 0);
    assert.equal(await page.getByTestId('generative-ui-artifacts-list').count(), 0);
    assert.equal(await page.getByTestId('style-chat-artifact-card').count(), 0);

    // 1b. Asking to extract without attaching triggers a `notice` generative artifact (never a fake 0/154 card)
    await page.getByTestId('composer-textarea').fill('Extract a video style now.');
    const noticePromptRes = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
    await page.getByTestId('composer-submit-btn').click();
    assert.equal((await noticePromptRes).status(), 201);
    const noticeArt = page.getByTestId('generative-artifact-notice').last();
    await noticeArt.waitFor({ timeout: 8_000 });
    assert.equal(await page.getByTestId('style-chat-artifact-card').count(), 0, 'No fake style card should appear without style data');
    await noticeArt.getByTestId('notice-action-attach_reference_media').waitFor({ timeout: 3_000 });

    // 2. Attach reference clip & start extraction -> inline artifacts appear and prompt docks
    await page.getByTestId('composer-ref-video-input').setInputFiles([refClipPath]);
    await page.waitForFunction(() => {
      const txt = document.querySelector('[data-testid="composer-dock-wrapper"]')?.textContent || '';
      return txt.includes('ref_sample_genui.mp4') || document.querySelector('[data-testid="edit-media-attached-badge"]')?.textContent?.includes('1');
    }, null, { timeout: 15_000 });

    await page.getByTestId('composer-textarea').fill('Extract the visual style from this clip across all domains.');
    const send1Promise = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
    await page.getByTestId('composer-submit-btn').click();
    const send1Res = await send1Promise;
    assert.equal(send1Res.status(), 201);
    const send1Body = (await send1Res.json()) as any;
    assert.ok(Array.isArray(send1Body.assistantMessage?.structured_parts?.generativeArtifacts));

    assert.equal(await page.getByTestId('composer-dock-wrapper').getAttribute('data-composer-docked'), 'true');
    const progArt = page.getByTestId('generative-artifact-progress_tracker').first();
    await progArt.waitFor({ timeout: 8_000 });
    const revBefore = Number(await progArt.getAttribute('data-artifact-revision'));
    const msgCountBeforeWorker = await page.locator('[data-testid="composer-structured-results"]').count();

    // Confirm rights & execute proposed extraction action
    const actionCard = page.getByTestId('composer-action-extract_style_from_references');
    await actionCard.waitFor({ timeout: 5_000 });
    await actionCard.locator('input[type="checkbox"]').check();
    const setCreateResp = page.waitForResponse((res) => res.url().includes('/api/reverse-engineering/sets') && res.request().method() === 'POST');
    await actionCard.getByRole('button', { name: /Approve & Run/i }).click();
    assert.equal((await setCreateResp).status(), 201);

    // Trigger backend RE worker step & wait for polling to update THE SAME artifact IN PLACE
    const patchPromise = page.waitForResponse(
      (res) => res.url().includes('/artifacts') && res.request().method() === 'PATCH',
      { timeout: 15_000 },
    );
    const workerRes = await page.evaluate(async () => {
      const r = await fetch('/api/reverse-engineering/worker/step', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      return { status: r.status, body: await r.json() };
    });
    assert.equal(workerRes.status, 200);
    assert.equal(workerRes.body.status, 'completed');
    const patchRes = await patchPromise;
    assert.equal(patchRes.status(), 200);

    await page.waitForTimeout(250);
    const revAfter = Number(await page.getByTestId('generative-artifact-progress_tracker').first().getAttribute('data-artifact-revision'));
    assert.ok(revAfter > revBefore, `Expected artifact revision to increment in place (${revBefore} -> ${revAfter})`);
    assert.equal(
      await page.locator('[data-testid="composer-structured-results"]').count(),
      msgCountBeforeWorker,
      'Progress update must NOT spawn new chat messages',
    );

    // 3. Ask plain-language "what data is missing?" -> domain_intelligence artifact appears
    await page.getByTestId('composer-textarea').fill('what data is missing?');
    const sendMissingPromise = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
    await page.getByTestId('composer-submit-btn').click();
    assert.equal((await sendMissingPromise).status(), 201);

    const domArtifact = page.getByTestId('generative-artifact-domain_intelligence').last();
    await domArtifact.waitFor({ timeout: 8_000 });

    // Filter tabs & ArrowRight keyboard navigation
    const allTab = domArtifact.getByRole('tab', { name: /^All/ });
    const needsDataTab = domArtifact.getByRole('tab', { name: /^Needs Data/ });
    await allTab.scrollIntoViewIfNeeded();
    await allTab.focus();
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'tab');
    await page.keyboard.press('ArrowRight'); // Extracted
    await page.keyboard.press('ArrowRight'); // Needs Data
    await page.waitForFunction(
      () => {
        const tabs = document.querySelectorAll('[data-testid="domain-filter-tab-needs_data"]');
        const last = tabs[tabs.length - 1];
        return last?.getAttribute('aria-selected') === 'true';
      },
      null,
      { timeout: 3_000 },
    );
    assert.equal(await needsDataTab.getAttribute('aria-selected'), 'true');
    await allTab.click();

    // Test Copy + Expand Modal + Tab focus trap + Escape close + Focus return
    const copyBtn = domArtifact.locator('[data-testid="artifact-copy-domain_intelligence"]');
    await copyBtn.click();
    const expandBtn = domArtifact.locator('[data-testid="artifact-expand-domain_intelligence"]');
    await expandBtn.click();

    const modal = page.getByTestId('artifact-modal-domain_intelligence');
    await modal.waitFor({ timeout: 5_000 });
    assert.equal(await modal.getAttribute('role'), 'dialog');
    assert.equal(await modal.getAttribute('aria-modal'), 'true');

    // Focus stays trapped inside modal after several Tabs
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const focusInsideModal = await page.evaluate(() => {
        const dlg = document.querySelector('[data-testid="artifact-modal-domain_intelligence"]');
        return Boolean(dlg && dlg.contains(document.activeElement));
      });
      assert.equal(focusInsideModal, true, 'Modal focus trap must keep Tab focus inside dialog');
    }

    await page.keyboard.press('Escape');
    assert.equal(await modal.count(), 0, 'Escape must close large view modal');
    const returnedToExpand = await expandBtn.evaluate((el) => document.activeElement === el);
    assert.equal(returnedToExpand, true, 'Closing modal must return focus to Expand button');

    // 4. Ask "show capabilities" -> progress_tracker renders real capability badges
    await page.getByTestId('composer-textarea').fill('show capabilities');
    const sendCapsPromise = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
    await page.getByTestId('composer-submit-btn').click();
    assert.equal((await sendCapsPromise).status(), 201);
    const capsList = page.getByTestId('re-capability-truth-list').last();
    await capsList.waitFor({ timeout: 8_000 });

    // 5. Persistence across full page reload
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 25_000 });
    await page.getByTestId('generative-artifact-progress_tracker').first().waitFor({ timeout: 10_000 });
    const reloadedRev = Number(
      await page.getByTestId('generative-artifact-progress_tracker').first().getAttribute('data-artifact-revision'),
    );
    assert.equal(reloadedRev, revAfter, 'Reloaded chat must preserve exact latest in-place artifact revision');

    // 6. Responsive widths check: 1280, 768, 390, 360px
    for (const width of [1280, 768, 390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.waitForTimeout(150);
      const metrics = await page.evaluate((vw) => {
        const noOverflow = document.documentElement.scrollWidth <= window.innerWidth + 1;
        const firstTab = document.querySelector('[role="tab"]');
        const tabHeight = firstTab ? firstTab.getBoundingClientRect().height : 44;
        return { noOverflow, tabHeight, vw };
      }, width);
      assert.equal(metrics.noOverflow, true, `Zero horizontal overflow expected at ${width}px`);
      if (width < 640) {
        assert.ok(metrics.tabHeight >= 44, `Mobile touch target expected >= 44px at ${width}px, got ${metrics.tabHeight}`);
      }
    }

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    const unexpectedHttp = badHttpResponses.filter(
      (x) => !x.includes('/api/auth/me') && !x.includes('supabase.co/auth/v1/token'),
    );
    if (unexpectedHttp.length > 0) {
      const topApi = Array.from(apiCounts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 12);
      console.error('Top API call counts before HTTP failure:', topApi);
    }
    assert.deepEqual(unexpectedHttp, [], `Unexpected app HTTP errors: ${unexpectedHttp.join('; ')}`);
    const nonAuthConsole = consoleErrors.filter(
      (c) => !c.includes('401 (Unauthorized)') && !c.includes('400 ()'),
    );
    assert.deepEqual(nonAuthConsole, [], `Unexpected console errors: ${nonAuthConsole.join('; ')}`);
    await ctx.close();
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
