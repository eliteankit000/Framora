import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const { STORAGE_DIR, closeDatabase, db, now, uid, withTransaction } = await import('../server/db.ts');
const { resolveContainedStoragePath } = await import('../server/lib/media-probe-worker.ts');
const {
  generateStructuredScriptOutsideTx,
  prepareScriptGenerationTx,
  executeScriptWriterExternal,
} = await import('../server/lib/create-mode/scripts.ts');
const {
  runCreateModeOrchestratorOutsideTx,
} = await import('../server/lib/create-mode/orchestrator.ts');

test('Phase 1 Contract: resolveContainedStoragePath blocks traversal & accepts contained keys', () => {
  const safe = resolveContainedStoragePath('storage/assets/usr_1/clip.mp4', STORAGE_DIR);
  assert.ok(safe && safe.endsWith(path.join('assets', 'usr_1', 'clip.mp4')));

  assert.equal(resolveContainedStoragePath('../../../etc/passwd', STORAGE_DIR), null);
  assert.equal(resolveContainedStoragePath('storage/assets/../../secret.txt', STORAGE_DIR), null);
  assert.equal(resolveContainedStoragePath('/abs/path/file.mp4', STORAGE_DIR), null);
  assert.equal(resolveContainedStoragePath('C:\\Windows\\System32\\cmd.exe', STORAGE_DIR), null);
  assert.equal(resolveContainedStoragePath('storage/bad\0key.mp4', STORAGE_DIR), null);
});

test('Phase 1 Contract: R1 028 migration file defines outbox, backfill, trigger, and worker RPCs', () => {
  const migPath = path.resolve(process.cwd(), 'server', 'migrations', '028_r1_render_outbox_and_rpcs.sql');
  const sql = fs.readFileSync(migPath, 'utf8');

  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.render_outbox') || sql.includes('CREATE TABLE IF NOT EXISTS render_outbox'));
  assert.ok(sql.includes('ENABLE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('FORCE ROW LEVEL SECURITY'));
  assert.ok(sql.includes('trg_fn_enforce_plan_approval_eligible'));
  assert.ok(sql.includes('record_payment_webhook_event'));
  assert.ok(sql.includes('complete_payment_webhook_event'));
  assert.ok(sql.includes('claim_render_job_by_id'));
  assert.ok(sql.includes('renew_render_job_lease'));
  assert.ok(sql.includes('reconcile_dead_letter_outbox'));
  assert.ok(sql.includes('settle_credit_reservation'));
});

test('Phase 1 Contract: Create script gen separates external OpenAI HTTP calls from DB transactions & orchestrator avoids Studio hints and forged rights', async () => {
  const userId = uid('usr_cm_p1');
  const projectId = uid('prj_cm_p1');
  const convId = uid('cnv_cm_p1');
  const assetId = uid('ast_cm_p1');
  const timestamp = now();

  try {
    await db.prepare(
      `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, created_at)
       VALUES (?, ?, 'hash', 'Phase1 User', 'user', true, ?)`,
    ).run(userId, `${userId}@framora.test`, timestamp);

    await db.prepare(
      `INSERT INTO projects (id, user_id, title, name, description, aspect_ratio, format, target_duration_sec, language, created_at, updated_at)
       VALUES (?, ?, 'Phase1 Project', 'Phase1 Project', '', '9:16', 'short', 30, 'en', ?, ?)`,
    ).run(projectId, userId, timestamp, timestamp);

    await db.prepare(
      `INSERT INTO conversations (id, project_id, user_id, title, aspect_ratio, active_composer_mode, created_at, updated_at)
       VALUES (?, ?, ?, 'Create Conv', '9:16', 'create', ?, ?)`,
    ).run(convId, projectId, userId, timestamp, timestamp);

    await db.prepare(
      `INSERT INTO project_assets (id, project_id, user_id, kind, filename, original_name, mime, detected_mime, size, checksum, storage_key, status, created_at)
       VALUES (?, ?, ?, 'reference_image', 'mood.png', 'mood.png', 'image/png', 'image/png', 120, 'chk', 'storage/assets/test/mood.png', 'ready', ?)`,
    ).run(assetId, projectId, userId, timestamp);

    const prepResult = await withTransaction(
      { tenantId: userId, userId, roleContext: 'api', purpose: 'test_prep_script' },
      (tx) =>
        prepareScriptGenerationTx(tx, {
          userId,
          projectId,
          topic: 'How optical cables transmit light',
          targetDurationSec: 30,
          targetWordCount: 70,
          openaiApiKey: 'test-openai-key',
        }),
    );
    assert.equal(prepResult.blocked, false);

    let txActiveDuringFetch = false;
    const mockFetch: typeof fetch = async () => {
      // Verify no active DB transaction is open when calling fetch
      const row = await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get() as any;
      txActiveDuringFetch = Boolean(row?.txid);
      return new Response(
        JSON.stringify({
          usage: { total_tokens: 180 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Optical Signals Explained',
                  segments: [
                    { type: 'hook', text: 'Glass fibers bend light around corners.', writingDirection: 'Punchy', deliverySuggestion: 'curious' },
                    { type: 'conclusion', text: 'Total internal reflection keeps every pulse crisp.', writingDirection: 'Clear', deliverySuggestion: 'confident' },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const externalOut = await executeScriptWriterExternal(prepResult.prep, mockFetch);
    assert.equal(txActiveDuringFetch, false);
    assert.equal(externalOut.generationMode, 'openai');
    assert.equal(externalOut.segments.length, 2);

    const fullOutside = await generateStructuredScriptOutsideTx({
      userId,
      projectId,
      topic: 'How photonics switches work',
      targetDurationSec: 30,
      targetWordCount: 70,
      openaiApiKey: 'test-openai-key',
      fetchFn: mockFetch,
    });
    assert.equal(fullOutside.blocked, false);
    assert.ok(fullOutside.scriptId);

    const orchRes = await runCreateModeOrchestratorOutsideTx({
      userId,
      userEmail: `${userId}@framora.test`,
      conversationId: convId,
      projectId,
      prompt: 'Write a script about solar panels and prepare render',
      attachments: [assetId],
      attachmentRightsConfirmed: { [assetId]: false },
      autoExecuteSafeActions: true,
    });

    // Rights must NOT be auto-confirmed when user passed false/omitted
    const metaRow = await db.prepare(
      `SELECT rights_confirmed FROM cm_project_asset_metadata WHERE user_id = ? AND asset_id = ?`,
    ).get(userId, assetId) as any;
    assert.equal(Boolean(metaRow?.rights_confirmed), false);

    // Zero hardcoded Studio hints emitted
    const joinedSuggested = orchRes.suggestedActions.join(' ');
    assert.ok(!joinedSuggested.includes('Open Create Studio'));
    assert.ok(!joinedSuggested.includes('Open Script Studio'));
    assert.ok(!joinedSuggested.includes('Open Brand Intelligence'));
    for (const act of orchRes.proposedActions) {
      assert.equal(act.studioTab, undefined);
    }

    // Generative UI artifacts emitted cleanly
    const genArts = (orchRes.structuredParts as any)?.generativeArtifacts;
    assert.ok(Array.isArray(genArts) && genArts.length >= 1);
    assert.ok(genArts.some((a: any) => a.type === 'create_progress_tracker'));
    assert.ok(genArts.some((a: any) => a.type === 'create_composer_proposal'));
  } finally {
    await closeDatabase().catch(() => {});
  }
});
