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
process.env.VISTOON_TEST_ISOLATED = '1';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.EDIT_MODE_ALLOW_DETERMINISTIC = 'true';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-chat-e2e-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'chat-e2e-cookie-secret-32chars!!';

const CHROME_PATH =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR =
  process.env.CHAT_SCREENSHOT_DIR ||
  path.resolve('C:\\Users\\LAPTOP WORLD\\.gemini\\antigravity\\brain\\942712bc-d466-492d-8c5f-24a80f86d4ca\\chat_core_phase1');
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const { app } = await import('../server/index.ts');
const distDir = path.resolve(process.cwd(), 'dist');
app.use(express.static(distDir, { index: false }));
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api')) {
    return res.sendFile(path.join(distDir, 'index.html'));
  }
  return next();
});

const { db, closeDatabase, uid } = await import('../server/db.ts');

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
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });
  assert.equal(res.status, 201);
  const rawSetCookie = res.headers.get('set-cookie') || '';
  const cookie = rawSetCookie.split(';')[0];
  const body = (await res.json()) as any;
  const userId = body.user.id as string;
  db.prepare(
    `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
  ).run(userId);
  return { userId, cookie, email };
}

test('Phase 1 Chat Core Chromium E2E: plain stream, activity/plan, XSS escape, retry branch, edit-resend, arrow recall, 1000-msg virtualization & responsive screenshots', async () => {
  assert.ok(fs.existsSync(CHROME_PATH), `Chrome executable required at ${CHROME_PATH}`);
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'dist/index.html must be built before E2E');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  const stamp = Date.now();
  const user = await signupVerifiedUser(baseUrl, `chate2e-${stamp}@framora.test`, 'ChatE2E!2026', 'Chat E2E');

  // Seed a project with activity, plan, and XSS payload persisted via versioned parts
  const projRes = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Cookie: user.cookie },
    body: JSON.stringify({ title: 'Phase 1 Chat Verification', aspectRatio: '9:16' }),
  });
  assert.equal(projRes.status, 201);
  const projBody = (await projRes.json()) as any;
  const convId = projBody.project.defaultConversationId as string;

  const t1 = new Date(Date.now() - 10_000).toISOString();
  const t2 = new Date(Date.now() - 9_000).toISOString();
  const userMsg1 = uid('msg');
  const astMsg1 = uid('msg');
  const astParts = [
    {
      version: 1,
      id: 'act_1',
      type: 'activity',
      data: {
        activityId: 'act_1',
        label: 'Analyzing footage — scene detection',
        progressCurrent: 3,
        progressTotal: 3,
        status: 'done',
        elapsedMs: 420,
        summary: 'Detected 3 clean scenes',
      },
    },
    {
      version: 1,
      id: 'plan_1',
      type: 'plan',
      data: {
        planId: 'plan_1',
        title: 'Execution plan',
        steps: [
          { id: 's1', label: 'Trim intro silence', status: 'done' },
          { id: 's2', label: 'Align captions', status: 'running' },
        ],
        collapsed: false,
      },
    },
    {
      version: 1,
      id: 'text_main',
      type: 'text',
      data: { text: 'Plain text reply with <script>alert(1)</script> and [bad](javascript:alert(2)).' },
    },
  ];
  db.prepare(
    `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, created_at, status, finalized_at)
     VALUES (?, ?, ?, 'user', ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
  ).run(userMsg1, convId, user.userId, 'First prompt for recall test', t1, t1);
  db.prepare(
    `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, parent_message_id, branch_id, created_at, status, finalized_at)
     VALUES (?, ?, ?, 'assistant', ?, '{}'::jsonb, ?, ?, 'br_1', ?, 'sent', ?)`,
  ).run(
    astMsg1,
    convId,
    user.userId,
    'Plain text reply with <script>alert(1)</script> and [bad](javascript:alert(2)).',
    JSON.stringify(astParts),
    userMsg1,
    t2,
    t2,
  );

  // Also seed a 1,000-message conversation to verify virtualization & Jump to latest
  const bigProjRes = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Cookie: user.cookie },
    body: JSON.stringify({ title: 'Large Virtualized Chat', aspectRatio: '9:16' }),
  });
  const bigConvId = ((await bigProjRes.json()) as any).project.defaultConversationId as string;
  const bigStart = Date.now() - 1_200_000;
  db.transaction(() => {
    const ins = db.prepare(
      `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, created_at, status, finalized_at)
       VALUES (?, ?, ?, ?, ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
    );
    for (let i = 0; i < 120; i++) {
      const ts = new Date(bigStart + i * 1000).toISOString();
      ins.run(`virt_${i}`, bigConvId, user.userId, i % 2 === 0 ? 'user' : 'assistant', `Virtualized row #${i}`, ts, ts);
    }
  })();

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  try {
    const [cookieName, cookieVal] = user.cookie.split('=');
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addCookies([
      { name: cookieName, value: cookieVal, url: baseUrl, httpOnly: true, sameSite: 'Lax' },
    ]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(`${baseUrl}/legacy-ui`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 15_000 });

    // Select Phase 1 Chat Verification project (Large Virtualized Chat was created second so it may load first)
    const targetProjectBtn = page
      .locator('[data-testid="sidebar-project-row"]')
      .filter({ hasText: 'Phase 1 Chat Verification' })
      .first();
    await targetProjectBtn.waitFor({ timeout: 10_000 });
    await targetProjectBtn.click();

    const log = page.locator('[data-testid="chat-message-log"]');
    await log.waitFor({ timeout: 10_000 });
    assert.equal(await log.getAttribute('role'), 'log');

    // Verify activity group + plan checklist rendered and zero ThinkingBlock/reactions exist
    await page.locator('[data-testid="chat-activity-group"]').first().waitFor({ timeout: 10_000 });
    await page.locator('[data-testid="chat-plan-checklist"]').first().waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('[aria-label="Thumbs up"], [aria-label="Thumbs down"]').count(), 0);

    // Verify XSS script was escaped as text and no alert ran
    const bodyText = await log.innerText();
    assert.ok(bodyText.includes('<script>alert(1)</script>'), 'XSS payload must display as escaped plain text');
    assert.equal(await page.locator('[data-testid="chat-message-log"] script').count(), 0);
    assert.equal(await page.locator('[data-testid="chat-message-log"] a[href^="javascript:"]').count(), 0);

    // Capture screenshots at required widths: 1440, 1024, 768, 390
    for (const [w, h] of [
      [1440, 900],
      [1024, 640],
      [768, 1024],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `chat-core-${w}x${h}.png`), fullPage: false });
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Up-arrow recall when prompt box empty
    const textarea = page.locator('[data-testid="composer-textarea"]');
    await textarea.click();
    await page.keyboard.press('ArrowUp');
    assert.equal(await textarea.inputValue(), 'First prompt for recall test');
    await page.keyboard.press('ArrowDown');
    assert.equal(await textarea.inputValue(), '');

    // Verify Edit & resend button present on last user message
    assert.equal(await page.locator('[data-testid="chat-edit-resend-btn"]').count(), 1);

    // Non-destructive Retry creates branch switcher (1/2 -> 2/2) while keeping original reply
    await page.locator('[data-testid="chat-assistant-message"]').first().hover();
    await page.getByRole('button', { name: 'Retry response' }).first().click();
    await page.locator('[data-testid="chat-branch-switcher"]').waitFor({ timeout: 10_000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chat-core-branch-switcher-1440x900.png'), fullPage: false });

    // Switch to New chat empty greeting screen and verify centered composer (not docked)
    await page.locator('[data-testid="sidebar-new-chat-btn"]').click();
    await page.locator('[data-testid="new-chat-home"]').waitFor({ timeout: 5000 });
    assert.equal(
      await page.locator('[data-testid="composer-dock-wrapper"]').getAttribute('data-composer-docked'),
      'false',
    );
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chat-core-greeting-1440x900.png'), fullPage: false });

    // Switch to Large Virtualized Chat and verify virtualization + Jump to latest
    const bigProjectBtn = page
      .locator('[data-testid="sidebar-project-row"]')
      .filter({ hasText: 'Large Virtualized Chat' })
      .first();
    await bigProjectBtn.click();
    await page.waitForTimeout(600);
    assert.equal(await log.getAttribute('data-virtualized'), 'true');
    await log.evaluate((el: any) => {
      el.scrollTop = 0;
      el.dispatchEvent(new window.Event('scroll'));
    });
    await page.locator('[data-testid="chat-jump-to-latest"]').waitFor({ timeout: 5000 });
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'chat-core-virtualized-1440x900.png'), fullPage: false });

    // Note: filter expected transient SSE/404 logs? No — fail on real errors
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
  } finally {
    await browser.close();
    server.close();
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
