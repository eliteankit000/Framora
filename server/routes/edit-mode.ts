import { Router } from 'express';
import { z } from 'zod';
import { withTransaction, now, uid } from '../db.ts';
import { requireAuth, requireVerifiedEmail, requireAdmin } from '../lib/auth.ts';
import {
  getEditModeCapabilitiesTx,
  requireEditModeAccess,
  resolveEditModeAccessTx,
  setEditModeEntitlementTx,
} from '../lib/edit-mode/access.ts';
import {
  getCreateModeCapabilitiesTx,
  resolveCreateModeAccessTx,
} from '../lib/create-mode/access.ts';
import {
  getReverseEngineeringCapabilitiesTx,
  resolveReverseEngineeringAccessTx,
} from '../lib/reverse-engineering/access.ts';
import { grantScopedFeatureEntitlementTx } from '../lib/workspace-mode-access.ts';
import { EDIT_AGENT_REGISTRY } from '../lib/edit-mode/agents.ts';
import { normalizeProductionMode, switchConversationModeTx } from '../lib/mode-tool-registry.ts';
import {
  EditOrchestratorSchemas,
  cancelActiveEditOrchestratorRun,
  resolveEditContextTx,
  runEditModeOrchestratorTx,
} from '../lib/edit-mode/orchestrator.ts';
import { editModeStudioRouter } from './edit-mode-studio.ts';

export const editModeRouter = Router();

editModeRouter.use(requireAuth);

/**
 * Capability discovery for Edit Mode (available to signed-in users so UI knows
 * whether to render Edit Mode options; server enforces authorization on all endpoints).
 */
editModeRouter.get('/edit/capabilities', async (req, res, next) => {
  try {
    const caps = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'edit_capabilities' },
      (tx) => getEditModeCapabilitiesTx(tx, req.user),
    );
    return res.json(caps);
  } catch (err) {
    return next(err);
  }
});

/**
 * Admin internal-tester entitlement & release-gate management (requires MFA admin session).
 */
editModeRouter.get('/edit/admin/users', requireAdmin, async (req, res, next) => {
  try {
    const data = await withTransaction(
      { tenantId: null, userId: req.user!.id, roleContext: 'admin', purpose: 'admin_list_edit_users' },
      async (tx) => {
        const users = await tx.all<any>(
          `SELECT u.id, u.email, u.display_name, u.role, u.email_verified, u.edit_mode_enabled, u.internal_tester, u.created_at,
                  e.enabled AS entitlement_enabled, e.note AS entitlement_note, e.updated_at AS entitlement_updated_at
           FROM users u
           LEFT JOIN cm_feature_entitlements e ON e.user_id = u.id AND e.feature_key = 'edit_mode'
           ORDER BY u.created_at DESC LIMIT 100`,
        );
        const settingsRows = await tx.all<{ key: string; value: string }>(
          `SELECT key, value FROM settings WHERE key IN ('edit_mode_internal_only', 'edit_mode_public_enabled', 'edit_mode_kill_switch')`,
        );
        return { users, settings: Object.fromEntries(settingsRows.map((r) => [r.key, r.value])) };
      },
    );
    return res.json(data);
  } catch (err) {
    return next(err);
  }
});

editModeRouter.post('/edit/admin/entitlements', requireAdmin, async (req, res, next) => {
  const parsed = z.object({
    userId: z.string().min(1),
    enabled: z.boolean(),
    note: z.string().max(300).optional().default(''),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' });

  try {
    await withTransaction(
      { tenantId: null, userId: req.user!.id, roleContext: 'admin', purpose: 'admin_set_edit_entitlement' },
      async (tx) => {
        const target = await tx.get<{ id: string }>(`SELECT id FROM users WHERE id = ?`, [parsed.data.userId]);
        if (!target) throw Object.assign(new Error('User not found'), { status: 404 });
        await setEditModeEntitlementTx(tx, {
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          targetUserId: parsed.data.userId,
          enabled: parsed.data.enabled,
          note: parsed.data.note,
        });
      },
    );
    return res.json({ ok: true });
  } catch (err: any) {
    if (err?.status === 404) return res.status(404).json({ error: err.message });
    return next(err);
  }
});

editModeRouter.patch('/edit/admin/release-gate', requireAdmin, async (req, res, next) => {
  const parsed = z.object({
    killSwitch: z.boolean().optional(),
    publicEnabled: z.boolean().optional(),
    confirmReleaseApproval: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid release gate payload' });
  if (parsed.data.publicEnabled === true && parsed.data.confirmReleaseApproval !== true) {
    return res.status(409).json({
      error: 'Public release of Edit Mode requires explicit release gate approval confirmation.',
      code: 'RELEASE_APPROVAL_REQUIRED',
    });
  }
  try {
    await withTransaction(
      { tenantId: null, userId: req.user!.id, roleContext: 'admin', purpose: 'admin_update_edit_gate' },
      async (tx) => {
        if (parsed.data.killSwitch !== undefined) {
          await tx.run(
            `INSERT INTO settings (key, value) VALUES ('edit_mode_kill_switch', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
            [String(parsed.data.killSwitch)],
          );
        }
        if (parsed.data.publicEnabled !== undefined) {
          await tx.run(
            `INSERT INTO settings (key, value) VALUES ('edit_mode_public_enabled', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
            [String(parsed.data.publicEnabled)],
          );
          await tx.run(
            `INSERT INTO settings (key, value) VALUES ('edit_mode_internal_only', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
            [String(!parsed.data.publicEnabled)],
          );
        }
        await tx.run(
          `INSERT INTO audit_logs (id, actor_id, actor_email, action, entity_type, entity_id, details, created_at)
           VALUES (?, ?, ?, 'admin.edit_mode_release_gate', 'settings', 'edit_mode', ?, ?)`,
          [uid('aud'), req.user!.id, req.user!.email, JSON.stringify(parsed.data), now()],
        );
      },
    );
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

/**
 * Three-mode session persistence endpoint ('create' | 'edit' | 'reverse_engineering' — requires authorization for target mode).
 * Persists a single non-duplicating `system` mode announcement message on genuine mode changes.
 */
editModeRouter.patch('/composer/sessions/:conversationId/mode', requireVerifiedEmail, async (req, res, next) => {
  const conversationId = String(req.params.conversationId);
  const parsed = z.object({ mode: z.enum(['create', 'edit', 'reverse_engineering']) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Mode must be create, edit, or reverse_engineering' });

  try {
    const out = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'composer_switch_mode' },
      (tx) =>
        switchConversationModeTx(tx, {
          user: req.user!,
          conversationId,
          mode: parsed.data.mode,
        }),
    );
    if (!out) return res.status(404).json({ error: 'Conversation not found' });
    return res.json(out);
  } catch (err: any) {
    if (err?.status === 403) return res.status(403).json({ error: err.message, code: err.code });
    return next(err);
  }
});

/**
 * Server-enforced workspace mode unlock endpoint invoked from the Prompt Box ("Workspace mode").
 * - Respects platform kill switches unconditionally (never bypasses disabled modes).
 * - Requires MFA-verified admin + explicit approval in production; allows verified users
 *   to unlock scoped Create/Edit entitlements cleanly in non-production workspaces.
 */
editModeRouter.post('/composer/modes/unlock', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({
    modes: z.array(z.enum(['create', 'edit'])).min(1).max(2),
    scope: z.enum(['workspace_user', 'public_release']).optional().default('workspace_user'),
    confirmReleaseApproval: z.boolean().optional(),
  }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Modes must include create and/or edit' });
  }

  const targetModes = Array.from(new Set(parsed.data.modes));
  const isProd = process.env.NODE_ENV === 'production';

  if (parsed.data.scope === 'public_release') {
    if (req.user!.role !== 'admin') {
      return res.status(403).json({ error: 'Admin privileges required', code: 'ADMIN_REQUIRED' });
    }
    if (parsed.data.confirmReleaseApproval !== true) {
      return res.status(409).json({
        error: 'Public release of workspace modes requires explicit release gate approval confirmation.',
        code: 'RELEASE_APPROVAL_REQUIRED',
      });
    }
  } else if (isProd && req.user!.role !== 'admin') {
    return res.status(403).json({
      error: 'Create and Edit production release requires admin approval.',
      code: 'INTERNAL_RELEASE_REQUIRED',
    });
  }

  try {
    const result = await withTransaction(
      parsed.data.scope === 'public_release'
        ? { tenantId: null, userId: req.user!.id, roleContext: 'admin', purpose: 'composer_unlock_public_release' }
        : { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'composer_unlock_workspace_modes' },
      async (tx) => {
        for (const mode of targetModes) {
          const access = mode === 'create'
            ? await resolveCreateModeAccessTx(tx, req.user)
            : await resolveEditModeAccessTx(tx, req.user);
          if (access.killSwitchActive) {
            throw Object.assign(new Error(access.reason), { status: 403, code: 'MODE_KILL_SWITCH_ACTIVE' });
          }
          if (parsed.data.scope === 'public_release') {
            const prefix = mode === 'create' ? 'create_mode' : 'edit_mode';
            await tx.run(
              `INSERT INTO settings (key, value) VALUES (?, 'true') ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
              [`${prefix}_public_enabled`],
            );
            await tx.run(
              `INSERT INTO settings (key, value) VALUES (?, 'false') ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
              [`${prefix}_internal_only`],
            );
            await tx.run(
              `INSERT INTO audit_logs (id, actor_id, actor_email, action, entity_type, entity_id, details, created_at)
               VALUES (?, ?, ?, ?, 'settings', ?, ?, ?)`,
              [
                uid('aud'),
                req.user!.id,
                req.user!.email,
                `admin.${prefix}_release_gate`,
                prefix,
                JSON.stringify({ publicEnabled: true, confirmReleaseApproval: true, source: 'prompt_box' }),
                now(),
              ],
            );
          } else if (!access.authorized) {
            await grantScopedFeatureEntitlementTx(tx, {
              actorId: req.user!.id,
              actorEmail: req.user!.email,
              targetUserId: req.user!.id,
              featureKey: mode === 'create' ? 'create_mode' : 'edit_mode',
              note: 'Unlocked from Prompt Box Workspace mode selector',
              auditAction: mode === 'create' ? 'composer.create_mode_unlocked' : 'composer.edit_mode_unlocked',
            });
          }
        }

        const [createCaps, editCaps, reCaps] = await Promise.all([
          getCreateModeCapabilitiesTx(tx, req.user),
          getEditModeCapabilitiesTx(tx, req.user),
          getReverseEngineeringCapabilitiesTx(tx, req.user),
        ]);
        return {
          ok: true,
          unlockedModes: targetModes,
          create: createCaps,
          edit: editCaps,
          reverseEngineering: reCaps,
        };
      },
    );
    return res.json(result);
  } catch (err: any) {
    if (err?.status === 403 || err?.status === 409) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return next(err);
  }
});

// Enforce Edit Mode authorization strictly on all /api/edit/* user editing endpoints below
editModeRouter.use('/edit', requireEditModeAccess);
editModeRouter.use('/edit', editModeStudioRouter);

editModeRouter.get('/edit/context', async (req, res, next) => {
  const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : null;
  try {
    const context = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'edit_get_context' },
      (tx) => resolveEditContextTx(tx, req.user!.id, projectId),
    );
    return res.json({ context });
  } catch (err) {
    return next(err);
  }
});

editModeRouter.get('/edit/sessions/:conversationId', async (req, res, next) => {
  const conversationId = String(req.params.conversationId);
  try {
    const result = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'edit_get_session' },
      async (tx) => {
        const conv = await tx.get<any>(
          `SELECT id, project_id, title, active_composer_mode, active_project_stage FROM conversations WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
          [conversationId, req.user!.id],
        );
        if (!conv) return null;
        const session = await tx.get<any>(
          `SELECT * FROM em_orchestrator_sessions WHERE user_id = ? AND conversation_id = ?`,
          [req.user!.id, conversationId],
        );
        const context = await resolveEditContextTx(tx, req.user!.id, conv.project_id);
        return { conversation: conv, session: session ?? null, context };
      },
    );
    if (!result) return res.status(404).json({ error: 'Conversation not found' });
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

editModeRouter.post('/edit/orchestrate', requireVerifiedEmail, async (req, res, next) => {
  const parsed = EditOrchestratorSchemas.orchestrateBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid prompt' });

  try {
    const result = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'edit_orchestrate' },
      async (tx) => {
        if (parsed.data.conversationId) {
          const conv = await tx.get<{ id: string; active_composer_mode: string | null }>(
            `SELECT id, active_composer_mode FROM conversations WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
            [parsed.data.conversationId, req.user!.id],
          );
          if (!conv) {
            throw Object.assign(new Error('Conversation not found'), { status: 404, code: 'CONVERSATION_NOT_FOUND' });
          }
          const activeMode = normalizeProductionMode(conv.active_composer_mode);
          if (activeMode !== 'edit') {
            throw Object.assign(
              new Error(`Conversation is currently in ${activeMode} mode; switch to edit mode before calling Edit orchestrator tools.`),
              { status: 403, code: 'MODE_ISOLATION_VIOLATION', activeMode, requiredMode: 'edit' },
            );
          }
        }
        return runEditModeOrchestratorTx(tx, {
          userId: req.user!.id,
          userEmail: req.user!.email,
          conversationId: parsed.data.conversationId ?? null,
          projectId: parsed.data.projectId ?? null,
          prompt: parsed.data.prompt,
          selectionContext: parsed.data.selectionContext,
          aspectRatio: parsed.data.aspectRatio,
        });
      },
    );
    return res.json(result);
  } catch (err: any) {
    if (err?.status === 403 || err?.status === 404) {
      return res.status(err.status).json({ error: err.message, code: err.code, activeMode: err.activeMode, requiredMode: err.requiredMode });
    }
    return next(err);
  }
});

editModeRouter.post('/edit/orchestrator/cancel', requireVerifiedEmail, async (req, res, next) => {
  const parsed = z.object({ runId: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'runId is required' });
  const abortedInMemory = cancelActiveEditOrchestratorRun(parsed.data.runId);
  try {
    await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'edit_cancel_run' },
      async (tx) => {
        await tx.run(
          `UPDATE em_agent_executions SET status = 'failed', error_message = 'Cancelled by user', completed_at = ?
           WHERE orchestrator_run_id = ? AND user_id = ? AND status IN ('queued', 'running')`,
          [now(), parsed.data.runId, req.user!.id],
        );
      },
    );
    return res.json({ ok: true, abortedInMemory, runId: parsed.data.runId });
  } catch (err) {
    return next(err);
  }
});

editModeRouter.get('/edit/agents', async (req, res, next) => {
  try {
    const executions = await withTransaction(
      { tenantId: req.user!.id, userId: req.user!.id, roleContext: 'api', purpose: 'edit_list_agents' },
      (tx) =>
        tx.all<any>(
          `SELECT id, orchestrator_run_id, agent_name, prompt_version, model_id, status, tokens_used, estimated_cost_usd, duration_ms, error_message, created_at, completed_at
           FROM em_agent_executions WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
          [req.user!.id],
        ),
    );
    return res.json({
      registry: Object.values(EDIT_AGENT_REGISTRY).map((a) => ({
        name: a.name,
        purpose: a.purpose,
        promptVersion: a.promptVersion,
        modelId: a.modelId,
        maxTokens: a.maxTokens,
        timeoutMs: a.timeoutMs,
        maxRetries: a.maxRetries,
        allowedTools: a.allowedTools,
        deniedCapabilities: a.deniedCapabilities,
      })),
      executions,
    });
  } catch (err) {
    return next(err);
  }
});
