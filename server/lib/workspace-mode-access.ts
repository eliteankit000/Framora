import { now, uid, type TxClient } from '../db.ts';
import type { SessionUser } from './auth.ts';

/**
 * Evaluates whether the Prompt Box may expose an explicit server-enforced unlock CTA
 * when a workspace mode is currently locked (`authorized === false`).
 * - Always false if kill-switch is active or user is already authorized.
 * - Strictly admin-only in production; verified users may unlock in non-production workspaces.
 */
export function canUnlockModeInWorkspace(
  user: Pick<SessionUser, 'id' | 'email' | 'role'> & { email_verified?: number | boolean } | null | undefined,
  access: { authorized: boolean; killSwitchActive: boolean },
): boolean {
  if (!user || access.authorized || access.killSwitchActive) return false;
  if (process.env.NODE_ENV === 'production') {
    return user.role === 'admin';
  }
  const emailVerifyRequired = process.env.ENFORCE_EMAIL_VERIFICATION === 'true';
  if (emailVerifyRequired && !user.email_verified) return false;
  return true;
}

/**
 * Grants a strictly mode-scoped feature entitlement in `cm_feature_entitlements`
 * without altering user role or `internal_tester` flags.
 */
export async function grantScopedFeatureEntitlementTx(
  tx: TxClient,
  params: {
    actorId: string;
    actorEmail: string;
    targetUserId: string;
    featureKey: 'create_mode' | 'edit_mode';
    note: string;
    auditAction: string;
  },
): Promise<void> {
  const timestamp = now();
  const existing = await tx.get<{ id: string }>(
    `SELECT id FROM cm_feature_entitlements WHERE user_id = ? AND feature_key = ?`,
    [params.targetUserId, params.featureKey],
  );
  if (existing) {
    await tx.run(
      `UPDATE cm_feature_entitlements SET enabled = ?, granted_by = ?, note = ?, updated_at = ? WHERE id = ?`,
      [true, params.actorId, params.note, timestamp, existing.id],
    );
  } else {
    await tx.run(
      `INSERT INTO cm_feature_entitlements (id, user_id, feature_key, enabled, granted_by, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [uid('ent'), params.targetUserId, params.featureKey, true, params.actorId, params.note, timestamp, timestamp],
    );
  }
  await tx.run(
    `INSERT INTO audit_logs (id, actor_id, actor_email, action, entity_type, entity_id, details, created_at)
     VALUES (?, ?, ?, ?, 'user', ?, ?, ?)`,
    [
      uid('aud'),
      params.actorId,
      params.actorEmail,
      params.auditAction,
      params.targetUserId,
      JSON.stringify({ featureKey: params.featureKey, enabled: true, note: params.note }),
      timestamp,
    ],
  );
}
