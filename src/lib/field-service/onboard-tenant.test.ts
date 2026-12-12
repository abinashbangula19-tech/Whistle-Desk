import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { hashApiKey, looksLikeApiKey } from '@/lib/api-keys/keys';
import {
  validateServicePincodes,
  validateWorkingHours,
} from '@/lib/field-service/schedule';
import {
  generateTenantApiKey,
  parseCliArgs,
  planCatalogUpsert,
  validateTenantConfig,
} from '../../../scripts/onboard-tenant';

function loadTemplate(name: string): unknown {
  const p = join(process.cwd(), 'scripts', 'templates', name);
  return JSON.parse(readFileSync(p, 'utf8'));
}

describe('onboard-tenant templates & helpers', () => {
  it('validates rourkela-ac-ro.json against both CLI and app field-service validators', () => {
    const raw = loadTemplate('rourkela-ac-ro.json');
    const parsed = validateTenantConfig(raw);

    expect(parsed.service_pincodes).toHaveLength(15);
    expect(parsed.service_pincodes[0]).toBe('769001');
    expect(parsed.service_pincodes[14]).toBe('769015');
    expect(parsed.working_hours.timezone).toBe('Asia/Kolkata');
    expect(parsed.working_hours.days).toEqual([
      'mon',
      'tue',
      'wed',
      'thu',
      'fri',
      'sat',
    ]);
    expect(parsed.working_hours.windows[0]).toBe('09:00-11:00');
    expect(parsed.working_hours.windows.at(-1)).toBe('18:00-20:00');
    expect(parsed.catalog.map((c) => c.name)).toEqual([
      'Split/Window AC General Service',
      'AC Gas Refill',
      'AC Installation',
      'RO Filter/Membrane Service',
      'RO Installation',
      'New Copper/Alkaline RO Unit Inquiry',
    ]);

    expect(validateServicePincodes(parsed.service_pincodes)).toEqual({
      ok: true,
      value: parsed.service_pincodes,
    });
    expect(validateWorkingHours(parsed.working_hours)).toEqual({
      ok: true,
      value: parsed.working_hours,
    });
  });

  it('validates real-estate-agency.json with all site_survey offerings', () => {
    const raw = loadTemplate('real-estate-agency.json');
    const parsed = validateTenantConfig(raw);

    expect(parsed.catalog.map((c) => c.name)).toEqual([
      '2BHK/3BHK Site Visit',
      'Rental Property Tour',
      'Commercial Space Inspection',
    ]);
    expect(parsed.catalog.every((c) => c.job_mode === 'site_survey')).toBe(true);
    expect(validateWorkingHours(parsed.working_hours).ok).toBe(true);
  });

  it('plans catalog upserts idempotently without creating duplicates on re-run', () => {
    const parsed = validateTenantConfig(loadTemplate('rourkela-ac-ro.json'));
    const existing = [
      { id: 'cat-1', name: 'split/window ac general service' },
      { id: 'cat-2', name: 'AC Gas Refill' },
    ];

    const plan = planCatalogUpsert(existing, parsed.catalog);
    expect(plan.toUpdate.map((u) => u.id)).toEqual(['cat-1', 'cat-2']);
    expect(plan.toInsert.map((i) => i.name)).toEqual([
      'AC Installation',
      'RO Filter/Membrane Service',
      'RO Installation',
      'New Copper/Alkaline RO Unit Inquiry',
    ]);

    const secondRunExisting = [
      ...existing,
      ...plan.toInsert.map((i, idx) => ({ id: `new-${idx}`, name: i.name })),
    ];
    const secondPlan = planCatalogUpsert(secondRunExisting, parsed.catalog);
    expect(secondPlan.toInsert).toEqual([]);
    expect(secondPlan.toUpdate).toHaveLength(parsed.catalog.length);
  });

  it('generates API keys compatible with src/lib/api-keys/keys.ts', () => {
    const key = generateTenantApiKey();
    expect(looksLikeApiKey(key.plaintext)).toBe(true);
    expect(key.hash).toBe(hashApiKey(key.plaintext));
    expect(key.prefix).toBe(key.plaintext.slice(0, 'wacrm_live_'.length + 8));
  });

  it('parses CLI flags and validates required arguments', () => {
    expect(parseCliArgs(['--help']).help).toBe(true);

    const parsed = parseCliArgs([
      '--account-id',
      '80e67342-2091-46f8-833d-a1ab67183953',
      '--config',
      'scripts/templates/rourkela-ac-ro.json',
      '--create-api-key',
      '--dry-run',
    ]);
    expect(parsed).toEqual({
      help: false,
      accountId: '80e67342-2091-46f8-833d-a1ab67183953',
      configPath: 'scripts/templates/rourkela-ac-ro.json',
      createApiKey: true,
      keyName: 'Whistle-Desk n8n Agent',
      dryRun: true,
    });

    expect(() => parseCliArgs(['--account-id', 'not-a-uuid'])).toThrow();
  });

  it('validates rourkela-real-estate-v2.json with 6 Real Estate properties and rejects invalid Real Estate fields', () => {
    const raw = loadTemplate('rourkela-real-estate-v2.json');
    const parsed = validateTenantConfig(raw);

    expect(parsed.vertical).toBe('real_estate_v2');
    expect(parsed.service_pincodes).toHaveLength(15);
    expect(parsed.catalog).toHaveLength(6);
    expect(parsed.catalog.every((c) => c.job_mode === 'site_survey')).toBe(true);
    expect(parsed.catalog.every((c) => c.visiting_or_base_fee === 0)).toBe(true);
    expect(parsed.catalog.some((c) => c.listing_type === 'buy')).toBe(true);
    expect(parsed.catalog.some((c) => c.listing_type === 'rent')).toBe(true);
    expect(parsed.catalog[0]).toMatchObject({
      bhk: '3BHK',
      budget_inr: 6850000,
      locality: 'Civil Township',
      listing_type: 'buy',
      property_type: 'apartment',
      area_sqft: 1540,
      rera_id: 'RP/27/2025/01142',
      video_url: 'https://sdppgmmutxqvmzekmgao.supabase.co/storage/v1/object/public/property-media/walkthroughs/rourkela-property-walkthrough.mp4',
      google_maps_url: 'https://maps.google.com/?q=22.2275,84.8202',
      location_lat: 22.2275,
      location_lng: 84.8202,
    });
    expect(parsed.catalog.every((c) => typeof c.location_lat === 'number' && typeof c.location_lng === 'number')).toBe(true);
    expect(parsed.catalog.every((c) => typeof c.google_maps_url === 'string' && c.google_maps_url.startsWith('https://'))).toBe(true);
    expect(parsed.catalog.every((c) => typeof c.video_url === 'string' && c.video_url.endsWith('.mp4'))).toBe(true);

    expect(validateServicePincodes(parsed.service_pincodes).ok).toBe(true);
    expect(validateWorkingHours(parsed.working_hours).ok).toBe(true);

    const plan = planCatalogUpsert([], parsed.catalog);
    expect(plan.toInsert).toHaveLength(6);
    expect(plan.toUpdate).toEqual([]);

    const badClone = structuredClone(raw) as {
      catalog: Array<Record<string, unknown>>;
    };
    badClone.catalog[0].budget_inr = -1;
    expect(() => validateTenantConfig(badClone)).toThrow(/budget_inr/);

    const badCoordClone = structuredClone(raw) as {
      catalog: Array<Record<string, unknown>>;
    };
    badCoordClone.catalog[0].location_lat = 95;
    expect(() => validateTenantConfig(badCoordClone)).toThrow(/location_lat/);

    const badVideoClone = structuredClone(raw) as {
      catalog: Array<Record<string, unknown>>;
    };
    badVideoClone.catalog[0].video_url = 'http://insecure.example/v.mp4';
    expect(() => validateTenantConfig(badVideoClone)).toThrow(/video_url/);
  });
});
