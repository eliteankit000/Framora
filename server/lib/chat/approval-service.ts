import { z } from 'zod';
import { db, now, uid } from '../../db.ts';
import { appendConversationEvent } from './event-store.ts';
import { collapseArtifactInConversation } from './policy-gate.ts';

export const approvalOptionSchema = z
  .object({
    key: z.enum(['1', '2', '3']),
    id: z.string().trim().min(1).max(80),
    label: z.string().trim().min(1).max(80),
    effect: z.string().trim().min(1).max(200),
  })
  .strict();

export const createApprovalSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    messageId: z.string().trim().min(1).max(160).nullable().optional(),
    runId: z.string().trim().min(1).max(160).nullable().optional(),
    artifactId: z.string().trim().min(1).max(160).nullable().optional(),
    projectId: z.string().trim().min(1).max(160).nullable().optional(),
    title: z.string().trim().min(1).max(160),
    actionSummary: z.string().trim().min(1).max(400),
    scope: z.string().trim().min(1).max(200),
    costEstimateLabel: z.string().trim().min(1).max(80).nullable().optional(),
    boundRevisionId: z.string().trim().min(1).max(160),
    boundContentHash: z.string().trim().min(4).max(160),
    expiresInSec: z.number().int().min(30).max(86_400).optional().default(1800),
    options: z.array(approvalOptionSchema).min(1).max(3).optional(),
  })
  .strict();

export type CreateApprovalInput = z.input<typeof createApprovalSchema>;

export interface StoredApprovalRecord {
  id: string;
  conversationId: string;
  messageId: string | null;
  runId: string | null;
  artifactId: string | null;
  projectId: string | null;
  title: string;
  actionSummary: string;
  scope: string;
  costEstimateLabel: string | null;
  boundRevisionId: string;
  boundContentHash: string;
  options: Array<{ key: '1' | '2' | '3'; id: string; label: string; effect: string }>;
  status: 'pending' | 'approved' | 'rejected' | 'expired' | 'stale' | 'cancelled';
  chosenOptionId: string | null;
  decidedByActorKind: 'user' | 'system' | null;
  expiresAt: string | null;
  decidedAt: string | null;
  createdAt: string;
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

function getCurrentProjectRevisionId(projectId: string | null, userId: string): string | null {
  if (!projectId) return null;
  const em = db
    .prepare(`SELECT current_revision_id FROM em_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`)
    .get(projectId, userId) as { current_revision_id: string | null } | undefined;
  if (em?.current_revision_id) return em.current_revision_id;
  const cm = db
    .prepare(`SELECT current_revision_id FROM cm_timelines WHERE project_id = ? AND user_id = ? ORDER BY updated_at DESC LIMIT 1`)
    .get(projectId, userId) as { current_revision_id: string | null } | undefined;
  return cm?.current_revision_id ?? null;
}

function rowToApproval(row: any): StoredApprovalRecord {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    messageId: row.message_id ?? null,
    runId: row.run_id ?? null,
    artifactId: row.artifact_id ?? null,
    projectId: row.project_id ?? null,
    title: String(row.title),
    actionSummary: String(row.action_summary),
    scope: String(row.scope),
    costEstimateLabel: row.cost_estimate_label ?? null,
    boundRevisionId: String(row.bound_revision_id),
    boundContentHash: String(row.bound_content_hash),
    options: safeJson(row.options, []),
    status: row.status,
    chosenOptionId: row.chosen_option_id ?? null,
    decidedByActorKind: row.decided_by_actor_kind ?? null,
    expiresAt: row.expires_at instanceof Date ? row.expires_at.toISOString() : (row.expires_at ? String(row.expires_at) : null),
    decidedAt: row.decided_at instanceof Date ? row.decided_at.toISOString() : (row.decided_at ? String(row.decided_at) : null),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

function updateEmbeddedApprovalArtifact(
  messageId: string | null | undefined,
  conversationId: string,
  approvalId: string,
  nextArtifactStatus: string,
  nextPayloadStatus: string,
  summaryLabel?: string,
  chosenOptionId?: string,
) {
  if (!messageId) return;
  const msg = db
    .prepare(`SELECT structured_parts FROM conversation_messages WHERE id = ? AND conversation_id = ?`)
    .get(messageId, conversationId) as { structured_parts: unknown } | undefined;
  if (!msg) return;
  const sp = safeJson<Record<string, any> | null>(msg.structured_parts, null);
  if (!sp || !Array.isArray(sp.generativeArtifacts)) return;
  const nextArts = sp.generativeArtifacts.map((a: any) =>
    a && a.type === 'approval_gate' && a.payload?.approvalId === approvalId
      ? {
          ...a,
          status: nextArtifactStatus,
          ...(summaryLabel ? { summaryLabel } : {}),
          payload: {
            ...a.payload,
            status: nextPayloadStatus,
            ...(chosenOptionId ? { chosenOptionId } : {}),
          },
        }
      : a,
  );
  db.prepare(`UPDATE conversation_messages SET structured_parts = ? WHERE id = ?`).run(
    JSON.stringify({ ...sp, generativeArtifacts: nextArts }),
    messageId,
  );
}

function syncApprovalLifecycle(row: any, userId: string): StoredApprovalRecord {
  const rec = rowToApproval(row);
  if (rec.status !== 'pending') return rec;

  const tsMs = Date.now();
  if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= tsMs) {
    db.prepare(`UPDATE conversation_approvals SET status = 'expired', updated_at = ? WHERE id = ?`).run(now(), rec.id);
    updateEmbeddedApprovalArtifact(rec.messageId, rec.conversationId, rec.id, 'stale', 'expired');
    return { ...rec, status: 'expired' };
  }

  if (rec.projectId) {
    const liveRev = getCurrentProjectRevisionId(rec.projectId, userId);
    if (liveRev && liveRev !== rec.boundRevisionId) {
      db.prepare(`UPDATE conversation_approvals SET status = 'stale', updated_at = ? WHERE id = ?`).run(now(), rec.id);
      updateEmbeddedApprovalArtifact(rec.messageId, rec.conversationId, rec.id, 'stale', 'stale');
      return { ...rec, status: 'stale' };
    }
  }
  return rec;
}

export function createConversationApproval(
  conversationId: string,
  userId: string,
  input: CreateApprovalInput,
): StoredApprovalRecord {
  const id = input.id || uid('apr');
  const ts = now();
  const expiresAt = new Date(Date.now() + (input.expiresInSec ?? 1800) * 1000).toISOString();
  const options =
    input.options && input.options.length > 0
      ? input.options
      : [
          { key: '1' as const, id: 'approve', label: 'Approve', effect: 'Executes this exact bound revision.' },
          { key: '2' as const, id: 'reject', label: 'Reject', effect: 'Cancels without modifying project state.' },
        ];

  db.prepare(
    `INSERT INTO conversation_approvals (
      id, conversation_id, user_id, message_id, run_id, artifact_id, project_id,
      title, action_summary, scope, cost_estimate_label,
      bound_revision_id, bound_content_hash, options, status,
      expires_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
  ).run(
    id,
    conversationId,
    userId,
    input.messageId ?? null,
    input.runId ?? null,
    input.artifactId ?? null,
    input.projectId ?? null,
    input.title,
    input.actionSummary,
    input.scope,
    input.costEstimateLabel ?? null,
    input.boundRevisionId,
    input.boundContentHash,
    JSON.stringify(options),
    expiresAt,
    ts,
    ts,
  );

  appendConversationEvent({
    conversationId,
    userId,
    runId: input.runId ?? null,
    messageId: input.messageId ?? null,
    type: 'approval.request',
    payload: {
      approvalId: id,
      title: input.title,
      actionSummary: input.actionSummary,
      scope: input.scope,
      costEstimateLabel: input.costEstimateLabel ?? undefined,
      revisionId: input.boundRevisionId,
      contentHash: input.boundContentHash,
      expiresAt,
      status: 'pending',
      options,
    },
  });

  return rowToApproval(db.prepare(`SELECT * FROM conversation_approvals WHERE id = ?`).get(id));
}

export function listConversationApprovals(conversationId: string, userId: string): StoredApprovalRecord[] {
  const rows = db
    .prepare(
      `SELECT * FROM conversation_approvals
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at DESC, id DESC LIMIT 50`,
    )
    .all(conversationId, userId) as any[];
  return rows.map((r) => syncApprovalLifecycle(r, userId));
}

export function decideConversationApproval(params: {
  conversationId: string;
  userId: string;
  approvalId: string;
  optionId: string;
  expectedRevisionId: string;
  expectedContentHash: string;
  actorKind: 'user' | 'ai' | 'model' | 'system';
}):
  | { ok: true; approval: StoredApprovalRecord }
  | { ok: false; status: number; code: string; error: string } {
  // Non-negotiable invariant: AI / model actors can NEVER approve or resolve on the user's behalf
  if (params.actorKind !== 'user') {
    return {
      ok: false,
      status: 403,
      code: 'AI_SELF_APPROVAL_FORBIDDEN',
      error: 'Only the authenticated user may approve or reject consequential actions.',
    };
  }

  const row = db
    .prepare(
      `SELECT * FROM conversation_approvals
       WHERE id = ? AND conversation_id = ? AND user_id = ?`,
    )
    .get(params.approvalId, params.conversationId, params.userId) as any;
  if (!row) {
    return { ok: false, status: 404, code: 'APPROVAL_NOT_FOUND', error: 'Approval not found.' };
  }

  const current = syncApprovalLifecycle(row, params.userId);
  if (current.status === 'expired') {
    return { ok: false, status: 409, code: 'APPROVAL_EXPIRED', error: 'This approval request has expired.' };
  }
  if (current.status === 'stale') {
    return {
      ok: false,
      status: 409,
      code: 'APPROVAL_STALE',
      error: 'Underlying revision changed; this approval is stale and cannot execute.',
    };
  }
  if (current.status !== 'pending') {
    return {
      ok: false,
      status: 409,
      code: 'APPROVAL_ALREADY_DECIDED',
      error: `Approval is already ${current.status}.`,
    };
  }

  // Exact revision + SHA-256 hash binding check
  if (
    params.expectedRevisionId !== current.boundRevisionId ||
    params.expectedContentHash !== current.boundContentHash
  ) {
    return {
      ok: false,
      status: 409,
      code: 'APPROVAL_REVISION_MISMATCH',
      error: 'Approval revision or content hash does not match the current bound proposal.',
    };
  }

  const chosen = current.options.find((o) => o.id === params.optionId);
  if (!chosen) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_APPROVAL_OPTION',
      error: 'Selected option is not offered by this approval prompt.',
    };
  }

  const nextStatus: StoredApprovalRecord['status'] =
    chosen.id === 'reject'
      ? 'rejected'
      : chosen.id === 'cancel'
        ? 'cancelled'
        : 'approved';
  const ts = now();

  db.prepare(
    `UPDATE conversation_approvals
     SET status = ?, chosen_option_id = ?, decided_by_actor_kind = 'user', decided_at = ?, updated_at = ?
     WHERE id = ? AND conversation_id = ? AND user_id = ?`,
  ).run(nextStatus, chosen.id, ts, ts, current.id, params.conversationId, params.userId);

  appendConversationEvent({
    conversationId: params.conversationId,
    userId: params.userId,
    runId: current.runId,
    messageId: current.messageId,
    type: 'approval.resolve',
    payload: {
      approvalId: current.id,
      status: nextStatus,
      chosenOptionId: chosen.id,
      revisionId: current.boundRevisionId,
      contentHash: current.boundContentHash,
    },
  });

  if (current.artifactId) {
    collapseArtifactInConversation({
      conversationId: params.conversationId,
      userId: params.userId,
      artifactId: current.artifactId,
      summaryLabel: `${nextStatus === 'approved' ? 'Approved' : nextStatus === 'cancelled' ? 'Cancelled' : 'Rejected'}: ${current.title}`,
      runId: current.runId,
    });
  }

  // Update embedded approval_gate payload inside message if present so reloads reflect final state
  updateEmbeddedApprovalArtifact(
    current.messageId,
    params.conversationId,
    current.id,
    'collapsed',
    nextStatus,
    `${nextStatus === 'approved' ? 'Approved' : nextStatus === 'cancelled' ? 'Cancelled' : 'Rejected'}: ${current.title}`,
    chosen.id,
  );

  return {
    ok: true,
    approval: rowToApproval(db.prepare(`SELECT * FROM conversation_approvals WHERE id = ?`).get(current.id)),
  };
}
