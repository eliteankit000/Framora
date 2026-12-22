import assert from 'node:assert/strict';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  evaluateEditorialQa,
  evaluateEditQaGate,
} from '../server/lib/edit-mode/editing-engine.ts';
import type { StructuredQaReport } from '../server/lib/qa-verifier.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editQaPreviewPayloadSchema,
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

function makeTechQa(overrides?: Partial<StructuredQaReport>): StructuredQaReport {
  return {
    pass: true,
    passed: true,
    overallPass: true,
    durationSec: 6.0,
    fileSizeBytes: 512000,
    width: 720,
    height: 1280,
    videoCodec: 'h264',
    audioCodec: 'aac',
    pixelFormat: 'yuv420p',
    fpsRational: { num: 30, den: 1 },
    frameCount: 180,
    integratedLoudness: -14.1,
    truePeak: -1.4,
    freezeIntervals: [],
    checks: {
      fileNonEmpty: true,
      hasVideoStream: true,
      resolutionMatch: true,
      durationMatch: true,
      codecValid: true,
      audioPresent: true,
      truePeakValid: true,
      loudnessValid: true,
      noExcessiveFreeze: true,
    },
    failures: [],
    ...overrides,
  };
}

await runCase('server and client allowlists include accept_verified_draft identically', () => {
  assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes('accept_verified_draft'));
  assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes('accept_verified_draft'));
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

await runCase('evaluateEditorialQa & evaluateEditQaGate distinguish PASS, PASS_WITH_WARNINGS, and FAIL strictly', () => {
  const cleanTech = makeTechQa();
  const cleanEd = evaluateEditorialQa({
    operationsCount: 2,
    expectedDurationSec: 6.0,
    measuredDurationSec: 6.0,
    techQa: cleanTech,
    captionCuesCount: 2,
    shotsMissingDuration: 0,
    operations: [
      { shotId: 'sh1', assetId: 'a1', brollOverlayAssetId: 'b1' },
      { shotId: 'sh2', assetId: 'a1', brollOverlayAssetId: 'b2' },
    ],
    captionCues: [
      { shotId: 'sh1', text: 'Opening', startSec: 0, endSec: 2.5 },
      { shotId: 'sh2', text: 'Close', startSec: 2.5, endSec: 6.0 },
    ],
    blackIntervals: [],
    silenceIntervals: [],
  });
  const cleanGate = evaluateEditQaGate(cleanTech, cleanEd);
  assert.equal(cleanGate.verdictState, 'PASS');
  assert.equal(cleanGate.canPromoteToVerifiedDraft, true);

  // Brief black transition gap triggers warning but still allows promotion
  const warnEd = evaluateEditorialQa({
    operationsCount: 2,
    expectedDurationSec: 6.0,
    measuredDurationSec: 6.0,
    techQa: cleanTech,
    captionCuesCount: 1,
    shotsMissingDuration: 0,
    operations: [
      { shotId: 'sh1', assetId: 'a1', brollOverlayAssetId: 'b1' },
      { shotId: 'sh2', assetId: 'a1', brollOverlayAssetId: 'b1' },
    ],
    blackIntervals: [{ startSec: 2.4, endSec: 2.8, durationSec: 0.4 }],
    silenceIntervals: [],
  });
  const warnGate = evaluateEditQaGate(cleanTech, warnEd);
  assert.equal(warnGate.verdictState, 'PASS_WITH_WARNINGS');
  assert.equal(warnGate.canPromoteToVerifiedDraft, true);
  assert.ok(warnGate.warnings.length >= 1);

  // Severe black frames (> 0.6s) or failed truePeak MUST block VERIFIED_DRAFT
  const blackFailEd = evaluateEditorialQa({
    operationsCount: 2,
    expectedDurationSec: 6.0,
    measuredDurationSec: 6.0,
    techQa: cleanTech,
    captionCuesCount: 1,
    shotsMissingDuration: 0,
    blackIntervals: [{ startSec: 1.0, endSec: 2.4, durationSec: 1.4 }],
    silenceIntervals: [],
  });
  const blackFailGate = evaluateEditQaGate(cleanTech, blackFailEd);
  assert.equal(blackFailGate.verdictState, 'FAIL');
  assert.equal(blackFailGate.canPromoteToVerifiedDraft, false);
  assert.equal(blackFailEd.isDiagnosticPreviewOnly, true);

  const audioFailTech = makeTechQa({
    pass: false,
    truePeak: 0.4,
    checks: {
      fileNonEmpty: true,
      hasVideoStream: true,
      resolutionMatch: true,
      durationMatch: true,
      codecValid: true,
      audioPresent: true,
      truePeakValid: false,
      loudnessValid: true,
      noExcessiveFreeze: true,
    },
    failures: ['Audio truePeak invalid (0.4 dBTP > -1 dBTP)'],
  });
  const audioGate = evaluateEditQaGate(audioFailTech, cleanEd);
  assert.equal(audioGate.canPromoteToVerifiedDraft, false);
});

await runCase('buildServerEditGenerativeArtifacts blocks VERIFIED_DRAFT badge and download on failed QA jobs', () => {
  const failedArtifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_e7_fail',
    userPrompt: 'Show QA report and preview draft',
    activeProject: { id: 'prj_1', name: 'Test Cut', aspect_ratio: '9:16', target_duration_sec: 15 },
    projectsList: [],
    mediaRows: [],
    editJobs: [
      {
        id: 'emjob_fail',
        job_kind: 'full_edit',
        status: 'failed',
        qa_passed: false,
        repair_attempts: 2,
        progress_pct: 95,
        current_stage: 'qa_checking',
        error_message: 'True peak exceeded -1.0 dBTP',
        downloadUrl: '/should/not/be/exposed',
        technical_qa_json: JSON.stringify(makeTechQa({ pass: false, failures: ['True peak too high'] })),
        editorial_qa_json: JSON.stringify({
          passed: false,
          verdictState: 'FAIL',
          checks: [{ name: 'audio_clarity_and_peak_hygiene', pass: false, detail: 'Peak 0.2 dBTP' }],
          warnings: [],
          repairSuggestion: 'Re-run loudnorm',
        }),
      },
    ],
    originalSources: [
      { assetId: 'ast_1', originalName: 'raw.mp4', mediaRole: 'raw_footage', streamUrl: '/api/storage/signed/ast_1' },
    ],
    intents: ['project_overview'],
    hasAttachments: false,
  });

  const qaArtFail = failedArtifacts.find((a) => a.type === 'edit_qa_preview');
  assert.ok(qaArtFail, 'expected edit_qa_preview artifact for failed QA');
  const parsedFail = editQaPreviewPayloadSchema.parse(qaArtFail!.payload);
  assert.equal(parsedFail.latestJob?.isVerifiedDraft, false);
  assert.equal(parsedFail.latestJob?.isDiagnosticPreviewOnly, true);
  assert.equal(parsedFail.latestJob?.downloadUrl, null, 'failed job must not expose VERIFIED_DRAFT playback URL');
  assert.equal(parsedFail.actions, undefined, 'failed job must not present accept_verified_draft action');

  const passArtifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_e7_pass',
    userPrompt: 'Preview verified draft and compare original vs edited',
    activeProject: { id: 'prj_1', name: 'Test Cut', aspect_ratio: '9:16', target_duration_sec: 15 },
    projectsList: [],
    mediaRows: [],
    latestManifest: {
      id: 'emman_1',
      manifest_hash: 'manhash_1',
      storyboard_revision_id: 'rev_1',
      aspect_ratio: '9:16',
      resolution: '720x1280',
      operations_json: JSON.stringify([
        { shotId: 'sh1', timelineStartSec: 0, timelineEndSec: 2.5 },
        { shotId: 'sh2', timelineStartSec: 2.5, timelineEndSec: 6.0 },
      ]),
    },
    latestApproval: { id: 'apr_1', storyboard_hash: 'sbhash_1' },
    latestStoryboardRev: { id: 'rev_1', revision_number: 1 },
    editJobs: [
      {
        id: 'emjob_ok',
        job_kind: 'full_edit',
        status: 'verified_draft',
        qa_passed: true,
        repair_attempts: 1,
        progress_pct: 100,
        current_stage: 'verified_draft',
        output_duration_sec: 6.0,
        output_checksum: 'sha256_out_1',
        downloadUrl: '/api/storage/signed/ast_out_ok',
        technical_qa_json: JSON.stringify(makeTechQa()),
        editorial_qa_json: JSON.stringify({
          passed: true,
          verdictState: 'PASS',
          checks: [{ name: 'all_approved_shots_rendered', pass: true, detail: '2 operations compiled' }],
          warnings: [],
          userAccepted: false,
        }),
      },
    ],
    originalSources: [
      { assetId: 'ast_1', originalName: 'raw.mp4', mediaRole: 'raw_footage', streamUrl: '/api/storage/signed/ast_1' },
    ],
    intents: ['project_overview'],
    hasAttachments: false,
  });

  const qaArtPass = passArtifacts.find((a) => a.type === 'edit_qa_preview');
  assert.ok(qaArtPass);
  const parsedPass = editQaPreviewPayloadSchema.parse(qaArtPass!.payload);
  assert.equal(parsedPass.latestJob?.isVerifiedDraft, true);
  assert.equal(parsedPass.latestJob?.downloadUrl, '/api/storage/signed/ast_out_ok');
  assert.equal(parsedPass.sceneMarkers.length, 2);
  assert.equal(parsedPass.originalSources.length, 1);
  assert.equal(parsedPass.actions?.[0]?.actionId, 'accept_verified_draft');
  assert.equal(sanitizeServerGenerativeArtifacts([qaArtPass]).length, 1);
});

await runCase('dispatchGenerativeAction validates accept_verified_draft parameters', async () => {
  const bad = await dispatchGenerativeAction('accept_verified_draft', { projectId: '' }, { onAcceptVerifiedDraft: () => {} });
  assert.equal(bad.handled, false);

  let accepted = '';
  const ok = await dispatchGenerativeAction(
    'accept_verified_draft',
    { projectId: 'prj_1', jobId: 'emjob_ok', note: 'Looks sharp' },
    {
      onAcceptVerifiedDraft: (d) => {
        accepted = `${d.projectId}:${d.jobId}:${d.note}`;
      },
    },
  );
  assert.equal(ok.handled, true);
  assert.equal(accepted, 'prj_1:emjob_ok:Looks sharp');
});

console.log(`\nEdit Mode E7 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
