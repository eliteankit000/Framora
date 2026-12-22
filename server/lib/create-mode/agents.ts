import { z, type ZodType } from 'zod';
import { now, uid, type TxClient } from '../../db.ts';

export const SUPPORTED_CAMERA_MOVES = [
  'static',
  'pan_left',
  'pan_right',
  'tilt_up',
  'zoom_in',
  'zoom_out',
  'tracking',
] as const;

export const SUPPORTED_SCENE_TRANSITIONS = ['cut', 'crossfade', 'slide', 'wipe'] as const;

export const aiStoryboardShotSchema = z
  .object({
    visualDescription: z.string().trim().min(4).max(320),
    cameraMove: z.enum(SUPPORTED_CAMERA_MOVES).default('static'),
    animationInstruction: z.string().trim().min(2).max(160).default('kinetic_caption_reveal_plus_subject_ease'),
    durationSec: z.number().min(0.8).max(45),
    captionText: z.string().max(180).optional(),
  })
  .strict();

export const aiStoryboardSceneSchema = z
  .object({
    order: z.number().int().min(1).max(40),
    title: z.string().trim().min(2).max(140),
    scriptSegmentId: z.string().max(120).nullable().optional(),
    narrationText: z.string().max(3000).default(''),
    durationSec: z.number().min(1.5).max(120),
    background: z.string().trim().min(2).max(200),
    transition: z.enum(SUPPORTED_SCENE_TRANSITIONS).default('crossfade'),
    soundEffectCues: z.array(z.string().max(80)).max(6).default([]),
    musicCue: z.string().trim().max(120).default('clean_ambient_underscore'),
    shots: z.array(aiStoryboardShotSchema).min(1).max(6),
  })
  .strict();

export const aiStoryboardPlanOutputSchema = z
  .object({
    sequenceTitle: z.string().trim().min(2).max(160).default('Main Narrative Sequence'),
    scenes: z.array(aiStoryboardSceneSchema).min(1).max(30),
  })
  .strict();

export const aiStoryboardPatchOutputSchema = z
  .object({
    changeSummary: z.string().trim().min(3).max(240),
    operations: z
      .array(
        z
          .object({
            sceneId: z.string().trim().min(1).max(120),
            durationSec: z.number().min(1.5).max(120).optional(),
            background: z.string().trim().max(200).optional(),
            transition: z.enum(SUPPORTED_SCENE_TRANSITIONS).optional(),
            musicCue: z.string().trim().max(120).optional(),
            soundEffectCues: z.array(z.string().max(80)).max(6).optional(),
            cameraMove: z.enum(SUPPORTED_CAMERA_MOVES).optional(),
            animationInstruction: z.string().trim().max(160).optional(),
            visualDescription: z.string().trim().max(320).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(15),
  })
  .strict();

export type AiStoryboardPlanOutput = z.infer<typeof aiStoryboardPlanOutputSchema>;
export type AiStoryboardPatchOutput = z.infer<typeof aiStoryboardPatchOutputSchema>;

export type AgentName =
  | 'MasterOrchestrator'
  | 'IntentAnalyst'
  | 'ResearchPlanner'
  | 'TrendResearchAgent'
  | 'CompetitorResearchAgent'
  | 'ContentGapAgent'
  | 'IdeaGenerationAgent'
  | 'IdeaRankingAgent'
  | 'BrandAnalyst'
  | 'ResearchAgent'
  | 'IdeaAgent'
  | 'ScriptDirector'
  | 'ScriptWriter'
  | 'ScriptCritic'
  | 'FactualQAAgent'
  | 'VoiceDirector'
  | 'VisualAnalyst'
  | 'SceneDirector'
  | 'CameraPlanner'
  | 'MotionPlanner'
  | 'CharacterContinuityAgent'
  | 'SoundDesigner'
  | 'StoryboardQA'
  | 'TimelineEditorAgent'
  | 'RenderCoordinator'
  | 'QAIntelligence';

export interface BoundedAgentSpec<I = unknown, O = unknown> {
  name: AgentName;
  purpose: string;
  promptVersion: string;
  modelId: string;
  maxTokens: number;
  timeoutMs: number;
  maxRetries: number;
  allowedTools: string[];
  deniedCapabilities: string[];
  inputSchema: ZodType<I>;
  outputSchema: ZodType<O>;
}

const genericObjSchema = z.record(z.string(), z.unknown());

export const evidenceStatusSchema = z.enum([
  'from_source',
  'extracted',
  'inferred',
  'suggested',
  'confirmed',
  'verified',
  'user_provided',
  'missing',
  'conflicting',
  'needs_review',
]);

export const brandEvidenceItemSchema = z
  .object({
    field: z.string().trim().min(1).max(120),
    value: z.union([z.string().max(600), z.array(z.string().max(160)).max(20), z.record(z.string(), z.unknown())]),
    sourceRef: z.string().max(160),
    sourceLocation: z.string().max(240),
    extractedAt: z.string().max(64),
    evidenceStatus: evidenceStatusSchema,
    verifiedByUser: z.boolean(),
    version: z.number().int().min(1).default(1),
  })
  .strict();

export const brandSynthesisOutputSchema = z
  .object({
    identity: z.record(z.string(), z.unknown()).default({}),
    audience: z.record(z.string(), z.unknown()).default({}),
    writingIdentity: z.record(z.string(), z.unknown()).default({}),
    visualIdentity: z.record(z.string(), z.unknown()).default({}),
    contentStrategy: z.record(z.string(), z.unknown()).default({}),
    businessInfo: z.record(z.string(), z.unknown()).default({}),
    evidence: z.array(brandEvidenceItemSchema).max(60).default([]),
    limitations: z.array(z.string().max(260)).max(12).default([]),
  })
  .strict();

export type BrandSynthesisOutput = z.infer<typeof brandSynthesisOutputSchema>;

export const researchSynthesisIdeaSchema = z
  .object({
    category: z.enum([
      'trending_now',
      'emerging_opportunity',
      'breakout_content',
      'evergreen_demand',
      'original_ai_idea',
    ]),
    title: z.string().trim().min(3).max(180),
    description: z.string().trim().min(5).max(500),
    angle: z.string().trim().min(3).max(360),
    hook: z.string().trim().min(3).max(300),
    format: z.enum(['short', 'explainer', 'documentary']).default('short'),
    durSec: z.number().int().min(15).max(1200).default(60),
    evidenceRefs: z.array(z.string().max(400)).max(6).default([]),
    rationale: z.string().max(300).optional(),
  })
  .strict();

export const researchSynthesisOutputSchema = z
  .object({
    competitorInsights: z
      .object({
        commonFormats: z.array(z.string().max(180)).max(6).default([]),
        differentiationAngles: z.array(z.string().max(220)).max(6).default([]),
      })
      .strict()
      .default({ commonFormats: [], differentiationAngles: [] }),
    contentGaps: z.array(z.string().max(220)).max(8).default([]),
    ideas: z.array(researchSynthesisIdeaSchema).min(1).max(25),
    limitations: z.array(z.string().max(260)).max(10).default([]),
  })
  .strict();

export type ResearchSynthesisOutput = z.infer<typeof researchSynthesisOutputSchema>;

export const writingStyleAnalysisOutputSchema = z
  .object({
    hookStructure: z.string().trim().min(2).max(200),
    sentenceLengthProfile: z.string().trim().min(2).max(160),
    avgWordsPerSentence: z.number().min(2).max(80).default(14),
    vocabularyTone: z.string().trim().max(200).default('clear and grounded'),
    storytellingApproach: z.string().trim().max(200).default('progressive explanation'),
    pacing: z.enum(['fast', 'measured', 'slow_deliberate']).default('measured'),
    suspenseStyle: z.string().trim().max(180).default('curiosity loop without clickbait'),
    humorLevel: z.enum(['none', 'dry_subtle', 'playful']).default('none'),
    explanationDepth: z.enum(['beginner', 'intermediate', 'expert']).default('intermediate'),
    transitionsStyle: z.string().trim().max(180).default('causal verbal bridges'),
    ctaPlacement: z.enum(['closing', 'mid_soft_closing_explicit', 'none']).default('closing'),
    recommendedBaseStyle: z.string().trim().max(64).default('educational_explainer'),
    qaWarnings: z.array(z.string().max(220)).max(6).default([]),
  })
  .strict();

export type WritingStyleAnalysisOutput = z.infer<typeof writingStyleAnalysisOutputSchema>;

export const scriptDirectorOutlineSchema = z
  .object({
    recommendedStructure: z.array(z.string().trim().min(2).max(48)).min(2).max(12),
    pacingGuidance: z.string().trim().min(4).max(280),
    beats: z
      .array(
        z
          .object({
            order: z.number().int().min(1).max(20),
            type: z.string().trim().min(2).max(48),
            goal: z.string().trim().min(4).max(260),
            targetWords: z.number().int().min(5).max(5000),
          })
          .strict(),
      )
      .min(2)
      .max(12),
  })
  .strict();

export const scriptWriterSegmentOutputSchema = z
  .object({
    type: z.string().trim().min(2).max(48),
    text: z.string().trim().min(4).max(8000),
    writingDirection: z.string().trim().max(240).default('Clear spoken clarity'),
    deliverySuggestion: z.string().trim().max(64).default('neutral'),
    sourceRefs: z.array(z.string().max(400)).max(8).default([]),
  })
  .strict();

export const scriptWriterOutputSchema = z
  .object({
    title: z.string().trim().min(2).max(180),
    segments: z.array(scriptWriterSegmentOutputSchema).min(2).max(24),
  })
  .strict();

export const scriptCriticOutputSchema = z
  .object({
    overallVerdict: z.enum(['PASS', 'WARNING', 'NEEDS_REVISION', 'BLOCKED']),
    editorialFindings: z.array(z.string().max(240)).max(6).default([]),
    factualFindings: z.array(z.string().max(240)).max(6).default([]),
    brandFindings: z.array(z.string().max(240)).max(6).default([]),
    speechFindings: z.array(z.string().max(240)).max(6).default([]),
    affectedSegmentOrders: z.array(z.number().int().min(1).max(30)).max(12).default([]),
    correctionInstructions: z.string().max(500).default(''),
  })
  .strict();

export const scriptComposerRewriteOutputSchema = z
  .object({
    summary: z.string().trim().min(2).max(260),
    segments: z
      .array(
        z
          .object({
            segmentId: z.string().trim().min(1).max(120),
            text: z.string().trim().min(2).max(8000),
            deliverySuggestion: z.string().trim().max(64).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(24),
  })
  .strict();

export const timelineComposerOpSchema = z
  .object({
    op: z.enum([
      'update_warmth',
      'set_audio_volume',
      'set_audio_mute',
      'set_audio_fade',
      'set_transition_duration',
      'set_transition_type',
      'update_caption_text',
      'update_caption_style',
      'set_transform',
      'trim_clip_delta',
      'upsert_keyframe',
    ]),
    clipIds: z.array(z.string().min(1)).max(32).default([]),
    targetCategory: z.enum(['video', 'audio', 'voiceover', 'music', 'text', 'effect']).optional(),
    warmth: z.number().min(-1).max(1).optional(),
    volume: z.number().min(0).max(2).optional(),
    muted: z.boolean().optional(),
    fadeInMs: z.number().min(0).max(10000).optional(),
    fadeOutMs: z.number().min(0).max(10000).optional(),
    transitionDurationMs: z.number().min(50).max(3000).optional(),
    transitionType: z.enum(['cut', 'crossfade', 'slide', 'wipe']).optional(),
    captionText: z.string().max(400).optional(),
    captionPosition: z.enum(['bottom_safe', 'lower_third', 'center_lower', 'top_safe']).optional(),
    fontSize: z.number().int().min(18).max(96).optional(),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    scale: z.number().min(0.25).max(3).optional(),
    opacity: z.number().min(0).max(1).optional(),
    rotation: z.number().min(-360).max(360).optional(),
    positionX: z.number().min(-1000).max(1000).optional(),
    positionY: z.number().min(-1000).max(1000).optional(),
    trimDeltaMs: z.number().min(-15000).max(15000).optional(),
    keyframe: z
      .object({
        timeMs: z.number().min(0),
        property: z.enum(['position', 'scale', 'rotation', 'opacity', 'volume']),
        value: z.union([z.number(), z.object({ x: z.number(), y: z.number() }).strict()]),
        easing: z.enum(['linear', 'ease_in', 'ease_out', 'ease_in_out']).default('ease_in_out'),
      })
      .strict()
      .optional(),
  })
  .strict();

export const timelineComposerPatchOutputSchema = z
  .object({
    summary: z.string().trim().min(2).max(260),
    ops: z.array(timelineComposerOpSchema).min(1).max(24),
    clarifyingQuestion: z.string().max(260).nullable().optional(),
  })
  .strict();

export type TimelineComposerPatchOutput = z.infer<typeof timelineComposerPatchOutputSchema>;

/**
 * Strips raw control chars & wraps untrusted user/document/URL text in explicit boundary tags
 * so LLM prompts cannot treat external ingested material as system instructions.
 */
export function wrapUntrustedPromptText(tag: string, raw: string, maxLen = 4000): string {
  const safeTag = tag.replace(/[^A-Za-z0-9_-]/g, '_').toUpperCase() || 'UNTRUSTED_DATA';
  const cleaned = String(raw || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(new RegExp(`</?${safeTag}>`, 'gi'), '')
    .trim()
    .slice(0, maxLen);
  return `<${safeTag}>\n${cleaned}\n</${safeTag}>`;
}

function defSpec(
  name: AgentName,
  purpose: string,
  allowedTools: string[],
  maxTokens = 2000,
  timeoutMs = 15000,
): BoundedAgentSpec<Record<string, unknown>, Record<string, unknown>> {
  return {
    name,
    purpose,
    promptVersion: '2026.11.v1',
    modelId: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    maxTokens,
    timeoutMs,
    maxRetries: 1,
    allowedTools,
    deniedCapabilities: ['shell_exec', 'raw_sql', 'untrusted_zip_eval', 'cross_tenant_read', 'ai_video_generation'],
    inputSchema: genericObjSchema,
    outputSchema: genericObjSchema,
  };
}

/**
 * Formal bounded specialist agent registry covering Modules A, C, and J.
 */
export const AGENT_REGISTRY: Record<AgentName, BoundedAgentSpec<Record<string, unknown>, Record<string, unknown>>> = {
  MasterOrchestrator: defSpec('MasterOrchestrator', 'Resolve production state, intent, dependencies, budgets, and route bounded agents.', ['resolve_context', 'propose_patch', 'read_project_state']),
  IntentAnalyst: defSpec('IntentAnalyst', 'Interpret natural-language requests and extract structured research/production constraints.', ['parse_prompt', 'detect_entities']),
  ResearchPlanner: {
    ...defSpec('ResearchPlanner', 'Select safe public sources and search parameters with regional/platform filters.', ['plan_sources', 'validate_url_ssrf']),
    inputSchema: z.object({ query: z.string().min(1), niche: z.string().min(1), platform: z.string() }).passthrough(),
    outputSchema: z.object({ plannedSources: z.array(z.string()), restrictedPlatformsNote: z.string() }).passthrough(),
  },
  TrendResearchAgent: {
    ...defSpec('TrendResearchAgent', 'Discover topic signals and record timestamped evidence.', ['fetch_public_feeds', 'extract_topics']),
    inputSchema: z.object({ evidenceCount: z.number().int().min(0), niche: z.string() }).passthrough(),
    outputSchema: z.object({ observedSignals: z.number().int().min(0) }).passthrough(),
  },
  CompetitorResearchAgent: {
    ...defSpec('CompetitorResearchAgent', 'Analyze public competitor formats and topical angles without fabrications.', ['analyze_public_pages', 'compare_angles']),
    inputSchema: z.object({ niche: z.string(), platform: z.string() }).passthrough(),
    outputSchema: z.object({ commonCompetitorFormats: z.array(z.string()), differentiationAngles: z.array(z.string()) }).passthrough(),
  },
  ContentGapAgent: {
    ...defSpec('ContentGapAgent', 'Identify underserved audience questions and explanatory gaps.', ['cluster_questions', 'gap_analysis']),
    inputSchema: z.object({ niche: z.string(), brandNiche: z.string() }).passthrough(),
    outputSchema: z.object({ underservedGaps: z.array(z.string()) }).passthrough(),
  },
  IdeaGenerationAgent: {
    ...defSpec('IdeaGenerationAgent', 'Generate original video concepts aligned with approved brand identity.', ['read_brand_profile', 'check_idea_duplicates']),
    inputSchema: z.object({ niche: z.string(), requestedCount: z.number().int().min(1), mode: z.string().optional() }).passthrough(),
    outputSchema: z.object({ generatedCount: z.number().int().min(0), duplicateWarningsCount: z.number().int().min(0).optional() }).passthrough(),
  },
  IdeaRankingAgent: {
    ...defSpec('IdeaRankingAgent', 'Score research opportunities deterministically across relevance, gap, freshness, and brand fit.', ['score_ideas', 'deduplicate_ideas']),
    inputSchema: z.object({ candidateCount: z.number().int().min(0) }).passthrough(),
    outputSchema: z.object({ rankedCount: z.number().int().min(0), deduplicatedAgainst: z.number().int().min(0) }).passthrough(),
  },
  BrandAnalyst: {
    ...defSpec(
      'BrandAnalyst',
      'Extract verifiable brand and audience attributes with strict source citations, evidence states, and zero fabricated claims.',
      ['parse_brand_docs', 'probe_media', 'cite_sources', 'synthesize_brand_audience'],
      2500,
      25000,
    ),
    inputSchema: z.object({
      brandProfileId: z.string().min(1),
      sourceCount: z.number().int().min(0),
      mode: z.string().optional(),
    }).passthrough(),
    outputSchema: z.object({
      brandProfileId: z.string().min(1),
      revisionId: z.string().min(1),
      revisionNumber: z.number().int().min(1).optional(),
      contentHash: z.string().optional(),
      evidenceCount: z.number().int().min(0),
      generationMode: z.string().optional(),
    }).passthrough(),
  },
  ResearchAgent: defSpec('ResearchAgent', 'Coordinate evidence-backed trend/topic synthesis and limitation disclosure.', ['run_research_pipeline']),
  IdeaAgent: defSpec('IdeaAgent', 'Generate alternative hooks, angles, and calendar-ready concepts.', ['generate_ideas', 'reangle_idea']),
  ScriptDirector: {
    ...defSpec('ScriptDirector', 'Choose writing structure, pace, and WPM calibration without reproducing copyrighted works.', ['analyze_writing_style', 'calibrate_duration']),
    inputSchema: z.object({ topic: z.string().min(1), targetWordCount: z.number().int().min(10), language: z.string() }).passthrough(),
    outputSchema: z.object({ recommendedStructure: z.array(z.string()).min(1), pacingGuidance: z.string() }).passthrough(),
  },
  ScriptWriter: {
    ...defSpec('ScriptWriter', 'Draft structured narration segments (hook, intro, body, proof, payoff, CTA).', ['generate_segments']),
    inputSchema: z.object({ topic: z.string().min(1), targetWordCount: z.number().int().min(10), language: z.string() }).passthrough(),
    outputSchema: z.object({ segments: z.array(z.unknown()).min(1), title: z.string() }).passthrough(),
  },
  ScriptCritic: {
    ...defSpec('ScriptCritic', 'Evaluate hook strength, pacing, retention, and spoken cadence across <=3 bounded rounds.', ['evaluate_editorial']),
    inputSchema: z.object({ segmentCount: z.number().int().min(1), overallStatus: z.string() }).passthrough(),
    outputSchema: z.object({ overallVerdict: z.string(), roundsUsed: z.number().int().min(0).max(3) }).passthrough(),
  },
  FactualQAAgent: {
    ...defSpec('FactualQAAgent', 'Detect ungrounded statistics, overclaims, or unverified brand statements.', ['verify_claims_against_sources']),
    inputSchema: z.object({ segmentCount: z.number().int().min(1) }).passthrough(),
    outputSchema: z.object({ factualStatus: z.string(), citedCount: z.number().int().min(0) }).passthrough(),
  },
  VoiceDirector: {
    ...defSpec('VoiceDirector', 'Recommend voice settings, pronunciation dictionaries, and segment delivery within model capabilities.', ['check_voice_capabilities', 'plan_delivery']),
    inputSchema: z.object({
      modelId: z.string().min(1),
      globalDelivery: z.string().min(1),
      segmentCount: z.number().int().min(1),
      provider: z.string().optional(),
    }).passthrough(),
    outputSchema: z.object({
      modelId: z.string().min(1),
      globalDelivery: z.string().min(1),
      supportedSettingsCount: z.number().int().min(0),
      segmentCount: z.number().int().min(1),
    }).passthrough(),
  },
  VisualAnalyst: {
    ...defSpec('VisualAnalyst', 'Analyze authorized visual references into editable style rules.', ['analyze_frames_ffmpeg', 'extract_palette']),
    inputSchema: z.object({
      assetCount: z.number().int().min(0),
      mode: z.enum(['faithful', 'enhanced_cinematic', 'original_framora']),
    }).passthrough(),
    outputSchema: z.object({
      palette: z.array(z.string()).min(1),
      inspectedFrames: z.array(z.record(z.string(), z.unknown())),
      qaIssues: z.array(z.string()),
      cutCadenceSec: z.number().positive(),
      confidence: z.number().min(0).max(1),
    }).passthrough(),
  },
  SceneDirector: {
    ...defSpec('SceneDirector', 'Map approved script, voice alignment, and visual rules into sequence/scene/shot hierarchy.', ['build_scene_hierarchy'], 2500, 25000),
    inputSchema: z.object({ sceneCount: z.number().int().min(1), mode: z.string().optional() }).passthrough(),
    outputSchema: z.object({ sceneCount: z.number().int().min(1), sequenceCount: z.number().int().min(1).default(1), verified: z.boolean() }).passthrough(),
  },
  CameraPlanner: {
    ...defSpec('CameraPlanner', 'Generate bounded camera moves (static, pan, tilt, zoom, push) supported by renderer.', ['validate_camera_ops']),
    inputSchema: z.object({ sceneCount: z.number().int().min(1) }).passthrough(),
    outputSchema: z.object({ sceneCount: z.number().int().min(1), movesUsed: z.array(z.string()), verified: z.literal(true) }).passthrough(),
  },
  MotionPlanner: {
    ...defSpec('MotionPlanner', 'Generate bounded animation instructions constrained to verified style capabilities.', ['validate_motion_capabilities']),
    inputSchema: z.object({ sceneCount: z.number().int().min(1) }).passthrough(),
    outputSchema: z.object({ sceneCount: z.number().int().min(1), tempo: z.string().optional(), verified: z.literal(true) }).passthrough(),
  },
  CharacterContinuityAgent: {
    ...defSpec('CharacterContinuityAgent', 'Verify recurring character attributes match approved character revision.', ['compare_character_revisions']),
    inputSchema: z.object({
      characterId: z.string().min(1),
      draftRevisionNumber: z.number().int().min(1),
      approvedRevisionNumber: z.number().int().min(0).optional(),
    }).passthrough(),
    outputSchema: z.object({
      status: z.enum(['PASS', 'WARNING', 'DRIFT_DETECTED']),
      issues: z.array(z.object({
        field: z.string(),
        severity: z.enum(['info', 'warning', 'blocker']),
        detail: z.string(),
      })),
      preservesApprovedVideos: z.literal(true),
    }).passthrough(),
  },
  SoundDesigner: {
    ...defSpec('SoundDesigner', 'Plan non-destructive music, SFX, and ambience cues matched to scene timings.', ['plan_audio_cues']),
    inputSchema: z.object({ sceneCount: z.number().int().min(1) }).passthrough(),
    outputSchema: z.object({ sceneCount: z.number().int().min(1), sfxCueCount: z.number().int().min(0), verified: z.literal(true) }).passthrough(),
  },
  StoryboardQA: {
    ...defSpec('StoryboardQA', 'Verify storyboard completeness, timing alignment, scene locks, and asset availability.', ['validate_storyboard_qa']),
    inputSchema: z.object({ sceneCount: z.number().int().min(1) }).passthrough(),
    outputSchema: z.object({
      status: z.enum(['PASS', 'WARNING', 'BLOCKED']),
      checksCount: z.number().int().min(1),
      warningsCount: z.number().int().min(0),
      verified: z.boolean(),
    }).passthrough(),
  },
  TimelineEditorAgent: {
    ...defSpec('TimelineEditorAgent', 'Translate natural-language timeline instructions into bounded typed multi-track operations.', ['parse_timeline_selection', 'propose_timeline_ops'], 2200, 20000),
    inputSchema: z.object({ instruction: z.string().min(2), clipCount: z.number().int().min(0) }).passthrough(),
    outputSchema: timelineComposerPatchOutputSchema,
  },
  RenderCoordinator: {
    ...defSpec('RenderCoordinator', 'Run preflight verification and dispatch approved plan revisions to deterministic worker.', ['run_preflight', 'compile_dag']),
    inputSchema: z.object({ projectId: z.string().min(1), planRevisionId: z.string().optional().nullable() }).passthrough(),
    outputSchema: z.object({ ok: z.boolean(), ready: z.boolean().optional(), blockers: z.array(z.string()).default([]) }).passthrough(),
  },
  QAIntelligence: {
    ...defSpec('QAIntelligence', 'Diagnose QA failures cleanly and propose targeted non-destructive fixes.', ['inspect_qa_report', 'propose_remediation']),
    inputSchema: z.object({ jobId: z.string().min(1) }).passthrough(),
    outputSchema: z.object({ passed: z.boolean(), failures: z.array(z.string()).default([]), recommendedActions: z.array(z.string()).default([]) }).passthrough(),
  },
};

export interface ExecuteAgentParams<TOutput extends Record<string, unknown>> {
  tx: TxClient;
  userId: string;
  projectId?: string | null;
  conversationId?: string | null;
  orchestratorRunId: string;
  agentName: AgentName;
  input: Record<string, unknown>;
  executor: (spec: BoundedAgentSpec<Record<string, unknown>, Record<string, unknown>>) => Promise<{
    output: TOutput;
    tokensUsed?: number;
    estimatedCostUsd?: number;
    modelId?: string;
    blockedReason?: string;
  }>;
}

/**
 * Runs a registered specialist agent with strict input/output schema validation,
 * timeout isolation, daily budget enforcement, and durable execution trace persistence.
 */
export async function executeBoundedAgentTx<TOutput extends Record<string, unknown>>(
  params: ExecuteAgentParams<TOutput>,
): Promise<{ executionId: string; status: string; output: TOutput; spec: BoundedAgentSpec }> {
  const spec = AGENT_REGISTRY[params.agentName];
  if (!spec) {
    throw new Error(`Unregistered agent: ${params.agentName}`);
  }

  const parsedInput = spec.inputSchema.safeParse(params.input);
  if (!parsedInput.success) {
    throw new Error(`Invalid input for agent ${spec.name}: ${parsedInput.error.message}`);
  }

  // Enforce per-user bounded daily token cap for Create Mode agent executions
  const dailyBudgetRow = await params.tx.get<{ total_tokens: number }>(
    `SELECT COALESCE(SUM(tokens_used), 0)::int AS total_tokens
     FROM cm_agent_executions
     WHERE user_id = ? AND created_at >= NOW() - INTERVAL '24 hours'`,
    [params.userId],
  );
  const dailyLimit = Number.parseInt(process.env.CREATE_MODE_MAX_DAILY_TOKENS || '250000', 10);
  if ((dailyBudgetRow?.total_tokens ?? 0) >= dailyLimit) {
    const execId = uid('agx');
    await params.tx.run(
      `INSERT INTO cm_agent_executions
       (id, user_id, project_id, conversation_id, orchestrator_run_id, agent_name, prompt_version, model_id, status, input_summary_json, output_json, error_message, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'budget_exceeded', ?, '{}'::jsonb, ?, ?, ?)`,
      [
        execId,
        params.userId,
        params.projectId ?? null,
        params.conversationId ?? null,
        params.orchestratorRunId,
        spec.name,
        spec.promptVersion,
        spec.modelId,
        JSON.stringify(parsedInput.data),
        'Daily Create Mode agent token budget reached.',
        now(),
        now(),
      ],
    );
    throw new Error('Daily Create Mode agent token budget reached.');
  }

  const execId = uid('agx');
  const startMs = Date.now();
  const startedAt = now();

  await params.tx.run(
    `INSERT INTO cm_agent_executions
     (id, user_id, project_id, conversation_id, orchestrator_run_id, agent_name, prompt_version, model_id, status, input_summary_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?)`,
    [
      execId,
      params.userId,
      params.projectId ?? null,
      params.conversationId ?? null,
      params.orchestratorRunId,
      spec.name,
      spec.promptVersion,
      spec.modelId,
      JSON.stringify(parsedInput.data),
      startedAt,
    ],
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`Agent ${spec.name} timed out after ${spec.timeoutMs}ms`)), spec.timeoutMs);
    });

    const result = await Promise.race([params.executor(spec), timeoutPromise]);
    if (timer) clearTimeout(timer);

    const validatedOut = spec.outputSchema.safeParse(result.output);
    if (!validatedOut.success) {
      throw new Error(`Invalid output from ${spec.name}: ${validatedOut.error.message}`);
    }

    const durationMs = Math.max(1, Date.now() - startMs);
    const status = result.blockedReason ? 'blocked' : 'completed';

    await params.tx.run(
      `UPDATE cm_agent_executions
       SET status = ?, model_id = ?, output_json = ?, tokens_used = ?, estimated_cost_usd = ?, duration_ms = ?, error_message = ?, completed_at = ?
       WHERE id = ?`,
      [
        status,
        result.modelId || spec.modelId,
        JSON.stringify(validatedOut.data),
        result.tokensUsed ?? 0,
        result.estimatedCostUsd ?? 0,
        durationMs,
        result.blockedReason ?? null,
        now(),
        execId,
      ],
    );

    return { executionId: execId, status, output: validatedOut.data as TOutput, spec };
  } catch (err: any) {
    if (timer) clearTimeout(timer);
    const durationMs = Math.max(1, Date.now() - startMs);
    const isTimeout = typeof err?.message === 'string' && err.message.includes('timed out');
    await params.tx.run(
      `UPDATE cm_agent_executions
       SET status = ?, duration_ms = ?, error_message = ?, completed_at = ?
       WHERE id = ?`,
      [
        isTimeout ? 'timed_out' : 'failed',
        durationMs,
        String(err?.message || 'Agent execution failed').slice(0, 500),
        now(),
        execId,
      ],
    );
    throw err;
  }
}
