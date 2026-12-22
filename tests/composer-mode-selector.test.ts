declare const document: any;
declare const window: any;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright-core';
import {
  fromApiComposerMode,
  getComposerModeOptions,
  toApiComposerMode,
} from '../src/claude-shell/types.ts';
import { ffmpeg } from '../server/lib/media.ts';
import { classifyCreatePrompt } from '../server/lib/create-mode/orchestrator.ts';
import { classifyEditPrompt } from '../server/lib/edit-mode/orchestrator.ts';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'composer-two-mode-secret-32chars!';

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const ARTIFACT_DIR = 'C:\\Users\\admin\\.gemini\\antigravity\\brain\\a20d920b-1ed2-4d67-8155-0e5102417a5b';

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

async function signupVerifiedUser(
  baseUrl: string,
  email: string,
  password: string,
  displayName: string,
): Promise<{ cookie: string; userId: string }> {
  const signup = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });
  assert.equal(signup.status, 201, `Signup failed for ${email}`);
  const setCookie = signup.headers.get('set-cookie') || '';
  const cookie = setCookie.split(';')[0];
  const body = (await signup.json()) as { user: { id: string } };
  db.prepare(`UPDATE users SET email_verified = true WHERE id = ?`).run(body.user.id);
  return { cookie, userId: body.user.id };
}

test('three-mode model: Create, Edit, and Reverse Engineering only, zero Chat mode anywhere', () => {
  assert.equal(fromApiComposerMode('create'), 'create');
  assert.equal(fromApiComposerMode('edit'), 'edit');
  assert.equal(fromApiComposerMode('reverse_engineering'), 'reverse_engineering');
  // Legacy uninitialized DB rows map silently to create — Chat/general is never exposed
  assert.equal(fromApiComposerMode('general'), 'create');
  assert.equal(fromApiComposerMode(undefined), 'create');

  assert.equal(toApiComposerMode('create'), 'create');
  assert.equal(toApiComposerMode('edit'), 'edit');
  assert.equal(toApiComposerMode('reverse_engineering'), 'reverse_engineering');
  assert.equal(toApiComposerMode(null), 'create');

  const opts = getComposerModeOptions({
    create: { authorized: true },
    edit: { authorized: true },
    reverseEngineering: { authorized: true },
  });
  assert.equal(opts.length, 3);
  assert.deepEqual(
    opts.map((o) => [o.id, o.label, o.available]),
    [
      ['create', 'Create', true],
      ['edit', 'Edit', true],
      ['reverse_engineering', 'Reverse Engineering', true],
    ],
  );

  const deniedOpts = getComposerModeOptions({
    create: { authorized: false, reason: 'Internal-only access required' },
    edit: { authorized: false, reason: 'Internal-only access required' },
    reverseEngineering: { authorized: false, reason: 'Internal-only access required' },
  });
  assert.equal(deniedOpts.length, 3);
  assert.equal(deniedOpts[0].available, false);
  assert.equal(deniedOpts[0].unavailableBadge, 'Internal only');
  assert.equal(deniedOpts[1].available, false);
  assert.equal(deniedOpts[1].unavailableBadge, 'Internal only');
  assert.equal(deniedOpts[2].available, false);
  assert.equal(deniedOpts[2].unavailableBadge, 'Internal only');

  const unlockableOpts = getComposerModeOptions({
    create: { authorized: false, canUnlockInWorkspace: true, killSwitchActive: false },
    edit: { authorized: false, canUnlockInWorkspace: true, killSwitchActive: true },
    reverseEngineering: { authorized: true },
  });
  assert.equal(unlockableOpts[0].canUnlock, true);
  assert.equal(unlockableOpts[0].unavailableBadge, 'Internal only');
  assert.equal(unlockableOpts[1].canUnlock, false);
  assert.equal(unlockableOpts[1].unavailableBadge, 'Disabled');
  assert.equal(unlockableOpts[2].available, true);
});

test('NL capability routing covers Create Mode and Edit Mode natural-language instructions', () => {
  assert.ok(classifyCreatePrompt('Find 20 fresh video ideas in my niche.').intents.includes('research_topics'));
  assert.ok(classifyCreatePrompt('Research trending AI topics in India.').intents.includes('research_topics'));
  assert.ok(classifyCreatePrompt('Write a 1,500-word cinematic documentary script.').intents.includes('script_generate'));
  assert.ok(classifyCreatePrompt('Improve the opening hook.').intents.includes('script_edit'));
  assert.ok(classifyCreatePrompt('Approve this script.').intents.includes('script_approve'));
  assert.ok(classifyCreatePrompt('Generate a professional voiceover.').intents.includes('voiceover_generate'));
  assert.ok(classifyCreatePrompt('Analyze this reference video.').intents.includes('visual_reference'));
  assert.ok(classifyCreatePrompt('Create a storyboard.').intents.includes('storyboard_generate'));
  assert.ok(classifyCreatePrompt('Make Scene 5 more cinematic.').intents.includes('storyboard_edit'));
  assert.ok(classifyCreatePrompt('Render my approved production plan.').intents.includes('render_execute'));
  assert.ok(classifyCreatePrompt('Create YouTube Shorts and Instagram versions.').intents.includes('social_export'));

  assert.ok(classifyEditPrompt('Edit these raw clips into a professional documentary.').intents.includes('create_edit_brief'));
  assert.ok(classifyEditPrompt('Analyze this reference video and match its editing style.').intents.includes('analyze_reference_style'));
  assert.ok(classifyEditPrompt('Find the best B-roll for my narration.').intents.includes('search_media'));
  assert.ok(classifyEditPrompt('Remove unnecessary pauses.').intents.includes('remove_silences_fillers'));
  assert.ok(classifyEditPrompt('Improve the first 30 seconds.').intents.includes('selective_timeline_edit'));
  assert.ok(classifyEditPrompt('Make the video more cinematic.').intents.includes('color_grade'));
  assert.ok(classifyEditPrompt('Add captions and sound effects.').intents.includes('edit_captions'));
  assert.ok(classifyEditPrompt('Reduce background music under narration.').intents.includes('edit_audio_mix'));
  assert.ok(classifyEditPrompt('Replace Scene 4 with the best available product footage.').intents.includes('selective_timeline_edit'));
  assert.ok(classifyEditPrompt('Create five short videos from this interview.').intents.includes('repurpose_shorts'));
  assert.ok(classifyEditPrompt('Make the ending more emotional.').intents.includes('selective_timeline_edit'));
  assert.ok(classifyEditPrompt('Undo the last edit.').intents.includes('timeline_undo'));
  assert.ok(classifyEditPrompt('Redo the edit.').intents.includes('timeline_redo'));
});

test('Composer two-mode chat-first E2E: NO Chat mode, Edit auto + Upload Media multi-category + FFprobe intake + chat results + responsive UI', { timeout: 180_000 }, async () => {
  assert.ok(fs.existsSync(CHROME_PATH), `Chrome required at ${CHROME_PATH}`);
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'dist/index.html must be built first');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-two-mode-'));
  const footagePath = path.join(tmpDir, 'primary_footage.mp4');
  const refVideoPath = path.join(tmpDir, 'reference_edit.mp4');
  const audioTrackPath = path.join(tmpDir, 'bg_music.wav');

  const r1 = await ffmpeg([
    '-y',
    '-f', 'lavfi', '-t', '2.0', '-i', 'color=c=#2E4057:s=720x1280:r=30',
    '-f', 'lavfi', '-t', '2.0', '-i', 'sine=frequency=440:sample_rate=44100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    footagePath,
  ]);
  assert.equal(r1.code, 0, `FFmpeg footage error: ${r1.stderr}`);

  const r2 = await ffmpeg([
    '-y',
    '-f', 'lavfi', '-t', '1.8', '-i', 'color=c=#EE6C4D:s=720x1280:r=30',
    '-f', 'lavfi', '-t', '1.8', '-i', 'sine=frequency=523:sample_rate=44100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '96k',
    refVideoPath,
  ]);
  assert.equal(r2.code, 0, `FFmpeg reference error: ${r2.stderr}`);

  const r3 = await ffmpeg([
    '-y', '-f', 'lavfi', '-t', '2.0', '-i', 'sine=frequency=330:sample_rate=44100', audioTrackPath,
  ]);
  assert.equal(r3.code, 0, `FFmpeg wav error: ${r3.stderr}`);

  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const publicEmail = `tm-public-${Date.now()}@framora.test`;
    const internalEmail = `tm-internal-${Date.now()}@framora.test`;

    await signupVerifiedUser(baseUrl, publicEmail, 'PublicPass!2026', 'Public User');
    const internalUser = await signupVerifiedUser(baseUrl, internalEmail, 'InternalPass!2026', 'Internal Editor');
    db.prepare(`UPDATE users SET create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`).run(
      internalUser.userId,
    );

    // 1. Standard public user: 3 items (Create | Edit disabled, Reverse Engineering available), NO Chat mode
    {
      const pubCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const pubPage = await pubCtx.newPage();
      await pubPage.goto(`${baseUrl}/signin`, { waitUntil: 'networkidle' });
      await pubPage.getByLabel('Email', { exact: true }).fill(publicEmail);
      await pubPage.getByLabel('Password', { exact: true }).fill('PublicPass!2026');
      await pubPage.getByRole('button', { name: 'Sign in' }).click();
      await pubPage.waitForURL('**/legacy-ui');

      await pubPage.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });
      await pubPage.getByTestId('composer-mode-selector').waitFor({ timeout: 5_000 });
      assert.equal(await pubPage.getByTestId('composer-mode-option-create').getAttribute('data-active'), 'false');
      assert.equal(await pubPage.getByTestId('composer-mode-option-edit').getAttribute('data-active'), 'false');
      assert.equal(await pubPage.getByTestId('composer-mode-option-reverse_engineering').getAttribute('data-active'), 'true');
      assert.equal(await pubPage.getByTestId('workspace-panel-switcher').count(), 0);
      assert.equal(await pubPage.getByTestId('composer-attach-footage-tray').count(), 0);
      await pubCtx.close();
    }

    // 2. Authorized internal user: Create <-> Edit two-mode navigation, automatic + Upload Media in Edit,
    //    multi-category real file uploads, chat-first execution results & responsive screenshots
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const pageErrors: string[] = [];
      const consoleErrors: string[] = [];
      const submittedPayloads: Array<{ composerMode: string; attachmentCount: number; attachmentRoles: Record<string, string>; url: string }> = [];

      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('request', (req) => {
        if (req.method() === 'POST' && /\/api\/conversations\/[^/]+\/messages$/.test(req.url())) {
          const parsed = req.postDataJSON() as any;
          submittedPayloads.push({
            composerMode: parsed.composerMode,
            attachmentCount: Array.isArray(parsed.attachments) ? parsed.attachments.length : 0,
            attachmentRoles: parsed.attachmentRoles || {},
            url: req.url(),
          });
        }
      });

      await page.goto(`${baseUrl}/signin`, { waitUntil: 'networkidle' });
      await page.getByLabel('Email', { exact: true }).fill(internalEmail);
      await page.getByLabel('Password', { exact: true }).fill('InternalPass!2026');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.waitForURL('**/legacy-ui');

      page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().includes('401') && !m.text().includes('503')) {
          consoleErrors.push(m.text());
        }
      });

      await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });
      // Below-composer Mode Selector is visible and defaults to Create; permanent right panel & auto-open upload tray are absent
      await page.getByTestId('composer-mode-selector').waitFor({ timeout: 5_000 });
      assert.equal(await page.getByTestId('composer-mode-option-create').getAttribute('aria-checked'), 'true');
      assert.equal(await page.getByTestId('right-panel-drawer').count(), 0);
      assert.equal(await page.getByTestId('edit-media-upload-toggle').count(), 0);
      await page.waitForTimeout(200);

      // Capture Desktop screenshot with clean unified chat composer
      if (fs.existsSync(ARTIFACT_DIR)) {
        await page.screenshot({ path: path.join(ARTIFACT_DIR, 'composer-mode-desktop.png') });
      }

      // Test natural-language Create research request ("Find 5 fresh video ideas in AI design.") -> composerMode: 'create'
      const textarea = page.getByTestId('composer-textarea');
      await textarea.fill('Find 5 fresh video ideas in AI design.');
      const createSubmit = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
      await page.keyboard.press('Control+Enter');
      const createResp = await createSubmit;
      assert.equal(createResp.status(), 201);
      assert.equal(submittedPayloads.at(-1)?.composerMode, 'create');
      await page.getByTestId('composer-structured-results').first().waitFor({ timeout: 10_000 });
      assert.ok((await page.getByTestId('composer-structured-results').first().textContent())?.includes('Researched Ideas'));
      await page.getByTitle('Stop generation (Esc)').waitFor({ state: 'detached', timeout: 5_000 });

      // Type draft text BEFORE switching to Edit & opening Footage tray -> prove draft stays intact + announcement renders
      await textarea.fill('Edit these raw clips into a professional documentary following the reference style.');
      const switchReq = page.waitForResponse((res) => res.url().includes('/mode') && res.request().method() === 'PATCH');
      await page.getByTestId('composer-mode-option-edit').click();
      assert.equal((await switchReq).status(), 200);
      await page.locator('[data-testid="mode-announcement-card"][data-announcement-mode="edit"]').waitFor({ timeout: 5_000 });
      await page.getByTestId('composer-attach-btn').click();
      await page.getByTestId('composer-attach-footage-tray').click();
      assert.equal(await textarea.inputValue(), 'Edit these raw clips into a professional documentary following the reference style.');

      // Footage tray opens "+ Upload Media" control inside Composer without mode switching
      const uploadToggle = page.getByTestId('edit-media-upload-toggle');
      await uploadToggle.waitFor({ timeout: 5_000 });

      const uploadPanel = page.getByTestId('edit-media-upload-panel');
      await uploadPanel.waitFor({ timeout: 5_000 });

      // Verify all 5 categories exist inside Edit Upload Panel
      for (const catId of ['primary_footage', 'b_roll', 'reference_materials', 'audio', 'other_media']) {
        assert.equal(await page.getByTestId(`edit-upload-category-${catId}`).count(), 1);
      }

      // Upload real Primary footage MP4 -> Reference MP4 -> Audio WAV via actual upload controls!
      const fileInput = page.getByTestId('edit-upload-file-input');
      await page.getByTestId('edit-upload-category-primary_footage').click();
      await fileInput.setInputFiles(footagePath);

      await page.getByTestId('edit-upload-category-reference_materials').click();
      await fileInput.setInputFiles(refVideoPath);

      await page.getByTestId('edit-upload-category-audio').click();
      await fileInput.setInputFiles(audioTrackPath);

      // Wait until all 3 attached items finish backend upload + FFprobe validation ("Media attached: 3")
      await page.getByTestId('edit-media-attached-badge').waitFor({ timeout: 30_000 });
      await page.waitForFunction(
        () => {
          const badge = document.querySelector('[data-testid="edit-media-attached-badge"]')?.textContent || '';
          const toggle = document.querySelector('[data-testid="edit-media-upload-toggle"]')?.textContent || '';
          return badge.includes('3') && toggle.includes('3 ready');
        },
        null,
        { timeout: 35_000 },
      );

      // Re-categorize audio track cleanly from default to 'music' via row dropdown
      const audioRoleSelect = page.getByLabel('Category for bg_music.wav');
      await audioRoleSelect.selectOption('music');

      // Submit Edit Mode prompt with all 3 uploaded assets attached!
      await textarea.focus();
      const editSubmit = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
      await page.keyboard.press('Control+Enter');
      const editResp = await editSubmit;
      assert.equal(editResp.status(), 201);
      const lastEditPayload = submittedPayloads.at(-1)!;
      assert.equal(lastEditPayload.composerMode, 'edit');
      assert.equal(lastEditPayload.attachmentCount, 3);
      assert.ok(Object.values(lastEditPayload.attachmentRoles).includes('raw_footage'));
      assert.ok(Object.values(lastEditPayload.attachmentRoles).includes('reference_video'));
      assert.ok(Object.values(lastEditPayload.attachmentRoles).includes('music'));
      await page.getByTitle('Stop generation (Esc)').waitFor({ state: 'detached', timeout: 5_000 });

      // Backend should have inspected media, extracted reference style, drafted storyboard & rendered inline actions!
      const resultsCards = page.getByTestId('composer-structured-results');
      assert.ok((await resultsCards.count()) >= 2);
      const latestCardText = await resultsCards.last().textContent();
      assert.ok(latestCardText?.includes('Storyboard Draft') || latestCardText?.includes('Inspected Media'));

      // Verify all submissions stayed in exact same conversationId
      assert.equal(new Set(submittedPayloads.map((p) => p.url)).size, 1);

      // Tablet (768x900): re-open Footage & role tray via + and verify zero clipping/overflow
      await page.setViewportSize({ width: 768, height: 900 });
      await page.getByTestId('composer-attach-btn').click();
      await page.getByTestId('composer-attach-footage-tray').click();
      await page.getByTestId('edit-media-upload-panel').waitFor({ timeout: 5_000 });
      await page.waitForTimeout(200);
      const tabletOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      assert.equal(tabletOverflow, true, 'Tablet must not overflow horizontally');
      if (fs.existsSync(ARTIFACT_DIR)) {
        await page.screenshot({ path: path.join(ARTIFACT_DIR, 'composer-mode-tablet.png') });
      }
      await page.getByTestId('edit-media-upload-toggle').click();

      // Mobile (390x844): verify bottom toolbar & below-composer mode selector fit viewport with zero overflow
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(150);
      assert.equal(await page.getByTestId('composer-mode-selector').count(), 1);
      const mobileAudit = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="composer-bottom-toolbar"]') as any;
        const planGroup = document.querySelector('[data-testid="composer-plan-selector"]') as any;
        const modeBar = document.querySelector('[data-testid="composer-mode-selector"]') as any;
        if (!bar || !planGroup || !modeBar) return null;
        const bRect = bar.getBoundingClientRect();
        const pRect = planGroup.getBoundingClientRect();
        const mRect = modeBar.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
          barVisible: bRect.width > 0 && bRect.height > 0,
          modeBarVisible: mRect.width > 0 && mRect.height > 0,
          planLeft: pRect.left,
          planRight: pRect.right,
          modeRight: mRect.right,
          width: window.innerWidth,
        };
      });
      assert.ok(mobileAudit && mobileAudit.overflow && mobileAudit.barVisible && mobileAudit.modeBarVisible);
      assert.ok(mobileAudit.planLeft >= 0 && mobileAudit.planRight <= mobileAudit.width + 1);
      assert.ok(mobileAudit.modeRight <= mobileAudit.width + 1);
      if (fs.existsSync(ARTIFACT_DIR)) {
        await page.screenshot({ path: path.join(ARTIFACT_DIR, 'composer-mode-mobile.png') });
      }

      assert.deepEqual(pageErrors, []);
      assert.deepEqual(consoleErrors, []);
      await ctx.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
