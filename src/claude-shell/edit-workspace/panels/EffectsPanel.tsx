import React, { useState } from 'react';
import { Loader2, SlidersHorizontal, Sparkles } from 'lucide-react';
import { editStudioApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import { REGISTERED_EFFECT_CAPABILITIES, type EditWorkspaceSelection, type SessionEventItem } from '../types';

export interface EffectsPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  selection: EditWorkspaceSelection;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

const REFRAME_OPTIONS = [
  { value: 'letterbox', label: 'Letterbox' },
  { value: 'smart_crop_center', label: 'Smart Crop Center' },
  { value: 'subject_left', label: 'Subject Left' },
  { value: 'subject_right', label: 'Subject Right' },
] as const;

const PRESET_OPTIONS = [
  { value: 'none', label: 'None (Neutral)' },
  { value: 'cinematic_warm', label: 'Cinematic Warm' },
  { value: 'cool_contrast', label: 'Cool Crisp' },
  { value: 'soft_glow', label: 'Soft Atmosphere' },
  { value: 'film_grain', label: 'Organic Grain' },
] as const;

export const EffectsPanel: React.FC<EffectsPanelProps> = ({
  projectId,
  editController,
  selection,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [reframeMode, setReframeMode] = useState('smart_crop_center');
  const [effectPreset, setEffectPreset] = useState('cinematic_warm');
  const [applying, setApplying] = useState(false);

  const hasStoryboard = Boolean(editController.storyboardHierarchy?.sequences?.length);
  const selectedShotIds = selection.elementIds.filter((id) => id.startsWith('shot') || id.startsWith('s_'));

  const handleApplyPreset = async () => {
    if (!projectId || !hasStoryboard) return;
    setApplying(true);
    try {
      await editStudioApi.applySmartReframe(projectId, {
        reframeMode,
        effectPreset,
        ...(selectedShotIds.length > 0 ? { shotIds: selectedShotIds } : {}),
      });
      await editController.refresh();
      onRecordEvent?.({
        kind: 'success',
        source: 'Effects',
        title: `Applied ${effectPreset} + ${reframeMode} (${selectedShotIds.length > 0 ? `${selectedShotIds.length} shot(s)` : 'all shots'})`,
      });
      onToast?.('Effect & reframe applied', 'Created new immutable storyboard revision.', 'success');
    } catch (err: any) {
      onToast?.('Apply failed', err?.message || 'Unable to apply preset', 'error');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div data-testid="ew-effects-panel" className="space-y-4">
      {/* Registered Preset Applicator */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--cc-text)]">
            <SlidersHorizontal size={13.5} className="text-[var(--cc-accent)]" aria-hidden="true" />
            <span>Apply Registered Reframe &amp; Effect Preset</span>
          </div>
          <span className="text-[10.5px] font-mono text-[var(--cc-muted)]">
            Scope: {selectedShotIds.length > 0 ? `${selectedShotIds.length} selected shot(s)` : 'All storyboard shots'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Reframe mode"
            value={reframeMode}
            onChange={(e) => setReframeMode(e.target.value)}
            className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
          >
            {REFRAME_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <select
            aria-label="Effect preset"
            value={effectPreset}
            onChange={(e) => setEffectPreset(e.target.value)}
            className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
          >
            {PRESET_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={applying || !hasStoryboard}
            onClick={() => void handleApplyPreset()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {applying ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
            <span>Apply Preset</span>
          </button>
        </div>
      </div>

      {/* Strict Capability Registry */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {REGISTERED_EFFECT_CAPABILITIES.map((eff) => (
          <div
            key={eff.id}
            className={`p-3 rounded-[var(--radius-sm,9px)] border text-[12px] space-y-1 ${
              eff.supported
                ? 'border-[var(--cc-border)] bg-[var(--cc-page)]'
                : 'border-[var(--cc-border)]/60 bg-[var(--cc-sidebar)] opacity-70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-[var(--cc-text)]">{eff.label}</span>
              <span className={`text-[10px] font-mono px-1.5 rounded-full ${
                eff.supported
                  ? 'bg-[var(--cc-success-bg)] text-[var(--cc-success)]'
                  : 'bg-[var(--cc-card)] text-[var(--cc-muted)]'
              }`}>
                {eff.supported ? 'Supported' : 'Unavailable'}
              </span>
            </div>
            <div className="text-[10.5px] text-[var(--cc-muted)]">{eff.group} · {eff.reason}</div>
            {eff.supported && (
              <button
                type="button"
                onClick={() => onSendPromptToComposer(`Apply ${eff.label} to the current selection.`)}
                className="text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer"
              >
                Propose via Composer
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
