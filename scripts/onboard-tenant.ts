import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';

export interface WorkingHoursConfig {
  timezone: string;
  days: string[];
  windows: string[];
  max_jobs_per_window: number;
}

export type ListingType = 'buy' | 'rent';
export type PropertyType =
  | 'apartment'
  | 'villa'
  | 'plot'
  | 'commercial'
  | 'independent_house'
  | 'penthouse';

export interface CatalogItemConfig {
  name: string;
  description: string | null;
  job_mode: 'dispatch' | 'site_survey';
  visiting_or_base_fee: number;
  fee_waived_on_service: boolean;
  requires_bill_or_photo: boolean;
  repeat_cycle_days: number | null;
  is_active: boolean;
  bhk?: string | null;
  budget_inr?: number | null;
  locality?: string | null;
  listing_type?: ListingType | null;
  property_type?: PropertyType | null;
  area_sqft?: number | null;
  thumbnail_url?: string | null;
  rera_id?: string | null;
  video_url?: string | null;
  google_maps_url?: string | null;
  location_lat?: number | null;
  location_lng?: number | null;
}

export interface TenantConfig {
  template_name: string | null;
  vertical: string | null;
  service_pincodes: string[];
  working_hours: WorkingHoursConfig;
  catalog: CatalogItemConfig[];
}

export interface CliOptions {
  help: boolean;
  accountId: string;
  configPath: string;
  createApiKey: boolean;
  keyName: string;
  dryRun: boolean;
}

export interface ExistingCatalogRow {
  id: string;
  name: string;
}

export interface CatalogUpsertPlan {
  toUpdate: Array<{ id: string; item: CatalogItemConfig }>;
  toInsert: CatalogItemConfig[];
}

export interface GeneratedTenantApiKey {
  plaintext: string;
  hash: string;
  prefix: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_DAYS = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']);
const WINDOW_RE = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
const VALID_LISTING_TYPES = new Set<string>(['buy', 'rent']);
const VALID_PROPERTY_TYPES = new Set<string>([
  'apartment',
  'villa',
  'plot',
  'commercial',
  'independent_house',
  'penthouse',
]);
const PG_INT4_MAX = 2_147_483_647;
const RELATIVE_THUMBNAIL_RE = /^\/(?!\/)\S+$/;
const REAL_ESTATE_CATALOG_KEYS = [
  'bhk',
  'budget_inr',
  'locality',
  'listing_type',
  'property_type',
  'area_sqft',
  'thumbnail_url',
  'rera_id',
] as const;
const MEDIA_LOCATION_CATALOG_KEYS = [
  'video_url',
  'google_maps_url',
  'location_lat',
  'location_lng',
] as const;

function isValidHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

function isValidThumbnailUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (RELATIVE_THUMBNAIL_RE.test(trimmed)) return true;
  return isValidHttpsUrl(trimmed);
}
const API_KEY_PREFIX = 'wacrm_live_';
const DISPLAY_BODY_CHARS = 8;
export const ONBOARDING_API_SCOPES = [
  'conversations:read',
  'messages:send',
] as const;

export const USAGE_TEXT = `Whistle-Desk Tenant Onboarding CLI

Usage:
  npx tsx scripts/onboard-tenant.ts --account-id <uuid> --config <path> [options]

Required:
  --account-id <uuid>   Target Whistle-Desk account UUID in Supabase
  --config <path>       Path to tenant JSON template (e.g. scripts/templates/rourkela-ac-ro.json)

Options:
  --create-api-key      Generate a fresh wacrm_live_... API key (conversations:read, messages:send)
  --key-name <label>    Label for generated API key (default: "Whistle-Desk n8n Agent")
  --dry-run             Validate config and print planned changes without writing to Supabase
  -h, --help            Show this help message

Examples:
  npx tsx scripts/onboard-tenant.ts --account-id 80e67342-2091-46f8-833d-a1ab67183953 --config scripts/templates/rourkela-ac-ro.json --create-api-key
  npx tsx scripts/onboard-tenant.ts --account-id 80e67342-2091-46f8-833d-a1ab67183953 --config scripts/templates/real-estate-agency.json --dry-run
`;

export function parseCliArgs(argv: string[]): CliOptions {
  let help = false;
  let accountId = '';
  let configPath = '';
  let createApiKey = false;
  let keyName = 'Whistle-Desk n8n Agent';
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--create-api-key') {
      createApiKey = true;
      continue;
    }
    if (arg === '--dry-run') {
      dryRun = true;
      continue;
    }
    if (arg === '--account-id' || arg.startsWith('--account-id=')) {
      const val = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (!val || val.startsWith('--')) {
        throw new Error('Missing value for --account-id');
      }
      accountId = val.trim();
      continue;
    }
    if (arg === '--config' || arg.startsWith('--config=')) {
      const val = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (!val || val.startsWith('--')) {
        throw new Error('Missing value for --config');
      }
      configPath = val.trim();
      continue;
    }
    if (arg === '--key-name' || arg.startsWith('--key-name=')) {
      const val = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (!val || val.startsWith('--')) {
        throw new Error('Missing value for --key-name');
      }
      keyName = val.trim();
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  if (!help) {
    if (!accountId) {
      throw new Error('Missing required flag: --account-id <uuid>');
    }
    if (!UUID_RE.test(accountId)) {
      throw new Error(`Invalid --account-id UUID: ${accountId}`);
    }
    if (!configPath) {
      throw new Error('Missing required flag: --config <path>');
    }
    if (!keyName) {
      throw new Error('--key-name must not be empty');
    }
  }

  return {
    help,
    accountId,
    configPath,
    createApiKey,
    keyName,
    dryRun,
  };
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function validateTenantConfig(raw: unknown): TenantConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Config root must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;

  if (!Array.isArray(obj.service_pincodes)) {
    throw new Error("'service_pincodes' must be an array of strings");
  }
  const servicePincodes: string[] = [];
  const seenPins = new Set<string>();
  for (const entry of obj.service_pincodes) {
    if (typeof entry !== 'string') {
      throw new Error("'service_pincodes' entries must be strings");
    }
    const pin = entry.trim();
    if (!pin || seenPins.has(pin)) continue;
    seenPins.add(pin);
    servicePincodes.push(pin);
  }

  const whRaw = obj.working_hours;
  if (!whRaw || typeof whRaw !== 'object' || Array.isArray(whRaw)) {
    throw new Error("'working_hours' must be an object");
  }
  const wh = whRaw as Record<string, unknown>;
  const timezone = typeof wh.timezone === 'string' ? wh.timezone.trim() : '';
  if (!timezone || !isValidTimeZone(timezone)) {
    throw new Error("'working_hours.timezone' must be a valid IANA timezone");
  }

  if (!Array.isArray(wh.days) || wh.days.length === 0) {
    throw new Error("'working_hours.days' must be a non-empty array");
  }
  const days: string[] = [];
  const seenDays = new Set<string>();
  for (const d of wh.days) {
    if (typeof d !== 'string' || !VALID_DAYS.has(d)) {
      throw new Error(
        "'working_hours.days' entries must be mon, tue, wed, thu, fri, sat, or sun",
      );
    }
    if (!seenDays.has(d)) {
      seenDays.add(d);
      days.push(d);
    }
  }

  if (!Array.isArray(wh.windows) || wh.windows.length === 0) {
    throw new Error("'working_hours.windows' must be a non-empty array");
  }
  const windows: string[] = [];
  const seenWindows = new Set<string>();
  for (const w of wh.windows) {
    if (typeof w !== 'string') {
      throw new Error("'working_hours.windows' entries must be strings");
    }
    const trimmed = w.trim();
    const m = WINDOW_RE.exec(trimmed);
    if (!m) {
      throw new Error(`Invalid arrival window "${w}"; expected HH:MM-HH:MM`);
    }
    const startMin = Number(m[1]) * 60 + Number(m[2]);
    const endMin = Number(m[3]) * 60 + Number(m[4]);
    if (endMin <= startMin) {
      throw new Error(`Arrival window "${w}" must have end > start`);
    }
    if (!seenWindows.has(trimmed)) {
      seenWindows.add(trimmed);
      windows.push(trimmed);
    }
  }

  const maxJobs = wh.max_jobs_per_window;
  if (typeof maxJobs !== 'number' || !Number.isInteger(maxJobs) || maxJobs < 1) {
    throw new Error("'working_hours.max_jobs_per_window' must be an integer >= 1");
  }

  if (!Array.isArray(obj.catalog) || obj.catalog.length === 0) {
    throw new Error("'catalog' must be a non-empty array");
  }
  const catalog: CatalogItemConfig[] = [];
  const seenCatalogNames = new Set<string>();
  for (let idx = 0; idx < obj.catalog.length; idx += 1) {
    const rawItem = obj.catalog[idx];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new Error(`catalog[${idx}] must be an object`);
    }
    const item = rawItem as Record<string, unknown>;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) {
      throw new Error(`catalog[${idx}].name must be a non-empty string`);
    }
    const nameKey = name.toLowerCase();
    if (seenCatalogNames.has(nameKey)) {
      throw new Error(`Duplicate catalog item name in config: "${name}"`);
    }
    seenCatalogNames.add(nameKey);

    let description: string | null = null;
    if (item.description !== undefined && item.description !== null) {
      if (typeof item.description !== 'string') {
        throw new Error(`catalog[${idx}].description must be a string or null`);
      }
      description = item.description.trim() || null;
    }

    const jobMode = item.job_mode ?? 'dispatch';
    if (jobMode !== 'dispatch' && jobMode !== 'site_survey') {
      throw new Error(
        `catalog[${idx}].job_mode must be 'dispatch' or 'site_survey'`,
      );
    }

    const fee = item.visiting_or_base_fee ?? 0;
    if (typeof fee !== 'number' || !Number.isInteger(fee) || fee < 0) {
      throw new Error(
        `catalog[${idx}].visiting_or_base_fee must be an integer >= 0`,
      );
    }

    const feeWaived = item.fee_waived_on_service ?? false;
    if (typeof feeWaived !== 'boolean') {
      throw new Error(
        `catalog[${idx}].fee_waived_on_service must be a boolean`,
      );
    }

    const requiresBill = item.requires_bill_or_photo ?? false;
    if (typeof requiresBill !== 'boolean') {
      throw new Error(
        `catalog[${idx}].requires_bill_or_photo must be a boolean`,
      );
    }

    let repeatCycleDays: number | null = null;
    if (
      item.repeat_cycle_days !== undefined &&
      item.repeat_cycle_days !== null
    ) {
      if (
        typeof item.repeat_cycle_days !== 'number' ||
        !Number.isInteger(item.repeat_cycle_days) ||
        item.repeat_cycle_days <= 0
      ) {
        throw new Error(
          `catalog[${idx}].repeat_cycle_days must be a positive integer or null`,
        );
      }
      repeatCycleDays = item.repeat_cycle_days;
    }

    const isActive = item.is_active ?? true;
    if (typeof isActive !== 'boolean') {
      throw new Error(`catalog[${idx}].is_active must be a boolean`);
    }

    const parsedItem: CatalogItemConfig = {
      name,
      description,
      job_mode: jobMode,
      visiting_or_base_fee: fee,
      fee_waived_on_service: feeWaived,
      requires_bill_or_photo: requiresBill,
      repeat_cycle_days: repeatCycleDays,
      is_active: isActive,
    };

    for (const textField of ['bhk', 'locality', 'rera_id'] as const) {
      if (textField in item && item[textField] !== undefined) {
        const val = item[textField];
        if (val === null) {
          parsedItem[textField] = null;
        } else if (typeof val !== 'string') {
          throw new Error(
            `catalog[${idx}].${textField} must be a string or null`,
          );
        } else {
          parsedItem[textField] = val.trim() || null;
        }
      }
    }

    if ('budget_inr' in item && item.budget_inr !== undefined) {
      const val = item.budget_inr;
      if (val === null) {
        parsedItem.budget_inr = null;
      } else if (
        typeof val !== 'number' ||
        !Number.isSafeInteger(val) ||
        val < 0
      ) {
        throw new Error(
          `catalog[${idx}].budget_inr must be a non-negative integer or null`,
        );
      } else {
        parsedItem.budget_inr = val;
      }
    }

    if ('listing_type' in item && item.listing_type !== undefined) {
      const val = item.listing_type;
      if (val === null) {
        parsedItem.listing_type = null;
      } else if (typeof val !== 'string' || !VALID_LISTING_TYPES.has(val)) {
        throw new Error(
          `catalog[${idx}].listing_type must be 'buy', 'rent', or null`,
        );
      } else {
        parsedItem.listing_type = val as ListingType;
      }
    }

    if ('property_type' in item && item.property_type !== undefined) {
      const val = item.property_type;
      if (val === null) {
        parsedItem.property_type = null;
      } else if (typeof val !== 'string' || !VALID_PROPERTY_TYPES.has(val)) {
        throw new Error(
          `catalog[${idx}].property_type must be one of apartment, villa, plot, commercial, independent_house, penthouse, or null`,
        );
      } else {
        parsedItem.property_type = val as PropertyType;
      }
    }

    if ('area_sqft' in item && item.area_sqft !== undefined) {
      const val = item.area_sqft;
      if (val === null) {
        parsedItem.area_sqft = null;
      } else if (
        typeof val !== 'number' ||
        !Number.isInteger(val) ||
        val <= 0 ||
        val > PG_INT4_MAX
      ) {
        throw new Error(
          `catalog[${idx}].area_sqft must be a positive integer or null`,
        );
      } else {
        parsedItem.area_sqft = val;
      }
    }

    if ('thumbnail_url' in item && item.thumbnail_url !== undefined) {
      const val = item.thumbnail_url;
      if (val === null) {
        parsedItem.thumbnail_url = null;
      } else if (typeof val !== 'string') {
        throw new Error(
          `catalog[${idx}].thumbnail_url must be a string or null`,
        );
      } else {
        const trimmed = val.trim();
        if (!trimmed) {
          parsedItem.thumbnail_url = null;
        } else if (!isValidThumbnailUrl(trimmed)) {
          throw new Error(
            `catalog[${idx}].thumbnail_url must be an https:// URL or root-relative /path`,
          );
        } else {
          parsedItem.thumbnail_url = trimmed;
        }
      }
    }

    for (const httpsField of ['video_url', 'google_maps_url'] as const) {
      if (httpsField in item && item[httpsField] !== undefined) {
        const val = item[httpsField];
        if (val === null) {
          parsedItem[httpsField] = null;
        } else if (typeof val !== 'string') {
          throw new Error(
            `catalog[${idx}].${httpsField} must be a string or null`,
          );
        } else {
          const trimmed = val.trim();
          if (!trimmed) {
            parsedItem[httpsField] = null;
          } else if (!isValidHttpsUrl(trimmed)) {
            throw new Error(
              `catalog[${idx}].${httpsField} must be an https:// URL or null`,
            );
          } else {
            parsedItem[httpsField] = trimmed;
          }
        }
      }
    }

    for (const [coordField, min, max] of [
      ['location_lat', -90, 90],
      ['location_lng', -180, 180],
    ] as const) {
      if (coordField in item && item[coordField] !== undefined) {
        const val = item[coordField];
        if (val === null) {
          parsedItem[coordField] = null;
        } else if (
          typeof val !== 'number' ||
          !Number.isFinite(val) ||
          val < min ||
          val > max
        ) {
          throw new Error(
            `catalog[${idx}].${coordField} must be a number between ${min} and ${max}, or null`,
          );
        } else {
          parsedItem[coordField] = val;
        }
      }
    }

    catalog.push(parsedItem);
  }

  return {
    template_name:
      typeof obj.template_name === 'string' && obj.template_name.trim()
        ? obj.template_name.trim()
        : null,
    vertical:
      typeof obj.vertical === 'string' && obj.vertical.trim()
        ? obj.vertical.trim()
        : null,
    service_pincodes: servicePincodes,
    working_hours: {
      timezone,
      days,
      windows,
      max_jobs_per_window: maxJobs,
    },
    catalog,
  };
}

export function generateTenantApiKey(): GeneratedTenantApiKey {
  const body = randomBytes(32).toString('base64url');
  const plaintext = `${API_KEY_PREFIX}${body}`;
  const hash = createHash('sha256').update(plaintext).digest('hex');
  return {
    plaintext,
    hash,
    prefix: `${API_KEY_PREFIX}${body.slice(0, DISPLAY_BODY_CHARS)}`,
  };
}

export function planCatalogUpsert(
  existingRows: readonly ExistingCatalogRow[],
  desiredItems: readonly CatalogItemConfig[],
): CatalogUpsertPlan {
  const existingByName = new Map<string, string>();
  for (const row of existingRows) {
    const key = row.name.trim().toLowerCase();
    if (!existingByName.has(key)) {
      existingByName.set(key, row.id);
    }
  }

  const toUpdate: Array<{ id: string; item: CatalogItemConfig }> = [];
  const toInsert: CatalogItemConfig[] = [];

  for (const item of desiredItems) {
    const existingId = existingByName.get(item.name.trim().toLowerCase());
    if (existingId) {
      toUpdate.push({ id: existingId, item });
    } else {
      toInsert.push(item);
    }
  }

  return { toUpdate, toInsert };
}

function loadEnvLocalIfMissing(): void {
  const envPath = resolve(process.cwd(), '.env.local');
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, 'utf8').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(USAGE_TEXT);
    return;
  }

  const resolvedConfigPath = resolve(process.cwd(), opts.configPath);
  if (!existsSync(resolvedConfigPath)) {
    throw new Error(`Config file not found: ${resolvedConfigPath}`);
  }
  const rawJson = JSON.parse(readFileSync(resolvedConfigPath, 'utf8')) as unknown;
  const config = validateTenantConfig(rawJson);

  loadEnvLocalIfMissing();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    if (opts.dryRun) {
      console.log('[dry-run] Config validated (Supabase env vars absent, skipping DB lookup):');
      console.log(
        JSON.stringify(
          {
            account_id: opts.accountId,
            template_name: config.template_name,
            pincodes_count: config.service_pincodes.length,
            working_hours: config.working_hours,
            catalog_items: config.catalog.map((c) => c.name),
            create_api_key: opts.createApiKey,
          },
          null,
          2,
        ),
      );
      return;
    }
    throw new Error(
      'NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in env or .env.local',
    );
  }

  const supabase = createClient(supabaseUrl, serviceKey);

  const { data: account, error: acctErr } = await supabase
    .from('accounts')
    .select('id, name, owner_user_id, service_pincodes, working_hours')
    .eq('id', opts.accountId)
    .maybeSingle();

  if (acctErr) {
    throw new Error(`Failed to fetch account ${opts.accountId}: ${acctErr.message}`);
  }
  if (!account) {
    throw new Error(`Target account not found: ${opts.accountId}`);
  }

  const existingPincodes = Array.isArray(account.service_pincodes)
    ? (account.service_pincodes as string[])
    : [];
  const mergedPincodes = [...new Set([...existingPincodes, ...config.service_pincodes])];

  const { data: existingCatalog, error: catFetchErr } = await supabase
    .from('catalog')
    .select('id, name')
    .eq('account_id', opts.accountId);

  if (catFetchErr) {
    throw new Error(`Failed to fetch existing catalog: ${catFetchErr.message}`);
  }

  const plan = planCatalogUpsert(
    (existingCatalog ?? []) as ExistingCatalogRow[],
    config.catalog,
  );

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dry_run: true,
          account_id: account.id,
          account_name: account.name,
          template_name: config.template_name,
          pincodes_total_after_merge: mergedPincodes.length,
          working_hours: config.working_hours,
          catalog_to_update: plan.toUpdate.map((u) => u.item.name),
          catalog_to_insert: plan.toInsert.map((i) => i.name),
          create_api_key: opts.createApiKey,
        },
        null,
        2,
      ),
    );
    return;
  }

  const { error: acctUpdateErr } = await supabase
    .from('accounts')
    .update({
      service_pincodes: mergedPincodes,
      working_hours: config.working_hours,
    })
    .eq('id', opts.accountId);

  if (acctUpdateErr) {
    throw new Error(`Failed to update account settings: ${acctUpdateErr.message}`);
  }

  const hasRealEstateFields = config.catalog.some((item) =>
    REAL_ESTATE_CATALOG_KEYS.some((key) => key in item),
  );
  const hasMediaLocationFields = config.catalog.some((item) =>
    MEDIA_LOCATION_CATALOG_KEYS.some((key) => key in item),
  );

  const toCatalogWriteFields = (item: CatalogItemConfig) => ({
    description: item.description,
    job_mode: item.job_mode,
    visiting_or_base_fee: item.visiting_or_base_fee,
    fee_waived_on_service: item.fee_waived_on_service,
    requires_bill_or_photo: item.requires_bill_or_photo,
    repeat_cycle_days: item.repeat_cycle_days,
    is_active: item.is_active,
    ...(hasRealEstateFields
      ? {
          bhk: item.bhk ?? null,
          budget_inr: item.budget_inr ?? null,
          locality: item.locality ?? null,
          listing_type: item.listing_type ?? null,
          property_type: item.property_type ?? null,
          area_sqft: item.area_sqft ?? null,
          thumbnail_url: item.thumbnail_url ?? null,
          rera_id: item.rera_id ?? null,
        }
      : {}),
    ...(hasMediaLocationFields
      ? {
          video_url: item.video_url ?? null,
          google_maps_url: item.google_maps_url ?? null,
          location_lat: item.location_lat ?? null,
          location_lng: item.location_lng ?? null,
        }
      : {}),
  });

  for (const entry of plan.toUpdate) {
    const { error: updErr } = await supabase
      .from('catalog')
      .update(toCatalogWriteFields(entry.item))
      .eq('id', entry.id)
      .eq('account_id', opts.accountId);

    if (updErr) {
      throw new Error(
        `Failed to update catalog item "${entry.item.name}": ${updErr.message}`,
      );
    }
  }

  if (plan.toInsert.length > 0) {
    const { error: insErr } = await supabase.from('catalog').insert(
      plan.toInsert.map((item) => ({
        account_id: opts.accountId,
        name: item.name,
        ...toCatalogWriteFields(item),
      })),
    );
    if (insErr) {
      throw new Error(`Failed to insert catalog items: ${insErr.message}`);
    }
  }

  console.log(
    `Onboarded account ${account.name} (${account.id}) using ${config.template_name ?? opts.configPath}`,
  );
  console.log(
    `  service_pincodes: ${mergedPincodes.length} total (${config.service_pincodes.length} from template)`,
  );
  console.log(
    `  working_hours:    ${config.working_hours.timezone} | ${config.working_hours.days.join(',')} | ${config.working_hours.windows.join(', ')} (max ${config.working_hours.max_jobs_per_window}/window)`,
  );
  console.log(
    `  catalog:          ${plan.toUpdate.length} updated, ${plan.toInsert.length} inserted`,
  );

  if (opts.createApiKey) {
    const generated = generateTenantApiKey();
    const { data: keyRow, error: keyErr } = await supabase
      .from('api_keys')
      .insert({
        account_id: opts.accountId,
        created_by: (account.owner_user_id as string | null) ?? null,
        name: opts.keyName,
        key_prefix: generated.prefix,
        key_hash: generated.hash,
        scopes: [...ONBOARDING_API_SCOPES],
      })
      .select('id, name, key_prefix, scopes')
      .single();

    if (keyErr || !keyRow) {
      throw new Error(`Failed to create API key: ${keyErr?.message ?? 'unknown error'}`);
    }

    console.log('');
    console.log('API Key created (shown ONCE — store this securely now):');
    console.log(`  id:     ${keyRow.id}`);
    console.log(`  name:   ${keyRow.name}`);
    console.log(`  scopes: ${(keyRow.scopes as string[]).join(', ')}`);
    console.log(`  header: Authorization: Bearer ${generated.plaintext}`);
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMainModule) {
  main().catch((err) => {
    console.error(
      '[onboard-tenant] Error:',
      err instanceof Error ? err.message : err,
    );
    process.exit(1);
  });
}
