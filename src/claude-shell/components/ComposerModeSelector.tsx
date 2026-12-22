import React from 'react';
import { Lock, ScanSearch, Scissors, Sparkles } from 'lucide-react';
import type { ComposerMode, ComposerModeOptionDescriptor } from '../types';

interface ComposerModeSelectorProps {
  activeMode: ComposerMode;
  options: ComposerModeOptionDescriptor[];
  onSelectMode: (mode: ComposerMode) => void;
  onUnlockMode?: (mode: 'create' | 'edit') => void;
  disabled?: boolean;
  loading?: boolean;
  embedded?: boolean;
}

const COMPACT_LABELS: Record<ComposerMode, string> = {
  create: 'Create',
  edit: 'Edit',
  reverse_engineering: 'Reverse',
};

function ModeGlyph({ mode }: { mode: ComposerMode }) {
  if (mode === 'edit') return <Scissors size={14} strokeWidth={1.85} />;
  if (mode === 'reverse_engineering') return <ScanSearch size={14} strokeWidth={1.85} />;
  return <Sparkles size={14} strokeWidth={1.85} />;
}

export const ComposerModeSelector: React.FC<ComposerModeSelectorProps> = ({
  activeMode,
  options,
  onSelectMode,
  onUnlockMode,
  disabled = false,
  loading = false,
  embedded = true,
}) => {
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const availableOpts = options.filter((o) => o.available);
    if (availableOpts.length === 0) return;
    const idx = availableOpts.findIndex((o) => o.id === activeMode);
    if (idx === -1) return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextOpt = availableOpts[(idx + delta + availableOpts.length) % availableOpts.length];
    if (nextOpt && nextOpt.id !== activeMode) {
      onSelectMode(nextOpt.id);
    }
  };

  return (
    <div
      data-testid="composer-mode-selector"
      data-composer-mode={activeMode}
      role="radiogroup"
      aria-label="Production mode selector"
      onKeyDown={handleKeyDown}
      className={
        embedded
          ? 'inline-flex items-center min-w-0 max-w-full overflow-x-auto scrollbar-none'
          : 'mt-1.5 flex items-center gap-2 px-1 max-w-full overflow-x-auto scrollbar-none'
      }
    >
      {!embedded && (
        <span className="text-[10.5px] font-bold tracking-wider uppercase text-[var(--cc-muted)] shrink-0 select-none">
          MODE:
        </span>
      )}

      <div
        className="composer-mode-track inline-flex items-center gap-[1px] h-[30px] p-0 rounded-sm border shrink-0 overflow-hidden"
        style={{
          backgroundColor: 'var(--cc-sidebar)',
          borderColor: 'var(--cc-border)',
        }}
      >
        {options.map((opt) => {
          const isActive = opt.id === activeMode;
          const isLocked = !opt.available;
          const fullModeName =
            opt.id === 'reverse_engineering'
              ? 'Reverse Engineering Mode'
              : `${opt.label} Mode`;

          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={isActive}
              aria-label={fullModeName}
              data-testid={`composer-mode-option-${opt.id}`}
              data-active={isActive ? 'true' : 'false'}
              title={
                isLocked
                  ? `${fullModeName}: ${opt.unavailableReason || opt.unavailableBadge || 'Unavailable'}`
                  : `${fullModeName} — ${opt.description}`
              }
              disabled={disabled || (isLocked && !opt.canUnlock) || loading}
              onClick={() => {
                if (isLocked) {
                  if (opt.canUnlock && (opt.id === 'create' || opt.id === 'edit') && onUnlockMode) {
                    onUnlockMode(opt.id);
                  }
                  return;
                }
                onSelectMode(opt.id);
              }}
              className={`composer-mode-btn h-full px-1.5 rounded-sm inline-flex items-center justify-center gap-1 text-[12px] font-medium whitespace-nowrap transition-all duration-150 focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-accent)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                isActive
                  ? 'font-semibold'
                  : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card)]/60'
              }`}
              style={
                isActive
                  ? {
                      backgroundColor: 'var(--cc-accent-subtle)',
                      color: 'var(--cc-text)',
                      boxShadow: 'inset 0 0 0 1px var(--cc-accent)',
                    }
                  : undefined
              }
            >
              <span
                style={isActive ? { color: 'var(--cc-accent)' } : undefined}
                className="inline-flex items-center shrink-0"
              >
                <ModeGlyph mode={opt.id} />
              </span>
              <span className={opt.id === 'create' ? 'composer-mode-create-text' : 'composer-mode-secondary-text'}>
                {COMPACT_LABELS[opt.id]}
              </span>
              {isLocked && (
                <Lock size={9} className="text-[var(--cc-muted)] opacity-80 -ml-0.5 shrink-0" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
