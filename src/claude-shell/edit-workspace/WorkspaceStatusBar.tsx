import React from 'react';
import type { EditQaStatus, EditSaveState } from './types';

export interface WorkspaceStatusBarProps {
  saveState: EditSaveState;
  lastSavedAt: string | null;
  selectionSummary: string | null;
  revisionLabel: string;
  processingStatus: string;
  qaStatus: EditQaStatus;
  storageLabel: string;
  notificationsCount: number;
}

/**
 * Full-width status bar inside Edit Workspace with real data only.
 * Uses aria-live="polite" so screen readers announce meaningful status transitions.
 */
export const WorkspaceStatusBar: React.FC<WorkspaceStatusBarProps> = ({
  saveState,
  lastSavedAt,
  selectionSummary,
  revisionLabel,
  processingStatus,
  qaStatus,
  storageLabel,
  notificationsCount,
}) => {
  const autosaveLabel =
    saveState === 'saving'
      ? 'Saving…'
      : saveState === 'failed'
        ? 'Save failed'
        : saveState === 'unsaved'
          ? 'Unsaved changes'
          : lastSavedAt
            ? `Autosaved ${new Date(lastSavedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
            : 'Autosaved';

  return (
    <footer
      role="status"
      aria-live="polite"
      aria-label="Edit Workspace status bar"
      data-testid="edit-workspace-statusbar"
      className="shrink-0 flex items-center gap-2 px-2.5 py-1 border-t border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10px] font-mono text-[var(--cc-muted)] overflow-x-auto claude-scroll whitespace-nowrap"
    >
      <span data-testid="ew-status-autosave">{autosaveLabel}</span>
      <span aria-hidden="true" className="text-[var(--cc-border-strong)]">|</span>
      <span data-testid="ew-status-selection">Selected clip: {selectionSummary || 'None'}</span>
      <span aria-hidden="true" className="text-[var(--cc-border-strong)]">|</span>
      <span data-testid="ew-status-revision">Rev {revisionLabel}</span>
      <span aria-hidden="true" className="text-[var(--cc-border-strong)]">|</span>
      <span data-testid="ew-status-processing">Proc: {processingStatus}</span>
      <span aria-hidden="true" className="text-[var(--cc-border-strong)]">|</span>
      <span data-testid="ew-status-qa">QA: {qaStatus}</span>
      <span aria-hidden="true" className="text-[var(--cc-border-strong)]">|</span>
      <span data-testid="ew-status-storage">Storage: {storageLabel}</span>
      <span aria-hidden="true" className="text-[var(--cc-border-strong)]">|</span>
      <span data-testid="ew-status-notifications">Notif: {notificationsCount}</span>
    </footer>
  );
};
