import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';

export interface ComposerPortalProps {
  isOpen: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
  align?: 'left' | 'right';
  className?: string;
  radiusClass?: string;
  isBottomSheetOnMobile?: boolean;
  panelWidth?: number;
  panelMaxHeight?: number;
  ariaLabel?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  contentRef?: React.RefObject<HTMLDivElement | null>;
  tabIndex?: number;
}

export const ComposerPortal: React.FC<ComposerPortalProps> = ({
  isOpen,
  onClose,
  triggerRef,
  children,
  align = 'left',
  className = '',
  radiusClass = 'rounded-md',
  isBottomSheetOnMobile = true,
  panelWidth = 260,
  panelMaxHeight = 520,
  ariaLabel,
  onKeyDown,
  contentRef,
  tabIndex = 0,
}) => {
  const innerRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const activeRef = contentRef || innerRef;

  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
    maxHeight: number;
  }>({
    bottom: 0,
    maxHeight: panelMaxHeight,
  });

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return;
    const mobile = window.innerWidth < 640;
    setIsMobile(mobile);

    if (mobile && isBottomSheetOnMobile) return;
    if (!triggerRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const gap = 8;
    const w = panelWidth;

    const horizCoords =
      align === 'right'
        ? {
            right: Math.max(
              8,
              Math.min(window.innerWidth - rect.right, Math.max(8, window.innerWidth - w - 8)),
            ),
          }
        : {
            left: Math.max(8, Math.min(rect.left, Math.max(8, window.innerWidth - w - 8))),
          };

    const spaceAbove = Math.max(120, rect.top - 16);
    const spaceBelow = Math.max(120, window.innerHeight - rect.bottom - 16);
    const measuredHeight = scrollerRef.current
      ? scrollerRef.current.scrollHeight + 16
      : panelMaxHeight;
    const desiredHeight = Math.min(measuredHeight, panelMaxHeight);
    const placeAbove = spaceAbove >= desiredHeight || spaceAbove >= spaceBelow;

    if (placeAbove) {
      const bottom = Math.max(8, window.innerHeight - rect.top + gap);
      const maxHeight = Math.min(spaceAbove, panelMaxHeight);
      setCoords({ bottom, maxHeight, ...horizCoords });
    } else {
      const top = Math.max(8, rect.bottom + gap);
      const maxHeight = Math.min(spaceBelow, panelMaxHeight);
      setCoords({ top, maxHeight, ...horizCoords });
    }
  }, [triggerRef, align, isBottomSheetOnMobile, panelWidth, panelMaxHeight]);

  useLayoutEffect(() => {
    if (isOpen) {
      updatePosition();
    }
  }, [isOpen, updatePosition]);

  useEffect(() => {
    if (!isOpen) return;

    const handleResizeOrScroll = () => {
      updatePosition();
    };

    window.addEventListener('resize', handleResizeOrScroll);
    window.addEventListener('scroll', handleResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', handleResizeOrScroll);
      window.removeEventListener('scroll', handleResizeOrScroll, true);
    };
  }, [isOpen, updatePosition]);

  // Click outside and Escape key handling
  useEffect(() => {
    if (!isOpen) return;

    function handleDocumentClick(e: MouseEvent | TouchEvent) {
      const target = e.target as Node;
      if (activeRef.current && activeRef.current.contains(target)) return;
      if (triggerRef.current && triggerRef.current.contains(target)) return;
      onClose();
    }

    function handleGlobalKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    }

    document.addEventListener('mousedown', handleDocumentClick);
    document.addEventListener('touchstart', handleDocumentClick);
    document.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleDocumentClick);
      document.removeEventListener('touchstart', handleDocumentClick);
      document.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [isOpen, onClose, triggerRef, activeRef]);

  // Auto focus portal container when opened for keyboard accessibility
  useEffect(() => {
    if (isOpen && activeRef.current) {
      // Focus if no child input is already focused
      const hasFocusedInput = activeRef.current.querySelector(
        'input:focus, textarea:focus'
      );
      if (!hasFocusedInput) {
        activeRef.current.focus();
      }
    }
  }, [isOpen, activeRef]);

  if (!isOpen || typeof document === 'undefined') return null;

  // Mobile Bottom Sheet Mode
  if (isMobile && isBottomSheetOnMobile) {
    return createPortal(
      <div
        className="fixed inset-0 select-none"
        style={{ zIndex: 'var(--z-popover, 50)' }}
      >
        {/* Backdrop Overlay */}
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-2xs transition-opacity animate-fadeIn"
          onClick={onClose}
        />
        {/* Bottom Sheet Container */}
        <div
          ref={activeRef}
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel}
          tabIndex={tabIndex}
          onKeyDown={onKeyDown}
          className={`fixed inset-x-0 bottom-0 rounded-t-xl border-t border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-2xl flex flex-col max-h-[85dvh] overflow-hidden animate-slideUp focus:outline-none ${className}`}
          style={{
            backgroundColor: 'var(--cc-card)',
            zIndex: 'var(--z-popover, 50)',
          }}
        >
          {/* Mobile Handle Pill */}
          <div className="w-10 h-1 bg-[var(--cc-border)] rounded-full mx-auto my-2.5 shrink-0" />
          <div
            ref={scrollerRef}
            data-composer-portal-scroller="true"
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain claude-scroll"
          >
            {children}
          </div>
        </div>
      </div>,
      document.body
    );
  }

  // Desktop Floating Popover Mode
  return createPortal(
    <div
      ref={activeRef}
      role="dialog"
      aria-label={ariaLabel}
      tabIndex={tabIndex}
      onKeyDown={onKeyDown}
      className={`fixed ${radiusClass} shadow-xl flex flex-col overflow-hidden animate-fadeIn focus:outline-none bg-[var(--cc-card)] border border-[var(--cc-border-strong)] ${className}`}
      style={{
        top: coords.top !== undefined ? `${coords.top}px` : undefined,
        bottom: coords.bottom !== undefined ? `${coords.bottom}px` : undefined,
        left: coords.left !== undefined ? `${coords.left}px` : undefined,
        right: coords.right !== undefined ? `${coords.right}px` : undefined,
        maxWidth: 'calc(100vw - 16px)',
        maxHeight: `${coords.maxHeight}px`,
        zIndex: 'var(--z-popover, 50)',
        backgroundColor: 'var(--cc-card)',
        border: '1px solid var(--cc-border-strong)',
      }}
    >
      <div
        ref={scrollerRef}
        data-composer-portal-scroller="true"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain claude-scroll"
      >
        {children}
      </div>
    </div>,
    document.body
  );
};
