import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';

const { db, closeDatabase, now, uid, withTransaction } = await import('../server/db.ts');
const {
  computeJaccardSimilarity,
  reangleIdeaOutsideTx,
  runEvidenceBackedResearchOutsideTx,
  updateCampaignBriefTx,
} = await import('../server/lib/create-mode/research.ts');
const { runCreateModeOrchestratorOutsideTx } = await import('../server/lib/create-mode/orchestrator.ts');

test('Phase 3 Research Outside-TX & Integrity: RSS/OpenAI outside DB TX, delimiter wrapping, Jaccard >0.4 overlap, honest offline disclosure', async () => {
  const userId = uid('usr_cm_p3a');
  const projectId = uid('prj_cm_p3a');
  const priorRunId = uid('rsh_cm_p3a');
  const priorIdeaId = uid('idea_cm_p3a');
  const ts = now();

  try {
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, created_at)
         VALUES (?, ?, 'hash', 'Phase3 Researcher', 'user', true, ?)`,
      )
      .run(userId, `${userId}@framora.test`, ts);

    await db
      .prepare(
        `INSERT INTO projects (id, user_id, title, name, description, aspect_ratio, format, target_duration_sec, language, created_at, updated_at)
         VALUES (?, ?, 'Photonics Lab', 'Photonics Lab', '', '9:16', 'short', 60, 'en', ?, ?)`,
      )
      .run(projectId, userId, ts, ts);

    // Seed an existing research idea so Jaccard > 0.4 novelty check detects overlap cleanly
    await db
      .prepare(
        `INSERT INTO cm_research_runs (id, user_id, project_id, query, filters_json, resolved_params_json, status, created_at, completed_at)
         VALUES (?, ?, ?, 'Laser optics', '{}', '{}', 'completed', ?, ?)`,
      )
      .run(priorRunId, userId, projectId, ts, ts);

    await db
      .prepare(
        `INSERT INTO cm_research_ideas (
          id, user_id, project_id, research_run_id, rank_order, title, topic_description, original_angle,
          suggested_hook, target_audience, platforms_json, recommended_format, trend_category, scores_json,
          evidence_refs_json, source_dates_json, country_region, brand_fit_assessment, competition_insights,
          production_complexity, estimated_duration_sec, similarity_hash, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, 'Laser Mirror Calibration Guide', 'Calibrating bench mirrors', 'Step by step interferometer mirror calibration bench workflow',
          'Watch the beam align', 'engineers', '["youtube"]', 'short', 'evergreen_demand', '{"overall":0.82}', '[]', '[]', 'US', 'Strong', 'Clear', 'medium', 45, 'chk0', 'SAVED', ?, ?)`,
      )
      .run(priorIdeaId, userId, projectId, priorRunId, ts, ts);

    assert.ok(
      computeJaccardSimilarity(
        'Laser Mirror Calibration Guide Step by step interferometer mirror calibration',
        'Laser Mirror Calibration Guide for Interferometer Bench Workflows',
      ) > 0.4,
    );

    let txActiveDuringOpenAiFetch = false;
    let capturedPromptBody = '';
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('trends.google.com') || url.includes('news.google.com')) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <rss version="2.0"><channel>
             <item><title>AI Laser Micro-Machining Breakthrough</title><link>https://news.example/laser-ai</link><pubDate>Tue, 16 Dec 2026 10:00:00 GMT</pubDate></item>
           </channel></rss>`,
          { status: 200, headers: { 'content-type': 'application/rss+xml' } },
        );
      }

      const txRow = (await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get()) as any;
      txActiveDuringOpenAiFetch = Boolean(txRow?.txid);
      capturedPromptBody = String(init?.body || '');

      return new Response(
        JSON.stringify({
          usage: { total_tokens: 340 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  competitorInsights: {
                    commonFormats: ['talking-head spec sheets'],
                    differentiationAngles: ['macro lens optical bench visual proof'],
                  },
                  contentGaps: ['Thermal drift calibration steps omitted by tutorials'],
                  ideas: [
                    {
                      category: 'trending_now',
                      title: 'Laser Mirror Calibration Guide for Interferometer Optics',
                      description: 'Hands-on optical bench alignment walkthrough.',
                      angle: 'Step by step interferometer mirror calibration workflow for beginners',
                      hook: 'One micron of mirror drift ruins the entire scan.',
                      format: 'short',
                      durSec: 45,
                      evidenceRefs: ['https://news.example/laser-ai'],
                      rationale: 'Addresses recurring alignment gap with clear close-up framing.',
                    },
                    {
                      category: 'original_ai_idea',
                      title: 'Why Thermal Expansion Shifts Solid-State Cavities',
                      description: 'Explaining micron-scale expansion visually.',
                      angle: 'Side-by-side thermal camera experiment in 50 seconds',
                      hook: 'Watch aluminum stretch 12 microns in real time.',
                      format: 'short',
                      durSec: 50,
                      evidenceRefs: ['https://news.example/laser-ai'],
                      rationale: 'Original lab demo contrasting warm vs stabilized benches.',
                    },
                  ],
                  limitations: ['YouTube Studio retention curves omitted (no private analytics OAuth).'],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const res = await runEvidenceBackedResearchOutsideTx({
      userId,
      projectId,
      query: 'Laser interferometry and photonics',
      niche: 'Photonics Engineering',
      country: 'US',
      platform: 'youtube_shorts',
      requestedCount: 2,
      enableNetworkSignals: true,
      openaiApiKey: 'test-key-p3',
      fetchFn: mockFetch,
    });

    assert.equal(txActiveDuringOpenAiFetch, false, 'OpenAI research call must NEVER execute inside an open DB transaction');
    assert.ok(capturedPromptBody.includes('<PUBLIC_RSS_SIGNALS>'));
    assert.ok(capturedPromptBody.includes('<PRIOR_IDEA_TITLES>'));
    assert.equal(res.generationMode, 'openai');
    assert.ok(res.ideas.length >= 2);
    assert.ok(res.ideas.every((i: any) => typeof i.scores?.overall === 'number' && typeof i.scores?.brandFit === 'number'));
    assert.ok(
      res.ideas.some((i: any) => typeof i.duplicate_similarity === 'number' && i.duplicate_similarity > 0.4),
      'Jaccard > 0.4 duplicate similarity must be surfaced for overlapping idea',
    );

    // Offline + missing OpenAI key must honestly disclose limitations without fabricating telemetry
    const prevKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const offlineRes = await runEvidenceBackedResearchOutsideTx({
        userId,
        projectId,
        query: 'Quantum dots',
        niche: 'Materials Science',
        requestedCount: 2,
        enableNetworkSignals: false,
        openaiApiKey: '',
      });
      assert.equal(offlineRes.generationMode, 'deterministic_baseline');
      const limText = offlineRes.limitations.join(' ');
      assert.ok(limText.includes('External HTTP trend polling disabled'));
      assert.ok(limText.includes('OPENAI_API_KEY not configured'));
    } finally {
      if (prevKey !== undefined) process.env.OPENAI_API_KEY = prevKey;
    }
  } finally {
    // Keep PG worker open for subsequent tests in this file; final test closes the pool.
  }
});

test('Phase 3 Campaigns, Alt-Angle & Orchestrator: updateCampaignBriefTx edit/archive, reangle outside TX, & orchestrator idea_select without final_score error', async () => {
  const userId = uid('usr_cm_p3b');
  const projectId = uid('prj_cm_p3b');
  const convId = uid('cnv_cm_p3b');
  const campId = uid('cmp_cm_p3b');
  const ts = now();

  try {
    await db
      .prepare(
        `INSERT INTO users (id, email, password_hash, display_name, role, email_verified, created_at)
         VALUES (?, ?, 'hash', 'Phase3 Producer', 'user', true, ?)`,
      )
      .run(userId, `${userId}@framora.test`, ts);

    await db
      .prepare(
        `INSERT INTO projects (id, user_id, title, name, description, aspect_ratio, format, target_duration_sec, language, created_at, updated_at)
         VALUES (?, ?, 'Waveguide Series', 'Waveguide Series', '', '9:16', 'short', 45, 'en', ?, ?)`,
      )
      .run(projectId, userId, ts, ts);

    await db
      .prepare(
        `INSERT INTO conversations (id, project_id, user_id, title, aspect_ratio, active_composer_mode, created_at, updated_at)
         VALUES (?, ?, ?, 'Create Campaign Conv', '9:16', 'create', ?, ?)`,
      )
      .run(convId, projectId, userId, ts, ts);

    await db
      .prepare(
        `INSERT INTO cm_campaigns (id, user_id, project_id, title, primary_platform, aspect_ratio, duration_target_sec, status, created_at, updated_at)
         VALUES (?, ?, ?, 'Initial Brief', 'youtube_shorts', '9:16', 45, 'draft', ?, ?)`,
      )
      .run(campId, userId, projectId, ts, ts);

    // 1. updateCampaignBriefTx updates fields and supports archiving cleanly
    const updatedCamp = await withTransaction(
      { tenantId: userId, userId, roleContext: 'api', purpose: 'p3_update_campaign' },
      (tx) =>
        updateCampaignBriefTx(tx, {
          userId,
          campaignId: campId,
          title: 'Silicon Photonics Launch Brief',
          objective: 'Teach optical couplers with clear close-ups',
          niche: 'Silicon Photonics',
          targetAudience: 'Hardware founders',
          primaryPlatform: 'youtube',
          aspectRatio: '16:9',
          writingDirection: 'Sharp investigative teardown',
          durationTargetSec: 90,
          status: 'active',
        }),
    );
    assert.equal(updatedCamp.title, 'Silicon Photonics Launch Brief');
    assert.equal(updatedCamp.aspect_ratio, '16:9');
    assert.equal(updatedCamp.status, 'active');

    const archivedCamp = await withTransaction(
      { tenantId: userId, userId, roleContext: 'api', purpose: 'p3_archive_campaign' },
      (tx) => updateCampaignBriefTx(tx, { userId, campaignId: campId, status: 'archived' }),
    );
    assert.equal(archivedCamp.status, 'archived');

    // Re-activate for orchestrator test
    await withTransaction(
      { tenantId: userId, userId, roleContext: 'api', purpose: 'p3_reactivate_campaign' },
      (tx) => updateCampaignBriefTx(tx, { userId, campaignId: campId, status: 'active' }),
    );

    // 2. Orchestrator: Find 4 trending video ideas -> populates ranked cm_research_ideas + create_research_hub artifact
    const researchOrch = await runCreateModeOrchestratorOutsideTx({
      userId,
      userEmail: `${userId}@framora.test`,
      conversationId: convId,
      projectId,
      prompt: 'Find 4 trending video ideas about silicon photonics couplers',
      aspectRatio: '16:9',
      autoExecuteSafeActions: true,
    });
    assert.ok(researchOrch.intents.includes('research_topics'));
    const rshArts = ((researchOrch.structuredParts as any)?.generativeArtifacts || []) as any[];
    assert.ok(rshArts.some((a) => a.type === 'create_research_hub'));

    const latestIdea = (await db
      .prepare(`SELECT id FROM cm_research_ideas WHERE user_id = ? AND project_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(userId, projectId)) as any;
    assert.ok(latestIdea?.id);

    // 3. reangleIdeaOutsideTx runs OpenAI outside DB TX and mutates angle & hook
    let txActiveDuringReangle = false;
    const reangled = await reangleIdeaOutsideTx({
      userId,
      ideaId: latestIdea.id,
      prompt: 'Focus on wafer loss bottlenecks',
      openaiApiKey: 'test-key-reangle',
      fetchFn: async () => {
        const txRow = (await db.prepare(`SELECT txid_current_if_assigned() AS txid`).get()) as any;
        txActiveDuringReangle = Boolean(txRow?.txid);
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    angle: 'Why coupling loss bottlenecks strip 40% of optical power',
                    hook: 'Most photonic chips waste light before it ever reaches the waveguide.',
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });
    assert.equal(txActiveDuringReangle, false);
    assert.ok(reangled.original_angle.includes('40% of optical power'));

    // 4. Orchestrator idea_select selects highest scores_json idea without any nonexistent final_score SQL error
    const selectOrch = await runCreateModeOrchestratorOutsideTx({
      userId,
      userEmail: `${userId}@framora.test`,
      conversationId: convId,
      projectId,
      prompt: 'Select the latest researched idea for my next video',
      aspectRatio: '16:9',
      autoExecuteSafeActions: true,
    });
    assert.ok(selectOrch.intents.includes('idea_select'));
    const selectedIdeaRow = (await db
      .prepare(`SELECT status FROM cm_research_ideas WHERE user_id = ? AND project_id = ? AND status = 'SELECTED' LIMIT 1`)
      .get(userId, projectId)) as any;
    assert.equal(selectedIdeaRow?.status, 'SELECTED');

    // 5. Orchestrator emits create_campaign_brief when campaign brief is requested
    const campOrch = await runCreateModeOrchestratorOutsideTx({
      userId,
      userEmail: `${userId}@framora.test`,
      conversationId: convId,
      projectId,
      prompt: 'Open campaign brief and update target platform to youtube',
      aspectRatio: '16:9',
      autoExecuteSafeActions: true,
    });
    const campArts = ((campOrch.structuredParts as any)?.generativeArtifacts || []) as any[];
    assert.ok(campArts.some((a) => a.type === 'create_campaign_brief'));
  } finally {
    await closeDatabase().catch(() => {});
  }
});
