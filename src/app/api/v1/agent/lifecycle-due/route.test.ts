import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  state: {
    preVisitJobs: [] as Array<Record<string, unknown>>,
    postServiceJobs: [] as Array<Record<string, unknown>>,
    staleConversationJobs: [] as Array<Record<string, unknown>>,
    staleConversations: [] as Array<Record<string, unknown>>,
    staleMessages: [] as Array<Record<string, unknown>>,
    existingEvents: [] as Array<Record<string, unknown>>,
  },
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: h.requireApiKey,
}));

function makeSupabase() {
  return {
    from(table: string) {
      const eqFilters = new Map<string, unknown>();
      const inFilters = new Map<string, unknown[]>();
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          eqFilters.set(col, val);
          return chain;
        },
        neq: () => chain,
        not: () => chain,
        in: (col: string, vals: unknown[]) => {
          inFilters.set(col, vals);
          return chain;
        },
        gte: () => chain,
        lte: () => chain,
        order: () => chain,
        then: (resolve: (v: unknown) => unknown) => {
          if (table === 'service_jobs') {
            if (inFilters.has('conversation_id')) {
              return resolve({
                data: h.state.staleConversationJobs,
                error: null,
              });
            }
            const status = eqFilters.get('status');
            if (status === 'completed') {
              return resolve({ data: h.state.postServiceJobs, error: null });
            }
            return resolve({ data: h.state.preVisitJobs, error: null });
          }
          if (table === 'conversations') {
            return resolve({ data: h.state.staleConversations, error: null });
          }
          if (table === 'messages') {
            return resolve({ data: h.state.staleMessages, error: null });
          }
          if (table === 'agent_lifecycle_events') {
            return resolve({ data: h.state.existingEvents, error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
  };
}

import { GET } from './route';

const ACC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const JOB_PRE_ID = '11111111-1111-4111-8111-111111111111';
const JOB_POST_ID = '22222222-2222-4222-8222-222222222222';
const CONV_PRE_ID = '33333333-3333-4333-8333-333333333333';
const CONV_STALE_ID = '44444444-4444-4444-8444-444444444444';
const CONV_WITH_JOB_ID = '55555555-5555-4555-8555-555555555555';
const CONV_INBOUND_LAST_ID = '66666666-6666-4666-8666-666666666666';
const CONV_POST_ID = '77777777-7777-4777-8777-777777777777';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.preVisitJobs = [];
  h.state.postServiceJobs = [];
  h.state.staleConversationJobs = [];
  h.state.staleConversations = [];
  h.state.staleMessages = [];
  h.state.existingEvents = [];
  h.requireApiKey.mockResolvedValue({
    authType: 'api_key',
    accountId: ACC_ID,
    keyId: 'key-1',
    scopes: ['conversations:read'],
    createdBy: 'user-1',
    supabase: makeSupabase(),
  });
});

describe('GET /api/v1/agent/lifecycle-due', () => {
  it('returns PRE_VISIT_REMINDER, STALE_LEAD_NUDGE, and POST_SERVICE_FOLLOWUP with IST slot and contact metadata', async () => {
    const now = Date.now();
    const recentInbound = new Date(now - 2 * 60 * 60 * 1000).toISOString();
    const sixtyMinAgo = new Date(now - 60 * 60 * 1000).toISOString();
    const slotStart = new Date(now + 2.5 * 60 * 60 * 1000).toISOString();
    const slotEnd = new Date(now + 4.5 * 60 * 60 * 1000).toISOString();

    h.state.preVisitJobs = [
      {
        id: JOB_PRE_ID,
        account_id: ACC_ID,
        conversation_id: CONV_PRE_ID,
        window_start: slotStart,
        window_end: slotEnd,
        equipment_summary: 'Split AC Filter Check',
        address_text: 'Khalkhali Block, Belpada',
        status: 'scheduled',
        contact: { id: 'c1', name: 'Abhi', phone: '917847015366' },
        conversation: {
          id: CONV_PRE_ID,
          last_inbound_at: recentInbound,
          ai_autoreply_disabled: false,
        },
      },
    ];

    h.state.staleConversations = [
      {
        id: CONV_STALE_ID,
        account_id: ACC_ID,
        ai_autoreply_disabled: false,
        last_inbound_at: recentInbound,
        last_message_at: sixtyMinAgo,
        contact: { id: 'c2', name: 'Ravi', phone: '919876543210' },
      },
      {
        id: CONV_WITH_JOB_ID,
        account_id: ACC_ID,
        ai_autoreply_disabled: false,
        last_inbound_at: recentInbound,
        last_message_at: sixtyMinAgo,
        contact: { id: 'c3', name: 'Neha', phone: '919811112222' },
      },
      {
        id: CONV_INBOUND_LAST_ID,
        account_id: ACC_ID,
        ai_autoreply_disabled: false,
        last_inbound_at: recentInbound,
        last_message_at: sixtyMinAgo,
        contact: { id: 'c4', name: 'Suman', phone: '919833334444' },
      },
    ];

    h.state.staleMessages = [
      {
        id: 'm1',
        conversation_id: CONV_STALE_ID,
        sender_type: 'bot',
        created_at: sixtyMinAgo,
      },
      {
        id: 'm2',
        conversation_id: CONV_WITH_JOB_ID,
        sender_type: 'bot',
        created_at: sixtyMinAgo,
      },
      {
        id: 'm3',
        conversation_id: CONV_INBOUND_LAST_ID,
        sender_type: 'customer',
        created_at: sixtyMinAgo,
      },
    ];

    h.state.staleConversationJobs = [{ conversation_id: CONV_WITH_JOB_ID }];

    h.state.postServiceJobs = [
      {
        id: JOB_POST_ID,
        account_id: ACC_ID,
        conversation_id: CONV_POST_ID,
        window_start: '2026-12-10T04:30:00Z',
        window_end: '2026-12-10T06:30:00Z',
        equipment_summary: 'RO Membrane Replacement',
        address_text: 'MG Road',
        status: 'completed',
        updated_at: new Date(now - 90 * 60 * 1000).toISOString(),
        contact: { id: 'c5', name: 'Priya', phone: '919900112233' },
        conversation: {
          id: CONV_POST_ID,
          last_inbound_at: recentInbound,
          ai_autoreply_disabled: false,
        },
      },
    ];

    const res = await GET(new Request('https://x.test/api/v1/agent/lifecycle-due'));
    expect(res.status).toBe(200);
    expect(h.requireApiKey).toHaveBeenCalledWith(expect.anything(), 'conversations:read');

    const body = await res.json();
    expect(body.data.count).toBe(3);

    const pre = body.data.candidates.find(
      (c: Record<string, unknown>) => c.event_type === 'PRE_VISIT_REMINDER',
    );
    expect(pre).toMatchObject({
      account_id: ACC_ID,
      event_type: 'PRE_VISIT_REMINDER',
      entity_id: JOB_PRE_ID,
      conversation_id: CONV_PRE_ID,
      contact_name: 'Abhi',
      phone: '917847015366',
      window_open_24h: true,
      ai_autoreply_disabled: false,
      equipment_summary: 'Split AC Filter Check',
      address_text: 'Khalkhali Block, Belpada',
    });
    expect(pre.slot_ist).toContain('IST');

    const stale = body.data.candidates.filter(
      (c: Record<string, unknown>) => c.event_type === 'STALE_LEAD_NUDGE',
    );
    expect(stale).toHaveLength(1);
    expect(stale[0]).toMatchObject({
      entity_id: CONV_STALE_ID,
      conversation_id: CONV_STALE_ID,
      contact_name: 'Ravi',
      phone: '919876543210',
      window_open_24h: true,
    });

    const post = body.data.candidates.find(
      (c: Record<string, unknown>) => c.event_type === 'POST_SERVICE_FOLLOWUP',
    );
    expect(post).toMatchObject({
      entity_id: JOB_POST_ID,
      conversation_id: CONV_POST_ID,
      contact_name: 'Priya',
      equipment_summary: 'RO Membrane Replacement',
    });
  });

  it('excludes candidates already recorded in agent_lifecycle_events', async () => {
    const now = Date.now();
    h.state.preVisitJobs = [
      {
        id: JOB_PRE_ID,
        account_id: ACC_ID,
        conversation_id: CONV_PRE_ID,
        window_start: new Date(now + 2.5 * 60 * 60 * 1000).toISOString(),
        window_end: new Date(now + 4.5 * 60 * 60 * 1000).toISOString(),
        equipment_summary: 'Split AC Filter Check',
        address_text: 'Khalkhali Block',
        status: 'scheduled',
        contact: { id: 'c1', name: 'Abhi', phone: '917847015366' },
        conversation: {
          id: CONV_PRE_ID,
          last_inbound_at: new Date(now - 60_000).toISOString(),
          ai_autoreply_disabled: false,
        },
      },
    ];
    h.state.existingEvents = [
      { event_type: 'PRE_VISIT_REMINDER', entity_id: JOB_PRE_ID },
    ];

    const res = await GET(new Request('https://x.test/api/v1/agent/lifecycle-due'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.count).toBe(0);
    expect(body.data.candidates).toEqual([]);
  });
});
