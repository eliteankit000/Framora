import type { AspectRatio } from '../types';

export type ConversationArtifactType =
  | 'SCRIPT_EDITOR'
  | 'AUDIO_PLAYER'
  | 'AUDIO_SETTINGS'
  | 'CHARACTER_GALLERY'
  | 'ASSET_BROWSER'
  | 'STORYBOARD'
  | 'TIMELINE_EDITOR'
  | 'VIDEO_PREVIEW'
  | 'STYLE_EDITOR'
  | 'REFERENCE_ANALYSIS'
  | 'PRODUCTION_PLAN'
  | 'REVISION_DIFF'
  | 'QA_REPORT'
  | 'EXPORT_CARD'
  | 'RENDER_STATUS';

export type ArtifactInteractionState = 'compact' | 'expanded' | 'fullscreen' | 'readonly';

export type ArtifactModeDomain = 'create' | 'edit' | 'reverse_engineering' | 'general';

export interface ArtifactPermissions {
  canEdit: boolean;
  canApprove: boolean;
  canExport: boolean;
  canDelete?: boolean;
  modeDomain: ArtifactModeDomain;
}

export interface ArtifactPersistenceDescriptor {
  strategy: 'backend_revision' | 'message_snapshot';
  hydrateEndpoint?: string;
  revisionEntity?: string;
}

export interface ConversationArtifactBase<
  TType extends ConversationArtifactType,
  TData extends Record<string, unknown>,
> {
  id: string;
  type: TType;
  projectId: string;
  conversationId: string;
  title: string;
  summary?: string;
  sourceRevisionId: string | null;
  currentRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
  interactionState: ArtifactInteractionState;
  permissions: ArtifactPermissions;
  persistence: ArtifactPersistenceDescriptor;
  data: TData;
}

export interface ScriptSegmentItem {
  id: string;
  type: string;
  text: string;
  speaker?: string;
  durationSec?: number;
}

export interface ScriptEditorArtifactData extends Record<string, unknown> {
  scriptId: string | null;
  title: string;
  revisionNumber: number;
  wordCount: number;
  targetCount: number;
  qaStatus: string;
  isApproved: boolean;
  writingStyleId?: string | null;
  segments: ScriptSegmentItem[];
  contentText?: string;
}

export interface AudioPlayerArtifactData extends Record<string, unknown> {
  sessionId: string | null;
  status: string;
  voiceId?: string | null;
  voiceName?: string | null;
  modelId?: string | null;
  measuredDurationSec?: number | null;
  audioUrl?: string | null;
  alignedSegmentsCount?: number;
}

export interface AudioSettingsArtifactData extends Record<string, unknown> {
  selectedVoiceId?: string | null;
  selectedModelId?: string | null;
  availableVoices: Array<{ voiceId: string; name: string; provider?: string }>;
  availableModels: Array<{ id: string; label: string }>;
  targetDurationSec?: number;
}

export interface CharacterGalleryItem {
  id: string;
  name: string;
  role: string;
  description?: string;
  status?: string;
  previewAssetId?: string | null;
  revisionNumber?: number;
}

export interface CharacterGalleryArtifactData extends Record<string, unknown> {
  characters: CharacterGalleryItem[];
  visualStyleId?: string | null;
  visualStyleName?: string | null;
}

export interface AssetBrowserItem {
  id: string;
  name: string;
  kind: string;
  mime?: string;
  status?: string;
  sizeBytes?: number;
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  isFlattened?: boolean;
}

export interface AssetBrowserArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit';
  assets: AssetBrowserItem[];
  searchMatches?: Array<{
    assetId: string;
    originalName: string;
    startSec: number;
    endSec: number;
    matchReason: string;
  }>;
}

export interface StoryboardSceneItem {
  id: string;
  sceneNumber: number;
  title: string;
  durationSec: number;
  startSec?: number;
  endSec?: number;
  visualPrompt?: string;
  narration?: string;
  cameraDirection?: string;
  transition?: string;
  assetRefId?: string | null;
  locked?: boolean;
  shotCount?: number;
}

export interface StoryboardArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit';
  storyboardId: string | null;
  revisionNumber: number;
  status: string;
  aspectRatio: AspectRatio;
  scenes: StoryboardSceneItem[];
  approvedRevisionId?: string | null;
}

export interface TimelineArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit';
  timelineId: string | null;
  revisionId: string | null;
  durationMs: number;
  aspectRatio: AspectRatio;
  clipCount: number;
  pendingProposalsCount: number;
}

export interface VideoPreviewArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit' | 'reverse_engineering';
  aspectRatio: AspectRatio;
  durationSec: number;
  previewKind: 'draft' | 'validated' | 'final';
  videoUrl: string | null;
  posterUrl?: string | null;
  storyboardImageUrl?: string | null;
  qaPassed: boolean;
  expiresAt?: string | null;
  renderJobId?: string | null;
  styleProfileId?: string | null;
}

export interface StyleEditorArtifactData extends Record<string, unknown> {
  styleId: string | null;
  styleName: string;
  styleDescription?: string | null;
  visibility?: string;
  preferredTargetMode?: 'create' | 'edit' | null;
  productionType?: string | null;
  styleCategory?: string | null;
  revisionNumber?: number;
  contentHash?: string | null;
}

export interface ReferenceAnalysisArtifactData extends Record<string, unknown> {
  analysisSetId: string | null;
  styleId: string | null;
  styleName: string;
  sourcesCount: number;
  measuredCapabilitiesCount: number;
  coveragePct?: number | null;
  recurringTraits: string[];
  conflictsCount: number;
}

export interface ProductionPlanArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit';
  planId: string | null;
  revisionId: string | null;
  revisionNumber: number;
  planHash: string | null;
  aspectRatio: AspectRatio;
  approvalStatus: 'pending' | 'approved' | 'stale' | 'revoked';
  cloudRenderConfigured: boolean;
  blockers: string[];
  summaryLines: string[];
}

export interface RevisionDiffLine {
  path: string;
  before: string;
  after: string;
}

export interface RevisionDiffArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit' | 'reverse_engineering';
  proposalId: string | null;
  entityType: 'script' | 'storyboard' | 'timeline' | 'style';
  entityId: string | null;
  baseHash?: string | null;
  status: 'pending' | 'applied' | 'rejected';
  prompt: string;
  changes: RevisionDiffLine[];
}

export interface QACheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface QAReportArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit' | 'reverse_engineering';
  overallStatus: 'pass' | 'warn' | 'fail' | 'pending';
  checks: QACheckItem[];
  limitations: string[];
}

export interface ExportVariantItem {
  id: string;
  platform: string;
  aspectRatio: AspectRatio;
  status: string;
  downloadUrl?: string | null;
  checksum?: string | null;
}

export interface ExportCardArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit';
  projectId: string;
  exports: ExportVariantItem[];
  supportedPlatforms: string[];
}

export interface RenderStatusArtifactData extends Record<string, unknown> {
  domain: 'create' | 'edit';
  jobId: string | null;
  status: string;
  progressPct: number;
  stageLabel: string;
  cloudRenderConfigured: boolean;
  outputUrl?: string | null;
  errorMessage?: string | null;
}

export type ScriptEditorArtifact = ConversationArtifactBase<'SCRIPT_EDITOR', ScriptEditorArtifactData>;
export type AudioPlayerArtifact = ConversationArtifactBase<'AUDIO_PLAYER', AudioPlayerArtifactData>;
export type AudioSettingsArtifact = ConversationArtifactBase<'AUDIO_SETTINGS', AudioSettingsArtifactData>;
export type CharacterGalleryArtifact = ConversationArtifactBase<'CHARACTER_GALLERY', CharacterGalleryArtifactData>;
export type AssetBrowserArtifact = ConversationArtifactBase<'ASSET_BROWSER', AssetBrowserArtifactData>;
export type StoryboardArtifact = ConversationArtifactBase<'STORYBOARD', StoryboardArtifactData>;
export type TimelineArtifact = ConversationArtifactBase<'TIMELINE_EDITOR', TimelineArtifactData>;
export type VideoPreviewArtifact = ConversationArtifactBase<'VIDEO_PREVIEW', VideoPreviewArtifactData>;
export type StyleEditorArtifact = ConversationArtifactBase<'STYLE_EDITOR', StyleEditorArtifactData>;
export type ReferenceAnalysisArtifact = ConversationArtifactBase<'REFERENCE_ANALYSIS', ReferenceAnalysisArtifactData>;
export type ProductionPlanArtifact = ConversationArtifactBase<'PRODUCTION_PLAN', ProductionPlanArtifactData>;
export type RevisionDiffArtifact = ConversationArtifactBase<'REVISION_DIFF', RevisionDiffArtifactData>;
export type QAReportArtifact = ConversationArtifactBase<'QA_REPORT', QAReportArtifactData>;
export type ExportCardArtifact = ConversationArtifactBase<'EXPORT_CARD', ExportCardArtifactData>;
export type RenderStatusArtifact = ConversationArtifactBase<'RENDER_STATUS', RenderStatusArtifactData>;

export type ConversationArtifact =
  | ScriptEditorArtifact
  | AudioPlayerArtifact
  | AudioSettingsArtifact
  | CharacterGalleryArtifact
  | AssetBrowserArtifact
  | StoryboardArtifact
  | TimelineArtifact
  | VideoPreviewArtifact
  | StyleEditorArtifact
  | ReferenceAnalysisArtifact
  | ProductionPlanArtifact
  | RevisionDiffArtifact
  | QAReportArtifact
  | ExportCardArtifact
  | RenderStatusArtifact;

export interface StructuredAssistantPayload {
  createMode?: boolean;
  reverseEngineeringMode?: boolean;
  mode?: string;
  runId?: string;
  currentStage?: string;
  intents?: string[];
  unifiedIntents?: string[];
  artifacts?: ConversationArtifact[];
  generativeArtifacts?: unknown[];
  blockedCrossModeOperation?: boolean;
  requiredMode?: 'create' | 'edit' | 'reverse_engineering';
  allowedTools?: string[];
  sharedCapabilities?: string[];
  suggestedModeSwitch?: {
    requiredMode: 'create' | 'edit' | 'reverse_engineering';
    label: string;
    reason?: string;
    operationSummary?: string;
  };
  modeAnnouncement?: {
    type: 'mode_announcement';
    mode: 'create' | 'edit' | 'reverse_engineering';
    previousMode?: 'create' | 'edit' | 'reverse_engineering';
    conversationId?: string;
    timestamp?: string;
    headline?: string;
    description?: string;
    contextNote?: string;
  };
  activeStyle?: { id?: string; name?: string } | null;
  activeJob?: Record<string, unknown> | null;
  latestSet?: Record<string, unknown> | null;
  scenes?: Array<Record<string, unknown>>;
  styleArtifact?: Record<string, unknown> | null;
  executedResults?: Record<string, unknown>;
  proposedActions?: Array<Record<string, unknown>>;
  suggestedActions?: string[];
  clarifyingQuestions?: string[];
  missingInformation?: string[];
  analysis?: Record<string, unknown>;
  thinking?: { isExpanded?: boolean; content: string; isShimmering?: boolean };
  toolCalls?: Array<{
    id: string;
    type: 'terminal' | 'file' | 'search' | 'edit';
    summary: string;
    status: 'running' | 'done' | 'error';
  }>;
  todoCard?: {
    title: string;
    items: Array<{ id: string; text: string; status: 'pending' | 'in_progress' | 'completed' }>;
  };
}
