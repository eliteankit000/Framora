-- FRAMORA Migration 031: Phase 2 Artifact Framework (progressive-disclosure policy-gate audit + persistent selection contract)
-- Additive only. Safe to re-run (IF NOT EXISTS). Preserves all existing data.
BEGIN;

-- 1. Persistent per-conversation typed selections (feed prompt box chips + server-side staleness validation)
CREATE TABLE IF NOT EXISTS public.conversation_selections (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  source_artifact_id TEXT NOT NULL,
  source_artifact_revision INTEGER NOT NULL DEFAULT 1,
  item_type TEXT NOT NULL CHECK (
    item_type IN (
      'option',
      'scene',
      'shot',
      'clip',
      'track',
      'time_range',
      'asset',
      'revision',
      'finding',
      'style',
      'idea',
      'custom'
    )
  ),
  item_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ranges JSONB NOT NULL DEFAULT '[]'::jsonb,
  project_id TEXT,
  timeline_revision_id TEXT,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'sent', 'cleared', 'stale')),
  stale_reason TEXT,
  sent_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conv_selections_conv_status
  ON public.conversation_selections (conversation_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_conv_selections_source_artifact
  ON public.conversation_selections (conversation_id, source_artifact_id);

-- 2. Immutable audit log for every server-side progressive-disclosure policy-gate decision
CREATE TABLE IF NOT EXISTS public.artifact_policy_gate_decisions (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  message_id TEXT,
  run_id TEXT,
  artifact_id TEXT,
  artifact_type TEXT,
  decision TEXT NOT NULL CHECK (
    decision IN (
      'allow',
      'update_in_place',
      'downgrade_to_text',
      'reject_invalid',
      'suppress_duplicate',
      'collapse_resolved'
    )
  ),
  reason TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_policy_gate_decisions_conv
  ON public.artifact_policy_gate_decisions (conversation_id, created_at DESC);

-- 3. Enable & FORCE RLS matching 016_transaction_pinned_tenant_rls.sql
DO $$
DECLARE
  t TEXT;
  new_tables TEXT[] := ARRAY[
    'conversation_selections',
    'artifact_policy_gate_decisions'
  ];
BEGIN
  FOREACH t IN ARRAY new_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
      IF t = 'artifact_policy_gate_decisions' THEN
        -- Append-only audit table for runtime API: SELECT and INSERT only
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
