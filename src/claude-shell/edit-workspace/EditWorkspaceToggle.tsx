import React from 'react';
import { LayoutPanelLeft, MessageSquare } from 'lucide-react';

export interface EditWorkspaceToggleProps {
  isWorkspaceOpen: boolean;
  onToggle: () => void;
  buttonRef?: React.Ref<HTMLButtonElement>;
  tabIndex?: number;
  mobileTapTarget?: boolean;
  className?: string;
  labelOverride?: string;
}

/**
 * Toggle button mounted at top-right inside Edit Mode chat content area (and portaled into TopBar while open).
 * Keeps keyboard focus ring, accessible label, tooltip, and aria-pressed synced with current view.
 */
export const EditWorkspaceToggle: React.FC<EditWorkspaceToggleProps> = ({
  isWorkspaceOpen,
  onToggle,
  buttonRef,
  tabIndex,
  mobileTapTarget = false,
  className = '',
  labelOverride,
}) => {
  const label = labelOverride || (isWorkspaceOpen ? 'Back to chat' : 'Open workspace');
  const tooltip = isWorkspaceOpen
    ? 'Return to Edit Mode chat (preserves workspace state)'
    : 'Open Edit Workspace (keeps chat mounted with scroll, draft text, and attachments preserved)';

  const sizeClass = mobileTapTarget
    ? 'h-11 min-w-[44px] px-2 rounded-[var(--radius-xs,6px)] text-[11.5px]'
    : 'h-8 px-2.5 rounded-[var(--radius-control,10px)] text-[12px]';

  return (
    <button
      ref={buttonRef}
      type="button"
      tabIndex={tabIndex}
      data-testid="edit-workspace-toggle-btn"
      aria-pressed={isWorkspaceOpen}
      aria-label={isWorkspaceOpen ? 'Back to chat' : 'Open workspace'}
      title={tooltip}
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 ${sizeClass} border font-medium whitespace-nowrap transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--cc-sidebar)] ${
        isWorkspaceOpen
          ? 'border-[var(--cc-accent)]/60 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/20'
          : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] hover:bg-[var(--cc-card-hover)]'
      } ${className}`}
    >
      {isWorkspaceOpen ? (
        <MessageSquare size={14} className="shrink-0 text-[var(--cc-accent)]" aria-hidden="true" />
      ) : (
        <LayoutPanelLeft size={14} className="shrink-0 text-[var(--cc-accent)]" aria-hidden="true" />
      )}
      <span>{label}</span>
    </button>
  );
};
