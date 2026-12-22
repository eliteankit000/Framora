declare const window: any;
declare const document: any;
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
  process.env.VISTOON_COOKIE_SECRET || 'prompt-box-unlock-modes-secret-32c!!';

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

test('Prompt Box mode unlock API + kill-switch/prod guard + Chromium E2E unlock flow', { timeout: 120_000 }, async () => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  const pageErrors: string[] = [];

  try {
    // 1. Unauthenticated requests rejected fail-closed
    const anonUnlock = await fetch(`${baseUrl}/api/composer/modes/unlock`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ modes: ['create', 'edit'] }),
    });
    assert.equal(anonUnlock.status, 401);

    // 2. Signed-up user starts with Create & Edit locked (`authorized: false, canUnlockInWorkspace: true`)
    const email = `unlock-flow-${Date.now()}@framora.test`;
    const password = 'UnlockModes!2026';
    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, displayName: 'Mode Unlocker' }),
    });
    assert.equal(signup.status, 201);
    const cookie = (signup.headers.get('set-cookie') || '').split(';')[0];
    const { user } = (await signup.json()) as any;
    db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(user.id);

    const apiUserEmail = `unlock-api-${Date.now()}@framora.test`;
    const signupApi = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: apiUserEmail, password, displayName: 'API Unlocker' }),
    });
    assert.equal(signupApi.status, 201);
    const apiCookie = (signupApi.headers.get('set-cookie') || '').split(';')[0];
    const { user: apiUser } = (await signupApi.json()) as any;
    db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(apiUser.id);

    const preCreateCaps = await (
      await fetch(`${baseUrl}/api/create/capabilities`, { headers: { cookie: apiCookie } })
    ).json() as any;
    assert.equal(preCreateCaps.authorized, false);
    assert.equal(preCreateCaps.canUnlockInWorkspace, true);

    // Non-admin cannot invoke public_release scope
    const forbiddenPublicScope = await fetch(`${baseUrl}/api/composer/modes/unlock`, {
      method: 'POST',
      headers: { cookie: apiCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ modes: ['create'], scope: 'public_release', confirmReleaseApproval: true }),
    });
    assert.equal(forbiddenPublicScope.status, 403);
    assert.equal(((await forbiddenPublicScope.json()) as any).code, 'ADMIN_REQUIRED');

    // Production guard blocks non-admin self-unlock
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const prodDenied = await fetch(`${baseUrl}/api/composer/modes/unlock`, {
        method: 'POST',
        headers: { cookie: apiCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ modes: ['create'] }),
      });
      assert.equal(prodDenied.status, 403);
      assert.equal(((await prodDenied.json()) as any).code, 'INTERNAL_RELEASE_REQUIRED');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }

    // Kill switch blocks unlock cleanly
    db.prepare(`UPDATE settings SET value = 'true' WHERE key = 'create_mode_kill_switch'`).run();
    try {
      const ksCaps = await (
        await fetch(`${baseUrl}/api/create/capabilities`, { headers: { cookie: apiCookie } })
      ).json() as any;
      assert.equal(ksCaps.killSwitchActive, true);
      assert.equal(ksCaps.canUnlockInWorkspace, false);

      const ksUnlock = await fetch(`${baseUrl}/api/composer/modes/unlock`, {
        method: 'POST',
        headers: { cookie: apiCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ modes: ['create'] }),
      });
      assert.equal(ksUnlock.status, 403);
      assert.equal(((await ksUnlock.json()) as any).code, 'MODE_KILL_SWITCH_ACTIVE');
    } finally {
      db.prepare(`UPDATE settings SET value = 'false' WHERE key = 'create_mode_kill_switch'`).run();
    }

    // API unlock grants scoped entitlements without changing role or internal_tester
    const okUnlock = await fetch(`${baseUrl}/api/composer/modes/unlock`, {
      method: 'POST',
      headers: { cookie: apiCookie, 'content-type': 'application/json' },
      body: JSON.stringify({ modes: ['create', 'edit'] }),
    });
    assert.equal(okUnlock.status, 200);
    const unlockJson = (await okUnlock.json()) as any;
    assert.equal(unlockJson.ok, true);
    assert.equal(unlockJson.create.authorized, true);
    assert.equal(unlockJson.edit.authorized, true);
    const apiRow = db.prepare(`SELECT role, internal_tester FROM users WHERE id = ?`).get(apiUser.id) as any;
    assert.equal(apiRow.role, 'user');
    assert.equal(Boolean(apiRow.internal_tester), false);

    // 3. Chromium E2E: unlock remaining two modes (Create & Edit) directly from Prompt Box ("Workspace mode")
    if (fs.existsSync(CHROME_PATH) && fs.existsSync(path.join(distDir, 'index.html'))) {
      browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => pageErrors.push(e.message));

      await page.goto(`${baseUrl}/signin`, { waitUntil: 'networkidle' });
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForURL('**/legacy-ui');

      await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });

      // Compact below-composer mode selector replaces obsolete panel switcher
      await page.getByTestId('composer-mode-selector').waitFor({ timeout: 5_000 });
      assert.equal(await page.getByTestId('workspace-panel-switcher').count(), 0);

      // Type prompt draft before unlocking to confirm preservation
      const textarea = page.getByTestId('composer-textarea');
      await textarea.fill('Preserve my prompt draft across unlocking Create & Edit');

      // Open Account menu -> click Enable Create & Edit capabilities
      await page.getByTestId('topbar-account-menu-btn').click();
      const unlockBtn = page.getByTestId('account-unlock-modes-btn');
      await unlockBtn.waitFor({ timeout: 5_000 });
      const unlockRespPromise = page.waitForResponse(
        (r) => r.url().includes('/api/composer/modes/unlock') && r.request().method() === 'POST',
      );
      await unlockBtn.click();
      const unlockResp = await unlockRespPromise;
      assert.equal(unlockResp.status(), 200);

      // Prompt draft stays intact & Account menu unlock button disappears once unlocked
      assert.equal(await textarea.inputValue(), 'Preserve my prompt draft across unlocking Create & Edit');
      await page.getByTestId('topbar-account-menu-btn').click();
      assert.equal(await page.getByTestId('account-unlock-modes-btn').count(), 0);
      await page.getByTestId('topbar-account-menu-btn').click();

      // Send natural-language Create script request -> SCRIPT_EDITOR artifact renders inline
      const msgPromise = page.waitForResponse((r) => r.url().includes('/messages') && r.request().method() === 'POST');
      await textarea.press('Enter');
      assert.equal((await msgPromise).status(), 201);
      await page.getByTestId('composer-structured-results').last().waitFor({ timeout: 10_000 });

      assert.deepEqual(pageErrors, []);
      await ctx.close();
    }
    void cookie;
  } finally {
    if (browser) await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
  }
});
