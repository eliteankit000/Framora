import { z } from 'zod';
import { now, uid, withTransaction, type TxClient } from '../../db.ts';
import { sha256Canonical } from '../canonical-hash.ts';
import { BILLING_COMMERCIAL_CONFIGURED, getCreditBalanceTx } from '../credits.ts';
import { getDailyTtsUsageTx } from './voiceover.ts';
import { CLOUD_RENDER_WORKER_CONFIGURED, RENDERING_UNAVAILABLE_MESSAGE } from '../render-capability.ts';
import { executeBoundedAgentTx, type AgentName } from './agents.ts';
import {
  executeResearchExternal,
  prepareResearchRunTx,
  runEvidenceBackedResearchTx,
  type ExternalResearchExecutionResult,
  type PreparedResearchRun,
} from './research.ts';
import {
  DURATION_PRESETS,
  WRITING_STYLE_CATALOG,
  calibrateScriptLength,
  computeScriptRevisionDiff,
  generateStructuredScriptTx,
  prepareScriptGenerationTx,
  executeScriptWriterExternal,
  type ExternalScriptWriterOutput,
  type PreparedScriptGeneration,
} from './scripts.ts';
import {
  ELEVENLABS_MODEL_CAPABILITIES,
  listElevenLabsVoices,
} from './voiceover.ts';
import { generateStoryboardOutsideTx, generateStoryboardTx, computeExecutionLevels, computeStoryboardRevisionDiff } from './storyboard-graph.ts';
import {
  PLATFORM_EXPORT_CONFIGS,
  formatPlatformExportRecord,
  getRenderMonitorDashboardTx,
  getTimelineStateWithCursorTx,
  runRenderPreflightTx,
} from './timeline-exports.ts';
import {
  ASSET_CATEGORIES,
  COPYRIGHT_SAFEGUARD_NOTICE,
  listAssetsWithUsageTx,
  upsertAssetMetadataTx,
  VISUAL_APPLICATION_MODES,
  visualProfileToEditAst,
} from './visuals-assets.ts';
import { loadPinnedReStyleForProjectTx } from '../reverse-engineering/foundry-service.ts';
import { buildServerCreateGenerativeArtifacts } from '../generative-ui.ts';
import { SUGGESTED_NICHES, computeBrandRevisionDiff } from './brand.ts';
import type { AssistantResponder, ResponderContext, ResponderResult } from '../assistant-responder.ts';

function wpmForLang(lang: string): number {
  const l = (lang || 'en').toLowerCase();
  if (l === 'hi') return 120;
  if (l === 'hinglish') return 130;
  return 140;
}

export type CreateIntentType =
  | 'research_topics'
  | 'idea_select'
  | 'brand_intelligence'
  | 'campaign_brief'
  | 'writing_style'
  | 'script_generate'
  | 'script_edit'
  | 'script_approve'
  | 'voiceover_generate'
  | 'visual_reference'
  | 'asset_library'
  | 'storyboard_generate'
  | 'storyboard_edit'
  | 'production_graph_compile'
  | 'plan_approve'
  | 'render_execute'
  | 'render_status'
  | 'timeline_edit'
  | 'social_export'
  | 'project_overview'
  | 'clarify_missing_input';

export interface ResolvedCreateContext {
  project: { id: string; name: string; format: string; language: string; aspect_ratio: string } | null;
  brandProfile: { id: string; name: string; niche: string; status: string; approved_revision_id: string | null } | null;
  activeCampaign: { id: string; title: string; niche?: string; primary_platform: string } | null;
  campaignsCount: number;
  ideasCount: number;
  selectedIdea: { id: string; title: string; status: string } | null;
  writingStyle: { id: string; name: string; base_style: string } | null;
  latestScript: { id: string; title: string; actual_count: number; target_count: number; version: number } | null;
  latestScriptRevision: { id: string; revision_number: number; qa_status: string; is_approved: boolean; content_hash: string; target_duration_sec?: number | null } | null;
  latestVoiceover: { id: string; status: string; voice_name: string; voice_id?: string; model_id?: string; qa_status?: string; combined_asset_id?: string | null; content_hash?: string; measured_duration_sec: number } | null;
  visualStyle: { id: string; name: string; is_approved: boolean } | null;
  pinnedReStyle: {
    id: string;
    name: string;
    productionType: string | null;
    revisionNumber: number;
    contentHash: string;
    tempo: string;
    palette: Array<{ hex: string; share: number }>;
  } | null;
  availableReStyles: Array<{
    id: string;
    name: string;
    productionType: string | null;
    preferredTargetMode: string | null;
    revisionNumber: number;
    contentHash: string;
  }>;
  storyboard: { id: string; status: string; current_revision_id: string | null; approved_revision_id: string | null } | null;
  latestApproval: { id: string; plan_id: string; plan_revision_id: string; plan_hash: string; approval_status: string } | null;
  latestRenderJob: { id: string; status: string; progress: number; stage: string | null } | null;
  timeline: { id: string; current_revision_id: string | null; duration_ms: number } | null;
  exportsCount: number;
  currentStage: string;
  quotaAndEstimate?: {
    isEstimate: boolean;
    billingCommercialConfigured: boolean;
    availableCredits: number;
    reservedCredits: number;
    aiTokensUsedToday: number;
    aiDailyTokenLimit: number;
    ttsCharsUsedToday: number;
    ttsDailyCharLimit: number;
    storageBytesUsed: number;
    storageQuotaBytes: number;
    activeRenders: number;
    maxConcurrentRenders: number;
    note: string;
  };
}

export interface CreateProposedAction {
  id: string;
  intent: CreateIntentType;
  title: string;
  description: string;
  studioTab?: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'GET';
  payload: Record<string, unknown>;
  requiresConfirmation: boolean;
  estimatedCreditCost: number;
  willChange: string[];
  willRemainUnchanged: string[];
  requiresApprovalAfter: boolean;
  status?: 'ready' | 'executed';
}

const activeAbortControllers = new Map<string, AbortController>();

export function cancelActiveOrchestratorRun(runId: string): boolean {
  const ctrl = activeAbortControllers.get(runId);
  if (ctrl) {
    ctrl.abort();
    activeAbortControllers.delete(runId);
    return true;
  }
  return false;
}

export async function resolveCreateContextTx(
  tx: TxClient,
  userId: string,
  projectId?: string | null,
): Promise<ResolvedCreateContext> {
  const project = projectId
    ? await tx.get<any>(`SELECT id, COALESCE(title, name) AS name, format, language, aspect_ratio FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [projectId, userId])
    : await tx.get<any>(`SELECT id, COALESCE(title, name) AS name, format, language, aspect_ratio FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`, [userId]);

  const pid = project?.id ?? null;

  const brandProfile = await tx.get<any>(
    `SELECT id, name, niche, status, approved_revision_id FROM cm_brand_profiles WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC LIMIT 1`,
    [userId],
  );
  const activeCampaign = pid
    ? await tx.get<any>(`SELECT id, title, niche, primary_platform FROM cm_campaigns WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC LIMIT 1`, [userId, pid])
    : await tx.get<any>(`SELECT id, title, niche, primary_platform FROM cm_campaigns WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1`, [userId]);

  const campaignsCountRow = await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM cm_campaigns WHERE user_id = ?`, [userId]);
  const ideasCountRow = await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM cm_research_ideas WHERE user_id = ?`, [userId]);
  const selectedIdea = await tx.get<any>(
    `SELECT id, title, status FROM cm_research_ideas WHERE user_id = ? AND status IN ('SELECTED', 'IN_PRODUCTION', 'SAVED') ORDER BY updated_at DESC LIMIT 1`,
    [userId],
  );
  const writingStyle = await tx.get<any>(
    `SELECT id, name, base_style FROM cm_writing_style_profiles WHERE user_id = ? ORDER BY verified DESC, updated_at DESC LIMIT 1`,
    [userId],
  );

  const latestScript = pid
    ? await tx.get<any>(`SELECT id, title, actual_count, target_count, version FROM scripts WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, userId])
    : null;
  const latestScriptRevision = latestScript
    ? await tx.get<any>(`SELECT id, revision_number, qa_status, is_approved, content_hash, target_duration_sec FROM cm_script_revisions WHERE script_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 1`, [latestScript.id, userId])
    : null;
  const latestVoiceover = pid
    ? await tx.get<any>(`SELECT id, status, voice_name, voice_id, model_id, qa_status, combined_asset_id, content_hash, measured_duration_sec FROM cm_voiceover_sessions WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, userId])
    : null;
  const visualStyle = pid
    ? await tx.get<any>(`SELECT id, name, is_approved FROM cm_visual_style_profiles WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC LIMIT 1`, [userId, pid])
    : null;
  const pinnedRe = await loadPinnedReStyleForProjectTx(tx, userId, pid);
  const reStyleRows = pid
    ? await tx.all<any>(
        `SELECT sp.id, sp.name, sp.production_type, sp.preferred_target_mode,
                r.revision_number, r.content_hash
         FROM re_style_profiles sp
         LEFT JOIN re_style_profile_revisions r ON r.id = COALESCE(sp.approved_revision_id, sp.current_revision_id)
         WHERE sp.user_id = ? AND sp.is_archived = FALSE
           AND (sp.project_id = ? OR sp.project_id IS NULL)
         ORDER BY sp.updated_at DESC
         LIMIT 5`,
        [userId, pid],
      )
    : await tx.all<any>(
        `SELECT sp.id, sp.name, sp.production_type, sp.preferred_target_mode,
                r.revision_number, r.content_hash
         FROM re_style_profiles sp
         LEFT JOIN re_style_profile_revisions r ON r.id = COALESCE(sp.approved_revision_id, sp.current_revision_id)
         WHERE sp.user_id = ? AND sp.is_archived = FALSE
         ORDER BY sp.updated_at DESC
         LIMIT 5`,
        [userId],
      );
  const availableReStyles = reStyleRows.map((row) => ({
    id: row.id,
    name: row.name,
    productionType: row.production_type ?? null,
    preferredTargetMode: row.preferred_target_mode ?? null,
    revisionNumber: Number(row.revision_number ?? 1),
    contentHash: String(row.content_hash ?? ''),
  }));
  const storyboard = pid
    ? await tx.get<any>(`SELECT id, status, current_revision_id, approved_revision_id FROM cm_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, userId])
    : null;
  const latestApproval = pid
    ? await tx.get<any>(
      `SELECT pa.id, pr.plan_id, pa.plan_revision_id, pa.plan_hash, pa.approval_status
       FROM plan_approvals pa
       JOIN plan_revisions pr ON pr.id = pa.plan_revision_id
       JOIN production_plans pp ON pp.id = pr.plan_id
       WHERE pp.project_id = ? AND pa.owner_user_id = ?
       ORDER BY pa.approved_at DESC LIMIT 1`,
      [pid, userId],
    )
    : null;
  const latestRenderJob = pid
    ? await tx.get<any>(`SELECT id, status, progress, status AS stage FROM render_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [pid, userId])
    : null;
  const timeline = pid
    ? await tx.get<any>(`SELECT id, current_revision_id, duration_ms FROM cm_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, userId])
    : null;
  const exportsCountRow = pid
    ? await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM cm_platform_exports WHERE project_id = ? AND user_id = ?`, [pid, userId])
    : { c: 0 };

  let currentStage = 'idea_discovery';
  if (exportsCountRow && exportsCountRow.c > 0) currentStage = 'social_export';
  else if (timeline) currentStage = 'timeline_editing';
  else if (latestRenderJob?.status === 'completed') currentStage = 'post_render_review';
  else if (latestApproval?.approval_status === 'approved') currentStage = 'ready_to_render';
  else if (storyboard) currentStage = 'storyboard_review';
  else if (latestVoiceover) currentStage = 'voiceover_studio';
  else if (latestScriptRevision || latestScript) currentStage = 'script_studio';
  else if (brandProfile) currentStage = 'research_and_brief';

  let quotaAndEstimate: ResolvedCreateContext['quotaAndEstimate'] = undefined;
  try {
    const tokRow = await tx.get<{ total_tokens: number }>(
      `SELECT COALESCE(SUM(tokens_used), 0)::int AS total_tokens FROM cm_agent_executions WHERE user_id = ? AND created_at >= NOW() - INTERVAL '24 hours'`,
      [userId],
    );
    const storageRow = await tx.get<{ total_bytes: number | string }>(
      `SELECT COALESCE(SUM(size), 0) AS total_bytes FROM project_assets WHERE user_id = ?`,
      [userId],
    );
    const rndRow = await tx.get<{ c: number | string }>(
      `SELECT COUNT(*)::int AS c FROM render_jobs WHERE user_id = ? AND status IN ('queued','validating','preparing','aligning','planning','storyboarding','rendering','mixing','mastering','quality_checking','uploading')`,
      [userId],
    );
    const tts = await getDailyTtsUsageTx(tx, userId);
    const bal = await getCreditBalanceTx(tx, userId);
    quotaAndEstimate = {
      isEstimate: true,
      billingCommercialConfigured: BILLING_COMMERCIAL_CONFIGURED,
      availableCredits: Number(bal.available_balance ?? 0),
      reservedCredits: Number(bal.reserved_balance ?? 0),
      aiTokensUsedToday: Number(tokRow?.total_tokens ?? 0),
      aiDailyTokenLimit: Number.parseInt(process.env.CREATE_MODE_MAX_DAILY_TOKENS || '250000', 10),
      ttsCharsUsedToday: tts.charsUsedToday,
      ttsDailyCharLimit: tts.dailyLimitChars,
      storageBytesUsed: Number(storageRow?.total_bytes ?? 0),
      storageQuotaBytes: Number.parseInt(process.env.CREATE_MODE_MAX_USER_STORAGE_BYTES || String(500 * 1024 * 1024), 10),
      activeRenders: Number(rndRow?.c ?? 0),
      maxConcurrentRenders: Number.parseInt(process.env.MAX_ACTIVE_RENDERS_PER_USER || '4', 10),
      note: BILLING_COMMERCIAL_CONFIGURED
        ? 'Usage estimate before settlement.'
        : 'Estimated usage counters only; commercial pricing/settlement awaits approved schedule.',
    };
  } catch {
    quotaAndEstimate = undefined;
  }

  return {
    project,
    brandProfile,
    activeCampaign,
    campaignsCount: Number(campaignsCountRow?.c ?? 0),
    ideasCount: Number(ideasCountRow?.c ?? 0),
    selectedIdea,
    writingStyle,
    latestScript,
    latestScriptRevision: latestScriptRevision ? { ...latestScriptRevision, is_approved: Boolean(latestScriptRevision.is_approved) } : null,
    latestVoiceover,
    visualStyle: visualStyle ? { ...visualStyle, is_approved: Boolean(visualStyle.is_approved) } : null,
    pinnedReStyle: pinnedRe
      ? {
          id: pinnedRe.style.id,
          name: pinnedRe.style.name,
          productionType: pinnedRe.style.production_type ?? null,
          revisionNumber: pinnedRe.revision.revision_number,
          contentHash: pinnedRe.revision.content_hash,
          tempo: pinnedRe.editAst.pacing.tempo,
          palette: pinnedRe.editAst.color.palette,
        }
      : null,
    availableReStyles,
    storyboard,
    latestApproval,
    latestRenderJob,
    timeline,
    exportsCount: Number(exportsCountRow?.c ?? 0),
    currentStage,
    quotaAndEstimate,
  };
}

/**
 * Deterministic multi-intent parser supporting compound Create Mode instructions without forcing wizards.
 */
export function classifyCreatePrompt(rawPrompt: string): {
  intents: CreateIntentType[];
  wordCountTarget: number | null;
  durationSecTarget: number | null;
  platformTarget: string | null;
  aspectRatioTarget: string | null;
  topicHint: string | null;
  nicheHint: string | null;
  scriptEditOperation: string | null;
} {
  const prompt = rawPrompt.trim();
  const lower = prompt.toLowerCase();

  const clauses = prompt
    .split(/\s+(?:and then|and also|and)\s+|;\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const detected: CreateIntentType[] = [];
  const pushUnique = (i: CreateIntentType) => {
    if (!detected.includes(i)) detected.push(i);
  };

  for (const clause of clauses.length > 0 ? clauses : [prompt]) {
    const cl = clause.toLowerCase();
    if (/(?:select|choose|pick|save).*(?:idea|topic)|idea\s*#?\d+/i.test(cl)) {
      pushUnique('idea_select');
    } else if (/(?:find|research|discover|trending|trend|topics?|ideas?|content gaps?|competitor)/i.test(cl)) {
      pushUnique('research_topics');
    } else if (/(?:brand profile|brand identity|analyze brand|niche|brand guide|company profile|brand voice)/i.test(cl)) {
      pushUnique('brand_intelligence');
    } else if (/(?:campaign brief|create brief|video brief|campaign plan)/i.test(cl)) {
      pushUnique('campaign_brief');
    } else if (/(?:writing style|writing direction|style profile|tone of voice|calibrate.*script|word count target|words per minute|\bwpm\b|pause intensity)/i.test(cl)) {
      pushUnique('writing_style');
    } else if (/(?:approve|lock).*(?:script)/i.test(cl)) {
      pushUnique('script_approve');
    } else if (/(?:improve.*hook|rewrite|shorten|expand|reduce.*script|make.*hook|paragraph\s+\d+|edit.*script|punchier|mysterious|script qa|check.*script)/i.test(cl)) {
      pushUnique('script_edit');
    } else if (/(?:write|generate|draft|create).*(?:script|narration|documentary|monologue)|word.*script/i.test(cl)) {
      pushUnique('script_generate');
    } else if (/(?:voiceover|voice over|elevenlabs|narration audio|generate voice|discover.*voice|voice settings|emotion|delivery|pronunciation|align.*audio|tts|read.*script)/i.test(cl)) {
      pushUnique('voiceover_generate');
    } else if (/(?:reference video|visual reference|visual style|visual direction|moodboard|analyze.*reference)/i.test(cl)) {
      pushUnique('visual_reference');
    } else if (/(?:character|asset library|add asset|consistency|upload.*asset)/i.test(cl)) {
      pushUnique('asset_library');
    } else if (/(?:make scene|change the camera|camera direction|scene\s+\d+|storyboard|split scene|merge scene|close-up)/i.test(cl)) {
      if (/(?:scene\s+\d+|more dramatic|more cinematic|camera|close-up|transition|background|duration)/i.test(cl) && !/(?:create|generate|build).*(?:new )?storyboard/i.test(cl)) {
        pushUnique('storyboard_edit');
      } else {
        pushUnique('storyboard_generate');
      }
    } else if (/(?:\bapprove\b|\block\b).*(?:production plan|plan revision|storyboard)/i.test(cl) && !/\brender\b/i.test(cl)) {
      pushUnique('plan_approve');
    } else if (/(?:production graph|dag|compile.*plan)/i.test(cl)) {
      pushUnique('production_graph_compile');
    } else if (/(?:\brender\b|produce video|start render|generate.*final video|export master|approved production plan)/i.test(cl) && !/(?:shorts|reels|tiktok|linkedin|instagram|pinterest|snapchat|\bx\b)/i.test(cl)) {
      pushUnique('render_execute');
    } else if (/(?:render status|job progress|why did render fail|qa report)/i.test(cl)) {
      pushUnique('render_status');
    } else if (/(?:timeline|clip|keyframe|warmer|transition duration|fade in|fade out|captions?|subtitle|music volume|preview)/i.test(cl)) {
      pushUnique('timeline_edit');
    } else if (/(?:youtube shorts|shorts version|reels|tiktok|instagram|linkedin|facebook|pinterest|snapchat|9:16|1:1|16:9|platform export|export|versions)/i.test(cl)) {
      pushUnique('social_export');
    } else if (/(?:status|where are we|next step|overview|summary|project state)/i.test(cl)) {
      pushUnique('project_overview');
    }
  }

  if (detected.length === 0) {
    if (prompt.length < 4) {
      detected.push('clarify_missing_input');
    } else {
      detected.push('script_generate');
    }
  }

  const wordMatch = lower.match(/(\d[\d,]*)\s*(?:-|\s)?words?/i);
  const wordCountTarget = wordMatch ? Number.parseInt(wordMatch[1].replace(/,/g, ''), 10) : null;

  let durationSecTarget: number | null = null;
  const secMatch = lower.match(/(\d+)\s*(?:s|sec|secs|second|seconds)\b/i);
  const minMatch = lower.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/i);
  if (secMatch) durationSecTarget = Number.parseInt(secMatch[1], 10);
  else if (minMatch) durationSecTarget = Number.parseInt(minMatch[1], 10) * 60;

  let platformTarget: string | null = null;
  let aspectRatioTarget: string | null = null;
  if (/youtube\s+shorts|shorts\s+version/i.test(lower)) { platformTarget = 'youtube_shorts'; aspectRatioTarget = '9:16'; }
  else if (/tiktok/i.test(lower)) { platformTarget = 'tiktok'; aspectRatioTarget = '9:16'; }
  else if (/instagram|reels/i.test(lower)) { platformTarget = 'instagram_reels'; aspectRatioTarget = '9:16'; }
  else if (/linkedin/i.test(lower)) { platformTarget = 'linkedin'; aspectRatioTarget = '16:9'; }
  else if (/pinterest/i.test(lower)) { platformTarget = 'pinterest'; aspectRatioTarget = '9:16'; }
  else if (/snapchat/i.test(lower)) { platformTarget = 'snapchat'; aspectRatioTarget = '9:16'; }
  else if (/facebook/i.test(lower)) { platformTarget = 'facebook'; aspectRatioTarget = '1:1'; }
  else if (/youtube/i.test(lower)) { platformTarget = 'youtube'; aspectRatioTarget = '16:9'; }
  else if (/\bx\b|twitter/i.test(lower)) { platformTarget = 'x'; aspectRatioTarget = '16:9'; }
  if (!aspectRatioTarget) {
    if (/9:16/.test(lower)) aspectRatioTarget = '9:16';
    else if (/16:9/.test(lower)) aspectRatioTarget = '16:9';
    else if (/1:1/.test(lower)) aspectRatioTarget = '1:1';
  }

  const nicheMatch = prompt.match(/(?:in|for|about)\s+(?:my\s+)?([a-zA-Z0-9\s&-]{3,48})(?:\s+niche|\s+industry)?$/i);
  const nicheHint = nicheMatch ? nicheMatch[1].trim() : null;
  const topicHint = prompt.length >= 6 ? prompt.slice(0, 140) : null;

  let scriptEditOperation: string | null = null;
  if (/hook/i.test(lower)) scriptEditOperation = 'improve_hook';
  else if (/shorten|reduce/i.test(lower)) scriptEditOperation = 'shorten';
  else if (/expand|longer/i.test(lower)) scriptEditOperation = 'expand';
  else if (/rewrite/i.test(lower)) scriptEditOperation = 'rewrite_section';

  return {
    intents: detected,
    wordCountTarget,
    durationSecTarget,
    platformTarget,
    aspectRatioTarget,
    topicHint,
    nicheHint,
    scriptEditOperation,
  };
}

export async function runCreateModeOrchestratorTx(
  tx: TxClient,
  params: {
    userId: string;
    userEmail: string;
    conversationId?: string | null;
    projectId?: string | null;
    prompt: string;
    attachments?: string[];
    attachmentRoles?: Record<string, string>;
    attachmentRightsConfirmed?: Record<string, boolean>;
    preGeneratedScript?: {
      prepared: PreparedScriptGeneration;
      externalOutput: ExternalScriptWriterOutput;
    } | null;
    preComputedResearch?: {
      prep: PreparedResearchRun;
      ext: ExternalResearchExecutionResult;
    } | null;
    preGeneratedStoryboard?: {
      storyboardId: string;
      revisionId: string;
      planRevisionId: string;
      planHash: string;
      hierarchy: any;
      qaReport?: any;
      generationSource?: string;
      source?: string;
    } | null;
    preFetchedVoiceCatalog?: {
      configured: boolean;
      voices: any[];
      message?: string;
    } | null;
    selectionContext?: Record<string, unknown>;
    aspectRatio?: string;
    autoExecuteSafeActions?: boolean;
  },
): Promise<{
  runId: string;
  content: string;
  context: ResolvedCreateContext;
  intents: CreateIntentType[];
  clarifyingQuestions: string[];
  proposedActions: CreateProposedAction[];
  suggestedActions: string[];
  executedResults: Record<string, any>;
  agentTraces: Array<{ agentName: AgentName; executionId: string; status: string }>;
  structuredParts: Record<string, unknown>;
}> {
  const runId = uid('orun');
  const controller = new AbortController();
  activeAbortControllers.set(runId, controller);

  try {
    const unconfirmedRightsAssets: Array<{
      assetId: string;
      name: string;
      kind: string;
      category: string;
    }> = [];

    // Register any attached assets from Composer into project asset metadata without auto-forging rights confirmation
    if (params.attachments && params.attachments.length > 0) {
      for (const assetId of params.attachments) {
        const asset = await tx.get<any>(`SELECT id, kind, original_name FROM project_assets WHERE id = ? AND user_id = ?`, [assetId, params.userId]);
        if (asset) {
          const cat = asset.kind === 'reference_video' || asset.kind === 'broll'
            ? 'videos'
            : asset.kind === 'voiceover'
              ? 'voiceovers'
              : asset.kind === 'reference_image'
                ? 'images'
                : 'other';
          const rightsConfirmed = Boolean(params.attachmentRightsConfirmed?.[asset.id]);
          if (!rightsConfirmed) {
            unconfirmedRightsAssets.push({
              assetId: asset.id,
              name: String(asset.original_name || asset.id),
              kind: String(asset.kind || 'other'),
              category: cat,
            });
          }
          await upsertAssetMetadataTx(tx, {
            userId: params.userId,
            assetId: asset.id,
            category: cat,
            displayName: asset.original_name,
            rightsConfirmed,
          }).catch(() => {});
        }
      }
    }

    let context = await resolveCreateContextTx(tx, params.userId, params.projectId);
    const analysis = await executeBoundedAgentTx({
      tx,
      userId: params.userId,
      projectId: context.project?.id ?? params.projectId ?? null,
      conversationId: params.conversationId ?? null,
      orchestratorRunId: runId,
      agentName: 'IntentAnalyst',
      input: { prompt: params.prompt, projectId: context.project?.id ?? null, hasSelection: Boolean(params.selectionContext) },
      executor: async () => ({
        output: classifyCreatePrompt(params.prompt) as unknown as Record<string, unknown>,
        tokensUsed: Math.max(25, Math.ceil(params.prompt.length / 4)),
        modelId: 'deterministic-intent-v1',
      }),
    });

    const parsed = analysis.output as unknown as ReturnType<typeof classifyCreatePrompt>;
    const agentTraces: Array<{ agentName: AgentName; executionId: string; status: string }> = [
      { agentName: 'IntentAnalyst', executionId: analysis.executionId, status: analysis.status },
    ];

    const clarifyingQuestions: string[] = [];
    const proposedActions: CreateProposedAction[] = [];
    const suggestedActions: string[] = [];
    const executedResults: Record<string, any> = {};
    const lines: string[] = [];

    const pid = context.project?.id ?? '';
    const lang = context.project?.language || 'en';
    const expectedWpm = wpmForLang(lang);

    lines.push(
      context.project
        ? `**Create Mode · Project "${context.project.name}"** (Stage: \`${context.currentStage}\`)`
        : '**Create Mode · Ready to Produce**',
    );
    if (params.attachments && params.attachments.length > 0) {
      executedResults.attachedCount = params.attachments.length;
      lines.push(`- **Attachments Linked:** ${params.attachments.length} file(s) registered in project assets.`);
    }

    for (const intent of parsed.intents) {
      if (intent === 'research_topics') {
        const niche = parsed.nicheHint || context.brandProfile?.niche || context.activeCampaign?.niche || '';
        const countMatch = params.prompt.match(/(\d+)\s+(?:trending|topics|ideas)/i);
        const requestedCount = countMatch ? Math.min(25, Math.max(3, Number.parseInt(countMatch[1], 10))) : 10;
        if (!niche && params.prompt.trim().toLowerCase() === 'find trending topics') {
          clarifyingQuestions.push('Which topic area or niche would you like me to research?');
        }
        const researchNiche = niche || parsed.topicHint || 'general creator education';
        const researchPlatform = parsed.platformTarget || context.activeCampaign?.primary_platform || 'youtube';
        let executedResearch = false;
        if (params.autoExecuteSafeActions) {
          const researchOut = await runEvidenceBackedResearchTx(tx, {
            userId: params.userId,
            projectId: pid || null,
            query: params.prompt,
            niche: researchNiche,
            requestedCount,
            platform: researchPlatform,
            enableNetworkSignals: false,
            preComputed: params.preComputedResearch ?? undefined,
          }).catch(() => null);
          if (researchOut && Array.isArray(researchOut.ideas)) {
            executedResearch = true;
            executedResults.research = {
              runId: researchOut.researchRunId,
              count: researchOut.ideas.length,
              ideas: researchOut.ideas.slice(0, 10).map((idea: any) => ({
                id: idea.id,
                title: idea.title,
                angle: idea.original_angle || '',
                score: Number(idea.scores?.overall ?? 0),
                evidenceSource: idea.scores?.rationale || 'Public signals + brand gap synthesis',
                status: idea.status,
              })),
            };
            lines.push(`- **Research Executed (${researchOut.ideas.length} ranked ideas):** Top pick is **${researchOut.ideas[0]?.title || 'Ready'}** (evidence-backed ranking).`);
          }
        }
        proposedActions.push({
          id: uid('act'),
          intent,
          title: executedResearch
            ? `Re-run or refine research (${requestedCount} ideas)`
            : `Run bounded trend & gap research (${requestedCount} ideas)`,
          description: niche
            ? `Consult public topic signals for "${niche}" with evidence logs, duplicate checks, and multi-agent scoring.`
            : `Run multi-agent topic discovery from your prompt with transparent evidence & source dates.`,
          endpoint: '/api/create/research/run',
          method: 'POST',
          payload: {
            projectId: pid || null,
            query: params.prompt,
            niche: researchNiche,
            requestedCount,
            platform: researchPlatform,
          },
          requiresConfirmation: false,
          estimatedCreditCost: 0,
          willChange: ['Create a new research run record', `Store up to ${requestedCount} ranked topic ideas with evidence references`],
          willRemainUnchanged: ['Existing scripts', 'Approved production plans', 'Brand profile revisions'],
          requiresApprovalAfter: false,
          status: executedResearch ? 'executed' : 'ready',
        });
        if (!executedResearch) {
          lines.push(`- **Research:** Ready to run bounded research (${requestedCount} topics${niche ? ` in "${niche}"` : ''}) with transparent source evidence and no fabricated analytics.`);
        }
        suggestedActions.push('Write a script for the top idea', 'Review campaign brief');
      } else if (intent === 'idea_select') {
        const latestIdeas = pid
          ? await tx.all<any>(
              `SELECT id, title, status, scores_json, created_at FROM cm_research_ideas WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY created_at DESC LIMIT 15`,
              [params.userId, pid],
            )
          : await tx.all<any>(
              `SELECT id, title, status, scores_json, created_at FROM cm_research_ideas WHERE user_id = ? ORDER BY created_at DESC LIMIT 15`,
              [params.userId],
            );
        const parseScore = (row: any) => {
          const parsedObj =
            typeof row.scores_json === 'string'
              ? (() => { try { return JSON.parse(row.scores_json); } catch { return {}; } })()
              : (row.scores_json ?? {});
          return { parsedObj, overall: Number(parsedObj?.overall ?? 0) };
        };
        const sortedIdeas = [...latestIdeas].sort((a, b) => parseScore(b).overall - parseScore(a).overall);
        const targetIdea = sortedIdeas[0];
        if (!targetIdea) {
          clarifyingQuestions.push('No researched ideas exist yet. Tell me a niche or ask to research topics first.');
        } else {
          const { overall } = parseScore(targetIdea);
          let executedSelect = false;
          if (params.autoExecuteSafeActions) {
            await tx.run(
              `UPDATE cm_research_ideas SET status = 'SELECTED', updated_at = ? WHERE id = ? AND user_id = ?`,
              [now(), targetIdea.id, params.userId],
            );
            executedSelect = true;
            context = await resolveCreateContextTx(tx, params.userId, pid);
            executedResults.selectedIdea = { id: targetIdea.id, title: targetIdea.title, score: overall };
          }
          proposedActions.push({
            id: uid('act'),
            intent,
            title: executedSelect ? `Selected "${targetIdea.title}"` : `Select idea "${targetIdea.title}"`,
            description: 'Marks this idea as active campaign selection for brief and script generation.',
            endpoint: `/api/create/ideas/${targetIdea.id}`,
            method: 'PATCH',
            payload: { status: 'SELECTED', projectId: pid || null },
            requiresConfirmation: false,
            estimatedCreditCost: 0,
            willChange: [`Mark "${targetIdea.title}" as SELECTED`],
            willRemainUnchanged: ['Other saved research ideas'],
            requiresApprovalAfter: false,
            status: executedSelect ? 'executed' : 'ready',
          });
          lines.push(
            executedSelect
              ? `- **Idea Selected:** Marked **"${targetIdea.title}"** (score ${overall.toFixed(2)}) as \`SELECTED\`.`
              : `- **Idea Selection:** Ready to select **"${targetIdea.title}"** (score ${overall.toFixed(2)}).`,
          );
        }
      } else if (intent === 'brand_intelligence') {
        proposedActions.push({
          id: uid('act'),
          intent,
          title: 'Update or inspect Brand Intelligence profile',
          description: context.brandProfile
            ? `Review "${context.brandProfile.name}" (v1+ revisions & verified evidence fields).`
            : 'Create a structured Brand Intelligence profile from your niche, documents, media, or website URL.',
          endpoint: '/api/create/brand-profiles',
          method: 'POST',
          payload: { name: context.project?.name || 'Primary Brand', niche: parsed.nicheHint || '' },
          requiresConfirmation: false,
          estimatedCreditCost: 0,
          willChange: ['Create or revise permanent Brand Profile draft'],
          willRemainUnchanged: ['Historical approved campaigns stay locked to their prior brand revision'],
          requiresApprovalAfter: true,
        });
        lines.push(`- **Brand Intelligence:** ${context.brandProfile ? `Loaded profile "${context.brandProfile.name}" (${context.brandProfile.status}).` : 'No brand profile yet — you can upload docs, logos, URLs, or set a niche without blocking other tasks.'}`);
        suggestedActions.push('Inspect brand profile in chat');
      } else if (intent === 'campaign_brief') {
        proposedActions.push({
          id: uid('act'),
          intent,
          title: 'Create Campaign & Video Brief',
          description: 'Capture audience, platform target, aspect ratio, writing direction, and target duration.',
          endpoint: '/api/create/campaigns',
          method: 'POST',
          payload: {
            projectId: pid || null,
            title: parsed.topicHint || 'New Video Campaign',
            primaryPlatform: parsed.platformTarget || 'youtube_shorts',
            aspectRatio: parsed.aspectRatioTarget || params.aspectRatio || context.project?.aspect_ratio || '9:16',
          },
          requiresConfirmation: false,
          estimatedCreditCost: 0,
          willChange: ['Create Campaign Brief linked to project'],
          willRemainUnchanged: ['Brand Profile and approved scripts'],
          requiresApprovalAfter: false,
        });
        lines.push('- **Campaign Brief:** Ready to save campaign objectives, platform target, and target duration.');
      } else if (intent === 'writing_style') {
        proposedActions.push({
          id: uid('act'),
          intent,
          title: 'Analyze or select Writing Style Profile',
          description: 'Do you have a script or narration whose writing style you like? You can paste, upload, or pick a curated style without copying copyrighted wording.',
          endpoint: '/api/create/writing-styles',
          method: 'POST',
          payload: { name: 'Custom Hybrid Style', customDirection: params.prompt },
          requiresConfirmation: false,
          estimatedCreditCost: 0,
          willChange: ['Save reusable Writing Style Profile'],
          willRemainUnchanged: ['Existing scripts unless you regenerate'],
          requiresApprovalAfter: false,
        });
        lines.push('- **Writing Style:** Do you have a script or narration whose writing style you like? You can also choose recommended styles or enter custom direction.');
        suggestedActions.push('Draft script in chat', 'Choose recommended writing style');
      } else if (intent === 'script_generate') {
        const targetWords = parsed.wordCountTarget ?? (parsed.durationSecTarget ? Math.round((parsed.durationSecTarget / 60) * expectedWpm) : 140);
        const estSec = parsed.durationSecTarget ?? Math.max(15, Math.round((targetWords / expectedWpm) * 60));
        let scriptDrafted = false;
        if (params.autoExecuteSafeActions && pid) {
          const genOut = await generateStructuredScriptTx(tx, {
            userId: params.userId,
            projectId: pid,
            topic: params.prompt,
            targetWordCount: targetWords,
            targetDurationSec: estSec,
            language: lang,
            preComputedOutput: params.preGeneratedScript?.externalOutput,
          }).catch(() => null);
          if (genOut && !('blocked' in genOut && genOut.blocked)) {
            scriptDrafted = true;
            const g: any = genOut;
            context = await resolveCreateContextTx(tx, params.userId, pid);
            const scriptIdResolved = g.scriptId || g.script?.id || context.latestScript?.id;
            const revIdResolved = g.revisionId || g.revision?.id || context.latestScriptRevision?.id;
            const revNumResolved = g.revisionNumber ?? g.revision?.revision_number ?? 1;
            const actualCountResolved = g.actualWords ?? g.script?.actual_count ?? context.latestScript?.actual_count ?? 0;
            const targetCountResolved = g.calibration?.targetWordCount ?? g.script?.target_count ?? targetWords;
            const qaStatusResolved = g.qaReport?.overallStatus ?? g.qa?.status ?? 'passed';
            const contentHashResolved = g.contentHash || g.revision?.content_hash || context.latestScriptRevision?.content_hash;
            executedResults.script = {
              scriptId: scriptIdResolved,
              title: g.title || g.script?.title || 'Draft Script',
              revisionId: revIdResolved,
              revisionNumber: revNumResolved,
              actualCount: actualCountResolved,
              targetCount: targetCountResolved,
              qaStatus: qaStatusResolved,
              qaWarnings: g.qaReport?.checks?.filter((c: any) => c.status !== 'PASS') ?? g.qa?.warnings ?? [],
              approved: false,
              segments: Array.isArray(g.segments) ? g.segments.slice(0, 6) : [],
            };
            proposedActions.push({
              id: uid('act'),
              intent: 'script_approve',
              title: `Approve Script Revision #${revNumResolved} (${actualCountResolved}w)`,
              description: 'Locks content SHA-256 hash so voiceover and production graph compilation can proceed.',
              endpoint: `/api/create/scripts/${scriptIdResolved}/approve`,
              method: 'POST',
              payload: {
                revisionId: revIdResolved,
                contentHash: contentHashResolved,
              },
              requiresConfirmation: true,
              estimatedCreditCost: 0,
              willChange: ['Mark script revision approved and compute immutable revision hash'],
              willRemainUnchanged: ['Draft history preserved'],
              requiresApprovalAfter: false,
              status: 'ready',
            });
            lines.push(`- **Script Generated (${executedResults.script.actualCount}w · Rev #${executedResults.script.revisionNumber}):** Structured narration script & QA check completed inline. Click Approve below or refine with an editing instruction.`);
          } else if (genOut && 'blocked' in genOut && genOut.blocked) {
            lines.push(`- **Script Generator Blocked:** ${(genOut as any).reason}`);
          }
        }
        if (!scriptDrafted) {
          proposedActions.push({
            id: uid('act'),
            intent,
            title: `Generate structured script (~${targetWords} words / ~${estSec}s)`,
            description: context.latestScript
              ? `Create a new script revision (~${targetWords} words) calibrated to ${expectedWpm} WPM.`
              : `Draft a multi-segment narration script (${targetWords} words @ ${expectedWpm} WPM) with separate QA validation.`,
            endpoint: '/api/create/scripts/generate',
            method: 'POST',
            payload: {
              projectId: pid || null,
              prompt: params.prompt,
              targetWordCount: targetWords,
              targetDurationSec: estSec,
              language: lang,
            },
            requiresConfirmation: true,
            estimatedCreditCost: 0,
            willChange: ['Create new structured Script & Revision v+1 with segment breakdown and QA report'],
            willRemainUnchanged: ['Prior approved script revisions and approved voiceovers remain archived and reversible'],
            requiresApprovalAfter: true,
          });
          lines.push(`- **Script Generation:** Calibrated target ~${targetWords} words (~${estSec}s at ${expectedWpm} WPM). Actual audio length will be measured after voice synthesis.`);
        }
        suggestedActions.push('Approve script revision', 'Create a storyboard');
      } else if (intent === 'script_approve') {
        if (!context.latestScript || !context.latestScriptRevision) {
          clarifyingQuestions.push('There is no draft script to approve yet. Tell me what script topic to write first.');
        } else if (context.latestScriptRevision.is_approved) {
          lines.push(`- **Script Already Approved:** Revision #${context.latestScriptRevision.revision_number} (${context.latestScriptRevision.content_hash.slice(0, 12)}...) is already hash-approved.`);
        } else {
          proposedActions.push({
            id: uid('act'),
            intent: 'script_approve',
            title: `Approve Script Revision #${context.latestScriptRevision.revision_number}`,
            description: `Approve SHA-256 hash (${context.latestScriptRevision.content_hash.slice(0, 12)}...) for "${context.latestScript.title}".`,
            endpoint: `/api/create/scripts/${context.latestScript.id}/approve`,
            method: 'POST',
            payload: {
              revisionId: context.latestScriptRevision.id,
              contentHash: context.latestScriptRevision.content_hash,
            },
            requiresConfirmation: true,
            estimatedCreditCost: 0,
            willChange: ['Lock approved script revision hash'],
            willRemainUnchanged: ['Editable drafts create new revisions later cleanly'],
            requiresApprovalAfter: false,
          });
          lines.push(`- **Script Approval:** Ready to approve Revision #${context.latestScriptRevision.revision_number} right here in chat.`);
        }
      } else if (intent === 'script_edit') {
        if (!context.latestScript) {
          clarifyingQuestions.push('There is no active script in this project yet. Would you like to paste your script or generate one first?');
        } else {
          proposedActions.push({
            id: uid('act'),
            intent,
            title: `Propose script edit (${parsed.scriptEditOperation || 'editorial revision'})`,
            description: `Target "${context.latestScript.title}" as a non-destructive new revision preserving word/duration metrics.`,
            endpoint: `/api/create/scripts/${context.latestScript.id}/composer-edit`,
            method: 'POST',
            payload: { instruction: params.prompt, operation: parsed.scriptEditOperation || 'editorial_patch' },
            requiresConfirmation: true,
            estimatedCreditCost: 0,
            willChange: [`New revision on script "${context.latestScript.title}"`, 'Re-run Script QA checks'],
            willRemainUnchanged: ['Locked paragraphs and historical approved revisions remain preserved'],
            requiresApprovalAfter: true,
          });
          lines.push(`- **Script Edit Proposal:** Prepared a targeted revision on "${context.latestScript.title}" (${context.latestScript.actual_count} words) with preview before applying.`);
        }
        suggestedActions.push('Preview proposed script diff', 'Approve script revision in chat');
      } else if (intent === 'voiceover_generate') {
        if (!context.latestScriptRevision?.is_approved) {
          lines.push('- **Voiceover (Gated):** Final production voiceovers require an explicitly approved script revision hash. Approve your script revision right here in chat, or audition voice previews first.');
          suggestedActions.push('Approve script revision in chat', 'Audition ElevenLabs voices');
        } else {
          proposedActions.push({
            id: uid('act'),
            intent,
            title: 'Configure & synthesize ElevenLabs Voiceover',
            description: `Generate aligned speech for approved script rev #${context.latestScriptRevision.revision_number} (${context.latestScriptRevision.content_hash.slice(0, 12)}...).`,
            endpoint: '/api/create/voiceover/sessions',
            method: 'POST',
            payload: {
              projectId: pid,
              scriptId: context.latestScript?.id,
              scriptRevisionId: context.latestScriptRevision.id,
            },
            requiresConfirmation: true,
            estimatedCreditCost: 1,
            willChange: ['Create Voiceover Session bound to approved script hash'],
            willRemainUnchanged: ['Approved script text and hash'],
            requiresApprovalAfter: true,
          });
          lines.push(`- **Voiceover Ready:** Approved script revision #${context.latestScriptRevision.revision_number} is verified. Ready to configure voice delivery & generate speech.`);
        }
      } else if (intent === 'visual_reference') {
        proposedActions.push({
          id: uid('act'),
          intent,
          title: context.visualStyle ? 'Inspect or refine Visual Style Profile' : 'Analyze Visual Reference & Style Profile',
          description:
            'Extract color, camera, lighting, typography, and motion rules into an editable, versioned Visual Style Profile (Faithful / Enhanced Cinematic / Original FRAMORA).',
          endpoint: '/api/create/visual-styles',
          method: 'POST',
          payload: {
            projectId: pid || null,
            name: `${context.project?.name || 'Project'} Visual Direction`,
            applicationMode: 'enhanced_cinematic',
            rightsConfirmed: Boolean(params.attachmentRightsConfirmed && Object.values(params.attachmentRightsConfirmed).some(Boolean)),
          },
          requiresConfirmation: false,
          estimatedCreditCost: 0,
          willChange: ['Analyze authorized reference media outside DB TX and create versioned Visual Style Profile'],
          willRemainUnchanged: ['Third-party footage pixels are never copied; prior approved production plans stay locked'],
          requiresApprovalAfter: true,
        });
        lines.push(
          context.visualStyle
            ? `- **Visual Reference Intelligence:** "${context.visualStyle.name}" (${context.visualStyle.is_approved ? 'Approved' : 'Draft'}) is loaded below for editing, RE bridging, QA inspection, or hash approval.`
            : '- **Visual Reference Intelligence:** Attach reference video/image/audio or bridge a Reverse Engineering style profile inside the Visual Style Studio card below (explicit rights confirmation required).',
        );
        suggestedActions.push('Approve Visual Style Profile', 'Import RE Style Profile', 'Open 12-Category Asset Library');
      } else if (intent === 'asset_library') {
        proposedActions.push({
          id: uid('act'),
          intent,
          title: 'Manage 12-Category Asset & Canonical Character Library',
          description: 'Upload, categorize, verify SHA-256 checksums, replace cleanly, and audit canonical Character Sheet continuity in chat.',
          endpoint: `/api/create/assets?projectId=${pid}`,
          method: 'GET',
          payload: { projectId: pid },
          requiresConfirmation: false,
          estimatedCreditCost: 0,
          willChange: ['Inspect/manage 12-category assets and versioned character sheets'],
          willRemainUnchanged: ['Existing approved production renders remain pinned to approved character revisions'],
          requiresApprovalAfter: true,
        });
        lines.push('- **Asset & Character Library:** Interactive 12-category asset browser, checksum/rights verifier, and canonical Character Sheet continuity auditor opened below.');
        suggestedActions.push('Verify asset checksums', 'Create canonical Character Sheet', 'Generate Storyboard');
      } else if (intent === 'storyboard_generate' || intent === 'storyboard_edit') {
        let storyboardGenerated = false;
        if (intent === 'storyboard_generate' && params.autoExecuteSafeActions && pid) {
          const sbOut = params.preGeneratedStoryboard
            ? params.preGeneratedStoryboard
            : await generateStoryboardTx(tx, {
                userId: params.userId,
                projectId: pid,
                scriptRevisionId: context.latestScriptRevision?.id ?? null,
              }).catch(() => null);
          if (sbOut) {
            storyboardGenerated = true;
            context = await resolveCreateContextTx(tx, params.userId, pid);
            const flatScenes = Array.isArray(sbOut.hierarchy?.sequences)
              ? sbOut.hierarchy.sequences.flatMap((sq: any) => sq.scenes ?? [])
              : [];
            executedResults.storyboard = {
              storyboardId: sbOut.storyboardId,
              revisionId: sbOut.revisionId,
              planRevisionId: sbOut.planRevisionId,
              planHash: sbOut.planHash,
              revisionNumber: 1,
              scenesCount: flatScenes.length,
              scenes: flatScenes.slice(0, 6),
              source:
                'generationSource' in sbOut
                  ? sbOut.generationSource
                  : (sbOut as any).source ?? 'deterministic_grounded',
            };
            lines.push(`- **Storyboard Generated (${executedResults.storyboard.scenesCount} scenes · Rev #${executedResults.storyboard.revisionNumber}):** Compiled structured Sequence -> Scene -> Shot breakdown cleanly.`);
            suggestedActions.push('Lock scene 1', 'Compile Production Graph', 'Approve storyboard plan');
          }
        }
        if (intent === 'storyboard_generate' && !storyboardGenerated && !context.latestScript) {
          clarifyingQuestions.push('Which script or concept should this storyboard visualize?');
        }
        proposedActions.push({
          id: uid('act'),
          intent: storyboardGenerated ? 'production_graph_compile' : intent,
          title: storyboardGenerated
            ? 'Compile Production Graph & Prepare Plan Approval'
            : intent === 'storyboard_edit'
              ? 'Propose Storyboard Patch'
              : 'Generate Scene & Shot Storyboard',
          description: storyboardGenerated
            ? 'Compiles deterministic DAG node fingerprints from your new storyboard so you can approve and render.'
            : intent === 'storyboard_edit'
              ? `Create non-destructive storyboard patch while respecting locked scenes.`
              : 'Compile Sequence -> Scene -> Shot hierarchy from script, voiceover timings, visual style, and character refs.',
          endpoint: storyboardGenerated
            ? '/api/create/graphs/compile'
            : intent === 'storyboard_edit' && context.storyboard
              ? `/api/create/storyboards/${context.storyboard.id}/composer-patch`
              : '/api/create/storyboards/generate',
          method: 'POST',
          payload: storyboardGenerated
            ? { projectId: pid }
            : { projectId: pid, instruction: params.prompt, selection: params.selectionContext ?? null },
          requiresConfirmation: true,
          estimatedCreditCost: 0,
          willChange: ['Create new storyboard / production graph revision', 'Respect locked scenes unless explicitly unlocked'],
          willRemainUnchanged: ['Locked storyboard scenes', 'Approved script & audio revisions'],
          requiresApprovalAfter: true,
          status: 'ready',
        });
        if (!storyboardGenerated) {
          lines.push(`- **Storyboard Studio:** ${intent === 'storyboard_edit' ? 'Prepared scene-level patch preview.' : 'Ready to compile structured scenes, shots, camera directions, and transitions.'}`);
        }
      } else if (intent === 'plan_approve') {
        if (!context.storyboard) {
          clarifyingQuestions.push('Generate a storyboard before approving the production plan.');
        } else {
          proposedActions.push({
            id: uid('act'),
            intent: 'plan_approve',
            title: 'Approve Storyboard & Lock Production Revision Hash',
            description: 'Explicitly approves the exact revision hash required for deterministic rendering.',
            endpoint: `/api/create/storyboards/${context.storyboard.id}/approve`,
            method: 'POST',
            payload: { revisionId: context.storyboard.current_revision_id, note: 'Approved from Composer chat' },
            requiresConfirmation: true,
            estimatedCreditCost: 0,
            willChange: ['Approve storyboard & production plan revision hash'],
            willRemainUnchanged: ['Prior approved plans'],
            requiresApprovalAfter: false,
          });
          lines.push('- **Plan Approval:** Ready to approve the exact storyboard & production revision hash.');
        }
      } else if (intent === 'render_execute' || intent === 'production_graph_compile') {
        const readyApproval = context.latestApproval?.approval_status === 'approved';
        const cloudStatus = CLOUD_RENDER_WORKER_CONFIGURED ? 'Cloud worker configured' : RENDERING_UNAVAILABLE_MESSAGE;
        proposedActions.push({
          id: uid('act'),
          intent: readyApproval ? 'render_execute' : 'production_graph_compile',
          title: readyApproval ? 'Run Render Preflight & Dispatch' : 'Compile & Approve Production Plan First',
          description: readyApproval
            ? `Plan revision ${context.latestApproval?.plan_revision_id} is hash-approved. ${cloudStatus}.`
            : 'Deterministic rendering requires compiling the Production Graph and approving the exact plan revision hash first.',
          endpoint: readyApproval ? `/api/projects/${pid}/video/render` : '/api/create/graphs/compile',
          method: 'POST',
          payload: {
            projectId: pid,
            planRevisionId: context.latestApproval?.plan_revision_id,
            planHash: context.latestApproval?.plan_hash,
            contentHash: context.latestApproval?.plan_hash ?? '',
          },
          requiresConfirmation: true,
          estimatedCreditCost: readyApproval ? 10 : 0,
          willChange: [readyApproval ? 'Reserve credits and queue deterministic render job' : 'Compile deterministic Production Graph DAG with node fingerprints'],
          willRemainUnchanged: ['Approved source media and prior renders'],
          requiresApprovalAfter: !readyApproval,
        });
        lines.push(`- **Production Render Gate:** ${readyApproval ? `Exact plan hash verified. (${cloudStatus})` : 'Plan approval hash required before any paid render can start.'}`);
      } else if (intent === 'render_status') {
        lines.push(
          context.latestRenderJob
            ? `- **Latest Render Job:** \`${context.latestRenderJob.id}\` — Status \`${context.latestRenderJob.status}\` (${context.latestRenderJob.progress}%)${context.latestRenderJob.stage ? `: ${context.latestRenderJob.stage}` : ''}.`
            : '- **Render Monitor:** No render jobs submitted for this project yet.',
        );
      } else if (intent === 'timeline_edit') {
        proposedActions.push({
          id: uid('act'),
          intent,
          title: 'Propose Non-Destructive Timeline Edit & Selective Rerender',
          description: `Target active timeline selection (${params.selectionContext ? 'selection attached' : 'project timeline'}) without altering original approved render.`,
          endpoint: context.timeline ? `/api/create/timelines/${context.timeline.id}/composer-patch` : '/api/create/timelines/initialize',
          method: 'POST',
          payload: { projectId: pid, instruction: params.prompt, selection: params.selectionContext ?? null },
          requiresConfirmation: true,
          estimatedCreditCost: 0,
          willChange: ['Create new timeline revision', 'Compute dirty Production Graph nodes only (preserving unaffected cached scenes)'],
          willRemainUnchanged: ['Source uploaded assets', 'Original approved render remains intact'],
          requiresApprovalAfter: false,
        });
        lines.push('- **Timeline Editor:** Prepared a non-destructive edit proposal showing affected clips & dirty graph nodes before applying.');
      } else if (intent === 'social_export') {
        const platform = parsed.platformTarget || 'youtube_shorts';
        const ratio = parsed.aspectRatioTarget || '9:16';
        proposedActions.push({
          id: uid('act'),
          intent,
          title: `Prepare ${platform} (${ratio}) export variant`,
          description: 'Applies smart crop/reframe (never stretched), title safe-zone adjustment, caption repositioning, and mandatory output QA.',
          endpoint: '/api/create/exports',
          method: 'POST',
          payload: { projectId: pid, platform, aspectRatio: ratio },
          requiresConfirmation: true,
          estimatedCreditCost: 0,
          willChange: [`Create ${platform} (${ratio}) export job with checksum and QA check`],
          willRemainUnchanged: ['Master 16:9/original timeline render and approved plan'],
          requiresApprovalAfter: false,
        });
        lines.push(`- **Platform Export (${platform} · ${ratio}):** Ready to build reframed variant with safe zones & private download (publishing remains separate).`);
      } else if (intent === 'project_overview') {
        lines.push(
          `- **Summary:** Brand=${context.brandProfile ? context.brandProfile.status : 'none'}, Ideas=${context.ideasCount}, Script=${context.latestScript ? `${context.latestScript.actual_count}w (${context.latestScriptRevision?.is_approved ? 'approved' : 'draft'})` : 'none'}, Voiceover=${context.latestVoiceover?.status || 'none'}, Storyboard=${context.storyboard?.status || 'none'}, Render=${context.latestRenderJob?.status || 'none'}, Exports=${context.exportsCount}.`,
        );
      } else if (intent === 'clarify_missing_input') {
        clarifyingQuestions.push('Tell me what you want to create or improve (for example: find trending topics, write a script, generate a voiceover, create a storyboard, or export a YouTube Shorts cut).');
      }
    }

    if (clarifyingQuestions.length > 0) {
      lines.push('', `**Need one quick clarification:** ${clarifyingQuestions.join(' ')}`);
    }

    if (suggestedActions.length === 0) {
      suggestedActions.push('Find trending topics', 'Write a script', 'Build campaign brief');
    }

    if (context.pinnedReStyle) {
      lines.push(
        `- **Pinned Video Style (${context.pinnedReStyle.name} · Rev v${context.pinnedReStyle.revisionNumber}):** Script pacing, voiceover alignment, storyboard transitions, and palette will follow \`${context.pinnedReStyle.tempo}\` rules (\`${context.pinnedReStyle.contentHash.slice(0, 8)}\`).`,
      );
    } else if (context.availableReStyles.length > 0) {
      const latestRe = context.availableReStyles[0];
      lines.push(
        `- **Available Saved Style Recipe (${latestRe.name} · v${latestRe.revisionNumber}):** Extracted in Reverse Engineering and immediately ready to apply in Create Mode.`,
      );
    }

    const content = lines.join('\n');

    // Persist orchestrator state for conversation resumption & proposal tracking
    const sessionKey = params.conversationId || `proj_${pid || params.userId}`;
    const existingSession = await tx.get<{ id: string; intent_history_json: any }>(
      `SELECT id, intent_history_json FROM cm_orchestrator_sessions WHERE user_id = ? AND conversation_id = ?`,
      [params.userId, params.conversationId ?? null],
    );
    const historyArr = Array.isArray(existingSession?.intent_history_json)
      ? existingSession.intent_history_json
      : [];
    const nextHistory = [
      ...historyArr.slice(-19),
      { runId, prompt: params.prompt.slice(0, 300), intents: parsed.intents, at: now() },
    ];
    const snapshot = { context, latestRunId: runId };

    if (existingSession) {
      await tx.run(
        `UPDATE cm_orchestrator_sessions
         SET project_id = ?, active_mode = 'create', intent_history_json = ?, active_proposals_json = ?, context_snapshot_json = ?, updated_at = ?
         WHERE id = ?`,
        [
          context.project?.id ?? null,
          JSON.stringify(nextHistory),
          JSON.stringify(proposedActions),
          JSON.stringify(snapshot),
          now(),
          existingSession.id,
        ],
      );
    } else {
      await tx.run(
        `INSERT INTO cm_orchestrator_sessions (id, user_id, conversation_id, project_id, active_mode, intent_history_json, active_proposals_json, context_snapshot_json, updated_at)
         VALUES (?, ?, ?, ?, 'create', ?, ?, ?, ?)`,
        [
          uid('orch'),
          params.userId,
          params.conversationId ?? null,
          context.project?.id ?? null,
          JSON.stringify(nextHistory),
          JSON.stringify(proposedActions),
          JSON.stringify(snapshot),
          now(),
        ],
      );
    }

    if (params.conversationId) {
      await tx.run(
        `UPDATE conversations SET active_composer_mode = 'create', active_project_stage = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
        [context.currentStage, now(), params.conversationId, params.userId],
      );
    }

    let brandDetailPayload: {
      profile: any | null;
      revisions: any[];
      sources: any[];
      diff: ReturnType<typeof computeBrandRevisionDiff>;
      suggestedNiches: string[];
    } | null = null;
    if (parsed.intents.includes('brand_intelligence')) {
      if (context.brandProfile?.id) {
        const bpFull = await tx.get<any>(
          `SELECT * FROM cm_brand_profiles WHERE id = ? AND user_id = ?`,
          [context.brandProfile.id, params.userId],
        );
        const bpRevs = await tx.all<any>(
          `SELECT * FROM cm_brand_profile_revisions WHERE brand_profile_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 15`,
          [context.brandProfile.id, params.userId],
        );
        const bpSources = await tx.all<any>(
          `SELECT * FROM cm_brand_sources WHERE brand_profile_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 25`,
          [context.brandProfile.id, params.userId],
        );
        const diff = bpRevs.length >= 2 ? computeBrandRevisionDiff(bpRevs[1], bpRevs[0]) : [];
        brandDetailPayload = {
          profile: bpFull ?? context.brandProfile,
          revisions: bpRevs,
          sources: bpSources,
          diff,
          suggestedNiches: [...SUGGESTED_NICHES],
        };
      } else {
        brandDetailPayload = {
          profile: null,
          revisions: [],
          sources: [],
          diff: [],
          suggestedNiches: [...SUGGESTED_NICHES],
        };
      }
    }

    let researchDetailPayload: { runs: any[]; ideas: any[] } | null = null;
    if (parsed.intents.includes('research_topics') || parsed.intents.includes('idea_select')) {
      const runsRows = await tx.all<any>(
        `SELECT * FROM cm_research_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 5`,
        [params.userId],
      );
      const ideasRows = await tx.all<any>(
        `SELECT * FROM cm_research_ideas WHERE user_id = ? ORDER BY updated_at DESC LIMIT 25`,
        [params.userId],
      );
      researchDetailPayload = { runs: runsRows, ideas: ideasRows };
    }

    let campaignDetailPayload: { campaigns: any[]; selectedIdea: any | null } | null = null;
    if (parsed.intents.includes('campaign_brief')) {
      const campRows = pid
        ? await tx.all<any>(
            `SELECT * FROM cm_campaigns WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC LIMIT 15`,
            [params.userId, pid],
          )
        : await tx.all<any>(
            `SELECT * FROM cm_campaigns WHERE user_id = ? ORDER BY updated_at DESC LIMIT 15`,
            [params.userId],
          );
      const selIdeaRow = await tx.get<any>(
        `SELECT id, title, status FROM cm_research_ideas WHERE user_id = ? AND status = 'SELECTED' ORDER BY updated_at DESC LIMIT 1`,
        [params.userId],
      );
      campaignDetailPayload = { campaigns: campRows, selectedIdea: selIdeaRow ?? null };
    }

    let writingStyleDetailPayload: {
      catalog: any[];
      durationPresets: any[];
      profiles: any[];
      calibration: ReturnType<typeof calibrateScriptLength> & { measuredAudioSec: number | null };
    } | null = null;
    if (
      parsed.intents.includes('writing_style') ||
      parsed.intents.includes('script_generate') ||
      parsed.intents.includes('script_edit')
    ) {
      const wsRows = await tx.all<any>(
        `SELECT * FROM cm_writing_style_profiles WHERE user_id = ? ORDER BY updated_at DESC LIMIT 15`,
        [params.userId],
      );
      const targetDur = parsed.durationSecTarget ?? (context.latestScriptRevision?.target_duration_sec || 60);
      const targetWords = parsed.wordCountTarget ?? undefined;
      const cal = calibrateScriptLength({
        language: lang,
        targetDurationSec: targetWords ? undefined : targetDur,
        targetWordCount: targetWords,
      });
      writingStyleDetailPayload = {
        catalog: [...WRITING_STYLE_CATALOG],
        durationPresets: [...DURATION_PRESETS],
        profiles: wsRows,
        calibration: {
          ...cal,
          measuredAudioSec:
            context.latestVoiceover?.measured_duration_sec != null
              ? Number(context.latestVoiceover.measured_duration_sec)
              : null,
        },
      };
    }

    let scriptDetailPayload: {
      script: any | null;
      revisions: any[];
      diff: ReturnType<typeof computeScriptRevisionDiff>;
      measuredAudioSec: number | null;
      storyboardInvalidated: boolean;
    } | null = null;
    if (
      parsed.intents.includes('script_generate') ||
      parsed.intents.includes('script_edit') ||
      parsed.intents.includes('script_approve') ||
      (context.latestScript && parsed.intents.includes('writing_style'))
    ) {
      if (context.latestScript?.id) {
        const scrRow = await tx.get<any>(
          `SELECT * FROM scripts WHERE id = ? AND user_id = ?`,
          [context.latestScript.id, params.userId],
        );
        const scrRevs = await tx.all<any>(
          `SELECT * FROM cm_script_revisions WHERE script_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 15`,
          [context.latestScript.id, params.userId],
        );
        const diff = scrRevs.length >= 2 ? computeScriptRevisionDiff(scrRevs[1], scrRevs[0]) : [];
        scriptDetailPayload = {
          script: scrRow ?? context.latestScript,
          revisions: scrRevs,
          diff,
          measuredAudioSec:
            context.latestVoiceover?.measured_duration_sec != null
              ? Number(context.latestVoiceover.measured_duration_sec)
              : null,
          storyboardInvalidated: context.storyboard?.status === 'invalidated',
        };
      } else {
        scriptDetailPayload = {
          script: null,
          revisions: [],
          diff: [],
          measuredAudioSec: null,
          storyboardInvalidated: false,
        };
      }
    }

    let voiceoverDetailPayload: {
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
    } | null = null;
    if (
      parsed.intents.includes('voiceover_generate') ||
      parsed.intents.includes('script_approve') ||
      Boolean(context.latestVoiceover)
    ) {
      const voSessions = pid
        ? await tx.all<any>(
            `SELECT * FROM cm_voiceover_sessions WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 10`,
            [pid, params.userId],
          )
        : [];
      const voAssets = pid
        ? await tx.all<any>(
            `SELECT id, original_name, duration, size, created_at
             FROM project_assets
             WHERE project_id = ? AND user_id = ? AND kind = 'voiceover' AND scan_status = 'clean'
             ORDER BY created_at DESC LIMIT 20`,
            [pid, params.userId],
          )
        : [];
      const curScriptSegs = context.latestScriptRevision?.id
        ? await tx.get<any>(`SELECT segments_json, actual_word_count FROM cm_script_revisions WHERE id = ?`, [context.latestScriptRevision.id])
        : null;
      const segArr =
        curScriptSegs?.segments_json
          ? (typeof curScriptSegs.segments_json === 'string'
              ? (() => { try { return JSON.parse(curScriptSegs.segments_json); } catch { return []; } })()
              : curScriptSegs.segments_json)
          : [];
      const sampleText = String(segArr?.[0]?.text || 'Testing natural spoken cadence and pronunciation clarity.').slice(0, 240);
      const elevenStatus = params.preFetchedVoiceCatalog ?? {
        configured: Boolean(process.env.ELEVENLABS_API_KEY),
        voices: [],
        message: process.env.ELEVENLABS_API_KEY
          ? 'Open the Voiceover Studio catalog refresh to fetch live voices.'
          : 'ELEVENLABS_API_KEY is not configured. Upload a verified recording or configure ElevenLabs credentials.',
      };

      voiceoverDetailPayload = {
        configured: elevenStatus.configured,
        message: elevenStatus.message,
        models: Object.values(ELEVENLABS_MODEL_CAPABILITIES),
        voices: elevenStatus.voices.slice(0, 40),
        sessions: voSessions,
        uploadedAssets: voAssets,
        scriptApproved: Boolean(context.latestScriptRevision?.is_approved),
        activeScriptId: context.latestScript?.id ? String(context.latestScript.id) : null,
        activeScriptRevisionId: context.latestScriptRevision?.id ? String(context.latestScriptRevision.id) : null,
        activeScriptTitle: context.latestScript?.title ? String(context.latestScript.title) : null,
        activeScriptSampleText: sampleText,
        activeScriptWordCount: Number(curScriptSegs?.actual_word_count ?? context.latestScript?.actual_count ?? 140),
      };
    }

    let visualDetailPayload: {
      profiles: any[];
      revisionsByProfile: Record<string, any[]>;
      reStyles: any[];
      modes: typeof VISUAL_APPLICATION_MODES;
      copyrightSafeguard: string;
    } | null = null;
    if (
      parsed.intents.includes('visual_reference') ||
      parsed.intents.includes('storyboard_generate') ||
      Boolean(context.visualStyle) ||
      Boolean(context.pinnedReStyle)
    ) {
      const visRows = await tx.all<any>(
        `SELECT * FROM cm_visual_style_profiles WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC LIMIT 12`,
        [params.userId, pid || null],
      );
      const visRevRows = visRows.length > 0
        ? await tx.all<any>(
            `SELECT * FROM cm_visual_style_profile_revisions WHERE user_id = ? AND profile_id IN (${visRows.map(() => '?').join(', ')}) ORDER BY revision_number DESC LIMIT 40`,
            [params.userId, ...visRows.map((v) => v.id)],
          )
        : [];
      const revisionsByProfile: Record<string, any[]> = {};
      for (const rv of visRevRows) {
        const list = revisionsByProfile[rv.profile_id] ?? [];
        list.push(rv);
        revisionsByProfile[rv.profile_id] = list;
      }
      visualDetailPayload = {
        profiles: visRows.map((v) => ({
          ...v,
          is_approved: Boolean(v.is_approved),
          rights_confirmed: Boolean(v.rights_confirmed),
          editAstSummary: visualProfileToEditAst(v),
        })),
        revisionsByProfile,
        reStyles: context.availableReStyles,
        modes: VISUAL_APPLICATION_MODES,
        copyrightSafeguard: COPYRIGHT_SAFEGUARD_NOTICE,
      };
    }

    let assetLibraryDetailPayload: {
      assets: any[];
      categoryCounts: Record<string, number>;
      categories: readonly string[];
      characters: any[];
    } | null = null;
    if (
      parsed.intents.includes('asset_library') ||
      parsed.intents.includes('visual_reference') ||
      parsed.intents.includes('storyboard_generate')
    ) {
      const assetData = await listAssetsWithUsageTx(tx, {
        userId: params.userId,
        projectId: pid || undefined,
        includeArchived: false,
      });
      const charRows = await tx.all<any>(
        `SELECT * FROM cm_characters WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY updated_at DESC LIMIT 20`,
        [params.userId, pid || null],
      );
      const charRevs = charRows.length > 0
        ? await tx.all<any>(
            `SELECT * FROM cm_character_revisions WHERE user_id = ? AND character_id IN (${charRows.map(() => '?').join(', ')}) ORDER BY revision_number DESC LIMIT 40`,
            [params.userId, ...charRows.map((c) => c.id)],
          )
        : [];
      assetLibraryDetailPayload = {
        assets: assetData.assets.slice(0, 40),
        categoryCounts: assetData.categoryCounts,
        categories: ASSET_CATEGORIES,
        characters: charRows.map((c) => ({
          ...c,
          revisions: charRevs.filter((r) => r.character_id === c.id),
        })),
      };
    }

    let storyboardDetailPayload: Parameters<typeof buildServerCreateGenerativeArtifacts>[0]['storyboardDetail'] = null;
    if (
      pid &&
      (parsed.intents.includes('storyboard_generate') ||
        parsed.intents.includes('storyboard_edit') ||
        parsed.intents.includes('production_graph_compile') ||
        parsed.intents.includes('plan_approve') ||
        parsed.intents.includes('render_execute') ||
        Boolean(context.storyboard))
    ) {
      const sbRow = context.storyboard
        ?? (await tx.get<any>(`SELECT * FROM cm_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, params.userId]));
      const sbRevs = sbRow
        ? await tx.all<any>(
            `SELECT * FROM cm_storyboard_revisions WHERE storyboard_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 12`,
            [sbRow.id, params.userId],
          )
        : [];
      const currentRev = sbRevs.find((r) => r.id === sbRow?.current_revision_id) ?? sbRevs[0] ?? null;
      const latestGraphRow = await tx.get<any>(
        `SELECT * FROM cm_production_graphs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
        [pid, params.userId],
      );
      const parseJsonField = <T>(raw: unknown, fb: T): T => {
        if (typeof raw !== 'string') return (raw as T) ?? fb;
        try { return JSON.parse(raw) as T; } catch { return fb; }
      };
      const graphNodes = latestGraphRow ? parseJsonField<any[]>(latestGraphRow.nodes_json, []) : [];
      const planRev = sbRow?.plan_revision_id
        ? await tx.get<any>(`SELECT id, revision_number, content_hash, style_id FROM plan_revisions WHERE id = ? AND owner_user_id = ?`, [sbRow.plan_revision_id, params.userId])
        : null;
      const diffEntries = sbRevs.length >= 2 ? computeStoryboardRevisionDiff(sbRevs[1], sbRevs[0]) : [];
      storyboardDetailPayload = {
        projectId: pid,
        storyboard: sbRow ?? null,
        currentRevision: currentRev
          ? {
              ...currentRev,
              hierarchy: parseJsonField(currentRev.hierarchy_json, null),
              lockedSceneIds: parseJsonField<string[]>(currentRev.locked_scene_ids_json, []),
              approvedSceneIds: parseJsonField<string[]>(currentRev.approved_scene_ids_json, []),
              qaReport: parseJsonField<Record<string, unknown>>(currentRev.qa_report_json, {}),
            }
          : null,
        revisions: sbRevs.map((r) => ({
          id: r.id,
          revision_number: Number(r.revision_number ?? 1),
          edit_source: String(r.edit_source ?? 'initial'),
          change_summary: String(r.change_summary ?? ''),
          approved_at: r.approved_at ?? null,
          created_at: r.created_at ?? null,
        })),
        diffFromPrevious: diffEntries.map((d) => ({
          sceneId: d.sceneId,
          sceneTitle: d.sceneTitle,
          kind: (d.kind === 'added' || d.kind === 'removed' ? d.kind : d.kind === 'modified' ? 'changed' : 'unchanged') as
            | 'added'
            | 'removed'
            | 'changed'
            | 'unchanged',
          summary:
            d.changes && d.changes.length > 0
              ? d.changes.join('; ')
              : d.kind === 'added'
                ? 'Added scene'
                : d.kind === 'removed'
                  ? 'Removed scene'
                  : 'Unchanged',
        })),
        graph: latestGraphRow
          ? {
              id: latestGraphRow.id,
              graphHash: latestGraphRow.graph_hash,
              status: latestGraphRow.status,
              nodes: graphNodes,
              executionOrder: parseJsonField<string[]>(latestGraphRow.execution_order_json, []),
              executionLevels: computeExecutionLevels(graphNodes),
            }
          : null,
        planRevision: planRev ?? null,
        latestApproval: context.latestApproval ?? null,
        hasScript: Boolean(context.latestScriptRevision),
        hasVoiceover: Boolean(context.latestVoiceover),
        hasVisualStyle: Boolean(context.visualStyle || context.pinnedReStyle),
      };
    }

    let renderMonitorDetailPayload: Parameters<typeof buildServerCreateGenerativeArtifacts>[0]['renderMonitorDetail'] = null;
    if (
      pid &&
      (parsed.intents.includes('render_execute') ||
        parsed.intents.includes('render_status') ||
        parsed.intents.includes('plan_approve') ||
        parsed.intents.includes('production_graph_compile') ||
        Boolean(context.latestRenderJob))
    ) {
      const monitor = await getRenderMonitorDashboardTx(tx, { userId: params.userId, projectId: pid });
      const approvalRevId = context.latestApproval?.plan_revision_id ?? null;
      const approvalHash = context.latestApproval?.plan_hash ?? null;
      const preflight =
        approvalRevId && approvalHash
          ? await runRenderPreflightTx(tx, {
              userId: params.userId,
              projectId: pid,
              planRevisionId: String(approvalRevId),
              planHash: String(approvalHash),
            }).catch(() => null)
          : null;
      renderMonitorDetailPayload = {
        projectId: pid,
        planRevisionId: approvalRevId ? String(approvalRevId) : null,
        planHash: approvalHash ? String(approvalHash) : null,
        preflight,
        monitor,
      };
    }

    let timelineDetailPayload: Parameters<typeof buildServerCreateGenerativeArtifacts>[0]['timelineDetail'] = null;
    if (
      pid &&
      (parsed.intents.includes('timeline_edit') ||
        parsed.intents.includes('render_execute') ||
        Boolean(context.timeline))
    ) {
      const tlState = await getTimelineStateWithCursorTx(tx, { userId: params.userId, projectId: pid });
      const latestGraphRow = await tx.get<any>(
        `SELECT * FROM cm_production_graphs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
        [pid, params.userId],
      );
      const parseJLocal = <T>(raw: unknown, fb: T): T => {
        if (typeof raw !== 'string') return (raw as T) ?? fb;
        try { return JSON.parse(raw) as T; } catch { return fb; }
      };
      const graphNodes = latestGraphRow ? parseJLocal<any[]>(latestGraphRow.nodes_json, []) : [];
      timelineDetailPayload = {
        projectId: pid,
        timelines: tlState.timelines,
        revisions: tlState.revisions,
        activeCursor: tlState.activeCursor,
        hasStoryboard: Boolean(context.storyboard),
        graphSummary: latestGraphRow
          ? {
              graphId: String(latestGraphRow.id),
              status: String(latestGraphRow.status || 'compiled'),
              cacheHits: graphNodes.filter((n) => n.state === 'cached_reused').length,
              totalNodes: graphNodes.length,
              unchangedNodeIds: graphNodes.filter((n) => n.state === 'cached_reused').map((n) => String(n.id)),
              regeneratedNodeIds: graphNodes.filter((n) => n.state !== 'cached_reused').map((n) => String(n.id)),
            }
          : null,
      };
    }

    let exportDetailPayload: Parameters<typeof buildServerCreateGenerativeArtifacts>[0]['exportDetail'] = null;
    if (
      pid &&
      (parsed.intents.includes('social_export') ||
        parsed.intents.includes('timeline_edit') ||
        context.exportsCount > 0 ||
        context.latestRenderJob?.status === 'completed')
    ) {
      const expRows = await tx.all<any>(
        `SELECT * FROM cm_platform_exports WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30`,
        [pid, params.userId],
      );
      const hasVerifiedRender = Boolean(
        await tx.get<any>(
          `SELECT o.id FROM render_outputs o JOIN render_jobs j ON j.id = o.job_id
           WHERE j.project_id = ? AND j.user_id = ? AND j.status = 'completed' AND LOWER(o.codec) != 'png' LIMIT 1`,
          [pid, params.userId],
        ),
      );
      exportDetailPayload = {
        projectId: pid,
        platforms: Object.values(PLATFORM_EXPORT_CONFIGS),
        exports: expRows.map((r) => formatPlatformExportRecord(r, params.userId)),
        hasVerifiedRender,
        latestRenderJobId: context.latestRenderJob?.id ?? null,
        latestTimelineRevisionId: context.timeline?.current_revision_id ?? null,
      };
    }

    const normalizedSuggested = [...new Set(suggestedActions)].slice(0, 4);
    const generativeArtifacts = buildServerCreateGenerativeArtifacts({
      conversationId: params.conversationId || sessionKey,
      runId,
      prompt: params.prompt,
      intents: parsed.intents,
      context,
      proposedActions,
      clarifyingQuestions,
      suggestedActions: normalizedSuggested,
      unconfirmedRightsAssets,
      brandDetail: brandDetailPayload,
      researchDetail: researchDetailPayload,
      campaignDetail: campaignDetailPayload,
      writingStyleDetail: writingStyleDetailPayload,
      scriptDetail: scriptDetailPayload,
      voiceoverDetail: voiceoverDetailPayload,
      visualDetail: visualDetailPayload,
      assetLibraryDetail: assetLibraryDetailPayload,
      storyboardDetail: storyboardDetailPayload,
      renderMonitorDetail: renderMonitorDetailPayload,
      timelineDetail: timelineDetailPayload,
      exportDetail: exportDetailPayload,
    });

    return {
      runId,
      content,
      context,
      intents: parsed.intents,
      clarifyingQuestions,
      proposedActions,
      suggestedActions: normalizedSuggested,
      executedResults,
      agentTraces,
      structuredParts: {
        createMode: true,
        runId,
        currentStage: context.currentStage,
        intents: parsed.intents,
        clarifyingQuestions,
        proposedActions,
        unconfirmedRightsAssets,
        executedResults,
        suggestedActions: normalizedSuggested,
        agentTraces,
        generativeArtifacts,
        contextDigest: {
          projectId: context.project?.id ?? null,
          projectName: context.project?.name ?? null,
          brandProfileName: context.brandProfile?.name ?? null,
          pinnedReStyleName: context.pinnedReStyle?.name ?? null,
          availableReStylesCount: context.availableReStyles.length,
          latestSavedReStyleName: context.availableReStyles[0]?.name ?? null,
          scriptTitle: context.latestScript?.title ?? null,
          scriptApproved: Boolean(context.latestScriptRevision?.is_approved),
          storyboardStatus: context.storyboard?.status ?? null,
          renderStatus: context.latestRenderJob?.status ?? null,
        },
        payloadHash: sha256Canonical({ runId, intents: parsed.intents, proposedActions }),
      },
    };
  } finally {
    activeAbortControllers.delete(runId);
  }
}

/**
 * Splits short DB context resolution / preparation around external OpenAI script-writer HTTP calls
 * so no PostgreSQL transaction holds locks during external network latency.
 */
export async function runCreateModeOrchestratorOutsideTx(params: {
  userId: string;
  userEmail: string;
  conversationId?: string | null;
  projectId?: string | null;
  prompt: string;
  attachments?: string[];
  attachmentRoles?: Record<string, string>;
  attachmentRightsConfirmed?: Record<string, boolean>;
  selectionContext?: Record<string, unknown>;
  aspectRatio?: string;
  autoExecuteSafeActions?: boolean;
}) {
  const prepStage = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'create_orchestrate_prepare' },
    async (tx) => {
      const ctx = await resolveCreateContextTx(tx, params.userId, params.projectId);
      const parsed = classifyCreatePrompt(params.prompt);
      let scriptPrep: PreparedScriptGeneration | null = null;
      let researchPrep: { prep: PreparedResearchRun; niche: string; platform: string; requestedCount: number } | null = null;

      if (
        params.autoExecuteSafeActions &&
        ctx.project?.id &&
        parsed.intents.includes('script_generate')
      ) {
        const lang = ctx.project?.language || 'en';
        const expectedWpm = wpmForLang(lang);
        const targetWords =
          parsed.wordCountTarget ??
          (parsed.durationSecTarget ? Math.round((parsed.durationSecTarget / 60) * expectedWpm) : 140);
        const estSec = parsed.durationSecTarget ?? Math.max(15, Math.round((targetWords / expectedWpm) * 60));
        const prep = await prepareScriptGenerationTx(tx, {
          userId: params.userId,
          projectId: ctx.project.id,
          topic: params.prompt,
          targetWordCount: targetWords,
          targetDurationSec: estSec,
          language: lang,
        }).catch(() => null);
        if (prep && !prep.blocked) {
          scriptPrep = prep.prep;
        }
      }

      if (params.autoExecuteSafeActions && parsed.intents.includes('research_topics')) {
        const niche = parsed.nicheHint || ctx.brandProfile?.niche || ctx.activeCampaign?.niche || '';
        const countMatch = params.prompt.match(/(\d+)\s+(?:trending|topics|ideas)/i);
        const requestedCount = countMatch ? Math.min(25, Math.max(3, Number.parseInt(countMatch[1], 10))) : 10;
        const researchNiche = niche || parsed.topicHint || 'general creator education';
        const researchPlatform = parsed.platformTarget || ctx.activeCampaign?.primary_platform || 'youtube';
        const rPrep = await prepareResearchRunTx(tx, {
          userId: params.userId,
          projectId: ctx.project?.id ?? null,
          query: params.prompt,
          niche: researchNiche,
          requestedCount,
          platform: researchPlatform,
        }).catch(() => null);
        if (rPrep) {
          researchPrep = { prep: rPrep, niche: researchNiche, platform: researchPlatform, requestedCount };
        }
      }

      return {
        scriptPrep,
        researchPrep,
        hasVoiceIntent: parsed.intents.includes('voiceover_generate') || parsed.intents.includes('script_approve') || Boolean(ctx.latestVoiceover),
        shouldGenerateStoryboardOutsideTx: Boolean(
          params.autoExecuteSafeActions &&
          ctx.project?.id &&
          parsed.intents.includes('storyboard_generate') &&
          !parsed.intents.includes('script_generate') &&
          (ctx.latestScript || ctx.latestScriptRevision),
        ),
        projectIdForStoryboard: ctx.project?.id ?? null,
        scriptIdForStoryboard: ctx.latestScript?.id ?? null,
        scriptRevisionIdForStoryboard: ctx.latestScriptRevision?.id ?? null,
      };
    },
  );

  let preFetchedVoiceCatalog: { configured: boolean; voices: any[]; message?: string } | null = null;
  if (prepStage.hasVoiceIntent) {
    preFetchedVoiceCatalog = await listElevenLabsVoices({
      apiKey: process.env.ELEVENLABS_API_KEY || '',
    }).catch(() => ({
      configured: false,
      voices: [],
      message: 'ElevenLabs voice discovery unavailable cleanly.',
    }));
  }

  let preGeneratedScript: {
    prepared: PreparedScriptGeneration;
    externalOutput: ExternalScriptWriterOutput;
  } | null = null;
  if (prepStage.scriptPrep) {
    const externalOutput = await executeScriptWriterExternal(prepStage.scriptPrep).catch(() => null);
    if (externalOutput) {
      preGeneratedScript = { prepared: prepStage.scriptPrep, externalOutput };
    }
  }

  let preComputedResearch: {
    prep: PreparedResearchRun;
    ext: ExternalResearchExecutionResult;
  } | null = null;
  if (prepStage.researchPrep) {
    const ext = await executeResearchExternal(prepStage.researchPrep.prep, { enableNetworkSignals: false }).catch(() => null);
    if (ext) {
      preComputedResearch = { prep: prepStage.researchPrep.prep, ext };
    }
  }

  let preGeneratedStoryboard: Awaited<ReturnType<typeof generateStoryboardOutsideTx>> | null = null;
  if (prepStage.shouldGenerateStoryboardOutsideTx && prepStage.projectIdForStoryboard) {
    preGeneratedStoryboard = await generateStoryboardOutsideTx({
      userId: params.userId,
      projectId: prepStage.projectIdForStoryboard,
      scriptId: prepStage.scriptIdForStoryboard,
      scriptRevisionId: prepStage.scriptRevisionIdForStoryboard,
    }).catch(() => null);
  }

  return withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'create_orchestrate_commit' },
    (tx) =>
      runCreateModeOrchestratorTx(tx, {
        ...params,
        preGeneratedScript,
        preComputedResearch,
        preGeneratedStoryboard,
        preFetchedVoiceCatalog,
      }),
  );
}

export class CreateModeResponder implements AssistantResponder {
  async generateResponse(prompt: string, context: ResponderContext): Promise<ResponderResult> {
    const res = await runCreateModeOrchestratorOutsideTx({
      userId: context.userId,
      userEmail: '',
      conversationId: context.conversationId,
      projectId: context.projectId,
      prompt,
      attachments: context.attachments,
      attachmentRoles: context.attachmentRoles,
      attachmentRightsConfirmed: context.attachmentRightsConfirmed,
      selectionContext: context.selectionContext,
      aspectRatio: context.aspectRatio,
      autoExecuteSafeActions: true,
    });

    return {
      content: res.content,
      structured_parts: {
        ...res.structuredParts,
        thinking: {
          isExpanded: false,
          content: `Master Orchestrator resolved project stage "${res.context.currentStage}" and classified intents: ${res.intents.join(', ')}.`,
        },
        toolCalls: res.agentTraces.map((t) => ({
          id: t.executionId,
          type: 'search' as const,
          status: t.status === 'completed' ? 'done' as const : 'error' as const,
          summary: `${t.agentName}: executed`,
        })),
      },
      metadata: {
        mode: 'create',
        composerMode: 'create',
        runId: res.runId,
        intents: res.intents,
      },
    };
  }
}

export const CreateOrchestratorSchemas = {
  orchestrateBody: z.object({
    prompt: z.string().trim().min(1).max(10000),
    conversationId: z.string().optional().nullable(),
    projectId: z.string().optional().nullable(),
    selectionContext: z.record(z.string(), z.unknown()).optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(),
  }),
};
