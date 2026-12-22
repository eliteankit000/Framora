import React from 'react';
import { Check, GitBranch, X } from 'lucide-react';
import type { RevisionDiffArtifact } from '../../types/artifacts';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import type { StyleFoundryController } from '../foundry/useStyleFoundryController';
import { ConversationArtifactFrame } from './ConversationArtifact';

export const RevisionDiffArtifactView: React.FC<{
  artifact: RevisionDiffArtifact;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
}> = ({ artifact, editController, reController }) => {
  const isApplied = artifact.data.status === 'applied';
  const isRejected = artifact.data.status === 'rejected';

  return (
    <ConversationArtifactFrame
      artifact={artifact}
      icon={<GitBranch size={14} style={{ color: 'var(--cc-accent)' }} />}
      badgeText={`${artifact.data.entityType} · ${artifact.data.status}`}
      badgeTone={isApplied ? 'success' : isRejected ? 'danger' : 'warn'}
      compactSummary={
        <span className="truncate block">
          {artifact.data.prompt || `${artifact.data.changes.length} proposed changes`}
        </span>
      }
    >
      {() => (
        <div className="space-y-2.5 text-[12px]">
          <div className="text-[11.5px] text-[var(--cc-text)] font-medium">{artifact.data.prompt}</div>
          {artifact.data.baseHash && (
            <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
              Expected base hash: {artifact.data.baseHash.slice(0, 12)}
            </div>
          )}

          <div className="space-y-1.5">
            {artifact.data.changes.map((c, idx) => (
              <div key={idx} className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-code-bg)] p-2 font-mono text-[10.5px] space-y-0.5">
                <div className="text-[var(--cc-muted)]">{c.path}</div>
                <div className="text-rose-400">- {c.before}</div>
                <div className="text-emerald-400">+ {c.after}</div>
              </div>
            ))}
          </div>

          {!isApplied && !isRejected && artifact.data.proposalId && (
            <div className="flex items-center gap-2">
              {artifact.data.domain === 'edit' && editController && (
                <button
                  type="button"
                  onClick={() => void editController.applyTimelineProposal(artifact.data.proposalId!)}
                  className="cc-btn-accent inline-flex items-center gap-1 px-3 py-1 rounded-control text-[11px] cursor-pointer"
                >
                  <Check size={11} />
                  <span>Approve &amp; Apply Proposal</span>
                </button>
              )}
              {artifact.data.domain === 'reverse_engineering' && reController && (
                <>
                  <button
                    type="button"
                    onClick={() => void reController.handleDecideProposal('approve')}
                    className="cc-btn-accent inline-flex items-center gap-1 px-3 py-1 rounded-control text-[11px] cursor-pointer"
                  >
                    <Check size={11} />
                    <span>Commit Style Revision</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void reController.handleDecideProposal('reject')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-control border border-[var(--cc-border)] text-[11px] text-[var(--cc-muted)] cursor-pointer"
                  >
                    <X size={11} />
                    <span>Reject</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </ConversationArtifactFrame>
  );
};
