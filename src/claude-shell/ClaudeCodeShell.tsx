import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import './theme.css';
import {
  ThemeMode,
  Session,
  Message,
  Attachment,
  EditMode,
  ModelOption,
  UserProfile,
  AspectRatio,
  ComposerModeAccessState,
  EditAssetRole,
  WorkspaceSelectionContext,
  MessagePart,
  fromApiComposerMode,
} from './types';
import { createConversationStream } from './chat/streamClient';
import { subscribeChatTabSync } from './chat/multiTabSync';
import type {
  ChatStreamEvent,
  CompactionBannerData,
  QueuedMessage,
  StreamConnectionStatus,
} from './chat/types';
import {
  readLocalSelections,
  toSelectionSendPayload,
  upsertSelectionLocally,
  writeLocalSelections,
  type ArtifactSelection,
} from './chat/selectionClient';
import {
  INITIAL_USER,
  AVAILABLE_MODELS,
  MOCK_SESSIONS,
  MOCK_MESSAGES,
} from './mockData';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { MessageList } from './components/MessageList';
import { Composer, type ComposerWorkspaceMode } from './components/Composer';
import type { MentionFileItem } from './components/SlashMenu';
import { SettingsModal } from './components/SettingsModal';
import { CommandPalette } from './components/CommandPalette';
import { Toast, ToastMessage } from './components/Toast';
import { AdminAnimationLibrary } from './components/AdminAnimationLibrary';
import { NewChatGreeting, RecentVideosGallery } from './components/NewChatHome';
import { LibraryView } from './components/LibraryView';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import {
  listUserVideos,
  type UserVideoItem,
  type VideoLibraryFilter,
} from '../lib/video-library';
import { useStyleFoundryController } from './components/foundry/useStyleFoundryController';
import { useCreateWorkspace } from './components/workspace/useCreateWorkspace';
import { useEditWorkspace } from './components/workspace/useEditWorkspace';
import { useReverseReferenceUpload } from './components/useReverseReferenceUpload';
import type { GenerativeActionHandlers } from './generative-ui/actions';
import {
  buildDomainIntelligenceArtifact,
  buildForensicReportArtifact,
  buildProgressTrackerArtifact,
  buildStyleArtifactCard,
  buildStyleLibraryArtifact,
  extractSnapshotFromController,
} from './generative-ui/fromReController';
import { upsertGenerativeArtifactsInMessages } from './generative-ui/inPlaceUpdater';
import {
  buildEditExecutionArtifactFromController,
  buildEditExportsArtifactFromController,
  buildEditIntelligenceArtifactFromController,
  buildEditPlanArtifactFromController,
  buildEditQaPreviewArtifactFromController,
  buildEditStoryboardArtifactFromController,
  buildEditStyleRecipeArtifactFromController,
  buildEditTimelineProposalsArtifactFromController,
  buildFootageAnalysisArtifactFromEditController,
  buildMediaIntakeArtifactFromEditController,
  buildMediaSearchArtifactFromResults,
  buildProjectPickerArtifactFromSessions,
} from './generative-ui/fromEditController';
import {
  buildCreateAssetLibraryFromController,
  buildCreateBrandIntelligenceFromController,
  buildCreateCampaignBriefFromController,
  buildCreateExportHubFromController,
  buildCreateProgressTrackerFromController,
  buildCreateRenderMonitorFromController,
  buildCreateResearchHubFromController,
  buildCreateScriptStudioFromController,
  buildCreateStoryboardStudioFromController,
  buildCreateTimelineEditorFromController,
  buildCreateVideoPreviewFromController,
  buildCreateVisualProfileFromController,
  buildCreateVoiceoverStudioFromController,
  buildCreateWritingStyleFromController,
} from './generative-ui/fromCreateController';
import { createStudioApi } from '../lib/create-mode-api';
import {
  workspaceApi,
  composerApi,
  createModeApi,
  editModeApi,
  editStudioApi,
  reverseEngineeringApi,
  ProjectItem,
  ConversationItem,
  MessageItem,
  api,
  User,
} from '../lib/api';

const COMPOSER_SEL_STORAGE_KEY = 'framora.composer.sel';
const SIDEBAR_OPEN_STORAGE_KEY = 'framora.sidebar.open';

type WorkspaceNavEntry = {
  sessionId: string;
  centerView: 'home' | 'workspace' | 'library' | 'animation-library';
};

function readStoredSidebarOpen(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

function writeStoredSidebarOpen(open: boolean) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, String(open));
  } catch {
    // ignore storage errors
  }
}

interface StoredComposerSelection {
  modeSelected?: boolean;
  planSelected?: boolean;
}

function readStoredComposerSelection(convKey?: string): StoredComposerSelection {
  if (typeof window === 'undefined' || !convKey) return {};
  try {
    const raw = window.localStorage.getItem(`${COMPOSER_SEL_STORAGE_KEY}.${convKey}`);
    if (!raw) return {};
    return JSON.parse(raw) as StoredComposerSelection;
  } catch {
    return {};
  }
}

function writeStoredComposerSelection(sel: StoredComposerSelection, convKey?: string) {
  if (typeof window === 'undefined' || !convKey) return;
  try {
    window.localStorage.setItem(`${COMPOSER_SEL_STORAGE_KEY}.${convKey}`, JSON.stringify(sel));
  } catch {
    // ignore storage errors
  }
}

function resolveAuthorizedMode(
  requested: Exclude<ComposerWorkspaceMode, 'auto'>,
  auth: { create: boolean; edit: boolean; re: boolean },
): Exclude<ComposerWorkspaceMode, 'auto'> {
  if (requested === 'reverse_engineering' && auth.re) return 'reverse_engineering';
  if (requested === 'edit' && auth.edit) return 'edit';
  if (requested === 'create' && auth.create) return 'create';
  if (auth.create) return 'create';
  if (auth.edit) return 'edit';
  if (auth.re) return 'reverse_engineering';
  return requested;
}

const isMockMode = import.meta.env.VITE_USE_MOCK_DATA === 'true';

function mapProjectToSession(p: ProjectItem, c?: ConversationItem | null): Session {
  const convId = c?.id || p.defaultConversationId || p.id;
  const ratio = (c?.aspect_ratio || p.aspect_ratio || '9:16') as AspectRatio;
  const rawDur = c?.target_duration_sec ?? p.target_duration_sec ?? 30;
  const durationSec = Number.isFinite(Number(rawDur)) ? Math.max(10, Math.min(600, Math.round(Number(rawDur)))) : 30;
  const videoFormat: 'short' | 'long' = p.format === 'long' ? 'long' : 'short';
  const durationLabel: Session['duration'] =
    durationSec <= 20 ? '15s' : durationSec <= 45 ? '30s' : '60s';
  return {
    id: convId,
    projectId: p.id,
    conversationId: convId,
    projectTitle: p.title || p.name || 'Untitled Project',
    title: c && c.title && c.title !== 'Untitled Video' ? c.title : (p.title || p.name || 'Untitled Video'),
    repo: videoFormat === 'long' ? 'Long-form' : 'Short / Reel',
    branch: `${ratio} • ${durationSec}s`,
    status: p.job_count > 0 ? 'running' : 'idle',
    group: p.timeGroup || 'today',
    updatedAt: c?.updated_at ? new Date(c.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'just now',
    aspectRatio: ratio,
    duration: durationLabel,
    durationSec,
    videoFormat,
    editingMode: Boolean(c?.editing_mode),
    animationStyle: c?.selected_style_id || undefined,
    isArchived: Boolean(p.is_archived),
    directionMode: (c?.direction_mode as EditMode) || 'ask',
  };
}

// Maps an additional Conversation within an already-known Project to its own Session entry,
// so multiple chats can exist side-by-side under one video project.
function mapConversationToSession(p: ProjectItem, c: ConversationItem): Session {
  return mapProjectToSession(p, c);
}

function mapApiMessage(m: MessageItem): Message {
  const structured = (m.structured_parts || {}) as any;
  const meta = (m.metadata || {}) as any;
  const parts = Array.isArray(m.parts) ? (m.parts as MessagePart[]) : null;
  const selPart = parts?.find((p) => p?.type === 'selection_ref');
  const errPart = parts ? [...parts].reverse().find((p) => p?.type === 'error') : undefined;
  const rawStatus = m.status as Message['status'] | undefined;
  const normalizedStatus: Message['status'] =
    rawStatus === 'streaming' ||
    rawStatus === 'cancelled' ||
    rawStatus === 'error' ||
    rawStatus === 'complete' ||
    rawStatus === 'sent'
      ? rawStatus
      : 'sent';
  return {
    id: m.id,
    role: m.role,
    content: m.content,
    timestamp: new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    attachments: (meta.attachments || []).map((att: any, idx: number) => ({
      id: typeof att === 'string' ? att : (att.id || `att-${idx}`),
      name: typeof att === 'string' ? 'Attachment' : (att.name || 'Attachment'),
      type: typeof att === 'string' ? 'file' : (att.type || 'file'),
      url: typeof att === 'string' ? `/api/storage/download/${att}` : (att.url || `/api/storage/download/${att.id}`),
    })),
    thinking: structured.thinking || meta.thinking,
    toolCalls: structured.toolCalls || meta.toolCalls,
    todoCard: structured.todoCard || meta.todoCard,
    structuredParts: m.structured_parts,
    feedback: m.feedback,
    parts,
    parentMessageId: m.parent_message_id ?? null,
    branchId: m.branch_id ?? null,
    runId: m.run_id ?? null,
    finalizedAt: m.finalized_at ?? null,
    status: normalizedStatus,
    isStreaming: normalizedStatus === 'streaming',
    partial: Boolean(meta.partial || (normalizedStatus === 'cancelled' && m.content)),
    selectionRef: (selPart?.data as Record<string, unknown> | undefined) ?? meta.selectionContext ?? null,
    error: errPart?.data?.message ? String(errPart.data.message) : undefined,
    errorCode: errPart?.data?.code ? String(errPart.data.code) : undefined,
    retryable: errPart?.data?.retryable !== undefined ? Boolean(errPart.data.retryable) : undefined,
  };
}

export const ClaudeCodeShell: React.FC = () => {
  // Theme state: defaults to dark mode
  const [theme, setTheme] = useState<ThemeMode>('dark');

  // Synchronize theme to documentElement so CSS variables on :root and portaled elements update live,
  // and clean up on unmount so light-only routes (/, /signin, /signup, /app/studios/*) never inherit dark theme.
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.classList.remove('claude-theme-dark', 'claude-theme-light');
    document.documentElement.classList.add(theme === 'dark' ? 'claude-theme-dark' : 'claude-theme-light');
    return () => {
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.classList.remove('claude-theme-dark', 'claude-theme-light');
    };
  }, [theme]);

  // Sidebar state (docked full-height >= 1024px desktop; slide-over overlay < 1024px)
  const [isSidebarDocked, setIsSidebarDocked] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(() => readStoredSidebarOpen());
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const isSidebarOpen = isSidebarDocked ? desktopSidebarOpen : mobileDrawerOpen;

  const handleToggleSidebar = useCallback(() => {
    const activeTestId =
      typeof document !== 'undefined' ? document.activeElement?.getAttribute('data-testid') : null;
    const shouldRestoreToggleFocus = activeTestId === 'topbar-sidebar-toggle';
    if (isSidebarDocked) {
      setDesktopSidebarOpen((prev) => {
        const next = !prev;
        writeStoredSidebarOpen(next);
        return next;
      });
    } else {
      setMobileDrawerOpen((prev) => !prev);
    }
    if (shouldRestoreToggleFocus && typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          document.querySelector<HTMLButtonElement>('[data-testid="topbar-sidebar-toggle"]')?.focus();
        });
      });
    }
  }, [isSidebarDocked]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let wasWide = window.innerWidth >= 1024;
    const handleResize = () => {
      const nowWide = window.innerWidth >= 1024;
      setIsSidebarDocked(nowWide);
      if (!nowWide && wasWide) {
        setMobileDrawerOpen(false);
      }
      wasWide = nowWide;
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Prevent background body scrolling while mobile/tablet slide-over drawer is open
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const shouldLock = !isSidebarDocked && isSidebarOpen;
    const prevOverflow = document.body.style.overflow;
    if (shouldLock) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isSidebarDocked, isSidebarOpen]);

  const [selectionContext, setSelectionContext] = useState<WorkspaceSelectionContext | null>(null);
  const [centerView, setCenterView] = useState<'home' | 'workspace' | 'library' | 'animation-library'>(
    isMockMode ? 'workspace' : 'home',
  );
  const [initialProjectsResolved, setInitialProjectsResolved] = useState<boolean>(isMockMode);
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const sessionLoadReqRef = useRef<number>(0);
  const composerDockRef = useRef<HTMLDivElement>(null);
  const lastCenteredTopRef = useRef<number | null>(null);
  const wasEmptyCenteredRef = useRef<boolean>(false);
  const suppressDockAnimRef = useRef<boolean>(false);
  const userNavigatedRef = useRef<boolean>(false);
  const [homeVideosState, setHomeVideosState] = useState<{
    videos: UserVideoItem[];
    loading: boolean;
    error: string | null;
    loadedOnce: boolean;
  }>({ videos: [], loading: false, error: null, loadedOnce: false });
  const [libraryVideosState, setLibraryVideosState] = useState<{
    videos: UserVideoItem[];
    loading: boolean;
    loadingMore: boolean;
    error: string | null;
    nextCursor: string | null;
    hasMore: boolean;
    filter: VideoLibraryFilter;
    loadedOnce: boolean;
  }>({
    videos: [],
    loading: false,
    loadingMore: false,
    error: null,
    nextCursor: null,
    hasMore: false,
    filter: 'all',
    loadedOnce: false,
  });
  const [previewVideo, setPreviewVideo] = useState<UserVideoItem | null>(null);

  // Video Projects and Active Chat state (never seed MOCK_SESSIONS when backed by real API)
  const [sessions, setSessions] = useState<Session[]>(isMockMode ? MOCK_SESSIONS : []);
  const [activeSessionId, setActiveSessionId] = useState<string>(isMockMode ? MOCK_SESSIONS[0].id : '');
  const [messages, setMessages] = useState<Message[]>(isMockMode ? MOCK_MESSAGES : []);
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  activeRunIdRef.current = activeRunId;
  const lastSeqRef = useRef<number>(0);
  const [connectionStatus, setConnectionStatus] = useState<StreamConnectionStatus>('idle');
  const [compaction, setCompaction] = useState<CompactionBannerData | null>(null);
  const olderCursorRef = useRef<string | null>(null);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [activeSelections, setActiveSelections] = useState<ArtifactSelection[]>([]);
  const activeSelectionsRef = useRef<ArtifactSelection[]>([]);
  activeSelectionsRef.current = activeSelections;
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);
  const queuedMessagesRef = useRef<QueuedMessage[]>([]);
  queuedMessagesRef.current = queuedMessages;
  const pendingDeltasRef = useRef<Map<string, string>>(new Map());
  const deltaRafRef = useRef<number | null>(null);
  const tabSyncRef = useRef<ReturnType<typeof subscribeChatTabSync> | null>(null);
  const streamingConvIdRef = useRef<string>('');

  // Real in-app Back/Forward navigation history across sessions & workspace views
  const navHistoryRef = useRef<WorkspaceNavEntry[]>(
    isMockMode ? [{ sessionId: MOCK_SESSIONS[0].id, centerView: 'workspace' }] : [],
  );
  const navIndexRef = useRef<number>(isMockMode ? 0 : -1);
  const [navState, setNavState] = useState<{ canGoBack: boolean; canGoForward: boolean }>({
    canGoBack: false,
    canGoForward: false,
  });

  const syncNavFlags = useCallback(() => {
    const idx = navIndexRef.current;
    const len = navHistoryRef.current.length;
    setNavState({
      canGoBack: idx > 0,
      canGoForward: idx >= 0 && idx < len - 1,
    });
  }, []);

  const seedNavHistory = useCallback(
    (entry: WorkspaceNavEntry) => {
      navHistoryRef.current = [entry];
      navIndexRef.current = 0;
      syncNavFlags();
    },
    [syncNavFlags],
  );

  const pushNavEntry = useCallback(
    (entry: WorkspaceNavEntry) => {
      if (!entry.sessionId && entry.centerView === 'workspace') return;
      const cur = navHistoryRef.current[navIndexRef.current];
      if (cur && cur.sessionId === entry.sessionId && cur.centerView === entry.centerView) return;
      const next = [...navHistoryRef.current.slice(0, navIndexRef.current + 1), entry].slice(-50);
      navHistoryRef.current = next;
      navIndexRef.current = next.length - 1;
      syncNavFlags();
    },
    [syncNavFlags],
  );

  // Control A (AI Mode in Left Composer) & Plan Config
  const [selectedModel, setSelectedModel] = useState<ModelOption>(AVAILABLE_MODELS[0]);
  const [editMode, setEditMode] = useState<EditMode>('ask');
  const [composerMode, setComposerMode] = useState<Exclude<ComposerWorkspaceMode, 'auto'>>('create');
  const [modeSelected, setModeSelected] = useState<boolean>(false);
  const [planSelected, setPlanSelected] = useState<boolean>(false);
  const composerModeRef = useRef<Exclude<ComposerWorkspaceMode, 'auto'>>('create');
  const serverConvModeRef = useRef<Map<string, Exclude<ComposerWorkspaceMode, 'auto'>>>(new Map());
  const [createModeAccess, setCreateModeAccess] = useState<ComposerModeAccessState>({ authorized: false });
  const [editModeAccess, setEditModeAccess] = useState<ComposerModeAccessState>({ authorized: false });
  const [reModeAccess, setReModeAccess] = useState<ComposerModeAccessState>({ authorized: false });
  const [composerModesLoading, setComposerModesLoading] = useState<boolean>(!isMockMode);
  const [unlockingModes, setUnlockingModes] = useState<boolean>(false);
  const modeAuthRef = useRef({ create: false, edit: false, re: false });
  const [reActiveJobId, setReActiveJobId] = useState<string | null>(null);
  const [reActiveSetId, setReActiveSetId] = useState<string | null>(null);
  const [reActiveStyleId, setReActiveStyleId] = useState<string | null>(null);
  const [draftPromptRequest, setDraftPromptRequest] = useState<{ id: number; text: string } | null>(null);
  const createModeAuthorized = createModeAccess.authorized;
  const editModeAuthorized = editModeAccess.authorized;
  const reModeAuthorized = reModeAccess.authorized;

  // Modals & Overlays
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState('general');
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Real authenticated user profile (never fall back to hardcoded personal details in live mode)
  const [user, setUser] = useState<UserProfile>(
    isMockMode
      ? INITIAL_USER
      : {
          name: '',
          email: '',
          plan: 'Free',
          tokensUsed: 0,
          tokenLimit: 0,
          isLoading: true,
        },
  );

  const streamingIntervalRef = useRef<any>(null);

  // Push Toast helper with creator tone
  const addToast = useCallback(
    (title: string, description?: string, type: 'success' | 'info' | 'error' = 'success') => {
      const id = `toast-${Date.now()}`;
      setToasts((prev) => [...prev, { id, title, description, type }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3500);
    },
    []
  );

  const draftNewChatSession: Session = {
    id: '',
    title: 'New chat',
    repo: 'Reel / Promo',
    branch: '9:16 • 30s',
    status: 'idle',
    group: 'today',
    updatedAt: 'just now',
    aspectRatio: '9:16',
    durationSec: 30,
  };

  const activeSession =
    (activeSessionId ? sessions.find((s) => s.id === activeSessionId) : undefined) ||
    (centerView === 'home' || !activeSessionId ? draftNewChatSession : sessions[0] || draftNewChatSession);

  const homeReqRef = useRef<number>(0);
  const libraryReqRef = useRef<number>(0);

  const loadHomeVideos = useCallback(async () => {
    const reqId = ++homeReqRef.current;
    if (isMockMode) {
      setHomeVideosState({ videos: [], loading: false, error: null, loadedOnce: true });
      return;
    }
    setHomeVideosState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const res = await listUserVideos({ limit: 4, filter: 'all' });
      if (reqId !== homeReqRef.current) return;
      setHomeVideosState({ videos: res.videos, loading: false, error: null, loadedOnce: true });
    } catch (err: any) {
      if (reqId !== homeReqRef.current) return;
      setHomeVideosState((prev) => ({
        ...prev,
        loading: false,
        error: err?.message || 'Unable to load recent videos',
        loadedOnce: true,
      }));
    }
  }, []);

  const loadLibraryVideos = useCallback(
    async (opts?: { filter?: VideoLibraryFilter; cursor?: string | null; append?: boolean }) => {
      const reqId = ++libraryReqRef.current;
      const filter = opts?.filter ?? libraryVideosState.filter;
      const append = Boolean(opts?.append);
      const cursor = append ? opts?.cursor ?? libraryVideosState.nextCursor : null;
      if (isMockMode) {
        setLibraryVideosState((prev) => ({
          ...prev,
          videos: [],
          loading: false,
          loadingMore: false,
          error: null,
          nextCursor: null,
          hasMore: false,
          filter,
          loadedOnce: true,
        }));
        return;
      }
      setLibraryVideosState((prev) => ({
        ...prev,
        filter,
        loading: !append,
        loadingMore: append,
        error: null,
      }));
      try {
        const res = await listUserVideos({ limit: 12, filter, cursor });
        if (reqId !== libraryReqRef.current) return;
        setLibraryVideosState((prev) => {
          const merged = append ? [...prev.videos] : [];
          const seen = new Set(merged.map((v) => v.id));
          for (const item of res.videos) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              merged.push(item);
            }
          }
          return {
            ...prev,
            videos: merged,
            loading: false,
            loadingMore: false,
            error: null,
            nextCursor: res.nextCursor,
            hasMore: res.hasMore,
            filter,
            loadedOnce: true,
          };
        });
      } catch (err: any) {
        if (reqId !== libraryReqRef.current) return;
        setLibraryVideosState((prev) => ({
          ...prev,
          loading: false,
          loadingMore: false,
          error: err?.message || 'Unable to load video library',
          filter,
          loadedOnce: true,
        }));
      }
    },
    [libraryVideosState.filter, libraryVideosState.nextCursor],
  );

  useEffect(() => {
    if (centerView === 'home' && !homeVideosState.loadedOnce && !homeVideosState.loading) {
      void loadHomeVideos();
    }
  }, [centerView, homeVideosState.loadedOnce, homeVideosState.loading, loadHomeVideos]);

  useEffect(() => {
    if (centerView === 'library' && !libraryVideosState.loadedOnce && !libraryVideosState.loading) {
      void loadLibraryVideos({ filter: libraryVideosState.filter });
    }
  }, [
    centerView,
    libraryVideosState.loadedOnce,
    libraryVideosState.loading,
    libraryVideosState.filter,
    loadLibraryVideos,
  ]);

  const reUpload = useReverseReferenceUpload({
    projectId: activeSession.projectId,
    conversationId: activeSession.conversationId,
    aspectRatio: activeSession.aspectRatio || '9:16',
    onJobCreated: (jobId, setId) => {
      if (jobId) setReActiveJobId(jobId);
      if (setId) setReActiveSetId(setId);
      setCenterView('workspace');
    },
    onAnalysisStarted: () => {
      setCenterView('workspace');
    },
    onToast: addToast,
  });

  // Resolved active default operating mode for hydrated controllers & fallbacks
  const resolvedComposerMode = resolveAuthorizedMode(
    composerMode,
    { create: createModeAuthorized, edit: editModeAuthorized, re: reModeAuthorized },
  );

  // Enable all authorized production controllers so interactive chat artifacts hydrate live data across intents
  const createController = useCreateWorkspace({
    projectId: activeSession.projectId,
    conversationId: activeSession.conversationId || (activeSession.projectId ? activeSession.id : undefined),
    enabled: !isMockMode && Boolean(activeSession.projectId) && createModeAuthorized,
    onToast: addToast,
  });

  const editController = useEditWorkspace({
    projectId: activeSession.projectId,
    enabled: !isMockMode && Boolean(activeSession.projectId) && editModeAuthorized,
    onToast: addToast,
  });

  const switchModeFromStyleRef = useRef<((mode: 'create' | 'edit') => void) | null>(null);
  const reController = useStyleFoundryController({
    projectId: activeSession.projectId,
    enabled: !isMockMode && reModeAuthorized,
    aspectRatio: activeSession.aspectRatio || '9:16',
    userRole: user.role,
    activeJobId: reActiveJobId,
    activeSetId: reActiveSetId,
    activeStyleId: reActiveStyleId,
    activeView: 'create',
    onSelectView: () => {},
    onSelectActiveStyle: setReActiveStyleId,
    onSwitchWorkspaceMode: (mode) => switchModeFromStyleRef.current?.(mode),
    onToast: addToast,
  });

  const hasActiveReJob = Boolean(
    reActiveJobId &&
      reController.job &&
      !['completed', 'failed', 'cancelled'].includes(reController.job.status),
  );
  const hasConversation = Boolean(messages.length > 0 || isStreaming || hasActiveReJob);
  const isSessionLoading = Boolean(
    loadingSessionId !== null ||
      (!initialProjectsResolved && centerView !== 'library' && centerView !== 'animation-library'),
  );
  const showEmptyCentered = !hasConversation && !isSessionLoading;

  // Allowlisted Generative UI action dispatcher wiring all interactive card actions to real handlers
  const handleSendRef = useRef<typeof handleSendMessage | null>(null);
  const generativeActionHandlers = useMemo<GenerativeActionHandlers>(
    () => ({
      onAttachReferenceMedia: () => {
        const fileEl = document.querySelector<HTMLInputElement>('[data-testid="composer-ref-video-input"]');
        if (fileEl) {
          fileEl.click();
          return;
        }
        const attachBtn = document.querySelector<HTMLButtonElement>('[data-testid="composer-attach-btn"]');
        attachBtn?.click();
      },
      onStartStyleExtraction: async () => {
        if (reUpload.stagedRefs.length > 0 && !reUpload.analyzing) {
          await reUpload.startAnalysis();
          return;
        }
        const fileEl = document.querySelector<HTMLInputElement>('[data-testid="composer-ref-video-input"]');
        fileEl?.click();
      },
      onOpenStyleArtifact: () => {
        const cardEl = document.querySelector<HTMLElement>('[data-testid="style-chat-artifact-card"]');
        if (!cardEl) {
          void handleSendRef.current?.('Show the extracted style profile', [], {
            aspectRatio: activeSession.aspectRatio || '9:16',
            composerMode: 'reverse_engineering',
          });
          return;
        }
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const expandBtn = cardEl.querySelector<HTMLButtonElement>('[data-testid="artifact-expand-style_artifact"]');
        const toggleBtn = cardEl.querySelector<HTMLButtonElement>('[data-testid="artifact-toggle-style_artifact"]');
        if (expandBtn) {
          expandBtn.click();
        } else if (toggleBtn && toggleBtn.getAttribute('aria-expanded') !== 'true') {
          toggleBtn.click();
        }
      },
      onToggleDomainSkip: async (domain, nextState) => {
        await reController.handleSkipToggleDomain(domain, nextState);
      },
      onApproveStyleRevision: async () => {
        await reController.handleApproveRevision();
      },
      onRenderStyleSample: async (opts) => {
        const ratio = opts.aspectRatio || activeSession.aspectRatio || '9:16';
        const duration = opts.durationSec ?? 10;
        const testType = (opts.testType || 'style_showcase') as any;
        if (reController.progressData?.approval) {
          await reController.handleRunTestLab(testType, { aspectRatio: ratio, durationSec: duration });
        } else {
          await reController.handleRenderPreview({ aspectRatio: ratio, durationSec: duration, testType });
        }
      },
      onSaveStyleMetadata: async (data) => {
        await reController.handleSaveMetadata({
          name: data.name,
          productionType: data.productionType,
          styleCategory: data.styleCategory,
          description: data.description,
          preferredTargetMode: data.preferredTargetMode,
          visibilityIntent: data.visibilityIntent,
        });
        if (data.submitPublic && data.rightsConfirmed) {
          await reController.handleSubmitPublic(
            data.description || `Public catalog submission for ${data.name}`,
            true,
          );
        }
      },
      onApplyStyleToMode: async (styleId, mode) => {
        await reController.handleApplyAndPinStyle(styleId, mode);
      },
      onSendFollowupPrompt: async (prompt) => {
        await handleSendRef.current?.(prompt, [], {
          aspectRatio: activeSession.aspectRatio || '9:16',
          composerMode: resolvedComposerMode,
        });
      },
      onRefreshProgress: async (styleId) => {
        const target = styleId || reController.selectedStyleId;
        if (target) await reController.loadStyleIntelligence(target);
      },
      onDecideStyleProposal: async ({ styleId, proposalId, decision, expectedBaseHash }) => {
        const targetStyleId = styleId || reController.selectedStyleId;
        if (!targetStyleId) return;
        const decideRes = await reverseEngineeringApi.decideProposal(targetStyleId, proposalId, {
          decision,
          expectedBaseHash,
        });
        await reController.loadStyleIntelligence(targetStyleId);
        await reController.refreshLibrary();
        const convId = activeSession.conversationId;
        const currentMsgs = messagesRef.current;
        const targetMsg = [...currentMsgs]
          .reverse()
          .find(
            (m) =>
              m.role === 'assistant' &&
              Array.isArray(m.structuredParts?.generativeArtifacts) &&
              m.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'style_diff' && a?.payload?.proposalId === proposalId),
          );
        if (targetMsg) {
          const existingDiff = (targetMsg.structuredParts!.generativeArtifacts as any[]).find(
            (a) => a?.type === 'style_diff' && a?.payload?.proposalId === proposalId,
          );
          if (existingDiff) {
            const newRevObj = decideRes?.newRevision ?? null;
            const nextStatus = decision === 'approve' ? 'applied' : 'rejected';
            const updatedArtifact = {
              ...existingDiff,
              revision: (typeof existingDiff.revision === 'number' ? existingDiff.revision : 1) + 1,
              status: 'ready',
              updatedAt: new Date().toISOString(),
              payload: {
                ...existingDiff.payload,
                status: nextStatus,
                revisionNumber: newRevObj?.revision_number ?? existingDiff.payload.revisionNumber,
                expectedBaseHash: newRevObj?.content_hash ?? existingDiff.payload.expectedBaseHash,
                revisions: newRevObj
                  ? [
                      {
                        id: String(newRevObj.id),
                        revisionNumber: Number(newRevObj.revision_number),
                        contentHash: String(newRevObj.content_hash),
                        createdByKind: String(newRevObj.created_by_kind || 'ai_diff'),
                        changeSummary: String(newRevObj.change_summary || 'Applied prompt refinement'),
                        createdAt: newRevObj.created_at ? String(newRevObj.created_at) : undefined,
                      },
                      ...(Array.isArray(existingDiff.payload.revisions) ? existingDiff.payload.revisions.slice(0, 14) : []),
                    ]
                  : existingDiff.payload.revisions,
              },
            };
            const upserted = upsertGenerativeArtifactsInMessages(currentMsgs, [updatedArtifact], targetMsg.id);
            if (upserted.updatedMessageId) {
              setMessages(upserted.messages);
              if (convId && !isMockMode) {
                void workspaceApi.updateMessageArtifacts(convId, upserted.updatedMessageId, upserted.nextArtifacts).catch(() => {});
              }
            }
          }
        }
        addToast(
          decision === 'approve' ? 'Style revision created' : 'Proposal rejected',
          decision === 'approve' ? 'Immutable style revision committed inline.' : 'Style unchanged.',
        );
      },
      onRollbackStyleRevision: async ({ styleId, targetRevisionId, expectedBaseHash }) => {
        const targetStyleId = styleId || reController.selectedStyleId;
        if (!targetStyleId) return;
        const rollbackRes = await reverseEngineeringApi.rollbackRevision(targetStyleId, {
          targetRevisionId,
          expectedBaseHash,
        });
        await reController.loadStyleIntelligence(targetStyleId);
        await reController.refreshLibrary();
        const revObj = rollbackRes?.revision;
        const currentMsgs = messagesRef.current;
        const targetMsg = [...currentMsgs]
          .reverse()
          .find(
            (m) =>
              m.role === 'assistant' &&
              Array.isArray(m.structuredParts?.generativeArtifacts) &&
              m.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'style_diff'),
          );
        if (targetMsg && revObj) {
          const existingDiff = (targetMsg.structuredParts!.generativeArtifacts as any[]).find(
            (a) => a?.type === 'style_diff',
          );
          if (existingDiff) {
            const updatedArtifact = {
              ...existingDiff,
              revision: (typeof existingDiff.revision === 'number' ? existingDiff.revision : 1) + 1,
              status: 'ready',
              updatedAt: new Date().toISOString(),
              payload: {
                ...existingDiff.payload,
                status: 'history_only',
                revisionNumber: Number(revObj.revision_number),
                expectedBaseHash: String(revObj.content_hash),
                revisions: [
                  {
                    id: String(revObj.id),
                    revisionNumber: Number(revObj.revision_number),
                    contentHash: String(revObj.content_hash),
                    createdByKind: String(revObj.created_by_kind || 'restore'),
                    changeSummary: String(revObj.change_summary || 'Restored revision snapshot'),
                    createdAt: revObj.created_at ? String(revObj.created_at) : undefined,
                  },
                  ...(Array.isArray(existingDiff.payload.revisions) ? existingDiff.payload.revisions.slice(0, 14) : []),
                ],
              },
            };
            const upserted = upsertGenerativeArtifactsInMessages(currentMsgs, [updatedArtifact], targetMsg.id);
            if (upserted.updatedMessageId) {
              setMessages(upserted.messages);
              if (activeSession.conversationId && !isMockMode) {
                void workspaceApi
                  .updateMessageArtifacts(activeSession.conversationId, upserted.updatedMessageId, upserted.nextArtifacts)
                  .catch(() => {});
              }
            }
          }
        }
        addToast('Revision Restored', 'Created forward restore revision.');
      },
      onCreatePersonalTemplate: async ({ name, sourceStyleProfileId, aspectRatio, targetDurationSec }) => {
        await reverseEngineeringApi.createTemplate({
          name,
          projectId: activeSession.projectId ?? null,
          sourceStyleProfileId: sourceStyleProfileId ?? reController.selectedStyleId ?? null,
          defaultAspectRatio: aspectRatio || activeSession.aspectRatio || '9:16',
          targetDurationSec: targetDurationSec ?? 30,
        });
        await reController.refreshLibrary();
        addToast('Template Created', `Personal video template "${name}" saved.`);
      },
      onSubmitPublicReview: async ({ styleId, notes, rightsConfirmed }) => {
        const target = styleId || reController.selectedStyleId;
        if (!target || !rightsConfirmed) return;
        await reverseEngineeringApi.submitStyleForReview(target, {
          rightsAttested: true,
          submissionNotes: notes,
        });
        await reController.loadStyleIntelligence(target);
        await reController.refreshLibrary();
        addToast('Submitted for Review', 'Pending admin verification.');
      },
      onAdminReviewSubmission: async ({ submissionId, decision, reviewNotes }) => {
        await reController.handleAdminReview(submissionId, decision, reviewNotes);
      },
      onAddSetResources: async () => {
        const setId = reController.setDetail?.set?.id;
        if (setId && reUpload.stagedRefs.length > 0) {
          await reUpload.addToActiveSet(setId);
          return;
        }
        const fileEl = document.querySelector<HTMLInputElement>('[data-testid="composer-ref-video-input"]');
        if (fileEl) {
          fileEl.click();
          return;
        }
        document.querySelector<HTMLButtonElement>('[data-testid="composer-attach-btn"]')?.click();
      },
      onCancelReJob: async (jobId) => {
        reController.handleCancelJob(jobId);
      },
      onSelectEditProject: async (projectId) => {
        if (isMockMode) {
          setSessions((prev) =>
            prev.map((s) => (s.id === activeSessionId ? { ...s, projectId } : s)),
          );
          addToast('Edit project switched', 'Active project updated for this chat.');
          return;
        }
        let convId = activeSession.conversationId;
        if (!convId) {
          const createdConv = await workspaceApi.createConversation(projectId, { title: 'Edit Session' });
          convId = createdConv.conversation.id;
          const projRes = await workspaceApi.getProject(projectId);
          const nextSess = mapProjectToSession(projRes.project, createdConv.conversation);
          setSessions((prev) => [nextSess, ...prev]);
          setActiveSessionId(nextSess.id);
          pushNavEntry({ sessionId: nextSess.id, centerView: 'workspace' });
          addToast('Edit project selected', projRes.project.title || projRes.project.name || 'Project ready');
          return;
        }
        const res = await editStudioApi.switchSessionProject(convId, projectId);
        const switchedTitle = res.project?.title || res.project?.name || 'Edit Project';
        const switchedRatio = (res.project?.aspect_ratio || activeSession.aspectRatio || '9:16') as AspectRatio;
        setSessions((prev) =>
          prev.map((s) =>
            s.id === activeSessionId || s.conversationId === convId
              ? {
                  ...s,
                  projectId: res.project.id,
                  projectTitle: switchedTitle,
                  aspectRatio: switchedRatio,
                  branch: `${switchedRatio} • ${res.project?.target_duration_sec ?? s.durationSec ?? 30}s`,
                }
              : s,
          ),
        );
        await editController.refresh();
        addToast('Edit project switched', `Bound chat to "${switchedTitle}".`);
      },
      onCreateEditProject: async ({ title, aspectRatio, targetDurationSec }) => {
        if (isMockMode) {
          const mockId = `prj-${Date.now()}`;
          const newSess: Session = {
            id: activeSessionId || mockId,
            projectId: mockId,
            conversationId: activeSession.conversationId || mockId,
            projectTitle: title,
            title,
            repo: 'Edit / Cut',
            branch: `${aspectRatio || '9:16'} • ${targetDurationSec ?? 30}s`,
            status: 'idle',
            group: 'today',
            updatedAt: 'just now',
            aspectRatio: aspectRatio || '9:16',
            durationSec: targetDurationSec ?? 30,
          };
          setSessions((prev) => [newSess, ...prev.filter((s) => s.id !== newSess.id)]);
          setActiveSessionId(newSess.id);
          addToast('Edit project created', title);
          return;
        }
        const created = await workspaceApi.createProject({
          title,
          aspectRatio: aspectRatio || '9:16',
          targetDurationSec: targetDurationSec ?? 30,
        });
        const newProj = created.project;
        const convId = activeSession.conversationId;
        if (convId) {
          await editStudioApi.switchSessionProject(convId, newProj.id);
          setSessions((prev) =>
            prev.map((s) =>
              s.id === activeSessionId || s.conversationId === convId
                ? {
                    ...s,
                    projectId: newProj.id,
                    projectTitle: newProj.title || newProj.name || title,
                    aspectRatio: (newProj.aspect_ratio || aspectRatio || '9:16') as AspectRatio,
                    durationSec: newProj.target_duration_sec ?? targetDurationSec ?? 30,
                    branch: `${newProj.aspect_ratio || aspectRatio || '9:16'} • ${newProj.target_duration_sec ?? targetDurationSec ?? 30}s`,
                  }
                : s,
            ),
          );
        } else {
          const newSess = mapProjectToSession(newProj);
          setSessions((prev) => [newSess, ...prev]);
          setActiveSessionId(newSess.id);
          pushNavEntry({ sessionId: newSess.id, centerView: 'workspace' });
        }
        await editController.refresh();
        addToast('Edit project created', `Created and switched to "${title}".`);
      },
      onOpenEditMediaPicker: () => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('framora:open-edit-media-picker'));
        }
      },
      onAssignEditMediaRole: async ({ projectId, mediaId, mediaRole }) => {
        if (isMockMode) return;
        await editStudioApi.updateMedia(projectId, mediaId, { mediaRole });
        await editController.refresh();
        addToast('Media role updated', `Assigned role "${mediaRole.replace(/_/g, ' ')}".`);
      },
      onConfirmEditMediaRights: async ({ projectId, mediaId, rightsConfirmed }) => {
        if (isMockMode) return;
        await editStudioApi.updateMedia(projectId, mediaId, { rightsConfirmed });
        await editController.refresh();
        addToast(rightsConfirmed ? 'Rights confirmed' : 'Rights confirmation cleared', 'Updated asset rights attestation.');
      },
      onRemoveEditMedia: async ({ projectId, mediaId }) => {
        if (isMockMode) return;
        await editStudioApi.removeMedia(projectId, mediaId);
        await editController.refresh();
        addToast('Asset removed from intake', 'Original source file remains untouched in storage.', 'info');
      },
      onStartFootageAnalysis: async ({ projectId, assetId } = {}) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) {
          addToast('Select a project first', 'Create or pick an Edit Project before inspecting footage.', 'info');
          return;
        }
        if (assetId) {
          await editStudioApi.analyzeMedia(pid, [assetId]);
          await editController.refresh();
          addToast('Asset inspected', 'Stream telemetry and segment index updated.');
          return;
        }
        await editController.analyzeProjectMedia();
      },
      onApplyEditPromptSuggestion: (prompt) => {
        setDraftPromptRequest({ id: Date.now(), text: prompt });
      },
      onReclassifyEditSegment: async ({ projectId, segmentId, segmentKind, cameraFraming, visualSummary, isBestTake }) => {
        if (isMockMode) return;
        await editStudioApi.updateSegment(projectId, segmentId, {
          segmentKind,
          cameraFraming,
          visualSummary,
          isBestTake,
        });
        await editController.refresh();
        addToast('Segment updated', 'Shot classification and take preference saved.');
      },
      onSubmitEditTranscript: async ({ projectId, assetId, fullText, isCaptionTrack }) => {
        if (isMockMode) return;
        await editStudioApi.attachTranscript(projectId, {
          assetId,
          ...(isCaptionTrack ? { captionText: fullText } : { fullText }),
        });
        await editController.refresh();
        addToast('Transcript indexed', 'Speech cues indexed for timeline planning and search.');
      },
      onSearchEditMedia: async ({ projectId, query, roleFilter, minQuality, bestOnly }) => {
        if (isMockMode) return;
        const res = await editStudioApi.searchMedia(projectId, {
          query,
          roleFilter,
          minQuality,
          bestOnly,
        });
        const built = buildMediaSearchArtifactFromResults({
          projectId,
          query,
          roleFilter,
          minQuality,
          bestOnly,
          matches: res.matches || [],
          editController,
          revision: Date.now() % 100000,
          defaultOpen: true,
        });
        const currentMsgs = messagesRef.current;
        const targetMsg = [...currentMsgs]
          .reverse()
          .find(
            (m) =>
              m.role === 'assistant' &&
              Array.isArray(m.structuredParts?.generativeArtifacts) &&
              m.structuredParts!.generativeArtifacts.some((a: any) => a?.type === 'media_search'),
          );
        if (targetMsg) {
          const upserted = upsertGenerativeArtifactsInMessages(currentMsgs, [built], targetMsg.id);
          if (upserted.updatedMessageId) {
            setMessages(upserted.messages);
            if (activeSession.conversationId) {
              void workspaceApi
                .updateMessageArtifacts(activeSession.conversationId, upserted.updatedMessageId, upserted.nextArtifacts)
                .catch(() => {});
            }
          }
        }
        addToast('Search updated', `Found ${res.matches?.length ?? 0} matching clip segment(s).`);
      },
      onTargetEditSegment: ({ mediaId, assetId, segmentId, originalName, startSec, endSec }) => {
        const rangeLabel = `${startSec.toFixed(1)}s-${endSec.toFixed(1)}s`;
        setSelectionContext({
          clipIds: segmentId ? [segmentId] : [assetId],
          inspectedClipId: mediaId,
          timeRangeSec: { start: startSec, end: endSec },
          sourceLabel: `${originalName} (${rangeLabel})`,
        });
        addToast('Target pinned to prompt box', `${originalName} [${rangeLabel}]`);
      },
      onExtractEditStyleRecipe: async ({ projectId, name, applicationMode, references, rightsConfirmed }) => {
        if (isMockMode) return;
        const created = await editStudioApi.analyzeStyle({
          projectId: projectId || activeSession.projectId || null,
          name,
          applicationMode: applicationMode || 'close_style_match',
          references,
          rightsConfirmed,
        });
        if (created?.style?.id) {
          await editController.inspectStyle(created.style.id);
        } else {
          await editController.refresh();
        }
        addToast('Style recipe extracted', `Created "${name}" from reference analysis.`);
      },
      onUpdateEditStyleRecipe: async ({
        styleId,
        name,
        applicationMode,
        tempo,
        primaryTransition,
        targetLufs,
        captionPlacement,
        changeSummary,
        approve,
      }) => {
        if (isMockMode) return;
        await editStudioApi.addStyleRevision(styleId, {
          name,
          applicationMode,
          ...(tempo ? { pacingRules: { tempo } } : {}),
          ...(primaryTransition ? { transitionRules: { primary: primaryTransition } } : {}),
          ...(typeof targetLufs === 'number' ? { audioMixRules: { targetLufs } } : {}),
          ...(captionPlacement ? { typographyCaption: { placement: captionPlacement } } : {}),
          changeSummary,
          approve,
        });
        await editController.inspectStyle(styleId);
        addToast('Style recipe revision saved', 'Updated editing style recipe and version hash.');
      },
      onCloneEditStyleRecipe: async ({ styleId, name }) => {
        if (isMockMode) return;
        const res = await editStudioApi.cloneStyle(styleId, name);
        if (res?.style?.id) {
          await editController.inspectStyle(res.style.id);
        }
        await editController.refresh();
        addToast('Style recipe cloned', res?.style?.name || 'Created editable style recipe copy.');
      },
      onRestoreEditStyleRevision: async ({ styleId, revisionId }) => {
        if (isMockMode) return;
        await editStudioApi.restoreStyleRevision(styleId, revisionId);
        await editController.inspectStyle(styleId);
        addToast('Style revision restored', 'Created forward restore snapshot.');
      },
      onArchiveEditStyleRecipe: async ({ styleId, archived }) => {
        if (isMockMode) return;
        await editStudioApi.archiveStyle(styleId, archived);
        await editController.inspectStyle(styleId);
        await editController.refresh();
        addToast(archived ? 'Style archived' : 'Style restored', 'Updated style library visibility.');
      },
      onApplyEditStyleRecipe: async ({ projectId, styleId }) => {
        if (isMockMode) return;
        await editStudioApi.applyStyleToProject(styleId, projectId);
        await editController.inspectStyle(styleId);
        await editController.refresh();
        addToast('Style applied to project', 'Active EditBrief and storyboard generation will use this recipe.');
      },
      onSaveEditBrief: async ({
        projectId,
        briefId,
        title,
        editingGoal,
        targetPlatform,
        aspectRatio,
        targetDurationSec,
        captionStyle,
        colorDirection,
        audioDirection,
        styleRecipeId,
      }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        if (briefId) {
          await editStudioApi.updateBrief(pid, briefId, {
            title,
            editingGoal,
            targetPlatform,
            aspectRatio,
            targetDurationSec,
            captionStyle,
            colorDirection,
            audioDirection,
            styleRecipeId,
          });
        } else {
          await editStudioApi.createBrief(pid, {
            title: title || `${activeSession.projectTitle || 'Edit'} Brief`,
            editingGoal,
            targetPlatform,
            aspectRatio,
            targetDurationSec,
            captionStyle,
            colorDirection,
            audioDirection,
            styleRecipeId,
          });
        }
        await editController.refresh();
        addToast('Edit brief saved', 'Production constraints and direction updated.');
      },
      onGenerateEditPlan: async ({
        projectId,
        editBriefId,
        styleRecipeId,
        goal,
        aspectRatio,
        targetDurationSec,
        removeSilences,
      }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.generateStoryboard(pid, {
          editBriefId: editBriefId ?? null,
          styleRecipeId: styleRecipeId ?? null,
          goal,
          aspectRatio,
          targetDurationSec,
          removeSilences: removeSilences ?? true,
        });
        await editController.refresh();
        addToast('Edit plan updated', 'Cut decisions, silence pruning, and B-roll matches compiled.');
      },
      onSwapBrollMatch: async ({ projectId, shotId, brollAssetId, brollInSec, brollOutSec }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.swapStoryboardBroll(pid, {
          shotId,
          brollAssetId,
          brollInSec,
          brollOutSec,
        });
        await editController.refresh();
        addToast(
          brollAssetId ? 'B-roll swapped' : 'B-roll cleared',
          'Updated edit plan revision with your B-roll choice.',
        );
      },
      onTargetBrollGap: ({ gapDescription, recommendedRole }) => {
        const attachBtn = document.querySelector<HTMLButtonElement>('[data-testid="composer-attach-btn"]');
        if (attachBtn) {
          attachBtn.click();
          addToast(
            'Upload missing media',
            `Attach "${(recommendedRole || 'b_roll').replace(/_/g, ' ')}" to resolve: ${gapDescription.slice(0, 90)}`,
            'info',
          );
          return;
        }
        setDraftPromptRequest({
          id: Date.now(),
          text: `Help resolve missing footage: ${gapDescription}`,
        });
      },
      onSaveEditStoryboardRevision: async ({ projectId, hierarchy, lockedNodeIds, changeSummary }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.updateStoryboard(pid, {
          hierarchy,
          lockedNodeIds,
          changeSummary: changeSummary || 'Updated storyboard via inline artifact',
          editSource: 'manual_edit',
        });
        await editController.refresh();
        addToast('Storyboard revision saved', 'Created new immutable revision draft.');
      },
      onToggleStoryboardNodeLock: async ({ projectId, nodeId }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid || !editController.storyboardHierarchy) return;
        const prevLocks = Array.isArray(editController.lockedNodeIds) ? editController.lockedNodeIds : [];
        const currentlyLocked = prevLocks.includes(nodeId);
        const nextLocks = currentlyLocked
          ? prevLocks.filter((id) => id !== nodeId)
          : [...prevLocks, nodeId];
        const cloned = JSON.parse(JSON.stringify(editController.storyboardHierarchy));
        for (const seq of cloned.sequences || []) {
          for (const scn of seq.scenes || []) {
            if (scn.id === nodeId) scn.locked = !currentlyLocked;
            for (const sh of scn.shots || []) {
              if (sh.id === nodeId) sh.locked = !currentlyLocked;
            }
          }
        }
        await editStudioApi.updateStoryboard(pid, {
          hierarchy: cloned,
          lockedNodeIds: nextLocks,
          changeSummary: `${currentlyLocked ? 'Unlocked' : 'Locked'} node ${nodeId}`,
          editSource: 'manual_edit',
        });
        await editController.refresh();
        addToast(currentlyLocked ? 'Node unlocked' : 'Node locked', 'Revision lock state updated cleanly.');
      },
      onRestoreEditStoryboardRevision: async ({ projectId, revisionId }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.restoreStoryboardRevision(pid, revisionId);
        await editController.refresh();
        addToast('Storyboard revision restored', 'Created forward snapshot; explicit re-approval required.');
      },
      onApproveEditStoryboard: async ({ projectId, storyboardRevisionId, storyboardHash, note }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        const res = await editStudioApi.compileAndApprove(pid, {
          storyboardRevisionId,
          storyboardHash,
          note,
        });
        await editController.refresh();
        addToast(
          'Manifest approved & locked',
          res?.manifest?.manifest_hash
            ? `Hash #${String(res.manifest.manifest_hash).slice(0, 12)} ready for deterministic edit execution.`
            : 'Immutable manifest & dependency DAG compiled.',
        );
      },
      onExecuteEditJob: async ({ projectId, manifestId, approvalId, jobKind }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        const res = await editStudioApi.executeEditJob(pid, {
          manifestId,
          approvalId,
          jobKind: jobKind || 'full_edit',
        });
        await editController.refresh();
        addToast(
          res?.job?.status === 'verified_draft' ? 'Verified draft ready' : 'Edit job updated',
          `Deterministic execution finished with status "${res?.job?.status || 'completed'}".`,
        );
      },
      onAcceptVerifiedDraft: async ({ projectId, jobId, note }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.acceptVerifiedDraft(pid, {
          ...(jobId ? { jobId } : {}),
          ...(note ? { note } : {}),
        });
        await editController.refresh();
        addToast('Verified draft accepted', 'Draft marked accepted and ready for platform export.');
      },
      onSetTimelineSelection: ({ clipIds, sceneIds, trackIds, timeRangeSec, sourceLabel }) => {
        const hasAny =
          (clipIds && clipIds.length > 0) ||
          (sceneIds && sceneIds.length > 0) ||
          (trackIds && trackIds.length > 0) ||
          Boolean(timeRangeSec);
        if (!hasAny) {
          setSelectionContext(null);
          addToast('Timeline selection cleared', 'Subsequent edits apply via natural-language targeting or full timeline.');
          return;
        }
        setSelectionContext({
          clipIds: clipIds && clipIds.length > 0 ? clipIds : undefined,
          sceneIds: sceneIds && sceneIds.length > 0 ? sceneIds : undefined,
          trackIds: trackIds && trackIds.length > 0 ? trackIds : undefined,
          timeRangeSec: timeRangeSec ?? null,
          sourceLabel: sourceLabel || undefined,
        });
      },
      onApplyEditProposal: async ({ proposalId, executeSelective }) => {
        if (isMockMode) return;
        const res = await editStudioApi.applyProposal(proposalId, executeSelective);
        await editController.refresh();
        addToast(
          'Edit proposal applied',
          res?.revision?.summary || 'Reversible timeline revision updated and synced with storyboard.',
        );
      },
      onRejectEditProposal: async ({ proposalId }) => {
        if (isMockMode) return;
        await editStudioApi.rejectProposal(proposalId);
        await editController.refresh();
        addToast('Proposal rejected', 'Kept current timeline revision unchanged.');
      },
      onUndoTimelineRevision: async ({ timelineId, executeSelective }) => {
        if (isMockMode) return;
        const res = await editStudioApi.undoTimeline(timelineId, executeSelective);
        await editController.refresh();
        addToast(
          'Timeline undone',
          res?.revision?.revision_number ? `Restored revision v${res.revision.revision_number}.` : 'Reverted last edit.',
        );
      },
      onRedoTimelineRevision: async ({ timelineId, executeSelective }) => {
        if (isMockMode) return;
        const res = await editStudioApi.redoTimeline(timelineId, executeSelective);
        await editController.refresh();
        addToast(
          'Timeline redone',
          res?.revision?.revision_number ? `Advanced to revision v${res.revision.revision_number}.` : 'Re-applied edit.',
        );
      },
      onRestoreTimelineRevision: async ({ timelineId, revisionId, executeSelective }) => {
        if (isMockMode) return;
        const res = await editStudioApi.restoreTimelineRevision(timelineId, revisionId, executeSelective);
        await editController.refresh();
        addToast(
          'Timeline revision restored',
          res?.revision?.revision_number
            ? `Created forward snapshot v${res.revision.revision_number} from selected history.`
            : 'Restored timeline snapshot.',
        );
      },
      onInvalidateEditCache: async ({ projectId, nodeIds, shotIds, all }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        const res = await editStudioApi.invalidateCache(pid, { nodeIds, shotIds, all });
        await editController.refresh();
        addToast(
          'Node cache invalidated',
          `Cleared ${res?.invalidatedCount ?? 0} cached artifact(s); next run reprocesses only invalidated DAG nodes.`,
        );
      },
      onApplyBestTake: async ({ projectId, segmentId, shotId, mode }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.swapTake(pid, { segmentId, shotId, mode });
        await editController.refresh();
        addToast(
          mode === 'insert_cutaway' ? 'Cutaway added to storyboard' : 'Recommended take applied',
          'Created updated storyboard revision draft.',
        );
      },
      onApplyBeatSync: async ({ projectId, toleranceSec }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        const res = await editStudioApi.applyBeatSync(pid, toleranceSec);
        await editController.refresh();
        addToast(
          'Cuts synced to audio beats',
          `Aligned ${res?.snappedCount ?? 0} cut(s) to ${res?.beatAnalysis?.bpm ?? '?'} BPM.`,
        );
      },
      onApplySmartReframe: async ({ projectId, reframeMode, effectPreset, shotIds }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        const res = await editStudioApi.applySmartReframe(pid, { reframeMode, effectPreset, shotIds });
        await editController.refresh();
        addToast(
          'Smart reframe & look updated',
          `Updated ${res?.updatedCount ?? 0} unlocked shot(s) in new storyboard revision.`,
        );
      },
      onRepurposeShortsPlan: async ({ projectId, aspectRatio, clipDurationSec, candidateTitle, createStoryboardDraft }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        const res = await editStudioApi.repurposeShorts(pid, {
          count: 3,
          aspectRatio: aspectRatio || '9:16',
          clipDurationSec: clipDurationSec || 15,
          candidateTitle,
          createStoryboardDraft: createStoryboardDraft ?? true,
        });
        await editController.refresh();
        addToast(
          'Repurposed Short plan staged',
          res?.stagedPlan
            ? `Created vertical ${aspectRatio || '9:16'} storyboard draft from top highlight.`
            : `Found ${res?.candidates?.length ?? 0} highlight candidate(s).`,
        );
      },
      onCreatePlatformExport: async ({ projectId, platforms, cropStrategy, editJobId }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        if (platforms.length > 1) {
          const batch = await editStudioApi.batchExport(pid, {
            platforms,
            cropStrategy,
            editJobId,
          });
          await editController.refresh();
          addToast(
            'Batch platform export complete',
            `${batch?.succeededCount ?? 0}/${batch?.totalRequested ?? platforms.length} social export(s) passed QA.`,
            (batch?.failedCount ?? 0) > 0 ? 'info' : 'success',
          );
        } else {
          await editStudioApi.createExport(pid, {
            platform: platforms[0],
            cropStrategy,
            editJobId,
          });
          await editController.refresh();
          addToast('Platform export ready', `Exported QA-verified ${platforms[0]} MP4 cleanly.`);
        }
      },
      onRecoverStaleEditJobs: async ({ projectId }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        const res = await editStudioApi.recoverStaleJobs(pid);
        await editController.refresh();
        addToast(
          'Stale leases recovered',
          `Recovered ${res?.recoveredJobIds?.length ?? 0} job(s) and ${res?.recoveredExportIds?.length ?? 0} export(s).`,
        );
      },
      onRetryEditJob: async ({ projectId, jobId }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.retryJob(pid, jobId);
        await editController.refresh();
        addToast('Edit job retried', 'Re-ran job reusing validated DAG node cache.');
      },
      onCancelEditJob: async ({ projectId, jobId }) => {
        if (isMockMode) return;
        const pid = projectId || activeSession.projectId;
        if (!pid) return;
        await editStudioApi.cancelJob(pid, jobId);
        await editController.refresh();
        addToast('Edit job cancelled', 'Stopped worker lease cleanly; cached nodes preserved.');
      },
      onCreateRunResearch: async ({ topic, niche, platform, country }) => {
        if (isMockMode) return;
        await createController.runResearch(topic || 'Trending video topics', niche, {
          platform,
          country,
        });
      },
      onCreateSelectIdea: async ({ ideaId }) => {
        if (isMockMode) return;
        const targetId = ideaId || createController.researchData?.ideas?.[0]?.id;
        if (targetId) await createController.updateIdeaStatus(targetId, 'SELECTED');
      },
      onCreateSaveBrandProfile: async ({ name, niche }) => {
        if (isMockMode) return;
        await createController.createBrandProfile({
          name: name || activeSession.projectTitle || 'Primary Brand',
          niche: niche || undefined,
        });
      },
      onCreateSaveCampaign: async ({
        title,
        objective,
        niche,
        targetAudience,
        platform,
        aspectRatio,
        language,
        writingDirection,
        durationTargetSec,
      }) => {
        if (isMockMode) return;
        await createController.createCampaignBrief({
          title: title || activeSession.title || 'New Video Campaign',
          objective,
          niche,
          targetAudience,
          primaryPlatform: platform,
          aspectRatio,
          language,
          writingDirection,
          durationTargetSec,
        });
      },
      onCreateGenerateScript: async ({ topic }) => {
        if (isMockMode) return;
        await createController.generateScript(topic || activeSession.title || 'Educational explainer script');
      },
      onCreateApproveScript: async () => {
        if (isMockMode) return;
        await createController.approveActiveScript();
      },
      onCreateGenerateVoiceover: async () => {
        if (isMockMode) return;
        const voice = createController.voiceData?.voices?.[0];
        const model = createController.voiceModels?.[0];
        await createController.createVoiceoverSession(
          voice?.voice_id || voice?.id || 'default-voice',
          model?.model_id || model?.id || 'eleven_multilingual_v2',
        );
      },
      onCreateConfirmAssetRights: async ({ assetId, rightsConfirmed }) => {
        if (isMockMode) return;
        await createStudioApi.updateAssetMetadata(assetId, { rightsConfirmed });
        await createController.refresh();
        addToast('Asset rights updated', rightsConfirmed ? 'Usage rights confirmed.' : 'Rights confirmation removed.');
      },
      onCreateGenerateStoryboard: async () => {
        if (isMockMode) return;
        await createController.generateStoryboard();
      },
      onCreateCompileGraph: async () => {
        if (isMockMode) return;
        await createController.compileProductionGraph();
      },
      onCreateApprovePlan: async () => {
        if (isMockMode) return;
        await createController.approveProductionPlan();
      },
      onCreateSubmitRender: async () => {
        if (isMockMode) return;
        await createController.submitCloudRender();
      },
      onCreateExportPlatform: async ({ platform }) => {
        if (isMockMode) return;
        await createController.createSocialExport(platform || 'youtube_shorts');
      },
      onCreatePreviewScriptDiff: async ({ instruction }) => {
        if (isMockMode) return;
        await createController.previewScriptDiff(instruction || 'Refine hook and pacing');
      },
      onCreateApplyScriptDiff: async ({ instruction }) => {
        if (isMockMode) return;
        await createController.applyScriptDiff(instruction || 'Refine hook and pacing');
      },
      onCreateRunPreflight: async () => {
        if (isMockMode) return;
        await createController.runPreflight();
      },
      onCreateFollowupPrompt: async (prompt) => {
        if (!prompt.trim() || !handleSendRef.current) return;
        await handleSendRef.current(prompt.trim(), [], {
          aspectRatio: activeSession.aspectRatio || '9:16',
          composerMode: 'create',
        });
      },
      onCreateBrandAddSource: async ({ brandId, category, title, sourceUrl, assetId }) => {
        if (isMockMode) return;
        await createController.addBrandSource(brandId, sourceUrl || '', title, { category, assetId });
      },
      onCreateBrandAnalyze: async ({ brandId }) => {
        if (isMockMode) return;
        await createController.analyzeBrandSources(brandId);
      },
      onCreateBrandFieldDecision: async ({ brandId, revisionId, fieldPath, decision, value }) => {
        if (isMockMode) return;
        await createController.brandFieldDecision(brandId, revisionId, fieldPath, decision, value);
      },
      onCreateBrandRestoreRevision: async ({ brandId, revisionId }) => {
        if (isMockMode) return;
        await createController.restoreBrandRevision(brandId, revisionId);
      },
      onCreateBrandApprove: async ({ brandId, revisionId, contentHash }) => {
        if (isMockMode) return;
        await createController.approveBrandProfile(brandId, revisionId, contentHash);
      },
      onCreateIdeaAction: async ({ ideaId, status }) => {
        if (isMockMode) return;
        await createController.updateIdeaStatus(ideaId, status);
      },
      onCreateIdeaFindSimilar: async ({ ideaId }) => {
        if (isMockMode) return;
        const res = await createStudioApi.findSimilarIdeas(ideaId);
        const top = res.similarIdeas?.[0];
        addToast(
          'Similarity scan complete',
          top
            ? `Closest overlap: "${top.title}" (${Math.round(top.similarity * 100)}%)`
            : 'No overlapping prior ideas found.',
        );
      },
      onCreateIdeaAltAngle: async ({ ideaId, prompt }) => {
        if (isMockMode) return;
        await createController.reangleIdea(ideaId, prompt);
      },
      onCreateIdeaSchedule: async ({ ideaId, calendarDate }) => {
        if (isMockMode) return;
        await createController.scheduleIdeaCalendar(ideaId, calendarDate);
      },
      onCreateIdeaToScript: async ({ title, angle, durationSec }) => {
        if (isMockMode) return;
        await createController.generateScript(`${title}${angle ? ` — ${angle}` : ''}`, {
          targetDurationSec: durationSec || 60,
        });
      },
      onCreateCampaignUpdate: async ({ campaignId, ...updates }) => {
        if (isMockMode) return;
        await createController.updateCampaignBrief(campaignId, updates);
      },
      onCreateSelectWritingStyle: async (data) => {
        if (isMockMode) return;
        await createController.saveWritingStyleProfile(data);
      },
      onCreateCalibrateDuration: async (data) => {
        if (isMockMode) return;
        await createController.calibrateDuration(data);
      },
      onCreateSaveScriptRevision: async ({
        scriptId,
        segments,
        lockedSegmentIds,
        restoreFromRevisionId,
        editSource,
        editSummary,
      }) => {
        if (isMockMode) return;
        await createController.saveScriptSegments(Array.isArray(segments) ? segments : [], {
          scriptId,
          lockedSegmentIds,
          restoreFromRevisionId,
          editSource,
          editSummary,
        });
      },
      onCreateComposerScriptEdit: async ({ scriptId, instruction, selectedSegmentIds, apply }) => {
        if (isMockMode) return;
        await createController.composerEditScriptWithTargets(scriptId, {
          instruction,
          selectedSegmentIds,
          apply,
        });
      },
      onCreateVoiceoverCreateSession: async (data) => {
        if (isMockMode) return;
        await createController.createVoiceoverSession(data);
      },
      onCreateVoiceoverUpdateSession: async ({ sessionId, ...rest }) => {
        if (isMockMode) return;
        await createController.updateVoiceoverSession(sessionId, rest);
      },
      onCreateVoiceoverAudition: async (data) => {
        if (isMockMode) return;
        await createController.auditionVoice(data);
      },
      onCreateVoiceoverSynthesizeSegment: async ({ sessionId, segmentId, ...rest }) => {
        if (isMockMode) return;
        await createController.synthesizeVoiceoverSegment(sessionId, segmentId, rest);
      },
      onCreateVoiceoverSynthesizeAll: async ({ sessionId }) => {
        if (isMockMode) return;
        await createController.synthesizeAllVoiceoverSegments(sessionId);
      },
      onCreateVoiceoverRealignStitch: async ({ sessionId }) => {
        if (isMockMode) return;
        await createController.realignAndStitchVoiceover(sessionId);
      },
      onCreateVoiceoverApprove: async ({ sessionId, contentHash }) => {
        if (isMockMode) return;
        await createController.approveVoiceoverSession(sessionId, contentHash);
      },
      onCreateVisualAnalyzeRefs: async (data) => {
        if (isMockMode) return;
        await createController.createVisualStyle(data);
      },
      onCreateVisualUpdateProfile: async ({ profileId, ...rest }) => {
        if (isMockMode) return;
        await createController.updateVisualStyle(profileId, rest);
      },
      onCreateVisualRestoreRevision: async ({ profileId, revisionNumber }) => {
        if (isMockMode) return;
        await createController.updateVisualStyle(profileId, {
          restoreRevisionNumber: revisionNumber,
          changeSummary: `Restored revision #${revisionNumber}`,
        });
      },
      onCreateVisualImportReStyle: async (data) => {
        if (isMockMode) return;
        await createController.importVisualStyleFromRe(data);
      },
      onCreateVisualApprove: async ({ profileId, contentHash }) => {
        if (isMockMode) return;
        await createController.approveVisualStyle(profileId, contentHash);
      },
      onCreateAssetUpdateMetadata: async ({ assetId, ...rest }) => {
        if (isMockMode) return;
        await createController.updateAssetMetadata(assetId, rest);
      },
      onCreateAssetVerifyChecksum: async ({ assetId }) => {
        if (isMockMode) return;
        await createController.verifyAssetChecksum(assetId);
      },
      onCreateAssetRefresh: async () => {
        if (isMockMode) return;
        await createController.refresh();
      },
      onCreateCharacterUpsert: async (data) => {
        if (isMockMode) return;
        await createController.upsertCharacter(data);
      },
      onCreateCharacterCheckContinuity: async ({ characterId }) => {
        if (isMockMode) return;
        await createController.checkCharacterContinuity(characterId);
      },
      onCreateCharacterApprove: async ({ characterId, revisionId, contentHash }) => {
        if (isMockMode) return;
        await createController.approveCharacter(characterId, contentHash, revisionId);
      },
      onCreateStoryboardMutateScene: async ({ storyboardId, ...opPayload }) => {
        if (isMockMode) return;
        await createController.mutateStoryboardScene(storyboardId, opPayload);
      },
      onCreateStoryboardToggleLock: async ({ storyboardId, sceneId, locked }) => {
        if (isMockMode) return;
        await createController.toggleStoryboardSceneLock(storyboardId, sceneId, locked);
      },
      onCreateStoryboardApproveScene: async ({ storyboardId, sceneId, approved }) => {
        if (isMockMode) return;
        await createController.approveStoryboardScene(storyboardId, sceneId, approved);
      },
      onCreateStoryboardComposerPatch: async ({ storyboardId, instruction, sceneIndex, apply }) => {
        if (isMockMode) return;
        await createController.patchStoryboardFromStudio(storyboardId, instruction, sceneIndex, apply);
      },
      onCreateStoryboardRestoreRevision: async ({ storyboardId, revisionNumber }) => {
        if (isMockMode) return;
        await createController.restoreStoryboardRevision(storyboardId, revisionNumber);
      },
      onCreateStoryboardApproveFull: async ({ storyboardId, note }) => {
        if (isMockMode) return;
        await createController.approveStoryboardFull(storyboardId, note);
      },
      onCreateGraphInvalidateNodes: async ({ graphId, nodeIds, resetFailedOnly }) => {
        if (isMockMode) return;
        await createController.invalidateProductionGraph(graphId, nodeIds, resetFailedOnly);
      },
      onCreateCancelRender: async ({ jobId }) => {
        if (isMockMode) return;
        await createController.cancelRenderJob(jobId);
      },
      onCreateRetryRender: async ({ jobId }) => {
        if (isMockMode) return;
        await createController.retryRenderJob(jobId);
      },
      onCreateRefreshRenderMonitor: async () => {
        if (isMockMode) return;
        await createController.refresh();
      },
      onCreateTimelineInit: async () => {
        if (isMockMode) return;
        await createController.initializeTimeline();
      },
      onCreateTimelineOp: async ({
        timelineId,
        op,
        clipId,
        clipIds,
        trackId,
        startMs,
        endMs,
        splitMs,
        muted,
        locked,
        timeMs,
        property,
        value,
        easing,
      }) => {
        if (isMockMode) return;
        if (op === 'set_track_state' && trackId) {
          await createController.mutateTimelineOperations(
            timelineId,
            [{ op: 'set_track_state', trackId, ...(muted !== undefined ? { muted } : {}), ...(locked !== undefined ? { locked } : {}) }],
            `Updated track ${trackId}`,
          );
        } else if (op === 'split_clip' && clipId && typeof splitMs === 'number') {
          await createController.mutateTimelineOperations(
            timelineId,
            [{ op: 'split_clip', clipId, splitMs }],
            'Split timeline clip',
          );
        } else if (op === 'trim_clip' && clipId) {
          await createController.mutateTimelineOperations(
            timelineId,
            [{ op: 'trim_clip', clipId, ...(startMs !== undefined ? { startMs } : {}), ...(endMs !== undefined ? { endMs } : {}) }],
            'Trimmed timeline clip',
          );
        } else if ((op === 'duplicate_clips' || op === 'group_clips' || op === 'delete_clips') && clipIds?.length) {
          await createController.mutateTimelineOperations(
            timelineId,
            [{ op, clipIds }],
            `Timeline ${op.replace(/_/g, ' ')}`,
          );
        } else if (op === 'upsert_keyframe' && clipId && property && typeof value === 'number') {
          await createController.mutateTimelineOperations(
            timelineId,
            [{ op: 'upsert_keyframe', clipId, keyframe: { timeMs: timeMs ?? 0, property, value, easing: easing || 'ease_in_out' } }],
            `Added ${property} keyframe`,
          );
        }
      },
      onCreateTimelineUndo: async ({ timelineId }) => {
        if (isMockMode) return;
        await createController.undoTimeline(timelineId);
      },
      onCreateTimelineRedo: async ({ timelineId }) => {
        if (isMockMode) return;
        await createController.redoTimeline(timelineId);
      },
      onCreateTimelineRestore: async ({ timelineId, revisionNumber }) => {
        if (isMockMode) return;
        await createController.restoreTimeline(timelineId, revisionNumber);
      },
      onCreateTimelineComposerPatch: async ({ timelineId, instruction, selectedClipIds, apply }) => {
        if (isMockMode) return;
        await createController.patchTimeline(instruction, selectedClipIds, { timelineId, apply });
      },
      onCreateExportBatch: async ({ platforms, cropStrategy, timelineRevisionId }) => {
        if (isMockMode) return;
        await createController.createBatchSocialExports({ platforms, cropStrategy, timelineRevisionId });
      },
    }),
    [activeSession.aspectRatio, activeSession.conversationId, activeSession.projectId, activeSession.projectTitle, activeSession.title, activeSessionId, addToast, createController, editController, isMockMode, pushNavEntry, reController, reUpload, resolvedComposerMode],
  );

  // Sync real-time RE analyzer / extraction / preview updates IN PLACE inside chat message artifacts + persist
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;
  const lastSyncedReSigRef = useRef<string>('');
  useEffect(() => {
    lastSyncedReSigRef.current = '';
  }, [activeSession.conversationId]);

  const lastSyncedEditSigRef = useRef<string>('');
  useEffect(() => {
    lastSyncedEditSigRef.current = '';
  }, [activeSession.conversationId, activeSession.projectId]);

  // Sync real-time Edit Mode intake & project picker updates IN PLACE inside chat message artifacts
  useEffect(() => {
    if (isMockMode || !activeSession.conversationId || !editModeAuthorized) return;
    const rows = Array.isArray(editController.mediaData?.media) ? editController.mediaData.media : [];
    const segRows = Array.isArray(editController.mediaData?.segments) ? editController.mediaData.segments : [];
    const trRows = Array.isArray(editController.mediaData?.transcripts) ? editController.mediaData.transcripts : [];
    const styRows = Array.isArray(editController.stylesList) ? editController.stylesList : [];
    const selSty = editController.selectedStyleDetail;
    const briefsRows = Array.isArray(editController.briefs) ? editController.briefs : [];
    const curSbRev = editController.sbData?.revisions?.[0] ?? null;
    const sbApproval = editController.sbData?.latestApproval ?? null;
    const sbRow = editController.sbData?.storyboard ?? null;
    const editJobsList = Array.isArray(editController.jobs) ? editController.jobs : [];
    const tlRow = (editController as any).tlData?.timeline ?? null;
    const tlRevs = Array.isArray((editController as any).tlData?.revisions) ? (editController as any).tlData.revisions : [];
    const tlProps = Array.isArray((editController as any).tlData?.proposals) ? (editController as any).tlData.proposals : [];
    const sig = JSON.stringify({
      pid: activeSession.projectId ?? null,
      scount: sessions.length,
      media: rows.map((m: any) => ({
        id: m.id,
        role: m.media_role,
        rights: Boolean(m.rights_confirmed),
        st: m.inspection_status,
        origin: m.source_origin,
        flat: Boolean(m.is_flattened_warning),
      })),
      segs: segRows.map((s: any) => `${s.id}:${s.segment_kind}:${s.camera_framing}:${Boolean(s.is_best_take)}`),
      trs: trRows.map((t: any) => `${t.id}:${t.status}:${String(t.updated_at || '')}`),
      styles: styRows.map((st: any) => `${st.id}:${st.current_revision_id}:${Boolean(st.is_archived)}:${st.updated_at}`),
      selStyle: selSty ? `${selSty.style?.id}:${selSty.revisions?.length ?? 0}:${selSty.style?.current_revision_id}` : null,
      briefs: briefsRows.map((b: any) => `${b.id}:${b.updated_at}:${b.status}`),
      sb: curSbRev
        ? `${curSbRev.id}:${curSbRev.revision_number}:${curSbRev.content_hash}:${sbRow?.status}:${sbRow?.approved_revision_id}:${sbApproval?.id || ''}:${editController.sbData?.revisions?.length ?? 0}`
        : null,
      jobs: editJobsList.map((j: any) => `${j.id}:${j.status}:${j.progress_pct}:${j.current_stage}:${Boolean(j.editorialQa?.userAccepted)}`),
      tl: tlRow
        ? `${tlRow.id}:${tlRow.current_revision_id}:${tlRevs.length}:${tlProps.map((p: any) => `${p.id}:${p.status}`).join(',')}`
        : null,
      cache: (editController as any).cacheStatus
        ? `${(editController as any).cacheStatus.totalCachedEntries}:${(editController as any).cacheStatus.warmDagNodesCount}:${(editController as any).cacheStatus.graphStatus}`
        : null,
      intel: (editController as any).intelligenceData
        ? `${(editController as any).intelligenceData.takeGroups?.length ?? 0}:${(editController as any).intelligenceData.unusedRecommendations?.length ?? 0}:${(editController as any).intelligenceData.pacingIssues?.length ?? 0}:${(editController as any).intelligenceData.beatAnalysis?.bpm ?? ''}`
        : null,
      exportsSig: (editController.exportsData?.exports || []).map((e: any) => `${e.id}:${e.status}:${e.output_checksum || ''}`).join(','),
      rel: (editController as any).reliabilityData?.audit
        ? `${Boolean((editController as any).reliabilityData.audit.readyForProductionExport)}:${(editController as any).reliabilityData.audit.staleJobsCount}:${(editController as any).reliabilityData.audit.completedExportsCount}`
        : null,
      sel: selectionContext ?? null,
    });
    if (sig === lastSyncedEditSigRef.current) return;

    const currentMsgs = messagesRef.current;
    const targetMsg = [...currentMsgs]
      .reverse()
      .find(
        (m) =>
          m.role === 'assistant' &&
          Array.isArray(m.structuredParts?.generativeArtifacts) &&
          m.structuredParts!.generativeArtifacts.some(
            (a: any) =>
              a &&
              typeof a.id === 'string' &&
              (a.id.startsWith('gen-edit-intake-') ||
                a.id.startsWith('gen-edit-projects-') ||
                a.id.startsWith('gen-edit-analysis-') ||
                a.id.startsWith('gen-edit-style-') ||
                a.id.startsWith('gen-edit-plan-') ||
                a.id.startsWith('gen-edit-storyboard-') ||
                a.id.startsWith('gen-edit-execution-') ||
                a.id.startsWith('gen-edit-qa-preview-') ||
                a.id.startsWith('gen-edit-tl-proposals-') ||
                a.id.startsWith('gen-edit-intelligence-') ||
                a.id.startsWith('gen-edit-exports-')),
          ),
      );
    if (!targetMsg) return;

    lastSyncedEditSigRef.current = sig;
    const existingList = (targetMsg.structuredParts!.generativeArtifacts as any[]) || [];
    const nextToMerge: any[] = [];

    for (const item of existingList) {
      if (!item || typeof item.id !== 'string') continue;
      const nextRev = (typeof item.revision === 'number' ? item.revision : 1) + 1;
      if (item.type === 'media_intake' && activeSession.projectId) {
        nextToMerge.push(
          buildMediaIntakeArtifactFromEditController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            aspectRatio: activeSession.aspectRatio,
            editController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'footage_analysis' && activeSession.projectId) {
        nextToMerge.push(
          buildFootageAnalysisArtifactFromEditController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            editController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_style_recipe') {
        nextToMerge.push(
          buildEditStyleRecipeArtifactFromController({
            projectId: activeSession.projectId ?? null,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            editController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_plan' && activeSession.projectId) {
        nextToMerge.push(
          buildEditPlanArtifactFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            aspectRatio: activeSession.aspectRatio,
            editController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_storyboard' && activeSession.projectId) {
        nextToMerge.push(
          buildEditStoryboardArtifactFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            aspectRatio: activeSession.aspectRatio,
            editController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_execution' && activeSession.projectId) {
        nextToMerge.push(
          buildEditExecutionArtifactFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            editController,
            revision: nextRev,
            existingId: item.id,
            existingWorkerStatus: item.payload?.workerStatus,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_qa_preview' && activeSession.projectId) {
        nextToMerge.push(
          buildEditQaPreviewArtifactFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            editController,
            revision: nextRev,
            existingId: item.id,
            existingOriginalSources: item.payload?.originalSources,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_timeline_proposals' && activeSession.projectId) {
        nextToMerge.push(
          buildEditTimelineProposalsArtifactFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            editController,
            revision: nextRev,
            existingId: item.id,
            activeSelection: selectionContext
              ? {
                  clipIds: selectionContext.clipIds,
                  sceneIds: selectionContext.sceneIds,
                  trackIds: selectionContext.trackIds,
                  timeRangeSec: selectionContext.timeRangeSec ?? null,
                  sourceLabel: selectionContext.sourceLabel ?? null,
                }
              : null,
            existingWorkerEnabled: item.payload?.workerEnabled,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_intelligence' && activeSession.projectId) {
        nextToMerge.push(
          buildEditIntelligenceArtifactFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            editController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'edit_exports' && activeSession.projectId) {
        nextToMerge.push(
          buildEditExportsArtifactFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
            editController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'project_picker') {
        nextToMerge.push(
          buildProjectPickerArtifactFromSessions({
            conversationId: activeSession.conversationId,
            activeProjectId: activeSession.projectId,
            sessions,
            existingPayload: item.payload,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      }
    }

    if (
      activeSession.projectId &&
      existingList.some((a) => a?.type === 'project_picker') &&
      !nextToMerge.some((a) => a?.type === 'media_intake')
    ) {
      nextToMerge.push(
        buildMediaIntakeArtifactFromEditController({
          projectId: activeSession.projectId,
          projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
          aspectRatio: activeSession.aspectRatio,
          editController,
          revision: 1,
          defaultOpen: true,
        }),
      );
    }

    const inspectedCount = rows.filter((m: any) => m.inspection_status === 'ready').length;
    if (
      activeSession.projectId &&
      inspectedCount > 0 &&
      existingList.some((a) => a?.type === 'media_intake') &&
      !nextToMerge.some((a) => a?.type === 'footage_analysis')
    ) {
      nextToMerge.push(
        buildFootageAnalysisArtifactFromEditController({
          projectId: activeSession.projectId,
          projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
          editController,
          revision: 1,
          defaultOpen: true,
        }),
      );
    }

    if (
      activeSession.projectId &&
      tlRow &&
      (existingList.some((a) => a?.type === 'edit_qa_preview' || a?.type === 'edit_execution') || tlProps.length > 0) &&
      !nextToMerge.some((a) => a?.type === 'edit_timeline_proposals')
    ) {
      nextToMerge.push(
        buildEditTimelineProposalsArtifactFromController({
          projectId: activeSession.projectId,
          projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
          editController,
          revision: 1,
          activeSelection: selectionContext
            ? {
                clipIds: selectionContext.clipIds,
                sceneIds: selectionContext.sceneIds,
                trackIds: selectionContext.trackIds,
                timeRangeSec: selectionContext.timeRangeSec ?? null,
                sourceLabel: selectionContext.sourceLabel ?? null,
              }
            : null,
          defaultOpen: true,
        }),
      );
    }

    if (nextToMerge.length === 0) return;
    const upserted = upsertGenerativeArtifactsInMessages(currentMsgs, nextToMerge, targetMsg.id);
    if (upserted.updatedMessageId) {
      setMessages(upserted.messages);
      void workspaceApi
        .updateMessageArtifacts(
          activeSession.conversationId,
          upserted.updatedMessageId,
          upserted.nextArtifacts,
        )
        .catch(() => {});
    }
  }, [
    activeSession.aspectRatio,
    activeSession.conversationId,
    activeSession.projectId,
    activeSession.projectTitle,
    activeSession.title,
    editController,
    editController.mediaData,
    editController.stylesList,
    editController.selectedStyleDetail,
    editController.briefs,
    editController.sbData,
    editController.jobs,
    (editController as any).tlData,
    (editController as any).cacheStatus,
    (editController as any).intelligenceData,
    (editController as any).reliabilityData,
    editController.exportsData,
    selectionContext,
    editModeAuthorized,
    isMockMode,
    sessions,
  ]);

  useEffect(() => {
    if (isMockMode || !activeSession.conversationId) return;
    const snap = extractSnapshotFromController(reController, activeSession.conversationId);
    if (!snap) return;

    const sig = JSON.stringify({
      jobId: snap.job?.id ?? null,
      jobStatus: snap.job?.status ?? null,
      jobStage: snap.job?.current_stage ?? null,
      jobPct: snap.job?.progress_pct ?? null,
      styleId: snap.styleId,
      revNum: snap.revisionNumber,
      styleName: snap.styleName,
      vis: snap.visibilityTag,
      dim: snap.dimensionTag,
      progPct: snap.progress?.overallPct ?? null,
      progDone: snap.progress?.completedCount ?? null,
      covPct: snap.coverage?.overallApplicableCoveragePct ?? null,
      previewId: snap.latestPreview?.id ?? null,
      previewQa: snap.latestPreview?.qa_passed ?? null,
      approvalId: snap.approval?.id ?? null,
      capsLen: Array.isArray(snap.capabilities) ? snap.capabilities.length : 0,
      domainKeys: snap.domainStates ? JSON.stringify(snap.domainStates) : null,
      artCount: Array.isArray(snap.analysisArtifacts) ? snap.analysisArtifacts.length : 0,
      libSig: snap.library
        ? `${snap.library.myStyles.length}:${snap.library.templates.length}:${snap.library.catalogStyles.length}:${snap.library.adminSubmissions.length}`
        : null,
    });
    if (sig === lastSyncedReSigRef.current) return;

    const currentMsgs = messagesRef.current;
    const targetMsg = [...currentMsgs]
      .reverse()
      .find(
        (m) =>
          m.role === 'assistant' &&
          Array.isArray(m.structuredParts?.generativeArtifacts) &&
          m.structuredParts!.generativeArtifacts.some(
            (a: any) =>
              a &&
              typeof a.id === 'string' &&
              (a.id.startsWith('gen-re-progress-') ||
                a.id.startsWith('gen-re-style-') ||
                a.id.startsWith('gen-re-domains-') ||
                a.id.startsWith('gen-re-forensic-') ||
                a.id.startsWith('gen-re-library-')),
          ),
      );
    if (!targetMsg) return;

    lastSyncedReSigRef.current = sig;
    const existingList = (targetMsg.structuredParts!.generativeArtifacts as any[]) || [];
    const nextToMerge: any[] = [];

    for (const item of existingList) {
      if (!item || typeof item.id !== 'string') continue;
      const nextRev = (typeof item.revision === 'number' ? item.revision : 1) + 1;
      if (item.type === 'progress_tracker') {
        const built = buildProgressTrackerArtifact(snap, nextRev);
        nextToMerge.push({
          ...built,
          id: item.id,
          defaultOpen: Boolean(item.defaultOpen || built.defaultOpen),
        });
      } else if (item.type === 'style_artifact') {
        const built = buildStyleArtifactCard(snap, nextRev);
        nextToMerge.push({
          ...built,
          id: item.id,
          defaultOpen: Boolean(item.defaultOpen || built.defaultOpen),
        });
      } else if (item.type === 'domain_intelligence') {
        const built = buildDomainIntelligenceArtifact(snap, nextRev, Boolean(item.defaultOpen));
        nextToMerge.push({ ...built, id: item.id });
      } else if (item.type === 'forensic_report') {
        const built = buildForensicReportArtifact(snap, nextRev, Boolean(item.defaultOpen));
        nextToMerge.push({ ...built, id: item.id });
      } else if (item.type === 'style_library') {
        const built = buildStyleLibraryArtifact(snap, nextRev, Boolean(item.defaultOpen));
        nextToMerge.push({ ...built, id: item.id });
      }
    }

    if (
      activeSession.projectId &&
      existingList.some((a) => a?.type === 'project_picker') &&
      !nextToMerge.some((a) => a?.type === 'media_intake')
    ) {
      nextToMerge.push(
        buildMediaIntakeArtifactFromEditController({
          projectId: activeSession.projectId,
          projectTitle: activeSession.projectTitle || activeSession.title || 'Edit Project',
          aspectRatio: activeSession.aspectRatio,
          editController,
          revision: 1,
          defaultOpen: true,
        }),
      );
    }

    if (nextToMerge.length === 0) return;
    const upserted = upsertGenerativeArtifactsInMessages(currentMsgs, nextToMerge, targetMsg.id);
    if (upserted.updatedMessageId) {
      setMessages(upserted.messages);
      void workspaceApi
        .updateMessageArtifacts(
          activeSession.conversationId,
          upserted.updatedMessageId,
          upserted.nextArtifacts,
        )
        .catch(() => {});
    }
  }, [
    activeSession.conversationId,
    reController.job,
    reController.progressData,
    reController.styleDetail,
    reController.setDetail,
    reController.caps,
    reController.selectedStyleId,
    reController.myStyles,
    reController.templates,
    reController.catalog,
    reController.adminSubs,
    reController.userRole,
  ]);

  const lastSyncedCreateSigRef = useRef<string>('');
  useEffect(() => {
    lastSyncedCreateSigRef.current = '';
  }, [activeSession.conversationId, activeSession.projectId]);

  // Sync live Create Mode progress tracker updates IN PLACE inside chat message artifacts
  useEffect(() => {
    if (isMockMode || !activeSession.conversationId || !createModeAuthorized) return;
    const sig = JSON.stringify({
      pid: activeSession.projectId ?? null,
      stage: createController.contextData?.currentStage ?? '',
      brands: createController.brandProfiles?.length ?? 0,
      brandDetailRev: createController.selectedBrandDetail?.revisions?.[0]?.id ?? null,
      brandSources: createController.selectedBrandDetail?.sources?.length ?? 0,
      brandApproved: createController.selectedBrandDetail?.profile?.approved_revision_id ?? null,
      ideas: (createController.researchData?.ideas || []).slice(0, 25).map((i: any) => `${i.id}:${i.status}:${i.calendar_date || ''}:${i.updated_at || ''}`),
      runsCount: createController.researchData?.runs?.length ?? 0,
      campaigns: (createController.campaigns || []).slice(0, 10).map((c: any) => `${c.id}:${c.status}:${c.updated_at || ''}`),
      wsProfiles: (createController.writingStylesData?.profiles || []).slice(0, 10).map((p: any) => `${p.id}:${p.updated_at || ''}`),
      wsCal: createController.activeCalibration
        ? `${createController.activeCalibration.targetWordCount}:${createController.activeCalibration.targetDurationSec}:${createController.activeCalibration.expectedWpm}`
        : null,
      script: createController.activeScriptRev
        ? `${createController.activeScriptRev.id}:${Boolean(createController.activeScriptRev.is_approved)}:${createController.activeScript?.actual_count ?? 0}:${createController.scriptsData?.revisions?.length ?? 0}`
        : null,
      vo: createController.voiceData?.sessions?.[0]
        ? `${createController.voiceData.sessions[0].id}:${createController.voiceData.sessions[0].status}:${createController.voiceData.sessions[0].content_hash || ''}:${createController.voiceData.sessions[0].combined_asset_id || ''}:${createController.voiceData.sessions[0].measured_duration_sec ?? 0}`
        : null,
      voAudition: createController.lastVoiceAudition?.audioUrl ?? null,
      visuals: (createController.assetsData?.styles || []).slice(0, 8).map((v: any) => `${v.id}:${v.version}:${Boolean(v.is_approved)}:${v.content_hash || ''}`),
      assets: (createController.assetsData?.assets || []).slice(0, 25).map((a: any) => `${a.id}:${a.category}:${Boolean(a.rights_confirmed)}:${Boolean(a.archived)}`),
      chars: (createController.assetsData?.characters || []).slice(0, 10).map((c: any) => `${c.id}:${c.current_revision_id || ''}:${c.approved_revision_id || ''}:${c.status}`),
      cont: Object.entries(createController.continuityReports || {}).map(([k, r]: [string, any]) => `${k}:${r.status}:${r.draftRevisionNumber}`),
      sb: createController.activeStoryboard
        ? `${createController.activeStoryboard.id}:${createController.activeStoryboard.status}:${createController.activeStoryboard.current_revision_id || ''}:${createController.activeStoryboardRev?.revision_number ?? 0}:${String(createController.activeStoryboardRev?.locked_scene_ids_json || '')}:${String(createController.activeStoryboardRev?.approved_scene_ids_json || '')}`
        : null,
      graph: createController.compiledGraph
        ? `${createController.compiledGraph.id || createController.compiledGraph.graphId || ''}:${createController.compiledGraph.graph_hash || createController.compiledGraph.graphHash || ''}:${JSON.stringify(createController.compiledGraph.nodes || '').slice(0, 120)}`
        : null,
      plan: createController.videoState?.approval
        ? `${createController.videoState.approval.approval_status}:${createController.videoState.approval.plan_hash || ''}`
        : null,
      render: createController.renderJobs?.[0]
        ? `${createController.renderJobs[0].id}:${createController.renderJobs[0].status}:${createController.renderJobs[0].progress}:${createController.monitorData?.events?.length ?? 0}:${createController.monitorData?.mainOutput?.id || ''}`
        : `none:${Boolean(createController.preflightResult?.ok)}`,
      timeline: createController.activeTimeline
        ? `${createController.activeTimeline.id}:${createController.activeTimeline.current_revision_id || ''}:${createController.timelineClips.length}:${Boolean(createController.timelinesData?.activeCursor?.canUndo)}:${Boolean(createController.timelinesData?.activeCursor?.canRedo)}`
        : null,
      exports: (createController.exportsData?.exports || []).slice(0, 12).map((e: any) => `${e.id}:${e.status}:${e.outputChecksum || ''}`),
    });
    if (sig === lastSyncedCreateSigRef.current) return;

    const currentMsgs = messagesRef.current;
    const targetMsg = [...currentMsgs]
      .reverse()
      .find(
        (m) =>
          m.role === 'assistant' &&
          Array.isArray(m.structuredParts?.generativeArtifacts) &&
          m.structuredParts!.generativeArtifacts.some(
            (a: any) =>
              a &&
              typeof a.id === 'string' &&
              (a.id.startsWith('gen-create-progress-') ||
                a.id.startsWith('gen-create-brand-') ||
                a.id.startsWith('gen-create-research-') ||
                a.id.startsWith('gen-create-campaign-') ||
                a.id.startsWith('gen-create-style-') ||
                a.id.startsWith('gen-create-script-') ||
                a.id.startsWith('gen-create-voiceover-') ||
                a.id.startsWith('gen-create-visual-') ||
                a.id.startsWith('gen-create-assets-') ||
                a.id.startsWith('gen-create-storyboard-') ||
                a.id.startsWith('gen-create-monitor-') ||
                a.id.startsWith('gen-create-preview-') ||
                a.id.startsWith('gen-create-timeline-') ||
                a.id.startsWith('gen-create-exports-')),
          ),
      );
    if (!targetMsg) return;

    lastSyncedCreateSigRef.current = sig;
    const existingList = (targetMsg.structuredParts!.generativeArtifacts as any[]) || [];
    const nextToMerge: any[] = [];
    for (const item of existingList) {
      if (!item || typeof item.id !== 'string') continue;
      const nextRev = (typeof item.revision === 'number' ? item.revision : 1) + 1;
      if (item.type === 'create_progress_tracker') {
        nextToMerge.push(
          buildCreateProgressTrackerFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Create Project',
            aspectRatio: activeSession.aspectRatio,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_brand_intelligence') {
        nextToMerge.push(
          buildCreateBrandIntelligenceFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Create Project',
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_research_hub') {
        nextToMerge.push(
          buildCreateResearchHubFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_campaign_brief') {
        nextToMerge.push(
          buildCreateCampaignBriefFromController({
            projectId: activeSession.projectId,
            aspectRatio: activeSession.aspectRatio,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_writing_style') {
        nextToMerge.push(
          buildCreateWritingStyleFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_script_studio') {
        nextToMerge.push(
          buildCreateScriptStudioFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_voiceover_studio') {
        nextToMerge.push(
          buildCreateVoiceoverStudioFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_visual_profile') {
        nextToMerge.push(
          buildCreateVisualProfileFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_asset_library') {
        nextToMerge.push(
          buildCreateAssetLibraryFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_storyboard_studio') {
        nextToMerge.push(
          buildCreateStoryboardStudioFromController({
            projectId: activeSession.projectId,
            projectTitle: activeSession.projectTitle || activeSession.title || 'Create Project',
            aspectRatio: activeSession.aspectRatio,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_render_monitor') {
        nextToMerge.push(
          buildCreateRenderMonitorFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_video_preview') {
        const pv = buildCreateVideoPreviewFromController({
          projectId: activeSession.projectId,
          createController,
          revision: nextRev,
          existingId: item.id,
          defaultOpen: Boolean(item.defaultOpen ?? true),
        });
        if (pv) nextToMerge.push(pv);
      } else if (item.type === 'create_timeline_editor') {
        nextToMerge.push(
          buildCreateTimelineEditorFromController({
            projectId: activeSession.projectId,
            aspectRatio: activeSession.aspectRatio,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      } else if (item.type === 'create_export_hub') {
        nextToMerge.push(
          buildCreateExportHubFromController({
            projectId: activeSession.projectId,
            createController,
            revision: nextRev,
            existingId: item.id,
            defaultOpen: Boolean(item.defaultOpen ?? true),
          }),
        );
      }
    }
    if (nextToMerge.length === 0) return;

    const upserted = upsertGenerativeArtifactsInMessages(currentMsgs, nextToMerge, targetMsg.id);
    if (upserted.updatedMessageId) {
      setMessages(upserted.messages);
      void workspaceApi
        .updateMessageArtifacts(
          activeSession.conversationId,
          upserted.updatedMessageId,
          upserted.nextArtifacts,
        )
        .catch(() => {});
    }
  }, [
    activeSession.aspectRatio,
    activeSession.conversationId,
    activeSession.projectId,
    activeSession.projectTitle,
    activeSession.title,
    createController,
    createModeAuthorized,
    isMockMode,
  ]);

  // Reset project-scoped selection context whenever active project changes (prevents cross-project leakage)
  useEffect(() => {
    setSelectionContext(null);
  }, [activeSession.projectId]);

  const handleChangeComposerMode = useCallback(
    (nextMode: ComposerWorkspaceMode) => {
      const normalized = nextMode === 'auto' ? 'create' : nextMode;
      if (normalized === 'create' && !modeAuthRef.current.create) return;
      if (normalized === 'edit' && !modeAuthRef.current.edit) return;
      if (normalized === 'reverse_engineering' && !modeAuthRef.current.re) return;

      // Duplicate-mode guard: clicking already-active mode must not emit duplicate announcements or network calls.
      if (composerModeRef.current === normalized) return;

      composerModeRef.current = normalized;
      setComposerMode(normalized);
      setModeSelected(true);
      const convKey = activeSession.conversationId || activeSession.id;
      writeStoredComposerSelection({ modeSelected: true, planSelected }, convKey);

      const convId = activeSession.conversationId || activeSession.id;
      if (!isMockMode && convId && convId !== 'default' && hasConversation) {
        editModeApi
          .switchMode(convId, normalized)
          .then((res) => {
            serverConvModeRef.current.set(convId, normalized);
            if (res?.changed && res?.announcement) {
              const annMsg = mapApiMessage(res.announcement);
              setMessages((prev) =>
                prev.some((m) => m.id === annMsg.id) ? prev : [...prev, annMsg],
              );
            }
            if (normalized === 'create' && modeAuthRef.current.create) {
              void createController.refresh();
            } else if (normalized === 'edit' && modeAuthRef.current.edit) {
              void editController.refresh();
            } else if (normalized === 'reverse_engineering' && modeAuthRef.current.re) {
              void reController.refreshLibrary();
            }
          })
          .catch(() => {});
      }
    },
    [
      activeSession.conversationId,
      activeSession.id,
      createController,
      editController,
      hasConversation,
      planSelected,
      reController,
    ],
  );

  const handleClearComposerMode = useCallback(() => {
    setModeSelected(false);
    const convKey = activeSession.conversationId || activeSession.id;
    writeStoredComposerSelection({ modeSelected: false, planSelected }, convKey);
  }, [activeSession.conversationId, activeSession.id, planSelected]);

  const handleClearPlan = useCallback(() => {
    setPlanSelected(false);
    const convKey = activeSession.conversationId || activeSession.id;
    writeStoredComposerSelection({ modeSelected, planSelected: false }, convKey);
  }, [activeSession.conversationId, activeSession.id, modeSelected]);

  const handleUnlockWorkspaceModes = useCallback(
    async (modes: Array<'create' | 'edit'>) => {
      if (isMockMode || modes.length === 0) return;
      setUnlockingModes(true);
      try {
        const res = await composerApi.unlockModes(modes);
        const nextCreate: ComposerModeAccessState = {
          authorized: Boolean(res.create?.authorized),
          reason: res.create?.reason,
          killSwitchActive: Boolean(res.create?.killSwitchActive),
          canUnlockInWorkspace: Boolean(res.create?.canUnlockInWorkspace),
        };
        const nextEdit: ComposerModeAccessState = {
          authorized: Boolean(res.edit?.authorized),
          reason: res.edit?.reason,
          killSwitchActive: Boolean(res.edit?.killSwitchActive),
          canUnlockInWorkspace: Boolean(res.edit?.canUnlockInWorkspace),
        };
        const nextRe: ComposerModeAccessState = {
          authorized: Boolean(res.reverseEngineering?.authorized),
          reason: res.reverseEngineering?.reason,
          killSwitchActive: Boolean(res.reverseEngineering?.killSwitchActive),
        };
        modeAuthRef.current = {
          create: nextCreate.authorized,
          edit: nextEdit.authorized,
          re: nextRe.authorized,
        };
        setCreateModeAccess(nextCreate);
        setEditModeAccess(nextEdit);
        setReModeAccess(nextRe);

        const nextActive: Exclude<ComposerWorkspaceMode, 'auto'> =
          modes.includes('create') && nextCreate.authorized
            ? 'create'
            : modes.includes('edit') && nextEdit.authorized
              ? 'edit'
              : composerModeRef.current;

        if (
          (nextActive === 'create' && nextCreate.authorized) ||
          (nextActive === 'edit' && nextEdit.authorized)
        ) {
          composerModeRef.current = nextActive;
          setComposerMode(nextActive);
          setModeSelected(true);
          const convKey = activeSession.conversationId || activeSession.id;
          writeStoredComposerSelection({ modeSelected: true, planSelected }, convKey);
          const convId = activeSession.conversationId || activeSession.id;
          if (convId && hasConversation) {
            editModeApi.switchMode(convId, nextActive).catch(() => {});
          }
        }

        addToast(
          modes.length === 2 ? 'Create & Edit unlocked' : `${nextActive === 'edit' ? 'Edit' : 'Create'} mode unlocked`,
          'Production capabilities are now active in your conversation.',
        );
      } catch (err: any) {
        addToast(
          'Unable to unlock mode',
          err?.message || 'Permission or release gate check blocked unlock.',
          'error',
        );
      } finally {
        setUnlockingModes(false);
      }
    },
    [
      activeSession.conversationId,
      activeSession.id,
      addToast,
      hasConversation,
      planSelected,
    ],
  );

  useEffect(() => {
    switchModeFromStyleRef.current = (targetMode: 'create' | 'edit') => {
      void (async () => {
        if (targetMode === 'create' && !modeAuthRef.current.create) {
          if (createModeAccess.canUnlockInWorkspace && !createModeAccess.killSwitchActive) {
            await handleUnlockWorkspaceModes(['create']);
          }
        } else if (targetMode === 'edit' && !modeAuthRef.current.edit) {
          if (editModeAccess.canUnlockInWorkspace && !editModeAccess.killSwitchActive) {
            await handleUnlockWorkspaceModes(['edit']);
          }
        }
        const authorized =
          targetMode === 'create' ? modeAuthRef.current.create : modeAuthRef.current.edit;
        if (!authorized) {
          addToast('Capability locked', 'Enable Create/Edit capabilities from the account menu first.', 'info');
          return;
        }
        handleChangeComposerMode(targetMode);
        setSessions((prev) =>
          prev.map((s) => (s.id === activeSessionId ? { ...s, editingMode: targetMode === 'edit' } : s)),
        );
        if (targetMode === 'create') {
          void createController.refresh();
        } else {
          void editController.refresh();
        }
      })();
    };
  }, [
    activeSessionId,
    addToast,
    createController,
    createModeAccess.canUnlockInWorkspace,
    createModeAccess.killSwitchActive,
    editController,
    editModeAccess.canUnlockInWorkspace,
    editModeAccess.killSwitchActive,
    handleChangeComposerMode,
    handleUnlockWorkspaceModes,
  ]);

  const flushPendingDeltas = useCallback(() => {
    if (deltaRafRef.current !== null) {
      window.cancelAnimationFrame(deltaRafRef.current);
      deltaRafRef.current = null;
    }
    const entries = [...pendingDeltasRef.current.entries()];
    if (entries.length === 0) return;
    pendingDeltasRef.current.clear();
    setMessages((prev) =>
      prev.map((m) => {
        const pair = entries.find(([id]) => id === m.id);
        if (!pair) return m;
        return { ...m, content: `${m.content}${pair[1]}` };
      }),
    );
  }, []);

  const scheduleDeltaFlush = useCallback(() => {
    if (deltaRafRef.current !== null) return;
    deltaRafRef.current = window.requestAnimationFrame(() => {
      deltaRafRef.current = null;
      flushPendingDeltas();
    });
  }, [flushPendingDeltas]);

  const applyStreamEvent = useCallback(
    (ev: ChatStreamEvent) => {
      if (ev.seq > lastSeqRef.current) lastSeqRef.current = ev.seq;
      const msgId = ev.messageId;
      if (!msgId) return;

      if (ev.type === 'message.start') {
        if (ev.runId) {
          activeRunIdRef.current = ev.runId;
          setActiveRunId(ev.runId);
          setIsStreaming(true);
        }
        setMessages((prev) => {
          if (prev.some((m) => m.id === msgId)) {
            return prev.map((m) =>
              m.id === msgId
                ? {
                    ...m,
                    status: 'streaming',
                    isStreaming: true,
                    runId: ev.runId ?? m.runId,
                    parentMessageId: ev.payload?.parentMessageId ?? m.parentMessageId,
                    branchId: ev.payload?.branchId ?? m.branchId,
                  }
                : m,
            );
          }
          return [
            ...prev,
            {
              id: msgId,
              role: 'assistant',
              content: '',
              timestamp: new Date(ev.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
              status: 'streaming',
              isStreaming: true,
              parts: [],
              runId: ev.runId ?? null,
              parentMessageId: ev.payload?.parentMessageId ?? null,
              branchId: ev.payload?.branchId ?? null,
            },
          ];
        });
        return;
      }

      if (ev.type === 'text.delta') {
        const delta = typeof ev.payload?.delta === 'string' ? ev.payload.delta : '';
        if (!delta) return;
        const cur = pendingDeltasRef.current.get(msgId) ?? '';
        pendingDeltasRef.current.set(msgId, `${cur}${delta}`);
        scheduleDeltaFlush();
        return;
      }

      if (ev.type === 'activity.start' || ev.type === 'activity.update' || ev.type === 'activity.end') {
        const actId = String(ev.payload?.activityId || ev.eventId);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msgId) return m;
            const nextParts: MessagePart[] = Array.isArray(m.parts) ? [...m.parts] : [];
            const idx = nextParts.findIndex((p) => p?.type === 'activity' && String(p.data?.activityId || p.id) === actId);
            const nextStatus =
              ev.type === 'activity.end'
                ? (ev.payload?.status || 'done')
                : (ev.payload?.status || 'running');
            if (idx === -1) {
              nextParts.push({
                version: 1,
                id: actId,
                type: 'activity',
                data: {
                  activityId: actId,
                  label: ev.payload?.label || 'Working',
                  groupId: ev.payload?.groupId,
                  detail: ev.payload?.detail,
                  progressCurrent: ev.payload?.progressCurrent,
                  progressTotal: ev.payload?.progressTotal,
                  status: nextStatus,
                  elapsedMs: ev.payload?.elapsedMs,
                  summary: ev.payload?.summary,
                  warnings: ev.payload?.warnings,
                },
              });
            } else {
              nextParts[idx] = {
                ...nextParts[idx],
                data: {
                  ...nextParts[idx].data,
                  ...ev.payload,
                  activityId: actId,
                  status: nextStatus,
                },
              };
            }
            return { ...m, parts: nextParts };
          }),
        );
        return;
      }

      if (ev.type === 'plan.update') {
        const planId = String(ev.payload?.planId || 'plan_main');
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msgId) return m;
            const nextParts: MessagePart[] = Array.isArray(m.parts) ? [...m.parts] : [];
            const idx = nextParts.findIndex((p) => p?.type === 'plan' && String(p.data?.planId || p.id) === planId);
            const part: MessagePart = {
              version: 1,
              id: planId,
              type: 'plan',
              data: { ...ev.payload, planId },
            };
            if (idx === -1) nextParts.push(part);
            else nextParts[idx] = part;
            return { ...m, parts: nextParts };
          }),
        );
        return;
      }

      if (ev.type === 'artifact.create' || ev.type === 'artifact.update' || ev.type === 'artifact.collapse') {
        const art = ev.payload?.artifact;
        const artId = art?.id || ev.payload?.artifactId;
        if (!artId) return;
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msgId) return m;
            const sp = (m.structuredParts || {}) as any;
            const list: any[] = Array.isArray(sp.generativeArtifacts) ? [...sp.generativeArtifacts] : [];
            const idx = list.findIndex((item) => item?.id === artId);
            if (ev.type === 'artifact.collapse') {
              if (idx !== -1) {
                list[idx] = {
                  ...list[idx],
                  status: 'collapsed',
                  summaryLabel: ev.payload?.summaryLabel || ev.payload?.summary || list[idx].title,
                };
              }
            } else if (art) {
              if (idx === -1) list.push(art);
              else if ((art.revision ?? 0) >= (list[idx]?.revision ?? 0)) list[idx] = art;
            }
            return { ...m, structuredParts: { ...sp, generativeArtifacts: list } };
          }),
        );
        return;
      }

      if (ev.type === 'approval.request' || ev.type === 'approval.resolve') {
        const approvalId = String(ev.payload?.approvalId || ev.eventId);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msgId) return m;
            const nextParts: MessagePart[] = Array.isArray(m.parts) ? [...m.parts] : [];
            const idx = nextParts.findIndex((p) => p?.type === 'approval_request' && String(p.data?.approvalId) === approvalId);
            if (ev.type === 'approval.request') {
              const part: MessagePart = { version: 1, id: approvalId, type: 'approval_request', data: { ...ev.payload, approvalId } };
              if (idx === -1) nextParts.push(part);
              else nextParts[idx] = part;
            } else if (idx !== -1) {
              nextParts[idx] = {
                ...nextParts[idx],
                data: {
                  ...nextParts[idx].data,
                  status: ev.payload?.status || 'approved',
                  chosenOptionId: ev.payload?.chosenOptionId,
                },
              };
            }
            return { ...m, parts: nextParts };
          }),
        );
        return;
      }

      if (ev.type === 'error') {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== msgId) return m;
            const nextParts: MessagePart[] = Array.isArray(m.parts) ? [...m.parts] : [];
            nextParts.push({
              version: 1,
              id: ev.eventId,
              type: 'error',
              data: { ...ev.payload },
            });
            return {
              ...m,
              parts: nextParts,
              error: String(ev.payload?.message || 'Unable to generate response.'),
              errorCode: ev.payload?.code ? String(ev.payload.code) : undefined,
              retryable: ev.payload?.retryable !== undefined ? Boolean(ev.payload.retryable) : true,
            };
          }),
        );
        return;
      }

      if (ev.type === 'message.end') {
        flushPendingDeltas();
        const finalStatus =
          ev.payload?.status === 'cancelled'
            ? 'cancelled'
            : ev.payload?.status === 'error'
              ? 'error'
              : 'complete';
        const isPartial = Boolean(ev.payload?.partial);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === msgId
              ? {
                  ...m,
                  status: finalStatus,
                  isStreaming: false,
                  partial: isPartial,
                  finalizedAt: ev.ts,
                }
              : m,
          ),
        );
        if (!ev.runId || ev.runId === activeRunIdRef.current) {
          activeRunIdRef.current = null;
          setActiveRunId(null);
          setIsStreaming(false);
          if (ev.conversationId) {
            tabSyncRef.current?.publish({
              kind: 'run.finished',
              conversationId: ev.conversationId,
              runId: ev.runId || '',
            });
          }
          // Refresh compaction metadata if server compacted this turn
          if (ev.payload?.compactedUpToSeq && ev.conversationId && !isMockMode) {
            void workspaceApi
              .listMessages(ev.conversationId, { limit: 1 })
              .then((r) => {
                if (r.compaction) setCompaction(r.compaction);
              })
              .catch(() => {});
          }
          // Drain next queued message sequentially after active run completes/stops
          if (queuedMessagesRef.current.length > 0) {
            const [nextQueued, ...rest] = queuedMessagesRef.current;
            queuedMessagesRef.current = rest;
            setQueuedMessages(rest);
            window.setTimeout(() => {
              void handleSendRef.current?.(
                nextQueued.text,
                nextQueued.payload?.attachments ?? [],
                nextQueued.payload?.format,
              );
            }, 0);
          }
        }
      }
    },
    [flushPendingDeltas, scheduleDeltaFlush],
  );

  const loadSession = useCallback(async (session: Session) => {
    const convId = session.conversationId || session.id;
    const reqId = ++sessionLoadReqRef.current;
    setLoadingSessionId(convId);
    try {
      const msgRes = await workspaceApi.listMessages(convId, { limit: 200 });
      if (reqId !== sessionLoadReqRef.current) return;
      if (msgRes.messages) {
        setMessages(msgRes.messages.map(mapApiMessage));
      }
      olderCursorRef.current = msgRes.nextCursor ?? null;
      setHasEarlierMessages(Boolean(msgRes.hasMore ?? msgRes.nextCursor));
      lastSeqRef.current = Number(msgRes.lastSeq ?? 0);
      setCompaction(msgRes.compaction ?? null);
      // Hydrate persistent per-conversation selections (server authoritative; localStorage fallback)
      const localSels = readLocalSelections(convId);
      setActiveSelections(localSels);
      void workspaceApi
        .listSelections(convId)
        .then((selRes) => {
          if (reqId !== sessionLoadReqRef.current) return;
          const serverSels = (selRes.selections || []) as ArtifactSelection[];
          setActiveSelections(serverSels);
          writeLocalSelections(convId, serverSels);
        })
        .catch(() => {});
      if (msgRes.activeRun?.id) {
        activeRunIdRef.current = msgRes.activeRun.id;
        setActiveRunId(msgRes.activeRun.id);
        setIsStreaming(true);
      } else {
        activeRunIdRef.current = null;
        setActiveRunId(null);
        setIsStreaming(false);
      }
      const convRes = await workspaceApi.getConversation(convId).catch(() => null);
      if (reqId !== sessionLoadReqRef.current) return;
      if (convRes?.conversation) {
        const c = convRes.conversation as any;
        if (c.direction_mode) setEditMode(c.direction_mode as EditMode);
        if (c.aspect_ratio || c.target_duration_sec) {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === convId
                ? {
                    ...s,
                    aspectRatio: (c.aspect_ratio || s.aspectRatio || '9:16') as AspectRatio,
                    durationSec: c.target_duration_sec ?? s.durationSec ?? 30,
                    branch: `${(c.aspect_ratio || s.aspectRatio || '9:16') as string} • ${c.target_duration_sec ?? s.durationSec ?? 30}s`,
                  }
                : s,
            ),
          );
        }
        const rawRestored = fromApiComposerMode(c.active_composer_mode);
        serverConvModeRef.current.set(convId, rawRestored);
        const auth = modeAuthRef.current;
        const effectiveRestored = resolveAuthorizedMode(rawRestored, auth);
        composerModeRef.current = effectiveRestored;
        setComposerMode(effectiveRestored);
        setCenterView('workspace');

        const savedSel = readStoredComposerSelection(convId);
        const inferredModeSelected =
          typeof savedSel.modeSelected === 'boolean'
            ? savedSel.modeSelected
            : c.active_composer_mode === 'edit' || c.active_composer_mode === 'reverse_engineering';
        const inferredPlanSelected =
          typeof savedSel.planSelected === 'boolean'
            ? savedSel.planSelected
            : c.direction_mode === 'auto' || c.direction_mode === 'plan';
        setModeSelected(inferredModeSelected);
        setPlanSelected(inferredPlanSelected);
      }
    } catch (err) {
      console.error('Failed to load session messages:', err);
    } finally {
      if (reqId === sessionLoadReqRef.current) {
        setLoadingSessionId(null);
      }
    }
  }, []);

  // Initial data load when running against real backend
  useEffect(() => {
    if (isMockMode) return;

    let isMounted = true;
    setComposerModesLoading(true);
    const initData = async () => {
      try {
        api.get<{ user: User }>('/api/auth/me').then((res) => {
          if (res?.user && isMounted) {
            setUser((prev) => ({
              ...prev,
              name: res.user.displayName || res.user.email.split('@')[0],
              email: res.user.email,
              role: res.user.role,
              plan: (res.user.plan === 'enterprise' ? 'Enterprise' : res.user.plan === 'pro' ? 'Pro' : 'Free') as any,
              isLoading: false,
            }));
          }
        }).catch(() => {
          if (isMounted) {
            setUser((prev) => ({ ...prev, isLoading: false }));
          }
        });

        api
          .get<{
            completedRenders?: number;
            storage?: { bytes?: number };
            quotas?: { rendersPerMonth?: number; storageBytes?: number };
          }>('/api/usage')
          .then((usageRes) => {
            if (usageRes && isMounted) {
              setUser((prev) => ({
                ...prev,
                rendersUsed: Number(usageRes.completedRenders ?? 0),
                rendersLimit: Number(usageRes.quotas?.rendersPerMonth ?? 20),
                storageUsedBytes: Number(usageRes.storage?.bytes ?? 0),
                storageLimitBytes: Number(usageRes.quotas?.storageBytes ?? 2 * 1024 * 1024 * 1024),
              }));
            }
          })
          .catch(() => {});

        const rePromise = reverseEngineeringApi.getCapabilities();
        const [createRes, editRes] = await Promise.allSettled([
          createModeApi.getCapabilities(),
          editModeApi.getCapabilities(),
        ]);
        if (!isMounted) return;
        const cr: ComposerModeAccessState = createRes.status === 'fulfilled'
          ? {
              authorized: Boolean(createRes.value?.authorized),
              reason: createRes.value?.reason,
              killSwitchActive: Boolean(createRes.value?.killSwitchActive),
              canUnlockInWorkspace: Boolean(createRes.value?.canUnlockInWorkspace),
            }
          : { authorized: false, reason: 'Internal-only access required' };
        const er: ComposerModeAccessState = editRes.status === 'fulfilled'
          ? {
              authorized: Boolean(editRes.value?.authorized),
              reason: editRes.value?.reason,
              killSwitchActive: Boolean(editRes.value?.killSwitchActive),
              canUnlockInWorkspace: Boolean(editRes.value?.canUnlockInWorkspace),
            }
          : { authorized: false, reason: 'Internal-only access required' };
        modeAuthRef.current = { create: cr.authorized, edit: er.authorized, re: modeAuthRef.current.re };
        setCreateModeAccess(cr);
        setEditModeAccess(er);
        if (!cr.authorized && er.authorized) {
          composerModeRef.current = 'edit';
          setComposerMode('edit');
        }

        const reRes = await rePromise.then(
          (value) => ({ status: 'fulfilled' as const, value }),
          () => ({ status: 'rejected' as const }),
        );
        if (!isMounted) return;
        const rr: ComposerModeAccessState = reRes.status === 'fulfilled'
          ? {
              authorized: Boolean(reRes.value?.authorized),
              reason: reRes.value?.reason,
              killSwitchActive: Boolean(reRes.value?.killSwitchActive),
            }
          : { authorized: false, reason: 'Reverse Engineering requires verification' };
        modeAuthRef.current = { create: cr.authorized, edit: er.authorized, re: rr.authorized };
        setReModeAccess(rr);
        if (!cr.authorized && !er.authorized && rr.authorized) {
          composerModeRef.current = 'reverse_engineering';
          setComposerMode('reverse_engineering');
        }
        setComposerModesLoading(false);

        const res = await workspaceApi.listProjects();
        if (!isMounted) return;
        if (res.projects && res.projects.length > 0) {
          // Fetch every conversation within each project so multiple chats per
          // project surface as separate sessions instead of only the default one.
          const perProject = await Promise.all(
            res.projects.map(async (p) => {
              if ((p.conversation_count || 0) <= 1) {
                return [mapProjectToSession(p)];
              }
              try {
                const convRes = await workspaceApi.listConversations(p.id);
                const convs = convRes.conversations || [];
                if (convs.length === 0) return [mapProjectToSession(p)];
                return convs.map((c) => mapConversationToSession(p, c));
              } catch {
                return [mapProjectToSession(p)];
              }
            })
          );
          const mapped = perProject.flat();
          setSessions(mapped);
          if (!userNavigatedRef.current) {
            suppressDockAnimRef.current = true;
            const first = mapped[0];
            setActiveSessionId(first.id);
            setCenterView('workspace');
            seedNavHistory({ sessionId: first.id, centerView: 'workspace' });
            await loadSession(first);
          }
        } else if (!userNavigatedRef.current) {
          suppressDockAnimRef.current = true;
          setSessions([]);
          setActiveSessionId('');
          setCenterView('home');
          seedNavHistory({ sessionId: '', centerView: 'home' });
          setMessages([]);
        }
      } catch (err) {
        console.warn('API unavailable or unauthorized, using mock data:', err);
      } finally {
        if (isMounted) {
          setComposerModesLoading(false);
          setInitialProjectsResolved(true);
        }
      }
    };

    initData();
    return () => { isMounted = false; };
  }, [loadSession, seedNavHistory]);

  const handleOpenNewChatHome = useCallback(() => {
    userNavigatedRef.current = true;
    suppressDockAnimRef.current = true;
    sessionLoadReqRef.current += 1;
    setLoadingSessionId(null);
    setReActiveJobId(null);
    setReActiveSetId(null);
    setReActiveStyleId(null);
    setActiveSessionId('');
    setMessages([]);
    setModeSelected(false);
    setPlanSelected(false);
    setCenterView('home');
    pushNavEntry({ sessionId: '', centerView: 'home' });
    void loadHomeVideos();
  }, [pushNavEntry, loadHomeVideos]);

  const handleOpenLibrary = useCallback(() => {
    userNavigatedRef.current = true;
    setCenterView('library');
    pushNavEntry({ sessionId: activeSessionId, centerView: 'library' });
  }, [activeSessionId, pushNavEntry]);

  // Subscribe to ordered SSE event stream for the active live conversation
  useEffect(() => {
    if (isMockMode || centerView !== 'workspace') return;
    const convId = activeSession.conversationId;
    if (!convId || loadingSessionId === convId) return;

    streamingConvIdRef.current = convId;
    const stream = createConversationStream({
      conversationId: convId,
      initialAfterSeq: lastSeqRef.current,
      onEvent: applyStreamEvent,
      onStatusChange: (status) => {
        if (streamingConvIdRef.current === convId) {
          setConnectionStatus(status);
        }
      },
    });
    stream.start();
    return () => {
      stream.close();
      flushPendingDeltas();
      if (streamingConvIdRef.current === convId) {
        streamingConvIdRef.current = '';
        setConnectionStatus('idle');
      }
    };
  }, [activeSession.conversationId, centerView, loadingSessionId, applyStreamEvent, flushPendingDeltas]);

  // Multi-tab consistency via BroadcastChannel (+ localStorage storage fallback)
  useEffect(() => {
    if (isMockMode) return;
    const sub = subscribeChatTabSync((syncMsg) => {
      const currentConvId = activeSession.conversationId;
      if (!currentConvId || syncMsg.conversationId !== currentConvId) return;
      if (syncMsg.kind === 'selection.changed') {
        void workspaceApi
          .listSelections(currentConvId)
          .then((selRes) => {
            const serverSels = (selRes.selections || []) as ArtifactSelection[];
            setActiveSelections(serverSels);
            writeLocalSelections(currentConvId, serverSels);
          })
          .catch(() => {});
        return;
      }
      if (syncMsg.kind === 'run.finished' || syncMsg.kind === 'branch.changed' || syncMsg.kind === 'conversation.updated') {
        void workspaceApi
          .listMessages(currentConvId, { limit: 200 })
          .then((res) => {
            if (res.messages) setMessages(res.messages.map(mapApiMessage));
            if (typeof res.lastSeq === 'number') {
              lastSeqRef.current = Math.max(lastSeqRef.current, res.lastSeq);
            }
            if (res.compaction !== undefined) setCompaction(res.compaction ?? null);
          })
          .catch(() => {});
      }
    });
    tabSyncRef.current = sub;
    return () => {
      sub.close();
      tabSyncRef.current = null;
    };
  }, [activeSession.conversationId]);

  // Keyboard shortcuts: Cmd/Ctrl+K (New chat), Cmd/Ctrl+B (Sidebar), Esc
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl + K opens the New chat home screen
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handleOpenNewChatHome();
      }
      // Cmd/Ctrl + B toggles Sidebar
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        handleToggleSidebar();
      }
      // Esc closes open modals or stops generation (avoid double-handling when Composer already handled Esc)
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (isStreaming) {
          handleStopStreaming();
        } else if (previewVideo) {
          setPreviewVideo(null);
        } else if (isPaletteOpen) {
          setIsPaletteOpen(false);
        } else if (isSettingsOpen) {
          setIsSettingsOpen(false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isStreaming, previewVideo, isPaletteOpen, isSettingsOpen, handleToggleSidebar, handleOpenNewChatHome]);

  // Toggle Theme handler
  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
    addToast('Theme switched', `Interface set to ${theme === 'dark' ? 'light' : 'dark'} mode`, 'info');
  };

  // New Video Project: single canonical entry point (merges former "New chat" + "New video")
  const handleNewProject = async () => {
    const defaultMode: Exclude<ComposerWorkspaceMode, 'auto'> = createModeAuthorized
      ? 'create'
      : editModeAuthorized
        ? 'edit'
        : reModeAuthorized
          ? 'reverse_engineering'
          : 'create';
    suppressDockAnimRef.current = true;
    sessionLoadReqRef.current += 1;
    setLoadingSessionId(null);
    setReActiveJobId(null);
    setReActiveSetId(null);
    setCenterView('workspace');
    composerModeRef.current = defaultMode;
    setComposerMode(defaultMode);
    setModeSelected(false);
    setPlanSelected(false);
    if (isMockMode) {
      const newId = `sess-${Date.now()}`;
      const newSession: Session = {
        id: newId,
        title: 'Untitled Motion Reel',
        repo: 'Reel / Promo',
        branch: '9:16 • 30s',
        status: 'idle',
        group: 'today',
        updatedAt: 'just now',
        aspectRatio: '9:16',
        duration: '30s',
      };
      setSessions((prev) => [newSession, ...prev]);
      setActiveSessionId(newId);
      setMessages([]);
      pushNavEntry({ sessionId: newId, centerView: 'workspace' });
      addToast('New video project started', 'Describe your concept to start generating scenes.');
      return;
    }

    try {
      const created = await workspaceApi.createProject({
        title: 'Untitled Motion Reel',
        aspectRatio: '9:16',
      });
      const newSess = mapProjectToSession(created.project);
      setSessions((prev) => [newSess, ...prev]);
      setActiveSessionId(newSess.id);
      setMessages([]);
      pushNavEntry({ sessionId: newSess.id, centerView: 'workspace' });
      addToast('New video project started', 'Describe your concept to start generating scenes.');
    } catch (err: any) {
      addToast('Failed to start project', err.message || 'Please try again', 'error');
    }
  };

  // Merged alias: all new-session callers route to the single "New video" handler
  const handleNewSession = handleNewProject;

  // Select Video Project (optionally skipping history push during Back/Forward transitions)
  const applySessionSelection = (
    id: string,
    targetCenterView: 'home' | 'workspace' | 'library' | 'animation-library' = 'workspace',
  ) => {
    suppressDockAnimRef.current = true;
    setReActiveJobId(null);
    setReActiveSetId(null);
    setCenterView(targetCenterView);
    setActiveSessionId(id);
    if (!id) {
      sessionLoadReqRef.current += 1;
      setLoadingSessionId(null);
      setMessages([]);
      return;
    }
    const target = sessions.find((s) => s.id === id);
    if (!target) {
      setLoadingSessionId(null);
      return;
    }

    if (isMockMode) {
      setLoadingSessionId(null);
      if (id === MOCK_SESSIONS[0].id) {
        setMessages(MOCK_MESSAGES);
      } else {
        setMessages([
          {
            id: `msg-${id}-1`,
            role: 'user',
            content: 'Direct an energetic 9:16 podcast clip highlighting key quote with animated audiogram.',
            timestamp: 'Yesterday',
          },
          {
            id: `msg-${id}-2`,
            role: 'assistant',
            content: `### Podcast Highlight Breakdown\n\n1. **Audiogram Waveform**: Centered reactive audio bars synced to vocal frequencies.\n2. **Dynamic Subtitles**: Animated word-by-word captions with terracotta glow.\n3. **Render specs**: 1080x1920 (9:16), 60 fps, -14 LUFS normalized audio.\n\nReady to export or inspect scene cuts.`,
            timestamp: 'Yesterday',
          },
        ]);
      }
    } else if (targetCenterView === 'workspace') {
      setMessages([]);
      setLoadingSessionId(target.conversationId || id);
      void loadSession(target);
    }
  };

  const handleSelectSession = (id: string) => {
    userNavigatedRef.current = true;
    applySessionSelection(id, 'workspace');
    pushNavEntry({ sessionId: id, centerView: 'workspace' });
  };

  const handleSetCenterView = (nextView: 'home' | 'workspace' | 'library' | 'animation-library') => {
    userNavigatedRef.current = true;
    setCenterView(nextView);
    pushNavEntry({ sessionId: activeSessionId, centerView: nextView });
  };

  const handleNavigateHistory = (delta: -1 | 1) => {
    let idx = navIndexRef.current + delta;
    const stack = navHistoryRef.current;
    while (idx >= 0 && idx < stack.length) {
      const candidate = stack[idx];
      if (!candidate.sessionId || sessions.some((s) => s.id === candidate.sessionId)) {
        navIndexRef.current = idx;
        syncNavFlags();
        if (candidate.sessionId !== activeSessionId) {
          applySessionSelection(candidate.sessionId, candidate.centerView);
        } else {
          setCenterView(candidate.centerView);
        }
        return;
      }
      idx += delta;
    }
  };

  const handleRenameSession = async (id: string, newTitle: string) => {
    const target = sessions.find((x) => x.id === id);
    const siblingCount = target?.projectId
      ? sessions.filter((x) => x.projectId === target.projectId && !x.isArchived).length
      : 1;
    setSessions((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              title: newTitle,
              ...(siblingCount <= 1 ? { projectTitle: newTitle } : {}),
            }
          : s,
      ),
    );
    addToast(siblingCount <= 1 ? 'Project renamed' : 'Chat renamed', newTitle);

    if (!isMockMode && target) {
      if (target.projectId && siblingCount <= 1) {
        await workspaceApi.updateProject(target.projectId, { title: newTitle }).catch(() => {});
      }
      if (target.conversationId) {
        await workspaceApi.updateConversation(target.conversationId, { title: newTitle }).catch(() => {});
      }
    }
  };

  const handleUpdateProjectConfig = async (updates: {
    aspectRatio?: AspectRatio;
    durationSec?: number;
    videoFormat?: 'short' | 'long';
  }) => {
    const nextRatio = updates.aspectRatio ?? activeSession.aspectRatio ?? '9:16';
    const nextDur = updates.durationSec !== undefined
      ? Math.max(10, Math.min(600, Math.round(updates.durationSec)))
      : (activeSession.durationSec ?? 30);
    const nextFormat = updates.videoFormat ?? activeSession.videoFormat ?? (nextDur > 60 ? 'long' : 'short');

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id || (activeSession.projectId && s.projectId === activeSession.projectId)
          ? {
              ...s,
              aspectRatio: nextRatio,
              durationSec: nextDur,
              videoFormat: nextFormat,
              repo: nextFormat === 'long' ? 'Long-form' : 'Short / Reel',
              branch: `${nextRatio} • ${nextDur}s`,
            }
          : s,
      ),
    );

    if (!isMockMode) {
      if (activeSession.projectId) {
        await workspaceApi
          .updateProject(activeSession.projectId, {
            aspectRatio: updates.aspectRatio,
            targetDurationSec: updates.durationSec !== undefined ? nextDur : undefined,
            format: updates.videoFormat,
          })
          .catch((err) => addToast('Project update failed', err?.message || 'Unable to save settings', 'error'));
      }
      if (activeSession.conversationId) {
        await workspaceApi
          .updateConversation(activeSession.conversationId, {
            aspectRatio: updates.aspectRatio,
            targetDurationSec: updates.durationSec !== undefined ? nextDur : undefined,
          })
          .catch(() => {});
      }
      if (createModeAuthorized) void createController.refresh();
      if (editModeAuthorized) void editController.refresh();
    }
  };

  const handleArchiveSession = async (id: string) => {
    const s = sessions.find((x) => x.id === id);
    const nextArchived = !s?.isArchived;
    setSessions((prev) =>
      prev.map((x) => (x.id === id ? { ...x, isArchived: nextArchived } : x))
    );
    addToast(nextArchived ? 'Video archived' : 'Video restored');

    if (!isMockMode && s?.projectId) {
      await workspaceApi.archiveProject(s.projectId, nextArchived).catch(() => {});
    }
  };

  const handleDeleteSession = async (id: string) => {
    const s = sessions.find((x) => x.id === id);
    setSessions((prev) => prev.filter((x) => x.id !== id));
    const filteredHistory = navHistoryRef.current.filter((entry) => entry.sessionId !== id);
    navHistoryRef.current = filteredHistory;
    navIndexRef.current = Math.min(navIndexRef.current, filteredHistory.length - 1);
    syncNavFlags();
    if (activeSessionId === id && sessions.length > 1) {
      const remaining = sessions.filter((x) => x.id !== id);
      setActiveSessionId(remaining[0].id);
      pushNavEntry({ sessionId: remaining[0].id, centerView: 'workspace' });
      if (!isMockMode) loadSession(remaining[0]);
    }
    addToast('Video deleted', '', 'info');

    if (!isMockMode && s?.projectId) {
      await workspaceApi.deleteProject(s.projectId).catch(() => {});
    }
  };

  // Surface latest revision diff inline in chat
  const handleOpenDiff = (_diff?: unknown) => {
    void handleSendMessage('Show the latest revision diff and change history.', [], {
      aspectRatio: activeSession.aspectRatio || '9:16',
      composerMode: 'auto',
    });
  };

  // Permission respond
  const handlePermissionRespond = (
    permId: string,
    status: 'allowed' | 'always_allowed' | 'denied'
  ) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.permissionRequest?.id === permId) {
          return {
            ...m,
            permissionRequest: {
              ...m.permissionRequest,
              status,
            },
          };
        }
        return m;
      })
    );
    addToast(
      status === 'denied' ? 'Scene render skipped' : 'Scene approved',
      status === 'always_allowed' ? 'Added to auto-approve policy' : undefined,
      status === 'denied' ? 'error' : 'success'
    );
  };

  // Toggle Storyboard Todo Item
  const handleTodoToggle = (todoId: string) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (!m.todoCard) return m;
        return {
          ...m,
          todoCard: {
            ...m.todoCard,
            items: m.todoCard.items.map((item) => {
              if (item.id === todoId) {
                const nextStatus =
                  item.status === 'completed'
                    ? 'in_progress'
                    : item.status === 'in_progress'
                    ? 'completed'
                    : 'completed';
                return { ...item, status: nextStatus };
              }
              return item;
            }),
          },
        };
      })
    );
  };

  // Stop Streaming (safe server cancel for live runs; instant abort for mock mode)
  const handleStopStreaming = () => {
    if (streamingIntervalRef.current) {
      clearInterval(streamingIntervalRef.current);
      streamingIntervalRef.current = null;
    }
    if (isMockMode) {
      setIsStreaming(false);
      setMessages((prev) =>
        prev.map((m, idx) =>
          idx === prev.length - 1 && m.role === 'assistant'
            ? {
                ...m,
                isStreaming: false,
                status: 'cancelled',
                partial: Boolean(m.content),
              }
            : m,
        ),
      );
      addToast('Response stopped', 'Partial output kept.', 'info');
      if (queuedMessagesRef.current.length > 0) {
        const [nextQueued, ...rest] = queuedMessagesRef.current;
        queuedMessagesRef.current = rest;
        setQueuedMessages(rest);
        window.setTimeout(() => {
          void handleSendRef.current?.(
            nextQueued.text,
            nextQueued.payload?.attachments ?? [],
            nextQueued.payload?.format,
          );
        }, 0);
      }
      return;
    }

    const convId = activeSession.conversationId;
    const runId = activeRunIdRef.current;
    if (convId && runId) {
      void workspaceApi
        .cancelRun(convId, runId)
        .then((res) => {
          if (res.alreadyFinished) {
            activeRunIdRef.current = null;
            setActiveRunId(null);
            setIsStreaming(false);
          }
        })
        .catch(() => {
          activeRunIdRef.current = null;
          setActiveRunId(null);
          setIsStreaming(false);
        });
      addToast('Stopping response…', 'Partial output will be kept.', 'info');
      return;
    }
    setIsStreaming(false);
  };

  const handleQueueMessage = useCallback(
    (text: string, attachments: Attachment[], format?: any) => {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setQueuedMessages((prev) => [
        ...prev,
        { id, text, attachmentsCount: attachments.length, createdAt: Date.now(), payload: { attachments, format } },
      ]);
      addToast('Message queued', 'Will send right after the current run finishes.', 'info');
    },
    [addToast],
  );

  const handleRemoveQueued = useCallback((id: string) => {
    setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
  }, []);

  // Toggle Editing Mode (Legacy helper)
  const handleToggleEditingMode = (enabled: boolean) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === activeSessionId ? { ...s, editingMode: enabled } : s))
    );

    if (enabled && editModeAuthorized) {
      handleChangeComposerMode('edit');
    } else if (!enabled && createModeAuthorized) {
      handleChangeComposerMode('create');
    }

    if (!isMockMode && activeSession.conversationId) {
      workspaceApi.updateConversation(activeSession.conversationId, {
        editingMode: enabled,
      }).catch(() => {});
    }
  };

  const handleEditModeChange = (mode: EditMode) => {
    setEditMode(mode);
    setPlanSelected(true);
    const convKey = activeSession.conversationId || activeSession.id;
    writeStoredComposerSelection({ modeSelected, planSelected: true }, convKey);
    if (!isMockMode && activeSession.conversationId) {
      workspaceApi.updateConversation(activeSession.conversationId, {
        directionMode: mode,
      }).catch(() => {});
    }
  };

  const handleFeedback = async (messageId: string, feedback: 'up' | 'down' | null) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, feedback } : m))
    );
    if (!isMockMode) {
      await workspaceApi.setMessageFeedback(messageId, feedback).catch(() => {});
    }
  };

  const handleRetry = async (messageId?: string) => {
    const target =
      (messageId ? messages.find((m) => m.id === messageId) : undefined) ??
      [...messages].reverse().find((m) => m.role === 'assistant');
    if (!target) return;

    if (isMockMode) {
      const lastUser = [...messages].reverse().find((m) => m.role === 'user');
      if (lastUser) handleSendMessage(lastUser.content, lastUser.attachments || []);
      return;
    }

    setIsStreaming(true);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `retry-${Date.now()}`;
      const res = await workspaceApi.retryMessage(target.id, { stream: true, idempotencyKey });
      if (res.runId) {
        activeRunIdRef.current = res.runId;
        setActiveRunId(res.runId);
      }
      const nextAssistant = mapApiMessage(res.assistantMessage);
      // Non-destructive branch: append alongside existing reply so user can switch branches
      setMessages((prev) => (prev.some((m) => m.id === nextAssistant.id) ? prev : [...prev, nextAssistant]));
      if (activeSession.conversationId) {
        tabSyncRef.current?.publish({
          kind: 'branch.changed',
          conversationId: activeSession.conversationId,
          branchId: res.branchId ?? null,
        });
      }
      addToast('Regenerating response', 'Previous version preserved in branch switcher.', 'info');
    } catch (err: any) {
      setIsStreaming(false);
      addToast('Retry failed', err.message || 'Could not retry', 'error');
    }
  };

  const handleEditResend = async (messageId: string, nextText: string) => {
    if (isMockMode) {
      void handleSendMessage(nextText, []);
      return;
    }
    setIsStreaming(true);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `edit-${Date.now()}`;
      const res = await workspaceApi.editResendMessage(messageId, {
        content: nextText,
        stream: true,
        idempotencyKey,
      });
      if (res.runId) {
        activeRunIdRef.current = res.runId;
        setActiveRunId(res.runId);
      }
      const nextUser = mapApiMessage(res.userMessage);
      const nextAssistant = mapApiMessage(res.assistantMessage);
      setMessages((prev) => {
        const out = [...prev];
        if (!out.some((m) => m.id === nextUser.id)) out.push(nextUser);
        if (!out.some((m) => m.id === nextAssistant.id)) out.push(nextAssistant);
        return out;
      });
      if (activeSession.conversationId) {
        tabSyncRef.current?.publish({
          kind: 'branch.changed',
          conversationId: activeSession.conversationId,
          branchId: res.branchId ?? null,
        });
      }
      addToast('Edited message sent as new branch', 'Original reply kept in history.', 'info');
    } catch (err: any) {
      setIsStreaming(false);
      addToast('Edit & resend failed', err.message || 'Could not resend message', 'error');
    }
  };

  // Video Directing Simulation on Message Send
  const handleSendMessage = async (
    text: string,
    attachments: Attachment[],
    format?: {
      aspectRatio: AspectRatio;
      animationStyle?: string;
      visualMode?: string;
      editingMode?: boolean;
      sourceVideo?: Attachment;
      composerMode?: ComposerWorkspaceMode;
      attachmentRoles?: Record<string, string>;
      attachmentRightsConfirmed?: Record<string, boolean>;
      modelId?: string;
    }
  ) => {
    if (composerDockRef.current && showEmptyCentered) {
      lastCenteredTopRef.current = composerDockRef.current.getBoundingClientRect().top;
    }
    const isEditFlow = format?.editingMode || false;
    const styleLabel = format?.animationStyle || 'kinetic-typography';
    if (centerView !== 'workspace') {
      setCenterView('workspace');
    }

    // Update active session format if provided
    if (format && activeSessionId) {
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSessionId
            ? {
                ...s,
                branch: `${format.aspectRatio} • ${isEditFlow ? 'Edit Mode' : 'AI Motion'}`,
                aspectRatio: format.aspectRatio,
                editingMode: isEditFlow,
                animationStyle: styleLabel,
              }
            : s
        )
      );
    }

    if (!isMockMode) {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const tempUserId = `usr-tmp-${idempotencyKey}`;
      const userMsg: Message = {
        id: tempUserId,
        role: 'user',
        content: text,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        attachments,
        selectionRef: selectionContext ? { ...selectionContext } : null,
      };

      setMessages((prev) => [...prev, userMsg]);
      setIsStreaming(true);

      try {
        let convId =
          activeSession.conversationId ||
          (activeSession.id && activeSession.id !== 'default' ? activeSession.id : '');
        if (!convId) {
          const derivedTitle = text.trim().slice(0, 48) || 'New Video Project';
          const created = await workspaceApi.createProject({
            title: derivedTitle,
            aspectRatio: format?.aspectRatio || '9:16',
          });
          const newSess = mapProjectToSession(created.project);
          setSessions((prev) => (prev.some((s) => s.projectId === newSess.projectId) ? prev : [newSess, ...prev]));
          setActiveSessionId(newSess.id);
          pushNavEntry({ sessionId: newSess.id, centerView: 'workspace' });
          convId = newSess.conversationId || newSess.id;
          if (composerModeRef.current && composerModeRef.current !== 'create') {
            const sw = await editModeApi.switchMode(convId, composerModeRef.current).catch(() => null);
            serverConvModeRef.current.set(convId, composerModeRef.current);
            if (sw?.announcement) {
              const annMsg = mapApiMessage(sw.announcement);
              setMessages((prev) => (prev.some((m) => m.id === annMsg.id) ? prev : [annMsg, ...prev]));
            }
          } else {
            serverConvModeRef.current.set(convId, 'create');
          }
        }
        if (format) {
          workspaceApi.updateConversation(convId, {
            aspectRatio: format.aspectRatio,
            selectedStyleId: format.animationStyle,
            visualMode: format.visualMode,
            directionMode: editMode as 'ask' | 'auto' | 'plan',
            editingMode: isEditFlow,
          }).catch(() => {});
        }

        const requestedComposerMode: ComposerWorkspaceMode =
          format?.composerMode ?? composerModeRef.current ?? 'create';
        const activeComposerMode: ComposerWorkspaceMode =
          requestedComposerMode === 'auto'
            ? 'auto'
            : resolveAuthorizedMode(
                requestedComposerMode,
                { create: createModeAuthorized, edit: editModeAuthorized, re: reModeAuthorized },
              );

        if (activeComposerMode !== 'auto') {
          const syncedMode = serverConvModeRef.current.get(convId);
          if (syncedMode !== activeComposerMode) {
            const sw = await editModeApi.switchMode(convId, activeComposerMode).catch(() => null);
            if (sw) {
              serverConvModeRef.current.set(convId, activeComposerMode);
            }
            if (sw?.changed && sw?.announcement) {
              const annMsg = mapApiMessage(sw.announcement);
              setMessages((prev) => (prev.some((m) => m.id === annMsg.id) ? prev : [annMsg, ...prev]));
            }
          }
        }

        const pendingSelections = activeSelectionsRef.current;
        const res = await workspaceApi.sendMessage(convId, {
          content: text,
          directionMode: editMode as 'ask' | 'auto' | 'plan',
          attachments: attachments.map((a) => a.id),
          attachmentRoles: format?.attachmentRoles,
          attachmentRightsConfirmed: format?.attachmentRightsConfirmed,
          selectionContext: selectionContext ? (selectionContext as Record<string, unknown>) : undefined,
          selections: pendingSelections.length > 0 ? toSelectionSendPayload(pendingSelections) : undefined,
          animationStyle: format?.animationStyle,
          visualMode: format?.visualMode,
          aspectRatio: format?.aspectRatio,
          editingMode: isEditFlow,
          sourceVideo: format?.sourceVideo?.id,
          composerMode: activeComposerMode,
          idempotencyKey,
          stream: true,
        });

        if (pendingSelections.length > 0) {
          setActiveSelections([]);
          writeLocalSelections(convId, []);
          tabSyncRef.current?.publish({ kind: 'selection.changed', conversationId: convId });
        }

        const persistedUserMsg = res.userMessage ? mapApiMessage(res.userMessage) : null;
        const assistantPlaceholder = res.assistantMessage ? mapApiMessage(res.assistantMessage) : null;
        if (res.runId) {
          activeRunIdRef.current = res.runId;
          setActiveRunId(res.runId);
          tabSyncRef.current?.publish({ kind: 'run.started', conversationId: convId, runId: res.runId });
        }

        setMessages((prev) => {
          let next = persistedUserMsg
            ? prev.map((m) => (m.id === tempUserId ? persistedUserMsg : m))
            : prev;
          if (assistantPlaceholder && !next.some((m) => m.id === assistantPlaceholder.id)) {
            next = [...next, assistantPlaceholder];
          }
          return next;
        });

        if (typeof res.lastSeq === 'number') {
          lastSeqRef.current = Math.max(lastSeqRef.current, res.lastSeq);
        }
        // Only clear streaming immediately for synchronous non-streaming responses;
        // when res.runId is active, message.end (or stop/error) clears isStreaming.
        if (!res.runId) {
          setIsStreaming(false);
        }

        const effectiveMode =
          (assistantPlaceholder?.structuredParts as any)?.mode ||
          (activeComposerMode === 'auto' ? resolvedComposerMode : activeComposerMode);

        if (
          effectiveMode === 'reverse_engineering' &&
          !assistantPlaceholder?.structuredParts?.blockedCrossModeOperation
        ) {
          const matchedStyleId =
            assistantPlaceholder?.structuredParts?.activeStyle?.id || reController.selectedStyleId;
          if (matchedStyleId && !reController.selectedStyleId) {
            reController.setSelectedStyleId(matchedStyleId);
          }
          void reController.refreshLibrary();
          if (matchedStyleId) {
            void reController.loadStyleIntelligence(matchedStyleId);
          }
        }
        if (
          editModeAuthorized &&
          !assistantPlaceholder?.structuredParts?.blockedCrossModeOperation &&
          effectiveMode === 'edit'
        ) {
          void editController.refresh();
        }
        if (
          createModeAuthorized &&
          !assistantPlaceholder?.structuredParts?.blockedCrossModeOperation &&
          effectiveMode === 'create'
        ) {
          void createController.refresh();
        }
        return true;
      } catch (err: any) {
        setIsStreaming(false);
        // Remove unpersisted optimistic message and return false so Composer preserves draft text
        setMessages((prev) => prev.filter((m) => m.id !== tempUserId));
        if (err?.code === 'STALE_SELECTION' || /stale/i.test(String(err?.message || ''))) {
          const convIdForRefresh = activeSession.conversationId;
          if (convIdForRefresh) {
            void workspaceApi
              .listSelections(convIdForRefresh)
              .then((selRes) => {
                const serverSels = (selRes.selections || []) as ArtifactSelection[];
                setActiveSelections(serverSels);
                writeLocalSelections(convIdForRefresh, serverSels);
              })
              .catch(() => {});
          }
          addToast(
            'Selection is stale',
            'Refresh or clear highlighted selection chips before sending — your draft was kept.',
            'error',
          );
          return false;
        }
        addToast('Direction error', err.message || 'Could not send message — draft kept in box.', 'error');
        return false;
      }
    }

    if (!activeSessionId) {
      const newId = `sess-${Date.now()}`;
      const newSession: Session = {
        id: newId,
        projectId: newId,
        conversationId: newId,
        title: text.trim().slice(0, 48) || 'New Video Project',
        repo: 'Reel / Promo',
        branch: `${format?.aspectRatio || '9:16'} • ${isEditFlow ? 'Edit Mode' : 'AI Motion'}`,
        status: 'idle',
        group: 'today',
        updatedAt: 'just now',
        aspectRatio: format?.aspectRatio || '9:16',
        duration: '30s',
      };
      setSessions((prev) => [newSession, ...prev]);
      setActiveSessionId(newId);
      pushNavEntry({ sessionId: newId, centerView: 'workspace' });
    }

    const userMsg: Message = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      attachments,
    };

    const assistantMsgId = `ast-${Date.now()}`;
    const assistantMsg: Message = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isStreaming: true,
      thinking: {
        isExpanded: true,
        content: isEditFlow
          ? `• Analyzing source video: "${format?.sourceVideo?.name || 'earbud-macro-render.mp4'}"\n• Requested edits: "${text.slice(0, 70)}..."\n• Aspect ratio: ${format?.aspectRatio || '9:16'}\n• Computing timeline cuts, kinetic typography track, and audio ducking`
          : `• Directing motion scene flow: "${text.slice(0, 70)}..."\n• Animation style: ${styleLabel}\n• Aspect ratio: ${format?.aspectRatio || '9:16'}\n• Analyzing beat cuts, typography keyframes, and color grading`,
        isShimmering: true,
      },
      toolCalls: isEditFlow
        ? [
            {
              id: `tc-${Date.now()}-1`,
              type: 'edit',
              summary: 'Trimmed silence (00:04.0 - 00:06.5) and removed dead air',
              status: 'done',
              commandOrPath: 'timeline:trim-silence',
              output: 'Cut segment: 00:04.0 -> 00:06.5\nDuration saved: -2.5s',
            },
            {
              id: `tc-${Date.now()}-2`,
              type: 'search',
              summary: 'Generated beat-synced kinetic subtitles with terracotta glow',
              status: 'done',
              commandOrPath: 'captions:generate-kinetic',
              output: 'Word timestamps: 14 aligned words\nStyle: Punchy Hook',
            },
            {
              id: `tc-${Date.now()}-3`,
              type: 'terminal',
              summary: 'Applied dynamic zoom-in 1.25x keyframe at 00:11.5',
              status: 'done',
              commandOrPath: 'fx:spatial-zoom --scale=1.25 --ease=bezier',
              output: 'Keyframe added: 00:11.5 -> 00:14.0',
            },
          ]
        : [
            {
              id: `tc-${Date.now()}-1`,
              type: 'search',
              summary: 'Finding stock footage: matched 4 royalty-free 4K clips',
              status: 'done',
              commandOrPath: 'stock:search?q=motion+cinematic',
              output: 'clip_intro_01.mp4\nclip_action_02.mp4',
            },
            {
              id: `tc-${Date.now()}-2`,
              type: 'edit',
              summary: 'Updated scene: beat-synced cuts at 128 BPM',
              status: 'done',
              commandOrPath: 'timeline:sync-cuts',
              output: 'Scene 1 -> Cut at 00:02.500\nScene 2 -> Cut at 00:08.200',
            },
          ],
      todoCard: {
        title: isEditFlow ? 'Edit Timeline Pipeline (4 Tasks)' : 'Storyboard (4 Scenes)',
        items: isEditFlow
          ? [
              { id: 't1', text: 'Trim awkward pauses & silence', status: 'completed' },
              { id: 't2', text: 'Render kinetic hook subtitles', status: 'completed' },
              { id: 't3', text: 'Add spatial zoom-in at 00:12 punchline', status: 'in_progress' },
              { id: 't4', text: 'Export master & normalize audio to -14 LUFS', status: 'pending' },
            ]
          : [
              { id: 't1', text: 'Scene 1: Hook & Kinetic Headline', status: 'completed' },
              { id: 't2', text: 'Scene 2: Sound design & beat-drop sync', status: 'in_progress' },
              { id: 't3', text: 'Scene 3: B-roll montage & animated captions', status: 'pending' },
              { id: 't4', text: 'Scene 4: Logo reveal outro & call-to-action', status: 'pending' },
            ],
      },
    };

    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setIsStreaming(true);

    const fullResponse = isEditFlow
      ? `I've processed your edits on **${format?.sourceVideo?.name || 'earbud-macro-render.mp4'}** in **${format?.aspectRatio || '9:16'}**:

1. **Silence Trim**: Cut out dead air at \`00:04.0 - 00:06.5\` for punchier pacing.
2. **Kinetic Captions**: Added word-by-word highlighted captions synced to the vocal transients.
3. **Spatial Zoom**: Applied a subtle \`1.25x\` camera push at \`00:11.5\` to emphasize the key takeaway.
4. **Audio Mastering**: Normalized loudness to \`-14 LUFS\` with subtle warm limiter.

Watch the **Live Preview** tab to test playback, toggle **Before / After**, or scrub the timeline.`
      : `I've planned the shot sequence and directed the animation using style **${styleLabel}** in **${format?.aspectRatio || '9:16'}**:

1. **Scene 1 (Hook)**: Dynamic camera push-in with kinetic typography emphasis on your key value prop.
2. **Scene 2 (Beat Drop)**: Fast-paced rhythmic cuts synchronized to audio transient peaks.
3. **Scene 3 (Montage)**: Lifestyle b-roll with word-by-word highlighted captions in warm terracotta.
4. **Scene 4 (Outro)**: Ambient 3D particle dissolve and logo reveal.

Preview is ready in the **Video** tab. You can inspect scene cut adjustments in **Changes** or click **Export video** when satisfied.`;

    const words = fullResponse.split(' ');
    let currentWordIdx = 0;

    if (streamingIntervalRef.current) clearInterval(streamingIntervalRef.current);

    streamingIntervalRef.current = setInterval(() => {
      currentWordIdx += 2;
      const partial = words.slice(0, currentWordIdx).join(' ');

      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? {
                ...m,
                content: partial,
                isStreaming: currentWordIdx < words.length,
                thinking: m.thinking ? { ...m.thinking, isShimmering: false } : undefined,
              }
            : m
        )
      );

      if (currentWordIdx >= words.length) {
        clearInterval(streamingIntervalRef.current);
        streamingIntervalRef.current = null;
        setIsStreaming(false);
        addToast(
          isEditFlow ? 'Edits rendered' : 'Render finished',
          isEditFlow ? 'Review changes in Live preview' : 'Preview ready in Video tab'
        );
      }
    }, 60);
  };
  handleSendRef.current = handleSendMessage;

  const activeMentionFiles: MentionFileItem[] =
    resolvedComposerMode === 'reverse_engineering'
      ? (reController.setDetail?.sources || []).map((s: any) => ({
          id: s.id,
          name: s.original_name || s.label || s.id,
          path: s.original_name || s.id,
          type: s.resource_type || 'video',
        }))
      : resolvedComposerMode === 'edit'
        ? editController.mediaData.media.map((m: any) => ({
            id: m.asset_id || m.id,
            name: m.original_name || m.asset_id || m.id,
            path: m.original_name || m.id,
            type: m.media_role || 'video',
          }))
        : createController.assetsData.assets.map((a: any) => ({
            id: a.id,
            name: a.original_name || a.filename || a.id,
            path: a.original_name || a.filename || a.id,
            type: a.kind || a.category || 'asset',
          }));

  const handleChangeArtifactSelection = useCallback(
    (artifactId: string, next: ArtifactSelection | null) => {
      const convId = activeSession.conversationId;
      const prevEntry = activeSelectionsRef.current.find((s) => s.sourceArtifactId === artifactId);
      const nextList = upsertSelectionLocally(activeSelectionsRef.current, next, artifactId);
      setActiveSelections(nextList);
      if (convId) writeLocalSelections(convId, nextList);

      if (isMockMode || !convId) return;
      if (!next || (next.itemIds.length === 0 && next.ranges.length === 0)) {
        if (prevEntry?.id) {
          void workspaceApi
            .clearSelection(convId, prevEntry.id)
            .then(() => tabSyncRef.current?.publish({ kind: 'selection.changed', conversationId: convId }))
            .catch(() => {});
        }
        return;
      }
      void workspaceApi
        .saveSelection(convId, {
          id: next.id,
          sourceArtifactId: next.sourceArtifactId,
          sourceArtifactRevision: next.sourceArtifactRevision,
          itemType: next.itemType,
          itemIds: next.itemIds,
          ranges: next.ranges,
          projectId: next.projectId ?? activeSession.projectId ?? null,
          timelineRevisionId: next.timelineRevisionId ?? null,
          label: next.label,
        })
        .then((res) => {
          if (res?.selection) {
            const synced = upsertSelectionLocally(activeSelectionsRef.current, res.selection as ArtifactSelection, artifactId);
            setActiveSelections(synced);
            writeLocalSelections(convId, synced);
          }
          tabSyncRef.current?.publish({ kind: 'selection.changed', conversationId: convId });
        })
        .catch(() => {});
    },
    [activeSession.conversationId, activeSession.projectId],
  );

  const handleRemoveArtifactSelection = useCallback(
    (selectionId: string, sourceArtifactId: string) => {
      const convId = activeSession.conversationId;
      const nextList = activeSelectionsRef.current.filter((s) => s.sourceArtifactId !== sourceArtifactId);
      setActiveSelections(nextList);
      if (convId) {
        writeLocalSelections(convId, nextList);
        if (!isMockMode && selectionId) {
          void workspaceApi
            .clearSelection(convId, selectionId)
            .then(() => tabSyncRef.current?.publish({ kind: 'selection.changed', conversationId: convId }))
            .catch(() => {});
        }
      }
    },
    [activeSession.conversationId],
  );

  const handleRefreshStaleSelections = useCallback(() => {
    const convId = activeSession.conversationId;
    if (!convId || isMockMode) return;
    void Promise.all([
      workspaceApi.listMessages(convId, { limit: 200 }),
      workspaceApi.listSelections(convId),
    ])
      .then(([msgRes, selRes]) => {
        if (msgRes.messages) setMessages(msgRes.messages.map(mapApiMessage));
        const refreshed = (selRes.selections || []) as ArtifactSelection[];
        setActiveSelections(refreshed);
        writeLocalSelections(convId, refreshed);
        addToast('Selections refreshed', 'Verified against latest artifact revisions.', 'info');
      })
      .catch(() => {});
  }, [activeSession.conversationId, addToast]);

  const handleLoadEarlierMessages = useCallback(async () => {
    const convId = activeSession.conversationId;
    const cursor = olderCursorRef.current;
    if (!convId || !cursor || loadingEarlier || isMockMode) return;
    setLoadingEarlier(true);
    try {
      const msgRes = await workspaceApi.listMessages(convId, { cursor, limit: 200 });
      olderCursorRef.current = msgRes.nextCursor ?? null;
      setHasEarlierMessages(Boolean(msgRes.hasMore ?? msgRes.nextCursor));
      if (msgRes.messages && msgRes.messages.length > 0) {
        const olderMapped = msgRes.messages.map(mapApiMessage);
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const uniqueOlder = olderMapped.filter((m) => !seen.has(m.id));
          return uniqueOlder.length > 0 ? [...uniqueOlder, ...prev] : prev;
        });
      }
    } catch {
      addToast('Could not load earlier messages', 'Please try again.', 'error');
    } finally {
      setLoadingEarlier(false);
    }
  }, [activeSession.conversationId, addToast, loadingEarlier]);

  const handleApprovalDecide = useCallback(
    (approvalId: string, optionId: string, expectedRevisionId: string, expectedContentHash: string) => {
      const convId = activeSession.conversationId;
      if (!convId || isMockMode) return;
      void workspaceApi
        .decideApproval(convId, approvalId, {
          optionId,
          expectedRevisionId,
          expectedContentHash,
        })
        .then((res) => {
          const ap = res?.approval;
          addToast(
            ap?.status === 'approved' ? 'Proposal approved' : 'Proposal declined',
            'Decision recorded against exact revision and hash.',
            ap?.status === 'approved' ? 'success' : 'info',
          );
          void workspaceApi
            .listMessages(convId, { limit: 200 })
            .then((msgRes) => {
              if (msgRes.messages) setMessages(msgRes.messages.map(mapApiMessage));
            })
            .catch(() => {});
        })
        .catch((err: any) => {
          addToast(
            'Approval could not execute',
            err?.message || 'Underlying revision changed or approval expired.',
            'error',
          );
          void workspaceApi
            .listMessages(convId, { limit: 200 })
            .then((msgRes) => {
              if (msgRes.messages) setMessages(msgRes.messages.map(mapApiMessage));
            })
            .catch(() => {});
        });
    },
    [activeSession.conversationId, addToast],
  );

  const promptHistory = useMemo(
    () => messages.filter((m) => m.role === 'user' && m.content.trim().length > 0).map((m) => m.content),
    [messages],
  );

  const sharedComposerProps = {
    conversationId: activeSession.conversationId,
    projectId: activeSession.projectId,
    initialStyleId: activeSession.animationStyle,
    initialAspectRatio: activeSession.aspectRatio,
    composerMode: resolvedComposerMode,
    modeSelected,
    planSelected,
    createModeAuthorized,
    editModeAuthorized,
    reverseEngineeringModeAuthorized: reModeAuthorized,
    createModeAccess,
    editModeAccess,
    reverseEngineeringModeAccess: reModeAccess,
    composerModesLoading,
    onUnlockComposerModes: handleUnlockWorkspaceModes,
    unlockingComposerModes: unlockingModes,
    onChangeComposerMode: handleChangeComposerMode,
    onClearComposerMode: handleClearComposerMode,
    onClearPlan: handleClearPlan,
    reUpload,
    editSelectionLabel: selectionContext?.sourceLabel || null,
    onClearSelectionContext: () => setSelectionContext(null),
    activeSelections,
    onRemoveArtifactSelection: handleRemoveArtifactSelection,
    onRefreshStaleSelections: handleRefreshStaleSelections,
    draftPromptRequest,
    onEditMediaSynced: () => {
      if (editModeAuthorized) void editController.refresh();
    },
    mentionFiles: activeMentionFiles,
    onSendMessage: handleSendMessage,
    onStopStreaming: handleStopStreaming,
    onQueueMessage: handleQueueMessage,
    queuedMessages,
    onRemoveQueued: handleRemoveQueued,
    promptHistory,
    isStreaming,
    models: AVAILABLE_MODELS,
    selectedModel,
    onSelectModel: setSelectedModel,
    editMode,
    onChangeEditMode: handleEditModeChange,
    isEditingMode: activeSession.editingMode || false,
    onToggleEditingMode: handleToggleEditingMode,
    placeholder: 'Describe what you want FRAMORA to do...',
  };

  useLayoutEffect(() => {
    const el = composerDockRef.current;
    if (centerView === 'library' || centerView === 'animation-library' || !el) {
      wasEmptyCenteredRef.current = false;
      return;
    }

    if (showEmptyCentered) {
      suppressDockAnimRef.current = false;
      lastCenteredTopRef.current = el.getBoundingClientRect().top;
      wasEmptyCenteredRef.current = true;
      return;
    }

    const justStartedConversation =
      wasEmptyCenteredRef.current && hasConversation && !suppressDockAnimRef.current;
    const prevTop = lastCenteredTopRef.current;
    suppressDockAnimRef.current = false;
    wasEmptyCenteredRef.current = false;

    if (!justStartedConversation || prevTop === null) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (prefersReducedMotion) return;

    const newTop = el.getBoundingClientRect().top;
    const deltaY = prevTop - newTop;
    if (Math.abs(deltaY) < 4) return;

    el.style.transition = 'none';
    el.style.transform = `translateY(${deltaY}px)`;
    void el.offsetHeight;

    const cleanup = () => {
      el.style.transition = '';
      el.style.transform = '';
    };

    const rafId = window.requestAnimationFrame(() => {
      el.style.transition = 'transform 250ms cubic-bezier(0.22, 1, 0.36, 1)';
      el.style.transform = 'translateY(0px)';
    });
    const timerId = window.setTimeout(cleanup, 300);
    const onEnd = (ev: TransitionEvent) => {
      if (ev.target === el && ev.propertyName === 'transform') {
        cleanup();
      }
    };
    el.addEventListener('transitionend', onEnd);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      el.removeEventListener('transitionend', onEnd);
      cleanup();
    };
  }, [centerView, showEmptyCentered, hasConversation, resolvedComposerMode]);

  return (
    <div className={`claude-shell-root ${theme === 'dark' ? 'claude-theme-dark' : 'claude-theme-light'}`}>
      {/* Antigravity-Matched Shell: Full-Height Sidebar | [48px Borderless Top Strip / Darker Rounded-tl-md Content Panel] */}
      <div
        className="flex h-full w-full overflow-hidden"
        style={{ backgroundColor: 'var(--cc-sidebar)' }}
      >
        {/* Full-Height Left Sidebar (256px expanded / overlay drawer < 1024px) */}
        <Sidebar
          isOpen={isSidebarOpen}
          isDocked={isSidebarDocked}
          onToggle={handleToggleSidebar}
          sessions={sessions}
          activeSessionId={activeSessionId}
          centerView={centerView}
          onReturnWorkspace={() => handleSetCenterView('workspace')}
          onSelectSession={handleSelectSession}
          onNewSession={handleNewSession}
          onOpenNewChat={handleOpenNewChatHome}
          onOpenLibrary={handleOpenLibrary}
          onArchiveSession={handleArchiveSession}
          onDeleteSession={handleDeleteSession}
          onRenameSession={handleRenameSession}
          onNewProject={() => void handleNewProject()}
          canGoBack={navState.canGoBack}
          canGoForward={navState.canGoForward}
          onGoBack={() => handleNavigateHistory(-1)}
          onGoForward={() => handleNavigateHistory(1)}
          onOpenPalette={() => setIsPaletteOpen(true)}
          user={user}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenSettings={(tab) => {
            setSettingsTab(tab || 'general');
            setIsSettingsOpen(true);
          }}
          onOpenAnimationLibrary={() => handleSetCenterView('animation-library')}
        />

        {/* Right Workspace Column: 48px Borderless Top Strip + Main Content Panel */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <TopBar
            session={activeSession}
            sessions={sessions}
            onSelectSession={handleSelectSession}
            onNewProject={() => void handleNewProject()}
            onReturnWorkspace={() => handleSetCenterView('workspace')}
            onChangeProjectConfig={handleUpdateProjectConfig}
            isSidebarOpen={isSidebarOpen}
            showProjectControls={centerView === 'workspace' && Boolean(activeSession.projectId)}
            onToggleSidebar={handleToggleSidebar}
            onRenameSession={handleRenameSession}
          />

          <div className="framora-panel-slot flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            {centerView === 'animation-library' ? (
              <div className="framora-inset-panel flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
                <AdminAnimationLibrary
                  user={user}
                  onClose={() => handleSetCenterView('workspace')}
                  onToast={addToast}
                />
              </div>
            ) : (
              /* UNIFIED CHAT-FIRST WORKSPACE / HOME SCREEN / LIBRARY (Darker Inset Content Panel) */
              <main
                id="main-content"
                tabIndex={-1}
                data-testid="unified-chat-main"
                data-workspace-ready={
                  Boolean(activeSession.conversationId || centerView === 'home' || centerView === 'library') &&
                  !composerModesLoading &&
                  initialProjectsResolved
                    ? 'true'
                    : 'false'
                }
                className="framora-inset-panel flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden focus:outline-none"
              >
                {centerView === 'library' ? (
                  <LibraryView
                    videos={libraryVideosState.videos}
                    loading={libraryVideosState.loading}
                    loadingMore={libraryVideosState.loadingMore}
                    error={libraryVideosState.error}
                    hasMore={libraryVideosState.hasMore}
                    filter={libraryVideosState.filter}
                    onChangeFilter={(nextFilter) => void loadLibraryVideos({ filter: nextFilter })}
                    onRetry={() => void loadLibraryVideos({ filter: libraryVideosState.filter })}
                    onLoadMore={() =>
                      void loadLibraryVideos({
                        filter: libraryVideosState.filter,
                        cursor: libraryVideosState.nextCursor,
                        append: true,
                      })
                    }
                    onSelectVideo={(video) => setPreviewVideo(video)}
                    onStartNewChat={handleOpenNewChatHome}
                  />
                ) : (
                    <section
                      data-testid="conversation-region"
                      data-has-conversation={hasConversation ? 'true' : 'false'}
                      aria-label="Unified AI production conversation and composer"
                      className={`flex-1 min-w-0 flex flex-col min-h-0 bg-[var(--cc-page)] ${
                        showEmptyCentered ? 'overflow-y-auto claude-scroll' : 'overflow-hidden'
                      }`}
                    >
                    <div
                      data-testid={showEmptyCentered ? 'new-chat-home' : 'workspace-chat-stage'}
                      className={
                        showEmptyCentered
                          ? 'home-empty-stage w-full'
                          : 'flex-1 min-h-0 w-full flex flex-col overflow-hidden'
                      }
                    >
                      {/* Upper Stage: Mode Empty Content OR Conversation History / Loading */}
                      <div
                        className={
                          showEmptyCentered
                            ? 'home-empty-top'
                            : 'flex-1 flex flex-col min-h-0 overflow-hidden relative'
                        }
                      >
                        {isSessionLoading ? (
                          <div
                            data-testid="conversation-loading"
                            className="flex-1 flex items-center justify-center text-[12.5px] text-[var(--cc-muted)]"
                          >
                            Loading conversation...
                          </div>
                        ) : showEmptyCentered ? (
                          <NewChatGreeting user={user} />
                        ) : (
                          <MessageList
                            messages={messages}
                            onOpenDiff={handleOpenDiff}
                            onPermissionRespond={handlePermissionRespond}
                            onRetry={handleRetry}
                            onEditResend={handleEditResend}
                            onFeedback={handleFeedback}
                            onTodoToggle={handleTodoToggle}
                            onApprovalDecide={handleApprovalDecide}
                            compaction={compaction}
                            connectionStatus={connectionStatus}
                            hasEarlierMessages={hasEarlierMessages}
                            loadingEarlier={loadingEarlier}
                            onLoadEarlier={() => void handleLoadEarlierMessages()}
                            activeSelections={activeSelections}
                            onChangeArtifactSelection={handleChangeArtifactSelection}
                            aspectRatio={activeSession.aspectRatio || '9:16'}
                            durationSec={activeSession.durationSec ?? 30}
                            onChangeAspectRatio={(ratio) => void handleUpdateProjectConfig({ aspectRatio: ratio })}
                            selectionContext={selectionContext}
                            onChangeSelectionContext={setSelectionContext}
                            createController={createController}
                            editController={editController}
                            reController={reController}
                            generativeActionHandlers={generativeActionHandlers}
                            onSwitchMode={(nextMode) => handleChangeComposerMode(nextMode)}
                            onRequestPrompt={(prompt) =>
                              void handleSendMessage(prompt, [], {
                                aspectRatio: activeSession.aspectRatio || '9:16',
                                composerMode: resolvedComposerMode,
                              })
                            }
                            onActionCompleted={(title, detail, responseData) => {
                              addToast(title, detail);
                              if (responseData?.job?.id) setReActiveJobId(responseData.job.id);
                              if (responseData?.set?.id) setReActiveSetId(responseData.set.id);
                              const styleId =
                                responseData?.style?.id ||
                                responseData?.preview?.style_profile_id ||
                                reController.selectedStyleId;
                              if (styleId) {
                                void reController.loadStyleIntelligence(styleId);
                              }
                              if (responseData?.set || responseData?.style || responseData?.proposal || responseData?.preview) {
                                void reController.refreshLibrary();
                              }
                            }}
                          />
                        )}
                      </div>

                      {/* Single Persistently-Mounted Prompt Composer Wrapper */}
                      <div
                        ref={composerDockRef}
                        data-testid="composer-dock-wrapper"
                        data-composer-docked={showEmptyCentered ? 'false' : 'true'}
                        className="w-full shrink-0 relative z-[var(--z-composer,10)]"
                      >
                        <Composer
                          variant={showEmptyCentered ? 'inline' : 'sticky'}
                          {...sharedComposerProps}
                        />
                      </div>

                      {/* Bottom Empty-State Slot: Recent videos in Create mode, balanced spacer in Edit/Reverse */}
                      {showEmptyCentered && resolvedComposerMode === 'create' ? (
                        <div className="home-empty-bottom">
                          <RecentVideosGallery
                            videos={homeVideosState.videos}
                            loading={homeVideosState.loading}
                            error={homeVideosState.error}
                            onRetry={() => void loadHomeVideos()}
                            onViewAll={handleOpenLibrary}
                            onSelectVideo={(video) => setPreviewVideo(video)}
                          />
                        </div>
                      ) : showEmptyCentered ? (
                        <div aria-hidden="true" className="home-empty-bottom" />
                      ) : null}
                    </div>
                  </section>
                )}
              </main>
            )}
          </div>
        </div>
      </div>

      {/* Modals & Overlays */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        initialTab={settingsTab}
        theme={theme}
        onThemeChange={setTheme}
        user={user}
      />

      <CommandPalette
        isOpen={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        sessions={sessions}
        onSelectSession={handleSelectSession}
        onNewSession={handleOpenNewChatHome}
        onNewProject={() => void handleNewProject()}
        onToggleTheme={handleToggleTheme}
        onOpenSettings={(tab) => {
          setSettingsTab(tab || 'general');
          setIsSettingsOpen(true);
        }}
        onOpenDiff={handleOpenDiff}
        onOpenTerminal={() => {
          void handleSendMessage('Show current render status and QA readiness report.', [], {
            aspectRatio: activeSession.aspectRatio || '9:16',
            composerMode: 'auto',
          });
        }}
      />

      <VideoPlayerModal
        video={previewVideo}
        onClose={() => setPreviewVideo(null)}
        onOpenProject={(projectId) => {
          const target = sessions.find((s) => s.projectId === projectId);
          if (target) {
            handleSelectSession(target.id);
          } else {
            addToast('Project unavailable', 'Could not locate this project in the sidebar.', 'info');
          }
        }}
      />

      {/* Toast Notifications */}
      <Toast
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </div>
  );
};

export default ClaudeCodeShell;
