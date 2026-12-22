import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  CopyPlus,
  History,
  Info,
  Loader2,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { EditStyleRecipePayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

const APP_MODES: Array<{
  value: 'close_style_match' | 'enhanced_style' | 'original_interpretation' | 'custom_hybrid';
  label: string;
}> = [
  { value: 'close_style_match', label: 'Close Style Match' },
  { value: 'enhanced_style', label: 'Enhanced Style' },
  { value: 'original_interpretation', label: 'Original Interpretation' },
  { value: 'custom_hybrid', label: 'Custom Hybrid' },
];

const REF_ROLES = ['overall', 'rhythm', 'color', 'sound', 'typography', 'transitions'] as const;

export function formatEditStyleRecipeCopy(payload: EditStyleRecipePayload, title: string): string {
  if (!payload.activeRecipe) {
    return `# ${title}\nReferences attached: ${payload.referenceAssets.length}`;
  }
  const r = payload.activeRecipe;
  return [
    `# ${r.name} (v${r.revisionNumber} · ${r.applicationMode})`,
    `Confidence: ${Math.round(r.confidenceScore * 100)}% · Avg shot: ${r.pacingRules.avgShotSec}s (${r.pacingRules.cutsPerMin} cuts/min) · Tempo: ${r.pacingRules.tempo}`,
    `Transition: ${r.transitionRules.primary} · Target Audio: ${r.audioMixRules.targetLufs} LUFS · Captions: ${r.typographyCaption.placement}`,
    `Conflicts: ${r.conflicts.length > 0 ? r.conflicts.join(' | ') : 'None'}`,
  ].join('\n');
}

export const EditStyleRecipeArtifactView: React.FC<
  GenerativeArtifactViewProps<EditStyleRecipePayload>
> = ({ artifact, onAction, actionHandlers }) => {
  const { payload } = artifact;
  const active = payload.activeRecipe;

  const [recipeName, setRecipeName] = useState(active?.name || 'Custom Reference Style');
  const [appMode, setAppMode] = useState<
    'close_style_match' | 'enhanced_style' | 'original_interpretation' | 'custom_hybrid'
  >(active?.applicationMode || 'close_style_match');
  const [roleByAsset, setRoleByAsset] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const r of active?.referenceRoles || []) {
      map[r.assetId] = r.role;
    }
    return map;
  });
  const [rightsChecked, setRightsChecked] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [transitionEdit, setTransitionEdit] = useState(active?.transitionRules.primary || 'hard_cut');
  const [targetLufsEdit, setTargetLufsEdit] = useState<number>(active?.audioMixRules.targetLufs ?? -14);
  const [captionEdit, setCaptionEdit] = useState(active?.typographyCaption.placement || 'lower_third_safe');

  useEffect(() => {
    if (active) {
      setRecipeName(active.name);
      setAppMode(active.applicationMode);
      setTransitionEdit(active.transitionRules.primary);
      setTargetLufsEdit(active.audioMixRules.targetLufs);
      setCaptionEdit(active.typographyCaption.placement);
    }
  }, [active]);

  const runBusy = async (key: string, fn: () => Promise<void> | void) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const handleExtract = async () => {
    if (payload.referenceAssets.length === 0) {
      await onAction?.('open_edit_media_picker', { projectId: payload.projectId ?? null });
      return;
    }
    const references = payload.referenceAssets.map((a) => ({
      assetId: a.assetId,
      role: roleByAsset[a.assetId] || 'overall',
    }));
    await runBusy('extract', async () => {
      if (actionHandlers?.onExtractEditStyleRecipe) {
        await actionHandlers.onExtractEditStyleRecipe({
          projectId: payload.projectId ?? null,
          name: recipeName.trim() || 'Reference Style Recipe',
          applicationMode: appMode,
          references,
          rightsConfirmed: rightsChecked,
        });
      } else {
        await onAction?.('extract_edit_style_recipe', {
          projectId: payload.projectId ?? null,
          name: recipeName.trim() || 'Reference Style Recipe',
          applicationMode: appMode,
          referencesJson: JSON.stringify(references),
          rightsConfirmed: rightsChecked,
        });
      }
    });
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<Palette size={14} style={{ color: 'var(--cc-accent)' }} />}
      copyText={formatEditStyleRecipeCopy(payload, artifact.title)}
      showExpand
      testId="edit-style-recipe-artifact"
      summaryLine={
        active
          ? `v${active.revisionNumber} · ${active.applicationMode.replace(/_/g, ' ')} · ${Math.round(active.confidenceScore * 100)}% confidence`
          : `${payload.referenceAssets.length} reference asset(s) available`
      }
      headerBadges={
        <>
          {active && (
            <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px] text-[var(--cc-text)]">
              Rev v{active.revisionNumber}
            </span>
          )}
          {active?.approvedRevisionId && (
            <span className="px-2 py-0.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 font-mono text-[10px] text-emerald-300">
              Approved Recipe
            </span>
          )}
        </>
      }
    >
      {() => (
      <div className="p-3 space-y-3">
        {/* 1. Reference Intake & Multi-Reference Role Assignment */}
        <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/55 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
              Reference Inputs ({payload.referenceAssets.length})
            </span>
            <button
              type="button"
              onClick={() => void onAction?.('open_edit_media_picker', { projectId: payload.projectId ?? null })}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60 cursor-pointer"
            >
              <Upload size={10} />
              <span>Attach References</span>
            </button>
          </div>

          {payload.referenceAssets.length === 0 ? (
            <div className="text-[11px] text-[var(--cc-muted)]">
              Upload one or more reference videos/images using <span className="font-mono">+</span> below to extract pacing, transitions, palette, and audio balance.
            </div>
          ) : (
            <div className="space-y-1.5">
              {payload.referenceAssets.map((ref) => (
                <div
                  key={ref.assetId}
                  className="flex items-center justify-between gap-2 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] px-2 py-1"
                >
                  <span className="text-[11.5px] text-[var(--cc-text)] truncate">{ref.originalName}</span>
                  <select
                    aria-label={`Style role for ${ref.originalName}`}
                    value={roleByAsset[ref.assetId] || 'overall'}
                    onChange={(e) =>
                      setRoleByAsset((prev) => ({ ...prev, [ref.assetId]: e.target.value }))
                    }
                    className="min-h-[28px] px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] font-mono text-[var(--cc-text)]"
                  >
                    {REF_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              <div className="flex flex-col sm:flex-row gap-2 pt-1">
                <input
                  type="text"
                  value={recipeName}
                  onChange={(e) => setRecipeName(e.target.value)}
                  placeholder="Style Recipe name..."
                  aria-label="Style recipe name"
                  className="flex-1 min-w-0 min-h-[34px] px-2.5 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)]"
                />
                <select
                  aria-label="Application mode"
                  value={appMode}
                  onChange={(e) => setAppMode(e.target.value as any)}
                  className="min-h-[34px] px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] font-mono text-[var(--cc-text)]"
                >
                  {APP_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="extract-style-recipe-btn"
                  disabled={!rightsChecked || busyKey === 'extract'}
                  onClick={() => void handleExtract()}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1 min-h-[34px] rounded-control text-[11.5px] font-medium text-white cursor-pointer disabled:opacity-50 shrink-0"
                  style={{ backgroundColor: 'var(--cc-accent)' }}
                >
                  {busyKey === 'extract' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                  <span>{active ? 'Re-extract Recipe' : 'Extract Recipe'}</span>
                </button>
              </div>

              <label className="inline-flex items-center gap-1.5 text-[10.5px] text-[var(--cc-muted)] cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  checked={rightsChecked}
                  onChange={(e) => setRightsChecked(e.target.checked)}
                  className="accent-[var(--cc-accent)]"
                />
                <ShieldCheck size={11} className="text-emerald-400 shrink-0" />
                <span>Confirm authorization for style-only pattern extraction (no copyrighted frame/asset copying)</span>
              </label>
            </div>
          )}
        </div>

        {/* 2. Active Editing Style Recipe Breakdown & Refinement */}
        {active && (
          <div data-testid={`active-style-recipe-${active.id}`} className="space-y-2.5">
            {/* Palette & Rules Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] p-2 space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                  Color Grade &amp; Palette
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {active.colorGrade.palette.map((c, idx) => (
                    <div
                      key={`${c.hex}-${idx}`}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] font-mono text-[10px] text-[var(--cc-text)]"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-white/20"
                        style={{ backgroundColor: c.hex }}
                      />
                      <span>{c.hex}</span>
                    </div>
                  ))}
                </div>
                <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                  Luma {Math.round(active.colorGrade.targetBrightness * 100)}% · Contrast {Math.round(active.colorGrade.targetContrast * 100)}% · Sat ×{active.colorGrade.saturationBoost}
                </div>
              </div>

              <div className="rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] p-2 space-y-1">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                  Rhythm, Transitions &amp; Audio
                </div>
                <div className="text-[11px] font-mono text-[var(--cc-text)]">
                  {active.pacingRules.avgShotSec}s avg shot · {active.pacingRules.cutsPerMin} cuts/min · {active.pacingRules.tempo}
                </div>
                <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                  {active.transitionRules.primary} ({active.transitionRules.crossfadeDurationSec}s) · {active.audioMixRules.targetLufs} LUFS · {active.typographyCaption.placement}
                </div>
              </div>
            </div>

            {/* Conflicts & Copyright Notices */}
            {active.conflicts.length > 0 && (
              <div className="space-y-1">
                {active.conflicts.map((cf, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 rounded-sm border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200"
                  >
                    <AlertTriangle size={12} className="shrink-0 mt-0.5 text-amber-400" />
                    <span>{cf}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 px-2.5 py-1.5 text-[10.5px] text-[var(--cc-muted)] space-y-1">
              <div className="flex items-center gap-1.5 text-[var(--cc-text)] font-medium">
                <Info size={11} className="text-sky-400 shrink-0" />
                <span>{active.copyrightNotice}</span>
              </div>
              {active.unsupportedCharacteristics.map((u, idx) => (
                <div key={idx} className="pl-4">• {u}</div>
              ))}
            </div>

            {/* Inline Versioned Revision Tweaks */}
            <div className="rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2 space-y-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                Refine Style Revision (v{active.revisionNumber})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Primary transition rule"
                  value={transitionEdit}
                  onChange={(e) => setTransitionEdit(e.target.value)}
                  className="min-h-[30px] px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] font-mono text-[var(--cc-text)]"
                >
                  <option value="hard_cut">hard_cut</option>
                  <option value="crossfade">crossfade</option>
                  <option value="slide">slide</option>
                  <option value="wipe">wipe</option>
                </select>
                <select
                  aria-label="Caption safe zone placement"
                  value={captionEdit}
                  onChange={(e) => setCaptionEdit(e.target.value)}
                  className="min-h-[30px] px-2 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] font-mono text-[var(--cc-text)]"
                >
                  <option value="lower_third_safe">lower_third_safe</option>
                  <option value="center_kinetic_safe">center_kinetic_safe</option>
                  <option value="top_headline_safe">top_headline_safe</option>
                </select>
                <label className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--cc-muted)]">
                  <span>LUFS:</span>
                  <input
                    type="number"
                    min={-24}
                    max={-8}
                    step={0.5}
                    value={targetLufsEdit}
                    onChange={(e) => setTargetLufsEdit(Number(e.target.value))}
                    className="w-16 min-h-[30px] px-1.5 py-0.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)]"
                  />
                </label>
                <button
                  type="button"
                  disabled={busyKey === 'save_rev'}
                  onClick={() =>
                    void runBusy('save_rev', () =>
                      onAction?.('update_edit_style_recipe', {
                        styleId: active.id,
                        applicationMode: appMode,
                        primaryTransition: transitionEdit,
                        targetLufs: targetLufsEdit,
                        captionPlacement: captionEdit,
                        changeSummary: `Updated via chat (${appMode}, ${transitionEdit}, ${targetLufsEdit} LUFS)`,
                        approve: true,
                      }),
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-control text-[11px] font-medium text-white cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--cc-accent)' }}
                >
                  <Check size={11} />
                  <span>{busyKey === 'save_rev' ? 'Saving...' : 'Save Revision & Approve'}</span>
                </button>
              </div>

              {/* Quick Recipe Management Bar */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--cc-border)]/70">
                {payload.projectId && (
                  <button
                    type="button"
                    disabled={busyKey === 'apply'}
                    onClick={() =>
                      void runBusy('apply', () =>
                        onAction?.('apply_edit_style_recipe', {
                          projectId: payload.projectId!,
                          styleId: active.id,
                        }),
                      )
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)]/60 cursor-pointer"
                  >
                    <CheckCircle2 size={11} style={{ color: 'var(--cc-accent)' }} />
                    <span>Apply to Project</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyKey === 'clone'}
                  onClick={() =>
                    void runBusy('clone', () =>
                      onAction?.('clone_edit_style_recipe', {
                        styleId: active.id,
                        name: `${active.name} (Copy)`,
                      }),
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                >
                  <CopyPlus size={11} />
                  <span>Clone</span>
                </button>
                <button
                  type="button"
                  disabled={busyKey === 'archive'}
                  onClick={() =>
                    void runBusy('archive', () =>
                      onAction?.('archive_edit_style_recipe', {
                        styleId: active.id,
                        archived: !active.isArchived,
                      }),
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                >
                  <Archive size={11} />
                  <span>{active.isArchived ? 'Unarchive' : 'Archive'}</span>
                </button>
              </div>
            </div>

            {/* Revision History (Immutable Forward Restore) */}
            {payload.revisions.length > 1 && (
              <div className="space-y-1">
                <div className="flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                  <History size={10} />
                  <span>Revision History ({payload.revisions.length})</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {payload.revisions.slice(0, 6).map((rev) => {
                    const isCurrent = rev.id === active.currentRevisionId;
                    return (
                      <div
                        key={rev.id}
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-control border text-[10.5px] font-mono ${
                          isCurrent
                            ? 'border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/10 text-[var(--cc-text)]'
                            : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]'
                        }`}
                      >
                        <span>v{rev.revisionNumber}</span>
                        <span className="truncate max-w-[140px]">{rev.changeSummary || rev.contentHash.slice(0, 8)}</span>
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() =>
                              void runBusy(`restore:${rev.id}`, () =>
                                onAction?.('restore_edit_style_revision', {
                                  styleId: active.id,
                                  revisionId: rev.id,
                                }),
                              )
                            }
                            className="inline-flex items-center gap-0.5 text-[var(--cc-accent)] hover:underline cursor-pointer"
                          >
                            <RotateCcw size={9} />
                            Restore
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 3. Saved Style Recipes Switcher */}
        {payload.savedLibrary.length > 0 && payload.projectId && (
          <div className="space-y-1 pt-1 border-t border-[var(--cc-border)]/70">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
              Saved Style Library ({payload.savedLibrary.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {payload.savedLibrary.slice(0, 12).map((s) => {
                const isSelected = s.id === active?.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={isSelected || s.isArchived || busyKey === `selsty:${s.id}`}
                    onClick={() =>
                      void runBusy(`selsty:${s.id}`, () =>
                        onAction?.('apply_edit_style_recipe', {
                          projectId: payload.projectId!,
                          styleId: s.id,
                        }),
                      )
                    }
                    className={`px-2 py-1 rounded-control border text-[11px] transition-colors cursor-pointer disabled:cursor-default ${
                      isSelected
                        ? 'border-[var(--cc-accent)]/70 bg-[var(--cc-accent)]/12 text-[var(--cc-text)]'
                        : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                    }`}
                  >
                    {s.name}
                    {s.isArchived ? ' (archived)' : ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      )}
    </GenerativeArtifactFrame>
  );
};
