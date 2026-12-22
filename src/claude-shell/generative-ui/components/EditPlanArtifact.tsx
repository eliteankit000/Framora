import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Clapperboard,
  Film,
  Loader2,
  Palette,
  RefreshCw,
  Scissors,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { EditPlanPayload } from '../schema';
import type { ArtifactViewProps } from '../types';

type EditPlanTab = 'brief' | 'cuts' | 'broll' | 'audio';

export const EditPlanArtifactView: React.FC<ArtifactViewProps<EditPlanPayload>> = ({
  artifact,
  onAction,
}) => {
  const { payload } = artifact;
  const [activeTab, setActiveTab] = useState<EditPlanTab>('brief');

  const [goalDraft, setGoalDraft] = useState(
    payload.brief?.editingGoal || 'Tighten pacing, remove silences, weave matching B-roll cutaways, and balance audio.',
  );
  const [titleDraft, setTitleDraft] = useState(payload.brief?.title || `${payload.projectTitle} Edit Brief`);
  const [platformDraft, setPlatformDraft] = useState(payload.brief?.targetPlatform || 'youtube_shorts');
  const [ratioDraft, setRatioDraft] = useState<'9:16' | '16:9' | '1:1'>(
    payload.brief?.aspectRatio === '16:9' || payload.brief?.aspectRatio === '1:1'
      ? payload.brief.aspectRatio
      : '9:16',
  );
  const [durationDraft, setDurationDraft] = useState<number>(payload.brief?.targetDurationSec ?? 45);
  const [captionDraft, setCaptionDraft] = useState(payload.brief?.captionStyle || 'bold_clean');
  const [colorDraft, setColorDraft] = useState(payload.brief?.colorDirection || 'neutral_balanced');
  const [audioDraft, setAudioDraft] = useState(payload.brief?.audioDirection || 'voice_forward_ducking');
  const [styleRecipeDraft, setStyleRecipeDraft] = useState<string>(payload.brief?.styleRecipeId || '');
  const [removeSilences, setRemoveSilences] = useState<boolean>(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    if (payload.brief) {
      setGoalDraft(payload.brief.editingGoal);
      setTitleDraft(payload.brief.title);
      setPlatformDraft(payload.brief.targetPlatform);
      setRatioDraft(
        payload.brief.aspectRatio === '16:9' || payload.brief.aspectRatio === '1:1'
          ? payload.brief.aspectRatio
          : '9:16',
      );
      setDurationDraft(payload.brief.targetDurationSec);
      setCaptionDraft(payload.brief.captionStyle);
      setColorDraft(payload.brief.colorDirection);
      setAudioDraft(payload.brief.audioDirection);
      setStyleRecipeDraft(payload.brief.styleRecipeId || '');
    }
  }, [
    payload.brief?.id,
    payload.brief?.editingGoal,
    payload.brief?.targetPlatform,
    payload.brief?.aspectRatio,
    payload.brief?.targetDurationSec,
    payload.brief?.captionStyle,
    payload.brief?.colorDirection,
    payload.brief?.audioDirection,
    payload.brief?.styleRecipeId,
  ]);

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    setStatusError(null);
    try {
      await fn();
    } catch (err: any) {
      setStatusError(err?.message || 'Unable to apply Edit Director change.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveBrief = () =>
    runBusy('save-brief', async () => {
      await onAction?.('save_edit_brief', {
        projectId: payload.projectId,
        briefId: payload.brief?.id ?? null,
        title: titleDraft.trim() || `${payload.projectTitle} Edit Brief`,
        editingGoal: goalDraft.trim() || 'Clean tight edit with balanced audio',
        targetPlatform: platformDraft,
        aspectRatio: ratioDraft,
        targetDurationSec: Number(durationDraft) || 45,
        captionStyle: captionDraft,
        colorDirection: colorDraft,
        audioDirection: audioDraft,
        styleRecipeId: styleRecipeDraft || null,
      });
    });

  const handleGeneratePlan = () =>
    runBusy('gen-plan', async () => {
      await onAction?.('generate_edit_plan', {
        projectId: payload.projectId,
        editBriefId: payload.brief?.id ?? null,
        styleRecipeId: styleRecipeDraft || null,
        goal: goalDraft.trim() || 'Clean tight edit with balanced audio',
        aspectRatio: ratioDraft,
        targetDurationSec: Number(durationDraft) || 45,
        removeSilences,
      });
    });

  const handleSwapBroll = (
    shotId: string,
    brollAssetId: string | null,
    brollInSec?: number,
    brollOutSec?: number,
  ) =>
    runBusy(`swap-${shotId}`, async () => {
      await onAction?.('swap_broll_match', {
        projectId: payload.projectId,
        shotId,
        brollAssetId,
        ...(typeof brollInSec === 'number' ? { brollInSec } : {}),
        ...(typeof brollOutSec === 'number' ? { brollOutSec } : {}),
      });
    });

  const silenceTrimCount = payload.cutDecisions.filter((c) => c.kind === 'trim_silence').length;
  const keepCutCount = payload.cutDecisions.filter((c) => c.kind !== 'trim_silence').length;

  return (
    <div data-testid="edit-plan-artifact" className="space-y-3 text-[12px]">
      {/* Summary Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/55 px-3 py-2">
        <div className="min-w-0 flex flex-wrap items-center gap-1.5">
          <Clapperboard size={14} style={{ color: 'var(--cc-accent)' }} />
          <span className="font-semibold text-[var(--cc-text)] truncate">{payload.projectTitle}</span>
          {payload.storyboardSummary ? (
            <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-full border border-[var(--cc-border)] text-[var(--cc-muted)]">
              Rev v{payload.storyboardSummary.revisionNumber} · {payload.storyboardSummary.shotsCount} shots ·{' '}
              {payload.storyboardSummary.totalDurationSec.toFixed(1)}s ({payload.storyboardSummary.aspectRatio})
            </span>
          ) : (
            <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-full border border-amber-500/40 bg-amber-500/10 text-amber-300">
              No plan compiled yet
            </span>
          )}
          {payload.activeStyleName && (
            <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-full border border-[var(--cc-accent)]/40 bg-[var(--cc-accent)]/10 text-[var(--cc-accent)]">
              Style: {payload.activeStyleName}
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid="edit-plan-generate-btn"
          disabled={busyKey !== null}
          onClick={handleGeneratePlan}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control text-[11.5px] font-semibold text-white shrink-0 disabled:opacity-50 cursor-pointer"
          style={{ backgroundColor: 'var(--cc-accent)' }}
        >
          {busyKey === 'gen-plan' ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <RefreshCw size={12} />
          )}
          <span>{payload.storyboardSummary ? 'Regenerate Plan' : 'Generate Edit Plan'}</span>
        </button>
      </div>

      {/* Missing Footage / Gap Diagnosis Alerts */}
      {payload.missingFootage.length > 0 && (
        <div
          data-testid="edit-plan-missing-footage"
          className="rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 space-y-1.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-amber-300 text-[11.5px]">
              <AlertTriangle size={13} />
              <span>Missing Footage & Gap Diagnosis ({payload.missingFootage.length})</span>
            </div>
            <button
              type="button"
              onClick={() =>
                void onAction?.('target_broll_gap', {
                  projectId: payload.projectId,
                  gapDescription: payload.missingFootage[0],
                  recommendedRole: payload.missingFootage[0].toLowerCase().includes('b-roll') ? 'b_roll' : 'raw_footage',
                })
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control text-[10.5px] border border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 cursor-pointer"
            >
              <Upload size={11} />
              <span>Upload Missing Clip</span>
            </button>
          </div>
          <ul className="space-y-0.5 text-[11px] text-[var(--cc-muted)] list-disc pl-4">
            {payload.missingFootage.map((gap, i) => (
              <li key={i}>{gap}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Clarification Questions from Brief */}
      {payload.brief && payload.brief.clarificationQuestions.length > 0 && (
        <div className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 px-3 py-2 space-y-1">
          <div className="text-[11px] font-semibold text-[var(--cc-text)]">Director Notes / Clarifications</div>
          <ul className="space-y-0.5 text-[11px] text-[var(--cc-muted)] list-disc pl-4">
            {payload.brief.clarificationQuestions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[var(--cc-border)] pb-2">
        {(
          [
            { id: 'brief', label: 'Edit Brief & Direction', Icon: Sparkles },
            { id: 'cuts', label: `Cuts & Pacing (${keepCutCount + silenceTrimCount})`, Icon: Scissors },
            { id: 'broll', label: `B-Roll Matches (${payload.brollMatches.length})`, Icon: Film },
            { id: 'audio', label: 'Audio & Look', Icon: AudioLines },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`edit-plan-tab-${id}`}
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control text-[11px] font-medium border transition-colors cursor-pointer ${
                active
                  ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                  : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
              }`}
            >
              <Icon size={11} style={active ? { color: 'var(--cc-accent)' } : undefined} />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {statusError && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
          {statusError}
        </div>
      )}

      {/* TAB 1: Edit Brief & Direction */}
      {activeTab === 'brief' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Brief Title</span>
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1.5 text-[11.5px] text-[var(--cc-text)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Editing Style Recipe</span>
              <select
                value={styleRecipeDraft}
                onChange={(e) => setStyleRecipeDraft(e.target.value)}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1.5 text-[11.5px] text-[var(--cc-text)]"
              >
                <option value="">Default balanced recipe</option>
                {payload.availableStyles.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[10.5px] text-[var(--cc-muted)]">Editing Goal & Instructions</span>
            <textarea
              rows={2}
              value={goalDraft}
              onChange={(e) => setGoalDraft(e.target.value)}
              className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2.5 py-1.5 text-[11.5px] text-[var(--cc-text)] resize-y"
              placeholder="Describe the story arc, pacing, B-roll cutaways, captions, and tone..."
            />
          </label>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Platform</span>
              <select
                value={platformDraft}
                onChange={(e) => setPlatformDraft(e.target.value)}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
              >
                <option value="youtube_shorts">YouTube Shorts</option>
                <option value="instagram_reels">Instagram Reels</option>
                <option value="tiktok">TikTok</option>
                <option value="youtube">YouTube 16:9</option>
                <option value="linkedin">LinkedIn</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Aspect Ratio</span>
              <select
                value={ratioDraft}
                onChange={(e) => setRatioDraft(e.target.value as '9:16' | '16:9' | '1:1')}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
              >
                <option value="9:16">9:16 Vertical</option>
                <option value="16:9">16:9 Landscape</option>
                <option value="1:1">1:1 Square</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Target Duration (sec)</span>
              <input
                type="number"
                min={2}
                max={600}
                value={durationDraft}
                onChange={(e) => setDurationDraft(Math.max(2, Math.min(600, Number(e.target.value) || 45)))}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Captions</span>
              <select
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
              >
                <option value="bold_clean">Bold Clean</option>
                <option value="bold_impact">Bold Impact</option>
                <option value="minimal_clean">Minimal Clean</option>
                <option value="none">No Burned Captions</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Color Grade</span>
              <select
                value={colorDraft}
                onChange={(e) => setColorDraft(e.target.value)}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
              >
                <option value="neutral_balanced">Neutral Balanced</option>
                <option value="cinematic_warm">Cinematic Warm</option>
                <option value="crisp_cool">Crisp Cool</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[10.5px] text-[var(--cc-muted)]">Audio Strategy</span>
              <select
                value={audioDraft}
                onChange={(e) => setAudioDraft(e.target.value)}
                className="w-full rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1 text-[11px] text-[var(--cc-text)]"
              >
                <option value="voice_forward_ducking">Voice Forward + Ducking</option>
                <option value="balanced_music_ducking">Balanced Music Bed</option>
                <option value="dialogue_only">Dialogue Only</option>
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={removeSilences}
                onChange={(e) => setRemoveSilences(e.target.checked)}
                className="accent-[var(--cc-accent)]"
              />
              <span>Automatically prune awkward pauses & silences (&ge; 0.45s)</span>
            </label>

            <button
              type="button"
              data-testid="edit-brief-save-btn"
              disabled={busyKey !== null}
              onClick={handleSaveBrief}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control text-[11px] font-medium border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] disabled:opacity-50 cursor-pointer"
            >
              {busyKey === 'save-brief' && <Loader2 size={11} className="animate-spin" />}
              <span>{payload.brief ? 'Update Brief' : 'Save Edit Brief'}</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 2: Cuts & Silence Pruning */}
      {activeTab === 'cuts' && (
        <div className="space-y-2 max-h-64 overflow-y-auto claude-scroll pr-1">
          {payload.cutDecisions.length === 0 ? (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-3 text-[11.5px] text-[var(--cc-muted)]">
              No cut decisions computed yet. Click <strong>Generate Edit Plan</strong> above to inspect silences and build source-grounded cuts.
            </div>
          ) : (
            payload.cutDecisions.map((cut, i) => (
              <div
                key={`${cut.assetId}-${cut.startSec}-${i}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/45 px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`font-mono text-[10px] px-1.5 py-0.2 rounded-full border ${
                        cut.kind === 'trim_silence'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      }`}
                    >
                      {cut.kind === 'trim_silence' ? 'TRIM SILENCE' : cut.kind === 'pace_slice' ? 'PACE SLICE' : 'KEEP'}
                    </span>
                    <span className="font-medium text-[var(--cc-text)] truncate">
                      {cut.assetName || cut.assetId}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--cc-muted)]">{cut.reason}</div>
                </div>
                <span className="font-mono text-[10.5px] text-[var(--cc-muted)] shrink-0">
                  {cut.startSec.toFixed(2)}s &ndash; {cut.endSec.toFixed(2)}s ({cut.durationSec.toFixed(2)}s)
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: Semantic B-Roll Matches */}
      {activeTab === 'broll' && (
        <div className="space-y-2 max-h-72 overflow-y-auto claude-scroll pr-1">
          {payload.brollMatches.length === 0 ? (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] text-[var(--cc-muted)]">
                {payload.brollAssets.length === 0
                  ? 'No B-roll or image graphics are uploaded yet. Upload B-roll clips so FRAMORA can match cutaways by visual tags and transcript cues.'
                  : 'No B-roll cutaways scheduled yet. Regenerate the Edit Plan to assign semantic B-roll matches.'}
              </span>
              {payload.brollAssets.length === 0 && (
                <button
                  type="button"
                  onClick={() => void onAction?.('open_edit_media_picker', { projectId: payload.projectId })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control text-[11px] border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] cursor-pointer"
                >
                  <Upload size={11} />
                  <span>Upload B-Roll</span>
                </button>
              )}
            </div>
          ) : (
            payload.brollMatches.map((bm) => (
              <div
                key={bm.shotId}
                data-testid={`broll-match-row-${bm.shotOrder}`}
                className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-[var(--cc-text)] truncate">
                      Shot #{bm.shotOrder} [{bm.targetInSec.toFixed(1)}s&ndash;{bm.targetOutSec.toFixed(1)}s] &rarr;{' '}
                      <span style={{ color: 'var(--cc-accent)' }}>
                        {bm.brollName || 'None (primary only)'}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--cc-muted)]">{bm.reason}</div>
                  </div>
                  <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-full border border-[var(--cc-border)] text-[var(--cc-text)] shrink-0">
                    Score {bm.relevanceScore.toFixed(1)}/10
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--cc-border)]/60">
                  <select
                    aria-label={`Swap B-roll for shot ${bm.shotOrder}`}
                    disabled={busyKey === `swap-${bm.shotId}`}
                    value={bm.brollAssetId || ''}
                    onChange={(e) =>
                      void handleSwapBroll(
                        bm.shotId,
                        e.target.value ? e.target.value : null,
                        0,
                        Math.max(1, bm.targetOutSec - bm.targetInSec),
                      )
                    }
                    className="rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-0.5 text-[11px] text-[var(--cc-text)]"
                  >
                    <option value="">No cutaway (keep A-roll)</option>
                    {payload.brollAssets.map((ba) => (
                      <option key={ba.assetId} value={ba.assetId}>
                        {ba.name} ({ba.mediaRole.replace(/_/g, ' ')})
                      </option>
                    ))}
                  </select>

                  {bm.alternatives.slice(0, 2).map((alt) => (
                    <button
                      key={alt.assetId}
                      type="button"
                      disabled={busyKey === `swap-${bm.shotId}`}
                      onClick={() =>
                        void handleSwapBroll(
                          bm.shotId,
                          alt.assetId,
                          alt.suggestedInSec,
                          alt.suggestedOutSec,
                        )
                      }
                      className="px-2 py-0.5 rounded-control text-[10.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                      title={alt.reason}
                    >
                      Try {alt.name} ({alt.score.toFixed(1)})
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 4: Audio Mix & Visual Plan */}
      {activeTab === 'audio' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/45 p-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)] text-[11.5px]">
              <AudioLines size={13} style={{ color: 'var(--cc-accent)' }} />
              <span>Audio Mix Strategy</span>
            </div>
            <div className="grid grid-cols-2 gap-1 text-[11px] text-[var(--cc-muted)] font-mono">
              <span>Target: {payload.audioPlan.targetLufs} LUFS</span>
              <span>Peak: {payload.audioPlan.maxTruePeakDbtp} dBTP</span>
              <span>Ducking: {payload.audioPlan.duckingDb} dB</span>
              <span>Priority: {payload.audioPlan.voicePriority ? 'Voice First' : 'Balanced'}</span>
              <span>Dialogue/VO: {payload.audioPlan.voiceCount}</span>
              <span>Music: {payload.audioPlan.musicCount} · SFX: {payload.audioPlan.sfxCount}</span>
            </div>
            {payload.audioPlan.notes.length > 0 && (
              <ul className="space-y-0.5 text-[10.5px] text-[var(--cc-muted)] list-disc pl-4 pt-1 border-t border-[var(--cc-border)]/60">
                {payload.audioPlan.notes.map((n, idx) => (
                  <li key={idx}>{n}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/45 p-2.5 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)] text-[11.5px]">
              <Palette size={13} style={{ color: 'var(--cc-accent)' }} />
              <span>Visual, Color & Caption Spec</span>
            </div>
            <div className="grid grid-cols-2 gap-1 text-[11px] text-[var(--cc-muted)] font-mono">
              <span>Aspect: {payload.visualPlan.aspectRatio}</span>
              <span>Pacing: {payload.visualPlan.avgShotSec.toFixed(1)}s/cut</span>
              <span>Color: {payload.visualPlan.colorDirection}</span>
              <span>Captions: {payload.visualPlan.captionStyle}</span>
              <span>Transition: {payload.visualPlan.primaryTransition}</span>
            </div>
            {payload.visualPlan.paletteHexes.length > 0 && (
              <div className="flex items-center gap-1.5 pt-1 border-t border-[var(--cc-border)]/60">
                <span className="text-[10.5px] text-[var(--cc-muted)]">Palette:</span>
                {payload.visualPlan.paletteHexes.map((hex, i) => (
                  <span
                    key={`${hex}-${i}`}
                    title={hex}
                    className="w-4 h-4 rounded-sm border border-[var(--cc-border)]"
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
