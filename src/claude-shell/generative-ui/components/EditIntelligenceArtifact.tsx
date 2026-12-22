import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Film,
  Loader2,
  Music2,
  Scissors,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type { EditIntelligencePayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';

const REFRAME_OPTIONS: ReadonlyArray<{
  id: EditIntelligencePayload['activeReframeMode'];
  label: string;
}> = [
  { id: 'letterbox', label: 'Fit / Letterbox' },
  { id: 'smart_crop_center', label: 'Smart Crop (Center)' },
  { id: 'subject_left', label: 'Subject Left' },
  { id: 'subject_right', label: 'Subject Right' },
];

const EFFECT_OPTIONS: ReadonlyArray<{
  id: EditIntelligencePayload['activeEffectPreset'];
  label: string;
}> = [
  { id: 'none', label: 'Natural Clean' },
  { id: 'cinematic_warm', label: 'Cinematic Warm' },
  { id: 'cool_contrast', label: 'Cool Crisp' },
  { id: 'soft_glow', label: 'Soft Glow' },
  { id: 'film_grain', label: 'Organic Grain' },
];

export const EditIntelligenceArtifactView: React.FC<
  GenerativeArtifactViewProps<EditIntelligencePayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [selectedReframe, setSelectedReframe] = useState<EditIntelligencePayload['activeReframeMode']>(
    payload.activeReframeMode,
  );
  const [selectedEffect, setSelectedEffect] = useState<EditIntelligencePayload['activeEffectPreset']>(
    payload.activeEffectPreset,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runAct = async (key: string, actionId: string, params: Record<string, any>) => {
    setBusyKey(key);
    setErrorMsg(null);
    try {
      await onAction(actionId, params);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Intelligence action failed.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div data-testid="edit-intelligence-artifact" className="space-y-3 text-xs text-zinc-200">
      {/* Header Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-[#D97757]" />
          <span className="font-semibold text-white">Editing Intelligence · {payload.projectTitle}</span>
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10.5px] text-zinc-300">
            Takes: {payload.takeGroups.length} · Unused Clips: {payload.unusedRecommendations.length} · Shorts: {payload.shortsCandidates.length}
          </span>
        </div>
        {payload.beatAnalysis.available && payload.beatAnalysis.bpm ? (
          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-300 font-mono">
            <Music2 className="h-3 w-3" />
            {payload.beatAnalysis.bpm} BPM ({Math.round(payload.beatAnalysis.confidence * 100)}% conf)
          </span>
        ) : (
          <span className="rounded border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10.5px] text-zinc-400">
            Beat Grid Inactive
          </span>
        )}
      </div>

      {errorMsg && (
        <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Smart Reframe & Visual Look Controls */}
      <div className="space-y-2 rounded-lg border border-white/[0.07] bg-white/[0.015] p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
            <Wand2 className="h-3.5 w-3.5 text-[#D97757]" />
            <span>Smart Reframing &amp; Look Treatment</span>
          </div>
          {payload.hasStoryboard ? (
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() =>
                void runAct('reframe-apply', 'apply_smart_reframe', {
                  projectId: payload.projectId,
                  reframeMode: selectedReframe,
                  effectPreset: selectedEffect,
                })
              }
              className="inline-flex items-center gap-1 rounded-md bg-[#D97757] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#c86747] disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'reframe-apply' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
              Apply Reframe &amp; Look
            </button>
          ) : null}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <div className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-zinc-500">Reframe Framing</span>
            <div className="flex flex-wrap gap-1">
              {REFRAME_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedReframe(opt.id)}
                  className={`rounded border px-2 py-0.5 text-[11px] transition cursor-pointer ${
                    selectedReframe === opt.id
                      ? 'border-[#D97757] bg-[#D97757]/15 text-[#f2a990]'
                      : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-zinc-500">Supported Visual Look</span>
            <div className="flex flex-wrap gap-1">
              {EFFECT_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelectedEffect(opt.id)}
                  className={`rounded border px-2 py-0.5 text-[11px] transition cursor-pointer ${
                    selectedEffect === opt.id
                      ? 'border-[#D97757] bg-[#D97757]/15 text-[#f2a990]'
                      : 'border-white/[0.08] bg-white/[0.02] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Audio Beat Alignment */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.015] px-3 py-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-200">
            <Music2 className="h-3.5 w-3.5 text-[#D97757]" />
            <span>Beat-Synchronized Editing ({payload.beatAnalysis.beatsSec.length} detected markers)</span>
          </div>
          <p className="text-[10.5px] text-zinc-400">
            {payload.beatAnalysis.available
              ? `Measured ${payload.beatAnalysis.bpm} BPM from ${payload.beatAnalysis.sourceName || 'audio track'}. Snap unlocked cut boundaries safely onto musical beats.`
              : payload.beatAnalysis.reason || 'Upload music or raw audio with clear rhythm to detect real beat timestamps.'}
          </p>
        </div>
        <button
          type="button"
          disabled={!payload.hasStoryboard || !payload.beatAnalysis.available || busyKey !== null}
          onClick={() =>
            void runAct('beat-sync', 'apply_beat_sync', {
              projectId: payload.projectId,
              toleranceSec: 0.35,
            })
          }
          className="inline-flex items-center gap-1 rounded-md border border-[#D97757]/60 bg-[#D97757]/15 px-2.5 py-1 text-[11px] font-medium text-[#f2a990] hover:bg-[#D97757]/25 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
        >
          {busyKey === 'beat-sync' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Scissors className="h-3 w-3" />}
          Snap Cuts to Beats
        </button>
      </div>

      {/* Best-Take Comparisons */}
      {payload.takeGroups.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-white/[0.015] p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
            <Activity className="h-3.5 w-3.5 text-[#D97757]" />
            <span>Best-Take Comparison ({payload.takeGroups.length} cluster(s))</span>
          </div>
          {payload.takeGroups.map((grp) => (
            <div key={grp.groupId} className="space-y-1 rounded border border-white/[0.06] bg-black/25 p-2">
              <div className="text-[11px] font-medium text-zinc-200 truncate">{grp.topicLabel}</div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {grp.takes.map((tk) => {
                  const isRec = tk.segmentId === grp.recommendedSegmentId;
                  return (
                    <div
                      key={tk.segmentId}
                      className={`flex items-start justify-between gap-2 rounded border p-1.5 text-[10.5px] ${
                        isRec
                          ? 'border-emerald-500/40 bg-emerald-500/[0.06]'
                          : 'border-white/[0.06] bg-white/[0.01]'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1 font-medium text-zinc-100">
                          <span className="truncate">{tk.mediaName}</span>
                          {isRec && (
                            <span className="rounded bg-emerald-500/20 px-1 py-0.5 text-[9.5px] text-emerald-300">
                              Recommended {Math.round(tk.score * 100)}%
                            </span>
                          )}
                        </div>
                        <div className="text-zinc-400">
                          {tk.startSec.toFixed(1)}s–{tk.endSec.toFixed(1)}s · {tk.reason}
                        </div>
                      </div>
                      {payload.hasStoryboard && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void runAct(`take-${tk.segmentId}`, 'apply_best_take', {
                              projectId: payload.projectId,
                              segmentId: tk.segmentId,
                              mode: 'replace_shot',
                            })
                          }
                          className="shrink-0 rounded border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
                        >
                          Use Take
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Pacing Audit Warnings */}
      {payload.pacingIssues.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-amber-500/25 bg-amber-500/[0.04] p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            <span>Pacing &amp; Storytelling Audit ({payload.pacingIssues.length})</span>
          </div>
          {payload.pacingIssues.map((iss, idx) => (
            <div key={idx} className="rounded border border-white/[0.06] bg-black/25 px-2.5 py-1.5 text-[10.5px]">
              <div className="font-medium text-zinc-100">{iss.message}</div>
              <div className="text-zinc-400">Suggestion: {iss.recommendation}</div>
            </div>
          ))}
        </div>
      )}

      {/* Unused High-Value Footage */}
      {payload.unusedRecommendations.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-white/[0.015] p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
            <Film className="h-3.5 w-3.5 text-[#D97757]" />
            <span>Unused High-Clarity Footage (Never Auto-Inserted)</span>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {payload.unusedRecommendations.map((u) => (
              <div key={u.segmentId} className="flex items-start justify-between gap-2 rounded border border-white/[0.06] bg-black/25 p-2 text-[10.5px]">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-1 font-medium text-zinc-100">
                    <span className="truncate">{u.mediaName}</span>
                    <span className="rounded bg-[#D97757]/15 px-1 py-0.5 text-[9.5px] text-[#f0a58b]">
                      {u.suggestedRole.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div className="text-zinc-400">{u.startSec.toFixed(1)}s–{u.endSec.toFixed(1)}s · {u.reason}</div>
                </div>
                {payload.hasStoryboard && (
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void runAct(`unused-${u.segmentId}`, 'apply_best_take', {
                        projectId: payload.projectId,
                        segmentId: u.segmentId,
                        mode: u.suggestedRole === 'b_roll_cutaway' ? 'insert_cutaway' : 'replace_shot',
                      })
                    }
                    className="shrink-0 rounded border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
                  >
                    {u.suggestedRole === 'b_roll_cutaway' ? 'Add Cutaway' : 'Use Clip'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Long-to-Short Highlight Candidates */}
      {payload.shortsCandidates.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-white/[0.015] p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-zinc-300">
              Long-to-Short Repurpose Candidates ({payload.shortsCandidates.length})
            </span>
            <button
              type="button"
              disabled={busyKey !== null}
              onClick={() =>
                void runAct('stage-shorts', 'repurpose_shorts_plan', {
                  projectId: payload.projectId,
                  aspectRatio: '9:16',
                  clipDurationSec: 15,
                  candidateTitle: payload.shortsCandidates[0]?.title || 'Repurposed 9:16 Short',
                  createStoryboardDraft: true,
                })
              }
              className="rounded border border-[#D97757]/60 bg-[#D97757]/15 px-2 py-0.5 text-[10.5px] font-medium text-[#f2a990] hover:bg-[#D97757]/25 cursor-pointer"
            >
              Stage Vertical 9:16 Plan
            </button>
          </div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {payload.shortsCandidates.map((sh) => (
              <div key={sh.id} className="rounded border border-white/[0.06] bg-black/25 p-2 text-[10.5px]">
                <div className="font-medium text-zinc-100 truncate">
                  #{sh.rank} · {sh.title}
                </div>
                <div className="text-zinc-400">
                  {sh.inSec.toFixed(1)}s–{sh.outSec.toFixed(1)}s ({sh.aspectRatio}) · {sh.reason}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
