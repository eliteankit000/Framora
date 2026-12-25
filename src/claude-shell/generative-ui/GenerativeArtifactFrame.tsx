import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Loader2,
  Maximize2,
  X,
} from 'lucide-react';
import type { GenerativeArtifactEnvelope } from './schema';

export interface GenerativeArtifactFrameProps {
  artifact: GenerativeArtifactEnvelope<string, any>;
  icon?: React.ReactNode;
  headerBadges?: React.ReactNode;
  summaryLine?: React.ReactNode;
  headerRightActions?: React.ReactNode;
  copyText?: string;
  showExpand?: boolean;
  defaultExpanded?: boolean;
  externalModalOpen?: boolean;
  onExternalModalClose?: () => void;
  onRefreshStale?: () => void;
  testId?: string;
  children:
    | React.ReactNode
    | ((ctx: { isExpanded: boolean; isModal: boolean; openModal: () => void }) => React.ReactNode);
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export const GenerativeArtifactFrame: React.FC<GenerativeArtifactFrameProps> = ({
  artifact,
  icon,
  headerBadges,
  summaryLine,
  headerRightActions,
  copyText,
  showExpand = false,
  defaultExpanded,
  externalModalOpen = false,
  onExternalModalClose,
  onRefreshStale,
  testId,
  children,
}) => {
  const isCollapsedLifecycle = artifact.status === 'collapsed';
  const initialExpanded =
    isCollapsedLifecycle
      ? false
      : (defaultExpanded ?? (artifact.status === 'needs_input' || Boolean(artifact.defaultOpen)));
  const [expanded, setExpanded] = useState<boolean>(initialExpanded);
  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const expandBtnRef = useRef<HTMLButtonElement>(null);
  const modalContainerRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const headingId = useId();

  useEffect(() => {
    if (artifact.status === 'needs_input') {
      setExpanded(true);
    } else if (artifact.status === 'collapsed') {
      setExpanded(false);
    }
  }, [artifact.status, artifact.revision]);

  useEffect(() => {
    if (externalModalOpen) {
      setModalOpen(true);
    }
  }, [externalModalOpen]);

  const closeModal = () => {
    setModalOpen(false);
    onExternalModalClose?.();
  };

  useEffect(() => {
    if (!modalOpen) return;
    const prevFocused = document.activeElement as HTMLElement | null;
    const raf = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
        return;
      }
      if (e.key === 'Tab' && modalContainerRef.current) {
        const focusables = Array.from(
          modalContainerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first || !modalContainerRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !modalContainerRef.current.contains(document.activeElement)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', handleKeyDown);
      if (prevFocused && typeof prevFocused.focus === 'function') {
        prevFocused.focus();
      } else {
        expandBtnRef.current?.focus();
      }
    };
  }, [modalOpen]);

  const handleCopy = async () => {
    if (!copyText) return;
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const isLoading = artifact.status === 'loading' || artifact.status === 'streaming';
  const isUpdated = artifact.status === 'updated';
  const isStale = artifact.status === 'stale';
  const isError = artifact.status === 'error';

  // Collapsed resolved summary chip (click to re-expand cleanly without stealing focus)
  if (isCollapsedLifecycle && !expanded) {
    return (
      <div
        data-testid={`artifact-collapsed-chip-${artifact.type}`}
        data-artifact-id={artifact.id}
        data-artifact-status="collapsed"
        className="w-full"
      >
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-expanded="false"
          className="min-h-[36px] inline-flex items-center gap-2 px-3 py-1.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] hover:border-[var(--cc-border-strong)] text-[11.5px] font-mono text-[var(--cc-muted)] hover:text-[var(--cc-text)] transition-colors cursor-pointer"
        >
          <Check size={12} className="text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="truncate">{artifact.summaryLabel || artifact.title}</span>
          <span className="text-[10px] opacity-70">Expand</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <section
        data-testid={testId || `generative-artifact-${artifact.type}`}
        data-artifact-id={artifact.id}
        data-artifact-type={artifact.type}
        data-artifact-revision={artifact.revision}
        data-artifact-status={artifact.status}
        data-artifact-expanded={expanded ? 'true' : 'false'}
        aria-labelledby={headingId}
        className={`w-full min-w-0 rounded-lg border overflow-hidden shadow-xs transition-colors ${
          isStale
            ? 'border-amber-500/50 bg-[var(--cc-card)]'
            : isError
              ? 'border-rose-500/50 bg-[var(--cc-card)]'
              : 'border-[var(--cc-border-strong)] bg-[var(--cc-card)]'
        }`}
      >
        <div className="px-3 py-2 bg-[var(--cc-sidebar)] flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cc-border)]/80">
          <button
            type="button"
            data-testid={`artifact-toggle-${artifact.type}`}
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${artifact.title}` : `Expand ${artifact.title}`}
            onClick={() => setExpanded((p) => !p)}
            className="flex-1 min-w-0 min-h-[44px] sm:min-h-0 flex items-center gap-2 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] rounded-sm py-0.5"
          >
            {icon && <span className="shrink-0 flex items-center">{icon}</span>}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  id={headingId}
                  className="text-[12px] font-semibold text-[var(--cc-text)] truncate"
                >
                  {artifact.title}
                </span>
                {headerBadges}
                {isLoading && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full font-mono text-[9.5px] bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]">
                    <Loader2 size={9} className="animate-spin motion-reduce:animate-none" />
                    <span>Updating</span>
                  </span>
                )}
                {isUpdated && (
                  <span className="inline-flex items-center px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-accent)]/40 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]">
                    Updated v{artifact.revision}
                  </span>
                )}
                {isStale && (
                  <span className="inline-flex items-center px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-amber-500/45 bg-amber-500/10 text-amber-300">
                    Stale
                  </span>
                )}
                {isError && (
                  <span className="inline-flex items-center px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-rose-500/45 bg-rose-500/10 text-rose-300">
                    Error
                  </span>
                )}
              </div>
              {summaryLine && (
                <div className="text-[10.5px] font-mono text-[var(--cc-muted)] truncate mt-0.5">
                  {summaryLine}
                </div>
              )}
            </div>
          </button>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            {headerRightActions}
            {copyText && (
              <button
                type="button"
                data-testid={`artifact-copy-${artifact.type}`}
                onClick={() => void handleCopy()}
                title="Copy formatted summary"
                aria-label={`Copy ${artifact.title}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
              >
                {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            )}
            {showExpand && (
              <button
                ref={expandBtnRef}
                type="button"
                data-testid={`artifact-expand-${artifact.type}`}
                onClick={() => setModalOpen(true)}
                title="Expand in large view"
                aria-label={`Expand ${artifact.title} in large view`}
                className="inline-flex items-center justify-center p-2 sm:p-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
              >
                <Maximize2 size={12} />
              </button>
            )}
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((p) => !p)}
              aria-label={expanded ? `Collapse ${artifact.title}` : `Expand ${artifact.title}`}
              className="inline-flex items-center justify-center p-2 sm:p-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          </div>
        </div>

        {expanded && (
          <div className="p-3 bg-[var(--cc-card)] min-w-0">
            {isStale && (
              <div
                role="status"
                data-testid={`artifact-stale-banner-${artifact.type}`}
                className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-sm,9px)] border border-amber-500/45 bg-amber-500/10 px-2.5 py-1.5 text-[11.5px] text-amber-300"
              >
                <span>{artifact.staleReason || 'This artifact is outdated. Refresh before sending selections.'}</span>
                {onRefreshStale && (
                  <button
                    type="button"
                    onClick={onRefreshStale}
                    className="px-2 py-0.5 rounded-[var(--radius-xs,6px)] border border-amber-400/50 bg-amber-500/15 hover:bg-amber-500/25 font-mono text-[10.5px] cursor-pointer"
                  >
                    Refresh
                  </button>
                )}
              </div>
            )}
            {isLoading && (
              <div
                data-testid={`artifact-skeleton-${artifact.type}`}
                className="mb-2.5 space-y-1.5 animate-pulse"
                aria-hidden="true"
              >
                <div className="h-2 w-1/3 rounded-full bg-[var(--cc-border)]" />
                <div className="h-1.5 w-full rounded-full bg-[var(--cc-border)]/60" />
              </div>
            )}
            {typeof children === 'function'
              ? children({
                  isExpanded: true,
                  isModal: false,
                  openModal: () => setModalOpen(true),
                })
              : children}
          </div>
        )}
      </section>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={artifact.title}
          data-testid={`artifact-modal-${artifact.type}`}
          onClick={closeModal}
          className="fixed inset-0 flex items-center justify-center p-2 sm:p-5 bg-black/75 backdrop-blur-xs"
          style={{ zIndex: 'var(--z-modal, 60)' as any }}
        >
          <div
            ref={modalContainerRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl max-h-[92dvh] rounded-xl border border-[var(--cc-border-strong)] bg-[var(--cc-page)] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="px-4 py-3 bg-[var(--cc-sidebar)] border-b border-[var(--cc-border)] flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                {icon && <span className="shrink-0 flex items-center">{icon}</span>}
                <span className="text-[13px] font-semibold text-[var(--cc-text)] truncate">
                  {artifact.title}
                </span>
                {headerBadges}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {copyText && (
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] cursor-pointer"
                  >
                    {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                )}
                <button
                  ref={closeBtnRef}
                  type="button"
                  data-testid={`artifact-modal-close-${artifact.type}`}
                  onClick={closeModal}
                  aria-label="Close large view"
                  className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
                >
                  <X size={13} />
                  <span>Close</span>
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto claude-scroll p-4">
              {typeof children === 'function'
                ? children({
                    isExpanded: true,
                    isModal: true,
                    openModal: () => setModalOpen(true),
                  })
                : children}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
