import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  requireRole: vi.fn(),
  state: {
    items: [] as Array<Record<string, unknown>>,
    singleItem: null as Record<string, unknown> | null,
    deletedId: null as string | null,
    inserts: [] as Array<Record<string, unknown>>,
    updates: [] as Array<{ payload: Record<string, unknown>; eqs: Array<[string, unknown]> }>,
  },
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>(
    '@/lib/auth/account',
  );
  return {
    ...actual,
    getCurrentAccount: h.getCurrentAccount,
    requireRole: h.requireRole,
  };
});

function makeSupabase() {
  return {
    from() {
      let mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
      let payload: Record<string, unknown> = {};
      const eqs: Array<[string, unknown]> = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        insert: (p: Record<string, unknown>) => {
          mode = 'insert';
          payload = p;
          h.state.inserts.push(p);
          return chain;
        },
        update: (p: Record<string, unknown>) => {
          mode = 'update';
          payload = p;
          return chain;
        },
        delete: () => {
          mode = 'delete';
          return chain;
        },
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return chain;
        },
        order: () => Promise.resolve({ data: h.state.items, error: null }),
        single: () => Promise.resolve({ data: h.state.singleItem, error: null }),
        maybeSingle: () => {
          if (mode === 'update') {
            h.state.updates.push({ payload, eqs });
            return Promise.resolve({ data: h.state.singleItem, error: null });
          }
          if (mode === 'delete') {
            return Promise.resolve({
              data: h.state.deletedId ? { id: h.state.deletedId } : null,
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
      };
      return chain;
    },
  };
}

import { GET, POST } from './route';
import { DELETE, PATCH } from './[id]/route';

const CAT_ID = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.items = [{ id: CAT_ID, name: 'AC Service', job_mode: 'dispatch' }];
  h.state.singleItem = {
    id: CAT_ID,
    account_id: 'acc-1',
    name: 'AC Service',
    job_mode: 'dispatch',
    visiting_or_base_fee: 499,
    fee_waived_on_service: true,
    requires_bill_or_photo: false,
    repeat_cycle_days: 180,
    is_active: true,
  };
  h.state.deletedId = CAT_ID;
  h.state.inserts = [];
  h.state.updates = [];
  const ctx = {
    supabase: makeSupabase(),
    userId: 'user-1',
    accountId: 'acc-1',
    role: 'admin',
    account: { id: 'acc-1', name: 'Acme' },
  };
  h.getCurrentAccount.mockResolvedValue(ctx);
  h.requireRole.mockResolvedValue(ctx);
});

describe('/api/catalog and /api/catalog/[id]', () => {
  it('GET /api/catalog lists items for current account', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: h.state.items });
  });

  it('POST /api/catalog validates inputs and creates item for admin+', async () => {
    const bad = await POST(
      new Request('https://x.test/api/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'AC Service', visiting_or_base_fee: -10 }),
      }),
    );
    expect(bad.status).toBe(400);

    const res = await POST(
      new Request('https://x.test/api/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'AC Service',
          job_mode: 'dispatch',
          visiting_or_base_fee: 499,
          fee_waived_on_service: true,
          repeat_cycle_days: 180,
        }),
      }),
    );
    expect(res.status).toBe(201);
    expect(h.requireRole).toHaveBeenCalledWith('admin');
    expect(h.state.inserts[0]).toMatchObject({
      account_id: 'acc-1',
      name: 'AC Service',
      visiting_or_base_fee: 499,
      fee_waived_on_service: true,
      repeat_cycle_days: 180,
    });
  });

  it('PATCH and DELETE /api/catalog/[id] enforce account scoping and UUID validation', async () => {
    const patchRes = await PATCH(
      new Request(`https://x.test/api/catalog/${CAT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: false }),
      }),
      { params: Promise.resolve({ id: CAT_ID }) },
    );
    expect(patchRes.status).toBe(200);
    expect(h.state.updates[0]).toEqual({
      payload: { is_active: false },
      eqs: [
        ['id', CAT_ID],
        ['account_id', 'acc-1'],
      ],
    });

    const delBad = await DELETE(
      new Request('https://x.test/api/catalog/bad-id', { method: 'DELETE' }),
      { params: Promise.resolve({ id: 'bad-id' }) },
    );
    expect(delBad.status).toBe(404);

    const delOk = await DELETE(
      new Request(`https://x.test/api/catalog/${CAT_ID}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: CAT_ID }) },
    );
    expect(delOk.status).toBe(200);
    expect(await delOk.json()).toEqual({ deleted: true, id: CAT_ID });
  });

  it('POST and PATCH /api/catalog validate and persist Real Estate property fields', async () => {
    const badBudget = await POST(
      new Request('https://x.test/api/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Kalinga 3BHK',
          job_mode: 'site_survey',
          budget_inr: -500,
        }),
      }),
    );
    expect(badBudget.status).toBe(400);

    const badThumb = await POST(
      new Request('https://x.test/api/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Kalinga 3BHK',
          job_mode: 'site_survey',
          thumbnail_url: 'http://insecure.test/house.jpg',
        }),
      }),
    );
    expect(badThumb.status).toBe(400);

    const createRes = await POST(
      new Request('https://x.test/api/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Kalinga Enclave 3BHK',
          job_mode: 'site_survey',
          visiting_or_base_fee: 0,
          bhk: '3BHK',
          budget_inr: 6850000,
          locality: 'Civil Township',
          listing_type: 'buy',
          property_type: 'apartment',
          area_sqft: 1540,
          thumbnail_url: 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00',
          rera_id: 'RP/27/2025/01142',
          video_url: 'https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
          google_maps_url: 'https://maps.google.com/?q=22.2275,84.8202',
          location_lat: 22.2275,
          location_lng: 84.8202,
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    expect(h.state.inserts[0]).toMatchObject({
      account_id: 'acc-1',
      name: 'Kalinga Enclave 3BHK',
      job_mode: 'site_survey',
      visiting_or_base_fee: 0,
      bhk: '3BHK',
      budget_inr: 6850000,
      locality: 'Civil Township',
      listing_type: 'buy',
      property_type: 'apartment',
      area_sqft: 1540,
      thumbnail_url: 'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00',
      rera_id: 'RP/27/2025/01142',
      video_url: 'https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
      google_maps_url: 'https://maps.google.com/?q=22.2275,84.8202',
      location_lat: 22.2275,
      location_lng: 84.8202,
    });

    const patchBadLat = await PATCH(
      new Request(`https://x.test/api/catalog/${CAT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_lat: 120 }),
      }),
      { params: Promise.resolve({ id: CAT_ID }) },
    );
    expect(patchBadLat.status).toBe(400);

    const patchBadType = await PATCH(
      new Request(`https://x.test/api/catalog/${CAT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ property_type: 'castle' }),
      }),
      { params: Promise.resolve({ id: CAT_ID }) },
    );
    expect(patchBadType.status).toBe(400);

    const patchOk = await PATCH(
      new Request(`https://x.test/api/catalog/${CAT_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ budget_inr: 7100000, listing_type: 'buy' }),
      }),
      { params: Promise.resolve({ id: CAT_ID }) },
    );
    expect(patchOk.status).toBe(200);
    expect(h.state.updates[0]).toEqual({
      payload: { budget_inr: 7100000, listing_type: 'buy' },
      eqs: [
        ['id', CAT_ID],
        ['account_id', 'acc-1'],
      ],
    });
  });
});
