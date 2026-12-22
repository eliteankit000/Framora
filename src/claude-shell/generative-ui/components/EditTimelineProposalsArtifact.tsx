import React, { useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Film,
  GitBranch,
  History,
  Layers,
  Lock,
  Redo2,
  RotateCcw,
  Scissors,
  Send,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import type { EditTimelineProposalsPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';

function fmtTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

const PROPOSAL_STATUS_STYLE: Record<string, string> = {
  proposed: 'border-[#D97757]/50 bg-[#D97757]/15 text-[#f0a58b]',
  pending: 'border-[#D97757]/50 bg-[#D97757]/15 text-[#f0a58b]',
  applied: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  reverted: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  rejected: 'border-zinc-700 bg-zinc-900 text-zinc-400',
  superseded: 'border-zinc-700 bg-zinc-900 text-zinc-500',
};

export const EditTimelineProposalsArtifactView: React.FC<
  GenerativeArtifactViewProps<EditTimelineProposalsPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [executeSelectiveRender, setExecuteSelectiveRender] = useState(false);
  const [quickInstruction, setQuickInstruction] = useState('');
  const [showRevisions, setShowRevisions] = useState(false);

  const selectedClipSet = useMemo(
    () => new Set(payload.activeSelection?.clipIds || []),
    [payload.activeSelection?.clipIds],
  );
  const selectedTrackSet = useMemo(
    () => new Set(payload.activeSelection?.trackIds || []),
    [payload.activeSelection?.trackIds],
  );

  const timeline = payload.timeline;
  const totalDur = timeline?.totalDurationSec ?? 0;

  const runAction = async (key: string, actionId: string, params: Record<string, any>) => {
    setBusyKey(key);
    try {
      await onAction(actionId, params);
    } finally {
      setBusyKey(null);
    }
  };

  const toggleClipSelection = async (clipId: string, clipLabel: string, locked: boolean) => {
    if (locked) return;
    const prev = Array.from(selectedClipSet);
    const next = selectedClipSet.has(clipId)
      ? prev.filter((id) => id !== clipId)
      : [...prev, clipId];
    const nextClips = (timeline?.clips || []).filter((c) => next.includes(c.clipId));
    const minStart = nextClips.length > 0 ? Math.min(...nextClips.map((c) => c.timelineStartSec)) : null;
    const maxEnd = nextClips.length > 0 ? Math.max(...nextClips.map((c) => c.timelineEndSec)) : null;
    await runAction(`sel-${clipId}`, 'set_timeline_selection', {
      projectId: payload.projectId,
      clipIds: next,
      trackIds: Array.from(selectedTrackSet),
      timeRangeSec: minStart !== null && maxEnd !== null && maxEnd > minStart ? { start: minStart, end: maxEnd } : null,
      sourceLabel:
        next.length > 0
          ? `${next.length} clip(s): ${nextClips.map((c) => c.title).slice(0, 2).join(', ')}`
          : null,
    });
  };

  const clipSummaryLabel =
    selectedClipSet.size > 0
      ? `${selectedClipSet.size} clip(s) selected`
      : payload.activeSelection?.timeRangeSec
        ? `${fmtTime(payload.activeSelection.timeRangeSec.start)}–${fmtTime(payload.activeSelection.timeRangeSec.end)}`
        : null;

  const toggleTrackSelection = async (trackId: string, label: string) => {
    const prev = Array.from(selectedTrackSet);
    const next = selectedTrackSet.has(trackId)
      ? prev.filter((id) => id !== trackId)
      : [...prev, trackId];
    await runAction(`trk-${trackId}`, 'set_timeline_selection', {
      projectId: payload.projectId,
      clipIds: Array.from(selectedClipSet),
      trackIds: next,
      timeRangeSec: payload.activeSelection?.timeRangeSec ?? null,
      sourceLabel: next.length > 0 ? `Track ${label}` : clipSummaryLabel,
    });
  };

  const setPresetRange = async (start: number, end: number, label: string) => {
    const clippedEnd = Math.min(totalDur > 0 ? totalDur : end, end);
    const matchingClips = (timeline?.clips || [])
      .filter((c) => !c.locked && c.timelineEndSec > start && c.timelineStartSec < clippedEnd)
      .map((c) => c.clipId);
    await runAction(`rng-${label}`, 'set_timeline_selection', {
      projectId: payload.projectId,
      clipIds: matchingClips,
      trackIds: Array.from(selectedTrackSet),
      timeRangeSec: clippedEnd > start ? { start, end: clippedEnd } : null,
      sourceLabel: `${label} (${fmtTime(start)}–${fmtTime(clippedEnd)})`,
    });
  };

  const clearSelection = async () => {
    await runAction('sel-clear', 'set_timeline_selection', {
      projectId: payload.projectId,
      clipIds: [],
      sceneIds: [],
      trackIds: [],
      timeRangeSec: null,
      sourceLabel: null,
    });
  };

  const submitQuickEdit = async () => {
    const prompt = quickInstruction.trim();
    if (!prompt) return;
    setQuickInstruction('');
    await runAction('quick-prompt', 'send_followup_prompt', { prompt });
  };

  const hasSelection =
    selectedClipSet.size > 0 ||
    selectedTrackSet.size > 0 ||
    Boolean(payload.activeSelection?.timeRangeSec);

  return (
    <div className="space-y-3 text-xs text-zinc-200">
      {/* Header + Undo/Redo Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Scissors className="h-3.5 w-3.5 text-[#D97757]" />
          <span className="font-medium text-white">
            {timeline ? `Timeline v${timeline.revisionNumber}` : 'Post-Render Timeline'}
          </span>
          {timeline ? (
            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-zinc-300">
              {timeline.aspectRatio} · {fmtTime(timeline.totalDurationSec)} · {timeline.clips.length} clip(s)
            </span>
          ) : null}
          {payload.workerEnabled ? (
            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
              Selective Re-render Ready
            </span>
          ) : (
            <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
              Timeline State Only (Worker Offline)
            </span>
          )}
        </div>

        {timeline ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!payload.canUndo || busyKey !== null}
              onClick={() =>
                void runAction('undo', 'undo_timeline_revision', {
                  projectId: payload.projectId,
                  timelineId: timeline.id,
                  executeSelective: executeSelectiveRender,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-200 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Undo2 className="h-3 w-3" />
              Undo
            </button>
            <button
              type="button"
              disabled={!payload.canRedo || busyKey !== null}
              onClick={() =>
                void runAction('redo', 'redo_timeline_revision', {
                  projectId: payload.projectId,
                  timelineId: timeline.id,
                  executeSelective: executeSelectiveRender,
                })
              }
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-200 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Redo2 className="h-3 w-3" />
              Redo
            </button>
            <button
              type="button"
              onClick={() => setShowRevisions((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/[0.08]"
            >
              <History className="h-3 w-3" />
              History ({payload.revisions.length})
            </button>
          </div>
        ) : null}
      </div>

      {/* Multi-Track & Multi-Clip Targeting Context */}
      {timeline ? (
        <div className="space-y-2 rounded-lg border border-white/[0.07] bg-white/[0.015] p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
              <Layers className="h-3.5 w-3.5 text-[#D97757]" />
              <span>Timeline Selection Scope (Pin clips, tracks, or ranges to target edits)</span>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {totalDur > 0 ? (
                <>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void setPresetRange(0, Math.min(5, totalDur), 'Opening 5s')}
                    className="rounded border border-white/[0.08] bg-white/[0.02] px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-[#D97757]/50 hover:text-white"
                  >
                    Opening 5s
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void setPresetRange(Math.max(0, totalDur - 5), totalDur, 'Ending 5s')}
                    className="rounded border border-white/[0.08] bg-white/[0.02] px-1.5 py-0.5 text-[10px] text-zinc-300 hover:border-[#D97757]/50 hover:text-white"
                  >
                    Ending 5s
                  </button>
                </>
              ) : null}
              {hasSelection ? (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void clearSelection()}
                  className="inline-flex items-center gap-0.5 rounded border border-red-500/30 bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-300 hover:bg-red-500/20"
                >
                  <X className="h-2.5 w-2.5" />
                  Clear Scope
                </button>
              ) : null}
            </div>
          </div>

          {/* Tracks Row */}
          {timeline.tracks.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-zinc-500">Tracks:</span>
              {timeline.tracks.map((tr) => {
                const active = selectedTrackSet.has(tr.id);
                return (
                  <button
                    key={tr.id}
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void toggleTrackSelection(tr.id, tr.label)}
                    className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                      active
                        ? 'border-[#D97757]/70 bg-[#D97757]/20 text-[#f2a990]'
                        : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:border-white/20 hover:text-zinc-200'
                    }`}
                  >
                    {tr.label}
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Clip Strip */}
          {timeline.clips.length > 0 ? (
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {timeline.clips.map((c) => {
                const isSelected = selectedClipSet.has(c.clipId);
                return (
                  <button
                    key={c.clipId}
                    type="button"
                    disabled={c.locked || busyKey !== null}
                    onClick={() => void toggleClipSelection(c.clipId, c.title, c.locked)}
                    className={`flex flex-col items-start gap-1 rounded-md border p-2 text-left transition ${
                      c.locked
                        ? 'cursor-not-allowed border-amber-500/25 bg-amber-500/[0.04] opacity-75'
                        : isSelected
                          ? 'border-[#D97757] bg-[#D97757]/15 text-white ring-1 ring-[#D97757]/40'
                          : 'border-white/[0.07] bg-white/[0.02] text-zinc-300 hover:border-white/20 hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1 truncate font-medium text-zinc-100">
                        <Film className="h-3 w-3 shrink-0 text-[#D97757]" />
                        {c.title}
                      </span>
                      {c.locked ? (
                        <Lock className="h-3 w-3 shrink-0 text-amber-400" />
                      ) : isSelected ? (
                        <Check className="h-3 w-3 shrink-0 text-[#D97757]" />
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-[10px] text-zinc-400">
                      <span className="inline-flex items-center gap-0.5">
                        <Clock className="h-2.5 w-2.5" />
                        {fmtTime(c.timelineStartSec)}–{fmtTime(c.timelineEndSec)}
                      </span>
                      <span>· {c.speedFactor}x</span>
                      <span>· {c.transition}</span>
                      {c.cameraMotion !== 'static' ? <span>· {c.cameraMotion}</span> : null}
                      {c.audioGainDb !== 0 ? <span>· {c.audioGainDb > 0 ? `+${c.audioGainDb}` : c.audioGainDb}dB</span> : null}
                      {c.brollOverlayAssetId ? <span className="text-sky-300">· B-Roll</span> : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Quick Post-Render Instruction Box */}
          <div className="flex flex-col gap-1.5 pt-1 sm:flex-row sm:items-center">
            <input
              type="text"
              value={quickInstruction}
              onChange={(e) => setQuickInstruction(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitQuickEdit();
                }
              }}
              placeholder={
                hasSelection
                  ? 'Describe edit for selected clip(s)/range (e.g. speed up 1.25x, crossfade, zoom in, lower audio)...'
                  : 'Edit by natural language without selection (e.g. "tighten first 5 seconds", "slow down ending", "shot 2 zoom in")...'
              }
              className="flex-1 rounded-md border border-white/[0.1] bg-black/40 px-2.5 py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-500 focus:border-[#D97757] focus:outline-none"
            />
            <button
              type="button"
              disabled={!quickInstruction.trim() || busyKey !== null}
              onClick={() => void submitQuickEdit()}
              className="inline-flex items-center justify-center gap-1 rounded-md bg-[#D97757] px-3 py-1.5 text-[11px] font-medium text-white transition hover:bg-[#c86747] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Send className="h-3 w-3" />
              Propose Edit
            </button>
          </div>
        </div>
      ) : null}

      {/* Reversible Proposals */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
            <Sparkles className="h-3.5 w-3.5 text-[#D97757]" />
            <span>Reversible Edit Proposals ({payload.proposals.length})</span>
          </div>
          {payload.workerEnabled ? (
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-300">
              <input
                type="checkbox"
                checked={executeSelectiveRender}
                onChange={(e) => setExecuteSelectiveRender(e.target.checked)}
                className="accent-[#D97757]"
              />
              Re-render affected DAG nodes on apply/undo
            </label>
          ) : null}
        </div>

        {payload.proposals.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.08] px-3 py-2.5 text-[11px] text-zinc-400">
            No post-render proposals yet. Select clips/tracks above or ask FRAMORA in chat (e.g., &quot;Make the opening 5 seconds faster&quot; or &quot;Add crossfade to shot 2&quot;) to stage a reversible diff.
          </div>
        ) : (
          <div className="space-y-2">
            {payload.proposals.map((prop) => {
              const isActionable = prop.status === 'proposed' || prop.status === 'pending';
              const badgeCls = PROPOSAL_STATUS_STYLE[prop.status] || PROPOSAL_STATUS_STYLE.proposed;
              return (
                <div
                  key={prop.id}
                  className="space-y-2 rounded-lg border border-white/[0.08] bg-white/[0.02] p-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${badgeCls}`}>
                          {prop.status}
                        </span>
                        <span className="font-medium text-zinc-100">{prop.summary}</span>
                      </div>
                      <p className="text-[11px] text-zinc-400">Prompt: &quot;{prop.instruction}&quot;</p>
                    </div>

                    {isActionable ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void runAction(`apply-${prop.id}`, 'apply_edit_proposal', {
                              projectId: payload.projectId,
                              proposalId: prop.id,
                              executeSelective: executeSelectiveRender,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md bg-[#D97757] px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-[#c86747] disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" />
                          Apply Proposal
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void runAction(`reject-${prop.id}`, 'reject_edit_proposal', {
                              projectId: payload.projectId,
                              proposalId: prop.id,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2 py-1 text-[11px] text-zinc-300 transition hover:bg-white/[0.08] disabled:opacity-50"
                        >
                          <X className="h-3 w-3" />
                          Reject
                        </button>
                      </div>
                    ) : null}
                  </div>

                  {/* Scope & Dependency Impact */}
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-400">
                    {prop.selectionSummary ? (
                      <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-zinc-300">
                        Scope: {prop.selectionSummary}
                      </span>
                    ) : null}
                    <span className="rounded bg-[#D97757]/10 px-1.5 py-0.5 text-[#f0a58b]">
                      {prop.operationsCount} op(s) · {prop.targetClipIds.length} clip(s)
                    </span>
                    <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-300">
                      Dirty DAG nodes: {prop.affectedNodeIds.length}
                    </span>
                    <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                      Preserved cached nodes: {prop.preservedNodeIds.length}
                    </span>
                  </div>

                  {prop.warnings && prop.warnings.length > 0 ? (
                    <div className="space-y-0.5 rounded border border-amber-500/20 bg-amber-500/[0.05] px-2 py-1 text-[10px] text-amber-200">
                      {prop.warnings.map((w, i) => (
                        <div key={i}>• {w}</div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Revision History & Restore */}
      {showRevisions && timeline && payload.revisions.length > 0 ? (
        <div className="space-y-1.5 rounded-lg border border-white/[0.08] bg-white/[0.015] p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
            <GitBranch className="h-3.5 w-3.5 text-[#D97757]" />
            <span>Timeline Revision Graph</span>
          </div>
          <div className="space-y-1">
            {payload.revisions.map((rev) => {
              const isCurrent = rev.id === timeline.currentRevisionId;
              return (
                <div
                  key={rev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-white/[0.06] bg-white/[0.02] px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-medium text-zinc-200">v{rev.revisionNumber}</span>
                    <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-400">
                      {rev.editSource}
                    </span>
                    <span className="text-zinc-300">{rev.changeSummary || 'Timeline snapshot'}</span>
                    {isCurrent ? (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        Active
                      </span>
                    ) : null}
                  </div>
                  {!isCurrent ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runAction(`restore-${rev.id}`, 'restore_timeline_revision', {
                          projectId: payload.projectId,
                          timelineId: timeline.id,
                          revisionId: rev.id,
                          executeSelective: executeSelectiveRender,
                        })
                      }
                      className="inline-flex items-center gap-1 rounded border border-white/[0.1] bg-white/[0.03] px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/[0.08]"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Restore
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
};
