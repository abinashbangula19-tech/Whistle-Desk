// ============================================================
// POST /api/v1/agent/lifecycle-send — idempotent lifecycle sender.
//
// Auth: Bearer wacrm_live_... API key (`messages:send` scope).
// Atomically reserves (account_id, event_type, entity_id) in
// `agent_lifecycle_events` before calling WhatsApp send so concurrent
// workflow runs cannot double-send.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { fail, ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isWindowOpen24h } from '@/lib/api/v1/agent';
import { parseLifecycleSendBody } from '@/lib/api/v1/lifecycle';
import {
  SendMessageError,
  sendMessageToConversation,
} from '@/lib/whatsapp/send-message';

interface ScopedConversation {
  id: string;
  contact_id: string;
  ai_autoreply_disabled: boolean;
  last_inbound_at: string | null;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'messages:send');
    const rawBody = await request.json().catch(() => null);
    const parsed = parseLifecycleSendBody(rawBody);
    if (!parsed.ok) {
      return fail('bad_request', parsed.message, 400);
    }

    const payload = parsed.value;
    if (payload.account_id !== ctx.accountId) {
      return fail(
        'forbidden',
        'account_id does not match authenticated account',
        403,
      );
    }

    const { data: convData, error: convErr } = await ctx.supabase
      .from('conversations')
      .select('id, contact_id, ai_autoreply_disabled, last_inbound_at')
      .eq('id', payload.conversation_id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (convErr) {
      console.error('[api/v1/agent/lifecycle-send] conversation error:', convErr);
      return fail('internal', 'Failed to load conversation', 500);
    }
    const conv = (convData as ScopedConversation | null) ?? null;
    if (!conv) {
      return fail('not_found', 'Conversation not found', 404);
    }

    const skipReason = conv.ai_autoreply_disabled
      ? 'ai_paused'
      : !isWindowOpen24h(conv.last_inbound_at)
        ? 'window_closed_24h'
        : null;

    const { data: reserved, error: reserveErr } = await ctx.supabase
      .from('agent_lifecycle_events')
      .insert({
        account_id: ctx.accountId,
        event_type: payload.event_type,
        entity_id: payload.entity_id,
        conversation_id: conv.id,
        status: skipReason ? 'skipped' : 'sent',
        skip_reason: skipReason,
        message_id: null,
      })
      .select('id')
      .single();

    if (reserveErr) {
      if (reserveErr.code === '23505') {
        return ok({
          sent: false,
          skipped: true,
          reason: 'already_processed',
        });
      }
      console.error(
        '[api/v1/agent/lifecycle-send] reserve lifecycle event error:',
        reserveErr,
      );
      return fail('internal', 'Failed to record lifecycle event', 500);
    }

    if (skipReason) {
      return ok({
        sent: false,
        skipped: true,
        reason: skipReason,
      });
    }

    let sent: Awaited<ReturnType<typeof sendMessageToConversation>>;
    try {
      sent = await sendMessageToConversation(ctx.supabase, ctx.accountId, {
        conversationId: conv.id,
        messageType: 'text',
        contentText: payload.message_text,
        aiGenerated: true,
      });
    } catch (err) {
      // Release the reservation if WhatsApp dispatch never succeeded so a
      // transient Meta/network failure does not permanently suppress retries.
      const { error: cleanupErr } = await ctx.supabase
        .from('agent_lifecycle_events')
        .delete()
        .eq('id', (reserved as { id: string }).id)
        .is('message_id', null);
      if (cleanupErr) {
        console.error(
          '[api/v1/agent/lifecycle-send] cleanup reservation error:',
          cleanupErr,
        );
      }
      throw err;
    }

    const { error: updateEventErr } = await ctx.supabase
      .from('agent_lifecycle_events')
      .update({ message_id: sent.messageId })
      .eq('id', (reserved as { id: string }).id);
    if (updateEventErr) {
      console.error(
        '[api/v1/agent/lifecycle-send] update event message_id error:',
        updateEventErr,
      );
    }

    if (payload.event_type === 'PRE_VISIT_REMINDER') {
      const { error: reminderErr } = await ctx.supabase
        .from('service_jobs')
        .update({ reminder_sent: true })
        .eq('id', payload.entity_id)
        .eq('account_id', ctx.accountId);
      if (reminderErr) {
        console.error(
          '[api/v1/agent/lifecycle-send] update service_jobs.reminder_sent error:',
          reminderErr,
        );
      }
    }

    return ok({
      sent: true,
      message_id: sent.messageId,
      whatsapp_message_id: sent.whatsappMessageId,
    });
  } catch (err) {
    if (err instanceof SendMessageError) {
      return fail(err.code, err.message, err.status);
    }
    return toApiErrorResponse(err);
  }
}
