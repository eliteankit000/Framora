#!/usr/bin/env node
/**
 * FRAMORA Desktop HyperFrames-format supervised worker (JSONL protocol v1).
 *
 * Implements the verified HyperFrames deterministic contract:
 * - Static validation before launching headless Chromium
 * - Virtual clock (`window.__HF_VIRTUAL_TIME__`) + per-frame seeded mulberry32 PRNG
 * - Frame stepping `t = frame / fps` via `window.__HF_SEEK_TO__(t)`
 * - Zero external network egress: route blocker aborts all http/https/ws/wss requests
 * - Strict `scratchDir` path containment
 *
 * Uses existing `playwright-core` + host Chrome so zero duplicate Chromium download
 * bloats disk space. Adapter seam supports switching to `@hyperframes/cli` (`0.10.74`,
 * Apache-2.0) once managed runtime installation is enabled in Phase 8 Tool Manager.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { chromium } from 'playwright-core';
import { validateHyperFramesComposition } from './validate_composition.mjs';

const PROTOCOL_VERSION = 1;

function resolveChromePath(configuredPath) {
  if (configuredPath) return String(configuredPath);
  if (process.env.CHROME_PATH) return String(process.env.CHROME_PATH);
  const candidates = [
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['PROGRAMFILES(X86)'] && path.join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ].filter(Boolean);
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return '';
}

function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function safePath(scratchDir, relName) {
  if (!relName || relName.includes('\0') || relName.includes(':') || relName.startsWith('/') || relName.startsWith('\\')) {
    throw new Error(`Unsafe path rejected: ${relName}`);
  }
  if (relName.split(/[\\/]/).includes('..')) {
    throw new Error(`Path traversal rejected: ${relName}`);
  }
  const root = path.resolve(scratchDir);
  const target = path.resolve(root, relName);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(`Path escapes scratchDir: ${relName}`);
  }
  return target;
}

function sha256File(fp) {
  const bytes = fs.readFileSync(fp);
  return {
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
  };
}

async function readFirstLine() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    rl.close();
    return line;
  }
  return '';
}

async function main() {
  const raw = await readFirstLine();
  if (!raw) {
    emit({ type: 'job.error', jobId: 'unknown', code: 'EMPTY_STDIN', message: 'No job.start received', retryable: false });
    process.exit(1);
  }
  const msg = JSON.parse(raw);
  const jobId = String(msg.jobId || 'unknown');
  if (msg.type !== 'job.start' || msg.protocolVersion !== PROTOCOL_VERSION) {
    emit({ type: 'job.error', jobId, code: 'INVALID_PROTOCOL', message: 'Expected job.start v1', retryable: false });
    process.exit(1);
  }

  let browser = null;
  try {
    const scratchDir = path.resolve(String(msg.scratchDir));
    fs.mkdirSync(scratchDir, { recursive: true });
    const inputs = msg.inputs || {};
    const config = msg.config || {};

    const htmlRel = String(inputs.compositionFile || 'composition.html');
    const htmlPath = safePath(scratchDir, htmlRel);
    const htmlSource = fs.readFileSync(htmlPath, 'utf8');

    const skipStatic = Boolean(config.testBypassStaticValidationOnly);
    if (!skipStatic) {
      const check = validateHyperFramesComposition(htmlSource);
      if (!check.valid) {
        emit({
          type: 'job.error',
          jobId,
          code: 'COMPOSITION_VALIDATION_FAILED',
          message: check.issues.map((i) => `${i.id}: ${i.reason}`).join('; '),
          retryable: false,
        });
        process.exit(3);
      }
    }

    const width = Math.max(16, Math.min(3840, Number(config.width || 540)));
    const height = Math.max(16, Math.min(3840, Number(config.height || 960)));
    const fps = Math.max(1, Math.min(60, Number(config.fps || 10)));
    const durationSec = Math.max(0.2, Math.min(120, Number(config.durationSec || 1.5)));
    const seed = Number(config.seed || 42) >>> 0;
    const totalFrames = Math.max(1, Math.floor(durationSec * fps));
    const chromePath = resolveChromePath(config.chromePath);
    if (!chromePath || !fs.existsSync(chromePath)) {
      throw new Error('Chromium executable not found; install Google Chrome or set CHROME_PATH.');
    }

    browser = await chromium.launch({
      executablePath: chromePath,
      headless: true,
      chromiumSandbox: true,
      args: [
        '--disable-background-networking',
        '--disable-default-apps',
        '--disable-sync',
        '--disable-extensions',
        '--no-first-run',
        '--mute-audio',
        '--host-resolver-rules=MAP * ~NOTFOUND',
        '--force-color-profile=srgb',
      ],
    });

    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    let blockedRequests = 0;

    // Hard network egress block: only data: / about:blank / local scratchDir files allowed
    await page.route('**/*', async (route) => {
      const url = route.request().url();
      if (url.startsWith('data:') || url.startsWith('about:') || url.startsWith('blob:')) {
        return route.continue();
      }
      if (url.startsWith('file:///')) {
        const cleanFile = decodeURIComponent(url.replace(/^file:\/\/\//, '')).replace(/\//g, path.sep);
        const resolved = path.resolve(cleanFile);
        if (resolved === scratchDir || resolved.startsWith(scratchDir + path.sep)) {
          return route.continue();
        }
      }
      blockedRequests += 1;
      return route.abort('blockedbyclient');
    });

    // Inject deterministic virtual clock + mulberry32 seeded PRNG before page scripts run
    await page.addInitScript(({ initialSeed }) => {
      let s = initialSeed >>> 0;
      const mulberry32 = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      let vTimeMs = 0;
      Object.defineProperty(window, '__HF_VIRTUAL_TIME__', {
        get: () => vTimeMs,
        set: (v) => { vTimeMs = Number(v) || 0; },
      });
      Math.random = mulberry32;
      Date.now = () => 1700000000000 + Math.floor(vTimeMs);
      performance.now = () => vTimeMs;
    }, { initialSeed: seed });

    await page.setContent(htmlSource, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(80);

    const framesSubdir = String(config.framesDir || 'frames');
    const framesDir = safePath(scratchDir, framesSubdir);
    fs.mkdirSync(framesDir, { recursive: true });

    const frameHashes = [];
    for (let f = 0; f < totalFrames; f++) {
      const t = f / fps;
      await page.evaluate((timeSec) => {
        window.__HF_VIRTUAL_TIME__ = timeSec * 1000;
        if (typeof window.__HF_SEEK_TO__ === 'function') {
          window.__HF_SEEK_TO__(timeSec);
        }
      }, t);

      const relFrame = `${framesSubdir}/frame_${String(f).padStart(5, '0')}.png`;
      const absFrame = safePath(scratchDir, relFrame);
      await page.screenshot({ path: absFrame, type: 'png', animations: 'disabled' });
      const { sha256, bytes } = sha256File(absFrame);
      frameHashes.push(sha256);

      emit({
        type: 'artifact',
        jobId,
        path: relFrame,
        sha256,
        bytes,
        kind: 'frame_png',
      });
      emit({
        type: 'progress',
        jobId,
        phase: 'render_frames',
        current: f + 1,
        total: totalFrames,
        pct: Math.round(((f + 1) / totalFrames) * 1000) / 10,
        etaMs: null,
      });
    }

    emit({
      type: 'job.done',
      jobId,
      status: 'ok',
      metrics: {
        engine: 'hyperframes-compat-v0.10.74',
        framesRendered: totalFrames,
        fps,
        durationSec,
        width,
        height,
        seed,
        blockedRequests,
        combinedHash: crypto.createHash('sha256').update(frameHashes.join(',')).digest('hex'),
      },
    });
  } catch (err) {
    emit({
      type: 'job.error',
      jobId,
      code: 'HYPERFRAMES_RENDER_FAILED',
      message: String(err?.message || err).slice(-2000),
      retryable: false,
    });
    process.exit(1);
  } finally {
    if (browser) await browser.close();
  }
}

void main();
