-- FRAMORA Migration 030: Phase 1 Chat Core (parts, append-only event store, runs, compaction, branching, idempotency)
-- Additive only. Safe to re-run (IF NOT EXISTS). Preserves all existing conversation_messages data.
BEGIN;

-- 1. Extend conversation_messages with versioned parts, branching, run tracking, idempotency, and immutability marker
ALTER TABLE public.conversation_messages
  ADD COLUMN IF NOT EXISTS parts JSONB,
  ADD COLUMN IF NOT EXISTS parent_message_id TEXT,
  ADD COLUMN IF NOT EXISTS branch_id TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS run_id TEXT,
  ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_conv_messages_idempotency
  ON public.conversation_messages (conversation_id, role, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conv_messages_parent
  ON public.conversation_messages (conversation_id, parent_message_id)
  WHERE parent_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conv_messages_branch
  ON public.conversation_messages (conversation_id, branch_id)
  WHERE branch_id IS NOT NULL;

-- 2. Active & historical streaming runs (supports safe cancel, resume, idempotency, and branch metadata)
CREATE TABLE IF NOT EXISTS public.conversation_runs (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  user_message_id TEXT,
  assistant_message_id TEXT,
  parent_message_id TEXT,
  branch_id TEXT,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'complete', 'cancelled', 'error')),
  last_seq INTEGER NOT NULL DEFAULT 0,
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  partial BOOLEAN NOT NULL DEFAULT FALSE,
  error_code TEXT,
  error_message TEXT,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_conv_runs_idempotency
  ON public.conversation_runs (conversation_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conv_runs_conv_status
  ON public.conversation_runs (conversation_id, status, created_at DESC);

-- 3. Ordered, append-only conversation event store (monotonic seq per conversation_id)
CREATE TABLE IF NOT EXISTS public.conversation_events (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  run_id TEXT,
  message_id TEXT,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'message.start',
      'text.delta',
      'activity.start',
      'activity.update',
      'activity.end',
      'plan.update',
      'artifact.create',
      'artifact.update',
      'artifact.collapse',
      'approval.request',
      'approval.resolve',
      'error',
      'message.end'
    )
  ),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_conv_events_seq
  ON public.conversation_events (conversation_id, seq);

CREATE UNIQUE INDEX IF NOT EXISTS uq_conv_events_idempotency
  ON public.conversation_events (conversation_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conv_events_conv_run
  ON public.conversation_events (conversation_id, run_id, seq);

-- 4. Server-side context compaction snapshots (preserves pinned state, never summarizes away approvals/decisions)
CREATE TABLE IF NOT EXISTS public.conversation_compactions (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  up_to_seq INTEGER NOT NULL DEFAULT 0,
  up_to_message_id TEXT,
  message_count INTEGER NOT NULL DEFAULT 0,
  pinned_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  summary_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conv_compactions_conv
  ON public.conversation_compactions (conversation_id, created_at DESC);

-- 5. Enable & force RLS matching 016_transaction_pinned_tenant_rls.sql
DO $$
DECLARE
  t TEXT;
  new_tables TEXT[] := ARRAY[
    'conversation_runs',
    'conversation_events',
    'conversation_compactions'
  ];
BEGIN
  FOREACH t IN ARRAY new_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
      IF t = 'conversation_events' THEN
        -- Append-only for runtime API: SELECT and INSERT only (no UPDATE/DELETE)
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
