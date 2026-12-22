import React, { useMemo, useState } from 'react';
import {
  Copy,
  Film,
  GitBranch,
  History,
  Layers,
  Lock,
  Magnet,
  Mic,
  Music,
  Redo2,
  RotateCcw,
  Scissors,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateTimelineEditorPayload } from '../schema';

function formatTimecode(ms: number, fps = 30): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const frames = Math.floor(((safeMs % 1000) / 1000) * Math.max(1, fps));
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

export const CreateTimelineEditorArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateTimelineEditorPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([]);
  const [composerInstruction, setComposerInstruction] = useState('');
  const [zoomPct, setZoomPct] = useState(100);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [showHistory, setShowHistory] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedClips = useMemo(
    () => payload.clips.filter((c) => selectedClipIds.includes(c.id)),
    [payload.clips, selectedClipIds],
  );
  const primaryClip = selectedClips.length === 1 ? selectedClips[0] : null;
  const mixedKinds = useMemo(() => new Set(selectedClips.map((c) => c.kind)), [selectedClips]);

  const [trimStartMs, setTrimStartMs] = useState<number>(0);
  const [trimEndMs, setTrimEndMs] = useState<number>(4000);
  const [kfProperty, setKfProperty] = useState<'position' | 'scale' | 'rotation' | 'opacity' | 'volume'>('scale');
  const [kfValue, setKfValue] = useState<string>('1.15');
  const [kfEasing, setKfEasing] = useState<'linear' | 'ease_in' | 'ease_out' | 'ease_in_out'>('ease_in_out');

  const runAct = async (key: string, actionId: string, params: Record<string, any>) => {
    setBusyKey(key);
    setErrorMsg(null);
    try {
      await onAction(actionId, params);
    } catch (err: any) {
      setErrorMsg(String(err?.message || 'Timeline operation failed.'));
    } finally {
      setBusyKey(null);
    }
  };

  const toggleClip = (c: CreateTimelineEditorPayload['clips'][number]) => {
    setSelectedClipIds((prev) => {
      const next = prev.includes(c.id) ? prev.filter((id) => id !== c.id) : [...prev, c.id];
      if (next.length === 1) {
        const one = payload.clips.find((x) => x.id === next[0]);
        if (one) {
          setTrimStartMs(one.startMs);
          setTrimEndMs(one.endMs);
        }
      }
      return next;
    });
  };

  const trackIcon = (cat: string) => {
    if (cat === 'audio') return <Mic size={11} className="text-emerald-400" />;
    if (cat === 'text') return <Type size={11} className="text-amber-400" />;
    if (cat === 'effects') return <Sparkles size={11} className="text-purple-400" />;
    return <Film size={11} style={{ color: 'var(--cc-accent)' }} />;
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Layers size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="create-timeline-editor-artifact"
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={
        payload.timelineId
          ? `Rev #${payload.revisionNumber} · ${payload.tracks.length} tracks · ${payload.clips.length} clips · ${formatTimecode(payload.durationMs, payload.fps)} @ ${payload.fps}fps`
          : '8-track structured timeline ready to initialize from approved storyboard'
      }
      headerBadges={
        <>
          <span className="rounded-full border border-[var(--cc-border)] px-2 py-0.5 font-mono text-[10px] text-[var(--cc-muted)]">
            {payload.aspectRatio} · {payload.fps}fps
          </span>
          {payload.timelineId ? (
            <span className="rounded-full border border-[var(--cc-accent)]/45 px-2 py-0.5 font-mono text-[10px] text-[var(--cc-accent)]">
              Rev #{payload.revisionNumber}
            </span>
          ) : null}
        </>
      }
    >
      {() => (
        <div className="space-y-3 text-xs">
          {/* Toolbar: Initialize / Undo / Redo / Direct Selection Tools / Zoom / Snap */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {!payload.timelineId && payload.projectId ? (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() =>
                    void runAct('init', 'create_timeline_init', { projectId: payload.projectId })
                  }
                  className="inline-flex items-center gap-1 rounded-control bg-[var(--cc-accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 cursor-pointer disabled:opacity-45"
                >
                  <Layers size={11} />
                  <span>Initialize 8-Track Timeline</span>
                </button>
              ) : null}

              {payload.timelineId ? (
                <>
                  <button
                    type="button"
                    disabled={!payload.canUndo || busyKey !== null}
                    onClick={() =>
                      void runAct('undo', 'create_timeline_undo', { timelineId: payload.timelineId })
                    }
                    className="inline-flex items-center gap-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] disabled:opacity-40 cursor-pointer"
                  >
                    <Undo2 size={11} />
                    <span>Undo</span>
                  </button>
                  <button
                    type="button"
                    disabled={!payload.canRedo || busyKey !== null}
                    onClick={() =>
                      void runAct('redo', 'create_timeline_redo', { timelineId: payload.timelineId })
                    }
                    className="inline-flex items-center gap-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] disabled:opacity-40 cursor-pointer"
                  >
                    <Redo2 size={11} />
                    <span>Redo{payload.redoCount > 0 ? ` (${payload.redoCount})` : ''}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowHistory((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                  >
                    <History size={11} />
                    <span>Revisions ({payload.revisions.length})</span>
                  </button>
                </>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10.5px] text-[var(--cc-muted)]">
                Dur {formatTimecode(payload.durationMs, payload.fps)}
              </span>
              <button
                type="button"
                onClick={() => setSnapEnabled((s) => !s)}
                aria-pressed={snapEnabled}
                className={`inline-flex items-center gap-1 rounded-control border px-2 py-0.5 font-mono text-[10.5px] cursor-pointer ${
                  snapEnabled
                    ? 'border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                    : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]'
                }`}
              >
                <Magnet size={10.5} />
                <span>Snap</span>
              </button>
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.max(50, z - 25))}
                className="rounded border border-[var(--cc-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
              >
                -
              </button>
              <span className="font-mono text-[10px] text-[var(--cc-muted)]">{zoomPct}%</span>
              <button
                type="button"
                onClick={() => setZoomPct((z) => Math.min(200, z + 25))}
                className="rounded border border-[var(--cc-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
              >
                +
              </button>
            </div>
          </div>

          {errorMsg ? (
            <div className="rounded-[8px] border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300">
              {errorMsg}
            </div>
          ) : null}

          {selectedClips.length > 1 && mixedKinds.size > 1 ? (
            <div className="rounded-[8px] border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
              Mixed clip selection ({Array.from(mixedKinds).join(', ')}): volume or typography actions require homogeneous tracks and will safely reject incompatible batch operations.
            </div>
          ) : null}

          {/* Track Lanes & Clip Matrix */}
          {payload.tracks.length > 0 ? (
            <div className="space-y-1.5 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-card)] p-2.5 overflow-x-auto">
              {payload.tracks
                .slice()
                .sort((a, b) => a.order - b.order)
                .map((trk) => {
                  const trackClips = payload.clips.filter((c) => c.trackId === trk.id);
                  return (
                    <div
                      key={trk.id}
                      className={`flex items-center gap-2 rounded-[7px] border border-[var(--cc-border)]/70 bg-[var(--cc-panel)] px-2.5 py-1.5 ${
                        trk.muted ? 'opacity-55' : ''
                      }`}
                    >
                      <div className="flex w-44 shrink-0 items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {trk.subType === 'music' ? (
                            <Music size={11} className="text-indigo-400" />
                          ) : (
                            trackIcon(trk.category)
                          )}
                          <span className="truncate font-medium text-[11px] text-[var(--cc-text)]">{trk.name}</span>
                        </div>
                        {payload.timelineId ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              title={trk.locked ? 'Unlock track' : 'Lock track'}
                              onClick={() =>
                                void runAct(`lock-${trk.id}`, 'create_timeline_op', {
                                  timelineId: payload.timelineId,
                                  op: 'set_track_state',
                                  trackId: trk.id,
                                  locked: !trk.locked,
                                })
                              }
                              className={`p-0.5 cursor-pointer ${trk.locked ? 'text-amber-300' : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)]'}`}
                            >
                              {trk.locked ? <Lock size={10.5} /> : <Unlock size={10.5} />}
                            </button>
                            <button
                              type="button"
                              title={trk.muted ? 'Unmute track' : 'Mute track'}
                              onClick={() =>
                                void runAct(`mute-${trk.id}`, 'create_timeline_op', {
                                  timelineId: payload.timelineId,
                                  op: 'set_track_state',
                                  trackId: trk.id,
                                  muted: !trk.muted,
                                })
                              }
                              className={`p-0.5 cursor-pointer ${trk.muted ? 'text-rose-400' : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)]'}`}
                            >
                              {trk.muted ? <VolumeX size={10.5} /> : <Volume2 size={10.5} />}
                            </button>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex flex-1 flex-wrap items-center gap-1.5 min-w-[260px]">
                        {trackClips.length === 0 ? (
                          <span className="text-[10.5px] font-mono text-[var(--cc-muted)]">empty lane</span>
                        ) : (
                          trackClips.map((c) => {
                            const selected = selectedClipIds.includes(c.id);
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => toggleClip(c)}
                                className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[10.5px] transition cursor-pointer ${
                                  selected
                                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/20 text-white'
                                    : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-border-strong)]'
                                }`}
                              >
                                <span className="truncate max-w-[140px] font-medium">{c.label}</span>
                                <span className="font-mono text-[9.5px] text-[var(--cc-muted)]">
                                  {(c.startMs / 1000).toFixed(1)}–{(c.endMs / 1000).toFixed(1)}s
                                </span>
                                {c.keyframesCount > 0 ? (
                                  <span className="rounded bg-[var(--cc-accent)]/25 px-1 text-[9px] font-mono text-[var(--cc-accent)]">
                                    ◆{c.keyframesCount}
                                  </span>
                                ) : null}
                                {c.groupId ? (
                                  <span className="rounded bg-white/10 px-1 text-[9px] font-mono text-[var(--cc-muted)]">
                                    GRP
                                  </span>
                                ) : null}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          ) : null}

          {/* Selection Action Bar + Inspector */}
          {payload.timelineId && selectedClips.length > 0 ? (
            <div className="space-y-2 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--cc-text)]">
                  <Sliders size={12} style={{ color: 'var(--cc-accent)' }} />
                  <span>{selectedClips.length} clip(s) selected</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {primaryClip && primaryClip.endMs - primaryClip.startMs >= 400 ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAct('split', 'create_timeline_op', {
                          timelineId: payload.timelineId,
                          op: 'split_clip',
                          clipId: primaryClip.id,
                          splitMs: Math.round((primaryClip.startMs + primaryClip.endMs) / 2),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-0.5 text-[10.5px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                    >
                      <Scissors size={10.5} />
                      <span>Split Midpoint</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void runAct('dup', 'create_timeline_op', {
                        timelineId: payload.timelineId,
                        op: 'duplicate_clips',
                        clipIdsCsv: selectedClipIds.join(','),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-0.5 text-[10.5px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                  >
                    <Copy size={10.5} />
                    <span>Duplicate</span>
                  </button>
                  {selectedClips.length >= 2 ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAct('grp', 'create_timeline_op', {
                          timelineId: payload.timelineId,
                          op: 'group_clips',
                          clipIdsCsv: selectedClipIds.join(','),
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-0.5 text-[10.5px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                    >
                      <Layers size={10.5} />
                      <span>Group Clips</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void runAct('del', 'create_timeline_op', {
                        timelineId: payload.timelineId,
                        op: 'delete_clips',
                        clipIdsCsv: selectedClipIds.join(','),
                      })
                    }
                    className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10.5px] text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                  >
                    <Trash2 size={10.5} />
                    <span>Delete</span>
                  </button>
                </div>
              </div>

              {primaryClip ? (
                <div className="grid gap-2 pt-1 sm:grid-cols-2 border-t border-[var(--cc-border)]/70">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] text-[var(--cc-muted)]">Trim (ms):</span>
                    <input
                      type="number"
                      min={0}
                      value={trimStartMs}
                      onChange={(e) => setTrimStartMs(Number(e.target.value))}
                      className="w-20 rounded border border-[var(--cc-border)] bg-[var(--cc-input)] px-1.5 py-0.5 font-mono text-[10.5px]"
                    />
                    <span className="text-[var(--cc-muted)]">–</span>
                    <input
                      type="number"
                      min={150}
                      value={trimEndMs}
                      onChange={(e) => setTrimEndMs(Number(e.target.value))}
                      className="w-20 rounded border border-[var(--cc-border)] bg-[var(--cc-input)] px-1.5 py-0.5 font-mono text-[10.5px]"
                    />
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAct('trim', 'create_timeline_op', {
                          timelineId: payload.timelineId,
                          op: 'trim_clip',
                          clipId: primaryClip.id,
                          startMs: trimStartMs,
                          endMs: trimEndMs,
                        })
                      }
                      className="rounded border border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/15 px-2 py-0.5 text-[10.5px] text-[var(--cc-text)] cursor-pointer"
                    >
                      Apply Trim
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[10px] text-[var(--cc-muted)]">Keyframe:</span>
                    <select
                      value={kfProperty}
                      onChange={(e) => setKfProperty(e.target.value as any)}
                      className="rounded border border-[var(--cc-border)] bg-[var(--cc-input)] px-1.5 py-0.5 text-[10.5px]"
                    >
                      <option value="scale">Scale</option>
                      <option value="opacity">Opacity</option>
                      <option value="rotation">Rotation</option>
                      <option value="volume">Volume</option>
                    </select>
                    <input
                      type="number"
                      step="0.05"
                      value={kfValue}
                      onChange={(e) => setKfValue(e.target.value)}
                      className="w-16 rounded border border-[var(--cc-border)] bg-[var(--cc-input)] px-1.5 py-0.5 font-mono text-[10.5px]"
                    />
                    <select
                      value={kfEasing}
                      onChange={(e) => setKfEasing(e.target.value as any)}
                      className="rounded border border-[var(--cc-border)] bg-[var(--cc-input)] px-1.5 py-0.5 text-[10.5px]"
                    >
                      <option value="ease_in_out">ease_in_out</option>
                      <option value="linear">linear</option>
                      <option value="ease_in">ease_in</option>
                      <option value="ease_out">ease_out</option>
                    </select>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAct('kf', 'create_timeline_op', {
                          timelineId: payload.timelineId,
                          op: 'upsert_keyframe',
                          clipId: primaryClip.id,
                          timeMs: Math.round((primaryClip.endMs - primaryClip.startMs) / 2),
                          property: kfProperty,
                          value: Number(kfValue) || 1,
                          easing: kfEasing,
                        })
                      }
                      className="rounded border border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/15 px-2 py-0.5 text-[10.5px] text-[var(--cc-text)] cursor-pointer"
                    >
                      Add Keyframe
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Selective DAG Cache Status & Composer Patch Input */}
          {payload.selectiveGraph ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] px-2.5 py-1.5 text-[10.5px]">
              <div className="flex items-center gap-1.5 text-[var(--cc-muted)]">
                <GitBranch size={12} style={{ color: 'var(--cc-accent)' }} />
                <span>
                  Selective DAG: <strong className="text-[var(--cc-text)]">{payload.selectiveGraph.unchangedNodeIds.length}</strong> cached /{' '}
                  <strong className="text-[var(--cc-text)]">{payload.selectiveGraph.regeneratedNodeIds.length}</strong> dirty node(s)
                </span>
              </div>
              <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                Status {payload.selectiveGraph.status}
              </span>
            </div>
          ) : null}

          {payload.timelineId ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!composerInstruction.trim() || busyKey !== null) return;
                const val = composerInstruction.trim();
                setComposerInstruction('');
                void runAct('composer-patch', 'create_timeline_composer_patch', {
                  timelineId: payload.timelineId,
                  instruction: val,
                  selectedClipIdsCsv: selectedClipIds.join(','),
                  apply: true,
                });
              }}
              className="flex flex-wrap items-center gap-1.5"
            >
              <input
                type="text"
                value={composerInstruction}
                onChange={(e) => setComposerInstruction(e.target.value)}
                placeholder="Ask Composer to edit selected or full timeline (e.g. warmer colors, lower music volume)..."
                className="flex-1 min-w-[220px] rounded-control border border-[var(--cc-border)] bg-[var(--cc-input)] px-2.5 py-1.5 text-[11px] text-[var(--cc-text)] focus:border-[var(--cc-accent)] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!composerInstruction.trim() || busyKey !== null}
                className="rounded-control bg-[var(--cc-accent)] px-3 py-1.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                Apply AI Patch
              </button>
            </form>
          ) : null}

          {showHistory && payload.revisions.length > 0 && payload.timelineId ? (
            <div className="space-y-1 rounded-[9px] border border-[var(--cc-border)] bg-[var(--cc-panel)] p-2.5">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[var(--cc-muted)]">
                Immutable Timeline Revisions
              </div>
              {payload.revisions.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded border border-[var(--cc-border)]/70 bg-[var(--cc-card)] px-2 py-1 text-[10.5px]"
                >
                  <div className="min-w-0 truncate">
                    <span className="font-mono text-[var(--cc-accent)]">v{r.revisionNumber}</span>{' '}
                    <span className="text-[var(--cc-muted)]">({r.editSource})</span>{' '}
                    <span className="text-[var(--cc-text)]">{r.summary}</span>
                  </div>
                  {r.revisionNumber !== payload.revisionNumber ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAct(`restore-${r.revisionNumber}`, 'create_timeline_restore', {
                          timelineId: payload.timelineId,
                          revisionNumber: r.revisionNumber,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-[var(--cc-border)] px-1.5 py-0.5 text-[10px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                    >
                      <RotateCcw size={10} />
                      <span>Restore</span>
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
