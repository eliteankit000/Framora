import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  FileText,
  Loader2,
  Save,
  Sparkles,
} from 'lucide-react';
import { editModeApi, editStudioApi, parseJsonSafe } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface EditingPlanPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  onOpenStoryboard: () => void;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

const PLATFORM_OPTIONS = [
  { value: 'youtube_shorts', label: 'YouTube Shorts' },
  { value: 'instagram_reels', label: 'Instagram Reels' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'pinterest', label: 'Pinterest' },
  { value: 'snapchat', label: 'Snapchat' },
  { value: 'x', label: 'X' },
] as const;

const ASPECT_OPTIONS = ['9:16', '16:9', '1:1'] as const;

const SPEC_GAP_ROLES = [
  'Camera and Motion Analyst (merged into FootageInspectorAgent)',
  'Colour Director (merged into ReferenceStyleAnalyst / StyleRecipeSynthesizer)',
  'SFX Designer (merged into AudioMixPlannerAgent)',
  'Continuity Agent (merged into EditorialQAAgent)',
  'Dependency Agent (deterministic edit-dag.ts + SelectiveEditPlannerAgent)',
];

export const EditingPlanPanel: React.FC<EditingPlanPanelProps> = ({
  projectId,
  editController,
  onOpenStoryboard,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const briefs = Array.isArray(editController.briefs) ? editController.briefs : [];
  const latestBrief = briefs[0] || null;
  const styles = useMemo(
    () => (Array.isArray(editController.stylesList) ? editController.stylesList.filter((s: any) => !s.is_archived) : []),
    [editController.stylesList],
  );

  const [editingBriefId, setEditingBriefId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [editingGoal, setEditingGoal] = useState('');
  const [targetPlatform, setTargetPlatform] = useState('youtube_shorts');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [targetDurationSec, setTargetDurationSec] = useState(30);
  const [styleRecipeId, setStyleRecipeId] = useState<string>('');
  const [captionStyle, setCaptionStyle] = useState('bold_clean');
  const [colorDirection, setColorDirection] = useState('neutral_balanced');
  const [audioDirection, setAudioDirection] = useState('voice_forward_ducking');
  const [removeSilences, setRemoveSilences] = useState(true);
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [agentData, setAgentData] = useState<{ registry: any[]; executions: any[] } | null>(null);
  const [agentError, setAgentError] = useState<string | null>(null);

  useEffect(() => {
    if (!latestBrief || editingBriefId !== null) return;
    setEditingBriefId(String(latestBrief.id));
    setTitle(String(latestBrief.title || 'Editing Plan'));
    setEditingGoal(String(latestBrief.editing_goal || ''));
    setTargetPlatform(String(latestBrief.target_platform || 'youtube_shorts'));
    const ar = latestBrief.aspect_ratio;
    setAspectRatio(ar === '16:9' || ar === '1:1' ? ar : '9:16');
    setTargetDurationSec(Number(latestBrief.target_duration_sec || 30));
    setStyleRecipeId(String(latestBrief.style_recipe_id || ''));
    setCaptionStyle(String(latestBrief.caption_style || 'bold_clean'));
    setColorDirection(String(latestBrief.color_direction || 'neutral_balanced'));
    setAudioDirection(String(latestBrief.audio_direction || 'voice_forward_ducking'));
  }, [latestBrief, editingBriefId]);

  useEffect(() => {
    if (!agentsOpen || agentData) return;
    let active = true;
    editModeApi
      .getAgents()
      .then((res) => {
        if (active) setAgentData({ registry: res.registry || [], executions: res.executions || [] });
      })
      .catch((err: any) => {
        if (active) setAgentError(err?.message || 'Unable to load agent registry');
      });
    return () => {
      active = false;
    };
  }, [agentsOpen, agentData]);

  const clarifications = latestBrief
    ? parseJsonSafe<string[]>(latestBrief.clarification_questions_json, [])
    : [];
  const mediaCount = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media.length : 0;

  const handleSaveBrief = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !title.trim() || !editingGoal.trim()) return;
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        editingGoal: editingGoal.trim(),
        targetPlatform,
        aspectRatio,
        targetDurationSec: Math.max(2, Math.min(600, Math.round(Number(targetDurationSec) || 30))),
        styleRecipeId: styleRecipeId || null,
        captionStyle: captionStyle.trim() || 'bold_clean',
        colorDirection: colorDirection.trim() || 'neutral_balanced',
        audioDirection: audioDirection.trim() || 'voice_forward_ducking',
      };
      if (editingBriefId && briefs.some((b: any) => b.id === editingBriefId)) {
        await editStudioApi.updateBrief(projectId, editingBriefId, payload);
        onRecordEvent?.({ kind: 'success', source: 'Editing Plan', title: `Updated brief "${payload.title}"` });
        onToast?.('Editing brief updated', 'Clarification checks refreshed.', 'success');
      } else {
        const res = await editStudioApi.createBrief(projectId, payload);
        if (res?.brief?.id) setEditingBriefId(String(res.brief.id));
        onRecordEvent?.({ kind: 'success', source: 'Editing Plan', title: `Saved brief "${payload.title}"` });
        onToast?.('Editing brief saved', 'Ready to draft a source-grounded storyboard.', 'success');
      }
      await editController.refresh();
    } catch (err: any) {
      onToast?.('Brief save failed', err?.message || 'Unable to save editing brief', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleStartNewBrief = () => {
    setEditingBriefId('');
    setTitle('');
    setEditingGoal('');
    setTargetPlatform('youtube_shorts');
    setAspectRatio('9:16');
    setTargetDurationSec(30);
    setStyleRecipeId('');
    setCaptionStyle('bold_clean');
    setColorDirection('neutral_balanced');
    setAudioDirection('voice_forward_ducking');
  };

  const handleGenerateStoryboard = async () => {
    if (!projectId) return;
    setGenerating(true);
    try {
      await editStudioApi.generateStoryboard(projectId, {
        editBriefId: editingBriefId || latestBrief?.id || null,
        styleRecipeId: styleRecipeId || latestBrief?.style_recipe_id || null,
        goal: editingGoal.trim() || latestBrief?.editing_goal || 'Edited deliverable',
        aspectRatio,
        targetDurationSec: Math.max(2, Math.min(600, Math.round(Number(targetDurationSec) || 30))),
        removeSilences,
      });
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'Editing Plan', title: 'Generated new storyboard revision' });
      onToast?.('Storyboard generated', 'Review scenes, shots, and locks before approving the manifest hash.', 'success');
      onOpenStoryboard();
    } catch (err: any) {
      onToast?.('Storyboard generation failed', err?.message || 'Upload footage and verify brief first.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div data-testid="ew-editing-plan-panel" className="space-y-4">
      {/* Missing info / clarifications */}
      {clarifications.length > 0 && (
        <div
          role="alert"
          data-testid="ew-plan-clarifications"
          className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] text-[11px] text-[var(--cc-warn)] space-y-1"
        >
          <div className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>Missing info / clarification checks ({clarifications.length})</span>
          </div>
          <ul className="list-disc pl-4 space-y-0.5">
            {clarifications.map((q, idx) => (
              <li key={idx}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Brief Editor Form */}
      <form
        onSubmit={(e) => void handleSaveBrief(e)}
        data-testid="ew-brief-form"
        className="p-3.5 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--cc-text)]">
            <FileText size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />
            <span>{editingBriefId ? 'Edit Active Brief' : 'Create Editing Brief'}</span>
          </div>
          <div className="flex items-center gap-2">
            {briefs.length > 0 && (
              <button
                type="button"
                onClick={handleStartNewBrief}
                className="text-[11px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
              >
                New brief
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onSendPromptToComposer(
                  'Help refine my Editing Plan brief: objective, target audience, pacing, B-roll plan, and audio mix.',
                )
              }
              className="text-[11px] text-[var(--cc-accent)] hover:underline cursor-pointer"
            >
              Ask Composer
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)]">
            <span>Brief Title</span>
            <input
              type="text"
              data-testid="ew-brief-title-input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Launch Reel Cut v1"
              className="w-full h-8 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[12px] text-[var(--cc-text)]"
            />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)]">
            <span>Target Platform</span>
            <select
              aria-label="Target platform"
              data-testid="ew-brief-platform-select"
              value={targetPlatform}
              onChange={(e) => setTargetPlatform(e.target.value)}
              className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
            >
              {PLATFORM_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="block space-y-1 text-[11px] text-[var(--cc-muted)]">
          <span>Editing Goal &amp; Creative Constraints</span>
          <textarea
            rows={3}
            data-testid="ew-brief-goal-input"
            value={editingGoal}
            onChange={(e) => setEditingGoal(e.target.value)}
            placeholder="Describe objective, audience, pacing, B-roll cues, caption rules, and anything to preserve or avoid…"
            className="w-full p-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[12px] text-[var(--cc-text)] resize-y"
          />
        </label>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)]">
            <span>Aspect Ratio</span>
            <select
              aria-label="Aspect ratio"
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as '9:16' | '16:9' | '1:1')}
              className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
            >
              {ASPECT_OPTIONS.map((ar) => (
                <option key={ar} value={ar}>
                  {ar}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)]">
            <span>Duration (s)</span>
            <input
              type="number"
              min={2}
              max={600}
              data-testid="ew-brief-duration-input"
              value={targetDurationSec}
              onChange={(e) => setTargetDurationSec(Number(e.target.value))}
              className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[12px] text-[var(--cc-text)]"
            />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)] col-span-2">
            <span>Bound Style Recipe</span>
            <select
              aria-label="Bound style recipe"
              value={styleRecipeId}
              onChange={(e) => setStyleRecipeId(e.target.value)}
              className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
            >
              <option value="">None (adaptive default)</option>
              {styles.map((st: any) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)]">
            <span>Caption Style</span>
            <input
              type="text"
              value={captionStyle}
              onChange={(e) => setCaptionStyle(e.target.value)}
              className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)]"
            />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)]">
            <span>Colour Direction</span>
            <input
              type="text"
              value={colorDirection}
              onChange={(e) => setColorDirection(e.target.value)}
              className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)]"
            />
          </label>
          <label className="space-y-1 text-[11px] text-[var(--cc-muted)]">
            <span>Audio Direction</span>
            <input
              type="text"
              value={audioDirection}
              onChange={(e) => setAudioDirection(e.target.value)}
              className="w-full h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[11.5px] text-[var(--cc-text)]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={removeSilences}
              onChange={(e) => setRemoveSilences(e.target.checked)}
              className="accent-[var(--cc-accent)]"
            />
            <span>Trim detected dead air / silence pauses</span>
          </label>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              data-testid="ew-save-brief-btn"
              disabled={saving || !title.trim() || !editingGoal.trim()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)] font-medium cursor-pointer disabled:opacity-45"
            >
              {saving ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Save size={13} aria-hidden="true" />}
              <span>{editingBriefId && briefs.some((b: any) => b.id === editingBriefId) ? 'Update Brief' : 'Save Brief'}</span>
            </button>
            <button
              type="button"
              data-testid="ew-generate-storyboard-btn"
              disabled={generating || mediaCount === 0}
              title={mediaCount === 0 ? 'Upload footage in Media first' : 'Draft a source-grounded storyboard'}
              onClick={() => void handleGenerateStoryboard()}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {generating ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
              <span>Generate Storyboard</span>
            </button>
          </div>
        </div>
      </form>

      {/* Saved Briefs List */}
      {briefs.length > 0 && (
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
            <Clapperboard size={11.5} aria-hidden="true" />
            <span>Saved Briefs ({briefs.length})</span>
          </div>
          <div className="space-y-1.5">
            {briefs.map((b: any) => {
              const selected = editingBriefId === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  data-testid={`ew-brief-card-${b.id}`}
                  onClick={() => {
                    setEditingBriefId(String(b.id));
                    setTitle(String(b.title || ''));
                    setEditingGoal(String(b.editing_goal || ''));
                    setTargetPlatform(String(b.target_platform || 'youtube_shorts'));
                    setAspectRatio(b.aspect_ratio === '16:9' || b.aspect_ratio === '1:1' ? b.aspect_ratio : '9:16');
                    setTargetDurationSec(Number(b.target_duration_sec || 30));
                    setStyleRecipeId(String(b.style_recipe_id || ''));
                    setCaptionStyle(String(b.caption_style || 'bold_clean'));
                    setColorDirection(String(b.color_direction || 'neutral_balanced'));
                    setAudioDirection(String(b.audio_direction || 'voice_forward_ducking'));
                  }}
                  className={`w-full text-left p-2.5 rounded-[var(--radius-sm,9px)] border space-y-1 cursor-pointer ${
                    selected
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent-subtle)]/25'
                      : 'border-[var(--cc-border)] bg-[var(--cc-page)] hover:border-[var(--cc-border-strong)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-[var(--cc-text)] truncate">{b.title}</span>
                    <span className="text-[10px] font-mono text-[var(--cc-muted)] shrink-0">
                      {b.status || 'draft'} · {b.aspect_ratio} · {b.target_duration_sec}s
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--cc-muted)] line-clamp-2">{b.editing_goal}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Collapsible Bounded Specialist Agent Registry */}
      <div className="rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] overflow-hidden">
        <button
          type="button"
          data-testid="ew-agents-toggle"
          aria-expanded={agentsOpen}
          onClick={() => setAgentsOpen((v) => !v)}
          className="w-full px-3 py-2 flex items-center justify-between gap-2 text-[11.5px] font-medium text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            <Bot size={13.5} className="text-[var(--cc-accent)]" aria-hidden="true" />
            <span>Bounded Edit Agents Registry (15 registered)</span>
          </span>
          {agentsOpen ? <ChevronDown size={13.5} aria-hidden="true" /> : <ChevronRight size={13.5} aria-hidden="true" />}
        </button>

        {agentsOpen && (
          <div className="p-3 border-t border-[var(--cc-border)] space-y-2.5 text-[11px]">
            {agentError && <div className="text-[var(--cc-danger)]">{agentError}</div>}
            {!agentData && !agentError && <div className="text-[var(--cc-muted)]">Loading registry…</div>}
            {agentData && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto claude-scroll">
                  {agentData.registry.map((ag: any) => (
                    <div
                      key={ag.name}
                      className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] space-y-0.5"
                    >
                      <div className="font-mono text-[10.5px] text-[var(--cc-text)]">{ag.name}</div>
                      <div className="text-[10.5px] text-[var(--cc-muted)] line-clamp-2">{ag.purpose}</div>
                    </div>
                  ))}
                </div>
                <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] text-[var(--cc-muted)] space-y-0.5">
                  <div className="font-mono uppercase text-[9.5px] text-[var(--cc-subtle)]">
                    Role Mapping vs EDITMODE.md Section 12
                  </div>
                  {SPEC_GAP_ROLES.map((line) => (
                    <div key={line}>• {line}</div>
                  ))}
                </div>
                <div className="text-[10.5px] font-mono text-[var(--cc-subtle)]">
                  Recent agent runs recorded: {agentData.executions.length}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
