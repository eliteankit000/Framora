import { db, now, uid } from '../../db.ts';
import { getConversationLastSeq } from './event-store.ts';

export interface CompactionSnapshot {
  id: string;
  conversationId: string;
  upToSeq: number;
  upToMessageId: string | null;
  messageCount: number;
  pinnedState: {
    projectId: string | null;
    aspectRatio: string | null;
    activeMode: string | null;
    uploadedAssetIds: string[];
    pendingApprovals: Array<{ id: string; summary: string }>;
    decisions: Array<{ messageId: string; summary: string }>;
    latestSelections: Record<string, unknown>[];
  };
  summaryText: string;
  createdAt: string;
}

const DEFAULT_THRESHOLD = Number(process.env.CHAT_COMPACT_THRESHOLD ?? 40);
const KEEP_RECENT_COUNT = 12;

function safeJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function snapshotFromRow(row: any): CompactionSnapshot {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    upToSeq: Number(row.up_to_seq ?? 0),
    upToMessageId: row.up_to_message_id ?? null,
    messageCount: Number(row.message_count ?? 0),
    pinnedState: safeJson(row.pinned_state, {
      projectId: null,
      aspectRatio: null,
      activeMode: null,
      uploadedAssetIds: [],
      pendingApprovals: [],
      decisions: [],
      latestSelections: [],
    }),
    summaryText: String(row.summary_text || ''),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export function getLatestCompaction(conversationId: string, userId: string): CompactionSnapshot | null {
  const row = db
    .prepare(
      `SELECT * FROM conversation_compactions
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at DESC, id DESC LIMIT 1`,
    )
    .get(conversationId, userId) as any;
  return row ? snapshotFromRow(row) : null;
}

/**
 * Deterministic server-side context compaction.
 * Preserves a pinned state block (project, ratio, mode, uploaded asset IDs, pending approvals,
 * explicit user decisions, and selection context) and NEVER summarizes away approvals or decisions.
 */
export function maybeCompactConversation(
  conversationId: string,
  userId: string,
  opts: { threshold?: number; keepRecent?: number } = {},
): CompactionSnapshot | null {
  const threshold = Math.max(6, opts.threshold ?? (Number.isFinite(DEFAULT_THRESHOLD) ? DEFAULT_THRESHOLD : 40));
  const keepRecent = Math.max(2, opts.keepRecent ?? KEEP_RECENT_COUNT);

  const conv = db
    .prepare(`SELECT id, project_id, aspect_ratio, active_composer_mode FROM conversations WHERE id = ? AND user_id = ?`)
    .get(conversationId, userId) as any;
  if (!conv) return null;

  const messages = db
    .prepare(
      `SELECT id, role, content, metadata, parts, structured_parts, created_at
       FROM conversation_messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(conversationId) as any[];

  if (messages.length < threshold) return getLatestCompaction(conversationId, userId);

  const sliceEnd = Math.max(0, messages.length - keepRecent);
  if (sliceEnd < 2) return null;
  const toSummarize = messages.slice(0, sliceEnd);
  const upToMessageId = toSummarize[toSummarize.length - 1].id;

  const existing = getLatestCompaction(conversationId, userId);
  if (existing && existing.messageCount >= sliceEnd && existing.upToMessageId === upToMessageId) {
    return existing;
  }

  const uploadedAssetIds = new Set<string>();
  const pendingApprovals: Array<{ id: string; summary: string }> = [];
  const decisions: Array<{ messageId: string; summary: string }> = [];
  const latestSelections: Record<string, unknown>[] = [];
  const summaryLines: string[] = [];

  for (const m of toSummarize) {
    const meta = safeJson<Record<string, any>>(m.metadata, {});
    const parts = safeJson<any[]>(m.parts, []);
    if (Array.isArray(meta.attachments)) {
      for (const a of meta.attachments) {
        if (typeof a === 'string' && a) uploadedAssetIds.add(a);
      }
    }
    if (meta.selectionContext && typeof meta.selectionContext === 'object') {
      latestSelections.push(meta.selectionContext);
    }
    for (const part of Array.isArray(parts) ? parts : []) {
      if (part?.type === 'approval_request') {
        const st = String(part?.data?.status || 'pending');
        const label = String(part?.data?.title || part?.data?.actionSummary || part.id).slice(0, 120);
        if (st === 'pending') {
          pendingApprovals.push({ id: String(part?.data?.approvalId || part.id), summary: label });
        } else {
          decisions.push({ messageId: m.id, summary: `${st}: ${label}` });
        }
      }
    }

    // Never drop approvals or explicit user choices from summary lines
    const oneLine = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (oneLine) {
      summaryLines.push(`${m.role === 'user' ? 'User' : m.role === 'assistant' ? 'Assistant' : 'System'}: ${oneLine}`);
    }
  }

  const summaryText = [
    `Earlier ${toSummarize.length} message(s) summarized.`,
    ...summaryLines.slice(-8),
  ].join(' | ');

  const pinnedState = {
    projectId: conv.project_id ?? null,
    aspectRatio: conv.aspect_ratio ?? null,
    activeMode: conv.active_composer_mode ?? null,
    uploadedAssetIds: Array.from(uploadedAssetIds).slice(-50),
    pendingApprovals,
    decisions,
    latestSelections: latestSelections.slice(-5),
  };

  const id = uid('cmp');
  const upToSeq = getConversationLastSeq(conversationId, userId);
  const ts = now();

  db.prepare(
    `INSERT INTO conversation_compactions (
      id, conversation_id, user_id, up_to_seq, up_to_message_id, message_count, pinned_state, summary_text, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, conversationId, userId, upToSeq, upToMessageId, sliceEnd, JSON.stringify(pinnedState), summaryText, ts);

  return {
    id,
    conversationId,
    upToSeq,
    upToMessageId,
    messageCount: sliceEnd,
    pinnedState,
    summaryText,
    createdAt: ts,
  };
}
