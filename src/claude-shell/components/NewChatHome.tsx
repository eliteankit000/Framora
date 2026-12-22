import React from 'react';
import { RefreshCw, Video } from 'lucide-react';
import type { UserProfile } from '../types';
import type { UserVideoItem } from '../../lib/video-library';
import { FramoraLogo } from './Logo';
import { VideoCard } from './VideoCard';

interface NewChatHomeProps {
  user: UserProfile;
  composerNode: React.ReactNode;
  videos: UserVideoItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onViewAll: () => void;
  onSelectVideo: (video: UserVideoItem) => void;
}

function getGreetingText(user: UserProfile): string {
  const hour = new Date().getHours();
  const period = hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
  const rawName = user.name?.trim() || '';
  const isPlaceholder =
    !rawName ||
    user.isLoading ||
    rawName === 'Creator' ||
    rawName.toLowerCase().startsWith('loading');
  if (isPlaceholder) {
    return `Good ${period.toLowerCase()}`;
  }
  const firstName = rawName.split(/\s+/)[0];
  return firstName ? `${period}, ${firstName}` : `Good ${period.toLowerCase()}`;
}

export const NewChatGreeting: React.FC<{ user: UserProfile; compactBottomGap?: boolean }> = ({
  user,
  compactBottomGap = false,
}) => {
  const greeting = getGreetingText(user);
  return (
    <div
      className={`px-4 max-w-full flex items-center justify-center gap-2.5 text-center select-none ${
        compactBottomGap ? 'mb-3' : 'mb-4'
      }`}
    >
      <FramoraLogo size={26} showText={false} animate={false} className="shrink-0" />
      <h1
        data-testid="new-chat-greeting"
        className="text-[22px] min-[420px]:text-[24px] sm:text-[30px] font-semibold tracking-tight text-[var(--cc-text)] leading-tight whitespace-nowrap truncate max-w-full"
      >
        {greeting}
      </h1>
    </div>
  );
};

export interface RecentVideosGalleryProps {
  videos: UserVideoItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onViewAll: () => void;
  onSelectVideo: (video: UserVideoItem) => void;
}

export const RecentVideosGallery: React.FC<RecentVideosGalleryProps> = ({
  videos,
  loading,
  error,
  onRetry,
  onViewAll,
  onSelectVideo,
}) => {
  const recentVideos = videos.slice(0, 4);

  return (
    <section
      aria-label="Recent videos"
      data-testid="recent-videos-section"
      className="mt-6 w-full max-w-[820px] mx-auto px-3 sm:px-6"
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-[13px] font-medium text-[var(--cc-muted)]">Recent videos</h2>
        <button
          type="button"
          data-testid="recent-videos-view-all"
          onClick={onViewAll}
          className="text-[12.5px] font-medium text-[var(--cc-muted)] hover:text-[var(--cc-accent)] transition-colors cursor-pointer"
        >
          View all
        </button>
      </div>

      {loading ? (
        <div
          data-testid="recent-videos-loading"
          className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3"
        >
          {Array.from({ length: 4 }).map((_, i) => (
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
      ) : error && recentVideos.length === 0 ? (
        <div
          data-testid="recent-videos-error"
          className="rounded-[var(--panel-radius)] border border-[var(--cc-border)] bg-[var(--cc-card)] px-4 py-5 flex flex-col sm:flex-row items-center justify-between gap-3"
        >
          <div className="text-[12.5px] text-[var(--cc-muted)]">{error}</div>
          <button
            type="button"
            data-testid="recent-videos-retry"
            onClick={onRetry}
            className="h-8 px-3 inline-flex items-center gap-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] hover:border-[var(--cc-accent)] text-[12px] font-medium text-[var(--cc-text)] transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw size={12.5} />
            <span>Retry</span>
          </button>
        </div>
      ) : recentVideos.length === 0 ? (
        <div
          data-testid="recent-videos-empty"
          className="rounded-[var(--panel-radius)] border border-[var(--cc-border)] bg-[var(--cc-card)]/60 px-5 py-6 text-center space-y-1.5"
        >
          <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-[var(--cc-page)] border border-[var(--cc-border)] text-[var(--cc-muted)] mb-1">
            <Video size={15} strokeWidth={1.75} />
          </div>
          <div className="text-[13px] font-medium text-[var(--cc-text)]">
            Your videos will appear here
          </div>
          <p className="text-[12px] text-[var(--cc-muted)]">
            Describe what you want to animate in the prompt box above to create your first MP4.
          </p>
        </div>
      ) : (
        <div
          data-testid="recent-videos-grid"
          className="grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3"
        >
          {recentVideos.map((video) => (
            <VideoCard key={video.id} video={video} onSelect={onSelectVideo} />
          ))}
        </div>
      )}
    </section>
  );
};

export const NewChatHome: React.FC<NewChatHomeProps> = ({
  user,
  composerNode,
  videos,
  loading,
  error,
  onRetry,
  onViewAll,
  onSelectVideo,
}) => {
  return (
    <div
      data-testid="new-chat-home"
      className="flex-1 min-h-0 w-full overflow-y-auto claude-scroll flex flex-col"
    >
      <div className="w-full my-auto flex flex-col items-center pt-6 pb-12 sm:pb-16">
        <div className="w-full flex flex-col items-center">
          <NewChatGreeting user={user} />
          <div className="w-full">{composerNode}</div>
        </div>

        <RecentVideosGallery
          videos={videos}
          loading={loading}
          error={error}
          onRetry={onRetry}
          onViewAll={onViewAll}
          onSelectVideo={onSelectVideo}
        />
      </div>
    </div>
  );
};
