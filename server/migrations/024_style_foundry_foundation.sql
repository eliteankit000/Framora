-- FRAMORA Schema Migration 024: Style Foundry Unification Foundation
-- Extends reverse-engineering tables with:
--  * Production type (2D/3D/2.5D) & extensible category metadata + milestone state
--  * Progressive multi-resource intake metadata & focus selections
--  * Immutable 14-domain / 154-target property specs & domain applicability states
--  * Property-level evidence records with provenance & confidence
--  * Revision-bound user approval gate before Test Lab preview rendering
--  * Iterative training sessions & project-to-style revision pinning

BEGIN;

-- 1. Extend style profiles with Save metadata & milestone tracking
ALTER TABLE public.re_style_profiles
  ADD COLUMN IF NOT EXISTS production_type TEXT CHECK (production_type IS NULL OR production_type IN ('2d', '3d', '2.5d')),
  ADD COLUMN IF NOT EXISTS style_category TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS milestone_pct INTEGER NOT NULL DEFAULT 0 CHECK (milestone_pct >= 0 AND milestone_pct <= 100),
  ADD COLUMN IF NOT EXISTS milestones_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 2. Extend immutable style revisions with 14-domain spec, applicability & coverage snapshot
ALTER TABLE public.re_style_profile_revisions
  ADD COLUMN IF NOT EXISTS spec_14_domains_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS domain_states_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS coverage_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS capability_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 3. Extend reference sources for universal progressive multi-resource intake
ALTER TABLE public.re_analysis_sources
  ADD COLUMN IF NOT EXISTS resource_type TEXT NOT NULL DEFAULT 'video'
    CHECK (resource_type IN ('video', 'image', 'audio', 'script', 'document', 'instruction', 'production_asset', 'style_package', 'other')),
  ADD COLUMN IF NOT EXISTS user_label TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS purpose_note TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS focus_selection_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS lifecycle_state TEXT NOT NULL DEFAULT 'active'
    CHECK (lifecycle_state IN ('active', 'removed', 'replaced'));

-- 4. Property-level Evidence Ledger (revision-bound & immutable once saved)
CREATE TABLE IF NOT EXISTS public.re_style_property_evidence (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  style_profile_id TEXT NOT NULL REFERENCES public.re_style_profiles(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES public.re_style_profile_revisions(id) ON DELETE CASCADE,
  property_key TEXT NOT NULL,
  domain TEXT NOT NULL,
  typed_value_json JSONB NOT NULL DEFAULT 'null'::jsonb,
  unit TEXT NOT NULL DEFAULT '',
  source_resource_id TEXT REFERENCES public.re_analysis_sources(id) ON DELETE SET NULL,
  evidence_location_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  classification TEXT NOT NULL DEFAULT 'inferred'
    CHECK (classification IN ('measured', 'observed', 'inferred', 'user_defined')),
  confidence DOUBLE PRECISION,
  uncertainty_note TEXT NOT NULL DEFAULT '',
  renderer_support TEXT NOT NULL DEFAULT 'unverified'
    CHECK (renderer_support IN ('supported', 'partial', 'unsupported', 'unverified')),
  approval_state TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_state IN ('pending', 'approved', 'rejected', 'user_defined')),
  extractor_meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_immutable_re_property_evidence ON public.re_style_property_evidence;
CREATE TRIGGER trg_immutable_re_property_evidence
  BEFORE UPDATE OR DELETE ON public.re_style_property_evidence
  FOR EACH ROW EXECUTE FUNCTION public.trg_fn_immutable_re_revisions();

-- 5. Revision Approval Gate Records (required before Test Lab preview rendering)
CREATE TABLE IF NOT EXISTS public.re_style_approvals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  style_profile_id TEXT NOT NULL REFERENCES public.re_style_profiles(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES public.re_style_profile_revisions(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  coverage_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  acknowledged_limitations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'superseded', 'revoked')),
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Training & Iterative Refinement Sessions
CREATE TABLE IF NOT EXISTS public.re_style_training_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES public.projects(id) ON DELETE SET NULL,
  conversation_id TEXT REFERENCES public.conversations(id) ON DELETE SET NULL,
  style_profile_id TEXT NOT NULL REFERENCES public.re_style_profiles(id) ON DELETE CASCADE,
  active_revision_id TEXT REFERENCES public.re_style_profile_revisions(id) ON DELETE SET NULL,
  feedback_log_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Extend previews cleanly with Test Lab test_type, approval reference & structured QA checks
ALTER TABLE public.re_style_previews
  ADD COLUMN IF NOT EXISTS test_type TEXT NOT NULL DEFAULT 'style_showcase'
    CHECK (test_type IN ('style_showcase', 'typography_test', 'motion_test', 'audio_test', 'full_scene_test', 'script_to_video_test')),
  ADD COLUMN IF NOT EXISTS approval_id TEXT REFERENCES public.re_style_approvals(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS qa_checks_json JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 8. Project-to-Style Immutable Revision Pinning (prevents silent upstream mutations)
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS pinned_style_profile_id TEXT,
  ADD COLUMN IF NOT EXISTS pinned_style_revision_id TEXT,
  ADD COLUMN IF NOT EXISTS pinned_style_hash TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pinned_style_mode TEXT CHECK (pinned_style_mode IS NULL OR pinned_style_mode IN ('create', 'edit')),
  ADD COLUMN IF NOT EXISTS pinned_style_at TIMESTAMPTZ;

-- 9. Indexes
CREATE INDEX IF NOT EXISTS idx_re_prop_ev_rev ON public.re_style_property_evidence(style_profile_id, revision_id, domain);
CREATE INDEX IF NOT EXISTS idx_re_approvals_rev ON public.re_style_approvals(style_profile_id, revision_id, content_hash);
CREATE INDEX IF NOT EXISTS idx_re_training_style ON public.re_style_training_sessions(user_id, style_profile_id, updated_at DESC);

-- 10. Strict tenant-pinned RLS on new tables matching 023
DO $$
DECLARE
  t TEXT;
  tbls TEXT[] := ARRAY[
    're_style_property_evidence',
    're_style_approvals',
    're_style_training_sessions'
  ];
BEGIN
  FOREACH t IN ARRAY tbls LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);

    EXECUTE format('DROP POLICY IF EXISTS p_%s_owner ON public.%I', t, t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);
    EXECUTE format('DROP POLICY IF EXISTS p_%s_worker ON public.%I', t, t);

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_migration_owner') THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO framora_migration_owner', t);
      EXECUTE format('GRANT ALL ON public.%I TO framora_migration_owner', t);
      EXECUTE format('CREATE POLICY p_%s_owner ON public.%I TO framora_migration_owner USING (true) WITH CHECK (true)', t, t);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
      EXECUTE format(
        'CREATE POLICY p_%s_api ON public.%I TO framora_api USING (public.app_role_context() IN (''admin'', ''system'') OR (public.app_role_context() = ''api'' AND user_id = public.app_current_tenant_id())) WITH CHECK (public.app_role_context() IN (''admin'', ''system'') OR (public.app_role_context() = ''api'' AND user_id = public.app_current_tenant_id()))',
        t, t
      );
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO framora_api', t);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_worker') THEN
      EXECUTE format(
        'CREATE POLICY p_%s_worker ON public.%I TO framora_worker USING (public.app_role_context() IN (''worker'', ''system'') AND (public.app_current_tenant_id() IS NULL OR user_id = public.app_current_tenant_id())) WITH CHECK (public.app_role_context() IN (''worker'', ''system'') AND (public.app_current_tenant_id() IS NULL OR user_id = public.app_current_tenant_id()))',
        t, t
      );
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO framora_worker', t);
    END IF;

    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM service_role', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_runner') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM framora_runner', t);
    END IF;
  END LOOP;
END $$;

INSERT INTO schema_migrations (version, applied_at)
VALUES ('024_style_foundry_foundation', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;
