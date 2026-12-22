import React from 'react';
import { Disc2, Scissors, ShieldCheck, Sparkles } from 'lucide-react';
import type { ComposerMode } from '../types';

export interface ModeAnnouncementData {
  type: 'mode_announcement';
  mode: ComposerMode;
  previousMode?: ComposerMode;
  conversationId?: string;
  timestamp?: string;
  headline?: string;
  description?: string;
  contextNote?: string;
}

const DEFAULT_COPY: Record<
  ComposerMode,
  { headline: string; description: string; contextNote: string }
> = {
  create: {
    headline: 'CREATE MODE ACTIVATED',
    description:
      'FRAMORA is ready to help you build a new video from an idea, script or creative brief.',
    contextNote: 'Your conversation and project context have been preserved.',
  },
  edit: {
    headline: 'EDIT MODE ACTIVATED',
    description:
      'FRAMORA is now ready to analyze and edit your existing footage and video projects.',
    contextNote: 'Your conversation and project context have been preserved.',
  },
  reverse_engineering: {
    headline: 'REVERSE ENGINEERING MODE ACTIVATED',
    description:
      'FRAMORA is ready to analyze reference videos, extract their production style and build reusable style recipes.',
    contextNote: 'Your conversation and project context have been preserved.',
  },
};

function ModeIcon({ mode }: { mode: ComposerMode }) {
  if (mode === 'edit') return <Scissors size={14} strokeWidth={2} />;
  if (mode === 'reverse_engineering') return <Disc2 size={14} strokeWidth={2} />;
  return <Sparkles size={14} strokeWidth={2} />;
}

export const ModeAnnouncementCard: React.FC<{
  mode: ComposerMode;
  timestamp?: string;
  announcement?: Partial<ModeAnnouncementData> | null;
}> = ({ mode, timestamp, announcement }) => {
  const copy = DEFAULT_COPY[mode] || DEFAULT_COPY.create;
  const headline = announcement?.headline || copy.headline;
  const description = announcement?.description || copy.description;
  const contextNote = announcement?.contextNote || copy.contextNote;

  return (
    <div
      data-testid="mode-announcement-card"
      data-announcement-mode={mode}
      role="status"
      aria-live="polite"
      className="my-4 rounded-lg border px-4 py-3 shadow-xs transition-colors"
      style={{
        backgroundColor: 'var(--cc-card)',
        borderColor: 'var(--cc-border-strong)',
      }}
    >
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="inline-flex items-center gap-2 text-[11.5px] font-bold tracking-wider uppercase text-[var(--cc-text)]">
          <span
            className="inline-flex h-5 w-5 items-center justify-center rounded-sm"
            style={{
              backgroundColor: 'var(--cc-accent-subtle)',
              color: 'var(--cc-accent)',
            }}
          >
            <ModeIcon mode={mode} />
          </span>
          <span>{headline}</span>
        </div>
        {timestamp && (
          <span className="text-[10.5px] font-mono text-[var(--cc-muted)] shrink-0">
            {timestamp}
          </span>
        )}
      </div>

      <p className="text-[12.5px] leading-relaxed text-[var(--cc-text)]">
        {description}
      </p>

      <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)]">
        <ShieldCheck size={12} className="text-emerald-500 shrink-0" />
        <span>{contextNote}</span>
      </div>
    </div>
  );
};
