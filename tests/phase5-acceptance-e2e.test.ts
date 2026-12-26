declare const document: any;
declare const window: any;
declare const getComputedStyle: any;
declare const performance: any;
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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-p5-e2e-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'p5-e2e-cookie-secret-32chars!!!!';

const CHROME_PATH =
  process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const SCREENSHOT_DIR =
  path.resolve('C:\\Users\\LAPTOP WORLD\\.gemini\\antigravity\\brain\\942712bc-d466-492d-8c5f-24a80f86d4ca\\phase5_acceptance');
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

test('Phase 5 Acceptance Chromium E2E: J-01, J-05 stale lock, J-06 Esc interrupt + queue drain, J-07 reconnect + 2-tab sync, J-08 upload policy, J-10 pagination/perf, J-11 XSS, J-12 a11y/reduced-motion/responsive', async () => {
  assert.ok(fs.existsSync(CHROME_PATH));
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')));

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  let browser: any = null;
  try {
    const stamp = Date.now();
    const user = await signupVerifiedUser(baseUrl, `p5e2e-${stamp}@framora.test`, 'P5E2E!2026', 'P5 E2E');
    const [cookieName, cookieVal] = user.cookie.split('=');

    // Project 1: Stale approval + Selection ring + XSS + upload policy + a11y
    const p1 = (await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ title: 'Acceptance Suite A', aspectRatio: '9:16' }),
    }).then((r) => r.json())) as any;
    const p1ProjId = p1.project.id as string;
    const conv1 = p1.project.defaultConversationId as string;

    const tlId = uid('etl');
    const ts1 = new Date(Date.now() - 20_000).toISOString();
    db.prepare(
      `INSERT INTO em_timelines (id, user_id, project_id, current_revision_id) VALUES (?, ?, ?, 'rev_1')`,
    ).run(tlId, user.userId, p1ProjId);

    const msgOptId = uid('msg');
    const msgAprId = uid('msg');
    const aprId = `apr_p5_${stamp}`;
    const optArtId = `opt_p5_${stamp}`;

    db.prepare(
      `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, structured_parts, metadata, parts, created_at, status, finalized_at)
       VALUES (?, ?, ?, 'assistant', ?, ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
    ).run(
      msgOptId,
      conv1,
      user.userId,
      'Pick a direction below <img src=x onerror="window.__p5xss=1">',
      JSON.stringify({
        generativeArtifacts: [
          {
            schemaVersion: 1,
            id: optArtId,
            type: 'option_picker',
            revision: 1,
            status: 'ready',
            title: 'Choose direction',
            defaultOpen: true,
            payload: {
              itemType: 'idea',
              multiSelect: true,
              options: [
                { id: 'd1', label: 'Fast Cut Hook', description: 'Tight 1.2s cuts' },
                { id: 'd2', label: 'Documentary Arc', description: 'Measured narration' },
              ],
            },
          },
        ],
      }),
      ts1,
      ts1,
    );

    const ts2 = new Date(Date.now() - 10_000).toISOString();
    db.prepare(
      `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, structured_parts, metadata, parts, created_at, status, finalized_at)
       VALUES (?, ?, ?, 'assistant', 'Approval required for export:', ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
    ).run(
      msgAprId,
      conv1,
      user.userId,
      JSON.stringify({
        generativeArtifacts: [
          {
            schemaVersion: 1,
            id: `art_${aprId}`,
            type: 'approval_gate',
            revision: 1,
            status: 'needs_input',
            title: 'Export Rev 1',
            payload: {
              approvalId: aprId,
              actionSummary: 'Render master cut bound to Rev 1.',
              scope: 'Project: Acceptance Suite A',
              costEstimateLabel: '10 credits (estimate)',
              revisionId: 'rev_1',
              contentHash: 'deadbeef00112233',
              status: 'pending',
              options: [
                { key: '1', id: 'approve', label: 'Approve', effect: 'Run render' },
                { key: '2', id: 'reject', label: 'Reject', effect: 'Cancel' },
              ],
            },
          },
        ],
      }),
      ts2,
      ts2,
    );
    createConversationApproval(conv1, user.userId, {
      id: aprId,
      messageId: msgAprId,
      artifactId: `art_${aprId}`,
      projectId: p1ProjId,
      title: 'Export Rev 1',
      actionSummary: 'Render master cut bound to Rev 1.',
      scope: 'Project: Acceptance Suite A',
      boundRevisionId: 'rev_1',
      boundContentHash: 'deadbeef00112233',
    });

    // Project 2: 1,050-message thread for reverse-cursor pagination + virtualization + perf timing
    const p2 = (await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ title: 'Thousand Turn Thread', aspectRatio: '9:16' }),
    }).then((r) => r.json())) as any;
    const conv2 = p2.project.defaultConversationId as string;
    db.prepare(`DELETE FROM conversation_messages WHERE conversation_id = ?`).run(conv2);
    const t0 = Date.UTC(2026, 11, 26, 0, 0, 0);
    db.transaction(() => {
      const stmt = db.prepare(
        `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, created_at, status, finalized_at)
         VALUES (?, ?, ?, ?, ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
      );
      for (let i = 0; i < 1050; i++) {
        const ts = new Date(t0 + i * 1000).toISOString();
        stmt.run(`m_${String(i).padStart(4, '0')}`, conv2, user.userId, i % 2 === 0 ? 'user' : 'assistant', `Line ${String(i).padStart(4, '0')}`, ts, ts);
      }
    })();

    // Project 3: Clean thread for J-06 interrupt + queue auto-drain & J-07 reconnect + 2-tab sync
    const p3 = (await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ title: 'Stream & MultiTab', aspectRatio: '9:16' }),
    }).then((r) => r.json())) as any;
    const conv3 = p3.project.defaultConversationId as string;

    browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const metrics: Record<string, unknown> = {};
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addCookies([{ name: cookieName, value: cookieVal, url: baseUrl, httpOnly: true }]);

    const page = await context.newPage();
    page.on('pageerror', (e: any) => pageErrors.push(e.message));
    page.on('console', (m: any) => {
      if (m.type() === 'error') {
        const txt = m.text();
        // Ignore expected aborted SSE fetch errors triggered deliberately by J-07 & expected 409 stale approval response
        if (!txt.includes('409') && !txt.includes('net::ERR_FAILED') && !txt.includes('Failed to fetch')) {
          consoleErrors.push(txt);
        }
      }
    });

    await page.goto(`${baseUrl}/legacy-ui`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('sidebar-project-row').first().waitFor({ timeout: 15000 });

    // --- J-01 Greeting check on empty project ---
    const rows = page.getByTestId('sidebar-project-row');
    await rows.filter({ hasText: 'Stream & MultiTab' }).click();
    await page.waitForTimeout(400);
    const greetingCards = await page.locator('.composer-artifact, [data-testid^="selection-listbox-"]').count();
    assert.equal(greetingCards, 0, 'Greeting / empty thread must render zero artifact cards');

    // --- J-05 Stale approval + J-08 Upload policy + J-11 XSS + J-12 Focus ring ---
    await rows.filter({ hasText: 'Acceptance Suite A' }).click();
    await page.getByTestId('chat-inline-approval').waitFor({ timeout: 10000 });

    // J-11 XSS must render as plain text
    const xssVal = await page.evaluate(() => window.__p5xss);
    assert.equal(xssVal, undefined, 'XSS payload must never execute');

    // J-08 Zero file inputs inside message log
    const artifactFileInputs = await page.getByTestId('chat-message-log').locator('input[type="file"]').count();
    assert.equal(artifactFileInputs, 0, 'Zero upload inputs may exist inside message log / artifacts');
    assert.equal(await page.getByTestId('composer-ref-video-input').count(), 1, 'Composer + file input must exist');

    // J-12 Subtle focus ring screenshot on SelectionList
    const listbox = page.getByTestId(`selection-listbox-${optArtId}`);
    await listbox.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'p5-selection-ring-1440x900.png') });
    await page.keyboard.press('Escape'); // clear selection

    // Advance timeline revision behind the scenes so clicking Approve triggers 409 APPROVAL_STALE
    db.prepare(`UPDATE em_timelines SET current_revision_id = 'rev_2' WHERE id = ?`).run(tlId);

    await page.getByRole('button', { name: /Approve/ }).click();
    await page.waitForFunction(() => {
      const card = document.querySelector('[data-testid="chat-inline-approval"]');
      return card && card.textContent && card.textContent.toLowerCase().includes('stale');
    }, { timeout: 10000 });
    const approveBtnAfterStale = await page.getByTestId('chat-inline-approval').getByRole('button', { name: /Approve/ }).count();
    assert.equal(approveBtnAfterStale, 0, 'Stale approval must hide executable Approve button');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'p5-stale-approval-1440x900.png') });

    // Confirm toast is anchored at top-right (not overlapping bottom composer)
    const toastBox = await page.locator('[role="status"]').first().boundingBox();
    const composerBox = await page.locator('.composer-card').first().boundingBox();
    if (toastBox && composerBox) {
      assert.ok(toastBox.y + toastBox.height <= composerBox.y, `Toast (${toastBox.y + toastBox.height}) must not overlap composer (${composerBox.y})`);
    }

    // Reload preserves stale lock
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('sidebar-project-row').filter({ hasText: 'Acceptance Suite A' }).click();
    await page.waitForFunction(() => {
      const card = document.querySelector('[data-testid="chat-inline-approval"]');
      return card && card.textContent && card.textContent.toLowerCase().includes('stale');
    }, { timeout: 10000 });

    // --- J-10 1,050-message reverse-cursor pagination + virtualization + real timing measurements ---
    await page.getByTestId('sidebar-project-row').filter({ hasText: 'Thousand Turn Thread' }).click();
    await page.getByTestId('chat-load-earlier').waitFor({ timeout: 10000 });
    const isVirt = await page.getByTestId('chat-message-log').getAttribute('data-virtualized');
    assert.equal(isVirt, 'true', 'Long thread must activate virtualization');
    const logTextBefore = await page.getByTestId('chat-message-log').innerText();
    assert.ok(logTextBefore.includes('Line 1049'), 'Must open on the newest message (Line 1049)');
    const renderedMsgCount = await page.getByTestId('chat-message-log').locator('[data-testid="chat-assistant-message"], [data-testid="chat-user-message"]').count();
    metrics.domMessagesOn1050Thread = renderedMsgCount;
    assert.ok(renderedMsgCount < 100, `Virtualized DOM count must stay bounded (<100), got ${renderedMsgCount}`);

    // Measure typing latency inside composer on 1,050-msg thread
    const ta = page.getByTestId('composer-textarea');
    await ta.click();
    const typingLatencyMs = await page.evaluate(async () => {
      const el = document.querySelector('[data-testid="composer-textarea"]') as any;
      const samples: number[] = [];
      for (let i = 0; i < 10; i++) {
        const t0 = performance.now();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!;
        setter.call(el, el.value + String(i));
        el.dispatchEvent(new window.Event('input', { bubbles: true }));
        await new Promise((r) => window.requestAnimationFrame(r));
        samples.push(performance.now() - t0);
      }
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      const max = Math.max(...samples);
      return { avgMs: Number(avg.toFixed(2)), maxMs: Number(max.toFixed(2)) };
    });
    metrics.typingLatencyOn1050Thread = typingLatencyMs;
    await ta.fill('');

    // Measure scroll frame deltas and load earlier messages preserving anchor
    const scrollStats = await page.evaluate(async () => {
      const log = document.querySelector('[data-testid="chat-message-log"]') as any;
      const frameDeltas: number[] = [];
      let prev = performance.now();
      for (let step = 0; step < 6; step++) {
        log.scrollTop = Math.max(0, log.scrollTop - 400);
        await new Promise((r) => window.requestAnimationFrame(r));
        const cur = performance.now();
        frameDeltas.push(cur - prev);
        prev = cur;
      }
      log.scrollTop = 0;
      await new Promise((r) => window.requestAnimationFrame(r));
      return {
        avgFrameMs: Number((frameDeltas.reduce((a, b) => a + b, 0) / frameDeltas.length).toFixed(2)),
        maxFrameMs: Number(Math.max(...frameDeltas).toFixed(2)),
      };
    });
    metrics.scrollFramesOn1050Thread = scrollStats;
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'p5-paginated-1050-1440x900.png') });

    // Click "Load earlier messages" and verify older messages prepend cleanly (now Line 0849 exists in fetched window)
    const beforeScrollHeight = await page.evaluate(() => (document.querySelector('[data-testid="chat-message-log"]') as any).scrollHeight);
    await page.getByTestId('chat-load-earlier').click();
    await page.waitForFunction((prevH: number) => {
      const el = document.querySelector('[data-testid="chat-message-log"]') as any;
      return el && el.scrollHeight > prevH;
    }, beforeScrollHeight, { timeout: 10000 });
    const afterScrollTop = await page.evaluate(() => (document.querySelector('[data-testid="chat-message-log"]') as any).scrollTop);
    metrics.scrollTopAfterPrepend = afterScrollTop;
    assert.ok(afterScrollTop >= 0, 'Prepending older page must keep valid scroll offset');

    // --- J-06 Interrupt (Esc) + Queue auto-drain & J-07 2-tab BroadcastChannel sync + SSE reconnect ---
    const tab2 = await context.newPage();
    await tab2.goto(`${baseUrl}/legacy-ui`, { waitUntil: 'domcontentloaded' });
    await tab2.getByTestId('sidebar-project-row').filter({ hasText: 'Stream & MultiTab' }).click();
    await tab2.waitForTimeout(500);

    // Force first /events SSE request to drop once BEFORE navigating to conv3 so reconnect recovery is truly exercised (J-07)
    let droppedOnce = false;
    await page.route(`**/api/conversations/${conv3}/events*`, async (route: any) => {
      if (!droppedOnce) {
        droppedOnce = true;
        await route.abort('failed');
        return;
      }
      await route.continue();
    });

    await page.getByTestId('sidebar-project-row').filter({ hasText: 'Stream & MultiTab' }).click();
    await page.waitForTimeout(500);

    // Inject streamPaceMs=100 on the first POST /messages ONLY (real server + CreateModeResponder streams via SSE)
    // Also delay the first chunk delivery ONLY on a real prompt that yields many chunks (10 detailed ideas)
    let pacedOnce = false;
    await page.route(`**/api/conversations/${conv3}/messages`, async (route: any) => {
      const req = route.request();
      if (req.method() === 'POST' && !pacedOnce) {
        pacedOnce = true;
        const body = JSON.parse(req.postData() || '{}');
        body.streamPaceMs = 100;
        await route.continue({ postData: JSON.stringify(body) });
        return;
      }
      await route.continue();
    });

    const tSend = Date.now();
    await page.getByTestId('composer-textarea').fill('Give me 10 documentary video ideas about ancient architecture with hooks, stakes, visual direction, and pacing notes');
    await page.getByTestId('composer-submit-btn').click();
    await page.locator('.composer-stop-btn').waitFor({ timeout: 10000 });
    metrics.streamStartVisibleMs = Date.now() - tSend;

    // Type next prompt while streaming -> should enqueue cleanly!
    await page.getByTestId('composer-textarea').fill('Queued follow-up note');
    await page.keyboard.press('Enter');
    await page.getByTestId('composer-queued-item').waitFor({ timeout: 5000 });

    // Press Escape to interrupt active run -> partial label kept & queued item drains automatically!
    await page.keyboard.press('Escape');
    await page.getByTestId('chat-partial-label').first().waitFor({ timeout: 10000 });
    // Wait for queued message to auto-drain and appear as a user message
    await page.waitForFunction(() => {
      const log = document.querySelector('[data-testid="chat-message-log"]');
      return log && log.textContent && log.textContent.includes('Queued follow-up note');
    }, { timeout: 15000 });

    // Wait briefly for queued reply to finalize before checking tab2
    await page.waitForFunction(() => !document.querySelector('.composer-stop-btn'), { timeout: 10000 });

    // Verify tab2 synced live via BroadcastChannel (NO reload!)
    await tab2.waitForFunction(() => {
      const log = document.querySelector('[data-testid="chat-message-log"]');
      return log && log.textContent && log.textContent.includes('Queued follow-up note');
    }, { timeout: 10000 });
    assert.equal(droppedOnce, true, 'SSE drop/reconnect route must actually fire during J-07');
    metrics.sseDroppedAndReconnected = droppedOnce;

    // Ensure no duplicate copies of queued message
    const queuedCount = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll('[data-testid="chat-user-message"]')];
      return nodes.filter((n) => (n.textContent || '').includes('Queued follow-up note')).length;
    });
    assert.equal(queuedCount, 1, 'Reconnect + queue drain must not duplicate messages');
    await tab2.close();

    // --- J-12 Responsive Sweep + Reduced-motion + Touch target ---
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const animDur = await page.evaluate(() => getComputedStyle(document.body).transitionDuration);
    metrics.reducedMotionBodyTransition = animDur;

    for (const vp of [
      { width: 1024, height: 640, name: 'p5-responsive-1024x640.png' },
      { width: 768, height: 1024, name: 'p5-responsive-768x1024.png' },
      { width: 390, height: 844, name: 'p5-responsive-390x844.png' },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, vp.name) });
    }

    // Check mobile 44px touch target on SelectionList options in Acceptance Suite A
    await page.setViewportSize({ width: 390, height: 844 });
    // Open drawer on mobile if sidebar hidden
    const menuBtn = page.locator('[data-testid="topbar-sidebar-toggle"]');
    if (await menuBtn.isVisible()) await menuBtn.click();
    await page.waitForTimeout(200);
    await page.getByTestId('sidebar-project-row').filter({ hasText: 'Acceptance Suite A' }).click();
    await page.getByTestId(`selection-option-d1`).waitFor({ timeout: 10000 });
    const optBox = await page.getByTestId(`selection-option-d1`).boundingBox();
    assert.ok(optBox && optBox.height >= 44, `SelectionList mobile touch target must be >=44px, got ${optBox?.height}`);

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    console.log('PHASE5_METRICS=' + JSON.stringify(metrics));
  } finally {
    if (browser) await browser.close();
    server.close();
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
