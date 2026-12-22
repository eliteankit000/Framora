import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { editStudioApi, parseJsonSafe, workspaceApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface ReferencesPanelProps {
  projectId: string;
  editController: EditWorkspaceController;
  onOpenStyles: () => void;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

const REF_ROLES = [
  { value: 'overall', label: 'Overall (All dimensions)' },
  { value: 'rhythm', label: 'Rhythm & Pacing' },
  { value: 'color', label: 'Colour Grade' },
  { value: 'sound', label: 'Sound & Audio Mix' },
  { value: 'typography', label: 'Typography & Captions' },
  { value: 'transitions', label: 'Transitions' },
] as const;

const APP_MODES = [
  { value: 'close_style_match', label: 'Close Style Match' },
  { value: 'enhanced_style', label: 'Enhanced Style' },
  { value: 'original_interpretation', label: 'Original Interpretation' },
  { value: 'custom_hybrid', label: 'Custom Hybrid' },
] as const;

type RefRole = (typeof REF_ROLES)[number]['value'];
type AppMode = (typeof APP_MODES)[number]['value'];

export const ReferencesPanel: React.FC<ReferencesPanelProps> = ({
  projectId,
  editController,
  onOpenStyles,
  onSendPromptToComposer,
  onRecordEvent,
  onToast,
}) => {
  const [roleByAsset, setRoleByAsset] = useState<Record<string, RefRole>>({});
  const [recipeName, setRecipeName] = useState('');
  const [recipeDescription, setRecipeDescription] = useState('');
  const [applicationMode, setApplicationMode] = useState<AppMode>('close_style_match');
  const [analyzeRightsConfirmed, setAnalyzeRightsConfirmed] = useState(false);
  const [uploadRightsConfirmed, setUploadRightsConfirmed] = useState(false);
  const [uploadKind, setUploadKind] = useState<'reference_video' | 'reference_image'>('reference_video');
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const referenceRows = useMemo(
    () =>
      mediaRows.filter((m: any) =>
        ['reference_video', 'reference_image', 'music'].includes(String(m.media_role || '')),
      ),
    [mediaRows],
  );

  // Detect multi-reference role overlaps to surface conflicts honestly
  const roleConflicts = useMemo(() => {
    const counts = new Map<string, string[]>();
    for (const r of referenceRows) {
      const assigned = roleByAsset[r.asset_id] || 'overall';
      const list = counts.get(assigned) || [];
      list.push(String(r.original_name || r.asset_id));
      counts.set(assigned, list);
    }
    const items: Array<{ role: string; names: string[] }> = [];
    for (const [role, names] of counts.entries()) {
      if (names.length > 1) items.push({ role, names });
    }
    return items;
  }, [referenceRows, roleByAsset]);

  const stylesWithEvidence = Array.isArray(editController.stylesList) ? editController.stylesList : [];
  const latestRecipeConflicts = useMemo(() => {
    const detail = editController.selectedStyleDetail;
    if (!detail?.revisions?.[0]) return [];
    return parseJsonSafe<any[]>(detail.revisions[0].conflicts_json, []);
  }, [editController.selectedStyleDetail]);

  const handleUploadRef = async (files: FileList | null) => {
    if (!files || files.length === 0 || !projectId) return;
    setUploading(true);
    try {
      for (const file of Array.from(files)) {
        const up = await workspaceApi.uploadAsset(file, { projectId, kind: uploadKind });
        await editStudioApi.registerMedia(projectId, {
          assetId: up.asset.id,
          mediaRole: uploadKind,
          sourceOrigin: 'uploaded',
          rightsConfirmed: uploadRightsConfirmed,
        });
        onRecordEvent?.({ kind: 'success', source: 'References', title: `Added reference ${file.name}` });
      }
      await editController.refresh();
      onToast?.('Reference uploaded', 'Assign a role and confirm rights before extraction.', 'success');
    } catch (err: any) {
      onToast?.('Reference upload failed', err?.message || 'Unable to upload reference', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleRights = async (mediaId: string, nextValue: boolean) => {
    setRowBusyId(mediaId);
    try {
      await editStudioApi.updateMedia(projectId, mediaId, { rightsConfirmed: nextValue });
      await editController.refresh();
    } catch (err: any) {
      onToast?.('Update failed', err?.message || 'Unable to update reference rights', 'error');
    } finally {
      setRowBusyId(null);
    }
  };

  const handleExtractRecipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (referenceRows.length === 0 || !recipeName.trim() || !analyzeRightsConfirmed) return;
    setAnalyzing(true);
    try {
      const references = referenceRows.map((r: any) => ({
        assetId: String(r.asset_id),
        role: roleByAsset[r.asset_id] || 'overall',
      }));
      const res = await editStudioApi.analyzeStyle({
        projectId,
        name: recipeName.trim(),
        description: recipeDescription.trim(),
        applicationMode,
        references,
        rightsConfirmed: true,
      });
      setRecipeName('');
      setRecipeDescription('');
      if (res?.style?.id) {
        await editController.inspectStyle(String(res.style.id));
      }
      await editController.refresh();
      onRecordEvent?.({ kind: 'success', source: 'References', title: `Extracted style recipe: ${res?.style?.name || recipeName}` });
      onToast?.('Style recipe extracted', 'Review revisions and approve in the Styles panel.', 'success');
    } catch (err: any) {
      onToast?.('Extraction failed', err?.message || 'Unable to analyze reference style', 'error');
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div data-testid="ew-references-panel" className="space-y-4">
      {/* Copyright & limitations disclosure */}
      <div className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)] text-[11px] text-[var(--cc-info)] space-y-0.5">
        <div className="font-medium">Copyright & Reference Limits</div>
        <div>
          Reference analysis extracts abstract editing characteristics (pacing, cut cadence, transitions, colour balance, audio dynamics). It never copies protected footage, logos, music, scripts, or creator identities.
        </div>
      </div>

      {/* Reference Upload */}
      <div className="p-3 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="ew-ref-upload-type" className="text-[11px] font-mono text-[var(--cc-muted)]">Type</label>
          <select
            id="ew-ref-upload-type"
            value={uploadKind}
            onChange={(e) => setUploadKind(e.target.value as 'reference_video' | 'reference_image')}
            className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
          >
            <option value="reference_video">Reference Video</option>
            <option value="reference_image">Reference Image / Moodboard</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
            <input
              type="checkbox"
              checked={uploadRightsConfirmed}
              onChange={(e) => setUploadRightsConfirmed(e.target.checked)}
              className="accent-[var(--cc-accent)]"
            />
            <span>Licensed / authorized reference</span>
          </label>

          <input
            ref={fileRef}
            type="file"
            multiple
            accept="video/*,image/*"
            data-testid="ew-ref-file-input"
            onChange={(e) => {
              void handleUploadRef(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45"
          >
            {uploading ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Upload size={13} aria-hidden="true" />}
            <span>Add reference</span>
          </button>
        </div>
        <p className="text-[10.5px] text-[var(--cc-muted)]">
          Audio files uploaded as Music in Media also appear below as optional sound-reference candidates.
        </p>
      </div>

      {/* Reference List & Role Assignment */}
      {referenceRows.length === 0 ? (
        <div className="p-6 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center space-y-1.5">
          <Bookmark size={20} className="mx-auto text-[var(--cc-muted)]" aria-hidden="true" />
          <p className="text-[12.5px] font-medium text-[var(--cc-text)]">No reference files attached yet</p>
          <p className="text-[11.5px] text-[var(--cc-muted)]">Upload reference videos or images above to assign pacing, colour, sound, typography, or transition responsibilities.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {referenceRows.map((ref: any) => {
            const roleVal = roleByAsset[ref.asset_id] || 'overall';
            const busy = rowBusyId === ref.id;
            return (
              <div
                key={ref.id}
                data-testid={`ew-ref-item-${ref.asset_id}`}
                className="p-3 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-[var(--cc-text)] truncate">{ref.original_name || ref.asset_id}</div>
                  <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                    {ref.media_role} · Inspection: {ref.inspection_status || 'pending'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1 text-[10.5px] text-[var(--cc-muted)]">
                    <span>Responsibility</span>
                    <select
                      aria-label={`Responsibility for ${ref.original_name || ref.asset_id}`}
                      value={roleVal}
                      onChange={(e) =>
                        setRoleByAsset((prev) => ({
                          ...prev,
                          [ref.asset_id]: e.target.value as RefRole,
                        }))
                      }
                      className="h-7 px-1.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)]"
                    >
                      {REF_ROLES.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleToggleRights(ref.id, !ref.rights_confirmed)}
                    className={`inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-xs,6px)] border text-[10.5px] cursor-pointer ${
                      ref.rights_confirmed
                        ? 'border-[var(--cc-success)]/45 bg-[var(--cc-success-bg)] text-[var(--cc-success)]'
                        : 'border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]'
                    }`}
                  >
                    {ref.rights_confirmed ? <CheckCircle2 size={11} aria-hidden="true" /> : <ShieldCheck size={11} aria-hidden="true" />}
                    <span>{ref.rights_confirmed ? 'Rights confirmed' : 'Confirm rights'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Multi-reference conflicts / precedence notice */}
      {roleConflicts.length > 0 && (
        <div
          role="alert"
          data-testid="ew-ref-conflicts"
          className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] text-[11px] text-[var(--cc-warn)] space-y-1"
        >
          <div className="inline-flex items-center gap-1.5 font-medium">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>Multiple references share the same responsibility</span>
          </div>
          {roleConflicts.map((c) => (
            <div key={c.role}>
              <strong>{c.role}</strong>: {c.names.join(', ')} — first listed takes precedence unless you assign distinct roles.
            </div>
          ))}
        </div>
      )}

      {latestRecipeConflicts.length > 0 && (
        <div className="p-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] space-y-1">
          <div className="font-mono text-[10px] uppercase text-[var(--cc-muted)]">Detected Recipe Conflicts</div>
          {latestRecipeConflicts.map((c: any, idx: number) => (
            <div key={idx} className="text-[var(--cc-warn)]">
              {typeof c === 'string' ? c : c.summary || c.message || JSON.stringify(c)}
            </div>
          ))}
        </div>
      )}

      {/* 12-Step Style Recipe Extraction Form */}
      <form
        onSubmit={(e) => void handleExtractRecipe(e)}
        data-testid="ew-extract-style-form"
        className="p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--cc-text)]">
            <Sparkles size={13.5} className="text-[var(--cc-accent)]" aria-hidden="true" />
            <span>Extract Editing Style Recipe (E3)</span>
          </div>
          {stylesWithEvidence.length > 0 && (
            <button
              type="button"
              onClick={onOpenStyles}
              className="text-[11px] text-[var(--cc-accent)] hover:underline cursor-pointer"
            >
              Open Style Library ({stylesWithEvidence.length})
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <input
            type="text"
            data-testid="ew-style-name-input"
            value={recipeName}
            onChange={(e) => setRecipeName(e.target.value)}
            placeholder="Recipe name (e.g. Fast Docu Cut)"
            className="h-8 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[12px] text-[var(--cc-text)]"
          />
          <select
            aria-label="Style application mode"
            value={applicationMode}
            onChange={(e) => setApplicationMode(e.target.value as AppMode)}
            className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[12px] text-[var(--cc-text)]"
          >
            {APP_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <input
          type="text"
          value={recipeDescription}
          onChange={(e) => setRecipeDescription(e.target.value)}
          placeholder="Optional notes on rhythm, transitions, or grading intent…"
          className="w-full h-8 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[12px] text-[var(--cc-text)]"
        />

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
          <input
            type="checkbox"
            data-testid="ew-analyze-rights-checkbox"
            checked={analyzeRightsConfirmed}
            onChange={(e) => setAnalyzeRightsConfirmed(e.target.checked)}
            className="accent-[var(--cc-accent)]"
          />
          <span>I confirm rights to analyze these references for abstract editing rules only.</span>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            data-testid="ew-extract-style-btn"
            disabled={analyzing || referenceRows.length === 0 || !recipeName.trim() || !analyzeRightsConfirmed}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[12px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {analyzing ? <Loader2 size={13} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />}
            <span>Analyze References & Create Recipe</span>
          </button>
          <button
            type="button"
            onClick={() => onSendPromptToComposer('Analyze my uploaded reference videos and summarize pacing, color grade, transitions, and audio mix.')}
            className="h-8 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[11.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
          >
            Ask Composer
          </button>
        </div>
      </form>
    </div>
  );
};
