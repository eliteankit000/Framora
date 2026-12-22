-- FRAMORA Schema Migration 027: Unified Production Mode Defaults & Persisted Mode Announcements
BEGIN;

DO $$
DECLARE
  c_name TEXT;
BEGIN
  FOR c_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.conversation_messages'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.conversation_messages DROP CONSTRAINT IF EXISTS %I', c_name);
  END LOOP;
END $$;

ALTER TABLE public.conversation_messages
  ADD CONSTRAINT conversation_messages_role_check
  CHECK (role IN ('user', 'assistant', 'system'));

UPDATE public.conversations
  SET active_composer_mode = 'create'
  WHERE active_composer_mode IS NULL OR active_composer_mode = 'general';

ALTER TABLE public.conversations
  ALTER COLUMN active_composer_mode SET DEFAULT 'create';

COMMIT;
