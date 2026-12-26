import { Router } from 'express';
import { z } from 'zod';
import { db, now, uid } from '../db.ts';
import { requireAuth, requireVerifiedEmail, ownedOr404 } from '../lib/auth.ts';
import { getAssistantResponder, MockResponder, StubResponder } from '../lib/assistant-responder.ts';
import { withTransaction } from '../db.ts';
import { resolveCreateModeAccessTx } from '../lib/create-mode/access.ts';
import { CreateModeResponder } from '../lib/create-mode/orchestrator.ts';
import { resolveEditModeAccessTx } from '../lib/edit-mode/access.ts';
import { EditModeResponder } from '../lib/edit-mode/orchestrator.ts';
import { resolveReverseEngineeringAccessTx } from '../lib/reverse-engineering/access.ts';
import { ReverseEngineeringResponder } from '../lib/reverse-engineering/orchestrator.ts';
import { sanitizeServerGenerativeArtifacts } from '../lib/generative-ui.ts';
import {
  buildArtifactsForStructuredResultTx,
  classifyUnifiedPrompt,
  UnifiedOrchestratorResponder,
} from '../lib/unified-orchestrator.ts';
import {
  detectCrossModeMismatch,
  getToolRequiredMode,
  MODE_ANNOUNCEMENT_COPY,
  MODE_TOOL_REGISTRY,
  normalizeProductionMode,
  SHARED_CAPABILITIES,
  validateToolForMode,
} from '../lib/mode-tool-registry.ts';
import { isAllowedPublicStyle } from '../lib/style-verification.ts';
import {
  appendConversationEvent,
  assembleMessagePartsFromEvents,
  buildSafeChatTitle,
  createConversationRun,
  finalizeConversationRun,
  getActiveRunForConversation,
  getConversationLastSeq,
  isDefaultConversationTitle,
  isRunCancelRequested,
  listConversationEventsAfter,
  listEventsForRun,
  registerRunAbortController,
  requestRunCancel,
  subscribeConversationEvents,
  type MessagePart,
} from '../lib/chat/event-store.ts';
import {
  setupSseHeaders,
  sleepAbortable,
  splitTextIntoStreamChunks,
  writeSseEvent,
  writeSseHeartbeat,
} from '../lib/chat/safe-stream.ts';
import { getLatestCompaction, maybeCompactConversation } from '../lib/chat/compaction.ts';
import {
  evaluateArtifactPolicyGate,
  listPolicyGateDecisions,
  recordPolicyGateDecisions,
} from '../lib/chat/policy-gate.ts';
import {
  clearConversationSelection,
  listConversationSelections,
  markSelectionsSentAndCollapse,
  selectionInputSchema,
  upsertConversationSelection,
  validateSelectionsForSend,
  type SelectionInput,
} from '../lib/chat/selection-service.ts';
import {
  decideConversationApproval,
  listConversationApprovals,
} from '../lib/chat/approval-service.ts';
import { resolveAuthorizedTurnContext } from '../lib/chat/context-resolver.ts';
import { listToolTraces } from '../lib/chat/tool-bridge.ts';
import { scrubSecrets } from '../lib/security/log-scrubber.ts';

export const messagesRouter = Router();
messagesRouter.use(requireAuth);

const conversationOwned = (id: string, userId: string) =>
  ownedOr404(db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as any, userId);

function parseMessageRow(row: any) {
  return {
    ...row,
    metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata || '{}') : (row.metadata || {}),
    structured_parts: typeof row.structured_parts === 'string' ? JSON.parse(row.structured_parts || 'null') : (row.structured_parts || null),
    parts: typeof row.parts === 'string' ? JSON.parse(row.parts || 'null') : (row.parts || null),
  };
}

function buildPlanStepPayload(todoCard: any) {
  if (!todoCard || !Array.isArray(todoCard.items) || todoCard.items.length === 0) return null;
  const steps = todoCard.items.map((item: any, idx: number) => ({
    id: String(item.id || `step_${idx + 1}`),
    label: String(item.text || item.label || `Step ${idx + 1}`),
    status:
      item.status === 'completed' || item.status === 'done'
        ? 'done'
        : item.status === 'in_progress' || item.status === 'running'
          ? 'running'
          : item.status === 'failed'
            ? 'failed'
            : item.status === 'skipped'
              ? 'skipped'
              : 'pending',
  }));
  const allDone = steps.every((s: any) => s.status === 'done' || s.status === 'skipped');
  return {
    planId: String(todoCard.id || 'plan_main'),
    title: String(todoCard.title || 'Execution plan'),
    steps,
    collapsed: allDone,
  };
}

function normalizeErrorForClient(err: any): { code: string; message: string; retryable: boolean } {
  const raw = scrubSecrets(String(err?.message || 'Unable to generate a response.'));
  return {
    code: typeof err?.code === 'string' ? err.code : 'RESPONDER_ERROR',
    message: raw.slice(0, 400),
    retryable: true,
  };
}

async function runAssistantTurn(params: {
  conv: any;
  userId: string;
  content: string;
  effectiveMode?: 'create' | 'edit' | 'reverse_engineering' | 'auto';
  responderType: unknown;
  attachments: string[];
  attachmentRoles: Record<string, string>;
  attachmentRightsConfirmed: Record<string, boolean>;
  selectionContext?: Record<string, unknown>;
  directionMode?: string;
  effectiveStyle: string;
  visualMode?: string;
  aspectRatio?: string;
  isEditing: boolean;
}) {
  const defaultResponder = getAssistantResponder();
  const isCustomTestResponder = defaultResponder.constructor?.name !== 'RealResponder';
  const roleValues = Object.values(params.attachmentRoles || {}).map((r) => String(r).toLowerCase());
  const crossModeCheck =
    params.responderType !== 'stub' &&
    !isCustomTestResponder &&
    params.effectiveMode &&
    params.effectiveMode !== 'auto'
      ? detectCrossModeMismatch(params.effectiveMode, params.content, {
          hasEditAttachments: roleValues.some((r) => ['edit_raw', 'raw_footage', 'source_footage'].includes(r)),
          hasRefAttachments: roleValues.some((r) => ['style_reference', 'reference_video'].includes(r)),
        })
      : { mismatch: false as const };

  let responderResult: Awaited<ReturnType<typeof defaultResponder.generateResponse>>;
  if (crossModeCheck.mismatch && crossModeCheck.requiredMode && params.effectiveMode && params.effectiveMode !== 'auto') {
    const activeCopy = MODE_ANNOUNCEMENT_COPY[params.effectiveMode];
    const targetCopy = MODE_ANNOUNCEMENT_COPY[crossModeCheck.requiredMode];
    responderResult = {
      content:
        `**${crossModeCheck.operationSummary || 'Cross-mode operation'} requires ${targetCopy.shortLabel} Mode**\n\n` +
        `${crossModeCheck.reason}\n\n` +
        `FRAMORA preserved your active **${activeCopy.shortLabel} Mode**, your conversation, and your project context without switching silently or running external tools.`,
      structured_parts: {
        mode: params.effectiveMode,
        blockedCrossModeOperation: true,
        requiredMode: crossModeCheck.requiredMode,
        allowedTools: MODE_TOOL_REGISTRY[params.effectiveMode],
        sharedCapabilities: [...SHARED_CAPABILITIES],
        suggestedModeSwitch: {
          requiredMode: crossModeCheck.requiredMode,
          label: `Switch to ${targetCopy.shortLabel} Mode`,
          reason: crossModeCheck.reason,
          operationSummary: crossModeCheck.operationSummary,
        },
        artifacts: [],
      },
      metadata: {
        mode: params.effectiveMode,
        composerMode: params.effectiveMode,
        blockedCrossModeOperation: true,
        requiredMode: crossModeCheck.requiredMode,
      },
    };
  } else {
    const responder =
      process.env.NODE_ENV !== 'production' && params.responderType === 'stub'
        ? new StubResponder()
        : params.effectiveMode === 'auto'
          ? new UnifiedOrchestratorResponder()
          : params.effectiveMode === 'create'
            ? new CreateModeResponder()
            : params.effectiveMode === 'edit'
              ? new EditModeResponder()
              : params.effectiveMode === 'reverse_engineering'
                ? new ReverseEngineeringResponder()
                : defaultResponder;
    responderResult = await responder.generateResponse(params.content, {
      userId: params.userId,
      projectId: params.conv.project_id,
      conversationId: params.conv.id,
      aspectRatio: params.aspectRatio || params.conv.aspect_ratio,
      selectedStyleId: params.effectiveStyle,
      visualMode: params.visualMode || params.conv.visual_mode,
      directionMode: params.directionMode || params.conv.direction_mode,
      editingMode: params.isEditing,
      attachments: params.attachments,
      attachmentRoles: params.attachmentRoles,
      attachmentRightsConfirmed: params.attachmentRightsConfirmed,
      selectionContext: params.selectionContext,
    });
  }

  let enrichedStructuredParts = responderResult.structured_parts || null;
  if (
    params.responderType !== 'stub' &&
    !isCustomTestResponder &&
    !enrichedStructuredParts?.blockedCrossModeOperation &&
    (!enrichedStructuredParts?.artifacts || !Array.isArray(enrichedStructuredParts.artifacts))
  ) {
    const inferredDomain =
      params.effectiveMode === 'edit'
        ? 'edit'
        : params.effectiveMode === 'reverse_engineering'
          ? 'reverse_engineering'
          : params.effectiveMode === 'create'
            ? 'create'
            : 'general';
    const { unifiedIntents } = classifyUnifiedPrompt(params.content, {
      hasSelectionClips: Boolean(
        params.selectionContext &&
          Array.isArray((params.selectionContext as any).clipIds) &&
          (params.selectionContext as any).clipIds.length > 0,
      ),
    });
    const derivedArtifacts = await withTransaction(
      { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'messages_enrich_artifacts' },
      (tx) =>
        buildArtifactsForStructuredResultTx(tx, {
          userId: params.userId,
          projectId: params.conv.project_id,
          conversationId: params.conv.id,
          domain: inferredDomain,
          unifiedIntents,
          structuredParts: enrichedStructuredParts as Record<string, any> | null,
        }),
    );
    enrichedStructuredParts = {
      ...(enrichedStructuredParts || {}),
      ...(params.effectiveMode ? { mode: params.effectiveMode } : {}),
      allowedTools:
        params.effectiveMode && params.effectiveMode !== 'auto'
          ? MODE_TOOL_REGISTRY[params.effectiveMode]
          : undefined,
      unifiedIntents: enrichedStructuredParts?.unifiedIntents || unifiedIntents,
      artifacts: derivedArtifacts,
    };
  }
  if (enrichedStructuredParts && Array.isArray((enrichedStructuredParts as any).generativeArtifacts)) {
    enrichedStructuredParts = {
      ...enrichedStructuredParts,
      generativeArtifacts: sanitizeServerGenerativeArtifacts((enrichedStructuredParts as any).generativeArtifacts),
    };
  }

  // Server-enforced progressive-disclosure policy gate (Phase 2):
  // Gates BOTH legacy `structuredParts.artifacts` AND `structuredParts.generativeArtifacts`.
  let pendingPolicyDecisions: ReturnType<typeof evaluateArtifactPolicyGate>['decisions'] = [];
  if (
    enrichedStructuredParts &&
    !enrichedStructuredParts.blockedCrossModeOperation &&
    (Array.isArray((enrichedStructuredParts as any).generativeArtifacts) ||
      Array.isArray((enrichedStructuredParts as any).artifacts))
  ) {
    const gate = evaluateArtifactPolicyGate({
      conversationId: params.conv.id,
      userId: params.userId,
      promptText: params.content,
      assistantContent: responderResult.content,
      generativeArtifacts: Array.isArray((enrichedStructuredParts as any).generativeArtifacts)
        ? (enrichedStructuredParts as any).generativeArtifacts
        : [],
      legacyArtifacts: Array.isArray((enrichedStructuredParts as any).artifacts)
        ? (enrichedStructuredParts as any).artifacts
        : [],
      persistAudit: false, // persisted once assistantMsgId + runId are attached below
    });
    pendingPolicyDecisions = gate.decisions;
    enrichedStructuredParts = {
      ...(enrichedStructuredParts as any),
      artifacts: gate.allowedLegacyArtifacts,
      generativeArtifacts: gate.allowedGenerativeArtifacts,
      policyApprovedExecutedCards: Boolean(
        gate.signals.userRequestedView || gate.signals.requiresApproval,
      ),
    } as any;
  }

  return {
    content: responderResult.content,
    metadata: responderResult.metadata || {},
    structuredParts: enrichedStructuredParts,
    policyDecisions: pendingPolicyDecisions,
  };
}

function finalizeAssistantMessageFromRun(params: {
  conversationId: string;
  userId: string;
  runId: string;
  assistantMsgId: string;
  metadata?: Record<string, unknown>;
  structuredParts?: any;
  fallbackStatus?: 'complete' | 'cancelled' | 'error';
  partial?: boolean;
}) {
  const runEvents = listEventsForRun(params.conversationId, params.userId, params.runId);
  const assembled = assembleMessagePartsFromEvents(runEvents);
  const finalStatus = params.fallbackStatus ?? assembled.status;
  const finalPartial = params.partial ?? assembled.partial;
  const msgStatus =
    finalStatus === 'cancelled' ? 'cancelled' : finalStatus === 'error' ? 'error' : 'sent';
  const mergedMeta = {
    ...(params.metadata || {}),
    partial: finalPartial,
    runStatus: finalStatus,
  };
  db.prepare(
    `UPDATE conversation_messages
     SET content = ?, metadata = ?, structured_parts = ?, parts = ?, status = ?, finalized_at = ?
     WHERE id = ? AND conversation_id = ?`,
  ).run(
    assembled.text,
    JSON.stringify(mergedMeta),
    JSON.stringify(params.structuredParts ?? null),
    JSON.stringify(assembled.parts),
    msgStatus,
    now(),
    params.assistantMsgId,
    params.conversationId,
  );
  return parseMessageRow(
    db.prepare(`SELECT * FROM conversation_messages WHERE id = ?`).get(params.assistantMsgId),
  );
}

async function executeStreamingRun(params: {
  conv: any;
  userId: string;
  runId: string;
  assistantMsgId: string;
  parentMessageId: string | null;
  branchId: string | null;
  executeWork: (signal: AbortSignal) => Promise<{
    content: string;
    metadata: Record<string, unknown>;
    structuredParts: any;
    policyDecisions?: ReturnType<typeof evaluateArtifactPolicyGate>['decisions'];
  }>;
  paceMs?: number;
}) {
  const ctrl = registerRunAbortController(params.runId);
  const startedAt = Date.now();
  const actId = uid('act');

  appendConversationEvent({
    conversationId: params.conv.id,
    userId: params.userId,
    runId: params.runId,
    messageId: params.assistantMsgId,
    type: 'message.start',
    payload: {
      role: 'assistant',
      parentMessageId: params.parentMessageId,
      branchId: params.branchId,
    },
  });

  appendConversationEvent({
    conversationId: params.conv.id,
    userId: params.userId,
    runId: params.runId,
    messageId: params.assistantMsgId,
    type: 'activity.start',
    payload: {
      activityId: actId,
      label: 'Preparing response',
      groupId: 'turn_work',
    },
  });

  let result: {
    content: string;
    metadata: Record<string, unknown>;
    structuredParts: any;
    policyDecisions?: ReturnType<typeof evaluateArtifactPolicyGate>['decisions'];
  } | null = null;
  try {
    result = await params.executeWork(ctrl.signal);
  } catch (err: any) {
    const cancelled = ctrl.signal.aborted || isRunCancelRequested(params.runId);
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'activity.end',
      payload: {
        activityId: actId,
        status: cancelled ? 'cancelled' : 'failed',
        elapsedMs: Date.now() - startedAt,
        summary: cancelled ? 'Cancelled by user' : 'Response failed',
      },
    });
    if (cancelled) {
      appendConversationEvent({
        conversationId: params.conv.id,
        userId: params.userId,
        runId: params.runId,
        messageId: params.assistantMsgId,
        type: 'message.end',
        payload: { status: 'cancelled', partial: false },
      });
      finalizeAssistantMessageFromRun({
        conversationId: params.conv.id,
        userId: params.userId,
        runId: params.runId,
        assistantMsgId: params.assistantMsgId,
        fallbackStatus: 'cancelled',
        partial: false,
      });
      finalizeConversationRun({
        runId: params.runId,
        conversationId: params.conv.id,
        userId: params.userId,
        status: 'cancelled',
        partial: false,
      });
      return;
    }

    const safeErr = normalizeErrorForClient(err);
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'error',
      payload: { ...safeErr, runId: params.runId },
    });
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'message.end',
      payload: { status: 'error', partial: false },
    });
    finalizeAssistantMessageFromRun({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      assistantMsgId: params.assistantMsgId,
      fallbackStatus: 'error',
      partial: false,
    });
    finalizeConversationRun({
      runId: params.runId,
      conversationId: params.conv.id,
      userId: params.userId,
      status: 'error',
      partial: false,
      errorCode: safeErr.code,
      errorMessage: safeErr.message,
    });
    return;
  }

  if (ctrl.signal.aborted || isRunCancelRequested(params.runId)) {
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'activity.end',
      payload: {
        activityId: actId,
        status: 'cancelled',
        elapsedMs: Date.now() - startedAt,
        summary: 'Cancelled before text output',
      },
    });
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'message.end',
      payload: { status: 'cancelled', partial: false },
    });
    finalizeAssistantMessageFromRun({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      assistantMsgId: params.assistantMsgId,
      fallbackStatus: 'cancelled',
      partial: false,
    });
    finalizeConversationRun({
      runId: params.runId,
      conversationId: params.conv.id,
      userId: params.userId,
      status: 'cancelled',
      partial: false,
    });
    return;
  }

  appendConversationEvent({
    conversationId: params.conv.id,
    userId: params.userId,
    runId: params.runId,
    messageId: params.assistantMsgId,
    type: 'activity.end',
    payload: {
      activityId: actId,
      status: 'done',
      elapsedMs: Date.now() - startedAt,
      summary: 'Response ready',
    },
  });

  // Emit real toolCalls as compact activity entries (never private chain-of-thought)
  const toolCalls = Array.isArray(result.structuredParts?.toolCalls)
    ? result.structuredParts.toolCalls
    : [];
  for (const tc of toolCalls.slice(0, 12)) {
    const tcId = String(tc.id || uid('act'));
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'activity.start',
      payload: {
        activityId: tcId,
        label: String(tc.summary || tc.commandOrPath || 'Step'),
        groupId: 'turn_work',
        detail: tc.commandOrPath ? String(tc.commandOrPath) : undefined,
      },
    });
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'activity.end',
      payload: {
        activityId: tcId,
        status: tc.status === 'error' ? 'failed' : 'done',
        summary: tc.output ? String(tc.output).slice(0, 300) : undefined,
      },
    });
  }

  const planPayload = buildPlanStepPayload(result.structuredParts?.todoCard);
  if (planPayload) {
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'plan.update',
      payload: planPayload,
    });
  }

  const chunks = splitTextIntoStreamChunks(result.content, 48);
  let emittedAnyText = false;
  let wasCancelled = false;
  const paceMs = params.paceMs ?? 0;

  for (let i = 0; i < chunks.length; i++) {
    if (ctrl.signal.aborted || isRunCancelRequested(params.runId)) {
      wasCancelled = true;
      break;
    }
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'text.delta',
      payload: { delta: chunks[i] },
    });
    emittedAnyText = true;
    if (paceMs > 0 && i < chunks.length - 1) {
      const ok = await sleepAbortable(paceMs, ctrl.signal);
      if (!ok || isRunCancelRequested(params.runId)) {
        wasCancelled = true;
        break;
      }
    }
  }

  if (wasCancelled) {
    appendConversationEvent({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      messageId: params.assistantMsgId,
      type: 'message.end',
      payload: { status: 'cancelled', partial: emittedAnyText },
    });
    finalizeAssistantMessageFromRun({
      conversationId: params.conv.id,
      userId: params.userId,
      runId: params.runId,
      assistantMsgId: params.assistantMsgId,
      metadata: result.metadata,
      structuredParts: result.structuredParts,
      fallbackStatus: 'cancelled',
      partial: emittedAnyText,
    });
    finalizeConversationRun({
      runId: params.runId,
      conversationId: params.conv.id,
      userId: params.userId,
      status: 'cancelled',
      partial: emittedAnyText,
    });
    return;
  }

  // Persist policy-gate audit decisions bound to this exact message/run
  if (Array.isArray(result.policyDecisions) && result.policyDecisions.length > 0) {
    recordPolicyGateDecisions({
      conversationId: params.conv.id,
      userId: params.userId,
      messageId: params.assistantMsgId,
      runId: params.runId,
      decisions: result.policyDecisions,
    });
  }

  // Emit artifact events for policy-approved artifacts (in-place updates emit artifact.update)
  const genArts = Array.isArray(result.structuredParts?.generativeArtifacts)
    ? result.structuredParts.generativeArtifacts
    : [];
  for (const art of genArts) {
    if (art && typeof art === 'object' && art.id) {
      appendConversationEvent({
        conversationId: params.conv.id,
        userId: params.userId,
        runId: params.runId,
        messageId: params.assistantMsgId,
        type: art.status === 'updated' ? 'artifact.update' : 'artifact.create',
        payload: { artifact: art },
      });
    }
  }

  const compaction = maybeCompactConversation(params.conv.id, params.userId);
  appendConversationEvent({
    conversationId: params.conv.id,
    userId: params.userId,
    runId: params.runId,
    messageId: params.assistantMsgId,
    type: 'message.end',
    payload: {
      status: 'complete',
      partial: false,
      ...(compaction ? { compactedUpToSeq: compaction.upToSeq } : {}),
    },
  });

  finalizeAssistantMessageFromRun({
    conversationId: params.conv.id,
    userId: params.userId,
    runId: params.runId,
    assistantMsgId: params.assistantMsgId,
    metadata: result.metadata,
    structuredParts: result.structuredParts,
    fallbackStatus: 'complete',
    partial: false,
  });
  finalizeConversationRun({
    runId: params.runId,
    conversationId: params.conv.id,
    userId: params.userId,
    status: 'complete',
    partial: false,
  });
}

// SSE ordered event stream with Last-Event-ID / ?afterSeq=N reconnect resume
messagesRouter.get('/conversations/:conversationId/events', (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const headerLastId = req.headers['last-event-id'];
  const rawAfter =
    typeof headerLastId === 'string' && headerLastId.trim() !== ''
      ? headerLastId
      : (req.query.afterSeq as string | undefined);
  const afterSeq = rawAfter !== undefined ? Math.max(0, parseInt(rawAfter, 10) || 0) : 0;

  setupSseHeaders(res);

  let lastEmittedSeq = afterSeq;
  const replay = listConversationEventsAfter(conv.id, req.user!.id, afterSeq, 1000);
  for (const ev of replay) {
    if (ev.seq > lastEmittedSeq) {
      writeSseEvent(res, ev);
      lastEmittedSeq = ev.seq;
    }
  }

  const unsubscribe = subscribeConversationEvents(conv.id, (ev) => {
    if (res.writableEnded || ev.seq <= lastEmittedSeq) return;
    writeSseEvent(res, ev);
    lastEmittedSeq = ev.seq;
  });

  const heartbeatTimer = setInterval(() => {
    if (res.writableEnded) {
      cleanup();
      return;
    }
    writeSseHeartbeat(res);
  }, 15_000);

  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeatTimer);
    unsubscribe();
  };
  req.on('close', cleanup);
  req.on('aborted', cleanup);
  res.on('close', cleanup);
});

// Cancel a currently running streaming turn safely
messagesRouter.post('/conversations/:conversationId/runs/:runId/cancel', requireVerifiedEmail, (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const out = requestRunCancel(conv.id, String(req.params.runId), req.user!.id);
  if (!out.found) return res.status(404).json({ error: 'Run not found' });

  return res.json({
    ok: true,
    runId: String(req.params.runId),
    status: out.alreadyFinished ? out.run?.status : 'cancelling',
    alreadyFinished: out.alreadyFinished,
  });
});

// List persistent typed selections (server recomputes live staleness)
messagesRouter.get('/conversations/:conversationId/selections', (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });
  return res.json({
    selections: listConversationSelections(conv.id, req.user!.id),
  });
});

// Upsert a persistent typed selection for one artifact in this conversation
messagesRouter.post('/conversations/:conversationId/selections', requireVerifiedEmail, (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const parsed = selectionInputSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid selection payload', details: parsed.error.issues[0]?.message });
  }

  const out = upsertConversationSelection(conv.id, req.user!.id, parsed.data);
  if (!out.ok) {
    return res.status(out.status).json({ error: out.error, code: out.code });
  }
  return res.status(200).json({ selection: out.selection });
});

// Clear a single selection chip without affecting other artifacts
messagesRouter.delete('/conversations/:conversationId/selections/:selectionId', requireVerifiedEmail, (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });
  const ok = clearConversationSelection(conv.id, req.user!.id, String(req.params.selectionId));
  if (!ok) return res.status(404).json({ error: 'Selection not found' });
  return res.json({ ok: true });
});

// Read immutable progressive-disclosure policy-gate audit log for this conversation
messagesRouter.get('/conversations/:conversationId/policy-gate-decisions', (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });
  const limit = parseInt(req.query.limit as string, 10) || 100;
  return res.json({ decisions: listPolicyGateDecisions(conv.id, req.user!.id, limit) });
});

// List server-bound approvals (recomputes live expiry & revision staleness)
messagesRouter.get('/conversations/:conversationId/approvals', (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });
  return res.json({ approvals: listConversationApprovals(conv.id, req.user!.id) });
});

// Decide a server-bound approval (authenticated user only — AI can never approve; bound to revision + content hash)
messagesRouter.post('/conversations/:conversationId/approvals/:approvalId/decide', requireVerifiedEmail, (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const parsed = z.object({
    optionId: z.string().trim().min(1).max(80),
    expectedRevisionId: z.string().trim().min(1).max(160),
    expectedContentHash: z.string().trim().min(4).max(160),
    actorKind: z.enum(['user', 'ai', 'model', 'system']).optional().default('user'),
  }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid approval decision payload' });
  }

  const out = decideConversationApproval({
    conversationId: conv.id,
    userId: req.user!.id,
    approvalId: String(req.params.approvalId),
    optionId: parsed.data.optionId,
    expectedRevisionId: parsed.data.expectedRevisionId,
    expectedContentHash: parsed.data.expectedContentHash,
    actorKind: parsed.data.actorKind,
  });
  if (!out.ok) {
    return res.status(out.status).json({ error: out.error, code: out.code });
  }
  return res.json({ approval: out.approval });
});

// Read append-only typed tool bridge execution traces for this conversation
messagesRouter.get('/conversations/:conversationId/tool-traces', (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });
  const limit = parseInt(req.query.limit as string, 10) || 100;
  return res.json({ traces: listToolTraces(conv.id, req.user!.id, limit) });
});

// List messages for a conversation with reverse-cursor pagination (newest window by default) + resume metadata
messagesRouter.get('/conversations/:conversationId/messages', (req, res) => {
  const conv = conversationOwned(req.params.conversationId, req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 100, 1), 200);
  const cursor = typeof req.query.cursor === 'string' && req.query.cursor.trim() ? req.query.cursor.trim() : null;
  const order = req.query.order === 'asc' ? 'asc' : 'desc';

  let cursorTs: string | null = null;
  let cursorId: string | null = null;
  if (cursor) {
    const sepIdx = cursor.lastIndexOf('|');
    if (sepIdx > 0) {
      cursorTs = cursor.slice(0, sepIdx);
      cursorId = cursor.slice(sepIdx + 1);
    } else {
      cursorTs = cursor;
    }
  }

  let query = 'SELECT * FROM conversation_messages WHERE conversation_id = ?';
  const params: any[] = [conv.id];

  if (cursorTs) {
    if (order === 'asc') {
      if (cursorId) {
        query += ' AND (created_at > ? OR (created_at = ? AND id > ?))';
        params.push(cursorTs, cursorTs, cursorId);
      } else {
        query += ' AND created_at > ?';
        params.push(cursorTs);
      }
    } else if (cursorId) {
      query += ' AND (created_at < ? OR (created_at = ? AND id < ?))';
      params.push(cursorTs, cursorTs, cursorId);
    } else {
      query += ' AND created_at < ?';
      params.push(cursorTs);
    }
  }

  query += order === 'asc'
    ? ' ORDER BY created_at ASC, id ASC LIMIT ?'
    : ' ORDER BY created_at DESC, id DESC LIMIT ?';
  params.push(limit + 1);

  const rows = db.prepare(query).all(...params) as any[];
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  if (order === 'desc') {
    pageRows.reverse(); // return chronological oldest -> newest for display
  }
  const items = pageRows.map(parseMessageRow);
  const boundary = order === 'asc' ? items[items.length - 1] : items[0];
  const nextCursor = hasMore && boundary ? `${boundary.created_at}|${boundary.id}` : null;

  return res.json({
    messages: items,
    hasMore,
    nextCursor,
    lastSeq: getConversationLastSeq(conv.id, req.user!.id),
    activeRun: getActiveRunForConversation(conv.id, req.user!.id),
    compaction: getLatestCompaction(conv.id, req.user!.id),
  });
});

// Create a new message and trigger AssistantResponder
messagesRouter.post('/conversations/:conversationId/messages', requireVerifiedEmail, async (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const parsed = z.object({
    content: z.string().trim().min(1).max(10000),
    attachments: z.array(z.string()).optional().default([]),
    attachmentRoles: z.record(z.string(), z.string()).optional().default({}),
    attachmentRightsConfirmed: z.record(z.string(), z.boolean()).optional().default({}),
    selectionContext: z.record(z.string(), z.unknown()).optional(),
    selections: z.array(selectionInputSchema).max(20).optional().default([]),
    directionMode: z.enum(['ask', 'auto', 'plan']).optional(),
    animationStyle: z.string().optional(),
    visualMode: z.string().optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(),
    editingMode: z.boolean().optional(),
    sourceVideo: z.string().optional(),
    composerMode: z.enum(['create', 'edit', 'reverse_engineering', 'auto']).optional(),
    requestedTool: z.string().trim().min(1).max(100).optional(),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
    parentMessageId: z.string().trim().min(1).max(160).optional(),
    branchId: z.string().trim().min(1).max(120).optional(),
    stream: z.boolean().optional().default(false),
    streamPaceMs: z.number().int().min(0).max(100).optional(),
  }).safeParse(req.body);

  if (!parsed.success) return res.status(400).json({ error: 'Invalid message payload or mode' });

  const {
    content,
    attachments,
    attachmentRoles,
    attachmentRightsConfirmed,
    selectionContext,
    selections,
    directionMode,
    animationStyle,
    visualMode,
    aspectRatio,
    editingMode,
    sourceVideo,
    composerMode,
    requestedTool,
    idempotencyKey,
    parentMessageId,
    branchId,
    stream,
    streamPaceMs,
  } = parsed.data;

  // Idempotency guard: duplicate retries return the original run/messages cleanly
  if (idempotencyKey) {
    const existingRun = db
      .prepare(
        `SELECT * FROM conversation_runs
         WHERE conversation_id = ? AND user_id = ? AND idempotency_key = ?`,
      )
      .get(conv.id, req.user!.id, idempotencyKey) as any;
    if (existingRun) {
      const existingUserMsg = existingRun.user_message_id
        ? db.prepare(`SELECT * FROM conversation_messages WHERE id = ?`).get(existingRun.user_message_id)
        : null;
      const existingAssistantMsg = existingRun.assistant_message_id
        ? db.prepare(`SELECT * FROM conversation_messages WHERE id = ?`).get(existingRun.assistant_message_id)
        : null;
      const statusCode = stream && existingRun.status === 'running' ? 202 : 200;
      return res.status(statusCode).json({
        userMessage: existingUserMsg ? parseMessageRow(existingUserMsg) : null,
        assistantMessage: existingAssistantMsg ? parseMessageRow(existingAssistantMsg) : null,
        runId: existingRun.id,
        branchId: existingRun.branch_id ?? null,
        lastSeq: Number(existingRun.last_seq ?? getConversationLastSeq(conv.id, req.user!.id)),
        replayed: true,
      });
    }
  }

  const convActiveMode = normalizeProductionMode(conv.active_composer_mode);

  if (composerMode === 'create') {
    const access = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'messages_create_mode_gate' },
      (tx) => resolveCreateModeAccessTx(tx, req.user),
    );
    if (!access.authorized) {
      return res.status(403).json({
        error: access.reason,
        code: 'CREATE_MODE_INTERNAL_ONLY',
      });
    }
  } else if (composerMode === 'edit') {
    const access = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'messages_edit_mode_gate' },
      (tx) => resolveEditModeAccessTx(tx, req.user),
    );
    if (!access.authorized) {
      return res.status(403).json({
        error: access.reason,
        code: 'EDIT_MODE_INTERNAL_ONLY',
      });
    }
  } else if (composerMode === 'reverse_engineering') {
    const access = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'messages_re_mode_gate' },
      (tx) => resolveReverseEngineeringAccessTx(tx, req.user),
    );
    if (!access.authorized) {
      return res.status(403).json({
        error: access.reason,
        code: 'RE_MODE_INTERNAL_ONLY',
      });
    }
  }

  // Server-enforced Mode Tool Isolation (Test 7): fail closed if requesting a tool/mode outside active conversation mode.
  if (requestedTool && !validateToolForMode(convActiveMode, requestedTool)) {
    return res.status(403).json({
      error: `Tool "${requestedTool}" is restricted to ${getToolRequiredMode(requestedTool) ?? 'another'} mode and cannot be invoked while conversation is in ${convActiveMode} mode.`,
      code: 'CROSS_MODE_TOOL_FORBIDDEN',
      activeMode: convActiveMode,
      requestedTool,
      requiredMode: getToolRequiredMode(requestedTool),
      allowedTools: MODE_TOOL_REGISTRY[convActiveMode],
      sharedCapabilities: [...SHARED_CAPABILITIES],
    });
  }

  if (composerMode && composerMode !== 'auto' && composerMode !== convActiveMode) {
    return res.status(403).json({
      error: `Conversation is currently in ${MODE_ANNOUNCEMENT_COPY[convActiveMode].shortLabel} Mode; switch mode via PATCH /api/composer/sessions/${conv.id}/mode before executing ${MODE_ANNOUNCEMENT_COPY[composerMode].shortLabel} Mode operations.`,
      code: 'MODE_ISOLATION_VIOLATION',
      activeMode: convActiveMode,
      requestedMode: composerMode,
      allowedTools: MODE_TOOL_REGISTRY[convActiveMode],
      sharedCapabilities: [...SHARED_CAPABILITIES],
    });
  }

  // Validate animation style if explicitly provided
  if (animationStyle && !isAllowedPublicStyle(animationStyle)) {
    return res.status(400).json({ error: 'Invalid animation style selected' });
  }

  // Validate visual mode if provided
  if (visualMode && !['custom', 'user_selected', 'hybrid'].includes(visualMode)) {
    return res.status(400).json({ error: 'Invalid visual mode' });
  }

  // Legacy inline editing mode check applies only to General Chat inline editing toggle (never explicit Edit or Unified Auto routing)
  const isEditing = editingMode !== undefined ? editingMode : Boolean(conv.editing_mode);
  if (composerMode !== 'edit' && composerMode !== 'auto' && isEditing) {
    let hasVideo = false;
    if (sourceVideo) {
      const v = db.prepare('SELECT id, kind, mime, detected_mime FROM project_assets WHERE id = ? AND user_id = ?').get(sourceVideo, req.user!.id) as any;
      if (v && (v.kind === 'reference_video' || (v.mime && v.mime.startsWith('video/')) || (v.detected_mime && v.detected_mime.startsWith('video/')))) {
        hasVideo = true;
      }
    }
    if (!hasVideo && attachments.length > 0) {
      for (const assetId of attachments) {
        const v = db.prepare('SELECT id, kind, mime, detected_mime FROM project_assets WHERE id = ? AND user_id = ?').get(assetId, req.user!.id) as any;
        if (v && (v.kind === 'reference_video' || (v.mime && v.mime.startsWith('video/')) || (v.detected_mime && v.detected_mime.startsWith('video/')))) {
          hasVideo = true;
          break;
        }
      }
    }
    if (!hasVideo) {
      return res.status(400).json({ error: 'Editing mode requires an attached video' });
    }
  }

  // Determine effective animation style (handle unpublishing gracefully)
  let effectiveStyle = animationStyle || conv.selected_style_id || 'auto';
  if (!isAllowedPublicStyle(effectiveStyle)) {
    effectiveStyle = 'auto'; // Gracefully fall back to Auto if style was unpublished
  }

  // Validate structured selections strictly BEFORE inserting any message or running tools
  let validatedSelections: SelectionInput[] = [];
  if (selections.length > 0) {
    const selCheck = validateSelectionsForSend(conv.id, req.user!.id, selections);
    if (!selCheck.ok) {
      return res.status(selCheck.status).json({
        error: selCheck.error,
        code: selCheck.code,
        ...(selCheck.staleSelectionIds ? { staleSelectionIds: selCheck.staleSelectionIds } : {}),
      });
    }
    validatedSelections = selCheck.validated;
  }

  const timestamp = now();
  const userMsgId = uid('msg');
  const assistantMsgId = uid('msg');
  const resolvedBranchId = branchId || uid('br');
  const userParts: MessagePart[] = [
    ...validatedSelections.map((sel) => ({
      version: 1 as const,
      id: uid('selref'),
      type: 'selection_ref' as const,
      data: {
        selectionId: sel.id ?? null,
        sourceArtifactId: sel.sourceArtifactId,
        sourceArtifactRevision: sel.sourceArtifactRevision,
        itemType: sel.itemType,
        itemIds: sel.itemIds,
        ranges: sel.ranges,
        projectId: sel.projectId ?? null,
        timelineRevisionId: sel.timelineRevisionId ?? null,
        sourceLabel: sel.label,
        label: sel.label,
      },
    })),
    ...(selectionContext && validatedSelections.length === 0
      ? [{ version: 1 as const, id: uid('selref'), type: 'selection_ref' as const, data: selectionContext }]
      : []),
    { version: 1 as const, id: 'text_main', type: 'text' as const, data: { text: content } },
  ];

  // Resolve authorized context & delimit untrusted prompt text against prompt-injection
  const authorizedCtx = resolveAuthorizedTurnContext({
    conversationId: conv.id,
    userId: req.user!.id,
    activeMode: composerMode || 'auto',
    userPrompt: content,
    validatedSelections,
  });

  // Insert user message with format metadata + versioned parts
  const userMetadata = {
    attachments,
    attachmentRoles,
    selectionContext: selectionContext || null,
    selections: validatedSelections,
    promptInjectionDetected: Boolean(authorizedCtx?.promptInjectionDetected),
    composerMode: composerMode || null,
    directionMode: directionMode || conv.direction_mode,
    animationStyle: effectiveStyle,
    visualMode: visualMode || conv.visual_mode,
    aspectRatio: aspectRatio || conv.aspect_ratio,
    editingMode: isEditing,
    sourceVideo: sourceVideo || null,
  };
  db.prepare(`
    INSERT INTO conversation_messages (
      id, conversation_id, user_id, role, content, metadata, parts,
      parent_message_id, branch_id, idempotency_key, created_at, status, finalized_at
    ) VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, 'sent', ?)
  `).run(
    userMsgId,
    conv.id,
    req.user!.id,
    content,
    JSON.stringify(userMetadata),
    JSON.stringify(userParts),
    parentMessageId ?? null,
    resolvedBranchId,
    idempotencyKey ?? null,
    timestamp,
    timestamp,
  );

  // Auto-title conversation on first meaningful prompt when using default title
  if (isDefaultConversationTitle(conv.title)) {
    const autoTitle = buildSafeChatTitle(content);
    db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(autoTitle, conv.id);
  }

  // Mark submitted selections as read-only sent references and collapse source artifacts
  if (validatedSelections.length > 0) {
    markSelectionsSentAndCollapse({
      conversationId: conv.id,
      userId: req.user!.id,
      userMsgId,
      validated: validatedSelections,
    });
  }

  // Link attachments to this conversation if provided
  if (attachments.length > 0) {
    for (const assetId of attachments) {
      db.prepare('UPDATE project_assets SET conversation_id = ? WHERE id = ? AND user_id = ?').run(conv.id, assetId, req.user!.id);
    }
  }

  // Update conversation settings if format fields were provided
  if (animationStyle) db.prepare('UPDATE conversations SET selected_style_id = ? WHERE id = ?').run(animationStyle, conv.id);
  if (visualMode) db.prepare('UPDATE conversations SET visual_mode = ? WHERE id = ?').run(visualMode, conv.id);
  if (aspectRatio) db.prepare('UPDATE conversations SET aspect_ratio = ? WHERE id = ?').run(aspectRatio, conv.id);
  if (editingMode !== undefined) db.prepare('UPDATE conversations SET editing_mode = ? WHERE id = ?').run(Boolean(editingMode), conv.id);
  if (directionMode) db.prepare('UPDATE conversations SET direction_mode = ? WHERE id = ?').run(directionMode, conv.id);

  // Update timestamps
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(timestamp, conv.id);
  db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(timestamp, conv.project_id);

  // Placeholder assistant message linked to durable run
  const startSeq = getConversationLastSeq(conv.id, req.user!.id);
  const { run } = createConversationRun({
    conversationId: conv.id,
    userId: req.user!.id,
    userMessageId: userMsgId,
    assistantMessageId: assistantMsgId,
    parentMessageId: userMsgId,
    branchId: resolvedBranchId,
    idempotencyKey: idempotencyKey ?? null,
  });

  db.prepare(`
    INSERT INTO conversation_messages (
      id, conversation_id, user_id, role, content, metadata, structured_parts, parts,
      parent_message_id, branch_id, run_id, created_at, status
    ) VALUES (?, ?, ?, 'assistant', '', '{}'::jsonb, NULL, '[]'::jsonb, ?, ?, ?, ?, 'streaming')
  `).run(assistantMsgId, conv.id, req.user!.id, userMsgId, resolvedBranchId, run.id, now());

  const responderType = req.headers['x-assistant-responder'];
  const effectiveMode =
    composerMode === 'auto'
      ? 'auto'
      : composerMode
        ? composerMode
        : undefined;

  const executeWork = async () =>
    runAssistantTurn({
      conv,
      userId: req.user!.id,
      content,
      effectiveMode,
      responderType,
      attachments,
      attachmentRoles,
      attachmentRightsConfirmed,
      selectionContext,
      directionMode,
      effectiveStyle,
      visualMode,
      aspectRatio,
      isEditing,
    });

  const userMsg = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(userMsgId));

  if (stream) {
    const assistantPlaceholder = parseMessageRow(
      db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(assistantMsgId),
    );
    const paceMs = process.env.NODE_ENV !== 'production' && typeof streamPaceMs === 'number' ? streamPaceMs : 8;
    void executeStreamingRun({
      conv,
      userId: req.user!.id,
      runId: run.id,
      assistantMsgId,
      parentMessageId: userMsgId,
      branchId: resolvedBranchId,
      executeWork,
      paceMs,
    }).catch((err) => {
      console.error('[messages] streaming run error (send):', scrubSecrets(String(err?.message || err)));
    });
    return res.status(202).json({
      userMessage: userMsg,
      assistantMessage: assistantPlaceholder,
      runId: run.id,
      branchId: resolvedBranchId,
      startSeq,
      replayed: false,
    });
  }

  await executeStreamingRun({
    conv,
    userId: req.user!.id,
    runId: run.id,
    assistantMsgId,
    parentMessageId: userMsgId,
    branchId: resolvedBranchId,
    executeWork,
    paceMs: 0,
  });

  const assistantMsg = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(assistantMsgId));

  return res.status(201).json({
    userMessage: userMsg,
    assistantMessage: assistantMsg,
    runId: run.id,
    branchId: resolvedBranchId,
    lastSeq: getConversationLastSeq(conv.id, req.user!.id),
    replayed: false,
  });
});

// Record feedback (thumbs up / down / clear)
messagesRouter.patch('/messages/:id/feedback', requireVerifiedEmail, (req, res) => {
  const msg = db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(req.params.id) as any;
  if (!msg) return res.status(404).json({ error: 'Message not found' });

  // Check ownership through conversation (non-disclosing 404 per ownedOr404)
  const conv = conversationOwned(msg.conversation_id, req.user!.id);
  if (!conv) return res.status(404).json({ error: 'Message not found' });

  const parsed = z.object({
    feedback: z.enum(['up', 'down']).nullable(),
  }).safeParse(req.body);

  if (!parsed.success) return res.status(400).json({ error: 'Invalid feedback value' });

  db.prepare('UPDATE conversation_messages SET feedback = ? WHERE id = ?').run(parsed.data.feedback, msg.id);
  const updated = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(msg.id));

  return res.json({ message: updated });
});

// Persist validated in-place Generative UI artifact updates onto an existing message
messagesRouter.patch('/conversations/:conversationId/messages/:messageId/artifacts', requireVerifiedEmail, (req, res) => {
  const conv = conversationOwned(String(req.params.conversationId), req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const msg = db
    .prepare('SELECT * FROM conversation_messages WHERE id = ? AND conversation_id = ?')
    .get(String(req.params.messageId), conv.id) as any;
  if (!msg) return res.status(404).json({ error: 'Message not found' });

  const parsed = z.object({
    generativeArtifacts: z.array(z.unknown()).max(8),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid generative artifacts payload' });

  const sanitizedIncoming = sanitizeServerGenerativeArtifacts(parsed.data.generativeArtifacts);
  const existingStructured =
    typeof msg.structured_parts === 'string'
      ? JSON.parse(msg.structured_parts || 'null')
      : (msg.structured_parts || null);

  const currentList: any[] = Array.isArray(existingStructured?.generativeArtifacts)
    ? [...existingStructured.generativeArtifacts]
    : [];

  for (const nextArt of sanitizedIncoming) {
    const idx = currentList.findIndex((item) => item && item.id === nextArt.id);
    if (idx !== -1) {
      const prevRev = typeof currentList[idx].revision === 'number' ? currentList[idx].revision : 0;
      if (nextArt.revision >= prevRev) {
        currentList[idx] = nextArt;
      }
    } else {
      currentList.push(nextArt);
    }
  }

  const nextStructured = {
    ...(existingStructured || {}),
    generativeArtifacts: currentList.slice(0, 8),
  };

  db.prepare('UPDATE conversation_messages SET structured_parts = ? WHERE id = ? AND conversation_id = ?').run(
    JSON.stringify(nextStructured),
    msg.id,
    conv.id,
  );
  const updated = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(msg.id));
  return res.json({ message: updated });
});

// Retry message response (non-destructive: creates a new assistant branch keeping old reply viewable)
messagesRouter.post('/messages/:id/retry', requireVerifiedEmail, async (req, res) => {
  const msg = db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(req.params.id) as any;
  if (!msg) return res.status(404).json({ error: 'Message not found' });

  const conv = conversationOwned(msg.conversation_id, req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Message not found' });

  const optsParsed = z.object({
    stream: z.boolean().optional().default(false),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
  }).safeParse(req.body ?? {});
  const stream = optsParsed.success ? optsParsed.data.stream : false;
  const idempotencyKey = optsParsed.success ? optsParsed.data.idempotencyKey : undefined;

  let promptText = msg.content;
  let parentUserMsgId: string | null = msg.role === 'user' ? msg.id : (msg.parent_message_id ?? null);
  const precedingAttachments: string[] = [];
  let precedingEditingMode = Boolean(conv.editing_mode);

  if (msg.role === 'assistant') {
    const precedingUserMsg = (parentUserMsgId
      ? db.prepare(`SELECT * FROM conversation_messages WHERE id = ? AND conversation_id = ?`).get(parentUserMsgId, conv.id)
      : db.prepare(`
          SELECT * FROM conversation_messages
          WHERE conversation_id = ? AND role = 'user' AND created_at <= ?
          ORDER BY created_at DESC LIMIT 1
        `).get(conv.id, msg.created_at)) as any;
    if (precedingUserMsg) {
      parentUserMsgId = precedingUserMsg.id;
      promptText = precedingUserMsg.content;
      try {
        const meta = typeof precedingUserMsg.metadata === 'string' ? JSON.parse(precedingUserMsg.metadata || '{}') : precedingUserMsg.metadata;
        if (Array.isArray(meta?.attachments)) {
          precedingAttachments.push(...meta.attachments);
        }
        if (meta?.editingMode !== undefined) {
          precedingEditingMode = Boolean(meta.editingMode);
        }
      } catch {}
    }
  }

  const responderType = req.headers['x-assistant-responder'];
  const newAssistantMsgId = uid('msg');
  const branchId = uid('br');
  const startSeq = getConversationLastSeq(conv.id, req.user!.id);
  const { run } = createConversationRun({
    conversationId: conv.id,
    userId: req.user!.id,
    userMessageId: parentUserMsgId,
    assistantMessageId: newAssistantMsgId,
    parentMessageId: parentUserMsgId,
    branchId,
    idempotencyKey: idempotencyKey ?? null,
  });

  db.prepare(`
    INSERT INTO conversation_messages (
      id, conversation_id, user_id, role, content, metadata, structured_parts, parts,
      parent_message_id, branch_id, run_id, created_at, status
    ) VALUES (?, ?, ?, 'assistant', '', '{}'::jsonb, NULL, '[]'::jsonb, ?, ?, ?, ?, 'streaming')
  `).run(newAssistantMsgId, conv.id, req.user!.id, parentUserMsgId, branchId, run.id, now());

  const executeWork = async () =>
    runAssistantTurn({
      conv,
      userId: req.user!.id,
      content: promptText,
      effectiveMode: normalizeProductionMode(conv.active_composer_mode),
      responderType,
      attachments: precedingAttachments,
      attachmentRoles: {},
      attachmentRightsConfirmed: {},
      directionMode: conv.direction_mode,
      effectiveStyle: conv.selected_style_id || 'auto',
      visualMode: conv.visual_mode,
      aspectRatio: conv.aspect_ratio,
      isEditing: precedingEditingMode,
    });

  if (stream) {
    const placeholder = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(newAssistantMsgId));
    void executeStreamingRun({
      conv,
      userId: req.user!.id,
      runId: run.id,
      assistantMsgId: newAssistantMsgId,
      parentMessageId: parentUserMsgId,
      branchId,
      executeWork,
      paceMs: process.env.NODE_ENV !== 'production' ? 8 : 8,
    }).catch((err) => {
      console.error('[messages] streaming run error (retry):', scrubSecrets(String(err?.message || err)));
    });
    return res.status(202).json({
      assistantMessage: placeholder,
      previousMessageId: msg.id,
      runId: run.id,
      branchId,
      startSeq,
    });
  }

  await executeStreamingRun({
    conv,
    userId: req.user!.id,
    runId: run.id,
    assistantMsgId: newAssistantMsgId,
    parentMessageId: parentUserMsgId,
    branchId,
    executeWork,
    paceMs: 0,
  });

  const created = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(newAssistantMsgId));
  return res.status(201).json({
    assistantMessage: created,
    previousMessageId: msg.id,
    branchId,
    runId: run.id,
  });
});

// Edit-and-resend a user message (creates a new branch; preserves original message & reply)
messagesRouter.post('/messages/:id/edit-resend', requireVerifiedEmail, async (req, res) => {
  const origMsg = db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(req.params.id) as any;
  if (!origMsg || origMsg.role !== 'user') return res.status(404).json({ error: 'User message not found' });

  const conv = conversationOwned(origMsg.conversation_id, req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Message not found' });

  const parsed = z.object({
    content: z.string().trim().min(1).max(10000),
    stream: z.boolean().optional().default(false),
    idempotencyKey: z.string().trim().min(1).max(128).optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Edited message content is required' });

  const origMeta = typeof origMsg.metadata === 'string' ? JSON.parse(origMsg.metadata || '{}') : (origMsg.metadata || {});
  const branchId = uid('br');
  const branchParentId = origMsg.parent_message_id ?? origMsg.id;
  const newUserMsgId = uid('msg');
  const newAssistantMsgId = uid('msg');
  const ts = now();

  const userParts: MessagePart[] = [
    ...(origMeta?.selectionContext
      ? [{ version: 1 as const, id: uid('selref'), type: 'selection_ref' as const, data: origMeta.selectionContext }]
      : []),
    { version: 1 as const, id: 'text_main', type: 'text' as const, data: { text: parsed.data.content } },
  ];

  db.prepare(`
    INSERT INTO conversation_messages (
      id, conversation_id, user_id, role, content, metadata, parts,
      parent_message_id, branch_id, idempotency_key, created_at, status, finalized_at
    ) VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, 'sent', ?)
  `).run(
    newUserMsgId,
    conv.id,
    req.user!.id,
    parsed.data.content,
    JSON.stringify({ ...origMeta, editedFromMessageId: origMsg.id }),
    JSON.stringify(userParts),
    branchParentId,
    branchId,
    parsed.data.idempotencyKey ?? null,
    ts,
    ts,
  );

  const startSeq = getConversationLastSeq(conv.id, req.user!.id);
  const { run } = createConversationRun({
    conversationId: conv.id,
    userId: req.user!.id,
    userMessageId: newUserMsgId,
    assistantMessageId: newAssistantMsgId,
    parentMessageId: newUserMsgId,
    branchId,
    idempotencyKey: parsed.data.idempotencyKey ?? null,
  });

  db.prepare(`
    INSERT INTO conversation_messages (
      id, conversation_id, user_id, role, content, metadata, structured_parts, parts,
      parent_message_id, branch_id, run_id, created_at, status
    ) VALUES (?, ?, ?, 'assistant', '', '{}'::jsonb, NULL, '[]'::jsonb, ?, ?, ?, ?, 'streaming')
  `).run(newAssistantMsgId, conv.id, req.user!.id, newUserMsgId, branchId, run.id, now());

  const responderType = req.headers['x-assistant-responder'];
  const executeWork = async () =>
    runAssistantTurn({
      conv,
      userId: req.user!.id,
      content: parsed.data.content,
      effectiveMode: normalizeProductionMode(origMeta?.composerMode || conv.active_composer_mode),
      responderType,
      attachments: Array.isArray(origMeta?.attachments) ? origMeta.attachments : [],
      attachmentRoles: origMeta?.attachmentRoles || {},
      attachmentRightsConfirmed: {},
      selectionContext: origMeta?.selectionContext || undefined,
      directionMode: origMeta?.directionMode || conv.direction_mode,
      effectiveStyle: origMeta?.animationStyle || conv.selected_style_id || 'auto',
      visualMode: origMeta?.visualMode || conv.visual_mode,
      aspectRatio: origMeta?.aspectRatio || conv.aspect_ratio,
      isEditing: Boolean(origMeta?.editingMode ?? conv.editing_mode),
    });

  const userMsg = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(newUserMsgId));

  if (parsed.data.stream) {
    const placeholder = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(newAssistantMsgId));
    void executeStreamingRun({
      conv,
      userId: req.user!.id,
      runId: run.id,
      assistantMsgId: newAssistantMsgId,
      parentMessageId: newUserMsgId,
      branchId,
      executeWork,
      paceMs: process.env.NODE_ENV !== 'production' ? 8 : 8,
    }).catch((err) => {
      console.error('[messages] streaming run error (edit-resend):', scrubSecrets(String(err?.message || err)));
    });
    return res.status(202).json({
      userMessage: userMsg,
      assistantMessage: placeholder,
      originalMessageId: origMsg.id,
      runId: run.id,
      branchId,
      startSeq,
    });
  }

  await executeStreamingRun({
    conv,
    userId: req.user!.id,
    runId: run.id,
    assistantMsgId: newAssistantMsgId,
    parentMessageId: newUserMsgId,
    branchId,
    executeWork,
    paceMs: 0,
  });

  const assistantMsg = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(newAssistantMsgId));
  return res.status(201).json({
    userMessage: userMsg,
    assistantMessage: assistantMsg,
    originalMessageId: origMsg.id,
    runId: run.id,
    branchId,
  });
});
