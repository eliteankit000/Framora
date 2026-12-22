import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Info,
  ScanSearch,
  Volume2,
} from 'lucide-react';
import type { ForensicReportPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

export function formatForensicReportCopy(payload: ForensicReportPayload, title: string): string {
  const lines = [`# ${title}`, `Style: ${payload.styleName}`, `Sources analyzed: ${payload.sources.length}`];
  for (const s of payload.sources) {
    lines.push(
      `- ${s.filename} (${s.role}): ${s.cutsCount ?? 0} cuts, avg shot ${s.avgShotSec ?? 'n/a'}s${s.speakingWpm ? `, ${s.speakingWpm} WPM` : ''}${s.bpmEstimate ? `, ~${s.bpmEstimate} BPM` : ''}`,
    );
  }
  if (payload.conflicts.length > 0) {
    lines.push('', 'Conflicts:');
    for (const c of payload.conflicts) {
      lines.push(`- [${c.dimension}] ${c.message} -> ${c.resolution}`);
    }
  }
  if (payload.limitations.length > 0) {
    lines.push('', 'Unavailable / Honest Limitations:');
    for (const l of payload.limitations) {
      lines.push(`- ${l}`);
    }
  }
  return lines.join('\n');
}

export const ForensicReportArtifactView: React.FC<
  GenerativeArtifactViewProps<ForensicReportPayload>
> = ({ artifact, onAction, isPrimaryArtifact = true }) => {
  const { payload } = artifact;
  const [failedImgs, setFailedImgs] = useState<Record<string, boolean>>({});
  const copyText = formatForensicReportCopy(payload, artifact.title);

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      showExpand={true}
      defaultExpanded={artifact.defaultOpen ?? true}
      copyText={copyText}
      testId={`generative-artifact-${artifact.type}`}
      icon={<ScanSearch size={14} style={{ color: 'var(--cc-accent)' }} />}
      headerBadges={
        <>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[var(--cc-text)] shrink-0">
            {payload.sources.length} source{payload.sources.length === 1 ? '' : 's'}
          </span>
          {payload.conflicts.length > 0 && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
              {payload.conflicts.length} conflict{payload.conflicts.length === 1 ? '' : 's'}
            </span>
          )}
        </>
      }
      summaryLine={
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-[var(--cc-muted)]">
          {payload.editAstSummary ? (
            <>
              <span>{payload.editAstSummary.tempo.replace(/_/g, ' ')}</span>
              <span>·</span>
              <span>{payload.editAstSummary.cutsPerMin} cuts/min</span>
              <span>·</span>
              <span>{payload.editAstSummary.targetLufs} LUFS</span>
            </>
          ) : (
            <span>Per-video forensic inspection</span>
          )}
        </div>
      }
    >
      {() => (
        <div
          data-testid={isPrimaryArtifact ? 're-forensic-report-body' : undefined}
          className="space-y-3 text-[11.5px] min-w-0"
        >
          {payload.editAstSummary && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2.5 space-y-2">
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--cc-muted)]">
                Compiled Edit AST Rules
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[var(--cc-text)]">
                <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]">
                  Tempo: {payload.editAstSummary.tempo}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]">
                  Shot: {payload.editAstSummary.avgShotSec}s (hook &le; {payload.editAstSummary.hookMaxSec}s)
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]">
                  Transition: {payload.editAstSummary.transitionPrimary}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]">
                  Zone: {payload.editAstSummary.captionPosition}
                </span>
                {payload.editAstSummary.paletteHexes.map((hex) => (
                  <span
                    key={hex}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)]"
                  >
                    <span className="w-2.5 h-2.5 rounded-full border border-white/20 shrink-0" style={{ backgroundColor: hex }} />
                    <span>{hex}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {payload.sources.map((src) => (
            <div
              key={src.sourceId}
              className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2.5 space-y-2 min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Film size={13} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />
                  <span className="font-semibold text-[var(--cc-text)] truncate">{src.filename}</span>
                </div>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-accent)] shrink-0">
                  role: {src.role}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-mono text-[var(--cc-muted)]">
                {typeof src.durationSec === 'number' && <span>{src.durationSec.toFixed(1)}s</span>}
                {src.width && src.height ? <span>{src.width}x{src.height}</span> : null}
                {typeof src.cutsCount === 'number' && <span>{src.cutsCount} cuts</span>}
                {typeof src.avgShotSec === 'number' && <span>avg {src.avgShotSec.toFixed(2)}s/shot</span>}
                {typeof src.bpmEstimate === 'number' && <span>~{src.bpmEstimate} BPM</span>}
                {typeof src.beatAlignedCutRatio === 'number' && (
                  <span className="text-emerald-300">
                    {Math.round(src.beatAlignedCutRatio * 100)}% beat-synced
                  </span>
                )}
                {typeof src.speakingWpm === 'number' && (
                  <span className="inline-flex items-center gap-1 text-sky-300">
                    <Volume2 size={11} />
                    <span>{src.speakingWpm} WPM (offline ASR)</span>
                  </span>
                )}
                {src.monochromeDetected && (
                  <span className="px-1 py-0.5 rounded bg-zinc-500/20 text-[var(--cc-text)]">monochrome</span>
                )}
                {typeof src.freezeFramesCount === 'number' && src.freezeFramesCount > 0 && (
                  <span className="px-1 py-0.5 rounded bg-amber-500/15 text-amber-300">
                    {src.freezeFramesCount} freeze frame{src.freezeFramesCount === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {(src.contactSheetUrl || src.motionStripUrl) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {src.contactSheetUrl && !failedImgs[`c-${src.sourceId}`] && (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1 text-[10px] text-[var(--cc-muted)]">
                        <ImageIcon size={10} />
                        <span>Contact Sheet</span>
                      </div>
                      <img
                        src={src.contactSheetUrl}
                        alt={`Contact sheet for ${src.filename}`}
                        loading="lazy"
                        onError={() => setFailedImgs((p) => ({ ...p, [`c-${src.sourceId}`]: true }))}
                        className="w-full h-auto max-h-[180px] object-contain rounded border border-[var(--cc-border)] bg-black/40"
                      />
                    </div>
                  )}
                  {src.motionStripUrl && !failedImgs[`m-${src.sourceId}`] && (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1 text-[10px] text-[var(--cc-muted)]">
                        <ImageIcon size={10} />
                        <span>Motion Energy Strip</span>
                      </div>
                      <img
                        src={src.motionStripUrl}
                        alt={`Motion strip for ${src.filename}`}
                        loading="lazy"
                        onError={() => setFailedImgs((p) => ({ ...p, [`m-${src.sourceId}`]: true }))}
                        className="w-full h-auto max-h-[180px] object-contain rounded border border-[var(--cc-border)] bg-black/40"
                      />
                    </div>
                  )}
                </div>
              )}

              {src.warnings && src.warnings.length > 0 && (
                <div className="text-[10.5px] text-amber-300 space-y-0.5">
                  {src.warnings.map((w, idx) => (
                    <div key={idx} className="break-words">&bull; {w}</div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {payload.recurringTraits.length > 0 && (
            <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                <CheckCircle2 size={12} />
                <span>Cross-Video Consensus &amp; Recurring Traits</span>
              </div>
              {payload.recurringTraits.map((t, i) => (
                <div key={i} className="text-[11px] text-[var(--cc-text)] break-words">&bull; {t}</div>
              ))}
            </div>
          )}

          {payload.conflicts.length > 0 && (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                <AlertTriangle size={12} />
                <span>Multi-Reference Conflicts Resolved by Role</span>
              </div>
              {payload.conflicts.map((c, i) => (
                <div key={i} className="text-[11px] space-y-0.5 border-t border-amber-500/20 pt-1 first:border-0 first:pt-0">
                  <div className="font-medium text-[var(--cc-text)] break-words">[{c.dimension}] {c.message}</div>
                  <div className="text-[var(--cc-muted)] break-words">Resolution: {c.resolution}</div>
                </div>
              ))}
            </div>
          )}

          {payload.limitations.length > 0 && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)] p-2.5 space-y-1">
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--cc-muted)]">
                <Info size={12} />
                <span>Unavailable Analyzers &amp; Measurement Boundaries</span>
              </div>
              {payload.limitations.map((l, i) => (
                <div key={i} className="text-[10.5px] text-[var(--cc-muted)] break-words">&bull; {l}</div>
              ))}
            </div>
          )}

          {payload.actions && payload.actions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {payload.actions.map((act, idx) => (
                <button
                  key={`${act.actionId}-${idx}`}
                  type="button"
                  disabled={act.disabled}
                  onClick={() => void onAction(act.actionId, act.params)}
                  className="px-2.5 py-1.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer disabled:opacity-45"
                >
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
