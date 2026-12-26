# W2 Supabase Security Advisor Review, Migration 033 & Rollback

**Date:** 2026-12-26  
**Target Project:** `Framora` (`lhqtouhmnzfjrvqpgmwy`, PostgreSQL `17.12.0.002`, `ap-southeast-1`)  
**Status:** **NOT APPLIED TO PRODUCTION.** Forward Migration 033 + Rollback 033 verified below on an isolated non-production PostgreSQL 17 (`PGlite`) instance seeded with `001`–`032`.

---

## 1. Privilege, Client Call & `service_role` Audit

### 1.1 Zero Client-Side RPC Calls
Searched all files across `src/`, `server/`, `tests/`, and `workers/`:
- **Client (`src/`):** `0` calls to `.rpc(...)`, `/rest/v1/rpc/...`, `verify_re_style_submission`, `trg_fn_enforce_plan_approval_eligible`, or `trg_fn_immutable_re_revisions`. `src/lib/supabase.ts` also rejects any `service_role` or `sb_secret_` key.
- **Server (`server/`):** Only `server/lib/reverse-engineering/service.ts:1918` executes `SELECT verify_re_style_submission(?, ?, ?, ?)` inside `framora_api`. The two `trg_fn_*` functions are `RETURNS trigger` functions attached only to table triggers (`BEFORE INSERT OR UPDATE` on `plan_approvals`, `BEFORE UPDATE OR DELETE` on `re_style_profile_revisions` / `re_personal_video_template_revisions`).

### 1.2 Live Database State Inspected via `supabase_mcp`
- **Functions (`pg_proc`):** `verify_re_style_submission` has `proacl = {=X/postgres,postgres=X/postgres,framora_api=X/postgres}` (`=X` leaves `PUBLIC`, `anon`, and `authenticated` able to invoke via PostgREST). `trg_fn_enforce_plan_approval_eligible` and `trg_fn_immutable_re_revisions` have `proacl = null` (default `PUBLIC=X`) and `trg_fn_immutable_re_revisions` sets `search_path = public` instead of `pg_catalog, public`.
- **`service_role` Behavior:** Per `005_supabase_hardening.sql` (and confirmed live on all `111` `public` tables and all `23` previously hardened functions), FRAMORA revokes `service_role` from `public` tables and worker/runner RPCs because Express connects via `framora_api` (`DATABASE_URL_API`). Supabase `auth.*` grants for `service_role` remain untouched by Migration `033`. In Migration `033` below, `EXECUTE` on `verify_re_style_submission` is explicitly revoked from `PUBLIC`, `anon`, `authenticated`, `framora_worker`, and `framora_runner`, while granted explicitly to **`framora_api` and `service_role`** so any server-side or admin `service_role` usage keeps what it needs without leaving `PUBLIC`/`anon`/`authenticated` open.
- **18 `rls_enabled_no_policy` Tables (`relacl` owner-only, `policy_count = 0`):**
  - 13 tenant tables (`ai_usage_counters`, `asset_scan_results`, `credit_accounts`, `credit_ledger_entries`, `credit_lots`, `credit_reservations`, `payment_orders`, `production_plans`, `plan_revisions`, `plan_approvals`, `scene_plans`, `scene_planning_jobs`, `scenes`): missing `012`–`017` `p_*_owner`, `p_*_api`, and `p_*_worker` policies + least-privilege `GRANT`s on live DB.
  - 5 auth/MFA/webhook tables: `payment_webhook_events` (uses `roleContext = 'admin'` in `server/lib/payments/razorpay.ts:299-335`) and `auth_tokens`, `mfa_credentials`, `mfa_key_usage`, `mfa_recovery_codes` (currently queried via `db.prepare` in `server/routes/auth.ts` under `framora_api`, matching `009`/`010` policies, while keeping `anon`, `authenticated`, `service_role`, `framora_worker`, and `framora_runner` explicitly **deny-all**).

- **Supabase Plan Check (`supabase_mcp` `get_organization`):** Organization `ELITEANKIT` (`pwlwtiwqnkavhcvrlwjf`) / project `Framora` (`lhqtouhmnzfjrvqpgmwy`) is on Supabase **`free` plan (`tier_free`)**. Per Supabase documentation, HaveIBeenPwned **Leaked Password Protection** (`auth_leaked_password_protection`) is **unavailable on the Free plan** (greyed out in Dashboard) and requires upgrading to Supabase **Pro** or higher.

### 1.3 Summary of What Migration `033` Changes
1. **`public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT)` (`SECURITY DEFINER`):** Revokes `EXECUTE` from `PUBLIC`, `anon`, `authenticated`, `framora_worker`, and `framora_runner`; explicitly preserves `GRANT EXECUTE` for `framora_api` and `service_role`.
2. **`public.trg_fn_enforce_plan_approval_eligible()` (`SECURITY DEFINER` trigger):** Sets `search_path = pg_catalog, public`; revokes `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`; preserves `service_role` execute cleanly.
3. **`public.trg_fn_immutable_re_revisions()` (trigger):** Converts from `SECURITY DEFINER` with `search_path = public` to **`SECURITY INVOKER` + `SET search_path = pg_catalog, public`**; revokes `EXECUTE` from `PUBLIC`, `anon`, and `authenticated`; preserves `service_role` execute cleanly.
4. **All `18` `rls_enabled_no_policy` tables:** Enables `FORCE ROW LEVEL SECURITY`, revokes `PUBLIC`/`anon`/`authenticated`/`service_role`/`framora_runner`, adds `p_*_owner` (`framora_migration_owner`), restores `012`–`017` tenant-pinned (`app_current_tenant_id()` / `app_role_context()`) policies + least-privilege column/statement grants for `framora_api` and `framora_worker` across the 13 tenant tables, adds explicit deny-all `anon`/`authenticated` policies across the 5 auth/MFA/webhook tables, scopes `payment_webhook_events` to `framora_api` under `app_role_context() = 'admin'` (matching `razorpay.ts`), and preserves `framora_api` `db.prepare` compatibility on `auth_tokens`, `mfa_credentials`, `mfa_key_usage`, and `mfa_recovery_codes`.
5. **Migration Ledger:** Inserts `'033_w2_advisor_and_rls_reconciliation'` into `schema_migrations`.

---

## 2. Full Proposed Migration 033 SQL (`033_w2_advisor_and_rls_reconciliation.sql`)

```sql
-- FRAMORA Migration 033: W2 Supabase Security Advisor & Tenant Policy Reconciliation
-- Safe/idempotent forward migration:
--   1. Revokes EXECUTE from PUBLIC, anon, authenticated (and untrusted internal roles) on flagged functions;
--      preserves framora_api + service_role on verify_re_style_submission and hardens trigger search_path/invoker.
--   2. Restores 009/010/012/013/014/015/016/017 RLS policies & least-privilege grants on all 18 flagged tables.
--   3. Keeps Data API roles (anon, authenticated, service_role on tables) & framora_runner strictly denied.

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Harden SECURITY DEFINER / trigger functions
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN
    REVOKE ALL ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) FROM framora_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_runner') THEN
    REVOKE ALL ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) FROM framora_runner;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    GRANT EXECUTE ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) TO framora_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) TO service_role;
  END IF;
END $$;

ALTER FUNCTION public.trg_fn_enforce_plan_approval_eligible()
  SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION public.trg_fn_enforce_plan_approval_eligible()
  FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.trg_fn_enforce_plan_approval_eligible() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.trg_fn_enforce_plan_approval_eligible() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.trg_fn_enforce_plan_approval_eligible() TO service_role;
  END IF;
END $$;

ALTER FUNCTION public.trg_fn_immutable_re_revisions()
  SECURITY INVOKER
  SET search_path = pg_catalog, public;
REVOKE ALL ON FUNCTION public.trg_fn_immutable_re_revisions()
  FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.trg_fn_immutable_re_revisions() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.trg_fn_immutable_re_revisions() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.trg_fn_immutable_re_revisions() TO service_role;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Base lockdown & owner policy across all 18 tables
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  all_18 TEXT[] := ARRAY[
    'ai_usage_counters', 'asset_scan_results', 'auth_tokens',
    'credit_accounts', 'credit_ledger_entries', 'credit_lots', 'credit_reservations',
    'mfa_credentials', 'mfa_key_usage', 'mfa_recovery_codes',
    'payment_orders', 'payment_webhook_events',
    'plan_approvals', 'plan_revisions', 'production_plans',
    'scene_planning_jobs', 'scene_plans', 'scenes'
  ];
BEGIN
  FOREACH t IN ARRAY all_18 LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM authenticated', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM service_role', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_runner') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM framora_runner', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_migration_owner') THEN
      EXECUTE format('GRANT ALL ON TABLE public.%I TO framora_migration_owner', t);
      EXECUTE format('DROP POLICY IF EXISTS p_%s_owner ON public.%I', t, t);
      EXECUTE format('CREATE POLICY p_%s_owner ON public.%I FOR ALL TO framora_migration_owner USING (true) WITH CHECK (true)', t, t);
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Restore 012-017 tenant-pinned policies & least-privilege grants (13 tables)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  api_rw_user_id TEXT[] := ARRAY[
    'ai_usage_counters', 'credit_accounts', 'credit_lots', 'credit_reservations',
    'payment_orders', 'scene_plans', 'scene_planning_jobs'
  ];
  worker_rw_user_id TEXT[] := ARRAY[
    'ai_usage_counters', 'scene_plans', 'scene_planning_jobs'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    FOREACH t IN ARRAY api_rw_user_id LOOP
      IF t IN ('ai_usage_counters', 'scene_plans', 'scene_planning_jobs') THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO framora_api', t);
      ELSE
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO framora_api', t);
      END IF;
      EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);
      EXECUTE format(
        'CREATE POLICY p_%s_api ON public.%I FOR ALL TO framora_api '
        'USING (public.app_role_context() = ''admin'' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id())) '
        'WITH CHECK (public.app_role_context() = ''admin'' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()))',
        t, t
      );
    END LOOP;

    -- Append-only / restricted privileges per 014 & 015
    GRANT SELECT, INSERT ON TABLE public.asset_scan_results TO framora_api;
    DROP POLICY IF EXISTS p_asset_scan_results_api ON public.asset_scan_results;
    CREATE POLICY p_asset_scan_results_api ON public.asset_scan_results FOR ALL TO framora_api
      USING (public.app_role_context() = 'admin' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()))
      WITH CHECK (public.app_role_context() = 'admin' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()));

    REVOKE UPDATE, DELETE ON TABLE public.credit_ledger_entries FROM framora_api;
    GRANT SELECT, INSERT ON TABLE public.credit_ledger_entries TO framora_api;
    DROP POLICY IF EXISTS p_credit_ledger_entries_api ON public.credit_ledger_entries;
    CREATE POLICY p_credit_ledger_entries_api ON public.credit_ledger_entries FOR ALL TO framora_api
      USING (public.app_role_context() = 'admin' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()))
      WITH CHECK (public.app_role_context() = 'admin' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()));

    -- owner_user_id tables (production_plans, plan_revisions immutable, plan_approvals no-DELETE)
    REVOKE UPDATE, DELETE ON TABLE public.plan_revisions FROM framora_api;
    REVOKE DELETE ON TABLE public.plan_approvals FROM framora_api;
    GRANT SELECT, INSERT, UPDATE ON TABLE public.production_plans TO framora_api;
    GRANT SELECT, INSERT ON TABLE public.plan_revisions TO framora_api;
    GRANT SELECT, INSERT, UPDATE ON TABLE public.plan_approvals TO framora_api;

    FOREACH t IN ARRAY ARRAY['production_plans', 'plan_revisions', 'plan_approvals'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);
      EXECUTE format(
        'CREATE POLICY p_%s_api ON public.%I FOR ALL TO framora_api '
        'USING (public.app_role_context() = ''admin'' OR (public.app_current_tenant_id() IS NOT NULL AND owner_user_id = public.app_current_tenant_id())) '
        'WITH CHECK (public.app_role_context() = ''admin'' OR (public.app_current_tenant_id() IS NOT NULL AND owner_user_id = public.app_current_tenant_id()))',
        t, t
      );
    END LOOP;

    -- scenes (parent-FK via scene_plans)
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.scenes TO framora_api;
    DROP POLICY IF EXISTS p_scenes_api ON public.scenes;
    CREATE POLICY p_scenes_api ON public.scenes FOR ALL TO framora_api
      USING (
        public.app_role_context() = 'admin'
        OR (public.app_current_tenant_id() IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.scene_plans sp WHERE sp.id = plan_id AND sp.user_id = public.app_current_tenant_id()
        ))
      )
      WITH CHECK (
        public.app_role_context() = 'admin'
        OR (public.app_current_tenant_id() IS NOT NULL AND EXISTS (
          SELECT 1 FROM public.scene_plans sp WHERE sp.id = plan_id AND sp.user_id = public.app_current_tenant_id()
        ))
      );
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN
    FOREACH t IN ARRAY worker_rw_user_id LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO framora_worker', t);
      EXECUTE format('DROP POLICY IF EXISTS p_%s_worker ON public.%I', t, t);
      EXECUTE format(
        'CREATE POLICY p_%s_worker ON public.%I FOR ALL TO framora_worker '
        'USING (public.app_role_context() = ''worker'' AND public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()) '
        'WITH CHECK (public.app_role_context() = ''worker'' AND public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id())',
        t, t
      );
    END LOOP;

    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.scenes TO framora_worker;
    DROP POLICY IF EXISTS p_scenes_worker ON public.scenes;
    CREATE POLICY p_scenes_worker ON public.scenes FOR ALL TO framora_worker
      USING (
        public.app_role_context() = 'worker'
        AND public.app_current_tenant_id() IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.scene_plans sp WHERE sp.id = plan_id AND sp.user_id = public.app_current_tenant_id())
      )
      WITH CHECK (
        public.app_role_context() = 'worker'
        AND public.app_current_tenant_id() IS NOT NULL
        AND EXISTS (SELECT 1 FROM public.scene_plans sp WHERE sp.id = plan_id AND sp.user_id = public.app_current_tenant_id())
      );

    GRANT SELECT ON TABLE public.production_plans, public.plan_revisions, public.plan_approvals TO framora_worker;
    FOREACH t IN ARRAY ARRAY['production_plans', 'plan_revisions', 'plan_approvals'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS p_%s_worker ON public.%I', t, t);
      EXECUTE format(
        'CREATE POLICY p_%s_worker ON public.%I FOR SELECT TO framora_worker '
        'USING (public.app_role_context() = ''worker'' AND public.app_current_tenant_id() IS NOT NULL AND owner_user_id = public.app_current_tenant_id())',
        t, t
      );
    END LOOP;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Auth / MFA / Webhook Tables (5 tables)
-- Explicitly deny anon/authenticated; scope payment_webhook_events to 'admin'
-- context (razorpay.ts) and preserve 009/010 framora_api access on auth/MFA tables.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  auth_all TEXT[] := ARRAY['auth_tokens', 'mfa_credentials', 'mfa_recovery_codes'];
BEGIN
  FOREACH t IN ARRAY ARRAY['auth_tokens', 'mfa_credentials', 'mfa_key_usage', 'mfa_recovery_codes', 'payment_webhook_events'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS p_%s_deny_public ON public.%I', t, t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('CREATE POLICY p_%s_deny_public ON public.%I FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)', t, t);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    FOREACH t IN ARRAY auth_all LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO framora_api', t);
      EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);
      EXECUTE format('CREATE POLICY p_%s_api ON public.%I FOR ALL TO framora_api USING (true) WITH CHECK (true)', t, t);
    END LOOP;

    GRANT SELECT, INSERT, UPDATE ON TABLE public.mfa_key_usage TO framora_api;
    DROP POLICY IF EXISTS p_mfa_key_usage_api ON public.mfa_key_usage;
    CREATE POLICY p_mfa_key_usage_api ON public.mfa_key_usage FOR ALL TO framora_api USING (true) WITH CHECK (true);

    GRANT SELECT, INSERT, UPDATE ON TABLE public.payment_webhook_events TO framora_api;
    DROP POLICY IF EXISTS p_payment_webhook_events_api ON public.payment_webhook_events;
    CREATE POLICY p_payment_webhook_events_api ON public.payment_webhook_events FOR ALL TO framora_api
      USING (public.app_role_context() = 'admin')
      WITH CHECK (public.app_role_context() = 'admin');
  END IF;
END $$;

INSERT INTO schema_migrations (version, applied_at)
VALUES ('033_w2_advisor_and_rls_reconciliation', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;
```

---

## 3. Rollback SQL (`033_w2_advisor_and_rls_reconciliation.rollback.sql`)

```sql
-- Rollback for Migration 033: restores pre-033 function attributes/ACL & removes policies added by 033.
-- NOTE: Only run if emergency rollback to pre-033 live snapshot is explicitly required.
--       Re-opening PUBLIC EXECUTE on verify_re_style_submission reintroduces the security finding.

BEGIN;

DO $$
DECLARE
  t TEXT;
  all_18 TEXT[] := ARRAY[
    'ai_usage_counters', 'asset_scan_results', 'auth_tokens',
    'credit_accounts', 'credit_ledger_entries', 'credit_lots', 'credit_reservations',
    'mfa_credentials', 'mfa_key_usage', 'mfa_recovery_codes',
    'payment_orders', 'payment_webhook_events',
    'plan_approvals', 'plan_revisions', 'production_plans',
    'scene_planning_jobs', 'scene_plans', 'scenes'
  ];
BEGIN
  FOREACH t IN ARRAY all_18 LOOP
    EXECUTE format('DROP POLICY IF EXISTS p_%s_owner ON public.%I', t, t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_worker ON public.%I', t, t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_deny_public ON public.%I', t, t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM framora_api', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM framora_worker', t);
    END IF;
  END LOOP;

  FOREACH t IN ARRAY ARRAY['auth_tokens', 'mfa_credentials', 'mfa_key_usage', 'mfa_recovery_codes'] LOOP
    EXECUTE format('ALTER TABLE public.%I NO FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

ALTER FUNCTION public.trg_fn_immutable_re_revisions()
  SECURITY DEFINER
  SET search_path = public;
GRANT EXECUTE ON FUNCTION public.trg_fn_immutable_re_revisions() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public.trg_fn_enforce_plan_approval_eligible() TO PUBLIC;

GRANT EXECUTE ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) TO PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    GRANT EXECUTE ON FUNCTION public.verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) TO framora_api;
  END IF;
END $$;

DELETE FROM schema_migrations WHERE version = '033_w2_advisor_and_rls_reconciliation';

COMMIT;
```

---

## 4. Pre-Apply Backup Step & Rollback Procedure

### 4.1 Mandatory Backup Step (Before Running Migration `033` on Live Supabase)
Because `ELITEANKIT` is currently on Supabase **Free Plan** (which does not include automatic daily/PITR backups), take an explicit schema + data dump **immediately before** applying Migration `033`:

```sh
# Dump schema, roles, grants, policies, functions, and data using your migration-owner / postgres connection string:
pg_dump "$DATABASE_URL_MIGRATION" \
  --format=custom \
  --no-owner \
  --file="framora_pre_m033_$(date -u +%Y%m%dT%H%M%SZ).dump"

# Verify the archive reads cleanly before modifying live DB:
pg_restore --list "framora_pre_m033_*.dump" > /dev/null
```
*(Do **not** commit `.dump` files to Git or store DB URLs in shell history/logs.)*

---

## 5. Non-Production Database Verification Log (Observed)

Executed [`test_w2_m033.mts`](file:///D:/framora-build/scratch/test_w2_m033.mts) against an isolated ephemeral **PostgreSQL 17 (`@electric-sql/pglite`)** database (`2026-12-26`, `W2_TEST_EXIT=0`):

1. Applied all `32` repository migrations (`001`–`032`) cleanly.
2. Reproduced live Supabase drift (`PUBLIC` `EXECUTE` on `verify_re_style_submission`, `trg_fn_enforce_plan_approval_eligible`, `trg_fn_immutable_re_revisions`; dropped policies on the 18 flagged tables).
3. Executed exact **Migration 033** SQL from §2 above:
   - Confirmed `has_function_privilege` returns `false` for `PUBLIC`, `anon`, and `authenticated` across all 3 functions, `true` for `service_role` on all 3, and `true` for `framora_api` (`false` for `framora_worker` & `framora_runner`) on `verify_re_style_submission`.
   - Confirmed `trg_fn_immutable_re_revisions` switched to `SECURITY INVOKER` with `search_path = pg_catalog, public` and still rejects `UPDATE` on `re_style_profile_revisions`.
   - Confirmed all `18` tables have `relrowsecurity = true`, `relforcerowsecurity = true`, `policy_count >= 1`, `anon`/`authenticated` denied (`permission denied`), tenant-pinned `framora_api` sees only own tenant rows (`ca_a`), direct `db.prepare` MFA key table (`mfa_key_usage`) remains usable by `framora_api`, and `payment_webhook_events` requires `app.role_context = 'admin'`.
4. Executed exact **Rollback 033** SQL from §3 above cleanly (`pub_exec` restored cleanly), then re-applied Migration `033` a second time cleanly (idempotency check passed).
