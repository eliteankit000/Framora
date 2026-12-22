import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Film,
  FileText,
  Loader2,
  ScanSearch,
  Star,
  Volume2,
} from 'lucide-react';
import type { FootageAnalysisPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

const FRAMING_OPTIONS = [
  { value: 'extreme_wide', label: 'Extreme wide' },
  { value: 'wide', label: 'Wide' },
  { value: 'medium', label: 'Medium' },
  { value: 'medium_close_up', label: 'Medium close-up' },
  { value: 'close_up', label: 'Close-up' },
  { value: 'detail', label: 'Detail' },
  { value: 'product_shot', label: 'Product shot' },
  { value: 'establishing', label: 'Establishing' },
  { value: 'reaction', label: 'Reaction' },
  { value: 'movement', label: 'Movement' },
  { value: 'still', label: 'Still graphic' },
];

const KIND_OPTIONS = [
  { value: 'scene', label: 'Scene' },
  { value: 'broll_candidate', label: 'B-roll candidate' },
  { value: 'silence', label: 'Silence / Pause' },
  { value: 'black_frame_issue', label: 'Black frames' },
  { value: 'shot', label: 'Still / Audio shot' },
];

function formatRange(startSec: number, endSec: number): string {
  return `${startSec.toFixed(1)}s–${endSec.toFixed(1)}s`;
}

export function formatFootageAnalysisCopy(payload: FootageAnalysisPayload, title: string): string {
  const lines = [
    `# ${title}`,
    `Inspected: ${payload.inspectedAssetsCount}/${payload.totalAssetsCount} · Segments: ${payload.totalSegmentsCount} · Transcripts ready: ${payload.transcriptsReadyCount}`,
  ];
  for (const asset of payload.assets) {
    lines.push(
      `- ${asset.originalName} (${asset.mediaRole}): ${asset.width || '?'}x${asset.height || '?'} @ ${asset.fps || '?'}fps · ${asset.integratedLufs ?? '—'} LUFS · silences=${asset.silenceCount} freezes=${asset.freezeCount} black=${asset.blackFrameCount}`,
    );
    for (const seg of asset.segments) {
      lines.push(
        `  * [${formatRange(seg.startSec, seg.endSec)}] ${seg.cameraFraming} / ${seg.segmentKind}${seg.isBestTake ? ' [BEST]' : ''} (${Math.round(seg.qualityScore * 100)}%): ${seg.visualSummary}`,
      );
    }
  }
  return lines.join('\n');
}

export const FootageAnalysisArtifactView: React.FC<
  GenerativeArtifactViewProps<FootageAnalysisPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [transcriptEditorAssetId, setTranscriptEditorAssetId] = useState<string | null>(null);
  const [transcriptDraft, setTranscriptDraft] = useState<string>('');

  const runBusy = async (key: string, fn: () => Promise<void> | void) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<ScanSearch size={14} style={{ color: 'var(--cc-accent)' }} />}
      copyText={formatFootageAnalysisCopy(payload, artifact.title)}
      showExpand
      testId="edit-footage-analysis-artifact"
      summaryLine={`${payload.inspectedAssetsCount}/${payload.totalAssetsCount} inspected · ${payload.totalSegmentsCount} segments indexed · ${payload.transcriptsReadyCount} transcript(s)`}
      headerBadges={
        <>
          <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px] text-[var(--cc-muted)]">
            {payload.totalSegmentsCount} shots
          </span>
          <span
            className={`px-2 py-0.5 rounded-full border font-mono text-[10px] ${
              payload.transcriptsReadyCount > 0
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
            }`}
          >
            {payload.transcriptsReadyCount > 0 ? `${payload.transcriptsReadyCount} transcript(s)` : 'Transcript needed'}
          </span>
        </>
      }
    >
      {() => (
      <div className="p-3 space-y-3">
        {payload.assets.map((asset) => {
          const isOpenTranscriptForm = transcriptEditorAssetId === asset.assetId;
          const hasIssues = asset.freezeCount > 0 || asset.blackFrameCount > 0 || asset.clippingDetected;
          return (
            <div
              key={asset.mediaId}
              data-testid={`footage-analysis-asset-${asset.mediaId}`}
              className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-2.5 space-y-2.5"
            >
              {/* Asset Telemetry Header */}
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <Film size={12} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />
                    <span className="text-[12px] font-semibold text-[var(--cc-text)] truncate max-w-[260px]">
                      {asset.originalName}
                    </span>
                    <span className="px-1.5 py-0.2 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[9.5px] text-[var(--cc-muted)]">
                      {asset.mediaRole.replace(/_/g, ' ')}
                    </span>
                    {hasIssues && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full border border-amber-500/40 bg-amber-500/10 font-mono text-[9.5px] text-amber-300">
                        <AlertTriangle size={9} />
                        QC alert
                      </span>
                    )}
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--cc-muted)] flex flex-wrap gap-x-2 gap-y-0.5">
                    <span>{asset.width && asset.height ? `${asset.width}x${asset.height}` : 'Dimensions pending'}</span>
                    {asset.fps ? <span>{asset.fps} fps</span> : null}
                    {asset.durationSec ? <span>{asset.durationSec.toFixed(1)}s</span> : null}
                    {asset.videoCodec ? <span>{asset.videoCodec}</span> : null}
                    {asset.audioCodec ? <span>audio: {asset.audioCodec}</span> : null}
                    {asset.cameraType ? <span>{asset.cameraType}</span> : null}
                    {asset.lightingQuality ? <span>light: {asset.lightingQuality}</span> : null}
                  </div>
                </div>

                {/* Audio & Frame Defect Chips */}
                <div className="flex items-center gap-1.5 flex-wrap font-mono text-[10px] shrink-0">
                  {typeof asset.integratedLufs === 'number' && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)]">
                      <Volume2 size={10} />
                      {asset.integratedLufs.toFixed(1)} LUFS
                    </span>
                  )}
                  <span className="px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]">
                    Silences: {asset.silenceCount} · Freezes: {asset.freezeCount} · Black: {asset.blackFrameCount}
                  </span>
                  {typeof asset.sharpnessScore === 'number' && (
                    <span className="px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]">
                      Sharpness {Math.round(asset.sharpnessScore * 100)}%
                    </span>
                  )}
                </div>
              </div>

              {/* Real Extracted Thumbnail Filmstrip */}
              {asset.thumbnailUrls.length > 0 && (
                <div className="flex items-center gap-2 overflow-x-auto pb-1 claude-scroll">
                  {asset.thumbnailUrls.map((url, idx) => (
                    <img
                      key={url}
                      src={url}
                      alt={`${asset.originalName} frame ${idx + 1}`}
                      loading="lazy"
                      className="h-16 w-auto rounded-sm border border-[var(--cc-border)] bg-black object-cover shrink-0"
                    />
                  ))}
                </div>
              )}

              {/* Speech Transcript & Caption Fallback */}
              <div className="rounded-sm border border-[var(--cc-border)]/80 bg-[var(--cc-card)] px-2.5 py-2 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--cc-text)]">
                    <FileText size={11} className="text-[var(--cc-muted)]" />
                    <span>Speech &amp; Captions Index</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border ${
                        asset.transcriptStatus === 'ready'
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      {asset.transcriptStatus}
                      {asset.transcriptProvider ? ` · ${asset.transcriptProvider}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid={`toggle-transcript-input-${asset.assetId}`}
                    onClick={() => {
                      if (isOpenTranscriptForm) {
                        setTranscriptEditorAssetId(null);
                      } else {
                        setTranscriptEditorAssetId(asset.assetId);
                        setTranscriptDraft(asset.transcriptExcerpt || '');
                      }
                    }}
                    className="px-2 py-0.5 min-h-[36px] sm:min-h-0 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60 cursor-pointer"
                  >
                    {asset.transcriptStatus === 'ready' ? 'Update Captions' : 'Add Transcript / SRT'}
                  </button>
                </div>

                {asset.transcriptStatus === 'ready' && asset.transcriptExcerpt ? (
                  <p className="text-[11px] text-[var(--cc-muted)] line-clamp-2 leading-snug">
                    &ldquo;{asset.transcriptExcerpt}&rdquo;
                  </p>
                ) : asset.transcriptBlockedReason ? (
                  <p className="text-[10.5px] text-amber-300/90 leading-snug">
                    {asset.transcriptBlockedReason}
                  </p>
                ) : null}

                {isOpenTranscriptForm && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = transcriptDraft.trim();
                      if (!clean) return;
                      const isCaptionTrack = clean.includes('-->') || /^WEBVTT/i.test(clean);
                      void runBusy(`tr:${asset.assetId}`, async () => {
                        await onAction?.('submit_edit_transcript', {
                          projectId: payload.projectId,
                          assetId: asset.assetId,
                          fullText: clean,
                          isCaptionTrack,
                        });
                        setTranscriptEditorAssetId(null);
                      });
                    }}
                    className="space-y-1.5 pt-1"
                  >
                    <textarea
                      value={transcriptDraft}
                      onChange={(e) => setTranscriptDraft(e.target.value)}
                      rows={3}
                      placeholder="Paste spoken dialogue text or SRT/WebVTT timestamps..."
                      className="w-full px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11.5px] text-[var(--cc-text)] placeholder-[var(--cc-muted)] focus:outline-none focus:border-[var(--cc-accent)]"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setTranscriptEditorAssetId(null)}
                        className="px-2 py-1 rounded-control text-[11px] border border-[var(--cc-border)] text-[var(--cc-muted)] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!transcriptDraft.trim() || busyKey === `tr:${asset.assetId}`}
                        className="px-2.5 py-1 rounded-control text-[11px] font-medium text-white cursor-pointer disabled:opacity-50"
                        style={{ backgroundColor: 'var(--cc-accent)' }}
                      >
                        {busyKey === `tr:${asset.assetId}` ? 'Saving...' : 'Index Transcript'}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Segments & Editable Shot Classification */}
              {asset.segments.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                    Detected Segments &amp; Take Rankings ({asset.segments.length})
                  </div>
                  <div className="space-y-1.5">
                    {asset.segments.map((seg) => (
                      <div
                        key={seg.id}
                        data-testid={`footage-segment-${seg.id}`}
                        className="rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[10.5px] font-semibold text-[var(--cc-text)]">
                              {formatRange(seg.startSec, seg.endSec)}
                            </span>
                            {seg.isBestTake && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]">
                                <Star size={9} fill="currentColor" />
                                Best Take
                              </span>
                            )}
                            <span className="font-mono text-[9.5px] text-[var(--cc-muted)]">
                              Q:{Math.round(seg.qualityScore * 100)}% · Conf:{Math.round(seg.confidence * 100)}%
                            </span>
                          </div>
                          <div className="text-[11px] text-[var(--cc-muted)] truncate">
                            {seg.visualSummary}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                          <select
                            aria-label={`Shot framing for segment ${seg.segmentIndex + 1}`}
                            value={seg.cameraFraming}
                            disabled={busyKey === `seg:${seg.id}`}
                            onChange={(e) => {
                              const cameraFraming = e.target.value;
                              void runBusy(`seg:${seg.id}`, () =>
                                onAction?.('reclassify_edit_segment', {
                                  projectId: payload.projectId,
                                  segmentId: seg.id,
                                  cameraFraming,
                                }),
                              );
                            }}
                            className="min-h-[30px] px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] font-mono text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                          >
                            {FRAMING_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                            {!FRAMING_OPTIONS.some((o) => o.value === seg.cameraFraming) && (
                              <option value={seg.cameraFraming}>{seg.cameraFraming}</option>
                            )}
                          </select>

                          <select
                            aria-label={`Segment kind for segment ${seg.segmentIndex + 1}`}
                            value={seg.segmentKind}
                            disabled={busyKey === `segkind:${seg.id}`}
                            onChange={(e) => {
                              const segmentKind = e.target.value;
                              void runBusy(`segkind:${seg.id}`, () =>
                                onAction?.('reclassify_edit_segment', {
                                  projectId: payload.projectId,
                                  segmentId: seg.id,
                                  segmentKind,
                                }),
                              );
                            }}
                            className="min-h-[30px] px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] font-mono text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                          >
                            {KIND_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                            {!KIND_OPTIONS.some((o) => o.value === seg.segmentKind) && (
                              <option value={seg.segmentKind}>{seg.segmentKind}</option>
                            )}
                          </select>

                          <button
                            type="button"
                            disabled={busyKey === `best:${seg.id}`}
                            aria-pressed={seg.isBestTake}
                            onClick={() =>
                              void runBusy(`best:${seg.id}`, () =>
                                onAction?.('reclassify_edit_segment', {
                                  projectId: payload.projectId,
                                  segmentId: seg.id,
                                  isBestTake: !seg.isBestTake,
                                }),
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 min-h-[36px] sm:min-h-[30px] rounded-control border text-[10.5px] cursor-pointer ${
                              seg.isBestTake
                                ? 'border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]'
                                : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                            }`}
                          >
                            <Star size={10} />
                            <span>{seg.isBestTake ? 'Best' : 'Mark Best'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void onAction?.('target_edit_segment', {
                                projectId: payload.projectId,
                                mediaId: asset.mediaId,
                                assetId: asset.assetId,
                                segmentId: seg.id,
                                originalName: asset.originalName,
                                startSec: seg.startSec,
                                endSec: seg.endSec,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 min-h-[36px] sm:min-h-[30px] rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60 cursor-pointer"
                            title="Target this time range inside Composer prompt box"
                          >
                            <Crosshair size={10} style={{ color: 'var(--cc-accent)' }} />
                            <span>Target</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {payload.actions && payload.actions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {payload.actions.map((act) => (
              <button
                key={`${act.actionId}-${act.label}`}
                type="button"
                disabled={Boolean(act.disabled) || busyKey === act.actionId}
                onClick={() => void runBusy(act.actionId, () => onAction?.(act.actionId, act.params))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[34px] rounded-control text-[12px] font-medium border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] cursor-pointer disabled:opacity-45"
              >
                {busyKey === act.actionId ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} style={{ color: 'var(--cc-accent)' }} />}
                <span>{act.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      )}
    </GenerativeArtifactFrame>
  );
};
