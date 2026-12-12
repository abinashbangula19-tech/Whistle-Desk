import type {
  LeadTemperature,
  ListingType,
  PropertyType,
  ServiceJobStatus,
  VisitStatus,
} from '@/types';

export const LISTING_TYPES = ['buy', 'rent'] as const satisfies readonly ListingType[];

export const PROPERTY_TYPES = [
  'apartment',
  'villa',
  'plot',
  'commercial',
  'independent_house',
  'penthouse',
] as const satisfies readonly PropertyType[];

export const VISIT_STATUSES = [
  'scheduled',
  'confirmed',
  'visited',
  'no_show',
  'rescheduled',
  'shortlisted',
  'offer_made',
  'cancelled',
] as const satisfies readonly VisitStatus[];

export const LEAD_TEMPERATURES = [
  'hot',
  'warm',
  'cold',
] as const satisfies readonly LeadTemperature[];

const LISTING_TYPE_SET = new Set<string>(LISTING_TYPES);
const PROPERTY_TYPE_SET = new Set<string>(PROPERTY_TYPES);
const VISIT_STATUS_SET = new Set<string>(VISIT_STATUSES);
const LEAD_TEMPERATURE_SET = new Set<string>(LEAD_TEMPERATURES);

const PG_INT4_MAX = 2_147_483_647;
const RELATIVE_PATH_RE = /^\/(?!\/)\S+$/;

/**
 * Projection used on `catalog:catalog(...)` joins inside `/api/jobs` and `/api/jobs/[id]`.
 */
export const CATALOG_PROPERTY_JOIN_SELECT =
  'id, name, bhk, budget_inr, locality, listing_type, property_type, area_sqft, thumbnail_url, rera_id';

/**
 * Map a granular Real Estate `visit_status` onto the coarse `service_jobs.status`
 * column so existing SQL partial indexes and lifecycle queries remain consistent.
 */
export function syncVisitStatusToJobStatus(
  visitStatus: VisitStatus,
): ServiceJobStatus {
  switch (visitStatus) {
    case 'scheduled':
    case 'confirmed':
    case 'rescheduled':
      return 'scheduled';
    case 'visited':
    case 'shortlisted':
    case 'offer_made':
      return 'completed';
    case 'cancelled':
    case 'no_show':
      return 'cancelled';
  }
}

/**
 * Allow strict `https:` URLs with no embedded whitespace.
 */
export function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Allow root-relative asset paths (`/properties/...`) or strict `https:` URLs.
 */
export function isValidThumbnailUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (RELATIVE_PATH_RE.test(trimmed)) return true;
  return isValidHttpsUrl(trimmed);
}

function parseOptionalNullableString(
  body: Record<string, unknown>,
  field: string,
): { ok: true; present: boolean; value?: string | null } | { ok: false; error: string } {
  if (!(field in body) || body[field] === undefined) {
    return { ok: true, present: false };
  }
  const raw = body[field];
  if (raw === null) {
    return { ok: true, present: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: `'${field}' must be a string or null` };
  }
  return { ok: true, present: true, value: raw.trim() || null };
}

/**
 * Validate and extract optional Real Estate columns for `public.catalog` writes.
 * Only keys explicitly present (and not `undefined`) are returned so legacy
 * callers keep exact minimal payloads.
 */
export function parseCatalogRealEstateFields(
  body: Record<string, unknown>,
): { ok: true; fields: Record<string, unknown> } | { ok: false; error: string } {
  const fields: Record<string, unknown> = {};

  for (const textField of ['bhk', 'locality', 'rera_id'] as const) {
    const res = parseOptionalNullableString(body, textField);
    if (!res.ok) return res;
    if (res.present) fields[textField] = res.value;
  }

  if ('budget_inr' in body && body.budget_inr !== undefined) {
    const v = body.budget_inr;
    if (v === null) {
      fields.budget_inr = null;
    } else if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
      return {
        ok: false,
        error: "'budget_inr' must be a non-negative integer or null",
      };
    } else {
      fields.budget_inr = v;
    }
  }

  if ('listing_type' in body && body.listing_type !== undefined) {
    const v = body.listing_type;
    if (v === null) {
      fields.listing_type = null;
    } else if (typeof v !== 'string' || !LISTING_TYPE_SET.has(v)) {
      return {
        ok: false,
        error: "'listing_type' must be 'buy', 'rent', or null",
      };
    } else {
      fields.listing_type = v;
    }
  }

  if ('property_type' in body && body.property_type !== undefined) {
    const v = body.property_type;
    if (v === null) {
      fields.property_type = null;
    } else if (typeof v !== 'string' || !PROPERTY_TYPE_SET.has(v)) {
      return {
        ok: false,
        error: `'property_type' must be one of: ${PROPERTY_TYPES.join(', ')}, or null`,
      };
    } else {
      fields.property_type = v;
    }
  }

  if ('area_sqft' in body && body.area_sqft !== undefined) {
    const v = body.area_sqft;
    if (v === null) {
      fields.area_sqft = null;
    } else if (
      typeof v !== 'number' ||
      !Number.isInteger(v) ||
      v <= 0 ||
      v > PG_INT4_MAX
    ) {
      return {
        ok: false,
        error: "'area_sqft' must be a positive integer or null",
      };
    } else {
      fields.area_sqft = v;
    }
  }

  if ('thumbnail_url' in body && body.thumbnail_url !== undefined) {
    const v = body.thumbnail_url;
    if (v === null) {
      fields.thumbnail_url = null;
    } else if (typeof v !== 'string') {
      return {
        ok: false,
        error: "'thumbnail_url' must be a string or null",
      };
    } else {
      const trimmed = v.trim();
      if (!trimmed) {
        fields.thumbnail_url = null;
      } else if (!isValidThumbnailUrl(trimmed)) {
        return {
          ok: false,
          error: "'thumbnail_url' must be an https:// URL or root-relative /path",
        };
      } else {
        fields.thumbnail_url = trimmed;
      }
    }
  }

  for (const httpsField of ['video_url', 'google_maps_url'] as const) {
    if (httpsField in body && body[httpsField] !== undefined) {
      const v = body[httpsField];
      if (v === null) {
        fields[httpsField] = null;
      } else if (typeof v !== 'string') {
        return {
          ok: false,
          error: `'${httpsField}' must be a string or null`,
        };
      } else {
        const trimmed = v.trim();
        if (!trimmed) {
          fields[httpsField] = null;
        } else if (!isValidHttpsUrl(trimmed)) {
          return {
            ok: false,
            error: `'${httpsField}' must be an https:// URL or null`,
          };
        } else {
          fields[httpsField] = trimmed;
        }
      }
    }
  }

  for (const [coordField, min, max] of [
    ['location_lat', -90, 90],
    ['location_lng', -180, 180],
  ] as const) {
    if (coordField in body && body[coordField] !== undefined) {
      const v = body[coordField];
      if (v === null) {
        fields[coordField] = null;
      } else if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
        return {
          ok: false,
          error: `'${coordField}' must be a number between ${min} and ${max}, or null`,
        };
      } else {
        fields[coordField] = v;
      }
    }
  }

  return { ok: true, fields };
}

export function parseOptionalVisitStatus(
  raw: unknown,
): { ok: true; value: VisitStatus | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== 'string' || !VISIT_STATUS_SET.has(raw)) {
    return {
      ok: false,
      error: `'visit_status' must be one of: ${VISIT_STATUSES.join(', ')}, or null`,
    };
  }
  return { ok: true, value: raw as VisitStatus };
}

export function parseOptionalLeadTemperature(
  raw: unknown,
): { ok: true; value: LeadTemperature | null } | { ok: false; error: string } {
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== 'string' || !LEAD_TEMPERATURE_SET.has(raw)) {
    return {
      ok: false,
      error: `'lead_temperature' must be one of: ${LEAD_TEMPERATURES.join(', ')}, or null`,
    };
  }
  return { ok: true, value: raw as LeadTemperature };
}
