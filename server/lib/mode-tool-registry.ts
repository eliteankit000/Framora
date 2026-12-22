import { now, uid, type TxClient } from '../db.ts';
import type { SessionUser } from './auth.ts';
import { resolveCreateModeAccessTx } from './create-mode/access.ts';
import { resolveCreateContextTx } from './create-mode/orchestrator.ts';
import { resolveEditModeAccessTx } from './edit-mode/access.ts';
import { resolveEditContextTx } from './edit-mode/orchestrator.ts';
import { resolveReverseEngineeringAccessTx } from './reverse-engineering/access.ts';

export type ProductionMode = 'create' | 'edit' | 'reverse_engineering';

export const DEFAULT_PRODUCTION_MODE: ProductionMode = 'create';

export interface ModeToolRegistry {
  create: string[];
  edit: string[];
  reverse_engineering: string[];
}

export const SHARED_CAPABILITIES = [
  'project_lookup',
  'artifact_retrieval',
  'conversation_history',
  'style_recipe_read',
] as const;

export const MODE_TOOL_REGISTRY: ModeToolRegistry = {
  create: [
    'research_topics',
    'idea_select',
    'brand_intelligence',
    'campaign_brief',
    'writing_style',
    'script_generate',
    'script_edit',
    'script_approve',
    'voiceover_generate',
    'visual_reference',
    'asset_library',
    'storyboard_generate',
    'storyboard_edit',
    'production_graph_compile',
    'plan_approve',
    'render_execute',
    'render_status',
    'timeline_edit',
    'social_export',
    'project_overview',
  ],
  edit: [
    'analyze_footage',
    'search_media',
    'analyze_reference_style',
    'create_edit_brief',
    'generate_storyboard',
    'approve_edit_plan',
    'apply_cut_or_pacing',
    'match_broll',
    'remove_silences_fillers',
    'edit_captions',
    'edit_audio_mix',
    'color_grade',
    'selective_timeline_edit',
    'timeline_undo',
    'timeline_redo',
    'repurpose_shorts',
    'execute_edit_render',
    'export_social_versions',
  ],
  reverse_engineering: [
    'extract_style_from_references',
    'build_personal_template',
    'render_10s_preview',
    'refine_style_prompt',
    'compare_sources',
    'submit_for_public_catalog',
    'inspect_coverage_and_intelligence',
    'help_missing_references',
  ],
};

export interface ModeAnnouncement {
  type: 'mode_announcement';
  mode: ProductionMode;
  previousMode?: ProductionMode;
  conversationId: string;
  timestamp: string;
  headline: string;
  description: string;
  contextNote: string;
}

export const MODE_ANNOUNCEMENT_COPY: Record<
  ProductionMode,
  { headline: string; description: string; shortLabel: string; verbLabel: string }
> = {
  create: {
    headline: 'CREATE MODE ACTIVATED',
    description:
      'FRAMORA is ready to help you build a new video from an idea, script or creative brief.',
    shortLabel: 'Create',
    verbLabel: 'Create a new video from idea or script',
  },
  edit: {
    headline: 'EDIT MODE ACTIVATED',
    description:
      'FRAMORA is ready to analyze and edit your existing footage and video projects.',
    shortLabel: 'Edit',
    verbLabel: 'Edit existing footage and timeline',
  },
  reverse_engineering: {
    headline: 'REVERSE ENGINEERING MODE ACTIVATED',
    description:
      'FRAMORA is ready to analyze reference videos, extract their production style and build reusable style recipes.',
    shortLabel: 'Reverse',
    verbLabel: 'Analyze reference videos and extract style recipes',
  },
};

export function normalizeProductionMode(raw: unknown): ProductionMode {
  if (raw === 'edit') return 'edit';
  if (raw === 'reverse_engineering') return 'reverse_engineering';
  return 'create';
}

export function getToolRequiredMode(toolName: string): ProductionMode | 'shared' | null {
  if ((SHARED_CAPABILITIES as readonly string[]).includes(toolName)) return 'shared';
  if (MODE_TOOL_REGISTRY.create.includes(toolName)) return 'create';
  if (MODE_TOOL_REGISTRY.edit.includes(toolName)) return 'edit';
  if (MODE_TOOL_REGISTRY.reverse_engineering.includes(toolName)) return 'reverse_engineering';
  return null;
}

export function validateToolForMode(activeMode: ProductionMode, toolName: string): boolean {
  const reqMode = getToolRequiredMode(toolName);
  if (!reqMode) return false;
  if (reqMode === 'shared') return true;
  return reqMode === activeMode;
}

export function buildModeAnnouncement(
  mode: ProductionMode,
  previousMode: ProductionMode | undefined,
  conversationId: string,
  timestamp: string,
): ModeAnnouncement {
  const copy = MODE_ANNOUNCEMENT_COPY[mode];
  return {
    type: 'mode_announcement',
    mode,
    ...(previousMode ? { previousMode } : {}),
    conversationId,
    timestamp,
    headline: copy.headline,
    description: copy.description,
    contextNote: 'Your conversation and project context have been preserved.',
  };
}

export interface CrossModeMismatchResult {
  mismatch: boolean;
  requiredMode?: ProductionMode;
  reason?: string;
  operationSummary?: string;
}

export function detectCrossModeMismatch(
  activeMode: ProductionMode,
  prompt: string,
  signals?: { hasSelectionClips?: boolean; hasEditAttachments?: boolean; hasRefAttachments?: boolean },
): CrossModeMismatchResult {
  const lower = (prompt || '').toLowerCase();

  const wantsEditOnly =
    /\b(remove\s+(?:unnecessary\s+)?(?:pauses|silences?|filler\s*words?)|silences?\s+from\s+(?:my\s+)?footage|analyze\s+my\s+(?:uploaded\s+)?footage|my\s+uploaded\s+footage|raw\s+footage|repurpose\s+(?:this|my)\s+(?:video|footage)|timeline\s+(?:undo|redo))\b/i.test(
      lower,
    ) || Boolean(signals?.hasEditAttachments);

  const wantsReverseOnly =
    /\b(reverse[\s-]?engineer|extract\s+(?:its\s+|the\s+|this\s+)?(?:complete\s+|visual\s+)?(?:style|recipe|14[\s-]?domain)|render\s+(?:a\s+)?10s\s+(?:sample|demo|preview)\s+style)\b/i.test(
      lower,
    );

  const wantsCreateFromScratch =
    /\b(write\s+(?:a\s+)?(?:\d+[\s-]?word\s+)?script|research\s+trending\s+topics|find\s+\d+\s+trending|create\s+(?:a\s+)?(?:new\s+)?(?:2d|3d|cinematic)?\s*animation\s+about|generate\s+voiceover\s+for\s+my\s+script)\b/i.test(
      lower,
    );

  if (activeMode === 'create') {
    if (wantsEditOnly) {
      return {
        mismatch: true,
        requiredMode: 'edit',
        operationSummary: 'Analyzing and cutting uploaded raw footage',
        reason:
          'Editing uploaded raw footage, removing silences/pauses, or managing raw-footage B-roll belongs to **Edit Mode**. Switch to Edit Mode to run Edit tools cleanly while preserving your project and conversation.',
      };
    }
    if (wantsReverseOnly || signals?.hasRefAttachments) {
      return {
        mismatch: true,
        requiredMode: 'reverse_engineering',
        operationSummary: 'Analyzing reference videos to extract a reusable style recipe',
        reason:
          'Extracting a 14-domain style profile or building style recipes from reference media belongs to **Reverse Engineering Mode**. Switch modes to run reference analysis without losing your conversation.',
      };
    }
  } else if (activeMode === 'edit') {
    if (wantsReverseOnly && !wantsEditOnly) {
      return {
        mismatch: true,
        requiredMode: 'reverse_engineering',
        operationSummary: 'Extracting a standalone reusable style recipe',
        reason:
          'Full 14-domain style extraction and reusable recipe curation belongs to **Reverse Engineering Mode**. Switch modes cleanly or continue editing your footage here.',
      };
    }
    if (wantsCreateFromScratch && !wantsEditOnly) {
      return {
        mismatch: true,
        requiredMode: 'create',
        operationSummary: 'Creating a new script or researched video from scratch',
        reason:
          'Topic research and writing new video scripts from scratch belong to **Create Mode**. Switch to Create Mode cleanly without losing your uploaded footage.',
      };
    }
  } else if (activeMode === 'reverse_engineering') {
    if (wantsEditOnly && !wantsReverseOnly) {
      return {
        mismatch: true,
        requiredMode: 'edit',
        operationSummary: 'Cutting, trimming, and editing raw footage',
        reason:
          'Cutting pauses, managing B-roll, and editing your footage timeline belongs to **Edit Mode**. Switch to Edit Mode cleanly while keeping your extracted style recipes.',
      };
    }
    if (wantsCreateFromScratch && !wantsReverseOnly) {
      return {
        mismatch: true,
        requiredMode: 'create',
        operationSummary: 'Building a new video script or storyboard from an idea',
        reason:
          'Writing a new video script and generating scenes belongs to **Create Mode**. Switch to Create Mode cleanly and FRAMORA can apply your saved style recipes.',
      };
    }
  }

  return { mismatch: false };
}

export async function switchConversationModeTx(
  tx: TxClient,
  params: {
    user: Pick<SessionUser, 'id' | 'email' | 'role'>;
    conversationId: string;
    mode: ProductionMode;
  },
): Promise<
  | null
  | {
      mode: ProductionMode;
      previousMode: ProductionMode;
      changed: boolean;
      announcement: any | null;
      conversationId: string;
      projectId: string;
      allowedTools: string[];
      sharedCapabilities: readonly string[];
      context: any;
    }
> {
  if (params.mode === 'create') {
    const cmAccess = await resolveCreateModeAccessTx(tx, params.user);
    if (!cmAccess.authorized) {
      throw Object.assign(new Error(cmAccess.reason), {
        status: 403,
        code: 'CREATE_MODE_INTERNAL_ONLY',
      });
    }
  } else if (params.mode === 'edit') {
    const emAccess = await resolveEditModeAccessTx(tx, params.user);
    if (!emAccess.authorized) {
      throw Object.assign(new Error(emAccess.reason), {
        status: 403,
        code: 'EDIT_MODE_INTERNAL_ONLY',
      });
    }
  } else if (params.mode === 'reverse_engineering') {
    const reAccess = await resolveReverseEngineeringAccessTx(tx, params.user);
    if (!reAccess.authorized) {
      throw Object.assign(new Error(reAccess.reason), {
        status: 403,
        code: 'RE_MODE_INTERNAL_ONLY',
      });
    }
  }

  const conv = await tx.get<any>(
    `SELECT id, project_id, active_composer_mode FROM conversations WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [params.conversationId, params.user.id],
  );
  if (!conv) return null;

  const previousMode = normalizeProductionMode(conv.active_composer_mode);
  const changed = previousMode !== params.mode;
  const timestamp = now();

  let announcementRow: any = null;
  if (changed) {
    await tx.run(
      `UPDATE conversations SET active_composer_mode = ?, editing_mode = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
      [params.mode, params.mode === 'edit', timestamp, params.conversationId, params.user.id],
    );

    const announcement = buildModeAnnouncement(
      params.mode,
      previousMode,
      params.conversationId,
      timestamp,
    );
    const msgId = uid('msg');
    const contentText = `${announcement.headline}\n\n${announcement.description}\n\n${announcement.contextNote}`;

    await tx.run(
      `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, structured_parts, created_at, status)
       VALUES (?, ?, ?, 'system', ?, ?, ?, ?, 'sent')`,
      [
        msgId,
        params.conversationId,
        params.user.id,
        contentText,
        JSON.stringify({
          type: 'mode_announcement',
          mode: params.mode,
          previousMode,
          conversationId: params.conversationId,
          timestamp,
        }),
        JSON.stringify({ modeAnnouncement: announcement }),
        timestamp,
      ],
    );

    const inserted = await tx.get<any>(`SELECT * FROM conversation_messages WHERE id = ?`, [msgId]);
    if (inserted) {
      announcementRow = {
        ...inserted,
        metadata:
          typeof inserted.metadata === 'string'
            ? JSON.parse(inserted.metadata || '{}')
            : inserted.metadata || {},
        structured_parts:
          typeof inserted.structured_parts === 'string'
            ? JSON.parse(inserted.structured_parts || 'null')
            : inserted.structured_parts || null,
      };
    }

    await tx.run(
      `INSERT INTO audit_logs (id, actor_id, actor_email, action, entity_type, entity_id, details, created_at)
       VALUES (?, ?, ?, 'conversation.mode_switched', 'conversation', ?, ?, ?)`,
      [
        uid('aud'),
        params.user.id,
        params.user.email,
        params.conversationId,
        JSON.stringify({ previousMode, nextMode: params.mode, projectId: conv.project_id }),
        timestamp,
      ],
    );
  }

  const context =
    params.mode === 'edit'
      ? await resolveEditContextTx(tx, params.user.id, conv.project_id)
      : params.mode === 'create'
        ? await resolveCreateContextTx(tx, params.user.id, conv.project_id)
        : null;

  return {
    mode: params.mode,
    previousMode,
    changed,
    announcement: announcementRow,
    conversationId: params.conversationId,
    projectId: conv.project_id,
    allowedTools: MODE_TOOL_REGISTRY[params.mode],
    sharedCapabilities: SHARED_CAPABILITIES,
    context,
  };
}
