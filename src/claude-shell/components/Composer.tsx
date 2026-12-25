import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Plus,
  ArrowUp,
  Square,
  Upload,
  Sparkles,
  ChevronDown,
  X,
  Check,
  Wand2,
  Scissors,
  Film,
  Music,
  Image as ImageIcon,
  HelpCircle,
  FileText,
  AlertCircle,
  RotateCw,
  Cpu,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Attachment,
  EditMode,
  ModelOption,
  AspectRatio,
  AnimationStylePreset,
  StyleCategory,
  ComposerMode,
  ComposerModeAccessState,
  ApiComposerWorkspaceMode,
  EditAssetRole,
  DIRECTION_PLAN_OPTIONS,
  fromApiComposerMode,
  getComposerModeOptions,
  toApiComposerMode,
} from '../types';
import { ANIMATION_STYLES } from '../animationStyles';
import { SlashMenu, SLASH_COMMANDS, MENTION_FILES, type MentionFileItem } from './SlashMenu';
import { AnimationStyleModal } from './AnimationStyleModal';
import { ComposerPortal } from './ComposerPortal';
import { ComposerPlanSelector } from './ComposerPlanSelector';
import { ComposerModeSelector } from './ComposerModeSelector';
import { EditMediaUploadPanel, type EditUploadCategoryOption } from './EditMediaUploadPanel';
import type { ReverseReferenceUploadController } from './useReverseReferenceUpload';
import { editStudioApi, publicStylesApi, storageApi, workspaceApi } from '../../lib/api';

export type ComposerWorkspaceMode = ApiComposerWorkspaceMode;

interface ComposerProps {
  conversationId?: string;
  projectId?: string;
  initialStyleId?: string | null;
  initialAspectRatio?: AspectRatio;
  composerMode?: ComposerWorkspaceMode;
  modeSelected?: boolean;
  onChangeComposerMode?: (mode: ComposerWorkspaceMode) => void;
  onClearComposerMode?: () => void;
  planSelected?: boolean;
  onClearPlan?: () => void;
  createModeAuthorized?: boolean;
  editModeAuthorized?: boolean;
  reverseEngineeringModeAuthorized?: boolean;
  createModeAccess?: ComposerModeAccessState;
  editModeAccess?: ComposerModeAccessState;
  reverseEngineeringModeAccess?: ComposerModeAccessState;
  composerModesLoading?: boolean;
  onUnlockComposerModes?: (modes: Array<'create' | 'edit'>) => Promise<void> | void;
  unlockingComposerModes?: boolean;
  reUpload?: ReverseReferenceUploadController;
  editSelectionLabel?: string | null;
  onClearSelectionContext?: () => void;
  draftPromptRequest?: { id: number; text: string } | null;
  onEditMediaSynced?: () => void;
  mentionFiles?: MentionFileItem[];
  onSendMessage: (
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
  ) => void;
  onStopStreaming?: () => void;
  isStreaming?: boolean;
  models: ModelOption[];
  selectedModel: ModelOption;
  onSelectModel: (model: ModelOption) => void;
  editMode: EditMode;
  onChangeEditMode: (mode: EditMode) => void;
  placeholder?: string;
  isEditingMode?: boolean;
  onToggleEditingMode?: (enabled: boolean) => void;
  variant?: 'sticky' | 'inline';
  workspaceMinimal?: boolean;
}

const UPLOAD_LIMITS: Record<string, number> = {
  script: 1 * 1024 * 1024, // 1MB
  captions: 2 * 1024 * 1024, // 2MB
  voiceover: 50 * 1024 * 1024, // 50MB
  broll: 150 * 1024 * 1024, // 150MB
  reference_video: 150 * 1024 * 1024, // 150MB
  reference_image: 25 * 1024 * 1024, // 25MB
  font_file: 15 * 1024 * 1024, // 15MB
  other: 50 * 1024 * 1024, // 50MB
};

const AUTO_STYLE: AnimationStylePreset = {
  id: 'auto',
  title: 'Auto (AI picks the best style)',
  category: 'all',
  categoryLabel: 'Smart',
  description: 'FRAMORA chooses the optimal motion style based on your script and assets.',
  gradient: 'linear-gradient(135deg, #2563eb 0%, #7c3aed 100%)',
  tags: ['Dynamic', 'Tone-matching', 'Auto-scene'],
};

function getDeterministicGradient(id: string, category?: string): string {
  const gradients: Record<string, string> = {
    typography: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #4338ca 100%)',
    cinematic: 'linear-gradient(135deg, #09090b 0%, #1c1917 50%, #292524 100%)',
    cartoon: 'linear-gradient(135deg, #1e293b 0%, #0369a1 50%, #0284c7 100%)',
    '3d': 'linear-gradient(135deg, #2e1065 0%, #581c87 50%, #7e22ce 100%)',
    retro: 'linear-gradient(135deg, #451a03 0%, #78350f 50%, #9a3412 100%)',
    minimal: 'linear-gradient(135deg, #18181b 0%, #27272a 50%, #3f3f46 100%)',
  };
  if (category && gradients[category.toLowerCase()]) {
    return gradients[category.toLowerCase()];
  }
  return 'linear-gradient(135deg, #111827 0%, #1f2937 50%, #374151 100%)';
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const Composer: React.FC<ComposerProps> = ({
  conversationId,
  projectId,
  initialStyleId,
  initialAspectRatio,
  composerMode = 'create',
  modeSelected = true,
  onChangeComposerMode,
  onClearComposerMode,
  planSelected = false,
  onClearPlan,
  createModeAuthorized = false,
  editModeAuthorized = false,
  reverseEngineeringModeAuthorized = false,
  createModeAccess,
  editModeAccess,
  reverseEngineeringModeAccess,
  composerModesLoading = false,
  onUnlockComposerModes,
  unlockingComposerModes = false,
  reUpload,
  editSelectionLabel = null,
  onClearSelectionContext,
  draftPromptRequest = null,
  onEditMediaSynced,
  mentionFiles,
  onSendMessage,
  onStopStreaming,
  isStreaming = false,
  models,
  selectedModel,
  onSelectModel,
  editMode,
  onChangeEditMode,
  placeholder = 'Describe what you want FRAMORA to do...',
  isEditingMode = false,
  onToggleEditingMode,
  variant = 'sticky',
  workspaceMinimal = false,
}) => {
  const [text, setText] = useState('');
  const [workspaceRightsConfirmed, setWorkspaceRightsConfirmed] = useState(false);
  const workspaceRightsConfirmedRef = useRef(false);
  const workspaceFileInputRef = useRef<HTMLInputElement>(null);
  const [attachmentsByMode, setAttachmentsByMode] = useState<Record<ComposerMode, Attachment[]>>({
    create: [],
    edit: [],
    reverse_engineering: [],
  });
  const activeModeKeyRef = useRef<ComposerMode>('create');
  const setAttachmentsForMode = useCallback(
    (mode: ComposerMode, updater: Attachment[] | ((prev: Attachment[]) => Attachment[])) => {
      setAttachmentsByMode((prevMap) => {
        const prevList = prevMap[mode] ?? [];
        const nextList = typeof updater === 'function' ? updater(prevList) : updater;
        return { ...prevMap, [mode]: nextList };
      });
    },
    [],
  );
  const setAttachments = useCallback(
    (updater: Attachment[] | ((prev: Attachment[]) => Attachment[])) => {
      setAttachmentsForMode(activeModeKeyRef.current, updater);
    },
    [setAttachmentsForMode],
  );
  const [isDragging, setIsDragging] = useState(false);

  const aspectRatio: AspectRatio = initialAspectRatio || '9:16';
  const styleCloseTimerRef = useRef<number | null>(null);

  const closeStylePanel = useCallback(() => {
    if (styleCloseTimerRef.current !== null) {
      window.clearTimeout(styleCloseTimerRef.current);
      styleCloseTimerRef.current = null;
    }
    setStylePanelOpen(false);
    setHoveredStyleId(null);
  }, []);

  useEffect(() => {
    return () => {
      if (styleCloseTimerRef.current !== null) {
        window.clearTimeout(styleCloseTimerRef.current);
      }
    };
  }, []);

  // Animation style catalog & selection
  const [stylesCatalog, setStylesCatalog] = useState<AnimationStylePreset[]>([AUTO_STYLE, ...ANIMATION_STYLES.slice(1)]);
  const [loadingStyles, setLoadingStyles] = useState(false);
  const [stylesError, setStylesError] = useState<string | null>(null);
  const [selectedStyleId, setSelectedStyleId] = useState<string>(initialStyleId || 'kinetic-typography');
  const [styleUnavailableWarning, setStyleUnavailableWarning] = useState(false);
  const [stylePanelOpen, setStylePanelOpen] = useState(false);
  const [styleCategory, setStyleCategory] = useState<StyleCategory>('all');
  const [styleSearchQuery, setStyleSearchQuery] = useState('');
  const [hoveredStyleId, setHoveredStyleId] = useState<string | null>(null);
  const [activeHoverVideoId, setActiveHoverVideoId] = useState<string | null>(null);
  const [videoErrors, setVideoErrors] = useState<Record<string, boolean>>({});
  const [justSelectedStyle, setJustSelectedStyle] = useState(false);

  // Visual Mode (custom | user_selected | hybrid)
  const [visualMode, setVisualMode] = useState<'custom' | 'user_selected' | 'hybrid'>('custom');

  // Editing mode toggle
  const [editingMode, setEditingMode] = useState<boolean>(isEditingMode);

  // Floating menus & inline Edit upload drawer state
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
  const [editUploadPanelOpen, setEditUploadPanelOpen] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<Attachment | null>(null);

  // Optional Style Lab reference controller supplied by shell for coordinated RE prompt submission
  const stagedReRefs = reUpload?.stagedRefs ?? [];

  // Strictly three operating modes ('create' | 'edit' | 'reverse_engineering') with synchronous ref-backed submit guarantee
  const resolvedCreateAccess: ComposerModeAccessState = createModeAccess ?? {
    authorized: Boolean(createModeAuthorized),
  };
  const resolvedEditAccess: ComposerModeAccessState = editModeAccess ?? {
    authorized: Boolean(editModeAuthorized),
  };
  const resolvedReAccess: ComposerModeAccessState = reverseEngineeringModeAccess ?? {
    authorized: Boolean(reverseEngineeringModeAuthorized),
  };
  const rawUiMode = fromApiComposerMode(composerMode);
  const activeUiMode: ComposerMode =
    rawUiMode === 'reverse_engineering' && resolvedReAccess.authorized
      ? 'reverse_engineering'
      : rawUiMode === 'edit' && resolvedEditAccess.authorized
        ? 'edit'
        : rawUiMode === 'create' && resolvedCreateAccess.authorized
          ? 'create'
          : resolvedCreateAccess.authorized
            ? 'create'
            : resolvedEditAccess.authorized
              ? 'edit'
              : resolvedReAccess.authorized
                ? 'reverse_engineering'
                : rawUiMode;
  const composerModeRef = useRef<ComposerMode>(activeUiMode);
  activeModeKeyRef.current = activeUiMode;
  const attachments = attachmentsByMode[activeUiMode] ?? [];

  useEffect(() => {
    composerModeRef.current = activeUiMode;
  }, [activeUiMode]);

  useEffect(() => {
    if (!draftPromptRequest?.text) return;
    setText(draftPromptRequest.text);
    const raf = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [draftPromptRequest]);

  useEffect(() => {
    const onOpenPicker = () => {
      if (activeModeKeyRef.current === 'edit' && resolvedEditAccess.authorized) {
        setEditUploadPanelOpen(true);
      } else {
        setAttachMenuOpen(true);
      }
      textareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    window.addEventListener('framora:open-edit-media-picker', onOpenPicker);
    return () => window.removeEventListener('framora:open-edit-media-picker', onOpenPicker);
  }, [resolvedEditAccess.authorized]);

  // Slash / Mention menu state
  const [slashMenuMode, setSlashMenuMode] = useState<'slash' | 'mention' | null>(null);
  const [slashQuery, setSlashQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Refs
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachButtonRef = useRef<HTMLButtonElement>(null);
  const modelButtonRef = useRef<HTMLButtonElement>(null);
  const mobileSettingsButtonRef = useRef<HTMLButtonElement>(null);
  const styleButtonRef = useRef<HTMLButtonElement>(null);

  // File Inputs for multi-kind upload
  const scriptInputRef = useRef<HTMLInputElement>(null);
  const voiceoverInputRef = useRef<HTMLInputElement>(null);
  const brollInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const refVideoInputRef = useRef<HTMLInputElement>(null);

  // Video element refs for hover preview lifecycle
  const videoRefs = useRef<Record<string, HTMLVideoElement>>({});

  // Sync external props
  useEffect(() => {
    if (isEditingMode !== undefined) {
      setEditingMode(isEditingMode);
    }
  }, [isEditingMode]);

  // Fetch Published Animation Styles
  const fetchPublishedStyles = useCallback(async () => {
    setLoadingStyles(true);
    setStylesError(null);
    try {
      const res = await publicStylesApi.getPublishedStyles();
      const rawStyles = res.styles || [];

      if (rawStyles.length === 0) {
        // Fallback to built-in presets with no notice (0 published styles is normal and not an error)
        setStylesCatalog([AUTO_STYLE, ...ANIMATION_STYLES.slice(1)]);
        setStylesError(null);
      } else {
        const publishedPresets: AnimationStylePreset[] = rawStyles.map((s: any) => ({
          id: s.id,
          title: s.name,
          category: (s.category || 'all') as StyleCategory,
          categoryLabel: s.category ? s.category.charAt(0).toUpperCase() + s.category.slice(1) : 'General',
          sampleVideoUrl: s.previewVideo?.previewUrl || s.previewVideo?.videoUrl,
          posterUrl: s.previewVideo?.posterUrl,
          description: s.description || 'Verified animation skill renderer.',
          gradient: getDeterministicGradient(s.id, s.category),
          tags: s.capabilities || [],
        }));

        const showBuiltins = Boolean(res.showBuiltinStyles);
        if (showBuiltins) {
          setStylesCatalog([AUTO_STYLE, ...publishedPresets, ...ANIMATION_STYLES.slice(1)]);
        } else {
          setStylesCatalog([AUTO_STYLE, ...publishedPresets]);
        }
        setStylesError(null);
      }
    } catch {
      // In case of real request failure, fall back to built-ins and note the quiet error
      setStylesCatalog([AUTO_STYLE, ...ANIMATION_STYLES.slice(1)]);
      setStylesError("Couldn't load styles right now. Showing the built-in set.");
    } finally {
      setLoadingStyles(false);
    }
  }, []);

  useEffect(() => {
    fetchPublishedStyles();
  }, [fetchPublishedStyles]);

  // Validate initialStyleId against catalog once loaded
  useEffect(() => {
    if (initialStyleId) {
      const match = stylesCatalog.find((s) => s.id === initialStyleId);
      if (match) {
        setSelectedStyleId(match.id);
        setStyleUnavailableWarning(false);
      } else if (initialStyleId === 'auto') {
        setSelectedStyleId('auto');
        setStyleUnavailableWarning(false);
      } else {
        // Style was unpublished or deleted
        setStyleUnavailableWarning(true);
      }
    }
  }, [initialStyleId, stylesCatalog]);

  // Selected animation style object
  const selectedStyle =
    stylesCatalog.find((s) => s.id === selectedStyleId) ||
    stylesCatalog.find((s) => s.id === 'auto') ||
    AUTO_STYLE;

  // Auto-grow textarea height (default: 1-line 36px/44px up to 160px; workspaceMinimal: 2-line 48px up to 120px)
  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const isMobileInput = typeof window !== 'undefined' && window.innerWidth < 640;
    const minH = workspaceMinimal ? 48 : isMobileInput ? 44 : 36;
    const maxH = workspaceMinimal ? 120 : 160;
    const newHeight = Math.min(Math.max(el.scrollHeight, minH), maxH);
    el.style.height = `${newHeight}px`;
    el.style.overflowY = el.scrollHeight > maxH ? 'auto' : 'hidden';
  }, [workspaceMinimal]);

  useEffect(() => {
    syncTextareaHeight();
  }, [text, syncTextareaHeight]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.addEventListener('resize', syncTextareaHeight);
    return () => window.removeEventListener('resize', syncTextareaHeight);
  }, [syncTextareaHeight]);

  // Pause all videos when style panel closes
  useEffect(() => {
    if (!stylePanelOpen) {
      Object.values(videoRefs.current).forEach((v) => {
        if (v) {
          v.pause();
          v.currentTime = 0;
        }
      });
      setActiveHoverVideoId(null);
      setHoveredStyleId(null);
    }
  }, [stylePanelOpen]);



  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setText(val);

    const cursor = e.target.selectionStart;
    const textBeforeCursor = val.slice(0, cursor);

    const slashMatch = textBeforeCursor.match(/(?:^|\s)\/([a-zA-Z0-9_-]*)$/);
    const mentionMatch = textBeforeCursor.match(/(?:^|\s)@([a-zA-Z0-9_\-\./]*)$/);

    if (slashMatch) {
      setSlashMenuMode('slash');
      setSlashQuery(slashMatch[1]);
      setSelectedIndex(0);
    } else if (mentionMatch) {
      setSlashMenuMode('mention');
      setSlashQuery(mentionMatch[1]);
      setSelectedIndex(0);
    } else {
      setSlashMenuMode(null);
    }
  };

  const activeMentions = mentionFiles || MENTION_FILES;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMenuMode) {
      const itemsLength =
        slashMenuMode === 'slash' ? SLASH_COMMANDS.length : activeMentions.length;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (itemsLength > 0) setSelectedIndex((prev) => (prev + 1) % itemsLength);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (itemsLength > 0) setSelectedIndex((prev) => (prev - 1 + itemsLength) % itemsLength);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const selected =
          slashMenuMode === 'slash'
            ? SLASH_COMMANDS[selectedIndex]
            : activeMentions[selectedIndex];
        if (selected) {
          handleSelectSlashItem(selected);
        }
        return;
      }
      if (e.key === 'Escape') {
        setSlashMenuMode(null);
        return;
      }
    }

    // Shift + Tab cycles execution plan modes: Review -> Auto -> Storyboard
    if (e.shiftKey && e.key === 'Tab') {
      e.preventDefault();
      const modes: EditMode[] = ['ask', 'auto', 'plan'];
      const nextIdx = (modes.indexOf(editMode) + 1) % modes.length;
      onChangeEditMode(modes[nextIdx]);
      return;
    }

    // Enter sends cleanly unless Shift is held (Shift+Enter inserts newline) or IME is composing
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent?.isComposing) {
      e.preventDefault();
      handleSubmit();
      return;
    }

    // Cmd/Ctrl + Enter also sends
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleSelectSlashItem = (item: any) => {
    if (slashMenuMode === 'slash') {
      setText((prev) => prev.replace(/(?:^|\s)\/[a-zA-Z0-9_-]*$/, ` ${item.name} `));
    } else if (slashMenuMode === 'mention') {
      setText((prev) => prev.replace(/(?:^|\s)@[a-zA-Z0-9_\-\./]*$/, ` @${item.name} `));
    }
    setSlashMenuMode(null);
    textareaRef.current?.focus();
  };

  // Select Animation Style Preset (Single click, 200ms sparkle, debounced conversation patch)
  const handleSelectStyle = (preset: AnimationStylePreset) => {
    setSelectedStyleId(preset.id);
    setStyleUnavailableWarning(false);
    const prefersReducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (!prefersReducedMotion) {
      setJustSelectedStyle(true);
      setTimeout(() => setJustSelectedStyle(false), 300);
    }

    if (conversationId) {
      workspaceApi.updateConversation(conversationId, { selectedStyleId: preset.id }).catch(() => {});
    }

    if (styleCloseTimerRef.current !== null) {
      window.clearTimeout(styleCloseTimerRef.current);
    }
    styleCloseTimerRef.current = window.setTimeout(() => {
      styleCloseTimerRef.current = null;
      setStylePanelOpen(false);
      setHoveredStyleId(null);
    }, 200);
  };

  // Video hover preview handling (Single active video, respects prefers-reduced-motion)
  const handleCardMouseEnter = (presetId: string) => {
    setHoveredStyleId(presetId);
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!prefersReducedMotion && !videoErrors[presetId]) {
      setActiveHoverVideoId(presetId);
      const v = videoRefs.current[presetId];
      if (v) {
        v.play().catch(() => {});
      }
    }
  };

  const handleCardMouseLeave = (presetId: string) => {
    if (hoveredStyleId === presetId) {
      setHoveredStyleId(null);
    }
    if (activeHoverVideoId === presetId) {
      const v = videoRefs.current[presetId];
      if (v) {
        v.pause();
        v.currentTime = 0;
      }
      setActiveHoverVideoId(null);
    }
  };

  // Toggle Editing Mode
  const handleToggleEditing = () => {
    const next = !editingMode;
    setEditingMode(next);
    if (onToggleEditingMode) {
      onToggleEditingMode(next);
    }
  };

  // Visual mode change
  const handleVisualModeChange = (mode: 'custom' | 'user_selected' | 'hybrid') => {
    setVisualMode(mode);
    if (conversationId) {
      workspaceApi.updateConversation(conversationId, { visualMode: mode }).catch(() => {});
    }
  };

  // Multi-kind file upload & Edit category mapping
  const detectKind = (
    f: File,
  ): 'script' | 'captions' | 'voiceover' | 'broll' | 'reference_image' | 'font_file' | 'other' => {
    const name = f.name.toLowerCase();
    const type = f.type.toLowerCase();
    if (name.endsWith('.txt') || name.endsWith('.md') || type === 'text/plain' || type === 'text/markdown') {
      return 'script';
    }
    if (name.endsWith('.srt') || name.endsWith('.vtt')) {
      return 'captions';
    }
    if (name.match(/\.(ttf|otf|woff2?)$/)) {
      return 'font_file';
    }
    if (type.startsWith('audio/') || name.match(/\.(mp3|wav|aac|m4a|flac|ogg)$/)) {
      return 'voiceover';
    }
    if (type.startsWith('video/') || name.match(/\.(mp4|mov|webm|mkv)$/)) {
      return 'broll';
    }
    if (type.startsWith('image/') || name.match(/\.(jpg|jpeg|png|webp|svg)$/)) {
      return 'reference_image';
    }
    return 'other';
  };

  const defaultEditRoleForKind = (
    kind: 'script' | 'captions' | 'voiceover' | 'broll' | 'reference_video' | 'reference_image' | 'font_file' | 'other',
  ): EditAssetRole => {
    if (kind === 'reference_video') return 'reference_video';
    if (kind === 'reference_image') return 'image_graphic';
    if (kind === 'voiceover') return 'voiceover';
    if (kind === 'broll') return 'raw_footage';
    if (kind === 'font_file') return 'font_file';
    return 'other';
  };

  const formatFileSize = (bytes: number): string =>
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${Math.max(1, Math.round(bytes / 1024))} KB`;

  const uploadChunksAndFinalize = async (
    tempId: string,
    file: File,
    kind: 'script' | 'captions' | 'voiceover' | 'broll' | 'reference_video' | 'reference_image' | 'font_file' | 'other',
    editRole: EditAssetRole,
    abortCtrl: AbortController,
    resumeSession?: { ticketId: string; uploadUrl: string; confirmUrl: string; startOffset: number },
    targetMode: ComposerMode = activeModeKeyRef.current,
  ) => {
    try {
      let ticketId = resumeSession?.ticketId;
      let uploadUrl = resumeSession?.uploadUrl;
      let confirmUrl = resumeSession?.confirmUrl;
      let chunkSize = 5 * 1024 * 1024;
      let uploadedBytes = resumeSession?.startOffset ?? 0;

      if (!ticketId || !uploadUrl || !confirmUrl) {
        const intentRes = await storageApi.createUploadIntent({
          filename: file.name,
          size: file.size,
          mimeType: file.type || 'application/octet-stream',
          kind,
          conversationId,
          projectId,
        });
        ticketId = intentRes.ticketId;
        uploadUrl = intentRes.uploadUrl;
        confirmUrl = intentRes.confirmUrl;
        chunkSize = intentRes.chunkSize || chunkSize;
        uploadedBytes = 0;

        setAttachmentsForMode(targetMode, (prev) =>
          prev.map((a) =>
            a.id === tempId ? { ...a, ticketId, uploadUrl, confirmUrl } : a
          )
        );
      }

      while (uploadedBytes < file.size) {
        if (abortCtrl.signal.aborted) {
          throw new DOMException('Upload aborted', 'AbortError');
        }
        const start = uploadedBytes;
        const end = Math.min(start + chunkSize, file.size);
        const chunkBlob = file.slice(start, end);

        await storageApi.uploadChunk(
          uploadUrl,
          chunkBlob,
          (loadedInChunk) => {
            const currentTotal = start + loadedInChunk;
            const pct = Math.min(99, Math.round((currentTotal / file.size) * 100));
            setAttachmentsForMode(targetMode, (prev) =>
              prev.map((a) => (a.id === tempId ? { ...a, progress: pct } : a))
            );
          },
          abortCtrl.signal,
          start,
        );

        uploadedBytes = end;
        const pct = Math.min(99, Math.round((uploadedBytes / file.size) * 100));
        setAttachmentsForMode(targetMode, (prev) =>
          prev.map((a) => (a.id === tempId ? { ...a, progress: pct } : a))
        );
      }

      const confirmRes = await storageApi.confirmUpload(confirmUrl);
      const asset = confirmRes.asset;

      // Sync Edit Mode intake strictly for uploads initiated in Edit Mode (zero cross-mode leak)
      if (targetMode === 'edit' && resolvedEditAccess.authorized && projectId) {
        await editStudioApi
          .registerMedia(projectId, {
            assetId: asset.id,
            mediaRole: editRole,
            rightsConfirmed: workspaceMinimal ? workspaceRightsConfirmedRef.current : false,
          })
          .catch(() => {});
        onEditMediaSynced?.();
      }

      if (asset.status === 'processing') {
        setAttachmentsForMode(targetMode, (prev) =>
          prev.map((a) =>
            a.id === tempId
              ? {
                  ...a,
                  id: asset.id,
                  status: 'processing',
                  progress: 100,
                  url: asset.downloadUrl,
                  mime: asset.mime,
                  scriptText: asset.scriptText,
                }
              : a
          )
        );

        const pollInterval = setInterval(async () => {
          try {
            const probeRes = await storageApi.getAssetStatus(asset.id);
            const probed = probeRes.asset;
            if (probed.status === 'ready') {
              clearInterval(pollInterval);
              setAttachmentsForMode(targetMode, (prev) =>
                prev.map((a) =>
                  a.id === asset.id
                    ? {
                        ...a,
                        status: 'ready',
                        duration: probed.duration ? formatDuration(probed.duration) : undefined,
                        width: probed.width,
                        height: probed.height,
                        mime: probed.mime,
                        error: undefined,
                      }
                    : a
                )
              );
              if (targetMode === 'edit') {
                onEditMediaSynced?.();
              }
            } else if (probed.status === 'rejected') {
              clearInterval(pollInterval);
              setAttachmentsForMode(targetMode, (prev) =>
                prev.map((a) =>
                  a.id === asset.id
                    ? {
                        ...a,
                        status: 'error',
                        error: probed.error || 'Media validation failed',
                      }
                    : a
                )
              );
            }
          } catch {}
        }, 1200);

        setTimeout(() => clearInterval(pollInterval), 45000);
      } else {
        setAttachmentsForMode(targetMode, (prev) =>
          prev.map((a) =>
            a.id === tempId
              ? {
                  ...a,
                  id: asset.id,
                  status: 'ready',
                  progress: 100,
                  duration: asset.duration ? formatDuration(asset.duration) : undefined,
                  width: asset.width,
                  height: asset.height,
                  mime: asset.mime,
                  url: asset.downloadUrl,
                  scriptText: asset.scriptText,
                }
              : a
          )
        );
      }
    } catch (err: any) {
      if (abortCtrl.signal.aborted) {
        setAttachmentsForMode(targetMode, (prev) => prev.filter((a) => a.id !== tempId));
        return;
      }
      setAttachmentsForMode(targetMode, (prev) =>
        prev.map((a) =>
          a.id === tempId
            ? {
                ...a,
                status: 'error',
                error: err.message || 'Upload failed',
              }
            : a
        )
      );
    }
  };

  const startUpload = async (
    file: File,
    kind: 'script' | 'captions' | 'voiceover' | 'broll' | 'reference_video' | 'reference_image' | 'font_file' | 'other',
    explicitEditRole?: EditAssetRole,
    replaceAttachmentId?: string,
  ) => {
    const targetMode: ComposerMode = activeModeKeyRef.current;
    const tempId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const abortCtrl = new AbortController();
    const editRole = explicitEditRole || defaultEditRoleForKind(kind);

    let attType: Attachment['type'] = 'file';
    if (kind === 'script') attType = 'script';
    else if (kind === 'voiceover') attType = 'audio';
    else if (kind === 'broll' || kind === 'reference_video') attType = 'video';
    else if (kind === 'reference_image') attType = 'image';

    const newAttachment: Attachment = {
      id: tempId,
      name: file.name,
      size: formatFileSize(file.size),
      type: attType,
      kind,
      editRole,
      rawFile: file,
      mime: file.type || undefined,
      status: 'uploading',
      progress: 0,
      rightsConfirmed: false,
      abortController: abortCtrl,
    };

    if (replaceAttachmentId) {
      setAttachmentsForMode(targetMode, (prev) => {
        const old = prev.find((a) => a.id === replaceAttachmentId);
        old?.abortController?.abort();
        const exists = prev.some((a) => a.id === replaceAttachmentId);
        return exists ? prev.map((a) => (a.id === replaceAttachmentId ? newAttachment : a)) : [...prev, newAttachment];
      });
    } else {
      setAttachmentsForMode(targetMode, (prev) => [...prev, newAttachment]);
    }

    await uploadChunksAndFinalize(tempId, file, kind, editRole, abortCtrl, undefined, targetMode);
  };

  const handleFilesSelected = (
    files: FileList | File[],
    explicitKind?: 'script' | 'captions' | 'voiceover' | 'broll' | 'reference_video' | 'reference_image' | 'font_file' | 'other',
    explicitEditRole?: EditAssetRole,
    replaceAttachmentId?: string,
  ) => {
    const fileArr = Array.from(files);
    if (fileArr.length === 0) return;

    if (!replaceAttachmentId && attachments.length + fileArr.length > 10) {
      alert('Maximum 10 attachments allowed.');
      return;
    }

    let currentTotalSize = 0;
    for (const a of attachments) {
      if (a.rawFile && a.id !== replaceAttachmentId) currentTotalSize += a.rawFile.size;
    }

    for (const f of fileArr) {
      const kind = explicitKind || detectKind(f);
      const limit = UPLOAD_LIMITS[kind] || 25 * 1024 * 1024;

      if (f.size > limit) {
        const limitMb = Math.round(limit / (1024 * 1024));
        const fileMb = (f.size / (1024 * 1024)).toFixed(1);
        alert(`"${f.name}" (${fileMb}MB) exceeds the maximum allowed limit of ${limitMb}MB for ${kind}.`);
        continue;
      }

      if (currentTotalSize + f.size > 500 * 1024 * 1024) {
        alert(`Uploading "${f.name}" would exceed the 500MB cumulative storage limit.`);
        break;
      }

      currentTotalSize += f.size;
      startUpload(f, kind, explicitEditRole, replaceAttachmentId);
      if (replaceAttachmentId) break;
    }
  };

  const handleEditMediaUpload = (
    files: FileList,
    options: { categoryId: EditUploadCategoryOption['id']; defaultRole: EditAssetRole; replaceAttachmentId?: string },
  ) => {
    const fileArr = Array.from(files);
    for (const f of fileArr) {
      const guessed = detectKind(f);
      let kind: 'script' | 'captions' | 'voiceover' | 'broll' | 'reference_video' | 'reference_image' | 'font_file' | 'other' = guessed;
      let role: EditAssetRole = options.defaultRole;

      if (options.categoryId === 'primary_footage' || options.categoryId === 'b_roll') {
        if (guessed !== 'broll' && f.type && !f.type.startsWith('video/')) {
          kind = guessed;
          role = defaultEditRoleForKind(guessed);
        } else {
          kind = 'broll';
        }
      } else if (options.categoryId === 'reference_materials') {
        if (guessed === 'reference_image' || f.type.startsWith('image/')) {
          kind = 'reference_image';
          role = 'reference_image';
        } else {
          kind = 'reference_video';
          role = 'reference_video';
        }
      } else if (options.categoryId === 'audio') {
        kind = 'voiceover';
      } else if (options.categoryId === 'other_media') {
        if (guessed === 'reference_image') {
          kind = 'reference_image';
          role = 'image_graphic';
        } else if (guessed === 'captions') {
          kind = 'captions';
          role = 'other';
        } else if (guessed === 'font_file') {
          kind = 'font_file';
          role = 'font_file';
        } else {
          kind = guessed === 'script' ? 'script' : 'other';
          role = 'other';
        }
      }

      handleFilesSelected([f], kind, role, options.replaceAttachmentId);
      if (options.replaceAttachmentId) break;
    }
  };

  const handleEditRoleChange = (id: string, nextRole: EditAssetRole) => {
    const targetMode = activeModeKeyRef.current;
    setAttachmentsForMode(targetMode, (prev) =>
      prev.map((a) => (a.id === id ? { ...a, editRole: nextRole } : a))
    );
    const target = attachments.find((a) => a.id === id);
    if (targetMode === 'edit' && target && !id.startsWith('up-') && resolvedEditAccess.authorized && projectId) {
      void editStudioApi
        .registerMedia(projectId, {
          assetId: id,
          mediaRole: nextRole,
          rightsConfirmed: workspaceMinimal ? workspaceRightsConfirmedRef.current : Boolean(target.rightsConfirmed),
        })
        .then(() => onEditMediaSynced?.())
        .catch(() => {});
    }
  };

  const handleRetryUpload = async (att: Attachment) => {
    if (!att.rawFile || !att.kind) return;
    const targetMode = activeModeKeyRef.current;
    const role = att.editRole || defaultEditRoleForKind(att.kind);

    if (att.ticketId && att.uploadUrl && att.confirmUrl) {
      try {
        const statusRes = await storageApi.getUploadStatus(att.ticketId);
        if (!statusRes.complete && statusRes.receivedBytes < att.rawFile.size) {
          const abortCtrl = new AbortController();
          setAttachmentsForMode(targetMode, (prev) =>
            prev.map((a) =>
              a.id === att.id ? { ...a, status: 'uploading', error: undefined, abortController: abortCtrl } : a
            )
          );
          await uploadChunksAndFinalize(att.id, att.rawFile, att.kind, role, abortCtrl, {
            ticketId: att.ticketId,
            uploadUrl: att.uploadUrl,
            confirmUrl: att.confirmUrl,
            startOffset: statusRes.receivedBytes,
          }, targetMode);
          return;
        }
      } catch {
        // Fallback to clean retry below when ticket is expired or unavailable
      }
    }

    setAttachmentsForMode(targetMode, (prev) => prev.filter((a) => a.id !== att.id));
    startUpload(att.rawFile, att.kind, role);
  };

  const handleRemoveAttachment = (id: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target?.abortController) {
        target.abortController.abort();
      }
      return prev.filter((a) => a.id !== id);
    });
  };

  const handleInsertScript = (scriptText: string) => {
    setText((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return scriptText;
      return `${trimmed}\n\n${scriptText}`;
    });
    if (textareaRef.current) {
      textareaRef.current.focus();
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFilesSelected(e.dataTransfer.files);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    if (e.clipboardData.files && e.clipboardData.files.length > 0) {
      e.preventDefault();
      handleFilesSelected(e.clipboardData.files);
    }
  };

  // Source video attachment detection for editing mode
  const sourceVideoAttachment = attachments.find(
    (a) =>
      (a.status === 'ready' || !a.status) &&
      (a.kind === 'broll' || a.kind === 'reference_video' || a.type === 'video' || a.name.match(/\.(mp4|mov|webm|mkv)$/i))
  );

  // Send validation & submit handler
  const hasUploading = attachments.some((a) => a.status === 'uploading');
  const hasProcessing = attachments.some((a) => a.status === 'processing');
  const hasReadyAttachments = attachments.some((a) => a.status === 'ready' || (!a.status && a.id));
  const isMediaAttachment = (a: Attachment) =>
    ['video', 'audio', 'image'].includes(a.type || '') ||
    ['broll', 'reference_video', 'voiceover', 'reference_image'].includes(a.kind || '');
  const hasMediaAttachments = attachments.some(isMediaAttachment);
  const workspaceRightsBlocked = Boolean(workspaceMinimal && hasMediaAttachments && !workspaceRightsConfirmed);
  const editRightsBlocked = Boolean(
    !workspaceMinimal &&
      activeUiMode === 'edit' &&
      attachments.some((a) => isMediaAttachment(a) && !a.rightsConfirmed),
  );
  const hasReadyReRefs =
    activeUiMode === 'reverse_engineering' && stagedReRefs.some((r) => r.attachment.status === 'ready');

  useEffect(() => {
    if (attachments.length === 0 && workspaceRightsConfirmed) {
      workspaceRightsConfirmedRef.current = false;
      setWorkspaceRightsConfirmed(false);
    }
  }, [attachments.length, workspaceRightsConfirmed]);

  const noAuthorizedMode =
    !composerModesLoading &&
    !resolvedCreateAccess.authorized &&
    !resolvedEditAccess.authorized &&
    !resolvedReAccess.authorized;
  const legacyInlineEditActive = editingMode && activeUiMode === 'create' && !resolvedCreateAccess.authorized;
  const isSendDisabled =
    noAuthorizedMode ||
    isStreaming ||
    hasUploading ||
    hasProcessing ||
    workspaceRightsBlocked ||
    editRightsBlocked ||
    (legacyInlineEditActive
      ? !sourceVideoAttachment || !text.trim()
      : !text.trim() && !hasReadyAttachments && !hasReadyReRefs);

  const getSendDisabledTooltip = () => {
    if (noAuthorizedMode) return 'Workspace capabilities require authorization';
    if (isStreaming) return 'Production assistant is responding';
    if (hasUploading) return 'Waiting for uploads to finish';
    if (hasProcessing) return 'Validating media attachments (Checking...)';
    if (workspaceRightsBlocked) return 'Confirm "I own or have rights to this media" before sending';
    if (editRightsBlocked) return 'Confirm usage rights for each attached media item before sending';
    if (legacyInlineEditActive && !sourceVideoAttachment) return 'Attach a video to edit before submitting';
    if (legacyInlineEditActive && !text.trim()) return 'Describe what changes you want to apply';
    if (!text.trim() && !hasReadyAttachments && !hasReadyReRefs) {
      return 'Describe what you want to create, edit, or reverse-engineer — or attach media via +';
    }
    return 'Send instruction (Enter · Shift+Enter for newline)';
  };

  const handleSubmit = () => {
    if (isSendDisabled) return;

    const submitMode = activeUiMode;
    const readyReAttachments =
      submitMode === 'reverse_engineering'
        ? stagedReRefs.filter((r) => r.attachment.status === 'ready').map((r) => r.attachment)
        : [];
    const readyLocalAttachments = attachments.filter((a) => a.status === 'ready' || !a.status);
    const seenIds = new Set<string>();
    const combinedReadyAttachments: Attachment[] = [];
    for (const att of [...readyLocalAttachments, ...readyReAttachments]) {
      if (att.id && seenIds.has(att.id)) continue;
      if (att.id) seenIds.add(att.id);
      combinedReadyAttachments.push(att);
    }

    const attachmentRoles: Record<string, string> = {};
    const attachmentRightsConfirmed: Record<string, boolean> = {};
    for (const r of readyReAttachments) {
      if (r.id) attachmentRoles[r.id] = r.reRole || 'reference_video';
    }
    for (const att of readyLocalAttachments) {
      if (att.id) {
        attachmentRoles[att.id] =
          submitMode === 'reverse_engineering' && att.reRole
            ? att.reRole
            : att.editRole || defaultEditRoleForKind(att.kind || 'other');
        if (submitMode === 'create' || submitMode === 'edit' || workspaceMinimal) {
          attachmentRightsConfirmed[att.id] = workspaceMinimal
            ? Boolean(workspaceRightsConfirmed || att.rightsConfirmed)
            : Boolean(att.rightsConfirmed);
        }
      }
    }

    onSendMessage(
      text.trim() || `Process ${combinedReadyAttachments.length} attached media resource(s).`,
      combinedReadyAttachments,
      {
        aspectRatio,
        animationStyle: selectedStyleId,
        visualMode,
        editingMode,
        sourceVideo: sourceVideoAttachment,
        composerMode: composerModeRef.current,
        attachmentRoles,
        attachmentRightsConfirmed:
          submitMode === 'create' || submitMode === 'edit' || workspaceMinimal ? attachmentRightsConfirmed : undefined,
        modelId: selectedModel?.id,
      },
    );

    setText('');
    workspaceRightsConfirmedRef.current = false;
    setWorkspaceRightsConfirmed(false);
    setAttachmentsForMode(submitMode, []);
    setEditUploadPanelOpen(false);
    setSlashMenuMode(null);
  };

  // Computed layout state for Plan & unified prompt placeholder
  const activePlanOption =
    DIRECTION_PLAN_OPTIONS.find((opt) => opt.id === editMode) ?? DIRECTION_PLAN_OPTIONS[0];

  const composerPlaceholder = (() => {
    if (editingMode) {
      return 'Upload your video, then tell me what to change (cuts, captions, transitions, effects)...';
    }
    if (activeUiMode === 'edit') {
      return planSelected
        ? `${activePlanOption.shortLabel} · Attach or select footage, then describe cuts, B-roll, or pacing changes...`
        : 'Describe cuts, B-roll pacing, captions, or audio changes for your footage...';
    }
    if (activeUiMode === 'reverse_engineering') {
      return planSelected
        ? `${activePlanOption.shortLabel} · Attach reference clips or frames to extract a reusable style recipe...`
        : 'Attach reference video(s) or frames and describe the production style to extract...';
    }
    if (planSelected) {
      return `${activePlanOption.shortLabel} · Describe a new video idea, script, voiceover, or storyboard to create...`;
    }
    return placeholder;
  })();

  // Filtered styles for the panel
  const filteredStyles = stylesCatalog.filter((s) => {
    const matchesCategory =
      styleCategory === 'all' || s.category === styleCategory || s.id === 'auto';
    const matchesSearch =
      !styleSearchQuery.trim() ||
      s.title.toLowerCase().includes(styleSearchQuery.toLowerCase()) ||
      s.description.toLowerCase().includes(styleSearchQuery.toLowerCase()) ||
      s.tags?.some((t) => t.toLowerCase().includes(styleSearchQuery.toLowerCase()));
    return matchesCategory && matchesSearch;
  });

  return (
    <div
      data-testid="composer-sticky-container"
      className={
        workspaceMinimal
          ? 'relative z-[var(--z-composer,10)] w-full p-0 m-0 bg-[var(--cc-page)] select-none box-border'
          : variant === 'inline'
            ? 'relative z-[var(--z-composer,10)] w-full px-3 sm:px-6 select-none'
            : 'sticky bottom-0 z-[var(--z-composer,10)] w-full px-3 sm:px-6 pt-1 pb-[max(8px,env(safe-area-inset-bottom))] bg-[var(--cc-page)] select-none'
      }
    >
      <div className={workspaceMinimal ? 'relative w-full' : 'relative w-full max-w-[680px] mx-auto'}>
        {/* Floating Slash/Mention picker */}
        {slashMenuMode && (
          <SlashMenu
            mode={slashMenuMode}
            query={slashQuery}
            selectedIndex={selectedIndex}
            mentionFiles={activeMentions}
            onSelect={handleSelectSlashItem}
            onClose={() => setSlashMenuMode(null)}
          />
        )}

        {/* Outer Composer Card */}
        <div
          data-has-text={workspaceMinimal && text.trim().length > 0 ? 'true' : 'false'}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onPaste={handlePaste}
          className={
            workspaceMinimal
              ? `relative overflow-visible w-full box-border rounded-[var(--radius-sm,9px)] border composer-card composer-card--workspace-minimal p-2 flex flex-col gap-1.5 transition-[border-color,box-shadow] motion-reduce:transition-none ${
                  isDragging
                    ? 'border-dashed !border-[var(--cc-accent)] bg-[var(--cc-sidebar)]/80'
                    : ''
                }`
              : `relative overflow-visible w-full rounded-media border composer-card p-[10px] flex flex-col gap-[6px] transition-all duration-200 shadow-sm ${
                  isStreaming ? 'composer-generating' : ''
                } ${
                  isDragging
                    ? 'border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)]/80'
                    : 'border-[var(--cc-border)] bg-[var(--cc-card)]'
                }`
          }
        >
          {/* Drag and Drop Overlay */}
          {isDragging && (
            <div className="absolute inset-0 z-40 rounded-media border-2 border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-card)]/90 backdrop-blur-xs flex flex-col items-center justify-center gap-2 pointer-events-none">
              <Upload size={24} className="text-[var(--cc-text)] animate-bounce" />
              <div className="text-[13px] font-medium text-[var(--cc-text)]">
                Drop script, voice-over, B-roll or images
              </div>
            </div>
          )}

          {/* Zone B: Inner Prompt Input Box */}
          <div className="composer-inner-box">
            {/* Target Context Indicator (inside prompt box when user targets a scene/clip) */}
            {editSelectionLabel && (
              <div className="flex flex-wrap items-center gap-1.5 pb-2 mb-1.5 claude-hairline-b">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[10.5px] border border-[var(--cc-accent)]/50 bg-[var(--cc-accent-subtle)] text-[var(--cc-text)]">
                  <span>Target: {editSelectionLabel}</span>
                  {onClearSelectionContext && (
                    <button
                      type="button"
                      aria-label="Clear timeline selection"
                      onClick={onClearSelectionContext}
                      className="hover:text-[var(--cc-accent)] ml-0.5 cursor-pointer"
                    >
                      <X size={10} />
                    </button>
                  )}
                </span>
              </div>
            )}

            {/* Attachment Row (Create / Edit / Reverse Engineering modes) */}
            {(attachments.length > 0 || (editingMode && !sourceVideoAttachment)) && (
              <div className="flex flex-wrap items-center gap-1.5 pb-2 mb-1.5 claude-hairline-b">
                {/* Editing mode "Upload video" slot when no video is attached */}
                {editingMode && !sourceVideoAttachment && (
                  <button
                    onClick={() => brollInputRef.current?.click()}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-control text-[11.5px] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[var(--cc-text)] hover:border-[var(--cc-text)]/40 transition-all group"
                  >
                    <Upload size={12} strokeWidth={2} className="group-hover:-translate-y-0.5 transition-transform" />
                    <span className="font-medium">Upload source video to edit</span>
                  </button>
                )}

                {/* Attached File Chips with Upload State */}
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className={`flex items-center gap-1.5 px-2 py-1 rounded-sm text-[11.5px] font-mono border bg-[var(--cc-card)] text-[var(--cc-text)] shadow-xs animate-fadeIn ${
                      att.status === 'error'
                        ? 'border-rose-500/50 bg-rose-500/10'
                        : 'border-[var(--cc-border)]'
                    }`}
                  >
                    {att.status === 'uploading' ? (
                      <div className="w-3 h-3 rounded-full border border-[var(--cc-accent)] border-t-transparent animate-spin" />
                    ) : att.status === 'processing' ? (
                      <div className="w-3 h-3 rounded-full border border-amber-400 border-t-transparent animate-spin" />
                    ) : att.status === 'error' ? (
                      <AlertCircle size={12} strokeWidth={1.75} className="text-rose-400" />
                    ) : att.type === 'script' || att.kind === 'script' ? (
                      <FileText size={12} strokeWidth={1.75} className="text-amber-400" />
                    ) : att.type === 'video' || att.kind === 'broll' || att.kind === 'reference_video' ? (
                      <Film size={12} strokeWidth={1.75} className="text-blue-400" />
                    ) : att.type === 'audio' || att.kind === 'voiceover' ? (
                      <Music size={12} strokeWidth={1.75} style={{ color: 'var(--cc-accent)' }} />
                    ) : (
                      <ImageIcon size={12} strokeWidth={1.75} className="text-emerald-400" />
                    )}

                    <span className="truncate max-w-[130px]">{att.name}</span>

                    {/* Progress indicator or size/duration */}
                    {att.status === 'uploading' ? (
                      <div className="flex items-center gap-1">
                        <div className="w-10 h-1 bg-[var(--cc-border)] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[var(--cc-accent)] transition-all duration-150"
                            style={{ width: `${att.progress || 0}%` }}
                          />
                        </div>
                        <span className="text-[10px] text-[var(--cc-muted)]">{att.progress || 0}%</span>
                      </div>
                    ) : att.status === 'processing' ? (
                      <span className="text-[10px] text-amber-400 font-medium font-sans">Checking...</span>
                    ) : att.status === 'error' ? (
                      <span className="text-[10px] text-rose-400 truncate max-w-[80px]" title={att.error}>
                        {att.error || 'Failed'}
                      </span>
                    ) : (
                      <>
                        {att.size && workspaceMinimal && (
                          <span className="text-[10px] text-[var(--cc-muted)] font-mono">
                            {att.size}
                          </span>
                        )}
                        {att.duration && (
                          <span className="text-[10px] text-[var(--cc-muted)] font-mono">
                            ({att.duration})
                          </span>
                        )}
                        {!workspaceMinimal && activeUiMode === 'reverse_engineering' && (
                          <select
                            data-testid="attachment-re-role-select"
                            aria-label={`Reference role for ${att.name}`}
                            value={att.reRole || 'overall'}
                            onChange={(e) => {
                              const nextRole = e.target.value as Attachment['reRole'];
                              setAttachments((prev) =>
                                prev.map((item) => (item.id === att.id ? { ...item, reRole: nextRole } : item)),
                              );
                            }}
                            className="bg-[var(--cc-sidebar)] border border-[var(--cc-border)] rounded px-1 py-0.5 text-[10px] font-mono text-[var(--cc-text)] outline-none"
                          >
                            <option value="overall">role: overall</option>
                            <option value="pacing">role: pacing</option>
                            <option value="color">role: color</option>
                            <option value="typography">role: type</option>
                            <option value="transitions">role: cuts</option>
                            <option value="audio">role: audio</option>
                            <option value="camera">role: camera</option>
                          </select>
                        )}
                        {!workspaceMinimal &&
                          (activeUiMode === 'create' ||
                            (activeUiMode === 'edit' && isMediaAttachment(att))) && (
                          <button
                            type="button"
                            data-testid="attachment-rights-toggle"
                            onClick={() => {
                              const nextRights = !att.rightsConfirmed;
                              setAttachmentsForMode(activeUiMode, (prev) =>
                                prev.map((item) =>
                                  item.id === att.id
                                    ? { ...item, rightsConfirmed: nextRights }
                                    : item,
                                ),
                              );
                              if (
                                activeUiMode === 'edit' &&
                                att.id &&
                                !att.id.startsWith('up-') &&
                                resolvedEditAccess.authorized &&
                                projectId
                              ) {
                                void editStudioApi
                                  .updateMedia(projectId, att.id, { rightsConfirmed: nextRights })
                                  .then(() => onEditMediaSynced?.())
                                  .catch(() => {});
                              }
                            }}
                            title={
                              att.rightsConfirmed
                                ? 'Usage rights confirmed'
                                : 'Click to confirm usage rights before processing this asset'
                            }
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono border transition-colors cursor-pointer ${
                              att.rightsConfirmed
                                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                                : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                            }`}
                          >
                            {att.rightsConfirmed ? 'Rights OK' : 'Confirm rights'}
                          </button>
                        )}
                        {att.scriptText && (
                          <button
                            onClick={() => handleInsertScript(att.scriptText!)}
                            title="Insert script into prompt"
                            className="flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[10px] bg-[var(--cc-sidebar)] hover:bg-[var(--cc-accent-subtle)] text-[var(--cc-accent)] transition-colors"
                          >
                            <Sparkles size={9} />
                            <span>Insert</span>
                          </button>
                        )}
                      </>
                    )}

                    {/* Retry button on error */}
                    {att.status === 'error' && (
                      <button
                        onClick={() => handleRetryUpload(att)}
                        title="Retry upload"
                        className="p-0.5 text-[var(--cc-muted)] hover:text-[var(--cc-text)] transition-colors"
                      >
                        <RotateCw size={11} strokeWidth={1.75} />
                      </button>
                    )}

                    {/* Remove button */}
                    <button
                      onClick={() => handleRemoveAttachment(att.id)}
                      title="Remove attachment"
                      className="p-0.5 text-[var(--cc-muted)] hover:text-rose-500 transition-colors"
                    >
                      <X size={11} strokeWidth={1.75} />
                    </button>
                  </div>
                ))}

                {/* Single required rights confirmation when media attached in workspace minimal mode */}
                {workspaceMinimal && hasMediaAttachments && (
                  <label className="w-full inline-flex items-center gap-1.5 pt-1 text-[11px] text-[var(--cc-text)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="ew-composer-rights-checkbox"
                      checked={workspaceRightsConfirmed}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        workspaceRightsConfirmedRef.current = checked;
                        setWorkspaceRightsConfirmed(checked);
                        const isMediaItem = (item: Attachment) =>
                          ['video', 'audio', 'image'].includes(item.type || '') ||
                          ['broll', 'reference_video', 'voiceover', 'reference_image'].includes(item.kind || '');
                        setAttachments((prev) =>
                          prev.map((item) =>
                            isMediaItem(item) ? { ...item, rightsConfirmed: checked } : item,
                          ),
                        );
                        if (activeModeKeyRef.current === 'edit' && resolvedEditAccess.authorized && projectId) {
                          const syncedIds = attachments
                            .filter((item) => isMediaItem(item) && item.id && !item.id.startsWith('up-'))
                            .map((item) => item.id);
                          if (syncedIds.length > 0) {
                            Promise.all(
                              syncedIds.map((id) =>
                                editStudioApi
                                  .updateMedia(projectId, id, { rightsConfirmed: checked })
                                  .catch(() => {}),
                              ),
                            ).then(() => onEditMediaSynced?.());
                          }
                        }
                      }}
                      className="accent-[var(--cc-accent)]"
                    />
                    <span>I own or have rights to this media</span>
                  </label>
                )}
              </div>
            )}

            {/* Main Auto-growing Prompt Textarea */}
            <textarea
              data-testid="composer-textarea"
              aria-label={composerPlaceholder}
              ref={textareaRef}
              value={text}
              onChange={handleTextChange}
              onKeyDown={handleKeyDown}
              placeholder={composerPlaceholder}
              rows={workspaceMinimal ? 2 : 1}
              className={
                workspaceMinimal
                  ? 'composer-textarea-input block w-full bg-transparent resize-none border-none focus:outline-none text-[16px] md:text-[14px] leading-[20px] py-1 px-0.5 text-[var(--cc-text)] caret-[var(--cc-accent)] placeholder-[var(--cc-muted)] claude-scroll'
                  : 'composer-textarea-input block w-full bg-transparent resize-none border-none focus:outline-none text-[14px] leading-[20px] py-[8px] px-0.5 text-[var(--cc-text)] placeholder-[var(--cc-muted)] claude-scroll'
              }
              style={{ minHeight: workspaceMinimal ? '48px' : '36px', maxHeight: workspaceMinimal ? '120px' : '160px' }}
            />

            {/* Categorized Media Role Tray (hidden in minimal workspace variant; roles inferred automatically) */}
            {!workspaceMinimal &&
              activeUiMode === 'edit' &&
              resolvedEditAccess.authorized &&
              (editUploadPanelOpen ||
                attachments.some(
                  (a) =>
                    a.kind === 'broll' ||
                    a.kind === 'reference_video' ||
                    a.editRole === 'raw_footage' ||
                    a.editRole === 'b_roll',
                )) && (
              <EditMediaUploadPanel
                attachments={attachments}
                isExpanded={editUploadPanelOpen}
                onToggleExpanded={() => setEditUploadPanelOpen((prev) => !prev)}
                onFilesUpload={handleEditMediaUpload}
                onRetryOrResume={handleRetryUpload}
                onRemoveAttachment={handleRemoveAttachment}
                onChangeRole={handleEditRoleChange}
                onPreviewAttachment={(att) => setPreviewAttachment(att)}
              />
            )}
          </div>

          {/* Hidden File Inputs for Typed Attachments */}
          <input
            type="file"
            ref={scriptInputRef}
            accept=".txt,.md,text/plain,text/markdown"
            onChange={(e) => {
              if (e.target.files) handleFilesSelected(e.target.files, 'script');
              e.target.value = '';
            }}
            className="hidden"
          />
          <input
            type="file"
            ref={voiceoverInputRef}
            accept="audio/*,.mp3,.wav,.aac,.m4a,.flac,.ogg"
            onChange={(e) => {
              if (e.target.files) handleFilesSelected(e.target.files, 'voiceover');
              e.target.value = '';
            }}
            className="hidden"
          />
          <input
            type="file"
            ref={brollInputRef}
            accept="video/*,.mp4,.mov,.webm"
            onChange={(e) => {
              if (e.target.files) handleFilesSelected(e.target.files, 'broll');
              e.target.value = '';
            }}
            className="hidden"
          />
          <input
            type="file"
            ref={imageInputRef}
            accept="image/*,.jpg,.jpeg,.png,.webp"
            multiple
            onChange={(e) => {
              if (e.target.files) handleFilesSelected(e.target.files, 'reference_image');
              e.target.value = '';
            }}
            className="hidden"
          />
          <input
            type="file"
            data-testid="composer-ref-video-input"
            ref={refVideoInputRef}
            accept="video/*,.mp4,.mov,.webm"
            multiple
            onChange={(e) => {
              if (e.target.files) handleFilesSelected(e.target.files, 'reference_video');
              e.target.value = '';
            }}
            className="hidden"
          />

          {/* Hidden unified file picker for minimal workspace variant */}
          {workspaceMinimal && (
            <input
              type="file"
              data-testid="composer-workspace-file-input"
              ref={workspaceFileInputRef}
              multiple
              accept="video/*,audio/*,image/*,.mp4,.mov,.webm,.mp3,.wav,.aac,.m4a,.jpg,.jpeg,.png,.webp,.txt,.md,.srt,.vtt"
              onChange={(e) => {
                if (e.target.files) handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
          )}

          {/* Zone C: Bottom Toolbar */}
          {workspaceMinimal ? (
            <div
              data-testid="composer-bottom-toolbar"
              className="flex items-center justify-between gap-2 min-h-[30px]"
            >
              <span aria-live="polite" aria-atomic="true" className="sr-only">
                {isStreaming
                  ? 'Sending message'
                  : workspaceRightsBlocked
                    ? 'Confirm media ownership or rights before sending'
                    : hasUploading
                      ? 'Uploading attachments'
                      : attachments.some((a) => a.status === 'error')
                        ? 'Attachment upload failed'
                        : ''}
              </span>
              <button
                type="button"
                data-testid="composer-attach-btn"
                onClick={() => workspaceFileInputRef.current?.click()}
                title="Attach media or script"
                aria-label="Attach media or script"
                className="min-h-[44px] min-w-[44px] md:min-h-[30px] md:min-w-[30px] md:h-[30px] md:w-[30px] inline-flex items-center justify-center rounded-[var(--radius-sm,9px)] border border-[var(--cc-subtle)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:bg-[var(--cc-sidebar)] hover:border-[var(--cc-text)]/70 active:scale-95 transition-colors motion-reduce:transition-none motion-reduce:active:scale-100 shrink-0 cursor-pointer"
              >
                <Plus size={15} strokeWidth={1.75} aria-hidden="true" />
              </button>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStopStreaming}
                  aria-label="Stop generation"
                  title="Stop generation (Esc)"
                  className="min-h-[44px] min-w-[44px] md:min-h-[30px] md:min-w-[30px] md:h-[30px] md:w-[30px] rounded-[var(--radius-sm,9px)] flex items-center justify-center bg-rose-500 hover:bg-rose-600 active:scale-95 text-white border border-rose-400 shadow-xs shrink-0 cursor-pointer motion-reduce:active:scale-100"
                >
                  <Square size={11} strokeWidth={2} fill="currentColor" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="composer-submit-btn"
                  data-send-state={isSendDisabled ? 'disabled' : 'enabled'}
                  onClick={handleSubmit}
                  disabled={isSendDisabled}
                  aria-label={isSendDisabled ? getSendDisabledTooltip() : 'Send message'}
                  title={getSendDisabledTooltip()}
                  className={`min-h-[44px] min-w-[44px] md:min-h-[30px] md:min-w-[30px] md:h-[30px] md:w-[30px] rounded-[var(--radius-sm,9px)] border flex items-center justify-center shrink-0 transition-colors motion-reduce:transition-none ${
                    isSendDisabled
                      ? 'text-[var(--cc-muted)] border-[var(--cc-subtle)]/60 cursor-not-allowed'
                      : 'text-[#111111] border-[var(--cc-accent)] hover:brightness-110 active:scale-95 motion-reduce:active:scale-100 shadow-xs cursor-pointer'
                  }`}
                  style={{
                    backgroundColor: isSendDisabled ? 'var(--cc-border-strong)' : 'var(--cc-accent)',
                  }}
                >
                  <ArrowUp size={14} strokeWidth={2.25} aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
          <div
            data-testid="composer-bottom-toolbar"
            className="composer-toolbar flex items-center gap-[6px] min-h-[30px] text-[12.5px]"
          >
            {/* Left Group: +, Tools, Create/Edit/Reverse with uniform 6px gaps */}
            <div className="composer-toolbar-left flex items-center gap-[6px] min-w-0 shrink-0">
              {/* 1. Attach '+' Menu Button */}
              <button
                ref={attachButtonRef}
                type="button"
                data-testid="composer-attach-btn"
                onClick={() => setAttachMenuOpen(!attachMenuOpen)}
                title="Attach media or script"
                aria-label="Attach media or script"
                className="composer-attach-btn h-[30px] w-[30px] inline-flex items-center justify-center rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] transition-colors group focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-border-strong)] shrink-0 cursor-pointer"
              >
                <span className="inline-flex items-center justify-center transition-transform duration-200 group-hover:rotate-90">
                  <Plus size={14} strokeWidth={1.75} />
                </span>
              </button>

              {/* 2. Select Execution & Visual Plan Toggle ("Tools") */}
              <ComposerPlanSelector
                plan={editMode}
                planSelected={planSelected}
                onChangePlan={(nextPlan) => onChangeEditMode(nextPlan)}
                onClearPlan={onClearPlan}
                visualMode={visualMode}
                onChangeVisualMode={handleVisualModeChange}
              />

              {/* Quick media count chip when attachments exist */}
              {resolvedEditAccess.authorized && attachments.length > 0 && (
                <button
                  type="button"
                  data-testid="edit-media-attached-badge"
                  onClick={() => setEditUploadPanelOpen((prev) => !prev)}
                  className="composer-media-badge hidden sm:inline-flex h-[30px] items-center px-2 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[12px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] transition-colors shrink-0 cursor-pointer whitespace-nowrap"
                >
                  Media: {attachments.length}
                </button>
              )}

              {/* 3. Create / Edit / Reverse Switch */}
              <div className="composer-mode-slot min-w-0">
                <ComposerModeSelector
                  embedded={true}
                  activeMode={activeUiMode}
                  options={getComposerModeOptions({
                    create: resolvedCreateAccess,
                    edit: resolvedEditAccess,
                    reverseEngineering: resolvedReAccess,
                    loading: composerModesLoading,
                  })}
                  onSelectMode={(nextMode) => onChangeComposerMode?.(nextMode)}
                  onUnlockMode={(mode) => {
                    void onUnlockComposerModes?.([mode]);
                  }}
                  disabled={isStreaming}
                  loading={unlockingComposerModes}
                />
              </div>
            </div>

            {/* Right Group: Style selector + Engine Model + Send pushed cleanly to end with 6px gaps */}
            <div className="composer-toolbar-right ml-auto flex items-center gap-[6px] min-w-0 shrink">
              {/* Animation Style Selector Button (up to 180px wide, ellipsis only on overflow, full name tooltip) */}
              <button
                ref={styleButtonRef}
                type="button"
                data-testid="composer-style-selector"
                onClick={() => setStylePanelOpen(!stylePanelOpen)}
                aria-label={`Animation style: ${selectedStyle.title}`}
                aria-haspopup="dialog"
                aria-expanded={stylePanelOpen}
                title={
                  styleUnavailableWarning
                    ? 'Selected style is no longer available. Click to choose another.'
                    : selectedStyle.title
                }
                className={`composer-style-btn h-[30px] inline-flex items-center gap-1.5 px-[7px] rounded-sm border border-[var(--cc-border)] hover:bg-[var(--cc-sidebar)] hover:border-[var(--cc-border-strong)] transition-all group focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-border-strong)] min-w-0 shrink cursor-pointer ${
                  justSelectedStyle ? 'animate-sparkle-burst' : ''
                }`}
              >
                {/* Mini 14px Swatch */}
                <div
                  className="w-[14px] h-[14px] rounded-xs overflow-hidden shrink-0 border border-white/10 flex items-center justify-center text-white"
                  style={{ background: selectedStyle.gradient }}
                >
                  {selectedStyle.id === 'auto' ? (
                    <Wand2 size={9} />
                  ) : (
                    <Sparkles size={8} />
                  )}
                </div>

                <span className="composer-style-text truncate min-w-0 text-[12px] font-medium text-[var(--cc-text)] leading-none">
                  {styleUnavailableWarning ? 'Unavailable' : selectedStyle.title}
                </span>

                {styleUnavailableWarning ? (
                  <AlertCircle size={12} className="text-amber-400 shrink-0" />
                ) : (
                  <ChevronDown size={12} strokeWidth={1.75} className="opacity-60 shrink-0" />
                )}
              </button>

              {/* Engine Model Selector Button (Cinema 3.7) */}
              {models && models.length > 0 && selectedModel && (
                <button
                  ref={modelButtonRef}
                  type="button"
                  data-testid="composer-model-selector"
                  onClick={() => setModelMenuOpen((prev) => !prev)}
                  title={`${selectedModel.name} — ${selectedModel.description}`}
                  aria-label={`Engine model: ${selectedModel.name}`}
                  aria-haspopup="menu"
                  aria-expanded={modelMenuOpen}
                  className="composer-model-btn h-[30px] inline-flex items-center gap-1 px-[7px] rounded-sm border border-[var(--cc-border)] hover:bg-[var(--cc-sidebar)] hover:border-[var(--cc-border-strong)] text-[var(--cc-muted)] hover:text-[var(--cc-text)] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-border-strong)] min-w-0 shrink cursor-pointer"
                >
                  <Cpu size={14} strokeWidth={1.75} className="shrink-0" />
                  <span className="composer-model-text truncate min-w-0 text-[12px] font-medium text-[var(--cc-text)] leading-none">
                    {selectedModel.name.replace(/^FRAMORA\s+/i, '')}
                  </span>
                  <ChevronDown size={12} strokeWidth={1.75} className="opacity-60 shrink-0" />
                </button>
              )}

              {/* Narrow Mobile (<480px) Settings Button consolidating Style + Engine Model */}
              <button
                ref={mobileSettingsButtonRef}
                type="button"
                data-testid="composer-mobile-settings-btn"
                onClick={() => setMobileSettingsOpen((prev) => !prev)}
                aria-label="Animation style and engine model"
                title={`Style: ${selectedStyle.title} · Model: ${selectedModel?.name || 'Cinema 3.7'}`}
                aria-haspopup="dialog"
                aria-expanded={mobileSettingsOpen}
                className="composer-mobile-settings-btn h-[30px] px-2.5 items-center justify-center rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 text-[var(--cc-muted)] hover:text-[var(--cc-text)] hover:border-[var(--cc-border-strong)] transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--cc-border-strong)] shrink-0 cursor-pointer"
              >
                <SlidersHorizontal size={14} strokeWidth={1.75} />
              </button>

              {/* Circular Send / Stop Button (30px desktop, 44px mobile) */}
              {isStreaming ? (
                <button
                  type="button"
                  onClick={onStopStreaming}
                  aria-label="Stop generation"
                  title="Stop generation (Esc)"
                  className="composer-stop-btn w-[30px] h-[30px] rounded-full flex items-center justify-center transition-all bg-rose-500 hover:bg-rose-600 text-white shadow-xs relative group shrink-0 cursor-pointer"
                >
                  <Square size={11} strokeWidth={2} fill="currentColor" />
                  <svg className="absolute inset-0 w-full h-full animate-spin text-white/40" viewBox="0 0 30 30">
                    <circle
                      cx="15"
                      cy="15"
                      r="13"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeDasharray="36 56"
                    />
                  </svg>
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="composer-submit-btn"
                  data-send-state={isSendDisabled ? 'disabled' : 'enabled'}
                  onClick={handleSubmit}
                  disabled={isSendDisabled}
                  aria-label={isSendDisabled ? 'Send (enter a prompt or attach media first)' : 'Send prompt'}
                  title={getSendDisabledTooltip()}
                  className={`composer-submit-btn w-[30px] h-[30px] rounded-full flex items-center justify-center transition-transform duration-150 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cc-accent)] ${
                    isSendDisabled
                      ? 'text-[var(--cc-muted)] border border-[var(--cc-border-strong)] opacity-60 cursor-not-allowed'
                      : 'hover:brightness-110 text-white shadow-xs group cursor-pointer'
                  }`}
                  style={{
                    backgroundColor: isSendDisabled ? 'var(--cc-border)' : 'var(--cc-accent)',
                  }}
                >
                  <ArrowUp
                    size={14}
                    strokeWidth={2.25}
                    className={isSendDisabled ? '' : 'transition-transform group-hover:-translate-y-0.5'}
                  />
                </button>
              )}
            </div>
          </div>
          )}

          {/* 1. Attach Menu Portal */}
          <ComposerPortal
            isOpen={attachMenuOpen}
            onClose={() => setAttachMenuOpen(false)}
            triggerRef={attachButtonRef}
            align="left"
            panelWidth={240}
            isBottomSheetOnMobile={true}
            ariaLabel="Attach media or script"
            className="w-56 py-1.5 text-[12px] bg-[var(--cc-card)] border border-[var(--cc-border-strong)] shadow-xl overflow-hidden"
          >
            <button
              onClick={() => {
                scriptInputRef.current?.click();
                setAttachMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] text-left transition-colors"
            >
              <FileText size={14} strokeWidth={1.75} className="text-amber-400" />
              <span>Script (.txt, .md)</span>
            </button>
            <button
              onClick={() => {
                voiceoverInputRef.current?.click();
                setAttachMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] text-left transition-colors"
            >
              <Music size={14} strokeWidth={1.75} style={{ color: 'var(--cc-accent)' }} />
              <span>Voice-over (audio)</span>
            </button>
            <button
              onClick={() => {
                brollInputRef.current?.click();
                setAttachMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] text-left transition-colors"
            >
              <Film size={14} strokeWidth={1.75} className="text-blue-400" />
              <span>B-roll (video)</span>
            </button>
            <button
              onClick={() => {
                imageInputRef.current?.click();
                setAttachMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] text-left transition-colors"
            >
              <ImageIcon size={14} strokeWidth={1.75} className="text-emerald-400" />
              <span>Images (PNG, JPG, WebP)</span>
            </button>
            <button
              onClick={() => {
                refVideoInputRef.current?.click();
                setAttachMenuOpen(false);
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] text-left transition-colors"
            >
              <Film size={14} strokeWidth={1.75} className="text-purple-400" />
              <span>Reference video</span>
            </button>
            {resolvedEditAccess.authorized && (
              <button
                type="button"
                data-testid="composer-attach-footage-tray"
                onClick={() => {
                  setEditUploadPanelOpen(true);
                  setAttachMenuOpen(false);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] text-left transition-colors"
              >
                <Upload size={14} strokeWidth={1.75} style={{ color: 'var(--cc-accent)' }} />
                <span>Footage &amp; role tray</span>
              </button>
            )}

            <div className="claude-hairline-t my-1" />
            <div className="px-3 py-1.5 text-[11px] text-[var(--cc-muted)] flex items-center gap-1.5 italic">
              <HelpCircle size={11} className="shrink-0 opacity-70" />
              <span>Video length follows your voice-over.</span>
            </div>
          </ComposerPortal>

          {/* 2. Animation Style Centered Modal (>=768px) & Mobile Bottom Sheet (<768px) */}
          <AnimationStyleModal
            isOpen={stylePanelOpen}
            onClose={closeStylePanel}
            returnFocusRef={styleButtonRef}
            fallbackReturnFocusRef={mobileSettingsButtonRef}
            selectedStyleId={selectedStyleId}
            filteredStyles={filteredStyles}
            loadingStyles={loadingStyles}
            stylesError={stylesError}
            onRetryLoad={fetchPublishedStyles}
            styleCategory={styleCategory}
            onChangeCategory={setStyleCategory}
            styleSearchQuery={styleSearchQuery}
            onChangeSearchQuery={setStyleSearchQuery}
            onSelectStyle={handleSelectStyle}
            onClearStyle={() => {
              setSelectedStyleId('auto');
              setStyleUnavailableWarning(false);
              if (conversationId) {
                workspaceApi.updateConversation(conversationId, { selectedStyleId: 'auto' }).catch(() => {});
              }
              closeStylePanel();
            }}
            onApplyStyle={closeStylePanel}
            activeHoverVideoId={activeHoverVideoId}
            onCardMouseEnter={handleCardMouseEnter}
            onCardMouseLeave={handleCardMouseLeave}
            onVideoError={(presetId) => {
              setVideoErrors((prev) => ({ ...prev, [presetId]: true }));
            }}
            videoRefs={videoRefs}
          />

          {/* 3. Engine Model Selection Portal */}
          {models && models.length > 0 && selectedModel && (
            <ComposerPortal
              isOpen={modelMenuOpen}
              onClose={() => setModelMenuOpen(false)}
              triggerRef={modelButtonRef}
              align="right"
              panelWidth={280}
              isBottomSheetOnMobile={true}
              ariaLabel="Select production engine model"
              className="w-full sm:w-[280px] py-1.5 text-[12px] bg-[var(--cc-card)] border border-[var(--cc-border-strong)] shadow-xl overflow-hidden"
            >
              <div role="menu" aria-label="Engine models" className="px-1">
                <div className="px-2.5 pt-1 pb-1 text-[10px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
                  Production Engine Model
                </div>
                {models.map((m) => {
                  const isActive = m.id === selectedModel.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="menuitemradio"
                      data-testid={`composer-model-option-${m.id}`}
                      aria-checked={isActive}
                      onClick={() => {
                        onSelectModel(m);
                        setModelMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-sm hover:bg-[var(--cc-sidebar)] text-left flex items-start justify-between gap-2 text-[var(--cc-text)] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-[12px] truncate">{m.name}</span>
                          {m.badge && (
                            <span className="px-1.5 py-0.2 rounded-full text-[9.5px] font-mono bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[var(--cc-muted)]">
                              {m.badge}
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-[var(--cc-muted)] leading-snug">
                          {m.description}
                        </div>
                      </div>
                      {isActive && (
                        <Check
                          size={13}
                          strokeWidth={2}
                          style={{ color: 'var(--cc-accent)' }}
                          className="shrink-0 mt-0.5"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </ComposerPortal>
          )}

          {/* 4. Narrow Mobile Unified Settings Portal (Animation Style + Engine Model) */}
          <ComposerPortal
            isOpen={mobileSettingsOpen}
            onClose={() => setMobileSettingsOpen(false)}
            triggerRef={mobileSettingsButtonRef}
            align="right"
            panelWidth={300}
            isBottomSheetOnMobile={true}
            ariaLabel="Style and engine settings"
            className="w-full sm:w-[300px] py-2 text-[12.5px] bg-[var(--cc-card)] border border-[var(--cc-border-strong)] shadow-xl overflow-hidden"
          >
            <div data-testid="composer-mobile-settings-sheet" className="px-3 pb-2 space-y-3 overflow-y-auto claude-scroll">
              <div>
                <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)] mb-1.5">
                  Animation Style
                </div>
                <button
                  type="button"
                  data-testid="composer-mobile-style-trigger"
                  onClick={() => {
                    setMobileSettingsOpen(false);
                    setStylePanelOpen(true);
                  }}
                  className="w-full h-11 px-3 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-border-strong)] flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-4 h-4 rounded-xs shrink-0 border border-white/10 flex items-center justify-center text-white"
                      style={{ background: selectedStyle.gradient }}
                    >
                      {selectedStyle.id === 'auto' ? <Wand2 size={9} /> : <Sparkles size={8} />}
                    </span>
                    <span className="truncate font-medium text-[var(--cc-text)]">
                      {styleUnavailableWarning ? 'Unavailable' : selectedStyle.title}
                    </span>
                  </span>
                  <ChevronDown size={14} className="text-[var(--cc-muted)] -rotate-90 shrink-0" />
                </button>
              </div>

              {models && models.length > 0 && selectedModel && (
                <div>
                  <div className="text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)] mb-1.5">
                    Production Engine Model
                  </div>
                  <div className="space-y-1">
                    {models.map((m) => {
                      const isActive = m.id === selectedModel.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          data-testid={`composer-mobile-model-option-${m.id}`}
                          onClick={() => {
                            onSelectModel(m);
                            setMobileSettingsOpen(false);
                          }}
                          className={`w-full min-h-[44px] px-3 py-2 rounded-sm text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[var(--cc-accent-subtle)] text-[var(--cc-text)] border border-[var(--cc-accent)]/50'
                              : 'hover:bg-[var(--cc-sidebar)] text-[var(--cc-text)] border border-transparent'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-[13px] truncate">{m.name}</div>
                            <div className="text-[11px] text-[var(--cc-muted)] truncate">{m.description}</div>
                          </div>
                          {isActive && <Check size={14} style={{ color: 'var(--cc-accent)' }} className="shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </ComposerPortal>
        </div>
      </div>

      {/* In-Composer Media Preview Modal */}
      {previewAttachment && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewAttachment.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70"
          onClick={() => setPreviewAttachment(null)}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-[var(--cc-border-strong)] bg-[var(--cc-card)] p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[13px] font-semibold text-[var(--cc-text)] truncate">
                {previewAttachment.name}
              </div>
              <button
                type="button"
                onClick={() => setPreviewAttachment(null)}
                className="p-1 rounded-sm hover:bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
              >
                <X size={15} />
              </button>
            </div>
            {previewAttachment.scriptText ? (
              <pre className="max-h-80 overflow-auto p-3 rounded-md bg-[var(--cc-code-bg)] text-[12px] text-[var(--cc-text)] whitespace-pre-wrap">
                {previewAttachment.scriptText}
              </pre>
            ) : previewAttachment.url && (previewAttachment.type === 'video' || previewAttachment.mime?.startsWith('video/')) ? (
              <video controls src={previewAttachment.url} className="w-full max-h-96 rounded-media bg-black" />
            ) : previewAttachment.url && (previewAttachment.type === 'audio' || previewAttachment.mime?.startsWith('audio/')) ? (
              <audio controls src={previewAttachment.url} className="w-full" />
            ) : previewAttachment.url ? (
              <img src={previewAttachment.url} alt={previewAttachment.name} className="max-h-96 mx-auto rounded-media object-contain" />
            ) : (
              <div className="text-[12px] text-[var(--cc-muted)]">Preview will be ready once upload finishes.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
