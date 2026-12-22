import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';

process.env.NODE_ENV = 'test';

import {
  GENERATIVE_ARTIFACT_SCHEMA_VERSION,
  MAX_GENERATIVE_ARTIFACT_BYTES,
  progressTrackerPayloadSchema,
} from '../src/claude-shell/generative-ui/schema.ts';
import {
  getGenerativeArtifactDefinition,
  parseGenerativeArtifacts,
  registerGenerativeArtifact,
  validateSingleGenerativeArtifact,
} from '../src/claude-shell/generative-ui/registry.ts';
import { dispatchGenerativeAction } from '../src/claude-shell/generative-ui/actions.ts';
import {
  mergeGenerativeArtifactsList,
  upsertGenerativeArtifactsInMessages,
} from '../src/claude-shell/generative-ui/inPlaceUpdater.ts';
import { GenerativeArtifactRenderer } from '../src/claude-shell/generative-ui/GenerativeArtifactRenderer.tsx';
import {
  buildProgressTrackerArtifact,
  buildStyleArtifactCard,
  buildDomainIntelligenceArtifact,
} from '../src/claude-shell/generative-ui/fromReController.ts';
import type { Message } from '../src/claude-shell/types.ts';

const {
  buildServerCreateGenerativeArtifacts,
  extractModelArtifactBlocksFromText,
  sanitizeServerGenerativeArtifacts,
} = await import('../server/lib/generative-ui.ts');

function sampleProgressArtifact(revision = 1, overallPct: number | null = 35) {
  return {
    schemaVersion: GENERATIVE_ARTIFACT_SCHEMA_VERSION,
    id: 'gen-re-progress-style1',
    type: 'progress_tracker',
    revision,
    status: 'streaming' as const,
    title: 'Style Creation Tasks, QA & Analyzer',
    defaultOpen: true,
    payload: {
      overallPct,
      completedCount: 7,
      totalApplicableCount: 21,
      milestones: [
        { key: 'created', label: 'Style project created', pct: 0, status: 'completed' as const },
        { key: 'inputs', label: 'Inputs validated', pct: 5, status: 'active' as const },
      ],
      capabilities: [
        { id: 'A1', group: 'intake', label: 'Container Probe', state: 'measured' as const, reason: 'ffprobe ready' },
        { id: 'D1', group: 'audio', label: 'Stem Separation', state: 'unavailable' as const, reason: 'demucs not installed' },
      ],
      actions: [
        { actionId: 'open_style_artifact' as const, label: 'Style Artifact', params: { styleId: 'style1' } },
      ],
    },
  };
}

test('Generative UI Schema Validation: accepts valid payloads and rejects invalid / oversized / unsupported versions cleanly', () => {
  const validProgress = sampleProgressArtifact(1, 25);
  const validStyle = {
    schemaVersion: 1,
    id: 'gen-re-style-style1',
    type: 'style_artifact',
    revision: 1,
    status: 'ready',
    title: 'Kinetic Editorial',
    payload: {
      styleId: 'style1',
      styleName: 'Kinetic Editorial',
      revisionLabel: 'Rev v1',
      dimensionTag: '2D',
      visibilityTag: 'Private',
      extractedCount: 12,
      totalCount: 154,
      neededCount: 112,
    },
  };
  const validDomains = {
    schemaVersion: 1,
    id: 'gen-re-domains-style1',
    type: 'domain_intelligence',
    revision: 1,
    status: 'needs_input',
    title: '14-Domain Style Intelligence',
    payload: {
      styleId: 'style1',
      extractedCount: 12,
      extractableOnHostCount: 124,
      extractableTotalCount: 154,
      dataNeededCount: 112,
      domains: [
        {
          id: 'visual_identity',
          name: 'Visual Identity',
          description: 'Palette and contrast',
          extractedCount: 5,
          totalCount: 15,
          neededCount: 10,
          inferredCount: 1,
          detectedState: 'detected',
          supportLevel: 'supported',
          dataNeededMessage: 'Attach keyframes',
          ctaAction: { actionId: 'attach_reference_media', label: 'Attach reference clips' },
        },
      ],
    },
  };
  const validNotice = {
    schemaVersion: 1,
    id: 'gen-re-notice-c1',
    type: 'notice',
    revision: 1,
    status: 'needs_input',
    title: 'Reference Needed',
    payload: {
      text: 'Attach a clip to extract pacing.',
      severity: 'action_required',
      action: { actionId: 'attach_reference_media', label: 'Attach reference clips' },
    },
  };

  const parsed = parseGenerativeArtifacts([validProgress, validStyle, validDomains, validNotice]);
  assert.equal(parsed.length, 4);
  assert.ok(parsed.every((p) => p.kind === 'artifact'));

  // Invalid schemaVersion
  const badVer = validateSingleGenerativeArtifact({ ...validNotice, schemaVersion: 99 });
  assert.equal(badVer.kind, 'fallback_text');
  if (badVer.kind === 'fallback_text') assert.equal(badVer.reason, 'unsupported_schema_version');

  // Invalid payload field (overallPct > 100) + unknown actionId
  const invalidPct = validateSingleGenerativeArtifact({
    ...validProgress,
    payload: { ...validProgress.payload, overallPct: 999 },
  });
  assert.equal(invalidPct.kind, 'fallback_text');
  if (invalidPct.kind === 'fallback_text') assert.equal(invalidPct.reason, 'invalid_payload');

  const unallowlistedActionInPayload = validateSingleGenerativeArtifact({
    ...validNotice,
    payload: {
      text: 'Do unsafe thing',
      action: { actionId: 'eval_arbitrary_js', label: 'Run' },
    },
  });
  assert.equal(unallowlistedActionInPayload.kind, 'fallback_text');

  // Oversized payload (> 128 KB)
  const hugeString = 'x'.repeat(MAX_GENERATIVE_ARTIFACT_BYTES + 2048);
  const oversized = validateSingleGenerativeArtifact({
    ...validNotice,
    payload: { text: hugeString },
  });
  assert.equal(oversized.kind, 'fallback_text');
  if (oversized.kind === 'fallback_text') assert.equal(oversized.reason, 'oversized_payload');
});

test('Unknown artifact type falls back safely to plain text and custom type can be registered cleanly', () => {
  const unknownItem = validateSingleGenerativeArtifact({
    schemaVersion: 1,
    id: 'gen-unknown-1',
    type: 'totally_new_unregistered_type',
    revision: 1,
    status: 'ready',
    title: 'Future Report',
    payload: { text: 'Summary line for unknown artifact' },
  });
  assert.equal(unknownItem.kind, 'fallback_text');
  if (unknownItem.kind === 'fallback_text') {
    assert.equal(unknownItem.reason, 'unknown_type');
    assert.equal(unknownItem.text, 'Summary line for unknown artifact');
  }

  // Register a 4th/5th custom artifact type without touching chat core
  const customSchema = z.object({ label: z.string(), count: z.number() }).strict();
  const CustomComp: React.FC<any> = ({ artifact }) =>
    React.createElement('div', { 'data-testid': 'custom-checklist' }, `${artifact.payload.label}:${artifact.payload.count}`);
  registerGenerativeArtifact({
    type: 'test_custom_checklist_v1',
    schema: customSchema,
    Component: CustomComp,
  });
  assert.ok(getGenerativeArtifactDefinition('test_custom_checklist_v1'));

  const customParsed = validateSingleGenerativeArtifact({
    schemaVersion: 1,
    id: 'gen-custom-1',
    type: 'test_custom_checklist_v1',
    revision: 1,
    status: 'ready',
    title: 'Custom Checklist',
    payload: { label: 'Items', count: 3 },
  });
  assert.equal(customParsed.kind, 'artifact');
});

test('XSS-style payloads are rendered strictly as escaped plain text with zero script/handler injection', () => {
  const xssPayload = '<img src=x onerror="alert(1)"><script>window.__xss=1</script>Malicious';
  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: [
        {
          schemaVersion: 1,
          id: 'gen-xss-notice',
          type: 'notice',
          revision: 1,
          status: 'ready',
          title: xssPayload,
          payload: {
            text: xssPayload,
            severity: 'warning',
          },
        },
        {
          schemaVersion: 1,
          id: 'gen-xss-bad',
          type: 'unknown_xss_type',
          revision: 1,
          status: 'ready',
          title: xssPayload,
          payload: { text: xssPayload },
        },
      ],
    }),
  );

  assert.equal(html.includes('<script>window.__xss'), false, 'Raw <script> tag must NEVER appear unescaped');
  assert.equal(html.includes('<img src=x'), false, 'Raw <img> XSS tag must NEVER appear unescaped');
  assert.ok(html.includes('&lt;script&gt;'), 'XSS string must render as HTML-escaped plain text');
});

test('In-place updater merges by stable id + monotonic revision without duplicating messages', () => {
  const rev1 = sampleProgressArtifact(1, 0);
  const rev2 = sampleProgressArtifact(2, 45);
  const staleRev1 = sampleProgressArtifact(1, 10);

  const merged1 = mergeGenerativeArtifactsList([rev1], [rev2]);
  assert.equal(merged1.length, 1);
  assert.equal(merged1[0].revision, 2);
  assert.equal((merged1[0].payload as any).overallPct, 45);

  const mergedStale = mergeGenerativeArtifactsList(merged1, [staleRev1]);
  assert.equal(mergedStale.length, 1);
  assert.equal(mergedStale[0].revision, 2);
  assert.equal((mergedStale[0].payload as any).overallPct, 45);

  const msgs: Message[] = [
    {
      id: 'm1',
      role: 'assistant',
      content: 'Starting style extraction...',
      timestamp: '10:00',
      structuredParts: {
        reverseEngineeringMode: true,
        generativeArtifacts: [rev1 as any],
      },
    },
  ];
  const upserted = upsertGenerativeArtifactsInMessages(msgs, [rev2 as any], 'm1');
  assert.equal(upserted.messages.length, 1, 'Updating progress must NOT append a new chat message');
  assert.equal(upserted.updatedMessageId, 'm1');
  assert.equal(upserted.nextArtifacts.length, 1);
  assert.equal((upserted.nextArtifacts[0].payload as any).overallPct, 45);
});

test('Action allowlist allows mapped actionIds and ignores + logs unknown actionIds safely', async () => {
  const calls: string[] = [];
  const logs: string[] = [];
  const handlers = {
    onAttachReferenceMedia: () => {
      calls.push('attach');
    },
    onToggleDomainSkip: (domain: string, state: 'user_skipped' | 'detected') => {
      calls.push(`skip:${domain}:${state}`);
    },
  };
  const logger = {
    warn: (msg: string) => logs.push(msg),
  };

  const okAttach = await dispatchGenerativeAction('attach_reference_media', undefined, handlers, logger);
  assert.equal(okAttach.handled, true);

  const okSkip = await dispatchGenerativeAction(
    'toggle_domain_skip',
    { domain: 'sound_design', state: 'user_skipped' },
    handlers,
    logger,
  );
  assert.equal(okSkip.handled, true);

  const badAction = await dispatchGenerativeAction(
    'javascript:alert(1)' as any,
    { cmd: 'rm -rf' },
    handlers,
    logger,
  );
  assert.equal(badAction.handled, false);
  assert.equal(badAction.reason, 'unallowlisted_action');
  assert.ok(logs.some((l) => l.includes('Ignored unallowlisted artifact action')));
  assert.deepEqual(calls, ['attach', 'skip:sound_design:user_skipped']);
});

test('Honesty check: missing backend data maps to null / "not available", never fake hardcoded numbers', () => {
  const emptySnap = {
    styleId: null,
    setId: null,
    conversationId: 'conv-empty',
    styleName: 'Untitled Extraction',
    job: null,
    progress: null,
    coverage: null,
    rendererReport: null,
    capabilities: [],
    spec14Domains: null,
    domainStates: null,
  };

  const prog = buildProgressTrackerArtifact(emptySnap, 1);
  const styleArt = buildStyleArtifactCard(emptySnap, 1);
  const domArt = buildDomainIntelligenceArtifact(emptySnap, 1, true);

  assert.equal(prog.payload.overallPct, null);
  assert.equal(prog.payload.completedCount, null);
  assert.equal(styleArt.payload.extractedCount, null);
  assert.equal(styleArt.payload.neededCount, null);
  assert.equal(domArt.payload.extractedCount, null);
  assert.equal(domArt.payload.extractableOnHostCount, null);

  const renderedHtml = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: [prog, styleArt, domArt],
    }),
  );
  assert.ok(renderedHtml.includes('not available'));
  assert.equal(renderedHtml.includes('0/154 extracted'), false);
  assert.equal(renderedHtml.includes('124 needed'), false);
  assert.equal(renderedHtml.includes('19 measured'), false);
});

test('Constrained AI model block & server sanitizer validate valid blocks and strip invalid / unsafe blocks', () => {
  const modelOutput = [
    'Here is what I found.',
    '```framora-artifact',
    JSON.stringify({
      schemaVersion: 1,
      id: 'model-notice-1',
      type: 'notice',
      revision: 1,
      status: 'needs_input',
      title: 'Missing Audio',
      payload: {
        text: 'Upload an audio stem or clip to analyze music tempo.',
        severity: 'action_required',
        action: { actionId: 'attach_reference_media', label: 'Attach audio' },
      },
    }),
    '```',
    '```framora-artifact',
    JSON.stringify({
      schemaVersion: 1,
      id: 'model-bad-1',
      type: 'raw_html',
      revision: 1,
      title: 'Bad',
      payload: { html: '<script>alert(1)</script>' },
    }),
    '```',
  ].join('\n');

  const extracted = extractModelArtifactBlocksFromText(modelOutput);
  assert.equal(extracted.cleanText, 'Here is what I found.');
  assert.equal(extracted.artifacts.length, 1);
  assert.equal(extracted.artifacts[0].id, 'model-notice-1');

  // Verify sanitizeServerGenerativeArtifacts filters out invalid schema objects cleanly
  const validCount = sanitizeServerGenerativeArtifacts([
    extracted.artifacts[0],
    { schemaVersion: 1, id: 'bad', type: 'progress_tracker', revision: 1, title: 'x', payload: {} },
  ]);
  assert.equal(validCount.length, 1);
  assert.ok(progressTrackerPayloadSchema);
});

test('Extended FRM-051 V2 Artifacts (forensic_report, style_diff, style_library) validate, render SSR, and dispatch allowlisted actions', async () => {
  const forensic = {
    schemaVersion: 1,
    id: 'gen-re-forensic-s1',
    type: 'forensic_report',
    revision: 1,
    status: 'ready' as const,
    title: 'Forensic Media Report · Sample',
    payload: {
      styleId: 's1',
      setId: 'set1',
      styleName: 'Kinetic Editorial',
      sources: [
        {
          sourceId: 'src1',
          filename: 'clip_a.mp4',
          role: 'pacing',
          durationSec: 12.5,
          width: 720,
          height: 1280,
          cutsCount: 9,
          avgShotSec: 1.38,
          bpmEstimate: 124,
          beatAlignedCutRatio: 0.78,
          speakingWpm: 152,
          monochromeDetected: false,
          freezeFramesCount: 1,
          warnings: [],
        },
      ],
      conflicts: [],
      recurringTraits: ['Consistent cut cadence across references'],
      limitations: ['OCR font family unavailable without rapidocr'],
      editAstSummary: {
        tempo: 'fast_social',
        cutsPerMin: 43,
        avgShotSec: 1.4,
        hookMaxSec: 1.5,
        transitionPrimary: 'hard_cut',
        targetLufs: -14,
        captionPosition: 'lower_third',
        paletteHexes: ['#D97757', '#141418'],
      },
    },
  };

  const styleDiff = {
    schemaVersion: 1,
    id: 'gen-re-diff-s1',
    type: 'style_diff',
    revision: 2,
    status: 'needs_input' as const,
    title: 'Proposed Style Diff · Kinetic Editorial',
    payload: {
      styleId: 's1',
      styleName: 'Kinetic Editorial',
      proposalId: 'prop1',
      revisionNumber: 2,
      expectedBaseHash: 'abc123',
      promptText: 'make pacing faster and warmer',
      status: 'pending' as const,
      diffs: [
        {
          path: 'pacing.avgShotSec',
          before: '1.8',
          after: '1.3',
          rationale: 'Shorten average shot duration',
        },
      ],
      unsupportedRequests: ['3D skeletal rigging is unsupported on bundled 2D renderer'],
      revisions: [
        {
          id: 'rrev1',
          revisionNumber: 1,
          contentHash: 'abc123',
          createdByKind: 'extraction',
          changeSummary: 'Initial extraction',
        },
      ],
    },
  };

  const library = {
    schemaVersion: 1,
    id: 'gen-re-library-conv1',
    type: 'style_library',
    revision: 1,
    status: 'ready' as const,
    title: 'Style Library, Templates & Curator Queue',
    payload: {
      activeStyleId: 's1',
      isAdmin: true,
      myStyles: [
        { id: 's1', name: 'Kinetic Editorial', status: 'preview_ready', visibility: 'private', milestonePct: 80 },
      ],
      templates: [
        { id: 't1', name: 'Reel Hook Template', category: 'Social', aspectRatio: '9:16', shotCount: 4 },
      ],
      catalogStyles: [],
      adminSubmissions: [
        { id: 'sub1', title: 'Kinetic Editorial', category: 'Social', status: 'pending_review', authorEmail: 'a@framora.test' },
      ],
    },
  };

  const sanitized = sanitizeServerGenerativeArtifacts([forensic, styleDiff, library]);
  assert.equal(sanitized.length, 3);

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: sanitized,
    }),
  );
  assert.ok(html.includes('152 WPM'));
  assert.ok(html.includes('78% beat-synced'));
  assert.ok(html.includes('pacing.avgShotSec'));
  assert.ok(html.includes('Admin Queue'));

  const events: string[] = [];
  const res = await dispatchGenerativeAction(
    'decide_style_proposal',
    { styleId: 's1', proposalId: 'prop1', decision: 'approve', expectedBaseHash: 'abc123' },
    {
      onDecideStyleProposal: async (d) => {
        events.push(`${d.styleId}:${d.proposalId}:${d.decision}`);
      },
    },
  );
  assert.equal(res.handled, true);
  assert.deepEqual(events, ['s1:prop1:approve']);
});

test('Create Mode Generative UI: create_progress_tracker & create_composer_proposal validate, sanitize, render & dispatch', async () => {
  const built = buildServerCreateGenerativeArtifacts({
    conversationId: 'conv-cm-1',
    runId: 'orun-cm-1',
    prompt: 'Write a 60s explainer script and render',
    intents: ['script_generate', 'render_execute'],
    context: {
      project: { id: 'proj-cm-1', name: 'Solar Explained', aspect_ratio: '16:9' },
      brandProfile: { id: 'bp-1', name: 'Solaris Lab', niche: 'Clean Tech', status: 'approved' },
      campaignsCount: 1,
      ideasCount: 5,
      latestScript: { id: 'sc-1', title: 'Solar Explained Draft', actual_count: 145, target_count: 140 },
      latestScriptRevision: { id: 'srev-1', revision_number: 1, qa_status: 'passed', is_approved: true },
      latestVoiceover: null,
      storyboard: { id: 'sb-1', status: 'approved', scenes_count: 4 },
      latestApproval: {
        plan_id: 'plan-1',
        plan_revision_id: 'prev-1',
        approval_status: 'approved',
        plan_hash: 'deadbeef12345678',
      },
      latestRenderJob: null,
      exportsCount: 0,
      currentStage: 'render',
    },
    proposedActions: [
      {
        id: 'act-1',
        intent: 'render_execute',
        title: 'Run Render Preflight & Dispatch',
        description: 'Queue deterministic cloud render with locked plan hash.',
        endpoint: '/api/projects/proj-cm-1/video/render',
        method: 'POST',
        payload: { projectId: 'proj-cm-1', planRevisionId: 'prev-1', planHash: 'deadbeef12345678', contentHash: 'deadbeef12345678' },
        requiresConfirmation: true,
        estimatedCreditCost: 10,
        willChange: ['Reserve 10 credits and enqueue cloud render'],
        willRemainUnchanged: ['Approved script and storyboard'],
        requiresApprovalAfter: false,
        status: 'ready',
      },
    ],
    clarifyingQuestions: ['Confirm aspect ratio preference (16:9 or 9:16)?'],
    suggestedActions: ['Run render preflight'],
    unconfirmedRightsAssets: [
      { assetId: 'ast-raw-1', name: 'panel-ref.png', kind: 'reference_image', category: 'images' },
    ],
  });

  assert.equal(built.length, 2);
  assert.equal(built[0].type, 'create_progress_tracker');
  assert.equal(built[1].type, 'create_composer_proposal');

  const sanitized = sanitizeServerGenerativeArtifacts(built);
  assert.equal(sanitized.length, 2);

  const clientParsed = parseGenerativeArtifacts(sanitized);
  assert.equal(clientParsed.length, 2);
  assert.equal(clientParsed[0].kind, 'artifact');
  assert.equal(clientParsed[1].kind, 'artifact');

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: sanitized,
    }),
  );
  assert.ok(html.includes('CREATE PIPELINE'));
  assert.ok(html.includes('CREATE ACTION PLAN'));
  assert.ok(html.includes('panel-ref.png'));
  assert.ok(html.includes('Run Render Preflight'));

  const dispatched: string[] = [];
  const rightsRes = await dispatchGenerativeAction(
    'create_confirm_asset_rights',
    { projectId: 'proj-cm-1', assetId: 'ast-raw-1', rightsConfirmed: true },
    {
      onCreateConfirmAssetRights: async (d) => {
        dispatched.push(`rights:${d.assetId}:${d.rightsConfirmed}`);
      },
    },
  );
  assert.equal(rightsRes.handled, true);

  const renderRes = await dispatchGenerativeAction(
    'create_submit_render',
    { projectId: 'proj-cm-1' },
    {
      onCreateSubmitRender: async (d) => {
        dispatched.push(`render:${d.projectId}`);
      },
    },
  );
  assert.equal(renderRes.handled, true);

  const followRes = await dispatchGenerativeAction(
    'create_followup_prompt',
    { prompt: 'Export vertical Shorts cut' },
    {
      onCreateFollowupPrompt: async (p) => {
        dispatched.push(`followup:${p}`);
      },
    },
  );
  assert.equal(followRes.handled, true);
  assert.deepEqual(dispatched, [
    'rights:ast-raw-1:true',
    'render:proj-cm-1',
    'followup:Export vertical Shorts cut',
  ]);
});

test('Phase 2 Generative UI: create_brand_intelligence builds, validates, SSR renders & dispatches field decisions and approval', async () => {
  const artifacts = buildServerCreateGenerativeArtifacts({
    conversationId: 'conv-br-1',
    runId: 'orun-br-1',
    prompt: 'Analyze my brand website and positioning',
    intents: ['brand_intelligence'],
    context: {
      project: { id: 'proj-br-1', name: 'Optics Studio', aspect_ratio: '16:9' },
      brandProfile: { id: 'brp-1', name: 'Optics Lab', industry: 'Hardware', niche: 'Health & Science', custom_niche: '', status: 'in_review', current_revision_id: 'brev-2', approved_revision_id: null },
      campaignsCount: 0,
      ideasCount: 0,
      latestScript: null,
      latestScriptRevision: null,
      latestVoiceover: null,
      storyboard: null,
      latestApproval: null,
      latestRenderJob: null,
      exportsCount: 0,
      currentStage: 'brand_intelligence',
    },
    proposedActions: [],
    brandDetail: {
      profile: {
        id: 'brp-1',
        name: 'Optics Lab',
        industry: 'Hardware',
        niche: 'Health & Science',
        custom_niche: '',
        status: 'in_review',
        current_revision_id: 'brev-2',
        approved_revision_id: null,
      },
      revisions: [
        {
          id: 'brev-2',
          revision_number: 2,
          created_by_kind: 'extraction',
          summary: 'Analyzed 1 source item',
          content_hash: 'hash_br_2',
          identity_json: { brandName: 'Optics Lab', positioning: 'Bench metrology tutorials' },
          audience_json: { primaryAudience: 'STEM researchers' },
          writing_identity_json: { brandTone: 'calm and precise' },
          visual_identity_json: {},
          content_strategy_json: { contentPillars: ['Interferometry'] },
          business_info_json: {},
          evidence_json: [
            {
              field: 'identity.positioning',
              value: 'Bench metrology tutorials',
              sourceRef: 'bsr-1',
              sourceLocation: 'https://optics.example',
              extractedAt: '2026-12-17T05:00:00Z',
              evidenceStatus: 'extracted',
              verifiedByUser: false,
              version: 1,
            },
          ],
        },
        {
          id: 'brev-1',
          revision_number: 1,
          created_by_kind: 'user',
          summary: 'Initial brand profile',
          content_hash: 'hash_br_1',
        },
      ],
      sources: [
        {
          id: 'bsr-1',
          category: 'website_url',
          title: 'Optics Lab Website',
          source_url: 'https://optics.example',
          extraction_status: 'extracted',
        },
      ],
      diff: [{ field: 'identity.positioning', before: null, after: 'Bench metrology tutorials', kind: 'added' }],
      suggestedNiches: ['Health & Science', 'Education & Tutorials'],
    },
  });

  const brandArt = artifacts.find((a) => a.type === 'create_brand_intelligence');
  assert.ok(brandArt);

  const sanitized = sanitizeServerGenerativeArtifacts(artifacts);
  assert.ok(sanitized.some((a) => a.type === 'create_brand_intelligence'));

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: sanitized,
    }),
  );
  assert.ok(html.includes('BRAND INTELLIGENCE'));
  assert.ok(html.includes('Optics Lab'));
  assert.ok(html.includes('identity.positioning'));
  assert.ok(html.includes('Verify'));

  const calls: string[] = [];
  const resVerify = await dispatchGenerativeAction(
    'create_brand_field_decision',
    { brandId: 'brp-1', revisionId: 'brev-2', fieldPath: 'identity.positioning', decision: 'verify' },
    {
      onCreateBrandFieldDecision: async (d) => {
        calls.push(`field:${d.brandId}:${d.fieldPath}:${d.decision}`);
      },
    },
  );
  assert.equal(resVerify.handled, true);

  const resApprove = await dispatchGenerativeAction(
    'create_brand_approve',
    { brandId: 'brp-1', revisionId: 'brev-2', contentHash: 'hash_br_2' },
    {
      onCreateBrandApprove: async (d) => {
        calls.push(`approve:${d.brandId}:${d.contentHash}`);
      },
    },
  );
  assert.equal(resApprove.handled, true);
  assert.deepEqual(calls, [
    'field:brp-1:identity.positioning:verify',
    'approve:brp-1:hash_br_2',
  ]);
});

test('Phase 3 Generative UI (create_research_hub, create_campaign_brief) validate, sanitize, render SSR, and dispatch allowlisted actions', async () => {
  const { buildCreateResearchHubFromController, buildCreateCampaignBriefFromController } = await import(
    '../src/claude-shell/generative-ui/fromCreateController.ts'
  );

  const mockController = {
    researchData: {
      runs: [
        {
          id: 'rsh_p3_ui',
          query: 'Photonics waveguides',
          filters_json: { platform: 'youtube_shorts', country: 'US', language: 'en', dateWindow: '7d' },
          resolved_params_json: { niche: 'Photonics' },
          status: 'completed',
          sources_consulted_json: [{ source: 'google_trends_rss' }],
          limitations_json: ['Private analytics omitted cleanly.'],
          created_at: '2026-12-17T00:00:00.000Z',
        },
      ],
      ideas: [
        {
          id: 'idea_p3_ui_1',
          rank_order: 1,
          title: 'Silicon Coupler Loss Explained',
          topic_description: 'Why optical couplers lose light at facet boundaries.',
          original_angle: 'Thermal macro camera comparison',
          suggested_hook: '40% of chip light vanishes right here.',
          recommended_format: 'short',
          trend_category: 'trending_now',
          scores_json: {
            nicheRelevance: 0.9,
            audienceDemand: 0.85,
            trendFreshness: 0.88,
            platformSuitability: 0.92,
            contentGap: 0.84,
            originality: 0.86,
            brandFit: 0.88,
            overall: 0.88,
            rationale: 'Strong visual gap.',
          },
          evidence_refs_json: ['https://news.example/laser'],
          source_dates_json: ['2026-12-16'],
          country_region: 'US',
          estimated_duration_sec: 55,
          status: 'SELECTED',
          duplicate_similarity: 0.12,
        },
      ],
    },
    campaigns: [
      {
        id: 'cmp_p3_ui_1',
        title: 'Waveguide Launch',
        objective: 'Drive creator engineering demos',
        niche: 'Photonics',
        target_audience: 'Hardware engineers',
        primary_platform: 'youtube_shorts',
        aspect_ratio: '9:16',
        language: 'en',
        writing_direction: 'Crisp analytical explainer',
        visual_direction: 'Dark bench macro shots',
        duration_target_sec: 60,
        status: 'active',
        brand_profile_id: 'brp_1',
        constraints_json: { selectedIdeaId: 'idea_p3_ui_1' },
      },
    ],
    brandProfiles: [{ id: 'brp_1', name: 'Helios Optics' }],
  };

  const researchArt = buildCreateResearchHubFromController({
    projectId: 'prj_p3_ui',
    createController: mockController as any,
  });
  const campaignArt = buildCreateCampaignBriefFromController({
    projectId: 'prj_p3_ui',
    aspectRatio: '9:16',
    createController: mockController as any,
  });

  const parsedRsh = validateSingleGenerativeArtifact(researchArt);
  const parsedCmp = validateSingleGenerativeArtifact(campaignArt);
  assert.equal(parsedRsh.kind, 'artifact');
  assert.equal(parsedCmp.kind, 'artifact');

  const serverSafe = sanitizeServerGenerativeArtifacts([researchArt, campaignArt]);
  assert.equal(serverSafe.length, 2);

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: [researchArt, campaignArt],
    }),
  );
  assert.ok(html.includes('RESEARCH &amp; IDEA HUB'));
  assert.ok(html.includes('Silicon Coupler Loss Explained'));
  assert.ok(html.includes('CAMPAIGN BRIEF'));
  assert.ok(html.includes('Waveguide Launch'));

  const calls: string[] = [];
  const r1 = await dispatchGenerativeAction(
    'create_idea_action',
    { ideaId: 'idea_p3_ui_1', status: 'SELECTED', projectId: 'prj_p3_ui' },
    {
      onCreateIdeaAction: async (d) => {
        calls.push(`idea:${d.ideaId}:${d.status}`);
      },
    },
  );
  const r2 = await dispatchGenerativeAction(
    'create_idea_alt_angle',
    { ideaId: 'idea_p3_ui_1', prompt: 'Contrarian optical benchmark' },
    {
      onCreateIdeaAltAngle: async (d) => {
        calls.push(`alt:${d.ideaId}:${d.prompt}`);
      },
    },
  );
  const r3 = await dispatchGenerativeAction(
    'create_idea_to_script',
    { projectId: 'prj_p3_ui', ideaId: 'idea_p3_ui_1', title: 'Silicon Coupler Loss Explained', durationSec: 55 },
    {
      onCreateIdeaToScript: async (d) => {
        calls.push(`script:${d.ideaId}:${d.durationSec}`);
      },
    },
  );
  const r4 = await dispatchGenerativeAction(
    'create_campaign_update',
    { campaignId: 'cmp_p3_ui_1', status: 'archived' },
    {
      onCreateCampaignUpdate: async (d) => {
        calls.push(`cmp:${d.campaignId}:${d.status}`);
      },
    },
  );

  assert.equal(r1.handled, true);
  assert.equal(r2.handled, true);
  assert.equal(r3.handled, true);
  assert.equal(r4.handled, true);
  assert.deepEqual(calls, [
    'idea:idea_p3_ui_1:SELECTED',
    'alt:idea_p3_ui_1:Contrarian optical benchmark',
    'script:idea_p3_ui_1:55',
    'cmp:cmp_p3_ui_1:archived',
  ]);
});

test('Phase 4 Generative UI (create_writing_style, create_script_studio) validate, sanitize, render SSR, and dispatch allowlisted actions', async () => {
  const { buildCreateWritingStyleFromController, buildCreateScriptStudioFromController } = await import(
    '../src/claude-shell/generative-ui/fromCreateController.ts'
  );

  const mockController = {
    writingStylesData: {
      catalog: [
        {
          id: 'investigative_documentary',
          name: 'Investigative Documentary',
          explanation: 'Evidence-driven puzzle sequence.',
          exampleHook: 'Why did the optical bench fail at midnight?',
          toneDescription: 'Analytical, credible',
          suitableVideoTypes: ['documentary', 'explainer'],
          narrativeTraits: ['question-first'],
        },
      ],
      durationPresets: [
        { id: '30s', label: '30 seconds', seconds: 30, category: 'short' },
        { id: '60s', label: '60 seconds', seconds: 60, category: 'short' },
      ],
      profiles: [
        {
          id: 'wst_ui_1',
          name: 'Analytical Lab Cadence',
          base_style: 'investigative_documentary',
          is_hybrid: false,
          hybrid_components_json: '[]',
          tone_description: 'Analytical, credible',
          custom_direction: 'Crisp spoken transitions',
          analysis_json: JSON.stringify({
            hookStructure: 'Question-led visual puzzle',
            sentenceLengthProfile: 'Balanced spoken cadence',
            pacing: 'measured',
            copyrightNotice: 'Extracted structural cadence only; copyrighted sample text is never reproduced.',
            qaWarnings: [],
          }),
        },
      ],
    },
    activeCalibration: {
      language: 'en',
      expectedWpm: 140,
      targetWordCount: 140,
      targetDurationSec: 60,
      estimatedMinutes: 1.0,
      disclaimer: 'Estimated spoken duration prior to ElevenLabs synthesis.',
    },
    activeScript: {
      id: 'scr_ui_1',
      title: 'Optical Couplers Explained',
      language: 'en',
      version: 2,
      target_count: 140,
      actual_count: 96,
    },
    activeScriptRev: {
      id: 'screv_ui_2',
      revision_number: 2,
      writing_style_id: 'wst_ui_1',
      target_duration_sec: 60,
      expected_wpm: 140,
      target_word_count: 140,
      actual_word_count: 96,
      estimated_duration_sec: 41,
      qa_status: 'PASS',
      content_hash: 'hash_screv_2',
      is_approved: false,
      edit_source: 'composer_patch',
      edit_summary: 'Tightened hook',
      locked_segment_ids_json: ['seg_2'],
      segments_json: [
        {
          id: 'seg_1',
          order: 1,
          type: 'hook',
          text: 'How do photonic chips bend light cleanly around tight corners?',
          wordCount: 10,
          estimatedDurationSec: 4,
          writingDirection: 'Question hook',
          deliverySuggestion: 'curious',
          sourceRefs: [],
          qaStatus: 'PASS',
          locked: false,
        },
        {
          id: 'seg_2',
          order: 2,
          type: 'supporting_evidence',
          text: 'High-index silicon waveguides confine photons within 450 nanometers.',
          wordCount: 9,
          estimatedDurationSec: 4,
          writingDirection: 'Technical precision',
          deliverySuggestion: 'confident',
          sourceRefs: ['https://news.example/optics'],
          qaStatus: 'PASS',
          locked: true,
        },
      ],
      qa_report_json: {
        checks: [
          {
            dimension: 'hook',
            status: 'PASS',
            score: 92,
            findings: ['Clear visual curiosity premise'],
            suggestions: [],
          },
        ],
        calibrationNote: 'Target 140 words · Actual 96 words',
      },
    },
    scriptsData: {
      scripts: [{ id: 'scr_ui_1', title: 'Optical Couplers Explained' }],
      revisions: [
        {
          id: 'screv_ui_2',
          script_id: 'scr_ui_1',
          revision_number: 2,
          actual_word_count: 96,
          estimated_duration_sec: 41,
          qa_status: 'PASS',
          edit_source: 'composer_patch',
          edit_summary: 'Tightened hook',
          is_approved: false,
          segments_json: [
            { id: 'seg_1', text: 'How do photonic chips bend light cleanly around tight corners?' },
            { id: 'seg_2', text: 'High-index silicon waveguides confine photons within 450 nanometers.' },
          ],
        },
        {
          id: 'screv_ui_1',
          script_id: 'scr_ui_1',
          revision_number: 1,
          actual_word_count: 102,
          estimated_duration_sec: 44,
          qa_status: 'PASS',
          edit_source: 'ai_generate',
          edit_summary: 'Initial draft',
          is_approved: false,
          segments_json: [
            { id: 'seg_1', text: 'Today we look at how photonic chips bend light around tight corners.' },
            { id: 'seg_2', text: 'High-index silicon waveguides confine photons within 450 nanometers.' },
          ],
        },
      ],
      approvals: [],
    },
    activeStoryboard: { id: 'sb_ui_1', status: 'invalidated' },
    voiceData: { sessions: [{ measured_duration_sec: 42.5 }] },
  };

  const wsArt = buildCreateWritingStyleFromController({
    projectId: 'prj_p4_ui',
    createController: mockController as any,
  });
  const scrArt = buildCreateScriptStudioFromController({
    projectId: 'prj_p4_ui',
    createController: mockController as any,
  });

  assert.equal(validateSingleGenerativeArtifact(wsArt).kind, 'artifact');
  assert.equal(validateSingleGenerativeArtifact(scrArt).kind, 'artifact');
  assert.equal(sanitizeServerGenerativeArtifacts([wsArt, scrArt]).length, 2);

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: [wsArt, scrArt],
    }),
  );
  assert.ok(html.includes('WRITING STYLE &amp; DURATION'));
  assert.ok(html.includes('Investigative Documentary'));
  assert.ok(html.includes('SCRIPT STUDIO &amp; QA'));
  assert.ok(html.includes('How do photonic chips bend light cleanly around tight corners?'));
  assert.ok(html.includes('Measured VO: 42.5s'));

  const calls: string[] = [];
  const wRes = await dispatchGenerativeAction(
    'create_select_writing_style',
    { name: 'Documentary Mix', baseStyle: 'investigative_documentary', isHybrid: true },
    { onCreateSelectWritingStyle: async (d) => { calls.push(`ws:${d.baseStyle}`); } },
  );
  const cRes = await dispatchGenerativeAction(
    'create_calibrate_duration',
    { language: 'hi', targetDurationSec: 45, pauseIntensity: 'dramatic' },
    { onCreateCalibrateDuration: async (d) => { calls.push(`cal:${d.language}:${d.targetDurationSec}`); } },
  );
  const sRes = await dispatchGenerativeAction(
    'create_save_script_revision',
    { scriptId: 'scr_ui_1', restoreFromRevisionId: 'screv_ui_1', editSource: 'restore' },
    { onCreateSaveScriptRevision: async (d) => { calls.push(`rev:${d.scriptId}:${d.restoreFromRevisionId}`); } },
  );
  const eRes = await dispatchGenerativeAction(
    'create_composer_script_edit',
    { scriptId: 'scr_ui_1', instruction: 'Make hook punchier', apply: false },
    { onCreateComposerScriptEdit: async (d) => { calls.push(`edit:${d.scriptId}:${String(d.apply)}`); } },
  );

  assert.equal(wRes.handled, true);
  assert.equal(cRes.handled, true);
  assert.equal(sRes.handled, true);
  assert.equal(eRes.handled, true);
  assert.deepEqual(calls, [
    'ws:investigative_documentary',
    'cal:hi:45',
    'rev:scr_ui_1:screv_ui_1',
    'edit:scr_ui_1:false',
  ]);
});

test('Phase 5 Generative UI (create_voiceover_studio) hides unsupported model settings, renders audio/timing & dispatches actions', async () => {
  const { buildCreateVoiceoverStudioFromController } = await import(
    '../src/claude-shell/generative-ui/fromCreateController.ts'
  );

  const mockController = {
    voiceModels: [
      {
        modelId: 'eleven_flash_v2_5',
        label: 'Flash v2.5 (Fast Preview)',
        description: 'Fast audition',
        languages: ['en', 'hi'],
        maxCharsPerRequest: 10000,
        supportsSpeed: true,
        supportsStability: true,
        supportsSimilarity: false,
        supportsStyle: false,
        supportsSpeakerBoost: false,
        supportsPronunciationDict: false,
        supportsPauseTags: true,
        supportsAudioTags: false,
        supportsParagraphDelivery: true,
        supportsSentenceDelivery: false,
      },
      {
        modelId: 'eleven_v3',
        label: 'Eleven v3 (Dialogue & Audio Tags)',
        description: 'Sentence expressive model',
        languages: ['en', 'hi'],
        maxCharsPerRequest: 5000,
        supportsSpeed: true,
        supportsStability: true,
        supportsSimilarity: true,
        supportsStyle: true,
        supportsSpeakerBoost: true,
        supportsPronunciationDict: true,
        supportsPauseTags: true,
        supportsAudioTags: true,
        supportsParagraphDelivery: true,
        supportsSentenceDelivery: true,
      },
    ],
    voiceData: {
      configured: true,
      voices: [
        {
          voiceId: 'v_arthur_1',
          name: 'Arthur Studio',
          language: 'en',
          accent: 'british',
          presentation: 'warm baritone',
          age: 'middle_aged',
          useCase: 'documentary',
          category: 'premade',
          description: 'Calm analytical documentary tone',
          previewUrl: 'https://cdn.example/arthur.mp3',
          cloningPermitted: true,
        },
      ],
      voiceoverAssets: [
        { id: 'ast_up_vo1', original_name: 'founder-mic-take.wav', duration: 12.4, size: 84200 },
      ],
      sessions: [
        {
          id: 'vos_ui_1',
          status: 'ready',
          provider: 'elevenlabs',
          voice_id: 'v_arthur_1',
          voice_name: 'Arthur Studio',
          model_id: 'eleven_flash_v2_5',
          global_delivery: 'neutral',
          content_hash: 'vohash_1234',
          qa_status: 'PASS',
          measured_duration_sec: 14.2,
          combined_asset_id: 'ast_vo_master',
          settings_json: { speed: 1.0, stability: 0.6 },
          pronunciation_dict_json: [{ term: 'SiPh', spokenAs: 'sigh-figh' }],
          alignment_json: { alignmentSource: 'elevenlabs_timestamps' },
          qa_report_json: {
            warnings: [],
            history: [
              {
                revisionNumber: 1,
                createdAt: '2026-12-19T00:00:00.000Z',
                summary: 'Synthesized 2 segments',
                contentHash: 'vohash_1234',
                measuredDurationSec: 14.2,
              },
            ],
          },
          segments_json: [
            {
              segmentId: 'seg_1',
              order: 1,
              text: 'Why did the photonic ring drift at room temperature?',
              delivery: 'curious',
              pauseAfterSec: 0.4,
              estimatedDurationSec: 4,
              measuredDurationSec: 3.8,
              assetId: 'ast_seg1',
              status: 'ready',
              alignmentSource: 'elevenlabs_timestamps',
              wordTimings: [{ word: 'Why', startSec: 0.0, endSec: 0.25, uncertain: false, source: 'elevenlabs_timestamps' }],
              qaWarnings: [],
            },
          ],
        },
      ],
    },
    lastVoiceAudition: {
      voiceId: 'v_arthur_1',
      audioUrl: '/api/assets/ast_aud_1/file',
      measuredSampleSec: 2.8,
      measuredWpm: 148,
      calibratedScriptDurationSec: 56.8,
      note: 'Calibrated from audition',
    },
    activeScript: { id: 'scr_ui_1', title: 'Optical Ring Explained', actual_count: 140 },
    activeScriptRev: { id: 'screv_ui_1', is_approved: true, actual_word_count: 140, segments_json: [{ text: 'Hook line here.' }] },
    assetsData: { assets: [] },
  };

  const voArt = buildCreateVoiceoverStudioFromController({
    projectId: 'prj_p5_ui',
    createController: mockController as any,
  });
  assert.equal(validateSingleGenerativeArtifact(voArt).kind, 'artifact');
  assert.equal(sanitizeServerGenerativeArtifacts([voArt]).length, 1);

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, {
      rawArtifacts: [voArt],
    }),
  );
  assert.ok(html.includes('VOICEOVER STUDIO'));
  assert.ok(html.includes('Arthur Studio'));
  assert.ok(html.includes('/api/assets/ast_vo_master/file'));
  assert.ok(html.includes('/api/assets/ast_aud_1/file'));
  // Flash v2.5 capability registry hides Similarity / Style / Speaker Boost / Pronunciation Dict controls cleanly!
  assert.equal(html.includes('Speaker Boost enabled'), false);
  assert.equal(html.includes('Pronunciation Dictionary'), false);

  const calls: string[] = [];
  const rAud = await dispatchGenerativeAction(
    'create_voiceover_audition',
    { voiceId: 'v_arthur_1', sampleText: 'Hook line test' },
    { onCreateVoiceoverAudition: async (d) => { calls.push(`aud:${d.voiceId}`); } },
  );
  const rSeg = await dispatchGenerativeAction(
    'create_voiceover_synthesize_segment',
    { sessionId: 'vos_ui_1', segmentId: 'seg_1', delivery: 'confident', pauseAfterSec: 0.5 },
    { onCreateVoiceoverSynthesizeSegment: async (d) => { calls.push(`seg:${d.segmentId}:${d.delivery}`); } },
  );
  const rStitch = await dispatchGenerativeAction(
    'create_voiceover_realign_stitch',
    { sessionId: 'vos_ui_1' },
    { onCreateVoiceoverRealignStitch: async (d) => { calls.push(`stitch:${d.sessionId}`); } },
  );
  const rApp = await dispatchGenerativeAction(
    'create_voiceover_approve',
    { sessionId: 'vos_ui_1', contentHash: 'vohash_1234' },
    { onCreateVoiceoverApprove: async (d) => { calls.push(`app:${d.contentHash}`); } },
  );

  assert.equal(rAud.handled, true);
  assert.equal(rSeg.handled, true);
  assert.equal(rStitch.handled, true);
  assert.equal(rApp.handled, true);
  assert.deepEqual(calls, [
    'aud:v_arthur_1',
    'seg:seg_1:confident',
    'stitch:vos_ui_1',
    'app:vohash_1234',
  ]);
});

test('Phase 6 Generative UI (create_visual_profile, create_asset_library) validate, sanitize, render SSR, and dispatch allowlisted actions', async () => {
  const { buildCreateVisualProfileFromController, buildCreateAssetLibraryFromController } = await import(
    '../src/claude-shell/generative-ui/fromCreateController.ts'
  );

  const mockController = {
    contextData: {
      availableReStyles: [
        { id: 'rsp_1', name: 'Kinetic SaaS Brief', productionType: '2d', revisionNumber: 2, contentHash: 'rehash_99' },
      ],
    },
    assetsData: {
      categories: [
        'characters', 'backgrounds', 'images', 'videos', 'voiceovers',
        'music', 'sound_effects', 'fonts', 'logos', 'illustrations', 'overlays', 'other',
      ],
      categoryCounts: { backgrounds: 1, characters: 0, images: 0, videos: 0, voiceovers: 0, music: 0, sound_effects: 0, fonts: 0, logos: 0, illustrations: 0, overlays: 0, other: 0 },
      styles: [
        {
          id: 'vsp_ui_1',
          name: 'Daylight Bench Visuals',
          application_mode: 'enhanced_cinematic',
          description: 'Crisp studio palette with smooth push-ins.',
          color_rules_json: JSON.stringify({ palette: ['#18181B', '#D97757'], contrastProfile: 'high_clarity', lightingDirection: 'soft_key' }),
          camera_rules_json: JSON.stringify({ shotDurationTargetSec: 3.0, allowedMoves: ['static', 'zoom_in'] }),
          animation_vocabulary_json: JSON.stringify({ motionTempo: 'cinematic_smooth' }),
          transition_rules_json: JSON.stringify({ primary: 'crossfade', transitionDurationSec: 0.35 }),
          typography_rules_json: JSON.stringify({ position: 'lower_third', fontStyle: 'clean_sans_bold' }),
          sound_direction_json: JSON.stringify({ targetLufs: -14, estimatedBpm: 112, mood: 'minimal_pulse' }),
          qa_report_json: JSON.stringify({ status: 'PASS', checks: { issues: [] } }),
          analysis_confidence: 0.9,
          rights_confirmed: true,
          is_approved: false,
          content_hash: 'vhash_abc',
          version: 1,
          current_revision_id: 'vsprev_1',
          approved_revision_id: null,
          source_re_style_id: null,
          unresolved_questions_json: '[]',
          reference_frames_json: '[]',
          revisions: [
            { id: 'vsprev_1', revision_number: 1, application_mode: 'enhanced_cinematic', edit_source: 'analyzed', change_summary: 'Initial', content_hash: 'vhash_abc' },
          ],
        },
      ],
      assets: [
        {
          id: 'ast_bg_1',
          original_name: 'bench-bg.png',
          display_name: 'Studio Bench Backdrop',
          category: 'backgrounds',
          kind: 'reference_image',
          detected_mime: 'image/png',
          size: 42000,
          width: 1920,
          height: 1080,
          checksum: 'deadbeef1234',
          license_type: 'user_owned',
          rights_holder: 'Brand Owner',
          rights_confirmed: true,
          archived: false,
          version: 1,
          usageRefs: ['Storyboard sb_1'],
          dependentScenes: ['Scene 1: Hook'],
        },
      ],
      characters: [
        {
          id: 'chr_ada_1',
          name: 'Ada Narrator',
          status: 'approved',
          current_revision_id: 'chrev_1',
          approved_revision_id: 'chrev_1',
          revisions: [
            {
              id: 'chrev_1',
              revision_number: 1,
              content_hash: 'chhash_1',
              appearance_json: { hair: 'dark_bob' },
              proportions_json: { head: '1:6' },
              colors_json: { palette: ['#D97757'] },
              clothing_json: { coat: 'blazer' },
              expressions_json: ['neutral', 'explaining'],
              reference_asset_ids_json: ['ast_bg_1'],
              animation_constraints_json: { maxRotationDeg: 15, preserveSilhouette: true },
            },
          ],
        },
      ],
    },
    continuityReports: {
      chr_ada_1: {
        characterId: 'chr_ada_1',
        status: 'PASS',
        draftRevisionNumber: 1,
        approvedRevisionNumber: 1,
        preservesApprovedVideos: true,
        issues: [],
      },
    },
  };

  const visArt = buildCreateVisualProfileFromController({ projectId: 'prj_p6_ui', createController: mockController as any });
  const assetArt = buildCreateAssetLibraryFromController({ projectId: 'prj_p6_ui', createController: mockController as any });

  assert.equal(validateSingleGenerativeArtifact(visArt).kind, 'artifact');
  assert.equal(validateSingleGenerativeArtifact(assetArt).kind, 'artifact');
  assert.equal(sanitizeServerGenerativeArtifacts([visArt, assetArt]).length, 2);

  assert.equal(assetArt.payload.characters[0]?.name, 'Ada Narrator');
  assert.equal(assetArt.payload.continuityReports?.[0]?.status, 'PASS');

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, { rawArtifacts: [visArt, assetArt] }),
  );
  assert.ok(html.includes('Daylight Bench Visuals'));
  assert.ok(html.includes('Studio Bench Backdrop'));
  assert.ok(html.includes('Characters Approved'));
  assert.ok(html.includes('12 Categories'));

  const calls: string[] = [];
  const d1 = await dispatchGenerativeAction(
    'create_visual_analyze_refs',
    { projectId: 'prj_p6_ui', name: 'New Look', sourceAssetIdsCsv: 'ast_bg_1', rightsConfirmed: true },
    { onCreateVisualAnalyzeRefs: async (d) => { calls.push(`vis:${d.name}:${(d.sourceAssetIds || []).join(',')}`); } },
  );
  const d2 = await dispatchGenerativeAction(
    'create_visual_import_re_style',
    { projectId: 'prj_p6_ui', reStyleProfileId: 'rsp_1', rightsConfirmed: true },
    { onCreateVisualImportReStyle: async (d) => { calls.push(`re:${d.reStyleProfileId}`); } },
  );
  const d3 = await dispatchGenerativeAction(
    'create_character_approve',
    { characterId: 'chr_ada_1', revisionId: 'chrev_1', contentHash: 'chhash_1' },
    { onCreateCharacterApprove: async (d) => { calls.push(`char:${d.characterId}:${d.contentHash}`); } },
  );

  assert.equal(d1.handled, true);
  assert.equal(d2.handled, true);
  assert.equal(d3.handled, true);
  assert.deepEqual(calls, [
    'vis:New Look:ast_bg_1',
    're:rsp_1',
    'char:chr_ada_1:chhash_1',
  ]);
});

test('Phase 7 Generative UI (create_storyboard_studio) validates, renders SSR, and dispatches storyboard & DAG actions', async () => {
  const { buildCreateStoryboardStudioFromController } = await import(
    '../src/claude-shell/generative-ui/fromCreateController.ts'
  );

  const mockController = {
    contextData: {
      latestScriptRevision: { id: 'screv_1', is_approved: true },
      latestVoiceover: { id: 'vos_1', status: 'ready' },
      visualStyle: { id: 'vsp_1', name: 'Crisp Studio' },
      latestApproval: { id: 'apr_1', approval_status: 'draft', plan_hash: 'ph_123456' },
    },
    activeScriptRev: { id: 'screv_1', is_approved: true },
    voiceData: { sessions: [{ id: 'vos_1', status: 'ready' }] },
    assetsData: { styles: [{ id: 'vsp_1' }] },
    activeStoryboard: {
      id: 'sb_ui_1',
      status: 'draft',
      current_revision_id: 'sbrev_2',
      approved_revision_id: null,
      plan_revision_id: 'pr_1',
    },
    activeStoryboardRev: {
      id: 'sbrev_2',
      revision_number: 2,
      locked_scene_ids_json: JSON.stringify(['scn_1']),
      approved_scene_ids_json: JSON.stringify(['scn_1']),
      qa_report_json: JSON.stringify({ status: 'PASS', issues: [] }),
    },
    storyboardHierarchy: {
      videoTitle: 'Phase 7 Motion Breakdown',
      aspectRatio: '9:16',
      totalDurationSec: 12,
      sequences: [
        {
          id: 'seq_1',
          order: 1,
          title: 'Opening Sequence',
          scenes: [
            {
              id: 'scn_1',
              order: 1,
              title: 'Locked Hook Scene',
              durationSec: 6,
              background: 'Dark matte desk',
              narrationText: 'Every scene tracks its own input hash.',
              transition: 'cut',
              musicCue: 'Subtle ambient pulse',
              soundEffectCues: ['whoosh_soft'],
              status: 'locked',
              characterIds: ['chr_1'],
              assetIds: ['ast_1'],
              shots: [
                {
                  id: 'sh_1',
                  order: 1,
                  title: 'Hero Push-in',
                  visualDescription: 'Slow camera dolly toward kinetic card',
                  durationSec: 6,
                  cameraMove: 'dolly_push',
                  animationInstruction: 'smooth_ease_out',
                  characterIds: ['chr_1'],
                  assetIds: ['ast_1'],
                },
              ],
            },
          ],
        },
      ],
    },
    storyboardsData: {
      revisions: [
        { id: 'sbrev_2', revision_number: 2, edit_source: 'manual_edit', change_summary: 'Split opening scene' },
        { id: 'sbrev_1', revision_number: 1, edit_source: 'initial', change_summary: 'Generated initial storyboard' },
      ],
      latestDiff: [{ sceneId: 'scn_1', sceneTitle: 'Locked Hook Scene', kind: 'changed', summary: 'Duration 5s -> 6s' }],
    },
    compiledGraph: {
      id: 'pgr_1',
      graphHash: 'ghash_999',
      status: 'compiled',
      executionLevels: [['node_script_prep'], ['node_encode'], ['node_upload']],
      nodes: [
        {
          id: 'node_script_prep',
          type: 'script_preparation',
          dependencyIds: [],
          state: 'cached_reused',
          outputRefs: { checksum: 'chk_1' },
        },
        {
          id: 'node_encode',
          type: 'encoding',
          dependencyIds: ['node_script_prep'],
          state: 'pending',
          outputRefs: {},
        },
        {
          id: 'node_upload',
          type: 'upload',
          dependencyIds: ['node_encode'],
          state: 'pending',
          outputRefs: {},
        },
      ],
    },
    videoState: { revision: { id: 'pr_1', content_hash: 'ph_123456' }, approval: null },
  };

  const sbArt = buildCreateStoryboardStudioFromController({
    projectId: 'prj_p7_ui',
    projectTitle: 'Phase 7 Motion Breakdown',
    createController: mockController as any,
  });

  assert.equal(validateSingleGenerativeArtifact(sbArt).kind, 'artifact');
  assert.equal(sanitizeServerGenerativeArtifacts([sbArt]).length, 1);
  assert.equal(sbArt.payload.sequences[0]?.scenes[0]?.locked, true);
  assert.equal(sbArt.payload.graph?.nodes[0]?.state, 'cached');
  assert.equal(sbArt.payload.graph?.nodes[0]?.cacheHit, true);

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, { rawArtifacts: [sbArt] }),
  );
  assert.ok(html.includes('Locked Hook Scene'));
  assert.ok(html.includes('Hero Push-in'));
  assert.ok(html.includes('Approve Storyboard'));

  const calls: string[] = [];
  const r1 = await dispatchGenerativeAction(
    'create_storyboard_toggle_lock',
    { storyboardId: 'sb_ui_1', sceneId: 'scn_1', locked: false },
    { onCreateStoryboardToggleLock: async (d) => { calls.push(`lock:${d.sceneId}:${d.locked}`); } },
  );
  const r2 = await dispatchGenerativeAction(
    'create_storyboard_mutate_scene',
    { storyboardId: 'sb_ui_1', op: 'split_scene', sceneId: 'scn_1' },
    { onCreateStoryboardMutateScene: async (d) => { calls.push(`op:${d.op}:${d.sceneId}`); } },
  );
  const r3 = await dispatchGenerativeAction(
    'create_storyboard_composer_patch',
    { storyboardId: 'sb_ui_1', instruction: 'Set scene 2 zoom_in', sceneIndex: 2, apply: true },
    { onCreateStoryboardComposerPatch: async (d) => { calls.push(`patch:${d.sceneIndex}:${d.apply}`); } },
  );
  const r4 = await dispatchGenerativeAction(
    'create_storyboard_approve_full',
    { storyboardId: 'sb_ui_1' },
    { onCreateStoryboardApproveFull: async (d) => { calls.push(`approve:${d.storyboardId}`); } },
  );
  const r5 = await dispatchGenerativeAction(
    'create_graph_invalidate_nodes',
    { graphId: 'pgr_1', nodeIdsCsv: 'node_script_prep,node_encode', resetFailedOnly: false },
    { onCreateGraphInvalidateNodes: async (d) => { calls.push(`inv:${d.nodeIds.join('+')}`); } },
  );

  assert.equal(r1.handled, true);
  assert.equal(r2.handled, true);
  assert.equal(r3.handled, true);
  assert.equal(r4.handled, true);
  assert.equal(r5.handled, true);
  assert.deepEqual(calls, [
    'lock:scn_1:false',
    'op:split_scene:scn_1',
    'patch:2:true',
    'approve:sb_ui_1',
    'inv:node_script_prep+node_encode',
  ]);
});

test('Phase 8 Generative UI (create_render_monitor, create_video_preview) validates, renders SSR, and dispatches controls', async () => {
  const { buildCreateRenderMonitorFromController, buildCreateVideoPreviewFromController } = await import(
    '../src/claude-shell/generative-ui/fromCreateController.ts'
  );

  const mockController = {
    contextData: {
      latestApproval: { id: 'apr_8', approval_status: 'approved', plan_revision_id: 'pr_8', plan_hash: 'ph_8888' },
    },
    videoState: { approval: { id: 'apr_8', approval_status: 'approved', plan_revision_id: 'pr_8', plan_hash: 'ph_8888' } },
    preflightResult: { ok: true, blockers: [] },
    renderJobs: [{ id: 'job_8', status: 'completed', progress: 100 }],
    monitorData: {
      latestJob: { id: 'job_8', status: 'completed', progress: 100 },
      history: [{ id: 'job_8', status: 'completed', progress: 100, created_at: '2026-12-19T10:00:00Z' }],
      events: [{ id: 'evt_1', type: 'step', message: 'Render completed cleanly', createdAt: '2026-12-19T10:01:00Z' }],
      outputs: [{ id: 'out_8' }],
      mainOutput: {
        id: 'out_8',
        jobId: 'job_8',
        sizeBytes: 1204000,
        durationSec: 6.2,
        width: 720,
        height: 1280,
        codec: 'h264',
        streamUrl: '/api/render-jobs/job_8/output',
        qaPassed: true,
      },
      scenePreviews: [
        {
          sceneId: 'scn_1',
          sceneOrder: 1,
          title: 'Hook Push-In',
          durationSec: 3.1,
          state: 'completed',
          cached: false,
          thumbUrl: '/api/render-jobs/job_8/scenes/scn_1/preview?format=thumb',
          previewVideoUrl: '/api/render-jobs/job_8/scenes/scn_1/preview?format=video',
        },
        {
          sceneId: 'scn_2',
          sceneOrder: 2,
          title: 'Proof Reveal',
          durationSec: 3.1,
          state: 'cached_reused',
          cached: true,
          thumbUrl: '/api/render-jobs/job_8/scenes/scn_2/preview?format=thumb',
          previewVideoUrl: '/api/render-jobs/job_8/scenes/scn_2/preview?format=video',
        },
      ],
      cloudWorkerConfigured: true,
      executionControls: {
        canCancel: false,
        canRetry: true,
        canPause: false,
        canResume: false,
        pauseNote: 'Render executes atomic DAG stages; pause/resume disabled (use Cancel or Retry).',
      },
      telemetry: {
        status: 'completed',
        currentStage: 'completed',
        progressPct: 100,
        retryCount: 0,
        cacheHits: 1,
        cacheMisses: 1,
        completedScenes: 2,
        runningScenes: 0,
        waitingScenes: 0,
        failedScenes: 0,
        errorMessage: null,
        qaReport: {
          pass: true,
          outputChecksum: 'sha256_master_888',
          blackFrames: { count: 0 },
          strictQa: { integratedLoudness: -14.1, truePeak: -1.6, freezeIntervals: [], failures: [] },
        },
      },
    },
  };

  const monArt = buildCreateRenderMonitorFromController({ projectId: 'prj_p8_ui', createController: mockController as any });
  const prevArt = buildCreateVideoPreviewFromController({ projectId: 'prj_p8_ui', createController: mockController as any });
  assert.ok(prevArt);

  assert.equal(validateSingleGenerativeArtifact(monArt).kind, 'artifact');
  assert.equal(validateSingleGenerativeArtifact(prevArt).kind, 'artifact');
  assert.equal(sanitizeServerGenerativeArtifacts([monArt, prevArt]).length, 2);
  assert.equal(monArt.payload.executionControls.canPause, false);

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, { rawArtifacts: [monArt, prevArt] }),
  );
  assert.ok(html.includes('Hook Push-In'));
  assert.ok(html.includes('Output QA PASSED'));
  assert.ok(html.includes('Download Verified MP4'));

  const calls: string[] = [];
  const d1 = await dispatchGenerativeAction(
    'create_cancel_render',
    { jobId: 'job_8' },
    { onCreateCancelRender: async (d) => { calls.push(`cancel:${d.jobId}`); } },
  );
  const d2 = await dispatchGenerativeAction(
    'create_retry_render',
    { jobId: 'job_8' },
    { onCreateRetryRender: async (d) => { calls.push(`retry:${d.jobId}`); } },
  );
  const d3 = await dispatchGenerativeAction(
    'create_refresh_render_monitor',
    { projectId: 'prj_p8_ui' },
    { onCreateRefreshRenderMonitor: async (d) => { calls.push(`refresh:${d.projectId}`); } },
  );

  assert.equal(d1.handled, true);
  assert.equal(d2.handled, true);
  assert.equal(d3.handled, true);
  assert.deepEqual(calls, ['cancel:job_8', 'retry:job_8', 'refresh:prj_p8_ui']);
});

test('Phase 9 Generative UI (create_timeline_editor, create_export_hub) validates, renders SSR & dispatches actions', async () => {
  const {
    buildCreateTimelineEditorFromController,
    buildCreateExportHubFromController,
  } = await import('../src/claude-shell/generative-ui/fromCreateController.ts');

  const mockController = {
    activeTimeline: {
      id: 'tml_p9_1',
      current_revision_id: 'tmrev_p9_2',
      fps: 30,
      duration_ms: 8200,
      aspect_ratio: '9:16',
      resolution: '720x1280',
    },
    timelinesData: {
      timelines: [],
      revisions: [
        { id: 'tmrev_p9_2', revision_number: 2, edit_source: 'composer_patch', summary: 'Split + warmer clip', created_at: new Date().toISOString() },
        { id: 'tmrev_p9_1', revision_number: 1, edit_source: 'initialized', summary: 'Initial 8-track timeline', created_at: new Date().toISOString() },
      ],
      activeCursor: { canUndo: true, canRedo: true, redoCount: 1 },
    },
    activeTimelineRev: {
      id: 'tmrev_p9_2',
      revision_number: 2,
      tracks_json: JSON.stringify([
        { id: 'trk_v_main', category: 'video', subType: 'main_scenes', name: 'Main Scenes', order: 1, muted: false, locked: false, visible: true },
        { id: 'trk_a_music', category: 'audio', subType: 'music', name: 'Music Bed', order: 6, muted: false, locked: false, visible: true },
      ]),
      clips_json: JSON.stringify([
        { id: 'clp_1', trackId: 'trk_v_main', sceneId: 'scn_1', label: 'Hook Push-In', kind: 'video', startMs: 0, endMs: 4100, keyframes: [{ id: 'kf1', timeMs: 2000, property: 'scale', value: 1.15, easing: 'ease_in_out' }], properties: { warmth: 0.25 } },
        { id: 'clp_2', trackId: 'trk_a_music', label: 'Background Score', kind: 'audio', startMs: 0, endMs: 8200, keyframes: [], properties: { volume: 0.14 } },
      ]),
      groups_json: '[]',
      markers_json: JSON.stringify([{ id: 'm1', timeMs: 0, label: 'Scene 1', color: '#D97757' }]),
    },
    compiledGraph: {
      id: 'pgr_p9',
      status: 'compiled',
      nodes: [
        { id: 'node_comp_scn_1', state: 'pending' },
        { id: 'node_comp_scn_2', state: 'cached_reused' },
      ],
    },
    activeStoryboardRev: { id: 'sbrev_1' },
    monitorData: { mainOutput: { jobId: 'job_p9_done' } },
    renderJobs: [{ id: 'job_p9_done', status: 'completed' }],
    exportsData: {
      platforms: [
        {
          platform: 'youtube',
          configVersion: '2026.1',
          aspectRatio: '16:9',
          resolution: '1920x1080',
          maxDurationSec: 43200,
          cropStrategy: 'smart_center',
          titleSafeZone: { topPct: 5, bottomPct: 8, leftPct: 5, rightPct: 5 },
          captionPlacement: { anchor: 'lower_third', maxWidthPct: 82 },
        },
        {
          platform: 'youtube_shorts',
          configVersion: '2026.1',
          aspectRatio: '9:16',
          resolution: '1080x1920',
          maxDurationSec: 180,
          cropStrategy: 'smart_center',
          titleSafeZone: { topPct: 12, bottomPct: 22, leftPct: 8, rightPct: 14 },
          captionPlacement: { anchor: 'center_lower', maxWidthPct: 76 },
        },
      ],
      exports: [
        {
          id: 'exp_p9_1',
          platform: 'youtube_shorts',
          configVersion: '2026.1',
          aspectRatio: '9:16',
          resolution: '1080x1920',
          cropStrategy: 'smart_center',
          status: 'completed',
          outputAssetId: 'ast_exp_1',
          outputChecksum: 'abc123def456',
          downloadUrl: '/api/storage/download/ast_exp_1?exp=999&sig=ok',
          streamUrl: '/api/storage/download/ast_exp_1',
          qaReport: { passed: true },
        },
      ],
    },
  };

  const tlArt = buildCreateTimelineEditorFromController({ projectId: 'prj_p9', createController: mockController as any });
  const expArt = buildCreateExportHubFromController({ projectId: 'prj_p9', createController: mockController as any });

  assert.equal(validateSingleGenerativeArtifact(tlArt).kind, 'artifact');
  assert.equal(validateSingleGenerativeArtifact(expArt).kind, 'artifact');
  assert.equal(sanitizeServerGenerativeArtifacts([tlArt, expArt]).length, 2);

  const html = renderToStaticMarkup(
    React.createElement(GenerativeArtifactRenderer, { rawArtifacts: [tlArt, expArt] }),
  );
  assert.ok(html.includes('Hook Push-In'));
  assert.ok(html.includes('Selective DAG:'));
  assert.ok(html.includes('YouTube Shorts (9:16)'));
  assert.ok(html.includes('/api/storage/download/ast_exp_1?exp=999&amp;sig=ok'));

  const calls: string[] = [];
  assert.equal((await dispatchGenerativeAction('create_timeline_init', { projectId: 'prj_p9' }, { onCreateTimelineInit: async (d) => { calls.push(`init:${d.projectId}`); } })).handled, true);
  assert.equal((await dispatchGenerativeAction('create_timeline_op', { timelineId: 'tml_p9_1', op: 'split_clip', clipId: 'clp_1', splitMs: 2050 }, { onCreateTimelineOp: async (d) => { calls.push(`op:${d.op}:${d.clipId}:${d.splitMs}`); } })).handled, true);
  assert.equal((await dispatchGenerativeAction('create_timeline_undo', { timelineId: 'tml_p9_1' }, { onCreateTimelineUndo: async (d) => { calls.push(`undo:${d.timelineId}`); } })).handled, true);
  assert.equal((await dispatchGenerativeAction('create_timeline_redo', { timelineId: 'tml_p9_1' }, { onCreateTimelineRedo: async (d) => { calls.push(`redo:${d.timelineId}`); } })).handled, true);
  assert.equal((await dispatchGenerativeAction('create_timeline_restore', { timelineId: 'tml_p9_1', revisionNumber: 1 }, { onCreateTimelineRestore: async (d) => { calls.push(`restore:${d.revisionNumber}`); } })).handled, true);
  assert.equal((await dispatchGenerativeAction('create_timeline_composer_patch', { timelineId: 'tml_p9_1', instruction: 'Make warmer', apply: true }, { onCreateTimelineComposerPatch: async (d) => { calls.push(`patch:${d.instruction}`); } })).handled, true);
  assert.equal((await dispatchGenerativeAction('create_export_batch', { projectId: 'prj_p9', platformsCsv: 'youtube,youtube_shorts', cropStrategy: 'scale_pad' }, { onCreateExportBatch: async (d) => { calls.push(`batch:${d.platforms.join('+')}:${d.cropStrategy}`); } })).handled, true);
  assert.deepEqual(calls, [
    'init:prj_p9',
    'op:split_clip:clp_1:2050',
    'undo:tml_p9_1',
    'redo:tml_p9_1',
    'restore:1',
    'patch:Make warmer',
    'batch:youtube+youtube_shorts:scale_pad',
  ]);
});

after(async () => {
  const { closeDatabase } = await import('../server/db.ts');
  await closeDatabase().catch(() => {});
});
