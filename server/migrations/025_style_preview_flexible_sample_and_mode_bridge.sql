-- FRAMORA Schema Migration 025: Flexible 10-30s Multi-Aspect Style Sample Previews & Create/Edit Mode Intent
-- Extends reverse-engineering tables with:
--  * Relaxed re_style_previews aspect_ratio ('9:16', '16:9', '1:1', '4:5') and target_duration_sec (10..30)
--  * Stored output width/height on re_style_previews for true resolution traceability
--  * re_style_profiles.preferred_target_mode ('create' | 'edit') & visibility_intent ('private' | 'public_review')
--  * Updated verify_re_style_submission() accepting any passing 10-30s original-demo preview across supported aspect ratios

BEGIN;

-- 1. Drop legacy 9:16 / 10s check constraints on re_style_previews cleanly
DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.re_style_previews'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%aspect_ratio%'
        OR pg_get_constraintdef(oid) ILIKE '%target_duration_sec%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.re_style_previews DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;
END $$;

ALTER TABLE public.re_style_previews
  ADD COLUMN IF NOT EXISTS width INTEGER NOT NULL DEFAULT 720,
  ADD COLUMN IF NOT EXISTS height INTEGER NOT NULL DEFAULT 1280;

ALTER TABLE public.re_style_previews
  ADD CONSTRAINT re_style_previews_aspect_ratio_check
  CHECK (aspect_ratio IN ('9:16', '16:9', '1:1', '4:5'));

ALTER TABLE public.re_style_previews
  ADD CONSTRAINT re_style_previews_target_duration_sec_check
  CHECK (target_duration_sec >= 10 AND target_duration_sec <= 30);

-- 2. Track user's preferred downstream execution mode & visibility intent on style profiles
ALTER TABLE public.re_style_profiles
  ADD COLUMN IF NOT EXISTS preferred_target_mode TEXT
    CHECK (preferred_target_mode IS NULL OR preferred_target_mode IN ('create', 'edit')),
  ADD COLUMN IF NOT EXISTS visibility_intent TEXT NOT NULL DEFAULT 'private'
    CHECK (visibility_intent IN ('private', 'public_review'));

-- 3. Update B-01 submission verification RPC to accept any passing 10-30s original-demo QA preview
CREATE OR REPLACE FUNCTION verify_re_style_submission(
  p_style_id TEXT,
  p_submission_id TEXT,
  p_actor_id TEXT,
  p_actor_email TEXT DEFAULT 'admin@framora.internal'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_sub RECORD;
  v_prev RECORD;
BEGIN
  SELECT * INTO v_sub FROM re_style_submissions WHERE id = p_submission_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found: %', p_submission_id;
  END IF;
  IF v_sub.rights_attested IS NOT TRUE OR v_sub.original_demo_verified IS NOT TRUE THEN
    RAISE EXCEPTION 'Submission % missing rights attestation or original demo verification', p_submission_id;
  END IF;

  SELECT * INTO v_prev FROM re_style_previews WHERE id = v_sub.preview_id;
  IF NOT FOUND OR v_prev.qa_passed IS NOT TRUE
     OR v_prev.target_duration_sec < 10 OR v_prev.target_duration_sec > 30
     OR v_prev.aspect_ratio NOT IN ('9:16', '16:9', '1:1', '4:5') THEN
    RAISE EXCEPTION 'Submission % lacks a passing 10-30s original-demo QA preview', p_submission_id;
  END IF;

  UPDATE re_style_submissions
  SET status = 'verified',
      animation_style_id = p_style_id,
      reviewer_id = p_actor_id,
      reviewed_at = NOW(),
      updated_at = NOW()
  WHERE id = p_submission_id;

  UPDATE animation_styles
  SET status = 'VERIFIED',
      verified_at = NOW(),
      verified_package_hash = v_sub.style_profile_revision_id,
      verified_adapter_hash = v_sub.style_content_hash,
      source_re_submission_id = p_submission_id,
      style_origin = 'reverse_engineering',
      updated_at = NOW()
  WHERE id = p_style_id;

  INSERT INTO audit_logs (id, actor_id, actor_email, action, entity_type, entity_id, details, created_at)
  VALUES (
    'aud_' || substr(md5(random()::text || clock_timestamp()::text), 1, 24),
    p_actor_id,
    p_actor_email,
    're.style_verified_for_catalog',
    'style',
    p_style_id,
    jsonb_build_object('submission_id', p_submission_id, 'revision_id', v_sub.style_profile_revision_id, 'content_hash', v_sub.style_content_hash),
    NOW()
  );
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'framora_api') THEN
    GRANT EXECUTE ON FUNCTION verify_re_style_submission(TEXT, TEXT, TEXT, TEXT) TO framora_api;
  END IF;
END $$;

INSERT INTO schema_migrations (version, applied_at)
VALUES ('025_style_preview_flexible_sample_and_mode_bridge', NOW())
ON CONFLICT (version) DO NOTHING;

COMMIT;
