import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  state: {
    pendingRows: [] as Array<Record<string, unknown>>,
    reminderRows: [] as Array<Record<string, unknown>>,
    queries: [] as Array<{ table: string; filters: Array<[string, unknown, unknown]> }>,
  },
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: h.requireApiKey,
}));

function makeSupabase() {
  return {
    from(table: string) {
      const filters: Array<[string, unknown, unknown]> = [];
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (col: string, val: unknown) => {
          filters.push(['eq', col, val]);
          return chain;
        },
        lte: (col: string, val: unknown) => {
          filters.push(['lte', col, val]);
          return chain;
        },
        gte: (col: string, val: unknown) => {
          filters.push(['gte', col, val]);
          return chain;
        },
        order: () => chain,
        limit: () => {
          h.state.queries.push({ table, filters });
          return Promise.resolve({
            data: table === 'messages' ? h.state.pendingRows : h.state.reminderRows,
            error: null,
          });
        },
        then: (resolve: (v: unknown) => unknown) => {
          h.state.queries.push({ table, filters });
          return resolve({
            data: table === 'messages' ? h.state.pendingRows : h.state.reminderRows,
            error: null,
          });
        },
      };
      return chain;
    },
  };
}

import { GET } from './route';

beforeEach(() => {
  vi.clearAllMocks();
  h.state.pendingRows = [];
  h.state.reminderRows = [];
  h.state.queries = [];
  h.requireApiKey.mockResolvedValue({
    authType: 'api_key',
    accountId: 'acc-1',
    keyId: 'key-1',
    scopes: ['conversations:read'],
    createdBy: 'user-1',
    supabase: makeSupabase(),
  });
});

describe('GET /api/v1/agent/queue', () => {
  it('groups pending messages by conversation, caps at 50, and scopes to account + active AI', async () => {
    const rows: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 55; i++) {
      const convId = `conv-${i}`;
      rows.push({
        id: `msg-${i}-a`,
        conversation_id: convId,
        message_id: `wamid.${i}.a`,
        content_type: 'text',
        content_text: `hello ${i}`,
        media_url: null,
        media_type: null,
        created_at: new Date(Date.now() - 60_000).toISOString(),
        conversation: {
          id: convId,
          account_id: 'acc-1',
          contact_id: `contact-${i}`,
          ai_autoreply_disabled: false,
          last_inbound_at: new Date(Date.now() - 60_000).toISOString(),
        },
      });
    }
    rows.push({
      id: 'msg-0-b',
      conversation_id: 'conv-0',
      message_id: 'wamid.0.b',
      content_type: 'image',
      content_text: 'photo',
      media_url: 'https://cdn.test/a.jpg',
      media_type: 'image/jpeg',
      created_at: new Date(Date.now() - 30_000).toISOString(),
      conversation: {
        id: 'conv-0',
        account_id: 'acc-1',
        contact_id: 'contact-0',
        ai_autoreply_disabled: false,
        last_inbound_at: new Date(Date.now() - 30_000).toISOString(),
      },
    });
    h.state.pendingRows = rows;

    const res = await GET(
      new Request('https://x.test/api/v1/agent/queue?type=pending&min_age_sec=15'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(h.requireApiKey).toHaveBeenCalledWith(expect.anything(), 'conversations:read');
    expect(body.data.type).toBe('pending');
    expect(body.data.min_age_sec).toBe(15);
    expect(body.data.conversations).toHaveLength(50);
    expect(body.data.conversations[0].conversation_id).toBe('conv-0');
    expect(body.data.conversations[0].messages).toHaveLength(2);
    expect(h.state.queries[0].filters).toEqual(
      expect.arrayContaining([
        ['eq', 'ai_dispatch_status', 'pending'],
        ['eq', 'sender_type', 'customer'],
        ['eq', 'conversation.account_id', 'acc-1'],
        ['eq', 'conversation.ai_autoreply_disabled', false],
      ]),
    );
  });

  it('returns scheduled un-reminded jobs with computed window_open_24h', async () => {
    const recentInbound = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const expiredInbound = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();

    h.state.reminderRows = [
      {
        id: 'job-open',
        contact_id: 'c-1',
        conversation_id: 'conv-1',
        catalog_id: 'cat-1',
        job_mode: 'dispatch',
        window_start: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        window_end: new Date(Date.now() + 180 * 60 * 1000).toISOString(),
        assigned_tech_name: 'Ravi',
        address_text: 'MG Road',
        pincode: '560001',
        equipment_summary: 'Split AC',
        status: 'scheduled',
        source: 'whatsapp_ai',
        reminder_sent: false,
        notes: null,
        contact: { id: 'c-1', name: 'Asha', phone: '+919900000001' },
        catalog: { id: 'cat-1', name: 'AC Service' },
        conversation: { id: 'conv-1', last_inbound_at: recentInbound, ai_autoreply_disabled: false },
      },
      {
        id: 'job-closed',
        contact_id: 'c-2',
        conversation_id: 'conv-2',
        catalog_id: 'cat-1',
        job_mode: 'site_survey',
        window_start: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
        window_end: new Date(Date.now() + 210 * 60 * 1000).toISOString(),
        assigned_tech_name: null,
        address_text: 'Indiranagar',
        pincode: '560038',
        equipment_summary: null,
        status: 'scheduled',
        source: 'manual',
        reminder_sent: false,
        notes: null,
        contact: { id: 'c-2', name: 'Vikram', phone: '+919900000002' },
        catalog: { id: 'cat-1', name: 'Solar Survey' },
        conversation: { id: 'conv-2', last_inbound_at: expiredInbound, ai_autoreply_disabled: false },
      },
    ];

    const res = await GET(
      new Request('https://x.test/api/v1/agent/queue?type=reminders&lookahead_min=120'),
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.data.type).toBe('reminders');
    expect(body.data.lookahead_min).toBe(120);
    expect(body.data.jobs).toHaveLength(2);
    expect(body.data.jobs[0]).toMatchObject({
      id: 'job-open',
      window_open_24h: true,
      contact: { id: 'c-1', name: 'Asha', phone: '+919900000001' },
      catalog: { id: 'cat-1', name: 'AC Service' },
    });
    expect(body.data.jobs[1]).toMatchObject({
      id: 'job-closed',
      window_open_24h: false,
    });
  });

  it('returns 400 for invalid type or out-of-range parameters', async () => {
    const res1 = await GET(new Request('https://x.test/api/v1/agent/queue?type=invalid'));
    expect(res1.status).toBe(400);

    const res2 = await GET(
      new Request('https://x.test/api/v1/agent/queue?type=pending&min_age_sec=9999'),
    );
    expect(res2.status).toBe(400);

    const res3 = await GET(
      new Request('https://x.test/api/v1/agent/queue?type=reminders&lookahead_min=0'),
    );
    expect(res3.status).toBe(400);
  });
});
