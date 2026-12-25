import crypto from 'node:crypto';
import { db, now, uid } from '../../db.ts';
import {
  MAX_GENERATIVE_ARTIFACT_BYTES,
  serverGenerativeArtifactSchema,
} from '../generative-ui.ts';
import { appendConversationEvent } from './event-store.ts';

export type PolicyGateDecisionKind =
  | 'allow'
  | 'update_in_place'
  | 'downgrade_to_text'
  | 'reject_invalid'
  | 'suppress_duplicate'
  | 'collapse_resolved';

export interface PolicyGateDecisionEntry {
  artifactId: string | null;
  artifactType: string | null;
  decision: PolicyGateDecisionKind;
  reason: string;
  metadata?: Record<string, unknown>;
}

export interface PolicyPromptSignals {
  isEmptyOrGreeting: boolean;
  isYesNoOrSingleValue: boolean;
  userRequestedView: boolean;
  explicitMultiArtifactRequest: boolean;
  requiresApproval: boolean;
}

const GREETING_RE =
  /^(hi|hey|hello|yo|good\s+(morning|afternoon|evening)|thanks?|thank\s+you|ok(ay)?|got\s+it|cool|nice|great|bye|goodbye|sup|howdy|test|ping)[\s!.?,]*$/i;

const EXPLICIT_VIEW_VERB_RE =
  /\b(show(\s+me)?|list|compare|inspect|open|display|view|browse|pick|choose|select|review|diff|audit)\b/i;

const VIEW_REQUEST_RE =
  /\b(show(\s+me)?|list|compare|inspect|open|display|view|browse|pick|choose|select|review|diff|preview|audit|table|options?|ideas?|scenes?|shots?|clips?|revisions?|timeline|storyboard|exports?|qa\s+report|status)\b/i;

const MULTI_ARTIFACT_RE =
  /\b(both|all\s+(cards?|artifacts?|panels?|views?)|multiple|side\s+by\s+side|show\s+.*\s+and\s+)\b/i;

const YES_NO_RE =
  /^(is|are|can|could|will|would|should|do|does|did|has|have|was|were)\b[^?]{0,80}\??$/i;

const PROGRESS_ONLY_TYPES = new Set(['progress_tracker', 'create_progress_tracker']);
const APPROVAL_TYPES = new Set(['approval_gate', 'create_composer_proposal', 'edit_timeline_proposals', 'style_diff']);
const SELECTION_TYPES = new Set([
  'option_picker',
  'scene_selector',
  'asset_selector',
  'timeline_selector',
  'revision_picker',
  'result_list',
  'qa_report',
  'project_picker',
  'style_library',
  'media_search',
  'media_intake',
  'edit_storyboard',
  'create_research_hub',
  'create_storyboard_studio',
  'create_timeline_editor',
  'create_export_hub',
  'edit_exports',
]);

export function classifyPromptForPolicyGate(promptText: string): PolicyPromptSignals {
  const trimmed = String(promptText || '').replace(/\s+/g, ' ').trim();
  const isEmptyOrGreeting = !trimmed || GREETING_RE.test(trimmed);
  const isYesNoOrSingleValue =
    !isEmptyOrGreeting &&
    trimmed.length < 72 &&
    YES_NO_RE.test(trimmed) &&
    !EXPLICIT_VIEW_VERB_RE.test(trimmed);
  const userRequestedView = !isEmptyOrGreeting && VIEW_REQUEST_RE.test(trimmed);
  const explicitMultiArtifactRequest = !isEmptyOrGreeting && MULTI_ARTIFACT_RE.test(trimmed);
  const requiresApproval = /\b(approve|confirm|authorize|publish|submit\s+render|export\s+final|delete|restore|rollback)\b/i.test(trimmed);
  return {
    isEmptyOrGreeting,
    isYesNoOrSingleValue,
    userRequestedView,
    explicitMultiArtifactRequest,
    requiresApproval,
  };
}

export function computeCanonicalArtifactHash(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(normalize);
    if (v && typeof v === 'object') {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        if (k === 'updatedAt' || k === 'revision') continue;
        sorted[k] = normalize((v as Record<string, unknown>)[k]);
      }
      return sorted;
    }
    return v;
  };
  return crypto.createHash('sha256').update(JSON.stringify(normalize(value))).digest('hex');
}

function countStructuredItems(payload: Record<string, unknown> | null | undefined): number {
  if (!payload || typeof payload !== 'object') return 0;
  let total = 0;
  for (const val of Object.values(payload)) {
    if (Array.isArray(val)) total += val.length;
  }
  return total;
}

function payloadByteSize(payload: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(payload ?? {}), 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function hasExplicitApprovalPending(payload: Record<string, unknown> | null | undefined, type: string): boolean {
  if (APPROVAL_TYPES.has(type)) {
    if (!payload) return false;
    if (Array.isArray(payload.actions) && payload.actions.length > 0) return true;
    if (Array.isArray(payload.proposals) && payload.proposals.length > 0) return true;
    if (typeof payload.status === 'string' && /pending|needs_input|proposed/i.test(payload.status)) return true;
  }
  return false;
}

function summarizeDowngradedArtifact(title: string, payload: Record<string, unknown> | null | undefined): string {
  const cleanTitle = String(title || 'Summary').trim().slice(0, 100);
  if (payload && typeof payload.summary === 'string' && payload.summary.trim()) {
    return `- **${cleanTitle}**: ${payload.summary.trim().slice(0, 220)}`;
  }
  if (payload && typeof payload.text === 'string' && payload.text.trim()) {
    return `- **${cleanTitle}**: ${payload.text.trim().slice(0, 220)}`;
  }
  return `- **${cleanTitle}** (kept as plain text; ask to show it if you want to browse interactively)`;
}

export interface ExistingArtifactIndexEntry {
  id: string;
  type: string;
  subjectKey: string;
  revision: number;
  contentHash: string;
  status: string;
}

export function loadExistingArtifactsIndex(conversationId: string, userId: string): ExistingArtifactIndexEntry[] {
  const rows = db
    .prepare(
      `SELECT structured_parts FROM conversation_messages
       WHERE conversation_id = ? AND user_id = ? AND role = 'assistant'
       ORDER BY created_at ASC, id ASC`,
    )
    .all(conversationId, userId) as Array<{ structured_parts: unknown }>;

  const byKey = new Map<string, ExistingArtifactIndexEntry>();
  for (const row of rows) {
    const sp =
      typeof row.structured_parts === 'string'
        ? (() => {
            try {
              return JSON.parse(row.structured_parts || 'null');
            } catch {
              return null;
            }
          })()
        : row.structured_parts;
    const list = Array.isArray(sp?.generativeArtifacts) ? sp.generativeArtifacts : [];
    for (const art of list) {
      if (!art || typeof art !== 'object' || !art.id || !art.type) continue;
      const subjectKey = String((art as any).subjectKey || art.type);
      const rev = typeof art.revision === 'number' ? art.revision : 1;
      const existing = byKey.get(subjectKey);
      if (!existing || rev >= existing.revision) {
        byKey.set(subjectKey, {
          id: String(art.id),
          type: String(art.type),
          subjectKey,
          revision: rev,
          contentHash: computeCanonicalArtifactHash(art.payload ?? {}),
          status: String(art.status || 'ready'),
        });
      }
    }
  }
  return Array.from(byKey.values());
}

export function recordPolicyGateDecisions(params: {
  conversationId: string;
  userId: string;
  messageId?: string | null;
  runId?: string | null;
  decisions: PolicyGateDecisionEntry[];
}): void {
  if (!params.decisions || params.decisions.length === 0) return;
  const ts = now();
  const stmt = db.prepare(
    `INSERT INTO artifact_policy_gate_decisions (
      id, conversation_id, user_id, message_id, run_id,
      artifact_id, artifact_type, decision, reason, metadata, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const d of params.decisions) {
    stmt.run(
      uid('pgd'),
      params.conversationId,
      params.userId,
      params.messageId ?? null,
      params.runId ?? null,
      d.artifactId ?? null,
      d.artifactType ?? null,
      d.decision,
      d.reason.slice(0, 300),
      JSON.stringify(d.metadata ?? {}),
      ts,
    );
  }
}

export function listPolicyGateDecisions(conversationId: string, userId: string, limit = 100) {
  const safeLimit = Math.min(Math.max(1, limit), 500);
  const rows = db
    .prepare(
      `SELECT id, message_id, run_id, artifact_id, artifact_type, decision, reason, metadata, created_at
       FROM artifact_policy_gate_decisions
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
    )
    .all(conversationId, userId, safeLimit) as any[];

  return rows.map((r) => ({
    id: r.id,
    messageId: r.message_id ?? null,
    runId: r.run_id ?? null,
    artifactId: r.artifact_id ?? null,
    artifactType: r.artifact_type ?? null,
    decision: r.decision as PolicyGateDecisionKind,
    reason: String(r.reason),
    metadata: typeof r.metadata === 'string' ? JSON.parse(r.metadata || '{}') : (r.metadata || {}),
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

export interface EvaluatePolicyGateInput {
  conversationId: string;
  userId: string;
  promptText: string;
  assistantContent: string;
  generativeArtifacts?: unknown[];
  legacyArtifacts?: unknown[];
  existingIndex?: ExistingArtifactIndexEntry[];
  /** Explicit test/pure mode disables DB writes. */
  persistAudit?: boolean;
  messageId?: string | null;
  runId?: string | null;
  /** Skip strict zod check for lightweight custom mock envelopes in unit tests only when false. */
  validateServerSchema?: boolean;
}

export interface EvaluatePolicyGateResult {
  allowedGenerativeArtifacts: any[];
  allowedLegacyArtifacts: any[];
  downgradedNotes: string[];
  decisions: PolicyGateDecisionEntry[];
  signals: PolicyPromptSignals;
}

/**
 * Deterministic server-side progressive-disclosure policy gate.
 * Enforces plain-text-first behavior across BOTH legacy `structuredParts.artifacts`
 * AND `structuredParts.generativeArtifacts`.
 */
export function evaluateArtifactPolicyGate(input: EvaluatePolicyGateInput): EvaluatePolicyGateResult {
  const signals = classifyPromptForPolicyGate(input.promptText);
  const existing =
    input.existingIndex ??
    (input.persistAudit === false ? [] : loadExistingArtifactsIndex(input.conversationId, input.userId));
  const existingBySubject = new Map<string, ExistingArtifactIndexEntry>();
  for (const item of existing) {
    existingBySubject.set(item.subjectKey, item);
  }

  const decisions: PolicyGateDecisionEntry[] = [];
  const allowedGenerativeArtifacts: any[] = [];
  const allowedLegacyArtifacts: any[] = [];
  const downgradedNotes: string[] = [];
  const maxNewArtifacts = signals.explicitMultiArtifactRequest ? 4 : 1;
  let newArtifactsCreatedThisTurn = 0;

  const incomingGen = Array.isArray(input.generativeArtifacts) ? input.generativeArtifacts : [];
  for (const raw of incomingGen) {
    const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    const rawId = rec && typeof rec.id === 'string' ? rec.id : null;
    const rawType = rec && typeof rec.type === 'string' ? rec.type : null;
    const rawTitle = rec && typeof rec.title === 'string' ? rec.title : rawType || 'Artifact';

    // Rule 1: Size & schema validation
    const bytes = payloadByteSize(raw);
    if (!rec || bytes > MAX_GENERATIVE_ARTIFACT_BYTES) {
      decisions.push({
        artifactId: rawId,
        artifactType: rawType,
        decision: 'reject_invalid',
        reason: bytes > MAX_GENERATIVE_ARTIFACT_BYTES ? 'oversized_payload' : 'invalid_envelope',
        metadata: { bytes },
      });
      continue;
    }

    let validated: any = rec;
    if (input.validateServerSchema !== false) {
      const parsed = serverGenerativeArtifactSchema.safeParse(rec);
      if (!parsed.success) {
        decisions.push({
          artifactId: rawId,
          artifactType: rawType,
          decision: 'reject_invalid',
          reason: `schema_invalid:${parsed.error.issues[0]?.message || 'mismatch'}`.slice(0, 180),
        });
        continue;
      }
      validated = parsed.data;
    }

    const type = String(validated.type);
    const payload = (validated.payload && typeof validated.payload === 'object'
      ? validated.payload
      : {}) as Record<string, unknown>;
    const subjectKey = String((rec as any).subjectKey || type);
    const itemCount = countStructuredItems(payload);
    const payloadBytes = payloadByteSize(payload);
    const hasApproval = hasExplicitApprovalPending(payload, type) || validated.status === 'needs_input';
    const requiresSelection = SELECTION_TYPES.has(type) && itemCount >= 2;
    const isProgressOnly = PROGRESS_ONLY_TYPES.has(type);

    // Rule 2: Never on greeting / empty / yes-no / trivial single-value responses
    if (signals.isEmptyOrGreeting || signals.isYesNoOrSingleValue) {
      decisions.push({
        artifactId: String(validated.id),
        artifactType: type,
        decision: 'downgrade_to_text',
        reason: signals.isEmptyOrGreeting ? 'greeting_or_empty_prompt' : 'yes_no_or_single_value_prompt',
      });
      downgradedNotes.push(summarizeDowngradedArtifact(rawTitle, payload));
      continue;
    }

    // Rule 2b: Minimum structured content threshold (unless approval prompt)
    if (!hasApproval && itemCount < 2 && payloadBytes < 160) {
      decisions.push({
        artifactId: String(validated.id),
        artifactType: type,
        decision: 'downgrade_to_text',
        reason: 'below_structured_size_threshold',
        metadata: { itemCount, payloadBytes },
      });
      downgradedNotes.push(summarizeDowngradedArtifact(rawTitle, payload));
      continue;
    }

    // Rule 7: Activity-first progress (do not emit progress tracker unless explicitly asked or completed reviewable state)
    if (isProgressOnly && !signals.userRequestedView && !hasApproval) {
      decisions.push({
        artifactId: String(validated.id),
        artifactType: type,
        decision: 'downgrade_to_text',
        reason: 'progress_shown_as_activity_first',
      });
      continue;
    }

    // Rule 3: Structured necessity check (a + b)
    const multiPartResults = itemCount >= 3 && signals.userRequestedView;
    const justified = hasApproval || requiresSelection || signals.userRequestedView || multiPartResults;
    if (!justified) {
      decisions.push({
        artifactId: String(validated.id),
        artifactType: type,
        decision: 'downgrade_to_text',
        reason: 'no_selection_approval_or_view_request',
        metadata: { itemCount },
      });
      downgradedNotes.push(summarizeDowngradedArtifact(rawTitle, payload));
      continue;
    }

    // Rule 5: In-place update over duplicate creation + suppress identical hash
    const hash = computeCanonicalArtifactHash(payload);
    const prev = existingBySubject.get(subjectKey);
    if (prev && prev.status !== 'collapsed') {
      if (prev.contentHash === hash) {
        decisions.push({
          artifactId: prev.id,
          artifactType: type,
          decision: 'suppress_duplicate',
          reason: 'identical_content_hash',
          metadata: { subjectKey, revision: prev.revision },
        });
        continue;
      }
      const nextRev = Math.max(prev.revision + 1, Number(validated.revision || 1));
      const updatedEnv = {
        ...validated,
        id: prev.id,
        revision: nextRev,
        status: validated.status === 'ready' ? 'updated' : validated.status,
      };
      allowedGenerativeArtifacts.push(updatedEnv);
      existingBySubject.set(subjectKey, {
        ...prev,
        revision: nextRev,
        contentHash: hash,
      });
      decisions.push({
        artifactId: prev.id,
        artifactType: type,
        decision: 'update_in_place',
        reason: 'updated_existing_subject_artifact',
        metadata: { subjectKey, previousRevision: prev.revision, nextRevision: nextRev },
      });
      continue;
    }

    // Rule 4: Max 1 NEW artifact per assistant turn unless user explicitly asked for more
    if (newArtifactsCreatedThisTurn >= maxNewArtifacts) {
      decisions.push({
        artifactId: String(validated.id),
        artifactType: type,
        decision: 'downgrade_to_text',
        reason: 'max_new_artifacts_per_turn_exceeded',
        metadata: { maxNewArtifacts },
      });
      downgradedNotes.push(summarizeDowngradedArtifact(rawTitle, payload));
      continue;
    }

    newArtifactsCreatedThisTurn += 1;
    allowedGenerativeArtifacts.push(validated);
    existingBySubject.set(subjectKey, {
      id: String(validated.id),
      type,
      subjectKey,
      revision: Number(validated.revision || 1),
      contentHash: hash,
      status: String(validated.status || 'ready'),
    });
    decisions.push({
      artifactId: String(validated.id),
      artifactType: type,
      decision: 'allow',
      reason: hasApproval
        ? 'requires_approval'
        : requiresSelection
          ? 'requires_selection'
          : 'user_requested_view',
      metadata: { subjectKey, itemCount },
    });
  }

  // Also gate legacy `structuredParts.artifacts` under the exact same policy rules
  const incomingLegacy = Array.isArray(input.legacyArtifacts) ? input.legacyArtifacts : [];
  for (const rawLegacy of incomingLegacy) {
    const rec = rawLegacy && typeof rawLegacy === 'object' ? (rawLegacy as Record<string, unknown>) : null;
    if (!rec) continue;
    const legacyId = typeof rec.id === 'string' ? rec.id : null;
    const legacyType = typeof rec.type === 'string' ? rec.type : 'legacy_artifact';
    const legacyTitle = typeof rec.title === 'string' ? rec.title : legacyType;
    const legacyBytes = payloadByteSize(rec);

    if (legacyBytes > MAX_GENERATIVE_ARTIFACT_BYTES) {
      decisions.push({
        artifactId: legacyId,
        artifactType: legacyType,
        decision: 'reject_invalid',
        reason: 'legacy_oversized_payload',
        metadata: { bytes: legacyBytes },
      });
      continue;
    }
    if (signals.isEmptyOrGreeting || signals.isYesNoOrSingleValue) {
      decisions.push({
        artifactId: legacyId,
        artifactType: legacyType,
        decision: 'downgrade_to_text',
        reason: signals.isEmptyOrGreeting ? 'greeting_or_empty_prompt' : 'yes_no_or_single_value_prompt',
        metadata: { legacy: true },
      });
      continue;
    }
    // Suppress legacy cards if a generative artifact already covered the turn OR no explicit view/approval request
    const legacyJustified = signals.userRequestedView || signals.requiresApproval;
    if (!legacyJustified) {
      decisions.push({
        artifactId: legacyId,
        artifactType: legacyType,
        decision: 'downgrade_to_text',
        reason: 'legacy_no_view_or_approval_request',
        metadata: { legacy: true },
      });
      continue;
    }
    if (newArtifactsCreatedThisTurn >= maxNewArtifacts) {
      decisions.push({
        artifactId: legacyId,
        artifactType: legacyType,
        decision: 'downgrade_to_text',
        reason: 'max_new_artifacts_per_turn_exceeded',
        metadata: { legacy: true, maxNewArtifacts },
      });
      downgradedNotes.push(summarizeDowngradedArtifact(legacyTitle, rec));
      continue;
    }
    newArtifactsCreatedThisTurn += 1;
    allowedLegacyArtifacts.push(rec);
    decisions.push({
      artifactId: legacyId,
      artifactType: legacyType,
      decision: 'allow',
      reason: signals.requiresApproval ? 'legacy_requires_approval' : 'legacy_user_requested_view',
      metadata: { legacy: true },
    });
  }

  if (input.persistAudit !== false && decisions.length > 0) {
    recordPolicyGateDecisions({
      conversationId: input.conversationId,
      userId: input.userId,
      messageId: input.messageId ?? null,
      runId: input.runId ?? null,
      decisions,
    });
  }

  return {
    allowedGenerativeArtifacts,
    allowedLegacyArtifacts,
    downgradedNotes,
    decisions,
    signals,
  };
}

/**
 * Collapses a resolved artifact in-place (e.g., after selection submitted or approval decided)
 * to a one-line summary chip, persists it on the message, emits `artifact.collapse` over SSE,
 * and records `collapse_resolved` in `artifact_policy_gate_decisions`.
 */
export function collapseArtifactInConversation(params: {
  conversationId: string;
  userId: string;
  artifactId: string;
  summaryLabel: string;
  runId?: string | null;
}): { collapsed: boolean; messageId: string | null } {
  const rows = db
    .prepare(
      `SELECT id, structured_parts FROM conversation_messages
       WHERE conversation_id = ? AND user_id = ? AND role = 'assistant'
       ORDER BY created_at DESC, id DESC`,
    )
    .all(params.conversationId, params.userId) as Array<{ id: string; structured_parts: unknown }>;

  for (const row of rows) {
    const sp =
      typeof row.structured_parts === 'string'
        ? (() => {
            try {
              return JSON.parse(row.structured_parts || 'null');
            } catch {
              return null;
            }
          })()
        : row.structured_parts;
    if (!sp || !Array.isArray(sp.generativeArtifacts)) continue;
    const idx = sp.generativeArtifacts.findIndex((a: any) => a && a.id === params.artifactId);
    if (idx === -1) continue;

    const target = sp.generativeArtifacts[idx];
    const nextArt = {
      ...target,
      status: 'collapsed',
      summaryLabel: params.summaryLabel.slice(0, 160),
      updatedAt: now(),
    };
    const nextList = [...sp.generativeArtifacts];
    nextList[idx] = nextArt;
    db.prepare(
      `UPDATE conversation_messages SET structured_parts = ? WHERE id = ? AND conversation_id = ?`,
    ).run(JSON.stringify({ ...sp, generativeArtifacts: nextList }), row.id, params.conversationId);

    appendConversationEvent({
      conversationId: params.conversationId,
      userId: params.userId,
      runId: params.runId ?? null,
      messageId: row.id,
      type: 'artifact.collapse',
      payload: {
        id: params.artifactId,
        artifactId: params.artifactId,
        summaryLabel: nextArt.summaryLabel,
        summary: nextArt.summaryLabel,
      },
    });

    recordPolicyGateDecisions({
      conversationId: params.conversationId,
      userId: params.userId,
      messageId: row.id,
      runId: params.runId ?? null,
      decisions: [
        {
          artifactId: params.artifactId,
          artifactType: String(target.type || 'unknown'),
          decision: 'collapse_resolved',
          reason: 'selection_or_approval_resolved',
          metadata: { summaryLabel: nextArt.summaryLabel },
        },
      ],
    });
    return { collapsed: true, messageId: row.id };
  }
  return { collapsed: false, messageId: null };
}
