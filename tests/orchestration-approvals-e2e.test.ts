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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-orch-e2e-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'orch-e2e-cookie-secret-32chars!!';

const CHROME_PATH =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR =
  path.resolve('C:\\Users\\LAPTOP WORLD\\.gemini\\antigravity\\brain\\942712bc-d466-492d-8c5f-24a80f86d4ca\\orchestration_phase4');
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
const { createConversationApproval } = await import('../server/lib/chat/approval-service.ts');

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
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  const body = (await res.json()) as any;
  const userId = body.user.id as string;
  db.prepare(
    `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
  ).run(userId);
  return { userId, cookie, email };
}

test('Phase 4 Approvals Chromium E2E: Journey 5 hash-bound approval prompt, keyboard shortcut 1, persistence after reload', async () => {
  assert.ok(fs.existsSync(CHROME_PATH));
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')));

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  const stamp = Date.now();
  const user = await signupVerifiedUser(baseUrl, `orche2e-${stamp}@framora.test`, 'OrchE2E!2026', 'Orch E2E');
  const projRes = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Cookie: user.cookie },
    body: JSON.stringify({ title: 'Approval Journey', aspectRatio: '9:16' }),
  });
  const projBody = (await projRes.json()) as any;
  const projectId = projBody.project.id as string;
  const convId = projBody.project.defaultConversationId as string;

  const msgId = uid('msg');
  const approvalId = `apr_e2e_${stamp}`;
  const artId = `art_apr_e2e_${stamp}`;
  const ts = new Date().toISOString();
  const approvalGate = {
    schemaVersion: 1,
    id: artId,
    type: 'approval_gate',
    revision: 1,
    status: 'needs_input',
    title: 'Render final cut',
    payload: {
      approvalId,
      actionSummary: 'Start cloud render of Rev 4 (1080x1920 MP4, -14 LUFS).',
      scope: 'Project: Approval Journey',
      costEstimateLabel: '12 credits (estimate)',
      revisionId: 'rev_4',
      contentHash: 'cafebabe87654321',
      status: 'pending',
      options: [
        { key: '1', id: 'approve', label: 'Approve', effect: 'Runs render for Rev 4' },
        { key: '2', id: 'reject', label: 'Reject', effect: 'Cancels without rendering' },
      ],
    },
  };
  db.prepare(
    `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, structured_parts, parts, created_at, status, finalized_at)
     VALUES (?, ?, ?, 'assistant', 'Review before rendering:', '{}'::jsonb, ?, '[]'::jsonb, ?, 'sent', ?)`,
  ).run(msgId, convId, user.userId, JSON.stringify({ generativeArtifacts: [approvalGate] }), ts, ts);

  createConversationApproval(convId, user.userId, {
    id: approvalId,
    messageId: msgId,
    artifactId: artId,
    projectId,
    title: 'Render final cut',
    actionSummary: 'Start cloud render of Rev 4 (1080x1920 MP4, -14 LUFS).',
    scope: 'Project: Approval Journey',
    costEstimateLabel: '12 credits (estimate)',
    boundRevisionId: 'rev_4',
    boundContentHash: 'cafebabe87654321',
    expiresInSec: 900,
  });

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  try {
    const [cookieName, cookieVal] = user.cookie.split('=');
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addCookies([{ name: cookieName, value: cookieVal, url: baseUrl, httpOnly: true, sameSite: 'Lax' }]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(`${baseUrl}/legacy-ui`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 15_000 });

    const card = page.locator('[data-testid="chat-inline-approval"]');
    await card.waitFor({ timeout: 10_000 });
    const text = await card.innerText();
    assert.ok(text.includes('rev_4'));
    assert.ok(text.includes('cafebabe8765'));
    assert.ok(text.includes('12 credits (estimate)'));
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'approval-pending-1440x900.png'), fullPage: false });

    // Approve via keyboard shortcut '1'
    await card.focus();
    await page.keyboard.press('1');

    // Card resolves & collapses to summary chip
    await page.locator('[data-testid="artifact-collapsed-chip-approval_gate"]').waitFor({ timeout: 10_000 });
    const chipText = await page.locator('[data-testid="artifact-collapsed-chip-approval_gate"]').innerText();
    assert.match(chipText, /Approved: Render final cut/i);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'approval-collapsed-1440x900.png'), fullPage: false });

    // Reload -> persisted approved/collapsed state stays intact
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="artifact-collapsed-chip-approval_gate"]').waitFor({ timeout: 10_000 });

    const dbRow = db.prepare(`SELECT status, decided_by_actor_kind FROM conversation_approvals WHERE id = ?`).get(approvalId) as any;
    assert.equal(dbRow.status, 'approved');
    assert.equal(dbRow.decided_by_actor_kind, 'user');

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
  } finally {
    await browser.close();
    server.close();
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
