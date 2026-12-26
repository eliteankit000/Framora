-- FRAMORA Migration 032: Phase 4 Orchestration & Approvals (server-bound approval gates + append-only tool traces)
-- Additive only. Safe to re-run (IF NOT EXISTS). Preserves all existing data.
BEGIN;

-- 1. Server-bound approval gates (exact revision + SHA-256 content hash + expiry + staleness; AI can never self-approve)
CREATE TABLE IF NOT EXISTS public.conversation_approvals (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  message_id TEXT,
  run_id TEXT,
  artifact_id TEXT,
  project_id TEXT,
  title TEXT NOT NULL,
  action_summary TEXT NOT NULL,
  scope TEXT NOT NULL,
  cost_estimate_label TEXT,
  bound_revision_id TEXT NOT NULL,
  bound_content_hash TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'expired', 'stale', 'cancelled')),
  chosen_option_id TEXT,
  decided_by_actor_kind TEXT CHECK (decided_by_actor_kind IS NULL OR decided_by_actor_kind IN ('user', 'system')),
  expires_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conv_approvals_conv_status
  ON public.conversation_approvals (conversation_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conv_approvals_artifact
  ON public.conversation_approvals (conversation_id, artifact_id)
  WHERE artifact_id IS NOT NULL;

-- 2. Append-only typed tool bridge execution traces (secret-scrubbed)
CREATE TABLE IF NOT EXISTS public.chat_tool_traces (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  run_id TEXT,
  tool_name TEXT NOT NULL,
  mode TEXT,
  status TEXT NOT NULL CHECK (status IN ('ok', 'rejected', 'timeout', 'error', 'budget_exceeded', 'forbidden')),
  duration_ms INTEGER NOT NULL DEFAULT 0,
  input_summary TEXT NOT NULL DEFAULT '',
  result_summary TEXT NOT NULL DEFAULT '',
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_tool_traces_conv
  ON public.chat_tool_traces (conversation_id, created_at DESC);

-- 3. Enable & FORCE RLS matching 016_transaction_pinned_tenant_rls.sql
DO $$
DECLARE
  t TEXT;
  new_tables TEXT[] := ARRAY[
    'conversation_approvals',
    'chat_tool_traces'
  ];
BEGIN
  FOREACH t IN ARRAY new_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
      IF t = 'chat_tool_traces' THEN
        -- Append-only trace log for runtime API: SELECT and INSERT only
        EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO framora_api', t);
      ELSE
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO framora_api', t);
      END IF;

      EXECUTE format(
        'CREATE POLICY p_%s_api ON public.%I FOR ALL TO framora_api '
        'USING (public.app_role_context() = ''admin'' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id() AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.user_id = public.app_current_tenant_id()))) '
        'WITH CHECK (public.app_role_context() = ''admin'' OR (public.app_current_tenant_id() IS NOT NULL AND user_id = public.app_current_tenant_id() AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.user_id = public.app_current_tenant_id())))',
        t, t
      );
    END IF;
  END LOOP;
END $$;

COMMIT;
