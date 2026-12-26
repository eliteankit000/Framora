import { z } from 'zod';
import { db, now, uid } from '../../db.ts';
import { scrubSecrets } from '../security/log-scrubber.ts';
import { appendConversationEvent } from './event-store.ts';
import { evaluateArtifactPolicyGate } from './policy-gate.ts';
import { createApprovalSchema, createConversationApproval } from './approval-service.ts';

export type ToolMode = 'create' | 'edit' | 'reverse_engineering' | 'shared';

export interface ToolExecutionContext {
  conversationId: string;
  userId: string;
  runId?: string | null;
  messageId?: string | null;
  activeMode: 'create' | 'edit' | 'reverse_engineering' | 'auto';
  authorizedModes?: Set<string>;
  persistTrace?: boolean;
  budgetRemaining?: { count: number };
}

export interface RegisteredTool<TInput = any, TOutput = any> {
  name: string;
  allowedModes: ToolMode[];
  timeoutMs: number;
  maxPerTurn: number;
  schema: z.ZodType<TInput>;
  execute: (input: TInput, ctx: ToolExecutionContext) => Promise<TOutput> | TOutput;
}

const toolRegistry = new Map<string, RegisteredTool>();
const modeArtifactRegistry = new Map<string, Set<string>>();

export function registerTool<TInput, TOutput>(def: RegisteredTool<TInput, TOutput>): void {
  toolRegistry.set(def.name, def as RegisteredTool);
}

export function registerModeArtifactTypes(mode: 'create' | 'edit' | 'reverse_engineering', types: string[]): void {
  const existing = modeArtifactRegistry.get(mode) ?? new Set<string>();
  for (const t of types) existing.add(t);
  modeArtifactRegistry.set(mode, existing);
}

export function getRegisteredModeArtifactTypes(mode: 'create' | 'edit' | 'reverse_engineering'): string[] {
  return Array.from(modeArtifactRegistry.get(mode) ?? []);
}

export function listRegisteredTools(): Array<{ name: string; allowedModes: ToolMode[]; timeoutMs: number }> {
  return Array.from(toolRegistry.values()).map((t) => ({
    name: t.name,
    allowedModes: t.allowedModes,
    timeoutMs: t.timeoutMs,
  }));
}

function recordToolTrace(params: {
  ctx: ToolExecutionContext;
  toolName: string;
  status: 'ok' | 'rejected' | 'timeout' | 'error' | 'budget_exceeded' | 'forbidden';
  durationMs: number;
  inputSummary: string;
  resultSummary: string;
  errorCode?: string | null;
}) {
  if (params.ctx.persistTrace === false) return;
  try {
    db.prepare(
      `INSERT INTO chat_tool_traces (
        id, conversation_id, user_id, run_id, tool_name, mode, status,
        duration_ms, input_summary, result_summary, error_code, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      uid('trc'),
      params.ctx.conversationId,
      params.ctx.userId,
      params.ctx.runId ?? null,
      params.toolName,
      params.ctx.activeMode,
      params.status,
      Math.max(0, Math.round(params.durationMs)),
      scrubSecrets(params.inputSummary).slice(0, 300),
      scrubSecrets(params.resultSummary).slice(0, 300),
      params.errorCode ?? null,
      now(),
    );
  } catch {
    // Trace write failures must not crash safe rejection paths
  }
}

export function listToolTraces(conversationId: string, userId: string, limit = 100) {
  const safeLimit = Math.min(Math.max(1, limit), 500);
  const rows = db
    .prepare(
      `SELECT id, run_id, tool_name, mode, status, duration_ms, input_summary, result_summary, error_code, created_at
       FROM chat_tool_traces
       WHERE conversation_id = ? AND user_id = ?
       ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(conversationId, userId, safeLimit) as any[];
  return rows.map((r) => ({
    id: r.id,
    runId: r.run_id ?? null,
    toolName: r.tool_name,
    mode: r.mode ?? null,
    status: r.status,
    durationMs: Number(r.duration_ms ?? 0),
    inputSummary: String(r.input_summary || ''),
    resultSummary: String(r.result_summary || ''),
    errorCode: r.error_code ?? null,
    createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
  }));
}

/**
 * Deterministic server-side tool invocation bridge.
 * Enforces registration allowlist, mode permission, call budget, Zod validation, timeout, and trace logging.
 * The model can NEVER bypass these checks or invoke approval execution.
 */
export async function invokeRegisteredTool<TOutput = any>(
  toolName: string,
  rawInput: unknown,
  ctx: ToolExecutionContext,
): Promise<
  | { ok: true; result: TOutput; traceId?: string }
  | { ok: false; code: string; error: string }
> {
  const started = Date.now();
  const inputSummary = (() => {
    try {
      return JSON.stringify(rawInput ?? {}).slice(0, 260);
    } catch {
      return '[unserializable]';
    }
  })();

  const def = toolRegistry.get(toolName);
  if (!def) {
    recordToolTrace({
      ctx,
      toolName,
      status: 'rejected',
      durationMs: Date.now() - started,
      inputSummary,
      resultSummary: 'Unregistered tool rejected',
      errorCode: 'TOOL_NOT_REGISTERED',
    });
    return { ok: false, code: 'TOOL_NOT_REGISTERED', error: `Tool "${toolName}" is not registered.` };
  }

  // Permission / mode isolation check
  const isShared = def.allowedModes.includes('shared');
  const modeAllowed =
    isShared ||
    ctx.activeMode === 'auto' ||
    def.allowedModes.includes(ctx.activeMode as ToolMode);
  if (!modeAllowed) {
    recordToolTrace({
      ctx,
      toolName,
      status: 'forbidden',
      durationMs: Date.now() - started,
      inputSummary,
      resultSummary: `Forbidden in ${ctx.activeMode} mode`,
      errorCode: 'TOOL_MODE_FORBIDDEN',
    });
    return { ok: false, code: 'TOOL_MODE_FORBIDDEN', error: `Tool "${toolName}" is forbidden in ${ctx.activeMode} mode.` };
  }

  // Turn budget enforcement
  if (ctx.budgetRemaining) {
    if (ctx.budgetRemaining.count <= 0) {
      recordToolTrace({
        ctx,
        toolName,
        status: 'budget_exceeded',
        durationMs: Date.now() - started,
        inputSummary,
        resultSummary: 'Per-turn tool budget exceeded',
        errorCode: 'TOOL_BUDGET_EXCEEDED',
      });
      return { ok: false, code: 'TOOL_BUDGET_EXCEEDED', error: 'Per-turn tool call budget exceeded.' };
    }
    ctx.budgetRemaining.count -= 1;
  }

  // Zod schema validation
  const parsed = def.schema.safeParse(rawInput);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message || 'Invalid tool input';
    recordToolTrace({
      ctx,
      toolName,
      status: 'rejected',
      durationMs: Date.now() - started,
      inputSummary,
      resultSummary: msg,
      errorCode: 'TOOL_SCHEMA_INVALID',
    });
    return { ok: false, code: 'TOOL_SCHEMA_INVALID', error: msg };
  }

  // Execute with bounded timeout
  let timer: NodeJS.Timeout | undefined;
  try {
    const workPromise = Promise.resolve(def.execute(parsed.data, ctx));
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('Tool timeout'), { code: 'TOOL_TIMEOUT' })), def.timeoutMs);
    });
    const result = (await Promise.race([workPromise, timeoutPromise])) as TOutput;
    recordToolTrace({
      ctx,
      toolName,
      status: 'ok',
      durationMs: Date.now() - started,
      inputSummary,
      resultSummary: 'Completed',
    });
    return { ok: true, result };
  } catch (err: any) {
    const isTimeout = err?.code === 'TOOL_TIMEOUT';
    recordToolTrace({
      ctx,
      toolName,
      status: isTimeout ? 'timeout' : 'error',
      durationMs: Date.now() - started,
      inputSummary,
      resultSummary: String(err?.message || 'Tool execution failed').slice(0, 260),
      errorCode: isTimeout ? 'TOOL_TIMEOUT' : 'TOOL_EXECUTION_ERROR',
    });
    return {
      ok: false,
      code: isTimeout ? 'TOOL_TIMEOUT' : 'TOOL_EXECUTION_ERROR',
      error: isTimeout ? `Tool "${toolName}" timed out.` : String(err?.message || 'Tool failed'),
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* --------------------- Built-in Core Registered Tools --------------------- */

registerTool({
  name: 'artifact.request',
  allowedModes: ['shared'],
  timeoutMs: 3_000,
  maxPerTurn: 4,
  schema: z.object({
    promptText: z.string().max(10_000),
    assistantContent: z.string().max(20_000).default(''),
    artifacts: z.array(z.unknown()).min(1).max(4),
  }).strict(),
  execute: (input, ctx) => {
    return evaluateArtifactPolicyGate({
      conversationId: ctx.conversationId,
      userId: ctx.userId,
      promptText: input.promptText,
      assistantContent: input.assistantContent,
      generativeArtifacts: input.artifacts,
      messageId: ctx.messageId ?? null,
      runId: ctx.runId ?? null,
      persistAudit: ctx.persistTrace !== false,
    });
  },
});

registerTool({
  name: 'plan.update',
  allowedModes: ['shared'],
  timeoutMs: 2_000,
  maxPerTurn: 10,
  schema: z.object({
    planId: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(160),
    steps: z.array(z.object({
      id: z.string().trim().min(1).max(80),
      label: z.string().trim().min(1).max(200),
      status: z.enum(['pending', 'running', 'done', 'failed', 'skipped']),
    }).strict()).min(1).max(30),
    collapsed: z.boolean().optional(),
  }).strict(),
  execute: (input, ctx) => {
    return appendConversationEvent({
      conversationId: ctx.conversationId,
      userId: ctx.userId,
      runId: ctx.runId ?? null,
      messageId: ctx.messageId ?? null,
      type: 'plan.update',
      payload: input,
    });
  },
});

registerTool({
  name: 'approval.request',
  allowedModes: ['shared'],
  timeoutMs: 3_000,
  maxPerTurn: 2,
  schema: createApprovalSchema,
  execute: (input, ctx) => {
    return createConversationApproval(ctx.conversationId, ctx.userId, {
      ...input,
      runId: ctx.runId ?? input.runId ?? null,
      messageId: ctx.messageId ?? input.messageId ?? null,
    });
  },
});

registerTool({
  name: 'activity.report',
  allowedModes: ['shared'],
  timeoutMs: 2_000,
  maxPerTurn: 30,
  schema: z.object({
    phase: z.enum(['start', 'update', 'end']),
    activityId: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(160).optional(),
    status: z.enum(['running', 'done', 'failed', 'cancelled']).optional(),
    progressCurrent: z.number().int().nonnegative().optional(),
    progressTotal: z.number().int().positive().optional(),
    elapsedMs: z.number().nonnegative().optional(),
    summary: z.string().max(300).optional(),
  }).strict(),
  execute: (input, ctx) => {
    const type =
      input.phase === 'start' ? 'activity.start' : input.phase === 'end' ? 'activity.end' : 'activity.update';
    return appendConversationEvent({
      conversationId: ctx.conversationId,
      userId: ctx.userId,
      runId: ctx.runId ?? null,
      messageId: ctx.messageId ?? null,
      type,
      payload: input,
    });
  },
});

// Register canonical selection-only artifact types per mode
registerModeArtifactTypes('create', [
  'option_picker',
  'scene_selector',
  'asset_selector',
  'timeline_selector',
  'revision_picker',
  'qa_report',
  'preview_player',
  'approval_gate',
  'status_summary',
  'cost_estimate',
  'notice',
]);
registerModeArtifactTypes('edit', [
  'option_picker',
  'scene_selector',
  'asset_selector',
  'timeline_selector',
  'revision_picker',
  'result_list',
  'qa_report',
  'preview_player',
  'approval_gate',
  'status_summary',
  'cost_estimate',
  'notice',
]);
registerModeArtifactTypes('reverse_engineering', [
  'option_picker',
  'asset_selector',
  'revision_picker',
  'result_list',
  'qa_report',
  'preview_player',
  'approval_gate',
  'status_summary',
  'notice',
]);
