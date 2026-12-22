import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Film,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { EditQaPreviewPayload } from '../schema';
import type { ArtifactViewProps } from '../types';

export const EditQaPreviewArtifactView: React.FC<ArtifactViewProps<EditQaPreviewPayload>> = ({
  artifact,
  onAction,
}) => {
  const { payload } = artifact;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [compareMode, setCompareMode] = useState<'edited' | 'original'>('edited');
  const [selectedSourceIdx, setSelectedSourceIdx] = useState(0);
  const [showChecks, setShowChecks] = useState(true);
  const [changeRequest, setChangeRequest] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const job = payload.latestJob;
  const isVerified = Boolean(job?.isVerifiedDraft);
  const activeOriginal = payload.originalSources[selectedSourceIdx] ?? payload.originalSources[0] ?? null;
  const activeVideoUrl = compareMode === 'original' ? activeOriginal?.streamUrl || null : job?.downloadUrl || null;

  const seekToTime = (sec: number) => {
    setCompareMode('edited');
    setTimeout(() => {
      const el = videoRef.current;
      if (!el) return;
      el.currentTime = Math.max(0, sec);
      void el.play().catch(() => {});
    }, 30);
  };

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    setErrorMsg(null);
    try {
      await fn();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to complete QA/draft action.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAccept = () =>
    runBusy('accept', async () => {
      if (!job) return;
      await onAction?.('accept_verified_draft', {
        projectId: payload.projectId,
        jobId: job.id,
      });
    });

  const handleRepairRetry = () =>
    runBusy('repair', async () => {
      if (!payload.manifestInfo?.manifestId || !payload.manifestInfo?.approvalId) return;
      await onAction?.('execute_edit_job', {
        projectId: payload.projectId,
        manifestId: payload.manifestInfo.manifestId,
        approvalId: payload.manifestInfo.approvalId,
        jobKind: 'qa_repair',
      });
    });

  const handleSendChange = () => {
    const trimmed = changeRequest.trim();
    if (!trimmed) return;
    setChangeRequest('');
    void onAction?.('send_followup_prompt', { prompt: trimmed });
  };

  return (
    <div data-testid="edit-qa-preview-artifact" className="space-y-3 text-[12px]">
      {/* Top Gate Banner: VERIFIED_DRAFT vs Diagnostic Only */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/55 px-3 py-2">
        <div className="min-w-0 flex flex-wrap items-center gap-1.5">
          {isVerified ? (
            <ShieldCheck size={14} className="text-emerald-400" />
          ) : (
            <ShieldAlert size={14} className="text-amber-400" />
          )}
          <span className="font-semibold text-[var(--cc-text)] truncate">{payload.projectTitle}</span>
          {job ? (
            <span
              data-testid="edit-qa-verdict-badge"
              className={`font-mono text-[10.5px] px-2 py-0.5 rounded-full border ${
                isVerified
                  ? job.verdictState === 'PASS_WITH_WARNINGS'
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
              }`}
            >
              {isVerified
                ? `VERIFIED_DRAFT · ${job.verdictState}`
                : `DIAGNOSTIC ONLY · ${job.verdictState}`}
            </span>
          ) : (
            <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-full border border-[var(--cc-border)] text-[var(--cc-muted)]">
              NO RENDER EXECUTED YET
            </span>
          )}
          {job?.userAccepted && (
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
              Accepted for Export
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {job && (
            <button
              type="button"
              onClick={() => setShowChecks((v) => !v)}
              className="px-2 py-1 rounded-control text-[11px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              {showChecks ? 'Hide QA Checks' : 'Show QA Checks'}
            </button>
          )}
          {isVerified && job && (
            <button
              type="button"
              data-testid="edit-accept-verified-draft-btn"
              disabled={Boolean(job.userAccepted) || busyKey !== null}
              onClick={handleAccept}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control text-[11px] font-semibold text-white disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: 'var(--cc-accent)' }}
            >
              {busyKey === 'accept' ? <Loader2 size={11} className="animate-spin" /> : <CheckCircle2 size={11} />}
              <span>{job.userAccepted ? 'Verified Draft Accepted' : 'Accept Verified Draft'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Explicit Diagnostic vs Verified Draft Policy Notice */}
      <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/35 px-2.5 py-1.5 text-[11px] text-[var(--cc-muted)]">
        {payload.diagnosticVsVerifiedNote}
      </div>

      {errorMsg && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Playback & Original vs. Edited Comparison Player */}
      {(isVerified || payload.originalSources.length > 0) && (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] p-0.5">
              <button
                type="button"
                data-testid="compare-mode-edited"
                disabled={!job?.downloadUrl}
                onClick={() => setCompareMode('edited')}
                className={`px-2 py-0.5 rounded-control text-[11px] font-medium cursor-pointer disabled:opacity-40 ${
                  compareMode === 'edited'
                    ? 'bg-[var(--cc-accent)] text-white'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                }`}
              >
                Edited VERIFIED_DRAFT
              </button>
              <button
                type="button"
                data-testid="compare-mode-original"
                disabled={payload.originalSources.length === 0}
                onClick={() => setCompareMode('original')}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[11px] font-medium cursor-pointer disabled:opacity-40 ${
                  compareMode === 'original'
                    ? 'bg-[var(--cc-accent)] text-white'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                }`}
              >
                <ArrowLeftRight size={10} />
                <span>Original Source</span>
              </button>
            </div>

            {compareMode === 'original' && payload.originalSources.length > 1 && (
              <select
                value={selectedSourceIdx}
                onChange={(e) => setSelectedSourceIdx(Number(e.target.value) || 0)}
                className="rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-0.5 text-[11px] text-[var(--cc-text)]"
              >
                {payload.originalSources.map((src, idx) => (
                  <option key={src.assetId} value={idx}>
                    {src.originalName} ({src.mediaRole.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            )}

            {job?.outputChecksum && compareMode === 'edited' && (
              <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                SHA256 #{job.outputChecksum.slice(0, 12)} · {job.outputDurationSec?.toFixed(2) ?? '?'}s
              </span>
            )}
          </div>

          {activeVideoUrl ? (
            <video
              ref={videoRef}
              key={activeVideoUrl}
              src={activeVideoUrl}
              controls
              preload="metadata"
              className="w-full max-h-72 rounded-md border border-[var(--cc-border)] bg-black"
            />
          ) : (
            <div className="h-32 rounded-md border border-dashed border-[var(--cc-border)] flex items-center justify-center gap-2 text-[11.5px] text-[var(--cc-muted)]">
              <Film size={14} />
              <span>
                {job
                  ? 'No playable VERIFIED_DRAFT URL available (output failed QA checks or awaits execution).'
                  : 'Approve your storyboard manifest and run deterministic execution to preview the VERIFIED_DRAFT.'}
              </span>
            </div>
          )}

          {/* Shot / Scene Navigation Seek Markers */}
          {payload.sceneMarkers.length > 0 && isVerified && (
            <div className="flex flex-wrap items-center gap-1 pt-1">
              <span className="text-[10.5px] text-[var(--cc-muted)] mr-1">Jump to Shot:</span>
              {payload.sceneMarkers.slice(0, 16).map((m) => (
                <button
                  key={m.shotId}
                  type="button"
                  onClick={() => seekToTime(m.startSec)}
                  className="px-1.5 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10px] font-mono text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                >
                  #{m.order} ({m.startSec.toFixed(1)}s)
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Technical + Editorial QA Report */}
      {showChecks && (payload.technicalQa || payload.editorialQa) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {payload.technicalQa && (
            <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px] font-semibold text-[var(--cc-text)]">
                <span>Technical QA (FFprobe + Loudness + Black/Freeze)</span>
                <span className={payload.technicalQa.pass ? 'text-emerald-400 font-mono text-[10.5px]' : 'text-rose-400 font-mono text-[10.5px]'}>
                  {payload.technicalQa.pass ? 'PASS' : 'FAIL'}
                </span>
              </div>
              <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                {payload.technicalQa.width ?? '?'}x{payload.technicalQa.height ?? '?'} · {payload.technicalQa.videoCodec || '?'} / {payload.technicalQa.audioCodec || '?'} · LUFS{' '}
                {payload.technicalQa.integratedLoudness?.toFixed(1) ?? 'n/a'} · Peak {payload.technicalQa.truePeak?.toFixed(1) ?? 'n/a'} dBTP · Black:{' '}
                {payload.technicalQa.blackCount} · Freeze: {payload.technicalQa.freezeCount}
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto claude-scroll pr-1">
                {payload.technicalQa.checks.map((c) => (
                  <div key={c.key} className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="text-[var(--cc-muted)] truncate">{c.label}</span>
                    <span className={`font-mono shrink-0 ${c.pass ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {c.pass ? 'OK' : 'FAIL'}
                    </span>
                  </div>
                ))}
              </div>
              {payload.technicalQa.failures.length > 0 && (
                <div className="text-[10.5px] text-rose-300 border-t border-rose-500/30 pt-1 space-y-0.5">
                  {payload.technicalQa.failures.map((f, i) => (
                    <div key={i}>&bull; {f}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {payload.editorialQa && (
            <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-1.5">
              <div className="flex items-center justify-between text-[11.5px] font-semibold text-[var(--cc-text)]">
                <span>Editorial QA & Bounded Repair ({job?.repairAttempts ?? 0}/2 repairs)</span>
                <span className={payload.editorialQa.passed ? 'text-emerald-400 font-mono text-[10.5px]' : 'text-rose-400 font-mono text-[10.5px]'}>
                  {payload.editorialQa.verdictState}
                </span>
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto claude-scroll pr-1">
                {payload.editorialQa.checks.map((c) => (
                  <div key={c.name} className="flex items-start justify-between gap-2 text-[10.5px]">
                    <span className="text-[var(--cc-muted)]">
                      <strong className="text-[var(--cc-text)] font-medium">{c.name}:</strong> {c.detail}
                    </span>
                    <span className={`font-mono shrink-0 ${c.pass ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {c.pass ? 'OK' : 'WARN'}
                    </span>
                  </div>
                ))}
              </div>
              {payload.editorialQa.warnings.length > 0 && (
                <div className="text-[10.5px] text-amber-300 border-t border-amber-500/30 pt-1 space-y-0.5">
                  {payload.editorialQa.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1">
                      <AlertTriangle size={10} className="mt-0.5 shrink-0" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}
              {!isVerified && payload.manifestInfo?.approvalId && (
                <button
                  type="button"
                  data-testid="edit-qa-repair-btn"
                  disabled={busyKey !== null}
                  onClick={handleRepairRetry}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-control text-[10.5px] border border-[var(--cc-accent)] text-[var(--cc-accent)] cursor-pointer"
                >
                  <RotateCcw size={10} />
                  <span>Run Bounded QA Repair Pass</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Conversational Draft Iteration Prompt */}
      <div className="flex items-center gap-2 pt-1">
        <input
          type="text"
          value={changeRequest}
          onChange={(e) => setChangeRequest(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleSendChange();
          }}
          placeholder="Request a targeted change (e.g., 'Make the opening 2s tighter' or 'Duck music more under voice')..."
          className="flex-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1 text-[11px] text-[var(--cc-text)]"
        />
        <button
          type="button"
          disabled={!changeRequest.trim()}
          onClick={handleSendChange}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control text-[11px] border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] disabled:opacity-45 cursor-pointer"
        >
          <MessageSquarePlus size={11} />
          <span>Iterate</span>
        </button>
        {isVerified && (
          <button
            type="button"
            onClick={() =>
              void onAction?.('send_followup_prompt', {
                prompt: 'Export YouTube Shorts and Instagram Reels platform versions from this Verified Draft',
              })
            }
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control text-[11px] border border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/10 text-[var(--cc-accent)] shrink-0 cursor-pointer"
          >
            <Sparkles size={11} />
            <span>Export</span>
          </button>
        )}
      </div>
    </div>
  );
};
