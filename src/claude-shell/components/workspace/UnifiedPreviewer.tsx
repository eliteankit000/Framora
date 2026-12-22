import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clapperboard,
  Film,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  PanelBottom,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AspectRatio,
  WorkspacePanelId,
  WorkspaceSelectionContext,
} from '../../types';
import type { CreateWorkspaceController } from './useCreateWorkspace';
import type { EditWorkspaceController } from './useEditWorkspace';
import type { StyleFoundryController } from '../foundry/useStyleFoundryController';
import { buildTimelineForMode } from './timelineAdapter';
import { MultiTrackTimeline } from './MultiTrackTimeline';

const SPLIT_STORAGE_KEY = 'framora.previewer.splitPct';

function readStoredSplitPct(): number {
  if (typeof window === 'undefined') return 54;
  try {
    const raw = window.localStorage.getItem(SPLIT_STORAGE_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= 26 && n <= 76) return n;
  } catch {
    // ignore storage errors
  }
  return 54;
}

function formatTimecode(secs: number): string {
  const safe = Math.max(0, Number.isFinite(secs) ? secs : 0);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  const tenths = Math.floor((safe % 1) * 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths}`;
}

function parseAspectDims(ratio: AspectRatio): [number, number] {
  switch (ratio) {
    case '9:16':
      return [9, 16];
    case '1:1':
      return [1, 1];
    case '4:5':
      return [4, 5];
    case '16:9':
    default:
      return [16, 9];
  }
}

function aspectResolutionLabel(ratio: AspectRatio): string {
  switch (ratio) {
    case '9:16':
      return '1080×1920';
    case '1:1':
      return '1080×1080';
    case '4:5':
      return '1080×1350';
    case '16:9':
    default:
      return '1920×1080';
  }
}

function computeContainedFrameSize(
  availW: number,
  availH: number,
  ratio: AspectRatio,
): { width: number; height: number } {
  const maxW = Math.floor(availW);
  const maxH = Math.floor(availH);
  if (maxW <= 0 || maxH <= 0) return { width: 0, height: 0 };
  const [rw, rh] = parseAspectDims(ratio);
  let frameW = Math.min(maxW, Math.floor((maxH * rw) / rh));
  let frameH = Math.floor((frameW * rh) / rw);
  if (frameH > maxH) {
    frameH = maxH;
    frameW = Math.floor((frameH * rw) / rh);
  }
  return {
    width: Math.max(1, frameW),
    height: Math.max(1, frameH),
  };
}

export interface UnifiedPreviewerProps {
  mode: WorkspacePanelId;
  projectId?: string;
  aspectRatio: AspectRatio;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  durationSec?: number;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  onSelectStage?: (stageId: string) => void;
  dockMode?: boolean;
  onCloseDock?: () => void;
  extraTopContent?: React.ReactNode;
  renderTimeline?: (ctx: {
    timelineData: ReturnType<typeof buildTimelineForMode>;
    playheadSec: number;
    isPlaying: boolean;
    onSeek: (sec: number) => void;
    onTogglePlay: () => void;
  }) => React.ReactNode;
}

const ASPECT_OPTIONS: AspectRatio[] = ['16:9', '9:16', '1:1', '4:5'];

export const UnifiedPreviewer: React.FC<UnifiedPreviewerProps> = ({
  mode,
  projectId,
  aspectRatio,
  onChangeAspectRatio,
  durationSec = 30,
  createController,
  editController,
  reController,
  selectionContext,
  onChangeSelectionContext,
  onSelectStage,
  dockMode = false,
  onCloseDock,
  extraTopContent,
  renderTimeline,
}) => {
  const [splitPct, setSplitPct] = useState<number>(readStoredSplitPct);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [videoDurationSec, setVideoDurationSec] = useState<number | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(0.9);
  const [scaleFill, setScaleFill] = useState(false);
  const [showReStoryboardImg, setShowReStoryboardImg] = useState(false);
  const [dockShowTimeline, setDockShowTimeline] = useState(false);
  const [stageInnerSize, setStageInnerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const stageInnerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const draggingSplitRef = useRef(false);

  const timelineData = useMemo(
    () =>
      buildTimelineForMode(mode, aspectRatio, durationSec, {
        createController,
        editController,
        reController,
      }),
    [aspectRatio, createController, durationSec, editController, mode, reController],
  );

  const effectiveDuration = Math.max(
    1,
    videoDurationSec || timelineData.totalDurationSec || durationSec,
  );
  // Always honor the live selected aspectRatio so frame geometry never clips or desyncs
  const displayAspectRatio = aspectRatio;
  const renderedAspectRatio = timelineData.mediaSource.aspectRatio;
  const hasAspectMismatch =
    timelineData.mediaSource.kind === 'video' &&
    Boolean(renderedAspectRatio) &&
    renderedAspectRatio !== displayAspectRatio;
  const showTimeline = !dockMode || dockShowTimeline;

  // Persist split percentage cleanly
  useEffect(() => {
    try {
      window.localStorage.setItem(SPLIT_STORAGE_KEY, String(Math.round(splitPct)));
    } catch {
      // ignore
    }
  }, [splitPct]);

  // Reset playhead / duration when underlying video source URL changes
  useEffect(() => {
    setIsPlaying(false);
    setPlayheadSec(0);
    setVideoDurationSec(null);
    setShowReStoryboardImg(false);
  }, [timelineData.mediaSource.videoUrl, mode, projectId]);

  // Storyboard timer playback ONLY when previewing real storyboard slides without a video file
  useEffect(() => {
    if (!isPlaying || timelineData.mediaSource.kind !== 'storyboard') return;
    const timer = window.setInterval(() => {
      setPlayheadSec((prev) => {
        const next = prev + 0.1;
        if (next >= effectiveDuration) {
          setIsPlaying(false);
          return 0;
        }
        return Number(next.toFixed(2));
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [effectiveDuration, isPlaying, timelineData.mediaSource.kind]);

  // Sync mute & volume to native HTMLVideoElement
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
      videoRef.current.volume = volume;
    }
  }, [isMuted, volume]);

  const handleTogglePlay = useCallback(() => {
    if (timelineData.mediaSource.kind === 'video' && videoRef.current) {
      if (videoRef.current.paused) {
        void videoRef.current.play().then(() => setIsPlaying(true)).catch(() => setIsPlaying(false));
      } else {
        videoRef.current.pause();
        setIsPlaying(false);
      }
      return;
    }
    if (timelineData.mediaSource.kind === 'storyboard') {
      setIsPlaying((p) => !p);
    }
  }, [timelineData.mediaSource.kind]);

  const handleSeek = useCallback(
    (nextSec: number) => {
      const clamped = Math.max(0, Math.min(effectiveDuration, nextSec));
      setPlayheadSec(clamped);
      if (videoRef.current) {
        videoRef.current.currentTime = clamped;
      }
    },
    [effectiveDuration],
  );

  // Drag vertical resize divider between Video Preview and Timeline
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplitRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.height <= 120) return;
      const pct = ((e.clientY - rect.top) / rect.height) * 100;
      setSplitPct(Math.max(28, Math.min(74, pct)));
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Measure exact available inner viewport rectangle for proportional two-axis aspect framing
  useLayoutEffect(() => {
    const el = stageInnerRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      setStageInnerSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    dockMode,
    dockShowTimeline,
    mode,
    splitPct,
    showReStoryboardImg,
    timelineData.mediaSource.kind,
  ]);

  const activeStoryboardScene =
    timelineData.storyboardScenes.find(
      (sc) => playheadSec >= sc.startSec && playheadSec <= sc.endSec,
    ) || timelineData.storyboardScenes[0];

  const [ratioW, ratioH] = parseAspectDims(displayAspectRatio);
  const hasMeasuredStage = stageInnerSize.width > 0 && stageInnerSize.height > 0;
  const frameSize = useMemo(
    () =>
      computeContainedFrameSize(stageInnerSize.width, stageInnerSize.height, displayAspectRatio),
    [displayAspectRatio, stageInnerSize.height, stageInnerSize.width],
  );
  const frameStyle: React.CSSProperties = hasMeasuredStage
    ? { width: `${frameSize.width}px`, height: `${frameSize.height}px` }
    : {
        aspectRatio: `${ratioW} / ${ratioH}`,
        width: `min(100cqw, calc(100cqh * ${ratioW} / ${ratioH}))`,
        height: `min(100cqh, calc(100cqw * ${ratioH} / ${ratioW}))`,
        maxWidth: '100%',
        maxHeight: '100%',
      };
  const isCompactFrame = hasMeasuredStage && (frameSize.width < 220 || frameSize.height < 185);
  const useSideEmptyCompanion =
    timelineData.mediaSource.kind === 'empty' &&
    hasMeasuredStage &&
    frameSize.width < 230 &&
    stageInnerSize.width - frameSize.width >= 185;

  const emptyModeIcon =
    mode === 'edit' ? (
      <Scissors size={isCompactFrame ? 16 : 20} className="mx-auto text-[var(--cc-muted)] shrink-0" />
    ) : mode === 'reverse_engineering' ? (
      <Sparkles size={isCompactFrame ? 16 : 20} className="mx-auto text-[var(--cc-muted)] shrink-0" />
    ) : (
      <Film size={isCompactFrame ? 16 : 20} className="mx-auto text-[var(--cc-muted)] shrink-0" />
    );

  const renderEmptyActions = (compact: boolean) => (
    <div
      className={`flex flex-wrap items-center ${
        useSideEmptyCompanion ? 'justify-start' : 'justify-center'
      } gap-1.5 pt-0.5`}
    >
      {mode === 'reverse_engineering' && reController?.selectedStyleId && (
        <button
          type="button"
          disabled={reController.renderingPreview}
          onClick={() =>
            void reController.handleRenderPreview({
              aspectRatio,
              durationSec: Math.min(30, Math.max(10, durationSec || 10)),
            })
          }
          className={`cc-btn-accent inline-flex items-center gap-1.5 ${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-[11px]'
          } rounded-lg cursor-pointer disabled:opacity-45`}
        >
          {reController.renderingPreview ? (
            <Loader2 size={10.5} className="animate-spin" />
          ) : (
            <RefreshCw size={10.5} />
          )}
          <span>
            Render {Math.min(30, Math.max(10, durationSec || 10))}s {aspectRatio} Demo
          </span>
        </button>
      )}
      {mode === 'create' &&
        createController?.capabilities &&
        !createController.capabilities.providers.cloudRenderConfigured && (
          <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-amber-300 text-[10px]">
            <AlertTriangle size={10.5} />
            <span>Cloud render worker unconfigured</span>
          </div>
        )}
      {onSelectStage && (
        <button
          type="button"
          onClick={() =>
            onSelectStage(
              mode === 'edit' ? 'media' : mode === 'reverse_engineering' ? 'create' : 'storyboard',
            )
          }
          className={`${
            compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[10.5px]'
          } rounded border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer`}
        >
          {mode === 'edit'
            ? 'Go to Media & Search'
            : mode === 'reverse_engineering'
              ? 'Open Style Studio Inputs'
              : 'Open Storyboard'}
        </button>
      )}
    </div>
  );

  return (
    <div
      ref={containerRef}
      data-testid="unified-previewer"
      data-previewer-mode={mode}
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--cc-page)] text-[var(--cc-text)] select-none"
    >
      {/* UPPER SECTION: VIDEO PREVIEW */}
      <div
        data-testid="previewer-video-pane"
        style={
          showTimeline
            ? { height: `${dockMode ? Math.max(48, splitPct) : splitPct}%` }
            : undefined
        }
        className={`${
          showTimeline
            ? dockMode
              ? 'min-h-[120px]'
              : 'min-h-[160px]'
            : 'flex-1 min-h-0'
        } flex flex-col overflow-hidden bg-[var(--cc-sidebar)]/40`}
      >
        {/* Previewer Compact Control Header */}
        <div
          className={`${
            dockMode ? 'px-2.5 py-1' : 'px-3 py-1.5'
          } claude-hairline-b bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 shrink-0 flex-wrap`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Film size={13} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />
            <span className="text-[11.5px] font-semibold truncate">
              {mode === 'reverse_engineering'
                ? 'Style Demo Preview'
                : mode === 'edit'
                  ? 'Edit Composition Preview'
                  : 'Create Composition Preview'}
            </span>
            <span className="hidden sm:inline font-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-muted)] truncate max-w-[240px]">
              {timelineData.mediaSource.statusLabel}
            </span>
            {hasAspectMismatch && (
              <span
                data-testid="previewer-ratio-mismatch-badge"
                className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 shrink-0"
              >
                Source {renderedAspectRatio} → {displayAspectRatio}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {/* Persisted Aspect Ratio Selector (16:9 / 9:16 / 1:1 / 4:5) */}
            <div
              role="group"
              aria-label="Preview aspect ratio selector"
              data-testid="previewer-aspect-ratio-group"
              className="inline-flex items-center p-0.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)]"
            >
              {ASPECT_OPTIONS.map((r) => {
                const selected = aspectRatio === r;
                return (
                  <button
                    key={r}
                    type="button"
                    data-testid={`previewer-ratio-${r}`}
                    aria-pressed={selected}
                    onClick={() => void onChangeAspectRatio?.(r)}
                    className={`px-1.5 py-0.5 rounded-sm text-[10px] font-mono transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--cc-accent)]/20 text-[var(--cc-text)] font-semibold border border-[var(--cc-accent)]/50'
                        : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                    }`}
                  >
                    {r}
                  </button>
                );
              })}
            </div>

            {mode === 'reverse_engineering' && timelineData.mediaSource.storyboardImageUrl && (
              <button
                type="button"
                onClick={() => setShowReStoryboardImg((s) => !s)}
                className="px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
              >
                {showReStoryboardImg ? 'Video' : 'Sheet'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setScaleFill((v) => !v)}
              title={scaleFill ? 'Switch to Fit (contain)' : 'Switch to Fill (cover)'}
              className="px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10px] font-mono text-[var(--cc-muted)] hover:text-[var(--cc-text)] inline-flex items-center gap-1 cursor-pointer"
            >
              {scaleFill ? <Minimize2 size={10.5} /> : <Maximize2 size={10.5} />}
              <span>{scaleFill ? 'Fill' : 'Fit'}</span>
            </button>

            {dockMode && (
              <button
                type="button"
                data-testid="dock-timeline-toggle"
                aria-pressed={dockShowTimeline}
                onClick={() => setDockShowTimeline((v) => !v)}
                title={dockShowTimeline ? 'Hide dock timeline' : 'Show dock timeline'}
                className={`px-1.5 py-0.5 rounded-control border text-[10px] font-mono inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  dockShowTimeline
                    ? 'border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/20 text-[var(--cc-text)]'
                    : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                }`}
              >
                <PanelBottom size={10.5} />
                <span>Timeline</span>
              </button>
            )}

            {dockMode && onCloseDock && (
              <button
                type="button"
                onClick={onCloseDock}
                aria-label="Close docked previewer"
                className="p-1 rounded-sm border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
              >
                <X size={11.5} />
              </button>
            )}
          </div>
        </div>

        {/* Optional contextual banner (e.g. Flattened Source Boundary) */}
        {timelineData.mediaSource.isFlattened && (
          <div className="px-3 py-1 bg-blue-500/10 border-b border-blue-500/25 text-blue-300 text-[10.5px] flex items-center gap-1.5 shrink-0">
            <Info size={12} className="shrink-0" />
            <span className="truncate">
              Flattened source MP4 boundary: edits operate via cuts, overlays, captions, and audio mixing rather than hidden vector layers.
            </span>
          </div>
        )}

        {extraTopContent}

        {/* Video Stage Viewport */}
        <div
          data-testid="previewer-stage-viewport"
          className={`flex-1 min-h-0 flex items-center justify-center ${
            dockMode ? 'p-1.5' : 'p-2.5'
          } bg-[var(--cc-code-bg)] overflow-hidden relative`}
        >
          <div
            ref={stageInnerRef}
            style={{ containerType: 'size' }}
            className="w-full h-full min-w-0 min-h-0 flex items-center justify-center overflow-hidden"
          >
            {timelineData.mediaSource.kind === 'video' && timelineData.mediaSource.videoUrl ? (
              <div
                data-testid="previewer-aspect-frame"
                data-aspect-ratio={displayAspectRatio}
                data-media-kind="video"
                style={frameStyle}
                className="relative shrink-0 flex items-center justify-center rounded-media overflow-hidden border border-[var(--cc-border-strong)] bg-black shadow-lg"
              >
                {showReStoryboardImg && timelineData.mediaSource.storyboardImageUrl ? (
                  <img
                    src={timelineData.mediaSource.storyboardImageUrl}
                    alt="Style Preview Storyboard Sheet"
                    className="w-full h-full object-contain bg-black"
                  />
                ) : (
                  <video
                    ref={videoRef}
                    key={timelineData.mediaSource.videoUrl}
                    playsInline
                    preload="metadata"
                    poster={timelineData.mediaSource.posterUrl ?? undefined}
                    src={timelineData.mediaSource.videoUrl}
                    onLoadedMetadata={(e) => {
                      const d = (e.currentTarget as HTMLVideoElement).duration;
                      if (Number.isFinite(d) && d > 0) setVideoDurationSec(d);
                    }}
                    onTimeUpdate={(e) => setPlayheadSec((e.currentTarget as HTMLVideoElement).currentTime)}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onEnded={() => setIsPlaying(false)}
                    className={`w-full h-full ${scaleFill ? 'object-cover' : 'object-contain'} bg-black`}
                  />
                )}
                {hasAspectMismatch && mode === 'reverse_engineering' && reController?.selectedStyleId && (
                  <button
                    type="button"
                    disabled={reController.renderingPreview}
                    onClick={() =>
                      void reController.handleRenderPreview({
                        aspectRatio,
                        durationSec: Math.min(30, Math.max(10, durationSec || 10)),
                      })
                    }
                    className="absolute bottom-2 left-1/2 -translate-x-1/2 cc-btn-accent inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[10px] shadow cursor-pointer disabled:opacity-45"
                  >
                    {reController.renderingPreview ? (
                      <Loader2 size={10} className="animate-spin" />
                    ) : (
                      <RefreshCw size={10} />
                    )}
                    <span>Re-render {displayAspectRatio}</span>
                  </button>
                )}
              </div>
            ) : timelineData.mediaSource.kind === 'storyboard' && activeStoryboardScene ? (
              <div
                data-testid="previewer-aspect-frame"
                data-aspect-ratio={displayAspectRatio}
                data-media-kind="storyboard"
                style={frameStyle}
                className="relative shrink-0"
              >
                <div
                  data-testid="previewer-storyboard-stage"
                  className={`w-full h-full rounded-media border border-[var(--cc-border-strong)] bg-[var(--cc-card)] ${
                    isCompactFrame ? 'p-2' : 'p-4'
                  } flex flex-col justify-between shadow-lg overflow-hidden`}
                >
                  <div className="flex items-center justify-between gap-1 text-[9.5px] font-mono text-[var(--cc-muted)] shrink-0">
                    <span className="inline-flex items-center gap-1 text-[var(--cc-accent)] truncate">
                      <Clapperboard size={10.5} />
                      <span>{isCompactFrame ? displayAspectRatio : 'Storyboard'}</span>
                    </span>
                    <span className="shrink-0">
                      {activeStoryboardScene.startSec.toFixed(1)}–{activeStoryboardScene.endSec.toFixed(1)}s
                    </span>
                  </div>
                  <div className="my-auto text-center space-y-1 px-1 min-h-0 overflow-hidden">
                    <div
                      className={`${
                        isCompactFrame ? 'text-[11px] line-clamp-2' : 'text-[13px]'
                      } font-semibold text-[var(--cc-text)]`}
                    >
                      {activeStoryboardScene.title}
                    </div>
                    {activeStoryboardScene.visualPrompt && (
                      <p
                        className={`${
                          isCompactFrame ? 'text-[9.5px] line-clamp-2' : 'text-[11px] line-clamp-3'
                        } text-[var(--cc-muted)]`}
                      >
                        {activeStoryboardScene.visualPrompt}
                      </p>
                    )}
                    {activeStoryboardScene.narration && (!hasMeasuredStage || frameSize.height >= 150) && (
                      <div className="px-2 py-0.5 rounded-sm bg-[var(--cc-page)] border border-[var(--cc-border)] text-[10px] text-[var(--cc-text)] inline-block max-w-full line-clamp-2">
                        “{activeStoryboardScene.narration}”
                      </div>
                    )}
                  </div>
                  <div className="text-[9.5px] text-[var(--cc-muted)] text-center font-mono truncate shrink-0">
                    {timelineData.mediaSource.detailText}
                  </div>
                </div>
              </div>
            ) : useSideEmptyCompanion ? (
              <div className="w-full h-full min-w-0 min-h-0 flex items-center justify-center gap-3 overflow-hidden">
                <div
                  data-testid="previewer-aspect-frame"
                  data-aspect-ratio={displayAspectRatio}
                  data-media-kind="empty"
                  style={frameStyle}
                  className="relative shrink-0 rounded-media border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-lg overflow-hidden flex flex-col items-center justify-center p-2 text-center select-none"
                >
                  {emptyModeIcon}
                  <span className="mt-1 font-mono text-[10.5px] font-semibold text-[var(--cc-text)]">
                    {displayAspectRatio}
                  </span>
                  <span className="font-mono text-[9px] text-[var(--cc-muted)]">
                    {aspectResolutionLabel(displayAspectRatio)}
                  </span>
                </div>
                <div
                  data-testid="previewer-empty-state"
                  className="min-w-0 max-w-[250px] max-h-full overflow-y-auto text-left space-y-1.5 py-1"
                >
                  <div className="text-[12px] font-semibold text-[var(--cc-text)]">
                    {timelineData.mediaSource.statusLabel}
                  </div>
                  <p className="text-[10.5px] text-[var(--cc-muted)] leading-snug line-clamp-3">
                    {timelineData.mediaSource.detailText}
                  </p>
                  {renderEmptyActions(true)}
                </div>
              </div>
            ) : (
              <div
                data-testid="previewer-aspect-frame"
                data-aspect-ratio={displayAspectRatio}
                data-media-kind="empty"
                style={frameStyle}
                className="relative shrink-0 rounded-media border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-lg overflow-hidden flex flex-col items-center justify-center"
              >
                <span className="pointer-events-none absolute top-1.5 left-2 font-mono text-[9.5px] text-[var(--cc-muted)]">
                  {displayAspectRatio} · {aspectResolutionLabel(displayAspectRatio)}
                </span>
                <div
                  data-testid="previewer-empty-state"
                  className={`w-full h-full flex flex-col items-center justify-center text-center overflow-y-auto ${
                    isCompactFrame ? 'px-2.5 pt-5 pb-2 space-y-1' : 'px-4 pt-6 pb-3 space-y-2'
                  }`}
                >
                  {emptyModeIcon}
                  <div
                    className={`${
                      isCompactFrame ? 'text-[11px]' : 'text-[12.5px]'
                    } font-semibold text-[var(--cc-text)]`}
                  >
                    {timelineData.mediaSource.statusLabel}
                  </div>
                  {(!hasMeasuredStage || frameSize.height >= 140) && (
                    <p
                      className={`max-w-xs ${
                        isCompactFrame
                          ? 'text-[10px] leading-snug line-clamp-2'
                          : 'text-[11px] leading-relaxed line-clamp-3'
                      } text-[var(--cc-muted)]`}
                    >
                      {timelineData.mediaSource.detailText}
                    </p>
                  )}
                  {renderEmptyActions(isCompactFrame)}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Synchronized Transport Controls Bar */}
        <div
          className={`${
            dockMode ? 'px-2.5 py-1 gap-2' : 'px-3 py-1.5 gap-3'
          } claude-hairline-t bg-[var(--cc-card)] flex items-center justify-between shrink-0`}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="previewer-play-pause-btn"
              disabled={timelineData.mediaSource.kind === 'empty'}
              onClick={handleTogglePlay}
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
              className="p-1.5 rounded-sm bg-[var(--cc-accent)] text-white disabled:opacity-40 cursor-pointer"
            >
              {isPlaying ? <Pause size={12.5} /> : <Play size={12.5} fill="currentColor" />}
            </button>
            <button
              type="button"
              data-testid="previewer-restart-btn"
              disabled={timelineData.mediaSource.kind === 'empty'}
              onClick={() => handleSeek(0)}
              title="Restart playback"
              aria-label="Restart playback"
              className="p-1.5 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-sidebar)] disabled:opacity-40 cursor-pointer"
            >
              <RotateCcw size={12} />
            </button>

            <span data-testid="previewer-timecode" className="font-mono text-[11px] text-[var(--cc-text)] pl-1">
              {formatTimecode(playheadSec)}{' '}
              <span className="text-[var(--cc-muted)]">/ {formatTimecode(effectiveDuration)}</span>
            </span>
          </div>

          {/* Scrub bar */}
          <input
            type="range"
            aria-label="Seek preview playhead"
            min={0}
            max={effectiveDuration}
            step={0.1}
            value={Math.min(playheadSec, effectiveDuration)}
            disabled={timelineData.mediaSource.kind === 'empty'}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="flex-1 max-w-md accent-[var(--cc-accent)] cursor-pointer disabled:opacity-35"
          />

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="previewer-mute-btn"
              onClick={() => setIsMuted((m) => !m)}
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              {isMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            <input
              type="range"
              aria-label="Audio preview volume"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                const v = Number(e.target.value);
                setVolume(v);
                if (v > 0 && isMuted) setIsMuted(false);
              }}
              className="w-16 hidden sm:block accent-[var(--cc-accent)] cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* RESIZABLE HORIZONTAL DIVIDER & TIMELINE (Hidden by default in compact dockMode until toggled) */}
      {showTimeline && (
        <>
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="horizontal"
            aria-label="Resize video preview and timeline split"
            aria-valuenow={Math.round(splitPct)}
            aria-valuemin={28}
            aria-valuemax={74}
            data-testid="previewer-timeline-resizer"
            onMouseDown={() => {
              draggingSplitRef.current = true;
            }}
            onDoubleClick={() => setSplitPct(54)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSplitPct((p) => Math.max(28, p - 4));
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSplitPct((p) => Math.min(74, p + 4));
              }
            }}
            title="Drag vertically to resize Preview vs Timeline (double-click to reset)"
            className="h-1.5 w-full shrink-0 bg-[var(--cc-border)] hover:bg-[var(--cc-accent)]/75 focus:bg-[var(--cc-accent)] focus:outline-none cursor-row-resize transition-colors flex items-center justify-center"
          >
            <span className="w-8 h-0.5 rounded-full bg-[var(--cc-muted)]/60" />
          </div>

          <div
            data-testid="previewer-timeline-pane"
            className={`flex-1 ${
              dockMode ? 'min-h-[96px]' : 'min-h-[140px]'
            } flex flex-col overflow-hidden bg-[var(--cc-page)]`}
          >
            {renderTimeline ? (
              renderTimeline({
                timelineData,
                playheadSec,
                isPlaying,
                onSeek: handleSeek,
                onTogglePlay: handleTogglePlay,
              })
            ) : (
              <MultiTrackTimeline
                timelineData={timelineData}
                playheadSec={playheadSec}
                onSeek={handleSeek}
                selectionContext={selectionContext}
                onChangeSelectionContext={onChangeSelectionContext}
                createController={createController}
                editController={editController}
                onSelectStage={onSelectStage}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
};
