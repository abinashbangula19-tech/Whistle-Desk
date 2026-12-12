-- ============================================================
-- 064_real_estate_columns.sql
--
-- Phase 1 — Additive Real Estate columns on `catalog` & `service_jobs`.
--
-- Adds (all nullable for full backward compatibility):
--   A. public.catalog:
--      bhk, budget_inr, locality, listing_type, property_type,
--      area_sqft, thumbnail_url, rera_id + filtered lookup index
--   B. public.service_jobs:
--      visit_status, lead_temperature + lead-temperature index
--
-- Idempotent — safe to run multiple times in Supabase SQL Editor.
-- ============================================================

-- ============================================================
-- A. CATALOG — Real Estate property attributes
-- ============================================================
ALTER TABLE public.catalog
  ADD COLUMN IF NOT EXISTS bhk TEXT,
  ADD COLUMN IF NOT EXISTS budget_inr BIGINT,
  ADD COLUMN IF NOT EXISTS locality TEXT,
  ADD COLUMN IF NOT EXISTS listing_type TEXT,
  ADD COLUMN IF NOT EXISTS property_type TEXT,
  ADD COLUMN IF NOT EXISTS area_sqft INTEGER,
  ADD COLUMN IF NOT EXISTS thumbnail_url TEXT,
  ADD COLUMN IF NOT EXISTS rera_id TEXT;

ALTER TABLE public.catalog
  DROP CONSTRAINT IF EXISTS catalog_budget_inr_check;

ALTER TABLE public.catalog
  ADD CONSTRAINT catalog_budget_inr_check
  CHECK (budget_inr IS NULL OR budget_inr >= 0);

ALTER TABLE public.catalog
  DROP CONSTRAINT IF EXISTS catalog_listing_type_check;

ALTER TABLE public.catalog
  ADD CONSTRAINT catalog_listing_type_check
  CHECK (listing_type IS NULL OR listing_type IN ('buy', 'rent'));

ALTER TABLE public.catalog
  DROP CONSTRAINT IF EXISTS catalog_property_type_check;

ALTER TABLE public.catalog
  ADD CONSTRAINT catalog_property_type_check
  CHECK (
    property_type IS NULL
    OR property_type IN (
      'apartment',
      'villa',
      'plot',
      'commercial',
      'independent_house',
      'penthouse'
    )
  );

ALTER TABLE public.catalog
  DROP CONSTRAINT IF EXISTS catalog_area_sqft_check;

ALTER TABLE public.catalog
  ADD CONSTRAINT catalog_area_sqft_check
  CHECK (area_sqft IS NULL OR area_sqft > 0);

CREATE INDEX IF NOT EXISTS idx_catalog_re_filters
  ON public.catalog (account_id, listing_type, locality, budget_inr)
  WHERE is_active = true AND listing_type IS NOT NULL;

-- ============================================================
-- B. SERVICE_JOBS — Site-visit status & lead temperature
-- ============================================================
ALTER TABLE public.service_jobs
  ADD COLUMN IF NOT EXISTS visit_status TEXT,
  ADD COLUMN IF NOT EXISTS lead_temperature TEXT;

ALTER TABLE public.service_jobs
  DROP CONSTRAINT IF EXISTS service_jobs_visit_status_check;

ALTER TABLE public.service_jobs
  ADD CONSTRAINT service_jobs_visit_status_check
  CHECK (
    visit_status IS NULL
    OR visit_status IN (
      'scheduled',
      'confirmed',
      'visited',
      'no_show',
      'rescheduled',
      'shortlisted',
      'offer_made',
      'cancelled'
    )
  );

ALTER TABLE public.service_jobs
  DROP CONSTRAINT IF EXISTS service_jobs_lead_temperature_check;

ALTER TABLE public.service_jobs
  ADD CONSTRAINT service_jobs_lead_temperature_check
  CHECK (
    lead_temperature IS NULL
    OR lead_temperature IN ('hot', 'warm', 'cold')
  );

CREATE INDEX IF NOT EXISTS idx_service_jobs_account_lead_temp
  ON public.service_jobs (account_id, lead_temperature)
  WHERE lead_temperature IS NOT NULL;
