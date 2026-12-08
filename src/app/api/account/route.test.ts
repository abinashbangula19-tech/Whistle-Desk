import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  requireRole: vi.fn(),
  state: {
    accountData: {
      id: 'acc-1',
      name: 'Acme Cooling',
      service_pincodes: ['560001'],
      working_hours: {
        timezone: 'Asia/Kolkata',
        days: ['mon', 'tue'],
        windows: ['10:00-12:00'],
        max_jobs_per_window: 2,
      },
    } as Record<string, unknown>,
    updates: [] as Array<Record<string, unknown>>,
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
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (payload: Record<string, unknown>) => {
          h.state.updates.push(payload);
          return chain;
        },
        eq: () => chain,
        maybeSingle: () =>
          Promise.resolve({ data: h.state.accountData, error: null }),
        single: () =>
          Promise.resolve({
            data: { ...h.state.accountData, ...h.state.updates[0] },
            error: null,
          }),
      };
      return chain;
    },
  };
}

import { GET, PATCH } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.updates = [];
  const ctx = {
    supabase: makeSupabase(),
    userId: 'user-1',
    accountId: 'acc-1',
    role: 'admin',
    account: { id: 'acc-1', name: 'Acme Cooling' },
  };
  h.getCurrentAccount.mockResolvedValue(ctx);
  h.requireRole.mockResolvedValue(ctx);
});

describe('/api/account', () => {
  it('GET /api/account includes service_pincodes and working_hours', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.account).toMatchObject({
      id: 'acc-1',
      name: 'Acme Cooling',
      service_pincodes: ['560001'],
    });
    expect(body.account.working_hours.timezone).toBe('Asia/Kolkata');
  });

  it('PATCH /api/account updates service_pincodes + working_hours and preserves name validation', async () => {
    const badName = await PATCH(
      new Request('https://x.test/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '   ' }),
      }),
    );
    expect(badName.status).toBe(400);

    const badWh = await PATCH(
      new Request('https://x.test/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          working_hours: {
            timezone: 'Asia/Kolkata',
            days: ['mon'],
            windows: ['18:00-16:00'],
            max_jobs_per_window: 2,
          },
        }),
      }),
    );
    expect(badWh.status).toBe(400);

    const okRes = await PATCH(
      new Request('https://x.test/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_pincodes: [' 560001 ', '560038'],
          working_hours: {
            timezone: 'Asia/Kolkata',
            days: ['mon', 'tue', 'wed'],
            windows: ['10:00-12:00', '15:00-17:00'],
            max_jobs_per_window: 3,
          },
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(h.state.updates[0]).toEqual({
      service_pincodes: ['560001', '560038'],
      working_hours: {
        timezone: 'Asia/Kolkata',
        days: ['mon', 'tue', 'wed'],
        windows: ['10:00-12:00', '15:00-17:00'],
        max_jobs_per_window: 3,
      },
    });
  });
});
