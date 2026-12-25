import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.NODE_ENV = 'test';
process.env.VISTOON_TEST_ISOLATED = '1';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';

const {
  getRegisteredArtifactTypes,
  validateSingleGenerativeArtifact,
} = await import('../src/claude-shell/generative-ui/registry.ts');
const { GenerativeArtifactRenderer } = await import('../src/claude-shell/generative-ui/GenerativeArtifactRenderer.tsx');
const { serverGenerativeArtifactSchema } = await import('../server/lib/generative-ui.ts');
const { closeDatabase } = await import('../server/db.ts');

test.after(async () => {
  await closeDatabase();
});

const CANONICAL_12_TYPES = [
  'option_picker',
  'scene_selector',
  'asset_selector',
  'timeline_selector',
  'revision_picker',
  'result_list',
  'qa_report',
  'preview_player',
  'approval_gate',
  'status_summary',
  'cost_estimate',
  'notice',
] as const;

const SAMPLE_ARTIFACTS = [
  {
    schemaVersion: 1,
    id: 'cat_option_picker',
    type: 'option_picker',
    revision: 1,
    status: 'ready',
    title: 'Choose direction',
    payload: {
      itemType: 'option',
      multiSelect: true,
      options: [
        { id: 'o1', label: 'Bold Kinetic' },
        { id: 'o2', label: 'Minimal Story' },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_scene_selector',
    type: 'scene_selector',
    revision: 1,
    status: 'ready',
    title: 'Scenes',
    payload: {
      scenes: [
        { id: 'sc1', label: 'Scene 1 — Hook', startSec: 0, endSec: 4 },
        { id: 'sc2', label: 'Scene 2 — Reveal', startSec: 4, endSec: 12 },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_asset_selector',
    type: 'asset_selector',
    revision: 1,
    status: 'ready',
    title: 'Uploaded assets',
    payload: {
      assets: [
        { id: 'a1', name: 'intro.mp4', kind: 'raw_footage', status: 'ready', durationSec: 14, rightsConfirmed: true },
        { id: 'a2', name: 'broll.mp4', kind: 'b_roll', status: 'processing', rightsConfirmed: false },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_timeline_selector',
    type: 'timeline_selector',
    revision: 1,
    status: 'ready',
    title: 'Timeline clips',
    payload: {
      timelineRevisionId: 'rev_tl_4',
      clips: [
        { id: 'c1', trackId: 'V1', label: 'Opening shot', startSec: 0, endSec: 5 },
        { id: 'c2', trackId: 'A1', label: 'Voiceover', startSec: 0, endSec: 10 },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_revision_picker',
    type: 'revision_picker',
    revision: 1,
    status: 'ready',
    title: 'Revisions',
    payload: {
      revisions: [
        { id: 'r1', label: 'Rev 1', summary: 'Initial cut', contentHash: 'aaaa1111bbbb' },
        { id: 'r2', label: 'Rev 2', summary: 'Tightened intro', contentHash: 'cccc2222dddd', isCurrent: true },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_result_list',
    type: 'result_list',
    revision: 1,
    status: 'ready',
    title: 'Search results',
    payload: {
      results: [
        { id: 'res1', label: 'Quote match', snippet: 'Launch faster', startSec: 12, endSec: 18, scoreLabel: '0.94' },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_qa_report',
    type: 'qa_report',
    revision: 1,
    status: 'ready',
    title: 'QA report',
    payload: {
      overallPassed: false,
      summary: '1 loudness warning found.',
      findings: [
        { id: 'f1', label: 'Loudness -11 LUFS', severity: 'warning', detail: 'Target -14 LUFS', timestampSec: 8 },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_preview_player',
    type: 'preview_player',
    revision: 1,
    status: 'ready',
    title: 'Preview',
    payload: {
      mediaKind: 'video',
      mediaUrl: '/api/assets/ast_1/file',
      durationSec: 15,
      markers: [{ id: 'm1', label: 'Hook', timeSec: 0 }],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_approval_gate',
    type: 'approval_gate',
    revision: 1,
    status: 'needs_input',
    title: 'Approve render',
    payload: {
      approvalId: 'ap_1',
      actionSummary: 'Start cloud render of Rev 4.',
      scope: '1080x1920 MP4',
      costEstimateLabel: '~$0.12 (estimate)',
      revisionId: 'rev_4',
      contentHash: 'deadbeef12345678',
      status: 'pending',
      options: [
        { key: '1', id: 'approve', label: 'Approve', effect: 'Runs render' },
        { key: '2', id: 'reject', label: 'Reject', effect: 'Cancels' },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_status_summary',
    type: 'status_summary',
    revision: 1,
    status: 'ready',
    title: 'Job summary',
    payload: {
      headline: 'Render complete',
      state: 'complete',
      items: [
        { label: 'Duration', value: '30.0s' },
        { label: 'Audio', value: '-14.0 LUFS' },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_cost_estimate',
    type: 'cost_estimate',
    revision: 1,
    status: 'ready',
    title: 'Render cost',
    payload: {
      totalLabel: '12 credits (estimate)',
      lines: [
        { label: 'Draft render', estimateLabel: '4 credits' },
        { label: 'Mastering pass', estimateLabel: '8 credits' },
      ],
    },
  },
  {
    schemaVersion: 1,
    id: 'cat_notice',
    type: 'notice',
    revision: 1,
    status: 'ready',
    title: 'Info notice',
    payload: {
      text: 'All uploaded media verified cleanly.',
      severity: 'info',
    },
  },
];

test('All 12 canonical selection-only catalog types are registered on client + server and render zero uploads or editors', () => {
  const registered = new Set(getRegisteredArtifactTypes());
  for (const t of CANONICAL_12_TYPES) {
    assert.ok(registered.has(t), `Missing client registry type: ${t}`);
  }

  for (const sample of SAMPLE_ARTIFACTS) {
    const serverCheck = serverGenerativeArtifactSchema.safeParse(sample);
    assert.equal(serverCheck.success, true, `Server schema rejected ${sample.type}`);

    const clientCheck = validateSingleGenerativeArtifact(sample);
    assert.equal(clientCheck.kind, 'artifact', `Client validator rejected ${sample.type}`);

    const html = renderToStaticMarkup(
      React.createElement(GenerativeArtifactRenderer, { rawArtifacts: [sample] }),
    );
    assert.ok(!html.includes('type="file"'), `${sample.type} must not render file input`);
    assert.ok(!html.includes('<input'), `${sample.type} must not render <input>`);
    assert.ok(!html.includes('<textarea'), `${sample.type} must not render <textarea>`);
    assert.ok(!html.includes('<select'), `${sample.type} must not render <select>`);
    if (sample.type === 'cost_estimate') {
      assert.match(html, /Estimate/i);
    }
    if (sample.type === 'approval_gate') {
      assert.ok(html.includes('rev_4'));
      assert.ok(html.includes('deadbeef1234'));
    }
  }
});

test('preview_player rejects dangerous URL schemes cleanly', () => {
  const bad = {
    ...SAMPLE_ARTIFACTS.find((s) => s.type === 'preview_player')!,
    payload: {
      mediaKind: 'video',
      mediaUrl: 'javascript:alert(1)',
    },
  };
  const html = renderToStaticMarkup(React.createElement(GenerativeArtifactRenderer, { rawArtifacts: [bad] }));
  assert.ok(!html.includes('javascript:alert(1)'));
  assert.match(html, /blocked/i);
});

test('Static upload-policy audit: zero upload inputs/dropzones/triggers outside prompt box + flow', () => {
  const root = process.cwd();
  const auditedFiles = [
    'src/claude-shell/components/EditMediaUploadPanel.tsx',
    'src/claude-shell/components/artifacts/AssetBrowserArtifact.tsx',
    'src/claude-shell/components/artifacts/ScriptEditorArtifact.tsx',
    'src/claude-shell/generative-ui/components/CreateAssetLibraryArtifact.tsx',
    'src/claude-shell/generative-ui/components/EditPlanArtifact.tsx',
    'src/claude-shell/generative-ui/components/EditStyleRecipeArtifact.tsx',
    'src/claude-shell/generative-ui/components/MediaIntakeArtifact.tsx',
    'src/claude-shell/generative-ui/components/OptionPickerArtifact.tsx',
    'src/claude-shell/generative-ui/components/catalog/SelectionOnlyCatalog.tsx',
    'src/claude-shell/generative-ui/fromEditController.ts',
    'src/claude-shell/generative-ui/fromReController.ts',
  ];

  for (const rel of auditedFiles) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.ok(!/type\s*=\s*["']file["']/.test(src), `Forbidden type="file" found in ${rel}`);
    assert.ok(!/webkitdirectory/.test(src), `Forbidden folder picker found in ${rel}`);
    assert.ok(!/getUserMedia/.test(src), `Forbidden camera/mic capture found in ${rel}`);
    assert.ok(!/\bonDrop\s*=/.test(src), `Forbidden dropzone found in ${rel}`);
    assert.ok(!/open_edit_media_picker['"]\s*[,)]/.test(src) || rel.includes('MediaIntakeArtifact.tsx'), `Forbidden open_edit_media_picker trigger found in ${rel}`);
    assert.ok(!/actionId:\s*['"]attach_reference_media['"]/.test(src), `Forbidden attach_reference_media button found in ${rel}`);
  }

  const catalogSrc = fs.readFileSync(
    path.join(root, 'src/claude-shell/generative-ui/components/catalog/SelectionOnlyCatalog.tsx'),
    'utf8',
  );
  assert.ok(!/<(input|textarea|select)\b/.test(catalogSrc), 'SelectionOnlyCatalog must have zero form inputs');
  const scriptEditorSrc = fs.readFileSync(
    path.join(root, 'src/claude-shell/components/artifacts/ScriptEditorArtifact.tsx'),
    'utf8',
  );
  assert.ok(!/<textarea\b/.test(scriptEditorSrc), 'ScriptEditorArtifact must be read-only (zero <textarea>)');
});
