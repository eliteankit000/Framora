import React, { useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Circle, Loader2, MinusCircle, XCircle } from 'lucide-react';
import type { PlanChecklistData, PlanChecklistStep } from './types';

function StepIcon({ status }: { status: PlanChecklistStep['status'] }) {
  switch (status) {
    case 'done':
      return <CheckCircle2 size={13} className="text-emerald-400 shrink-0" aria-hidden="true" />;
    case 'running':
      return <Loader2 size={13} className="animate-spin motion-reduce:animate-none text-[var(--cc-accent)] shrink-0" aria-hidden="true" />;
    case 'failed':
      return <XCircle size={13} className="text-rose-400 shrink-0" aria-hidden="true" />;
    case 'skipped':
      return <MinusCircle size={13} className="text-[var(--cc-subtle)] shrink-0" aria-hidden="true" />;
    default:
      return <Circle size={13} className="text-[var(--cc-subtle)] opacity-60 shrink-0" aria-hidden="true" />;
  }
}

/**
 * Compact inline plan checklist that updates live and auto-collapses once finished.
 */
export const PlanChecklist: React.FC<{ plan: PlanChecklistData }> = React.memo(({ plan }) => {
  const allFinished =
    plan.steps.length > 0 &&
    plan.steps.every((s) => s.status === 'done' || s.status === 'skipped');
  const [open, setOpen] = useState(!plan.collapsed && !allFinished);

  useEffect(() => {
    if (plan.collapsed || allFinished) {
      setOpen(false);
    }
  }, [plan.collapsed, allFinished]);

  if (!plan.steps || plan.steps.length === 0) return null;

  const doneCount = plan.steps.filter((s) => s.status === 'done').length;

  return (
    <div
      data-testid="chat-plan-checklist"
      className="my-2.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-card)]/55 overflow-hidden text-[12px]"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-1.5 min-h-[34px] flex items-center justify-between gap-2 text-left hover:bg-[var(--cc-card)] cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {allFinished ? (
            <CheckCircle2 size={13} className="text-emerald-400 shrink-0" aria-hidden="true" />
          ) : (
            <Loader2 size={13} className="animate-spin motion-reduce:animate-none text-[var(--cc-accent)] shrink-0" aria-hidden="true" />
          )}
          <span className="truncate font-medium text-[var(--cc-text)]">{plan.title}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10.5px] text-[var(--cc-muted)]">
          <span>
            {doneCount}/{plan.steps.length}
          </span>
          {open ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
        </div>
      </button>

      {open && (
        <ul className="px-3 py-2 border-t border-[var(--cc-border)] space-y-1.5">
          {plan.steps.map((step) => (
            <li
              key={step.id}
              className={`flex items-start gap-2 leading-snug ${
                step.status === 'done' || step.status === 'skipped'
                  ? 'text-[var(--cc-muted)] line-through'
                  : 'text-[var(--cc-text)]'
              }`}
            >
              <span className="mt-0.5">
                <StepIcon status={step.status} />
              </span>
              <span className="flex-1">{step.label}</span>
              <span className="sr-only">{step.status}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

PlanChecklist.displayName = 'PlanChecklist';
