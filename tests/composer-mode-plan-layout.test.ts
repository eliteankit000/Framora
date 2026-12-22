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
import { DIRECTION_PLAN_OPTIONS } from '../src/claude-shell/types.ts';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.EDIT_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'composer-mode-plan-secret-32chars!!';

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

test('Unit: DIRECTION_PLAN_OPTIONS metadata matches ask / auto / plan contract', () => {
  assert.deepEqual(
    DIRECTION_PLAN_OPTIONS.map((o) => o.id),
    ['ask', 'auto', 'plan'],
  );
  assert.equal(DIRECTION_PLAN_OPTIONS[0].label, 'Review each step');
  assert.equal(DIRECTION_PLAN_OPTIONS[1].label, 'Auto-generate');
  assert.equal(DIRECTION_PLAN_OPTIONS[2].label, 'Storyboard first');
});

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

test('Chromium E2E: Composer Mode/Plan geometry alignment, NO Suggested Prompts section, draft preservation & responsive layout', { timeout: 120_000 }, async () => {
  assert.ok(fs.existsSync(CHROME_PATH), `Expected Chrome at ${CHROME_PATH}`);
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'Run npm run build before browser E2E');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  const pageErrors: string[] = [];

  try {
    const email = `composer-layout-${Date.now()}@framora.test`;
    const password = 'ComposerLayout!2026';

    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, displayName: 'Composer QA' }),
    });
    assert.equal(signup.status, 201);
    const { user } = (await signup.json()) as any;
    db.prepare(
      `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
    ).run(user.id);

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
    const planSelector = page.getByTestId('composer-plan-selector');
    const convRegion = page.getByTestId('conversation-region');
    await planSelector.waitFor({ timeout: 5_000 });

    const assertNoSuggestedPromptsSection = async (stage: string) => {
      for (const id of [
        'composer-suggestions-tray',
        'composer-suggestion-chip',
        'initial-composer-suggestions',
        'create-mode-suggestions',
        'edit-mode-suggestions',
        're-mode-suggestions',
        'plan-mode-suggestions',
      ]) {
        assert.equal(
          await page.getByTestId(id).count(),
          0,
          `Expected zero "${id}" elements during stage "${stage}"`,
        );
      }
      assert.equal(
        await convRegion.getByText('Suggested prompts').count(),
        0,
        `Expected "Suggested prompts" heading removed during stage "${stage}"`,
      );
    };

    // 1. Initial State: Unified single-container composer with integrated Create/Edit/Reverse toolbar, NO top config bar, ZERO Suggested Prompts
    await page.getByTestId('composer-mode-selector').waitFor({ timeout: 5_000 });
    assert.equal(await page.getByTestId('composer-mode-option-create').getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByTestId('workspace-panel-switcher').count(), 0, 'Obsolete panel switcher must be removed');
    assert.equal(await page.getByTestId('right-panel-drawer').count(), 0, 'Obsolete right panel drawer must be removed');
    assert.equal(await planSelector.getAttribute('data-plan-selected'), 'false');
    assert.equal((await planSelector.textContent())?.trim(), 'Tools', 'Plan/Tools trigger shows compact Tools label');
    assert.equal(await page.getByTestId('composer-config-header').count(), 0, 'Top composer header must be removed');
    assert.equal(await page.getByTestId('composer-open-studio-btn').count(), 0, 'Open Studio / Style Lab header launcher must be removed');
    assert.equal(await page.getByRole('button', { name: /Open Style Lab|Open Style Foundry|Open Create Studio|Open Edit Studio/i }).count(), 0);
    await page.getByTestId('composer-attach-btn').click();
    assert.equal(await page.getByTestId('composer-tools-style-foundry').count(), 0, 'Attach menu must not expose Open Style Foundry');
    await page.keyboard.press('Escape');
    await assertNoSuggestedPromptsSection('initial');

    // 2. Unified Single-Container Geometry & Integrated Toolbar Audit on Desktop (1440x900)
    const layoutMetrics = await page.evaluate(() => {
      const header = document.querySelector('[data-testid="composer-config-header"]')?.getBoundingClientRect() ?? null;
      const stickyEl = document.querySelector('[data-testid="composer-sticky-container"]');
      const stickyStyle = stickyEl ? window.getComputedStyle(stickyEl) : null;
      const stickyWrap = stickyEl?.getBoundingClientRect();
      const cardEl = document.querySelector('.composer-card');
      const card = cardEl?.getBoundingClientRect();
      const cardStyle = cardEl ? window.getComputedStyle(cardEl) : null;
      const innerEl = document.querySelector('.composer-inner-box');
      const inner = innerEl?.getBoundingClientRect();
      const innerStyle = innerEl ? window.getComputedStyle(innerEl) : null;
      const textareaEl = document.querySelector('[data-testid="composer-textarea"]') as any;
      const textareaRect = textareaEl?.getBoundingClientRect();
      const textareaStyle = textareaEl ? window.getComputedStyle(textareaEl) : null;
      const toolbarEl = document.querySelector('[data-testid="composer-bottom-toolbar"]');
      const toolbar = toolbarEl?.getBoundingClientRect();
      const leftGroup = document.querySelector('.composer-toolbar-left');
      const rightGroup = document.querySelector('.composer-toolbar-right');
      const attachEl = document.querySelector('[data-testid="composer-attach-btn"]');
      const attachRect = attachEl?.getBoundingClientRect();
      const planEl = document.querySelector('[data-testid="composer-plan-selector"]');
      const planBtn = planEl?.getBoundingClientRect();
      const modeEl = document.querySelector('[data-testid="composer-mode-selector"]');
      const modeBar = modeEl?.getBoundingClientRect();
      const modeTrack = document.querySelector('.composer-mode-track')?.getBoundingClientRect();
      const createOpt = document.querySelector('[data-testid="composer-mode-option-create"]')?.getBoundingClientRect();
      const editOpt = document.querySelector('[data-testid="composer-mode-option-edit"]')?.getBoundingClientRect();
      const styleBtnEl = document.querySelector('[data-testid="composer-style-selector"]');
      const styleBtnRect = styleBtnEl?.getBoundingClientRect();
      const styleTextEl = document.querySelector('.composer-style-text');
      const styleTextRect = styleTextEl?.getBoundingClientRect();
      const modelBtnEl = document.querySelector('[data-testid="composer-model-selector"]');
      const modelBtnRect = modelBtnEl?.getBoundingClientRect();
      const modelTextEl = document.querySelector('.composer-model-text');
      const modelTextRect = modelTextEl?.getBoundingClientRect();
      const sendBtnEl = document.querySelector('[data-testid="composer-submit-btn"]');
      const sendBtn = sendBtnEl?.getBoundingClientRect();
      const sendStyle = sendBtnEl ? window.getComputedStyle(sendBtnEl) : null;
      const ratioControls = document.querySelectorAll(
        '[data-testid="conversation-region"] .composer-ratio-text, [data-testid="conversation-region"] button[title^="Aspect ratio"]',
      ).length;
      const sendMidY = sendBtn ? sendBtn.top + sendBtn.height / 2 : 0;
      const centerlineSpread = Math.max(
        attachRect ? Math.abs(attachRect.top + attachRect.height / 2 - sendMidY) : 0,
        planBtn ? Math.abs(planBtn.top + planBtn.height / 2 - sendMidY) : 0,
        modeTrack ? Math.abs(modeTrack.top + modeTrack.height / 2 - sendMidY) : 0,
        styleBtnRect ? Math.abs(styleBtnRect.top + styleBtnRect.height / 2 - sendMidY) : 0,
        modelBtnRect ? Math.abs(modelBtnRect.top + modelBtnRect.height / 2 - sendMidY) : 0,
      );
      return {
        header,
        placeholder: textareaEl?.getAttribute('placeholder') || '',
        stickyWrap,
        sidePadLeft: stickyStyle ? parseFloat(stickyStyle.paddingLeft) : 0,
        card,
        cardRadius: cardStyle ? parseFloat(cardStyle.borderTopLeftRadius) : 0,
        cardPadTop: cardStyle ? parseFloat(cardStyle.paddingTop) : 0,
        cardBorderW: cardStyle ? parseFloat(cardStyle.borderTopWidth) : 0,
        inner,
        innerBorderTopWidth: innerStyle ? parseFloat(innerStyle.borderTopWidth) : -1,
        textareaRect,
        textareaFontSize: textareaStyle ? parseFloat(textareaStyle.fontSize) : 0,
        toolbar,
        attachRect,
        planBtn,
        modeBar,
        modeTrack,
        styleBtnRect,
        styleTitle: styleBtnEl?.getAttribute('title') || '',
        styleText: (styleTextEl?.textContent || '').trim(),
        styleOverflow: styleTextEl ? styleTextEl.scrollWidth > styleTextEl.clientWidth + 1 : false,
        modelBtnRect,
        modelText: (modelTextEl?.textContent || '').trim(),
        sendBtn,
        sendDisabledBg: sendStyle?.backgroundColor || '',
        leftGap1: attachRect && planBtn ? planBtn.left - attachRect.right : -1,
        leftGap2: planBtn && modeBar ? modeBar.left - planBtn.right : -1,
        rightGap1: styleBtnRect && modelBtnRect ? modelBtnRect.left - styleBtnRect.right : -1,
        rightGap2: modelBtnRect && sendBtn ? sendBtn.left - modelBtnRect.right : -1,
        groupGap: leftGroup && rightGroup ? rightGroup.getBoundingClientRect().left - leftGroup.getBoundingClientRect().right : -1,
        centerlineSpread,
        modeInsideToolbar: Boolean(toolbarEl && modeEl && toolbarEl.contains(modeEl)),
        modeInsideCard: Boolean(cardEl && modeEl && cardEl.contains(modeEl)),
        modeOptionH: createOpt?.height ?? 0,
        modeGap: createOpt && editOpt ? editOpt.left - createOpt.right : -1,
        toolbarGap: toolbar && inner ? toolbar.top - inner.bottom : -1,
        sendBtnH: sendBtn?.height ?? 0,
        sendBtnW: sendBtn?.width ?? 0,
        ratioControls,
        styleVisible: Boolean(styleTextRect && styleTextRect.width > 0),
        modelVisible: Boolean(modelTextRect && modelTextRect.width > 0),
      };
    });
    console.log(
      '[unified-composer] Desktop metrics:',
      JSON.stringify({
        cardW: layoutMetrics.card?.width,
        cardH: layoutMetrics.card?.height,
        cardRadius: layoutMetrics.cardRadius,
        cardPad: layoutMetrics.cardPadTop,
        textareaH: layoutMetrics.textareaRect?.height,
        toolbarH: layoutMetrics.toolbar?.height,
        leftGaps: [layoutMetrics.leftGap1, layoutMetrics.leftGap2],
        rightGaps: [layoutMetrics.rightGap1, layoutMetrics.rightGap2],
        groupGap: layoutMetrics.groupGap,
        centerlineSpread: layoutMetrics.centerlineSpread,
        styleText: layoutMetrics.styleText,
        styleOverflow: layoutMetrics.styleOverflow,
        sendBtn: `${layoutMetrics.sendBtnW}x${layoutMetrics.sendBtnH}`,
      }),
    );
    assert.equal(layoutMetrics.header, null, 'Composer top header bar must not render');
    assert.equal(
      layoutMetrics.placeholder,
      'Describe what you want FRAMORA to do...',
      'Default textarea placeholder must match unified prompt copy',
    );
    assert.ok(
      layoutMetrics.stickyWrap &&
        layoutMetrics.card &&
        layoutMetrics.inner &&
        layoutMetrics.textareaRect &&
        layoutMetrics.toolbar &&
        layoutMetrics.planBtn &&
        layoutMetrics.modeBar,
    );
    assert.ok(layoutMetrics.card.width <= 681, `Desktop box max-width must be 680px (got ${layoutMetrics.card.width})`);
    assert.ok(Math.abs(layoutMetrics.sidePadLeft - 24) <= 1, `Desktop container side margin must be 24px (got ${layoutMetrics.sidePadLeft})`);
    assert.equal(layoutMetrics.cardRadius, 14, `Outer composer border radius must be 14px (got ${layoutMetrics.cardRadius})`);
    assert.equal(layoutMetrics.cardPadTop, 10, `Outer composer padding must be 10px (got ${layoutMetrics.cardPadTop})`);
    assert.equal(layoutMetrics.cardBorderW, 1, 'Outer composer border must be 1px');
    assert.equal(layoutMetrics.innerBorderTopWidth, 0, 'Inner input container must be borderless inside unified card');
    assert.equal(layoutMetrics.textareaFontSize, 14, `Desktop input font size must be 14px (got ${layoutMetrics.textareaFontSize})`);
    assert.equal(layoutMetrics.modeInsideCard, true, 'Mode selector must be inside .composer-card');
    assert.equal(layoutMetrics.modeInsideToolbar, true, 'Mode selector must be integrated inside composer-bottom-toolbar');
    assert.ok(
      layoutMetrics.textareaRect.height >= 34 && layoutMetrics.textareaRect.height <= 40,
      `Empty 1-line textarea must be ~36px (got ${layoutMetrics.textareaRect.height})`,
    );
    assert.ok(
      layoutMetrics.card.height >= 88 && layoutMetrics.card.height <= 102,
      `Empty unified .composer-card must be ~92-100px (got ${layoutMetrics.card.height})`,
    );
    assert.ok(layoutMetrics.attachRect && Math.abs(layoutMetrics.attachRect.height - 30) <= 1, 'Attach button must be 30px high');
    assert.ok(Math.abs(layoutMetrics.planBtn.height - 30) <= 1, 'Tools button must be 30px high');
    assert.ok(layoutMetrics.modeTrack && Math.abs(layoutMetrics.modeTrack.height - 30) <= 1, 'Mode switch must be 30px high');
    assert.ok(layoutMetrics.styleBtnRect && Math.abs(layoutMetrics.styleBtnRect.height - 30) <= 1, 'Style button must be 30px high');
    assert.ok(layoutMetrics.modelBtnRect && Math.abs(layoutMetrics.modelBtnRect.height - 30) <= 1, 'Model button must be 30px high');
    assert.ok(Math.abs(layoutMetrics.sendBtnH - 30) <= 1 && Math.abs(layoutMetrics.sendBtnW - 30) <= 1, `Send button must be 30x30px circle (got ${layoutMetrics.sendBtnW}x${layoutMetrics.sendBtnH})`);
    assert.ok(layoutMetrics.centerlineSpread <= 1.5, `All toolbar controls must share one vertical centerline (spread ${layoutMetrics.centerlineSpread})`);
    assert.ok(Math.abs(layoutMetrics.leftGap1 - 6) <= 1 && Math.abs(layoutMetrics.leftGap2 - 6) <= 1, `Left group items must have uniform 6px gaps (got ${layoutMetrics.leftGap1}, ${layoutMetrics.leftGap2})`);
    assert.ok(Math.abs(layoutMetrics.rightGap1 - 6) <= 1 && Math.abs(layoutMetrics.rightGap2 - 6) <= 1, `Right group items must have uniform 6px gaps (got ${layoutMetrics.rightGap1}, ${layoutMetrics.rightGap2})`);
    assert.ok(layoutMetrics.groupGap >= 12, `Right group must push cleanly to right end (gap ${layoutMetrics.groupGap})`);
    assert.equal(layoutMetrics.ratioControls, 0, 'Aspect Ratio selector must be permanently removed from Composer');
    assert.equal(layoutMetrics.styleVisible, true, 'Animation style label must remain readable at desktop width');
    assert.equal(layoutMetrics.styleOverflow, false, `"${layoutMetrics.styleText}" must display fully without truncation inside 180px max width`);
    assert.equal(layoutMetrics.modelVisible, true, 'Model selector label must remain readable at desktop width');
    assert.equal(/217,\s*119,\s*87/i.test(layoutMetrics.sendDisabledBg), false, 'Disabled Send button must NOT paint orange accent');

    const shotDir = process.env.SHELL_SCREENSHOT_DIR;
    if (shotDir) {
      fs.mkdirSync(shotDir, { recursive: true });
      await page.screenshot({ path: path.join(shotDir, 'composer-after-1440.png') });
    }

    // Verify all desktop dropdowns open fully inside viewport
    for (const triggerId of ['composer-attach-btn', 'composer-plan-selector', 'composer-style-selector', 'composer-model-selector']) {
      await page.getByTestId(triggerId).click();
      await page.waitForTimeout(100);
      const dlgInfo = await page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        const r = d ? d.getBoundingClientRect() : null;
        return r
          ? { width: r.width, left: r.left, top: r.top, right: r.right, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight }
          : null;
      });
      assert.ok(
        dlgInfo && dlgInfo.width > 0 && dlgInfo.left >= 0 && dlgInfo.top >= 0 && dlgInfo.right <= dlgInfo.vw + 1 && dlgInfo.bottom <= dlgInfo.vh + 1,
        `Dropdown for ${triggerId} must open cleanly within viewport bounds`,
      );
      await page.keyboard.press('Escape');
      await page.waitForTimeout(80);
    }

    // Long style name check: select "Auto (AI picks the best style)" -> truncates cleanly at <=180px with full title tooltip
    await page.getByTestId('composer-style-selector').click();
    await page.getByText('Auto (AI picks the best style)').first().click();
    await page.waitForTimeout(260);
    const longStyleMetrics = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="composer-style-selector"]');
      const txt = document.querySelector('.composer-style-text');
      return {
        btnW: btn?.getBoundingClientRect().width ?? 0,
        titleAttr: btn?.getAttribute('title') || '',
        ellipsis: Boolean(txt && txt.scrollWidth > txt.clientWidth + 1),
      };
    });
    assert.ok(longStyleMetrics.btnW <= 181, `Style selector width must cap at <=180px (got ${longStyleMetrics.btnW})`);
    assert.equal(longStyleMetrics.titleAttr, 'Auto (AI picks the best style)', 'Full style name must appear in tooltip attribute');
    assert.equal(longStyleMetrics.ellipsis, true, 'Overlong style name must truncate cleanly with ellipsis');

    // Interactive Model Selector verification inside integrated toolbar
    await page.getByTestId('composer-model-selector').click();
    await page.getByTestId('composer-model-option-framora-realism-4.0').click();
    assert.ok(
      (await page.getByTestId('composer-model-selector').textContent())?.includes('Realism 4.0'),
      'Selecting engine model must update integrated Model selector label',
    );

    // Verify slash menu no longer contains /style or /style-foundry Style Lab open commands
    const textarea = page.getByTestId('composer-textarea');
    await textarea.fill('/');
    assert.equal(await convRegion.getByText('/style', { exact: true }).count(), 0, '/style slash command must be deleted');
    assert.equal(await convRegion.getByText('/style-foundry', { exact: true }).count(), 0, '/style-foundry slash command must be deleted');

    // 2B. Auto-grow with Shift+Enter, 180px max internal scroll, draft preservation across modes & reset on Enter submit
    await textarea.fill('');
    await textarea.focus();
    await textarea.type('Line one');
    await page.keyboard.press('Shift+Enter');
    await textarea.type('Line two');
    await page.keyboard.press('Shift+Enter');
    await textarea.type('Line three');
    await page.waitForTimeout(80);
    const threeLineHeight = await page.evaluate(
      () => document.querySelector('[data-testid="composer-textarea"]')?.getBoundingClientRect().height ?? 0,
    );
    assert.ok(threeLineHeight > layoutMetrics.textareaRect.height, `Shift+Enter multiline input must grow textarea (${threeLineHeight} > ${layoutMetrics.textareaRect.height})`);

    const longMultilineDraft = Array.from({ length: 16 }, (_, idx) => `Scene beat ${idx + 1}: crisp kinetic typography`).join('\n');
    await textarea.fill(longMultilineDraft);
    await page.waitForTimeout(80);
    const maxScrollMetrics = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="composer-textarea"]') as any;
      if (!el) return null;
      const st = window.getComputedStyle(el);
      return {
        height: el.getBoundingClientRect().height,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        overflowY: st.overflowY,
      };
    });
    assert.ok(maxScrollMetrics, 'Expected textarea metrics at max multiline state');
    assert.ok(maxScrollMetrics.height <= 160.5, `Textarea height must cap at 160px (got ${maxScrollMetrics.height})`);
    assert.ok(maxScrollMetrics.scrollHeight > maxScrollMetrics.clientHeight, 'Long text past 160px must scroll internally');
    assert.equal(maxScrollMetrics.overflowY, 'auto', 'Textarea overflowY must enable scrolling once capped at 160px');

    // Switch modes without submitting -> multiline draft must remain intact, and Send enabled contrast is active orange
    const enabledSendCheck = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="composer-submit-btn"]') as any;
      return {
        disabled: Boolean(btn?.disabled),
        bg: btn ? window.getComputedStyle(btn).backgroundColor : '',
      };
    });
    assert.equal(enabledSendCheck.disabled, false);
    assert.ok(/217,\s*119,\s*87/i.test(enabledSendCheck.bg), `Enabled Send button must use orange accent (got ${enabledSendCheck.bg})`);

    await page.getByTestId('composer-mode-option-edit').click();
    await page.waitForTimeout(150);
    assert.equal(await textarea.inputValue(), longMultilineDraft, 'Mode switch must preserve unsent textarea draft');
    await page.getByTestId('composer-mode-option-create').click();
    await page.waitForTimeout(150);
    assert.equal(await textarea.inputValue(), longMultilineDraft, 'Switching back must preserve unsent textarea draft');

    // Submit via Enter -> clears text & resets height cleanly back to empty 36px baseline
    await textarea.fill('Produce a crisp 15-second launch explainer reel.');
    const submitPromise = page.waitForResponse(
      (res: any) => res.url().includes('/messages') && res.request().method() === 'POST',
      { timeout: 30_000 },
    );
    await textarea.press('Enter');
    assert.equal((await submitPromise).status(), 201, 'Enter key must submit prompt');
    await page.waitForTimeout(120);
    const resetMetrics = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="composer-textarea"]') as any;
      return { value: el?.value ?? '', height: el?.getBoundingClientRect().height ?? 0 };
    });
    assert.equal(resetMetrics.value, '', 'Submitted textarea must clear');
    assert.ok(
      resetMetrics.height >= 34 && resetMetrics.height <= 40,
      `Textarea must reset to empty ~36px height after submit (got ${resetMetrics.height})`,
    );

    // Type draft text to ensure zero loss across plan/tray interactions
    const draft = 'Keep this custom video prompt intact across Plan and Media tray toggles.';
    await textarea.fill(draft);

    // 3. Verify zero orange outline/border on composer or upload areas
    const assertZeroOrangeOutlineOnComposerAndUpload = async (label: string) => {
      const checkOrange = await page.evaluate(() => {
        const re = /217,\s*119,\s*87|#d97757/i;
        const targets = [
          document.querySelector('.composer-card'),
          document.querySelector('.composer-inner-box'),
          document.querySelector('[data-testid="composer-textarea"]'),
          document.querySelector('[data-testid="edit-media-upload-toggle"]'),
          document.querySelector('[data-testid="edit-media-upload-panel"]'),
        ].filter(Boolean) as any[];
        const hits: string[] = [];
        for (const el of targets) {
          const st = window.getComputedStyle(el);
          if (re.test(st.outlineColor || '') && parseFloat(st.outlineWidth) > 0) hits.push(`outline:${st.outlineColor}`);
          if (
            re.test(st.borderTopColor || '') ||
            re.test(st.borderRightColor || '') ||
            re.test(st.borderBottomColor || '') ||
            re.test(st.borderLeftColor || '')
          ) {
            hits.push(`border:${st.borderColor}`);
          }
          if (re.test(st.boxShadow || '')) hits.push(`shadow:${st.boxShadow}`);
        }
        return hits;
      });
      assert.deepEqual(checkOrange, [], `Unexpected orange outline/border/glow at "${label}": ${checkOrange.join('; ')}`);
    };

    // Open footage & role tray via + attach menu -> verify expanded upload state has zero orange outline & zero leftover RE dock
    await page.getByTestId('composer-attach-btn').click();
    await page.getByTestId('composer-attach-footage-tray').click();
    await page.getByTestId('edit-media-upload-panel').waitFor({ timeout: 5_000 });
    await page.getByTestId('edit-media-upload-toggle').hover();
    await assertZeroOrangeOutlineOnComposerAndUpload('edit-expanded-hover');
    await page.getByTestId('edit-media-upload-toggle').click();

    assert.equal(await convRegion.getByRole('button', { name: /Open Style Lab|Open Style Foundry/i }).count(), 0);
    assert.equal(await convRegion.getByRole('button', { name: /Add reference videos/i }).count(), 0);
    assert.equal(await convRegion.getByTestId('re-left-upload-dock').count(), 0);
    assert.equal(await convRegion.getByTestId('re-left-upload-trigger').count(), 0);
    assert.equal(await convRegion.getByText(/Select 1.?8 clips/i).count(), 0);

    await textarea.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await assertZeroOrangeOutlineOnComposerAndUpload('keyboard-focus');

    // Select Plan (Storyboard first) -> draft preserved cleanly & no suggestions appear
    await planSelector.click();
    await page.getByTestId('composer-plan-option-plan').click();
    assert.equal(await planSelector.getAttribute('data-plan-selected'), 'true');
    assert.equal(await planSelector.getAttribute('data-plan-value'), 'plan');
    assert.equal((await planSelector.textContent())?.trim(), 'Storyboard first');
    await assertNoSuggestedPromptsSection('plan-only');
    assert.equal(await textarea.inputValue(), draft);
    assert.equal(await page.getByTestId('composer-open-studio-btn').count(), 0);

    // 5. Responsive Sweep across 1920, 1440, 1024 (sidebar open & closed), 768, 560 (480-639 tier), and 360px (mobile 2-row tier)
    const auditCurrentViewport = async (label: string, expectedTier: 'desktop' | 'mid' | 'mobile') => {
      const vpAudit = await page.evaluate(() => {
        const overflowOk = document.documentElement.scrollWidth <= window.innerWidth + 1;
        const cardEl = document.querySelector('.composer-card');
        const card = cardEl?.getBoundingClientRect();
        const stickySt = window.getComputedStyle(document.querySelector('[data-testid="composer-sticky-container"]')!);
        const taEl = document.querySelector('[data-testid="composer-textarea"]') as any;
        const taFontSize = taEl ? parseFloat(window.getComputedStyle(taEl).fontSize) : 0;
        const attach = document.querySelector('[data-testid="composer-attach-btn"]')?.getBoundingClientRect();
        const plan = document.querySelector('[data-testid="composer-plan-selector"]')?.getBoundingClientRect();
        const submit = document.querySelector('[data-testid="composer-submit-btn"]')?.getBoundingClientRect();
        const mobileSettings = document.querySelector('[data-testid="composer-mobile-settings-btn"]')?.getBoundingClientRect();
        const styleBtn = document.querySelector('[data-testid="composer-style-selector"]')?.getBoundingClientRect();
        const modelBtn = document.querySelector('[data-testid="composer-model-selector"]')?.getBoundingClientRect();
        const modeBar = document.querySelector('[data-testid="composer-mode-selector"]')?.getBoundingClientRect();
        const toolsTxt = document.querySelector('.composer-tools-text');
        const createTxt = document.querySelector('.composer-mode-create-text');
        const editTxt = document.querySelector('.composer-mode-secondary-text');
        const opts = [
          document.querySelector('[data-testid="composer-mode-option-create"]')?.getBoundingClientRect(),
          document.querySelector('[data-testid="composer-mode-option-edit"]')?.getBoundingClientRect(),
          document.querySelector('[data-testid="composer-mode-option-reverse_engineering"]')?.getBoundingClientRect(),
        ];
        return {
          overflowOk,
          sidePad: parseFloat(stickySt.paddingLeft),
          taFontSize,
          cardW: card?.width ?? 0,
          attach,
          plan,
          submit,
          mobileSettings,
          styleBtn,
          modelBtn,
          modeBar,
          toolsLabelVisible: Boolean(toolsTxt && window.getComputedStyle(toolsTxt).display !== 'none'),
          createLabelVisible: Boolean(createTxt && window.getComputedStyle(createTxt).display !== 'none'),
          secondaryModeLabelsVisible: Boolean(editTxt && window.getComputedStyle(editTxt).display !== 'none'),
          allModesFit: opts.every(
            (r) => Boolean(r && r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= window.innerWidth + 1),
          ),
          minModeTapH: Math.min(...opts.map((r) => r?.height ?? 0)),
          modeInsideCard: Boolean(card && modeBar && modeBar.top >= card.top && modeBar.bottom <= card.bottom + 1),
          noOverlap: Boolean(taEl && modeBar && taEl.getBoundingClientRect().bottom <= modeBar.top + 1),
        };
      });
      assert.equal(vpAudit.overflowOk, true, `Expected zero horizontal overflow at ${label}`);
      assert.equal(vpAudit.modeInsideCard, true, `Mode selector inside composer card at ${label}`);
      assert.equal(vpAudit.noOverlap, true, `Textarea must not overlap toolbar at ${label}`);
      assert.equal(vpAudit.allModesFit, true, `All 3 mode options visible within viewport at ${label}`);
      assert.ok(vpAudit.attach && vpAudit.attach.width > 0 && vpAudit.attach.right <= 9999);
      assert.ok(vpAudit.submit && vpAudit.submit.width > 0);
      if (expectedTier === 'desktop') {
        assert.ok(vpAudit.cardW <= 681, `Desktop box capped <=680px at ${label} (got ${vpAudit.cardW})`);
        assert.equal(vpAudit.toolsLabelVisible, true, `Tools label visible at ${label}`);
        assert.equal(vpAudit.secondaryModeLabelsVisible, true, `Edit/Reverse labels visible at ${label}`);
        assert.ok(vpAudit.styleBtn && vpAudit.styleBtn.width > 0, `Style selector visible at ${label}`);
        assert.ok(vpAudit.modelBtn && vpAudit.modelBtn.width > 0, `Model selector visible at ${label}`);
      } else if (expectedTier === 'mid') {
        assert.equal(vpAudit.toolsLabelVisible, false, `Tools becomes icon-only in 480-639px container (${label})`);
        assert.equal(vpAudit.createLabelVisible, true, `Create keeps label in 480-639px container (${label})`);
        assert.equal(vpAudit.secondaryModeLabelsVisible, false, `Edit & Reverse become icons-only in 480-639px (${label})`);
        assert.ok(vpAudit.styleBtn && vpAudit.styleBtn.width > 0 && vpAudit.modelBtn && vpAudit.modelBtn.width > 0);
      } else {
        assert.ok(Math.abs(vpAudit.sidePad - 12) <= 1, `Mobile side margin must be 12px at ${label} (got ${vpAudit.sidePad})`);
        assert.equal(vpAudit.taFontSize, 16, `Mobile textarea font must be 16px to prevent iOS zoom at ${label}`);
        assert.ok(vpAudit.minModeTapH >= 44, `Mobile mode buttons must have >=44px tap height at ${label} (got ${vpAudit.minModeTapH})`);
        assert.ok(vpAudit.attach && vpAudit.attach.height >= 44 && vpAudit.attach.width >= 44, 'Mobile + must be >=44px tap area');
        assert.ok(vpAudit.plan && vpAudit.plan.height >= 44 && vpAudit.plan.width >= 44, 'Mobile Tools must be >=44px tap area');
        assert.ok(vpAudit.mobileSettings && vpAudit.mobileSettings.height >= 44 && vpAudit.mobileSettings.width >= 44, 'Mobile settings button must be >=44px tap area');
        assert.ok(vpAudit.submit && vpAudit.submit.height >= 44 && vpAudit.submit.width >= 44, 'Mobile send button must be >=44px tap area');
        assert.ok(vpAudit.modeBar && vpAudit.attach && vpAudit.attach.top >= vpAudit.modeBar.bottom - 1, 'Mobile Row 2 (+/Tools/Settings/Send) must sit cleanly below Row 1 (Create/Edit/Reverse)');
      }
    };

    for (const width of [1920, 1440, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(140);
      await auditCurrentViewport(`${width}px-sidebar-open`, 'desktop');
      await page.getByTestId('topbar-sidebar-toggle').click();
      await page.waitForTimeout(220);
      await auditCurrentViewport(`${width}px-sidebar-closed`, 'desktop');
      await page.getByTestId('topbar-sidebar-toggle').click();
      await page.waitForTimeout(220);
    }

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForTimeout(140);
    await auditCurrentViewport('768px-tablet', 'desktop');

    // 560px viewport -> 536px composer card container (triggers 480-639px tier cleanly)
    await page.setViewportSize({ width: 560, height: 844 });
    await page.waitForTimeout(140);
    await auditCurrentViewport('560px-mid-tier', 'mid');
    if (shotDir) {
      await page.screenshot({ path: path.join(shotDir, 'composer-mid-560.png') });
    }

    // 360px phone + shorter 440px simulated mobile keyboard viewport
    await page.setViewportSize({ width: 360, height: 800 });
    await page.waitForTimeout(140);
    await auditCurrentViewport('360px-mobile', 'mobile');
    if (shotDir) {
      await page.screenshot({ path: path.join(shotDir, 'composer-mobile-360.png') });
    }

    // Mobile Settings sheet consolidation test (opens fully on screen, selects Realism 4.0)
    await page.getByTestId('composer-mobile-settings-btn').click();
    await page.getByTestId('composer-mobile-settings-sheet').waitFor({ timeout: 3_000 });
    await page.getByTestId('composer-mobile-model-option-framora-realism-4.0').click();
    assert.equal(await page.getByTestId('composer-mobile-settings-sheet').count(), 0);

    // Simulated open soft-keyboard height (360x440) -> no clipping or horizontal overflow
    await page.setViewportSize({ width: 360, height: 440 });
    await page.waitForTimeout(140);
    await auditCurrentViewport('360x440-keyboard-open', 'mobile');

    assert.deepEqual(pageErrors, []);
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
  }
});
