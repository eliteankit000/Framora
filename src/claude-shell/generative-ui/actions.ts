import { ALLOWED_ARTIFACT_ACTION_IDS, type AllowedArtifactActionId } from './schema';

export type GenerativeActionParams = Record<string, string | number | boolean | null | string[]>;

export interface GenerativeActionHandlers {
  onAttachReferenceMedia?: (params?: GenerativeActionParams) => Promise<void> | void;
  onStartStyleExtraction?: (params?: GenerativeActionParams) => Promise<void> | void;
  onOpenStyleArtifact?: (params?: GenerativeActionParams) => Promise<void> | void;
  onToggleDomainSkip?: (domain: string, nextState: 'user_skipped' | 'detected') => Promise<void> | void;
  onApproveStyleRevision?: (params?: GenerativeActionParams) => Promise<void> | void;
  onRenderStyleSample?: (options: {
    styleId?: string | null;
    aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
    durationSec?: number;
    testType?: string;
  }) => Promise<void> | void;
  onSaveStyleMetadata?: (data: {
    styleId?: string | null;
    name: string;
    productionType: '2d' | '3d' | '2.5d';
    styleCategory: string;
    description: string;
    preferredTargetMode?: 'create' | 'edit' | null;
    visibilityIntent?: 'private' | 'public_review';
    submitPublic?: boolean;
    rightsConfirmed?: boolean;
  }) => Promise<void> | void;
  onApplyStyleToMode?: (styleId: string, mode: 'create' | 'edit') => Promise<void> | void;
  onSendFollowupPrompt?: (prompt: string) => Promise<void> | void;
  onRefreshProgress?: (styleId?: string | null) => Promise<void> | void;
  onDecideStyleProposal?: (data: {
    styleId: string;
    proposalId: string;
    decision: 'approve' | 'reject';
    expectedBaseHash?: string;
  }) => Promise<void> | void;
  onRollbackStyleRevision?: (data: {
    styleId: string;
    targetRevisionId: string;
    expectedBaseHash?: string;
  }) => Promise<void> | void;
  onCreatePersonalTemplate?: (data: {
    name: string;
    sourceStyleProfileId?: string | null;
    aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5';
    targetDurationSec?: number;
  }) => Promise<void> | void;
  onSubmitPublicReview?: (data: {
    styleId?: string | null;
    notes?: string;
    rightsConfirmed: boolean;
  }) => Promise<void> | void;
  onAdminReviewSubmission?: (data: {
    submissionId: string;
    decision: 'approve_publish' | 'request_changes' | 'reject' | 'disable_published';
    reviewNotes?: string;
  }) => Promise<void> | void;
  onAddSetResources?: (params?: GenerativeActionParams) => Promise<void> | void;
  onCancelReJob?: (jobId: string) => Promise<void> | void;
  onSelectEditProject?: (projectId: string) => Promise<void> | void;
  onCreateEditProject?: (data: { title: string; aspectRatio?: '9:16' | '16:9' | '1:1' | '4:5'; targetDurationSec?: number }) => Promise<void> | void;
  onOpenEditMediaPicker?: (params?: GenerativeActionParams) => Promise<void> | void;
  onAssignEditMediaRole?: (data: { projectId: string; mediaId: string; mediaRole: string; sourceOrigin?: 'uploaded' | 'native_framora_project' | 'flattened_import' }) => Promise<void> | void;
  onConfirmEditMediaRights?: (data: { projectId: string; mediaId: string; rightsConfirmed: boolean }) => Promise<void> | void;
  onRemoveEditMedia?: (data: { projectId: string; mediaId: string }) => Promise<void> | void;
  onStartFootageAnalysis?: (data?: { projectId?: string | null; assetId?: string | null }) => Promise<void> | void;
  onApplyEditPromptSuggestion?: (prompt: string) => Promise<void> | void;
  onReclassifyEditSegment?: (data: {
    projectId: string;
    segmentId: string;
    segmentKind?: string;
    cameraFraming?: string;
    visualSummary?: string;
    isBestTake?: boolean;
  }) => Promise<void> | void;
  onSubmitEditTranscript?: (data: {
    projectId: string;
    assetId: string;
    fullText: string;
    isCaptionTrack?: boolean;
  }) => Promise<void> | void;
  onSearchEditMedia?: (data: {
    projectId: string;
    query: string;
    roleFilter?: string | null;
    minQuality?: number | null;
    bestOnly?: boolean;
  }) => Promise<void> | void;
  onTargetEditSegment?: (data: {
    projectId: string;
    mediaId: string;
    assetId: string;
    segmentId?: string | null;
    originalName: string;
    startSec: number;
    endSec: number;
  }) => Promise<void> | void;
  onExtractEditStyleRecipe?: (data: {
    projectId?: string | null;
    name: string;
    applicationMode?: 'close_style_match' | 'enhanced_style' | 'original_interpretation' | 'custom_hybrid';
    references: Array<{ assetId: string; role: string }>;
    rightsConfirmed: boolean;
  }) => Promise<void> | void;
  onUpdateEditStyleRecipe?: (data: {
    styleId: string;
    name?: string;
    applicationMode?: 'close_style_match' | 'enhanced_style' | 'original_interpretation' | 'custom_hybrid';
    tempo?: string;
    primaryTransition?: string;
    targetLufs?: number;
    captionPlacement?: string;
    changeSummary?: string;
    approve?: boolean;
  }) => Promise<void> | void;
  onCloneEditStyleRecipe?: (data: { styleId: string; name?: string }) => Promise<void> | void;
  onRestoreEditStyleRevision?: (data: { styleId: string; revisionId: string }) => Promise<void> | void;
  onArchiveEditStyleRecipe?: (data: { styleId: string; archived: boolean }) => Promise<void> | void;
  onApplyEditStyleRecipe?: (data: { projectId: string; styleId: string }) => Promise<void> | void;
  onSaveEditBrief?: (data: {
    projectId: string;
    briefId?: string | null;
    title?: string;
    editingGoal: string;
    targetPlatform?: string;
    aspectRatio?: '9:16' | '16:9' | '1:1';
    targetDurationSec?: number;
    captionStyle?: string;
    colorDirection?: string;
    audioDirection?: string;
    styleRecipeId?: string | null;
  }) => Promise<void> | void;
  onGenerateEditPlan?: (data: {
    projectId: string;
    editBriefId?: string | null;
    styleRecipeId?: string | null;
    goal?: string;
    aspectRatio?: '9:16' | '16:9' | '1:1';
    targetDurationSec?: number;
    removeSilences?: boolean;
  }) => Promise<void> | void;
  onSwapBrollMatch?: (data: {
    projectId: string;
    shotId: string;
    brollAssetId: string | null;
    brollInSec?: number;
    brollOutSec?: number;
  }) => Promise<void> | void;
  onTargetBrollGap?: (data: {
    projectId: string;
    gapDescription: string;
    recommendedRole?: string;
  }) => Promise<void> | void;
  onSaveEditStoryboardRevision?: (data: {
    projectId: string;
    hierarchy: Record<string, unknown>;
    lockedNodeIds?: string[];
    changeSummary?: string;
  }) => Promise<void> | void;
  onToggleStoryboardNodeLock?: (data: {
    projectId: string;
    nodeId: string;
  }) => Promise<void> | void;
  onRestoreEditStoryboardRevision?: (data: {
    projectId: string;
    revisionId: string;
  }) => Promise<void> | void;
  onApproveEditStoryboard?: (data: {
    projectId: string;
    storyboardRevisionId: string;
    storyboardHash: string;
    note?: string;
  }) => Promise<void> | void;
  onExecuteEditJob?: (data: {
    projectId: string;
    manifestId: string;
    approvalId: string;
    jobKind?: 'full_edit' | 'selective_reedit' | 'repurpose_shorts' | 'qa_repair';
  }) => Promise<void> | void;
  onAcceptVerifiedDraft?: (data: {
    projectId: string;
    jobId?: string | null;
    note?: string;
  }) => Promise<void> | void;
  onSetTimelineSelection?: (data: {
    projectId: string;
    clipIds?: string[];
    sceneIds?: string[];
    trackIds?: string[];
    timeRangeSec?: { start: number; end: number } | null;
    sourceLabel?: string | null;
  }) => Promise<void> | void;
  onApplyEditProposal?: (data: {
    projectId: string;
    proposalId: string;
    executeSelective?: boolean;
  }) => Promise<void> | void;
  onRejectEditProposal?: (data: {
    projectId: string;
    proposalId: string;
  }) => Promise<void> | void;
  onUndoTimelineRevision?: (data: {
    projectId: string;
    timelineId: string;
    executeSelective?: boolean;
  }) => Promise<void> | void;
  onRedoTimelineRevision?: (data: {
    projectId: string;
    timelineId: string;
    executeSelective?: boolean;
  }) => Promise<void> | void;
  onRestoreTimelineRevision?: (data: {
    projectId: string;
    timelineId: string;
    revisionId: string;
    executeSelective?: boolean;
  }) => Promise<void> | void;
  onInvalidateEditCache?: (data: {
    projectId: string;
    nodeIds?: string[];
    shotIds?: string[];
    all?: boolean;
  }) => Promise<void> | void;
  onApplyBestTake?: (data: {
    projectId: string;
    segmentId: string;
    shotId?: string | null;
    mode?: 'replace_shot' | 'insert_cutaway';
  }) => Promise<void> | void;
  onApplyBeatSync?: (data: {
    projectId: string;
    toleranceSec?: number;
  }) => Promise<void> | void;
  onApplySmartReframe?: (data: {
    projectId: string;
    reframeMode?: 'letterbox' | 'smart_crop_center' | 'subject_left' | 'subject_right';
    effectPreset?: 'none' | 'cinematic_warm' | 'cool_contrast' | 'soft_glow' | 'film_grain';
    shotIds?: string[];
  }) => Promise<void> | void;
  onRepurposeShortsPlan?: (data: {
    projectId: string;
    aspectRatio?: '9:16' | '16:9' | '1:1';
    clipDurationSec?: number;
    candidateTitle?: string;
    createStoryboardDraft?: boolean;
  }) => Promise<void> | void;
  onCreatePlatformExport?: (data: {
    projectId: string;
    platforms: string[];
    cropStrategy?: 'smart_center' | 'scale_pad';
    editJobId?: string | null;
  }) => Promise<void> | void;
  onRecoverStaleEditJobs?: (data: { projectId: string }) => Promise<void> | void;
  onRetryEditJob?: (data: { projectId: string; jobId: string }) => Promise<void> | void;
  onCancelEditJob?: (data: { projectId: string; jobId: string }) => Promise<void> | void;
  onCreateRunResearch?: (data: {
    projectId?: string | null;
    topic?: string;
    niche?: string;
    platform?: string;
    country?: string;
  }) => Promise<void> | void;
  onCreateSelectIdea?: (data: { projectId?: string | null; ideaId?: string }) => Promise<void> | void;
  onCreateSaveBrandProfile?: (data: { projectId?: string | null; name?: string; niche?: string }) => Promise<void> | void;
  onCreateSaveCampaign?: (data: {
    projectId?: string | null;
    title?: string;
    objective?: string;
    niche?: string;
    targetAudience?: string;
    platform?: string;
    aspectRatio?: string;
    language?: string;
    writingDirection?: string;
    durationTargetSec?: number;
  }) => Promise<void> | void;
  onCreateGenerateScript?: (data: { projectId?: string | null; topic?: string }) => Promise<void> | void;
  onCreateApproveScript?: (data: { projectId?: string | null; scriptId?: string | null; revisionId?: string | null }) => Promise<void> | void;
  onCreateGenerateVoiceover?: (data: { projectId?: string | null; scriptId?: string | null; scriptRevisionId?: string | null }) => Promise<void> | void;
  onCreateConfirmAssetRights?: (data: { projectId?: string | null; assetId: string; rightsConfirmed: boolean }) => Promise<void> | void;
  onCreateGenerateStoryboard?: (data: { projectId?: string | null }) => Promise<void> | void;
  onCreateCompileGraph?: (data: { projectId?: string | null }) => Promise<void> | void;
  onCreateApprovePlan?: (data: { projectId?: string | null; planHash?: string | null }) => Promise<void> | void;
  onCreateSubmitRender?: (data: { projectId?: string | null }) => Promise<void> | void;
  onCreateExportPlatform?: (data: {
    projectId?: string | null;
    platform?: string;
    cropStrategy?: 'smart_center' | 'scale_pad';
    timelineRevisionId?: string | null;
  }) => Promise<void> | void;
  onCreatePreviewScriptDiff?: (data: { projectId?: string | null; instruction?: string }) => Promise<void> | void;
  onCreateApplyScriptDiff?: (data: { projectId?: string | null; instruction?: string }) => Promise<void> | void;
  onCreateRunPreflight?: (data: { projectId?: string | null }) => Promise<void> | void;
  onCreateFollowupPrompt?: (prompt: string) => Promise<void> | void;
  onCreateBrandAddSource?: (data: {
    brandId: string;
    projectId?: string | null;
    category: string;
    title: string;
    sourceUrl?: string;
    assetId?: string;
  }) => Promise<void> | void;
  onCreateBrandAnalyze?: (data: { brandId: string; projectId?: string | null }) => Promise<void> | void;
  onCreateBrandFieldDecision?: (data: {
    brandId: string;
    revisionId: string;
    fieldPath: string;
    decision: 'verify' | 'reject' | 'edit';
    value?: unknown;
  }) => Promise<void> | void;
  onCreateBrandRestoreRevision?: (data: { brandId: string; revisionId: string }) => Promise<void> | void;
  onCreateBrandApprove?: (data: {
    brandId: string;
    revisionId: string;
    contentHash: string;
  }) => Promise<void> | void;
  onCreateIdeaAction?: (data: {
    ideaId: string;
    status: 'DISCOVERED' | 'SAVED' | 'SELECTED' | 'IN_PRODUCTION' | 'PUBLISHED' | 'REJECTED' | 'ARCHIVED';
    projectId?: string | null;
  }) => Promise<void> | void;
  onCreateIdeaFindSimilar?: (data: { ideaId: string }) => Promise<void> | void;
  onCreateIdeaAltAngle?: (data: { ideaId: string; prompt?: string }) => Promise<void> | void;
  onCreateIdeaSchedule?: (data: { ideaId: string; calendarDate: string | null }) => Promise<void> | void;
  onCreateIdeaToScript?: (data: {
    projectId?: string | null;
    ideaId: string;
    title: string;
    angle?: string;
    durationSec?: number;
  }) => Promise<void> | void;
  onCreateCampaignUpdate?: (data: {
    campaignId: string;
    projectId?: string | null;
    title?: string;
    objective?: string;
    niche?: string;
    targetAudience?: string;
    primaryPlatform?: string;
    aspectRatio?: string;
    language?: string;
    writingDirection?: string;
    durationTargetSec?: number;
    status?: 'draft' | 'active' | 'completed' | 'archived';
  }) => Promise<void> | void;
  onCreateSelectWritingStyle?: (data: {
    projectId?: string | null;
    name: string;
    baseStyle: string;
    isHybrid?: boolean;
    hybridComponents?: string[];
    customDirection?: string;
    referenceText?: string;
  }) => Promise<void> | void;
  onCreateCalibrateDuration?: (data: {
    projectId?: string | null;
    language?: string;
    targetDurationSec?: number;
    targetWordCount?: number;
    narrationStyle?: string;
    pauseIntensity?: 'tight' | 'balanced' | 'dramatic';
  }) => Promise<void> | void;
  onCreateSaveScriptRevision?: (data: {
    scriptId: string;
    segments?: unknown[];
    lockedSegmentIds?: string[];
    restoreFromRevisionId?: string;
    editSource?: 'manual_edit' | 'composer_patch' | 'restore';
    editSummary?: string;
  }) => Promise<void> | void;
  onCreateComposerScriptEdit?: (data: {
    scriptId: string;
    instruction: string;
    selectedSegmentIds?: string[];
    apply?: boolean;
  }) => Promise<void> | void;
  onCreateVoiceoverCreateSession?: (data: {
    projectId?: string | null;
    scriptId: string;
    scriptRevisionId: string;
    provider?: 'elevenlabs' | 'uploaded' | 'custom';
    voiceId?: string;
    voiceName?: string;
    modelId?: string;
    settings?: Record<string, unknown>;
    globalDelivery?: string;
    pronunciationDict?: Array<{ term: string; spokenAs: string }>;
    cloningPermissionConfirmed?: boolean;
  }) => Promise<void> | void;
  onCreateVoiceoverUpdateSession?: (data: {
    sessionId: string;
    voiceId?: string;
    voiceName?: string;
    modelId?: string;
    provider?: 'elevenlabs' | 'uploaded' | 'custom';
    cloningPermissionConfirmed?: boolean;
    settings?: Record<string, unknown>;
    globalDelivery?: string;
    pronunciationDict?: Array<{ term: string; spokenAs: string }>;
    segmentUpdates?: unknown[];
    wordTimingOverrides?: Record<string, unknown[]>;
    restoreRevisionNumber?: number;
  }) => Promise<void> | void;
  onCreateVoiceoverAudition?: (data: {
    projectId?: string | null;
    voiceId: string;
    modelId?: string;
    sampleText: string;
    totalScriptWordCount?: number;
    settings?: Record<string, unknown>;
  }) => Promise<void> | void;
  onCreateVoiceoverSynthesizeSegment?: (data: {
    sessionId: string;
    segmentId: string;
    delivery?: string;
    deliveryInstruction?: string;
    pauseAfterSec?: number;
    uploadedAssetId?: string;
  }) => Promise<void> | void;
  onCreateVoiceoverSynthesizeAll?: (data: { sessionId: string }) => Promise<void> | void;
  onCreateVoiceoverRealignStitch?: (data: { sessionId: string }) => Promise<void> | void;
  onCreateVoiceoverApprove?: (data: { sessionId: string; contentHash: string }) => Promise<void> | void;
  onCreateVisualAnalyzeRefs?: (data: {
    projectId?: string | null;
    name: string;
    description?: string;
    applicationMode?: 'faithful' | 'enhanced_cinematic' | 'original_framora';
    sourceAssetIds?: string[];
    rightsConfirmed: boolean;
  }) => Promise<void> | void;
  onCreateVisualUpdateProfile?: (data: {
    profileId: string;
    applicationMode?: 'faithful' | 'enhanced_cinematic' | 'original_framora';
    description?: string;
    resolvedAnswers?: Record<string, string>;
    colorRules?: Record<string, unknown>;
    cameraRules?: Record<string, unknown>;
    transitionRules?: Record<string, unknown>;
    changeSummary?: string;
  }) => Promise<void> | void;
  onCreateVisualRestoreRevision?: (data: {
    profileId: string;
    revisionNumber: number;
  }) => Promise<void> | void;
  onCreateVisualImportReStyle?: (data: {
    projectId?: string | null;
    reStyleProfileId: string;
    applicationMode?: 'faithful' | 'enhanced_cinematic' | 'original_framora';
    rightsConfirmed: boolean;
  }) => Promise<void> | void;
  onCreateVisualApprove?: (data: { profileId: string; contentHash?: string }) => Promise<void> | void;
  onCreateAssetUpdateMetadata?: (data: {
    assetId: string;
    category: string;
    displayName?: string;
    licenseType?: string;
    rightsHolder?: string;
    rightsConfirmed?: boolean;
    archived?: boolean;
  }) => Promise<void> | void;
  onCreateAssetVerifyChecksum?: (data: { assetId: string }) => Promise<void> | void;
  onCreateAssetRefresh?: (data: { projectId?: string | null }) => Promise<void> | void;
  onCreateCharacterUpsert?: (data: {
    projectId?: string | null;
    characterId?: string;
    name: string;
    appearanceSummary?: string;
    proportionsSummary?: string;
    clothingSummary?: string;
    paletteHexes?: string[];
    expressions?: string[];
    referenceAssetIds?: string[];
    maxRotationDeg?: number;
    preserveSilhouette?: boolean;
    approve?: boolean;
  }) => Promise<void> | void;
  onCreateCharacterCheckContinuity?: (data: { characterId: string }) => Promise<void> | void;
  onCreateCharacterApprove?: (data: { characterId: string; revisionId?: string; contentHash: string }) => Promise<void> | void;
  onCreateStoryboardMutateScene?: (data: {
    storyboardId: string;
    op: 'add_scene' | 'delete_scene' | 'reorder_scene' | 'split_scene' | 'merge_scenes' | 'update_scene';
    sceneId?: string;
    targetSceneId?: string;
    afterSceneId?: string | null;
    direction?: 'up' | 'down';
    title?: string;
    narrationText?: string;
    durationSec?: number;
    background?: string;
    cameraMove?: 'static' | 'pan_left' | 'pan_right' | 'zoom_in' | 'zoom_out' | 'dolly_push' | 'handheld';
    transition?: 'cut' | 'crossfade' | 'slide' | 'dissolve' | 'whip_pan';
    musicCue?: string;
    visualDescription?: string;
  }) => Promise<void> | void;
  onCreateStoryboardToggleLock?: (data: { storyboardId: string; sceneId: string; locked: boolean }) => Promise<void> | void;
  onCreateStoryboardApproveScene?: (data: { storyboardId: string; sceneId: string; approved: boolean }) => Promise<void> | void;
  onCreateStoryboardComposerPatch?: (data: {
    storyboardId: string;
    instruction: string;
    sceneIndex?: number;
    apply?: boolean;
  }) => Promise<void> | void;
  onCreateStoryboardRestoreRevision?: (data: { storyboardId: string; revisionNumber: number }) => Promise<void> | void;
  onCreateStoryboardApproveFull?: (data: { storyboardId: string; note?: string }) => Promise<void> | void;
  onCreateGraphInvalidateNodes?: (data: { graphId: string; nodeIds: string[]; resetFailedOnly?: boolean }) => Promise<void> | void;
  onCreateCancelRender?: (data: { jobId: string }) => Promise<void> | void;
  onCreateRetryRender?: (data: { jobId: string }) => Promise<void> | void;
  onCreateRefreshRenderMonitor?: (data: { projectId?: string | null }) => Promise<void> | void;
  onCreateTimelineInit?: (data: { projectId?: string | null }) => Promise<void> | void;
  onCreateTimelineOp?: (data: {
    timelineId: string;
    op: string;
    clipId?: string;
    clipIds?: string[];
    trackId?: string;
    startMs?: number;
    endMs?: number;
    splitMs?: number;
    muted?: boolean;
    locked?: boolean;
    timeMs?: number;
    property?: 'position' | 'scale' | 'rotation' | 'opacity' | 'volume';
    value?: number;
    easing?: 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out';
  }) => Promise<void> | void;
  onCreateTimelineUndo?: (data: { timelineId: string }) => Promise<void> | void;
  onCreateTimelineRedo?: (data: { timelineId: string }) => Promise<void> | void;
  onCreateTimelineRestore?: (data: { timelineId: string; revisionNumber: number }) => Promise<void> | void;
  onCreateTimelineComposerPatch?: (data: {
    timelineId: string;
    instruction: string;
    selectedClipIds?: string[];
    apply?: boolean;
  }) => Promise<void> | void;
  onCreateExportBatch?: (data: {
    projectId?: string | null;
    platforms: string[];
    cropStrategy?: 'smart_center' | 'scale_pad';
    timelineRevisionId?: string | null;
  }) => Promise<void> | void;
}

const ALLOWED_SET = new Set<string>(ALLOWED_ARTIFACT_ACTION_IDS);

export function isAllowedArtifactActionId(actionId: unknown): actionId is AllowedArtifactActionId {
  return typeof actionId === 'string' && ALLOWED_SET.has(actionId);
}

export interface ActionDispatchResult {
  handled: boolean;
  reason?: 'unallowlisted_action' | 'handler_unavailable' | 'invalid_params';
}

export async function dispatchGenerativeAction(
  actionId: string,
  params: GenerativeActionParams | undefined,
  handlers?: GenerativeActionHandlers,
  logger: Pick<Console, 'warn'> = console,
): Promise<ActionDispatchResult> {
  if (!isAllowedArtifactActionId(actionId)) {
    logger.warn(`[generative-ui] Ignored unallowlisted artifact action: "${String(actionId)}"`);
    return { handled: false, reason: 'unallowlisted_action' };
  }

  switch (actionId) {
    case 'attach_reference_media': {
      if (!handlers?.onAttachReferenceMedia) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onAttachReferenceMedia(params);
      return { handled: true };
    }
    case 'start_style_extraction': {
      if (!handlers?.onStartStyleExtraction) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onStartStyleExtraction(params);
      return { handled: true };
    }
    case 'open_style_artifact': {
      if (!handlers?.onOpenStyleArtifact) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onOpenStyleArtifact(params);
      return { handled: true };
    }
    case 'toggle_domain_skip': {
      const domain = typeof params?.domain === 'string' ? params.domain.trim() : '';
      const nextState = params?.state === 'user_skipped' ? 'user_skipped' : params?.state === 'detected' ? 'detected' : null;
      if (!domain || !nextState) return { handled: false, reason: 'invalid_params' };
      if (!handlers?.onToggleDomainSkip) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onToggleDomainSkip(domain, nextState);
      return { handled: true };
    }
    case 'approve_style_revision': {
      if (!handlers?.onApproveStyleRevision) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onApproveStyleRevision(params);
      return { handled: true };
    }
    case 'render_style_sample': {
      if (!handlers?.onRenderStyleSample) return { handled: false, reason: 'handler_unavailable' };
      const ratioRaw = params?.aspectRatio;
      const aspectRatio =
        ratioRaw === '16:9' || ratioRaw === '1:1' || ratioRaw === '4:5' || ratioRaw === '9:16' ? ratioRaw : undefined;
      const durationRaw = typeof params?.durationSec === 'number' ? params.durationSec : Number(params?.durationSec);
      const durationSec = Number.isFinite(durationRaw) && durationRaw >= 10 && durationRaw <= 30 ? durationRaw : undefined;
      await handlers.onRenderStyleSample({
        styleId: typeof params?.styleId === 'string' ? params.styleId : null,
        aspectRatio,
        durationSec,
        testType: typeof params?.testType === 'string' ? params.testType : undefined,
      });
      return { handled: true };
    }
    case 'save_style_metadata': {
      if (!handlers?.onSaveStyleMetadata) return { handled: false, reason: 'handler_unavailable' };
      const name = typeof params?.name === 'string' ? params.name.trim() : '';
      if (name.length < 2) return { handled: false, reason: 'invalid_params' };
      const ptRaw = params?.productionType;
      const productionType = ptRaw === '3d' || ptRaw === '2.5d' ? ptRaw : '2d';
      const prefRaw = params?.preferredTargetMode;
      const preferredTargetMode = prefRaw === 'edit' ? 'edit' : prefRaw === 'create' ? 'create' : null;
      const visibilityIntent = params?.visibilityIntent === 'public_review' ? 'public_review' : 'private';
      await handlers.onSaveStyleMetadata({
        styleId: typeof params?.styleId === 'string' ? params.styleId : null,
        name,
        productionType,
        styleCategory: typeof params?.styleCategory === 'string' && params.styleCategory.trim() ? params.styleCategory.trim() : 'Cinematic',
        description: typeof params?.description === 'string' ? params.description : '',
        preferredTargetMode,
        visibilityIntent,
        submitPublic: Boolean(params?.submitPublic),
        rightsConfirmed: Boolean(params?.rightsConfirmed),
      });
      return { handled: true };
    }
    case 'apply_style_to_mode': {
      if (!handlers?.onApplyStyleToMode) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      const mode = params?.mode === 'edit' ? 'edit' : params?.mode === 'create' ? 'create' : null;
      if (!styleId || !mode) return { handled: false, reason: 'invalid_params' };
      await handlers.onApplyStyleToMode(styleId, mode);
      return { handled: true };
    }
    case 'send_followup_prompt': {
      if (!handlers?.onSendFollowupPrompt) return { handled: false, reason: 'handler_unavailable' };
      const prompt = typeof params?.prompt === 'string' ? params.prompt.trim().slice(0, 400) : '';
      if (!prompt) return { handled: false, reason: 'invalid_params' };
      await handlers.onSendFollowupPrompt(prompt);
      return { handled: true };
    }
    case 'refresh_progress': {
      if (!handlers?.onRefreshProgress) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onRefreshProgress(typeof params?.styleId === 'string' ? params.styleId : null);
      return { handled: true };
    }
    case 'decide_style_proposal': {
      if (!handlers?.onDecideStyleProposal) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      const proposalId = typeof params?.proposalId === 'string' ? params.proposalId.trim() : '';
      const decision = params?.decision === 'approve' ? 'approve' : params?.decision === 'reject' ? 'reject' : null;
      if (!styleId || !proposalId || !decision) return { handled: false, reason: 'invalid_params' };
      await handlers.onDecideStyleProposal({
        styleId,
        proposalId,
        decision,
        expectedBaseHash: typeof params?.expectedBaseHash === 'string' ? params.expectedBaseHash : undefined,
      });
      return { handled: true };
    }
    case 'rollback_style_revision': {
      if (!handlers?.onRollbackStyleRevision) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      const targetRevisionId = typeof params?.targetRevisionId === 'string' ? params.targetRevisionId.trim() : '';
      if (!styleId || !targetRevisionId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRollbackStyleRevision({
        styleId,
        targetRevisionId,
        expectedBaseHash: typeof params?.expectedBaseHash === 'string' ? params.expectedBaseHash : undefined,
      });
      return { handled: true };
    }
    case 'create_personal_template': {
      if (!handlers?.onCreatePersonalTemplate) return { handled: false, reason: 'handler_unavailable' };
      const name = typeof params?.name === 'string' ? params.name.trim() : '';
      if (name.length < 2) return { handled: false, reason: 'invalid_params' };
      const ratioRaw = params?.aspectRatio;
      const aspectRatio =
        ratioRaw === '16:9' || ratioRaw === '1:1' || ratioRaw === '4:5' || ratioRaw === '9:16' ? ratioRaw : undefined;
      await handlers.onCreatePersonalTemplate({
        name,
        sourceStyleProfileId: typeof params?.sourceStyleProfileId === 'string' ? params.sourceStyleProfileId : null,
        aspectRatio,
        targetDurationSec: typeof params?.targetDurationSec === 'number' ? params.targetDurationSec : undefined,
      });
      return { handled: true };
    }
    case 'submit_public_review': {
      if (!handlers?.onSubmitPublicReview) return { handled: false, reason: 'handler_unavailable' };
      if (!params?.rightsConfirmed) return { handled: false, reason: 'invalid_params' };
      await handlers.onSubmitPublicReview({
        styleId: typeof params?.styleId === 'string' ? params.styleId : null,
        notes: typeof params?.notes === 'string' ? params.notes : undefined,
        rightsConfirmed: true,
      });
      return { handled: true };
    }
    case 'admin_review_submission': {
      if (!handlers?.onAdminReviewSubmission) return { handled: false, reason: 'handler_unavailable' };
      const submissionId = typeof params?.submissionId === 'string' ? params.submissionId.trim() : '';
      const d = params?.decision;
      const decision =
        d === 'approve_publish' || d === 'request_changes' || d === 'reject' || d === 'disable_published' ? d : null;
      if (!submissionId || !decision) return { handled: false, reason: 'invalid_params' };
      await handlers.onAdminReviewSubmission({
        submissionId,
        decision,
        reviewNotes: typeof params?.reviewNotes === 'string' ? params.reviewNotes : undefined,
      });
      return { handled: true };
    }
    case 'add_set_resources': {
      if (!handlers?.onAddSetResources) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onAddSetResources(params);
      return { handled: true };
    }
    case 'cancel_re_job': {
      if (!handlers?.onCancelReJob) return { handled: false, reason: 'handler_unavailable' };
      const jobId = typeof params?.jobId === 'string' ? params.jobId.trim() : '';
      if (!jobId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCancelReJob(jobId);
      return { handled: true };
    }
    case 'select_edit_project': {
      if (!handlers?.onSelectEditProject) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      await handlers.onSelectEditProject(projectId);
      return { handled: true };
    }
    case 'create_edit_project': {
      if (!handlers?.onCreateEditProject) return { handled: false, reason: 'handler_unavailable' };
      const title = typeof params?.title === 'string' ? params.title.trim() : '';
      if (!title) return { handled: false, reason: 'invalid_params' };
      const r = params?.aspectRatio;
      const aspectRatio = r === '16:9' || r === '1:1' || r === '4:5' || r === '9:16' ? r : '9:16';
      const dur = typeof params?.targetDurationSec === 'number' ? params.targetDurationSec : undefined;
      await handlers.onCreateEditProject({ title: title.slice(0, 120), aspectRatio, targetDurationSec: dur });
      return { handled: true };
    }
    case 'open_edit_media_picker': {
      if (!handlers?.onOpenEditMediaPicker) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onOpenEditMediaPicker(params);
      return { handled: true };
    }
    case 'assign_edit_media_role': {
      if (!handlers?.onAssignEditMediaRole) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const mediaId = typeof params?.mediaId === 'string' ? params.mediaId.trim() : '';
      const mediaRole = typeof params?.mediaRole === 'string' ? params.mediaRole.trim() : '';
      if (!projectId || !mediaId || !mediaRole) return { handled: false, reason: 'invalid_params' };
      const so = params?.sourceOrigin;
      const sourceOrigin =
        so === 'native_framora_project' || so === 'flattened_import' || so === 'uploaded' ? so : undefined;
      await handlers.onAssignEditMediaRole({ projectId, mediaId, mediaRole, sourceOrigin });
      return { handled: true };
    }
    case 'confirm_edit_media_rights': {
      if (!handlers?.onConfirmEditMediaRights) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const mediaId = typeof params?.mediaId === 'string' ? params.mediaId.trim() : '';
      if (!projectId || !mediaId || typeof params?.rightsConfirmed !== 'boolean') {
        return { handled: false, reason: 'invalid_params' };
      }
      await handlers.onConfirmEditMediaRights({
        projectId,
        mediaId,
        rightsConfirmed: params.rightsConfirmed,
      });
      return { handled: true };
    }
    case 'remove_edit_media': {
      if (!handlers?.onRemoveEditMedia) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const mediaId = typeof params?.mediaId === 'string' ? params.mediaId.trim() : '';
      if (!projectId || !mediaId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRemoveEditMedia({ projectId, mediaId });
      return { handled: true };
    }
    case 'start_footage_analysis': {
      if (!handlers?.onStartFootageAnalysis) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onStartFootageAnalysis({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        assetId: typeof params?.assetId === 'string' ? params.assetId : null,
      });
      return { handled: true };
    }
    case 'apply_edit_prompt_suggestion': {
      if (!handlers?.onApplyEditPromptSuggestion) return { handled: false, reason: 'handler_unavailable' };
      const prompt = typeof params?.prompt === 'string' ? params.prompt.trim().slice(0, 400) : '';
      if (!prompt) return { handled: false, reason: 'invalid_params' };
      await handlers.onApplyEditPromptSuggestion(prompt);
      return { handled: true };
    }
    case 'reclassify_edit_segment': {
      if (!handlers?.onReclassifyEditSegment) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const segmentId = typeof params?.segmentId === 'string' ? params.segmentId.trim() : '';
      if (!projectId || !segmentId) return { handled: false, reason: 'invalid_params' };
      await handlers.onReclassifyEditSegment({
        projectId,
        segmentId,
        segmentKind: typeof params?.segmentKind === 'string' ? params.segmentKind.trim().slice(0, 40) : undefined,
        cameraFraming: typeof params?.cameraFraming === 'string' ? params.cameraFraming.trim().slice(0, 60) : undefined,
        visualSummary: typeof params?.visualSummary === 'string' ? params.visualSummary.trim().slice(0, 240) : undefined,
        isBestTake: typeof params?.isBestTake === 'boolean' ? params.isBestTake : undefined,
      });
      return { handled: true };
    }
    case 'submit_edit_transcript': {
      if (!handlers?.onSubmitEditTranscript) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const assetId = typeof params?.assetId === 'string' ? params.assetId.trim() : '';
      const fullText = typeof params?.fullText === 'string' ? params.fullText.trim() : '';
      if (!projectId || !assetId || !fullText) return { handled: false, reason: 'invalid_params' };
      await handlers.onSubmitEditTranscript({
        projectId,
        assetId,
        fullText,
        isCaptionTrack: Boolean(params?.isCaptionTrack),
      });
      return { handled: true };
    }
    case 'search_edit_media': {
      if (!handlers?.onSearchEditMedia) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const query = typeof params?.query === 'string' ? params.query.trim().slice(0, 240) : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      await handlers.onSearchEditMedia({
        projectId,
        query,
        roleFilter: typeof params?.roleFilter === 'string' && params.roleFilter.trim() ? params.roleFilter.trim() : null,
        minQuality: typeof params?.minQuality === 'number' && Number.isFinite(params.minQuality) ? params.minQuality : null,
        bestOnly: Boolean(params?.bestOnly),
      });
      return { handled: true };
    }
    case 'target_edit_segment': {
      if (!handlers?.onTargetEditSegment) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const mediaId = typeof params?.mediaId === 'string' ? params.mediaId.trim() : '';
      const assetId = typeof params?.assetId === 'string' ? params.assetId.trim() : '';
      const originalName = typeof params?.originalName === 'string' ? params.originalName.trim() : '';
      const startSec = typeof params?.startSec === 'number' && Number.isFinite(params.startSec) ? params.startSec : 0;
      const endSec = typeof params?.endSec === 'number' && Number.isFinite(params.endSec) ? params.endSec : 0;
      if (!projectId || !mediaId || !assetId) return { handled: false, reason: 'invalid_params' };
      await handlers.onTargetEditSegment({
        projectId,
        mediaId,
        assetId,
        segmentId: typeof params?.segmentId === 'string' ? params.segmentId : null,
        originalName: originalName || assetId,
        startSec,
        endSec,
      });
      return { handled: true };
    }
    case 'extract_edit_style_recipe': {
      if (!handlers?.onExtractEditStyleRecipe) return { handled: false, reason: 'handler_unavailable' };
      const name = typeof params?.name === 'string' ? params.name.trim() : 'Reference Style Recipe';
      let references: Array<{ assetId: string; role: string }> = [];
      if (typeof params?.referencesJson === 'string') {
        try {
          const parsed = JSON.parse(params.referencesJson);
          if (Array.isArray(parsed)) {
            references = parsed
              .filter((r: any) => r && typeof r.assetId === 'string')
              .map((r: any) => ({ assetId: r.assetId, role: String(r.role || 'overall') }));
          }
        } catch {}
      } else if (typeof params?.assetId === 'string' && params.assetId.trim()) {
        references = [{ assetId: params.assetId.trim(), role: String(params?.role || 'overall') }];
      }
      if (references.length === 0) return { handled: false, reason: 'invalid_params' };
      const modeRaw = params?.applicationMode;
      const applicationMode =
        modeRaw === 'enhanced_style' || modeRaw === 'original_interpretation' || modeRaw === 'custom_hybrid'
          ? modeRaw
          : 'close_style_match';
      await handlers.onExtractEditStyleRecipe({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        name: name.slice(0, 120),
        applicationMode,
        references,
        rightsConfirmed: Boolean(params?.rightsConfirmed),
      });
      return { handled: true };
    }
    case 'update_edit_style_recipe': {
      if (!handlers?.onUpdateEditStyleRecipe) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      if (!styleId) return { handled: false, reason: 'invalid_params' };
      const modeRaw = params?.applicationMode;
      const applicationMode =
        modeRaw === 'close_style_match' ||
        modeRaw === 'enhanced_style' ||
        modeRaw === 'original_interpretation' ||
        modeRaw === 'custom_hybrid'
          ? modeRaw
          : undefined;
      await handlers.onUpdateEditStyleRecipe({
        styleId,
        name: typeof params?.name === 'string' ? params.name.trim().slice(0, 120) : undefined,
        applicationMode,
        tempo: typeof params?.tempo === 'string' ? params.tempo.trim() : undefined,
        primaryTransition: typeof params?.primaryTransition === 'string' ? params.primaryTransition.trim() : undefined,
        targetLufs: typeof params?.targetLufs === 'number' && Number.isFinite(params.targetLufs) ? params.targetLufs : undefined,
        captionPlacement: typeof params?.captionPlacement === 'string' ? params.captionPlacement.trim() : undefined,
        changeSummary: typeof params?.changeSummary === 'string' ? params.changeSummary.trim().slice(0, 240) : undefined,
        approve: typeof params?.approve === 'boolean' ? params.approve : undefined,
      });
      return { handled: true };
    }
    case 'clone_edit_style_recipe': {
      if (!handlers?.onCloneEditStyleRecipe) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      if (!styleId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCloneEditStyleRecipe({
        styleId,
        name: typeof params?.name === 'string' ? params.name.trim().slice(0, 120) : undefined,
      });
      return { handled: true };
    }
    case 'restore_edit_style_revision': {
      if (!handlers?.onRestoreEditStyleRevision) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      const revisionId = typeof params?.revisionId === 'string' ? params.revisionId.trim() : '';
      if (!styleId || !revisionId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRestoreEditStyleRevision({ styleId, revisionId });
      return { handled: true };
    }
    case 'archive_edit_style_recipe': {
      if (!handlers?.onArchiveEditStyleRecipe) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      if (!styleId || typeof params?.archived !== 'boolean') return { handled: false, reason: 'invalid_params' };
      await handlers.onArchiveEditStyleRecipe({ styleId, archived: params.archived });
      return { handled: true };
    }
    case 'apply_edit_style_recipe': {
      if (!handlers?.onApplyEditStyleRecipe) return { handled: false, reason: 'handler_unavailable' };
      const styleId = typeof params?.styleId === 'string' ? params.styleId.trim() : '';
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!styleId || !projectId) return { handled: false, reason: 'invalid_params' };
      await handlers.onApplyEditStyleRecipe({ styleId, projectId });
      return { handled: true };
    }
    case 'save_edit_brief': {
      if (!handlers?.onSaveEditBrief) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const editingGoal = typeof params?.editingGoal === 'string' ? params.editingGoal.trim() : '';
      if (!projectId || !editingGoal) return { handled: false, reason: 'invalid_params' };
      const r = params?.aspectRatio;
      const aspectRatio = r === '16:9' || r === '1:1' || r === '9:16' ? r : undefined;
      await handlers.onSaveEditBrief({
        projectId,
        briefId: typeof params?.briefId === 'string' && params.briefId.trim() ? params.briefId.trim() : null,
        title: typeof params?.title === 'string' ? params.title.trim().slice(0, 160) : undefined,
        editingGoal: editingGoal.slice(0, 2000),
        targetPlatform: typeof params?.targetPlatform === 'string' ? params.targetPlatform.trim() : undefined,
        aspectRatio,
        targetDurationSec:
          typeof params?.targetDurationSec === 'number' && Number.isFinite(params.targetDurationSec)
            ? params.targetDurationSec
            : undefined,
        captionStyle: typeof params?.captionStyle === 'string' ? params.captionStyle.trim() : undefined,
        colorDirection: typeof params?.colorDirection === 'string' ? params.colorDirection.trim() : undefined,
        audioDirection: typeof params?.audioDirection === 'string' ? params.audioDirection.trim() : undefined,
        styleRecipeId:
          typeof params?.styleRecipeId === 'string' && params.styleRecipeId.trim()
            ? params.styleRecipeId.trim()
            : params?.styleRecipeId === null
              ? null
              : undefined,
      });
      return { handled: true };
    }
    case 'generate_edit_plan': {
      if (!handlers?.onGenerateEditPlan) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      const r = params?.aspectRatio;
      const aspectRatio = r === '16:9' || r === '1:1' || r === '9:16' ? r : undefined;
      await handlers.onGenerateEditPlan({
        projectId,
        editBriefId: typeof params?.editBriefId === 'string' && params.editBriefId.trim() ? params.editBriefId.trim() : null,
        styleRecipeId:
          typeof params?.styleRecipeId === 'string' && params.styleRecipeId.trim()
            ? params.styleRecipeId.trim()
            : params?.styleRecipeId === null
              ? null
              : undefined,
        goal: typeof params?.goal === 'string' ? params.goal.trim().slice(0, 1000) : undefined,
        aspectRatio,
        targetDurationSec:
          typeof params?.targetDurationSec === 'number' && Number.isFinite(params.targetDurationSec)
            ? params.targetDurationSec
            : undefined,
        removeSilences: typeof params?.removeSilences === 'boolean' ? params.removeSilences : undefined,
      });
      return { handled: true };
    }
    case 'swap_broll_match': {
      if (!handlers?.onSwapBrollMatch) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const shotId = typeof params?.shotId === 'string' ? params.shotId.trim() : '';
      if (!projectId || !shotId) return { handled: false, reason: 'invalid_params' };
      await handlers.onSwapBrollMatch({
        projectId,
        shotId,
        brollAssetId: typeof params?.brollAssetId === 'string' && params.brollAssetId.trim() ? params.brollAssetId.trim() : null,
        brollInSec: typeof params?.brollInSec === 'number' && Number.isFinite(params.brollInSec) ? params.brollInSec : undefined,
        brollOutSec: typeof params?.brollOutSec === 'number' && Number.isFinite(params.brollOutSec) ? params.brollOutSec : undefined,
      });
      return { handled: true };
    }
    case 'target_broll_gap': {
      if (!handlers?.onTargetBrollGap) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const gapDescription = typeof params?.gapDescription === 'string' ? params.gapDescription.trim() : '';
      if (!projectId || !gapDescription) return { handled: false, reason: 'invalid_params' };
      await handlers.onTargetBrollGap({
        projectId,
        gapDescription: gapDescription.slice(0, 320),
        recommendedRole: typeof params?.recommendedRole === 'string' ? params.recommendedRole.trim() : undefined,
      });
      return { handled: true };
    }
    case 'save_edit_storyboard_revision': {
      if (!handlers?.onSaveEditStoryboardRevision) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const hierarchy = (params as any)?.hierarchy;
      if (!projectId || !hierarchy || typeof hierarchy !== 'object') return { handled: false, reason: 'invalid_params' };
      await handlers.onSaveEditStoryboardRevision({
        projectId,
        hierarchy: hierarchy as Record<string, unknown>,
        lockedNodeIds: Array.isArray((params as any)?.lockedNodeIds)
          ? ((params as any).lockedNodeIds as unknown[]).map(String)
          : undefined,
        changeSummary: typeof params?.changeSummary === 'string' ? params.changeSummary.trim().slice(0, 240) : undefined,
      });
      return { handled: true };
    }
    case 'toggle_storyboard_node_lock': {
      if (!handlers?.onToggleStoryboardNodeLock) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const nodeId = typeof params?.nodeId === 'string' ? params.nodeId.trim() : '';
      if (!projectId || !nodeId) return { handled: false, reason: 'invalid_params' };
      await handlers.onToggleStoryboardNodeLock({ projectId, nodeId });
      return { handled: true };
    }
    case 'restore_edit_storyboard_revision': {
      if (!handlers?.onRestoreEditStoryboardRevision) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const revisionId = typeof params?.revisionId === 'string' ? params.revisionId.trim() : '';
      if (!projectId || !revisionId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRestoreEditStoryboardRevision({ projectId, revisionId });
      return { handled: true };
    }
    case 'approve_edit_storyboard': {
      if (!handlers?.onApproveEditStoryboard) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const storyboardRevisionId = typeof params?.storyboardRevisionId === 'string' ? params.storyboardRevisionId.trim() : '';
      const storyboardHash = typeof params?.storyboardHash === 'string' ? params.storyboardHash.trim() : '';
      if (!projectId || !storyboardRevisionId || storyboardHash.length < 8) return { handled: false, reason: 'invalid_params' };
      await handlers.onApproveEditStoryboard({
        projectId,
        storyboardRevisionId,
        storyboardHash,
        note: typeof params?.note === 'string' ? params.note.trim().slice(0, 400) : undefined,
      });
      return { handled: true };
    }
    case 'execute_edit_job': {
      if (!handlers?.onExecuteEditJob) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const manifestId = typeof params?.manifestId === 'string' ? params.manifestId.trim() : '';
      const approvalId = typeof params?.approvalId === 'string' ? params.approvalId.trim() : '';
      if (!projectId || !manifestId || !approvalId) return { handled: false, reason: 'invalid_params' };
      const jk = params?.jobKind;
      const jobKind =
        jk === 'selective_reedit' || jk === 'repurpose_shorts' || jk === 'qa_repair' || jk === 'full_edit'
          ? jk
          : 'full_edit';
      await handlers.onExecuteEditJob({ projectId, manifestId, approvalId, jobKind });
      return { handled: true };
    }
    case 'accept_verified_draft': {
      if (!handlers?.onAcceptVerifiedDraft) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      await handlers.onAcceptVerifiedDraft({
        projectId,
        jobId: typeof params?.jobId === 'string' && params.jobId.trim() ? params.jobId.trim() : null,
        note: typeof params?.note === 'string' ? params.note.trim().slice(0, 400) : undefined,
      });
      return { handled: true };
    }
    case 'set_timeline_selection': {
      if (!handlers?.onSetTimelineSelection) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      const rawStart =
        typeof (params as any)?.start === 'number' && Number.isFinite((params as any).start)
          ? (params as any).start
          : typeof (params as any)?.startSec === 'number' && Number.isFinite((params as any).startSec)
            ? (params as any).startSec
            : null;
      const rawEnd =
        typeof (params as any)?.end === 'number' && Number.isFinite((params as any).end)
          ? (params as any).end
          : typeof (params as any)?.endSec === 'number' && Number.isFinite((params as any).endSec)
            ? (params as any).endSec
            : null;
      const tr = (params as any)?.timeRangeSec;
      const trStart = typeof tr?.start === 'number' ? tr.start : typeof tr?.startSec === 'number' ? tr.startSec : null;
      const trEnd = typeof tr?.end === 'number' ? tr.end : typeof tr?.endSec === 'number' ? tr.endSec : null;
      await handlers.onSetTimelineSelection({
        projectId,
        clipIds: Array.isArray((params as any)?.clipIds) ? ((params as any).clipIds as unknown[]).map(String).filter(Boolean) : undefined,
        sceneIds: Array.isArray((params as any)?.sceneIds) ? ((params as any).sceneIds as unknown[]).map(String).filter(Boolean) : undefined,
        trackIds: Array.isArray((params as any)?.trackIds) ? ((params as any).trackIds as unknown[]).map(String).filter(Boolean) : undefined,
        timeRangeSec:
          rawStart !== null && rawEnd !== null && rawEnd > rawStart
            ? { start: Math.max(0, rawStart), end: Math.max(0, rawEnd) }
            : trStart !== null && trEnd !== null && trEnd > trStart
              ? { start: Math.max(0, Number(trStart)), end: Math.max(0, Number(trEnd)) }
              : null,
        sourceLabel: typeof params?.sourceLabel === 'string' ? params.sourceLabel.trim().slice(0, 160) : null,
      });
      return { handled: true };
    }
    case 'apply_edit_proposal': {
      if (!handlers?.onApplyEditProposal) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const proposalId = typeof params?.proposalId === 'string' ? params.proposalId.trim() : '';
      if (!projectId || !proposalId) return { handled: false, reason: 'invalid_params' };
      await handlers.onApplyEditProposal({
        projectId,
        proposalId,
        executeSelective: typeof params?.executeSelective === 'boolean' ? params.executeSelective : undefined,
      });
      return { handled: true };
    }
    case 'reject_edit_proposal': {
      if (!handlers?.onRejectEditProposal) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const proposalId = typeof params?.proposalId === 'string' ? params.proposalId.trim() : '';
      if (!projectId || !proposalId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRejectEditProposal({ projectId, proposalId });
      return { handled: true };
    }
    case 'undo_timeline_revision': {
      if (!handlers?.onUndoTimelineRevision) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      if (!projectId || !timelineId) return { handled: false, reason: 'invalid_params' };
      await handlers.onUndoTimelineRevision({
        projectId,
        timelineId,
        executeSelective: typeof params?.executeSelective === 'boolean' ? params.executeSelective : undefined,
      });
      return { handled: true };
    }
    case 'redo_timeline_revision': {
      if (!handlers?.onRedoTimelineRevision) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      if (!projectId || !timelineId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRedoTimelineRevision({
        projectId,
        timelineId,
        executeSelective: typeof params?.executeSelective === 'boolean' ? params.executeSelective : undefined,
      });
      return { handled: true };
    }
    case 'restore_timeline_revision': {
      if (!handlers?.onRestoreTimelineRevision) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      const revisionId = typeof params?.revisionId === 'string' ? params.revisionId.trim() : '';
      if (!projectId || !timelineId || !revisionId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRestoreTimelineRevision({
        projectId,
        timelineId,
        revisionId,
        executeSelective: typeof params?.executeSelective === 'boolean' ? params.executeSelective : undefined,
      });
      return { handled: true };
    }
    case 'invalidate_edit_cache': {
      if (!handlers?.onInvalidateEditCache) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      await handlers.onInvalidateEditCache({
        projectId,
        nodeIds: Array.isArray((params as any)?.nodeIds) ? ((params as any).nodeIds as unknown[]).map(String).filter(Boolean) : undefined,
        shotIds: Array.isArray((params as any)?.shotIds) ? ((params as any).shotIds as unknown[]).map(String).filter(Boolean) : undefined,
        all: typeof params?.all === 'boolean' ? params.all : undefined,
      });
      return { handled: true };
    }
    case 'apply_best_take': {
      if (!handlers?.onApplyBestTake) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const segmentId = typeof params?.segmentId === 'string' ? params.segmentId.trim() : '';
      if (!projectId || !segmentId) return { handled: false, reason: 'invalid_params' };
      await handlers.onApplyBestTake({
        projectId,
        segmentId,
        shotId: typeof params?.shotId === 'string' && params.shotId.trim() ? params.shotId.trim() : null,
        mode: params?.mode === 'insert_cutaway' ? 'insert_cutaway' : 'replace_shot',
      });
      return { handled: true };
    }
    case 'apply_beat_sync': {
      if (!handlers?.onApplyBeatSync) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      await handlers.onApplyBeatSync({
        projectId,
        toleranceSec: typeof params?.toleranceSec === 'number' && Number.isFinite(params.toleranceSec) ? params.toleranceSec : undefined,
      });
      return { handled: true };
    }
    case 'apply_smart_reframe': {
      if (!handlers?.onApplySmartReframe) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      const rf = params?.reframeMode;
      const fx = params?.effectPreset;
      const reframeMode =
        rf === 'letterbox' || rf === 'smart_crop_center' || rf === 'subject_left' || rf === 'subject_right' ? rf : undefined;
      const effectPreset =
        fx === 'none' || fx === 'cinematic_warm' || fx === 'cool_contrast' || fx === 'soft_glow' || fx === 'film_grain' ? fx : undefined;
      if (!reframeMode && !effectPreset) return { handled: false, reason: 'invalid_params' };
      await handlers.onApplySmartReframe({
        projectId,
        reframeMode,
        effectPreset,
        shotIds: Array.isArray((params as any)?.shotIds) ? ((params as any).shotIds as unknown[]).map(String).filter(Boolean) : undefined,
      });
      return { handled: true };
    }
    case 'repurpose_shorts_plan': {
      if (!handlers?.onRepurposeShortsPlan) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      const ar = params?.aspectRatio;
      const aspectRatio = ar === '16:9' || ar === '1:1' || ar === '9:16' ? ar : undefined;
      await handlers.onRepurposeShortsPlan({
        projectId,
        aspectRatio,
        clipDurationSec:
          typeof params?.clipDurationSec === 'number' && Number.isFinite(params.clipDurationSec) ? params.clipDurationSec : undefined,
        candidateTitle: typeof params?.candidateTitle === 'string' ? params.candidateTitle.trim().slice(0, 180) : undefined,
        createStoryboardDraft: typeof params?.createStoryboardDraft === 'boolean' ? params.createStoryboardDraft : true,
      });
      return { handled: true };
    }
    case 'create_platform_export': {
      if (!handlers?.onCreatePlatformExport) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const rawPlatforms = Array.isArray((params as any)?.platforms)
        ? ((params as any).platforms as unknown[]).map(String).filter(Boolean)
        : typeof (params as any)?.platform === 'string' && (params as any).platform.trim()
          ? [(params as any).platform.trim()]
          : [];
      if (!projectId || rawPlatforms.length === 0) return { handled: false, reason: 'invalid_params' };
      const cs = params?.cropStrategy === 'scale_pad' ? 'scale_pad' : params?.cropStrategy === 'smart_center' ? 'smart_center' : undefined;
      await handlers.onCreatePlatformExport({
        projectId,
        platforms: rawPlatforms,
        cropStrategy: cs,
        editJobId: typeof params?.editJobId === 'string' && params.editJobId.trim() ? params.editJobId.trim() : null,
      });
      return { handled: true };
    }
    case 'recover_stale_edit_jobs': {
      if (!handlers?.onRecoverStaleEditJobs) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      if (!projectId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRecoverStaleEditJobs({ projectId });
      return { handled: true };
    }
    case 'retry_edit_job': {
      if (!handlers?.onRetryEditJob) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const jobId = typeof params?.jobId === 'string' ? params.jobId.trim() : '';
      if (!projectId || !jobId) return { handled: false, reason: 'invalid_params' };
      await handlers.onRetryEditJob({ projectId, jobId });
      return { handled: true };
    }
    case 'cancel_edit_job': {
      if (!handlers?.onCancelEditJob) return { handled: false, reason: 'handler_unavailable' };
      const projectId = typeof params?.projectId === 'string' ? params.projectId.trim() : '';
      const jobId = typeof params?.jobId === 'string' ? params.jobId.trim() : '';
      if (!projectId || !jobId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCancelEditJob({ projectId, jobId });
      return { handled: true };
    }
    case 'create_run_research': {
      if (!handlers?.onCreateRunResearch) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateRunResearch({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        topic: typeof params?.topic === 'string' ? params.topic : undefined,
        niche: typeof params?.niche === 'string' ? params.niche : undefined,
        platform: typeof params?.platform === 'string' ? params.platform : undefined,
        country: typeof params?.country === 'string' ? params.country : undefined,
      });
      return { handled: true };
    }
    case 'create_select_idea': {
      if (!handlers?.onCreateSelectIdea) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateSelectIdea({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        ideaId: typeof params?.ideaId === 'string' ? params.ideaId : undefined,
      });
      return { handled: true };
    }
    case 'create_save_brand_profile': {
      if (!handlers?.onCreateSaveBrandProfile) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateSaveBrandProfile({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        name: typeof params?.name === 'string' ? params.name : undefined,
        niche: typeof params?.niche === 'string' ? params.niche : undefined,
      });
      return { handled: true };
    }
    case 'create_save_campaign': {
      if (!handlers?.onCreateSaveCampaign) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateSaveCampaign({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        title: typeof params?.title === 'string' ? params.title : undefined,
        objective: typeof params?.objective === 'string' ? params.objective : undefined,
        niche: typeof params?.niche === 'string' ? params.niche : undefined,
        targetAudience: typeof params?.targetAudience === 'string' ? params.targetAudience : undefined,
        platform: typeof params?.platform === 'string' ? params.platform : undefined,
        aspectRatio: typeof params?.aspectRatio === 'string' ? params.aspectRatio : undefined,
        language: typeof params?.language === 'string' ? params.language : undefined,
        writingDirection: typeof params?.writingDirection === 'string' ? params.writingDirection : undefined,
        durationTargetSec: typeof params?.durationTargetSec === 'number' ? params.durationTargetSec : undefined,
      });
      return { handled: true };
    }
    case 'create_generate_script': {
      if (!handlers?.onCreateGenerateScript) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateGenerateScript({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        topic: typeof params?.topic === 'string' ? params.topic : undefined,
      });
      return { handled: true };
    }
    case 'create_approve_script': {
      if (!handlers?.onCreateApproveScript) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateApproveScript({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        scriptId: typeof params?.scriptId === 'string' ? params.scriptId : null,
        revisionId: typeof params?.revisionId === 'string' ? params.revisionId : null,
      });
      return { handled: true };
    }
    case 'create_generate_voiceover': {
      if (!handlers?.onCreateGenerateVoiceover) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateGenerateVoiceover({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        scriptId: typeof params?.scriptId === 'string' ? params.scriptId : null,
        scriptRevisionId: typeof params?.scriptRevisionId === 'string' ? params.scriptRevisionId : null,
      });
      return { handled: true };
    }
    case 'create_confirm_asset_rights': {
      if (!handlers?.onCreateConfirmAssetRights) return { handled: false, reason: 'handler_unavailable' };
      const assetId = typeof params?.assetId === 'string' ? params.assetId.trim() : '';
      if (!assetId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateConfirmAssetRights({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        assetId,
        rightsConfirmed: params?.rightsConfirmed !== false,
      });
      return { handled: true };
    }
    case 'create_generate_storyboard': {
      if (!handlers?.onCreateGenerateStoryboard) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateGenerateStoryboard({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_compile_graph': {
      if (!handlers?.onCreateCompileGraph) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateCompileGraph({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_approve_plan': {
      if (!handlers?.onCreateApprovePlan) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateApprovePlan({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        planHash: typeof params?.planHash === 'string' ? params.planHash : null,
      });
      return { handled: true };
    }
    case 'create_submit_render': {
      if (!handlers?.onCreateSubmitRender) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateSubmitRender({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_export_platform': {
      if (!handlers?.onCreateExportPlatform) return { handled: false, reason: 'handler_unavailable' };
      const cropRaw = params?.cropStrategy;
      await handlers.onCreateExportPlatform({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        platform: typeof params?.platform === 'string' ? params.platform : 'youtube_shorts',
        cropStrategy: cropRaw === 'scale_pad' ? 'scale_pad' : cropRaw === 'smart_center' ? 'smart_center' : undefined,
        timelineRevisionId: typeof params?.timelineRevisionId === 'string' ? params.timelineRevisionId : null,
      });
      return { handled: true };
    }
    case 'create_preview_script_diff': {
      if (!handlers?.onCreatePreviewScriptDiff) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreatePreviewScriptDiff({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        instruction: typeof params?.instruction === 'string' ? params.instruction : undefined,
      });
      return { handled: true };
    }
    case 'create_apply_script_diff': {
      if (!handlers?.onCreateApplyScriptDiff) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateApplyScriptDiff({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        instruction: typeof params?.instruction === 'string' ? params.instruction : undefined,
      });
      return { handled: true };
    }
    case 'create_run_preflight': {
      if (!handlers?.onCreateRunPreflight) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateRunPreflight({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_followup_prompt': {
      if (!handlers?.onCreateFollowupPrompt) return { handled: false, reason: 'handler_unavailable' };
      const prompt = typeof params?.prompt === 'string' ? params.prompt.trim().slice(0, 400) : '';
      if (!prompt) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateFollowupPrompt(prompt);
      return { handled: true };
    }
    case 'create_brand_add_source': {
      if (!handlers?.onCreateBrandAddSource) return { handled: false, reason: 'handler_unavailable' };
      const brandId = typeof params?.brandId === 'string' ? params.brandId.trim() : '';
      const category = typeof params?.category === 'string' ? params.category.trim() : 'website_url';
      const title = typeof params?.title === 'string' ? params.title.trim() : '';
      if (!brandId || !title) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateBrandAddSource({
        brandId,
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        category,
        title,
        sourceUrl: typeof params?.sourceUrl === 'string' ? params.sourceUrl : undefined,
        assetId: typeof params?.assetId === 'string' ? params.assetId : undefined,
      });
      return { handled: true };
    }
    case 'create_brand_analyze': {
      if (!handlers?.onCreateBrandAnalyze) return { handled: false, reason: 'handler_unavailable' };
      const brandId = typeof params?.brandId === 'string' ? params.brandId.trim() : '';
      if (!brandId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateBrandAnalyze({
        brandId,
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_brand_field_decision': {
      if (!handlers?.onCreateBrandFieldDecision) return { handled: false, reason: 'handler_unavailable' };
      const brandId = typeof params?.brandId === 'string' ? params.brandId.trim() : '';
      const revisionId = typeof params?.revisionId === 'string' ? params.revisionId.trim() : '';
      const fieldPath = typeof params?.fieldPath === 'string' ? params.fieldPath.trim() : '';
      const dec = params?.decision;
      if (!brandId || !revisionId || !fieldPath || (dec !== 'verify' && dec !== 'reject' && dec !== 'edit')) {
        return { handled: false, reason: 'invalid_params' };
      }
      await handlers.onCreateBrandFieldDecision({
        brandId,
        revisionId,
        fieldPath,
        decision: dec,
        value: params?.value,
      });
      return { handled: true };
    }
    case 'create_brand_restore_revision': {
      if (!handlers?.onCreateBrandRestoreRevision) return { handled: false, reason: 'handler_unavailable' };
      const brandId = typeof params?.brandId === 'string' ? params.brandId.trim() : '';
      const revisionId = typeof params?.revisionId === 'string' ? params.revisionId.trim() : '';
      if (!brandId || !revisionId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateBrandRestoreRevision({ brandId, revisionId });
      return { handled: true };
    }
    case 'create_brand_approve': {
      if (!handlers?.onCreateBrandApprove) return { handled: false, reason: 'handler_unavailable' };
      const brandId = typeof params?.brandId === 'string' ? params.brandId.trim() : '';
      const revisionId = typeof params?.revisionId === 'string' ? params.revisionId.trim() : '';
      const contentHash = typeof params?.contentHash === 'string' ? params.contentHash.trim() : '';
      if (!brandId || !revisionId || !contentHash) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateBrandApprove({ brandId, revisionId, contentHash });
      return { handled: true };
    }
    case 'create_idea_action': {
      if (!handlers?.onCreateIdeaAction) return { handled: false, reason: 'handler_unavailable' };
      const ideaId = typeof params?.ideaId === 'string' ? params.ideaId.trim() : '';
      const st = params?.status;
      if (
        !ideaId ||
        (st !== 'DISCOVERED' &&
          st !== 'SAVED' &&
          st !== 'SELECTED' &&
          st !== 'IN_PRODUCTION' &&
          st !== 'PUBLISHED' &&
          st !== 'REJECTED' &&
          st !== 'ARCHIVED')
      ) {
        return { handled: false, reason: 'invalid_params' };
      }
      await handlers.onCreateIdeaAction({
        ideaId,
        status: st,
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_idea_find_similar': {
      if (!handlers?.onCreateIdeaFindSimilar) return { handled: false, reason: 'handler_unavailable' };
      const ideaId = typeof params?.ideaId === 'string' ? params.ideaId.trim() : '';
      if (!ideaId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateIdeaFindSimilar({ ideaId });
      return { handled: true };
    }
    case 'create_idea_alt_angle': {
      if (!handlers?.onCreateIdeaAltAngle) return { handled: false, reason: 'handler_unavailable' };
      const ideaId = typeof params?.ideaId === 'string' ? params.ideaId.trim() : '';
      if (!ideaId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateIdeaAltAngle({
        ideaId,
        prompt: typeof params?.prompt === 'string' ? params.prompt : undefined,
      });
      return { handled: true };
    }
    case 'create_idea_schedule': {
      if (!handlers?.onCreateIdeaSchedule) return { handled: false, reason: 'handler_unavailable' };
      const ideaId = typeof params?.ideaId === 'string' ? params.ideaId.trim() : '';
      if (!ideaId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateIdeaSchedule({
        ideaId,
        calendarDate: typeof params?.calendarDate === 'string' ? params.calendarDate : null,
      });
      return { handled: true };
    }
    case 'create_idea_to_script': {
      if (!handlers?.onCreateIdeaToScript) return { handled: false, reason: 'handler_unavailable' };
      const ideaId = typeof params?.ideaId === 'string' ? params.ideaId.trim() : '';
      const title = typeof params?.title === 'string' ? params.title.trim() : '';
      if (!ideaId || !title) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateIdeaToScript({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        ideaId,
        title,
        angle: typeof params?.angle === 'string' ? params.angle : undefined,
        durationSec: typeof params?.durationSec === 'number' ? params.durationSec : undefined,
      });
      return { handled: true };
    }
    case 'create_campaign_update': {
      if (!handlers?.onCreateCampaignUpdate) return { handled: false, reason: 'handler_unavailable' };
      const campaignId = typeof params?.campaignId === 'string' ? params.campaignId.trim() : '';
      if (!campaignId) return { handled: false, reason: 'invalid_params' };
      const st = params?.status;
      await handlers.onCreateCampaignUpdate({
        campaignId,
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        title: typeof params?.title === 'string' ? params.title : undefined,
        objective: typeof params?.objective === 'string' ? params.objective : undefined,
        niche: typeof params?.niche === 'string' ? params.niche : undefined,
        targetAudience: typeof params?.targetAudience === 'string' ? params.targetAudience : undefined,
        primaryPlatform: typeof params?.primaryPlatform === 'string' ? params.primaryPlatform : undefined,
        aspectRatio: typeof params?.aspectRatio === 'string' ? params.aspectRatio : undefined,
        language: typeof params?.language === 'string' ? params.language : undefined,
        writingDirection: typeof params?.writingDirection === 'string' ? params.writingDirection : undefined,
        durationTargetSec: typeof params?.durationTargetSec === 'number' ? params.durationTargetSec : undefined,
        status: st === 'draft' || st === 'active' || st === 'completed' || st === 'archived' ? st : undefined,
      });
      return { handled: true };
    }
    case 'create_select_writing_style': {
      if (!handlers?.onCreateSelectWritingStyle) return { handled: false, reason: 'handler_unavailable' };
      const name = typeof params?.name === 'string' && params.name.trim() ? params.name.trim() : 'Custom Style';
      const baseStyle = typeof params?.baseStyle === 'string' && params.baseStyle.trim() ? params.baseStyle.trim() : 'educational_explainer';
      const pAny = params as any;
      await handlers.onCreateSelectWritingStyle({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        name,
        baseStyle,
        isHybrid: Boolean(params?.isHybrid),
        hybridComponents: Array.isArray(pAny?.hybridComponents) ? pAny.hybridComponents.map(String) : undefined,
        customDirection: typeof params?.customDirection === 'string' ? params.customDirection : undefined,
        referenceText: typeof params?.referenceText === 'string' ? params.referenceText : undefined,
      });
      return { handled: true };
    }
    case 'create_calibrate_duration': {
      if (!handlers?.onCreateCalibrateDuration) return { handled: false, reason: 'handler_unavailable' };
      const pi = params?.pauseIntensity;
      await handlers.onCreateCalibrateDuration({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        language: typeof params?.language === 'string' ? params.language : undefined,
        targetDurationSec: typeof params?.targetDurationSec === 'number' ? params.targetDurationSec : undefined,
        targetWordCount: typeof params?.targetWordCount === 'number' ? params.targetWordCount : undefined,
        narrationStyle: typeof params?.narrationStyle === 'string' ? params.narrationStyle : undefined,
        pauseIntensity: pi === 'tight' || pi === 'balanced' || pi === 'dramatic' ? pi : undefined,
      });
      return { handled: true };
    }
    case 'create_save_script_revision': {
      if (!handlers?.onCreateSaveScriptRevision) return { handled: false, reason: 'handler_unavailable' };
      const scriptId = typeof params?.scriptId === 'string' ? params.scriptId.trim() : '';
      if (!scriptId) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      const es = params?.editSource;
      await handlers.onCreateSaveScriptRevision({
        scriptId,
        segments: Array.isArray(pAny?.segments) ? pAny.segments : undefined,
        lockedSegmentIds: Array.isArray(pAny?.lockedSegmentIds) ? pAny.lockedSegmentIds.map(String) : undefined,
        restoreFromRevisionId: typeof params?.restoreFromRevisionId === 'string' ? params.restoreFromRevisionId : undefined,
        editSource: es === 'manual_edit' || es === 'composer_patch' || es === 'restore' ? es : undefined,
        editSummary: typeof params?.editSummary === 'string' ? params.editSummary : undefined,
      });
      return { handled: true };
    }
    case 'create_composer_script_edit': {
      if (!handlers?.onCreateComposerScriptEdit) return { handled: false, reason: 'handler_unavailable' };
      const scriptId = typeof params?.scriptId === 'string' ? params.scriptId.trim() : '';
      const instruction = typeof params?.instruction === 'string' ? params.instruction.trim() : '';
      if (!scriptId || !instruction) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      await handlers.onCreateComposerScriptEdit({
        scriptId,
        instruction,
        selectedSegmentIds: Array.isArray(pAny?.selectedSegmentIds) ? pAny.selectedSegmentIds.map(String) : undefined,
        apply: typeof params?.apply === 'boolean' ? params.apply : true,
      });
      return { handled: true };
    }
    case 'create_voiceover_create_session': {
      if (!handlers?.onCreateVoiceoverCreateSession) return { handled: false, reason: 'handler_unavailable' };
      const scriptId = typeof params?.scriptId === 'string' ? params.scriptId.trim() : '';
      const scriptRevisionId = typeof params?.scriptRevisionId === 'string' ? params.scriptRevisionId.trim() : '';
      if (!scriptId || !scriptRevisionId) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      const prov = params?.provider;
      await handlers.onCreateVoiceoverCreateSession({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        scriptId,
        scriptRevisionId,
        provider: prov === 'elevenlabs' || prov === 'uploaded' || prov === 'custom' ? prov : undefined,
        voiceId: typeof params?.voiceId === 'string' ? params.voiceId : undefined,
        voiceName: typeof params?.voiceName === 'string' ? params.voiceName : undefined,
        modelId: typeof params?.modelId === 'string' ? params.modelId : undefined,
        settings: pAny?.settings && typeof pAny.settings === 'object' ? pAny.settings : undefined,
        globalDelivery: typeof params?.globalDelivery === 'string' ? params.globalDelivery : undefined,
        pronunciationDict: Array.isArray(pAny?.pronunciationDict) ? pAny.pronunciationDict : undefined,
        cloningPermissionConfirmed: Boolean(params?.cloningPermissionConfirmed),
      });
      return { handled: true };
    }
    case 'create_voiceover_update_session': {
      if (!handlers?.onCreateVoiceoverUpdateSession) return { handled: false, reason: 'handler_unavailable' };
      const sessionId = typeof params?.sessionId === 'string' ? params.sessionId.trim() : '';
      if (!sessionId) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      const prov = params?.provider;
      await handlers.onCreateVoiceoverUpdateSession({
        sessionId,
        voiceId: typeof params?.voiceId === 'string' ? params.voiceId : undefined,
        voiceName: typeof params?.voiceName === 'string' ? params.voiceName : undefined,
        modelId: typeof params?.modelId === 'string' ? params.modelId : undefined,
        provider: prov === 'elevenlabs' || prov === 'uploaded' || prov === 'custom' ? prov : undefined,
        cloningPermissionConfirmed:
          typeof params?.cloningPermissionConfirmed === 'boolean' ? params.cloningPermissionConfirmed : undefined,
        settings: pAny?.settings && typeof pAny.settings === 'object' ? pAny.settings : undefined,
        globalDelivery: typeof params?.globalDelivery === 'string' ? params.globalDelivery : undefined,
        pronunciationDict: Array.isArray(pAny?.pronunciationDict) ? pAny.pronunciationDict : undefined,
        segmentUpdates: Array.isArray(pAny?.segmentUpdates) ? pAny.segmentUpdates : undefined,
        wordTimingOverrides:
          pAny?.wordTimingOverrides && typeof pAny.wordTimingOverrides === 'object' ? pAny.wordTimingOverrides : undefined,
        restoreRevisionNumber:
          typeof params?.restoreRevisionNumber === 'number' ? params.restoreRevisionNumber : undefined,
      });
      return { handled: true };
    }
    case 'create_voiceover_audition': {
      if (!handlers?.onCreateVoiceoverAudition) return { handled: false, reason: 'handler_unavailable' };
      const voiceId = typeof params?.voiceId === 'string' ? params.voiceId.trim() : '';
      const sampleText = typeof params?.sampleText === 'string' ? params.sampleText.trim() : '';
      if (!voiceId || !sampleText) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      await handlers.onCreateVoiceoverAudition({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        voiceId,
        modelId: typeof params?.modelId === 'string' ? params.modelId : undefined,
        sampleText,
        totalScriptWordCount: typeof params?.totalScriptWordCount === 'number' ? params.totalScriptWordCount : undefined,
        settings: pAny?.settings && typeof pAny.settings === 'object' ? pAny.settings : undefined,
      });
      return { handled: true };
    }
    case 'create_voiceover_synthesize_segment': {
      if (!handlers?.onCreateVoiceoverSynthesizeSegment) return { handled: false, reason: 'handler_unavailable' };
      const sessionId = typeof params?.sessionId === 'string' ? params.sessionId.trim() : '';
      const segmentId = typeof params?.segmentId === 'string' ? params.segmentId.trim() : '';
      if (!sessionId || !segmentId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateVoiceoverSynthesizeSegment({
        sessionId,
        segmentId,
        delivery: typeof params?.delivery === 'string' ? params.delivery : undefined,
        deliveryInstruction: typeof params?.deliveryInstruction === 'string' ? params.deliveryInstruction : undefined,
        pauseAfterSec: typeof params?.pauseAfterSec === 'number' ? params.pauseAfterSec : undefined,
        uploadedAssetId: typeof params?.uploadedAssetId === 'string' ? params.uploadedAssetId : undefined,
      });
      return { handled: true };
    }
    case 'create_voiceover_synthesize_all': {
      if (!handlers?.onCreateVoiceoverSynthesizeAll) return { handled: false, reason: 'handler_unavailable' };
      const sessionId = typeof params?.sessionId === 'string' ? params.sessionId.trim() : '';
      if (!sessionId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateVoiceoverSynthesizeAll({ sessionId });
      return { handled: true };
    }
    case 'create_voiceover_realign_stitch': {
      if (!handlers?.onCreateVoiceoverRealignStitch) return { handled: false, reason: 'handler_unavailable' };
      const sessionId = typeof params?.sessionId === 'string' ? params.sessionId.trim() : '';
      if (!sessionId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateVoiceoverRealignStitch({ sessionId });
      return { handled: true };
    }
    case 'create_voiceover_approve': {
      if (!handlers?.onCreateVoiceoverApprove) return { handled: false, reason: 'handler_unavailable' };
      const sessionId = typeof params?.sessionId === 'string' ? params.sessionId.trim() : '';
      const contentHash = typeof params?.contentHash === 'string' ? params.contentHash.trim() : '';
      if (!sessionId || !contentHash) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateVoiceoverApprove({ sessionId, contentHash });
      return { handled: true };
    }
    case 'create_visual_analyze_refs': {
      if (!handlers?.onCreateVisualAnalyzeRefs) return { handled: false, reason: 'handler_unavailable' };
      const name = typeof params?.name === 'string' ? params.name.trim() : '';
      if (!name) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      const m = params?.applicationMode;
      const idsFromCsv = typeof params?.sourceAssetIdsCsv === 'string' && params.sourceAssetIdsCsv.trim()
        ? params.sourceAssetIdsCsv.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;
      await handlers.onCreateVisualAnalyzeRefs({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        name,
        description: typeof params?.description === 'string' ? params.description : undefined,
        applicationMode: m === 'faithful' || m === 'original_framora' || m === 'enhanced_cinematic' ? m : undefined,
        sourceAssetIds: Array.isArray(pAny?.sourceAssetIds) ? pAny.sourceAssetIds.map(String) : idsFromCsv,
        rightsConfirmed: Boolean(params?.rightsConfirmed),
      });
      return { handled: true };
    }
    case 'create_visual_update_profile': {
      if (!handlers?.onCreateVisualUpdateProfile) return { handled: false, reason: 'handler_unavailable' };
      const profileId = typeof params?.profileId === 'string' ? params.profileId.trim() : '';
      if (!profileId) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      const m = params?.applicationMode;
      const qId = typeof params?.resolvedQuestionId === 'string' ? params.resolvedQuestionId.trim() : '';
      const qAns = typeof params?.resolvedQuestionAnswer === 'string' ? params.resolvedQuestionAnswer.trim() : '';
      const singleAnswer = qId && qAns ? { [qId]: qAns } : undefined;
      const camTempo = typeof params?.shotDurationTargetSec === 'number'
        ? { shotDurationTargetSec: params.shotDurationTargetSec }
        : undefined;
      await handlers.onCreateVisualUpdateProfile({
        profileId,
        applicationMode: m === 'faithful' || m === 'original_framora' || m === 'enhanced_cinematic' ? m : undefined,
        description: typeof params?.description === 'string' ? params.description : undefined,
        resolvedAnswers: pAny?.resolvedAnswers && typeof pAny.resolvedAnswers === 'object' ? pAny.resolvedAnswers : singleAnswer,
        colorRules: pAny?.colorRules && typeof pAny.colorRules === 'object' ? pAny.colorRules : undefined,
        cameraRules: pAny?.cameraRules && typeof pAny.cameraRules === 'object' ? pAny.cameraRules : camTempo,
        transitionRules: pAny?.transitionRules && typeof pAny.transitionRules === 'object' ? pAny.transitionRules : undefined,
        changeSummary: typeof params?.changeSummary === 'string' ? params.changeSummary : undefined,
      });
      return { handled: true };
    }
    case 'create_visual_restore_revision': {
      if (!handlers?.onCreateVisualRestoreRevision) return { handled: false, reason: 'handler_unavailable' };
      const profileId = typeof params?.profileId === 'string' ? params.profileId.trim() : '';
      const rev = typeof params?.revisionNumber === 'number' ? params.revisionNumber : 0;
      if (!profileId || rev < 1) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateVisualRestoreRevision({ profileId, revisionNumber: rev });
      return { handled: true };
    }
    case 'create_visual_import_re_style': {
      if (!handlers?.onCreateVisualImportReStyle) return { handled: false, reason: 'handler_unavailable' };
      const reStyleProfileId = typeof params?.reStyleProfileId === 'string' ? params.reStyleProfileId.trim() : '';
      if (!reStyleProfileId) return { handled: false, reason: 'invalid_params' };
      const m = params?.applicationMode;
      await handlers.onCreateVisualImportReStyle({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        reStyleProfileId,
        applicationMode: m === 'faithful' || m === 'original_framora' || m === 'enhanced_cinematic' ? m : undefined,
        rightsConfirmed: Boolean(params?.rightsConfirmed),
      });
      return { handled: true };
    }
    case 'create_visual_approve': {
      if (!handlers?.onCreateVisualApprove) return { handled: false, reason: 'handler_unavailable' };
      const profileId = typeof params?.profileId === 'string' ? params.profileId.trim() : '';
      if (!profileId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateVisualApprove({
        profileId,
        contentHash: typeof params?.contentHash === 'string' ? params.contentHash : undefined,
      });
      return { handled: true };
    }
    case 'create_asset_update_metadata': {
      if (!handlers?.onCreateAssetUpdateMetadata) return { handled: false, reason: 'handler_unavailable' };
      const assetId = typeof params?.assetId === 'string' ? params.assetId.trim() : '';
      const category = typeof params?.category === 'string' ? params.category.trim() : '';
      if (!assetId || !category) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateAssetUpdateMetadata({
        assetId,
        category,
        displayName: typeof params?.displayName === 'string' ? params.displayName : undefined,
        licenseType: typeof params?.licenseType === 'string' ? params.licenseType : undefined,
        rightsHolder: typeof params?.rightsHolder === 'string' ? params.rightsHolder : undefined,
        rightsConfirmed: typeof params?.rightsConfirmed === 'boolean' ? params.rightsConfirmed : undefined,
        archived: typeof params?.archived === 'boolean' ? params.archived : undefined,
      });
      return { handled: true };
    }
    case 'create_asset_verify_checksum': {
      if (!handlers?.onCreateAssetVerifyChecksum) return { handled: false, reason: 'handler_unavailable' };
      const assetId = typeof params?.assetId === 'string' ? params.assetId.trim() : '';
      if (!assetId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateAssetVerifyChecksum({ assetId });
      return { handled: true };
    }
    case 'create_asset_refresh': {
      if (!handlers?.onCreateAssetRefresh) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateAssetRefresh({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_character_upsert': {
      if (!handlers?.onCreateCharacterUpsert) return { handled: false, reason: 'handler_unavailable' };
      const name = typeof params?.name === 'string' ? params.name.trim() : '';
      if (!name) return { handled: false, reason: 'invalid_params' };
      const pAny = params as any;
      const parseCsv = (v: unknown) =>
        typeof v === 'string' && v.trim() ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      await handlers.onCreateCharacterUpsert({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        characterId: typeof params?.characterId === 'string' ? params.characterId : undefined,
        name,
        appearanceSummary: typeof params?.appearanceSummary === 'string' ? params.appearanceSummary : undefined,
        proportionsSummary: typeof params?.proportionsSummary === 'string' ? params.proportionsSummary : undefined,
        clothingSummary: typeof params?.clothingSummary === 'string' ? params.clothingSummary : undefined,
        paletteHexes: Array.isArray(pAny?.paletteHexes) ? pAny.paletteHexes.map(String) : parseCsv(params?.paletteHexesCsv),
        expressions: Array.isArray(pAny?.expressions) ? pAny.expressions.map(String) : parseCsv(params?.expressionsCsv),
        referenceAssetIds: Array.isArray(pAny?.referenceAssetIds)
          ? pAny.referenceAssetIds.map(String)
          : parseCsv(params?.referenceAssetIdsCsv),
        maxRotationDeg: typeof params?.maxRotationDeg === 'number' ? params.maxRotationDeg : undefined,
        preserveSilhouette: typeof params?.preserveSilhouette === 'boolean' ? params.preserveSilhouette : undefined,
        approve: typeof params?.approve === 'boolean' ? params.approve : undefined,
      });
      return { handled: true };
    }
    case 'create_character_check_continuity': {
      if (!handlers?.onCreateCharacterCheckContinuity) return { handled: false, reason: 'handler_unavailable' };
      const characterId = typeof params?.characterId === 'string' ? params.characterId.trim() : '';
      if (!characterId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateCharacterCheckContinuity({ characterId });
      return { handled: true };
    }
    case 'create_character_approve': {
      if (!handlers?.onCreateCharacterApprove) return { handled: false, reason: 'handler_unavailable' };
      const characterId = typeof params?.characterId === 'string' ? params.characterId.trim() : '';
      const contentHash = typeof params?.contentHash === 'string' ? params.contentHash.trim() : '';
      if (!characterId || !contentHash) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateCharacterApprove({
        characterId,
        revisionId: typeof params?.revisionId === 'string' ? params.revisionId : undefined,
        contentHash,
      });
      return { handled: true };
    }
    case 'create_storyboard_mutate_scene': {
      if (!handlers?.onCreateStoryboardMutateScene) return { handled: false, reason: 'handler_unavailable' };
      const storyboardId = typeof params?.storyboardId === 'string' ? params.storyboardId.trim() : '';
      const op = typeof params?.op === 'string' ? params.op.trim() : '';
      if (
        !storyboardId ||
        (op !== 'add_scene' &&
          op !== 'delete_scene' &&
          op !== 'reorder_scene' &&
          op !== 'split_scene' &&
          op !== 'merge_scenes' &&
          op !== 'update_scene')
      ) {
        return { handled: false, reason: 'invalid_params' };
      }
      await handlers.onCreateStoryboardMutateScene({
        storyboardId,
        op,
        sceneId: typeof params?.sceneId === 'string' ? params.sceneId : undefined,
        targetSceneId: typeof params?.targetSceneId === 'string' ? params.targetSceneId : undefined,
        afterSceneId: typeof params?.afterSceneId === 'string' ? params.afterSceneId : null,
        direction: params?.direction === 'up' || params?.direction === 'down' ? params.direction : undefined,
        title: typeof params?.title === 'string' ? params.title : undefined,
        narrationText: typeof params?.narrationText === 'string' ? params.narrationText : undefined,
        durationSec: typeof params?.durationSec === 'number' ? params.durationSec : undefined,
        background: typeof params?.background === 'string' ? params.background : undefined,
        cameraMove:
          params?.cameraMove === 'static' ||
          params?.cameraMove === 'pan_left' ||
          params?.cameraMove === 'pan_right' ||
          params?.cameraMove === 'zoom_in' ||
          params?.cameraMove === 'zoom_out' ||
          params?.cameraMove === 'dolly_push' ||
          params?.cameraMove === 'handheld'
            ? params.cameraMove
            : undefined,
        transition:
          params?.transition === 'cut' ||
          params?.transition === 'crossfade' ||
          params?.transition === 'slide' ||
          params?.transition === 'dissolve' ||
          params?.transition === 'whip_pan'
            ? params.transition
            : undefined,
        musicCue: typeof params?.musicCue === 'string' ? params.musicCue : undefined,
        visualDescription: typeof params?.visualDescription === 'string' ? params.visualDescription : undefined,
      });
      return { handled: true };
    }
    case 'create_storyboard_toggle_lock': {
      if (!handlers?.onCreateStoryboardToggleLock) return { handled: false, reason: 'handler_unavailable' };
      const storyboardId = typeof params?.storyboardId === 'string' ? params.storyboardId.trim() : '';
      const sceneId = typeof params?.sceneId === 'string' ? params.sceneId.trim() : '';
      const locked = typeof params?.locked === 'boolean' ? params.locked : null;
      if (!storyboardId || !sceneId || locked === null) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateStoryboardToggleLock({ storyboardId, sceneId, locked });
      return { handled: true };
    }
    case 'create_storyboard_approve_scene': {
      if (!handlers?.onCreateStoryboardApproveScene) return { handled: false, reason: 'handler_unavailable' };
      const storyboardId = typeof params?.storyboardId === 'string' ? params.storyboardId.trim() : '';
      const sceneId = typeof params?.sceneId === 'string' ? params.sceneId.trim() : '';
      const approved = typeof params?.approved === 'boolean' ? params.approved : null;
      if (!storyboardId || !sceneId || approved === null) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateStoryboardApproveScene({ storyboardId, sceneId, approved });
      return { handled: true };
    }
    case 'create_storyboard_composer_patch': {
      if (!handlers?.onCreateStoryboardComposerPatch) return { handled: false, reason: 'handler_unavailable' };
      const storyboardId = typeof params?.storyboardId === 'string' ? params.storyboardId.trim() : '';
      const instruction = typeof params?.instruction === 'string' ? params.instruction.trim() : '';
      if (!storyboardId || instruction.length < 2) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateStoryboardComposerPatch({
        storyboardId,
        instruction,
        sceneIndex: typeof params?.sceneIndex === 'number' ? params.sceneIndex : undefined,
        apply: typeof params?.apply === 'boolean' ? params.apply : false,
      });
      return { handled: true };
    }
    case 'create_storyboard_restore_revision': {
      if (!handlers?.onCreateStoryboardRestoreRevision) return { handled: false, reason: 'handler_unavailable' };
      const storyboardId = typeof params?.storyboardId === 'string' ? params.storyboardId.trim() : '';
      const revisionNumber = typeof params?.revisionNumber === 'number' ? params.revisionNumber : 0;
      if (!storyboardId || revisionNumber < 1) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateStoryboardRestoreRevision({ storyboardId, revisionNumber });
      return { handled: true };
    }
    case 'create_storyboard_approve_full': {
      if (!handlers?.onCreateStoryboardApproveFull) return { handled: false, reason: 'handler_unavailable' };
      const storyboardId = typeof params?.storyboardId === 'string' ? params.storyboardId.trim() : '';
      if (!storyboardId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateStoryboardApproveFull({
        storyboardId,
        note: typeof params?.note === 'string' ? params.note : undefined,
      });
      return { handled: true };
    }
    case 'create_graph_invalidate_nodes': {
      if (!handlers?.onCreateGraphInvalidateNodes) return { handled: false, reason: 'handler_unavailable' };
      const graphId = typeof params?.graphId === 'string' ? params.graphId.trim() : '';
      const nodeIdsCsv = typeof params?.nodeIdsCsv === 'string' ? params.nodeIdsCsv : '';
      const nodeIds = nodeIdsCsv
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const resetFailedOnly = typeof params?.resetFailedOnly === 'boolean' ? params.resetFailedOnly : false;
      if (!graphId || (!nodeIds.length && !resetFailedOnly)) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateGraphInvalidateNodes({ graphId, nodeIds, resetFailedOnly });
      return { handled: true };
    }
    case 'create_cancel_render': {
      if (!handlers?.onCreateCancelRender) return { handled: false, reason: 'handler_unavailable' };
      const jobId = typeof params?.jobId === 'string' ? params.jobId.trim() : '';
      if (!jobId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateCancelRender({ jobId });
      return { handled: true };
    }
    case 'create_retry_render': {
      if (!handlers?.onCreateRetryRender) return { handled: false, reason: 'handler_unavailable' };
      const jobId = typeof params?.jobId === 'string' ? params.jobId.trim() : '';
      if (!jobId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateRetryRender({ jobId });
      return { handled: true };
    }
    case 'create_refresh_render_monitor': {
      if (!handlers?.onCreateRefreshRenderMonitor) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateRefreshRenderMonitor({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_timeline_init': {
      if (!handlers?.onCreateTimelineInit) return { handled: false, reason: 'handler_unavailable' };
      await handlers.onCreateTimelineInit({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
      });
      return { handled: true };
    }
    case 'create_timeline_op': {
      if (!handlers?.onCreateTimelineOp) return { handled: false, reason: 'handler_unavailable' };
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      const op = typeof params?.op === 'string' ? params.op.trim() : '';
      if (!timelineId || !op) return { handled: false, reason: 'invalid_params' };
      const csv = typeof params?.clipIdsCsv === 'string' ? params.clipIdsCsv : '';
      const clipIds = csv.split(',').map((s) => s.trim()).filter(Boolean);
      const prop = params?.property;
      const ease = params?.easing;
      await handlers.onCreateTimelineOp({
        timelineId,
        op,
        clipId: typeof params?.clipId === 'string' ? params.clipId : undefined,
        clipIds: clipIds.length > 0 ? clipIds : undefined,
        trackId: typeof params?.trackId === 'string' ? params.trackId : undefined,
        startMs: typeof params?.startMs === 'number' ? params.startMs : undefined,
        endMs: typeof params?.endMs === 'number' ? params.endMs : undefined,
        splitMs: typeof params?.splitMs === 'number' ? params.splitMs : undefined,
        muted: typeof params?.muted === 'boolean' ? params.muted : undefined,
        locked: typeof params?.locked === 'boolean' ? params.locked : undefined,
        timeMs: typeof params?.timeMs === 'number' ? params.timeMs : undefined,
        property: prop === 'position' || prop === 'scale' || prop === 'rotation' || prop === 'opacity' || prop === 'volume' ? prop : undefined,
        value: typeof params?.value === 'number' ? params.value : undefined,
        easing: ease === 'linear' || ease === 'ease_in' || ease === 'ease_out' || ease === 'ease_in_out' ? ease : undefined,
      });
      return { handled: true };
    }
    case 'create_timeline_undo': {
      if (!handlers?.onCreateTimelineUndo) return { handled: false, reason: 'handler_unavailable' };
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      if (!timelineId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateTimelineUndo({ timelineId });
      return { handled: true };
    }
    case 'create_timeline_redo': {
      if (!handlers?.onCreateTimelineRedo) return { handled: false, reason: 'handler_unavailable' };
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      if (!timelineId) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateTimelineRedo({ timelineId });
      return { handled: true };
    }
    case 'create_timeline_restore': {
      if (!handlers?.onCreateTimelineRestore) return { handled: false, reason: 'handler_unavailable' };
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      const revisionNumber = typeof params?.revisionNumber === 'number' ? params.revisionNumber : 0;
      if (!timelineId || revisionNumber < 1) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateTimelineRestore({ timelineId, revisionNumber });
      return { handled: true };
    }
    case 'create_timeline_composer_patch': {
      if (!handlers?.onCreateTimelineComposerPatch) return { handled: false, reason: 'handler_unavailable' };
      const timelineId = typeof params?.timelineId === 'string' ? params.timelineId.trim() : '';
      const instruction = typeof params?.instruction === 'string' ? params.instruction.trim() : '';
      if (!timelineId || instruction.length < 2) return { handled: false, reason: 'invalid_params' };
      const csv = typeof params?.selectedClipIdsCsv === 'string' ? params.selectedClipIdsCsv : '';
      const selectedClipIds = csv.split(',').map((s) => s.trim()).filter(Boolean);
      await handlers.onCreateTimelineComposerPatch({
        timelineId,
        instruction,
        selectedClipIds: selectedClipIds.length > 0 ? selectedClipIds : undefined,
        apply: typeof params?.apply === 'boolean' ? params.apply : true,
      });
      return { handled: true };
    }
    case 'create_export_batch': {
      if (!handlers?.onCreateExportBatch) return { handled: false, reason: 'handler_unavailable' };
      const csv = typeof params?.platformsCsv === 'string' ? params.platformsCsv : 'youtube_shorts,instagram_reels,tiktok';
      const platforms = csv.split(',').map((s) => s.trim()).filter(Boolean);
      if (platforms.length === 0) return { handled: false, reason: 'invalid_params' };
      await handlers.onCreateExportBatch({
        projectId: typeof params?.projectId === 'string' ? params.projectId : null,
        platforms,
        cropStrategy: params?.cropStrategy === 'scale_pad' ? 'scale_pad' : 'smart_center',
        timelineRevisionId: typeof params?.timelineRevisionId === 'string' ? params.timelineRevisionId : null,
      });
      return { handled: true };
    }
  }
}
