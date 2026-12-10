import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  getCurrentAccount: vi.fn(),
  supabaseAdmin: vi.fn(),
  state: {
    jobsRows: [] as Array<Record<string, unknown>>,
    aiRepliesCount: 0,
    lifecycleCount: 0,
    escalationsCount: 0,
    jobsError: null as { message: string } | null,
    queries: [] as Array<{ table: string; eqs: Array<[string, unknown]> }>,
  },
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>(
    '@/lib/auth/account',
  );
  return {
    ...actual,
    getCurrentAccount: h.getCurrentAccount,
  };
});

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: h.supabaseAdmin,
}));

function makeAdminSupabase() {
  return {
    from(table: string) {
      const eqs: Array<[string, unknown]> = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return chain;
        },
        neq: () => chain,
        gte: () => chain,
        then: (resolve: (v: unknown) => unknown) => {
          h.state.queries.push({ table, eqs });
          if (table === 'service_jobs') {
            return resolve({
              data: h.state.jobsError ? null : h.state.jobsRows,
              error: h.state.jobsError,
            });
          }
          if (table === 'messages') {
            return resolve({
              count: h.state.aiRepliesCount,
              error: null,
            });
          }
          if (table === 'agent_lifecycle_events') {
            return resolve({
              count: h.state.lifecycleCount,
              error: null,
            });
          }
          if (table === 'conversations') {
            return resolve({
              count: h.state.escalationsCount,
              error: null,
            });
          }
          return resolve({ data: [], count: 0, error: null });
        },
      };
      return chain;
    },
  };
}

import { UnauthorizedError } from '@/lib/auth/account';
import { GET } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.jobsRows = [];
  h.state.aiRepliesCount = 0;
  h.state.lifecycleCount = 0;
  h.state.escalationsCount = 0;
  h.state.jobsError = null;
  h.state.queries = [];
  h.getCurrentAccount.mockResolvedValue({
    accountId: 'acc-1',
    userId: 'user-1',
    role: 'owner',
    supabase: {},
  });
  h.supabaseAdmin.mockReturnValue(makeAdminSupabase());
});

describe('GET /api/jobs/metrics', () => {
  it('aggregates 30-day auto-booked jobs + catalog ₹ value, AI replies, lifecycle nudges, and human escalations scoped to accountId', async () => {
    h.state.jobsRows = [
      { id: 'j1', catalog: { visiting_or_base_fee: 1000 } },
      { id: 'j2', catalog: [{ visiting_or_base_fee: 500 }] },
      { id: 'j3', catalog: null },
    ];
    h.state.aiRepliesCount = 42;
    h.state.lifecycleCount = 7;
    h.state.escalationsCount = 2;

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body).toEqual({
      window_days: 30,
      auto_booked_jobs: 3,
      auto_booked_value_inr: 1500,
      ai_replies_sent: 42,
      lifecycle_nudges_sent: 7,
      human_escalations: 2,
    });

    expect(h.state.queries).toHaveLength(4);
    expect(h.state.queries.find((q) => q.table === 'service_jobs')?.eqs).toContainEqual([
      'account_id',
      'acc-1',
    ]);
    expect(h.state.queries.find((q) => q.table === 'messages')?.eqs).toContainEqual([
      'conversation.account_id',
      'acc-1',
    ]);
    expect(
      h.state.queries.find((q) => q.table === 'agent_lifecycle_events')?.eqs,
    ).toContainEqual(['account_id', 'acc-1']);
    expect(h.state.queries.find((q) => q.table === 'conversations')?.eqs).toContainEqual([
      'account_id',
      'acc-1',
    ]);
  });

  it('returns 500 on query error and 401 when unauthenticated', async () => {
    h.state.jobsError = { message: 'db down' };
    const errRes = await GET();
    expect(errRes.status).toBe(500);

    h.getCurrentAccount.mockRejectedValueOnce(new UnauthorizedError());
    const unauthRes = await GET();
    expect(unauthRes.status).toBe(401);
  });
});
