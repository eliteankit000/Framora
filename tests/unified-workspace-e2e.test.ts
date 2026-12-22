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
import { ffmpeg } from '../server/lib/media.ts';

process.env.NODE_ENV = 'test';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.EDIT_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'unified-workspace-e2e-secret-32chars!!';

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

test('Chromium E2E: Unified Chat Workspace, Minimal Header, Preview Aspect-Frame Geometry & Responsive Breakpoints', { timeout: 120_000 }, async () => {
  assert.ok(fs.existsSync(CHROME_PATH), `Expected Chrome at ${CHROME_PATH}`);
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'Run npm run build before browser E2E');

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  let browser: Awaited<ReturnType<typeof chromium.launch>> | null = null;
  const pageErrors: string[] = [];

  try {
    const email = `unified-chat-${Date.now()}@framora.test`;
    const password = 'UnifiedWsPass!2026';

    const signup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, displayName: 'Unified Architect' }),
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
    await page.getByTestId('unified-main-topbar').waitFor({ timeout: 5_000 });
    assert.equal(await page.locator('header').count(), 1, 'Expected exactly ONE minimal horizontal main toolbar');
    assert.equal(await page.getByTestId('right-panel-drawer').count(), 0, 'Obsolete RightPanel must NOT exist');
    assert.equal(await page.getByTestId('workspace-panel-switcher').count(), 0, 'Obsolete Panel Switcher must NOT exist');
    await page.getByTestId('composer-mode-selector').waitFor({ timeout: 5_000 });
    assert.equal(await page.getByTestId('composer-mode-option-create').getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByTestId('right-workflow-rail').count(), 0, 'Obsolete WorkflowRail must NOT exist');
    await page.getByTestId('conversation-region').waitFor({ timeout: 5_000 });

    // 0. Antigravity-Matched Shell Layout Metrics: Full-Height Sidebar, Top Row Icons, Borderless Top Strip & 12px Main Panel
    const shellMetrics = await page.evaluate(() => {
      const topbarEl = document.querySelector('[data-testid="unified-main-topbar"]');
      const toggleEl = document.querySelector('[data-testid="topbar-sidebar-toggle"]');
      const sidebarEl = document.querySelector('[data-testid="workspace-sidebar"]');
      const topRowEl = document.querySelector('[data-testid="sidebar-top-row"]');
      const mainEl = document.querySelector('[data-testid="unified-chat-main"]');
      const brandEl = document.querySelector('[data-testid="sidebar-brand-home"]');
      const backBtn = document.querySelector('[data-testid="sidebar-nav-back"]') as any;
      const fwdBtn = document.querySelector('[data-testid="sidebar-nav-forward"]') as any;
      const searchBtn = document.querySelector('[data-testid="topbar-quick-search-btn"]');
      const logoImg = brandEl?.querySelector('img[src="/framora-icon.svg"]') as any;
      const newVideoBtn = document.querySelector('[data-testid="sidebar-new-video-btn"]');
      const newVideoKbd = newVideoBtn?.querySelector('kbd');
      const primaryNavEl = document.querySelector('aside nav[aria-label="Primary navigation"]');
      const projHeaderRow = document.querySelector('[data-testid="sidebar-projects-options-btn"]')?.parentElement?.parentElement;
      const projLabelEl = projHeaderRow?.querySelector('span');
      const projRow = document.querySelector('[data-testid="sidebar-project-row"]');
      const inlineSearchCount = document.querySelectorAll('[data-testid="sidebar-search-input"]').length;
      const sidebarToggleCount = document.querySelectorAll('[data-testid="topbar-sidebar-toggle"]').length;
      const topbarRect = topbarEl?.getBoundingClientRect();
      const topRowRect = topRowEl?.getBoundingClientRect();
      const sidebarRect = sidebarEl?.getBoundingClientRect();
      const mainRect = mainEl?.getBoundingClientRect();
      const logoRect = logoImg?.getBoundingClientRect();
      const brandRect = brandEl?.getBoundingClientRect();
      const toggleRect = toggleEl?.getBoundingClientRect();
      const backRect = backBtn?.getBoundingClientRect();
      const fwdRect = fwdBtn?.getBoundingClientRect();
      const searchBtnRect = searchBtn?.getBoundingClientRect();
      const newVideoRect = newVideoBtn?.getBoundingClientRect();
      const navRect = primaryNavEl?.getBoundingClientRect();
      const projHeaderRect = projHeaderRow?.getBoundingClientRect();
      const projRowRect = projRow?.getBoundingClientRect();
      const rootSt = window.getComputedStyle(document.documentElement);
      const topbarSt = topbarEl ? window.getComputedStyle(topbarEl) : null;
      const sidebarSt = sidebarEl ? window.getComputedStyle(sidebarEl) : null;
      const mainSt = mainEl ? window.getComputedStyle(mainEl) : null;
      const toggleSt = toggleEl ? window.getComputedStyle(toggleEl) : null;
      const backSt = backBtn ? window.getComputedStyle(backBtn) : null;
      const newVideoSt = newVideoBtn ? window.getComputedStyle(newVideoBtn) : null;
      const newVideoKbdSt = newVideoKbd ? window.getComputedStyle(newVideoKbd) : null;
      const projLabelSt = projLabelEl ? window.getComputedStyle(projLabelEl) : null;
      const projRowSt = projRow ? window.getComputedStyle(projRow) : null;
      const newChatEl = document.querySelector('[data-testid="topbar-new-chat-btn"]');
      const newChatSt = newChatEl ? window.getComputedStyle(newChatEl) : null;
      const modeOptEl = document.querySelector('[data-testid="composer-mode-option-create"]');
      const modeOptSt = modeOptEl ? window.getComputedStyle(modeOptEl) : null;
      const mainBg = mainSt?.backgroundColor || '';
      const acctText = document.querySelector('[data-testid="sidebar-account-btn"]')?.textContent || '';
      return {
        viewportW: window.innerWidth,
        viewportH: window.innerHeight,
        rootRadiusTokens: {
          xs: rootSt.getPropertyValue('--radius-xs').trim(),
          tooltip: rootSt.getPropertyValue('--radius-tooltip').trim(),
          sm: rootSt.getPropertyValue('--radius-sm').trim(),
          md: rootSt.getPropertyValue('--radius-md').trim(),
          lg: rootSt.getPropertyValue('--radius-lg').trim(),
          xl: rootSt.getPropertyValue('--radius-xl').trim(),
          r2xl: rootSt.getPropertyValue('--radius-2xl').trim(),
          r3xl: rootSt.getPropertyValue('--radius-3xl').trim(),
          full: rootSt.getPropertyValue('--radius-full').trim(),
        },
        sidebarTop: sidebarRect?.top ?? -1,
        sidebarH: sidebarRect?.height ?? 0,
        sidebarW: sidebarRect?.width ?? 0,
        sidebarRadius: sidebarSt?.borderTopLeftRadius || '',
        sidebarBorderRightW: sidebarSt?.borderRightWidth || '',
        topRowH: topRowRect?.height ?? 0,
        topbarLeft: topbarRect?.left ?? -1,
        topbarH: topbarRect?.height ?? 0,
        topbarBottom: topbarRect?.bottom ?? 0,
        topbarBorderBottomW: topbarSt?.borderBottomWidth || '',
        topbarBg: topbarSt?.backgroundColor || '',
        sidebarBg: sidebarSt?.backgroundColor || '',
        mainTop: mainRect?.top ?? -1,
        mainLeft: mainRect?.left ?? -1,
        mainRadiusTopLeft: mainSt ? parseFloat(mainSt.borderTopLeftRadius) : 0,
        mainBg,
        inlineSearchCount,
        sidebarToggleCount,
        orderX: [
          brandRect?.left ?? -1,
          toggleRect?.left ?? -1,
          backRect?.left ?? -1,
          fwdRect?.left ?? -1,
          searchBtnRect?.left ?? -1,
        ],
        toggleBorderW: toggleSt?.borderTopWidth || '',
        toggleBg: toggleSt?.backgroundColor || '',
        backDisabled: Boolean(backBtn?.disabled),
        fwdDisabled: Boolean(fwdBtn?.disabled),
        backOpacity: backSt ? parseFloat(backSt.opacity) : 1,
        newVideoH: newVideoRect?.height ?? 0,
        newVideoRadius: newVideoSt ? parseFloat(newVideoSt.borderTopLeftRadius) : 0,
        newVideoKbdOpacityAtRest: newVideoKbdSt ? parseFloat(newVideoKbdSt.opacity) : 1,
        projectsTopGap: navRect && projHeaderRect ? projHeaderRect.top - navRect.bottom : 0,
        projLabelFontSize: projLabelSt ? parseFloat(projLabelSt.fontSize) : 0,
        projRowH: projRowRect?.height ?? 0,
        projRowRadius: projRowSt ? parseFloat(projRowSt.borderTopLeftRadius) : 0,
        newChatRadius: newChatSt ? parseFloat(newChatSt.borderTopLeftRadius) : 0,
        modeOptRadius: modeOptSt ? parseFloat(modeOptSt.borderTopLeftRadius) : 0,
        hasLogoIcon: Boolean(logoImg),
        logoW: logoRect?.width ?? 0,
        logoH: logoRect?.height ?? 0,
        brandText: (brandEl?.textContent || '').trim(),
        topbarText: (topbarEl?.textContent || '').trim(),
        acctText,
      };
    });
    assert.equal(shellMetrics.inlineSearchCount, 0, 'Always-visible Search videos input must be removed from sidebar');
    assert.equal(shellMetrics.sidebarTop, 0, 'Sidebar must start at the very top of window (0px)');
    assert.ok(shellMetrics.sidebarH >= shellMetrics.viewportH - 1, 'Sidebar must span full window height');
    assert.ok(shellMetrics.sidebarW >= 250 && shellMetrics.sidebarW <= 262, `Desktop expanded sidebar must be ~256px (got ${shellMetrics.sidebarW})`);
    assert.equal(shellMetrics.sidebarRadius, '0px');
    assert.equal(shellMetrics.sidebarBorderRightW, '0px', 'Sidebar must NOT paint a hard vertical border divider');
    assert.ok(shellMetrics.topRowH >= 46 && shellMetrics.topRowH <= 50, `Sidebar top row must be ~48px (got ${shellMetrics.topRowH})`);
    assert.ok(Math.abs(shellMetrics.topbarLeft - shellMetrics.sidebarW) <= 1, 'Top strip starts right of expanded sidebar');
    assert.ok(shellMetrics.topbarH >= 46 && shellMetrics.topbarH <= 50, `Top strip height must be ~48px (got ${shellMetrics.topbarH})`);
    assert.equal(shellMetrics.topbarBorderBottomW, '0px', 'Top strip must NOT have a hard bottom border divider');
    assert.equal(shellMetrics.topbarBg, shellMetrics.sidebarBg, 'Sidebar and top strip must share continuous #111111 background');
    assert.notEqual(shellMetrics.mainBg, shellMetrics.sidebarBg, 'Main content (#080808) must contrast with chrome (#111111)');
    assert.ok(Math.abs(shellMetrics.mainTop - 48) <= 2, `Main content panel starts ~48px from top (got ${shellMetrics.mainTop})`);
    assert.ok(Math.abs(shellMetrics.mainLeft - shellMetrics.sidebarW) <= 1, `Main content panel starts ~256px from left (got ${shellMetrics.mainLeft})`);
    assert.ok(shellMetrics.mainRadiusTopLeft >= 11 && shellMetrics.mainRadiusTopLeft <= 13, `Main content top-left radius must be ~12px (got ${shellMetrics.mainRadiusTopLeft})`);
    assert.equal(shellMetrics.sidebarToggleCount, 1, 'Exactly ONE sidebar toggle button allowed in DOM at a time');
    assert.equal(shellMetrics.toggleBorderW, '0px', 'Top-row icons must have no boxes or borders at rest');
    assert.ok(
      shellMetrics.orderX.every((x, i) => i === 0 || x > shellMetrics.orderX[i - 1]),
      `Top row icons must appear left-to-right [Logo, Toggle, Back, Forward, Search]: ${JSON.stringify(shellMetrics.orderX)}`,
    );
    assert.equal(shellMetrics.backDisabled, true, 'Back button disabled when history stack starts');
    assert.equal(shellMetrics.fwdDisabled, true, 'Forward button disabled at head of history');
    assert.ok(shellMetrics.backOpacity < 0.5, `Disabled history button must look dimmed (got ${shellMetrics.backOpacity})`);
    assert.equal(shellMetrics.hasLogoIcon, true, 'Official /framora-icon.svg logo icon must render in sidebar top row');
    assert.ok(shellMetrics.logoW >= 18 && shellMetrics.logoW <= 22 && shellMetrics.logoH >= 18 && shellMetrics.logoH <= 22, `Sidebar brand icon must be ~20px (${shellMetrics.logoW}x${shellMetrics.logoH})`);
    assert.equal(shellMetrics.brandText, '', 'Logo button must have no wordmark or unattached chevron');
    assert.equal(shellMetrics.topbarText.includes('/'), false, 'Top strip project header must NOT have a "/" separator');
    assert.equal(shellMetrics.rootRadiusTokens.xs, '6px');
    assert.equal(shellMetrics.rootRadiusTokens.sm, '9px');
    assert.equal(shellMetrics.rootRadiusTokens.md, '12px');
    assert.equal(shellMetrics.rootRadiusTokens.lg, '16px');
    assert.equal(shellMetrics.rootRadiusTokens.xl, '20px');
    assert.equal(shellMetrics.rootRadiusTokens.r2xl, '24px');
    assert.equal(shellMetrics.rootRadiusTokens.r3xl, '28px');
    assert.equal(shellMetrics.rootRadiusTokens.full, '9999px');
    assert.ok(shellMetrics.newVideoH >= 30 && shellMetrics.newVideoH <= 34, `Primary nav + New video height must be ~32px (got ${shellMetrics.newVideoH})`);
    assert.ok(shellMetrics.newVideoRadius >= 7.5 && shellMetrics.newVideoRadius <= 9, `New video radius must be ~8px (got ${shellMetrics.newVideoRadius})`);
    assert.equal(shellMetrics.newVideoKbdOpacityAtRest, 0, '⌘K hint must stay hidden at rest until hover or focus');
    assert.ok(shellMetrics.projectsTopGap >= 36 && shellMetrics.projectsTopGap <= 44, `Projects section gap must be ~40px (got ${shellMetrics.projectsTopGap})`);
    assert.ok(shellMetrics.projLabelFontSize >= 12.5 && shellMetrics.projLabelFontSize <= 13.5, `Projects label must be 13px (got ${shellMetrics.projLabelFontSize})`);
    assert.ok(shellMetrics.projRowH >= 30 && shellMetrics.projRowH <= 34, `Project row height must be ~32px (got ${shellMetrics.projRowH})`);
    assert.ok(shellMetrics.projRowRadius >= 7.5 && shellMetrics.projRowRadius <= 9.5, `Project row radius must be 8-9px (got ${shellMetrics.projRowRadius})`);
    assert.ok(shellMetrics.newChatRadius >= 9.5 && shellMetrics.newChatRadius <= 10.5, `Header button radius must be 10px (got ${shellMetrics.newChatRadius})`);
    assert.ok(shellMetrics.modeOptRadius >= 8.5 && shellMetrics.modeOptRadius <= 9.5, `Active mode button radius must be 9px (got ${shellMetrics.modeOptRadius})`);
    assert.ok(
      shellMetrics.acctText.includes('Unified Architect') && shellMetrics.acctText.includes(email),
      `Sidebar footer must show real authenticated user & email (got "${shellMetrics.acctText}")`,
    );
    assert.equal(shellMetrics.acctText.includes('Alex Rivera'), false, 'Hardcoded mock user must never display');

    // Hovering "+ New video" reveals the ⌘K keyboard hint cleanly
    await page.getByTestId('sidebar-new-video-btn').hover();
    await page.waitForTimeout(160);
    const hoveredKbdOpacity = await page.evaluate(() => {
      const kbd = document.querySelector('[data-testid="sidebar-new-video-btn"] kbd');
      return kbd ? parseFloat(window.getComputedStyle(kbd).opacity) : 0;
    });
    assert.equal(hoveredKbdOpacity, 1, 'Hovering + New video must reveal the ⌘K shortcut hint');
    await page.mouse.move(720, 450);

    // Capture desktop expanded screenshot when SHELL_SCREENSHOT_DIR is set
    const shotDir = process.env.SHELL_SCREENSHOT_DIR;
    if (shotDir) {
      fs.mkdirSync(shotDir, { recursive: true });
      await page.screenshot({ path: path.join(shotDir, 'shell-desktop-1440.png') });
    }

    // Sidebar top-row Search icon opens existing video search (CommandPalette) with input focused; Escape closes it
    await page.getByTestId('topbar-quick-search-btn').click();
    const searchDialog = page.getByRole('dialog');
    await searchDialog.waitFor({ timeout: 3_000 });
    await page.waitForTimeout(80);
    const isInputFocused = await page.evaluate(
      () => document.activeElement?.tagName.toLowerCase() === 'input' && Boolean(document.activeElement?.closest('[role="dialog"]')),
    );
    assert.equal(isInputFocused, true, 'Search icon must open search dialog with its input focused');
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);

    // Collapsing sidebar expands main panel to left edge, keeps Logo + Toggle visible without overlapping Project header, and persists across reload
    await page.getByTestId('topbar-sidebar-toggle').click();
    await page.waitForTimeout(260);
    if (shotDir) {
      await page.screenshot({ path: path.join(shotDir, 'shell-collapsed-1440.png') });
    }
    const collapsedState = await page.evaluate(() => {
      const sb = document.querySelector('[data-testid="workspace-sidebar"]');
      const main = document.querySelector('[data-testid="unified-chat-main"]');
      const logoBtn = document.querySelector('[data-testid="topbar-brand-home"]');
      const toggleBtn = document.querySelector('[data-testid="topbar-sidebar-toggle"]');
      const projBtn = document.querySelector('[data-testid="topbar-project-dropdown-btn"]');
      return {
        sidebarW: sb?.getBoundingClientRect().width ?? -1,
        mainLeft: main?.getBoundingClientRect().left ?? -1,
        hasLogo: Boolean(logoBtn),
        toggleRight: toggleBtn?.getBoundingClientRect().right ?? 0,
        projLeft: projBtn?.getBoundingClientRect().left ?? 0,
      };
    });
    assert.equal(collapsedState.sidebarW, 0, `Collapsed sidebar must collapse to 0px (got ${collapsedState.sidebarW})`);
    assert.equal(collapsedState.mainLeft, 0, 'Main content panel must expand to left edge when sidebar collapses');
    assert.equal(collapsedState.hasLogo, true, 'FRAMORA icon must remain visible to identify app when collapsed');
    assert.ok(
      collapsedState.toggleRight <= collapsedState.projLeft + 1,
      `Collapsed logo/toggle (${collapsedState.toggleRight}) must not overlap project header (${collapsedState.projLeft})`,
    );

    // Reload preserves collapsed sidebar persistence, then Ctrl+B restores expanded 256px sidebar
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });
    const persistedCollapsedW = await page.evaluate(
      () => document.querySelector('[data-testid="workspace-sidebar"]')?.getBoundingClientRect().width ?? -1,
    );
    assert.equal(persistedCollapsedW, 0, 'Collapsed sidebar state must persist across reload');
    await page.keyboard.press('Control+b');
    await page.waitForTimeout(260);
    const restoredW = await page.evaluate(
      () => document.querySelector('[data-testid="workspace-sidebar"]')?.getBoundingClientRect().width ?? 0,
    );
    assert.ok(restoredW >= 250 && restoredW <= 262, `Ctrl+B must restore expanded 256px sidebar (got ${restoredW})`);

    // TopBar New chat creates sibling conversation inside active project folder
    const newChatPromise = page.waitForResponse(
      (res) => res.url().includes('/conversations') && res.request().method() === 'POST',
    );
    await page.getByTestId('topbar-new-chat-btn').click();
    assert.equal((await newChatPromise).status(), 201);
    await page.locator('#sidebar-projects-list').getByText('New chat').first().waitFor({ timeout: 5_000 });

    // Back & Forward buttons use real app navigation history across session transitions
    assert.equal(await page.getByTestId('sidebar-nav-back').isDisabled(), false, 'Back becomes enabled after navigating to New chat');
    await page.getByTestId('sidebar-nav-back').click();
    await page.waitForTimeout(150);
    assert.equal(await page.getByTestId('sidebar-nav-forward').isDisabled(), false, 'Forward becomes enabled after going Back');
    await page.getByTestId('sidebar-nav-forward').click();
    await page.waitForTimeout(150);
    assert.equal(await page.getByTestId('sidebar-nav-forward').isDisabled(), true, 'Forward dims/disables at head again');

    // Sidebar primary "New video" button creates a real new project (POST /api/projects)
    const primaryNewVideoPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/projects') && res.request().method() === 'POST',
    );
    await page.getByTestId('sidebar-new-video-btn').click();
    assert.equal((await primaryNewVideoPromise).status(), 201);

    // 1. Minimal Header Project Switcher + Persisted Aspect Ratio & Duration
    await page.getByTestId('topbar-project-dropdown-btn').click();
    await page.getByTestId('topbar-project-menu').waitFor({ timeout: 3_000 });

    const ratioPatchPromise = page.waitForResponse(
      (res) => res.url().includes('/api/projects/') && res.request().method() === 'PATCH',
    );
    await page.getByTestId('topbar-aspect-ratio-select').selectOption('16:9');
    assert.equal((await ratioPatchPromise).status(), 200);

    const durPatchPromise = page.waitForResponse(
      (res) => res.url().includes('/api/projects/') && res.request().method() === 'PATCH',
    );
    await page.getByTestId('topbar-duration-select').selectOption('60');
    assert.equal((await durPatchPromise).status(), 200);

    // Reload and confirm persisted Aspect Ratio & Duration restored from DB
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });
    await page.getByTestId('topbar-project-dropdown-btn').click();
    assert.equal(await page.getByTestId('topbar-aspect-ratio-select').inputValue(), '16:9');
    assert.equal(await page.getByTestId('topbar-duration-select').inputValue(), '60');
    await page.getByTestId('topbar-project-dropdown-btn').click();

    // 2. Sidebar Projects options menu (Filter, Add Project, Collapse/Expand) works cleanly & quiet empty state has no duplicate button
    const optionsBtn = page.getByTestId('sidebar-projects-options-btn');
    await optionsBtn.waitFor({ timeout: 5_000 });

    // Filter to Running -> quiet "No running projects", zero duplicate + New video button inside projects empty state, then restore All
    await optionsBtn.click();
    await page.getByTestId('sidebar-filter-running').click();
    await page.getByTestId('sidebar-projects-empty').waitFor({ timeout: 3_000 });
    assert.equal(await page.getByTestId('sidebar-projects-empty').locator('button').count(), 0, 'Empty state must have NO duplicate button');
    await optionsBtn.click();
    await page.getByTestId('sidebar-filter-all').click();
    assert.equal(await page.getByTestId('sidebar-projects-empty').count(), 0);

    // Collapse & Expand via Projects options menu
    await optionsBtn.click();
    await page.getByTestId('sidebar-projects-toggle-btn').click();
    assert.equal(await page.locator('#sidebar-projects-list').count(), 0);
    await optionsBtn.click();
    await page.getByTestId('sidebar-projects-toggle-btn').click();
    assert.equal(await page.locator('#sidebar-projects-list').count(), 1);

    // Add project via Projects options menu
    await optionsBtn.click();
    const newProjBtn = page.getByTestId('sidebar-new-project-btn');
    const createProjPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/projects') && res.request().method() === 'POST',
    );
    await newProjBtn.click();
    assert.equal((await createProjPromise).status(), 201);
    await page.locator('#sidebar-projects-list').getByText('Untitled Motion Reel').first().waitFor({ timeout: 5_000 });

    // 3. Inline VideoPreview & MultiTrackTimeline inside Chat + Resizable Divider + FFmpeg MP4 aspect-frame check
    const ratioTarget: Record<'16:9' | '9:16' | '1:1' | '4:5', number> = {
      '16:9': 16 / 9,
      '9:16': 9 / 16,
      '1:1': 1,
      '4:5': 4 / 5,
    };
    const allRatios: Array<'16:9' | '9:16' | '1:1' | '4:5'> = ['16:9', '9:16', '1:1', '4:5'];

    const assertAspectFrameContained = async (
      previewCard: any,
      ratio: '16:9' | '9:16' | '1:1' | '4:5',
      expectedKind?: 'empty' | 'storyboard' | 'video',
      label = '',
    ) => {
      await previewCard.getByTestId(`previewer-ratio-${ratio}`).click();
      await page.waitForTimeout(160);
      const stage = previewCard.getByTestId('previewer-stage-viewport');
      const frame = previewCard.getByTestId('previewer-aspect-frame');
      await frame.waitFor({ timeout: 3_000 });
      const stageBox = await stage.boundingBox();
      const frameBox = await frame.boundingBox();
      assert.ok(stageBox && frameBox, `${label} stage and frame must have bounding boxes`);
      assert.equal(await frame.getAttribute('data-aspect-ratio'), ratio, `${label} frame aspect attr`);
      if (expectedKind) {
        assert.equal(await frame.getAttribute('data-media-kind'), expectedKind, `${label} media kind`);
      }
      assert.ok(
        frameBox.width >= 40 && frameBox.height >= 40,
        `${label} frame visibly rendered (${frameBox.width}x${frameBox.height})`,
      );
      assert.ok(frameBox.x >= stageBox.x - 1 && frameBox.y >= stageBox.y - 1);
      assert.ok(
        frameBox.x + frameBox.width <= stageBox.x + stageBox.width + 1 &&
          frameBox.y + frameBox.height <= stageBox.y + stageBox.height + 1,
      );
      const measuredRatio = frameBox.width / frameBox.height;
      assert.ok(
        Math.abs(measuredRatio - ratioTarget[ratio]) <= 0.06,
        `${label} expected aspect ${ratio} (${ratioTarget[ratio].toFixed(3)}), got ${measuredRatio.toFixed(3)}`,
      );
      if (expectedKind === 'empty') {
        const emptyBox = await previewCard.getByTestId('previewer-empty-state').boundingBox();
        assert.ok(emptyBox, `${label} empty guidance box must be visible`);
        assert.ok(
          emptyBox.y >= stageBox.y - 1 && emptyBox.y + emptyBox.height <= stageBox.y + stageBox.height + 1,
          `${label} empty guidance fits vertically inside stage`,
        );
      }
    };

    const textarea = page.getByTestId('composer-textarea');
    await textarea.fill('Open video preview and multi-track timeline.');
    const previewMsgReq = page.waitForResponse((res) => res.url().includes('/messages') && res.request().method() === 'POST');
    await textarea.press('Enter');
    assert.equal((await previewMsgReq).status(), 201);

    const previewCard = page.getByTestId('chat-artifact-VIDEO_PREVIEW').last();
    await previewCard.waitFor({ timeout: 10_000 });
    if ((await previewCard.getAttribute('data-artifact-expanded')) !== 'true') {
      await previewCard.getByTestId('artifact-toggle-VIDEO_PREVIEW').click();
    }
    await previewCard.getByTestId('unified-previewer').waitFor({ timeout: 5_000 });
    await previewCard.getByTestId('previewer-video-pane').waitFor({ timeout: 3_000 });
    await previewCard.getByTestId('multi-track-timeline').waitFor({ timeout: 3_000 });

    const bodyText = await page.locator('body').innerText();
    assert.ok(!bodyText.includes('60 FPS • Real-time'), 'Must never display fake real-time preview badge');
    assert.ok(!bodyText.includes('NVENC GPU'), 'Must never display fake NVENC GPU log');
    assert.ok(!bodyText.includes('Always approve'), 'Must never display prohibited Always approve action');

    for (const r of allRatios) {
      await assertAspectFrameContained(previewCard, r, 'empty', `empty-${r}`);
    }

    // Playable 9:16 FFmpeg MP4 check inside UnifiedPreviewer RE card
    const videoTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-e2e-preview-'));
    try {
      const sampleMp4Path = path.join(videoTmpDir, 'sample_9x16.mp4');
      const ff = await ffmpeg([
        '-y',
        '-f',
        'lavfi',
        '-t',
        '1.2',
        '-i',
        'color=c=#1E293B:s=180x320:r=24',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        sampleMp4Path,
      ]);
      assert.equal(ff.code, 0, 'Should synthesize 9:16 sample MP4 for preview geometry check');
      const mp4Bytes = fs.readFileSync(sampleMp4Path);

      const videoMediaRoute = '**/api/projects/*/video';
      await page.route(videoMediaRoute, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            project: { aspect_ratio: '9:16' },
            revision: null,
            approval: null,
          }),
        });
      });
      await page.route('**/api/create/render/monitor*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobs: [{ id: 'e2e-job-1', status: 'completed', outputUrl: '/api/render-jobs/e2e-job-1/output' }],
          }),
        });
      });
      await page.route('**/api/render-jobs/e2e-job-1/output', async (route) => {
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(mp4Bytes.length) },
          body: mp4Bytes,
        });
      });

      await page.unroute(videoMediaRoute);
      await page.unroute('**/api/create/render/monitor*');
      await page.unroute('**/api/render-jobs/e2e-job-1/output');
    } finally {
      fs.rmSync(videoTmpDir, { recursive: true, force: true });
    }

    // Deleted /app/studios/* redirect cleanly into /legacy-ui
    await page.goto(`${baseUrl}/app/studios/create`, { waitUntil: 'networkidle' });
    await page.waitForURL('**/legacy-ui');
    await page.goto(`${baseUrl}/app/studios/edit`, { waitUntil: 'networkidle' });
    await page.waitForURL('**/legacy-ui');
    await page.locator('[data-testid="unified-chat-main"][data-workspace-ready="true"]').waitFor({ timeout: 10_000 });

    // Accessibility check: Command Palette dialog & Esc dismissal
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ timeout: 3_000 });
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('dialog').count(), 0);

    // Responsive Sweep across 1920, 1440, 1365, 1024, 768, 390px + drawer behavior (< 1024px)
    for (const vp of [
      { width: 1920, height: 1080 },
      { width: 1440, height: 900 },
      { width: 1365, height: 768 },
      { width: 1024, height: 768 },
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(160);
      const metrics = await page.evaluate(() => {
        const sb = document.querySelector('[data-testid="workspace-sidebar"]');
        return {
          scrollW: document.documentElement.scrollWidth,
          innerW: window.innerWidth,
          sidebarState: sb?.getAttribute('data-sidebar-state'),
          sidebarW: sb?.getBoundingClientRect().width ?? 0,
        };
      });
      assert.ok(
        metrics.scrollW <= metrics.innerW + 1,
        `Horizontal overflow detected at ${vp.width}x${vp.height}: scrollWidth=${metrics.scrollW} > innerWidth=${metrics.innerW}`,
      );
      if (vp.width >= 1024) {
        assert.equal(metrics.sidebarState, 'expanded', `Expected expanded docked sidebar at ${vp.width}px`);
        assert.ok(metrics.sidebarW >= 250 && metrics.sidebarW <= 260, `Expected 250-260px sidebar at ${vp.width}px`);
      } else {
        assert.equal(metrics.sidebarState, 'closed', `Expected closed drawer initially at ${vp.width}px`);
        await page.getByTestId('topbar-sidebar-toggle').click();
        await page.locator('[data-testid="workspace-sidebar"][data-sidebar-state="drawer-open"]').waitFor({ timeout: 3_000 });
        if (shotDir && vp.width === 390) {
          await page.waitForTimeout(220);
          await page.screenshot({ path: path.join(shotDir, 'shell-mobile-drawer.png') });
        }
        const bodyOverflow = await page.evaluate(() => document.body.style.overflow);
        assert.equal(bodyOverflow, 'hidden', `Background scroll must lock when drawer opens at ${vp.width}px`);
        await page.keyboard.press('Escape');
        await page.locator('[data-testid="workspace-sidebar"][data-sidebar-state="closed"]').waitFor({ timeout: 3_000 });
        const restoredFocusId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
        assert.equal(restoredFocusId, 'topbar-sidebar-toggle', 'Closing drawer on Escape must restore focus to sidebar toggle');
      }
    }

    assert.deepEqual(pageErrors, []);
    await ctx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase().catch(() => {});
  }
});
