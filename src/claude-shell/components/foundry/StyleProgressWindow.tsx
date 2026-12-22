import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Loader2,
  PanelLeftClose,
  ShieldAlert,
  Slash,
} from 'lucide-react';
import type { ReAnalyzerCapability } from '../../../lib/reverse-engineering-api';

interface StyleProgressWindowProps {
  progress: {
    overallPct: number;
    completedCount: number;
    totalApplicableCount: number;
    invalidatedCount: number;
    milestones: Array<{ pct: number; key: string; label: string; status: string; detail?: string }>;
  } | null;
  coverage: {
    overallApplicableCoveragePct: number;
    counts: {
      measured: number;
      observed: number;
      inferred: number;
      missing: number;
      notApplicableOrSkipped: number;
      unsupported: number;
    };
    domains: Array<{
      domain: string;
      label: string;
      state: string;
      coveragePct: number | null;
      missingCount: number;
    }>;
    assessments: {
      evidenceCoverage: { pct: number; status: string };
      rendererCompatibility: { supportedPct: number; unsupportedCount: number; status: string };
      previewQa: { hasPreview: boolean; passed: boolean; staleForRevision: boolean };
      userApproval: { approved: boolean };
    };
    gaps: Array<{ domain: string; missingOrConflict: string; recommendedInput: string }>;
  } | null;
  capabilities: ReAnalyzerCapability[];
  activeJob?: any | null;
  loading?: boolean;
  hasStyle: boolean;
  onSkipToggleDomain?: (domain: string, nextState: 'user_skipped' | 'detected') => void;
  onCancelJob?: (jobId: string) => void;
  onCollapse?: () => void;
  fullWidth?: boolean;
}

export const StyleProgressWindow: React.FC<StyleProgressWindowProps> = ({
  progress,
  coverage,
  capabilities,
  activeJob,
  loading = false,
  hasStyle,
  onSkipToggleDomain,
  onCancelJob,
  onCollapse,
  fullWidth = false,
}) => {
  const [milestonesExpanded, setMilestonesExpanded] = useState(true);
  const [domainsExpanded, setDomainsExpanded] = useState(true);
  const [capsExpanded, setCapsExpanded] = useState(true);

  const measuredCaps = capabilities.filter((c) => c.state === 'measured').length;
  const unavailCaps = capabilities.filter((c) => c.state === 'unavailable' || c.state === 'blocked').length;
  const overallPct = progress?.overallPct ?? (activeJob ? Math.round((activeJob.progress_pct || 0) / 5) * 5 : 0);

  return (
    <aside
      data-testid="foundry-progress-window"
      aria-label="Video Style Creation Progress and Capabilities Analyzer"
      className={`${
        fullWidth
          ? 'w-full'
          : 'w-full lg:w-[272px] xl:w-[292px] shrink-0 border-r border-[var(--cc-border)] bg-[var(--cc-card)]'
      } flex flex-col min-h-0 overflow-y-auto claude-scroll p-3 space-y-3 text-[11.5px]`}
    >
      {/* Header + Collapse */}
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--cc-border)]">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--cc-muted)]">
            Style Progress &amp; Analyzer
          </div>
          <div className="flex items-baseline gap-2 mt-0.5">
            <span className="font-mono text-[18px] font-semibold text-[var(--cc-text)]" data-testid="foundry-progress-pct">
              {overallPct}%
            </span>
            {coverage && (
              <span className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                · {coverage.overallApplicableCoveragePct}% evidence
              </span>
            )}
          </div>
        </div>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            title="Collapse progress analyzer window"
            className="hidden lg:inline-flex p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-sidebar)] cursor-pointer"
          >
            <PanelLeftClose size={14} />
          </button>
        )}
      </div>

      {/* Real 0-100% Progress Bar */}
      <div className="w-full h-1.5 rounded-full bg-[var(--cc-sidebar)] overflow-hidden border border-[var(--cc-border)]">
        <div
          className="h-full transition-all duration-300"
          style={{ width: `${Math.max(4, overallPct)}%`, backgroundColor: 'var(--cc-accent)' }}
        />
      </div>

      {/* Active Worker Job Status */}
      {activeJob && !['completed', 'cancelled', 'failed'].includes(activeJob.status) && (
        <div
          data-testid="re-active-job-banner"
          className="p-2 rounded-md border border-[var(--cc-accent)]/40 bg-[var(--cc-accent)]/10 flex items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Loader2 size={12} className="animate-spin shrink-0" style={{ color: 'var(--cc-accent)' }} />
            <div className="min-w-0 text-[11px]">
              <div className="font-medium truncate">
                {activeJob.current_stage} ({activeJob.progress_pct}%)
              </div>
            </div>
          </div>
          {onCancelJob && (
            <button
              type="button"
              onClick={() => onCancelJob(activeJob.id)}
              className="px-1.5 py-0.5 rounded-control border border-rose-500/40 text-rose-400 text-[10px] hover:bg-rose-500/15 cursor-pointer shrink-0"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {loading && !progress && (
        <div className="flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] py-1">
          <Loader2 size={12} className="animate-spin" />
          <span>Evaluating coverage &amp; capabilities...</span>
        </div>
      )}

      {/* 4 Separated Readiness Indicators */}
      {coverage && (
        <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
          <div className="p-1.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
            <div className="text-[var(--cc-muted)]">Evidence</div>
            <div className="font-mono font-semibold text-[var(--cc-text)]">
              {coverage.assessments.evidenceCoverage.pct}% · {coverage.assessments.evidenceCoverage.status}
            </div>
          </div>
          <div className="p-1.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
            <div className="text-[var(--cc-muted)]">Renderer</div>
            <div className="font-mono font-semibold text-[var(--cc-text)]">
              {coverage.assessments.rendererCompatibility.supportedPct}% supp.
            </div>
          </div>
          <div className="p-1.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
            <div className="text-[var(--cc-muted)]">Preview QA</div>
            <div className={`font-mono font-semibold ${coverage.assessments.previewQa.passed ? 'text-emerald-400' : 'text-[var(--cc-text)]'}`}>
              {coverage.assessments.previewQa.staleForRevision
                ? 'Stale'
                : coverage.assessments.previewQa.passed
                  ? 'Passed'
                  : 'Pending'}
            </div>
          </div>
          <div className="p-1.5 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
            <div className="text-[var(--cc-muted)]">Approval</div>
            <div className={`font-mono font-semibold ${coverage.assessments.userApproval.approved ? 'text-emerald-400' : 'text-amber-400'}`}>
              {coverage.assessments.userApproval.approved ? 'Approved' : 'Required'}
            </div>
          </div>
        </div>
      )}

      {/* Section 1: 5% Milestones (0-100%) */}
      <div className="space-y-1.5 pt-1 border-t border-[var(--cc-border)]">
        <button
          type="button"
          onClick={() => setMilestonesExpanded((p) => !p)}
          className="w-full flex items-center justify-between text-[11px] font-semibold text-[var(--cc-text)] cursor-pointer"
        >
          <span>5% Milestones ({progress?.completedCount ?? 0}/{progress?.totalApplicableCount ?? 21})</span>
          {milestonesExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {milestonesExpanded && (
          <div className="space-y-1 max-h-44 overflow-y-auto claude-scroll pr-1">
            {(progress?.milestones || [
              { pct: 0, key: 'created', label: hasStyle ? 'Style created' : 'Session initialized', status: 'completed' },
              { pct: 5, key: 'inputs', label: 'Awaiting resources & validation', status: 'active' },
            ]).map((m) => (
              <div key={m.key} className="flex items-center justify-between gap-1.5 text-[10.5px]">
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
                  <span className={`truncate ${m.status === 'skipped' ? 'line-through text-[var(--cc-muted)]' : 'text-[var(--cc-text)]'}`}>
                    {m.label}
                  </span>
                </div>
                <span className="font-mono text-[9.5px] text-[var(--cc-muted)] shrink-0">{m.pct}%</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 2: Style Coverage Analyzer (Applicable Domains + Skip Controls) */}
      {coverage && (
        <div className="space-y-1.5 pt-1 border-t border-[var(--cc-border)]">
          <button
            type="button"
            onClick={() => setDomainsExpanded((p) => !p)}
            className="w-full flex items-center justify-between text-[11px] font-semibold text-[var(--cc-text)] cursor-pointer"
          >
            <span>Coverage Analyzer ({coverage.overallApplicableCoveragePct}%)</span>
            {domainsExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          </button>

          <div className="flex flex-wrap gap-1 font-mono text-[9.5px] text-[var(--cc-muted)]">
            <span>{coverage.counts.measured} meas</span>
            <span>· {coverage.counts.observed} obs</span>
            <span>· {coverage.counts.inferred} inf</span>
            <span>· {coverage.counts.notApplicableOrSkipped} skip</span>
          </div>

          {domainsExpanded && (
            <div className="space-y-1 max-h-48 overflow-y-auto claude-scroll pr-1">
              {coverage.domains.map((d) => {
                const isSkipped = d.state === 'user_skipped' || d.state === 'not_applicable';
                return (
                  <div
                    key={d.domain}
                    className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-sm border border-[var(--cc-border)]/70 bg-[var(--cc-sidebar)] text-[10.5px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--cc-text)]">{d.label}</div>
                      <div className="text-[9.5px] font-mono text-[var(--cc-muted)]">
                        {d.coveragePct === null ? d.state.replace('_', ' ') : `${d.coveragePct}%`}
                      </div>
                    </div>
                    {onSkipToggleDomain && (
                      <button
                        type="button"
                        onClick={() => onSkipToggleDomain(d.domain, isSkipped ? 'detected' : 'user_skipped')}
                        className="px-1.5 py-0.5 rounded-xs border border-[var(--cc-border)] text-[9.5px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer shrink-0"
                      >
                        {isSkipped ? 'Use' : 'Skip'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {coverage.gaps.slice(0, 2).map((g, i) => (
            <div key={i} className="p-1.5 rounded-sm border border-amber-500/30 bg-amber-500/8 text-[10px] text-[var(--cc-muted)] space-y-0.5">
              <div className="font-medium text-amber-300 flex items-center gap-1">
                <ShieldAlert size={10} />
                <span>{g.missingOrConflict}</span>
              </div>
              <div>{g.recommendedInput}</div>
            </div>
          ))}
        </div>
      )}

      {/* Section 3: All Analyzer & Renderer Capabilities (replaces old top bar telemetry) */}
      <div className="space-y-1.5 pt-1 border-t border-[var(--cc-border)]">
        <button
          type="button"
          onClick={() => setCapsExpanded((p) => !p)}
          className="w-full flex items-center justify-between text-[11px] font-semibold text-[var(--cc-text)] cursor-pointer"
        >
          <span>Capabilities ({measuredCaps} meas · {unavailCaps} unav)</span>
          {capsExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>

        {capsExpanded && (
          <div
            data-testid="re-capability-truth-list"
            className="space-y-1 max-h-48 overflow-y-auto claude-scroll pr-1"
          >
            {capabilities.map((c) => (
              <div
                key={c.id}
                title={c.reason}
                className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded-sm border border-[var(--cc-border)]/70 bg-[var(--cc-sidebar)] text-[10px]"
              >
                <span className="truncate text-[var(--cc-text)]">{c.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full font-mono text-[9px] uppercase shrink-0 ${
                    c.state === 'measured'
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : c.state === 'inferred'
                        ? 'bg-amber-500/15 text-amber-400'
                        : 'bg-rose-500/15 text-rose-400'
                  }`}
                >
                  {c.state}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
};
