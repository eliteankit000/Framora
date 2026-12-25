import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, ChevronDown, ChevronRight, Loader2, XCircle } from 'lucide-react';
import type { ActivityStep } from './types';

function formatElapsed(ms?: number): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function StepStatusIcon({ status }: { status: ActivityStep['status'] }) {
  if (status === 'running') {
    return <Loader2 size={12} className="animate-spin motion-reduce:animate-none text-[var(--cc-accent)] shrink-0" aria-hidden="true" />;
  }
  if (status === 'done') {
    return <Check size={12} className="text-emerald-400 shrink-0" aria-hidden="true" />;
  }
  if (status === 'cancelled') {
    return <XCircle size={12} className="text-amber-400 shrink-0" aria-hidden="true" />;
  }
  return <AlertCircle size={12} className="text-rose-400 shrink-0" aria-hidden="true" />;
}

/**
 * Compact one-line activity step group (Claude Code style).
 * Shows real worker/tool events only — NEVER exposes private chain-of-thought.
 * Auto-collapses completed groups once all steps finish; expandable for summary/warnings.
 */
export const ActivityGroup: React.FC<{ steps: ActivityStep[] }> = React.memo(({ steps }) => {
  const hasRunning = steps.some((s) => s.status === 'running');
  const hasFailed = steps.some((s) => s.status === 'failed');
  const [groupOpen, setGroupOpen] = useState(hasRunning || hasFailed);
  const [expandedStepIds, setExpandedStepIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!hasRunning && !hasFailed) {
      setGroupOpen(false);
    } else if (hasRunning) {
      setGroupOpen(true);
    }
  }, [hasRunning, hasFailed]);

  if (!steps || steps.length === 0) return null;

  const doneCount = steps.filter((s) => s.status === 'done').length;
  const totalElapsedMs = steps.reduce((acc, s) => acc + (typeof s.elapsedMs === 'number' ? s.elapsedMs : 0), 0);
  const latestRunning = [...steps].reverse().find((s) => s.status === 'running');
  const headerLabel = latestRunning
    ? `${latestRunning.label}${
        typeof latestRunning.progressCurrent === 'number' && typeof latestRunning.progressTotal === 'number'
          ? ` — ${latestRunning.progressCurrent} of ${latestRunning.progressTotal}`
          : ''
      }`
    : hasFailed
      ? `${doneCount}/${steps.length} steps completed (errors)`
      : steps.length === 1
        ? steps[0].label
        : `${steps.length} steps completed`;

  const elapsedText = formatElapsed(totalElapsedMs || undefined);

  return (
    <div
      data-testid="chat-activity-group"
      className="my-2 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-card)]/45 text-[12px] overflow-hidden"
    >
      <button
        type="button"
        aria-expanded={groupOpen}
        onClick={() => setGroupOpen((v) => !v)}
        className="w-full px-2.5 py-1.5 min-h-[34px] flex items-center justify-between gap-2 text-left hover:bg-[var(--cc-card)] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <StepStatusIcon status={hasRunning ? 'running' : hasFailed ? 'failed' : steps[steps.length - 1].status} />
          <span className="truncate font-mono text-[11.5px] text-[var(--cc-muted)]">
            {headerLabel}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 text-[10.5px] font-mono text-[var(--cc-subtle)]">
          {elapsedText && <span>{elapsedText}</span>}
          {groupOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
        </div>
      </button>

      {groupOpen && (
        <ul className="border-t border-[var(--cc-border)] divide-y divide-[var(--cc-border)]/50 bg-[var(--cc-code-bg)]/45">
          {steps.map((step) => {
            const isStepExpanded = Boolean(expandedStepIds[step.activityId]);
            const hasDetails = Boolean(step.detail || step.summary || (step.warnings && step.warnings.length > 0));
            const stepTime = formatElapsed(step.elapsedMs);
            return (
              <li key={step.activityId} className="px-2.5 py-1.5">
                <button
                  type="button"
                  disabled={!hasDetails}
                  aria-expanded={hasDetails ? isStepExpanded : undefined}
                  onClick={() =>
                    hasDetails &&
                    setExpandedStepIds((prev) => ({
                      ...prev,
                      [step.activityId]: !prev[step.activityId],
                    }))
                  }
                  className={`w-full flex items-center justify-between gap-2 text-left ${
                    hasDetails ? 'cursor-pointer hover:text-[var(--cc-text)]' : 'cursor-default'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <StepStatusIcon status={step.status} />
                    <span className="truncate font-mono text-[11px] text-[var(--cc-text)]">
                      {step.label}
                      {typeof step.progressCurrent === 'number' && typeof step.progressTotal === 'number'
                        ? ` (${step.progressCurrent}/${step.progressTotal})`
                        : ''}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] text-[var(--cc-muted)]">
                    {stepTime && <span>{stepTime}</span>}
                    {hasDetails && (isStepExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />)}
                  </span>
                </button>
                {isStepExpanded && hasDetails && (
                  <div className="mt-1.5 ml-5 space-y-1 text-[11px] font-mono text-[var(--cc-muted)]">
                    {step.detail && (
                      <div className="break-words">
                        <span className="text-[var(--cc-subtle)]">Input: </span>
                        {step.detail}
                      </div>
                    )}
                    {step.summary && (
                      <div className="whitespace-pre-wrap break-words">
                        <span className="text-[var(--cc-subtle)]">Result: </span>
                        {step.summary}
                      </div>
                    )}
                    {step.warnings && step.warnings.length > 0 && (
                      <div className="text-amber-300 space-y-0.5">
                        {step.warnings.map((w, i) => (
                          <div key={i}>Warning: {w}</div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});

ActivityGroup.displayName = 'ActivityGroup';
