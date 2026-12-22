import React, { useRef, useState } from 'react';
import {
  Check,
  ListTodo,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Zap,
} from 'lucide-react';
import { DIRECTION_PLAN_OPTIONS, type EditMode } from '../types';
import { ComposerPortal } from './ComposerPortal';

export interface ComposerPlanSelectorProps {
  plan: EditMode;
  planSelected: boolean;
  onChangePlan: (nextPlan: EditMode) => void;
  onClearPlan?: () => void;
  visualMode: 'custom' | 'user_selected' | 'hybrid';
  onChangeVisualMode: (mode: 'custom' | 'user_selected' | 'hybrid') => void;
  disabled?: boolean;
}

function PlanIcon({
  plan,
  selected,
  size = 13,
}: {
  plan: EditMode;
  selected: boolean;
  size?: number;
}) {
  if (!selected) {
    return <ListTodo size={size} strokeWidth={1.75} className="text-[var(--cc-muted)] shrink-0" />;
  }
  if (plan === 'ask') {
    return <ShieldCheck size={size} strokeWidth={1.75} className="text-emerald-400 shrink-0" />;
  }
  if (plan === 'auto') {
    return (
      <Zap
        size={size}
        strokeWidth={1.75}
        style={{ color: 'var(--cc-accent)' }}
        className="shrink-0"
      />
    );
  }
  return <ListTodo size={size} strokeWidth={1.75} className="text-purple-400 shrink-0" />;
}

/**
 * Execution & Visual Plan compact icon toggle anchored in the Composer bottom toolbar.
 */
export const ComposerPlanSelector: React.FC<ComposerPlanSelectorProps> = ({
  plan,
  planSelected,
  onChangePlan,
  onClearPlan,
  visualMode,
  onChangeVisualMode,
  disabled = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [focusedIdx, setFocusedIdx] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const activeOption =
    DIRECTION_PLAN_OPTIONS.find((opt) => opt.id === plan) ?? DIRECTION_PLAN_OPTIONS[0];

  const closeMenu = (restoreFocus = false) => {
    setMenuOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  const openMenu = () => {
    if (disabled) return;
    const idx = DIRECTION_PLAN_OPTIONS.findIndex((opt) => opt.id === plan);
    setFocusedIdx(idx >= 0 ? idx : 0);
    setMenuOpen(true);
  };

  const handleSelectPlan = (nextPlan: EditMode, restoreFocus = false) => {
    onChangePlan(nextPlan);
    closeMenu(restoreFocus);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (menuOpen) closeMenu(true);
      else openMenu();
    }
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const total = DIRECTION_PLAN_OPTIONS.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusedIdx((prev) => (prev + 1) % total);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIdx((prev) => (prev - 1 + total) % total);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setFocusedIdx(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setFocusedIdx(total - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = DIRECTION_PLAN_OPTIONS[focusedIdx];
      if (target) handleSelectPlan(target.id, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeMenu(true);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-testid="composer-plan-selector"
        data-plan-value={planSelected ? activeOption.id : 'unselected'}
        data-plan-selected={planSelected ? 'true' : 'false'}
        aria-label={
          planSelected
            ? `Plan: ${activeOption.label}. Shift+Tab to cycle.`
            : 'Select execution plan (Shift+Tab to cycle)'
        }
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => (menuOpen ? closeMenu(false) : openMenu())}
        onKeyDown={handleTriggerKeyDown}
        title={
          planSelected
            ? `Plan: ${activeOption.label} (Shift+Tab to cycle)`
            : 'Select execution plan (Shift+Tab to cycle)'
        }
        className={`composer-plan-btn h-[30px] px-[7px] inline-flex items-center justify-center gap-1 rounded-sm border text-[12px] font-medium transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-border-strong)] shrink-0 cursor-pointer ${
          planSelected
            ? 'border-[var(--cc-accent)]/70 bg-[var(--cc-accent)]/14 text-[var(--cc-text)]'
            : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:border-[var(--cc-border-strong)]'
        } ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
      >
        <PlanIcon plan={activeOption.id} selected={planSelected} size={14} />
        <span className="composer-tools-text whitespace-nowrap leading-none">
          {planSelected ? activeOption.shortLabel : 'Tools'}
        </span>
      </button>

      <ComposerPortal
        isOpen={menuOpen}
        onClose={() => closeMenu(false)}
        triggerRef={triggerRef}
        align="left"
        panelWidth={268}
        isBottomSheetOnMobile={true}
        ariaLabel="Select execution plan and visual mode"
        onKeyDown={handleMenuKeyDown}
        className="w-full sm:w-[268px] py-1.5 text-[12px] bg-[var(--cc-card)] border border-[var(--cc-border-strong)] shadow-xl overflow-hidden"
      >
        <div role="menu" aria-label="Execution plans" className="px-1">
          <div className="px-2.5 pt-1 pb-1 text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
            Execution Plan
          </div>

          {DIRECTION_PLAN_OPTIONS.map((m, idx) => {
            const active = planSelected && plan === m.id;
            const focused = focusedIdx === idx;
            return (
              <button
                key={m.id}
                type="button"
                role="menuitemradio"
                data-testid={`composer-plan-option-${m.id}`}
                aria-checked={active}
                onMouseEnter={() => setFocusedIdx(idx)}
                onClick={() => handleSelectPlan(m.id, false)}
                className={`w-full px-2.5 py-1.5 rounded-sm text-left flex items-start justify-between gap-2 text-[var(--cc-text)] transition-colors cursor-pointer ${
                  focused ? 'bg-[var(--cc-sidebar)]' : 'hover:bg-[var(--cc-sidebar)]'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0">
                  <span className="mt-0.5 shrink-0">
                    <PlanIcon plan={m.id} selected={true} size={14} />
                  </span>
                  <div className="min-w-0">
                    <div className="font-medium text-[12px]">{m.label}</div>
                    <div className="text-[10.5px] text-[var(--cc-muted)] leading-snug">
                      {m.description}
                    </div>
                  </div>
                </div>
                {active && (
                  <Check
                    size={13}
                    strokeWidth={2}
                    style={{ color: 'var(--cc-accent)' }}
                    className="shrink-0 mt-0.5"
                  />
                )}
              </button>
            );
          })}

          <div className="claude-hairline-t my-1.5" />
          <div className="px-2.5 py-1 flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
              Visual Mode
            </span>
            <Sliders size={11} className="text-[var(--cc-muted)] opacity-60" />
          </div>

          {[
            {
              key: 'custom',
              label: 'Custom dynamic',
              desc: 'AI adapts visuals to match script tone',
            },
            {
              key: 'user_selected',
              label: 'User-selected',
              desc: 'Strictly follows the chosen animation style',
            },
            {
              key: 'hybrid',
              label: 'Hybrid',
              desc: 'Bases look on chosen style with AI adaptations',
            },
          ].map((vm) => (
            <button
              key={vm.key}
              type="button"
              data-testid={`composer-visual-option-${vm.key}`}
              onClick={() => {
                onChangeVisualMode(vm.key as 'custom' | 'user_selected' | 'hybrid');
                closeMenu(false);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg hover:bg-[var(--cc-sidebar)] text-left flex items-start justify-between text-[var(--cc-text)] transition-colors cursor-pointer"
            >
              <div>
                <div className="font-medium text-[12px]">{vm.label}</div>
                <div className="text-[10.5px] text-[var(--cc-muted)] leading-tight">{vm.desc}</div>
              </div>
              {visualMode === vm.key && (
                <Check
                  size={13}
                  strokeWidth={2}
                  style={{ color: 'var(--cc-accent)' }}
                  className="shrink-0 mt-0.5"
                />
              )}
            </button>
          ))}

          {planSelected && onClearPlan && (
            <div className="mt-1 pt-1 px-1.5 pb-0.5 border-t border-[var(--cc-border)]">
              <button
                type="button"
                data-testid="composer-plan-clear-btn"
                onClick={() => {
                  onClearPlan();
                  closeMenu(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg text-[11px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-sidebar)] transition-colors cursor-pointer"
              >
                <RotateCcw size={11} className="shrink-0" />
                <span>Clear plan selection</span>
              </button>
            </div>
          )}
        </div>
      </ComposerPortal>
    </>
  );
};
