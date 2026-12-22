import React, { useRef, useState } from 'react';
import { Film, Loader2, Play, Plus, RotateCw, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import type { AspectRatio, Attachment } from '../types';

export type ReSourceRole =
  | 'overall'
  | 'pacing'
  | 'color'
  | 'typography'
  | 'transitions'
  | 'audio'
  | 'camera';

export type ReUniversalResourceType =
  | 'video'
  | 'image'
  | 'audio'
  | 'script'
  | 'document'
  | 'instruction'
  | 'production_asset'
  | 'style_package'
  | 'other';

export interface ReStagedReference {
  attachment: Attachment;
  role: ReSourceRole;
  resourceType?: ReUniversalResourceType;
  userLabel?: string;
  purposeNote?: string;
  focusStartSec?: string;
  focusEndSec?: string;
  passageRange?: string;
}

const ROLE_OPTIONS: Array<{ value: ReSourceRole; label: string }> = [
  { value: 'overall', label: 'Overall style' },
  { value: 'pacing', label: 'Pacing & cuts' },
  { value: 'color', label: 'Color & grade' },
  { value: 'transitions', label: 'Transitions' },
  { value: 'audio', label: 'Audio & beat' },
  { value: 'typography', label: 'Captions zone' },
  { value: 'camera', label: 'Framing' },
];

const RESOURCE_TYPE_OPTIONS: Array<{ value: ReUniversalResourceType; label: string }> = [
  { value: 'video', label: 'Video clip' },
  { value: 'image', label: 'Image / frame' },
  { value: 'audio', label: 'Audio / music' },
  { value: 'script', label: 'Script' },
  { value: 'document', label: 'Document' },
  { value: 'instruction', label: 'Instruction' },
  { value: 'production_asset', label: 'Asset / font / SVG' },
  { value: 'style_package', label: 'Style JSON' },
  { value: 'other', label: 'Other' },
];

export interface ReverseReferenceUploadControlProps {
  stagedRefs: ReStagedReference[];
  rightsConfirmed: boolean;
  onToggleRights: (next: boolean) => void;
  onAddFiles: (files: FileList) => void;
  onChangeRole: (id: string, role: ReSourceRole) => void;
  onChangeResourceType?: (id: string, resourceType: ReUniversalResourceType) => void;
  onUpdateRefMeta?: (
    id: string,
    patch: Partial<Pick<ReStagedReference, 'userLabel' | 'purposeNote' | 'focusStartSec' | 'focusEndSec' | 'passageRange'>>,
  ) => void;
  onRemoveRef: (id: string) => void;
  onRetryRef: (att: Attachment) => void;
  onStartAnalysis: () => void;
  analyzing: boolean;
  // Style-level brief inputs (exposed inside Right Panel Style Studio & Inputs)
  showBriefInputs?: boolean;
  styleName?: string;
  onChangeStyleName?: (name: string) => void;
  modeGoal?: 'extract_style' | 'build_template' | 'style_and_template';
  onChangeModeGoal?: (goal: 'extract_style' | 'build_template' | 'style_and_template') => void;
  targetAspectRatio?: AspectRatio;
  onChangeTargetAspectRatio?: (ratio: AspectRatio) => void;
  briefNotes?: string;
  onChangeBriefNotes?: (notes: string) => void;
  activeSetId?: string | null;
  onAddToActiveSet?: () => void;
}

/**
 * Universal Multi-Resource Staging & Style Brief Input Control hosted in the
 * Reverse Engineering workspace tabs for FRM-051 style creation.
 */
export const ReverseReferenceUploadControl: React.FC<ReverseReferenceUploadControlProps> = ({
  stagedRefs,
  rightsConfirmed,
  onToggleRights,
  onAddFiles,
  onChangeRole,
  onChangeResourceType,
  onUpdateRefMeta,
  onRemoveRef,
  onRetryRef,
  onStartAnalysis,
  analyzing,
  showBriefInputs = false,
  styleName = '',
  onChangeStyleName,
  modeGoal = 'style_and_template',
  onChangeModeGoal,
  targetAspectRatio = '9:16',
  onChangeTargetAspectRatio,
  briefNotes = '',
  onChangeBriefNotes,
  activeSetId = null,
  onAddToActiveSet,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [openMetaId, setOpenMetaId] = useState<string | null>(null);

  const hasUploading = stagedRefs.some(
    (r) => r.attachment.status === 'uploading' || r.attachment.status === 'processing',
  );
  const readyCount = stagedRefs.filter((r) => r.attachment.status === 'ready').length;
  const canAnalyze = readyCount > 0 && rightsConfirmed && !hasUploading && !analyzing;

  return (
    <div
      data-testid="re-studio-upload-dock"
      className="flex flex-col gap-2.5 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/70 p-3 text-left"
    >
      {showBriefInputs && (
        <div className="space-y-2 pb-2.5 border-b border-[var(--cc-border)]">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="block space-y-1 sm:col-span-1">
              <span className="text-[10.5px] font-medium text-[var(--cc-muted)]">Style Name</span>
              <input
                type="text"
                data-testid="re-input-style-name"
                value={styleName}
                onChange={(e) => onChangeStyleName?.(e.target.value)}
                placeholder="e.g. Fast Kinetic Tech Reel"
                maxLength={120}
                className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-border-strong)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[10.5px] font-medium text-[var(--cc-muted)]">Creation Goal</span>
              <select
                data-testid="re-input-mode-goal"
                value={modeGoal}
                onChange={(e) =>
                  onChangeModeGoal?.(
                    e.target.value as 'extract_style' | 'build_template' | 'style_and_template',
                  )
                }
                className="w-full px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] focus:outline-none"
              >
                <option value="style_and_template">Extract Style + Template</option>
                <option value="extract_style">Extract Style Profile</option>
                <option value="build_template">Build Video Template</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[10.5px] font-medium text-[var(--cc-muted)]">Target Aspect Ratio</span>
              <select
                data-testid="re-input-aspect-ratio"
                value={targetAspectRatio}
                onChange={(e) => onChangeTargetAspectRatio?.(e.target.value as AspectRatio)}
                className="w-full px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] focus:outline-none"
              >
                <option value="9:16">9:16 (Vertical Reels/Shorts)</option>
                <option value="16:9">16:9 (Widescreen YouTube)</option>
                <option value="4:5">4:5 (Social Portrait)</option>
                <option value="1:1">1:1 (Square)</option>
              </select>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[10.5px] font-medium text-[var(--cc-muted)]">
              Creative Rules, Priorities &amp; Exclusions
            </span>
            <textarea
              data-testid="re-input-brief-notes"
              rows={2}
              value={briefNotes}
              onChange={(e) => onChangeBriefNotes?.(e.target.value)}
              maxLength={1200}
              placeholder="e.g. Prioritize hook pacing from Clip 1 (00:00–00:04), warm amber highlight palette, bold bottom captions; exclude heavy zoom blur..."
              className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] text-[var(--cc-text)] resize-y focus:outline-none focus:border-[var(--cc-border-strong)]"
            />
          </label>
        </div>
      )}

      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            data-testid="re-studio-upload-trigger"
            onClick={() => inputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[11.5px] font-medium text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] transition-colors cursor-pointer shrink-0 focus:outline-none"
            title="Upload one or more reference clips, images, audio, scripts, or style assets (1–8)"
          >
            <Plus size={12} strokeWidth={2.1} className="text-[var(--cc-text)]" />
            <Film size={12} strokeWidth={1.75} className="text-[var(--cc-muted)]" />
            <span>
              {stagedRefs.length === 0 ? 'Stage reference clips' : `References (${stagedRefs.length})`}
            </span>
          </button>

          <input
            ref={inputRef}
            data-testid="re-studio-file-input"
            type="file"
            accept="video/*,image/*,audio/*,.mp4,.mov,.webm,.mkv,.jpg,.jpeg,.png,.webp,.mp3,.wav,.m4a,.aac,.txt,.md,.json,.srt,.vtt,.svg,.ttf,.otf,.woff,.woff2,.pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onAddFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />

          <span className="text-[11px] text-[var(--cc-muted)]">
            {stagedRefs.length === 0
              ? 'Upload 1–8 references (video, image, audio, script, JSON) with per-resource focus'
              : `${readyCount} ready${stagedRefs.length > 1 ? ' · multi-resource provenance enabled' : ''}`}
          </span>
        </div>
      </div>

      {stagedRefs.length > 0 && (
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex flex-col gap-1.5">
            {stagedRefs.map((staged) => {
              const { attachment, role } = staged;
              const metaOpen = openMetaId === attachment.id;
              return (
                <div
                  key={attachment.id}
                  data-testid={`re-ref-chip-${attachment.name}`}
                  className={`rounded-md border text-[11px] bg-[var(--cc-card)] text-[var(--cc-text)] p-2 space-y-1.5 ${
                    attachment.status === 'error'
                      ? 'border-rose-500/50 bg-rose-500/10'
                      : 'border-[var(--cc-border)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {attachment.status === 'uploading' || attachment.status === 'processing' ? (
                        <Loader2 size={11} className="animate-spin text-[var(--cc-muted)] shrink-0" />
                      ) : (
                        <Film size={11} className="text-[var(--cc-muted)] shrink-0" />
                      )}

                      <span className="font-mono truncate max-w-[150px]" title={attachment.name}>
                        {staged.userLabel?.trim() || attachment.name}
                      </span>

                      {attachment.status === 'uploading' && (
                        <span className="text-[10px] text-[var(--cc-muted)]">{attachment.progress ?? 0}%</span>
                      )}
                      {attachment.status === 'processing' && (
                        <span className="text-[10px] text-amber-400">Probing</span>
                      )}
                      {attachment.status === 'error' && (
                        <button
                          type="button"
                          onClick={() => onRetryRef(attachment)}
                          className="p-0.5 text-rose-400 hover:text-rose-300"
                          title={attachment.error || 'Retry upload'}
                        >
                          <RotateCw size={10} />
                        </button>
                      )}

                      {attachment.duration && (
                        <span className="text-[10px] font-mono text-[var(--cc-muted)]">
                          {attachment.duration}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1 flex-wrap">
                      {onChangeResourceType && (
                        <select
                          value={staged.resourceType || 'video'}
                          aria-label={`Resource type for ${attachment.name}`}
                          onChange={(e) =>
                            onChangeResourceType(attachment.id, e.target.value as ReUniversalResourceType)
                          }
                          className="bg-[var(--cc-sidebar)] border border-[var(--cc-border)] rounded-sm px-1.5 py-0.5 text-[10px] text-[var(--cc-text)] focus:outline-none"
                        >
                          {RESOURCE_TYPE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      )}

                      <select
                        value={role}
                        aria-label={`Reference focus role for ${attachment.name}`}
                        onChange={(e) => onChangeRole(attachment.id, e.target.value as ReSourceRole)}
                        className="bg-[var(--cc-sidebar)] border border-[var(--cc-border)] rounded-sm px-1.5 py-0.5 text-[10px] text-[var(--cc-text)] focus:outline-none"
                      >
                        {ROLE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>

                      {onUpdateRefMeta && (
                        <button
                          type="button"
                          onClick={() => setOpenMetaId(metaOpen ? null : attachment.id)}
                          title="Set label, timestamp focus, or purpose note"
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm border text-[10px] cursor-pointer ${
                            metaOpen
                              ? 'border-[var(--cc-accent)] text-[var(--cc-text)] bg-[var(--cc-accent)]/12'
                              : 'border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                          }`}
                        >
                          <SlidersHorizontal size={10} />
                          <span>Focus</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onRemoveRef(attachment.id)}
                        title="Remove reference"
                        className="p-0.5 text-[var(--cc-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <X size={11} />
                      </button>
                    </div>
                  </div>

                  {metaOpen && onUpdateRefMeta && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1.5 border-t border-[var(--cc-border)]/70">
                      <input
                        type="text"
                        value={staged.userLabel || ''}
                        onChange={(e) => onUpdateRefMeta(attachment.id, { userLabel: e.target.value })}
                        placeholder="Resource label (e.g. Hook Cuts)"
                        maxLength={120}
                        className="px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-page)] text-[10.5px] focus:outline-none"
                      />
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          max={7200}
                          step={0.5}
                          value={staged.focusStartSec || ''}
                          onChange={(e) => onUpdateRefMeta(attachment.id, { focusStartSec: e.target.value })}
                          placeholder="Start s"
                          className="w-1/2 px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-page)] text-[10.5px] font-mono focus:outline-none"
                        />
                        <input
                          type="number"
                          min={0}
                          max={7200}
                          step={0.5}
                          value={staged.focusEndSec || ''}
                          onChange={(e) => onUpdateRefMeta(attachment.id, { focusEndSec: e.target.value })}
                          placeholder="End s"
                          className="w-1/2 px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-page)] text-[10.5px] font-mono focus:outline-none"
                        />
                      </div>
                      <input
                        type="text"
                        value={staged.passageRange || ''}
                        onChange={(e) => onUpdateRefMeta(attachment.id, { passageRange: e.target.value })}
                        placeholder="Passage / frames (e.g. lines 1-24)"
                        maxLength={160}
                        className="px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-page)] text-[10.5px] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={staged.purposeNote || ''}
                        onChange={(e) => onUpdateRefMeta(attachment.id, { purposeNote: e.target.value })}
                        placeholder="Purpose (what to extract from this item)"
                        maxLength={500}
                        className="px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-page)] text-[10.5px] focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-2 flex-wrap px-0.5 pt-0.5">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer select-none">
              <input
                type="checkbox"
                data-testid="re-rights-checkbox"
                checked={rightsConfirmed}
                aria-checked={rightsConfirmed}
                onChange={(e) => onToggleRights(e.target.checked)}
                className="accent-neutral-300 rounded"
              />
              <ShieldCheck size={12} className="text-emerald-400 shrink-0" />
              <span>I have rights to analyze these references (extract style structure only)</span>
            </label>

            <div className="flex items-center gap-1.5 flex-wrap">
              {activeSetId && onAddToActiveSet && (
                <button
                  type="button"
                  data-testid="re-add-to-set-btn"
                  disabled={!canAnalyze}
                  onClick={onAddToActiveSet}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[11px] font-medium text-[var(--cc-text)] disabled:opacity-40 cursor-pointer"
                >
                  <Plus size={11} />
                  <span>Add to Active Set</span>
                </button>
              )}

              <button
                type="button"
                data-testid="re-start-analysis-btn"
                disabled={!canAnalyze}
                onClick={onStartAnalysis}
                className="cc-btn-accent inline-flex items-center gap-1.5 px-3 py-1 rounded-control text-[11.5px] transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {analyzing ? <Loader2 size={12} className="animate-spin" /> : <Play size={11} fill="currentColor" />}
                <span>{analyzing ? 'Analyzing...' : 'Extract Style & Render 10s Demo'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
