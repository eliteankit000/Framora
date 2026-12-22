-- FRAMORA Schema Migration 026: Persisted Target Video Duration on Projects & Conversations
BEGIN;

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS target_duration_sec INTEGER NOT NULL DEFAULT 30
    CHECK (target_duration_sec >= 10 AND target_duration_sec <= 600);

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS target_duration_sec INTEGER
    CHECK (target_duration_sec IS NULL OR (target_duration_sec >= 10 AND target_duration_sec <= 600));

COMMIT;
