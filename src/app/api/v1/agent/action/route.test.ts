import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  sendMessageToConversation: vi.fn(),
  state: {
    conversation: null as Record<string, unknown> | null,
    catalogRow: null as Record<string, unknown> | null,
    serviceJobRow: null as Record<string, unknown> | null,
    existingServiceJobs: [] as Array<Record<string, unknown>>,
    serviceJobUpdateResult: { id: 'job-1' } as Record<string, unknown> | null,
    ownedMessageIds: [] as string[],
    rpcResult: { ok: true, job: { id: 'job-1' } } as Record<string, unknown>,
    rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
    updates: [] as Array<{ table: string; payload: Record<string, unknown> }>,
  },
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: h.requireApiKey,
}));

vi.mock('@/lib/whatsapp/send-message', async () => {
  const actual = await vi.importActual<typeof import('@/lib/whatsapp/send-message')>(
    '@/lib/whatsapp/send-message',
  );
  return {
    ...actual,
    sendMessageToConversation: h.sendMessageToConversation,
  };
});

function makeSupabase() {
  return {
    from(table: string) {
      let mode: 'select' | 'update' = 'select';
      let updatePayload: Record<string, unknown> = {};
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (payload: Record<string, unknown>) => {
          mode = 'update';
          updatePayload = payload;
          h.state.updates.push({ table, payload });
          return chain;
        },
        eq: () => chain,
        neq: () => chain,
        lt: () => chain,
        gt: () => chain,
        in: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle: () => {
          if (mode === 'update' && table === 'service_jobs') {
            return Promise.resolve({
              data: h.state.serviceJobUpdateResult,
              error: null,
            });
          }
          if (table === 'conversations') {
            return Promise.resolve({ data: h.state.conversation, error: null });
          }
          if (table === 'catalog') {
            return Promise.resolve({ data: h.state.catalogRow, error: null });
          }
          if (table === 'service_jobs') {
            return Promise.resolve({ data: h.state.serviceJobRow, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then: (resolve: (v: unknown) => unknown) => {
          if (mode === 'select' && table === 'messages') {
            return resolve({
              data: h.state.ownedMessageIds.map((id) => ({ id })),
              error: null,
            });
          }
          if (mode === 'select' && table === 'service_jobs') {
            return resolve({
              data: h.state.existingServiceJobs,
              error: null,
            });
          }
          return resolve({ data: null, error: null });
        },
      };
      return chain;
    },
    rpc(fn: string, args: Record<string, unknown>) {
      h.state.rpcCalls.push({ fn, args });
      return Promise.resolve({ data: h.state.rpcResult, error: null });
    },
  };
}

import { POST } from './route';

const CONV_ID = '11111111-1111-4111-8111-111111111111';
const CONTACT_ID = '22222222-2222-4222-8222-222222222222';
const CATALOG_ID = '33333333-3333-4333-8333-333333333333';
const MSG_ID = '44444444-4444-4444-8444-444444444444';
const JOB_ID = '55555555-5555-4555-8555-555555555555';

function postJson(body: unknown) {
  return POST(
    new Request('https://x.test/api/v1/agent/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  const recentInbound = new Date(Date.now() - 60_000).toISOString();
  h.state.conversation = {
    id: CONV_ID,
    contact_id: CONTACT_ID,
    ai_autoreply_disabled: false,
    last_inbound_at: recentInbound,
  };
  h.state.catalogRow = { job_mode: 'dispatch' };
  h.state.serviceJobRow = {
    id: JOB_ID,
    account_id: 'acc-1',
    conversation_id: CONV_ID,
    status: 'scheduled',
    reminder_sent: false,
    conversation: { id: CONV_ID, last_inbound_at: recentInbound },
  };
  h.state.serviceJobUpdateResult = { id: JOB_ID };
  h.state.existingServiceJobs = [];
  h.state.ownedMessageIds = [MSG_ID];
  h.state.rpcResult = { ok: true, job: { id: JOB_ID, status: 'scheduled' } };
  h.state.rpcCalls = [];
  h.state.updates = [];
  h.sendMessageToConversation.mockResolvedValue({
    messageId: 'out-msg-1',
    whatsappMessageId: 'wamid.out.1',
  });
  h.requireApiKey.mockResolvedValue({
    authType: 'api_key',
    accountId: 'acc-1',
    keyId: 'key-1',
    scopes: ['messages:send'],
    createdBy: 'user-1',
    supabase: makeSupabase(),
  });
});

describe('POST /api/v1/agent/action', () => {
  it('MARK_DISPATCH_STATUS updates account-owned message statuses', async () => {
    const res = await postJson({
      action: 'MARK_DISPATCH_STATUS',
      message_ids: [MSG_ID],
      status: 'processing',
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({
      action: 'MARK_DISPATCH_STATUS',
      status: 'processing',
      updated_ids: [MSG_ID],
    });
    expect(h.state.updates).toContainEqual({
      table: 'messages',
      payload: { ai_dispatch_status: 'processing' },
    });
  });

  it('SEND_REPLY returns 409 AI_PAUSED when ai_autoreply_disabled is true and sends nothing', async () => {
    h.state.conversation!.ai_autoreply_disabled = true;

    const res = await postJson({
      action: 'SEND_REPLY',
      conversation_id: CONV_ID,
      text: 'Checking slots now',
      mark_done_message_ids: [MSG_ID],
    });

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe('AI_PAUSED');
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();
    expect(h.state.updates).toHaveLength(0);
  });

  it('SEND_REPLY returns 409 WINDOW_CLOSED_24H for free-form text outside 24h, but allows templates', async () => {
    h.state.conversation!.last_inbound_at = new Date(
      Date.now() - 25 * 60 * 60 * 1000,
    ).toISOString();

    const textRes = await postJson({
      action: 'SEND_REPLY',
      conversation_id: CONV_ID,
      text: 'Hello again',
    });
    expect(textRes.status).toBe(409);
    expect((await textRes.json()).error).toBe('WINDOW_CLOSED_24H');
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();

    const tplRes = await postJson({
      action: 'SEND_REPLY',
      conversation_id: CONV_ID,
      template: { name: 'visit_followup', language: 'en', params: ['Neha'] },
      mark_done_message_ids: [MSG_ID],
    });
    expect(tplRes.status).toBe(200);
    expect(h.sendMessageToConversation).toHaveBeenCalledWith(
      expect.anything(),
      'acc-1',
      expect.objectContaining({
        conversationId: CONV_ID,
        messageType: 'template',
        templateName: 'visit_followup',
        templateLanguage: 'en',
        templateParams: ['Neha'],
        aiGenerated: true,
      }),
    );
    expect(h.state.updates).toContainEqual({
      table: 'messages',
      payload: { ai_dispatch_status: 'done' },
    });
  });

  it('PAUSE_AND_ESCALATE sets pause + handoff summary and sends optional reply if 24h window is open', async () => {
    const res = await postJson({
      action: 'PAUSE_AND_ESCALATE',
      conversation_id: CONV_ID,
      handoff_summary: 'Customer asked for urgent warranty exception',
      optional_reply_text: 'A specialist will review shortly.',
      mark_done_message_ids: [MSG_ID],
    });

    expect(res.status).toBe(200);
    expect(h.state.updates).toContainEqual({
      table: 'conversations',
      payload: {
        ai_autoreply_disabled: true,
        ai_handoff_summary: 'Customer asked for urgent warranty exception',
      },
    });
    expect(h.sendMessageToConversation).toHaveBeenCalledTimes(1);
    expect(h.state.updates).toContainEqual({
      table: 'messages',
      payload: { ai_dispatch_status: 'done' },
    });
  });

  it('CREATE_SERVICE_JOB returns 409 SLOT_FULL and sends ZERO WhatsApp messages when slot is full', async () => {
    h.state.rpcResult = {
      ok: false,
      code: 'SLOT_FULL',
      active_count: 2,
      max_jobs_per_window: 2,
    };

    const res = await postJson({
      action: 'CREATE_SERVICE_JOB',
      conversation_id: CONV_ID,
      catalog_id: CATALOG_ID,
      window_start: '2026-12-09T04:30:00Z',
      window_end: '2026-12-09T06:30:00Z',
      address_text: '12 MG Road',
      pincode: '560001',
      confirmation_text: 'Confirmed for 10-12!',
      mark_done_message_ids: [MSG_ID],
    });

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe('SLOT_FULL');
    expect(body.active_count).toBe(2);
    expect(body.max_jobs_per_window).toBe(2);
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();
    expect(h.state.updates).toHaveLength(0);
  });

  it('CREATE_SERVICE_JOB commits atomically, then sends confirmation and marks messages done', async () => {
    const res = await postJson({
      action: 'CREATE_SERVICE_JOB',
      conversation_id: CONV_ID,
      catalog_id: CATALOG_ID,
      window_start: '2026-12-09T04:30:00Z',
      window_end: '2026-12-09T06:30:00Z',
      address_text: '12 MG Road',
      pincode: '560001',
      location_lat: 12.9716,
      location_lng: 77.5946,
      equipment_summary: 'LG 1.5T Split AC',
      confirmation_text: 'Booked! Technician arrives 10:00-12:00.',
      mark_done_message_ids: [MSG_ID],
    });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.confirmation_sent).toBe(true);
    expect(body.data.job).toEqual({ id: JOB_ID, status: 'scheduled' });
    expect(h.state.rpcCalls[0]).toEqual({
      fn: 'create_service_job_atomic',
      args: expect.objectContaining({
        p_account_id: 'acc-1',
        p_contact_id: CONTACT_ID,
        p_conversation_id: CONV_ID,
        p_catalog_id: CATALOG_ID,
        p_job_mode: 'dispatch',
        p_pincode: '560001',
        p_require_ai_active: true,
      }),
    });
    expect(h.sendMessageToConversation).toHaveBeenCalledTimes(1);
    expect(h.state.updates).toContainEqual({
      table: 'messages',
      payload: { ai_dispatch_status: 'done' },
    });
  });

  it('CREATE_SERVICE_JOB deduplicates when an overlapping non-cancelled job already exists on the conversation', async () => {
    const existing = {
      id: JOB_ID,
      conversation_id: CONV_ID,
      status: 'scheduled',
      window_start: '2026-12-09T04:30:00Z',
      window_end: '2026-12-09T06:30:00Z',
    };
    h.state.existingServiceJobs = [existing];

    const res = await postJson({
      action: 'CREATE_SERVICE_JOB',
      conversation_id: CONV_ID,
      catalog_id: CATALOG_ID,
      window_start: '2026-12-09T04:30:00Z',
      window_end: '2026-12-09T06:30:00Z',
      address_text: '12 MG Road',
      pincode: '560001',
      confirmation_text: 'Your booking is already confirmed for 10:00-12:00.',
      mark_done_message_ids: [MSG_ID],
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.deduplicated).toBe(true);
    expect(body.data.job).toEqual(existing);
    expect(body.data.confirmation_sent).toBe(true);
    expect(body.data.marked_done_ids).toEqual([MSG_ID]);
    expect(h.state.rpcCalls).toHaveLength(0);
    expect(h.sendMessageToConversation).toHaveBeenCalledTimes(1);
    expect(h.state.updates).toContainEqual({
      table: 'messages',
      payload: { ai_dispatch_status: 'done' },
    });
  });

  it('CREATE_SERVICE_JOB returns 409 AI_PAUSED before deduplication when ai_autoreply_disabled is true', async () => {
    h.state.conversation!.ai_autoreply_disabled = true;
    h.state.existingServiceJobs = [{ id: JOB_ID, status: 'scheduled' }];

    const res = await postJson({
      action: 'CREATE_SERVICE_JOB',
      conversation_id: CONV_ID,
      catalog_id: CATALOG_ID,
      window_start: '2026-12-09T04:30:00Z',
      window_end: '2026-12-09T06:30:00Z',
      address_text: '12 MG Road',
      pincode: '560001',
      confirmation_text: 'Should not send',
      mark_done_message_ids: [MSG_ID],
    });

    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe('AI_PAUSED');
    expect(h.state.rpcCalls).toHaveLength(0);
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();
    expect(h.state.updates).toHaveLength(0);
  });

  it('MARK_REMINDER_SENT rejects already-sent jobs (409) and enforces 24h rule before marking sent', async () => {
    h.state.serviceJobRow!.reminder_sent = true;
    const alreadyRes = await postJson({
      action: 'MARK_REMINDER_SENT',
      job_id: JOB_ID,
      text: 'Reminder!',
    });
    expect(alreadyRes.status).toBe(409);
    expect((await alreadyRes.json()).error).toBe('ALREADY_SENT_OR_INACTIVE');
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();

    // Outside 24h with free-form text → 409 WINDOW_CLOSED_24H and reminder_sent stays false
    h.state.serviceJobRow!.reminder_sent = false;
    h.state.serviceJobRow!.conversation = {
      id: CONV_ID,
      last_inbound_at: new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString(),
    };
    const closedRes = await postJson({
      action: 'MARK_REMINDER_SENT',
      job_id: JOB_ID,
      text: 'Reminder!',
    });
    expect(closedRes.status).toBe(409);
    expect((await closedRes.json()).error).toBe('WINDOW_CLOSED_24H');
    expect(h.state.updates).toHaveLength(0);

    // Template outside 24h → sends template and marks reminder_sent = true
    const tplRes = await postJson({
      action: 'MARK_REMINDER_SENT',
      job_id: JOB_ID,
      template: { name: 'visit_reminder', language: 'en', params: ['10:00-12:00'] },
    });
    expect(tplRes.status).toBe(200);
    expect(h.sendMessageToConversation).toHaveBeenCalledTimes(1);
    expect(h.state.updates).toContainEqual({
      table: 'service_jobs',
      payload: { reminder_sent: true },
    });
  });
});
