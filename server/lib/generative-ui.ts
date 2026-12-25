import { z } from 'zod';
import {
  TAXONOMY_14_DOMAINS,
  type StyleDomainMeta,
} from './reverse-engineering/taxonomy-154.ts';
import {
  auditPacingAndUnusedFootage,
  compareBestTakes,
} from './edit-mode/intelligence-engine.ts';
import { PLATFORM_EXPORT_CONFIGS } from './create-mode/timeline-exports.ts';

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

const primitiveParamSchema = z.union([
  z.string().max(400),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const serverGenerativeActionSchema = z
  .object({
    actionId: z.enum(ALLOWED_ARTIFACT_ACTION_IDS),
    label: z.string().trim().min(1).max(80),
    params: z.record(z.string().max(40), primitiveParamSchema).optional(),
    disabled: z.boolean().optional(),
    variant: z.enum(['primary', 'secondary', 'subtle']).optional(),
  })
  .strict();

export const serverProgressTrackerPayloadSchema = z
  .object({
    overallPct: z.number().min(0).max(100).nullable(),
    completedCount: z.number().int().nonnegative().nullable(),
    totalApplicableCount: z.number().int().nonnegative().nullable(),
    milestones: z
      .array(
        z
          .object({
            key: z.string().trim().min(1).max(80),
            label: z.string().trim().min(1).max(160),
            pct: z.number().min(0).max(100),
            status: z.enum(['completed', 'active', 'pending', 'skipped', 'invalidated']),
            detail: z.string().max(240).optional(),
          })
          .strict(),
      )
      .max(30),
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
    capabilities: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(80),
            group: z.string().max(60).optional(),
            label: z.string().trim().min(1).max(160),
            state: z.enum(['measured', 'inferred', 'unavailable', 'blocked']),
            reason: z.string().max(300).optional(),
          })
          .strict(),
      )
      .max(50),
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverStyleArtifactPayloadSchema = z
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
    latestPreview: z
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
      .strict()
      .nullable()
      .optional(),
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverDomainIntelligencePayloadSchema = z
  .object({
    styleId: z.string().max(120).nullable().optional(),
    styleName: z.string().max(160).nullable().optional(),
    extractedCount: z.number().int().nonnegative().nullable(),
    extractableOnHostCount: z.number().int().nonnegative().nullable(),
    extractableTotalCount: z.number().int().nonnegative().nullable(),
    dataNeededCount: z.number().int().nonnegative().nullable(),
    activeStage: z.string().max(80).nullable().optional(),
    activeProgressPct: z.number().min(0).max(100).nullable().optional(),
    domains: z
      .array(
        z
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
            ctaAction: serverGenerativeActionSchema.optional(),
            properties: z
              .array(
                z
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
                  .strict(),
              )
              .max(40)
              .optional(),
          })
          .strict(),
      )
      .max(20),
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverNoticePayloadSchema = z
  .object({
    text: z.string().trim().min(1).max(2000),
    severity: z.enum(['info', 'warning', 'action_required', 'success']).optional(),
    action: serverGenerativeActionSchema.optional(),
  })
  .strict();

export const serverForensicReportPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverStyleDiffPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverStyleLibraryPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverProjectPickerPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverMediaIntakeItemSchema = z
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

export const serverMediaIntakePayloadSchema = z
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
    items: z.array(serverMediaIntakeItemSchema).max(40),
    warnings: z.array(z.string().max(320)).max(12),
    suggestedPrompts: z.array(z.string().max(160)).max(6).optional(),
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverFootageSegmentItemSchema = z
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

export const serverFootageAssetAnalysisSchema = z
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
    segments: z.array(serverFootageSegmentItemSchema).max(20),
  })
  .strict();

export const serverFootageAnalysisPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    projectTitle: z.string().trim().min(1).max(160),
    inspectedAssetsCount: z.number().int().min(0),
    totalAssetsCount: z.number().int().min(0),
    totalSegmentsCount: z.number().int().min(0),
    transcriptsReadyCount: z.number().int().min(0),
    transcriptsBlockedCount: z.number().int().min(0),
    assets: z.array(serverFootageAssetAnalysisSchema).max(24),
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverMediaSearchMatchSchema = z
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

export const serverMediaSearchPayloadSchema = z
  .object({
    projectId: z.string().trim().min(1).max(120),
    query: z.string().max(240),
    mediaRoleFilter: z.string().max(40).nullable().optional(),
    minQuality: z.number().min(0).max(1).nullable().optional(),
    bestOnly: z.boolean().optional(),
    totalIndexedSegments: z.number().int().min(0),
    totalIndexedTranscripts: z.number().int().min(0),
    matches: z.array(serverMediaSearchMatchSchema).max(24),
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditStyleRecipePayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditPlanCutDecisionSchema = z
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

export const serverEditPlanBrollAlternativeSchema = z
  .object({
    assetId: z.string().trim().min(1).max(120),
    name: z.string().trim().min(1).max(200),
    score: z.number().min(0).max(10),
    reason: z.string().max(260),
    suggestedInSec: z.number().min(0).max(36000),
    suggestedOutSec: z.number().min(0).max(36000),
  })
  .strict();

export const serverEditPlanBrollMatchSchema = z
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
    alternatives: z.array(serverEditPlanBrollAlternativeSchema).max(6),
  })
  .strict();

export const serverEditPlanPayloadSchema = z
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
    cutDecisions: z.array(serverEditPlanCutDecisionSchema).max(36),
    brollMatches: z.array(serverEditPlanBrollMatchSchema).max(24),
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditStoryboardShotSchema = z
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

export const serverEditStoryboardSceneSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    order: z.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    durationSec: z.number().min(0).max(36000),
    locked: z.boolean(),
    notes: z.string().max(500),
    shots: z.array(serverEditStoryboardShotSchema).max(40),
  })
  .strict();

export const serverEditStoryboardSequenceSchema = z
  .object({
    id: z.string().trim().min(1).max(120),
    order: z.number().int().min(1),
    title: z.string().trim().min(1).max(200),
    scenes: z.array(serverEditStoryboardSceneSchema).max(20),
  })
  .strict();

export const serverEditStoryboardPayloadSchema = z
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
    sequences: z.array(serverEditStoryboardSequenceSchema).max(8),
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditExecutionPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditQaPreviewPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditTimelineProposalsPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditIntelligencePayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverEditExportsPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateProgressTrackerPayloadSchema = z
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
            action: serverGenerativeActionSchema.optional(),
          })
          .strict(),
      )
      .max(10),
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateComposerProposalPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateBrandIntelligencePayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateResearchHubPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateCampaignBriefPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateWritingStylePayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateScriptStudioPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

const serverVoiceModelCapabilitySchema = z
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

export const serverCreateVoiceoverStudioPayloadSchema = z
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
    models: z.array(serverVoiceModelCapabilitySchema).max(10),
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

const serverVisualQuestionSchema = z
  .object({
    id: z.string().max(80),
    domain: z.string().max(60),
    question: z.string().max(300),
    blocking: z.boolean(),
    answer: z.string().max(300).nullable().optional(),
  })
  .strict();

const serverVisualFrameSchema = z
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
  .strict();

const serverVisualRevisionItemSchema = z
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
  .strict();

export const serverCreateVisualProfilePayloadSchema = z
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
            unresolvedQuestions: z.array(serverVisualQuestionSchema).max(12),
            qaIssues: z.array(z.string().max(240)).max(16),
            inspectedFrames: z.array(serverVisualFrameSchema).max(20),
            revisions: z.array(serverVisualRevisionItemSchema).max(20),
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateAssetLibraryPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateStoryboardStudioPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(10).optional(),
  })
  .strict();

export const serverCreateRenderMonitorPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateVideoPreviewPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(6).optional(),
  })
  .strict();

export const serverCreateTimelineEditorPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(8).optional(),
  })
  .strict();

export const serverCreateExportHubPayloadSchema = z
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
    actions: z.array(serverGenerativeActionSchema).max(12).optional(),
  })
  .strict();

export const serverOptionPickerPayloadSchema = z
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

export const serverSceneSelectorPayloadSchema = z
  .object({
    promptHint: z.string().max(240).optional(),
    scenes: z.array(z.object({ id: z.string().trim().min(1).max(120), label: z.string().trim().min(1).max(160), summary: z.string().max(320).optional(), startSec: z.number().finite().min(0).nullable().optional(), endSec: z.number().finite().min(0).nullable().optional(), thumbnailUrl: z.string().max(400).nullable().optional(), shotCount: z.number().int().nonnegative().optional() }).strict()).max(100),
  })
  .strict();

export const serverAssetSelectorPayloadSchema = z
  .object({
    assets: z.array(z.object({ id: z.string().trim().min(1).max(120), name: z.string().trim().min(1).max(200), kind: z.string().trim().min(1).max(60), status: z.enum(['ready', 'processing', 'quarantined', 'scan_passed', 'rejected']), sizeLabel: z.string().max(40).optional(), durationSec: z.number().finite().min(0).nullable().optional(), rightsConfirmed: z.boolean().optional() }).strict()).max(100),
  })
  .strict();

export const serverTimelineSelectorPayloadSchema = z
  .object({
    timelineRevisionId: z.string().max(120).nullable().optional(),
    clips: z.array(z.object({ id: z.string().trim().min(1).max(120), trackId: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(160), startSec: z.number().finite().min(0), endSec: z.number().finite().min(0), note: z.string().max(240).optional() }).strict()).max(200),
  })
  .strict();

export const serverRevisionPickerPayloadSchema = z
  .object({
    revisions: z.array(z.object({ id: z.string().trim().min(1).max(120), label: z.string().trim().min(1).max(160), summary: z.string().max(320).optional(), createdAt: z.string().max(64).optional(), contentHash: z.string().max(160).optional(), isCurrent: z.boolean().optional() }).strict()).max(100),
  })
  .strict();

export const serverResultListPayloadSchema = z
  .object({
    results: z.array(z.object({ id: z.string().trim().min(1).max(120), label: z.string().trim().min(1).max(160), snippet: z.string().max(400).optional(), startSec: z.number().finite().min(0).nullable().optional(), endSec: z.number().finite().min(0).nullable().optional(), scoreLabel: z.string().max(40).optional() }).strict()).max(100),
  })
  .strict();

export const serverQaReportPayloadSchema = z
  .object({
    overallPassed: z.boolean(),
    summary: z.string().max(400),
    findings: z.array(z.object({ id: z.string().trim().min(1).max(120), label: z.string().trim().min(1).max(160), severity: z.enum(['pass', 'info', 'warning', 'fail']), detail: z.string().max(320).optional(), timestampSec: z.number().finite().min(0).nullable().optional() }).strict()).max(100),
  })
  .strict();

export const serverPreviewPlayerPayloadSchema = z
  .object({
    mediaKind: z.enum(['video', 'audio']),
    mediaUrl: z.string().trim().min(1).max(500),
    posterUrl: z.string().max(500).nullable().optional(),
    durationSec: z.number().finite().min(0).nullable().optional(),
    markers: z.array(z.object({ id: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(120), timeSec: z.number().finite().min(0) }).strict()).max(40).optional(),
  })
  .strict();

export const serverApprovalGatePayloadSchema = z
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
    options: z.array(z.object({ key: z.enum(['1', '2', '3']), id: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(80), effect: z.string().trim().min(1).max(200) }).strict()).min(1).max(3),
  })
  .strict();

export const serverStatusSummaryPayloadSchema = z
  .object({
    headline: z.string().trim().min(1).max(200),
    state: z.enum(['running', 'complete', 'warning', 'failed']),
    items: z.array(z.object({ label: z.string().trim().min(1).max(80), value: z.string().trim().min(1).max(160) }).strict()).max(30),
  })
  .strict();

export const serverCostEstimatePayloadSchema = z
  .object({
    totalLabel: z.string().trim().min(1).max(80),
    disclaimer: z.string().max(240).optional(),
    lines: z.array(z.object({ label: z.string().trim().min(1).max(120), estimateLabel: z.string().trim().min(1).max(80) }).strict()).max(30),
  })
  .strict();

const serverEnvelopeBase = {
  schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
  id: z.string().trim().min(1).max(160),
  revision: z.number().int().min(1),
  status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
  title: z.string().trim().min(1).max(160),
  defaultOpen: z.boolean().optional(),
  updatedAt: z.string().max(64).optional(),
  summaryLabel: z.string().max(160).optional(),
  subjectKey: z.string().max(120).optional(),
  staleReason: z.string().max(240).optional(),
};

export const serverGenerativeArtifactSchema = z.discriminatedUnion('type', [
  z.object({ ...serverEnvelopeBase, type: z.literal('scene_selector'), payload: serverSceneSelectorPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('asset_selector'), payload: serverAssetSelectorPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('timeline_selector'), payload: serverTimelineSelectorPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('revision_picker'), payload: serverRevisionPickerPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('result_list'), payload: serverResultListPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('qa_report'), payload: serverQaReportPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('preview_player'), payload: serverPreviewPlayerPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('approval_gate'), payload: serverApprovalGatePayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('status_summary'), payload: serverStatusSummaryPayloadSchema }).strict(),
  z.object({ ...serverEnvelopeBase, type: z.literal('cost_estimate'), payload: serverCostEstimatePayloadSchema }).strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('option_picker'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverOptionPickerPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('progress_tracker'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverProgressTrackerPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('style_artifact'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverStyleArtifactPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('domain_intelligence'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverDomainIntelligencePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('notice'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverNoticePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('forensic_report'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverForensicReportPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('style_diff'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverStyleDiffPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('style_library'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverStyleLibraryPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('project_picker'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverProjectPickerPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('media_intake'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverMediaIntakePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('footage_analysis'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverFootageAnalysisPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('media_search'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverMediaSearchPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_style_recipe'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditStyleRecipePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_plan'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditPlanPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_storyboard'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditStoryboardPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_execution'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditExecutionPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_qa_preview'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditQaPreviewPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_timeline_proposals'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditTimelineProposalsPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_intelligence'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditIntelligencePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('edit_exports'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverEditExportsPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_progress_tracker'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateProgressTrackerPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_composer_proposal'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateComposerProposalPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_brand_intelligence'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateBrandIntelligencePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_research_hub'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateResearchHubPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_campaign_brief'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateCampaignBriefPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_writing_style'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateWritingStylePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_script_studio'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateScriptStudioPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_voiceover_studio'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateVoiceoverStudioPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_visual_profile'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateVisualProfilePayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_asset_library'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateAssetLibraryPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_storyboard_studio'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateStoryboardStudioPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_render_monitor'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateRenderMonitorPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_video_preview'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateVideoPreviewPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_timeline_editor'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateTimelineEditorPayloadSchema,
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(GENERATIVE_ARTIFACT_SCHEMA_VERSION),
      id: z.string().trim().min(1).max(160),
      type: z.literal('create_export_hub'),
      revision: z.number().int().min(1),
      status: z.enum(['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error']).default('ready'),
      title: z.string().trim().min(1).max(160),
      defaultOpen: z.boolean().optional(),
      updatedAt: z.string().max(64).optional(),
      summaryLabel: z.string().max(160).optional(),
      subjectKey: z.string().max(120).optional(),
      staleReason: z.string().max(240).optional(),
      payload: serverCreateExportHubPayloadSchema,
    })
    .strict(),
]);

export type ServerGenerativeArtifact = z.infer<typeof serverGenerativeArtifactSchema>;

export const EMIT_UI_ARTIFACT_TOOL = {
  name: 'emit_ui_artifact',
  description:
    'Emit a structured interactive UI artifact inside the assistant chat turn using only schema-validated JSON and allowlisted action IDs. Never emit raw HTML, CSS, SVG scripts, or executable code.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    required: ['schemaVersion', 'id', 'type', 'revision', 'title', 'payload'],
    properties: {
      schemaVersion: { type: 'integer', enum: [1] },
      id: { type: 'string', minLength: 1, maxLength: 160 },
      type: {
        type: 'string',
        enum: [
          'progress_tracker',
          'style_artifact',
          'domain_intelligence',
          'notice',
          'forensic_report',
          'style_diff',
          'style_library',
          'project_picker',
          'media_intake',
          'footage_analysis',
          'media_search',
          'edit_style_recipe',
          'edit_plan',
          'edit_storyboard',
          'edit_execution',
          'edit_qa_preview',
          'edit_timeline_proposals',
          'edit_intelligence',
          'edit_exports',
          'create_progress_tracker',
          'create_composer_proposal',
          'create_brand_intelligence',
          'create_research_hub',
          'create_campaign_brief',
          'create_writing_style',
          'create_script_studio',
          'create_voiceover_studio',
          'create_visual_profile',
          'create_asset_library',
          'create_storyboard_studio',
          'create_render_monitor',
          'create_video_preview',
          'option_picker',
          'scene_selector',
          'asset_selector',
          'timeline_selector',
          'revision_picker',
          'result_list',
          'qa_report',
          'preview_player',
          'approval_gate',
          'status_summary',
          'cost_estimate',
        ],
      },
      revision: { type: 'integer', minimum: 1 },
      status: { type: 'string', enum: ['loading', 'streaming', 'ready', 'needs_input', 'updated', 'collapsed', 'stale', 'error'] },
      title: { type: 'string', minLength: 1, maxLength: 160 },
      defaultOpen: { type: 'boolean' },
      payload: { type: 'object' },
    },
  },
} as const;

export function sanitizeServerGenerativeArtifacts(raw: unknown[]): ServerGenerativeArtifact[] {
  if (!Array.isArray(raw)) return [];
  const valid: ServerGenerativeArtifact[] = [];
  for (const item of raw.slice(0, MAX_GENERATIVE_ARTIFACTS_PER_MESSAGE)) {
    try {
      const jsonStr = JSON.stringify(item);
      if (Buffer.byteLength(jsonStr, 'utf8') > MAX_GENERATIVE_ARTIFACT_BYTES) {
        console.warn('[generative-ui] Dropping oversized server artifact payload');
        continue;
      }
      const parsed = serverGenerativeArtifactSchema.safeParse(item);
      if (parsed.success) {
        valid.push(parsed.data);
      } else {
        console.warn('[generative-ui] Invalid server artifact payload:', parsed.error.issues[0]?.message);
      }
    } catch {
      continue;
    }
  }
  return valid;
}

export function extractModelArtifactBlocksFromText(text: string): {
  cleanText: string;
  artifacts: ServerGenerativeArtifact[];
} {
  const candidates: unknown[] = [];
  const cleanText = String(text || '').replace(
    /```framora-artifact\s*([\s\S]*?)```/g,
    (_match, jsonBody: string) => {
      try {
        const parsed = JSON.parse(jsonBody.trim());
        candidates.push(parsed);
        return '';
      } catch {
        return '';
      }
    },
  );
  return {
    cleanText: cleanText.trim(),
    artifacts: sanitizeServerGenerativeArtifacts(candidates),
  };
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const DOMAIN_HINTS: Record<string, string> = {
  visual_identity: 'Attach reference video clips or still keyframes to extract color palette & contrast curve.',
  camera_system: 'Supply camera movement clips or specify lens/motion rules.',
  animation_system: 'Attach animated clips or describe motion easing/overshoot curves.',
  production_geometry: 'Select 2D / 3D / 2.5D dimensionality and supply layered references.',
  character_system: 'Conditional: upload character sheets or Skip if non-character video.',
  materials_lighting: 'Attach lit reference frames or Skip if flat 2D production.',
  editing_language: 'Attach multi-cut video clips (2+ shots) to measure cuts/min & transition cadence.',
  typography_graphics: 'Attach captioned video or specify subtitle placement & kinetic font styling.',
  effects_compositing: 'Attach overlay/vignette reference frames or describe composite effects.',
  sound_design: 'Upload an audio track or video with audio stream to measure SFX/loudness (or Skip if silent).',
  music_direction: 'Upload music reference or video with soundtrack to detect BPM & ducking.',
  voice_sync: 'Supply narration track or dialogue script to measure WPM & captions alignment.',
  timeline_scene_rules: 'Supply full sequence or multi-shot edit to measure track & cut bounds.',
  rendering_qa: 'Configure output target resolution & aspect ratio (or run preview QA).',
};

function resolveDomainSupport(
  meta: StyleDomainMeta,
  rendererReport: any,
): 'supported' | 'partial' | 'unsupported_2d' | 'conditional' | 'not_available' {
  if (meta.id === 'character_system') return 'conditional';
  if (rendererReport?.supportedDomains?.includes(meta.id)) return 'supported';
  if (rendererReport?.unsupportedDomains?.includes(meta.id)) return 'unsupported_2d';
  if (rendererReport?.partialDomains?.includes(meta.id)) return 'partial';
  return 'not_available';
}

function formatServerEvidenceLocation(prop: any, sources: any[] = []): string {
  const loc = safeJson<Record<string, any>>(prop?.evidenceLocation, {});
  const resId = loc?.resourceId || prop?.sourceResourceId || null;
  const src = resId ? sources.find((s) => s.id === resId) : null;
  const srcLabel = src ? src.user_label || src.filename || src.original_name || src.id : resId ? String(resId).slice(0, 12) : null;
  const parts: string[] = [];
  if (srcLabel) parts.push(String(srcLabel));
  if (loc?.startSec !== undefined || loc?.endSec !== undefined) {
    parts.push(`${Number(loc.startSec ?? 0)}s-${Number(loc.endSec ?? loc.startSec ?? 0)}s`);
  }
  if (loc?.passageRange) parts.push(String(loc.passageRange));
  if (parts.length === 0) {
    return prop?.classification === 'missing' ? 'No evidence captured' : 'Derived from active style rule';
  }
  return parts.join(' · ').slice(0, 240);
}

export function buildServerReverseGenerativeArtifacts(params: {
  conversationId: string;
  userPrompt: string;
  hasVideoAttachments: boolean;
  activeStyle: any | null;
  latestSet: any | null;
  activeJob: any | null;
  intel: any | null;
  currentRev: any | null;
  sources: any[];
  analysisArtifacts?: any[];
  revisions?: any[];
  latestProposal?: any | null;
  libraryData?: {
    isAdmin: boolean;
    myStyles: any[];
    templates: any[];
    catalogStyles: any[];
    adminSubmissions: any[];
  } | null;
  latestPreview: any | null;
  capabilities: any[];
  rendererReport: any;
}): ServerGenerativeArtifact[] {
  const lower = (params.userPrompt || '').toLowerCase();
  const asksCapabilitiesOrProgress =
    /\b(capabilit(?:y|ies)|progress|status|tasks?|analyzers?|analysers?|milestones?)\b/.test(lower);
  const asksMissingOrDomains =
    /\b(missing|data\s+needed|gaps?|14[\s-]?domains?|domains?|intelligence|evidence)\b/.test(lower);
  const asksStyleArtifact =
    /\b(style\s+profile|style\s+artifact|style\s+card|copy\s+style|previews?|samples?|save\s+style)\b/.test(lower);
  const asksForensic =
    /\b(forensic|contact\s+sheet|motion\s+strip|shots?|cuts?|asr|speech|wpm|transcript|beat|conflict|compare|recurrence|ast|report)\b/.test(lower);
  const asksDiff =
    /\b(diff|history|revision|rollback|restore|undo|refine|faster|slower|warmer|cooler|contrast|saturation|vignette|caption|adjust|tweak)\b/.test(lower);
  const asksLibrary =
    /\b(library|my\s+styles?|templates?|catalog|public\s+styles?|submit|publish|admin\s+queue|curator|moderation)\b/.test(lower);
  const asksExtract =
    /\b(extract|reverse|analy[sz]e|break\s+down|study|style)\b/.test(lower) ||
    params.hasVideoAttachments;

  const jobRunning = Boolean(
    params.activeJob && !['completed', 'failed', 'cancelled'].includes(String(params.activeJob.status || '')),
  );
  const hasStyleOrJob = Boolean(params.activeStyle || params.activeJob || params.latestSet || params.hasVideoAttachments);

  // If no style/job/attachments exist yet and user asked to extract without attaching -> emit needs_input notice (unless asking for library/capabilities)
  if (!hasStyleOrJob && (asksExtract || asksMissingOrDomains || asksStyleArtifact) && !asksLibrary && !asksCapabilitiesOrProgress) {
    const out = sanitizeServerGenerativeArtifacts([
      {
        schemaVersion: 1,
        id: `gen-re-notice-${params.conversationId}`,
        type: 'notice',
        revision: 1,
        status: 'needs_input',
        title: 'Reference Media Needed for Style Extraction',
        defaultOpen: true,
        updatedAt: new Date().toISOString(),
        payload: {
          severity: 'action_required',
          text: 'Attach at least one reference video clip, frame image, audio track, or style script to analyze visual pacing, color grade, typography, and audio rules across all 14 domains.',
          action: {
            actionId: 'attach_reference_media',
            label: 'Attach reference clips',
            variant: 'primary',
          },
        },
      },
    ]);
    return out;
  }

  // If user just wants capabilities/progress when no style yet -> emit honest progress_tracker from real capability probe
  const keyScope =
    params.activeStyle?.id || params.latestSet?.id || params.activeJob?.id || params.conversationId;
  const spec14 = safeJson<Record<string, Record<string, any>>>(params.intel?.spec14Domains, {});
  const domainStates = safeJson<Record<string, { state?: string }>>(params.intel?.domainStates, {});
  const hasSpecData = Object.keys(spec14).length > 0;
  const coverageGaps: any[] = Array.isArray(params.intel?.coverage?.gaps) ? params.intel.coverage.gaps : [];

  let totalTarget = 0;
  let totalExtracted = 0;
  let totalExtractable = 0;
  let totalNeeded = 0;

  const domainItems = TAXONOMY_14_DOMAINS.map((meta) => {
    totalTarget += meta.targetCount;
    const state = domainStates[meta.id]?.state || (jobRunning ? 'analyzing' : 'detected');
    const isSkipped = state === 'user_skipped' || state === 'not_applicable';
    const supportLevel = resolveDomainSupport(meta, params.rendererReport);
    if (!isSkipped && supportLevel !== 'unsupported_2d') {
      totalExtractable += meta.targetCount;
    }
    const props = Object.values(spec14[meta.id] || {}) as any[];
    const hasProps = props.length > 0;
    const ext = hasProps ? props.filter((p) => p.classification !== 'missing').length : null;
    const inf = hasProps ? props.filter((p) => p.classification === 'inferred').length : null;
    const missing = isSkipped
      ? 0
      : hasProps
        ? props.filter((p) => p.classification === 'missing').length
        : supportLevel === 'unsupported_2d'
          ? 0
          : meta.targetCount;
    if (ext !== null) totalExtracted += ext;
    if (!isSkipped && supportLevel !== 'unsupported_2d') totalNeeded += missing;

    const gap = coverageGaps.find((g) => g.domain === meta.id);
    return {
      id: meta.id,
      name: meta.label,
      description: meta.description,
      extractedCount: ext,
      totalCount: meta.targetCount,
      neededCount: missing,
      inferredCount: inf,
      detectedState: state,
      supportLevel,
      isSkipped,
      dataNeededMessage:
        !isSkipped && missing > 0
          ? String(gap?.recommendedInput || DOMAIN_HINTS[meta.id] || 'Attach reference clips to extract this domain.').slice(0, 300)
          : null,
      ctaAction:
        !isSkipped && missing > 0
          ? {
              actionId: 'attach_reference_media' as const,
              label: 'Attach reference clips',
              params: { domain: meta.id },
              variant: 'secondary' as const,
            }
          : undefined,
      properties: props.slice(0, 40).map((p) => ({
        key: String(p.key || meta.id),
        label: String(p.label || p.key || 'Property'),
        classification: (['measured', 'observed', 'inferred', 'user_defined', 'missing'].includes(p.classification)
          ? p.classification
          : 'not_available') as any,
        valueText:
          p.value === null || p.value === undefined
            ? '—'
            : typeof p.value === 'object'
              ? JSON.stringify(p.value).slice(0, 280)
              : `${p.value}${p.unit ? ` ${p.unit}` : ''}`.slice(0, 280),
        evidenceLocation: formatServerEvidenceLocation(p, params.sources),
        rendererSupport: String(p.rendererSupport || 'unverified').slice(0, 60),
        confidenceText:
          p.confidence !== null && p.confidence !== undefined
            ? `${Math.round(Number(p.confidence) * 100)}%`
            : 'not available',
        ...(p.uncertainty ? { uncertainty: String(p.uncertainty).slice(0, 240) } : {}),
      })),
    };
  });

  const emitProgress =
    asksCapabilitiesOrProgress || params.hasVideoAttachments || jobRunning || (asksExtract && hasStyleOrJob);
  const emitStyle =
    (asksStyleArtifact || params.hasVideoAttachments || jobRunning || asksExtract) && hasStyleOrJob;
  const emitDomains =
    (asksMissingOrDomains || params.hasVideoAttachments || asksExtract) && hasStyleOrJob;

  const artifactsRaw: unknown[] = [];

  if (emitProgress) {
    const progress = params.intel?.progress;
    const caps = Array.isArray(params.capabilities) ? params.capabilities : [];
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-re-progress-${keyScope}`,
      type: 'progress_tracker',
      revision: Math.max(1, Number(params.currentRev?.revision_number ?? 1)),
      status: jobRunning ? 'streaming' : 'ready',
      title: 'Style Creation Tasks, QA & Analyzer',
      defaultOpen: asksCapabilitiesOrProgress || jobRunning,
      updatedAt: new Date().toISOString(),
      payload: {
        overallPct:
          typeof progress?.overallPct === 'number'
            ? progress.overallPct
            : typeof params.activeJob?.progress_pct === 'number'
              ? Math.min(100, Math.max(0, Math.round(params.activeJob.progress_pct)))
              : null,
        completedCount: typeof progress?.completedCount === 'number' ? progress.completedCount : null,
        totalApplicableCount:
          typeof progress?.totalApplicableCount === 'number' ? progress.totalApplicableCount : null,
        milestones: Array.isArray(progress?.milestones)
          ? progress.milestones.slice(0, 30).map((m: any) => ({
              key: String(m.key),
              label: String(m.label),
              pct: Number(m.pct ?? 0),
              status: m.status,
              ...(m.detail ? { detail: String(m.detail).slice(0, 240) } : {}),
            }))
          : [],
        capabilities: caps.slice(0, 50).map((c: any) => ({
          id: String(c.id),
          group: c.group ? String(c.group) : undefined,
          label: String(c.label),
          state: c.state,
          reason: c.reason ? String(c.reason).slice(0, 300) : undefined,
        })),
        activeJob: params.activeJob
          ? {
              id: String(params.activeJob.id),
              status: String(params.activeJob.status),
              currentStage: params.activeJob.current_stage ? String(params.activeJob.current_stage) : null,
              progressPct:
                typeof params.activeJob.progress_pct === 'number' ? params.activeJob.progress_pct : null,
            }
          : null,
        styleId: params.activeStyle?.id ?? null,
        evidenceCoveragePct:
          typeof params.intel?.coverage?.assessments?.evidenceCoverage?.pct === 'number'
            ? params.intel.coverage.assessments.evidenceCoverage.pct
            : null,
        rendererSupportedPct:
          typeof params.intel?.coverage?.assessments?.rendererCompatibility?.supportedPct === 'number'
            ? params.intel.coverage.assessments.rendererCompatibility.supportedPct
            : null,
        previewQaPassed: params.latestPreview ? Boolean(params.latestPreview.qa_passed) : null,
        approvalApproved: params.activeStyle ? Boolean(params.intel?.approval) : null,
        actions: hasStyleOrJob
          ? [
              {
                actionId: 'open_style_artifact',
                label: 'Style Artifact',
                params: { styleId: params.activeStyle?.id ?? null },
                variant: 'secondary',
              },
            ]
          : undefined,
      },
    });
  }

  if (emitStyle) {
    const visRaw = params.activeStyle?.visibility_intent ?? params.activeStyle?.visibility ?? null;
    const visibilityTag =
      visRaw === 'curated_public'
        ? 'Public Catalog'
        : visRaw === 'submitted_review' || visRaw === 'public_review'
          ? 'Public Review'
          : visRaw
            ? 'Private'
            : null;
    const ptRaw = params.activeStyle?.production_type ?? null;
    const revNum = params.currentRev?.revision_number ?? null;

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-re-style-${keyScope}`,
      type: 'style_artifact',
      revision: Math.max(1, Number(revNum ?? 1)),
      status: jobRunning ? 'streaming' : 'ready',
      title: params.activeStyle?.name || params.latestSet?.title || 'Video Style Extraction',
      defaultOpen: asksStyleArtifact,
      updatedAt: new Date().toISOString(),
      payload: {
        styleId: params.activeStyle?.id ?? null,
        styleName: params.activeStyle?.name || params.latestSet?.title || 'Video Style Extraction',
        description: params.activeStyle?.description ?? null,
        revisionLabel: revNum ? `Rev v${revNum}` : null,
        dimensionTag: ptRaw ? String(ptRaw).toUpperCase() : null,
        visibilityTag,
        styleCategory: params.activeStyle?.style_category ?? null,
        preferredTargetMode: params.activeStyle?.preferred_target_mode ?? null,
        extractedCount: hasSpecData ? totalExtracted : null,
        totalCount: hasSpecData ? totalTarget : null,
        neededCount: hasSpecData ? totalNeeded : null,
        evidenceCoveragePct:
          typeof params.intel?.coverage?.overallApplicableCoveragePct === 'number'
            ? params.intel.coverage.overallApplicableCoveragePct
            : null,
        rendererSupportedPct:
          typeof params.intel?.coverage?.assessments?.rendererCompatibility?.supportedPct === 'number'
            ? params.intel.coverage.assessments.rendererCompatibility.supportedPct
            : null,
        previewQaPassed: params.latestPreview ? Boolean(params.latestPreview.qa_passed) : null,
        approvalApproved: params.activeStyle ? Boolean(params.intel?.approval) : null,
        latestPreview: params.latestPreview
          ? {
              id: String(params.latestPreview.id),
              aspectRatio: (['9:16', '16:9', '1:1', '4:5'].includes(params.latestPreview.aspect_ratio)
                ? params.latestPreview.aspect_ratio
                : '9:16') as '9:16' | '16:9' | '1:1' | '4:5',
              durationSec:
                typeof params.latestPreview.measured_duration_sec === 'number'
                  ? params.latestPreview.measured_duration_sec
                  : typeof params.latestPreview.target_duration_sec === 'number'
                    ? params.latestPreview.target_duration_sec
                    : null,
              width: typeof params.latestPreview.width === 'number' ? params.latestPreview.width : null,
              height: typeof params.latestPreview.height === 'number' ? params.latestPreview.height : null,
              qaPassed: Boolean(params.latestPreview.qa_passed),
              testType: params.latestPreview.test_type ? String(params.latestPreview.test_type) : null,
            }
          : null,
        linkedDomainsArtifactId: `gen-re-domains-${keyScope}`,
      },
    });
  }

  if (emitDomains) {
    const needsData = hasSpecData ? totalNeeded > 0 : true;
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-re-domains-${keyScope}`,
      type: 'domain_intelligence',
      revision: Math.max(1, Number(params.currentRev?.revision_number ?? 1)),
      status: jobRunning ? 'streaming' : needsData ? 'needs_input' : 'ready',
      title: '14-Domain Style Intelligence',
      defaultOpen: asksMissingOrDomains || needsData,
      updatedAt: new Date().toISOString(),
      payload: {
        styleId: params.activeStyle?.id ?? null,
        styleName: params.activeStyle?.name ?? null,
        extractedCount: hasSpecData ? totalExtracted : null,
        extractableOnHostCount: params.rendererReport || hasSpecData ? totalExtractable : null,
        extractableTotalCount: params.rendererReport || hasSpecData ? totalTarget : null,
        dataNeededCount: hasSpecData ? totalNeeded : null,
        activeStage: jobRunning && params.activeJob?.current_stage ? String(params.activeJob.current_stage) : null,
        activeProgressPct:
          jobRunning && typeof params.activeJob?.progress_pct === 'number'
            ? params.activeJob.progress_pct
            : null,
        domains: domainItems,
      },
    });
  }

  const artRows = Array.isArray(params.analysisArtifacts) ? params.analysisArtifacts : [];
  const parsedAst = safeJson<Record<string, any> | null>(params.currentRev?.edit_ast_json, null);
  const conflictsList = safeJson<any[]>(params.currentRev?.conflicts_json, []);
  const recurrenceObj = safeJson<Record<string, any>>(params.currentRev?.recurrence_report_json, {});
  const limitationsList = safeJson<string[]>(params.currentRev?.limitations_json, []);

  const emitForensic =
    (asksForensic || asksExtract || params.hasVideoAttachments) &&
    hasStyleOrJob &&
    (params.sources.length > 0 || Boolean(parsedAst));
  if (emitForensic) {
    const forensicSources = params.sources.slice(0, 12).map((s) => {
      const report = safeJson<Record<string, any>>(s.per_video_analysis_json, {});
      const contactArt = artRows.find((a) => a.source_id === s.id && a.artifact_kind === 'contact_sheet');
      const motionArt = artRows.find((a) => a.source_id === s.id && a.artifact_kind === 'motion_strip');
      return {
        sourceId: String(s.id),
        filename: String(s.user_label || s.filename || s.original_name || s.id).slice(0, 180),
        role: String(s.source_role || 'overall').slice(0, 40),
        durationSec: typeof s.duration_sec === 'number' ? s.duration_sec : typeof report?.probe?.durationSec === 'number' ? report.probe.durationSec : null,
        width: typeof report?.probe?.width === 'number' ? report.probe.width : null,
        height: typeof report?.probe?.height === 'number' ? report.probe.height : null,
        contactSheetUrl: contactArt ? `/api/reverse-engineering/artifacts/${encodeURIComponent(String(contactArt.id))}/download` : null,
        motionStripUrl: motionArt ? `/api/reverse-engineering/artifacts/${encodeURIComponent(String(motionArt.id))}/download` : null,
        cutsCount: typeof report?.pacing?.cutCount === 'number' ? report.pacing.cutCount : null,
        avgShotSec: typeof report?.pacing?.avgShotSec === 'number' ? report.pacing.avgShotSec : null,
        bpmEstimate: typeof report?.audio?.rhythm?.bpmEstimate === 'number' ? report.audio.rhythm.bpmEstimate : null,
        beatAlignedCutRatio: typeof report?.audio?.beatAlignedCutRatio === 'number' ? report.audio.beatAlignedCutRatio : null,
        speakingWpm: report?.speechAsr?.available && typeof report.speechAsr.speakingWpm === 'number' ? report.speechAsr.speakingWpm : null,
        monochromeDetected: Boolean(report?.visual?.monochromeDetected),
        freezeFramesCount: typeof report?.timefx?.freezeFramesCount === 'number' ? report.timefx.freezeFramesCount : null,
        warnings: safeJson<string[]>(s.stream_warnings_json, []).slice(0, 8).map((w) => String(w).slice(0, 240)),
      };
    });

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-re-forensic-${keyScope}`,
      type: 'forensic_report',
      revision: Math.max(1, Number(params.currentRev?.revision_number ?? 1)),
      status: jobRunning ? 'streaming' : 'ready',
      title: `Forensic Media Report · ${params.activeStyle?.name || params.latestSet?.title || 'Reference Set'}`,
      defaultOpen: asksForensic,
      updatedAt: new Date().toISOString(),
      payload: {
        styleId: params.activeStyle?.id ?? null,
        setId: params.latestSet?.id ?? params.activeStyle?.analysis_set_id ?? null,
        styleName: String(params.activeStyle?.name || params.latestSet?.title || 'Reference Set').slice(0, 160),
        sources: forensicSources,
        conflicts: conflictsList.slice(0, 16).map((c) => ({
          dimension: String(c.dimension || 'general').slice(0, 80),
          severity: c.severity === 'warning' ? 'warning' : 'info',
          message: String(c.message || '').slice(0, 320),
          resolution: String(c.resolution || '').slice(0, 320),
        })),
        recurringTraits: Array.isArray(recurrenceObj?.recurringTraits)
          ? recurrenceObj.recurringTraits.slice(0, 16).map((t: any) => String(t).slice(0, 240))
          : [],
        limitations: limitationsList.slice(0, 16).map((l: any) => String(l).slice(0, 300)),
        editAstSummary: parsedAst?.pacing
          ? {
              tempo: String(parsedAst.pacing.tempo || 'balanced_modern').slice(0, 40),
              cutsPerMin: Number(parsedAst.pacing.cutsPerMin ?? 0),
              avgShotSec: Number(parsedAst.pacing.avgShotSec ?? 2),
              hookMaxSec: Number(parsedAst.pacing.hookMaxSec ?? 2),
              transitionPrimary: String(parsedAst.transitions?.primary || 'hard_cut').slice(0, 40),
              targetLufs: Number(parsedAst.audio?.targetLufs ?? -14),
              captionPosition: String(parsedAst.captions?.position || 'lower_third').slice(0, 40),
              paletteHexes: Array.isArray(parsedAst.color?.palette)
                ? parsedAst.color.palette.slice(0, 8).map((p: any) => String(p.hex || '')).filter(Boolean)
                : [],
            }
          : null,
      },
    });
  }

  const revList = Array.isArray(params.revisions) ? params.revisions : [];
  if (params.activeStyle && (params.latestProposal || (asksDiff && revList.length > 0))) {
    const prop = params.latestProposal;
    const rawDiffs = prop
      ? safeJson<any[]>(prop.after_summary_json?.diffs ?? prop.before_summary_json?.diffs, [])
      : safeJson<any[]>(params.currentRev?.diff_from_prev_json, []);
    const unsupported = prop ? safeJson<string[]>(prop.validation_errors_json, []) : [];
    const mappedStatus = prop?.status
      ? (['pending', 'applied', 'rejected', 'stale'].includes(prop.status) ? prop.status : 'pending')
      : 'history_only';
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-re-diff-${params.activeStyle.id}`,
      type: 'style_diff',
      revision: Math.max(1, Number(params.currentRev?.revision_number ?? 1)),
      status: mappedStatus === 'pending' ? 'needs_input' : 'ready',
      title: prop ? `Proposed Style Diff · ${params.activeStyle.name}` : `Revision History & AST Diffs · ${params.activeStyle.name}`,
      defaultOpen: true,
      updatedAt: new Date().toISOString(),
      payload: {
        styleId: String(params.activeStyle.id),
        styleName: String(params.activeStyle.name || 'Style Profile').slice(0, 160),
        proposalId: prop ? String(prop.id) : null,
        revisionNumber: Math.max(1, Number(params.currentRev?.revision_number ?? 1)),
        expectedBaseHash: String(prop?.expected_base_hash || params.currentRev?.content_hash || ''),
        promptText: prop?.prompt_text ? String(prop.prompt_text).slice(0, 600) : null,
        status: mappedStatus,
        diffs: (Array.isArray(rawDiffs) ? rawDiffs : []).slice(0, 30).map((d) => ({
          path: String(d.path || 'ast').slice(0, 120),
          before: String(d.before ?? '—').slice(0, 240),
          after: String(d.after ?? '—').slice(0, 240),
          rationale: String(d.rationale || '').slice(0, 300),
        })),
        unsupportedRequests: (Array.isArray(unsupported) ? unsupported : []).slice(0, 10).map((u) => String(u).slice(0, 280)),
        revisions: revList.slice(0, 15).map((r) => ({
          id: String(r.id),
          revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
          contentHash: String(r.content_hash || '').slice(0, 128),
          createdByKind: String(r.created_by_kind || 'extraction').slice(0, 40),
          changeSummary: String(r.change_summary || '').slice(0, 300),
          createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
        })),
      },
    });
  }

  if (asksLibrary && params.libraryData) {
    const ld = params.libraryData;
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-re-library-${params.conversationId}`,
      type: 'style_library',
      revision: Math.max(1, revList.length || 1),
      status: 'ready',
      title: ld.isAdmin ? 'Style Library, Templates & Curator Queue' : 'My Styles, Templates & Curated Catalog',
      defaultOpen: true,
      updatedAt: new Date().toISOString(),
      payload: {
        activeStyleId: params.activeStyle?.id ?? null,
        isAdmin: Boolean(ld.isAdmin),
        myStyles: (ld.myStyles || []).slice(0, 24).map((s: any) => ({
          id: String(s.id),
          name: String(s.name || 'Untitled Style').slice(0, 160),
          description: s.description ? String(s.description).slice(0, 400) : null,
          status: String(s.status || 'draft').slice(0, 40),
          visibility: String(s.visibility || 'private').slice(0, 40),
          milestonePct: typeof s.milestone_pct === 'number' ? s.milestone_pct : null,
          category: s.style_category || s.category ? String(s.style_category || s.category).slice(0, 80) : null,
          preferredTargetMode: s.preferred_target_mode === 'create' || s.preferred_target_mode === 'edit' ? s.preferred_target_mode : null,
        })),
        templates: (ld.templates || []).slice(0, 24).map((t: any) => ({
          id: String(t.id),
          name: String(t.name || 'Template').slice(0, 160),
          category: String(t.category || 'General').slice(0, 80),
          aspectRatio: String(t.default_aspect_ratio || '9:16').slice(0, 16),
          sourceStyleName: t.source_style_name ? String(t.source_style_name).slice(0, 160) : null,
          shotCount: typeof t.shot_count === 'number' ? t.shot_count : Array.isArray(t.slots_json) ? t.slots_json.length : 4,
        })),
        catalogStyles: (ld.catalogStyles || []).slice(0, 24).map((c: any) => ({
          id: String(c.id),
          name: String(c.name || 'Curated Style').slice(0, 160),
          category: c.category ? String(c.category).slice(0, 80) : null,
          description: String(c.description || '').slice(0, 400),
          aspectRatios: Array.isArray(c.aspectRatios) ? c.aspectRatios.slice(0, 6).map(String) : ['9:16'],
          videoUrl: c.previewVideo?.videoUrl ? String(c.previewVideo.videoUrl).slice(0, 400) : null,
          posterUrl: c.previewVideo?.posterUrl ? String(c.previewVideo.posterUrl).slice(0, 400) : null,
        })),
        adminSubmissions: ld.isAdmin
          ? (ld.adminSubmissions || []).slice(0, 24).map((sub: any) => ({
              id: String(sub.id),
              title: String(sub.title || 'Submission').slice(0, 160),
              description: sub.description ? String(sub.description).slice(0, 400) : null,
              category: String(sub.category || 'Reverse Engineered').slice(0, 80),
              status: String(sub.status || 'pending_review').slice(0, 40),
              authorEmail: sub.author_email ? String(sub.author_email).slice(0, 180) : null,
              previewUrl: sub.preview_id ? `/api/reverse-engineering/previews/${encodeURIComponent(String(sub.preview_id))}/media/video` : null,
            }))
          : [],
      },
    });
  }

  return sanitizeServerGenerativeArtifacts(artifactsRaw);
}

const VALID_EDIT_INTAKE_ROLES = new Set([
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
]);

export function buildServerEditGenerativeArtifacts(params: {
  conversationId: string;
  userPrompt: string;
  activeProject: {
    id: string;
    name: string;
    aspect_ratio?: string | null;
    target_duration_sec?: number | null;
  } | null;
  projectsList: Array<{
    id: string;
    title: string;
    aspectRatio: string;
    targetDurationSec?: number;
    mediaCount: number;
    analyzedMediaCount: number;
    currentStage: string;
    updatedAt?: string;
  }>;
  mediaRows: Array<{
    id: string;
    asset_id: string;
    original_name?: string | null;
    media_role?: string | null;
    source_origin?: string | null;
    is_flattened_warning?: boolean | number | null;
    rights_confirmed?: boolean | number | null;
    inspection_status?: string | null;
    mime?: string | null;
    detected_mime?: string | null;
    size?: number | null;
    duration?: number | null;
    width?: number | null;
    height?: number | null;
    duplicate_of_asset_id?: string | null;
    notes?: string | null;
    probe_json?: unknown;
    loudness_json?: unknown;
    silence_intervals_json?: unknown;
    frozen_intervals_json?: unknown;
    camera_type?: string | null;
    lighting_quality?: string | null;
    audio_quality?: string | null;
    stability_score?: number | null;
    sharpness_score?: number | null;
    subject_summary?: string | null;
    thumbnail_paths_json?: unknown;
  }>;
  segments?: Array<Record<string, any>>;
  transcripts?: Array<Record<string, any>>;
  searchMatches?: Array<Record<string, any>>;
  searchQuery?: string | null;
  justAnalyzed?: boolean;
  styleLibrary?: Array<Record<string, any>>;
  activeStyleDetail?: { style: Record<string, any>; revisions: Array<Record<string, any>> } | null;
  justExtractedStyle?: boolean;
  activeBrief?: Record<string, any> | null;
  activeStoryboard?: Record<string, any> | null;
  latestStoryboardRev?: Record<string, any> | null;
  storyboardRevisions?: Array<Record<string, any>>;
  latestApproval?: Record<string, any> | null;
  latestManifest?: Record<string, any> | null;
  latestGraph?: Record<string, any> | null;
  editJobs?: Array<Record<string, any>>;
  originalSources?: Array<{
    assetId: string;
    originalName: string;
    mediaRole: string;
    streamUrl: string;
  }>;
  workerStatus?: {
    workerEnabled: boolean;
    cloudConfigured: boolean;
    ffmpegAvailable: boolean;
    message: string;
  } | null;
  justGeneratedPlan?: boolean;
  justPatchedStoryboard?: boolean;
  activeTimeline?: Record<string, any> | null;
  timelineRevisions?: Array<Record<string, any>>;
  timelineProposals?: Array<Record<string, any>>;
  activeSelection?: Record<string, unknown> | null;
  justCreatedProposal?: boolean;
  cacheEntries?: Array<Record<string, any>>;
  beatAnalysis?: Record<string, any> | null;
  shortsCandidates?: Array<Record<string, any>>;
  platformExports?: Array<Record<string, any>>;
  readinessAudit?: Record<string, any> | null;
  intents: string[];
  hasAttachments: boolean;
  clarifications?: string[];
}): ServerGenerativeArtifact[] {
  const artifactsRaw: unknown[] = [];
  const lower = (params.userPrompt || '').toLowerCase();
  const timestamp = new Date().toISOString();
  const cid = params.conversationId || 'edit';

  const asksProjectPicker =
    !params.activeProject ||
    params.intents.includes('select_project') ||
    /\b(switch project|change project|select project|choose project|new project|list projects?|which project)\b/.test(lower);

  const normalizeRatio = (raw?: string | null): '9:16' | '16:9' | '1:1' | '4:5' =>
    raw === '16:9' || raw === '1:1' || raw === '4:5' ? raw : '9:16';

  if (asksProjectPicker) {
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-edit-projects-${cid}`,
      type: 'project_picker',
      revision: 1,
      status: params.activeProject ? 'ready' : 'needs_input',
      title: params.activeProject ? 'Edit Project Switcher' : 'Select or Create an Edit Project',
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        activeProjectId: params.activeProject?.id ?? null,
        conversationId: cid,
        projects: params.projectsList.slice(0, 24).map((p) => ({
          id: String(p.id),
          title: String(p.title || 'Untitled Project').slice(0, 160),
          aspectRatio: normalizeRatio(p.aspectRatio),
          targetDurationSec: typeof p.targetDurationSec === 'number' ? p.targetDurationSec : 30,
          mediaCount: Math.max(0, Number(p.mediaCount || 0)),
          analyzedMediaCount: Math.max(0, Number(p.analyzedMediaCount || 0)),
          currentStage: String(p.currentStage || 'media_intake').slice(0, 60),
          updatedAt: p.updatedAt ? String(p.updatedAt).slice(0, 64) : undefined,
        })),
        suggestedTitle: params.userPrompt.trim().slice(0, 48) || 'New Edit Project',
        suggestedAspectRatio: normalizeRatio(params.activeProject?.aspect_ratio),
      },
    });
  }

  if (params.activeProject) {
    const pid = params.activeProject.id;
    const mappedItems = params.mediaRows.slice(0, 40).map((m) => {
      const probe = safeJson<Record<string, any>>(m.probe_json, {});
      const roleRaw = String(m.media_role || 'raw_footage');
      const mediaRole = VALID_EDIT_INTAKE_ROLES.has(roleRaw) ? roleRaw : 'other';
      const originRaw = String(m.source_origin || 'uploaded');
      const sourceOrigin =
        originRaw === 'native_framora_project' || originRaw === 'flattened_import'
          ? originRaw
          : 'uploaded';
      const statusRaw = String(m.inspection_status || 'pending');
      const inspectionStatus =
        statusRaw === 'inspecting' || statusRaw === 'ready' || statusRaw === 'failed'
          ? statusRaw
          : 'pending';
      return {
        mediaId: String(m.id),
        assetId: String(m.asset_id),
        originalName: String(m.original_name || m.asset_id).slice(0, 200),
        mediaRole,
        sourceOrigin,
        isFlattenedWarning: Boolean(m.is_flattened_warning),
        rightsConfirmed: Boolean(m.rights_confirmed),
        inspectionStatus,
        mime: (m.detected_mime || m.mime) ? String(m.detected_mime || m.mime).slice(0, 120) : null,
        sizeBytes: typeof m.size === 'number' && m.size >= 0 ? Math.round(m.size) : null,
        durationSec:
          typeof probe.duration === 'number' && Number.isFinite(probe.duration)
            ? Number(probe.duration)
            : typeof m.duration === 'number' && Number.isFinite(m.duration)
              ? Number(m.duration)
              : null,
        width:
          typeof probe.width === 'number'
            ? Math.max(0, Math.round(probe.width))
            : typeof m.width === 'number'
              ? Math.max(0, Math.round(m.width))
              : null,
        height:
          typeof probe.height === 'number'
            ? Math.max(0, Math.round(probe.height))
            : typeof m.height === 'number'
              ? Math.max(0, Math.round(m.height))
              : null,
        duplicateOfAssetId: m.duplicate_of_asset_id ? String(m.duplicate_of_asset_id) : null,
        notes: m.notes ? String(m.notes).slice(0, 400) : null,
      };
    });

    const hasPrimaryFootage = mappedItems.some((i) =>
      ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(i.mediaRole),
    );
    const hasBroll = mappedItems.some((i) => i.mediaRole === 'b_roll');
    const hasAudio = mappedItems.some((i) => ['voiceover', 'music', 'sound_effect'].includes(i.mediaRole));
    const hasReference = mappedItems.some((i) => ['reference_video', 'reference_image'].includes(i.mediaRole));
    const hasGraphicsOrCaptions = mappedItems.some((i) =>
      ['image_graphic', 'logo_watermark', 'font_file', 'other'].includes(i.mediaRole),
    );
    const hasFlattenedVideo = mappedItems.some((i) => i.isFlattenedWarning || i.mediaRole === 'flattened_video');
    const unconfirmedRights = mappedItems.filter((i) => !i.rightsConfirmed);
    const readyToAnalyzeCount = mappedItems.filter((i) => i.inspectionStatus === 'pending' || i.inspectionStatus === 'failed').length;
    const analyzedCount = mappedItems.filter((i) => i.inspectionStatus === 'ready').length;

    const warnings: string[] = [];
    if (hasFlattenedVideo) {
      warnings.push(
        'Flattened imported video detected: internal editable project layers are absent unless separately attached. Edits apply surface cuts, speed, overlays, captions, color, and audio non-destructively.',
      );
    }
    if (unconfirmedRights.length > 0) {
      warnings.push(
        `${unconfirmedRights.length} uploaded asset(s) require explicit creator usage-rights confirmation before style extraction or final editing.`,
      );
    }
    const duplicates = mappedItems.filter((i) => Boolean(i.duplicateOfAssetId));
    if (duplicates.length > 0) {
      warnings.push(`${duplicates.length} duplicate checksum asset(s) flagged against existing project footage.`);
    }

    const asksIntakeOrEmpty =
      mappedItems.length === 0 ||
      params.hasAttachments ||
      params.intents.includes('manage_media_intake') ||
      params.intents.includes('analyze_footage') ||
      params.intents.includes('project_overview') ||
      params.intents.includes('clarify_missing_input') ||
      readyToAnalyzeCount > 0 ||
      unconfirmedRights.length > 0;

    if (asksIntakeOrEmpty) {
      const intakeActions: Array<{
        actionId: (typeof ALLOWED_ARTIFACT_ACTION_IDS)[number];
        label: string;
        params?: Record<string, string | number | boolean | null>;
        disabled?: boolean;
        variant?: 'primary' | 'secondary' | 'subtle';
      }> = [
        {
          actionId: 'open_edit_media_picker',
          label: mappedItems.length === 0 ? 'Upload Footage & Media' : 'Add More Media',
          params: { projectId: pid },
          variant: mappedItems.length === 0 ? 'primary' : 'secondary',
        },
      ];
      if (mappedItems.length > 0) {
        intakeActions.push({
          actionId: 'start_footage_analysis',
          label: readyToAnalyzeCount > 0 ? `Inspect Footage (${readyToAnalyzeCount} pending)` : 'Re-run Footage Inspection',
          params: { projectId: pid },
          disabled: unconfirmedRights.length > 0,
          variant: readyToAnalyzeCount > 0 ? 'primary' : 'subtle',
        });
      }

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-intake-${pid}`,
        type: 'media_intake',
        revision: Math.max(1, mappedItems.length + analyzedCount),
        status: mappedItems.length === 0 || unconfirmedRights.length > 0 ? 'needs_input' : 'ready',
        title: `Media Intake · ${params.activeProject.name}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          aspectRatio: normalizeRatio(params.activeProject.aspect_ratio),
          totalAssetsCount: mappedItems.length,
          readyToAnalyzeCount,
          analyzedCount,
          hasPrimaryFootage,
          hasBroll,
          hasAudio,
          hasReference,
          hasGraphicsOrCaptions,
          hasFlattenedVideo,
          allRightsConfirmed: unconfirmedRights.length === 0,
          items: mappedItems,
          warnings: warnings.slice(0, 12),
          suggestedPrompts:
            mappedItems.length === 0
              ? [
                  'Upload talking-head raw footage and trim silent pauses into a 30s 9:16 short',
                  'Analyze my B-roll + reference video to match its pacing and color grade',
                ]
              : [
                  'Inspect all footage, detect silences, and propose a source-grounded edit plan',
                  'Create a 9:16 tight cut removing pauses with lower-third captions',
                ],
          actions: intakeActions,
        },
      });
    }

    if (hasFlattenedVideo) {
      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-flattened-notice-${pid}`,
        type: 'notice',
        revision: 1,
        status: 'ready',
        title: 'Flattened Video Editing Boundary',
        defaultOpen: false,
        updatedAt: timestamp,
        payload: {
          severity: 'warning',
          text: 'One or more uploaded videos are flattened exports rather than layered FRAMORA native projects. FRAMORA cannot reconstruct missing internal layers unless original stems/overlays are attached separately, and applies non-destructive surface cuts, B-roll overlays, captions, color, and audio mixing.',
        },
      });
    }

    const segRows = Array.isArray(params.segments) ? params.segments : [];
    const trRows = Array.isArray(params.transcripts) ? params.transcripts : [];
    const asksAnalysis =
      Boolean(params.justAnalyzed) ||
      params.intents.includes('analyze_footage') ||
      params.intents.includes('remove_silences_fillers') ||
      params.intents.includes('project_overview') ||
      (analyzedCount > 0 && /\b(analy|inspect|telemetry|transcript|silence|shot|take|freeze|black|lufs)\b/.test(lower));

    if (asksAnalysis && params.mediaRows.length > 0) {
      const trByAsset = new Map<string, any>();
      for (const t of trRows) {
        if (t?.asset_id) trByAsset.set(String(t.asset_id), t);
      }
      const segsByMedia = new Map<string, any[]>();
      for (const s of segRows) {
        const key = String(s.media_id || '');
        if (!key) continue;
        const arr = segsByMedia.get(key) || [];
        arr.push(s);
        segsByMedia.set(key, arr);
      }

      const analyzedAssets = params.mediaRows.slice(0, 24).map((m) => {
        const probe = safeJson<Record<string, any>>(m.probe_json, {});
        const loud = safeJson<Record<string, any>>(m.loudness_json, {});
        const silences = safeJson<any[]>(m.silence_intervals_json, []);
        const freezes = safeJson<any[]>(m.frozen_intervals_json, []);
        const blackFrames = Array.isArray(probe.blackFrames) ? probe.blackFrames : [];
        const thumbPaths = safeJson<string[]>(m.thumbnail_paths_json, []);
        const thumbUrls = thumbPaths
          .slice(0, 6)
          .map((_, idx) => `/api/edit/projects/${encodeURIComponent(pid)}/media/${encodeURIComponent(String(m.id))}/thumbnail/${idx}`);
        const tr = trByAsset.get(String(m.asset_id));
        const trStatus = tr?.status === 'ready' ? 'ready' : tr?.status === 'blocked' ? 'blocked' : 'pending';
        const truePeak = typeof loud.truePeakDbtp === 'number' ? Number(loud.truePeakDbtp) : null;
        const rawSegs = (segsByMedia.get(String(m.id)) || []).slice(0, 20);

        return {
          mediaId: String(m.id),
          assetId: String(m.asset_id),
          originalName: String(m.original_name || m.asset_id).slice(0, 200),
          mediaRole: String(m.media_role || 'raw_footage').slice(0, 40),
          inspectionStatus: (['pending', 'inspecting', 'ready', 'failed'].includes(String(m.inspection_status))
            ? String(m.inspection_status)
            : 'pending') as 'pending' | 'inspecting' | 'ready' | 'failed',
          durationSec:
            typeof probe.duration === 'number'
              ? Number(probe.duration)
              : typeof m.duration === 'number'
                ? Number(m.duration)
                : null,
          width: typeof probe.width === 'number' ? Math.max(0, Math.round(probe.width)) : m.width ?? null,
          height: typeof probe.height === 'number' ? Math.max(0, Math.round(probe.height)) : m.height ?? null,
          fps: typeof probe.fps === 'number' ? Math.max(0, Math.min(240, Number(probe.fps))) : null,
          videoCodec: probe.videoCodec ? String(probe.videoCodec).slice(0, 48) : null,
          audioCodec: probe.audioCodec ? String(probe.audioCodec).slice(0, 48) : null,
          pixelFormat: probe.pixelFormat ? String(probe.pixelFormat).slice(0, 48) : null,
          sampleRate: typeof probe.sampleRate === 'number' ? Math.max(0, Math.round(probe.sampleRate)) : null,
          channels: typeof probe.channels === 'number' ? Math.max(0, Math.round(probe.channels)) : null,
          cameraType: m.camera_type ? String(m.camera_type).slice(0, 80) : null,
          lightingQuality: m.lighting_quality ? String(m.lighting_quality).slice(0, 60) : null,
          audioQuality: m.audio_quality ? String(m.audio_quality).slice(0, 60) : null,
          stabilityScore: typeof m.stability_score === 'number' ? Math.max(0, Math.min(1, Number(m.stability_score))) : null,
          sharpnessScore: typeof m.sharpness_score === 'number' ? Math.max(0, Math.min(1, Number(m.sharpness_score))) : null,
          integratedLufs: typeof loud.integratedLufs === 'number' ? Number(loud.integratedLufs) : null,
          truePeakDbtp: truePeak,
          silenceCount: silences.length,
          freezeCount: freezes.length,
          blackFrameCount: blackFrames.length,
          clippingDetected: Boolean(loud.clippingDetected || (truePeak !== null && truePeak >= -0.1)),
          subjectSummary: m.subject_summary ? String(m.subject_summary).slice(0, 240) : null,
          thumbnailUrls: thumbUrls,
          transcriptStatus: trStatus as 'ready' | 'blocked' | 'pending',
          transcriptProvider: tr?.provider ? String(tr.provider).slice(0, 60) : null,
          transcriptBlockedReason: tr?.blocked_reason ? String(tr.blocked_reason).slice(0, 300) : null,
          transcriptExcerpt: tr?.full_text ? String(tr.full_text).slice(0, 500) : null,
          segments: rawSegs.map((s: any) => {
            const meta = safeJson<Record<string, any>>(s.metadata_json, {});
            const tags = safeJson<string[]>(s.tags_json, []);
            const thumbIdx = thumbPaths.findIndex((p) => p === s.thumbnail_path);
            return {
              id: String(s.id),
              mediaId: String(s.media_id),
              assetId: String(s.asset_id),
              segmentIndex: Math.max(0, Number(s.segment_index ?? 0)),
              startSec: Math.max(0, Number(s.start_sec ?? 0)),
              endSec: Math.max(0, Number(s.end_sec ?? 0)),
              durationSec: Math.max(0, Number(s.duration_sec ?? 0)),
              segmentKind: String(s.segment_kind || 'scene').slice(0, 40),
              cameraFraming: String(s.camera_framing || 'medium').slice(0, 60),
              visualSummary: String(s.visual_summary || '').slice(0, 240),
              confidence: typeof meta.confidence === 'number' ? Math.max(0, Math.min(1, meta.confidence)) : 0.78,
              qualityScore: Math.max(0, Math.min(1, Number(s.quality_score ?? 0.5))),
              energyScore: Math.max(0, Math.min(1, Number(s.energy_score ?? 0.5))),
              isBestTake: Boolean(s.is_best_take),
              tags: (Array.isArray(tags) ? tags : []).slice(0, 12).map((t) => String(t).slice(0, 48)),
              thumbnailUrl:
                thumbIdx >= 0
                  ? `/api/edit/projects/${encodeURIComponent(pid)}/media/${encodeURIComponent(String(m.id))}/thumbnail/${thumbIdx}`
                  : null,
            };
          }),
        };
      });

      const readyTrCount = analyzedAssets.filter((a) => a.transcriptStatus === 'ready').length;
      const blockedTrCount = analyzedAssets.filter((a) => a.transcriptStatus === 'blocked').length;

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-analysis-${pid}`,
        type: 'footage_analysis',
        revision: Math.max(1, analyzedCount + segRows.length),
        status: readyToAnalyzeCount > 0 ? 'needs_input' : 'ready',
        title: `Footage Intelligence · ${params.activeProject.name}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          inspectedAssetsCount: analyzedCount,
          totalAssetsCount: mappedItems.length,
          totalSegmentsCount: segRows.length,
          transcriptsReadyCount: readyTrCount,
          transcriptsBlockedCount: blockedTrCount,
          assets: analyzedAssets,
          actions: [
            {
              actionId: 'start_footage_analysis',
              label: readyToAnalyzeCount > 0 ? `Inspect ${readyToAnalyzeCount} Pending Asset(s)` : 'Re-inspect All Footage',
              params: { projectId: pid },
              disabled: unconfirmedRights.length > 0,
              variant: readyToAnalyzeCount > 0 ? 'primary' : 'secondary',
            },
          ],
        },
      });
    }

    const asksSearch =
      params.intents.includes('search_media') ||
      params.intents.includes('match_broll') ||
      (Array.isArray(params.searchMatches) && params.searchMatches.length > 0);

    if (asksSearch) {
      const searchHits = (Array.isArray(params.searchMatches) ? params.searchMatches : []).slice(0, 24).map((hit: any) => ({
        mediaId: String(hit.mediaId || ''),
        assetId: String(hit.assetId || ''),
        segmentId: hit.segmentId ? String(hit.segmentId) : null,
        originalName: String(hit.originalName || hit.assetId || 'Clip').slice(0, 200),
        mediaRole: hit.mediaRole ? String(hit.mediaRole).slice(0, 40) : null,
        startSec: Math.max(0, Number(hit.startSec ?? 0)),
        endSec: Math.max(0, Number(hit.endSec ?? 0)),
        matchReason: String(hit.matchReason || 'Matched segment').slice(0, 280),
        score: Math.max(0, Math.min(10, Number(hit.score ?? 0))),
        matchSource: (hit.matchSource === 'transcript' || hit.matchSource === 'combined'
          ? hit.matchSource
          : 'visual_segment') as 'visual_segment' | 'transcript' | 'combined',
        isBestTake: Boolean(hit.isBestTake),
        cameraFraming: hit.cameraFraming ? String(hit.cameraFraming).slice(0, 60) : null,
        qualityScore: typeof hit.qualityScore === 'number' ? Math.max(0, Math.min(1, hit.qualityScore)) : null,
        thumbnailUrl: hit.thumbnailUrl ? String(hit.thumbnailUrl).slice(0, 320) : null,
      }));

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-search-${pid}`,
        type: 'media_search',
        revision: Math.max(1, searchHits.length + 1),
        status: 'ready',
        title: `Media Search · ${params.searchQuery || params.userPrompt.slice(0, 40)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          query: String(params.searchQuery || params.userPrompt).slice(0, 240),
          mediaRoleFilter: null,
          minQuality: null,
          bestOnly: false,
          totalIndexedSegments: segRows.length,
          totalIndexedTranscripts: trRows.filter((t) => t?.status === 'ready').length,
          matches: searchHits,
          actions: [
            {
              actionId: 'start_footage_analysis',
              label: 'Inspect Unindexed Footage',
              params: { projectId: pid },
              variant: 'secondary',
            },
          ],
        },
      });
    }

    const asksStyle =
      Boolean(params.justExtractedStyle) ||
      params.intents.includes('analyze_reference_style') ||
      params.intents.includes('color_grade') ||
      /\b(style recipe|reference style|color grade|cinematic look|compare styles?|clone style)\b/.test(lower);

    if (asksStyle) {
      const refMediaRows = params.mediaRows
        .filter((m) => m.media_role === 'reference_video' || m.media_role === 'reference_image')
        .slice(0, 20)
        .map((m) => ({
          mediaId: String(m.id),
          assetId: String(m.asset_id),
          originalName: String(m.original_name || m.asset_id).slice(0, 200),
          mediaRole: String(m.media_role || 'reference_video').slice(0, 40),
          rightsConfirmed: Boolean(m.rights_confirmed),
          durationSec: typeof m.duration === 'number' ? Number(m.duration) : null,
        }));
      const detailStyle = params.activeStyleDetail?.style ?? null;
      const detailRevs = Array.isArray(params.activeStyleDetail?.revisions) ? params.activeStyleDetail!.revisions : [];
      const latestRev = detailRevs[0] ?? null;

      let activeRecipeObj: z.infer<typeof serverEditStyleRecipePayloadSchema>['activeRecipe'] = null;
      if (detailStyle && latestRev) {
        const pr = safeJson<Record<string, any>>(latestRev.pacing_rules_json, {});
        const tr = safeJson<Record<string, any>>(latestRev.transition_rules_json, {});
        const cg = safeJson<Record<string, any>>(latestRev.color_grade_json, {});
        const tc = safeJson<Record<string, any>>(latestRev.typography_caption_json, {});
        const am = safeJson<Record<string, any>>(latestRev.audio_mix_rules_json, {});
        const bf = safeJson<Record<string, any>>(latestRev.broll_frequency_json, {});
        const evList = safeJson<any[]>(latestRev.source_evidence_json, []);
        const cfList = safeJson<any[]>(latestRev.conflicts_json, []);
        const rolesList = safeJson<any[]>(latestRev.reference_roles_json, []);
        const appMode =
          detailStyle.application_mode === 'enhanced_style' ||
          detailStyle.application_mode === 'original_interpretation' ||
          detailStyle.application_mode === 'custom_hybrid'
            ? detailStyle.application_mode
            : 'close_style_match';

        activeRecipeObj = {
          id: String(detailStyle.id),
          name: String(detailStyle.name || 'Editing Style Recipe').slice(0, 160),
          description: String(detailStyle.description || '').slice(0, 600),
          applicationMode: appMode,
          isArchived: Boolean(detailStyle.is_archived),
          rightsConfirmed: Boolean(detailStyle.rights_confirmed),
          currentRevisionId: detailStyle.current_revision_id ? String(detailStyle.current_revision_id) : null,
          approvedRevisionId: detailStyle.approved_revision_id ? String(detailStyle.approved_revision_id) : null,
          revisionNumber: Math.max(1, Number(latestRev.revision_number ?? 1)),
          contentHash: String(latestRev.content_hash || ''),
          confidenceScore: Math.max(0, Math.min(1, Number(latestRev.confidence_score ?? 0.75))),
          referenceRoles: (Array.isArray(rolesList) ? rolesList : []).slice(0, 12).map((r: any) => ({
            assetId: String(r.assetId || ''),
            role: String(r.role || 'overall').slice(0, 40),
          })),
          pacingRules: {
            avgShotSec: Math.max(0.1, Number(pr.avgShotSec ?? 2.2)),
            cutsPerMin: Math.max(0, Number(pr.cutsPerMin ?? 24)),
            tempo: String(pr.tempo || 'balanced_modern').slice(0, 60),
            silenceGapMaxSec: Math.max(0, Number(pr.silenceGapMaxSec ?? 0.45)),
            hookMaxSec: Math.max(0.5, Number(pr.hookMaxSec ?? 3.5)),
          },
          transitionRules: {
            primary: String(tr.primary || 'hard_cut').slice(0, 40),
            crossfadeDurationSec: Math.max(0, Math.min(5, Number(tr.crossfadeDurationSec ?? 0.25))),
            allowed: (Array.isArray(tr.allowed) ? tr.allowed : ['cut', 'crossfade']).slice(0, 8).map(String),
          },
          colorGrade: {
            palette: (Array.isArray(cg.palette) ? cg.palette : []).slice(0, 8).map((p: any) => ({
              hex: String(p.hex || '#141413').slice(0, 16),
              share: Math.max(0, Math.min(1, Number(p.share ?? 0.2))),
            })),
            targetBrightness: Math.max(0, Math.min(1, Number(cg.targetBrightness ?? 0.5))),
            targetContrast: Math.max(0, Math.min(1, Number(cg.targetContrast ?? 0.18))),
            saturationBoost: Math.max(0, Math.min(3, Number(cg.saturationBoost ?? 1))),
          },
          typographyCaption: {
            placement: String(tc.placement || 'lower_third_safe').slice(0, 60),
            fontStyle: String(tc.fontStyle || 'clean_sans_bold').slice(0, 60),
            maxWordsPerLine: Math.max(1, Math.min(20, Math.round(Number(tc.maxWordsPerLine ?? 5)))),
            highlightAccent: Boolean(tc.highlightAccent ?? true),
          },
          audioMixRules: {
            targetLufs: Math.max(-60, Math.min(0, Number(am.targetLufs ?? -14))),
            maxTruePeakDbtp: Math.max(-30, Math.min(0, Number(am.maxTruePeakDbtp ?? -1))),
            duckingDb: Math.max(-48, Math.min(0, Number(am.duckingDb ?? -16))),
            voicePriority: Boolean(am.voicePriority ?? true),
          },
          brollFrequency: {
            intervalSec: Math.max(0.5, Math.min(120, Number(bf.intervalSec ?? 4))),
            minCoverageRatio: Math.max(0, Math.min(1, Number(bf.minCoverageRatio ?? 0.35))),
          },
          sourceEvidence: (Array.isArray(evList) ? evList : []).slice(0, 12).map((ev: any) => ({
            assetId: String(ev.assetId || ''),
            filename: String(ev.filename || 'Reference').slice(0, 200),
            role: String(ev.role || 'overall').slice(0, 40),
            durationSec: Math.max(0, Number(ev.durationSec ?? 0)),
            cutCount: Math.max(0, Math.round(Number(ev.cutCount ?? 0))),
            avgShotSec: Math.max(0, Number(ev.avgShotSec ?? 0)),
            cutsPerMin: Math.max(0, Number(ev.cutsPerMin ?? 0)),
            sourceTimestamps: Array.isArray(ev.cutTimestamps)
              ? ev.cutTimestamps.slice(0, 24).map((t: any) => Math.max(0, Number(t)))
              : undefined,
          })),
          conflicts: (Array.isArray(cfList) ? cfList : []).slice(0, 12).map((c) => String(c).slice(0, 320)),
          unsupportedCharacteristics: [
            'Custom third-party brand fonts and layered proprietary motion templates are not cloned verbatim from flattened MP4 references.',
            'Optical-flow pan/tilt tracking velocity is estimated conservatively until manual review.',
          ],
          copyrightNotice:
            'Style-only pattern extraction: source reference frames, music, voices, and logos are never copied into your project.',
        };
      }

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-style-${pid}`,
        type: 'edit_style_recipe',
        revision: Math.max(1, Number(activeRecipeObj?.revisionNumber ?? 1) + (params.styleLibrary?.length ?? 0)),
        status: !activeRecipeObj && refMediaRows.length === 0 ? 'needs_input' : 'ready',
        title: activeRecipeObj
          ? `Editing Style Recipe · ${activeRecipeObj.name}`
          : `Reference Style Extraction · ${params.activeProject.name}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          activeStyleId: activeRecipeObj?.id ?? null,
          referenceAssets: refMediaRows,
          activeRecipe: activeRecipeObj,
          revisions: detailRevs.slice(0, 20).map((r: any) => ({
            id: String(r.id),
            revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
            changeSummary: String(r.change_summary || '').slice(0, 240),
            contentHash: String(r.content_hash || ''),
            confidenceScore: Math.max(0, Math.min(1, Number(r.confidence_score ?? 0.75))),
            createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
          })),
          savedLibrary: (Array.isArray(params.styleLibrary) ? params.styleLibrary : []).slice(0, 24).map((s: any) => ({
            id: String(s.id),
            name: String(s.name || 'Saved Recipe').slice(0, 160),
            applicationMode: String(s.application_mode || 'close_style_match').slice(0, 40),
            isArchived: Boolean(s.is_archived),
            currentRevisionId: s.current_revision_id ? String(s.current_revision_id) : null,
            updatedAt: s.updated_at ? String(s.updated_at).slice(0, 64) : undefined,
          })),
          actions: [
            {
              actionId: 'open_edit_media_picker',
              label: refMediaRows.length === 0 ? 'Upload Reference Video / Image' : 'Add More References',
              params: { projectId: pid },
              variant: refMediaRows.length === 0 ? 'primary' : 'secondary',
            },
          ],
        },
      });
    }

    const asksEditPlan =
      Boolean(params.justGeneratedPlan) ||
      params.intents.some((i) =>
        i === 'create_edit_brief' ||
        i === 'remove_silences_fillers' ||
        i === 'match_broll' ||
        i === 'generate_storyboard' ||
        i === 'edit_audio_mix' ||
        i === 'edit_captions' ||
        i === 'color_grade' ||
        i === 'repurpose_shorts',
      ) ||
      (Boolean(params.activeBrief || params.latestStoryboardRev) && params.intents.includes('project_overview')) ||
      /\b(edit plan|edit brief|director|cut plan|b-?roll match|missing footage|audio mix|ducking)\b/.test(lower);

    if (asksEditPlan) {
      const briefRow = params.activeBrief ?? null;
      const sbRow = params.activeStoryboard ?? null;
      const sbRev = params.latestStoryboardRev ?? null;
      const hierarchy = safeJson<Record<string, any>>(sbRev?.hierarchy_json, {});
      const rawCuts = safeJson<any[]>(sbRev?.cut_decisions_json, []);
      const rawBrollMatches = safeJson<any[]>(sbRev?.broll_matches_json, []);
      const rawMissing = safeJson<any[]>(sbRev?.missing_footage_json, []);
      const nameByAsset = new Map<string, string>(
        params.mediaRows.map((m) => [String(m.asset_id), String(m.original_name || m.asset_id)]),
      );

      const allShots: any[] = [];
      for (const seq of Array.isArray(hierarchy?.sequences) ? hierarchy.sequences : []) {
        for (const scn of Array.isArray(seq?.scenes) ? seq.scenes : []) {
          for (const sh of Array.isArray(scn?.shots) ? scn.shots : []) {
            allShots.push(sh);
          }
        }
      }
      const shotById = new Map<string, any>(allShots.map((s) => [String(s.id), s]));

      const cutDecisions = rawCuts
        .slice(0, 36)
        .map((c: any) => {
          if (c?.action === 'trim_silence' && Array.isArray(c.removedRangeSec)) {
            const st = Math.max(0, Number(c.removedRangeSec[0] ?? 0));
            const en = Math.max(st, Number(c.removedRangeSec[1] ?? st));
            return {
              kind: 'trim_silence' as const,
              shotId: null,
              assetId: String(c.assetId || ''),
              assetName: nameByAsset.get(String(c.assetId || ''))?.slice(0, 200),
              startSec: st,
              endSec: en,
              durationSec: Number((en - st).toFixed(2)),
              reason: String(c.reason || 'Removed silence interval').slice(0, 300),
            };
          }
          const st = Math.max(0, Number(c?.inSec ?? 0));
          const en = Math.max(st, Number(c?.outSec ?? st));
          return {
            kind: (c?.kind === 'pace_slice' ? 'pace_slice' : 'keep') as 'keep' | 'pace_slice',
            shotId: c?.shotId ? String(c.shotId) : null,
            assetId: String(c?.assetId || ''),
            assetName: nameByAsset.get(String(c?.assetId || ''))?.slice(0, 200),
            startSec: st,
            endSec: en,
            durationSec: Number((en - st).toFixed(2)),
            reason: String(c?.reason || 'Retained source shot').slice(0, 300),
          };
        })
        .filter((c) => c.assetId.length > 0);

      const brollMatches = rawBrollMatches
        .slice(0, 24)
        .map((bm: any, idx: number) => {
          const sh = bm?.shotId ? shotById.get(String(bm.shotId)) : allShots[Number(bm?.shotOrder ?? idx + 1) - 1];
          return {
            shotId: String(bm?.shotId || sh?.id || `shot-${idx + 1}`),
            shotOrder: Math.max(1, Number(bm?.shotOrder ?? sh?.order ?? idx + 1)),
            shotTitle: String(bm?.shotTitle || sh?.title || `Shot ${idx + 1}`).slice(0, 200),
            targetInSec: Math.max(0, Number(sh?.inSec ?? bm?.targetInSec ?? 0)),
            targetOutSec: Math.max(0, Number(sh?.outSec ?? bm?.targetOutSec ?? 2.5)),
            brollAssetId: bm?.brollAssetId ? String(bm.brollAssetId) : null,
            brollName: bm?.brollName ? String(bm.brollName).slice(0, 200) : null,
            brollInSec: Math.max(0, Number(bm?.brollInSec ?? sh?.brollInSec ?? 0)),
            brollOutSec: Math.max(0, Number(bm?.brollOutSec ?? sh?.brollOutSec ?? 2.5)),
            relevanceScore: Math.max(0, Math.min(10, Number(bm?.relevanceScore ?? 7.5))),
            reason: String(bm?.reason || 'Matched B-roll cutaway').slice(0, 300),
            alternatives: (Array.isArray(bm?.alternatives) ? bm.alternatives : []).slice(0, 6).map((alt: any) => ({
              assetId: String(alt.assetId || ''),
              name: String(alt.name || alt.assetId || 'Clip').slice(0, 200),
              score: Math.max(0, Math.min(10, Number(alt.score ?? 5))),
              reason: String(alt.reason || 'Alternative cutaway').slice(0, 260),
              suggestedInSec: Math.max(0, Number(alt.suggestedInSec ?? 0)),
              suggestedOutSec: Math.max(0.25, Number(alt.suggestedOutSec ?? 2.5)),
            })),
          };
        })
        .filter((bm) => bm.shotId.length > 0);

      const brollAssets = params.mediaRows
        .filter((m) => m.media_role === 'b_roll' || m.media_role === 'image_graphic')
        .slice(0, 24)
        .map((m) => {
          const pr = safeJson<Record<string, any>>(m.probe_json, {});
          return {
            assetId: String(m.asset_id),
            name: String(m.original_name || m.asset_id).slice(0, 200),
            mediaRole: String(m.media_role || 'b_roll').slice(0, 40),
            durationSec: typeof pr.duration === 'number' ? Number(pr.duration) : typeof m.duration === 'number' ? Number(m.duration) : null,
          };
        });

      const activeStyleRev = params.activeStyleDetail?.revisions?.[0] ?? null;
      const styPacing = safeJson<Record<string, any>>(activeStyleRev?.pacing_rules_json, {});
      const styTrans = safeJson<Record<string, any>>(activeStyleRev?.transition_rules_json, {});
      const styColor = safeJson<Record<string, any>>(activeStyleRev?.color_grade_json, {});
      const styAudio = safeJson<Record<string, any>>(activeStyleRev?.audio_mix_rules_json, {});

      const voiceCount = params.mediaRows.filter((m) => m.media_role === 'voiceover' || ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(String(m.media_role))).length;
      const musicCount = params.mediaRows.filter((m) => m.media_role === 'music').length;
      const sfxCount = params.mediaRows.filter((m) => m.media_role === 'sound_effect').length;
      const audioNotes: string[] = [];
      if (musicCount === 0) audioNotes.push('No separate music bed uploaded; dialogue/SFX normalize to target LUFS.');
      if (voiceCount > 0 && musicCount > 0) audioNotes.push('Sidechain music ducking enabled under spoken speech segments.');
      if (sfxCount > 0) audioNotes.push(`${sfxCount} SFX stem(s) available for transition hits.`);

      const briefClarifications = safeJson<any[]>(briefRow?.clarification_questions_json, []);
      const activeStylesList = (Array.isArray(params.styleLibrary) ? params.styleLibrary : [])
        .filter((s) => !s.is_archived)
        .slice(0, 16)
        .map((s) => ({ id: String(s.id), name: String(s.name || 'Saved Recipe').slice(0, 160) }));

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-plan-${pid}`,
        type: 'edit_plan',
        revision: Math.max(1, Number(sbRev?.revision_number ?? 1) + (briefRow ? 1 : 0)),
        status: rawMissing.length > 0 || !sbRev ? 'needs_input' : 'ready',
        title: briefRow
          ? `Edit Director Plan · ${String(briefRow.title).slice(0, 110)}`
          : `Edit Director Plan · ${String(params.activeProject.name || 'Edit Project').slice(0, 110)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          brief: briefRow
            ? {
                id: String(briefRow.id),
                title: String(briefRow.title || 'Edit Brief').slice(0, 160),
                editingGoal: String(briefRow.editing_goal || '').slice(0, 2000),
                targetPlatform: String(briefRow.target_platform || 'youtube_shorts').slice(0, 60),
                aspectRatio: String(briefRow.aspect_ratio || params.activeProject.aspect_ratio || '9:16').slice(0, 16),
                targetDurationSec: Math.max(2, Math.min(600, Number(briefRow.target_duration_sec ?? 45))),
                captionStyle: String(briefRow.caption_style || 'bold_clean').slice(0, 80),
                colorDirection: String(briefRow.color_direction || 'neutral_balanced').slice(0, 80),
                audioDirection: String(briefRow.audio_direction || 'voice_forward_ducking').slice(0, 80),
                styleRecipeId: briefRow.style_recipe_id ? String(briefRow.style_recipe_id) : null,
                status: String(briefRow.status || 'draft').slice(0, 40),
                clarificationQuestions: (Array.isArray(briefClarifications) ? briefClarifications : []).slice(0, 10).map((q) => String(q).slice(0, 320)),
              }
            : null,
          activeStyleName: params.activeStyleDetail?.style?.name ? String(params.activeStyleDetail.style.name).slice(0, 160) : null,
          availableStyles: activeStylesList,
          storyboardSummary: sbRow && sbRev
            ? {
                storyboardId: String(sbRow.id),
                revisionId: String(sbRev.id),
                revisionNumber: Math.max(1, Number(sbRev.revision_number ?? 1)),
                status: String(sbRow.status || 'draft').slice(0, 40),
                contentHash: String(sbRev.content_hash || ''),
                sourceMode: String(sbRev.source_mode || hierarchy?.sourceMode || 'multi_clip').slice(0, 40),
                aspectRatio: String(hierarchy?.aspectRatio || briefRow?.aspect_ratio || '9:16').slice(0, 16),
                resolution: String(hierarchy?.resolution || '720x1280').slice(0, 32),
                totalDurationSec: Math.max(0, Number(hierarchy?.totalDurationSec ?? 0)),
                shotsCount: Math.max(0, Number(hierarchy?.shotsCount ?? allShots.length)),
              }
            : null,
          cutDecisions,
          brollMatches,
          brollAssets,
          audioPlan: {
            voicePriority: Boolean(styAudio.voicePriority ?? true),
            targetLufs: Math.max(-60, Math.min(0, Number(styAudio.targetLufs ?? -14))),
            maxTruePeakDbtp: Math.max(-30, Math.min(0, Number(styAudio.maxTruePeakDbtp ?? -1))),
            duckingDb: Math.max(-48, Math.min(0, Number(styAudio.duckingDb ?? -16))),
            voiceCount,
            musicCount,
            sfxCount,
            notes: audioNotes.slice(0, 8),
          },
          visualPlan: {
            aspectRatio: String(hierarchy?.aspectRatio || briefRow?.aspect_ratio || params.activeProject.aspect_ratio || '9:16').slice(0, 16),
            colorDirection: String(briefRow?.color_direction || 'neutral_balanced').slice(0, 80),
            captionStyle: String(briefRow?.caption_style || 'bold_clean').slice(0, 80),
            avgShotSec: Math.max(0.1, Number(styPacing.avgShotSec ?? 2.5)),
            primaryTransition: String(styTrans.primary || 'cut').slice(0, 40),
            paletteHexes: (Array.isArray(styColor.palette) ? styColor.palette : []).slice(0, 8).map((p: any) => String(p.hex || '#141413').slice(0, 16)),
          },
          missingFootage: (Array.isArray(rawMissing) ? rawMissing : []).slice(0, 12).map((m) => String(m).slice(0, 320)),
          actions: [
            {
              actionId: 'generate_edit_plan',
              label: sbRev ? 'Regenerate Edit Plan & Cuts' : 'Generate Edit Plan',
              params: { projectId: pid },
              disabled: mappedItems.length === 0,
              variant: 'primary',
            },
          ],
        },
      });
    }

    const asksStoryboard =
      Boolean(params.justGeneratedPlan) ||
      Boolean(params.justPatchedStoryboard) ||
      params.intents.some((i) =>
        i === 'generate_storyboard' ||
        i === 'approve_edit_plan' ||
        i === 'repurpose_shorts' ||
        i === 'execute_edit_render',
      ) ||
      /\b(storyboard|shot list|manifest|approve|re-?approve|scene\s*\d+|shot\s*\d+|lock\s+(shot|scene)|unlock\s+(shot|scene)|revision|history|transition|camera motion)\b/.test(lower);

    if (asksStoryboard) {
      const sbRow = params.activeStoryboard ?? null;
      const sbRev = params.latestStoryboardRev ?? null;
      const hierarchy = safeJson<Record<string, any>>(sbRev?.hierarchy_json, {});
      const lockedIds = (safeJson<any[]>(sbRev?.locked_node_ids_json, []) || [])
        .map(String)
        .slice(0, 60);
      const lockedSet = new Set(lockedIds);

      const mediaByAsset = new Map<string, any>();
      const thumbByAsset = new Map<string, string | null>();
      for (const m of params.mediaRows) {
        const aid = String(m.asset_id);
        mediaByAsset.set(aid, m);
        const tps = safeJson<string[]>(m.thumbnail_paths_json, []);
        thumbByAsset.set(
          aid,
          tps.length > 0
            ? `/api/edit/projects/${encodeURIComponent(pid)}/media/${encodeURIComponent(String(m.id))}/thumbnail/0`
            : null,
        );
      }

      const rawSequences = Array.isArray(hierarchy?.sequences) ? hierarchy.sequences : [];
      let tlCursor = 0;
      let totalShotsCount = 0;
      const sequences = rawSequences.slice(0, 8).map((sq: any, sqIdx: number) => ({
        id: String(sq.id || `eseq-${sqIdx + 1}`),
        order: Math.max(1, Number(sq.order ?? sqIdx + 1)),
        title: String(sq.title || `Sequence ${sqIdx + 1}`).slice(0, 200),
        scenes: (Array.isArray(sq.scenes) ? sq.scenes : []).slice(0, 20).map((sc: any, scIdx: number) => {
          const scId = String(sc.id || `escn-${scIdx + 1}`);
          const scLocked = lockedSet.has(scId) || Boolean(sc.locked);
          let scDur = 0;
          const mappedShots = (Array.isArray(sc.shots) ? sc.shots : []).slice(0, 40).map((sh: any) => {
            totalShotsCount++;
            const shId = String(sh.id || `esht-${totalShotsCount}`);
            const speed = Math.max(0.5, Math.min(2.0, Number(sh.speedFactor ?? 1)));
            const inSec = Math.max(0, Number(sh.inSec ?? 0));
            const outSec = Math.max(inSec + 0.1, Number(sh.outSec ?? inSec + 2));
            const dur = Math.max(0.1, Number(sh.durationSec ?? Number(((outSec - inSec) / speed).toFixed(3))));
            const startTl = Number(tlCursor.toFixed(3));
            tlCursor += dur;
            scDur += dur;

            const trVal = sh.transition === 'crossfade' || sh.transition === 'slide' || sh.transition === 'wipe' ? sh.transition : 'cut';
            const camVal =
              sh.cameraMotion === 'zoom_in' ||
              sh.cameraMotion === 'zoom_out' ||
              sh.cameraMotion === 'pan_left' ||
              sh.cameraMotion === 'pan_right'
                ? sh.cameraMotion
                : 'static';
            const bAssetId = sh.brollOverlayAssetId ? String(sh.brollOverlayAssetId) : null;
            const bName = bAssetId ? String(mediaByAsset.get(bAssetId)?.original_name || bAssetId).slice(0, 200) : null;

            return {
              id: shId,
              order: Math.max(1, Number(sh.order ?? totalShotsCount)),
              title: String(sh.title || `Shot ${totalShotsCount}`).slice(0, 200),
              assetId: String(sh.assetId || ''),
              originalName: String(sh.originalName || mediaByAsset.get(String(sh.assetId || ''))?.original_name || sh.assetId || 'Clip').slice(0, 200),
              mediaRole: String(sh.mediaRole || mediaByAsset.get(String(sh.assetId || ''))?.media_role || 'raw_footage').slice(0, 40),
              inSec,
              outSec,
              timelineStartSec: startTl,
              durationSec: dur,
              speedFactor: speed,
              transition: trVal as 'cut' | 'crossfade' | 'slide' | 'wipe',
              cameraMotion: camVal as 'static' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right',
              brollOverlayAssetId: bAssetId,
              brollOverlayName: bName,
              brollInSec: typeof sh.brollInSec === 'number' ? Math.max(0, sh.brollInSec) : undefined,
              brollOutSec: typeof sh.brollOutSec === 'number' ? Math.max(0, sh.brollOutSec) : undefined,
              captionText: String(sh.captionText || '').slice(0, 320),
              audioGainDb: Math.max(-48, Math.min(24, Number(sh.audioGainDb ?? 0))),
              locked: lockedSet.has(shId) || scLocked || Boolean(sh.locked),
              thumbnailUrl: thumbByAsset.get(String(sh.assetId || '')) ?? null,
            };
          });
          return {
            id: scId,
            order: Math.max(1, Number(sc.order ?? scIdx + 1)),
            title: String(sc.title || `Scene ${scIdx + 1}`).slice(0, 200),
            durationSec: Number(scDur.toFixed(3)),
            locked: scLocked,
            notes: String(sc.notes || '').slice(0, 500),
            shots: mappedShots,
          };
        }),
      }));

      const approvedRevId = sbRow?.approved_revision_id ? String(sbRow.approved_revision_id) : null;
      const curRevId = sbRev?.id ? String(sbRev.id) : null;
      const approvalObj = params.latestApproval ?? null;
      const matchesCurrentApproval =
        Boolean(curRevId && approvedRevId && curRevId === approvedRevId) &&
        Boolean(approvalObj && approvalObj.approval_status === 'approved' && approvalObj.storyboard_hash === sbRev?.content_hash);
      const sbStatus: 'draft' | 'approved' | 'needs_reapproval' = matchesCurrentApproval
        ? 'approved'
        : approvedRevId && curRevId && approvedRevId !== curRevId
          ? 'needs_reapproval'
          : 'draft';

      const revHistory = (Array.isArray(params.storyboardRevisions) ? params.storyboardRevisions : (sbRev ? [sbRev] : []))
        .slice(0, 20)
        .map((r: any) => ({
          id: String(r.id),
          revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
          editSource: String(r.edit_source || 'generated').slice(0, 40),
          changeSummary: String(r.change_summary || '').slice(0, 240),
          contentHash: String(r.content_hash || ''),
          approvedAt: r.approved_at ? String(r.approved_at).slice(0, 64) : null,
          createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
        }));

      const ratioNorm: '9:16' | '16:9' | '1:1' =
        hierarchy?.aspectRatio === '16:9' || hierarchy?.aspectRatio === '1:1'
          ? hierarchy.aspectRatio
          : params.activeProject.aspect_ratio === '16:9' || params.activeProject.aspect_ratio === '1:1'
            ? params.activeProject.aspect_ratio
            : '9:16';

      const srcModeNorm: 'native_project' | 'flattened_video' | 'multi_clip' =
        hierarchy?.sourceMode === 'native_project' || hierarchy?.sourceMode === 'flattened_video'
          ? hierarchy.sourceMode
          : 'multi_clip';

      const dagNodesParsed = safeJson<any[]>(params.latestGraph?.nodes_json, []);

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-storyboard-${pid}`,
        type: 'edit_storyboard',
        revision: Math.max(1, Number(sbRev?.revision_number ?? 1) + (sbStatus === 'approved' ? 1 : 0)),
        status: !sbRev || totalShotsCount === 0 ? 'needs_input' : 'ready',
        title: sbRev
          ? `Edit Storyboard · v${sbRev.revision_number} (${sbStatus === 'approved' ? 'Approved' : sbStatus === 'needs_reapproval' ? 'Re-Approval Needed' : 'Draft'})`
          : `Edit Storyboard · ${String(params.activeProject.name || 'Project').slice(0, 90)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          storyboardId: sbRow?.id ? String(sbRow.id) : null,
          currentRevisionId: curRevId,
          approvedRevisionId: approvedRevId,
          revisionNumber: Math.max(1, Number(sbRev?.revision_number ?? 1)),
          status: sbStatus,
          contentHash: String(sbRev?.content_hash || ''),
          sourceMode: srcModeNorm,
          aspectRatio: ratioNorm,
          resolution: String(hierarchy?.resolution || (ratioNorm === '16:9' ? '1280x720' : ratioNorm === '1:1' ? '1080x1080' : '720x1280')),
          fps: Math.max(1, Math.min(120, Math.round(Number(hierarchy?.fps ?? 30)))),
          totalDurationSec: Number(tlCursor.toFixed(3)),
          shotsCount: totalShotsCount,
          lockedNodeIds: lockedIds,
          sequences,
          revisions: revHistory,
          mediaAssets: params.mediaRows.slice(0, 30).map((m) => {
            const pr = safeJson<Record<string, any>>(m.probe_json, {});
            return {
              assetId: String(m.asset_id),
              mediaId: String(m.id),
              originalName: String(m.original_name || m.asset_id).slice(0, 200),
              mediaRole: String(m.media_role || 'raw_footage').slice(0, 40),
              durationSec: typeof pr.duration === 'number' ? Number(pr.duration) : typeof m.duration === 'number' ? Number(m.duration) : null,
              thumbnailUrl: thumbByAsset.get(String(m.asset_id)) ?? null,
            };
          }),
          latestApproval: approvalObj
            ? {
                id: String(approvalObj.id),
                manifestId: String(approvalObj.manifest_id),
                manifestHash: String(approvalObj.manifest_hash || ''),
                storyboardRevisionId: String(approvalObj.storyboard_revision_id),
                storyboardHash: String(approvalObj.storyboard_hash || ''),
                approvedByEmail: String(approvalObj.approved_by_email || ''),
                note: String(approvalObj.note || '').slice(0, 400),
                createdAt: approvalObj.created_at ? String(approvalObj.created_at).slice(0, 64) : undefined,
              }
            : null,
          dagSummary: params.latestGraph
            ? {
                graphHash: String(params.latestGraph.graph_hash || ''),
                nodesCount: Array.isArray(dagNodesParsed) ? dagNodesParsed.length : 0,
                status: String(params.latestGraph.status || 'compiled').slice(0, 40),
              }
            : null,
          actions: sbRev
            ? [
                {
                  actionId: 'approve_edit_storyboard',
                  label: sbStatus === 'approved' ? `Manifest Approved (v${sbRev.revision_number})` : `Approve v${sbRev.revision_number} & Lock Manifest`,
                  params: {
                    projectId: pid,
                    storyboardRevisionId: curRevId,
                    storyboardHash: String(sbRev.content_hash || ''),
                  },
                  disabled: sbStatus === 'approved' || totalShotsCount === 0,
                  variant: 'primary',
                },
              ]
            : [
                {
                  actionId: 'generate_edit_plan',
                  label: 'Generate Initial Storyboard',
                  params: { projectId: pid },
                  disabled: mappedItems.length === 0,
                  variant: 'primary',
                },
              ],
        },
      });
    }

    const jobRows = Array.isArray(params.editJobs) ? params.editJobs : [];
    const asksExecution =
      params.intents.includes('execute_edit_render') ||
      (jobRows.length > 0 && params.intents.includes('project_overview')) ||
      /\b(execute|render|re-?render|process edit|compile video|build video|dag|cache|fingerprint|invalidation|edit job|worker status|ffmpeg)\b/.test(lower);

    if (asksExecution) {
      const man = params.latestManifest ?? null;
      const apr = params.latestApproval ?? null;
      const ws = params.workerStatus ?? {
        workerEnabled: false,
        cloudConfigured: false,
        ffmpegAvailable: false,
        message: 'Render worker status unavailable.',
      };
      const manOps = safeJson<any[]>(man?.operations_json, []);
      const manAudio = safeJson<Record<string, any>>(man?.audio_plan_json, {});
      const dagNodesRaw = safeJson<any[]>(params.latestGraph?.nodes_json, []);

      const isActiveApproved =
        Boolean(man && apr) &&
        apr?.approval_status === 'approved' &&
        apr?.manifest_id === man?.id &&
        apr?.manifest_hash === man?.manifest_hash &&
        params.activeStoryboard?.approved_revision_id === man?.storyboard_revision_id &&
        params.activeStoryboard?.current_revision_id === man?.storyboard_revision_id;

      const cacheList = Array.isArray(params.cacheEntries) ? params.cacheEntries : [];
      const warmCacheSet = new Set(cacheList.map((c: any) => `${String(c.node_type)}:${String(c.input_fingerprint)}`));
      const mappedDagNodes = (Array.isArray(dagNodesRaw) ? dagNodesRaw : []).slice(0, 36).map((n: any) => {
        const nType = String(n.type || 'node').slice(0, 60);
        const nFp = String(n.inputFingerprint || '').slice(0, 128);
        const isWarm = warmCacheSet.has(`${nType}:${nFp}`);
        return {
          id: String(n.id || ''),
          type: nType,
          shotId: n.shotId ? String(n.shotId) : null,
          dependencyIds: Array.isArray(n.dependencyIds) ? n.dependencyIds.slice(0, 36).map(String) : undefined,
          inputFingerprint: nFp,
          state: String(n.state || (isWarm ? 'cached' : 'pending')).slice(0, 40),
          cacheHit: typeof n.cacheHit === 'boolean' ? n.cacheHit : isWarm,
        };
      });
      const warmDagNodesCount = mappedDagNodes.filter((n) => n.cacheHit).length;
      const shotsCachedCount = mappedDagNodes.filter((n) => n.type === 'extract_trim_shot' && n.cacheHit).length;
      const composeCached = mappedDagNodes.some((n) => n.type === 'compose_video' && n.cacheHit);
      const audioCached = mappedDagNodes.some((n) => n.type === 'audio_mix' && n.cacheHit);
      const estimatedSavingsPct =
        mappedDagNodes.length > 0 ? Math.round((warmDagNodesCount / mappedDagNodes.length) * 100) : 0;

      const execActions: Array<{
        actionId: (typeof ALLOWED_ARTIFACT_ACTION_IDS)[number];
        label: string;
        params?: Record<string, string | number | boolean | null>;
        disabled?: boolean;
        variant?: 'primary' | 'secondary' | 'subtle';
      }> = [];
      if (isActiveApproved && man && apr) {
        execActions.push({
          actionId: 'execute_edit_job',
          label: 'Execute Approved Edit Manifest',
          params: {
            projectId: pid,
            manifestId: String(man.id),
            approvalId: String(apr.id),
          },
          disabled: !ws.workerEnabled,
          variant: 'primary',
        });
      }
      if (cacheList.length > 0 || warmDagNodesCount > 0) {
        execActions.push({
          actionId: 'invalidate_edit_cache',
          label: 'Invalidate Node Cache',
          params: { projectId: pid, all: true },
          variant: 'subtle',
        });
      }

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-execution-${pid}`,
        type: 'edit_execution',
        revision: Math.max(1, jobRows.length + (isActiveApproved ? 2 : 1)),
        status: !isActiveApproved || !ws.workerEnabled ? 'needs_input' : 'ready',
        title: `Deterministic Edit Execution · ${String(params.activeProject.name || 'Edit Project').slice(0, 100)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          workerStatus: {
            workerEnabled: Boolean(ws.workerEnabled),
            cloudConfigured: Boolean(ws.cloudConfigured),
            ffmpegAvailable: Boolean(ws.ffmpegAvailable),
            message: String(ws.message || '').slice(0, 320),
          },
          approvedManifest:
            isActiveApproved && man && apr
              ? {
                  manifestId: String(man.id),
                  approvalId: String(apr.id),
                  manifestHash: String(man.manifest_hash || ''),
                  storyboardHash: String(apr.storyboard_hash || ''),
                  revisionNumber:
                    params.latestStoryboardRev?.id === man.storyboard_revision_id
                      ? Math.max(1, Number(params.latestStoryboardRev?.revision_number ?? 1))
                      : null,
                  aspectRatio: String(man.aspect_ratio || '9:16').slice(0, 16),
                  resolution: String(man.resolution || '720x1280').slice(0, 32),
                  operationsCount: Array.isArray(manOps) ? manOps.length : 0,
                  hasMusicStem: Boolean(manAudio?.musicAssetId),
                  hasVoiceoverStem: Boolean(manAudio?.voiceoverAssetId),
                }
              : null,
          dagNodes: mappedDagNodes,
          cacheSummary: {
            totalCachedEntries: cacheList.length,
            warmDagNodesCount,
            shotsCachedCount,
            composeCached,
            audioCached,
            estimatedSavingsPct,
          },
          jobs: jobRows.slice(0, 10).map((j: any) => {
            const cached = safeJson<any[]>(j.cached_node_ids_json, []);
            const processed = safeJson<any[]>(j.affected_node_ids_json, []);
            return {
              id: String(j.id),
              jobKind: String(j.job_kind || 'full_edit').slice(0, 40),
              status: String(j.status || 'queued').slice(0, 40),
              progressPct: Math.max(0, Math.min(100, Number(j.progress_pct ?? 0))),
              currentStage: String(j.current_stage || j.status || 'queued').slice(0, 60),
              repairAttempts: Math.max(0, Number(j.repair_attempts ?? 0)),
              cachedNodesCount: Array.isArray(cached) ? cached.length : 0,
              processedNodesCount: Array.isArray(processed) ? processed.length : 0,
              outputDurationSec: typeof j.output_duration_sec === 'number' ? Number(j.output_duration_sec) : null,
              downloadUrl: j.downloadUrl ? String(j.downloadUrl).slice(0, 500) : null,
              errorMessage: j.error_message ? String(j.error_message).slice(0, 400) : null,
              createdAt: j.created_at ? String(j.created_at).slice(0, 64) : undefined,
            };
          }),
          actions: execActions.length > 0 ? execActions : undefined,
        },
      });
    }

    const asksQaPreview =
      params.intents.includes('execute_edit_render') ||
      (jobRows.length > 0 && params.intents.includes('project_overview')) ||
      /\b(qa|verify|verified draft|preview|playback|compare|before.*after|original vs edited|repair|diagnostic)\b/.test(lower);

    if (asksQaPreview) {
      const latestJobRow = jobRows[0] ?? null;
      const techRaw = safeJson<Record<string, any>>(latestJobRow?.technical_qa_json ?? latestJobRow?.technicalQa, {});
      const edRaw = safeJson<Record<string, any>>(latestJobRow?.editorial_qa_json ?? latestJobRow?.editorialQa, {});

      const verdictRaw = String(edRaw?.verdictState || (latestJobRow?.status === 'verified_draft' ? 'PASS' : latestJobRow?.status === 'failed' ? 'FAIL' : 'NEEDS_REVIEW'));
      const verdictState: 'PASS' | 'PASS_WITH_WARNINGS' | 'NEEDS_REVIEW' | 'FAIL' | 'BLOCKED' =
        verdictRaw === 'PASS' ||
        verdictRaw === 'PASS_WITH_WARNINGS' ||
        verdictRaw === 'FAIL' ||
        verdictRaw === 'BLOCKED'
          ? verdictRaw
          : 'NEEDS_REVIEW';

      const isVerifiedDraft = Boolean(
        latestJobRow &&
          latestJobRow.status === 'verified_draft' &&
          Boolean(latestJobRow.qa_passed) &&
          verdictState !== 'FAIL' &&
          verdictState !== 'BLOCKED',
      );

      const techChecksObj = (techRaw?.checks && typeof techRaw.checks === 'object' ? techRaw.checks : {}) as Record<string, boolean>;
      const mappedTechChecks = Object.entries(techChecksObj).slice(0, 16).map(([k, v]) => ({
        key: String(k).slice(0, 60),
        label: String(k).replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim().slice(0, 140),
        pass: Boolean(v),
        detail: Boolean(v) ? 'Passed strict media probe' : 'Failed strict check',
      }));

      const man = params.latestManifest ?? null;
      const apr = params.latestApproval ?? null;
      const manOps = safeJson<any[]>(man?.operations_json, []);
      const sceneMarkers = (Array.isArray(manOps) ? manOps : []).slice(0, 40).map((op: any, idx: number) => ({
        shotId: String(op.shotId || `shot-${idx + 1}`),
        order: idx + 1,
        title: `Shot ${idx + 1}`,
        startSec: Math.max(0, Number(op.timelineStartSec ?? 0)),
        endSec: Math.max(0.1, Number(op.timelineEndSec ?? 0)),
      }));

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-qa-preview-${pid}`,
        type: 'edit_qa_preview',
        revision: Math.max(1, jobRows.length + (edRaw?.userAccepted ? 2 : 1)),
        status: !latestJobRow || !isVerifiedDraft ? 'needs_input' : 'ready',
        title: isVerifiedDraft
          ? `VERIFIED_DRAFT Preview & QA · ${String(params.activeProject.name || 'Edit').slice(0, 80)}`
          : latestJobRow
            ? `QA Gate Blocked (${verdictState}) · Diagnostic Report`
            : `QA & Verified Preview · ${String(params.activeProject.name || 'Edit').slice(0, 80)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          latestJob: latestJobRow
            ? {
                id: String(latestJobRow.id),
                jobKind: String(latestJobRow.job_kind || 'full_edit').slice(0, 40),
                status: String(latestJobRow.status || 'queued').slice(0, 40),
                isVerifiedDraft,
                isDiagnosticPreviewOnly: !isVerifiedDraft,
                qaPassed: Boolean(latestJobRow.qa_passed),
                verdictState,
                repairAttempts: Math.max(0, Number(latestJobRow.repair_attempts ?? 0)),
                progressPct: Math.max(0, Math.min(100, Number(latestJobRow.progress_pct ?? 0))),
                currentStage: String(latestJobRow.current_stage || latestJobRow.status || 'queued').slice(0, 60),
                outputDurationSec: typeof latestJobRow.output_duration_sec === 'number' ? Number(latestJobRow.output_duration_sec) : null,
                outputChecksum: latestJobRow.output_checksum ? String(latestJobRow.output_checksum).slice(0, 128) : null,
                downloadUrl: isVerifiedDraft && latestJobRow.downloadUrl ? String(latestJobRow.downloadUrl).slice(0, 500) : null,
                errorMessage: latestJobRow.error_message ? String(latestJobRow.error_message).slice(0, 400) : null,
                userAccepted: Boolean(edRaw?.userAccepted),
                acceptedAt: edRaw?.acceptedAt ? String(edRaw.acceptedAt).slice(0, 64) : null,
                acceptedNote: edRaw?.acceptedNote ? String(edRaw.acceptedNote).slice(0, 400) : null,
                createdAt: latestJobRow.created_at ? String(latestJobRow.created_at).slice(0, 64) : undefined,
              }
            : null,
          technicalQa: latestJobRow
            ? {
                pass: Boolean(techRaw?.pass),
                durationSec: typeof techRaw?.durationSec === 'number' ? Number(techRaw.durationSec) : null,
                width: typeof techRaw?.width === 'number' ? Math.round(techRaw.width) : null,
                height: typeof techRaw?.height === 'number' ? Math.round(techRaw.height) : null,
                videoCodec: techRaw?.videoCodec ? String(techRaw.videoCodec).slice(0, 48) : null,
                audioCodec: techRaw?.audioCodec ? String(techRaw.audioCodec).slice(0, 48) : null,
                integratedLoudness: typeof techRaw?.integratedLoudness === 'number' ? Number(techRaw.integratedLoudness) : null,
                truePeak: typeof techRaw?.truePeak === 'number' ? Number(techRaw.truePeak) : null,
                freezeCount: Array.isArray(techRaw?.freezeIntervals) ? techRaw.freezeIntervals.length : 0,
                blackCount: Array.isArray(techRaw?.blackIntervals) ? techRaw.blackIntervals.length : Number(edRaw?.blackIntervalsCount ?? 0),
                longSilenceCount: Array.isArray(techRaw?.silenceIntervals) ? techRaw.silenceIntervals.length : Number(edRaw?.longSilenceCount ?? 0),
                checks: mappedTechChecks,
                failures: (Array.isArray(techRaw?.failures) ? techRaw.failures : []).slice(0, 12).map((f) => String(f).slice(0, 320)),
              }
            : null,
          editorialQa: latestJobRow
            ? {
                passed: Boolean(edRaw?.passed),
                verdictState,
                checks: (Array.isArray(edRaw?.checks) ? edRaw.checks : []).slice(0, 16).map((c: any) => ({
                  name: String(c?.name || 'check').slice(0, 80),
                  pass: Boolean(c?.pass),
                  detail: String(c?.detail || '').slice(0, 260),
                })),
                warnings: (Array.isArray(edRaw?.warnings) ? edRaw.warnings : []).slice(0, 12).map((w) => String(w).slice(0, 320)),
                repairSuggestion: edRaw?.repairSuggestion ? String(edRaw.repairSuggestion).slice(0, 320) : null,
              }
            : null,
          diagnosticVsVerifiedNote:
            'Only rendered MP4 outputs passing every mandatory Technical QA (codec, resolution, duration, loudness/true peak, black/freeze bounds) and Editorial QA check are promoted to VERIFIED_DRAFT. Diagnostic previews or failed runs cannot be exported.',
          sceneMarkers,
          originalSources: (Array.isArray(params.originalSources) ? params.originalSources : []).slice(0, 12),
          manifestInfo: man
            ? {
                manifestId: String(man.id),
                approvalId: apr?.id ? String(apr.id) : null,
                manifestHash: String(man.manifest_hash || ''),
                revisionNumber:
                  params.latestStoryboardRev?.id === man.storyboard_revision_id
                    ? Math.max(1, Number(params.latestStoryboardRev?.revision_number ?? 1))
                    : null,
                storyboardHash: String(apr?.storyboard_hash || ''),
                aspectRatio: String(man.aspect_ratio || '9:16').slice(0, 16),
                resolution: String(man.resolution || '720x1280').slice(0, 32),
              }
            : null,
          actions: isVerifiedDraft
            ? [
                {
                  actionId: 'accept_verified_draft',
                  label: edRaw?.userAccepted ? 'Draft Accepted' : 'Accept Verified Draft',
                  params: { projectId: pid, jobId: String(latestJobRow.id) },
                  disabled: Boolean(edRaw?.userAccepted),
                  variant: 'primary',
                },
              ]
            : undefined,
        },
      });
    }

    const tlRow = params.activeTimeline ?? null;
    const tlRevs = Array.isArray(params.timelineRevisions) ? params.timelineRevisions : [];
    const tlProps = Array.isArray(params.timelineProposals) ? params.timelineProposals : [];
    const asksTimelineProposals =
      Boolean(tlRow || tlProps.length > 0 || params.justCreatedProposal) &&
      (Boolean(params.justCreatedProposal) ||
        params.intents.includes('selective_timeline_edit') ||
        params.intents.includes('timeline_undo') ||
        params.intents.includes('timeline_redo') ||
        params.intents.includes('edit_captions') ||
        params.intents.includes('edit_audio_mix') ||
        params.intents.includes('color_grade') ||
        params.intents.includes('edit_broll_match') ||
        params.intents.includes('project_overview') ||
        /\b(timeline|proposal|undo|redo|revert|restore|post-?render|selective|re-?edit|selection|speed|slower|faster|opening|ending|around\s+\d+|transition|camera|zoom|pan|gain|volume|cutaway)\b/.test(
          lower,
        ));

    if (asksTimelineProposals) {
      const latestTlRev =
        tlRevs.find((r: any) => tlRow?.current_revision_id && String(r.id) === String(tlRow.current_revision_id)) ??
        tlRevs[0] ??
        null;
      const legacyTlData = safeJson<Record<string, any>>(latestTlRev?.timeline_json ?? latestTlRev?.timelineData, {});
      const rawTracks = safeJson<any[]>(latestTlRev?.tracks_json ?? legacyTlData?.tracks, []);
      const rawClips = safeJson<any[]>(latestTlRev?.clips_json ?? legacyTlData?.clips, []);
      const rawCaptions = safeJson<any[]>(latestTlRev?.captions_json ?? legacyTlData?.captions, []);
      const captionByShot = new Map<string, string>();
      for (const ca of Array.isArray(rawCaptions) ? rawCaptions : []) {
        const sid = ca?.shotId ? String(ca.shotId) : ca?.clipId ? String(ca.clipId) : '';
        if (sid && !captionByShot.has(sid)) captionByShot.set(sid, String(ca?.text || ''));
      }

      const curRevId = tlRow?.current_revision_id ? String(tlRow.current_revision_id) : latestTlRev?.id ? String(latestTlRev.id) : null;
      const curRevNum = Math.max(1, Number(latestTlRev?.revision_number ?? 1));
      const canUndo = Boolean(latestTlRev?.parent_revision_id);
      const canRedo = Boolean(
        latestTlRev?.edit_source === 'undo' ||
          (curRevId && tlRevs.some((r: any) => String(r.parent_revision_id || '') === curRevId)),
      );
      const ws = params.workerStatus ?? {
        workerEnabled: false,
        cloudConfigured: false,
        ffmpegAvailable: false,
        message: 'Cloud render worker not configured.',
      };

      const mappedClips = (Array.isArray(rawClips) ? rawClips : []).slice(0, 60).map((c: any, idx: number) => {
        const cId = String(c.id || c.clipId || `clip-${idx + 1}`);
        const startSec =
          typeof c.timelineStartMs === 'number'
            ? Math.max(0, c.timelineStartMs / 1000)
            : Math.max(0, Number(c.timelineStartSec ?? c.startSec ?? 0));
        const endSec =
          typeof c.timelineEndMs === 'number'
            ? Math.max(startSec + 0.1, c.timelineEndMs / 1000)
            : Math.max(startSec + 0.1, Number(c.timelineEndSec ?? c.endSec ?? startSec + 2));
        const speed = Math.max(0.5, Math.min(2.0, Number(c.speedFactor ?? 1)));
        const trVal = c.transition === 'crossfade' || c.transition === 'slide' || c.transition === 'wipe' ? c.transition : 'cut';
        const camVal =
          c.cameraMotion === 'zoom_in' ||
          c.cameraMotion === 'zoom_out' ||
          c.cameraMotion === 'pan_left' ||
          c.cameraMotion === 'pan_right'
            ? c.cameraMotion
            : 'static';
        return {
          clipId: cId,
          shotId: c.shotId ? String(c.shotId) : cId,
          sceneId: c.sceneId ? String(c.sceneId) : null,
          title: String(c.label || c.title || `Shot ${c.shotOrder ?? idx + 1}`).slice(0, 200),
          assetId: String(c.assetId || ''),
          mediaRole: String(c.mediaRole || 'raw_footage').slice(0, 40),
          inSec: Math.max(0, Number(c.inSec ?? 0)),
          outSec: Math.max(0.1, Number(c.outSec ?? endSec - startSec)),
          timelineStartSec: Number(startSec.toFixed(3)),
          timelineEndSec: Number(endSec.toFixed(3)),
          speedFactor: speed,
          transition: trVal as 'cut' | 'crossfade' | 'slide' | 'wipe',
          cameraMotion: camVal as 'static' | 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right',
          audioGainDb: Math.max(-48, Math.min(24, Number(c.audioGainDb ?? 0))),
          brollOverlayAssetId: c.brollOverlayAssetId ? String(c.brollOverlayAssetId) : null,
          captionText: String(c.captionText ?? captionByShot.get(cId) ?? '').slice(0, 320),
          locked: Boolean(c.locked),
        };
      });

      const allClipTrimNodes = mappedClips.map((c) => `node_trim_${c.clipId}`);
      const mappedProposals = tlProps.slice(0, 20).map((p: any) => {
        const ops = safeJson<any[]>(p.operations_json, []);
        const selCtx = safeJson<Record<string, any>>(p.target_selection_json ?? p.selection_context_json, {});
        const aff = safeJson<any[]>(p.estimated_affected_nodes_json ?? p.affected_node_ids_json, []);
        const warns = safeJson<any[]>(p.conflict_warnings_json, []);
        const rawStatus = String(p.status || 'proposed');
        const status: 'proposed' | 'pending' | 'applied' | 'rejected' | 'superseded' | 'reverted' =
          rawStatus === 'applied' ||
          rawStatus === 'rejected' ||
          rawStatus === 'superseded' ||
          rawStatus === 'pending' ||
          rawStatus === 'reverted'
            ? rawStatus
            : 'proposed';
        const targetClipIds = Array.from(
          new Set(ops.map((o: any) => (o?.clipId ? String(o.clipId) : o?.targetClipId ? String(o.targetClipId) : '')).filter(Boolean)),
        ).slice(0, 40);
        const affectedNodeIds = (Array.isArray(aff) ? aff : []).slice(0, 40).map(String);
        const affSet = new Set(affectedNodeIds);
        const explicitPres = safeJson<any[]>(p.preserved_node_ids_json, []);
        const preservedNodeIds =
          Array.isArray(explicitPres) && explicitPres.length > 0
            ? explicitPres.slice(0, 60).map(String)
            : allClipTrimNodes.filter((nId) => !affSet.has(nId)).slice(0, 60);

        const parts: string[] = [];
        if (Array.isArray(selCtx?.clipIds) && selCtx.clipIds.length > 0) parts.push(`${selCtx.clipIds.length} clip(s)`);
        if (Array.isArray(selCtx?.sceneIds) && selCtx.sceneIds.length > 0) parts.push(`${selCtx.sceneIds.length} scene(s)`);
        if (Array.isArray(selCtx?.trackIds) && selCtx.trackIds.length > 0) parts.push(`track ${selCtx.trackIds.join(', ')}`);
        const trStart = selCtx?.timeRangeSec?.start ?? selCtx?.timeRangeSec?.startSec;
        const trEnd = selCtx?.timeRangeSec?.end ?? selCtx?.timeRangeSec?.endSec;
        if (typeof trStart === 'number' && typeof trEnd === 'number') {
          parts.push(`${Number(trStart).toFixed(1)}s-${Number(trEnd).toFixed(1)}s`);
        }

        const opTypes = Array.from(new Set((Array.isArray(ops) ? ops : []).map((o: any) => String(o?.type || '').replace(/_/g, ' ')).filter(Boolean)));
        const fallbackSummary =
          opTypes.length > 0
            ? `${opTypes.join(', ')} on ${targetClipIds.length || mappedClips.length} clip(s)`
            : String(p.instruction || p.instruction_text || 'Timeline proposal');

        return {
          id: String(p.id),
          status,
          instruction: String(p.instruction || p.instruction_text || '').slice(0, 600),
          summary: String(p.summary || p.change_summary || fallbackSummary).slice(0, 400),
          selectionSummary: parts.length > 0 ? parts.join(' · ').slice(0, 240) : null,
          operationsCount: Array.isArray(ops) ? ops.length : 0,
          affectedNodeIds,
          preservedNodeIds,
          targetClipIds,
          warnings: (Array.isArray(warns) ? warns : []).slice(0, 8).map((w) => String(w).slice(0, 280)),
          createdAt: p.created_at ? String(p.created_at).slice(0, 64) : undefined,
        };
      });

      const activeSel = params.activeSelection && typeof params.activeSelection === 'object' ? params.activeSelection : null;
      const selStart =
        (activeSel as any)?.timeRangeSec?.start ?? (activeSel as any)?.timeRangeSec?.startSec;
      const selEnd =
        (activeSel as any)?.timeRangeSec?.end ?? (activeSel as any)?.timeRangeSec?.endSec;
      const sanitizedSelection = activeSel
        ? {
            clipIds: Array.isArray((activeSel as any).clipIds) ? (activeSel as any).clipIds.slice(0, 40).map(String) : undefined,
            sceneIds: Array.isArray((activeSel as any).sceneIds) ? (activeSel as any).sceneIds.slice(0, 20).map(String) : undefined,
            trackIds: Array.isArray((activeSel as any).trackIds) ? (activeSel as any).trackIds.slice(0, 12).map(String) : undefined,
            timeRangeSec:
              typeof selStart === 'number' && typeof selEnd === 'number' && selEnd > selStart
                ? {
                    start: Math.max(0, Number(selStart)),
                    end: Math.max(0, Number(selEnd)),
                  }
                : null,
            sourceLabel: (activeSel as any).sourceLabel ? String((activeSel as any).sourceLabel).slice(0, 160) : null,
          }
        : null;

      const tlActions: Array<{
        actionId: (typeof ALLOWED_ARTIFACT_ACTION_IDS)[number];
        label: string;
        params?: Record<string, string | number | boolean | null>;
        disabled?: boolean;
        variant?: 'primary' | 'secondary' | 'subtle';
      }> = [];
      if (tlRow?.id) {
        if (canUndo) {
          tlActions.push({
            actionId: 'undo_timeline_revision',
            label: 'Undo Last Edit',
            params: { projectId: pid, timelineId: String(tlRow.id) },
            variant: 'secondary',
          });
        }
        if (canRedo) {
          tlActions.push({
            actionId: 'redo_timeline_revision',
            label: 'Redo Edit',
            params: { projectId: pid, timelineId: String(tlRow.id) },
            variant: 'secondary',
          });
        }
      }

      const tlDurationSec =
        typeof tlRow?.duration_ms === 'number'
          ? Math.max(0, tlRow.duration_ms / 1000)
          : Math.max(
              0,
              Number(
                legacyTlData?.totalDurationSec ??
                  mappedClips.reduce((m, c) => Math.max(m, c.timelineEndSec), 0),
              ),
            );

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-tl-proposals-${pid}`,
        type: 'edit_timeline_proposals',
        revision: Math.max(1, curRevNum + mappedProposals.length),
        status: mappedProposals.some((p) => p.status === 'proposed' || p.status === 'pending') ? 'needs_input' : 'ready',
        title: `Post-Render Timeline & Reversible Edits · ${String(params.activeProject.name || 'Edit Project').slice(0, 90)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          timeline: tlRow
            ? {
                id: String(tlRow.id),
                aspectRatio: String(tlRow.aspect_ratio || legacyTlData?.aspectRatio || '9:16').slice(0, 16),
                resolution: String(tlRow.resolution || legacyTlData?.resolution || '720x1280').slice(0, 32),
                fps: Math.max(1, Math.min(120, Number(tlRow.fps ?? legacyTlData?.fps ?? 30))),
                totalDurationSec: Number(tlDurationSec.toFixed(3)),
                currentRevisionId: curRevId,
                revisionNumber: curRevNum,
                tracks: ((Array.isArray(rawTracks) && rawTracks.length > 0)
                  ? rawTracks
                  : [
                      { id: 'trk_v1_main', category: 'video', name: 'V1 Main Edit' },
                      { id: 'trk_v2_broll', category: 'video', name: 'V2 B-Roll Overlay' },
                      { id: 'trk_a1_speech', category: 'audio', name: 'A1 Speech & Mix' },
                      { id: 'trk_t1_captions', category: 'text', name: 'T1 Captions' },
                    ]
                )
                  .slice(0, 12)
                  .map((t: any, i: number) => ({
                    id: String(t.id || `trk_${i + 1}`).slice(0, 80),
                    kind: String(t.kind || t.category || 'video').slice(0, 40),
                    label: String(t.label || t.name || `Track ${i + 1}`).slice(0, 120),
                  })),
                clips: mappedClips,
              }
            : null,
          activeSelection: sanitizedSelection,
          proposals: mappedProposals,
          revisions: tlRevs.slice(0, 20).map((r: any) => ({
            id: String(r.id),
            revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
            editSource: String(r.edit_source || 'initial_render').slice(0, 40),
            changeSummary: String(r.summary || r.change_summary || '').slice(0, 240),
            parentRevisionId: r.parent_revision_id ? String(r.parent_revision_id) : null,
            createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
          })),
          canUndo,
          canRedo,
          workerEnabled: Boolean(ws.workerEnabled),
          actions: tlActions.length > 0 ? tlActions : undefined,
        },
      });
    }

    const asksIntelligence =
      params.intents.includes('repurpose_shorts') ||
      params.intents.includes('color_grade') ||
      params.intents.includes('match_broll') ||
      params.intents.includes('apply_cut_or_pacing') ||
      params.intents.includes('project_overview') ||
      Boolean(params.beatAnalysis) ||
      (Array.isArray(params.shortsCandidates) && params.shortsCandidates.length > 0) ||
      /\b(best take|takes?|unused|repurpose|shorts?|reels?|beat|tempo|bpm|sync.*beat|reframe|smart\s*crop|subject.*crop|pacing|effect|glow|grain|warm|film look|intelligence|recommend)\b/.test(
        lower,
      );

    if (asksIntelligence) {
      const sbRevIntel = params.latestStoryboardRev ?? null;
      const hierIntel = safeJson<Record<string, any>>(sbRevIntel?.hierarchy_json, {});
      const intelShots: any[] = Array.isArray(hierIntel?.sequences)
        ? hierIntel.sequences.flatMap((sq: any) =>
            (Array.isArray(sq.scenes) ? sq.scenes : []).flatMap((sc: any) => (Array.isArray(sc.shots) ? sc.shots : [])),
          )
        : [];
      const firstShot = intelShots[0] ?? null;
      const rawReframe = String(firstShot?.reframeMode || 'letterbox');
      const activeReframeMode: 'letterbox' | 'smart_crop_center' | 'subject_left' | 'subject_right' =
        rawReframe === 'smart_crop_center' || rawReframe === 'subject_left' || rawReframe === 'subject_right'
          ? rawReframe
          : 'letterbox';
      const rawEffect = String(firstShot?.effectPreset || 'none');
      const activeEffectPreset: 'none' | 'cinematic_warm' | 'cool_contrast' | 'soft_glow' | 'film_grain' =
        rawEffect === 'cinematic_warm' ||
        rawEffect === 'cool_contrast' ||
        rawEffect === 'soft_glow' ||
        rawEffect === 'film_grain'
          ? rawEffect
          : 'none';

      const takeGroups = compareBestTakes({
        mediaRows: params.mediaRows,
        segments: params.segments ?? [],
        transcripts: params.transcripts ?? [],
      });
      const { unusedRecommendations, pacingIssues } = auditPacingAndUnusedFootage({
        mediaRows: params.mediaRows,
        segments: params.segments ?? [],
        shots: intelShots,
      });

      const ba = params.beatAnalysis ?? {
        available: false,
        bpm: null,
        confidence: 0,
        beatsSec: [],
        reason: 'Open Intelligence panel or request beat sync to run FFmpeg tempo detection.',
      };

      const mappedShorts = (Array.isArray(params.shortsCandidates) ? params.shortsCandidates : [])
        .slice(0, 8)
        .map((c: any, idx: number) => ({
          id: String(c.id || `short_${idx + 1}`),
          rank: Math.max(1, Number(c.rank ?? idx + 1)),
          title: String(c.title || `Short Highlight #${idx + 1}`).slice(0, 200),
          assetId: String(c.assetId || ''),
          inSec: Math.max(0, Number(c.inSec ?? 0)),
          outSec: Math.max(0.5, Number(c.outSec ?? 5)),
          durationSec: Math.max(0.5, Number(c.durationSec ?? 4.5)),
          aspectRatio: String(c.aspectRatio || '9:16').slice(0, 16),
          score: Math.max(0, Math.min(1, Number(c.score ?? 0.7))),
          reason: String(c.reason || 'Top energy & quality highlight').slice(0, 260),
        }));

      const intelActions: Array<{
        actionId: (typeof ALLOWED_ARTIFACT_ACTION_IDS)[number];
        label: string;
        params?: Record<string, string | number | boolean | null>;
        disabled?: boolean;
        variant?: 'primary' | 'secondary' | 'subtle';
      }> = [];
      if (intelShots.length > 0 && ba.available && Array.isArray(ba.beatsSec) && ba.beatsSec.length >= 2) {
        intelActions.push({
          actionId: 'apply_beat_sync',
          label: `Snap Cuts to ${ba.bpm ?? '?'} BPM Beats`,
          params: { projectId: pid, toleranceSec: 0.35 },
          variant: 'primary',
        });
      }
      if (mappedShorts.length > 0) {
        intelActions.push({
          actionId: 'repurpose_shorts_plan',
          label: 'Stage Vertical 9:16 Short Plan',
          params: { projectId: pid, aspectRatio: '9:16', clipDurationSec: 15, createStoryboardDraft: true },
          variant: 'secondary',
        });
      }

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-intelligence-${pid}`,
        type: 'edit_intelligence',
        revision: Math.max(1, intelShots.length + takeGroups.length + unusedRecommendations.length),
        status: pacingIssues.some((p) => p.severity === 'warning') ? 'needs_input' : 'ready',
        title: `Edit Intelligence · ${String(params.activeProject.name || 'Edit Project').slice(0, 100)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          takeGroups: takeGroups.slice(0, 8),
          unusedRecommendations: unusedRecommendations.slice(0, 10).map((u) => ({
            ...u,
            mediaName: String(u.mediaName).slice(0, 200),
            summary: String(u.summary).slice(0, 220),
            reason: String(u.reason).slice(0, 260),
          })),
          pacingIssues: pacingIssues.slice(0, 12),
          beatAnalysis: {
            available: Boolean(ba.available),
            bpm: typeof ba.bpm === 'number' ? ba.bpm : null,
            confidence: Math.max(0, Math.min(1, Number(ba.confidence ?? 0))),
            beatsSec: Array.isArray(ba.beatsSec) ? ba.beatsSec.slice(0, 120).map(Number) : [],
            sourceAssetId: ba.sourceAssetId ? String(ba.sourceAssetId) : null,
            sourceName: ba.sourceName ? String(ba.sourceName).slice(0, 200) : null,
            reason: ba.reason ? String(ba.reason).slice(0, 240) : undefined,
          },
          shortsCandidates: mappedShorts,
          activeReframeMode,
          activeEffectPreset,
          hasStoryboard: intelShots.length > 0,
          actions: intelActions.length > 0 ? intelActions : undefined,
        },
      });
    }

    const expRows = Array.isArray(params.platformExports) ? params.platformExports : [];
    const asksExportsOrReliability =
      params.intents.includes('export_social_versions') ||
      params.intents.includes('project_overview') ||
      expRows.length > 0 ||
      Boolean(params.readinessAudit) ||
      /\b(export|youtube|shorts?|reels?|tiktok|linkedin|instagram|facebook|pinterest|snapchat|readiness|reliability|recover|stale|retry|cancel|security|worker health)\b/.test(
        lower,
      );

    if (asksExportsOrReliability) {
      const ws = params.workerStatus ?? {
        workerEnabled: false,
        cloudConfigured: false,
        ffmpegAvailable: false,
        message: 'Render worker disabled.',
      };
      const jobRowsExp = Array.isArray(params.editJobs) ? params.editJobs : [];
      const latestFailed = jobRowsExp.find((j) => String(j.status) === 'failed') ?? null;
      const latestActive =
        jobRowsExp.find((j) =>
          ['validating', 'preparing', 'processing_nodes', 'composing', 'mastering', 'qa_checking', 'uploading'].includes(
            String(j.status),
          ),
        ) ?? null;

      const verifiedDraftReady = jobRowsExp.some(
        (j) => String(j.status) === 'verified_draft' && Boolean(j.qa_passed) && Boolean(j.output_checksum),
      );
      const completedCount = expRows.filter((e) => String(e.status) === 'completed').length;
      const audit = params.readinessAudit ?? {
        readyForProductionExport: verifiedDraftReady && Boolean(ws.workerEnabled) && Boolean(ws.ffmpegAvailable),
        tenantIsolationVerified: true,
        rightsConfirmedAll: (params.mediaRows ?? []).length > 0 && (params.mediaRows ?? []).every((m) => Boolean(m.rights_confirmed)),
        approvedManifestActive: Boolean(params.latestApproval?.approval_status === 'approved'),
        verifiedDraftReady,
        workerConfigured: Boolean(ws.workerEnabled),
        ffmpegAvailable: Boolean(ws.ffmpegAvailable),
        staleJobsCount: 0,
        failedJobsCount: jobRowsExp.filter((j) => String(j.status) === 'failed').length,
        completedExportsCount: completedCount,
        blockers: [
          ...(!ws.workerEnabled ? [String(ws.message || 'Render worker disabled')] : []),
          ...(!ws.ffmpegAvailable ? ['FFmpeg binary unavailable on host'] : []),
          ...(!verifiedDraftReady ? ['QA-verified draft render with validated SHA-256 checksum required before export'] : []),
        ],
        warnings: [],
      };

      const platformList = Object.values(PLATFORM_EXPORT_CONFIGS).map((cfg) => ({
        platform: cfg.platform,
        configVersion: cfg.configVersion,
        aspectRatio: cfg.aspectRatio,
        resolution: cfg.resolution,
        maxDurationSec: cfg.maxDurationSec,
        cropStrategy: cfg.cropStrategy,
        safeZoneLabel: `Top ${cfg.titleSafeZone.topPct}% · Bottom ${cfg.titleSafeZone.bottomPct}% · ${cfg.captionPlacement.anchor}`,
      }));

      const exportActions: Array<{
        actionId: (typeof ALLOWED_ARTIFACT_ACTION_IDS)[number];
        label: string;
        params?: Record<string, string | number | boolean | null>;
        disabled?: boolean;
        variant?: 'primary' | 'secondary' | 'subtle';
      }> = [];
      if (Number(audit.staleJobsCount ?? 0) > 0) {
        exportActions.push({
          actionId: 'recover_stale_edit_jobs',
          label: `Recover ${audit.staleJobsCount} Stale Job(s)`,
          params: { projectId: pid },
          variant: 'secondary',
        });
      }
      if (latestFailed?.id) {
        exportActions.push({
          actionId: 'retry_edit_job',
          label: 'Retry Latest Failed Job',
          params: { projectId: pid, jobId: String(latestFailed.id) },
          disabled: !ws.workerEnabled,
          variant: 'secondary',
        });
      }

      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-edit-exports-${pid}`,
        type: 'edit_exports',
        revision: Math.max(1, expRows.length + completedCount + (verifiedDraftReady ? 2 : 1)),
        status: !audit.readyForProductionExport || Number(audit.staleJobsCount ?? 0) > 0 ? 'needs_input' : 'ready',
        title: `Platform Exports & Production Readiness · ${String(params.activeProject.name || 'Edit Project').slice(0, 85)}`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          projectTitle: String(params.activeProject.name || 'Edit Project').slice(0, 160),
          readiness: {
            readyForProductionExport: Boolean(audit.readyForProductionExport),
            tenantIsolationVerified: Boolean(audit.tenantIsolationVerified ?? true),
            rightsConfirmedAll: Boolean(audit.rightsConfirmedAll),
            approvedManifestActive: Boolean(audit.approvedManifestActive),
            verifiedDraftReady: Boolean(audit.verifiedDraftReady),
            workerConfigured: Boolean(audit.workerConfigured),
            ffmpegAvailable: Boolean(audit.ffmpegAvailable),
            staleJobsCount: Math.max(0, Number(audit.staleJobsCount ?? 0)),
            failedJobsCount: Math.max(0, Number(audit.failedJobsCount ?? 0)),
            completedExportsCount: Math.max(0, Number(audit.completedExportsCount ?? completedCount)),
            blockers: (Array.isArray(audit.blockers) ? audit.blockers : []).slice(0, 12).map((b: any) => String(b).slice(0, 260)),
            warnings: (Array.isArray(audit.warnings) ? audit.warnings : []).slice(0, 12).map((w: any) => String(w).slice(0, 260)),
          },
          latestFailedJobId: latestFailed?.id ? String(latestFailed.id) : null,
          latestActiveJobId: latestActive?.id ? String(latestActive.id) : null,
          platforms: platformList,
          exports: expRows.slice(0, 30).map((ex: any) => {
            const qaObj = safeJson<Record<string, any>>(ex.qa_report_json, {});
            return {
              id: String(ex.id),
              platform: String(ex.platform || 'youtube').slice(0, 40),
              configVersion: String(ex.config_version || '2026.1').slice(0, 32),
              aspectRatio: String(ex.aspect_ratio || '9:16').slice(0, 16),
              resolution: String(ex.resolution || '1080x1920').slice(0, 32),
              cropStrategy: String(ex.crop_strategy || 'smart_center').slice(0, 32),
              status: String(ex.status || 'processing').slice(0, 40),
              outputChecksum: ex.output_checksum ? String(ex.output_checksum).slice(0, 128) : null,
              downloadUrl: ex.status === 'completed' && ex.downloadUrl ? String(ex.downloadUrl).slice(0, 500) : null,
              errorMessage: ex.error_message ? String(ex.error_message).slice(0, 360) : null,
              qaPassed: Boolean(qaObj?.pass || ex.status === 'completed'),
              createdAt: ex.created_at ? String(ex.created_at).slice(0, 64) : undefined,
            };
          }),
          actions: exportActions.length > 0 ? exportActions : undefined,
        },
      });
    }
  } else {
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-edit-project-notice-${cid}`,
      type: 'notice',
      revision: 1,
      status: 'needs_input',
      title: 'Select or Create an Edit Project',
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        severity: 'action_required',
        text:
          params.clarifications?.[0] ||
          'Choose an existing project above or create a new Edit Project so FRAMORA can securely isolate and index your uploaded footage, references, audio, and captions.',
      },
    });
  }

  return sanitizeServerGenerativeArtifacts(artifactsRaw);
}

const CREATE_INTENT_TO_ACTION_ID: Record<string, (typeof ALLOWED_ARTIFACT_ACTION_IDS)[number]> = {
  research_topics: 'create_run_research',
  idea_select: 'create_select_idea',
  brand_intelligence: 'create_save_brand_profile',
  campaign_brief: 'create_save_campaign',
  writing_style: 'create_followup_prompt',
  script_generate: 'create_generate_script',
  script_edit: 'create_preview_script_diff',
  script_approve: 'create_approve_script',
  voiceover_generate: 'create_generate_voiceover',
  visual_reference: 'create_followup_prompt',
  asset_library: 'create_followup_prompt',
  storyboard_generate: 'create_generate_storyboard',
  storyboard_edit: 'create_followup_prompt',
  production_graph_compile: 'create_compile_graph',
  plan_approve: 'create_approve_plan',
  render_execute: 'create_submit_render',
  render_status: 'create_run_preflight',
  timeline_edit: 'create_followup_prompt',
  export_social_versions: 'create_export_platform',
  project_overview: 'create_run_preflight',
};

export function buildServerCreateGenerativeArtifacts(params: {
  conversationId: string;
  runId: string;
  prompt: string;
  intents: string[];
  context: {
    project: any | null;
    brandProfile: any | null;
    campaignsCount: number;
    ideasCount: number;
    latestScript: any | null;
    latestScriptRevision: any | null;
    latestVoiceover: any | null;
    storyboard: any | null;
    latestApproval: any | null;
    latestRenderJob: any | null;
    exportsCount: number;
    currentStage: string;
    quotaAndEstimate?: any;
  };
  proposedActions: Array<{
    id: string;
    intent: string;
    title: string;
    description: string;
    endpoint: string;
    method: 'POST' | 'PATCH' | 'GET';
    payload?: Record<string, unknown>;
    requiresConfirmation?: boolean;
    estimatedCreditCost?: number;
    willChange?: string[];
    willRemainUnchanged?: string[];
    requiresApprovalAfter?: boolean;
    status?: 'ready' | 'executed';
  }>;
  clarifyingQuestions?: string[];
  suggestedActions?: string[];
  unconfirmedRightsAssets?: Array<{
    assetId: string;
    name: string;
    kind: string;
    category: string;
  }>;
  brandDetail?: {
    profile: any | null;
    revisions: any[];
    sources: any[];
    diff?: Array<{ field: string; before: string | null; after: string | null; kind: 'added' | 'changed' | 'removed' }>;
    suggestedNiches?: string[];
  } | null;
  researchDetail?: {
    runs: any[];
    ideas: any[];
  } | null;
  campaignDetail?: {
    campaigns: any[];
    selectedIdea?: any | null;
  } | null;
  writingStyleDetail?: {
    catalog: any[];
    durationPresets: any[];
    profiles: any[];
    calibration: {
      language: string;
      expectedWpm: number;
      targetWordCount: number;
      targetDurationSec: number;
      estimatedMinutes: number;
      disclaimer: string;
      measuredAudioSec?: number | null;
    };
  } | null;
  scriptDetail?: {
    script: any | null;
    revisions: any[];
    diff: Array<{ segmentId: string; type: string; kind: 'unchanged' | 'changed' | 'added' | 'removed'; before: string; after: string; wordDelta: number }>;
    measuredAudioSec?: number | null;
    storyboardInvalidated?: boolean;
  } | null;
  voiceoverDetail?: {
    configured: boolean;
    message?: string;
    models: any[];
    voices: any[];
    sessions: any[];
    uploadedAssets: any[];
    scriptApproved: boolean;
    activeScriptId: string | null;
    activeScriptRevisionId: string | null;
    activeScriptTitle: string | null;
    activeScriptSampleText: string;
    activeScriptWordCount: number;
  } | null;
  visualDetail?: {
    profiles: any[];
    revisionsByProfile: Record<string, any[]>;
    reStyles: any[];
    modes: Array<{ id: string; label: string; description: string }>;
    copyrightSafeguard: string;
  } | null;
  assetLibraryDetail?: {
    assets: any[];
    categoryCounts: Record<string, number>;
    categories: readonly string[];
    characters: any[];
  } | null;
  storyboardDetail?: {
    projectId?: string;
    storyboard: any | null;
    currentRevision: any | null;
    revisions: any[];
    diffFromPrevious?: Array<{ sceneId: string; sceneTitle: string; kind: 'added' | 'removed' | 'changed' | 'unchanged'; summary: string }>;
    graph?: {
      id: string;
      graphHash: string;
      status: string;
      nodes: any[];
      executionOrder?: string[];
      executionLevels?: string[][];
    } | null;
    planRevision?: { id: string; revision_number: number; content_hash: string; style_id: string | null } | null;
    latestApproval?: any | null;
    hasScript?: boolean;
    hasVoiceover?: boolean;
    hasVisualStyle?: boolean;
  } | null;
  renderMonitorDetail?: {
    projectId?: string;
    planRevisionId?: string | null;
    planHash?: string | null;
    preflight?: { ok: boolean; blockers: string[]; checks?: any[] } | null;
    monitor: any;
  } | null;
  timelineDetail?: {
    projectId?: string;
    timelines: any[];
    revisions: any[];
    activeCursor: any | null;
    hasStoryboard?: boolean;
    graphSummary?: {
      graphId: string;
      status: string;
      cacheHits: number;
      totalNodes: number;
      unchangedNodeIds?: string[];
      regeneratedNodeIds?: string[];
    } | null;
  } | null;
  exportDetail?: {
    projectId?: string;
    platforms: any[];
    exports: any[];
    hasVerifiedRender?: boolean;
    latestRenderJobId?: string | null;
    latestTimelineRevisionId?: string | null;
  } | null;
  revision?: number;
}): ServerGenerativeArtifact[] {
  const timestamp = new Date().toISOString();
  const qaSt = (v: unknown): 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =>
    v === 'PASS' || v === 'WARNING' || v === 'BLOCKED' ? v : 'NEEDS_REVISION';
  const ctx = params.context;
  const pid = ctx.project?.id ? String(ctx.project.id) : null;
  const projectTitle = String(ctx.project?.name || 'New Create Project').slice(0, 160);
  const rawRatio = String(ctx.project?.aspect_ratio || '9:16');
  const aspectRatio: '9:16' | '16:9' | '1:1' | '4:5' =
    rawRatio === '16:9' || rawRatio === '1:1' || rawRatio === '4:5' ? rawRatio : '9:16';

  const hasBrand = Boolean(ctx.brandProfile);
  const hasIdeaOrCampaign = ctx.ideasCount > 0 || ctx.campaignsCount > 0;
  const hasScript = Boolean(ctx.latestScript);
  const scriptApproved = Boolean(ctx.latestScriptRevision?.is_approved);
  const hasVoiceover = Boolean(ctx.latestVoiceover && ctx.latestVoiceover.status !== 'failed');
  const hasStoryboard = Boolean(ctx.storyboard);
  const planApproved = Boolean(ctx.latestApproval?.approval_status === 'approved');
  const renderDone = Boolean(ctx.latestRenderJob?.status === 'completed');
  const hasExports = ctx.exportsCount > 0;

  const doneSteps =
    (hasBrand ? 1 : 0) +
    (hasIdeaOrCampaign ? 1 : 0) +
    (hasScript ? 1 : 0) +
    (scriptApproved ? 1 : 0) +
    (hasVoiceover ? 1 : 0) +
    (hasStoryboard ? 1 : 0) +
    (planApproved ? 1 : 0) +
    (renderDone ? 1 : 0) +
    (hasExports ? 1 : 0);
  const overallPct = Math.min(100, Math.round((doneSteps / 9) * 100));

  const steps: Array<z.infer<typeof serverCreateProgressTrackerPayloadSchema>['steps'][number]> = [
    {
      id: 'brand_research',
      label: 'Brand & Niche Research',
      status: hasBrand || hasIdeaOrCampaign ? 'completed' : 'active',
      detail: `${ctx.ideasCount} ideas · ${ctx.campaignsCount} campaigns`,
      action: {
        actionId: 'create_run_research',
        label: hasIdeaOrCampaign ? 'Research More' : 'Run Research',
        params: { projectId: pid, topic: params.prompt.slice(0, 140) },
        variant: hasIdeaOrCampaign ? 'subtle' : 'secondary',
      },
    },
    {
      id: 'script',
      label: 'Script & Revision QA',
      status: scriptApproved ? 'completed' : hasScript ? 'active' : 'pending',
      detail: ctx.latestScript
        ? `${ctx.latestScript.actual_count ?? 0}/${ctx.latestScript.target_count ?? 0}w${scriptApproved ? ' · approved' : ' · draft'}`
        : 'Awaiting script draft',
      action:
        ctx.latestScript && !scriptApproved && pid
          ? {
              actionId: 'create_approve_script',
              label: 'Approve Script',
              params: {
                projectId: pid,
                scriptId: String(ctx.latestScript.id),
                revisionId: ctx.latestScriptRevision?.id ? String(ctx.latestScriptRevision.id) : null,
              },
              variant: 'primary',
            }
          : pid
            ? {
                actionId: 'create_generate_script',
                label: hasScript ? 'Regenerate Script' : 'Generate Script',
                params: { projectId: pid, topic: params.prompt.slice(0, 140) },
                variant: hasScript ? 'subtle' : 'primary',
              }
            : undefined,
    },
    {
      id: 'voiceover',
      label: 'Voiceover & Alignment',
      status: hasVoiceover ? 'completed' : scriptApproved ? 'active' : 'blocked',
      detail: ctx.latestVoiceover
        ? `Status ${ctx.latestVoiceover.status}`
        : scriptApproved
          ? 'Ready to synthesize speech'
          : 'Requires approved script revision hash',
      action:
        pid && scriptApproved
          ? {
              actionId: 'create_generate_voiceover',
              label: 'Synthesize Voice',
              params: {
                projectId: pid,
                scriptId: ctx.latestScript?.id ? String(ctx.latestScript.id) : null,
                scriptRevisionId: ctx.latestScriptRevision?.id ? String(ctx.latestScriptRevision.id) : null,
              },
              variant: hasVoiceover ? 'subtle' : 'secondary',
            }
          : undefined,
    },
    {
      id: 'storyboard',
      label: 'Storyboard & Production Plan',
      status: planApproved ? 'completed' : hasStoryboard ? 'active' : hasScript ? 'pending' : 'blocked',
      detail: planApproved
        ? `Approved hash ${String(ctx.latestApproval?.plan_hash || '').slice(0, 8)}`
        : hasStoryboard
          ? `Draft status ${ctx.storyboard.status}`
          : 'Awaiting storyboard build',
      action:
        pid && !planApproved
          ? hasStoryboard
            ? {
                actionId: 'create_compile_graph',
                label: 'Compile & Approve Plan',
                params: { projectId: pid },
                variant: 'primary',
              }
            : {
                actionId: 'create_generate_storyboard',
                label: 'Generate Storyboard',
                params: { projectId: pid },
                variant: hasScript ? 'secondary' : 'subtle',
              }
          : undefined,
    },
    {
      id: 'render_export',
      label: 'Cloud Render & Exports',
      status: renderDone ? 'completed' : planApproved ? 'active' : 'blocked',
      detail: ctx.latestRenderJob
        ? `${ctx.latestRenderJob.status} (${ctx.latestRenderJob.progress ?? 0}%)`
        : planApproved
          ? 'Ready for deterministic render preflight'
          : 'Locked until plan hash approved',
      action:
        pid && planApproved
          ? {
              actionId: renderDone ? 'create_export_platform' : 'create_submit_render',
              label: renderDone ? 'Export Social Cuts' : 'Submit Render',
              params: { projectId: pid, platform: 'youtube_shorts' },
              variant: 'primary',
            }
          : undefined,
    },
  ];

  const unconfirmed = (params.unconfirmedRightsAssets || []).slice(0, 10);
  const trackerActions: Array<z.infer<typeof serverGenerativeActionSchema>> = [];
  if (pid) {
    trackerActions.push({
      actionId: 'create_run_preflight',
      label: 'Run Render Preflight',
      params: { projectId: pid },
      variant: 'subtle',
    });
  }
  for (const follow of (params.suggestedActions || []).slice(0, 2)) {
    trackerActions.push({
      actionId: 'create_followup_prompt',
      label: String(follow).slice(0, 80),
      params: { prompt: String(follow).slice(0, 320) },
      variant: 'secondary',
    });
  }

  const artifactsRaw: unknown[] = [
    {
      schemaVersion: 1,
      id: `gen-create-progress-${pid || params.conversationId}`,
      type: 'create_progress_tracker',
      revision: Math.max(1, params.revision ?? doneSteps + 1),
      status: unconfirmed.length > 0 ? 'needs_input' : 'ready',
      title: `Create Pipeline · ${projectTitle}`.slice(0, 160),
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        projectTitle,
        aspectRatio,
        currentStage: String(ctx.currentStage || 'idea_research').slice(0, 80),
        overallPct,
        activeBrand: ctx.brandProfile
          ? {
              id: String(ctx.brandProfile.id),
              name: String(ctx.brandProfile.name || 'Primary Brand').slice(0, 160),
              niche: ctx.brandProfile.niche ? String(ctx.brandProfile.niche).slice(0, 160) : null,
              status: String(ctx.brandProfile.status || 'draft').slice(0, 40),
            }
          : null,
        campaignsCount: Math.max(0, Number(ctx.campaignsCount ?? 0)),
        ideasCount: Math.max(0, Number(ctx.ideasCount ?? 0)),
        activeScript: ctx.latestScript
          ? {
              id: String(ctx.latestScript.id),
              title: String(ctx.latestScript.title || 'Draft Script').slice(0, 200),
              actualWords: Math.max(0, Number(ctx.latestScript.actual_count ?? 0)),
              targetWords: Math.max(0, Number(ctx.latestScript.target_count ?? 0)),
              revisionId: ctx.latestScriptRevision?.id ? String(ctx.latestScriptRevision.id) : null,
              revisionNumber: ctx.latestScriptRevision?.revision_number
                ? Math.max(1, Number(ctx.latestScriptRevision.revision_number))
                : undefined,
              qaStatus: ctx.latestScriptRevision?.qa_status
                ? String(ctx.latestScriptRevision.qa_status).slice(0, 40)
                : undefined,
              approved: scriptApproved,
            }
          : null,
        activeVoiceover: ctx.latestVoiceover
          ? {
              id: String(ctx.latestVoiceover.id),
              status: String(ctx.latestVoiceover.status || 'draft').slice(0, 40),
              durationSec:
                ctx.latestVoiceover.duration_sec != null
                  ? Math.max(0, Number(ctx.latestVoiceover.duration_sec))
                  : null,
              voiceId: ctx.latestVoiceover.voice_id ? String(ctx.latestVoiceover.voice_id).slice(0, 120) : null,
            }
          : null,
        activeStoryboard: ctx.storyboard
          ? {
              id: String(ctx.storyboard.id),
              status: String(ctx.storyboard.status || 'draft').slice(0, 40),
              scenesCount: Math.max(0, Number(ctx.storyboard.scenes_count ?? 0)),
            }
          : null,
        productionPlan: ctx.latestApproval
          ? {
              planId: ctx.latestApproval.plan_id ? String(ctx.latestApproval.plan_id) : null,
              revisionId: ctx.latestApproval.plan_revision_id ? String(ctx.latestApproval.plan_revision_id) : null,
              approved: planApproved,
              planHash: ctx.latestApproval.plan_hash ? String(ctx.latestApproval.plan_hash).slice(0, 128) : null,
            }
          : null,
        latestRender: ctx.latestRenderJob
          ? {
              jobId: String(ctx.latestRenderJob.id),
              status: String(ctx.latestRenderJob.status || 'queued').slice(0, 40),
              progress: Math.max(0, Math.min(100, Number(ctx.latestRenderJob.progress ?? 0))),
              stage: ctx.latestRenderJob.stage ? String(ctx.latestRenderJob.stage).slice(0, 120) : null,
              outputAssetId: ctx.latestRenderJob.output_asset_id
                ? String(ctx.latestRenderJob.output_asset_id).slice(0, 120)
                : null,
            }
          : null,
        exportsCount: Math.max(0, Number(ctx.exportsCount ?? 0)),
        quotaAndEstimate: ctx.quotaAndEstimate
          ? {
              isEstimate: Boolean(ctx.quotaAndEstimate.isEstimate),
              billingCommercialConfigured: Boolean(ctx.quotaAndEstimate.billingCommercialConfigured),
              availableCredits: Math.max(0, Number(ctx.quotaAndEstimate.availableCredits ?? 0)),
              reservedCredits: Math.max(0, Number(ctx.quotaAndEstimate.reservedCredits ?? 0)),
              aiTokensUsedToday: Math.max(0, Number(ctx.quotaAndEstimate.aiTokensUsedToday ?? 0)),
              aiDailyTokenLimit: Math.max(1, Number(ctx.quotaAndEstimate.aiDailyTokenLimit ?? 250000)),
              ttsCharsUsedToday: Math.max(0, Number(ctx.quotaAndEstimate.ttsCharsUsedToday ?? 0)),
              ttsDailyCharLimit: Math.max(1, Number(ctx.quotaAndEstimate.ttsDailyCharLimit ?? 120000)),
              storageBytesUsed: Math.max(0, Number(ctx.quotaAndEstimate.storageBytesUsed ?? 0)),
              storageQuotaBytes: Math.max(1, Number(ctx.quotaAndEstimate.storageQuotaBytes ?? 500 * 1024 * 1024)),
              activeRenders: Math.max(0, Number(ctx.quotaAndEstimate.activeRenders ?? 0)),
              maxConcurrentRenders: Math.max(1, Number(ctx.quotaAndEstimate.maxConcurrentRenders ?? 4)),
              note: String(ctx.quotaAndEstimate.note || '').slice(0, 240),
            }
          : undefined,
        steps,
        actions: trackerActions.length > 0 ? trackerActions : undefined,
      },
    },
  ];

  if (
    params.proposedActions.length > 0 ||
    unconfirmed.length > 0 ||
    (params.clarifyingQuestions && params.clarifyingQuestions.length > 0)
  ) {
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-proposal-${params.runId}`,
      type: 'create_composer_proposal',
      revision: 1,
      status: unconfirmed.length > 0 || (params.clarifyingQuestions?.length ?? 0) > 0 ? 'needs_input' : 'ready',
      title: `Action Plan · ${projectTitle}`.slice(0, 160),
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        projectTitle,
        runId: params.runId,
        intents: params.intents.slice(0, 12).map((i) => String(i).slice(0, 80)),
        summary: `Stage "${ctx.currentStage}" · ${params.proposedActions.length} proposed action(s)${unconfirmed.length > 0 ? ` · ${unconfirmed.length} asset(s) need rights confirmation` : ''}`.slice(0, 400),
        clarifyingQuestions: (params.clarifyingQuestions || []).slice(0, 6).map((q) => String(q).slice(0, 320)),
        suggestedFollowups: (params.suggestedActions || []).slice(0, 6).map((s) => String(s).slice(0, 160)),
        unconfirmedRightsAssets: unconfirmed.map((u) => ({
          assetId: String(u.assetId).slice(0, 120),
          name: String(u.name).slice(0, 200),
          kind: String(u.kind).slice(0, 60),
          category: String(u.category).slice(0, 60),
        })),
        proposals: params.proposedActions.slice(0, 8).map((a) => ({
          id: String(a.id).slice(0, 120),
          intent: String(a.intent).slice(0, 80),
          title: String(a.title).slice(0, 200),
          description: String(a.description).slice(0, 360),
          endpoint: String(a.endpoint).slice(0, 260),
          method: a.method,
          requiresConfirmation: Boolean(a.requiresConfirmation),
          estimatedCreditCost: Math.max(0, Number(a.estimatedCreditCost ?? 0)),
          willChange: (a.willChange || []).slice(0, 6).map((x) => String(x).slice(0, 220)),
          willRemainUnchanged: (a.willRemainUnchanged || []).slice(0, 6).map((x) => String(x).slice(0, 220)),
          requiresApprovalAfter: Boolean(a.requiresApprovalAfter),
          status: a.status === 'executed' ? ('executed' as const) : ('ready' as const),
          actionId: CREATE_INTENT_TO_ACTION_ID[a.intent] || 'create_followup_prompt',
          actionParams: {
            projectId: pid,
            topic: params.prompt.slice(0, 140),
            scriptId: typeof a.payload?.scriptId === 'string' ? a.payload.scriptId : null,
            revisionId:
              typeof a.payload?.scriptRevisionId === 'string'
                ? a.payload.scriptRevisionId
                : typeof a.payload?.revisionId === 'string'
                  ? a.payload.revisionId
                  : null,
            platform: typeof a.payload?.platform === 'string' ? a.payload.platform : null,
            planHash: typeof a.payload?.planHash === 'string' ? a.payload.planHash : null,
          },
        })),
      },
    });
  }

  if (params.intents.includes('brand_intelligence') || params.brandDetail) {
    const bd = params.brandDetail ?? {
      profile: ctx.brandProfile,
      revisions: [],
      sources: [],
      diff: [],
      suggestedNiches: [],
    };
    const bp = bd.profile ?? ctx.brandProfile ?? null;
    const revs = Array.isArray(bd.revisions) ? bd.revisions : [];
    const curRev = revs[0] ?? null;
    const parseSec = (val: unknown) => safeJson<Record<string, unknown>>(val, {});
    const rawEvidence = curRev ? safeJson<Array<Record<string, any>>>(curRev.evidence_json, []) : [];
    const mappedEvidence = rawEvidence.slice(0, 40).map((ev) => ({
      field: String(ev?.field || 'identity.brandName').slice(0, 120),
      valueText: (typeof ev?.value === 'string' ? ev.value : JSON.stringify(ev?.value ?? '')).slice(0, 320),
      sourceRef: String(ev?.sourceRef || '').slice(0, 160),
      sourceLocation: String(ev?.sourceLocation || 'Brand profile').slice(0, 240),
      extractedAt: String(ev?.extractedAt || timestamp).slice(0, 64),
      evidenceStatus: String(ev?.evidenceStatus || 'suggested').slice(0, 40),
      verifiedByUser: Boolean(ev?.verifiedByUser),
      version: Math.max(1, Number(ev?.version ?? 1)),
    }));
    const brandActions: Array<z.infer<typeof serverGenerativeActionSchema>> = [];
    if (!bp) {
      brandActions.push({
        actionId: 'create_save_brand_profile',
        label: 'Initialize Brand Profile',
        params: { projectId: pid, name: projectTitle },
        variant: 'primary',
      });
    } else {
      brandActions.push({
        actionId: 'create_brand_analyze',
        label: 'Analyze Sources & Synthesize',
        params: { brandId: String(bp.id), projectId: pid },
        variant: 'secondary',
      });
      if (curRev && bp.approved_revision_id !== curRev.id) {
        brandActions.push({
          actionId: 'create_brand_approve',
          label: `Approve Revision #${curRev.revision_number ?? 1}`,
          params: {
            brandId: String(bp.id),
            revisionId: String(curRev.id),
            contentHash: String(curRev.content_hash || ''),
          },
          variant: 'primary',
        });
      }
    }

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-brand-${bp?.id || params.conversationId}`,
      type: 'create_brand_intelligence',
      revision: Math.max(1, curRev?.revision_number ?? 1),
      status: bp ? (bp.status === 'approved' ? 'ready' : 'needs_input') : 'needs_input',
      title: bp ? `Brand Intelligence · ${String(bp.name || 'Brand').slice(0, 100)}` : 'Brand Intelligence Setup',
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        brandProfile: bp
          ? {
              id: String(bp.id),
              name: String(bp.name || 'Brand').slice(0, 160),
              industry: String(bp.industry || '').slice(0, 120),
              niche: String(bp.niche || '').slice(0, 120),
              customNiche: String(bp.custom_niche || '').slice(0, 120),
              status: String(bp.status || 'draft').slice(0, 40),
              currentRevisionId: bp.current_revision_id ? String(bp.current_revision_id) : null,
              approvedRevisionId: bp.approved_revision_id ? String(bp.approved_revision_id) : null,
            }
          : null,
        suggestedNiches: (bd.suggestedNiches || []).slice(0, 20),
        activeRevision: curRev
          ? {
              id: String(curRev.id),
              revisionNumber: Math.max(1, Number(curRev.revision_number ?? 1)),
              contentHash: String(curRev.content_hash || '').slice(0, 128),
              createdByKind: String(curRev.created_by_kind || 'user').slice(0, 40),
              summary: String(curRev.summary || 'Brand revision').slice(0, 260),
              approvedAt: curRev.approved_at ? String(curRev.approved_at).slice(0, 64) : null,
              approvedBy: curRev.approved_by ? String(curRev.approved_by).slice(0, 160) : null,
              sections: {
                identity: parseSec(curRev.identity_json),
                audience: parseSec(curRev.audience_json),
                writingIdentity: parseSec(curRev.writing_identity_json),
                visualIdentity: parseSec(curRev.visual_identity_json),
                contentStrategy: parseSec(curRev.content_strategy_json),
                businessInfo: parseSec(curRev.business_info_json),
              },
            }
          : null,
        evidence: mappedEvidence,
        sources: (Array.isArray(bd.sources) ? bd.sources : []).slice(0, 25).map((s: any) => ({
          id: String(s.id),
          category: String(s.category || 'brand_doc').slice(0, 60),
          title: String(s.title || 'Source').slice(0, 200),
          sourceUrl: s.source_url ? String(s.source_url).slice(0, 500) : null,
          extractionStatus: String(s.extraction_status || 'extracted').slice(0, 40),
          extractedPreview: s.extracted_text ? String(s.extracted_text).slice(0, 320) : undefined,
          createdAt: s.created_at ? String(s.created_at).slice(0, 64) : undefined,
        })),
        revisions: revs.slice(0, 15).map((r: any) => ({
          id: String(r.id),
          revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
          createdByKind: String(r.created_by_kind || 'user').slice(0, 40),
          summary: String(r.summary || '').slice(0, 260),
          contentHash: String(r.content_hash || '').slice(0, 128),
          approvedAt: r.approved_at ? String(r.approved_at).slice(0, 64) : null,
          createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
        })),
        diffEntries: (Array.isArray(bd.diff) ? bd.diff : []).slice(0, 25),
        actions: brandActions.length > 0 ? brandActions : undefined,
      },
    });
  }

  if (params.intents.includes('research_topics') || params.intents.includes('idea_select') || params.researchDetail) {
    const rd = params.researchDetail ?? { runs: [], ideas: [] };
    const latestRun = rd.runs?.[0] ?? null;
    const rawFilters = safeJson<Record<string, any>>(latestRun?.filters_json, {});
    const rawResolved = safeJson<Record<string, any>>(latestRun?.resolved_params_json, {});
    const sourcesList = safeJson<any[]>(latestRun?.sources_consulted_json, []).map((s) =>
      String(s?.source || s?.url || 'public_signal').slice(0, 160),
    );
    const limsList = safeJson<string[]>(latestRun?.limitations_json, []).map((l) => String(l).slice(0, 260));

    const mappedIdeas = (Array.isArray(rd.ideas) ? rd.ideas : []).slice(0, 25).map((idea: any, i: number) => {
      const sc = safeJson<Record<string, any>>(idea.scores_json ?? idea.scores, {});
      const evRefs = safeJson<string[]>(idea.evidence_refs_json ?? idea.evidence_refs, []);
      const srcDates = safeJson<string[]>(idea.source_dates_json, []);
      const cat =
        idea.trend_category === 'trending_now' ||
        idea.trend_category === 'emerging_opportunity' ||
        idea.trend_category === 'breakout_content' ||
        idea.trend_category === 'evergreen_demand'
          ? idea.trend_category
          : 'original_ai_idea';
      const st =
        idea.status === 'SAVED' ||
        idea.status === 'SELECTED' ||
        idea.status === 'IN_PRODUCTION' ||
        idea.status === 'PUBLISHED' ||
        idea.status === 'REJECTED' ||
        idea.status === 'ARCHIVED'
          ? idea.status
          : 'DISCOVERED';
      return {
        id: String(idea.id),
        rankOrder: Math.max(1, Number(idea.rank_order ?? i + 1)),
        title: String(idea.title || 'Untitled Idea').slice(0, 200),
        topicDescription: String(idea.topic_description || '').slice(0, 420),
        originalAngle: String(idea.original_angle || '').slice(0, 320),
        suggestedHook: String(idea.suggested_hook || '').slice(0, 280),
        recommendedFormat: String(idea.recommended_format || 'short').slice(0, 40),
        trendCategory: cat as any,
        overallScore: Math.max(0, Math.min(10, Number(sc.overall ?? 0))),
        scoreBreakdown: {
          nicheRelevance: Math.max(0, Math.min(1, Number(sc.nicheRelevance ?? 0.8))),
          audienceDemand: Math.max(0, Math.min(1, Number(sc.audienceDemand ?? 0.75))),
          trendFreshness: Math.max(0, Math.min(1, Number(sc.trendFreshness ?? 0.7))),
          platformSuitability: Math.max(0, Math.min(1, Number(sc.platformSuitability ?? 0.85))),
          contentGap: Math.max(0, Math.min(1, Number(sc.contentGap ?? 0.75))),
          originality: Math.max(0, Math.min(1, Number(sc.originality ?? 0.8))),
          brandFit: Math.max(0, Math.min(1, Number(sc.brandFit ?? 0.75))),
          rationale: String(sc.rationale || 'Transparent multi-factor evaluation.').slice(0, 280),
        },
        evidenceRefs: evRefs.slice(0, 6).map((x) => String(x).slice(0, 400)),
        sourceDates: srcDates.slice(0, 6).map((x) => String(x).slice(0, 64)),
        countryRegion: String(idea.country_region || 'global').slice(0, 40),
        estimatedDurationSec: Math.max(10, Math.min(3600, Number(idea.estimated_duration_sec ?? 60))),
        calendarDate: idea.calendar_date ? String(idea.calendar_date).slice(0, 32) : null,
        status: st as any,
        duplicateSimilarity: typeof idea.duplicate_similarity === 'number' ? Math.max(0, Math.min(1, idea.duplicate_similarity)) : undefined,
      };
    });

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-research-${pid || params.conversationId}`,
      type: 'create_research_hub',
      revision: Math.max(1, mappedIdeas.length + 1),
      status: mappedIdeas.length > 0 ? 'ready' : 'needs_input',
      title: `Research & Idea Hub (${mappedIdeas.length} ideas)`,
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        latestRun: latestRun
          ? {
              id: String(latestRun.id),
              query: String(latestRun.query || params.prompt).slice(0, 300),
              niche: rawResolved.niche ? String(rawResolved.niche).slice(0, 160) : undefined,
              platform: rawFilters.platform ? String(rawFilters.platform).slice(0, 60) : undefined,
              country: rawFilters.country ? String(rawFilters.country).slice(0, 40) : undefined,
              language: rawFilters.language ? String(rawFilters.language).slice(0, 24) : undefined,
              dateWindow: rawFilters.dateWindow ? String(rawFilters.dateWindow).slice(0, 24) : undefined,
              status: String(latestRun.status || 'completed').slice(0, 40),
              sourcesConsulted: sourcesList.slice(0, 12),
              limitations: limsList.slice(0, 10),
              createdAt: latestRun.created_at ? String(latestRun.created_at).slice(0, 64) : undefined,
            }
          : null,
        ideas: mappedIdeas,
        actions: [
          {
            actionId: 'create_run_research',
            label: mappedIdeas.length > 0 ? 'Run Fresh Research' : 'Discover Topics',
            params: { projectId: pid, topic: params.prompt.slice(0, 140) },
            variant: 'primary',
          },
        ],
      },
    });
  }

  if (params.intents.includes('campaign_brief') || params.campaignDetail) {
    const cd = params.campaignDetail ?? { campaigns: [], selectedIdea: null };
    const mappedCampaigns = (Array.isArray(cd.campaigns) ? cd.campaigns : []).slice(0, 15).map((c: any) => {
      const ar = String(c.aspect_ratio || aspectRatio);
      const safeAr: '9:16' | '16:9' | '1:1' | '4:5' =
        ar === '16:9' || ar === '1:1' || ar === '4:5' ? ar : '9:16';
      const st: 'draft' | 'active' | 'completed' | 'archived' =
        c.status === 'active' || c.status === 'completed' || c.status === 'archived' ? c.status : 'draft';
      const cons = safeJson<Record<string, any>>(c.constraints_json, {});
      return {
        id: String(c.id),
        title: String(c.title || 'Campaign Brief').slice(0, 160),
        objective: String(c.objective || '').slice(0, 600),
        niche: String(c.niche || '').slice(0, 120),
        targetAudience: String(c.target_audience || '').slice(0, 300),
        primaryPlatform: String(c.primary_platform || 'youtube_shorts').slice(0, 60),
        aspectRatio: safeAr,
        language: String(c.language || 'en').slice(0, 24),
        writingDirection: String(c.writing_direction || '').slice(0, 400),
        visualDirection: String(c.visual_direction || '').slice(0, 400),
        durationTargetSec: Math.max(10, Math.min(3600, Number(c.duration_target_sec ?? 60))),
        status: st,
        brandProfileId: c.brand_profile_id ? String(c.brand_profile_id) : null,
        selectedIdeaId: cons.selectedIdeaId ? String(cons.selectedIdeaId) : null,
        updatedAt: c.updated_at ? String(c.updated_at).slice(0, 64) : undefined,
      };
    });

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-campaign-${pid || params.conversationId}`,
      type: 'create_campaign_brief',
      revision: Math.max(1, mappedCampaigns.length + 1),
      status: mappedCampaigns.length > 0 ? 'ready' : 'needs_input',
      title: `Campaign & Video Briefs (${mappedCampaigns.length})`,
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        campaigns: mappedCampaigns,
        activeBrandId: ctx.brandProfile?.id ? String(ctx.brandProfile.id) : null,
        selectedIdeaId: cd.selectedIdea?.id ? String(cd.selectedIdea.id) : null,
        selectedIdeaTitle: cd.selectedIdea?.title ? String(cd.selectedIdea.title).slice(0, 200) : null,
      },
    });
  }

  if (params.writingStyleDetail && (params.intents.includes('writing_style') || params.intents.includes('script_generate'))) {
    const wsd = params.writingStyleDetail;
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-style-${pid || params.conversationId}`,
      type: 'create_writing_style',
      revision: Math.max(1, (wsd.profiles?.length ?? 0) + 1),
      status: 'ready',
      title: `Writing Style & Duration (${wsd.calibration.targetDurationSec}s · ${wsd.calibration.targetWordCount}w)`,
      defaultOpen: params.intents.includes('writing_style'),
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        catalog: (wsd.catalog || []).slice(0, 20).map((c: any) => ({
          id: String(c.id),
          name: String(c.name).slice(0, 120),
          explanation: String(c.explanation || '').slice(0, 320),
          exampleHook: String(c.exampleHook || '').slice(0, 260),
          toneDescription: String(c.toneDescription || '').slice(0, 160),
          suitableVideoTypes: Array.isArray(c.suitableVideoTypes) ? c.suitableVideoTypes.slice(0, 6).map(String) : [],
          narrativeTraits: Array.isArray(c.narrativeTraits) ? c.narrativeTraits.slice(0, 6).map(String) : [],
        })),
        durationPresets: (wsd.durationPresets || []).slice(0, 16).map((p: any) => ({
          id: String(p.id),
          label: String(p.label).slice(0, 48),
          seconds: Math.max(5, Number(p.seconds ?? 60)),
          category: p.category === 'medium' || p.category === 'long' ? p.category : 'short',
        })),
        profiles: (wsd.profiles || []).slice(0, 15).map((p: any) => {
          const parsedAnalysis = safeJson<Record<string, any>>(p.analysis_json, {});
          const parsedHyb = safeJson<string[]>(p.hybrid_components_json, []);
          return {
            id: String(p.id),
            name: String(p.name || 'Custom Style').slice(0, 140),
            baseStyle: String(p.base_style || 'educational_explainer').slice(0, 64),
            isHybrid: Boolean(p.is_hybrid),
            hybridComponents: parsedHyb.slice(0, 6).map(String),
            toneDescription: String(p.tone_description || '').slice(0, 200),
            customDirection: String(p.custom_direction || '').slice(0, 600),
            analysisSummary: Object.keys(parsedAnalysis).length > 0
              ? {
                  hookStructure: parsedAnalysis.hookStructure ? String(parsedAnalysis.hookStructure).slice(0, 200) : undefined,
                  sentenceLengthProfile: parsedAnalysis.sentenceLengthProfile ? String(parsedAnalysis.sentenceLengthProfile).slice(0, 160) : undefined,
                  pacing: parsedAnalysis.pacing ? String(parsedAnalysis.pacing).slice(0, 48) : undefined,
                  copyrightNotice: parsedAnalysis.copyrightNotice ? String(parsedAnalysis.copyrightNotice).slice(0, 220) : undefined,
                  qaWarnings: Array.isArray(parsedAnalysis.qaWarnings)
                    ? parsedAnalysis.qaWarnings.slice(0, 6).map(String)
                    : Array.isArray(parsedAnalysis.qa?.warnings)
                      ? parsedAnalysis.qa.warnings.slice(0, 6).map(String)
                      : undefined,
                }
              : undefined,
          };
        }),
        calibration: {
          language: String(wsd.calibration.language || 'en').slice(0, 24),
          expectedWpm: Math.max(60, Math.min(240, Number(wsd.calibration.expectedWpm ?? 140))),
          targetWordCount: Math.max(10, Number(wsd.calibration.targetWordCount ?? 140)),
          targetDurationSec: Math.max(5, Number(wsd.calibration.targetDurationSec ?? 60)),
          estimatedMinutes: Math.max(0, Number(wsd.calibration.estimatedMinutes ?? 1)),
          disclaimer: String(wsd.calibration.disclaimer || 'Estimated before speech synthesis.').slice(0, 240),
          measuredAudioSec: wsd.calibration.measuredAudioSec ?? null,
        },
      },
    });
  }

  if (params.scriptDetail && (params.intents.includes('script_generate') || params.intents.includes('script_edit') || params.intents.includes('script_approve') || params.scriptDetail.script)) {
    const sd = params.scriptDetail;
    const revs = Array.isArray(sd.revisions) ? sd.revisions : [];
    const curRev = revs[0] ?? null;
    const segsRaw = safeJson<any[]>(curRev?.segments_json, []);
    const lockedIdsRaw = safeJson<string[]>(curRev?.locked_segment_ids_json, []);
    const qaRaw = safeJson<Record<string, any>>(curRev?.qa_report_json, {});
    const qaSt = (v: unknown): 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' =>
      v === 'PASS' || v === 'WARNING' || v === 'BLOCKED' ? v : 'NEEDS_REVISION';

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-script-${pid || params.conversationId}`,
      type: 'create_script_studio',
      revision: Math.max(1, revs.length + 1),
      status: sd.script ? 'ready' : 'needs_input',
      title: sd.script ? `Script Studio · ${String(sd.script.title).slice(0, 80)} (v${curRev?.revision_number ?? 1})` : 'Script Studio',
      defaultOpen: true,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        script: sd.script
          ? {
              id: String(sd.script.id),
              title: String(sd.script.title || 'Draft Script').slice(0, 180),
              language: String(sd.script.language || 'en').slice(0, 24),
              version: Math.max(1, Number(sd.script.version ?? 1)),
              targetCount: Math.max(10, Number(sd.script.target_count ?? 140)),
              actualCount: Math.max(0, Number(sd.script.actual_count ?? 0)),
            }
          : null,
        activeRevision: curRev
          ? {
              id: String(curRev.id),
              revisionNumber: Math.max(1, Number(curRev.revision_number ?? 1)),
              writingStyleId: curRev.writing_style_id ? String(curRev.writing_style_id) : null,
              targetDurationSec: Math.max(5, Number(curRev.target_duration_sec ?? 60)),
              expectedWpm: Math.max(60, Math.min(240, Number(curRev.expected_wpm ?? 140))),
              targetWordCount: Math.max(10, Number(curRev.target_word_count ?? 140)),
              actualWordCount: Math.max(0, Number(curRev.actual_word_count ?? 0)),
              estimatedDurationSec: Math.max(0, Number(curRev.estimated_duration_sec ?? 0)),
              qaStatus: qaSt(curRev.qa_status),
              contentHash: String(curRev.content_hash || '').slice(0, 128),
              isApproved: Boolean(curRev.is_approved),
              editSource: String(curRev.edit_source || 'manual_edit').slice(0, 40),
              editSummary: String(curRev.edit_summary || '').slice(0, 260),
              lockedSegmentIds: lockedIdsRaw.slice(0, 30).map(String),
              segments: segsRaw.slice(0, 30).map((s, idx) => ({
                id: String(s.id || `seg-${idx + 1}`).slice(0, 120),
                order: Math.max(1, Number(s.order ?? idx + 1)),
                type: String(s.type || 'main_explanation').slice(0, 48),
                text: String(s.text || '').slice(0, 4000),
                wordCount: Math.max(0, Number(s.wordCount ?? 0)),
                estimatedDurationSec: Math.max(0, Number(s.estimatedDurationSec ?? 0)),
                writingDirection: String(s.writingDirection || '').slice(0, 220),
                deliverySuggestion: String(s.deliverySuggestion || 'neutral').slice(0, 64),
                sourceRefs: Array.isArray(s.sourceRefs) ? s.sourceRefs.slice(0, 8).map(String) : [],
                qaStatus: qaSt(s.qaStatus ?? 'PASS'),
                locked: Boolean(s.locked || lockedIdsRaw.includes(String(s.id))),
              })),
              qaChecks: Array.isArray(qaRaw.checks)
                ? qaRaw.checks.slice(0, 8).map((c: any) => ({
                    dimension:
                      c.dimension === 'hook' ||
                      c.dimension === 'narrative' ||
                      c.dimension === 'retention' ||
                      c.dimension === 'factual' ||
                      c.dimension === 'brand' ||
                      c.dimension === 'speech'
                        ? c.dimension
                        : 'narrative',
                    status: qaSt(c.status),
                    score: Math.max(0, Math.min(100, Number(c.score ?? 80))),
                    findings: Array.isArray(c.findings) ? c.findings.slice(0, 6).map((f: any) => String(f).slice(0, 260)) : [],
                    suggestions: Array.isArray(c.suggestions) ? c.suggestions.slice(0, 6).map((sg: any) => String(sg).slice(0, 260)) : [],
                  }))
                : [],
              calibrationNote: String(qaRaw.calibrationNote || '').slice(0, 260),
            }
          : null,
        revisions: revs.slice(0, 15).map((r: any) => ({
          id: String(r.id),
          revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
          actualWordCount: Math.max(0, Number(r.actual_word_count ?? 0)),
          estimatedDurationSec: Math.max(0, Number(r.estimated_duration_sec ?? 0)),
          qaStatus: String(r.qa_status || 'PASS').slice(0, 32),
          editSource: String(r.edit_source || 'manual_edit').slice(0, 40),
          editSummary: String(r.edit_summary || '').slice(0, 200),
          isApproved: Boolean(r.is_approved),
          createdAt: r.created_at ? String(r.created_at).slice(0, 64) : undefined,
        })),
        diffEntries: (Array.isArray(sd.diff) ? sd.diff : []).slice(0, 25).map((d) => ({
          segmentId: String(d.segmentId).slice(0, 120),
          type: String(d.type).slice(0, 48),
          kind: d.kind,
          before: String(d.before || '').slice(0, 800),
          after: String(d.after || '').slice(0, 800),
          wordDelta: Math.trunc(Number(d.wordDelta ?? 0)),
        })),
        measuredAudioSec: sd.measuredAudioSec ?? null,
        storyboardInvalidated: Boolean(sd.storyboardInvalidated),
      },
    });
  }

  if (params.voiceoverDetail && (params.intents.includes('voiceover_generate') || params.voiceoverDetail.sessions.length > 0)) {
    const vd = params.voiceoverDetail;
    const sess = vd.sessions[0] ?? null;
    const sessSegs = safeJson<any[]>(sess?.segments_json, []);
    const sessSettings = safeJson<Record<string, any>>(sess?.settings_json, {});
    const sessDict = safeJson<any[]>(sess?.pronunciation_dict_json, []);
    const sessAlign = safeJson<Record<string, any>>(sess?.alignment_json, {});
    const sessQa = safeJson<Record<string, any>>(sess?.qa_report_json, {});

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-voiceover-${pid || params.conversationId}`,
      type: 'create_voiceover_studio',
      revision: Math.max(1, (Array.isArray(sessQa.history) ? sessQa.history.length : 0) + 1),
      status: !vd.scriptApproved ? 'needs_input' : sess ? 'ready' : 'needs_input',
      title: sess
        ? `Voiceover Studio · ${String(sess.voice_name || sess.provider || 'Narration').slice(0, 64)} (${Number(sess.measured_duration_sec ?? 0).toFixed(1)}s)`
        : 'Voiceover Studio',
      defaultOpen: params.intents.includes('voiceover_generate') || Boolean(sess),
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        configured: Boolean(vd.configured),
        configMessage: vd.message ? String(vd.message).slice(0, 320) : null,
        scriptApproved: Boolean(vd.scriptApproved),
        activeScriptId: vd.activeScriptId,
        activeScriptRevisionId: vd.activeScriptRevisionId,
        activeScriptTitle: vd.activeScriptTitle ? String(vd.activeScriptTitle).slice(0, 180) : null,
        activeScriptSampleText: String(vd.activeScriptSampleText || 'Sample narration cadence check.').slice(0, 300),
        activeScriptWordCount: Math.max(0, Number(vd.activeScriptWordCount ?? 0)),
        models: (vd.models || []).slice(0, 10).map((m: any) => ({
          modelId: String(m.modelId),
          label: String(m.label).slice(0, 120),
          description: String(m.description || '').slice(0, 240),
          languages: Array.isArray(m.languages) ? m.languages.slice(0, 20).map(String) : [],
          maxCharsPerRequest: Math.max(100, Number(m.maxCharsPerRequest ?? 10000)),
          supportsSpeed: Boolean(m.supportsSpeed),
          supportsStability: Boolean(m.supportsStability),
          supportsSimilarity: Boolean(m.supportsSimilarity),
          supportsStyle: Boolean(m.supportsStyle),
          supportsSpeakerBoost: Boolean(m.supportsSpeakerBoost),
          supportsPronunciationDict: Boolean(m.supportsPronunciationDict),
          supportsPauseTags: Boolean(m.supportsPauseTags ?? true),
          supportsAudioTags: Boolean(m.supportsAudioTags),
          supportsParagraphDelivery: Boolean(m.supportsParagraphDelivery),
          supportsSentenceDelivery: Boolean(m.supportsSentenceDelivery),
        })),
        voices: (vd.voices || []).slice(0, 40).map((v: any) => ({
          voiceId: String(v.voiceId),
          name: String(v.name).slice(0, 120),
          language: String(v.language || 'en').slice(0, 40),
          accent: String(v.accent || 'neutral').slice(0, 60),
          presentation: String(v.presentation || 'general').slice(0, 80),
          age: String(v.age || 'middle_aged').slice(0, 40),
          useCase: String(v.useCase || 'narration').slice(0, 60),
          category: String(v.category || 'premade').slice(0, 40),
          description: String(v.description || '').slice(0, 200),
          previewUrl: v.previewUrl ? String(v.previewUrl).slice(0, 400) : null,
          cloningPermitted: Boolean(v.cloningPermitted ?? true),
        })),
        uploadedAssets: (vd.uploadedAssets || []).slice(0, 25).map((a: any) => ({
          id: String(a.id),
          originalName: String(a.original_name || a.id).slice(0, 200),
          durationSec: a.duration != null ? Math.max(0, Number(a.duration)) : null,
          sizeBytes: Math.max(0, Math.trunc(Number(a.size ?? 0))),
        })),
        activeSession: sess
          ? {
              id: String(sess.id),
              status: String(sess.status || 'draft').slice(0, 32),
              provider: String(sess.provider || 'elevenlabs').slice(0, 32),
              voiceId: String(sess.voice_id || '').slice(0, 120),
              voiceName: String(sess.voice_name || '').slice(0, 120),
              modelId: String(sess.model_id || 'eleven_multilingual_v2').slice(0, 80),
              globalDelivery: String(sess.global_delivery || 'neutral').slice(0, 32),
              contentHash: String(sess.content_hash || '').slice(0, 128),
              qaStatus: qaSt(sess.qa_status),
              measuredDurationSec: Math.max(0, Number(sess.measured_duration_sec ?? 0)),
              combinedAssetId: sess.combined_asset_id ? String(sess.combined_asset_id) : null,
              combinedAudioUrl: sess.combined_asset_id
                ? `/api/assets/${encodeURIComponent(String(sess.combined_asset_id))}/file`
                : null,
              approvedAt: sess.approved_at ? String(sess.approved_at).slice(0, 64) : null,
              cloningPermissionConfirmed: Boolean(sessSettings.cloningPermissionConfirmed),
              settings: {
                ...(typeof sessSettings.speed === 'number' ? { speed: sessSettings.speed } : {}),
                ...(typeof sessSettings.stability === 'number' ? { stability: sessSettings.stability } : {}),
                ...(typeof sessSettings.similarityBoost === 'number'
                  ? { similarityBoost: sessSettings.similarityBoost }
                  : {}),
                ...(typeof sessSettings.style === 'number' ? { style: sessSettings.style } : {}),
                ...(typeof sessSettings.speakerBoost === 'boolean'
                  ? { speakerBoost: sessSettings.speakerBoost }
                  : {}),
              },
              pronunciationDict: sessDict.slice(0, 30).map((d: any) => ({
                term: String(d.term || '').slice(0, 120),
                spokenAs: String(d.spokenAs || '').slice(0, 120),
              })),
              alignmentSource: sessAlign.alignmentSource ? String(sessAlign.alignmentSource).slice(0, 48) : undefined,
              qaWarnings: (Array.isArray(sessQa.warnings) ? sessQa.warnings : []).slice(0, 20).map((w: any) => String(w).slice(0, 280)),
              segments: sessSegs.slice(0, 30).map((s: any, idx: number) => ({
                segmentId: String(s.segmentId || `seg-${idx + 1}`).slice(0, 120),
                order: Math.max(1, Number(s.order ?? idx + 1)),
                text: String(s.text || '').slice(0, 2500),
                delivery: String(s.delivery || 'neutral').slice(0, 32),
                deliveryInstruction: s.deliveryInstruction ? String(s.deliveryInstruction).slice(0, 240) : undefined,
                pauseAfterSec: Math.max(0, Math.min(4, Number(s.pauseAfterSec ?? 0.25))),
                estimatedDurationSec: Math.max(0, Number(s.estimatedDurationSec ?? 0)),
                measuredDurationSec: Math.max(0, Number(s.measuredDurationSec ?? 0)),
                assetId: s.assetId ? String(s.assetId).slice(0, 120) : null,
                audioUrl: s.assetId ? `/api/assets/${encodeURIComponent(String(s.assetId))}/file` : null,
                status: String(s.status || 'pending').slice(0, 32),
                alignmentSource: s.alignmentSource ? String(s.alignmentSource).slice(0, 48) : undefined,
                wordTimings: (Array.isArray(s.wordTimings) ? s.wordTimings : []).slice(0, 80).map((w: any) => ({
                  word: String(w.word || '').slice(0, 80),
                  startSec: Math.max(0, Number(w.startSec ?? 0)),
                  endSec: Math.max(0, Number(w.endSec ?? 0)),
                  ...(typeof w.uncertain === 'boolean' ? { uncertain: w.uncertain } : {}),
                  ...(w.source ? { source: String(w.source).slice(0, 40) } : {}),
                })),
                qaWarnings: (Array.isArray(s.qaWarnings) ? s.qaWarnings : []).slice(0, 8).map((w: any) => String(w).slice(0, 240)),
              })),
              history: (Array.isArray(sessQa.history) ? sessQa.history : []).slice(0, 15).map((h: any, idx: number) => ({
                revisionNumber: Math.max(1, Number(h.revisionNumber ?? idx + 1)),
                createdAt: String(h.createdAt || timestamp).slice(0, 64),
                summary: String(h.summary || 'Revision').slice(0, 200),
                contentHash: String(h.contentHash || '').slice(0, 128),
                measuredDurationSec: Math.max(0, Number(h.measuredDurationSec ?? 0)),
                combinedAssetId: h.combinedAssetId ? String(h.combinedAssetId) : null,
              })),
            }
          : null,
      },
    });
  }

  if (params.visualDetail) {
    const vdet = params.visualDetail;
    const mappedProfiles = (vdet.profiles || []).slice(0, 12).map((p: any) => {
      const col = safeJson<Record<string, any>>(p.color_rules_json, {});
      const cam = safeJson<Record<string, any>>(p.camera_rules_json, {});
      const anim = safeJson<Record<string, any>>(p.animation_vocabulary_json, {});
      const trans = safeJson<Record<string, any>>(p.transition_rules_json, {});
      const typo = safeJson<Record<string, any>>(p.typography_rules_json, {});
      const snd = safeJson<Record<string, any>>(p.sound_direction_json, {});
      const qa = safeJson<Record<string, any>>(p.qa_report_json, {});
      const frames = safeJson<any[]>(p.reference_frames_json, []);
      const uq = safeJson<any[]>(p.unresolved_questions_json, []);
      const revs = (vdet.revisionsByProfile?.[p.id] || []).slice(0, 20);
      const appMode =
        p.application_mode === 'faithful' || p.application_mode === 'original_framora'
          ? p.application_mode
          : 'enhanced_cinematic';
      return {
        id: String(p.id),
        name: String(p.name || 'Visual Style Profile').slice(0, 160),
        applicationMode: appMode as 'faithful' | 'enhanced_cinematic' | 'original_framora',
        description: String(p.description || '').slice(0, 600),
        palette: (Array.isArray(col.palette) ? col.palette : ['#18181B', '#D97757']).slice(0, 10).map((x) => String(x).slice(0, 32)),
        shotDurationTargetSec: Math.max(0.2, Math.min(60, Number(cam.shotDurationTargetSec ?? 3.2))),
        allowedMoves: (Array.isArray(cam.allowedMoves) ? cam.allowedMoves : ['static', 'zoom_in']).slice(0, 12).map((x) => String(x).slice(0, 48)),
        motionTempo: String(anim.motionTempo || 'cinematic_smooth').slice(0, 60),
        contrastProfile: String(col.contrastProfile || 'high_clarity').slice(0, 80),
        lightingDirection: String(col.lightingDirection || 'soft_key_clean_fill').slice(0, 160),
        transitionPrimary: String(trans.primary || 'crossfade').slice(0, 48),
        transitionDurationSec: Math.max(0, Math.min(5, Number(trans.transitionDurationSec ?? 0.35))),
        typographyPosition: String(typo.position || 'lower_third').slice(0, 48),
        typographyFontStyle: String(typo.fontStyle || 'clean_sans_bold').slice(0, 60),
        soundMood: String(snd.mood || 'focused_modern_underscore').slice(0, 160),
        targetLufs: Math.max(-40, Math.min(0, Number(snd.targetLufs ?? -14))),
        estimatedBpm: typeof snd.estimatedBpm === 'number' ? Math.max(30, Math.min(300, snd.estimatedBpm)) : null,
        qaStatus: qaSt(qa.status ?? 'PASS'),
        confidence: Math.max(0, Math.min(1, Number(p.analysis_confidence ?? 0.75))),
        rightsConfirmed: Boolean(p.rights_confirmed),
        isApproved: Boolean(p.is_approved),
        contentHash: String(p.content_hash || '').slice(0, 128),
        version: Math.max(1, Number(p.version ?? 1)),
        currentRevisionId: p.current_revision_id ? String(p.current_revision_id) : null,
        approvedRevisionId: p.approved_revision_id ? String(p.approved_revision_id) : null,
        sourceReStyleId: p.source_re_style_id ? String(p.source_re_style_id) : null,
        unresolvedQuestions: uq.slice(0, 12).map((q: any, idx: number) => ({
          id: String(q.id || `uq-${idx}`),
          domain: String(q.domain || 'general').slice(0, 60),
          question: String(q.question || '').slice(0, 300),
          blocking: Boolean(q.blocking),
          answer: q.answer ? String(q.answer).slice(0, 300) : null,
        })),
        qaIssues: (Array.isArray(qa?.checks?.issues) ? qa.checks.issues : []).slice(0, 16).map((x: any) => String(x).slice(0, 240)),
        inspectedFrames: frames.slice(0, 20).map((f: any) => ({
          assetId: String(f.assetId || ''),
          kind: String(f.kind || 'image').slice(0, 32),
          ...(typeof f.width === 'number' ? { width: Math.max(0, Math.trunc(f.width)) } : {}),
          ...(typeof f.height === 'number' ? { height: Math.max(0, Math.trunc(f.height)) } : {}),
          ...(typeof f.durationSec === 'number' ? { durationSec: Math.max(0, f.durationSec) } : {}),
          ...(typeof f.cutsPerMin === 'number' ? { cutsPerMin: Math.max(0, f.cutsPerMin) } : {}),
          contactSheetUrl: null,
          motionStripUrl: null,
        })),
        revisions: revs.map((rv: any) => ({
          id: String(rv.id),
          revisionNumber: Math.max(1, Number(rv.revision_number ?? 1)),
          applicationMode:
            rv.application_mode === 'faithful' || rv.application_mode === 'original_framora'
              ? rv.application_mode
              : ('enhanced_cinematic' as const),
          editSource: String(rv.edit_source || 'analyzed').slice(0, 40),
          changeSummary: String(rv.change_summary || '').slice(0, 240),
          contentHash: String(rv.content_hash || '').slice(0, 128),
          approvedAt: rv.approved_at ? String(rv.approved_at).slice(0, 64) : null,
          createdAt: rv.created_at ? String(rv.created_at).slice(0, 64) : undefined,
        })),
      };
    });

    const refAssets = (params.assetLibraryDetail?.assets || [])
      .filter((a: any) => ['videos', 'images', 'backgrounds', 'illustrations', 'other'].includes(String(a.category || 'other')))
      .slice(0, 25)
      .map((a: any) => ({
        id: String(a.id),
        originalName: String(a.display_name || a.original_name || a.id).slice(0, 200),
        kind: String(a.kind || 'reference_image').slice(0, 60),
        category: String(a.category || 'other').slice(0, 60),
        rightsConfirmed: Boolean(a.rights_confirmed),
      }));

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-visual-${pid || params.conversationId}`,
      type: 'create_visual_profile',
      revision: Math.max(1, mappedProfiles.reduce((m, p) => m + p.version, 1)),
      status: mappedProfiles.some((p) => p.isApproved) ? 'ready' : 'needs_input',
      title: mappedProfiles[0]
        ? `Visual Style Profile · ${mappedProfiles[0].name} (v${mappedProfiles[0].version})`
        : 'Visual Reference & Style Intelligence',
      defaultOpen: params.intents.includes('visual_reference'),
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        copyrightSafeguard: String(vdet.copyrightSafeguard || '').slice(0, 300),
        modes: (vdet.modes || []).slice(0, 6).map((m: any) => ({
          id: m.id === 'faithful' || m.id === 'original_framora' ? m.id : ('enhanced_cinematic' as const),
          label: String(m.label).slice(0, 120),
          description: String(m.description).slice(0, 300),
        })),
        profiles: mappedProfiles,
        reStyleCandidates: (vdet.reStyles || []).slice(0, 10).map((rs: any) => ({
          id: String(rs.id),
          name: String(rs.name).slice(0, 160),
          productionType: rs.productionType ? String(rs.productionType).slice(0, 60) : null,
          revisionNumber: Math.max(1, Number(rs.revisionNumber ?? 1)),
          contentHash: String(rs.contentHash || '').slice(0, 128),
        })),
        referenceAssets: refAssets,
      },
    });
  }

  if (params.assetLibraryDetail) {
    const ad = params.assetLibraryDetail;
    const mappedAssets = (ad.assets || []).slice(0, 40).map((a: any) => ({
      id: String(a.id),
      originalName: String(a.original_name || a.id).slice(0, 200),
      displayName: String(a.display_name || a.original_name || a.id).slice(0, 200),
      category: String(a.category || 'other').slice(0, 40),
      kind: String(a.kind || 'other').slice(0, 60),
      detectedMime: String(a.detected_mime || a.mime || 'application/octet-stream').slice(0, 120),
      sizeBytes: Math.max(0, Math.trunc(Number(a.size ?? 0))),
      durationSec: a.duration != null ? Math.max(0, Number(a.duration)) : null,
      width: a.width != null ? Math.max(0, Math.trunc(Number(a.width))) : null,
      height: a.height != null ? Math.max(0, Math.trunc(Number(a.height))) : null,
      checksum: String(a.checksum || '').slice(0, 128),
      licenseType: String(a.license_type || 'user_owned').slice(0, 80),
      rightsHolder: String(a.rights_holder || '').slice(0, 160),
      rightsConfirmed: Boolean(a.rights_confirmed),
      archived: Boolean(a.archived),
      version: Math.max(1, Number(a.version ?? 1)),
      replacesAssetId: a.replaces_asset_id ? String(a.replaces_asset_id) : null,
      replacedByAssetId: a.replaced_by_asset_id ? String(a.replaced_by_asset_id) : null,
      previewUrl: `/api/assets/${encodeURIComponent(String(a.id))}/file`,
      usageRefs: (Array.isArray(a.usageRefs) ? a.usageRefs : []).slice(0, 20).map((u: any) => String(u).slice(0, 160)),
      dependentScenes: (Array.isArray(a.dependentScenes) ? a.dependentScenes : []).slice(0, 20).map((s: any) => String(s).slice(0, 160)),
    }));

    const mappedChars = (ad.characters || []).slice(0, 20).map((c: any) => {
      const revs = Array.isArray(c.revisions) ? c.revisions : [];
      const curRev = revs.find((r: any) => r.id === c.current_revision_id) || revs[0] || null;
      const appObj = curRev ? safeJson<Record<string, any>>(curRev.appearance_json, {}) : {};
      const propObj = curRev ? safeJson<Record<string, any>>(curRev.proportions_json, {}) : {};
      const colObj = curRev ? safeJson<Record<string, any>>(curRev.colors_json, {}) : {};
      const clothObj = curRev ? safeJson<Record<string, any>>(curRev.clothing_json, {}) : {};
      const animObj = curRev ? safeJson<Record<string, any>>(curRev.animation_constraints_json, {}) : {};
      const st: 'draft' | 'approved' | 'archived' =
        c.status === 'approved' || c.status === 'archived' ? c.status : 'draft';
      return {
        id: String(c.id),
        name: String(c.name || 'Character').slice(0, 160),
        status: st,
        currentRevisionId: c.current_revision_id ? String(c.current_revision_id) : null,
        approvedRevisionId: c.approved_revision_id ? String(c.approved_revision_id) : null,
        revisionCount: revs.length,
        activeRevision: curRev
          ? {
              id: String(curRev.id),
              revisionNumber: Math.max(1, Number(curRev.revision_number ?? 1)),
              contentHash: String(curRev.content_hash || '').slice(0, 128),
              appearanceSummary: Object.entries(appObj).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 320) || 'Default look',
              proportionsSummary: Object.entries(propObj).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 240) || 'Balanced proportions',
              clothingSummary: Object.entries(clothObj).map(([k, v]) => `${k}: ${v}`).join(' · ').slice(0, 240) || 'Standard outfit',
              paletteColors: Array.isArray(colObj.palette)
                ? colObj.palette.slice(0, 10).map(String)
                : Object.values(colObj).slice(0, 10).map(String),
              expressions: (Array.isArray(curRev.expressions_json)
                ? curRev.expressions_json
                : safeJson<string[]>(curRev.expressions_json, ['neutral'])).slice(0, 15).map(String),
              referenceAssetIds: (Array.isArray(curRev.reference_asset_ids_json)
                ? curRev.reference_asset_ids_json
                : safeJson<string[]>(curRev.reference_asset_ids_json, [])).slice(0, 12).map(String),
              maxRotationDeg: Math.max(0, Math.min(360, Number(animObj.maxRotationDeg ?? 15))),
              preserveSilhouette: Boolean(animObj.preserveSilhouette ?? true),
              approvedAt: curRev.approved_at ? String(curRev.approved_at).slice(0, 64) : null,
            }
          : null,
      };
    });

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-assets-${pid || params.conversationId}`,
      type: 'create_asset_library',
      revision: Math.max(1, mappedAssets.length + mappedChars.length + 1),
      status: mappedAssets.length > 0 || mappedChars.length > 0 ? 'ready' : 'needs_input',
      title: `12-Category Assets (${mappedAssets.length}) & Characters (${mappedChars.length})`,
      defaultOpen: params.intents.includes('asset_library'),
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        categories: [...(ad.categories || [])].slice(0, 16).map(String),
        categoryCounts: ad.categoryCounts || {},
        assets: mappedAssets,
        characters: mappedChars,
      },
    });
  }

  if (params.storyboardDetail) {
    const sd = params.storyboardDetail;
    const rev = sd.currentRevision;
    const hierarchy = rev?.hierarchy && typeof rev.hierarchy === 'object' ? rev.hierarchy : null;
    const lockedSet = new Set<string>(Array.isArray(rev?.lockedSceneIds) ? rev.lockedSceneIds.map(String) : []);
    const approvedSet = new Set<string>(Array.isArray(rev?.approvedSceneIds) ? rev.approvedSceneIds.map(String) : []);
    const rawSequences = Array.isArray(hierarchy?.sequences) ? hierarchy.sequences.slice(0, 10) : [];
    const mappedSequences = rawSequences.map((seq: any, sqIdx: number) => ({
      id: String(seq.id || `seq_${sqIdx + 1}`),
      order: Number(seq.order ?? sqIdx + 1),
      title: String(seq.title || `Sequence ${sqIdx + 1}`).slice(0, 160),
      scenes: (Array.isArray(seq.scenes) ? seq.scenes.slice(0, 30) : []).map((scn: any, scIdx: number) => {
        const sid = String(scn.id || `scn_${scIdx + 1}`);
        return {
          id: sid,
          order: Number(scn.order ?? scIdx + 1),
          title: String(scn.title || `Scene ${scIdx + 1}`).slice(0, 160),
          durationSec: Math.max(0.5, Number(scn.durationSec ?? 5)),
          background: String(scn.background || '').slice(0, 320),
          narrationText: String(scn.narrationText || '').slice(0, 800),
          transition: String(scn.transition || 'cut').slice(0, 40),
          musicCue: String(scn.musicCue || '').slice(0, 180),
          soundEffectCues: (Array.isArray(scn.soundEffectCues) ? scn.soundEffectCues : []).slice(0, 8).map((x: any) => String(x).slice(0, 80)),
          locked: lockedSet.has(sid) || scn.status === 'locked',
          approved: approvedSet.has(sid) || scn.status === 'approved',
          characterIds: (Array.isArray(scn.characterIds) ? scn.characterIds : []).slice(0, 12).map(String),
          assetIds: (Array.isArray(scn.assetIds) ? scn.assetIds : []).slice(0, 12).map(String),
          shots: (Array.isArray(scn.shots) ? scn.shots.slice(0, 8) : []).map((sh: any, shIdx: number) => ({
            id: String(sh.id || `sh_${shIdx + 1}`),
            order: Number(sh.order ?? shIdx + 1),
            title: String(sh.title || `Shot ${shIdx + 1}`).slice(0, 160),
            visualDescription: String(sh.visualDescription || '').slice(0, 360),
            durationSec: Math.max(0.5, Number(sh.durationSec ?? 3)),
            cameraMove: String(sh.cameraMove || 'static').slice(0, 40),
            animationInstruction: String(sh.animationInstruction || '').slice(0, 220),
            characterIds: (Array.isArray(sh.characterIds) ? sh.characterIds : []).slice(0, 12).map(String),
            assetIds: (Array.isArray(sh.assetIds) ? sh.assetIds : []).slice(0, 12).map(String),
          })),
        };
      }),
    }));

    const qaRep = rev?.qaReport && typeof rev.qaReport === 'object' ? rev.qaReport : {};
    const execLevelsRaw = Array.isArray(sd.graph?.executionLevels) ? sd.graph.executionLevels : [];
    const mappedGraph = sd.graph
      ? {
          id: String(sd.graph.id),
          graphHash: String(sd.graph.graphHash || ''),
          status: String(sd.graph.status || 'compiled'),
          totalNodes: Array.isArray(sd.graph.nodes) ? sd.graph.nodes.length : 0,
          executionLevels: execLevelsRaw
            .slice(0, 16)
            .map((lvl: any) => (Array.isArray(lvl) ? lvl.slice(0, 16).map(String) : [])),
          nodes: (Array.isArray(sd.graph.nodes) ? sd.graph.nodes : []).slice(0, 32).map((n: any) => {
            const nid = String(n.id);
            const lvlIdx = execLevelsRaw.findIndex((lvl: any) => Array.isArray(lvl) && lvl.includes(nid));
            const rawDeps = Array.isArray(n.dependencyIds) ? n.dependencyIds : Array.isArray(n.dependsOn) ? n.dependsOn : [];
            const mappedState: 'pending' | 'ready' | 'running' | 'completed' | 'cached' | 'invalidated' | 'failed' =
              n.state === 'cached_reused' || n.state === 'cached'
                ? 'cached'
                : n.state === 'ready' ||
                    n.state === 'running' ||
                    n.state === 'completed' ||
                    n.state === 'invalidated' ||
                    n.state === 'failed'
                  ? n.state
                  : 'pending';
            const rawLabel = n.label
              ? String(n.label)
              : `${String(n.type || nid).replace(/_/g, ' ')}${n.sceneId ? ` (${String(n.sceneId).slice(0, 8)})` : ''}`;
            const checksum =
              n.outputChecksum ??
              (n.outputRefs && typeof n.outputRefs === 'object' ? (n.outputRefs as any).checksum : null);
            return {
              id: nid,
              type: String(n.type || 'unknown'),
              label: rawLabel.slice(0, 120),
              level: Math.max(0, Math.min(16, Number(n.level ?? (lvlIdx >= 0 ? lvlIdx : 0)))),
              dependsOn: rawDeps.slice(0, 12).map(String),
              state: mappedState,
              cacheHit: Boolean(n.cacheHit || n.state === 'cached_reused' || n.state === 'cached'),
              outputChecksum: checksum ? String(checksum).slice(0, 160) : null,
            };
          }),
        }
      : null;

    const approvalStatus: 'draft' | 'approved' | 'superseded' =
      sd.latestApproval?.approval_status === 'approved'
        ? 'approved'
        : sd.latestApproval?.approval_status === 'superseded'
          ? 'superseded'
          : sd.storyboard?.status === 'approved'
            ? 'approved'
            : 'draft';

    const rawRatioSb = String(hierarchy?.aspectRatio || aspectRatio);
    const sbRatio: '9:16' | '16:9' | '1:1' | '4:5' =
      rawRatioSb === '16:9' || rawRatioSb === '1:1' || rawRatioSb === '4:5' ? rawRatioSb : '9:16';

    const sceneTotal = mappedSequences.reduce((acc: number, q: any) => acc + q.scenes.length, 0);
    const sbRevNum = Number(rev?.revision_number ?? 0);
    const sbActions: Array<z.infer<typeof serverGenerativeActionSchema>> = [];
    if (!sd.storyboard) {
      sbActions.push({
        actionId: 'create_generate_storyboard',
        label: 'Generate Storyboard',
        params: pid ? { projectId: pid } : undefined,
        variant: 'primary',
      });
    } else {
      sbActions.push({
        actionId: 'create_generate_storyboard',
        label: 'Regenerate Storyboard',
        params: pid ? { projectId: pid } : undefined,
        variant: 'subtle',
      });
      sbActions.push({
        actionId: 'create_compile_graph',
        label: mappedGraph ? 'Recompile DAG Graph' : 'Compile Production Graph',
        params: pid
          ? {
              projectId: pid,
              storyboardRevisionId: rev?.id ?? null,
              planRevisionId: sd.planRevision?.id ?? null,
            }
          : undefined,
        variant: mappedGraph ? 'secondary' : 'primary',
      });
      if (approvalStatus !== 'approved') {
        sbActions.push({
          actionId: 'create_storyboard_approve_full',
          label: 'Approve Storyboard & Lock Plan Hash',
          params: { storyboardId: String(sd.storyboard.id) },
          variant: 'primary',
        });
      } else {
        sbActions.push({
          actionId: 'create_submit_render',
          label: 'Submit Deterministic Render',
          params: pid ? { projectId: pid } : undefined,
          variant: 'primary',
        });
      }
    }

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-storyboard-${pid || params.conversationId}`,
      type: 'create_storyboard_studio',
      revision: Math.max(1, sbRevNum + (mappedGraph ? 1 : 0)),
      status: sd.storyboard ? 'ready' : 'needs_input',
      title: sd.storyboard
        ? `Storyboard Studio · ${sceneTotal} scenes · Rev #${sbRevNum}${approvalStatus === 'approved' ? ' (Approved)' : ''}`
        : 'Storyboard Studio · Ready to Generate',
      defaultOpen: params.intents.some((it) =>
        it === 'storyboard_generate' ||
        it === 'storyboard_edit' ||
        it === 'production_graph_compile' ||
        it === 'plan_approve' ||
        it === 'render_execute',
      ),
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        storyboardId: sd.storyboard?.id ?? null,
        currentRevisionId: sd.storyboard?.current_revision_id ?? null,
        approvedRevisionId: sd.storyboard?.approved_revision_id ?? null,
        planRevisionId: sd.planRevision?.id ?? sd.storyboard?.plan_revision_id ?? null,
        planHash: sd.planRevision?.content_hash ?? sd.latestApproval?.plan_hash ?? null,
        approvalStatus,
        approvalId: sd.latestApproval?.id ?? null,
        revisionNumber: sbRevNum,
        videoTitle: String(hierarchy?.videoTitle || projectTitle).slice(0, 160),
        aspectRatio: sbRatio,
        totalDurationSec: Number(hierarchy?.totalDurationSec ?? 0),
        qaStatus: qaSt((qaRep as any).status ?? 'PASS'),
        qaIssues: (Array.isArray((qaRep as any).issues) ? (qaRep as any).issues : []).slice(0, 20).map((x: any) => String(x).slice(0, 260)),
        lockedSceneIds: [...lockedSet].slice(0, 120),
        approvedSceneIds: [...approvedSet].slice(0, 120),
        prerequisites: {
          hasScript: Boolean(sd.hasScript),
          hasVoiceover: Boolean(sd.hasVoiceover),
          hasVisualStyle: Boolean(sd.hasVisualStyle),
        },
        sequences: mappedSequences,
        revisions: (Array.isArray(sd.revisions) ? sd.revisions : []).slice(0, 12).map((r: any) => ({
          revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
          editSource: String(r.edit_source ?? 'initial').slice(0, 40),
          changeSummary: String(r.change_summary ?? '').slice(0, 240),
          approvedAt: r.approved_at ? String(r.approved_at).slice(0, 64) : null,
          createdAt: r.created_at ? String(r.created_at).slice(0, 64) : null,
        })),
        diffFromPrevious: (Array.isArray(sd.diffFromPrevious) ? sd.diffFromPrevious : []).slice(0, 30).map((d: any) => ({
          sceneId: String(d.sceneId),
          sceneTitle: String(d.sceneTitle || d.sceneId).slice(0, 160),
          kind: (d.kind === 'added' || d.kind === 'removed' || d.kind === 'changed' ? d.kind : 'unchanged') as 'added' | 'removed' | 'changed' | 'unchanged',
          summary: String(d.summary || '').slice(0, 240),
        })),
        graph: mappedGraph,
        actions: sbActions,
      },
    });
  }

  if (params.renderMonitorDetail && params.renderMonitorDetail.monitor) {
    const rmd = params.renderMonitorDetail;
    const mon = rmd.monitor;
    const tel = mon.telemetry || {};
    const qaRaw = tel.qaReport || null;
    const strictQa = qaRaw?.strictQa || null;
    const jobStatus = String(tel.status || 'idle');

    const monitorActions: Array<z.infer<typeof serverGenerativeActionSchema>> = [];
    monitorActions.push({
      actionId: 'create_run_preflight',
      label: 'Run Render Preflight',
      params: pid ? { projectId: pid } : undefined,
      variant: 'secondary',
    });
    if (mon.cloudWorkerConfigured && rmd.planRevisionId && rmd.planHash) {
      monitorActions.push({
        actionId: 'create_submit_render',
        label: 'Start Deterministic Render',
        params: pid ? { projectId: pid } : undefined,
        variant: 'primary',
      });
    }
    if (mon.executionControls?.canCancel && mon.latestJob?.id) {
      monitorActions.push({
        actionId: 'create_cancel_render',
        label: 'Cancel Active Render',
        params: { jobId: String(mon.latestJob.id) },
        variant: 'subtle',
      });
    }
    if (mon.executionControls?.canRetry && mon.latestJob?.id) {
      monitorActions.push({
        actionId: 'create_retry_render',
        label: 'Retry Failed / Cancelled Job',
        params: { jobId: String(mon.latestJob.id) },
        variant: 'primary',
      });
    }
    monitorActions.push({
      actionId: 'create_refresh_render_monitor',
      label: 'Refresh Telemetry',
      params: pid ? { projectId: pid } : undefined,
      variant: 'subtle',
    });

    const qaSummary = qaRaw
      ? {
          passed: Boolean(qaRaw.pass ?? qaRaw.passed ?? true),
          integratedLufs:
            typeof strictQa?.integratedLoudness === 'number'
              ? strictQa.integratedLoudness
              : typeof qaRaw?.loudness?.integratedLufs === 'number'
                ? qaRaw.loudness.integratedLufs
                : null,
          truePeakDbtp:
            typeof strictQa?.truePeak === 'number'
              ? strictQa.truePeak
              : typeof qaRaw?.loudness?.truePeakDb === 'number'
                ? qaRaw.loudness.truePeakDb
                : null,
          blackCount: Number(qaRaw?.blackFrames?.count ?? 0),
          freezeCount: Array.isArray(strictQa?.freezeIntervals)
            ? strictQa.freezeIntervals.length
            : Array.isArray(qaRaw?.freezeFrames?.intervals)
              ? qaRaw.freezeFrames.intervals.length
              : 0,
          outputChecksum: qaRaw.outputChecksum ? String(qaRaw.outputChecksum).slice(0, 160) : null,
          failures: (Array.isArray(strictQa?.failures) ? strictQa.failures : [])
            .slice(0, 15)
            .map((f: any) => String(f).slice(0, 240)),
        }
      : null;

    const monOpen = params.intents.some((it) => it === 'render_execute' || it === 'render_status');
    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-monitor-${pid || params.conversationId}`,
      type: 'create_render_monitor',
      revision: Math.max(1, Number(tel.progressPct ?? 0) + (mon.events?.length ?? 0) + (mon.history?.length ?? 0)),
      status:
        jobStatus === 'failed'
          ? 'error'
          : !mon.cloudWorkerConfigured && !mon.latestJob
            ? 'needs_input'
            : 'ready',
      title: mon.latestJob
        ? `Render Monitor · ${jobStatus.toUpperCase()} (${Number(tel.progressPct ?? 0)}%)`
        : `Render Monitor · ${rmd.preflight?.ok ? 'Preflight Ready' : 'Preflight Required'}`,
      defaultOpen: monOpen,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        latestJobId: mon.latestJob?.id ? String(mon.latestJob.id) : null,
        status: jobStatus,
        currentStage: String(tel.currentStage || 'none').slice(0, 60),
        progressPct: Math.max(0, Math.min(100, Number(tel.progressPct ?? 0))),
        retryCount: Math.max(0, Number(tel.retryCount ?? 0)),
        cacheHits: Math.max(0, Number(tel.cacheHits ?? 0)),
        cacheMisses: Math.max(0, Number(tel.cacheMisses ?? 0)),
        completedScenes: Math.max(0, Number(tel.completedScenes ?? 0)),
        runningScenes: Math.max(0, Number(tel.runningScenes ?? 0)),
        waitingScenes: Math.max(0, Number(tel.waitingScenes ?? 0)),
        failedScenes: Math.max(0, Number(tel.failedScenes ?? 0)),
        errorMessage: tel.errorMessage ? String(tel.errorMessage).slice(0, 400) : null,
        cloudWorkerConfigured: Boolean(mon.cloudWorkerConfigured),
        preflightOk: Boolean(rmd.preflight?.ok),
        preflightBlockers: (Array.isArray(rmd.preflight?.blockers) ? rmd.preflight.blockers : [])
          .slice(0, 12)
          .map((b: any) => String(b).slice(0, 240)),
        executionControls: {
          canCancel: Boolean(mon.executionControls?.canCancel),
          canRetry: Boolean(mon.executionControls?.canRetry),
          canPause: false,
          canResume: false,
          pauseNote: String(
            mon.executionControls?.pauseNote ||
              'Worker executes atomic DAG stages; use Cancel or Retry.',
          ).slice(0, 260),
        },
        scenePreviews: (Array.isArray(mon.scenePreviews) ? mon.scenePreviews : [])
          .slice(0, 60)
          .map((sp: any) => ({
            sceneId: String(sp.sceneId),
            sceneOrder: Math.max(1, Number(sp.sceneOrder ?? 1)),
            title: String(sp.title || sp.sceneId).slice(0, 160),
            durationSec: Math.max(0, Number(sp.durationSec ?? 0)),
            state: String(sp.state || 'pending').slice(0, 40),
            cached: Boolean(sp.cached),
            thumbUrl: sp.thumbUrl ? String(sp.thumbUrl).slice(0, 320) : null,
            previewVideoUrl: sp.previewVideoUrl ? String(sp.previewVideoUrl).slice(0, 320) : null,
          })),
        events: (Array.isArray(mon.events) ? mon.events : [])
          .slice(-24)
          .map((ev: any) => ({
            id: String(ev.id),
            type: String(ev.type || 'step').slice(0, 40),
            message: String(ev.message || '').slice(0, 300),
            createdAt: ev.createdAt ? String(ev.createdAt).slice(0, 64) : null,
          })),
        history: (Array.isArray(mon.history) ? mon.history : [])
          .slice(0, 10)
          .map((h: any) => ({
            id: String(h.id),
            status: String(h.status || 'queued').slice(0, 40),
            progress: Math.max(0, Math.min(100, Number(h.progress ?? 0))),
            createdAt: h.created_at ? String(h.created_at).slice(0, 64) : null,
          })),
        qaSummary,
        actions: monitorActions,
      },
    });

    if (mon.mainOutput && mon.mainOutput.jobId) {
      const mo = mon.mainOutput;
      artifactsRaw.push({
        schemaVersion: 1,
        id: `gen-create-preview-${pid || params.conversationId}`,
        type: 'create_video_preview',
        revision: Math.max(1, (mon.outputs?.length ?? 1) + 1),
        status: mo.qaPassed ? 'ready' : 'error',
        title: `Verified Video Preview · ${mo.width}x${mo.height} · ${Number(mo.durationSec ?? 0).toFixed(1)}s`,
        defaultOpen: true,
        updatedAt: timestamp,
        payload: {
          projectId: pid,
          jobId: String(mo.jobId),
          streamUrl: String(mo.streamUrl),
          durationSec: Math.max(0, Number(mo.durationSec ?? 0)),
          width: Math.max(64, Number(mo.width ?? 720)),
          height: Math.max(64, Number(mo.height ?? 1280)),
          codec: String(mo.codec || 'h264').slice(0, 40),
          sizeBytes: Math.max(0, Number(mo.sizeBytes ?? 0)),
          qaPassed: Boolean(mo.qaPassed),
          integratedLufs: qaSummary?.integratedLufs ?? null,
          truePeakDbtp: qaSummary?.truePeakDbtp ?? null,
          outputChecksum: qaSummary?.outputChecksum ?? null,
          sceneMarkers: (Array.isArray(mon.scenePreviews) ? mon.scenePreviews : [])
            .slice(0, 60)
            .map((sp: any) => ({
              sceneId: String(sp.sceneId),
              sceneOrder: Math.max(1, Number(sp.sceneOrder ?? 1)),
              title: String(sp.title || sp.sceneId).slice(0, 160),
              durationSec: Math.max(0, Number(sp.durationSec ?? 0)),
              previewVideoUrl: sp.previewVideoUrl ? String(sp.previewVideoUrl).slice(0, 320) : null,
            })),
          actions: [
            {
              actionId: 'create_followup_prompt',
              label: 'Export Platform Variants (Shorts / Reels / TikTok)',
              params: { prompt: 'Export YouTube Shorts and Instagram Reels variants' },
              variant: 'primary',
            },
          ],
        },
      });
    }
  }

  if (params.timelineDetail) {
    const td = params.timelineDetail;
    const activeTl = td.timelines[0] ?? null;
    const curRev = activeTl?.current_revision_id
      ? td.revisions.find((r) => r.id === activeTl.current_revision_id) ?? td.revisions[0] ?? null
      : td.revisions[0] ?? null;
    const parseJ = <T>(raw: unknown, fb: T): T => {
      if (raw === null || raw === undefined) return fb;
      if (typeof raw !== 'string') return raw as T;
      try { return JSON.parse(raw) as T; } catch { return fb; }
    };
    const tracksRaw = parseJ<any[]>(curRev?.tracks_json, []);
    const clipsRaw = parseJ<any[]>(curRev?.clips_json, []);
    const groupsRaw = parseJ<any[]>(curRev?.groups_json, []);
    const markersRaw = parseJ<any[]>(curRev?.markers_json, []);
    const tlOpen = params.intents.includes('timeline_edit');

    const tlActions: Array<z.infer<typeof serverGenerativeActionSchema>> = [];
    if (!activeTl && pid) {
      tlActions.push({
        actionId: 'create_timeline_init',
        label: 'Initialize 8-Track Timeline',
        params: { projectId: pid },
        variant: 'primary',
      });
    } else if (activeTl) {
      if (td.activeCursor?.canUndo) {
        tlActions.push({
          actionId: 'create_timeline_undo',
          label: 'Undo Revision',
          params: { timelineId: String(activeTl.id) },
          variant: 'secondary',
        });
      }
      if (td.activeCursor?.canRedo) {
        tlActions.push({
          actionId: 'create_timeline_redo',
          label: 'Redo Revision',
          params: { timelineId: String(activeTl.id) },
          variant: 'secondary',
        });
      }
      if (pid) {
        tlActions.push({
          actionId: 'create_submit_render',
          label: 'Selective Render Affected DAG',
          params: { projectId: pid },
          variant: 'primary',
        });
      }
    }

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-timeline-${pid || params.conversationId}`,
      type: 'create_timeline_editor',
      revision: Math.max(1, Number(curRev?.revision_number ?? 1)),
      status: activeTl ? 'ready' : 'needs_input',
      title: activeTl
        ? `Timeline Editor · Rev #${Number(curRev?.revision_number ?? 1)} (${tracksRaw.length} tracks · ${clipsRaw.length} clips)`
        : 'Multi-Track Timeline · Ready to Initialize',
      defaultOpen: tlOpen,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        timelineId: activeTl?.id ? String(activeTl.id) : null,
        revisionId: curRev?.id ? String(curRev.id) : null,
        revisionNumber: Number(curRev?.revision_number ?? 0),
        aspectRatio: String(activeTl?.aspect_ratio || aspectRatio),
        resolution: String(activeTl?.resolution || '720x1280'),
        fps: Number(activeTl?.fps ?? 30),
        durationMs: Number(activeTl?.duration_ms ?? 0),
        canUndo: Boolean(td.activeCursor?.canUndo),
        canRedo: Boolean(td.activeCursor?.canRedo),
        redoCount: Number(td.activeCursor?.redoCount ?? 0),
        canInitialize: !activeTl && Boolean(td.hasStoryboard ?? hasStoryboard),
        tracks: tracksRaw.slice(0, 12).map((t, i) => ({
          id: String(t.id),
          category: (t.category === 'audio' || t.category === 'text' || t.category === 'effects' ? t.category : 'video') as 'video' | 'audio' | 'text' | 'effects',
          subType: String(t.subType || t.category || 'main').slice(0, 60),
          name: String(t.name || t.id).slice(0, 100),
          order: Number(t.order ?? i + 1),
          muted: Boolean(t.muted),
          locked: Boolean(t.locked),
          visible: t.visible !== false,
        })),
        clips: clipsRaw.slice(0, 80).map((c) => ({
          id: String(c.id),
          trackId: String(c.trackId),
          sceneId: c.sceneId ? String(c.sceneId) : null,
          assetId: c.assetId ? String(c.assetId) : null,
          label: String(c.label || 'Clip').slice(0, 140),
          kind: (c.kind === 'audio' || c.kind === 'text' || c.kind === 'effect' ? c.kind : 'video') as 'video' | 'audio' | 'text' | 'effect',
          startMs: Math.max(0, Math.round(Number(c.startMs ?? 0))),
          endMs: Math.max(0, Math.round(Number(c.endMs ?? 0))),
          groupId: c.groupId ? String(c.groupId) : null,
          keyframesCount: Array.isArray(c.keyframes) ? c.keyframes.length : 0,
          warmth: typeof c.properties?.warmth === 'number' ? c.properties.warmth : null,
          scale: typeof c.properties?.scale === 'number' ? c.properties.scale : null,
          opacity: typeof c.properties?.opacity === 'number' ? c.properties.opacity : null,
          volume: typeof c.properties?.volume === 'number' ? c.properties.volume : null,
          muted: typeof c.properties?.muted === 'boolean' ? c.properties.muted : undefined,
          transitionType: c.properties?.transitionType ? String(c.properties.transitionType).slice(0, 40) : null,
          transitionDurationMs: typeof c.properties?.durationMs === 'number' ? Math.round(c.properties.durationMs) : null,
          captionText: typeof c.properties?.text === 'string' ? c.properties.text.slice(0, 240) : null,
          zIndex: typeof c.properties?.zIndex === 'number' ? Math.round(c.properties.zIndex) : null,
        })),
        groups: groupsRaw.slice(0, 24).map((g) => ({
          id: String(g.id),
          name: String(g.name || g.id).slice(0, 100),
          clipIds: Array.isArray(g.clipIds) ? g.clipIds.slice(0, 40).map(String) : [],
        })),
        markers: markersRaw.slice(0, 40).map((m) => ({
          id: String(m.id),
          timeMs: Math.max(0, Math.round(Number(m.timeMs ?? 0))),
          label: String(m.label || 'Marker').slice(0, 100),
          color: m.color ? String(m.color).slice(0, 24) : null,
        })),
        revisions: td.revisions.slice(0, 16).map((r) => ({
          id: String(r.id),
          revisionNumber: Math.max(1, Number(r.revision_number ?? 1)),
          editSource: String(r.edit_source || 'manual_edit').slice(0, 40),
          summary: String(r.summary || '').slice(0, 240),
          createdAt: r.created_at ? String(r.created_at).slice(0, 64) : null,
        })),
        selectiveGraph: td.graphSummary
          ? {
              graphId: String(td.graphSummary.graphId),
              status: String(td.graphSummary.status || 'compiled').slice(0, 40),
              cacheHits: Math.max(0, Number(td.graphSummary.cacheHits ?? 0)),
              totalNodes: Math.max(0, Number(td.graphSummary.totalNodes ?? 0)),
              unchangedNodeIds: (td.graphSummary.unchangedNodeIds || []).slice(0, 80).map(String),
              regeneratedNodeIds: (td.graphSummary.regeneratedNodeIds || []).slice(0, 80).map(String),
            }
          : null,
        actions: tlActions,
      },
    });
  }

  if (params.exportDetail) {
    const ed = params.exportDetail;
    const expOpen = params.intents.includes('social_export');
    const expActions: Array<z.infer<typeof serverGenerativeActionSchema>> = [];
    if (pid) {
      for (const p of ed.platforms.slice(0, 4)) {
        expActions.push({
          actionId: 'create_export_platform',
          label: `Export ${String(p.platform).replace(/_/g, ' ')}`,
          params: { projectId: pid, platform: String(p.platform) },
          variant: p.platform === 'youtube_shorts' ? 'primary' : 'secondary',
        });
      }
      expActions.push({
        actionId: 'create_export_batch',
        label: 'Batch Export Vertical Trio',
        params: { projectId: pid, cropStrategy: 'smart_center' },
        variant: 'secondary',
      });
    }

    artifactsRaw.push({
      schemaVersion: 1,
      id: `gen-create-exports-${pid || params.conversationId}`,
      type: 'create_export_hub',
      revision: Math.max(1, ed.exports.length + 1),
      status: ed.exports.some((e) => e.status === 'failed') ? 'error' : 'ready',
      title: `9-Platform Export Hub · ${ed.exports.length} variant(s)`,
      defaultOpen: expOpen,
      updatedAt: timestamp,
      payload: {
        projectId: pid,
        hasVerifiedRender: Boolean(ed.hasVerifiedRender),
        latestRenderJobId: ed.latestRenderJobId ?? null,
        timelineRevisionId: ed.latestTimelineRevisionId ?? null,
        platforms: ed.platforms.slice(0, 9).map((p) => ({
          platform: String(p.platform),
          configVersion: String(p.configVersion || '2026.1'),
          aspectRatio: String(p.aspectRatio || '9:16'),
          resolution: String(p.resolution || '1080x1920'),
          maxDurationSec: Number(p.maxDurationSec ?? 180),
          cropStrategy: String(p.cropStrategy || 'smart_center'),
          titleSafeZone: {
            topPct: Number(p.titleSafeZone?.topPct ?? 8),
            bottomPct: Number(p.titleSafeZone?.bottomPct ?? 16),
            leftPct: Number(p.titleSafeZone?.leftPct ?? 6),
            rightPct: Number(p.titleSafeZone?.rightPct ?? 6),
          },
          captionPlacement: {
            anchor: String(p.captionPlacement?.anchor || 'bottom_safe'),
            maxWidthPct: Number(p.captionPlacement?.maxWidthPct ?? 80),
          },
        })),
        exports: ed.exports.slice(0, 30).map((ex) => ({
          id: String(ex.id),
          platform: String(ex.platform),
          configVersion: String(ex.configVersion || ex.config_version || '2026.1'),
          aspectRatio: String(ex.aspectRatio || ex.aspect_ratio || '9:16'),
          resolution: String(ex.resolution || '1080x1920'),
          cropStrategy: String(ex.cropStrategy || ex.crop_strategy || 'smart_center'),
          status: String(ex.status || 'queued'),
          outputAssetId: ex.outputAssetId ?? ex.output_asset_id ?? null,
          outputChecksum: ex.outputChecksum ?? ex.output_checksum ?? null,
          downloadUrl: ex.downloadUrl ? String(ex.downloadUrl).slice(0, 400) : null,
          streamUrl: ex.streamUrl ? String(ex.streamUrl).slice(0, 320) : null,
          qaPassed:
            typeof ex.qaReport?.passed === 'boolean'
              ? ex.qaReport.passed
              : typeof ex.qaReport?.pass === 'boolean'
                ? ex.qaReport.pass
                : null,
          errorMessage: ex.errorMessage ? String(ex.errorMessage).slice(0, 320) : null,
          createdAt: ex.created_at ? String(ex.created_at).slice(0, 64) : null,
        })),
        note: 'Verified non-stretched MP4 downloads only. Social platform OAuth publishing is separate.',
        actions: expActions,
      },
    });
  }

  return sanitizeServerGenerativeArtifacts(artifactsRaw);
}
