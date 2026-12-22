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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-greeting-e2e-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'greeting-e2e-cookie-secret-32chars!';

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

test('Empty-State Small Greeting Consistency Across Create, Edit & Reverse + Responsive Viewports + Shortcuts', async () => {
  assert.ok(fs.existsSync(CHROME_PATH), `Chrome executable required at ${CHROME_PATH}`);
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'dist/index.html must be built first');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  const stamp = Date.now();
  const user = await signupVerifiedUser(
    baseUrl,
    `greeting-${stamp}@framora.test`,
    'GreetingPass!2026',
    'Rohan Sharma',
  );

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const badHttpResponses: string[] = [];

  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        badHttpResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    await page.goto(`${baseUrl}/signin`, { waitUntil: 'networkidle' });
    await page.getByLabel('Email', { exact: true }).fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill('GreetingPass!2026');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/legacy-ui');
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 25_000 });

    const assertNoLegacyHeadingOrCards = async (modeLabel: string) => {
      assert.equal(await page.getByText('What should we animate today?').count(), 0, `${modeLabel}: old heading must not render`);
      assert.equal(await page.getByText(/FRAMORA directs scene pacing/i).count(), 0, `${modeLabel}: old description must not render`);
      assert.equal(await page.getByTestId('empty-state-content').count(), 0, `${modeLabel}: legacy empty-state container must not render`);
      assert.equal(await page.getByText('Create a video production').count(), 0, `${modeLabel}: suggestion card 1 must not render`);
      assert.equal(await page.getByText('Edit footage on timeline').count(), 0, `${modeLabel}: suggestion card 2 must not render`);
      assert.equal(await page.getByText('Reverse-engineer a style').count(), 0, `${modeLabel}: suggestion card 3 must not render`);
      assert.equal(await page.getByText('Review storyboard & QA').count(), 0, `${modeLabel}: suggestion card 4 must not render`);
    };

    const measureGreetingAndComposer = async () => {
      return await page.evaluate(() => {
        const heading = document.querySelector('[data-testid="new-chat-greeting"]') as HTMLElement | null;
        const container = heading?.parentElement as HTMLElement | null;
        const img = container?.querySelector('img[src="/framora-icon.svg"]') as HTMLElement | null;
        const composer = document.querySelector('[data-testid="composer-dock-wrapper"]') as HTMLElement | null;
        if (!heading || !container || !img || !composer) return null;
        const hr = heading.getBoundingClientRect();
        const cr = container.getBoundingClientRect();
        const ir = img.getBoundingClientRect();
        const dr = composer.getBoundingClientRect();
        const style = window.getComputedStyle(heading);
        return {
          text: heading.textContent?.trim() || '',
          fontSize: parseFloat(style.fontSize),
          lineHeight: parseFloat(style.lineHeight),
          logoWidth: ir.width,
          logoHeight: ir.height,
          headingRect: { top: hr.top, bottom: hr.bottom, left: hr.left, width: hr.width, height: hr.height },
          gapToComposer: dr.top - hr.bottom,
          containerBottomGap: dr.top - cr.bottom,
          composerDocked: composer.getAttribute('data-composer-docked'),
          composerRect: { top: dr.top, bottom: dr.bottom, left: dr.left, width: dr.width, height: dr.height },
          noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
        };
      });
    };

    // 1. Create Mode initial empty screen
    await page.getByTestId('new-chat-greeting').waitFor({ timeout: 5_000 });
    await assertNoLegacyHeadingOrCards('create');
    assert.equal(await page.getByTestId('recent-videos-section').count(), 1, 'Recent videos must remain shown in Create mode');
    const createMetrics = await measureGreetingAndComposer();
    assert.ok(createMetrics, 'Expected greeting & composer measurements in Create mode');
    assert.match(createMetrics.text, /^(Morning|Afternoon|Evening), Rohan$/, `Expected local time + real first name, got "${createMetrics.text}"`);
    assert.ok(!createMetrics.text.includes('ANKIT'), 'Greeting must NOT hardcode ANKIT');
    assert.equal(createMetrics.composerDocked, 'false');
    assert.ok(createMetrics.logoWidth >= 24 && createMetrics.logoWidth <= 28, `Expected small ~26px F icon, got ${createMetrics.logoWidth}`);
    assert.ok(createMetrics.gapToComposer >= 14 && createMetrics.gapToComposer <= 32, `Expected ~16-24px spacing to prompt box, got ${createMetrics.gapToComposer}`);

    // 2. Switch to Edit Mode -> greeting stays identical and in identical position; Recent videos hidden
    await page.getByTestId('composer-mode-option-edit').click();
    await page.waitForTimeout(100);
    await assertNoLegacyHeadingOrCards('edit');
    assert.equal(await page.getByTestId('recent-videos-section').count(), 0, 'Recent videos must stay hidden in Edit mode');
    const editMetrics = await measureGreetingAndComposer();
    assert.ok(editMetrics);
    assert.equal(editMetrics.text, createMetrics.text);
    assert.equal(editMetrics.composerDocked, 'false');
    assert.ok(
      Math.abs(editMetrics.headingRect.top - createMetrics.headingRect.top) <= 2 &&
        Math.abs(editMetrics.headingRect.left - createMetrics.headingRect.left) <= 2 &&
        Math.abs(editMetrics.composerRect.top - createMetrics.composerRect.top) <= 2,
      `Switching to Edit moved greeting/composer (${JSON.stringify({ createMetrics, editMetrics })})`,
    );
    const editPlaceholder = await page.getByTestId('composer-textarea').getAttribute('placeholder');
    assert.ok(editPlaceholder && !editPlaceholder.includes('FRAMORA to do'), `Expected Edit placeholder, got "${editPlaceholder}"`);

    // 3. Switch to Reverse Mode -> greeting stays identical and in identical position; Recent videos hidden
    await page.getByTestId('composer-mode-option-reverse_engineering').click();
    await page.waitForTimeout(100);
    await assertNoLegacyHeadingOrCards('reverse_engineering');
    assert.equal(await page.getByTestId('recent-videos-section').count(), 0, 'Recent videos must stay hidden in Reverse mode');
    const reverseMetrics = await measureGreetingAndComposer();
    assert.ok(reverseMetrics);
    assert.equal(reverseMetrics.text, createMetrics.text);
    assert.equal(reverseMetrics.composerDocked, 'false');
    assert.ok(
      Math.abs(reverseMetrics.headingRect.top - createMetrics.headingRect.top) <= 2 &&
        Math.abs(reverseMetrics.headingRect.left - createMetrics.headingRect.left) <= 2 &&
        Math.abs(reverseMetrics.composerRect.top - createMetrics.composerRect.top) <= 2,
      `Switching to Reverse moved greeting/composer (${JSON.stringify({ createMetrics, reverseMetrics })})`,
    );
    const revPlaceholder = await page.getByTestId('composer-textarea').getAttribute('placeholder');
    assert.ok(revPlaceholder && revPlaceholder.toLowerCase().includes('reference'), `Expected Reverse placeholder, got "${revPlaceholder}"`);

    // 4. Test all 7 required responsive viewports in Create, Edit & Reverse
    const viewports = [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
      { width: 1024, height: 640 },
      { width: 768, height: 600 },
      { width: 390, height: 844 },
      { width: 360, height: 640 },
      { width: 1280, height: 500 },
    ];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(80);
      for (const modeId of ['create', 'edit', 'reverse_engineering'] as const) {
        await page.getByTestId(`composer-mode-option-${modeId}`).click();
        await page.waitForTimeout(50);
        const m = await measureGreetingAndComposer();
        assert.ok(m, `Missing greeting metrics at ${vp.width}x${vp.height} in ${modeId}`);
        assert.equal(m.noHorizontalOverflow, true, `Horizontal overflow at ${vp.width}x${vp.height} in ${modeId}`);
        assert.ok(m.headingRect.height <= m.lineHeight * 1.45, `Greeting wrapped unexpectedly at ${vp.width}x${vp.height} (${m.headingRect.height} vs lineHeight ${m.lineHeight})`);
        assert.ok(m.headingRect.bottom <= m.composerRect.top, `Greeting overlapped composer at ${vp.width}x${vp.height}`);
        assert.ok(m.gapToComposer >= 14, `Expected >=14px gap to composer at ${vp.width}x${vp.height}, got ${m.gapToComposer}`);
        assert.ok(m.headingRect.top >= 0, `Greeting clipped at top at ${vp.width}x${vp.height}`);
      }
    }

    // Return to desktop 1280x800, switch to Create, send first message -> prompt docks cleanly
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByTestId('composer-mode-option-create').click();
    await page.getByTestId('composer-textarea').fill('Plan a short motion promo about clean design.');
    const sendPromise = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
    await page.getByTestId('composer-submit-btn').click();
    assert.equal((await sendPromise).status(), 201);
    assert.equal(await page.getByTestId('composer-dock-wrapper').getAttribute('data-composer-docked'), 'true');
    assert.equal(await page.getByTestId('new-chat-greeting').count(), 0);

    // Click "+ New chat" -> returns to centered empty state with small greeting
    await page.getByTestId('sidebar-new-chat-btn').click();
    await page.getByTestId('new-chat-greeting').waitFor({ timeout: 5_000 });
    assert.equal(await page.getByTestId('composer-dock-wrapper').getAttribute('data-composer-docked'), 'false');

    // Send another message cleanly -> then use Cmd/Ctrl+K shortcut to open New chat home
    await page.getByTestId('composer-textarea').fill('Second thread prompt for shortcut test.');
    const send2Promise = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
    await page.getByTestId('composer-submit-btn').click();
    assert.equal((await send2Promise).status(), 201);
    assert.equal(await page.getByTestId('composer-dock-wrapper').getAttribute('data-composer-docked'), 'true');

    await page.keyboard.press('Control+k');
    await page.getByTestId('new-chat-greeting').waitFor({ timeout: 5_000 });
    assert.equal(await page.getByTestId('composer-dock-wrapper').getAttribute('data-composer-docked'), 'false');
    await assertNoLegacyHeadingOrCards('after-ctrl-k');

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    const unexpectedHttp = badHttpResponses.filter(
      (x) => !x.includes('/api/auth/me') && !x.includes('supabase.co/auth/v1/token'),
    );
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
