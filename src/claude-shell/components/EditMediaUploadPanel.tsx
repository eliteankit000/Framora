import React from 'react';
import { Eye, RotateCw, X } from 'lucide-react';
import { Attachment, EditAssetRole } from '../types';

export interface EditUploadCategoryOption {
  id: 'primary_footage' | 'b_roll' | 'reference_materials' | 'audio' | 'other_media';
  label: string;
  shortDesc: string;
  defaultRole: EditAssetRole;
  defaultKind: 'broll' | 'reference_video' | 'reference_image' | 'voiceover' | 'script' | 'other';
  accept: string;
}

export const EDIT_UPLOAD_CATEGORIES: EditUploadCategoryOption[] = [
  {
    id: 'primary_footage',
    label: 'Primary footage',
    shortDesc: 'Raw cameras, DSLR/phone, talking-head, interviews, podcasts, screen recordings, demos, events',
    defaultRole: 'raw_footage',
    defaultKind: 'broll',
    accept: 'video/*,.mp4,.mov,.webm,.mkv',
  },
  {
    id: 'b_roll',
    label: 'B-roll',
    shortDesc: 'Supporting footage, establishing shots, close-ups, detail, reaction & movement clips',
    defaultRole: 'b_roll',
    defaultKind: 'broll',
    accept: 'video/*,.mp4,.mov,.webm,.mkv',
  },
  {
    id: 'reference_materials',
    label: 'Reference materials',
    shortDesc: 'Multiple reference videos, image references, screenshots & moodboards',
    defaultRole: 'reference_video',
    defaultKind: 'reference_video',
    accept: 'video/*,image/*,.mp4,.mov,.webm,.jpg,.jpeg,.png,.webp',
  },
  {
    id: 'audio',
    label: 'Audio',
    shortDesc: 'Voiceovers, background music, sound effects, ambient & existing audio tracks',
    defaultRole: 'music',
    defaultKind: 'voiceover',
    accept: 'audio/*,.mp3,.wav,.aac,.m4a,.flac,.ogg',
  },
  {
    id: 'other_media',
    label: 'Other media',
    shortDesc: 'Images, logos, graphics, captions (.srt/.vtt), fonts (.ttf/.otf/.woff) & brand materials',
    defaultRole: 'image_graphic',
    defaultKind: 'other',
    accept: 'image/*,.jpg,.jpeg,.png,.webp,.svg,.srt,.vtt,.txt,.md,.ttf,.otf,.woff,.woff2',
  },
];

export const EDIT_ROLE_LABELS: Array<{ value: EditAssetRole; label: string }> = [
  { value: 'raw_footage', label: 'Primary footage' },
  { value: 'b_roll', label: 'B-roll' },
  { value: 'reference_video', label: 'Reference video' },
  { value: 'reference_image', label: 'Reference image' },
  { value: 'voiceover', label: 'Voiceover' },
  { value: 'music', label: 'Background music' },
  { value: 'sound_effect', label: 'Sound effect' },
  { value: 'image_graphic', label: 'Image / Graphic' },
  { value: 'logo_watermark', label: 'Logo / Brand' },
  { value: 'font_file', label: 'Font file' },
  { value: 'existing_framora_video', label: 'FRAMORA Video' },
  { value: 'flattened_video', label: 'Flattened video' },
  { value: 'other', label: 'Captions / Other' },
];

export interface EditMediaUploadPanelProps {
  attachments: Attachment[];
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onFilesUpload: (files: FileList, options: { categoryId: EditUploadCategoryOption['id']; defaultRole: EditAssetRole; replaceAttachmentId?: string }) => void;
  onRetryOrResume: (attachment: Attachment) => void;
  onRemoveAttachment: (id: string) => void;
  onChangeRole: (id: string, nextRole: EditAssetRole) => void;
  onPreviewAttachment: (attachment: Attachment) => void;
}

/**
 * Attached media status & role-label row inside the prompt box.
 * Policy (Phase 3): Duplicate upload toggle, dropzone, Folder picker, Replace input,
 * and hidden file inputs were removed. All uploads enter strictly via the prompt box `+`
 * button (or drag/drop or paste onto `.composer-card`).
 */
export const EditMediaUploadPanel: React.FC<EditMediaUploadPanelProps> = ({
  attachments,
  onRetryOrResume,
  onRemoveAttachment,
  onPreviewAttachment,
}) => {
  if (attachments.length === 0) return null;

  return (
    <div
      data-testid="edit-media-upload-section"
      className="mt-2 pt-2 border-t border-[var(--cc-border)]/70 space-y-1.5 max-h-48 overflow-y-auto claude-scroll pr-0.5"
    >
      {attachments.map((att) => {
        const roleLabel = EDIT_ROLE_LABELS.find((r) => r.value === att.editRole)?.label ?? 'Media';
        return (
          <div
            key={att.id}
            data-testid={`edit-attachment-row-${att.name}`}
            className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px]"
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <span className="truncate font-medium text-[var(--cc-text)] max-w-[180px]" title={att.name}>
                {att.name}
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.2 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] shrink-0">
                {roleLabel}
              </span>
              {att.size && (
                <span className="font-mono text-[10.5px] text-[var(--cc-muted)] shrink-0">{att.size}</span>
              )}
              {att.duration && (
                <span className="font-mono text-[10.5px] text-[var(--cc-accent)] shrink-0">{att.duration}</span>
              )}
              {att.status === 'uploading' && (
                <span className="font-mono text-[10.5px] text-[var(--cc-accent)] shrink-0">
                  {att.progress ?? 0}% uploading
                </span>
              )}
              {att.status === 'processing' && (
                <span className="font-mono text-[10.5px] text-amber-400 shrink-0">Validating media...</span>
              )}
              {att.status === 'error' && (
                <span className="text-[10.5px] text-rose-400 truncate max-w-[180px]" title={att.error}>
                  {att.error || 'Upload failed'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {(att.url || att.scriptText) && att.status !== 'error' && (
                <button
                  type="button"
                  onClick={() => onPreviewAttachment(att)}
                  title="Preview media"
                  aria-label={`Preview ${att.name}`}
                  className="p-1 rounded-sm border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-sidebar)] cursor-pointer"
                >
                  <Eye size={12} />
                </button>
              )}

              {att.status === 'error' && (
                <button
                  type="button"
                  onClick={() => onRetryOrResume(att)}
                  title="Retry / resume upload"
                  aria-label={`Retry upload for ${att.name}`}
                  className="p-1 rounded-sm border border-amber-500/40 text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                >
                  <RotateCw size={12} />
                </button>
              )}

              <button
                type="button"
                onClick={() => onRemoveAttachment(att.id)}
                title="Remove media"
                aria-label={`Remove ${att.name}`}
                className="p-1 rounded-sm border border-[var(--cc-border)] text-[var(--cc-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
