import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireRole: vi.fn(),
  state: {
    updatedRow: null as Record<string, unknown> | null,
    updates: [] as Array<{ payload: Record<string, unknown>; eqs: Array<[string, unknown]> }>,
  },
}));

vi.mock('@/lib/auth/account', async () => {
  const actual = await vi.importActual<typeof import('@/lib/auth/account')>(
    '@/lib/auth/account',
  );
  return {
    ...actual,
    requireRole: h.requireRole,
  };
});

function makeSupabase() {
  return {
    from() {
      const eqs: Array<[string, unknown]> = [];
      let payload: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {
        update: (p: Record<string, unknown>) => {
          payload = p;
          return chain;
        },
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return chain;
        },
        select: () => chain,
        maybeSingle: () => {
          h.state.updates.push({ payload, eqs });
          return Promise.resolve({ data: h.state.updatedRow, error: null });
        },
      };
      return chain;
    },
  };
}

import { PATCH } from './route';

const CONV_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.updates = [];
  h.state.updatedRow = {
    id: CONV_ID,
    ai_autoreply_disabled: true,
    ai_handoff_summary: 'Waiting on manual review',
  };
  h.requireRole.mockResolvedValue({
    supabase: makeSupabase(),
    userId: 'user-1',
    accountId: 'acc-1',
    role: 'agent',
    account: { id: 'acc-1', name: 'Acme' },
  });
});

describe('PATCH /api/conversations/[id]/ai-status', () => {
  it('pauses AI without clearing ai_handoff_summary and enforces account scoping', async () => {
    const res = await PATCH(
      new Request(`https://x.test/api/conversations/${CONV_ID}/ai-status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_autoreply_disabled: true }),
      }),
      { params: Promise.resolve({ id: CONV_ID }) },
    );

    expect(res.status).toBe(200);
    expect(h.requireRole).toHaveBeenCalledWith('agent');
    expect(h.state.updates[0]).toEqual({
      payload: { ai_autoreply_disabled: true },
      eqs: [
        ['id', CONV_ID],
        ['account_id', 'acc-1'],
      ],
    });
    expect(await res.json()).toEqual({
      id: CONV_ID,
      ai_autoreply_disabled: true,
      ai_handoff_summary: 'Waiting on manual review',
    });
  });

  it('clears ai_handoff_summary when resuming AI', async () => {
    h.state.updatedRow = {
      id: CONV_ID,
      ai_autoreply_disabled: false,
      ai_handoff_summary: null,
    };

    const res = await PATCH(
      new Request(`https://x.test/api/conversations/${CONV_ID}/ai-status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_autoreply_disabled: false }),
      }),
      { params: Promise.resolve({ id: CONV_ID }) },
    );

    expect(res.status).toBe(200);
    expect(h.state.updates[0].payload).toEqual({
      ai_autoreply_disabled: false,
      ai_handoff_summary: null,
    });
    expect(await res.json()).toEqual({
      id: CONV_ID,
      ai_autoreply_disabled: false,
      ai_handoff_summary: null,
    });
  });

  it('returns 400 for non-boolean payloads and 404 for malformed or foreign conversations', async () => {
    const badBody = await PATCH(
      new Request(`https://x.test/api/conversations/${CONV_ID}/ai-status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_autoreply_disabled: 'yes' }),
      }),
      { params: Promise.resolve({ id: CONV_ID }) },
    );
    expect(badBody.status).toBe(400);

    const badId = await PATCH(
      new Request('https://x.test/api/conversations/not-a-uuid/ai-status', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_autoreply_disabled: true }),
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) },
    );
    expect(badId.status).toBe(404);

    h.state.updatedRow = null;
    const missing = await PATCH(
      new Request(`https://x.test/api/conversations/${CONV_ID}/ai-status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai_autoreply_disabled: true }),
      }),
      { params: Promise.resolve({ id: CONV_ID }) },
    );
    expect(missing.status).toBe(404);
  });
});
