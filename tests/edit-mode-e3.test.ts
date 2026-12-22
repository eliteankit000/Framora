import assert from 'node:assert/strict';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  analyzeReferenceStyleOutsideTx,
  applyStyleRecipeToProjectTx,
  restoreStyleRecipeRevisionTx,
  synthesizeStyleRecipeRules,
} from '../server/lib/edit-mode/reference-styles.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editStyleRecipePayloadSchema,
} from '../src/claude-shell/generative-ui/schema.ts';
import { dispatchGenerativeAction } from '../src/claude-shell/generative-ui/actions.ts';

let passed = 0;
let failed = 0;

async function runCase(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`FAIL: ${name} -> ${err?.message || err}`);
  }
}

await runCase('server and client allowlists include all E3 style recipe actions', () => {
  const e3Actions = [
    'extract_edit_style_recipe',
    'update_edit_style_recipe',
    'clone_edit_style_recipe',
    'restore_edit_style_revision',
    'archive_edit_style_recipe',
    'apply_edit_style_recipe',
  ] as const;

  for (const act of e3Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

await runCase('analyzeReferenceStyleOutsideTx rejects missing rights confirmation fail-closed', async () => {
  await assert.rejects(
    () =>
      analyzeReferenceStyleOutsideTx({
        userId: 'usr_1',
        name: 'Unauthorized Style',
        references: [{ assetId: 'ast_1', role: 'overall' }],
        rightsConfirmed: false,
      }),
    (err: any) => err?.status === 400,
  );
});

await runCase('synthesizeStyleRecipeRules resolves multi-reference precedence and flags conflicts', () => {
  const out = synthesizeStyleRecipeRules(
    [
      {
        assetId: 'ast_rhythm',
        filename: 'fast_edit.mp4',
        role: 'rhythm',
        durationSec: 12,
        cutCount: 10,
        avgShotSec: 1.09,
        cutsPerMin: 50,
        cutTimestamps: [1.1, 2.2, 3.3],
        metrics: {
          brightness: { mean: 0.8 },
          contrast: { mean: 0.25 },
          saturation: { mean: 0.6 },
          palette: [{ hex: '#FFFFFF', share: 0.7 }],
        },
        loudness: { integratedLufs: -11.5 },
      },
      {
        assetId: 'ast_color',
        filename: 'moody_grade.mp4',
        role: 'color',
        durationSec: 20,
        cutCount: 3,
        avgShotSec: 5.0,
        cutsPerMin: 9,
        cutTimestamps: [5.0, 10.0, 15.0],
        metrics: {
          brightness: { mean: 0.28 },
          contrast: { mean: 0.31 },
          saturation: { mean: 0.18 },
          palette: [{ hex: '#141413', share: 0.65 }, { hex: '#D97757', share: 0.35 }],
        },
        loudness: { integratedLufs: -19.2 },
      },
    ],
    'enhanced_style',
  );

  assert.equal(out.pacingRules.tempo, 'fast_social');
  assert.equal(out.colorGrade.palette[0].hex, '#141413');
  assert.ok(out.colorGrade.saturationBoost >= 1.1, 'enhanced_style should boost saturation cleanly');
  assert.ok(out.conflicts.some((c) => c.includes('Pacing conflict')), 'must detect pacing spread > 15 cuts/min');
  assert.ok(out.conflicts.some((c) => c.includes('Exposure conflict')), 'must detect luminance spread > 0.35');
  assert.ok(out.conflicts.some((c) => c.includes('Saturation conflict')), 'must detect saturation spread > 0.35');
  assert.ok(out.conflicts.some((c) => c.includes('Loudness conflict')), 'must detect LUFS spread > 4.0');
});

await runCase('restoreStyleRecipeRevisionTx creates forward immutable revision snapshot', async () => {
  const inserted: any[] = [];
  const styleRow = {
    id: 'emsty_1',
    user_id: 'usr_1',
    name: 'Brand Cut',
    current_revision_id: 'emstrev_2',
    approved_revision_id: 'emstrev_2',
  };
  const rev1 = {
    id: 'emstrev_1',
    style_recipe_id: 'emsty_1',
    user_id: 'usr_1',
    revision_number: 1,
    reference_roles_json: '[]',
    pacing_rules_json: '{"tempo":"fast_social"}',
    cut_rhythm_json: '{}',
    transition_rules_json: '{"primary":"hard_cut"}',
    color_grade_json: '{}',
    typography_caption_json: '{}',
    audio_mix_rules_json: '{"targetLufs":-14}',
    broll_frequency_json: '{}',
    hook_structure_json: '{}',
    source_evidence_json: '[]',
    conflicts_json: '[]',
    confidence_score: 0.88,
    content_hash: 'hash_v1',
  };

  const mockTx: any = {
    async get(sql: string, params: any[]) {
      if (sql.includes('FROM em_style_recipes')) return params[1] === 'usr_1' ? styleRow : undefined;
      if (sql.includes('ORDER BY revision_number DESC LIMIT 1')) return { revision_number: 2 };
      if (sql.includes('WHERE id = ? AND style_recipe_id = ?')) return params[0] === 'emstrev_1' ? rev1 : undefined;
      if (sql.includes('FROM em_style_recipe_revisions WHERE id = ?')) return inserted[0];
      return undefined;
    },
    async run(sql: string, params: any[]) {
      if (sql.includes('INSERT INTO em_style_recipe_revisions')) {
        inserted.push({ id: params[0], revision_number: params[3], content_hash: params[16], change_summary: params[17] });
      }
      if (sql.includes('UPDATE em_style_recipes')) {
        styleRow.current_revision_id = params[0];
        styleRow.approved_revision_id = params[1];
      }
      return { changes: 1 };
    },
  };

  const restored = await restoreStyleRecipeRevisionTx(mockTx, {
    userId: 'usr_1',
    styleId: 'emsty_1',
    revisionId: 'emstrev_1',
  });
  assert.equal(restored.revision.revision_number, 3, 'restoring v1 on top of v2 must append forward v3');
  assert.equal(restored.revision.content_hash, 'hash_v1');
  assert.equal(styleRow.approved_revision_id, restored.revision.id);
});

await runCase('applyStyleRecipeToProjectTx binds recipe to authorized project cleanly', async () => {
  let clearedPin = false;
  let boundPid: string | null = null;
  const mockTx: any = {
    async get(sql: string, params: any[]) {
      if (sql.includes('FROM projects')) return params[1] === 'usr_1' ? { id: params[0] } : undefined;
      if (sql.includes('FROM em_style_recipes')) {
        return params[1] === 'usr_1' ? { id: params[0], project_id: boundPid, is_archived: false } : undefined;
      }
      return undefined;
    },
    async run(sql: string, params: any[]) {
      if (sql.includes('SET pinned_style_profile_id = NULL')) clearedPin = true;
      if (sql.includes('UPDATE em_style_recipes SET project_id = ?')) boundPid = params[0];
      return { changes: 1 };
    },
  };

  const out = await applyStyleRecipeToProjectTx(mockTx, {
    userId: 'usr_1',
    projectId: 'prj_9',
    styleId: 'emsty_2',
  });
  assert.equal(clearedPin, true);
  assert.equal(out.project_id, 'prj_9');
});

await runCase('buildServerEditGenerativeArtifacts emits valid edit_style_recipe payload with copyright notice', () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_e3_1',
    userPrompt: 'Analyze reference video style and compare color palette',
    activeProject: {
      id: 'prj_e3_1',
      name: 'Brand Style Project',
      aspect_ratio: '9:16',
      target_duration_sec: 30,
    },
    projectsList: [],
    mediaRows: [
      {
        id: 'emmd_ref',
        asset_id: 'ast_ref',
        original_name: 'ref_commercial.mp4',
        media_role: 'reference_video',
        rights_confirmed: true,
        inspection_status: 'ready',
        duration: 15,
      },
    ],
    styleLibrary: [
      {
        id: 'emsty_1',
        name: 'Warm Contrast Commercial',
        application_mode: 'close_style_match',
        is_archived: false,
        current_revision_id: 'emstrev_1',
      },
    ],
    activeStyleDetail: {
      style: {
        id: 'emsty_1',
        name: 'Warm Contrast Commercial',
        description: 'Measured from reference',
        application_mode: 'close_style_match',
        is_archived: false,
        rights_confirmed: true,
        current_revision_id: 'emstrev_1',
        approved_revision_id: 'emstrev_1',
      },
      revisions: [
        {
          id: 'emstrev_1',
          revision_number: 1,
          change_summary: 'Initial extraction',
          content_hash: 'sha256_abc',
          confidence_score: 0.87,
          pacing_rules_json: JSON.stringify({ avgShotSec: 1.4, cutsPerMin: 42, tempo: 'fast_social', silenceGapMaxSec: 0.25, hookMaxSec: 2.5 }),
          transition_rules_json: JSON.stringify({ primary: 'hard_cut', crossfadeDurationSec: 0.15, allowed: ['cut', 'crossfade'] }),
          color_grade_json: JSON.stringify({ palette: [{ hex: '#141413', share: 0.5 }, { hex: '#D97757', share: 0.5 }], targetBrightness: 0.48, targetContrast: 0.22, saturationBoost: 1.05 }),
          typography_caption_json: JSON.stringify({ placement: 'lower_third_safe', fontStyle: 'clean_sans_bold', maxWordsPerLine: 4, highlightAccent: true }),
          audio_mix_rules_json: JSON.stringify({ targetLufs: -14, maxTruePeakDbtp: -1, duckingDb: -16, voicePriority: true }),
          broll_frequency_json: JSON.stringify({ intervalSec: 3, minCoverageRatio: 0.35 }),
          source_evidence_json: JSON.stringify([{ assetId: 'ast_ref', filename: 'ref_commercial.mp4', role: 'overall', durationSec: 15, cutCount: 9, avgShotSec: 1.5, cutsPerMin: 36, cutTimestamps: [1.5, 3.0] }]),
          conflicts_json: JSON.stringify([]),
          reference_roles_json: JSON.stringify([{ assetId: 'ast_ref', role: 'overall' }]),
        },
      ],
    },
    justExtractedStyle: true,
    intents: ['analyze_reference_style'],
    hasAttachments: true,
  });

  const recipeArt = artifacts.find((a) => a.type === 'edit_style_recipe');
  assert.ok(recipeArt, 'expected edit_style_recipe artifact');
  const parsed = editStyleRecipePayloadSchema.parse(recipeArt!.payload);
  assert.equal(parsed.activeRecipe?.name, 'Warm Contrast Commercial');
  assert.ok(parsed.activeRecipe?.copyrightNotice.toLowerCase().includes('never copied'));
  assert.equal(sanitizeServerGenerativeArtifacts([recipeArt]).length, 1);
});

await runCase('dispatchGenerativeAction handles E3 actions cleanly', async () => {
  let calledArchive = false;
  const res = await dispatchGenerativeAction(
    'archive_edit_style_recipe',
    { styleId: 'emsty_1', archived: true },
    {
      onArchiveEditStyleRecipe: ({ archived }) => {
        calledArchive = archived;
      },
    },
  );
  assert.equal(res.handled, true);
  assert.equal(calledArchive, true);
});

console.log(`\nEdit Mode E3 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
