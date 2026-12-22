import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Film,
  History,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateRenderMonitorPayload } from '../schema';

export const CreateRenderMonitorArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateRenderMonitorPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [selectedSceneUrl, setSelectedSceneUrl] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const runBusy = async (key: string, fn: () => Promise<void> | void) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const statusTone =
    payload.status === 'completed'
      ? 'border-emerald-500/40 text-emerald-400'
      : payload.status === 'failed'
        ? 'border-rose-500/60 text-rose-400'
        : payload.status === 'cancelled'
          ? 'border-amber-500/40 text-amber-300'
          : 'border-[var(--cc-accent)]/50 text-[var(--cc-accent)]';

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Activity size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="create-render-monitor-artifact"
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={`Stage: ${payload.currentStage} · ${payload.progressPct}% · Scenes: ${payload.completedScenes} done, ${payload.runningScenes} active, ${payload.waitingScenes} queued, ${payload.failedScenes} failed · Cache ${payload.cacheHits}/${payload.cacheHits + payload.cacheMisses}`}
      headerBadges={
        <>
          <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${statusTone}`}>
            {payload.status.toUpperCase()}
          </span>
          <span className="rounded-full border border-[var(--cc-border)] px-2 py-0.5 font-mono text-[10px] text-[var(--cc-muted)]">
            {payload.progressPct}%
          </span>
        </>
      }
    >
      {() => (
        <div className="space-y-3 text-xs">
          {/* Progress Bar + Counters */}
          <div className="rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="font-medium text-[var(--cc-text)]">
                Current Stage: <span className="font-mono text-[var(--cc-accent)]">{payload.currentStage}</span>
              </span>
              <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                Retries: {payload.retryCount} · Cache Hits: {payload.cacheHits}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--cc-surface)]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(2, Math.min(100, payload.progressPct))}%`,
                  background: payload.status === 'failed' ? '#f43f5e' : 'var(--cc-accent)',
                }}
              />
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2 text-center font-mono text-[10px]">
              <div className="rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-emerald-300">
                {payload.completedScenes} Done
              </div>
              <div className="rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[var(--cc-accent)]">
                {payload.runningScenes} Running
              </div>
              <div className="rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[var(--cc-muted)]">
                {payload.waitingScenes} Waiting
              </div>
              <div className="rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-rose-400">
                {payload.failedScenes} Failed
              </div>
            </div>
          </div>

          {!payload.cloudWorkerConfigured && payload.preflightBlockers.length > 0 && (
            <div className="rounded-[10px] border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              <div className="mb-1 flex items-center gap-1.5 font-medium">
                <ShieldAlert size={13} />
                Render Gate Status (Fail-Closed)
              </div>
              <ul className="list-disc space-y-0.5 pl-4">
                {payload.preflightBlockers.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          )}

          {payload.errorMessage && (
            <div className="rounded-[10px] border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
              <div className="mb-0.5 flex items-center gap-1.5 font-medium">
                <XCircle size={13} />
                Render Failure Diagnostic
              </div>
              <p className="font-mono text-[10px]">{payload.errorMessage}</p>
            </div>
          )}

          {payload.qaSummary && (
            <div className="rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-3 py-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--cc-text)]">
                  {payload.qaSummary.passed ? (
                    <ShieldCheck size={13} className="text-emerald-400" />
                  ) : (
                    <AlertTriangle size={13} className="text-rose-400" />
                  )}
                  Output QA {payload.qaSummary.passed ? 'PASSED' : 'BLOCKED'}
                </span>
                <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                  {payload.qaSummary.integratedLufs !== null && payload.qaSummary.integratedLufs !== undefined
                    ? `${payload.qaSummary.integratedLufs.toFixed(1)} LUFS`
                    : 'LUFS n/a'}
                  {' · '}
                  {payload.qaSummary.truePeakDbtp !== null && payload.qaSummary.truePeakDbtp !== undefined
                    ? `${payload.qaSummary.truePeakDbtp.toFixed(1)} dBTP`
                    : 'TP n/a'}
                  {' · '}
                  Black {payload.qaSummary.blackCount} · Freeze {payload.qaSummary.freezeCount}
                </span>
              </div>
            </div>
          )}

          {/* Scene Low-Res Previews & Thumbnails */}
          {payload.scenePreviews.length > 0 && (
            <div className="space-y-2 rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-[var(--cc-text)]">
                <span className="inline-flex items-center gap-1.5">
                  <Film size={12} className="text-[var(--cc-accent)]" />
                  Scene Previews ({payload.scenePreviews.length})
                </span>
                <span className="text-[10px] text-[var(--cc-muted)]">{payload.executionControls.pauseNote}</span>
              </div>

              {selectedSceneUrl && (
                <div className="rounded-[9px] border border-[var(--cc-border)] bg-black/50 p-2">
                  <video
                    src={selectedSceneUrl}
                    controls
                    playsInline
                    className="mx-auto max-h-56 w-auto rounded-[7px]"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {payload.scenePreviews.map((sp) => (
                  <div
                    key={sp.sceneId}
                    className="flex flex-col justify-between rounded-[8px] border border-[var(--cc-border)] bg-[var(--cc-surface)] p-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-medium text-[var(--cc-text)]">
                          S{sp.sceneOrder}. {sp.title}
                        </div>
                        <div className="font-mono text-[10px] text-[var(--cc-muted)]">
                          {sp.durationSec.toFixed(1)}s · {sp.cached ? 'cached' : sp.state}
                        </div>
                      </div>
                      {sp.previewVideoUrl && (
                        <button
                          type="button"
                          onClick={() => setSelectedSceneUrl(sp.previewVideoUrl || null)}
                          className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--cc-border)] px-1.5 py-0.5 text-[10px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]"
                        >
                          <Play size={10} /> Preview
                        </button>
                      )}
                    </div>
                    {sp.thumbUrl && (
                      <img
                        src={sp.thumbUrl}
                        alt={sp.title}
                        loading="lazy"
                        className="mt-1.5 h-20 w-full rounded-[6px] border border-[var(--cc-border)]/70 object-cover"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Worker Checkpoint Events & Render History */}
          {payload.events.length > 0 && (
            <div className="rounded-[10px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--cc-text)]">
                <CheckCircle2 size={12} className="text-emerald-400" />
                Recent Worker Checkpoints ({payload.events.length})
              </div>
              <div className="max-h-32 space-y-1 overflow-y-auto pr-1 text-[10px]">
                {payload.events.slice(-8).map((ev) => (
                  <div key={ev.id} className="flex items-start justify-between gap-2 text-[var(--cc-muted)]">
                    <span className="text-[var(--cc-text)]">{ev.message}</span>
                    <span className="shrink-0 font-mono uppercase">{ev.type}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {payload.history.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-2.5 py-1.5 text-[10px] text-[var(--cc-muted)]">
              <History size={11} />
              History:
              {payload.history.slice(0, 5).map((h) => (
                <span key={h.id} className="rounded-[5px] border border-[var(--cc-border)] px-1.5 py-0.5 font-mono">
                  {h.id.slice(-6)} · {h.status} ({h.progress}%)
                </span>
              ))}
            </div>
          )}

          {/* Controls */}
          {payload.actions && payload.actions.length > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--cc-border)] pt-2">
              {payload.actions.map((act, idx) => (
                <button
                  key={`${act.actionId}-${idx}`}
                  type="button"
                  disabled={act.disabled || Boolean(busyKey)}
                  onClick={() => runBusy(`mon-${idx}`, () => onAction?.(act.actionId, act.params))}
                  className={`inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[11px] font-medium transition disabled:opacity-50 ${
                    act.variant === 'primary'
                      ? 'bg-[var(--cc-accent)] text-[#09090b] hover:brightness-110'
                      : act.variant === 'secondary'
                        ? 'border border-[var(--cc-accent)]/50 text-[var(--cc-accent)]'
                        : 'border border-[var(--cc-border)] text-[var(--cc-text)]'
                  }`}
                >
                  {act.actionId === 'create_refresh_render_monitor' ? <RefreshCw size={11} /> : <Sparkles size={11} />}
                  {act.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
