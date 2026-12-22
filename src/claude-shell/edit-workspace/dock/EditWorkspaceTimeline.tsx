import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, ZoomIn, ZoomOut, X } from 'lucide-react';
import type { AspectRatio } from '../../types';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import { buildTimelineForMode, type NormalizedClip, type NormalizedTrack } from '../../components/workspace/timelineAdapter';
import { EMPTY_SELECTION, type EditWorkspaceSelection } from '../types';

export interface EditWorkspaceTimelineProps {
  aspectRatio: AspectRatio;
  durationSec: number;
  editController: EditWorkspaceController;
  selection: EditWorkspaceSelection;
  playheadSec: number;
  onSeek: (sec: number) => void;
  onChangeSelection: (next: EditWorkspaceSelection) => void;
  filterCategories?: ReadonlyArray<NormalizedTrack['category']>;
  emptyTitle?: string;
  emptyHint?: string;
  savedScroll?: { top: number; left: number };
  onSaveScroll?: (pos: { top: number; left: number }) => void;
}

/**
 * Selection-only timeline for Edit Workspace.
 * Reads real project tracks via timelineAdapter.ts with sticky ruler, sticky label column,
 * compact 34px vertically-scrollable rows, and minimal scroll-into-view on selection change.
 * NEVER supports drag/trim/rearrange/keyframe mutation; edits happen solely through Composer Chat.
 */
export const EditWorkspaceTimeline: React.FC<EditWorkspaceTimelineProps> = ({
  aspectRatio,
  durationSec,
  editController,
  selection,
  playheadSec,
  onSeek,
  onChangeSelection,
  filterCategories,
  emptyTitle = 'No timeline tracks yet',
  emptyHint = 'Upload footage with + in the Composer, then ask FRAMORA to build the edit plan.',
  savedScroll,
  onSaveScroll,
}) => {
  const [zoomPxPerSec, setZoomPxPerSec] = useState(52);
  const [hiddenTrackIds, setHiddenTrackIds] = useState<Record<string, boolean>>({});
  const [anchorClipId, setAnchorClipId] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);

  // Restore saved scroll position once tracks render
  useEffect(() => {
    if (restoredRef.current) return;
    const el = scrollContainerRef.current;
    if (!el || !savedScroll) return;
    el.scrollTop = savedScroll.top;
    el.scrollLeft = savedScroll.left;
    restoredRef.current = true;
  }, [savedScroll]);

  const timelineData = useMemo(
    () =>
      buildTimelineForMode('edit', aspectRatio, durationSec, {
        editController,
      }),
    [aspectRatio, durationSec, editController],
  );

  const visibleTracks = useMemo(() => {
    const base = timelineData.tracks;
    if (!filterCategories || filterCategories.length === 0) return base;
    return base.filter((t) => filterCategories.includes(t.category));
  }, [timelineData.tracks, filterCategories]);

  const flatClips = useMemo(() => {
    const out: NormalizedClip[] = [];
    for (const trk of visibleTracks) {
      if (hiddenTrackIds[trk.id]) continue;
      for (const clp of trk.clips) {
        out.push(clp);
      }
    }
    return out;
  }, [visibleTracks, hiddenTrackIds]);

  const lockedIds = editController.lockedNodeIds || [];
  const lockedSet = useMemo(() => new Set(lockedIds), [lockedIds]);
  const activeRevisionId = editController.activeTimelineRev?.id || editController.activeStoryboardRev?.id || null;

  const sceneMarkers = useMemo(() => {
    const scenes = editController.storyboardHierarchy?.sequences?.flatMap((sq: any) => sq.scenes || []) || [];
    let cursor = 0;
    return scenes.map((sc: any, idx: number) => {
      const start = cursor;
      const dur = Math.max(0.5, Number(sc.durationSec || 0));
      cursor += dur;
      return { id: sc.id || `sc-${idx}`, label: sc.title || `S${idx + 1}`, startSec: start };
    });
  }, [editController.storyboardHierarchy]);

  const incompatibleMixedCategories = useMemo(() => {
    if (selection.clipIds.length < 2) return false;
    const cats = new Set<string>();
    for (const trk of timelineData.tracks) {
      for (const clp of trk.clips) {
        if (selection.clipIds.includes(clp.id)) cats.add(trk.category);
      }
    }
    return cats.size > 1;
  }, [selection.clipIds, timelineData.tracks]);

  const totalDur = Math.max(1, timelineData.totalDurationSec);
  const laneWidthPx = Math.max(360, Math.ceil(totalDur * zoomPxPerSec) + 24);
  const rulerTicks = useMemo(() => {
    const step = zoomPxPerSec >= 80 ? 1 : zoomPxPerSec >= 44 ? 2 : 5;
    const out: number[] = [];
    for (let t = 0; t <= Math.ceil(totalDur); t += step) out.push(t);
    return out;
  }, [totalDur, zoomPxPerSec]);

  // Minimally scroll newly selected clip into view inside the dock body only
  useEffect(() => {
    const firstId = selection.clipIds[0];
    const container = scrollContainerRef.current;
    if (!firstId || !container) return;
    const target = container.querySelector(`[data-testid="ew-clip-${CSS.escape(firstId)}"]`) as HTMLElement | null;
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selection.clipIds]);

  const buildSelectionFromClipIds = (ids: string[], label?: string): EditWorkspaceSelection => {
    const unique = Array.from(new Set(ids));
    if (unique.length === 0) return { ...EMPTY_SELECTION };
    const matchedLocks = unique.filter((id) => lockedSet.has(id));
    const firstClip = flatClips.find((c) => c.id === unique[0]);
    return {
      type: unique.length === 1 ? 'clip' : 'mixed',
      elementIds: unique,
      clipIds: unique,
      sceneIds: [],
      trackIds: [],
      timeRanges: firstClip ? [{ start: firstClip.startSec, end: firstClip.endSec }] : [],
      locked: matchedLocks.length > 0,
      lockedIds: matchedLocks,
      sourceLabel: label || (unique.length === 1 ? `${firstClip?.label || unique[0]}` : `${unique.length} clips`),
      boundRevisionId: activeRevisionId,
    };
  };

  const handleSelectClip = (clp: NormalizedClip, e: React.MouseEvent | React.KeyboardEvent) => {
    const multiKey = 'metaKey' in e && (e.metaKey || e.ctrlKey);
    const shiftKey = 'shiftKey' in e && e.shiftKey;

    if (shiftKey && anchorClipId) {
      const aIdx = flatClips.findIndex((c) => c.id === anchorClipId);
      const bIdx = flatClips.findIndex((c) => c.id === clp.id);
      if (aIdx >= 0 && bIdx >= 0) {
        const [lo, hi] = aIdx < bIdx ? [aIdx, bIdx] : [bIdx, aIdx];
        const rangeIds = flatClips.slice(lo, hi + 1).map((c) => c.id);
        onChangeSelection(buildSelectionFromClipIds(rangeIds));
        onSeek(clp.startSec);
        return;
      }
    }

    if (multiKey) {
      const next = selection.clipIds.includes(clp.id)
        ? selection.clipIds.filter((id) => id !== clp.id)
        : [...selection.clipIds, clp.id];
      setAnchorClipId(clp.id);
      onChangeSelection(buildSelectionFromClipIds(next));
      onSeek(clp.startSec);
      return;
    }

    setAnchorClipId(clp.id);
    onChangeSelection(buildSelectionFromClipIds([clp.id], clp.label));
    onSeek(clp.startSec);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (selection.elementIds.length > 0 || selection.timeRanges.length > 0) {
        e.stopPropagation();
        onChangeSelection({ ...EMPTY_SELECTION });
      }
      return;
    }
    if (flatClips.length === 0) return;

    const currentId = selection.clipIds[selection.clipIds.length - 1] || anchorClipId || flatClips[0].id;
    const curIdx = Math.max(0, flatClips.findIndex((c) => c.id === currentId));

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const nextClip = flatClips[Math.min(flatClips.length - 1, curIdx + 1)];
      if (e.shiftKey) {
        const merged = Array.from(new Set([...selection.clipIds, nextClip.id]));
        onChangeSelection(buildSelectionFromClipIds(merged));
      } else {
        setAnchorClipId(nextClip.id);
        onChangeSelection(buildSelectionFromClipIds([nextClip.id], nextClip.label));
      }
      onSeek(nextClip.startSec);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prevClip = flatClips[Math.max(0, curIdx - 1)];
      if (e.shiftKey) {
        const merged = Array.from(new Set([...selection.clipIds, prevClip.id]));
        onChangeSelection(buildSelectionFromClipIds(merged));
      } else {
        setAnchorClipId(prevClip.id);
        onChangeSelection(buildSelectionFromClipIds([prevClip.id], prevClip.label));
      }
      onSeek(prevClip.startSec);
    }
  };

  if (visibleTracks.length === 0) {
    return (
      <div
        data-testid="ew-timeline-empty"
        className="h-full flex flex-col items-center justify-center text-center px-4 gap-0.5 text-[var(--cc-muted)]"
      >
        <p className="text-[12px] font-medium text-[var(--cc-text)]">{emptyTitle}</p>
        <p className="text-[11px] max-w-md">{emptyHint}</p>
      </div>
    );
  }

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Selection-only timeline (use arrows to move, Shift to extend, Escape to clear)"
      data-testid="ew-selection-timeline"
      onKeyDown={handleKeyDown}
      className="h-full flex flex-col min-h-0 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-accent)]"
    >
      {/* Timeline toolbar */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--cc-border)] text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-mono text-[var(--cc-muted)]">
            Selection-only · Playhead {playheadSec.toFixed(1)}s / {totalDur.toFixed(1)}s
          </span>
          {selection.elementIds.length > 0 && (
            <button
              type="button"
              onClick={() => onChangeSelection({ ...EMPTY_SELECTION })}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-[var(--cc-accent)]/50 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] text-[10.5px] cursor-pointer"
            >
              <span>{selection.sourceLabel || `${selection.elementIds.length} selected`}</span>
              <X size={10} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label="Zoom out timeline"
            onClick={() => setZoomPxPerSec((z) => Math.max(24, z - 12))}
            className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
          >
            <ZoomOut size={12} aria-hidden="true" />
          </button>
          <span className="font-mono text-[10px] text-[var(--cc-muted)] w-10 text-center">{zoomPxPerSec}px</span>
          <button
            type="button"
            aria-label="Zoom in timeline"
            onClick={() => setZoomPxPerSec((z) => Math.min(140, z + 12))}
            className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
          >
            <ZoomIn size={12} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Incompatible multi-category selection warning */}
      {incompatibleMixedCategories && (
        <div
          role="alert"
          data-testid="ew-timeline-mixed-warning"
          className="shrink-0 px-3 py-1 border-b border-[var(--cc-warn)]/40 bg-[var(--cc-warn-bg)] text-[10.5px] text-[var(--cc-warn)]"
        >
          Mixed track categories selected — single-category edits (e.g. reframe, ducking, caption style) require selecting clips on matching tracks.
        </div>
      )}

      {/* Scrollable Track Lanes (sticky ruler top, sticky label col left, 34px compact rows, overscroll-contain) */}
      <div
        ref={scrollContainerRef}
        tabIndex={0}
        aria-label="Timeline tracks, scrollable"
        data-testid="ew-timeline-scroll-body"
        onScroll={(e) =>
          onSaveScroll?.({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })
        }
        className="flex-1 min-h-0 overflow-auto overscroll-contain claude-scroll focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--cc-accent)]"
      >
        <div className="min-w-max">
          {/* Sticky Time Ruler */}
          <div
            data-testid="ew-timeline-ruler"
            className="sticky top-0 z-20 flex h-6 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[9.5px] font-mono text-[var(--cc-muted)]"
          >
            <div className="sticky left-0 z-30 w-[144px] shrink-0 px-2.5 flex items-center border-r border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              Timecode
            </div>
            <div
              className="relative flex-1 cursor-crosshair"
              style={{ width: `${laneWidthPx}px` }}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const sec = Math.max(0, Math.min(totalDur, (e.clientX - rect.left) / zoomPxPerSec));
                onSeek(Number(sec.toFixed(2)));
              }}
            >
              {rulerTicks.map((t) => (
                <div
                  key={t}
                  style={{ left: `${t * zoomPxPerSec}px` }}
                  className="absolute top-0 bottom-0 border-l border-[var(--cc-border-strong)]/60 pl-1 pt-0.5 pointer-events-none"
                >
                  {t}s
                </div>
              ))}
              <div
                aria-hidden="true"
                className="absolute top-0 bottom-0 w-px bg-[var(--cc-accent)] pointer-events-none"
                style={{ left: `${Math.max(0, Math.min(totalDur, playheadSec)) * zoomPxPerSec}px` }}
              />
            </div>
          </div>

          {sceneMarkers.length > 0 && (
            <div className="flex border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 h-[22px] text-[9.5px] font-mono text-[var(--cc-muted)]">
              <div className="sticky left-0 z-10 w-[144px] shrink-0 px-2.5 flex items-center border-r border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                Scene Markers
              </div>
              <div className="relative flex-1" style={{ width: `${laneWidthPx}px` }}>
                {sceneMarkers.map((mk: any) => (
                  <button
                    key={mk.id}
                    type="button"
                    title={`Jump to ${mk.label} (${mk.startSec.toFixed(1)}s)`}
                    onClick={() => onSeek(Number(mk.startSec.toFixed(2)))}
                    style={{ left: `${mk.startSec * zoomPxPerSec}px` }}
                    className="absolute top-0.5 bottom-0.5 px-1.5 border-l border-[var(--cc-accent)]/70 text-[9.5px] text-[var(--cc-accent)] truncate max-w-[120px] cursor-pointer hover:bg-[var(--cc-accent-subtle)]/30"
                  >
                    {mk.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {visibleTracks.map((trk) => {
            const trackHidden = Boolean(hiddenTrackIds[trk.id]);
            const trackSelected = selection.trackIds.includes(trk.id);
            return (
              <div
                key={trk.id}
                data-testid={`ew-track-row-${trk.id}`}
                className="flex border-b border-[var(--cc-border)] h-[34px]"
              >
                <div className="sticky left-0 z-10 w-[144px] shrink-0 px-2.5 border-r border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSelection({
                        type: 'track',
                        elementIds: [trk.id],
                        clipIds: [],
                        sceneIds: [],
                        trackIds: [trk.id],
                        timeRanges: [],
                        locked: Boolean(trk.isLocked),
                        lockedIds: trk.isLocked ? [trk.id] : [],
                        sourceLabel: trk.name,
                        boundRevisionId: activeRevisionId,
                      })
                    }
                    className={`truncate text-left text-[11px] font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-accent)] ${
                      trackSelected ? 'text-[var(--cc-accent)]' : 'text-[var(--cc-text)]'
                    }`}
                    title={`Select track ${trk.name}`}
                  >
                    {trk.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`${trackHidden ? 'Show' : 'Hide'} ${trk.name}`}
                    aria-pressed={trackHidden}
                    onClick={() =>
                      setHiddenTrackIds((prev) => ({ ...prev, [trk.id]: !prev[trk.id] }))
                    }
                    className="text-[9.5px] font-mono text-[var(--cc-subtle)] hover:text-[var(--cc-text)] cursor-pointer shrink-0"
                  >
                    {trackHidden ? 'Hidden' : 'Vis'}
                  </button>
                </div>

                <div
                  className="relative flex-1 bg-[var(--cc-page)] cursor-crosshair"
                  style={{ width: `${laneWidthPx}px` }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const sec = Math.max(0, Math.min(totalDur, (e.clientX - rect.left) / zoomPxPerSec));
                      onSeek(Number(sec.toFixed(2)));
                    }
                  }}
                >
                  {/* Playhead indicator */}
                  <div
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 w-px bg-[var(--cc-accent)] pointer-events-none z-10"
                    style={{ left: `${Math.max(0, Math.min(totalDur, playheadSec)) * zoomPxPerSec}px` }}
                  />

                  {!trackHidden &&
                    trk.clips.map((clp) => {
                      const leftPx = clp.startSec * zoomPxPerSec;
                      const widthPx = Math.max(28, (clp.endSec - clp.startSec) * zoomPxPerSec);
                      const isSelected = selection.clipIds.includes(clp.id);
                      const isLocked = Boolean(clp.isLocked || lockedSet.has(clp.id));
                      return (
                        <button
                          key={clp.id}
                          type="button"
                          data-testid={`ew-clip-${clp.id}`}
                          aria-pressed={isSelected}
                          title={`${clp.label} (${clp.startSec.toFixed(1)}s–${clp.endSec.toFixed(1)}s)${isLocked ? ' · Locked' : ''}`}
                          onClick={(e) => handleSelectClip(clp, e)}
                          style={{ left: `${leftPx}px`, width: `${widthPx}px` }}
                          className={`absolute top-1.5 bottom-1.5 px-2 rounded-[var(--radius-xs,6px)] border text-left text-[10.5px] font-medium flex items-center gap-1 overflow-hidden cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                            isSelected
                              ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]'
                              : trk.category === 'audio' || trk.category === 'voiceover' || trk.category === 'music'
                                ? 'border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)]/45 text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60'
                                : 'border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60'
                          }`}
                        >
                          {isLocked && <Lock size={9.5} className="shrink-0 text-[var(--cc-warn)]" aria-hidden="true" />}
                          <span className="truncate">{clp.label}</span>
                        </button>
                      );
                    })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
