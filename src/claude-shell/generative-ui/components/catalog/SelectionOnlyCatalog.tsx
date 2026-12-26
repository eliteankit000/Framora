import React, { useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Clapperboard,
  Film,
  FolderOpen,
  GitCompare,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../../GenerativeArtifactFrame';
import { SelectionList } from '../../SelectionList';
import { InlineApprovalCard } from '../../../chat/InlineApprovalCard';
import type { GenerativeArtifactViewProps } from '../../types';
import type { ArtifactSelection, SelectionItemType, SelectionRange } from '../../../chat/selectionClient';

function validateSafeMediaUrl(raw?: string | null): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

function formatSec(sec?: number | null): string {
  if (typeof sec !== 'number' || !Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function buildArtifactSelectionHandler(
  artifactId: string,
  revision: number,
  itemType: SelectionItemType,
  items: Array<{ id: string; label: string; startSec?: number | null; endSec?: number | null }>,
  activeSelections: ArtifactSelection[] | undefined,
  onChangeArtifactSelection: ((artifactId: string, next: ArtifactSelection | null) => void) | undefined,
  timelineRevisionId?: string | null,
) {
  const current = activeSelections?.find((s) => s.sourceArtifactId === artifactId);
  const selectedIds = current?.itemIds ?? [];

  const onChangeSelectedIds = (nextIds: string[]) => {
    if (!onChangeArtifactSelection) return;
    if (nextIds.length === 0) {
      onChangeArtifactSelection(artifactId, null);
      return;
    }
    const chosen = items.filter((i) => nextIds.includes(i.id));
    const ranges: SelectionRange[] = chosen
      .filter((i) => typeof i.startSec === 'number' && typeof i.endSec === 'number')
      .map((i) => ({ startSec: Number(i.startSec), endSec: Number(i.endSec), label: i.label }));
    const label =
      chosen.length === 1
        ? chosen[0].label
        : `${chosen.length} ${itemType.replace(/_/g, ' ')}s`;
    onChangeArtifactSelection(artifactId, {
      id: current?.id || `sel-${artifactId}`,
      sourceArtifactId: artifactId,
      sourceArtifactRevision: revision,
      itemType,
      itemIds: nextIds,
      ranges,
      timelineRevisionId: timelineRevisionId ?? null,
      label: label.slice(0, 120),
      status: 'active',
      stale: false,
      createdAt: current?.createdAt || new Date().toISOString(),
    });
  };
  return { selectedIds, onChangeSelectedIds };
}

/* ------------------------------- 1. scene_selector ------------------------------- */
export interface SceneSelectorPayload {
  promptHint?: string;
  scenes: Array<{
    id: string;
    label: string;
    summary?: string;
    startSec?: number | null;
    endSec?: number | null;
    thumbnailUrl?: string | null;
    shotCount?: number;
  }>;
}

export const SceneSelectorArtifactView: React.FC<GenerativeArtifactViewProps<SceneSelectorPayload>> = ({
  artifact,
  activeSelections,
  onChangeArtifactSelection,
}) => {
  const { payload } = artifact;
  const { selectedIds, onChangeSelectedIds } = buildArtifactSelectionHandler(
    artifact.id,
    artifact.revision,
    'scene',
    payload.scenes,
    activeSelections,
    onChangeArtifactSelection,
  );
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<Clapperboard size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      summaryLine={`${payload.scenes.length} scene(s)${selectedIds.length ? ` · ${selectedIds.length} selected` : ''}`}
      testId="generative-artifact-scene_selector"
    >
      <div className="space-y-2">
        {payload.promptHint && <p className="text-[11.5px] text-[var(--cc-muted)]">{payload.promptHint}</p>}
        <SelectionList
          artifactId={artifact.id}
          label={artifact.title}
          items={payload.scenes.map((sc) => ({
            id: sc.id,
            label: sc.label,
            detail: sc.summary,
            meta:
              typeof sc.startSec === 'number' && typeof sc.endSec === 'number'
                ? `${formatSec(sc.startSec)}–${formatSec(sc.endSec)}`
                : sc.shotCount
                  ? `${sc.shotCount} shots`
                  : undefined,
          }))}
          selectedIds={selectedIds}
          onChangeSelectedIds={onChangeSelectedIds}
        />
      </div>
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 2. asset_selector (read-only status, NO upload) ------------------------------- */
export interface AssetSelectorPayload {
  assets: Array<{
    id: string;
    name: string;
    kind: string;
    status: 'ready' | 'processing' | 'quarantined' | 'scan_passed' | 'rejected';
    sizeLabel?: string;
    durationSec?: number | null;
    rightsConfirmed?: boolean;
  }>;
}

export const AssetSelectorArtifactView: React.FC<GenerativeArtifactViewProps<AssetSelectorPayload>> = ({
  artifact,
  activeSelections,
  onChangeArtifactSelection,
}) => {
  const { payload } = artifact;
  const items = payload.assets.map((a) => ({
    id: a.id,
    label: a.name,
    detail: `${a.kind} · ${a.status}${a.rightsConfirmed === false ? ' · rights pending' : ''}`,
    meta: [a.sizeLabel, typeof a.durationSec === 'number' ? formatSec(a.durationSec) : null].filter(Boolean).join(' · ') || undefined,
  }));
  const { selectedIds, onChangeSelectedIds } = buildArtifactSelectionHandler(
    artifact.id,
    artifact.revision,
    'asset',
    items,
    activeSelections,
    onChangeArtifactSelection,
  );
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<FolderOpen size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      summaryLine={`${payload.assets.length} uploaded asset(s) · read-only`}
      testId="generative-artifact-asset_selector"
    >
      <div className="space-y-2">
        {payload.assets.length === 0 ? (
          <p className="text-[11.5px] text-[var(--cc-muted)]">
            No uploaded assets yet. Attach files using <span className="font-mono">+</span> in the prompt box.
          </p>
        ) : (
          <SelectionList
            artifactId={artifact.id}
            label={artifact.title}
            items={items}
            selectedIds={selectedIds}
            onChangeSelectedIds={onChangeSelectedIds}
          />
        )}
      </div>
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 3. timeline_selector (select only) ------------------------------- */
export interface TimelineSelectorPayload {
  timelineRevisionId?: string | null;
  clips: Array<{
    id: string;
    trackId: string;
    label: string;
    startSec: number;
    endSec: number;
    note?: string;
  }>;
}

export const TimelineSelectorArtifactView: React.FC<GenerativeArtifactViewProps<TimelineSelectorPayload>> = ({
  artifact,
  activeSelections,
  onChangeArtifactSelection,
}) => {
  const { payload } = artifact;
  const { selectedIds, onChangeSelectedIds } = buildArtifactSelectionHandler(
    artifact.id,
    artifact.revision,
    'clip',
    payload.clips,
    activeSelections,
    onChangeArtifactSelection,
    payload.timelineRevisionId,
  );
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<Film size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      summaryLine={`${payload.clips.length} clip(s)${payload.timelineRevisionId ? ` · Rev ${payload.timelineRevisionId.slice(0, 8)}` : ''}`}
      testId="generative-artifact-timeline_selector"
    >
      <SelectionList
        artifactId={artifact.id}
        label={artifact.title}
        items={payload.clips.map((c) => ({
          id: c.id,
          label: `${c.label}`,
          detail: c.note ? `Track ${c.trackId} · ${c.note}` : `Track ${c.trackId}`,
          meta: `${formatSec(c.startSec)}–${formatSec(c.endSec)}`,
        }))}
        selectedIds={selectedIds}
        onChangeSelectedIds={onChangeSelectedIds}
      />
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 4. revision_picker ------------------------------- */
export interface RevisionPickerPayload {
  revisions: Array<{
    id: string;
    label: string;
    summary?: string;
    createdAt?: string;
    contentHash?: string;
    isCurrent?: boolean;
  }>;
}

export const RevisionPickerArtifactView: React.FC<GenerativeArtifactViewProps<RevisionPickerPayload>> = ({
  artifact,
  activeSelections,
  onChangeArtifactSelection,
}) => {
  const { payload } = artifact;
  const { selectedIds, onChangeSelectedIds } = buildArtifactSelectionHandler(
    artifact.id,
    artifact.revision,
    'revision',
    payload.revisions,
    activeSelections,
    onChangeArtifactSelection,
  );
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<GitCompare size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      summaryLine={`${payload.revisions.length} revision(s)`}
      testId="generative-artifact-revision_picker"
    >
      <SelectionList
        artifactId={artifact.id}
        label={artifact.title}
        items={payload.revisions.map((r) => ({
          id: r.id,
          label: r.isCurrent ? `${r.label} (current)` : r.label,
          detail: r.summary,
          meta: r.contentHash ? r.contentHash.slice(0, 8) : undefined,
        }))}
        selectedIds={selectedIds}
        onChangeSelectedIds={onChangeSelectedIds}
      />
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 5. result_list ------------------------------- */
export interface ResultListPayload {
  results: Array<{
    id: string;
    label: string;
    snippet?: string;
    startSec?: number | null;
    endSec?: number | null;
    scoreLabel?: string;
  }>;
}

export const ResultListArtifactView: React.FC<GenerativeArtifactViewProps<ResultListPayload>> = ({
  artifact,
  activeSelections,
  onChangeArtifactSelection,
}) => {
  const { payload } = artifact;
  const { selectedIds, onChangeSelectedIds } = buildArtifactSelectionHandler(
    artifact.id,
    artifact.revision,
    'custom',
    payload.results,
    activeSelections,
    onChangeArtifactSelection,
  );
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<Search size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      summaryLine={`${payload.results.length} result(s)`}
      testId="generative-artifact-result_list"
    >
      <SelectionList
        artifactId={artifact.id}
        label={artifact.title}
        items={payload.results.map((r) => ({
          id: r.id,
          label: r.label,
          detail: r.snippet,
          meta:
            typeof r.startSec === 'number' && typeof r.endSec === 'number'
              ? `${formatSec(r.startSec)}–${formatSec(r.endSec)}`
              : r.scoreLabel,
        }))}
        selectedIds={selectedIds}
        onChangeSelectedIds={onChangeSelectedIds}
      />
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 6. qa_report (read-only + selectable findings) ------------------------------- */
export interface QaReportPayload {
  overallPassed: boolean;
  summary: string;
  findings: Array<{
    id: string;
    label: string;
    severity: 'pass' | 'info' | 'warning' | 'fail';
    detail?: string;
    timestampSec?: number | null;
  }>;
}

export const QaReportArtifactView: React.FC<GenerativeArtifactViewProps<QaReportPayload>> = ({
  artifact,
  activeSelections,
  onChangeArtifactSelection,
}) => {
  const { payload } = artifact;
  const { selectedIds, onChangeSelectedIds } = buildArtifactSelectionHandler(
    artifact.id,
    artifact.revision,
    'finding',
    payload.findings.map((f) => ({
      id: f.id,
      label: f.label,
      startSec: f.timestampSec ?? null,
      endSec: typeof f.timestampSec === 'number' ? f.timestampSec : null,
    })),
    activeSelections,
    onChangeArtifactSelection,
  );
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={
        payload.overallPassed ? (
          <ShieldCheck size={14} className="text-emerald-400" aria-hidden="true" />
        ) : (
          <ShieldAlert size={14} className="text-amber-400" aria-hidden="true" />
        )
      }
      summaryLine={`${payload.overallPassed ? 'Passed' : 'Needs attention'} · ${payload.findings.length} finding(s)`}
      testId="generative-artifact-qa_report"
    >
      <div className="space-y-2">
        <p className="text-[11.5px] text-[var(--cc-muted)]">{payload.summary}</p>
        <SelectionList
          artifactId={artifact.id}
          label={artifact.title}
          items={payload.findings.map((f) => ({
            id: f.id,
            label: f.label,
            detail: f.detail,
            meta: [f.severity.toUpperCase(), typeof f.timestampSec === 'number' ? formatSec(f.timestampSec) : null].filter(Boolean).join(' · '),
          }))}
          selectedIds={selectedIds}
          onChangeSelectedIds={onChangeSelectedIds}
        />
      </div>
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 7. preview_player (read-only play/pause/jump) ------------------------------- */
export interface PreviewPlayerPayload {
  mediaKind: 'video' | 'audio';
  mediaUrl: string;
  posterUrl?: string | null;
  durationSec?: number | null;
  markers?: Array<{ id: string; label: string; timeSec: number }>;
}

export const PreviewPlayerArtifactView: React.FC<GenerativeArtifactViewProps<PreviewPlayerPayload>> = ({
  artifact,
}) => {
  const { payload } = artifact;
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const safeSrc = validateSafeMediaUrl(payload.mediaUrl);
  const safePoster = validateSafeMediaUrl(payload.posterUrl);

  const jumpTo = (sec: number) => {
    if (mediaRef.current && Number.isFinite(sec) && sec >= 0) {
      mediaRef.current.currentTime = sec;
      void mediaRef.current.play().catch(() => {});
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<Play size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      summaryLine={`Read-only ${payload.mediaKind} preview${payload.durationSec ? ` · ${formatSec(payload.durationSec)}` : ''}`}
      testId="generative-artifact-preview_player"
    >
      <div className="space-y-2">
        {!safeSrc ? (
          <div className="text-[11.5px] text-amber-300 flex items-center gap-1.5">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>Preview URL blocked (unsupported scheme).</span>
          </div>
        ) : payload.mediaKind === 'audio' ? (
          <audio ref={mediaRef as any} controls src={safeSrc} className="w-full" />
        ) : (
          <video
            ref={mediaRef as any}
            controls
            playsInline
            poster={safePoster ?? undefined}
            src={safeSrc}
            className="w-full max-h-80 rounded-[var(--radius-sm,9px)] bg-black"
          />
        )}
        {payload.markers && payload.markers.length > 0 && safeSrc && (
          <div className="flex flex-wrap gap-1.5">
            {payload.markers.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => jumpTo(m.timeSec)}
                className="min-h-[32px] px-2 py-1 rounded-full border border-[var(--cc-border)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-border-strong)] font-mono text-[10.5px] text-[var(--cc-text)] cursor-pointer"
              >
                {formatSec(m.timeSec)} · {m.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 8. approval_gate (bound to rev + hash) ------------------------------- */
export interface ApprovalGatePayload {
  approvalId: string;
  actionSummary: string;
  scope: string;
  costEstimateLabel?: string;
  revisionId: string;
  contentHash: string;
  expiresAt?: string;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'stale' | 'cancelled';
  chosenOptionId?: string;
  options: Array<{ key: '1' | '2' | '3'; id: string; label: string; effect: string }>;
}

export const ApprovalGateArtifactView: React.FC<GenerativeArtifactViewProps<ApprovalGatePayload>> = ({
  artifact,
  onAction,
  onApprovalDecide,
}) => {
  const { payload } = artifact;
  const [expanded, setExpanded] = React.useState(artifact.status !== 'collapsed');
  React.useEffect(() => {
    if (artifact.status === 'collapsed') setExpanded(false);
  }, [artifact.status]);

  if (artifact.status === 'collapsed' && !expanded) {
    return (
      <div
        data-testid="artifact-collapsed-chip-approval_gate"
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
          <CheckCircle2 size={12} className="text-emerald-400 shrink-0" aria-hidden="true" />
          <span className="truncate">{artifact.summaryLabel || `${payload.status}: ${artifact.title}`}</span>
          <span className="text-[10px] opacity-70">Expand</span>
        </button>
      </div>
    );
  }

  return (
    <InlineApprovalCard
      approval={{
        approvalId: payload.approvalId,
        title: artifact.title,
        actionSummary: payload.actionSummary,
        scope: payload.scope,
        costEstimateLabel: payload.costEstimateLabel,
        revisionId: payload.revisionId,
        contentHash: payload.contentHash,
        expiresAt: payload.expiresAt,
        status: payload.status,
        chosenOptionId: payload.chosenOptionId,
        options: payload.options,
      }}
      onDecide={(approvalId, optionId, revisionId, contentHash) => {
        if (onApprovalDecide) {
          onApprovalDecide(approvalId, optionId, revisionId, contentHash);
          return;
        }
        void onAction('send_followup_prompt', {
          approvalId,
          optionId,
          revisionId,
          contentHash,
        });
      }}
    />
  );
};

/* ------------------------------- 9. status_summary (read-only compact summary) ------------------------------- */
export interface StatusSummaryPayload {
  headline: string;
  state: 'running' | 'complete' | 'warning' | 'failed';
  items: Array<{ label: string; value: string }>;
}

export const StatusSummaryArtifactView: React.FC<GenerativeArtifactViewProps<StatusSummaryPayload>> = ({
  artifact,
}) => {
  const { payload } = artifact;
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={
        payload.state === 'complete' ? (
          <CheckCircle2 size={14} className="text-emerald-400" aria-hidden="true" />
        ) : (
          <Activity size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />
        )
      }
      summaryLine={payload.headline}
      testId="generative-artifact-status_summary"
    >
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px]">
        {payload.items.map((row, idx) => (
          <div
            key={`${row.label}-${idx}`}
            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[var(--radius-sm,9px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50"
          >
            <dt className="text-[var(--cc-muted)] truncate">{row.label}</dt>
            <dd className="font-mono text-[var(--cc-text)] shrink-0">{row.value}</dd>
          </div>
        ))}
      </dl>
    </GenerativeArtifactFrame>
  );
};

/* ------------------------------- 10. cost_estimate (read-only, labelled as estimate) ------------------------------- */
export interface CostEstimatePayload {
  totalLabel: string;
  disclaimer?: string;
  lines: Array<{ label: string; estimateLabel: string }>;
}

export const CostEstimateArtifactView: React.FC<GenerativeArtifactViewProps<CostEstimatePayload>> = ({
  artifact,
}) => {
  const { payload } = artifact;
  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      defaultExpanded={artifact.status !== 'collapsed'}
      icon={<Calculator size={14} className="text-[var(--cc-accent)]" aria-hidden="true" />}
      headerBadges={
        <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]">
          Estimate
        </span>
      }
      summaryLine={`Est. total: ${payload.totalLabel}`}
      testId="generative-artifact-cost_estimate"
    >
      <div className="space-y-1.5 text-[11.5px]">
        {payload.lines.map((line, idx) => (
          <div key={`${line.label}-${idx}`} className="flex items-center justify-between gap-2 px-2 py-1 border-b border-[var(--cc-border)]/50">
            <span className="text-[var(--cc-muted)]">{line.label}</span>
            <span className="font-mono text-[var(--cc-text)]">{line.estimateLabel}</span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2 px-2 pt-1 font-semibold text-[var(--cc-text)]">
          <span>Estimated total</span>
          <span className="font-mono">{payload.totalLabel}</span>
        </div>
        <p className="text-[10.5px] text-[var(--cc-subtle)] px-2 pt-0.5">
          {payload.disclaimer || 'Estimate only — final usage is verified server-side before execution.'}
        </p>
      </div>
    </GenerativeArtifactFrame>
  );
};
