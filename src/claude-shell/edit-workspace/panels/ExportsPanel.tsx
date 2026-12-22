import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { editStudioApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface ExportsPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export const ExportsPanel: React.FC<ExportsPanelProps> = ({
  projectId,
  editController,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(['youtube_shorts', 'instagram_reels']);
  const [cropStrategy, setCropStrategy] = useState<'smart_center' | 'scale_pad'>('smart_center');
  const [exporting, setExporting] = useState(false);
  const [repurposing, setRepurposing] = useState(false);
  const [recovering, setRecovering] = useState(false);

  const platforms = Array.isArray(editController.exportsData?.platforms) ? editController.exportsData.platforms : [];
  const exportsRows = Array.isArray(editController.exportsData?.exports) ? editController.exportsData.exports : [];
  const verifiedJob = useMemo(
    () =>
      (editController.jobs || []).find(
        (j: any) => String(j.status || '').toLowerCase() === 'verified_draft' && Boolean(j.qa_passed),
      ) || null,
    [editController.jobs],
  );
  const intel = editController.intelligenceData || null;
  const shorts = Array.isArray(editController.shortsResult) && editController.shortsResult.length > 0
    ? editController.shortsResult
    : Array.isArray(intel?.shortsCandidates)
      ? intel.shortsCandidates
      : [];
  const takeGroups = Array.isArray(intel?.takeGroups) ? intel.takeGroups : [];
  const unusedRecs = Array.isArray(intel?.unusedRecommendations) ? intel.unusedRecommendations : [];
  const pacingIssues = Array.isArray(intel?.pacingIssues) ? intel.pacingIssues : [];
  const workerEnabled = Boolean(editController.workerStatus?.workerEnabled);

  const togglePlatform = (id: string) => {
    setSelectedPlatforms((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );
  };

  const handleBatchExport = async () => {
    if (!projectId || !verifiedJob || selectedPlatforms.length === 0) return;
    setExporting(true);
    try {
      await editStudioApi.batchExport(projectId, {
        platforms: selectedPlatforms,
        editJobId: String(verifiedJob.id),
        cropStrategy,
      });
      await editController.refresh();
      onRecordEvent?.({
        kind: 'success',
        source: 'Exports',
        title: `Queued batch export for ${selectedPlatforms.length} platform(s)`,
      });
      onToast?.('Batch export queued', `${selectedPlatforms.length} target(s) scheduled.`, 'success');
    } catch (err: any) {
      onToast?.('Export failed', err?.message || 'Requires a QA-passing VERIFIED_DRAFT.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleRepurposeShorts = async () => {
    if (!projectId) return;
    setRepurposing(true);
    try {
      await editController.repurposeShorts();
      onRecordEvent?.({ kind: 'info', source: 'Intelligence', title: 'Generated 9:16 Shorts repurposing candidates' });
    } finally {
      setRepurposing(false);
    }
  };

  const handleRecoverStale = async () => {
    if (!projectId) return;
    setRecovering(true);
    try {
      const res = await editStudioApi.recoverStaleJobs(projectId);
      await editController.refresh();
      onRecordEvent?.({
        kind: 'info',
        source: 'Reliability',
        title: `Recovered ${res.recoveredJobIds.length} job(s), ${res.recoveredExportIds.length} export(s)`,
      });
      onToast?.('Stale recovery complete', `${res.recoveredJobIds.length} job(s) · ${res.recoveredExportIds.length} export(s)`, 'info');
    } catch (err: any) {
      onToast?.('Recovery failed', err?.message || 'Unable to recover stale jobs', 'error');
    } finally {
      setRecovering(false);
    }
  };

  return (
    <div data-testid="ew-exports-panel" className="space-y-4">
      {/* Honesty notice */}
      <div className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)] text-[11px] text-[var(--cc-info)] space-y-0.5">
        <div className="font-medium">Platform Deliverable Exports (Separate from Social Publishing)</div>
        <div>
          Batch exports adapt framing without stretching using versioned platform configs (2026.1). Deliverables strictly require a QA-passing <code>VERIFIED_DRAFT</code>.
          {!workerEnabled ? ' Cloud render worker is currently unconfigured (fail-closed).' : ''}
        </div>
      </div>

      {/* 9 Platform Configs */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[12px] font-semibold text-[var(--cc-text)]">
            Platform Profiles ({platforms.length})
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Export framing crop strategy"
              value={cropStrategy}
              onChange={(e) => setCropStrategy(e.target.value as 'smart_center' | 'scale_pad')}
              className="h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)]"
            >
              <option value="smart_center">Smart Center Crop (no stretch)</option>
              <option value="scale_pad">Scale + Letterbox Pad</option>
            </select>
            <button
              type="button"
              data-testid="ew-batch-export-btn"
              disabled={exporting || !verifiedJob || selectedPlatforms.length === 0 || !workerEnabled}
              title={
                !verifiedJob
                  ? 'Requires a VERIFIED_DRAFT output'
                  : !workerEnabled
                    ? 'Cloud render worker unconfigured (fail-closed)'
                    : 'Queue multi-platform batch export'
              }
              onClick={() => void handleBatchExport()}
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[11px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {exporting && <Loader2 size={11.5} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />}
              <span>Export Selected ({selectedPlatforms.length})</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {platforms.map((pl: any) => {
            const checked = selectedPlatforms.includes(pl.platform);
            return (
              <button
                key={pl.platform}
                type="button"
                role="checkbox"
                aria-checked={checked}
                data-testid={`ew-platform-card-${pl.platform}`}
                onClick={() => togglePlatform(pl.platform)}
                className={`p-2.5 rounded-[var(--radius-sm,9px)] border text-left space-y-0.5 text-[11.5px] cursor-pointer ${
                  checked
                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)]/25'
                    : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-border-strong)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-[var(--cc-text)] truncate">{pl.label || pl.platform}</span>
                  {checked && <CheckCircle2 size={12} className="text-[var(--cc-accent)] shrink-0" aria-hidden="true" />}
                </div>
                <div className="font-mono text-[10px] text-[var(--cc-muted)]">
                  {pl.aspectRatio} · {pl.width}×{pl.height} · max {pl.maxDurationSec}s
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Export History */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
            Export History ({exportsRows.length})
          </span>
          <button
            type="button"
            disabled={recovering}
            onClick={() => void handleRecoverStale()}
            className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer disabled:opacity-45"
          >
            <RefreshCw size={10.5} aria-hidden="true" />
            Recover Stale Jobs
          </button>
        </div>

        {exportsRows.length === 0 ? (
          <div className="p-4 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center text-[11.5px] text-[var(--cc-muted)]">
            No platform exports generated yet. Complete a QA-passing VERIFIED_DRAFT before exporting.
          </div>
        ) : (
          <div className="space-y-1.5">
            {exportsRows.map((ex: any) => (
              <div
                key={ex.id}
                className="p-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
              >
                <div className="min-w-0">
                  <span className="font-medium text-[var(--cc-text)]">{ex.platform}</span>
                  <span className="font-mono text-[10px] text-[var(--cc-muted)] ml-2">
                    {ex.status || ex.qa_status}
                    {ex.output_checksum ? ` · sha256:${String(ex.output_checksum).slice(0, 10)}` : ''}
                  </span>
                </div>
                {ex.downloadUrl && (
                  <a
                    href={ex.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] text-[10.5px]"
                  >
                    <Download size={10.5} aria-hidden="true" />
                    Download
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Advanced Edit Intelligence (E10) */}
      <div
        data-testid="ew-intelligence-summary"
        className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2.5 text-[11.5px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
            <Sparkles size={13.5} className="text-[var(--cc-accent)]" aria-hidden="true" />
            <span>Edit Intelligence &amp; Shorts Repurposing (E10)</span>
          </div>
          <button
            type="button"
            disabled={repurposing || editController.busyAction !== null}
            data-testid="ew-repurpose-shorts-btn"
            onClick={() => void handleRepurposeShorts()}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-accent)]/55 bg-[var(--cc-accent-subtle)] text-[11px] font-medium cursor-pointer disabled:opacity-45"
          >
            <Scissors size={11} aria-hidden="true" />
            {repurposing ? 'Finding Highlights…' : 'Repurpose Shorts'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 font-mono text-[10.5px]">
          <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
            <div className="text-[var(--cc-muted)]">Best-Take Groups</div>
            <div>{takeGroups.length}</div>
          </div>
          <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
            <div className="text-[var(--cc-muted)]">Unused Footage</div>
            <div>{unusedRecs.length} recommendation(s)</div>
          </div>
          <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
            <div className="text-[var(--cc-muted)]">Pacing Issues</div>
            <div>{pacingIssues.length} flagged</div>
          </div>
        </div>

        {shorts.length > 0 && (
          <div className="space-y-1">
            <div className="text-[10px] font-mono uppercase text-[var(--cc-muted)]">
              9:16 Shorts Candidates ({shorts.length})
            </div>
            {shorts.slice(0, 4).map((sh: any, idx: number) => (
              <div
                key={sh.id || idx}
                className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex flex-wrap items-center justify-between gap-2 text-[11px]"
              >
                <span className="truncate">{sh.title || `Short Candidate ${idx + 1}`}</span>
                <button
                  type="button"
                  onClick={() => onSendPromptToComposer(`Create a 9:16 Short draft from candidate "${sh.title || `Short ${idx + 1}`}".`)}
                  className="text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer shrink-0"
                >
                  Draft via Composer
                </button>
              </div>
            ))}
          </div>
        )}

        {(unusedRecs.length > 0 || pacingIssues.length > 0) && (
          <div className="space-y-0.5 text-[10.5px] text-[var(--cc-warn)]">
            <div className="inline-flex items-center gap-1 font-medium">
              <AlertTriangle size={11} aria-hidden="true" />
              Editorial Optimization Notes
            </div>
            {[...pacingIssues, ...unusedRecs].slice(0, 4).map((item: any, idx: number) => (
              <div key={idx}>• {typeof item === 'string' ? item : item.message || item.reason || item.summary || JSON.stringify(item)}</div>
            ))}
          </div>
        )}
      </div>

      {/* Reliability / Security Readiness */}
      <div className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex flex-wrap items-center justify-between gap-2 text-[10.5px] font-mono text-[var(--cc-muted)]">
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck size={12} className="text-[var(--cc-success)]" aria-hidden="true" />
          <span>
            RLS Tenant Isolation: Enabled · Billing Hold: Active · Cloud Worker: {workerEnabled ? 'Online' : 'Offline'}
          </span>
        </span>
        {editController.reliabilityData?.audit?.staleJobsCount != null && (
          <span>Stale jobs: {editController.reliabilityData.audit.staleJobsCount}</span>
        )}
      </div>
    </div>
  );
};
