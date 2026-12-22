-- FRAMORA Schema Migration 028: R1 Production Plan Stages, Composite Ownership FKs,
-- Render Outbox, Durable Upload Reservations, Payment Webhook Isolation & Worker RPCs
-- Reconciles docs/database/R1_DB_CONTRACT_HANDOFF.md past slot 018 collision.

BEGIN;

-- 1. Safe plan_revisions R1 stage columns & non-destructive legacy backfill
ALTER TABLE public.plan_revisions
  ADD COLUMN IF NOT EXISTS revision_stage TEXT NOT NULL DEFAULT 'setup_draft'
  CHECK (revision_stage IN ('setup_draft', 'final_storyboard', 'legacy_ineligible'));
ALTER TABLE public.plan_revisions ADD COLUMN IF NOT EXISTS storyboard_checksum TEXT;
ALTER TABLE public.plan_revisions ADD COLUMN IF NOT EXISTS timeline_checksum TEXT;
ALTER TABLE public.plan_revisions ADD COLUMN IF NOT EXISTS renderer_contract JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.plan_revisions ADD COLUMN IF NOT EXISTS style_adapter_id TEXT;
ALTER TABLE public.plan_revisions ADD COLUMN IF NOT EXISTS style_adapter_hash TEXT;
ALTER TABLE public.plan_revisions ADD COLUMN IF NOT EXISTS style_package_hash TEXT;
ALTER TABLE public.plan_revisions ADD COLUMN IF NOT EXISTS storyboard_job_id TEXT;

UPDATE public.plan_revisions
SET revision_stage = 'legacy_ineligible'
WHERE plan_schema_version < 2 AND revision_stage = 'setup_draft';

-- 2. Tenant-safe composite unique constraints
DO $$ BEGIN
  ALTER TABLE public.projects ADD CONSTRAINT uq_projects_id_user UNIQUE (id, user_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.video_projects ADD CONSTRAINT uq_vp_id_user_proj UNIQUE (id, user_id, project_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.production_plans ADD CONSTRAINT uq_plans_id_owner_proj UNIQUE (id, owner_user_id, project_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.plan_revisions ADD CONSTRAINT uq_revs_id_plan_owner_hash UNIQUE (id, plan_id, owner_user_id, content_hash);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.plan_approvals ADD CONSTRAINT uq_aprs_id_rev_hash_owner UNIQUE (id, plan_revision_id, plan_hash, owner_user_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.credit_reservations ADD CONSTRAINT uq_cres_id_user UNIQUE (id, user_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.project_assets ADD CONSTRAINT uq_assets_id_user UNIQUE (id, user_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.render_jobs ADD CONSTRAINT uq_rjobs_id_user UNIQUE (id, user_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.render_jobs ADD CONSTRAINT uq_rjobs_id_user_proj UNIQUE (id, user_id, project_id);
EXCEPTION WHEN duplicate_table OR duplicate_object THEN NULL; END $$;

-- 3. render_jobs R1 columns, composite FKs & active-job uniqueness index
ALTER TABLE public.render_jobs
  ADD COLUMN IF NOT EXISTS job_type TEXT NOT NULL DEFAULT 'render' CHECK (job_type IN ('storyboard', 'render')),
  ADD COLUMN IF NOT EXISTS plan_id TEXT,
  ADD COLUMN IF NOT EXISTS plan_approval_id TEXT,
  ADD COLUMN IF NOT EXISTS storyboard_job_id TEXT,
  ADD COLUMN IF NOT EXISTS retried_from_job_id TEXT,
  ADD COLUMN IF NOT EXISTS request_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS lease_token TEXT,
  ADD COLUMN IF NOT EXISTS queued_payload_hash TEXT,
  ADD COLUMN IF NOT EXISTS qa_report JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.render_jobs DROP CONSTRAINT IF EXISTS fk_rj_project_owner;
ALTER TABLE public.render_jobs ADD CONSTRAINT fk_rj_project_owner
  FOREIGN KEY (project_id, user_id) REFERENCES public.projects(id, user_id) ON DELETE CASCADE;

ALTER TABLE public.render_jobs DROP CONSTRAINT IF EXISTS fk_rj_vp_owner;
ALTER TABLE public.render_jobs ADD CONSTRAINT fk_rj_vp_owner
  FOREIGN KEY (video_project_id, user_id, project_id) REFERENCES public.video_projects(id, user_id, project_id) ON DELETE CASCADE;

ALTER TABLE public.render_jobs DROP CONSTRAINT IF EXISTS fk_rj_plan_owner;
ALTER TABLE public.render_jobs ADD CONSTRAINT fk_rj_plan_owner
  FOREIGN KEY (plan_id, user_id, project_id) REFERENCES public.production_plans(id, owner_user_id, project_id) ON DELETE RESTRICT;

ALTER TABLE public.render_jobs DROP CONSTRAINT IF EXISTS fk_rj_cres_owner;
ALTER TABLE public.render_jobs ADD CONSTRAINT fk_rj_cres_owner
  FOREIGN KEY (credit_reservation_id, user_id) REFERENCES public.credit_reservations(id, user_id) ON DELETE RESTRICT;

ALTER TABLE public.render_jobs DROP CONSTRAINT IF EXISTS fk_rj_retry_owner;
ALTER TABLE public.render_jobs ADD CONSTRAINT fk_rj_retry_owner
  FOREIGN KEY (retried_from_job_id, user_id, project_id) REFERENCES public.render_jobs(id, user_id, project_id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_render_jobs_one_active_per_project
  ON public.render_jobs (user_id, project_id, job_type)
  WHERE status IN (
    'queued', 'validating', 'preparing', 'aligning', 'planning',
    'storyboarding', 'rendering', 'mixing', 'mastering', 'quality_checking', 'uploading'
  );

-- 4. Durable upload_reservations R1 columns
ALTER TABLE public.upload_reservations
  ADD COLUMN IF NOT EXISTS project_id TEXT,
  ADD COLUMN IF NOT EXISTS conversation_id TEXT,
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'other',
  ADD COLUMN IF NOT EXISTS filename TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS original_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS expected_mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  ADD COLUMN IF NOT EXISTS storage_key TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS upload_mode TEXT NOT NULL DEFAULT 'multipart',
  ADD COLUMN IF NOT EXISTS s3_upload_id TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'initiated',
  ADD COLUMN IF NOT EXISTS uploaded_bytes BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS parts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS checksum_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS asset_id TEXT,
  ADD COLUMN IF NOT EXISTS scan_status TEXT NOT NULL DEFAULT 'pending_scan',
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.upload_reservations DROP CONSTRAINT IF EXISTS fk_ur_asset_owner;
ALTER TABLE public.upload_reservations ADD CONSTRAINT fk_ur_asset_owner
  FOREIGN KEY (asset_id, user_id) REFERENCES public.project_assets(id, user_id) ON DELETE CASCADE;

-- 5. Transactional render_outbox table + FORCE RLS
CREATE TABLE IF NOT EXISTS public.render_outbox (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT 'render.dispatch' CHECK (topic IN ('render.dispatch')),
  payload_json JSONB NOT NULL,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'dispatched', 'acked', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_owner TEXT,
  lease_expires_at TIMESTAMPTZ,
  last_error TEXT,
  acked_at TIMESTAMPTZ,
  dead_lettered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id, topic),
  FOREIGN KEY (job_id, user_id) REFERENCES public.render_jobs(id, user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_render_outbox_dispatch
  ON public.render_outbox (status, next_attempt_at, created_at);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_migration_owner') THEN
    ALTER TABLE public.render_outbox OWNER TO framora_migration_owner;
    GRANT ALL ON public.render_outbox TO framora_migration_owner;
  END IF;
  REVOKE ALL ON public.render_outbox FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.render_outbox FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.render_outbox FROM authenticated; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN REVOKE ALL ON public.render_outbox FROM service_role; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_runner') THEN REVOKE ALL ON public.render_outbox FROM framora_runner; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    GRANT SELECT, INSERT, UPDATE ON public.render_outbox TO framora_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN
    GRANT SELECT, UPDATE ON public.render_outbox TO framora_worker;
  END IF;

  ALTER TABLE public.render_outbox ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.render_outbox FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS p_render_outbox_owner ON public.render_outbox;
  DROP POLICY IF EXISTS p_render_outbox_api ON public.render_outbox;
  DROP POLICY IF EXISTS p_render_outbox_worker ON public.render_outbox;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_migration_owner') THEN
    CREATE POLICY p_render_outbox_owner ON public.render_outbox TO framora_migration_owner USING (true) WITH CHECK (true);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    CREATE POLICY p_render_outbox_api ON public.render_outbox FOR ALL TO framora_api
      USING (public.app_role_context() = 'admin' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()))
      WITH CHECK (public.app_role_context() = 'admin' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id()));
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN
    CREATE POLICY p_render_outbox_worker ON public.render_outbox FOR ALL TO framora_worker
      USING (public.app_role_context() = 'worker' AND (public.app_current_tenant_id() IS NULL OR user_id = public.app_current_tenant_id()))
      WITH CHECK (public.app_role_context() = 'worker' AND (public.app_current_tenant_id() IS NULL OR user_id = public.app_current_tenant_id()));
  END IF;
END $$;

-- 6. Lock down direct access on payment_webhook_events & add linkage columns
ALTER TABLE public.payment_webhook_events
  ADD COLUMN IF NOT EXISTS payment_order_id TEXT REFERENCES public.payment_orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS owner_user_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 1;

DO $$
BEGIN
  DROP POLICY IF EXISTS p_payment_webhook_events_api ON public.payment_webhook_events;
  REVOKE ALL ON public.payment_webhook_events FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.payment_webhook_events FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.payment_webhook_events FROM authenticated; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN REVOKE ALL ON public.payment_webhook_events FROM service_role; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN REVOKE ALL ON public.payment_webhook_events FROM framora_api; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN REVOKE ALL ON public.payment_webhook_events FROM framora_worker; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_runner') THEN REVOKE ALL ON public.payment_webhook_events FROM framora_runner; END IF;
  ALTER TABLE public.payment_webhook_events ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.payment_webhook_events FORCE ROW LEVEL SECURITY;
END $$;

CREATE OR REPLACE FUNCTION public.record_payment_webhook_event(
  p_provider TEXT,
  p_event_id TEXT,
  p_event_type TEXT,
  p_sig BOOLEAN,
  p_hash TEXT,
  p_order_id TEXT DEFAULT NULL
)
RETURNS TABLE (status TEXT, is_duplicate BOOLEAN, existing_status TEXT, payload_hash TEXT, owner_user_id TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_existing public.payment_webhook_events%ROWTYPE;
  v_owner TEXT;
  v_order_id TEXT;
BEGIN
  SELECT * INTO v_existing
  FROM public.payment_webhook_events
  WHERE provider = p_provider AND event_id = p_event_id
  FOR UPDATE;

  IF FOUND THEN
    RETURN QUERY SELECT v_existing.status, TRUE, v_existing.status, v_existing.payload_hash, v_existing.owner_user_id;
    RETURN;
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT id, user_id INTO v_order_id, v_owner
    FROM public.payment_orders
    WHERE provider_order_id = p_order_id
    LIMIT 1;
  END IF;

  INSERT INTO public.payment_webhook_events (
    id, provider, event_id, event_type, signature_verified, payload_hash,
    payment_order_id, owner_user_id, status
  )
  VALUES (
    'pwh_' || substr(md5(random()::text || clock_timestamp()::text), 1, 16),
    p_provider, p_event_id, p_event_type, p_sig, p_hash,
    v_order_id, v_owner, 'received'
  );

  RETURN QUERY SELECT 'received'::TEXT, FALSE, NULL::TEXT, p_hash, v_owner;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_payment_webhook_event(
  p_provider TEXT,
  p_event_id TEXT,
  p_status TEXT,
  p_err TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_status NOT IN ('processed', 'rejected') THEN
    RAISE EXCEPTION 'Invalid webhook terminal status: %', p_status;
  END IF;

  UPDATE public.payment_webhook_events
  SET status = p_status,
      last_error = LEFT(p_err, 500),
      processed_at = NOW()
  WHERE provider = p_provider AND event_id = p_event_id;
END;
$$;

-- 7. Guard plan_approvals eligibility & prevent reviving revoked approvals
CREATE OR REPLACE FUNCTION public.trg_fn_enforce_plan_approval_eligible()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_rev public.plan_revisions%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.approval_status = 'revoked' AND NEW.approval_status = 'approved' THEN
    RAISE EXCEPTION 'Revoked approval % cannot be resurrected', OLD.id;
  END IF;

  SELECT * INTO v_rev FROM public.plan_revisions WHERE id = NEW.plan_revision_id;
  IF NOT FOUND OR v_rev.revision_stage <> 'final_storyboard' OR v_rev.plan_schema_version < 2 OR v_rev.validation_status <> 'valid' THEN
    RAISE EXCEPTION 'Only valid schema v2 final_storyboard revisions can be approved';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_plan_approval_eligible ON public.plan_approvals;
CREATE TRIGGER trg_enforce_plan_approval_eligible
  BEFORE INSERT OR UPDATE ON public.plan_approvals
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_fn_enforce_plan_approval_eligible();

-- 8. Worker lease & dead-letter outbox & partial credit settlement RPCs
CREATE OR REPLACE FUNCTION public.claim_render_job_by_id(
  p_job_id TEXT,
  p_worker_id TEXT,
  p_lease_token TEXT,
  p_timeout INTEGER DEFAULT 300
)
RETURNS SETOF public.render_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_job public.render_jobs%ROWTYPE;
BEGIN
  SELECT * INTO v_job
  FROM public.render_jobs
  WHERE id = p_job_id
    AND dead_lettered_at IS NULL
    AND (
      (status = 'queued' AND (claimed_at IS NULL OR claimed_at + (visibility_timeout_sec || ' seconds')::interval < NOW()))
      OR (
        status IN (
          'validating', 'preparing', 'aligning', 'planning', 'storyboarding',
          'rendering', 'mixing', 'mastering', 'quality_checking', 'uploading'
        )
        AND claimed_at IS NOT NULL
        AND claimed_at + (visibility_timeout_sec || ' seconds')::interval < NOW()
      )
    )
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_job.status <> 'queued' AND COALESCE(v_job.retry_count, 0) >= COALESCE(v_job.max_retries, 3) THEN
    UPDATE public.render_jobs
    SET status = 'failed',
        dead_lettered_at = NOW(),
        finished_at = COALESCE(finished_at, NOW()),
        error_user = 'Render job exceeded maximum worker lease retry limit and was terminated safely.',
        updated_at = NOW()
    WHERE id = v_job.id;
    RETURN;
  END IF;

  UPDATE public.render_jobs
  SET claimed_at = NOW(),
      claimed_by = p_worker_id,
      lease_token = p_lease_token,
      visibility_timeout_sec = COALESCE(p_timeout, 300),
      attempts = COALESCE(attempts, 0) + 1,
      updated_at = NOW()
  WHERE id = v_job.id
  RETURNING * INTO v_job;

  RETURN NEXT v_job;
END;
$$;

CREATE OR REPLACE FUNCTION public.renew_render_job_lease(
  p_job_id TEXT,
  p_worker_id TEXT,
  p_lease_token TEXT,
  p_ext INTEGER DEFAULT 300
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.render_jobs
  SET claimed_at = NOW(),
      visibility_timeout_sec = COALESCE(p_ext, 300),
      updated_at = NOW()
  WHERE id = p_job_id
    AND claimed_by = p_worker_id
    AND lease_token = p_lease_token
    AND status NOT IN ('storyboard_ready', 'completed', 'failed', 'cancelled');
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_dead_letter_outbox(
  p_obx_id TEXT,
  p_error TEXT
)
RETURNS TABLE (reconciled BOOLEAN, job_id TEXT, user_id TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_obx public.render_outbox%ROWTYPE;
  v_job public.render_jobs%ROWTYPE;
  v_res public.credit_reservations%ROWTYPE;
  v_alloc JSONB;
  v_lot_id TEXT;
  v_amt INTEGER;
  v_safe_err TEXT := LEFT(COALESCE(p_error, 'Dispatch failed permanently'), 800);
BEGIN
  SELECT * INTO v_obx FROM public.render_outbox WHERE id = p_obx_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, ''::TEXT, ''::TEXT;
    RETURN;
  END IF;
  IF v_obx.status = 'dead_letter' THEN
    RETURN QUERY SELECT FALSE, v_obx.job_id, v_obx.user_id;
    RETURN;
  END IF;

  SELECT * INTO v_job FROM public.render_jobs WHERE id = v_obx.job_id FOR UPDATE;

  UPDATE public.render_outbox
  SET status = 'dead_letter',
      dead_lettered_at = NOW(),
      lease_owner = NULL,
      lease_expires_at = NULL,
      last_error = v_safe_err,
      updated_at = NOW()
  WHERE id = p_obx_id;

  IF FOUND AND v_job.id IS NOT NULL THEN
    IF v_job.status NOT IN ('completed', 'failed', 'cancelled', 'storyboard_ready') THEN
      UPDATE public.render_jobs
      SET status = 'failed',
          dead_lettered_at = NOW(),
          finished_at = COALESCE(finished_at, NOW()),
          error_user = 'Render dispatch failed permanently and was safely cancelled. Any reserved credits were released.',
          error_admin = v_safe_err,
          updated_at = NOW()
      WHERE id = v_job.id;
    END IF;

    IF v_job.credit_reservation_id IS NOT NULL THEN
      SELECT cr.* INTO v_res
      FROM public.credit_reservations cr
      WHERE cr.id = v_job.credit_reservation_id AND cr.user_id = v_obx.user_id
      FOR UPDATE;

      IF FOUND AND v_res.status = 'reserved' THEN
        PERFORM 1 FROM public.credit_accounts ca WHERE ca.user_id = v_obx.user_id FOR UPDATE;
        FOR v_alloc IN SELECT value FROM jsonb_array_elements(COALESCE(v_res.lot_allocations, '[]'::jsonb)) LOOP
          v_lot_id := COALESCE(v_alloc->>'lot_id', v_alloc->>'lotId');
          v_amt := COALESCE((v_alloc->>'credits')::integer, (v_alloc->>'amount')::integer, 0);
          IF v_lot_id IS NOT NULL AND v_amt > 0 THEN
            UPDATE public.credit_lots cl
            SET available_credits = cl.available_credits + v_amt,
                reserved_credits = cl.reserved_credits - v_amt,
                updated_at = NOW()
            WHERE cl.id = v_lot_id;

            INSERT INTO public.credit_ledger_entries (
              id, user_id, lot_id, reservation_id, entry_type,
              delta_available, delta_reserved, reference_type, reference_id, idempotency_key
            )
            VALUES (
              'led_' || substr(md5(random()::text || clock_timestamp()::text || v_lot_id), 1, 16),
              v_obx.user_id, v_lot_id, v_res.id, 'release',
              v_amt, -v_amt, v_res.operation_type, v_res.operation_id,
              'obx-dlq-rel:' || p_obx_id || ':' || v_lot_id
            )
            ON CONFLICT (idempotency_key) DO NOTHING;
          END IF;
        END LOOP;

        UPDATE public.credit_accounts ca
        SET available_balance = ca.available_balance + v_res.reserved_credits,
            reserved_balance = ca.reserved_balance - v_res.reserved_credits,
            updated_at = NOW()
        WHERE ca.user_id = v_obx.user_id;

        UPDATE public.credit_reservations cr
        SET status = 'released', settled_credits = 0, updated_at = NOW()
        WHERE cr.id = v_res.id;
      END IF;
    END IF;

    INSERT INTO public.render_events (id, job_id, type, message, metadata, created_at)
    VALUES (
      'evt_' || substr(md5(random()::text || clock_timestamp()::text), 1, 16),
      v_job.id, 'error', 'Outbox dead-letter reconciliation completed',
      jsonb_build_object('outboxId', p_obx_id, 'reason', v_safe_err),
      NOW()
    );

    INSERT INTO public.audit_logs (id, actor_id, actor_email, action, entity_type, entity_id, details, created_at)
    VALUES (
      'aud_' || substr(md5(random()::text || clock_timestamp()::text), 1, 16),
      v_obx.user_id, NULL, 'render.outbox_dead_letter', 'render_job', v_job.id,
      jsonb_build_object('outboxId', p_obx_id, 'reason', v_safe_err),
      NOW()
    );
  END IF;

  RETURN QUERY SELECT TRUE, v_obx.job_id, v_obx.user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_credit_reservation(
  p_res_id TEXT,
  p_user_id TEXT,
  p_settled INTEGER,
  p_ref_type TEXT,
  p_ref_id TEXT
)
RETURNS SETOF public.credit_reservations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_res public.credit_reservations%ROWTYPE;
  v_remaining INTEGER;
  v_unused INTEGER;
  v_alloc JSONB;
  v_lot_id TEXT;
  v_alloc_amt INTEGER;
  v_consume INTEGER;
  v_rel INTEGER;
BEGIN
  IF p_settled < 0 THEN
    RAISE EXCEPTION 'Settled credits (%) cannot be negative', p_settled;
  END IF;

  PERFORM 1 FROM public.credit_accounts WHERE user_id = p_user_id FOR UPDATE;
  SELECT * INTO v_res
  FROM public.credit_reservations
  WHERE id = p_res_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Credit reservation not found';
  END IF;

  IF v_res.status = 'settled' THEN
    IF v_res.settled_credits = p_settled THEN
      RETURN NEXT v_res;
      RETURN;
    END IF;
    RAISE EXCEPTION 'Credit reservation already settled with different amount';
  END IF;

  IF v_res.status <> 'reserved' THEN
    IF v_res.status = 'released' AND p_settled = 0 THEN
      RETURN NEXT v_res;
      RETURN;
    END IF;
    RAISE EXCEPTION 'Cannot settle reservation in status %', v_res.status;
  END IF;

  IF p_settled > v_res.reserved_credits THEN
    RAISE EXCEPTION 'Settled credits (%) exceed reserved credits (%)', p_settled, v_res.reserved_credits;
  END IF;

  v_remaining := p_settled;
  v_unused := v_res.reserved_credits - p_settled;

  FOR v_alloc IN SELECT value FROM jsonb_array_elements(COALESCE(v_res.lot_allocations, '[]'::jsonb)) LOOP
    v_lot_id := COALESCE(v_alloc->>'lot_id', v_alloc->>'lotId');
    v_alloc_amt := COALESCE((v_alloc->>'credits')::integer, (v_alloc->>'amount')::integer, 0);
    IF v_lot_id IS NOT NULL AND v_alloc_amt > 0 THEN
      v_consume := LEAST(v_alloc_amt, v_remaining);
      v_rel := v_alloc_amt - v_consume;
      v_remaining := v_remaining - v_consume;

      PERFORM 1 FROM public.credit_lots WHERE id = v_lot_id FOR UPDATE;
      UPDATE public.credit_lots
      SET reserved_credits = reserved_credits - v_alloc_amt,
          available_credits = available_credits + v_rel,
          updated_at = NOW()
      WHERE id = v_lot_id;

      IF v_consume > 0 THEN
        INSERT INTO public.credit_ledger_entries (
          id, user_id, lot_id, reservation_id, entry_type,
          delta_available, delta_reserved, reference_type, reference_id, idempotency_key
        )
        VALUES (
          'led_' || substr(md5(random()::text || clock_timestamp()::text || v_lot_id), 1, 16),
          p_user_id, v_lot_id, v_res.id, 'settle',
          0, -v_consume, p_ref_type, p_ref_id,
          'rpc-set:' || p_res_id || ':' || v_lot_id
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;

      IF v_rel > 0 THEN
        INSERT INTO public.credit_ledger_entries (
          id, user_id, lot_id, reservation_id, entry_type,
          delta_available, delta_reserved, reference_type, reference_id, idempotency_key
        )
        VALUES (
          'led_' || substr(md5(random()::text || clock_timestamp()::text || v_lot_id), 1, 16),
          p_user_id, v_lot_id, v_res.id, 'release',
          v_rel, -v_rel, p_ref_type, p_ref_id,
          'rpc-setrel:' || p_res_id || ':' || v_lot_id
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;
    END IF;
  END LOOP;

  UPDATE public.credit_accounts
  SET reserved_balance = reserved_balance - v_res.reserved_credits,
      available_balance = available_balance + v_unused,
      updated_at = NOW()
  WHERE user_id = p_user_id;

  UPDATE public.credit_reservations
  SET status = 'settled',
      settled_credits = p_settled,
      updated_at = NOW()
  WHERE id = p_res_id
  RETURNING * INTO v_res;

  RETURN NEXT v_res;
END;
$$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.record_payment_webhook_event(TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.complete_payment_webhook_event(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.claim_render_job_by_id(TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.renew_render_job_lease(TEXT, TEXT, TEXT, INTEGER) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.reconcile_dead_letter_outbox(TEXT, TEXT) FROM PUBLIC;
  REVOKE ALL ON FUNCTION public.settle_credit_reservation(TEXT, TEXT, INTEGER, TEXT, TEXT) FROM PUBLIC;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    GRANT EXECUTE ON FUNCTION public.record_payment_webhook_event(TEXT, TEXT, TEXT, BOOLEAN, TEXT, TEXT) TO framora_api;
    GRANT EXECUTE ON FUNCTION public.complete_payment_webhook_event(TEXT, TEXT, TEXT, TEXT) TO framora_api;
    GRANT EXECUTE ON FUNCTION public.reconcile_dead_letter_outbox(TEXT, TEXT) TO framora_api;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN
    GRANT EXECUTE ON FUNCTION public.claim_render_job_by_id(TEXT, TEXT, TEXT, INTEGER) TO framora_worker;
    GRANT EXECUTE ON FUNCTION public.renew_render_job_lease(TEXT, TEXT, TEXT, INTEGER) TO framora_worker;
    GRANT EXECUTE ON FUNCTION public.reconcile_dead_letter_outbox(TEXT, TEXT) TO framora_worker;
    GRANT EXECUTE ON FUNCTION public.settle_credit_reservation(TEXT, TEXT, INTEGER, TEXT, TEXT) TO framora_worker;
  END IF;
END $$;

INSERT INTO schema_migrations (version, applied_at)
VALUES ('028_r1_render_outbox_and_rpcs', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;
