import { z } from 'zod';
import { now, uid, withTransaction, type TxClient } from '../../db.ts';
import { CLOUD_RENDER_WORKER_CONFIGURED, RENDERING_UNAVAILABLE_MESSAGE } from '../render-capability.ts';
import { executeBoundedEditAgentTx } from './agents.ts';
import {
  analyzeProjectMediaOutsideTx,
  getEditProjectMediaRowsTx,
  listEditProjectsForPickerTx,
  registerEditMediaTx,
  searchProjectMediaTx,
  type EditMediaRole,
} from './footage-intelligence.ts';
import { buildServerEditGenerativeArtifacts } from '../generative-ui.ts';
import { analyzeReferenceStyleOutsideTx } from './reference-styles.ts';
import { applyPromptStoryboardPatchTx, createEditBriefTx, generateEditStoryboardTx, updateEditBriefTx } from './director-storyboard.ts';
import { getEditWorkerStatus } from './editing-engine.ts';
import { generateSignedAssetUrl } from '../../routes/storage.ts';
import { createEditProposalTx, repurposeLongVideoToShortsTx } from './selective-edit.ts';
import { analyzeAudioBeatsOutsideTx } from './intelligence-engine.ts';
import { getEditReadinessAndSecurityAuditTx } from './worker-reliability.ts';
import type { AssistantResponder, ResponderContext, ResponderResult } from '../assistant-responder.ts';

export type EditIntentType =
  | 'select_project'
  | 'manage_media_intake'
  | 'analyze_footage'
  | 'search_media'
  | 'analyze_reference_style'
  | 'create_edit_brief'
  | 'generate_storyboard'
  | 'approve_edit_plan'
  | 'apply_cut_or_pacing'
  | 'match_broll'
  | 'remove_silences_fillers'
  | 'edit_captions'
  | 'edit_audio_mix'
  | 'color_grade'
  | 'selective_timeline_edit'
  | 'timeline_undo'
  | 'timeline_redo'
  | 'repurpose_shorts'
  | 'execute_edit_render'
  | 'export_social_versions'
  | 'project_overview'
  | 'clarify_missing_input';

export interface ResolvedEditContext {
  project: { id: string; name: string; format: string; language: string; aspect_ratio: string } | null;
  mediaCount: number;
  analyzedMediaCount: number;
  hasFlattenedVideo: boolean;
  transcriptsReadyCount: number;
  styleRecipesCount: number;
  activeStyleRecipe: { id: string; name: string; application_mode: string; current_revision_id: string | null } | null;
  activeBrief: { id: string; title: string; target_platform: string; aspect_ratio: string; target_duration_sec: number } | null;
  activeStoryboard: { id: string; status: string; current_revision_id: string | null; approved_revision_id: string | null } | null;
  latestApproval: { id: string; manifest_id: string; manifest_hash: string; approval_status: string } | null;
  latestEditJob: { id: string; status: string; progress_pct: number; current_stage: string; qa_passed: boolean } | null;
  timeline: { id: string; current_revision_id: string | null; duration_ms: number; aspect_ratio: string } | null;
  pendingProposalsCount: number;
  exportsCount: number;
  currentStage: string;
}

export interface EditProposedAction {
  id: string;
  intent: EditIntentType;
  title: string;
  description: string;
  studioTab: string;
  endpoint: string;
  method: 'POST' | 'PATCH' | 'GET';
  payload: Record<string, unknown>;
  requiresConfirmation: boolean;
  estimatedCreditCost: number;
  willChange: string[];
  willRemainUnchanged: string[];
  requiresApprovalAfter: boolean;
}

const activeEditAbortControllers = new Map<string, AbortController>();

export function cancelActiveEditOrchestratorRun(runId: string): boolean {
  const ctrl = activeEditAbortControllers.get(runId);
  if (ctrl) {
    ctrl.abort();
    activeEditAbortControllers.delete(runId);
    return true;
  }
  return false;
}

export async function resolveEditContextTx(
  tx: TxClient,
  userId: string,
  projectId?: string | null,
): Promise<ResolvedEditContext> {
  const project = projectId
    ? await tx.get<any>(`SELECT id, COALESCE(title, name) AS name, format, language, aspect_ratio, pinned_style_profile_id FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [projectId, userId])
    : await tx.get<any>(`SELECT id, COALESCE(title, name) AS name, format, language, aspect_ratio, pinned_style_profile_id FROM projects WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1`, [userId]);

  const pid = project?.id ?? null;

  const mediaStats = pid
    ? await tx.get<any>(
      `SELECT COUNT(*)::int AS total,
              SUM(CASE WHEN inspection_status = 'ready' THEN 1 ELSE 0 END)::int AS ready_count,
              SUM(CASE WHEN is_flattened_warning THEN 1 ELSE 0 END)::int AS flattened_count
       FROM em_project_media WHERE project_id = ? AND user_id = ?`,
      [pid, userId],
    )
    : { total: 0, ready_count: 0, flattened_count: 0 };

  const transcriptsRow = pid
    ? await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM em_transcripts WHERE project_id = ? AND user_id = ? AND status = 'ready'`, [pid, userId])
    : { c: 0 };

  const styleCountRow = await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM em_style_recipes WHERE user_id = ? AND is_archived = FALSE`, [userId]);
  let activeStyleRecipe: any = null;
  if (project?.pinned_style_profile_id) {
    const pinnedReRow = await tx.get<{ linked_em_recipe_id: string | null }>(
      `SELECT linked_em_recipe_id FROM re_style_profiles WHERE id = ? AND user_id = ?`,
      [project.pinned_style_profile_id, userId],
    );
    if (pinnedReRow?.linked_em_recipe_id) {
      activeStyleRecipe = await tx.get<any>(
        `SELECT id, name, application_mode, current_revision_id FROM em_style_recipes WHERE id = ? AND user_id = ? AND is_archived = FALSE`,
        [pinnedReRow.linked_em_recipe_id, userId],
      );
    }
  }
  if (!activeStyleRecipe) {
    activeStyleRecipe = pid
      ? await tx.get<any>(`SELECT id, name, application_mode, current_revision_id FROM em_style_recipes WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) AND is_archived = FALSE ORDER BY updated_at DESC LIMIT 1`, [userId, pid])
      : await tx.get<any>(`SELECT id, name, application_mode, current_revision_id FROM em_style_recipes WHERE user_id = ? AND is_archived = FALSE ORDER BY updated_at DESC LIMIT 1`, [userId]);
  }

  const activeBrief = pid
    ? await tx.get<any>(`SELECT id, title, target_platform, aspect_ratio, target_duration_sec FROM em_edit_briefs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, userId])
    : null;
  const activeStoryboard = pid
    ? await tx.get<any>(`SELECT id, status, current_revision_id, approved_revision_id FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, userId])
    : null;
  const latestApproval = pid
    ? await tx.get<any>(`SELECT id, manifest_id, manifest_hash, approval_status FROM em_manifest_approvals WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [pid, userId])
    : null;
  const latestEditJob = pid
    ? await tx.get<any>(`SELECT id, status, progress_pct, current_stage, qa_passed FROM em_edit_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`, [pid, userId])
    : null;
  const timeline = pid
    ? await tx.get<any>(`SELECT id, current_revision_id, duration_ms, aspect_ratio FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`, [pid, userId])
    : null;
  const pendingPropRow = timeline
    ? await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM em_edit_proposals WHERE timeline_id = ? AND user_id = ? AND status = 'proposed'`, [timeline.id, userId])
    : { c: 0 };
  const exportsCountRow = pid
    ? await tx.get<{ c: number }>(`SELECT COUNT(*)::int AS c FROM em_platform_exports WHERE project_id = ? AND user_id = ?`, [pid, userId])
    : { c: 0 };

  let currentStage = 'media_intake';
  if ((exportsCountRow?.c ?? 0) > 0) currentStage = 'social_export';
  else if (timeline) currentStage = 'timeline_editing';
  else if (latestEditJob?.status === 'verified_draft') currentStage = 'verified_draft_review';
  else if (latestApproval?.approval_status === 'approved') currentStage = 'ready_to_render';
  else if (activeStoryboard) currentStage = 'storyboard_review';
  else if (activeBrief) currentStage = 'edit_planning';
  else if (activeStyleRecipe) currentStage = 'style_recipe_ready';
  else if ((mediaStats?.ready_count ?? 0) > 0) currentStage = 'footage_analyzed';

  return {
    project,
    mediaCount: Number(mediaStats?.total ?? 0),
    analyzedMediaCount: Number(mediaStats?.ready_count ?? 0),
    hasFlattenedVideo: Number(mediaStats?.flattened_count ?? 0) > 0,
    transcriptsReadyCount: Number(transcriptsRow?.c ?? 0),
    styleRecipesCount: Number(styleCountRow?.c ?? 0),
    activeStyleRecipe,
    activeBrief,
    activeStoryboard,
    latestApproval,
    latestEditJob: latestEditJob ? { ...latestEditJob, qa_passed: Boolean(latestEditJob.qa_passed) } : null,
    timeline,
    pendingProposalsCount: Number(pendingPropRow?.c ?? 0),
    exportsCount: Number(exportsCountRow?.c ?? 0),
    currentStage,
  };
}

export function classifyEditPrompt(
  rawPrompt: string,
  selectionContext?: Record<string, unknown>,
): {
  intents: EditIntentType[];
  targetPlatform: string | null;
  aspectRatio: string | null;
  durationSec: number | null;
  clipsRequestedCount: number | null;
} {
  const prompt = rawPrompt.trim();
  const clauses = prompt
    .split(/,\s+(?=[a-z])|\s+(?:and then|and also|and)\s+|;\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const detected: EditIntentType[] = [];
  const pushUnique = (i: EditIntentType) => {
    if (!detected.includes(i)) detected.push(i);
  };

  const hasTimelineSelection = Boolean(
    selectionContext &&
      ((Array.isArray(selectionContext.sceneIds) && selectionContext.sceneIds.length > 0) ||
        (Array.isArray(selectionContext.clipIds) && selectionContext.clipIds.length > 0) ||
        (Array.isArray(selectionContext.trackIds) && selectionContext.trackIds.length > 0) ||
        selectionContext.timeRange),
  );

  for (const clause of clauses.length > 0 ? clauses : [prompt]) {
    const cl = clause.toLowerCase();
    let matchedInClause = false;
    if (/(?:^\s*undo\b|undo.*edit|revert.*edit|undo.*last)/i.test(cl)) {
      pushUnique('timeline_undo');
      matchedInClause = true;
    } else if (/(?:^\s*redo\b|redo.*edit)/i.test(cl)) {
      pushUnique('timeline_redo');
      matchedInClause = true;
    } else if (/(?:approve|lock).*(?:edit.*plan|storyboard|manifest)/i.test(cl)) {
      pushUnique('approve_edit_plan');
      matchedInClause = true;
    }
    if (/(?:switch project|change project|select project|choose project|new project|project switcher|which project)/i.test(cl)) {
      pushUnique('select_project');
      matchedInClause = true;
    }
    if (/(?:upload|attach|intake|media list|my footage|assets?|captions?|\.srt|\.vtt|roles?|rights)/i.test(cl)) {
      pushUnique('manage_media_intake');
      matchedInClause = true;
    }
    if (/(?:analyze.*footage|inspect.*footage|best take|scan.*footage|transcribe|scene detection|shot classification)/i.test(cl)) {
      pushUnique('analyze_footage');
      matchedInClause = true;
    }
    if (/(?:search.*(?:footage|clips?|media)|find.*(?:best )?(?:b-?roll|clips?|moments?|takes?))/i.test(cl)) {
      pushUnique('search_media');
      matchedInClause = true;
    }
    if (/(?:reference.*video|reference style|match.*style|analyze.*reference|editing style|save.*style|style recipe)/i.test(cl)) {
      pushUnique('analyze_reference_style');
      matchedInClause = true;
    }
    if (/(?:remove.*silence|cut.*pause|remove.*pause|unnecessary pauses|tighten|jump cut|filler|\bum+\b|dead air)/i.test(cl)) {
      pushUnique('remove_silences_fillers');
      matchedInClause = true;
    }
    if (/(?:b-?roll|cutaway|cover.*moment|match.*shot)/i.test(cl)) {
      pushUnique('match_broll');
      matchedInClause = true;
    }
    if (/(?:caption|subtitle|kinetic text|safe zone|lower third|title|graphic)/i.test(cl)) {
      pushUnique('edit_captions');
      matchedInClause = true;
    }
    if (/(?:music|duck|loudness|audio|voice.*clear|sfx|sound effects?|sound design|replace.*music|reduce.*background)/i.test(cl)) {
      pushUnique('edit_audio_mix');
      matchedInClause = true;
    }
    if (/(?:color|grade|warm|cinematic look|contrast|exposure|more cinematic)/i.test(cl)) {
      pushUnique('color_grade');
      matchedInClause = true;
    }
    if (/(?:short clips?|shorts|reels|repurpose|best moments|highlight clips|five short videos|\d+ short videos?)/i.test(cl)) {
      pushUnique('repurpose_shorts');
      matchedInClause = true;
    }
    if (/(?:export|youtube|tiktok|instagram|linkedin|pinterest|snapchat|facebook|\bx\b)/i.test(cl)) {
      pushUnique('export_social_versions');
      matchedInClause = true;
    }
    if (/(?:storyboard|shot list|edit plan|cut plan|director plan)/i.test(cl)) {
      pushUnique('generate_storyboard');
      matchedInClause = true;
    }
    if (/(?:render|execute.*edit|process.*edit|produce.*draft)/i.test(cl)) {
      pushUnique('execute_edit_render');
      matchedInClause = true;
    }
    if (
      !matchedInClause &&
      (hasTimelineSelection ||
        /(?:\b(?:lock|unlock|remove|delete)\s+(?:shot|scene)|\bshot\s*#?\d+|scene\s*#?\d+|clip\s+\d+|first\s+\d+\s*(?:sec|seconds|s)|last\s+\d+\s*(?:sec|seconds|s)|\bopening\b|\bhook\b|\boutro\b|around\s+\d+[:.]?\d*|\bending\b|between\s+\d+[:.]?\d*|\bselected\b|\btimeline\b|\bproposal\b|\bswap\b|\breplace\b|\breorder\b|\bcrop\b|\breframe\b|\bspeed\b|slow\s*down|\bfast\b|\bfaster\b|\bslower\b|\btrim\b|\bshorten\b|transition|crossfade|wipe|\beffect\b|\bzoom\b|\bpan\b|quiet|louder|volume|gain|cutaway|emotional)/i.test(
          cl,
        ))
    ) {
      pushUnique('selective_timeline_edit');
      matchedInClause = true;
    }
    if (!matchedInClause && /(?:edit.*brief|edit.*video|edit these|raw clips|into a.*documentary|create.*edit|pacing|punchier|podcast|interview|tutorial|vlog)/i.test(cl)) {
      pushUnique('create_edit_brief');
    }
  }

  if (detected.length === 0) {
    if (/(?:status|overview|where.*am i|context|help|qa|verified draft|preview|playback|before.*after|compare|diagnostic)/i.test(prompt.toLowerCase())) {
      detected.push('project_overview');
    } else {
      detected.push('clarify_missing_input');
    }
  }

  const ratioMatch = prompt.match(/\b(9:16|16:9|1:1|4:5)\b/);
  const durMatch = prompt.match(/(\d+)\s*(?:sec|seconds|s)\b/i);
  const clipCountMatch = prompt.match(/\b(\d+)\s*(?:short|highlight|reel|clip)/i);

  let targetPlatform: string | null = null;
  if (/youtube shorts/i.test(prompt)) targetPlatform = 'youtube_shorts';
  else if (/instagram|reels/i.test(prompt)) targetPlatform = 'instagram_reels';
  else if (/tiktok/i.test(prompt)) targetPlatform = 'tiktok';
  else if (/youtube/i.test(prompt)) targetPlatform = 'youtube';

  return {
    intents: detected,
    targetPlatform,
    aspectRatio: ratioMatch?.[1] ?? (targetPlatform === 'youtube' ? '16:9' : targetPlatform ? '9:16' : null),
    durationSec: durMatch ? Number(durMatch[1]) : null,
    clipsRequestedCount: clipCountMatch ? Number(clipCountMatch[1]) : null,
  };
}

export const EditOrchestratorSchemas = {
  orchestrateBody: z.object({
    prompt: z.string().trim().min(1).max(10000),
    conversationId: z.string().optional().nullable(),
    projectId: z.string().optional().nullable(),
    selectionContext: z.record(z.string(), z.unknown()).optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(),
  }),
};

function mapAssetToEditRole(asset: any, requestedRole?: string): EditMediaRole {
  const allowed: Set<string> = new Set([
    'raw_footage', 'b_roll', 'voiceover', 'music', 'sound_effect',
    'image_graphic', 'logo_watermark', 'font_file', 'reference_video',
    'reference_image', 'existing_framora_video', 'flattened_video', 'other',
  ]);
  if (requestedRole && allowed.has(requestedRole)) {
    return requestedRole as EditMediaRole;
  }
  const meta = (() => {
    try {
      return typeof asset?.meta === 'string' ? JSON.parse(asset.meta || '{}') : (asset?.meta || {});
    } catch {
      return {};
    }
  })() as Record<string, any>;
  if (meta?.originalKind && allowed.has(String(meta.originalKind))) {
    return meta.originalKind as EditMediaRole;
  }
  if (meta?.originalKind === 'captions') return 'other';
  if (asset?.kind === 'reference_video') return 'reference_video';
  if (asset?.kind === 'voiceover') return 'voiceover';
  if (asset?.kind === 'reference_image') return 'reference_image';
  if (asset?.kind === 'broll') return 'b_roll';
  const mime = String(asset?.detected_mime || asset?.mime || '').toLowerCase();
  if (mime.startsWith('audio/')) return 'music';
  if (mime.startsWith('image/')) return 'image_graphic';
  if (mime.startsWith('video/')) return 'raw_footage';
  return 'other';
}

export async function runEditModeOrchestratorTx(
  tx: TxClient,
  params: {
    userId: string;
    userEmail: string;
    conversationId?: string | null;
    projectId?: string | null;
    prompt: string;
    selectionContext?: Record<string, unknown>;
    aspectRatio?: string;
    attachments?: string[];
    attachmentRoles?: Record<string, string>;
    attachmentRightsConfirmed?: Record<string, boolean>;
    autoExecuteSafeActions?: boolean;
    preExecutedResults?: Record<string, any>;
  },
) {
  const runId = uid('eor');
  const abortCtrl = new AbortController();
  activeEditAbortControllers.set(runId, abortCtrl);

  try {
    let context = await resolveEditContextTx(tx, params.userId, params.projectId);
    const pid = context.project?.id ?? null;

    // Auto-register any attached assets cleanly into em_project_media when called directly
    if (pid && params.attachments && params.attachments.length > 0) {
      for (const aid of params.attachments) {
        const asset = await tx.get<any>(`SELECT * FROM project_assets WHERE id = ? AND user_id = ?`, [aid, params.userId]);
        if (asset) {
          await registerEditMediaTx(tx, {
            userId: params.userId,
            projectId: pid,
            assetId: aid,
            mediaRole: mapAssetToEditRole(asset, params.attachmentRoles?.[aid]),
            rightsConfirmed: Boolean(params.attachmentRightsConfirmed?.[aid]),
          }).catch(() => {});
        }
      }
      context = await resolveEditContextTx(tx, params.userId, pid);
    }

    const parsed = classifyEditPrompt(params.prompt, params.selectionContext);
    const effectiveRatio = parsed.aspectRatio ?? params.aspectRatio ?? context.project?.aspect_ratio ?? '9:16';

    const analyst = await executeBoundedEditAgentTx({
      tx,
      userId: params.userId,
      projectId: context.project?.id ?? null,
      conversationId: params.conversationId ?? null,
      orchestratorRunId: runId,
      agentName: 'EditIntentAnalyst',
      input: {
        prompt: params.prompt,
        selectionContext: params.selectionContext ?? {},
        currentStage: context.currentStage,
      },
      executor: async () => ({
        output: {
          intents: parsed.intents,
          targetPlatform: parsed.targetPlatform,
          aspectRatio: effectiveRatio,
          durationSec: parsed.durationSec,
        },
        tokensUsed: 110,
        estimatedCostUsd: 0.0002,
      }),
    });

    const missingInputs: string[] = [];
    if (
      context.mediaCount === 0 &&
      (params.attachments?.length ?? 0) === 0 &&
      !parsed.intents.includes('project_overview') &&
      !parsed.intents.includes('clarify_missing_input')
    ) {
      missingInputs.push('No project footage or media assets have been attached or registered yet.');
    }

    const actions: EditProposedAction[] = [];
    const clarifications: string[] = [];
    const executedResults: Record<string, any> = { ...(params.preExecutedResults || {}) };
    if (params.attachments && params.attachments.length > 0) {
      executedResults.attachedCount = params.attachments.length;
    }
    const targetScopeSummary: { willChange: string[]; willRemainUnchanged: string[] } = {
      willChange: [],
      willRemainUnchanged: ['Original uploaded source media stays untouched and non-destructive'],
    };

    for (const intent of parsed.intents) {
      if (intent === 'analyze_footage' || (context.mediaCount > 0 && context.analyzedMediaCount === 0)) {
        actions.push({
          id: uid('act'),
          intent: 'analyze_footage',
          title: executedResults.analyzedMedia
            ? `Re-run Footage Inspection (${executedResults.analyzedMedia.length} assets inspected)`
            : 'Inspect Footage & Build Edit Intelligence Index',
          description: 'Runs FFprobe inspection, scene-cut detection, audio loudness/silence checks, thumbnail extraction, and take ranking.',
          studioTab: 'media',
          endpoint: `/api/edit/projects/${context.project?.id ?? ''}/media/analyze`,
          method: 'POST',
          payload: { projectId: context.project?.id },
          requiresConfirmation: !executedResults.analyzedMedia,
          estimatedCreditCost: 0,
          willChange: ['em_project_media inspection metadata', 'em_media_segments index'],
          willRemainUnchanged: ['Raw source files', 'Approved manifests'],
          requiresApprovalAfter: false,
        });
        targetScopeSummary.willChange.push('Footage inspection metadata & scene index');
      } else if (intent === 'search_media' || intent === 'match_broll') {
        if (pid && params.autoExecuteSafeActions) {
          const matches = await searchProjectMediaTx(tx, {
            userId: params.userId,
            projectId: pid,
            query: params.prompt,
            roleFilter: intent === 'match_broll' && !/\braw|speech|talking\b/i.test(params.prompt) ? 'b_roll' : null,
            bestOnly: /\bbest takes?\b|\btop picks?\b/i.test(params.prompt),
          }).catch(() => []);
          executedResults.searchMatches = matches.slice(0, 12);
        }
        actions.push({
          id: uid('act'),
          intent: 'search_media',
          title: 'Search Analyzed Footage & B-Roll Clips',
          description: 'Matches dialogue keywords, shots, quality scores, and visual tags across project media.',
          studioTab: 'media',
          endpoint: `/api/edit/projects/${pid ?? ''}/media/search?q=${encodeURIComponent(params.prompt.slice(0, 120))}`,
          method: 'GET',
          payload: { projectId: pid, query: params.prompt },
          requiresConfirmation: false,
          estimatedCreditCost: 0,
          willChange: [],
          willRemainUnchanged: ['Media assets and timelines'],
          requiresApprovalAfter: false,
        });
      } else if (intent === 'timeline_undo') {
        if (context.timeline) {
          actions.push({
            id: uid('act'),
            intent: 'timeline_undo',
            title: 'Undo Last Timeline Revision',
            description: 'Reverts timeline to the immediate prior revision cleanly without touching source media.',
            studioTab: 'timeline',
            endpoint: `/api/edit/timelines/${context.timeline.id}/undo`,
            method: 'POST',
            payload: {},
            requiresConfirmation: false,
            estimatedCreditCost: 0,
            willChange: ['Restore previous timeline revision'],
            willRemainUnchanged: ['Original uploaded assets'],
            requiresApprovalAfter: false,
          });
        } else {
          clarifications.push('No active timeline revision exists yet to undo.');
        }
      } else if (intent === 'timeline_redo') {
        if (context.timeline) {
          actions.push({
            id: uid('act'),
            intent: 'timeline_redo',
            title: 'Redo Timeline Revision',
            description: 'Re-applies the undone timeline revision cleanly.',
            studioTab: 'timeline',
            endpoint: `/api/edit/timelines/${context.timeline.id}/redo`,
            method: 'POST',
            payload: {},
            requiresConfirmation: false,
            estimatedCreditCost: 0,
            willChange: ['Restore next timeline revision'],
            willRemainUnchanged: ['Original uploaded assets'],
            requiresApprovalAfter: false,
          });
        } else {
          clarifications.push('No active timeline revision exists yet to redo.');
        }
      } else if (intent === 'approve_edit_plan') {
        if (context.activeStoryboard?.current_revision_id) {
          actions.push({
            id: uid('act'),
            intent: 'approve_edit_plan',
            title: 'Approve Storyboard & Lock Edit Manifest',
            description: 'Computes deterministic manifest SHA-256 hash and unlocks verified rendering.',
            studioTab: 'storyboard',
            endpoint: `/api/edit/projects/${pid ?? ''}/approve`,
            method: 'POST',
            payload: { storyboardRevisionId: context.activeStoryboard.current_revision_id, note: 'Approved via Composer chat' },
            requiresConfirmation: true,
            estimatedCreditCost: 0,
            willChange: ['Lock immutable edit manifest approval'],
            willRemainUnchanged: ['Raw footage'],
            requiresApprovalAfter: false,
          });
        } else {
          clarifications.push('Generate an edit storyboard first before approving the edit manifest.');
        }
      } else if (intent === 'analyze_reference_style') {
        actions.push({
          id: uid('act'),
          intent: 'analyze_reference_style',
          title: executedResults.styleRecipe
            ? `Reference Style Extracted: ${executedResults.styleRecipe.name}`
            : 'Analyze Reference Video & Save Editing Style Recipe',
          description: 'Extracts pacing rhythm, transitions, color palette, caption zone, and audio balance into a versioned EditingStyleRecipe.',
          studioTab: 'styles',
          endpoint: '/api/edit/styles/analyze',
          method: 'POST',
          payload: { projectId: context.project?.id, applicationMode: 'close_style_match' },
          requiresConfirmation: !executedResults.styleRecipe,
          estimatedCreditCost: 0,
          willChange: ['New em_style_recipe_revisions draft'],
          willRemainUnchanged: ['Existing saved styles', 'Current storyboard'],
          requiresApprovalAfter: true,
        });
        targetScopeSummary.willChange.push('Versioned EditingStyleRecipe');
      } else if (intent === 'create_edit_brief' || intent === 'remove_silences_fillers' || intent === 'generate_storyboard') {
        let generatedSb: any = null;
        if (pid && context.mediaCount > 0 && params.autoExecuteSafeActions && !executedResults.storyboard) {
          const promptLower = params.prompt.toLowerCase();
          const derivedCaptionStyle = /\b(minimal|subtle)\b/.test(promptLower)
            ? 'minimal_clean'
            : /\b(hormozi|bold|punchy)\b/.test(promptLower)
              ? 'bold_impact'
              : 'bold_clean';
          const derivedColorDir = /\b(warm|golden|cinematic)\b/.test(promptLower)
            ? 'cinematic_warm'
            : /\b(cool|crisp)\b/.test(promptLower)
              ? 'crisp_cool'
              : 'neutral_balanced';
          const derivedAudioDir = /\b(music|beat|soundtrack)\b/.test(promptLower)
            ? 'balanced_music_ducking'
            : 'voice_forward_ducking';

          const existingBrief = await tx.get<any>(
            `SELECT * FROM em_edit_briefs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
            [pid, params.userId],
          );
          const brief =
            existingBrief && !/\bnew brief\b/.test(promptLower)
              ? await updateEditBriefTx(tx, {
                  userId: params.userId,
                  projectId: pid,
                  briefId: existingBrief.id,
                  editingGoal: params.prompt,
                  styleRecipeId: context.activeStyleRecipe?.id ?? existingBrief.style_recipe_id ?? null,
                  aspectRatio: parsed.aspectRatio ? effectiveRatio : existingBrief.aspect_ratio,
                  targetPlatform: parsed.targetPlatform ?? existingBrief.target_platform,
                  targetDurationSec: parsed.durationSec ?? existingBrief.target_duration_sec ?? 45,
                  captionStyle: /\bcaption|subtitle\b/.test(promptLower) ? derivedCaptionStyle : existingBrief.caption_style,
                  colorDirection: /\bcolor|grade|cinematic|warm|cool\b/.test(promptLower) ? derivedColorDir : existingBrief.color_direction,
                  audioDirection: /\baudio|music|duck|voice\b/.test(promptLower) ? derivedAudioDir : existingBrief.audio_direction,
                }).catch(() => existingBrief)
              : await createEditBriefTx(tx, {
                  userId: params.userId,
                  projectId: pid,
                  styleRecipeId: context.activeStyleRecipe?.id ?? null,
                  title: `Chat Brief: ${params.prompt.slice(0, 48)}`,
                  editingGoal: params.prompt,
                  aspectRatio: effectiveRatio,
                  targetPlatform: parsed.targetPlatform ?? 'youtube_shorts',
                  targetDurationSec: parsed.durationSec ?? 45,
                  captionStyle: derivedCaptionStyle,
                  colorDirection: derivedColorDir,
                  audioDirection: derivedAudioDir,
                }).catch(() => null);

          if (brief) {
            executedResults.brief = {
              id: brief.id,
              title: brief.title,
              aspectRatio: brief.aspect_ratio,
              targetDurationSec: brief.target_duration_sec,
            };
          }

          const sb = await generateEditStoryboardTx(tx, {
            userId: params.userId,
            projectId: pid,
            editBriefId: brief?.id ?? null,
            styleRecipeId: brief?.style_recipe_id ?? context.activeStyleRecipe?.id ?? null,
            goal: params.prompt,
            aspectRatio: (effectiveRatio === '16:9' || effectiveRatio === '1:1' ? effectiveRatio : '9:16'),
            targetDurationSec: parsed.durationSec ?? brief?.target_duration_sec ?? 45,
            removeSilences: intent === 'remove_silences_fillers' || /pause|silence|tighten/i.test(params.prompt),
          }).catch(() => null);
          if (sb) {
            generatedSb = sb;
            context = await resolveEditContextTx(tx, params.userId, pid);
            const parseJsonSafe = <T,>(v: unknown, fb: T): T => {
              if (v === null || v === undefined) return fb;
              if (typeof v !== 'string') return v as T;
              try {
                return JSON.parse(v) as T;
              } catch {
                return fb;
              }
            };
            const sbHierarchy = parseJsonSafe<any>(sb.revision?.hierarchy_json, {});
            const sbBroll = parseJsonSafe<any[]>(sb.revision?.broll_matches_json, []);
            const sbMissing = parseJsonSafe<any[]>(sb.revision?.missing_footage_json, []);
            const sbCuts = parseJsonSafe<any[]>(sb.revision?.cut_decisions_json, []);
            const sbScenes = Array.isArray(sbHierarchy?.sequences)
              ? sbHierarchy.sequences.flatMap((sq: any) => sq.scenes ?? [])
              : Array.isArray(sbHierarchy?.scenes)
                ? sbHierarchy.scenes
                : [];
            executedResults.storyboard = {
              storyboardId: sb.storyboard?.id,
              revisionId: sb.revision?.id,
              revisionNumber: sb.revision?.revision_number ?? 1,
              storyboardHash: sb.revision?.content_hash,
              scenesCount: sbScenes.length,
              shotsCount: Number(sbHierarchy?.shotsCount ?? 0),
              brollMatchesCount: Array.isArray(sbBroll) ? sbBroll.length : 0,
              missingFootageCount: Array.isArray(sbMissing) ? sbMissing.length : 0,
              silencesRemovedCount: Array.isArray(sbCuts) ? sbCuts.filter((c) => c?.action === 'trim_silence').length : 0,
              scenes: sbScenes.slice(0, 6),
            };
          }
        }
        actions.push({
          id: uid('act'),
          intent: generatedSb ? 'approve_edit_plan' : intent,
          title: generatedSb
            ? `Approve Source-Grounded Storyboard (${executedResults.storyboard.scenesCount} scenes)`
            : 'Generate Source-Grounded Edit Plan & Storyboard',
          description: generatedSb
            ? 'Approves the compiled scene/cut plan and locks the immutable edit manifest for verified rendering.'
            : 'Creates an EditBrief and hierarchical Sequence -> Scene -> Shot storyboard grounded strictly in uploaded footage timestamps.',
          studioTab: 'storyboard',
          endpoint: generatedSb
            ? `/api/edit/projects/${pid ?? ''}/approve`
            : `/api/edit/projects/${pid ?? ''}/storyboard/generate`,
          method: 'POST',
          payload: generatedSb
            ? {
                storyboardRevisionId: generatedSb.revision?.id,
                storyboardHash: generatedSb.revision?.content_hash,
                note: 'Approved from Composer chat',
              }
            : {
                projectId: pid,
                goal: params.prompt,
                aspectRatio: effectiveRatio,
                targetPlatform: parsed.targetPlatform ?? 'youtube_shorts',
                targetDurationSec: parsed.durationSec ?? 45,
              },
          requiresConfirmation: true,
          estimatedCreditCost: 0,
          willChange: [generatedSb ? 'Lock approved edit manifest hash' : 'New draft EditStoryboard revision'],
          willRemainUnchanged: ['Previous approved revisions remain intact'],
          requiresApprovalAfter: !generatedSb,
        });
        targetScopeSummary.willChange.push(generatedSb ? 'EditBrief & Storyboard revision drafted' : 'Draft EditBrief & Storyboard revision');
      } else if (intent === 'selective_timeline_edit' || intent === 'edit_captions' || intent === 'edit_audio_mix' || intent === 'color_grade') {
        if (!context.timeline) {
          let patchedSb: any = null;
          if (pid && params.autoExecuteSafeActions) {
            patchedSb = await applyPromptStoryboardPatchTx(tx, {
              userId: params.userId,
              projectId: pid,
              prompt: params.prompt,
              selectionContext: params.selectionContext,
            }).catch((err: any) => {
              if (err?.code === 'LOCKED_STORYBOARD_NODE') {
                clarifications.push(err.message);
              }
              return null;
            });
          }
          if (patchedSb) {
            context = await resolveEditContextTx(tx, params.userId, pid!);
            const sbHierarchy = typeof patchedSb.revision?.hierarchy_json === 'string'
              ? JSON.parse(patchedSb.revision.hierarchy_json)
              : (patchedSb.revision?.hierarchy_json || {});
            const sbScenes = Array.isArray(sbHierarchy?.sequences)
              ? sbHierarchy.sequences.flatMap((sq: any) => sq.scenes ?? [])
              : [];
            executedResults.patchedStoryboard = {
              revisionId: patchedSb.revision?.id,
              revisionNumber: patchedSb.revision?.revision_number ?? 1,
              summary: patchedSb.summary,
              storyboardHash: patchedSb.revision?.content_hash,
            };
            executedResults.storyboard = {
              storyboardId: patchedSb.storyboard?.id,
              revisionId: patchedSb.revision?.id,
              revisionNumber: patchedSb.revision?.revision_number ?? 1,
              storyboardHash: patchedSb.revision?.content_hash,
              scenesCount: sbScenes.length,
              shotsCount: Number(sbHierarchy?.shotsCount ?? 0),
              scenes: sbScenes.slice(0, 6),
            };
            actions.push({
              id: uid('act'),
              intent: 'approve_edit_plan',
              title: `Approve Patched Storyboard v${patchedSb.revision?.revision_number ?? 1}`,
              description: `${patchedSb.summary}. Approve this exact revision hash to lock the manifest.`,
              studioTab: 'storyboard',
              endpoint: `/api/edit/projects/${pid ?? ''}/approve`,
              method: 'POST',
              payload: {
                storyboardRevisionId: patchedSb.revision?.id,
                storyboardHash: patchedSb.revision?.content_hash,
                note: patchedSb.summary,
              },
              requiresConfirmation: true,
              estimatedCreditCost: 0,
              willChange: ['Approve updated storyboard revision hash'],
              willRemainUnchanged: ['Locked scenes/shots and raw assets'],
              requiresApprovalAfter: false,
            });
            targetScopeSummary.willChange.push(patchedSb.summary);
          } else if (context.mediaCount > 0 && pid && params.autoExecuteSafeActions && !executedResults.storyboard && clarifications.length === 0) {
            const sb = await generateEditStoryboardTx(tx, {
              userId: params.userId,
              projectId: pid,
              goal: params.prompt,
              aspectRatio: (effectiveRatio === '16:9' || effectiveRatio === '1:1' ? effectiveRatio : '9:16'),
              targetDurationSec: parsed.durationSec ?? 45,
            }).catch(() => null);
            if (sb) {
              context = await resolveEditContextTx(tx, params.userId, pid);
              const sbHierarchy = typeof sb.revision?.hierarchy_json === 'string'
                ? JSON.parse(sb.revision.hierarchy_json)
                : (sb.revision?.hierarchy_json || {});
              const sbScenes = Array.isArray(sbHierarchy?.sequences)
                ? sbHierarchy.sequences.flatMap((sq: any) => sq.scenes ?? [])
                : Array.isArray(sbHierarchy?.scenes)
                  ? sbHierarchy.scenes
                  : [];
              executedResults.storyboard = {
                storyboardId: sb.storyboard?.id,
                revisionId: sb.revision?.id,
                revisionNumber: sb.revision?.revision_number ?? 1,
                storyboardHash: sb.revision?.content_hash,
                scenesCount: sbScenes.length,
                scenes: sbScenes.slice(0, 6),
              };
              actions.push({
                id: uid('act'),
                intent: 'approve_edit_plan',
                title: `Approve Draft Storyboard (${executedResults.storyboard.scenesCount} scenes)`,
                description: 'Approve the initial editing storyboard before timeline proposals.',
                studioTab: 'storyboard',
                endpoint: `/api/edit/projects/${pid}/approve`,
                method: 'POST',
                payload: {
                  storyboardRevisionId: sb.revision?.id,
                  storyboardHash: sb.revision?.content_hash,
                },
                requiresConfirmation: true,
                estimatedCreditCost: 0,
                willChange: ['Approve initial edit manifest'],
                willRemainUnchanged: ['Source footage'],
                requiresApprovalAfter: false,
              });
            }
          } else {
            clarifications.push('No verified draft timeline exists yet for this project. Upload media or generate and approve an edit storyboard first.');
          }
        } else {
          let createdProp: any = null;
          if (params.autoExecuteSafeActions) {
            createdProp = await createEditProposalTx(tx, {
              userId: params.userId,
              timelineId: context.timeline.id,
              instruction: params.prompt,
              selection: (params.selectionContext as any) ?? {},
            }).catch((err: any) => {
              if (err?.message) {
                clarifications.push(String(err.message));
              }
              return null;
            });
            if (createdProp) {
              executedResults.proposal = createdProp;
            }
          }
          actions.push({
            id: uid('act'),
            intent,
            title: createdProp
              ? `Apply Selective Reversible Edit Proposal (${createdProp.summary || intent})`
              : 'Propose Selective Reversible Timeline Patch',
            description: 'Applies reversible EditProposal scoped strictly to the targeted scenes/clips/time range and recalculates affected DAG nodes.',
            studioTab: 'timeline',
            endpoint: createdProp
              ? `/api/edit/proposals/${createdProp.id}/apply`
              : `/api/edit/timelines/${context.timeline.id}/proposals`,
            method: 'POST',
            payload: createdProp
              ? { executeSelective: true }
              : {
                  instruction: params.prompt,
                  selection: params.selectionContext ?? {},
                },
            requiresConfirmation: true,
            estimatedCreditCost: 0,
            willChange: ['Targeted timeline track/clips only'],
            willRemainUnchanged: ['Unselected scenes and cached DAG nodes'],
            requiresApprovalAfter: !createdProp,
          });
          targetScopeSummary.willChange.push('Selected timeline tracks/ranges only');
          targetScopeSummary.willRemainUnchanged.push('Unselected scenes and cached upstream nodes');
        }
      } else if (intent === 'repurpose_shorts') {
        actions.push({
          id: uid('act'),
          intent: 'repurpose_shorts',
          title: `Extract ${parsed.clipsRequestedCount ?? 3} Short Highlight Clips`,
          description: 'Identifies high-energy/top-ranked moments from analyzed source media and prepares vertical highlight cut candidates.',
          studioTab: 'timeline',
          endpoint: `/api/edit/projects/${context.project?.id ?? ''}/repurpose-shorts`,
          method: 'POST',
          payload: { count: parsed.clipsRequestedCount ?? 3, aspectRatio: '9:16' },
          requiresConfirmation: true,
          estimatedCreditCost: 0,
          willChange: ['Repurpose candidate clip revisions'],
          willRemainUnchanged: ['Master timeline'],
          requiresApprovalAfter: true,
        });
      } else if (intent === 'execute_edit_render') {
        if (!context.latestApproval) {
          clarifications.push('Cannot start deterministic edit execution until the current Edit Storyboard and immutable Edit Manifest are explicitly approved.');
        } else if (!getEditWorkerStatus().workerEnabled) {
          clarifications.push(RENDERING_UNAVAILABLE_MESSAGE);
        } else {
          actions.push({
            id: uid('act'),
            intent: 'execute_edit_render',
            title: 'Execute Approved Edit Manifest',
            description: 'Queues deterministic cloud edit processing followed by strict technical + editorial QA.',
            studioTab: 'preview',
            endpoint: `/api/edit/projects/${context.project?.id ?? ''}/jobs/execute`,
            method: 'POST',
            payload: { manifestId: context.latestApproval.manifest_id, approvalId: context.latestApproval.id },
            requiresConfirmation: true,
            estimatedCreditCost: 2,
            willChange: ['New EditJob execution & VerifiedDraft preview'],
            willRemainUnchanged: ['Original assets and prior verified drafts'],
            requiresApprovalAfter: false,
          });
        }
      } else if (intent === 'export_social_versions') {
        actions.push({
          id: uid('act'),
          intent: 'export_social_versions',
          title: `Export ${parsed.targetPlatform ?? 'Platform'} Social Version`,
          description: 'Renders platform-specific safe-zone framing and loudness-compliant export from Verified Draft.',
          studioTab: 'exports',
          endpoint: `/api/edit/projects/${context.project?.id ?? ''}/exports`,
          method: 'POST',
          payload: { platform: parsed.targetPlatform ?? 'youtube_shorts' },
          requiresConfirmation: true,
          estimatedCreditCost: 0,
          willChange: ['New platform export artifact'],
          willRemainUnchanged: ['Verified Draft and source footage'],
          requiresApprovalAfter: false,
        });
      }
    }

    if (parsed.intents.includes('clarify_missing_input') || missingInputs.length > 0) {
      clarifications.push(
        missingInputs.length > 0
          ? 'Upload raw footage, B-roll, or a reference video first so FRAMORA can ground cut points in real measured timestamps.'
          : 'Clarify your editing goal: e.g., pacing target, aspect ratio (9:16, 16:9, 1:1), reference style, or target timeline selection.',
      );
    }

    if (params.conversationId) {
      const existingSess = await tx.get<{ id: string; intent_history_json: any }>(
        `SELECT id, intent_history_json FROM em_orchestrator_sessions WHERE user_id = ? AND conversation_id = ?`,
        [params.userId, params.conversationId],
      );
      const prevHist = Array.isArray(existingSess?.intent_history_json)
        ? existingSess.intent_history_json
        : typeof existingSess?.intent_history_json === 'string'
          ? JSON.parse(existingSess.intent_history_json)
          : [];
      const nextHist = [...prevHist.slice(-19), { runId, prompt: params.prompt.slice(0, 240), intents: parsed.intents, at: now() }];

      if (existingSess) {
        await tx.run(
          `UPDATE em_orchestrator_sessions
           SET project_id = ?, active_mode = 'edit', selected_targets_json = ?, intent_history_json = ?, active_proposals_json = ?, context_snapshot_json = ?, updated_at = ?
           WHERE id = ?`,
          [
            context.project?.id ?? null,
            JSON.stringify(params.selectionContext ?? {}),
            JSON.stringify(nextHist),
            JSON.stringify(actions),
            JSON.stringify(context),
            now(),
            existingSess.id,
          ],
        );
      } else {
        await tx.run(
          `INSERT INTO em_orchestrator_sessions
           (id, user_id, conversation_id, project_id, active_mode, selected_targets_json, intent_history_json, active_proposals_json, context_snapshot_json, updated_at)
           VALUES (?, ?, ?, ?, 'edit', ?, ?, ?, ?, ?)`,
          [
            uid('emos'),
            params.userId,
            params.conversationId,
            context.project?.id ?? null,
            JSON.stringify(params.selectionContext ?? {}),
            JSON.stringify(nextHist),
            JSON.stringify(actions),
            JSON.stringify(context),
            now(),
          ],
        );
      }
    }

    return {
      runId,
      mode: 'edit' as const,
      intents: parsed.intents,
      context,
      actions,
      clarifications,
      executedResults,
      targetScopeSummary,
      agentExecutionId: analyst.executionId,
    };
  } finally {
    activeEditAbortControllers.delete(runId);
  }
}

export class EditModeResponder implements AssistantResponder {
  async generateResponse(prompt: string, context: ResponderContext): Promise<ResponderResult> {
    const preExecutedResults: Record<string, any> = {};
    let uninspectedIds: string[] = [];
    let attachedReferenceIds: Array<{ assetId: string; role: 'overall' }> = [];

    if (context.projectId && context.attachments && context.attachments.length > 0) {
      const intake = await withTransaction(
        { tenantId: context.userId, userId: context.userId, roleContext: 'api', purpose: 'edit_composer_media_intake' },
        async (tx) => {
          const toAnalyze: string[] = [];
          const refs: Array<{ assetId: string; role: 'overall' }> = [];
          let refsRightsConfirmed = true;
          for (const aid of context.attachments!) {
            const asset = await tx.get<any>(`SELECT * FROM project_assets WHERE id = ? AND user_id = ?`, [aid, context.userId]);
            if (!asset) continue;
            const role = mapAssetToEditRole(asset, context.attachmentRoles?.[aid]);
            const registered = await registerEditMediaTx(tx, {
              userId: context.userId,
              projectId: context.projectId,
              assetId: aid,
              mediaRole: role,
              rightsConfirmed: Boolean(context.attachmentRightsConfirmed?.[aid]),
            }).catch(() => null);
            if (registered && registered.inspection_status !== 'ready') {
              toAnalyze.push(aid);
            }
            if (role === 'reference_video' || role === 'reference_image') {
              if (!registered || !registered.rights_confirmed) refsRightsConfirmed = false;
              refs.push({ assetId: aid, role: 'overall' });
            }
          }
          return { toAnalyze, refs, refsRightsConfirmed };
        },
      );
      uninspectedIds = intake.toAnalyze;
      attachedReferenceIds = intake.refsRightsConfirmed ? intake.refs : [];
    }

    const prelimIntents = classifyEditPrompt(prompt, context.selectionContext).intents;
    if (context.projectId && uninspectedIds.length === 0 && prelimIntents.includes('analyze_footage')) {
      const pendingRows = await withTransaction(
        { tenantId: context.userId, userId: context.userId, roleContext: 'api', purpose: 'edit_find_pending_media' },
        (tx) =>
          tx.all<{ asset_id: string }>(
            `SELECT asset_id FROM em_project_media
             WHERE project_id = ? AND user_id = ? AND rights_confirmed = TRUE AND inspection_status IN ('pending', 'failed')
             LIMIT 12`,
            [context.projectId, context.userId],
          ),
      );
      uninspectedIds = pendingRows.map((r) => r.asset_id);
    }

    if (context.projectId && uninspectedIds.length > 0) {
      const analyzed = await analyzeProjectMediaOutsideTx({
        userId: context.userId,
        projectId: context.projectId,
        assetIds: uninspectedIds,
      }).catch(() => []);
      if (analyzed.length > 0) {
        preExecutedResults.analyzedMedia = analyzed;
      }
    }

    if (
      context.projectId &&
      attachedReferenceIds.length > 0 &&
      prelimIntents.includes('analyze_reference_style')
    ) {
      const refOut = await analyzeReferenceStyleOutsideTx({
        userId: context.userId,
        projectId: context.projectId,
        name: `Reference Style (${new Date().toLocaleDateString()})`,
        references: attachedReferenceIds,
        rightsConfirmed: true,
      }).catch(() => null);
      if (refOut?.style) {
        preExecutedResults.styleRecipe = {
          id: refOut.style.id,
          name: refOut.style.name,
          revisionId: refOut.revision?.id,
        };
      }
    }

    const responderOut = await withTransaction(
      { tenantId: context.userId, userId: context.userId, roleContext: 'api', purpose: 'edit_mode_responder' },
      async (tx) => {
        const out = await runEditModeOrchestratorTx(tx, {
          userId: context.userId,
          userEmail: '',
          conversationId: context.conversationId,
          projectId: context.projectId,
          prompt,
          selectionContext: context.selectionContext,
          aspectRatio: context.aspectRatio,
          attachments: context.attachments,
          attachmentRoles: context.attachmentRoles,
          attachmentRightsConfirmed: context.attachmentRightsConfirmed,
          autoExecuteSafeActions: true,
          preExecutedResults,
        });
        const projectsList = await listEditProjectsForPickerTx(tx, context.userId);
        const resolvedPid = out.context.project?.id ?? null;
        const mediaRows = resolvedPid ? await getEditProjectMediaRowsTx(tx, context.userId, resolvedPid) : [];
        const segments = resolvedPid
          ? await tx.all<any>(
              `SELECT * FROM em_media_segments WHERE project_id = ? AND user_id = ? ORDER BY quality_score DESC, segment_index ASC`,
              [resolvedPid, context.userId],
            )
          : [];
        const transcripts = resolvedPid
          ? await tx.all<any>(
              `SELECT * FROM em_transcripts WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC`,
              [resolvedPid, context.userId],
            )
          : [];
        const styleLibrary = await tx.all<any>(
          `SELECT * FROM em_style_recipes WHERE user_id = ? ORDER BY is_archived ASC, updated_at DESC LIMIT 24`,
          [context.userId],
        );
        const targetStyleId =
          out.executedResults.styleRecipe?.id ||
          out.context.activeStyleRecipe?.id ||
          styleLibrary.find((s) => !s.is_archived)?.id ||
          null;
        let activeStyleDetail: { style: any; revisions: any[] } | null = null;
        if (targetStyleId) {
          const styleRow = await tx.get<any>(`SELECT * FROM em_style_recipes WHERE id = ? AND user_id = ?`, [
            targetStyleId,
            context.userId,
          ]);
          if (styleRow) {
            const revs = await tx.all<any>(
              `SELECT * FROM em_style_recipe_revisions WHERE style_recipe_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 20`,
              [styleRow.id, context.userId],
            );
            activeStyleDetail = { style: styleRow, revisions: revs };
          }
        }
        const activeBrief = resolvedPid
          ? await tx.get<any>(
              `SELECT * FROM em_edit_briefs WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
              [resolvedPid, context.userId],
            )
          : null;
        const activeStoryboard = resolvedPid
          ? await tx.get<any>(
              `SELECT * FROM em_edit_storyboards WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
              [resolvedPid, context.userId],
            )
          : null;
        const latestStoryboardRev = activeStoryboard?.current_revision_id
          ? await tx.get<any>(
              `SELECT * FROM em_edit_storyboard_revisions WHERE id = ? AND user_id = ?`,
              [activeStoryboard.current_revision_id, context.userId],
            )
          : null;
        const storyboardRevisions = activeStoryboard
          ? await tx.all<any>(
              `SELECT id, revision_number, edit_source, change_summary, content_hash, approved_at, created_at
               FROM em_edit_storyboard_revisions
               WHERE storyboard_id = ? AND user_id = ?
               ORDER BY revision_number DESC LIMIT 20`,
              [activeStoryboard.id, context.userId],
            )
          : [];
        const latestManifest = resolvedPid
          ? await tx.get<any>(
              `SELECT * FROM em_edit_manifests WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
              [resolvedPid, context.userId],
            )
          : null;
        const latestApproval = resolvedPid
          ? await tx.get<any>(
              `SELECT * FROM em_manifest_approvals WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
              [resolvedPid, context.userId],
            )
          : null;
        const latestGraph = latestApproval?.manifest_id
          ? await tx.get<any>(
              `SELECT id, graph_hash, nodes_json, status FROM em_edit_graphs WHERE manifest_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1`,
              [latestApproval.manifest_id, context.userId],
            )
          : null;
        const rawEditJobs = resolvedPid
          ? await tx.all<any>(
              `SELECT * FROM em_edit_jobs WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 10`,
              [resolvedPid, context.userId],
            )
          : [];
        const editJobs = rawEditJobs.map((j) => ({
          ...j,
          downloadUrl:
            j.status === 'verified_draft' && j.output_asset_id
              ? generateSignedAssetUrl(j.output_asset_id, context.userId, 1800)
              : null,
        }));
        const activeTimeline = resolvedPid
          ? await tx.get<any>(
              `SELECT * FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`,
              [resolvedPid, context.userId],
            )
          : null;
        const timelineRevisions = activeTimeline?.id
          ? await tx.all<any>(
              `SELECT * FROM em_timeline_revisions WHERE timeline_id = ? ORDER BY revision_number DESC LIMIT 20`,
              [activeTimeline.id],
            )
          : [];
        const timelineProposals = activeTimeline?.id
          ? await tx.all<any>(
              `SELECT * FROM em_edit_proposals WHERE timeline_id = ? ORDER BY created_at DESC LIMIT 20`,
              [activeTimeline.id],
            )
          : [];
        const cacheEntries = resolvedPid
          ? await tx.all<any>(
              `SELECT id, node_type, node_version, input_fingerprint, output_checksum FROM em_edit_node_cache WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 60`,
              [resolvedPid, context.userId],
            )
          : [];
        const rawExports = resolvedPid
          ? await tx.all<any>(
              `SELECT * FROM em_platform_exports WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30`,
              [resolvedPid, context.userId],
            )
          : [];
        const platformExports = rawExports.map((e: any) => ({
          ...e,
          downloadUrl: e.status === 'completed' && e.output_asset_id ? generateSignedAssetUrl(e.output_asset_id, context.userId, 1800) : null,
        }));
        const workerStatus = getEditWorkerStatus();
        const readinessAudit = resolvedPid
          ? await getEditReadinessAndSecurityAuditTx(tx, {
              userId: context.userId,
              projectId: resolvedPid,
              workerStatus,
            })
          : null;
        let shortsCandidates: any[] = [];
        let beatSource: { id: string; storage_key: string | null; original_name: string } | null = null;
        if (resolvedPid) {
          try {
            const rep = await repurposeLongVideoToShortsTx(tx, {
              userId: context.userId,
              projectId: resolvedPid,
              count: 4,
              aspectRatio: '9:16',
              clipDurationSec: 15,
            });
            shortsCandidates = rep.candidates;
          } catch {
            shortsCandidates = [];
          }
          const bs =
            mediaRows.find((m: any) => m.media_role === 'music') ||
            mediaRows.find((m: any) => ['raw_footage', 'existing_framora_video', 'flattened_video'].includes(String(m.media_role)));
          if (bs?.asset_id) {
            const assetRow = await tx.get<any>(`SELECT id, storage_key, original_name FROM project_assets WHERE id = ? AND user_id = ?`, [
              bs.asset_id,
              context.userId,
            ]);
            if (assetRow) {
              beatSource = {
                id: String(assetRow.id),
                storage_key: assetRow.storage_key ?? null,
                original_name: String(assetRow.original_name || assetRow.id),
              };
            }
          }
        }
        return {
          out,
          projectsList,
          mediaRows,
          segments,
          transcripts,
          styleLibrary,
          activeStyleDetail,
          activeBrief: activeBrief ?? null,
          activeStoryboard: activeStoryboard ?? null,
          latestStoryboardRev: latestStoryboardRev ?? null,
          storyboardRevisions,
          latestManifest: latestManifest ?? null,
          latestApproval: latestApproval ?? null,
          latestGraph: latestGraph ?? null,
          editJobs,
          activeTimeline: activeTimeline ?? null,
          timelineRevisions,
          timelineProposals,
          cacheEntries,
          platformExports,
          readinessAudit,
          workerStatus,
          shortsCandidates,
          beatSource,
        };
      },
    );

    const {
      out,
      projectsList,
      mediaRows,
      segments,
      transcripts,
      styleLibrary,
      activeStyleDetail,
      activeBrief,
      activeStoryboard,
      latestStoryboardRev,
      storyboardRevisions,
      latestManifest,
      latestApproval,
      latestGraph,
      editJobs,
      activeTimeline,
      timelineRevisions,
      timelineProposals,
      cacheEntries,
      platformExports,
      readinessAudit,
      workerStatus,
      shortsCandidates,
      beatSource,
    } = responderOut;
    const asksBeatCheck =
      /\b(beat|tempo|bpm|sync|repurpose|shorts?|intelligence|pacing|best take|unused|reframe|recommend)\b/i.test(prompt);
    const beatAnalysis =
      asksBeatCheck && beatSource ? await analyzeAudioBeatsOutsideTx({ asset: beatSource }) : null;
    const generativeArtifacts = buildServerEditGenerativeArtifacts({
      conversationId: context.conversationId || 'edit',
      userPrompt: prompt,
      activeProject: out.context.project
        ? {
            id: out.context.project.id,
            name: out.context.project.name,
            aspect_ratio: out.context.project.aspect_ratio,
            target_duration_sec: (out.context.project as any).target_duration_sec ?? 30,
          }
        : null,
      projectsList,
      mediaRows,
      segments,
      transcripts,
      searchMatches: Array.isArray(out.executedResults.searchMatches) ? out.executedResults.searchMatches : undefined,
      searchQuery: prompt,
      justAnalyzed: Boolean(out.executedResults.analyzedMedia?.length),
      styleLibrary,
      activeStyleDetail,
      justExtractedStyle: Boolean(out.executedResults.styleRecipe),
      activeBrief,
      activeStoryboard,
      latestStoryboardRev,
      storyboardRevisions,
      latestManifest,
      latestApproval,
      latestGraph,
      editJobs,
      originalSources: mediaRows
        .filter((m: any) => ['raw_footage', 'existing_framora_video', 'flattened_video', 'b_roll'].includes(String(m.media_role)))
        .slice(0, 12)
        .map((m: any) => ({
          assetId: String(m.asset_id),
          originalName: String(m.original_name || m.asset_id),
          mediaRole: String(m.media_role || 'raw_footage'),
          streamUrl: generateSignedAssetUrl(String(m.asset_id), context.userId, 1800),
        })),
      workerStatus,
      justGeneratedPlan: Boolean(out.executedResults.storyboard),
      justPatchedStoryboard: Boolean(out.executedResults.patchedStoryboard),
      activeTimeline,
      timelineRevisions,
      timelineProposals,
      activeSelection: context.selectionContext ?? null,
      justCreatedProposal: Boolean(out.executedResults.proposal),
      cacheEntries,
      beatAnalysis,
      shortsCandidates,
      platformExports,
      readinessAudit,
      intents: out.intents,
      hasAttachments: Boolean(context.attachments && context.attachments.length > 0),
      clarifications: out.clarifications,
    });

    const lines: string[] = [
      `### FRAMORA Edit Mode Orchestration`,
      `**Project Stage:** \`${out.context.currentStage}\` · **Media Assets:** ${out.context.mediaCount} (${out.context.analyzedMediaCount} inspected) · **Style Recipes:** ${out.context.styleRecipesCount}`,
      ...(out.context.activeStyleRecipe
        ? [`- **Active Applied Style Recipe:** \`${out.context.activeStyleRecipe.name}\` (${out.context.activeStyleRecipe.application_mode}) — color grade, cut pacing & transitions apply directly to your raw video.`]
        : []),
      '',
    ];

    if (out.executedResults.analyzedMedia?.length) {
      lines.push(`- **Footage Inspected (${out.executedResults.analyzedMedia.length} assets):** FFprobe stream telemetry, scene cuts, silences, and best-take rankings computed.`);
    }
    if (out.executedResults.styleRecipe) {
      lines.push(`- **Editing Style Recipe Extracted:** Saved \`${out.executedResults.styleRecipe.name}\` from attached reference material.`);
    }
    if (out.executedResults.searchMatches?.length) {
      lines.push(`- **Media Search Matches (${out.executedResults.searchMatches.length}):** Located matching segments and timestamps in your footage.`);
    }
    if (out.executedResults.patchedStoryboard) {
      lines.push(
        `- **Storyboard Updated via Chat (Rev #${out.executedResults.patchedStoryboard.revisionNumber}):** ${out.executedResults.patchedStoryboard.summary} — review updated hierarchy & approve exact hash \`${String(out.executedResults.patchedStoryboard.storyboardHash || '').slice(0, 12)}\`.`,
      );
    } else if (out.executedResults.storyboard) {
      lines.push(
        `- **Edit Director Plan & Storyboard Drafted (${out.executedResults.storyboard.shotsCount ?? out.executedResults.storyboard.scenesCount} shots · ${out.executedResults.storyboard.brollMatchesCount ?? 0} B-roll match(es) · Rev #${out.executedResults.storyboard.revisionNumber}):** Review shots, lock nodes, or approve the exact revision hash inline above.`,
      );
    }
    if (out.executedResults.proposal) {
      const p = out.executedResults.proposal;
      lines.push(
        `- **Selective Reversible Proposal Created (${p.affectedNodeIds?.length ?? 0} affected vs ${p.preservedNodeIds?.length ?? 0} preserved node(s)):** ${p.summary || 'Reversible timeline change'} — review and **Apply Proposal** or **Reject** inside the timeline artifact above.`,
      );
    }

    if (out.context.hasFlattenedVideo) {
      lines.push(
        `> **Note on Flattened Video:** This project includes flattened imported video. Original editable internal layers cannot be reconstructed unless independently provided; edits apply surface cuts, overlays, captions, color, and audio non-destructively.`,
        '',
      );
    }

    if (out.clarifications.length > 0) {
      lines.push('**Needs Clarification / Precondition:**');
      for (const q of out.clarifications) lines.push(`- ${q}`);
      lines.push('');
    }

    if (out.actions.length > 0) {
      lines.push('**Edit Workflow Actions:**');
      for (const a of out.actions) {
        lines.push(`- **${a.title}** — ${a.description}`);
      }
      if (out.targetScopeSummary.willChange.length > 0) {
        lines.push('', `**Target Scope:** Changes \`${out.targetScopeSummary.willChange.join(', ')}\`; Preserves \`${out.targetScopeSummary.willRemainUnchanged.join(', ')}\`.`);
      }
    } else if (out.clarifications.length === 0) {
      lines.push('Attach footage, audio, or captions with **+** below, manage roles in the interactive intake artifact above, or describe your target cut and pacing.');
    }

    return {
      content: lines.join('\n'),
      structured_parts: {
        aspectRatio: out.context.project?.aspect_ratio || context.aspectRatio || '9:16',
        suggestedActions: out.actions.map((a) => a.title),
        missingInformation: out.clarifications,
        executedResults: out.executedResults,
        proposedActions: out.actions,
        generativeArtifacts,
        analysis: {
          mode: 'edit',
          runId: out.runId,
          intents: out.intents,
          proposedActions: out.actions,
          executedResults: out.executedResults,
          editContext: out.context,
          targetScopeSummary: out.targetScopeSummary,
        },
        thinking: {
          content: `Edit Mode Orchestrator analyzed project context (${out.context.currentStage}), classified intents [${out.intents.join(', ')}], and prepared interactive chat artifacts without triggering unapproved renders.`,
          isExpanded: false,
        },
      },
      metadata: {
        composerMode: 'edit',
        runId: out.runId,
        intents: out.intents,
      },
    };
  }
}
