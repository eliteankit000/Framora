import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  GitBranch,
  History,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import type { StyleDiffPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

export function formatStyleDiffCopy(payload: StyleDiffPayload, title: string): string {
  const lines = [
    `# ${title}`,
    `Style: ${payload.styleName} (Rev v${payload.revisionNumber}) · Status: ${payload.status}`,
  ];
  if (payload.promptText) lines.push(`Prompt: ${payload.promptText}`);
  if (payload.diffs.length > 0) {
    lines.push('', 'Edit AST Diffs:');
    for (const d of payload.diffs) {
      lines.push(`- ${d.path}: ${d.before} -> ${d.after} (${d.rationale})`);
    }
  }
  if (payload.unsupportedRequests.length > 0) {
    lines.push('', 'Unsupported Requests:');
    for (const u of payload.unsupportedRequests) lines.push(`- ${u}`);
  }
  return lines.join('\n');
}

export const StyleDiffArtifactView: React.FC<
  GenerativeArtifactViewProps<StyleDiffPayload>
> = ({ artifact, onAction, reController, isPrimaryArtifact = true }) => {
  const { payload } = artifact;
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const copyText = formatStyleDiffCopy(payload, artifact.title);

  const handleDecision = async (decision: 'approve' | 'reject') => {
    if (!payload.proposalId) return;
    setDeciding(decision);
    try {
      await onAction('decide_style_proposal', {
        styleId: payload.styleId,
        proposalId: payload.proposalId,
        decision,
        expectedBaseHash: payload.expectedBaseHash,
      });
    } finally {
      setDeciding(null);
    }
  };

  const handleRollback = async (targetRevisionId: string) => {
    setRollingBackId(targetRevisionId);
    try {
      await onAction('rollback_style_revision', {
        styleId: payload.styleId,
        targetRevisionId,
        expectedBaseHash: payload.expectedBaseHash,
      });
    } finally {
      setRollingBackId(null);
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      showExpand={true}
      copyText={copyText}
      testId={`generative-artifact-${artifact.type}`}
      icon={<GitBranch size={14} style={{ color: 'var(--cc-accent)' }} />}
      headerBadges={
        <>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[var(--cc-text)] shrink-0">
            Rev v{payload.revisionNumber}
          </span>
          <span
            className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
              payload.status === 'pending'
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                : payload.status === 'applied'
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'bg-[var(--cc-sidebar)] text-[var(--cc-muted)] border border-[var(--cc-border)]'
            }`}
          >
            {payload.status.replace(/_/g, ' ')}
          </span>
        </>
      }
      summaryLine={
        <span className="text-[11px] font-mono text-[var(--cc-muted)]">
          {payload.diffs.length} allowlisted AST change{payload.diffs.length === 1 ? '' : 's'}
          {payload.revisions.length > 0 ? ` · ${payload.revisions.length} revision(s) in history` : ''}
        </span>
      }
    >
      {() => (
        <div
          data-testid={isPrimaryArtifact ? 're-style-diff-body' : undefined}
          className="space-y-3 text-[11.5px] min-w-0"
        >
          {payload.promptText && (
            <div className="px-2.5 py-1.5 rounded bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[11px] text-[var(--cc-text)] break-words">
              <span className="text-[var(--cc-muted)]">Instruction: </span>
              &ldquo;{payload.promptText}&rdquo;
            </div>
          )}

          {payload.unsupportedRequests.length > 0 && (
            <div
              data-testid={isPrimaryArtifact ? 're-diff-unsupported-warnings' : undefined}
              className="rounded-md border border-amber-500/35 bg-amber-500/10 p-2.5 space-y-1"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                <AlertTriangle size={12} />
                <span>Unsupported Parts Excluded by Edit AST Allowlist</span>
              </div>
              {payload.unsupportedRequests.map((u, idx) => (
                <div key={idx} className="text-[11px] text-[var(--cc-text)] break-words">&bull; {u}</div>
              ))}
            </div>
          )}

          {payload.diffs.length > 0 ? (
            <div className="space-y-1.5">
              {payload.diffs.map((d, idx) => (
                <div
                  key={`${d.path}-${idx}`}
                  className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2 space-y-1 min-w-0"
                >
                  <div className="font-mono text-[10.5px] font-semibold text-[var(--cc-accent)] break-all">
                    {d.path}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                    <div className="px-2 py-1 rounded bg-rose-500/10 border border-rose-500/25 text-rose-200 break-words">
                      <span className="text-[10px] text-rose-400 mr-1">- Before:</span>
                      {d.before}
                    </div>
                    <div className="px-2 py-1 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-200 break-words">
                      <span className="text-[10px] text-emerald-400 mr-1">+ After:</span>
                      {d.after}
                    </div>
                  </div>
                  {d.rationale && (
                    <div className="text-[10.5px] text-[var(--cc-muted)] break-words">{d.rationale}</div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-[var(--cc-muted)]">
              No property diffs recorded on this revision entry.
            </div>
          )}

          {payload.status === 'pending' && payload.proposalId && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                data-testid={isPrimaryArtifact ? 'diff-approve-commit-btn' : undefined}
                disabled={deciding !== null || Boolean(reController?.decidingProposal)}
                onClick={() => void handleDecision('approve')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-0 rounded-control text-[11px] font-semibold text-white cursor-pointer disabled:opacity-45"
                style={{ backgroundColor: 'var(--cc-accent)' }}
              >
                {deciding === 'approve' ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                <span>Approve &amp; Commit Revision</span>
              </button>
              <button
                type="button"
                data-testid={isPrimaryArtifact ? 'diff-reject-btn' : undefined}
                disabled={deciding !== null || Boolean(reController?.decidingProposal)}
                onClick={() => void handleDecision('reject')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:border-rose-500/60 cursor-pointer disabled:opacity-45"
              >
                {deciding === 'reject' ? <Loader2 size={12} className="animate-spin" /> : <X size={12} />}
                <span>Reject</span>
              </button>
            </div>
          )}

          {payload.revisions.length > 0 && (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[var(--cc-muted)]">
                <History size={12} />
                <span>Immutable Revision History &amp; Rollback</span>
              </div>
              <div className="space-y-1">
                {payload.revisions.map((rev) => {
                  const isCurrent = rev.revisionNumber === payload.revisionNumber;
                  return (
                    <div
                      key={rev.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] min-w-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-mono">
                          <span className="font-semibold text-[var(--cc-text)]">v{rev.revisionNumber}</span>
                          <span className="text-[10px] text-[var(--cc-muted)]">({rev.createdByKind})</span>
                          {isCurrent && (
                            <span className="text-[9.5px] px-1 py-0.5 rounded bg-[var(--cc-accent)]/20 text-[var(--cc-accent)]">
                              current
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-[var(--cc-muted)] truncate">{rev.changeSummary || 'Style revision snapshot'}</div>
                      </div>
                      {!isCurrent && (
                        <button
                          type="button"
                          data-testid={isPrimaryArtifact ? `rollback-rev-${rev.revisionNumber}-btn` : undefined}
                          disabled={rollingBackId !== null}
                          onClick={() => void handleRollback(rev.id)}
                          className="inline-flex items-center gap-1 px-2 py-1 min-h-[36px] rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-accent)] text-[10.5px] font-medium text-[var(--cc-text)] cursor-pointer disabled:opacity-45 shrink-0"
                        >
                          {rollingBackId === rev.id ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />}
                          <span>Restore</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
