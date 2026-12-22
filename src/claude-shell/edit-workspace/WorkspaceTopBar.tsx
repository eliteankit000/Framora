import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Coins,
  FolderOpen,
  GitBranch,
  HelpCircle,
  Loader2,
  Play,
  Redo2,
  Save,
  Scissors,
  Trash2,
  Undo2,
  User,
  X,
} from 'lucide-react';
import { FramoraLogo } from '../components/Logo';
import type { Session, UserProfile } from '../types';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import { api, workspaceApi } from '../../lib/api';
import { EditWorkspaceToggle } from './EditWorkspaceToggle';
import type { EditSaveState, SessionEventItem } from './types';

export interface WorkspaceTopBarProps {
  session: Session;
  sessions: Session[];
  user: UserProfile;
  saveState: EditSaveState;
  saveError?: string | null;
  revisionLabel: string;
  editController: EditWorkspaceController;
  sessionEvents: SessionEventItem[];
  onBackToChat: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => Promise<void> | void;
  onArchiveSession?: (id: string) => Promise<void> | void;
  onDeleteSession?: (id: string) => Promise<void> | void;
  onNewProject?: () => void;
  onOpenSettings?: (tab?: 'general' | 'appearance' | 'connectors' | 'environments' | 'permissions' | 'usage' | 'billing' | 'api_keys') => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
  onRecordEvent?: (evt: Omit<SessionEventItem, 'id' | 'ts'>) => void;
  backButtonRef?: React.Ref<HTMLButtonElement>;
}

type OpenMenu = 'project' | 'revision' | 'render' | 'credits' | 'notifications' | 'help' | null;

function saveBadgeConfig(saveState: EditSaveState): {
  label: string;
  className: string;
  icon: React.ReactNode;
} {
  switch (saveState) {
    case 'saving':
      return {
        label: 'Saving',
        className: 'border-[var(--cc-info)]/40 bg-[var(--cc-info-bg)] text-[var(--cc-info)]',
        icon: <Loader2 size={11} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />,
      };
    case 'unsaved':
      return {
        label: 'Unsaved changes',
        className: 'border-[var(--cc-warn)]/40 bg-[var(--cc-warn-bg)] text-[var(--cc-warn)]',
        icon: <AlertCircle size={11} aria-hidden="true" />,
      };
    case 'failed':
      return {
        label: 'Save failed',
        className: 'border-[var(--cc-danger)]/40 bg-[var(--cc-danger-bg)] text-[var(--cc-danger)]',
        icon: <AlertCircle size={11} aria-hidden="true" />,
      };
    case 'saved':
    default:
      return {
        label: 'Saved',
        className: 'border-[var(--cc-success)]/35 bg-[var(--cc-success-bg)] text-[var(--cc-success)]',
        icon: <CheckCircle2 size={11} aria-hidden="true" />,
      };
  }
}

export const WorkspaceTopBar: React.FC<WorkspaceTopBarProps> = ({
  session,
  sessions,
  user,
  saveState,
  saveError,
  revisionLabel,
  editController,
  sessionEvents,
  onBackToChat,
  onSelectSession,
  onRenameSession,
  onArchiveSession,
  onDeleteSession,
  onNewProject,
  onOpenSettings,
  onToast,
  onRecordEvent,
  backButtonRef,
}) => {
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);
  const [renameDraft, setRenameDraft] = useState(session.projectTitle || session.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busyMenuAction, setBusyMenuAction] = useState<string | null>(null);
  const [creditsSnapshot, setCreditsSnapshot] = useState<{
    loading: boolean;
    error: string | null;
    data: any;
  }>({ loading: false, error: null, data: null });
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setRenameDraft(session.projectTitle || session.title);
  }, [session.projectTitle, session.title]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
        setConfirmDelete(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && openMenu) {
        e.stopPropagation();
        setOpenMenu(null);
        setConfirmDelete(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openMenu]);

  useEffect(() => {
    if (openMenu !== 'credits') return;
    let cancelled = false;
    setCreditsSnapshot((prev) => ({ ...prev, loading: true, error: null }));
    api
      .get<any>('/api/dashboard')
      .then((data) => {
        if (!cancelled) setCreditsSnapshot({ loading: false, error: null, data });
      })
      .catch((err) => {
        if (!cancelled) {
          setCreditsSnapshot({
            loading: false,
            error: err?.message || 'Unable to load usage balance',
            data: null,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [openMenu]);

  const toggleMenu = (next: OpenMenu) => {
    setConfirmDelete(false);
    setOpenMenu((prev) => (prev === next ? null : next));
  };

  const badge = saveBadgeConfig(saveState);
  const projectId = session.projectId || '';
  const hasTimeline = Boolean(editController.activeTimeline?.id);
  const tlRevisions: any[] = Array.isArray(editController.tlData?.revisions)
    ? editController.tlData.revisions
    : [];
  const sbRevisions: any[] = Array.isArray(editController.sbData?.revisions)
    ? editController.sbData.revisions
    : [];

  const activeRevNumber = editController.activeTimelineRev?.revision_number ?? 1;
  const canUndo = Boolean(hasTimeline && tlRevisions.length > 1 && activeRevNumber > 1 && !editController.busyAction);
  const canRedo = Boolean(
    hasTimeline &&
      tlRevisions.length > 1 &&
      tlRevisions.some((r) => Number(r.revision_number) > Number(activeRevNumber)) &&
      !editController.busyAction,
  );

  // Real Render Preconditions Gate
  const renderBlockers: string[] = [];
  const workerEnabled = Boolean(editController.workerStatus?.workerEnabled);
  const cloudConfigured = Boolean(editController.capabilities?.providers?.cloudRenderConfigured);
  const ffmpegAvailable = Boolean(editController.capabilities?.providers?.ffmpegAvailable);
  const hasApprovedManifest = Boolean(editController.sbData?.latestApproval?.id);
  const mediaList = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
  const missingRightsCount = mediaList.filter((m: any) => !m.rights_confirmed).length;

  if (!cloudConfigured && !workerEnabled) {
    renderBlockers.push('Cloud render worker is not configured (CLOUD_RENDER_WORKER_CONFIGURED=false); local fallback is disabled.');
  }
  if (!ffmpegAvailable) renderBlockers.push('FFmpeg binary is not available on the worker host.');
  if (!hasApprovedManifest) renderBlockers.push('No approved storyboard revision and manifest hash locked yet.');
  if (mediaList.length === 0) renderBlockers.push('No project media assets uploaded.');
  if (missingRightsCount > 0) renderBlockers.push(`${missingRightsCount} asset(s) missing usage-rights confirmation.`);
  const canRender = renderBlockers.length === 0;

  const projectSessions = sessions.filter((s) => Boolean(s.projectId));

  const btnBase =
    'inline-flex items-center gap-1 h-7 px-2 rounded-[var(--radius-xs,6px)] border text-[11.5px] font-medium whitespace-nowrap transition-colors motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] disabled:opacity-45 disabled:cursor-not-allowed';
  const btnIdle = 'border-transparent text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] hover:border-[var(--cc-border)]';
  const btnOpen = 'border-[var(--cc-accent)]/55 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]';

  const handleDuplicate = async () => {
    if (!projectId) return;
    setBusyMenuAction('dup');
    try {
      await api.post(`/api/projects/${encodeURIComponent(projectId)}/duplicate`, {});
      onToast?.('Project duplicated', 'Reload projects list to open the duplicated copy.', 'success');
      onRecordEvent?.({ kind: 'success', source: 'Project', title: 'Project duplicated' });
      setOpenMenu(null);
    } catch (err: any) {
      onToast?.('Duplicate failed', err?.message || 'Unable to duplicate project', 'error');
    } finally {
      setBusyMenuAction(null);
    }
  };

  const handleArchiveToggle = async (archived: boolean) => {
    if (!projectId) return;
    setBusyMenuAction('arch');
    try {
      if (archived && onArchiveSession) {
        await onArchiveSession(session.id);
      } else {
        await workspaceApi.archiveProject(projectId, archived);
      }
      onToast?.(archived ? 'Project archived' : 'Project restored', undefined, 'info');
      onRecordEvent?.({ kind: 'info', source: 'Project', title: archived ? 'Project archived' : 'Project restored' });
      setOpenMenu(null);
    } catch (err: any) {
      onToast?.('Action failed', err?.message || 'Unable to update archive state', 'error');
    } finally {
      setBusyMenuAction(null);
    }
  };

  const handleDeleteConfirmed = async () => {
    if (!onDeleteSession) return;
    setBusyMenuAction('del');
    try {
      await onDeleteSession(session.id);
      setOpenMenu(null);
      setConfirmDelete(false);
    } catch (err: any) {
      onToast?.('Delete failed', err?.message || 'Unable to delete project', 'error');
    } finally {
      setBusyMenuAction(null);
    }
  };

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label="Global Project Controls"
      data-testid="edit-workspace-topbar"
      className="relative shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 border-b border-[var(--cc-border)] bg-[var(--cc-sidebar)] overflow-hidden"
    >
      {/* Logo + Save Badge */}
      <div className="flex items-center gap-2 shrink-0 pr-1.5 border-r border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
        <FramoraLogo size={20} showText={false} animate={false} />
        <span
          data-testid="ew-save-badge"
          title={saveError ? `Save failed: ${saveError}` : `State: ${badge.label}`}
          className={`inline-flex items-center gap-1 h-5 px-2 rounded-full border text-[10.5px] font-medium whitespace-nowrap ${badge.className}`}
        >
          {badge.icon}
          <span>{badge.label}</span>
        </span>
      </div>

      {/* Authoritative 11 buttons in order: Project, Edit Mode, Revision, Undo, Redo, Save, Render, Credits, Notifications, Help, Profile */}
      <div className="flex items-center gap-0.5 flex-1 min-w-0 overflow-x-auto claude-scroll">
        {/* 1. Project */}
        <div className="relative shrink-0">
          <button
            type="button"
            data-testid="ew-top-project"
            aria-expanded={openMenu === 'project'}
            aria-haspopup="menu"
            onClick={() => toggleMenu('project')}
            className={`${btnBase} ${openMenu === 'project' ? btnOpen : btnIdle}`}
          >
            <FolderOpen size={12.5} aria-hidden="true" />
            <span>Project</span>
          </button>
        </div>

        {/* 2. Edit Mode */}
        <button
          type="button"
          data-testid="ew-top-edit-mode"
          onClick={onBackToChat}
          title="Edit Mode active — click to return to Edit Mode chat"
          className={`${btnBase} shrink-0 border-[var(--cc-accent)]/40 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/20`}
        >
          <Scissors size={12.5} className="text-[var(--cc-accent)]" aria-hidden="true" />
          <span>Edit Mode</span>
        </button>

        {/* 3. Revision */}
        <button
          type="button"
          data-testid="ew-top-revision"
          aria-expanded={openMenu === 'revision'}
          aria-haspopup="menu"
          onClick={() => toggleMenu('revision')}
          className={`${btnBase} shrink-0 ${openMenu === 'revision' ? btnOpen : btnIdle}`}
        >
          <GitBranch size={12.5} aria-hidden="true" />
          <span>Revision {revisionLabel}</span>
        </button>

        {/* 4. Undo */}
        <button
          type="button"
          data-testid="ew-top-undo"
          disabled={!canUndo}
          title={
            !hasTimeline
              ? 'No timeline revision yet to undo'
              : canUndo
                ? `Undo timeline revision v${activeRevNumber}`
                : 'No earlier timeline revision available to undo'
          }
          onClick={() => {
            void editController.undoTimeline().then(() =>
              onRecordEvent?.({ kind: 'info', source: 'History', title: `Undid timeline revision v${activeRevNumber}` }),
            );
          }}
          className={`${btnBase} shrink-0 ${btnIdle}`}
        >
          <Undo2 size={12.5} aria-hidden="true" />
          <span>Undo</span>
        </button>

        {/* 5. Redo */}
        <button
          type="button"
          data-testid="ew-top-redo"
          disabled={!canRedo}
          title={
            !hasTimeline
              ? 'No timeline revision yet to redo'
              : canRedo
                ? 'Redo next timeline revision'
                : 'No undone timeline revision available to redo'
          }
          onClick={() => {
            void editController.redoTimeline().then(() =>
              onRecordEvent?.({ kind: 'info', source: 'History', title: 'Redid timeline revision' }),
            );
          }}
          className={`${btnBase} shrink-0 ${btnIdle}`}
        >
          <Redo2 size={12.5} aria-hidden="true" />
          <span>Redo</span>
        </button>

        {/* 6. Save (honestly disabled — no named checkpoint API yet) */}
        <button
          type="button"
          data-testid="ew-top-save"
          disabled
          title="Dedicated named checkpoint save API is not built yet; committed edits save automatically as immutable revisions."
          className={`${btnBase} shrink-0 ${btnIdle}`}
        >
          <Save size={12.5} aria-hidden="true" />
          <span>Save</span>
        </button>

        {/* 7. Render (opens gate popover; execution stays disabled when blocked) */}
        <button
          type="button"
          data-testid="ew-top-render"
          aria-expanded={openMenu === 'render'}
          aria-haspopup="dialog"
          onClick={() => toggleMenu('render')}
          title={
            canRender
              ? 'Open render approval gate'
              : `Render blocked: ${renderBlockers[0]}`
          }
          className={`${btnBase} shrink-0 ${
            canRender
              ? openMenu === 'render'
                ? btnOpen
                : 'border-[var(--cc-accent)]/50 bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25'
              : openMenu === 'render'
                ? btnOpen
                : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
          }`}
        >
          <Play size={12} aria-hidden="true" />
          <span>Render</span>
        </button>

        {/* 8. Credits */}
        <button
          type="button"
          data-testid="ew-top-credits"
          aria-expanded={openMenu === 'credits'}
          aria-haspopup="dialog"
          onClick={() => toggleMenu('credits')}
          title="View usage balance and billing status (commercial billing disabled)"
          className={`${btnBase} shrink-0 ${openMenu === 'credits' ? btnOpen : btnIdle}`}
        >
          <Coins size={12.5} aria-hidden="true" />
          <span>Credits</span>
        </button>

        {/* 9. Notifications */}
        <button
          type="button"
          data-testid="ew-top-notifications"
          aria-expanded={openMenu === 'notifications'}
          aria-haspopup="dialog"
          onClick={() => toggleMenu('notifications')}
          title="In-app session events (persistent notification API not built yet)"
          className={`${btnBase} shrink-0 ${openMenu === 'notifications' ? btnOpen : btnIdle}`}
        >
          <Bell size={12.5} aria-hidden="true" />
          <span>Notifications</span>
          {sessionEvents.length > 0 && (
            <span className="ml-0.5 px-1 rounded-full bg-[var(--cc-accent)] text-white text-[9.5px] font-mono leading-4">
              {sessionEvents.length}
            </span>
          )}
        </button>

        {/* 10. Help */}
        <button
          type="button"
          data-testid="ew-top-help"
          aria-expanded={openMenu === 'help'}
          aria-haspopup="dialog"
          onClick={() => toggleMenu('help')}
          title="Help and keyboard navigation map"
          className={`${btnBase} shrink-0 ${openMenu === 'help' ? btnOpen : btnIdle}`}
        >
          <HelpCircle size={12.5} aria-hidden="true" />
          <span>Help</span>
        </button>

        {/* 11. Profile (reuses existing SettingsModal) */}
        <button
          type="button"
          data-testid="ew-top-profile"
          onClick={() => onOpenSettings?.('general')}
          title={`Account settings (${user.name || user.email})`}
          className={`${btnBase} shrink-0 ${btnIdle}`}
        >
          <User size={12.5} aria-hidden="true" />
          <span>Profile</span>
        </button>
      </div>

      {/* Explicit return toggle on right edge */}
      <div className="shrink-0 pl-1.5 border-l border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
        <EditWorkspaceToggle
          isWorkspaceOpen={true}
          onToggle={onBackToChat}
          buttonRef={backButtonRef}
        />
      </div>

      {/* Popover / Dialog Overlays anchored safely inside fixed layer */}
      {openMenu && (
        <div
          role={openMenu === 'project' || openMenu === 'revision' ? 'menu' : 'dialog'}
          aria-label={`${openMenu} details`}
          data-testid={`ew-popover-${openMenu}`}
          className="fixed top-24 right-4 z-[var(--z-popover,50)] w-[min(360px,calc(100vw-2rem))] rounded-[var(--radius-md,12px)] border border-[var(--cc-border-strong)] bg-[var(--cc-card)] shadow-2xl p-3 text-[12px] text-[var(--cc-text)]"
        >
          <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-[var(--cc-border)]">
            <span className="font-semibold capitalize">{openMenu}</span>
            <button
              type="button"
              onClick={() => {
                setOpenMenu(null);
                setConfirmDelete(false);
              }}
              aria-label={`Close ${openMenu} panel`}
              className="p-1 rounded-[var(--radius-xs,6px)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:bg-[var(--cc-card-hover)] cursor-pointer"
            >
              <X size={13} aria-hidden="true" />
            </button>
          </div>

          {openMenu === 'project' && (
            <div className="space-y-2.5">
              <div>
                <label htmlFor="ew-rename-input" className="block text-[10.5px] font-mono uppercase text-[var(--cc-muted)] mb-1">
                  Rename Project
                </label>
                <div className="flex gap-1.5">
                  <input
                    id="ew-rename-input"
                    type="text"
                    value={renameDraft}
                    onChange={(e) => setRenameDraft(e.target.value)}
                    className="flex-1 h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-input)] text-[12px] text-[var(--cc-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
                  />
                  <button
                    type="button"
                    disabled={!renameDraft.trim()}
                    onClick={() => {
                      void onRenameSession(session.id, renameDraft.trim());
                      setOpenMenu(null);
                    }}
                    className="h-8 px-2.5 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-45"
                  >
                    Rename
                  </button>
                </div>
              </div>

              {projectSessions.length > 0 && (
                <div>
                  <div className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)] mb-1">Switch Project</div>
                  <div className="max-h-36 overflow-y-auto claude-scroll space-y-0.5">
                    {projectSessions.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          onSelectSession(p.id);
                          setOpenMenu(null);
                        }}
                        className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[var(--radius-xs,6px)] hover:bg-[var(--cc-card-hover)] text-left cursor-pointer"
                      >
                        <span className="truncate">{p.projectTitle || p.title}</span>
                        {p.projectId === session.projectId && <Check size={12} className="text-[var(--cc-accent)] shrink-0" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[var(--cc-border)]">
                <button
                  type="button"
                  disabled={!projectId || busyMenuAction !== null}
                  onClick={() => void handleDuplicate()}
                  className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] hover:bg-[var(--cc-card-hover)] text-[11.5px] cursor-pointer disabled:opacity-45"
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  disabled={!projectId || busyMenuAction !== null}
                  onClick={() => void handleArchiveToggle(!session.isArchived)}
                  className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] hover:bg-[var(--cc-card-hover)] text-[11.5px] cursor-pointer disabled:opacity-45"
                >
                  {session.isArchived ? 'Restore' : 'Archive'}
                </button>
                {onNewProject && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      onNewProject();
                    }}
                    className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] hover:bg-[var(--cc-card-hover)] text-[11.5px] text-[var(--cc-accent)] cursor-pointer"
                  >
                    New project
                  </button>
                )}
                <button
                  type="button"
                  disabled={!onDeleteSession}
                  onClick={() => setConfirmDelete((v) => !v)}
                  className="h-8 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-danger)]/40 text-[var(--cc-danger)] hover:bg-[var(--cc-danger-bg)] text-[11.5px] inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45"
                >
                  <Trash2 size={11.5} aria-hidden="true" />
                  <span>Delete</span>
                </button>
              </div>

              {confirmDelete && (
                <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-danger)]/40 bg-[var(--cc-danger-bg)] space-y-2">
                  <p className="text-[11px] text-[var(--cc-danger)]">
                    Permanently delete this project? This action cannot be undone.
                  </p>
                  <div className="flex gap-1.5 justify-end">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="h-7 px-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] text-[11px] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busyMenuAction === 'del'}
                      onClick={() => void handleDeleteConfirmed()}
                      className="h-7 px-2 rounded-[var(--radius-xs,6px)] bg-[var(--cc-danger)] text-white text-[11px] font-medium cursor-pointer disabled:opacity-45"
                    >
                      Confirm delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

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
                Exact plan revision & manifest hash approval gate. Production rendering remains disabled until release gates pass.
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
                className="w-full h-8 rounded-[var(--radius-xs,6px)] bg-[var(--cc-accent)] text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {canRender ? 'Execute Verified Render' : 'Render Blocked (See Preconditions)'}
              </button>
            </div>
          )}

          {openMenu === 'credits' && (
            <div className="space-y-2">
              {creditsSnapshot.loading ? (
                <div className="text-[11.5px] text-[var(--cc-muted)] py-2">Loading real usage snapshot…</div>
              ) : creditsSnapshot.error ? (
                <div className="text-[11.5px] text-[var(--cc-danger)] py-1">{creditsSnapshot.error}</div>
              ) : (
                <div className="space-y-1.5 text-[11.5px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--cc-muted)]">Plan</span>
                    <span className="font-mono">{user.plan}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--cc-muted)]">Renders Used</span>
                    <span className="font-mono">
                      {creditsSnapshot.data?.usage?.rendersUsed ?? user.rendersUsed ?? 0}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--cc-muted)]">Credit Balance</span>
                    <span className="font-mono">
                      {creditsSnapshot.data?.credits?.balance ?? 'Unavailable'}
                    </span>
                  </div>
                  <div className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-warn)]/35 bg-[var(--cc-warn-bg)] text-[10.5px] text-[var(--cc-warn)]">
                    Estimate only — commercial billing schedule is currently disabled (`BILLING_COMMERCIAL_CONFIGURED=false`).
                  </div>
                </div>
              )}
            </div>
          )}

          {openMenu === 'notifications' && (
            <div className="space-y-2">
              <div className="text-[10.5px] text-[var(--cc-muted)]">
                Session events only — persistent server notifications API is not built yet.
              </div>
              {sessionEvents.length === 0 ? (
                <p className="text-[11.5px] text-[var(--cc-muted)] py-2">No events recorded in this session yet.</p>
              ) : (
                <ul className="max-h-56 overflow-y-auto claude-scroll space-y-1.5">
                  {sessionEvents.map((ev) => (
                    <li
                      key={ev.id}
                      className="p-2 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[11.5px]">{ev.title}</span>
                        <span className="text-[9.5px] font-mono text-[var(--cc-subtle)]">{ev.source}</span>
                      </div>
                      {ev.detail && <div className="text-[10.5px] text-[var(--cc-muted)] mt-0.5">{ev.detail}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {openMenu === 'help' && (
            <div className="space-y-2 text-[11.5px]">
              <p className="text-[var(--cc-muted)]">
                Edit Mode is conversational. Use the Timeline to select, inspect, navigate, and target — ask Composer Chat to perform edits.
              </p>
              <div className="space-y-1 font-mono text-[10.5px]">
                <div className="flex justify-between"><span>Arrows (in Timeline)</span><span className="text-[var(--cc-muted)]">Move clip focus</span></div>
                <div className="flex justify-between"><span>Shift + Arrows</span><span className="text-[var(--cc-muted)]">Extend selection</span></div>
                <div className="flex justify-between"><span>Escape</span><span className="text-[var(--cc-muted)]">Clear selection / close menu</span></div>
                <div className="flex justify-between"><span>Cmd/Ctrl + K</span><span className="text-[var(--cc-muted)]">New chat home</span></div>
                <div className="flex justify-between"><span>Cmd/Ctrl + B</span><span className="text-[var(--cc-muted)]">Toggle app sidebar</span></div>
                <div className="flex justify-between"><span>Workspace Toggle</span><span className="text-[var(--cc-muted)]">No shortcut assigned</span></div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
