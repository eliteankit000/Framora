import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Play, Search, Wand2, X } from 'lucide-react';
import type { AnimationStylePreset, StyleCategory } from '../types';
import { STYLE_CATEGORIES } from '../animationStyles';

export interface AnimationStyleModalProps {
  isOpen: boolean;
  onClose: () => void;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  fallbackReturnFocusRef?: React.RefObject<HTMLElement | null>;
  selectedStyleId: string;
  filteredStyles: AnimationStylePreset[];
  loadingStyles: boolean;
  stylesError: string | null;
  onRetryLoad: () => void;
  styleCategory: StyleCategory;
  onChangeCategory: (category: StyleCategory) => void;
  styleSearchQuery: string;
  onChangeSearchQuery: (query: string) => void;
  onSelectStyle: (preset: AnimationStylePreset) => void;
  onClearStyle: () => void;
  onApplyStyle: () => void;
  activeHoverVideoId: string | null;
  onCardMouseEnter: (presetId: string) => void;
  onCardMouseLeave: (presetId: string) => void;
  onVideoError: (presetId: string) => void;
  videoRefs: React.MutableRefObject<Record<string, HTMLVideoElement>>;
}

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  const selector = [
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'a[href]',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden',
  );
}

/**
 * Centered modal dialog (>=768px) and mobile bottom sheet (<768px) for the Animation Style picker.
 */
export const AnimationStyleModal: React.FC<AnimationStyleModalProps> = ({
  isOpen,
  onClose,
  returnFocusRef,
  fallbackReturnFocusRef,
  selectedStyleId,
  filteredStyles,
  loadingStyles,
  stylesError,
  onRetryLoad,
  styleCategory,
  onChangeCategory,
  styleSearchQuery,
  onChangeSearchQuery,
  onSelectStyle,
  onClearStyle,
  onApplyStyle,
  activeHoverVideoId,
  onCardMouseEnter,
  onCardMouseLeave,
  onVideoError,
  videoRefs,
}) => {
  const backdropRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const chipsRowRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
  const wasOpenRef = useRef(false);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  const [chipScrollFade, setChipScrollFade] = useState({ left: false, right: false });

  const updateChipScrollFade = useCallback(() => {
    const el = chipsRowRef.current;
    if (!el) return;
    const canScrollLeft = el.scrollLeft > 2;
    const canScrollRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setChipScrollFade((prev) =>
      prev.left === canScrollLeft && prev.right === canScrollRight
        ? prev
        : { left: canScrollLeft, right: canScrollRight },
    );
  }, []);

  // Lock background page scroll while dialog is open (preserving inner shell scrollTop) and move focus in
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;

    previouslyFocusedRef.current = document.activeElement as HTMLElement | null;

    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    const preventBackgroundScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && bodyRef.current && bodyRef.current.contains(target)) return;
      if (target && chipsRowRef.current && chipsRowRef.current.contains(target)) return;
      e.preventDefault();
    };

    document.addEventListener('wheel', preventBackgroundScroll, { passive: false, capture: true });
    document.addEventListener('touchmove', preventBackgroundScroll, { passive: false, capture: true });

    const rafId = window.requestAnimationFrame(() => {
      if (searchInputRef.current) {
        searchInputRef.current.focus({ preventScroll: true });
      } else {
        dialogRef.current?.focus({ preventScroll: true });
      }
      updateChipScrollFade();
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('wheel', preventBackgroundScroll, true);
      document.removeEventListener('touchmove', preventBackgroundScroll, true);
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [isOpen, updateChipScrollFade]);

  // Restore focus to the trigger control strictly on true -> false close transition
  useEffect(() => {
    if (wasOpenRef.current && !isOpen) {
      const target =
        returnFocusRef?.current && returnFocusRef.current.getClientRects().length > 0
          ? returnFocusRef.current
          : fallbackReturnFocusRef?.current && fallbackReturnFocusRef.current.getClientRects().length > 0
            ? fallbackReturnFocusRef.current
            : previouslyFocusedRef.current &&
                previouslyFocusedRef.current.isConnected &&
                previouslyFocusedRef.current.getClientRects().length > 0
              ? previouslyFocusedRef.current
              : null;

      window.requestAnimationFrame(() => {
        target?.focus({ preventScroll: true });
      });
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, returnFocusRef, fallbackReturnFocusRef]);

  // Re-evaluate chip scroll fades on resize when open
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    updateChipScrollFade();
    window.addEventListener('resize', updateChipScrollFade);
    return () => window.removeEventListener('resize', updateChipScrollFade);
  }, [isOpen, updateChipScrollFade]);

  // Capture Escape globally while dialog is open
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleGlobalKeyDown, true);
    return () => document.removeEventListener('keydown', handleGlobalKeyDown, true);
  }, [isOpen, onClose]);

  const handleDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Tab') {
      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (!active || active === first || !dialogRef.current?.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialogRef.current?.contains(active)) {
        e.preventDefault();
        first.focus();
      }
      return;
    }

    // Arrow key navigation strictly inside the card grid buttons (never hijacks search input cursor)
    const target = e.target as HTMLElement | null;
    if (
      target &&
      gridRef.current?.contains(target) &&
      (e.key === 'ArrowRight' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp')
    ) {
      const cards = Array.from(
        gridRef.current.querySelectorAll<HTMLButtonElement>('button[data-style-card="true"]'),
      );
      const currentIdx = cards.findIndex((btn) => btn === target);
      if (currentIdx !== -1 && cards.length > 0) {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const nextIdx = (currentIdx + delta + cards.length) % cards.length;
        cards[nextIdx]?.focus();
      }
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={backdropRef}
      data-testid="animation-style-backdrop"
      className="fixed inset-0 z-[var(--z-modal,60)] flex items-end md:items-center justify-center md:p-4 bg-black/65 backdrop-blur-2xs animate-fadeIn select-none"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropMouseDownRef.current) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Animation style catalog"
        data-testid="animation-style-dialog"
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="style-picker-dialog flex flex-col overflow-hidden shadow-2xl text-[12px] text-[var(--cc-text)] focus:outline-none animate-slideUp md:animate-fadeIn"
      >
        {/* Sticky Header */}
        <div
          data-testid="style-picker-header"
          className="px-3.5 pt-3 pb-2.5 md:px-4 md:pt-3 md:pb-2.5 border-b border-[var(--cc-border-strong)] bg-[var(--cc-card)] shrink-0 flex flex-col gap-2"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Wand2 size={15} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />
              <h2 className="font-semibold text-[14px] md:text-[13px] text-[var(--cc-text)] truncate">
                Animation style
              </h2>
            </div>
            <button
              type="button"
              data-testid="style-picker-close"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-7 md:h-7 inline-flex items-center justify-center rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-sidebar)] transition-colors cursor-pointer shrink-0"
              aria-label="Close"
            >
              <X size={16} className="md:w-3.5 md:h-3.5" />
            </button>
          </div>

          {stylesError && (
            <div className="flex items-center justify-between px-1 text-[11px] text-[var(--cc-muted)]">
              <span>{"Couldn't load styles right now. Showing the built-in set."}</span>
              <button
                type="button"
                onClick={onRetryLoad}
                className="ml-2 underline hover:text-[var(--cc-text)] cursor-pointer text-[11px]"
              >
                Retry
              </button>
            </div>
          )}

          {/* Search styles input (16px font & 44px min-height on mobile) */}
          <div className="relative">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--cc-muted)] pointer-events-none"
            />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="style-picker-search"
              value={styleSearchQuery}
              onChange={(e) => onChangeSearchQuery(e.target.value)}
              placeholder="Search styles (typography, 3D, glitch...)"
              className="w-full min-h-[44px] md:min-h-0 md:h-8 pl-9 md:pl-8 pr-3 py-1.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] text-[16px] md:text-[12px] text-[var(--cc-text)] placeholder-[var(--cc-muted)] focus:outline-none focus:border-[var(--cc-border-strong)]"
            />
          </div>

          {/* Sticky Horizontal Category Chips Row with edge fade indicators */}
          <div className="relative -mx-0.5">
            <div
              ref={chipsRowRef}
              data-testid="style-picker-categories"
              onScroll={updateChipScrollFade}
              className="flex items-center gap-1.5 overflow-x-auto scrollbar-none px-0.5 py-0.5"
            >
              {STYLE_CATEGORIES.map((cat) => {
                const isActive = styleCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    data-testid={`style-category-${cat.id}`}
                    aria-pressed={isActive}
                    onClick={(e) => {
                      onChangeCategory(cat.id);
                      e.currentTarget.scrollIntoView({
                        behavior: 'smooth',
                        block: 'nearest',
                        inline: 'nearest',
                      });
                    }}
                    onFocus={(e) => {
                      e.currentTarget.scrollIntoView({
                        block: 'nearest',
                        inline: 'nearest',
                      });
                    }}
                    className={`min-h-[44px] md:min-h-[28px] px-3 md:px-2.5 py-1 rounded-full text-[13px] md:text-[11.5px] whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                      isActive
                        ? 'bg-[var(--cc-accent)] text-white font-medium shadow-xs'
                        : 'bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-[var(--cc-border)]'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
            {chipScrollFade.left && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-7 bg-gradient-to-r from-[var(--cc-card)] to-transparent"
              />
            )}
            {chipScrollFade.right && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-9 bg-gradient-to-l from-[var(--cc-card)] to-transparent"
              />
            )}
          </div>
        </div>

        {/* Scrollable Body */}
        <div
          ref={bodyRef}
          data-testid="style-picker-body"
          className="flex-1 overflow-y-auto overscroll-contain claude-scroll min-h-0 p-3 md:p-3.5"
        >
          {loadingStyles ? (
            <div className="style-picker-grid">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] animate-pulse aspect-[16/13]"
                />
              ))}
            </div>
          ) : filteredStyles.length === 0 ? (
            <div
              data-testid="style-picker-empty"
              className="h-full min-h-[140px] flex flex-col items-center justify-center text-center px-4 py-8 text-[var(--cc-muted)]"
            >
              <div className="text-[13px] font-medium text-[var(--cc-text)]">No styles found</div>
              <div className="text-[12px] mt-1">
                Try another search term or switch category filters.
              </div>
            </div>
          ) : (
            <div ref={gridRef} data-testid="style-picker-grid" className="style-picker-grid">
              {filteredStyles.map((preset) => {
                const isSelected = selectedStyleId === preset.id;

                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-style-card="true"
                    data-testid={`style-card-${preset.id}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectStyle(preset)}
                    onMouseEnter={() => onCardMouseEnter(preset.id)}
                    onMouseLeave={() => onCardMouseLeave(preset.id)}
                    className={`group relative flex flex-col text-left w-full rounded-md overflow-hidden border cursor-pointer transition-all duration-200 ${
                      isSelected
                        ? 'border-[var(--cc-accent)] ring-2 ring-[var(--cc-accent)]/30 shadow-md'
                        : 'border-[var(--cc-border)] hover:border-[var(--cc-accent)] hover:-translate-y-0.5 shadow-xs'
                    }`}
                    style={{ backgroundColor: 'var(--cc-sidebar)' }}
                  >
                    {/* Consistent 16:9 Thumbnail Preview Canvas */}
                    <div
                      className="relative w-full aspect-video rounded-t-md overflow-hidden flex flex-col justify-between p-2 text-white shrink-0"
                      style={{ background: preset.gradient }}
                    >
                      {preset.sampleVideoUrl && (
                        <video
                          ref={(el) => {
                            if (el) videoRefs.current[preset.id] = el;
                          }}
                          src={preset.sampleVideoUrl}
                          poster={preset.posterUrl}
                          muted
                          loop
                          playsInline
                          preload="none"
                          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-200 ${
                            activeHoverVideoId === preset.id
                              ? 'opacity-100 z-10'
                              : 'opacity-0 pointer-events-none'
                          }`}
                          onError={() => onVideoError(preset.id)}
                        />
                      )}

                      {preset.posterUrl && !preset.sampleVideoUrl && (
                        <img
                          src={preset.posterUrl}
                          alt={preset.title}
                          className="absolute inset-0 w-full h-full object-cover opacity-80"
                        />
                      )}

                      {isSelected && (
                        <div className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[var(--cc-accent)] text-white flex items-center justify-center shadow-md z-20">
                          <Check size={11} strokeWidth={2.5} />
                        </div>
                      )}

                      {preset.sampleVideoUrl && activeHoverVideoId !== preset.id && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/20 transition-opacity duration-200">
                          <div className="w-8 h-8 rounded-full bg-white/20 backdrop-blur-xs flex items-center justify-center text-white">
                            <Play size={13} fill="currentColor" className="ml-0.5" />
                          </div>
                        </div>
                      )}

                      <div className="relative z-20">
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-mono bg-black/50 backdrop-blur-xs text-white/90">
                          {preset.categoryLabel}
                        </span>
                      </div>

                      <div className="relative z-20 text-[10px] font-mono text-white/90 line-clamp-1 drop-shadow-sm">
                        {preset.tags?.[0]}
                      </div>
                    </div>

                    {/* Card Details */}
                    <div className="p-2 flex-1 flex flex-col justify-between bg-[var(--cc-card)]">
                      <div>
                        <div className="font-semibold text-[12px] text-[var(--cc-text)] group-hover:text-[var(--cc-accent)] transition-colors line-clamp-1">
                          {preset.title}
                        </div>
                        <div className="text-[10.5px] text-[var(--cc-muted)] line-clamp-2 mt-0.5 leading-snug">
                          {preset.description}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div
          data-testid="style-picker-footer"
          className="px-3.5 py-2.5 md:px-4 md:py-2.5 border-t border-[var(--cc-border-strong)] bg-[var(--cc-card)] shrink-0 flex items-center justify-between gap-3"
        >
          <button
            type="button"
            data-testid="style-picker-clear"
            onClick={onClearStyle}
            className="min-h-[44px] md:min-h-[32px] px-3 -ml-3 md:px-2 md:-ml-2 rounded-sm text-[13px] md:text-[12px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-sidebar)] transition-colors cursor-pointer"
          >
            Clear
          </button>

          <button
            type="button"
            data-testid="style-picker-apply"
            onClick={onApplyStyle}
            className="min-h-[44px] md:min-h-[32px] px-4 md:px-3.5 py-1.5 rounded-control text-[13px] md:text-[12px] font-semibold text-white transition-all shadow-xs cursor-pointer"
            style={{ backgroundColor: 'var(--cc-accent)' }}
          >
            Apply style
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
