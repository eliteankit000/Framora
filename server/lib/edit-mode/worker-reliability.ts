import { now, type TxClient } from '../../db.ts';
import type { PlatformExportConfig } from '../create-mode/timeline-exports.ts';

export const DEFAULT_JOB_LEASE_STALE_MS = 15 * 60 * 1000;

const ACTIVE_JOB_STATUSES = [
  'validating',
  'preparing',
  'processing_nodes',
  'composing',
  'mastering',
  'qa_checking',
  'uploading',
] as const;

export function buildPlatformExportFilterComplex(params: {
  cfg: PlatformExportConfig;
  cropStrategy: 'smart_center' | 'scale_pad';
  hasWatermark: boolean;
}): { filterComplex: string; outputLabel: string } {
  const { width, height, titleSafeZone } = params.cfg;
  const baseScale =
    params.cropStrategy === 'scale_pad'
      ? `[0:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30[vbase]`
      : `[0:v]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=30[vbase]`;

  if (!params.hasWatermark) {
    return { filterComplex: baseScale, outputLabel: '[vbase]' };
  }

  // Place brand watermark safely inside platform top/right title-safe zone (EDITMODE §25.3)
  const wmMaxW = Math.max(64, Math.round(width * 0.14));
  const safeTopPx = Math.round((height * Math.max(3, titleSafeZone.topPct)) / 100);
  const safeRightPx = Math.round((width * Math.max(4, titleSafeZone.rightPct)) / 100);
  const fc = `${baseScale};[1:v]scale=${wmMaxW}:-1,format=rgba,colorchannelmixer=aa=0.82[wm];[vbase][wm]overlay=W-w-${safeRightPx}:${safeTopPx}[vout]`;
  return { filterComplex: fc, outputLabel: '[vout]' };
}

/**
 * Recovers expired worker leases on stuck edit jobs & platform exports without touching
 * preserved cached DAG outputs or source files (EDITMODE §21.5, §30.5).
 */
export async function recoverStaleEditJobsTx(
  tx: TxClient,
  params: { userId: string; projectId?: string | null; staleAfterMs?: number; nowMs?: number },
): Promise<{ recoveredJobIds: string[]; recoveredExportIds: string[] }> {
  const thresholdMs = Math.max(30_000, Number(params.staleAfterMs ?? DEFAULT_JOB_LEASE_STALE_MS));
  const refNowMs = params.nowMs ?? Date.now();
  const ts = now();

  const jobs = params.projectId
    ? await tx.all<any>(
        `SELECT id, status, started_at, created_at FROM em_edit_jobs WHERE project_id = ? AND user_id = ?`,
        [params.projectId, params.userId],
      )
    : await tx.all<any>(
        `SELECT id, status, started_at, created_at FROM em_edit_jobs WHERE user_id = ?`,
        [params.userId],
      );

  const recoveredJobIds: string[] = [];
  for (const j of jobs) {
    if (!ACTIVE_JOB_STATUSES.includes(String(j.status) as any)) continue;
    const refTime = Date.parse(String(j.started_at || j.created_at || ''));
    if (Number.isFinite(refTime) && refNowMs - refTime >= thresholdMs) {
      await tx.run(
        `UPDATE em_edit_jobs
         SET status = 'failed',
             current_stage = 'lease_expired_recovered',
             error_message = ?,
             completed_at = ?
         WHERE id = ? AND user_id = ?`,
        ['Worker lease expired without heartbeat; cached DAG nodes preserved for safe retry.', ts, j.id, params.userId],
      );
      recoveredJobIds.push(String(j.id));
    }
  }

  const exps = params.projectId
    ? await tx.all<any>(
        `SELECT id, status, created_at FROM em_platform_exports WHERE project_id = ? AND user_id = ?`,
        [params.projectId, params.userId],
      )
    : await tx.all<any>(
        `SELECT id, status, created_at FROM em_platform_exports WHERE user_id = ?`,
        [params.userId],
      );
  const recoveredExportIds: string[] = [];
  for (const ex of exps) {
    if (String(ex.status) !== 'processing') continue;
    const refTime = Date.parse(String(ex.created_at || ''));
    if (Number.isFinite(refTime) && refNowMs - refTime >= thresholdMs) {
      await tx.run(
        `UPDATE em_platform_exports
         SET status = 'failed',
             error_message = ?,
             completed_at = ?
         WHERE id = ? AND user_id = ?`,
        ['Export worker lease expired; safe to re-run platform export.', ts, ex.id, params.userId],
      );
      recoveredExportIds.push(String(ex.id));
    }
  }

  return { recoveredJobIds, recoveredExportIds };
}

export async function cancelActiveEditJobTx(
  tx: TxClient,
  params: { userId: string; projectId: string; jobId: string },
) {
  const job = await tx.get<any>(
    `SELECT * FROM em_edit_jobs WHERE id = ? AND project_id = ? AND user_id = ?`,
    [params.jobId, params.projectId, params.userId],
  );
  if (!job) throw Object.assign(new Error('Edit job not found'), { status: 404 });
  if (['verified_draft', 'failed', 'cancelled'].includes(String(job.status))) {
    throw Object.assign(new Error(`Cannot cancel job in terminal state "${job.status}".`), { status: 409 });
  }
  const ts = now();
  await tx.run(
    `UPDATE em_edit_jobs
     SET status = 'cancelled',
         current_stage = 'cancelled',
         error_message = ?,
         completed_at = ?
     WHERE id = ? AND project_id = ? AND user_id = ?`,
    ['Cancelled by creator request; stale worker writes blocked.', ts, params.jobId, params.projectId, params.userId],
  );
  return tx.get<any>(`SELECT * FROM em_edit_jobs WHERE id = ?`, [params.jobId]);
}

export async function prepareJobRetryTx(
  tx: TxClient,
  params: { userId: string; projectId: string; jobId: string },
): Promise<{
  manifestId: string;
  approvalId: string;
  jobKind: 'full_edit' | 'selective_reedit' | 'repurpose_shorts' | 'qa_repair';
}> {
  const job = await tx.get<any>(
    `SELECT * FROM em_edit_jobs WHERE id = ? AND project_id = ? AND user_id = ?`,
    [params.jobId, params.projectId, params.userId],
  );
  if (!job) throw Object.assign(new Error('Edit job not found'), { status: 404 });
  if (!['failed', 'cancelled'].includes(String(job.status))) {
    throw Object.assign(new Error(`Only failed or cancelled jobs can be retried cleanly (current: "${job.status}").`), { status: 409 });
  }

  const apr = await tx.get<any>(
    `SELECT * FROM em_manifest_approvals WHERE id = ? AND manifest_id = ? AND user_id = ?`,
    [job.approval_id, job.manifest_id, params.userId],
  );
  if (!apr || apr.approval_status !== 'approved') {
    throw Object.assign(
      new Error('Original manifest approval is superseded or missing; approve the active storyboard revision before retrying.'),
      { status: 409, code: 'APPROVAL_SUPERSEDED' },
    );
  }

  const jkRaw = String(job.job_kind || 'full_edit');
  const jobKind: 'full_edit' | 'selective_reedit' | 'repurpose_shorts' | 'qa_repair' =
    jkRaw === 'selective_reedit' || jkRaw === 'repurpose_shorts' || jkRaw === 'qa_repair' ? jkRaw : 'full_edit';

  return {
    manifestId: String(job.manifest_id),
    approvalId: String(job.approval_id),
    jobKind,
  };
}

export interface EditReadinessReport {
  readyForProductionExport: boolean;
  tenantIsolationVerified: boolean;
  rightsConfirmedAll: boolean;
  approvedManifestActive: boolean;
  verifiedDraftReady: boolean;
  workerConfigured: boolean;
  ffmpegAvailable: boolean;
  staleJobsCount: number;
  failedJobsCount: number;
  completedExportsCount: number;
  blockers: string[];
  warnings: string[];
}

export async function getEditReadinessAndSecurityAuditTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    workerStatus: { workerEnabled: boolean; cloudConfigured: boolean; ffmpegAvailable: boolean; message: string };
    staleAfterMs?: number;
  },
): Promise<EditReadinessReport> {
  const proj = await tx.get<any>(
    `SELECT id, user_id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [params.projectId, params.userId],
  );
  const tenantIsolationVerified = Boolean(proj && proj.user_id === params.userId);

  const mediaRows = await tx.all<any>(
    `SELECT id, asset_id, rights_confirmed FROM em_project_media WHERE project_id = ? AND user_id = ?`,
    [params.projectId, params.userId],
  );
  const unconfirmedRights = mediaRows.filter((m) => !m.rights_confirmed);
  const rightsConfirmedAll = mediaRows.length > 0 && unconfirmedRights.length === 0;

  const sb = await tx.get<any>(
    `SELECT current_revision_id, approved_revision_id, status FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  const latestApr = await tx.get<any>(
    `SELECT approval_status FROM em_manifest_approvals WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
    [params.projectId, params.userId],
  );
  const approvedManifestActive = Boolean(
    sb &&
      sb.current_revision_id &&
      sb.approved_revision_id === sb.current_revision_id &&
      latestApr?.approval_status === 'approved',
  );

  const jobs = await tx.all<any>(
    `SELECT id, status, qa_passed, output_checksum, started_at, created_at FROM em_edit_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 20`,
    [params.projectId, params.userId],
  );
  const verifiedDraftReady = jobs.some(
    (j) => String(j.status) === 'verified_draft' && Boolean(j.qa_passed) && Boolean(j.output_checksum),
  );

  const thresholdMs = Math.max(30_000, Number(params.staleAfterMs ?? DEFAULT_JOB_LEASE_STALE_MS));
  const nowMs = Date.now();
  const staleJobsCount = jobs.filter((j) => {
    if (!ACTIVE_JOB_STATUSES.includes(String(j.status) as any)) return false;
    const refTime = Date.parse(String(j.started_at || j.created_at || ''));
    return Number.isFinite(refTime) && nowMs - refTime >= thresholdMs;
  }).length;
  const failedJobsCount = jobs.filter((j) => String(j.status) === 'failed').length;

  const exports = await tx.all<any>(
    `SELECT status FROM em_platform_exports WHERE project_id = ? AND user_id = ?`,
    [params.projectId, params.userId],
  );
  const completedExportsCount = exports.filter((e) => String(e.status) === 'completed').length;

  const blockers: string[] = [];
  const warnings: string[] = [];

  if (!tenantIsolationVerified) blockers.push('Project ownership could not be verified for active tenant.');
  if (!params.workerStatus.workerEnabled) blockers.push(params.workerStatus.message);
  if (!params.workerStatus.ffmpegAvailable) blockers.push('FFmpeg media worker binary unavailable on host.');
  if (unconfirmedRights.length > 0) blockers.push(`${unconfirmedRights.length} media asset(s) missing explicit usage-rights confirmation.`);
  if (!verifiedDraftReady) blockers.push('No QA-verified draft render with validated SHA-256 checksum exists yet.');
  if (staleJobsCount > 0) warnings.push(`${staleJobsCount} active worker job(s) exceeded lease window and can be recovered.`);
  if (!approvedManifestActive && sb) warnings.push('Storyboard has newer unapproved edits since last approved manifest.');

  return {
    readyForProductionExport: blockers.length === 0,
    tenantIsolationVerified,
    rightsConfirmedAll,
    approvedManifestActive,
    verifiedDraftReady,
    workerConfigured: params.workerStatus.workerEnabled,
    ffmpegAvailable: params.workerStatus.ffmpegAvailable,
    staleJobsCount,
    failedJobsCount,
    completedExportsCount,
    blockers,
    warnings,
  };
}
