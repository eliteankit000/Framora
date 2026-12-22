import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
} from 'lucide-react';
import type { ConversationArtifact } from '../../types/artifacts';

export interface ConversationArtifactFrameProps {
  artifact: ConversationArtifact;
  icon?: React.ReactNode;
  badgeText?: string;
  badgeTone?: 'neutral' | 'accent' | 'success' | 'warn' | 'danger';
  defaultExpanded?: boolean;
  onRefresh?: () => Promise<void> | void;
  refreshing?: boolean;
  headerActions?: React.ReactNode;
  compactSummary?: React.ReactNode;
  children: (ctx: { isExpanded: boolean; isFullscreen: boolean }) => React.ReactNode;
}

export const ConversationArtifactFrame: React.FC<ConversationArtifactFrameProps> = ({
  artifact,
  icon,
  badgeText,
  badgeTone = 'neutral',
  defaultExpanded = false,
  onRefresh,
  refreshing = false,
  headerActions,
  compactSummary,
  children,
}) => {
  const [expanded, setExpanded] = useState(
    defaultExpanded || artifact.interactionState === 'expanded',
  );
  const [fullscreen, setFullscreen] = useState(false);
  const triggerBtnRef = useRef<HTMLButtonElement>(null);
  const dialogCloseRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!fullscreen) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    dialogCloseRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      prevFocused?.focus?.();
    };
  }, [fullscreen]);

  const badgeClass =
    badgeTone === 'success'
      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
      : badgeTone === 'warn'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : badgeTone === 'danger'
          ? 'border-rose-500/40 bg-rose-500/10 text-rose-400'
          : badgeTone === 'accent'
            ? 'border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/12 text-[var(--cc-accent)]'
            : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]';

  const headerBar = (inModal: boolean) => (
    <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)]/80 shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        {!inModal && (
          <button
            type="button"
            data-testid={`artifact-toggle-${artifact.type}`}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${artifact.title}` : `Expand ${artifact.title}`}
            onClick={() => setExpanded((prev) => !prev)}
            className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card)] cursor-pointer shrink-0"
          >
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </button>
        )}
        {icon && <span className="shrink-0 flex items-center">{icon}</span>}
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[12.5px] font-semibold text-[var(--cc-text)] truncate">
              {artifact.title}
            </span>
            {badgeText && (
              <span className={`px-2 py-0.5 rounded-full font-mono text-[10px] border ${badgeClass} shrink-0`}>
                {badgeText}
              </span>
            )}
          </div>
          {artifact.summary && (
            <div className="text-[10.5px] text-[var(--cc-muted)] truncate">
              {artifact.summary}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {headerActions}
        {onRefresh && (
          <button
            type="button"
            data-testid={`artifact-refresh-${artifact.type}`}
            onClick={() => void onRefresh()}
            disabled={refreshing}
            title="Refresh from backend revision"
            aria-label="Refresh artifact"
            className="p-1.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          </button>
        )}
        {!inModal ? (
          <button
            ref={triggerBtnRef}
            type="button"
            data-testid={`artifact-fullscreen-${artifact.type}`}
            onClick={() => setFullscreen(true)}
            title="Expand overlay workspace"
            aria-label={`Open ${artifact.title} in overlay`}
            className="p-1.5 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
          >
            <Maximize2 size={12} />
          </button>
        ) : (
          <button
            ref={dialogCloseRef}
            type="button"
            data-testid={`artifact-close-fullscreen-${artifact.type}`}
            onClick={() => setFullscreen(false)}
            aria-label="Exit fullscreen overlay"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
          >
            <Minimize2 size={12} />
            <span className="hidden sm:inline">Collapse</span>
            <X size={12} className="sm:hidden" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <article
        data-testid={`chat-artifact-${artifact.type}`}
        data-artifact-id={artifact.id}
        data-artifact-expanded={expanded ? 'true' : 'false'}
        aria-label={artifact.title}
        className="rounded-lg border border-[var(--cc-border-strong)] bg-[var(--cc-card)] overflow-hidden shadow-xs transition-colors"
      >
        {headerBar(false)}
        {!expanded && compactSummary && (
          <div
            onClick={() => setExpanded(true)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setExpanded(true);
              }
            }}
            className="px-3.5 py-2.5 text-[11.5px] text-[var(--cc-muted)] hover:bg-[var(--cc-sidebar)]/40 cursor-pointer flex items-center justify-between gap-2"
          >
            <div className="min-w-0 flex-1">{compactSummary}</div>
            <span className="text-[10.5px] font-medium text-[var(--cc-accent)] shrink-0">
              Open interactive view
            </span>
          </div>
        )}
        {expanded && (
          <div className="p-3.5 max-h-[540px] overflow-y-auto claude-scroll">
            {children({ isExpanded: true, isFullscreen: false })}
          </div>
        )}
      </article>

      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={artifact.title}
          data-testid={`artifact-overlay-${artifact.type}`}
          onClick={() => setFullscreen(false)}
          className="fixed inset-0 flex items-center justify-center sm:p-5 bg-black/75 backdrop-blur-xs"
          style={{ zIndex: 'var(--z-modal, 60)' as any }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full h-full sm:h-auto sm:max-h-[90dvh] sm:max-w-5xl sm:rounded-xl border border-[var(--cc-border-strong)] bg-[var(--cc-page)] shadow-2xl flex flex-col overflow-hidden"
          >
            {headerBar(true)}
            <div className="flex-1 min-h-0 overflow-y-auto claude-scroll p-4">
              {children({ isExpanded: true, isFullscreen: true })}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
