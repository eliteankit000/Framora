import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
  Paperclip,
  ScanSearch,
} from 'lucide-react';
import type { DomainIntelligencePayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

type DomainFilterId = 'all' | 'extracted' | 'needs_data' | 'inferred' | 'skipped_or_missing';

function supportBadgeLabel(level: DomainIntelligencePayload['domains'][number]['supportLevel']): string {
  switch (level) {
    case 'supported':
      return 'supported';
    case 'partial':
      return 'partial';
    case 'unsupported_2d':
      return 'unsupported for 2D';
    case 'conditional':
      return 'conditional';
    default:
      return 'not available';
  }
}

function supportBadgeClass(level: DomainIntelligencePayload['domains'][number]['supportLevel']): string {
  if (level === 'supported') return 'bg-emerald-500/15 text-emerald-400';
  if (level === 'partial') return 'bg-sky-500/15 text-sky-400';
  if (level === 'conditional') return 'bg-amber-500/15 text-amber-300';
  if (level === 'unsupported_2d') return 'bg-rose-500/15 text-rose-400';
  return 'bg-zinc-500/20 text-[var(--cc-muted)]';
}

export function formatDomainIntelligenceCopy(
  payload: DomainIntelligencePayload,
  title: string,
): string {
  const lines = [
    `# ${title}`,
    `Extracted: ${payload.extractedCount ?? 'not available'}`,
    `Extractable on host: ${payload.extractableOnHostCount ?? 'not available'}/${payload.extractableTotalCount ?? 'not available'}`,
    `Data needed: ${payload.dataNeededCount ?? 'not available'}`,
    '',
  ];
  for (const d of payload.domains) {
    lines.push(
      `- ${d.name} (${d.extractedCount ?? 'not available'}/${d.totalCount ?? 'not available'}) · ${d.detectedState} · ${supportBadgeLabel(d.supportLevel)} — ${d.description}`,
    );
  }
  return lines.join('\n');
}

export const DomainIntelligenceArtifactView: React.FC<
  GenerativeArtifactViewProps<DomainIntelligencePayload>
> = ({ artifact, onAction, isPrimaryArtifact = true }) => {
  const { payload } = artifact;
  const [activeFilter, setActiveFilter] = useState<DomainFilterId>('all');
  const [expandedDomains, setExpandedDomains] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    const firstNeeds = payload.domains.find((d) => !d.isSkipped && (d.neededCount ?? 0) > 0);
    if (firstNeeds) initial[firstNeeds.id] = true;
    else if (payload.domains[0]) initial[payload.domains[0].id] = true;
    return initial;
  });

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const filterTabs = useMemo(() => {
    const domains = payload.domains || [];
    const allCount = domains.length;
    const extractedCount = domains.filter((d) => (d.extractedCount ?? 0) > 0).length;
    const needsDataCount = domains.filter((d) => !d.isSkipped && (d.neededCount ?? 0) > 0).length;
    const inferredCount = domains.filter((d) => (d.inferredCount ?? 0) > 0).length;
    const skippedOrEmptyCount = domains.filter(
      (d) => Boolean(d.isSkipped) || (d.extractedCount ?? 0) === 0,
    ).length;

    return [
      { id: 'all' as const, label: 'All', count: allCount },
      { id: 'extracted' as const, label: 'Extracted', count: extractedCount },
      { id: 'needs_data' as const, label: 'Needs Data', count: needsDataCount },
      { id: 'inferred' as const, label: 'Inferred', count: inferredCount },
      { id: 'skipped_or_missing' as const, label: 'Skipped/Empty', count: skippedOrEmptyCount },
    ];
  }, [payload.domains]);

  const filteredDomains = useMemo(() => {
    return (payload.domains || []).filter((d) => {
      if (activeFilter === 'extracted') return (d.extractedCount ?? 0) > 0;
      if (activeFilter === 'needs_data') return !d.isSkipped && (d.neededCount ?? 0) > 0;
      if (activeFilter === 'inferred') return (d.inferredCount ?? 0) > 0;
      if (activeFilter === 'skipped_or_missing') {
        return Boolean(d.isSkipped) || (d.extractedCount ?? 0) === 0;
      }
      return true;
    });
  }, [activeFilter, payload.domains]);

  const toggleDomain = (domainId: string) => {
    setExpandedDomains((prev) => ({ ...prev, [domainId]: !prev[domainId] }));
  };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % filterTabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + filterTabs.length) % filterTabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = filterTabs.length - 1;
    else return;

    e.preventDefault();
    e.stopPropagation();
    setActiveFilter(filterTabs[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  const headerExtracted = payload.extractedCount !== null ? String(payload.extractedCount) : 'not available';
  const headerExtractable =
    payload.extractableOnHostCount !== null && payload.extractableTotalCount !== null
      ? `${payload.extractableOnHostCount}/${payload.extractableTotalCount}`
      : 'not available';
  const headerNeeded = payload.dataNeededCount !== null ? String(payload.dataNeededCount) : 'not available';

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<ScanSearch size={14} style={{ color: 'var(--cc-accent)' }} />}
      copyText={formatDomainIntelligenceCopy(payload, artifact.title)}
      showExpand
      summaryLine={`Extracted: ${headerExtracted} · Extractable on host: ${headerExtractable} · Data needed: ${headerNeeded}`}
    >
      {({ isModal }) => (
        <div
          data-testid={isPrimaryArtifact ? 'foundry-intelligence-view' : 'foundry-intelligence-snapshot'}
          className="space-y-3 min-w-0 text-[11.5px]"
        >
          {/* Header summary strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--cc-border)]">
            <div className="text-[11px] text-[var(--cc-muted)] leading-snug">
              Extracted:{' '}
              <span className="font-mono text-[var(--cc-text)]">{headerExtracted}</span> · Extractable on
              host: <span className="font-mono text-[var(--cc-text)]">{headerExtractable}</span> · Data
              needed: <span className="font-mono text-amber-400">{headerNeeded}</span>
            </div>
            {payload.activeStage && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[9.5px] bg-[var(--cc-accent)]/15 text-[var(--cc-accent)]">
                <Loader2 size={9} className="animate-spin" />
                <span>
                  {payload.activeStage.replace(/_/g, ' ')}
                  {payload.activeProgressPct !== null && payload.activeProgressPct !== undefined
                    ? ` (${payload.activeProgressPct}%)`
                    : ''}
                </span>
              </span>
            )}
          </div>

          {/* Accessible horizontally scrollable filter tabs */}
          <div
            role="tablist"
            aria-label="Filter style intelligence domains"
            className="flex items-center gap-1.5 overflow-x-auto flex-nowrap claude-scroll pb-1 -mx-0.5 px-0.5"
          >
            {filterTabs.map((tab, idx) => {
              const selected = activeFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  data-testid={isPrimaryArtifact ? `domain-filter-tab-${tab.id}` : undefined}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  onClick={() => setActiveFilter(tab.id)}
                  className={`shrink-0 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-full text-[10.5px] font-medium border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                    selected
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                      : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              );
            })}
          </div>

          {/* Domains List */}
          <div
            className={`space-y-2 ${isModal ? '' : 'max-h-[420px] overflow-y-auto claude-scroll pr-1'}`}
          >
            {filteredDomains.length === 0 ? (
              <div className="p-3 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-muted)]">
                No domains match the selected filter.
              </div>
            ) : (
              filteredDomains.map((d) => {
                const isOpen = Boolean(expandedDomains[d.id]);
                const countLabel = `${d.extractedCount ?? 'not available'}/${d.totalCount ?? 'not available'}`;
                const nextSkipState = d.isSkipped ? 'detected' : 'user_skipped';

                return (
                  <div
                    key={d.id}
                    data-testid={isPrimaryArtifact ? `artifact-domain-${d.id}` : undefined}
                    className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] overflow-hidden"
                  >
                    <div className="px-2.5 py-2 flex items-start sm:items-center justify-between gap-2 bg-[var(--cc-sidebar)]/80">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() => toggleDomain(d.id)}
                        className="flex-1 min-w-0 min-h-[44px] sm:min-h-0 flex items-start gap-2 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] rounded-xs py-0.5"
                      >
                        <span className="mt-0.5 text-[var(--cc-muted)] shrink-0">
                          {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-[11.5px] text-[var(--cc-text)]">
                              {d.name}
                            </span>
                            <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                              ({countLabel})
                            </span>
                            <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] uppercase border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]">
                              {d.detectedState.replace(/_/g, ' ')}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded-full font-mono text-[9px] uppercase ${supportBadgeClass(d.supportLevel)}`}
                            >
                              {supportBadgeLabel(d.supportLevel)}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-[var(--cc-muted)] leading-snug break-words">
                            {d.description}
                          </div>
                        </div>
                      </button>

                      {payload.styleId && (
                        <button
                          type="button"
                          data-testid={isPrimaryArtifact ? `skip-domain-${d.id}` : undefined}
                          onClick={() =>
                            void onAction('toggle_domain_skip', {
                              domain: d.id,
                              state: nextSkipState,
                            })
                          }
                          className="px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-xs border border-[var(--cc-border)] bg-[var(--cc-card)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer shrink-0"
                        >
                          {d.isSkipped ? 'Enable' : 'Skip'}
                        </button>
                      )}
                    </div>

                    {isOpen && (
                      <div className="border-t border-[var(--cc-border)] p-2.5 space-y-2">
                        {!d.isSkipped && d.dataNeededMessage && (
                          <div className="p-2 rounded-sm border border-amber-500/30 bg-amber-500/8 text-[10.5px] space-y-1.5">
                            <div className="font-medium text-amber-300 flex items-start gap-1.5">
                              <AlertCircle size={12} className="mt-0.5 shrink-0" />
                              <span className="break-words">{d.dataNeededMessage}</span>
                            </div>
                            {d.ctaAction && (
                              <button
                                type="button"
                                disabled={d.ctaAction.disabled}
                                onClick={() => void onAction(d.ctaAction!.actionId, d.ctaAction!.params)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-accent)]/60 bg-[var(--cc-accent)]/15 text-[10.5px] font-medium text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 cursor-pointer"
                              >
                                <Paperclip size={11} style={{ color: 'var(--cc-accent)' }} />
                                <span>{d.ctaAction.label}</span>
                              </button>
                            )}
                          </div>
                        )}

                        {d.properties && d.properties.length > 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {d.properties.map((prop) => (
                              <div
                                key={prop.key}
                                className="p-2 rounded-sm border border-[var(--cc-border)]/70 bg-[var(--cc-card)] text-[10.5px] space-y-1"
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="font-medium text-[var(--cc-text)] truncate">
                                    {prop.label}
                                  </span>
                                  <span
                                    className={`px-1.5 py-0.2 rounded-full font-mono text-[9px] shrink-0 ${
                                      prop.classification === 'measured'
                                        ? 'bg-emerald-500/15 text-emerald-400'
                                        : prop.classification === 'inferred'
                                          ? 'bg-amber-500/15 text-amber-400'
                                          : prop.classification === 'observed' ||
                                              prop.classification === 'user_defined'
                                            ? 'bg-sky-500/15 text-sky-400'
                                            : 'bg-zinc-500/15 text-[var(--cc-muted)]'
                                    }`}
                                  >
                                    {prop.classification}
                                  </span>
                                </div>
                                <div className="font-mono text-[10.5px] text-[var(--cc-text)] break-words">
                                  {prop.valueText}
                                </div>
                                <div
                                  className="text-[9.5px] font-mono text-[var(--cc-muted)] truncate"
                                  title={prop.evidenceLocation}
                                >
                                  evidence: {prop.evidenceLocation}
                                </div>
                                <div className="flex items-center justify-between gap-2 text-[9.5px] font-mono text-[var(--cc-muted)]">
                                  <span>renderer: {prop.rendererSupport}</span>
                                  <span>conf: {prop.confidenceText}</span>
                                </div>
                                {prop.uncertainty && (
                                  <div className="text-[9.5px] text-amber-400/90 leading-snug break-words">
                                    {prop.uncertainty}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[10.5px] text-[var(--cc-muted)]">
                            Property measurements: not available yet.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
