import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  requireApiKey: vi.fn(),
  sendMessageToConversation: vi.fn(),
  state: {
    conversation: null as Record<string, unknown> | null,
    reserveError: null as { code?: string; message: string } | null,
    reservedRow: { id: 'evt-1' } as Record<string, unknown> | null,
    inserts: [] as Array<{ table: string; payload: Record<string, unknown> }>,
    updates: [] as Array<{ table: string; payload: Record<string, unknown> }>,
    deletes: [] as string[],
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
      let mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
      const chain: Record<string, unknown> = {
        select: () => chain,
        insert: (payload: Record<string, unknown>) => {
          mode = 'insert';
          h.state.inserts.push({ table, payload });
          return chain;
        },
        update: (payload: Record<string, unknown>) => {
          mode = 'update';
          h.state.updates.push({ table, payload });
          return chain;
        },
        delete: () => {
          mode = 'delete';
          h.state.deletes.push(table);
          return chain;
        },
        eq: () => chain,
        is: () => chain,
        maybeSingle: () => {
          if (table === 'conversations') {
            return Promise.resolve({ data: h.state.conversation, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single: () => {
          if (mode === 'insert' && table === 'agent_lifecycle_events') {
            if (h.state.reserveError) {
              return Promise.resolve({ data: null, error: h.state.reserveError });
            }
            return Promise.resolve({ data: h.state.reservedRow, error: null });
          }
          return Promise.resolve({ data: null, error: null });
        },
        then: (resolve: (v: unknown) => unknown) => {
          return resolve({ data: null, error: null });
        },
      };
      return chain;
    },
  };
}

import { SendMessageError } from '@/lib/whatsapp/send-message';
import { POST } from './route';

const ACC_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ACC_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ENTITY_ID = '11111111-1111-4111-8111-111111111111';
const CONV_ID = '22222222-2222-4222-8222-222222222222';

function postJson(body: unknown) {
  return POST(
    new Request('https://x.test/api/v1/agent/lifecycle-send', {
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
    contact_id: 'contact-1',
    ai_autoreply_disabled: false,
    last_inbound_at: recentInbound,
  };
  h.state.reserveError = null;
  h.state.reservedRow = { id: 'evt-1' };
  h.state.inserts = [];
  h.state.updates = [];
  h.state.deletes = [];
  h.sendMessageToConversation.mockResolvedValue({
    messageId: 'out-msg-1',
    whatsappMessageId: 'wamid.out.1',
  });
  h.requireApiKey.mockResolvedValue({
    authType: 'api_key',
    accountId: ACC_ID,
    keyId: 'key-1',
    scopes: ['messages:send'],
    createdBy: 'user-1',
    supabase: makeSupabase(),
  });
});

describe('POST /api/v1/agent/lifecycle-send', () => {
  it('reserves event, sends WhatsApp message via shared helper, updates message_id and reminder_sent', async () => {
    const res = await postJson({
      account_id: ACC_ID,
      event_type: 'PRE_VISIT_REMINDER',
      entity_id: ENTITY_ID,
      conversation_id: CONV_ID,
      message_text: 'Reminder: Technician arrives in 2 hours.',
    });

    expect(res.status).toBe(200);
    expect(h.requireApiKey).toHaveBeenCalledWith(expect.anything(), 'messages:send');
    const body = await res.json();
    expect(body.data).toEqual({
      sent: true,
      message_id: 'out-msg-1',
      whatsapp_message_id: 'wamid.out.1',
    });
    expect(h.state.inserts).toContainEqual({
      table: 'agent_lifecycle_events',
      payload: {
        account_id: ACC_ID,
        event_type: 'PRE_VISIT_REMINDER',
        entity_id: ENTITY_ID,
        conversation_id: CONV_ID,
        status: 'sent',
        skip_reason: null,
        message_id: null,
      },
    });
    expect(h.sendMessageToConversation).toHaveBeenCalledWith(
      expect.anything(),
      ACC_ID,
      {
        conversationId: CONV_ID,
        messageType: 'text',
        contentText: 'Reminder: Technician arrives in 2 hours.',
        aiGenerated: true,
      },
    );
    expect(h.state.updates).toContainEqual({
      table: 'agent_lifecycle_events',
      payload: { message_id: 'out-msg-1' },
    });
    expect(h.state.updates).toContainEqual({
      table: 'service_jobs',
      payload: { reminder_sent: true },
    });
  });

  it('prevents duplicate sends when unique constraint (23505) fires', async () => {
    h.state.reserveError = {
      code: '23505',
      message: 'duplicate key value violates unique constraint',
    };

    const res = await postJson({
      account_id: ACC_ID,
      event_type: 'STALE_LEAD_NUDGE',
      entity_id: CONV_ID,
      conversation_id: CONV_ID,
      message_text: 'Still need AC service?',
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({
      sent: false,
      skipped: true,
      reason: 'already_processed',
    });
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();
  });

  it('records skipped with ai_paused when ai_autoreply_disabled is true and sends nothing', async () => {
    h.state.conversation!.ai_autoreply_disabled = true;

    const res = await postJson({
      account_id: ACC_ID,
      event_type: 'STALE_LEAD_NUDGE',
      entity_id: CONV_ID,
      conversation_id: CONV_ID,
      message_text: 'Checking in!',
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({
      sent: false,
      skipped: true,
      reason: 'ai_paused',
    });
    expect(h.state.inserts).toContainEqual({
      table: 'agent_lifecycle_events',
      payload: expect.objectContaining({
        status: 'skipped',
        skip_reason: 'ai_paused',
        message_id: null,
      }),
    });
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();
  });

  it('records skipped with window_closed_24h outside 24h customer window and sends nothing', async () => {
    h.state.conversation!.last_inbound_at = new Date(
      Date.now() - 25 * 60 * 60 * 1000,
    ).toISOString();

    const res = await postJson({
      account_id: ACC_ID,
      event_type: 'POST_SERVICE_FOLLOWUP',
      entity_id: ENTITY_ID,
      conversation_id: CONV_ID,
      message_text: 'How was the service?',
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({
      sent: false,
      skipped: true,
      reason: 'window_closed_24h',
    });
    expect(h.state.inserts).toContainEqual({
      table: 'agent_lifecycle_events',
      payload: expect.objectContaining({
        status: 'skipped',
        skip_reason: 'window_closed_24h',
        message_id: null,
      }),
    });
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();
  });

  it('deletes reservation if sendMessageToConversation fails so transient errors can retry', async () => {
    h.sendMessageToConversation.mockRejectedValue(
      new SendMessageError('meta_error', 'Meta timeout', 502),
    );

    const res = await postJson({
      account_id: ACC_ID,
      event_type: 'POST_SERVICE_FOLLOWUP',
      entity_id: ENTITY_ID,
      conversation_id: CONV_ID,
      message_text: 'Hope everything is working well!',
    });

    expect(res.status).toBe(502);
    expect(h.state.deletes).toEqual(['agent_lifecycle_events']);
  });

  it('rejects cross-tenant account_id mismatch with 403', async () => {
    const res = await postJson({
      account_id: OTHER_ACC_ID,
      event_type: 'STALE_LEAD_NUDGE',
      entity_id: CONV_ID,
      conversation_id: CONV_ID,
      message_text: 'Hello',
    });

    expect(res.status).toBe(403);
    expect(h.state.inserts).toHaveLength(0);
    expect(h.sendMessageToConversation).not.toHaveBeenCalled();
  });
});
