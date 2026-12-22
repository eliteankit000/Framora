import React, { useState } from 'react';
import { Film, Play } from 'lucide-react';
import {
  formatVideoDate,
  formatVideoDuration,
  type UserVideoItem,
} from '../../lib/video-library';

interface VideoCardProps {
  video: UserVideoItem;
  onSelect: (video: UserVideoItem) => void;
}

export const VideoCard: React.FC<VideoCardProps> = ({ video, onSelect }) => {
  const [posterError, setPosterError] = useState(false);
  const [metaDurationSec, setMetaDurationSec] = useState<number | null>(video.durationSec);

  const effectiveDuration = video.durationSec ?? metaDurationSec;
  const formattedDuration = formatVideoDuration(effectiveDuration);
  const formattedDate = formatVideoDate(video.createdAt);

  return (
    <button
      type="button"
      data-testid={`video-card-${video.id}`}
      onClick={() => onSelect(video)}
      className="group w-full text-left rounded-[var(--panel-radius)] border border-[var(--cc-border)] bg-[var(--cc-card)] hover:border-[var(--cc-accent)] hover:bg-[var(--cc-card-hover)] transition-colors overflow-hidden flex flex-col cursor-pointer focus-visible:outline-none"
    >
      {/* Thumbnail / Poster Frame (16:9) */}
      <div className="relative w-full aspect-video bg-[var(--cc-page)] overflow-hidden shrink-0">
        {video.thumbnailUrl && !posterError ? (
          <img
            src={video.thumbnailUrl}
            alt={video.title}
            loading="lazy"
            onError={() => setPosterError(true)}
            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
          />
        ) : (
          <video
            src={`${video.videoUrl}#t=0.5`}
            preload="metadata"
            muted
            playsInline
            aria-hidden="true"
            onLoadedMetadata={(e) => {
              const dur = e.currentTarget.duration;
              if (Number.isFinite(dur) && dur > 0 && video.durationSec == null) {
                setMetaDurationSec(dur);
              }
            }}
            className="w-full h-full object-cover pointer-events-none"
          />
        )}

        {/* Fallback icon underneath when video metadata hasn't painted */}
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-0 flex items-center justify-center text-[var(--cc-subtle)] pointer-events-none"
        >
          <Film size={22} strokeWidth={1.5} />
        </div>

        {/* Hover play affordance */}
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-black/25 opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <span className="w-9 h-9 rounded-full bg-[var(--cc-accent)] text-[#111111] flex items-center justify-center shadow-md">
            <Play size={15} fill="currentColor" className="ml-0.5" />
          </span>
        </div>

        {/* Duration badge */}
        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-xs bg-black/75 text-[#F5F5F5] font-mono text-[10px] leading-none">
          {formattedDuration}
        </span>
      </div>

      {/* Metadata footer */}
      <div className="p-2.5 flex flex-col gap-1.5 min-w-0">
        <div className="text-[13px] font-medium text-[var(--cc-text)] truncate group-hover:text-[var(--cc-accent)] transition-colors">
          {video.title}
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--cc-muted)]">
          <span className="truncate">{formattedDate || 'Recent'}</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium border border-[var(--cc-border)] bg-[var(--cc-page)] text-[var(--cc-muted)] shrink-0">
            {video.typeLabel}
          </span>
        </div>
      </div>
    </button>
  );
};
