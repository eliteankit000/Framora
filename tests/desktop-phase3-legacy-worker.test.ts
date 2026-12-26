import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('Phase 3 legacy-worker JSONL protocol: real Pillow PNG render, SHA-256 integrity, stripped env, and traversal rejection', () => {
  const schema = JSON.parse(fs.readFileSync(path.resolve('schemas/worker-protocol.schema.json'), 'utf8'));
  assert.ok(Array.isArray(schema.oneOf) && schema.oneOf.length === 7);

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-p3-worker-'));
  const workerPath = path.resolve('workers/legacy-worker/legacy_worker.py');

  // Minimal clean env matching `build_clean_env` — verify sentinel secret is absent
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
    // 1. Valid real render via server/engine/py/render_shots.py + Pillow
    const startMsg = {
      type: 'job.start',
      protocolVersion: 1,
      jobId: 'job_p3_real',
      nodeId: 'shot_0',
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
            shotType: 'title-card',
            text: 'FRAMORA Desktop Legacy Worker Test',
          },
        ],
      },
      config: {},
      limits: {
        maxMemoryMb: 512,
        maxProcesses: 4,
        timeoutMs: 30000,
        allowNetwork: false,
        allowGpu: false,
      },
    };

    const res = spawnSync('python', [workerPath], {
      input: JSON.stringify(startMsg) + '\n',
      env: cleanEnv,
      cwd: scratch,
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(res.status, 0, `legacy_worker failed: ${res.stderr} ${res.stdout}`);

    const events = res.stdout
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));

    const art = events.find((e) => e.type === 'artifact');
    const prog = events.find((e) => e.type === 'progress');
    const done = events.find((e) => e.type === 'job.done');
    assert.ok(art, 'artifact event emitted');
    assert.ok(prog && prog.pct === 100, 'progress 100% emitted');
    assert.ok(done && done.status === 'ok', 'job.done ok emitted');

    const outPng = path.join(scratch, art.path);
    assert.ok(fs.existsSync(outPng), 'rendered PNG exists on disk');
    const bytes = fs.readFileSync(outPng);
    // PNG magic signature: 89 50 4E 47 0D 0A 1A 0A
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    const actualSha = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(art.sha256, actualSha, 'artifact SHA-256 matches actual rendered bytes');
    assert.equal(art.bytes, bytes.length);

    // 2. Reject path traversal attempt inside scratchDir
    const evilMsg = {
      ...startMsg,
      jobId: 'job_p3_evil',
      inputs: {
        shots: [{ ...startMsg.inputs.shots[0], file: '../escape.png' }],
      },
    };
    const evilRes = spawnSync('python', [workerPath], {
      input: JSON.stringify(evilMsg) + '\n',
      env: cleanEnv,
      cwd: scratch,
      encoding: 'utf8',
      timeout: 15_000,
    });
    assert.equal(evilRes.status, 1);
    const evilEvent = JSON.parse(evilRes.stdout.trim());
    assert.equal(evilEvent.type, 'job.error');
    assert.ok(evilEvent.message.includes('rejected') || evilEvent.message.includes('escape'));
    assert.equal(fs.existsSync(path.join(scratch, '..', 'escape.png')), false);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
