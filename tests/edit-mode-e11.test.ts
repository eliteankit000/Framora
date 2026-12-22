import assert from 'node:assert/strict';
import { PLATFORM_EXPORT_CONFIGS } from '../server/lib/create-mode/timeline-exports.ts';
import {
  buildPlatformExportFilterComplex,
  cancelActiveEditJobTx,
  getEditReadinessAndSecurityAuditTx,
  prepareJobRetryTx,
  recoverStaleEditJobsTx,
} from '../server/lib/edit-mode/worker-reliability.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS,
  buildServerEditGenerativeArtifacts,
  sanitizeServerGenerativeArtifacts,
} from '../server/lib/generative-ui.ts';
import {
  ALLOWED_ARTIFACT_ACTION_IDS as CLIENT_ALLOWED_ACTION_IDS,
  editExportsPayloadSchema,
} from '../src/claude-shell/generative-ui/schema.ts';
import { dispatchGenerativeAction } from '../src/claude-shell/generative-ui/actions.ts';
import { getRegisteredArtifactTypes } from '../src/claude-shell/generative-ui/registry.ts';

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

await runCase('server and client allowlists include all E11 export/reliability actions and registry includes edit_exports', () => {
  const e11Actions = [
    'create_platform_export',
    'recover_stale_edit_jobs',
    'retry_edit_job',
    'cancel_edit_job',
  ] as const;
  for (const act of e11Actions) {
    assert.ok(ALLOWED_ARTIFACT_ACTION_IDS.includes(act), `Server missing ${act}`);
    assert.ok(CLIENT_ALLOWED_ACTION_IDS.includes(act), `Client missing ${act}`);
  }
  assert.deepEqual([...ALLOWED_ARTIFACT_ACTION_IDS], [...CLIENT_ALLOWED_ACTION_IDS]);
  assert.ok(getRegisteredArtifactTypes().includes('edit_exports'));
});

await runCase('PLATFORM_EXPORT_CONFIGS covers all 9 targets and safe-zone watermark placement avoids distortion', () => {
  const expectedPlatforms = [
    'youtube',
    'youtube_shorts',
    'instagram_reels',
    'tiktok',
    'facebook',
    'linkedin',
    'pinterest',
    'snapchat',
    'x',
  ];
  for (const p of expectedPlatforms) {
    assert.ok((PLATFORM_EXPORT_CONFIGS as any)[p], `Missing platform config: ${p}`);
  }

  const tiktokWm = buildPlatformExportFilterComplex({
    cfg: PLATFORM_EXPORT_CONFIGS.tiktok,
    cropStrategy: 'smart_center',
    hasWatermark: true,
  });
  assert.equal(tiktokWm.outputLabel, '[vout]');
  assert.ok(tiktokWm.filterComplex.includes('force_original_aspect_ratio=increase,crop=1080:1920'));
  assert.ok(tiktokWm.filterComplex.includes('overlay=W-w-194:230')); // 18% right safe, 12% top safe on 1080x1920

  const padYt = buildPlatformExportFilterComplex({
    cfg: PLATFORM_EXPORT_CONFIGS.youtube,
    cropStrategy: 'scale_pad',
    hasWatermark: false,
  });
  assert.equal(padYt.outputLabel, '[vbase]');
  assert.ok(padYt.filterComplex.includes('force_original_aspect_ratio=decrease,pad=1920:1080'));
});

await runCase('recoverStaleEditJobsTx recovers only expired active worker leases and respects tenant ownership', async () => {
  const nowMs = Date.parse('2026-12-17T01:00:00.000Z');
  const jobs = [
    {
      id: 'job_stale_1',
      project_id: 'prj_1',
      user_id: 'usr_a',
      status: 'processing_nodes',
      started_at: '2026-12-17T00:30:00.000Z', // 30m old -> stale
    },
    {
      id: 'job_fresh_2',
      project_id: 'prj_1',
      user_id: 'usr_a',
      status: 'composing',
      started_at: '2026-12-17T00:55:00.000Z', // 5m old -> active
    },
    {
      id: 'job_other_tenant',
      project_id: 'prj_1',
      user_id: 'usr_b',
      status: 'processing_nodes',
      started_at: '2026-12-17T00:10:00.000Z',
    },
  ];
  const exportsTbl = [
    {
      id: 'exp_stale_1',
      project_id: 'prj_1',
      user_id: 'usr_a',
      status: 'processing',
      created_at: '2026-12-17T00:25:00.000Z',
    },
  ];

  const mockTx: any = {
    async all(sql: string, p: any[] = []) {
      if (sql.includes('FROM em_edit_jobs')) {
        return jobs.filter((j) => j.project_id === p[0] && j.user_id === p[1]);
      }
      if (sql.includes('FROM em_platform_exports')) {
        return exportsTbl.filter((e) => e.project_id === p[0] && e.user_id === p[1]);
      }
      return [];
    },
    async run(sql: string, p: any[] = []) {
      if (sql.startsWith('UPDATE em_edit_jobs')) {
        const target = jobs.find((j) => j.id === p[2] && j.user_id === p[3]);
        if (target) target.status = 'failed';
      } else if (sql.startsWith('UPDATE em_platform_exports')) {
        const target = exportsTbl.find((e) => e.id === p[2] && e.user_id === p[3]);
        if (target) target.status = 'failed';
      }
    },
  };

  const out = await recoverStaleEditJobsTx(mockTx, {
    userId: 'usr_a',
    projectId: 'prj_1',
    staleAfterMs: 15 * 60_000,
    nowMs,
  });
  assert.deepEqual(out.recoveredJobIds, ['job_stale_1']);
  assert.deepEqual(out.recoveredExportIds, ['exp_stale_1']);
  assert.equal(jobs[1].status, 'composing');
  assert.equal(jobs[2].status, 'processing_nodes'); // cross-tenant untouched
});

await runCase('cancelActiveEditJobTx & prepareJobRetryTx enforce terminal checks, approval validity, and tenant isolation', async () => {
  const jobs = [
    { id: 'j_active', project_id: 'p1', user_id: 'u1', status: 'mastering', manifest_id: 'm1', approval_id: 'a1', job_kind: 'full_edit' },
    { id: 'j_failed_ok', project_id: 'p1', user_id: 'u1', status: 'failed', manifest_id: 'm1', approval_id: 'a1', job_kind: 'selective_reedit' },
    { id: 'j_failed_stale', project_id: 'p1', user_id: 'u1', status: 'failed', manifest_id: 'm2', approval_id: 'a_old', job_kind: 'full_edit' },
  ];
  const approvals = [
    { id: 'a1', manifest_id: 'm1', user_id: 'u1', approval_status: 'approved' },
    { id: 'a_old', manifest_id: 'm2', user_id: 'u1', approval_status: 'superseded' },
  ];
  const mockTx: any = {
    async get(sql: string, p: any[] = []) {
      if (sql.includes('FROM em_edit_jobs WHERE id = ? AND project_id = ? AND user_id = ?')) {
        return jobs.find((j) => j.id === p[0] && j.project_id === p[1] && j.user_id === p[2]) ?? null;
      }
      if (sql.includes('FROM em_edit_jobs WHERE id = ?')) {
        return jobs.find((j) => j.id === p[0]) ?? null;
      }
      if (sql.includes('FROM em_manifest_approvals')) {
        return approvals.find((a) => a.id === p[0] && a.manifest_id === p[1] && a.user_id === p[2]) ?? null;
      }
      return null;
    },
    async run(sql: string, p: any[] = []) {
      if (sql.startsWith('UPDATE em_edit_jobs')) {
        const j = jobs.find((x) => x.id === p[2] && x.project_id === p[3] && x.user_id === p[4]);
        if (j) j.status = 'cancelled';
      }
    },
  };

  // Cross-tenant cancel denied cleanly with 404
  await assert.rejects(
    () => cancelActiveEditJobTx(mockTx, { userId: 'u_intruder', projectId: 'p1', jobId: 'j_active' }),
    (err: any) => err?.status === 404,
  );

  // Authorized cancel succeeds cleanly
  const cancelled = await cancelActiveEditJobTx(mockTx, { userId: 'u1', projectId: 'p1', jobId: 'j_active' });
  assert.equal(cancelled.status, 'cancelled');

  // Superseded approval retry blocked cleanly with 409 APPROVAL_SUPERSEDED
  await assert.rejects(
    () => prepareJobRetryTx(mockTx, { userId: 'u1', projectId: 'p1', jobId: 'j_failed_stale' }),
    (err: any) => err?.status === 409 && err?.code === 'APPROVAL_SUPERSEDED',
  );

  // Valid retry prepares exact manifest/approval/jobKind
  const retryPrep = await prepareJobRetryTx(mockTx, { userId: 'u1', projectId: 'p1', jobId: 'j_failed_ok' });
  assert.equal(retryPrep.manifestId, 'm1');
  assert.equal(retryPrep.jobKind, 'selective_reedit');
});

await runCase('getEditReadinessAndSecurityAuditTx computes factual blockers when preconditions are incomplete vs ready', async () => {
  const buildTx = (opts: { verified: boolean; rights: boolean; worker: boolean }) => ({
    async get(sql: string, p: any[] = []) {
      if (sql.includes('FROM projects')) return { id: p[0], user_id: p[1] };
      if (sql.includes('FROM em_edit_storyboards')) return { current_revision_id: 'r1', approved_revision_id: 'r1', status: 'approved' };
      if (sql.includes('FROM em_manifest_approvals')) return { approval_status: 'approved' };
      return null;
    },
    async all(sql: string) {
      if (sql.includes('FROM em_project_media')) return [{ id: 'm1', asset_id: 'a1', rights_confirmed: opts.rights }];
      if (sql.includes('FROM em_edit_jobs')) {
        return opts.verified
          ? [{ id: 'j1', status: 'verified_draft', qa_passed: true, output_checksum: 'sha_ok', started_at: new Date().toISOString() }]
          : [];
      }
      if (sql.includes('FROM em_platform_exports')) return [{ status: 'completed' }];
      return [];
    },
  });

  const blocked = await getEditReadinessAndSecurityAuditTx(
    buildTx({ verified: false, rights: false, worker: false }) as any,
    {
      userId: 'u1',
      projectId: 'p1',
      workerStatus: { workerEnabled: false, cloudConfigured: false, ffmpegAvailable: false, message: 'Cloud disabled' },
    },
  );
  assert.equal(blocked.readyForProductionExport, false);
  assert.equal(blocked.tenantIsolationVerified, true);
  assert.equal(blocked.rightsConfirmedAll, false);
  assert.ok(blocked.blockers.length >= 3);

  const ready = await getEditReadinessAndSecurityAuditTx(
    buildTx({ verified: true, rights: true, worker: true }) as any,
    {
      userId: 'u1',
      projectId: 'p1',
      workerStatus: { workerEnabled: true, cloudConfigured: true, ffmpegAvailable: true, message: 'OK' },
    },
  );
  assert.equal(ready.readyForProductionExport, true);
  assert.equal(ready.blockers.length, 0);
  assert.equal(ready.completedExportsCount, 1);
});

await runCase('buildServerEditGenerativeArtifacts emits schema-valid edit_exports and dispatchGenerativeAction routes E11 handlers', async () => {
  const artifacts = buildServerEditGenerativeArtifacts({
    conversationId: 'conv_e11',
    userPrompt: 'Export to TikTok and YouTube Shorts and verify production readiness',
    activeProject: { id: 'p1', name: 'Launch Film', aspect_ratio: '9:16', target_duration_sec: 30 },
    projectsList: [{ id: 'p1', title: 'Launch Film', aspectRatio: '9:16', targetDurationSec: 30, mediaCount: 2, analyzedMediaCount: 2, currentStage: 'verified_draft' }],
    mediaRows: [{ id: 'm1', asset_id: 'a1', media_role: 'raw_footage', rights_confirmed: true }],
    editJobs: [{ id: 'j1', status: 'verified_draft', qa_passed: true, output_checksum: 'sha_out' }],
    workerStatus: { workerEnabled: true, cloudConfigured: true, ffmpegAvailable: true, message: 'OK' },
    platformExports: [
      {
        id: 'emexp_1',
        platform: 'tiktok',
        config_version: '2026.1',
        aspect_ratio: '9:16',
        resolution: '1080x1920',
        crop_strategy: 'smart_center',
        status: 'completed',
        output_checksum: 'sha256_tk_1',
        downloadUrl: '/api/storage/signed/ast_tk_1',
        qa_report_json: JSON.stringify({ pass: true }),
      },
    ],
    intents: ['export_social_versions'],
    hasAttachments: false,
  });

  const expArt = artifacts.find((a) => a.type === 'edit_exports');
  assert.ok(expArt);
  const parsed = editExportsPayloadSchema.parse(expArt!.payload);
  assert.equal(parsed.platforms.length, 9);
  assert.equal(parsed.exports[0]?.platform, 'tiktok');
  assert.equal(parsed.exports[0]?.qaPassed, true);
  assert.equal(parsed.readiness.readyForProductionExport, true);
  assert.equal(sanitizeServerGenerativeArtifacts([expArt]).length, 1);

  const calls: string[] = [];
  await dispatchGenerativeAction(
    'create_platform_export',
    { projectId: 'p1', platforms: ['youtube_shorts', 'tiktok'], cropStrategy: 'smart_center' },
    { onCreatePlatformExport: (d) => { calls.push(`exp:${d.platforms.join('+')}:${d.cropStrategy}`); } },
  );
  await dispatchGenerativeAction(
    'recover_stale_edit_jobs',
    { projectId: 'p1' },
    { onRecoverStaleEditJobs: (d) => { calls.push(`rec:${d.projectId}`); } },
  );
  await dispatchGenerativeAction(
    'retry_edit_job',
    { projectId: 'p1', jobId: 'j_fail' },
    { onRetryEditJob: (d) => { calls.push(`retry:${d.jobId}`); } },
  );
  await dispatchGenerativeAction(
    'cancel_edit_job',
    { projectId: 'p1', jobId: 'j_run' },
    { onCancelEditJob: (d) => { calls.push(`cancel:${d.jobId}`); } },
  );
  assert.deepEqual(calls, [
    'exp:youtube_shorts+tiktok:smart_center',
    'rec:p1',
    'retry:j_fail',
    'cancel:j_run',
  ]);
});

console.log(`\nEdit Mode E11 suite: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
