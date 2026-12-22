import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PanelRight } from 'lucide-react';
import type {
  AspectRatio,
  ComposerMode,
  FileDiffSummary,
  Message,
  Session,
  UserProfile,
  WorkspaceSelectionContext,
} from '../types';
import type { Composer } from '../components/Composer';
import type { GenerativeActionHandlers } from '../generative-ui/actions';
import type { CreateWorkspaceController } from '../components/workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../components/workspace/useEditWorkspace';
import type { StyleFoundryController } from '../components/foundry/useStyleFoundryController';
import {
  appendSessionEvent,
  contextToSelection,
  deriveQaStatusFromJob,
  isSelectionStale,
  selectionToContext,
  summarizeSelection,
  syncEditSessionFromController,
  updateEditSession,
  useEditSession,
} from './editSessionStore';
import {
  MOBILE_WORKSPACE_TABS,
  type EditDockTab,
  type EditLeftNavItem,
  type EditRightTab,
  type EditWorkspaceSelection,
  type MobileWorkspaceTab,
} from './types';
import { WorkspaceTopBarControls } from './WorkspaceTopBarControls';
import { WorkspaceLeftNav } from './WorkspaceLeftNav';
import { WorkspaceCenterView } from './WorkspaceCenterView';
import { WorkspaceDock } from './WorkspaceDock';
import { WorkspaceRightPanel } from './WorkspaceRightPanel';
import { WorkspaceComposerEmbed } from './WorkspaceComposerEmbed';
import { WorkspaceStatusBar } from './WorkspaceStatusBar';

export interface EditWorkspaceShellProps {
  session: Session;
  sessions: Session[];
  user: UserProfile;
  messages: Message[];
  editModeAuthorized: boolean;
  selectionContext: WorkspaceSelectionContext | null;
  onChangeSelectionContext: (ctx: WorkspaceSelectionContext | null) => void;
  composerProps: React.ComponentProps<typeof Composer>;
  createController?: CreateWorkspaceController;
  editController: EditWorkspaceController;
  reController?: StyleFoundryController;
  generativeActionHandlers?: GenerativeActionHandlers;
  onBackToChat: () => void;
  onSelectSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => Promise<void> | void;
  onArchiveSession?: (id: string) => Promise<void> | void;
  onDeleteSession?: (id: string) => Promise<void> | void;
  onNewProject?: () => void;
  onOpenSettings?: (tab?: 'general' | 'appearance' | 'connectors' | 'environments' | 'permissions' | 'usage' | 'billing' | 'api_keys') => void;
  onOpenDiff: (diff: FileDiffSummary) => void;
  onPermissionRespond: (id: string, status: 'allowed' | 'always_allowed' | 'denied') => void;
  onRetry?: () => void;
  onFeedback?: (messageId: string, feedback: 'up' | 'down' | null) => void;
  onTodoToggle?: (todoId: string) => void;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  onSyncSessionAspectRatio?: (ratio: AspectRatio) => void;
  onSwitchMode?: (mode: ComposerMode) => void;
  onRequestPrompt?: (prompt: string) => void;
  onPrefillComposer: (prompt: string) => void;
  onActionCompleted?: (title: string, detail: string, responseData?: any) => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

function useViewportWidth(): number {
  const [width, setWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1440));
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return width;
}

function formatBytes(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const EditWorkspaceShell: React.FC<EditWorkspaceShellProps> = ({
  session,
  sessions,
  user,
  messages,
  editModeAuthorized,
  selectionContext,
  onChangeSelectionContext,
  composerProps,
  createController,
  editController,
  reController,
  generativeActionHandlers,
  onBackToChat,
  onSelectSession,
  onRenameSession,
  onArchiveSession,
  onDeleteSession,
  onNewProject,
  onOpenSettings,
  onOpenDiff,
  onPermissionRespond,
  onRetry,
  onFeedback,
  onTodoToggle,
  onChangeAspectRatio,
  onSyncSessionAspectRatio,
  onSwitchMode,
  onRequestPrompt,
  onPrefillComposer,
  onActionCompleted,
  onToast,
}) => {
  const projectId = session.projectId || '';
  const editSession = useEditSession(projectId);
  const vw = useViewportWidth();
  const isWideDesktop = vw >= 1280;
  const isRightDrawerRange = vw >= 768 && vw < 1280;
  const isCompactNavRange = vw >= 768 && vw < 1024;
  const isMobile = vw < 768;

  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileWorkspaceTab>('workspace');
  const backButtonRef = useRef<HTMLButtonElement>(null);

  // Focus moved cleanly by WorkspaceTopBarControls once its portal mounts in TopBar

  // Derive real revision, job, QA, and save state from editController
  const activeRevisionNum =
    editController.activeTimelineRev?.revision_number ??
    editController.activeStoryboardRev?.revision_number ??
    null;
  const revisionLabel = activeRevisionNum ? `v${activeRevisionNum}` : 'v0';
  const activeRevisionId =
    editController.activeTimelineRev?.id || editController.activeStoryboardRev?.id || null;
  const latestJob = editController.latestJob;
  const processingStatus = latestJob
    ? String(latestJob.current_stage || latestJob.status || 'idle')
    : editController.busyAction
      ? editController.busyAction
      : 'idle';
  const qaStatus = deriveQaStatusFromJob(latestJob);
  const saveState = editController.busyAction ? 'saving' : 'saved';

  // Sync controller snapshots into single editSession store
  useEffect(() => {
    if (!projectId) return;
    syncEditSessionFromController(projectId, {
      timelineRevisionId: editController.activeTimelineRev?.id || null,
      previewRevisionId: latestJob?.id || null,
      editingPlanRevisionId: editController.activeStoryboardRev?.id || null,
      jobStatus: processingStatus,
      qaStatus,
      saveState,
      lastSavedAt: editController.activeTimelineRev?.created_at || editController.activeStoryboardRev?.created_at || null,
    });
  }, [
    projectId,
    editController.activeTimelineRev?.id,
    editController.activeTimelineRev?.created_at,
    editController.activeStoryboardRev?.id,
    editController.activeStoryboardRev?.created_at,
    latestJob?.id,
    processingStatus,
    qaStatus,
    saveState,
  ]);

  // Mirror external selectionContext -> editSession store so chat and workspace stay strictly unified
  const selection: EditWorkspaceSelection = useMemo(
    () =>
      contextToSelection(
        selectionContext,
        editSession?.selection.boundRevisionId || activeRevisionId,
        editController.lockedNodeIds || [],
      ),
    [selectionContext, editSession?.selection.boundRevisionId, activeRevisionId, editController.lockedNodeIds],
  );

  const staleSelection = isSelectionStale(selection, activeRevisionId);

  const handleChangeSelection = (next: EditWorkspaceSelection) => {
    if (projectId) {
      updateEditSession(projectId, (prev) => ({
        ...prev,
        selection: next,
      }));
    }
    onChangeSelectionContext(selectionToContext(next, editController.activeTimeline?.id));
  };

  // Throttled polling ONLY while a real edit job is active
  useEffect(() => {
    const activeStates = ['queued', 'validating', 'preparing', 'processing_nodes', 'composing', 'mastering', 'qa_checking', 'uploading'];
    const st = String(latestJob?.status || '').toLowerCase();
    if (!projectId || !activeStates.includes(st)) return;
    const timer = window.setInterval(() => {
      void editController.refresh();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [projectId, latestJob?.status, editController.refresh]);

  const activeLeftItem: EditLeftNavItem = editSession?.activeLeftItem || 'media';
  const activeDockTab: EditDockTab = editSession?.activeDockTab || 'timeline';
  const activeRightTab: EditRightTab = editSession?.activeRightTab || 'inspector';
  const leftNavCollapsed = Boolean(editSession?.leftNavCollapsed);
  const rightPanelCollapsed = Boolean(editSession?.rightPanelCollapsed);

  const navCounts = useMemo<Partial<Record<EditLeftNavItem, number>>>(() => {
    const media = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
    return {
      media: media.length,
      references: media.filter((m: any) => ['reference_video', 'reference_image', 'reference_audio'].includes(String(m.media_role || ''))).length,
      scenes: Array.isArray(editController.mediaData?.segments) ? editController.mediaData.segments.length : 0,
      storyboard: (editController.storyboardHierarchy?.sequences || []).reduce((acc: number, sq: any) => acc + (sq.scenes?.length || 0), 0),
      'editing-plan': (editController.briefs || []).length,
      styles: (editController.stylesList || []).length,
      exports: (editController.exportsData?.exports || []).length,
    };
  }, [editController]);

  const storageLabel =
    typeof user.storageUsedBytes === 'number' && typeof user.storageLimitBytes === 'number'
      ? `${formatBytes(user.storageUsedBytes)} / ${formatBytes(user.storageLimitBytes)}`
      : typeof user.storageUsedBytes === 'number'
        ? formatBytes(user.storageUsedBytes)
        : '—';

  const timelineAspect = editController.activeTimeline?.aspect_ratio as AspectRatio | undefined;
  const effectiveAspectRatio: AspectRatio = timelineAspect || session.aspectRatio || '9:16';

  // Mirror real timeline ratio changes (e.g. after Undo/Redo) back to app TopBar badge without silent writes
  useEffect(() => {
    if (!timelineAspect || !onSyncSessionAspectRatio) return;
    if (timelineAspect !== session.aspectRatio) {
      onSyncSessionAspectRatio(timelineAspect);
    }
  }, [timelineAspect, session.aspectRatio, onSyncSessionAspectRatio]);

  const composerEmbedProps = {
    messages,
    composerProps,
    aspectRatio: effectiveAspectRatio,
    durationSec: session.durationSec ?? 30,
    selectionContext,
    onChangeSelectionContext,
    onOpenDiff,
    onPermissionRespond,
    onRetry,
    onFeedback,
    onTodoToggle,
    onChangeAspectRatio,
    onSwitchMode,
    onRequestPrompt,
    onActionCompleted,
    createController,
    editController,
    reController,
    generativeActionHandlers,
    onShowInWorkspace: (target: EditLeftNavItem) => {
      if (projectId) {
        updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: target }), true);
      }
      if (isMobile) setMobileTab('workspace');
    },
  };

  return (
    <div
      role="region"
      aria-label="FRAMORA Edit Workspace"
      data-testid="edit-workspace-shell"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--cc-page)] text-[var(--cc-text)] overflow-hidden"
    >
      {/* Reduced Edit Workspace controls portaled into existing app TopBar slot */}
      <WorkspaceTopBarControls
        viewportWidth={vw}
        saveState={editSession?.saveState || saveState}
        saveError={editSession?.lastError}
        revisionLabel={revisionLabel}
        editController={editController}
        onBackToChat={onBackToChat}
        onRecordEvent={(evt) => projectId && appendSessionEvent(projectId, evt)}
        backButtonRef={backButtonRef}
      />

      {/* Drawer toggle button visible at 768–1279px */}
      {isRightDrawerRange && (
        <div className="shrink-0 flex items-center justify-end px-2.5 py-1 border-b border-[var(--cc-border)] bg-[var(--cc-page)]">
          <button
            type="button"
            data-testid="ew-right-drawer-toggle"
            aria-expanded={rightDrawerOpen}
            onClick={() => setRightDrawerOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11.5px] font-medium hover:border-[var(--cc-border-strong)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)]"
          >
            <PanelRight size={13} className="text-[var(--cc-accent)]" aria-hidden="true" />
            <span>{rightDrawerOpen ? 'Hide Inspector & Composer' : 'Inspector & Composer'}</span>
          </button>
        </div>
      )}

      {/* Main Split Area */}
      {isMobile ? (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-2 gap-2">
          {mobileTab === 'workspace' && (
            <div className="flex-1 min-h-0 flex flex-col gap-2 overflow-hidden">
              <WorkspaceLeftNav
                compactMode
                activeItem={activeLeftItem}
                collapsed={false}
                counts={navCounts}
                onSelectItem={(item) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: item }), true)
                }
                onToggleCollapse={() => {}}
              />
              <WorkspaceCenterView
                projectId={projectId}
                aspectRatio={effectiveAspectRatio}
                activeItem={activeLeftItem}
                editController={editController}
                editModeAuthorized={editModeAuthorized}
                selection={selection}
                isStaleSelection={staleSelection}
                playheadSec={editSession?.playheadSec || 0}
                onSeek={(sec) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, playheadSec: sec }))
                }
                onSelectItem={(item) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: item }), true)
                }
                onSendPromptToComposer={(prompt) => {
                  onPrefillComposer(prompt);
                  setMobileTab('composer');
                }}
                onChangeSelection={handleChangeSelection}
                onRecordEvent={(evt) => projectId && appendSessionEvent(projectId, evt)}
                onToast={onToast}
              />
            </div>
          )}

          {mobileTab === 'timeline' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden [&>section]:flex-1 [&>section]:h-auto">
              <WorkspaceDock
                projectId={projectId}
                editModeAuthorized={editModeAuthorized}
                activeTab={activeDockTab}
                onSelectTab={(tab) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeDockTab: tab }), true)
                }
                aspectRatio={effectiveAspectRatio}
                durationSec={session.durationSec ?? 30}
                editController={editController}
                selection={selection}
                playheadSec={editSession?.playheadSec || 0}
                onSeek={(sec) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, playheadSec: sec }))
                }
                onChangeSelection={handleChangeSelection}
                onRatioCommitted={onSyncSessionAspectRatio}
                onOpenCenterItem={(item) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: item }), true)
                }
                onRecordEvent={(evt) => projectId && appendSessionEvent(projectId, evt)}
                onToast={onToast}
              />
            </div>
          )}

          {mobileTab === 'inspector' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden rounded-[var(--radius-md,12px)] border border-[var(--cc-border)]">
              <WorkspaceRightPanel
                activeTab={activeRightTab}
                collapsed={false}
                onToggleCollapse={() => {}}
                onSelectTab={(tab) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeRightTab: tab }), true)
                }
                selection={selection}
                qaStatus={qaStatus}
                editController={editController}
                onPrefillComposer={(prompt) => {
                  onPrefillComposer(prompt);
                  setMobileTab('composer');
                }}
                composerEmbedProps={composerEmbedProps}
              />
            </div>
          )}

          {mobileTab === 'composer' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden rounded-[var(--radius-md,12px)] border border-[var(--cc-border)]">
              <WorkspaceComposerEmbed {...composerEmbedProps} />
            </div>
          )}

          {/* Mobile bottom switcher (<768px) */}
          <div
            role="tablist"
            aria-label="Mobile workspace switcher"
            data-testid="ew-mobile-switcher"
            className="shrink-0 grid grid-cols-4 gap-1 p-1 rounded-[var(--radius-control,10px)] border border-[var(--cc-border)] bg-[var(--cc-sidebar)]"
          >
            {MOBILE_WORKSPACE_TABS.map((t) => {
              const active = mobileTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`ew-mobile-tab-${t.id}`}
                  onClick={() => setMobileTab(t.id)}
                  className={`h-9 rounded-[var(--radius-xs,6px)] text-[11.5px] font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                    active
                      ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/55'
                      : 'text-[var(--cc-muted)] border border-transparent'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex overflow-hidden relative">
          {/* 2. Left Navigation (vertical >=1024px, compact strip 768–1023px) */}
          {!isCompactNavRange && (
            <WorkspaceLeftNav
              activeItem={activeLeftItem}
              collapsed={leftNavCollapsed}
              counts={navCounts}
              onSelectItem={(item) =>
                projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: item }), true)
              }
              onToggleCollapse={() =>
                projectId &&
                updateEditSession(projectId, (prev) => ({ ...prev, leftNavCollapsed: !prev.leftNavCollapsed }), true)
              }
            />
          )}

          {/* 3. Center Workspace + 4. Bottom Dock (same width as center only!) */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
            {isCompactNavRange && (
              <WorkspaceLeftNav
                compactMode
                activeItem={activeLeftItem}
                collapsed={false}
                counts={navCounts}
                onSelectItem={(item) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: item }), true)
                }
                onToggleCollapse={() => {}}
              />
            )}
            <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2 p-2 overflow-hidden">
              <WorkspaceCenterView
                projectId={projectId}
                aspectRatio={effectiveAspectRatio}
                activeItem={activeLeftItem}
                editController={editController}
                editModeAuthorized={editModeAuthorized}
                selection={selection}
                isStaleSelection={staleSelection}
                playheadSec={editSession?.playheadSec || 0}
                onSeek={(sec) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, playheadSec: sec }))
                }
                onSelectItem={(item) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: item }), true)
                }
                onSendPromptToComposer={(prompt) => {
                  onPrefillComposer(prompt);
                  if (isRightDrawerRange) setRightDrawerOpen(true);
                }}
                onChangeSelection={handleChangeSelection}
                onRecordEvent={(evt) => projectId && appendSessionEvent(projectId, evt)}
                onToast={onToast}
              />

              <WorkspaceDock
                projectId={projectId}
                editModeAuthorized={editModeAuthorized}
                activeTab={activeDockTab}
                onSelectTab={(tab) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeDockTab: tab }), true)
                }
                aspectRatio={effectiveAspectRatio}
                durationSec={session.durationSec ?? 30}
                editController={editController}
                selection={selection}
                playheadSec={editSession?.playheadSec || 0}
                onSeek={(sec) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, playheadSec: sec }))
                }
                onChangeSelection={handleChangeSelection}
                onRatioCommitted={onSyncSessionAspectRatio}
                onOpenCenterItem={(item) =>
                  projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeLeftItem: item }), true)
                }
                onRecordEvent={(evt) => projectId && appendSessionEvent(projectId, evt)}
                onToast={onToast}
              />
            </div>
          </div>

          {/* 5. Right Area (docked >=1280px; toggleable drawer 768–1279px) */}
          {isWideDesktop && (
            <WorkspaceRightPanel
              activeTab={activeRightTab}
              collapsed={rightPanelCollapsed}
              onToggleCollapse={() =>
                projectId &&
                updateEditSession(projectId, (prev) => ({ ...prev, rightPanelCollapsed: !prev.rightPanelCollapsed }), true)
              }
              onSelectTab={(tab) =>
                projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeRightTab: tab }), true)
              }
              selection={selection}
              qaStatus={qaStatus}
              editController={editController}
              onPrefillComposer={onPrefillComposer}
              composerEmbedProps={composerEmbedProps}
            />
          )}

          {isRightDrawerRange && rightDrawerOpen && (
            <WorkspaceRightPanel
              isDrawer
              activeTab={activeRightTab}
              collapsed={false}
              onCloseDrawer={() => setRightDrawerOpen(false)}
              onToggleCollapse={() => setRightDrawerOpen(false)}
              onSelectTab={(tab) =>
                projectId && updateEditSession(projectId, (prev) => ({ ...prev, activeRightTab: tab }), true)
              }
              selection={selection}
              qaStatus={qaStatus}
              editController={editController}
              onPrefillComposer={onPrefillComposer}
              composerEmbedProps={composerEmbedProps}
            />
          )}
        </div>
      )}

      {/* 6. Full-Width Bottom Status Bar */}
      <WorkspaceStatusBar
        saveState={editSession?.saveState || saveState}
        lastSavedAt={editSession?.lastSavedAt || null}
        selectionSummary={summarizeSelection(selection)}
        revisionLabel={revisionLabel}
        processingStatus={processingStatus}
        qaStatus={qaStatus}
        storageLabel={storageLabel}
        notificationsCount={editSession?.sessionEvents.length || 0}
      />
    </div>
  );
};
