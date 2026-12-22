import React, { useMemo, useState } from 'react';
import { AlertTriangle, Cpu, RefreshCw, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { editStudioApi, parseJsonSafe } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface ProcessingDockProps {
  projectId: string;
  editController: EditWorkspaceController;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

const ACTIVE_JOB_STATES = new Set([
  'queued',
  'validating',
  'preparing',
  'processing_nodes',
  'composing',
  'mixing',
  'mastering',
  'qa_checking',
  'uploading',
]);

function nodeBadgeClass(state: string): string {
  switch (state) {
    case 'completed':
    case 'cached':
      return 'bg-[var(--cc-success-bg)] text-[var(--cc-success)] border-[var(--cc-success)]/35';
    case 'failed':
      return 'bg-[var(--cc-danger-bg)] text-[var(--cc-danger)] border-[var(--cc-danger)]/35';
    case 'invalidated':
      return 'bg-[var(--cc-warn-bg)] text-[var(--cc-warn)] border-[var(--cc-warn)]/35';
    default:
      return 'bg-[var(--cc-card)] text-[var(--cc-muted)] border-[var(--cc-border)]';
  }
}

export const ProcessingDock: React.FC<ProcessingDockProps> = ({
  projectId,
  editController,
  onRecordEvent,
  onToast,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmClearCache, setConfirmClearCache] = useState(false);

  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const readyCount = mediaRows.filter((m: any) => m.inspection_status === 'ready').length;
  const pendingCount = mediaRows.filter((m: any) => !m.inspection_status || m.inspection_status === 'pending').length;
  const failedCount = mediaRows.filter((m: any) => m.inspection_status === 'failed').length;
  const jobs = Array.isArray(editController.jobs) ? editController.jobs : [];
  const workerStatus = editController.workerStatus;
  const cacheStatus = editController.cacheStatus;
  const latestGraph = editController.sbData?.latestGraph || null;

  const dagNodes = useMemo(() => {
    if (!latestGraph) return [];
    const rawNodes = parseJsonSafe<any[]>(latestGraph.nodes_json, []);
    const order = parseJsonSafe<string[]>(latestGraph.execution_order_json, []);
    if (!order.length) return rawNodes;
    const byId = new Map(rawNodes.map((n) => [String(n.id), n]));
    const ordered = order.map((id) => byId.get(String(id))).filter(Boolean);
    const extras = rawNodes.filter((n) => !order.includes(String(n.id)));
    return [...ordered, ...extras];
  }, [latestGraph]);

  const handleInvalidateCache = async () => {
    setBusyKey('cache');
    try {
      const res = await editStudioApi.invalidateCache(projectId, { all: true });
      setConfirmClearCache(false);
      await editController.refresh();
      onRecordEvent?.({
        kind: 'info',
        source: 'Processing',
        title: `Invalidated ${res.invalidatedCount} DAG cache node(s)`,
      });
      onToast?.('Cache invalidated', `${res.invalidatedCount} node(s) marked dirty.`, 'info');
    } catch (err: any) {
      onToast?.('Cache invalidation failed', err?.message || 'Unable to invalidate cache', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setBusyKey(`cancel-${jobId}`);
    try {
      await editStudioApi.cancelJob(projectId, jobId);
      await editController.refresh();
      onRecordEvent?.({ kind: 'warning', source: 'Processing', title: `Cancelled job ${jobId.slice(0, 12)}` });
      onToast?.('Job cancelled', undefined, 'info');
    } catch (err: any) {
      onToast?.('Cancel failed', err?.message || 'Unable to cancel job', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    setBusyKey(`retry-${jobId}`);
    try {
      await editStudioApi.retryJob(projectId, jobId);
      await editController.refresh();
      onRecordEvent?.({ kind: 'info', source: 'Processing', title: `Prepared retry for job ${jobId.slice(0, 12)}` });
      onToast?.('Retry prepared', 'Job queued when worker is available.', 'info');
    } catch (err: any) {
      onToast?.('Retry failed', err?.message || 'Unable to retry job', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div
      data-testid="ew-processing-dock"
      className="h-full overflow-y-auto claude-scroll p-3 space-y-2.5 text-[11.5px]"
    >
      {/* Top status bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[var(--cc-muted)]">
        <span data-testid="ew-proc-media-summary">
          Media Analysis: {readyCount} ready · {pendingCount} pending{failedCount > 0 ? ` · ${failedCount} failed` : ''}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <span data-testid="ew-proc-cache-summary">
            Cache: {cacheStatus?.totalCachedEntries ?? cacheStatus?.entries?.length ?? 0} entries · Warm DAG: {cacheStatus?.warmDagNodesCount ?? 0}
          </span>
          <button
            type="button"
            disabled={mediaRows.length === 0 || editController.busyAction !== null}
            onClick={() => void editController.analyzeProjectMedia()}
            className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-[10.5px] text-[var(--cc-text)] cursor-pointer disabled:opacity-45"
          >
            <RefreshCw size={10} aria-hidden="true" />
            {editController.busyAction === 'analyze-media' ? 'Analyzing…' : 'Analyze Footage'}
          </button>
          {(cacheStatus?.totalCachedEntries ?? 0) > 0 && (
            confirmClearCache ? (
              <div className="inline-flex items-center gap-1">
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleInvalidateCache()}
                  className="h-6 px-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-danger)] text-white text-[10px] cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearCache(false)}
                  className="h-6 px-1.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10px] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearCache(true)}
                className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
              >
                <Trash2 size={10} aria-hidden="true" />
                Invalidate Cache
              </button>
            )
          )}
        </div>
      </div>

      {/* Fail-closed Cloud Render Worker status */}
      <div
        data-testid="ew-proc-worker-banner"
        className={`p-2 rounded-[var(--radius-xs,6px)] border flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono ${
          workerStatus?.workerEnabled
            ? 'border-[var(--cc-success)]/40 bg-[var(--cc-success-bg)] text-[var(--cc-success)]'
            : 'border-[var(--cc-warn)]/40 bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]'
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          {workerStatus?.workerEnabled ? <Cpu size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}
          <span>
            Render Worker: {workerStatus?.workerEnabled ? 'Active (isolated cloud worker)' : 'Disabled (CLOUD_RENDER_WORKER_CONFIGURED=false — fail-closed, no local fallback)'}
          </span>
        </span>
        {latestGraph && (
          <span>
            Graph {String(latestGraph.graph_hash || '').slice(0, 10)} · {latestGraph.status}
          </span>
        )}
      </div>

      {/* Compiled DAG Nodes */}
      <div className="space-y-1">
        <div className="text-[10px] font-mono uppercase text-[var(--cc-subtle)]">
          Edit Dependency DAG ({dagNodes.length} node{dagNodes.length === 1 ? '' : 's'})
        </div>
        {dagNodes.length === 0 ? (
          <p className="text-[11px] text-[var(--cc-muted)] py-1">
            Approve a storyboard manifest hash to compile the deterministic FFmpeg dependency DAG.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5" data-testid="ew-proc-dag-nodes">
            {dagNodes.map((n: any, idx: number) => (
              <div
                key={n.id || idx}
                data-testid={`ew-dag-node-${n.id || idx}`}
                title={`Fingerprint: ${String(n.inputFingerprint || '')}\nDependencies: ${(n.dependencyIds || []).join(', ') || 'none'}${n.invalidationReason ? `\nInvalidation: ${n.invalidationReason}` : ''}`}
                className="px-2 py-1 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-0.5 min-w-[140px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] text-[var(--cc-text)] truncate max-w-[100px]">
                    {n.type}
                  </span>
                  <span className={`px-1 rounded-full border text-[9px] font-mono ${nodeBadgeClass(String(n.state || 'pending'))}`}>
                    {n.cacheHit ? 'cached' : n.state || 'pending'}
                  </span>
                </div>
                <div className="font-mono text-[9px] text-[var(--cc-subtle)]">
                  fp {String(n.inputFingerprint || '').slice(0, 8)} · deps {(n.dependencyIds || []).length}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Render Jobs History */}
      <div className="space-y-1">
        <div className="text-[10px] font-mono uppercase text-[var(--cc-subtle)]">
          Execution Jobs ({jobs.length})
        </div>
        {jobs.length === 0 ? (
          <p className="text-[11px] text-[var(--cc-muted)]">
            No edit render jobs recorded yet.
          </p>
        ) : (
          <div className="space-y-1">
            {jobs.slice(0, 6).map((job: any) => {
              const active = ACTIVE_JOB_STATES.has(String(job.status || ''));
              const failed = job.status === 'failed' || job.status === 'cancelled';
              return (
                <div
                  key={job.id}
                  data-testid={`ew-proc-job-${job.id}`}
                  className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] text-[var(--cc-text)] truncate">
                      {job.job_kind || 'full_edit'} · {String(job.id).slice(0, 14)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                        {job.current_stage || job.status} ({Number(job.progress_pct || 0)}%)
                        {Number(job.repair_attempts || 0) > 0 ? ` · repairs: ${job.repair_attempts}` : ''}
                      </span>
                      {active && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleCancelJob(job.id)}
                          className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[9.5px] text-[var(--cc-danger)] cursor-pointer"
                        >
                          <XCircle size={9.5} aria-hidden="true" />
                          Cancel
                        </button>
                      )}
                      {failed && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => void handleRetryJob(job.id)}
                          className="inline-flex items-center gap-0.5 h-5 px-1.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[9.5px] cursor-pointer"
                        >
                          <RotateCcw size={9.5} aria-hidden="true" />
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-1 w-full rounded-full bg-[var(--cc-sidebar)] overflow-hidden">
                    <div
                      className={`h-full transition-all motion-reduce:transition-none ${
                        failed ? 'bg-[var(--cc-danger)]' : job.status === 'verified_draft' ? 'bg-[var(--cc-success)]' : 'bg-[var(--cc-accent)]'
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, Number(job.progress_pct || 0)))}%` }}
                    />
                  </div>
                  {job.error_message && (
                    <div className="text-[10px] text-[var(--cc-danger)] truncate">{job.error_message}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
