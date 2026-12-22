import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Film,
  Layers,
  Lock,
  Magnet,
  Mic,
  Music,
  Redo2,
  Sliders,
  Sparkles,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { WorkspaceSelectionContext } from '../../types';
import type { CreateWorkspaceController } from './useCreateWorkspace';
import type { EditWorkspaceController } from './useEditWorkspace';
import {
  decodeAudioPeaks,
  type NormalizedClip,
  type NormalizedTimelineData,
  type TimelineTrackCategory,
} from './timelineAdapter';

const LABEL_COL_W = 164;

function categoryMeta(cat: TimelineTrackCategory): {
  badgeColor: string;
  chipBorder: string;
  chipBg: string;
  icon: React.ReactNode;
} {
  switch (cat) {
    case 'video':
      return {
        badgeColor: '#D97757',
        chipBorder: 'border-[var(--cc-accent)]/55',
        chipBg: 'bg-[var(--cc-accent)]/15',
        icon: <Film size={11} style={{ color: 'var(--cc-accent)' }} />,
      };
    case 'voiceover':
      return {
        badgeColor: '#10B981',
        chipBorder: 'border-emerald-500/45',
        chipBg: 'bg-emerald-500/12',
        icon: <Mic size={11} className="text-emerald-400" />,
      };
    case 'music':
      return {
        badgeColor: '#6366F1',
        chipBorder: 'border-indigo-500/45',
        chipBg: 'bg-indigo-500/12',
        icon: <Music size={11} className="text-indigo-400" />,
      };
    case 'audio':
      return {
        badgeColor: '#0EA5E9',
        chipBorder: 'border-sky-500/45',
        chipBg: 'bg-sky-500/12',
        icon: <Volume2 size={11} className="text-sky-400" />,
      };
    case 'text':
      return {
        badgeColor: '#F59E0B',
        chipBorder: 'border-amber-500/45',
        chipBg: 'bg-amber-500/12',
        icon: <Type size={11} className="text-amber-400" />,
      };
    case 'transitions':
      return {
        badgeColor: '#14B8A6',
        chipBorder: 'border-teal-500/45',
        chipBg: 'bg-teal-500/12',
        icon: <Sparkles size={11} className="text-teal-400" />,
      };
    case 'effects':
    default:
      return {
        badgeColor: '#A855F7',
        chipBorder: 'border-purple-500/45',
        chipBg: 'bg-purple-500/12',
        icon: <Wand2 size={11} className="text-purple-400" />,
      };
  }
}

const RealAudioWaveformStrip: React.FC<{ audioUrl?: string | null }> = ({ audioUrl }) => {
  const [peaks, setPeaks] = useState<number[] | null>(null);

  useEffect(() => {
    if (!audioUrl) {
      setPeaks(null);
      return;
    }
    const ctrl = new AbortController();
    void decodeAudioPeaks(audioUrl, 36, ctrl.signal).then((decoded) => {
      if (!ctrl.signal.aborted) setPeaks(decoded);
    });
    return () => ctrl.abort();
  }, [audioUrl]);

  if (!peaks || peaks.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      data-testid="timeline-real-waveform"
      className="flex items-end gap-px h-3 mt-0.5 opacity-75 overflow-hidden"
    >
      {peaks.map((amp, idx) => (
        <span
          key={idx}
          className="w-[2px] rounded-full bg-current shrink-0"
          style={{ height: `${Math.max(15, Math.round(amp * 100))}%` }}
        />
      ))}
    </div>
  );
};

export interface MultiTrackTimelineProps {
  timelineData: NormalizedTimelineData;
  playheadSec: number;
  onSeek: (nextSec: number) => void;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  onSelectStage?: (stageId: string) => void;
}

export const MultiTrackTimeline: React.FC<MultiTrackTimelineProps> = ({
  timelineData,
  playheadSec,
  onSeek,
  selectionContext,
  onChangeSelectionContext,
  createController,
  editController,
  onSelectStage,
}) => {
  const [zoomPxPerSec, setZoomPxPerSec] = useState(56);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [hiddenTracks, setHiddenTracks] = useState<Record<string, boolean>>({});
  const [createPatchInput, setCreatePatchInput] = useState('');

  const rulerRef = useRef<HTMLDivElement>(null);
  const scrubbingRef = useRef(false);

  const totalDur = Math.max(1, timelineData.totalDurationSec);
  const laneWidthPx = Math.max(420, Math.ceil(totalDur * zoomPxPerSec) + 40);

  const clipBoundaries = useMemo(() => {
    const pts = new Set<number>([0, totalDur]);
    for (const trk of timelineData.tracks) {
      for (const clp of trk.clips) {
        pts.add(clp.startSec);
        pts.add(clp.endSec);
      }
    }
    return Array.from(pts).sort((a, b) => a - b);
  }, [timelineData.tracks, totalDur]);

  const snapTime = (rawSec: number): number => {
    const clamped = Math.max(0, Math.min(totalDur, rawSec));
    if (!snapEnabled) return Number(clamped.toFixed(2));
    for (const edge of clipBoundaries) {
      if (Math.abs(clamped - edge) <= 0.18) return Number(edge.toFixed(2));
    }
    return Number((Math.round(clamped * 2) / 2).toFixed(2));
  };

  const clientXToTime = (clientX: number): number => {
    if (!rulerRef.current) return 0;
    const rect = rulerRef.current.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    return snapTime(x / zoomPxPerSec);
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!scrubbingRef.current) return;
      onSeek(clientXToTime(e.clientX));
    };
    const onUp = () => {
      scrubbingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  });

  const rulerStepSec = zoomPxPerSec >= 90 ? 1 : zoomPxPerSec >= 45 ? 2 : 5;
  const ticks: number[] = [];
  for (let t = 0; t <= Math.ceil(totalDur); t += rulerStepSec) {
    ticks.push(t);
  }

  const allClips = useMemo(
    () => timelineData.tracks.flatMap((t) => t.clips),
    [timelineData.tracks],
  );
  const inspectedClip: NormalizedClip | null = useMemo(() => {
    const id = selectionContext?.inspectedClipId || selectionContext?.clipIds?.[0];
    if (!id) return null;
    return allClips.find((c) => c.id === id) || null;
  }, [allClips, selectionContext?.clipIds, selectionContext?.inspectedClipId]);

  const handleSelectClip = (clip: NormalizedClip) => {
    const prevIds = selectionContext?.clipIds || [];
    const already = prevIds.length === 1 && prevIds[0] === clip.id;
    if (already) {
      onChangeSelectionContext?.(null);
      return;
    }
    onChangeSelectionContext?.({
      clipIds: [clip.id],
      inspectedClipId: clip.id,
      timeRangeSec: { start: Number(clip.startSec.toFixed(2)), end: Number(clip.endSec.toFixed(2)) },
      timelineId: timelineData.timelineId ?? null,
      sourceLabel: `${clip.label} (${(clip.endSec - clip.startSec).toFixed(1)}s)`,
    });
    onSeek(clip.startSec);
  };

  const totalClips = allClips.length;

  return (
    <div
      data-testid="multi-track-timeline"
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--cc-page)] text-[var(--cc-text)]"
    >
      {/* Timeline Toolbar: Summary, Zoom, Snap, Undo/Redo or Initialize */}
      <div className="px-3 py-1.5 claude-hairline-b bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 shrink-0 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <Layers size={12.5} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />
          <span className="text-[11px] font-semibold truncate">Multi-Track Timeline</span>
          <span className="font-mono text-[10px] text-[var(--cc-muted)]">
            {timelineData.tracks.length} tracks · {totalClips} clips · {Math.floor(totalDur / 60).toString().padStart(2, '0')}:{Math.floor(totalDur % 60).toString().padStart(2, '0')}:{Math.floor(((totalDur % 1) * 30)).toString().padStart(2, '0')} @30fps
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {timelineData.canInitializeTimeline && createController && (
            <button
              type="button"
              data-testid="timeline-initialize-btn"
              disabled={createController.busyAction !== null}
              onClick={() => void createController.initializeTimeline()}
              className="cc-btn-accent px-2.5 py-0.5 rounded-control text-[10.5px] cursor-pointer disabled:opacity-45"
            >
              Initialize Timeline
            </button>
          )}

          {timelineData.mode === 'create' && timelineData.hasRealTimelineRecord && createController && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                data-testid="create-timeline-undo-btn"
                disabled={createController.busyAction !== null || !createController.timelinesData?.activeCursor?.canUndo}
                onClick={() => void createController.undoTimeline()}
                title="Undo Create timeline revision"
                className="px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] inline-flex items-center gap-1 hover:border-[var(--cc-border-strong)] cursor-pointer disabled:opacity-40"
              >
                <Undo2 size={10.5} />
                <span>Undo</span>
              </button>
              <button
                type="button"
                data-testid="create-timeline-redo-btn"
                disabled={createController.busyAction !== null || !createController.timelinesData?.activeCursor?.canRedo}
                onClick={() => void createController.redoTimeline()}
                title="Redo Create timeline revision"
                className="px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] inline-flex items-center gap-1 hover:border-[var(--cc-border-strong)] cursor-pointer disabled:opacity-40"
              >
                <Redo2 size={10.5} />
                <span>Redo</span>
              </button>
            </div>
          )}

          {timelineData.mode === 'edit' && timelineData.hasRealTimelineRecord && editController && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={editController.busyAction !== null}
                onClick={() => void editController.undoTimeline()}
                title="Undo timeline revision"
                className="px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] inline-flex items-center gap-1 hover:border-[var(--cc-border-strong)] cursor-pointer disabled:opacity-40"
              >
                <Undo2 size={10.5} />
                <span>Undo</span>
              </button>
              <button
                type="button"
                disabled={editController.busyAction !== null}
                onClick={() => void editController.redoTimeline()}
                title="Redo timeline revision"
                className="px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] inline-flex items-center gap-1 hover:border-[var(--cc-border-strong)] cursor-pointer disabled:opacity-40"
              >
                <Redo2 size={10.5} />
                <span>Redo</span>
              </button>
            </div>
          )}

          {/* Snap Toggle */}
          <button
            type="button"
            data-testid="timeline-snap-toggle"
            aria-pressed={snapEnabled}
            onClick={() => setSnapEnabled((s) => !s)}
            title="Toggle timeline snapping to ticks and clip edges"
            className={`px-2 py-0.5 rounded-control border text-[10.5px] font-mono inline-flex items-center gap-1 cursor-pointer ${
              snapEnabled
                ? 'border-[var(--cc-accent)]/55 bg-[var(--cc-accent)]/12 text-[var(--cc-text)]'
                : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]'
            }`}
          >
            <Magnet size={10.5} style={snapEnabled ? { color: 'var(--cc-accent)' } : undefined} />
            <span>Snap</span>
          </button>

          {/* Zoom Controls */}
          <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)]">
            <button
              type="button"
              data-testid="timeline-zoom-out-btn"
              onClick={() => setZoomPxPerSec((z) => Math.max(24, z - 16))}
              aria-label="Zoom out timeline"
              className="text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              <ZoomOut size={11.5} />
            </button>
            <span className="font-mono text-[10px] text-[var(--cc-muted)] w-10 text-center">
              {Math.round((zoomPxPerSec / 56) * 100)}%
            </span>
            <button
              type="button"
              data-testid="timeline-zoom-in-btn"
              onClick={() => setZoomPxPerSec((z) => Math.min(160, z + 16))}
              aria-label="Zoom in timeline"
              className="text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              <ZoomIn size={11.5} />
            </button>
          </div>
        </div>
      </div>

      {/* Horizontally & Vertically Scrollable Track Matrix with Sticky Left Labels + Sticky Time Ruler */}
      {timelineData.tracks.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-4 text-center text-[11px] text-[var(--cc-muted)] space-y-2">
          <div>
            No timeline tracks populated yet.
            {timelineData.canInitializeTimeline
              ? ' Click "Initialize Timeline" above to build multi-track scenes from your storyboard.'
              : ''}
          </div>
          {onSelectStage && !timelineData.canInitializeTimeline && (
            <button
              type="button"
              onClick={() =>
                onSelectStage(
                  timelineData.mode === 'edit'
                    ? 'storyboard'
                    : timelineData.mode === 'reverse_engineering'
                      ? 'create'
                      : 'storyboard',
                )
              }
              className="px-2.5 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
            >
              Open Storyboard Stage
            </button>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-auto claude-scroll relative">
          <div style={{ width: LABEL_COL_W + laneWidthPx }} className="min-w-full relative">
            {/* Sticky Time Ruler Row */}
            <div className="sticky top-0 z-20 flex h-7 bg-[var(--cc-sidebar)] claude-hairline-b">
              <div
                style={{ width: LABEL_COL_W }}
                className="sticky left-0 z-30 shrink-0 px-2.5 flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)] bg-[var(--cc-sidebar)] claude-hairline-r"
              >
                <span>Track</span>
                <span>Vis / Mute</span>
              </div>
              <div
                ref={rulerRef}
                data-testid="timeline-ruler"
                onMouseDown={(e) => {
                  scrubbingRef.current = true;
                  onSeek(clientXToTime(e.clientX));
                }}
                className="relative flex-1 cursor-ew-resize select-none"
              >
                {ticks.map((sec) => (
                  <div
                    key={sec}
                    style={{ left: sec * zoomPxPerSec }}
                    className="absolute top-0 bottom-0 flex flex-col justify-between pointer-events-none"
                  >
                    <span className="text-[9.5px] font-mono text-[var(--cc-muted)] pl-1 pt-0.5">
                      {sec}s
                    </span>
                    <span className="w-px h-2 bg-[var(--cc-border-strong)]" />
                  </div>
                ))}
              </div>
            </div>

            {/* Track Lanes */}
            {timelineData.tracks.map((trk) => {
              const meta = categoryMeta(trk.category);
              const isHidden = Boolean(hiddenTracks[trk.id]);
              return (
                <div
                  key={trk.id}
                  data-testid={`timeline-track-${trk.id}`}
                  className="flex h-12 border-b border-[var(--cc-border)]/70"
                >
                  {/* Sticky Track Label Column */}
                  <div
                    style={{ width: LABEL_COL_W }}
                    className="sticky left-0 z-10 shrink-0 px-2 flex items-center justify-between gap-1.5 bg-[var(--cc-sidebar)] claude-hairline-r"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-1.5 h-5 rounded-full shrink-0"
                        style={{ backgroundColor: meta.badgeColor }}
                      />
                      <span className="shrink-0">{meta.icon}</span>
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-[var(--cc-text)] truncate" title={trk.name}>
                          {trk.name}
                        </div>
                        <div className="text-[9px] font-mono uppercase text-[var(--cc-muted)] truncate">
                          {trk.category}
                          {!trk.isEditable ? ' · RO' : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      {!trk.isEditable && (
                        <span title={trk.readOnlyReason || 'Read-only preview track'} className="text-[var(--cc-muted)]">
                          <Lock size={10} />
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setHiddenTracks((prev) => ({ ...prev, [trk.id]: !prev[trk.id] }))
                        }
                        title={isHidden ? 'Show track clips' : 'Hide track clips'}
                        aria-label={isHidden ? `Show ${trk.name}` : `Hide ${trk.name}`}
                        className="p-0.5 rounded-xs text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                      >
                        {isHidden ? <EyeOff size={11} /> : <Eye size={11} />}
                      </button>
                      {trk.canToggleMute && createController && (
                        <button
                          type="button"
                          onClick={() =>
                            void createController.toggleTimelineTrackMute(trk.id, !trk.isMuted)
                          }
                          title={trk.isMuted ? 'Unmute track' : 'Mute track'}
                          aria-label={trk.isMuted ? `Unmute ${trk.name}` : `Mute ${trk.name}`}
                          className={`p-0.5 rounded-xs cursor-pointer ${
                            trk.isMuted ? 'text-rose-400' : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                          }`}
                        >
                          {trk.isMuted ? <VolumeX size={11} /> : <Volume2 size={11} />}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Scrollable Clip Track Lane */}
                  <div
                    onMouseDown={(e) => {
                      if (e.target === e.currentTarget && rulerRef.current) {
                        onSeek(clientXToTime(e.clientX));
                      }
                    }}
                    className={`relative flex-1 bg-[var(--cc-page)] transition-opacity ${
                      isHidden || trk.isMuted ? 'opacity-35' : 'opacity-100'
                    }`}
                  >
                    {trk.clips.map((clip) => {
                      const leftPx = Math.max(0, clip.startSec * zoomPxPerSec);
                      const widthPx = Math.max(36, (clip.endSec - clip.startSec) * zoomPxPerSec);
                      const isSelected = Boolean(selectionContext?.clipIds?.includes(clip.id));
                      const showAudioWave =
                        clip.category === 'audio' || clip.category === 'voiceover' || clip.category === 'music';

                      return (
                        <button
                          key={clip.id}
                          type="button"
                          data-testid={`timeline-clip-${clip.id}`}
                          onClick={() => handleSelectClip(clip)}
                          style={{ left: leftPx, width: widthPx }}
                          title={`${clip.label} · ${clip.startSec.toFixed(1)}s–${clip.endSec.toFixed(1)}s`}
                          className={`absolute top-1.5 bottom-1.5 px-2 py-0.5 rounded-sm border text-left overflow-hidden flex flex-col justify-center cursor-pointer transition-all ${
                            isSelected
                              ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] ring-1 ring-[var(--cc-accent)]/60 z-10'
                              : `${meta.chipBorder} ${meta.chipBg} text-[var(--cc-text)] hover:brightness-110`
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] font-mono leading-tight">
                            <span className="truncate font-semibold">{clip.label}</span>
                            <span className="opacity-70 shrink-0">
                              {(clip.endSec - clip.startSec).toFixed(1)}s
                            </span>
                          </div>
                          {showAudioWave && <RealAudioWaveformStrip audioUrl={clip.audioUrl} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            {/* Continuous Synchronized Playhead */}
            <div
              aria-hidden="true"
              data-testid="timeline-playhead-line"
              style={{
                left: LABEL_COL_W + Math.min(totalDur, Math.max(0, playheadSec)) * zoomPxPerSec,
                backgroundColor: 'var(--cc-accent)',
              }}
              className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] z-30"
            >
              <span
                style={{ backgroundColor: 'var(--cc-accent)' }}
                className="block w-2.5 h-2.5 -ml-[4px] rotate-45 rounded-[1px]"
              />
            </div>
          </div>
        </div>
      )}

      {/* Selected Clip Property Inspector / Create Patch Bar */}
      {(inspectedClip || (timelineData.mode === 'create' && timelineData.hasRealTimelineRecord && createController)) && (
        <div className="px-3 py-1.5 claude-hairline-t bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 shrink-0 flex-wrap text-[11px]">
          {inspectedClip ? (
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <Sliders size={11.5} style={{ color: 'var(--cc-accent)' }} />
              <span className="font-semibold truncate max-w-[180px]">{inspectedClip.label}</span>
              <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                {inspectedClip.startSec.toFixed(2)}s – {inspectedClip.endSec.toFixed(2)}s (
                {(inspectedClip.endSec - inspectedClip.startSec).toFixed(2)}s)
              </span>
              {timelineData.mode === 'create' && timelineData.hasRealTimelineRecord && timelineData.timelineId && createController && (inspectedClip.endSec - inspectedClip.startSec) >= 0.4 && (
                <button
                  type="button"
                  disabled={createController.busyAction !== null}
                  onClick={() => {
                    const splitMs = Math.round(
                      playheadSec > inspectedClip.startSec + 0.18 && playheadSec < inspectedClip.endSec - 0.18
                        ? playheadSec * 1000
                        : ((inspectedClip.startSec + inspectedClip.endSec) / 2) * 1000,
                    );
                    void createController.mutateTimelineOperations(
                      timelineData.timelineId!,
                      [{ op: 'split_clip', clipId: inspectedClip.id, splitMs }],
                      `Split "${inspectedClip.label}"`,
                    );
                  }}
                  className="px-2 py-0.5 rounded border border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/12 text-[10px] cursor-pointer"
                >
                  Split Clip
                </button>
              )}
              {timelineData.mode === 'edit' && onSelectStage && (
                <button
                  type="button"
                  onClick={() => onSelectStage('timeline')}
                  className="px-2 py-0.5 rounded border border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/12 text-[10px] cursor-pointer"
                >
                  Open in Scene Inspector
                </button>
              )}
              {timelineData.mode === 'reverse_engineering' && onSelectStage && (
                <button
                  type="button"
                  onClick={() => onSelectStage('scenes')}
                  className="px-2 py-0.5 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10px] cursor-pointer"
                >
                  Edit in Sources &amp; AST
                </button>
              )}
              <button
                type="button"
                onClick={() => onChangeSelectionContext?.(null)}
                className="text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] underline cursor-pointer"
              >
                Clear
              </button>
            </div>
          ) : (
            <span className="text-[10.5px] text-[var(--cc-muted)]">
              Click any clip to target edits in the Left Composer or propose a timeline patch.
            </span>
          )}

          {timelineData.mode === 'create' && timelineData.hasRealTimelineRecord && createController && (
            <div className="flex items-center gap-1.5 flex-1 justify-end min-w-[240px] max-w-md">
              <input
                type="text"
                value={createPatchInput}
                onChange={(e) => setCreatePatchInput(e.target.value)}
                placeholder="Propose timeline adjustment (e.g. warmer colors, lower music)..."
                className="flex-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11px]"
              />
              <button
                type="button"
                disabled={!createPatchInput.trim() || createController.busyAction !== null}
                onClick={() => {
                  const val = createPatchInput.trim();
                  setCreatePatchInput('');
                  void createController.patchTimeline(val, selectionContext?.clipIds);
                }}
                className="cc-btn-accent px-2.5 py-1 rounded-control text-[10.5px] disabled:opacity-40 cursor-pointer shrink-0"
              >
                Apply Revision
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
