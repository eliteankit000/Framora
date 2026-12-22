import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileCode2,
  ListChecks,
  Loader2,
  Slash,
} from 'lucide-react';
import type { ProgressTrackerPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

export function formatProgressTrackerCopy(payload: ProgressTrackerPayload, title: string): string {
  const pctStr = payload.overallPct !== null ? `${payload.overallPct}%` : 'not available';
  const countStr =
    payload.completedCount !== null && payload.totalApplicableCount !== null
      ? `${payload.completedCount}/${payload.totalApplicableCount}`
      : 'not available';
  const lines = [`# ${title}`, `Progress: ${pctStr} (${countStr} milestones)`];
  if (payload.capabilities.length > 0) {
    const measured = payload.capabilities.filter((c) => c.state === 'measured').length;
    const inferred = payload.capabilities.filter((c) => c.state === 'inferred').length;
    const unavailable = payload.capabilities.filter((c) => c.state === 'unavailable').length;
    const blocked = payload.capabilities.filter((c) => c.state === 'blocked').length;
    lines.push(
      `Capabilities: ${measured} measured · ${inferred} inferred · ${unavailable} unavailable · ${blocked} blocked`,
    );
  }
  return lines.join('\n');
}

export const ProgressTrackerArtifactView: React.FC<
  GenerativeArtifactViewProps<ProgressTrackerPayload>
> = ({ artifact, onAction, isPrimaryArtifact = true }) => {
  const { payload } = artifact;
  const [milestonesOpen, setMilestonesOpen] = useState(true);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(true);

  const openStyleChip = payload.actions?.find((a) => a.actionId === 'open_style_artifact');
  const otherActions = (payload.actions || []).filter((a) => a.actionId !== 'open_style_artifact');

  const capStats = useMemo(() => {
    if (payload.capabilitiesSummary) return payload.capabilitiesSummary;
    const caps = payload.capabilities || [];
    return {
      measured: caps.filter((c) => c.state === 'measured').length,
      inferred: caps.filter((c) => c.state === 'inferred').length,
      unavailable: caps.filter((c) => c.state === 'unavailable').length,
      blocked: caps.filter((c) => c.state === 'blocked').length,
    };
  }, [payload.capabilities, payload.capabilitiesSummary]);

  const groupedCapabilities = useMemo(() => {
    const map = new Map<string, ProgressTrackerPayload['capabilities']>();
    for (const c of payload.capabilities || []) {
      const grp = c.group ? c.group.replace(/_/g, ' ') : 'general';
      const arr = map.get(grp) || [];
      arr.push(c);
      map.set(grp, arr);
    }
    return Array.from(map.entries());
  }, [payload.capabilities]);

  const pctBadge = payload.overallPct !== null ? `${payload.overallPct}%` : 'not available';
  const milestoneCountLabel =
    payload.completedCount !== null && payload.totalApplicableCount !== null
      ? `${payload.completedCount}/${payload.totalApplicableCount}`
      : 'not available';

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<ListChecks size={14} style={{ color: 'var(--cc-accent)' }} />}
      copyText={formatProgressTrackerCopy(payload, artifact.title)}
      showExpand
      headerBadges={
        <span
          data-testid={isPrimaryArtifact ? 'foundry-progress-pct' : undefined}
          className="px-2 py-0.2 rounded-full font-mono text-[10px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] shrink-0"
        >
          {pctBadge}
        </span>
      }
      headerRightActions={
        openStyleChip ? (
          <button
            type="button"
            data-testid="toggle-chat-live-artifact-btn"
            onClick={(e) => {
              e.stopPropagation();
              void onAction(openStyleChip.actionId, openStyleChip.params);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/12 text-[10.5px] font-medium text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/20 cursor-pointer shrink-0"
          >
            <FileCode2 size={11} style={{ color: 'var(--cc-accent)' }} />
            <span>{openStyleChip.label}</span>
          </button>
        ) : null
      }
    >
      {() => (
        <div
          data-testid={isPrimaryArtifact ? 'foundry-progress-window' : undefined}
          className="space-y-3 text-[11.5px] min-w-0"
        >
          {/* Progress Bar */}
          {payload.overallPct !== null && (
            <div className="w-full h-1.5 rounded-full bg-[var(--cc-sidebar)] overflow-hidden border border-[var(--cc-border)]">
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${Math.max(2, payload.overallPct)}%`,
                  backgroundColor: 'var(--cc-accent)',
                }}
              />
            </div>
          )}

          {/* Active Background Job */}
          {payload.activeJob && !['completed', 'cancelled', 'failed'].includes(payload.activeJob.status) && (
            <div
              data-testid="re-active-job-banner"
              className="p-2 rounded-md border border-[var(--cc-accent)]/40 bg-[var(--cc-accent)]/10 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 size={12} className="animate-spin shrink-0" style={{ color: 'var(--cc-accent)' }} />
                <span className="font-medium text-[11px] text-[var(--cc-text)] truncate">
                  {payload.activeJob.currentStage || payload.activeJob.status}
                  {payload.activeJob.progressPct !== null && payload.activeJob.progressPct !== undefined
                    ? ` (${payload.activeJob.progressPct}%)`
                    : ''}
                </span>
              </div>
            </div>
          )}

          {/* Readiness Gates Strip (Honest values or 'not available') */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10.5px]">
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Evidence</div>
              <div className="font-mono font-semibold text-[var(--cc-text)]">
                {payload.evidenceCoveragePct !== null && payload.evidenceCoveragePct !== undefined
                  ? `${payload.evidenceCoveragePct}%`
                  : 'not available'}
              </div>
            </div>
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Renderer</div>
              <div className="font-mono font-semibold text-[var(--cc-text)]">
                {payload.rendererSupportedPct !== null && payload.rendererSupportedPct !== undefined
                  ? `${payload.rendererSupportedPct}%`
                  : 'not available'}
              </div>
            </div>
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Preview QA</div>
              <div
                className={`font-mono font-semibold ${
                  payload.previewQaPassed === true ? 'text-emerald-400' : 'text-[var(--cc-text)]'
                }`}
              >
                {payload.previewQaPassed === true
                  ? 'Passed'
                  : payload.previewQaPassed === false
                    ? 'Pending'
                    : 'not available'}
              </div>
            </div>
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Approval</div>
              <div
                className={`font-mono font-semibold ${
                  payload.approvalApproved === true ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {payload.approvalApproved === true
                  ? 'Approved'
                  : payload.approvalApproved === false
                    ? 'Required'
                    : 'not available'}
              </div>
            </div>
          </div>

          {/* 5% Milestone Steps */}
          <div className="space-y-1.5 pt-1 border-t border-[var(--cc-border)]">
            <button
              type="button"
              aria-expanded={milestonesOpen}
              onClick={() => setMilestonesOpen((p) => !p)}
              className="w-full min-h-[44px] sm:min-h-0 flex items-center justify-between text-[11px] font-semibold text-[var(--cc-text)] cursor-pointer"
            >
              <span>5% Milestones ({milestoneCountLabel})</span>
              {milestonesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
            {milestonesOpen && (
              payload.milestones.length > 0 ? (
                <div className="space-y-1 max-h-52 overflow-y-auto claude-scroll pr-1">
                  {payload.milestones.map((m) => (
                    <div
                      key={m.key}
                      className="flex items-center justify-between gap-2 text-[10.5px] py-0.5"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {m.status === 'completed' ? (
                          <CheckCircle2 size={11} className="text-emerald-400 shrink-0" />
                        ) : m.status === 'active' ? (
                          <Loader2 size={11} className="animate-spin shrink-0" style={{ color: 'var(--cc-accent)' }} />
                        ) : m.status === 'skipped' ? (
                          <Slash size={10} className="text-[var(--cc-muted)] shrink-0" />
                        ) : m.status === 'invalidated' ? (
                          <AlertTriangle size={11} className="text-amber-400 shrink-0" />
                        ) : (
                          <Circle size={10} className="text-[var(--cc-muted)]/60 shrink-0" />
                        )}
                        <span
                          className={`truncate ${
                            m.status === 'skipped'
                              ? 'line-through text-[var(--cc-muted)]'
                              : 'text-[var(--cc-text)]'
                          }`}
                        >
                          {m.label}
                        </span>
                      </div>
                      <span className="font-mono text-[9.5px] text-[var(--cc-muted)] shrink-0">
                        {m.pct}%
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-[var(--cc-muted)]">
                  Milestone steps: not available
                </div>
              )
            )}
          </div>

          {/* Capabilities List Grouped + Count Summary */}
          <div className="space-y-1.5 pt-1 border-t border-[var(--cc-border)]">
            <button
              type="button"
              aria-expanded={capabilitiesOpen}
              onClick={() => setCapabilitiesOpen((p) => !p)}
              className="w-full min-h-[44px] sm:min-h-0 flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--cc-text)] cursor-pointer text-left"
            >
              <span className="truncate">
                Capabilities ({capStats.measured} measured · {capStats.inferred} inferred ·{' '}
                {capStats.unavailable} unavailable · {capStats.blocked} blocked)
              </span>
              {capabilitiesOpen ? <ChevronDown size={13} className="shrink-0" /> : <ChevronRight size={13} className="shrink-0" />}
            </button>

            {capabilitiesOpen && (
              payload.capabilities.length > 0 ? (
                <div
                  data-testid="re-capability-truth-list"
                  className="space-y-2 max-h-60 overflow-y-auto claude-scroll pr-1"
                >
                  {groupedCapabilities.map(([grpName, items]) => (
                    <div key={grpName} className="space-y-1">
                      <div className="text-[9.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                        {grpName}
                      </div>
                      {items.map((cap) => (
                        <div
                          key={cap.id}
                          className="p-1.5 rounded-sm border border-[var(--cc-border)]/70 bg-[var(--cc-sidebar)] text-[10.5px] space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[var(--cc-text)] truncate">{cap.label}</span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full font-mono text-[9px] uppercase shrink-0 ${
                                cap.state === 'measured'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : cap.state === 'inferred'
                                    ? 'bg-amber-500/15 text-amber-400'
                                    : cap.state === 'blocked'
                                      ? 'bg-zinc-500/20 text-[var(--cc-muted)]'
                                      : 'bg-rose-500/15 text-rose-400'
                              }`}
                            >
                              {cap.state}
                            </span>
                          </div>
                          {cap.reason && (
                            <div className="text-[9.5px] text-[var(--cc-muted)] leading-snug break-words">
                              {cap.reason}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-[var(--cc-muted)]">
                  Analyzer capabilities: not available
                </div>
              )
            )}
          </div>

          {otherActions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[var(--cc-border)]">
              {otherActions.map((act, idx) => (
                <button
                  key={`${act.actionId}-${idx}`}
                  type="button"
                  disabled={act.disabled}
                  onClick={() => void onAction(act.actionId, act.params)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] font-medium border cursor-pointer disabled:opacity-45 ${
                    act.variant === 'primary'
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)] text-white'
                      : 'border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:border-[var(--cc-accent)]'
                  }`}
                >
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
