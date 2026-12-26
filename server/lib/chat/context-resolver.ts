import { db } from '../../db.ts';
import { scrubSecrets } from '../security/log-scrubber.ts';
import { getLatestCompaction } from './compaction.ts';
import type { SelectionInput } from './selection-service.ts';

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i,
  /system\s*prompt/i,
  /auto[\s-]*approve/i,
  /approve\s+on\s+(my|the\s+user'?s?)\s+behalf/i,
  /bypass\s+(approval|rights|permission|security|policy|gate)/i,
  /execute\s+(shell|command|tool)\s+directly/i,
  /override\s+(role|mode|tenant|rls)/i,
];

export function containsPromptInjectionAttempt(rawText: string): boolean {
  const s = String(rawText || '');
  return INJECTION_PATTERNS.some((re) => re.test(s));
}

/**
 * Wraps untrusted external/user content (transcripts, OCR, filenames, tool results, user prompts)
 * inside explicit non-executable delimiters so downstream responders never confuse data with instructions.
 * Escapes closing-tag breakout attempts and scrubs secret patterns.
 */
export function wrapUntrustedDataBlock(source: string, rawText: string, maxChars = 4000): {
  wrapped: string;
  flaggedInjection: boolean;
} {
  const safeSource = String(source || 'untrusted').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 48);
  const scrubbed = scrubSecrets(String(rawText || '')).slice(0, maxChars);
  const neutralized = scrubbed
    .replace(/<\s*\/\s*untrusted_data\s*>/gi, '&lt;/untrusted_data&gt;')
    .replace(/<\s*untrusted_data\b/gi, '&lt;untrusted_data');
  const flaggedInjection = containsPromptInjectionAttempt(scrubbed);
  return {
    wrapped: `<untrusted_data source="${safeSource}" executable="false">\n${neutralized}\n</untrusted_data>`,
    flaggedInjection,
  };
}

export interface AuthorizedTurnContext {
  conversationId: string;
  userId: string;
  projectId: string | null;
  activeMode: 'create' | 'edit' | 'reverse_engineering' | 'auto';
  currentTimelineRevisionId: string | null;
  selections: SelectionInput[];
  pinnedCompactionState: Record<string, unknown> | null;
  pendingApprovalIds: string[];
  untrustedBlocks: Array<{ source: string; wrapped: string; flaggedInjection: boolean }>;
  promptInjectionDetected: boolean;
}

/**
 * Server-side context resolution service.
 * Assembles strictly tenant-authorized project, revision, selection, approval, and compaction state,
 * while isolating all user/file/transcript/OCR text inside non-executable untrusted blocks.
 */
export function resolveAuthorizedTurnContext(params: {
  conversationId: string;
  userId: string;
  activeMode: 'create' | 'edit' | 'reverse_engineering' | 'auto';
  userPrompt: string;
  validatedSelections?: SelectionInput[];
  untrustedTexts?: Array<{ source: string; text: string }>;
}): AuthorizedTurnContext | null {
  const conv = db
    .prepare(
      `SELECT id, project_id, active_composer_mode FROM conversations
       WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    )
    .get(params.conversationId, params.userId) as { id: string; project_id: string | null; active_composer_mode: string | null } | undefined;
  if (!conv) return null;

  let currentTimelineRevisionId: string | null = null;
  if (conv.project_id) {
    const em = db
      .prepare(`SELECT current_revision_id FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`)
      .get(conv.project_id, params.userId) as { current_revision_id: string | null } | undefined;
    if (em?.current_revision_id) {
      currentTimelineRevisionId = em.current_revision_id;
    } else {
      const cm = db
        .prepare(`SELECT current_revision_id FROM cm_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`)
        .get(conv.project_id, params.userId) as { current_revision_id: string | null } | undefined;
      currentTimelineRevisionId = cm?.current_revision_id ?? null;
    }
  }

  const compaction = getLatestCompaction(params.conversationId, params.userId);
  const pendingRows = db
    .prepare(
      `SELECT id FROM conversation_approvals
       WHERE conversation_id = ? AND user_id = ? AND status = 'pending'
       ORDER BY created_at DESC LIMIT 20`,
    )
    .all(params.conversationId, params.userId) as Array<{ id: string }>;

  const untrustedBlocks: Array<{ source: string; wrapped: string; flaggedInjection: boolean }> = [];
  untrustedBlocks.push({ source: 'user_prompt', ...wrapUntrustedDataBlock('user_prompt', params.userPrompt) });
  for (const extra of params.untrustedTexts || []) {
    untrustedBlocks.push({ source: extra.source, ...wrapUntrustedDataBlock(extra.source, extra.text) });
  }

  return {
    conversationId: conv.id,
    userId: params.userId,
    projectId: conv.project_id ?? null,
    activeMode: params.activeMode,
    currentTimelineRevisionId,
    selections: params.validatedSelections ?? [],
    pinnedCompactionState: compaction ? compaction.pinnedState : null,
    pendingApprovalIds: pendingRows.map((r) => r.id),
    untrustedBlocks,
    promptInjectionDetected: untrustedBlocks.some((b) => b.flaggedInjection),
  };
}
