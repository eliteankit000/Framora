-- FRAMORA Schema Migration 029: Create Mode M6 Visual Style Revisions, Bidirectional RE Link & Asset Replacement Lineage
BEGIN;

CREATE TABLE IF NOT EXISTS public.cm_visual_style_profile_revisions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL REFERENCES public.cm_visual_style_profiles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES public.projects(id) ON DELETE SET NULL,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  application_mode TEXT NOT NULL DEFAULT 'enhanced_cinematic'
    CHECK (application_mode IN ('faithful', 'enhanced_cinematic', 'original_framora')),
  description TEXT NOT NULL DEFAULT '',
  color_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  camera_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  animation_vocabulary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  character_treatment_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  composition_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  transition_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  typography_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  sound_direction_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  reference_frames_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  qa_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  unresolved_questions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  resolved_answers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  analysis_confidence DOUBLE PRECISION NOT NULL DEFAULT 0,
  edit_source TEXT NOT NULL DEFAULT 'analyzed'
    CHECK (edit_source IN ('analyzed', 'manual_edit', 're_import', 'restore')),
  change_summary TEXT NOT NULL DEFAULT '',
  content_hash TEXT NOT NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (profile_id, revision_number)
);

ALTER TABLE public.cm_visual_style_profiles
  ADD COLUMN IF NOT EXISTS current_revision_id TEXT;
ALTER TABLE public.cm_visual_style_profiles
  ADD COLUMN IF NOT EXISTS approved_revision_id TEXT;
ALTER TABLE public.cm_visual_style_profiles
  ADD COLUMN IF NOT EXISTS content_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE public.cm_visual_style_profiles
  ADD COLUMN IF NOT EXISTS source_re_style_id TEXT;

ALTER TABLE public.cm_project_asset_metadata
  ADD COLUMN IF NOT EXISTS replaces_asset_id TEXT REFERENCES public.project_assets(id) ON DELETE SET NULL;
ALTER TABLE public.cm_project_asset_metadata
  ADD COLUMN IF NOT EXISTS replaced_by_asset_id TEXT REFERENCES public.project_assets(id) ON DELETE SET NULL;
ALTER TABLE public.cm_project_asset_metadata
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_cm_vsp_rev_profile ON public.cm_visual_style_profile_revisions(profile_id, revision_number DESC);
CREATE INDEX IF NOT EXISTS idx_cm_asset_meta_proj ON public.cm_project_asset_metadata(user_id, project_id, category);

DO $$
DECLARE
  t TEXT := 'cm_visual_style_profile_revisions';
BEGIN
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);

  EXECUTE format('DROP POLICY IF EXISTS p_%s_owner ON public.%I', t, t);
  EXECUTE format('DROP POLICY IF EXISTS p_%s_api ON public.%I', t, t);
  EXECUTE format('DROP POLICY IF EXISTS p_%s_worker ON public.%I', t, t);

  EXECUTE format('CREATE POLICY p_%s_owner ON public.%I TO framora_migration_owner USING (true) WITH CHECK (true)', t, t);
  EXECUTE format(
    'CREATE POLICY p_%s_api ON public.%I TO framora_api USING (public.app_role_context() IN (''admin'', ''system'') OR (public.app_role_context() = ''api'' AND user_id = public.app_current_tenant_id())) WITH CHECK (public.app_role_context() IN (''admin'', ''system'') OR (public.app_role_context() = ''api'' AND user_id = public.app_current_tenant_id()))',
    t, t
  );
  EXECUTE format(
    'CREATE POLICY p_%s_worker ON public.%I TO framora_worker USING (public.app_role_context() IN (''worker'', ''system'') AND (public.app_current_tenant_id() IS NULL OR user_id = public.app_current_tenant_id())) WITH CHECK (public.app_role_context() IN (''worker'', ''system'') AND (public.app_current_tenant_id() IS NULL OR user_id = public.app_current_tenant_id()))',
    t, t
  );

  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated, service_role, framora_runner', t);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO framora_api', t);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO framora_worker', t);
END $$;

INSERT INTO schema_migrations (version, applied_at)
VALUES ('029', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;
