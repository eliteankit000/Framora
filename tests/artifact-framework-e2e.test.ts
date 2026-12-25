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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-art-e2e-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'art-e2e-cookie-secret-32chars!!!';

const CHROME_PATH =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR =
  path.resolve('C:\\Users\\LAPTOP WORLD\\.gemini\\antigravity\\brain\\942712bc-d466-492d-8c5f-24a80f86d4ca\\artifact_framework_phase2');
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
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  const body = (await res.json()) as any;
  const userId = body.user.id as string;
  db.prepare(
    `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
  ).run(userId);
  return { userId, cookie, email };
}

test('Phase 2 Artifact Framework Chromium E2E: keyboard selection, persistent chips, send + collapse-to-summary, re-expand, and stale send block', async () => {
  assert.ok(fs.existsSync(CHROME_PATH));
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')));

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  const stamp = Date.now();
  const user = await signupVerifiedUser(baseUrl, `arte2e-${stamp}@framora.test`, 'ArtE2E!2026', 'Art E2E');
  const projRes = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Cookie: user.cookie },
    body: JSON.stringify({ title: 'Selection Journey', aspectRatio: '9:16' }),
  });
  const projBody = (await projRes.json()) as any;
  const convId = projBody.project.defaultConversationId as string;

  const artMsgId = uid('msg');
  const optionPicker = {
    schemaVersion: 1,
    id: 'opt_e2e_ideas',
    type: 'option_picker',
    revision: 1,
    status: 'ready',
    title: 'Choose launch concepts',
    defaultOpen: true,
    payload: {
      itemType: 'idea',
      multiSelect: true,
      promptHint: 'Pick 1 or more concepts, then tell me how to combine them.',
      options: [
        { id: 'idea_1', label: 'Idea 1 — Kinetic Hook', description: 'Fast punchy typography intro' },
        { id: 'idea_2', label: 'Idea 2 — Founder Story', description: 'Warm narrative opening' },
        { id: 'idea_3', label: 'Idea 3 — Product Split', description: 'Side-by-side before/after' },
        { id: 'idea_4', label: 'Idea 4 — Metric Reveal', description: 'Animated counter payoff' },
        { id: 'idea_5', label: 'Idea 5 — Customer Quote', description: 'Short testimonial card' },
      ],
    },
  };
  const ts = new Date().toISOString();
  db.prepare(
    `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, structured_parts, parts, created_at, status, finalized_at)
     VALUES (?, ?, ?, 'assistant', 'Here are 5 launch concepts to choose from:', '{}'::jsonb, ?, '[]'::jsonb, ?, 'sent', ?)`,
  ).run(artMsgId, convId, user.userId, JSON.stringify({ generativeArtifacts: [optionPicker] }), ts, ts);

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

    const listbox = page.locator('[data-testid="selection-listbox-opt_e2e_ideas"]');
    await listbox.waitFor({ timeout: 10_000 });

    // Confirm zero uploads/inputs inside option_picker artifact
    assert.equal(await page.locator('[data-testid="generative-artifact-option_picker"] input').count(), 0);
    assert.equal(await page.locator('[data-testid="generative-artifact-option_picker"] textarea').count(), 0);

    // Keyboard selection: focus listbox, ArrowDown -> Space (idea_2), Shift+ArrowDown (extends to idea_3)
    await listbox.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    await page.keyboard.press('Shift+ArrowDown');

    const chip = page.locator('[data-testid="composer-selection-chip"]');
    await chip.waitFor({ timeout: 5_000 });
    assert.equal(await chip.getAttribute('data-stale'), 'false');
    assert.match(await chip.innerText(), /2 ideas/);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'artifact-selection-1440x900.png'), fullPage: false });

    // Reload page -> verify selection chip persists across reload!
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="composer-selection-chip"]').waitFor({ timeout: 10_000 });
    assert.match(await page.locator('[data-testid="composer-selection-chip"]').innerText(), /2 ideas/);

    // Send "combine these" -> artifact collapses to one-line summary chip & user msg shows read-only Ref chip
    const textarea = page.locator('[data-testid="composer-textarea"]');
    await textarea.click();
    await textarea.fill('combine these');
    await page.keyboard.press('Enter');

    await page.locator('[data-testid="user-msg-selection-ref"]').first().waitFor({ timeout: 10_000 });
    await page.locator('[data-testid="artifact-collapsed-chip-option_picker"]').waitFor({ timeout: 10_000 });
    assert.equal(await page.locator('[data-testid="composer-selection-chip"]').count(), 0);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'artifact-collapsed-1440x900.png'), fullPage: false });

    // Re-expand collapsed summary chip
    await page.locator('[data-testid="artifact-collapsed-chip-option_picker"] button').click();
    await page.locator('[data-testid="selection-listbox-opt_e2e_ideas"]').waitFor({ timeout: 5_000 });

    // Seed a stale selection (rev 1 vs bumped rev 2) -> reload -> chip shows Stale & blocks Send
    db.prepare(`UPDATE conversation_messages SET structured_parts = ? WHERE id = ?`).run(
      JSON.stringify({ generativeArtifacts: [{ ...optionPicker, revision: 2, status: 'updated' }] }),
      artMsgId,
    );
    db.prepare(
      `INSERT INTO conversation_selections (id, conversation_id, user_id, source_artifact_id, source_artifact_revision, item_type, item_ids, ranges, label, status, created_at, updated_at)
       VALUES (?, ?, ?, 'opt_e2e_ideas', 1, 'idea', '["idea_1"]'::jsonb, '[]'::jsonb, 'Idea 1', 'active', ?, ?)`,
    ).run(uid('sel'), convId, user.userId, ts, ts);

    await page.reload({ waitUntil: 'domcontentloaded' });
    const staleChip = page.locator('[data-testid="composer-selection-chip"][data-stale="true"]');
    await staleChip.waitFor({ timeout: 10_000 });
    await page.locator('[data-testid="composer-textarea"]').fill('try sending with stale');
    assert.equal(
      await page.locator('[data-testid="composer-submit-btn"]').getAttribute('data-send-state'),
      'disabled',
    );
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'artifact-stale-1440x900.png'), fullPage: false });

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
  } finally {
    await browser.close();
    server.close();
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
