import { z } from 'zod';
import { db, now, uid } from '../../db.ts';
import { collapseArtifactInConversation } from './policy-gate.ts';

export const SELECTION_ITEM_TYPES = [
  'option',
  'scene',
  'shot',
  'clip',
  'track',
  'time_range',
  'asset',
  'revision',
  'finding',
  'style',
  'idea',
  'custom',
] as const;

export const selectionRangeSchema = z
  .object({
    startSec: z.number().finite().min(0),
    endSec: z.number().finite().min(0),
    label: z.string().max(80).optional(),
  })
  .strict();

export const selectionInputSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    sourceArtifactId: z.string().trim().min(1).max(160),
    sourceArtifactRevision: z.number().int().min(1),
    itemType: z.enum(SELECTION_ITEM_TYPES),
    itemIds: z.array(z.string().trim().min(1).max(160)).max(200).default([]),
    ranges: z.array(selectionRangeSchema).max(50).default([]),
    projectId: z.string().trim().min(1).max(160).nullable().optional(),
    timelineRevisionId: z.string().trim().min(1).max(160).nullable().optional(),
    label: z.string().trim().min(1).max(120),
  })
  .strict();

export type SelectionInput = z.infer<typeof selectionInputSchema>;

export interface StoredSelectionRecord {
  id: string;
  conversationId: string;
  sourceArtifactId: string;
  sourceArtifactRevision: number;
  itemType: (typeof SELECTION_ITEM_TYPES)[number];
  itemIds: string[];
  ranges: Array<{ startSec: number; endSec: number; label?: string }>;
  projectId: string | null;
  timelineRevisionId: string | null;
  label: string;
  status: 'active' | 'sent' | 'cleared' | 'stale';
  stale: boolean;
  staleReason: string | null;
  sentMessageId: string | null;
  createdAt: string;
  updatedAt: string;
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

interface ArtifactRevisionLookup {
  id: string;
  type: string;
  revision: number;
  title: string;
  status: string;
  selectableIds: Set<string> | null;
}

function collectCandidateIds(value: unknown, out: Set<string>, depth = 0): void {
  if (depth > 5 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collectCandidateIds(item, out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    for (const key of ['id', 'itemId', 'sceneId', 'clipId', 'shotId', 'assetId', 'revisionId', 'findingId', 'optionId', 'styleId', 'ideaId', 'trackId', 'key']) {
      if (typeof rec[key] === 'string' && rec[key]) {
        out.add(String(rec[key]));
      }
    }
    if (Array.isArray(rec.selectableIds)) {
      for (const s of rec.selectableIds) {
        if (typeof s === 'string' && s) out.add(s);
      }
    }
    for (const v of Object.values(rec)) {
      if (v && typeof v === 'object') collectCandidateIds(v, out, depth + 1);
    }
  }
}

function loadConversationArtifactLookup(conversationId: string, userId: string): Map<string, ArtifactRevisionLookup> {
  const rows = db
    .prepare(
      `SELECT structured_parts FROM conversation_messages
       WHERE conversation_id = ? AND user_id = ? AND role = 'assistant'
       ORDER BY created_at ASC, id ASC`,
    )
    .all(conversationId, userId) as Array<{ structured_parts: unknown }>;

  const map = new Map<string, ArtifactRevisionLookup>();
  for (const row of rows) {
    const sp = safeJson<Record<string, any> | null>(row.structured_parts, null);
    const list = Array.isArray(sp?.generativeArtifacts) ? sp!.generativeArtifacts : [];
    for (const art of list) {
      if (!art || typeof art !== 'object' || typeof art.id !== 'string') continue;
      const rev = typeof art.revision === 'number' ? art.revision : 1;
      const prev = map.get(art.id);
      if (!prev || rev >= prev.revision) {
        const ids = new Set<string>();
        collectCandidateIds(art.payload, ids);
        map.set(art.id, {
          id: art.id,
          type: String(art.type || 'unknown'),
          revision: rev,
          title: String(art.title || 'Artifact'),
          status: String(art.status || 'ready'),
          selectableIds: ids.size > 0 ? ids : null,
        });
      }
    }
  }
  return map;
}

function getCurrentTimelineRevisionId(projectId: string | null, userId: string): string | null {
  if (!projectId) return null;
  const em = db
    .prepare(
      `SELECT current_revision_id FROM em_timelines
       WHERE project_id = ? AND user_id = ?
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(projectId, userId) as { current_revision_id: string | null } | undefined;
  if (em?.current_revision_id) return em.current_revision_id;
  const cm = db
    .prepare(
      `SELECT current_revision_id FROM cm_timelines
       WHERE project_id = ? AND user_id = ?
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(projectId, userId) as { current_revision_id: string | null } | undefined;
  return cm?.current_revision_id ?? null;
}

function computeStaleness(
  sel: {
    sourceArtifactId: string;
    sourceArtifactRevision: number;
    projectId: string | null;
    timelineRevisionId: string | null;
  },
  userId: string,
  lookup: Map<string, ArtifactRevisionLookup>,
): { stale: boolean; reason: string | null } {
  const art = lookup.get(sel.sourceArtifactId);
  if (!art) {
    return { stale: true, reason: 'Source artifact no longer exists in this conversation' };
  }
  if (art.revision !== sel.sourceArtifactRevision) {
    return {
      stale: true,
      reason: `Source artifact updated from rev ${sel.sourceArtifactRevision} to rev ${art.revision}`,
    };
  }
  if (sel.timelineRevisionId && sel.projectId) {
    const currentRev = getCurrentTimelineRevisionId(sel.projectId, userId);
    if (currentRev && currentRev !== sel.timelineRevisionId) {
      return {
        stale: true,
        reason: `Timeline revision changed from ${sel.timelineRevisionId} to ${currentRev}`,
      };
    }
  }
  return { stale: false, reason: null };
}

function rowToSelection(
  row: any,
  userId: string,
  lookup: Map<string, ArtifactRevisionLookup>,
): StoredSelectionRecord {
  const base = {
    sourceArtifactId: String(row.source_artifact_id),
    sourceArtifactRevision: Number(row.source_artifact_revision ?? 1),
    projectId: row.project_id ?? null,
    timelineRevisionId: row.timeline_revision_id ?? null,
  };
  const check = row.status === 'active' || row.status === 'stale'
    ? computeStaleness(base, userId, lookup)
    : { stale: row.status === 'stale', reason: row.stale_reason ?? null };

  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    sourceArtifactId: base.sourceArtifactId,
    sourceArtifactRevision: base.sourceArtifactRevision,
    itemType: row.item_type,
    itemIds: safeJson<string[]>(row.item_ids, []),
    ranges: safeJson<Array<{ startSec: number; endSec: number; label?: string }>>(row.ranges, []),
    projectId: base.projectId,
    timelineRevisionId: base.timelineRevisionId,
    label: String(row.label),
    status: check.stale && row.status === 'active' ? 'stale' : row.status,
    stale: check.stale,
    staleReason: check.reason,
    sentMessageId: row.sent_message_id ?? null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export function listConversationSelections(conversationId: string, userId: string): StoredSelectionRecord[] {
  const lookup = loadConversationArtifactLookup(conversationId, userId);
  const rows = db
    .prepare(
      `SELECT * FROM conversation_selections
       WHERE conversation_id = ? AND user_id = ? AND status IN ('active', 'stale')
       ORDER BY created_at ASC, id ASC`,
    )
    .all(conversationId, userId) as any[];
  return rows.map((r) => rowToSelection(r, userId, lookup));
}

export function upsertConversationSelection(
  conversationId: string,
  userId: string,
  input: SelectionInput,
): { ok: true; selection: StoredSelectionRecord } | { ok: false; status: number; code: string; error: string } {
  const lookup = loadConversationArtifactLookup(conversationId, userId);
  const art = lookup.get(input.sourceArtifactId);
  if (!art) {
    return {
      ok: false,
      status: 404,
      code: 'SELECTION_ARTIFACT_NOT_FOUND',
      error: 'Selection source artifact does not exist in this conversation.',
    };
  }
  if (input.projectId) {
    const ownedProj = db
      .prepare(`SELECT id FROM projects WHERE id = ? AND user_id = ?`)
      .get(input.projectId, userId);
    if (!ownedProj) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_SELECTION_PROJECT',
        error: 'Selection project does not belong to the active user.',
      };
    }
  }
  if (art.selectableIds && input.itemIds.length > 0) {
    const unknownIds = input.itemIds.filter((id) => !art.selectableIds!.has(id));
    if (unknownIds.length > 0) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_SELECTION_ITEM_ID',
        error: `Selection contains unknown item ID(s): ${unknownIds.slice(0, 5).join(', ')}`,
      };
    }
  }

  const check = computeStaleness(
    {
      sourceArtifactId: input.sourceArtifactId,
      sourceArtifactRevision: input.sourceArtifactRevision,
      projectId: input.projectId ?? null,
      timelineRevisionId: input.timelineRevisionId ?? null,
    },
    userId,
    lookup,
  );
  const status = check.stale ? 'stale' : 'active';
  const id = input.id || uid('sel');
  const ts = now();

  // Upsert per (conversation_id, source_artifact_id) so selecting in one artifact never alters another artifact's selection
  const existing = db
    .prepare(
      `SELECT id FROM conversation_selections
       WHERE conversation_id = ? AND user_id = ? AND source_artifact_id = ? AND status IN ('active', 'stale')
       LIMIT 1`,
    )
    .get(conversationId, userId, input.sourceArtifactId) as { id: string } | undefined;

  if (existing) {
    db.prepare(
      `UPDATE conversation_selections
       SET source_artifact_revision = ?, item_type = ?, item_ids = ?, ranges = ?,
           project_id = ?, timeline_revision_id = ?, label = ?, status = ?, stale_reason = ?, updated_at = ?
       WHERE id = ? AND conversation_id = ? AND user_id = ?`,
    ).run(
      input.sourceArtifactRevision,
      input.itemType,
      JSON.stringify(input.itemIds),
      JSON.stringify(input.ranges),
      input.projectId ?? null,
      input.timelineRevisionId ?? null,
      input.label,
      status,
      check.reason,
      ts,
      existing.id,
      conversationId,
      userId,
    );
    const updated = db.prepare(`SELECT * FROM conversation_selections WHERE id = ?`).get(existing.id);
    return { ok: true, selection: rowToSelection(updated, userId, lookup) };
  }

  db.prepare(
    `INSERT INTO conversation_selections (
      id, conversation_id, user_id, source_artifact_id, source_artifact_revision,
      item_type, item_ids, ranges, project_id, timeline_revision_id,
      label, status, stale_reason, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    conversationId,
    userId,
    input.sourceArtifactId,
    input.sourceArtifactRevision,
    input.itemType,
    JSON.stringify(input.itemIds),
    JSON.stringify(input.ranges),
    input.projectId ?? null,
    input.timelineRevisionId ?? null,
    input.label,
    status,
    check.reason,
    ts,
    ts,
  );
  const inserted = db.prepare(`SELECT * FROM conversation_selections WHERE id = ?`).get(id);
  return { ok: true, selection: rowToSelection(inserted, userId, lookup) };
}

export function clearConversationSelection(conversationId: string, userId: string, selectionId: string): boolean {
  const res = db
    .prepare(
      `UPDATE conversation_selections
       SET status = 'cleared', updated_at = ?
       WHERE id = ? AND conversation_id = ? AND user_id = ? AND status IN ('active', 'stale')`,
    )
    .run(now(), selectionId, conversationId, userId);
  return Number((res as any)?.changes ?? 0) > 0;
}

export function validateSelectionsForSend(
  conversationId: string,
  userId: string,
  incoming: SelectionInput[],
):
  | { ok: true; validated: SelectionInput[] }
  | { ok: false; status: number; code: string; error: string; staleSelectionIds?: string[] } {
  if (!incoming || incoming.length === 0) return { ok: true, validated: [] };

  const lookup = loadConversationArtifactLookup(conversationId, userId);
  const staleSelectionIds: string[] = [];

  for (const sel of incoming) {
    const art = lookup.get(sel.sourceArtifactId);
    if (!art) {
      return {
        ok: false,
        status: 403,
        code: 'FORBIDDEN_SELECTION_ID',
        error: `Selection source artifact "${sel.sourceArtifactId}" does not belong to this conversation.`,
      };
    }
    if (sel.projectId) {
      const proj = db
        .prepare(`SELECT id FROM projects WHERE id = ? AND user_id = ?`)
        .get(sel.projectId, userId);
      if (!proj) {
        return {
          ok: false,
          status: 403,
          code: 'FORBIDDEN_SELECTION_PROJECT',
          error: 'Selection references a project outside the current account.',
        };
      }
    }
    if (art.selectableIds && sel.itemIds.length > 0) {
      const forged = sel.itemIds.filter((id) => !art.selectableIds!.has(id));
      if (forged.length > 0) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_SELECTION_ITEM_ID',
          error: `Selection includes invalid or unrecognized item ID(s): ${forged.slice(0, 5).join(', ')}`,
        };
      }
    }
    const staleness = computeStaleness(
      {
        sourceArtifactId: sel.sourceArtifactId,
        sourceArtifactRevision: sel.sourceArtifactRevision,
        projectId: sel.projectId ?? null,
        timelineRevisionId: sel.timelineRevisionId ?? null,
      },
      userId,
      lookup,
    );
    if (staleness.stale) {
      staleSelectionIds.push(sel.id || sel.sourceArtifactId);
      if (sel.id) {
        db.prepare(
          `UPDATE conversation_selections SET status = 'stale', stale_reason = ?, updated_at = ?
           WHERE id = ? AND conversation_id = ? AND user_id = ?`,
        ).run(staleness.reason, now(), sel.id, conversationId, userId);
      }
    }
  }

  if (staleSelectionIds.length > 0) {
    return {
      ok: false,
      status: 409,
      code: 'STALE_SELECTION',
      error: 'One or more selections are stale because the underlying artifact or timeline revision changed. Refresh or clear them before sending.',
      staleSelectionIds,
    };
  }

  return { ok: true, validated: incoming };
}

export function markSelectionsSentAndCollapse(params: {
  conversationId: string;
  userId: string;
  userMsgId: string;
  validated: SelectionInput[];
  runId?: string | null;
}): void {
  const ts = now();
  for (const sel of params.validated) {
    if (sel.id) {
      db.prepare(
        `UPDATE conversation_selections
         SET status = 'sent', sent_message_id = ?, updated_at = ?
         WHERE id = ? AND conversation_id = ? AND user_id = ?`,
      ).run(params.userMsgId, ts, sel.id, params.conversationId, params.userId);
    } else {
      db.prepare(
        `UPDATE conversation_selections
         SET status = 'sent', sent_message_id = ?, updated_at = ?
         WHERE source_artifact_id = ? AND conversation_id = ? AND user_id = ? AND status = 'active'`,
      ).run(params.userMsgId, ts, sel.sourceArtifactId, params.conversationId, params.userId);
    }
    collapseArtifactInConversation({
      conversationId: params.conversationId,
      userId: params.userId,
      artifactId: sel.sourceArtifactId,
      summaryLabel: `Selected: ${sel.label}`,
      runId: params.runId ?? null,
    });
  }
}
