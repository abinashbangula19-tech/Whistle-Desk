-- ============================================================
-- 062_atomic_service_job_rpc.sql
--
-- Phase 2A — Atomic slot-locked service job creation RPC.
--
-- Defines public.create_service_job_atomic(...) which:
--   1. Validates window bounds & enum inputs
--   2. Acquires a transaction-scoped advisory lock per (account, UTC minute)
--   3. Verifies contact, catalog, and conversation ownership
--   4. Enforces conversations.ai_autoreply_disabled = false when p_require_ai_active
--   5. Checks accounts.service_pincodes & working_hours->>'max_jobs_per_window'
--   6. Counts overlapping non-cancelled jobs and rejects with SLOT_FULL if full
--   7. Inserts into public.service_jobs and returns {"ok": true, "job": ...}
--
-- Hardened with SECURITY DEFINER SET search_path = '' and locked down
-- exclusively to service_role.
-- Idempotent — safe to run multiple times in Supabase SQL Editor.
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_service_job_atomic(
  p_account_id UUID,
  p_contact_id UUID,
  p_conversation_id UUID,
  p_catalog_id UUID,
  p_job_mode TEXT,
  p_window_start TIMESTAMPTZ,
  p_window_end TIMESTAMPTZ,
  p_address_text TEXT,
  p_pincode TEXT,
  p_location_lat DOUBLE PRECISION DEFAULT NULL,
  p_location_lng DOUBLE PRECISION DEFAULT NULL,
  p_equipment_summary TEXT DEFAULT NULL,
  p_source TEXT DEFAULT 'whatsapp_ai',
  p_notes TEXT DEFAULT NULL,
  p_require_ai_active BOOLEAN DEFAULT true
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ai_disabled BOOLEAN := false;
  v_service_pincodes TEXT[];
  v_working_hours JSONB;
  v_raw_max TEXT;
  v_max_jobs INTEGER := 1;
  v_active_count INTEGER := 0;
  v_inserted public.service_jobs%ROWTYPE;
BEGIN
  -- 1. Validate time window and discrete inputs before acquiring locks.
  IF p_window_start IS NULL OR p_window_end IS NULL OR p_window_end <= p_window_start THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_WINDOW');
  END IF;

  IF p_job_mode IS NULL OR p_job_mode NOT IN ('dispatch', 'site_survey') THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
  END IF;

  IF p_source IS NULL OR p_source NOT IN ('whatsapp_ai', 'manual') THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'INVALID_INPUT');
  END IF;

  IF p_account_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'ACCOUNT_NOT_FOUND');
  END IF;

  -- 2. Acquire transaction-scoped advisory lock per (account_id, window_start UTC minute).
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      p_account_id::text || ':' || pg_catalog.to_char(p_window_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI'),
      0
    )
  );

  -- 3. Verify account-scoped foreign keys.
  IF p_contact_id IS NOT NULL THEN
    PERFORM 1
    FROM public.contacts
    WHERE id = p_contact_id
      AND account_id = p_account_id;
    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'CONTACT_NOT_FOUND');
    END IF;
  END IF;

  IF p_catalog_id IS NOT NULL THEN
    PERFORM 1
    FROM public.catalog
    WHERE id = p_catalog_id
      AND account_id = p_account_id
      AND is_active = true;
    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'CATALOG_NOT_FOUND');
    END IF;
  END IF;

  IF p_conversation_id IS NOT NULL THEN
    SELECT ai_autoreply_disabled
    INTO v_ai_disabled
    FROM public.conversations
    WHERE id = p_conversation_id
      AND account_id = p_account_id;
    IF NOT FOUND THEN
      RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'CONVERSATION_NOT_FOUND');
    END IF;
  END IF;

  -- 4. Enforce AI active flag when requested.
  IF p_require_ai_active IS TRUE AND p_conversation_id IS NOT NULL AND v_ai_disabled IS TRUE THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'AI_PAUSED');
  END IF;

  -- 5. Load serviceability & capacity rules from public.accounts.
  SELECT working_hours, service_pincodes
  INTO v_working_hours, v_service_pincodes
  FROM public.accounts
  WHERE id = p_account_id;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'ACCOUNT_NOT_FOUND');
  END IF;

  IF pg_catalog.coalesce(pg_catalog.array_length(v_service_pincodes, 1), 0) > 0
     AND (p_pincode IS NULL OR NOT (p_pincode = ANY(v_service_pincodes))) THEN
    RETURN pg_catalog.jsonb_build_object('ok', false, 'code', 'OUT_OF_SERVICE_AREA');
  END IF;

  v_raw_max := v_working_hours->>'max_jobs_per_window';
  IF v_raw_max IS NOT NULL AND v_raw_max ~ '^[0-9]+$' THEN
    v_max_jobs := pg_catalog.greatest(1, v_raw_max::integer);
  ELSE
    v_max_jobs := 1;
  END IF;

  -- 6. Count active non-cancelled overlapping jobs for this account.
  SELECT pg_catalog.count(*)::integer
  INTO v_active_count
  FROM public.service_jobs
  WHERE account_id = p_account_id
    AND status <> 'cancelled'
    AND window_start < p_window_end
    AND window_end > p_window_start;

  IF v_active_count >= v_max_jobs THEN
    RETURN pg_catalog.jsonb_build_object(
      'ok', false,
      'code', 'SLOT_FULL',
      'active_count', v_active_count,
      'max_jobs_per_window', v_max_jobs
    );
  END IF;

  -- 7. Insert the scheduled service job and return it.
  INSERT INTO public.service_jobs (
    account_id,
    contact_id,
    conversation_id,
    catalog_id,
    job_mode,
    window_start,
    window_end,
    address_text,
    pincode,
    location_lat,
    location_lng,
    equipment_summary,
    status,
    source,
    notes
  ) VALUES (
    p_account_id,
    p_contact_id,
    p_conversation_id,
    p_catalog_id,
    p_job_mode,
    p_window_start,
    p_window_end,
    p_address_text,
    p_pincode,
    p_location_lat,
    p_location_lng,
    p_equipment_summary,
    'scheduled',
    p_source,
    p_notes
  )
  RETURNING * INTO v_inserted;

  RETURN pg_catalog.jsonb_build_object(
    'ok', true,
    'job', pg_catalog.row_to_json(v_inserted)
  );
END;
$$;

ALTER FUNCTION public.create_service_job_atomic(
  UUID, UUID, UUID, UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ,
  TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, TEXT, BOOLEAN
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.create_service_job_atomic(
  UUID, UUID, UUID, UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ,
  TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_service_job_atomic(
  UUID, UUID, UUID, UUID, TEXT, TIMESTAMPTZ, TIMESTAMPTZ,
  TEXT, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, TEXT, BOOLEAN
) TO service_role;
