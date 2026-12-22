import { useSyncExternalStore } from 'react';
import type { WorkspaceSelectionContext } from '../types';
import {
  EMPTY_SELECTION,
  type EditDockTab,
  type EditLeftNavItem,
  type EditQaStatus,
  type EditRightTab,
  type EditSaveState,
  type EditSessionState,
  type EditWorkspaceSelection,
  type EditWorkspaceViewMode,
  type SessionEventItem,
} from './types';

const VIEW_PREF_PREFIX = 'framora.editWorkspace.view.';
const LAYOUT_PREF_PREFIX = 'framora.editWorkspace.layout.';
const GLOBAL_LAYOUT_KEY = 'framora.editWorkspace.globalLayout';

interface StoredLayoutPrefs {
  leftNavCollapsed?: boolean;
  rightPanelCollapsed?: boolean;
  activeLeftItem?: EditLeftNavItem;
  activeDockTab?: EditDockTab;
  activeRightTab?: EditRightTab;
}

function safeReadStorage(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteStorage(key: string, value: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore storage quota/privacy failures
  }
}

export function readStoredWorkspaceView(projectId: string | null | undefined): EditWorkspaceViewMode {
  if (!projectId) return 'chat';
  return safeReadStorage(`${VIEW_PREF_PREFIX}${projectId}`) === 'workspace' ? 'workspace' : 'chat';
}

export function writeStoredWorkspaceView(projectId: string, view: EditWorkspaceViewMode): void {
  safeWriteStorage(`${VIEW_PREF_PREFIX}${projectId}`, view);
}

function readLayoutPrefs(projectId: string): StoredLayoutPrefs {
  const rawGlobal = safeReadStorage(GLOBAL_LAYOUT_KEY);
  const rawProject = safeReadStorage(`${LAYOUT_PREF_PREFIX}${projectId}`);
  let globalPrefs: StoredLayoutPrefs = {};
  let projectPrefs: StoredLayoutPrefs = {};
  try {
    if (rawGlobal) globalPrefs = JSON.parse(rawGlobal) as StoredLayoutPrefs;
  } catch {
    // ignore corrupt JSON
  }
  try {
    if (rawProject) projectPrefs = JSON.parse(rawProject) as StoredLayoutPrefs;
  } catch {
    // ignore corrupt JSON
  }
  return { ...globalPrefs, ...projectPrefs };
}

function persistLayoutPrefs(projectId: string, state: EditSessionState): void {
  const projectPrefs: StoredLayoutPrefs = {
    activeLeftItem: state.activeLeftItem,
    activeDockTab: state.activeDockTab,
    activeRightTab: state.activeRightTab,
  };
  const globalPrefs: StoredLayoutPrefs = {
    leftNavCollapsed: state.leftNavCollapsed,
    rightPanelCollapsed: state.rightPanelCollapsed,
  };
  safeWriteStorage(`${LAYOUT_PREF_PREFIX}${projectId}`, JSON.stringify(projectPrefs));
  safeWriteStorage(GLOBAL_LAYOUT_KEY, JSON.stringify(globalPrefs));
}

function createInitialSession(projectId: string): EditSessionState {
  const prefs = readLayoutPrefs(projectId);
  return {
    projectId,
    viewMode: readStoredWorkspaceView(projectId),
    timelineRevisionId: null,
    previewRevisionId: null,
    editingPlanRevisionId: null,
    selection: { ...EMPTY_SELECTION },
    playheadSec: 0,
    activeLeftItem: prefs.activeLeftItem || 'media',
    activeDockTab: prefs.activeDockTab || 'timeline',
    activeRightTab: prefs.activeRightTab || 'inspector',
    leftNavCollapsed: Boolean(prefs.leftNavCollapsed),
    rightPanelCollapsed: Boolean(prefs.rightPanelCollapsed),
    jobStatus: 'idle',
    qaStatus: 'Not Run',
    saveState: 'saved',
    lastSavedAt: null,
    lastError: null,
    sessionEvents: [],
  };
}

const sessionsMap = new Map<string, EditSessionState>();
const listenersMap = new Map<string, Set<() => void>>();

function notify(projectId: string): void {
  const set = listenersMap.get(projectId);
  if (!set) return;
  for (const fn of set) {
    fn();
  }
}

export function getEditSession(projectId: string): EditSessionState {
  let existing = sessionsMap.get(projectId);
  if (!existing) {
    existing = createInitialSession(projectId);
    sessionsMap.set(projectId, existing);
  }
  return existing;
}

export function updateEditSession(
  projectId: string,
  updater: (prev: EditSessionState) => EditSessionState,
  persistLayout = false,
): EditSessionState {
  const prev = getEditSession(projectId);
  const next = updater(prev);
  if (next === prev) return prev;
  sessionsMap.set(projectId, next);
  if (next.viewMode !== prev.viewMode) {
    writeStoredWorkspaceView(projectId, next.viewMode);
  }
  if (persistLayout) {
    persistLayoutPrefs(projectId, next);
  }
  notify(projectId);
  return next;
}

export function subscribeEditSession(projectId: string, listener: () => void): () => void {
  let set = listenersMap.get(projectId);
  if (!set) {
    set = new Set();
    listenersMap.set(projectId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

export function useEditSession(projectId: string | undefined): EditSessionState | null {
  const key = projectId || '';
  return useSyncExternalStore(
    (listener) => (key ? subscribeEditSession(key, listener) : () => {}),
    () => (key ? getEditSession(key) : null),
    () => null,
  );
}

export function selectionToContext(selection: EditWorkspaceSelection, timelineId?: string | null): WorkspaceSelectionContext | null {
  const hasAny =
    selection.clipIds.length > 0 ||
    selection.sceneIds.length > 0 ||
    selection.trackIds.length > 0 ||
    selection.timeRanges.length > 0 ||
    selection.elementIds.length > 0;
  if (!hasAny) return null;
  const firstRange = selection.timeRanges[0] || null;
  return {
    clipIds: selection.clipIds.length > 0 ? selection.clipIds : undefined,
    sceneIds: selection.sceneIds.length > 0 ? selection.sceneIds : undefined,
    trackIds: selection.trackIds.length > 0 ? selection.trackIds : undefined,
    inspectedClipId: selection.clipIds[0] || selection.elementIds[0] || null,
    timeRangeSec: firstRange,
    timelineId: timelineId ?? null,
    sourceLabel: selection.sourceLabel || summarizeSelection(selection) || undefined,
  };
}

export function contextToSelection(
  ctx: WorkspaceSelectionContext | null | undefined,
  boundRevisionId: string | null,
  lockedIds: string[] = [],
): EditWorkspaceSelection {
  if (!ctx) return { ...EMPTY_SELECTION };
  const clipIds = Array.isArray(ctx.clipIds) ? ctx.clipIds : [];
  const sceneIds = Array.isArray(ctx.sceneIds) ? ctx.sceneIds : [];
  const trackIds = Array.isArray(ctx.trackIds) ? ctx.trackIds : [];
  const timeRanges = ctx.timeRangeSec ? [ctx.timeRangeSec] : [];
  const elementIds = Array.from(new Set([...clipIds, ...sceneIds, ...trackIds]));
  const lockSet = new Set(lockedIds);
  const matchingLocks = elementIds.filter((id) => lockSet.has(id));

  let type: EditWorkspaceSelection['type'] = 'none';
  const kindCount =
    (clipIds.length > 0 ? 1 : 0) +
    (sceneIds.length > 0 ? 1 : 0) +
    (trackIds.length > 0 ? 1 : 0);
  if (kindCount > 1) type = 'mixed';
  else if (clipIds.length > 0) type = 'clip';
  else if (sceneIds.length > 0) type = 'scene';
  else if (trackIds.length > 0) type = 'track';
  else if (timeRanges.length > 0) type = 'time_range';

  const result: EditWorkspaceSelection = {
    type,
    elementIds,
    clipIds,
    sceneIds,
    trackIds,
    timeRanges,
    locked: matchingLocks.length > 0,
    lockedIds: matchingLocks,
    sourceLabel: ctx.sourceLabel || null,
    boundRevisionId,
  };
  if (!result.sourceLabel) {
    result.sourceLabel = summarizeSelection(result);
  }
  return result;
}

export function summarizeSelection(sel: EditWorkspaceSelection): string | null {
  if (sel.clipIds.length > 0) {
    return sel.clipIds.length === 1 ? `1 clip (${sel.clipIds[0].slice(0, 10)})` : `${sel.clipIds.length} clips`;
  }
  if (sel.sceneIds.length > 0) {
    return sel.sceneIds.length === 1 ? `1 scene` : `${sel.sceneIds.length} scenes`;
  }
  if (sel.trackIds.length > 0) {
    return sel.trackIds.length === 1 ? `1 track (${sel.trackIds[0]})` : `${sel.trackIds.length} tracks`;
  }
  if (sel.timeRanges.length > 0) {
    const r = sel.timeRanges[0];
    return `${r.start.toFixed(1)}s–${r.end.toFixed(1)}s`;
  }
  return null;
}

/** Reject stale selections when active timeline revision has advanced past boundRevisionId. */
export function isSelectionStale(selection: EditWorkspaceSelection, activeRevisionId: string | null): boolean {
  if (selection.elementIds.length === 0 && selection.timeRanges.length === 0) return false;
  if (!selection.boundRevisionId || !activeRevisionId) return false;
  return selection.boundRevisionId !== activeRevisionId;
}

/** Validates that a proposed edit operation targets the current revision without silent drift. */
export function validateOperationRevision(
  expectedRevisionId: string | null,
  activeRevisionId: string | null,
): { ok: boolean; reason?: string } {
  if (!expectedRevisionId || !activeRevisionId) return { ok: true };
  if (expectedRevisionId !== activeRevisionId) {
    return {
      ok: false,
      reason: `Revision changed (${expectedRevisionId.slice(0, 8)} → ${activeRevisionId.slice(0, 8)}). Refresh and re-select before applying edits.`,
    };
  }
  return { ok: true };
}

export function appendSessionEvent(
  projectId: string,
  event: Omit<SessionEventItem, 'id' | 'ts'>,
): void {
  updateEditSession(projectId, (prev) => {
    const entry: SessionEventItem = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      ts: new Date().toISOString(),
      ...event,
    };
    // Deduplicate identical consecutive events
    const head = prev.sessionEvents[0];
    if (head && head.title === entry.title && head.source === entry.source && head.kind === entry.kind) {
      return prev;
    }
    return {
      ...prev,
      sessionEvents: [entry, ...prev.sessionEvents].slice(0, 50),
    };
  });
}

export function deriveQaStatusFromJob(latestJob: any): EditQaStatus {
  if (!latestJob) return 'Not Run';
  const rawStatus = String(latestJob.qa_status || latestJob.status || '').toUpperCase();
  if (rawStatus === 'VERIFIED_DRAFT' || rawStatus === 'PASS' || rawStatus === 'PASSED') return 'PASS';
  if (rawStatus === 'PASS_WITH_WARNINGS') return 'PASS_WITH_WARNINGS';
  if (rawStatus === 'NEEDS_REVIEW') return 'NEEDS_REVIEW';
  if (rawStatus === 'FAIL' || rawStatus === 'FAILED') return 'FAIL';
  if (rawStatus === 'BLOCKED') return 'BLOCKED';
  if (latestJob.qa_passed === true) return 'PASS';
  if (latestJob.qa_passed === false) return 'FAIL';
  return 'Not Run';
}

export function syncEditSessionFromController(
  projectId: string,
  data: {
    timelineRevisionId: string | null;
    previewRevisionId: string | null;
    editingPlanRevisionId: string | null;
    jobStatus: string;
    qaStatus: EditQaStatus;
    saveState: EditSaveState;
    lastSavedAt?: string | null;
    lastError?: string | null;
  },
): void {
  updateEditSession(projectId, (prev) => {
    const unchanged =
      prev.timelineRevisionId === data.timelineRevisionId &&
      prev.previewRevisionId === data.previewRevisionId &&
      prev.editingPlanRevisionId === data.editingPlanRevisionId &&
      prev.jobStatus === data.jobStatus &&
      prev.qaStatus === data.qaStatus &&
      prev.saveState === data.saveState &&
      (data.lastError === undefined || prev.lastError === data.lastError);
    if (unchanged) return prev;
    return {
      ...prev,
      timelineRevisionId: data.timelineRevisionId,
      previewRevisionId: data.previewRevisionId,
      editingPlanRevisionId: data.editingPlanRevisionId,
      jobStatus: data.jobStatus,
      qaStatus: data.qaStatus,
      saveState: data.saveState,
      lastSavedAt: data.lastSavedAt !== undefined ? data.lastSavedAt : prev.lastSavedAt,
      lastError: data.lastError !== undefined ? data.lastError : prev.lastError,
    };
  });
}
