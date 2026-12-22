import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  GitBranch,
  Loader2,
  MoreHorizontal,
  Play,
  Redo2,
  Save,
  Undo2,
  X,
} from 'lucide-react';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import { EditWorkspaceToggle } from './EditWorkspaceToggle';
import type { EditSaveState, SessionEventItem } from './types';

export interface WorkspaceTopBarControlsProps {
  viewportWidth: number;
  saveState: EditSaveState;
  saveError?: string | null;
  revisionLabel: string;
  editController: EditWorkspaceController;
  onBackToChat: () => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  backButtonRef?: React.RefObject<HTMLButtonElement | null>;
}

type OpenPopover = 'revision' | 'render' | 'more' | null;

function saveBadgeConfig(saveState: EditSaveState): {
  label: string;
  dotColor: string;
  className: string;
  icon: React.ReactNode;
} {
  switch (saveState) {
    case 'saving':
      return {
        label: 'Saving',
        dotColor: 'bg-[var(--cc-info)]',
        className: 'border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)] text-[var(--cc-info)]',
        icon: <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />,
      };
    case 'unsaved':
      return {
        label: 'Unsaved changes',
        dotColor: 'bg-[var(--cc-warn)]',
        className: 'border-[var(--cc-warn)]/40 bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]',
        icon: <AlertCircle size={11} aria-hidden="true" />,
      };
    case 'failed':
      return {
        label: 'Save failed',
        dotColor: 'bg-[var(--cc-danger)]',
        className: 'border-[var(--cc-danger)]/40 bg-[var(--cc-danger-bg)] text-[var(--cc-danger)]',
        icon: <AlertCircle size={11} aria-hidden="true" />,
      };
    case 'saved':
    default:
      return {
        label: 'Saved',
        dotColor: 'bg-[var(--cc-success)]',
        className: 'border-[var(--cc-success)]/35 bg-[var(--cc-success-bg)] text-[var(--cc-success)]',
        icon: <CheckCircle2 size={11} aria-hidden="true" />,
      };
  }
}

/**
 * Reduced Edit Workspace control group portaled into #framora-edit-workspace-topbar-slot
 * ONLY while the Edit Workspace is open. Unmounts cleanly on exit.
 *
 * Order: Saved badge, Revision, Undo, Redo, Save, Render, [More <1024px], Back to chat.
 */
export const WorkspaceTopBarControls: React.FC<WorkspaceTopBarControlsProps> = ({
  viewportWidth,
  saveState,
  saveError,
  revisionLabel,
  editController,
  onBackToChat,
  onRecordEvent,
  backButtonRef,
}) => {
  const [slotEl, setSlotEl] = useState<HTMLElement | null>(null);
  const [openMenu, setOpenMenu] = useState<OpenPopover>(null);
  const [focusedIdx, setFocusedIdx] = useState<number>(0);

  const toolbarRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const undoReasonId = useId();
  const redoReasonId = useId();
  const saveReasonId = useId();
  const renderReasonId = useId();
  const initialFocusedRef = useRef(false);

  // Locate TopBar portal slot after mount
  useEffect(() => {
    setSlotEl(document.getElementById('framora-edit-workspace-topbar-slot'));
  }, []);

  // Move focus to Back to chat once portal mounts
  useEffect(() => {
    if (!slotEl || initialFocusedRef.current) return;
    initialFocusedRef.current = true;
    const raf = window.requestAnimationFrame(() => {
      backButtonRef?.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [slotEl, backButtonRef]);

  // Close popover on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const onDocDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (toolbarRef.current?.contains(t) || popoverRef.current?.contains(t)) return;
      setOpenMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  // Close popover when viewport crosses responsive tier
  const tier = viewportWidth >= 1280 ? 'xl' : viewportWidth >= 1024 ? 'lg' : viewportWidth >= 768 ? 'md' : 'sm';
  useEffect(() => {
    setOpenMenu(null);
  }, [tier]);

  const badge = saveBadgeConfig(saveState);
  const saveTooltip = saveError ? `Save failed: ${saveError}` : `Status: ${badge.label}`;
  const hasTimeline = Boolean(editController.activeTimeline?.id);
  const tlRevisions: any[] = Array.isArray(editController.tlData?.revisions) ? editController.tlData.revisions : [];
  const sbRevisions: any[] = Array.isArray(editController.sbData?.revisions) ? editController.sbData.revisions : [];

  const activeRevNumber = editController.activeTimelineRev?.revision_number ?? 1;
  const canUndo = Boolean(hasTimeline && tlRevisions.length > 1 && activeRevNumber > 1 && !editController.busyAction);
  const canRedo = Boolean(
    hasTimeline &&
      tlRevisions.length > 1 &&
      tlRevisions.some((r) => Number(r.revision_number) > Number(activeRevNumber)) &&
      !editController.busyAction,
  );
  const undoReason = !hasTimeline
    ? 'No timeline revision yet to undo'
    : canUndo
      ? `Undo timeline revision v${activeRevNumber}`
      : 'No earlier timeline revision available to undo';
  const redoReason = !hasTimeline
    ? 'No timeline revision yet to redo'
    : canRedo
      ? 'Redo next timeline revision'
      : 'No undone timeline revision available to redo';
  const saveReason = 'Dedicated named checkpoint save API is not built yet; committed edits save automatically as immutable revisions.';

  const renderBlockers = useMemo(() => {
    const out: string[] = [];
    const workerEnabled = Boolean(editController.workerStatus?.workerEnabled);
    const cloudConfigured = Boolean(editController.capabilities?.providers?.cloudRenderConfigured);
    const ffmpegAvailable = Boolean(editController.capabilities?.providers?.ffmpegAvailable);
    const hasApprovedManifest = Boolean(editController.sbData?.latestApproval?.id);
    const mediaList = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
    const missingRightsCount = mediaList.filter((m: any) => !m.rights_confirmed).length;

    if (!cloudConfigured && !workerEnabled) {
      out.push('Cloud render worker is not configured (CLOUD_RENDER_WORKER_CONFIGURED=false); local fallback is disabled.');
    }
    if (!ffmpegAvailable) out.push('FFmpeg binary is not available on the worker host.');
    if (!hasApprovedManifest) out.push('No approved storyboard revision and manifest hash locked yet.');
    if (mediaList.length === 0) out.push('No project media assets uploaded.');
    if (missingRightsCount > 0) out.push(`${missingRightsCount} asset(s) missing usage-rights confirmation.`);
    return out;
  }, [editController]);
  const canRender = renderBlockers.length === 0;
  const renderReason = canRender
    ? 'All render preconditions passed; open approval gate.'
    : `Render blocked: ${renderBlockers[0]}`;

  // Roving tabindex order across currently rendered buttons
  const controlKeys = useMemo(() => {
    if (tier === 'xl') return ['revision', 'undo', 'redo', 'save', 'render', 'back'] as const;
    if (tier === 'lg') return ['revision', 'undo', 'redo', 'save', 'render', 'back'] as const;
    if (tier === 'md') return ['undo', 'redo', 'render', 'more', 'back'] as const;
    return ['render', 'more', 'back'] as const;
  }, [tier]);

  const idxOf = (key: string) => Math.max(0, controlKeys.indexOf(key as any));
  const safeFocusIdx = focusedIdx < controlKeys.length ? focusedIdx : controlKeys.length - 1;

  const getToolbarButtons = (): HTMLButtonElement[] => {
    if (!toolbarRef.current) return [];
    return Array.from(toolbarRef.current.querySelectorAll<HTMLButtonElement>('button[data-tb-item="true"]'));
  };

  const handleToolbarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    const buttons = getToolbarButtons();
    if (buttons.length === 0) return;
    e.preventDefault();
    const cur = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next = cur >= 0 ? cur : safeFocusIdx;
    if (e.key === 'ArrowRight') next = (next + 1) % buttons.length;
    else if (e.key === 'ArrowLeft') next = (next - 1 + buttons.length) % buttons.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = buttons.length - 1;
    setFocusedIdx(next);
    buttons[next]?.focus();
  };

  const handleUndo = () => {
    if (!canUndo) return;
    void editController.undoTimeline().then(() =>
      onRecordEvent?.({ kind: 'info', source: 'History', title: `Undid timeline revision v${activeRevNumber}` }),
    );
    setOpenMenu(null);
  };

  const handleRedo = () => {
    if (!canRedo) return;
    void editController.redoTimeline().then(() =>
      onRecordEvent?.({ kind: 'info', source: 'History', title: 'Redid timeline revision' }),
    );
    setOpenMenu(null);
  };

  const togglePopover = (next: OpenPopover) => {
    setOpenMenu((prev) => (prev === next ? null : next));
  };

  if (!slotEl) return null;

  const isMobile = tier === 'sm';
  const showSavedInBar = tier !== 'sm';
  const showSavedLabel = tier === 'xl';
  const showRevisionInBar = tier === 'xl' || tier === 'lg';
  const showRevisionLabel = tier === 'xl';
  const showUndoRedoInBar = tier !== 'sm';
  const showSaveInBar = tier === 'xl' || tier === 'lg';
  const showSaveLabel = tier === 'xl';
  const showMoreInBar = tier === 'md' || tier === 'sm';

  const btnBase = isMobile
    ? 'inline-flex items-center justify-center gap-1 h-11 min-w-[44px] px-2 rounded-[var(--radius-xs,6px)] border text-[11.5px] font-medium whitespace-nowrap transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]'
    : 'inline-flex items-center justify-center gap-1 h-8 px-2 rounded-[var(--radius-xs,6px)] border text-[12px] font-medium whitespace-nowrap transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]';
  const iconOnlyBtn = isMobile
    ? 'inline-flex items-center justify-center h-11 w-11 rounded-[var(--radius-xs,6px)] border text-[12px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]'
    : 'inline-flex items-center justify-center h-8 w-8 rounded-[var(--radius-xs,6px)] border text-[12px] transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]';
  const btnIdle = 'border-transparent text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] hover:border-[var(--cc-border)]';
  const btnOpen = 'border-[var(--cc-accent)]/55 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]';
  const btnMutedDisabled = 'border-transparent text-[var(--cc-muted)] opacity-45 cursor-not-allowed';

  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Edit workspace controls"
      data-testid="edit-workspace-controls"
      onKeyDown={handleToolbarKeyDown}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      className="flex items-center gap-1 pl-2 border-l border-[var(--cc-border)] shrink-0"
    >
      {/* Hidden accessible descriptions for disabled/gated controls */}
      <span id={undoReasonId} className="sr-only">{undoReason}</span>
      <span id={redoReasonId} className="sr-only">{redoReason}</span>
      <span id={saveReasonId} className="sr-only">{saveReason}</span>
      <span id={renderReasonId} className="sr-only">{renderReason}</span>

      {/* Single polite live announcement for Saved badge */}
      {!showSavedInBar && (
        <span aria-live="polite" aria-atomic="true" className="sr-only">
          {badge.label}
        </span>
      )}

      {/* 1. Saved badge */}
      {showSavedInBar && (
        <span
          data-testid="ew-save-badge"
          aria-live="polite"
          aria-atomic="true"
          title={saveTooltip}
          className={`inline-flex items-center justify-center gap-1 shrink-0 rounded-[var(--radius-xs,6px)] border font-medium whitespace-nowrap ${
            showSavedLabel ? 'h-6 px-2 text-[11px]' : 'h-7 w-7'
          } ${badge.className}`}
        >
          {showSavedLabel ? (
            <>
              {badge.icon}
              <span>{badge.label}</span>
            </>
          ) : (
            <>
              <span className={`h-2 w-2 rounded-full ${badge.dotColor}`} aria-hidden="true" />
              <span className="sr-only">{badge.label}</span>
            </>
          )}
        </span>
      )}

      {/* 2. Revision (>=1024px inline; <1024px inside More) */}
      {showRevisionInBar && (
        <button
          type="button"
          data-tb-item="true"
          data-testid="ew-top-revision"
          tabIndex={safeFocusIdx === idxOf('revision') ? 0 : -1}
          onFocus={() => setFocusedIdx(idxOf('revision'))}
          aria-expanded={openMenu === 'revision'}
          aria-haspopup="menu"
          aria-label={`Revision ${revisionLabel}`}
          title={`Revision ${revisionLabel} — inspect revision history`}
          onClick={() => togglePopover('revision')}
          className={`${showRevisionLabel ? btnBase : iconOnlyBtn} ${openMenu === 'revision' ? btnOpen : btnIdle}`}
        >
          <GitBranch size={13.5} aria-hidden="true" />
          {showRevisionLabel && <span>Revision {revisionLabel}</span>}
        </button>
      )}

      {/* 3. Undo (>=768px inline; <768px inside More) */}
      {showUndoRedoInBar && (
        <button
          type="button"
          data-tb-item="true"
          data-testid="ew-top-undo"
          tabIndex={safeFocusIdx === idxOf('undo') ? 0 : -1}
          onFocus={() => setFocusedIdx(idxOf('undo'))}
          aria-disabled={!canUndo}
          aria-label="Undo"
          aria-describedby={undoReasonId}
          title={undoReason}
          onClick={handleUndo}
          className={`${iconOnlyBtn} ${canUndo ? btnIdle : btnMutedDisabled}`}
        >
          <Undo2 size={13.5} aria-hidden="true" />
        </button>
      )}

      {/* 4. Redo (>=768px inline; <768px inside More) */}
      {showUndoRedoInBar && (
        <button
          type="button"
          data-tb-item="true"
          data-testid="ew-top-redo"
          tabIndex={safeFocusIdx === idxOf('redo') ? 0 : -1}
          onFocus={() => setFocusedIdx(idxOf('redo'))}
          aria-disabled={!canRedo}
          aria-label="Redo"
          aria-describedby={redoReasonId}
          title={redoReason}
          onClick={handleRedo}
          className={`${iconOnlyBtn} ${canRedo ? btnIdle : btnMutedDisabled}`}
        >
          <Redo2 size={13.5} aria-hidden="true" />
        </button>
      )}

      {/* 5. Save (>=1024px inline; <1024px inside More) */}
      {showSaveInBar && (
        <button
          type="button"
          data-tb-item="true"
          data-testid="ew-top-save"
          tabIndex={safeFocusIdx === idxOf('save') ? 0 : -1}
          onFocus={() => setFocusedIdx(idxOf('save'))}
          aria-disabled="true"
          aria-label="Save"
          aria-describedby={saveReasonId}
          title={saveReason}
          onClick={() => {}}
          className={`${showSaveLabel ? btnBase : iconOnlyBtn} ${btnMutedDisabled}`}
        >
          <Save size={13.5} aria-hidden="true" />
          {showSaveLabel && <span>Save</span>}
        </button>
      )}

      {/* 6. Render (always visible) */}
      <button
        type="button"
        data-tb-item="true"
        data-testid="ew-top-render"
        tabIndex={safeFocusIdx === idxOf('render') ? 0 : -1}
        onFocus={() => setFocusedIdx(idxOf('render'))}
        aria-expanded={openMenu === 'render'}
        aria-haspopup="dialog"
        aria-describedby={renderReasonId}
        title={renderReason}
        onClick={() => togglePopover('render')}
        className={`${btnBase} ${
          canRender
            ? openMenu === 'render'
              ? btnOpen
              : 'border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25'
            : openMenu === 'render'
              ? btnOpen
              : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
        }`}
      >
        <Play size={12.5} aria-hidden="true" />
        <span>Render</span>
      </button>

      {/* Overflow More menu (<1024px only) */}
      {showMoreInBar && (
        <button
          type="button"
          data-tb-item="true"
          data-testid="ew-top-more"
          tabIndex={safeFocusIdx === idxOf('more') ? 0 : -1}
          onFocus={() => setFocusedIdx(idxOf('more'))}
          aria-expanded={openMenu === 'more'}
          aria-haspopup="menu"
          aria-label="More edit workspace controls"
          title="More controls"
          onClick={() => togglePopover('more')}
          className={`${iconOnlyBtn} ${openMenu === 'more' ? btnOpen : btnIdle}`}
        >
          <MoreHorizontal size={15} aria-hidden="true" />
        </button>
      )}

      {/* 7. Back to chat (always last, reusing EditWorkspaceToggle single source of truth) */}
      <div
        onFocus={() => setFocusedIdx(idxOf('back'))}
        className="inline-flex items-center shrink-0"
      >
        <EditWorkspaceToggle
          isWorkspaceOpen={true}
          onToggle={onBackToChat}
          buttonRef={backButtonRef}
          tabIndex={safeFocusIdx === idxOf('back') ? 0 : -1}
          mobileTapTarget={isMobile}
          className={isMobile ? '' : 'rounded-[var(--radius-xs,6px)]'}
        />
      </div>

      {/* Anchored Popovers (Revision / Render / More) */}
      {openMenu && (
        <div
          ref={popoverRef}
          role={openMenu === 'render' ? 'dialog' : 'menu'}
          aria-label={
            openMenu === 'revision'
              ? 'Revision history'
              : openMenu === 'render'
                ? 'Render approval gate'
                : 'More edit workspace controls'
          }
          data-testid={`ew-topbar-popover-${openMenu}`}
          className="fixed right-3 top-[52px] w-[min(320px,calc(100vw-1.5rem))] p-3 rounded-[var(--radius-md,12px)] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-2xl z-[60] text-[12px] text-[var(--cc-text)]"
        >
          <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[var(--cc-border)]">
            <span className="font-semibold capitalize text-[12px]">
              {openMenu === 'revision' ? 'Revision History' : openMenu === 'render' ? 'Render Gate' : 'More Controls'}
            </span>
            <button
              type="button"
              aria-label="Close popover"
              onClick={() => setOpenMenu(null)}
              className="h-6 w-6 inline-flex items-center justify-center rounded-[var(--radius-xs,6px)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>

          {openMenu === 'revision' && (
            <div className="space-y-2">
              <div className="text-[11px] text-[var(--cc-muted)]">
                Active revision: <span className="font-mono text-[var(--cc-text)]">{revisionLabel}</span>. Restoring creates a new immutable revision.
              </div>
              {tlRevisions.length === 0 && sbRevisions.length === 0 ? (
                <p className="text-[11.5px] text-[var(--cc-muted)] py-2">
                  No timeline or storyboard revisions recorded yet.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto claude-scroll space-y-1">
                  {(tlRevisions.length > 0 ? tlRevisions : sbRevisions).map((rev: any) => (
                    <div
                      key={rev.id}
                      className="flex items-center justify-between gap-2 p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)]"
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] text-[var(--cc-text)]">
                          v{rev.revision_number} · {tlRevisions.length > 0 ? 'Timeline' : 'Storyboard'}
                        </div>
                        <div className="text-[10.5px] text-[var(--cc-muted)] truncate">
                          {rev.change_summary || String(rev.content_hash || rev.id).slice(0, 14)}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono text-[var(--cc-subtle)] shrink-0">
                        {rev.created_at ? new Date(rev.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {openMenu === 'render' && (
            <div className="space-y-2.5">
              <div className="text-[11px] text-[var(--cc-muted)]">
                Exact plan revision &amp; manifest hash approval gate. Production rendering remains disabled until release gates pass.
              </div>
              {renderBlockers.length > 0 ? (
                <ul className="space-y-1.5 text-[11px] text-[var(--cc-warn)]">
                  {renderBlockers.map((b, i) => (
                    <li key={i} className="p-1.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-warn)]/35 bg-[var(--cc-warn-bg)]">
                      {b}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-success)]/35 bg-[var(--cc-success-bg)] text-[11px] text-[var(--cc-success)]">
                  All preconditions passed for manifest {String(editController.sbData?.latestApproval?.manifest_hash || '').slice(0, 12)}.
                </div>
              )}
              <button
                type="button"
                disabled={!canRender || editController.busyAction !== null}
                onClick={() => {
                  const approvalId = editController.sbData?.latestApproval?.id;
                  const manifestId = editController.sbData?.latestApproval?.manifest_id;
                  if (approvalId && manifestId) {
                    void editController.executeApprovedEdit();
                    setOpenMenu(null);
                  }
                }}
                className="w-full h-9 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {canRender ? 'Execute Verified Render' : 'Render Blocked (See Preconditions)'}
              </button>
            </div>
          )}

          {openMenu === 'more' && (
            <div className="space-y-1.5">
              {isMobile && (
                <div className={`p-2 rounded-[var(--radius-xs,6px)] border flex items-center gap-2 text-[11.5px] ${badge.className}`}>
                  {badge.icon}
                  <span>Status: {badge.label}</span>
                </div>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => setOpenMenu('revision')}
                className="w-full min-h-[44px] px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center gap-2 text-left cursor-pointer hover:bg-[var(--cc-card-hover)]"
              >
                <GitBranch size={14} aria-hidden="true" />
                <span>Revision {revisionLabel}</span>
              </button>
              {isMobile && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    aria-disabled={!canUndo}
                    onClick={handleUndo}
                    className={`w-full min-h-[44px] px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 text-left ${canUndo ? 'cursor-pointer hover:bg-[var(--cc-card-hover)]' : 'opacity-50 cursor-not-allowed'}`}
                  >
                    <span className="inline-flex items-center gap-2"><Undo2 size={14} aria-hidden="true" />Undo</span>
                    <span className="text-[10px] text-[var(--cc-muted)] truncate max-w-[140px]">{canUndo ? 'Ready' : 'None'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-disabled={!canRedo}
                    onClick={handleRedo}
                    className={`w-full min-h-[44px] px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 text-left ${canRedo ? 'cursor-pointer hover:bg-[var(--cc-card-hover)]' : 'opacity-50 cursor-not-allowed'}`}
                  >
                    <span className="inline-flex items-center gap-2"><Redo2 size={14} aria-hidden="true" />Redo</span>
                    <span className="text-[10px] text-[var(--cc-muted)] truncate max-w-[140px]">{canRedo ? 'Ready' : 'None'}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                role="menuitem"
                aria-disabled="true"
                onClick={() => {}}
                className="w-full min-h-[44px] px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 text-left opacity-50 cursor-not-allowed"
              >
                <span className="inline-flex items-center gap-2"><Save size={14} aria-hidden="true" />Save</span>
                <span className="text-[10px] text-[var(--cc-muted)]">Auto-saved</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>,
    slotEl,
  );
};
