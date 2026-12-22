import React, { useState } from 'react';
import {
  Check,
  Download,
  Loader2,
  Play,
  Share2,
  ShieldCheck,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateExportHubPayload } from '../schema';

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube (16:9)',
  youtube_shorts: 'YouTube Shorts (9:16)',
  instagram_reels: 'Instagram Reels (9:16)',
  tiktok: 'TikTok (9:16)',
  facebook: 'Facebook (1:1)',
  linkedin: 'LinkedIn (16:9)',
  pinterest: 'Pinterest (9:16)',
  snapchat: 'Snapchat (9:16)',
  x: 'X (16:9)',
};

export const CreateExportHubArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateExportHubPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>([
    'youtube',
    'youtube_shorts',
    'instagram_reels',
    'tiktok',
  ]);
  const [cropStrategy, setCropStrategy] = useState<'smart_center' | 'scale_pad'>('smart_center');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const togglePlatform = (p: string) => {
    setSelectedPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  };

  const runAct = async (key: string, actionId: string, params: Record<string, any>) => {
    setBusyKey(key);
    setErrorMsg(null);
    try {
      await onAction(actionId, params);
    } catch (err: any) {
      setErrorMsg(String(err?.message || 'Platform export failed.'));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Share2 size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="create-export-hub-artifact"
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={`9 versioned platform specs · ${payload.exports.length} variant(s) generated · Non-stretched aspect adaptation & safe-zone QA`}
      headerBadges={
        <>
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
              payload.hasVerifiedRender
                ? 'border-emerald-500/40 text-emerald-400'
                : 'border-amber-500/40 text-amber-300'
            }`}
          >
            {payload.hasVerifiedRender ? 'VERIFIED MASTER READY' : 'RENDER OR SOURCE REQUIRED'}
          </span>
          <span className="rounded-full border border-[var(--cc-border)] px-2 py-0.5 font-mono text-[10px] text-[var(--cc-muted)]">
            {payload.exports.length} export(s)
          </span>
        </>
      }
    >
      {() => (
        <div className="space-y-3 text-xs">
          {/* Controls Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)]">
              <ShieldCheck size={13} style={{ color: 'var(--cc-accent)' }} />
              <span>Crop preserves original aspect ratio without stretching</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={cropStrategy}
                onChange={(e) => setCropStrategy(e.target.value === 'scale_pad' ? 'scale_pad' : 'smart_center')}
                className="rounded border border-[var(--cc-border)] bg-[var(--cc-input)] px-2 py-1 text-[10.5px] text-[var(--cc-text)]"
              >
                <option value="smart_center">Smart Center Crop (Fill)</option>
                <option value="scale_pad">Scale + Pad (No Crop)</option>
              </select>
              {payload.projectId ? (
                <button
                  type="button"
                  disabled={selectedPlatforms.length === 0 || busyKey !== null}
                  onClick={() =>
                    void runAct('batch', 'create_export_batch', {
                      projectId: payload.projectId,
                      platformsCsv: selectedPlatforms.join(','),
                      cropStrategy,
                      timelineRevisionId: payload.timelineRevisionId ?? null,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-control bg-[var(--cc-accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-45 cursor-pointer"
                >
                  {busyKey === 'batch' ? <Loader2 size={11} className="animate-spin" /> : <Share2 size={11} />}
                  <span>Batch Export ({selectedPlatforms.length})</span>
                </button>
              ) : null}
            </div>
          </div>

          {errorMsg ? (
            <div className="rounded-[8px] border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
              {errorMsg}
            </div>
          ) : null}

          {/* 9-Platform Versioned Profiles + Safe Zones */}
          <div className="grid gap-1.5 sm:grid-cols-3">
            {payload.platforms.map((p) => {
              const active = selectedPlatforms.includes(p.platform);
              return (
                <div
                  key={p.platform}
                  className={`rounded-[8px] border p-2 transition ${
                    active
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/10'
                      : 'border-[var(--cc-border)] bg-[var(--cc-card)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => togglePlatform(p.platform)}
                      className="flex flex-1 items-center gap-1.5 text-left font-semibold text-[11px] text-[var(--cc-text)] cursor-pointer"
                    >
                      <span
                        className={`inline-flex h-3.5 w-3.5 items-center justify-center rounded border ${
                          active
                            ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)] text-white'
                            : 'border-[var(--cc-border)]'
                        }`}
                      >
                        {active ? <Check size={9.5} /> : null}
                      </span>
                      <span className="truncate">{PLATFORM_NAMES[p.platform] || p.platform}</span>
                    </button>
                    {payload.projectId ? (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runAct(`exp-${p.platform}`, 'create_export_platform', {
                            projectId: payload.projectId,
                            platform: p.platform,
                            cropStrategy,
                            timelineRevisionId: payload.timelineRevisionId ?? null,
                          })
                        }
                        className="rounded border border-[var(--cc-border)] bg-[var(--cc-panel)] px-1.5 py-0.5 text-[10px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer disabled:opacity-45"
                      >
                        Export
                      </button>
                    ) : null}
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-[var(--cc-muted)]">
                    {p.resolution} · max {p.maxDurationSec}s · v{p.configVersion}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[var(--cc-muted)]">
                    Safe T{p.titleSafeZone.topPct}% B{p.titleSafeZone.bottomPct}% · Cap {p.captionPlacement.anchor}
                  </div>
                </div>
              );
            })}
          </div>

          {previewUrl ? (
            <div className="overflow-hidden rounded-[9px] border border-[var(--cc-border)] bg-black/75 p-2">
              <video key={previewUrl} src={previewUrl} controls playsInline className="mx-auto max-h-64 w-auto rounded-[6px]" />
            </div>
          ) : null}

          {/* Export Variants History */}
          <div className="space-y-1.5 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2.5">
            <div className="text-[11px] font-medium text-[var(--cc-text)]">
              Export History ({payload.exports.length})
            </div>
            {payload.exports.length === 0 ? (
              <div className="rounded border border-dashed border-[var(--cc-border)] px-3 py-2 text-[10.5px] text-[var(--cc-muted)]">
                No exports created yet. Render a master video first, then select target platforms above.
              </div>
            ) : (
              payload.exports.map((ex) => {
                const href = ex.downloadUrl || ex.streamUrl || null;
                return (
                  <div
                    key={ex.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[7px] border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1.5 text-[10.5px]"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] uppercase ${
                          ex.status === 'completed'
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : ex.status === 'failed'
                              ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                              : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {ex.status}
                      </span>
                      <span className="font-semibold text-[var(--cc-text)]">
                        {PLATFORM_NAMES[ex.platform] || ex.platform}
                      </span>
                      <span className="font-mono text-[var(--cc-muted)]">
                        {ex.resolution} · {ex.cropStrategy}
                      </span>
                      {ex.qaPassed !== null && ex.qaPassed !== undefined ? (
                        <span className={`font-mono text-[9.5px] ${ex.qaPassed ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {ex.qaPassed ? 'QA PASS' : 'QA FAIL'}
                        </span>
                      ) : null}
                      {ex.outputChecksum ? (
                        <span className="font-mono text-[9.5px] text-[var(--cc-muted)]">
                          sha256:{ex.outputChecksum.slice(0, 10)}
                        </span>
                      ) : null}
                      {ex.errorMessage ? <span className="text-rose-300">· {ex.errorMessage}</span> : null}
                    </div>
                    {href ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewUrl((p) => (p === (ex.streamUrl || href) ? null : ex.streamUrl || href))}
                          className="inline-flex items-center gap-1 rounded border border-[var(--cc-border)] bg-[var(--cc-panel)] px-2 py-0.5 text-[10px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                        >
                          <Play size={10} />
                          <span>Preview</span>
                        </button>
                        <a
                          href={href}
                          className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-200 hover:bg-emerald-500/25"
                        >
                          <Download size={10} />
                          <span>Download</span>
                        </a>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
            <div className="text-[10px] text-[var(--cc-muted)]">{payload.note}</div>
          </div>
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
