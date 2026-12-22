import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const { db, closeDatabase, now, uid, withTransaction } = await import('../server/db.ts');
const {
  WRITING_STYLE_CATALOG,
  analyzeReferenceWritingStyleOutsideTx,
  approveScriptRevisionTx,
  calibrateScriptLength,
  composerEditScriptOutsideTx,
  computeScriptRevisionDiff,
  createScriptRevisionTx,
  generateStructuredScriptOutsideTx,
  runWritingStyleQa,
} = await import('../server/lib/create-mode/scripts.ts');
const { runCreateModeOrchestratorOutsideTx } = await import('../server/lib/create-mode/orchestrator.ts');

test('Phase 4 Writing Styles & Calibration: outside-TX OpenAI cadence extraction, copyright guard, WPM formulas & QA', async () => {
  assert.equal(WRITING_STYLE_CATALOG.length, 14);
  assert.equal(calibrateScriptLength({ language: 'en', targetDurationSec: 60 }).expectedWpm, 140);
  assert.equal(calibrateScriptLength({ language: 'hi', targetDurationSec: 60 }).expectedWpm, 120);
  assert.equal(calibrateScriptLength({ language: 'hinglish', targetDurationSec: 60 }).expectedWpm, 130);
  assert.ok(calibrateScriptLength({ language: 'en', targetDurationSec: 60, pauseIntensity: 'dramatic' }).expectedWpm < 140);

  let txActive = false;
  let capturedPrompt = '';
  const styleOut = await analyzeReferenceWritingStyleOutsideTx({
    referenceText: 'Why did the optical cavity drift overnight? Wait two seconds and watch the interferogram shift cleanly.',
    baseStyle: 'investigative_documentary',
    openaiApiKey: 'test-ws-key',
    fetchFn: async (_url, init) => {
      const txRow = (await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get()) as any;
      txActive = Boolean(txRow?.txid);
      capturedPrompt = String(init?.body || '');
      return new Response(
        JSON.stringify({
          usage: { total_tokens: 180 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  hookStructure: 'Question-led visual puzzle',
                  sentenceLengthProfile: 'Balanced spoken cadence',
                  avgWordsPerSentence: 11.5,
                  vocabularyTone: 'Analytical and crisp',
                  storytellingApproach: 'Evidence-led reveal',
                  pacing: 'measured',
                  suspenseStyle: 'Calm curiosity buildup',
                  humorLevel: 'none',
                  explanationDepth: 'intermediate',
                  transitionsStyle: 'Causal demonstration bridges',
                  ctaPlacement: 'closing',
                  recommendedBaseStyle: 'investigative_documentary',
                  qaWarnings: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  assert.equal(txActive, false);
  assert.ok(capturedPrompt.includes('<REFERENCE_SCRIPT_SAMPLE>'));
  assert.equal((styleOut.analysis as any).extractionMode, 'openai');
  assert.ok(String(styleOut.analysis.copyrightNotice).includes('never reproduced'));

  const qa = runWritingStyleQa({
    name: 'Test Hybrid',
    baseStyle: 'investigative_documentary',
    isHybrid: true,
    hybridComponents: ['investigative_documentary'],
  });
  assert.equal(qa.status, 'WARNING');
  assert.equal(qa.copyrightGuardActive, true);
});

test('Phase 4 Script Pipeline, Bounded Correction, Locking, AI Composer Rewrite & Downstream Invalidation', async () => {
  const userId = uid('usr_cm_p4');
  const projectId = uid('prj_cm_p4');
  const convId = uid('cnv_cm_p4');
  const ts = now();

  try {
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, created_at)
         VALUES (?, ?, 'hash', 'Phase4 Writer', 'user', true, ?)`,
      )
      .run(userId, `${userId}@framora.test`, ts);

    await db
      .prepare(
        `INSERT INTO projects (id, user_id, title, name, description, aspect_ratio, format, target_duration_sec, language, created_at, updated_at)
         VALUES (?, ?, 'Fiber Photonics', 'Fiber Photonics', '', '9:16', 'short', 60, 'en', ?, ?)`,
      )
      .run(projectId, userId, ts, ts);

    await db
      .prepare(
        `INSERT INTO conversations (id, project_id, user_id, title, aspect_ratio, active_composer_mode, created_at, updated_at)
         VALUES (?, ?, ?, 'Script Studio Conv', '9:16', 'create', ?, ?)`,
      )
      .run(convId, projectId, userId, ts, ts);

    // 1. Multi-step ScriptDirector -> ScriptWriter (blocked promise) -> bounded 1 correction round -> ScriptCritic PASS
    let callCount = 0;
    let txActiveDuringScript = false;
    const mockScriptFetch: typeof fetch = async (_url, init) => {
      const txRow = (await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get()) as any;
      if (txRow?.txid) txActiveDuringScript = true;
      callCount++;
      const bodyStr = String(init?.body || '');

      if (bodyStr.includes('ScriptDirector')) {
        return new Response(
          JSON.stringify({
            usage: { total_tokens: 110 },
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    recommendedStructure: ['hook', 'main_explanation', 'supporting_evidence', 'cta'],
                    pacingGuidance: 'Clear spoken beat transitions',
                    beats: [
                      { order: 1, type: 'hook', goal: 'Curiosity opener', targetWords: 16 },
                      { order: 2, type: 'main_explanation', goal: 'Core optical reflection logic', targetWords: 55 },
                      { order: 3, type: 'cta', goal: 'Review invitation', targetWords: 16 },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (bodyStr.includes('QA correction round')) {
        return new Response(
          JSON.stringify({
            usage: { total_tokens: 240 },
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'Optical Fibers Explained Cleanly',
                    segments: [
                      {
                        type: 'hook',
                        text: 'How do thin silica threads guide laser pulses across continents cleanly?',
                        writingDirection: 'Question hook without absolute promises',
                        deliverySuggestion: 'curious',
                        sourceRefs: [],
                      },
                      {
                        type: 'supporting_evidence',
                        text: 'Total internal reflection keeps laser light trapped along dense core boundaries.',
                        writingDirection: 'Evidence-grounded explanation',
                        deliverySuggestion: 'confident',
                        sourceRefs: ['https://news.example/optics'],
                      },
                      {
                        type: 'cta',
                        text: 'Approve this script revision to unlock timed voiceover synthesis.',
                        writingDirection: 'Clear next step',
                        deliverySuggestion: 'calm',
                        sourceRefs: [],
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (bodyStr.includes('ScriptCritic')) {
        return new Response(
          JSON.stringify({
            usage: { total_tokens: 90 },
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    overallVerdict: 'PASS',
                    editorialFindings: [],
                    factualFindings: [],
                    brandFindings: [],
                    speechFindings: [],
                    affectedSegmentOrders: [],
                    correctionInstructions: '',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      // First ScriptWriter call intentionally includes blocked phrase so QA triggers correction loop
      return new Response(
        JSON.stringify({
          usage: { total_tokens: 220 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Optical Fibers Draft',
                  segments: [
                    {
                      type: 'hook',
                      text: 'This guaranteed 100% proven laser fiber trick never fails.',
                      writingDirection: 'Overclaim test',
                      deliverySuggestion: 'excited',
                      sourceRefs: [],
                    },
                    {
                      type: 'main_explanation',
                      text: 'Light bounces cleanly down silica fibers across oceans.',
                      writingDirection: 'Clear core explanation',
                      deliverySuggestion: 'neutral',
                      sourceRefs: [],
                    },
                    {
                      type: 'cta',
                      text: 'Follow along for the full optical teardown.',
                      writingDirection: 'Closing CTA',
                      deliverySuggestion: 'calm',
                      sourceRefs: [],
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const genRes = await generateStructuredScriptOutsideTx({
      userId,
      projectId,
      topic: 'How optical fibers guide light pulses',
      targetDurationSec: 45,
      openaiApiKey: 'test-p4-script-key',
      fetchFn: mockScriptFetch,
    });

    assert.equal(txActiveDuringScript, false, 'OpenAI Script calls must run outside DB transactions');
    assert.equal(genRes.blocked, false);
    if (!genRes.blocked) {
      assert.equal(genRes.generationMode, 'openai');
      assert.equal(genRes.correctionRounds, 1);
      assert.ok(callCount >= 4);
      assert.notEqual(genRes.qaReport.overallStatus, 'BLOCKED');

      const agentRows = (await db
        .prepare(`SELECT agent_name FROM cm_agent_executions WHERE user_id = ?`)
        .all(userId)) as any[];
      const names = new Set(agentRows.map((r: any) => r.agent_name));
      assert.ok(names.has('ScriptDirector'));
      assert.ok(names.has('ScriptWriter'));
      assert.ok(names.has('ScriptCritic'));
      assert.ok(names.has('FactualQAAgent'));

      // 2. Lock segment[1], verify mutation 409 conflict, test AI Composer edit outside TX honoring lock, test restore + invalidation
      const segs = genRes.segments;
      const rev2 = await withTransaction(
        { tenantId: userId, userId, roleContext: 'api', purpose: 'p4_lock_seg' },
        (tx) =>
          createScriptRevisionTx(tx, {
            userId,
            scriptId: genRes.scriptId,
            segments: segs,
            lockedSegmentIds: [segs[1].id],
            editSource: 'manual_edit',
            editSummary: 'Lock supporting evidence segment',
          }),
      );
      assert.equal(rev2.revisionNumber, 2);

      // Mutating locked segment must reject with 409
      await assert.rejects(
        () =>
          withTransaction(
            { tenantId: userId, userId, roleContext: 'api', purpose: 'p4_mutate_locked_reject' },
            (tx) =>
              createScriptRevisionTx(tx, {
                userId,
                scriptId: genRes.scriptId,
                segments: segs.map((s, idx) => (idx === 1 ? { ...s, text: 'Tampered locked segment' } : s)),
                editSource: 'manual_edit',
                editSummary: 'Should fail on lock',
              }),
          ),
        (err: any) => err?.status === 409,
      );

      // Seed downstream VO & Storyboard bound to rev2 so we can verify invalidation when Rev #3 commits
      const voId = uid('vos_p4');
      const sbId = uid('sbd_p4');
      await db
        .prepare(
          `INSERT INTO cm_voiceover_sessions (id, user_id, project_id, script_id, script_revision_id, script_content_hash, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`,
        )
        .run(voId, userId, projectId, genRes.scriptId, rev2.revisionId, rev2.contentHash, ts, ts);
      await db
        .prepare(
          `INSERT INTO cm_storyboards (id, user_id, project_id, script_revision_id, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'approved', ?, ?)`,
        )
        .run(sbId, userId, projectId, rev2.revisionId, ts, ts);

      // Composer rewrite via OpenAI outside TX targeting hook (segment 0) while preserving locked segment 1
      let composerTxActive = false;
      let composerBody = '';
      const aiEditOut = await composerEditScriptOutsideTx({
        userId,
        scriptId: genRes.scriptId,
        instruction: 'Make hook sharper while keeping locked segments untouched',
        selectedSegmentIds: [segs[0].id],
        apply: true,
        openaiApiKey: 'test-p4-edit-key',
        fetchFn: async (_url, init) => {
          const txRow = (await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get()) as any;
          composerTxActive = Boolean(txRow?.txid);
          composerBody = String(init?.body || '');
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      summary: 'Sharpened curiosity opener',
                      segments: [
                        {
                          segmentId: segs[0].id,
                          text: 'Notice why one hair-thin silica fiber guides pure light past every bend cleanly?',
                          deliverySuggestion: 'curious',
                        },
                      ],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      });
      assert.equal(composerTxActive, false);
      assert.ok(composerBody.includes('<EDIT_INSTRUCTION>'));
      assert.equal(aiEditOut.blocked, false);
      if (!aiEditOut.blocked) {
        assert.equal(aiEditOut.applied, true);
        assert.equal(aiEditOut.revision?.revisionNumber, 3);
        assert.equal(aiEditOut.previewDiff[0].changed, true);
        assert.equal(aiEditOut.previewDiff[1].changed, false);
        assert.equal(aiEditOut.previewDiff[1].locked, true);
      }

      // Downstream VO + Storyboard must now be invalidated automatically
      const voRow = (await db.prepare(`SELECT status FROM cm_voiceover_sessions WHERE id = ?`).get(voId)) as any;
      const sbRow = (await db.prepare(`SELECT status FROM cm_storyboards WHERE id = ?`).get(sbId)) as any;
      assert.equal(voRow?.status, 'invalidated');
      assert.equal(sbRow?.status, 'invalidated');

      // Diff + Restore Rev #1 + Approve Rev #4 by exact SHA-256 hash
      const r2Row = await db.prepare(`SELECT * FROM cm_script_revisions WHERE id = ?`).get(rev2.revisionId);
      const r3Row = await db.prepare(`SELECT * FROM cm_script_revisions WHERE id = ?`).get(aiEditOut && !aiEditOut.blocked ? aiEditOut.revision?.revisionId : '');
      const diffEntries = computeScriptRevisionDiff(r2Row, r3Row);
      assert.ok(diffEntries.some((d) => d.kind === 'changed'));

      const restored = await withTransaction(
        { tenantId: userId, userId, roleContext: 'api', purpose: 'p4_restore_rev1' },
        (tx) =>
          createScriptRevisionTx(tx, {
            userId,
            scriptId: genRes.scriptId,
            restoreFromRevisionId: genRes.revisionId,
            editSource: 'restore',
            editSummary: 'Restore v1 snapshot',
          }),
      );
      assert.equal(restored.revisionNumber, 4);

      const approval = await withTransaction(
        { tenantId: userId, userId, roleContext: 'api', purpose: 'p4_approve_rev4' },
        (tx) =>
          approveScriptRevisionTx(tx, {
            userId,
            userEmail: `${userId}@framora.test`,
            scriptId: genRes.scriptId,
            revisionId: restored.revisionId,
            contentHash: restored.contentHash,
          }),
      );
      assert.equal(approval.scriptRevisionId, restored.revisionId);

      // Fail closed on missing OpenAI key outside test mode for AI Composer edit
      const prevAllow = process.env.CREATE_MODE_ALLOW_DETERMINISTIC;
      const prevEnv = process.env.NODE_ENV;
      const prevOpenAi = process.env.OPENAI_API_KEY;
      process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'false';
      process.env.NODE_ENV = 'production';
      delete process.env.OPENAI_API_KEY;
      try {
        const blockedEdit = await composerEditScriptOutsideTx({
          userId,
          scriptId: genRes.scriptId,
          instruction: 'Rewrite hook cleanly',
          selectedSegmentIds: [segs[0].id],
          openaiApiKey: '',
        });
        assert.equal(blockedEdit.blocked, true);
      } finally {
        process.env.CREATE_MODE_ALLOW_DETERMINISTIC = prevAllow;
        process.env.NODE_ENV = prevEnv;
        if (prevOpenAi !== undefined) process.env.OPENAI_API_KEY = prevOpenAi;
      }
    }

    // 3. Orchestrator emits both create_writing_style and create_script_studio Generative UI artifacts
    const orchRes = await runCreateModeOrchestratorOutsideTx({
      userId,
      userEmail: `${userId}@framora.test`,
      conversationId: convId,
      projectId,
      prompt: 'Choose writing style and draft a 60s script about silicon waveguides',
      aspectRatio: '9:16',
      autoExecuteSafeActions: true,
    });
    const genArts = ((orchRes.structuredParts as any)?.generativeArtifacts || []) as any[];
    assert.ok(genArts.some((a) => a.type === 'create_writing_style'));
    assert.ok(genArts.some((a) => a.type === 'create_script_studio'));
  } finally {
    await closeDatabase().catch(() => {});
  }
});
