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

export const messagesRouter = Router();
messagesRouter.use(requireAuth);

const conversationOwned = (id: string, userId: string) =>
  ownedOr404(db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) as any, userId);

function parseMessageRow(row: any) {
  return {
    ...row,
    metadata: typeof row.metadata === 'string' ? JSON.parse(row.metadata || '{}') : (row.metadata || {}),
    structured_parts: typeof row.structured_parts === 'string' ? JSON.parse(row.structured_parts || 'null') : (row.structured_parts || null),
  };
}

// List messages for a conversation with cursor pagination
messagesRouter.get('/conversations/:conversationId/messages', (req, res) => {
  const conv = conversationOwned(req.params.conversationId, req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Conversation not found' });

  const limit = Math.min(Math.max(parseInt(req.query.limit as string, 10) || 50, 1), 100);
  const cursor = (req.query.cursor as string) || null;

  let query = 'SELECT * FROM conversation_messages WHERE conversation_id = ?';
  const params: any[] = [conv.id];

  if (cursor) {
    query += ' AND created_at < ?';
    params.push(cursor);
  }

  query += ' ORDER BY created_at ASC, id ASC LIMIT ?';
  params.push(limit + 1);

  const rows = db.prepare(query).all(...params) as any[];
  const hasMore = rows.length > limit;
  const items = (hasMore ? rows.slice(0, limit) : rows).map(parseMessageRow);
  const nextCursor = hasMore && items.length > 0 ? items[items.length - 1].created_at : null;

  return res.json({
    messages: items,
    nextCursor,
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
    directionMode: z.enum(['ask', 'auto', 'plan']).optional(),
    animationStyle: z.string().optional(),
    visualMode: z.string().optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(),
    editingMode: z.boolean().optional(),
    sourceVideo: z.string().optional(),
    composerMode: z.enum(['create', 'edit', 'reverse_engineering', 'auto']).optional(),
    requestedTool: z.string().trim().min(1).max(100).optional(),
  }).safeParse(req.body);

  if (!parsed.success) return res.status(400).json({ error: 'Invalid message payload or mode' });

  const {
    content,
    attachments,
    attachmentRoles,
    attachmentRightsConfirmed,
    selectionContext,
    directionMode,
    animationStyle,
    visualMode,
    aspectRatio,
    editingMode,
    sourceVideo,
    composerMode,
    requestedTool,
  } = parsed.data;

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

  const timestamp = now();
  const userMsgId = uid('msg');

  // Insert user message with format metadata
  const userMetadata = {
    attachments,
    attachmentRoles,
    selectionContext: selectionContext || null,
    composerMode: composerMode || null,
    directionMode: directionMode || conv.direction_mode,
    animationStyle: effectiveStyle,
    visualMode: visualMode || conv.visual_mode,
    aspectRatio: aspectRatio || conv.aspect_ratio,
    editingMode: isEditing,
    sourceVideo: sourceVideo || null,
  };
  db.prepare(`
    INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, created_at, status)
    VALUES (?, ?, ?, 'user', ?, ?, ?, 'sent')
  `).run(userMsgId, conv.id, req.user!.id, content, JSON.stringify(userMetadata), timestamp);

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

  // Generate assistant response
  const responderType = req.headers['x-assistant-responder'];
  const defaultResponder = getAssistantResponder();
  const isCustomTestResponder = defaultResponder.constructor?.name !== 'RealResponder';
  const effectiveMode =
    composerMode === 'auto'
      ? 'auto'
      : composerMode
        ? composerMode
        : undefined;
  const roleValues = Object.values(attachmentRoles || {}).map((r) => String(r).toLowerCase());
  const crossModeCheck =
    responderType !== 'stub' &&
    !isCustomTestResponder &&
    effectiveMode &&
    effectiveMode !== 'auto'
      ? detectCrossModeMismatch(effectiveMode, content, {
          hasEditAttachments: roleValues.some((r) => ['edit_raw', 'raw_footage', 'source_footage'].includes(r)),
          hasRefAttachments: roleValues.some((r) => ['style_reference', 'reference_video'].includes(r)),
        })
      : { mismatch: false as const };

  let responderResult: Awaited<ReturnType<typeof defaultResponder.generateResponse>>;
  if (crossModeCheck.mismatch && crossModeCheck.requiredMode && effectiveMode && effectiveMode !== 'auto') {
    const activeCopy = MODE_ANNOUNCEMENT_COPY[effectiveMode];
    const targetCopy = MODE_ANNOUNCEMENT_COPY[crossModeCheck.requiredMode];
    responderResult = {
      content:
        `**${crossModeCheck.operationSummary || 'Cross-mode operation'} requires ${targetCopy.shortLabel} Mode**\n\n` +
        `${crossModeCheck.reason}\n\n` +
        `FRAMORA preserved your active **${activeCopy.shortLabel} Mode**, your conversation, and your project context without switching silently or running external tools.`,
      structured_parts: {
        mode: effectiveMode,
        blockedCrossModeOperation: true,
        requiredMode: crossModeCheck.requiredMode,
        allowedTools: MODE_TOOL_REGISTRY[effectiveMode],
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
        mode: effectiveMode,
        composerMode: effectiveMode,
        blockedCrossModeOperation: true,
        requiredMode: crossModeCheck.requiredMode,
      },
    };
  } else {
    const responder =
      process.env.NODE_ENV !== 'production' && responderType === 'stub'
        ? new StubResponder()
        : effectiveMode === 'auto'
          ? new UnifiedOrchestratorResponder()
          : effectiveMode === 'create'
            ? new CreateModeResponder()
            : effectiveMode === 'edit'
              ? new EditModeResponder()
              : effectiveMode === 'reverse_engineering'
                ? new ReverseEngineeringResponder()
                : defaultResponder;
    responderResult = await responder.generateResponse(content, {
      userId: req.user!.id,
      projectId: conv.project_id,
      conversationId: conv.id,
      aspectRatio: aspectRatio || conv.aspect_ratio,
      selectedStyleId: effectiveStyle,
      visualMode: visualMode || conv.visual_mode,
      directionMode: directionMode || conv.direction_mode,
      editingMode: isEditing,
      attachments,
      attachmentRoles,
      attachmentRightsConfirmed,
      selectionContext,
    });
  }

  // Always ensure Create / Edit / RE / RealResponder turns carry validated typed artifact descriptors when not mocked
  let enrichedStructuredParts = responderResult.structured_parts || null;
  if (
    responderType !== 'stub' &&
    !isCustomTestResponder &&
    !enrichedStructuredParts?.blockedCrossModeOperation &&
    (!enrichedStructuredParts?.artifacts || !Array.isArray(enrichedStructuredParts.artifacts))
  ) {
    const inferredDomain =
      effectiveMode === 'edit'
        ? 'edit'
        : effectiveMode === 'reverse_engineering'
          ? 'reverse_engineering'
          : effectiveMode === 'create'
            ? 'create'
            : 'general';
    const { unifiedIntents } = classifyUnifiedPrompt(content, {
      hasSelectionClips: Boolean(selectionContext && Array.isArray((selectionContext as any).clipIds) && (selectionContext as any).clipIds.length > 0),
    });
    const derivedArtifacts = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'messages_enrich_artifacts' },
      (tx) =>
        buildArtifactsForStructuredResultTx(tx, {
          userId: req.user!.id,
          projectId: conv.project_id,
          conversationId: conv.id,
          domain: inferredDomain,
          unifiedIntents,
          structuredParts: enrichedStructuredParts as Record<string, any> | null,
        }),
    );
    enrichedStructuredParts = {
      ...(enrichedStructuredParts || {}),
      ...(effectiveMode ? { mode: effectiveMode } : {}),
      allowedTools: effectiveMode && effectiveMode !== 'auto' ? MODE_TOOL_REGISTRY[effectiveMode] : undefined,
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

  const assistantMsgId = uid('msg');
  const assistantTime = now();
  db.prepare(`
    INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, structured_parts, created_at, status)
    VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, 'sent')
  `).run(
    assistantMsgId,
    conv.id,
    req.user!.id,
    responderResult.content,
    JSON.stringify(responderResult.metadata || {}),
    JSON.stringify(enrichedStructuredParts),
    assistantTime
  );

  const userMsg = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(userMsgId));
  const assistantMsg = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(assistantMsgId));

  return res.status(201).json({
    userMessage: userMsg,
    assistantMessage: assistantMsg,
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

// Retry message response
messagesRouter.post('/messages/:id/retry', requireVerifiedEmail, async (req, res) => {
  const msg = db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(req.params.id) as any;
  if (!msg) return res.status(404).json({ error: 'Message not found' });

  const conv = conversationOwned(msg.conversation_id, req.user!.id);
  if (!conv || conv.deleted_at) return res.status(404).json({ error: 'Message not found' });

  // If retrying an assistant message, find preceding user message
  let promptText = msg.content;
  let targetAssistantMsgId: string | null = null;
  const precedingAttachments: string[] = [];
  let precedingEditingMode = Boolean(conv.editing_mode);

  if (msg.role === 'assistant') {
    targetAssistantMsgId = msg.id;
    const precedingUserMsg = db.prepare(`
      SELECT * FROM conversation_messages
      WHERE conversation_id = ? AND role = 'user' AND created_at <= ?
      ORDER BY created_at DESC LIMIT 1
    `).get(conv.id, msg.created_at) as any;
    if (precedingUserMsg) {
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
  const responder = process.env.NODE_ENV !== 'production' && responderType === 'stub' ? new StubResponder() : getAssistantResponder();
  const responderResult = await responder.generateResponse(promptText, {
    userId: req.user!.id,
    projectId: conv.project_id,
    conversationId: conv.id,
    aspectRatio: conv.aspect_ratio,
    selectedStyleId: conv.selected_style_id,
    visualMode: conv.visual_mode,
    directionMode: conv.direction_mode,
    editingMode: precedingEditingMode,
    attachments: precedingAttachments,
  });

  const timestamp = now();
  if (targetAssistantMsgId) {
    db.prepare(`
      UPDATE conversation_messages
      SET content = ?, metadata = ?, structured_parts = ?, created_at = ?
      WHERE id = ?
    `).run(
      responderResult.content,
      JSON.stringify(responderResult.metadata || {}),
      JSON.stringify(responderResult.structured_parts || null),
      timestamp,
      targetAssistantMsgId
    );
    const updated = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(targetAssistantMsgId));
    return res.json({ assistantMessage: updated });
  } else {
    const newAssistantMsgId = uid('msg');
    db.prepare(`
      INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, structured_parts, created_at, status)
      VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?, 'sent')
    `).run(
      newAssistantMsgId,
      conv.id,
      req.user!.id,
      responderResult.content,
      JSON.stringify(responderResult.metadata || {}),
      JSON.stringify(responderResult.structured_parts || null),
      timestamp
    );
    const created = parseMessageRow(db.prepare('SELECT * FROM conversation_messages WHERE id = ?').get(newAssistantMsgId));
    return res.status(201).json({ assistantMessage: created });
  }
});
