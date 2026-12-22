import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  ListChecks,
  Loader2,
  Sparkles,
} from 'lucide-react';
import { StyleProgressWindow } from './StyleProgressWindow';
import { StyleChatArtifactCard, type StyleArtifactPayload } from './StyleChatArtifactCard';
import type { StyleFoundryController } from './useStyleFoundryController';

export interface LiveStyleChatTrackerProps {
  controller: StyleFoundryController;
  hasMessageArtifactInChat: boolean;
}

/**
 * Live Chat-resident Style Progress, QA Readiness, Tasks & 14-Domain Artifact Surface.
 * Ensures Style Progress & Analyzer + Style Data remain directly visible in Chat when creating
 * a video style (not hidden inside Right Panel tabs).
 */
export const LiveStyleChatTracker: React.FC<LiveStyleChatTrackerProps> = ({
  controller,
  hasMessageArtifactInChat,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [showInlineArtifact, setShowInlineArtifact] = useState(!hasMessageArtifactInChat);

  useEffect(() => {
    if (hasMessageArtifactInChat) {
      setShowInlineArtifact(false);
    }
  }, [hasMessageArtifactInChat]);

  const {
    caps,
    job,
    selectedStyleId,
    styleDetail,
    progressData,
    loadingProgress,
    setDetail,
    approvingRev,
    handleSkipToggleDomain,
    handleApproveRevision,
    handleCancelJob,
  } = controller;

  const analyzers = progressData?.analyzerCapabilities || caps?.analyzers || [];
  const currentRev = styleDetail?.currentRevision || null;
  const overallPct = progressData?.progress?.overallPct ?? (job ? Math.round((job.progress_pct || 0) / 5) * 5 : 0);
  const sources = (setDetail?.sources || []).filter((s: any) => s.lifecycle_state !== 'removed');

  const liveArtifact: StyleArtifactPayload | null =
    styleDetail || job || sources.length > 0 || caps
      ? {
          styleId: selectedStyleId,
          styleName:
            styleDetail?.metadata?.display_name ||
            styleDetail?.style?.name ||
            setDetail?.set?.title ||
            'Video Style Extraction',
          styleDescription: styleDetail?.style?.description ?? null,
          visibility: styleDetail?.style?.visibility ?? 'private',
          visibilityIntent: styleDetail?.style?.visibility_intent ?? 'private',
          preferredTargetMode: styleDetail?.style?.preferred_target_mode ?? null,
          productionType: styleDetail?.style?.production_type ?? null,
          styleCategory: styleDetail?.style?.style_category ?? null,
          revisionNumber: currentRev?.revision_number ?? 1,
          contentHash: currentRev?.content_hash ?? null,
          sources,
          activeJob: job,
          latestPreview: progressData?.latestPreviewForRevision ?? styleDetail?.latestPreview ?? null,
          progress: progressData?.progress ?? null,
          coverage: progressData?.coverage ?? null,
          rendererReport: progressData?.rendererReport ?? null,
          analyzerCapabilities: analyzers,
          spec14Domains: progressData?.spec14Domains ?? currentRev?.spec_14_domains_json ?? null,
          domainStates: progressData?.domainStates ?? currentRev?.domain_states_json ?? null,
          approval: progressData?.approval ?? null,
        }
      : null;

  return (
    <div
      data-testid="live-style-chat-tracker"
      className="my-4 space-y-2.5"
    >
      {/* 1. Interactive QA & Tasks Progress Card (Style Progress & Analyzer) */}
      <div className="rounded-lg border border-[var(--cc-border-strong)] bg-[var(--cc-card)] overflow-hidden shadow-xs">
        <div className="px-3 py-2 bg-[var(--cc-sidebar)] border-b border-[var(--cc-border)] flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setExpanded((p) => !p)}
            className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
          >
            <ListChecks size={14} style={{ color: 'var(--cc-accent)' }} />
            <span className="text-[12px] font-semibold text-[var(--cc-text)] truncate">
              Style Creation Tasks, QA &amp; Analyzer
            </span>
            <span className="px-2 py-0.2 rounded-full font-mono text-[10px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)]">
              {overallPct}%
            </span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {liveArtifact && (
              <button
                type="button"
                data-testid="toggle-chat-live-artifact-btn"
                onClick={() => setShowInlineArtifact((p) => !p)}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-control border text-[10.5px] font-medium cursor-pointer transition-colors ${
                  showInlineArtifact
                    ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/14 text-[var(--cc-text)]'
                    : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                }`}
              >
                <FileCode2 size={11} style={{ color: 'var(--cc-accent)' }} />
                <span>Style Artifact</span>
              </button>
            )}
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((p) => !p)}
              aria-label={expanded ? 'Collapse QA progress tracker' : 'Expand QA progress tracker'}
              className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          </div>
        </div>

        {expanded && (
          <div>
            <StyleProgressWindow
              fullWidth
              progress={progressData?.progress ?? null}
              coverage={progressData?.coverage ?? null}
              capabilities={analyzers}
              activeJob={job}
              loading={loadingProgress}
              hasStyle={Boolean(selectedStyleId)}
              onSkipToggleDomain={handleSkipToggleDomain}
              onCancelJob={handleCancelJob}
            />

            {selectedStyleId && currentRev && (
              <div className="p-2.5 border-t border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  data-testid="re-approve-revision-btn"
                  disabled={approvingRev}
                  onClick={() => void handleApproveRevision()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[11px] font-medium hover:bg-[var(--cc-card-hover)] disabled:opacity-40 cursor-pointer"
                >
                  {approvingRev ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <CheckCircle2 size={11} className="text-emerald-400" />
                  )}
                  <span>Approve Revision</span>
                </button>
                <button
                  type="button"
                  data-testid="re-open-save-style-btn"
                  disabled
                  title="Save style from the active Style Artifact card in chat"
                  className="cc-btn-accent flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-control text-[11px] opacity-60 cursor-not-allowed"
                >
                  <Sparkles size={11} />
                  <span>Save Style</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Live 14-Domain Style Intelligence Artifact in Chat when no message turn holds primary artifact (or toggled) */}
      {liveArtifact && (showInlineArtifact || !hasMessageArtifactInChat) && (
        <StyleChatArtifactCard
          artifact={liveArtifact}
          liveSources={sources}
          controller={controller}
          onSkipToggleDomain={handleSkipToggleDomain}
          defaultOpen={!hasMessageArtifactInChat}
          isPrimaryArtifact={!hasMessageArtifactInChat}
        />
      )}
    </div>
  );
};
