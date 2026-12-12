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
  type AgentAttachment,
} from '@/lib/api/v1/agent';
import {
  SendMessageError,
  sendMessageToConversation,
  type PreloadedWhatsappConfig,
} from '@/lib/whatsapp/send-message';
import { syncVisitStatusToJobStatus } from '@/lib/real-estate/validation';

interface ScopedConversation {
  id: string;
  contact_id: string;
  ai_autoreply_disabled: boolean;
  last_inbound_at: string | null;
  contact?: Record<string, unknown> | null;
}

async function loadScopedConversation(
  supabase: Awaited<ReturnType<typeof requireApiKey>>['supabase'],
  accountId: string,
  conversationId: string,
): Promise<ScopedConversation | null> {
  const { data, error } = await supabase
    .from('conversations')
    .select('id, contact_id, ai_autoreply_disabled, last_inbound_at, contact:contacts(*)')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to load conversation: ${error.message}`);
  }
  return (data as ScopedConversation | null) ?? null;
}

async function loadWhatsappConfig(
  supabase: Awaited<ReturnType<typeof requireApiKey>>['supabase'],
  accountId: string,
): Promise<PreloadedWhatsappConfig | null> {
  try {
    const { data, error } = await supabase
      .from('whatsapp_config')
      .select('id, phone_number_id, access_token')
      .eq('account_id', accountId)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as Partial<PreloadedWhatsappConfig>;
    if (!row.id || !row.phone_number_id || !row.access_token) return null;
    return row as PreloadedWhatsappConfig;
  } catch {
    return null;
  }
}

function logPerf(
  action: string,
  metrics: {
    authMs: number;
    dbReadMs: number;
    metaSendMs: number;
    dbWriteMs: number;
    totalMs: number;
  },
) {
  console.info(
    `[perf:agent-action] action=${action} auth_ms=${metrics.authMs} db_read_ms=${metrics.dbReadMs} meta_send_ms=${metrics.metaSendMs} db_write_ms=${metrics.dbWriteMs} total_ms=${metrics.totalMs}`,
  );
}

interface AttachmentDispatchOutcome {
  sent: Array<{
    type: AgentAttachment['type'];
    message_id: string;
    whatsapp_message_id: string;
  }>;
  errors: Array<{
    index: number;
    type: AgentAttachment['type'];
    error: string;
  }>;
  timings: { dbReadMs: number; metaSendMs: number; dbWriteMs: number };
}

async function dispatchAgentAttachments(opts: {
  supabase: Awaited<ReturnType<typeof requireApiKey>>['supabase'];
  accountId: string;
  conv: ScopedConversation;
  whatsappConfig: PreloadedWhatsappConfig | null;
  attachments: AgentAttachment[] | undefined;
  postSendHandled: boolean;
  tolerateFirstFailure: boolean;
  onPostSend?: () => Promise<void>;
}): Promise<AttachmentDispatchOutcome> {
  const {
    supabase,
    accountId,
    conv,
    whatsappConfig,
    attachments,
    tolerateFirstFailure,
    onPostSend,
  } = opts;
  let { postSendHandled } = opts;

  const sent: AttachmentDispatchOutcome['sent'] = [];
  const errors: AttachmentDispatchOutcome['errors'] = [];
  const timings = { dbReadMs: 0, metaSendMs: 0, dbWriteMs: 0 };
  if (!attachments || attachments.length === 0) {
    return { sent, errors, timings };
  }

  for (let i = 0; i < attachments.length; i += 1) {
    const att = attachments[i];
    const shouldRunPostSend = !postSendHandled && Boolean(onPostSend);
    try {
      const res = await sendMessageToConversation(supabase, accountId, {
        conversationId: conv.id,
        ...(att.type === 'location'
          ? {
              messageType: 'location',
              locationPayload: {
                latitude: att.latitude,
                longitude: att.longitude,
                name: att.name,
                ...(att.address ? { address: att.address } : {}),
              },
            }
          : {
              messageType: att.type,
              mediaUrl: att.url,
              contentText: att.caption ?? null,
            }),
        aiGenerated: true,
        ...(conv.contact
          ? { preloadedConversation: { id: conv.id, contact: conv.contact } }
          : {}),
        ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
        ...(shouldRunPostSend ? { onPostSend } : {}),
      });
      postSendHandled = true;
      sent.push({
        type: att.type,
        message_id: res.messageId,
        whatsapp_message_id: res.whatsappMessageId,
      });
      timings.dbReadMs += res.timings?.dbReadMs ?? 0;
      timings.metaSendMs += res.timings?.metaSendMs ?? 0;
      timings.dbWriteMs += res.timings?.dbWriteMs ?? 0;
    } catch (err) {
      if (!tolerateFirstFailure && i === 0) {
        throw err;
      }
      const message =
        err instanceof Error ? err.message : 'Failed to dispatch attachment';
      console.warn(
        `[api/v1/agent/action] attachment[${i}] (${att.type}) dispatch failed:`,
        message,
      );
      errors.push({ index: i, type: att.type, error: message });
    }
  }

  return { sent, errors, timings };
}

export async function POST(request: Request) {
  const reqStartMs = Date.now();
  try {
    const ctx = await requireApiKey(request, 'messages:send');
    const authMs = Date.now() - reqStartMs;
    const rawBody = await request.json().catch(() => null);
    const parsed = parseAgentActionBody(rawBody);
    if (!parsed.ok) {
      return fail('bad_request', parsed.message, 400);
    }

    const action = parsed.value;

    switch (action.action) {
      case 'MARK_DISPATCH_STATUS': {
        const writeStartMs = Date.now();
        const updatedIds = await markMessagesDispatchStatus(
          ctx.supabase,
          ctx.accountId,
          action.message_ids,
          action.status,
        );
        const dbWriteMs = Date.now() - writeStartMs;
        logPerf(action.action, {
          authMs,
          dbReadMs: 0,
          metaSendMs: 0,
          dbWriteMs,
          totalMs: Date.now() - reqStartMs,
        });
        return ok({
          action: action.action,
          status: action.status,
          updated_ids: updatedIds,
        });
      }

      case 'SEND_REPLY': {
        const readStartMs = Date.now();
        const [conv, whatsappConfig, ownedMessageIds] = await Promise.all([
          loadScopedConversation(
            ctx.supabase,
            ctx.accountId,
            action.conversation_id,
          ),
          loadWhatsappConfig(ctx.supabase, ctx.accountId),
          resolveOwnedMessageIds(
            ctx.supabase,
            ctx.accountId,
            action.mark_done_message_ids,
          ),
        ]);
        const preflightReadMs = Date.now() - readStartMs;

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
        const hasAttachments = Boolean(
          action.attachments && action.attachments.length > 0,
        );
        if ((action.text || hasAttachments) && !windowOpen) {
          return conflict(
            'WINDOW_CLOSED_24H',
            'Cannot send free-form text or media outside the 24-hour customer service window; use a template instead',
          );
        }

        let markedDoneIds: string[] = [];
        let markedDoneRan = false;
        const onPostSend =
          ownedMessageIds.length > 0
            ? async () => {
                markedDoneRan = true;
                markedDoneIds = await updateOwnedMessagesDispatchStatus(
                  ctx.supabase,
                  ownedMessageIds,
                  'done',
                );
              }
            : undefined;

        const hasPrimary = Boolean(action.template || action.text);
        const primaryResult = hasPrimary
          ? await sendMessageToConversation(
              ctx.supabase,
              ctx.accountId,
              action.template
                ? {
                    conversationId: conv.id,
                    messageType: 'template',
                    ...toSendTemplateParams(action.template),
                    aiGenerated: true,
                    ...(conv.contact
                      ? { preloadedConversation: { id: conv.id, contact: conv.contact } }
                      : {}),
                    ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
                    ...(onPostSend ? { onPostSend } : {}),
                  }
                : {
                    conversationId: conv.id,
                    messageType: 'text',
                    contentText: action.text!,
                    aiGenerated: true,
                    ...(conv.contact
                      ? { preloadedConversation: { id: conv.id, contact: conv.contact } }
                      : {}),
                    ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
                    ...(onPostSend ? { onPostSend } : {}),
                  },
            )
          : null;

        const attOutcome = await dispatchAgentAttachments({
          supabase: ctx.supabase,
          accountId: ctx.accountId,
          conv,
          whatsappConfig,
          attachments: action.attachments,
          postSendHandled: Boolean(primaryResult),
          tolerateFirstFailure: Boolean(primaryResult),
          onPostSend,
        });

        let fallbackWriteMs = 0;
        if (!markedDoneRan && ownedMessageIds.length > 0) {
          const fallbackStartMs = Date.now();
          markedDoneIds = await updateOwnedMessagesDispatchStatus(
            ctx.supabase,
            ownedMessageIds,
            'done',
          );
          fallbackWriteMs = Date.now() - fallbackStartMs;
        }

        const primaryMessageId =
          primaryResult?.messageId ?? attOutcome.sent[0]?.message_id ?? null;
        const primaryWaMessageId =
          primaryResult?.whatsappMessageId ??
          attOutcome.sent[0]?.whatsapp_message_id ??
          null;

        logPerf(action.action, {
          authMs,
          dbReadMs:
            preflightReadMs +
            (primaryResult?.timings?.dbReadMs ?? 0) +
            attOutcome.timings.dbReadMs,
          metaSendMs:
            (primaryResult?.timings?.metaSendMs ?? 0) +
            attOutcome.timings.metaSendMs,
          dbWriteMs:
            (primaryResult?.timings?.dbWriteMs ?? 0) +
            attOutcome.timings.dbWriteMs +
            fallbackWriteMs,
          totalMs: Date.now() - reqStartMs,
        });

        return ok({
          action: action.action,
          conversation_id: conv.id,
          message_id: primaryMessageId,
          whatsapp_message_id: primaryWaMessageId,
          marked_done_ids: markedDoneIds,
          ...(hasAttachments ? { attachments_sent: attOutcome.sent } : {}),
          ...(attOutcome.errors.length > 0
            ? { attachment_errors: attOutcome.errors }
            : {}),
        });
      }

      case 'PAUSE_AND_ESCALATE': {
        const readStartMs = Date.now();
        const willSendReply = Boolean(action.optional_reply_text);
        const [conv, whatsappConfig, ownedMessageIds] = await Promise.all([
          loadScopedConversation(
            ctx.supabase,
            ctx.accountId,
            action.conversation_id,
          ),
          willSendReply
            ? loadWhatsappConfig(ctx.supabase, ctx.accountId)
            : Promise.resolve(null),
          resolveOwnedMessageIds(
            ctx.supabase,
            ctx.accountId,
            action.mark_done_message_ids,
          ),
        ]);
        const preflightReadMs = Date.now() - readStartMs;

        if (!conv) {
          return fail('not_found', 'Conversation not found', 404);
        }

        const shouldSendReply =
          Boolean(action.optional_reply_text) &&
          isWindowOpen24h(conv.last_inbound_at);

        let markedDoneIds: string[] = [];
        let markedDoneRan = false;
        const onPostSend =
          ownedMessageIds.length > 0
            ? async () => {
                markedDoneRan = true;
                markedDoneIds = await updateOwnedMessagesDispatchStatus(
                  ctx.supabase,
                  ownedMessageIds,
                  'done',
                );
              }
            : undefined;

        const pausePromise = ctx.supabase
          .from('conversations')
          .update({
            ai_autoreply_disabled: true,
            ai_handoff_summary: action.handoff_summary,
          })
          .eq('id', conv.id)
          .eq('account_id', ctx.accountId);

        let messageId: string | null = null;
        let whatsappMessageId: string | null = null;
        let sendTimings:
          | { dbReadMs: number; metaSendMs: number; dbWriteMs: number }
          | undefined;

        const writeStartMs = Date.now();
        if (shouldSendReply) {
          const [pauseRes, sent] = await Promise.all([
            pausePromise,
            sendMessageToConversation(ctx.supabase, ctx.accountId, {
              conversationId: conv.id,
              messageType: 'text',
              contentText: action.optional_reply_text!,
              aiGenerated: true,
              ...(conv.contact
                ? { preloadedConversation: { id: conv.id, contact: conv.contact } }
                : {}),
              ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
              ...(onPostSend ? { onPostSend } : {}),
            }),
          ]);
          if (pauseRes.error) {
            console.error('[api/v1/agent/action] pause error:', pauseRes.error);
            return fail('internal', 'Failed to pause conversation', 500);
          }
          messageId = sent.messageId;
          whatsappMessageId = sent.whatsappMessageId;
          sendTimings = sent.timings;
          if (!markedDoneRan && ownedMessageIds.length > 0) {
            markedDoneIds = await updateOwnedMessagesDispatchStatus(
              ctx.supabase,
              ownedMessageIds,
              'done',
            );
          }
        } else {
          const [pauseRes, doneIds] = await Promise.all([
            pausePromise,
            ownedMessageIds.length > 0
              ? updateOwnedMessagesDispatchStatus(
                  ctx.supabase,
                  ownedMessageIds,
                  'done',
                )
              : Promise.resolve([]),
          ]);
          if (pauseRes.error) {
            console.error('[api/v1/agent/action] pause error:', pauseRes.error);
            return fail('internal', 'Failed to pause conversation', 500);
          }
          markedDoneIds = doneIds;
        }
        const totalWriteElapsedMs = Date.now() - writeStartMs;

        logPerf(action.action, {
          authMs,
          dbReadMs: preflightReadMs + (sendTimings?.dbReadMs ?? 0),
          metaSendMs: sendTimings?.metaSendMs ?? 0,
          dbWriteMs: sendTimings?.dbWriteMs ?? totalWriteElapsedMs,
          totalMs: Date.now() - reqStartMs,
        });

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
        const readStartMs = Date.now();
        const needsCatalogLookup = !action.job_mode && Boolean(action.catalog_id);
        const hasJobAttachments = Boolean(
          action.attachments && action.attachments.length > 0,
        );
        const [conv, whatsappConfig, dupRes, catRes, ownedMessageIds] =
          await Promise.all([
            loadScopedConversation(
              ctx.supabase,
              ctx.accountId,
              action.conversation_id,
            ),
            action.confirmation_text || hasJobAttachments
              ? loadWhatsappConfig(ctx.supabase, ctx.accountId)
              : Promise.resolve(null),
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
        const preflightReadMs = Date.now() - readStartMs;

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

        let markedDoneIds: string[] = [];
        let markedDoneRan = false;
        const onPostSend =
          ownedMessageIds.length > 0
            ? async () => {
                markedDoneRan = true;
                markedDoneIds = await updateOwnedMessagesDispatchStatus(
                  ctx.supabase,
                  ownedMessageIds,
                  'done',
                );
              }
            : undefined;

        const existingJob = dupRes.data?.[0] ?? null;
        if (existingJob) {
          let confirmationSent = false;
          let messageId: string | null = null;
          let whatsappMessageId: string | null = null;
          let sendTimings:
            | { dbReadMs: number; metaSendMs: number; dbWriteMs: number }
            | undefined;
          let attOutcome: AttachmentDispatchOutcome = {
            sent: [],
            errors: [],
            timings: { dbReadMs: 0, metaSendMs: 0, dbWriteMs: 0 },
          };
          const postStartMs = Date.now();
          if (isWindowOpen24h(conv.last_inbound_at)) {
            if (action.confirmation_text) {
              const sent = await sendMessageToConversation(
                ctx.supabase,
                ctx.accountId,
                {
                  conversationId: conv.id,
                  messageType: 'text',
                  contentText: action.confirmation_text,
                  aiGenerated: true,
                  ...(conv.contact
                    ? { preloadedConversation: { id: conv.id, contact: conv.contact } }
                    : {}),
                  ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
                  ...(onPostSend ? { onPostSend } : {}),
                },
              );
              confirmationSent = true;
              messageId = sent.messageId;
              whatsappMessageId = sent.whatsappMessageId;
              sendTimings = sent.timings;
            }

            if (hasJobAttachments) {
              attOutcome = await dispatchAgentAttachments({
                supabase: ctx.supabase,
                accountId: ctx.accountId,
                conv,
                whatsappConfig,
                attachments: action.attachments,
                postSendHandled: confirmationSent,
                tolerateFirstFailure: true,
                onPostSend,
              });
            }
          }

          if (!markedDoneRan && ownedMessageIds.length > 0) {
            markedDoneIds = await updateOwnedMessagesDispatchStatus(
              ctx.supabase,
              ownedMessageIds,
              'done',
            );
          }

          logPerf(action.action, {
            authMs,
            dbReadMs:
              preflightReadMs +
              (sendTimings?.dbReadMs ?? 0) +
              attOutcome.timings.dbReadMs,
            metaSendMs:
              (sendTimings?.metaSendMs ?? 0) + attOutcome.timings.metaSendMs,
            dbWriteMs:
              (sendTimings?.dbWriteMs ?? Date.now() - postStartMs) +
              attOutcome.timings.dbWriteMs,
            totalMs: Date.now() - reqStartMs,
          });

          return ok(
            {
              action: action.action,
              job: existingJob,
              deduplicated: true,
              confirmation_sent: confirmationSent,
              message_id: messageId,
              whatsapp_message_id: whatsappMessageId,
              marked_done_ids: markedDoneIds,
              ...(hasJobAttachments ? { attachments_sent: attOutcome.sent } : {}),
              ...(attOutcome.errors.length > 0
                ? { attachment_errors: attOutcome.errors }
                : {}),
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

        const rpcStartMs = Date.now();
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
        const rpcWriteMs = Date.now() - rpcStartMs;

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

        let createdJob = outcome.job as Record<string, unknown>;
        const postRpcUpdate: Record<string, unknown> = {};
        if (action.visit_status !== undefined) {
          postRpcUpdate.visit_status = action.visit_status;
          if (action.visit_status !== null) {
            postRpcUpdate.status = syncVisitStatusToJobStatus(
              action.visit_status,
            );
          }
        }
        if (action.lead_temperature !== undefined) {
          postRpcUpdate.lead_temperature = action.lead_temperature;
        }

        let realEstateWriteMs = 0;
        if (
          Object.keys(postRpcUpdate).length > 0 &&
          typeof createdJob?.id === 'string'
        ) {
          const reStartMs = Date.now();
          const { data: updatedJob, error: postRpcErr } = await ctx.supabase
            .from('service_jobs')
            .update(postRpcUpdate)
            .eq('id', createdJob.id)
            .eq('account_id', ctx.accountId)
            .select('*')
            .maybeSingle();
          realEstateWriteMs = Date.now() - reStartMs;
          if (postRpcErr) {
            console.error(
              '[api/v1/agent/action] post-RPC real-estate update error:',
              postRpcErr,
            );
          } else if (updatedJob) {
            createdJob = updatedJob as Record<string, unknown>;
          }
        }

        let confirmationSent = false;
        let messageId: string | null = null;
        let whatsappMessageId: string | null = null;
        let sendTimings:
          | { dbReadMs: number; metaSendMs: number; dbWriteMs: number }
          | undefined;
        let attOutcome: AttachmentDispatchOutcome = {
          sent: [],
          errors: [],
          timings: { dbReadMs: 0, metaSendMs: 0, dbWriteMs: 0 },
        };
        let fallbackWriteMs = 0;

        if (isWindowOpen24h(conv.last_inbound_at)) {
          if (action.confirmation_text) {
            const sent = await sendMessageToConversation(
              ctx.supabase,
              ctx.accountId,
              {
                conversationId: conv.id,
                messageType: 'text',
                contentText: action.confirmation_text,
                aiGenerated: true,
                ...(conv.contact
                  ? { preloadedConversation: { id: conv.id, contact: conv.contact } }
                  : {}),
                ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
                ...(onPostSend ? { onPostSend } : {}),
              },
            );
            confirmationSent = true;
            messageId = sent.messageId;
            whatsappMessageId = sent.whatsappMessageId;
            sendTimings = sent.timings;
          }

          if (hasJobAttachments) {
            attOutcome = await dispatchAgentAttachments({
              supabase: ctx.supabase,
              accountId: ctx.accountId,
              conv,
              whatsappConfig,
              attachments: action.attachments,
              postSendHandled: confirmationSent,
              tolerateFirstFailure: true,
              onPostSend,
            });
          }
        }

        if (!markedDoneRan && ownedMessageIds.length > 0) {
          const fbStart = Date.now();
          markedDoneIds = await updateOwnedMessagesDispatchStatus(
            ctx.supabase,
            ownedMessageIds,
            'done',
          );
          fallbackWriteMs = Date.now() - fbStart;
        }

        logPerf(action.action, {
          authMs,
          dbReadMs:
            preflightReadMs +
            (sendTimings?.dbReadMs ?? 0) +
            attOutcome.timings.dbReadMs,
          metaSendMs:
            (sendTimings?.metaSendMs ?? 0) + attOutcome.timings.metaSendMs,
          dbWriteMs:
            rpcWriteMs +
            realEstateWriteMs +
            (sendTimings?.dbWriteMs ?? 0) +
            attOutcome.timings.dbWriteMs +
            fallbackWriteMs,
          totalMs: Date.now() - reqStartMs,
        });

        return ok(
          {
            action: action.action,
            job: createdJob,
            confirmation_sent: confirmationSent,
            message_id: messageId,
            whatsapp_message_id: whatsappMessageId,
            marked_done_ids: markedDoneIds,
            ...(hasJobAttachments ? { attachments_sent: attOutcome.sent } : {}),
            ...(attOutcome.errors.length > 0
              ? { attachment_errors: attOutcome.errors }
              : {}),
          },
          201,
        );
      }

      case 'MARK_REMINDER_SENT': {
        const readStartMs = Date.now();
        const wantsSend = Boolean(action.text || action.template);
        const [jobQueryRes, whatsappConfig] = await Promise.all([
          ctx.supabase
            .from('service_jobs')
            .select(
              'id, account_id, conversation_id, status, reminder_sent, conversation:conversations(id, last_inbound_at)',
            )
            .eq('id', action.job_id)
            .eq('account_id', ctx.accountId)
            .maybeSingle(),
          wantsSend
            ? loadWhatsappConfig(ctx.supabase, ctx.accountId)
            : Promise.resolve(null),
        ]);
        const preflightReadMs = Date.now() - readStartMs;

        const { data: jobRow, error: jobErr } = jobQueryRes;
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
        let sendTimings:
          | { dbReadMs: number; metaSendMs: number; dbWriteMs: number }
          | undefined;

        const markReminderDb = () =>
          ctx.supabase
            .from('service_jobs')
            .update({ reminder_sent: true })
            .eq('id', jobRow.id as string)
            .eq('account_id', ctx.accountId)
            .eq('status', 'scheduled')
            .eq('reminder_sent', false)
            .select('id')
            .maybeSingle();

        let reminderMarkedViaCallback = false;
        let updResult: { data: { id: string } | null; error: { message?: string } | null } = {
          data: null,
          error: null,
        };

        if (wantsSend) {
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
                  ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
                  onPostSend: async () => {
                    reminderMarkedViaCallback = true;
                    updResult = (await markReminderDb()) as typeof updResult;
                  },
                }
              : {
                  conversationId: convId,
                  messageType: 'text',
                  contentText: action.text!,
                  aiGenerated: true,
                  ...(whatsappConfig ? { preloadedConfig: whatsappConfig } : {}),
                  onPostSend: async () => {
                    reminderMarkedViaCallback = true;
                    updResult = (await markReminderDb()) as typeof updResult;
                  },
                },
          );
          messageId = sent.messageId;
          whatsappMessageId = sent.whatsappMessageId;
          sendTimings = sent.timings;
        }

        let fallbackWriteMs = 0;
        if (!reminderMarkedViaCallback) {
          const wStart = Date.now();
          updResult = (await markReminderDb()) as typeof updResult;
          fallbackWriteMs = Date.now() - wStart;
        }

        if (updResult.error) {
          console.error('[api/v1/agent/action] mark reminder error:', updResult.error);
          return fail('internal', 'Failed to mark reminder sent', 500);
        }
        if (!updResult.data) {
          return conflict(
            'ALREADY_SENT_OR_INACTIVE',
            'Reminder was already sent or job is no longer scheduled',
          );
        }

        logPerf(action.action, {
          authMs,
          dbReadMs: preflightReadMs + (sendTimings?.dbReadMs ?? 0),
          metaSendMs: sendTimings?.metaSendMs ?? 0,
          dbWriteMs: (sendTimings?.dbWriteMs ?? 0) + fallbackWriteMs,
          totalMs: Date.now() - reqStartMs,
        });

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
