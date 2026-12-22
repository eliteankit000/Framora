import React from 'react';
import { Film, Loader2, RefreshCw } from 'lucide-react';
import type { UserVideoItem, VideoLibraryFilter } from '../../lib/video-library';
import { VideoCard } from './VideoCard';

interface LibraryViewProps {
  videos: UserVideoItem[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  filter: VideoLibraryFilter;
  onChangeFilter: (filter: VideoLibraryFilter) => void;
  onRetry: () => void;
  onLoadMore: () => void;
  onSelectVideo: (video: UserVideoItem) => void;
  onStartNewChat: () => void;
}

const FILTER_TABS: Array<{ id: VideoLibraryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'created', label: 'Created' },
  { id: 'edited', label: 'Edited' },
  { id: 'reversed', label: 'Reversed' },
];

export const LibraryView: React.FC<LibraryViewProps> = ({
  videos,
  loading,
  loadingMore,
  error,
  hasMore,
  filter,
  onChangeFilter,
  onRetry,
  onLoadMore,
  onSelectVideo,
  onStartNewChat,
}) => {
  return (
    <div
      data-testid="library-page"
      className="flex-1 min-h-0 w-full overflow-y-auto claude-scroll"
    >
      <div className="w-full max-w-[1080px] mx-auto px-4 sm:px-8 py-6 space-y-5">
        {/* Header + Filter Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--cc-text)]">
              Library
            </h1>
            {!loading && videos.length > 0 && (
              <span className="text-[12px] text-[var(--cc-muted)]">
                {videos.length} {videos.length === 1 ? 'video' : 'videos'}
              </span>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Filter videos by mode"
            className="inline-flex items-center gap-1 p-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] self-start sm:self-auto"
          >
            {FILTER_TABS.map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`library-filter-${tab.id}`}
                  onClick={() => onChangeFilter(tab.id)}
                  className={`h-7 px-2.5 rounded-tooltip text-[12px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-accent)] border border-[var(--cc-accent)]/40'
                      : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body States */}
        {loading ? (
          <div
            data-testid="library-loading"
            className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5"
          >
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="rounded-[var(--panel-radius)] border border-[var(--cc-border)] bg-[var(--cc-card)] overflow-hidden animate-pulse"
              >
                <div className="aspect-video bg-[var(--cc-card-hover)]" />
                <div className="p-2.5 space-y-2">
                  <div className="h-3.5 w-3/4 rounded-xs bg-[var(--cc-card-hover)]" />
                  <div className="h-2.5 w-1/2 rounded-xs bg-[var(--cc-card-hover)]" />
                </div>
              </div>
            ))}
          </div>
        ) : error && videos.length === 0 ? (
          <div
            data-testid="library-error"
            className="rounded-[var(--panel-radius)] border border-[var(--cc-border)] bg-[var(--cc-card)] p-6 text-center space-y-3"
          >
            <div className="text-[13px] font-medium text-[var(--cc-text)]">
              Could not load your video library
            </div>
            <p className="text-[12px] text-[var(--cc-muted)]">{error}</p>
            <button
              type="button"
              data-testid="library-retry-btn"
              onClick={onRetry}
              className="h-8 px-3.5 inline-flex items-center gap-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] hover:border-[var(--cc-accent)] text-[12.5px] font-medium text-[var(--cc-text)] transition-colors cursor-pointer"
            >
              <RefreshCw size={13} />
              <span>Retry</span>
            </button>
          </div>
        ) : videos.length === 0 ? (
          <div
            data-testid="library-empty"
            className="rounded-[var(--panel-radius)] border border-[var(--cc-border)] bg-[var(--cc-card)]/60 p-10 text-center space-y-3"
          >
            <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[var(--cc-page)] border border-[var(--cc-border)] text-[var(--cc-muted)]">
              <Film size={18} strokeWidth={1.75} />
            </div>
            <div className="space-y-1">
              <div className="text-[14px] font-medium text-[var(--cc-text)]">
                {filter === 'all' ? 'No videos yet' : `No ${filter} videos yet`}
              </div>
              <p className="text-[12.5px] text-[var(--cc-muted)]">
                Your generated, edited, and reverse-engineered MP4 videos will appear here.
              </p>
            </div>
            <button
              type="button"
              onClick={onStartNewChat}
              className="h-8 px-3.5 inline-flex items-center gap-1.5 rounded-control cc-btn-accent text-[12.5px] transition-colors cursor-pointer"
            >
              Start a new chat
            </button>
          </div>
        ) : (
          <>
            <div
              data-testid="library-videos-grid"
              className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5"
            >
              {videos.map((video) => (
                <VideoCard key={video.id} video={video} onSelect={onSelectVideo} />
              ))}
            </div>

            {hasMore && (
              <div className="pt-2 flex justify-center">
                <button
                  type="button"
                  data-testid="library-load-more-btn"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                  className="h-9 px-4 inline-flex items-center gap-2 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] hover:border-[var(--cc-accent)] text-[12.5px] font-medium text-[var(--cc-text)] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {loadingMore && <Loader2 size={13} className="animate-spin" />}
                  <span>{loadingMore ? 'Loading more…' : 'Load more'}</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
