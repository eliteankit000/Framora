import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('Phase 4 real end-to-end render: legacy-worker PNGs -> FFmpeg encode (HW probe/fallback + loudnorm) -> playable MP4 + mandatory QA + fail-closed black QA', () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-p4-ffmpeg-'));
  const legacyWorker = path.resolve('workers/legacy-worker/legacy_worker.py');
  const ffmpegWorker = path.resolve('workers/ffmpeg-worker/ffmpeg_worker.py');
  const cleanEnv: NodeJS.ProcessEnv = {
    SYSTEMROOT: process.env.SYSTEMROOT,
    WINDIR: process.env.WINDIR,
    PATH: process.env.PATH,
    TEMP: scratch,
    TMP: scratch,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
  };

  try {
    // 1. Render 2 real PNG shots via legacy-worker (Pillow 13 + Windows font override)
    const shotsJob = {
      type: 'job.start',
      protocolVersion: 1,
      jobId: 'job_p4_shots',
      nodeId: 'shots',
      scratchDir: scratch,
      inputs: {
        shots: [
          {
            file: 'shot_000.png',
            width: 540,
            height: 960,
            palette: ['#080808', '#181818'],
            accent: '#D97757',
            ink: '#F5F5F5',
            beat: 'Hook',
            duration: 1.5,
            text: 'FRAMORA Local Render',
          },
          {
            file: 'shot_001.png',
            width: 540,
            height: 960,
            palette: ['#181818', '#080808'],
            accent: '#D97757',
            ink: '#F5F5F5',
            beat: 'Payoff',
            duration: 1.5,
            text: 'Verified Real MP4 Output',
          },
        ],
      },
      config: {},
      limits: { maxMemoryMb: 512, maxProcesses: 4, timeoutMs: 30000, allowNetwork: false, allowGpu: false },
    };
    const rShots = spawnSync('python', [legacyWorker], {
      input: JSON.stringify(shotsJob) + '\n',
      env: cleanEnv,
      cwd: scratch,
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(rShots.status, 0, `legacy_worker failed: ${rShots.stderr} ${rShots.stdout}`);

    // 2. Real FFmpeg encode + HW encoder probe w/ fallback + -14 LUFS loudnorm + mandatory QA
    const encodeJob = {
      type: 'job.start',
      protocolVersion: 1,
      jobId: 'job_p4_mp4',
      nodeId: 'encode_qa',
      scratchDir: scratch,
      inputs: {
        mode: 'shots',
        shots: [
          { file: 'shot_000.png', duration: 1.5 },
          { file: 'shot_001.png', duration: 1.5 },
        ],
      },
      config: {
        profileId: 'preview_540x960',
        outputFile: 'final_preview.mp4',
        qaFile: 'qa_report.json',
        allowHardware: true,
      },
      limits: { maxMemoryMb: 1024, maxProcesses: 8, timeoutMs: 120000, allowNetwork: false, allowGpu: true },
    };
    const rEnc = spawnSync('python', [ffmpegWorker], {
      input: JSON.stringify(encodeJob) + '\n',
      env: cleanEnv,
      cwd: scratch,
      encoding: 'utf8',
      timeout: 120_000,
    });
    assert.equal(rEnc.status, 0, `ffmpeg_worker failed: ${rEnc.stderr} ${rEnc.stdout}`);

    const events = rEnc.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    const mp4Art = events.find((e) => e.type === 'artifact' && e.kind === 'video_mp4');
    const qaArt = events.find((e) => e.type === 'artifact' && e.kind === 'qa_json');
    const done = events.find((e) => e.type === 'job.done');
    assert.ok(mp4Art, 'MP4 artifact event emitted');
    assert.ok(qaArt, 'QA JSON artifact event emitted');
    assert.ok(done && done.status === 'ok', 'job.done ok emitted');

    const mp4Path = path.join(scratch, mp4Art.path);
    const mp4Bytes = fs.readFileSync(mp4Path);
    const actualSha = crypto.createHash('sha256').update(mp4Bytes).digest('hex');
    assert.equal(mp4Art.sha256, actualSha);
    assert.equal(mp4Art.bytes, mp4Bytes.length);

    const qa = JSON.parse(fs.readFileSync(path.join(scratch, qaArt.path), 'utf8'));
    console.log('PHASE4_QA_RESULT=' + JSON.stringify({
      overallPass: qa.overallPass,
      durationSec: qa.durationSec,
      width: qa.width,
      height: qa.height,
      videoCodec: qa.videoCodec,
      audioCodec: qa.audioCodec,
      pixFmt: qa.pixFmt,
      integratedLufs: qa.integratedLufs,
      truePeakDbtp: qa.truePeakDbtp,
      encoder: qa.encoder,
      ffmpegLicense: qa.ffmpegLicense,
      fileSizeBytes: qa.fileSizeBytes,
    }));
    assert.equal(qa.overallPass, true);
    assert.equal(qa.width, 540);
    assert.equal(qa.height, 960);
    assert.equal(qa.pixFmt, 'yuv420p');
    assert.equal(qa.audioCodec, 'aac');
    assert.equal(qa.ffmpegLicense.licenseTier, 'gpl');
    assert.equal(qa.ffmpegLicense.safeForProprietaryBundle, false);

    // 3. Fail-closed QA check: all-black render MUST emit job.error (QA_FAILED), never job.done ok
    const blackJob = {
      ...encodeJob,
      jobId: 'job_p4_black_fail',
      inputs: { mode: 'solid_black_test', durationSec: 2.0 },
      config: { profileId: 'preview_540x960', outputFile: 'black.mp4', qaFile: 'qa_black.json', allowHardware: false },
    };
    const rBlack = spawnSync('python', [ffmpegWorker], {
      input: JSON.stringify(blackJob) + '\n',
      env: cleanEnv,
      cwd: scratch,
      encoding: 'utf8',
      timeout: 60_000,
    });
    assert.equal(rBlack.status, 2, `Expected QA_FAILED exit 2, got ${rBlack.status}: ${rBlack.stdout}`);
    const blackEvents = rBlack.stdout.trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
    assert.ok(blackEvents.some((e) => e.type === 'job.error' && e.code === 'QA_FAILED'));
    assert.ok(!blackEvents.some((e) => e.type === 'job.done'));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
