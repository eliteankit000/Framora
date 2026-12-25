import { z } from 'zod';

export const GENERATIVE_ARTIFACT_SCHEMA_VERSION = 1 as const;
export const MAX_GENERATIVE_ARTIFACT_BYTES = 128 * 1024;
export const MAX_GENERATIVE_ARTIFACTS_PER_MESSAGE = 8;

export const ALLOWED_ARTIFACT_ACTION_IDS = [
  'attach_reference_media',
  'start_style_extraction',
  'open_style_artifact',
  'toggle_domain_skip',
  'approve_style_revision',
  'render_style_sample',
  'save_style_metadata',
  'apply_style_to_mode',
  'send_followup_prompt',
  'refresh_progress',
  'decide_style_proposal',
  'rollback_style_revision',
  'create_personal_template',
  'submit_public_review',
  'admin_review_submission',
  'add_set_resources',
  'cancel_re_job',
  'select_edit_project',
  'create_edit_project',
  'open_edit_media_picker',
  'assign_edit_media_role',
  'confirm_edit_media_rights',
  'remove_edit_media',
  'start_footage_analysis',
  'apply_edit_prompt_suggestion',
  'reclassify_edit_segment',
  'submit_edit_transcript',
  'search_edit_media',
  'target_edit_segment',
  'extract_edit_style_recipe',
  'update_edit_style_recipe',
  'clone_edit_style_recipe',
  'restore_edit_style_revision',
  'archive_edit_style_recipe',
  'apply_edit_style_recipe',
  'save_edit_brief',
  'generate_edit_plan',
  'swap_broll_match',
  'target_broll_gap',
  'save_edit_storyboard_revision',
  'toggle_storyboard_node_lock',
  'restore_edit_storyboard_revision',
  'approve_edit_storyboard',
  'execute_edit_job',
  'accept_verified_draft',
  'set_timeline_selection',
  'apply_edit_proposal',
  'reject_edit_proposal',
  'undo_timeline_revision',
  'redo_timeline_revision',
  'restore_timeline_revision',
  'invalidate_edit_cache',
  'apply_best_take',
  'apply_beat_sync',
  'apply_smart_reframe',
  'repurpose_shorts_plan',
  'create_platform_export',
  'recover_stale_edit_jobs',
  'retry_edit_job',
  'cancel_edit_job',
  'create_run_research',
  'create_select_idea',
  'create_save_brand_profile',
  'create_save_campaign',
  'create_generate_script',
  'create_approve_script',
  'create_generate_voiceover',
  'create_confirm_asset_rights',
  'create_generate_storyboard',
  'create_compile_graph',
  'create_approve_plan',
  'create_submit_render',
  'create_export_platform',
  'create_preview_script_diff',
  'create_apply_script_diff',
  'create_run_preflight',
  'create_followup_prompt',
  'create_brand_add_source',
  'create_brand_analyze',
  'create_brand_field_decision',
  'create_brand_restore_revision',
  'create_brand_approve',
  'create_idea_action',
  'create_idea_find_similar',
  'create_idea_alt_angle',
  'create_idea_schedule',
  'create_idea_to_script',
  'create_campaign_update',
  'create_select_writing_style',
  'create_calibrate_duration',
  'create_save_script_revision',
  'create_composer_script_edit',
  'create_voiceover_create_session',
  'create_voiceover_update_session',
  'create_voiceover_audition',
  'create_voiceover_synthesize_segment',
  'create_voiceover_synthesize_all',
  'create_voiceover_realign_stitch',
  'create_voiceover_approve',
  'create_visual_analyze_refs',
  'create_visual_update_profile',
  'create_visual_restore_revision',
  'create_visual_import_re_style',
  'create_visual_approve',
  'create_asset_update_metadata',
  'create_asset_verify_checksum',
  'create_asset_refresh',
  'create_character_upsert',
  'create_character_check_continuity',
  'create_character_approve',
  'create_storyboard_mutate_scene',
  'create_storyboard_toggle_lock',
  'create_storyboard_approve_scene',
  'create_storyboard_composer_patch',
  'create_storyboard_restore_revision',
  'create_storyboard_approve_full',
  'create_graph_invalidate_nodes',
  'create_cancel_render',
  'create_retry_render',
  'create_refresh_render_monitor',
  'create_timeline_init',
  'create_timeline_op',
  'create_timeline_undo',
  'create_timeline_redo',
  'create_timeline_restore',
  'create_timeline_composer_patch',
  'create_export_batch',
] as const;

export type AllowedArtifactActionId = (typeof ALLOWED_ARTIFACT_ACTION_IDS)[number];

const primitiveParamSchema = z.union([
  z.string().max(400),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const generativeActionSchema = z
  .object({
    actionId: z.enum(ALLOWED_ARTIFACT_ACTION_IDS),
    label: z.string().trim().min(1).max(80),
    params: z.record(z.string().max(40), primitiveParamSchema).optional(),
    disabled: z.boolean().optional(),
    variant: z.enum(['primary', 'secondary', 'subtle']).optional(),
  })
  .strict();

export type GenerativeUiAction = z.infer<typeof generativeActionSchema>;

export const progressMilestoneSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(160),
    pct: z.number().min(0).max(100),
    status: z.enum(['completed', 'active', 'pending', 'skipped', 'invalidated']),
    detail: z.string().max(240).optional(),
  })
  .strict();

export const progressCapabilitySchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    group: z.string().max(60).optional(),
    label: z.string().trim().min(1).max(160),
    state: z.enum(['measured', 'inferred', 'unavailable', 'blocked']),
    reason: z.string().max(300).optional(),
  })
  .strict();

export const progressTrackerPayloadSchema = z
  .object({
    overallPct: z.number().min(0).max(100).nullable(),
    completedCount: z.number().int().nonnegative().nullable(),
    totalApplicableCount: z.number().int().nonnegative().nullable(),
    milestones: z.array(progressMilestoneSchema).max(30),
    capabilitiesSummary: z
      .object({
        measured: z.number().int().nonnegative(),
        inferred: z.number().int().nonnegative(),
        unavailable: z.number().int().nonnegative(),
        blocked: z.number().int().nonnegative(),
      })
      .strict()
      .nullable()
      .optional(),
    capabilities: z.array(progressCapabilitySchema).max(50),
    activeJob: z
      .object({
        id: z.string().max(120),
        status: z.string().max(40),
        currentStage: z.string().max(80).nullable().optional(),
        progressPct: z.number().min(0).max(100).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    styleId: z.string().max(120).nullable().optional(),
    evidenceCoveragePct: z.number().min(0).max(100).nullable().optional(),
    rendererSupportedPct: z.number().min(0).max(100).nullable().optional(),
    previewQaPassed: z.boolean().nullable().optional(),
    approvalApproved: z.boolean().nullable().optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type ProgressTrackerPayload = z.infer<typeof progressTrackerPayloadSchema>;

export const stylePreviewSummarySchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']),
    durationSec: z.number().min(0).max(600).nullable(),
    width: z.number().int().positive().max(8000).nullable().optional(),
    height: z.number().int().positive().max(8000).nullable().optional(),
    qaPassed: z.boolean(),
    testType: z.string().max(60).nullable().optional(),
    qaChecks: z
      .array(
        z
          .object({
            check: z.string().max(120),
            passed: z.boolean(),
            detail: z.string().max(240),
          })
          .strict(),
      )
      .max(20)
      .optional(),
  })
  .strict();

export const styleArtifactPayloadSchema = z
  .object({
    styleId: z.string().max(120).nullable(),
    styleName: z.string().trim().min(1).max(160),
    description: z.string().max(600).nullable().optional(),
    revisionLabel: z.string().max(40).nullable(),
    dimensionTag: z.string().max(32).nullable(),
    visibilityTag: z.string().max(40).nullable(),
    styleCategory: z.string().max(80).nullable().optional(),
    preferredTargetMode: z.enum(['create', 'edit']).nullable().optional(),
    extractedCount: z.number().int().nonnegative().nullable(),
    totalCount: z.number().int().nonnegative().nullable(),
    neededCount: z.number().int().nonnegative().nullable(),
    evidenceCoveragePct: z.number().min(0).max(100).nullable().optional(),
    rendererSupportedPct: z.number().min(0).max(100).nullable().optional(),
    previewQaPassed: z.boolean().nullable().optional(),
    approvalApproved: z.boolean().nullable().optional(),
    latestPreview: stylePreviewSummarySchema.nullable().optional(),
    highlights: z
      .array(
        z
          .object({
            label: z.string().max(80),
            value: z.string().max(240),
          })
          .strict(),
      )
      .max(16)
      .optional(),
    linkedDomainsArtifactId: z.string().max(160).nullable().optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type StyleArtifactCardPayload = z.infer<typeof styleArtifactPayloadSchema>;

export const domainPropertyItemSchema = z
  .object({
    key: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(120),
    classification: z.enum(['measured', 'observed', 'inferred', 'user_defined', 'missing', 'not_available']),
    valueText: z.string().max(300),
    evidenceLocation: z.string().max(240),
    rendererSupport: z.string().max(60),
    confidenceText: z.string().max(40),
    uncertainty: z.string().max(240).optional(),
  })
  .strict();

export const domainSectionItemSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(300),
    extractedCount: z.number().int().nonnegative().nullable(),
    totalCount: z.number().int().nonnegative().nullable(),
    neededCount: z.number().int().nonnegative().nullable(),
    inferredCount: z.number().int().nonnegative().nullable().optional(),
    detectedState: z.string().trim().min(1).max(60),
    supportLevel: z.enum(['supported', 'partial', 'unsupported_2d', 'conditional', 'not_available']),
    isSkipped: z.boolean().optional(),
    dataNeededMessage: z.string().max(300).nullable().optional(),
    ctaAction: generativeActionSchema.optional(),
    properties: z.array(domainPropertyItemSchema).max(40).optional(),
  })
  .strict();

export const domainIntelligencePayloadSchema = z
  .object({
    styleId: z.string().max(120).nullable().optional(),
    styleName: z.string().max(160).nullable().optional(),
    extractedCount: z.number().int().nonnegative().nullable(),
    extractableOnHostCount: z.number().int().nonnegative().nullable(),
    extractableTotalCount: z.number().int().nonnegative().nullable(),
    dataNeededCount: z.number().int().nonnegative().nullable(),
    activeStage: z.string().max(80).nullable().optional(),
    activeProgressPct: z.number().min(0).max(100).nullable().optional(),
    domains: z.array(domainSectionItemSchema).max(20),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type DomainIntelligencePayload = z.infer<typeof domainIntelligencePayloadSchema>;

export const noticePayloadSchema = z
  .object({
    text: z.string().trim().min(1).max(2000),
    severity: z.enum(['info', 'warning', 'action_required', 'success']).optional(),
    action: generativeActionSchema.optional(),
  })
  .strict();

export type NoticeArtifactPayload = z.infer<typeof noticePayloadSchema>;

export const forensicReportPayloadSchema = z
  .object({
    styleId: z.string().max(120).nullable().optional(),
    setId: z.string().max(120).nullable().optional(),
    styleName: z.string().trim().min(1).max(160),
    sources: z
      .array(
        z
          .object({
            sourceId: z.string().trim().min(1).max(120),
            filename: z.string().trim().min(1).max(180),
            role: z.string().max(40),
            durationSec: z.number().min(0).max(36000).nullable().optional(),
            width: z.number().int().min(0).max(8000).nullable().optional(),
            height: z.number().int().min(0).max(8000).nullable().optional(),
            contactSheetUrl: z.string().max(400).nullable().optional(),
            motionStripUrl: z.string().max(400).nullable().optional(),
            cutsCount: z.number().int().nonnegative().nullable().optional(),
            avgShotSec: z.number().min(0).max(600).nullable().optional(),
            bpmEstimate: z.number().min(0).max(300).nullable().optional(),
            beatAlignedCutRatio: z.number().min(0).max(1).nullable().optional(),
            speakingWpm: z.number().min(0).max(600).nullable().optional(),
            monochromeDetected: z.boolean().optional(),
            freezeFramesCount: z.number().int().nonnegative().nullable().optional(),
            warnings: z.array(z.string().max(240)).max(12).optional(),
          })
          .strict(),
      )
      .max(12),
    conflicts: z
      .array(
        z
          .object({
            dimension: z.string().max(80),
            severity: z.enum(['info', 'warning']),
            message: z.string().max(320),
            resolution: z.string().max(320),
          })
          .strict(),
      )
      .max(16),
    recurringTraits: z.array(z.string().max(240)).max(16),
    limitations: z.array(z.string().max(300)).max(16),
    editAstSummary: z
      .object({
        tempo: z.string().max(40),
        cutsPerMin: z.number().min(0).max(400),
        avgShotSec: z.number().min(0).max(600),
        hookMaxSec: z.number().min(0).max(60),
        transitionPrimary: z.string().max(40),
        targetLufs: z.number().min(-60).max(6),
        captionPosition: z.string().max(40),
        paletteHexes: z.array(z.string().max(16)).max(8),
      })
      .strict()
      .nullable()
      .optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type ForensicReportPayload = z.infer<typeof forensicReportPayloadSchema>;

export const styleDiffPayloadSchema = z
  .object({
    styleId: z.string().trim().min(1).max(120),
    styleName: z.string().trim().min(1).max(160),
    proposalId: z.string().max(120).nullable().optional(),
    revisionNumber: z.number().int().min(1),
    expectedBaseHash: z.string().max(128),
    promptText: z.string().max(600).nullable().optional(),
    status: z.enum(['pending', 'applied', 'rejected', 'stale', 'history_only']),
    diffs: z
      .array(
        z
          .object({
            path: z.string().trim().min(1).max(120),
            before: z.string().max(240),
            after: z.string().max(240),
            rationale: z.string().max(300),
          })
          .strict(),
      )
      .max(30),
    unsupportedRequests: z.array(z.string().max(280)).max(10),
    revisions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            revisionNumber: z.number().int().min(1),
            contentHash: z.string().max(128),
            createdByKind: z.string().max(40),
            changeSummary: z.string().max(300),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(15),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type StyleDiffPayload = z.infer<typeof styleDiffPayloadSchema>;

export const styleLibraryPayloadSchema = z
  .object({
    activeStyleId: z.string().max(120).nullable().optional(),
    isAdmin: z.boolean(),
    myStyles: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(160),
            description: z.string().max(400).nullable().optional(),
            status: z.string().max(40),
            visibility: z.string().max(40),
            milestonePct: z.number().min(0).max(100).nullable().optional(),
            category: z.string().max(80).nullable().optional(),
            preferredTargetMode: z.enum(['create', 'edit']).nullable().optional(),
          })
          .strict(),
      )
      .max(24),
    templates: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(160),
            category: z.string().max(80),
            aspectRatio: z.string().max(16),
            sourceStyleName: z.string().max(160).nullable().optional(),
            shotCount: z.number().int().nonnegative(),
          })
          .strict(),
      )
      .max(24),
    catalogStyles: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(160),
            category: z.string().max(80).nullable().optional(),
            description: z.string().max(400),
            aspectRatios: z.array(z.string().max(16)).max(6),
            videoUrl: z.string().max(400).nullable().optional(),
            posterUrl: z.string().max(400).nullable().optional(),
          })
          .strict(),
      )
      .max(24),
    adminSubmissions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            title: z.string().trim().min(1).max(160),
            description: z.string().max(400).nullable().optional(),
            category: z.string().max(80),
            status: z.string().max(40),
            authorEmail: z.string().max(180).nullable().optional(),
            previewUrl: z.string().max(400).nullable().optional(),
          })
          .strict(),
      )
      .max(24),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type StyleLibraryPayload = z.infer<typeof styleLibraryPayloadSchema>;

export const projectPickerPayloadSchema = z
  .object({
    activeProjectId: z.string().max(120).nullable(),
    conversationId: z.string().max(120).nullable().optional(),
    projects: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            title: z.string().trim().min(1).max(160),
            aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']),
            targetDurationSec: z.number().int().min(1).max(3600).optional(),
            mediaCount: z.number().int().nonnegative(),
            analyzedMediaCount: z.number().int().nonnegative(),
            currentStage: z.string().max(60),
            updatedAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(24),
    suggestedTitle: z.string().max(160).nullable().optional(),
    suggestedAspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type ProjectPickerPayload = z.infer<typeof projectPickerPayloadSchema>;

export const mediaIntakeItemSchema = z
  .object({
    mediaId: z.string().trim().min(1).max(120),
    assetId: z.string().trim().min(1).max(120),
    originalName: z.string().trim().min(1).max(200),
    mediaRole: z.enum([
      'raw_footage',
      'b_roll',
      'voiceover',
      'music',
      'sound_effect',
      'image_graphic',
      'logo_watermark',
      'font_file',
      'reference_video',
      'reference_image',
      'existing_framora_video',
      'flattened_video',
      'other',
    ]),
    sourceOrigin: z.enum(['uploaded', 'native_framora_project', 'flattened_import']),
    isFlattenedWarning: z.boolean(),
    rightsConfirmed: z.boolean(),
    inspectionStatus: z.enum(['pending', 'inspecting', 'ready', 'failed']),
    mime: z.string().max(120).nullable().optional(),
    sizeBytes: z.number().int().nonnegative().nullable().optional(),
    durationSec: z.number().min(0).max(36000).nullable().optional(),
    width: z.number().int().nonnegative().max(8000).nullable().optional(),
    height: z.number().int().nonnegative().max(8000).nullable().optional(),
    duplicateOfAssetId: z.string().max(120).nullable().optional(),
    notes: z.string().max(400).nullable().optional(),
  })
  .strict();

export const mediaIntakePayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']),
    totalAssetsCount: z.number().int().nonnegative(),
    readyToAnalyzeCount: z.number().int().nonnegative(),
    analyzedCount: z.number().int().nonnegative(),
    hasPrimaryFootage: z.boolean(),
    hasBroll: z.boolean(),
    hasAudio: z.boolean(),
    hasReference: z.boolean(),
    hasGraphicsOrCaptions: z.boolean(),
    hasFlattenedVideo: z.boolean(),
    allRightsConfirmed: z.boolean(),
    items: z.array(mediaIntakeItemSchema).max(40),
    warnings: z.array(z.string().max(320)).max(12),
    suggestedPrompts: z.array(z.string().max(160)).max(6).optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type MediaIntakePayload = z.infer<typeof mediaIntakePayloadSchema>;

export const footageSegmentItemSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    mediaId: z.string().trim().min(1).max(120),
    assetId: z.string().trim().min(1).max(120),
    segmentIndex: z.number().int().min(0),
    startSec: z.number().min(0).max(36000),
    endSec: z.number().min(0).max(36000),
    durationSec: z.number().min(0).max(36000),
    segmentKind: z.string().trim().min(1).max(40),
    cameraFraming: z.string().trim().min(1).max(60),
    visualSummary: z.string().max(240),
    confidence: z.number().min(0).max(1),
    qualityScore: z.number().min(0).max(1),
    energyScore: z.number().min(0).max(1),
    isBestTake: z.boolean(),
    tags: z.array(z.string().max(48)).max(12),
    thumbnailUrl: z.string().max(320).nullable().optional(),
  })
  .strict();

export const footageAssetAnalysisSchema = z
  .object({
    mediaId: z.string().trim().min(1).max(120),
    assetId: z.string().trim().min(1).max(120),
    originalName: z.string().trim().min(1).max(200),
    mediaRole: z.string().trim().min(1).max(40),
    inspectionStatus: z.enum(['pending', 'inspecting', 'ready', 'failed']),
    durationSec: z.number().min(0).max(36000).nullable().optional(),
    width: z.number().int().min(0).max(8000).nullable().optional(),
    height: z.number().int().min(0).max(8000).nullable().optional(),
    fps: z.number().min(0).max(240).nullable().optional(),
    videoCodec: z.string().max(48).nullable().optional(),
    audioCodec: z.string().max(48).nullable().optional(),
    pixelFormat: z.string().max(48).nullable().optional(),
    sampleRate: z.number().int().min(0).max(384000).nullable().optional(),
    channels: z.number().int().min(0).max(32).nullable().optional(),
    cameraType: z.string().max(80).nullable().optional(),
    lightingQuality: z.string().max(60).nullable().optional(),
    audioQuality: z.string().max(60).nullable().optional(),
    stabilityScore: z.number().min(0).max(1).nullable().optional(),
    sharpnessScore: z.number().min(0).max(1).nullable().optional(),
    integratedLufs: z.number().min(-90).max(20).nullable().optional(),
    truePeakDbtp: z.number().min(-90).max(20).nullable().optional(),
    silenceCount: z.number().int().min(0),
    freezeCount: z.number().int().min(0),
    blackFrameCount: z.number().int().min(0),
    clippingDetected: z.boolean(),
    subjectSummary: z.string().max(240).nullable().optional(),
    thumbnailUrls: z.array(z.string().max(320)).max(6),
    transcriptStatus: z.enum(['ready', 'blocked', 'pending']),
    transcriptProvider: z.string().max(60).nullable().optional(),
    transcriptBlockedReason: z.string().max(300).nullable().optional(),
    transcriptExcerpt: z.string().max(500).nullable().optional(),
    segments: z.array(footageSegmentItemSchema).max(20),
  })
  .strict();

export const footageAnalysisPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    inspectedAssetsCount: z.number().int().min(0),
    totalAssetsCount: z.number().int().min(0),
    totalSegmentsCount: z.number().int().min(0),
    transcriptsReadyCount: z.number().int().min(0),
    transcriptsBlockedCount: z.number().int().min(0),
    assets: z.array(footageAssetAnalysisSchema).max(24),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type FootageAnalysisPayload = z.infer<typeof footageAnalysisPayloadSchema>;

export const mediaSearchMatchSchema = z
  .object({
    mediaId: z.string().trim().min(1).max(120),
    assetId: z.string().trim().min(1).max(120),
    segmentId: z.string().max(120).nullable().optional(),
    originalName: z.string().trim().min(1).max(200),
    mediaRole: z.string().max(40).nullable().optional(),
    startSec: z.number().min(0).max(36000),
    endSec: z.number().min(0).max(36000),
    matchReason: z.string().max(280),
    score: z.number().min(0).max(10),
    matchSource: z.enum(['visual_segment', 'transcript', 'combined']),
    isBestTake: z.boolean(),
    cameraFraming: z.string().max(60).nullable().optional(),
    qualityScore: z.number().min(0).max(1).nullable().optional(),
    thumbnailUrl: z.string().max(320).nullable().optional(),
  })
  .strict();

export const mediaSearchPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    query: z.string().max(240),
    mediaRoleFilter: z.string().max(40).nullable().optional(),
    minQuality: z.number().min(0).max(1).nullable().optional(),
    bestOnly: z.boolean().optional(),
    totalIndexedSegments: z.number().int().min(0),
    totalIndexedTranscripts: z.number().int().min(0),
    matches: z.array(mediaSearchMatchSchema).max(24),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type MediaSearchPayload = z.infer<typeof mediaSearchPayloadSchema>;

export const editStyleRecipePayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    activeStyleId: z.string().max(120).nullable(),
    referenceAssets: z
      .array(
        z
          .object({
            mediaId: z.string().trim().min(1).max(120),
            assetId: z.string().trim().min(1).max(120),
            originalName: z.string().trim().min(1).max(200),
            mediaRole: z.string().max(40),
            rightsConfirmed: z.boolean(),
            durationSec: z.number().min(0).max(36000).nullable().optional(),
          })
          .strict(),
      )
      .max(20),
    activeRecipe: z
      .object({
        id: z.string().trim().min(1).max(120),
        name: z.string().trim().min(1).max(160),
        description: z.string().max(600),
        applicationMode: z.enum([
          'close_style_match',
          'enhanced_style',
          'original_interpretation',
          'custom_hybrid',
        ]),
        isArchived: z.boolean(),
        rightsConfirmed: z.boolean(),
        currentRevisionId: z.string().max(120).nullable(),
        approvedRevisionId: z.string().max(120).nullable(),
        revisionNumber: z.number().int().min(1),
        contentHash: z.string().max(128),
        confidenceScore: z.number().min(0).max(1),
        referenceRoles: z
          .array(z.object({ assetId: z.string().max(120), role: z.string().max(40) }).strict())
          .max(12),
        pacingRules: z
          .object({
            avgShotSec: z.number().min(0.1).max(120),
            cutsPerMin: z.number().min(0).max(600),
            tempo: z.string().max(60),
            silenceGapMaxSec: z.number().min(0).max(10),
            hookMaxSec: z.number().min(0.5).max(30),
          })
          .strict(),
        transitionRules: z
          .object({
            primary: z.string().max(40),
            crossfadeDurationSec: z.number().min(0).max(5),
            allowed: z.array(z.string().max(40)).max(8),
          })
          .strict(),
        colorGrade: z
          .object({
            palette: z.array(z.object({ hex: z.string().max(16), share: z.number().min(0).max(1) }).strict()).max(8),
            targetBrightness: z.number().min(0).max(1),
            targetContrast: z.number().min(0).max(1),
            saturationBoost: z.number().min(0).max(3),
          })
          .strict(),
        typographyCaption: z
          .object({
            placement: z.string().max(60),
            fontStyle: z.string().max(60),
            maxWordsPerLine: z.number().int().min(1).max(20),
            highlightAccent: z.boolean(),
          })
          .strict(),
        audioMixRules: z
          .object({
            targetLufs: z.number().min(-60).max(0),
            maxTruePeakDbtp: z.number().min(-30).max(0),
            duckingDb: z.number().min(-48).max(0),
            voicePriority: z.boolean(),
          })
          .strict(),
        brollFrequency: z
          .object({
            intervalSec: z.number().min(0.5).max(120),
            minCoverageRatio: z.number().min(0).max(1),
          })
          .strict(),
        sourceEvidence: z
          .array(
            z
              .object({
                assetId: z.string().max(120),
                filename: z.string().max(200),
                role: z.string().max(40),
                durationSec: z.number().min(0).max(36000),
                cutCount: z.number().int().min(0),
                avgShotSec: z.number().min(0).max(36000),
                cutsPerMin: z.number().min(0).max(600),
                sourceTimestamps: z.array(z.number().min(0).max(36000)).max(24).optional(),
              })
              .strict(),
          )
          .max(12),
        conflicts: z.array(z.string().max(320)).max(12),
        unsupportedCharacteristics: z.array(z.string().max(240)).max(12),
        copyrightNotice: z.string().max(320),
      })
      .strict()
      .nullable(),
    revisions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            revisionNumber: z.number().int().min(1),
            changeSummary: z.string().max(240),
            contentHash: z.string().max(128),
            confidenceScore: z.number().min(0).max(1),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(20),
    savedLibrary: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(160),
            applicationMode: z.string().max(40),
            isArchived: z.boolean(),
            currentRevisionId: z.string().max(120).nullable(),
            updatedAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(24),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditStyleRecipePayload = z.infer<typeof editStyleRecipePayloadSchema>;

export const editPlanCutDecisionSchema = z
  .object({
    kind: z.enum(['keep', 'trim_silence', 'pace_slice']),
    shotId: z.string().max(120).nullable().optional(),
    assetId: z.string().max(120),
    assetName: z.string().max(200).optional(),
    startSec: z.number().min(0).max(36000),
    endSec: z.number().min(0).max(36000),
    durationSec: z.number().min(0).max(36000),
    reason: z.string().max(300),
  })
  .strict();

export const editPlanBrollAlternativeSchema = z
  .object({
    assetId: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(200),
    score: z.number().min(0).max(10),
    reason: z.string().max(260),
    suggestedInSec: z.number().min(0).max(36000),
    suggestedOutSec: z.number().min(0).max(36000),
  })
  .strict();

export const editPlanBrollMatchSchema = z
  .object({
    shotId: z.string().trim().min(1).max(120),
    shotOrder: z.number().int().min(1),
    shotTitle: z.string().trim().min(1).max(200),
    targetInSec: z.number().min(0).max(36000),
    targetOutSec: z.number().min(0).max(36000),
    brollAssetId: z.string().max(120).nullable(),
    brollName: z.string().max(200).nullable(),
    brollInSec: z.number().min(0).max(36000),
    brollOutSec: z.number().min(0).max(36000),
    relevanceScore: z.number().min(0).max(10),
    reason: z.string().max(300),
    alternatives: z.array(editPlanBrollAlternativeSchema).max(6),
  })
  .strict();

export const editPlanPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    brief: z
      .object({
        id: z.string().trim().min(1).max(120),
        title: z.string().trim().min(1).max(160),
        editingGoal: z.string().max(2000),
        targetPlatform: z.string().max(60),
        aspectRatio: z.string().max(16),
        targetDurationSec: z.number().min(2).max(600),
        captionStyle: z.string().max(80),
        colorDirection: z.string().max(80),
        audioDirection: z.string().max(80),
        styleRecipeId: z.string().max(120).nullable(),
        status: z.string().max(40),
        clarificationQuestions: z.array(z.string().max(320)).max(10),
      })
      .strict()
      .nullable(),
    activeStyleName: z.string().max(160).nullable().optional(),
    availableStyles: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(160),
          })
          .strict(),
      )
      .max(16),
    storyboardSummary: z
      .object({
        storyboardId: z.string().trim().min(1).max(120),
        revisionId: z.string().trim().min(1).max(120),
        revisionNumber: z.number().int().min(1),
        status: z.string().max(40),
        contentHash: z.string().max(128),
        sourceMode: z.string().max(40),
        aspectRatio: z.string().max(16),
        resolution: z.string().max(32),
        totalDurationSec: z.number().min(0).max(36000),
        shotsCount: z.number().int().min(0),
      })
      .strict()
      .nullable(),
    cutDecisions: z.array(editPlanCutDecisionSchema).max(36),
    brollMatches: z.array(editPlanBrollMatchSchema).max(24),
    brollAssets: z
      .array(
        z
          .object({
            assetId: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(200),
            mediaRole: z.string().max(40),
            durationSec: z.number().min(0).max(36000).nullable().optional(),
          })
          .strict(),
      )
      .max(24),
    audioPlan: z
      .object({
        voicePriority: z.boolean(),
        targetLufs: z.number().min(-60).max(0),
        maxTruePeakDbtp: z.number().min(-30).max(0),
        duckingDb: z.number().min(-48).max(0),
        voiceCount: z.number().int().min(0),
        musicCount: z.number().int().min(0),
        sfxCount: z.number().int().min(0),
        notes: z.array(z.string().max(260)).max(8),
      })
      .strict(),
    visualPlan: z
      .object({
        aspectRatio: z.string().max(16),
        colorDirection: z.string().max(80),
        captionStyle: z.string().max(80),
        avgShotSec: z.number().min(0.1).max(120),
        primaryTransition: z.string().max(40),
        paletteHexes: z.array(z.string().max(16)).max(8),
      })
      .strict(),
    missingFootage: z.array(z.string().max(320)).max(12),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditPlanPayload = z.infer<typeof editPlanPayloadSchema>;

export const editStoryboardShotSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    order: z.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    assetId: z.string().trim().min(1).max(120),
    originalName: z.string().trim().min(1).max(200),
    mediaRole: z.string().max(40),
    inSec: z.number().min(0).max(36000),
    outSec: z.number().min(0.1).max(36000),
    timelineStartSec: z.number().min(0).max(36000),
    durationSec: z.number().min(0.1).max(36000),
    speedFactor: z.number().min(0.5).max(2.0),
    transition: z.enum(['cut', 'crossfade', 'slide', 'wipe']),
    cameraMotion: z.enum(['static', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right']),
    brollOverlayAssetId: z.string().max(120).nullable().optional(),
    brollOverlayName: z.string().max(200).nullable().optional(),
    brollInSec: z.number().min(0).max(36000).optional(),
    brollOutSec: z.number().min(0).max(36000).optional(),
    captionText: z.string().max(320),
    audioGainDb: z.number().min(-48).max(24),
    locked: z.boolean(),
    thumbnailUrl: z.string().max(320).nullable().optional(),
  })
  .strict();

export const editStoryboardSceneSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    order: z.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    durationSec: z.number().min(0).max(36000),
    locked: z.boolean(),
    notes: z.string().max(500),
    shots: z.array(editStoryboardShotSchema).max(40),
  })
  .strict();

export const editStoryboardSequenceSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    order: z.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    scenes: z.array(editStoryboardSceneSchema).max(20),
  })
  .strict();

export const editStoryboardPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    storyboardId: z.string().max(120).nullable(),
    currentRevisionId: z.string().max(120).nullable(),
    approvedRevisionId: z.string().max(120).nullable(),
    revisionNumber: z.number().int().min(1),
    status: z.enum(['draft', 'approved', 'needs_reapproval']),
    contentHash: z.string().max(128),
    sourceMode: z.enum(['native_project', 'flattened_video', 'multi_clip']),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']),
    resolution: z.string().max(32),
    fps: z.number().int().min(1).max(120),
    totalDurationSec: z.number().min(0).max(36000),
    shotsCount: z.number().int().min(0),
    lockedNodeIds: z.array(z.string().max(120)).max(60),
    sequences: z.array(editStoryboardSequenceSchema).max(8),
    revisions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            revisionNumber: z.number().int().min(1),
            editSource: z.string().max(40),
            changeSummary: z.string().max(240),
            contentHash: z.string().max(128),
            approvedAt: z.string().max(64).nullable().optional(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(20),
    mediaAssets: z
      .array(
        z
          .object({
            assetId: z.string().trim().min(1).max(120),
            mediaId: z.string().trim().min(1).max(120),
            originalName: z.string().trim().min(1).max(200),
            mediaRole: z.string().max(40),
            durationSec: z.number().min(0).max(36000).nullable().optional(),
            thumbnailUrl: z.string().max(320).nullable().optional(),
          })
          .strict(),
      )
      .max(30),
    latestApproval: z
      .object({
        id: z.string().trim().min(1).max(120),
        manifestId: z.string().trim().min(1).max(120),
        manifestHash: z.string().max(128),
        storyboardRevisionId: z.string().trim().min(1).max(120),
        storyboardHash: z.string().max(128),
        approvedByEmail: z.string().max(160),
        note: z.string().max(400),
        createdAt: z.string().max(64).optional(),
      })
      .strict()
      .nullable(),
    dagSummary: z
      .object({
        graphHash: z.string().max(128),
        nodesCount: z.number().int().min(0),
        status: z.string().max(40),
      })
      .strict()
      .nullable()
      .optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditStoryboardPayload = z.infer<typeof editStoryboardPayloadSchema>;

export const editExecutionPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    workerStatus: z
      .object({
        workerEnabled: z.boolean(),
        cloudConfigured: z.boolean(),
        ffmpegAvailable: z.boolean(),
        message: z.string().max(320),
      })
      .strict(),
    approvedManifest: z
      .object({
        manifestId: z.string().trim().min(1).max(120),
        approvalId: z.string().trim().min(1).max(120),
        manifestHash: z.string().max(128),
        storyboardHash: z.string().max(128),
        revisionNumber: z.number().int().min(1).nullable().optional(),
        aspectRatio: z.string().max(16),
        resolution: z.string().max(32),
        operationsCount: z.number().int().min(0),
        hasMusicStem: z.boolean(),
        hasVoiceoverStem: z.boolean(),
      })
      .strict()
      .nullable(),
    dagNodes: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            type: z.string().max(60),
            shotId: z.string().max(120).nullable().optional(),
            dependencyIds: z.array(z.string().max(120)).max(36).optional(),
            inputFingerprint: z.string().max(128),
            state: z.string().max(40),
            cacheHit: z.boolean().optional(),
          })
          .strict(),
      )
      .max(36),
    cacheSummary: z
      .object({
        totalCachedEntries: z.number().int().min(0),
        warmDagNodesCount: z.number().int().min(0),
        shotsCachedCount: z.number().int().min(0),
        composeCached: z.boolean(),
        audioCached: z.boolean(),
        estimatedSavingsPct: z.number().min(0).max(100),
      })
      .strict()
      .optional(),
    jobs: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            jobKind: z.string().max(40),
            status: z.string().max(40),
            progressPct: z.number().min(0).max(100),
            currentStage: z.string().max(60),
            repairAttempts: z.number().int().min(0),
            cachedNodesCount: z.number().int().min(0),
            processedNodesCount: z.number().int().min(0),
            outputDurationSec: z.number().min(0).max(36000).nullable().optional(),
            downloadUrl: z.string().max(500).nullable().optional(),
            errorMessage: z.string().max(400).nullable().optional(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(10),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditExecutionPayload = z.infer<typeof editExecutionPayloadSchema>;

export const editQaPreviewPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    latestJob: z
      .object({
        id: z.string().trim().min(1).max(120),
        jobKind: z.string().max(40),
        status: z.string().max(40),
        isVerifiedDraft: z.boolean(),
        isDiagnosticPreviewOnly: z.boolean(),
        qaPassed: z.boolean(),
        verdictState: z.enum(['PASS', 'PASS_WITH_WARNINGS', 'NEEDS_REVIEW', 'FAIL', 'BLOCKED']),
        repairAttempts: z.number().int().min(0),
        progressPct: z.number().min(0).max(100),
        currentStage: z.string().max(60),
        outputDurationSec: z.number().min(0).max(36000).nullable().optional(),
        outputChecksum: z.string().max(128).nullable().optional(),
        downloadUrl: z.string().max(500).nullable().optional(),
        errorMessage: z.string().max(400).nullable().optional(),
        userAccepted: z.boolean(),
        acceptedAt: z.string().max(64).nullable().optional(),
        acceptedNote: z.string().max(400).nullable().optional(),
        createdAt: z.string().max(64).optional(),
      })
      .strict()
      .nullable(),
    technicalQa: z
      .object({
        pass: z.boolean(),
        durationSec: z.number().min(0).max(36000).nullable().optional(),
        width: z.number().int().min(0).max(8000).nullable().optional(),
        height: z.number().int().min(0).max(8000).nullable().optional(),
        videoCodec: z.string().max(48).nullable().optional(),
        audioCodec: z.string().max(48).nullable().optional(),
        integratedLoudness: z.number().min(-90).max(20).nullable().optional(),
        truePeak: z.number().min(-90).max(20).nullable().optional(),
        freezeCount: z.number().int().min(0),
        blackCount: z.number().int().min(0),
        longSilenceCount: z.number().int().min(0),
        checks: z
          .array(
            z
              .object({
                key: z.string().max(60),
                label: z.string().max(140),
                pass: z.boolean(),
                detail: z.string().max(240),
              })
              .strict(),
          )
          .max(16),
        failures: z.array(z.string().max(320)).max(12),
      })
      .strict()
      .nullable(),
    editorialQa: z
      .object({
        passed: z.boolean(),
        verdictState: z.enum(['PASS', 'PASS_WITH_WARNINGS', 'NEEDS_REVIEW', 'FAIL', 'BLOCKED']),
        checks: z
          .array(
            z
              .object({
                name: z.string().max(80),
                pass: z.boolean(),
                detail: z.string().max(260),
              })
              .strict(),
          )
          .max(16),
        warnings: z.array(z.string().max(320)).max(12),
        repairSuggestion: z.string().max(320).nullable().optional(),
      })
      .strict()
      .nullable(),
    diagnosticVsVerifiedNote: z.string().max(360),
    sceneMarkers: z
      .array(
        z
          .object({
            shotId: z.string().trim().min(1).max(120),
            order: z.number().int().min(1),
            title: z.string().trim().min(1).max(200),
            startSec: z.number().min(0).max(36000),
            endSec: z.number().min(0).max(36000),
          })
          .strict(),
      )
      .max(40),
    originalSources: z
      .array(
        z
          .object({
            assetId: z.string().trim().min(1).max(120),
            originalName: z.string().trim().min(1).max(200),
            mediaRole: z.string().max(40),
            streamUrl: z.string().max(500),
          })
          .strict(),
      )
      .max(12),
    manifestInfo: z
      .object({
        manifestId: z.string().trim().min(1).max(120),
        approvalId: z.string().max(120).nullable(),
        manifestHash: z.string().max(128),
        revisionNumber: z.number().int().min(1).nullable().optional(),
        storyboardHash: z.string().max(128),
        aspectRatio: z.string().max(16),
        resolution: z.string().max(32),
      })
      .strict()
      .nullable(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditQaPreviewPayload = z.infer<typeof editQaPreviewPayloadSchema>;

export const editTimelineProposalsPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    timeline: z
      .object({
        id: z.string().trim().min(1).max(120),
        aspectRatio: z.string().max(16),
        resolution: z.string().max(32),
        fps: z.number().int().min(1).max(120),
        totalDurationSec: z.number().min(0).max(36000),
        currentRevisionId: z.string().max(120).nullable().optional(),
        revisionNumber: z.number().int().min(1),
        tracks: z
          .array(
            z
              .object({
                id: z.string().trim().min(1).max(80),
                kind: z.string().max(40),
                label: z.string().max(120),
              })
              .strict(),
          )
          .max(12),
        clips: z
          .array(
            z
              .object({
                clipId: z.string().trim().min(1).max(120),
                shotId: z.string().max(120).nullable().optional(),
                sceneId: z.string().max(120).nullable().optional(),
                title: z.string().trim().min(1).max(200),
                assetId: z.string().max(120),
                mediaRole: z.string().max(40),
                inSec: z.number().min(0).max(36000),
                outSec: z.number().min(0).max(36000),
                timelineStartSec: z.number().min(0).max(36000),
                timelineEndSec: z.number().min(0).max(36000),
                speedFactor: z.number().min(0.5).max(2.0),
                transition: z.enum(['cut', 'crossfade', 'slide', 'wipe']),
                cameraMotion: z.enum(['static', 'zoom_in', 'zoom_out', 'pan_left', 'pan_right']),
                audioGainDb: z.number().min(-48).max(24),
                brollOverlayAssetId: z.string().max(120).nullable().optional(),
                captionText: z.string().max(320),
                locked: z.boolean(),
              })
              .strict(),
          )
          .max(60),
      })
      .strict()
      .nullable(),
    activeSelection: z
      .object({
        clipIds: z.array(z.string().max(120)).max(40).optional(),
        sceneIds: z.array(z.string().max(120)).max(20).optional(),
        trackIds: z.array(z.string().max(80)).max(12).optional(),
        timeRangeSec: z
          .object({
            start: z.number().min(0).max(36000),
            end: z.number().min(0).max(36000),
          })
          .strict()
          .nullable()
          .optional(),
        sourceLabel: z.string().max(160).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    proposals: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            status: z.enum(['proposed', 'pending', 'applied', 'rejected', 'superseded', 'reverted']),
            instruction: z.string().max(600),
            summary: z.string().max(400),
            selectionSummary: z.string().max(240).nullable().optional(),
            operationsCount: z.number().int().min(0),
            affectedNodeIds: z.array(z.string().max(120)).max(40),
            preservedNodeIds: z.array(z.string().max(120)).max(60),
            targetClipIds: z.array(z.string().max(120)).max(40),
            warnings: z.array(z.string().max(280)).max(8).optional(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(20),
    revisions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            revisionNumber: z.number().int().min(1),
            editSource: z.string().max(40),
            changeSummary: z.string().max(240),
            parentRevisionId: z.string().max(120).nullable().optional(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(20),
    canUndo: z.boolean(),
    canRedo: z.boolean(),
    workerEnabled: z.boolean(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditTimelineProposalsPayload = z.infer<typeof editTimelineProposalsPayloadSchema>;

export const editIntelligencePayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    takeGroups: z
      .array(
        z
          .object({
            groupId: z.string().trim().min(1).max(80),
            topicLabel: z.string().max(180),
            recommendedSegmentId: z.string().trim().min(1).max(120),
            takes: z
              .array(
                z
                  .object({
                    segmentId: z.string().trim().min(1).max(120),
                    assetId: z.string().max(120),
                    mediaName: z.string().max(200),
                    startSec: z.number().min(0).max(36000),
                    endSec: z.number().min(0).max(36000),
                    durationSec: z.number().min(0).max(36000),
                    score: z.number().min(0).max(1),
                    clarityScore: z.number().min(0).max(1),
                    spokenCompleteness: z.number().min(0).max(1),
                    fillerCount: z.number().int().min(0),
                    isCurrentBestTake: z.boolean(),
                    transcriptSnippet: z.string().max(220),
                    reason: z.string().max(240),
                  })
                  .strict(),
              )
              .max(12),
          })
          .strict(),
      )
      .max(8),
    unusedRecommendations: z
      .array(
        z
          .object({
            segmentId: z.string().trim().min(1).max(120),
            assetId: z.string().max(120),
            mediaName: z.string().max(200),
            mediaRole: z.string().max(40),
            startSec: z.number().min(0).max(36000),
            endSec: z.number().min(0).max(36000),
            durationSec: z.number().min(0).max(36000),
            score: z.number().min(0).max(1),
            suggestedRole: z.enum(['b_roll_cutaway', 'hook_replacement', 'strong_statement']),
            summary: z.string().max(220),
            reason: z.string().max(260),
          })
          .strict(),
      )
      .max(10),
    pacingIssues: z
      .array(
        z
          .object({
            shotId: z.string().max(120).nullable(),
            kind: z.enum(['long_static_shot', 'choppy_cuts', 'repeated_composition', 'weak_opening']),
            severity: z.enum(['info', 'warning']),
            message: z.string().max(260),
            recommendation: z.string().max(260),
          })
          .strict(),
      )
      .max(12),
    beatAnalysis: z
      .object({
        available: z.boolean(),
        bpm: z.number().min(40).max(240).nullable(),
        confidence: z.number().min(0).max(1),
        beatsSec: z.array(z.number().min(0).max(36000)).max(120),
        sourceAssetId: z.string().max(120).nullable().optional(),
        sourceName: z.string().max(200).nullable().optional(),
        reason: z.string().max(240).optional(),
      })
      .strict(),
    shortsCandidates: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            rank: z.number().int().min(1),
            title: z.string().max(200),
            assetId: z.string().max(120),
            inSec: z.number().min(0).max(36000),
            outSec: z.number().min(0).max(36000),
            durationSec: z.number().min(0).max(36000),
            aspectRatio: z.string().max(16),
            score: z.number().min(0).max(1),
            reason: z.string().max(260),
          })
          .strict(),
      )
      .max(8),
    activeReframeMode: z.enum(['letterbox', 'smart_crop_center', 'subject_left', 'subject_right']),
    activeEffectPreset: z.enum(['none', 'cinematic_warm', 'cool_contrast', 'soft_glow', 'film_grain']),
    hasStoryboard: z.boolean(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditIntelligencePayload = z.infer<typeof editIntelligencePayloadSchema>;

export const editExportsPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    readiness: z
      .object({
        readyForProductionExport: z.boolean(),
        tenantIsolationVerified: z.boolean(),
        rightsConfirmedAll: z.boolean(),
        approvedManifestActive: z.boolean(),
        verifiedDraftReady: z.boolean(),
        workerConfigured: z.boolean(),
        ffmpegAvailable: z.boolean(),
        staleJobsCount: z.number().int().min(0),
        failedJobsCount: z.number().int().min(0),
        completedExportsCount: z.number().int().min(0),
        blockers: z.array(z.string().max(260)).max(12),
        warnings: z.array(z.string().max(260)).max(12),
      })
      .strict(),
    latestFailedJobId: z.string().max(120).nullable().optional(),
    latestActiveJobId: z.string().max(120).nullable().optional(),
    platforms: z
      .array(
        z
          .object({
            platform: z.enum([
              'youtube',
              'youtube_shorts',
              'instagram_reels',
              'tiktok',
              'facebook',
              'linkedin',
              'pinterest',
              'snapchat',
              'x',
            ]),
            configVersion: z.string().max(32),
            aspectRatio: z.string().max(16),
            resolution: z.string().max(32),
            maxDurationSec: z.number().int().min(1),
            cropStrategy: z.enum(['smart_center', 'scale_pad']),
            safeZoneLabel: z.string().max(120),
          })
          .strict(),
      )
      .max(12),
    exports: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            platform: z.string().max(40),
            configVersion: z.string().max(32),
            aspectRatio: z.string().max(16),
            resolution: z.string().max(32),
            cropStrategy: z.string().max(32),
            status: z.string().max(40),
            outputChecksum: z.string().max(128).nullable().optional(),
            downloadUrl: z.string().max(500).nullable().optional(),
            errorMessage: z.string().max(360).nullable().optional(),
            qaPassed: z.boolean(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(30),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type EditExportsPayload = z.infer<typeof editExportsPayloadSchema>;

export const createProgressTrackerPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    projectTitle: z.string().trim().min(1).max(160),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).default('9:16'),
    currentStage: z.string().trim().min(1).max(80),
    overallPct: z.number().min(0).max(100),
    activeBrand: z
      .object({
        id: z.string().trim().min(1).max(120),
        name: z.string().trim().min(1).max(160),
        niche: z.string().max(160).nullable().optional(),
        status: z.string().max(40),
      })
      .strict()
      .nullable()
      .optional(),
    campaignsCount: z.number().int().min(0),
    ideasCount: z.number().int().min(0),
    activeScript: z
      .object({
        id: z.string().trim().min(1).max(120),
        title: z.string().max(200),
        actualWords: z.number().int().min(0),
        targetWords: z.number().int().min(0),
        revisionId: z.string().max(120).nullable().optional(),
        revisionNumber: z.number().int().min(1).optional(),
        qaStatus: z.string().max(40).optional(),
        approved: z.boolean(),
      })
      .strict()
      .nullable()
      .optional(),
    activeVoiceover: z
      .object({
        id: z.string().trim().min(1).max(120),
        status: z.string().max(40),
        durationSec: z.number().min(0).max(36000).nullable().optional(),
        voiceId: z.string().max(120).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    activeStoryboard: z
      .object({
        id: z.string().trim().min(1).max(120),
        status: z.string().max(40),
        scenesCount: z.number().int().min(0),
        revisionNumber: z.number().int().min(1).optional(),
      })
      .strict()
      .nullable()
      .optional(),
    productionPlan: z
      .object({
        planId: z.string().max(120).nullable().optional(),
        revisionId: z.string().max(120).nullable().optional(),
        revisionNumber: z.number().int().min(1).optional(),
        approved: z.boolean(),
        planHash: z.string().max(128).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    latestRender: z
      .object({
        jobId: z.string().trim().min(1).max(120),
        status: z.string().max(40),
        progress: z.number().min(0).max(100),
        stage: z.string().max(120).nullable().optional(),
        outputAssetId: z.string().max(120).nullable().optional(),
      })
      .strict()
      .nullable()
      .optional(),
    exportsCount: z.number().int().min(0),
    quotaAndEstimate: z
      .object({
        isEstimate: z.boolean(),
        billingCommercialConfigured: z.boolean(),
        availableCredits: z.number().int().min(0),
        reservedCredits: z.number().int().min(0),
        aiTokensUsedToday: z.number().int().min(0),
        aiDailyTokenLimit: z.number().int().min(1),
        ttsCharsUsedToday: z.number().int().min(0),
        ttsDailyCharLimit: z.number().int().min(1),
        storageBytesUsed: z.number().int().min(0),
        storageQuotaBytes: z.number().int().min(1),
        activeRenders: z.number().int().min(0),
        maxConcurrentRenders: z.number().int().min(1),
        note: z.string().max(240),
      })
      .strict()
      .optional(),
    steps: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(80),
            label: z.string().trim().min(1).max(120),
            status: z.enum(['completed', 'active', 'pending', 'blocked']),
            detail: z.string().max(220).optional(),
            action: generativeActionSchema.optional(),
          })
          .strict(),
      )
      .max(10),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateProgressTrackerPayload = z.infer<typeof createProgressTrackerPayloadSchema>;

export const createComposerProposalPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    projectTitle: z.string().trim().min(1).max(160),
    runId: z.string().trim().min(1).max(120),
    intents: z.array(z.string().max(80)).max(12),
    summary: z.string().max(400),
    clarifyingQuestions: z.array(z.string().max(320)).max(6).optional(),
    suggestedFollowups: z.array(z.string().max(160)).max(6).optional(),
    unconfirmedRightsAssets: z
      .array(
        z
          .object({
            assetId: z.string().trim().min(1).max(120),
            name: z.string().max(200),
            kind: z.string().max(60),
            category: z.string().max(60),
          })
          .strict(),
      )
      .max(10)
      .optional(),
    proposals: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            intent: z.string().max(80),
            title: z.string().max(200),
            description: z.string().max(360),
            endpoint: z.string().max(260),
            method: z.enum(['POST', 'PATCH', 'GET']),
            requiresConfirmation: z.boolean(),
            estimatedCreditCost: z.number().min(0).max(10000),
            willChange: z.array(z.string().max(220)).max(6),
            willRemainUnchanged: z.array(z.string().max(220)).max(6),
            requiresApprovalAfter: z.boolean(),
            status: z.enum(['ready', 'executed']),
            actionId: z.enum(ALLOWED_ARTIFACT_ACTION_IDS).optional(),
            actionParams: z.record(z.string().max(64), primitiveParamSchema).optional(),
          })
          .strict(),
      )
      .max(8),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateComposerProposalPayload = z.infer<typeof createComposerProposalPayloadSchema>;

export const createBrandIntelligencePayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    brandProfile: z
      .object({
        id: z.string().trim().min(1).max(120),
        name: z.string().trim().min(1).max(160),
        industry: z.string().max(120),
        niche: z.string().max(120),
        customNiche: z.string().max(120),
        status: z.string().max(40),
        currentRevisionId: z.string().max(120).nullable().optional(),
        approvedRevisionId: z.string().max(120).nullable().optional(),
      })
      .strict()
      .nullable(),
    suggestedNiches: z.array(z.string().max(120)).max(20),
    activeRevision: z
      .object({
        id: z.string().trim().min(1).max(120),
        revisionNumber: z.number().int().min(1),
        contentHash: z.string().max(128),
        createdByKind: z.string().max(40),
        summary: z.string().max(260),
        approvedAt: z.string().max(64).nullable().optional(),
        approvedBy: z.string().max(160).nullable().optional(),
        sections: z
          .object({
            identity: z.record(z.string(), z.unknown()),
            audience: z.record(z.string(), z.unknown()),
            writingIdentity: z.record(z.string(), z.unknown()),
            visualIdentity: z.record(z.string(), z.unknown()),
            contentStrategy: z.record(z.string(), z.unknown()),
            businessInfo: z.record(z.string(), z.unknown()),
          })
          .strict(),
      })
      .strict()
      .nullable()
      .optional(),
    evidence: z
      .array(
        z
          .object({
            field: z.string().max(120),
            valueText: z.string().max(320),
            sourceRef: z.string().max(160),
            sourceLocation: z.string().max(240),
            extractedAt: z.string().max(64),
            evidenceStatus: z.string().max(40),
            verifiedByUser: z.boolean(),
            version: z.number().int().min(1),
          })
          .strict(),
      )
      .max(40),
    sources: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            category: z.string().max(60),
            title: z.string().max(200),
            sourceUrl: z.string().max(500).nullable().optional(),
            extractionStatus: z.string().max(40),
            extractedPreview: z.string().max(320).optional(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(25),
    revisions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            revisionNumber: z.number().int().min(1),
            createdByKind: z.string().max(40),
            summary: z.string().max(260),
            contentHash: z.string().max(128),
            approvedAt: z.string().max(64).nullable().optional(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(15),
    diffEntries: z
      .array(
        z
          .object({
            field: z.string().max(120),
            before: z.string().max(260).nullable(),
            after: z.string().max(260).nullable(),
            kind: z.enum(['added', 'changed', 'removed']),
          })
          .strict(),
      )
      .max(25),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateBrandIntelligencePayload = z.infer<typeof createBrandIntelligencePayloadSchema>;

export const createResearchHubPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    latestRun: z
      .object({
        id: z.string().trim().min(1).max(120),
        query: z.string().max(300),
        niche: z.string().max(160).optional(),
        platform: z.string().max(60).optional(),
        country: z.string().max(40).optional(),
        language: z.string().max(24).optional(),
        dateWindow: z.string().max(24).optional(),
        status: z.string().max(40),
        sourcesConsulted: z.array(z.string().max(160)).max(12),
        limitations: z.array(z.string().max(260)).max(10),
        createdAt: z.string().max(64).optional(),
      })
      .strict()
      .nullable()
      .optional(),
    ideas: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            rankOrder: z.number().int().min(1),
            title: z.string().trim().min(1).max(200),
            topicDescription: z.string().max(420),
            originalAngle: z.string().max(320),
            suggestedHook: z.string().max(280),
            recommendedFormat: z.string().max(40),
            trendCategory: z.enum([
              'trending_now',
              'emerging_opportunity',
              'breakout_content',
              'evergreen_demand',
              'original_ai_idea',
            ]),
            overallScore: z.number().min(0).max(10),
            scoreBreakdown: z.object({
              nicheRelevance: z.number().min(0).max(1),
              audienceDemand: z.number().min(0).max(1),
              trendFreshness: z.number().min(0).max(1),
              platformSuitability: z.number().min(0).max(1),
              contentGap: z.number().min(0).max(1),
              originality: z.number().min(0).max(1),
              brandFit: z.number().min(0).max(1),
              rationale: z.string().max(280),
            }),
            evidenceRefs: z.array(z.string().max(400)).max(6),
            sourceDates: z.array(z.string().max(64)).max(6),
            countryRegion: z.string().max(40),
            estimatedDurationSec: z.number().int().min(10).max(3600),
            calendarDate: z.string().max(32).nullable().optional(),
            status: z.enum([
              'DISCOVERED',
              'SAVED',
              'SELECTED',
              'IN_PRODUCTION',
              'PUBLISHED',
              'REJECTED',
              'ARCHIVED',
            ]),
            duplicateSimilarity: z.number().min(0).max(1).optional(),
          })
          .strict(),
      )
      .max(25),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateResearchHubPayload = z.infer<typeof createResearchHubPayloadSchema>;

export const createCampaignBriefPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    campaigns: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            title: z.string().trim().min(1).max(160),
            objective: z.string().max(600),
            niche: z.string().max(120),
            targetAudience: z.string().max(300),
            primaryPlatform: z.string().max(60),
            aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']),
            language: z.string().max(24),
            writingDirection: z.string().max(400),
            visualDirection: z.string().max(400),
            durationTargetSec: z.number().int().min(10).max(3600),
            status: z.enum(['draft', 'active', 'completed', 'archived']),
            brandProfileId: z.string().max(120).nullable().optional(),
            selectedIdeaId: z.string().max(120).nullable().optional(),
            updatedAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(15),
    activeBrandId: z.string().max(120).nullable().optional(),
    selectedIdeaId: z.string().max(120).nullable().optional(),
    selectedIdeaTitle: z.string().max(200).nullable().optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateCampaignBriefPayload = z.infer<typeof createCampaignBriefPayloadSchema>;

export const createWritingStylePayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    catalog: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(64),
            name: z.string().trim().min(1).max(120),
            explanation: z.string().max(320),
            exampleHook: z.string().max(260),
            toneDescription: z.string().max(160),
            suitableVideoTypes: z.array(z.string().max(48)).max(6),
            narrativeTraits: z.array(z.string().max(80)).max(6),
          })
          .strict(),
      )
      .max(20),
    durationPresets: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(24),
            label: z.string().trim().min(1).max(48),
            seconds: z.number().int().min(5).max(7200),
            category: z.enum(['short', 'medium', 'long']),
          })
          .strict(),
      )
      .max(16),
    profiles: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(140),
            baseStyle: z.string().max(64),
            isHybrid: z.boolean(),
            hybridComponents: z.array(z.string().max(64)).max(6),
            toneDescription: z.string().max(200),
            customDirection: z.string().max(600),
            analysisSummary: z
              .object({
                hookStructure: z.string().max(200).optional(),
                sentenceLengthProfile: z.string().max(160).optional(),
                pacing: z.string().max(48).optional(),
                copyrightNotice: z.string().max(220).optional(),
                qaWarnings: z.array(z.string().max(220)).max(6).optional(),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(15),
    calibration: z
      .object({
        language: z.string().max(24),
        expectedWpm: z.number().min(60).max(240),
        targetWordCount: z.number().int().min(10).max(30000),
        targetDurationSec: z.number().int().min(5).max(7200),
        estimatedMinutes: z.number().min(0).max(180),
        disclaimer: z.string().max(240),
        measuredAudioSec: z.number().min(0).max(7200).nullable().optional(),
      })
      .strict(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateWritingStylePayload = z.infer<typeof createWritingStylePayloadSchema>;

export const createScriptStudioPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    script: z
      .object({
        id: z.string().trim().min(1).max(120),
        title: z.string().trim().min(1).max(180),
        language: z.string().max(24),
        version: z.number().int().min(1),
        targetCount: z.number().int().min(10).max(30000),
        actualCount: z.number().int().min(0).max(30000),
      })
      .strict()
      .nullable(),
    activeRevision: z
      .object({
        id: z.string().trim().min(1).max(120),
        revisionNumber: z.number().int().min(1),
        writingStyleId: z.string().max(120).nullable().optional(),
        targetDurationSec: z.number().int().min(5).max(7200),
        expectedWpm: z.number().min(60).max(240),
        targetWordCount: z.number().int().min(10).max(30000),
        actualWordCount: z.number().int().min(0).max(30000),
        estimatedDurationSec: z.number().min(0).max(7200),
        qaStatus: z.enum(['PASS', 'WARNING', 'NEEDS_REVISION', 'BLOCKED']),
        contentHash: z.string().max(128),
        isApproved: z.boolean(),
        editSource: z.string().max(40),
        editSummary: z.string().max(260),
        lockedSegmentIds: z.array(z.string().max(120)).max(30),
        segments: z
          .array(
            z
              .object({
                id: z.string().trim().min(1).max(120),
                order: z.number().int().min(1),
                type: z.string().max(48),
                text: z.string().max(4000),
                wordCount: z.number().int().min(0),
                estimatedDurationSec: z.number().min(0).max(3600),
                writingDirection: z.string().max(220),
                deliverySuggestion: z.string().max(64),
                sourceRefs: z.array(z.string().max(400)).max(8),
                qaStatus: z.enum(['PASS', 'WARNING', 'NEEDS_REVISION', 'BLOCKED']),
                locked: z.boolean().optional(),
              })
              .strict(),
          )
          .max(30),
        qaChecks: z
          .array(
            z
              .object({
                dimension: z.enum(['hook', 'narrative', 'retention', 'factual', 'brand', 'speech']),
                status: z.enum(['PASS', 'WARNING', 'NEEDS_REVISION', 'BLOCKED']),
                score: z.number().min(0).max(100),
                findings: z.array(z.string().max(260)).max(6),
                suggestions: z.array(z.string().max(260)).max(6),
              })
              .strict(),
          )
          .max(8),
        calibrationNote: z.string().max(260),
      })
      .strict()
      .nullable()
      .optional(),
    revisions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            revisionNumber: z.number().int().min(1),
            actualWordCount: z.number().int().min(0),
            estimatedDurationSec: z.number().min(0),
            qaStatus: z.string().max(32),
            editSource: z.string().max(40),
            editSummary: z.string().max(200),
            isApproved: z.boolean(),
            createdAt: z.string().max(64).optional(),
          })
          .strict(),
      )
      .max(15),
    diffEntries: z
      .array(
        z
          .object({
            segmentId: z.string().max(120),
            type: z.string().max(48),
            kind: z.enum(['unchanged', 'changed', 'added', 'removed']),
            before: z.string().max(800),
            after: z.string().max(800),
            wordDelta: z.number().int(),
          })
          .strict(),
      )
      .max(25),
    measuredAudioSec: z.number().min(0).max(7200).nullable().optional(),
    storyboardInvalidated: z.boolean().optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateScriptStudioPayload = z.infer<typeof createScriptStudioPayloadSchema>;

const voiceModelCapabilitySchema = z
  .object({
    modelId: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(120),
    description: z.string().max(240),
    languages: z.array(z.string().max(24)).max(20),
    maxCharsPerRequest: z.number().int().min(100),
    supportsSpeed: z.boolean(),
    supportsStability: z.boolean(),
    supportsSimilarity: z.boolean(),
    supportsStyle: z.boolean(),
    supportsSpeakerBoost: z.boolean(),
    supportsPronunciationDict: z.boolean(),
    supportsPauseTags: z.boolean(),
    supportsAudioTags: z.boolean(),
    supportsParagraphDelivery: z.boolean(),
    supportsSentenceDelivery: z.boolean(),
  })
  .strict();

export const createVoiceoverStudioPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120).nullable().optional(),
    configured: z.boolean(),
    configMessage: z.string().max(320).nullable().optional(),
    scriptApproved: z.boolean(),
    activeScriptId: z.string().max(120).nullable().optional(),
    activeScriptRevisionId: z.string().max(120).nullable().optional(),
    activeScriptTitle: z.string().max(180).nullable().optional(),
    activeScriptSampleText: z.string().max(300),
    activeScriptWordCount: z.number().int().min(0).max(30000),
    models: z.array(voiceModelCapabilitySchema).max(10),
    voices: z
      .array(
        z
          .object({
            voiceId: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(120),
            language: z.string().max(40),
            accent: z.string().max(60),
            presentation: z.string().max(80),
            age: z.string().max(40),
            useCase: z.string().max(60),
            category: z.string().max(40),
            description: z.string().max(200),
            previewUrl: z.string().max(400).nullable(),
            cloningPermitted: z.boolean(),
          })
          .strict(),
      )
      .max(40),
    uploadedAssets: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            originalName: z.string().max(200),
            durationSec: z.number().min(0).max(7200).nullable(),
            sizeBytes: z.number().int().min(0),
          })
          .strict(),
      )
      .max(25),
    lastAudition: z
      .object({
        voiceId: z.string().max(120),
        audioUrl: z.string().max(400),
        measuredSampleSec: z.number().min(0).max(600),
        measuredWpm: z.number().min(0).max(500),
        calibratedScriptDurationSec: z.number().min(0).max(7200),
        note: z.string().max(260),
      })
      .strict()
      .nullable()
      .optional(),
    activeSession: z
      .object({
        id: z.string().trim().min(1).max(120),
        status: z.string().max(32),
        provider: z.string().max(32),
        voiceId: z.string().max(120),
        voiceName: z.string().max(120),
        modelId: z.string().max(80),
        globalDelivery: z.string().max(32),
        contentHash: z.string().max(128),
        qaStatus: z.enum(['PASS', 'WARNING', 'NEEDS_REVISION', 'BLOCKED']),
        measuredDurationSec: z.number().min(0).max(7200),
        combinedAssetId: z.string().max(120).nullable(),
        combinedAudioUrl: z.string().max(300).nullable(),
        approvedAt: z.string().max(64).nullable().optional(),
        cloningPermissionConfirmed: z.boolean(),
        settings: z
          .object({
            speed: z.number().finite().optional(),
            stability: z.number().finite().optional(),
            similarityBoost: z.number().finite().optional(),
            style: z.number().finite().optional(),
            speakerBoost: z.boolean().optional(),
          })
          .strict(),
        pronunciationDict: z
          .array(
            z
              .object({
                term: z.string().max(120),
                spokenAs: z.string().max(120),
              })
              .strict(),
          )
          .max(30),
        alignmentSource: z.string().max(48).optional(),
        qaWarnings: z.array(z.string().max(280)).max(20),
        segments: z
          .array(
            z
              .object({
                segmentId: z.string().trim().min(1).max(120),
                order: z.number().int().min(1),
                text: z.string().max(2500),
                delivery: z.string().max(32),
                deliveryInstruction: z.string().max(240).optional(),
                pauseAfterSec: z.number().min(0).max(4),
                estimatedDurationSec: z.number().min(0).max(3600),
                measuredDurationSec: z.number().min(0).max(3600),
                assetId: z.string().max(120).nullable(),
                audioUrl: z.string().max(300).nullable(),
                status: z.string().max(32),
                alignmentSource: z.string().max(48).optional(),
                wordTimings: z
                  .array(
                    z
                      .object({
                        word: z.string().max(80),
                        startSec: z.number().min(0),
                        endSec: z.number().min(0),
                        uncertain: z.boolean().optional(),
                        source: z.string().max(40).optional(),
                      })
                      .strict(),
                  )
                  .max(80),
                qaWarnings: z.array(z.string().max(240)).max(8),
              })
              .strict(),
          )
          .max(30),
        history: z
          .array(
            z
              .object({
                revisionNumber: z.number().int().min(1),
                createdAt: z.string().max(64),
                summary: z.string().max(200),
                contentHash: z.string().max(128),
                measuredDurationSec: z.number().min(0).max(7200),
                combinedAssetId: z.string().max(120).nullable().optional(),
              })
              .strict(),
          )
          .max(15),
      })
      .strict()
      .nullable()
      .optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateVoiceoverStudioPayload = z.infer<typeof createVoiceoverStudioPayloadSchema>;

export const createVisualProfilePayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    copyrightSafeguard: z.string().max(300),
    modes: z
      .array(
        z
          .object({
            id: z.enum(['faithful', 'enhanced_cinematic', 'original_framora']),
            label: z.string().max(120),
            description: z.string().max(300),
          })
          .strict(),
      )
      .max(6),
    profiles: z
      .array(
        z
          .object({
            id: z.string().max(120),
            name: z.string().max(160),
            applicationMode: z.enum(['faithful', 'enhanced_cinematic', 'original_framora']),
            description: z.string().max(600),
            palette: z.array(z.string().max(32)).max(10),
            shotDurationTargetSec: z.number().min(0.2).max(60),
            allowedMoves: z.array(z.string().max(48)).max(12),
            motionTempo: z.string().max(60),
            contrastProfile: z.string().max(80),
            lightingDirection: z.string().max(160),
            transitionPrimary: z.string().max(48),
            transitionDurationSec: z.number().min(0).max(5),
            typographyPosition: z.string().max(48),
            typographyFontStyle: z.string().max(60),
            soundMood: z.string().max(160),
            targetLufs: z.number().min(-40).max(0),
            estimatedBpm: z.number().min(30).max(300).nullable(),
            qaStatus: z.enum(['PASS', 'WARNING', 'BLOCKED', 'NEEDS_REVISION']),
            confidence: z.number().min(0).max(1),
            rightsConfirmed: z.boolean(),
            isApproved: z.boolean(),
            contentHash: z.string().max(128),
            version: z.number().int().min(1),
            currentRevisionId: z.string().max(120).nullable(),
            approvedRevisionId: z.string().max(120).nullable(),
            sourceReStyleId: z.string().max(120).nullable(),
            unresolvedQuestions: z
              .array(
                z
                  .object({
                    id: z.string().max(80),
                    domain: z.string().max(60),
                    question: z.string().max(300),
                    blocking: z.boolean(),
                    answer: z.string().max(300).nullable().optional(),
                  })
                  .strict(),
              )
              .max(12),
            qaIssues: z.array(z.string().max(240)).max(16),
            inspectedFrames: z
              .array(
                z
                  .object({
                    assetId: z.string().max(120),
                    kind: z.string().max(32),
                    width: z.number().int().min(0).optional(),
                    height: z.number().int().min(0).optional(),
                    durationSec: z.number().min(0).optional(),
                    cutsPerMin: z.number().min(0).optional(),
                    contactSheetUrl: z.string().max(400).nullable().optional(),
                    motionStripUrl: z.string().max(400).nullable().optional(),
                  })
                  .strict(),
              )
              .max(20),
            revisions: z
              .array(
                z
                  .object({
                    id: z.string().max(120),
                    revisionNumber: z.number().int().min(1),
                    applicationMode: z.enum(['faithful', 'enhanced_cinematic', 'original_framora']),
                    editSource: z.string().max(40),
                    changeSummary: z.string().max(240),
                    contentHash: z.string().max(128),
                    approvedAt: z.string().max(64).nullable().optional(),
                    createdAt: z.string().max(64).optional(),
                  })
                  .strict(),
              )
              .max(20),
          })
          .strict(),
      )
      .max(12),
    reStyleCandidates: z
      .array(
        z
          .object({
            id: z.string().max(120),
            name: z.string().max(160),
            productionType: z.string().max(60).nullable().optional(),
            revisionNumber: z.number().int().min(1),
            contentHash: z.string().max(128),
          })
          .strict(),
      )
      .max(10),
    referenceAssets: z
      .array(
        z
          .object({
            id: z.string().max(120),
            originalName: z.string().max(200),
            kind: z.string().max(60),
            category: z.string().max(60),
            rightsConfirmed: z.boolean(),
          })
          .strict(),
      )
      .max(25),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateVisualProfilePayload = z.infer<typeof createVisualProfilePayloadSchema>;

export const createAssetLibraryPayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    categories: z.array(z.string().max(40)).max(16),
    categoryCounts: z.record(z.string().max(40), z.number().int().min(0)),
    assets: z
      .array(
        z
          .object({
            id: z.string().max(120),
            originalName: z.string().max(200),
            displayName: z.string().max(200),
            category: z.string().max(40),
            kind: z.string().max(60),
            detectedMime: z.string().max(120),
            sizeBytes: z.number().int().min(0),
            durationSec: z.number().min(0).nullable().optional(),
            width: z.number().int().min(0).nullable().optional(),
            height: z.number().int().min(0).nullable().optional(),
            checksum: z.string().max(128),
            licenseType: z.string().max(80),
            rightsHolder: z.string().max(160),
            rightsConfirmed: z.boolean(),
            archived: z.boolean(),
            version: z.number().int().min(1).optional(),
            replacesAssetId: z.string().max(120).nullable().optional(),
            replacedByAssetId: z.string().max(120).nullable().optional(),
            previewUrl: z.string().max(400),
            usageRefs: z.array(z.string().max(160)).max(20),
            dependentScenes: z.array(z.string().max(160)).max(20),
          })
          .strict(),
      )
      .max(40),
    characters: z
      .array(
        z
          .object({
            id: z.string().max(120),
            name: z.string().max(160),
            status: z.enum(['draft', 'approved', 'archived']),
            currentRevisionId: z.string().max(120).nullable(),
            approvedRevisionId: z.string().max(120).nullable(),
            revisionCount: z.number().int().min(0),
            activeRevision: z
              .object({
                id: z.string().max(120),
                revisionNumber: z.number().int().min(1),
                contentHash: z.string().max(128),
                appearanceSummary: z.string().max(320),
                proportionsSummary: z.string().max(240),
                clothingSummary: z.string().max(240),
                paletteColors: z.array(z.string().max(60)).max(10),
                expressions: z.array(z.string().max(60)).max(15),
                referenceAssetIds: z.array(z.string().max(120)).max(12),
                maxRotationDeg: z.number().min(0).max(360),
                preserveSilhouette: z.boolean(),
                approvedAt: z.string().max(64).nullable().optional(),
              })
              .strict()
              .nullable(),
          })
          .strict(),
      )
      .max(20),
    continuityReports: z
      .array(
        z
          .object({
            characterId: z.string().max(120),
            status: z.enum(['PASS', 'WARNING', 'DRIFT_DETECTED']),
            draftRevisionNumber: z.number().int().min(1),
            approvedRevisionNumber: z.number().int().min(0),
            preservesApprovedVideos: z.boolean(),
            issues: z
              .array(
                z
                  .object({
                    field: z.string().max(60),
                    severity: z.enum(['info', 'warning', 'blocker']),
                    detail: z.string().max(260),
                  })
                  .strict(),
              )
              .max(12),
          })
          .strict(),
      )
      .max(20)
      .optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateAssetLibraryPayload = z.infer<typeof createAssetLibraryPayloadSchema>;

export const createStoryboardStudioPayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    storyboardId: z.string().max(120).nullable().optional(),
    currentRevisionId: z.string().max(120).nullable().optional(),
    approvedRevisionId: z.string().max(120).nullable().optional(),
    planRevisionId: z.string().max(120).nullable().optional(),
    planHash: z.string().max(160).nullable().optional(),
    approvalStatus: z.enum(['draft', 'approved', 'superseded']).default('draft'),
    approvalId: z.string().max(120).nullable().optional(),
    revisionNumber: z.number().int().min(0).max(500).default(0),
    videoTitle: z.string().max(160).default(''),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).default('9:16'),
    totalDurationSec: z.number().min(0).max(7200).default(0),
    qaStatus: z.enum(['PASS', 'WARNING', 'NEEDS_REVISION', 'BLOCKED']).default('PASS'),
    qaIssues: z.array(z.string().max(260)).max(20).default([]),
    lockedSceneIds: z.array(z.string().max(120)).max(120).default([]),
    approvedSceneIds: z.array(z.string().max(120)).max(120).default([]),
    prerequisites: z
      .object({
        hasScript: z.boolean(),
        hasVoiceover: z.boolean(),
        hasVisualStyle: z.boolean(),
      })
      .strict(),
    sequences: z
      .array(
        z
          .object({
            id: z.string().max(120),
            order: z.number().int().min(1).max(100),
            title: z.string().max(160),
            scenes: z
              .array(
                z
                  .object({
                    id: z.string().max(120),
                    order: z.number().int().min(1).max(200),
                    title: z.string().max(160),
                    durationSec: z.number().min(0.5).max(300),
                    background: z.string().max(320),
                    narrationText: z.string().max(800),
                    transition: z.string().max(40),
                    musicCue: z.string().max(180),
                    soundEffectCues: z.array(z.string().max(80)).max(8),
                    locked: z.boolean(),
                    approved: z.boolean(),
                    characterIds: z.array(z.string().max(120)).max(12),
                    assetIds: z.array(z.string().max(120)).max(12),
                    shots: z
                      .array(
                        z
                          .object({
                            id: z.string().max(120),
                            order: z.number().int().min(1).max(50),
                            title: z.string().max(160),
                            visualDescription: z.string().max(360),
                            durationSec: z.number().min(0.5).max(300),
                            cameraMove: z.string().max(40),
                            animationInstruction: z.string().max(220),
                            characterIds: z.array(z.string().max(120)).max(12),
                            assetIds: z.array(z.string().max(120)).max(12),
                          })
                          .strict(),
                      )
                      .max(8),
                  })
                  .strict(),
              )
              .max(30),
          })
          .strict(),
      )
      .max(10),
    revisions: z
      .array(
        z
          .object({
            revisionNumber: z.number().int().min(1),
            editSource: z.string().max(40),
            changeSummary: z.string().max(240),
            approvedAt: z.string().max(64).nullable().optional(),
            createdAt: z.string().max(64).nullable().optional(),
          })
          .strict(),
      )
      .max(12)
      .default([]),
    diffFromPrevious: z
      .array(
        z
          .object({
            sceneId: z.string().max(120),
            sceneTitle: z.string().max(160),
            kind: z.enum(['added', 'removed', 'changed', 'unchanged']),
            summary: z.string().max(240),
          })
          .strict(),
      )
      .max(30)
      .default([]),
    graph: z
      .object({
        id: z.string().max(120),
        graphHash: z.string().max(160),
        status: z.string().max(40),
        totalNodes: z.number().int().min(0).max(64),
        executionLevels: z.array(z.array(z.string().max(120)).max(16)).max(16),
        nodes: z
          .array(
            z
              .object({
                id: z.string().max(120),
                type: z.string().max(60),
                label: z.string().max(120),
                level: z.number().int().min(0).max(16),
                dependsOn: z.array(z.string().max(120)).max(12),
                state: z.enum(['pending', 'ready', 'running', 'completed', 'cached', 'invalidated', 'failed']),
                cacheHit: z.boolean(),
                outputChecksum: z.string().max(160).nullable(),
              })
              .strict(),
          )
          .max(32),
      })
      .strict()
      .nullable()
      .optional(),
    actions: z.array(generativeActionSchema).max(10).optional(),
  })
  .strict();

export type CreateStoryboardStudioPayload = z.infer<typeof createStoryboardStudioPayloadSchema>;

export const createRenderMonitorPayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    latestJobId: z.string().max(120).nullable().optional(),
    status: z.string().max(40).default('idle'),
    currentStage: z.string().max(60).default('none'),
    progressPct: z.number().min(0).max(100).default(0),
    retryCount: z.number().int().min(0).max(50).default(0),
    cacheHits: z.number().int().min(0).max(1000).default(0),
    cacheMisses: z.number().int().min(0).max(1000).default(0),
    completedScenes: z.number().int().min(0).max(500).default(0),
    runningScenes: z.number().int().min(0).max(500).default(0),
    waitingScenes: z.number().int().min(0).max(500).default(0),
    failedScenes: z.number().int().min(0).max(500).default(0),
    errorMessage: z.string().max(400).nullable().optional(),
    cloudWorkerConfigured: z.boolean().default(false),
    preflightOk: z.boolean().default(false),
    preflightBlockers: z.array(z.string().max(240)).max(12).default([]),
    executionControls: z
      .object({
        canCancel: z.boolean(),
        canRetry: z.boolean(),
        canPause: z.boolean(),
        canResume: z.boolean(),
        pauseNote: z.string().max(260),
      })
      .strict(),
    scenePreviews: z
      .array(
        z
          .object({
            sceneId: z.string().max(120),
            sceneOrder: z.number().int().min(1).max(500),
            title: z.string().max(160),
            durationSec: z.number().min(0).max(600),
            state: z.string().max(40),
            cached: z.boolean(),
            thumbUrl: z.string().max(320).nullable().optional(),
            previewVideoUrl: z.string().max(320).nullable().optional(),
          })
          .strict(),
      )
      .max(60)
      .default([]),
    events: z
      .array(
        z
          .object({
            id: z.string().max(120),
            type: z.string().max(40),
            message: z.string().max(300),
            createdAt: z.string().max(64).nullable().optional(),
          })
          .strict(),
      )
      .max(30)
      .default([]),
    history: z
      .array(
        z
          .object({
            id: z.string().max(120),
            status: z.string().max(40),
            progress: z.number().min(0).max(100),
            createdAt: z.string().max(64).nullable().optional(),
          })
          .strict(),
      )
      .max(10)
      .default([]),
    qaSummary: z
      .object({
        passed: z.boolean(),
        integratedLufs: z.number().nullable().optional(),
        truePeakDbtp: z.number().nullable().optional(),
        blackCount: z.number().int().min(0).max(500).default(0),
        freezeCount: z.number().int().min(0).max(500).default(0),
        outputChecksum: z.string().max(160).nullable().optional(),
        failures: z.array(z.string().max(240)).max(15).default([]),
      })
      .strict()
      .nullable()
      .optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateRenderMonitorPayload = z.infer<typeof createRenderMonitorPayloadSchema>;

export const createVideoPreviewPayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    jobId: z.string().max(120),
    streamUrl: z.string().max(320),
    durationSec: z.number().min(0).max(7200),
    width: z.number().int().min(64).max(7680),
    height: z.number().int().min(64).max(7680),
    codec: z.string().max(40),
    sizeBytes: z.number().int().min(0),
    qaPassed: z.boolean(),
    integratedLufs: z.number().nullable().optional(),
    truePeakDbtp: z.number().nullable().optional(),
    outputChecksum: z.string().max(160).nullable().optional(),
    sceneMarkers: z
      .array(
        z
          .object({
            sceneId: z.string().max(120),
            sceneOrder: z.number().int().min(1).max(500),
            title: z.string().max(160),
            durationSec: z.number().min(0).max(600),
            previewVideoUrl: z.string().max(320).nullable().optional(),
          })
          .strict(),
      )
      .max(60)
      .default([]),
    actions: z.array(generativeActionSchema).max(6).optional(),
  })
  .strict();

export type CreateVideoPreviewPayload = z.infer<typeof createVideoPreviewPayloadSchema>;

export const createTimelineEditorPayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    timelineId: z.string().max(120).nullable().optional(),
    revisionId: z.string().max(120).nullable().optional(),
    revisionNumber: z.number().int().min(0),
    aspectRatio: z.string().max(24),
    resolution: z.string().max(32),
    fps: z.number().int().min(1).max(120),
    durationMs: z.number().int().min(0),
    canUndo: z.boolean(),
    canRedo: z.boolean(),
    redoCount: z.number().int().min(0).default(0),
    canInitialize: z.boolean(),
    tracks: z
      .array(
        z
          .object({
            id: z.string().max(80),
            category: z.enum(['video', 'audio', 'text', 'effects']),
            subType: z.string().max(60),
            name: z.string().max(100),
            order: z.number().int().min(0).max(50),
            muted: z.boolean().default(false),
            locked: z.boolean().default(false),
            visible: z.boolean().default(true),
          })
          .strict(),
      )
      .max(12)
      .default([]),
    clips: z
      .array(
        z
          .object({
            id: z.string().max(120),
            trackId: z.string().max(80),
            sceneId: z.string().max(120).nullable().optional(),
            assetId: z.string().max(120).nullable().optional(),
            label: z.string().max(140),
            kind: z.enum(['video', 'audio', 'text', 'effect']),
            startMs: z.number().int().min(0),
            endMs: z.number().int().min(0),
            groupId: z.string().max(120).nullable().optional(),
            keyframesCount: z.number().int().min(0).max(200).default(0),
            warmth: z.number().nullable().optional(),
            scale: z.number().nullable().optional(),
            opacity: z.number().nullable().optional(),
            volume: z.number().nullable().optional(),
            muted: z.boolean().optional(),
            transitionType: z.string().max(40).nullable().optional(),
            transitionDurationMs: z.number().int().min(0).max(5000).nullable().optional(),
            captionText: z.string().max(240).nullable().optional(),
            zIndex: z.number().int().min(0).max(50).nullable().optional(),
          })
          .strict(),
      )
      .max(80)
      .default([]),
    groups: z
      .array(
        z
          .object({
            id: z.string().max(120),
            name: z.string().max(100),
            clipIds: z.array(z.string().max(120)).max(40),
          })
          .strict(),
      )
      .max(24)
      .default([]),
    markers: z
      .array(
        z
          .object({
            id: z.string().max(120),
            timeMs: z.number().int().min(0),
            label: z.string().max(100),
            color: z.string().max(24).nullable().optional(),
          })
          .strict(),
      )
      .max(40)
      .default([]),
    revisions: z
      .array(
        z
          .object({
            id: z.string().max(120),
            revisionNumber: z.number().int().min(1),
            editSource: z.string().max(40),
            summary: z.string().max(240),
            createdAt: z.string().max(64).nullable().optional(),
          })
          .strict(),
      )
      .max(16)
      .default([]),
    selectiveGraph: z
      .object({
        graphId: z.string().max(120),
        status: z.string().max(40),
        cacheHits: z.number().int().min(0),
        totalNodes: z.number().int().min(0),
        unchangedNodeIds: z.array(z.string().max(120)).max(80).default([]),
        regeneratedNodeIds: z.array(z.string().max(120)).max(80).default([]),
      })
      .strict()
      .nullable()
      .optional(),
    actions: z.array(generativeActionSchema).max(8).optional(),
  })
  .strict();

export type CreateTimelineEditorPayload = z.infer<typeof createTimelineEditorPayloadSchema>;

export const createExportHubPayloadSchema = z
  .object({
    projectId: z.string().max(120).nullable().optional(),
    hasVerifiedRender: z.boolean(),
    latestRenderJobId: z.string().max(120).nullable().optional(),
    timelineRevisionId: z.string().max(120).nullable().optional(),
    platforms: z
      .array(
        z
          .object({
            platform: z.string().max(40),
            configVersion: z.string().max(32),
            aspectRatio: z.string().max(16),
            resolution: z.string().max(24),
            maxDurationSec: z.number().int().min(1),
            cropStrategy: z.string().max(32),
            titleSafeZone: z
              .object({
                topPct: z.number(),
                bottomPct: z.number(),
                leftPct: z.number(),
                rightPct: z.number(),
              })
              .strict(),
            captionPlacement: z
              .object({
                anchor: z.string().max(40),
                maxWidthPct: z.number(),
              })
              .strict(),
          })
          .strict(),
      )
      .max(9)
      .default([]),
    exports: z
      .array(
        z
          .object({
            id: z.string().max(120),
            platform: z.string().max(40),
            configVersion: z.string().max(32),
            aspectRatio: z.string().max(16),
            resolution: z.string().max(24),
            cropStrategy: z.string().max(32),
            status: z.string().max(32),
            outputAssetId: z.string().max(120).nullable().optional(),
            outputChecksum: z.string().max(160).nullable().optional(),
            downloadUrl: z.string().max(400).nullable().optional(),
            streamUrl: z.string().max(320).nullable().optional(),
            qaPassed: z.boolean().nullable().optional(),
            errorMessage: z.string().max(320).nullable().optional(),
            createdAt: z.string().max(64).nullable().optional(),
          })
          .strict(),
      )
      .max(30)
      .default([]),
    note: z.string().max(300),
    actions: z.array(generativeActionSchema).max(12).optional(),
  })
  .strict();

export type CreateExportHubPayload = z.infer<typeof createExportHubPayloadSchema>;

export const optionPickerPayloadSchema = z
  .object({
    itemType: z
      .enum(['option', 'scene', 'shot', 'clip', 'track', 'time_range', 'asset', 'revision', 'finding', 'style', 'idea', 'custom'])
      .default('option'),
    multiSelect: z.boolean().optional().default(true),
    promptHint: z.string().max(240).optional(),
    options: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            label: z.string().trim().min(1).max(160),
            description: z.string().max(320).optional(),
            tag: z.string().max(48).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();

export type OptionPickerPayload = z.infer<typeof optionPickerPayloadSchema>;

export const sceneSelectorPayloadSchema = z
  .object({
    promptHint: z.string().max(240).optional(),
    scenes: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            label: z.string().trim().min(1).max(160),
            summary: z.string().max(320).optional(),
            startSec: z.number().finite().min(0).nullable().optional(),
            endSec: z.number().finite().min(0).nullable().optional(),
            thumbnailUrl: z.string().max(400).nullable().optional(),
            shotCount: z.number().int().nonnegative().optional(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const assetSelectorPayloadSchema = z
  .object({
    assets: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            name: z.string().trim().min(1).max(200),
            kind: z.string().trim().min(1).max(60),
            status: z.enum(['ready', 'processing', 'quarantined', 'scan_passed', 'rejected']),
            sizeLabel: z.string().max(40).optional(),
            durationSec: z.number().finite().min(0).nullable().optional(),
            rightsConfirmed: z.boolean().optional(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const timelineSelectorPayloadSchema = z
  .object({
    timelineRevisionId: z.string().max(120).nullable().optional(),
    clips: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            trackId: z.string().trim().min(1).max(80),
            label: z.string().trim().min(1).max(160),
            startSec: z.number().finite().min(0),
            endSec: z.number().finite().min(0),
            note: z.string().max(240).optional(),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

export const revisionPickerPayloadSchema = z
  .object({
    revisions: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            label: z.string().trim().min(1).max(160),
            summary: z.string().max(320).optional(),
            createdAt: z.string().max(64).optional(),
            contentHash: z.string().max(160).optional(),
            isCurrent: z.boolean().optional(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const resultListPayloadSchema = z
  .object({
    results: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            label: z.string().trim().min(1).max(160),
            snippet: z.string().max(400).optional(),
            startSec: z.number().finite().min(0).nullable().optional(),
            endSec: z.number().finite().min(0).nullable().optional(),
            scoreLabel: z.string().max(40).optional(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const qaReportPayloadSchema = z
  .object({
    overallPassed: z.boolean(),
    summary: z.string().max(400),
    findings: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(120),
            label: z.string().trim().min(1).max(160),
            severity: z.enum(['pass', 'info', 'warning', 'fail']),
            detail: z.string().max(320).optional(),
            timestampSec: z.number().finite().min(0).nullable().optional(),
          })
          .strict(),
      )
      .max(100),
  })
  .strict();

export const previewPlayerPayloadSchema = z
  .object({
    mediaKind: z.enum(['video', 'audio']),
    mediaUrl: z.string().trim().min(1).max(500),
    posterUrl: z.string().max(500).nullable().optional(),
    durationSec: z.number().finite().min(0).nullable().optional(),
    markers: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(80),
            label: z.string().trim().min(1).max(120),
            timeSec: z.number().finite().min(0),
          })
          .strict(),
      )
      .max(40)
      .optional(),
  })
  .strict();

export const approvalGatePayloadSchema = z
  .object({
    approvalId: z.string().trim().min(1).max(120),
    actionSummary: z.string().trim().min(1).max(400),
    scope: z.string().trim().min(1).max(200),
    costEstimateLabel: z.string().max(80).optional(),
    revisionId: z.string().trim().min(1).max(120),
    contentHash: z.string().trim().min(1).max(160),
    expiresAt: z.string().max(64).optional(),
    status: z.enum(['pending', 'approved', 'rejected', 'expired', 'stale', 'cancelled']),
    chosenOptionId: z.string().max(80).optional(),
    options: z
      .array(
        z
          .object({
            key: z.enum(['1', '2', '3']),
            id: z.string().trim().min(1).max(80),
            label: z.string().trim().min(1).max(80),
            effect: z.string().trim().min(1).max(200),
          })
          .strict(),
      )
      .min(1)
      .max(3),
  })
  .strict();

export const statusSummaryPayloadSchema = z
  .object({
    headline: z.string().trim().min(1).max(200),
    state: z.enum(['running', 'complete', 'warning', 'failed']),
    items: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(80),
            value: z.string().trim().min(1).max(160),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();

export const costEstimatePayloadSchema = z
  .object({
    totalLabel: z.string().trim().min(1).max(80),
    disclaimer: z.string().max(240).optional(),
    lines: z
      .array(
        z
          .object({
            label: z.string().trim().min(1).max(120),
            estimateLabel: z.string().trim().min(1).max(80),
          })
          .strict(),
      )
      .max(30),
  })
  .strict();

export const ARTIFACT_LIFECYCLE_STATUSES = [
  'loading',
  'streaming',
  'ready',
  'needs_input',
  'updated',
  'collapsed',
  'stale',
  'error',
] as const;

export type ArtifactLifecycleStatus = (typeof ARTIFACT_LIFECYCLE_STATUSES)[number];

export const generativeArtifactEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
    id: z.string().trim().min(1).max(160),
    type: z.string().trim().min(1).max(64),
    revision: z.number().int().min(1),
    status: z.enum(ARTIFACT_LIFECYCLE_STATUSES).default('ready'),
    title: z.string().trim().min(1).max(160),
    defaultOpen: z.boolean().optional(),
    updatedAt: z.string().max(64).optional(),
    summaryLabel: z.string().max(160).optional(),
    subjectKey: z.string().max(120).optional(),
    staleReason: z.string().max(240).optional(),
    payload: z.record(z.string(), z.unknown()),
  })
  .strict();

export type GenerativeArtifactEnvelope<TType extends string = string, TPayload = Record<string, unknown>> = {
  schemaVersion: 1;
  id: string;
  type: TType;
  revision: number;
  status: ArtifactLifecycleStatus;
  title: string;
  defaultOpen?: boolean;
  updatedAt?: string;
  summaryLabel?: string;
  subjectKey?: string;
  staleReason?: string;
  payload: TPayload;
};

export interface GenerativeArtifactFallbackItem {
  kind: 'fallback_text';
  id: string;
  title: string;
  type: string;
  text: string;
  reason: 'unknown_type' | 'invalid_payload' | 'oversized_payload' | 'unsupported_schema_version';
}

export interface GenerativeArtifactValidItem<T = Record<string, unknown>> {
  kind: 'artifact';
  artifact: GenerativeArtifactEnvelope<string, T>;
}

export type ParsedGenerativeRenderItem = GenerativeArtifactValidItem | GenerativeArtifactFallbackItem;

export function getUtf8ByteLength(value: unknown): number {
  try {
    const str = typeof value === 'string' ? value : JSON.stringify(value);
    if (!str) return 0;
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    return str.length * 2;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

export function extractSafeFallbackText(raw: unknown, reason: GenerativeArtifactFallbackItem['reason']): GenerativeArtifactFallbackItem {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 160) : `fallback-${Math.random().toString(36).slice(2, 10)}`;
  const type = typeof rec.type === 'string' && rec.type.trim() ? rec.type.trim().slice(0, 64) : 'unknown';
  const title = typeof rec.title === 'string' && rec.title.trim() ? rec.title.trim().slice(0, 160) : 'Assistant artifact';
  const payload = rec.payload && typeof rec.payload === 'object' ? (rec.payload as Record<string, unknown>) : null;

  let detail = '';
  if (reason === 'oversized_payload') {
    detail = 'Artifact payload exceeded maximum size limit and was replaced with plain text.';
  } else if (payload && typeof payload.text === 'string' && payload.text.trim()) {
    detail = payload.text.trim().slice(0, 1000);
  } else if (typeof (rec as any).summary === 'string' && (rec as any).summary.trim()) {
    detail = String((rec as any).summary).trim().slice(0, 1000);
  } else if (reason === 'unknown_type') {
    detail = `Unsupported artifact type "${type}" displayed as plain text.`;
  } else if (reason === 'unsupported_schema_version') {
    detail = 'Unsupported artifact schema version displayed as plain text.';
  } else {
    detail = 'Artifact payload did not match expected schema and fell back to plain text.';
  }

  return {
    kind: 'fallback_text',
    id,
    title,
    type,
    text: detail,
    reason,
  };
}
