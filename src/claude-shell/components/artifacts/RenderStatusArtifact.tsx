import React, { useState } from 'react';
import { AlertTriangle, Download, Film, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { api } from '../../../lib/api';
import type { RenderStatusArtifact } from '../../types/artifacts';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const RenderStatusArtifactView: React.FC<{
  artifact: RenderStatusArtifact;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  onActionCompleted?: (title: string, detail: string) => void;
}> = ({ artifact, createController, editController, onActionCompleted }) => {
  const isEdit = artifact.data.domain === 'edit';
  const liveJob = isEdit ? editController?.latestJob : createController?.renderJobs?.[0];
  const [jobBusy, setJobBusy] = useState(false);

  const jobId = liveJob?.id || artifact.data.jobId;
  const status = String(liveJob?.status || artifact.data.status);
  const pct = Number(liveJob?.progress ?? liveJob?.progress_pct ?? artifact.data.progressPct ?? 0);
  const errorMsg = liveJob?.error_user ?? liveJob?.error_message ?? artifact.data.errorMessage;
  const completedOutputUrl =
    status === 'completed' && jobId && !isEdit
      ? `/api/render-jobs/${encodeURIComponent(jobId)}/output`
      : artifact.data.outputUrl;

  const handleCancelOrRetry = async (op: 'cancel' | 'retry') => {
    if (!jobId) return;
    setJobBusy(true);
    try {
      await api.post(`/api/render-jobs/${encodeURIComponent(jobId)}/${op}`, {});
      await createController?.refresh();
      onActionCompleted?.(op === 'cancel' ? 'Render cancelled' : 'Render retried', `Job ${jobId}`);
    } finally {
      setJobBusy(false);
    }
  };

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<Film size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${status} · ${pct}%`}
      badgeTone={status === 'completed' ? 'success' : status === 'failed' || status === 'blocked' ? 'danger' : 'accent'}
      onRefresh={() => (isEdit ? editController?.refresh() : createController?.refresh())}
      refreshing={Boolean(isEdit ? editController?.loading : createController?.loading)}
      compactSummary={
        <span className="truncate block">
          {jobId ? `Job ${jobId} · ${status} (${pct}%)` : artifact.data.stageLabel}
        </span>
      }
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] font-mono">
              <span className="text-[var(--cc-text)]">{artifact.data.stageLabel}</span>
              <span className="text-[var(--cc-muted)]">{pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-[var(--cc-sidebar)] overflow-hidden border border-[var(--cc-border)]">
              <div
                className="h-full transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: 'var(--cc-accent)' }}
              />
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-300 text-[11px] flex items-center gap-2">
              <AlertTriangle size={13} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {jobId && !isEdit && (status === 'queued' || status === 'running') && (
              <button
                type="button"
                disabled={jobBusy}
                onClick={() => void handleCancelOrRetry('cancel')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-rose-400 cursor-pointer"
              >
                <XCircle size={11} />
                <span>Cancel Job</span>
              </button>
            )}
            {jobId && !isEdit && (status === 'failed' || status === 'cancelled') && (
              <button
                type="button"
                disabled={jobBusy}
                onClick={() => void handleCancelOrRetry('retry')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] text-[11px] text-[var(--cc-text)] cursor-pointer"
              >
                <RotateCcw size={11} />
                <span>Retry Render</span>
              </button>
            )}
            {completedOutputUrl && (
              <a
                href={completedOutputUrl}
                className="cc-btn-accent inline-flex items-center gap-1.5 px-3 py-1 rounded-control text-[11px]"
              >
                <Download size={11} />
                <span>Download Validated MP4</span>
              </a>
            )}
            {!jobId && (
              <button
                type="button"
                onClick={() => void (isEdit ? editController?.refresh() : createController?.refresh())}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-[var(--cc-muted)] cursor-pointer"
              >
                <RefreshCw size={11} />
                <span>Check Queue Status</span>
              </button>
            )}
          </div>
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
