import React, { useState } from 'react';
import { Download, Film, Play, ShieldCheck, Sparkles } from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateVideoPreviewPayload } from '../schema';

export const CreateVideoPreviewArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateVideoPreviewPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [activeStreamUrl, setActiveStreamUrl] = useState<string>(payload.streamUrl);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Film size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="create-video-preview-artifact"
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={`${payload.width}x${payload.height} · ${payload.durationSec.toFixed(1)}s · ${payload.codec.toUpperCase()} · ${(payload.sizeBytes / (1024 * 1024)).toFixed(2)} MiB`}
      headerBadges={
        <>
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
              payload.qaPassed ? 'border-emerald-500/40 text-emerald-400' : 'border-rose-500/50 text-rose-400'
            }`}
          >
            {payload.qaPassed ? 'QA VERIFIED' : 'QA FAILED'}
          </span>
          <span className="rounded-full border border-[var(--cc-border)] px-2 py-0.5 font-mono text-[10px] text-[var(--cc-muted)]">
            {payload.width}x{payload.height}
          </span>
        </>
      }
    >
      {() => (
        <div className="space-y-3 text-xs">
          <div className="overflow-hidden rounded-[10px] border border-[var(--cc-border)] bg-black/70 p-2">
            <video
              key={activeStreamUrl}
              src={activeStreamUrl}
              controls
              playsInline
              className="mx-auto max-h-80 w-auto rounded-[8px]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-3 py-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2 text-[var(--cc-muted)]">
              <ShieldCheck size={13} className="text-emerald-400" />
              <span>
                Master Render <span className="font-mono text-[var(--cc-text)]">{payload.jobId.slice(-8)}</span>
              </span>
              {payload.integratedLufs !== null && payload.integratedLufs !== undefined && (
                <span className="font-mono text-[10px]">
                  {payload.integratedLufs.toFixed(1)} LUFS
                  {payload.truePeakDbtp !== null && payload.truePeakDbtp !== undefined
                    ? ` / ${payload.truePeakDbtp.toFixed(1)} dBTP`
                    : ''}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {activeStreamUrl !== payload.streamUrl && (
                <button
                  type="button"
                  onClick={() => setActiveStreamUrl(payload.streamUrl)}
                  className="rounded-[6px] border border-[var(--cc-border)] px-2 py-1 text-[10px] text-[var(--cc-text)]"
                >
                  Back to Master Video
                </button>
              )}
              {payload.qaPassed && (
                <a
                  href={payload.streamUrl}
                  download={`framora-${payload.jobId}.mp4`}
                  className="inline-flex items-center gap-1 rounded-[7px] border border-[var(--cc-border)] px-2.5 py-1 text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]"
                >
                  <Download size={11} /> Download Verified MP4
                </a>
              )}
            </div>
          </div>

          {payload.sceneMarkers.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {payload.sceneMarkers.map((sc) =>
                sc.previewVideoUrl ? (
                  <button
                    key={sc.sceneId}
                    type="button"
                    onClick={() => setActiveStreamUrl(sc.previewVideoUrl!)}
                    className={`inline-flex items-center gap-1 rounded-[7px] border px-2 py-1 text-[10px] transition ${
                      activeStreamUrl === sc.previewVideoUrl
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                        : 'border-[var(--cc-border)] bg-[var(--cc-panel)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                    }`}
                  >
                    <Play size={10} /> S{sc.sceneOrder}. {sc.title} ({sc.durationSec.toFixed(1)}s)
                  </button>
                ) : null,
              )}
            </div>
          )}

          {payload.actions && payload.actions.length > 0 && (
            <div className="flex flex-wrap justify-end gap-1.5 border-t border-[var(--cc-border)] pt-2">
              {payload.actions.map((act, idx) => (
                <button
                  key={`${act.actionId}-${idx}`}
                  type="button"
                  disabled={act.disabled || Boolean(busyKey)}
                  onClick={async () => {
                    if (busyKey) return;
                    setBusyKey(String(idx));
                    try {
                      await onAction?.(act.actionId, act.params);
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-[8px] bg-[var(--cc-accent)] px-3 py-1.5 text-[11px] font-medium text-[#09090b]"
                >
                  <Sparkles size={11} />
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
