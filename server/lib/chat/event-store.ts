import { EventEmitter } from 'node:events';
import { db, now, uid } from '../../db.ts';
import { scrubSecrets } from '../security/log-scrubber.ts';

export const CHAT_EVENT_TYPES = [
  'message.start',
  'text.delta',
  'activity.start',
  'activity.update',
  'activity.end',
  'plan.update',
  'artifact.create',
  'artifact.update',
  'artifact.collapse',
  'approval.request',
  'approval.resolve',
  'error',
  'message.end',
] as const;

export type ChatEventType = (typeof CHAT_EVENT_TYPES)[number];

export interface StoredChatEvent {
  id: string;
  conversationId: string;
  runId: string | null;
  messageId: string | null;
  seq: number;
  type: ChatEventType;
  payload: Record<string, unknown>;
  idempotencyKey?: string | null;
  ts: string;
}

export interface MessagePart {
  version: 1;
  id: string;
  type:
    | 'text'
    | 'activity'
    | 'plan'
    | 'artifact_ref'
    | 'approval_request'
    | 'selection_ref'
    | 'error'
    | 'system_notice';
  data: Record<string, unknown>;
}

const bus = new EventEmitter();
bus.setMaxListeners(200);

const activeRunAbortControllers = new Map<string, AbortController>();

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function registerRunAbortController(runId: string): AbortController {
  const existing = activeRunAbortControllers.get(runId);
  if (existing) return existing;
  const ctrl = new AbortController();
  activeRunAbortControllers.set(runId, ctrl);
  return ctrl;
}

export function getRunAbortSignal(runId: string): AbortSignal | undefined {
  return activeRunAbortControllers.get(runId)?.signal;
}

export function releaseRunAbortController(runId: string): void {
  activeRunAbortControllers.delete(runId);
}

export function subscribeConversationEvents(
  conversationId: string,
  listener: (event: StoredChatEvent) => void,
): () => void {
  const channel = `conv:${conversationId}`;
  bus.on(channel, listener);
  return () => {
    bus.off(channel, listener);
  };
}

function rowToEvent(row: any): StoredChatEvent {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    runId: row.run_id ?? null,
    messageId: row.message_id ?? null,
    seq: Number(row.seq),
    type: row.event_type as ChatEventType,
    payload: safeParseJson<Record<string, unknown>>(row.payload, {}),
    idempotencyKey: row.idempotency_key ?? null,
    ts: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export function getConversationLastSeq(conversationId: string, userId: string): number {
  const row = db
    .prepare(
      `SELECT COALESCE(MAX(seq), 0) AS max_seq
       FROM conversation_events
       WHERE conversation_id = ? AND user_id = ?`,
    )
    .get(conversationId, userId) as { max_seq: number | string } | undefined;
  return Number(row?.max_seq ?? 0);
}

export function appendConversationEvent(params: {
  conversationId: string;
  userId: string;
  runId?: string | null;
  messageId?: string | null;
  type: ChatEventType;
  payload: Record<string, unknown>;
  idempotencyKey?: string | null;
}): { event: StoredChatEvent; deduplicated: boolean } {
  if (params.idempotencyKey) {
    const existing = db
      .prepare(
        `SELECT * FROM conversation_events
         WHERE conversation_id = ? AND user_id = ? AND idempotency_key = ?`,
      )
      .get(params.conversationId, params.userId, params.idempotencyKey) as any;
    if (existing) {
      return { event: rowToEvent(existing), deduplicated: true };
    }
  }

  const sanitizedPayload = safeScrubPayload(params.payload);
  const ts = now();
  const id = uid('evt');

  let storedRow: any = null;
  db.transaction(() => {
    const seqRow = db
      .prepare(
        `SELECT COALESCE(MAX(seq), 0) AS max_seq
         FROM conversation_events
         WHERE conversation_id = ?`,
      )
      .get(params.conversationId) as { max_seq: number | string } | undefined;
    const nextSeq = Number(seqRow?.max_seq ?? 0) + 1;

    db.prepare(
      `INSERT INTO conversation_events (id, conversation_id, user_id, run_id, message_id, seq, event_type, payload, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      params.conversationId,
      params.userId,
      params.runId ?? null,
      params.messageId ?? null,
      nextSeq,
      params.type,
      JSON.stringify(sanitizedPayload),
      params.idempotencyKey ?? null,
      ts,
    );

    if (params.runId) {
      db.prepare(
        `UPDATE conversation_runs
         SET last_seq = ?, updated_at = ?
         WHERE id = ? AND conversation_id = ? AND user_id = ?`,
      ).run(nextSeq, ts, params.runId, params.conversationId, params.userId);
    }

    storedRow = db.prepare(`SELECT * FROM conversation_events WHERE id = ?`).get(id);
  })();

  const event = rowToEvent(storedRow);
  bus.emit(`conv:${params.conversationId}`, event);
  return { event, deduplicated: false };
}

function safeScrubPayload(value: unknown, depth = 0): any {
  if (depth > 8) return '[truncated]';
  if (typeof value === 'string') return scrubSecrets(value);
  if (Array.isArray(value)) return value.map((item) => safeScrubPayload(item, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = safeScrubPayload(v, depth + 1);
    }
    return out;
  }
  return value;
}

export function listConversationEventsAfter(
  conversationId: string,
  userId: string,
  afterSeq: number,
  limit = 500,
): StoredChatEvent[] {
  const safeLimit = Math.min(Math.max(limit, 1), 1000);
  const safeAfter = Number.isFinite(afterSeq) && afterSeq >= 0 ? Math.floor(afterSeq) : 0;
  const rows = db
    .prepare(
      `SELECT * FROM conversation_events
       WHERE conversation_id = ? AND user_id = ? AND seq > ?
       ORDER BY seq ASC
       LIMIT ?`,
    )
    .all(conversationId, userId, safeAfter, safeLimit) as any[];
  return rows.map(rowToEvent);
}

export function listEventsForRun(conversationId: string, userId: string, runId: string): StoredChatEvent[] {
  const rows = db
    .prepare(
      `SELECT * FROM conversation_events
       WHERE conversation_id = ? AND user_id = ? AND run_id = ?
       ORDER BY seq ASC`,
    )
    .all(conversationId, userId, runId) as any[];
  return rows.map(rowToEvent);
}

export function createConversationRun(params: {
  id?: string;
  conversationId: string;
  userId: string;
  userMessageId?: string | null;
  assistantMessageId?: string | null;
  parentMessageId?: string | null;
  branchId?: string | null;
  idempotencyKey?: string | null;
}): { run: any; deduplicated: boolean } {
  if (params.idempotencyKey) {
    const existing = db
      .prepare(
        `SELECT * FROM conversation_runs
         WHERE conversation_id = ? AND user_id = ? AND idempotency_key = ?`,
      )
      .get(params.conversationId, params.userId, params.idempotencyKey) as any;
    if (existing) {
      return { run: existing, deduplicated: true };
    }
  }
  const id = params.id || uid('run');
  const ts = now();
  db.prepare(
    `INSERT INTO conversation_runs (
      id, conversation_id, user_id, user_message_id, assistant_message_id,
      parent_message_id, branch_id, status, last_seq, cancel_requested, partial,
      idempotency_key, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'running', 0, FALSE, FALSE, ?, ?, ?)`,
  ).run(
    id,
    params.conversationId,
    params.userId,
    params.userMessageId ?? null,
    params.assistantMessageId ?? null,
    params.parentMessageId ?? null,
    params.branchId ?? null,
    params.idempotencyKey ?? null,
    ts,
    ts,
  );
  const run = db.prepare(`SELECT * FROM conversation_runs WHERE id = ?`).get(id);
  return { run, deduplicated: false };
}

export function getActiveRunForConversation(conversationId: string, userId: string): any | null {
  return (
    db
      .prepare(
        `SELECT * FROM conversation_runs
         WHERE conversation_id = ? AND user_id = ? AND status = 'running'
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(conversationId, userId) || null
  );
}

export function isRunCancelRequested(runId: string): boolean {
  const row = db
    .prepare(`SELECT cancel_requested, status FROM conversation_runs WHERE id = ?`)
    .get(runId) as { cancel_requested: boolean | number; status: string } | undefined;
  if (!row) return true;
  return Boolean(row.cancel_requested) || row.status === 'cancelled';
}

export function requestRunCancel(
  conversationId: string,
  runId: string,
  userId: string,
): { found: boolean; alreadyFinished: boolean; run: any | null } {
  const run = db
    .prepare(`SELECT * FROM conversation_runs WHERE id = ? AND conversation_id = ? AND user_id = ?`)
    .get(runId, conversationId, userId) as any;
  if (!run) return { found: false, alreadyFinished: false, run: null };
  if (run.status !== 'running') {
    return { found: true, alreadyFinished: true, run };
  }
  const ts = now();
  db.prepare(
    `UPDATE conversation_runs SET cancel_requested = TRUE, updated_at = ?
     WHERE id = ? AND conversation_id = ? AND user_id = ?`,
  ).run(ts, runId, conversationId, userId);

  const ctrl = activeRunAbortControllers.get(runId);
  if (ctrl && !ctrl.signal.aborted) {
    ctrl.abort(new Error('CANCELLED_BY_USER'));
  }
  return { found: true, alreadyFinished: false, run: db.prepare(`SELECT * FROM conversation_runs WHERE id = ?`).get(runId) };
}

export function finalizeConversationRun(params: {
  runId: string;
  conversationId: string;
  userId: string;
  status: 'complete' | 'cancelled' | 'error';
  partial?: boolean;
  errorCode?: string | null;
  errorMessage?: string | null;
}): void {
  const ts = now();
  db.prepare(
    `UPDATE conversation_runs
     SET status = ?, partial = ?, error_code = ?, error_message = ?, finished_at = ?, updated_at = ?
     WHERE id = ? AND conversation_id = ? AND user_id = ?`,
  ).run(
    params.status,
    Boolean(params.partial),
    params.errorCode ?? null,
    params.errorMessage ? scrubSecrets(params.errorMessage) : null,
    ts,
    ts,
    params.runId,
    params.conversationId,
    params.userId,
  );
  releaseRunAbortController(params.runId);
}

/**
 * Pure deterministic reducer that builds versioned message parts from an ordered event list.
 * Tolerates duplicate or out-of-order deliveries by sorting and deduplicating on `seq`.
 */
export function assembleMessagePartsFromEvents(rawEvents: StoredChatEvent[]): {
  text: string;
  parts: MessagePart[];
  status: 'running' | 'complete' | 'cancelled' | 'error';
  partial: boolean;
} {
  const bySeq = new Map<number, StoredChatEvent>();
  for (const ev of rawEvents) {
    if (!bySeq.has(ev.seq)) bySeq.set(ev.seq, ev);
  }
  const events = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);

  let text = '';
  let status: 'running' | 'complete' | 'cancelled' | 'error' = 'running';
  let partial = false;
  const activities = new Map<string, MessagePart>();
  const plans = new Map<string, MessagePart>();
  const artifacts = new Map<string, MessagePart>();
  const approvals = new Map<string, MessagePart>();
  const extras: MessagePart[] = [];
  const orderedActivityIds: string[] = [];
  const orderedPlanIds: string[] = [];
  const orderedArtifactIds: string[] = [];
  const orderedApprovalIds: string[] = [];

  for (const ev of events) {
    const p = ev.payload || {};
    switch (ev.type) {
      case 'text.delta': {
        if (typeof p.delta === 'string') text += p.delta;
        break;
      }
      case 'activity.start': {
        const id = String(p.activityId || ev.id);
        if (!activities.has(id)) orderedActivityIds.push(id);
        activities.set(id, {
          version: 1,
          id,
          type: 'activity',
          data: {
            activityId: id,
            label: String(p.label || 'Working'),
            groupId: p.groupId ? String(p.groupId) : undefined,
            detail: p.detail ? String(p.detail) : undefined,
            status: 'running',
            startedAt: ev.ts,
          },
        });
        break;
      }
      case 'activity.update': {
        const id = String(p.activityId || '');
        const existing = activities.get(id);
        if (existing) {
          existing.data = {
            ...existing.data,
            ...(p.label !== undefined ? { label: String(p.label) } : {}),
            ...(p.detail !== undefined ? { detail: String(p.detail) } : {}),
            ...(typeof p.progressCurrent === 'number' ? { progressCurrent: p.progressCurrent } : {}),
            ...(typeof p.progressTotal === 'number' ? { progressTotal: p.progressTotal } : {}),
          };
        }
        break;
      }
      case 'activity.end': {
        const id = String(p.activityId || '');
        const existing = activities.get(id);
        if (existing) {
          existing.data = {
            ...existing.data,
            status: p.status === 'failed' || p.status === 'cancelled' ? p.status : 'done',
            elapsedMs: typeof p.elapsedMs === 'number' ? p.elapsedMs : undefined,
            summary: p.summary ? String(p.summary) : undefined,
            warnings: Array.isArray(p.warnings) ? p.warnings.map(String) : undefined,
            endedAt: ev.ts,
          };
        }
        break;
      }
      case 'plan.update': {
        const id = String(p.planId || 'plan_default');
        if (!plans.has(id)) orderedPlanIds.push(id);
        plans.set(id, {
          version: 1,
          id,
          type: 'plan',
          data: {
            planId: id,
            title: String(p.title || 'Plan'),
            steps: Array.isArray(p.steps) ? p.steps : [],
            collapsed: Boolean(p.collapsed),
          },
        });
        break;
      }
      case 'artifact.create':
      case 'artifact.update': {
        const art = (p.artifact && typeof p.artifact === 'object' ? p.artifact : p) as Record<string, unknown>;
        const id = String(art.id || ev.id);
        if (!artifacts.has(id)) orderedArtifactIds.push(id);
        const prev = artifacts.get(id);
        const prevRev = typeof prev?.data?.revision === 'number' ? Number(prev.data.revision) : 0;
        const nextRev = typeof art.revision === 'number' ? Number(art.revision) : prevRev;
        if (!prev || nextRev >= prevRev) {
          artifacts.set(id, {
            version: 1,
            id,
            type: 'artifact_ref',
            data: {
              ...(prev?.data || {}),
              id,
              revision: nextRev,
              type: art.type ?? prev?.data?.type,
              title: art.title ?? prev?.data?.title,
              summary: art.summary ?? prev?.data?.summary,
              lifecycle: art.lifecycle ?? (ev.type === 'artifact.update' ? 'updated' : 'ready'),
            },
          });
        }
        break;
      }
      case 'artifact.collapse': {
        const id = String(p.id || p.artifactId || '');
        const prev = artifacts.get(id);
        if (prev) {
          prev.data = {
            ...prev.data,
            collapsed: true,
            lifecycle: 'collapsed',
            summaryLabel: String(p.summaryLabel || p.summary || prev.data.summary || prev.data.title || 'Resolved'),
          };
        }
        break;
      }
      case 'approval.request': {
        const id = String(p.approvalId || ev.id);
        if (!approvals.has(id)) orderedApprovalIds.push(id);
        approvals.set(id, {
          version: 1,
          id,
          type: 'approval_request',
          data: { ...p, status: 'pending' },
        });
        break;
      }
      case 'approval.resolve': {
        const id = String(p.approvalId || '');
        const prev = approvals.get(id);
        if (prev) {
          prev.data = { ...prev.data, ...p };
        }
        break;
      }
      case 'error': {
        extras.push({
          version: 1,
          id: ev.id,
          type: 'error',
          data: {
            code: String(p.code || 'STREAM_ERROR'),
            message: String(p.message || 'An error occurred while responding.'),
            retryable: Boolean(p.retryable ?? true),
          },
        });
        status = 'error';
        break;
      }
      case 'message.end': {
        if (p.status === 'cancelled') status = 'cancelled';
        else if (p.status === 'error') status = 'error';
        else status = 'complete';
        partial = Boolean(p.partial);
        break;
      }
    }
  }

  const parts: MessagePart[] = [];
  for (const id of orderedActivityIds) parts.push(activities.get(id)!);
  for (const id of orderedPlanIds) parts.push(plans.get(id)!);
  for (const id of orderedApprovalIds) parts.push(approvals.get(id)!);
  if (text.length > 0) {
    parts.push({ version: 1, id: 'text_main', type: 'text', data: { text } });
  }
  for (const id of orderedArtifactIds) parts.push(artifacts.get(id)!);
  parts.push(...extras);

  return { text, parts, status, partial };
}

const DEFAULT_TITLES = new Set(['new chat', 'new thread', 'untitled video', 'new video project', 'untitled']);

export function buildSafeChatTitle(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[<>"`]/g, '')
    .trim();
  if (!cleaned) return 'Untitled Chat';
  if (cleaned.length <= 54) return cleaned;
  const cut = cleaned.slice(0, 54);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

export function isDefaultConversationTitle(title: string | null | undefined): boolean {
  if (!title) return true;
  return DEFAULT_TITLES.has(title.trim().toLowerCase());
}
