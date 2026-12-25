import type { StructuredAssistantPayload } from './types/artifacts';

export type ThemeMode = 'dark' | 'light' | 'system';

export type SessionFilter = 'all' | 'running' | 'archived';

export type SessionStatus = 'idle' | 'running' | 'done';

export type AspectRatio = '9:16' | '1:1' | '4:5' | '16:9';
export type VideoDuration = '15s' | '30s' | '60s';

export interface VideoFormatOptions {
  aspectRatio: AspectRatio;
  duration?: VideoDuration;
  animationStyle?: string;
  editingMode?: boolean;
}

export type StyleCategory =
  | 'all'
  | 'typography'
  | 'cinematic'
  | 'cartoon'
  | '3d'
  | 'retro'
  | 'minimal';

export interface AnimationStylePreset {
  id: string;
  title: string;
  category: StyleCategory;
  categoryLabel: string;
  sampleVideoUrl?: string;
  posterUrl?: string;
  description: string;
  gradient: string;
  tags?: string[];
}

export interface TimelineSegment {
  id: string;
  type: 'cut' | 'caption' | 'transition' | 'effect' | 'audio';
  label: string;
  startTime: number;
  endTime: number;
  color: string;
}

export interface EditActivityItem {
  id: string;
  timecode: string;
  seconds: number;
  action: string;
  segmentId?: string;
  status: 'completed' | 'processing';
}

export interface Session {
  id: string;
  projectId?: string;
  conversationId?: string;
  /** Display name of the parent project, used to group chats by project in the sidebar. */
  projectTitle?: string;
  title: string;
  repo: string;
  branch: string;
  status: SessionStatus;
  group: 'today' | 'yesterday' | 'previous_7_days' | 'older';
  updatedAt: string;
  isArchived?: boolean;
  aspectRatio?: AspectRatio;
  duration?: VideoDuration;
  durationSec?: number;
  videoFormat?: 'short' | 'long';
  editingMode?: boolean;
  animationStyle?: string;
  directionMode?: EditMode;
}

export type EditMode = 'ask' | 'auto' | 'plan';

export interface ModelOption {
  id: string;
  name: string;
  badge?: string;
  description: string;
}

export type EditAssetRole =
  | 'raw_footage'
  | 'b_roll'
  | 'reference_video'
  | 'reference_image'
  | 'voiceover'
  | 'music'
  | 'sound_effect'
  | 'image_graphic'
  | 'logo_watermark'
  | 'font_file'
  | 'existing_framora_video'
  | 'flattened_video'
  | 'other';

export interface Attachment {
  id: string;
  name: string;
  size?: string;
  type: 'file' | 'image' | 'video' | 'audio' | 'brand' | 'diff' | 'script';
  url?: string;
  duration?: string;
  thumbnail?: string;
  rawFile?: File;
  kind?: 'script' | 'captions' | 'voiceover' | 'broll' | 'reference_image' | 'reference_video' | 'font_file' | 'other';
  editRole?: EditAssetRole;
  reRole?: 'overall' | 'pacing' | 'color' | 'typography' | 'transitions' | 'audio' | 'camera';
  status?: 'uploading' | 'processing' | 'ready' | 'error';
  progress?: number;
  error?: string;
  scriptText?: string;
  ticketId?: string;
  uploadUrl?: string;
  confirmUrl?: string;
  mime?: string;
  width?: number;
  height?: number;
  rightsConfirmed?: boolean;
  abortController?: AbortController;
}

export interface ToolCall {
  id: string;
  type: 'terminal' | 'file' | 'search' | 'edit';
  summary: string;
  status: 'running' | 'done' | 'error';
  commandOrPath?: string;
  output?: string;
  timestamp?: string;
}

export interface FileDiffSummary {
  id: string;
  filename: string;
  additions: number;
  deletions: number;
  previewLines: { type: 'add' | 'del' | 'same'; text: string; numOld?: number; numNew?: number }[];
  unifiedDiff?: string;
  splitDiff?: { oldLines: string[]; newLines: string[] };
}

export interface TodoItem {
  id: string;
  text: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export interface TodoCardData {
  title: string;
  items: TodoItem[];
}

export interface PermissionRequest {
  id: string;
  command: string;
  description?: string;
  status: 'pending' | 'allowed' | 'always_allowed' | 'denied';
}

export interface MessagePart {
  version: 1;
  id: string;
  type:
    | 'text'
    | 'activity'
    | 'plan'
    | 'artifact_ref'
    | 'approval_request'
    | 'selection_ref'
    | 'error'
    | 'system_notice';
  data: Record<string, unknown>;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  attachments?: Attachment[];
  thinking?: {
    isExpanded: boolean;
    content: string;
    isShimmering?: boolean;
  };
  toolCalls?: ToolCall[];
  fileDiffs?: FileDiffSummary[];
  todoCard?: TodoCardData;
  permissionRequest?: PermissionRequest;
  isStreaming?: boolean;
  status?: 'streaming' | 'sent' | 'complete' | 'cancelled' | 'error';
  partial?: boolean;
  error?: string;
  errorCode?: string;
  retryable?: boolean;
  parts?: MessagePart[] | null;
  parentMessageId?: string | null;
  branchId?: string | null;
  runId?: string | null;
  finalizedAt?: string | null;
  selectionRef?: Record<string, unknown> | null;
  structuredParts?: StructuredAssistantPayload | null;
  feedback?: 'up' | 'down' | null;
}

export type RightPanelTab =
  | 'stages'
  | 'scene-inspector'
  | 'audio'
  | 'diff'
  | 'files'
  | 'preview'
  | 'terminal'
  | 'media'
  | 'styles'
  | 'reverse-engineering'
  | 'live-preview';

export type PanelWidthPreset = 'collapsed' | 'compact' | 'normal' | 'expanded';

export type CreateCanvasTab = 'preview' | 'storyboard' | 'timeline' | 'script';
export type EditCanvasTab = 'draft-compare' | 'edit-storyboard' | 'selection-timeline';

export type WorkspacePanelId = 'create' | 'edit' | 'reverse_engineering';

export type CreateWorkspaceTab =
  | 'overview'
  | 'script'
  | 'audio'
  | 'assets'
  | 'storyboard'
  | 'preview'
  | 'render';

export type EditWorkspaceTab =
  | 'preview'
  | 'media'
  | 'timeline'
  | 'storyboard'
  | 'styles'
  | 'changes'
  | 'render';

export type ReWorkspaceTab =
  | 'create'
  | 'scenes'
  | 'training'
  | 'preview'
  | 'test-lab'
  | 'my-styles';

export type WorkflowStageStatus = 'completed' | 'in_progress' | 'pending';

export function sanitizeReWorkspaceTab(raw: unknown): ReWorkspaceTab {
  if (raw === 'scenes' || raw === 'training' || raw === 'preview' || raw === 'test-lab' || raw === 'my-styles') {
    return raw;
  }
  if (raw === 'validation') return 'test-lab';
  return 'create';
}

export interface ActiveTabByPanel {
  create: CreateWorkspaceTab;
  edit: EditWorkspaceTab;
  reverse_engineering: ReWorkspaceTab;
}

export const DEFAULT_TABS_BY_PANEL: ActiveTabByPanel = {
  create: 'preview',
  edit: 'preview',
  reverse_engineering: 'create',
};

export interface WorkspaceSelectionContext {
  clipIds?: string[];
  inspectedClipId?: string | null;
  timeRangeSec?: { start: number; end: number } | null;
  sceneIds?: string[];
  trackIds?: string[];
  timelineId?: string | null;
  sourceLabel?: string;
}

export interface FileTreeNode {
  id: string;
  name: string;
  type: 'file' | 'folder';
  children?: FileTreeNode[];
  path: string;
  size?: string;
  language?: string;
  content?: string;
}

export interface SettingsSection {
  id: 'general' | 'appearance' | 'connectors' | 'environments' | 'permissions' | 'usage' | 'billing' | 'api_keys';
  label: string;
  icon: string;
}

export interface UserProfile {
  name: string;
  email: string;
  avatarUrl?: string;
  plan: 'Free' | 'Pro' | 'Enterprise';
  tokensUsed: number;
  tokenLimit: number;
  rendersUsed?: number;
  rendersLimit?: number;
  storageUsedBytes?: number;
  storageLimitBytes?: number;
  isLoading?: boolean;
  role?: 'admin' | 'user';
}

/**
 * Three operating modes exposed in FRAMORA Composer: CREATE, EDIT, and REVERSE ENGINEERING.
 * Chat is the shared writing interface across modes, never a standalone mode.
 */
export type ComposerMode = 'create' | 'edit' | 'reverse_engineering';

export type ApiComposerWorkspaceMode = 'create' | 'edit' | 'reverse_engineering' | 'auto';

export interface ComposerModeAccessState {
  authorized: boolean;
  reason?: string;
  killSwitchActive?: boolean;
  canUnlockInWorkspace?: boolean;
}

export interface ComposerModeOptionDescriptor {
  id: ComposerMode;
  apiMode: ApiComposerWorkspaceMode;
  label: string;
  description: string;
  available: boolean;
  unavailableBadge?: string;
  unavailableReason?: string;
  canUnlock?: boolean;
  killSwitchActive?: boolean;
}

export function toApiComposerMode(
  mode: ComposerMode | string | null | undefined,
): ApiComposerWorkspaceMode {
  if (mode === 'edit') return 'edit';
  if (mode === 'reverse_engineering') return 'reverse_engineering';
  return 'create';
}

export function fromApiComposerMode(
  mode: ApiComposerWorkspaceMode | string | null | undefined,
): ComposerMode {
  if (mode === 'edit') return 'edit';
  if (mode === 'reverse_engineering') return 'reverse_engineering';
  return 'create';
}

export function getComposerModeOptions(access?: {
  create?: ComposerModeAccessState;
  edit?: ComposerModeAccessState;
  reverseEngineering?: ComposerModeAccessState;
  loading?: boolean;
}): ComposerModeOptionDescriptor[] {
  const createAvailable = Boolean(access?.create?.authorized);
  const editAvailable = Boolean(access?.edit?.authorized);
  const reAvailable = Boolean(access?.reverseEngineering?.authorized);
  const badgeFor = (state?: ComposerModeAccessState) =>
    access?.loading && !state?.reason && !state?.killSwitchActive
      ? 'Checking access'
      : state?.killSwitchActive
        ? 'Disabled'
        : 'Internal only';

  return [
    {
      id: 'create',
      apiMode: 'create',
      label: 'Create',
      description: 'Create new videos from ideas, scripts & instructions',
      available: createAvailable,
      unavailableBadge: createAvailable ? undefined : badgeFor(access?.create),
      unavailableReason: createAvailable ? undefined : access?.create?.reason,
      canUnlock: !createAvailable && Boolean(access?.create?.canUnlockInWorkspace && !access?.create?.killSwitchActive),
      killSwitchActive: Boolean(access?.create?.killSwitchActive),
    },
    {
      id: 'edit',
      apiMode: 'edit',
      label: 'Edit',
      description: 'Edit existing videos from footage, B-roll & references',
      available: editAvailable,
      unavailableBadge: editAvailable ? undefined : badgeFor(access?.edit),
      unavailableReason: editAvailable ? undefined : access?.edit?.reason,
      canUnlock: !editAvailable && Boolean(access?.edit?.canUnlockInWorkspace && !access?.edit?.killSwitchActive),
      killSwitchActive: Boolean(access?.edit?.killSwitchActive),
    },
    {
      id: 'reverse_engineering',
      apiMode: 'reverse_engineering',
      label: 'Reverse Engineering',
      description: 'Extract editing style rules, ASTs & templates from reference videos',
      available: reAvailable,
      unavailableBadge: reAvailable ? undefined : badgeFor(access?.reverseEngineering),
      unavailableReason: reAvailable ? undefined : access?.reverseEngineering?.reason,
      canUnlock: false,
      killSwitchActive: Boolean(access?.reverseEngineering?.killSwitchActive),
    },
  ];
}

export interface DirectionPlanOption {
  id: EditMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const DIRECTION_PLAN_OPTIONS: DirectionPlanOption[] = [
  {
    id: 'ask',
    label: 'Review each step',
    shortLabel: 'Review steps',
    description: 'Inspects each scene cut and audio track before rendering',
  },
  {
    id: 'auto',
    label: 'Auto-generate',
    shortLabel: 'Auto-generate',
    description: 'Generates full motion reel directly without pauses',
  },
  {
    id: 'plan',
    label: 'Storyboard first',
    shortLabel: 'Storyboard first',
    description: 'Outlines shot-by-shot sequence before generating visuals',
  },
];
