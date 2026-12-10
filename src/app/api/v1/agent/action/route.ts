// ============================================================
// POST /api/v1/agent/action — guarded external AI agent actions.
//
// Auth: Bearer wacrm_live_... API key (`messages:send` scope).
// All mutations verify ctx.accountId ownership and re-check
// `ai_autoreply_disabled` + Meta 24h window + atomic slot RPCs.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { fail, ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import {
  conflict,
  isWindowOpen24h,
  markMessagesDispatchStatus,
  parseAgentActionBody,
  resolveOwnedMessageIds,
  toSendTemplateParams,
  updateOwnedMessagesDispatchStatus,
} from '@/lib/api/v1/agent';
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

async function loadScopedConversation(
  supabase: Awaited<ReturnType<typeof requireApiKey>>['supabase'],
  accountId: string,
  conversationId: string,
): Promise<ScopedConversation | null> {
  const { data, error } = await supabase
    .from('conversations')
    .select('id, contact_id, ai_autoreply_disabled, last_inbound_at')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load conversation: ${error.message}`);
  }
  return (data as ScopedConversation | null) ?? null;
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'messages:send');
    const rawBody = await request.json().catch(() => null);
    const parsed = parseAgentActionBody(rawBody);
    if (!parsed.ok) {
      return fail('bad_request', parsed.message, 400);
    }

    const action = parsed.value;

    switch (action.action) {
      case 'MARK_DISPATCH_STATUS': {
        const updatedIds = await markMessagesDispatchStatus(
          ctx.supabase,
          ctx.accountId,
          action.message_ids,
          action.status,
        );
        return ok({
          action: action.action,
          status: action.status,
          updated_ids: updatedIds,
        });
      }

      case 'SEND_REPLY': {
        const [conv, ownedMessageIds] = await Promise.all([
          loadScopedConversation(
            ctx.supabase,
            ctx.accountId,
            action.conversation_id,
          ),
          resolveOwnedMessageIds(
            ctx.supabase,
            ctx.accountId,
            action.mark_done_message_ids,
          ),
        ]);
        if (!conv) {
          return fail('not_found', 'Conversation not found', 404);
        }
        if (conv.ai_autoreply_disabled) {
          return conflict(
            'AI_PAUSED',
            'AI auto-reply is paused for this conversation',
          );
        }

        const windowOpen = isWindowOpen24h(conv.last_inbound_at);
        if (action.text && !windowOpen) {
          return conflict(
            'WINDOW_CLOSED_24H',
            'Cannot send free-form text outside the 24-hour customer service window; use a template instead',
          );
        }

        const result = await sendMessageToConversation(
          ctx.supabase,
          ctx.accountId,
          action.template
            ? {
                conversationId: conv.id,
                messageType: 'template',
                ...toSendTemplateParams(action.template),
                aiGenerated: true,
              }
            : {
                conversationId: conv.id,
                messageType: 'text',
                contentText: action.text!,
                aiGenerated: true,
              },
        );

        const markedDoneIds = await updateOwnedMessagesDispatchStatus(
          ctx.supabase,
          ownedMessageIds,
          'done',
        );

        return ok({
          action: action.action,
          conversation_id: conv.id,
          message_id: result.messageId,
          whatsapp_message_id: result.whatsappMessageId,
          marked_done_ids: markedDoneIds,
        });
      }

      case 'PAUSE_AND_ESCALATE': {
        const [conv, ownedMessageIds] = await Promise.all([
          loadScopedConversation(
            ctx.supabase,
            ctx.accountId,
            action.conversation_id,
          ),
          resolveOwnedMessageIds(
            ctx.supabase,
            ctx.accountId,
            action.mark_done_message_ids,
          ),
        ]);
        if (!conv) {
          return fail('not_found', 'Conversation not found', 404);
        }

        const { error: pauseErr } = await ctx.supabase
          .from('conversations')
          .update({
            ai_autoreply_disabled: true,
            ai_handoff_summary: action.handoff_summary,
          })
          .eq('id', conv.id)
          .eq('account_id', ctx.accountId);

        if (pauseErr) {
          console.error('[api/v1/agent/action] pause error:', pauseErr);
          return fail('internal', 'Failed to pause conversation', 500);
        }

        let messageId: string | null = null;
        let whatsappMessageId: string | null = null;
        if (
          action.optional_reply_text &&
          isWindowOpen24h(conv.last_inbound_at)
        ) {
          const sent = await sendMessageToConversation(
            ctx.supabase,
            ctx.accountId,
            {
              conversationId: conv.id,
              messageType: 'text',
              contentText: action.optional_reply_text,
              aiGenerated: true,
            },
          );
          messageId = sent.messageId;
          whatsappMessageId = sent.whatsappMessageId;
        }

        const markedDoneIds = await updateOwnedMessagesDispatchStatus(
          ctx.supabase,
          ownedMessageIds,
          'done',
        );

        return ok({
          action: action.action,
          conversation_id: conv.id,
          ai_autoreply_disabled: true,
          handoff_summary: action.handoff_summary,
          message_id: messageId,
          whatsapp_message_id: whatsappMessageId,
          marked_done_ids: markedDoneIds,
        });
      }

      case 'CREATE_SERVICE_JOB': {
        const needsCatalogLookup = !action.job_mode && Boolean(action.catalog_id);
        const [conv, dupRes, catRes, ownedMessageIds] = await Promise.all([
          loadScopedConversation(
            ctx.supabase,
            ctx.accountId,
            action.conversation_id,
          ),
          // Prevent duplicate bookings when the LLM re-emits CREATE_SERVICE_JOB
          // for a conversation that already has a non-cancelled overlapping job.
          ctx.supabase
            .from('service_jobs')
            .select('*')
            .eq('account_id', ctx.accountId)
            .eq('conversation_id', action.conversation_id)
            .neq('status', 'cancelled')
            .lt('window_start', action.window_end)
            .gt('window_end', action.window_start)
            .order('created_at', { ascending: false })
            .limit(1),
          needsCatalogLookup
            ? ctx.supabase
                .from('catalog')
                .select('job_mode')
                .eq('id', action.catalog_id!)
                .eq('account_id', ctx.accountId)
                .eq('is_active', true)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          resolveOwnedMessageIds(
            ctx.supabase,
            ctx.accountId,
            action.mark_done_message_ids,
          ),
        ]);

        if (!conv) {
          return fail('not_found', 'Conversation not found', 404);
        }
        if (conv.ai_autoreply_disabled) {
          return conflict(
            'AI_PAUSED',
            'AI auto-reply is paused for this conversation',
          );
        }

        if (dupRes.error) {
          console.error('[api/v1/agent/action] duplicate job check error:', dupRes.error);
          return fail('internal', 'Failed to check existing service jobs', 500);
        }

        const existingJob = dupRes.data?.[0] ?? null;
        if (existingJob) {
          let confirmationSent = false;
          let messageId: string | null = null;
          let whatsappMessageId: string | null = null;
          if (
            action.confirmation_text &&
            isWindowOpen24h(conv.last_inbound_at)
          ) {
            const sent = await sendMessageToConversation(
              ctx.supabase,
              ctx.accountId,
              {
                conversationId: conv.id,
                messageType: 'text',
                contentText: action.confirmation_text,
                aiGenerated: true,
              },
            );
            confirmationSent = true;
            messageId = sent.messageId;
            whatsappMessageId = sent.whatsappMessageId;
          }

          const markedDoneIds = await updateOwnedMessagesDispatchStatus(
            ctx.supabase,
            ownedMessageIds,
            'done',
          );

          return ok(
            {
              action: action.action,
              job: existingJob,
              deduplicated: true,
              confirmation_sent: confirmationSent,
              message_id: messageId,
              whatsapp_message_id: whatsappMessageId,
              marked_done_ids: markedDoneIds,
            },
            200,
          );
        }

        let jobMode = action.job_mode;
        if (needsCatalogLookup) {
          if (catRes.error) {
            return fail('internal', 'Failed to load catalog item', 500);
          }
          if (!catRes.data) {
            return fail('not_found', 'Active catalog item not found', 404);
          }
          jobMode = catRes.data.job_mode as 'dispatch' | 'site_survey';
        }
        jobMode = jobMode ?? 'dispatch';

        const { data: rpcResult, error: rpcErr } = await ctx.supabase.rpc(
          'create_service_job_atomic',
          {
            p_account_id: ctx.accountId,
            p_contact_id: conv.contact_id,
            p_conversation_id: conv.id,
            p_catalog_id: action.catalog_id,
            p_job_mode: jobMode,
            p_window_start: action.window_start,
            p_window_end: action.window_end,
            p_address_text: action.address_text,
            p_pincode: action.pincode,
            p_location_lat: action.location_lat ?? null,
            p_location_lng: action.location_lng ?? null,
            p_equipment_summary: action.equipment_summary ?? null,
            p_source: 'whatsapp_ai',
            p_notes: action.notes ?? null,
            p_require_ai_active: true,
          },
        );

        if (rpcErr || !rpcResult || typeof rpcResult !== 'object') {
          console.error('[api/v1/agent/action] create_service_job_atomic error:', rpcErr);
          return fail('internal', 'Failed to create service job', 500);
        }

        const outcome = rpcResult as Record<string, unknown>;
        if (!outcome.ok) {
          const code = String(outcome.code ?? 'CONFLICT');
          if (
            code === 'AI_PAUSED' ||
            code === 'SLOT_FULL' ||
            code === 'OUT_OF_SERVICE_AREA'
          ) {
            const extra: Record<string, unknown> = {};
            if (typeof outcome.active_count === 'number') {
              extra.active_count = outcome.active_count;
            }
            if (typeof outcome.max_jobs_per_window === 'number') {
              extra.max_jobs_per_window = outcome.max_jobs_per_window;
            }
            return conflict(code, `Service job rejected: ${code}`, extra);
          }
          if (
            code === 'CONTACT_NOT_FOUND' ||
            code === 'CATALOG_NOT_FOUND' ||
            code === 'CONVERSATION_NOT_FOUND' ||
            code === 'ACCOUNT_NOT_FOUND'
          ) {
            return fail('not_found', `Referenced resource missing: ${code}`, 404);
          }
          return fail('bad_request', `Invalid service job request: ${code}`, 400);
        }

        let confirmationSent = false;
        let messageId: string | null = null;
        let whatsappMessageId: string | null = null;
        if (
          action.confirmation_text &&
          isWindowOpen24h(conv.last_inbound_at)
        ) {
          const sent = await sendMessageToConversation(
            ctx.supabase,
            ctx.accountId,
            {
              conversationId: conv.id,
              messageType: 'text',
              contentText: action.confirmation_text,
              aiGenerated: true,
            },
          );
          confirmationSent = true;
          messageId = sent.messageId;
          whatsappMessageId = sent.whatsappMessageId;
        }

        const markedDoneIds = await updateOwnedMessagesDispatchStatus(
          ctx.supabase,
          ownedMessageIds,
          'done',
        );

        return ok(
          {
            action: action.action,
            job: outcome.job,
            confirmation_sent: confirmationSent,
            message_id: messageId,
            whatsapp_message_id: whatsappMessageId,
            marked_done_ids: markedDoneIds,
          },
          201,
        );
      }

      case 'MARK_REMINDER_SENT': {
        const { data: jobRow, error: jobErr } = await ctx.supabase
          .from('service_jobs')
          .select(
            'id, account_id, conversation_id, status, reminder_sent, conversation:conversations(id, last_inbound_at)',
          )
          .eq('id', action.job_id)
          .eq('account_id', ctx.accountId)
          .maybeSingle();

        if (jobErr) {
          console.error('[api/v1/agent/action] job lookup error:', jobErr);
          return fail('internal', 'Failed to load service job', 500);
        }
        if (!jobRow) {
          return fail('not_found', 'Service job not found', 404);
        }
        if (jobRow.status !== 'scheduled' || jobRow.reminder_sent) {
          return conflict(
            'ALREADY_SENT_OR_INACTIVE',
            'Reminder was already sent or job is no longer scheduled',
          );
        }

        let messageId: string | null = null;
        let whatsappMessageId: string | null = null;

        if (action.text || action.template) {
          const convId = jobRow.conversation_id as string | null;
          if (!convId) {
            return fail(
              'bad_request',
              'Service job has no linked conversation for sending a reminder',
              400,
            );
          }
          const convRaw = Array.isArray(jobRow.conversation)
            ? (jobRow.conversation[0] as Record<string, unknown> | undefined)
            : (jobRow.conversation as Record<string, unknown> | null | undefined);
          const lastInboundAt =
            (convRaw?.last_inbound_at as string | null | undefined) ?? null;

          if (action.text && !isWindowOpen24h(lastInboundAt)) {
            return conflict(
              'WINDOW_CLOSED_24H',
              'Cannot send free-form text reminder outside the 24-hour customer service window; use a template instead',
            );
          }

          const sent = await sendMessageToConversation(
            ctx.supabase,
            ctx.accountId,
            action.template
              ? {
                  conversationId: convId,
                  messageType: 'template',
                  ...toSendTemplateParams(action.template),
                  aiGenerated: true,
                }
              : {
                  conversationId: convId,
                  messageType: 'text',
                  contentText: action.text!,
                  aiGenerated: true,
                },
          );
          messageId = sent.messageId;
          whatsappMessageId = sent.whatsappMessageId;
        }

        const { data: updatedJob, error: updErr } = await ctx.supabase
          .from('service_jobs')
          .update({ reminder_sent: true })
          .eq('id', jobRow.id as string)
          .eq('account_id', ctx.accountId)
          .eq('status', 'scheduled')
          .eq('reminder_sent', false)
          .select('id')
          .maybeSingle();

        if (updErr) {
          console.error('[api/v1/agent/action] mark reminder error:', updErr);
          return fail('internal', 'Failed to mark reminder sent', 500);
        }
        if (!updatedJob) {
          return conflict(
            'ALREADY_SENT_OR_INACTIVE',
            'Reminder was already sent or job is no longer scheduled',
          );
        }

        return ok({
          action: action.action,
          job_id: jobRow.id as string,
          reminder_sent: true,
          message_id: messageId,
          whatsapp_message_id: whatsappMessageId,
        });
      }
    }
  } catch (err) {
    if (err instanceof SendMessageError) {
      return fail(err.code, err.message, err.status);
    }
    return toApiErrorResponse(err);
  }
}
