-- ============================================================
-- 065_property_media_location.sql
--
-- Additive Real Estate media & map location columns on `public.catalog`.
--
-- Adds (all nullable for full backward compatibility):
--   - video_url TEXT
--   - google_maps_url TEXT
--   - location_lat DOUBLE PRECISION (checked -90..90)
--   - location_lng DOUBLE PRECISION (checked -180..180)
--
-- Idempotent — safe to run multiple times in Supabase SQL Editor.
-- ============================================================

ALTER TABLE public.catalog
  ADD COLUMN IF NOT EXISTS video_url TEXT,
  ADD COLUMN IF NOT EXISTS google_maps_url TEXT,
  ADD COLUMN IF NOT EXISTS location_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS location_lng DOUBLE PRECISION;

ALTER TABLE public.catalog
  DROP CONSTRAINT IF EXISTS catalog_location_lat_check;

ALTER TABLE public.catalog
  ADD CONSTRAINT catalog_location_lat_check
  CHECK (location_lat IS NULL OR (location_lat >= -90 AND location_lat <= 90));

ALTER TABLE public.catalog
  DROP CONSTRAINT IF EXISTS catalog_location_lng_check;

ALTER TABLE public.catalog
  ADD CONSTRAINT catalog_location_lng_check
  CHECK (location_lng IS NULL OR (location_lng >= -180 AND location_lng <= 180));
