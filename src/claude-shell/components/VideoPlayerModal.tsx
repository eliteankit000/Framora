import React, { useEffect, useState } from 'react';
import { ExternalLink, Film, X } from 'lucide-react';
import {
  formatVideoDate,
  formatVideoDuration,
  type UserVideoItem,
} from '../../lib/video-library';

interface VideoPlayerModalProps {
  video: UserVideoItem | null;
  onClose: () => void;
  onOpenProject?: (projectId: string) => void;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  video,
  onClose,
  onOpenProject,
}) => {
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    setLoadError(false);
  }, [video?.id]);

  useEffect(() => {
    if (!video) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [video, onClose]);

  if (!video) return null;

  const dateText = formatVideoDate(video.createdAt);
  const durationText = formatVideoDuration(video.durationSec);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${video.title}`}
      data-testid="video-player-modal"
      className="fixed inset-0 z-[var(--z-modal,60)] flex items-center justify-center p-4 bg-black/75 animate-fadeIn"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl rounded-[var(--panel-radius)] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[var(--cc-border)] flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2">
            <Film size={15} strokeWidth={1.75} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />
            <h2 className="text-[14px] font-semibold text-[var(--cc-text)] truncate">{video.title}</h2>
            <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium border border-[var(--cc-border)] bg-[var(--cc-page)] text-[var(--cc-muted)] shrink-0">
              {video.typeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {video.projectId && onOpenProject && (
              <button
                type="button"
                onClick={() => {
                  onOpenProject(video.projectId!);
                  onClose();
                }}
                className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] hover:border-[var(--cc-accent)] text-[11.5px] font-medium text-[var(--cc-text)] transition-colors cursor-pointer"
              >
                <ExternalLink size={12} />
                <span>Open project</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close video preview"
              data-testid="video-player-modal-close"
              className="framora-top-icon-btn h-7 w-7 cursor-pointer"
            >
              <X size={16} strokeWidth={1.75} />
            </button>
          </div>
        </div>

        <div className="bg-black flex items-center justify-center max-h-[70vh]">
          {loadError ? (
            <div className="py-16 px-6 text-center space-y-2">
              <div className="text-[13px] font-medium text-[var(--cc-text)]">
                Video playback unavailable
              </div>
              <p className="text-[12px] text-[var(--cc-muted)]">
                The MP4 output could not be loaded or may have expired.
              </p>
            </div>
          ) : (
            <video
              controls
              autoPlay
              playsInline
              src={video.videoUrl}
              poster={video.thumbnailUrl ?? undefined}
              onError={() => setLoadError(true)}
              className="w-full max-h-[70vh] object-contain"
            />
          )}
        </div>

        <div className="px-4 py-2 border-t border-[var(--cc-border)] flex items-center justify-between text-[11.5px] text-[var(--cc-muted)]">
          <span>{dateText || 'Recent render'}</span>
          <span className="font-mono">
            {durationText}
            {video.aspectRatio ? ` · ${video.aspectRatio}` : ''}
          </span>
        </div>
      </div>
    </div>
  );
};
