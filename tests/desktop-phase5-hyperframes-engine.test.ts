import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validateHyperFramesComposition } from '../workers/hyperframes-worker/validate_composition.mjs';

test('Phase 5 HyperFrames engine: static validator blocks unsafe code, real Chromium renders bit-exact deterministic frames, blocks network egress, and encodes full-motion MP4 via FFmpeg QA', () => {
  const tplPath = path.resolve('workers/hyperframes-worker/templates/kinetic_typography.html');
  const tplHtml = fs.readFileSync(tplPath, 'utf8');
  const workerMjs = path.resolve('workers/hyperframes-worker/hyperframes_worker.mjs');
  const ffmpegWorker = path.resolve('workers/ffmpeg-worker/ffmpeg_worker.py');

  // 1. Static validator accepts clean template & blocks malicious constructs
  assert.equal(validateHyperFramesComposition(tplHtml).valid, true);
  for (const evil of [
    '<div data-composition-id="x" data-duration="1"><script src="https://evil.test/a.js"></script><script>window.__HF_SEEK_TO__=()=>{}</script></div>',
    '<div data-composition-id="x" data-duration="1"><script>fetch("https://evil.test");window.__HF_SEEK_TO__=()=>{}</script></div>',
    '<div data-composition-id="x" data-duration="1"><script>eval("1");window.__HF_SEEK_TO__=()=>{}</script></div>',
    '<div data-composition-id="x" data-duration="1"><script>window.__TAURI_INTERNALS__.invoke("x");window.__HF_SEEK_TO__=()=>{}</script></div>',
  ]) {
    assert.equal(validateHyperFramesComposition(evil).valid, false);
  }

  const scratchA = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-hf-a-'));
  const scratchB = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-hf-b-'));
  try {
    fs.writeFileSync(path.join(scratchA, 'composition.html'), tplHtml, 'utf8');
    fs.writeFileSync(path.join(scratchB, 'composition.html'), tplHtml, 'utf8');

    const mkJob = (jobId: string, scratchDir: string) => ({
      type: 'job.start',
      protocolVersion: 1,
      jobId,
      nodeId: 'hf_kinetic',
      scratchDir,
      inputs: { compositionFile: 'composition.html' },
      config: { width: 540, height: 960, fps: 10, durationSec: 1.5, seed: 1337, framesDir: 'frames' },
      limits: { maxMemoryMb: 1024, maxProcesses: 8, timeoutMs: 60000, allowNetwork: false, allowGpu: true },
    });

    // 2. Run A & Run B -> verify 15/15 frames are BIT-FOR-BIT SHA-256 identical!
    const runA = spawnSync('node', [workerMjs], { input: JSON.stringify(mkJob('hf_a', scratchA)) + '\n', encoding: 'utf8', timeout: 60_000 });
    assert.equal(runA.status, 0, `hf_a failed: ${runA.stderr} ${runA.stdout}`);
    const runB = spawnSync('node', [workerMjs], { input: JSON.stringify(mkJob('hf_b', scratchB)) + '\n', encoding: 'utf8', timeout: 60_000 });
    assert.equal(runB.status, 0, `hf_b failed: ${runB.stderr} ${runB.stdout}`);

    const evA = runA.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const evB = runB.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const doneA = evA.find((e) => e.type === 'job.done');
    const doneB = evB.find((e) => e.type === 'job.done');
    const artsA = evA.filter((e) => e.type === 'artifact' && e.kind === 'frame_png');
    const artsB = evB.filter((e) => e.type === 'artifact' && e.kind === 'frame_png');
    assert.equal(artsA.length, 15);
    assert.equal(artsB.length, 15);
    let exactMatches = 0;
    for (let i = 0; i < artsA.length; i++) {
      if (artsA[i].sha256 === artsB[i].sha256) exactMatches += 1;
    }
    assert.equal(exactMatches, 15, `Expected 15/15 deterministic frames, matched ${exactMatches}`);
    assert.equal(doneA.metrics.combinedHash, doneB.metrics.combinedHash);

    // 3. Test Chromium runtime network egress blocker directly (bypassing static validator only in test)
    const leakDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-hf-leak-'));
    try {
      fs.writeFileSync(
        path.join(leakDir, 'composition.html'),
        '<div data-composition-id="leak" data-duration="0.2"><script>fetch("https://example.com/leak").catch(()=>{});window.__HF_SEEK_TO__=()=>{};</script></div>',
        'utf8',
      );
      const leakRun = spawnSync('node', [workerMjs], {
        input: JSON.stringify({
          ...mkJob('hf_leak', leakDir),
          config: { width: 320, height: 240, fps: 5, durationSec: 0.2, seed: 1, testBypassStaticValidationOnly: true },
        }) + '\n',
        encoding: 'utf8',
        timeout: 45_000,
      });
      assert.equal(leakRun.status, 0, leakRun.stdout);
      const leakDone = leakRun.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'job.done');
      assert.ok(leakDone.metrics.blockedRequests >= 1, `Expected Chromium route guard to block leak request, got ${leakDone.metrics.blockedRequests}`);
    } finally {
      fs.rmSync(leakDir, { recursive: true, force: true });
    }

    // 4. Assemble ALL 15 real HyperFrames PNG frames into real playable 1.5s MP4 via ffmpeg_worker image_sequence mode + QA
    const rEnc = spawnSync('python', [ffmpegWorker], {
      input: JSON.stringify({
        type: 'job.start',
        protocolVersion: 1,
        jobId: 'hf_mp4_qa',
        nodeId: 'encode',
        scratchDir: scratchA,
        inputs: {
          mode: 'image_sequence',
          framesDir: 'frames',
          pattern: 'frame_%05d.png',
          sourceFps: 10,
          frameCount: 15,
        },
        config: { profileId: 'preview_540x960', outputFile: 'hyperframes_out.mp4', qaFile: 'hyperframes_qa.json', allowHardware: true },
        limits: { maxMemoryMb: 1024, maxProcesses: 8, timeoutMs: 120000, allowNetwork: false, allowGpu: true },
      }) + '\n',
      encoding: 'utf8',
      timeout: 90_000,
    });
    assert.equal(rEnc.status, 0, `ffmpeg image_sequence assembly failed: ${rEnc.stderr} ${rEnc.stdout}`);
    const qa = JSON.parse(fs.readFileSync(path.join(scratchA, 'hyperframes_qa.json'), 'utf8'));
    assert.equal(qa.overallPass, true);
    // Copy one rendered sample frame to a portable artifact directory so it can be visually inspected
    const shotDir = process.env.FRAMORA_PHASE5_ARTIFACT_DIR || path.join(os.tmpdir(), 'framora-desktop-phase5');
    fs.mkdirSync(shotDir, { recursive: true });
    fs.copyFileSync(path.join(scratchA, 'frames', 'frame_00010.png'), path.join(shotDir, 'hyperframes-frame-10.png'));
    console.log('PHASE5_HF_RESULT=' + JSON.stringify({
      exactDeterministicFrames: `${exactMatches}/15`,
      combinedHash: doneA.metrics.combinedHash.slice(0, 16),
      mp4Bytes: qa.fileSizeBytes,
      mp4DurationSec: qa.durationSec,
      mp4Encoder: qa.encoder.selected,
      integratedLufs: qa.integratedLufs,
      overallPass: qa.overallPass,
    }));
  } finally {
    fs.rmSync(scratchA, { recursive: true, force: true });
    fs.rmSync(scratchB, { recursive: true, force: true });
  }
});
