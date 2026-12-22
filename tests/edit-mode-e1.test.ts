import assert from 'node:assert/strict';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  classifyEditPrompt,
  EditOrchestratorSchemas,
} from '../server/lib/edit-mode/orchestrator.ts';
import { parseCaptionFileText } from '../server/lib/edit-mode/footage-intelligence.ts';
import { mapUploadKindToAssetKind } from '../server/lib/upload-reservations.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  mediaIntakePayloadSchema,
  projectPickerPayloadSchema,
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

await runCase('server and client Generative UI action allowlists match exactly for E1 actions', () => {
  const e1Actions = [
    'select_edit_project',
    'create_edit_project',
    'open_edit_media_picker',
    'assign_edit_media_role',
    'confirm_edit_media_rights',
    'remove_edit_media',
    'start_footage_analysis',
    'apply_edit_prompt_suggestion',
  ] as const;

  for (const act of e1Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
});

await runCase('projectless Edit Mode emits interactive project_picker + action_required notice', () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_test_1',
    userPrompt: 'Help me edit my vlog footage',
    activeProject: null,
    projectsList: [
      {
        id: 'prj_existing_1',
        title: 'Tech Launch Cut',
        aspectRatio: '9:16',
        targetDurationSec: 30,
        mediaCount: 3,
        analyzedMediaCount: 2,
        currentStage: 'footage_ready',
      },
    ],
    mediaRows: [],
    intents: ['create_edit_brief'],
    hasAttachments: false,
  });

  const picker = artifacts.find((a) => a.type === 'project_picker');
  const notice = artifacts.find((a) => a.type === 'notice');
  assert.ok(picker, 'expected project_picker artifact when activeProject is null');
  assert.ok(notice, 'expected project-required notice when activeProject is null');
  const parsedPicker = projectPickerPayloadSchema.parse(picker!.payload);
  assert.equal(parsedPicker.activeProjectId, null);
  assert.equal(parsedPicker.projects.length, 1);
  assert.equal(parsedPicker.projects[0].aspectRatio, '9:16');
  assert.equal((notice!.payload as any).severity, 'action_required');
});

await runCase('media_intake validates all E1 asset roles and flags flattened imports + unconfirmed rights', () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'cnv_test_2',
    userPrompt: 'Upload raw footage, SFX, captions, logo and flattened clip',
    activeProject: {
      id: 'prj_edit_1',
      name: 'Client Reel',
      aspect_ratio: '4:5',
      target_duration_sec: 45,
    },
    projectsList: [],
    mediaRows: [
      {
        id: 'emmd_raw',
        asset_id: 'ast_raw',
        original_name: 'a_cam_talking_head.mp4',
        media_role: 'raw_footage',
        source_origin: 'uploaded',
        is_flattened_warning: false,
        rights_confirmed: true,
        inspection_status: 'ready',
        size: 12_000_000,
        duration: 18.4,
        width: 1080,
        height: 1350,
      },
      {
        id: 'emmd_flat',
        asset_id: 'ast_flat',
        original_name: 'exported_capcut_final.mp4',
        media_role: 'flattened_video',
        source_origin: 'flattened_import',
        is_flattened_warning: true,
        rights_confirmed: false,
        inspection_status: 'pending',
        size: 8_500_000,
      },
      {
        id: 'emmd_sfx',
        asset_id: 'ast_sfx',
        original_name: 'whoosh.wav',
        media_role: 'sound_effect',
        source_origin: 'uploaded',
        is_flattened_warning: false,
        rights_confirmed: true,
        inspection_status: 'pending',
      },
      {
        id: 'emmd_font',
        asset_id: 'ast_font',
        original_name: 'Inter-Bold.ttf',
        media_role: 'font_file',
        source_origin: 'uploaded',
        is_flattened_warning: false,
        rights_confirmed: true,
        inspection_status: 'ready',
      },
    ],
    intents: ['manage_media_intake'],
    hasAttachments: true,
  });

  const intake = artifacts.find((a) => a.type === 'media_intake');
  const flatNotice = artifacts.find((a) => a.type === 'notice');
  assert.ok(intake, 'expected media_intake artifact');
  assert.ok(flatNotice, 'expected flattened video boundary notice');
  const parsed = mediaIntakePayloadSchema.parse(intake!.payload);
  assert.equal(parsed.aspectRatio, '4:5');
  assert.equal(parsed.totalAssetsCount, 4);
  assert.equal(parsed.hasPrimaryFootage, true);
  assert.equal(parsed.hasAudio, true);
  assert.equal(parsed.hasGraphicsOrCaptions, true);
  assert.equal(parsed.hasFlattenedVideo, true);
  assert.equal(parsed.allRightsConfirmed, false);
  const analyzeAction = parsed.actions?.find((a) => a.actionId === 'start_footage_analysis');
  assert.equal(analyzeAction?.disabled, true, 'analysis CTA should disable while unconfirmed rights remain');
});

await runCase('sanitizeServerGenerativeArtifacts rejects unallowlisted actions and unsafe payloads cleanly', () => {
  const sanitized = sanitizeServerGenerativeArtifacts([
    {
      schemaVersion: 1,
      id: 'gen-edit-malicious',
      type: 'media_intake',
      revision: 1,
      status: 'ready',
      title: 'Test Intake',
      payload: {
        projectId: 'prj_1',
        projectTitle: 'Proj',
        aspectRatio: '9:16',
        totalAssetsCount: 0,
        readyToAnalyzeCount: 0,
        analyzedCount: 0,
        hasPrimaryFootage: false,
        hasBroll: false,
        hasAudio: false,
        hasReference: false,
        hasGraphicsOrCaptions: false,
        hasFlattenedVideo: false,
        allRightsConfirmed: true,
        items: [],
        warnings: [],
        actions: [{ actionId: 'eval_arbitrary_code', label: 'Run Shell' }],
      },
    },
  ]);

  assert.equal(sanitized.length, 0, 'unallowlisted action payload must be dropped by server sanitizer');
});

await runCase('dispatchGenerativeAction rejects unallowlisted action IDs and validates required E1 params', async () => {
  let called = false;
  const badRes = await dispatchGenerativeAction(
    'unregistered_shell_exec',
    { cmd: 'rm -rf' },
    {
      onSelectEditProject: () => {
        called = true;
      },
    },
  );
  assert.equal(badRes.handled, false);
  assert.equal(badRes.reason, 'unallowlisted_action');
  assert.equal(called, false);

  const missingParam = await dispatchGenerativeAction(
    'assign_edit_media_role',
    { projectId: 'prj_1', mediaId: '' },
    {
      onAssignEditMediaRole: () => {
        called = true;
      },
    },
  );
  assert.equal(missingParam.handled, false);
  assert.equal(missingParam.reason, 'invalid_params');

  let assigned: any = null;
  const goodRes = await dispatchGenerativeAction(
    'assign_edit_media_role',
    { projectId: 'prj_1', mediaId: 'emmd_1', mediaRole: 'b_roll' },
    {
      onAssignEditMediaRole: (d) => {
        assigned = d;
      },
    },
  );
  assert.equal(goodRes.handled, true);
  assert.deepEqual(assigned, {
    projectId: 'prj_1',
    mediaId: 'emmd_1',
    mediaRole: 'b_roll',
    sourceOrigin: undefined,
  });
});

await runCase('parseCaptionFileText deterministically parses both SRT and WEBVTT cues', () => {
  const srt = `\uFEFF1\n00:00:01,000 --> 00:00:03,250\n<b>First</b> line\nsecond line\n\n2\n00:00:04,500 --> 00:00:06,000\nDone.`;
  const parsedSrt = parseCaptionFileText(srt);
  assert.equal(parsedSrt.segments.length, 2);
  assert.equal(parsedSrt.segments[0].startSec, 1);
  assert.equal(parsedSrt.segments[0].endSec, 3.25);
  assert.equal(parsedSrt.segments[0].text, 'First line second line');
  assert.equal(parsedSrt.fullText, 'First line second line Done.');

  const vtt = `WEBVTT\n\n00:02.500 --> 00:05.000 align:start\nKinetic hook\n`;
  const parsedVtt = parseCaptionFileText(vtt);
  assert.equal(parsedVtt.segments.length, 1);
  assert.equal(parsedVtt.segments[0].startSec, 2.5);
  assert.equal(parsedVtt.segments[0].endSec, 5);
  assert.equal(parsedVtt.segments[0].text, 'Kinetic hook');
});

await runCase('classifyEditPrompt detects E1 intake/project switcher intents and 4:5 ratio', () => {
  const c1 = classifyEditPrompt('Switch project to my 4:5 campaign reel');
  assert.ok(c1.intents.includes('select_project'));
  assert.equal(c1.aspectRatio, '4:5');

  const c2 = classifyEditPrompt('Upload my raw footage and check caption .srt roles');
  assert.ok(c2.intents.includes('manage_media_intake'));

  const bodyParsed = EditOrchestratorSchemas.orchestrateBody.parse({
    prompt: 'Make it fit Instagram feed',
    aspectRatio: '4:5',
  });
  assert.equal(bodyParsed.aspectRatio, '4:5');
});

await runCase('mapUploadKindToAssetKind keeps all E1 upload kinds within PG CHECK constraint values', () => {
  const allowed = new Set(['voiceover', 'reference_video', 'reference_image', 'skill_package', 'other']);
  for (const k of [
    'raw_footage',
    'broll',
    'reference_video',
    'voiceover',
    'music',
    'sound_effect',
    'reference_image',
    'image_graphic',
    'logo_watermark',
    'captions',
    'font_file',
    'script',
    'other',
  ]) {
    const mapped = mapUploadKindToAssetKind(k);
    assert.ok(allowed.has(mapped), `unexpected DB asset kind ${mapped} for upload kind ${k}`);
  }
});

console.log(`\nEdit Mode E1 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
