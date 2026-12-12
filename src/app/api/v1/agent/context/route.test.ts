import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  state: {
    conversation: null as Record<string, unknown> | null,
    messagesDesc: [] as Array<Record<string, unknown>>,
    account: {
      service_pincodes: ['560001', '560038'],
      working_hours: {
        timezone: 'Asia/Kolkata',
        days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'],
        windows: ['10:00-12:00', '12:00-14:00'],
        max_jobs_per_window: 2,
      },
    } as Record<string, unknown>,
    catalog: [] as Array<Record<string, unknown>>,
    jobs: [] as Array<Record<string, unknown>>,
    selects: [] as Array<{ table: string; cols: string }>,
  },
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: h.requireApiKey,
}));

function makeSupabase() {
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {
        select: (cols = '*') => {
          h.state.selects.push({ table, cols });
          return chain;
        },
        eq: () => chain,
        neq: () => chain,
        gte: () => chain,
        lt: () => chain,
        order: () => chain,
        limit: () =>
          Promise.resolve({ data: h.state.messagesDesc, error: null }),
        maybeSingle: () =>
          Promise.resolve({ data: h.state.conversation, error: null }),
        single: () =>
          Promise.resolve({ data: h.state.account, error: null }),
        then: (resolve: (v: unknown) => unknown) => {
          if (table === 'catalog') {
            return resolve({ data: h.state.catalog, error: null });
          }
          if (table === 'service_jobs') {
            return resolve({ data: h.state.jobs, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
  };
}

import { GET } from './route';

const CONV_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.selects = [];
  h.state.conversation = {
    id: CONV_ID,
    contact_id: '22222222-2222-4222-8222-222222222222',
    ai_autoreply_disabled: false,
    ai_handoff_summary: null,
    last_inbound_at: new Date(Date.now() - 60_000).toISOString(),
    contact: {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Neha',
      phone: '+919900000010',
      email: 'neha@example.com',
      company: null,
      wa_username: null,
    },
  };
  h.state.messagesDesc = [
    {
      id: 'm2',
      message_id: 'wamid.2',
      sender_type: 'customer',
      content_type: 'text',
      content_text: 'AC not cooling',
      media_url: null,
      media_type: null,
      ai_dispatch_status: 'pending',
      created_at: '2026-12-08T10:01:00Z',
    },
    {
      id: 'm1',
      message_id: 'wamid.1',
      sender_type: 'bot',
      content_type: 'text',
      content_text: 'Hi! How can I help?',
      media_url: null,
      media_type: null,
      ai_dispatch_status: null,
      created_at: '2026-12-08T10:00:00Z',
    },
  ];
  h.state.catalog = [
    {
      id: 'cat-1',
      name: 'AC Jet Service',
      description: 'Foam jet clean',
      job_mode: 'dispatch',
      visiting_or_base_fee: 499,
      fee_waived_on_service: true,
      requires_bill_or_photo: false,
      repeat_cycle_days: 180,
    },
  ];
  h.state.jobs = [
    {
      window_start: '2026-12-09T04:30:00Z',
      window_end: '2026-12-09T06:30:00Z',
    },
    {
      window_start: '2026-12-09T04:30:00Z',
      window_end: '2026-12-09T06:30:00Z',
    },
  ];
  h.requireApiKey.mockResolvedValue({
    authType: 'api_key',
    accountId: 'acc-1',
    keyId: 'key-1',
    scopes: ['conversations:read'],
    createdBy: 'user-1',
    supabase: makeSupabase(),
  });
});

describe('GET /api/v1/agent/context', () => {
  it('returns 400 when conversation_id is missing and 404 when invalid or foreign', async () => {
    const missing = await GET(new Request('https://x.test/api/v1/agent/context'));
    expect(missing.status).toBe(400);

    const malformed = await GET(
      new Request('https://x.test/api/v1/agent/context?conversation_id=not-a-uuid'),
    );
    expect(malformed.status).toBe(404);

    h.state.conversation = null;
    const foreign = await GET(
      new Request(`https://x.test/api/v1/agent/context?conversation_id=${CONV_ID}`),
    );
    expect(foreign.status).toBe(404);
  });

  it('hydrates chronological messages, 24h status, account_config, catalog, and grouped booked_windows', async () => {
    const res = await GET(
      new Request(`https://x.test/api/v1/agent/context?conversation_id=${CONV_ID}`),
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.data.conversation).toMatchObject({
      id: CONV_ID,
      ai_autoreply_disabled: false,
      window_open_24h: true,
    });
    expect(body.data.contact).toMatchObject({
      name: 'Neha',
      phone: '+919900000010',
    });
    expect(body.data.messages.map((m: { id: string; direction: string }) => [m.id, m.direction])).toEqual([
      ['m1', 'outbound'],
      ['m2', 'inbound'],
    ]);
    expect(body.data.account_config.service_pincodes).toEqual(['560001', '560038']);
    expect(body.data.catalog).toHaveLength(1);
    expect(body.data.booked_windows).toEqual([
      {
        window_start: '2026-12-09T04:30:00Z',
        window_end: '2026-12-09T06:30:00Z',
        count: 2,
      },
    ]);

    const catalogSelect = h.state.selects.find((s) => s.table === 'catalog')?.cols ?? '';
    for (const col of [
      'bhk',
      'budget_inr',
      'locality',
      'listing_type',
      'property_type',
      'area_sqft',
      'thumbnail_url',
      'rera_id',
      'video_url',
      'google_maps_url',
      'location_lat',
      'location_lng',
    ]) {
      expect(catalogSelect).toContain(col);
    }
  });
});
