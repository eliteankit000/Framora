import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  GitBranch,
  Loader2,
  Play,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { EditExecutionPayload } from '../schema';
import type { ArtifactViewProps } from '../types';

const STAGE_STEPS = [
  'validating',
  'preparing',
  'processing_nodes',
  'composing',
  'mastering',
  'qa_checking',
  'uploading',
  'verified_draft',
] as const;

export const EditExecutionArtifactView: React.FC<ArtifactViewProps<EditExecutionPayload>> = ({
  artifact,
  onAction,
}) => {
  const { payload } = artifact;
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showDag, setShowDag] = useState(false);

  const canExecute = Boolean(payload.approvedManifest && payload.workerStatus.workerEnabled);

  const handleExecute = async () => {
    if (!payload.approvedManifest) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onAction?.('execute_edit_job', {
        projectId: payload.projectId,
        manifestId: payload.approvedManifest.manifestId,
        approvalId: payload.approvedManifest.approvalId,
        jobKind: 'full_edit',
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to execute deterministic edit job.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="edit-execution-artifact" className="space-y-3 text-[12px]">
      {/* Worker & Approved Manifest Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/55 px-3 py-2">
        <div className="min-w-0 flex flex-wrap items-center gap-1.5">
          <Cpu size={14} style={{ color: 'var(--cc-accent)' }} />
          <span className="font-semibold text-[var(--cc-text)] truncate">{payload.projectTitle}</span>
          <span
            data-testid="edit-worker-status-badge"
            className={`font-mono text-[10.5px] px-2 py-0.5 rounded-full border ${
              payload.workerStatus.workerEnabled && payload.workerStatus.ffmpegAvailable
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
            }`}
          >
            {payload.workerStatus.workerEnabled
              ? payload.workerStatus.ffmpegAvailable
                ? 'Worker Ready (FFmpeg)'
                : 'FFmpeg Missing'
              : 'Render Worker Disabled'}
          </span>
          {payload.approvedManifest ? (
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--cc-border)] text-[var(--cc-muted)]">
              Manifest #{payload.approvedManifest.manifestHash.slice(0, 10)} · {payload.approvedManifest.operationsCount} ops ·{' '}
              {payload.approvedManifest.resolution}
            </span>
          ) : (
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-300">
              No Approved Manifest
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {payload.dagNodes.length > 0 && (
            <button
              type="button"
              data-testid="edit-exec-dag-toggle"
              onClick={() => setShowDag((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-control text-[11px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              <GitBranch size={11} />
              <span>DAG ({payload.dagNodes.length})</span>
            </button>
          )}
          <button
            type="button"
            data-testid="edit-exec-run-btn"
            disabled={!canExecute || busy}
            onClick={handleExecute}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control text-[11.5px] font-semibold text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--cc-accent)' }}
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />}
            <span>Execute Edit Manifest</span>
          </button>
        </div>
      </div>

      {/* Explicit Worker Gate Notice when disabled */}
      {!payload.workerStatus.workerEnabled && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
          <AlertCircle size={14} className="shrink-0 mt-0.5" />
          <span>{payload.workerStatus.message}</span>
        </div>
      )}

      {!payload.approvedManifest && (
        <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 px-3 py-2 text-[11px] text-[var(--cc-muted)] flex items-center justify-between gap-2">
          <span>Approve your exact Edit Storyboard revision hash first before compiling/executing FFmpeg jobs.</span>
          <button
            type="button"
            onClick={() =>
              void onAction?.('send_followup_prompt', {
                prompt: 'Show storyboard so I can review and approve the manifest',
              })
            }
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[10.5px] border border-[var(--cc-accent)] text-[var(--cc-accent)] shrink-0 cursor-pointer"
          >
            <ShieldCheck size={11} />
            <span>Open Storyboard</span>
          </button>
        </div>
      )}

      {/* Approved Manifest Audio Stems Strip */}
      {payload.approvedManifest && (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--cc-muted)] font-mono">
          <span>Approval #{payload.approvedManifest.storyboardHash.slice(0, 10)}</span>
          <span>· VO stem: {payload.approvedManifest.hasVoiceoverStem ? 'Attached' : 'Source clip dialogue'}</span>
          <span>· Music bed: {payload.approvedManifest.hasMusicStem ? 'Sidechain-ducked' : 'None'}</span>
        </div>
      )}

      {/* Selective Rerendering Cache Summary Strip (E9) */}
      {payload.cacheSummary && (
        <div
          data-testid="edit-exec-cache-summary"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 px-2.5 py-1.5 text-[10.5px] font-mono"
        >
          <div className="flex flex-wrap items-center gap-2 text-[var(--cc-muted)]">
            <span className="text-emerald-300">
              Cache Warm: {payload.cacheSummary.warmDagNodesCount}/{payload.dagNodes.length} nodes (~{payload.cacheSummary.estimatedSavingsPct}% skipped)
            </span>
            <span>· Shots: {payload.cacheSummary.shotsCachedCount}</span>
            <span>· Compose: {payload.cacheSummary.composeCached ? 'Cached' : 'Cold'}</span>
            <span>· Audio: {payload.cacheSummary.audioCached ? 'Cached' : 'Cold'}</span>
            <span>· Store entries: {payload.cacheSummary.totalCachedEntries}</span>
          </div>
          {payload.cacheSummary.totalCachedEntries > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setErrorMsg(null);
                try {
                  await onAction?.('invalidate_edit_cache', { projectId: payload.projectId, all: true });
                } catch (err: any) {
                  setErrorMsg(err?.message || 'Unable to invalidate node cache.');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-200 hover:bg-amber-500/20 disabled:opacity-45 cursor-pointer"
            >
              Invalidate Cache
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Dependency DAG Nodes Drawer */}
      {showDag && payload.dagNodes.length > 0 && (
        <div
          data-testid="edit-exec-dag-list"
          className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/45 p-2.5 space-y-1 max-h-48 overflow-y-auto claude-scroll"
        >
          <div className="text-[11px] font-semibold text-[var(--cc-text)] flex items-center gap-1.5">
            <Terminal size={12} style={{ color: 'var(--cc-accent)' }} />
            <span>Deterministic Execution Dependency DAG</span>
          </div>
          {payload.dagNodes.map((n) => (
            <div
              key={n.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[10.5px] font-mono"
            >
              <span className="text-[var(--cc-text)]">
                {n.id} ({n.type})
              </span>
              <span
                className={
                  n.cacheHit || n.state === 'cached'
                    ? 'text-emerald-300'
                    : n.state === 'invalidated'
                      ? 'text-amber-300'
                      : 'text-[var(--cc-muted)]'
                }
              >
                fp:{n.inputFingerprint.slice(0, 12)} · {n.cacheHit && n.state === 'pending' ? 'cached' : n.state}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Executed / Active Jobs List */}
      <div className="space-y-2">
        {payload.jobs.length === 0 ? (
          <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-3 text-[11px] text-[var(--cc-muted)]">
            No execution jobs queued yet for this project.
          </div>
        ) : (
          payload.jobs.map((job) => {
            const isVerified = job.status === 'verified_draft';
            const isFailed = job.status === 'failed';
            const stageIdx = STAGE_STEPS.indexOf(job.currentStage as any);
            return (
              <div
                key={job.id}
                data-testid={`edit-job-card-${job.id}`}
                className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/45 p-2.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {isVerified ? (
                      <CheckCircle2 size={13} className="text-emerald-400" />
                    ) : isFailed ? (
                      <AlertCircle size={13} className="text-rose-400" />
                    ) : (
                      <Loader2 size={13} className="animate-spin text-[var(--cc-accent)]" />
                    )}
                    <span className="font-semibold text-[var(--cc-text)]">
                      Job {job.id.slice(-8)} · {job.jobKind.replace(/_/g, ' ')}
                    </span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--cc-border)] text-[var(--cc-muted)]">
                      {job.status} ({job.progressPct}%)
                    </span>
                  </div>
                  <div className="font-mono text-[10px] text-[var(--cc-muted)]">
                    Cached: {job.cachedNodesCount} · Processed: {job.processedNodesCount} · Repairs: {job.repairAttempts}
                  </div>
                </div>

                {/* Stage progress indicator */}
                <div className="grid grid-cols-4 sm:grid-cols-8 gap-1">
                  {STAGE_STEPS.map((st, idx) => {
                    const reached = isVerified || (stageIdx >= 0 && idx <= stageIdx);
                    return (
                      <div
                        key={st}
                        className={`text-center rounded px-1 py-0.5 text-[9.5px] font-mono truncate border ${
                          isFailed && stageIdx === idx
                            ? 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                            : reached
                              ? 'border-[var(--cc-accent)]/40 bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                              : 'border-[var(--cc-border)]/60 text-[var(--cc-muted)]/70'
                        }`}
                        title={st}
                      >
                        {st.replace(/_/g, ' ')}
                      </div>
                    );
                  })}
                </div>

                {job.errorMessage && (
                  <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded px-2 py-1">
                    {job.errorMessage}
                  </div>
                )}

                {isVerified && job.downloadUrl && (
                  <div className="space-y-1.5 pt-1 border-t border-[var(--cc-border)]/70">
                    <div className="flex items-center justify-between text-[11px] text-emerald-300 font-mono">
                      <span>VERIFIED_DRAFT · {job.outputDurationSec?.toFixed(2) ?? '?'}s</span>
                      <a
                        href={job.downloadUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline hover:opacity-80"
                      >
                        Download MP4
                      </a>
                    </div>
                    <video
                      src={job.downloadUrl}
                      controls
                      preload="metadata"
                      className="w-full max-h-72 rounded-md border border-[var(--cc-border)] bg-black"
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
