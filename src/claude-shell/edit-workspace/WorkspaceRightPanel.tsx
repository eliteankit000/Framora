import React from 'react';
import { ChevronLeft, ChevronRight, Lock, Sparkles, X } from 'lucide-react';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import {
  EDIT_RIGHT_TABS,
  type EditQaStatus,
  type EditRightTab,
  type EditWorkspaceSelection,
} from './types';
import { WorkspaceComposerEmbed, type WorkspaceComposerEmbedProps } from './WorkspaceComposerEmbed';

export interface WorkspaceRightPanelProps {
  activeTab: EditRightTab;
  collapsed: boolean;
  isDrawer?: boolean;
  onCloseDrawer?: () => void;
  onToggleCollapse: () => void;
  onSelectTab: (tab: EditRightTab) => void;
  selection: EditWorkspaceSelection;
  qaStatus: EditQaStatus;
  editController: EditWorkspaceController;
  onPrefillComposer: (prompt: string) => void;
  composerEmbedProps: WorkspaceComposerEmbedProps;
}

export const WorkspaceRightPanel: React.FC<WorkspaceRightPanelProps> = ({
  activeTab,
  collapsed,
  isDrawer = false,
  onCloseDrawer,
  onToggleCollapse,
  onSelectTab,
  selection,
  qaStatus,
  editController,
  onPrefillComposer,
  composerEmbedProps,
}) => {
  if (!isDrawer && collapsed) {
    return (
      <aside
        aria-label="Inspector and Composer panel (collapsed)"
        data-testid="edit-workspace-right-panel"
        className="w-[40px] shrink-0 border-l border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex flex-col items-center py-2"
      >
        <button
          type="button"
          data-testid="ew-right-panel-expand-btn"
          aria-expanded={false}
          aria-label="Expand Inspector and Composer"
          onClick={onToggleCollapse}
          className="h-7 w-7 inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
        >
          <ChevronLeft size={14} aria-hidden="true" />
        </button>
      </aside>
    );
  }

  const selectedClip = React.useMemo(() => {
    const id = selection.clipIds[0];
    if (!id) return null;
    return (editController.timelineClips || []).find((c: any) => c.id === id) || null;
  }, [selection.clipIds, editController.timelineClips]);

  const tlRevisions = Array.isArray(editController.tlData?.revisions) ? editController.tlData.revisions : [];
  const sbRevisions = Array.isArray(editController.sbData?.revisions) ? editController.sbData.revisions : [];
  const targetLabel = selection.sourceLabel || 'selected section';

  const propertyRows = [
    { label: 'Reframe Mode', value: String(selectedClip?.reframeMode || 'Default (letterbox)'), prompt: `Change the reframe mode for ${targetLabel} to smart crop center.` },
    { label: 'Effect Preset', value: String(selectedClip?.effectPreset || 'none'), prompt: `Apply a cinematic warm effect preset to ${targetLabel}.` },
    { label: 'Speed Factor', value: selectedClip?.speedFactor ? `${selectedClip.speedFactor}×` : '1.0×', prompt: `Adjust playback speed of ${targetLabel}.` },
    { label: 'Transition', value: String(selectedClip?.transition || 'cut'), prompt: `Change transition on ${targetLabel} to crossfade.` },
  ];

  return (
    <aside
      aria-label="Inspector, Properties, QA, History and Composer Chat"
      data-testid="edit-workspace-right-panel"
      className={
        isDrawer
          ? 'fixed top-12 right-2 bottom-2 w-[min(360px,calc(100vw-1rem))] z-[var(--z-drawer,40)] rounded-[var(--radius-md,12px)] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-2xl flex flex-col min-h-0 overflow-hidden'
          : 'w-[348px] shrink-0 border-l border-[var(--cc-border)] bg-[var(--cc-card)] flex flex-col min-h-0 overflow-hidden'
      }
    >
      {/* Top Split: Inspector / Properties / QA / History */}
      <div className="h-[42%] min-h-[160px] flex flex-col border-b border-[var(--cc-border)]">
        <div className="shrink-0 flex items-center justify-between gap-1 px-2 py-1.5 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
          <div role="tablist" aria-label="Right panel tabs" className="flex items-center gap-0.5 overflow-x-auto">
            {EDIT_RIGHT_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`ew-right-tab-${tab.id}`}
                  onClick={() => onSelectTab(tab.id)}
                  className={`h-6 px-2 rounded-full text-[11px] font-medium whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                    active
                      ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/55'
                      : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          {isDrawer ? (
            <button
              type="button"
              aria-label="Close Inspector drawer"
              onClick={onCloseDrawer}
              className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer shrink-0"
            >
              <X size={13} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              data-testid="ew-right-panel-collapse-btn"
              aria-expanded={true}
              aria-label="Collapse Inspector and Composer"
              onClick={onToggleCollapse}
              className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer shrink-0"
            >
              <ChevronRight size={13.5} aria-hidden="true" />
            </button>
          )}
        </div>

        <div role="tabpanel" aria-label={`${activeTab} details`} className="flex-1 min-h-0 overflow-y-auto claude-scroll p-3 text-[11.5px] space-y-2">
          {activeTab === 'inspector' && (
            selection.elementIds.length === 0 && selection.timeRanges.length === 0 ? (
              <p className="text-[var(--cc-muted)]">
                Nothing selected. Select a scene, clip, track, or time range in the dock to inspect its read-only details and dependencies.
              </p>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--cc-muted)]">Type</span>
                  <span className="font-mono">{selection.type}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--cc-muted)]">Label</span>
                  <span className="truncate max-w-[170px] font-medium">{selection.sourceLabel || 'Selection'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--cc-muted)]">IDs</span>
                  <span className="font-mono text-[10.5px] truncate max-w-[170px]">{selection.elementIds.join(', ')}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--cc-muted)]">Locked</span>
                  <span className="inline-flex items-center gap-1 font-mono">
                    {selection.locked && <Lock size={10} className="text-[var(--cc-warn)]" aria-hidden="true" />}
                    {selection.locked ? 'Yes' : 'No'}
                  </span>
                </div>
                {selection.timeRanges.length > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--cc-muted)]">Range</span>
                    <span className="font-mono">
                      {selection.timeRanges[0].start.toFixed(1)}s – {selection.timeRanges[0].end.toFixed(1)}s
                    </span>
                  </div>
                )}
                <p className="text-[10.5px] text-[var(--cc-subtle)] pt-1 border-t border-[var(--cc-border)]">
                  Read-only inspection. Changes are proposed and applied strictly via Composer Chat.
                </p>
              </div>
            )
          )}

          {activeTab === 'properties' && (
            <div className="space-y-2">
              <p className="text-[10.5px] text-[var(--cc-muted)]">
                Registered parameters (read-only values — use &ldquo;Change with Composer&rdquo; to propose an edit):
              </p>
              {propertyRows.map((row) => (
                <div key={row.label} className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--cc-muted)]">{row.label}</span>
                    <span className="font-mono text-[var(--cc-text)]">{row.value}</span>
                  </div>
                  <button
                    type="button"
                    data-testid={`ew-prop-composer-${row.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                    onClick={() => onPrefillComposer(row.prompt)}
                    className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[var(--cc-accent)] hover:underline cursor-pointer"
                  >
                    <Sparkles size={10} aria-hidden="true" />
                    <span>Change with Composer</span>
                  </button>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'qa' && (
            <div className="space-y-2" data-testid="ew-right-qa-panel">
              <div className="flex items-center justify-between">
                <span className="text-[var(--cc-muted)]">QA State</span>
                <span className="font-mono font-medium">{qaStatus}</span>
              </div>
              {editController.latestJob && (
                <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--cc-muted)]">
                  <span>Repair Attempts</span>
                  <span>{Number(editController.latestJob.repair_attempts || 0)}</span>
                </div>
              )}
              <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1">
                <div className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">Objective Technical QA</div>
                <p className="text-[var(--cc-muted)]">
                  {editController.latestJob?.error_message
                    ? editController.latestJob.error_message
                    : typeof editController.latestJob?.technicalQa?.passed === 'boolean'
                      ? (editController.latestJob.technicalQa.passed ? 'All objective checks passed.' : 'One or more objective checks failed.')
                      : 'Not run yet.'}
                </p>
              </div>
              <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] space-y-1">
                <div className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">Editorial QA &amp; Notes</div>
                <p className="text-[var(--cc-muted)]">
                  {typeof editController.latestJob?.editorialQa?.passed === 'boolean'
                    ? (editController.latestJob.editorialQa.passed ? 'Editorial quality gate passed.' : 'Editorial warnings require review.')
                    : (editController.missingWarnings || []).length > 0
                      ? editController.missingWarnings.join('; ')
                      : 'No editorial suggestions yet.'}
                </p>
              </div>
            </div>
          )}

          {activeTab === 'history' && (
            <div className="space-y-1.5">
              {tlRevisions.length === 0 && sbRevisions.length === 0 ? (
                <p className="text-[var(--cc-muted)]">No revision history yet.</p>
              ) : (
                (tlRevisions.length > 0 ? tlRevisions : sbRevisions).slice(0, 10).map((r: any) => (
                  <div key={r.id} className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)]">
                    <div className="font-mono text-[11px]">v{r.revision_number}</div>
                    <div className="text-[10.5px] text-[var(--cc-muted)] truncate">{r.change_summary || String(r.id)}</div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Split: Embedded Composer Chat (same conversation + same Composer component) */}
      <WorkspaceComposerEmbed {...composerEmbedProps} />
    </aside>
  );
};
