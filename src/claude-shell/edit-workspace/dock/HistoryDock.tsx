import React, { useState } from 'react';
import { Check, GitBranch, Redo2, RotateCcw, Undo2, X } from 'lucide-react';
import { editStudioApi } from '../../../lib/api';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import type { SessionEventItem } from '../types';

export interface HistoryDockProps {
  projectId: string;
  editController: EditWorkspaceController;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export const HistoryDock: React.FC<HistoryDockProps> = ({
  projectId,
  editController,
  onRecordEvent,
  onToast,
}) => {
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const activeTimeline = editController.activeTimeline;
  const tlRevisions = Array.isArray(editController.tlData?.revisions) ? editController.tlData.revisions : [];
  const sbRevisions = Array.isArray(editController.sbData?.revisions) ? editController.sbData.revisions : [];
  const proposals = Array.isArray(editController.timelineProposals) ? editController.timelineProposals : [];
  const pendingProposals = proposals.filter((p: any) => p.status === 'pending');
  const usingTimeline = tlRevisions.length > 0;
  const revisions = usingTimeline ? tlRevisions : sbRevisions;

  const handleRestore = async (revId: string, revNum: number) => {
    setBusyKey(`restore-${revId}`);
    try {
      if (usingTimeline && activeTimeline?.id) {
        await editStudioApi.restoreTimelineRevision(activeTimeline.id, revId, true);
      } else {
        await editStudioApi.restoreStoryboardRevision(projectId, revId);
      }
      await editController.refresh();
      onRecordEvent?.({ kind: 'info', source: 'History', title: `Restored v${revNum} as new revision` });
      onToast?.('Revision restored', `Created new immutable revision from v${revNum}.`, 'success');
    } catch (err: any) {
      onToast?.('Restore failed', err?.message || 'Unable to restore revision', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleProposalAction = async (propId: string, action: 'apply' | 'reject') => {
    setBusyKey(`${action}-${propId}`);
    try {
      if (action === 'apply') {
        await editStudioApi.applyProposal(propId, true);
        onRecordEvent?.({ kind: 'success', source: 'History', title: 'Applied conversational edit proposal' });
        onToast?.('Proposal applied', 'New immutable revision committed.', 'success');
      } else {
        await editStudioApi.rejectProposal(propId);
        onRecordEvent?.({ kind: 'info', source: 'History', title: 'Rejected edit proposal' });
      }
      await editController.refresh();
    } catch (err: any) {
      onToast?.('Proposal error', err?.message || 'Unable to update proposal', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div data-testid="ew-history-dock" className="h-full overflow-y-auto claude-scroll p-3 space-y-2.5 text-[11.5px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[var(--cc-muted)]">
          <GitBranch size={12} aria-hidden="true" />
          <span>{usingTimeline ? 'Timeline Revisions' : 'Storyboard Revisions'} ({revisions.length})</span>
          <span>· Cache entries: {editController.cacheStatus?.totalCachedEntries ?? 0}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!activeTimeline?.id || editController.busyAction !== null}
            onClick={() => void editController.undoTimeline()}
            className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer disabled:opacity-40"
          >
            <Undo2 size={10.5} aria-hidden="true" />
            Undo
          </button>
          <button
            type="button"
            disabled={!activeTimeline?.id || editController.busyAction !== null}
            onClick={() => void editController.redoTimeline()}
            className="inline-flex items-center gap-1 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10.5px] cursor-pointer disabled:opacity-40"
          >
            <Redo2 size={10.5} aria-hidden="true" />
            Redo
          </button>
        </div>
      </div>

      {/* Pending conversational proposals */}
      {pendingProposals.length > 0 && (
        <div className="space-y-1">
          <div className="text-[10px] font-mono uppercase text-[var(--cc-warn)]">
            Pending Edit Proposals ({pendingProposals.length})
          </div>
          {pendingProposals.map((p: any) => (
            <div
              key={p.id}
              className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-warn)]/45 bg-[var(--cc-warn-bg)] flex flex-wrap items-center justify-between gap-2"
            >
              <span className="truncate text-[11px] text-[var(--cc-text)] flex-1">
                {p.instruction || p.summary || p.id}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleProposalAction(p.id, 'apply')}
                  className="inline-flex items-center gap-0.5 h-6 px-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[10px] cursor-pointer"
                >
                  <Check size={10} aria-hidden="true" />
                  Apply
                </button>
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() => void handleProposalAction(p.id, 'reject')}
                  className="inline-flex items-center gap-0.5 h-6 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10px] cursor-pointer"
                >
                  <X size={10} aria-hidden="true" />
                  Reject
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Immutable revision list */}
      {revisions.length === 0 ? (
        <p className="text-[var(--cc-muted)] py-2">No committed revisions yet. Generating a storyboard or applying a Composer proposal creates v1.</p>
      ) : (
        <div className="space-y-1">
          {revisions.slice(0, 12).map((rev: any, idx: number) => (
            <div
              key={rev.id}
              className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex items-center justify-between gap-2"
            >
              <span className="truncate font-mono text-[10.5px]">
                v{rev.revision_number} · {rev.change_summary || rev.edit_source || 'Revision'}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[10px] font-mono text-[var(--cc-subtle)]">
                  {rev.created_at ? new Date(rev.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                </span>
                {idx > 0 && (
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() => void handleRestore(rev.id, rev.revision_number)}
                    className="inline-flex items-center gap-1 h-5 px-1.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[10px] cursor-pointer disabled:opacity-45"
                  >
                    <RotateCcw size={9.5} aria-hidden="true" />
                    Restore
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
