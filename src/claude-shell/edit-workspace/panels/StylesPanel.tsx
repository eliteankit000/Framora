import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  GitBranch,
  History,
  Palette,
  RotateCcw,
} from 'lucide-react';
import { editStudioApi, parseJsonSafe } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface StylesPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

const APP_MODE_OPTIONS = [
  { value: 'close_style_match', label: 'Close Style Match' },
  { value: 'enhanced_style', label: 'Enhanced Style' },
  { value: 'original_interpretation', label: 'Original Interpretation' },
  { value: 'custom_hybrid', label: 'Custom Hybrid' },
] as const;

export const StylesPanel: React.FC<StylesPanelProps> = ({
  projectId,
  editController,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const allStyles = Array.isArray(editController.stylesList) ? editController.stylesList : [];
  const visibleStyles = useMemo(
    () => allStyles.filter((s: any) => showArchived || !s.is_archived),
    [allStyles, showArchived],
  );
  const detail = editController.selectedStyleDetail;
  const activeBriefStyleId = editController.briefs?.[0]?.style_recipe_id || null;

  const handleInspect = async (styleId: string) => {
    setBusyId(styleId);
    try {
      await editController.inspectStyle(styleId);
    } finally {
      setBusyId(null);
    }
  };

  const handleApply = async (styleId: string, name: string) => {
    if (!projectId) return;
    setBusyId(styleId);
    try {
      await editStudioApi.applyStyleToProject(styleId, projectId);
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'Styles', title: `Applied style "${name}" to project` });
      onToast?.('Style applied', `${name} bound to active project`, 'success');
    } catch (err: any) {
      onToast?.('Apply failed', err?.message || 'Unable to apply style', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleClone = async (styleId: string) => {
    setBusyId(styleId);
    try {
      await editController.cloneStyleRecipe(styleId);
      onRecordEvent?.({ kind: 'info', source: 'Styles', title: 'Cloned style recipe' });
    } finally {
      setBusyId(null);
    }
  };

  const handleArchiveToggle = async (styleId: string, archived: boolean) => {
    setBusyId(styleId);
    try {
      await editStudioApi.archiveStyle(styleId, archived);
      await editController.refresh();
      onRecordEvent?.({ kind: 'info', source: 'Styles', title: archived ? 'Style archived' : 'Style restored' });
      onToast?.(archived ? 'Style archived' : 'Style restored', undefined, 'info');
    } catch (err: any) {
      onToast?.('Update failed', err?.message || 'Unable to update style archive state', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleChangeMode = async (styleId: string, mode: string) => {
    setBusyId(styleId);
    try {
      await editStudioApi.updateStyle(styleId, { applicationMode: mode });
      await editController.refresh();
      if (detail?.style?.id === styleId) {
        await editController.inspectStyle(styleId);
      }
    } catch (err: any) {
      onToast?.('Mode update failed', err?.message || 'Unable to update application mode', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRestoreRevision = async (styleId: string, revisionId: string, revNum: number) => {
    setBusyId(revisionId);
    try {
      await editStudioApi.restoreStyleRevision(styleId, revisionId);
      await editController.inspectStyle(styleId);
      await editController.refresh();
      onRecordEvent?.({ kind: 'info', source: 'Styles', title: `Restored style revision v${revNum} as new revision` });
      onToast?.('Revision restored', `Created new immutable revision based on v${revNum}.`, 'success');
    } catch (err: any) {
      onToast?.('Restore failed', err?.message || 'Unable to restore revision', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const latestRev = detail?.revisions?.[0] || null;
  const pacing = latestRev ? parseJsonSafe<Record<string, any>>(latestRev.pacing_rules_json, {}) : {};
  const transitions = latestRev ? parseJsonSafe<Record<string, any>>(latestRev.transition_rules_json, {}) : {};
  const colorGrade = latestRev ? parseJsonSafe<Record<string, any>>(latestRev.color_grade_json, {}) : {};
  const audioRules = latestRev ? parseJsonSafe<Record<string, any>>(latestRev.audio_mix_rules_json, {}) : {};
  const typography = latestRev ? parseJsonSafe<Record<string, any>>(latestRev.typography_caption_json, {}) : {};
  const conflicts = latestRev ? parseJsonSafe<any[]>(latestRev.conflicts_json, []) : [];

  return (
    <div data-testid="ew-styles-panel" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <span className="text-[var(--cc-muted)]">
          Reusable versioned editing style recipes. Restoring creates a new immutable revision.
        </span>
        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="accent-[var(--cc-accent)]"
          />
          <span>Show archived</span>
        </label>
      </div>

      {visibleStyles.length === 0 ? (
        <div className="p-6 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-1.5">
          <Palette size={20} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
          <p className="text-[12.5px] font-medium text-[var(--cc-text)]">No editing style recipes yet</p>
          <p className="text-[11.5px] text-[var(--cc-muted)]">
            Upload reference videos or images in References and extract a reusable editing style recipe.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-2.5">
          {visibleStyles.map((st: any) => {
            const isSelected = detail?.style?.id === st.id;
            const isApplied = activeBriefStyleId === st.id;
            const busy = busyId === st.id;
            return (
              <div
                key={st.id}
                data-testid={`ew-style-card-${st.id}`}
                className={`p-3 rounded-[var(--radius-sm,9px)] border space-y-2 text-[11.5px] ${
                  isSelected
                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)]/30'
                    : 'border-[var(--cc-border)] bg-[var(--cc-page)]'
                } ${st.is_archived ? 'opacity-65' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => void handleInspect(st.id)}
                      className="font-semibold text-[12.5px] text-[var(--cc-text)] hover:text-[var(--cc-accent)] truncate block text-left cursor-pointer"
                    >
                      {st.name}
                    </button>
                    <div className="text-[10px] font-mono text-[var(--cc-subtle)]">
                      {st.source_type} · {st.rights_confirmed ? 'Rights confirmed' : 'Rights pending'}
                      {st.is_archived ? ' · Archived' : ''}
                    </div>
                  </div>
                  {isApplied && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[var(--cc-success-bg)] text-[var(--cc-success)] text-[10px] font-mono shrink-0">
                      <Check size={10} aria-hidden="true" />
                      Active
                    </span>
                  )}
                </div>

                {st.description && <p className="text-[11px] text-[var(--cc-muted)] line-clamp-2">{st.description}</p>}

                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    aria-label={`Application mode for ${st.name}`}
                    disabled={busy}
                    value={st.application_mode || 'close_style_match'}
                    onChange={(e) => void handleChangeMode(st.id, e.target.value)}
                    className="h-7 px-1.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-text)]"
                  >
                    {APP_MODE_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={busy || Boolean(st.is_archived)}
                    onClick={() => void handleApply(st.id, st.name)}
                    className="h-7 px-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[10.5px] font-medium cursor-pointer disabled:opacity-45"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInspect(st.id)}
                    className="inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer"
                  >
                    <History size={10.5} aria-hidden="true" />
                    Revisions
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleClone(st.id)}
                    aria-label={`Duplicate ${st.name}`}
                    className="inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer"
                  >
                    <Copy size={10.5} aria-hidden="true" />
                    Clone
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleArchiveToggle(st.id, !st.is_archived)}
                    className="inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer"
                  >
                    <Archive size={10.5} aria-hidden="true" />
                    {st.is_archived ? 'Restore' : 'Archive'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Style Revision Details & Rule Comparison */}
      {detail?.style && latestRev && (
        <div
          data-testid="ew-style-detail"
          className="p-3.5 rounded-[var(--radius-md,12px)] border border-[var(--cc-border-strong)] bg-[var(--cc-page)] space-y-3 text-[11.5px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cc-border)]">
            <div>
              <div className="font-semibold text-[13px] text-[var(--cc-text)]">{detail.style.name}</div>
              <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                Latest v{latestRev.revision_number} · Hash: {String(latestRev.content_hash || '').slice(0, 12)} · Confidence: {Number(latestRev.confidence_score || 0).toFixed(2)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSendPromptToComposer(`Refine editing style recipe "${detail.style.name}" — make pacing slightly tighter while keeping natural colour.`)}
              className="h-7 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-accent)]/55 bg-[var(--cc-accent-subtle)] text-[11px] font-medium cursor-pointer"
            >
              Refine with Composer
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 font-mono text-[10.5px]">
            <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Pacing</div>
              <div>{pacing.targetTempo || pacing.tempo || 'measured'} · {pacing.avgShotDurationSec ? `${pacing.avgShotDurationSec}s avg` : 'adaptive'}</div>
            </div>
            <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Transitions</div>
              <div>{transitions.primary || 'cut'}</div>
            </div>
            <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Colour</div>
              <div>Sat {colorGrade.saturationBoost ?? 1.0} · Contrast {colorGrade.contrastBoost ?? 1.0}</div>
            </div>
            <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Audio Mix</div>
              <div>{audioRules.strategy || 'voice_forward_ducking'}</div>
            </div>
            <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Typography</div>
              <div>{typography.captionStyle || 'bold_clean'}</div>
            </div>
            <div className="p-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Conflicts</div>
              <div>{conflicts.length} detected</div>
            </div>
          </div>

          {/* Revision history with non-destructive restore */}
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
              <GitBranch size={11.5} aria-hidden="true" />
              <span>Revision History ({detail.revisions.length})</span>
            </div>
            <div className="space-y-1">
              {detail.revisions.map((rev: any, idx: number) => (
                <div
                  key={rev.id}
                  className="flex items-center justify-between gap-2 p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)]"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-[11px] text-[var(--cc-text)]">v{rev.revision_number}</span>
                    <span className="text-[11px] text-[var(--cc-muted)] ml-2">{rev.change_summary || String(rev.content_hash || '').slice(0, 10)}</span>
                  </div>
                  {idx > 0 && (
                    <button
                      type="button"
                      disabled={busyId === rev.id}
                      onClick={() => void handleRestoreRevision(detail.style.id, rev.id, rev.revision_number)}
                      className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer disabled:opacity-45"
                    >
                      <RotateCcw size={10} aria-hidden="true" />
                      Restore
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
