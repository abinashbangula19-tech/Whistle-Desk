-- ============================================================
-- 061_field_service_and_outbox.sql
--
-- Phase 1B — Field-Service & Outbox Database Schema.
--
-- Adds:
--   A. accounts.service_pincodes + accounts.working_hours
--   B. messages.ai_dispatch_status + pending outbox partial index
--   C. catalog table (AC/RO services & solar site-survey rules)
--   D. service_jobs table (2-hour arrival windows & field visits)
--   E. redeem_invitation() updated to check catalog & service_jobs
--
-- Idempotent — safe to run multiple times in Supabase SQL Editor.
-- ============================================================

-- ============================================================
-- A. ACCOUNTS — serviceability & arrival-window capacity
-- ============================================================
ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS service_pincodes TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS working_hours JSONB;

COMMENT ON COLUMN accounts.service_pincodes IS
  'Allow-listed postal/PIN codes serviceable by this account for field dispatch and site surveys.';

COMMENT ON COLUMN accounts.working_hours IS
  'Expected JSON shape: {"timezone":"Asia/Kolkata","days":["mon","tue","wed","thu","fri","sat"],"windows":["10:00-12:00","12:00-14:00","15:00-17:00","17:00-19:00"],"max_jobs_per_window":2}';

-- ============================================================
-- B. MESSAGES — outbox tracking for zero-drop n8n dispatch
-- ============================================================
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS ai_dispatch_status TEXT DEFAULT NULL;

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS messages_ai_dispatch_status_check;

ALTER TABLE messages
  ADD CONSTRAINT messages_ai_dispatch_status_check
  CHECK (ai_dispatch_status IN ('pending', 'processing', 'done', 'skipped'));

CREATE INDEX IF NOT EXISTS idx_messages_ai_dispatch_pending
  ON messages (created_at)
  WHERE ai_dispatch_status = 'pending';

-- ============================================================
-- C. CATALOG — AC/RO services & solar site-survey rules
-- ============================================================
CREATE TABLE IF NOT EXISTS catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  job_mode TEXT NOT NULL DEFAULT 'dispatch' CHECK (job_mode IN ('dispatch', 'site_survey')),
  visiting_or_base_fee INTEGER NOT NULL DEFAULT 0 CHECK (visiting_or_base_fee >= 0),
  fee_waived_on_service BOOLEAN NOT NULL DEFAULT false,
  requires_bill_or_photo BOOLEAN NOT NULL DEFAULT false,
  repeat_cycle_days INTEGER CHECK (repeat_cycle_days IS NULL OR repeat_cycle_days > 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_catalog_account_active
  ON catalog (account_id, is_active);

DROP TRIGGER IF EXISTS set_updated_at ON catalog;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON catalog
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE catalog ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS catalog_select ON catalog;
DROP POLICY IF EXISTS catalog_insert ON catalog;
DROP POLICY IF EXISTS catalog_update ON catalog;
DROP POLICY IF EXISTS catalog_delete ON catalog;

CREATE POLICY catalog_select ON catalog
  FOR SELECT USING (is_account_member(account_id));

CREATE POLICY catalog_insert ON catalog
  FOR INSERT WITH CHECK (is_account_member(account_id, 'admin'));

CREATE POLICY catalog_update ON catalog
  FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

CREATE POLICY catalog_delete ON catalog
  FOR DELETE USING (is_account_member(account_id, 'admin'));

-- ============================================================
-- D. SERVICE_JOBS — 2-hour arrival windows & field visits
-- ============================================================
CREATE TABLE IF NOT EXISTS service_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  catalog_id UUID REFERENCES catalog(id) ON DELETE SET NULL,
  job_mode TEXT NOT NULL DEFAULT 'dispatch' CHECK (job_mode IN ('dispatch', 'site_survey')),
  window_start TIMESTAMPTZ NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  assigned_tech_name TEXT,
  address_text TEXT,
  pincode TEXT,
  location_lat DOUBLE PRECISION,
  location_lng DOUBLE PRECISION,
  equipment_summary TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'en_route', 'completed', 'cancelled')),
  source TEXT NOT NULL DEFAULT 'whatsapp_ai' CHECK (source IN ('whatsapp_ai', 'manual')),
  reminder_sent BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT service_jobs_window_order CHECK (window_end > window_start)
);

CREATE INDEX IF NOT EXISTS idx_service_jobs_account_window
  ON service_jobs (account_id, window_start, status);

CREATE INDEX IF NOT EXISTS idx_service_jobs_reminders
  ON service_jobs (window_start)
  WHERE reminder_sent = false AND status = 'scheduled';

CREATE INDEX IF NOT EXISTS idx_service_jobs_conversation
  ON service_jobs (conversation_id);

DROP TRIGGER IF EXISTS set_updated_at ON service_jobs;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON service_jobs
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

ALTER TABLE service_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS service_jobs_select ON service_jobs;
DROP POLICY IF EXISTS service_jobs_insert ON service_jobs;
DROP POLICY IF EXISTS service_jobs_update ON service_jobs;
DROP POLICY IF EXISTS service_jobs_delete ON service_jobs;

CREATE POLICY service_jobs_select ON service_jobs
  FOR SELECT USING (is_account_member(account_id));

CREATE POLICY service_jobs_insert ON service_jobs
  FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));

CREATE POLICY service_jobs_update ON service_jobs
  FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));

CREATE POLICY service_jobs_delete ON service_jobs
  FOR DELETE USING (is_account_member(account_id, 'agent'));

-- ============================================================
-- E. REDEEM_INVITATION — guard catalog & service_jobs against
--    cascade deletion when a solo user redeems an invitation
-- ============================================================
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM catalog WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM service_jobs WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
