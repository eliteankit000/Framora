import React, { useMemo, useRef, useState } from 'react';
import { Film, Loader2 } from 'lucide-react';
import type { AspectRatio } from '../../types';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { EditWorkspaceSelection, SessionEventItem } from '../types';

export interface MediaPanelProps {
  projectId: string;
  aspectRatio?: AspectRatio;
  editController: EditWorkspaceController;
  selection: EditWorkspaceSelection;
  playheadSec: number;
  onSeek: (sec: number) => void;
  onChangeSelection: (next: EditWorkspaceSelection) => void;
  onSendPromptToComposer: (prompt: string) => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
}

/**
 * Clean Media center preview inside the opened Edit Workspace.
 * Upload, rights attestation, analysis, search, best-take and category filtering
 * live in the workspace Composer (+) and conversational chat artifacts.
 */
function previewFrameAspectClass(ratio?: AspectRatio): string {
  if (ratio === '16:9') return 'aspect-video';
  if (ratio === '1:1') return 'aspect-square';
  return 'aspect-[9/16]';
}

export const MediaPanel: React.FC<MediaPanelProps> = ({
  aspectRatio = '9:16',
  editController,
  playheadSec,
  onSeek,
}) => {
  const [previewMode, setPreviewMode] = useState<'original' | 'edited' | 'compare'>('original');
  const videoRef = useRef<HTMLVideoElement>(null);

  const mediaRows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const primaryDefault = useMemo(
    () =>
      mediaRows.find((m: any) =>
        ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(String(m.media_role || '')),
      ) ||
      mediaRows.find((m: any) => String(m.detected_mime || m.mime || '').startsWith('video/')) ||
      null,
    [mediaRows],
  );

  const latestJob = editController.latestJob;
  const editedOutputUrl = latestJob?.downloadUrl || latestJob?.output_url || null;
  const isVerifiedDraft =
    String(latestJob?.status || '').toLowerCase() === 'verified_draft' && Boolean(latestJob?.qa_passed);

  const originalStreamUrl = useMemo(() => {
    if (!primaryDefault?.asset_id) return null;
    const isVideo = String(primaryDefault.detected_mime || primaryDefault.mime || '').startsWith('video/');
    if (!isVideo) return null;
    const signed = (editController.originalSources || []).find((s) => s.assetId === primaryDefault.asset_id)?.streamUrl;
    return signed || `/api/storage/download/${encodeURIComponent(primaryDefault.asset_id)}`;
  }, [primaryDefault, editController.originalSources]);

  const activeVideoUrl = previewMode === 'edited' && editedOutputUrl ? editedOutputUrl : originalStreamUrl;
  const isPreparing = editController.busyAction === 'analyze-media' || editController.loading;
  const hasPlayableVideo = Boolean(originalStreamUrl || editedOutputUrl);
  const effectiveRatio = (editController.activeTimeline?.aspect_ratio || aspectRatio || '9:16') as AspectRatio;
  const frameClass = previewFrameAspectClass(effectiveRatio);

  return (
    <div data-testid="ew-media-panel" data-aspect-ratio={effectiveRatio} className="flex-1 min-h-0 flex flex-col">
      {!hasPlayableVideo ? (
        <div
          data-testid="ew-media-empty"
          className="flex-1 min-h-[160px] rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[#050505] flex flex-col items-center justify-center text-center px-4 gap-1.5 text-[var(--cc-muted)]"
        >
          <Film size={24} className="opacity-65" aria-hidden="true" />
          <p className="text-[13px] font-medium text-[var(--cc-text)]">No video yet</p>
          <p className="text-[11.5px]">Use + in the Composer to upload footage</p>
          {isPreparing && (
            <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono text-[var(--cc-info)] mt-1">
              <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Preparing media…
            </span>
          )}
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col rounded-[var(--radius-md,12px)] border border-[var(--cc-border)] bg-[var(--cc-page)] overflow-hidden">
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11.5px]">
            <div className="flex items-center gap-1" role="tablist" aria-label="Preview source mode">
              <button
                type="button"
                role="tab"
                aria-selected={previewMode === 'original'}
                data-testid="ew-preview-original-tab"
                onClick={() => setPreviewMode('original')}
                className={`h-6 px-2.5 rounded-full text-[11px] font-medium cursor-pointer ${
                  previewMode === 'original'
                    ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/55'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                }`}
              >
                Original Source
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={previewMode === 'edited'}
                data-testid="ew-preview-edited-tab"
                disabled={!editedOutputUrl}
                title={editedOutputUrl ? 'Preview edited draft output' : 'No edited draft rendered yet'}
                onClick={() => setPreviewMode('edited')}
                className={`h-6 px-2.5 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  previewMode === 'edited'
                    ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/55'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                }`}
              >
                Edited Draft
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={previewMode === 'compare'}
                data-testid="ew-preview-compare-tab"
                disabled={!editedOutputUrl || !originalStreamUrl}
                title={editedOutputUrl && originalStreamUrl ? 'Side-by-side before/after comparison' : 'Requires both original source and edited draft'}
                onClick={() => setPreviewMode('compare')}
                className={`h-6 px-2.5 rounded-full text-[11px] font-medium cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  previewMode === 'compare'
                    ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/55'
                    : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                }`}
              >
                Before / After
              </button>
            </div>
            <div className="flex items-center gap-2 font-mono text-[10.5px] text-[var(--cc-muted)]">
              {isPreparing && (
                <Loader2 size={11} className="animate-spin motion-reduce:animate-none text-[var(--cc-info)]" aria-label="Preparing media" />
              )}
              <span>{fmtTime(playheadSec)}</span>
              {editedOutputUrl && (
                <span
                  className={`px-1.5 rounded-full ${
                    isVerifiedDraft
                      ? 'bg-[var(--cc-success-bg)] text-[var(--cc-success)]'
                      : 'bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]'
                  }`}
                >
                  {isVerifiedDraft ? 'VERIFIED_DRAFT' : 'Diagnostic Preview'}
                </span>
              )}
            </div>
          </div>

          {previewMode === 'compare' && originalStreamUrl && editedOutputUrl ? (
            <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 gap-1 bg-[#050505] p-1">
              <div className="relative w-full h-full min-h-[120px] bg-black flex items-center justify-center">
                <span className="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 rounded bg-black/75 text-[9.5px] font-mono text-white">Original</span>
                <video src={originalStreamUrl} controls playsInline className="w-full h-full object-contain" />
              </div>
              <div className="relative w-full h-full min-h-[120px] bg-black flex items-center justify-center">
                <span className="absolute top-1.5 left-1.5 z-10 px-1.5 py-0.5 rounded bg-black/75 text-[9.5px] font-mono text-[var(--cc-success)]">
                  {isVerifiedDraft ? 'VERIFIED_DRAFT' : 'Diagnostic'}
                </span>
                <video src={editedOutputUrl} controls playsInline className="w-full h-full object-contain" />
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 w-full bg-[#050505] flex items-center justify-center relative p-2 overflow-hidden">
              {activeVideoUrl && (
                <div className={`relative h-full max-w-full max-h-full ${frameClass} bg-black flex items-center justify-center overflow-hidden rounded-[var(--radius-xs,6px)]`}>
                  <video
                    ref={videoRef}
                    key={activeVideoUrl}
                    src={activeVideoUrl}
                    controls
                    playsInline
                    onTimeUpdate={(e) => onSeek(Number(e.currentTarget.currentTime.toFixed(2)))}
                    className="w-full h-full object-contain"
                    data-testid="ew-media-video-player"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
